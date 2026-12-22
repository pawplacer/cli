import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { apiHandler, run, useStubServer } from "./support";

const stub = useStubServer();
const readme = readFileSync("README.md", "utf8");

function blocks(language: string): { code: string; index: number }[] {
  return [...readme.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)]
    .filter((match) => match[1] === language)
    .map((match) => ({ code: match[2] ?? "", index: match.index ?? 0 }));
}

function words(line: string): string[] {
  const tokens: string[] = [];
  for (const [, ...parts] of line.matchAll(/((?:[^\s'"]|'[^']*'|"[^"]*")+)/g)) {
    tokens.push(
      (parts[0] ?? "").replace(
        /'([^']*)'|"([^"]*)"/g,
        (_, single, double) => single ?? double,
      ),
    );
  }
  return tokens;
}

const files = Object.fromEntries(
  blocks("json").flatMap(({ code, index }) => {
    const name = /\(`([\w-]+\.json)`\):?\s*$/.exec(
      readme.slice(0, index).trimEnd(),
    )?.[1];
    return name ? [[name, code]] : [];
  }),
);

const commands = blocks("bash")
  .flatMap(({ code }) => code.replace(/ \\\n\s*/g, " ").split("\n"))
  .map((line) => line.trim())
  .filter((line) => /^(cat \S+ \| )?pawplacer /.test(line))
  .filter((line) => !/^pawplacer (login|logout|guide)/.test(line))
  .filter((line) => !line.replace(/^cat \S+ \| /, "").includes("|"));

async function runLine(line: string) {
  const piped = /^cat (\S+) \| (.*)$/.exec(line);
  const command = (piped?.[2] ?? line).replace(/ > \S+$/, "");
  const [, ...args] = words(command);
  return run(stub.url, args, {
    files,
    stdin: piped ? files[piped[1] ?? ""] : undefined,
  });
}

async function helpExamples(): Promise<string[]> {
  const commands = [
    ["pets", "list"],
    ["pets", "create"],
    ["pets", "update"],
    ["people", "list"],
    ["people", "create"],
  ];
  const helps = await Promise.all(
    commands.map((command) => run(stub.url, [...command, "--help"])),
  );
  return helps.flatMap(({ stdout }) =>
    stdout
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("pawplacer ")),
  );
}

describe("README", () => {
  it("names the payload files its commands read", () => {
    expect(Object.keys(files).sort()).toEqual([
      "foster.json",
      "max.json",
      "surrender.json",
    ]);
  });

  it("lists the global options exactly as `pawplacer --help` prints them", async () => {
    const help = await run(stub.url, ["--help"]);
    const options = help.stdout
      .split("Options:\n")[1]
      ?.split("\n\nCommands:")[0]
      ?.replace(/^ {2}/gm, "");
    const block = blocks("").find(({ code }) =>
      code.startsWith("-V, --version"),
    );

    expect(block?.code.trimEnd()).toBe(options);
  });

  it.each(commands)("runs `%s` against the API", async (line) => {
    stub.handler = apiHandler;

    const result = await runLine(line);

    expect(result.stderr).not.toMatch(/error/i);
    expect(result.code).toBe(0);
  });

  it("shows the exact TypeScript that --export typescript prints", async () => {
    const [example] = blocks("ts");
    const command = blocks("bash")
      .filter(({ index }) => index < (example?.index ?? 0))
      .at(-1)
      ?.code.trim();

    const result = await run(
      "https://www.pawplacer.com",
      words(command ?? "").slice(1),
      { env: {} },
    );

    expect(command).toContain("--export typescript");
    expect(result.stdout).toBe(example?.code);
  });
});

describe("--help examples", () => {
  it("run against the API, apart from the ones that prompt", async () => {
    stub.handler = apiHandler;
    const examples = (await helpExamples()).filter(
      (line) =>
        !/^pawplacer (pets|people) (create|update)( --type \w+| \S+)?$/.test(
          line,
        ),
    );

    expect(examples.length).toBeGreaterThan(8);
    for (const line of examples) {
      const result = await runLine(line);
      expect({ line, code: result.code, stderr: result.stderr }).toEqual({
        line,
        code: 0,
        stderr: "",
      });
    }
  });
});
