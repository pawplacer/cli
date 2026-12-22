import { Argument, type Command } from "commander";
import {
  PERSON_STATUSES,
  PERSON_TYPES,
  type Person,
  type PersonInput,
  type PersonListParams,
  type PersonType,
} from "pawplacer-sdk";

import { checkAgainstForm, requireCore } from "../checks";
import type { ActionContext, ResolvedDeps } from "../context";
import { type Draft, rehearseDraft, reviewDraft } from "../draft";
import { CliUsageError } from "../errors";
import { writeExport } from "../exports";
import { formName, schemaOf, storedValues } from "../forms";
import {
  addListOptions,
  addWriteOptions,
  nonBlank,
  type PageOptions,
  pageParams,
  repeatableChoice,
  typeArgument,
  typeOption,
  type WriteOptions,
} from "../options";
import type { Records, Rendered } from "../output";
import { type Payload, promptsForPayload, readPayload } from "../payload";
import { promptForPersonCreate } from "../prompts/person";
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
import { isRecord } from "../values";

interface PersonListOptions extends PageOptions {
  status?: PersonListParams["status"];
  type?: PersonType[];
}

interface PersonCreateOptions extends WriteOptions {
  type?: PersonType;
}

function withType(payload: Payload, type: PersonType | undefined): Payload {
  if (!type) return payload;
  const { body } = payload;
  if (body.type !== undefined && body.type !== type) {
    throw new CliUsageError(
      `--type ${type} doesn't match "type": ${JSON.stringify(body.type)} in the payload.`,
    );
  }
  const { type: _type, ...rest } = body;
  return { ...payload, body: { type, ...rest } };
}

function personType(payload: Record<string, unknown>): PersonType {
  const type = PERSON_TYPES.find((value) => value === payload.type);
  if (!type) {
    throw new CliUsageError(
      `Give the person's type with --type or "type": one of ${PERSON_TYPES.join(", ")}.`,
    );
  }
  return type;
}

export async function listPeople(
  context: ActionContext,
  params: PersonListParams,
  all = false,
): Promise<Rendered> {
  const { client } = context;
  const types = params.type ? [params.type].flat() : PERSON_TYPES;
  const [shape, value] = await together<Shape, Records<Person>>(
    recordShape(
      context,
      "person",
      () => Promise.all(types.map((type) => client.people.getForm(type))),
      { table: false },
    ),
    all
      ? Promise.resolve(client.people.listAll(params))
      : client.people.list(params),
  );
  return { view: "person-list", value, ...shape };
}

export async function showPerson(
  context: ActionContext,
  id: string,
): Promise<Rendered> {
  const { client } = context;
  const person = await client.people.get(id);
  return {
    view: "person",
    value: person,
    ...(await recordShape(context, "person", async () => [
      await client.people.getForm(person.type),
    ])),
  };
}

export async function showPersonForm(
  { client }: ActionContext,
  type: PersonType,
): Promise<Rendered> {
  return { view: "person-form", value: await client.people.getForm(type) };
}

