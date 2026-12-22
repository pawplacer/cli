import chalk from "chalk";
import type { Command } from "commander";
import { type Form, responseMeta } from "pawplacer-sdk";

import {
  createClient,
  offlineApiUrl,
  resolveApiUrl,
  resolveCredentials,
} from "./auth";
import { prepareContactFields } from "./checks";
import type { ActionContext, GlobalOptions, ResolvedDeps } from "./context";
import { CliUsageError, FormUnavailableError } from "./errors";
import {
  type CodeExportFormat,
  type WriteRequest,
  writeExport,
} from "./exports";
import { type Schema, schemaOf, typeTextValues } from "./forms";
import {
  isStream,
  type OutputMode,
  type Rendered,
  writeResult,
} from "./output";
import type { Payload } from "./payload";
import { isBuiltIn, type RecordKind, systemKeys } from "./records";
import { LIST_NOUNS } from "./render";
import { plural } from "./values";

const SAMPLE_DATA_NOTICE =
  "This workspace still has sample data. Keep or clear it in Settings > Danger Zone before you sync anything to a live site.";

type CommandAction = (context: ActionContext) => Promise<Rendered>;

export interface Shape {
  columns?: readonly string[];
  schema?: Schema;
}

/** Like `Promise.all`, but when both fail the first one's error wins. */
export async function together<A, B>(
  first: Promise<A>,
  second: Promise<B>,
): Promise<[A, B]> {
  const [a, b] = await Promise.allSettled([first, second]);
  if (a.status === "rejected") throw a.reason;
  if (b.status === "rejected") throw b.reason;
  return [a.value, b.value];
}

export function jsonErrors(deps: Pick<ResolvedDeps, "stderrIsTTY">): boolean {
  return !deps.stderrIsTTY;
}

function outputMode(
  globals: GlobalOptions,
  deps: Pick<ResolvedDeps, "stdoutIsTTY">,
): OutputMode {
  return {
    format: globals.output ?? (deps.stdoutIsTTY ? "table" : "json"),
    fields: globals.fields,
  };
}

async function actionContext(
  deps: ResolvedDeps,
  command: Command,
): Promise<ActionContext> {
  const globals = command.optsWithGlobals<GlobalOptions>();
  resolveApiUrl(globals, deps.env);
  const credentials = await resolveCredentials(globals, deps);
  return {
    ...credentials,
    client: createClient(credentials, globals, deps),
    command,
    deps,
    globals,
    output: outputMode(globals, deps),
  };
}

function morePagesNotice(rendered: Rendered): string | undefined {
  if (rendered.view !== "pet-list" && rendered.view !== "person-list") {
    return undefined;
  }
  const page = rendered.value;
  if (isStream<unknown>(page) || !page.hasMore) return undefined;
  const [one, many] = LIST_NOUNS[rendered.view];
  return `Printed ${plural(page.data.length, one, many)} of ${page.total}. Add --all for every page.`;
}

export async function runAction(
  deps: ResolvedDeps,
  command: Command,
  run: CommandAction,
): Promise<void> {
  const context = await actionContext(deps, command);
  const rendered = await run(context);
  let sampleData =
    rendered.sampleData ?? responseMeta(rendered.value)?.sampleData;
  await writeResult(deps.stdout, context.output, rendered, (record) => {
    sampleData ||= responseMeta(record)?.sampleData;
  });
  if (rendered.error) throw rendered.error;
  if (context.globals.quiet) return;
  const notices = [
    ...(context.output.format === "ndjson" || context.output.format === "csv"
      ? [morePagesNotice(rendered)]
      : []),
    sampleData ? SAMPLE_DATA_NOTICE : undefined,
  ].filter(Boolean);
  for (const notice of notices) {
    deps.stderr.write(`${chalk.yellow(notice)}\n`);
  }
}

export function writeWithoutClient(
  deps: ResolvedDeps,
  command: Command,
  result: Rendered,
): Promise<void> {
  const globals = command.optsWithGlobals<GlobalOptions>();
  return writeResult(deps.stdout, outputMode(globals, deps), result);
}

export async function exportOffline(
  deps: ResolvedDeps,
  command: Command,
  request: WriteRequest,
  format: CodeExportFormat,
): Promise<void> {
  const globals = command.optsWithGlobals<GlobalOptions>();
  const apiUrl = await offlineApiUrl(globals, deps);
  return writeWithoutClient(
    deps,
    command,
    writeExport(request, apiUrl, format),
  );
}

export function action(deps: ResolvedDeps, run: CommandAction) {
  return function (this: Command) {
    return runAction(deps, this, run);
  };
}

interface ShapeOptions {
  internal?: boolean;
  table?: boolean;
  typing?: boolean;
}

export async function recordShape(
  { deps, globals, output }: ActionContext,
  kind: RecordKind,
  loadForms: () => Promise<Form[]>,
  { internal = false, table = true, typing = false }: ShapeOptions = {},
): Promise<Shape> {
  const strict = output.format === "csv" || output.fields !== undefined;
  if (!strict && !typing && !(table && output.format === "table")) return {};
  let forms: Form[];
  try {
    forms = await loadForms();
  } catch (error) {
    if (strict) {
      throw new FormUnavailableError(
        error,
        output.format === "csv" ? "CSV columns" : "--fields",
      );
    }
    if (typing) throw error;
    if (!globals.quiet) {
      deps.stderr.write(
        `${chalk.yellow("Couldn't load your form, so values print as keys.")}\n`,
      );
    }
    return {};
  }
  const schema = schemaOf(forms);
  const columns = [
    ...new Set([
      ...systemKeys(kind, internal),
      ...schema.fields
        .filter((field) => internal || !field.internal)
        .map(({ key }) => key),
    ]),
  ];
  const unknown = (output.fields ?? []).filter((field) => {
    const key = field.split(".")[0];
    return !isBuiltIn(kind, key) && !schema.byKey.has(key);
  });
  if (unknown.length) {
    throw new CliUsageError(
      `Unknown --fields: ${unknown.join(", ")}. Use any of: ${columns.join(", ")}.`,
    );
  }
  return { columns, schema };
}

export async function payloadShape<F extends Form>(
  context: ActionContext,
  kind: RecordKind,
  payload: Payload,
  { dryRun = false, load }: { dryRun?: boolean; load: () => Promise<F> },
): Promise<{ form?: F; shape: Shape }> {
  await prepareContactFields(context.client, kind, payload.body, {
    dryRun,
    textKeys: payload.textKeys,
  });
  let form: F | undefined;
  const shape = await recordShape(
    context,
    kind,
    async () => {
      form = await load();
      return [form];
    },
    {
      typing:
        dryRun ||
        payload.textKeys.some(
          (key) => !key.includes(".") && !isBuiltIn(kind, key),
        ),
    },
  );
  if (shape.schema) {
    typeTextValues(payload.body, payload.textKeys, shape.schema);
  }
  return { form, shape };
}
