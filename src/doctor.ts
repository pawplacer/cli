import {
  type PaginatedResponse,
  PawPlacerError,
  type Pet,
  responseMeta,
  SDK_VERSION,
} from "pawplacer-sdk";

import type { ActionContext, ApiKeySource } from "./context";
import { credentialsPath, maskedKey } from "./credentials";
import type { DoctorReport, Rendered } from "./output";
import { CLI_VERSION } from "./version";

const KEY_SOURCES: Record<ApiKeySource, string> = {
  "--api-key": "the key from --api-key",
  PAWPLACER_API_KEY: "the key from PAWPLACER_API_KEY",
  "pawplacer login": "the key saved by `pawplacer login`",
  prompt: "the key you entered",
};

export async function doctor({
  apiKey,
  apiKeySource,
  apiUrl,
  client,
  deps,
  globals,
}: ActionContext): Promise<Rendered> {
  if (!globals.quiet) {
    deps.stderr.write(
      `Checking ${apiUrl} with ${KEY_SOURCES[apiKeySource]}…\n`,
    );
  }
  const basics = {
    apiKey: maskedKey(apiKey),
    apiKeySource,
    ...(apiKeySource === "pawplacer login" && {
      credentialsPath: credentialsPath(deps.env),
    }),
    apiUrl,
    cliVersion: CLI_VERSION,
    sdkVersion: SDK_VERSION,
  };
  const started = Date.now();
  let page: PaginatedResponse<Pet>;
  try {
    page = await client.pets.list({ limit: 1 });
  } catch (error) {
    const report: DoctorReport = {
      ...basics,
      error: error instanceof Error ? error.message : String(error),
      petsVisible: 0,
      responseTimeMs: Date.now() - started,
      sampleData: false,
    };
    return { view: "doctor", value: report, error };
  }
  const meta = responseMeta(page) ?? {};
  const responseTimeMs = Date.now() - started;
  const formStarted = Date.now();
  const formCheck = await client.pets.getForm().then(
    (form) => ({
      workspace: form.workspace.name,
      formRequestId: responseMeta(form)?.requestId,
    }),
    (error: unknown) => ({
      formError: error instanceof Error ? error.message : String(error),
      formRequestId:
        error instanceof PawPlacerError ? error.requestId : undefined,
    }),
  );
  const formResponseTimeMs = Date.now() - formStarted;
  const report: DoctorReport = {
    ...basics,
    apiVersion: meta.apiVersion,
    petsVisible: page.total,
    rateLimit: meta.rateLimit,
    requestId: meta.requestId,
    responseTimeMs,
    formResponseTimeMs,
    ...formCheck,
    sampleData: meta.sampleData === true,
  };
  return { view: "doctor", value: report, sampleData: report.sampleData };
}
