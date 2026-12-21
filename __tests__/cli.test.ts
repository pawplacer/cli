import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  API_KEY,
  apiHandler,
  configHome,
  field,
  makePerson,
  makePet,
  MINIMAL_PET,
  PERSON_ID,
  PET_FIELDS,
  PET_ID,
  page,
  personForm,
  petForm,
  petJson,
  type RecordedRequest,
  run,
  type StubResponse,
  scriptedPrompts,
  useStubServer,
} from "./support";

const stub = useStubServer();

function routes(
  table: Record<string, (request: RecordedRequest) => StubResponse>,
) {
  stub.handler = (request) =>
    table[`${request.method} ${request.path}`]?.(request) ??
    apiHandler(request);
}

const paths = () =>
  stub.requests.map((request) => `${request.method} ${request.path}`);

const writes = () =>
  stub.requests.filter((request) => request.method !== "GET");

describe("reading pets", () => {
  it("sends repeated filters and prints JSON, without loading the form, when piped", async () => {
    stub.handler = apiHandler;

    const result = await run(stub.url, [
      "pets",
      "list",
      "--status",
      "available",
      "--status",
      "Medical Treatment",
      "--species",
      "dog",
      "--species",
      "CAT",
      "--search",
      "Max",
      "--since",
      "2026-11-01",
      "--public-only",
      "--limit",
      "5",
    ]);

    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    expect(paths()).toEqual(["GET /api/pets"]);
    const { query } = stub.requests[0] as RecordedRequest;
    expect(query.getAll("status")).toEqual(["available", "Medical Treatment"]);
    expect(query.getAll("species")).toEqual(["dog", "cat"]);
    expect(query.get("public_only")).toBe("true");
    expect(query.get("updated_since")).toBe("2026-11-01");
    expect(result.json()).toEqual({
      data: [makePet()],
      total: 1,
      limit: 20,
      offset: 0,
      hasMore: false,
      nextCursor: null,
    });
  });

  it("labels values from the form in a terminal table", async () => {
    routes({
      "GET /api/pets": () => ({
        body: page([makePet({ status: "medical_treatment" })], {
          total: 40,
          hasMore: true,
        }),
      }),
    });

    const result = await run(stub.url, ["pets", "list"], { tty: true });

    expect(result.stdout).toMatch(
      /ID\s+Pet ID\s+Name\s+Species\s+Status\s+Visible/,
    );
    expect(result.stdout).toMatch(
      /DOG-2026-001\s+Max\s+Dog\s+Medical Treatment\s+Yes/,
    );
    expect(result.stdout).toContain(
      "Showing 1-1 of 40 pets. Next page: --offset 20, or --all for every page.",
    );
    expect(paths().sort()).toEqual([
      "GET /api/pets",
      "GET /api/pets/custom-fields",
    ]);
  });

  it("still prints a table when the form can't load, with a warning", async () => {
    routes({
      "GET /api/pets/custom-fields": () => ({
        status: 429,
        body: { error: "Slow down", code: "rate_limited" },
        headers: { "retry-after": "600" },
      }),
      "GET /api/pets": () => ({
        body: page([makePet({ status: "medical_treatment" })]),
      }),
    });

    const result = await run(stub.url, ["pets", "list"], { tty: true });

    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/Max\s+Dog\s+Medical treatment/);
    expect(result.stdout).toContain("Showing 1-1 of 1 pet.");
    expect(result.stderr).toContain(
      "Couldn't load your form, so values print as keys.",
    );
  });

  it("refuses CSV and --fields, exit 1, when the form can't load", async () => {
    routes({
      "GET /api/pets/custom-fields": () => ({
        status: 404,
        body: { error: "This form isn't available", code: "form_unavailable" },
      }),
    });

    const csv = await run(stub.url, ["pets", "list", "-o", "csv"]);
    const fields = await run(
      stub.url,
      ["pets", "get", "DOG-2026-001", "--fields", "id,name"],
      { stderrTTY: false },
    );

    expect(csv.code).toBe(1);
    expect(csv.stdout).toBe("");
    expect(csv.stderr).toContain(
      "Couldn't load the form that CSV columns need, so nothing was printed.",
    );
    expect(fields.code).toBe(1);
    expect(fields.stdout).toBe("");
    expect(JSON.parse(fields.stderr).error.message).toContain(
      "Couldn't load the form that --fields need",
    );
  });

  it("fetches every page with --all", async () => {
    routes({
      "GET /api/pets": (request) => {
        const at = Number(request.query.get("cursor") ?? 0);
        return {
          body: page([makePet({ id: `pet-${at}` })], {
            limit: 1,
            total: 3,
            hasMore: at < 2,
            nextCursor: at < 2 ? String(at + 1) : null,
          }),
        };
      },
    });

    const result = await run(stub.url, [
      "pets",
      "list",
      "--all",
      "--limit",
      "1",
    ]);

    expect(result.json().data.map((pet: { id: string }) => pet.id)).toEqual([
      "pet-0",
      "pet-1",
      "pet-2",
    ]);
  });

  it.each([
    [["--limit", "0"], "--limit must be a whole number, 1-100."],
    [["--species", "fish"], "--species must be one of: dog, cat"],
    [["--since", "yesterday"], "--since must be a date like 2026-11-01"],
    [["--all", "--offset", "5"], "--all can't be combined with --offset."],
  ])("refuses %j before calling the API", async (args, message) => {
    const result = await run(stub.url, ["pets", "list", ...args]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
    expect(stub.requests).toHaveLength(0);
  });

  it("shows one pet as every field, labeled from the pet's form", async () => {
    stub.handler = apiHandler;

    const result = await run(stub.url, ["pets", "get", "DOG-2026-001"], {
      tty: true,
    });

    expect(result.code).toBe(0);
    expect(paths()).toEqual([
      "GET /api/pets/DOG-2026-001",
      "GET /api/pets/custom-fields",
    ]);
    expect(stub.requests[1]?.query.get("template")).toBe(makePet().template_id);
    for (const line of [
      /^Max$/m,
      /Pet ID\s+DOG-2026-001/,
      /Size\s+Extra Small/,
      /Birthday\s+2024-03-01 \(estimated\)/,
      /Breed\s+Labrador Retriever/,
      /Photos\s+1 photo/,
      /Status\s+Available/,
      /Spayed\/neutered\s+Yes/,
      /Good with \(Deprecated\)\s+Kids, First-Time Owners/,
      /Favorite toy\s+Rope/,
      /Visible to adopters\s+Yes/,
    ]) {
      expect(result.stdout).toMatch(line);
    }
    expect(result.stdout).not.toMatch(/Template|Created/);
  });

  it("asks for internal fields with --include-internal and marks them", async () => {
    routes({
      [`GET /api/pets/${PET_ID}`]: () => ({
        body: makePet({
          microchip_id: "985112003456789",
          location_found: "Elm Street",
        }),
      }),
    });

    const result = await run(
      stub.url,
      ["pets", "get", PET_ID, "--include-internal"],
      { tty: true },
    );

    expect(stub.requests[0]?.query.get("include_internal")).toBe("true");
    expect(result.stdout).toMatch(
      /Microchip \(Internal only\)\s+985112003456789/,
    );
    expect(result.stdout).toMatch(
      /Location found \(Internal only\)\s+Elm Street/,
    );
  });

  it("warns on stderr while the workspace has sample data", async () => {
    routes({
      "GET /api/pets": () => ({
        body: page([makePet({ is_sample: true })]),
        headers: { "x-pawplacer-sample-data": "true" },
      }),
    });

    const result = await run(stub.url, ["pets", "list"], { tty: true });
    const quiet = await run(stub.url, ["pets", "list", "--quiet"]);

    expect(result.stdout).toMatch(/Visible\s+Sample/);
    expect(result.stderr).toContain("This workspace still has sample data");
    expect(quiet.stderr).toBe("");
  });
});

