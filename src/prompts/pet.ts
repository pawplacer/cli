import type { FormField, PetForm, PetFormStatus } from "pawplacer-sdk";
import {
  type Choice,
  choicesFrom,
  humanize,
  PET_AGE_CATEGORIES,
  PET_COMPATIBILITIES,
  PET_HEALTH,
  PET_SEXES,
  PET_SIZES,
  PET_SPECIES,
  PET_TEMPERAMENTS,
} from "../constants";
import { CliUsageError } from "../errors";
import { type PromptAdapter, searchChoice, splitList } from "./adapter";
import {
  type CustomFieldOption,
  customFieldChoice,
  type FieldChoice,
  normalizeCustomFields,
  normalizeOptions,
  promptForCustomFieldsPayload,
  promptForFields,
} from "./custom-fields";

type Mode = "create" | "update";

const SKIP = Symbol("skip");
const NOT_SET = "__not_set__";
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

interface FieldContext {
  definition?: FormField;
  medicalOptions: CustomFieldOption[];
  species?: string;
  syncedFields: Map<string, FormField>;
  mode: Mode;
  statuses?: PetFormStatus[];
  supportedSpecies?: readonly string[];
  prompts: PromptAdapter;
}

interface PetField {
  ask: (context: FieldContext) => Promise<unknown>;
  key: string;
  label: string;
}

function clearMessage(label: string, mode: Mode) {
  return mode === "update" ? `${label} (leave blank to clear)` : label;
}

function text(
  key: string,
  label: string,
  options: { date?: boolean; required?: boolean } = {},
): PetField {
  return {
    key,
    label,
    ask: async ({ mode, prompts }) => {
      const message = options.required
        ? label
        : clearMessage(options.date ? `${label} (YYYY-MM-DD)` : label, mode);
      const value = (
        await prompts.input({
          message,
          required: options.required,
          validate: options.date
            ? (entry: string) =>
                !entry.trim() ||
                DATE_PATTERN.test(entry.trim()) ||
                "Use YYYY-MM-DD"
            : undefined,
        })
      ).trim();
      if (value) {
        return value;
      }
      return mode === "update" && !options.required ? "" : SKIP;
    },
  };
}

function list(key: string, label: string): PetField {
  return {
    key,
    label,
    ask: async (context) => {
      const { definition, mode, prompts, species } = context;
      if (definition?.options_by_species && species) {
        return multi(
          key,
          label,
          definition.options_by_species[species] ?? [],
        ).ask(context);
      }
      const values = splitList(
        await prompts.input({
          message: clearMessage(`${label}, comma-separated`, mode),
        }),
      );
      if (values.length) {
        return values;
      }
      return mode === "update" ? [] : SKIP;
    },
  };
}

function configuredChoices(
  field: FormField | undefined,
  defaults: readonly Choice[],
): Choice[] {
  const options = normalizeOptions(field?.options);
  if (!options.length) return [...defaults];
  const known = new Map(defaults.map((option) => [option.value, option.name]));
  const configured = options.flatMap(({ label, value }) =>
    typeof value === "string" && known.has(value)
      ? [
          {
            name:
              label === value ? (known.get(value) ?? humanize(value)) : label,
            value,
          },
        ]
      : [],
  );
  return configured.length ? configured : [...defaults];
}

function multi(key: string, label: string, values: readonly string[]) {
  return {
    key,
    label,
    ask: async ({ definition, mode, prompts, species }: FieldContext) => {
      const configured =
        definition?.options_by_species && species
          ? choicesFrom(definition.options_by_species[species] ?? [])
          : configuredChoices(definition, choicesFrom(values));
      if (!configured.length) return SKIP;
      const picked = await prompts.checkbox({
        message: definition?.label ?? label,
        choices: configured,
        required: definition?.required && mode === "create",
        pageSize: 15,
      });
      if (picked.length) {
        return picked;
      }
      return mode === "update" ? [] : SKIP;
    },
  } satisfies PetField;
}

function pick(
  key: string,
  label: string,
  choices: readonly Choice[],
  options: { optional?: boolean } = {},
): PetField {
  return {
    key,
    label,
    ask: async ({ definition, prompts }) => {
      const configured = configuredChoices(definition, choices);
      const value = await prompts.select({
        message: definition?.label ?? label,
        choices:
          options.optional && !definition?.required
            ? [...configured, { name: "Not set", value: NOT_SET }]
            : configured,
      });
      return value === NOT_SET ? SKIP : value;
    },
  };
}

function yesNo(key: string, label: string, defaultValue: boolean): PetField {
  return {
    key,
    label,
    ask: ({ prompts }) =>
      prompts.confirm({ message: label, default: defaultValue }),
  };
}

