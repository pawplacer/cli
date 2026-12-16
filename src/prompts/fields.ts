import type { FormField } from "pawplacer-sdk";

import { fieldTitle, isSettable, optionsFor, validDay } from "../forms";
import type { Choice } from "../labels";
import { isPetListingField, type RecordKind } from "../records";
import { splitList } from "../values";
import { PROMPT_PAGE_SIZE, type PromptAdapter, searchChoice } from "./adapter";

const FIELDS_DONE = "__pawplacer_done__";
const NOT_SET = "__pawplacer_not_set__";

const LISTED_OPTIONS = 8;
const SEARCH_AFTER = 10;

const SKIP = Symbol("skip");

type Values = Record<string, unknown>;

export interface AskState {
  kind: RecordKind;
  current: Values;
  mode: "create" | "update";
  payload: Values;
  prompts: PromptAdapter;
}

export interface FieldChoice {
  name: string;
  value: string;
  description?: string;
  ask: () => Promise<void>;
  when?: () => boolean;
}

function existing(state: AskState, key: string): unknown {
  return state.mode === "update" ? state.current[key] : undefined;
}

function choicesFor(field: FormField, state: AskState): Choice[] {
  const species = state.payload.species ?? state.current.species;
  return (optionsFor(field, species) ?? [])
    .filter(isSettable)
    .map(({ label, value }) => ({ name: label, value }));
}

const CLEAR_HINT = "Backspace, then Enter, clears it";

function title(field: FormField, state: AskState, current: unknown): string {
  const base = fieldTitle(field, field.key);
  const example =
    field.placeholder && current == null ? ` (e.g. ${field.placeholder})` : "";
  if (state.mode === "create" || field.required || current == null) {
    return `${base}${example}`;
  }
  return `${base} (${CLEAR_HINT})`;
}

function cleared(field: FormField, state: AskState, current: unknown) {
  return state.mode === "update" && !field.required && current != null
    ? null
    : SKIP;
}

function sameList(left: unknown, right: string[]): boolean {
  return (
    Array.isArray(left) &&
    left.length === right.length &&
    right.every((item) => left.includes(item))
  );
}

async function askSelect(field: FormField, state: AskState) {
  const choices = choicesFor(field, state);
  const current = existing(state, field.key);
  if (!choices.length) return askText(field, state);
  if (state.mode === "create" && field.required && choices.length === 1) {
    return choices[0]?.value;
  }
  const value = await searchChoice(state.prompts, {
    message: fieldTitle(field, field.key),
    choices: field.required
      ? choices
      : [...choices, { name: "Not set", value: NOT_SET }],
    default: typeof current === "string" ? current : undefined,
    pageSize: PROMPT_PAGE_SIZE,
    search: choices.length > SEARCH_AFTER,
  });
  if (value === current) return SKIP;
  return value === NOT_SET ? cleared(field, state, current) : value;
}

async function askMultiSelect(field: FormField, state: AskState) {
  const choices = choicesFor(field, state);
  const current = existing(state, field.key);
  if (!choices.length) return askList(field, state);
  const picked = await state.prompts.checkbox({
    message: fieldTitle(field, field.key),
    choices: choices.map((choice) => ({
      ...choice,
      checked: Array.isArray(current) && current.includes(choice.value),
    })),
    required: field.required && state.mode === "create",
    pageSize: PROMPT_PAGE_SIZE,
  });
  if (sameList(current, picked)) return SKIP;
  return picked.length ? picked : cleared(field, state, current);
}

async function askList(field: FormField, state: AskState) {
  const current = existing(state, field.key);
  const values = splitList(
    await state.prompts.input({
      message: `${title(field, state, current)}, comma-separated`,
      default: Array.isArray(current) ? current.join(", ") : undefined,
      required: field.required && state.mode === "create",
    }),
  );
  if (sameList(current, values)) return SKIP;
  return values.length ? values : cleared(field, state, current);
}

async function askText(field: FormField, state: AskState) {
  const current = existing(state, field.key);
  const shown =
    typeof current === "string" || typeof current === "number"
      ? String(current)
      : undefined;
  const date = field.type === "date";
  const value = (
    await state.prompts.input({
      message: date
        ? `${title(field, state, current)} (YYYY-MM-DD)`
        : title(field, state, current),
      default: shown,
      required: field.required && state.mode === "create",
      validate: date
        ? (entry: string) =>
            !entry.trim() || validDay(entry.trim()) || "Use YYYY-MM-DD."
        : undefined,
    })
  ).trim();
  if (value === shown) return SKIP;
  return value || cleared(field, state, current);
}

async function askNumber(field: FormField, state: AskState) {
  const current = existing(state, field.key);
  const value = await state.prompts.number({
    message: title(field, state, current),
    default: typeof current === "number" ? current : undefined,
    required: field.required && state.mode === "create",
    step: "any",
  });
  if (value === current) return SKIP;
  return value ?? cleared(field, state, current);
}

async function askBoolean(field: FormField, state: AskState) {
  const current = existing(state, field.key);
  if (state.kind === "pet" && isPetListingField(field.key)) {
    const answer = await state.prompts.select<string>({
      message: fieldTitle(field, field.key),
      default: String(current ?? null),
      choices: [
        { name: "Yes", value: "true" },
        { name: "No", value: "false" },
        { name: "Unknown", value: "null" },
      ],
    });
    const value = answer === "null" ? null : answer === "true";
    return value === current ? SKIP : value;
  }
  const value = await state.prompts.confirm({
    message: fieldTitle(field, field.key),
    default: current === true,
  });
  return value === current ? SKIP : value;
}

export async function askField(
  field: FormField,
  state: AskState,
): Promise<void> {
  const ask = {
    select: askSelect,
    multi_select: askMultiSelect,
    photos: askList,
    number: askNumber,
    boolean: askBoolean,
  }[field.type as string];
  const value = await (ask ?? askText)(field, state);
  if (value !== SKIP) state.payload[field.key] = value;
}

function describe(field: FormField): string | undefined {
  const options = (field.options ?? []).map((option) => option.label);
  const parts = [
    field.help_text,
    field.placeholder ? `Example: ${field.placeholder}` : undefined,
    options.length
      ? `Options: ${options.slice(0, LISTED_OPTIONS).join(", ")}${
          options.length > LISTED_OPTIONS ? ", …" : ""
        }`
      : undefined,
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : undefined;
}

export function fieldChoice(
  field: FormField,
  state: AskState,
  when?: () => boolean,
): FieldChoice {
  const section = field.section ? `${field.section}: ` : "";
  return {
    name: `${section}${fieldTitle(field, field.key)}`,
    value: field.key,
    description: describe(field),
    ask: () => askField(field, state),
    when,
  };
}

export async function promptForFields(
  prompts: PromptAdapter,
  fields: FieldChoice[],
  message: string,
): Promise<void> {
  const remaining = new Map(fields.map((field) => [field.value, field]));
  while (remaining.size) {
    const offered = [...remaining.values()].filter(
      (field) => field.when?.() ?? true,
    );
    const key = await searchChoice(prompts, {
      message,
      choices: [
        ...offered.map(({ name, value, description }) => ({
          name,
          value,
          description,
        })),
        { name: "Done", value: FIELDS_DONE },
      ],
      default: FIELDS_DONE,
      pageSize: PROMPT_PAGE_SIZE,
    });
    const field = remaining.get(key);
    if (!field) return;
    await field.ask();
    remaining.delete(key);
  }
}
