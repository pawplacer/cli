import type { Command } from "commander";
import type { PersonType } from "pawplacer-sdk";

import type { ActionContext, ResolvedDeps } from "../context";
import { typeArgument } from "../options";
import type { Rendered } from "../output";
import { action } from "../run";

export async function showContract(
  { client }: ActionContext,
  type: PersonType,
): Promise<Rendered> {
  return { view: "contract", value: await client.contracts.get(type) };
}

export function registerContractCommand(program: Command, deps: ResolvedDeps) {
  program
    .command("contract")
    .description("Show a contract's terms")
    .addArgument(typeArgument("Contract type"))
    .action(
      action(deps, (context) =>
        showContract(context, context.command.processedArgs[0]),
      ),
    );
}
