import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import {
  assertValidWebhookSignature,
  WebhookVerificationError,
  type WebhookEvent,
} from "../../sdks/typescript/dist/index.js";

const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB hard cap

export interface WebhookHandlerOptions {
  secret: string;
  seenDeliveryIds?: Set<string>;
  onEvent?: (event: WebhookEvent, deliveryId: string) => void | Promise<void>;
  nowSeconds?: () => number;
}

export function createWebhookHandler(options: WebhookHandlerOptions) {
  const seen = options.seenDeliveryIds ?? new Set<string>();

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

    let event: WebhookEvent;
    try {
      event = JSON.parse(rawBody.toString("utf8")) as WebhookEvent;
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "invalid_json" }));
      return;
    }

    seen.add(verified.deliveryId);
    if (options.onEvent) {
      await options.onEvent(event, verified.deliveryId);
    }

    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        status: "processed",
        delivery_id: verified.deliveryId,
        event_type: event.event_type,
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
