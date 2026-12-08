import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import chalk from "chalk";

import { isRecord, isTruthyEnv, optionalString } from "./values";
import { CLI_VERSION } from "./version";

export interface UpdateCheckDeps {
  cacheDir?: string;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  now?: () => number;
}

interface UpdateCache {
  checkedAt: number;
  latestVersion: string;
}

const LATEST_URL = "https://registry.npmjs.org/pawplacer-cli/latest";
const UPDATE_COMMAND = "npm install -g pawplacer-cli@latest";
const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 1000;

function versionParts(version: string): number[] | undefined {
  return /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/
    .exec(version)
    ?.slice(1)
    .map(Number);
}

function isNewer(latest: string, current: string): boolean {
  const next = versionParts(latest);
  const installed = versionParts(current);
  if (!next || !installed) return false;
  const index = next.findIndex((part, at) => part !== installed[at]);
  return index !== -1 && next[index] > installed[index];
}

async function readCache(path: string): Promise<UpdateCache | undefined> {
  const cache = await readFile(path, "utf8")
    .then((text): unknown => JSON.parse(text))
    .catch(() => undefined);
  return isRecord(cache) &&
    typeof cache.checkedAt === "number" &&
    typeof cache.latestVersion === "string"
    ? { checkedAt: cache.checkedAt, latestVersion: cache.latestVersion }
    : undefined;
}

async function fetchLatest(
  fetchFrom: typeof fetch,
): Promise<string | undefined> {
  const response = await fetchFrom(LATEST_URL, {
    headers: { accept: "application/vnd.npm.install-v1+json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) return undefined;
  const body: unknown = await response.json();
  return isRecord(body) && typeof body.version === "string"
    ? body.version
    : undefined;
}

async function latestVersion(
  cacheDir: string,
  fetchFrom: typeof fetch,
  now: () => number,
): Promise<string | undefined> {
  const path = join(cacheDir, "update-check.json");
  const cached = await readCache(path);
  if (cached && now() - cached.checkedAt < CHECK_EVERY_MS) {
    return cached.latestVersion;
  }
  const latest = await fetchLatest(fetchFrom).catch(() => undefined);
  if (!latest) return cached?.latestVersion;
  const cache: UpdateCache = { checkedAt: now(), latestVersion: latest };
  await mkdir(cacheDir, { recursive: true })
    .then(() => writeFile(path, `${JSON.stringify(cache)}\n`))
    .catch(() => undefined);
  return latest;
}

function updateNotice(latest: string): string {
  const rows = [
    ["Update available", chalk.bold("Update available")],
    [
      `pawplacer-cli ${CLI_VERSION} -> ${latest}`,
      chalk.gray(`pawplacer-cli ${CLI_VERSION} -> ${latest}`),
    ],
    [`Run ${UPDATE_COMMAND}`, `Run ${chalk.cyan(UPDATE_COMMAND)}`],
  ];
  const width = Math.max(...rows.map(([text]) => text.length));
  const border = "─".repeat(width + 2);
  return [
    chalk.yellow(`┌${border}┐`),
    ...rows.map(
      ([text, styled]) =>
        `${chalk.yellow("│")} ${styled}${" ".repeat(width - text.length)} ${chalk.yellow("│")}`,
    ),
    chalk.yellow(`└${border}┘`),
  ].join("\n");
}

export async function startUpdateCheck({
  env = process.env,
  cacheDir = join(
    optionalString(env.XDG_CACHE_HOME) ?? join(homedir(), ".cache"),
    "pawplacer-cli",
  ),
  fetch: fetchFrom = globalThis.fetch,
  now = Date.now,
}: UpdateCheckDeps = {}): Promise<string | undefined> {
  if (isTruthyEnv(env.PAWPLACER_NO_UPDATE_CHECK) || isTruthyEnv(env.CI)) {
    return undefined;
  }
  const latest = await latestVersion(cacheDir, fetchFrom, now);
  return latest && isNewer(latest, CLI_VERSION)
    ? updateNotice(latest)
    : undefined;
}
