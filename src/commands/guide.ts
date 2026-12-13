import chalk from "chalk";
import type { Command } from "commander";
import {
  type FormField,
  PERSON_TYPES,
  PET_SPECIES,
  type PersonType,
  type PetForm,
} from "pawplacer-sdk";

import { offlineApiUrl } from "../auth";
import type { ActionContext, GlobalOptions, ResolvedDeps } from "../context";
import { doctor } from "../doctor";
import { type DraftContext, rehearseDraft } from "../draft";
import { CliUsageError } from "../errors";
import { choicesFrom } from "../labels";
import type { Rendered } from "../output";
import { PROMPT_PAGE_SIZE, searchChoice } from "../prompts/adapter";
import { runAction, writeWithoutClient } from "../run";
import { showAdoptionFees } from "./adoption-fees";
import { showContract } from "./contract";
import { listPeople, showPerson, showPersonForm } from "./people";
import { listPets, petDraft, showPet, showPetForm } from "./pets";

const ANY = "__any__";
const GUIDE_PAGE_SIZE = 20;

const TASKS = [
  { name: "List available pets", value: "pets:available" },
  { name: "Search pets", value: "pets:search" },
  { name: "List pets by status", value: "pets:status" },
  { name: "Show a pet", value: "pets:get" },
  { name: "Draft a new pet without saving", value: "pets:draft" },
  { name: "Show the pet form", value: "pets:form" },
  { name: "List people", value: "people:list" },
  { name: "Search people", value: "people:search" },
  { name: "Show a person", value: "people:get" },
  { name: "Show a people form", value: "people:form" },
  { name: "Show adoption fees", value: "adoption-fees" },
  { name: "Show a contract", value: "contract" },
  { name: "Check my API key", value: "doctor" },
] as const;

const choices = (...labels: string[]) =>
  labels.map((label) => ({ value: label.toLowerCase(), label }));

const practiceField = (
  key: string,
  label: string,
  type: FormField["type"],
  options?: FormField["options"],
): FormField => ({
  key,
  label,
  type,
  required: type === "select" || key === "name",
  options,
  section: null,
  help_text: null,
  placeholder: null,
  internal: false,
});

const PRACTICE_FORM: PetForm = {
  workspace: { name: "Practice workspace" },
  fields: [
    practiceField("name", "Name", "text"),
    practiceField("species", "Species", "select", choices("Dog", "Cat")),
    practiceField("sex", "Sex", "select", choices("Male", "Female")),
    practiceField(
      "age_category",
      "Age",
      "select",
      choices("Baby", "Young", "Adult", "Senior"),
    ),
    practiceField("status", "Status", "select", choices("Intake")),
    practiceField("description", "Description", "long_text"),
  ],
};

async function draftPet(
  context: DraftContext,
  loadForm: () => Promise<PetForm>,
): Promise<Rendered> {
  return rehearseDraft(
    context,
    await petDraft(context.deps, loadForm, context.client),
  );
}

async function runGuide(context: ActionContext): Promise<Rendered> {
  const { client, deps } = context;
  const { prompts } = deps;
  deps.stderr.write(
    `${chalk.bold("PawPlacer guide")}\n${chalk.gray(
      "Pick a task and answer a few prompts. Nothing here saves anything.",
    )}\n`,
  );

  const task = await prompts.select({
    message: "What do you want to do?",
    choices: TASKS,
    pageSize: TASKS.length,
  });
  const personType = () =>
    prompts.select<PersonType>({
      message: "Person type",
      choices: choicesFrom(PERSON_TYPES),
    });
  const search = () => prompts.input({ message: "Search for", required: true });
  const page = { limit: GUIDE_PAGE_SIZE };

  switch (task) {
    case "pets:available": {
      const form = await client.pets.getForm();
      const species =
        form.fields.find(({ key }) => key === "species")?.options ?? [];
      const picked = await prompts.select<string>({
        message: "Species",
        choices: [
          { name: "Any species", value: ANY },
          ...species.map(({ label, value }) => ({ name: label, value })),
        ],
      });
      return listPets(context, {
        ...page,
        status: "available",
        species: PET_SPECIES.find((value) => value === picked),
      });
    }
    case "pets:search":
      return listPets(context, { ...page, search: await search() });
    case "pets:status": {
      const form = await client.pets.getForm();
      const statuses =
        form.fields.find(({ key }) => key === "status")?.options ?? [];
      const status = await searchChoice(prompts, {
        message: "Status",
        choices: statuses.map(({ label, value }) => ({ name: label, value })),
        pageSize: PROMPT_PAGE_SIZE,
      });
      return listPets(context, { ...page, status });
    }
    case "pets:get":
      return showPet(
        context,
        await prompts.input({ message: "Pet ID or custom ID", required: true }),
      );
    case "pets:draft":
      return draftPet(context, () => client.pets.getForm());
    case "pets:form":
      return showPetForm(context);
    case "people:list": {
      const type = await prompts.select<PersonType | typeof ANY>({
        message: "Person type",
        choices: [
          { name: "Any type", value: ANY },
          ...choicesFrom(PERSON_TYPES),
        ],
      });
      return listPeople(context, {
        ...page,
        type: type === ANY ? undefined : type,
      });
    }
    case "people:search":
      return listPeople(context, { ...page, search: await search() });
    case "people:get":
      return showPerson(
        context,
        await prompts.input({ message: "Person ID", required: true }),
      );
    case "people:form":
      return showPersonForm(context, await personType());
    case "adoption-fees":
      return showAdoptionFees(context);
    case "contract":
      return showContract(context, await personType());
    case "doctor":
      return doctor(context);
  }
}

export function registerGuideCommand(program: Command, deps: ResolvedDeps) {
  program
    .command("guide")
    .description("Pick a task from a menu and answer a few prompts")
    .option(
      "--demo",
      "Practice creating a pet without connecting to an account",
    )
    .action(async (options: { demo?: boolean }, command: Command) => {
      if (!deps.interactive) {
        throw new CliUsageError("guide needs an interactive terminal.");
      }
      if (!options.demo) {
        return runAction(deps, command, runGuide);
      }
      deps.stderr.write(
        "Practice creating a pet. This practice run doesn't connect to a PawPlacer workspace.\n",
      );
      const globals = command.optsWithGlobals<GlobalOptions>();
      const apiUrl = await offlineApiUrl(globals, deps);
      return writeWithoutClient(
        deps,
        command,
        await draftPet({ apiUrl, deps }, async () => PRACTICE_FORM),
      );
    });
}
