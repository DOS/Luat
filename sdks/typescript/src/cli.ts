#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DosLawApiError, DosLawClient } from "./client.js";
import { DosLawMcpClient } from "./mcp.js";
import { parseCanonicalUri } from "./uri.js";
import {
  DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  signWebhookPayload,
  verifyWebhookSignature,
} from "./webhooks.js";

export interface CliIo {
  env: Record<string, string | undefined>;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  fetch?: typeof globalThis.fetch;
  nowSeconds?: () => number;
}

const HELP_TEXT = `dos-law-check — Thin developer CLI for law.dos.ai (MCP 2025-03-26, Canonical URIs & HMAC Webhooks)

Usage:
  dos-law-check rest-check [--base-url https://law.dos.ai] [--api-key-env DOS_API_KEY] [--query "hóa đơn điện tử"]
  dos-law-check mcp-check [--endpoint https://law.dos.ai/mcp] [--api-key-env DOS_API_KEY]
  dos-law-check uri-check <canonical-uri>
  dos-law-check webhook-sign --file <path> [--secret-env DOS_LEGAL_WEBHOOK_SECRET] [--timestamp <sec>] [--delivery-id <uuid>]
  dos-law-check webhook-verify --file <path> --timestamp <sec> --delivery-id <uuid> --signature <v1=...> [--secret-env DOS_LEGAL_WEBHOOK_SECRET] [--tolerance 300]
  dos-law-check webhook-send --url <https://...|http://127.0.0.1:...> [--file <path>] [--secret-env DOS_LEGAL_WEBHOOK_SECRET]
  dos-law-check --help

Security:
  API keys and webhook signing secrets are read strictly from environment variables (never CLI flags) and are never printed.`;

