import { CliUsageError } from "./errors";

const REMOVED_FLAGS: Record<string, string> = {
  "--stdin": "Pipe JSON in, or pass --file -.",
  "--no-cache": "The CLI always reads fresh data now; drop the flag.",
  "--force-refresh": "The CLI always reads fresh data now; drop the flag.",
  "--retry":
    "Writes with an idempotency key retry automatically now; drop the flag.",
  "--no-auto-idempotency-key": "Use --no-idempotency-key.",
  "--updated-since": "Use --since.",
};

const REMOVED_COMMANDS: Record<string, string> = {
  "pets search":
    "`pets search` was removed in 2.0. Use `pawplacer pets list --search <query>`.",
  "pets status":
    "`pets status` was removed in 2.0. Use `pawplacer pets list --status <status>`.",
  "pets fields":
    "`pets fields` was removed in 2.3. Use `pawplacer pets form`; its JSON has the fields under `fields`.",
  "pets custom-fields":
    "`pets custom-fields` was removed in 2.3. Use `pawplacer pets form`; its JSON has the fields under `fields`.",
  "people fields":
    "`people fields` was removed in 2.3. Use `pawplacer people form --type <type>`; its JSON has the fields under `fields`.",
  "people custom-fields":
    "`people custom-fields` was removed in 2.3. Use `pawplacer people form --type <type>`; its JSON has the fields under `fields`.",
};

function removedCommandHint(argv: string[]): string | undefined {
  for (const group of ["pets", "people"]) {
    const index = argv.indexOf(group);
    if (index === -1) continue;
    const command = argv.slice(index + 1).find((arg) => !arg.startsWith("-"));
    const hint = REMOVED_COMMANDS[`${group} ${command}`];
    if (hint) return hint;
  }
  return undefined;
}

export function assertNoRemovedUsage(argv: string[]): void {
  const commandHint = removedCommandHint(argv);
  if (commandHint) {
    throw new CliUsageError(commandHint);
  }

  for (const [index, arg] of argv.entries()) {
    const flag = arg.split("=")[0] ?? arg;
    const hint = REMOVED_FLAGS[flag];
    if (hint) {
      throw new CliUsageError(`${flag} was removed in 2.0. ${hint}`);
    }
    const next = arg.includes("=")
      ? arg.slice(arg.indexOf("=") + 1)
      : argv[index + 1];
    if (flag === "--json" && next?.trim().startsWith("{")) {
      throw new CliUsageError(
        "--json now switches output to JSON. Pass inline payloads with --data '<json>'.",
      );
    }
  }
}
