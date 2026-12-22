import type { Command } from "commander";
import {
  PawPlacerApiError,
  type PawPlacerClient,
  PET_SPECIES,
  type Pet,
  type PetForm,
  type PetInput,
  type PetListParams,
} from "pawplacer-sdk";

import { checkAgainstForm, requireCore } from "../checks";
import type { ActionContext, ResolvedDeps } from "../context";
import { type Draft, rehearseDraft, reviewDraft } from "../draft";
import { writeExport } from "../exports";
import { changesFor, formName, schemaOf, storedValues } from "../forms";
import {
  addListOptions,
  addWriteOptions,
  collect,
  nonBlank,
  type PageOptions,
  pageParams,
  petIdArgument,
  repeatableChoice,
  type WriteOptions,
} from "../options";
import type { Records, Rendered } from "../output";
import { type Payload, promptsForPayload, readPayload } from "../payload";
import { promptForPetChanges, promptForPetCreate } from "../prompts/pet";
import { promptPlacement } from "../prompts/placement";
import { isInternalKey } from "../records";
import {
  action,
  exportOffline,
  payloadShape,
  recordShape,
  runAction,
  type Shape,
  together,
} from "../run";
import { saveWithRetry } from "../save";

interface PetListOptions extends PageOptions {
  publicOnly?: boolean;
  species?: PetListParams["species"];
  status?: string[];
}

interface PetUpdateOptions extends WriteOptions {
  expectedUpdatedAt?: string;
}

function petFormFor(
  client: PawPlacerClient,
  pet?: Pick<Pet, "template_id">,
): Promise<PetForm> {
  return client.pets.getForm(pet?.template_id);
}

function profileLink(apiUrl: string, pet: Pick<Pet, "id">): string {
  return new URL(`/pets/${encodeURIComponent(pet.id)}`, apiUrl).href;
}

function expectedUpdatedAt(
  options: PetUpdateOptions,
  body: Record<string, unknown>,
): string | undefined {
  return (
    options.expectedUpdatedAt ??
    (typeof body.updated_at === "string" ? body.updated_at : undefined)
  );
}

export async function listPets(
  context: ActionContext,
  params: PetListParams,
  all = false,
): Promise<Rendered> {
  const { client } = context;
  const [shape, value] = await together<Shape, Records<Pet>>(
    recordShape(context, "pet", async () => [await client.pets.getForm()]),
    all
      ? Promise.resolve(client.pets.listAll(params))
      : client.pets.list(params),
  );
  return { view: "pet-list", value, ...shape };
}

export async function showPet(
  context: ActionContext,
  identifier: string,
  options: { includeInternal?: boolean; publicOnly?: boolean } = {},
): Promise<Rendered> {
  const pet = await context.client.pets.get(identifier, options);
  const shape = await recordShape(
    context,
    "pet",
    async () => [await petFormFor(context.client, pet)],
    { internal: options.includeInternal },
  );
  return { view: "pet", value: pet, ...shape };
}

export async function showPetForm(
  { client }: ActionContext,
  identifier?: string,
): Promise<Rendered> {
  const pet = identifier ? await client.pets.get(identifier) : undefined;
  return { view: "pet-form", value: await petFormFor(client, pet) };
}

export async function petDraft(
  deps: Pick<ResolvedDeps, "prompts" | "stderr">,
  loadForm: () => Promise<PetForm>,
  client?: PawPlacerClient,
): Promise<Draft> {
  const answers = await promptForPetCreate(deps.prompts, loadForm, () =>
    deps.stderr.write("Loading workspace fields…\n"),
  );
  await promptPlacement(deps.prompts, client, answers.form, answers.payload);
  return { kind: "pet", ...answers };
}

async function createPet(
  context: ActionContext,
  options: WriteOptions,
  payload: Payload | undefined,
): Promise<Rendered> {
  const { apiUrl, client, deps } = context;
  const { idempotencyKey } = options;
  let body: Record<string, unknown>;
  let shape: Shape;
  if (!payload) {
    const draft = await petDraft(deps, () => client.pets.getForm(), client);
    const draftContext = { apiUrl, deps, idempotencyKey, client };
    if (options.dryRun || options.export) {
      return rehearseDraft(draftContext, draft, options.export);
    }
    await reviewDraft(draftContext, draft);
    body = draft.payload;
    shape = { schema: schemaOf([draft.form]) };
  } else {
    const loaded = await payloadShape(context, "pet", payload, {
      dryRun: options.dryRun,
      load: () => client.pets.getForm(),
    });
    const { form } = loaded;
    body = payload.body;
    shape = loaded.shape;
    if (options.dryRun && form) {
      checkAgainstForm("pet", body, form, { mode: "create" });
      if (options.export) {
        return writeExport(
          { body, call: "pets.create", idempotencyKey },
          apiUrl,
          options.export,
        );
      }
      return {
        view: "pet-draft",
        value: storedValues("pet", body, form),
        schema: shape.schema,
        heading: `Checked against the ${formName(form)}.`,
      };
    }
  }
  const pet = await saveWithRetry(
    (key) => client.pets.create(body as PetInput, { idempotencyKey: key }),
    { idempotencyKey, offerRetry: payload ? undefined : deps.prompts },
  );
  return {
    view: "pet",
    value: pet,
    ...shape,
    footer: `Created. ${profileLink(apiUrl, pet)}`,
  };
}

