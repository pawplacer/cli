import chalk from "chalk";
import type {
  ApplicationFormSettings,
  ContractType,
  PersonForm,
  PersonType,
} from "pawplacer-sdk";

import {
  choicesFrom,
  humanize,
  PERSON_CREATE_STATUSES,
  PERSON_TYPES,
} from "../constants";
import { CliUsageError } from "../errors";
import type { Writable } from "../output";
import { type PromptAdapter, splitList } from "./adapter";
import {
  isPersonColumnField,
  isRecord,
  normalizeCustomFields,
  optionLabel,
  promptForCustomFieldsPayload,
} from "./custom-fields";

const VOLUNTEER_LIST_FIELDS = [
  ["skills", "Skills"],
  ["interests", "Interests"],
  ["preferred_roles", "Preferred roles"],
  ["languages", "Languages"],
] as const;

export interface PersonPromptDeps {
  loadContract: (type: ContractType) => Promise<unknown>;
  loadForm: (type: PersonType) => Promise<PersonForm>;
  stderr: Writable;
}

export function personTypeChoices() {
  return PERSON_TYPES.map((value) => ({ name: humanize(value), value }));
}

async function promptForApplication(
  prompts: PromptAdapter,
  type: "adopter" | "foster",
  deps: PersonPromptDeps,
  form: ApplicationFormSettings,
) {
  const petIds = splitList(
    await prompts.input({
      message:
        form.max_pets === 1
          ? "PawPlacer pet ID"
          : `PawPlacer pet IDs, comma-separated (up to ${form.max_pets})`,
      required: true,
    }),
  ).map((id) => id.toLowerCase());
  if (petIds.length < 1 || petIds.length > form.max_pets) {
    throw new CliUsageError(
      form.max_pets === 1
        ? "This form accepts one pet ID."
        : `This form accepts up to ${form.max_pets} pet IDs.`,
    );
  }
  if (new Set(petIds).size !== petIds.length) {
    throw new CliUsageError("Application pet IDs must be unique.");
  }

  const application = { pet_ids: petIds, template_id: form.template_id };
  if (!form.terms_required) return application;

  const contract = await deps.loadContract(type);
  const content = isRecord(contract) ? optionLabel(contract.content) : "";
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
  return { ...application, terms_accepted: true };
}

export async function promptForPersonCreate(
  prompts: PromptAdapter,
  deps: PersonPromptDeps,
): Promise<Record<string, unknown>> {
  const type = await prompts.select({
    message: "Person type",
    choices: personTypeChoices(),
  });
  const form = await deps.loadForm(type);
  const customFields = normalizeCustomFields(form.fields, isPersonColumnField);
  const payload: Record<string, unknown> = {
    type,
    name: (await prompts.input({ message: "Name", required: true })).trim(),
  };

  for (const [field, label] of [
    ["email", "Email"],
    ["phone", "Phone"],
    ["address", "Address"],
  ] as const) {
    const value = (await prompts.input({ message: label })).trim();
    if (value) {
      payload[field] = value;
    }
  }

  const settings = form.application;
  if (
    (type === "adopter" || type === "foster") &&
    settings?.enabled &&
    settings.pet_selection_enabled &&
    (await prompts.confirm({
      message: "Submit this person as an application for specific pets?",
      default: false,
    }))
  ) {
    payload.status = "pending";
    payload.application = await promptForApplication(
      prompts,
      type,
      deps,
      settings,
    );
  } else {
    payload.status = await prompts.select({
      message: "Status",
      choices: choicesFrom(
        PERSON_CREATE_STATUSES.filter(
          (status) => type !== "adopter" || status !== "training",
        ),
      ),
      default: type === "adopter" ? "active" : "pending",
    });
  }

  if (type === "foster") {
    const capacity = await prompts.number({ message: "Foster capacity" });
    if (typeof capacity === "number" && Number.isFinite(capacity)) {
      payload.capacity = capacity;
    }
  }

  if (type === "volunteer") {
    for (const [field, label] of VOLUNTEER_LIST_FIELDS) {
      const values = splitList(
        await prompts.input({ message: `${label}, comma-separated` }),
      );
      if (values.length) {
        payload[field] = values;
      }
    }
  }

  const customFieldData = await promptForCustomFieldsPayload(
    prompts,
    customFields,
  );
  if (Object.keys(customFieldData).length) {
    payload.custom_field_data = customFieldData;
  }
  return payload;
}
