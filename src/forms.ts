import {
  type Form,
  type FormField,
  type FormOption,
  label,
  PET_SPECIES,
  PERSON_TYPES,
  PLACEMENT_FIELDS,
  placementContactErrors,
  type PawPlacerClient,
  type PersonType,
  type PersonForm,
  type PetForm,
} from "pawplacer-sdk";

import { UUID } from "./values";
import { CliUsageError } from "./errors";
import { humanize } from "./labels";
import {
  coerce,
  isReadOnly,
  notNullKeys,
  type RecordKind,
  requiredKeys,
  takesOptionLabels,
  writableWithoutForm,
} from "./records";
import { isRecord, splitList } from "./values";

export interface Schema extends Form {
  byKey: Map<string, FormField>;
}

export interface Change {
  field: string;
  from?: unknown;
  to: unknown;
}

type Values = Record<string, unknown>;
type Mode = "create" | "update";

const DATE = /^\d{4}-\d{2}-\d{2}/;
const NO_FIELDS: Form = { fields: [] };
const AGE_KEYS = ["age_years", "age_months"];

export const HOLD_STATUSES = ["hold", "stray"];

export function schemaOf(forms: readonly Form[]): Schema {
  const byKey = new Map<string, FormField>();
  for (const field of forms.flatMap((form) => form.fields)) {
    if (!byKey.has(field.key)) byKey.set(field.key, field);
  }
  return { fields: [...byKey.values()], byKey };
}

export function formName(form: PetForm | PersonForm): string {
  return "workspace" in form
    ? `${form.workspace.name} pet form`
    : `${humanize(form.type)} form`;
}

export function fieldTitle(field: FormField | undefined, key: string): string {
  const label = field?.label ?? humanize(key);
  const title = field?.deprecated ? `${label} (Deprecated)` : label;
  return field?.internal ? `${title} (Internal only)` : title;
}

export function isSettable(option: FormOption): boolean {
  return option.settable !== false;
}

export function optionsFor(
  field: FormField,
  species?: unknown,
): FormOption[] | undefined {
  if (field.options) return field.options;
  const known = PET_SPECIES.find((value) => value === species);
  return known && field.options_by_species?.[known];
}

function matchOption(
  options: readonly FormOption[],
  value: unknown,
): FormOption | undefined {
  if (typeof value !== "string") return undefined;
  const wanted = value.trim().toLowerCase();
  return (
    options.find((option) => option.value === value) ??
    options.find(
      (option) =>
        option.value.toLowerCase() === wanted ||
        option.label.toLowerCase() === wanted,
    )
  );
}

export function displayValue(
  form: Form | undefined,
  key: string,
  value: unknown,
): string | undefined {
  if (value === "") return undefined;
  const field = form?.fields.find((candidate) => candidate.key === key);
  if (field?.type === "photos" && Array.isArray(value)) {
    if (!value.length) return undefined;
    return value.length === 1 ? "1 photo" : `${value.length} photos`;
  }
  if (isRecord(value)) {
    return Object.keys(value).length ? JSON.stringify(value) : undefined;
  }
  return label(form ?? NO_FIELDS, key, value) ?? undefined;
}

function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0)
  );
}

function normalizeFor(
  field: FormField | undefined,
  value: unknown,
  species: unknown,
): unknown {
  if (isEmpty(value)) return null;
  if (!field) return typeof value === "string" ? value.trim() : value;
  const options = optionsFor(field, species);
  const key = (choice: unknown) =>
    (options && matchOption(options, choice)?.value) ??
    (typeof choice === "string" ? choice.trim() : choice);
  switch (field.type) {
    case "number":
    case "boolean":
      return coerce(field.type, value);
    case "date":
      return typeof value === "string" && DATE.test(value)
        ? value.slice(0, 10)
        : value;
    case "multi_select":
    case "photos":
      return (Array.isArray(value) ? value : [value]).map(key);
    default:
      return key(value);
  }
}

export function typeTextValues(
  payload: Values,
  textKeys: readonly string[],
  schema: Schema,
): void {
  for (const key of textKeys) {
    const field = schema.byKey.get(key);
    const value = payload[key];
    if (!field || typeof value !== "string") continue;
    if (field.type === "multi_select" || field.type === "photos") {
      payload[key] = splitList(value);
    } else if (field.type === "number" || field.type === "boolean") {
      payload[key] = coerce(field.type, value);
    }
  }
}

