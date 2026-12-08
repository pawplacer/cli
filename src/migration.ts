import { CliUsageError } from "./errors";

const REMOVED_FLAGS: Record<string, string> = {
  "--stdin": "--stdin was removed in 3.0. Use --file -, or pipe the JSON in.",
  "--no-cache":
    "--no-cache was removed in 3.0. Leave it out: the CLI always reads fresh data.",
  "--force-refresh":
    "--force-refresh was removed in 3.0. Leave it out: the CLI always reads fresh data.",
  "--retry":
    "--retry was removed in 3.0. Leave it out: every write retries safely on its own.",
  "--no-auto-idempotency-key":
    "--no-auto-idempotency-key was removed in 3.0. Leave it out: every write sends an idempotency key. Use --idempotency-key to choose it.",
  "--prompt":
    "--prompt was removed in 3.0. Leave it out: in a terminal, the CLI prompts when you give no --data, --file, or --set.",
  "--updated-since": "--updated-since was removed in 3.0. Use --since.",
  "--compact":
    "--compact was removed in 3.0. Use -o ndjson for one JSON record per line.",
};

const JSON_PAYLOAD_HINT =
  "--json was removed in 3.0. Use --data '<json>' or --set key=value.";
const JSON_OUTPUT_HINT =
  "--json was removed in 3.0. Use -o json, or pipe the output: it's JSON when piped.";

const REMOVED_COMMANDS: Record<string, string> = {
  "pets search":
    "`pets search` was removed in 3.0. Use `pawplacer pets list --search <query>`.",
  "pets status":
    "`pets status` was removed in 3.0. Use `pawplacer pets list --status <status>`.",
  "pets custom-fields":
    "`pets custom-fields` was removed in 3.0. Use `pawplacer pets form`; its JSON has the fields under `fields`.",
  "people custom-fields":
    "`people custom-fields` was removed in 3.0. Use `pawplacer people form <type>`; its JSON has the fields under `fields`.",
};

const GLOBAL_VALUE_OPTIONS = new Set([
  "--api-key",
  "--api-url",
  "--timeout",
  "-o",
  "--output",
  "--fields",
]);

function commandPath(argv: string[]): string[] {
  const path: string[] = [];
  for (let index = 0; index < argv.length && path.length < 2; index += 1) {
    const arg = argv[index] ?? "";
    if (GLOBAL_VALUE_OPTIONS.has(arg)) index += 1;
    else if (!arg.startsWith("-")) path.push(arg);
  }
  return path;
}

const hasType = (argv: string[]) =>
  argv.some((arg) => arg === "--type" || arg.startsWith("--type="));

function removedUsageHint(argv: string[]): string | undefined {
  const [group, command = ""] = commandPath(argv);
  if (group === "contracts") {
    return "`contracts --type <type>` was removed in 3.0. Use `pawplacer contract <type>`.";
  }
  const hint = REMOVED_COMMANDS[`${group} ${command}`];
  if (hint) return hint;
  if (group === "people" && command === "get" && hasType(argv)) {
    return "`people get --type` was removed in 3.0. Use `pawplacer people get <id>`.";
  }
  if (group === "people" && command === "form" && hasType(argv)) {
    return "`people form --type <type>` was removed in 3.0. Use `pawplacer people form <type>`.";
  }
  if (argv.some((arg) => arg.split("=")[0] === "--json")) {
    return ["create", "update"].includes(command)
      ? JSON_PAYLOAD_HINT
      : JSON_OUTPUT_HINT;
  }
  return argv
    .map((arg) => REMOVED_FLAGS[arg.split("=")[0] ?? ""])
    .find(Boolean);
}

export function assertNoRemovedUsage(argv: string[]): void {
  const hint = removedUsageHint(argv);
  if (hint) throw new CliUsageError(hint);
}
