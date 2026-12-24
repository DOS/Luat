const ASCII_CONTROL_RE = /[\x00-\x1f\x7f]/;
const WHITESPACE_RE = /\s/;
const MAX_URL_LENGTH = 2048;
const MAX_HS_CODE_RAW_LENGTH = 32;
const MAX_PROCEDURE_CODE_LENGTH = 64;

export const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";
export const MAX_HTTP_RESPONSE_BYTES = 1024 * 1024;
export const DEFAULT_HTTP_TIMEOUT_MS = 15_000;

export const TTHC_PROCEDURE_CODE_RE = /^[1-9]\.\d{6}(?:\.[A-Za-z0-9]{1,12}){0,5}$/;
export const HS_CODE_RAW_ALLOWED_RE = /^[0-9. ]+$/;
export const HS_CODE_NORMALIZED_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;

export const NON_PROFESSIONAL_ADVICE_DISCLAIMER = Object.freeze({
  en: "Not legal advice, not tax advice, and not professional advice. Administrative procedure (TTHC) requirements, legal-basis drift alerts, and HS tariff classifications are informational only; verify current filings directly on https://dichvucong.gov.vn/ or with Vietnam Customs / the competent authority.",
  vi: "Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Thông tin thủ tục hành chính (TTHC), cảnh báo lệch căn cứ pháp lý và phân loại mã HS chỉ mang tính tham khảo; vui lòng đối chiếu trực tiếp trên Cổng Dịch vụ công Quốc gia (https://dichvucong.gov.vn/) hoặc cơ quan Hải quan / cơ quan có thẩm quyền trước khi thực hiện.",
});

export const OFFLINE_PROCEDURE_FIXTURES = Object.freeze({
  "1.004602": Object.freeze({
    procedure_code: "1.004602",
    name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
    state: "PUBLISHED",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
    has_drift_alert: false,
    legal_bases: [
      {
        doc_number: "09/2017/QH14",
        effectiveness_status: "effective",
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
  }),
  "1.001193": Object.freeze({
    procedure_code: "1.001193",
    name: "Đăng ký khai sinh",
    state: "PUBLISHED",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
    has_drift_alert: false,
    legal_bases: [
      {
        doc_number: "60/2014/QH13",
        effectiveness_status: "effective",
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
  }),
  "2.002043": Object.freeze({
    procedure_code: "2.002043",
    name: "Đăng ký thành lập công ty cổ phần",
    state: "UPDATED",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
    has_drift_alert: true,
    legal_bases: [
      {
        doc_number: "01/2021/NĐ-CP",
        effectiveness_status: "expired",
        drift_alert: true,
        drift_severity: "expired",
        drift_message:
          "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
      },
    ],
  }),
  "2.002043.H26": Object.freeze({
    procedure_code: "2.002043.H26",
    name: "Đăng ký thành lập công ty cổ phần (cấp tỉnh)",
    state: "UPDATED",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
    has_drift_alert: true,
    legal_bases: [
      {
        doc_number: "01/2021/NĐ-CP",
        effectiveness_status: "expired",
        drift_alert: true,
        drift_severity: "expired",
        drift_message:
          "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
      },
    ],
  }),
});

export const OFFLINE_HS_CODE_FIXTURES = Object.freeze({
  "84713020": Object.freeze({
    code: "84713020",
    code_formatted: "8471.30.20",
    description_vi: "Máy tính xách tay (laptop), trọng lượng không quá 10 kg",
    mfn_rate_pct: 0,
    best_fta_regime: "EVFTA",
    best_fta_rate_pct: 0,
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
  }),
  "09012110": Object.freeze({
    code: "09012110",
    code_formatted: "0901.21.10",
    description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
    mfn_rate_pct: 30,
    best_fta_regime: "ATIGA",
    best_fta_rate_pct: 5,
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
  }),
  "85171300": Object.freeze({
    code: "85171300",
    code_formatted: "8517.13.00",
    description_vi: "Điện thoại thông minh (smartphones)",
    mfn_rate_pct: 0,
    best_fta_regime: "EVFTA",
    best_fta_rate_pct: 0,
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
  }),
  "87032391": Object.freeze({
    code: "87032391",
    code_formatted: "8703.23.91",
    description_vi: "Ô tô chở người loại khác, dung tích xi lanh từ 1.500 cc đến 3.000 cc",
    mfn_rate_pct: 70,
    best_fta_regime: "ATIGA",
    best_fta_rate_pct: 0,
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
  }),
});

/**
 * Redacts API keys, Bearer tokens, and webhook secrets from log/output strings.
 */
export function redactSecrets(text, extraSecrets = []) {
  const literals = Array.from(
    new Set(
      extraSecrets
        .flatMap((v) => (typeof v === "string" && v ? [v, v.trim()] : []))
        .filter((v) => v.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]");

  for (const secret of literals) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out;
}

/**
 * Strict pre-HTTP validation for DVCQG TTHC procedure codes (e.g. `1.004912`, `2.002043.H26`).
 */
export function isValidTthcProcedureCode(raw) {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw) || WHITESPACE_RE.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length < 8 ||
    trimmed.length > MAX_PROCEDURE_CODE_LENGTH ||
    trimmed.includes("..") ||
    trimmed.includes("/") ||
    trimmed.includes("\\")
  ) {
    return false;
  }
  return TTHC_PROCEDURE_CODE_RE.test(trimmed);
}

/**
 * Normalizes a raw HS code input by trimming, stripping `.` and ASCII spaces,
 * and validating strict 2/4/6/8 ASCII digits. Returns `null` if invalid.
 */
export function normalizeHsCodeInput(raw) {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_HS_CODE_RAW_LENGTH ||
    trimmed.includes("..") ||
    !HS_CODE_RAW_ALLOWED_RE.test(trimmed)
  ) {
    return null;
  }
  const digits = trimmed.replace(/[. ]+/g, "");
  if (!HS_CODE_NORMALIZED_RE.test(digits)) {
    return null;
  }
  return digits;
}

export function isValidHsCode(raw) {
  return normalizeHsCodeInput(raw) !== null;
}

export function formatHsCodeDigits(digits) {
  if (typeof digits !== "string") return "";
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`;
  }
  if (digits.length === 6) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}`;
  }
  return digits;
}

/**
 * Strict allowlist check for National Public Service Portal (DVCQG) URLs:
 * exact `https://dichvucong.gov.vn/` origin, default port (empty or 443),
 * no embedded credentials, no whitespace or ASCII control chars, length <= 2048.
 */
export function isValidDvcqgSourceUrl(raw) {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH || WHITESPACE_RE.test(trimmed)) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "dichvucong.gov.vn" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.port !== "" && parsed.port !== "443")
  ) {
    return false;
  }
  return parsed.toString().startsWith(DVCQG_SOURCE_URL_PREFIX);
}

