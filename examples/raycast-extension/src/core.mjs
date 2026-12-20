/**
 * Zero-dependency Node 22 ESM core for the DOS Legal Raycast Desktop Extension.
 *
 * Implements all 4 Raycast command backends against the canonical DOS Legal REST v1
 * OpenAPI contract (`https://api.dos.ai/v1/law`):
 *   - `search-laws`       -> POST /search
 *   - `search-precedents` -> GET /case-law & GET /case-law/{slug}
 *   - `check-vendor-risk` -> POST /risk/lookup & POST /risk/invoice-check
 *   - `verify-citation`   -> POST /citations/verify
 *
 * Security & Compliance Guarantees:
 *   - Strict HTTPS / loopback-only SSRF guard (`redirect: "error"`, blocks private/metadata IPs)
 *   - Secret redaction (`redactSecrets`) across all error messages & rendered outputs
 *   - Vietnamese MST (10-digit, 10-3 branch, 12-digit CCCD) validation before POST JSON calls
 *   - Official Supreme People's Court portal URL verification (`https://anle.toaan.gov.vn/`)
 *   - Fail-closed decisions: `decision: "HOLD"` on HIGH/CRITICAL risk or non-2xx errors;
 *     explicit refusal on `insufficient_evidence`
 *
 * @license Apache-2.0
 */

export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const ANLE_OFFICIAL_PREFIX = "https://anle.toaan.gov.vn/";

export const MAX_QUERY_CHARS = 1000;
export const MAX_CLAIM_CHARS = 4000;
export const MAX_DOC_NUMBER_CHARS = 128;
export const MAX_CASE_LAW_QUERY_CHARS = 300;
export const MAX_CASE_LAW_SLUG_CHARS = 160;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CASE_LAW_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MST_10_RE = /^\d{10}$/;
const MST_10_3_RE = /^\d{10}-\d{3}$/;
const CCCD_12_RE = /^\d{12}$/;

export const CASE_LAW_DOMAINS = Object.freeze([
  "dan-su",
  "hinh-su",
  "hanh-chinh",
  "kinh-doanh-thuong-mai",
  "lao-dong",
  "hon-nhan-gia-dinh",
  "dat-dai",
  "thue-tai-chinh",
  "khac",
]);

export const CASE_LAW_STATUSES = Object.freeze([
  "active",
  "superseded",
  "revoked",
]);

export const EFFECTIVENESS_LABELS = Object.freeze({
  effective: "Còn hiệu lực (Effective)",
  amended: "Sửa đổi một phần (Amended)",
  expired: "Hết hiệu lực (Expired)",
  not_yet_effective: "Chưa có hiệu lực (Not yet effective)",
});

export const CITATION_VERDICT_LABELS = Object.freeze({
  supported: "Hợp lệ / Supported",
  partially_supported: "Hỗ trợ một phần / Partially Supported",
  contradicted: "Mâu thuẫn / Contradicted",
  not_found: "Không tìm thấy / Not Found",
  expired: "Hết hiệu lực / Expired",
});

const ADVERSE_TAX_STATUS_CODES = new Set(["01", "03", "04", "05", "06"]);

const ADVERSE_NOTICE_TYPES = new Set([
  "tax_high_risk_invoice",
  "tax_abandoned_address",
  "tax_status_03_ceased",
  "tax_invoice_suspension",
  "tax_debt_public",
  "tax_exit_ban",
  "bhxh_delinquent",
  "procurement_ban",
  "food_safety_violation",
  "securities_sanction",
  "ecommerce_violation",
]);

const CRITICAL_INVOICE_VERDICTS = new Set([
  "issued_during_adverse_notice_window",
  "seller_not_found",
]);

const PLACEHOLDER_API_KEYS = new Set([
  "dos_sk_...",
  "your_api_key",
  "your-dos-api-key",
  "paste_your_dos_api_key",
  "changeme",
  "replace_me",
]);

const BLOCKED_METADATA_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "169.254.169.254",
  "fd00:ec2::254",
]);

/**
 * Redacts Bearer tokens, DOS API keys (`dos_sk_...`), auth headers, and any
 * caller-supplied secret literals from error strings and display text.
 *
 * @param {unknown} text
 * @param {string[]} [extraSecrets]
 * @returns {string}
 */
export function redactSecrets(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/((?:authorization|x-api-key)\s*[:=]\s*)(?!Bearer\b)[^\s"',;]+/gi, "$1[REDACTED]")
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]");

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
  return out;
}

/**
 * Returns true if hostname is a loopback address (`localhost`, `127.0.0.1`, `::1`).
 *
 * @param {string} hostname
 * @returns {boolean}
 */
function isLoopbackHost(hostname) {
  const lower = hostname.toLowerCase();
  return (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "[::1]"
  );
}

/**
 * Returns true if hostname is a private, link-local, carrier-grade NAT,
 * unspecified, or cloud-metadata IP/host that must be blocked for SSRF safety.
 *
 * @param {string} hostname
 * @returns {boolean}
 */
function isBlockedPrivateOrMetadataHost(hostname) {
  const raw = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (BLOCKED_METADATA_HOSTS.has(raw) || raw.endsWith(".internal") || raw.endsWith(".local")) {
    return true;
  }

  // IPv4 literal check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(raw);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = octets;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return raw !== "127.0.0.1"; // allow only exact 127.0.0.1 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / IMDS
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a >= 224) return true; // multicast/reserved
  }

  // IPv6 private / link-local / site-local / multicast / NAT64 / mapped & compatible IPv4 check
  if (raw.includes(":")) {
    if (raw === "::" || raw === "0:0:0:0:0:0:0:0") return true;
    if (/^fe[89ab][0-9a-f]:/.test(raw)) return true; // fe80::/10 link-local
    if (/^fe[cdef][0-9a-f]:/.test(raw)) return true; // fec0::/10 site-local
    if (/^ff[0-9a-f]{2}:/.test(raw)) return true; // ff00::/8 multicast
    if (/^f[cd][0-9a-f]{2}:/.test(raw)) return true; // fc00::/7 ULA
    if (raw.includes("::ffff:")) return true; // IPv4-mapped IPv6
    if (/^64:ff9b(?::1)?:/.test(raw)) return true; // NAT64 well-known & local prefix
    if (/^::[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(raw)) return true; // IPv4-compatible IPv6
  }

  return false;
}

