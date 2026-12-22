import {
  PERSON_STATUSES,
  PERSON_TYPES,
  PET_AGE_CATEGORIES,
  PET_HEALTH,
  PET_LISTING_FIELDS,
  PET_SEXES,
  PET_SIZES,
  PET_SPECIES,
  type PersonType,
  PLACEMENT_FIELDS,
} from "pawplacer-sdk";

import { isRecord } from "./values";

export type RecordKind = "pet" | "person";

type ValueKind = "text" | "number" | "boolean" | "list";

interface KeySpec {
  value: ValueKind;
  choices?: readonly string[];
  formless?: boolean;
  internal?: boolean;
  labels?: boolean;
  notNull?: boolean;
  readOnly?: boolean;
  required?: boolean;
  system?: boolean;
  types?: readonly PersonType[];
}

const text: KeySpec = { value: "text" };
const list: KeySpec = { value: "list" };
const labeledList: KeySpec = { value: "list", labels: true };
const internalText: KeySpec = {
  value: "text",
  formless: true,
  internal: true,
  system: true,
};
const readOnly = (value: ValueKind): KeySpec => ({
  value,
  readOnly: true,
  system: true,
});
const core = (choices?: readonly string[]): KeySpec => ({
  value: "text",
  choices,
  formless: true,
  labels: choices !== undefined,
  notNull: true,
  required: true,
});

const PET: Record<string, KeySpec> = {
  id: readOnly("text"),
  name: core(),
  alternative_names: text,
  species: core(PET_SPECIES),
  sex: core(PET_SEXES),
  age_category: core(PET_AGE_CATEGORIES),
  birthday: { value: "text", formless: true },
  birthday_estimated: readOnly("boolean"),
  age_years: { value: "number", formless: true },
  age_months: { value: "number", formless: true },
  size: { value: "text", choices: PET_SIZES, labels: true },
  weight: text,
  breed: list,
  color: list,
  coat_length: text,
  photos: list,
  status: { ...core(), labels: true },
  status_change_notes: { value: "text", formless: true, system: true },
  spayed: { value: "boolean" },
  microchip_id: text,
  primary_veterinarian_id: text,
  health: { value: "text", choices: PET_HEALTH, labels: true },
  special_needs: list,
  temperaments: labeledList,
  good_with: labeledList,
  bad_with: labeledList,
  ...Object.fromEntries(
    PET_LISTING_FIELDS.map((key) => [
      key,
      { value: "boolean" } satisfies KeySpec,
    ]),
  ),
  description: text,
  adoption_fee: text,
  custom_id: { value: "text", formless: true, system: true },
  intake_date: text,
  outcome_date: text,
  hold_until: text,
  tags: labeledList,
  visible_to_adopters: {
    value: "boolean",
    formless: true,
    notNull: true,
    system: true,
  },
  template_id: { value: "text", formless: true, notNull: true, system: true },
  location_found: internalText,
  reason_for_surrender: internalText,
  adopted_by: readOnly("text"),
  is_sample: readOnly("boolean"),
  created_at: readOnly("text"),
  updated_at: readOnly("text"),
};

const PERSON: Record<string, KeySpec> = {
  type: {
    value: "text",
    choices: PERSON_TYPES,
    formless: true,
    required: true,
    system: true,
  },
  id: readOnly("text"),
  name: { value: "text", formless: true, required: true },
  email: { value: "text", formless: true },
  phone: { value: "text", formless: true },
  address: { value: "text", formless: true },
  status: {
    value: "text",
    choices: PERSON_STATUSES,
    formless: true,
    system: true,
  },
  status_change_notes: { value: "text", formless: true },
  tags: { value: "list", formless: true, labels: true },
  capacity: { value: "number", formless: true, types: ["foster"] },
  skills: { value: "list", formless: true, types: ["volunteer"] },
  interests: { value: "list", formless: true, types: ["volunteer"] },
  preferred_roles: { value: "list", formless: true, types: ["volunteer"] },
  languages: { value: "list", formless: true, types: ["volunteer"] },
  pets: { value: "list", formless: true, types: ["surrender"] },
  prescreen: {
    value: "boolean",
    formless: true,
    types: ["adopter", "foster", "volunteer"],
  },
  application: { value: "text", formless: true, types: ["adopter", "foster"] },
  pet_ids: { value: "list", readOnly: true },
  created_at: readOnly("text"),
  updated_at: readOnly("text"),
};

