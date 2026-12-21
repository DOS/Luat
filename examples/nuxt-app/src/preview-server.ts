import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { handleLawRequest, type LawAppConfig } from "./handlers.ts";
import {
  DEFAULT_LAW_BASE_URL,
  redactSecrets,
  validateLawBaseUrl,
} from "./sdk.ts";

function toWebRequest(req: IncomingMessage): Request {
  const host = req.headers.host || "127.0.0.1";
  const url = new URL(req.url ?? "/", `http://${host}`);
  const headers = new Headers();

  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const entry of value) {
        headers.append(key, entry);
      }
    } else {
      headers.set(key, value);
    }
  }

  const method = req.method ?? "GET";
  const hasBody = method !== "GET" && method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = {
    method,
    headers,
  };

  if (hasBody) {
    init.body = Readable.toWeb(req) as unknown as RequestInit["body"];
    init.duplex = "half";
  }

  return new Request(url.toString(), init);
}

async function writeWebResponse(
  webRes: Response,
  res: ServerResponse
): Promise<void> {
  const headerEntries: Record<string, string> = {};
  webRes.headers.forEach((value, key) => {
    headerEntries[key] = value;
  });
  res.writeHead(webRes.status, headerEntries);
  const bytes = new Uint8Array(await webRes.arrayBuffer());
  res.end(bytes);
}

/**
 * Creates a standalone Node.js HTTP preview server around `handleLawRequest`.
 * Preserves raw request streams for HMAC-SHA256 webhook verification.
 */
export function createPreviewServer(config: LawAppConfig): Server {
  const validatedBaseUrl = validateLawBaseUrl(config.baseUrl);
  const resolvedConfig: LawAppConfig = {
    ...config,
    baseUrl: validatedBaseUrl,
  };

  return createServer((req, res) => {
    void (async () => {
      try {
        const webReq = toWebRequest(req);
        const webRes = await handleLawRequest(webReq, resolvedConfig);
        await writeWebResponse(webRes, res);
      } catch (err) {
        const message =
          err instanceof Error
            ? redactSecrets(err.message)
            : "Internal preview server error.";
        if (!res.headersSent) {
          res.writeHead(500, {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          });
        }
        res.end(
          JSON.stringify({
            error: {
              code: "INTERNAL_ERROR",
              message,
            },
          })
        );
      }
    })();
  });
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return import.meta.url === pathToFileURL(entry).href;
}

if (isMainModule()) {
  const portRaw = process.env["PORT"] ?? "3000";
  const port = Number.parseInt(portRaw, 10);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError(`Invalid PORT value: ${portRaw}`);
  }
  const host = process.env["HOST"] ?? "127.0.0.1";
  const baseUrl = validateLawBaseUrl(
    process.env["DOS_LAW_BASE_URL"] ?? DEFAULT_LAW_BASE_URL
  );
  const server = createPreviewServer({
    apiKey: process.env["DOS_API_KEY"] ?? "",
    baseUrl,
    webhookSecret: process.env["DOS_LAW_WEBHOOK_SECRET"],
  });

  server.listen(port, host, () => {
    const addr = server.address();
    const listenPort =
      addr && typeof addr === "object" ? addr.port : port;
    console.log(
      `nuxt-dos-law-app preview server listening at http://${host}:${listenPort} (upstream: ${baseUrl})`
    );
  });
}
