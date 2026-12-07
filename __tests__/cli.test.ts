import { API_VERSION } from "pawplacer-sdk";
import { describe, expect, it } from "vitest";

import {
  API_KEY,
  MINIMAL_PET,
  makePerson,
  makePet,
  PET_ID,
  page,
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
  stub.handler = (request) => {
    const route = table[`${request.method} ${request.path}`];
    return route
      ? route(request)
      : { status: 404, body: { error: "Not found", code: "not_found" } };
  };
}

const petPage =
  (extra: Record<string, unknown> = {}) =>
  () => ({
    body: page("pets", [makePet()], extra),
  });

describe("reading pets", () => {
  it("passes list filters through and prints JSON when piped", async () => {
    routes({ "GET /api/pets": petPage() });

    const result = await run(stub.url, [
      "pets",
      "list",
      "--status",
      "available",
      "--species",
      "dog",
      "--search",
      "max",
      "--since",
      "2026-11-01",
      "--limit",
      "5",
    ]);

    expect(result.code).toBe(0);
    expect(Object.fromEntries(stub.requests[0]?.query ?? [])).toEqual({
      limit: "5",
      search: "max",
      species: "dog",
      status: "available",
      updated_since: "2026-11-01",
    });
    expect(stub.requests[0]?.headers["x-api-key"]).toBe(API_KEY);
    expect(result.json()).toMatchObject({ data: [{ id: PET_ID }], total: 1 });
  });

  it("prints a table in a terminal and JSON with --json", async () => {
    routes({ "GET /api/pets": petPage({ total: 30, hasMore: true }) });

    const table = await run(stub.url, ["pets", "list"], { tty: true });
    expect(table.stdout).toContain("ID");
    expect(table.stdout).toContain("Max");
    expect(table.stdout).toContain(
      "Showing 1-1 of 30 pets. Next page: --offset 20, or --all for everything.",
    );

    const json = await run(stub.url, ["pets", "list", "--json"], { tty: true });
    expect(json.json()).toMatchObject({ total: 30, hasMore: true });
  });

  it("fetches every page with --all", async () => {
    stub.handler = (request) => {
      const offset = Number(request.query.get("offset") ?? 0);
      return {
        body: page(
          "pets",
          [makePet({ id: `pet-${offset}`, name: `Pet ${offset}` })],
          { offset, limit: 1, total: 3, hasMore: offset < 2 },
        ),
      };
    };

    const result = await run(stub.url, [
      "pets",
      "list",
      "--all",
      "--limit",
      "1",
    ]);

    expect(result.code).toBe(0);
    expect(stub.requests).toHaveLength(3);
    expect(result.json()).toEqual({
      data: [
        expect.objectContaining({ id: "pet-0" }),
        expect.objectContaining({ id: "pet-1" }),
        expect.objectContaining({ id: "pet-2" }),
      ],
      total: 3,
    });
  });

  it("rejects bad list options before calling the API", async () => {
    const species = await run(stub.url, [
      "pets",
      "list",
      "--species",
      "lizard",
    ]);
    expect(species.code).toBe(2);
    expect(species.stderr).toContain("--species must be one of: dog, cat");

    const limit = await run(stub.url, ["pets", "list", "--limit", "500"]);
    expect(limit.stderr).toContain("--limit must be a whole number, 1-100.");

    const since = await run(stub.url, ["pets", "list", "--since", "yesterday"]);
    expect(since.stderr).toContain("--since must be an ISO date");

    const allOffset = await run(stub.url, [
      "pets",
      "list",
      "--all",
      "--offset",
      "2",
    ]);
    expect(allOffset.stderr).toContain(
      "--all can't be combined with --offset.",
    );

    expect(stub.requests).toHaveLength(0);
  });

  it("labels sizes in words", async () => {
    routes({
      [`GET /api/pets/${PET_ID}`]: () => ({
        body: makePet({ size: "xSmall" }),
      }),
    });

    const result = await run(stub.url, ["pets", "get", PET_ID], { tty: true });

    expect(result.stdout).toMatch(/Size\s+Extra small/);
  });

  it("fetches a pet by custom_id", async () => {
    routes({ "GET /api/pets/DOG-04": () => ({ body: makePet() }) });

    const result = await run(stub.url, ["pets", "get", "DOG-04"]);

    expect(result.code).toBe(0);
    expect(result.json()).toMatchObject({ id: PET_ID });
  });

  it("shows one pet as readable fields in a terminal", async () => {
    routes({
      [`GET /api/pets/${PET_ID}`]: () => ({
        body: makePet({ custom_field_data: { kennel: "A12" } }),
      }),
    });

    const result = await run(stub.url, ["pets", "get", PET_ID], { tty: true });

    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/^Max\n/);
    expect(result.stdout).toMatch(/Species\s+Dog/);
    expect(result.stdout).toMatch(/Kennel\s+A12/);
  });

  it("warns on stderr when the workspace has sample data", async () => {
    routes({
      "GET /api/pets": () => ({
        body: page("pets", [makePet({ is_sample: true })]),
        headers: { "x-pawplacer-sample-data": "true" },
      }),
    });

    const result = await run(stub.url, ["pets", "list"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("this workspace still has sample data");
    expect(result.json().data[0].is_sample).toBe(true);

    const quiet = await run(stub.url, ["pets", "list", "--quiet"]);
    expect(quiet.stderr).toBe("");
  });
});

describe("forms", () => {
  it("shows the pet form's statuses, species, and fields", async () => {
    routes({
      "GET /api/pets/custom-fields": () => ({
        body: petForm({
          statuses: [
            {
              id: "status-1",
              name: "available",
              label: "Ready for Adoption",
              care_state: "in_care",
            },
          ],
          supported_species: ["dog", "small_furry"],
          custom_fields: [
            {
              field_key: "favorite_toy",
              label: "Favorite toy",
              field_type: "text",
              required: false,
            },
          ],
        }),
      }),
    });

    const result = await run(stub.url, ["pets", "form"], { tty: true });

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Demo Rescue pet form");
    expect(result.stdout).toContain("Dog, Small & furry");
    expect(result.stdout).toContain("Ready for Adoption  available");
    expect(result.stdout).toContain("favorite_toy");
  });

  it("labels the assigned pet apart from the workspace's species, and notes missing statuses", async () => {
    routes({
      "GET /api/pets/custom-fields": () => ({
        body: petForm({
          supported_species: ["cat"],
          record: {
            id: PET_ID,
            species: "dog",
            updated_at: "2026-11-01T00:00:00Z",
          },
        }),
      }),
    });

    const result = await run(stub.url, ["pets", "form", "DOG-04"], {
      tty: true,
    });

    expect(result.stdout).toMatch(/Pet species\s+Dog/);
    expect(result.stdout).toMatch(/Supported species\s+Cat/);
    expect(result.stdout).toContain("No active statuses.");
    expect(result.stdout).toContain("No fields.");
  });

  it("shows a person form without application settings", async () => {
    routes({
      "GET /api/people/custom-fields": () => ({
        body: { type: "volunteer", custom_fields: [] },
      }),
    });

    const result = await run(
      stub.url,
      ["people", "form", "--type", "volunteer"],
      { tty: true },
    );

    expect(result.stdout).toContain("Volunteer form");
    expect(result.stdout).not.toContain("Applications");
  });

  it("loads the form assigned to a pet by custom_id", async () => {
    const record = {
      id: PET_ID,
      species: "dog",
      updated_at: "2026-11-01T00:00:00Z",
    };
    routes({
      "GET /api/pets/custom-fields": () => ({ body: petForm({ record }) }),
    });

    const result = await run(stub.url, ["pets", "form", "DOG-04"]);

    expect(result.code).toBe(0);
    expect(stub.requests[0].query.get("pet")).toBe("DOG-04");
    expect(result.json()).toMatchObject({ record });
  });

  it("shows a person form with its application settings", async () => {
    routes({
      "GET /api/people/custom-fields": () => ({
        body: {
          type: "adopter",
          custom_fields: [],
          application: {
            template_id: "template-1",
            terms_required: true,
            max_pets: 3,
            pet_selection_enabled: true,
            enabled: true,
          },
        },
      }),
    });

    const result = await run(
      stub.url,
      ["people", "form", "--type", "adopter"],
      { tty: true },
    );

    expect(result.code).toBe(0);
    expect(stub.requests[0].query.get("type")).toBe("adopter");
    expect(result.stdout).toContain("Adopter form");
    expect(result.stdout).toMatch(/Max pets\s+3/);
  });

  it.each([
    [["pets", "fields"], "pawplacer pets form"],
    [["pets", "custom-fields"], "pawplacer pets form"],
    [["people", "fields", "--type", "adopter"], "pawplacer people form"],
    [["people", "custom-fields", "--type", "adopter"], "pawplacer people form"],
  ])("points %j at the form command", async (args, replacement) => {
    const result = await run(stub.url, args);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(replacement);
    expect(stub.requests).toHaveLength(0);
  });
});

describe("writing pets", () => {
  it("creates from --data with a stable idempotency key", async () => {
    routes({
      "POST /api/pets": (request) => ({ body: makePet(request.body as never) }),
    });

    const result = await run(stub.url, [
      "pets",
      "create",
      "--data",
      '{"name":"Maple","species":"dog","age_category":"adult","sex":"female","size":"medium","status":"available"}',
      "--idempotency-key",
      "pet:maple",
    ]);

    expect(result.code).toBe(0);
    expect(stub.requests[0]?.headers["idempotency-key"]).toBe("pet:maple");
    expect(stub.requests[0]?.body).toMatchObject({ name: "Maple" });
    expect(result.json()).toMatchObject({ name: "Maple" });
  });

  it("sends no idempotency key with --no-idempotency-key", async () => {
    routes({ "POST /api/pets": () => ({ body: makePet() }) });

    await run(stub.url, [
      "pets",
      "create",
      "--data",
      petJson(),
      "--no-idempotency-key",
    ]);

    expect(stub.requests[0]?.headers["idempotency-key"]).toBeUndefined();
  });

  it("reads the payload from piped stdin, --file -, and --file <path>", async () => {
    routes({ "POST /api/pets": () => ({ body: makePet() }) });

    await run(stub.url, ["pets", "create"], {
      stdin: petJson({ name: "Piped" }),
    });
    await run(stub.url, ["pets", "create", "--file", "-"], {
      stdin: petJson({ name: "Dash" }),
    });
    await run(stub.url, ["pets", "create", "--file", "pet.json"], {
      files: { "pet.json": petJson({ name: "File" }) },
    });

    expect(
      stub.requests.map((request) => (request.body as { name: string }).name),
    ).toEqual(["Piped", "Dash", "File"]);
  });

  it("explains how to pass a payload when nothing is piped", async () => {
    const result = await run(stub.url, ["pets", "create"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(
      "No payload given. Pass --data '<json>', --file <path>, or --prompt.",
    );
  });

  it("refuses two payload sources at once", async () => {
    const result = await run(stub.url, [
      "pets",
      "create",
      "--data",
      "{}",
      "--file",
      "pet.json",
    ]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(
      "Use only one of --data, --file, or --prompt.",
    );
  });

  it("updates by custom_id and passes empty values through so fields clear", async () => {
    routes({
      "PATCH /api/pets/DOG-1": () => ({ body: makePet({ description: "" }) }),
    });

    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-1",
      "--data",
      '{"description":"","breed":[]}',
    ]);

    expect(result.code).toBe(0);
    expect(stub.requests[0]?.body).toEqual({ description: "", breed: [] });
  });

  it("sends --expected-updated-at as X-Expected-Updated-At", async () => {
    routes({
      "PATCH /api/pets/DOG-1": () => ({ body: makePet() }),
    });

    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-1",
      "--data",
      '{"description":"New bio"}',
      "--expected-updated-at",
      "2026-11-28T21:28:11.123456+00:00",
    ]);

    expect(result.code).toBe(0);
    expect(stub.requests[0]?.headers["x-expected-updated-at"]).toBe(
      "2026-11-28T21:28:11.123456+00:00",
    );
  });
});

