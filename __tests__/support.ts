import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import chalk from "chalk";
import type { FormField, Person, Pet } from "pawplacer-sdk";
import { afterAll, beforeAll, beforeEach, onTestFinished } from "vitest";

import type { Writable } from "../src/output";
import { runCli } from "../src/program";
import type { PromptAdapter } from "../src/prompts/adapter";

chalk.level = 0;

export const API_KEY = "ppk_live_test.secret0000000000000000000001";

export interface RecordedRequest {
  body: unknown;
  headers: IncomingMessage["headers"];
  method: string;
  path: string;
  query: URLSearchParams;
}

export interface StubResponse {
  body?: unknown;
  delayMs?: number;
  headers?: Record<string, string>;
  raw?: string;
  status?: number;
}

type Handler = (request: RecordedRequest) => StubResponse;

export function useStubServer() {
  let server: Server;
  const stub = {
    url: "",
    requests: [] as RecordedRequest[],
    handler: (() => ({
      status: 500,
      body: { error: "No handler" },
    })) as Handler,
  };

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const raw = Buffer.concat(chunks).toString();
      const url = new URL(req.url ?? "/", "http://localhost");
      const recorded: RecordedRequest = {
        body: raw ? JSON.parse(raw) : undefined,
        headers: req.headers,
        method: req.method ?? "GET",
        path: url.pathname,
        query: url.searchParams,
      };
      stub.requests.push(recorded);
      const {
        status = 200,
        body,
        delayMs,
        raw: rawBody,
        headers = {},
      } = stub.handler(recorded);
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
      res.writeHead(status, {
        "x-api-version": "3.2.0",
        ...(body !== undefined || rawBody !== undefined
          ? { "content-type": "application/json" }
          : {}),
        ...headers,
      });
      res.end(
        rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined),
      );
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    stub.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    stub.requests = [];
    stub.handler = () => ({ status: 500, body: { error: "No handler" } });
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  return stub;
}

export const PET_ID = "550e8400-e29b-41d4-a716-446655440001";
export const PERSON_ID = "7d2c6a10-4b8e-4f61-9a3d-2e5b8c1f0a11";

export function makePet(overrides: Partial<Pet> = {}): Pet {
  return {
    id: PET_ID,
    name: "Max",
    alternative_names: null,
    species: "dog",
    sex: "male",
    age_category: "young",
    birthday: "2024-03-01",
    birthday_estimated: true,
    age_years: 2,
    age_months: 9,
    size: "x_small",
    weight: "45lbs",
    breed: ["Labrador Retriever"],
    color: [],
    coat_length: null,
    photos: ["https://example.com/max.jpg"],
    status: "available",
    status_change_notes: null,
    spayed: true,
    health: "good",
    special_needs: [],
    temperaments: ["playful"],
    good_with: ["kids", "first_time_owners"],
    bad_with: [],
    description: "Friendly dog",
    adoption_fee: "250",
    custom_id: "DOG-2026-001",
    intake_date: "2026-11-02",
    outcome_date: null,
    hold_until: null,
    tags: [],
    visible_to_adopters: true,
    template_id: "550e8400-e29b-41d4-a716-446655440900",
    adopted_by: null,
    is_sample: false,
    favorite_toy: "Rope",
    created_at: "2026-01-01T00:00:00.000000+00:00",
    updated_at: "2026-11-28T21:28:11.123456+00:00",
    ...overrides,
  };
}

export function makePerson(overrides: Partial<Person> = {}): Person {
  return {
    id: PERSON_ID,
    type: "adopter",
    name: "Jane Smith",
    email: "jane@example.com",
    phone: null,
    address: null,
    status: "active",
    status_change_notes: null,
    tags: [],
    created_at: "2026-01-01T00:00:00.000000+00:00",
    updated_at: "2026-01-01T00:00:00.000000+00:00",
    ...overrides,
  } as Person;
}

export function field(
  key: string,
  label: string,
  type: FormField["type"],
  overrides: Partial<FormField> = {},
): FormField {
  return {
    key,
    label,
    type,
    required: false,
    section: null,
    help_text: null,
    placeholder: null,
    internal: false,
    ...overrides,
  };
}

const options = (...pairs: [string, string][]) =>
  pairs.map(([value, label]) => ({ value, label }));

export const STATUS_FIELD = field("status", "Status", "select", {
  required: true,
  options: options(
    ["available", "Available"],
    ["hold", "Hold"],
    ["intake", "Intake"],
    ["medical_treatment", "Medical Treatment"],
  ),
});

