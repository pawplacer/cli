import {
  checkbox,
  confirm,
  input,
  number,
  password,
  search,
  select,
} from "@inquirer/prompts";

export interface PromptAdapter {
  checkbox: typeof checkbox;
  confirm: typeof confirm;
  input: typeof input;
  number: typeof number;
  password: typeof password;
  search?: typeof search;
  select: typeof select;
}

export function defaultPrompts(): PromptAdapter {
  return { checkbox, confirm, input, number, password, search, select };
}

export interface SearchChoice<T> {
  description?: string;
  name: string;
  value: T;
}

export function searchChoice<T>(
  prompts: PromptAdapter,
  options: {
    choices: SearchChoice<T>[];
    default?: T;
    message: string;
    pageSize?: number;
  },
): Promise<T> {
  if (!prompts.search) return prompts.select(options);
  const { choices, default: defaultValue, message, pageSize } = options;
  const suggested = choices.find((choice) => choice.value === defaultValue);
  const ordered = suggested
    ? [suggested, ...choices.filter((choice) => choice !== suggested)]
    : choices;
  return prompts.search({
    message,
    pageSize,
    source: (term) => {
      const tokens = (term ?? "").toLowerCase().trim().split(/\s+/);
      return ordered.filter((choice) => {
        const value = typeof choice.value === "string" ? choice.value : "";
        const searchable = `${choice.name} ${value}`.toLowerCase();
        return tokens.every((token) => searchable.includes(token));
      });
    },
  });
}

export function splitList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}
