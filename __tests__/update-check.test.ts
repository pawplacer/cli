import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import chalk from "chalk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startUpdateCheck, type UpdateCheckDeps } from "../src/update-check";
import { CLI_VERSION } from "../src/version";

chalk.level = 0;

let cacheDir: string;

beforeEach(() => {
  cacheDir = mkdtempSync(join(tmpdir(), "pawplacer-cli-update-"));
});

afterEach(() => rmSync(cacheDir, { recursive: true, force: true }));

function npmResponse(version: string) {
  return vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ version }), {
      headers: { "content-type": "application/json" },
    }),
  );
}

function deps(overrides: Partial<UpdateCheckDeps> = {}): UpdateCheckDeps {
  return {
    cacheDir,
    env: {},
    fetch: npmResponse("99.0.0"),
    now: () => 10_000,
    ...overrides,
  };
}

describe("update check", () => {
  it("returns a notice when npm has a newer CLI, and caches the version", async () => {
    const notice = await startUpdateCheck(deps());

    expect(notice).toContain(`pawplacer-cli ${CLI_VERSION} -> 99.0.0`);
    expect(notice).toContain("npm install -g pawplacer-cli@latest");
    expect(
      JSON.parse(readFileSync(join(cacheDir, "update-check.json"), "utf8")),
    ).toEqual({ checkedAt: 10_000, latestVersion: "99.0.0" });
  });

  it("stays quiet when the CLI is current", async () => {
    expect(
      await startUpdateCheck(deps({ fetch: npmResponse(CLI_VERSION) })),
    ).toBeUndefined();
  });

  it("uses the cached version for a day without calling npm", async () => {
    const fetchLatest = npmResponse("99.9.9");
    writeFileSync(
      join(cacheDir, "update-check.json"),
      JSON.stringify({ checkedAt: 9_000, latestVersion: "99.0.1" }),
    );

    const notice = await startUpdateCheck(deps({ fetch: fetchLatest }));

    expect(fetchLatest).not.toHaveBeenCalled();
    expect(notice).toContain(`${CLI_VERSION} -> 99.0.1`);
  });

  it.each([
    ["CI", { CI: "true" }],
    ["PAWPLACER_NO_UPDATE_CHECK", { PAWPLACER_NO_UPDATE_CHECK: "1" }],
  ])("skips the check under %s", async (_label, env) => {
    const options = deps({ env });

    expect(await startUpdateCheck(options)).toBeUndefined();
    expect(options.fetch).not.toHaveBeenCalled();
  });

  it("never fails the command when npm is unreachable", async () => {
    expect(
      await startUpdateCheck(
        deps({ fetch: vi.fn().mockRejectedValue(new Error("offline")) }),
      ),
    ).toBeUndefined();
  });
});
