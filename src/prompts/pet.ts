import {
  PET_AGE_CATEGORIES,
  PET_COMPATIBILITIES,
  PET_HEALTH_STATUSES,
  PET_SEXES,
  PET_SIZES,
  PET_SPECIES,
  PET_TEMPERAMENTS,
  type PetForm,
  type PetFormStatus,
} from "pawplacer-sdk";
import { CliUsageError } from "../errors";
import { fieldLabel, syncedFields } from "../form-fields";
import { type Choice, choicesFrom } from "../labels";
import { type PromptAdapter, searchChoice, splitList } from "./adapter";
import {
  type CustomField,
  customFieldChoice,
  type FieldChoice,
  promptableFields,
  promptForFields,
} from "./custom-fields";

type Mode = "create" | "update";
type Values = Record<string, unknown>;

const SKIP = Symbol("skip");
const NOT_SET = "__not_set__";
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const HOLD_STATUS_NAME = /^(hold|stray)(_system_[0-9a-f]+)?$/;
const CUSTOM_FIELDS_KEY = "custom_field_data";

interface PromptState {
  current: Values;
  form: PetForm;
  mode: Mode;
  payload: Values;
  prompts: PromptAdapter;
  synced: Map<string, CustomField>;
}

interface FieldContext extends PromptState {
  definition?: CustomField;
}

interface PetField {
  ask: (context: FieldContext) => Promise<unknown>;
  column?: string;
  key: string;
  label: string;
  offered?: (context: FieldContext) => boolean;
  pickerName?: (state: PromptState) => string;
}

function column(field: PetField): string {
  return field.column ?? field.key;
}

function selectedSpecies(state: PromptState): string | undefined {
  const species = state.payload.species ?? state.current.species;
  return typeof species === "string" && species ? species : undefined;
}

function speciesOptions(
  definition: CustomField | undefined,
  species: string | undefined,
): string[] | undefined {
  return definition?.options_by_species && species
    ? (definition.options_by_species[species] ?? [])
    : undefined;
}

function isRequired(context: FieldContext): boolean {
  return context.definition?.required === true;
}

function previous(context: FieldContext, key: string): unknown {
  return context.mode === "update" ? context.current[key] : undefined;
}