async function createPerson(
  context: ActionContext,
  options: PersonCreateOptions,
  payload: Payload | undefined,
): Promise<Rendered> {
  const { apiUrl, client, deps } = context;
  const { idempotencyKey } = options;
  let body: Record<string, unknown>;
  let shape: Shape;
  if (!payload) {
    const answers = await promptForPersonCreate(deps.prompts, {
      loadContract: (type) => client.contracts.get(type),
      loadForm: (type) => client.people.getForm(type),
      stderr: deps.stderr,
      type: options.type,
    });
    const draft: Draft = { kind: "person", ...answers };
    const draftContext = { apiUrl, deps, idempotencyKey };
    if (options.dryRun || options.export) {
      return rehearseDraft(draftContext, draft, options.export);
    }
    await reviewDraft(draftContext, draft);
    body = draft.payload;
    shape = { schema: schemaOf([draft.form]) };
  } else {
    body = payload.body;
    const type = personType(body);
    const loaded = await payloadShape(context, "person", payload, {
      dryRun: options.dryRun,
      load: () => client.people.getForm(type),
    });
    const { form } = loaded;
    shape = loaded.shape;
    if (options.dryRun && form) {
      const newPets =
        Array.isArray(body.pets) &&
        body.pets.some((link) => isRecord(link) && "create" in link);
      checkAgainstForm("person", body, form, {
        mode: "create",
        newPetForm: newPets ? await client.pets.getForm() : undefined,
      });
      if (options.export) {
        return writeExport(
          { body, call: "people.create", idempotencyKey },
          apiUrl,
          options.export,
        );
      }
      return {
        view: "person-draft",
        value: storedValues("person", body, form),
        schema: shape.schema,
        heading: `Checked against the ${formName(form)}.`,
      };
    }
  }
  const person = await saveWithRetry(
    (key) => client.people.create(body as PersonInput, { idempotencyKey: key }),
    { idempotencyKey, offerRetry: payload ? undefined : deps.prompts },
  );
  return { view: "person", value: person, ...shape };
}

export function registerPeopleCommands(program: Command, deps: ResolvedDeps) {
  const people = program.command("people").description("Work with people");

  addListOptions(
    people
      .command("list")
      .description(
        "List people, newest first: every type, or the ones you pick",
      )
      .addOption(
        repeatableChoice("--type <type>", "Only this type", PERSON_TYPES),
      )
      .addOption(
        repeatableChoice(
          "--status <status>",
          "Only people with this status",
          PERSON_STATUSES,
        ),
      )
      .addHelpText(
        "after",
        `
Examples:
  pawplacer people list --type adopter --search Jane
  pawplacer people list --type foster --type volunteer --status active
  pawplacer people list --type volunteer --all -o csv --fields id,name,email > volunteers.csv`,
      ),
  ).action(
    action(deps, (context) => {
      const options = context.command.opts<PersonListOptions>();
      const { offset, ...params } = pageParams(options);
      return listPeople(
        context,
        {
          ...params,
          ...(options.all ? {} : { offset }),
          status: options.status,
          type: options.type,
        },
        options.all,
      );
    }),
  );

  people
    .command("get")
    .description("Show one person")
    .addArgument(
      new Argument("<id>", "Person UUID").argParser(
        nonBlank("Give a person UUID."),
      ),
    )
    .action(
      action(deps, (context) =>
        showPerson(context, context.command.processedArgs[0]),
      ),
    );

  addWriteOptions(
    people
      .command("create")
      .description("Create an adopter, foster, surrender, or volunteer")
      .addOption(typeOption("Person type; same as setting type in the payload"))
      .addHelpText(
        "after",
        `
Examples:
  pawplacer people create --type volunteer
  pawplacer people create --type foster --set name="Bob Rivera" --set email=bob@example.com --set capacity=2
  pawplacer people create --type adopter --set name="Jane Smith" --set email=jane@example.com --dry-run`,
      ),
    "person",
    "Check the person against the type's form and show them, without saving",
  ).action(async (options: PersonCreateOptions, command: Command) => {
    const payload = promptsForPayload(options, deps)
      ? undefined
      : withType(await readPayload("person", options, deps), options.type);
    if (payload && options.export && !options.dryRun) {
      requireCore("person", payload.body);
      return exportOffline(
        deps,
        command,
        {
          body: payload.body,
          call: "people.create",
          idempotencyKey: options.idempotencyKey,
        },
        options.export,
      );
    }
    return runAction(deps, command, (context) =>
      createPerson(context, options, payload),
    );
  });

  people
    .command("form")
    .description("Show the form and application settings for a person type")
    .addArgument(typeArgument())
    .action(
      action(deps, (context) =>
        showPersonForm(context, context.command.processedArgs[0]),
      ),
    );
}
