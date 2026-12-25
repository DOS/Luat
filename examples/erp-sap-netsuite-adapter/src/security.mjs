/**
 * Security controls, strict URL allowlists, SSRF/redirect guards, secret redaction,
 * timing-safe HMAC-SHA256 webhook verification, and pre-HTTP input validators for
 * `examples/erp-sap-netsuite-adapter`.
 *
 * Zero external runtime dependencies — Node.js 22+ built-ins only.
 *
 * @license Apache-2.0
 */

import crypto from "node:crypto";
import net from "node:net";

export const DEFAULT_API_BASE_URL = "https://api.dos.ai/v1/law";
export const ALLOWED_DOS_HOSTS = Object.freeze(new Set(["api.dos.ai", "beta-api.dos.ai"]));
export const CANONICAL_DVCQG_ORIGIN = "https://dichvucong.gov.vn/";
export const CANONICAL_CASE_LAW_ORIGIN = "https://anle.toaan.gov.vn/";
export const USER_AGENT = "dos-law-erp-sap-netsuite-adapter/0.47.0";

export const DEFAULT_REPLAY_TOLERANCE_SECONDS = 300;
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_HTTP_BODY_BYTES = 64 * 1024; // 64 KiB
export const MAX_URL_LENGTH = 2048;
export const MIN_SECRET_LENGTH = 16;

export const CATALOG_QUERY_MAX_LENGTH = 160;
export const CATALOG_DEGRADED_WARNING =
  "Cảnh báo chế độ suy giảm (Degraded mode): Danh mục pháp luật đang trả về kết quả tạm thời/một phần (partial/fallback results). Phản hồi này không được lưu cache (Cache-Control: no-store); vui lòng thử lại sau hoặc đối chiếu trực tiếp trên nguồn chính thức.";

export const HS_TARIFF_REGIMES = Object.freeze([
  "MFN",
  "NORMAL",
  "EXPORT",
  "VAT",
  "SCT",
  "ATIGA",
  "ACFTA",
  "AJCEP",
  "VJEPA",
  "AKFTA",
  "AANZFTA",
  "AIFTA",
  "VKFTA",
  "VCFTA",
  "VN_EAEU",
  "CPTPP",
  "EVFTA",
  "UKVFTA",
  "RCEP",
  "AHKFTA",
  "VIFTA",
]);

export const HS_FTA_REGIMES = Object.freeze([
  "ATIGA",
  "ACFTA",
  "AJCEP",
  "VJEPA",
  "AKFTA",
  "AANZFTA",
  "AIFTA",
  "VKFTA",
  "VCFTA",
  "VN_EAEU",
  "CPTPP",
  "EVFTA",
  "UKVFTA",
  "RCEP",
  "AHKFTA",
  "VIFTA",
]);

export const HS_CODE_LEVELS = Object.freeze([2, 4, 6, 8]);
export const HS_TARIFF_CURRENCIES = Object.freeze(["VND", "USD"]);
export const HS_QUERY_MAX_LENGTH = 200;
export const HS_MAX_CIF_VALUE = 1e15;
export const HS_MAX_EXCHANGE_RATE_VND = 1e9;

export const PROCEDURE_LEVELS = Object.freeze(["ministry", "province", "ward"]);
export const PROCEDURE_DRIFT_SEVERITIES = Object.freeze([
  "expired",
  "partially_repealed",
  "amended",
  "not_yet_effective",
]);
export const PROCEDURE_DRIFT_SEVERITY_LABELS = Object.freeze({
  expired: "HẾT HIỆU LỰC (expired)",
  partially_repealed: "BÃI BỎ MỘT PHẦN (partially_repealed)",
  amended: "ĐÃ SỬA ĐỔI / BỔ SUNG (amended)",
  not_yet_effective: "CHƯA CÓ HIỆU LỰC (not_yet_effective)",
});
export const PROCEDURE_QUERY_MAX_LENGTH = 200;
export const PROCEDURE_AGENCY_CODE_MAX_LENGTH = 64;
export const PROCEDURE_CATEGORY_MAX_LENGTH = 200;
export const PROCEDURE_CODE_OR_SLUG_MAX_LENGTH = 200;

export const BILINGUAL_DISCLAIMER_EN =
  "Not legal advice, not tax advice, and not professional advice. Verify vendor tax status, HS/FTA Rules of Origin (C/O), customs valuation, and Administrative Procedures (TTHC) directly on https://dichvucong.gov.vn/, with Vietnam Customs / GDT, or with a licensed professional before posting or filing.";
export const BILINGUAL_DISCLAIMER_VI =
  "Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu tình trạng mã số thuế nhà cung cấp, phân loại mã HS, quy tắc xuất xứ FTA (C/O), trị giá hải quan và Thủ tục hành chính (TTHC) trực tiếp trên https://dichvucong.gov.vn/, với Cơ quan Hải quan / Thuế Việt Nam hoặc chuyên gia có giấy phép trước khi hạch toán hoặc nộp hồ sơ.";
export const BILINGUAL_DISCLAIMER = Object.freeze({
  en: BILINGUAL_DISCLAIMER_EN,
  vi: BILINGUAL_DISCLAIMER_VI,
});

export const HS_NON_ADVICE_DISCLAIMER = Object.freeze({
  en:
    "Not legal advice, not tax advice, and not professional advice. Verify HS classification, FTA Rules of Origin (C/O), and customs valuation with Vietnam Customs or a licensed customs broker before filing.",
  vi:
    "Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu phân loại mã HS, quy tắc xuất xứ FTA (C/O) và trị giá hải quan với cơ quan Hải quan Việt Nam hoặc đại lý hải quan có giấy phép trước khi khai báo.",
});

export const PROCEDURE_NON_ADVICE_DISCLAIMER = Object.freeze({
  en:
    "Not legal advice and not professional advice. Administrative procedure (TTHC) requirements, statutory fees, and legal-basis drift alerts are informational only; verify current filings directly on https://dichvucong.gov.vn/ or with the competent authority.",
  vi:
    "Không phải tư vấn pháp lý hay tư vấn chuyên môn. Thông tin thủ tục hành chính (TTHC), phí/lệ phí và cảnh báo lệch căn cứ pháp lý chỉ mang tính tham khảo; vui lòng đối chiếu trực tiếp trên Cổng Dịch vụ công Quốc gia (https://dichvucong.gov.vn/) hoặc cơ quan có thẩm quyền trước khi nộp hồ sơ.",
});

const HS_TARIFF_REGIME_SET = new Set(HS_TARIFF_REGIMES);
const HS_CODE_LEVEL_SET = new Set(HS_CODE_LEVELS);
const PROCEDURE_LEVEL_SET = new Set(PROCEDURE_LEVELS);
const VALID_CASE_LAW_STATUSES = new Set(["active", "superseded", "revoked"]);

