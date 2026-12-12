import { describe, expect, it } from "vitest";
import {
  apiHandler,
  field,
  makePet,
  makePerson,
  page,
  PERSON_ID,
  PET_FIELDS,
  petForm,
  run,
  scriptedPrompts,
  useStubServer,
} from "./support";

const stub = useStubServer();

describe("pet placements", () => {
  const contacts = [
    {
      label: "Forever home",
      value: "adopted",
      person_field: "adopter",
      person_required: true,
    },
    { label: "Fostered", value: "fostered", person_field: "foster" },
    {
      label: "Returned to owner",
      value: "returned_to_owner",
      person_field: "reclaim_owner",
    },
  ];
  const form = petForm({
    fields: PET_FIELDS.map((field) =>
      field.key === "status"
        ? { ...field, options: [...(field.options ?? []), ...contacts] }
        : field,
    ),
  });

  function setup(fostered = false) {
    stub.handler = (request) => {
      if (request.path === "/api/pets/custom-fields") return { body: form };
      if (
        fostered &&
        request.method === "GET" &&
        request.path === "/api/pets/DOG-1"
      )
        return { body: makePet({ status: "fostered" }) };
      if (fostered && request.path === "/api/people") return { body: page([]) };
      return apiHandler(request);
    };
  }

  it("saves dotted adopter fields and a date together", async () => {
    setup();
    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-1",
      "--set",
      "status=adopted",
      "--set",
      "adopter.name=Juan",
      "--set",
      "adopter.email=j@example.org",
      "--set",
      "adopter.tags=Home,Local",
      "--set",
      "outcome_date=2026-11-01",
    ]);
    expect(result.code).toBe(0);
    expect(stub.requests.at(-1)?.body).toEqual({
      status: "adopted",
      adopter: {
        name: "Juan",
        email: "j@example.org",
        tags: ["Home", "Local"],
      },
      outcome_date: "2026-11-01",
    });
  });

  it("uses the workspace option and validates a dry run without writing", async () => {
    setup();
    const dry = (...args: string[]) =>
      run(stub.url, [
        "pets",
        "update",
        "DOG-1",
        "--dry-run",
        "--set",
        "status=Forever home",
        ...args,
      ]);
    expect((await dry()).stderr).toContain("adopter.id");
    expect(
      (await dry("--set", "adopter.name=Juan", "--set", "adopter.email=bad"))
        .stderr,
    ).toContain("adopter.email");
    expect((await dry("--set", `adopter.id=${PERSON_ID}`)).code).toBe(0);
    expect(stub.requests.every((request) => request.method === "GET")).toBe(
      true,
    );
  });

  it("offers a searchable existing adopter and an optional day", async () => {
    setup();
    const { prompts } = scriptedPrompts({
      "Fields to change": "status",
      Status: "adopted",
      Adopter: "search",
      "Search by name": "Alex",
      "Choose a person": PERSON_ID,
      "Outcome date": "2026-10-01",
    });
    const result = await run(stub.url, ["pets", "update", "DOG-1"], {
      prompts,
      interactive: true,
    });
    expect(result.code, result.stderr).toBe(0);
    expect(
      stub.requests.find((r) => r.path === "/api/people")?.query.get("type"),
    ).toBe("adopter");
    expect(stub.requests.at(-1)?.body).toEqual({
      status: "adopted",
      adopter: { id: PERSON_ID },
      outcome_date: "2026-10-01",
    });
  });

  it("can add a foster without email and set a custom field from the form", async () => {
    setup();
    const { prompts } = scriptedPrompts({
      "Fields to change": "status",
      Status: "fostered",
      Foster: "create",
      "Foster name": "Alex",
      "Foster email": "",
      "Add a person field": "capacity",
      Capacity: 3,
      "Foster start date": "2026-10-01",
    });
    const result = await run(stub.url, ["pets", "update", "DOG-1"], {
      prompts,
      interactive: true,
    });
    expect(result.code, result.stderr).toBe(0);
    expect(stub.requests.at(-1)?.body).toEqual({
      status: "fostered",
      foster: { name: "Alex", capacity: 3 },
      foster_start_date: "2026-10-01",
    });
  });

  it.each([
    { status: "fostered" },
    {
      status: "returned_to_owner",
      reclaim_owner: { type: "volunteer", id: PERSON_ID },
    },
  ])("accepts optional contacts on $status", async (input) => {
    setup();
    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-1",
      "--dry-run",
      "--data",
      JSON.stringify(input),
    ]);
    expect(result.code, result.stderr).toBe(0);
  });

  it("keeps a foster assignment draft after a failed search", async () => {
    setup(true);
    const { prompts } = scriptedPrompts({
      "Fields to change": "__assign_foster",
      Foster: "search",
      "Search by name": "Someone",
      "No matching people": "id",
      "Person UUID": PERSON_ID,
    });
    const result = await run(stub.url, ["pets", "update", "DOG-1"], {
      prompts,
      interactive: true,
    });
    expect(result.code, result.stderr).toBe(0);
    expect(stub.requests.at(-1)?.body).toMatchObject({
      foster: { id: PERSON_ID },
    });
  });

  it.each([
    ["adopter.home_type=castle", "adopter.home_type"],
    ["adopter.unknown=1", "adopter.unknown"],
    ["adopter.type=foster", "adopter.type"],
    ["outcome_date=2026-02-31", "outcome_date"],
    ["outcome_date=2026-11-01junk", "outcome_date"],
    ["outcome_date=2026-11-01T27:00Z", "outcome_date"],
  ])("catches %s on a dry run", async (field, message) => {
    setup();
    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-1",
      "--dry-run",
      "--set",
      "status=adopted",
      "--set",
      "adopter.name=Alex",
      "--set",
      "adopter.email=a@example.org",
      "--set",
      field,
    ]);
    expect(result.stderr).toContain(message);
    expect(stub.requests.every((req) => req.method === "GET")).toBe(true);
  });

  it("preserves older workspace answers when editing a placement draft", async () => {
    const legacy = petForm({
      fields: [...form.fields, field("foster", "Previous foster", "text")],
    });
    stub.handler = (request) =>
      request.path === "/api/pets/custom-fields"
        ? { body: legacy }
        : apiHandler(request);
    const statuses = ["adopted", "available"];
    const review = ["edit", "save"];
    const { prompts } = scriptedPrompts({
      Name: "Max",
      Status: () => statuses.shift(),
      "Add a field": "foster",
      "Previous foster": "Sam",
      Adopter: "id",
      "Person UUID": PERSON_ID,
      "Outcome date": "2026-11-01",
      "Review pet": () => review.shift(),
      "Fields to change": "status",
    });
    const result = await run(stub.url, ["pets", "create"], {
      prompts,
      interactive: true,
    });
    expect(result.code, result.stderr).toBe(0);
    const body = stub.requests.at(-1)?.body;
    expect(body).toMatchObject({ status: "available", foster: "Sam" });
    expect(body).not.toHaveProperty("adopter");
    expect(body).not.toHaveProperty("outcome_date");
  });

  it("types a pre-existing foster question from the pet form", async () => {
    const legacy = petForm({
      fields: [...form.fields, field("foster", "Foster", "boolean")],
    });
    stub.handler = (request) =>
      request.path === "/api/pets/custom-fields"
        ? { body: legacy }
        : apiHandler(request);
    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-1",
      "--set",
      "foster=false",
    ]);
    expect(result.code, result.stderr).toBe(0);
    expect(stub.requests.at(-1)?.body).toEqual({ foster: false });
  });

  it("uses the person form to type dotted custom fields", async () => {
    setup();
    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-1",
      "--set",
      "status=fostered",
      "--set",
      "foster.name=Alex",
      "--set",
      "foster.can_provide_records=true",
    ]);
    expect(result.code, result.stderr).toBe(0);
    expect(stub.requests.at(-1)?.body).toMatchObject({
      foster: { can_provide_records: true },
    });
  });

  it("pages through search results without losing a reclaim draft", async () => {
    setup();
    const original = stub.handler;
    stub.handler = (request) => {
      if (request.path !== "/api/people") return original(request);
      const first = !request.query.get("cursor");
      return {
        body: page([makePerson({ type: "volunteer" })], {
          total: 2,
          hasMore: first,
          nextCursor: first ? "more" : null,
        }),
      };
    };
    const picks = ["next", PERSON_ID];
    const { prompts } = scriptedPrompts({
      "Fields to change": "status",
      Status: "returned_to_owner",
      "Reclaim owner": "search",
      "Owner record type": "volunteer",
      "Search by name": "Jane",
      "Choose a person": () => picks.shift(),
    });
    const result = await run(stub.url, ["pets", "update", "DOG-1"], {
      prompts,
      interactive: true,
    });
    expect(result.code, result.stderr).toBe(0);
    expect(
      stub.requests
        .filter((r) => r.path === "/api/people")
        .map((r) => [r.query.get("type"), r.query.get("cursor")]),
    ).toEqual([
      ["volunteer", null],
      ["volunteer", "more"],
    ]);
    expect(stub.requests.at(-1)?.body).toMatchObject({
      reclaim_owner: { type: "volunteer", id: PERSON_ID },
    });
  });
});
