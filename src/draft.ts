import type { PersonForm, PetForm } from "pawplacer-sdk";

import type { ActionContext } from "./context";
import { CancelledError } from "./errors";
import {
  EXPORT_FORMATS,
  EXPORT_LABELS,
  type ExportFormat,
  exportText,
} from "./exports";
import { formName, schemaOf } from "./forms";
import { type Rendered, renderRecord } from "./output";
import { promptForPersonChanges } from "./prompts/person";
import { promptForPetChanges } from "./prompts/pet";

type Values = Record<string, unknown>;

export type Draft =
  | { form: PetForm; kind: "pet"; payload: Values }
  | { form: PersonForm; kind: "person"; payload: Values };

export interface DraftContext extends Pick<ActionContext, "apiUrl" | "deps"> {
  idempotencyKey?: string;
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

async function edit({ deps }: DraftContext, draft: Draft): Promise<void> {
  Object.assign(
    draft.payload,
    draft.kind === "pet"
      ? await promptForPetChanges(deps.prompts, draft.form, draft.payload)
      : await promptForPersonChanges(deps.prompts, draft.form, draft.payload),
  );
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