function valueProblem(
  field: FormField,
  value: unknown,
  species: unknown,
): string | undefined {
  if (isEmpty(value)) return undefined;
  if (
    field.key === "primary_veterinarian_id" &&
    !(typeof value === "string" && UUID.test(value.trim()))
  ) {
    return `${field.key} must be a valid UUID`;
  }
  const options = field.options;
  const items = Array.isArray(value) ? value : [value];
  if (options && (field.type === "select" || field.type === "multi_select")) {
    const matched = items.map((choice) => [
      choice,
      matchOption(options, choice),
    ]);
    const unknown = matched.filter(([, option]) => !option);
    if (unknown.length) {
      const allowed = options
        .filter(isSettable)
        .map((option) => option.value)
        .join(", ");
      return `${field.key}: ${unknown.map(([choice]) => JSON.stringify(choice)).join(", ")} isn't one of: ${allowed}`;
    }
    const unsettable = matched.find(
      ([, option]) => option && !isSettable(option),
    );
    if (unsettable) {
      return `${field.key}: ${JSON.stringify(unsettable[0])} can't be set through the API`;
    }
  }
  const normalized = normalizeFor(field, value, species);
  if (field.type === "number" && typeof normalized !== "number") {
    return `${field.key} must be a number`;
  }
  if (field.type === "boolean" && typeof normalized !== "boolean") {
    return `${field.key} must be true or false`;
  }
  if (field.type === "date" && !validDateInput(value)) {
    return `${field.key} must be a date like 2026-11-01`;
  }
  return undefined;
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

interface Check {
  current: Values;
  kind: RecordKind;
  mode: Mode;
  payload: Values;
  schema: Schema;
}

function missingFields(kind: RecordKind, keys: string[]): string {
  return `${humanize(kind)} is missing required fields: ${keys.join(", ")}`;
}

function keyProblem(
  key: string,
  value: unknown,
  { current, kind, mode, payload, schema }: Check,
): string | undefined {
  const field = schema.byKey.get(key);
  if (kind === "pet") {
    if (
      PLACEMENT_FIELDS.some((name) => name === key) &&
      (isRecord(value) || !field)
    )
      return undefined;
    if (key === "foster_start_date" && (isRecord(payload.foster) || !field))
      return undefined;
  }
  if (
    !field &&
    key === "outcome_date" &&
    kind === "pet" &&
    (isRecord(payload.adopter) || isRecord(payload.reclaim_owner))
  ) {
    if (!isEmpty(value) && !validDateInput(value))
      return "outcome_date must be a date like 2026-11-01";
    return undefined;
  }
  if (!field && !writableWithoutForm(kind, key, payload.type)) {
    return `${key} isn't a field on this form`;
  }
  if (kind === "pet" && key === "status_change_notes") {
    if (mode === "create") {
      return "status_change_notes can only be sent with a status change on an existing pet";
    }
    if (value !== null && !("status" in payload)) {
      return "status_change_notes is saved only with a status change: send status too";
    }
  }
  if (mode === "update" && isEmpty(value)) {
    if (field?.required) {
      return `${key} is required on this form, so it can't be cleared`;
    }
    if (notNullKeys(kind).includes(key) && !isEmpty(current[key])) {
      return `${key} can't be cleared`;
    }
  }
  return (
    field && valueProblem(field, value, payload.species ?? current.species)
  );
}

function agedByBirthday(changed: Map<string, unknown>, current: Values) {
  if (changed.has("birthday")) return changed.get("birthday") != null;
  if (!AGE_KEYS.some((key) => changed.has(key))) {
    return current.birthday != null;
  }
  return AGE_KEYS.some(
    (key) => (changed.has(key) ? changed.get(key) : current[key]) != null,
  );
}

export function placementField(
  statusField: FormField | undefined,
  status: unknown,
) {
  const option = matchOption(statusField?.options ?? [], status);
  return option && isSettable(option) ? option.person_field : undefined;
}

function validDateInput(value: unknown) {
  if (typeof value !== "string") return false;
  const text = value.trim();
  return (
    validDay(text.slice(0, 10)) &&
    /^(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:0\d|1[0-5])(?::?[0-5]\d)?)?)?$/.test(
      text.slice(10),
    )
  );
}

