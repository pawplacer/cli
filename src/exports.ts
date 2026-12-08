import { randomUUID } from "node:crypto";
import { API_VERSION, DEFAULT_API_URL } from "pawplacer-sdk";

import type { Rendered } from "./output";
import { isRecord, shellQuote } from "./values";

export const EXPORT_FORMATS = ["json", "curl", "typescript"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export const CODE_EXPORT_FORMATS = ["curl", "typescript"] as const;
export type CodeExportFormat = (typeof CODE_EXPORT_FORMATS)[number];

export const EXPORT_LABELS: Record<ExportFormat, string> = {
  json: "Export JSON",
  curl: "Export cURL",
  typescript: "Export TypeScript",
};

type WriteCall = "pets.create" | "pets.update" | "people.create";

export interface WriteRequest {
  body: Record<string, unknown>;
  call: WriteCall;
  id?: string;
  expectedUpdatedAt?: string;
  idempotencyKey?: string;
}

function route({ call, id }: WriteRequest): ["PATCH" | "POST", string] {
  if (call === "people.create") return ["POST", "api/people"];
  if (call === "pets.create") return ["POST", "api/pets"];
  return ["PATCH", `api/pets/${encodeURIComponent(id ?? "")}`];
}

const WIDTH = 80;
const INDENT = "  ";
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

function stringLiteral(value: string): string {
  const doubles = value.split('"').length - 1;
  const singles = value.split("'").length - 1;
  if (doubles <= singles) return JSON.stringify(value);
  const body = JSON.stringify(value)
    .slice(1, -1)
    .replaceAll('\\"', '"')
    .replaceAll("'", "\\'");
  return `'${body}'`;
}

function propertyKey(key: string): string {
  return IDENTIFIER.test(key) ? key : stringLiteral(key);
}

function inline(value: unknown): string {
  if (typeof value === "string") return stringLiteral(value);
  if (Array.isArray(value)) {
    return value.length ? `[${value.map(inline).join(", ")}]` : "[]";
  }
  if (isRecord(value)) {
    const entries = Object.entries(value).map(
      ([key, item]) => `${propertyKey(key)}: ${inline(item)}`,
    );
    return entries.length ? `{ ${entries.join(", ")} }` : "{}";
  }
  return String(value);
}

function expanded(
  value: unknown[] | Record<string, unknown>,
  depth: number,
): string {
  const pad = INDENT.repeat(depth + 1);
  const close = INDENT.repeat(depth);
  if (Array.isArray(value)) {
    const items = value.map(
      (item) => `${pad}${print(item, depth + 1, pad.length + 1)},`,
    );
    return `[\n${items.join("\n")}\n${close}]`;
  }
  const entries = Object.entries(value).map(([key, item]) => {
    const prefix = `${pad}${propertyKey(key)}: `;
    return `${prefix}${print(item, depth + 1, prefix.length + 1)},`;
  });
  return `{\n${entries.join("\n")}\n${close}}`;
}

function hasSeveral(value: unknown): boolean {
  return (
    (Array.isArray(value) && value.length > 1) ||
    (isRecord(value) && Object.keys(value).length > 1)
  );
}

function print(value: unknown, depth: number, used: number): string {
  const text = inline(value);
  if (!Array.isArray(value) && !isRecord(value)) return text;
  if (!Object.keys(value).length) return text;
  const breaks =
    Array.isArray(value) &&
    value.length > 1 &&
    value.every(
      (item) =>
        hasSeveral(item) && Array.isArray(item) === Array.isArray(value[0]),
    );
  return breaks || used + text.length > WIDTH ? expanded(value, depth) : text;
}

function callArguments(head: string, args: unknown[]): string {
  const [body] = args.filter(isRecord);
  const last = args[args.length - 1];
  const leading = args
    .slice(0, -1)
    .map((arg) => `${inline(arg)}, `)
    .join("");
  const flat = `${head}(${args.map(inline).join(", ")});`;
  if (last !== body && flat.length <= WIDTH) return flat;
  if (body && last === body) {
    const hug = `${head}(${leading}${expanded(body, 0)});`;
    if (hug.split("\n")[0].length <= WIDTH) return hug;
  }
  const lines = args.map((arg) =>
    isRecord(arg) && arg === body
      ? `${INDENT}${expanded(arg, 1)},`
      : `${INDENT}${print(arg, 1, INDENT.length + 1)},`,
  );
  return `${head}(\n${lines.join("\n")}\n);`;
}

function typescript(request: WriteRequest, apiUrl: string): string {
  const options = Object.fromEntries(
    Object.entries({
      expectedUpdatedAt: request.expectedUpdatedAt,
      idempotencyKey: request.idempotencyKey,
    }).filter(([, value]) => value !== undefined),
  );
  const args = [
    ...(request.id === undefined ? [] : [request.id]),
    request.body,
    ...(Object.keys(options).length ? [options] : []),
  ];
  const result = request.call.startsWith("pets") ? "pet" : "person";
  const verb = request.call.endsWith("create") ? "Created" : "Updated";
  const url = apiUrl.replace(/\/+$/, "");
  const client =
    url === DEFAULT_API_URL
      ? "const pawplacer = new PawPlacerClient();"
      : callArguments("const pawplacer = new PawPlacerClient", [
          { apiUrl: url },
        ]);
  return [
    'import { PawPlacerClient } from "pawplacer-sdk";',
    "",
    client,
    "",
    callArguments(`const ${result} = await pawplacer.${request.call}`, args),
    "",
    `console.log(\`${verb} \${${result}.name} (\${${result}.id})\`);`,
  ].join("\n");
}

function idempotencyHeader(key: string | undefined): string {
  const trimmed = key?.trim();
  if (!trimmed) return randomUUID();
  return /^[\x20-\x7e]*$/.test(trimmed)
    ? trimmed
    : encodeURIComponent(trimmed.toWellFormed());
}

function curl(request: WriteRequest, apiUrl: string): string {
  const [method, path] = route(request);
  const url = new URL(path, `${apiUrl.replace(/\/+$/, "")}/`).href;
  const headers = {
    ...(request.expectedUpdatedAt && {
      "X-Expected-Updated-At": request.expectedUpdatedAt,
    }),
    "Idempotency-Key": idempotencyHeader(request.idempotencyKey),
  };
  return [
    `curl --fail-with-body -X ${method} ${shellQuote(url)}`,
    '-H "X-API-Key: $PAWPLACER_API_KEY"',
    "-H 'Content-Type: application/json'",
    `-H 'X-Api-Version: ${API_VERSION}'`,
    ...Object.entries(headers).map(
      ([name, value]) => `-H ${shellQuote(`${name}: ${value}`)}`,
    ),
    `--data-binary ${shellQuote(JSON.stringify(request.body, null, 2))}`,
  ].join(" \\\n  ");
}

export function exportText(
  request: WriteRequest,
  apiUrl: string,
  format: ExportFormat,
): string {
  if (format === "json") return JSON.stringify(request.body, null, 2);
  return format === "curl"
    ? curl(request, apiUrl)
    : typescript(request, apiUrl);
}

export function writeExport(
  request: WriteRequest,
  apiUrl: string,
  format: ExportFormat,
): Rendered {
  return { view: "text", value: exportText(request, apiUrl, format) };
}
