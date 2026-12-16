import type { FormField, PetForm } from "pawplacer-sdk";

import { HOLD_STATUSES, placementField } from "../forms";
import type { PromptAdapter } from "./adapter";
import {
  type AskState,
  askField,
  type FieldChoice,
  fieldChoice,
  promptForFields,
} from "./fields";

type Values = Record<string, unknown>;

function statusOf(state: AskState): unknown {
  return state.payload.status ?? state.current.status;
}

function offeredWhen(field: FormField, state: AskState) {
  if (field.key === "declawed") {
    return () => (state.payload.species ?? state.current.species) === "cat";
  }
  if (field.key === "hold_until") {
    return () => HOLD_STATUSES.includes(String(statusOf(state)));
  }
  if (field.key === "status_change_notes") {
    return () => state.mode === "update" && "status" in state.payload;
  }
  return undefined;
}

function visibilityChoice(state: AskState): FieldChoice {
  const visible = () =>
    (state.payload.visible_to_adopters ?? state.current.visible_to_adopters) ===
    true;
  return {
    get name() {
      return visible() ? "Hide from adopters" : "Make visible to adopters";
    },
    value: "visible_to_adopters",
    ask: async () => {
      state.payload.visible_to_adopters = !visible();
    },
  };
}

function bySpeciesFirst(fields: FormField[]): FormField[] {
  return [
    ...fields.filter(({ key }) => key === "species"),
    ...fields.filter(({ key }) => key !== "species"),
  ];
}

export async function promptForPetCreate(
  prompts: PromptAdapter,
  loadForm: () => Promise<PetForm>,
  onWaiting: () => void,
): Promise<{ form: PetForm; payload: Values }> {
  const firstAnswer = prompts.input({ message: "Name", required: true });
  let ready = false;
  const loading = loadForm()
    .then(
      (form) => ({ form }),
      (error: unknown) => ({ error }),
    )
    .finally(() => {
      ready = true;
    });
  const name = (await firstAnswer).trim();
  if (!ready) onWaiting();
  const result = await loading;
  if ("error" in result) throw result.error;
  const { form } = result;

  const state: AskState = {
    kind: "pet",
    current: {},
    mode: "create",
    payload: { name },
    prompts,
  };
  const fields = form.fields.filter(({ key }) => key !== "name");
  for (const field of bySpeciesFirst(fields.filter((f) => f.required))) {
    await askField(field, state);
  }
  state.payload.visible_to_adopters = false;
  await promptForFields(
    prompts,
    [
      ...fields
        .filter((field) => !field.required)
        .map((field) => fieldChoice(field, state, offeredWhen(field, state))),
      visibilityChoice(state),
    ],
    "Add a field",
  );
  return { form, payload: state.payload };
}

export async function promptForPetChanges(
  prompts: PromptAdapter,
  form: PetForm,
  current: Values,
): Promise<Values> {
  const state: AskState = {
    kind: "pet",
    current,
    mode: "update",
    payload: {},
    prompts,
  };
  await promptForFields(
    prompts,
    [
      ...form.fields.map((field) =>
        fieldChoice(field, state, offeredWhen(field, state)),
      ),
      visibilityChoice(state),
      {
        name: "Assign a foster",
        value: "__assign_foster",
        when: () =>
          !state.payload.status &&
          placementField(
            form.fields.find((f) => f.key === "status"),
            current.status,
          ) === "foster",
        ask: async () => {
          state.payload.status = current.status;
        },
      },
    ],
    "Fields to change",
  );
  return state.payload;
}
