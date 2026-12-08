import { format } from "node:util";

import chalk from "chalk";
import { DEFAULT_API_URL, PawPlacerClient } from "pawplacer-sdk";

import type { ApiKeySource, GlobalOptions, ResolvedDeps } from "./context";
import {
  credentialsPath,
  readableByOthers,
  readCredentials,
} from "./credentials";
import { API_KEY_SETUP, CliUsageError } from "./errors";
import { optionalString } from "./values";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

interface Credentials {
  apiKey: string;
  apiKeySource: ApiKeySource;
  apiUrl: string;
}

export function apiUrlSetting(
  globals: GlobalOptions,
  env: NodeJS.ProcessEnv,
): string | undefined {
  return (
    optionalString(globals.apiUrl) ?? optionalString(env.PAWPLACER_API_URL)
  );
}

function checkApiUrl(apiUrl: string, source: string): string {
  const url = URL.canParse(apiUrl) ? new URL(apiUrl) : undefined;
  if (url?.protocol === "https:") return apiUrl;
  if (url?.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname)) {
    return apiUrl;
  }
  throw new CliUsageError(
    url?.protocol === "http:"
      ? `${source} must use https:// (http:// is only for localhost, 127.0.0.1, or [::1]).`
      : `${source} must be a full URL, like ${DEFAULT_API_URL}.`,
  );
}

export function resolveApiUrl(
  globals: GlobalOptions,
  env: NodeJS.ProcessEnv,
): string {
  const apiUrl = apiUrlSetting(globals, env);
  if (!apiUrl) return DEFAULT_API_URL;
  return checkApiUrl(
    apiUrl,
    optionalString(globals.apiUrl) ? "--api-url" : "PAWPLACER_API_URL",
  );
}

export async function offlineApiUrl(
  globals: GlobalOptions,
  deps: ResolvedDeps,
): Promise<string> {
  if (apiUrlSetting(globals, deps.env)) return resolveApiUrl(globals, deps.env);
  if (
    optionalString(globals.apiKey) ??
    optionalString(deps.env.PAWPLACER_API_KEY)
  ) {
    return DEFAULT_API_URL;
  }
  const saved = await readCredentials(credentialsPath(deps.env));
  return saved?.apiUrl ?? DEFAULT_API_URL;
}

function sameUrl(left: string, right: string): boolean {
  return left.replace(/\/+$/, "") === right.replace(/\/+$/, "");
}

async function savedCredentials(
  globals: GlobalOptions,
  deps: ResolvedDeps,
): Promise<Credentials | { configured: string; savedUrl: string } | undefined> {
  const path = credentialsPath(deps.env);
  const saved = await readCredentials(path);
  if (!saved) return undefined;
  const savedUrl = saved.apiUrl ?? DEFAULT_API_URL;
  const configured = apiUrlSetting(globals, deps.env)
    ? resolveApiUrl(globals, deps.env)
    : undefined;
  if (configured && !sameUrl(configured, savedUrl)) {
    return { configured, savedUrl };
  }
  if (!globals.quiet && (await readableByOthers(path))) {
    deps.stderr.write(
      `${chalk.yellow(`Warning: ${path} can be read by other users. Run \`chmod 600 ${path}\`, or \`pawplacer login\` again to rewrite it.`)}\n`,
    );
  }
  return {
    apiKey: saved.apiKey,
    apiKeySource: "pawplacer login",
    apiUrl: checkApiUrl(savedUrl, path),
  };
}

export async function resolveCredentials(
  globals: GlobalOptions,
  deps: ResolvedDeps,
): Promise<Credentials> {
  const flagKey = optionalString(globals.apiKey);
  const envKey = optionalString(deps.env.PAWPLACER_API_KEY);
  if (flagKey || envKey) {
    return {
      apiKey: (flagKey ?? envKey) as string,
      apiKeySource: flagKey ? "--api-key" : "PAWPLACER_API_KEY",
      apiUrl: resolveApiUrl(globals, deps.env),
    };
  }
  const saved = await savedCredentials(globals, deps);
  if (saved && "apiKey" in saved) return saved;
  if (deps.interactive) {
    const prompted = optionalString(
      await deps.prompts.password({ message: "PawPlacer API key", mask: "*" }),
    );
    if (prompted) {
      if (!globals.quiet) {
        deps.stderr.write(
          chalk.gray(
            "Hint: Run `pawplacer login` to save your key so you aren't asked again.\n",
          ),
        );
      }
      return {
        apiKey: prompted,
        apiKeySource: "prompt",
        apiUrl: resolveApiUrl(globals, deps.env),
      };
    }
  }
  if (saved) {
    throw new CliUsageError(
      `No API key for ${saved.configured}. The key saved by \`pawplacer login\` is for ${saved.savedUrl}, so it isn't sent anywhere else. Run \`pawplacer login --api-url ${saved.configured}\`, set PAWPLACER_API_KEY, or pass --api-key.`,
    );
  }
  throw new CliUsageError(`No API key. ${API_KEY_SETUP}`);
}

export function createClient(
  { apiKey, apiUrl }: Pick<Credentials, "apiKey" | "apiUrl">,
  globals: GlobalOptions,
  deps: ResolvedDeps,
): PawPlacerClient {
  return new PawPlacerClient({
    apiKey,
    apiUrl,
    timeout: globals.timeout,
    debug: globals.debug
      ? (...args: unknown[]) =>
          deps.stderr.write(`${chalk.gray(format(...args))}\n`)
      : false,
  });
}
