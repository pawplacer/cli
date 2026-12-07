import chalk from "chalk";
import { CommanderError } from "commander";
import {
  PawPlacerApiError,
  PawPlacerResponseValidationError,
  PawPlacerStaleUpdateError,
} from "pawplacer-sdk";

import { isRecord } from "./values";

const EXIT_CODES = {
  ok: 0,
  error: 1,
  usage: 2,
  cancelled: 130,
} as const;

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

export class CancelledError extends Error {
  constructor() {
    super("Cancelled.");
    this.name = "CancelledError";
  }
}

export const API_KEY_SETUP =
  "Set PAWPLACER_API_KEY or pass --api-key. Create a key in PawPlacer under Settings > SDK/API.";

const API_ERROR_HINTS: Record<string, string> = {
  api_key_required: API_KEY_SETUP,
  invalid_api_key:
    "Check that you copied the whole key and that it hasn't been revoked in Settings > SDK/API.",
  insufficient_scope:
    "This key is read-only. Create a Write + read key in Settings > SDK/API for create and update commands.",
  rate_limited:
    "Wait for the rate-limit window to reset; run `pawplacer doctor` to see the current allowance.",
};

function isPromptCancel(error: unknown): boolean {
  return (
    error instanceof CancelledError ||
    (error instanceof Error && error.name === "ExitPromptError")
  );
}

export function isNetworkError(error: unknown): error is Error {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" ||
      error.name === "NetworkError" ||
      (error instanceof TypeError && error.message === "fetch failed"))
  );
}

export function exitCodeFor(error: unknown): number {
  if (isPromptCancel(error)) {
    return EXIT_CODES.cancelled;
  }
  if (error instanceof CommanderError) {
    return error.exitCode === 0 ? EXIT_CODES.ok : EXIT_CODES.usage;
  }
  if (error instanceof CliUsageError) {
    return EXIT_CODES.usage;
  }
  return EXIT_CODES.error;
}

function detailText(detail: unknown): string {
  if (typeof detail === "string") return detail;
  const text = isRecord(detail) ? (detail.error ?? detail.message) : undefined;
  return typeof text === "string" ? text : JSON.stringify(detail);
}

function formatDetails(details: unknown, message: string): string[] {
  const entries: [string | undefined, unknown][] = Array.isArray(details)
    ? details.map((detail) => [
        isRecord(detail) && typeof detail.field === "string"
          ? detail.field
          : undefined,
        detail,
      ])
    : isRecord(details)
      ? Object.entries(details)
      : details === undefined || details === null
        ? []
        : [[undefined, details]];
  return entries.flatMap(([field, detail]) => {
    const text = detailText(detail);
    if (message.includes(text)) return [];
    return [`  - ${field ? `${field}: ` : ""}${text}`];
  });
}

function formatStaleUpdate(error: PawPlacerStaleUpdateError): string[] {
  return [
    ...(error.currentUpdatedAt
      ? [`The pet's updated_at is now ${error.currentUpdatedAt}.`]
      : []),
    chalk.gray(
      "Hint: Nothing was saved. Run `pawplacer pets get <id-or-custom-id>` to see the current pet, then retry with --expected-updated-at set to its updated_at.",
    ),
  ];
}

function formatApiError(error: PawPlacerApiError): string {
  const hint =
    typeof error.apiError.hint === "string"
      ? error.apiError.hint
      : API_ERROR_HINTS[error.code];
  const lines = [
    `${chalk.red(`API error ${error.status}`)} ${chalk.yellow(`[${error.code}]`)} ${error.message}`,
    ...formatDetails(
      error.apiError.details ?? error.apiError.errors,
      error.message,
    ),
  ];
  if (error instanceof PawPlacerStaleUpdateError) {
    lines.push(...formatStaleUpdate(error));
  } else if (hint) {
    lines.push(chalk.gray(`Hint: ${hint}`));
  }
  if (error.retryAfterMs !== undefined) {
    lines.push(`Retry after ${Math.ceil(error.retryAfterMs / 1000)} seconds.`);
  }
  if (error.requestId && error.requestId !== "unknown") {
    lines.push(chalk.gray(`Request ID: ${error.requestId}`));
  }
  return lines.join("\n");
}

export function formatError(
  error: unknown,
  options: { apiUrl?: string; debug?: boolean } = {},
): string | undefined {
  if (isPromptCancel(error)) {
    return chalk.gray("Cancelled.");
  }
  if (error instanceof CommanderError) {
    return undefined;
  }

  let message: string;
  if (error instanceof PawPlacerApiError) {
    message = formatApiError(error);
  } else if (error instanceof PawPlacerResponseValidationError) {
    message = `${chalk.red("Unexpected API response")}: ${error.message}`;
  } else if (isNetworkError(error)) {
    const target = options.apiUrl ?? "the PawPlacer API";
    const hint =
      error.name === "TimeoutError"
        ? "Hint: raise --timeout <ms>, check your connection, or check --api-url / PAWPLACER_API_URL if you set one."
        : "Hint: check your connection, or --api-url / PAWPLACER_API_URL if you set one.";
    message = `${chalk.red(`Could not reach ${target}`)}: ${error.message}\n${chalk.gray(hint)}`;
  } else if (error instanceof Error) {
    message = chalk.red(error.message);
  } else {
    message = chalk.red(String(error));
  }

  if (options.debug && error instanceof Error && error.stack) {
    message += `\n${chalk.gray(error.stack)}`;
  }
  return message;
}
