import {
  createWorkerHandler,
  type WorkerEnv,
  type WorkerExecutionContext,
} from "./handlers.ts";

export {
  createWorkerHandler,
  type WorkerEnv,
  type WorkerExecutionContext,
  type WorkerHandlerOptions,
} from "./handlers.ts";
export {
  InMemoryReplayStore,
  PayloadTooLargeError,
  constantTimeEqualBytes,
  handleLegalWatchWebhook,
  readBoundedRequestBody,
  signWebhookPayload,
  verifyWebhookSignature,
  type LegalWatchWebhookMetadata,
  type ReplayStore,
} from "./webhook.ts";

const defaultWorkerHandler = createWorkerHandler();

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx?: WorkerExecutionContext
  ): Promise<Response> {
    return defaultWorkerHandler.fetch(request, env, ctx);
  },
};
