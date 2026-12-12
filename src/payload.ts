import { PLACEMENT_FIELDS } from "pawplacer-sdk";
import { CliUsageError } from "./errors";
import { isListKey, normalizePayload, type RecordKind } from "./records";
import { isRecord, splitList } from "./values";

export interface PayloadOptions {
  data?: string;
  file?: string;
  set?: string[];
}

interface PayloadDeps {
  interactive: boolean;
  readFile: (path: string, encoding: BufferEncoding) => Promise<string>;
  readStdin: () => Promise<string>;
  stdinIsTTY: boolean;
}

export interface Payload {
  body: Record<string, unknown>;
  textKeys: string[];
}

const NO_PAYLOAD =
  "No payload given. Pass --data '<json>', --file <path>, or --set <key>=<value>, pipe JSON in, or run it in a terminal to answer prompts.";

function parseJsonObject(
  source: string,
  label: string,
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid JSON";
    throw new CliUsageError(`${label} must contain valid JSON: ${message}.`);
  }
  if (!isRecord(parsed)) {
    throw new CliUsageError(`${label} must be a JSON object.`);
  }
  return parsed;
}

async function readFileText(path: string, deps: PayloadDeps): Promise<string> {
  try {
    return await deps.readFile(path, "utf8");
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") {
      throw new CliUsageError(`Can't read ${path}: no such file.`);
    }
    throw new CliUsageError(
      `Can't read ${path}: ${error instanceof Error ? error.message : String(error)}.`,
    );
  }
}

function assign(
  payload: Record<string, unknown>,
  [key, ...rest]: string[],
  value: unknown,
): void {
  if (!rest.length) {
    payload[key] = value;
    return;
  }
  const existing = payload[key];
  const nested = isRecord(existing) ? existing : {};
  payload[key] = nested;
  assign(nested, rest, value);
}

function applyAssignments(
  kind: RecordKind,
  payload: Record<string, unknown>,
  assignments: string[],
): string[] {
  const textKeys: string[] = [];
  for (const assignment of assignments) {
    const match = /^([^=:]+)(:?=)([\s\S]*)$/.exec(assignment);
    if (!match) {
      throw new CliUsageError(
        `--set takes key=text or key:=json, like --set name=Max or --set spayed:=true. Got "${assignment}".`,
      );
    }
    const [, path = "", operator, raw = ""] = match;
    const keys = path.split(".").map((key) => key.trim());
    if (keys.some((key) => !key)) {
      throw new CliUsageError(`--set field "${path}" has an empty part.`);
    }
    const [key] = keys;
    if (operator === ":=") {
      try {
        assign(payload, keys, JSON.parse(raw));
      } catch {
        throw new CliUsageError(
          `--set ${path.trim()}:= needs JSON, like true, 3, null, or '["Lab"]'.`,
        );
      }
      continue;
    }
    const nested = keys.length > 1;
    const contactField =
      kind === "pet" &&
      keys.length === 2 &&
      PLACEMENT_FIELDS.some((field) => field === key);
    const personList = contactField && isListKey("person", keys[1]);
    if (!nested || contactField) textKeys.push(keys.join("."));
    assign(
      payload,
      keys,
      personList || (!nested && isListKey(kind, key)) ? splitList(raw) : raw,
    );
  }
  return textKeys;
}

export function promptsForPayload(
  options: PayloadOptions,
  deps: Pick<PayloadDeps, "interactive">,
): boolean {
  if (options.data !== undefined && options.file !== undefined) {
    throw new CliUsageError("Use --data or --file, not both.");
  }
  return (
    deps.interactive &&
    options.data === undefined &&
    options.file === undefined &&
    !options.set?.length
  );
}

async function readBase(options: PayloadOptions, deps: PayloadDeps) {
  if (options.data !== undefined) {
    return parseJsonObject(options.data, "--data");
  }
  if (options.file !== undefined && options.file !== "-") {
    return parseJsonObject(
      await readFileText(options.file, deps),
      options.file,
    );
  }
  const piped =
    options.file === "-" || (!deps.stdinIsTTY && !options.set?.length)
      ? await deps.readStdin()
      : "";
  if (piped.trim()) return parseJsonObject(piped, "stdin");
  if (options.file === undefined && options.set?.length) return {};
  throw new CliUsageError(
    options.file === "-"
      ? "stdin was empty: give the JSON payload."
      : NO_PAYLOAD,
  );
}

export async function readPayload(
  kind: RecordKind,
  options: PayloadOptions,
  deps: PayloadDeps,
): Promise<Payload> {
  const base = await readBase(options, deps);
  const textKeys = applyAssignments(kind, base, options.set ?? []);
  if (isRecord(base.custom_field_data)) {
    throw new CliUsageError(
      "custom_field_data was removed in 3.0. Use top-level keys for workspace fields: `pawplacer pets form` and `pawplacer people form <type>` list them.",
    );
  }
  return { body: normalizePayload(kind, base), textKeys };
}