const ASCII_CONTROL_RE = /[\x00-\x1f\x7f]/;
const CONTROL_OR_SPACE_RE = /[\x00-\x1f\x7f\s]/;
const TAX_CODE_PATTERN = /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;
const V1_SIG_PATTERN = /^v1=[0-9a-f]{64}$/;
const HEX_64_PATTERN = /^[0-9a-f]{64}$/i;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/i;
const VN_DATE_PATTERN = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const HS_CODE_RAW_ALLOWED_RE = /^[0-9. ]+$/;
const HS_CODE_NORMALIZED_RE = /^(?:\d{2}|\d{4}|\d{6}|\d{8})$/;
const HS_CHAPTER_RE = /^\d{2}$/;
const PROCEDURE_CODE_OR_SLUG_RE = /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";

const PLACEHOLDER_SECRET_MARKERS = [
  "changeme",
  "change-me",
  "change_me",
  "replace-me",
  "replace_me",
  "replaceme",
  "replace_with",
  "replace-with",
  "placeholder",
  "your-secret",
  "your_secret",
  "example",
  "dummy",
  "sample-secret",
  "sample_secret",
  "default-secret",
  "default_secret",
  "test-secret",
  "test_secret",
  "secret123",
  "password",
];

const SENSITIVE_KEY_PATTERN =
  /^(?:(?:[a-z0-9_-]*[-_])?(?:api[-_]?key|secret|token|password)|[a-z0-9]*(?:ApiKey|Secret|Token|Password)|authorization|x-api-key|cookie|set-cookie|b1session|x-dos-legal-signature|x-sap-signature|x-netsuite-signature|x-erp-signature)$/i;

/**
 * Convert raw body input (`Buffer`, `Uint8Array`/TypedArray view, or string) into a `Buffer`.
 */
export function toRawBodyBuffer(rawBody) {
  if (Buffer.isBuffer(rawBody)) {
    return rawBody;
  }
  if (ArrayBuffer.isView(rawBody)) {
    return Buffer.from(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
  }
  return Buffer.from(String(rawBody ?? ""), "utf8");
}

// ---------------------------------------------------------------------------
// Secret validation & redaction
// ---------------------------------------------------------------------------

/**
 * Validate that a webhook signing secret is non-empty, at least 16 chars,
 * and not a placeholder or trivial repeated-character value.
 */
export function assertStrongSecret(secret, label = "Signing secret") {
  if (typeof secret !== "string") {
    throw new Error(`${label} is required and must be a string.`);
  }
  const trimmed = secret.trim();
  if (trimmed.length < MIN_SECRET_LENGTH) {
    throw new Error(`${label} must be at least ${MIN_SECRET_LENGTH} characters.`);
  }
  if (trimmed.startsWith("<") && trimmed.endsWith(">")) {
    throw new Error(`${label} must not be a placeholder value.`);
  }
  const lower = trimmed.toLowerCase();
  for (const marker of PLACEHOLDER_SECRET_MARKERS) {
    if (lower.includes(marker)) {
      throw new Error(`${label} must not contain placeholder marker "${marker}".`);
    }
  }
  if (new Set(trimmed).size <= 2) {
    throw new Error(`${label} has insufficient entropy.`);
  }
  return trimmed;
}

/**
 * Redact API keys, Bearer tokens, HMAC signatures, SAP B1 session cookies,
 * NetSuite OAuth/TBA values, and arbitrary caller-supplied secrets from strings,
 * errors, or nested objects before logging or returning diagnostics.
 */
export function redactSecrets(input, extraSecrets = [], seen = new WeakSet()) {
  const literals = Array.from(
    new Set(
      (Array.isArray(extraSecrets) ? extraSecrets : [])
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter((s) => s.length >= 6),
    ),
  ).sort((a, b) => b.length - a.length);

  if (typeof input === "string") {
    let out = input
      .replace(/\bBearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
      .replace(/\bdos_(?:sk|pk|whsec)_[A-Za-z0-9_.-]{4,}\b/g, "[REDACTED_DOS_KEY]")
      .replace(/\bv1=[0-9a-fA-F]{32,}\b/g, "v1=[REDACTED_SIG]")
      .replace(/\bsha256=[0-9a-fA-F]{32,}\b/gi, "sha256=[REDACTED_SIG]")
      .replace(/\b(B1SESSION|ROUTEID)=[^;\s"']+/gi, "$1=[REDACTED]")
      .replace(
        /\b(oauth_signature|oauth_token|oauth_token_secret|oauth_consumer_key)=["']?[^"',\s]+["']?/gi,
        "$1=[REDACTED]",
      );
    for (const secret of literals) {
      out = out.replaceAll(secret, "[REDACTED]");
    }
    return out;
  }

  if (input === null || input === undefined || typeof input !== "object") {
    return input;
  }
  if (seen.has(input)) {
    return "[Circular]";
  }
  seen.add(input);

  if (input instanceof Error) {
    return {
      name: input.name,
      message: redactSecrets(input.message, literals, seen),
    };
  }
  if (Array.isArray(input)) {
    return input.map((item) => redactSecrets(item, literals, seen));
  }

  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = redactSecrets(value, literals, seen);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Strict URL allowlists & SSRF / redirect guards
// ---------------------------------------------------------------------------

function isPrivateOrBlockedIpv4(ip) {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918
  if (a === 192 && b === 168) return true; // RFC 1918
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isPrivateOrBlockedIpv6(rawIp) {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip === "::1" || ip === "::") return true;
  if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // ULA fc00::/7
  if (/^fe[89ab]/.test(ip)) return true; // Link-local fe80::/10
  if (ip.startsWith("ff")) return true; // Multicast ff00::/8
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice(7);
    if (net.isIP(mapped) === 4) {
      return isPrivateOrBlockedIpv4(mapped);
    }
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrBlockedIpv4(dotted);
    }
    return true;
  }
  return false;
}

function isLoopbackHost(hostname) {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "[::1]" || lower === "::1";
}

/**
 * Validate and normalize the DOS Legal Core REST v1 base URL against strict
 * allowlist and SSRF rules.
 */
export function validateApiBaseUrl(rawUrl = DEFAULT_API_BASE_URL, options = {}) {
  const { allowLoopbackHttp = false } = options;
  if (typeof rawUrl !== "string") {
    throw new Error("DOS_LAW_BASE_URL must be a non-empty string.");
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    throw new Error("DOS_LAW_BASE_URL is empty, too long, or contains whitespace/control characters.");
  }
  if (/(?:^|\/)\.\.(?:\/|$)/.test(trimmed)) {
    throw new Error("DOS_LAW_BASE_URL must not contain path traversal segments.");
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("DOS_LAW_BASE_URL is not a valid URL.");
  }

  if (parsed.username || parsed.password) {
    throw new Error("DOS_LAW_BASE_URL must not contain embedded credentials.");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("DOS_LAW_BASE_URL must not include query parameters or fragments.");
  }
  if (parsed.pathname.includes("..")) {
    throw new Error("DOS_LAW_BASE_URL must not contain path traversal segments.");
  }

  const hostname = parsed.hostname.toLowerCase();
  const bareHost = hostname.replace(/^\[|\]$/g, "");
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const loopback = isLoopbackHost(hostname);

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`SSRF guard: unsupported protocol "${parsed.protocol}".`);
  }

  if (loopback) {
    if (!allowLoopbackHttp) {
      throw new Error("SSRF guard: loopback targets require explicit allowLoopbackHttp opt-in.");
    }
    if (cleanPath !== "/v1/law") {
      throw new Error("SSRF guard: loopback DOS_LAW_BASE_URL path must be /v1/law.");
    }
    return `${parsed.origin}${cleanPath}`;
  }

  if (parsed.protocol !== "https:") {
    throw new Error("SSRF guard: plain HTTP is forbidden for non-loopback targets.");
  }

  if (
    bareHost === "metadata.google.internal" ||
    bareHost.endsWith(".internal") ||
    bareHost.endsWith(".local") ||
    bareHost.endsWith(".localhost")
  ) {
    throw new Error(`SSRF guard: blocked internal hostname "${hostname}".`);
  }

  const ipVersion = net.isIP(bareHost);
  if (ipVersion === 4 && isPrivateOrBlockedIpv4(bareHost)) {
    throw new Error(`SSRF guard: blocked private or reserved IPv4 address "${bareHost}".`);
  }
  if (ipVersion === 6 && isPrivateOrBlockedIpv6(bareHost)) {
    throw new Error(`SSRF guard: blocked private or reserved IPv6 address "${bareHost}".`);
  }

  if (!ALLOWED_DOS_HOSTS.has(hostname)) {
    throw new Error(
      `SSRF guard: host "${hostname}" is not in the DOS Legal Core allowlist (expected https://api.dos.ai/v1/law).`,
    );
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error("SSRF guard: non-default port is not allowed for DOS Legal Core API.");
  }
  if (cleanPath !== "/v1/law") {
    throw new Error("DOS_LAW_BASE_URL path must be /v1/law.");
  }

  return `${parsed.origin}${cleanPath}`;
}

export const validateDosLawBaseUrl = validateApiBaseUrl;

/**
 * Strictly allowlist canonical `https://dichvucong.gov.vn/...` portal URLs.
 */
export function sanitizeDvcqgSourceUrl(rawUrl) {
  if (typeof rawUrl !== "string" || ASCII_CONTROL_RE.test(rawUrl)) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "dichvucong.gov.vn" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.port !== "" && parsed.port !== "443")
  ) {
    return null;
  }
  const normalized = parsed.toString();
  return normalized.startsWith(CANONICAL_DVCQG_ORIGIN) ? normalized : null;
}

