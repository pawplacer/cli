import type { Command } from "commander";

import type { ActionContext, ResolvedDeps } from "../context";
import { schemaOf } from "../forms";
import type { Rendered } from "../output";
import { action } from "../run";

export async function showAdoptionFees({
  client,
  output,
}: ActionContext): Promise<Rendered> {
  const labelled = output.format === "table" && !output.fields;
  const [fees, form] = await Promise.all([
    client.adoptionFees.list(),
    labelled ? client.pets.getForm().catch(() => undefined) : undefined,
  ]);
  return {
    view: "adoption-fees",
    value: fees,
    schema: form && schemaOf([form]),
  };
}

export function registerAdoptionFeesCommand(
  program: Command,
  deps: ResolvedDeps,
) {
  program
    .command("adoption-fees")
    .description("Show your adoption fee rules")
    .action(action(deps, showAdoptionFees));
}
