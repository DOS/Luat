import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import {
  assertValidWebhookSignature,
  WebhookVerificationError,
  type WebhookEvent,
} from "../../sdks/typescript/dist/index.js";

const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB hard cap

const STANDARD_EVENT_TYPES = new Set([
  "legal.document.published",
  "legal.document.amended",
  "legal.document.repealed",
  "legal.wiki.stale",
]);

function isValidWebhookEvent(value: unknown): value is WebhookEvent {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj["event_type"] !== "string" ||
    typeof obj["delivery_id"] !== "string" ||
    typeof obj["occurred_at"] !== "string"
  ) {
    return false;
  }
  if (obj["event_type"] === "legal.obligation.impacted") {
    return (
      Array.isArray(obj["domains"]) &&
      obj["domains"].length > 0 &&
      typeof obj["effective_from"] === "string" &&
      Array.isArray(obj["affected_entity_profiles"]) &&
      typeof obj["gold_verified"] === "boolean"
    );
  }
  return STANDARD_EVENT_TYPES.has(obj["event_type"]);
}

export interface WebhookHandlerOptions {
  secret: string;
  seenDeliveryIds?: Set<string>;
  onEvent?: (event: WebhookEvent, deliveryId: string) => void | Promise<void>;
  nowSeconds?: () => number;
}

export function createWebhookHandler(options: WebhookHandlerOptions) {
  const seen = options.seenDeliveryIds ?? new Set<string>();
  const inFlight = new Set<string>();

  return async function handleRequest(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "method_not_allowed" }));
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    try {
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > MAX_BODY_BYTES) {
          res.writeHead(413, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "payload_too_large" }));
          return;
        }
        chunks.push(buf);
      }
    } catch {
      if (!res.headersSent) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "request_stream_error" }));
      } else if (!res.writableEnded) {
        res.end();
      }
      return;
    }

    const rawBody = Buffer.concat(chunks);

    let verified: { deliveryId: string; timestamp: number };
    try {
      verified = assertValidWebhookSignature({
        secret: options.secret,
        rawBody,
        headers: req.headers,
        ...(options.nowSeconds ? { nowSeconds: options.nowSeconds() } : {}),
      });
    } catch (err) {
      const code =
        err instanceof WebhookVerificationError
          ? err.code
          : "WEBHOOK_SIGNATURE_INVALID";
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: code }));
      return;
    }

    if (seen.has(verified.deliveryId)) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({ status: "duplicate", delivery_id: verified.deliveryId })
      );
      return;
    }

    if (inFlight.has(verified.deliveryId)) {
      res.writeHead(409, { "content-type": "application/json" });
      res.end(
        JSON.stringify({ status: "in_progress", delivery_id: verified.deliveryId })
      );
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString("utf8"));
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "invalid_json" }));
      return;
    }

    if (!isValidWebhookEvent(parsed)) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "invalid_webhook_event" }));
      return;
    }

    inFlight.add(verified.deliveryId);
    try {
      if (options.onEvent) {
        await options.onEvent(parsed, verified.deliveryId);
      }
      // Mark delivery complete ONLY after processing succeeds so retries are never lost.
      seen.add(verified.deliveryId);
    } catch {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "processing_failed" }));
      return;
    } finally {
      inFlight.delete(verified.deliveryId);
    }

    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        status: "processed",
        delivery_id: verified.deliveryId,
        event_type: parsed.event_type,
      })
    );
  };
}

function logEvent(event: WebhookEvent, deliveryId: string): void {
  switch (event.event_type) {
    case "legal.obligation.impacted":
      console.log(
        `[impact] delivery=${deliveryId} domains=${event.domains.join(",")} gold=${event.gold_verified} effective=${event.effective_from}`
      );
      break;
    case "legal.document.published":
    case "legal.document.amended":
    case "legal.document.repealed":
    case "legal.wiki.stale":
      console.log(
        `[event] delivery=${deliveryId} type=${event.event_type} doc=${event.doc_uri ?? "n/a"} preliminary=${event.preliminary ?? true}`
      );
      break;
  }
}

const isMain =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const secret = process.env.DOS_LEGAL_WEBHOOK_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error(
      "Set DOS_LEGAL_WEBHOOK_SECRET (>= 16 chars) before starting the receiver."
    );
  }
  const port = Number.parseInt(process.env.PORT ?? "8787", 10);
  const server = createServer(
    createWebhookHandler({ secret, onEvent: logEvent })
  );
  server.listen(port, "127.0.0.1", () => {
    console.log(`DOS Legal Watch receiver listening on http://127.0.0.1:${port}`);
  });
}