/**
 * Validates and normalizes the DOS Legal API base URL under a strict SSRF guard:
 *   - HTTPS allowed for public hosts (and loopback for local dev)
 *   - Plain HTTP allowed ONLY for exact loopback hosts (`127.0.0.1`, `localhost`, `::1`)
 *   - Rejects embedded credentials, query strings, hash fragments, and private/metadata IPs
 *
 * @param {string} [rawUrl]
 * @returns {string} Normalized base URL without trailing slash
 */
export function assertAllowedBaseUrl(rawUrl) {
  const input =
    typeof rawUrl === "string" && rawUrl.trim().length > 0
      ? rawUrl.trim()
      : DEFAULT_BASE_URL;

  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error("Invalid baseUrl: must be a valid HTTPS URL (or loopback HTTP for local tests).");
  }

  if (parsed.username || parsed.password) {
    throw new Error("Invalid baseUrl: embedded credentials are not permitted.");
  }

  if (parsed.search || parsed.hash) {
    throw new Error("Invalid baseUrl: query strings and fragments are not permitted.");
  }

  const host = parsed.hostname.toLowerCase();
  const loopback = isLoopbackHost(host);

  if (parsed.protocol === "https:") {
    if (!loopback && isBlockedPrivateOrMetadataHost(host)) {
      throw new Error("Blocked baseUrl: private, link-local, and metadata hosts are not allowed.");
    }
  } else if (parsed.protocol === "http:") {
    if (!loopback) {
      throw new Error(
        "Blocked baseUrl: plain HTTP is only allowed for loopback hosts (127.0.0.1, localhost, ::1)."
      );
    }
  } else {
    throw new Error(`Blocked baseUrl protocol "${parsed.protocol}": only https: (or loopback http:) is allowed.`);
  }

  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
}

/**
 * Boolean helper for SSRF baseUrl validation.
 *
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isAllowedBaseUrl(rawUrl) {
  try {
    assertAllowedBaseUrl(rawUrl);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates that a Supreme People's Court Precedent `source_url` is strictly
 * hosted on the official `https://anle.toaan.gov.vn/` portal.
 *
 * @param {unknown} rawUrl
 * @returns {boolean}
 */
export function isOfficialAnLeUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.startsWith(ANLE_OFFICIAL_PREFIX)) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase() === "anle.toaan.gov.vn" &&
      !parsed.username &&
      !parsed.password &&
      (parsed.port === "" || parsed.port === "443")
    );
  } catch {
    return false;
  }
}

/**
 * Validates a DOS.AI API key from Raycast preferences without echoing secrets.
 *
 * @param {unknown} rawApiKey
 * @returns {string}
 */
export function assertValidApiKey(rawApiKey) {
  const key = typeof rawApiKey === "string" ? rawApiKey.trim() : "";
  if (!key) {
    throw new Error(
      "Missing DOS.AI API key. Open Raycast Preferences for DOS Legal Quick Lookup and set dosApiKey (get a key at https://luat.app/api-mcp)."
    );
  }
  if (
    PLACEHOLDER_API_KEYS.has(key.toLowerCase()) ||
    key.includes("...") ||
    /\s/.test(key)
  ) {
    throw new Error(
      "Invalid DOS.AI API key: replace the placeholder value with your real API key from https://luat.app/api-mcp."
    );
  }
  return key;
}

/**
 * Validates an ISO-8601 calendar date (`YYYY-MM-DD`).
 *
 * @param {unknown} rawDate
 * @param {string} [fieldName]
 * @returns {string}
 */
export function assertIsoDate(rawDate, fieldName = "date") {
  const value = typeof rawDate === "string" ? rawDate.trim() : "";
  if (!ISO_DATE_RE.test(value)) {
    throw new Error(`Invalid ${fieldName}: expected YYYY-MM-DD format.`);
  }
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new Error(`Invalid ${fieldName}: "${value}" is not a real calendar date.`);
  }
  return value;
}

/**
 * Validates a Vietnamese taxpayer code:
 *   - 10-digit Enterprise MST (`0101234567`)
 *   - 10-3 Branch MST (`0101234567-001`)
 *   - 12-digit Personal CCCD / Household Business tax ID (`001090012345`)
 *
 * @param {unknown} rawTaxCode
 * @returns {{ valid: true, normalized: string, kind: "enterprise_mst" | "branch_mst" | "personal_cccd" } | { valid: false, error: string }}
 */
export function validateVietnameseTaxCode(rawTaxCode) {
  const normalized = typeof rawTaxCode === "string" ? rawTaxCode.trim() : "";
  if (!normalized) {
    return {
      valid: false,
      error: "Tax code (MST/CCCD) is required.",
    };
  }
  if (MST_10_RE.test(normalized)) {
    return { valid: true, normalized, kind: "enterprise_mst" };
  }
  if (MST_10_3_RE.test(normalized)) {
    return { valid: true, normalized, kind: "branch_mst" };
  }
  if (CCCD_12_RE.test(normalized)) {
    return { valid: true, normalized, kind: "personal_cccd" };
  }
  return {
    valid: false,
    error:
      "Invalid Vietnamese MST/CCCD format. Expected 10-digit MST (e.g., 0101234567), 10-3 branch MST (e.g., 0101234567-001), or 12-digit CCCD (e.g., 001090012345).",
  };
}

/**
 * Escapes inline Markdown link brackets/parentheses to prevent injection in Raycast Detail views.
 *
 * @param {unknown} text
 * @returns {string}
 */
