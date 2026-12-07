import type { FormField } from "pawplacer-sdk";

export function syncedFields<T extends FormField>(
  fields: readonly T[],
): Map<string, T> {
  return new Map(
    fields.flatMap((field) =>
      field.sync_to_column ? [[field.sync_to_column, field] as const] : [],
    ),
  );
}

export function fieldLabel(
  label: string,
  field?: Pick<FormField, "internal_only">,
): string {
  return field?.internal_only ? `${label} (Internal only)` : label;
}
