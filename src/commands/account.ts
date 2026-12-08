import type { Command } from "commander";
import { DEFAULT_API_URL } from "pawplacer-sdk";

import { createClient, resolveApiUrl } from "../auth";
import type { GlobalOptions, ResolvedDeps } from "../context";
import {
  credentialsPath,
  maskedKey,
  removeCredentials,
  saveCredentials,
} from "../credentials";
import { doctor } from "../doctor";
import { CliUsageError } from "../errors";
import { action, writeWithoutClient } from "../run";
import { optionalString } from "../values";

async function enteredKey(deps: ResolvedDeps): Promise<string | undefined> {
  if (deps.interactive) {
    return deps.prompts.password({ message: "PawPlacer API key", mask: "*" });
  }
  return deps.stdinIsTTY ? undefined : deps.readStdin();
}

async function keyToSave(
  globals: GlobalOptions,
  deps: ResolvedDeps,
): Promise<string> {
  const apiKey =
    optionalString(globals.apiKey) ?? optionalString(await enteredKey(deps));
  if (!apiKey) {
    throw new CliUsageError(
      "No API key to save. Pass --api-key, pipe the key in, or run login in a terminal. Create a key in PawPlacer under Settings > SDK/API.",
    );
  }
  return apiKey;
}

export function registerAccountCommands(program: Command, deps: ResolvedDeps) {
  const path = credentialsPath(deps.env);
  program
    .command("login")
    .description("Check an API key and save it for later commands")
    .addHelpText(
      "after",
      `
The key comes from --api-key, from stdin when piped, or from a prompt in a
terminal. It's saved with its API URL in ${path}, readable only by you, and
never sent to a different API URL.

Examples:
  pawplacer login
  printf '%s' "$PAWPLACER_API_KEY" | pawplacer login`,
    )
    .action(async (_options: object, command: Command) => {
      const globals = command.optsWithGlobals<GlobalOptions>();
      const apiUrl = resolveApiUrl(globals, deps.env);
      const apiKey = await keyToSave(globals, deps);
      const page = await createClient(
        { apiKey, apiUrl },
        globals,
        deps,
      ).pets.list({ limit: 1 });
      await saveCredentials(
        path,
        apiUrl === DEFAULT_API_URL ? { apiKey } : { apiKey, apiUrl },
      );
      return writeWithoutClient(deps, command, {
        view: "login",
        value: {
          apiKey: maskedKey(apiKey),
          apiUrl,
          path,
          petsVisible: page.total,
          overriddenBy: optionalString(deps.env.PAWPLACER_API_KEY)
            ? "PAWPLACER_API_KEY"
            : undefined,
        },
      });
    });

  program
    .command("logout")
    .description("Delete the API key saved by login")
    .action(async (_options: object, command: Command) =>
      writeWithoutClient(deps, command, {
        view: "logout",
        value: {
          removed: await removeCredentials(path),
          path,
          stillSet: optionalString(deps.env.PAWPLACER_API_KEY)
            ? "PAWPLACER_API_KEY"
            : undefined,
        },
      }),
    );

  program
    .command("doctor")
    .description("Check your API key, connection, and sample-data state")
    .action(action(deps, doctor));
}
