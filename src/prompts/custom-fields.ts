import type { FormField } from "pawplacer-sdk";
import { fieldLabel } from "../form-fields";
import type { Choice } from "../labels";
import { type PromptAdapter, searchChoice } from "./adapter";

const FIELDS_DONE = "__pawplacer_done__";
const LISTED_OPTIONS = 8;

export interface CustomField extends FormField {
  choices: Choice[];
}

export interface FieldChoice {
  name: string;
  value: string;
  description?: string;
  ask: () => Promise<void>;
  when?: () => boolean;
}

function sortOrder(value: number | undefined): number {
  return value ?? Number.MAX_SAFE_INTEGER;
}

export function promptableFields(
  fields: readonly FormField[],
  { includeInternal = false } = {},
): CustomField[] {
  return fields
    .filter(
      (field) => !field.hidden && (includeInternal || !field.internal_only),
    )
    .map((field) => ({
      ...field,
      choices: (field.options ?? []).flatMap((option) =>
        option.trim() ? [{ name: option.trim(), value: option }] : [],
      ),
    }))
    .sort(
      (left, right) =>
        sortOrder(left.section_order) - sortOrder(right.section_order) ||
        sortOrder(left.field_order) - sortOrder(right.field_order),
    );
}

function customFieldName(field: CustomField): string {
  const prefix = field.section ? `${field.section}: ` : "";
  const suffix = field.required ? " (required)" : "";
  return `${prefix}${fieldLabel(field.label, field)}${suffix}`;
}

function customFieldDescription(field: CustomField): string | undefined {
  const options = field.choices.map((choice) => choice.name);
  const parts = [
    field.help_text,
    field.placeholder ? `Example: ${field.placeholder}` : undefined,
    options.length
      ? `Options: ${options.slice(0, LISTED_OPTIONS).join(", ")}${
          options.length > LISTED_OPTIONS ? ", ..." : ""
        }`
      : undefined,
  ].filter(Boolean);

  return parts.length ? parts.join(" ") : undefined;
}

async function acceptAgreement(
  prompts: PromptAdapter,
  field: CustomField,
  message: string,
): Promise<boolean> {
  while (true) {
    const accepted = await prompts.confirm({ message, default: false });
    if (accepted || !field.required) return accepted;
  }
}

async function promptForCustomFieldValue(
  prompts: PromptAdapter,
  field: CustomField,
): Promise<unknown> {
  const message = customFieldName(field);
  const type = field.field_type;

  if (field.choices.length && (type === "multiselect" || type === "tags")) {
    return prompts.checkbox({
      message,
      choices: field.choices,
      required: field.required,
    });
  }
  if (field.choices.length) {
    return prompts.select({ message, choices: field.choices });
  }
  if (type === "boolean") {
    return prompts.confirm({ message, default: false });
  }
  if (type === "agreement") {
    return acceptAgreement(prompts, field, message);
  }
  if (type === "number" || type === "capacity" || type === "rating") {
    return prompts.number({
      message,
      required: field.required,
      step: type === "number" ? "any" : 1,
    });
  }
  return prompts.input({
    message: field.placeholder ? `${message} (${field.placeholder})` : message,
    default: "",
    required: field.required,
  });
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
      pageSize: 12,
    });
    const field = remaining.get(key);
    if (!field) return;
    await field.ask();
    remaining.delete(key);
  }
}

export function customFieldChoice(
  prompts: PromptAdapter,
  field: CustomField,
  answers: Record<string, unknown>,
): FieldChoice {
  return {
    name: customFieldName(field),
    value: `custom:${field.field_key}`,
    description: customFieldDescription(field),
    ask: async () => {
      const answer = await promptForCustomFieldValue(prompts, field);
      const value = typeof answer === "string" ? answer.trim() : answer;
      const hasAnswer = Array.isArray(value)
        ? value.length > 0
        : value !== undefined && value !== null && value !== "";
      if (field.required || hasAnswer) answers[field.field_key] = value;
    },
  };
}

export async function promptForCustomFieldsPayload(
  prompts: PromptAdapter,
  fields: CustomField[],
  extra: FieldChoice[] = [],
): Promise<Record<string, unknown>> {
  const answers: Record<string, unknown> = {};
  const optional: FieldChoice[] = [];
  for (const field of fields) {
    const choice = customFieldChoice(prompts, field, answers);
    if (field.required) await choice.ask();
    else optional.push(choice);
  }
  await promptForFields(prompts, [...optional, ...extra], "Add a field");
  return answers;
}
