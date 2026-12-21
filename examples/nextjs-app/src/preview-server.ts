import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { pathToFileURL } from "node:url";
import { handleLawRequest, type LawAppConfig } from "./handlers.ts";
import { DEFAULT_LAW_BASE_URL, redactSecrets } from "./sdk.ts";
import { MAX_WEBHOOK_BODY_BYTES } from "./webhook.ts";

const MAX_INCOMING_BYTES = MAX_WEBHOOK_BODY_BYTES + 1;

export function loadConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env
): LawAppConfig {
  return {
    apiKey: env["DOS_API_KEY"],
    baseUrl: env["DOS_LAW_BASE_URL"] ?? DEFAULT_LAW_BASE_URL,
    webhookSecret: env["DOS_LAW_WEBHOOK_SECRET"],
  };
}

function buildWebHeaders(req: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else {
      headers.set(key, value);
    }
  }
  return headers;
}

async function readIncomingBody(req: IncomingMessage): Promise<Uint8Array> {
  const contentLength = req.headers["content-length"];
  if (
    typeof contentLength === "string" &&
    /^\d+$/.test(contentLength.trim()) &&
    Number(contentLength.trim()) > MAX_WEBHOOK_BODY_BYTES
  ) {
    req.resume();
    return new Uint8Array(MAX_INCOMING_BYTES);
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    chunks.push(buf);
    if (total >= MAX_INCOMING_BYTES) {
      // Stop buffering once over 1 MiB + 1 byte so downstream returns 413 cleanly
      req.resume();
      break;
    }
  }
  return Buffer.concat(chunks);
}

async function toWebRequest(
  req: IncomingMessage,
  host: string
): Promise<Request> {
  const method = (req.method ?? "GET").toUpperCase();
  let targetUrl: URL;
  try {
    targetUrl = new URL(req.url ?? "/", `http://${host}`);
  } catch {
    targetUrl = new URL(req.url ?? "/", "http://127.0.0.1");
  }
  const headers = buildWebHeaders(req);

  if (method === "GET" || method === "HEAD") {
    return new Request(targetUrl, { method, headers });
  }

  const rawBytes = await readIncomingBody(req);
  const body = new Uint8Array(rawBytes.byteLength);
  body.set(rawBytes);
  return new Request(targetUrl, {
    method,
    headers,
    body,
  });
}

async function writeWebResponse(
  webRes: Response,
  res: ServerResponse
): Promise<void> {
  const headersObj: Record<string, string> = {};
  webRes.headers.forEach((value, key) => {
    headersObj[key] = value;
  });
  res.writeHead(webRes.status, headersObj);
  const buf = Buffer.from(await webRes.arrayBuffer());
  res.end(buf);
}

/**
 * Creates a zero-dependency Node HTTP preview server backed by `handleLawRequest`.
 */
export function createPreviewServer(config: LawAppConfig): Server {
  return createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? "127.0.0.1";
      const webReq = await toWebRequest(req, host);
      const webRes = await handleLawRequest(webReq, config);
      await writeWebResponse(webRes, res);
    } catch (err) {
      const safeMsg = redactSecrets(
        err instanceof Error ? err.message : "Internal server error",
        [config.apiKey, config.webhookSecret]
      );
      if (!res.headersSent) {
        res.writeHead(500, {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        });
      }
      res.end(
        JSON.stringify({
          error: { code: "INTERNAL_ERROR", message: safeMsg },
        })
      );
    }
  });
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectEntry) {
  const port = Number.parseInt(process.env["PORT"] ?? "3000", 10);
  const server = createPreviewServer(loadConfigFromEnv());
  server.listen(port, "127.0.0.1", () => {
    console.log(
      `Next.js DOS Legal preview server listening on http://127.0.0.1:${port}`
    );
  });
}
