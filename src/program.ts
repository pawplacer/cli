import { readFile } from "node:fs/promises";
import process from "node:process";
import { format } from "node:util";

import chalk from "chalk";
import {
  Argument,
  Command,
  Help,
  InvalidArgumentError,
  Option,
} from "commander";
import {
  DEFAULT_API_URL,
  type FormField,
  PawPlacerClient,
  PERSON_STATUSES,
  PERSON_TYPES,
  PET_SPECIES,
  type PersonStatus,
  type PersonType,
  type PetSpecies,
  type WriteOptions,
} from "pawplacer-sdk";

import packageJson from "../package.json";
import type {
  ActionContext,
  GlobalOptions,
  ProgramDeps,
  ResolvedDeps,
} from "./context";
import { doctor } from "./doctor";
import {
  API_KEY_SETUP,
  CliUsageError,
  exitCodeFor,
  formatError,
} from "./errors";
import { runGuide } from "./guide";
import { assertNoRemovedUsage } from "./migration";
import { type OutputMode, type Rendered, writeResult } from "./output";
import {
  type PayloadOptions,
  promptsForPayload,
  readJsonPayload,
  readPayload,
} from "./payload";
import {
  demoPet,
  draftPet,
  PET_EXPORT_FORMATS,
  type PetExportFormat,
  petExport,
  petReceipt,
  previewPet,
  savePet,
} from "./pet-create";
import { defaultPrompts } from "./prompts/adapter";
import { promptForPersonCreate } from "./prompts/person";
import { promptForPetUpdate } from "./prompts/pet";
import { optionalString } from "./values";

const MAX_PAGE_SIZE = 100;
const SAMPLE_DATA_NOTICE =
  "Note: this workspace still has sample data, so results include sample records. Keep or clear it in Settings > Danger Zone before syncing anything live.";
const SINCE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:$|T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$)/;

interface PageOptions {
  all?: boolean;
  limit?: string;
  offset?: string;
  search?: string;
  since?: string;
}

interface PetListOptions extends PageOptions {
  species?: PetSpecies;
  status?: string;
}

interface PersonListOptions extends PageOptions {
  status?: PersonStatus;
  type: PersonType;
}

interface WriteCommandOptions extends PayloadOptions {
  idempotencyKey?: string | false;
}

interface PetCreateCommandOptions extends WriteCommandOptions {
  dryRun?: boolean;
  format?: PetExportFormat;
}

interface PetUpdateCommandOptions extends WriteCommandOptions {
  expectedUpdatedAt?: string;
}

type Handler = (context: ActionContext) => Promise<Rendered>;

function parseInteger(
  value: string | undefined,
  name: string,
  { max, min }: { max?: number; min: number },
): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  if (
    !Number.isInteger(parsed) ||
    parsed < min ||
    (max !== undefined && parsed > max)
  ) {
    const range = max === undefined ? `${min} or more` : `${min}-${max}`;
    throw new CliUsageError(`${name} must be a whole number, ${range}.`);
  }
  return parsed;
}

function isApiTimestamp(value: string): boolean {
  const match = SINCE_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1, 4).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    !Number.isNaN(Date.parse(value))
  );
}

function parseSince(value: string | undefined): string | undefined {
  const since = optionalString(value);
  if (since && !isApiTimestamp(since)) {
    throw new CliUsageError(
      "--since must be a date like 2026-11-01, or a time with a UTC offset like 2026-11-01T12:00:00Z or 2026-11-01T12:00:00-05:00.",
    );
  }
  return since;
}

function pageParams(options: PageOptions) {
  return {
    limit: parseInteger(options.limit, "--limit", {
      min: 1,
      max: MAX_PAGE_SIZE,
    }),
    offset: parseInteger(options.offset, "--offset", { min: 0 }),
    search: optionalString(options.search),
    updated_since: parseSince(options.since),
  };
}

function writeOptions(options: WriteCommandOptions): WriteOptions {
  return {
    idempotencyKey:
      options.idempotencyKey === false
        ? false
        : optionalString(options.idempotencyKey),
  };
}

function nonBlank(message: string) {
  return (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) throw new InvalidArgumentError(message);
    return trimmed;
  };
}

function petIdArgument(name: string) {
  return new Argument(name, "pet UUID or your custom_id").argParser(
    nonBlank("Give a pet UUID or custom_id."),
  );
}

