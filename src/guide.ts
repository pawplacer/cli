import chalk from "chalk";
import { PERSON_TYPES, PET_SPECIES } from "pawplacer-sdk";

import { choicesFrom } from "./labels";
import type { Rendered } from "./output";
import { draftPet, petExport } from "./pet-create";
import { type ActionContext, resolveApiUrl } from "./program";
import { selectPetStatus } from "./prompts/pet";

const ANY = "__any__";
const GUIDE_PAGE_SIZE = 20;

export async function runGuide(
  context: ActionContext,
  doctor: (context: ActionContext) => Promise<Rendered>,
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
      { name: "Show the pet form", value: "pets:form" },
      { name: "List people", value: "people:list" },
      { name: "Search people", value: "people:search" },
      { name: "Show a person", value: "people:get" },
      { name: "Show a people form", value: "people:form" },
      { name: "Show adoption fees", value: "adoption-fees" },
      { name: "Show a contract", value: "contracts" },
      { name: "Check my API key", value: "doctor" },
    ],
    pageSize: 12,
  });

  const personType = () =>
    prompts.select({
      message: "Person type",
      choices: choicesFrom(PERSON_TYPES),
    });

  switch (task) {
    case "pets:available": {
      const species = await prompts.select({
        message: "Species",
        choices: [
          { name: "Any species", value: ANY },
          ...choicesFrom(PET_SPECIES),
        ],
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
        "export",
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
    case "pets:form":
      return { view: "pet-form", value: await client.pets.getForm() };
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
    case "people:form":
      return {
        view: "person-form",
        value: await client.people.getForm(await personType()),
      };
    case "adoption-fees":
      return { view: "adoption-fees", value: await client.adoptionFees.get() };
    case "contracts":
      return {
        view: "contract",
        value: await client.contracts.get(
          await prompts.select({
            message: "Contract",
            choices: choicesFrom(PERSON_TYPES),
          }),
        ),
      };
    default:
      return doctor(context);
  }
}
