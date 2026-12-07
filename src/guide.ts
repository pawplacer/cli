import chalk from "chalk";

import { CONTRACT_TYPES, humanize, PET_SPECIES } from "./constants";
import type { Rendered } from "./output";
import { draftPet, petExport } from "./pet-create";
import { type ActionContext, resolveApiUrl } from "./program";
import { personTypeChoices } from "./prompts/person";
import { selectPetStatus } from "./prompts/pet";

const ANY = "__any__";
const GUIDE_PAGE_SIZE = 20;

type Context = ActionContext & { apiKey: string };

export async function runGuide(
  context: Context,
  doctor: (context: Context) => Promise<Rendered>,
): Promise<Rendered> {
  const { client, deps } = context;
  const { prompts } = deps;
  deps.stderr.write(
    `${chalk.bold("PawPlacer guide")}\n${chalk.gray(
      "Pick a task and answer a few prompts. Every task here is read-only.",
    )}\n`,
  );

  const task = await prompts.select({
    message: "What do you want to do?",
    choices: [
      { name: "List available pets", value: "pets:available" },
      { name: "Search pets", value: "pets:search" },
      { name: "List pets by status", value: "pets:status" },
      { name: "Show a pet", value: "pets:get" },
      { name: "Preview a new pet", value: "pets:preview" },
      { name: "List pet fields", value: "pets:fields" },
      { name: "List people", value: "people:list" },
      { name: "Search people", value: "people:search" },
      { name: "Show a person", value: "people:get" },
      { name: "List people fields", value: "people:fields" },
      { name: "Show adoption fees", value: "adoption-fees" },
      { name: "Show a contract", value: "contracts" },
      { name: "Check my API key", value: "doctor" },
    ],
    pageSize: 12,
  });

  const personType = () =>
    prompts.select({ message: "Person type", choices: personTypeChoices() });

  switch (task) {
    case "pets:available": {
      const species = await prompts.select({
        message: "Species",
        choices: [{ name: "Any species", value: ANY }, ...PET_SPECIES],
      });
      return {
        view: "pet-list",
        value: await client.pets.list({
          status: "available",
          species: species === ANY ? undefined : species,
          limit: GUIDE_PAGE_SIZE,
        }),
      };
    }
    case "pets:search":
      return {
        view: "pet-list",
        value: await client.pets.list({
          search: await prompts.input({
            message: "Search for",
            required: true,
          }),
          limit: GUIDE_PAGE_SIZE,
        }),
      };
    case "pets:status": {
      const form = await client.pets.getForm();
      const status = await selectPetStatus(prompts, form.statuses);
      return {
        view: "pet-list",
        value: await client.pets.list({
          status: status.name,
          limit: GUIDE_PAGE_SIZE,
        }),
      };
    }
    case "pets:preview": {
      const apiUrl = resolveApiUrl(context.globals, deps.env);
      const { payload, exportFormat } = await draftPet(
        prompts,
        deps.stderr,
        () => client.pets.getForm(),
        apiUrl,
        true,
      );
      return petExport(payload, apiUrl, exportFormat ?? "json");
    }
    case "pets:get":
      return {
        view: "pet",
        value: await client.pets.get(
          await prompts.input({ message: "Pet ID", required: true }),
        ),
      };
    case "pets:fields":
      return {
        view: "fields",
        value: await client.pets.getFields(),
      };
    case "people:list":
      return {
        view: "person-list",
        value: await client.people.list({
          type: await personType(),
          limit: GUIDE_PAGE_SIZE,
        }),
      };
    case "people:search": {
      const type = await personType();
      return {
        view: "person-list",
        value: await client.people.list({
          type,
          search: await prompts.input({
            message: "Search for",
            required: true,
          }),
          limit: GUIDE_PAGE_SIZE,
        }),
      };
    }
    case "people:get": {
      const type = await personType();
      return {
        view: "person",
        value: await client.people.get(
          await prompts.input({ message: "Person ID", required: true }),
          type,
        ),
      };
    }
    case "people:fields":
      return {
        view: "fields",
        value: await client.people.getFields(await personType()),
      };
    case "adoption-fees":
      return { view: "adoption-fees", value: await client.adoptionFees.get() };
    case "contracts":
      return {
        view: "contract",
        value: await client.contracts.get(
          await prompts.select({
            message: "Contract",
            choices: CONTRACT_TYPES.map((value) => ({
              name: humanize(value),
              value,
            })),
          }),
        ),
      };
    default:
      return doctor(context);
  }
}
