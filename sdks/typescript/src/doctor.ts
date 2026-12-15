import { isAllowedEndpointUrl } from "./cli.js";
import { DEFAULT_BASE_URL, DosLawApiError, DosLawClient } from "./client.js";
import { DEFAULT_MCP_URL, DosLawMcpClient, DosLawMcpError } from "./mcp.js";
import { MIN_WEBHOOK_SECRET_LENGTH } from "./webhooks.js";

export { isAllowedEndpointUrl };

export const DEFAULT_DOCTOR_BASE_URL = DEFAULT_BASE_URL;
export const DEFAULT_DOCTOR_MCP_ENDPOINT = DEFAULT_MCP_URL;
export const DEFAULT_DOCTOR_PORTAL_URL = "https://beta.luat.app";
export const DEFAULT_DOCTOR_API_KEY_ENV = "DOS_API_KEY";
export const DEFAULT_DOCTOR_SECRET_ENV = "DOS_LEGAL_WEBHOOK_SECRET";
export const DEFAULT_DOCTOR_QUERY = "hóa đơn điện tử";
export const DEFAULT_DOCTOR_TIMEOUT_MS = 15_000;
export const MIN_NODE_MAJOR = 20;

export type DoctorCheckStatus = "pass" | "skip" | "warn" | "fail";

export interface DoctorCheckResult {
  name: string;
  status: DoctorCheckStatus;
  message: string;
  details?: Record<string, unknown>;
}

export interface DoctorOptions {
  baseUrl?: string;
  mcpEndpoint?: string;
  portalUrl?: string;
  checkPortal?: boolean;
  apiKeyEnv?: string;
  secretEnv?: string;
  query?: string;
  timeoutMs?: number;
  maxRetries?: number;
  nodeVersion?: string;
}

export interface DoctorIo {
  env: Record<string, string | undefined>;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  fetch?: typeof globalThis.fetch;
  nowSeconds?: () => number;
}

export interface DoctorReport {
  ok: boolean;
  nodeVersion: string;
  baseUrl: string;
  mcpEndpoint: string;
  portalUrl?: string;
  checks: DoctorCheckResult[];
  summary: {
    pass: number;
    skip: number;
    warn: number;
    fail: number;
  };
}

function createRedactor(secrets: Array<string | undefined>): (text: string) => string {
  const literals = Array.from(
    new Set(
      secrets
        .flatMap((value) => (value ? [value, value.trim()] : []))
        .filter((value) => value.length >= 6)
    )
  ).sort((a, b) => b.length - a.length);

  return (text: string): string => {
    let out = text
      .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
      .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]");
    for (const secret of literals) {
      out = out.replaceAll(secret, "[REDACTED]");
    }
    return out;
  };
}

function parseIntegerHeader(raw: string | null): number | undefined {
  const trimmed = raw?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return undefined;
  }
  return Number(trimmed);
}

function checkNodeRuntime(nodeVersion: string): DoctorCheckResult {
  const match = /^v?(\d+)/.exec(nodeVersion.trim());
  const major = match ? Number.parseInt(match[1]!, 10) : Number.NaN;
  const ok = Number.isFinite(major) && major >= MIN_NODE_MAJOR;

  return {
    name: "node_runtime",
    status: ok ? "pass" : "fail",
    message: ok
      ? `Node.js ${nodeVersion} satisfies >= ${MIN_NODE_MAJOR} requirement.`
      : `Node.js ${nodeVersion} does not satisfy >= ${MIN_NODE_MAJOR} requirement.`,
    details: {
      version: nodeVersion,
      major: Number.isFinite(major) ? major : null,
      requiredMajor: MIN_NODE_MAJOR,
    },
  };
}

