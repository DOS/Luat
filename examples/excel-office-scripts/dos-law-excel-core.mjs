/**
 * Zero-dependency Node-testable core logic for DOS Legal Excel Office Scripts.
 * Mirrors payload building, Canonical URI validation, citation parsing,
 * Vietnamese effectiveness/verdict label mapping, formula-injection escaping,
 * and REST v1 execution against https://api.dos.ai/v1/law (or loopback test URLs).
 *
 * @license Apache-2.0
 */

export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
export const DEFAULT_TIMEOUT_MS = 15000;
export const MAX_QUERY_CHARS = 1000;
export const MAX_CLAIM_CHARS = 4000;
export const MAX_DOC_NUMBER_CHARS = 128;
export const MAX_DOMAINS = 20;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CANONICAL_URI_RE =
  /^vn\/(?:hp|bl|luat|nq|pl|l|nd|qd|tt|ttlt|ct|vbhn|cv|tb|khac)\/(?:19|20|21)\d{2}\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\/(?:part|ch|sec|art|cl|pt|app)-[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const SEGMENT_DEPTH = {
  part: 1,
  app: 1,
  ch: 2,
  sec: 3,
  art: 4,
  cl: 5,
  pt: 6,
};
const SEGMENT_RE = /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;

export const EFFECTIVENESS_STATUS_VI = Object.freeze({
  effective: "Còn hiệu lực",
  amended: "Sửa đổi một phần",
  expired: "Hết hiệu lực",
  not_yet_effective: "Chưa có hiệu lực",
});

export const VERDICT_LABELS_VI = Object.freeze({
  supported: "Hợp lệ (Có căn cứ)",
  partially_supported: "Hỗ trợ một phần (Cần kiểm tra thêm)",
  contradicted: "Mâu thuẫn với văn bản gốc",
  not_found: "Không tìm thấy căn cứ",
  expired: "Hết hiệu lực tại mốc ngày tra cứu",
});

const PLACEHOLDER_API_KEYS = new Set([
  "dos_sk_...",
  "your_api_key",
  "your-dos-api-key",
  "paste_your_dos_api_key",
  "changeme",
]);

/**
 * Redacts API keys and Bearer tokens from error strings or spreadsheet output.
 */
export function sanitizeSecrets(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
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
 * Prevents spreadsheet formula injection when writing external strings to cells.
 */
export function escapeSpreadsheetFormula(value) {
  const str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

/**
 * Returns true if the base URL is HTTPS or a local loopback HTTP test server without credentials.
 */
export function isAllowedBaseUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  if (parsed.protocol === "https:") {
    return true;
  }
  if (parsed.protocol === "http:") {
    const host = parsed.hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  }
  return false;
}

/**
 * Validates a runtime DOS API key without embedding or logging secrets.
 */
export function validateApiKey(apiKey) {
  const clean = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!clean) {
    return {
      ok: false,
      message:
        "Thiếu API key: Vui lòng truyền tham số apiKey (hoặc cấu hình Secure Input trong Power Automate). Lấy khóa tại https://app.dos.ai.",
    };
  }
  if (
    PLACEHOLDER_API_KEYS.has(clean.toLowerCase()) ||
    clean.includes("...") ||
    /\s/.test(clean)
  ) {
    return {
      ok: false,
      message:
        "API key không hợp lệ: Vui lòng thay giá trị mẫu bằng khóa dos_sk_... thực tế từ https://app.dos.ai.",
    };
  }
  return { ok: true, value: clean };
}

/**
 * Returns today's YYYY-MM-DD date string in Asia/Ho_Chi_Minh timezone.
 */
export function getTodayIsoDate(timeZone = "Asia/Ho_Chi_Minh") {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/**
 * Validates an ISO-8601 YYYY-MM-DD calendar date.
 */
export function validateAsOfDate(rawDate, options = {}) {
  const { allowEmpty = false, defaultToToday = false, today } = options;
  const text = rawDate === null || rawDate === undefined ? "" : String(rawDate).trim();

  if (!text) {
    if (defaultToToday) {
      return { ok: true, value: today || getTodayIsoDate() };
    }
    if (allowEmpty) {
      return { ok: true, value: "" };
    }
    return {
      ok: false,
      message: "Thiếu ngày hiệu lực as_of_date: Vui lòng nhập theo định dạng YYYY-MM-DD (vd: 2026-07-01).",
    };
  }

  if (!ISO_DATE_RE.test(text)) {
    return {
      ok: false,
      message: `Ngày không đúng định dạng YYYY-MM-DD ("${text}"). Ví dụ hợp lệ: 2026-07-01.`,
    };
  }

  const [yStr, mStr, dStr] = text.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const dt = new Date(Date.UTC(year, month - 1, day));
  const validCalendarDate =
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day;

  if (!validCalendarDate) {
    return {
      ok: false,
      message: `Ngày lịch không tồn tại ("${text}"). Vui lòng kiểm tra lại định dạng YYYY-MM-DD.`,
    };
  }

  return { ok: true, value: text };
}

/**
 * Checks Canonical ELI/AKN URI grammar, length (8..256), and strictly increasing segment depths.
 */
export function isCanonicalUri(value) {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length < 8 || trimmed.length > 256 || !CANONICAL_URI_RE.test(trimmed)) {
    return false;
  }
  const segments = trimmed.split("/").slice(4);
  let lastDepth = 0;
  for (const seg of segments) {
    const match = seg.match(SEGMENT_RE);
    if (!match) {
      return false;
    }
    const depth = SEGMENT_DEPTH[match[1]];
    if (!depth || depth <= lastDepth) {
      return false;
    }
    lastDepth = depth;
  }
  return true;
}

/**
 * Parses a Vietnamese citation string into cited_doc_number, cited_article, and claim_text.
 */
export function parseCitationString(rawText) {
  const text = String(rawText ?? "").trim().replace(/\s+/g, " ");
  const docMatch = text.match(/\d{1,5}(?:\/\d{4})?\/[A-Za-z0-9ĐđÀ-ỹ-]+/i);
  const articleMatch = text.match(
    /(?:Điểm\s+[a-zđ0-9]+\s+)?(?:Khoản\s+\d+[a-z]?\s+)?Điều\s+\d+[a-z]?/i
  );
  return {
    claimText: text.slice(0, MAX_CLAIM_CHARS),
    citedDocNumber: (docMatch ? docMatch[0] : text).slice(0, MAX_DOC_NUMBER_CHARS),
    citedArticle: articleMatch ? articleMatch[0].trim().slice(0, MAX_DOC_NUMBER_CHARS) : "",
  };
}

export function normalizeDomains(domains) {
  if (domains === null || domains === undefined || domains === "") {
    return [];
  }
  const rawList = Array.isArray(domains) ? domains : String(domains).split(",");
  const cleaned = [];
  for (const item of rawList) {
    const parts = String(item ?? "").split(",");
    for (const part of parts) {
      const token = part.trim();
      if (token && !cleaned.includes(token)) {
        cleaned.push(token);
      }
    }
  }
  return cleaned.slice(0, MAX_DOMAINS);
}

export function normalizeLimit(limit, defaultVal = 3) {
  if (limit === null || limit === undefined || limit === "") {
    return defaultVal;
  }
  const parsed = Number.parseInt(String(limit), 10);
  if (!Number.isFinite(parsed)) {
    return defaultVal;
  }
  return Math.min(Math.max(parsed, 1), 50);
}

export function mapEffectivenessStatusVi(status) {
  return EFFECTIVENESS_STATUS_VI[status] || status || "Chưa rõ";
}

export function mapVerdictVi(verdict) {
  return VERDICT_LABELS_VI[verdict] || verdict || "Chưa rõ";
}

export function formatValidRange(validRange) {
  if (!Array.isArray(validRange) || validRange.length !== 2) {
    return "Không rõ";
  }
  return `${validRange[0] || "..."} → ${validRange[1] || "hiện tại"}`;
}

export function buildSearchPayload({ query, domains, limit = 3, asOfDate = "" }) {
  const cleanQuery = String(query ?? "").trim().slice(0, MAX_QUERY_CHARS);
  if (!cleanQuery) {
    return { ok: false, message: "Thiếu nội dung truy vấn tra cứu pháp luật." };
  }

  const dateCheck = validateAsOfDate(asOfDate, { allowEmpty: true });
  if (!dateCheck.ok) {
    return dateCheck;
  }

  const payload = {
    query: cleanQuery,
    limit: normalizeLimit(limit, 3),
  };
  const parsedDomains = normalizeDomains(domains);
  if (parsedDomains.length > 0) {
    payload.domains = parsedDomains;
  }
  if (dateCheck.value) {
    payload.as_of_date = dateCheck.value;
  }
  return { ok: true, payload };
}

export function buildEffectivenessPayload({ docUriOrNodeUri, asOfDate }) {
  const cleanUri = String(docUriOrNodeUri ?? "").trim();
  if (!cleanUri) {
    return { ok: false, message: "Thiếu Canonical URI để kiểm tra hiệu lực." };
  }
  const dateCheck = validateAsOfDate(asOfDate, { defaultToToday: true });
  if (!dateCheck.ok) {
    return dateCheck;
  }
  return {
    ok: true,
    payload: {
      doc_uri_or_node_uri: cleanUri,
      as_of_date: dateCheck.value,
    },
  };
}

export function buildVerifyCitationPayload({
  claimText,
  citedDocNumber,
  citedArticle = "",
  asOfDate = "",
}) {
  const cleanClaim = String(claimText ?? "").trim().slice(0, MAX_CLAIM_CHARS);
  const cleanDoc = String(citedDocNumber ?? "").trim().slice(0, MAX_DOC_NUMBER_CHARS);
  if (!cleanClaim || !cleanDoc) {
    return { ok: false, message: "Thiếu trích dẫn hoặc số hiệu văn bản cần xác minh." };
  }
  const dateCheck = validateAsOfDate(asOfDate, { allowEmpty: true });
  if (!dateCheck.ok) {
    return dateCheck;
  }
  const payload = {
    claim_text: cleanClaim,
    cited_doc_number: cleanDoc,
  };
  if (citedArticle && String(citedArticle).trim()) {
    payload.cited_article = String(citedArticle).trim().slice(0, MAX_DOC_NUMBER_CHARS);
  }
  if (dateCheck.value) {
    payload.as_of_date = dateCheck.value;
  }
  return { ok: true, payload };
}

/**
 * Formats REST API v1 HTTP errors in clear Vietnamese while sanitizing secrets.
 */
export function formatHttpErrorVi(status, parsedBody, headers = {}, extraSecrets = []) {
  const errObj = parsedBody && typeof parsedBody === "object" && parsedBody.error ? parsedBody.error : {};
  const errCode = errObj.code ? String(errObj.code) : "";
  const errMsg = sanitizeSecrets(errObj.message ? String(errObj.message) : "", extraSecrets);
  const reqId =
    errObj.request_id ||
    headers["x-request-id"] ||
    headers["X-Request-Id"] ||
    "";
  const reqSuffix = reqId ? ` [Request-Id: ${sanitizeSecrets(reqId, extraSecrets)}]` : "";

  if (status === 401) {
    return (
      "Lỗi 401 (UNAUTHORIZED): API key không hợp lệ hoặc đã hết hạn. " +
      "Kiểm tra lại tham số apiKey hoặc Power Automate Secure Input." +
      reqSuffix
    );
  }
  if (status === 402) {
    return (
      "Lỗi 402 (Payment Required): Tài khoản đã hết hạn mức hoặc tính năng yêu cầu nâng cấp gói / nạp credit tại https://app.dos.ai/billing." +
      reqSuffix
    );
  }
  if (status === 429) {
    const retryAfter = headers["retry-after"] || headers["Retry-After"] || "";
    const retryNote = retryAfter
      ? ` Vui lòng thử lại sau ${String(retryAfter).trim()} giây.`
      : " Vui lòng thử lại sau ít phút hoặc giảm số dòng chạy đồng thời.";
    return `Lỗi 429 (Rate Limit): Vượt giới hạn tần suất gọi API.${retryNote}${reqSuffix}`;
  }
  if (status === 503 && errCode === "AI_DISABLED") {
    return `Lỗi 503 (AI_DISABLED): Tính năng AI đang bị tắt cho tổ chức/môi trường.${reqSuffix}`;
  }
  return (
    `Lỗi API HTTP ${status}` +
    (errCode ? ` (${errCode})` : "") +
    (errMsg ? `: ${errMsg}` : "") +
    reqSuffix
  );
}

function readHeadersMap(responseHeaders) {
  const out = {};
  if (!responseHeaders) {
    return out;
  }
  if (typeof responseHeaders.forEach === "function") {
    responseHeaders.forEach((value, key) => {
      out[String(key).toLowerCase()] = String(value);
    });
    return out;
  }
  for (const [k, v] of Object.entries(responseHeaders)) {
    out[String(k).toLowerCase()] = String(v);
  }
  return out;
}

/**
 * Executes a REST v1 call against https://api.dos.ai/v1/law (or loopback test URL).
 */
export async function callDosLawApi({
  baseUrl = DEFAULT_BASE_URL,
  apiKey,
  method = "POST",
  path,
  body = undefined,
  query = undefined,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const keyCheck = validateApiKey(apiKey);
  if (!keyCheck.ok) {
    return { ok: false, status: 0, message: keyCheck.message };
  }
  if (!isAllowedBaseUrl(baseUrl)) {
    return {
      ok: false,
      status: 0,
      message: "URL dịch vụ không hợp lệ: chỉ cho phép HTTPS (hoặc HTTP loopback khi kiểm thử).",
    };
  }
  if (typeof fetchImpl !== "function") {
    return { ok: false, status: 0, message: "Môi trường hiện tại không hỗ trợ fetch()." };
  }

  let url = baseUrl.replace(/\/+$/, "") + path;
  if (query && typeof query === "object") {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && String(v) !== "") {
        params.set(k, String(v));
      }
    }
    const qs = params.toString();
    if (qs) {
      url += `?${qs}`;
    }
  }

  const headers = {
    Authorization: `Bearer ${keyCheck.value}`,
    Accept: "application/json",
  };
  const init = {
    method: method.toUpperCase(),
    headers,
  };
  if (body !== undefined && body !== null) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let controller;
  let timer;
  if (typeof AbortController === "function" && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    controller = new AbortController();
    init.signal = controller.signal;
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }

  let response;
  try {
    response = await fetchImpl(url, init);
  } catch (err) {
    const msg = sanitizeSecrets(err && err.message ? err.message : String(err), [keyCheck.value]);
    return {
      ok: false,
      status: 0,
      message: `Lỗi kết nối tới api.dos.ai: ${msg}`,
    };
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }

  const rawText = typeof response.text === "function" ? await response.text() : "";
  let parsed = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  const headersMap = readHeadersMap(response.headers);
  if (response.status >= 200 && response.status < 300) {
    return { ok: true, status: response.status, data: parsed ?? {}, headers: headersMap };
  }

  return {
    ok: false,
    status: response.status,
    data: parsed,
    message: formatHttpErrorVi(response.status, parsed, headersMap, [keyCheck.value]),
  };
}