/**
 * Strictly validate Supreme People's Court Precedents (Án lệ TANDTC)
 * from `GET /v1/law/case-law`, enforcing `https://anle.toaan.gov.vn/` origin
 * and canonical lifecycle status.
 */
export function sanitizeCaseLawItems(caseLawResponse) {
  const items = Array.isArray(caseLawResponse?.items) ? caseLawResponse.items : [];
  const validated = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    if (typeof item.source_url !== "string" || ASCII_CONTROL_RE.test(item.source_url)) {
      continue;
    }
    const trimmed = item.source_url.trim();
    if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_OR_SPACE_RE.test(trimmed)) {
      continue;
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      continue;
    }
    if (
      parsed.protocol !== "https:" ||
      parsed.hostname.toLowerCase() !== "anle.toaan.gov.vn" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      (parsed.port !== "" && parsed.port !== "443") ||
      !parsed.toString().startsWith(CANONICAL_CASE_LAW_ORIGIN)
    ) {
      continue;
    }
    const status = VALID_CASE_LAW_STATUSES.has(item.status) ? item.status : null;
    if (!status) continue;
    validated.push({
      slug: item.slug,
      precedent_number: item.precedent_number,
      title: item.title,
      status,
      domain_slug: item.domain_slug ?? null,
      source_url: parsed.toString(),
      effective_date: item.effective_date ?? null,
    });
  }
  return validated;
}

// ---------------------------------------------------------------------------
// Strict JSON HTTP client (redirect: "error", bounded body, timeout, redaction)
// ---------------------------------------------------------------------------

async function readBoundedResponseText(response, maxBytes) {
  const rawContentLength =
    typeof response.headers?.get === "function"
      ? response.headers.get("content-length")
      : (response.headers?.["content-length"] ?? response.headers?.["Content-Length"] ?? null);
  if (typeof rawContentLength === "string" && /^\d+$/.test(rawContentLength.trim())) {
    const declaredBytes = Number(rawContentLength.trim());
    if (declaredBytes > maxBytes) {
      await response.body?.cancel?.().catch(() => {});
      const err = new Error(`Upstream response exceeded maximum size of ${maxBytes} bytes.`);
      err.code = "UPSTREAM_RESPONSE_TOO_LARGE";
      throw err;
    }
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      const err = new Error(`Upstream response exceeded maximum size of ${maxBytes} bytes.`);
      err.code = "UPSTREAM_RESPONSE_TOO_LARGE";
      throw err;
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
        const err = new Error(`Upstream response exceeded maximum size of ${maxBytes} bytes.`);
        err.code = "UPSTREAM_RESPONSE_TOO_LARGE";
        throw err;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(
    chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)),
  ).toString("utf8");
}

/**
 * Execute an outbound JSON request with strict redirect blocking (`redirect: "error"`),
 * explicit `res.redirected` & 3xx rejection, timeout, bounded response size,
 * and automatic secret redaction.
 */