function checkApiKeyEnv(
  apiKeyEnv: string,
  rawApiKey: string | undefined
): DoctorCheckResult {
  if (rawApiKey === undefined) {
    return {
      name: "api_key_env",
      status: "skip",
      message: `Environment variable ${apiKeyEnv} is not set; authenticated REST and MCP checks will be skipped.`,
      details: { envVar: apiKeyEnv, present: false },
    };
  }

  const trimmed = rawApiKey.trim();
  if (trimmed.length === 0) {
    return {
      name: "api_key_env",
      status: "fail",
      message: `Environment variable ${apiKeyEnv} is set but blank.`,
      details: { envVar: apiKeyEnv, present: true, blank: true },
    };
  }

  if (!rawApiKey.startsWith("dos_sk_")) {
    return {
      name: "api_key_env",
      status: "warn",
      message: `Environment variable ${apiKeyEnv} is set but does not start with "dos_sk_".`,
      details: { envVar: apiKeyEnv, present: true, hasDosSkPrefix: false },
    };
  }

  if (trimmed.length <= "dos_sk_".length) {
    return {
      name: "api_key_env",
      status: "fail",
      message: `Environment variable ${apiKeyEnv} only contains the "dos_sk_" prefix without a key suffix.`,
      details: { envVar: apiKeyEnv, present: true, hasDosSkPrefix: true },
    };
  }

  if (trimmed !== rawApiKey) {
    return {
      name: "api_key_env",
      status: "warn",
      message: `Environment variable ${apiKeyEnv} starts with "dos_sk_" but contains leading/trailing whitespace.`,
      details: {
        envVar: apiKeyEnv,
        present: true,
        hasDosSkPrefix: true,
        hasSurroundingWhitespace: true,
      },
    };
  }

  return {
    name: "api_key_env",
    status: "pass",
    message: `Environment variable ${apiKeyEnv} is set with expected "dos_sk_" prefix.`,
    details: { envVar: apiKeyEnv, present: true, hasDosSkPrefix: true },
  };
}

function checkWebhookSecretEnv(
  secretEnv: string,
  rawSecret: string | undefined
): DoctorCheckResult {
  if (rawSecret === undefined) {
    return {
      name: "webhook_secret_env",
      status: "skip",
      message: `Environment variable ${secretEnv} is not set; webhook signing secret check skipped.`,
      details: {
        envVar: secretEnv,
        present: false,
        minLength: MIN_WEBHOOK_SECRET_LENGTH,
      },
    };
  }

  if (rawSecret.length < MIN_WEBHOOK_SECRET_LENGTH) {
    return {
      name: "webhook_secret_env",
      status: "fail",
      message: `Environment variable ${secretEnv} is below the minimum length of ${MIN_WEBHOOK_SECRET_LENGTH} characters (got ${rawSecret.length}).`,
      details: {
        envVar: secretEnv,
        present: true,
        minLength: MIN_WEBHOOK_SECRET_LENGTH,
        length: rawSecret.length,
      },
    };
  }

  return {
    name: "webhook_secret_env",
    status: "pass",
    message: `Environment variable ${secretEnv} satisfies >= ${MIN_WEBHOOK_SECRET_LENGTH} character length requirement.`,
    details: {
      envVar: secretEnv,
      present: true,
      minLength: MIN_WEBHOOK_SECRET_LENGTH,
      length: rawSecret.length,
    },
  };
}