describe("output formats", () => {
  it("writes CSV with the system fields, then the form's fields in form order", async () => {
    routes({
      "GET /api/pets": () => ({
        body: page([
          makePet(),
          makePet({
            id: "p2",
            name: "=cmd",
            good_with: [],
            favorite_toy: undefined,
          }),
        ]),
      }),
    });

    const result = await run(stub.url, ["pets", "list", "-o", "csv"]);
    const [header, first, second] = result.stdout.trim().split("\n");

    expect(header).toBe(
      "id,birthday_estimated,status_change_notes,custom_id,visible_to_adopters,template_id,adopted_by,is_sample,created_at,updated_at,name,species,sex,age_category,birthday,age_years,size,weight,breed,photos,status,hold_until,spayed,good_with,description,adoption_fee,intake_date,favorite_toy",
    );
    expect(first).toContain(",x_small,45lbs,Labrador Retriever,");
    expect(first).toContain(",kids; first_time_owners,");
    expect(second?.split(",").length).toBe(header?.split(",").length);
    expect(second).toContain(",'=cmd,");
  });

  it("streams --all as NDJSON, one record per line", async () => {
    routes({
      "GET /api/pets": (request) => ({
        body: page(
          [makePet({ id: `pet-${request.query.get("cursor") ?? 0}` })],
          {
            hasMore: !request.query.has("cursor"),
            nextCursor: request.query.has("cursor") ? null : "1",
          },
        ),
        headers: { "x-pawplacer-sample-data": "true" },
      }),
    });

    const result = await run(stub.url, [
      "pets",
      "list",
      "--all",
      "--limit",
      "1",
      "-o",
      "ndjson",
    ]);

    expect(
      result.stdout
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).id),
    ).toEqual(["pet-0", "pet-1"]);
    expect(result.stderr).toContain("sample data");
  });

  it("selects fields by plain key, workspace fields included, in JSON and in a table", async () => {
    stub.handler = apiHandler;

    const json = await run(stub.url, [
      "pets",
      "list",
      "--fields",
      "id,size,favorite_toy",
    ]);
    const table = await run(
      stub.url,
      ["pets", "list", "--fields", "name,size,favorite_toy"],
      { tty: true },
    );

    expect(json.json().data).toEqual([
      { id: PET_ID, size: "x_small", favorite_toy: "Rope" },
    ]);
    expect(table.stdout).toMatch(/Name\s+Size\s+Favorite toy/);
    expect(table.stdout).toMatch(/Max\s+Extra Small\s+Rope/);
  });

  it("refuses an unknown --fields key before listing", async () => {
    stub.handler = apiHandler;

    const result = await run(stub.url, [
      "pets",
      "list",
      "--fields",
      "id,favourite_toy",
    ]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Unknown --fields: favourite_toy.");
    expect(result.stderr).toContain("favorite_toy");
  });

  it("rejects an unknown output format and an empty field list", async () => {
    const format = await run(stub.url, ["pets", "list", "-o", "xml"]);
    const fields = await run(stub.url, ["pets", "list", "--fields", ","]);

    expect(format.code).toBe(2);
    expect(fields.code).toBe(2);
    expect(stub.requests).toHaveLength(0);
  });
});

describe("forms", () => {
  it("shows every field of the pet form with its key, type, and options", async () => {
    stub.handler = apiHandler;

    const table = await run(stub.url, ["pets", "form"], { tty: true });
    const json = await run(stub.url, ["pets", "form", "DOG-2026-001"]);

    expect(table.stdout).toContain("Demo Rescue pet form");
    expect(table.stdout).toContain("Good with (Deprecated)");
    expect(table.stdout).toMatch(
      /Key\s+Label\s+Type\s+Required\s+Section\s+Internal\s+Options/,
    );
    expect(table.stdout).toMatch(
      /status\s+Status\s+select\s+Yes\s+Available, Hold, Intake/,
    );
    expect(table.stdout).toMatch(/breed\s+Breed\s+multi_select\s+By species/);
    expect(table.stdout).toMatch(
      /favorite_toy\s+Favorite toy\s+text\s+Daily care/,
    );
    expect(json.json()).toEqual(petForm());
    expect(paths().slice(1)).toEqual([
      "GET /api/pets/DOG-2026-001",
      "GET /api/pets/custom-fields",
    ]);
  });

  it("prints one row per form field in CSV and NDJSON, and --fields picks field keys", async () => {
    stub.handler = apiHandler;

    const csv = await run(stub.url, [
      "pets",
      "form",
      "-o",
      "csv",
      "--fields",
      "key,label,required",
    ]);
    const ndjson = await run(stub.url, [
      "people",
      "form",
      "foster",
      "-o",
      "ndjson",
    ]);
    const unknown = await run(stub.url, [
      "pets",
      "form",
      "--fields",
      "key,name",
    ]);

    expect(csv.stdout.split("\n").slice(0, 3)).toEqual([
      "key,label,required",
      "name,Name,true",
      "species,Species,true",
    ]);
    expect(
      ndjson.stdout
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).key),
    ).toEqual(["name", "email", "phone", "capacity", "can_provide_records"]);
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain("Unknown --fields for a form: name.");
  });

  it("shows a person form with its application settings", async () => {
    routes({
      "GET /api/people/custom-fields": () => ({
        body: personForm("adopter", {
          application: {
            enabled: true,
            pet_selection_enabled: false,
            max_pets: 2,
            terms_required: true,
            template_id: "tpl-1",
          },
        }),
      }),
    });

    const result = await run(stub.url, ["people", "form", "adopter"], {
      tty: true,
    });

    expect(result.stdout).toContain("Adopter form");
    expect(result.stdout).toMatch(/Pet selection\s+Off/);
    expect(result.stdout).toMatch(/email\s+Email\s+email\s+Yes/);
    expect(result.stdout).toMatch(/home_type\s+Home type\s+select\s+House/);
  });
});

