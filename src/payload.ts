import { CliUsageError } from "./errors";

export interface PayloadOptions {
  data?: string;
  file?: string;
  prompt?: boolean;
}

interface PayloadDeps {
  interactive: boolean;
  readFile: (path: string, encoding: BufferEncoding) => Promise<string>;
  readStdin: () => Promise<string>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseJsonObject(
  source: string,
  label: string,
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid JSON";
    throw new CliUsageError(`${label} must contain valid JSON: ${message}`);
  }

  if (!isRecord(parsed)) {
    throw new CliUsageError(`${label} must be a JSON object`);
  }
  return parsed;
}

async function readStdinObject(deps: PayloadDeps) {
  const source = await deps.readStdin();
  if (!source.trim()) {
    throw new CliUsageError(
      "No payload given. Pass --data '<json>', --file <path>, or --prompt.",
    );
  }
  return parseJsonObject(source, "stdin");
}

export function promptsForPayload(
  options: PayloadOptions,
  deps: Pick<PayloadDeps, "interactive">,
): boolean {
  const sources = [
    options.data !== undefined,
    options.file !== undefined,
    options.prompt === true,
  ].filter(Boolean).length;

  if (sources > 1) {
    throw new CliUsageError("Use only one of --data, --file, or --prompt.");
  }
  if (options.prompt && !deps.interactive) {
    throw new CliUsageError("--prompt needs an interactive terminal.");
  }
  return options.prompt === true || (sources === 0 && deps.interactive);
}

export async function readJsonPayload(
  options: PayloadOptions,
  deps: PayloadDeps,
): Promise<Record<string, unknown>> {
  if (options.data !== undefined) {
    return parseJsonObject(options.data, "--data");
  }
  if (options.file !== undefined && options.file !== "-") {
    return parseJsonObject(
      await deps.readFile(options.file, "utf8"),
      options.file,
    );
  }
  return readStdinObject(deps);
}

export async function readPayload(
  options: PayloadOptions,
  deps: PayloadDeps,
  prompt: () => Promise<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  return promptsForPayload(options, deps)
    ? prompt()
    : readJsonPayload(options, deps);
}