async function checkRestOpenApi(
  baseUrl: string,
  timeoutMs: number,
  fetchImpl: typeof globalThis.fetch,
  redact: (text: string) => string
): Promise<DoctorCheckResult> {
  const url = `${baseUrl}/openapi.json`;
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });

    const requestId = response.headers.get("x-request-id")?.trim() || undefined;
    const retryAfterSeconds = parseIntegerHeader(response.headers.get("retry-after"));

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return {
        name: "rest_openapi",
        status: "fail",
        message: `GET ${url} returned HTTP ${response.status}.`,
        details: {
          url,
          status: response.status,
          ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
          ...(requestId ? { requestId: redact(requestId) } : {}),
        },
      };
    }

    const parsed = (await response.json()) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        name: "rest_openapi",
        status: "fail",
        message: `GET ${url} did not return a JSON object.`,
        details: { url },
      };
    }

    const spec = parsed as Record<string, unknown>;
    const info =
      spec["info"] && typeof spec["info"] === "object" && !Array.isArray(spec["info"])
        ? (spec["info"] as Record<string, unknown>)
        : undefined;
    const paths =
      spec["paths"] && typeof spec["paths"] === "object" && !Array.isArray(spec["paths"])
        ? (spec["paths"] as Record<string, unknown>)
        : {};
    const openapi = typeof spec["openapi"] === "string" ? spec["openapi"] : undefined;
    const title = typeof info?.["title"] === "string" ? info["title"] : undefined;
    const version = typeof info?.["version"] === "string" ? info["version"] : undefined;
    const pathCount = Object.keys(paths).length;

    return {
      name: "rest_openapi",
      status: "pass",
      message: `GET ${url} succeeded (${title ?? "OpenAPI"} ${version ?? ""}, ${pathCount} paths).`,
      details: {
        url,
        ...(openapi ? { openapi } : {}),
        ...(title ? { title } : {}),
        ...(version ? { version } : {}),
        pathCount,
      },
    };
  } catch (err) {
    return {
      name: "rest_openapi",
      status: "fail",
      message: `GET ${url} failed: ${redact(
        err instanceof Error ? err.message : String(err)
      )}`,
      details: { url },
    };
  }
}

async function checkRestSearch(
  baseUrl: string,
  apiKeyEnv: string,
  rawApiKey: string | undefined,
  query: string,
  timeoutMs: number,
  maxRetries: number,
  fetchImpl: typeof globalThis.fetch,
  redact: (text: string) => string
): Promise<DoctorCheckResult> {
  if (!rawApiKey || rawApiKey.trim().length === 0) {
    return {
      name: "rest_search",
      status: "skip",
      message: `Skipped authenticated REST search because ${apiKeyEnv} is not set.`,
      details: { envVar: apiKeyEnv, query },
    };
  }

  try {
    const client = new DosLawClient({
      apiKey: rawApiKey,
      baseUrl,
      timeoutMs,
      maxRetries,
      fetch: fetchImpl,
    });
    const pack = await client.searchLaws({ query, limit: 1 });
    const evidenceCount = Array.isArray(pack.evidence) ? pack.evidence.length : 0;

    return {
      name: "rest_search",
      status: "pass",
      message: `POST ${baseUrl}/search succeeded (${evidenceCount} evidence item(s)).`,
      details: {
        query,
        answerMode: pack.answer_mode,
        confidence: pack.confidence,
        evidenceCount,
      },
    };
  } catch (err) {
    if (err instanceof DosLawApiError) {
      return {
        name: "rest_search",
        status: "fail",
        message: redact(err.message),
        details: {
          query,
          status: err.status,
          ...(err.code ? { code: redact(String(err.code)) } : {}),
          ...(err.errorType ? { errorType: redact(err.errorType) } : {}),
          ...(err.retryAfterSeconds !== undefined
            ? { retryAfterSeconds: err.retryAfterSeconds }
            : {}),
          ...(err.requestId ? { requestId: redact(err.requestId) } : {}),
        },
      };
    }

    return {
      name: "rest_search",
      status: "fail",
      message: `POST ${baseUrl}/search failed: ${redact(
        err instanceof Error ? err.message : String(err)
      )}`,
      details: { query },
    };
  }
}

function parseMcpHttpErrorDetails(
  message: string,
  redact: (text: string) => string
): {
  status?: number;
  code?: string | number;
  errorType?: string;
  requestId?: string;
  cleanMessage: string;
} {
  const match = /^MCP(?: notification)? HTTP (\d{3}):\s*([\s\S]*)$/.exec(message);
  if (!match) {
    return { cleanMessage: redact(message) };
  }
  const status = Number.parseInt(match[1]!, 10);
  const rawBody = match[2]!.trim();
  if (rawBody.startsWith("{")) {
    try {
      const parsed = JSON.parse(rawBody) as {
        error?: {
          code?: string | number;
          type?: string;
          message?: string;
          request_id?: string;
        };
      };
      if (parsed.error && typeof parsed.error === "object") {
        return {
          status,
          ...(parsed.error.code !== undefined
            ? {
                code:
                  typeof parsed.error.code === "string"
                    ? redact(parsed.error.code)
                    : parsed.error.code,
              }
            : {}),
          ...(typeof parsed.error.type === "string"
            ? { errorType: redact(parsed.error.type) }
            : {}),
          ...(typeof parsed.error.request_id === "string"
            ? { requestId: redact(parsed.error.request_id) }
            : {}),
          cleanMessage: redact(
            typeof parsed.error.message === "string"
              ? `MCP HTTP ${status}: ${parsed.error.message}`
              : message
          ),
        };
      }
    } catch {
      // Fall through to redacted raw HTTP error message
    }
  }
  return { status, cleanMessage: redact(message) };
}

