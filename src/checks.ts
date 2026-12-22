import {
  type FormField,
  type PawPlacerClient,
  PERSON_TYPES,
  type PersonForm,
  type PersonType,
  type PetForm,
  PLACEMENT_FIELDS,
  placementContactErrors,
} from "pawplacer-sdk";

import { CliUsageError } from "./errors";
import {
  changesFor,
  formName,
  isEmpty,
  isSettable,
  matchOption,
  normalizeFor,
  placementField,
  type Schema,
  same,
  schemaOf,
  typeTextValues,
  validDay,
} from "./forms";
import { humanize } from "./labels";
import {
  isReadOnly,
  notNullKeys,
  type RecordKind,
  requiredKeys,
  writableWithoutForm,
} from "./records";
import { isRecord, UUID } from "./values";

type Values = Record<string, unknown>;
type Mode = "create" | "update";

const AGE_KEYS = ["age_years", "age_months"];
const TIME_OF_DAY =
  /^(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:0\d|1[0-5])(?::?[0-5]\d)?)?)?$/;

export const HOLD_STATUSES = ["hold", "stray"];

function dateProblem(key: string, value: unknown): string | undefined {
  if (isEmpty(value)) return undefined;
  const text = typeof value === "string" ? value.trim() : "";
  return validDay(text.slice(0, 10)) && TIME_OF_DAY.test(text.slice(10))
    ? undefined
    : `${key} must be a date like 2026-11-01`;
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
  return field.type === "date" ? dateProblem(field.key, value) : undefined;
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
    const placement = PLACEMENT_FIELDS.some((name) => name === key);
    if (placement && (isRecord(value) || !field)) return undefined;
    if (key === "foster_start_date" && (isRecord(payload.foster) || !field)) {
      return undefined;
    }
    const leaving =
      isRecord(payload.adopter) || isRecord(payload.reclaim_owner);
    if (key === "outcome_date" && leaving && !field) {
      return dateProblem(key, value);
    }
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

function placementProblems(
  { payload, schema }: Check,
  expected: string | undefined,
  statusChanged: boolean,
): string[] {
  const problems: string[] = [];
  if (expected === "adopter" && statusChanged && !isRecord(payload.adopter)) {
    problems.push(
      "Adopted needs adopter.id or both adopter.name and adopter.email",
    );
  }
  for (const key of PLACEMENT_FIELDS) {
    const contact = payload[key];
    if (!isRecord(contact)) {
      if (contact != null && !schema.byKey.has(key)) {
        problems.push(`${key} must be an object`);
      }
      continue;
    }
    if (expected !== key || (key !== "foster" && !statusChanged)) {
      problems.push(`${key} doesn't match this status change`);
    }
    for (const [name, error] of Object.entries(
      placementContactErrors(key, contact),
    )) {
      problems.push(`${key}.${name} ${error}`);
    }
  }
  const { foster, foster_start_date: started } = payload;
  if (isRecord(foster) || !schema.byKey.has("foster_start_date")) {
    if (!isEmpty(started) && !isRecord(foster)) {
      problems.push("foster_start_date needs a foster");
    }
    const problem = dateProblem("foster_start_date", started);
    if (problem) problems.push(problem);
  }
  return problems;
}

function petRuleProblems(check: Check): string[] {
  const { current, mode, payload, schema } = check;
  const changed = new Map(
    mode === "create"
      ? Object.entries(payload)
      : changesFor(current, payload, schema).map(({ field, to }) => [
          field,
          to,
        ]),
  );
  const species = payload.species ?? current.species;
  const status = normalizeFor(
    schema.byKey.get("status"),
    changed.get("status") ?? current.status,
    species,
  );
  const problems: string[] = [];
  if (!isEmpty(changed.get("declawed")) && species !== "cat") {
    problems.push("declawed is only available for cats");
  }
  problems.push(
    ...placementProblems(
      check,
      placementField(schema, status),
      changed.has("status"),
    ),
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

function createProblems({ kind, payload, schema }: Check): string[] {
  const problems: string[] = [];
  const required = requiredKeys(kind);
  if (kind === "person" && payload.prescreen === true) {
    const { application, status } = payload;
    if (application != null || (status != null && status !== "pending")) {
      problems.push(
        "A prescreen must be pending and cannot include an application",
      );
    }
    required.push("email");
  } else {
    required.push(
      ...schema.fields.filter((field) => field.required).map(({ key }) => key),
    );
  }
  const missing = [...new Set(required)].filter((key) => isEmpty(payload[key]));
  if (missing.length) problems.push(missingFields(kind, missing));
  return problems;
}

function payloadProblems(check: Check): string[] {
  const { current, kind, mode, payload } = check;
  const problems = Object.entries(payload).flatMap(([key, value]) => {
    if (isReadOnly(kind, key)) return [];
    if (mode === "update" && same(value, current[key])) return [];
    if (key === "status_change_notes" && value === null) return [];
    const problem = keyProblem(key, value, check);
    return problem ? [problem] : [];
  });
  if (kind === "pet") problems.push(...petRuleProblems(check));
  if (mode === "create") problems.push(...createProblems(check));
  return problems;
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
    const list = problems.map((problem) => `  - ${problem}`).join("\n");
    throw new CliUsageError(
      `This ${kind} doesn't fit the ${formName(form)}:\n${list}`,
    );
  }
}

interface ContactOptions {
  dryRun: boolean;
  textKeys: readonly string[];
}

/**
 * Types the workspace fields in a new contact by the contact's own form, and
 * on a dry run checks them against it.
 */
async function prepareContacts(
  loadForm: (type: PersonType) => Promise<Schema>,
  pet: Values,
  path: string,
  { dryRun, textKeys }: ContactOptions,
): Promise<void> {
  for (const key of PLACEMENT_FIELDS) {
    const contact = pet[key];
    if (!isRecord(contact) || "id" in contact) continue;
    const role = key === "reclaim_owner" ? contact.type : key;
    const type = PERSON_TYPES.find((value) => value === role);
    if (!type) continue;
    const names = Object.keys(contact).filter(
      (name) => !writableWithoutForm("person", name, type),
    );
    const typed = names.filter((name) => textKeys.includes(`${key}.${name}`));
    if (!(dryRun ? names : typed).length) continue;
    const schema = await loadForm(type);
    typeTextValues(contact, typed, schema);
    if (!dryRun) continue;
    for (const name of names) {
      const field = schema.byKey.get(name);
      const problem = field
        ? valueProblem(field, contact[name], undefined)
        : `${name} isn't on the ${type} form. Run pawplacer people form ${type} to see available fields.`;
      if (problem) throw new CliUsageError(`${path}${key}.${problem}`);
    }
  }
}

export async function prepareContactFields(
  client: PawPlacerClient,
  kind: RecordKind,
  body: Values,
  options: ContactOptions,
): Promise<void> {
  const forms = new Map<PersonType, Schema>();
  const loadForm = async (type: PersonType) => {
    const schema =
      forms.get(type) ?? schemaOf([await client.people.getForm(type)]);
    forms.set(type, schema);
    return schema;
  };
  if (kind === "pet") return prepareContacts(loadForm, body, "", options);
  if (!options.dryRun || !Array.isArray(body.pets)) return;
  for (const [index, link] of body.pets.entries()) {
    if (isRecord(link) && isRecord(link.create)) {
      const path = `pets[${index}].create.`;
      await prepareContacts(loadForm, link.create, path, options);
    }
  }
}
