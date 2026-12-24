/**
 * Zero-dependency isomorphic Zalo Mini App Compliance Client.
 *
 * Works in both Zalo Mini App WebView / standard browser ESM AND Node.js >= 20.
 *
 * CRITICAL SECURITY INVARIANT:
 * - Client bundles MUST NEVER accept, store, or transmit a `dos_sk_...` DOS API key
 *   or `ZALO_APP_SECRET`. All paid/keyed DOS Legal Core calls route through your
 *   Node.js BFF server (`src/bff-server.mjs`).
 * - Pre-HTTP `dos_sk_` rejection guard runs synchronously BEFORE any `fetch()` call:
 *   rejects raw or percent-encoded `dos_sk_` in constructor options, `baseUrl`,
 *   `defaultHeaders` (plain object, `Headers`, or entries array), request payloads
 *   (including serialized `toJSON()` output), and values returned by `getSessionToken()`.
 *
 * @license Apache-2.0
 */

const DOS_KEY_DETECT_RE = /dos_sk_/i;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const FORBIDDEN_OPTION_KEYS = new Set([
  "apikey",
  "api_key",
  "dosapikey",
  "dos_api_key",
  "xapikey",
  "x_api_key",
  "x-api-key",
  "secret",
  "appsecret",
  "app_secret",
  "zaloappsecret",
  "zalo_app_secret",
]);

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export class MiniAppSecurityError extends Error {
  constructor(message, code = "MINIAPP_CLIENT_KEY_FORBIDDEN") {
    super(message);
    this.name = "MiniAppSecurityError";
    this.code = code;
  }
}

export class MiniAppApiError extends Error {
  constructor(message, { status = 0, code = "BFF_REQUEST_FAILED", payload = null } = {}) {
    super(message);
    this.name = "MiniAppApiError";
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

function matchesDosKeyRawOrDecoded(raw) {
  if (typeof raw !== "string" || !raw) return false;
  if (DOS_KEY_DETECT_RE.test(raw)) return true;
  let current = raw;
  for (let i = 0; i < 3; i += 1) {
    if (!current.includes("%")) break;
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      if (DOS_KEY_DETECT_RE.test(decoded)) return true;
      current = decoded;
    } catch {
      break;
    }
  }
  return false;
}

/**
 * Redacts `dos_sk_...`, `Bearer ...`, `Basic ...`, and explicit session tokens in strings.
 */
export function redactClientSecrets(text, extraSecrets = []) {
  let out = String(text ?? "");
  const literals = Array.from(
    new Set(
      (Array.isArray(extraSecrets) ? extraSecrets : [])
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter((s) => s.length >= 6)
    )
  ).sort((a, b) => b.length - a.length);

  for (const secret of literals) {
    out = out.replaceAll(secret, "[REDACTED]");
  }

  return out
    .replace(/Basic\s+[A-Za-z0-9+/=._-]+/gi, "Basic [REDACTED]")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/dos_sk_[A-Za-z0-9_.-]*/gi, "dos_sk_[REDACTED]")
    .replace(
      /"(dos_api_key|dosApiKey|zalo_app_secret|zaloAppSecret|api_key|apiKey|access_token|session_token|token|secret|authorization)"\s*:\s*"(?:[^"\\]|\\.)*"/gi,
      '"$1":"[REDACTED]"'
    );
}

/**
 * Scans strings, URLs, Headers/Map/Set/URLSearchParams, arrays, and nested objects for
 * forbidden raw or percent-encoded `dos_sk_` keys before any HTTP call.
 */