export async function selectPetStatus(
  prompts: PromptAdapter,
  statuses: PetFormStatus[] | undefined,
): Promise<PetFormStatus> {
  if (!statuses) {
    throw new CliUsageError(
      "Workspace statuses are unavailable. Try again once this server supports pet form statuses.",
    );
  }
  if (!statuses.length) {
    throw new CliUsageError("This workspace has no active pet statuses.");
  }
  const selected = await searchChoice(prompts, {
    message: "Status",
    choices: statuses.map((status) => ({
      name: status.label,
      value: status.id,
    })),
    default:
      statuses.find((status) => status.name === "available")?.id ??
      statuses[0].id,
    pageSize: 14,
  });
  const status = statuses.find(({ id }) => id === selected);
  if (!status) throw new CliUsageError("Choose a status from this workspace.");
  return status;
}

const statusField: PetField = {
  key: "status",
  label: "Status",
  ask: async ({ prompts, statuses }) =>
    (await selectPetStatus(prompts, statuses)).id,
};

const adoptionFeeField: PetField = {
  key: "adoption_fee",
  label: "Adoption fee",
  ask: async ({ prompts }) => {
    const value = await prompts.number({ message: "Adoption fee" });
    return typeof value === "number" && Number.isFinite(value) ? value : SKIP;
  },
};

const specialNeedsField: PetField = {
  key: "special_needs",
  label: "Medical conditions / special needs",
  ask: async (context) => {
    if (!context.medicalOptions.length) {
      return list("special_needs", "Medical conditions / special needs").ask(
        context,
      );
    }
    const picked = await context.prompts.checkbox({
      message: "Medical conditions / special needs",
      choices: context.medicalOptions.map((option) => ({
        name: option.label,
        value: typeof option.value === "string" ? option.value : option.label,
      })),
      pageSize: 12,
    });
    if (picked.length) {
      return picked;
    }
    return context.mode === "update" ? [] : SKIP;
  },
};

const speciesField: PetField = {
  key: "species",
  label: "Species",
  ask: ({ prompts, supportedSpecies, mode }) => {
    const choices =
      supportedSpecies === undefined
        ? PET_SPECIES
        : PET_SPECIES.filter(({ value }) => supportedSpecies.includes(value));
    if (!choices.length) {
      throw new CliUsageError(
        "This workspace has no species supported by the pet API.",
      );
    }
    if (choices.length === 1 && mode === "create") {
      return Promise.resolve(choices[0].value);
    }
    return prompts.select({ message: "Species", choices });
  },
};

const CORE_FIELDS: PetField[] = [
  text("name", "Pet name", { required: true }),
  speciesField,
  pick("age_category", "Age category", PET_AGE_CATEGORIES),
  pick("sex", "Sex", PET_SEXES),
  pick("size", "Size", PET_SIZES),
  statusField,
];

const BASIC_FIELDS: PetField[] = [
  pick("health", "Health", PET_HEALTH, { optional: true }),
  list("breed", "Breeds"),
  adoptionFeeField,
  text("description", "Description"),
];

const DETAIL_FIELDS: PetField[] = [
  list("color", "Colors"),
  text("age_years", "Age in years"),
  text("age_months", "Age in months"),
  text("age_birthday", "Birthday", { date: true }),
  yesNo("spayed", "Spayed/neutered?", false),
  text("microchip_id", "Microchip ID"),
  multi("good_with", "Good with", PET_COMPATIBILITIES),
  multi("bad_with", "Bad with", PET_COMPATIBILITIES),
  multi("temperaments", "Temperaments", PET_TEMPERAMENTS),
  specialNeedsField,
  list("image_urls", "Image URLs"),
  {
    key: "coat_length",
    label: "Coat length",
    ask: (context) => {
      const { definition, species } = context;
      if (definition?.options_by_species && species) {
        const choices = choicesFrom(
          definition.options_by_species[species] ?? [],
        );
        return choices.length
          ? pick("coat_length", "Coat length", choices, { optional: true }).ask(
              {
                ...context,
                definition: { ...definition, options: undefined },
              },
            )
          : Promise.resolve(SKIP);
      }
      return text("coat_length", "Coat length").ask(context);
    },
  },
  text("custom_id", "Custom ID"),
  text("intake_date", "Intake date", { date: true }),
  text("outcome_date", "Outcome date", { date: true }),
  text("weight", "Weight"),
  text("status_change_notes", "Status change notes"),
];

const OPTIONAL_FIELDS = [
  ...BASIC_FIELDS,
  ...DETAIL_FIELDS,
  yesNo("show_public", "Show publicly?", false),
];
const CUSTOM_FIELDS_KEY = "custom_field_data";

function fieldDefinition(
  field: PetField,
  syncedFields: Map<string, FormField>,
) {
  const column =
    field.key === "status"
      ? "custom_status_id"
      : field.key.startsWith("age_")
        ? "age"
        : field.key;
  return syncedFields.get(column);
}

