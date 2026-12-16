import chalk from "chalk";
import {
  type AdopterCreateStatus,
  type ApplicationFormSettings,
  type Contract,
  PERSON_STATUSES,
  PERSON_TYPES,
  type PersonForm,
  type PersonType,
} from "pawplacer-sdk";

import { CliUsageError } from "../errors";
import { choicesFrom, humanize } from "../labels";
import type { Writable } from "../output";
import { splitList } from "../values";
import type { PromptAdapter } from "./adapter";
import {
  type AskState,
  askField,
  fieldChoice,
  promptForFields,
} from "./fields";

const ADOPTER_STATUSES = PERSON_STATUSES.filter(
  (status): status is AdopterCreateStatus =>
    status !== "training" && status !== "suspended",
);

interface PersonPromptDeps {
  type?: PersonType;
  loadContract: (type: PersonType) => Promise<Contract>;
  loadForm: (type: PersonType) => Promise<PersonForm>;
  stderr: Writable;
}

function applicationUnavailable(
  settings: ApplicationFormSettings,
): string | undefined {
  if (!settings.enabled) return "isn't accepting applications";
  if (!settings.pet_selection_enabled) {
    return "doesn't let applicants choose pets";
  }
  return undefined;
}

async function acceptContract(
  prompts: PromptAdapter,
  type: PersonType,
  deps: PersonPromptDeps,
): Promise<void> {
  const content = (await deps.loadContract(type)).content.trim();
  if (!content) {
    throw new CliUsageError(
      `Couldn't load the ${type} contract, so the application can't be submitted.`,
    );
  }
  deps.stderr.write(
    `\n${chalk.bold(`${humanize(type)} contract`)}\n${content}\n\n`,
  );
  if (
    !(await prompts.confirm({
      message: `Did the applicant accept the ${type} contract shown above?`,
      default: false,
    }))
  ) {
    throw new CliUsageError(
      "The applicant has to accept the contract before the application is submitted.",
    );
  }
}

async function promptForApplication(
  prompts: PromptAdapter,
  type: PersonType,
  deps: PersonPromptDeps,
  settings: ApplicationFormSettings,
) {
  if (settings.terms_required) await acceptContract(prompts, type, deps);
  const petIds = splitList(
    await prompts.input({
      message:
        settings.max_pets === 1
          ? "PawPlacer pet ID"
          : `PawPlacer pet IDs, comma-separated (up to ${settings.max_pets})`,
      required: true,
    }),
  );
  if (petIds.length > settings.max_pets) {
    throw new CliUsageError(
      settings.max_pets === 1
        ? "This form accepts one pet ID."
        : `This form accepts up to ${settings.max_pets} pet IDs.`,
    );
  }
  return {
    pet_ids: petIds,
    template_id: settings.template_id,
    ...(settings.terms_required && { terms_accepted: true }),
  };
}

async function wantsApplication(
  prompts: PromptAdapter,
  type: PersonType,
  form: PersonForm,
  stderr: Writable,
): Promise<ApplicationFormSettings | undefined> {
  const settings = form.application;
  if (!settings || (type !== "adopter" && type !== "foster")) return undefined;
  const unavailable = applicationUnavailable(settings);
  if (unavailable) {
    stderr.write(
      `${chalk.yellow(`Not asking about an application: the ${type} form ${unavailable}.`)}\n`,
    );
    return undefined;
  }
  return (await prompts.confirm({
    message: "Submit this person as an application for specific pets?",
    default: false,
  }))
    ? settings
    : undefined;
}

export async function promptForPersonCreate(
  prompts: PromptAdapter,
  deps: PersonPromptDeps,
): Promise<{ form: PersonForm; payload: Record<string, unknown> }> {
  const type =
    deps.type ??
    (await prompts.select({
      message: "Person type",
      choices: choicesFrom(PERSON_TYPES),
    }));
  const form = await deps.loadForm(type);
  const state: AskState = {
    kind: "person",
    current: {},
    mode: "create",
    payload: {
      type,
      name: (await prompts.input({ message: "Name", required: true })).trim(),
    },
    prompts,
  };
  const fields = form.fields.filter(({ key }) => key !== "name");
  for (const field of fields.filter((f) => f.required)) {
    await askField(field, state);
  }

  const application = await wantsApplication(prompts, type, form, deps.stderr);
  if (application) {
    state.payload.status = "pending";
    state.payload.application = await promptForApplication(
      prompts,
      type,
      deps,
      application,
    );
  } else if (!form.fields.some(({ key }) => key === "status")) {
    state.payload.status = await prompts.select({
      message: "Status",
      choices: choicesFrom(
        type === "adopter" ? ADOPTER_STATUSES : PERSON_STATUSES,
      ),
      default: "pending",
    });
  }

  await promptForFields(
    prompts,
    fields
      .filter(
        (field) => !field.required && !(application && field.key === "tags"),
      )
      .map((field) => fieldChoice(field, state)),
    "Add a field",
  );
  return { form, payload: state.payload };
}

export async function promptForPersonChanges(
  prompts: PromptAdapter,
  form: PersonForm,
  current: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const state: AskState = {
    kind: "person",
    current,
    mode: "update",
    payload: {},
    prompts,
  };
  await promptForFields(
    prompts,
    form.fields.map((field) => fieldChoice(field, state)),
    "Fields to change",
  );
  return state.payload;
}
