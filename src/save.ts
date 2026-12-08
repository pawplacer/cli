import { isUncertainSave } from "./errors";
import type { PromptAdapter } from "./prompts/adapter";

interface SaveOptions {
  idempotencyKey?: string;
  offerRetry?: PromptAdapter;
}

export async function saveWithRetry<T>(
  write: (idempotencyKey: string | undefined) => Promise<T>,
  { idempotencyKey, offerRetry }: SaveOptions,
): Promise<T> {
  let key = idempotencyKey;
  while (true) {
    try {
      return await write(key);
    } catch (error) {
      if (
        !offerRetry ||
        !isUncertainSave(error) ||
        !(await offerRetry.confirm({
          message: "Couldn't confirm the save. Retry the same save?",
          default: false,
        }))
      ) {
        throw error;
      }
      key = error.idempotencyKey;
    }
  }
}