export function assertNoClientDosApiKey(
  value,
  context = "client configuration",
  seen = new WeakSet()
) {
  if (typeof value === "string") {
    if (matchesDosKeyRawOrDecoded(value)) {
      throw new MiniAppSecurityError(
        `Refused forbidden dos_sk_ API key in ${context}. Never embed DOS_API_KEY in Zalo Mini App client code; route all keyed requests through the Node.js BFF server.`
      );
    }
    return;
  }
  if (!value || typeof value !== "object") {
    return;
  }
  if (value instanceof URL) {
    assertNoClientDosApiKey(value.href, context, seen);
    return;
  }
  if (seen.has(value)) {
    return;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      assertNoClientDosApiKey(item, context, seen);
    }
    return;
  }
  if (typeof Headers !== "undefined" && value instanceof Headers) {
    for (const [k, v] of value.entries()) {
      if (k.toLowerCase() === "x-api-key" || matchesDosKeyRawOrDecoded(k) || matchesDosKeyRawOrDecoded(v)) {
        throw new MiniAppSecurityError(
          `Refused forbidden header "${k}" in ${context}. Never attach DOS API keys from client bundles.`
        );
      }
    }
    return;
  }
  if (value instanceof URLSearchParams) {
    for (const [k, v] of value.entries()) {
      assertNoClientDosApiKey(k, `${context}.param`, seen);
      assertNoClientDosApiKey(v, `${context}.${k}`, seen);
    }
    return;
  }
  if (value instanceof Map) {
    for (const [k, v] of value.entries()) {
      assertNoClientDosApiKey(k, `${context}.key`, seen);
      assertNoClientDosApiKey(v, `${context}.value`, seen);
    }
    return;
  }
  if (value instanceof Set) {
    for (const item of value.values()) {
      assertNoClientDosApiKey(item, context, seen);
    }
    return;
  }
  for (const [key, val] of Object.entries(value)) {
    const normalizedKey = key.toLowerCase();
    if (
      FORBIDDEN_OPTION_KEYS.has(normalizedKey) &&
      val !== undefined &&
      val !== null &&
      val !== ""
    ) {
      throw new MiniAppSecurityError(
        `Refused forbidden secret option "${key}" in ${context}. Keep DOS_API_KEY and ZALO_APP_SECRET strictly on the BFF server.`
      );
    }
    if (matchesDosKeyRawOrDecoded(key)) {
      throw new MiniAppSecurityError(`Refused forbidden dos_sk_ key name in ${context}.`);
    }
    assertNoClientDosApiKey(val, `${context}.${key}`, seen);
  }
}

function normalizeClientHeaders(rawHeaders) {
  const out = {};
  if (!rawHeaders) return out;

  let entries;
  if (typeof Headers !== "undefined" && rawHeaders instanceof Headers) {
    entries = Array.from(rawHeaders.entries());
  } else if (Array.isArray(rawHeaders)) {
    entries = rawHeaders;
  } else if (typeof rawHeaders === "object") {
    entries = Object.entries(rawHeaders);
  } else {
    throw new MiniAppSecurityError("defaultHeaders must be an object, Headers, or entries array.", "INVALID_OPTIONS");
  }

  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const [rawName, rawVal] = entry;
    if (typeof rawName !== "string" || typeof rawVal !== "string") continue;
    const lower = rawName.toLowerCase();
    if (
      lower === "x-api-key" ||
      matchesDosKeyRawOrDecoded(rawName) ||
      matchesDosKeyRawOrDecoded(rawVal)
    ) {
      throw new MiniAppSecurityError(
        `Refused forbidden header "${rawName}" in Zalo Mini App client. Never attach DOS API keys from client bundles.`
      );
    }
    if (CONTROL_CHAR_RE.test(rawName) || CONTROL_CHAR_RE.test(rawVal)) {
      throw new MiniAppSecurityError(`Header "${rawName}" contains control characters.`);
    }
    out[rawName] = rawVal;
  }
  return out;
}

/**
 * Validates the BFF base URL for the Zalo Mini App client.
 * - `""` (empty string) targets same-origin relative `/api/...` routes in the WebView.
 * - Remote URLs MUST use `https://` without credentials, query strings, fragments, or `dos_sk_`.
 * - Plain `http://` is permitted ONLY for exact loopback hosts (`127.0.0.1`, `localhost`, `[::1]`)
 *   when `allowLoopback: true`.
 */
export function validateBffBaseUrl(rawUrl = "", { allowLoopback = true } = {}) {
  if (rawUrl === undefined || rawUrl === null || rawUrl === "") {
    return "";
  }
  if (typeof rawUrl !== "string" || CONTROL_CHAR_RE.test(rawUrl)) {
    throw new MiniAppSecurityError("baseUrl must be a valid URL string.", "INVALID_BFF_BASE_URL");
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return "";
  }
  if (/\s/.test(trimmed)) {
    throw new MiniAppSecurityError("baseUrl must not contain whitespace.", "INVALID_BFF_BASE_URL");
  }
  assertNoClientDosApiKey(trimmed, "baseUrl");

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new MiniAppSecurityError("baseUrl is not a valid URL.", "INVALID_BFF_BASE_URL");
  }

  if (parsed.username || parsed.password) {
    throw new MiniAppSecurityError(
      "baseUrl must not contain embedded credentials.",
      "INVALID_BFF_BASE_URL"
    );
  }
  if (parsed.search || parsed.hash) {
    throw new MiniAppSecurityError(
      "baseUrl must not contain query parameters or fragments.",
      "INVALID_BFF_BASE_URL"
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "api.dos.ai" || host.endsWith(".dos.ai")) {
    throw new MiniAppSecurityError(
      "Zalo Mini App client must call your BFF server, not api.dos.ai directly.",
      "DIRECT_DOS_API_FORBIDDEN"
    );
  }

  if (parsed.protocol === "https:") {
    return parsed.toString().replace(/\/+$/, "");
  }
  if (parsed.protocol === "http:" && allowLoopback && LOOPBACK_HOSTS.has(host)) {
    return parsed.toString().replace(/\/+$/, "");
  }

  throw new MiniAppSecurityError(
    `Refused BFF baseUrl "${parsed.origin}": use https:// (or exact loopback http:// for local development).`,
    "INVALID_BFF_BASE_URL"
  );
}