async function checkMcpHandshake(
  mcpEndpoint: string,
  apiKeyEnv: string,
  rawApiKey: string | undefined,
  timeoutMs: number,
  maxRetries: number,
  fetchImpl: typeof globalThis.fetch,
  redact: (text: string) => string
): Promise<DoctorCheckResult> {
  if (!rawApiKey || rawApiKey.trim().length === 0) {
    return {
      name: "mcp_handshake",
      status: "skip",
      message: `Skipped MCP handshake because ${apiKeyEnv} is not set.`,
      details: { endpoint: mcpEndpoint, envVar: apiKeyEnv },
    };
  }

  try {
    const client = new DosLawMcpClient({
      apiKey: rawApiKey,
      endpoint: mcpEndpoint,
      timeoutMs,
      maxRetries,
      fetch: fetchImpl,
    });
    const init = await client.initialize();
    await client.ping();
    const listed = await client.listTools();
    const tools = Array.isArray(listed.tools) ? listed.tools : [];
    const toolNames = tools.map((tool) => String(tool["name"] ?? "")).filter(Boolean);

    return {
      name: "mcp_handshake",
      status: "pass",
      message: `MCP handshake, ping, and tools/list succeeded (${toolNames.length} tools).`,
      details: {
        endpoint: mcpEndpoint,
        ...(init["protocolVersion"] !== undefined
          ? { protocolVersion: init["protocolVersion"] }
          : {}),
        ...(init["serverInfo"] !== undefined
          ? { serverInfo: init["serverInfo"] }
          : {}),
        toolCount: toolNames.length,
        tools: toolNames,
      },
    };
  } catch (err) {
    if (err instanceof DosLawMcpError) {
      return {
        name: "mcp_handshake",
        status: "fail",
        message: redact(err.message),
        details: {
          endpoint: mcpEndpoint,
          code: typeof err.code === "string" ? redact(err.code) : err.code,
        },
      };
    }

    const rawMessage = err instanceof Error ? err.message : String(err);
    const parsed = parseMcpHttpErrorDetails(rawMessage, redact);
    return {
      name: "mcp_handshake",
      status: "fail",
      message: parsed.cleanMessage,
      details: {
        endpoint: mcpEndpoint,
        ...(parsed.status !== undefined ? { status: parsed.status } : {}),
        ...(parsed.code !== undefined ? { code: parsed.code } : {}),
        ...(parsed.errorType ? { errorType: parsed.errorType } : {}),
        ...(parsed.requestId ? { requestId: parsed.requestId } : {}),
      },
    };
  }
}

