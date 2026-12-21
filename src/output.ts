import chalk from "chalk";
import type {
  AdoptionFeeRule,
  Contract,
  FormField,
  PaginatedResponse,
  Person,
  PersonCreateResult,
  PersonForm,
  Pet,
  PetForm,
  RateLimitInfo,
} from "pawplacer-sdk";

import { CliUsageError } from "./errors";
import {
  type Change,
  displayValue,
  fieldTitle,
  formName,
  type Schema,
} from "./forms";
import { humanize } from "./labels";
import { isInternalKey, type RecordKind } from "./records";
import { isRecord, plural } from "./values";

export interface Writable {
  write(chunk: string): boolean;
  once?(event: "drain", listener: () => void): unknown;
}

export const OUTPUT_FORMATS = ["table", "json", "ndjson", "csv"] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export interface OutputMode {
  fields?: string[];
  format: OutputFormat;
}

export type Records<T> = PaginatedResponse<T> | AsyncIterable<T>;

export interface PetChanges {
  changes: Change[];
  id: string;
  name: string | null;
  payload: object;
}

export interface LoginResult {
  apiKey: string;
  apiUrl: string;
  overriddenBy?: string;
  path: string;
  petsVisible: number;
}

export interface LogoutResult {
  path: string;
  removed: boolean;
  stillSet?: string;
}

