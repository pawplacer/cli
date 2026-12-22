import chalk from "chalk";
import type {
  AdoptionFeeRule,
  Contract,
  PaginatedResponse,
  Person,
  PersonCreateResult,
  PersonForm,
  Pet,
  PetForm,
  RateLimitInfo,
} from "pawplacer-sdk";

import { CliUsageError } from "./errors";
import type { Change, Schema } from "./forms";
import { renderFieldsTable, renderHuman, rows } from "./render";
import { isRecord, plainText, valueAt } from "./values";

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

export type Shown = Extras &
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

export type View = Shown["view"];

export type Rendered =
  | Exclude<Shown, { view: "pet-list" | "person-list" }>
  | (Extras & { view: "pet-list"; value: Records<Pet> })
  | (Extras & { view: "person-list"; value: Records<Person> });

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
