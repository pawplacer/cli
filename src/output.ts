import chalk from "chalk";
import type {
  AdoptionFeeEntry,
  ContractResponse,
  FormField,
  PaginatedResponse,
  Person,
  PersonForm,
  Pet,
  PetForm,
  RateLimitInfo,
} from "pawplacer-sdk";

import { fieldLabel, syncedFields } from "./form-fields";
import { humanize } from "./labels";
import { isRecord } from "./values";

export type Writable = Pick<NodeJS.WriteStream, "write">;

export type View =
  | "adoption-fees"
  | "contract"
  | "doctor"
  | "person"
  | "person-form"
  | "person-list"
  | "pet"
  | "pet-form"
  | "pet-list"
  | "json"
  | "text";

export interface OutputMode {
  compact: boolean;
  json: boolean;
}

export interface Rendered {
  fields?: FormField[];
  value: unknown;
  sampleData?: boolean;
  summary?: string;
  view: View;
}

const MAX_CELL_WIDTH = 40;

function display(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }
  if (Array.isArray(value)) {
    const items = value.map(display).filter(Boolean);
    return items.length ? items.join(", ") : undefined;
  }
  if (isRecord(value)) {
    return Object.keys(value).length ? JSON.stringify(value) : undefined;
  }
  return String(value);
}

function truncate(value: string, width: number): string {
  return value.length > width ? `${value.slice(0, width - 1)}…` : value;
}

function table(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, index) =>
    Math.min(
      MAX_CELL_WIDTH,
      Math.max(header.length, ...rows.map((row) => (row[index] ?? "").length)),
    ),
  );
  const line = (cells: string[]) =>
    cells
      .map((cell, index) =>
        index === cells.length - 1
          ? truncate(cell, widths[index] ?? MAX_CELL_WIDTH)
          : truncate(cell, widths[index] ?? MAX_CELL_WIDTH).padEnd(
              widths[index] ?? 0,
            ),
      )
      .join("  ")
      .trimEnd();
  return [chalk.bold(line(headers)), ...rows.map(line)].join("\n");
}

function keyValues(entries: [string, unknown][]): string {
  const shown = entries.flatMap(([label, value]) => {
    const text = display(value);
    return text === undefined ? [] : [[label, text] as const];
  });
  const width = Math.max(0, ...shown.map(([label]) => label.length));
  return shown
    .map(([label, text]) => `${chalk.gray(label.padEnd(width))}  ${text}`)
    .join("\n");
}

function fieldLines(
  data: Record<string, unknown> | undefined,
  fields: FormField[] = [],
  heading = "Fields",
): string {
  const labels = new Map(fields.map((field) => [field.field_key, field.label]));
  const rows = keyValues(
    Object.entries(data ?? {}).map(([key, value]) => [
      labels.get(key) ?? key,
      value,
    ]),
  );
  return rows ? `\n\n${chalk.bold(heading)}\n${rows}` : "";
}

const PICKED_PET_VALUES = new Set([
  "age_category",
  "bad_with",
  "good_with",
  "health",
  "sex",
  "size",
  "species",
  "temperaments",
]);

function pickedLabel(value: unknown): unknown {
  if (typeof value === "string") return humanize(value);
  return Array.isArray(value) ? value.map(pickedLabel) : value;
}

export function renderPetDraft(
  payload: Record<string, unknown>,
  form: PetForm,
): string {
  const { custom_field_data: answers, ...fields } = payload;
  const status = form.statuses.find(({ id }) => id === fields.status);
  const custom = new Map(form.fields.map((field) => [field.field_key, field]));
  const standard = syncedFields(form.fields);
  return keyValues([
    ...Object.entries({
      ...fields,
      status: status?.label ?? fields.status,
    }).map(([key, value]): [string, unknown] => {
      const field = standard.get(key);
      return [
        key === "show_public"
          ? "Show publicly"
          : fieldLabel(field?.label ?? humanize(key), field),
        PICKED_PET_VALUES.has(key) ? pickedLabel(value) : value,
      ];
    }),
    ...Object.entries(isRecord(answers) ? answers : {}).map(
      ([key, value]): [string, unknown] => {
        const field = custom.get(key);
        return [fieldLabel(field?.label ?? key, field), value];
      },
    ),
  ]);
}

function pageFooter(page: Partial<PaginatedResponse<unknown>>, noun: string) {
  const count = page.data?.length ?? 0;
  const total = typeof page.total === "number" ? page.total : count;
  if (!count) {
    return chalk.gray(`No ${noun} found.`);
  }
  if (page.limit === undefined || page.offset === undefined) {
    return chalk.gray(`${total} ${noun}.`);
  }
  const first = page.offset + 1;
  const last = page.offset + count;
  const more = page.hasMore
    ? ` Next page: --offset ${page.offset + page.limit}, or --all for everything.`
    : "";
  return chalk.gray(`Showing ${first}-${last} of ${total} ${noun}.${more}`);
}