export const PET_FIELDS: FormField[] = [
  field("name", "Name", "text", { required: true }),
  field("species", "Species", "select", {
    required: true,
    options: options(["dog", "Dog"], ["cat", "Cat"]),
  }),
  field("sex", "Sex", "select", {
    required: true,
    options: options(
      ["male", "Male"],
      ["female", "Female"],
      ["unknown", "Unknown"],
    ),
  }),
  field("age_category", "Age", "select", {
    required: true,
    options: options(
      ["baby", "Baby"],
      ["young", "Young"],
      ["adult", "Adult"],
      ["senior", "Senior"],
    ),
  }),
  field("birthday", "Birthday", "date"),
  field("age_years", "Age in years", "number"),
  field("size", "Size", "select", {
    options: options(
      ["x_small", "Extra Small"],
      ["small", "Small"],
      ["medium", "Medium"],
      ["large", "Large"],
    ),
  }),
  field("weight", "Weight", "text"),
  field("breed", "Breed", "multi_select", {
    options_by_species: {
      dog: options(
        ["Labrador Retriever", "Labrador Retriever"],
        ["Poodle", "Poodle"],
      ),
      cat: options(["Siamese", "Siamese"]),
    },
  }),
  field("photos", "Photos", "photos"),
  STATUS_FIELD,
  field("hold_until", "Hold until", "date"),
  field("spayed", "Spayed/neutered", "boolean"),
  field("good_with", "Good with", "multi_select", {
    deprecated: true,
    options: options(
      ["kids", "Kids"],
      ["first_time_owners", "First-Time Owners"],
      ["dogs", "Dogs"],
      ["families", "Families"],
      ["house_trained", "House Trained"],
    ),
  }),
  field("description", "Description", "long_text"),
  field("adoption_fee", "Adoption fee", "text"),
  field("custom_id", "Pet ID", "text"),
  field("intake_date", "Intake date", "date"),
  field("favorite_toy", "Favorite toy", "text", { section: "Daily care" }),
  field("microchip_id", "Microchip", "text", { internal: true }),
];

export const petForm = (overrides: Record<string, unknown> = {}) => ({
  workspace: { name: "Demo Rescue" },
  fields: PET_FIELDS,
  ...overrides,
});

export const personForm = (
  type: string,
  overrides: Record<string, unknown> = {},
) => ({
  type,
  fields: [
    field("name", "Full name", "text", { required: true }),
    field("email", "Email", "email", { required: true }),
    field("phone", "Phone", "phone"),
    ...(type === "foster" ? [field("capacity", "Capacity", "number")] : []),
    ...(type === "volunteer"
      ? [
          field("skills", "Skills", "multi_select", {
            options: options(
              ["dog_walking", "Dog walking"],
              ["photography", "Photography"],
            ),
          }),
        ]
      : []),
    ...(type === "adopter"
      ? [
          field("home_type", "Home type", "select", {
            options: options(["house", "House"], ["apartment", "Apartment"]),
          }),
        ]
      : []),
    field("can_provide_records", "Can you provide records?", "boolean"),
  ],
  ...overrides,
});

export const MINIMAL_PET = {
  name: "Max",
  species: "dog",
  sex: "male",
  age_category: "young",
  status: "available",
} as const;

export const petJson = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ ...MINIMAL_PET, ...overrides });

export function page<T>(items: T[], extra: Record<string, unknown> = {}) {
  return {
    data: items,
    total: items.length,
    limit: 20,
    offset: 0,
    hasMore: false,
    nextCursor: null,
    ...extra,
  };
}

type Answer = unknown | ((config: Record<string, unknown>) => unknown);

export const CLEARED = Symbol("cleared");

export interface PromptConfig {
  choices?: { name?: string; value: unknown }[];
  default?: unknown;
  message?: unknown;
}

export function scriptedPrompts(answers: Record<string, Answer> = {}) {
  const asked: string[] = [];
  const answer =
    (kind: string, fallback: (config: PromptConfig) => unknown) =>
    (config: PromptConfig) => {
      const message = String(config.message);
      asked.push(`${kind}:${message}`);
      const key = Object.keys(answers)
        .filter((prefix) => message.startsWith(prefix))
        .sort((left, right) => right.length - left.length)[0];
      const value = key === undefined ? fallback(config) : answers[key];
      const answered = typeof value === "function" ? value(config) : value;
      if (answered === CLEARED)
        return Promise.resolve(kind === "number" ? undefined : "");
      if (kind === "input")
        return Promise.resolve(answered || (config.default ?? ""));
      if (kind === "number") return Promise.resolve(answered ?? config.default);
      return Promise.resolve(answered);
    };
  const prompts = {
    checkbox: answer("checkbox", () => []),
    confirm: answer("confirm", (config) => config.default ?? false),
    input: answer("input", () => ""),
    number: answer("number", () => undefined),
    password: answer("password", () => ""),
    select: answer(
      "select",
      (config) => config.default ?? config.choices?.[0]?.value,
    ),
  };
  return { asked, prompts: prompts as PromptAdapter };
}

