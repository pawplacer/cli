import {
  type Form,
  type FormField,
  type FormOption,
  label,
  PET_SPECIES,
  type PersonForm,
  type PetForm,
} from "pawplacer-sdk";

import { humanize } from "./labels";
import {
  coerce,
  isReadOnly,
  type RecordKind,
  takesOptionLabels,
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

const DATE = /^\d{4}-\d{2}-\d{2}/;
const NO_FIELDS: Form = { fields: [] };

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

export function matchOption(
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

export function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0)
  );
}

export function normalizeFor(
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

export function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

/** The contact a status asks for, such as `adopter` for Adopted. */
export function placementField(form: Form, status: unknown) {
  const field = form.fields.find(({ key }) => key === "status");
  const option = matchOption(field?.options ?? [], status);
  return option && isSettable(option) ? option.person_field : undefined;
}

export function validDay(value: string) {
  if (!DATE.test(value) || value.startsWith("0000")) return false;
  const time = Date.parse(value);
  return (
    Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
  );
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