function renderPetList(page: PaginatedResponse<Pet>): string {
  if (!page.data.length) {
    return pageFooter(page, "pets");
  }
  const anySample = page.data.some((pet) => pet.is_sample);
  const headers = ["ID", "Name", "Species", "Status", "Public"];
  if (anySample) {
    headers.push("Sample");
  }
  const rows = page.data.map((pet) => {
    const row = [
      pet.id,
      pet.name,
      humanize(pet.species),
      pet.status,
      pet.show_public ? "Yes" : "No",
    ];
    if (anySample) {
      row.push(pet.is_sample ? "Yes" : "");
    }
    return row;
  });
  return `${table(headers, rows)}\n\n${pageFooter(page, "pets")}`;
}

function renderPersonList(page: PaginatedResponse<Person>): string {
  if (!page.data.length) {
    return pageFooter(page, "people");
  }
  const rows = page.data.map((person) => [
    person.id,
    person.name,
    person.email ?? "",
    person.phone ?? "",
    person.status,
  ]);
  return `${table(["ID", "Name", "Email", "Phone", "Status"], rows)}\n\n${pageFooter(page, "people")}`;
}

function renderPet(pet: Pet, fields?: FormField[]): string {
  const age = [
    pet.age_years ? `${pet.age_years} yr` : undefined,
    pet.age_months ? `${pet.age_months} mo` : undefined,
  ]
    .filter(Boolean)
    .join(" ");
  return `${chalk.bold(pet.name)}\n${keyValues([
    ["ID", pet.id],
    ["Alternative names", pet.alternative_names],
    ["Species", humanize(pet.species)],
    ["Breed", pet.breed],
    ["Color", pet.color],
    ["Age", [humanize(pet.age_category), age].filter(Boolean).join(", ")],
    ["Birthday", pet.age_birthday],
    ["Sex", humanize(pet.sex)],
    ["Size", humanize(pet.size)],
    ["Status", pet.status],
    ["Health", humanize(pet.health)],
    ["Public", pet.show_public],
    ["Sample", pet.is_sample ? true : undefined],
    ["Adoption fee", pet.adoption_fee],
    ["Spayed/neutered", pet.spayed],
    ["Good with", pet.good_with.map(humanize)],
    ["Bad with", pet.bad_with.map(humanize)],
    ["Temperaments", pet.temperaments.map(humanize)],
    ["Special needs", pet.special_needs],
    ["Weight", pet.weight],
    ["Intake date", pet.intake_date],
    ["Outcome date", pet.outcome_date],
    ["Hold until", pet.hold_until],
    ["Tags", pet.tags],
    ["Photos", pet.image_urls.length || undefined],
    ["Description", pet.description],
    ["Updated", pet.updated_at],
  ])}${fieldLines(pet.custom_field_data, fields)}${fieldLines(
    pet.internal_custom_field_data,
    fields,
    "Internal fields",
  )}`;
}

function renderPerson(person: Person, fields?: FormField[]): string {
  const application = person.application
    ? `\n\n${chalk.bold("Application")}\n${keyValues([
        ["ID", person.application.id],
        ["Pet IDs", person.application.pet_ids],
        ["Submitted", person.application.submitted_at],
      ])}`
    : "";
  return `${chalk.bold(person.name)}\n${keyValues([
    ["ID", person.id],
    ["Type", humanize(person.type)],
    ["Status", humanize(person.status)],
    ["Email", person.email],
    ["Phone", person.phone],
    ["Address", person.address],
    ["Capacity", person.capacity],
    ["Skills", person.skills],
    ["Interests", person.interests],
    ["Preferred roles", person.preferred_roles],
    ["Languages", person.languages],
    ["Tags", person.tags],
    ["Updated", person.updated_at],
  ])}${fieldLines(person.custom_field_data, fields)}${application}`;
}

function renderFields(fields: FormField[]): string {
  if (!fields.length) {
    return chalk.gray("No fields.");
  }
  return `${chalk.bold("Fields")}\n${table(
    ["Key", "Label", "Type", "Required", "Section", "Visibility"],
    fields.map((field) => [
      field.field_key,
      field.label,
      field.field_type,
      field.required ? "Yes" : "",
      field.section ?? "",
      field.hidden ? "Hidden" : field.internal_only ? "Internal only" : "",
    ]),
  )}`;
}