export function configHome(): string {
  const home = mkdtempSync(join(tmpdir(), "pawplacer-cli-test-"));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

export interface RunOptions {
  env?: NodeJS.ProcessEnv;
  files?: Record<string, string>;
  interactive?: boolean;
  prompts?: PromptAdapter;
  readStdin?: () => Promise<string>;
  stdin?: string;
  stderrTTY?: boolean;
  stdinTTY?: boolean;
  stdout?: Writable;
  tty?: boolean;
  updateCheck?: () => Promise<string | undefined>;
  withoutApiUrl?: boolean;
}

export async function run(
  url: string,
  args: string[],
  options: RunOptions = {},
) {
  let stdout = "";
  let stderr = "";
  const apiUrlArgs = options.withoutApiUrl ? [] : ["--api-url", url];
  const code = await runCli(["node", "pawplacer", ...apiUrlArgs, ...args], {
    env: {
      XDG_CONFIG_HOME: configHome(),
      ...(options.env ?? { PAWPLACER_API_KEY: API_KEY }),
    },
    interactive: options.interactive,
    prompts: options.prompts ?? scriptedPrompts().prompts,
    readFile: async (path) => {
      const contents = options.files?.[path];
      if (contents === undefined) {
        throw new Error(`ENOENT: no such file, open '${path}'`);
      }
      return contents;
    },
    readStdin: options.readStdin ?? (async () => options.stdin ?? ""),
    stderr: {
      write: (chunk: string) => {
        stderr += chunk;
        return true;
      },
    },
    stdout: options.stdout ?? {
      write: (chunk: string) => {
        stdout += chunk;
        return true;
      },
    },
    stderrIsTTY: options.stderrTTY ?? true,
    stdinIsTTY: options.stdinTTY ?? false,
    stdoutIsTTY: options.tty ?? false,
    updateCheck: options.updateCheck,
  });
  return { code, json: () => JSON.parse(stdout), stderr, stdout };
}

export function apiHandler(request: RecordedRequest): StubResponse {
  const { method, path, query } = request;
  const headers =
    query.get("public_only") === "true"
      ? { "x-pawplacer-public-only": "true" }
      : undefined;
  const pet = /^\/api\/pets\/([^/]+)$/.exec(path)?.[1];
  const person = /^\/api\/people\/([^/]+)$/.exec(path)?.[1];
  if (path === "/api/pets/custom-fields") return { body: petForm() };
  if (path === "/api/people/custom-fields") {
    return { body: personForm(query.get("type") ?? "adopter") };
  }
  if (method === "GET" && path === "/api/pets") {
    return { body: page([makePet()]), headers };
  }
  if (method === "POST" && path === "/api/pets") {
    return { status: 201, body: makePet({ ...(request.body as object) }) };
  }
  if (method === "GET" && pet) return { body: makePet(), headers };
  if (method === "PATCH" && pet) {
    return { body: makePet({ ...(request.body as object) }) };
  }
  if (method === "GET" && path === "/api/people") {
    return { body: page([makePerson()]) };
  }
  if (method === "POST" && path === "/api/people") {
    const { application, pets, ...fields } = request.body as Record<
      string,
      unknown
    >;
    const applied = application as { pet_ids: string[] } | undefined;
    return {
      status: 201,
      body: makePerson({
        ...fields,
        ...(applied && {
          application: {
            id: "app-1",
            pet_ids: applied.pet_ids,
            submitted_at: "2026-12-07T12:00:00.000000+00:00",
          },
        }),
        ...(Array.isArray(pets) && { pet_ids: pets.map(() => PET_ID) }),
      } as Partial<Person>),
    };
  }
  if (method === "GET" && person) return { body: makePerson() };
  if (path === "/api/adoption-fees") {
    return {
      body: {
        fees: [
          {
            species: "dog",
            attribute_type: "age",
            attribute_value: "senior",
            adjustment: -50,
          },
          {
            species: "dog",
            attribute_type: "health",
            attribute_value: "poor",
            adjustment: 20,
          },
        ],
      },
    };
  }
  if (path === "/api/contracts") {
    return {
      body: {
        type: query.get("type"),
        content: "# Terms\nBe kind.",
        updated_at: null,
      },
    };
  }
  return { status: 404, body: { error: "Not found", code: "not_found" } };
}
