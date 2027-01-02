import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { DEFAULT_MCP_URL, MCP_PROTOCOL_VERSION } from "./mcp.js";

export const DEFAULT_MCP_ENDPOINT = DEFAULT_MCP_URL;
export const DEFAULT_API_KEY_ENV = "DOS_API_KEY";
export const DEFAULT_MCP_PROXY_MAX_CONCURRENCY = 8;
const DEFAULT_MAX_CONTROL_CONCURRENCY = 4;
const DEFAULT_MAX_PENDING_QUEUE_MULTIPLIER = 8;

export interface McpProxyOptions {
  apiKey: string;
  endpoint?: string;
  protocolVersion?: string;
  input?: Readable;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  maxConcurrency?: number;
}

type JsonRpcId = string | number | null;

export function isAllowedEndpointUrl(rawUrl: string): boolean {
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

export function redactSecrets(text: string, secret?: string): string {
  let sanitized = text.replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]");
  if (secret) {
    sanitized = sanitized.split(secret).join("[REDACTED]");
  }
  return sanitized;
}

function redactUnknown(value: unknown, secret: string): unknown {
  if (typeof value === "string") {
    return redactSecrets(value, secret);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactUnknown(item, secret));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactUnknown(v, secret);
    }
    return out;
  }
  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJsonRpcResponseMessage(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    typeof value["method"] !== "string" &&
    (Object.prototype.hasOwnProperty.call(value, "result") ||
      Object.prototype.hasOwnProperty.call(value, "error"))
  );
}

function sanitizeOutgoingMessage(message: unknown, secret: string): unknown {
  return Array.isArray(message)
    ? message.map((entry) => sanitizeOutgoingEntry(entry, secret))
    : sanitizeOutgoingEntry(message, secret);
}

function sanitizeOutgoingEntry(message: unknown, secret: string): unknown {
  if (!isPlainObject(message) || message["error"] === undefined) {
    return message;
  }
  return {
    ...message,
    error: redactUnknown(message["error"], secret),
  };
}

function drainLines(
  buffer: string,
  flush: boolean
): { lines: string[]; rest: string } {
  const lines: string[] = [];
  let start = 0;

  for (let i = 0; i < buffer.length; i++) {
    const ch = buffer[i];
    if (ch === "\n") {
      lines.push(buffer.slice(start, i));
      start = i + 1;
    } else if (ch === "\r") {
      if (i + 1 < buffer.length) {
        lines.push(buffer.slice(start, i));
        if (buffer[i + 1] === "\n") {
          i++;
        }
        start = i + 1;
      } else if (flush) {
        lines.push(buffer.slice(start, i));
        start = i + 1;
      } else {
        break;
      }
    }
  }

  const rest = buffer.slice(start);
  if (flush && rest.length > 0) {
    lines.push(rest);
    return { lines, rest: "" };
  }
  return { lines, rest };
}

function tryExtractJsonRpcError(
  rawText: string,
  fallbackId: JsonRpcId,
  secret: string
): Record<string, unknown> | null {
  if (rawText.trim().length === 0) {
    return null;
  }
  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (!isPlainObject(parsed)) {
      return null;
    }
    const err = parsed["error"];
    if (
      parsed["jsonrpc"] === "2.0" &&
      isPlainObject(err) &&
      typeof err["code"] === "number" &&
      typeof err["message"] === "string"
    ) {
      const id =
        Object.prototype.hasOwnProperty.call(parsed, "id") &&
        parsed["id"] !== undefined
          ? parsed["id"]
          : fallbackId;
      return {
        ...parsed,
        id,
        error: redactUnknown(err, secret),
      };
    }
  } catch {
    return null;
  }
  return null;
}

function extractHttpErrorDetail(rawText: string, secret: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return "";
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (isPlainObject(parsed)) {
      const nestedError = parsed["error"];
      if (
        isPlainObject(nestedError) &&
        typeof nestedError["message"] === "string"
      ) {
        return redactSecrets(nestedError["message"], secret);
      }
      if (typeof parsed["message"] === "string") {
        return redactSecrets(parsed["message"], secret);
      }
    }
  } catch {
    // Fall back to bounded plain-text snippet
  }
  return redactSecrets(trimmed.slice(0, 300), secret);
}

/**
 * Bridges newline-delimited JSON-RPC 2.0 stdio streams to a hosted or loopback
 * Streamable HTTP MCP (`2025-03-26`) endpoint with sticky `Mcp-Session-Id`.
 */