describe("people", () => {
  it("lists every type, or the types and statuses you repeat", async () => {
    stub.handler = apiHandler;

    const all = await run(stub.url, ["people", "list"]);
    const some = await run(stub.url, [
      "people",
      "list",
      "--type",
      "foster",
      "--type",
      "Volunteer",
      "--status",
      "active",
      "--status",
      "training",
    ]);

    expect(all.code).toBe(0);
    expect([...(stub.requests[0]?.query ?? [])]).toEqual([]);
    expect(some.code).toBe(0);
    expect(stub.requests[1]?.query.getAll("type")).toEqual([
      "foster",
      "volunteer",
    ]);
    expect(stub.requests[1]?.query.getAll("status")).toEqual([
      "active",
      "training",
    ]);
  });

  it("prints a type column in the people table without loading forms", async () => {
    routes({
      "GET /api/people": () => ({
        body: page([
          makePerson(),
          makePerson({
            id: "p2",
            type: "foster",
            name: "Bob Rivera",
            status: "training",
            capacity: null,
          }),
        ]),
      }),
    });

    const result = await run(stub.url, ["people", "list"], { tty: true });

    expect(result.stdout).toMatch(/ID\s+Type\s+Name\s+Email\s+Phone\s+Status/);
    expect(result.stdout).toMatch(
      /Foster\s+Bob Rivera\s+jane@example\.com\s+Training/,
    );
    expect(result.stdout).toContain("Showing 1-2 of 2 people.");
    expect(paths()).toEqual(["GET /api/people"]);
  });

  it("gets a person by ID alone and labels workspace fields from their type's form", async () => {
    routes({
      [`GET /api/people/${PERSON_ID}`]: () => ({
        body: makePerson({
          type: "foster",
          capacity: 2,
          can_provide_records: true,
        }),
      }),
    });

    const result = await run(stub.url, ["people", "get", PERSON_ID], {
      tty: true,
    });

    expect(paths()).toEqual([
      `GET /api/people/${PERSON_ID}`,
      "GET /api/people/custom-fields",
    ]);
    expect(stub.requests[0]?.query.toString()).toBe("");
    expect(stub.requests[1]?.query.get("type")).toBe("foster");
    expect(result.stdout).toMatch(/Type\s+Foster/);
    expect(result.stdout).toMatch(/Capacity\s+2/);
    expect(result.stdout).toMatch(/Can you provide records\?\s+Yes/);
    expect(result.stdout.split("\n")[1]).toMatch(/^Type\s+Foster$/);
  });

  it("explains that people get no longer takes --type", async () => {
    const result = await run(stub.url, [
      "people",
      "get",
      PERSON_ID,
      "--type",
      "foster",
    ]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(
      "`people get --type` was removed in 3.0. Use `pawplacer people get <id>`.",
    );
    expect(stub.requests).toHaveLength(0);
  });

  it("prints contracts and labeled adoption fee rules", async () => {
    stub.handler = apiHandler;

    const contract = await run(stub.url, ["contract", "adopter"], {
      tty: true,
    });
    const fees = await run(stub.url, ["adoption-fees"], { tty: true });

    expect(contract.stdout).toContain("Adopter contract");
    expect(contract.stdout).toContain("# Terms\nBe kind.");
    expect(fees.stdout).toMatch(/Dog\s+Age\s+Senior\s+-50/);
    expect(fees.stdout).toMatch(/Dog\s+Health\s+poor\s+20% off/);
  });
});

describe("writing", () => {
  it("creates from --data with your idempotency key and prints the labeled record", async () => {
    stub.handler = apiHandler;

    const result = await run(
      stub.url,
      [
        "pets",
        "create",
        "--data",
        petJson({ favorite_toy: "Rope" }),
        "--idempotency-key",
        "pet:DOG-1",
      ],
      { tty: true },
    );

    const [write] = writes();
    expect(result.code).toBe(0);
    expect(write?.headers["idempotency-key"]).toBe("pet:DOG-1");
    expect(write?.headers["x-api-version"]).toBe("3.3.0");
    expect(write?.body).toEqual(JSON.parse(petJson({ favorite_toy: "Rope" })));
    expect(result.stdout).toMatch(/Status\s+Available/);
    expect(result.stdout).toMatch(/Favorite toy\s+Rope/);
    expect(result.stdout).toContain(`Created. ${stub.url}/pets/${PET_ID}`);
  });

  it("builds a payload from --set with plain keys, typing fields from the form", async () => {
    stub.handler = apiHandler;

    await run(stub.url, [
      "pets",
      "create",
      "--set",
      "name=Max",
      "--set",
      "species=Dog",
      "--set",
      "sex=male",
      "--set",
      "age_category=young",
      "--set",
      "status=available",
      "--set",
      "age_years=3",
      "--set",
      "spayed=true",
      "--set",
      "breed=Poodle, Labrador Retriever",
      "--set",
      "good_with=kids",
      "--set",
      "favorite_toy=Rope",
      "--set",
      "kennel:=12",
    ]);
    await run(stub.url, [
      "people",
      "create",
      "--type",
      "foster",
      "--set",
      "name=Bob Rivera",
      "--set",
      "email=bob@example.com",
      "--set",
      "can_provide_records=true",
    ]);

    expect(writes()[0]?.body).toEqual({
      name: "Max",
      species: "dog",
      sex: "male",
      age_category: "young",
      status: "available",
      age_years: 3,
      spayed: true,
      breed: ["Poodle", "Labrador Retriever"],
      good_with: ["kids"],
      favorite_toy: "Rope",
      kennel: 12,
    });
    expect(writes()[1]?.body).toEqual({
      type: "foster",
      name: "Bob Rivera",
      email: "bob@example.com",
      can_provide_records: true,
    });
  });

  it("sets and clears listing answers without sending compatibility lists", async () => {
    stub.handler = apiHandler;
    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-2026-001",
      "--set",
      "good_with_dogs=Yes",
      "--set",
      "housetrained=Unknown",
      "--set",
      "shots_current:=null",
      "--set",
      "good_with_cats=no",
      "--set",
      "good_with_children=false",
    ]);
    expect(result.code).toBe(0);
    expect(writes()[0]?.body).toEqual({
      good_with_dogs: true,
      housetrained: null,
      shots_current: null,
      good_with_cats: false,
      good_with_children: false,
    });
  });

  it("checks listing options and species in a dry run", async () => {
    routes({
      "GET /api/pets/custom-fields": () => ({
        body: petForm({
          fields: [
            ...PET_FIELDS,
            ...["declawed", "good_with_children"].map((key) =>
              field(key, key, "boolean"),
            ),
          ],
        }),
      }),
    });
    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-2026-001",
      "--dry-run",
      "--set",
      "declawed=yes",
      "--set",
      "good_with_children=maybe",
    ]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("only available for cats");
    expect(result.stderr).toContain("good_with_children must be true or false");
    expect(writes()).toEqual([]);
  });

  it("puts --set on top of piped JSON with --file -", async () => {
    stub.handler = apiHandler;

    await run(
      stub.url,
      ["pets", "update", "DOG-2026-001", "--file", "-", "--set", "status=hold"],
      { stdin: JSON.stringify({ description: "Calm", status: "available" }) },
    );

    expect(writes()[0]?.body).toEqual({ description: "Calm", status: "hold" });
  });

  it("never reads stdin for --set alone, so an open stdin can't hang it", async () => {
    stub.handler = apiHandler;
    let read = false;

    const result = await run(
      stub.url,
      ["pets", "update", "DOG-2026-001", "--set", "status=hold"],
      {
        readStdin: () => {
          read = true;
          return new Promise<string>(() => {});
        },
      },
    );

    expect(result.code).toBe(0);
    expect(read).toBe(false);
    expect(writes()[0]?.body).toEqual({ status: "hold" });
  }, 2000);

  it("reads the payload from stdin, --file -, and --file <path>, and refuses two sources", async () => {
    stub.handler = apiHandler;
    const payload = petJson();

    const piped = await run(stub.url, ["pets", "create"], { stdin: payload });
    const dash = await run(stub.url, ["pets", "create", "--file", "-"], {
      stdin: payload,
    });
    const file = await run(stub.url, ["pets", "create", "--file", "pet.json"], {
      files: { "pet.json": payload },
    });
    const both = await run(stub.url, [
      "pets",
      "create",
      "--data",
      payload,
      "--file",
      "pet.json",
    ]);
    const none = await run(stub.url, ["pets", "create"]);

    expect([piped.code, dash.code, file.code]).toEqual([0, 0, 0]);
    expect(both.stderr).toContain("Use --data or --file, not both.");
    expect(none.stderr).toContain("No payload given.");
    expect(stub.requests).toHaveLength(3);
  });

  it("updates by custom_id, sending null to clear and the expected updated_at", async () => {
    stub.handler = apiHandler;

    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-2026-001",
      "--set",
      "weight:=null",
      "--set",
      "status=Medical Treatment",
      "--expected-updated-at",
      "2026-11-28T21:28:11.123456+00:00",
    ]);

    expect(result.code).toBe(0);
    expect(stub.requests[0]?.path).toBe("/api/pets/DOG-2026-001");
    expect(stub.requests[0]?.body).toEqual({
      weight: null,
      status: "Medical Treatment",
    });
    expect(stub.requests[0]?.headers["x-expected-updated-at"]).toBe(
      "2026-11-28T21:28:11.123456+00:00",
    );
  });

  it("points a custom_field_data payload at plain keys", async () => {
    const data = await run(stub.url, [
      "pets",
      "create",
      "--data",
      petJson({ custom_field_data: { favorite_toy: "Rope" } }),
    ]);
    const set = await run(stub.url, [
      "pets",
      "update",
      "DOG-1",
      "--set",
      "custom_field_data.kennel=A12",
    ]);

    expect(data.code).toBe(2);
    expect(data.stderr).toContain(
      "custom_field_data was removed in 3.0. Use top-level keys for workspace fields",
    );
    expect(set.stderr).toContain("custom_field_data was removed in 3.0.");
    expect(stub.requests).toHaveLength(0);
  });

  it("refuses a create missing a required pet field before sending, with exit code 2", async () => {
    const result = await run(stub.url, ["pets", "create", "--set", "name=Max"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(
      "Pet is missing required fields: species, sex, age_category, status",
    );
    expect(stub.requests).toHaveLength(0);
  });

  it("fills the person type from --type and refuses a mismatch", async () => {
    stub.handler = apiHandler;

    await run(stub.url, [
      "people",
      "create",
      "--type",
      "foster",
      "--set",
      "name=Bob Rivera",
      "--set",
      "capacity=2",
    ]);
    const mismatch = await run(stub.url, [
      "people",
      "create",
      "--type",
      "foster",
      "--data",
      '{"type":"adopter","name":"Jane"}',
    ]);

    expect(stub.requests[0]?.body).toEqual({
      type: "foster",
      name: "Bob Rivera",
      capacity: 2,
    });
    expect(mismatch.code).toBe(2);
    expect(mismatch.stderr).toContain(
      `--type foster doesn't match "type": "adopter"`,
    );
  });
});

