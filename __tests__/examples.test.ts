import { spawn } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import {
  API_KEY,
  apiHandler,
  configHome,
  makePet,
  page,
  useStubServer,
} from "./support";

const stub = useStubServer();
const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;

async function runScript(directory: string, name: string) {
  const pawplacer = join(directory, "pawplacer");
  writeFileSync(
    pawplacer,
    `#!/bin/sh\nexec "${process.execPath}" --import "${tsx}" "${resolve("src/cli.ts")}" "$@"\n`,
  );
  chmodSync(pawplacer, 0o755);
  const child = spawn("bash", [resolve("examples", name)], {
    cwd: directory,
    env: {
      ...process.env,
      PATH: [directory, process.env.PATH].join(delimiter),
      PAWPLACER_API_KEY: API_KEY,
      PAWPLACER_API_URL: stub.url,
      XDG_CONFIG_HOME: directory,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exit = new Promise((done) => child.on("close", done));
  const [stderr, code] = await Promise.all([text(child.stderr), exit]);
  return { code, stderr };
}

const saved = () =>
  stub.requests
    .filter(({ method }) => method !== "GET")
    .map(({ method, path, body }) => [method, path, body]);

describe("examples", { timeout: 30_000 }, () => {
  it("export-adoptable.sh saves every page of public pets", async () => {
    stub.handler = (request) =>
      request.path === "/api/pets"
        ? {
            body: request.query.has("cursor")
              ? page([makePet({ name: "Bella" })])
              : page([makePet()], { hasMore: true, nextCursor: "next" }),
            headers: { "x-pawplacer-public-only": "true" },
          }
        : apiHandler(request);
    const directory = configHome();

    const result = await runScript(directory, "export-adoptable.sh");

    expect(result).toEqual({ code: 0, stderr: "" });
    const csv = readFileSync(join(directory, "adoptable.csv"), "utf8");
    expect(csv).toMatch(/^id,.*\n.*,Max,.*\n.*,Bella,.*\n$/);
  });

  it("add-litter.sh creates one kitten for each name", async () => {
    stub.handler = apiHandler;

    const result = await runScript(configHome(), "add-litter.sh");

    expect(result).toEqual({ code: 0, stderr: "" });
    const kitten = {
      species: "cat",
      sex: "unknown",
      age_category: "baby",
      status: "intake",
    };
    expect(saved()).toEqual([
      ["POST", "/api/pets", { name: "Mochi", ...kitten }],
      ["POST", "/api/pets", { name: "Miso", ...kitten }],
      ["POST", "/api/pets", { name: "Maple", ...kitten }],
    ]);
  });

  it("record-adoption.sh sends the adopter with the status", async () => {
    stub.handler = (request) =>
      request.method === "PATCH"
        ? { body: makePet({ status: "adopted", adopted_by: "Kai Lee" }) }
        : apiHandler(request);

    const result = await runScript(configHome(), "record-adoption.sh");

    expect(result).toEqual({ code: 0, stderr: "" });
    expect(saved()).toEqual([
      [
        "PATCH",
        "/api/pets/DOG-42",
        {
          status: "adopted",
          adopter: { name: "Kai Lee", email: "kai@example.org" },
        },
      ],
    ]);
  });
});