export async function fetchJsonStrict(
  url,
  {
    method = "GET",
    headers = {},
    body = undefined,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    secretsToRedact = [],
    fetchImpl = globalThis.fetch,
  } = {},
) {
  if (typeof fetchImpl !== "function") {
    return {
      ok: false,
      status: null,
      error: {
        code: "FETCH_UNAVAILABLE",
        status: null,
        message: "Global fetch API is unavailable (requires Node.js >= 22).",
      },
      data: null,
    };
  }

  const reqHeaders = {
    Accept: "application/json",
    "User-Agent": USER_AGENT,
    ...headers,
  };
  const init = {
    method,
    headers: reqHeaders,
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (body !== undefined) {
    reqHeaders["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetchImpl(url, init);
  } catch (err) {
    return {
      ok: false,
      status: null,
      error: {
        code: "UPSTREAM_NETWORK_ERROR",
        status: null,
        message: redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact),
      },
      data: null,
    };
  }

  if (res.redirected || (res.status >= 300 && res.status < 400)) {
    return {
      ok: false,
      status: res.status,
      error: {
        code: "UPSTREAM_REDIRECT_BLOCKED",
        status: res.status,
        message: `Upstream HTTP redirect (${res.status}) is blocked by SSRF guard.`,
      },
      data: null,
    };
  }

  let rawText;
  try {
    rawText = await readBoundedResponseText(res, maxResponseBytes);
  } catch (err) {
    const code =
      err && typeof err === "object" && err.code === "UPSTREAM_RESPONSE_TOO_LARGE"
        ? "UPSTREAM_RESPONSE_TOO_LARGE"
        : "UPSTREAM_NETWORK_ERROR";
    return {
      ok: false,
      status: res.status,
      error: {
        code,
        status: res.status,
        message: redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact),
      },
      data: null,
    };
  }

  let parsed = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: {
        code: `UPSTREAM_HTTP_${res.status}`,
        status: res.status,
        message: redactSecrets(
          parsed?.error?.message ??
            parsed?.message ??
            parsed?.error ??
            rawText.slice(0, 200) ??
            `HTTP ${res.status}`,
          secretsToRedact,
        ),
      },
      data: null,
    };
  }

  if (parsed === null || typeof parsed !== "object") {
    return {
      ok: false,
      status: res.status,
      error: {
        code: "UPSTREAM_INVALID_JSON",
        status: res.status,
        message: "Upstream returned non-JSON response.",
      },
      data: null,
    };
  }

  return { ok: true, status: res.status, error: null, data: parsed };
}

// ---------------------------------------------------------------------------
// Constant-time HMAC-SHA256 verification & replay/dedup cache
// ---------------------------------------------------------------------------

function extractSingleHeader(headers, targetName) {
  if (!headers || typeof headers !== "object") {
    return { found: false, duplicate: false, value: null };
  }
  const needle = targetName.toLowerCase();
  let matchedValue = null;
  let matchCount = 0;

  const entries =
    typeof headers.entries === "function" ? Array.from(headers.entries()) : Object.entries(headers);

  for (const [key, rawVal] of entries) {
    if (key.toLowerCase() !== needle) continue;
    if (Array.isArray(rawVal)) {
      if (rawVal.length === 0) continue;
      if (rawVal.length > 1) {
        return { found: true, duplicate: true, value: null };
      }
      const str = String(rawVal[0]);
      if (str.includes(",")) {
        return { found: true, duplicate: true, value: null };
      }
      matchedValue = str;
      matchCount += 1;
    } else if (rawVal !== undefined && rawVal !== null) {
      const str = String(rawVal);
      if (str.includes(",")) {
        return { found: true, duplicate: true, value: null };
      }
      matchedValue = str;
      matchCount += 1;
    }
  }

  if (matchCount > 1) {
    return { found: true, duplicate: true, value: null };
  }
  if (matchCount === 0 || matchedValue === null || matchedValue.trim() === "") {
    return { found: false, duplicate: false, value: null };
  }
  return { found: true, duplicate: false, value: matchedValue.trim() };
}

function constantTimeEqualStrings(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Bounded TTL cache for DOS Legal Watch `X-DOS-Legal-Delivery-Id` deduplication.
 */
export class DeliveryReplayCache {
  constructor({ ttlMs = 15 * 60 * 1000, maxEntries = 10_000 } = {}) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.entries = new Map();
  }

  prune(nowMs = Date.now()) {
    for (const [id, entry] of this.entries.entries()) {
      if (entry.expiresAt <= nowMs) {
        this.entries.delete(id);
      }
    }
  }

  getState(deliveryId, nowMs = Date.now()) {
    this.prune(nowMs);
    const key = String(deliveryId).toLowerCase();
    const entry = this.entries.get(key);
    return entry && entry.expiresAt > nowMs ? entry.state : null;
  }

  has(deliveryId, nowMs = Date.now()) {
    return this.getState(deliveryId, nowMs) !== null;
  }

  #evictOldestDone() {
    for (const [id, entry] of this.entries.entries()) {
      if (entry.state !== "in_flight") {
        this.entries.delete(id);
        return true;
      }
    }
    return false;
  }

  record(deliveryId, nowMs = Date.now(), state = "done") {
    this.prune(nowMs);
    const key = String(deliveryId).toLowerCase();
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      if (!this.#evictOldestDone()) {
        return false;
      }
    }
    this.entries.set(key, { state, expiresAt: nowMs + this.ttlMs });
    return true;
  }

  markInFlight(deliveryId, nowMs = Date.now()) {
    return this.record(deliveryId, nowMs, "in_flight");
  }

  markDone(deliveryId, nowMs = Date.now()) {
    return this.record(deliveryId, nowMs, "done");
  }

  delete(deliveryId) {
    this.entries.delete(String(deliveryId).toLowerCase());
  }
}

/**
 * Compute HMAC-SHA256 signature for an inbound SAP B1 / NetSuite ERP webhook payload.
 */
export function signErpWebhookPayload(secret, rawBody, prefix = "sha256=") {
  const validSecret = assertStrongSecret(secret, "ERP webhook secret");
  const bodyBuf = toRawBodyBuffer(rawBody);
  const hex = crypto.createHmac("sha256", validSecret).update(bodyBuf).digest("hex");
  return `${prefix}${hex}`;
}

/**
 * Verify inbound SAP Business One / Oracle NetSuite ERP webhook HMAC-SHA256 signature
 * in constant time (`crypto.timingSafeEqual`).
 */