export interface DoctorReport {
  apiKey: string;
  apiKeySource: string;
  credentialsPath?: string;
  error?: string;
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

interface Extras {
  columns?: readonly string[];
  error?: unknown;
  footer?: string;
  heading?: string;
  sampleData?: boolean;
  schema?: Schema;
}

type Shown = Extras &
  (
    | { view: "pet-list"; value: PaginatedResponse<Pet> }
    | { view: "person-list"; value: PaginatedResponse<Person> }
    | { view: "pet"; value: Pet }
    | { view: "person"; value: PersonCreateResult }
    | { view: "pet-draft"; value: Record<string, unknown> }
    | { view: "person-draft"; value: Record<string, unknown> }
    | { view: "pet-form"; value: PetForm }
    | { view: "person-form"; value: PersonForm }
    | { view: "adoption-fees"; value: AdoptionFeeRule[] }
    | { view: "contract"; value: Contract }
    | { view: "doctor"; value: DoctorReport }
    | { view: "login"; value: LoginResult }
    | { view: "logout"; value: LogoutResult }
    | { view: "pet-changes"; value: PetChanges }
    | { view: "text"; value: string }
  );

type View = Shown["view"];

export type Rendered =
  | Exclude<Shown, { view: "pet-list" | "person-list" }>
  | (Extras & { view: "pet-list"; value: Records<Pet> })
  | (Extras & { view: "person-list"; value: Records<Person> });

export const LIST_NOUNS = {
  "pet-list": ["pet", "pets"],
  "person-list": ["person", "people"],
} as const;

const MAX_CELL_WIDTH = 40;

const TITLES: Record<string, string> = {
  id: "ID",
  custom_id: "Custom ID",
  updated_at: "Updated",
};

const HEAD_KEYS: Record<RecordKind, string[]> = {
  pet: ["id", "custom_id"],
  person: ["type", "id", "status"],
};

const TAIL_KEYS: Record<RecordKind, string[]> = {
  pet: ["visible_to_adopters", "is_sample", "adopted_by", "updated_at"],
  person: ["updated_at"],
};

const UNSHOWN = new Set([
  "name",
  "created_at",
  "template_id",
  "birthday_estimated",
  "pet_ids",
]);

function describeLink(link: Record<string, unknown>): string {
  const pet = isRecord(link.create)
    ? `New ${humanize(String(link.create.species ?? "pet")).toLowerCase()}: ${String(link.create.name ?? "")}`
    : `Pet ${String(link.pet_id ?? "")}`;
  return [
    pet,
    isRecord(link.create) &&
      link.create.status &&
      humanize(String(link.create.status)),
    link.reason,
    link.urgency && `${link.urgency} urgency`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function describeApplication(application: Record<string, unknown>): string {
  const petIds = Array.isArray(application.pet_ids) ? application.pet_ids : [];
  return [
    application.id,
    petIds.length ? `pets ${petIds.join(", ")}` : "general application",
    application.terms_accepted === true && "terms accepted",
    application.submitted_at && `submitted ${application.submitted_at}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function oneLine(value: string): string {
  return value.replace(/\s*\r?\n\s*/g, " ↵ ");
}

function truncate(value: string, width: number): string {
  const line = oneLine(value);
  return line.length > width ? `${line.slice(0, width - 1)}…` : line;
}

function table(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, index) =>
    Math.min(
      MAX_CELL_WIDTH,
      Math.max(
        header.length,
        ...rows.map((row) => oneLine(row[index] ?? "").length),
      ),
    ),
  );
  const line = (cells: string[]) =>
    cells
      .map((cell, index) =>
        truncate(cell, widths[index] ?? MAX_CELL_WIDTH).padEnd(
          index === cells.length - 1 ? 0 : (widths[index] ?? 0),
        ),
      )
      .join("  ")
      .trimEnd();
  return [chalk.bold(line(headers)), ...rows.map(line)].join("\n");
}

function keyValues(entries: [string, string | undefined][]): string {
  const shown = entries.filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  const width = Math.max(0, ...shown.map(([title]) => title.length));
  const indent = " ".repeat(width + 2);
  return shown
    .map(
      ([title, text]) =>
        `${chalk.gray(title.padEnd(width))}  ${text.replace(/\r?\n/g, `\n${indent}`)}`,
    )
    .join("\n");
}

function title(kind: RecordKind, key: string, schema?: Schema): string {
  const field = schema?.byKey.get(key);
  if (field) return fieldTitle(field, key);
  const text = TITLES[key] ?? humanize(key);
  return isInternalKey(kind, key) ? `${text} (Internal only)` : text;
}

function show(
  key: string,
  value: unknown,
  record: Record<string, unknown>,
  schema?: Schema,
): string | undefined {
  if (typeof value === "string" && !schema?.byKey.has(key)) {
    if (key === "type" || key === "status" || key === "species") {
      return humanize(value);
    }
  }
  if (Array.isArray(value) && value.some(isRecord)) {
    return value
      .map((link) => (isRecord(link) ? describeLink(link) : String(link)))
      .join("\n");
  }
  if (key === "application" && isRecord(value)) {
    return describeApplication(value);
  }
  const text = displayValue(schema, key, value);
  return key === "birthday" && text && record.birthday_estimated === true
    ? `${text} (estimated)`
    : text;
}

function recordLines(
  kind: RecordKind,
  record: Record<string, unknown>,
  schema?: Schema,
): [string, string | undefined][] {
  const lines: [string, string | undefined][] = [];
  const seen = new Set([...UNSHOWN, ...TAIL_KEYS[kind]]);
  const add = (key: string) => {
    seen.add(key);
    if (!Object.hasOwn(record, key)) return;
    if (key === "is_sample" && record[key] !== true) return;
    lines.push([
      title(kind, key, schema),
      show(key, record[key], record, schema),
    ]);
  };
  for (const key of HEAD_KEYS[kind]) add(key);
  for (const field of schema?.fields ?? []) {
    if (!seen.has(field.key)) add(field.key);
  }
  for (const key of Object.keys(record)) {
    if (!seen.has(key)) add(key);
  }
  for (const key of TAIL_KEYS[kind]) add(key);
  return lines;
}

export function renderRecord(
  kind: RecordKind,
  record: Record<string, unknown>,
  schema?: Schema,
): string {
  const name = typeof record.name === "string" ? record.name : "Not set";
  return `${chalk.bold(name)}\n${keyValues(recordLines(kind, record, schema))}`;
}

function pageFooter(
  page: PaginatedResponse<unknown>,
  [one, many]: readonly [string, string],
): string {
  const count = page.data.length;
  if (!count) {
    return chalk.gray(`No ${many} found.`);
  }
  const more = page.hasMore
    ? ` Next page: --offset ${page.offset + page.limit}, or --all for every page.`
    : "";
  return chalk.gray(
    `Showing ${page.offset + 1}-${page.offset + count} of ${plural(page.total, one, many)}.${more}`,
  );
}

function renderPetList(page: PaginatedResponse<Pet>, schema?: Schema): string {
  if (!page.data.length) {
    return pageFooter(page, LIST_NOUNS["pet-list"]);
  }
  const anySample = page.data.some((pet) => pet.is_sample);
  const headers = [
    "ID",
    title("pet", "custom_id", schema),
    title("pet", "name", schema),
    title("pet", "species", schema),
    title("pet", "status", schema),
    "Visible",
  ];
  if (anySample) headers.push("Sample");
  const rows = page.data.map((pet) => {
    const row = [
      pet.id,
      pet.custom_id ?? "",
      pet.name ?? "",
      show("species", pet.species, pet, schema) ?? "",
      show("status", pet.status, pet, schema) ?? "",
      pet.visible_to_adopters ? "Yes" : "No",
    ];
    if (anySample) row.push(pet.is_sample ? "Yes" : "");
    return row;
  });
  return `${table(headers, rows)}\n\n${pageFooter(page, LIST_NOUNS["pet-list"])}`;
}

function renderPersonList(page: PaginatedResponse<Person>): string {
  if (!page.data.length) {
    return pageFooter(page, LIST_NOUNS["person-list"]);
  }
  const rows = page.data.map((person) => [
    person.id,
    humanize(person.type),
    person.name ?? "",
    person.email ?? "",
    person.phone ?? "",
    humanize(person.status),
  ]);
  return `${table(["ID", "Type", "Name", "Email", "Phone", "Status"], rows)}\n\n${pageFooter(page, LIST_NOUNS["person-list"])}`;
}

function renderPerson(person: PersonCreateResult, schema?: Schema): string {
  const linked = person.pet_ids?.length
    ? `\n\n${chalk.bold("Linked pets")}\n${person.pet_ids.join("\n")}`
    : "";
  return `${renderRecord("person", person, schema)}${linked}`;
}

function optionSummary(field: FormField): string {
  if (field.options_by_species) return "By species";
  return (field.options ?? [])
    .map((option) => {
      if (!option.person_field) return option.label;
      const required = option.person_required;
      return `${option.label} (${option.person_field} ${required ? "required" : "optional"})`;
    })
    .join(", ");
}

function renderFields(fields: FormField[]): string {
  if (!fields.length) {
    return chalk.gray("No fields.");
  }
  return table(
    ["Key", "Label", "Type", "Required", "Section", "Internal", "Options"],
    fields.map((field) => [
      field.key,
      field.deprecated ? `${field.label} (Deprecated)` : field.label,
      field.type,
      field.required ? "Yes" : "",
      field.section ?? "",
      field.internal ? "Yes" : "",
      optionSummary(field),
    ]),
  );
}

function renderForm(form: PetForm | PersonForm): string {
  const settings =
    "application" in form && form.application
      ? `${keyValues([
          ["Applications", form.application.enabled ? "On" : "Off"],
          [
            "Pet selection",
            form.application.pet_selection_enabled ? "On" : "Off",
          ],
          ["Max pets", String(form.application.max_pets)],
          ["Terms required", form.application.terms_required ? "Yes" : "No"],
          ["Template ID", form.application.template_id],
        ])}\n\n`
      : "";
  return `${chalk.bold(formName(form))}\n${settings}${renderFields(form.fields)}`;
}

function renderAdoptionFees(fees: AdoptionFeeRule[], schema?: Schema): string {
  if (!fees.length) {
    return chalk.gray("No adoption fee rules.");
  }
  return table(
    [title("pet", "species", schema), "Rule", "Value", "Fee or discount"],
    fees.map((fee) => {
      const key =
        fee.attribute_type === "age" ? "age_category" : fee.attribute_type;
      return [
        show("species", fee.species, {}, schema) ?? fee.species,
        title("pet", key, schema),
        displayValue(schema, key, fee.attribute_value) ?? fee.attribute_value,
        fee.attribute_type === "age"
          ? String(fee.adjustment)
          : `${fee.adjustment}% off`,
      ];
    }),
  );
}

function renderContract(contract: Contract): string {
  const updated = contract.updated_at
    ? chalk.gray(` (updated ${contract.updated_at})`)
    : "";
  return `${chalk.bold(`${humanize(contract.type)} contract`)}${updated}\n\n${contract.content}`;
}

function renderPetChanges(
  { changes, name }: PetChanges,
  schema?: Schema,
): string {
  const heading = chalk.bold(`Proposed update · ${name ?? ""}`);
  if (!changes.length) {
    return `${heading}\n${chalk.gray("Nothing would change. Nothing was saved.")}`;
  }
  const shown = (field: string, value: unknown) =>
    show(field, value, {}, schema) ?? chalk.gray("(empty)");
  return `${heading}\n${keyValues(
    changes.map((change) => [
      title("pet", change.field, schema),
      `${Object.hasOwn(change, "from") ? shown(change.field, change.from) : chalk.gray("(can't read with this key)")} → ${change.to === null ? chalk.gray("(cleared)") : shown(change.field, change.to)}`,
    ]),
  )}\n\n${chalk.gray("Nothing was saved.")}`;
}

function renderDraft(
  kind: RecordKind,
  payload: Record<string, unknown>,
  heading: string | undefined,
  schema?: Schema,
): string {
  return `${heading ? `${chalk.gray(heading)}\n\n` : ""}${renderRecord(kind, payload, schema)}\n\n${chalk.gray("Nothing was saved.")}`;
}

function renderLogin(login: LoginResult): string {
  const lines = [
    chalk.green(`✓ Saved your API key (${login.apiKey}) for ${login.apiUrl}.`),
    chalk.gray(
      `It can read ${plural(login.petsVisible, "pet")}. Saved in ${login.path}; \`pawplacer logout\` deletes it.`,
    ),
  ];
  if (login.overriddenBy) {
    lines.push(
      chalk.yellow(
        `${login.overriddenBy} is set, so commands use it instead until you unset it.`,
      ),
    );
  }
  return lines.join("\n");
}

function renderLogout({ removed, stillSet }: LogoutResult): string {
  const outcome = removed
    ? "Deleted the saved API key."
    : chalk.gray("No saved API key.");
  return stillSet
    ? `${outcome}\n${chalk.yellow(`${stillSet} is still set, so commands keep using it.`)}`
    : outcome;
}

function renderDoctor(report: DoctorReport): string {
  const rateLimit = report.rateLimit
    ? `${report.rateLimit.remaining} of ${report.rateLimit.limit} left, resets ${new Date(
        report.rateLimit.reset * 1000,
      ).toLocaleTimeString()}`
    : undefined;
  const heading = report.error
    ? chalk.red(`✗ The check against ${report.apiUrl} failed: ${report.error}`)
    : chalk.green(`✓ Your API key works with ${report.apiUrl}.`);
  const ms = (value: number | undefined) =>
    value === undefined ? undefined : `${value} ms`;
  return `${heading}\n\n${keyValues([
    ["API URL", report.apiUrl],
    ["API key", report.apiKey],
    [
      "API key from",
      report.credentialsPath
        ? `${report.apiKeySource} (${report.credentialsPath})`
        : report.apiKeySource,
    ],
    ["Server API version", report.apiVersion],
    ["Workspace", report.workspace],
    ["Pets list response time", ms(report.responseTimeMs)],
    ["Pet form response time", ms(report.formResponseTimeMs)],
    ["Pet form error", report.formError],
    ["Pet form request ID", report.formRequestId],
    ["Pets accessible to this key", String(report.petsVisible)],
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

function renderHuman(shown: Shown): string {
  switch (shown.view) {
    case "pet-list":
      return renderPetList(shown.value, shown.schema);
    case "person-list":
      return renderPersonList(shown.value);
    case "pet":
      return renderRecord("pet", shown.value, shown.schema);
    case "person":
      return renderPerson(shown.value, shown.schema);
    case "pet-draft":
      return renderDraft("pet", shown.value, shown.heading, shown.schema);
    case "person-draft":
      return renderDraft("person", shown.value, shown.heading, shown.schema);
    case "pet-form":
    case "person-form":
      return renderForm(shown.value);
    case "adoption-fees":
      return renderAdoptionFees(shown.value, shown.schema);
    case "contract":
      return renderContract(shown.value);
    case "doctor":
      return renderDoctor(shown.value);
    case "login":
      return renderLogin(shown.value);
    case "logout":
      return renderLogout(shown.value);
    case "pet-changes":
      return renderPetChanges(shown.value, shown.schema);
    case "text":
      return shown.value;
  }
}

function valueAt(record: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (value, key) => (isRecord(value) ? value[key] : undefined),
      record,
    );
}

function pick(record: unknown, fields: string[]): Record<string, unknown> {
  return Object.fromEntries(
    fields.map((field) => [field, valueAt(record, field)]),
  );
}

function isForm(view: View): view is "pet-form" | "person-form" {
  return view === "pet-form" || view === "person-form";
}

export function isStream<T>(records: Records<T>): records is AsyncIterable<T> {
  return Symbol.asyncIterator in records;
}

function streamOf(rendered: Rendered): AsyncIterable<unknown> | undefined {
  if (rendered.view !== "pet-list" && rendered.view !== "person-list") {
    return undefined;
  }
  return isStream<unknown>(rendered.value) ? rendered.value : undefined;
}

function rows(shown: Shown): readonly unknown[] {
  switch (shown.view) {
    case "pet-form":
    case "person-form":
      return shown.value.fields;
    case "pet-list":
    case "person-list":
      return shown.value.data;
    case "adoption-fees":
      return shown.value;
    default:
      return [shown.value];
  }
}

function project(shown: Shown, fields: string[] | undefined): unknown {
  if (!fields) return shown.value;
  const picked = (records: readonly unknown[]) =>
    records.map((record) => pick(record, fields));
  switch (shown.view) {
    case "pet-form":
    case "person-form":
      return { ...shown.value, fields: picked(shown.value.fields) };
    case "pet-list":
    case "person-list":
      return { ...shown.value, data: picked(shown.value.data) };
    case "adoption-fees":
      return picked(shown.value);
    default:
      return pick(shown.value, fields);
  }
}

const FORMULA_START = /^(?:[=@\t\r]|[+-][^\d.\s])/;

function plainText(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  return isRecord(value) ? JSON.stringify(value) : String(value);
}

function csvCell(value: unknown): string {
  const text = Array.isArray(value)
    ? value
        .map((entry) =>
          typeof entry === "string" ? entry : JSON.stringify(entry),
        )
        .join("; ")
    : plainText(value);
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function csvLine(cells: readonly unknown[]): string {
  return `${cells.map(csvCell).join(",")}\n`;
}

function columnsOf(records: readonly unknown[]): string[] {
  return [
    ...new Set(
      records.flatMap((record) =>
        isRecord(record) ? Object.keys(record) : ["value"],
      ),
    ),
  ];
}

class RecordWriter {
  private columns: readonly string[] | undefined;
  private headerWritten = false;

  constructor(
    private stdout: Writable,
    private mode: OutputMode,
    columns?: readonly string[],
  ) {
    this.columns = mode.fields ?? columns;
  }

  async write(record: unknown): Promise<void> {
    await this.line(
      this.mode.format === "ndjson"
        ? `${JSON.stringify(this.mode.fields ? pick(record, this.mode.fields) : record)}\n`
        : this.csvRow(record),
    );
  }

  async finish(): Promise<void> {
    if (
      this.mode.format === "csv" &&
      this.columns?.length &&
      !this.headerWritten
    ) {
      await this.line(csvLine(this.columns));
    }
  }

  private csvRow(record: unknown): string {
    this.columns ??= columnsOf([record]);
    const columns = this.columns;
    const header = this.headerWritten ? "" : csvLine(columns);
    this.headerWritten = true;
    return `${header}${csvLine(
      columns.map((column) =>
        isRecord(record) ? valueAt(record, column) : record,
      ),
    )}`;
  }

  private async line(text: string): Promise<void> {
    if (!this.stdout.write(text) && this.stdout.once) {
      await new Promise<void>((resolve) =>
        this.stdout.once?.("drain", () => resolve()),
      );
    }
  }
}

const RECORD_KINDS: Partial<Record<View, RecordKind>> = {
  "pet-list": "pet",
  pet: "pet",
  "pet-draft": "pet",
  "pet-changes": "pet",
  "person-list": "person",
  person: "person",
  "person-draft": "person",
};

function renderFieldsTable(shown: Shown, fields: string[]): string {
  const kind = RECORD_KINDS[shown.view];
  const cells = rows(shown).map((record) =>
    fields.map((field) => {
      const cell = valueAt(record, field);
      const text = kind ? displayValue(shown.schema, field, cell) : undefined;
      return (
        text ?? (Array.isArray(cell) ? JSON.stringify(cell) : plainText(cell))
      );
    }),
  );
  const headers = fields.map((field) =>
    kind ? title(kind, field, shown.schema) : field,
  );
  const footer =
    shown.view === "pet-list" || shown.view === "person-list"
      ? `\n\n${pageFooter(shown.value, LIST_NOUNS[shown.view])}`
      : "";
  return `${table(headers, cells)}${footer}`;
}

async function pageOf<T>(
  records: Records<T>,
  onRecord: (record: T) => void,
): Promise<PaginatedResponse<T>> {
  if (!isStream(records)) return records;
  const data: T[] = [];
  for await (const record of records) {
    onRecord(record);
    data.push(record);
  }
  return {
    data,
    total: data.length,
    limit: data.length,
    offset: 0,
    hasMore: false,
    nextCursor: null,
  };
}

async function settle(
  rendered: Rendered,
  onRecord: (record: unknown) => void,
): Promise<Shown> {
  if (rendered.view === "pet-list") {
    return { ...rendered, value: await pageOf(rendered.value, onRecord) };
  }
  if (rendered.view === "person-list") {
    return { ...rendered, value: await pageOf(rendered.value, onRecord) };
  }
  return rendered;
}

const FORM_FIELD_KEYS = [
  "key",
  "label",
  "type",
  "required",
  "options",
  "options_by_species",
  "section",
  "help_text",
  "placeholder",
  "internal",
];

function checkFormFields(fields: readonly string[]): void {
  const unknown = fields.filter((field) => !FORM_FIELD_KEYS.includes(field));
  if (unknown.length) {
    throw new CliUsageError(
      `Unknown --fields for a form: ${unknown.join(", ")}. Use any of: ${FORM_FIELD_KEYS.join(", ")}.`,
    );
  }
}

export async function writeResult(
  stdout: Writable,
  mode: OutputMode,
  rendered: Rendered,
  onRecord: (record: unknown) => void = () => {},
): Promise<void> {
  if (rendered.view === "text") {
    stdout.write(`${rendered.value}\n`);
    return;
  }
  if (isForm(rendered.view) && mode.fields) checkFormFields(mode.fields);
  if (mode.format === "ndjson" || mode.format === "csv") {
    const stream = streamOf(rendered);
    const records = stream ?? rows(await settle(rendered, onRecord));
    const writer = new RecordWriter(
      stdout,
      mode,
      rendered.columns ??
        (Array.isArray(records) ? columnsOf(records) : undefined),
    );
    for await (const record of records) {
      onRecord(record);
      await writer.write(record);
    }
    await writer.finish();
    return;
  }
  const shown = await settle(rendered, onRecord);
  if (mode.format === "json") {
    stdout.write(`${JSON.stringify(project(shown, mode.fields), null, 2)}\n`);
    return;
  }
  if (mode.fields) {
    stdout.write(`${renderFieldsTable(shown, mode.fields)}\n`);
    return;
  }
  const footer = shown.footer ? `\n\n${chalk.gray(shown.footer)}` : "";
  stdout.write(`${renderHuman(shown)}${footer}\n`);
}