async function readBoundedResponseText(response, maxBytes) {
  const decoder = new TextDecoder("utf-8");
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    const encoded = new TextEncoder().encode(text);
    if (encoded.byteLength > maxBytes) {
      throw new MiniAppApiError(`Response exceeded ${maxBytes} byte cap`, {
        code: "RESPONSE_TOO_LARGE",
      });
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
        throw new MiniAppApiError(`Response exceeded ${maxBytes} byte cap`, {
          code: "RESPONSE_TOO_LARGE",
        });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return decoder.decode(merged);
}

export class ZaloComplianceClient {
  #baseUrl;
  #defaultHeaders;
  #getSessionToken;
  #timeoutMs;
  #maxResponseBytes;
  #fetchImpl;

  constructor(options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new MiniAppSecurityError("Client options must be an object.", "INVALID_OPTIONS");
    }

    // Pre-HTTP dos_sk_ and forbidden secret option guard
    assertNoClientDosApiKey(options, "ZaloComplianceClient options");

    const {
      baseUrl = "",
      defaultHeaders = {},
      getSessionToken = null,
      allowLoopback = true,
      timeoutMs = DEFAULT_TIMEOUT_MS,
      maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
      fetchImpl = globalThis.fetch?.bind(globalThis),
    } = options;

    this.#baseUrl = validateBffBaseUrl(baseUrl, { allowLoopback });
    this.#defaultHeaders = Object.freeze(normalizeClientHeaders(defaultHeaders));

    if (getSessionToken !== null && typeof getSessionToken !== "function") {
      throw new MiniAppSecurityError("getSessionToken must be a function.", "INVALID_OPTIONS");
    }
    this.#getSessionToken = getSessionToken;
    this.#timeoutMs = timeoutMs;
    this.#maxResponseBytes = maxResponseBytes;
    this.#fetchImpl = fetchImpl;
  }

  get baseUrl() {
    return this.#baseUrl;
  }

  async #request(method, pathWithQuery, body = undefined) {
    // Pre-HTTP scan of path and payload object
    assertNoClientDosApiKey(pathWithQuery, "request path");
    if (body !== undefined) {
      assertNoClientDosApiKey(body, "request body");
    }

    const activeSecrets = [];
    const headers = {
      Accept: "application/json",
      ...this.#defaultHeaders,
    };

    if (this.#getSessionToken) {
      const rawToken = await this.#getSessionToken();
      if (rawToken !== undefined && rawToken !== null && rawToken !== "") {
        if (typeof rawToken !== "string" || CONTROL_CHAR_RE.test(rawToken)) {
          throw new MiniAppSecurityError(
            "getSessionToken() returned an invalid session token.",
            "INVALID_SESSION_TOKEN"
          );
        }
        const trimmed = rawToken.trim();
        const stripped = trimmed.replace(/^Bearer\s+/i, "").trim();
        if (
          matchesDosKeyRawOrDecoded(trimmed) ||
          matchesDosKeyRawOrDecoded(stripped) ||
          stripped.toLowerCase().startsWith("dos_sk_")
        ) {
          throw new MiniAppSecurityError(
            "getSessionToken() returned a dos_sk_ DOS API key. Zalo Mini App clients must only use short-lived BFF session tokens, never DOS_API_KEY."
          );
        }
        if (stripped) {
          activeSecrets.push(stripped);
          headers.Authorization = `Bearer ${stripped}`;
        }
      }
    }

    const url = `${this.#baseUrl}${pathWithQuery}`;
    let serializedBody = undefined;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json; charset=utf-8";
      serializedBody = JSON.stringify(body);
    }

    // Final pre-HTTP boundary check on serialized URL, headers, and JSON body (prevents toJSON() bypass)
    assertNoClientDosApiKey(url, "final request URL");
    for (const [k, v] of Object.entries(headers)) {
      if (
        k.toLowerCase() === "x-api-key" ||
        matchesDosKeyRawOrDecoded(k) ||
        matchesDosKeyRawOrDecoded(String(v))
      ) {
        throw new MiniAppSecurityError(
          `Blocked outgoing request header "${k}" containing forbidden API key.`
        );
      }
    }
    if (serializedBody !== undefined && matchesDosKeyRawOrDecoded(serializedBody)) {
      throw new MiniAppSecurityError(
        "Blocked outgoing serialized request body containing forbidden dos_sk_ API key."
      );
    }

    if (typeof this.#fetchImpl !== "function") {
      throw new MiniAppApiError("fetch API is unavailable in this runtime.", {
        code: "FETCH_UNAVAILABLE",
      });
    }

    const init = {
      method,
      headers,
      redirect: "manual",
    };

    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      init.signal = AbortSignal.timeout(this.#timeoutMs);
    }

    if (serializedBody !== undefined) {
      init.body = serializedBody;
    }

    let response;
    try {
      response = await this.#fetchImpl(url, init);
    } catch (err) {
      throw new MiniAppApiError(
        redactClientSecrets(`BFF request failed: ${err?.message || String(err)}`, activeSecrets),
        { code: "NETWORK_ERROR" }
      );
    }

    if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel?.().catch(() => {});
      throw new MiniAppApiError(
        `Unexpected redirect (${response.status}) blocked by Mini App client.`,
        { status: response.status, code: "REDIRECT_BLOCKED" }
      );
    }

    const rawText = await readBoundedResponseText(response, this.#maxResponseBytes);
    let parsed = null;
    if (rawText.trim()) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new MiniAppApiError(
          redactClientSecrets(`Invalid JSON response (HTTP ${response.status}).`, activeSecrets),
          { status: response.status, code: "INVALID_JSON" }
        );
      }
    }

    if (!response.ok) {
      const errMsg =
        parsed?.message ||
        parsed?.error?.message ||
        `BFF returned HTTP ${response.status}`;
      throw new MiniAppApiError(redactClientSecrets(errMsg, activeSecrets), {
        status: response.status,
        code: parsed?.code || parsed?.error?.code || "BFF_HTTP_ERROR",
        payload: parsed,
      });
    }

    return parsed ?? {};
  }

  /**
   * Checks BFF health & mode (`GET /api/healthz`).
   */
  health() {
    return this.#request("GET", "/api/healthz");
  }

  /**
   * Fetches Vietnam HS nomenclature & 21-regime FTA tariff schedule (`GET /api/seller/hs-codes/:code`).
   */
  getHsCode(code, { regime = "", asOf = "" } = {}) {
    const cleanCode = String(code ?? "").trim();
    if (!cleanCode) {
      throw new MiniAppSecurityError("HS code is required.", "INVALID_HS_CODE");
    }
    const qs = new URLSearchParams();
    if (regime) qs.set("regime", String(regime).trim());
    if (asOf) qs.set("as_of", String(asOf).trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.#request("GET", `/api/seller/hs-codes/${encodeURIComponent(cleanCode)}${suffix}`);
  }

  /**
   * Calculates deterministic import duty & landed cost (`POST /api/seller/hs-calculate`).
   */
  calculateHsTariff(payload) {
    return this.#request("POST", "/api/seller/hs-calculate", payload);
  }

  /**
   * Checks DVCQG Administrative Procedure (TTHC) checklist & legal-basis drift (`GET /api/seller/procedures/:code`).
   */
  getProcedure(codeOrSlug, { asOfDate = "" } = {}) {
    const cleanCode = String(codeOrSlug ?? "").trim();
    if (!cleanCode) {
      throw new MiniAppSecurityError("Procedure code is required.", "INVALID_PROCEDURE_CODE");
    }
    const qs = new URLSearchParams();
    if (asOfDate) qs.set("as_of_date", String(asOfDate).trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.#request("GET", `/api/seller/procedures/${encodeURIComponent(cleanCode)}${suffix}`);
  }

  /**
   * Checks supplier MST taxpayer status & public adverse bulletins (`POST /api/seller/risk-lookup`).
   * Strictly POST JSON body so tax_code never appears in URL query logs.
   */
  lookupSupplierRisk(payload) {
    return this.#request("POST", "/api/seller/risk-lookup", payload);
  }

  /**
   * Evaluates supplier e-invoice risk & Law 48/2024/QH15 5,000,000 VND cashless gate (`POST /api/seller/invoice-check`).
   * Strictly POST JSON body so tax_code never appears in URL query logs.
   */
  checkInvoiceRisk(payload) {
    return this.#request("POST", "/api/seller/invoice-check", payload);
  }
}
