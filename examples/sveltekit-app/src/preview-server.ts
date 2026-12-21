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

const PREVIEW_ORIGIN = "http://127.0.0.1";

function incomingMessageToRequest(req: IncomingMessage): Request | null {
  const method = (req.method ?? "GET").toUpperCase();
  const rawUrl = req.url ?? "/";
  if (!rawUrl.startsWith("/") || rawUrl.startsWith("//")) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(rawUrl, PREVIEW_ORIGIN);
  } catch {
    return null;
  }
  const headers = new Headers();

  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else {
      headers.set(key, value);
    }
  }

  const hasBody = method !== "GET" && method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = {
    method,
    headers,
  };
  if (hasBody) {
    init.body = Readable.toWeb(req) as unknown as NonNullable<
      RequestInit["body"]
    >;
    init.duplex = "half";
  }

  return new Request(url, init);
}

async function writeWebResponse(
  res: ServerResponse,
  webRes: Response
): Promise<void> {
  const headers: Record<string, string> = {};
  webRes.headers.forEach((value, key) => {
    headers[key] = value;
  });
  res.writeHead(webRes.status, headers);
  const body = new Uint8Array(await webRes.arrayBuffer());
  res.end(body);
}

/**
 * Creates a zero-dependency Node HTTP preview server wrapping `handleLawRequest`.
 */
export function createPreviewServer(config: LawAppConfig): Server {
  const safeBaseUrl = validateLawBaseUrl(config.baseUrl);
  const normalizedConfig: LawAppConfig = {
    ...config,
    baseUrl: safeBaseUrl,
  };

  return createServer(async (req, res) => {
    try {
      const webReq = incomingMessageToRequest(req);
      if (!webReq) {
        res.writeHead(400, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(
          JSON.stringify({
            error: { code: "INVALID_URL", message: "Malformed request target." },
          })
        );
        return;
      }
      const webRes = await handleLawRequest(webReq, normalizedConfig);
      await writeWebResponse(res, webRes);
    } catch (err) {
      const message = redactSecrets(
        err instanceof Error ? err.message : "Internal server error."
      );
      if (!res.headersSent) {
        res.writeHead(500, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(
          JSON.stringify({
            error: { code: "INTERNAL_ERROR", message },
          })
        );
      } else if (!res.destroyed) {
        res.destroy();
      }
    }
  });
}

const isMainModule =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  const rawPort = (process.env.PORT ?? "5173").trim();
  const port = /^\d+$/.test(rawPort) ? Number.parseInt(rawPort, 10) : NaN;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    console.error(`Invalid PORT: ${rawPort}`);
    process.exit(1);
  }

  const baseUrl = validateLawBaseUrl(
    process.env.DOS_LAW_BASE_URL ?? DEFAULT_LAW_BASE_URL
  );
  const server = createPreviewServer({
    apiKey: process.env.DOS_API_KEY ?? "",
    baseUrl,
    webhookSecret: process.env.DOS_LAW_WEBHOOK_SECRET,
  });

  server.listen(port, "127.0.0.1", () => {
    console.log(
      `[sveltekit-dos-law-app] Preview server listening on http://127.0.0.1:${port} (upstream: ${baseUrl})`
    );
  });
}