async function currentPet(
  client: PawPlacerClient,
  identifier: string,
  body: Record<string, unknown>,
): Promise<{ pet: Pet; form: PetForm }> {
  const pet = await client.pets.get(identifier);
  const form = await petFormFor(client, pet);
  const internal = Object.keys(body).filter(
    (key) =>
      !Object.hasOwn(pet, key) &&
      (isInternalKey("pet", key) ||
        form.fields.some((field) => field.key === key && field.internal)),
  );
  if (!internal.length) return { pet, form };
  const withInternal = await client.pets
    .get(pet.id, { includeInternal: true })
    .catch((error: unknown) => {
      if (error instanceof PawPlacerApiError && error.status === 403) {
        return pet;
      }
      throw error;
    });
  return { pet: withInternal, form };
}

async function updatePet(
  context: ActionContext,
  identifier: string,
  options: PetUpdateOptions,
  payload: Payload | undefined,
): Promise<Rendered> {
  const { apiUrl, client, deps } = context;
  let body: Record<string, unknown>;
  let current: { pet: Pet; form: PetForm } | undefined;
  let shape: Shape;
  if (!payload) {
    current = await currentPet(client, identifier, {});
    body = await promptForPetChanges(deps.prompts, current.form, {
      ...current.pet,
    });
    await promptPlacement(deps.prompts, client, current.form, body);
    shape = { schema: schemaOf([current.form]) };
  } else {
    body = payload.body;
    if (options.dryRun) current = await currentPet(client, identifier, body);
    const known = current;
    ({ shape } = await payloadShape(context, "pet", payload, {
      dryRun: options.dryRun,
      load: async () =>
        known?.form ?? petFormFor(client, await client.pets.get(identifier)),
    }));
  }
  const guard =
    expectedUpdatedAt(options, body) ??
    (payload ? undefined : current?.pet.updated_at);
  const id = current?.pet.id ?? identifier;
  if (current && (options.dryRun || !Object.keys(body).length)) {
    checkAgainstForm("pet", body, current.form, {
      current: current.pet,
      mode: "update",
    });
    if (!options.export) {
      const schema = schemaOf([current.form]);
      return {
        view: "pet-changes",
        schema,
        value: {
          id: current.pet.id,
          name: current.pet.name,
          payload: body,
          changes: changesFor(current.pet, body, schema),
        },
      };
    }
  }
  if (options.export) {
    return writeExport(
      {
        body,
        call: "pets.update",
        expectedUpdatedAt: guard,
        id,
        idempotencyKey: options.idempotencyKey,
      },
      apiUrl,
      options.export,
    );
  }
  const pet = await saveWithRetry(
    (key) =>
      client.pets.update(id, body, {
        expectedUpdatedAt: guard,
        idempotencyKey: key,
      }),
    {
      idempotencyKey: options.idempotencyKey,
      offerRetry: payload ? undefined : deps.prompts,
    },
  );
  return {
    view: "pet",
    value: pet,
    ...shape,
    footer: `Updated. ${profileLink(apiUrl, pet)}`,
  };
}

