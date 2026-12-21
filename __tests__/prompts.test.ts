import { describe, expect, it } from "vitest";

import {
  apiHandler,
  CLEARED,
  field,
  petForm,
  PET_FIELDS,
  makePet,
  PET_ID,
  type PromptConfig,
  personForm,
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

function inTurn(...answers: unknown[]) {
  let call = 0;
  return () => answers[Math.min(call++, answers.length - 1)];
}

const writes = () =>
  stub.requests.filter((request) => request.method !== "GET");

describe("pet wizard", () => {
  it("asks the required fields, offers the rest from one picker, and saves a hidden pet", async () => {
    stub.handler = apiHandler;
    const offered: string[][] = [];
    const picks = inTurn("size", "breed", "__pawplacer_done__");
    const { asked, prompts } = scriptedPrompts({
      Name: " Max ",
      Species: "dog",
      Sex: "male",
      Age: "young",
      Status: "intake",
      Size: "small",
      Breed: ["Poodle"],
      "Add a field": (config: PromptConfig) => {
        offered.push((config.choices ?? []).map(({ value }) => String(value)));
        return picks();
      },
      "Review pet": "save",
    });

    const result = await run(stub.url, ["pets", "create"], {
      interactive: true,
      prompts,
      tty: true,
    });

    expect(result.code).toBe(0);
    expect(asked.slice(0, 5)).toEqual([
      "input:Name",
      "select:Species",
      "select:Sex",
      "select:Age",
      "select:Status",
    ]);
    expect(offered[0]).toContain("favorite_toy");
    expect(offered[0]).toContain("visible_to_adopters");
    expect(offered[0]).not.toContain("hold_until");
    expect(writes()[0]?.body).toEqual({
      name: "Max",
      species: "dog",
      sex: "male",
      age_category: "young",
      status: "intake",
      visible_to_adopters: false,
      size: "small",
      breed: ["Poodle"],
    });
    expect(result.stdout).toMatch(/^Max$/m);
    expect(result.stdout).toMatch(/Status\s+Intake/);
    expect(result.stdout).toMatch(/Visible to adopters\s+No/);
    expect(result.stdout).toContain(`Created. ${stub.url}/pets/${PET_ID}`);
  });

  it.each(["dog", "cat"])(
    "offers declaw status only for cats when creating a %s",
    async (species) => {
      routes({
        "GET /api/pets/custom-fields": () => ({
          body: petForm({
            fields: [
              ...PET_FIELDS,
              field("declawed", "Declawed", "boolean"),
              field("shots_current", "Shots current", "boolean"),
            ],
          }),
        }),
      });
      const picks = inTurn("shots_current", "__pawplacer_done__");
      const { prompts } = scriptedPrompts({
        Name: "Max",
        Species: species,
        "Add a field": (config: PromptConfig) => {
          expect(
            config.choices?.some((choice) => choice.value === "declawed"),
          ).toBe(species === "cat");
          return picks();
        },
        "Shots current": "null",
        "Review pet": "save",
      });
      const result = await run(stub.url, ["pets", "create"], {
        interactive: true,
        prompts,
      });
      expect(result.code).toBe(0);
      expect(writes()[0]?.body).toMatchObject({
        species,
        shots_current: null,
      });
    },
  );

  it("offers Hold until once the status is a hold, and the visibility toggle", async () => {
    stub.handler = apiHandler;
    const offered: string[][] = [];
    const picks = inTurn(
      "hold_until",
      "visible_to_adopters",
      "__pawplacer_done__",
    );
    const { prompts } = scriptedPrompts({
      Name: "Max",
      Status: "hold",
      "Hold until": "2026-12-24",
      "Add a field": (config: PromptConfig) => {
        offered.push((config.choices ?? []).map(({ name }) => String(name)));
        return picks();
      },
      "Review pet": "save",
    });

    await run(stub.url, ["pets", "create"], { interactive: true, prompts });

    expect(offered[0]).toContain("Hold until");
    expect(offered[1]).toContain("Make visible to adopters");
    expect(writes()[0]?.body).toMatchObject({
      status: "hold",
      hold_until: "2026-12-24",
      visible_to_adopters: true,
    });
  });

  it("exports the draft instead of saving with --export", async () => {
    stub.handler = apiHandler;
    const { prompts } = scriptedPrompts({
      Name: "Max",
      "Review pet": (config: PromptConfig) => {
        expect(config.choices?.map(({ value }) => value)).toEqual([
          "edit",
          "typescript",
          "done",
        ]);
        return "typescript";
      },
    });

    const result = await run(
      stub.url,
      ["pets", "create", "--export", "typescript"],
      {
        interactive: true,
        prompts,
      },
    );

    expect(result.stdout).toContain(
      "const pet = await pawplacer.pets.create({",
    );
    expect(result.stdout).toContain('  name: "Max",');
    expect(writes()).toHaveLength(0);
  });

  it("ends a dry run with Done and exit 0, and a cancelled save with 130", async () => {
    stub.handler = apiHandler;
    const cancelled = scriptedPrompts({
      Name: "Max",
      "Review pet": "cancel",
    });
    const done = scriptedPrompts({ Name: "Max", "Review pet": "done" });

    const result = await run(stub.url, ["pets", "create"], {
      interactive: true,
      prompts: cancelled.prompts,
    });
    const dryRun = await run(stub.url, ["pets", "create", "--dry-run"], {
      interactive: true,
      prompts: done.prompts,
    });

    expect(result.code).toBe(130);
    expect(dryRun.code).toBe(0);
    expect(dryRun.json()).toMatchObject({
      name: "Max",
      visible_to_adopters: false,
    });
    expect(writes()).toHaveLength(0);
  });

  it("offers to retry an unconfirmed save with the same key", async () => {
    let attempts = 0;
    routes({
      "POST /api/pets": (request) =>
        attempts++ < 3
          ? { status: 503, body: { error: "busy" } }
          : apiHandler(request),
    });
    const { prompts } = scriptedPrompts({
      Name: "Max",
      "Review pet": "save",
      "Couldn't confirm the save": true,
    });

    const result = await run(
      stub.url,
      ["pets", "create", "--timeout", "20000"],
      {
        interactive: true,
        prompts,
      },
    );

    expect(result.code).toBe(0);
    expect(
      new Set(writes().map((request) => request.headers["idempotency-key"]))
        .size,
    ).toBe(1);
    expect(writes()).toHaveLength(4);
  });

  it("practices without an account in guide --demo", async () => {
    const { prompts } = scriptedPrompts({
      Name: "Max",
      "Review pet": "json",
    });

    const result = await run(stub.url, ["guide", "--demo"], {
      env: {},
      interactive: true,
      prompts,
    });

    expect(result.code).toBe(0);
    expect(result.json()).toEqual({
      name: "Max",
      species: "dog",
      sex: "male",
      age_category: "baby",
      status: "intake",
      visible_to_adopters: false,
    });
    expect(result.stderr).toContain("Practice workspace");
    expect(stub.requests).toHaveLength(0);
  });
});

describe("pet update prompts", () => {
  it("starts from the pet's values and sends only what changed, guarded by its updated_at", async () => {
    stub.handler = apiHandler;
    const picks = inTurn("description", "breed", "__pawplacer_done__");
    const { prompts } = scriptedPrompts({
      "Fields to change": picks,
      Description: (config: PromptConfig) => {
        expect(config.default).toBe("Friendly dog");
        return "Loves long walks";
      },
      Breed: ["Labrador Retriever"],
    });

    const result = await run(stub.url, ["pets", "update", "DOG-2026-001"], {
      interactive: true,
      prompts,
    });

    expect(result.code).toBe(0);
    expect(writes()[0]?.path).toBe(`/api/pets/${PET_ID}`);
    expect(writes()[0]?.body).toEqual({ description: "Loves long walks" });
    expect(writes()[0]?.headers["x-expected-updated-at"]).toBe(
      makePet().updated_at,
    );
  });

  it("keeps a value left blank, clears one after Backspace, and exits 0 when nothing changed", async () => {
    stub.handler = apiHandler;
    const kept = scriptedPrompts({
      "Fields to change": inTurn("weight", "__pawplacer_done__"),
      Weight: "",
    });
    const cleared = scriptedPrompts({
      "Fields to change": inTurn("weight", "__pawplacer_done__"),
      Weight: CLEARED,
    });

    const keep = await run(stub.url, ["pets", "update", "DOG-2026-001"], {
      interactive: true,
      prompts: kept.prompts,
    });
    await run(stub.url, ["pets", "update", "DOG-2026-001"], {
      interactive: true,
      prompts: cleared.prompts,
      tty: true,
    });

    expect(cleared.asked).toContain(
      "input:Weight (Backspace, then Enter, clears it)",
    );
    expect(keep.code).toBe(0);
    expect(keep.json()).toMatchObject({ changes: [] });
    expect(writes()).toHaveLength(1);
    expect(writes()[0]?.body).toEqual({ weight: null });
  });

  it("shows a placeholder as an example, never as the answer", async () => {
    routes({
      "GET /api/pets/custom-fields": () => ({
        body: {
          workspace: { name: "Demo Rescue" },
          fields: [
            ...PET_FIELDS.filter(({ required }) => required),
            {
              ...PET_FIELDS.find(({ key }) => key === "weight"),
              placeholder: "45lbs",
            },
          ],
        },
      }),
    });
    const { asked, prompts } = scriptedPrompts({
      Name: "Max",
      "Add a field": inTurn("weight", "__pawplacer_done__"),
      Weight: "",
      "Review pet": "save",
    });

    await run(stub.url, ["pets", "create"], { interactive: true, prompts });

    expect(asked).toContain("input:Weight (e.g. 45lbs)");
    expect(writes()[0]?.body).not.toHaveProperty("weight");
  });
});

describe("people prompts", () => {
  it("asks a volunteer's required fields and status, then offers their form's fields", async () => {
    stub.handler = apiHandler;
    const picks = inTurn("skills", "__pawplacer_done__");
    const { prompts } = scriptedPrompts({
      Name: "Val Okafor",
      Email: "val@example.com",
      Status: "training",
      "Add a field": picks,
      Skills: ["dog_walking"],
    });

    const result = await run(
      stub.url,
      ["people", "create", "--type", "volunteer"],
      {
        interactive: true,
        prompts,
      },
    );

    expect(result.code).toBe(0);
    expect(writes()[0]?.body).toEqual({
      type: "volunteer",
      name: "Val Okafor",
      email: "val@example.com",
      status: "training",
      skills: ["dog_walking"],
    });
  });

  it.each([true, false])(
    "submits a general application with pet selection enabled=%s",
    async (petSelection) => {
      routes({
        "GET /api/people/custom-fields": () => ({
          body: personForm("adopter", {
            application: {
              enabled: true,
              pet_selection_enabled: petSelection,
              max_pets: 1,
              terms_required: false,
              template_id: "tpl-1",
            },
          }),
        }),
      });
      const { asked, prompts } = scriptedPrompts({
        Name: "Jane Smith",
        Email: "jane@example.com",
        "Submit this person": true,
        "PawPlacer pet ID": "",
      });

      const result = await run(
        stub.url,
        ["people", "create", "--type", "adopter"],
        {
          interactive: true,
          prompts,
        },
      );

      expect(result.code).toBe(0);
      expect(
        asked.some((question) => question.startsWith("input:PawPlacer pet ID")),
      ).toBe(petSelection);
      expect(writes()[0]?.body).toMatchObject({
        status: "pending",
        application: { pet_ids: [], template_id: "tpl-1" },
      });
    },
  );

  it("shows the contract and submits an application once the terms are accepted", async () => {
    const application = {
      enabled: true,
      pet_selection_enabled: true,
      max_pets: 2,
      terms_required: true,
      template_id: "tpl-1",
    };
    routes({
      "GET /api/people/custom-fields": () => ({
        body: personForm("adopter", { application }),
      }),
    });
    const { asked, prompts } = scriptedPrompts({
      Name: "Jane Smith",
      Email: "jane@example.com",
      "Submit this person as an application": true,
      "Did the applicant accept": true,
      "PawPlacer pet IDs": PET_ID,
    });

    const result = await run(
      stub.url,
      ["people", "create", "--type", "adopter"],
      {
        interactive: true,
        prompts,
      },
    );

    expect(result.code).toBe(0);
    expect(result.stderr).toContain("Adopter contract\n# Terms\nBe kind.");
    expect(asked).not.toContain("select:Status");
    expect(writes()[0]?.body).toEqual({
      type: "adopter",
      name: "Jane Smith",
      email: "jane@example.com",
      status: "pending",
      application: {
        pet_ids: [PET_ID],
        template_id: "tpl-1",
        terms_accepted: true,
      },
    });
  });

  it("doesn't submit an application when the terms are refused", async () => {
    routes({
      "GET /api/people/custom-fields": () => ({
        body: personForm("foster", {
          application: {
            enabled: true,
            pet_selection_enabled: true,
            max_pets: 1,
            terms_required: true,
            template_id: "tpl-2",
          },
        }),
      }),
    });
    const { prompts } = scriptedPrompts({
      Name: "Bob Rivera",
      "Submit this person as an application": true,
      "Did the applicant accept": false,
    });

    const result = await run(
      stub.url,
      ["people", "create", "--type", "foster"],
      {
        interactive: true,
        prompts,
      },
    );

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("The applicant has to accept the contract");
    expect(writes()).toHaveLength(0);
  });
});

describe("guide", () => {
  it("runs read-only tasks, and needs a terminal", async () => {
    stub.handler = apiHandler;
    const { prompts } = scriptedPrompts({
      "What do you want to do?": "people:list",
      "Person type": "__any__",
    });

    const listed = await run(stub.url, ["guide"], {
      interactive: true,
      prompts,
    });
    const piped = await run(stub.url, ["guide"]);

    expect(listed.code).toBe(0);
    expect(stub.requests[0]?.path).toBe("/api/people");
    expect(stub.requests[0]?.query.get("type")).toBeNull();
    expect(piped.code).toBe(2);
    expect(piped.stderr).toContain("guide needs an interactive terminal.");
  });
});