export function validDay(value: string) {
  if (!DATE.test(value) || value.startsWith("0000")) return false;
  const time = Date.parse(value);
  return (
    Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
  );
}

export async function prepareContactFields(
  client: PawPlacerClient,
  kind: RecordKind,
  body: Values,
  textKeys: readonly string[],
  dryRun: boolean,
) {
  const forms = new Map<PersonType, Schema>();
  async function prepare(pet: Values, path: string) {
    for (const key of PLACEMENT_FIELDS) {
      const contact = pet[key];
      if (!isRecord(contact) || "id" in contact) continue;
      const role = key === "reclaim_owner" ? contact.type : key;
      const type = PERSON_TYPES.find((value) => value === role);
      if (!type) continue;
      const keys = Object.keys(contact).filter(
        (k) => !writableWithoutForm("person", k, type),
      );
      const typed = keys.filter((k) => textKeys.includes(`${key}.${k}`));
      if (!keys.length || (!dryRun && !typed.length)) continue;
      const schema =
        forms.get(type) ?? schemaOf([await client.people.getForm(type)]);
      forms.set(type, schema);
      typeTextValues(contact, typed, schema);
      if (!dryRun) continue;
      for (const name of keys) {
        const field = schema.byKey.get(name);
        const problem = field
          ? valueProblem(field, contact[name], undefined)
          : `${name} isn't on the ${type} form. Run pawplacer people form ${type} to see available fields.`;
        if (problem) throw new CliUsageError(`${path}${key}.${problem}`);
      }
    }
  }
  if (kind === "pet") await prepare(body, "");
  else if (dryRun && Array.isArray(body.pets)) {
    for (const [i, link] of body.pets.entries()) {
      if (isRecord(link) && isRecord(link.create))
        await prepare(link.create, `pets[${i}].create.`);
    }
  }
}

function petRuleProblems({ current, mode, payload, schema }: Check) {
  const changed = new Map(
    mode === "create"
      ? Object.entries(payload)
      : changesFor(current, payload, schema).map(({ field, to }) => [
          field,
          to,
        ]),
  );
  const problems: string[] = [];
  if (
    !isEmpty(changed.get("declawed")) &&
    (payload.species ?? current.species) !== "cat"
  ) {
    problems.push("declawed is only available for cats");
  }
  const status = normalizeFor(
    schema.byKey.get("status"),
    changed.get("status") ?? current.status,
    payload.species ?? current.species,
  );
  const field = placementField(schema.byKey.get("status"), status);
  if (
    field === "adopter" &&
    changed.has("status") &&
    !isRecord(payload.adopter)
  ) {
    problems.push(
      "Adopted needs adopter.id or both adopter.name and adopter.email",
    );
  }
  for (const key of PLACEMENT_FIELDS) {
    const person = payload[key];
    if (!isRecord(person)) {
      if (person != null && !schema.byKey.has(key))
        problems.push(`${key} must be an object`);
      continue;
    }
    if (field !== key || (key !== "foster" && !changed.has("status"))) {
      problems.push(`${key} doesn't match this status change`);
    }
    const errors = placementContactErrors(key, person);
    for (const [name, error] of Object.entries(errors)) {
      problems.push(`${key}.${name} ${error}`);
    }
  }
  if (
    !isEmpty(payload.foster_start_date) &&
    (isRecord(payload.foster) || !schema.byKey.has("foster_start_date"))
  ) {
    if (!isRecord(payload.foster))
      problems.push("foster_start_date needs a foster");
    if (!validDateInput(payload.foster_start_date))
      problems.push("foster_start_date must be a date like 2026-11-01");
  }
  if (
    !isEmpty(changed.get("hold_until")) &&
    !HOLD_STATUSES.includes(String(status))
  ) {
    problems.push(
      "hold_until is saved only while the status is Hold or Stray: send a Hold or Stray status with it, or leave hold_until out",
    );
  }
  if (
    mode === "update" &&
    changed.has("age_category") &&
    agedByBirthday(changed, current)
  ) {
    problems.push(
      "age_category follows birthday: change birthday instead, or clear birthday in the same update",
    );
  }
  return problems;
}

