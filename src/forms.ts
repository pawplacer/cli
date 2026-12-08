import {
  type Form,
  type FormField,
  type FormOption,
  label,
  PET_SPECIES,
  type PersonForm,
  type PetForm,
} from "pawplacer-sdk";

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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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
  const title = field?.label ?? humanize(key);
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
      return `${field.key}: ${JSON.stringify(unsettable[0])} can't be set through the API; record adoptions in PawPlacer`;
    }
  }
  const normalized = normalizeFor(field, value, species);
  if (field.type === "number" && typeof normalized !== "number") {
    return `${field.key} must be a number`;
  }
  if (field.type === "boolean" && typeof normalized !== "boolean") {
    return `${field.key} must be true or false`;
  }
  if (
    field.type === "date" &&
    (typeof normalized !== "string" || !DATE.test(normalized))
  ) {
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
  const status = normalizeFor(
    schema.byKey.get("status"),
    changed.get("status") ?? current.status,
    payload.species ?? current.species,
  );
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
    const required = [
      ...requiredKeys(kind),
      ...schema.fields.filter((field) => field.required).map(({ key }) => key),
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
