import process from "node:process";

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

type PromptContext = Parameters<typeof select>[1];

export const PROMPT_PAGE_SIZE = 14;

function onStderr<Prompt>(prompt: Prompt): Prompt {
  const call = prompt as (config: unknown, context?: PromptContext) => unknown;
  return ((config: unknown, context?: PromptContext) =>
    call(config, { output: process.stderr, ...context })) as Prompt;
}

export function defaultPrompts(): PromptAdapter {
  return {
    checkbox: onStderr(checkbox),
    confirm: onStderr(confirm),
    input: onStderr(input),
    number: onStderr(number),
    password: onStderr(password),
    search: onStderr(search),
    select: onStderr(select),
  };
}

interface SearchChoice<T> {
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
    search?: boolean;
  },
): Promise<T> {
  const { choices, default: defaultValue, message, pageSize } = options;
  if (!prompts.search || options.search === false) {
    return prompts.select({
      choices,
      default: defaultValue,
      message,
      pageSize,
    });
  }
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