function payloadProblems(check: Check): string[] {
  const { current, kind, mode, payload, schema } = check;
  const problems = Object.entries(payload).flatMap(([key, value]) => {
    if (isReadOnly(kind, key)) return [];
    if (mode === "update" && same(value, current[key])) return [];
    if (key === "status_change_notes" && value === null) return [];
    const problem = keyProblem(key, value, check);
    return problem ? [problem] : [];
  });
  if (kind === "pet") problems.push(...petRuleProblems(check));
  if (mode === "create") {
    const prescreen = kind === "person" && payload.prescreen === true;
    if (
      prescreen &&
      (payload.application != null ||
        (payload.status != null && payload.status !== "pending"))
    )
      problems.push(
        "A prescreen must be pending and cannot include an application",
      );
    const required = prescreen
      ? [...requiredKeys(kind), "email"]
      : [
          ...requiredKeys(kind),
          ...schema.fields
            .filter((field) => field.required)
            .map(({ key }) => key),
        ];
    const missing = [...new Set(required)].filter((key) =>
      isEmpty(payload[key]),
    );
    if (missing.length) {
      problems.push(missingFields(kind, missing));
    }
  }
  return problems;
}

export function changesFor(
  current: Values,
  payload: Values,
  schema: Schema,
): Change[] {
  const species = payload.species ?? current.species;
  return Object.entries(payload).flatMap(([field, to]): Change[] => {
    if (isReadOnly("pet", field)) return [];
    if (field === "status_change_notes" && to === null) return [];
    if ("birthday" in payload && /^age_(years|months)$/.test(field)) return [];
    if (same(to, current[field])) return [];
    const definition = schema.byKey.get(field);
    const next = normalizeFor(definition, to, species);
    if (!Object.hasOwn(current, field)) return [{ field, to: next }];
    const from = current[field] ?? null;
    return same(normalizeFor(definition, from, current.species), next)
      ? []
      : [{ field, from, to: next }];
  });
}

export function storedValues(
  kind: RecordKind,
  payload: Values,
  form: Form,
): Values {
  const schema = schemaOf([form]);
  return Object.fromEntries(
    Object.entries(payload).map(([key, value]) => {
      const options = takesOptionLabels(kind, key)
        ? schema.byKey.get(key)?.options
        : undefined;
      if (!options) return [key, value];
      const stored = (choice: unknown) =>
        matchOption(options, choice)?.value ?? choice;
      return [key, Array.isArray(value) ? value.map(stored) : stored(value)];
    }),
  );
}

function problemList(problems: string[]): string {
  return problems.map((problem) => `  - ${problem}`).join("\n");
}

export function requireCore(kind: RecordKind, payload: Values): void {
  const missing = requiredKeys(kind).filter((key) => isEmpty(payload[key]));
  if (missing.length) {
    throw new CliUsageError(`${missingFields(kind, missing)}.`);
  }
}

interface FormCheck {
  current?: Values;
  mode: Mode;
  newPetForm?: PetForm;
}

export function checkAgainstForm(
  kind: RecordKind,
  payload: Values,
  form: PetForm | PersonForm,
  { current = {}, mode, newPetForm }: FormCheck,
): void {
  const schema = schemaOf([form]);
  const problems = payloadProblems({ current, kind, mode, payload, schema });
  if (newPetForm && Array.isArray(payload.pets)) {
    const petSchema = schemaOf([newPetForm]);
    payload.pets.forEach((link, index) => {
      if (!isRecord(link) || !isRecord(link.create)) return;
      for (const problem of payloadProblems({
        current: {},
        kind: "pet",
        mode: "create",
        payload: link.create,
        schema: petSchema,
      })) {
        problems.push(`pets[${index}].create: ${problem}`);
      }
    });
  }
  if (problems.length) {
    throw new CliUsageError(
      `This ${kind} doesn't fit the ${formName(form)}:\n${problemList(problems)}`,
    );
  }
}