async function collect(
  fields: PetField[],
  context: FieldContext,
  payload: Record<string, unknown>,
) {
  for (const field of fields) {
    const value = await field.ask({
      ...context,
      definition: fieldDefinition(field, context.syncedFields),
      species:
        typeof payload.species === "string" ? payload.species : context.species,
    });
    if (value !== SKIP) {
      payload[field.key] = value;
    }
  }
}

function petFieldChoice(
  field: PetField,
  context: FieldContext,
  payload: Record<string, unknown>,
  definition?: FormField,
): FieldChoice {
  const label =
    definition?.sync_to_column === field.key
      ? definition.label
      : field.label.replace(/\?$/, "");
  return {
    name: definition?.internal_only ? `${label} (Internal only)` : label,
    value: field.key,
    ask: () => collect([field], context, payload),
  };
}

function customFieldContext(form: PetForm) {
  const visibleFields = form.fields.filter((field) => !field.hidden);
  const syncedFields = new Map(
    visibleFields.flatMap((field) =>
      field.sync_to_column ? [[field.sync_to_column, field] as const] : [],
    ),
  );
  return {
    customFields: normalizeCustomFields(
      visibleFields.filter((field) => !field.sync_to_column),
      undefined,
      { includeInternal: true },
    ),
    syncedFields,
    medicalOptions: normalizeOptions(
      syncedFields.get("special_needs")?.options,
    ),
  };
}

function standardFieldChoices(
  fields: PetField[],
  syncedFields: Map<string, FormField>,
  context: FieldContext,
  payload: Record<string, unknown>,
): FieldChoice[] {
  return fields.flatMap((field) => {
    const definition = fieldDefinition(field, syncedFields);
    const species =
      typeof payload.species === "string" ? payload.species : context.species;
    if (
      definition?.options_by_species &&
      species &&
      !definition.options_by_species[species]?.length
    ) {
      return [];
    }
    const visible = field.key === "show_public" || definition !== undefined;
    if (!visible || (field.key === "status" && !context.statuses?.length))
      return [];
    return [petFieldChoice(field, context, payload, definition)];
  });
}

export async function promptForPetCreate(
  prompts: PromptAdapter,
  loadForm: () => Promise<PetForm>,
  onWaiting: () => void,
): Promise<{
  form: PetForm;
  payload: Record<string, unknown>;
}> {
  const firstAnswer = prompts.input({ message: "Pet name", required: true });
  let ready = false;
  const loading = loadForm()
    .then(
      (form) => ({ form }),
      (error: unknown) => ({ error }),
    )
    .finally(() => {
      ready = true;
    });
  const payload: Record<string, unknown> = { name: (await firstAnswer).trim() };

  if (!ready) onWaiting();
  const result = await loading;
  if ("error" in result) throw result.error;
  const { form } = result;
  const { customFields, syncedFields, medicalOptions } =
    customFieldContext(form);
  const context: FieldContext = {
    medicalOptions,
    mode: "create",
    prompts,
    syncedFields,
    statuses: form.statuses,
    supportedSpecies: form.supported_species,
  };
  await collect(CORE_FIELDS.slice(1), context, payload);
  payload.show_public = false;

  const customFieldData = await promptForCustomFieldsPayload(
    prompts,
    customFields.filter((field) => field.required),
  );
  await promptForFields(
    prompts,
    [
      ...standardFieldChoices(OPTIONAL_FIELDS, syncedFields, context, payload),
      ...customFields
        .filter((field) => !field.required)
        .map((field) => customFieldChoice(prompts, field, customFieldData)),
    ],
    "Add a field",
  );
  if (Object.keys(customFieldData).length) {
    payload[CUSTOM_FIELDS_KEY] = customFieldData;
  }
  return { form, payload };
}

export async function promptForPetUpdate(
  prompts: PromptAdapter,
  loadForm: () => Promise<PetForm>,
  {
    allowNoChange = false,
    species,
  }: { allowNoChange?: boolean; species?: string } = {},
): Promise<Record<string, unknown>> {
  const form = await loadForm();
  const { customFields, syncedFields, medicalOptions } =
    customFieldContext(form);
  const context: FieldContext = {
    medicalOptions,
    mode: "update",
    prompts,
    species,
    syncedFields,
    statuses: form.statuses,
    supportedSpecies: form.supported_species,
  };
  const payload: Record<string, unknown> = {};
  const customFieldData: Record<string, unknown> = {};
  await promptForFields(
    prompts,
    [
      ...standardFieldChoices(
        [...CORE_FIELDS, ...OPTIONAL_FIELDS],
        syncedFields,
        context,
        payload,
      ),
      ...customFields.map((field) =>
        customFieldChoice(
          prompts,
          { ...field, required: false },
          customFieldData,
        ),
      ),
    ],
    "Fields to update",
  );
  if (Object.keys(customFieldData).length) {
    payload[CUSTOM_FIELDS_KEY] = customFieldData;
  }
  if (!allowNoChange && !Object.keys(payload).length) {
    throw new CliUsageError("Select at least one field to update.");
  }
  return payload;
}