export function registerPetCommands(program: Command, deps: ResolvedDeps) {
  const pets = program.command("pets").description("Work with pets");

  addListOptions(
    pets
      .command("list")
      .description("List pets, newest first")
      .option(
        "--status <status>",
        "Only pets with this status key or label; repeat it for any of several",
        collect,
      )
      .addOption(
        repeatableChoice(
          "--species <species>",
          "Only this species",
          PET_SPECIES,
        ),
      )
      .option(
        "--public-only",
        "Only pets your adoption pages list: a public status, Visible to adopters on, not sample data",
      )
      .addHelpText(
        "after",
        `
Examples:
  pawplacer pets list --public-only --species dog --species cat
  pawplacer pets list --status available --status hold --search Max
  pawplacer pets list --all -o csv --fields id,custom_id,name,status > pets.csv`,
      ),
  ).action(
    action(deps, async (context) => {
      const options = context.command.opts<PetListOptions>();
      const { offset, ...params } = pageParams(options);
      return listPets(
        context,
        {
          ...params,
          ...(options.all ? {} : { offset }),
          publicOnly: options.publicOnly,
          species: options.species,
          status: options.status,
        },
        options.all,
      );
    }),
  );

  pets
    .command("get")
    .description("Show one pet")
    .addArgument(petIdArgument("<id-or-custom-id>"))
    .option(
      "--include-internal",
      "Add internal-only fields; the key needs Read internal pet fields",
    )
    .option(
      "--public-only",
      "Answer 404 unless your adoption pages list the pet",
    )
    .action(
      action(deps, (context) =>
        showPet(
          context,
          context.command.processedArgs[0],
          context.command.opts<{
            includeInternal?: boolean;
            publicOnly?: boolean;
          }>(),
        ),
      ),
    );

  addWriteOptions(
    pets
      .command("create")
      .description("Create a pet")
      .addHelpText(
        "after",
        `
Examples:
  pawplacer pets create
  pawplacer pets create --set name=Max --set species=dog --set sex=male --set age_category=young --set status=available
  pawplacer pets create --file max.json --dry-run
  pawplacer pets create --file max.json --export typescript`,
      ),
    "pet",
    "Check the pet against your pet form and show it, without saving",
  ).action(async (options: WriteOptions, command: Command) => {
    const payload = promptsForPayload(options, deps)
      ? undefined
      : await readPayload("pet", options, deps);
    if (payload && options.export && !options.dryRun) {
      requireCore("pet", payload.body);
      return exportOffline(
        deps,
        command,
        {
          body: payload.body,
          call: "pets.create",
          idempotencyKey: options.idempotencyKey,
        },
        options.export,
      );
    }
    return runAction(deps, command, (context) =>
      createPet(context, options, payload),
    );
  });

  addWriteOptions(
    pets
      .command("update")
      .description(
        "Update a pet: send only what changes, or the whole record; null clears a field",
      )
      .addHelpText(
        "after",
        `
Examples:
  pawplacer pets update DOG-2026-001 --set description="Loves long walks" --dry-run
  pawplacer pets update DOG-2026-001 --set status=adopted --set adopter.name="Kai Lee" --set adopter.email=kai@example.org --set outcome_date=2026-11-01 --idempotency-key dog-2026-001-adoption-2026-11-01
  pawplacer pets update CAT-12 --set status=fostered --set foster.id=74210a65-ae78-4ab2-b48a-3a4ec68a812f --set foster_start_date=2026-11-01 --idempotency-key cat-12-foster-2026-11-01
  pawplacer pets update DOG-73 --set status=returned_to_owner --set reclaim_owner.name="Sam Lee" --idempotency-key dog-73-return-2026-11-02
  pawplacer pets update DOG-2026-001 --set spayed=true --set weight:=null
  pawplacer pets update DOG-2026-001 --set visible_to_adopters=true --export typescript

A payload's updated_at guards the save like --expected-updated-at, so a record
read with \`pets get -o json\` and sent back saves only if nobody changed it since.`,
      )
      .addArgument(petIdArgument("<id-or-custom-id>"))
      .option(
        "--expected-updated-at <timestamp>",
        "The pet's updated_at from your last read; refuses the update if the pet changed since (default: the payload's updated_at)",
        nonBlank(
          "Give the pet's updated_at from your last read, or leave the option out.",
        ),
      ),
    "pet",
    "Show the fields that would change, without saving",
  ).action(
    async (identifier: string, options: PetUpdateOptions, command: Command) => {
      const payload = promptsForPayload(options, deps)
        ? undefined
        : await readPayload("pet", options, deps);
      if (payload && options.export && !options.dryRun) {
        return exportOffline(
          deps,
          command,
          {
            body: payload.body,
            call: "pets.update",
            expectedUpdatedAt: expectedUpdatedAt(options, payload.body),
            id: identifier,
            idempotencyKey: options.idempotencyKey,
          },
          options.export,
        );
      }
      return runAction(deps, command, (context) =>
        updatePet(context, identifier, options, payload),
      );
    },
  );

  pets
    .command("form")
    .description(
      "Show your pet form, or the one a pet uses: every field's key, label, type, and options",
    )
    .addArgument(petIdArgument("[id-or-custom-id]"))
    .action(
      action(deps, (context) =>
        showPetForm(context, context.command.processedArgs[0]),
      ),
    );
}