function parseFlags(args: string[]): {
  positional: string[];
  flags: Record<string, string>;
} {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx !== -1) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        const next = args[i + 1];
        if (next === undefined || next.startsWith("--")) {
          flags[key] = "true";
        } else {
          flags[key] = next;
          i++;
        }
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function parseNonNegativeInt(raw: string): number | null {
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function isAllowedEndpointUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol === "https:") {
    return true;
  }
  if (
    parsed.protocol === "http:" &&
    (parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "::1" ||
      parsed.hostname === "[::1]")
  ) {
    return true;
  }
  return false;
}

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    io.stdout(HELP_TEXT);
    return 0;
  }

  const [command, ...rest] = argv;
  const { positional, flags } = parseFlags(rest);

  if (command === "uri-check") {
    const uri = positional[0];
    if (!uri) {
      io.stderr("Error: uri-check requires a Canonical URI argument.");
      return 1;
    }
    const parsed = parseCanonicalUri(uri);
    if (!parsed) {
      io.stdout(JSON.stringify({ valid: false, raw: uri }, null, 2));
      return 1;
    }
    io.stdout(JSON.stringify({ valid: true, ...parsed }, null, 2));
    return 0;
  }

  if (command === "rest-check") {
    const rawBaseUrl = flags["base-url"] ?? "https://law.dos.ai";
    if (!isAllowedEndpointUrl(rawBaseUrl)) {
      io.stderr(
        "Error: --base-url must use https:// or local loopback http://127.0.0.1 / http://localhost."
      );
      return 1;
    }
    const baseUrl = rawBaseUrl.replace(/\/+$/, "");
    const apiKeyEnv = flags["api-key-env"] ?? "DOS_API_KEY";
    const apiKey = io.env[apiKeyEnv];
    const query = flags["query"] ?? "hóa đơn điện tử";
    const fetchImpl = io.fetch ?? globalThis.fetch;

    let openApiSummary: {
      openapi?: string;
      title?: string;
      version?: string;
      pathCount: number;
    };
    try {
      const specResponse = await fetchImpl(`${baseUrl}/openapi.json`, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!specResponse.ok) {
        io.stderr(
          `REST check failed: GET /openapi.json returned HTTP ${specResponse.status}.`
        );
        return 1;
      }
      const spec = (await specResponse.json()) as Record<string, unknown>;
      const info =
        spec["info"] && typeof spec["info"] === "object"
          ? (spec["info"] as Record<string, unknown>)
          : undefined;
      const paths =
        spec["paths"] && typeof spec["paths"] === "object"
          ? (spec["paths"] as Record<string, unknown>)
          : {};
      openApiSummary = {
        ...(typeof spec["openapi"] === "string" ? { openapi: spec["openapi"] } : {}),
        ...(typeof info?.["title"] === "string" ? { title: info["title"] } : {}),
        ...(typeof info?.["version"] === "string" ? { version: info["version"] } : {}),
        pathCount: Object.keys(paths).length,
      };
    } catch (err) {
      io.stderr(
        `REST check failed while fetching /openapi.json: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      return 1;
    }

    if (!apiKey) {
      io.stdout(
        JSON.stringify(
          {
            ok: true,
            baseUrl,
            openapi: openApiSummary,
            authenticatedSearch: `skipped (${apiKeyEnv} not set)`,
          },
          null,
          2
        )
      );
      return 0;
    }

    try {
      const client = new DosLawClient({
        apiKey,
        baseUrl,
        ...(io.fetch ? { fetch: io.fetch } : {}),
      });
      const pack = await client.searchLaws({ query, limit: 1 });
      io.stdout(
        JSON.stringify(
          {
            ok: true,
            baseUrl,
            openapi: openApiSummary,
            authenticatedSearch: {
              ok: true,
              query,
              answerMode: pack.answer_mode,
              confidence: pack.confidence,
              evidenceCount: Array.isArray(pack.evidence) ? pack.evidence.length : 0,
            },
          },
          null,
          2
        )
      );
      return 0;
    } catch (err) {
      if (err instanceof DosLawApiError) {
        io.stdout(
          JSON.stringify(
            {
              ok: false,
              baseUrl,
              openapi: openApiSummary,
              authenticatedSearch: {
                ok: false,
                status: err.status,
                ...(err.code ? { code: err.code } : {}),
                ...(err.errorType ? { errorType: err.errorType } : {}),
                ...(err.retryAfterSeconds !== undefined
                  ? { retryAfterSeconds: err.retryAfterSeconds }
                  : {}),
                ...(err.requestId ? { requestId: err.requestId } : {}),
                message: err.message,
              },
            },
            null,
            2
          )
        );
        return 1;
      }
      io.stderr(
        `REST search check failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return 1;
    }
  }

  if (command === "mcp-check") {
    const apiKeyEnv = flags["api-key-env"] ?? "DOS_API_KEY";
    const apiKey = io.env[apiKeyEnv];
    if (!apiKey) {
      io.stderr(`Error: environment variable ${apiKeyEnv} is not set.`);
      return 1;
    }
    const endpoint = flags["endpoint"] ?? "https://law.dos.ai/mcp";
    if (!isAllowedEndpointUrl(endpoint)) {
      io.stderr(
        "Error: --endpoint must use https:// or local loopback http://127.0.0.1 / http://localhost."
      );
      return 1;
    }
    try {
      const client = new DosLawMcpClient({
        apiKey,
        endpoint,
        ...(io.fetch ? { fetch: io.fetch } : {}),
      });
      const init = await client.initialize();
      await client.ping();
      const listed = await client.listTools();
      const toolNames = listed.tools.map((t) => String(t["name"] ?? ""));
      io.stdout(
        JSON.stringify(
          {
            ok: true,
            endpoint,
            protocolVersion: init["protocolVersion"],
            serverInfo: init["serverInfo"],
            toolCount: toolNames.length,
            tools: toolNames,
          },
          null,
          2
        )
      );
      return 0;
    } catch (err) {
      io.stderr(
        `MCP check failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return 1;
    }
  }

  if (command === "webhook-sign") {
    const filePath = flags["file"];
    if (!filePath) {
      io.stderr("Error: webhook-sign requires --file <path>.");
      return 1;
    }
    const secretEnv = flags["secret-env"] ?? "DOS_LEGAL_WEBHOOK_SECRET";
    const secret = io.env[secretEnv];
    if (!secret) {
      io.stderr(`Error: environment variable ${secretEnv} is not set.`);
      return 1;
    }
    try {
      const rawBody = readFileSync(filePath);
      let timestampSec: number | undefined;
      if (flags["timestamp"] !== undefined) {
        const parsedTs = parseNonNegativeInt(flags["timestamp"]);
        if (parsedTs === null) {
          io.stderr("Error: --timestamp must be a non-negative integer.");
          return 1;
        }
        timestampSec = parsedTs;
      } else if (io.nowSeconds) {
        timestampSec = io.nowSeconds();
      }
      const signed = signWebhookPayload({
        secret,
        rawBody,
        ...(timestampSec !== undefined ? { timestampSec } : {}),
        ...(flags["delivery-id"] ? { deliveryId: flags["delivery-id"] } : {}),
      });
      io.stdout(
        JSON.stringify(
          {
            timestampSec: signed.timestampSec,
            deliveryId: signed.deliveryId,
            headers: signed.headers,
          },
          null,
          2
        )
      );
      return 0;
    } catch (err) {
      io.stderr(
        `webhook-sign failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return 1;
    }
  }

  if (command === "webhook-verify") {
    const filePath = flags["file"];
    const timestamp = flags["timestamp"];
    const deliveryId = flags["delivery-id"];
    const signature = flags["signature"];
    if (!filePath || !timestamp || !deliveryId || !signature) {
      io.stderr(
        "Error: webhook-verify requires --file, --timestamp, --delivery-id, and --signature."
      );
      return 1;
    }
    const secretEnv = flags["secret-env"] ?? "DOS_LEGAL_WEBHOOK_SECRET";
    const secret = io.env[secretEnv];
    if (!secret) {
      io.stderr(`Error: environment variable ${secretEnv} is not set.`);
      return 1;
    }
    let toleranceSeconds = DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
    if (flags["tolerance"] !== undefined) {
      const parsedTolerance = parseNonNegativeInt(flags["tolerance"]);
      if (parsedTolerance === null) {
        io.stderr("Error: --tolerance must be a non-negative integer.");
        return 1;
      }
      toleranceSeconds = parsedTolerance;
    }

    try {
      const rawBody = readFileSync(filePath);
      const result = verifyWebhookSignature({
        secret,
        rawBody,
        headers: {
          "X-DOS-Legal-Timestamp": timestamp,
          "X-DOS-Legal-Delivery-Id": deliveryId,
          "X-DOS-Legal-Signature": signature,
        },
        toleranceSeconds,
        ...(io.nowSeconds ? { nowSeconds: io.nowSeconds() } : {}),
      });
      io.stdout(JSON.stringify(result, null, 2));
      return result.valid ? 0 : 1;
    } catch (err) {
      io.stderr(
        `webhook-verify failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return 1;
    }
  }

  if (command === "webhook-send") {
    const url = flags["url"];
    if (!url) {
      io.stderr("Error: webhook-send requires --url <target-url>.");
      return 1;
    }
    if (!isAllowedEndpointUrl(url)) {
      io.stderr(
        "Error: --url must use https:// or local loopback http://127.0.0.1 / http://localhost."
      );
      return 1;
    }
    const secretEnv = flags["secret-env"] ?? "DOS_LEGAL_WEBHOOK_SECRET";
    const secret = io.env[secretEnv];
    if (!secret) {
      io.stderr(`Error: environment variable ${secretEnv} is not set.`);
      return 1;
    }
    const fetchImpl = io.fetch ?? globalThis.fetch;
    try {
      const timestampSec = io.nowSeconds
        ? io.nowSeconds()
        : Math.floor(Date.now() / 1000);
      const deliveryId = flags["delivery-id"] ?? randomUUID();
      const rawBody = flags["file"]
        ? readFileSync(flags["file"])
        : Buffer.from(
            JSON.stringify({
              event_type: "legal.obligation.impacted",
              delivery_id: deliveryId,
              occurred_at: new Date(timestampSec * 1000).toISOString(),
              doc_uri: "vn/nd/2020/123-nd-cp",
              doc_number: "123/2020/ND-CP",
              domains: ["tax", "e-invoices"],
              effective_from: "2026-07-01",
              affected_entity_profiles: ["sme"],
              gold_verified: true,
            }),
            "utf8"
          );
      const signed = signWebhookPayload({
        secret,
        rawBody,
        timestampSec,
        deliveryId,
      });
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...signed.headers,
        },
        body: new Uint8Array(rawBody),
        signal: AbortSignal.timeout(15_000),
      });
      const responseText = await response.text();
      io.stdout(
        JSON.stringify(
          {
            ok: response.ok,
            status: response.status,
            deliveryId: signed.deliveryId,
            body: responseText,
          },
          null,
          2
        )
      );
      return response.ok ? 0 : 1;
    } catch (err) {
      io.stderr(
        `webhook-send failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return 1;
    }
  }

  io.stderr(`Unknown command: ${command}\n\n${HELP_TEXT}`);
  return 1;
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return (
      realpathSync(fileURLToPath(import.meta.url)) ===
      realpathSync(resolve(entry))
    );
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  runCli(process.argv.slice(2), {
    env: process.env,
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
  }).then((code) => {
    process.exit(code);
  });
}
