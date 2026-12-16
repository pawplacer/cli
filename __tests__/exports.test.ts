import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";

import { PET_ID, petJson, run } from "./support";

const dir = join(process.cwd(), "tmp", "export-check");

afterAll(() => rmSync(dir, { recursive: true, force: true }));

function typecheck(name: string, code: string): string[] {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.ts`);
  writeFileSync(file, code);
  const program = ts.createProgram([file], {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
    types: ["node"],
    strict: true,
    noEmit: true,
    skipLibCheck: true,
  });
  return ts
    .getPreEmitDiagnostics(program)
    .map((diagnostic) =>
      ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
    );
}

function biomeFormat(code: string): string {
  return spawnSync(
    join(process.cwd(), "node_modules", ".bin", "biome"),
    ["format", "--stdin-file-path=export.ts"],
    { input: code, encoding: "utf8" },
  ).stdout;
}

const EXPORTS: [string, string[]][] = [
  [
    "pet-create",
    [
      "pets",
      "create",
      "--data",
      petJson({
        good_with: ["kids", "first_time_owners", "dogs", "house_trained"],
        photos: ["https://example.org/max.jpg"],
        "favorite toy": 'A "squeaky" duck',
      }),
      "--set",
      "age_years=3",
      "--set",
      "spayed=true",
      "--idempotency-key",
      "pet:DOG-2026-001",
    ],
  ],
  [
    "pet-update",
    [
      "pets",
      "update",
      "DOG-2026-001",
      "--set",
      "weight:=null",
      "--set",
      "good_with_dogs=yes",
      "--set",
      "housetrained=false",
      "--set",
      "shots_current=unknown",
      "--set",
      "status=hold",
      "--expected-updated-at",
      "2026-11-28T21:28:11.123456+00:00",
    ],
  ],
  [
    "pet-adoption",
    [
      "pets",
      "update",
      "DOG-42",
      "--set",
      "status=adopted",
      "--set",
      "adopter.name=Kai Lee",
      "--set",
      "adopter.email=kai@example.org",
      "--set",
      "outcome_date=2026-11-01",
      "--idempotency-key",
      "dog-42-adoption-2026-11-01",
    ],
  ],
  ["pet-update-uuid", ["pets", "update", PET_ID, "--set", "description=Calm"]],
  [
    "surrender",
    [
      "people",
      "create",
      "--type",
      "surrender",
      "--data",
      JSON.stringify({
        name: "Sam Rivera",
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
      "--idempotency-key",
      "surrender:intake-7",
    ],
  ],
  [
    "application",
    [
      "people",
      "create",
      "--data",
      JSON.stringify({
        type: "adopter",
        name: "Jane Smith",
        email: "jane@example.com",
        home_type: "house",
        application: { pet_ids: [PET_ID], terms_accepted: true },
      }),
    ],
  ],
];

describe("--export typescript", () => {
  it.each(EXPORTS)(
    "prints %s as code that typechecks against the SDK and matches Biome",
    async (name, args) => {
      const result = await run(
        "https://www.pawplacer.com",
        [...args, "--export", "typescript"],
        { env: {} },
      );

      expect(result.code).toBe(0);
      expect(
        result.stdout.startsWith(
          'import { PawPlacerClient } from "pawplacer-sdk";\n\nconst pawplacer = new PawPlacerClient();\n',
        ),
      ).toBe(true);
      expect(typecheck(name, result.stdout)).toEqual([]);
      expect(biomeFormat(result.stdout)).toBe(result.stdout);
    },
  );

  it("passes a non-default API URL to the client, still formatted like Biome", async () => {
    const result = await run(
      "https://staging.pawplacer.example",
      ["pets", "create", "--data", petJson(), "--export", "typescript"],
      { env: {} },
    );

    expect(result.stdout).toContain(
      'const pawplacer = new PawPlacerClient({\n  apiUrl: "https://staging.pawplacer.example",\n});',
    );
    expect(typecheck("staging", result.stdout)).toEqual([]);
    expect(biomeFormat(result.stdout)).toBe(result.stdout);
  });
});
