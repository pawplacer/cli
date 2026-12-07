import { PawPlacerApiError, SDK_VERSION } from "pawplacer-sdk";

import packageJson from "../package.json";
import type { ActionContext } from "./context";
import type { DoctorReport, Rendered } from "./output";

function keyPreview(apiKey: string): string {
  const [identifier] = apiKey.split(".");
  return identifier && identifier !== apiKey ? `${identifier}.***` : "***";
}

export async function doctor({
  apiKey,
  apiUrl,
  client,
}: ActionContext): Promise<Rendered> {
  const started = Date.now();
  const page = await client.pets.list({ limit: 1 });
  const meta = client.lastResponseMeta;
  const responseTimeMs = Date.now() - started;
  const formStarted = Date.now();
  const formCheck = await client.pets.getForm().then(
    (form) => ({
      workspace: form.workspace.name,
      formRequestId: client.lastResponseMeta.requestId,
    }),
    (error: unknown) => ({
      formError: error instanceof Error ? error.message : String(error),
      formRequestId:
        error instanceof PawPlacerApiError ? error.requestId : undefined,
    }),
  );
  const formResponseTimeMs = Date.now() - formStarted;
  const report: DoctorReport = {
    apiKey: keyPreview(apiKey),
    apiUrl,
    apiVersion: meta.apiVersion,
    cliVersion: packageJson.version,
    petsVisible: page.total,
    rateLimit: meta.rateLimit,
    requestId: meta.requestId,
    responseTimeMs,
    formResponseTimeMs,
    ...formCheck,
    sampleData: meta.sampleData === true,
    sdkVersion: SDK_VERSION,
  };
  return { view: "doctor", value: report, sampleData: report.sampleData };
}
