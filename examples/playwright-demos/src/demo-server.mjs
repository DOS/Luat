import { createHmac, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import http from "node:http";
import { extname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_DIR = fileURLToPath(new URL(".", import.meta.url));
export const DEFAULT_SITE_DIR = resolve(MODULE_DIR, "../../../site");
export const DEFAULT_WEBHOOK_SECRET = "dos-law-local-demo-webhook-secret-v1";
export const MAX_CATALOG_Q_LENGTH = 160;
export const MAX_HS_QUERY_LENGTH = 200;
export const MAX_PROCEDURE_PAGE_SIZE = 50;
export const DEFAULT_MAX_BODY_BYTES = 1_048_576; // 1 MiB
export const DEFAULT_REPLAY_WINDOW_SECONDS = 300; // +-5 minutes
export const DEFAULT_MAX_REPLAY_ENTRIES = 1_000;

export const NON_PROFESSIONAL_ADVICE_DISCLAIMER = Object.freeze({
  en: "Informational reference only — not legal, customs, tax, or professional advice. Verify official tariff schedules, administrative procedures (DVCQG), and legal texts with competent authorities or licensed counsel before acting.",
  vi: "Chỉ mang tính tham khảo thông tin — không phải tư vấn pháp lý, hải quan, thuế hay tư vấn chuyên môn. Vui lòng đối chiếu biểu thuế, thủ tục hành chính (DVCQG) và văn bản gốc với cơ quan có thẩm quyền hoặc luật sư hành nghề trước khi áp dụng.",
});

const HS_CODE_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const PROCEDURE_SLUG_RE = /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const HS_TARIFF_REGIMES = new Set([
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
const NON_IMPORT_DUTY_REGIMES = new Set(["VAT", "SCT", "EXPORT"]);
const ALLOWED_HS_CURRENCIES = new Set(["VND", "USD"]);

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_INT_RE = /^[1-9]\d*$/;
const SIGNATURE_RE = /^v1=[0-9a-f]{64}$/;

const SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
});

const MIME_TYPES = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".yaml": "application/yaml; charset=utf-8",
  ".yml": "application/yaml; charset=utf-8",
});

const MOCK_SEARCH_EVIDENCE = Object.freeze([
  {
    node_uri: "vn/luat/2019/45-2019-qh14/art-105",
    doc_uri: "vn/luat/2019/45-2019-qh14",
    doc_number: "45/2019/QH14",
    title: "Bộ luật Lao động 2019 — Điều 105: Thời giờ làm việc bình thường",
    doc_type: "luat",
    doc_type_label: "Luật",
    issuer: "Quốc hội",
    issued_date: "2019-11-20",
    effective_date: "2021-01-01",
    status: "effective",
    domains: ["labor"],
    jurisdiction_scope: "central",
    province_code: null,
    province_name: null,
    excerpt:
      "Thời giờ làm việc bình thường không quá 08 giờ trong 01 ngày và không quá 48 giờ trong 01 tuần.",
    highlights: [{ start: 0, end: 29 }],
  },
  {
    node_uri: "vn/luat/2019/45-2019-qh14/art-113",
    doc_uri: "vn/luat/2019/45-2019-qh14",
    doc_number: "45/2019/QH14",
    title: "Bộ luật Lao động 2019 — Điều 113: Nghỉ hằng năm",
    doc_type: "luat",
    doc_type_label: "Luật",
    issuer: "Quốc hội",
    issued_date: "2019-11-20",
    effective_date: "2021-01-01",
    status: "effective",
    domains: ["labor"],
    jurisdiction_scope: "central",
    province_code: null,
    province_name: null,
    excerpt:
      "Người lao động làm việc đủ 12 tháng cho một người sử dụng lao động thì được nghỉ hằng năm, hưởng nguyên lương theo hợp đồng lao động.",
    highlights: [{ start: 0, end: 36 }],
  },
]);

const MOCK_CATALOG_ITEMS = Object.freeze([
  {
    doc_uri: "vn/luat/2019/45-2019-qh14",
    doc_number: "45/2019/QH14",
    title: "Bộ luật Lao động",
    doc_type: "luat",
    issuer: "Quốc hội",
    issued_date: "2019-11-20",
    effective_date: "2021-01-01",
    status: "effective",
    domains: ["labor"],
    jurisdiction_scope: "central",
  },
  {
    doc_uri: "vn/vbhn/2023/15-vbhn-vpqh",
    doc_number: "15/VBHN-VPQH",
    title: "Văn bản hợp nhất Luật Quản lý thuế",
    doc_type: "vbhn",
    consolidation_type: "vbhn",
    issuer: "Văn phòng Quốc hội",
    issued_date: "2023-07-10",
    effective_date: "2023-07-10",
    status: "effective",
    domains: ["tax"],
    jurisdiction_scope: "central",
  },
  {
    doc_uri: "vn/nd/2020/145-2020-nd-cp",
    doc_number: "145/2020/NĐ-CP",
    title:
      "Nghị định quy định chi tiết và hướng dẫn thi hành một số điều của Bộ luật Lao động",
    doc_type: "nd",
    issuer: "Chính phủ",
    issued_date: "2020-12-14",
    effective_date: "2021-02-01",
    status: "effective",
    domains: ["labor"],
    jurisdiction_scope: "central",
  },
]);