function escapeMarkdownText(text) {
  return String(text ?? "").replace(/([\\`*_{}[\]()#+\-.!|])/g, "\\$1");
}

/**
 * Formats a Vietnamese Dong amount cleanly for Markdown display.
 *
 * @param {number} amount
 * @returns {string}
 */
function formatVnd(amount) {
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    return "N/A";
  }
  return `${Math.round(amount).toLocaleString("en-US")} VND`;
}

/**
 * Low-level HTTP JSON client for canonical DOS Legal REST v1 endpoints.
 * Enforces SSRF guard, timeout, `redirect: "error"`, and secret redaction.
 *
 * @param {object} params
 * @param {string} params.baseUrl
 * @param {string} params.apiKey
 * @param {"GET" | "POST"} params.method
 * @param {string} params.path
 * @param {object} [params.body]
 * @param {number} [params.timeoutMs]
 * @param {typeof fetch} [params.fetchImpl]
 */
async function requestCanonicalJson({
  baseUrl,
  apiKey,
  method,
  path,
  body,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
}) {
  const safeBaseUrl = assertAllowedBaseUrl(baseUrl);
  const safeApiKey = assertValidApiKey(apiKey);
  const url = `${safeBaseUrl}${path}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = {
    Authorization: `Bearer ${safeApiKey}`,
    Accept: "application/json",
    "User-Agent": "dos-law-raycast-extension/0.28.0",
  };

  /** @type {RequestInit} */
  const init = {
    method,
    headers,
    redirect: "error",
    signal: controller.signal,
  };

  if (method === "POST") {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body ?? {});
  }

  try {
    const response = await fetchImpl(url, init);
    const rawText = await response.text();
    let data = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
    }

    if (!response.ok) {
      const serverMsg =
        (data && typeof data.message === "string" && data.message) ||
        (data && typeof data.error === "string" && data.error) ||
        rawText.slice(0, 240) ||
        `HTTP ${response.status}`;
      const errorCode =
        data && typeof data.code === "string" ? data.code : `HTTP_${response.status}`;
      return {
        ok: false,
        status: response.status,
        errorCode,
        errorMessage: redactSecrets(serverMsg, [safeApiKey]),
        data,
      };
    }

    if (data === null || typeof data !== "object") {
      return {
        ok: false,
        status: response.status,
        errorCode: "INVALID_JSON_RESPONSE",
        errorMessage: "DOS Legal API returned a non-JSON response.",
        data: null,
      };
    }

    return {
      ok: true,
      status: response.status,
      data,
    };
  } catch (err) {
    const msg =
      err && err.name === "AbortError"
        ? `Request timed out after ${timeoutMs}ms.`
        : err instanceof Error
          ? err.message
          : String(err);
    return {
      ok: false,
      status: 0,
      errorCode: err && err.name === "AbortError" ? "TIMEOUT" : "NETWORK_ERROR",
      errorMessage: redactSecrets(msg, [safeApiKey]),
      data: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

/* ============================================================================
 * Command 1: Search Vietnamese Laws (`POST /v1/law/search`)
 * ============================================================================ */

/**
 * Parses and sanitizes an external HTTPS URL for safe Markdown link interpolation.
 * Rejects non-HTTPS schemes, embedded credentials, and private/metadata hosts;
 * encodes parentheses so Markdown links cannot be broken.
 *
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
function sanitizeExternalHttpsUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (isBlockedPrivateOrMetadataHost(parsed.hostname)) return null;
    return parsed.href.replace(/\(/g, "%28").replace(/\)/g, "%29");
  } catch {
    return null;
  }
}

/**
 * Formats a single EvidenceItem into Raycast List item + Detail Markdown.
 *
 * @param {any} item
 * @param {string} queryAsOfDate
 */
export function formatLawEvidenceItem(item, queryAsOfDate) {
  const docNumber = String(item?.doc_number ?? "Unknown document");
  const title = item?.title ? String(item.title) : docNumber;
  const status = String(item?.effectiveness_at_date ?? "unknown");
  const statusLabel = EFFECTIVENESS_LABELS[status] ?? status;
  const tier = String(item?.quality_tier ?? "unknown").toUpperCase();
  const nodeUri = String(item?.node_uri ?? "");
  const excerpt = String(item?.excerpt ?? "").trim();
  const officialUrl = sanitizeExternalHttpsUrl(item?.official_url);

  const lines = [
    `# ${escapeMarkdownText(title)}`,
    "",
    `- **Document:** \`${docNumber}\``,
    `- **Canonical URI:** \`${nodeUri}\``,
    `- **Status (as of ${queryAsOfDate}):** ${statusLabel}`,
    `- **Quality Tier:** \`${tier}\``,
  ];

  if (item?.issuer) {
    lines.push(`- **Issuer:** ${escapeMarkdownText(item.issuer)}`);
  }
  if (item?.breadcrumb) {
    lines.push(`- **Breadcrumb:** ${escapeMarkdownText(item.breadcrumb)}`);
  }
  if (Array.isArray(item?.valid_range) && item.valid_range.length === 2) {
    lines.push(
      `- **Valid Range:** ${item.valid_range[0] ?? "N/A"} → ${item.valid_range[1] ?? "present"}`
    );
  }
  if (officialUrl) {
    lines.push(`- **Official Source:** [Open official portal](${officialUrl})`);
  }

  lines.push("", "## Statutory Excerpt", "", excerpt || "_No excerpt provided._");

  if (Array.isArray(item?.related_modifications) && item.related_modifications.length > 0) {
    lines.push("", "## Related Modifications", "");
    for (const mod of item.related_modifications) {
      lines.push(
        `- **${mod.relation_type}** by \`${mod.target_doc}\` (effective ${mod.effective_from})`
      );
    }
  }

  return {
    id: `${nodeUri || docNumber}::${item?.version_id ?? ""}`,
    title: docNumber,
    subtitle: item?.title ? String(item.title) : excerpt.slice(0, 80),
    accessories: [
      { text: status },
      { tag: tier },
    ],
    nodeUri,
    docNumber,
    effectivenessAtDate: status,
    qualityTier: String(item?.quality_tier ?? ""),
    officialUrl,
    detailMarkdown: lines.join("\n"),
  };
}

/**
 * Executes `search-laws` (`POST /search`).
 * Fail-closed when `confidence === "insufficient_evidence"` or evidence is empty.
 *
 * @param {{ dosApiKey: string, baseUrl?: string, timeoutMs?: number, fetchImpl?: typeof fetch }} prefs
 * @param {{
 *   query: string,
 *   as_of_date?: string,
 *   domains?: string[],
 *   min_tier?: "bronze" | "silver" | "gold",
 *   doc_type?: string,
 *   status?: "effective" | "amended" | "expired" | "not_yet_effective",
 *   issuer?: string,
 *   year?: number,
 *   search_in?: "all" | "number" | "title" | "content",
 *   scope?: "central" | "provincial" | "all",
 *   province?: string,
 *   limit?: number
 * }} input
 */
export async function searchLawsCommand(prefs, input) {
  const query = typeof input?.query === "string" ? input.query.trim() : "";
  if (!query || query.length > MAX_QUERY_CHARS) {
    throw new Error(`query must be between 1 and ${MAX_QUERY_CHARS} characters.`);
  }

  const payload = { query };
  if (input?.as_of_date) {
    payload.as_of_date = assertIsoDate(input.as_of_date, "as_of_date");
  }
  if (Array.isArray(input?.domains) && input.domains.length > 0) {
    payload.domains = input.domains.slice(0, 20).map(String);
  }
  if (input?.min_tier) payload.min_tier = input.min_tier;
  if (input?.doc_type) payload.doc_type = input.doc_type;
  if (input?.status) payload.status = input.status;
  if (input?.issuer) payload.issuer = String(input.issuer).trim().slice(0, 120);
  if (typeof input?.year === "number" && Number.isInteger(input.year)) {
    payload.year = input.year;
  }
  if (input?.search_in) payload.search_in = input.search_in;
  if (input?.scope) payload.scope = input.scope;
  if (input?.province) payload.province = String(input.province).trim().slice(0, 120);
  if (payload.scope === "central" && payload.province) {
    throw new Error("Cannot combine scope='central' with province.");
  }
  if (typeof input?.limit === "number") {
    payload.limit = Math.max(1, Math.min(50, Math.trunc(input.limit)));
  }

  const res = await requestCanonicalJson({
    baseUrl: prefs?.baseUrl,
    apiKey: prefs?.dosApiKey,
    method: "POST",
    path: "/search",
    body: payload,
    timeoutMs: prefs?.timeoutMs,
    fetchImpl: prefs?.fetchImpl,
  });

  if (!res.ok) {
    return {
      ok: false,
      decision: "HOLD",
      refused: true,
      confidence: "insufficient_evidence",
      errorCode: res.errorCode,
      errorMessage: res.errorMessage,
      items: [],
      warnings: [res.errorMessage],
      markdown: [
        "# Legal Search Unavailable (Fail-Closed)",
        "",
        `> **Error (\`${res.errorCode}\`):** ${res.errorMessage}`,
        "",
        "No legal guidance is returned when the API request fails.",
      ].join("\n"),
    };
  }

  const pack = res.data;
  const confidence = String(pack.confidence ?? "insufficient_evidence");
  const evidence = Array.isArray(pack.evidence) ? pack.evidence : [];
  const warnings = Array.isArray(pack.warnings)
    ? pack.warnings.map((w) => redactSecrets(w, [prefs?.dosApiKey]))
    : [];
  const queryAsOfDate = String(pack.query_as_of_date ?? payload.as_of_date ?? "");

  if (confidence === "insufficient_evidence" || evidence.length === 0) {
    return {
      ok: false,
      decision: "REFUSE",
      refused: true,
      confidence: "insufficient_evidence",
      queryAsOfDate,
      items: [],
      warnings,
      markdown: [
        "# Insufficient Legal Evidence (Fail-Closed Refusal)",
        "",
        `Query: \`${query}\`${queryAsOfDate ? ` (as of \`${queryAsOfDate}\`)` : ""}`,
        "",
        "The DOS Legal API returned **`insufficient_evidence`** (or zero matching statutory clauses).",
        "Per anti-hallucination policy, no ungrounded legal answer is displayed.",
        ...(warnings.length > 0
          ? ["", "## Warnings", ...warnings.map((w) => `- ${w}`)]
          : []),
      ].join("\n"),
    };
  }

  const items = evidence.map((item) => formatLawEvidenceItem(item, queryAsOfDate));
  return {
    ok: true,
    decision: "ALLOW",
    refused: false,
    confidence,
    queryAsOfDate,
    items,
    warnings,
    markdown: items[0].detailMarkdown,
  };
}

/* ============================================================================
 * Command 2: Search & Inspect Supreme Court Precedents (`GET /v1/law/case-law`)
 * ============================================================================ */

/**
 * Formats a `CaseLawPrecedentSummary` for Raycast List + Detail Markdown.
 * Enforces `https://anle.toaan.gov.vn/` official URL verification.
 *
 * @param {any} item
 */
export function formatPrecedentSummaryItem(item) {
  const slug = String(item?.slug ?? "");
  const precedentNumber = String(item?.precedent_number ?? "Án lệ");
  const title = String(item?.title ?? precedentNumber);
  const status = String(item?.status ?? "unknown");
  const domain = String(item?.domain_slug ?? "khac");
  const sourceUrlValid = isOfficialAnLeUrl(item?.source_url);
  const officialUrl = sourceUrlValid ? item.source_url : null;

  const lines = [
    `# ${escapeMarkdownText(precedentNumber)}: ${escapeMarkdownText(title)}`,
    "",
    `- **Status:** \`${status}\``,
    `- **Domain:** \`${domain}\``,
    `- **Decision Number:** ${item?.decision_number ? `\`${item.decision_number}\`` : "N/A"}`,
    `- **Promulgated / Effective:** ${item?.promulgated_date ?? "N/A"} / ${item?.effective_date ?? "N/A"}`,
    `- **Linked Statutory Bases:** ${item?.linked_legal_basis_count ?? 0} / ${item?.legal_basis_count ?? 0}`,
    officialUrl
      ? `- **Official Portal (TANDTC):** [anle.toaan.gov.vn](${officialUrl})`
      : "- **Official Portal (TANDTC):** _Unverified URL omitted (must start with `https://anle.toaan.gov.vn/`)_",
    "",
    "## Legal Issue (Khái quát nội dung án lệ)",
    "",
    String(item?.legal_issue ?? "_Not provided._"),
    "",
    "## Situation Summary (Tình huống án lệ)",
    "",
    String(item?.situation_summary ?? "_Not provided._"),
    "",
    "## Legal Solution (Giải pháp pháp lý)",
    "",
    String(item?.legal_solution ?? "_Not provided._"),
  ];

  return {
    id: String(item?.id ?? slug),
    slug,
    precedentNumber,
    title: precedentNumber,
    subtitle: title,
    status,
    domain,
    officialUrl,
    sourceUrlVerified: sourceUrlValid,
    accessories: [{ text: domain }, { tag: status }],
    detailMarkdown: lines.join("\n"),
  };
}

/**
 * Formats a `CaseLawPrecedentDetail` into rich Raycast Detail Markdown.
 *
 * @param {any} detail
 */
export function formatPrecedentDetailMarkdown(detail) {
  const summary = formatPrecedentSummaryItem(detail);
  const lines = [summary.detailMarkdown];

  if (Array.isArray(detail?.legal_bases) && detail.legal_bases.length > 0) {
    lines.push("", "## Statutory Legal Bases (Căn cứ pháp lý)", "");
    for (const basis of detail.legal_bases) {
      const uriNote = basis.node_uri || basis.doc_uri ? ` (\`${basis.node_uri || basis.doc_uri}\`)` : "";
      lines.push(`- ${escapeMarkdownText(basis.citation_text)}${uriNote}`);
    }
  }

  if (typeof detail?.full_text === "string" && detail.full_text.trim()) {
    lines.push("", "## Full Precedent Text", "", detail.full_text.trim());
  }

  return {
    ...summary,
    legalBases: Array.isArray(detail?.legal_bases) ? detail.legal_bases : [],
    fullText: String(detail?.full_text ?? ""),
    detailMarkdown: lines.join("\n"),
  };
}

/**
 * Executes `search-precedents` list query (`GET /case-law`).
 *
 * @param {{ dosApiKey: string, baseUrl?: string, timeoutMs?: number, fetchImpl?: typeof fetch }} prefs
 * @param {{ q?: string, domain?: string, status?: string, year?: number, doc_uri?: string, page?: number, limit?: number }} [input]
 */
export async function searchPrecedentsCommand(prefs, input = {}) {
  const params = new URLSearchParams();

  if (typeof input.q === "string" && input.q.trim()) {
    const q = input.q.trim();
    if (q.length > MAX_CASE_LAW_QUERY_CHARS) {
      throw new Error(`Precedent search query q must be <= ${MAX_CASE_LAW_QUERY_CHARS} characters.`);
    }
    params.set("q", q);
  }
  if (input.domain) {
    if (!CASE_LAW_DOMAINS.includes(input.domain)) {
      throw new Error(`Invalid case-law domain "${input.domain}".`);
    }
    params.set("domain", input.domain);
  }
  if (input.status) {
    if (!CASE_LAW_STATUSES.includes(input.status)) {
      throw new Error(`Invalid case-law status "${input.status}".`);
    }
    params.set("status", input.status);
  }
  if (input.year !== undefined && input.year !== null && input.year !== "") {
    const yearNum = Number(input.year);
    if (!Number.isInteger(yearNum) || yearNum < 2000 || yearNum > 2100) {
      throw new Error("Case-law year must be an integer between 2000 and 2100.");
    }
    params.set("year", String(yearNum));
  }
  if (typeof input.doc_uri === "string" && input.doc_uri.trim()) {
    params.set("doc_uri", input.doc_uri.trim());
  }
  if (input.page !== undefined) {
    const pageNum = Math.max(1, Math.min(200, Math.trunc(Number(input.page) || 1)));
    params.set("page", String(pageNum));
  }
  if (input.limit !== undefined) {
    const limitNum = Math.max(1, Math.min(50, Math.trunc(Number(input.limit) || 20)));
    params.set("limit", String(limitNum));
  }

  const qs = params.toString();
  const res = await requestCanonicalJson({
    baseUrl: prefs?.baseUrl,
    apiKey: prefs?.dosApiKey,
    method: "GET",
    path: qs ? `/case-law?${qs}` : "/case-law",
    timeoutMs: prefs?.timeoutMs,
    fetchImpl: prefs?.fetchImpl,
  });

  if (!res.ok) {
    return {
      ok: false,
      errorCode: res.errorCode,
      errorMessage: res.errorMessage,
      total: 0,
      items: [],
      markdown: `# Precedents Search Failed\n\n> **Error (\`${res.errorCode}\`):** ${res.errorMessage}`,
    };
  }

  const rawItems = Array.isArray(res.data.items) ? res.data.items : [];
  const items = rawItems.map(formatPrecedentSummaryItem);
  return {
    ok: true,
    total: Number(res.data.total ?? items.length),
    page: Number(res.data.page ?? 1),
    limit: Number(res.data.limit ?? 20),
    facets: res.data.facets ?? null,
    items,
  };
}

/**
 * Fetches full Supreme Court Precedent detail by slug (`GET /case-law/{slug}`).
 *
 * @param {{ dosApiKey: string, baseUrl?: string, timeoutMs?: number, fetchImpl?: typeof fetch }} prefs
 * @param {string} rawSlug
 */
export async function getPrecedentDetailCommand(prefs, rawSlug) {
  const slug = typeof rawSlug === "string" ? rawSlug.trim() : "";
  if (!slug || slug.length > MAX_CASE_LAW_SLUG_CHARS || !CASE_LAW_SLUG_RE.test(slug)) {
    throw new Error(
      "Invalid precedent slug: expected lowercase kebab-case ASCII (e.g., an-le-so-01-2016-al)."
    );
  }

  const res = await requestCanonicalJson({
    baseUrl: prefs?.baseUrl,
    apiKey: prefs?.dosApiKey,
    method: "GET",
    path: `/case-law/${encodeURIComponent(slug)}`,
    timeoutMs: prefs?.timeoutMs,
    fetchImpl: prefs?.fetchImpl,
  });

  if (!res.ok) {
    return {
      ok: false,
      errorCode: res.errorCode,
      errorMessage: res.errorMessage,
      detail: null,
      markdown: `# Precedent Detail Unavailable\n\n> **Error (\`${res.errorCode}\`):** ${res.errorMessage}`,
    };
  }

  const formatted = formatPrecedentDetailMarkdown(res.data);
  return {
    ok: true,
    detail: formatted,
    markdown: formatted.detailMarkdown,
  };
}

/* ============================================================================
 * Command 3: Check Vendor & Invoice Risk (`POST /risk/lookup` & `/risk/invoice-check`)
 * ============================================================================ */

/**
 * Deterministic fail-closed risk classifier for Vietnamese MST & e-invoice checks.
 * Any HIGH or CRITICAL risk produces `decision: "HOLD"`.
 *
 * @param {any} riskLookup
 * @param {any} [invoiceCheck]
 * @returns {{ riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL", decision: "ALLOW" | "REVIEW" | "HOLD", reasons: string[] }}
 */
export function classifyVendorRisk(riskLookup, invoiceCheck = null) {
  const reasons = [];
  let severity = 0; // 0=LOW, 1=MEDIUM, 2=HIGH, 3=CRITICAL

  const escalate = (level, reason) => {
    if (level > severity) severity = level;
    reasons.push(reason);
  };

  const overallStatus = riskLookup?.overall_status;
  const profile = riskLookup?.entity_profile ?? {};
  const taxStatusCode = profile?.tax_status_code;
  const confirmedSignals = Array.isArray(riskLookup?.confirmed_signals)
    ? riskLookup.confirmed_signals
    : [];
  const upcomingNotices = Array.isArray(riskLookup?.upcoming_notices)
    ? riskLookup.upcoming_notices
    : [];
  const fuzzyCandidates = Array.isArray(riskLookup?.fuzzy_candidates)
    ? riskLookup.fuzzy_candidates
    : [];

  if (
    overallStatus === "adverse_bulletin_recorded" ||
    overallStatus === "tax_status_abnormal" ||
    overallStatus === "not_found"
  ) {
    escalate(3, `Overall business risk status is "${overallStatus}".`);
  } else if (overallStatus !== "no_adverse_record") {
    escalate(2, `Taxpayer status is unverified or unrecognized ("${overallStatus ?? "missing"}").`);
  }

  if (ADVERSE_TAX_STATUS_CODES.has(taxStatusCode)) {
    escalate(
      3,
      `Abnormal taxpayer status code "${taxStatusCode}" (${profile?.tax_status_verbatim ?? "adverse"}).`
    );
  } else if (taxStatusCode !== "00") {
    escalate(2, `Unrecognized or unverified taxpayer status code "${taxStatusCode ?? "missing"}".`);
  }

  if (profile?.degraded === true) {
    escalate(2, "Taxpayer lookup provider returned degraded/stale data.");
  }

  for (const signal of confirmedSignals) {
    if (signal?.is_active && ADVERSE_NOTICE_TYPES.has(signal.notice_type)) {
      escalate(
        3,
        `Active adverse notice: ${signal.notice_type} (${signal.notice_number ?? "unnumbered"}).`
      );
    }
  }

  if (upcomingNotices.length > 0) {
    escalate(1, `${upcomingNotices.length} upcoming adverse notice(s) scheduled.`);
  }
  if (fuzzyCandidates.length > 0) {
    escalate(1, `${fuzzyCandidates.length} fuzzy match candidate(s) require manual review.`);
  }

  if (invoiceCheck) {
    const verdict = invoiceCheck.temporal_verdict;
    if (CRITICAL_INVOICE_VERDICTS.has(verdict)) {
      escalate(3, `Invoice temporal verdict is "${verdict}".`);
    } else if (verdict === "issued_before_notice") {
      escalate(1, "Invoice issued before subsequent adverse notice; explanatory dossier recommended.");
    } else if (verdict !== "no_notice_recorded_verify_directly") {
      escalate(
        2,
        `Invoice temporal verdict requires hold (unverified or unrecognized): "${verdict ?? "missing"}".`
      );
    }

    const regime = invoiceCheck.applicable_regime;
    if (regime && regime.gate4_approved === false) {
      escalate(2, "Applicable invoice regime is not Gate-4 human-approved.");
    } else if (
      regime &&
      (regime.cashless_proof_required === "mandatory" ||
        regime.cashless_proof_required === "conditional_on_same_day_total")
    ) {
      escalate(
        1,
        `Cashless payment proof requirement: ${regime.cashless_proof_required} (threshold ${formatVnd(regime.cashless_threshold_vnd)}).`
      );
    }
  }

  if (severity >= 3) {
    return { riskLevel: "CRITICAL", decision: "HOLD", reasons };
  }
  if (severity === 2) {
    return { riskLevel: "HIGH", decision: "HOLD", reasons };
  }
  if (severity === 1) {
    return { riskLevel: "MEDIUM", decision: "REVIEW", reasons };
  }
  return {
    riskLevel: "LOW",
    decision: "ALLOW",
    reasons: ["No active adverse tax/business risk bulletins recorded; verify directly on official portals."],
  };
}

/**
 * Formats vendor risk lookup + optional invoice check into Raycast Detail Markdown.
 *
 * @param {any} riskLookup
 * @param {any} invoiceCheck
 * @param {{ riskLevel: string, decision: string, reasons: string[] }} classification
 */
export function formatVendorRiskMarkdown(riskLookup, invoiceCheck, classification) {
  const profile = riskLookup?.entity_profile ?? {};
  const lines = [
    `# Vendor Risk: \`${riskLookup?.tax_code ?? "N/A"}\` — **${classification.decision}** (${classification.riskLevel})`,
    "",
    `- **Decision:** \`${classification.decision}\` (Risk Level: \`${classification.riskLevel}\`)`,
    `- **Overall Status:** \`${riskLookup?.overall_status ?? "unknown"}\``,
    `- **Entity Name:** ${escapeMarkdownText(profile.official_name ?? "N/A")}`,
    `- **Entity Kind:** \`${profile.entity_kind ?? "unknown"}\``,
    `- **Tax Status:** \`${profile.tax_status_code ?? "unknown"}\` — ${escapeMarkdownText(profile.tax_status_verbatim ?? "N/A")}`,
    `- **Tax Department:** ${escapeMarkdownText(profile.tax_department ?? "N/A")}`,
    `- **Address:** ${escapeMarkdownText(profile.official_address ?? "N/A")}`,
    "",
    "## Risk Assessment Reasons",
    "",
    ...classification.reasons.map((r) => `- ${r}`),
  ];

  const signals = Array.isArray(riskLookup?.confirmed_signals) ? riskLookup.confirmed_signals : [];
  if (signals.length > 0) {
    lines.push("", "## Confirmed Adverse Signals", "");
    for (const s of signals) {
      lines.push(
        `- **${s.notice_type}** (\`${s.notice_number}\`, ${s.notice_date}) — ${escapeMarkdownText(s.status_summary_verbatim)} [${s.is_active ? "ACTIVE" : "INACTIVE"}]`
      );
    }
  }

  if (invoiceCheck) {
    lines.push(
      "",
      "## Point-in-Time E-Invoice Check",
      "",
      `- **Invoice Date:** \`${invoiceCheck.invoice_date}\``,
      `- **Temporal Verdict:** \`${invoiceCheck.temporal_verdict}\``
    );
    if (invoiceCheck.applicable_regime) {
      const r = invoiceCheck.applicable_regime;
      lines.push(
        `- **Applicable Regime:** ${escapeMarkdownText(r.regime_label)} (Gate-4 approved: \`${r.gate4_approved}\`)`,
        `- **Cashless Threshold:** ${r.cashless_threshold_vnd != null ? formatVnd(r.cashless_threshold_vnd) : "N/A"} (\`${r.cashless_proof_required ?? "N/A"}\`)`
      );
    }
    if (
      Array.isArray(invoiceCheck.explanatory_dossier_checklist) &&
      invoiceCheck.explanatory_dossier_checklist.length > 0
    ) {
      lines.push("", "### Explanatory Dossier Checklist", "");
      for (const item of invoiceCheck.explanatory_dossier_checklist) {
        lines.push(
          `- **[${String(item.required_level).toUpperCase()}]** ${escapeMarkdownText(item.title_vi)} — ${escapeMarkdownText(item.notes_vi)}`
        );
      }
    }
  }

  const links = riskLookup?.official_deep_links;
  if (links && typeof links === "object") {
    lines.push("", "## Official Portal Deep Links", "");
    for (const [label, href] of Object.entries(links)) {
      const safeHref = sanitizeExternalHttpsUrl(href);
      if (safeHref) {
        lines.push(`- [${escapeMarkdownText(label)}](${safeHref})`);
      }
    }
  }

  const disclaimers = Array.isArray(riskLookup?.coverage_disclaimers)
    ? riskLookup.coverage_disclaimers
    : [];
  if (disclaimers.length > 0) {
    lines.push("", "## Coverage Disclaimers", "");
    for (const d of disclaimers) {
      lines.push(`- ${d}`);
    }
  }

  return lines.join("\n");
}

/**
 * Executes `check-vendor-risk` (`POST /risk/lookup` and optionally `POST /risk/invoice-check`).
 * Always sends MST/CCCD in POST JSON body (never in URL query string).
 * Fail-closed (`decision: "HOLD"`) on HIGH/CRITICAL risk or non-2xx HTTP/network errors.
 *
 * @param {{ dosApiKey: string, baseUrl?: string, timeoutMs?: number, fetchImpl?: typeof fetch }} prefs
 * @param {{
 *   tax_code: string,
 *   include_industries?: boolean,
 *   include_fuzzy_matches?: boolean,
 *   force_refresh?: boolean,
 *   invoice_date?: string,
 *   invoice_amount_vnd?: number,
 *   same_day_total_vnd?: number,
 *   invoice_type?: "vat_einvoice" | "sales_einvoice" | "pos_cash_register"
 * }} input
 */
export async function checkVendorRiskCommand(prefs, input) {
  const taxValidation = validateVietnameseTaxCode(input?.tax_code);
  if (!taxValidation.valid) {
    throw new Error(taxValidation.error);
  }

  const taxCode = taxValidation.normalized;
  const hasInvoiceDate =
    typeof input?.invoice_date === "string" && input.invoice_date.trim().length > 0;

  let invoicePayload = null;
  if (hasInvoiceDate) {
    const invoiceDate = assertIsoDate(input.invoice_date, "invoice_date");
    invoicePayload = {
      tax_code: taxCode,
      invoice_date: invoiceDate,
    };
    if (input?.invoice_amount_vnd !== undefined && input?.invoice_amount_vnd !== null) {
      const amt = Number(input.invoice_amount_vnd);
      if (!Number.isFinite(amt) || amt < 0) {
        throw new Error("invoice_amount_vnd must be a non-negative finite number.");
      }
      invoicePayload.invoice_amount_vnd = amt;
    }
    if (input?.same_day_total_vnd !== undefined && input?.same_day_total_vnd !== null) {
      const total = Number(input.same_day_total_vnd);
      if (!Number.isFinite(total) || total < 0) {
        throw new Error("same_day_total_vnd must be a non-negative finite number.");
      }
      invoicePayload.same_day_total_vnd = total;
    }
    if (input?.invoice_type) {
      invoicePayload.invoice_type = input.invoice_type;
    }
  }

  const lookupPayload = {
    tax_code: taxCode,
    include_industries: Boolean(input?.include_industries),
    include_fuzzy_matches: Boolean(input?.include_fuzzy_matches),
    force_refresh: Boolean(input?.force_refresh),
  };

  const lookupRes = await requestCanonicalJson({
    baseUrl: prefs?.baseUrl,
    apiKey: prefs?.dosApiKey,
    method: "POST",
    path: "/risk/lookup",
    body: lookupPayload,
    timeoutMs: prefs?.timeoutMs,
    fetchImpl: prefs?.fetchImpl,
  });

  if (!lookupRes.ok) {
    return {
      ok: false,
      taxCode,
      taxCodeKind: taxValidation.kind,
      riskLevel: "HIGH",
      decision: "HOLD",
      errorCode: lookupRes.errorCode,
      errorMessage: lookupRes.errorMessage,
      reasons: [`Fail-closed HOLD: /risk/lookup failed (${lookupRes.errorCode}).`],
      markdown: [
        `# Vendor Risk Check Failed — **HOLD** (\`${taxCode}\`)`,
        "",
        `> **Error (\`${lookupRes.errorCode}\`):** ${lookupRes.errorMessage}`,
        "",
        "Fail-closed policy: do **NOT** approve vendor onboarding or invoice disbursement until tax-ID risk is verified.",
      ].join("\n"),
    };
  }

  let invoiceData = null;
  if (invoicePayload) {
    const invRes = await requestCanonicalJson({
      baseUrl: prefs?.baseUrl,
      apiKey: prefs?.dosApiKey,
      method: "POST",
      path: "/risk/invoice-check",
      body: invoicePayload,
      timeoutMs: prefs?.timeoutMs,
      fetchImpl: prefs?.fetchImpl,
    });

    if (!invRes.ok) {
      return {
        ok: false,
        taxCode,
        taxCodeKind: taxValidation.kind,
        riskLevel: "HIGH",
        decision: "HOLD",
        errorCode: invRes.errorCode,
        errorMessage: invRes.errorMessage,
        reasons: [`Fail-closed HOLD: /risk/invoice-check failed (${invRes.errorCode}).`],
        markdown: [
          `# Invoice Vendor Check Failed — **HOLD** (\`${taxCode}\`)`,
          "",
          `> **Error (\`${invRes.errorCode}\`):** ${invRes.errorMessage}`,
          "",
          "Fail-closed policy: hold invoice disbursement until point-in-time vendor verification succeeds.",
        ].join("\n"),
      };
    }
    invoiceData = invRes.data;
  }

  const classification = classifyVendorRisk(lookupRes.data, invoiceData);
  const markdown = formatVendorRiskMarkdown(lookupRes.data, invoiceData, classification);

  return {
    ok: true,
    taxCode,
    taxCodeKind: taxValidation.kind,
    riskLevel: classification.riskLevel,
    decision: classification.decision,
    reasons: classification.reasons,
    riskLookup: lookupRes.data,
    invoiceCheck: invoiceData,
    markdown,
  };
}

/* ============================================================================
 * Command 4: Verify Legal Citation (`POST /v1/law/citations/verify`)
 * ============================================================================ */

/**
 * Executes `verify-citation` (`POST /citations/verify`).
 * Fail-closed when `evidence_pack.confidence === "insufficient_evidence"` or request fails.
 *
 * @param {{ dosApiKey: string, baseUrl?: string, timeoutMs?: number, fetchImpl?: typeof fetch }} prefs
 * @param {{
 *   claim_text: string,
 *   cited_doc_number: string,
 *   cited_article?: string,
 *   as_of_date?: string
 * }} input
 */
export async function verifyCitationCommand(prefs, input) {
  const claimText = typeof input?.claim_text === "string" ? input.claim_text.trim() : "";
  const citedDocNumber =
    typeof input?.cited_doc_number === "string" ? input.cited_doc_number.trim() : "";

  if (!claimText || claimText.length > MAX_CLAIM_CHARS) {
    throw new Error(`claim_text must be between 1 and ${MAX_CLAIM_CHARS} characters.`);
  }
  if (!citedDocNumber || citedDocNumber.length > MAX_DOC_NUMBER_CHARS) {
    throw new Error(`cited_doc_number must be between 1 and ${MAX_DOC_NUMBER_CHARS} characters.`);
  }

  const payload = {
    claim_text: claimText,
    cited_doc_number: citedDocNumber,
  };

  if (typeof input?.cited_article === "string" && input.cited_article.trim()) {
    const art = input.cited_article.trim();
    if (art.length > MAX_DOC_NUMBER_CHARS) {
      throw new Error(`cited_article must be <= ${MAX_DOC_NUMBER_CHARS} characters.`);
    }
    payload.cited_article = art;
  }

  if (input?.as_of_date) {
    payload.as_of_date = assertIsoDate(input.as_of_date, "as_of_date");
  }

  const res = await requestCanonicalJson({
    baseUrl: prefs?.baseUrl,
    apiKey: prefs?.dosApiKey,
    method: "POST",
    path: "/citations/verify",
    body: payload,
    timeoutMs: prefs?.timeoutMs,
    fetchImpl: prefs?.fetchImpl,
  });

  if (!res.ok) {
    return {
      ok: false,
      decision: "HOLD",
      refused: true,
      verdict: "unverified",
      confidence: "insufficient_evidence",
      errorCode: res.errorCode,
      errorMessage: res.errorMessage,
      markdown: [
        "# Citation Verification Failed — **HOLD**",
        "",
        `> **Error (\`${res.errorCode}\`):** ${res.errorMessage}`,
        "",
        "Fail-closed policy: do not rely on an unverified legal citation.",
      ].join("\n"),
    };
  }

  const data = res.data;
  const pack = data?.evidence_pack ?? {};
  const confidence = String(pack.confidence ?? "insufficient_evidence");
  const verdict = String(data?.verdict ?? "not_found");
  const citationExists = Boolean(data?.citation_exists);
  const effectiveOnDate =
    data?.effective_on_date === null || data?.effective_on_date === undefined
      ? null
      : Boolean(data.effective_on_date);
  const evidence = Array.isArray(pack.evidence) ? pack.evidence : [];
  const warnings = Array.isArray(pack.warnings)
    ? pack.warnings.map((w) => redactSecrets(w, [prefs?.dosApiKey]))
    : [];

  if (confidence === "insufficient_evidence" || (verdict === "supported" && evidence.length === 0)) {
    return {
      ok: false,
      decision: "REFUSE",
      refused: true,
      verdict,
      citationExists,
      effectiveOnDate,
      confidence: evidence.length === 0 ? "insufficient_evidence" : confidence,
      warnings,
      items: [],
      markdown: [
        "# Citation Verification Refused (`insufficient_evidence`)",
        "",
        `- **Cited Document:** \`${citedDocNumber}\`${payload.cited_article ? ` (${payload.cited_article})` : ""}`,
        `- **Raw Verdict:** \`${verdict}\``,
        "",
        "Fail-closed policy: insufficient primary statutory evidence to verify this claim.",
        ...(warnings.length > 0
          ? ["", "## Warnings", ...warnings.map((w) => `- ${w}`)]
          : []),
      ].join("\n"),
    };
  }

  const verdictLabel = CITATION_VERDICT_LABELS[verdict] ?? verdict;
  const decision =
    verdict === "supported" && citationExists && effectiveOnDate !== false
      ? "ALLOW"
      : verdict === "partially_supported"
        ? "REVIEW"
        : "HOLD";

  const items = evidence.map((e) =>
    formatLawEvidenceItem(e, String(pack.query_as_of_date ?? payload.as_of_date ?? ""))
  );

  const lines = [
    `# Citation Verification: **${verdictLabel}** (\`${decision}\`)`,
    "",
    `- **Cited Document:** \`${citedDocNumber}\`${payload.cited_article ? ` — ${escapeMarkdownText(payload.cited_article)}` : ""}`,
    `- **Citation Exists:** \`${citationExists}\``,
    `- **Effective on Date:** \`${effectiveOnDate === null ? "unknown" : String(effectiveOnDate)}\``,
    `- **Evidence Confidence:** \`${confidence}\``,
    "",
    "## Claim Checked",
    "",
    `> ${claimText}`,
  ];

  if (items.length > 0) {
    lines.push("", "## Supporting Statutory Evidence", "");
    for (const item of items) {
      lines.push(`- **${item.docNumber}** (\`${item.nodeUri}\`, ${item.effectivenessAtDate})`);
    }
  }

  if (warnings.length > 0) {
    lines.push("", "## Warnings", "", ...warnings.map((w) => `- ${w}`));
  }

  return {
    ok: true,
    decision,
    refused: false,
    verdict,
    citationExists,
    effectiveOnDate,
    confidence,
    warnings,
    items,
    markdown: lines.join("\n"),
  };
}
