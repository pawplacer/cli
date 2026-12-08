import type { Command } from "commander";
import type { PawPlacerClient } from "pawplacer-sdk";

import type { OutputFormat, OutputMode, Writable } from "./output";
import type { PromptAdapter } from "./prompts/adapter";

export interface ProgramDeps {
  env?: NodeJS.ProcessEnv;
  interactive?: boolean;
  prompts?: PromptAdapter;
  readFile?: (path: string, encoding: BufferEncoding) => Promise<string>;
  readStdin?: () => Promise<string>;
  stderr?: Writable;
  stderrIsTTY?: boolean;
  stdinIsTTY?: boolean;
  stdout?: Writable;
  stdoutIsTTY?: boolean;
  updateCheck?: () => Promise<string | undefined>;
}

export type ResolvedDeps = Required<Omit<ProgramDeps, "updateCheck">>;

export interface GlobalOptions {
  apiKey?: string;
  apiUrl?: string;
  debug?: boolean;
  fields?: string[];
  output?: OutputFormat;
  quiet?: boolean;
  timeout?: number;
}

export type ApiKeySource =
  | "--api-key"
  | "PAWPLACER_API_KEY"
  | "pawplacer login"
  | "prompt";

export interface ActionContext {
  apiKey: string;
  apiKeySource: ApiKeySource;
  apiUrl: string;
  client: PawPlacerClient;
  command: Command;
  deps: ResolvedDeps;
  globals: GlobalOptions;
  output: OutputMode;
}