describe("dry runs", () => {
  it("checks a create against the workspace form and lists every problem", async () => {
    stub.handler = apiHandler;

    const result = await run(stub.url, [
      "pets",
      "create",
      "--dry-run",
      "--data",
      JSON.stringify({
        name: "Max",
        species: "dog",
        sex: "male",
        age_category: "young",
        status: "adopted",
        size: "huge",
        favourite_toy: "Rope",
      }),
    ]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(
      "This pet doesn't fit the Demo Rescue pet form:",
    );
    expect(result.stderr).toContain(
      '  - status: "adopted" isn\'t one of: available, hold, intake, medical_treatment',
    );
    expect(result.stderr).toContain(
      '  - size: "huge" isn\'t one of: x_small, small, medium, large',
    );
    expect(result.stderr).toContain(
      "  - favourite_toy isn't a field on this form",
    );
    expect(paths()).toEqual(["GET /api/pets/custom-fields"]);
  });

  it("shows a create that fits, labeled in a terminal and with the keys the API stores in JSON, without saving", async () => {
    stub.handler = apiHandler;
    const data = petJson({
      status: "Intake",
      size: "Extra Small",
      good_with: ["Kids", "First-Time Owners"],
    });

    const table = await run(
      stub.url,
      ["pets", "create", "--dry-run", "--data", data],
      { tty: true },
    );
    const json = await run(stub.url, [
      "pets",
      "create",
      "--dry-run",
      "--data",
      data,
    ]);

    expect(table.stdout).toContain("Checked against the Demo Rescue pet form.");
    expect(table.stdout).toMatch(/Size\s+Extra Small/);
    expect(table.stdout).toMatch(
      /Good with \(Deprecated\)\s+Kids, First-Time Owners/,
    );
    expect(table.stdout).toContain("Nothing was saved.");
    expect(json.json()).toEqual({
      ...MINIMAL_PET,
      status: "intake",
      size: "x_small",
      good_with: ["kids", "first_time_owners"],
    });
    expect(stub.requests.every((request) => request.method === "GET")).toBe(
      true,
    );
  });

  it("refuses hold_until on a create unless the status is Hold or Stray", async () => {
    stub.handler = apiHandler;
    const create = (status: string) =>
      run(stub.url, [
        "pets",
        "create",
        "--dry-run",
        "--data",
        petJson({ status, hold_until: "2027-01-01" }),
      ]);

    const intake = await create("intake");
    const hold = await create("Hold");

    expect(intake.code).toBe(2);
    expect(intake.stderr).toContain(
      "hold_until is saved only while the status is Hold or Stray",
    );
    expect(hold.code).toBe(0);
  });

  it("shows only the fields an update would change, comparing the way the API does", async () => {
    stub.handler = apiHandler;
    const pet = makePet();

    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-2026-001",
      "--dry-run",
      "-o",
      "json",
      "--data",
      JSON.stringify({
        ...pet,
        age_years: "2",
        status: "Medical Treatment",
        size: "Extra Small",
        favorite_toy: "Ball",
      }),
    ]);
    const table = await run(
      stub.url,
      [
        "pets",
        "update",
        "DOG-2026-001",
        "--dry-run",
        "--set",
        "status=hold",
        "--set",
        "weight:=null",
      ],
      { tty: true },
    );

    expect(result.json()).toMatchObject({
      id: PET_ID,
      name: "Max",
      changes: [
        { field: "status", from: "available", to: "medical_treatment" },
        { field: "favorite_toy", from: "Rope", to: "Ball" },
      ],
    });
    expect(table.stdout).toContain("Proposed update · Max");
    expect(table.stdout).toMatch(/Status\s+Available → Hold/);
    expect(table.stdout).toMatch(/Weight\s+45lbs → \(cleared\)/);
    expect(stub.requests.every((request) => request.method === "GET")).toBe(
      true,
    );
  });

  it("refuses an update dry run that clears a required field or names an unknown one", async () => {
    stub.handler = apiHandler;

    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-2026-001",
      "--dry-run",
      "--set",
      "sex:=null",
      "--set",
      "nickname=Maxi",
    ]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(
      "sex is required on this form, so it can't be cleared",
    );
    expect(result.stderr).toContain("nickname isn't a field on this form");
  });

  it("checks a person against their type's form", async () => {
    stub.handler = apiHandler;

    const missing = await run(stub.url, [
      "people",
      "create",
      "--type",
      "adopter",
      "--set",
      "name=Jane Smith",
      "--dry-run",
    ]);
    const fits = await run(stub.url, [
      "people",
      "create",
      "--type",
      "adopter",
      "--set",
      "name=Jane Smith",
      "--set",
      "email=jane@example.com",
      "--set",
      "home_type=House",
      "--set",
      "can_provide_records=true",
      "--dry-run",
    ]);
    const foster = await run(stub.url, [
      "people",
      "create",
      "--type",
      "adopter",
      "--set",
      "name=Jane Smith",
      "--set",
      "email=jane@example.com",
      "--set",
      "home_type=house",
      "--set",
      "capacity=2",
      "--dry-run",
    ]);

    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain(
      "Person is missing required fields: email",
    );
    expect(fits.json()).toEqual({
      type: "adopter",
      name: "Jane Smith",
      email: "jane@example.com",
      home_type: "house",
      can_provide_records: true,
    });
    expect(foster.stderr).toContain("capacity isn't a field on this form");
    expect(stub.requests.every((request) => request.method === "GET")).toBe(
      true,
    );
  });

  it("exports a write as cURL without an API key or a request", async () => {
    const result = await run(
      stub.url,
      [
        "pets",
        "update",
        "DOG-2026-001",
        "--set",
        "weight:=null",
        "--export",
        "curl",
        "--idempotency-key",
        "fix-weight",
      ],
      { env: {} },
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      [
        `curl --fail-with-body -X PATCH '${stub.url}/api/pets/DOG-2026-001' \\`,
        '  -H "X-API-Key: $PAWPLACER_API_KEY" \\',
        "  -H 'Content-Type: application/json' \\",
        "  -H 'X-Api-Version: 3.3.0' \\",
        "  -H 'Idempotency-Key: fix-weight' \\",
        `  --data-binary '{\n  "weight": null\n}'\n`,
      ].join("\n"),
    );
    expect(stub.requests).toHaveLength(0);
  });

  it("refuses to export a person without a type or name", async () => {
    const result = await run(
      stub.url,
      ["people", "create", "--set", "name=Jane", "--export", "curl"],
      { env: {} },
    );

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Person is missing required fields: type.");
  });
});

