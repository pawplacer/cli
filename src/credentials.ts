import { randomUUID } from "node:crypto";
import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { isRecord, optionalString } from "./values";

interface SavedCredentials {
  apiKey: string;
  apiUrl?: string;
}

export function credentialsPath(env: NodeJS.ProcessEnv): string {
  const configHome =
    optionalString(env.XDG_CONFIG_HOME) ?? join(homedir(), ".config");
  return join(configHome, "pawplacer", "credentials.json");
}

export async function readCredentials(
  path: string,
): Promise<SavedCredentials | undefined> {
  const contents = await readFile(path, "utf8").catch(() => undefined);
  if (contents === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(contents);
    if (!isRecord(value)) return undefined;
    const apiKey =
      typeof value.apiKey === "string"
        ? optionalString(value.apiKey)
        : undefined;
    if (!apiKey) return undefined;
    const apiUrl =
      typeof value.apiUrl === "string"
        ? optionalString(value.apiUrl)
        : undefined;
    return apiUrl ? { apiKey, apiUrl } : { apiKey };
  } catch {
    return undefined;
  }
}

export async function readableByOthers(path: string): Promise<boolean> {
  if (process.platform === "win32") return false;
  const info = await stat(path).catch(() => undefined);
  return info !== undefined && (info.mode & 0o077) !== 0;
}

export async function saveCredentials(
  path: string,
  credentials: SavedCredentials,
): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  const temporary = join(dir, `.credentials-${randomUUID()}.json`);
  try {
    await writeFile(temporary, `${JSON.stringify(credentials, null, 2)}\n`, {
      flag: "wx",
      mode: 0o600,
    });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function removeCredentials(path: string): Promise<boolean> {
  const existed =
    (await readFile(path, "utf8").catch(() => undefined)) !== undefined;
  await rm(path, { force: true });
  return existed;
}

export function maskedKey(apiKey: string): string {
  const [identifier] = apiKey.split(".");
  return identifier && identifier !== apiKey ? `${identifier}.***` : "***";
}