/**
 * Searches Vietnamese legal provisions via POST /v1/law/search.
 */
export async function traCuuLuat({
  query,
  domains = "",
  limit = 3,
  asOfDate = "",
  apiKey,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
}) {
  const built = buildSearchPayload({ query, domains, limit, asOfDate });
  if (!built.ok) {
    return {
      ok: false,
      canonicalUri: "",
      statusVi: "Lỗi đầu vào",
      validRangeText: "",
      officialUrl: "",
      notes: built.message,
      summary: built.message,
      evidence: [],
      warnings: [],
    };
  }

  const res = await callDosLawApi({
    baseUrl,
    apiKey,
    method: "POST",
    path: "/search",
    body: built.payload,
    fetchImpl,
  });
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      canonicalUri: "",
      statusVi: `Lỗi HTTP ${res.status || "kết nối"}`,
      validRangeText: "",
      officialUrl: "",
      notes: res.message,
      summary: res.message,
      evidence: [],
      warnings: [],
    };
  }

  const pack = res.data || {};
  const evidence = Array.isArray(pack.evidence) ? pack.evidence : [];
  const warnings = Array.isArray(pack.warnings) ? [...pack.warnings] : [];

  if (pack.confidence === "insufficient_evidence" || evidence.length === 0) {
    const emptyMsg =
      "Không đủ căn cứ pháp lý xác thực cho truy vấn này." +
      (warnings.length > 0 ? ` Lưu ý: ${warnings.join(" | ")}` : "");
    return {
      ok: true,
      canonicalUri: "",
      statusVi: "Không đủ căn cứ",
      validRangeText: "",
      officialUrl: "",
      notes: emptyMsg,
      summary: emptyMsg,
      evidence: [],
      warnings,
    };
  }

  const top = evidence[0] || {};
  const hasSilver = evidence.some((item) => item && item.quality_tier === "silver");
  if (hasSilver) {
    warnings.push("Có nguồn mức silver: khuyến nghị đối chiếu văn bản gốc.");
  }

  const lines = evidence.map((item, idx) => {
    const statusLabel = mapEffectivenessStatusVi(item.effectiveness_at_date);
    const rangeLabel = formatValidRange(item.valid_range);
    const heading = item.breadcrumb || item.title || "";
    const snippet = String(item.excerpt || "").trim().replace(/\s+/g, " ").slice(0, 220);
    return (
      `[${idx + 1}] ${item.doc_number || "N/A"}` +
      (heading ? ` — ${heading}` : "") +
      ` | ${statusLabel} (${rangeLabel})` +
      ` | URI: ${item.node_uri || ""}` +
      ` | Nguồn: ${item.official_url || ""}` +
      (snippet ? `\n    Trích: ${snippet}` : "")
    );
  });
  if (warnings.length > 0) {
    lines.push(`Lưu ý: ${warnings.join(" | ")}`);
  }

  const statusVi = mapEffectivenessStatusVi(top.effectiveness_at_date);
  const validRangeText = formatValidRange(top.valid_range);
  const notesParts = [];
  if (top.doc_number) notesParts.push(top.doc_number);
  if (evidence.length > 1) notesParts.push(`Tổng ${evidence.length} căn cứ`);
  if (warnings.length > 0) notesParts.push(`Lưu ý: ${warnings.join(" | ")}`);

  return {
    ok: true,
    canonicalUri: top.node_uri || "",
    docNumber: top.doc_number || "",
    statusVi,
    validRange: top.valid_range || null,
    validRangeText,
    officialUrl: top.official_url || "",
    notes: notesParts.join(" | "),
    summary: lines.join("\n"),
    evidence,
    warnings,
  };
}