describe("errors", () => {
  it("explains a stale update and shows the pet's current updated_at", async () => {
    routes({
      "PATCH /api/pets/DOG-1": () => ({
        status: 412,
        body: {
          error: "This pet changed after your integration read it.",
          code: "stale_update",
          current_updated_at: "2026-11-28T21:30:00.654321+00:00",
          request_id: "req-412",
        },
      }),
    });

    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-1",
      "--set",
      "description=New bio",
      "--expected-updated-at",
      "2026-11-28T21:28:11.123456+00:00",
    ]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("API error 412 [stale_update]");
    expect(result.stderr).toContain(
      "The pet's updated_at is now 2026-11-28T21:30:00.654321+00:00.",
    );
    expect(result.stderr).toContain("Hint: Nothing was saved.");
    expect(result.stderr).toContain("Request ID: req-412");
    expect(stub.requests).toHaveLength(1);
  });

  it("shows the API's message, code, details, hint, and request ID", async () => {
    routes({
      "POST /api/pets": () => ({
        status: 403,
        body: {
          error: "This API key does not have write access.",
          code: "insufficient_scope",
          request_id: "req-123",
        },
      }),
      "POST /api/people": () => ({
        status: 400,
        body: {
          error: "Validation failed",
          code: "validation_failed",
          details: [{ field: "email", error: "must be an email address" }],
        },
      }),
    });

    const scope = await run(stub.url, ["pets", "create", "--data", petJson()]);
    const details = await run(stub.url, [
      "people",
      "create",
      "--data",
      '{"type":"adopter","name":"Jane","email":"nope"}',
    ]);

    expect(scope.code).toBe(1);
    expect(scope.stderr).toContain(
      "API error 403 [insufficient_scope] This API key does not have write access.",
    );
    expect(scope.stderr).toContain("Hint: This key is Read only.");
    expect(scope.stderr).toContain("Request ID: req-123");
    expect(details.stderr).toContain("- email: must be an email address");
  });

  it("refuses an API that doesn't speak 3.x", async () => {
    routes({
      "GET /api/pets": () => ({
        body: page([]),
        headers: { "x-api-version": "2.1.0" },
      }),
    });

    const result = await run(stub.url, ["pets", "list"]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      "This PawPlacer API doesn't support SDK 3 yet",
    );
  });

  it("names the API URL when it can't connect, and asks for a key when there is none", async () => {
    const offline = await run("http://127.0.0.1:1", [
      "pets",
      "create",
      "--data",
      petJson(),
    ]);
    const keyless = await run(stub.url, ["pets", "list"], { env: {} });

    expect(offline.code).toBe(1);
    expect(offline.stderr).toContain("Couldn't reach http://127.0.0.1:1");
    expect(keyless.code).toBe(2);
    expect(keyless.stderr).toContain(
      "No API key. Run `pawplacer login`, set PAWPLACER_API_KEY, or pass --api-key.",
    );
  });

  it("prompts for the key in a terminal", async () => {
    stub.handler = apiHandler;
    const { prompts } = scriptedPrompts({
      "PawPlacer API key": "ppk_live_prompted.secret",
    });

    const result = await run(stub.url, ["pets", "list", "-o", "json"], {
      env: {},
      interactive: true,
      prompts,
    });

    expect(result.code).toBe(0);
    expect(stub.requests[0]?.headers["x-api-key"]).toBe(
      "ppk_live_prompted.secret",
    );
  });

  it("points 1.x commands and flags at their replacements", async () => {
    const hints = await Promise.all(
      [
        ["pets", "search", "dog"],
        ["pets", "custom-fields"],
        ["pets", "create", "--stdin"],
        ["pets", "create", "--json", '{"name":"Max"}'],
        ["pets", "list", "--compact"],
        ["pets", "list", "--no-cache"],
      ].map((args) => run(stub.url, args)),
    );

    expect(hints.map((result) => result.code)).toEqual([2, 2, 2, 2, 2, 2]);
    expect(hints.map((result) => result.stderr.split("\n")[0])).toEqual([
      "`pets search` was removed in 3.0. Use `pawplacer pets list --search <query>`.",
      "`pets custom-fields` was removed in 3.0. Use `pawplacer pets form`; its JSON has the fields under `fields`.",
      "--stdin was removed in 3.0. Use --file -, or pipe the JSON in.",
      "--json was removed in 3.0. Use --data '<json>' or --set key=value.",
      "--compact was removed in 3.0. Use -o ndjson for one JSON record per line.",
      "--no-cache was removed in 3.0. Leave it out: the CLI always reads fresh data.",
    ]);
    expect(stub.requests).toHaveLength(0);
  });

  it("exits 2 for usage errors and 0 for --help", async () => {
    const unknown = await run(stub.url, ["pets", "nope"]);
    const badType = await run(stub.url, ["people", "list", "--type", "donor"]);
    const help = await run(stub.url, ["people", "list", "--help"]);

    expect(unknown.code).toBe(2);
    expect(badType.code).toBe(2);
    expect(badType.stderr).toContain(
      "--type must be one of: adopter, foster, surrender, volunteer.",
    );
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("--type <type>");
    expect(help.stdout).toContain("repeat it for any of several");
  });
});

describe("errors for automation", () => {
  it("writes one JSON error line to stderr when stderr isn't a terminal", async () => {
    routes({
      [`GET /api/pets/${PET_ID}`]: () => ({
        status: 404,
        body: {
          error: "Pet not found",
          code: "pet_not_found",
          request_id: "req_1",
        },
      }),
    });

    const piped = await run(stub.url, ["pets", "get", PET_ID, "-o", "json"], {
      stderrTTY: false,
    });
    const usage = await run(
      stub.url,
      ["pets", "update", "DOG-1", "--set", "name:="],
      { stderrTTY: false },
    );

    expect(piped.code).toBe(1);
    expect(JSON.parse(piped.stderr)).toEqual({
      error: {
        code: "pet_not_found",
        message: "Pet not found",
        status: 404,
        requestId: "req_1",
        retryable: false,
        hint: "Check the pet's UUID or custom_id, or find it with `pawplacer pets list --search <name>`.",
      },
    });
    expect(usage.code).toBe(2);
    expect(JSON.parse(usage.stderr).error).toMatchObject({
      code: "usage_error",
      retryable: false,
    });
  });

  it("gives the idempotency key to retry an unconfirmed save, in text and JSON", async () => {
    routes({
      "POST /api/people": () => ({ status: 500, body: { error: "boom" } }),
    });
    const args = [
      "people",
      "create",
      "--data",
      '{"type":"adopter","name":"Jane"}',
      "--idempotency-key",
      "person-key",
    ];

    const human = await run(stub.url, args);
    const machine = await run(stub.url, args, { stderrTTY: false });

    expect(human.stderr).toContain("rerun with --idempotency-key person-key");
    expect(JSON.parse(machine.stderr).error).toMatchObject({
      code: "http_500",
      retryable: true,
      idempotencyKey: "person-key",
    });
    expect(
      new Set(
        stub.requests.map((request) => request.headers["idempotency-key"]),
      ),
    ).toEqual(new Set(["person-key"]));
  });

  it("sends a key outside printable ASCII the way the SDK encodes it, in a save and a cURL export", async () => {
    stub.handler = apiHandler;
    const args = [
      "pets",
      "update",
      "DOG-2026-001",
      "--set",
      "description=uk",
      "--idempotency-key",
      "clé ✓",
    ];

    const saved = await run(stub.url, args);
    const curl = await run(stub.url, [...args, "--export", "curl"], {
      env: {},
    });

    const [write] = writes();
    expect(saved.code).toBe(0);
    expect(write?.headers["idempotency-key"]).toBe("cl%C3%A9%20%E2%9C%93");
    expect(curl.stdout).toContain(
      `-H 'Idempotency-Key: ${write?.headers["idempotency-key"]}'`,
    );
  });

  it("quotes a key the shell would split in the rerun hint", async () => {
    routes({
      "PATCH /api/pets/DOG-2026-001": () => ({
        status: 500,
        body: { error: "boom" },
      }),
    });

    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-2026-001",
      "--set",
      "description=uk",
      "--idempotency-key",
      "clé ✓",
    ]);

    expect(result.stderr).toContain("rerun with --idempotency-key 'clé ✓'.");
  });

  it("reports a request the SDK can't build as a usage error, without a rerun hint", async () => {
    stub.handler = apiHandler;

    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-2026-001",
      "--set",
      "description=uk",
      "--expected-updated-at",
      "2026-11-28T21:28:11Z ✓",
    ]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(
      "The X-Expected-Updated-At header can't be sent",
    );
    expect(result.stderr).not.toContain("rerun");
    expect(writes()).toEqual([]);
  });

  it("never lets a failed update check fail the command, and logs requests with --debug", async () => {
    stub.handler = apiHandler;
    const before = console.debug;

    const result = await run(stub.url, ["pets", "list", "--debug"], {
      updateCheck: () => Promise.reject(new Error("offline")),
    });

    expect(result.code).toBe(0);
    expect(console.debug).toBe(before);
    expect(result.stderr).toContain("GET /api/pets");
  });

  it("checks for updates only when stderr is a terminal and --quiet is off", async () => {
    stub.handler = apiHandler;
    let checks = 0;
    const updateCheck = async () => {
      checks += 1;
      return "Update available";
    };

    const shown = await run(stub.url, ["pets", "list"], { updateCheck });
    await run(stub.url, ["pets", "list"], { updateCheck, stderrTTY: false });
    await run(stub.url, ["pets", "list", "--quiet"], { updateCheck });

    expect(shown.stderr).toContain("Update available");
    expect(checks).toBe(1);
  });

  it("waits for stdout to drain while streaming records", async () => {
    routes({
      "GET /api/pets": (request) => ({
        body: page(
          [makePet({ id: `pet-${request.query.get("cursor") ?? 0}` })],
          {
            hasMore: !request.query.has("cursor"),
            nextCursor: request.query.has("cursor") ? null : "1",
          },
        ),
      }),
    });
    const lines: string[] = [];
    let drains = 0;
    const stdout = {
      write: (chunk: string) => {
        lines.push(chunk);
        return false;
      },
      once: (_event: string, listener: () => void) => {
        drains += 1;
        setTimeout(listener, 1);
        return stdout;
      },
    };

    const result = await run(
      stub.url,
      ["pets", "list", "--all", "--limit", "1", "-o", "ndjson"],
      { stdout },
    );

    expect(result.code).toBe(0);
    expect(lines).toHaveLength(2);
    expect(drains).toBe(2);
  });
});

