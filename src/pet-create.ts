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
import { CancelledError, isNetworkError } from "./errors";
import { type Rendered, renderPetDraft, type Writable } from "./output";
import type { ActionContext } from "./program";
import type { PromptAdapter } from "./prompts/adapter";
import { promptForPetCreate, promptForPetUpdate } from "./prompts/pet";

type Payload = Record<string, unknown>;
export const PET_EXPORT_FORMATS = ["json", "curl", "typescript"] as const;
export type PetExportFormat = (typeof PET_EXPORT_FORMATS)[number];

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

export interface PetDraft {
  exportFormat?: PetExportFormat;
  form: PetForm;
  payload: Payload;
}

export async function draftPet(
  prompts: PromptAdapter,
  stderr: Writable,
  loadForm: () => Promise<PetForm>,
  apiUrl: string,
  finish: "save" | "export",
): Promise<PetDraft> {
  const { form, payload } = await promptForPetCreate(prompts, loadForm, () =>
    stderr.write("Loading workspace fields…\n"),
  );

  while (true) {
    stderr.write(
      `\n${form.workspace.name}\n${renderPetDraft(payload, form)}\n\n`,
    );
    const choice = await prompts.select({
      message: "Review pet",
      choices: [
        ...(finish === "save" ? [{ name: "Save pet", value: "save" }] : []),
        { name: "Edit fields", value: "edit" },
        { name: "Export JSON", value: "json" },
        { name: "Export cURL", value: "curl" },
        { name: "Export TypeScript", value: "typescript" },
        { name: "Cancel", value: "cancel" },
      ],
    });

    if (choice === "save") return { form, payload };
    if (choice === "cancel") throw new CancelledError();
    if (choice === "edit") {
      const updates = await promptForPetUpdate(prompts, async () => form, {
        allowNoChange: true,
        species:
          typeof payload.species === "string" ? payload.species : undefined,
      });
      if (updates.custom_field_data) {
        updates.custom_field_data = {
          ...(payload.custom_field_data as Payload | undefined),
          ...(updates.custom_field_data as Payload),
        };
      }
      Object.assign(payload, updates);
      continue;
    }
    const exportFormat = choice as PetExportFormat;
    if (finish === "export") return { exportFormat, form, payload };
    const { value } = petExport(payload, apiUrl, exportFormat);
    stderr.write(
      `${typeof value === "string" ? value : JSON.stringify(value, null, 2)}\n`,
    );
  }
}

export async function demoPet(
  prompts: PromptAdapter,
  stderr: Writable,
  apiUrl: string,
): Promise<Rendered> {
  stderr.write(
    "Practice creating a pet. This preview does not connect to a PawPlacer workspace.\n",
  );
  const { payload, exportFormat } = await draftPet(
    prompts,
    stderr,
    async () => DEMO_FORM,
    apiUrl,
    "export",
  );
  return petExport(payload, apiUrl, exportFormat ?? "json");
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

export function petReceipt(
  pet: Pet,
  apiUrl: string,
  form: PetForm | undefined,
): string {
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