describe("errors", () => {
  it("explains a stale update and shows the pet's current updated_at", async () => {
    routes({
      "PATCH /api/pets/DOG-1": () => ({
        status: 412,
        body: {
          error:
            "This pet changed after your integration read it. Fetch the pet again and reapply your edit.",
          code: "stale_update",
          hint: "Send the current_updated_at value as X-Expected-Updated-At after re-reading the pet.",
          current_updated_at: "2026-11-28T21:30:00.654321+00:00",
          request_id: "req-412",
        },
      }),
    });

    const result = await run(stub.url, [
      "pets",
      "update",
      "DOG-1",
      "--data",
      '{"description":"New bio"}',
      "--expected-updated-at",
      "2026-11-28T21:28:11.123456+00:00",
    ]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("API error 412 [stale_update]");
    expect(result.stderr).toContain(
      "The pet's updated_at is now 2026-11-28T21:30:00.654321+00:00.",
    );
    expect(result.stderr).toContain("Hint: Nothing was saved.");
    expect(result.stderr).not.toContain("X-Expected-Updated-At");
    expect(result.stderr).toContain("Request ID: req-412");
    expect(stub.requests).toHaveLength(1);
  });

  it("shows the API's message, code, hint, and request ID", async () => {
    routes({
      "POST /api/pets": () => ({
        status: 403,
        body: {
          error: "This API key does not have write access.",
          code: "insufficient_scope",
          request_id: "req-123",
        },
      }),
    });

    const result = await run(stub.url, ["pets", "create", "--data", petJson()]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      "API error 403 [insufficient_scope] This API key does not have write access.",
    );
    expect(result.stderr).toContain("Hint: This key is read-only.");
    expect(result.stderr).toContain("Request ID: req-123");
  });

  it("lists validation details", async () => {
    routes({
      "POST /api/people": () => ({
        status: 400,
        body: {
          error: "Validation failed",
          code: "validation_failed",
          details: { email: "must be an email address" },
        },
      }),
    });

    const result = await run(stub.url, [
      "people",
      "create",
      "--data",
      '{"type":"adopter","name":"Jane","email":"nope"}',
    ]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("- email: must be an email address");
  });

  it("names the API URL when it can't connect", async () => {
    const result = await run("http://127.0.0.1:1", [
      "pets",
      "create",
      "--data",
      petJson(),
      "--no-idempotency-key",
    ]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Could not reach http://127.0.0.1:1");
  });

  it("asks for an API key setup when none is available", async () => {
    const result = await run(stub.url, ["pets", "list"], { env: {} });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(
      "No API key. Set PAWPLACER_API_KEY or pass --api-key.",
    );
  });

  it("prompts for the key in a terminal", async () => {
    routes({ "GET /api/pets": petPage() });
    const { prompts } = scriptedPrompts({
      "PawPlacer API key": "ppk_live_prompted.secret",
    });

    const result = await run(stub.url, ["pets", "list"], {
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
    const search = await run(stub.url, ["pets", "search", "dog"]);
    expect(search.code).toBe(2);
    expect(search.stderr).toContain(
      "Use `pawplacer pets list --search <query>`.",
    );

    const status = await run(stub.url, ["pets", "status", "available"]);
    expect(status.stderr).toContain(
      "Use `pawplacer pets list --status <status>`.",
    );

    const stdin = await run(stub.url, ["pets", "create", "--stdin"]);
    expect(stdin.stderr).toContain("--stdin was removed in 2.0.");

    const json = await run(stub.url, [
      "pets",
      "create",
      "--json",
      '{"name":"Max"}',
    ]);
    expect(json.stderr).toContain("Pass inline payloads with --data '<json>'.");

    expect(stub.requests).toHaveLength(0);
  });

  it("exits 2 for usage errors and 0 for --help", async () => {
    const unknown = await run(stub.url, ["pets", "nope"]);
    expect(unknown.code).toBe(2);

    const badType = await run(stub.url, ["people", "list", "--type", "donor"]);
    expect(badType.code).toBe(2);
    expect(badType.stderr).toContain(
      "Allowed choices are adopter, foster, surrender, volunteer.",
    );

    const help = await run(stub.url, ["pets", "list", "--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("--all");
  });
});

describe("people, fees, and contracts", () => {
  it("lists and fetches people by type", async () => {
    routes({
      "GET /api/people": () => ({
        body: { ...page("people", [makePerson()]), type: "adopter" },
      }),
      "GET /api/people/person-1": () => ({
        body: makePerson({ type: "foster" }),
      }),
    });

    const list = await run(stub.url, [
      "people",
      "list",
      "--type",
      "adopter",
      "--status",
      "active",
    ]);
    expect(list.code).toBe(0);
    expect(stub.requests[0]?.query.get("type")).toBe("adopter");
    expect(stub.requests[0]?.query.get("status")).toBe("active");

    const get = await run(stub.url, [
      "people",
      "get",
      "person-1",
      "--type",
      "foster",
    ]);
    expect(get.code).toBe(0);
    expect(stub.requests[1]?.query.get("type")).toBe("foster");
  });

  it("prints a contract's text in a terminal", async () => {
    routes({
      "GET /api/contracts": () => ({
        body: {
          type: "adopter",
          content: "# Terms\nBe kind.",
          updated_at: null,
        },
      }),
    });

    const result = await run(stub.url, ["contracts", "--type", "adopter"], {
      tty: true,
    });

    expect(result.stdout).toContain("Adopter contract");
    expect(result.stdout).toContain("# Terms\nBe kind.");
  });
});

describe("doctor", () => {
  it("prints the sample-data notice from the pets list even when the form check fails", async () => {
    routes({
      "GET /api/pets": () => ({
        body: page("pets", [makePet()]),
        headers: { "x-pawplacer-sample-data": "true" },
      }),
      "GET /api/pets/custom-fields": () => ({
        status: 503,
        body: { error: "Busy", code: "unavailable" },
      }),
    });

    const result = await run(stub.url, ["doctor", "--timeout", "2000"], {
      tty: true,
    });

    expect(result.code).toBe(0);
    const [first, ...rest] = stub.requests.map((request) => request.path);
    expect(first).toBe("/api/pets");
    expect(new Set(rest)).toEqual(new Set(["/api/pets/custom-fields"]));
    expect(result.stdout).toContain("Pet form error");
    expect(result.stderr).toContain("this workspace still has sample data");
  });

  it("reports the key preview, API version, rate limit, and sample-data state", async () => {
    routes({
      "GET /api/pets/custom-fields": () => ({
        body: petForm({ workspace: { name: "Xiao's Place" } }),
        headers: { "x-request-id": "req-pet-form" },
      }),
      "GET /api/pets": () => ({
        body: page("pets", [makePet()], { total: 249 }),
        headers: {
          "x-api-version": "1.6.0",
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
      apiUrl: stub.url,
      apiVersion: "1.6.0",
      petsVisible: 249,
      rateLimit: { limit: 2000, remaining: 1999 },
      requestId: "req-1",
      formRequestId: "req-pet-form",
      formResponseTimeMs: expect.any(Number),
      workspace: "Xiao's Place",
      sampleData: true,
    });
    expect(result.stdout).not.toContain("secret");
  });
});

describe("prompts", () => {
  const available = {
    id: "550e8400-e29b-41d4-a716-446655440040",
    name: "available",
    label: "Available",
    care_state: "in_care",
  };
  const standardField = (column: string, label: string) => ({
    field_key: column,
    label,
    field_type: "text",
    required: false,
    sync_to_column: column,
  });

  it("uses one picker for standard and workspace fields and skips blanks", async () => {
    const favoriteToy = {
      field_key: "favorite_toy",
      label: "Favorite toy",
      section: "Care",
      required: false,
      field_type: "text",
    };
    routes({
      "GET /api/pets/custom-fields": () => ({
        body: petForm({
          statuses: [available],
          custom_fields: [
            favoriteToy,
            standardField("color", "Coat color"),
            standardField("intake_date", "Intake date"),
            standardField("description", "Description"),
            standardField("weight", "Weight"),
            { ...standardField("health", "Health"), hidden: true },
          ],
        }),
      }),
      "POST /api/pets": () => ({ body: makePet() }),
    });
    const searches = [
      "coat color",
      "intake date",
      "description",
      "favorite toy",
      "show publicly",
      "done",
    ];
    const { asked, prompts } = scriptedPrompts({
      "Pet name": "Biscuit",
      Species: "small_furry",
      "Age category": "young",
      Sex: "female",
      Size: "small",
      Colors: "Brown, White",
      "Intake date": "2026-11-20",
      "Care: Favorite toy": "Tennis ball",
      "Show publicly?": true,
    });
    prompts.search = async ({ message, source }) => {
      const term = message === "Status" ? "available" : searches.shift();
      if (message === "Add a field") {
        const options = { signal: new AbortController().signal };
        expect(await source("health", options)).toEqual([]);
        expect(await source("unconfigured field", options)).toEqual([]);
      }
      const [choice] = await source(term, {
        signal: new AbortController().signal,
      });
      if (
        typeof choice !== "object" ||
        choice === null ||
        !("value" in choice)
      ) {
        throw new Error(`No search result for ${term}`);
      }
      return choice.value as never;
    };

    const result = await run(stub.url, ["pets", "create"], {
      interactive: true,
      prompts,
    });

    expect(result.code).toBe(0);
    expect(searches).toEqual([]);
    expect(asked).not.toContain("checkbox:Optional details");
    expect(stub.requests.at(-1)?.body).toEqual({
      name: "Biscuit",
      species: "small_furry",
      age_category: "young",
      sex: "female",
      size: "small",
      status: available.id,
      color: ["Brown", "White"],
      intake_date: "2026-11-20",
      custom_field_data: { favorite_toy: "Tennis ball" },
      show_public: true,
    });
    expect(result.json()).toEqual(makePet());
  });

  it("starts the pet prompts before form metadata and offers internal fields with a private default", async () => {
    let nameAsked = false;
    routes({
      "GET /api/pets/custom-fields": () => {
        expect(nameAsked).toBe(true);
        return {
          body: petForm({
            workspace: { name: "Xiao's Place" },
            statuses: [
              {
                id: PET_ID,
                name: "returnedToOwner",
                label: "Returned to owner",
                care_state: "out_of_care",
              },
            ],
            custom_fields: [
              {
                field_key: "origin",
                label: "Origin",
                section: "Intake",
                required: true,
                field_type: "text",
                internal_only: true,
              },
              {
                field_key: "hidden",
                label: "Hidden",
                required: true,
                field_type: "text",
                hidden: true,
              },
            ],
          }),
        };
      },
      "POST /api/pets": () => ({
        body: makePet({
          name: "Biscuit",
          show_public: false,
          status: "Returned to owner",
        }),
        headers: { "x-pawplacer-sample-data": "true" },
      }),
    });
    const { asked, prompts } = scriptedPrompts({
      "Pet name": () => {
        nameAsked = true;
        return "Biscuit";
      },
      "Intake: Origin": "Back yard",
      Species: "dog",
    });

    const result = await run(stub.url, ["pets", "create"], {
      interactive: true,
      prompts,
      tty: true,
    });

    expect(result.code).toBe(0);
    expect(
      asked.some((prompt) => prompt.includes("Origin (Internal only)")),
    ).toBe(true);
    expect(asked.some((prompt) => prompt.includes("Hidden"))).toBe(false);
    expect(stub.requests.at(-1)?.body).toMatchObject({
      status: PET_ID,
      show_public: false,
      custom_field_data: { origin: "Back yard" },
    });
    expect(result.stdout.split("\n")).toEqual([
      "Biscuit · Xiao's Place · Returned to owner · Private",
      `${stub.url}/pets/${PET_ID}`,
      "",
    ]);
    expect(result.stderr).toContain("Origin (Internal only)");
    expect(result.stderr).not.toContain("custom_field_data");
    expect(result.stderr).toContain("Returned to owner");
    expect(result.stderr).not.toContain("this workspace still has sample data");
  });

  it("exports a cURL draft from explicit data without credentials or a write", async () => {
    const result = await run(
      stub.url,
      [
        "pets",
        "create",
        "--dry-run",
        "--format",
        "curl",
        "--data",
        petJson({ name: "O'Neil" }),
        "--idempotency-key",
        "preview-create-1",
      ],
      { env: {} },
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("curl --fail-with-body");
    expect(result.stdout).toContain("$PAWPLACER_API_KEY");
    expect(result.stdout).toContain("Idempotency-Key: preview-create-1");
    expect(result.stdout).toContain(`X-Api-Version: ${API_VERSION}`);
    expect(result.stdout).toContain("O'\"'\"'Neil");
    expect(stub.requests).toHaveLength(0);
  });

  it("previews a payload from --file and from piped stdin without a key", async () => {
    const fromFile = await run(
      stub.url,
      ["pets", "create", "--dry-run", "--file", "pet.json"],
      { env: {}, files: { "pet.json": petJson() } },
    );
    const fromStdin = await run(stub.url, ["pets", "create", "--dry-run"], {
      env: {},
      stdin: petJson(),
    });

    expect(fromFile.json()).toEqual({ ...MINIMAL_PET, show_public: false });
    expect(fromStdin.json()).toEqual({ ...MINIMAL_PET, show_public: false });
    expect(stub.requests).toHaveLength(0);
  });

  it("prints a receipt for a public pet", async () => {
    routes({
      "POST /api/pets": () => ({
        body: makePet({ show_public: true, status: "Available" }),
      }),
    });

    const result = await run(
      stub.url,
      ["pets", "create", "--data", petJson({ show_public: true })],
      { tty: true },
    );

    expect(result.stdout.split("\n")[0]).toBe("Max · Available · Public");
  });

  it("previews the exact body a create would send, and rejects what create rejects", async () => {
    const preview = await run(
      stub.url,
      ["pets", "create", "--dry-run", "--data", petJson({ adoption_fee: 90 })],
      { env: {} },
    );
    const rejected = await run(
      stub.url,
      ["pets", "create", "--dry-run", "--data", petJson({ nickname: "M" })],
      { env: {} },
    );

    expect(preview.json()).toEqual({
      ...MINIMAL_PET,
      adoption_fee: "90",
      show_public: false,
    });
    expect(rejected.code).toBe(1);
    expect(rejected.stderr).toContain("Unknown pet fields: nickname");
    expect(stub.requests).toHaveLength(0);
  });

  it("rejects incomplete payloads before generating a runnable request", async () => {
    const result = await run(
      stub.url,
      [
        "pets",
        "create",
        "--dry-run",
        "--format",
        "typescript",
        "--data",
        '{"name":"Biscuit"}',
      ],
      { env: {} },
    );

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(
      "Pet is missing required fields: species, age_category, sex, size, status",
    );
    expect(stub.requests).toHaveLength(0);
  });

  it("shows a rehearsal without an API key, edits the preview and exports TypeScript", async () => {
    const reviewChoices = ["edit", "edit", "typescript"];
    const editKeys = [
      "__pawplacer_done__",
      "description",
      "__pawplacer_done__",
    ];
    const { prompts } = scriptedPrompts({
      "Pet name": "Biscuit",
      "Review pet": () => reviewChoices.shift(),
      "Fields to update": () => editKeys.shift(),
      "Description (leave blank to clear)": "Loves walks",
    });

    const result = await run(stub.url, ["guide", "--demo"], {
      interactive: true,
      prompts,
      env: {},
    });

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("pawplacer.pets.create(");
    expect(result.stdout).toContain('"description": "Loves walks"');
    expect(stub.requests).toHaveLength(0);
  });

  it("exits 130 without saving when the draft is cancelled", async () => {
    routes({
      "GET /api/pets/custom-fields": () => ({
        body: petForm({ statuses: [available] }),
      }),
    });
    const { prompts } = scriptedPrompts({
      "Pet name": "Biscuit",
      Species: "dog",
      "Review pet": "cancel",
    });

    const result = await run(stub.url, ["pets", "create"], {
      interactive: true,
      prompts,
    });

    expect(result.code).toBe(130);
    expect(result.stderr).toContain("Cancelled.");
    expect(stub.requests.map((request) => request.method)).toEqual(["GET"]);
  });

  it("offers to retry an unconfirmed save with the same key, then prints the key", async () => {
    routes({
      "GET /api/pets/custom-fields": () => ({
        body: petForm({ statuses: [available] }),
      }),
      "POST /api/pets": () => ({ status: 503, body: { error: "Busy" } }),
    });
    const retries = [true, false];
    const { asked, prompts } = scriptedPrompts({
      "Pet name": "Biscuit",
      Species: "dog",
      "The save result could not be confirmed": () => retries.shift(),
    });

    const result = await run(stub.url, ["pets", "create"], {
      interactive: true,
      prompts,
    });

    const posts = stub.requests.filter((request) => request.method === "POST");
    const keys = new Set(
      posts.map((request) => request.headers["idempotency-key"]),
    );
    expect(result.code).toBe(1);
    expect(
      asked.filter((prompt) => prompt.includes("could not be confirmed")),
    ).toHaveLength(2);
    expect(posts.length).toBeGreaterThan(1);
    expect(keys.size).toBe(1);
    expect(result.stderr).toContain(`--idempotency-key ${[...keys][0]}`);
  }, 20_000);

  it("uses the workspace species and submits the selected status ID", async () => {
    routes({
      "GET /api/pets/custom-fields": () => ({
        body: petForm({
          statuses: [{ ...available, label: "Ready for Adoption" }],
          supported_species: ["cat"],
        }),
      }),
      "POST /api/pets": () => ({ body: makePet() }),
    });
    const { prompts } = scriptedPrompts({
      "Pet name": "Biscuit",
    });
    prompts.search = async ({ message, source }) => {
      const options = { signal: new AbortController().signal };
      const choices = await source(undefined, options);
      if (message === "Status") {
        expect(choices).toEqual([
          { name: "Ready for Adoption", value: available.id },
        ]);
        expect(await source("stray", options)).toEqual([]);
        return available.id as never;
      }
      const done = choices.find(
        (choice) =>
          typeof choice === "object" &&
          choice !== null &&
          "name" in choice &&
          choice.name === "Done",
      );
      if (!done || typeof done !== "object" || !("value" in done))
        throw new Error("Missing Done choice");
      return done.value as never;
    };

    const result = await run(stub.url, ["pets", "create", "--prompt"], {
      interactive: true,
      prompts,
    });

    expect(result.code).toBe(0);
    expect(stub.requests.at(-1)?.body).toMatchObject({
      species: "cat",
      status: available.id,
    });
  });

  it("stops before creating when the workspace has no active statuses", async () => {
    routes({
      "GET /api/pets/custom-fields": () => ({ body: petForm() }),
    });
    const { prompts } = scriptedPrompts({ "Pet name": "Biscuit" });

    const result = await run(stub.url, ["pets", "create"], {
      interactive: true,
      prompts,
    });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("no active pet statuses");
    expect(stub.requests.map((request) => request.method)).toEqual(["GET"]);
  });

  it("uses the assigned form and record revision, and clears a blank text answer", async () => {
    const updatedAt = "2026-11-01T03:04:05.123456+00:00";
    routes({
      "GET /api/pets/custom-fields": () => ({
        body: petForm({
          statuses: [available],
          record: { id: PET_ID, species: "dog", updated_at: updatedAt },
          custom_fields: [
            standardField("description", "Description"),
            standardField("breed", "Breed"),
          ],
        }),
      }),
      [`PATCH /api/pets/${PET_ID}`]: () => ({ body: makePet() }),
    });
    const editKeys = ["description", "breed", "__pawplacer_done__"];
    const { prompts } = scriptedPrompts({
      "Fields to update": () => editKeys.shift(),
      "Description (leave blank to clear)": "",
      "Breeds, comma-separated (leave blank to clear)": "Beagle",
    });

    const result = await run(stub.url, ["pets", "update", "DOG-04"], {
      interactive: true,
      prompts,
    });

    expect(result.code).toBe(0);
    expect(stub.requests[0]?.query.get("pet")).toBe("DOG-04");
    expect(stub.requests.at(-1)?.path).toBe(`/api/pets/${PET_ID}`);
    expect(stub.requests.at(-1)?.headers["x-expected-updated-at"]).toBe(
      updatedAt,
    );
    expect(stub.requests.at(-1)?.body).toEqual({
      description: "",
      breed: ["Beagle"],
    });
  });

  it("asks volunteers for their skills and interests", async () => {
    routes({
      "GET /api/people/custom-fields": () => ({
        body: { type: "volunteer", custom_fields: [] },
      }),
      "POST /api/people": () => ({ body: makePerson({ type: "volunteer" }) }),
    });
    const { prompts } = scriptedPrompts({
      "Person type": "volunteer",
      Name: "Val",
      Status: "training",
      Skills: "Dog walking, Photography",
      Languages: "Spanish",
    });

    await run(stub.url, ["people", "create"], { interactive: true, prompts });

    expect(stub.requests.at(-1)?.body).toEqual({
      type: "volunteer",
      name: "Val",
      status: "training",
      skills: ["Dog walking", "Photography"],
      languages: ["Spanish"],
    });
  });

  it("shows the contract and submits an application once terms are accepted", async () => {
    routes({
      "GET /api/people/custom-fields": () => ({
        body: {
          type: "adopter",
          custom_fields: [],
          application: {
            template_id: PET_ID,
            terms_required: true,
            max_pets: 1,
            enabled: true,
            pet_selection_enabled: true,
          },
        },
      }),
      "GET /api/contracts": () => ({
        body: { type: "adopter", content: "Adopter terms", updated_at: null },
      }),
      "POST /api/people": () => ({ body: makePerson() }),
    });
    const { prompts } = scriptedPrompts({
      "Person type": "adopter",
      Name: "Jane",
      "Submit this person as an application": true,
      "PawPlacer pet ID": `${PET_ID}`,
      "Did the applicant accept": true,
    });

    const result = await run(stub.url, ["people", "create"], {
      interactive: true,
      prompts,
    });

    expect(result.stderr).toContain("Adopter terms");
    expect(stub.requests.at(-1)?.body).toMatchObject({
      status: "pending",
      application: {
        pet_ids: [PET_ID],
        terms_accepted: true,
        template_id: PET_ID,
      },
    });
  });

  it("doesn't submit an application when the terms are refused", async () => {
    routes({
      "GET /api/people/custom-fields": () => ({
        body: {
          type: "adopter",
          custom_fields: [],
          application: {
            template_id: PET_ID,
            terms_required: true,
            max_pets: 1,
            enabled: true,
            pet_selection_enabled: true,
          },
        },
      }),
      "GET /api/contracts": () => ({
        body: { type: "adopter", content: "Adopter terms", updated_at: null },
      }),
    });
    const { prompts } = scriptedPrompts({
      "Person type": "adopter",
      Name: "Jane",
      "Submit this person as an application": true,
      "PawPlacer pet ID": PET_ID,
      "Did the applicant accept": false,
    });

    const result = await run(stub.url, ["people", "create"], {
      interactive: true,
      prompts,
    });

    expect(result.code).toBe(2);
    expect(stub.requests.some((request) => request.method === "POST")).toBe(
      false,
    );
  });

  it("uses the workspace limit and omits terms on a form without them", async () => {
    routes({
      "GET /api/people/custom-fields": () => ({
        body: {
          type: "foster",
          custom_fields: [],
          application: {
            template_id: PET_ID,
            terms_required: false,
            max_pets: 1,
            enabled: true,
            pet_selection_enabled: true,
          },
        },
      }),
      "POST /api/people": () => ({ body: makePerson({ type: "foster" }) }),
    });
    const prompt = (ids: string) =>
      scriptedPrompts({
        "Person type": "foster",
        Name: "Robin",
        "Submit this person as an application": true,
        "PawPlacer pet ID": ids,
      }).prompts;

    const tooMany = await run(stub.url, ["people", "create"], {
      interactive: true,
      prompts: prompt(`${PET_ID},${PET_ID}`),
    });
    expect(tooMany.code).toBe(2);
    expect(tooMany.stderr).toContain("accepts one pet ID");
    expect(stub.requests.map(({ method }) => method)).toEqual(["GET"]);

    const saved = await run(stub.url, ["people", "create"], {
      interactive: true,
      prompts: prompt(PET_ID),
    });
    expect(saved.code).toBe(0);
    expect(stub.requests.at(-1)?.body).toMatchObject({
      application: { pet_ids: [PET_ID], template_id: PET_ID },
    });
    expect(stub.requests.at(-1)?.body).not.toHaveProperty(
      "application.terms_accepted",
    );
    expect(stub.requests.some(({ path }) => path === "/api/contracts")).toBe(
      false,
    );
  });

  it.each([
    ["pets:form", undefined, "/api/pets/custom-fields"],
    ["people:form", "foster", "/api/people/custom-fields"],
  ])("runs the guide's %s task", async (task, type, path) => {
    routes({
      "GET /api/pets/custom-fields": () => ({ body: petForm() }),
      "GET /api/people/custom-fields": () => ({
        body: { type: "foster", custom_fields: [] },
      }),
    });
    const { prompts } = scriptedPrompts({
      "What do you want to do?": task,
      "Person type": type,
    });

    const result = await run(stub.url, ["guide"], {
      interactive: true,
      prompts,
    });

    expect(result.code).toBe(0);
    expect(stub.requests.map((request) => request.path)).toEqual([path]);
    if (type) expect(stub.requests[0].query.get("type")).toBe(type);
  });

  it("runs guide tasks through pets.list", async () => {
    routes({ "GET /api/pets": petPage() });
    const { prompts } = scriptedPrompts({
      "What do you want to do?": "pets:search",
      "Search for": "max",
    });

    const result = await run(stub.url, ["guide"], {
      interactive: true,
      prompts,
    });

    expect(result.code).toBe(0);
    expect(stub.requests[0]?.query.get("search")).toBe("max");
  });

  it("needs a terminal for guide and --prompt", async () => {
    const guide = await run(stub.url, ["guide"]);
    expect(guide.code).toBe(2);
    expect(guide.stderr).toContain("guide needs an interactive terminal.");

    const prompt = await run(stub.url, ["pets", "create", "--prompt"]);
    expect(prompt.stderr).toContain("--prompt needs an interactive terminal.");
  });
});