export function verifyErpWebhookSignature({
  secret,
  rawBody,
  headers,
  headerNames = ["x-sap-signature", "x-netsuite-signature", "x-erp-signature"],
}) {
  try {
    const validSecret = assertStrongSecret(secret, "ERP webhook secret");
    if (rawBody === undefined || rawBody === null) {
      return { ok: false, code: "ERP_BODY_MISSING", message: "Raw request body is required." };
    }

    let sigHeader = { found: false, duplicate: false, value: null };
    for (const name of headerNames) {
      const candidate = extractSingleHeader(headers, name);
      if (candidate.duplicate) {
        return {
          ok: false,
          code: "ERP_SIGNATURE_DUPLICATE",
          message: `Duplicate ${name} header.`,
        };
      }
      if (candidate.found) {
        if (sigHeader.found) {
          return {
            ok: false,
            code: "ERP_SIGNATURE_DUPLICATE",
            message: "Multiple ERP signature headers supplied.",
          };
        }
        sigHeader = candidate;
      }
    }

    if (!sigHeader.found) {
      return {
        ok: false,
        code: "ERP_SIGNATURE_MISSING",
        message: "Missing ERP webhook signature header.",
      };
    }

    const rawSig = sigHeader.value.startsWith("sha256=")
      ? sigHeader.value.slice(7)
      : sigHeader.value;
    if (!HEX_64_PATTERN.test(rawSig)) {
      return {
        ok: false,
        code: "ERP_SIGNATURE_INVALID",
        message: "Malformed ERP webhook signature.",
      };
    }

    const bodyBuf = toRawBodyBuffer(rawBody);
    const expectedHex = crypto.createHmac("sha256", validSecret).update(bodyBuf).digest("hex");

    if (!constantTimeEqualStrings(rawSig.toLowerCase(), expectedHex)) {
      return {
        ok: false,
        code: "ERP_SIGNATURE_INVALID",
        message: "ERP webhook signature mismatch.",
      };
    }
    return { ok: true, code: "OK" };
  } catch (err) {
    return {
      ok: false,
      code: "ERP_SECRET_INVALID",
      message: redactSecrets(err instanceof Error ? err.message : String(err)),
    };
  }
}

/**
 * Compute canonical DOS Legal Watch webhook signature:
 *   `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_request_body>"))>`
 */
export function signDosLegalWatchPayload(secret, timestamp, rawBody) {
  const validSecret = assertStrongSecret(secret, "DOS Legal Watch secret");
  const tsStr = String(timestamp);
  if (!POSITIVE_INT_PATTERN.test(tsStr)) {
    throw new Error("Timestamp must be a positive integer Unix epoch in seconds.");
  }
  const bodyBuf = toRawBodyBuffer(rawBody);
  const hmac = crypto.createHmac("sha256", validSecret);
  hmac.update(`${tsStr}.`, "utf8");
  hmac.update(bodyBuf);
  return `v1=${hmac.digest("hex")}`;
}

/**
 * Verify a DOS Legal Watch webhook delivery following `docs/authentication.md`:
 *   1. Secret >= 16 chars (no placeholders or low-entropy repeats)
 *   2. Reject missing or duplicate `X-DOS-Legal-*` headers
 *   3. Validate `X-DOS-Legal-Delivery-Id` UUID format
 *   4. Verify `X-DOS-Legal-Timestamp` within ±300s (5-minute) replay window
 *   5. Constant-time `crypto.timingSafeEqual` verification of `"<timestamp>.<raw_body>"`
 *   6. Require a valid JSON object body with matching `delivery_id` (if present)
 *   7. Deduplicate `delivery_id` ONLY AFTER cryptographic & structural checks succeed
 */
export function verifyDosLegalWatchWebhook({
  secret,
  rawBody,
  headers,
  replayCache,
  nowMs = Date.now(),
  toleranceSeconds = DEFAULT_REPLAY_TOLERANCE_SECONDS,
  markInFlight = false,
}) {
  let validSecret;
  try {
    validSecret = assertStrongSecret(secret, "DOS Legal Watch secret");
  } catch (err) {
    return {
      ok: false,
      status: 500,
      code: "WEBHOOK_SECRET_INVALID",
      message: redactSecrets(err instanceof Error ? err.message : String(err)),
    };
  }

  const tsHeader = extractSingleHeader(headers, "x-dos-legal-timestamp");
  const deliveryHeader = extractSingleHeader(headers, "x-dos-legal-delivery-id");
  const sigHeader = extractSingleHeader(headers, "x-dos-legal-signature");

  if (tsHeader.duplicate || deliveryHeader.duplicate || sigHeader.duplicate) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_DUPLICATE_HEADER",
      message: "Duplicate X-DOS-Legal-* headers are rejected.",
    };
  }
  if (!tsHeader.found || !deliveryHeader.found || !sigHeader.found) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_HEADERS_MISSING",
      message:
        "Missing required X-DOS-Legal-Timestamp, X-DOS-Legal-Delivery-Id, or X-DOS-Legal-Signature header.",
    };
  }
  if (!UUID_PATTERN.test(deliveryHeader.value)) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_DELIVERY_ID_INVALID",
      message: "X-DOS-Legal-Delivery-Id must be a valid UUID.",
    };
  }
  if (!POSITIVE_INT_PATTERN.test(tsHeader.value)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_TIMESTAMP_INVALID",
      message: "X-DOS-Legal-Timestamp must be a positive integer Unix epoch in seconds.",
    };
  }

  const timestamp = Number(tsHeader.value);
  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - timestamp) > toleranceSeconds) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_REPLAY_EXPIRED",
      message: `Webhook timestamp is outside the ±${toleranceSeconds}s replay window.`,
    };
  }

  if (!V1_SIG_PATTERN.test(sigHeader.value)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_SIGNATURE_INVALID",
      message: "Malformed X-DOS-Legal-Signature header.",
    };
  }

  const bodyBuf = toRawBodyBuffer(rawBody);
  const expected = signDosLegalWatchPayload(validSecret, timestamp, bodyBuf);
  if (!constantTimeEqualStrings(sigHeader.value, expected)) {
    return {
      ok: false,
      status: 401,
      code: "WEBHOOK_SIGNATURE_INVALID",
      message: "Webhook HMAC-SHA256 signature verification failed.",
    };
  }

  let parsedBody;
  try {
    parsedBody = JSON.parse(bodyBuf.toString("utf8"));
  } catch {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_BODY_INVALID_JSON",
      message: "Webhook body is not valid JSON.",
    };
  }

  if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
    return {
      ok: false,
      status: 400,
      code: "WEBHOOK_BODY_INVALID_JSON",
      message: "Webhook body must be a JSON object.",
    };
  }

  if (parsedBody.delivery_id !== undefined) {
    if (
      typeof parsedBody.delivery_id !== "string" ||
      parsedBody.delivery_id.toLowerCase() !== deliveryHeader.value.toLowerCase()
    ) {
      return {
        ok: false,
        status: 400,
        code: "WEBHOOK_DELIVERY_ID_MISMATCH",
        message: "Payload delivery_id does not match X-DOS-Legal-Delivery-Id header.",
      };
    }
  }

  const normalizedDeliveryId = deliveryHeader.value.toLowerCase();
  if (replayCache) {
    const existingState =
      typeof replayCache.getState === "function"
        ? replayCache.getState(normalizedDeliveryId, nowMs)
        : replayCache.has(normalizedDeliveryId, nowMs)
          ? "done"
          : null;
    if (existingState === "in_flight") {
      return {
        ok: false,
        status: 503,
        code: "WEBHOOK_DELIVERY_IN_FLIGHT",
        deliveryId: normalizedDeliveryId,
        message: "Webhook delivery is currently in flight; please retry shortly.",
      };
    }
    if (existingState === "done") {
      return {
        ok: false,
        status: 409,
        code: "WEBHOOK_DUPLICATE_DELIVERY",
        deliveryId: normalizedDeliveryId,
        message: "Duplicate X-DOS-Legal-Delivery-Id already processed.",
      };
    }
    const recorded =
      markInFlight && typeof replayCache.markInFlight === "function"
        ? replayCache.markInFlight(normalizedDeliveryId, nowMs)
        : replayCache.record(normalizedDeliveryId, nowMs);
    if (recorded === false) {
      return {
        ok: false,
        status: 503,
        code: "WEBHOOK_CACHE_SATURATED",
        deliveryId: normalizedDeliveryId,
        message: "Webhook deduplication cache is saturated with in-flight deliveries; please retry shortly.",
      };
    }
  }

  return {
    ok: true,
    status: 200,
    code: "OK",
    deliveryId: normalizedDeliveryId,
    timestamp,
    event: parsedBody,
  };
}