/**
 * Checks point-in-time effectiveness via POST /v1/law/effectiveness,
 * resolving non-URI citations through POST /v1/law/citations/verify first.
 */
export async function kiemTraHieuLuc({
  uriOrCitation,
  asOfDate = "",
  apiKey,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
  enrichOfficialUrl = true,
}) {
  const target = String(uriOrCitation ?? "").trim();
  if (!target) {
    const msg = "Thiếu Canonical URI hoặc trích dẫn văn bản cần kiểm tra hiệu lực.";
    return {
      ok: false,
      canonicalUri: "",
      statusVi: "Lỗi đầu vào",
      validRangeText: "",
      officialUrl: "",
      notes: msg,
      summary: msg,
    };
  }

  const dateCheck = validateAsOfDate(asOfDate, { defaultToToday: true });
  if (!dateCheck.ok) {
    return {
      ok: false,
      canonicalUri: isCanonicalUri(target) ? target : "",
      statusVi: "Lỗi ngày tra cứu",
      validRangeText: "",
      officialUrl: "",
      notes: dateCheck.message,
      summary: dateCheck.message,
    };
  }
  const dateStr = dateCheck.value;

  let resolvedUri = target;
  let docNumber = "";
  let officialUrl = "";
  const extraNotes = [];

  if (!isCanonicalUri(target)) {
    const parsed = parseCitationString(target);
    const verifyBuilt = buildVerifyCitationPayload({
      claimText: parsed.claimText,
      citedDocNumber: parsed.citedDocNumber,
      citedArticle: parsed.citedArticle,
      asOfDate: dateStr,
    });
    if (!verifyBuilt.ok) {
      return {
        ok: false,
        canonicalUri: "",
        statusVi: "Lỗi đầu vào",
        validRangeText: "",
        officialUrl: "",
        notes: verifyBuilt.message,
        summary: verifyBuilt.message,
      };
    }

    const verifyRes = await callDosLawApi({
      baseUrl,
      apiKey,
      method: "POST",
      path: "/citations/verify",
      body: verifyBuilt.payload,
      fetchImpl,
    });
    if (!verifyRes.ok) {
      return {
        ok: false,
        status: verifyRes.status,
        canonicalUri: "",
        statusVi: `Lỗi HTTP ${verifyRes.status || "kết nối"}`,
        validRangeText: "",
        officialUrl: "",
        notes: verifyRes.message,
        summary: verifyRes.message,
      };
    }

    const vData = verifyRes.data || {};
    const vEvidence = Array.isArray(vData.evidence_pack?.evidence)
      ? vData.evidence_pack.evidence
      : [];
    if (vEvidence.length === 0 || !vEvidence[0]?.node_uri) {
      const notFoundMsg = `Không tìm thấy Canonical URI xác thực cho "${target}" tại ngày ${dateStr}.`;
      return {
        ok: true,
        canonicalUri: "",
        statusVi: "Không tìm thấy căn cứ",
        validRangeText: "",
        officialUrl: "",
        notes: notFoundMsg,
        summary: notFoundMsg,
      };
    }
    resolvedUri = vEvidence[0].node_uri;
    docNumber = vEvidence[0].doc_number || "";
    officialUrl = vEvidence[0].official_url || "";
    if (docNumber) {
      extraNotes.push(docNumber);
    }
  }

  const effRes = await callDosLawApi({
    baseUrl,
    apiKey,
    method: "POST",
    path: "/effectiveness",
    body: {
      doc_uri_or_node_uri: resolvedUri,
      as_of_date: dateStr,
    },
    fetchImpl,
  });
  if (!effRes.ok) {
    return {
      ok: false,
      status: effRes.status,
      canonicalUri: resolvedUri,
      statusVi: `Lỗi HTTP ${effRes.status || "kết nối"}`,
      validRangeText: "",
      officialUrl,
      notes: effRes.message,
      summary: effRes.message,
    };
  }

  const eff = effRes.data || {};
  const finalUri = eff.uri || resolvedUri;

  // Best-effort official_url lookup via GET /article when caller passed a Canonical URI directly.
  if (enrichOfficialUrl && !officialUrl && finalUri) {
    const artRes = await callDosLawApi({
      baseUrl,
      apiKey,
      method: "GET",
      path: "/article",
      query: { node_uri: finalUri, as_of_date: dateStr },
      fetchImpl,
    });
    if (artRes.ok) {
      const topArt = artRes.data?.evidence_pack?.evidence?.[0];
      if (topArt?.official_url) {
        officialUrl = topArt.official_url;
      }
      if (!docNumber && topArt?.doc_number) {
        docNumber = topArt.doc_number;
        extraNotes.push(docNumber);
      }
    }
  }

  const statusVi = mapEffectivenessStatusVi(eff.effectiveness_status);
  const validRangeText = formatValidRange(eff.valid_range);
  const edges = Array.isArray(eff.modifying_edges) ? eff.modifying_edges : [];
  const warnings = Array.isArray(eff.warnings) ? eff.warnings : [];

  if (edges.length > 0) {
    const edgeText = edges
      .slice(0, 3)
      .map(
        (e) =>
          `${e.relation_type || "modified_by"}: ${e.source_node_uri || ""}` +
          (e.effective_from ? ` (${e.effective_from})` : "")
      )
      .join("; ");
    extraNotes.push(`Tác động: ${edgeText}`);
  }
  if (warnings.length > 0) {
    extraNotes.push(`Lưu ý: ${warnings.join(" | ")}`);
  }

  const summaryParts = [
    `${statusVi} (mốc ${eff.as_of_date || dateStr})${docNumber ? ` — ${docNumber}` : ""}`,
    `Khoảng hiệu lực: ${validRangeText}`,
    `URI: ${finalUri}`,
  ];
  if (officialUrl) summaryParts.push(`Nguồn: ${officialUrl}`);
  if (extraNotes.length > 0) summaryParts.push(extraNotes.join(" | "));

  return {
    ok: true,
    canonicalUri: finalUri,
    docNumber,
    asOfDate: eff.as_of_date || dateStr,
    effectivenessStatus: eff.effectiveness_status || "",
    statusVi,
    validRange: eff.valid_range || null,
    validRangeText,
    officialUrl,
    modifyingEdges: edges,
    warnings,
    notes: extraNotes.join(" | "),
    summary: summaryParts.join(" | "),
  };
}

