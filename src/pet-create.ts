import { randomUUID } from "node:crypto";
import {
  API_VERSION,
  PawPlacerApiError,
  PawPlacerResponseValidationError,
  PET_SPECIES,
  type Pet,
  type PetCreateInput,
  type PetForm,
  preparePetCreate,
  type WriteOptions,
} from "pawplacer-sdk";
import type { ActionContext } from "./context";
import { CancelledError, isNetworkError } from "./errors";
import { type Rendered, renderPetDraft, type Writable } from "./output";
import type { PromptAdapter } from "./prompts/adapter";
import { promptForPetCreate, promptForPetUpdate } from "./prompts/pet";
import { isRecord } from "./values";

type Payload = Record<string, unknown>;
export const PET_EXPORT_FORMATS = ["json", "curl", "typescript"] as const;
export type PetExportFormat = (typeof PET_EXPORT_FORMATS)[number];

const EXPORT_LABELS: Record<PetExportFormat, string> = {
  json: "Export JSON",
  curl: "Export cURL",
  typescript: "Export TypeScript",
};

const DEMO_FORM: PetForm = {
  workspace: { name: "PawPlacer practice workspace" },
  statuses: [
    { id: "intake", name: "intake", label: "Intake", care_state: "in_care" },
  ],
  supported_species: [...PET_SPECIES],
  fields: [
    {
      field_key: "description",
      label: "Description",
      field_type: "description_generator",
      required: false,
      sync_to_column: "description",
    },
    {
      field_key: "favorite_toy",
      label: "Favorite toy",
      field_type: "text",
      required: false,
      section: "Daily Care",
      internal_only: true,
    },
  ],
};

export interface PetDraft {
  form: PetForm;
  payload: Payload;
}

export interface DraftContext {
  apiUrl: string;
  loadForm: () => Promise<PetForm>;
  prompts: PromptAdapter;
  stderr: Writable;
}

function shellQuote(value: string) {
  return `'${value.replaceAll("'", "'\"'\"'")}'`;
}

export function petExport(
  payload: Payload,
  apiUrl: string,
  format: PetExportFormat,
  idempotencyKey: string | false = randomUUID(),
): Rendered {
  const body = preparePetCreate(payload as unknown as PetCreateInput);
  if (format === "json") return { view: "json", value: body };

  const json = JSON.stringify(body, null, 2);
  const url = new URL("api/pets", `${apiUrl.replace(/\/+$/, "")}/`).href;
  const value =
    format === "curl"
      ? [
          `curl --fail-with-body -X POST ${shellQuote(url)}`,
          '-H "x-api-key: $PAWPLACER_API_KEY"',
          "-H 'Content-Type: application/json'",
          `-H 'X-Api-Version: ${API_VERSION}'`,
          ...(idempotencyKey
            ? [`-H ${shellQuote(`Idempotency-Key: ${idempotencyKey}`)}`]
            : []),
          `--data-binary ${shellQuote(json)}`,
        ].join(" \\\n  ")
      : [
          'import { PawPlacerClient } from "pawplacer-sdk";',
          `const pawplacer = new PawPlacerClient({ apiUrl: ${JSON.stringify(apiUrl)} });`,
          `const pet = await pawplacer.pets.create(${json}, { idempotencyKey: ${JSON.stringify(idempotencyKey)} });`,
        ].join("\n");

  return { view: "text", value };
}

function draftExport(
  { form, payload }: PetDraft,
  apiUrl: string,
  format: PetExportFormat,
  idempotencyKey?: string | false,
): Rendered {
  const status = form.statuses.find(({ id }) => id === payload.status);
  return petExport(
    status ? { ...payload, status: status.name } : payload,
    apiUrl,
    format,
    idempotencyKey,
  );
}

function startDraft(context: DraftContext): Promise<PetDraft> {
  return promptForPetCreate(context.prompts, context.loadForm, () =>
    context.stderr.write("Loading workspace fields…\n"),
  );
}

