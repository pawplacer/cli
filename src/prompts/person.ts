import chalk from "chalk";
import {
  type ApplicationFormSettings,
  type ContractResponse,
  type FormField,
  PERSON_CREATE_STATUSES,
  PERSON_TYPES,
  type PersonForm,
  type PersonType,
} from "pawplacer-sdk";
import { CliUsageError } from "../errors";
import { choicesFrom, humanize } from "../labels";
import type { Writable } from "../output";
import { type PromptAdapter, splitList } from "./adapter";
import {
  type FieldChoice,
  promptableFields,
  promptForCustomFieldsPayload,
} from "./custom-fields";

const VOLUNTEER_LIST_FIELDS = [
  ["skills", "Skills"],
  ["interests", "Interests"],
  ["preferred_roles", "Preferred roles"],
  ["languages", "Languages"],
] as const;

const PERSON_COLUMN_NAMES = new Set([
  "address",
  "capacity",
  "email",
  "email address",
  "foster capacity",
  "full name",
  "name",
  "phone",
  "phone number",
  "status",
]);

export interface PersonPromptDeps {
  loadContract: (type: PersonType) => Promise<ContractResponse>;
  loadForm: (type: PersonType) => Promise<PersonForm>;
  stderr: Writable;
}

function askedSeparately(field: FormField): boolean {
  return (
    !!field.sync_to_column ||
    [field.field_key, field.label].some((name) =>
      PERSON_COLUMN_NAMES.has(humanize(name).toLowerCase()),
    )
  );
}

function tagsChoices(
  prompts: PromptAdapter,
  form: PersonForm,
  payload: Record<string, unknown>,
): FieldChoice[] {
  const [field] = promptableFields(
    form.fields.filter(({ sync_to_column }) => sync_to_column === "tag_ids"),
  );
  if (!field?.choices.length) return [];
  return [
    {
      name: field.label,
      value: "tags",
      ask: async () => {
        const tags = await prompts.checkbox({
          message: field.label,
          choices: field.choices,
          pageSize: 15,
        });
        if (tags.length) payload.tags = tags;
      },
    },
  ];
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
  type: "adopter" | "foster",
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
  type: "adopter" | "foster",
  deps: PersonPromptDeps,
  form: ApplicationFormSettings,
) {
  if (form.terms_required) await acceptContract(prompts, type, deps);
  const petIds = splitList(
    await prompts.input({
      message:
        form.max_pets === 1
          ? "PawPlacer pet ID"
          : `PawPlacer pet IDs, comma-separated (up to ${form.max_pets})`,
      required: true,
    }),
  );
  if (petIds.length > form.max_pets) {
    throw new CliUsageError(
      form.max_pets === 1
        ? "This form accepts one pet ID."
        : `This form accepts up to ${form.max_pets} pet IDs.`,
    );
  }
  return {
    pet_ids: petIds,
    template_id: form.template_id,
    ...(form.terms_required && { terms_accepted: true }),
  };
}

export async function promptForPersonCreate(
  prompts: PromptAdapter,
  deps: PersonPromptDeps,
): Promise<Record<string, unknown>> {
  const type = await prompts.select({
    message: "Person type",
    choices: choicesFrom(PERSON_TYPES),
  });
  const form = await deps.loadForm(type);
  const customFields = promptableFields(
    form.fields.filter((field) => !askedSeparately(field)),
  );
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

  const settings =
    type === "adopter" || type === "foster" ? form.application : undefined;
  const unavailable = settings && applicationUnavailable(settings);
  if (unavailable) {
    deps.stderr.write(
      `${chalk.yellow(`Not asking about an application: the ${type} form ${unavailable}.`)}\n`,
    );
  }
  if (
    (type === "adopter" || type === "foster") &&
    settings &&
    !unavailable &&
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
    payload.application ? [] : tagsChoices(prompts, form, payload),
  );
  if (Object.keys(customFieldData).length) {
    payload.custom_field_data = customFieldData;
  }
  return payload;
}