function isPrivateIpv4Octets(a, b) {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function parseDottedIpv4(host) {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

/**
 * Returns true if the hostname is a cloud metadata, link-local, or private RFC1918/ULA IP literal.
 * Loopback (`127.0.0.1`, `localhost`, `::1`) is evaluated separately by `isLoopbackHost`.
 */
export function isSsrfBlockedHost(hostname) {
  if (typeof hostname !== "string" || hostname.length === 0) {
    return true;
  }
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (
    normalized === "metadata.google.internal" ||
    normalized === "metadata.goog" ||
    normalized === "metadata" ||
    normalized === "instance-data"
  ) {
    return true;
  }

  // Block integer/hex/octal obfuscated IPv4 literals (e.g. 2852039166, 0x7f000001).
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(normalized)) {
    return true;
  }

  const ipv4 = parseDottedIpv4(normalized);
  if (ipv4) {
    return isPrivateIpv4Octets(ipv4[0], ipv4[1]);
  }

  if (normalized.includes(":")) {
    if (normalized === "::" || normalized === "0:0:0:0:0:0:0:0") {
      return true;
    }
    if (
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb")
    ) {
      return true;
    }
    // IPv4-mapped IPv6 (e.g. ::ffff:169.254.169.254 or ::ffff:a9fe:a9fe)
    const v4MappedDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(normalized);
    if (v4MappedDotted) {
      const mapped = parseDottedIpv4(v4MappedDotted[1]);
      return mapped ? isPrivateIpv4Octets(mapped[0], mapped[1]) : true;
    }
    const v4MappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
    if (v4MappedHex) {
      const hi = parseInt(v4MappedHex[1], 16);
      const a = (hi >> 8) & 0xff;
      const b = hi & 0xff;
      return isPrivateIpv4Octets(a, b);
    }
  }

  return false;
}

export function isLoopbackHost(hostname) {
  const normalized = String(hostname ?? "").toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1";
}

/**
 * Validates an API endpoint URL with SSRF protection:
 * - Allows `https://` to public hosts (blocking metadata/private/link-local IP literals).
 * - Allows `http://` (or `https://`) to explicit local loopback (`127.0.0.1`, `localhost`, `[::1]`) for local tests.
 * - Rejects embedded credentials, control chars, whitespace, and non-HTTP(S) schemes.
 */
export function assertSafeApiEndpointUrl(raw) {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    throw new Error("Invalid endpoint URL: control characters are disallowed.");
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH || WHITESPACE_RE.test(trimmed)) {
    throw new Error("Invalid endpoint URL: must be a non-empty URL without whitespace.");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid endpoint URL: malformed URL syntax.");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Invalid endpoint URL: embedded credentials are disallowed.");
  }
  const loopback = isLoopbackHost(parsed.hostname);
  if (parsed.protocol === "http:") {
    if (!loopback) {
      throw new Error(
        "Invalid endpoint URL: plain http:// is only allowed for local loopback (127.0.0.1, localhost, [::1])."
      );
    }
    return parsed;
  }
  if (parsed.protocol === "https:") {
    if (!loopback && isSsrfBlockedHost(parsed.hostname)) {
      throw new Error(
        `SSRF guard blocked private, link-local, or metadata host "${parsed.hostname}".`
      );
    }
    return parsed;
  }
  throw new Error(`Invalid endpoint URL scheme "${parsed.protocol}": only https:// or loopback http:// is allowed.`);
}

export function isSafeHttpsSourceUrl(raw) {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH || WHITESPACE_RE.test(trimmed)) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.length === 0 ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    isLoopbackHost(parsed.hostname) ||
    isSsrfBlockedHost(parsed.hostname)
  ) {
    return false;
  }
  return true;
}

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function getLineNumber(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi + 1;
}

function isLeadingCodeBoundaryChar(ch) {
  if (!ch) return false;
  if (ch === "/" || ch === "." || ch === "_" || ch === "-") return true;
  return /[\p{L}\p{N}\p{M}]/u.test(ch);
}

function isTrailingCodeBoundaryChar(text, endIdx) {
  const ch = text[endIdx];
  if (!ch) return false;
  if (ch === "/" || ch === "_" || ch === "-") return true;
  if (ch === ".") {
    // Allow sentence-ending period (followed by whitespace, closing punctuation, or EOF),
    // but treat dot followed by another dot or alphanumeric char as part of a longer token.
    const next = text[endIdx + 1];
    return Boolean(next && (next === "." || /[\p{L}\p{N}\p{M}]/u.test(next)));
  }
  return /[\p{L}\p{N}\p{M}]/u.test(ch);
}

function stripTrailingPunctuation(raw) {
  let out = raw;
  while (
    out.length > 0 &&
    (out.endsWith(":") ||
      out.endsWith(";") ||
      out.endsWith(",") ||
      out.endsWith(")") ||
      out.endsWith("]") ||
      out.endsWith("`") ||
      out.endsWith('"') ||
      out.endsWith("'") ||
      out.endsWith("*") ||
      out.endsWith("_") ||
      out.endsWith("~") ||
      out.endsWith("|") ||
      out.endsWith("."))
  ) {
    out = out.slice(0, -1);
  }
  return out;
}

function upsertFoundItem(map, key, createItem, matchedText, line) {
  const existing = map.get(key);
  if (!existing) {
    const created = createItem();
    Object.defineProperty(created, "_lineSet", {
      value: new Set(created.lines),
      enumerable: false,
    });
    map.set(key, created);
    return;
  }
  existing.occurrences.push({ matchedText, line });
  if (!existing._lineSet.has(line)) {
    existing._lineSet.add(line);
    existing.lines.push(line);
  }
}

const HS_EDITION_YEARS_NON_HEADING = new Set([
  "1988",
  "1992",
  "1996",
  "2012",
  "2017",
  "2022",
  "2027",
  "2028",
]);
const HS_AMBIGUOUS_EDITION_YEARS = new Set(["2002", "2007"]);
const EDITION_CONTEXT_RE = /(?:danh\s+mục|phiên\s+bản|edition|version|nomenclature)/iu;
const DIGIT_COUNT_SUFFIX_RE =
  /^(?:[^\S\r\n]+|-)(?:(?:chữ[^\S\r\n]+)?số|digits?)(?![\p{L}\p{N}_])/iu;
const DIGIT_COUNT_LIST_SUFFIX_RE =
  /^(?:(?:[^\S\r\n]*[,/][^\S\r\n]*(?:(?:và|hoặc|and|or)[^\S\r\n]+)?|[^\S\r\n]+(?:và|hoặc|and|or)[^\S\r\n]+)[2468])+[^\S\r\n]+(?:(?:chữ[^\S\r\n]+)?số|digits?)(?![\p{L}\p{N}_])/iu;
const DIGIT_COUNT_TOKEN_RE =
  /^\d+(?:\/\d+)*-(?:digits?|(?:chữ-?)?số)$/iu;
const LEGAL_DOC_NUMBER_RE = /^\d+\/(?:19|20)\d{2}\//;