describe("login and doctor", () => {
  it("checks the key, saves it privately, and uses it and its URL until logout", async () => {
    stub.handler = apiHandler;
    const home = configHome();
    const env = { XDG_CONFIG_HOME: home };

    const login = await run(
      stub.url,
      ["login", "--api-key", "ppk_live_saved.secret"],
      { env, tty: true },
    );
    const path = join(home, "pawplacer", "credentials.json");
    expect(login.code).toBe(0);
    expect(login.stdout).toContain("Saved your API key (ppk_live_saved.***)");
    expect(login.stdout).toContain("It can read 1 pet.");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, "pawplacer")).mode & 0o777).toBe(0o700);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      apiKey: "ppk_live_saved.secret",
      apiUrl: stub.url,
    });

    const list = await run(stub.url, ["pets", "list"], {
      env,
      withoutApiUrl: true,
    });
    const doctor = await run(stub.url, ["doctor"], {
      env,
      withoutApiUrl: true,
      tty: true,
    });
    const logout = await run(stub.url, ["logout"], { env, tty: true });
    const after = await run(stub.url, ["pets", "list"], {
      env,
      withoutApiUrl: true,
    });

    expect(list.code).toBe(0);
    expect(stub.requests[1]?.headers["x-api-key"]).toBe(
      "ppk_live_saved.secret",
    );
    expect(doctor.stdout).toContain(`pawplacer login (${path})`);
    expect(doctor.stdout).toMatch(/Server API version\s+3\.3\.0/);
    expect(logout.stdout).toContain("Deleted the saved API key.");
    expect(after.code).toBe(2);
  });

  it("lets PAWPLACER_API_KEY win, never sends the saved key elsewhere, and saves nothing when the key is refused", async () => {
    routes({
      "GET /api/pets": (request) =>
        request.headers["x-api-key"] === "ppk_live_bad.secret"
          ? {
              status: 401,
              body: { error: "Invalid API key", code: "invalid_api_key" },
            }
          : apiHandler(request),
    });
    const home = configHome();
    await run(stub.url, ["login", "--api-key", "ppk_live_saved.secret"], {
      env: { XDG_CONFIG_HOME: home },
    });

    const envWins = await run(
      stub.url,
      ["login", "--api-key", "ppk_live_saved.secret"],
      {
        env: {
          XDG_CONFIG_HOME: home,
          PAWPLACER_API_KEY: "ppk_live_env.secret",
        },
        tty: true,
      },
    );
    const elsewhere = await run("http://127.0.0.1:9", ["pets", "list"], {
      env: { XDG_CONFIG_HOME: home },
    });
    const refusedHome = configHome();
    const refused = await run(stub.url, ["login"], {
      env: { XDG_CONFIG_HOME: refusedHome },
      stdin: "ppk_live_bad.secret\n",
    });

    expect(envWins.stdout).toContain(
      "PAWPLACER_API_KEY is set, so commands use it instead",
    );
    expect(elsewhere.code).toBe(2);
    expect(elsewhere.stderr).toContain(
      `The key saved by \`pawplacer login\` is for ${stub.url}`,
    );
    expect(refused.code).toBe(1);
    expect(existsSync(join(refusedHome, "pawplacer", "credentials.json"))).toBe(
      false,
    );
  });

  it("reports the masked key, API version, rate limit, and sample-data state", async () => {
    routes({
      "GET /api/pets/custom-fields": () => ({
        body: petForm({ workspace: { name: "Xiao's Place" } }),
        headers: { "x-request-id": "req-pet-form" },
      }),
      "GET /api/pets": () => ({
        body: page([makePet()], { total: 249 }),
        headers: {
          "x-request-id": "req-1",
          "x-ratelimit-limit": "2000",
          "x-ratelimit-remaining": "1999",
          "x-ratelimit-reset": "1800000000",
          "x-pawplacer-sample-data": "true",
        },
      }),
    });

    const result = await run(stub.url, ["doctor", "--quiet"]);

    expect(result.code).toBe(0);
    expect(result.json()).toMatchObject({
      apiKey: "ppk_live_test.***",
      apiVersion: "3.3.0",
      petsVisible: 249,
      rateLimit: { limit: 2000, remaining: 1999 },
      requestId: "req-1",
      formRequestId: "req-pet-form",
      workspace: "Xiao's Place",
      sampleData: true,
    });
    expect(result.stdout).not.toContain("secret");
  });

  it("says when the server's API is too old for this CLI", async () => {
    routes({
      "GET /api/pets": () => ({
        body: page([]),
        headers: { "x-api-version": "2.1.0" },
      }),
    });

    const result = await run(stub.url, ["doctor"], { tty: true });

    expect(result.code).toBe(1);
    expect(result.stdout).toContain(
      `✗ The check against ${stub.url} failed: This PawPlacer API doesn't support SDK 3 yet`,
    );
  });
});