const MOCK_TEMPLATES = Object.freeze([
  {
    id: "tpl-hdld-2026",
    slug: "hop-dong-lao-dong-khong-xac-dinh-thoi-han",
    title: "Hợp đồng lao động không xác định thời hạn",
    title_en: "Indefinite-Term Employment Contract",
    domain: "labor",
    format: "docx",
    legal_basis: ["vn/luat/2019/45-2019-qh14/art-20", "vn/luat/2019/45-2019-qh14/art-21"],
    updated_at: "2026-01-15",
    download_path: "/api/law/templates/tpl-hdld-2026/download",
  },
  {
    id: "tpl-bien-ban-thanh-ly-2026",
    slug: "bien-ban-thanh-ly-hop-dong-dich-vu",
    title: "Biên bản thanh lý hợp đồng dịch vụ",
    title_en: "Service Contract Liquidation Minutes",
    domain: "commercial",
    format: "docx",
    legal_basis: ["vn/bl/2015/91-2015-qh13/art-513"],
    updated_at: "2026-01-15",
    download_path: "/api/law/templates/tpl-bien-ban-thanh-ly-2026/download",
  },
]);

const MOCK_HS_CODES = Object.freeze([
  {
    code: "09012110",
    code_formatted: "0901.21.10",
    level: 8,
    chapter: "09",
    description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
    description_en: "Coffee, roasted, not decaffeinated, unground",
    mfn_rate_pct: 15,
    vat_rate_pct: 10,
    best_fta_regime: "EVFTA",
    best_fta_rate_pct: 0,
    rates: [
      {
        regime: "MFN",
        rate_pct: 15,
        co_form: null,
        source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
      },
      {
        regime: "EVFTA",
        rate_pct: 0,
        co_form: "EUR.1",
        source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
      },
      {
        regime: "VAT",
        rate_pct: 10,
        co_form: null,
        source_doc_uri: "vn/luat/2024/48-2024-qh15",
      },
    ],
  },
  {
    code: "84713020",
    code_formatted: "8471.30.20",
    level: 8,
    chapter: "84",
    description_vi: "Máy tính xách tay kể cả máy tính notebook và subnotebook",
    description_en: "Laptops including notebooks and subnotebooks",
    mfn_rate_pct: 0,
    vat_rate_pct: 10,
    best_fta_regime: "ATIGA",
    best_fta_rate_pct: 0,
    rates: [
      {
        regime: "MFN",
        rate_pct: 0,
        co_form: null,
        source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
      },
      {
        regime: "ATIGA",
        rate_pct: 0,
        co_form: "Form D",
        source_doc_uri: "vn/nd/2022/126-2022-nd-cp",
      },
      {
        regime: "VAT",
        rate_pct: 10,
        co_form: null,
        source_doc_uri: "vn/luat/2024/48-2024-qh15",
      },
    ],
  },
]);

