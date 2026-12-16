import {
  type PlacementField,
  placementContactErrors,
  type PawPlacerClient,
  PERSON_TYPES,
  type PetForm,
  type PersonType,
} from "pawplacer-sdk";

import { UUID } from "../values";
import { placementField, validDay } from "../forms";
import { choicesFrom, humanize } from "../labels";
import type { PromptAdapter } from "./adapter";
import { fieldChoice, promptForFields } from "./fields";

type Values = Record<string, unknown>;

async function personId(prompts: PromptAdapter) {
  const value = await prompts.input({
    message: "Person UUID",
    required: true,
    validate: (value) =>
      UUID.test(value.trim()) || "Enter a UUID, or search by name or email.",
  });
  return value.trim();
}

async function searchPerson(
  prompts: PromptAdapter,
  client: PawPlacerClient,
  personType: PersonType,
) {
  let search = "";
  let cursor: string | undefined;
  while (true) {
    if (!cursor)
      search = (
        await prompts.input({
          message: "Search by name or email",
          required: true,
        })
      ).trim();
    const page = await client.people.list({
      type: personType,
      search,
      cursor,
      limit: 20,
    });
    const choice = await prompts.select({
      message: page.data.length ? "Choose a person" : "No matching people",
      choices: [
        ...page.data.map((person) => ({
          name: [person.name, person.email, person.status, person.id]
            .filter(Boolean)
            .join(" · "),
          value: person.id,
        })),
        ...(page.nextCursor ? [{ name: "Next page", value: "next" }] : []),
        { name: "Search again", value: "retry" },
        { name: "Enter a person UUID", value: "id" },
        { name: "Add a new person", value: "create" },
      ],
    });
    if (choice === "create") return undefined;
    if (choice === "id") return personId(prompts);
    if (choice !== "next" && choice !== "retry") return choice;
    cursor = choice === "next" ? (page.nextCursor ?? undefined) : undefined;
  }
}

async function contact(
  prompts: PromptAdapter,
  client: PawPlacerClient,
  field: PlacementField,
  action: string,
): Promise<Values> {
  const reclaim = field === "reclaim_owner";
  const type = reclaim
    ? await prompts.select({
        message: "Owner record type",
        choices: choicesFrom([
          ...(action === "search" ? [] : ["owner"]),
          ...PERSON_TYPES,
          ...(action === "id" ? ["donor"] : []),
        ]),
      })
    : field;
  const role = reclaim ? { type } : {};
  if (action === "id") return { ...role, id: await personId(prompts) };
  const personType = PERSON_TYPES.find((value) => value === type);
  if (action === "search" && personType) {
    const id = await searchPerson(prompts, client, personType);
    if (id) return { ...role, id };
  }
  const payload: Values = {
    ...role,
    name: (
      await prompts.input({
        message: `${humanize(type)} name`,
        required: true,
        validate: (value) =>
          !placementContactErrors(field, { name: value }).name ||
          "Enter a name with at least one letter.",
      })
    ).trim(),
  };
  const email = (
    await prompts.input({
      message: `${humanize(type)} email`,
      required: field === "adopter",
      validate: (value: string) =>
        !placementContactErrors(field, { ...payload, email: value.trim() })
          .email || "Enter an email like kai@example.org.",
    })
  ).trim();
  if (email) payload.email = email;
  if (!personType) {
    const phone = (await prompts.input({ message: "Owner phone" })).trim();
    if (phone) payload.phone = phone;
    return payload;
  }
  const form = await client.people.getForm(personType);
  await promptForFields(
    prompts,
    form.fields
      .filter((f) => !["name", "email", "status"].includes(f.key))
      .map((f) =>
        fieldChoice(
          { ...f, required: false },
          { kind: "person", mode: "create", current: {}, payload, prompts },
        ),
      ),
    "Add a person field",
  );
  return payload;
}

export async function promptPlacement(
  prompts: PromptAdapter,
  client: PawPlacerClient | undefined,
  form: PetForm,
  payload: Values,
) {
  if (!client || !payload.status) return;
  const field = placementField(
    form.fields.find((f) => f.key === "status"),
    payload.status,
  );
  if (!field) return;
  const action = await prompts.select({
    message: humanize(field),
    choices: [
      ...(field === "adopter" ? [] : [{ name: "Skip", value: "skip" }]),
      { name: "Find an existing person", value: "search" },
      { name: "Enter a person UUID", value: "id" },
      { name: "Add a new person", value: "create" },
    ],
  });
  if (action === "skip") return;
  payload[field] = await contact(prompts, client, field, action);
  const dateKey = field === "foster" ? "foster_start_date" : "outcome_date";
  if (payload[dateKey]) return;
  const day = (
    await prompts.input({
      message: `${humanize(dateKey)} (YYYY-MM-DD, blank for today)`,
      validate: (value: string) =>
        !value.trim() ||
        validDay(value.trim()) ||
        "Enter a real date in YYYY-MM-DD format.",
    })
  ).trim();
  if (day) payload[dateKey] = day;
}
