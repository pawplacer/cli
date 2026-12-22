import { type PersonForm, type PetForm, PLACEMENT_FIELDS } from "pawplacer-sdk";

import type { ActionContext } from "./context";
import { CancelledError } from "./errors";
import {
  EXPORT_FORMATS,
  EXPORT_LABELS,
  type ExportFormat,
  exportText,
} from "./exports";
import { formName, schemaOf } from "./forms";
import type { Rendered } from "./output";
import { promptForPersonChanges } from "./prompts/person";
import { promptForPetChanges } from "./prompts/pet";
import { promptPlacement } from "./prompts/placement";
import { renderRecord } from "./render";
import { isRecord } from "./values";

type Values = Record<string, unknown>;

export type Draft =
  | { form: PetForm; kind: "pet"; payload: Values }
  | { form: PersonForm; kind: "person"; payload: Values };

export interface DraftContext extends Pick<ActionContext, "apiUrl" | "deps"> {
  idempotencyKey?: string;
  client?: ActionContext["client"];
}

type Choice = "save" | "edit" | "cancel" | "done" | ExportFormat;

function draftExport(
  { apiUrl, idempotencyKey }: DraftContext,
  draft: Draft,
  format: ExportFormat,
): string {
  return exportText(
    {
      body: draft.payload,
      call: draft.kind === "pet" ? "pets.create" : "people.create",
      idempotencyKey,
    },
    apiUrl,
    format,
  );
}

async function edit(
  { deps, client }: DraftContext,
  draft: Draft,
): Promise<void> {
  if (draft.kind === "person") {
    Object.assign(
      draft.payload,
      await promptForPersonChanges(deps.prompts, draft.form, draft.payload),
    );
    return;
  }
  const changes = await promptForPetChanges(
    deps.prompts,
    draft.form,
    draft.payload,
  );
  if (changes.status && changes.status !== draft.payload.status) {
    for (const key of PLACEMENT_FIELDS) {
      if (!isRecord(draft.payload[key])) continue;
      delete draft.payload[key];
      delete draft.payload[
        key === "foster" ? "foster_start_date" : "outcome_date"
      ];
    }
  }
  await promptPlacement(deps.prompts, client, draft.form, changes);
  Object.assign(draft.payload, changes);
}

async function review(
  { deps }: DraftContext,
  draft: Draft,
  formats: readonly ExportFormat[],
  save: boolean,
): Promise<Choice> {
  deps.stderr.write(
    `\n${formName(draft.form)}\n${renderRecord(draft.kind, draft.payload, schemaOf([draft.form]))}\n\n`,
  );
  return deps.prompts.select<Choice>({
    message: `Review ${draft.kind}`,
    choices: [
      ...(save ? [{ name: `Save ${draft.kind}`, value: "save" as const }] : []),
      { name: "Edit fields", value: "edit" },
      ...formats.map((format) => ({
        name: EXPORT_LABELS[format],
        value: format,
      })),
      save
        ? { name: "Cancel", value: "cancel" }
        : { name: "Done, without saving", value: "done" },
    ],
  });
}

export async function reviewDraft(
  context: DraftContext,
  draft: Draft,
): Promise<void> {
  while (true) {
    const choice = await review(context, draft, EXPORT_FORMATS, true);
    if (choice === "save") return;
    if (choice === "cancel" || choice === "done") throw new CancelledError();
    if (choice === "edit") await edit(context, draft);
    else context.deps.stderr.write(`${draftExport(context, draft, choice)}\n`);
  }
}

export async function rehearseDraft(
  context: DraftContext,
  draft: Draft,
  format?: ExportFormat,
): Promise<Rendered> {
  while (true) {
    const choice = await review(
      context,
      draft,
      format ? [format] : EXPORT_FORMATS,
      false,
    );
    if (choice === "edit") {
      await edit(context, draft);
      continue;
    }
    if (choice === "done" || choice === "save" || choice === "cancel") {
      return {
        view: draft.kind === "pet" ? "pet-draft" : "person-draft",
        value: draft.payload,
        schema: schemaOf([draft.form]),
      };
    }
    return { view: "text", value: draftExport(context, draft, choice) };
  }
}