/**
 * Verifies a Vietnamese legal claim/citation against POST /v1/law/citations/verify.
 */
export async function xacMinhTrichDan({
  citation,
  asOfDate = "",
  apiKey,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
}) {
  const cleanCitation = String(citation ?? "").trim();
  if (!cleanCitation) {
    const msg = "Thiếu trích dẫn pháp lý cần xác minh.";
    return {
      ok: false,
      canonicalUri: "",
      statusVi: "Lỗi đầu vào",
      validRangeText: "",
      officialUrl: "",
      notes: msg,
      summary: msg,
    };
  }

  const dateCheck = validateAsOfDate(asOfDate, { allowEmpty: true });
  if (!dateCheck.ok) {
    return {
      ok: false,
      canonicalUri: isCanonicalUri(cleanCitation) ? cleanCitation : "",
      statusVi: "Lỗi ngày tra cứu",
      validRangeText: "",
      officialUrl: "",
      notes: dateCheck.message,
      summary: dateCheck.message,
    };
  }
  const dateStr = dateCheck.value;

  let citedDocNumber = "";
  let citedArticle = "";
  let claimText = cleanCitation;

  if (isCanonicalUri(cleanCitation)) {
    const artRes = await callDosLawApi({
      baseUrl,
      apiKey,
      method: "GET",
      path: "/article",
      query: {
        node_uri: cleanCitation,
        ...(dateStr ? { as_of_date: dateStr } : {}),
      },
      fetchImpl,
    });
    if (!artRes.ok) {
      return {
        ok: false,
        status: artRes.status,
        canonicalUri: cleanCitation,
        statusVi: `Lỗi HTTP ${artRes.status || "kết nối"}`,
        validRangeText: "",
        officialUrl: "",
        notes: artRes.message,
        summary: artRes.message,
      };
    }
    const artEv = Array.isArray(artRes.data?.evidence_pack?.evidence)
      ? artRes.data.evidence_pack.evidence
      : [];
    if (artEv.length === 0 || !artEv[0]?.doc_number) {
      const notFoundMsg = `Không tìm thấy căn cứ cho Canonical URI: ${cleanCitation}`;
      return {
        ok: true,
        canonicalUri: cleanCitation,
        statusVi: "Không tìm thấy căn cứ",
        validRangeText: "",
        officialUrl: "",
        notes: notFoundMsg,
        summary: notFoundMsg,
      };
    }
    citedDocNumber = artEv[0].doc_number;
    claimText = artEv[0].excerpt || cleanCitation;
  } else {
    const parsed = parseCitationString(cleanCitation);
    citedDocNumber = parsed.citedDocNumber;
    citedArticle = parsed.citedArticle;
    claimText = parsed.claimText;
  }

  const built = buildVerifyCitationPayload({
    claimText,
    citedDocNumber,
    citedArticle,
    asOfDate: dateStr,
  });
  if (!built.ok) {
    return {
      ok: false,
      canonicalUri: "",
      statusVi: "Lỗi đầu vào",
      validRangeText: "",
      officialUrl: "",
      notes: built.message,
      summary: built.message,
    };
  }

  const verifyRes = await callDosLawApi({
    baseUrl,
    apiKey,
    method: "POST",
    path: "/citations/verify",
    body: built.payload,
    fetchImpl,
  });
  if (!verifyRes.ok) {
    return {
      ok: false,
      status: verifyRes.status,
      canonicalUri: "",
      statusVi: `Lỗi HTTP ${verifyRes.status || "kết nối"}`,
      validRangeText: "",
      officialUrl: "",
      notes: verifyRes.message,
      summary: verifyRes.message,
    };
  }

  const res = verifyRes.data || {};
  const verdictVi = mapVerdictVi(res.verdict);
  const evidence = Array.isArray(res.evidence_pack?.evidence)
    ? res.evidence_pack.evidence
    : [];
  const top = evidence[0] || {};
  const warnings = Array.isArray(res.evidence_pack?.warnings)
    ? [...res.evidence_pack.warnings]
    : [];
  if (top.quality_tier === "silver") {
    warnings.push("Nguồn mức silver: khuyến nghị đối chiếu văn bản gốc.");
  }

  const effText =
    res.effective_on_date === true
      ? "Còn hiệu lực"
      : res.effective_on_date === false
      ? "Không còn hiệu lực"
      : "Chưa xác định hiệu lực";

  const canonicalUri = top.node_uri || (isCanonicalUri(cleanCitation) ? cleanCitation : "");
  const validRangeText = formatValidRange(top.valid_range);
  const officialUrl = top.official_url || "";
  const notesParts = [
    `Tồn tại: ${res.citation_exists ? "Có" : "Không"}`,
    `Hiệu lực: ${effText}`,
  ];
  if (top.doc_number) notesParts.unshift(top.doc_number);
  if (warnings.length > 0) notesParts.push(`Lưu ý: ${warnings.join(" | ")}`);

  const summaryParts = [
    verdictVi,
    `Tồn tại: ${res.citation_exists ? "Có" : "Không"}`,
    `Hiệu lực: ${effText}`,
  ];
  if (canonicalUri) summaryParts.push(`URI: ${canonicalUri}`);
  if (officialUrl) summaryParts.push(`Nguồn: ${officialUrl}`);
  if (warnings.length > 0) summaryParts.push(`Lưu ý: ${warnings.join(" | ")}`);

  return {
    ok: true,
    verdict: res.verdict || "",
    citationExists: Boolean(res.citation_exists),
    effectiveOnDate: res.effective_on_date ?? null,
    canonicalUri,
    docNumber: top.doc_number || citedDocNumber,
    statusVi: verdictVi,
    validRange: top.valid_range || null,
    validRangeText,
    officialUrl,
    warnings,
    notes: notesParts.join(" | "),
    summary: summaryParts.join(" | "),
  };
}