const KEYS: Record<RecordKind, Record<string, KeySpec>> = {
  pet: PET,
  person: PERSON,
};

const keysWhere = (kind: RecordKind, test: (spec: KeySpec) => boolean) =>
  Object.entries(KEYS[kind])
    .filter(([, spec]) => test(spec))
    .map(([key]) => key);

export const isBuiltIn = (kind: RecordKind, key: string): boolean =>
  Object.hasOwn(KEYS[kind], key);

export const isReadOnly = (kind: RecordKind, key: string): boolean =>
  KEYS[kind][key]?.readOnly === true;

export const isListKey = (kind: RecordKind, key: string): boolean =>
  KEYS[kind][key]?.value === "list";

export const systemKeys = (kind: RecordKind, internal = false): string[] =>
  keysWhere(
    kind,
    (spec) => spec.system === true && (internal || !spec.internal),
  );

export const isInternalKey = (kind: RecordKind, key: string): boolean =>
  KEYS[kind][key]?.internal === true;

export const takesOptionLabels = (kind: RecordKind, key: string): boolean =>
  !isBuiltIn(kind, key) || KEYS[kind][key].labels === true;

export const requiredKeys = (kind: RecordKind): string[] =>
  keysWhere(kind, (spec) => spec.required === true);

export const notNullKeys = (kind: RecordKind): string[] =>
  keysWhere(kind, (spec) => spec.notNull === true);

export function writableWithoutForm(
  kind: RecordKind,
  key: string,
  type?: unknown,
): boolean {
  const spec = KEYS[kind][key];
  if (!spec || !(spec.formless || spec.readOnly)) return false;
  return !spec.types || spec.types.some((allowed) => allowed === type);
}

export function coerce(type: "number" | "boolean", value: unknown): unknown {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (type === "number") {
    return text && Number.isFinite(Number(text)) ? Number(text) : value;
  }
  return /^(true|false)$/i.test(text) ? text.toLowerCase() === "true" : value;
}

function choiceKey(choices: readonly string[], value: string): string {
  const wanted = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return choices.find((choice) => choice === wanted) ?? value;
}

export function isPetListingField(key: string): boolean {
  return PET_LISTING_FIELDS.some((field) => field === key);
}

function normalizeValue(
  kind: RecordKind,
  key: string,
  value: unknown,
): unknown {
  const spec = KEYS[kind][key];
  if (value === null || value === undefined || !spec) return value;
  if (kind === "pet" && isPetListingField(key) && typeof value === "string") {
    switch (value.trim().toLowerCase()) {
      case "yes":
        return true;
      case "no":
        return false;
      case "unknown":
      case "null":
        return null;
    }
  }
  if (spec.choices && typeof value === "string") {
    return choiceKey(spec.choices, value);
  }
  switch (spec.value) {
    case "number":
    case "boolean":
      return coerce(spec.value, value);
    case "list":
      return typeof value === "string" ? [value] : value;
    case "text":
      return typeof value === "number" ? String(value) : value;
  }
}

export function normalizePayload(
  kind: RecordKind,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const record = Object.fromEntries(
    Object.entries(payload).map(([key, value]) => [
      key,
      normalizeValue(kind, key, value),
    ]),
  );
  if (kind === "pet") {
    for (const key of PLACEMENT_FIELDS) {
      const person = record[key];
      if (isRecord(person)) record[key] = normalizePayload("person", person);
    }
  }
  if (kind === "person" && Array.isArray(record.pets)) {
    record.pets = record.pets.map((link) =>
      isRecord(link) && isRecord(link.create)
        ? { ...link, create: normalizePayload("pet", link.create) }
        : link,
    );
  }
  return record;
}