async function checkPortalReachability(
  portalUrl: string | undefined,
  timeoutMs: number,
  fetchImpl: typeof globalThis.fetch,
  redact: (text: string) => string
): Promise<DoctorCheckResult> {
  if (!portalUrl) {
    return {
      name: "portal_reachability",
      status: "skip",
      message:
        "Portal reachability check skipped (pass --portal-url <url> or --check-portal to enable).",
    };
  }

  try {
    const response = await fetchImpl(portalUrl, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    await response.body?.cancel().catch(() => {});
    const ok = response.status >= 200 && response.status < 400;

    return {
      name: "portal_reachability",
      status: ok ? "pass" : "fail",
      message: ok
        ? `GET ${portalUrl} responded with HTTP ${response.status}.`
        : `GET ${portalUrl} returned HTTP ${response.status}.`,
      details: {
        url: portalUrl,
        status: response.status,
      },
    };
  } catch (err) {
    return {
      name: "portal_reachability",
      status: "fail",
      message: `GET ${portalUrl} failed: ${redact(
        err instanceof Error ? err.message : String(err)
      )}`,
      details: { url: portalUrl },
    };
  }
}

export async function runDoctor(
  options: DoctorOptions,
  io: DoctorIo
): Promise<number> {
  const rawBaseUrl = options.baseUrl ?? DEFAULT_DOCTOR_BASE_URL;
  if (!isAllowedEndpointUrl(rawBaseUrl)) {
    io.stderr(
      "Error: --base-url must use https:// or local loopback http://127.0.0.1 / http://localhost."
    );
    return 1;
  }

  const mcpEndpoint = options.mcpEndpoint ?? DEFAULT_DOCTOR_MCP_ENDPOINT;
  if (!isAllowedEndpointUrl(mcpEndpoint)) {
    io.stderr(
      "Error: --mcp-endpoint must use https:// or local loopback http://127.0.0.1 / http://localhost."
    );
    return 1;
  }

  const portalUrl =
    options.portalUrl !== undefined
      ? options.portalUrl
      : options.checkPortal
        ? DEFAULT_DOCTOR_PORTAL_URL
        : undefined;
  if (portalUrl !== undefined && !isAllowedEndpointUrl(portalUrl)) {
    io.stderr(
      "Error: --portal-url must use https:// or local loopback http://127.0.0.1 / http://localhost."
    );
    return 1;
  }

  const apiKeyEnv = options.apiKeyEnv ?? DEFAULT_DOCTOR_API_KEY_ENV;
  if (apiKeyEnv.trim().length === 0) {
    io.stderr("Error: --api-key-env must be a non-empty environment variable name.");
    return 1;
  }

  const secretEnv = options.secretEnv ?? DEFAULT_DOCTOR_SECRET_ENV;
  if (secretEnv.trim().length === 0) {
    io.stderr("Error: --secret-env must be a non-empty environment variable name.");
    return 1;
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_DOCTOR_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    io.stderr("Error: timeoutMs must be a positive finite number.");
    return 1;
  }

  const baseUrl = rawBaseUrl.replace(/\/+$/, "");
  const query = options.query ?? DEFAULT_DOCTOR_QUERY;
  const maxRetries = options.maxRetries ?? 0;
  const nodeVersion = options.nodeVersion ?? process.version;
  const fetchImpl = io.fetch ?? globalThis.fetch;

  const rawApiKey = io.env[apiKeyEnv];
  const rawSecret = io.env[secretEnv];
  const redact = createRedactor([rawApiKey, rawSecret]);

  const checks: DoctorCheckResult[] = [
    checkNodeRuntime(nodeVersion),
    checkApiKeyEnv(apiKeyEnv, rawApiKey),
    checkWebhookSecretEnv(secretEnv, rawSecret),
    await checkRestOpenApi(baseUrl, timeoutMs, fetchImpl, redact),
    await checkRestSearch(
      baseUrl,
      apiKeyEnv,
      rawApiKey,
      query,
      timeoutMs,
      maxRetries,
      fetchImpl,
      redact
    ),
    await checkMcpHandshake(
      mcpEndpoint,
      apiKeyEnv,
      rawApiKey,
      timeoutMs,
      maxRetries,
      fetchImpl,
      redact
    ),
    await checkPortalReachability(portalUrl, timeoutMs, fetchImpl, redact),
  ];

  const report: DoctorReport = {
    ok: !checks.some((check) => check.status === "fail"),
    nodeVersion,
    baseUrl,
    mcpEndpoint,
    ...(portalUrl !== undefined ? { portalUrl } : {}),
    checks,
    summary: {
      pass: checks.filter((check) => check.status === "pass").length,
      skip: checks.filter((check) => check.status === "skip").length,
      warn: checks.filter((check) => check.status === "warn").length,
      fail: checks.filter((check) => check.status === "fail").length,
    },
  };

  io.stdout(JSON.stringify(report, null, 2));
  return report.ok ? 0 : 1;
}
