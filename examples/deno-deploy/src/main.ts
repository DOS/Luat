/**
 * Deno Deploy & local Deno 2 entrypoint for the DOS Legal AI Edge BFF &
 * Legal Watch Webhook starter.
 */

import {
  DEFAULT_LAW_BASE_URL,
  handleLawRequest,
  validateLawBaseUrl,
  type LawAppConfig,
} from "./handler.ts";
import { InMemoryReplayStore } from "./webhook.ts";

export function loadConfigFromEnv(): LawAppConfig {
  const rawBaseUrl = Deno.env.get("DOS_LAW_BASE_URL") ?? DEFAULT_LAW_BASE_URL;
  const baseUrl = validateLawBaseUrl(rawBaseUrl);

  return {
    apiKey: Deno.env.get("DOS_API_KEY") ?? "",
    baseUrl,
    webhookSecret: Deno.env.get("DOS_LAW_WEBHOOK_SECRET") ?? "",
    replayStore: new InMemoryReplayStore(),
  };
}

export function createFetchHandler(
  config: LawAppConfig = loadConfigFromEnv()
): (req: Request) => Promise<Response> {
  return (req: Request) => handleLawRequest(req, config);
}

export function resolvePort(rawPort: string | undefined): number {
  const trimmed = rawPort?.trim();
  if (!trimmed) {
    return 8000;
  }
  if (!/^\d+$/.test(trimmed)) {
    throw new RangeError("PORT must be an integer between 1 and 65535.");
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new RangeError("PORT must be an integer between 1 and 65535.");
  }
  return parsed;
}

if (import.meta.main) {
  const config = loadConfigFromEnv();
  const port = resolvePort(Deno.env.get("PORT"));
  Deno.serve({ port }, createFetchHandler(config));
}