export async function runMcpProxy(options: McpProxyOptions): Promise<void> {
  const apiKey = options.apiKey;
  if (!apiKey) {
    throw new Error("mcp-proxy requires a non-empty API key.");
  }

  const endpoint = options.endpoint ?? DEFAULT_MCP_ENDPOINT;
  if (!isAllowedEndpointUrl(endpoint)) {
    throw new Error(
      "Endpoint must use https:// or local loopback http://127.0.0.1 / http://localhost."
    );
  }

  const timeoutMs = options.timeoutMs ?? 30_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("timeoutMs must be a positive finite number.");
  }

  const maxConcurrency =
    options.maxConcurrency ?? DEFAULT_MCP_PROXY_MAX_CONCURRENCY;
  if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
    throw new Error("maxConcurrency must be a positive integer.");
  }

  const protocolVersion = options.protocolVersion ?? MCP_PROTOCOL_VERSION;
  const input = options.input ?? process.stdin;
  const stdout =
    options.stdout ??
    ((line: string) => {
      process.stdout.write(`${line}\n`);
    });
  const stderr =
    options.stderr ??
    ((line: string) => {
      process.stderr.write(`${line}\n`);
    });
  const fetchImpl = options.fetch ?? globalThis.fetch;

  let sessionId: string | undefined;
  let sessionGeneration = 0;

  const resetSession = (): {
    sentSessionId: undefined;
    sentGeneration: number;
  } => {
    sessionId = undefined;
    sessionGeneration += 1;
    return { sentSessionId: undefined, sentGeneration: sessionGeneration };
  };

  const captureSession = (): {
    sentSessionId: string | undefined;
    sentGeneration: number;
  } => ({
    sentSessionId: sessionId,
    sentGeneration: sessionGeneration,
  });

  const applySessionFromResponse = (
    status: number,
    returnedSessionId: string | undefined,
    sentSessionId: string | undefined,
    sentGeneration: number
  ): void => {
    if (status === 404) {
      if (
        sentSessionId !== undefined &&
        sessionGeneration === sentGeneration &&
        sessionId === sentSessionId
      ) {
        sessionId = undefined;
        sessionGeneration += 1;
      }
      return;
    }
    if (returnedSessionId && sessionGeneration === sentGeneration) {
      sessionId = returnedSessionId;
    }
  };

  const emitError = (id: JsonRpcId, code: number, message: string): void => {
    stdout(
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        error: {
          code,
          message: redactSecrets(message, apiKey),
        },
      })
    );
  };

  // Writes a sanitized upstream message (or batch) to stdout and returns whether
  // it was written. On the client-response lane, JSON-RPC responses go to stderr
  // instead because their ids belong to the server and could collide with client
  // request ids.
  const forwardUpstreamMessage = (
    message: unknown,
    isClientResponseLane: boolean
  ): boolean => {
    let outgoing = sanitizeOutgoingMessage(message, apiKey);
    if (isClientResponseLane) {
      const isBatch = Array.isArray(outgoing);
      const entries: unknown[] = Array.isArray(outgoing) ? outgoing : [outgoing];
      const ignored = entries.filter(isJsonRpcResponseMessage);
      if (ignored.length > 0) {
        stderr(
          `[mcp-proxy] Ignoring upstream JSON-RPC response to client response: ${redactSecrets(
            JSON.stringify(isBatch ? ignored : ignored[0]),
            apiKey
          )}`
        );
        const kept = entries.filter((entry) => !isJsonRpcResponseMessage(entry));
        if (kept.length === 0) {
          return false;
        }
        outgoing = kept;
      }
    }
    stdout(JSON.stringify(outgoing));
    return true;
  };

  const consumeSseStream = async (
    body: ReadableStream<Uint8Array>,
    hasRequestId: boolean,
    requestId: JsonRpcId | undefined,
    isClientResponseLane = false
  ): Promise<void> => {
    const reader = body.getReader();
    const decoder = new StringDecoder("utf8");
    let sseBuffer = "";
    const dataLines: string[] = [];
    let emittedCount = 0;

    const flushEvent = (): void => {
      if (dataLines.length === 0) {
        return;
      }
      const payload = dataLines.join("\n").trim();
      dataLines.length = 0;
      if (!payload || payload === "[DONE]") {
        return;
      }
      try {
        const parsed = JSON.parse(payload) as unknown;
        if (forwardUpstreamMessage(parsed, isClientResponseLane)) {
          emittedCount++;
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        stderr(
          `[mcp-proxy] Invalid JSON in SSE event: ${redactSecrets(errMsg, apiKey)}`
        );
      }
    };

    const handleSseLines = (lines: string[]): void => {
      for (const line of lines) {
        if (line === "") {
          flushEvent();
        } else if (line.startsWith(":")) {
          continue;
        } else if (line.startsWith("data:")) {
          const rawValue = line.slice(5);
          dataLines.push(rawValue.startsWith(" ") ? rawValue.slice(1) : rawValue);
        }
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          sseBuffer += decoder.write(Buffer.from(value));
          const { lines, rest } = drainLines(sseBuffer, false);
          sseBuffer = rest;
          handleSseLines(lines);
        }
      }
      sseBuffer += decoder.end();
      const { lines } = drainLines(sseBuffer, true);
      handleSseLines(lines);
      flushEvent();
    } finally {
      reader.releaseLock();
    }

    if (hasRequestId && emittedCount === 0) {
      emitError(
        requestId!,
        -32603,
        "Upstream MCP SSE stream ended without a valid JSON-RPC response."
      );
    }
  };

  interface ParsedIncomingLine {
    parsed: Record<string, unknown>;
    hasRequestId: boolean;
    requestId: JsonRpcId | undefined;
    isInitialize: boolean;
    isClientRequest: boolean;
  }

  const parseIncomingLine = (rawLine: string): ParsedIncomingLine | null => {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      return null;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      stderr(`[mcp-proxy] Invalid JSON input: ${redactSecrets(errMsg, apiKey)}`);
      emitError(null, -32700, "Parse error: invalid JSON input");
      return null;
    }

    if (!isPlainObject(parsed)) {
      stderr("[mcp-proxy] Invalid JSON-RPC message: expected a JSON object");
      emitError(null, -32600, "Invalid Request: expected a JSON-RPC object");
      return null;
    }

    const hasOwnId = Object.prototype.hasOwnProperty.call(parsed, "id");
    const rawId = hasOwnId ? parsed["id"] : undefined;
    const isValidId =
      rawId === undefined ||
      typeof rawId === "string" ||
      typeof rawId === "number" ||
      rawId === null;

    if (!isValidId) {
      stderr("[mcp-proxy] Invalid JSON-RPC id type");
      emitError(null, -32600, "Invalid Request: id must be string, number, or null");
      return null;
    }

    const hasRequestId = hasOwnId && rawId !== undefined;
    const requestId = hasRequestId ? (rawId as JsonRpcId) : undefined;
    const hasMethod =
      typeof parsed["method"] === "string" && parsed["method"].length > 0;
    const isClientResponse =
      hasRequestId &&
      (Object.prototype.hasOwnProperty.call(parsed, "result") ||
        Object.prototype.hasOwnProperty.call(parsed, "error"));

    if (!hasMethod && !isClientResponse) {
      stderr("[mcp-proxy] Invalid JSON-RPC message: missing method");
      emitError(
        hasRequestId ? requestId! : null,
        -32600,
        "Invalid Request: missing method"
      );
      return null;
    }

    return {
      parsed,
      hasRequestId,
      requestId,
      isInitialize: parsed["method"] === "initialize",
      isClientRequest: hasRequestId && hasMethod,
    };
  };

  const dispatchParsedLine = async (
    item: ParsedIncomingLine,
    sentSessionId: string | undefined,
    sentGeneration: number
  ): Promise<void> => {
    const { parsed, hasRequestId, requestId, isClientRequest } = item;
    // Only client requests expect a JSON-RPC reply on stdout; client responses
    // belong to the server's id space, so upstream errors go to stderr only.
    const expectsReply = isClientRequest;
    const isClientResponseLane = hasRequestId && !isClientRequest;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": protocolVersion,
    };
    if (sentSessionId) {
      headers["Mcp-Session-Id"] = sentSessionId;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(parsed),
        signal: controller.signal,
      });

      const returnedSessionId = response.headers.get("mcp-session-id")?.trim();
      applySessionFromResponse(
        response.status,
        returnedSessionId,
        sentSessionId,
        sentGeneration
      );

      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();

      if (!response.ok) {
        const rawText = await response.text();
        const detail = extractHttpErrorDetail(rawText, apiKey);
        stderr(
          `[mcp-proxy] Upstream HTTP ${response.status}${detail ? `: ${detail}` : ""}`
        );
        if (expectsReply) {
          const forwarded = tryExtractJsonRpcError(rawText, requestId!, apiKey);
          if (forwarded) {
            stdout(JSON.stringify(forwarded));
          } else {
            emitError(
              requestId!,
              -32603,
              `Upstream MCP HTTP ${response.status}${detail ? `: ${detail}` : ""}`
            );
          }
        }
        return;
      }

      if (response.status === 202 || response.status === 204) {
        if (response.body) {
          await response.body.cancel();
        }
        return;
      }

      if (contentType.includes("text/event-stream")) {
        if (!response.body) {
          if (expectsReply) {
            emitError(
              requestId!,
              -32603,
              "Upstream MCP SSE response had an empty body."
            );
          }
          return;
        }
        await consumeSseStream(
          response.body,
          expectsReply,
          requestId,
          isClientResponseLane
        );
        return;
      }

      const rawText = await response.text();
      if (rawText.trim().length === 0) {
        return;
      }

      let jsonBody: unknown;
      try {
        jsonBody = JSON.parse(rawText);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        stderr(
          `[mcp-proxy] Invalid JSON in upstream response: ${redactSecrets(errMsg, apiKey)}`
        );
        if (expectsReply) {
          emitError(
            requestId!,
            -32603,
            `Invalid JSON in upstream response: ${errMsg}`
          );
        }
        return;
      }

      forwardUpstreamMessage(jsonBody, isClientResponseLane);
    } catch (err) {
      const errMsg = redactSecrets(
        err instanceof Error ? err.message : String(err),
        apiKey
      );
      stderr(`[mcp-proxy] Upstream request failed: ${errMsg}`);
      if (expectsReply) {
        emitError(requestId!, -32603, `Upstream request failed: ${errMsg}`);
      }
    } finally {
      clearTimeout(timer);
    }
  };

  interface QueuedTask {
    item: ParsedIncomingLine;
    sentSessionId: string | undefined;
    sentGeneration: number;
  }

  const maxPendingQueue = Math.max(
    maxConcurrency * DEFAULT_MAX_PENDING_QUEUE_MULTIPLIER,
    16
  );
  const activeTasks = new Set<Promise<void>>();
  const controlTasks = new Set<Promise<void>>();
  const responseTasks = new Set<Promise<void>>();
  const pendingQueue: QueuedTask[] = [];
  const controlQueue: QueuedTask[] = [];
  const responseQueue: QueuedTask[] = [];

  const pumpPendingQueue = (): void => {
    while (activeTasks.size < maxConcurrency && pendingQueue.length > 0) {
      const next = pendingQueue.shift()!;
      launchActiveTask(next);
    }
  };

  const pumpControlQueue = (): void => {
    while (
      controlTasks.size < DEFAULT_MAX_CONTROL_CONCURRENCY &&
      controlQueue.length > 0
    ) {
      const next = controlQueue.shift()!;
      launchControlTask(next);
    }
  };

  const pumpResponseQueue = (): void => {
    while (
      responseTasks.size < DEFAULT_MAX_CONTROL_CONCURRENCY &&
      responseQueue.length > 0
    ) {
      const next = responseQueue.shift()!;
      launchResponseTask(next);
    }
  };

  const launchActiveTask = (task: QueuedTask): void => {
    const wrapped = dispatchParsedLine(
      task.item,
      task.sentSessionId,
      task.sentGeneration
    )
      .catch(() => undefined)
      .finally(() => {
        activeTasks.delete(wrapped);
        pumpPendingQueue();
      });
    activeTasks.add(wrapped);
  };

  const launchResponseTask = (task: QueuedTask): void => {
    const wrapped = dispatchParsedLine(
      task.item,
      task.sentSessionId,
      task.sentGeneration
    )
      .catch(() => undefined)
      .finally(() => {
        responseTasks.delete(wrapped);
        pumpResponseQueue();
      });
    responseTasks.add(wrapped);
  };

  const launchControlTask = (task: QueuedTask): void => {
    const wrapped = dispatchParsedLine(
      task.item,
      task.sentSessionId,
      task.sentGeneration
    )
      .catch(() => undefined)
      .finally(() => {
        controlTasks.delete(wrapped);
        pumpControlQueue();
      });
    controlTasks.add(wrapped);
  };

  const handleLine = async (rawLine: string): Promise<void> => {
    const item = parseIncomingLine(rawLine);
    if (!item) {
      return;
    }
    const method = item.parsed["method"];
    const { sentSessionId, sentGeneration } = item.isInitialize
      ? resetSession()
      : captureSession();

    // Run initialize and notifications/initialized inline so lifecycle ordering
    // is preserved and they never block behind saturated ordinary worker slots.
    if (item.isInitialize || method === "notifications/initialized") {
      await dispatchParsedLine(item, sentSessionId, sentGeneration);
      return;
    }

    const task: QueuedTask = { item, sentSessionId, sentGeneration };

    // Reserve a dedicated lane for notifications/cancelled so cancellations are
    // forwarded immediately even when all ordinary concurrency slots are busy.
    // If the target request is still waiting in the local queue, drop it here
    // instead of sending a cancel for an ID upstream has never seen.
    if (method === "notifications/cancelled") {
      const params = item.parsed["params"];
      const cancelId = isPlainObject(params) ? params["requestId"] : undefined;
      if (typeof cancelId === "string" || typeof cancelId === "number") {
        let droppedQueued = false;
        for (let i = pendingQueue.length - 1; i >= 0; i--) {
          const candidate = pendingQueue[i]!;
          if (
            candidate.item.isClientRequest &&
            candidate.item.requestId === cancelId
          ) {
            pendingQueue.splice(i, 1);
            droppedQueued = true;
          }
        }
        if (droppedQueued) {
          return;
        }
      }
      // Never block the stdin reader on control slots so bursts of cancels
      // cannot stall initialize or client responses.
      if (controlTasks.size < DEFAULT_MAX_CONTROL_CONCURRENCY) {
        launchControlTask(task);
      } else if (controlQueue.length < maxPendingQueue) {
        controlQueue.push(task);
      } else {
        stderr("[mcp-proxy] Control queue full; dropping excess cancellation");
      }
      return;
    }

    // Route client responses (replying to server-initiated requests) on a
    // dedicated lane with non-blocking backlog so they never collide with
    // ordinary queue overflow or stall cancellations/initialize.
    if (item.hasRequestId && !item.isClientRequest) {
      if (responseTasks.size < DEFAULT_MAX_CONTROL_CONCURRENCY) {
        launchResponseTask(task);
      } else if (responseQueue.length < maxPendingQueue) {
        responseQueue.push(task);
      } else {
        stderr("[mcp-proxy] Client response queue full; dropping excess response");
      }
      return;
    }

    if (activeTasks.size < maxConcurrency) {
      launchActiveTask(task);
      return;
    }

    // Never block the stdin reader when the pending queue is full, so later
    // notifications/cancelled and initialize messages are always ingested.
    if (pendingQueue.length >= maxPendingQueue) {
      stderr("[mcp-proxy] Pending queue full; rejecting excess request");
      if (item.isClientRequest) {
        emitError(
          item.requestId!,
          -32000,
          "Upstream MCP proxy pending queue is full; retry later."
        );
      }
      return;
    }
    pendingQueue.push(task);
  };

  const inputDecoder = new StringDecoder("utf8");
  let inputBuffer = "";

  try {
    for await (const chunk of input) {
      if (typeof chunk === "string") {
        inputBuffer += chunk;
      } else if (Buffer.isBuffer(chunk)) {
        inputBuffer += inputDecoder.write(chunk);
      } else {
        inputBuffer += inputDecoder.write(Buffer.from(chunk as Uint8Array));
      }

      const { lines, rest } = drainLines(inputBuffer, false);
      inputBuffer = rest;
      for (const line of lines) {
        await handleLine(line);
      }
    }

    inputBuffer += inputDecoder.end();
    const { lines } = drainLines(inputBuffer, true);
    for (const line of lines) {
      await handleLine(line);
    }
  } catch (err) {
    // Discard queued work immediately on reader failure so completion
    // callbacks cannot launch side-effecting requests during teardown.
    pendingQueue.length = 0;
    controlQueue.length = 0;
    responseQueue.length = 0;
    await Promise.allSettled([
      ...Array.from(activeTasks),
      ...Array.from(controlTasks),
      ...Array.from(responseTasks),
    ]);
    throw err;
  }

  while (
    activeTasks.size > 0 ||
    controlTasks.size > 0 ||
    responseTasks.size > 0 ||
    pendingQueue.length > 0 ||
    controlQueue.length > 0 ||
    responseQueue.length > 0
  ) {
    pumpPendingQueue();
    pumpControlQueue();
    pumpResponseQueue();
    await Promise.all([
      ...Array.from(activeTasks),
      ...Array.from(controlTasks),
      ...Array.from(responseTasks),
    ]);
  }
}