// ---------------------------------------------------------------------------
// Pre-HTTP input validators (MST, dates, Catalog, HS Codes, TTHC Procedures)
// ---------------------------------------------------------------------------

/**
 * Normalize and validate Vietnamese MST / branch MST / 12-digit CCCD HKD tax code.
 */
export function normalizeTaxCode(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") {
    return { valid: false, reason: "MISSING_TAX_CODE", tax_code: null };
  }
  const cleaned = String(raw).trim().replace(/\s+/g, "");
  if (!TAX_CODE_PATTERN.test(cleaned)) {
    return { valid: false, reason: "INVALID_TAX_CODE_FORMAT", tax_code: null };
  }
  return { valid: true, reason: null, tax_code: cleaned };
}

function isValidCalendarDate(year, month, day) {
  if (year < 1945 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Format a Date as `YYYY-MM-DD` in Vietnam time (`Asia/Ho_Chi_Minh`, UTC+7).
 */
export function formatVietnamIsoDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

/**
 * Normalize ISO `YYYY-MM-DD`, ISO-8601 timestamp (converted to `Asia/Ho_Chi_Minh`
 * UTC+7 when a `Z` or offset is present), or (when `allowSlashDates: true`) slash
 * dates (`DD/MM/YYYY` or `MM/DD/YYYY` via `slashDateOrder`) into canonical `YYYY-MM-DD`.
 */
export function normalizeIsoDate(raw, { allowSlashDates = true, slashDateOrder = "DMY" } = {}) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const isoMatch = ISO_DATE_PATTERN.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    return isValidCalendarDate(year, month, day) ? trimmed : null;
  }

  const tsMatch = ISO_TIMESTAMP_PATTERN.exec(trimmed);
  if (tsMatch) {
    const year = Number(tsMatch[1]);
    const month = Number(tsMatch[2]);
    const day = Number(tsMatch[3]);
    const hour = Number(tsMatch[4]);
    const minute = Number(tsMatch[5]);
    const second = tsMatch[6] !== undefined ? Number(tsMatch[6]) : 0;
    if (!isValidCalendarDate(year, month, day)) return null;
    if (hour > 23 || minute > 59 || second > 59) return null;
    const tz = tsMatch[7];
    if (tz) {
      const parsedMs = Date.parse(trimmed);
      if (!Number.isFinite(parsedMs)) return null;
      const vnDate = new Date(parsedMs + 7 * 60 * 60 * 1000);
      const vnYear = vnDate.getUTCFullYear();
      const vnMonth = vnDate.getUTCMonth() + 1;
      const vnDay = vnDate.getUTCDate();
      if (!isValidCalendarDate(vnYear, vnMonth, vnDay)) return null;
      return `${String(vnYear).padStart(4, "0")}-${String(vnMonth).padStart(2, "0")}-${String(vnDay).padStart(2, "0")}`;
    }
    return `${tsMatch[1]}-${tsMatch[2]}-${tsMatch[3]}`;
  }

  if (allowSlashDates) {
    const slashMatch = VN_DATE_PATTERN.exec(trimmed);
    if (slashMatch) {
      const first = Number(slashMatch[1]);
      const second = Number(slashMatch[2]);
      const year = Number(slashMatch[3]);
      const day = slashDateOrder === "MDY" ? second : first;
      const month = slashDateOrder === "MDY" ? first : second;
      if (!isValidCalendarDate(year, month, day)) return null;
      return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  return null;
}

export function parseBoundedIntParam(raw, { name, min, max }) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return { valid: true, value: undefined };
  }
  if (typeof raw === "boolean") {
    return { valid: false, message: `${name} must be an integer between ${min} and ${max}.` };
  }
  const str = String(raw).trim();
  if (!/^\d+$/.test(str)) {
    return { valid: false, message: `${name} must be an integer between ${min} and ${max}.` };
  }
  const parsed = Number(str);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return { valid: false, message: `${name} must be an integer between ${min} and ${max}.` };
  }
  return { valid: true, value: parsed };
}

/**
 * Normalize and validate `GET /v1/law/catalog` query parameters before HTTP.
 */
export function normalizeCatalogQuery(params = {}) {
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    return {
      valid: false,
      code: "INVALID_CATALOG_QUERY",
      message: "Catalog query parameters must be an object.",
      query: null,
    };
  }
  const query = {};
  if (params.q !== undefined && params.q !== null) {
    if (typeof params.q !== "string" || ASCII_CONTROL_RE.test(params.q)) {
      return {
        valid: false,
        code: "INVALID_CATALOG_QUERY",
        message: `Catalog query q must be a safe string of at most ${CATALOG_QUERY_MAX_LENGTH} characters.`,
        query: null,
      };
    }
    const trimmedQ = params.q.trim();
    if (trimmedQ.length > CATALOG_QUERY_MAX_LENGTH) {
      return {
        valid: false,
        code: "CATALOG_QUERY_TOO_LONG",
        message: `Catalog query q must be at most ${CATALOG_QUERY_MAX_LENGTH} characters after trimming.`,
        query: null,
      };
    }
    if (trimmedQ.length > 0) {
      query.q = trimmedQ;
    }
  }
  for (const key of ["domain", "doc_type", "status"]) {
    const rawVal = params[key];
    if (rawVal === undefined || rawVal === null) continue;
    if (typeof rawVal !== "string" || ASCII_CONTROL_RE.test(rawVal)) {
      return {
        valid: false,
        code: "INVALID_CATALOG_PARAM",
        message: `${key} must be a safe string.`,
        query: null,
      };
    }
    const trimmed = rawVal.trim();
    if (trimmed.length > 0) query[key] = trimmed;
  }
  const yearRes = parseBoundedIntParam(params.year, { name: "year", min: 1945, max: 2100 });
  if (!yearRes.valid) return { valid: false, code: "INVALID_CATALOG_PARAM", message: yearRes.message, query: null };
  if (yearRes.value !== undefined) query.year = yearRes.value;

  const pageRes = parseBoundedIntParam(params.page, { name: "page", min: 1, max: 500 });
  if (!pageRes.valid) return { valid: false, code: "INVALID_CATALOG_PARAM", message: pageRes.message, query: null };
  if (pageRes.value !== undefined) query.page = pageRes.value;

  const limitRes = parseBoundedIntParam(params.limit, { name: "limit", min: 1, max: 50 });
  if (!limitRes.valid) return { valid: false, code: "INVALID_CATALOG_PARAM", message: limitRes.message, query: null };
  if (limitRes.value !== undefined) query.limit = limitRes.value;

  return { valid: true, code: "OK", message: null, query };
}