async function collectAll<T>(items: AsyncIterable<T>) {
  const data: T[] = [];
  for await (const item of items) {
    data.push(item);
  }
  return { data, total: data.length };
}

function withoutOffset<T extends { offset?: number }>(
  params: T,
): Omit<T, "offset"> {
  if (params.offset !== undefined) {
    throw new CliUsageError(`--all can't be combined with --offset.`);
  }
  const { offset: _offset, ...rest } = params;
  return rest;
}

async function defaultReadStdin(): Promise<string> {
  if (process.stdin.isTTY) {
    return "";
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function apiUrlSetting(globals: GlobalOptions, env: NodeJS.ProcessEnv) {
  return (
    optionalString(globals.apiUrl) ??
    optionalString(env.PAWPLACER_API_URL) ??
    DEFAULT_API_URL
  );
}

function resolveApiUrl(globals: GlobalOptions, env: NodeJS.ProcessEnv): string {
  const apiUrl = apiUrlSetting(globals, env);
  const protocol = URL.canParse(apiUrl) ? new URL(apiUrl).protocol : "";
  if (protocol !== "http:" && protocol !== "https:") {
    const source = optionalString(globals.apiUrl)
      ? "--api-url"
      : "PAWPLACER_API_URL";
    throw new CliUsageError(
      `${source} must be a full URL, like ${DEFAULT_API_URL}.`,
    );
  }
  return apiUrl;
}

async function resolveApiKey(
  globals: GlobalOptions,
  deps: ResolvedDeps,
): Promise<string> {
  const apiKey =
    optionalString(globals.apiKey) ??
    optionalString(deps.env.PAWPLACER_API_KEY);
  if (apiKey) {
    return apiKey;
  }
  if (deps.interactive) {
    const prompted = optionalString(
      await deps.prompts.password({ message: "PawPlacer API key", mask: "*" }),
    );
    if (prompted) {
      return prompted;
    }
  }
  throw new CliUsageError(`No API key. ${API_KEY_SETUP}`);
}

function outputMode(globals: GlobalOptions, deps: ResolvedDeps): OutputMode {
  return {
    compact: globals.compact === true,
    json:
      globals.json === true || globals.compact === true || !deps.stdoutIsTTY,
  };
}

async function actionContext(
  deps: ResolvedDeps,
  command: Command,
): Promise<ActionContext> {
  const globals = command.optsWithGlobals<GlobalOptions>();
  const apiUrl = resolveApiUrl(globals, deps.env);
  const totalTimeout = parseInteger(globals.timeout, "--timeout", { min: 1 });
  const apiKey = await resolveApiKey(globals, deps);
  if (globals.debug) {
    console.debug = (...args: unknown[]) => {
      deps.stderr.write(`${chalk.gray(format(...args))}\n`);
    };
  }
  const client = new PawPlacerClient({
    apiKey,
    apiUrl,
    totalTimeout,
    cache: { enabled: false },
    debug: globals.debug === true,
  });
  return {
    apiKey,
    apiUrl,
    client,
    command,
    deps,
    globals,
    output: outputMode(globals, deps),
  };
}

async function runAction(
  deps: ResolvedDeps,
  command: Command,
  handler: Handler,
): Promise<void> {
  const context = await actionContext(deps, command);
  const result = await handler(context);
  writeResult(deps.stdout, context.output, result);
  const sampleData =
    result.sampleData ?? context.client.lastResponseMeta.sampleData;
  if (!result.summary && !context.globals.quiet && sampleData) {
    deps.stderr.write(`${chalk.yellow(SAMPLE_DATA_NOTICE)}\n`);
  }
}

function writeWithoutClient(
  deps: ResolvedDeps,
  command: Command,
  result: Rendered,
): void {
  const globals = command.optsWithGlobals<GlobalOptions>();
  writeResult(deps.stdout, outputMode(globals, deps), result);
}

function action(deps: ResolvedDeps, handler: Handler) {
  return function (this: Command) {
    return runAction(deps, this, handler);
  };
}

async function fieldsForLabels(
  { client, output }: ActionContext,
  answers: (Record<string, unknown> | undefined)[],
  loadForm: () => Promise<{ fields: FormField[] }>,
): Promise<Pick<Rendered, "fields" | "sampleData">> {
  const sampleData = client.lastResponseMeta.sampleData === true;
  if (output.json || answers.every((data) => !Object.keys(data ?? {}).length)) {
    return { sampleData };
  }
  const fields = await loadForm().then(
    (form) => form.fields,
    () => undefined,
  );
  return { fields, sampleData };
}

function addListOptions(command: Command): Command {
  return command
    .option("--search <query>", "only records matching this text")
    .option(
      "--since <date>",
      "only records updated since a date (2026-11-01) or a time with a UTC offset (2026-11-01T12:00:00Z)",
    )
    .option("--limit <n>", `records per page, 1-${MAX_PAGE_SIZE} (default 20)`)
    .option("--offset <n>", "records to skip")
    .option("--all", "fetch every page");
}

function addWriteOptions(command: Command): Command {
  const keyFlags = new Set<string>();
  return command
    .option("--data <json>", "the JSON payload, inline")
    .option("--file <path>", "read the JSON payload from a file; - for stdin")
    .option("--prompt", "answer prompts to build the payload")
    .option(
      "--idempotency-key <key>",
      "stable key so a retried or repeated run writes only once",
    )
    .option("--no-idempotency-key", "send no idempotency key")
    .on("option:idempotency-key", () => keyFlags.add("key"))
    .on("option:no-idempotency-key", () => keyFlags.add("none"))
    .hook("preAction", () => {
      if (keyFlags.size > 1) {
        throw new CliUsageError(
          "Use --idempotency-key or --no-idempotency-key, not both.",
        );
      }
    })
    .addHelpText(
      "after",
      "\nWith no payload flag, the CLI prompts in a terminal and reads JSON from stdin when piped.",
    );
}

const typeOption = (description = "person type") =>
  new Option("--type <type>", description)
    .choices(PERSON_TYPES)
    .makeOptionMandatory();

const baseHelp = new Help();

function createProgram(deps: ResolvedDeps): Command {
  const payloadDeps = {
    interactive: deps.interactive,
    readFile: deps.readFile,
    readStdin: deps.readStdin,
  };

  const program = new Command();
  program
    .name("pawplacer")
    .description("Work with your PawPlacer pets, people, fees, and contracts.")
    .version(packageJson.version)
    .exitOverride()
    .configureOutput({
      writeOut: (text) => deps.stdout.write(text),
      writeErr: (text) => deps.stderr.write(text),
      outputError: (text, write) => write(chalk.red(text)),
    })
    .configureHelp({
      optionDescription: (option) => {
        const description = baseHelp.optionDescription(option);
        return option.mandatory ? `${description} (required)` : description;
      },
    })
    .showHelpAfterError("(run with --help for usage)")
    .option("--api-key <key>", "API key (default: PAWPLACER_API_KEY)")
    .option(
      "--api-url <url>",
      `API URL (default: PAWPLACER_API_URL or ${DEFAULT_API_URL})`,
    )
    .option(
      "--timeout <ms>",
      "request budget in milliseconds, including retries",
    )
    .option("--json", "print JSON (the default when output is piped)")
    .option("--compact", "print compact JSON")
    .option("--quiet", "hide notices such as the sample-data reminder")
    .option("--debug", "log each request and show stack traces");

  const pets = program.command("pets").description("Work with pets");
  addListOptions(
    pets
      .command("list")
      .description("List pets")
      .option("--status <status>", "only pets with this status")
      .addOption(
        new Option("--species <species>", "only this species").choices(
          PET_SPECIES,
        ),
      ),
  ).action(
    action(deps, async ({ client, command }) => {
      const options = command.opts<PetListOptions>();
      const params = {
        ...pageParams(options),
        species: options.species,
        status: optionalString(options.status),
      };
      return {
        view: "pet-list",
        value: options.all
          ? await collectAll(client.pets.listAll(withoutOffset(params)))
          : await client.pets.list(params),
      };
    }),
  );
  pets
    .command("get")
    .description("Show one pet")
    .addArgument(petIdArgument("<id-or-custom-id>"))
    .option("--include-internal", "read internal fields with a permitted key")
    .action(
      action(deps, async (context) => {
        const { client, command } = context;
        const pet = await client.pets.get(command.processedArgs[0], {
          includeInternal: command.opts<{ includeInternal?: boolean }>()
            .includeInternal,
        });
        return {
          view: "pet",
          value: pet,
          ...(await fieldsForLabels(
            context,
            [pet.custom_field_data, pet.internal_custom_field_data],
            () => client.pets.getForm(pet.id),
          )),
        };
      }),
    );
  addWriteOptions(pets.command("create").description("Create a pet"))
    .option("--dry-run", "build or preview the payload without writing")
    .addOption(
      new Option("--format <format>", "export format for --dry-run").choices(
        PET_EXPORT_FORMATS,
      ),
    )
    .action(async (options: PetCreateCommandOptions, command: Command) => {
      if (options.format && !options.dryRun) {
        throw new CliUsageError("--format requires --dry-run.");
      }
      const { idempotencyKey } = writeOptions(options);
      const prompting = promptsForPayload(options, payloadDeps);
      if (options.dryRun && !prompting) {
        const globals = command.optsWithGlobals<GlobalOptions>();
        return writeWithoutClient(
          deps,
          command,
          petExport(
            await readJsonPayload(options, payloadDeps),
            resolveApiUrl(globals, deps.env),
            options.format ?? "json",
            idempotencyKey,
          ),
        );
      }
      if (options.dryRun) {
        return runAction(deps, command, ({ apiUrl, client }) =>
          previewPet(
            {
              apiUrl,
              loadForm: () => client.pets.getForm(),
              prompts: deps.prompts,
              stderr: deps.stderr,
            },
            options.format,
            idempotencyKey,
          ),
        );
      }
      if (!prompting) {
        return runAction(deps, command, async (context) => {
          const payload = await readJsonPayload(options, payloadDeps);
          const pet = await savePet(
            context,
            payload,
            { idempotencyKey },
            false,
          );
          return {
            view: "pet",
            value: pet,
            summary: petReceipt(pet, context.apiUrl),
          };
        });
      }
      return runAction(deps, command, async (context) => {
        const { form, payload } = await draftPet({
          apiUrl: context.apiUrl,
          loadForm: () => context.client.pets.getForm(),
          prompts: deps.prompts,
          stderr: deps.stderr,
        });
        const pet = await savePet(context, payload, { idempotencyKey }, true);
        return {
          view: "pet",
          value: pet,
          summary: petReceipt(pet, context.apiUrl, form),
        };
      });
    });
  addWriteOptions(
    pets
      .command("update")
      .description("Update a pet; empty strings and [] clear fields")
      .addArgument(petIdArgument("<id-or-custom-id>"))
      .addOption(
        new Option(
          "--expected-updated-at <timestamp>",
          "the pet's updated_at from your last read; refuses the update if the pet changed since",
        ).argParser(
          nonBlank(
            "Give the pet's updated_at from your last read, or leave the option out.",
          ),
        ),
      ),
  ).action(
    action(deps, async ({ client, command }) => {
      const options = command.opts<PetUpdateCommandOptions>();
      const identifier: string = command.processedArgs[0];
      let expectedUpdatedAt = options.expectedUpdatedAt;
      let id = identifier;
      const payload = await readPayload(options, payloadDeps, async () => {
        const form = await client.pets.getForm(identifier);
        id = form.record.id;
        expectedUpdatedAt ??= form.record.updated_at;
        const pet = await client.pets.get(id);
        return promptForPetUpdate(deps.prompts, form, { current: { ...pet } });
      });
      return {
        view: "pet",
        value: await client.pets.update(id, payload as never, {
          ...writeOptions(options),
          expectedUpdatedAt,
        }),
      };
    }),
  );
  pets
    .command("form")
    .description("Show your pet form: statuses, species, and fields")
    .addArgument(petIdArgument("[id-or-custom-id]"))
    .action(
      action(deps, async ({ client, command }) => ({
        view: "pet-form",
        value: await client.pets.getForm(command.processedArgs[0]),
      })),
    );

  const people = program.command("people").description("Work with people");
  addListOptions(
    people
      .command("list")
      .description("List people")
      .addOption(typeOption())
      .addOption(
        new Option("--status <status>", "only people with this status").choices(
          PERSON_STATUSES,
        ),
      ),
  ).action(
    action(deps, async ({ client, command }) => {
      const options = command.opts<PersonListOptions>();
      const params = {
        ...pageParams(options),
        status: options.status,
        type: options.type,
      };
      return {
        view: "person-list",
        value: options.all
          ? await collectAll(client.people.listAll(withoutOffset(params)))
          : await client.people.list(params),
      };
    }),
  );
  people
    .command("get")
    .description("Show one person")
    .addArgument(
      new Argument("<id>", "person UUID").argParser(
        nonBlank("Give a person UUID."),
      ),
    )
    .addOption(typeOption())
    .action(
      action(deps, async (context) => {
        const { client, command } = context;
        const { type } = command.opts<{ type: PersonType }>();
        const person = await client.people.get(command.processedArgs[0], type);
        return {
          view: "person",
          value: person,
          ...(await fieldsForLabels(context, [person.custom_field_data], () =>
            client.people.getForm(type),
          )),
        };
      }),
    );
  addWriteOptions(
    people
      .command("create")
      .description("Create an adopter, foster, surrender, or volunteer"),
  ).action(
    action(deps, async ({ client, command }) => {
      const options = command.opts<WriteCommandOptions>();
      const payload = await readPayload(options, payloadDeps, () =>
        promptForPersonCreate(deps.prompts, {
          loadContract: (type) => client.contracts.get(type),
          loadForm: (type) => client.people.getForm(type),
          stderr: deps.stderr,
        }),
      );
      return {
        view: "person",
        value: await client.people.create(
          payload as never,
          writeOptions(options),
        ),
      };
    }),
  );
  people
    .command("form")
    .description("Show the form and application settings for a person type")
    .addOption(typeOption())
    .action(
      action(deps, async ({ client, command }) => ({
        view: "person-form",
        value: await client.people.getForm(
          command.opts<{ type: PersonType }>().type,
        ),
      })),
    );

  program
    .command("adoption-fees")
    .description("Show your adoption fee rules")
    .action(
      action(deps, async ({ client }) => ({
        view: "adoption-fees",
        value: await client.adoptionFees.get(),
      })),
    );

  program
    .command("contracts")
    .description("Show a contract's terms")
    .addOption(typeOption("contract type"))
    .action(
      action(deps, async ({ client, command }) => ({
        view: "contract",
        value: await client.contracts.get(
          command.opts<{ type: PersonType }>().type,
        ),
      })),
    );

  program
    .command("doctor")
    .description("Check your API key, connection, and sample-data state")
    .action(action(deps, doctor));

  program
    .command("guide")
    .description("Pick a task from a menu and answer a few prompts")
    .option(
      "--demo",
      "practice creating a pet without connecting to an account",
    )
    .action(async (options: { demo?: boolean }, command: Command) => {
      if (!deps.interactive) {
        throw new CliUsageError("guide needs an interactive terminal.");
      }
      if (!options.demo) {
        return runAction(deps, command, runGuide);
      }
      const globals = command.optsWithGlobals<GlobalOptions>();
      return writeWithoutClient(
        deps,
        command,
        await demoPet(
          deps.prompts,
          deps.stderr,
          resolveApiUrl(globals, deps.env),
        ),
      );
    });

  program
    .command("help")
    .description("display help for command")
    .argument("[command...]", "the command to show help for")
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

export async function runCli(
  argv: string[],
  deps: ProgramDeps = {},
): Promise<number> {
  const resolved: ResolvedDeps = {
    env: deps.env ?? process.env,
    interactive: deps.interactive ?? process.stdin.isTTY === true,
    prompts: deps.prompts ?? defaultPrompts(),
    readFile: deps.readFile ?? readFile,
    readStdin: deps.readStdin ?? defaultReadStdin,
    stderr: deps.stderr ?? process.stderr,
    stdout: deps.stdout ?? process.stdout,
    stdoutIsTTY: deps.stdoutIsTTY ?? process.stdout.isTTY === true,
  };
  const program = createProgram(resolved);
  const { updateCheck } = deps;
  let notice: Promise<string | undefined> | undefined;
  if (updateCheck) {
    program.hook("preSubcommand", () => {
      if (!program.opts<GlobalOptions>().quiet) notice = updateCheck();
    });
  }
  try {
    assertNoRemovedUsage(argv.slice(2));
    await program.parseAsync(argv);
    return 0;
  } catch (error) {
    const globals = program.opts<GlobalOptions>();
    const message = formatError(error, {
      apiUrl: apiUrlSetting(globals, resolved.env),
      debug: globals.debug === true,
    });
    if (message) {
      resolved.stderr.write(`${message}\n`);
    }
    return exitCodeFor(error);
  } finally {
    const text = await notice;
    if (text) {
      resolved.stderr.write(`${text}\n`);
    }
  }
}
