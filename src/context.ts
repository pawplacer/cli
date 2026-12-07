import type { Command } from "commander";
import type { PawPlacerClient } from "pawplacer-sdk";

import type { OutputMode, Writable } from "./output";
import type { PromptAdapter } from "./prompts/adapter";

export interface ProgramDeps {
  env?: NodeJS.ProcessEnv;
  interactive?: boolean;
  prompts?: PromptAdapter;
  readFile?: (path: string, encoding: BufferEncoding) => Promise<string>;
  readStdin?: () => Promise<string>;
  stderr?: Writable;
  stdout?: Writable;
  stdoutIsTTY?: boolean;
  updateCheck?: () => Promise<string | undefined>;
}

export type ResolvedDeps = Required<Omit<ProgramDeps, "updateCheck">>;

export interface GlobalOptions {
  apiKey?: string;
  apiUrl?: string;
  compact?: boolean;
  debug?: boolean;
  json?: boolean;
  quiet?: boolean;
  timeout?: string;
}

export interface ActionContext {
  apiKey: string;
  apiUrl: string;
  client: PawPlacerClient;
  command: Command;
  deps: ResolvedDeps;
  globals: GlobalOptions;
  output: OutputMode;
}