/**
 * Normalize and validate a Vietnam HS code (2, 4, 6, or 8 ASCII digits; optional `.` or space).
 */
export function normalizeHsCodeInput(raw) {
  if (typeof raw !== "string") return null;
  if (ASCII_CONTROL_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 20 ||
    trimmed.includes("..") ||
    !HS_CODE_RAW_ALLOWED_RE.test(trimmed)
  ) {
    return null;
  }
  const digits = trimmed.replace(/[. ]+/g, "");
  if (!HS_CODE_NORMALIZED_RE.test(digits)) return null;
  return digits;
}

/**
 * Validate `GET /v1/law/hs-codes` query parameters before HTTP.
 */
export function normalizeHsSearchQuery(params = {}) {
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    return { valid: false, code: "INVALID_HS_QUERY", message: "HS search parameters must be an object.", query: null };
  }
  const query = {};
  if (params.q !== undefined && params.q !== null) {
    if (typeof params.q !== "string") {
      return { valid: false, code: "INVALID_HS_QUERY", message: `q must be a string (1..${HS_QUERY_MAX_LENGTH}).`, query: null };
    }
    if (ASCII_CONTROL_RE.test(params.q)) {
      return { valid: false, code: "INVALID_HS_QUERY", message: "q must not contain ASCII control characters.", query: null };
    }
    const trimmedQ = params.q.trim();
    if (trimmedQ.length > HS_QUERY_MAX_LENGTH) {
      return { valid: false, code: "HS_QUERY_TOO_LONG", message: `q must be at most ${HS_QUERY_MAX_LENGTH} characters.`, query: null };
    }
    if (trimmedQ.length > 0) query.q = trimmedQ;
  }
  if (params.chapter !== undefined && params.chapter !== null && String(params.chapter).trim() !== "") {
    if (typeof params.chapter !== "string" && typeof params.chapter !== "number") {
      return { valid: false, code: "INVALID_HS_CHAPTER", message: "chapter must be a 2-digit HS chapter (00..99).", query: null };
    }
    const rawChapter = String(params.chapter).trim();
    if (ASCII_CONTROL_RE.test(rawChapter) || !HS_CHAPTER_RE.test(rawChapter)) {
      return { valid: false, code: "INVALID_HS_CHAPTER", message: "chapter must be a 2-digit HS chapter (00..99).", query: null };
    }
    query.chapter = rawChapter;
  }
  if (params.level !== undefined && params.level !== null && String(params.level).trim() !== "") {
    const levelRes = parseBoundedIntParam(params.level, { name: "level", min: 2, max: 8 });
    if (!levelRes.valid || !HS_CODE_LEVEL_SET.has(levelRes.value)) {
      return { valid: false, code: "INVALID_HS_LEVEL", message: `level must be one of ${HS_CODE_LEVELS.join(", ")}.`, query: null };
    }
    query.level = levelRes.value;
  }
  if (params.regime !== undefined && params.regime !== null && String(params.regime).trim() !== "") {
    if (typeof params.regime !== "string") {
      return { valid: false, code: "INVALID_HS_REGIME", message: `regime must be one of ${HS_TARIFF_REGIMES.join(", ")}.`, query: null };
    }
    const normalizedRegime = params.regime.trim().toUpperCase();
    if (!HS_TARIFF_REGIME_SET.has(normalizedRegime)) {
      return { valid: false, code: "INVALID_HS_REGIME", message: `Invalid regime "${params.regime}".`, query: null };
    }
    query.regime = normalizedRegime;
  }
  if (params.as_of !== undefined && params.as_of !== null && String(params.as_of).trim() !== "") {
    const isoDate = normalizeIsoDate(String(params.as_of));
    if (!isoDate) {
      return { valid: false, code: "INVALID_AS_OF_DATE", message: "as_of must be a valid calendar date.", query: null };
    }
    query.as_of = isoDate;
  }
  const pageRes = parseBoundedIntParam(params.page, { name: "page", min: 1, max: 200 });
  if (!pageRes.valid) return { valid: false, code: "INVALID_HS_PARAM", message: pageRes.message, query: null };
  if (pageRes.value !== undefined) query.page = pageRes.value;

  const limitRes = parseBoundedIntParam(params.limit, { name: "limit", min: 1, max: 50 });
  if (!limitRes.valid) return { valid: false, code: "INVALID_HS_PARAM", message: limitRes.message, query: null };
  if (limitRes.value !== undefined) query.limit = limitRes.value;

  return { valid: true, code: "OK", message: null, query };
}

/**
 * Validate `GET /v1/law/hs-codes/{code}` path code and options before HTTP.
 */
export function normalizeHsDetailOptions(code, options = {}) {
  const hsCode = normalizeHsCodeInput(code);
  if (!hsCode) {
    return {
      valid: false,
      code: "INVALID_HS_CODE",
      message: "code must be a valid 2, 4, 6, or 8-digit HS code.",
      hsCode: null,
      query: null,
    };
  }
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    return { valid: false, code: "INVALID_HS_QUERY", message: "Options must be an object.", hsCode: null, query: null };
  }
  const query = {};
  if (options.regime !== undefined && options.regime !== null && String(options.regime).trim() !== "") {
    if (typeof options.regime !== "string") {
      return { valid: false, code: "INVALID_HS_REGIME", message: "regime must be a string.", hsCode: null, query: null };
    }
    const normalizedRegime = options.regime.trim().toUpperCase();
    if (!HS_TARIFF_REGIME_SET.has(normalizedRegime)) {
      return { valid: false, code: "INVALID_HS_REGIME", message: `Invalid regime "${options.regime}".`, hsCode: null, query: null };
    }
    query.regime = normalizedRegime;
  }
  if (options.as_of !== undefined && options.as_of !== null && String(options.as_of).trim() !== "") {
    const isoDate = normalizeIsoDate(String(options.as_of));
    if (!isoDate) {
      return { valid: false, code: "INVALID_AS_OF_DATE", message: "as_of must be a valid calendar date.", hsCode: null, query: null };
    }
    query.as_of = isoDate;
  }
  return { valid: true, code: "OK", message: null, hsCode, query };
}