async function editDraft(prompts: PromptAdapter, { form, payload }: PetDraft) {
  const updates = await promptForPetUpdate(prompts, form, {
    allowNoChange: true,
    current: payload,
  });
  if (isRecord(updates.custom_field_data)) {
    updates.custom_field_data = {
      ...(isRecord(payload.custom_field_data) ? payload.custom_field_data : {}),
      ...updates.custom_field_data,
    };
  }
  Object.assign(payload, updates);
}

function review(
  context: DraftContext,
  draft: PetDraft,
  formats: readonly PetExportFormat[],
  save: true,
): Promise<"save" | PetExportFormat>;
function review(
  context: DraftContext,
  draft: PetDraft,
  formats: readonly PetExportFormat[],
  save: false,
): Promise<PetExportFormat>;
async function review(
  { prompts, stderr }: DraftContext,
  draft: PetDraft,
  formats: readonly PetExportFormat[],
  save: boolean,
): Promise<"save" | PetExportFormat> {
  while (true) {
    stderr.write(
      `\nWorkspace: ${draft.form.workspace.name}\n${renderPetDraft(draft.payload, draft.form)}\n\n`,
    );
    const choice = await prompts.select<
      "save" | "edit" | "cancel" | PetExportFormat
    >({
      message: "Review pet",
      choices: [
        ...(save ? [{ name: "Save pet", value: "save" as const }] : []),
        { name: "Edit fields", value: "edit" },
        ...formats.map((format) => ({
          name: EXPORT_LABELS[format],
          value: format,
        })),
        { name: "Cancel", value: "cancel" },
      ],
    });
    if (choice === "cancel") throw new CancelledError();
    if (choice !== "edit") return choice;
    await editDraft(prompts, draft);
  }
}

export async function draftPet(context: DraftContext): Promise<PetDraft> {
  const draft = await startDraft(context);
  while (true) {
    const choice = await review(context, draft, PET_EXPORT_FORMATS, true);
    if (choice === "save") return draft;
    const { value } = draftExport(draft, context.apiUrl, choice);
    context.stderr.write(
      `${typeof value === "string" ? value : JSON.stringify(value, null, 2)}\n`,
    );
  }
}

export async function previewPet(
  context: DraftContext,
  format?: PetExportFormat,
  idempotencyKey?: string | false,
): Promise<Rendered> {
  const draft = await startDraft(context);
  const choice = await review(
    context,
    draft,
    format ? [format] : PET_EXPORT_FORMATS,
    false,
  );
  return draftExport(draft, context.apiUrl, choice, idempotencyKey);
}

export function demoPet(
  prompts: PromptAdapter,
  stderr: Writable,
  apiUrl: string,
): Promise<Rendered> {
  stderr.write(
    "Practice creating a pet. This preview does not connect to a PawPlacer workspace.\n",
  );
  return previewPet({
    apiUrl,
    loadForm: async () => DEMO_FORM,
    prompts,
    stderr,
  });
}

export async function savePet(
  { client, deps }: ActionContext,
  payload: Payload,
  options: WriteOptions,
  confirmRetry: boolean,
): Promise<Pet> {
  const idempotencyKey = options.idempotencyKey ?? randomUUID();
  while (true) {
    try {
      return await client.pets.create(payload as unknown as PetCreateInput, {
        idempotencyKey,
      });
    } catch (error) {
      const uncertain =
        isNetworkError(error) ||
        error instanceof PawPlacerResponseValidationError ||
        (error instanceof PawPlacerApiError && error.status >= 500);

      if (!uncertain || !idempotencyKey) throw error;

      if (
        confirmRetry &&
        (await deps.prompts.confirm({
          message:
            "The save result could not be confirmed. Retry the same save?",
          default: false,
        }))
      )
        continue;

      deps.stderr.write(
        `To retry the same payload without creating a duplicate, use --idempotency-key ${idempotencyKey}.\n`,
      );
      throw error;
    }
  }
}

export function petReceipt(pet: Pet, apiUrl: string, form?: PetForm): string {
  const summary = [
    pet.name,
    form?.workspace.name,
    pet.status,
    pet.show_public ? "Public" : "Private",
  ]
    .filter(Boolean)
    .join(" · ");
  return `${summary}\n${new URL(`/pets/${encodeURIComponent(pet.id)}`, apiUrl).href}`;
}