function previousText(context: FieldContext, key: string): string | undefined {
  const value = previous(context, key);
  if (typeof value === "number") return String(value);
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function previousList(
  context: FieldContext,
  key: string,
): string[] | undefined {
  const value = previous(context, key);
  return Array.isArray(value) && value.length
    ? value.filter((item): item is string => typeof item === "string")
    : undefined;
}

function promptMessage(
  label: string,
  context: FieldContext,
  keep: boolean,
  current: unknown,
): string {
  if (context.mode === "create" || keep) return label;
  return current === undefined
    ? `${label} (leave blank to clear)`
    : `${label} (Backspace then Enter to clear)`;
}

function blankAnswer(context: FieldContext, keep: boolean, cleared: unknown) {
  return context.mode === "update" && !keep ? cleared : SKIP;
}

function listAnswer(
  values: string[],
  context: FieldContext,
  keep: boolean,
  current: string[] | undefined,
): unknown {
  if (
    current?.length === values.length &&
    values.every((value) => current.includes(value))
  ) {
    return SKIP;
  }
  return values.length ? values : blankAnswer(context, keep, []);
}

function text(
  key: string,
  label: string,
  options: { clearable?: boolean; date?: boolean; required?: boolean } = {},
): PetField {
  return {
    key,
    label,
    ask: async (context) => {
      const required = options.required === true || isRequired(context);
      const keep = required || options.clearable === false;
      const current = previousText(context, key);
      const value = (
        await context.prompts.input({
          message: promptMessage(
            options.date ? `${label} (YYYY-MM-DD)` : label,
            context,
            keep,
            current,
          ),
          default: current,
          required: required && context.mode === "create",
          validate: options.date
            ? (entry: string) =>
                !entry.trim() ||
                entry.trim() === current ||
                DATE_PATTERN.test(entry.trim()) ||
                "Use YYYY-MM-DD"
            : undefined,
        })
      ).trim();
      if (value === current) return SKIP;
      return value || blankAnswer(context, keep, "");
    },
  };
}

function commaList(key: string, label: string): PetField {
  return {
    key,
    label,
    ask: async (context) => {
      const required = isRequired(context);
      const current = previousList(context, key);
      const values = splitList(
        await context.prompts.input({
          message: promptMessage(
            `${label}, comma-separated`,
            context,
            required,
            current,
          ),
          default: current?.join(", "),
          required: required && context.mode === "create",
        }),
      );
      return listAnswer(values, context, required, current);
    },
  };
}

function checklist(
  key: string,
  label: string,
  choicesFor: (context: FieldContext) => Choice[],
): PetField {
  return {
    key,
    label,
    ask: async (context) => {
      const choices = choicesFor(context);
      if (!choices.length) return SKIP;
      const required = isRequired(context);
      const current = previousList(context, key);
      const picked = await context.prompts.checkbox({
        message: context.definition?.label ?? label,
        choices: current
          ? choices.map((choice) => ({
              ...choice,
              checked: current.includes(choice.value),
            }))
          : choices,
        required: required && context.mode === "create",
        pageSize: 15,
      });
      return listAnswer(picked, context, required, current);
    },
  };
}

function configuredChoices(
  field: CustomField | undefined,
  defaults: readonly Choice[],
): Choice[] {
  const names = new Map(defaults.map(({ name, value }) => [value, name]));
  const configured = (field?.choices ?? []).flatMap(({ value }) => {
    const name = names.get(value);
    return name === undefined ? [] : [{ name, value }];
  });
  return configured.length ? configured : [...defaults];
}

function speciesChoices(context: FieldContext, defaults: readonly Choice[]) {
  const options = speciesOptions(context.definition, selectedSpecies(context));
  return options
    ? choicesFrom(options)
    : configuredChoices(context.definition, defaults);
}

function multi(key: string, label: string, values: readonly string[]) {
  return checklist(key, label, (context) =>
    speciesChoices(context, choicesFrom(values)),
  );
}

function withOptionsOr(
  hasOptions: (context: FieldContext) => boolean,
  withOptions: PetField,
  withoutOptions: PetField,
): PetField {
  return {
    ...withoutOptions,
    ask: (context) =>
      (hasOptions(context) ? withOptions : withoutOptions).ask(context),
  };
}

function hasSpeciesOptions(context: FieldContext): boolean {
  return !!speciesOptions(context.definition, selectedSpecies(context))?.length;
}

function list(key: string, label: string): PetField {
  return withOptionsOr(
    hasSpeciesOptions,
    multi(key, label, []),
    commaList(key, label),
  );
}

function pick(
  key: string,
  label: string,
  choices: readonly Choice[],
  options: { column?: string; optional?: boolean } = {},
): PetField {
  return {
    key,
    label,
    column: options.column,
    ask: async (context) => {
      const configured = speciesChoices(context, choices);
      if (!configured.length) return SKIP;
      const current = previousText(context, key);
      const value = await context.prompts.select({
        message: context.definition?.label ?? label,
        choices:
          options.optional && !isRequired(context)
            ? [...configured, { name: "Not set", value: NOT_SET }]
            : configured,
        default: current,
      });
      return value === NOT_SET || value === current ? SKIP : value;
    },
  };
}

function yesNo(key: string, label: string): PetField {
  return {
    key,
    label,
    ask: async (context) => {
      const current = previous(context, key);
      const value = await context.prompts.confirm({
        message: label,
        default: current === true,
      });
      return value === current ? SKIP : value;
    },
  };
}

function findStatus(
  statuses: PetFormStatus[],
  value: unknown,
): PetFormStatus | undefined {
  return statuses.find(
    ({ id, label, name }) => value === id || value === label || value === name,
  );
}

export async function selectPetStatus(
  prompts: PromptAdapter,
  statuses: PetFormStatus[],
  preferred?: PetFormStatus,
): Promise<PetFormStatus> {
  if (!statuses.length) {
    throw new CliUsageError("This workspace has no active pet statuses.");
  }
  return searchChoice(prompts, {
    message: "Status",
    choices: statuses.map((status) => ({ name: status.label, value: status })),
    default: preferred ?? findStatus(statuses, "available") ?? statuses[0],
    pageSize: 14,
  });
}

function isHoldStatus(context: FieldContext): boolean {
  const status = findStatus(
    context.form.statuses,
    context.payload.status ?? context.current.status,
  );
  return HOLD_STATUS_NAME.test(status?.name ?? "");
}

const statusField: PetField = {
  key: "status",
  column: "custom_status_id",
  label: "Status",
  ask: async (context) => {
    const { statuses } = context.form;
    const current = findStatus(statuses, previous(context, "status"));
    const status = await selectPetStatus(context.prompts, statuses, current);
    return status === current ? SKIP : status.id;
  },
};

const adoptionFeeField: PetField = {
  key: "adoption_fee",
  label: "Adoption fee",
  ask: async (context) => {
    const required = isRequired(context);
    const current = previousText(context, "adoption_fee");
    const fee = current === undefined ? undefined : Number(current);
    const value = await context.prompts.number({
      message: promptMessage("Adoption fee", context, required, current),
      default: Number.isFinite(fee) ? fee : undefined,
      required: required && context.mode === "create",
      step: "any",
    });
    if (value === undefined) return blankAnswer(context, required, "");
    return value === fee ? SKIP : value;
  },
};

const SPECIAL_NEEDS_LABEL = "Medical conditions / special needs";
const specialNeedsField = withOptionsOr(
  ({ definition }) => !!definition?.choices.length,
  checklist(
    "special_needs",
    SPECIAL_NEEDS_LABEL,
    ({ definition }) => definition?.choices ?? [],
  ),
  commaList("special_needs", SPECIAL_NEEDS_LABEL),
);

const speciesField: PetField = {
  key: "species",
  label: "Species",
  ask: async (context) => {
    const { form, mode, prompts } = context;
    const choices = choicesFrom(
      PET_SPECIES.filter((species) => form.supported_species.includes(species)),
    );
    if (!choices.length) {
      throw new CliUsageError(
        "This workspace has no species supported by the pet API.",
      );
    }
    if (choices.length === 1 && mode === "create") return choices[0].value;
    const current = choices.find(
      ({ value }) => value === previous(context, "species"),
    )?.value;
    const value = await prompts.select({
      message: "Species",
      choices,
      default: current,
    });
    return value === current ? SKIP : value;
  },
};

function isPublic(state: PromptState): boolean {
  return (state.payload.show_public ?? state.current.show_public) === true;
}

const showPublicField: PetField = {
  key: "show_public",
  label: "Show publicly",
  pickerName: (state) => (isPublic(state) ? "Make private" : "Show publicly"),
  ask: async (context) => !isPublic(context),
};

const nameField = text("name", "Pet name", { required: true });
const sizeField = pick("size", "Size", choicesFrom(PET_SIZES));

const ageCategoryField = pick(
  "age_category",
  "Age category",
  choicesFrom(PET_AGE_CATEGORIES),
  { column: "age" },
);
const sexField = pick("sex", "Sex", choicesFrom(PET_SEXES));

const PROFILE_FIELDS = [speciesField, ageCategoryField, sexField, statusField];

const CORE_FIELDS = [
  nameField,
  speciesField,
  ageCategoryField,
  sexField,
  sizeField,
  statusField,
];

const CORE_COLUMNS = new Set([nameField, ...PROFILE_FIELDS].map(column));

const BASIC_FIELDS: PetField[] = [
  pick("health", "Health", choicesFrom(PET_HEALTH_STATUSES), {
    optional: true,
  }),
  list("breed", "Breeds"),
  adoptionFeeField,
  text("description", "Description"),
];

const DETAIL_FIELDS: PetField[] = [
  text("alternative_names", "Alternative names"),
  list("color", "Colors"),
  { ...text("age_years", "Age in years", { clearable: false }), column: "age" },
  {
    ...text("age_months", "Age in months", { clearable: false }),
    column: "age",
  },
  { ...text("age_birthday", "Birthday", { date: true }), column: "age" },
  yesNo("spayed", "Spayed/neutered?"),
  text("microchip_id", "Microchip ID"),
  multi("good_with", "Good with", PET_COMPATIBILITIES),
  multi("bad_with", "Bad with", PET_COMPATIBILITIES),
  multi("temperaments", "Temperaments", PET_TEMPERAMENTS),
  {
    ...checklist("tags", "Tags", ({ definition }) => definition?.choices ?? []),
    column: "tag_ids",
    offered: ({ definition }) => !!definition?.choices.length,
  },
  specialNeedsField,
  list("image_urls", "Image URLs"),
  withOptionsOr(
    hasSpeciesOptions,
    pick("coat_length", "Coat length", [], { optional: true }),
    text("coat_length", "Coat length"),
  ),
  text("custom_id", "Custom ID"),
  text("intake_date", "Intake date", { date: true }),
  text("outcome_date", "Outcome date", { date: true }),
  {
    ...text("hold_until", "Hold until", { date: true }),
    offered: isHoldStatus,
  },
  text("weight", "Weight"),
  text("status_change_notes", "Status change notes"),
];

const OPTIONAL_FIELDS: PetField[] = [
  ...BASIC_FIELDS,
  ...DETAIL_FIELDS,
  showPublicField,
];

const STANDARD_BY_COLUMN = new Map(
  [sizeField, ...BASIC_FIELDS, ...DETAIL_FIELDS]
    .filter((field) => !CORE_COLUMNS.has(column(field)))
    .map((field) => [column(field), field]),
);

function fieldContext(field: PetField, state: PromptState): FieldContext {
  return { ...state, definition: state.synced.get(column(field)) };
}

function isOffered(field: PetField, state: PromptState): boolean {
  return field.offered?.(fieldContext(field, state)) ?? true;
}

async function askField(field: PetField, state: PromptState): Promise<void> {
  const value = await field.ask(fieldContext(field, state));
  if (value !== SKIP) state.payload[field.key] = value;
}

function petFieldChoice(field: PetField, state: PromptState): FieldChoice {
  const definition = state.synced.get(column(field));
  const label =
    field.pickerName?.(state) ??
    (definition?.sync_to_column === field.key
      ? definition.label
      : field.label.replace(/\?$/, ""));
  return {
    name: fieldLabel(label, definition),
    value: field.key,
    ask: () => askField(field, state),
    when: () => isOffered(field, state),
  };
}

function standardFieldChoices(
  fields: PetField[],
  state: PromptState,
  offerUnconfigured = false,
): FieldChoice[] {
  const species = selectedSpecies(state);
  return fields.flatMap((field) => {
    const definition = state.synced.get(column(field));
    if (speciesOptions(definition, species)?.length === 0) return [];
    if (field === statusField && !state.form.statuses.length) return [];
    if (!offerUnconfigured && !definition && field !== showPublicField) {
      return [];
    }
    return [petFieldChoice(field, state)];
  });
}

function promptState(
  prompts: PromptAdapter,
  form: PetForm,
  mode: Mode,
  current: Values,
) {
  const fields = promptableFields(form.fields, { includeInternal: true });
  const state: PromptState = {
    current,
    form,
    mode,
    payload: {},
    prompts,
    synced: syncedFields(fields),
  };
  return { fields, state };
}

export async function promptForPetCreate(
  prompts: PromptAdapter,
  loadForm: () => Promise<PetForm>,
  onWaiting: () => void,
): Promise<{
  form: PetForm;
  payload: Values;
}> {
  const firstAnswer = prompts.input({
    message: nameField.label,
    required: true,
  });
  let ready = false;
  const loading = loadForm()
    .then(
      (form) => ({ form }),
      (error: unknown) => ({ error }),
    )
    .finally(() => {
      ready = true;
    });
  const name = (await firstAnswer).trim();

  if (!ready) onWaiting();
  const result = await loading;
  if ("error" in result) throw result.error;
  const { form } = result;
  const { fields, state } = promptState(prompts, form, "create", {});
  const { payload } = state;
  payload.name = name;
  for (const field of PROFILE_FIELDS) await askField(field, state);
  payload.show_public = false;

  const customAnswers: Values = {};
  const askedUpFront = new Set<PetField>();
  for (const field of fields.filter(({ required }) => required)) {
    if (!field.sync_to_column) {
      await customFieldChoice(prompts, field, customAnswers).ask();
      continue;
    }
    const standard = STANDARD_BY_COLUMN.get(field.sync_to_column);
    if (standard && !askedUpFront.has(standard) && isOffered(standard, state)) {
      askedUpFront.add(standard);
      await askField(standard, state);
    }
  }

  await promptForFields(
    prompts,
    [
      ...standardFieldChoices(
        [sizeField, ...OPTIONAL_FIELDS].filter(
          (field) => !askedUpFront.has(field),
        ),
        state,
      ),
      ...fields
        .filter((field) => !field.sync_to_column && !field.required)
        .map((field) => customFieldChoice(prompts, field, customAnswers)),
    ],
    "Add a field",
  );
  if (Object.keys(customAnswers).length) {
    payload[CUSTOM_FIELDS_KEY] = customAnswers;
  }
  return { form, payload };
}

export async function promptForPetUpdate(
  prompts: PromptAdapter,
  form: PetForm,
  {
    allowNoChange = false,
    current,
  }: { allowNoChange?: boolean; current: Values },
): Promise<Values> {
  const { fields, state } = promptState(prompts, form, "update", current);
  const customAnswers: Values = {};
  await promptForFields(
    prompts,
    [
      ...standardFieldChoices(CORE_FIELDS, state, true),
      ...standardFieldChoices(OPTIONAL_FIELDS, state),
      ...fields
        .filter((field) => !field.sync_to_column)
        .map((field) =>
          customFieldChoice(
            prompts,
            { ...field, required: false },
            customAnswers,
          ),
        ),
    ],
    "Fields to update",
  );
  const { payload } = state;
  if (Object.keys(customAnswers).length) {
    payload[CUSTOM_FIELDS_KEY] = customAnswers;
  }
  if (!allowNoChange && !Object.keys(payload).length) {
    throw new CliUsageError("Nothing changed, so there's nothing to update.");
  }
  return payload;
}