describe("updates follow the API's rules", () => {
  const dryRun = (...args: string[]) =>
    run(stub.url, ["pets", "update", "DOG-2026-001", "--dry-run", ...args]);

  it("skips read-only keys, an unchanged echo, and status_change_notes: null", async () => {
    stub.handler = apiHandler;

    const result = await dryRun(
      "-o",
      "json",
      "--data",
      JSON.stringify({
        ...makePet(),
        id: "other",
        created_at: "2020-01-01",
        is_sample: true,
        status_change_notes: null,
      }),
    );

    expect(result.code).toBe(0);
    expect(result.json().changes).toEqual([]);
  });

  it("refuses what the API refuses, naming the pet's form", async () => {
    routes({
      "GET /api/pets/custom-fields": () => ({
        body: petForm({
          fields: PET_FIELDS.map((field) =>
            field.key === "status"
              ? {
                  ...field,
                  options: [
                    ...(field.options ?? []),
                    { value: "adopted", label: "Adopted", settable: false },
                  ],
                }
              : field,
          ),
        }),
      }),
    });

    const notes = await dryRun("--set", "status_change_notes=Back from vet");
    const cleared = await dryRun(
      "--set",
      "visible_to_adopters:=null",
      "--set",
      "coat_length=short",
    );
    const adopted = await dryRun("--set", "status=Adopted");

    expect(notes.code).toBe(2);
    expect(notes.stderr).toContain(
      "This pet doesn't fit the Demo Rescue pet form:",
    );
    expect(notes.stderr).toContain(
      "status_change_notes is saved only with a status change: send status too",
    );
    expect(cleared.stderr).toContain("visible_to_adopters can't be cleared");
    expect(cleared.stderr).toContain("coat_length isn't a field on this form");
    expect(adopted.stderr).toContain(
      `status: "Adopted" can't be set through the API`,
    );
  });

  it("lets birthday win over age_years and age_months", async () => {
    stub.handler = apiHandler;

    const result = await dryRun(
      "-o",
      "json",
      "--set",
      "birthday=2025-03-14",
      "--set",
      "age_years=7",
    );

    expect(result.json().changes).toEqual([
      { field: "birthday", from: "2024-03-01", to: "2025-03-14" },
    ]);
  });

  it("refuses an age_category change while the pet has a birthday, unless the update clears it", async () => {
    stub.handler = apiHandler;

    const dated = await dryRun("--set", "age_category=baby");
    const redated = await dryRun(
      "--set",
      "age_category=baby",
      "--set",
      "birthday=2026-06-01",
    );
    const cleared = await dryRun(
      "-o",
      "json",
      "--set",
      "age_category=Baby",
      "--set",
      "birthday:=null",
    );
    const unchanged = await dryRun("--set", "age_category=Young");

    expect(dated.code).toBe(2);
    expect(dated.stderr).toContain(
      "age_category follows birthday: change birthday instead, or clear birthday in the same update",
    );
    expect(redated.code).toBe(2);
    expect(cleared.json().changes).toEqual([
      { field: "age_category", from: "young", to: "baby" },
      { field: "birthday", from: "2024-03-01", to: null },
    ]);
    expect(unchanged.code).toBe(0);
  });

  it("lets age_category change on a pet without a birthday, unless the update sets an age", async () => {
    routes({
      "GET /api/pets/DOG-2026-001": () => ({
        body: makePet({ birthday: null, age_years: null, age_months: null }),
      }),
    });

    const ageless = await dryRun("--set", "age_category=baby");
    const aged = await dryRun(
      "--set",
      "age_category=baby",
      "--set",
      "age_years=1",
    );

    expect(ageless.code).toBe(0);
    expect(aged.code).toBe(2);
  });

  it("refuses a vet given by name, as the API does, and takes one of the form's vet IDs", async () => {
    const vetId = "0b5c1f7e-2d3a-4e8b-9c6d-1a2b3c4d5e6f";
    routes({
      "GET /api/pets/custom-fields": () => ({
        body: petForm({
          fields: [
            ...PET_FIELDS,
            field("primary_veterinarian_id", "Veterinarian", "select", {
              options: [{ value: vetId, label: "Dr. Smith" }],
            }),
          ],
        }),
      }),
    });

    const byName = await dryRun("--set", "primary_veterinarian_id=Dr. Smith");
    const otherVet = await dryRun(
      "--set",
      "primary_veterinarian_id=7d2c6a10-4b8e-4f61-9a3d-2e5b8c1f0a11",
    );
    const byId = await dryRun(
      "-o",
      "json",
      "--set",
      `primary_veterinarian_id=${vetId.toUpperCase()}`,
    );

    expect(byName.code).toBe(2);
    expect(byName.stderr).toContain(
      "primary_veterinarian_id must be a valid UUID",
    );
    expect(otherVet.code).toBe(2);
    expect(otherVet.stderr).toContain(
      `primary_veterinarian_id: "7d2c6a10-4b8e-4f61-9a3d-2e5b8c1f0a11" isn't one of: ${vetId}`,
    );
    expect(byId.json().changes).toEqual([
      { field: "primary_veterinarian_id", to: vetId },
    ]);
  });

  it("refuses hold_until unless the status after the update is Hold or Stray", async () => {
    stub.handler = apiHandler;

    const available = await dryRun(
      "--set",
      "status=available",
      "--set",
      "hold_until=2027-03-01",
    );
    const alone = await dryRun("--set", "hold_until=2027-03-01");
    const hold = await dryRun(
      "--set",
      "status=Hold",
      "--set",
      "hold_until=2027-03-01",
    );

    expect(available.code).toBe(2);
    expect(available.stderr).toContain(
      "hold_until is saved only while the status is Hold or Stray: send a Hold or Stray status with it, or leave hold_until out",
    );
    expect(alone.code).toBe(2);
    expect(hold.code).toBe(0);
  });

  it("reads internal fields for the comparison when the key may", async () => {
    routes({
      [`GET /api/pets/${PET_ID}`]: (request) => ({
        body: makePet(
          request.query.get("include_internal") === "true"
            ? { microchip_id: "985112003456789" }
            : {},
        ),
      }),
    });

    const result = await dryRun(
      "-o",
      "json",
      "--set",
      "microchip_id=985112003456789",
    );

    expect(result.json().changes).toEqual([]);
    expect(stub.requests.some((r) => r.query.get("include_internal"))).toBe(
      true,
    );
  });

  it("guards the save with the payload's updated_at", async () => {
    stub.handler = apiHandler;

    await run(stub.url, ["pets", "update", "DOG-2026-001"], {
      stdin: JSON.stringify({ ...makePet(), description: "Calm" }),
    });

    expect(writes()[0]?.headers["x-expected-updated-at"]).toBe(
      makePet().updated_at,
    );
  });

  it("checks a surrender's new pets against the pet form", async () => {
    stub.handler = apiHandler;

    const result = await run(stub.url, [
      "people",
      "create",
      "--dry-run",
      "--data",
      JSON.stringify({
        type: "surrender",
        name: "Sam Rivera",
        email: "sam@example.com",
        pets: [{ create: { name: "Biscuit", species: "cat", size: "huge" } }],
      }),
    ]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(
      `pets[0].create: size: "huge" isn't one of`,
    );
    expect(result.stderr).toContain(
      "pets[0].create: Pet is missing required fields: sex, age_category, status",
    );
  });
});

describe("terminals, stdin, and output details", () => {
  it("prompts only with stdin and stderr terminals and CI unset", async () => {
    stub.handler = apiHandler;
    const { asked, prompts } = scriptedPrompts();
    const terminals = { prompts, stdinTTY: true, stderrTTY: true };

    const ci = await run(stub.url, ["pets", "create"], {
      ...terminals,
      env: { CI: "true", PAWPLACER_API_KEY: API_KEY },
    });
    const piped = await run(stub.url, ["pets", "create"], {
      ...terminals,
      stderrTTY: false,
    });

    expect(asked).toEqual([]);
    expect(ci.stderr).toContain("No payload given.");
    expect(piped.code).toBe(2);
  });

  it("reads --file - to the end of stdin, even from a terminal", async () => {
    stub.handler = apiHandler;

    const result = await run(stub.url, ["pets", "create", "--file", "-"], {
      stdin: petJson(),
      stdinTTY: true,
      interactive: false,
    });

    expect(result.code).toBe(0);
    expect(writes()[0]?.body).toEqual(JSON.parse(petJson()));
  });

  it("gives --timeout to the client as each call's budget", async () => {
    routes({
      "GET /api/pets": () => ({ delayMs: 400, body: page([]) }),
    });

    const result = await run(stub.url, ["pets", "list", "--timeout", "50"]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Hint: Raise --timeout");
  });

  it("refuses plain http:// except on this machine", async () => {
    const remote = await run("http://api.example.com", ["pets", "list"]);
    const loopback = await run("http://[::1]:9", ["pets", "list"]);

    expect(remote.code).toBe(2);
    expect(remote.stderr).toContain(
      "--api-url must use https:// (http:// is only for localhost, 127.0.0.1, or [::1]).",
    );
    expect(loopback.code).toBe(1);
  });

  it("answers bare `pawplacer` with help, or one JSON error line off a terminal", async () => {
    const human = await run(stub.url, []);
    const machine = await run(stub.url, [], { stderrTTY: false });

    expect(human.code).toBe(2);
    expect(human.stderr).toContain("Usage: pawplacer [options] [command]");
    expect(machine.code).toBe(2);
    expect(JSON.parse(machine.stderr).error.code).toBe("usage_error");
  });

  it("points the renamed 3.0 commands at their new forms", async () => {
    const [json, contracts, form] = await Promise.all(
      [
        ["pets", "list", "--json"],
        ["contracts", "--type", "adopter"],
        ["people", "form", "--type", "adopter"],
      ].map((args) => run(stub.url, args)),
    );

    expect(json.stderr).toContain("Use -o json");
    expect(contracts.stderr).toContain("Use `pawplacer contract <type>`.");
    expect(form.stderr).toContain("`pawplacer people form <type>`");
    expect(stub.requests).toHaveLength(0);
  });

  it("prints a CSV header with zero rows, and says when more pages match", async () => {
    routes({
      "GET /api/pets": (request) =>
        request.query.get("search") === "nobody"
          ? { body: page([]) }
          : {
              body: page([makePet()], { total: 41, hasMore: true }),
            },
    });

    const empty = await run(stub.url, [
      "pets",
      "list",
      "--search",
      "nobody",
      "-o",
      "csv",
    ]);
    const more = await run(stub.url, ["pets", "list", "-o", "ndjson"]);
    const quiet = await run(stub.url, ["pets", "list", "-o", "csv", "--quiet"]);

    expect(empty.stdout).toMatch(/^id,birthday_estimated,.*,favorite_toy\n$/);
    expect(more.stderr).toContain(
      "Printed 1 pet of 41. Add --all for every page.",
    );
    expect(quiet.stderr).toBe("");
  });

  it("keeps phone numbers in CSV and folds multi-line values in tables", async () => {
    routes({
      "GET /api/people": () => ({
        body: page([makePerson({ phone: "+1 555 0100", name: "-Jane" })]),
      }),
      "GET /api/pets": () => ({
        body: page([makePet({ name: "Max\nthe dog" })]),
      }),
    });

    const csv = await run(stub.url, [
      "people",
      "list",
      "-o",
      "csv",
      "--fields",
      "name,phone",
    ]);
    const table = await run(stub.url, ["pets", "list"], { tty: true });

    expect(csv.stdout).toBe("name,phone\n'-Jane,+1 555 0100\n");
    expect(table.stdout).toContain("Max ↵ the dog");
  });

  it("returns the full list shape for --all JSON", async () => {
    stub.handler = apiHandler;

    const result = await run(stub.url, ["pets", "list", "--all"]);

    expect({ ...result.json(), data: [] }).toEqual({
      data: [],
      total: 1,
      limit: 1,
      offset: 0,
      hasMore: false,
      nextCursor: null,
    });
  });
});

describe("saved credentials", () => {
  it("tightens an existing config folder and warns about a readable key file", async () => {
    stub.handler = apiHandler;
    const home = configHome();
    const dir = join(home, "pawplacer");
    mkdirSync(dir, { mode: 0o755 });
    const env = { XDG_CONFIG_HOME: home };

    await run(stub.url, ["login", "--api-key", "ppk_live_saved.secret"], {
      env,
    });
    const dirMode = statSync(dir).mode & 0o777;
    chmodSync(join(dir, "credentials.json"), 0o644);
    const loose = await run(stub.url, ["pets", "list"], {
      env,
      withoutApiUrl: true,
    });

    expect(dirMode).toBe(0o700);
    expect(loose.code).toBe(0);
    expect(loose.stderr).toContain("can be read by other users");
    expect(readdirSync(dir)).toEqual(["credentials.json"]);
  });
});

describe("drafts", () => {
  it("creates a pending prescreen without full form answers", async () => {
    stub.handler = apiHandler;
    const payload = {
      type: "adopter",
      name: "Jane Smith",
      email: "jane@example.com",
      prescreen: true,
    };
    const checked = await run(stub.url, [
      "people",
      "create",
      "--dry-run",
      "--data",
      JSON.stringify(payload),
    ]);
    expect(checked.code, checked.stderr).toBe(0);
    const result = await run(
      stub.url,
      ["people", "create", "--data", JSON.stringify(payload)],
      { tty: true },
    );
    expect(result.code, result.stderr).toBe(0);
    expect(stub.requests.find(({ method }) => method === "POST")?.body).toEqual(
      payload,
    );
  });
  it("submits and labels a general foster application from JSON", async () => {
    stub.handler = apiHandler;
    const payload = {
      type: "foster",
      name: "Jane Smith",
      email: "jane@example.com",
      capacity: 2,
      application: { pet_ids: [] },
    };
    const result = await run(
      stub.url,
      ["people", "create", "--data", JSON.stringify(payload)],
      { tty: true },
    );
    expect(result.code).toBe(0);
    expect(stub.requests.find(({ method }) => method === "POST")?.body).toEqual(
      payload,
    );
    expect(result.stdout).toContain("app-1 · general application · submitted");
  });

  it("shows a surrender's pets and an application readably", async () => {
    stub.handler = apiHandler;

    const surrender = await run(
      stub.url,
      ["people", "create", "--dry-run", "--file", "surrender.json"],
      {
        tty: true,
        files: {
          "surrender.json": JSON.stringify({
            type: "surrender",
            name: "Sam Rivera",
            email: "sam@example.com",
            pets: [
              {
                create: {
                  name: "Biscuit",
                  species: "cat",
                  sex: "male",
                  age_category: "senior",
                  status: "intake",
                },
                reason: "Moving abroad",
                urgency: "high",
              },
              { pet_id: PET_ID, reason: "Moving abroad" },
            ],
          }),
        },
      },
    );
    const application = await run(
      stub.url,
      [
        "people",
        "create",
        "--data",
        JSON.stringify({
          type: "adopter",
          name: "Jane Smith",
          email: "jane@example.com",
          application: { pet_ids: [PET_ID], terms_accepted: true },
        }),
      ],
      { tty: true },
    );

    expect(surrender.code).toBe(0);
    expect(surrender.stdout).toMatch(
      /Pets\s+New cat: Biscuit · Intake · Moving abroad · high urgency\n\s+Pet 550e8400-e29b-41d4-a716-446655440001 · Moving abroad/,
    );
    expect(application.stdout).toMatch(
      new RegExp(`Application\\s+app-1 · pets ${PET_ID} · submitted`),
    );
  });
});

describe("legacy records", () => {
  it("prints pets and people whose core fields are null", async () => {
    routes({
      "GET /api/pets": () => ({
        body: page([makePet({ name: null, species: null, status: null })]),
      }),
      [`GET /api/people/${PERSON_ID}`]: () => ({
        body: makePerson({ name: null }),
      }),
    });

    const pets = await run(stub.url, ["pets", "list"], { tty: true });
    const person = await run(stub.url, ["people", "get", PERSON_ID], {
      tty: true,
    });

    expect(pets.code).toBe(0);
    expect(pets.stdout).toContain("Showing 1-1 of 1 pet.");
    expect(person.code).toBe(0);
    expect(person.stdout.split("\n")[0]).toBe("Not set");
  });
});