const MOCK_PROCEDURES = Object.freeze([
  {
    id: "11111111-1111-4111-8111-111111111111",
    dvcqg_id: "1000123",
    procedure_code: "1.000123",
    slug: "dang-ky-thanh-lap-doanh-nghiep",
    name: "Đăng ký thành lập doanh nghiệp",
    formality_type: "TTHC",
    level: "province",
    agency_code: "G07",
    state: "active",
    is_full_process: true,
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
    has_drift_alert: true,
    legal_basis_count: 2,
    linked_legal_basis_count: 2,
    content_sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    legal_bases: [
      {
        id: "33333333-3333-4333-8333-333333333331",
        raw_code: "59/2020/QH14",
        doc_number: "59/2020/QH14",
        title: "Luật Doanh nghiệp",
        ordinal: 1,
        doc_uri: "vn/luat/2020/59-2020-qh14",
        effectiveness_status: "effective",
        is_partially_repealed: false,
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
      {
        id: "33333333-3333-4333-8333-333333333332",
        raw_code: "01/2021/NĐ-CP",
        doc_number: "01/2021/NĐ-CP",
        title: "Nghị định về đăng ký doanh nghiệp",
        ordinal: 2,
        doc_uri: "vn/nd/2021/01-2021-nd-cp",
        effectiveness_status: "expired",
        is_partially_repealed: false,
        drift_alert: true,
        drift_severity: "expired",
        drift_message:
          "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); verify latest DVCQG dossier forms.",
      },
    ],
    attachments: [],
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    dvcqg_id: "2002043",
    procedure_code: "2.002043.H26",
    slug: "cap-giay-chung-nhan-xuat-xu-hang-hoa-co-form-eur1",
    name: "Cấp Giấy chứng nhận xuất xứ hàng hóa (C/O mẫu EUR.1)",
    formality_type: "TTHC",
    level: "ministry",
    agency_code: "G06",
    state: "active",
    is_full_process: true,
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
    has_drift_alert: false,
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    content_sha256: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    legal_bases: [
      {
        id: "33333333-3333-4333-8333-333333333333",
        raw_code: "11/2020/TT-BCT",
        doc_number: "11/2020/TT-BCT",
        title: "Thông tư quy định Quy tắc xuất xứ hàng hóa trong Hiệp định EVFTA",
        ordinal: 1,
        doc_uri: "vn/tt/2020/11-2020-tt-bct",
        effectiveness_status: "effective",
        is_partially_repealed: false,
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
    attachments: [],
  },
]);

/**
 * Compute canonical DOS Legal Watch webhook signature:
 *   v1=<hex(HMAC-SHA256(secret, "<timestamp>.<rawBody>"))>
 */
export function signLegalWatchWebhook({ secret, timestamp, rawBody }) {
  const digest = createHmac("sha256", String(secret))
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
  return `v1=${digest}`;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Build a minimal valid PKZIP-framed .docx buffer (stored entry) with zero deps.
 */
function buildMinimalDocxBuffer(template) {
  const entryName = Buffer.from("[Content_Types].xml", "utf8");
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<!-- DOS/Luat offline demo template: ${template.id} -->` +
    `</Types>`;
  const fileData = Buffer.from(xml, "utf8");
  const fileCrc = crc32(fileData);

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0); // PK\x03\x04
  localHeader.writeUInt16LE(20, 4); // version needed
  localHeader.writeUInt16LE(0, 6); // flags
  localHeader.writeUInt16LE(0, 8); // compression: store
  localHeader.writeUInt16LE(0, 10); // mod time
  localHeader.writeUInt16LE(0, 12); // mod date
  localHeader.writeUInt32LE(fileCrc, 14);
  localHeader.writeUInt32LE(fileData.length, 18);
  localHeader.writeUInt32LE(fileData.length, 22);
  localHeader.writeUInt16LE(entryName.length, 26);
  localHeader.writeUInt16LE(0, 28); // extra len

  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0); // PK\x01\x02
  centralHeader.writeUInt16LE(20, 4); // version made by
  centralHeader.writeUInt16LE(20, 6); // version needed
  centralHeader.writeUInt16LE(0, 8);
  centralHeader.writeUInt16LE(0, 10);
  centralHeader.writeUInt16LE(0, 12);
  centralHeader.writeUInt16LE(0, 14);
  centralHeader.writeUInt32LE(fileCrc, 16);
  centralHeader.writeUInt32LE(fileData.length, 20);
  centralHeader.writeUInt32LE(fileData.length, 24);
  centralHeader.writeUInt16LE(entryName.length, 28);
  centralHeader.writeUInt16LE(0, 30);
  centralHeader.writeUInt16LE(0, 32);
  centralHeader.writeUInt16LE(0, 34);
  centralHeader.writeUInt16LE(0, 36);
  centralHeader.writeUInt32LE(0, 38);
  centralHeader.writeUInt32LE(0, 42); // local header offset

  const centralDirOffset = localHeader.length + entryName.length + fileData.length;
  const centralDirSize = centralHeader.length + entryName.length;

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // PK\x05\x06
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(centralDirOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([localHeader, entryName, fileData, centralHeader, entryName, eocd]);
}

function writeJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
    ...extraHeaders,
  });
  res.end(body);
}

function getSingleHeaderOrDuplicate(rawHeaders, targetLower) {
  const values = [];
  for (let i = 0; i < rawHeaders.length; i += 2) {
    if (String(rawHeaders[i]).toLowerCase() === targetLower) {
      values.push(String(rawHeaders[i + 1]));
    }
  }
  if (values.length > 1) {
    return { duplicate: true, value: null };
  }
  return { duplicate: false, value: values[0] ?? null };
}

function readRawBodyWithLimit(req, maxBytes) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on("data", (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        const err = new Error("Payload exceeds maximum allowed size");
        err.code = "PAYLOAD_TOO_LARGE";
        rejectPromise(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolvePromise(Buffer.concat(chunks).toString("utf8"));
    });

    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      rejectPromise(err);
    });
  });
}

function isInsideRoot(rootDir, targetPath) {
  const rel = relative(rootDir, targetPath);
  if (rel === "") return true;
  if (isAbsolute(rel)) return false;
  const normalized = rel.replace(/\\/g, "/");
  return normalized !== ".." && !normalized.startsWith("../");
}

function resolveSafeStaticPath(siteRoot, rawUrlPath) {
  // Reject traversal indicators before URL decoding
  if (
    rawUrlPath.includes("..") ||
    rawUrlPath.includes("\\") ||
    rawUrlPath.includes("\0") ||
    /%2e/i.test(rawUrlPath) ||
    /%5c/i.test(rawUrlPath) ||
    /%00/i.test(rawUrlPath)
  ) {
    return { status: 400, code: "INVALID_PATH" };
  }

  let decoded;
  try {
    decoded = decodeURIComponent(rawUrlPath);
  } catch {
    return { status: 400, code: "INVALID_PATH" };
  }

  if (decoded.includes("\0") || decoded.includes("\\")) {
    return { status: 400, code: "INVALID_PATH" };
  }

  const trimmed = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const segments = trimmed.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    return { status: 403, code: "PATH_TRAVERSAL_BLOCKED" };
  }

  const candidate = resolve(siteRoot, trimmed);
  if (!isInsideRoot(siteRoot, candidate)) {
    return { status: 403, code: "PATH_TRAVERSAL_BLOCKED" };
  }

  if (!existsSync(candidate)) {
    return { status: 404, code: "NOT_FOUND" };
  }

  let realCandidate;
  try {
    realCandidate = realpathSync(candidate);
  } catch {
    return { status: 404, code: "NOT_FOUND" };
  }

  if (!isInsideRoot(siteRoot, realCandidate)) {
    return { status: 403, code: "PATH_TRAVERSAL_BLOCKED" };
  }

  const stat = statSync(realCandidate);
  if (!stat.isFile()) {
    return { status: 404, code: "NOT_FOUND" };
  }

  return { status: 200, filePath: realCandidate };
}

export function createDemoServer(options = {}) {
  const siteDirInput = options.siteDir ?? DEFAULT_SITE_DIR;
  const siteRoot = existsSync(siteDirInput) ? realpathSync(siteDirInput) : resolve(siteDirInput);
  const webhookSecret = options.webhookSecret ?? DEFAULT_WEBHOOK_SECRET;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const replayWindowSeconds =
    options.replayWindowSeconds ?? DEFAULT_REPLAY_WINDOW_SECONDS;
  const maxReplayEntries = options.maxReplayEntries ?? DEFAULT_MAX_REPLAY_ENTRIES;
  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));

  // Bounded TTL replay cache: Map<deliveryId, expiresAtSeconds>
  const replayCache = new Map();

  function pruneExpiredReplayEntries(currentTs) {
    for (const [key, expiresAt] of replayCache.entries()) {
      if (expiresAt <= currentTs) {
        replayCache.delete(key);
      }
    }
  }

  function evictReplayCapacity() {
    while (replayCache.size >= maxReplayEntries) {
      const oldestKey = replayCache.keys().next().value;
      if (oldestKey === undefined) break;
      replayCache.delete(oldestKey);
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      await handleRequest(req, res);
    } catch {
      if (!res.headersSent) {
        writeJson(
          res,
          500,
          { error: { code: "INTERNAL_ERROR", message: "Unexpected server error." } },
          { "Cache-Control": "no-store" }
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  async function handleRequest(req, res) {
    const method = (req.method ?? "GET").toUpperCase();
    const rawUrl = req.url ?? "/";
    const rawPathOnly = rawUrl.split("?")[0] || "/";

    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl, "http://127.0.0.1");
    } catch {
      writeJson(res, 400, {
        error: { code: "INVALID_URL", message: "Malformed request URL." },
      });
      return;
    }

    const pathname = parsedUrl.pathname;

    // 1. Health check
    if (pathname === "/healthz" && method === "GET") {
      writeJson(
        res,
        200,
        {
          status: "ok",
          mode: "offline-demo",
          server: "dos-law-playwright-demos",
        },
        { "Cache-Control": "no-store" }
      );
      return;
    }

    // 2. Mock DOS Legal API: /api/law/search
    if (pathname === "/api/law/search" && (method === "GET" || method === "POST")) {
      let query = parsedUrl.searchParams.get("q") ?? "";
      let asOfDate = parsedUrl.searchParams.get("as_of_date") ?? "2026-01-15";
      if (method === "POST") {
        let rawBody;
        try {
          rawBody = await readRawBodyWithLimit(req, maxBodyBytes);
        } catch (err) {
          if (err?.code === "PAYLOAD_TOO_LARGE") {
            writeJson(res, 413, {
              error: { code: "PAYLOAD_TOO_LARGE", message: "Request body exceeds 1 MiB limit." },
            });
            return;
          }
          writeJson(res, 400, {
            error: { code: "BAD_REQUEST", message: "Failed to read request body." },
          });
          return;
        }
        try {
          const parsed = rawBody ? JSON.parse(rawBody) : {};
          query = typeof parsed.query === "string" ? parsed.query : query;
          if (typeof parsed.as_of_date === "string" && parsed.as_of_date) {
            asOfDate = parsed.as_of_date;
          }
        } catch {
          writeJson(res, 400, {
            error: { code: "INVALID_JSON", message: "Request body must be valid JSON." },
          });
          return;
        }
      }

      if (query.trim().length === 0) {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_QUERY_PARAM",
              message: "Query parameter 'q' (or JSON 'query') is required.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      writeJson(
        res,
        200,
        {
          query,
          query_as_of_date: asOfDate,
          answer_mode: "evidence_pack",
          confidence: 0.94,
          total: MOCK_SEARCH_EVIDENCE.length,
          evidence: MOCK_SEARCH_EVIDENCE,
          wiki_context: [
            {
              topic_slug: "thoi-gio-lam-viec-va-nghi-hang-nam",
              summary_excerpt:
                "Thời giờ làm việc bình thường tối đa 8 giờ/ngày, 48 giờ/tuần theo Điều 105 Bộ luật Lao động 2019.",
              source_version_ids: ["vn/luat/2019/45-2019-qh14"],
            },
          ],
          warnings: [],
        },
        { "Cache-Control": "no-store" }
      );
      return;
    }

    // 3. Mock DOS Legal API: /api/law/catalog (q > 160 -> 400, degraded -> Cache-Control: no-store)
    if (pathname === "/api/law/catalog" && method === "GET") {
      const q = parsedUrl.searchParams.get("q") ?? "";
      if (q.length > MAX_CATALOG_Q_LENGTH) {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_QUERY_PARAM",
              message: `Query parameter 'q' must not exceed ${MAX_CATALOG_Q_LENGTH} characters.`,
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const simulateDegraded =
        parsedUrl.searchParams.get("simulate_degraded") === "1" ||
        parsedUrl.searchParams.get("degraded") === "1" ||
        q.toLowerCase().includes("degraded");

      const docTypeFilter = parsedUrl.searchParams.get("doc_type");
      const items = docTypeFilter
        ? MOCK_CATALOG_ITEMS.filter((item) => item.doc_type === docTypeFilter)
        : [...MOCK_CATALOG_ITEMS];

      if (simulateDegraded) {
        writeJson(
          res,
          200,
          {
            items,
            total: items.length,
            page: 1,
            limit: 20,
            degraded: true,
            warnings: ["CATALOG_SEARCH_DEGRADED"],
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      writeJson(
        res,
        200,
        {
          items,
          total: items.length,
          page: 1,
          limit: 20,
          degraded: false,
          warnings: [],
        },
        { "Cache-Control": "public, max-age=60" }
      );
      return;
    }

    // 4. Mock DOS Legal API: /api/law/effectiveness (with VBHN badge)
    if (pathname === "/api/law/effectiveness" && method === "GET") {
      const docUri =
        parsedUrl.searchParams.get("doc_uri") ?? "vn/vbhn/2023/15-vbhn-vpqh";
      const asOfDate = parsedUrl.searchParams.get("as_of_date") ?? "2026-01-15";
      const isVbhn = docUri.startsWith("vn/vbhn/");

      writeJson(
        res,
        200,
        {
          doc_uri: docUri,
          as_of_date: asOfDate,
          status: "effective",
          doc_type: isVbhn ? "vbhn" : "luat",
          consolidation_type: isVbhn ? "vbhn" : null,
          is_consolidated: isVbhn,
          vbhn_badge: isVbhn
            ? {
                badge_code: "VBHN",
                label_vi: "Văn bản hợp nhất (VBHN)",
                label_en: "Consolidated Text (VBHN)",
                non_normative_notice: true,
                source_documents: [
                  "vn/luat/2019/38-2019-qh14",
                  "vn/luat/2022/03-2022-qh15",
                ],
              }
            : null,
          effective_from: isVbhn ? "2023-07-10" : "2021-01-01",
          effective_to: null,
        },
        { "Cache-Control": "no-store" }
      );
      return;
    }

    // 5. Mock DOS Legal API: /api/law/templates & .docx download
    if (pathname === "/api/law/templates" && method === "GET") {
      writeJson(
        res,
        200,
        {
          items: MOCK_TEMPLATES,
          total: MOCK_TEMPLATES.length,
        },
        { "Cache-Control": "no-store" }
      );
      return;
    }

    const templateDownloadMatch = pathname.match(
      /^\/api\/law\/templates\/([a-z0-9-]+)\/download$/i
    );
    if (templateDownloadMatch && method === "GET") {
      const templateId = templateDownloadMatch[1];
      const template = MOCK_TEMPLATES.find((t) => t.id === templateId);
      if (!template) {
        writeJson(
          res,
          404,
          { error: { code: "TEMPLATE_NOT_FOUND", message: "Template not found." } },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const docxBuffer = buildMinimalDocxBuffer(template);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${template.id}.docx"`,
        "Content-Length": docxBuffer.length,
        "Cache-Control": "no-store",
      });
      res.end(docxBuffer);
      return;
    }

    // 6. Mock DOS Legal API: /api/law/webhooks/legal-watch (HMAC-SHA256 + replay cache)
    if (pathname === "/api/law/webhooks/legal-watch" && method === "POST") {
      const tsHeader = getSingleHeaderOrDuplicate(
        req.rawHeaders,
        "x-dos-legal-timestamp"
      );
      const deliveryHeader = getSingleHeaderOrDuplicate(
        req.rawHeaders,
        "x-dos-legal-delivery-id"
      );
      const sigHeader = getSingleHeaderOrDuplicate(
        req.rawHeaders,
        "x-dos-legal-signature"
      );

      if (
        tsHeader.duplicate ||
        deliveryHeader.duplicate ||
        sigHeader.duplicate ||
        !tsHeader.value ||
        !deliveryHeader.value ||
        !sigHeader.value
      ) {
        writeJson(
          res,
          401,
          {
            error: {
              code: "WEBHOOK_SIGNATURE_INVALID",
              message:
                "Missing or duplicate required X-DOS-Legal-* webhook headers.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      if (!UUID_RE.test(deliveryHeader.value)) {
        writeJson(
          res,
          401,
          {
            error: {
              code: "WEBHOOK_SIGNATURE_INVALID",
              message: "X-DOS-Legal-Delivery-Id must be a valid UUID.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      if (!POSITIVE_INT_RE.test(tsHeader.value)) {
        writeJson(
          res,
          401,
          {
            error: {
              code: "WEBHOOK_SIGNATURE_INVALID",
              message:
                "X-DOS-Legal-Timestamp must be a positive integer Unix epoch.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const timestamp = Number(tsHeader.value);
      const currentTs = nowSeconds();
      if (Math.abs(currentTs - timestamp) > replayWindowSeconds) {
        writeJson(
          res,
          401,
          {
            error: {
              code: "WEBHOOK_REPLAY_EXPIRED",
              message: `X-DOS-Legal-Timestamp is outside the +-${replayWindowSeconds}s replay window.`,
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      let rawBody;
      try {
        rawBody = await readRawBodyWithLimit(req, maxBodyBytes);
      } catch (err) {
        if (err?.code === "PAYLOAD_TOO_LARGE") {
          writeJson(
            res,
            413,
            {
              error: {
                code: "PAYLOAD_TOO_LARGE",
                message: "Webhook body exceeds 1 MiB limit.",
              },
            },
            { "Cache-Control": "no-store" }
          );
          return;
        }
        writeJson(
          res,
          400,
          { error: { code: "BAD_REQUEST", message: "Unable to read webhook body." } },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      if (!SIGNATURE_RE.test(sigHeader.value)) {
        writeJson(
          res,
          401,
          {
            error: {
              code: "WEBHOOK_SIGNATURE_INVALID",
              message: "Invalid X-DOS-Legal-Signature format.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const expectedSig = signLegalWatchWebhook({
        secret: webhookSecret,
        timestamp: tsHeader.value,
        rawBody,
      });
      const providedBuf = Buffer.from(sigHeader.value, "utf8");
      const expectedBuf = Buffer.from(expectedSig, "utf8");
      if (
        providedBuf.length !== expectedBuf.length ||
        !timingSafeEqual(providedBuf, expectedBuf)
      ) {
        writeJson(
          res,
          401,
          {
            error: {
              code: "WEBHOOK_SIGNATURE_INVALID",
              message: "Webhook HMAC-SHA256 signature verification failed.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      let eventPayload;
      try {
        eventPayload = JSON.parse(rawBody);
      } catch {
        writeJson(
          res,
          400,
          { error: { code: "INVALID_JSON", message: "Webhook payload must be valid JSON." } },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      if (
        !eventPayload ||
        typeof eventPayload !== "object" ||
        typeof eventPayload.event_type !== "string" ||
        eventPayload.delivery_id !== deliveryHeader.value
      ) {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_WEBHOOK_PAYLOAD",
              message:
                "Webhook payload must include event_type and delivery_id matching X-DOS-Legal-Delivery-Id.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      pruneExpiredReplayEntries(currentTs);
      const deliveryId = deliveryHeader.value;
      const existingExpiry = replayCache.get(deliveryId);
      if (existingExpiry !== undefined && existingExpiry > currentTs) {
        writeJson(
          res,
          200,
          {
            received: true,
            duplicate: true,
            delivery_id: deliveryId,
            event_type: eventPayload.event_type,
          },
          {
            "Cache-Control": "no-store",
            "X-DOS-Demo-Replay-Hit": "true",
          }
        );
        return;
      }

      evictReplayCapacity();
      replayCache.set(
        deliveryId,
        Math.max(currentTs, timestamp) + replayWindowSeconds
      );
      writeJson(
        res,
        200,
        {
          received: true,
          duplicate: false,
          delivery_id: deliveryId,
          event_type: eventPayload.event_type,
        },
        {
          "Cache-Control": "no-store",
          "X-DOS-Demo-Replay-Hit": "false",
        }
      );
      return;
    }

    // 7. Mock DOS Legal API: /api/law/hs-codes (search, detail, tariff calculate)
    if (pathname === "/api/law/hs-codes" && method === "GET") {
      const hasQ = parsedUrl.searchParams.has("q");
      const q = (parsedUrl.searchParams.get("q") ?? "").trim();
      if (hasQ && (q.length === 0 || q.length > MAX_HS_QUERY_LENGTH)) {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_QUERY_PARAM",
              message: `Query parameter 'q' must be 1..${MAX_HS_QUERY_LENGTH} characters when provided.`,
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const rawPage = parsedUrl.searchParams.get("page");
      const page = rawPage === null ? 1 : Number(rawPage);
      if (!Number.isInteger(page) || page < 1 || page > 1000) {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_QUERY_PARAM",
              message: "Query parameter 'page' must be an integer between 1 and 1000.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const rawLimit = parsedUrl.searchParams.get("limit");
      const limit = rawLimit === null ? 10 : Number(rawLimit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_QUERY_PARAM",
              message: "Query parameter 'limit' must be an integer between 1 and 50.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const chapter = parsedUrl.searchParams.get("chapter");
      const rawLevel = parsedUrl.searchParams.get("level");
      const level = rawLevel === null ? null : Number(rawLevel);
      const regime = parsedUrl.searchParams.get("regime")?.toUpperCase() ?? null;
      const asOf = parsedUrl.searchParams.get("as_of") ?? "2026-01-15";
      const qLower = q.toLowerCase();
      const filtered = MOCK_HS_CODES.filter((item) => {
        if (chapter && item.chapter !== chapter) return false;
        if (level !== null && item.level !== level) return false;
        if (regime && !item.rates.some((r) => r.regime === regime)) return false;
        if (!hasQ) return true;
        return (
          item.code.includes(qLower) ||
          item.code_formatted.includes(qLower) ||
          item.description_vi.toLowerCase().includes(qLower) ||
          item.description_en.toLowerCase().includes(qLower)
        );
      });

      const offset = (page - 1) * limit;
      const pageItems = filtered.slice(offset, offset + limit);

      writeJson(
        res,
        200,
        {
          items: pageItems.map(({ rates: _rates, ...summary }) => summary),
          total: filtered.length,
          page,
          limit,
          as_of: asOf,
          disclaimer: NON_PROFESSIONAL_ADVICE_DISCLAIMER,
        },
        { "Cache-Control": "no-store" }
      );
      return;
    }

    if (pathname === "/api/law/hs-codes/calculate" && method === "POST") {
      let rawBody;
      try {
        rawBody = await readRawBodyWithLimit(req, maxBodyBytes);
      } catch (err) {
        if (err?.code === "PAYLOAD_TOO_LARGE") {
          writeJson(
            res,
            413,
            { error: { code: "PAYLOAD_TOO_LARGE", message: "Request body exceeds 1 MiB limit." } },
            { "Cache-Control": "no-store" }
          );
          return;
        }
        writeJson(
          res,
          400,
          { error: { code: "BAD_REQUEST", message: "Failed to read request body." } },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      let payload;
      try {
        payload = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        writeJson(
          res,
          400,
          { error: { code: "INVALID_JSON", message: "Request body must be valid JSON." } },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_JSON",
              message: "Request body must be a JSON object.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const hsCode = typeof payload.hs_code === "string" ? payload.hs_code.trim() : "";
      const cifValue = payload.cif_value;
      const currency =
        payload.currency === undefined
          ? "VND"
          : typeof payload.currency === "string"
            ? payload.currency.trim().toUpperCase()
            : "";
      const exchangeRateVnd =
        currency === "VND"
          ? null
          : payload.exchange_rate_vnd !== undefined
            ? payload.exchange_rate_vnd
            : 25_000;
      const requestedRegime =
        payload.regime === undefined
          ? "MFN"
          : typeof payload.regime === "string"
            ? payload.regime.trim().toUpperCase()
            : "";
      const asOf =
        typeof payload.as_of === "string" && payload.as_of.trim()
          ? payload.as_of.trim()
          : "2026-01-15";

      if (!HS_TARIFF_REGIMES.has(requestedRegime) || NON_IMPORT_DUTY_REGIMES.has(requestedRegime)) {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_TARIFF_REGIME",
              message:
                "Parameter 'regime' must be a valid import-duty HsTariffRegime (MFN, NORMAL, or preferential FTA; VAT/SCT/EXPORT are not import-duty regimes).",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const validSct =
        payload.sct_rate_pct === undefined ||
        (typeof payload.sct_rate_pct === "number" &&
          Number.isFinite(payload.sct_rate_pct) &&
          payload.sct_rate_pct >= 0 &&
          payload.sct_rate_pct <= 500);
      const validVat =
        payload.vat_rate_pct === undefined ||
        (typeof payload.vat_rate_pct === "number" &&
          Number.isFinite(payload.vat_rate_pct) &&
          payload.vat_rate_pct >= 0 &&
          payload.vat_rate_pct <= 100);

      if (
        !HS_CODE_RE.test(hsCode) ||
        typeof cifValue !== "number" ||
        !Number.isFinite(cifValue) ||
        cifValue <= 0 ||
        cifValue > 1_000_000_000_000_000 ||
        !ALLOWED_HS_CURRENCIES.has(currency) ||
        (currency !== "VND" &&
          (typeof exchangeRateVnd !== "number" ||
            !Number.isFinite(exchangeRateVnd) ||
            exchangeRateVnd <= 0 ||
            exchangeRateVnd > 1_000_000_000)) ||
        !validSct ||
        !validVat
      ) {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_TARIFF_CALC_INPUT",
              message:
                "Valid 2/4/6/8-digit hs_code, numeric cif_value (0..1e15), currency (VND|USD), exchange_rate_vnd, and bounded sct_rate_pct/vat_rate_pct are required.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const entry = MOCK_HS_CODES.find((item) => item.code === hsCode);
      if (!entry) {
        writeJson(
          res,
          404,
          { error: { code: "HS_CODE_NOT_FOUND", message: `HS code '${hsCode}' not found.` } },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const matchedRate = entry.rates.find(
        (r) => r.regime === requestedRegime && !NON_IMPORT_DUTY_REGIMES.has(r.regime)
      );
      const mfnFallback = entry.rates.find((r) => r.regime === "MFN");
      const selectedRate = matchedRate ?? mfnFallback;
      const fallbackNote = matchedRate
        ? ""
        : `Requested regime ${requestedRegime} has no published rate for HS ${entry.code}; applied MFN fallback. `;
      const cifValueVnd =
        currency === "VND" ? Math.round(cifValue) : Math.round(cifValue * exchangeRateVnd);
      const importDutyRatePct = selectedRate.rate_pct;
      const importDutyVnd = Math.round((cifValueVnd * importDutyRatePct) / 100);
      const sctRatePct = payload.sct_rate_pct ?? 0;
      const sctVnd = Math.round(((cifValueVnd + importDutyVnd) * sctRatePct) / 100);
      const vatRatePct = payload.vat_rate_pct ?? entry.vat_rate_pct;
      const vatVnd = Math.round(((cifValueVnd + importDutyVnd + sctVnd) * vatRatePct) / 100);
      const totalTaxVnd = importDutyVnd + sctVnd + vatVnd;
      const landedCostVnd = cifValueVnd + totalTaxVnd;

      writeJson(
        res,
        200,
        {
          hs_code: entry.code,
          code_formatted: entry.code_formatted,
          description_vi: entry.description_vi,
          regime: selectedRate.regime,
          co_form: selectedRate.co_form,
          as_of: asOf,
          cif_value: cifValue,
          currency,
          exchange_rate_vnd: exchangeRateVnd,
          cif_value_vnd: cifValueVnd,
          import_duty_rate_pct: importDutyRatePct,
          import_duty_rate_text: `${importDutyRatePct}%`,
          import_duty_vnd: importDutyVnd,
          sct_rate_pct: sctRatePct,
          sct_vnd: sctVnd,
          vat_rate_pct: vatRatePct,
          vat_rate_text: `${vatRatePct}%`,
          vat_vnd: vatVnd,
          total_tax_vnd: totalTaxVnd,
          landed_cost_vnd: landedCostVnd,
          source_doc_uri: selectedRate.source_doc_uri,
          notes: `${fallbackNote}${NON_PROFESSIONAL_ADVICE_DISCLAIMER.en} | ${NON_PROFESSIONAL_ADVICE_DISCLAIMER.vi}`,
        },
        { "Cache-Control": "no-store" }
      );
      return;
    }

    const hsDetailMatch = pathname.match(/^\/api\/law\/hs-codes\/([^/]+)$/);
    if (hsDetailMatch && method === "GET") {
      let rawCode;
      try {
        rawCode = decodeURIComponent(hsDetailMatch[1]);
      } catch {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_HS_CODE",
              message: "Malformed percent-encoding in HS code path parameter.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }
      const code = rawCode.replace(/\./g, "");
      if (!HS_CODE_RE.test(code)) {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_HS_CODE",
              message: "HS code must be 2, 4, 6, or 8 digits.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const entry = MOCK_HS_CODES.find((item) => item.code === code);
      if (!entry) {
        writeJson(
          res,
          404,
          { error: { code: "HS_CODE_NOT_FOUND", message: `HS code '${code}' not found.` } },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const regime = parsedUrl.searchParams.get("regime")?.toUpperCase();
      const asOf = parsedUrl.searchParams.get("as_of") ?? "2026-01-15";
      const rates = regime
        ? entry.rates.filter((r) => r.regime === regime || r.regime === "MFN" || r.regime === "VAT")
        : entry.rates;

      writeJson(
        res,
        200,
        {
          ...entry,
          rates,
          as_of: asOf,
          disclaimer: NON_PROFESSIONAL_ADVICE_DISCLAIMER,
        },
        { "Cache-Control": "no-store" }
      );
      return;
    }

    // 8. Mock DOS Legal API: /api/law/procedures (TTHC search + legal-basis drift detail)
    if (pathname === "/api/law/procedures" && method === "GET") {
      const rawPage = parsedUrl.searchParams.get("page");
      const page = rawPage === null ? 1 : Number(rawPage);
      if (!Number.isInteger(page) || page < 1 || page > 1000) {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_QUERY_PARAM",
              message: "Query parameter 'page' must be an integer between 1 and 1000.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const rawPageSize = parsedUrl.searchParams.get("page_size");
      const pageSize = rawPageSize === null ? 20 : Number(rawPageSize);
      if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PROCEDURE_PAGE_SIZE) {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_QUERY_PARAM",
              message: `Query parameter 'page_size' must be an integer between 1 and ${MAX_PROCEDURE_PAGE_SIZE}.`,
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const q = (parsedUrl.searchParams.get("q") ?? "").trim().toLowerCase();
      const level = parsedUrl.searchParams.get("level");
      const items = MOCK_PROCEDURES.filter((proc) => {
        if (level && proc.level !== level) return false;
        if (!q) return true;
        return (
          proc.procedure_code.toLowerCase().includes(q) ||
          proc.slug.toLowerCase().includes(q) ||
          proc.name.toLowerCase().includes(q)
        );
      });

      const offset = (page - 1) * pageSize;
      const pageItems = items.slice(offset, offset + pageSize);
      const totalPages = items.length === 0 ? 0 : Math.ceil(items.length / pageSize);

      writeJson(
        res,
        200,
        {
          items: pageItems.map(({ legal_bases: _lb, attachments: _att, ...summary }) => summary),
          pagination: {
            page,
            page_size: pageSize,
            total_items: items.length,
            total_pages: totalPages,
          },
          filters: {
            q: q || null,
            level: level ?? null,
            agency_code: parsedUrl.searchParams.get("agency_code") ?? null,
            category: parsedUrl.searchParams.get("category") ?? null,
            full_process: parsedUrl.searchParams.has("full_process")
              ? parsedUrl.searchParams.get("full_process") === "true"
              : null,
          },
          disclaimer: NON_PROFESSIONAL_ADVICE_DISCLAIMER,
        },
        { "Cache-Control": "no-store" }
      );
      return;
    }

    const procDetailMatch = pathname.match(/^\/api\/law\/procedures\/([^/]+)$/);
    if (procDetailMatch && method === "GET") {
      let codeOrSlug;
      try {
        codeOrSlug = decodeURIComponent(procDetailMatch[1]);
      } catch {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_PROCEDURE_ID",
              message: "Malformed percent-encoding in procedure path parameter.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }
      if (!PROCEDURE_SLUG_RE.test(codeOrSlug)) {
        writeJson(
          res,
          400,
          {
            error: {
              code: "INVALID_PROCEDURE_ID",
              message: "Invalid DVCQG procedure code or slug.",
            },
          },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const proc = MOCK_PROCEDURES.find(
        (item) => item.procedure_code === codeOrSlug || item.slug === codeOrSlug
      );
      if (!proc) {
        writeJson(
          res,
          404,
          { error: { code: "PROCEDURE_NOT_FOUND", message: `Procedure '${codeOrSlug}' not found.` } },
          { "Cache-Control": "no-store" }
        );
        return;
      }

      const asOfDate = parsedUrl.searchParams.get("as_of_date") ?? "2026-01-15";
      writeJson(
        res,
        200,
        {
          ...proc,
          as_of_date: asOfDate,
          disclaimer: NON_PROFESSIONAL_ADVICE_DISCLAIMER,
        },
        { "Cache-Control": "no-store" }
      );
      return;
    }

    // 9. Unknown /api/* route
    if (pathname.startsWith("/api/")) {
      writeJson(
        res,
        404,
        { error: { code: "NOT_FOUND", message: `Unknown API route: ${pathname}` } },
        { "Cache-Control": "no-store" }
      );
      return;
    }

    // 8. Safe static preview of site/
    if (method !== "GET" && method !== "HEAD") {
      writeJson(res, 405, {
        error: { code: "METHOD_NOT_ALLOWED", message: "Only GET and HEAD are allowed." },
      });
      return;
    }

    const staticResult = resolveSafeStaticPath(siteRoot, rawPathOnly);
    if (staticResult.status !== 200) {
      writeJson(
        res,
        staticResult.status,
        {
          error: {
            code: staticResult.code,
            message:
              staticResult.status === 404
                ? "Static asset not found."
                : "Requested path rejected by static confinement policy.",
          },
        },
        { "Cache-Control": "no-store" }
      );
      return;
    }

    const content = readFileSync(staticResult.filePath);
    const ext = extname(staticResult.filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? "application/octet-stream";

    res.writeHead(200, {
      ...SECURITY_HEADERS,
      "Content-Type": contentType,
      "Content-Length": content.length,
      "Cache-Control": "no-cache",
    });
    if (method === "HEAD") {
      res.end();
      return;
    }
    res.end(content);
  }

  function start({ host = "127.0.0.1", port = 0 } = {}) {
    return new Promise((resolvePromise, rejectPromise) => {
      server.once("error", rejectPromise);
      server.listen(port, host, () => {
        server.off("error", rejectPromise);
        const addr = server.address();
        const actualPort = typeof addr === "object" && addr ? addr.port : port;
        resolvePromise({
          host,
          port: actualPort,
          baseUrl: `http://${host}:${actualPort}`,
        });
      });
    });
  }

  function close() {
    return new Promise((resolvePromise, rejectPromise) => {
      if (!server.listening) {
        resolvePromise();
        return;
      }
      server.close((err) => {
        if (err) rejectPromise(err);
        else resolvePromise();
      });
    });
  }

  return { server, start, close, replayCache };
}

export async function startDemoServer(options = {}) {
  const instance = createDemoServer(options);
  const info = await instance.start({
    host: options.host ?? "127.0.0.1",
    port: options.port ?? 0,
  });
  return { ...instance, ...info };
}

// CLI entry point
const isDirectRun =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const port = Number.parseInt(process.env.PORT ?? "4173", 10);
  const host = process.env.HOST ?? "127.0.0.1";
  const running = await startDemoServer({ host, port });
  console.log(
    `[dos-law-demo-server] Listening on ${running.baseUrl} (offline static site/ + mock DOS Legal API)`
  );

  const shutdown = async () => {
    await running.close();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
