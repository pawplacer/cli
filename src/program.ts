import { readFile } from "node:fs/promises";
import process from "node:process";

import chalk from "chalk";
import { Command, CommanderError, Help, Option } from "commander";
import { DEFAULT_API_URL } from "pawplacer-sdk";

import { apiUrlSetting } from "./auth";
import { registerAccountCommands } from "./commands/account";
import { registerAdoptionFeesCommand } from "./commands/adoption-fees";
import { registerContractCommand } from "./commands/contract";
import { registerGuideCommand } from "./commands/guide";
import { registerPeopleCommands } from "./commands/people";
import { registerPetCommands } from "./commands/pets";
import type { GlobalOptions, ProgramDeps, ResolvedDeps } from "./context";
import { CliUsageError, errorJson, exitCodeFor, formatError } from "./errors";
import { assertNoRemovedUsage } from "./migration";
import { parseFieldList, parseInteger } from "./options";
import { OUTPUT_FORMATS } from "./output";
import { defaultPrompts } from "./prompts/adapter";
import { jsonErrors } from "./run";
import { isTruthyEnv } from "./values";
import { CLI_VERSION } from "./version";

async function defaultReadStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

const baseHelp = new Help();
const HELP_AFTER_ERROR = "(run with --help for usage)";

function createProgram(deps: ResolvedDeps): Command {
  const program = new Command();
  program
    .name("pawplacer")
    .description("Work with your PawPlacer pets, people, fees, and contracts.")
    .version(CLI_VERSION, "-V, --version", "Show the version")
    .helpOption("-h, --help", "Show help")
    .exitOverride()
    .configureOutput({
      writeOut: (text) => deps.stdout.write(text),
      writeErr: (text) => {
        if (!jsonErrors(deps) || !text.startsWith(HELP_AFTER_ERROR)) {
          deps.stderr.write(text);
        }
      },
      outputError: (text, write) => {
        if (!jsonErrors(deps)) {
          write(chalk.red(text));
          return;
        }
        const message = text.trim().replace(/^error: /, "");
        deps.stderr.write(
          `${JSON.stringify({ error: { code: "usage_error", message, retryable: false } })}\n`,
        );
      },
    })
    .configureHelp({
      optionDescription: (option) => {
        const description = baseHelp.optionDescription(option);
        return option.mandatory ? `${description} (required)` : description;
      },
    })
    .showHelpAfterError(HELP_AFTER_ERROR)
    .option(
      "--api-key <key>",
      "API key (default: PAWPLACER_API_KEY, then the key saved by login)",
    )
    .option(
      "--api-url <url>",
      `API URL (default: PAWPLACER_API_URL, then the URL saved by login, then ${DEFAULT_API_URL})`,
    )
    .option(
      "--timeout <ms>",
      "Time each API call may take in milliseconds, retries included",
      (value) => parseInteger(value, "--timeout", { min: 1 }),
    )
    .addOption(
      new Option(
        "-o, --output <format>",
        "Table in a terminal, json when piped; ndjson and csv print one record per line",
      ).choices(OUTPUT_FORMATS),
    )
    .option(
      "--fields <keys>",
      "Only these fields, by key, comma-separated, like id,name,status",
      parseFieldList,
    )
    .option("--quiet", "Hide notices such as the sample-data reminder")
    .option("--debug", "Log each request and show stack traces");

  registerPetCommands(program, deps);
  registerPeopleCommands(program, deps);
  registerAdoptionFeesCommand(program, deps);
  registerContractCommand(program, deps);
  registerAccountCommands(program, deps);
  registerGuideCommand(program, deps);
  for (const group of program.commands) {
    if (group.commands.length) {
      group.helpCommand("help [command]", "Show help for a command");
    }
  }

  program.action(() => {
    if (jsonErrors(deps)) {
      throw new CliUsageError(
        "Give a command, like `pawplacer pets list`. `pawplacer --help` lists them.",
      );
    }
    program.help({ error: true });
  });

  program
    .command("help")
    .description("Show help for a command")
    .argument("[command...]", "The command to show help for")
    .action((names: string[]) => {
      let target = program;
      for (const name of names) {
        const next = target.commands.find((command) => command.name() === name);
        if (!next) return target.error(`error: unknown command '${name}'`);
        target = next;
      }
      target.help();
    });

  return program;
}

function reportError(
  error: unknown,
  program: Command,
  deps: ResolvedDeps,
): void {
  const globals = program.opts<GlobalOptions>();
  if (error instanceof CommanderError) return;
  if (jsonErrors(deps)) {
    deps.stderr.write(`${JSON.stringify({ error: errorJson(error) })}\n`);
    return;
  }
  const message = formatError(error, {
    apiUrl: apiUrlSetting(globals, deps.env),
    debug: globals.debug === true,
  });
  if (message) {
    deps.stderr.write(`${message}\n`);
  }
}

export async function runCli(
  argv: string[],
  deps: ProgramDeps = {},
): Promise<number> {
  const env = deps.env ?? process.env;
  const stdinIsTTY = deps.stdinIsTTY ?? process.stdin.isTTY === true;
  const stderrIsTTY = deps.stderrIsTTY ?? process.stderr.isTTY === true;
  const resolved: ResolvedDeps = {
    env,
    interactive:
      deps.interactive ?? (stdinIsTTY && stderrIsTTY && !isTruthyEnv(env.CI)),
    prompts: deps.prompts ?? defaultPrompts(),
    readFile: deps.readFile ?? readFile,
    readStdin: deps.readStdin ?? defaultReadStdin,
    stderr: deps.stderr ?? process.stderr,
    stderrIsTTY,
    stdinIsTTY,
    stdout: deps.stdout ?? process.stdout,
    stdoutIsTTY: deps.stdoutIsTTY ?? process.stdout.isTTY === true,
  };
  const program = createProgram(resolved);
  const { updateCheck } = deps;
  let notice: Promise<string | undefined> | undefined;
  if (updateCheck && stderrIsTTY) {
    program.hook("preSubcommand", () => {
      if (!program.opts<GlobalOptions>().quiet) {
        notice = updateCheck().catch(() => undefined);
      }
    });
  }
  try {
    assertNoRemovedUsage(argv.slice(2));
    await program.parseAsync(argv);
    return 0;
  } catch (error) {
    reportError(error, program, resolved);
    return exitCodeFor(error);
  } finally {
    const text = await notice;
    if (text) {
      resolved.stderr.write(`${text}\n`);
    }
  }
}
