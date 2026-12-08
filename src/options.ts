import {
  Argument,
  type Command,
  InvalidArgumentError,
  Option,
} from "commander";
import { PERSON_TYPES } from "pawplacer-sdk";

import { CliUsageError } from "./errors";
import { CODE_EXPORT_FORMATS, type CodeExportFormat } from "./exports";
import type { PayloadOptions } from "./payload";
import type { RecordKind } from "./records";
import { optionalString } from "./values";

const MAX_PAGE_SIZE = 100;
const SINCE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:$|T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$)/;

export interface PageOptions {
  all?: boolean;
  limit?: string;
  offset?: string;
  search?: string;
  since?: string;
}

export interface WriteOptions extends PayloadOptions {
  dryRun?: boolean;
  export?: CodeExportFormat;
  idempotencyKey?: string;
}

export function parseInteger(
  value: string | undefined,
  name: string,
  { max, min }: { max?: number; min: number },
): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  if (
    !Number.isInteger(parsed) ||
    parsed < min ||
    (max !== undefined && parsed > max)
  ) {
    const range = max === undefined ? `${min} or more` : `${min}-${max}`;
    throw new CliUsageError(`${name} must be a whole number, ${range}.`);
  }
  return parsed;
}

function isApiTimestamp(value: string): boolean {
  const match = SINCE_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1, 4).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    !Number.isNaN(Date.parse(value))
  );
}

function parseSince(value: string | undefined): string | undefined {
  const since = optionalString(value);
  if (since && !isApiTimestamp(since)) {
    throw new CliUsageError(
      "--since must be a date like 2026-11-01, or a time with a UTC offset like 2026-11-01T12:00:00Z or 2026-11-01T12:00:00-05:00.",
    );
  }
  return since;
}

export function pageParams(options: PageOptions) {
  const params = {
    limit: parseInteger(options.limit, "--limit", {
      min: 1,
      max: MAX_PAGE_SIZE,
    }),
    offset: parseInteger(options.offset, "--offset", { min: 0 }),
    search: optionalString(options.search),
    updatedSince: parseSince(options.since),
  };
  if (options.all && params.offset !== undefined) {
    throw new CliUsageError("--all can't be combined with --offset.");
  }
  return params;
}

export function nonBlank(message: string) {
  return (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) throw new InvalidArgumentError(message);
    return trimmed;
  };
}

export function parseFieldList(value: string): string[] {
  const fields = value
    .split(",")
    .map((field) => field.trim())
    .filter(Boolean);
  if (!fields.length) {
    throw new InvalidArgumentError(
      "Give keys separated by commas, like id,name,status.",
    );
  }
  return fields;
}

function choiceParser(values: readonly string[], name: string) {
  return (value: string) => {
    const match = values.find(
      (choice) => choice.toLowerCase() === value.trim().toLowerCase(),
    );
    if (!match) {
      throw new InvalidArgumentError(
        `${name} must be one of: ${values.join(", ")}.`,
      );
    }
    return match;
  };
}

export function collect(value: string, previous: string[] = []) {
  return [...previous, value];
}

export function petIdArgument(name: string) {
  return new Argument(name, "Pet UUID or your custom_id").argParser(
    nonBlank("Give a pet UUID or custom_id."),
  );
}

export function typeArgument(description = "Person type") {
  return new Argument("<type>", description)
    .choices(PERSON_TYPES)
    .argParser(choiceParser(PERSON_TYPES, "<type>"));
}

export function typeOption(description: string) {
  return new Option("--type <type>", description)
    .choices(PERSON_TYPES)
    .argParser(choiceParser(PERSON_TYPES, "--type"));
}

export function repeatableChoice(
  flags: string,
  description: string,
  values: readonly string[],
): Option {
  const parse = choiceParser(values, flags.split(" ")[0] ?? flags);
  return new Option(flags, `${description}; repeat it for any of several`)
    .choices(values)
    .argParser((value: string, previous: string[] = []) => [
      ...previous,
      parse(value),
    ]);
}

export function addListOptions(command: Command): Command {
  return command
    .option("--search <query>", "Only records matching this text")
    .option(
      "--since <date>",
      "Only records updated since a date (2026-11-01) or a time with a UTC offset (2026-11-01T12:00:00Z)",
    )
    .option("--limit <n>", `Records per page, 1-${MAX_PAGE_SIZE} (default: 20)`)
    .option("--offset <n>", "Records to skip")
    .option(
      "--all",
      "Fetch every page; with --output ndjson or csv, records print as they arrive",
    );
}

const SET_EXAMPLES: Record<RecordKind, string> = {
  pet: "name=Max for text, spayed:=true or tags:='[\"Urgent\"]' for JSON, breed=Poodle,Labrador for a list",
  person:
    "email=jane@example.com for text, capacity:=2 or tags:='[\"Weekend\"]' for JSON, skills=Photography,Transport for a list",
};

export function addWriteOptions(
  command: Command,
  kind: RecordKind,
  dryRun: string,
): Command {
  return command
    .option("--data <json>", "The JSON payload, inline")
    .option("--file <path>", "Read the JSON payload from a file; - for stdin")
    .option(
      "--set <key=value>",
      `Set one field by its key: ${SET_EXAMPLES[kind]}; repeat it, or add it to --data or --file (--file - for piped JSON)`,
      collect,
    )
    .option(
      "--idempotency-key <key>",
      "The key to rerun an unconfirmed save with; the CLI prints it when a save can't be confirmed",
    )
    .option("--dry-run", dryRun)
    .addOption(
      new Option(
        "--export <format>",
        "Print the request as cURL or TypeScript instead of sending it",
      ).choices(CODE_EXPORT_FORMATS),
    )
    .addHelpText(
      "after",
      "\nWith no payload flag, the CLI prompts in a terminal and reads JSON from stdin when piped.\nWith --set alone it never reads stdin; pass --file - to put --set on top of piped JSON.",
    );
}