/**
 * Validate and normalize a DVCQG `ProcedureCodeOrSlug` identifier before HTTP.
 */
export function normalizeProcedureCodeOrSlug(raw) {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > PROCEDURE_CODE_OR_SLUG_MAX_LENGTH ||
    !PROCEDURE_CODE_OR_SLUG_RE.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function parseOptionalBooleanParam(raw, name) {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
    return { valid: true, value: undefined };
  }
  if (typeof raw === "boolean") return { valid: true, value: raw };
  if (typeof raw === "string") {
    const lower = raw.trim().toLowerCase();
    if (lower === "true") return { valid: true, value: true };
    if (lower === "false") return { valid: true, value: false };
  }
  return { valid: false, message: `${name} must be a boolean ('true' or 'false').` };
}

/**
 * Validate `GET /v1/law/procedures` query parameters before HTTP.
 */
export function normalizeProcedureSearchQuery(params = {}) {
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    return { valid: false, code: "INVALID_PROCEDURE_QUERY", message: "Procedure search parameters must be an object.", query: null };
  }
  const query = {};
  if (params.q !== undefined && params.q !== null) {
    if (typeof params.q !== "string" || ASCII_CONTROL_RE.test(params.q)) {
      return { valid: false, code: "INVALID_PROCEDURE_QUERY", message: "q must be a safe string.", query: null };
    }
    const trimmedQ = params.q.trim();
    if (trimmedQ.length > PROCEDURE_QUERY_MAX_LENGTH) {
      return { valid: false, code: "PROCEDURE_QUERY_TOO_LONG", message: `q must be at most ${PROCEDURE_QUERY_MAX_LENGTH} characters.`, query: null };
    }
    if (trimmedQ.length > 0) query.q = trimmedQ;
  }
  if (params.level !== undefined && params.level !== null && String(params.level).trim() !== "") {
    if (typeof params.level !== "string" || ASCII_CONTROL_RE.test(params.level)) {
      return { valid: false, code: "INVALID_PROCEDURE_LEVEL", message: `level must be one of ${PROCEDURE_LEVELS.join(", ")}.`, query: null };
    }
    const normalizedLevel = params.level.trim().toLowerCase();
    if (!PROCEDURE_LEVEL_SET.has(normalizedLevel)) {
      return { valid: false, code: "INVALID_PROCEDURE_LEVEL", message: `Invalid level "${params.level}".`, query: null };
    }
    query.level = normalizedLevel;
  }
  if (params.agency_code !== undefined && params.agency_code !== null) {
    if (typeof params.agency_code !== "string" || ASCII_CONTROL_RE.test(params.agency_code)) {
      return { valid: false, code: "INVALID_PROCEDURE_AGENCY_CODE", message: "Invalid agency_code.", query: null };
    }
    const trimmedAgency = params.agency_code.trim();
    if (trimmedAgency.length > PROCEDURE_AGENCY_CODE_MAX_LENGTH) {
      return { valid: false, code: "INVALID_PROCEDURE_AGENCY_CODE", message: `agency_code max length is ${PROCEDURE_AGENCY_CODE_MAX_LENGTH}.`, query: null };
    }
    if (trimmedAgency.length > 0) query.agency_code = trimmedAgency;
  }
  if (params.category !== undefined && params.category !== null) {
    if (typeof params.category !== "string" || ASCII_CONTROL_RE.test(params.category)) {
      return { valid: false, code: "INVALID_PROCEDURE_CATEGORY", message: "Invalid category.", query: null };
    }
    const trimmedCat = params.category.trim();
    if (trimmedCat.length > PROCEDURE_CATEGORY_MAX_LENGTH) {
      return { valid: false, code: "INVALID_PROCEDURE_CATEGORY", message: `category max length is ${PROCEDURE_CATEGORY_MAX_LENGTH}.`, query: null };
    }
    if (trimmedCat.length > 0) query.category = trimmedCat;
  }
  const fullProcRes = parseOptionalBooleanParam(params.full_process, "full_process");
  if (!fullProcRes.valid) return { valid: false, code: "INVALID_PROCEDURE_PARAM", message: fullProcRes.message, query: null };
  if (fullProcRes.value !== undefined) query.full_process = fullProcRes.value;

  const pageRes = parseBoundedIntParam(params.page, { name: "page", min: 1, max: 1000 });
  if (!pageRes.valid) return { valid: false, code: "INVALID_PROCEDURE_PARAM", message: pageRes.message, query: null };
  if (pageRes.value !== undefined) query.page = pageRes.value;

  const pageSizeRes = parseBoundedIntParam(params.page_size, { name: "page_size", min: 1, max: 50 });
  if (!pageSizeRes.valid) return { valid: false, code: "INVALID_PROCEDURE_PARAM", message: pageSizeRes.message, query: null };
  if (pageSizeRes.value !== undefined) query.page_size = pageSizeRes.value;

  return { valid: true, code: "OK", message: null, query };
}

/**
 * Validate `GET /v1/law/procedures/{codeOrSlug}` path identifier and `as_of_date`.
 */
export function normalizeProcedureDetailOptions(codeOrSlug, options = {}) {
  const normalizedCode = normalizeProcedureCodeOrSlug(codeOrSlug);
  if (!normalizedCode) {
    return {
      valid: false,
      code: "INVALID_PROCEDURE_CODE_OR_SLUG",
      message:
        "codeOrSlug must be 1..200 safe ASCII chars ([A-Za-z0-9._-]), contain at least one alphanumeric char, and not contain '..'.",
      codeOrSlug: null,
      query: null,
    };
  }
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    return { valid: false, code: "INVALID_PROCEDURE_QUERY", message: "Options must be an object.", codeOrSlug: null, query: null };
  }
  const query = {};
  if (options.as_of_date !== undefined && options.as_of_date !== null && String(options.as_of_date).trim() !== "") {
    const isoDate = normalizeIsoDate(String(options.as_of_date));
    if (!isoDate) {
      return { valid: false, code: "INVALID_AS_OF_DATE", message: "as_of_date must be a valid calendar date.", codeOrSlug: null, query: null };
    }
    query.as_of_date = isoDate;
  }
  return { valid: true, code: "OK", message: null, codeOrSlug: normalizedCode, query };
}