function renderPetForm(form: PetForm): string {
  const record = form.record
    ? `${keyValues([
        ["Pet ID", form.record.id],
        ["Pet species", humanize(form.record.species ?? "")],
        ["Pet updated", form.record.updated_at],
      ])}\n\n`
    : "";
  const statuses = form.statuses.length
    ? table(
        ["Status", "Name", "Care state"],
        form.statuses.map((status) => [
          status.label,
          status.name,
          humanize(status.care_state),
        ]),
      )
    : chalk.gray("No active statuses.");
  return `${chalk.bold(`${form.workspace.name} pet form`)}\n${record}${keyValues(
    [["Supported species", form.supported_species.map(humanize)]],
  )}\n\n${statuses}\n\n${renderFields(form.fields)}`;
}

function renderPersonForm(form: PersonForm): string {
  const settings = form.application
    ? `${keyValues([
        ["Applications", form.application.enabled ? "On" : "Off"],
        [
          "Pet selection",
          form.application.pet_selection_enabled ? "On" : "Off",
        ],
        ["Max pets", form.application.max_pets],
        ["Terms required", form.application.terms_required],
        ["Template ID", form.application.template_id],
      ])}\n\n`
    : "";
  return `${chalk.bold(`${humanize(form.type)} form`)}\n${settings}${renderFields(form.fields)}`;
}

function renderAdoptionFees(fees: AdoptionFeeEntry[]): string {
  if (!fees.length) {
    return chalk.gray("No adoption fee rules.");
  }
  return table(
    ["Species", "Rule", "Value", "Adjustment"],
    fees.map((fee) => [
      humanize(fee.species),
      humanize(fee.attribute_type),
      humanize(fee.attribute_value),
      String(fee.adjustment),
    ]),
  );
}

function renderContract(contract: ContractResponse): string {
  const updated = contract.updated_at
    ? chalk.gray(` (updated ${contract.updated_at})`)
    : "";
  return `${chalk.bold(`${humanize(contract.type)} contract`)}${updated}\n\n${contract.content}`;
}

export interface DoctorReport {
  apiKey: string;
  apiUrl: string;
  apiVersion?: string;
  cliVersion: string;
  petsVisible: number;
  formResponseTimeMs?: number;
  formError?: string;
  formRequestId?: string;
  workspace?: string;
  rateLimit?: RateLimitInfo;
  requestId?: string;
  responseTimeMs: number;
  sampleData: boolean;
  sdkVersion: string;
}

function renderDoctor(report: DoctorReport): string {
  const rateLimit = report.rateLimit
    ? `${report.rateLimit.remaining} of ${report.rateLimit.limit} left, resets ${new Date(
        report.rateLimit.reset * 1000,
      ).toLocaleTimeString()}`
    : undefined;
  return `${chalk.green("✓ Your API key works.")}\n\n${keyValues([
    ["API URL", report.apiUrl],
    ["API key", report.apiKey],
    ["Server API contract", report.apiVersion],
    ["Workspace", report.workspace],
    ["Pets list response time", `${report.responseTimeMs} ms`],
    [
      "Pet form response time",
      report.formResponseTimeMs === undefined
        ? undefined
        : `${report.formResponseTimeMs} ms`,
    ],
    ["Pet form error", report.formError],
    ["Pet form request ID", report.formRequestId],
    ["Pets accessible to this key", report.petsVisible],
    [
      "Sample data",
      report.sampleData
        ? "Active (responses include sample records)"
        : "Not active",
    ],
    ["Rate limit (pets list)", rateLimit],
    ["Request ID", report.requestId],
    ["CLI", report.cliVersion],
    ["SDK", report.sdkVersion],
  ])}`;
}

function renderHuman({ fields, value, view }: Rendered): string {
  switch (view) {
    case "pet-list":
      return renderPetList(value as PaginatedResponse<Pet>);
    case "person-list":
      return renderPersonList(value as PaginatedResponse<Person>);
    case "pet":
      return renderPet(value as Pet, fields);
    case "person":
      return renderPerson(value as Person, fields);
    case "pet-form":
      return renderPetForm(value as PetForm);
    case "person-form":
      return renderPersonForm(value as PersonForm);
    case "adoption-fees":
      return renderAdoptionFees(value as AdoptionFeeEntry[]);
    case "contract":
      return renderContract(value as ContractResponse);
    case "doctor":
      return renderDoctor(value as DoctorReport);
    case "json":
      return JSON.stringify(value, null, 2);
    case "text":
      return String(value);
  }
}

export function writeResult(
  stdout: Writable,
  mode: OutputMode,
  result: Rendered,
): void {
  if ((mode.json || result.view === "json") && result.view !== "text") {
    stdout.write(
      `${JSON.stringify(result.value, null, mode.compact ? 0 : 2)}\n`,
    );
    return;
  }
  stdout.write(`${result.summary ?? renderHuman(result)}\n`);
}
