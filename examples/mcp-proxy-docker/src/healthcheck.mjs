#!/usr/bin/env node
/**
 * Zero-dependency loopback healthcheck probe for the Enterprise MCP Gateway.
 *
 * Strictly probes `http://127.0.0.1:<MCP_GATEWAY_PORT>/readyz` (never allows
 * arbitrary remote hosts), disables redirects (`redirect: "manual"`), enforces
 * a bounded response cap, and redacts any secrets before printing diagnostics.
 *
 * Exit code: 0 when healthy/ready, 1 otherwise.
 *
 * @license Apache-2.0
 */

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_LISTEN_PORT, redactSecrets, USER_AGENT } from "./gateway.mjs";

const ALLOWED_PROBE_PATHS = Object.freeze(new Set(["/readyz", "/healthz"]));
const DEFAULT_HEALTHCHECK_TIMEOUT_MS = 3_000;
const MAX_HEALTHCHECK_BODY_BYTES = 16 * 1024; // 16 KiB

function parsePort(rawPort) {
  if (rawPort === undefined || rawPort === null || rawPort === "") {
    return DEFAULT_LISTEN_PORT;
  }
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid MCP_GATEWAY_PORT: ${JSON.stringify(rawPort)}`);
  }
  return port;
}

function parseProbePath(rawPath) {
  const path = rawPath ? String(rawPath).trim() : "/readyz";
  if (!ALLOWED_PROBE_PATHS.has(path)) {
    throw new Error(`Unsupported healthcheck path "${path}" (expected /readyz or /healthz)`);
  }
  return path;
}

async function readBoundedText(response, maxBytes) {
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(`Healthcheck response exceeded ${maxBytes} bytes`);
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`Healthcheck response exceeded ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(
    chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))
  ).toString("utf8");
}

/**
 * Probes the local Enterprise MCP Gateway over loopback (`127.0.0.1`).
 * @param {object} [options]
 * @param {number | string} [options.port]
 * @param {string} [options.path] `/readyz` (default) or `/healthz`
 * @param {number} [options.timeoutMs]
 * @param {typeof globalThis.fetch} [options.fetchImpl]
 * @param {Record<string, string | undefined>} [options.env]
 * @returns {Promise<{ ok: boolean, status: number, body?: Record<string, unknown>, error?: string }>}
 */
export async function runHealthcheck(options = {}) {
  const env = options.env ?? process.env;
  const secretsToRedact = [env.DOS_API_KEY, env.MCP_GATEWAY_AUTH_TOKEN].filter(Boolean);

  let port;
  let probePath;
  try {
    port = parsePort(options.port ?? env.MCP_GATEWAY_PORT);
    probePath = parseProbePath(options.path ?? env.MCP_HEALTHCHECK_PATH);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: redactSecrets(err?.message || String(err), secretsToRedact),
    };
  }

  const timeoutMs =
    typeof options.timeoutMs === "number" &&
    Number.isFinite(options.timeoutMs) &&
    options.timeoutMs >= 100
      ? options.timeoutMs
      : DEFAULT_HEALTHCHECK_TIMEOUT_MS;

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const targetUrl = `http://127.0.0.1:${port}${probePath}`;

  try {
    const res = await fetchImpl(targetUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel?.().catch(() => {});
      return {
        ok: false,
        status: res.status,
        error: `Healthcheck blocked unexpected redirect (${res.status})`,
      };
    }

    const rawText = await readBoundedText(res, MAX_HEALTHCHECK_BODY_BYTES);
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return {
        ok: false,
        status: res.status,
        error: "Healthcheck returned non-JSON body",
      };
    }

    const expectedStatus = probePath === "/readyz" ? "ready" : "ok";
    const ok = res.status === 200 && parsed?.status === expectedStatus;
    return {
      ok,
      status: res.status,
      body: parsed,
      ...(ok ? {} : { error: `Unexpected healthcheck status (${res.status}): ${String(parsed?.status)}` }),
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: redactSecrets(err?.message || String(err), secretsToRedact),
    };
  }
}

async function main() {
  const result = await runHealthcheck();
  if (!result.ok) {
    process.stderr.write(
      `${JSON.stringify({
        status: "unhealthy",
        http_status: result.status,
        error: result.error || "Healthcheck failed",
      })}\n`
    );
    process.exit(1);
  }
  process.exit(0);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main();
}