function extractAuthorityPortion(rawUrl) {
  const schemeEnd = rawUrl.indexOf("://");
  if (schemeEnd === -1) return "";
  const rest = rawUrl.slice(schemeEnd + 3);
  const slashIdx = rest.search(/[/?#]/);
  return (slashIdx === -1 ? rest : rest.slice(0, slashIdx)).toLowerCase();
}

/**
 * Extracts DVCQG TTHC procedure codes (`1.00xxxx`, `2.002043.H26`, etc.), malformed labeled
 * procedure codes, and non-allowlisted `dichvucong.gov.vn` URLs from Markdown/text.
 */
export function findProcedureCitations(text) {
  if (!text) return [];
  const lineStarts = buildLineStarts(text);
  const found = new Map();
  const consumedOffsets = new Uint8Array(text.length);
  const markConsumed = (start, end) => {
    const hi = Math.min(end, consumedOffsets.length);
    for (let idx = Math.max(0, start); idx < hi; idx++) {
      consumedOffsets[idx] = 1;
    }
  };

  // 1. Linear single-pass URL scan; inspect ONLY URLs whose authority references dichvucong.gov.vn.
  const urlTokenRe = /https?:\/\/[^\s"'`<>()[\]{},;!*|~\\“”‘’«»…–—]+/gi;
  let match;
  while ((match = urlTokenRe.exec(text)) !== null) {
    const start = match.index;
    let rawUrl = stripTrailingPunctuation(match[0]);
    let trimEnd = rawUrl.length;
    while (trimEnd > 0 && rawUrl.charCodeAt(trimEnd - 1) === 63) {
      trimEnd -= 1;
    }
    rawUrl = trimEnd === rawUrl.length ? rawUrl : rawUrl.slice(0, trimEnd);
    if (!rawUrl) continue;
    const authority = extractAuthorityPortion(rawUrl);
    if (!authority.includes("dichvucong.gov.vn")) {
      continue;
    }
    const end = start + rawUrl.length;
    markConsumed(start, end);
    const line = getLineNumber(lineStarts, start);

    if (!isValidDvcqgSourceUrl(rawUrl)) {
      const key = `bad-dvcqg-url:${rawUrl}`;
      upsertFoundItem(
        found,
        key,
        () => ({
          key,
          kind: "dvcqg_url",
          matchedText: rawUrl,
          docType: "tthc",
          sourceUrl: rawUrl,
          lines: [line],
          occurrences: [{ matchedText: rawUrl, line }],
          status: "INVALID_DVCQG_URL",
          invalid: true,
          warnings: [],
          modifyingEdges: [],
          error:
            "DVCQG URL must use exact https://dichvucong.gov.vn/ origin on default port 443 without credentials.",
        }),
        rawUrl,
        line
      );
      continue;
    }

    // Valid allowlisted DVCQG URL: inspect `ma_thu_tuc` query parameter if present.
    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      continue;
    }
    const maThuTuc = parsedUrl.searchParams.get("ma_thu_tuc");
    if (maThuTuc !== null) {
      const trimmedCode = maThuTuc.trim();
      const nextChar = text[end];
      if (trimmedCode === "" && (nextChar === "{" || nextChar === "<")) {
        continue;
      }
      if (isValidTthcProcedureCode(trimmedCode)) {
        const key = `tthc:${trimmedCode}`;
        upsertFoundItem(
          found,
          key,
          () => ({
            key,
            kind: "procedure_code",
            matchedText: trimmedCode,
            docType: "tthc",
            procedureCode: trimmedCode,
            sourceUrl: rawUrl,
            lines: [line],
            occurrences: [{ matchedText: trimmedCode, line }],
            status: "EXTRACTED",
            invalid: false,
            warnings: [],
            modifyingEdges: [],
          }),
          trimmedCode,
          line
        );
      } else {
        const key = `bad-tthc:${trimmedCode}`;
        upsertFoundItem(
          found,
          key,
          () => ({
            key,
            kind: "procedure_code",
            matchedText: trimmedCode || rawUrl,
            docType: "tthc",
            procedureCode: trimmedCode,
            sourceUrl: rawUrl,
            lines: [line],
            occurrences: [{ matchedText: trimmedCode || rawUrl, line }],
            status: "INVALID_PROCEDURE_CODE",
            invalid: true,
            warnings: [],
            modifyingEdges: [],
            error: `Invalid DVCQG TTHC procedure code "${trimmedCode}": expected format like 1.004912 or 2.002043.H26.`,
          }),
          trimmedCode || rawUrl,
          line
        );
      }
    }
  }

  const isInsideConsumedSpan = (idx) => idx >= 0 && idx < consumedOffsets.length && consumedOffsets[idx] === 1;

  const recordProcedureCandidate = (rawCandidate, tokenOffset, line) => {
    markConsumed(tokenOffset, tokenOffset + rawCandidate.length);
    if (isValidTthcProcedureCode(rawCandidate)) {
      const key = `tthc:${rawCandidate}`;
      upsertFoundItem(
        found,
        key,
        () => ({
          key,
          kind: "procedure_code",
          matchedText: rawCandidate,
          docType: "tthc",
          procedureCode: rawCandidate,
          lines: [line],
          occurrences: [{ matchedText: rawCandidate, line }],
          status: "EXTRACTED",
          invalid: false,
          warnings: [],
          modifyingEdges: [],
        }),
        rawCandidate,
        line
      );
    } else {
      const key = `bad-tthc:${rawCandidate}`;
      upsertFoundItem(
        found,
        key,
        () => ({
          key,
          kind: "procedure_code",
          matchedText: rawCandidate,
          docType: "tthc",
          procedureCode: rawCandidate,
          lines: [line],
          occurrences: [{ matchedText: rawCandidate, line }],
          status: "INVALID_PROCEDURE_CODE",
          invalid: true,
          warnings: [],
          modifyingEdges: [],
          error: `Invalid DVCQG TTHC procedure code "${rawCandidate}": expected format like 1.004912 or 2.002043.H26.`,
        }),
        rawCandidate,
        line
      );
    }
  };

  const recordProcedureToken = (rawCandidate, tokenOffset, line) => {
    if (rawCandidate.endsWith("-")) {
      const withoutTrail = rawCandidate.slice(0, -1);
      if (isValidTthcProcedureCode(withoutTrail)) {
        recordProcedureCandidate(withoutTrail, tokenOffset, line);
        return;
      }
    }
    if (rawCandidate.includes("/") || rawCandidate.includes("-")) {
      const parts = rawCandidate.split(/[/-]/);
      if (parts.length > 1 && parts.every((p) => isValidTthcProcedureCode(p))) {
        let partOffset = tokenOffset;
        for (const part of parts) {
          recordProcedureCandidate(part, partOffset, line);
          partOffset += part.length + 1;
        }
        return;
      }
    }
    recordProcedureCandidate(rawCandidate, tokenOffset, line);
  };
  // Bounded decoration runs `{0,4}` prevent quadratic backtracking on long runs of `*` / `` ` ``.
  const labeledProcRe =
    /(?:^|[^\p{L}\p{N}_*`"'])[*_`"' ]{0,0}[*_`"']{0,4}((?:procedure_code|procedure-code|ma_thu_tuc)|(?:mã[^\S\r\n]+(?:số[^\S\r\n]+)?(?:TTHC|thủ[^\S\r\n]+tục(?:[^\S\r\n]+hành[^\S\r\n]+chính)?)|procedure[^\S\r\n]+code)|TTHC)[*_`"']{0,4}([^\S\r\n]*[:=#][*_`"']{0,4}[^\S\r\n]*[*_`"']{0,4}|[^\S\r\n]+[*_`"']{0,4})([0-9][^\s"'`<>()[\]{},;!*|~\\?&“”‘’«»…–—]*)/giu;
  const procContinuationRe =
    /^(?:[*_`"']{0,4}(?:[^\S\r\n]*[,;][^\S\r\n]*|[^\S\r\n]+(?:và|and)[^\S\r\n]+)[*_`"']{0,4})([0-9][^\s"'`<>()[\]{},;!*|~\\?&“”‘’«»…–—]*)/iu;

  while ((match = labeledProcRe.exec(text)) !== null) {
    const labelText = (match[1] ?? "").trim().toLowerCase();
    const isBareTthc = labelText === "tthc";
    const separator = match[2] ?? "";
    const hasExplicitSep = /[:=#]/.test(separator);
    const rawCandidate = stripTrailingPunctuation(match[3]);
    if (!rawCandidate) continue;
    const tokenOffset = match.index + match[0].lastIndexOf(match[3]);
    if (isInsideConsumedSpan(tokenOffset)) continue;

    // Bare "TTHC" (e.g. "Tổng số TTHC: 150", "Tổng số TTHC: 1.500 thủ tục", "TTHC 63/2010/NĐ-CP", "TTHC 2025")
    // only matches tokens that resemble a DVCQG procedure code (e.g. `1.00xxxx` / `1.0049`), never thousands-grouped counts.
    if (isBareTthc) {
      if (!/^\d+\.\d{3,}/.test(rawCandidate) || /^\d{1,3}(?:\.\d{3})+$/.test(rawCandidate)) {
        continue;
      }
    } else if (!hasExplicitSep && !rawCandidate.includes(".") && !rawCandidate.includes("/")) {
      continue;
    }

    const line = getLineNumber(lineStarts, tokenOffset);
    recordProcedureToken(rawCandidate, tokenOffset, line);

    // Continue consuming comma/semicolon/"và"/"and"-separated procedure codes on the same line.
    let cursor = match.index + match[0].length;
    while (cursor < text.length) {
      const rest = text.slice(cursor);
      const cont = procContinuationRe.exec(rest);
      if (!cont) break;
      const nextRaw = stripTrailingPunctuation(cont[1]);
      if (
        !nextRaw ||
        /^\d{1,3}(?:\.\d{3})+$/.test(nextRaw) ||
        (!isValidTthcProcedureCode(nextRaw) && !/^\d+\.\d{3,}/.test(nextRaw))
      ) {
        break;
      }
      const nextOffset = cursor + cont[0].lastIndexOf(cont[1]);
      if (!isInsideConsumedSpan(nextOffset)) {
        recordProcedureToken(nextRaw, nextOffset, line);
      }
      cursor += cont[0].length;
    }
  }

  // 3. Scan standalone valid DVCQG TTHC codes (`[1-9].0xxxxx`, e.g. in Markdown tables or lists).
  // Requiring `.0` after the leading digit avoids false positives on math constants like `3.141593`.
  const standaloneProcRe = /[1-9]\.0\d{5}(?:\.[A-Za-z0-9]{1,12}){0,5}/g;
  while ((match = standaloneProcRe.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    const end = start + raw.length;
    if (isInsideConsumedSpan(start)) continue;
    if (isLeadingCodeBoundaryChar(text[start - 1]) || isTrailingCodeBoundaryChar(text, end)) {
      continue;
    }
    if (!isValidTthcProcedureCode(raw)) continue;
    const line = getLineNumber(lineStarts, start);
    const key = `tthc:${raw}`;
    upsertFoundItem(
      found,
      key,
      () => ({
        key,
        kind: "procedure_code",
        matchedText: raw,
        docType: "tthc",
        procedureCode: raw,
        lines: [line],
        occurrences: [{ matchedText: raw, line }],
        status: "EXTRACTED",
        invalid: false,
        warnings: [],
        modifyingEdges: [],
      }),
      raw,
      line
    );
  }

  return Array.from(found.values());
}

function recordHsCandidate(found, rawCandidate, line) {
  const normalized = normalizeHsCodeInput(rawCandidate);
  if (normalized !== null) {
    const formatted = formatHsCodeDigits(normalized);
    const key = `hs:${normalized}`;
    upsertFoundItem(
      found,
      key,
      () => ({
        key,
        kind: "hs_code",
        matchedText: rawCandidate,
        docType: "hs",
        hsCode: normalized,
        codeFormatted: formatted,
        lines: [line],
        occurrences: [{ matchedText: rawCandidate, line }],
        status: "EXTRACTED",
        invalid: false,
        warnings: [],
        modifyingEdges: [],
      }),
      rawCandidate,
      line
    );
  } else {
    const key = `bad-hs:${rawCandidate}`;
    upsertFoundItem(
      found,
      key,
      () => ({
        key,
        kind: "hs_code",
        matchedText: rawCandidate,
        docType: "hs",
        hsCode: rawCandidate,
        lines: [line],
        occurrences: [{ matchedText: rawCandidate, line }],
        status: "INVALID_HS_CODE",
        invalid: true,
        warnings: [],
        modifyingEdges: [],
        error: `Invalid HS tariff code "${rawCandidate}": expected 2, 4, 6, or 8 ASCII digits (optional '.' or space separators).`,
      }),
      rawCandidate,
      line
    );
  }
}

const CANONICAL_468_HS_RE = /^(?:\d{4}(?:\.\d{2}){0,2}|\d{6}|\d{8})$/;

function isSplitableHsList(parts) {
  return (
    parts.every((p) => CANONICAL_468_HS_RE.test(p)) ||
    parts.every((p) => /^\d{2}$/.test(p))
  );
}

function recordHsToken(found, rawCandidate, line) {
  if (rawCandidate.endsWith("-")) {
    const withoutTrail = rawCandidate.slice(0, -1);
    if (CANONICAL_468_HS_RE.test(withoutTrail)) {
      recordHsCandidate(found, withoutTrail, line);
      return;
    }
  }
  if (/^[0-9.]+(?:[/-][0-9.]+)+$/.test(rawCandidate)) {
    const parts = rawCandidate.split(/[/-]/);
    if (isSplitableHsList(parts)) {
      for (const part of parts) {
        recordHsCandidate(found, part, line);
      }
      return;
    }
  }
  recordHsCandidate(found, rawCandidate, line);
}

function splitMarkdownTableRow(line) {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.includes("|")) return null;
  let start = trimmed.startsWith("|") ? 1 : 0;
  let end = trimmed.length;
  if (end > start && trimmed[end - 1] === "|" && trimmed[end - 2] !== "\\") {
    end -= 1;
  }
  const cells = [];
  let current = "";
  let sawUnescapedPipe = trimmed.startsWith("|");
  for (let i = start; i < end; i++) {
    if (trimmed[i] === "\\" && i + 1 < end && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (trimmed[i] === "|") {
      sawUnescapedPipe = true;
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += trimmed[i];
  }
  if (!sawUnescapedPipe) return null;
  cells.push(current.trim());
  return cells;
}

const DIGIT_COUNT_CANDIDATE_RE = /^(?:\d{1,2}|[2468](?:[/-][2468])+)$/;
const QUANTITY_UNIT_SUFFIX_RE =
  /^(?:[^\S\r\n]*[%$]|[^\S\r\n]+(?:chiếc|cái|bộ(?![^\S\r\n]+(?:phận|nhớ|xử|nguồn))|con|lô|ngày|tháng|năm|kg|g|tấn|lít|mét|thùng|hộp|gói|chỗ|container|cont|kiện|pallet|đồng(?![^\S\r\n]+(?:thau|đỏ|hồ|bộ))|đ|triệu|tỷ|ngàn|nghìn|usd|vnd|vnđ|eur|pcs|units?|sản[^\S\r\n]+phẩm)(?![\p{L}\p{N}_]))/iu;
const UNAMBIGUOUS_HS_CODE_RE = /^(?:\d{4}\.\d{2}(?:\.\d{2})?|\d{4}[ ]+\d{2}[ ]+\d{2})$/;
const THOUSANDS_GROUPED_RE = /^\d{1,3}(?:\.\d{3})+$/;

function isProseHsNonCode(rawCandidate, afterText, hasExplicitSep, beforeText = "") {
  // Skip digit-count prose ONLY when the candidate itself is a digit length (2/4/6/8),
  // e.g. "mã HS 8 số", "Mã HS 2/4/6/8 số", "HS 8-digit", "mã HS 6 hoặc 8 số".
  if (
    (DIGIT_COUNT_CANDIDATE_RE.test(rawCandidate) && DIGIT_COUNT_SUFFIX_RE.test(afterText)) ||
    DIGIT_COUNT_TOKEN_RE.test(rawCandidate) ||
    (/^[2468]$/.test(rawCandidate) && DIGIT_COUNT_LIST_SUFFIX_RE.test(afterText))
  ) {
    return true;
  }
  if (!hasExplicitSep) {
    // Skip digit-length enumerations like "2/4/6/8" or "4/6/8".
    if (/^(?:2\/4(?:\/6(?:\/8)?)?|4\/6(?:\/8)?|6\/8)$/.test(rawCandidate)) {
      return true;
    }
    // Skip WCO HS edition years (and ranges like 2017/2022 or 2017-2022) that are not valid chapter 20 headings.
    const isEditionYear = (y) =>
      HS_EDITION_YEARS_NON_HEADING.has(y) ||
      /^20[1-9]\d$/.test(y) ||
      (HS_AMBIGUOUS_EDITION_YEARS.has(y) && EDITION_CONTEXT_RE.test(beforeText));
    if (
      isEditionYear(rawCandidate) ||
      (/^\d{4}(?:[/-]\d{4})+$/.test(rawCandidate) &&
        rawCandidate.split(/[/-]/).every((p) => isEditionYear(p)))
    ) {
      return true;
    }
    // Skip Vietnamese legal doc numbers (e.g. "HS 26/2023/NĐ-CP"), dates ("01/07/2026", "2026-07-01"),
    // "24/7", percentages ("10%"), and bare 1-2 digit quantities ("mã HS 10 chiếc").
    if (
      LEGAL_DOC_NUMBER_RE.test(rawCandidate) ||
      rawCandidate === "24/7" ||
      /^\d{1,2}\/\d{1,2}\/(?:19|20)\d{2}$/.test(rawCandidate) ||
      /^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(rawCandidate) ||
      /^\d+(?:[.,]\d+)?%$/.test(rawCandidate) ||
      (/^\d{1,2}$/.test(rawCandidate) && QUANTITY_UNIT_SUFFIX_RE.test(afterText))
    ) {
      return true;
    }
  }
  return false;
}

const CELL_DECORATION_CHARS = new Set(["*", "_", "`", '"', "'", "[", "]", " ", "\t"]);

function stripParentheticalsLinear(str) {
  let out = "";
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "(") {
      depth += 1;
      continue;
    }
    if (ch === ")") {
      if (depth > 0) {
        depth -= 1;
        out += " ";
      }
      continue;
    }
    if (depth === 0) {
      out += ch;
    }
  }
  return out;
}

function trimCellDecorationsLinear(str) {
  let start = 0;
  let end = str.length;
  while (start < end && CELL_DECORATION_CHARS.has(str[start])) start += 1;
  while (end > start && CELL_DECORATION_CHARS.has(str[end - 1])) end -= 1;
  return str.slice(start, end);
}

function splitTableCellSegmentsLinear(cell) {
  // Collapse horizontal whitespace first so subsequent single-space delimiter replacements are strictly O(n).
  const withoutParens = stripParentheticalsLinear(cell).replace(/[ \t]+/g, " ");
  const replaced = withoutParens
    .replace(/<br\s*\/?>/gi, "\u0000")
    .replace(/[,;]/g, "\u0000")
    .replace(/ \/ /g, "\u0000")
    .replace(/ (?:và|and) /gi, "\u0000");
  return replaced.split("\u0000");
}

const CANONICAL_HS_CONTINUATION_RE =
  /^(?:\d{4}\.\d{2}(?:\.\d{2})?|\d{4}[ ]+\d{2}(?:[ ]+\d{2})?|\d{6}|\d{8})$/;

function isCanonicalHsContinuation(nextRaw, firstNormalizedLen, nextAfter) {
  if (UNAMBIGUOUS_HS_CODE_RE.test(nextRaw)) {
    return true;
  }
  if (THOUSANDS_GROUPED_RE.test(nextRaw) || QUANTITY_UNIT_SUFFIX_RE.test(nextAfter)) {
    return false;
  }
  if (CANONICAL_HS_CONTINUATION_RE.test(nextRaw)) {
    return true;
  }
  // Allow bare 2- or 4-digit continuation ONLY when the leading code had the exact same length
  // and no quantity unit follows (e.g. allows "HS 8471 và 8473 thuộc Chương 84", excludes "10 chiếc").
  if (
    (firstNormalizedLen === 2 || firstNormalizedLen === 4) &&
    /^(?:\d{2}|\d{4})$/.test(nextRaw) &&
    nextRaw.length === firstNormalizedLen
  ) {
    return true;
  }
  return false;
}

function isCodeShapedHsToken(raw) {
  if (/^[0-9.]+$/.test(raw)) return true;
  if (/^[0-9.]+(?:[/-][0-9.]+)+$/.test(raw)) {
    return isSplitableHsList(raw.split(/[/-]/));
  }
  return false;
}

/**
 * Extracts labeled HS tariff codes (`HS 8471.30.20`, `**Mã HS:** 0901 21 10`, `` `hs_code`: `85171300` ``,
 * comma/and-separated lists, and Markdown table columns headed `Mã HS` / `HS Code`) and flags malformed
 * candidates before any HTTP call.
 */
export function findHsCodeCitations(text) {
  if (!text) return [];
  const lineStarts = buildLineStarts(text);
  const found = new Map();

  // 1. Same-line labeled HS codes (horizontal whitespace only; bounded decoration runs prevent ReDoS).
  const labeledHsRe =
    /(?:^|[^\p{L}\p{N}_*`"'])[*_`"']{0,4}(?:(?:hs_codes?|hs-codes?)|(?:mã[^\S\r\n]+(?:số[^\S\r\n]+)?HS|HS(?:[^\S\r\n]+codes?)?))[*_`"']{0,4}([^\S\r\n]*[:=#][*_`"']{0,4}[^\S\r\n]*(?:\[[^\S\r\n]*)?[*_`"']{0,4}|[^\S\r\n]+[*_`"']{0,4})(\d{4}(?:[ ]+\d{2}){1,2}(?![0-9A-Za-z/_-]|\.[0-9A-Za-z.])|[0-9][^\s"'`<>()[\]{},;!*|~\\?&“”‘’«»…–—]*)/giu;
  const hsContinuationRe =
    /^(?:[*_`"']{0,4}(?:[^\S\r\n]*[,;][^\S\r\n]*|[^\S\r\n]+\/[^\S\r\n]+|[^\S\r\n]+(?:và|hoặc|and|or)[^\S\r\n]+)[*_`"']{0,4})(\d{4}(?:[ ]+\d{2}){1,2}(?![0-9A-Za-z/_-]|\.[0-9A-Za-z.])|[0-9][^\s"'`<>()[\]{},;!*|~\\?&“”‘’«»…–—]*)/iu;

  let match;
  while ((match = labeledHsRe.exec(text)) !== null) {
    const separator = match[1] ?? "";
    const hasExplicitSep = /[:=#]/.test(separator);
    let rawCandidate = stripTrailingPunctuation(match[2]);
    if (!rawCandidate) continue;
    const tokenOffset = match.index + match[0].lastIndexOf(match[2]);
    let tokenEnd = tokenOffset + rawCandidate.length;
    let afterText = text.slice(tokenEnd, tokenEnd + 32);
    const beforeText = text.slice(Math.max(0, match.index - 40), match.index);

    // If a space-separated 4+2 match like "HS 8471 10 chiếc" is followed by an explicit unit,
    // fall back to the 4-digit heading ("8471").
    if (/^\d{4}[ ]+\d{2}$/.test(rawCandidate) && QUANTITY_UNIT_SUFFIX_RE.test(afterText)) {
      rawCandidate = rawCandidate.slice(0, 4);
      tokenEnd = tokenOffset + 4;
      afterText = text.slice(tokenEnd, tokenEnd + 32);
    }

    if (isProseHsNonCode(rawCandidate, afterText, hasExplicitSep, beforeText)) {
      continue;
    }

    const line = getLineNumber(lineStarts, tokenOffset);
    recordHsToken(found, rawCandidate, line);
    const firstNormalized = normalizeHsCodeInput(rawCandidate);
    const firstNormalizedLen = firstNormalized ? firstNormalized.length : 0;

    // Continue consuming comma/semicolon/slash/"và"/"hoặc"/"and"/"or"-separated HS codes on the same line.
    let cursor = tokenEnd;
    while (cursor < text.length) {
      const rest = text.slice(cursor);
      const cont = hsContinuationRe.exec(rest);
      if (!cont) break;
      const nextRaw = stripTrailingPunctuation(cont[1]);
      if (!nextRaw) break;
      const nextEnd = cursor + cont[0].lastIndexOf(cont[1]) + nextRaw.length;
      const nextAfter = text.slice(nextEnd, nextEnd + 32);
      if (isProseHsNonCode(nextRaw, nextAfter, hasExplicitSep, beforeText)) {
        cursor += cont[0].length;
        continue;
      }
      const unambiguous = UNAMBIGUOUS_HS_CODE_RE.test(nextRaw);
      const isBare1or2Digit = /^\d{1,2}$/.test(nextRaw);
      const allowedBareChapter = firstNormalizedLen === 2 && /^\d{2}$/.test(nextRaw);
      const isBare3or4BeforeWord =
        firstNormalizedLen >= 6 &&
        /^\d{3,4}$/.test(nextRaw) &&
        /^[^\S\r\n]+(?!(?:và|hoặc|and|or)(?![\p{L}\p{N}_]))[\p{L}%$]/u.test(nextAfter);
      if (
        !unambiguous &&
        (THOUSANDS_GROUPED_RE.test(nextRaw) ||
          QUANTITY_UNIT_SUFFIX_RE.test(nextAfter) ||
          (isBare1or2Digit && !allowedBareChapter) ||
          isBare3or4BeforeWord)
      ) {
        cursor += cont[0].length;
        continue;
      }
      if (unambiguous || isCanonicalHsContinuation(nextRaw, firstNormalizedLen, nextAfter)) {
        recordHsToken(found, nextRaw, line);
      } else if (hasExplicitSep && isCodeShapedHsToken(nextRaw)) {
        recordHsToken(found, nextRaw, line);
      } else {
        break;
      }
      cursor += cont[0].length;
    }
  }

  // 2. Markdown table columns headed by "Mã HS" / "HS Code(s)" / "Mã HS (8 số)" / "Mã HS / HS Code".
  const lines = text.split(/\r?\n/);
  const hsHeaderPartRe = /^[*_`"']{0,4}(?:mã\s+(?:số\s+)?hs|hs(?:\s+codes?|\s*-\s*codes?)?|hs_codes?)[*_`"']{0,4}$/i;
  const isHsTableHeader = (cell) =>
    stripParentheticalsLinear(cell)
      .split("/")
      .some((part) => hsHeaderPartRe.test(trimCellDecorationsLinear(part)));
  const separatorCellRe = /^:?-+:?$/;
  const cellLeadingCodeRe =
    /^(\d{4}(?:[ ]+\d{2}){1,2}(?![0-9A-Za-z/_-]|\.[0-9A-Za-z.])|[0-9][^\s"'`<>()[\]{},;!*|~\\?&“”‘’«»…–—]*)/;

  for (let i = 0; i < lines.length - 1; i++) {
    const headerCells = splitMarkdownTableRow(lines[i]);
    const sepCells = splitMarkdownTableRow(lines[i + 1]);
    if (
      !headerCells ||
      !sepCells ||
      headerCells.length === 0 ||
      sepCells.length !== headerCells.length ||
      !sepCells.every((c) => separatorCellRe.test(c))
    ) {
      continue;
    }
    const hsColIndices = [];
    for (let col = 0; col < headerCells.length; col++) {
      if (isHsTableHeader(headerCells[col])) {
        hsColIndices.push(col);
      }
    }
    if (hsColIndices.length === 0) continue;

    let rowIdx = i + 2;
    while (rowIdx < lines.length) {
      const rowCells = splitMarkdownTableRow(lines[rowIdx]);
      if (!rowCells) break;
      for (const col of hsColIndices) {
        const segments = splitTableCellSegmentsLinear(rowCells[col] ?? "");
        let cellCodeCount = 0;
        let cellFirstNormalizedLen = 0;
        for (const seg of segments) {
          const trimmedSeg = trimCellDecorationsLinear(seg);
          if (!trimmedSeg || !/^[0-9]/.test(trimmedSeg)) continue;
          const leading = cellLeadingCodeRe.exec(trimmedSeg);
          if (!leading) continue;
          const cleaned = stripTrailingPunctuation(leading[1]);
          if (!cleaned) continue;
          const afterToken = trimmedSeg.slice(leading[1].length);
          if (isProseHsNonCode(cleaned, afterToken, true)) continue;
          // In subsequent segments of a multi-part cell, skip quantity/unit/date/percentage phrases
          // (including bare 1-2 digit quantities like "2 container", "12 container" unless first code is a 2-digit chapter),
          // while always auditing unambiguous dotted/spaced HS codes and bare malformed codes ("/ 847").
          const isBare1or2Digit = /^\d{1,2}$/.test(cleaned);
          const allowedBareChapter = cellFirstNormalizedLen === 2 && /^\d{2}$/.test(cleaned);
          const isBare3or4BeforeWord =
            cellFirstNormalizedLen >= 6 &&
            /^\d{3,4}$/.test(cleaned) &&
            /^[^\S\r\n]+(?!(?:và|hoặc|and|or)(?![\p{L}\p{N}_]))[\p{L}%$]/u.test(afterToken);
          if (
            cellCodeCount > 0 &&
            !UNAMBIGUOUS_HS_CODE_RE.test(cleaned) &&
            (THOUSANDS_GROUPED_RE.test(cleaned) ||
              QUANTITY_UNIT_SUFFIX_RE.test(afterToken) ||
              (isBare1or2Digit && !allowedBareChapter) ||
              isBare3or4BeforeWord ||
              !isCodeShapedHsToken(cleaned))
          ) {
            continue;
          }
          recordHsToken(found, cleaned, rowIdx + 1);
          if (cellCodeCount === 0) {
            const firstNorm = normalizeHsCodeInput(cleaned);
            cellFirstNormalizedLen = firstNorm ? firstNorm.length : 0;
          }
          cellCodeCount += 1;
        }
      }
      rowIdx += 1;
    }
    i = rowIdx - 1;
  }

  return Array.from(found.values());
}

/**
 * Fetches JSON from a validated API endpoint with strict SSRF, origin, manual redirect,
 * timeout, and response-size guards.
 */
export async function safeFetchJson(
  url,
  {
    apiKey,
    expectedOrigin,
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
    secretList = [],
  }
) {
  const parsed = assertSafeApiEndpointUrl(url);
  if (expectedOrigin && parsed.origin !== expectedOrigin) {
    throw new Error(`Origin mismatch blocked by SSRF guard: expected ${expectedOrigin}.`);
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch() is unavailable in this Node.js runtime.");
  }

  let response;
  try {
    response = await fetchImpl(parsed.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
        "User-Agent": "dos-law-audit-citations",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new Error(redactSecrets(`HTTP request failed: ${rawMsg}`, [...secretList, apiKey]));
  }

  if (
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400)
  ) {
    throw new Error(
      `HTTP redirect (${response.status}) blocked by SSRF/redirect guard.`
    );
  }

  const contentLengthHeader = response.headers?.get?.("content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_HTTP_RESPONSE_BYTES) {
      throw new Error(`HTTP response exceeds maximum allowed size (${MAX_HTTP_RESPONSE_BYTES} bytes).`);
    }
  }

  let rawText = "";
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_HTTP_RESPONSE_BYTES) {
            await reader.cancel().catch(() => {});
            throw new Error(
              `HTTP response body exceeds maximum allowed size (${MAX_HTTP_RESPONSE_BYTES} bytes).`
            );
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock?.();
    }
    rawText = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
  } else {
    rawText = await response.text();
    if (Buffer.byteLength(rawText, "utf8") > MAX_HTTP_RESPONSE_BYTES) {
      throw new Error(
        `HTTP response body exceeds maximum allowed size (${MAX_HTTP_RESPONSE_BYTES} bytes).`
      );
    }
  }

  let data = null;
  if (rawText.trim().length > 0) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }
  }

  return { status: response.status, data, rawText };
}

function applyProcedureOfflineFixture(item) {
  const fixture = OFFLINE_PROCEDURE_FIXTURES[item.procedureCode];
  if (!fixture) {
    return item;
  }
  const warnings = [...(item.warnings ?? [])];
  if (fixture.has_drift_alert) {
    const driftMessages = (fixture.legal_bases ?? [])
      .filter((b) => b.drift_alert)
      .map((b) => b.drift_message || `Legal basis ${b.doc_number} drift (${b.drift_severity ?? "amended"}).`);
    warnings.push(
      driftMessages.length > 0
        ? `Offline fixture drift alert: ${driftMessages.join("; ")}`
        : "Offline fixture drift alert: verify legal bases on https://dichvucong.gov.vn/."
    );
  }
  return {
    ...item,
    fixtureMatched: true,
    procedureName: fixture.name,
    resolvedUri: isValidDvcqgSourceUrl(fixture.source_url) ? fixture.source_url : undefined,
    warnings,
  };
}

function applyHsOfflineFixture(item) {
  const fixture = OFFLINE_HS_CODE_FIXTURES[item.hsCode];
  if (!fixture) {
    return item;
  }
  return {
    ...item,
    fixtureMatched: true,
    hsDescription: fixture.description_vi,
    resolvedUri: fixture.source_doc_uri ?? fixture.code_formatted,
  };
}

async function verifyProcedureLive(item, { baseUrl, expectedOrigin, apiKey, asOfDate, fetchImpl, secretList, cache }) {
  if (!isValidTthcProcedureCode(item.procedureCode)) {
    return {
      ...item,
      status: "INVALID_PROCEDURE_CODE",
      invalid: true,
      error: `Pre-HTTP validation rejected procedure code "${item.procedureCode}".`,
    };
  }

  const cacheKey = `proc:${item.procedureCode}:${asOfDate ?? ""}`;
  let result = cache?.get(cacheKey);
  if (!result) {
    const qs = asOfDate ? `?as_of_date=${encodeURIComponent(asOfDate)}` : "";
    const endpointUrl = `${baseUrl}/procedures/${encodeURIComponent(item.procedureCode)}${qs}`;
    const res = await safeFetchJson(endpointUrl, {
      apiKey,
      expectedOrigin,
      fetchImpl,
      secretList,
    });

    if (res.status === 404) {
      result = {
        status: "UNRESOLVED",
        invalid: true,
        verified: false,
        error: "Procedure code not found in DVCQG registry.",
        warnings: [],
      };
    } else if (res.status >= 200 && res.status < 300) {
      const detail = res.data;
      if (
        !detail ||
        typeof detail !== "object" ||
        Array.isArray(detail) ||
        typeof detail.procedure_code !== "string" ||
        detail.procedure_code.trim() !== item.procedureCode ||
        typeof detail.state !== "string" ||
        detail.state.trim().length === 0 ||
        typeof detail.source_url !== "string" ||
        detail.source_url.trim().length === 0 ||
        typeof detail.has_drift_alert !== "boolean" ||
        !Array.isArray(detail.legal_bases)
      ) {
        throw new Error(
          `Malformed or mismatched ProcedureDetail payload from /procedures/${item.procedureCode}.`
        );
      }
      const warnings = [];
      let resolvedUri;
      if (!isValidDvcqgSourceUrl(detail.source_url)) {
        result = {
          status: "INVALID_DVCQG_URL",
          invalid: true,
          verified: false,
          error: "API returned non-allowlisted procedure source_url (must match https://dichvucong.gov.vn/).",
          warnings: [],
        };
      } else {
        resolvedUri = detail.source_url.trim();
      }

      if (!result) {
        const stateUpper = String(detail.state ?? "").toUpperCase();
        const isExpired =
          stateUpper === "EXPIRED" || stateUpper === "REPEALED" || stateUpper === "ABOLISHED";
        const hasDrift =
          detail.has_drift_alert === true ||
          (Array.isArray(detail.legal_bases) && detail.legal_bases.some((b) => b?.drift_alert === true));

        if (hasDrift) {
          const drifted = (Array.isArray(detail.legal_bases) ? detail.legal_bases : [])
            .filter((b) => b?.drift_alert)
            .map((b) => b.drift_message || `${b.doc_number ?? "legal basis"} (${b.drift_severity ?? "drift"})`);
          warnings.push(
            redactSecrets(
              drifted.length > 0
                ? `Legal-basis drift alert: ${drifted.join("; ")}`
                : "Legal-basis drift alert detected; verify latest filing requirements on https://dichvucong.gov.vn/.",
              [...secretList, apiKey]
            )
          );
        }

        result = {
          status: isExpired ? "EXPIRED" : hasDrift ? "DRIFT_ALERT" : "VALID",
          invalid: isExpired,
          verified: !isExpired,
          procedureName: typeof detail.name === "string" ? detail.name : undefined,
          resolvedUri,
          warnings,
          ...(isExpired ? { error: `Procedure state is ${stateUpper}.` } : {}),
        };
      }
    } else {
      const apiErrMsg =
        res.data?.error?.message ??
        res.data?.message ??
        (res.rawText ? res.rawText.slice(0, 200) : `HTTP ${res.status}`);
      throw new Error(
        redactSecrets(
          `Procedure lookup failed for "${item.procedureCode}" (HTTP ${res.status}): ${apiErrMsg}`,
          [...secretList, apiKey]
        )
      );
    }

    cache?.set(cacheKey, result);
  }

  return {
    ...item,
    ...result,
    warnings: [...(item.warnings ?? []), ...(result.warnings ?? [])],
  };
}

async function verifyHsCodeLive(item, { baseUrl, expectedOrigin, apiKey, asOfDate, fetchImpl, secretList, cache }) {
  const normalized = normalizeHsCodeInput(item.hsCode);
  if (normalized === null) {
    return {
      ...item,
      status: "INVALID_HS_CODE",
      invalid: true,
      error: `Pre-HTTP validation rejected HS code "${item.hsCode}".`,
    };
  }

  const cacheKey = `hs:${normalized}:${asOfDate ?? ""}`;
  let result = cache?.get(cacheKey);
  if (!result) {
    const qs = asOfDate ? `?as_of=${encodeURIComponent(asOfDate)}` : "";
    const endpointUrl = `${baseUrl}/hs-codes/${encodeURIComponent(normalized)}${qs}`;
    const res = await safeFetchJson(endpointUrl, {
      apiKey,
      expectedOrigin,
      fetchImpl,
      secretList,
    });

    if (res.status === 404) {
      result = {
        status: "UNRESOLVED",
        invalid: true,
        verified: false,
        error: "HS tariff code not found in Vietnam tariff schedule.",
        warnings: [],
      };
    } else if (res.status >= 200 && res.status < 300) {
      const detail = res.data;
      const isoRe = /^\d{4}-\d{2}-\d{2}$/;
      const hasValidRange =
        detail?.valid_range === null ||
        (Array.isArray(detail?.valid_range) &&
          detail.valid_range.length === 2 &&
          typeof detail.valid_range[0] === "string" &&
          isoRe.test(detail.valid_range[0]) &&
          (detail.valid_range[1] === null ||
            (typeof detail.valid_range[1] === "string" && isoRe.test(detail.valid_range[1]))));
      if (
        !detail ||
        typeof detail !== "object" ||
        Array.isArray(detail) ||
        typeof detail.code !== "string" ||
        normalizeHsCodeInput(detail.code) !== normalized ||
        !hasValidRange
      ) {
        throw new Error(`Malformed or mismatched HsCodeDetail payload from /hs-codes/${normalized}.`);
      }
      const warnings = [];
      if (detail.source_url && !isSafeHttpsSourceUrl(String(detail.source_url))) {
        warnings.push("Untrusted HS source_url ignored (must be public https:// without credentials).");
      }

      let status = "VALID";
      let invalid = false;
      let verified = true;
      let error;
      if (detail.valid_range === null) {
        warnings.push("HS tariff effective valid_range is unspecified; verify applicability with Vietnam Customs.");
      } else {
        const evalDate =
          asOfDate ||
          new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Ho_Chi_Minh",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(new Date());
        const [rangeStart, rangeEnd] = detail.valid_range;
        if (evalDate < rangeStart) {
          status = "NOT_YET_EFFECTIVE";
          invalid = true;
          verified = false;
          error = `HS tariff code is not yet effective until ${rangeStart}.`;
        } else if (typeof rangeEnd === "string" && evalDate >= rangeEnd) {
          status = "EXPIRED";
          invalid = true;
          verified = false;
          error = `HS tariff code expired on ${rangeEnd}.`;
        }
      }

      result = {
        status,
        invalid,
        verified,
        hsDescription: typeof detail.description_vi === "string" ? detail.description_vi : undefined,
        resolvedUri:
          typeof detail.source_doc_uri === "string" && detail.source_doc_uri
            ? detail.source_doc_uri
            : item.codeFormatted,
        warnings,
        ...(error ? { error } : {}),
      };
    } else {
      const apiErrMsg =
        res.data?.error?.message ??
        res.data?.message ??
        (res.rawText ? res.rawText.slice(0, 200) : `HTTP ${res.status}`);
      throw new Error(
        redactSecrets(
          `HS tariff lookup failed for "${normalized}" (HTTP ${res.status}): ${apiErrMsg}`,
          [...secretList, apiKey]
        )
      );
    }

    cache?.set(cacheKey, result);
  }

  return {
    ...item,
    ...result,
    warnings: [...(item.warnings ?? []), ...(result.warnings ?? [])],
  };
}

/**
 * Extracts and audits opt-in TTHC procedure codes and/or HS tariff codes in offline (dry-run
 * fixtures + syntax/allowlist) or live (REST API with SSRF/redirect guards) mode.
 */
export async function auditProcedureAndHsCitations({
  text,
  mode = "offline",
  auditProcedures = false,
  auditHsCodes = false,
  baseUrl,
  apiKey,
  asOfDate,
  fetchImpl = globalThis.fetch,
  secretList = [],
  cache = new Map(),
}) {
  if (!auditProcedures && !auditHsCodes) {
    return [];
  }

  const results = [];
  let expectedOrigin;
  let normalizedBaseUrl;
  if (mode === "live") {
    const parsedBase = assertSafeApiEndpointUrl(baseUrl);
    expectedOrigin = parsedBase.origin;
    normalizedBaseUrl = parsedBase.toString().replace(/\/+$/, "");
  }

  if (auditProcedures) {
    const procItems = findProcedureCitations(text);
    for (const item of procItems) {
      if (item.invalid || item.kind === "dvcqg_url") {
        results.push(item);
        continue;
      }
      if (mode === "offline") {
        results.push(applyProcedureOfflineFixture(item));
      } else {
        results.push(
          await verifyProcedureLive(item, {
            baseUrl: normalizedBaseUrl,
            expectedOrigin,
            apiKey,
            asOfDate,
            fetchImpl,
            secretList,
            cache,
          })
        );
      }
    }
  }

  if (auditHsCodes) {
    const hsItems = findHsCodeCitations(text);
    for (const item of hsItems) {
      if (item.invalid) {
        results.push(item);
        continue;
      }
      if (mode === "offline") {
        results.push(applyHsOfflineFixture(item));
      } else {
        results.push(
          await verifyHsCodeLive(item, {
            baseUrl: normalizedBaseUrl,
            expectedOrigin,
            apiKey,
            asOfDate,
            fetchImpl,
            secretList,
            cache,
          })
        );
      }
    }
  }

  return results;
}
