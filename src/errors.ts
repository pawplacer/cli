import chalk from "chalk";
import { CommanderError } from "commander";
import {
  PawPlacerApiError,
  PawPlacerConnectionError,
  PawPlacerError,
  PawPlacerInputError,
  PawPlacerResponseValidationError,
  PawPlacerStaleUpdateError,
} from "pawplacer-sdk";

import { shellQuote } from "./values";

export class CliUsageError extends Error {
  name = "CliUsageError";
}

export class CancelledError extends Error {
  name = "CancelledError";

  constructor() {
    super("Cancelled.");
  }
}

export class FormUnavailableError extends Error {
  name = "FormUnavailableError";

  constructor(
    readonly reason: unknown,
    needs: string,
  ) {
    super(`Couldn't load the form that ${needs} need, so nothing was printed.`);
  }
}

export const API_KEY_SETUP =
  "Run `pawplacer login`, set PAWPLACER_API_KEY, or pass --api-key. Create a key in PawPlacer under Settings > SDK/API.";

const API_ERROR_HINTS: Record<string, string> = {
  api_key_required: API_KEY_SETUP,
  invalid_api_key:
    "Check that you copied the whole key and that it hasn't been revoked in Settings > SDK/API. `pawplacer doctor` shows which key the CLI used.",
  insufficient_scope:
    "This key is Read only. Create a Write + read key in Settings > SDK/API for create and update commands.",
  rate_limited: "Wait for the rate-limit window to reset, then rerun.",
  pet_not_found:
    "Check the pet's UUID or custom_id, or find it with `pawplacer pets list --search <name>`.",
};

const STALE_UPDATE_HINT =
  "Nothing was saved. Run `pawplacer pets get <id-or-custom-id>` to see the current pet, then retry with --expected-updated-at set to its updated_at.";

function isPromptCancel(error: unknown): boolean {
  return (
    error instanceof CancelledError ||
    (error instanceof Error && error.name === "ExitPromptError")
  );
}

export function isUncertainSave(error: unknown): error is PawPlacerError {
  return (
    error instanceof PawPlacerConnectionError ||
    error instanceof PawPlacerResponseValidationError ||
    (error instanceof PawPlacerApiError && error.status >= 500)
  );
}

function unconfirmedKey(error: unknown): string | undefined {
  return isUncertainSave(error) ? error.idempotencyKey : undefined;
}

function rerunHint(idempotencyKey: string): string {
  const key = /^[\w.:@%+=,/-]+$/.test(idempotencyKey)
    ? idempotencyKey
    : shellQuote(idempotencyKey);
  return `The API may have saved it. To retry without saving twice, rerun with --idempotency-key ${key}.`;
}

function hintFor(error: PawPlacerError): string | undefined {
  if (error instanceof PawPlacerStaleUpdateError) return STALE_UPDATE_HINT;
  const key = unconfirmedKey(error);
  if (key) return rerunHint(key);
  if (error instanceof PawPlacerApiError) {
    if (
      error.code === "pet_adoption_flow_required" &&
      !error.details.some((detail) => detail.field.includes(".create."))
    )
      return "Use --set adopter.id=UUID or --set adopter.name='Kai Lee' --set adopter.email=kai@example.org. Find IDs with pawplacer people list --type adopter --search Kai.";
    return error.hint ?? API_ERROR_HINTS[error.code];
  }
  return undefined;
}

export function exitCodeFor(error: unknown): number {
  if (isPromptCancel(error)) return 130;
  if (error instanceof CommanderError) return error.exitCode === 0 ? 0 : 2;
  if (error instanceof CliUsageError || error instanceof PawPlacerInputError) {
    return 2;
  }
  return 1;
}

function formatApiError(error: PawPlacerApiError): string[] {
  const lines = [
    `${chalk.red(`API error ${error.status}`)} ${chalk.yellow(`[${error.code}]`)} ${error.message}`,
    ...error.details
      .filter((detail) => !error.message.includes(detail.error))
      .map((detail) => `  - ${detail.field}: ${detail.error}`),
  ];
  if (error instanceof PawPlacerStaleUpdateError && error.currentUpdatedAt) {
    lines.push(`The pet's updated_at is now ${error.currentUpdatedAt}.`);
  }
  if (error.docs) lines.push(chalk.gray(`Docs: ${error.docs}`));
  if (error.retryAfterMs !== undefined) {
    lines.push(`Retry after ${Math.ceil(error.retryAfterMs / 1000)} seconds.`);
  }
  return lines;
}

function formatConnectionError(
  error: PawPlacerConnectionError,
  apiUrl = "the PawPlacer API",
): string[] {
  const cause =
    error.cause instanceof Error ? error.cause.message : error.message;
  const hint =
    error.code === "timeout"
      ? "Raise --timeout, or check your connection and any --api-url or PAWPLACER_API_URL you set."
      : "Check your connection and any --api-url or PAWPLACER_API_URL you set.";
  return [
    `${chalk.red(`Couldn't reach ${apiUrl}`)}: ${cause}`,
    chalk.gray(`Hint: ${hint}`),
  ];
}

function describe(error: unknown, apiUrl?: string): string[] {
  if (error instanceof PawPlacerApiError) return formatApiError(error);
  if (error instanceof PawPlacerResponseValidationError) {
    return [`${chalk.red("Unexpected API response")}: ${error.message}`];
  }
  if (error instanceof PawPlacerConnectionError) {
    return formatConnectionError(error, apiUrl);
  }
  return [chalk.red(error instanceof Error ? error.message : String(error))];
}

export function formatError(
  error: unknown,
  options: { apiUrl?: string; debug?: boolean } = {},
): string | undefined {
  if (error instanceof CommanderError) return undefined;
  if (isPromptCancel(error)) return chalk.gray("Cancelled.");
  if (error instanceof FormUnavailableError) {
    return `${chalk.red(error.message)}\n${formatError(error.reason, options)}`;
  }
  const lines = describe(error, options.apiUrl);
  const hint = error instanceof PawPlacerError ? hintFor(error) : undefined;
  if (hint) lines.push(chalk.gray(`Hint: ${hint}`));
  if (error instanceof PawPlacerError && error.requestId) {
    lines.push(chalk.gray(`Request ID: ${error.requestId}`));
  }
  if (options.debug && error instanceof Error && error.stack) {
    lines.push(chalk.gray(error.stack));
  }
  return lines.join("\n");
}

export function errorJson(error: unknown): Record<string, unknown> {
  if (error instanceof FormUnavailableError) {
    const reason = errorJson(error.reason);
    return { ...reason, message: `${error.message} ${reason.message}` };
  }
  if (isPromptCancel(error)) {
    return { code: "cancelled", message: "Cancelled.", retryable: false };
  }
  if (error instanceof CliUsageError) {
    return { code: "usage_error", message: error.message, retryable: false };
  }
  if (!(error instanceof PawPlacerError)) {
    return {
      code: "error",
      message: error instanceof Error ? error.message : String(error),
      retryable: false,
    };
  }
  const api = error instanceof PawPlacerApiError ? error : undefined;
  const fields = {
    code: error.code,
    message: error.message,
    status: api?.status,
    requestId: error.requestId,
    retryable: error.retryable,
    retryAfterMs: api?.retryAfterMs,
    details: api?.details.length ? api.details : undefined,
    hint: hintFor(error),
    currentUpdatedAt:
      error instanceof PawPlacerStaleUpdateError
        ? error.currentUpdatedAt
        : undefined,
    docs: api?.docs,
    idempotencyKey: unconfirmedKey(error),
  };
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value != null),
  );
}