/**
 * Normalizes batch mode keywords from Vietnamese or English table cells.
 */
export function normalizeBatchMode(rawMode) {
  const normalized = String(rawMode ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");

  if (!normalized || normalized.includes("hieu") || normalized.includes("effect")) {
    return "kiem_tra_hieu_luc";
  }
  if (normalized.includes("xac") || normalized.includes("verify")) {
    return "xac_minh_trich_dan";
  }
  if (normalized.includes("tra") || normalized.includes("search")) {
    return "tra_cuu";
  }
  return "kiem_tra_hieu_luc";
}

/**
 * Executes batch checks over structured rows and returns formula-safe Vietnamese cell values.
 */
export async function runBatchRows(
  rows,
  { apiKey, defaultAsOfDate = "", baseUrl = DEFAULT_BASE_URL, fetchImpl = globalThis.fetch }
) {
  const results = [];
  for (const row of rows) {
    const input = String(row?.input ?? "").trim();
    if (!input) {
      results.push({
        canonicalUri: "",
        statusVi: "",
        validRangeText: "",
        officialUrl: "",
        notes: "",
        ok: true,
        skipped: true,
      });
      continue;
    }

    const mode = normalizeBatchMode(row?.mode);
    const asOfDate = String(row?.asOfDate ?? "").trim() || defaultAsOfDate;

    let res;
    if (mode === "tra_cuu") {
      res = await traCuuLuat({
        query: input,
        domains: row?.domains || "",
        limit: row?.limit || 3,
        asOfDate,
        apiKey,
        baseUrl,
        fetchImpl,
      });
    } else if (mode === "xac_minh_trich_dan") {
      res = await xacMinhTrichDan({
        citation: input,
        asOfDate,
        apiKey,
        baseUrl,
        fetchImpl,
      });
    } else {
      res = await kiemTraHieuLuc({
        uriOrCitation: input,
        asOfDate,
        apiKey,
        baseUrl,
        fetchImpl,
      });
    }

    results.push({
      ok: Boolean(res.ok),
      skipped: false,
      canonicalUri: escapeSpreadsheetFormula(res.canonicalUri || ""),
      statusVi: escapeSpreadsheetFormula(res.statusVi || ""),
      validRangeText: escapeSpreadsheetFormula(res.validRangeText || ""),
      officialUrl: escapeSpreadsheetFormula(res.officialUrl || ""),
      notes: escapeSpreadsheetFormula(res.notes || ""),
    });
  }
  return results;
}
