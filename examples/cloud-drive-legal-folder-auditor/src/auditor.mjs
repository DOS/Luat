/**
 * Batch Legal Folder Auditor & Incremental SHA-256 Content-Hash Cache
 * (`examples/cloud-drive-legal-folder-auditor/src/auditor.mjs`).
 *
 * Audits `.docx`, `.md`, and `.txt` files across Local, Google Drive v3, and Microsoft Graph
 * SharePoint/OneDrive folders for:
 * - Canonical ELI/AKN URIs (`vn/{doc_type}/{year}/{slug}`) -> `POST /v1/law/effectiveness`
 * - Vietnamese statutory numbers (including superseded chains:
 *     #545 Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` [2025-07-01],
 *     Law `58/2014/QH13` -> `41/2024/QH15` [2025-07-01],
 *     Law `13/2008/QH12` -> `48/2024/QH15` [2025-07-01],
 *     Decree `123/2020/NĐ-CP` -> `70/2025/NĐ-CP` [2025-06-01] -> `254/2026/NĐ-CP` [2026-07-01],
 *     PDPA Decree `13/2023/NĐ-CP` -> Law `91/2025/QH15` & Decree `356/2025/NĐ-CP` [2026-01-01])
 *   -> `POST /v1/law/citations/verify`
 * - VBHN (Văn bản hợp nhất) non-operative primary-source separation warnings
 * - Canonical DVCQG TTHC procedure codes (`2.002043`, `1.001193`, `1.004602`) -> `GET /v1/law/procedures/{code}`
 * - Vietnam HS tariff codes (`8471.30.20`, `0901.21.10`, `8517.13.00`, etc.) -> `GET /v1/law/hs-codes/{code}`
 * - Incremental SHA-256 content-hash cache (keyed by contentHash + asOfDate + mode)
 *   plus stable `sync_hash` (strictly excluding `as_of_date`) for idempotent downstream syncs.
 *
 * @license Apache-2.0
 */

import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  existsSync,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { extractTextFromBuffer } from "./docx-reader.mjs";
import { createSourceProvider } from "./providers.mjs";
import {
  assertSafeWorkspaceRoot,
  BILINGUAL_DISCLAIMER,
  buildLuatAppUriUrl,
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_MAX_JSON_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchJsonStrict,
  formatHsCodeDigits,
  formatVietnamIsoDate,
  isConsolidatedVbhn,
  isValidTthcProcedureCode,
  isWithinRoot,
  normalizeHsCodeInput,
  partitionOperativeAndVbhn,
  redactObjectDeep,
  redactSecrets,
  resolveSafeWorkspacePath,
  sanitizeDvcqgUrl,
  sanitizeOfficialLegalUrl,
  validateCanonicalUri,
  validateCanonicalUriSyntax,
  validateDosLawBaseUrl,
  validateIsoDate,
  validateProcedureCode,
  VBHN_WARNING,
} from "./security.mjs";

export const SEVERITY_RANK = Object.freeze({
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  none: 0,
});

export const CACHE_SCHEMA_VERSION = "1.0.0";
export const AUDIT_RULESET_VERSION = "0.54.0";
const MAX_CACHE_FILE_BYTES = 5 * 1024 * 1024; // 5 MiB
const O_NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0;

// Canonical 16 FTA tariff regimes per docs/openapi-v1.yaml `HsTariffRegime`
// (explicitly excludes non-FTA MFN, NORMAL, EXPORT, VAT, SCT)
export const FTA_TARIFF_REGIMES = Object.freeze(
  new Set([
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
  ])
);

const VALID_VERIFY_VERDICTS = Object.freeze(
  new Set(["supported", "partially_supported", "contradicted", "not_found", "expired"])
);
const VALID_EFFECTIVENESS_STATUSES = Object.freeze(
  new Set(["effective", "amended", "expired", "not_yet_effective"])
);

/**
 * Deterministic offline Vietnamese statutory fixtures covering all required superseded chains:
 * - #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP (2025-07-01)
 * - Social Insurance Law 58/2014/QH13 -> 41/2024/QH15 (2025-07-01)
 * - VAT Law 13/2008/QH12 -> 48/2024/QH15 (2025-07-01)
 * - E-Invoice Decrees 123/2020/NĐ-CP -> 70/2025/NĐ-CP (2025-06-01) -> 254/2026/NĐ-CP (2026-07-01)
 * - PDPA Decree 13/2023/NĐ-CP -> Law 91/2025/QH15 & Decree 356/2025/NĐ-CP (2026-01-01)
 * - VBHN consolidated non-operative texts
 */
export const OFFLINE_STATUTE_FIXTURES = Object.freeze({
  "01/2021/NĐ-CP": Object.freeze({
    doc_number: "01/2021/NĐ-CP",
    canonical_uri: "vn/nd/2021/01-nd-cp",
    title: "Nghị định về đăng ký doanh nghiệp",
    valid_from: "2021-01-04",
    expired_on: "2025-07-01",
    replaced_by_doc_number: "168/2025/NĐ-CP",
    replaced_by_uri: "vn/nd/2025/168-nd-cp",
    is_vbhn: false,
  }),
  "168/2025/NĐ-CP": Object.freeze({
    doc_number: "168/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/168-nd-cp",
    title: "Nghị định về đăng ký doanh nghiệp (thay thế NĐ 01/2021/NĐ-CP)",
    valid_from: "2025-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "58/2014/QH13": Object.freeze({
    doc_number: "58/2014/QH13",
    canonical_uri: "vn/luat/2014/58-2014-qh13",
    title: "Luật Bảo hiểm xã hội 2014 (đã hết hiệu lực từ 01/07/2025)",
    valid_from: "2016-01-01",
    expired_on: "2025-07-01",
    replaced_by_doc_number: "41/2024/QH15",
    replaced_by_uri: "vn/luat/2024/41-2024-qh15",
    is_vbhn: false,
  }),
  "41/2024/QH15": Object.freeze({
    doc_number: "41/2024/QH15",
    canonical_uri: "vn/luat/2024/41-2024-qh15",
    title: "Luật Bảo hiểm xã hội 2024 (thay thế Luật 58/2014/QH13)",
    valid_from: "2025-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "13/2008/QH12": Object.freeze({
    doc_number: "13/2008/QH12",
    canonical_uri: "vn/luat/2008/13-2008-qh12",
    title: "Luật Thuế giá trị gia tăng 2008 (đã hết hiệu lực từ 01/07/2025)",
    valid_from: "2009-01-01",
    expired_on: "2025-07-01",
    replaced_by_doc_number: "48/2024/QH15",
    replaced_by_uri: "vn/luat/2024/48-2024-qh15",
    is_vbhn: false,
  }),
  "48/2024/QH15": Object.freeze({
    doc_number: "48/2024/QH15",
    canonical_uri: "vn/luat/2024/48-2024-qh15",
    title: "Luật Thuế giá trị gia tăng 2024 (thay thế Luật 13/2008/QH12)",
    valid_from: "2025-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "123/2020/NĐ-CP": Object.freeze({
    doc_number: "123/2020/NĐ-CP",
    canonical_uri: "vn/nd/2020/123-nd-cp",
    title: "Nghị định quy định về hóa đơn, chứng từ",
    valid_from: "2022-07-01",
    amended_on: "2025-06-01",
    amended_by_doc_number: "70/2025/NĐ-CP",
    expired_on: "2026-07-01",
    replaced_by_doc_number: "254/2026/NĐ-CP",
    replaced_by_uri: "vn/nd/2026/254-nd-cp",
    is_vbhn: false,
  }),
  "70/2025/NĐ-CP": Object.freeze({
    doc_number: "70/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/70-nd-cp",
    title: "Nghị định sửa đổi, bổ sung Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
    valid_from: "2025-06-01",
    expired_on: "2026-07-01",
    replaced_by_doc_number: "254/2026/NĐ-CP",
    replaced_by_uri: "vn/nd/2026/254-nd-cp",
    is_vbhn: false,
  }),
  "254/2026/NĐ-CP": Object.freeze({
    doc_number: "254/2026/NĐ-CP",
    canonical_uri: "vn/nd/2026/254-nd-cp",
    title: "Nghị định về hóa đơn, chứng từ (thay thế NĐ 123/2020/NĐ-CP & 70/2025/NĐ-CP từ 01/07/2026)",
    valid_from: "2026-07-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "13/2023/NĐ-CP": Object.freeze({
    doc_number: "13/2023/NĐ-CP",
    canonical_uri: "vn/nd/2023/13-nd-cp",
    title: "Nghị định về bảo vệ dữ liệu cá nhân (hết hiệu lực từ 01/01/2026)",
    valid_from: "2023-07-01",
    expired_on: "2026-01-01",
    replaced_by_doc_number: "91/2025/QH15 & 356/2025/NĐ-CP",
    replaced_by_uri: "vn/luat/2025/91-2025-qh15",
    is_vbhn: false,
  }),
  "91/2025/QH15": Object.freeze({
    doc_number: "91/2025/QH15",
    canonical_uri: "vn/luat/2025/91-2025-qh15",
    title: "Luật Bảo vệ dữ liệu cá nhân 2025",
    valid_from: "2026-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "356/2025/NĐ-CP": Object.freeze({
    doc_number: "356/2025/NĐ-CP",
    canonical_uri: "vn/nd/2025/356-nd-cp",
    title: "Nghị định hướng dẫn Luật Bảo vệ dữ liệu cá nhân",
    valid_from: "2026-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "45/2019/QH14": Object.freeze({
    doc_number: "45/2019/QH14",
    canonical_uri: "vn/bl/2019/45-2019-qh14",
    title: "Bộ luật Lao động 2019",
    valid_from: "2021-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "59/2020/QH14": Object.freeze({
    doc_number: "59/2020/QH14",
    canonical_uri: "vn/luat/2020/59-2020-qh14",
    title: "Luật Doanh nghiệp 2020 (đã sửa đổi bởi Luật 76/2025/QH15 từ 01/07/2025)",
    valid_from: "2021-01-01",
    amended_on: "2025-07-01",
    amended_by_doc_number: "76/2025/QH15",
    expired_on: null,
    is_vbhn: false,
  }),
  "91/2015/QH13": Object.freeze({
    doc_number: "91/2015/QH13",
    canonical_uri: "vn/bl/2015/91-2015-qh13",
    title: "Bộ luật Dân sự 2015",
    valid_from: "2017-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "26/2023/NĐ-CP": Object.freeze({
    doc_number: "26/2023/NĐ-CP",
    canonical_uri: "vn/nd/2023/26-2023-nd-cp",
    title: "Nghị định về Biểu thuế xuất khẩu, Biểu thuế nhập khẩu ưu đãi",
    valid_from: "2023-07-15",
    expired_on: null,
    is_vbhn: false,
  }),
  "60/2014/QH13": Object.freeze({
    doc_number: "60/2014/QH13",
    canonical_uri: "vn/luat/2014/60-2014-qh13",
    title: "Luật Hộ tịch 2014",
    valid_from: "2016-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "09/2017/QH14": Object.freeze({
    doc_number: "09/2017/QH14",
    canonical_uri: "vn/luat/2017/09-2017-qh14",
    title: "Luật Du lịch 2017",
    valid_from: "2018-01-01",
    expired_on: null,
    is_vbhn: false,
  }),
  "11/VBHN-VPQH": Object.freeze({
    doc_number: "11/VBHN-VPQH",
    canonical_uri: "vn/vbhn/2022/11-vbhn-vpqh",
    title: "Văn bản hợp nhất Luật Sở hữu trí tuệ (chỉ mang tính biên tập tham khảo)",
    valid_from: "2022-07-08",
    expired_on: null,
    is_vbhn: true,
    primary_doc_number: "50/2005/QH11 & 07/2022/QH15",
    primary_uri: "vn/luat/2005/50-2005-qh11",
  }),
  "05/VBHN-BTC": Object.freeze({
    doc_number: "05/VBHN-BTC",
    canonical_uri: "vn/vbhn/2024/05-vbhn-btc",
    title: "Văn bản hợp nhất quy định về hóa đơn, chứng từ (chỉ mang tính biên tập tham khảo)",
    valid_from: "2024-03-01",
    expired_on: null,
    is_vbhn: true,
    primary_doc_number: "254/2026/NĐ-CP",
    primary_uri: "vn/nd/2026/254-nd-cp",
  }),
});

export const OFFLINE_PROCEDURE_FIXTURES = Object.freeze({
  "2.002043": Object.freeze({
    procedure_code: "2.002043",
    name: "Đăng ký thành lập công ty cổ phần",
    state: "UPDATED",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
    has_drift_alert: true,
    drift_effective_from: "2025-07-01",
    legal_bases: [
      {
        doc_number: "01/2021/NĐ-CP",
        effectiveness_status: "expired",
        drift_alert: true,
        drift_severity: "expired",
        drift_effective_from: "2025-07-01",
        drift_message:
          "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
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

const URI_TO_DOC_MAP = (() => {
  const map = new Map();
  for (const [docNum, fixture] of Object.entries(OFFLINE_STATUTE_FIXTURES)) {
    map.set(fixture.canonical_uri, fixture);
    if (fixture.canonical_uri.startsWith("vn/nd/")) {
      const parts = fixture.canonical_uri.split("/");
      if (parts.length === 4) {
        const longSuffix = `-${parts[2]}-nd-cp`;
        const alias = parts[3].endsWith(longSuffix)
          ? `vn/nd/${parts[2]}/${parts[3].slice(0, -longSuffix.length)}-nd-cp`
          : `vn/nd/${parts[2]}/${parts[3].replace("-nd-cp", longSuffix)}`;
        if (alias !== fixture.canonical_uri) {
          map.set(alias, fixture);
        }
      }
    }
    map.set(docNum.toUpperCase(), fixture);
  }
  return map;
})();

function lookupOfflineStatuteFixture(entity) {
  if (entity.canonicalUri) {
    const uri = entity.canonicalUri.toLowerCase();
    if (URI_TO_DOC_MAP.has(uri)) return URI_TO_DOC_MAP.get(uri);
    for (const [baseUri, fixture] of URI_TO_DOC_MAP.entries()) {
      if (baseUri.startsWith("vn/") && uri.startsWith(`${baseUri}/`)) {
        return fixture;
      }
    }
  }
  if (entity.citedDocNumber) {
    const key = entity.citedDocNumber.toUpperCase().replace(/\/ND-CP$/, "/NĐ-CP");
    if (OFFLINE_STATUTE_FIXTURES[key]) return OFFLINE_STATUTE_FIXTURES[key];
  }
  return null;
}

// Linear-time entity extraction regexes (ReDoS-safe: bounded quantifiers, no overlapping \s*)
const CANONICAL_URI_RE =
  /(?<![A-Za-z0-9._-])(vn\/[a-z0-9_-]{1,16}\/\d{4}\/[a-z0-9._-]{1,64}(?:\/[a-z0-9._-]{1,48}){0,8})\/?(?![A-Za-z0-9._/-])/gi;
const STATUTORY_NUMBER_RE =
  /(?<!\d)(\d{1,4}\/\d{4}\/(?:QH\d{1,2}|N[ĐD]-CP|(?:TT|TTLT|Q[ĐD]|NQ|PL|CT|VBHN)(?:-[A-ZĐ0-9]{1,12}){1,10}|UBTVQH\d{1,2})|\d{1,5}\/(?:VBHN|Q[ĐD]|CT|NQ)(?:-[A-ZĐ0-9]{1,12}){1,10})(?![\p{L}\p{N}])/giu;
const PRECEDING_ARTICLE_RE = /([ĐđDd]i[eề]u\s+\d+[a-z]?)(?![\p{L}\p{N}])/giu;
const TTHC_CODE_EXTRACT_RE =
  /(?<![\p{L}\p{N}._-])([123]\.\d{6}(?:\.\d{3}\.\d{2}\.\d{2})?(?:\.[A-Z]\d{2,3})?)(?![\p{L}\p{N}_-]|\.(?:[\p{L}\p{N}.]))/gu;
const TTHC_CONTEXT_LINE_RE =
  /(?:\btthc\b|th[uủ][^\S\r\n]+t[uụ]c|ma_thu_tuc|dichvucong|dvcqg|procedure)/iu;
const HS_DOTTED_RE =
  /(?<![\p{L}\p{N}._-])(\d{4}\.\d{2}(?:\.\d{2})?)(?![\p{L}\p{N}_-]|\.(?:[\p{L}\p{N}.]))/gu;
const HS_CONTEXTUAL_RE =
  /(?:m[aã][^\S\r\n]{1,8}hs|hs[^\S\r\n]{0,8}codes?|hs[^\S\r\n]{0,8}tariff|bi[eể]u[^\S\r\n]{1,8}thu[eế][^\S\r\n]{1,8}hs|\bhs\b)(?:[^\S\r\n]{0,16}\([^()\r\n]{1,32}\))?(?:[^\S\r\n]{1,16}(?:l[aà]|is)(?:[^\S\r\n]{0,16}[:#|\\-][^\S\r\n]{0,16}|[^\S\r\n]{1,16})|[^\S\r\n]{0,16}[:#|\\-][^\S\r\n]{0,16}|[^\S\r\n]{1,16})(\d{4}(?:\.\d{2}){1,2}|\d{6}|\d{8})(?![\p{L}\p{N}_-]|\.(?:[\p{L}\p{N}.]))/giu;
const HS_LIST_CONTINUATION_RE =
  /^(?:[^\S\r\n]*[,;/][^\S\r\n]*(?:(?:v[aà]|and|or)[^\S\r\n]+)?|[^\S\r\n]+(?:v[aà]|and|or)[^\S\r\n]+)(\d{4}(?:\.\d{2}){1,2}|\d{6}|\d{8})(?![\p{L}\p{N}_-]|\.(?:[\p{L}\p{N}.]))/iu;
const QUANTITY_OR_CURRENCY_SUFFIX_RE =
  /^[^\S\r\n]+(?:chi[eế]c|c[aá]i|b[oộ]|kg|g|t[aấ]n|l[ií]t|m[eé]t|th[uù]ng|h[oộ]p|pcs|units?|vnd|vn[đd]|usd|eur|[đd][oồ]ng)(?![\p{L}\p{N}_])/iu;

const HS_EXPLICIT_LABEL_RE =
  /(?:m[aã][^\S\r\n]+hs|hs[^\S\r\n]*codes?|hs[^\S\r\n]*tariff|bi[eể]u[^\S\r\n]+thu[eế][^\S\r\n]+hs|\bhs\b)/iu;
const HS_WHOLE_HEADER_RE = /^(?:m[aã](?:[^\S\r\n]+s[oố])?[^\S\r\n]+hs|hs[^\S\r\n]*codes?|hs[^\S\r\n]*tariff|hs)$/iu;
const TTHC_WHOLE_HEADER_RE = /^(?:m[aã](?:[^\S\r\n]+s[oố])?[^\S\r\n]+tthc|m[aã][^\S\r\n]+th[uủ][^\S\r\n]+t[uụ]c|tthc)$/iu;
const HS_WHOLE_CELL_CODE_RE = /^(\d{4}\.\d{2}(?:\.\d{2})?|\d{6}|\d{8})$/;
const HS_LEADING_BULLET_CODE_RE = /^(\d{4}\.\d{2}\.\d{2}|\d{8})(?=$|[\s:-])/;

function looksLikeCompactCalendarDate(digits) {
  if (digits.length !== 8) return false;
  const year = Number(digits.slice(0, 4));
  const month = Number(digits.slice(4, 6));
  const day = Number(digits.slice(6, 8));
  return year >= 1990 && year <= 2050 && month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

function isInsideNonLuatUrl(line, matchIndex) {
  const floor = Math.max(0, matchIndex - 2048);
  let tokStart = matchIndex;
  while (tokStart > floor && !/[\s"'`<>()[\]{},;|*_~“”‘’«»=]/.test(line[tokStart - 1])) {
    tokStart -= 1;
  }
  let prefix = line.slice(tokStart, matchIndex);
  // Strip a non-URL label prefix like `URI:` or Vietnamese `Nguồn:` (not followed by `//`)
  if (/^[\p{L}\p{N}._-]{1,32}:$/u.test(prefix)) {
    prefix = "";
  }
  if (!prefix) return false;
  // When `vn/` is preceded by any host or relative path (e.g. `www.pwc.com/`, `assets/`, `https://evil/`),
  // accept ONLY if the enclosing host is strictly `luat.app` (`/`, `/law/`, or `/uri/`).
  return !/^(?:https?:\/\/)?luat\.app\/(?:(?:law|uri)\/)?$/i.test(prefix);
}

function normalizeLineForLegalMatch(line) {
  return String(line ?? "")
    .normalize("NFC")
    .replace(/[\u2010\u2011\u2012\u2013\u2212]/g, "-")
    .replace(/\u00D0/g, "Đ")
    .replace(/\u00F0/g, "đ");
}

function normalizeTthcProcedureCode(rawCode) {
  const trimmed = String(rawCode || "").trim();
  return trimmed.replace(/^([123]\.\d{6})\.\d{3}\.\d{2}\.\d{2}(\.[A-Z]\d{2,3})?$/, "$1$2");
}

function buildMatchClaimWindow(line, matchStart, matchLength, maxLen = 320) {
  const trimmed = line.trim();
  if (trimmed.length <= maxLen) return trimmed;
  const center = matchStart + Math.floor(matchLength / 2);
  let start = Math.max(0, center - Math.floor(maxLen / 2));
  let end = Math.min(line.length, start + maxLen);
  if (end - start < maxLen) {
    start = Math.max(0, end - maxLen);
  }
  if (matchStart < start) {
    start = matchStart;
    end = Math.min(line.length, start + maxLen);
  } else if (matchStart + matchLength > end) {
    end = matchStart + matchLength;
    start = Math.max(0, end - maxLen);
  }
  return line.slice(start, end).trim();
}

function looksLikeDottedCalendarDate(rawToken) {
  const m = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(rawToken);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return year >= 1990 && year <= 2050 && month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

/**
 * Extracts Canonical ELI/AKN URIs, Vietnamese statutory numbers, DVCQG TTHC procedure codes,
 * and Vietnam HS codes from document lines with 1-based line numbers.
 *
 * @param {string | string[]} input
 */
export function extractLegalEntities(input) {
  const lines = Array.isArray(input)
    ? input.map((l) => String(l ?? ""))
    : String(input ?? "").replace(/\r\n?/g, "\n").split("\n");

  const canonicalUris = [];
  const statuteCitations = [];
  const procedureCodes = [];
  const hsCodes = [];

  const seenUris = new Set();
  const seenStatutes = new Set();
  const seenProcedures = new Set();
  const seenHs = new Set();

function trimTrailingPunctuationLinear(str) {
  let end = str.length;
  while (end > 0) {
    const ch = str.charCodeAt(end - 1);
    // '.', ',', ';', ':'
    if (ch === 46 || ch === 44 || ch === 59 || ch === 58) {
      end -= 1;
    } else {
      break;
    }
  }
  return end === str.length ? str : str.slice(0, end);
}

function stripLeadingBulletLinear(str) {
  const m = /^(?:[-*•]+[^\S\r\n]*|\d+[.)][^\S\r\n]+)/.exec(str);
  return m ? str.slice(m[0].length) : str;
}

  let activeTthcSection = false;
  let activeHsSection = false;
  // Table header rank: 0 = none, 1 = single-cell provisional weak, 2 = single-cell provisional exact,
  // 3 = multi-cell weak, 4 = multi-cell exact. Any multi-cell header (exact or weak) overrides a
  // provisional single-non-empty-cell header (e.g. merged title row `| Danh mục mã HS | | |`), while
  // standalone 1-column (`| Mã HS |`) and blank-sibling (`| | Mã HS |`) headers still lock cleanly.
  let activeTthcTableCol = -1;
  let activeTthcHeaderRank = 0;
  let activeHsTableCol = -1;
  let activeHsHeaderRank = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const rawLine = normalizeLineForLegalMatch(lines[i]);
    const trimmedLine = rawLine.trim();
    if (!trimmedLine) {
      // Blank lines terminate tables and carried label sections cleanly
      activeHsTableCol = -1;
      activeHsHeaderRank = 0;
      activeTthcTableCol = -1;
      activeTthcHeaderRank = 0;
      activeHsSection = false;
      activeTthcSection = false;
      continue;
    }

    const isMdTableRow = trimmedLine.includes("|");
    const isBulletLine = /^(?:[-*•]+|\d+[.)])\s+/.test(trimmedLine);
    const hasTthcContextOnLine = TTHC_CONTEXT_LINE_RE.test(rawLine);
    // Blank out Markdown emphasis markers (`*`, `_`, `` ` ``) with equal-length spaces so
    // `**Mã HS:** 84713020` and `Mã HS: **84713020**` match cleanly with exact offsets.
    const hsLine = rawLine.replace(/[*_`]/g, " ");
    const hasHsLabelOnLine = HS_EXPLICIT_LABEL_RE.test(hsLine);
    const cellContainsHsCode = (cell) =>
      cell.split(/[\s,;/]+/).some((tok) => HS_WHOLE_CELL_CODE_RE.test(tok));

    let mdCells = null;
    if (isMdTableRow) {
      mdCells = trimmedLine
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((c) => c.replace(/[*_`]/g, "").trim());
      const isSeparatorRow = mdCells.every((c) => /^:?-{2,}:?$/.test(c));
      const nonEmptyCount = mdCells.filter((c) => c.length > 0).length;
      if (!isSeparatorRow && nonEmptyCount >= 1) {
        const nextTrimmed = i + 1 < lines.length ? String(lines[i + 1] ?? "").trim() : "";
        const nextIsSeparator =
          nextTrimmed.includes("|") &&
          nextTrimmed
            .replace(/^\||\|$/g, "")
            .split("|")
            .every((c) => /^:?-{2,}:?$/.test(c.trim()));

        const exactHsIdx = mdCells.findIndex((c) => HS_WHOLE_HEADER_RE.test(c));
        const weakHsIdx = exactHsIdx === -1 ? mdCells.findIndex((c) => HS_EXPLICIT_LABEL_RE.test(c)) : -1;
        const candidateHsRank =
          exactHsIdx !== -1
            ? nonEmptyCount >= 2
              ? 4
              : 2
            : weakHsIdx !== -1
              ? nonEmptyCount >= 2
                ? 3
                : 1
              : 0;
        const rowHasNoHsCodes = mdCells.every((c) => !cellContainsHsCode(c));
        if (rowHasNoHsCodes) {
          if (candidateHsRank > 0 && (candidateHsRank > activeHsHeaderRank || nextIsSeparator)) {
            activeHsTableCol = exactHsIdx !== -1 ? exactHsIdx : weakHsIdx;
            activeHsHeaderRank = candidateHsRank;
          } else if (nextIsSeparator) {
            activeHsTableCol = -1;
            activeHsHeaderRank = 0;
          }
        }

        const exactTthcIdx = mdCells.findIndex((c) => TTHC_WHOLE_HEADER_RE.test(c));
        const weakTthcIdx =
          exactTthcIdx === -1 ? mdCells.findIndex((c) => TTHC_CONTEXT_LINE_RE.test(c)) : -1;
        const candidateTthcRank =
          exactTthcIdx !== -1
            ? nonEmptyCount >= 2
              ? 4
              : 2
            : weakTthcIdx !== -1
              ? nonEmptyCount >= 2
                ? 3
                : 1
              : 0;
        const rowHasNoTthcCodes = mdCells.every((c) => !/^[123]\.\d{6}/.test(c));
        if (rowHasNoTthcCodes) {
          if (
            candidateTthcRank > 0 &&
            (candidateTthcRank > activeTthcHeaderRank || nextIsSeparator)
          ) {
            activeTthcTableCol = exactTthcIdx !== -1 ? exactTthcIdx : weakTthcIdx;
            activeTthcHeaderRank = candidateTthcRank;
          } else if (nextIsSeparator) {
            activeTthcTableCol = -1;
            activeTthcHeaderRank = 0;
          }
        }
      }
    } else {
      activeHsTableCol = -1;
      activeHsHeaderRank = 0;
      activeTthcTableCol = -1;
      activeTthcHeaderRank = 0;
    }

    const strippedBulletLine =
      trimmedLine.length <= 96
        ? trimTrailingPunctuationLinear(stripLeadingBulletLinear(trimmedLine)).trim()
        : "";
    const isShortCell = trimmedLine.length <= 48 && !/[.!?]\s+\S/.test(trimmedLine);
    const isOtherLabelHeading = trimmedLine.endsWith(":");

    if (hasTthcContextOnLine) {
      activeTthcSection = true;
    } else if (
      isOtherLabelHeading ||
      (!isMdTableRow &&
        !isBulletLine &&
        !isShortCell &&
        !/^[123]\.\d{6}/.test(strippedBulletLine))
    ) {
      activeTthcSection = false;
    }

    if (hasHsLabelOnLine) {
      activeHsSection = true;
    } else if (
      isOtherLabelHeading ||
      (!isMdTableRow &&
        !isBulletLine &&
        !isShortCell &&
        !HS_WHOLE_CELL_CODE_RE.test(strippedBulletLine))
    ) {
      activeHsSection = false;
    }

    // 1. Canonical ELI/AKN URIs
    CANONICAL_URI_RE.lastIndex = 0;
    let uMatch;
    while ((uMatch = CANONICAL_URI_RE.exec(rawLine)) !== null) {
      if (isInsideNonLuatUrl(rawLine, uMatch.index)) continue;
      const candidate = uMatch[1].replace(/[.,;:)\]/]+$/, "");
      const key = `${candidate.toLowerCase()}@${lineNum}`;
      if (seenUris.has(key)) continue;
      seenUris.add(key);

      const syntaxErr = validateCanonicalUriSyntax(candidate);
      canonicalUris.push({
        kind: "canonical_uri",
        raw: candidate,
        canonicalUri: candidate.toLowerCase(),
        line: lineNum,
        claimText: buildMatchClaimWindow(rawLine, uMatch.index, candidate.length),
        invalidSyntax: Boolean(syntaxErr),
        syntaxError: syntaxErr,
        isVbhn: isConsolidatedVbhn(candidate),
      });
    }

    // 2. Statutory document numbers
    STATUTORY_NUMBER_RE.lastIndex = 0;
    let lastStatuteEnd = 0;
    let sMatch;
    while ((sMatch = STATUTORY_NUMBER_RE.exec(rawLine)) !== null) {
      const rawDoc = sMatch[1];
      const normalizedDoc = rawDoc.toUpperCase().replace(/\/ND-CP$/, "/NĐ-CP");
      const windowStart = Math.max(lastStatuteEnd, sMatch.index - 48);
      lastStatuteEnd = sMatch.index + rawDoc.length;

      const prefixWindow = rawLine.slice(windowStart, sMatch.index);
      let article = null;
      PRECEDING_ARTICLE_RE.lastIndex = 0;
      let aMatch;
      while ((aMatch = PRECEDING_ARTICLE_RE.exec(prefixWindow)) !== null) {
        article = aMatch[1];
      }

      const key = `${normalizedDoc}@${(article || "").toLowerCase()}@${lineNum}`;
      if (seenStatutes.has(key)) continue;
      seenStatutes.add(key);

      const immediatePrefix = rawLine.slice(Math.max(windowStart, sMatch.index - 28), sMatch.index);
      const precededByVbhnLabel = /v[aă]n\s+b[aả]n\s+h[oợ]p\s+nh[aấ]t\s*(?:s[oố]\s*)?$/i.test(
        immediatePrefix
      );

      statuteCitations.push({
        kind: "statute",
        raw: rawDoc,
        citedDocNumber: normalizedDoc,
        citedArticle: article,
        line: lineNum,
        claimText: buildMatchClaimWindow(rawLine, sMatch.index, rawDoc.length),
        invalidSyntax: false,
        syntaxError: null,
        isVbhn: isConsolidatedVbhn(normalizedDoc) || precededByVbhnLabel,
      });
    }

    // 3. Canonical DVCQG TTHC procedure codes (supports same-line label, carried table/bullet
    //    context, standalone cell/bullet lines, or known canonical codes; rejects inline unlabeled decimals)
    TTHC_CODE_EXTRACT_RE.lastIndex = 0;
    let pMatch;
    while ((pMatch = TTHC_CODE_EXTRACT_RE.exec(rawLine)) !== null) {
      const rawCode = pMatch[1];
      const code = normalizeTthcProcedureCode(rawCode);
      if (!isValidTthcProcedureCode(code)) continue;
      const baseCode = code.replace(/^([123]\.\d{6})\.[A-Z]\d{2,3}$/, "$1");
      const isStandaloneCell = strippedBulletLine === rawCode;
      const inTthcTableCol =
        isMdTableRow &&
        activeTthcTableCol >= 0 &&
        mdCells !== null &&
        (mdCells[activeTthcTableCol] || "") === rawCode;
      const inCarriedContext =
        inTthcTableCol || (activeTthcSection && (isStandaloneCell || isBulletLine || isMdTableRow));
      if (
        !hasTthcContextOnLine &&
        !inCarriedContext &&
        !OFFLINE_PROCEDURE_FIXTURES[baseCode]
      ) {
        continue;
      }
      const key = `${code}@${lineNum}`;
      if (seenProcedures.has(key)) continue;
      seenProcedures.add(key);

      procedureCodes.push({
        kind: "tthc_procedure",
        raw: rawCode,
        procedureCode: code,
        line: lineNum,
        claimText: buildMatchClaimWindow(rawLine, pMatch.index, rawCode.length),
        isVbhn: false,
      });
    }

    // 4. Vietnam HS tariff codes
    //    - Dotted loop accepts unambiguous 8-digit non-date HS codes (`dddd.dd.dd`).
    //    - 6-digit dotted (e.g. 8471.30) and undotted lists are matched ONLY directly after an explicit HS label.
    HS_DOTTED_RE.lastIndex = 0;
    let hMatch;
    while ((hMatch = HS_DOTTED_RE.exec(rawLine)) !== null) {
      const token = hMatch[1];
      const digits = normalizeHsCodeInput(token);
      if (!digits || digits.length !== 8) continue;
      if (looksLikeDottedCalendarDate(token)) continue;
      const key = `${digits}@${lineNum}`;
      if (seenHs.has(key)) continue;
      seenHs.add(key);

      hsCodes.push({
        kind: "hs_code",
        raw: token,
        hsCode: digits,
        hsCodeFormatted: formatHsCodeDigits(digits),
        line: lineNum,
        claimText: buildMatchClaimWindow(rawLine, hMatch.index, token.length),
        isVbhn: false,
      });
    }

    HS_CONTEXTUAL_RE.lastIndex = 0;
    while ((hMatch = HS_CONTEXTUAL_RE.exec(hsLine)) !== null) {
      const recordHs = (rawToken, matchStart, matchLen, { checkUnitSuffix = false } = {}) => {
        const digits = normalizeHsCodeInput(rawToken);
        if (!digits || digits.length < 6) return;
        if (checkUnitSuffix && !rawToken.includes(".")) {
          const trailing = hsLine.slice(matchStart + matchLen);
          if (QUANTITY_OR_CURRENCY_SUFFIX_RE.test(trailing)) return;
        }
        const key = `${digits}@${lineNum}`;
        if (seenHs.has(key)) return;
        seenHs.add(key);
        hsCodes.push({
          kind: "hs_code",
          raw: rawToken,
          hsCode: digits,
          hsCodeFormatted: formatHsCodeDigits(digits),
          line: lineNum,
          claimText: buildMatchClaimWindow(rawLine, matchStart, matchLen),
          isVbhn: false,
        });
      };

      recordHs(hMatch[1], hMatch.index, hMatch[0].length, { checkUnitSuffix: false });

      // Follow contiguous HS list items (e.g. `Mã HS: 84713020, 19011020 và 85171300`)
      let listCursor = hMatch.index + hMatch[0].length;
      while (listCursor < hsLine.length) {
        const cont = HS_LIST_CONTINUATION_RE.exec(hsLine.slice(listCursor));
        if (!cont) break;
        recordHs(cont[1], listCursor, cont[0].length, { checkUnitSuffix: true });
        listCursor += cont[0].length;
      }
    }

    // 4b. HS codes inside Markdown/DOCX table columns (under `| Mã HS | ... |`) or carried 8-digit non-date cells
    if (isMdTableRow && activeHsTableCol >= 0 && mdCells !== null) {
      const cellVal = mdCells[activeHsTableCol] || "";
      const cellTokens = cellVal.split(/[\s,;/]+/).filter(Boolean);
      for (const rawTok of cellTokens) {
        if (!HS_WHOLE_CELL_CODE_RE.test(rawTok)) continue;
        const digits = normalizeHsCodeInput(rawTok);
        if (digits && digits.length >= 6) {
          const key = `${digits}@${lineNum}`;
          if (!seenHs.has(key)) {
            seenHs.add(key);
            hsCodes.push({
              kind: "hs_code",
              raw: rawTok,
              hsCode: digits,
              hsCodeFormatted: formatHsCodeDigits(digits),
              line: lineNum,
              claimText: buildMatchClaimWindow(
                rawLine,
                Math.max(0, rawLine.indexOf(rawTok)),
                rawTok.length
              ),
              isVbhn: false,
            });
          }
        }
      }
    } else if (activeHsSection && !isMdTableRow && strippedBulletLine) {
      const cleanCell = strippedBulletLine.replace(/[*_`]/g, "").trim();
      const cellMatch =
        HS_WHOLE_CELL_CODE_RE.exec(cleanCell) || HS_LEADING_BULLET_CODE_RE.exec(cleanCell);
      if (cellMatch) {
        const rawTok = cellMatch[1];
        const digits = normalizeHsCodeInput(rawTok);
        const trailing = cleanCell.slice(rawTok.length);
        // Require 8 digits, reject calendar dates (1990..2050), and reject quantity/currency suffixes
        if (
          digits &&
          digits.length === 8 &&
          !(!rawTok.includes(".") && looksLikeCompactCalendarDate(digits)) &&
          !QUANTITY_OR_CURRENCY_SUFFIX_RE.test(trailing)
        ) {
          const key = `${digits}@${lineNum}`;
          if (!seenHs.has(key)) {
            seenHs.add(key);
            hsCodes.push({
              kind: "hs_code",
              raw: rawTok,
              hsCode: digits,
              hsCodeFormatted: formatHsCodeDigits(digits),
              line: lineNum,
              claimText: buildMatchClaimWindow(
                rawLine,
                Math.max(0, rawLine.indexOf(rawTok)),
                rawTok.length
              ),
              isVbhn: false,
            });
          }
        }
      }
    }
  }

  return {
    canonicalUris,
    statuteCitations,
    procedureCodes,
    hsCodes,
    all: [...canonicalUris, ...statuteCitations, ...procedureCodes, ...hsCodes],
  };
}

/**
 * Deterministically evaluates an extracted legal entity in `--offline` mode.
 */
export function verifyEntityOffline(entity, asOfDate) {
  const validDate = validateIsoDate(asOfDate, "as_of_date");

  if (entity.kind === "tthc_procedure") {
    const code = validateProcedureCode(entity.procedureCode);
    const baseCode = code.replace(/^([123]\.\d{6})\.[A-Z]\d{2,3}$/, "$1");
    const fixture = OFFLINE_PROCEDURE_FIXTURES[code] || OFFLINE_PROCEDURE_FIXTURES[baseCode];
    if (!fixture) {
      return {
        ...entity,
        mode: "offline",
        asOfDate: validDate,
        status: "OFFLINE_UNVERIFIED",
        verdict: "unverified_offline",
        severity: null,
        verified: false,
        superseded: false,
        hasDriftAlert: false,
        resolvedUrl: sanitizeDvcqgUrl(
          `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(code)}`
        ),
        warnings: [
          `Procedure ${code} is not in offline fixture set; run without --offline to query GET /v1/law/procedures/${code}.`,
        ],
        finding: null,
      };
    }

    const driftEffectiveFrom = fixture.drift_effective_from || "2025-07-01";
    const driftActive = Boolean(fixture.has_drift_alert && validDate >= driftEffectiveFrom);
    const expiredBasis = fixture.legal_bases.find((b) => b.drift_alert && b.drift_severity === "expired");
    const safeUrl = sanitizeDvcqgUrl(fixture.source_url);

    if (driftActive) {
      const driftMsg =
        expiredBasis?.drift_message ||
        `Procedure ${code} (${fixture.name}) has expired legal-basis drift as of ${validDate}.`;
      return {
        ...entity,
        mode: "offline",
        asOfDate: validDate,
        procedureName: fixture.name,
        status: "TTHC_DRIFT_ALERT",
        verdict: "drift_alert",
        severity: "high",
        verified: true,
        superseded: Boolean(expiredBasis),
        hasDriftAlert: true,
        resolvedUrl: safeUrl,
        warnings: [driftMsg],
        finding: {
          source: "tthc",
          ruleId: "tthc-legal-basis-drift",
          category: "tthc_drift",
          severity: "high",
          line: entity.line,
          citation: code,
          excerpt: entity.claimText,
          title: {
            en: `DVCQG TTHC procedure ${code} (${fixture.name}) has legal-basis drift`,
            vi: `Thủ tục hành chính DVCQG ${code} (${fixture.name}) có cảnh báo sai lệch căn cứ pháp lý`,
          },
          riskSummary: {
            en: driftMsg,
            vi: `Căn cứ pháp lý của thủ tục ${code} (${expiredBasis?.doc_number || "văn bản gốc"}) đã hết hiệu lực tại ${validDate} — cần rà soát hồ sơ theo quy định mới.`,
          },
          recommendation: {
            en: `Verify latest filing dossier for TTHC ${code} on ${safeUrl || "https://dichvucong.gov.vn/"} and align with Decree 168/2025/NĐ-CP.`,
            vi: `Đối chiếu thành phần hồ sơ mới nhất của mã TTHC ${code} tại ${safeUrl || "https://dichvucong.gov.vn/"} theo Nghị định 168/2025/NĐ-CP.`,
          },
        },
      };
    }

    return {
      ...entity,
      mode: "offline",
      asOfDate: validDate,
      procedureName: fixture.name,
      status: "VALID",
      verdict: "supported",
      severity: null,
      verified: true,
      superseded: false,
      hasDriftAlert: false,
      resolvedUrl: safeUrl,
      warnings: [],
      finding: null,
    };
  }

  if (entity.kind === "hs_code") {
    const digits = normalizeHsCodeInput(entity.hsCode);
    const fixture = digits ? OFFLINE_HS_CODE_FIXTURES[digits] : null;
    if (!fixture) {
      return {
        ...entity,
        mode: "offline",
        asOfDate: validDate,
        status: "OFFLINE_UNVERIFIED",
        verdict: "unverified_offline",
        severity: null,
        verified: false,
        superseded: false,
        hasDriftAlert: false,
        resolvedUrl: null,
        warnings: [
          `HS code ${entity.hsCodeFormatted || entity.hsCode} is not in offline fixture set; run live to verify via GET /v1/law/hs-codes/${digits || entity.hsCode}.`,
        ],
        finding: null,
      };
    }
    return {
      ...entity,
      mode: "offline",
      asOfDate: validDate,
      hsDescriptionVi: fixture.description_vi,
      mfnRatePct: fixture.mfn_rate_pct,
      bestFtaRegime: fixture.best_fta_regime,
      bestFtaRatePct: fixture.best_fta_rate_pct,
      status: "VALID",
      verdict: "supported",
      severity: null,
      verified: true,
      superseded: false,
      hasDriftAlert: false,
      resolvedUrl: buildLuatAppUriUrl(fixture.source_doc_uri),
      warnings: [],
      finding: null,
    };
  }

  // Canonical URI or Statutory citation
  if (entity.invalidSyntax) {
    return {
      ...entity,
      mode: "offline",
      asOfDate: validDate,
      verdict: "invalid_syntax",
      status: "INVALID_SYNTAX",
      severity: "high",
      verified: false,
      superseded: false,
      isVbhn: Boolean(entity.isVbhn),
      resolvedUrl: null,
      warnings: [entity.syntaxError || "Invalid canonical ELI/AKN URI syntax."],
      finding: {
        source: "citation",
        ruleId: "citation-invalid-uri",
        category: "citation_verification",
        severity: "high",
        line: entity.line,
        citation: entity.raw,
        excerpt: entity.claimText,
        title: {
          en: `Invalid canonical legal URI: ${entity.raw}`,
          vi: `Canonical URI pháp luật không hợp lệ: ${entity.raw}`,
        },
        riskSummary: {
          en: entity.syntaxError || "Canonical URI does not conform to vn/{doc_type}/{year}/{slug}.",
          vi: `Định dạng Canonical URI không hợp lệ (${entity.syntaxError || "sai chuẩn ELI/AKN"}).`,
        },
        recommendation: {
          en: "Fix the Canonical URI to vn/{doc_type}/{year}/{slug} and verify on https://luat.app/.",
          vi: "Chỉnh lại theo chuẩn Canonical URI (vn/{doc_type}/{year}/{slug}) trên https://luat.app/.",
        },
      },
    };
  }

  const fixture = lookupOfflineStatuteFixture(entity);
  const isVbhn = Boolean(entity.isVbhn || fixture?.is_vbhn || isConsolidatedVbhn(entity));

  if (isVbhn) {
    const resolvedUrl = fixture?.canonical_uri
      ? buildLuatAppUriUrl(fixture.canonical_uri)
      : entity.canonicalUri
        ? buildLuatAppUriUrl(entity.canonicalUri)
        : null;
    let primaryDocForDate = fixture?.primary_doc_number || null;
    if (fixture?.doc_number === "05/VBHN-BTC") {
      primaryDocForDate =
        validDate >= "2026-07-01"
          ? "254/2026/NĐ-CP"
          : validDate >= "2025-06-01"
            ? "123/2020/NĐ-CP & 70/2025/NĐ-CP"
            : "123/2020/NĐ-CP";
    }
    const primaryHint = primaryDocForDate
      ? ` Cite operative primary statute(s) ${primaryDocForDate} instead.`
      : "";
    return {
      ...entity,
      mode: "offline",
      asOfDate: validDate,
      docNumber: entity.citedDocNumber || fixture?.doc_number || null,
      canonicalUri: entity.canonicalUri || fixture?.canonical_uri || null,
      title: fixture?.title || "Văn bản hợp nhất (VBHN)",
      verdict: "vbhn_reference_only",
      status: "VBHN_NON_OPERATIVE",
      severity: "medium",
      verified: Boolean(fixture),
      superseded: false,
      isVbhn: true,
      resolvedUrl,
      warnings: [`${VBHN_WARNING.en}${primaryHint}`],
      finding: {
        source: "citation",
        ruleId: "citation-vbhn-non-operative",
        category: "vbhn_warning",
        severity: "medium",
        line: entity.line,
        citation: entity.citedDocNumber || entity.canonicalUri || entity.raw,
        excerpt: entity.claimText,
        title: {
          en: `Consolidated VBHN citation (${entity.citedDocNumber || entity.raw}) is non-operative editorial reference`,
          vi: `Trích dẫn Văn bản hợp nhất (${entity.citedDocNumber || entity.raw}) không phải văn bản quy phạm gốc`,
        },
        riskSummary: {
          en: `${VBHN_WARNING.en}${primaryHint}`,
          vi: `${VBHN_WARNING.vi}${primaryDocForDate ? ` Cần trích dẫn trực tiếp ${primaryDocForDate}.` : ""}`,
        },
        recommendation: {
          en: primaryDocForDate
            ? `Replace VBHN reference with operative primary statute(s): ${primaryDocForDate}.`
            : "Replace VBHN reference with the operative primary Law/Decree/Circular and amending statutes.",
          vi: primaryDocForDate
            ? `Thay trích dẫn VBHN bằng văn bản quy phạm gốc: ${primaryDocForDate}.`
            : "Thay trích dẫn VBHN bằng Luật/Nghị định/Thông tư gốc và các văn bản sửa đổi, bổ sung.",
        },
      },
    };
  }

  if (fixture) {
    const resolvedUrl = buildLuatAppUriUrl(fixture.canonical_uri);
    const replacementUrl = fixture.replaced_by_uri
      ? buildLuatAppUriUrl(fixture.replaced_by_uri)
      : null;

    if (fixture.valid_from && validDate < fixture.valid_from) {
      return {
        ...entity,
        mode: "offline",
        asOfDate: validDate,
        docNumber: fixture.doc_number,
        canonicalUri: entity.canonicalUri || fixture.canonical_uri,
        title: fixture.title,
        verdict: "not_yet_effective",
        status: "NOT_YET_EFFECTIVE",
        severity: "high",
        verified: true,
        superseded: false,
        isVbhn: false,
        resolvedUrl,
        warnings: [
          `${fixture.doc_number} is not yet effective on ${validDate} (takes effect ${fixture.valid_from}).`,
        ],
        finding: {
          source: "citation",
          ruleId: "citation-not-yet-effective",
          category: "citation_verification",
          severity: "high",
          line: entity.line,
          citation: entity.kind === "canonical_uri" ? entity.canonicalUri : fixture.doc_number,
          excerpt: entity.claimText,
          title: {
            en: `Statute ${fixture.doc_number} is not yet effective as of ${validDate}`,
            vi: `Văn bản ${fixture.doc_number} chưa có hiệu lực tại ngày ${validDate}`,
          },
          riskSummary: {
            en: `${fixture.doc_number} (${fixture.title}) takes effect on ${fixture.valid_from}.`,
            vi: `${fixture.doc_number} (${fixture.title}) bắt đầu có hiệu lực từ ${fixture.valid_from}.`,
          },
          recommendation: {
            en: `Confirm the operative statute as of ${validDate} or schedule adoption for ${fixture.valid_from}.`,
            vi: `Xác nhận văn bản đang có hiệu lực tại ${validDate} hoặc lên lịch áp dụng từ ${fixture.valid_from}.`,
          },
        },
      };
    }

    if (fixture.expired_on && validDate >= fixture.expired_on) {
      const repNote = fixture.replaced_by_doc_number
        ? ` (replaced by ${fixture.replaced_by_doc_number} effective ${fixture.expired_on})`
        : ` (expired on ${fixture.expired_on})`;
      return {
        ...entity,
        mode: "offline",
        asOfDate: validDate,
        docNumber: fixture.doc_number,
        canonicalUri: entity.canonicalUri || fixture.canonical_uri,
        title: fixture.title,
        verdict: "expired",
        status: "EXPIRED_SUPERSEDED",
        severity: "critical",
        verified: true,
        superseded: Boolean(fixture.replaced_by_doc_number),
        replacedByDocNumber: fixture.replaced_by_doc_number || null,
        replacedByUri: fixture.replaced_by_uri || null,
        replacementUrl,
        isVbhn: false,
        resolvedUrl,
        warnings: [`${fixture.doc_number} expired as of ${validDate}${repNote}.`],
        finding: {
          source: "citation",
          ruleId: "citation-expired-superseded",
          category: "superseded_statute",
          severity: "critical",
          line: entity.line,
          citation: entity.kind === "canonical_uri" ? entity.canonicalUri : fixture.doc_number,
          excerpt: entity.claimText,
          title: {
            en: `Expired/superseded statute cited: ${fixture.doc_number}${fixture.replaced_by_doc_number ? ` -> ${fixture.replaced_by_doc_number}` : ""}`,
            vi: `Trích dẫn văn bản đã hết hiệu lực/bị thay thế: ${fixture.doc_number}${fixture.replaced_by_doc_number ? ` -> ${fixture.replaced_by_doc_number}` : ""}`,
          },
          riskSummary: {
            en: `${fixture.doc_number} (${fixture.title}) expired on ${fixture.expired_on}${repNote}.`,
            vi: `${fixture.doc_number} (${fixture.title}) đã hết hiệu lực từ ${fixture.expired_on}${fixture.replaced_by_doc_number ? ` và được thay thế bởi ${fixture.replaced_by_doc_number}` : ""}.`,
          },
          recommendation: {
            en: fixture.replaced_by_doc_number
              ? `Update document to cite ${fixture.replaced_by_doc_number} (effective ${fixture.expired_on})${replacementUrl ? ` — ${replacementUrl}` : ""}.`
              : `Replace expired citation ${fixture.doc_number} with the currently effective primary statute.`,
            vi: fixture.replaced_by_doc_number
              ? `Cập nhật tài liệu sang ${fixture.replaced_by_doc_number} (hiệu lực từ ${fixture.expired_on})${replacementUrl ? ` — ${replacementUrl}` : ""}.`
              : `Thay thế trích dẫn hết hiệu lực ${fixture.doc_number} bằng văn bản gốc đang thi hành.`,
          },
        },
      };
    }

    const isAmended = Boolean(fixture.amended_on && validDate >= fixture.amended_on);
    const warnings = [];
    if (isAmended && fixture.amended_by_doc_number) {
      warnings.push(
        `Amended statute: ${fixture.doc_number} was amended by ${fixture.amended_by_doc_number} effective ${fixture.amended_on}.`
      );
    }

    return {
      ...entity,
      mode: "offline",
      asOfDate: validDate,
      docNumber: fixture.doc_number,
      canonicalUri: entity.canonicalUri || fixture.canonical_uri,
      title: fixture.title,
      verdict: "supported",
      status: isAmended ? "AMENDED" : "EFFECTIVE",
      severity: isAmended ? "low" : null,
      verified: true,
      superseded: false,
      isVbhn: false,
      resolvedUrl,
      warnings,
      finding: isAmended
        ? {
            source: "citation",
            ruleId: "citation-amended-statute",
            category: "amended_statute",
            severity: "low",
            line: entity.line,
            citation: fixture.doc_number,
            excerpt: entity.claimText,
            title: {
              en: `Amended statute cited: ${fixture.doc_number} (amended by ${fixture.amended_by_doc_number})`,
              vi: `Văn bản đã được sửa đổi, bổ sung: ${fixture.doc_number} (bởi ${fixture.amended_by_doc_number})`,
            },
            riskSummary: {
              en: `${fixture.doc_number} was amended by ${fixture.amended_by_doc_number} effective ${fixture.amended_on}; verify clause wording.`,
              vi: `${fixture.doc_number} đã được sửa đổi, bổ sung bởi ${fixture.amended_by_doc_number} từ ${fixture.amended_on}; cần đối chiếu điều khoản.`,
            },
            recommendation: {
              en: `Confirm affected articles against amending statute ${fixture.amended_by_doc_number} on https://luat.app/.`,
              vi: `Đối chiếu các điều khoản bị sửa đổi theo ${fixture.amended_by_doc_number} trên https://luat.app/.`,
            },
          }
        : null,
    };
  }

  return {
    ...entity,
    mode: "offline",
    asOfDate: validDate,
    docNumber: entity.citedDocNumber || null,
    canonicalUri: entity.canonicalUri || null,
    title: null,
    verdict: "unverified_offline",
    status: "OFFLINE_UNVERIFIED",
    severity: null,
    verified: false,
    superseded: false,
    isVbhn: false,
    resolvedUrl: entity.canonicalUri ? buildLuatAppUriUrl(entity.canonicalUri) : null,
    warnings: [
      "Not in offline fixture set; run without --offline using DOS_API_KEY to verify live via https://api.dos.ai/v1/law.",
    ],
    finding: null,
  };
}

/**
 * Live DOS Legal Core REST v1 client:
 * - Strictly pinned to `https://api.dos.ai/v1/law` (or `beta-api.dos.ai`, or loopback when `allowLoopback: true`)
 * - Uses ONLY `DOS_API_KEY` (never Google Drive or SharePoint OAuth tokens!)
 * - Canonical REST v1 endpoints (`docs/openapi-v1.yaml`):
 *   - `POST /v1/law/citations/verify`
 *   - `POST /v1/law/effectiveness`
 *   - `GET  /v1/law/procedures/{code}`
 *   - `GET  /v1/law/hs-codes/{code}`
 */
export class DosLawClient {
  constructor({
    apiKey,
    baseUrl = DEFAULT_DOS_LAW_BASE_URL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_JSON_BYTES,
    allowLoopback = false,
    fetchImpl = globalThis.fetch,
    cache = new Map(),
    maxRetries = 2,
    retryBaseDelayMs = 200,
    maxRetryDelayMs = 60_000,
    sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = {}) {
    const cleanKey = typeof apiKey === "string" ? apiKey.trim() : "";
    if (!cleanKey) {
      throw new Error(
        "DOS_API_KEY is required for live DOS Legal API verification (or pass --offline for deterministic offline mode)"
      );
    }
    this.apiKey = cleanKey;
    this.baseUrl = validateDosLawBaseUrl(baseUrl, { allowLoopback });
    this.expectedOrigin = new URL(this.baseUrl).origin;
    this.allowLoopback = Boolean(allowLoopback);
    this.timeoutMs = timeoutMs;
    this.maxResponseBytes = maxResponseBytes;
    this.fetchImpl = fetchImpl;
    this.cache = cache;
    this.maxRetries = Math.max(0, Math.min(5, Number(maxRetries) || 0));
    this.retryBaseDelayMs = Math.max(0, Number(retryBaseDelayMs) || 0);
    this.maxRetryDelayMs = Math.max(0, Number(maxRetryDelayMs) || 0);
    this.sleepImpl = sleepImpl;
    this.requestCount = 0;
  }

  async #request(method, path, body) {
    let attempt = 0;
    while (true) {
      this.requestCount += 1;
      try {
        const res = await fetchJsonStrict(`${this.baseUrl}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
          },
          body,
          expectedOrigin: this.expectedOrigin,
          allowLoopback: this.allowLoopback,
          timeoutMs: this.timeoutMs,
          maxResponseBytes: this.maxResponseBytes,
          secretsToRedact: [this.apiKey],
          fetchImpl: this.fetchImpl,
        });
        if (
          (res.status === 429 ||
            res.status === 500 ||
            res.status === 502 ||
            res.status === 503 ||
            res.status === 504) &&
          attempt < this.maxRetries
        ) {
          attempt += 1;
          const backoff = Math.min(
            this.retryBaseDelayMs * 2 ** (attempt - 1),
            this.maxRetryDelayMs
          );
          const delayMs =
            typeof res.retryAfterMs === "number"
              ? Math.min(res.retryAfterMs, this.maxRetryDelayMs)
              : backoff;
          if (delayMs > 0) {
            await this.sleepImpl(delayMs);
          }
          continue;
        }
        return res;
      } catch (err) {
        const msg = String(err?.message || "");
        const isTransientNetwork =
          /failed:|timeout|aborted|ECONNRESET|ETIMEDOUT|fetch failed|terminated|other side closed|UND_ERR_SOCKET/i.test(
            msg
          ) && !/blocked|SSRF|redirect|413 guard/i.test(msg);
        if (isTransientNetwork && attempt < this.maxRetries) {
          attempt += 1;
          const backoff = Math.min(
            this.retryBaseDelayMs * 2 ** (attempt - 1),
            this.maxRetryDelayMs
          );
          if (backoff > 0) {
            await this.sleepImpl(backoff);
          }
          continue;
        }
        throw err;
      }
    }
  }

  async verifyStatute(entity, asOfDate) {
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const docNumber = String(entity.citedDocNumber || "").trim();
    const article = entity.citedArticle ? String(entity.citedArticle).trim() : undefined;
    const claimText = String(entity.claimText || entity.raw || docNumber).trim().slice(0, 4000);
    const claimHash = createHash("sha256").update(claimText).digest("hex").slice(0, 16);
    const cacheKey = `verify:${docNumber}:${article || ""}:${validDate}:${claimHash}`;

    let apiData = this.cache.get(cacheKey);
    if (!apiData) {
      const payload = {
        claim_text: claimText,
        cited_doc_number: docNumber.slice(0, 128),
        as_of_date: validDate,
      };
      if (article) payload.cited_article = article.slice(0, 128);

      const res = await this.#request("POST", "/citations/verify", payload);
      if (!res.ok) {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(
            `POST /citations/verify failed for ${docNumber} (HTTP ${res.status}): ${msg}`,
            [this.apiKey]
          )
        );
      }
      if (
        !res.data ||
        typeof res.data !== "object" ||
        Array.isArray(res.data) ||
        typeof res.data.verdict !== "string" ||
        !VALID_VERIFY_VERDICTS.has(res.data.verdict) ||
        typeof res.data.citation_exists !== "boolean" ||
        (res.data.effective_on_date !== null && typeof res.data.effective_on_date !== "boolean") ||
        !res.data.evidence_pack ||
        typeof res.data.evidence_pack !== "object" ||
        Array.isArray(res.data.evidence_pack)
      ) {
        throw new Error(
          redactSecrets(
            `Malformed /citations/verify response for ${docNumber}: invalid verdict, citation_exists, effective_on_date, or evidence_pack`,
            [this.apiKey]
          )
        );
      }
      apiData = res.data;
      this.cache.set(cacheKey, apiData);
    }

    const evidenceList = Array.isArray(apiData.evidence_pack?.evidence)
      ? apiData.evidence_pack.evidence
      : [];
    const partitioned = partitionOperativeAndVbhn(evidenceList);
    // Determine VBHN status strictly from the cited document itself so an expired/contradicted/not_found
    // primary statute is NEVER downgraded to medium VBHN even when evidence contains only VBHN items.
    const isVbhn = Boolean(entity.isVbhn || isConsolidatedVbhn(docNumber));
    const vbhnOnlyEvidence =
      !isVbhn && partitioned.operative.length === 0 && partitioned.consolidatedVbhn.length > 0;
    const verdict = apiData.verdict;
    const citationExists = apiData.citation_exists === true;
    const effectiveOnDate = apiData.effective_on_date;
    const confidence =
      typeof apiData.evidence_pack?.confidence === "string"
        ? apiData.evidence_pack.confidence.toLowerCase()
        : null;
    const warnings = Array.isArray(apiData.evidence_pack?.warnings)
      ? apiData.evidence_pack.warnings.map((w) => redactSecrets(String(w), [this.apiKey]))
      : [];
    if (vbhnOnlyEvidence) {
      warnings.push(VBHN_WARNING.en);
    }
    const firstOp = partitioned.operative[0];
    const firstUri = firstOp?.doc_uri || firstOp?.node_uri;
    const firstEffectivenessAtDate =
      typeof firstOp?.effectiveness_at_date === "string"
        ? firstOp.effectiveness_at_date.toLowerCase()
        : typeof evidenceList[0]?.effectiveness_at_date === "string"
          ? evidenceList[0].effectiveness_at_date.toLowerCase()
          : null;
    const resolvedUrl =
      sanitizeOfficialLegalUrl(firstOp?.official_url || firstOp?.source_url) ||
      (firstUri && !validateCanonicalUriSyntax(firstUri) ? buildLuatAppUriUrl(firstUri) : null);

    let status = "EFFECTIVE";
    let severity = null;
    let finding = null;

    if (verdict === "not_found" || !citationExists) {
      status = "NOT_FOUND";
      severity = "high";
      finding = {
        source: "citation",
        ruleId: "citation-not-found",
        category: "citation_verification",
        severity: "high",
        line: entity.line,
        citation: docNumber,
        excerpt: entity.claimText,
        title: {
          en: `Citation not found in DOS Legal registry: ${docNumber}`,
          vi: `Không tìm thấy số hiệu văn bản trong hệ thống: ${docNumber}`,
        },
        riskSummary: {
          en: `Citation ${docNumber} could not be matched to an official statute (citation_exists=${String(citationExists)}).`,
          vi: `Không xác minh được số hiệu ${docNumber} trong cơ sở dữ liệu pháp luật chính thức.`,
        },
        recommendation: {
          en: `Verify exact statutory number "${docNumber}" on https://luat.app/.`,
          vi: `Kiểm tra lại số hiệu chính xác của "${docNumber}" trên https://luat.app/.`,
        },
      };
    } else if (isVbhn) {
      status = "VBHN_NON_OPERATIVE";
      severity = "medium";
      warnings.unshift(VBHN_WARNING.en);
      finding = {
        source: "citation",
        ruleId: "citation-vbhn-non-operative",
        category: "vbhn_warning",
        severity: "medium",
        line: entity.line,
        citation: docNumber,
        excerpt: entity.claimText,
        title: {
          en: `Consolidated VBHN citation (${docNumber}) is non-operative editorial reference`,
          vi: `Trích dẫn Văn bản hợp nhất (${docNumber}) không thay thế văn bản gốc`,
        },
        riskSummary: { en: VBHN_WARNING.en, vi: VBHN_WARNING.vi },
        recommendation: {
          en: "Replace VBHN reference with the operative primary statute(s) and amending acts.",
          vi: "Thay trích dẫn VBHN bằng văn bản quy phạm pháp luật gốc đang thi hành.",
        },
      };
    } else if (verdict === "expired" || verdict === "contradicted") {
      status = verdict === "expired" ? "EXPIRED_SUPERSEDED" : "CONTRADICTED";
      severity = "critical";
      finding = {
        source: "citation",
        ruleId: verdict === "expired" ? "citation-expired-superseded" : "citation-contradicted",
        category: verdict === "expired" ? "superseded_statute" : "citation_verification",
        severity: "critical",
        line: entity.line,
        citation: docNumber,
        excerpt: entity.claimText,
        title: {
          en: `Citation ${docNumber} verdict: ${verdict}`,
          vi: `Trích dẫn ${docNumber} có kết luận: ${verdict}`,
        },
        riskSummary: {
          en: `DOS Legal API reported verdict "${verdict}" for ${docNumber} as of ${validDate}.`,
          vi: `DOS Legal API xác định trích dẫn ${docNumber} có trạng thái "${verdict}" tại ngày ${validDate}.`,
        },
        recommendation: {
          en: `Update or replace citation ${docNumber} with the operative statute as of ${validDate}.`,
          vi: `Cập nhật hoặc thay thế trích dẫn ${docNumber} theo văn bản hiện hành tại ${validDate}.`,
        },
      };
    } else if (effectiveOnDate === false) {
      const isNotYet = firstEffectivenessAtDate === "not_yet_effective";
      status = isNotYet ? "NOT_YET_EFFECTIVE" : "EXPIRED_SUPERSEDED";
      severity = isNotYet ? "high" : "critical";
      finding = {
        source: "citation",
        ruleId: isNotYet ? "citation-not-yet-effective" : "citation-expired-superseded",
        category: isNotYet ? "citation_verification" : "superseded_statute",
        severity,
        line: entity.line,
        citation: docNumber,
        excerpt: entity.claimText,
        title: {
          en: isNotYet
            ? `Statute ${docNumber} is not yet effective as of ${validDate}`
            : `Statute ${docNumber} is not effective (expired/superseded) as of ${validDate}`,
          vi: isNotYet
            ? `Văn bản ${docNumber} chưa có hiệu lực tại ngày ${validDate}`
            : `Văn bản ${docNumber} không còn hiệu lực tại ngày ${validDate}`,
        },
        riskSummary: {
          en: `DOS Legal API reported effective_on_date=false for ${docNumber} on ${validDate}${firstEffectivenessAtDate ? ` (${firstEffectivenessAtDate})` : ""}.`,
          vi: `DOS Legal API xác định effective_on_date=false cho ${docNumber} tại ngày ${validDate}.`,
        },
        recommendation: {
          en: `Verify operative replacement statute for ${docNumber} as of ${validDate} on https://luat.app/.`,
          vi: `Đối chiếu văn bản đang có hiệu lực thay thế ${docNumber} tại ngày ${validDate} trên https://luat.app/.`,
        },
      };
    } else if (verdict === "partially_supported") {
      status = "PARTIALLY_SUPPORTED";
      severity = "medium";
      finding = {
        source: "citation",
        ruleId: "citation-partially-supported",
        category: "citation_verification",
        severity: "medium",
        line: entity.line,
        citation: docNumber,
        excerpt: entity.claimText,
        title: {
          en: `Citation ${docNumber} only partially supported by primary text`,
          vi: `Trích dẫn ${docNumber} chỉ được xác minh một phần`,
        },
        riskSummary: {
          en: `Claim citing ${docNumber} requires manual verification against primary text.`,
          vi: `Nội dung viện dẫn ${docNumber} cần đối chiếu thủ công với điều khoản gốc.`,
        },
        recommendation: {
          en: `Review document wording against official text of ${docNumber}.`,
          vi: `Đối chiếu và cập nhật nội dung theo văn bản gốc ${docNumber}.`,
        },
      };
    } else if (effectiveOnDate === null || confidence === "insufficient_evidence") {
      status = "UNVERIFIED";
      severity = "medium";
      finding = {
        source: "citation",
        ruleId: "citation-unverified-effectiveness",
        category: "citation_verification",
        severity: "medium",
        line: entity.line,
        citation: docNumber,
        excerpt: entity.claimText,
        title: {
          en: `Citation ${docNumber} effectiveness could not be confirmed as of ${validDate}`,
          vi: `Chưa thể xác nhận chắc chắn hiệu lực của ${docNumber} tại ngày ${validDate}`,
        },
        riskSummary: {
          en: `DOS Legal API returned effective_on_date=${String(effectiveOnDate)} and confidence="${confidence || "unknown"}" — fail-closed review required.`,
          vi: `DOS Legal API trả về effective_on_date=${String(effectiveOnDate)}, mức tin cậy="${confidence || "unknown"}" — cần kiểm tra thủ công.`,
        },
        recommendation: {
          en: `Confirm point-in-time effectiveness of ${docNumber} directly on https://luat.app/.`,
          vi: `Kiểm tra trực tiếp tình trạng hiệu lực của ${docNumber} trên https://luat.app/.`,
        },
      };
    } else if (firstEffectivenessAtDate === "amended") {
      status = "AMENDED";
      severity = "low";
      finding = {
        source: "citation",
        ruleId: "citation-amended-statute",
        category: "amended_statute",
        severity: "low",
        line: entity.line,
        citation: docNumber,
        excerpt: entity.claimText,
        title: {
          en: `Amended statute cited: ${docNumber}`,
          vi: `Văn bản đã được sửa đổi, bổ sung: ${docNumber}`,
        },
        riskSummary: {
          en: `DOS Legal API reported ${docNumber} as amended as of ${validDate}; confirm latest clause wording.`,
          vi: `DOS Legal API xác định ${docNumber} đã được sửa đổi, bổ sung tại ${validDate}; cần đối chiếu điều khoản.`,
        },
        recommendation: {
          en: `Review latest amendments for ${docNumber} on https://luat.app/.`,
          vi: `Kiểm tra các sửa đổi mới nhất của ${docNumber} trên https://luat.app/.`,
        },
      };
    }

    return {
      ...entity,
      mode: "live",
      asOfDate: validDate,
      docNumber,
      verdict,
      status,
      severity,
      verified: citationExists && (status === "EFFECTIVE" || status === "AMENDED"),
      effectiveOnDate,
      confidence,
      superseded: verdict === "expired" || (effectiveOnDate === false && firstEffectivenessAtDate !== "not_yet_effective"),
      isVbhn,
      resolvedUrl,
      warnings,
      finding,
    };
  }

  async verifyCanonicalUri(entity, asOfDate) {
    if (entity.invalidSyntax) {
      return { ...verifyEntityOffline(entity, asOfDate), mode: "live" };
    }
    const uri = validateCanonicalUri(entity.canonicalUri);
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const cacheKey = `eff:${uri}:${validDate}`;

    let apiData = this.cache.get(cacheKey);
    if (!apiData) {
      const res = await this.#request("POST", "/effectiveness", {
        doc_uri_or_node_uri: uri,
        as_of_date: validDate,
      });
      if (res.status === 404) {
        apiData = { effectiveness_status: "not_found" };
      } else if (!res.ok) {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(
            `POST /effectiveness failed for ${uri} (HTTP ${res.status}): ${msg}`,
            [this.apiKey]
          )
        );
      } else {
        if (
          !res.data ||
          typeof res.data !== "object" ||
          typeof res.data.effectiveness_status !== "string" ||
          !VALID_EFFECTIVENESS_STATUSES.has(res.data.effectiveness_status)
        ) {
          throw new Error(
            redactSecrets(
              `Malformed /effectiveness response for ${uri}: invalid effectiveness_status "${String(res.data?.effectiveness_status ?? "")}"`,
              [this.apiKey]
            )
          );
        }
        apiData = res.data;
      }
      this.cache.set(cacheKey, apiData);
    }

    const eff = apiData.effectiveness_status;
    const isVbhn = Boolean(entity.isVbhn || isConsolidatedVbhn(uri) || isConsolidatedVbhn(apiData));
    const resolvedUrl =
      sanitizeOfficialLegalUrl(apiData?.official_url || apiData?.source_url) ||
      buildLuatAppUriUrl(uri);
    const warnings = Array.isArray(apiData?.warnings)
      ? apiData.warnings.map((w) => redactSecrets(String(w), [this.apiKey]))
      : [];

    if (eff === "not_found") {
      return {
        ...entity,
        mode: "live",
        asOfDate: validDate,
        canonicalUri: uri,
        verdict: "not_found",
        status: "NOT_FOUND",
        severity: "high",
        verified: false,
        superseded: false,
        isVbhn,
        resolvedUrl,
        warnings,
        finding: {
          source: "citation",
          ruleId: "citation-not-found",
          category: "citation_verification",
          severity: "high",
          line: entity.line,
          citation: uri,
          excerpt: entity.claimText,
          title: {
            en: `Canonical URI not found in DOS Legal registry: ${uri}`,
            vi: `Không tìm thấy Canonical URI trong hệ thống: ${uri}`,
          },
          riskSummary: {
            en: `${uri} returned effectiveness status "not_found" as of ${validDate}.`,
            vi: `Không xác minh được Canonical URI ${uri} tại ngày ${validDate}.`,
          },
          recommendation: {
            en: `Confirm canonical URI for ${uri} on https://luat.app/.`,
            vi: `Kiểm tra lại Canonical URI ${uri} trên https://luat.app/.`,
          },
        },
      };
    }

    if (isVbhn) {
      warnings.unshift(VBHN_WARNING.en);
      return {
        ...entity,
        mode: "live",
        asOfDate: validDate,
        canonicalUri: uri,
        verdict: "vbhn_reference_only",
        status: "VBHN_NON_OPERATIVE",
        severity: "medium",
        verified: eff !== "not_found",
        superseded: false,
        isVbhn: true,
        resolvedUrl,
        warnings,
        finding: {
          source: "citation",
          ruleId: "citation-vbhn-non-operative",
          category: "vbhn_warning",
          severity: "medium",
          line: entity.line,
          citation: uri,
          excerpt: entity.claimText,
          title: {
            en: `Consolidated VBHN URI (${uri}) is non-operative editorial reference`,
            vi: `Canonical URI Văn bản hợp nhất (${uri}) chỉ mang tính tham khảo biên tập`,
          },
          riskSummary: { en: VBHN_WARNING.en, vi: VBHN_WARNING.vi },
          recommendation: {
            en: "Cite the operative primary statute URI instead of vn/vbhn/...",
            vi: "Trích dẫn Canonical URI của văn bản quy phạm gốc thay cho vn/vbhn/...",
          },
        },
      };
    }

    if (eff === "expired") {
      return {
        ...entity,
        mode: "live",
        asOfDate: validDate,
        canonicalUri: uri,
        verdict: "expired",
        status: "EXPIRED_SUPERSEDED",
        severity: "critical",
        verified: true,
        superseded: true,
        isVbhn: false,
        resolvedUrl,
        warnings,
        finding: {
          source: "citation",
          ruleId: "citation-expired-superseded",
          category: "superseded_statute",
          severity: "critical",
          line: entity.line,
          citation: uri,
          excerpt: entity.claimText,
          title: {
            en: `Expired legal URI cited: ${uri}`,
            vi: `Canonical URI pháp luật đã hết hiệu lực: ${uri}`,
          },
          riskSummary: {
            en: `${uri} is expired as of ${validDate}.`,
            vi: `${uri} đã hết hiệu lực tại ngày ${validDate}.`,
          },
          recommendation: {
            en: `Replace ${uri} with the currently effective superseding statute.`,
            vi: `Thay thế ${uri} bằng văn bản thay thế đang có hiệu lực.`,
          },
        },
      };
    }

    if (eff === "not_found" || eff === "not_yet_effective") {
      return {
        ...entity,
        mode: "live",
        asOfDate: validDate,
        canonicalUri: uri,
        verdict: eff,
        status: eff.toUpperCase(),
        severity: "high",
        verified: eff === "not_yet_effective",
        superseded: false,
        isVbhn: false,
        resolvedUrl,
        warnings,
        finding: {
          source: "citation",
          ruleId: eff === "not_found" ? "citation-not-found" : "citation-not-yet-effective",
          category: "citation_verification",
          severity: "high",
          line: entity.line,
          citation: uri,
          excerpt: entity.claimText,
          title: {
            en: `Canonical URI ${uri} status: ${eff}`,
            vi: `Canonical URI ${uri} trạng thái: ${eff}`,
          },
          riskSummary: {
            en: `${uri} returned effectiveness status "${eff}" as of ${validDate}.`,
            vi: `${uri} có trạng thái hiệu lực "${eff}" tại ngày ${validDate}.`,
          },
          recommendation: {
            en: `Confirm canonical URI and effective date for ${uri} on https://luat.app/.`,
            vi: `Kiểm tra lại Canonical URI và ngày hiệu lực của ${uri} trên https://luat.app/.`,
          },
        },
      };
    }

    return {
      ...entity,
      mode: "live",
      asOfDate: validDate,
      canonicalUri: uri,
      verdict: "supported",
      status: eff === "amended" ? "AMENDED" : "EFFECTIVE",
      severity: eff === "amended" ? "low" : null,
      verified: true,
      superseded: false,
      isVbhn: false,
      resolvedUrl,
      warnings,
      finding:
        eff === "amended"
          ? {
              source: "citation",
              ruleId: "citation-amended-statute",
              category: "amended_statute",
              severity: "low",
              line: entity.line,
              citation: uri,
              excerpt: entity.claimText,
              title: {
                en: `Amended legal URI cited: ${uri}`,
                vi: `Canonical URI đã sửa đổi, bổ sung: ${uri}`,
              },
              riskSummary: {
                en: `${uri} is amended as of ${validDate}; confirm latest clause text.`,
                vi: `${uri} đã được sửa đổi, bổ sung tính đến ${validDate}; cần đối chiếu điều khoản.`,
              },
              recommendation: {
                en: `Review latest amendments for ${uri} on https://luat.app/.`,
                vi: `Kiểm tra các sửa đổi mới nhất của ${uri} trên https://luat.app/.`,
              },
            }
          : null,
    };
  }

  async verifyProcedure(entity, asOfDate) {
    const code = validateProcedureCode(entity.procedureCode);
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const cacheKey = `proc:${code}:${validDate}`;

    let apiData = this.cache.get(cacheKey);
    if (!apiData) {
      const qs = new URLSearchParams({ as_of_date: validDate }).toString();
      const res = await this.#request("GET", `/procedures/${encodeURIComponent(code)}?${qs}`);
      if (res.status === 404) {
        apiData = { notFound: true };
      } else if (!res.ok) {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(`GET /procedures/${code} failed (HTTP ${res.status}): ${msg}`, [this.apiKey])
        );
      } else {
        const detail = res.data;
        if (
          !detail ||
          typeof detail !== "object" ||
          Array.isArray(detail) ||
          typeof detail.procedure_code !== "string" ||
          normalizeTthcProcedureCode(detail.procedure_code) !== code ||
          typeof detail.state !== "string" ||
          !detail.state.trim() ||
          typeof detail.has_drift_alert !== "boolean" ||
          !Array.isArray(detail.legal_bases)
        ) {
          throw new Error(
            redactSecrets(`Malformed /procedures/${code} response payload`, [this.apiKey])
          );
        }
        apiData = detail;
      }
      this.cache.set(cacheKey, apiData);
    }

    if (apiData?.notFound) {
      return {
        ...entity,
        mode: "live",
        asOfDate: validDate,
        status: "NOT_FOUND",
        verdict: "not_found",
        severity: "high",
        verified: false,
        superseded: false,
        hasDriftAlert: true,
        resolvedUrl: null,
        warnings: [`TTHC procedure ${code} not found in DVCQG registry.`],
        finding: {
          source: "tthc",
          ruleId: "tthc-not-found",
          category: "tthc_drift",
          severity: "high",
          line: entity.line,
          citation: code,
          excerpt: entity.claimText,
          title: {
            en: `DVCQG TTHC procedure code not found: ${code}`,
            vi: `Không tìm thấy mã thủ tục hành chính DVCQG: ${code}`,
          },
          riskSummary: {
            en: `Procedure code ${code} could not be resolved on DVCQG.`,
            vi: `Không xác minh được mã thủ tục ${code} trên Cổng Dịch vụ công Quốc gia.`,
          },
          recommendation: {
            en: `Verify active procedure code on https://dichvucong.gov.vn/.`,
            vi: `Kiểm tra mã thủ tục hiện hành trên https://dichvucong.gov.vn/.`,
          },
        },
      };
    }

    const safeUrl = sanitizeDvcqgUrl(apiData?.source_url);
    const stateUpper = String(apiData?.state || "").trim().toUpperCase();
    const isProcedureExpired =
      stateUpper === "EXPIRED" || stateUpper === "REPEALED" || stateUpper === "ABOLISHED";
    const legalBases = Array.isArray(apiData?.legal_bases) ? apiData.legal_bases : [];
    const drifted = legalBases.filter((b) => b?.drift_alert === true);
    const hasDrift = Boolean(apiData?.has_drift_alert || drifted.length > 0);
    const procName = typeof apiData?.name === "string" ? apiData.name : code;

    if (isProcedureExpired) {
      const expMsg = `DVCQG TTHC procedure ${code} (${procName}) has terminal state "${stateUpper}".`;
      return {
        ...entity,
        mode: "live",
        asOfDate: validDate,
        procedureName: procName,
        procedureState: stateUpper,
        status: "EXPIRED",
        verdict: "expired",
        severity: "critical",
        verified: false,
        superseded: true,
        hasDriftAlert: true,
        resolvedUrl: safeUrl,
        warnings: [expMsg],
        finding: {
          source: "tthc",
          ruleId: "tthc-procedure-expired",
          category: "tthc_drift",
          severity: "critical",
          line: entity.line,
          citation: code,
          excerpt: entity.claimText,
          title: {
            en: `DVCQG TTHC procedure ${code} (${procName}) is ${stateUpper}`,
            vi: `Thủ tục hành chính DVCQG ${code} (${procName}) đã bãi bỏ/hết hiệu lực (${stateUpper})`,
          },
          riskSummary: { en: expMsg, vi: expMsg },
          recommendation: {
            en: `Replace abolished/expired TTHC ${code} with the active procedure on ${safeUrl || "https://dichvucong.gov.vn/"}.`,
            vi: `Thay thế mã TTHC đã bãi bỏ/hết hiệu lực ${code} bằng thủ tục hiện hành tại ${safeUrl || "https://dichvucong.gov.vn/"}.`,
          },
        },
      };
    }

    if (hasDrift) {
      const msg = redactSecrets(
        drifted
          .map((b) => b.drift_message || `${b.doc_number || "legal basis"} (${b.drift_severity || "drift"})`)
          .join("; ") ||
          `Legal-basis drift alert on procedure ${code}.`,
        [this.apiKey]
      );
      return {
        ...entity,
        mode: "live",
        asOfDate: validDate,
        procedureName: procName,
        status: "TTHC_DRIFT_ALERT",
        verdict: "drift_alert",
        severity: "high",
        verified: true,
        superseded: drifted.some((b) => b?.effectiveness_status === "expired"),
        hasDriftAlert: true,
        resolvedUrl: safeUrl,
        warnings: [msg],
        finding: {
          source: "tthc",
          ruleId: "tthc-legal-basis-drift",
          category: "tthc_drift",
          severity: "high",
          line: entity.line,
          citation: code,
          excerpt: entity.claimText,
          title: {
            en: `DVCQG TTHC procedure ${code} (${procName}) has legal-basis drift`,
            vi: `Thủ tục DVCQG ${code} (${procName}) có cảnh báo sai lệch căn cứ pháp lý`,
          },
          riskSummary: { en: msg, vi: msg },
          recommendation: {
            en: `Confirm latest procedure checklist on ${safeUrl || "https://dichvucong.gov.vn/"}.`,
            vi: `Đối chiếu hồ sơ mới nhất tại ${safeUrl || "https://dichvucong.gov.vn/"}.`,
          },
        },
      };
    }

    return {
      ...entity,
      mode: "live",
      asOfDate: validDate,
      procedureName: procName,
      status: "VALID",
      verdict: "supported",
      severity: null,
      verified: true,
      superseded: false,
      hasDriftAlert: false,
      resolvedUrl: safeUrl,
      warnings: [],
      finding: null,
    };
  }

  async verifyHsCode(entity, asOfDate) {
    const digits = normalizeHsCodeInput(entity.hsCode);
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    if (!digits) {
      return {
        ...entity,
        mode: "live",
        asOfDate: validDate,
        status: "INVALID_HS_CODE",
        verdict: "invalid_syntax",
        severity: "medium",
        verified: false,
        superseded: false,
        hasDriftAlert: false,
        resolvedUrl: null,
        warnings: [`Invalid HS code "${entity.hsCode}".`],
        finding: null,
      };
    }

    const cacheKey = `hs:${digits}:${validDate}`;
    let apiData = this.cache.get(cacheKey);
    if (!apiData) {
      const qs = new URLSearchParams({ as_of_date: validDate }).toString();
      const res = await this.#request("GET", `/hs-codes/${encodeURIComponent(digits)}?${qs}`);
      if (res.status === 404) {
        apiData = { notFound: true };
      } else if (!res.ok) {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(`GET /hs-codes/${digits} failed (HTTP ${res.status}): ${msg}`, [this.apiKey])
        );
      } else {
        const detail = res.data;
        if (
          !detail ||
          typeof detail !== "object" ||
          Array.isArray(detail) ||
          typeof detail.code !== "string" ||
          normalizeHsCodeInput(detail.code) !== digits ||
          typeof detail.description_vi !== "string" ||
          !detail.description_vi.trim()
        ) {
          throw new Error(
            redactSecrets(`Malformed /hs-codes/${digits} response payload`, [this.apiKey])
          );
        }
        apiData = detail;
      }
      this.cache.set(cacheKey, apiData);
    }

    if (apiData?.notFound) {
      return {
        ...entity,
        mode: "live",
        asOfDate: validDate,
        status: "NOT_FOUND",
        verdict: "not_found",
        severity: "medium",
        verified: false,
        superseded: false,
        hasDriftAlert: false,
        resolvedUrl: null,
        warnings: [`HS code ${formatHsCodeDigits(digits)} not found in Vietnam Tariff Schedule.`],
        finding: {
          source: "hs_code",
          ruleId: "hs-code-not-found",
          category: "hs_tariff",
          severity: "medium",
          line: entity.line,
          citation: formatHsCodeDigits(digits),
          excerpt: entity.claimText,
          title: {
            en: `HS code not found in Vietnam tariff schedule: ${formatHsCodeDigits(digits)}`,
            vi: `Không tìm thấy mã HS trong Biểu thuế Việt Nam: ${formatHsCodeDigits(digits)}`,
          },
          riskSummary: {
            en: `HS code ${formatHsCodeDigits(digits)} was not resolved by DOS Legal API.`,
            vi: `Mã HS ${formatHsCodeDigits(digits)} không tồn tại trong Biểu thuế xuất nhập khẩu.`,
          },
          recommendation: {
            en: "Verify exact 8-digit HS code under Decree 26/2023/NĐ-CP on https://luat.app/.",
            vi: "Kiểm tra lại mã HS 8 chữ số theo Nghị định 26/2023/NĐ-CP trên https://luat.app/.",
          },
        },
      };
    }

    const sourceUri =
      typeof apiData?.source_doc_uri === "string" && !validateCanonicalUriSyntax(apiData.source_doc_uri)
        ? buildLuatAppUriUrl(apiData.source_doc_uri)
        : null;

    // Derive MFN & best FTA rate from canonical OpenAPI `rates[]` using explicit 16-FTA allowlist
    // (explicitly ignoring non-FTA MFN, NORMAL, EXPORT, VAT, SCT) without overriding valid top-level fields.
    let mfnRatePct = typeof apiData?.mfn_rate_pct === "number" ? apiData.mfn_rate_pct : null;
    let bestFtaRegime = typeof apiData?.best_fta_regime === "string" ? apiData.best_fta_regime : null;
    let bestFtaRatePct =
      typeof apiData?.best_fta_rate_pct === "number" ? apiData.best_fta_rate_pct : null;

    if (Array.isArray(apiData?.rates)) {
      const shouldDeriveBestFta = bestFtaRatePct === null;
      for (const r of apiData.rates) {
        if (!r || typeof r !== "object" || typeof r.rate_pct !== "number") continue;
        const regime = String(r.regime || "").trim().toUpperCase();
        if (!regime) continue;
        if (regime === "MFN" && mfnRatePct === null) {
          mfnRatePct = r.rate_pct;
        } else if (shouldDeriveBestFta && FTA_TARIFF_REGIMES.has(regime)) {
          if (bestFtaRatePct === null || r.rate_pct < bestFtaRatePct) {
            bestFtaRatePct = r.rate_pct;
            bestFtaRegime = regime;
          }
        }
      }
    }

    return {
      ...entity,
      mode: "live",
      asOfDate: validDate,
      hsDescriptionVi: typeof apiData?.description_vi === "string" ? apiData.description_vi : null,
      mfnRatePct,
      bestFtaRegime,
      bestFtaRatePct,
      status: "VALID",
      verdict: "supported",
      severity: null,
      verified: true,
      superseded: false,
      hasDriftAlert: false,
      resolvedUrl: sourceUri,
      warnings: [],
      finding: null,
    };
  }
}

/**
 * Computes SHA-256 content hash for a document Buffer.
 *
 * @param {Buffer} buffer
 * @returns {string}
 */
export function computeContentHash(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

/**
 * Builds the incremental audit cache key combining content hash AND `as_of_date` (+ mode),
 * ensuring point-in-time date changes trigger re-evaluation while identical content+date hits cache.
 */
export function buildAuditCacheKey({
  provider,
  relPath,
  contentHash,
  asOfDate,
  mode,
  dosBaseUrl = "",
  rulesetVersion = AUDIT_RULESET_VERSION,
}) {
  const scope = mode === "live" ? dosBaseUrl || DEFAULT_DOS_LAW_BASE_URL : "offline";
  return `${rulesetVersion}:${provider}:${relPath}:${contentHash}:${asOfDate}:${mode}:${scope}`;
}

/**
 * Computes a deterministic `sync_hash` over substantive file audit state — strictly EXCLUDING
 * `as_of_date`, cache flags, and wall-clock timestamps — so downstream registers/dashboards
 * can detect real legal-drift deltas without noisy daily churn.
 */
export function computeSyncHash(fileResult) {
  const canonicalPayload = {
    provider: fileResult.provider,
    relPath: fileResult.relPath,
    format: fileResult.format,
    contentHash: fileResult.contentHash,
    status: fileResult.status,
    findings: (fileResult.findings || []).map((f) => ({
      ruleId: f.ruleId,
      severity: f.severity,
      line: f.line,
      citation: f.citation,
      category: f.category,
    })),
    entities: (fileResult.entities || []).map((e) => ({
      kind: e.kind,
      raw: e.raw,
      line: e.line,
      status: e.status,
      verdict: e.verdict,
      isVbhn: Boolean(e.isVbhn),
      superseded: Boolean(e.superseded),
    })),
  };
  return createHash("sha256").update(JSON.stringify(canonicalPayload)).digest("hex");
}

const MAX_CACHE_ENTRIES = 1000;

/**
 * Loads an incremental SHA-256 audit cache JSON file strictly inside `workspaceRoot`.
 * Records a non-fatal `_warning` when an existing cache file is rejected (oversized or corrupt).
 */
export function loadAuditCache(workspaceRoot, cachePath) {
  if (!cachePath) {
    return { schemaVersion: CACHE_SCHEMA_VERSION, entries: {}, _warning: null };
  }
  const { absPath, relPath } = resolveSafeWorkspacePath(workspaceRoot, cachePath, {
    mustExist: false,
  });
  if (!relPath.toLowerCase().endsWith(".json")) {
    throw new Error(`Invalid --cache path "${cachePath}": audit cache file must use a .json extension`);
  }
  if (!existsSync(absPath)) {
    return { schemaVersion: CACHE_SCHEMA_VERSION, entries: {}, _warning: null };
  }
  const fd = openSync(absPath, fsConstants.O_RDONLY | O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new Error(`Invalid --cache path "${cachePath}": target exists and is not a regular file`);
    }
    if (st.size === 0) {
      return { schemaVersion: CACHE_SCHEMA_VERSION, entries: {}, _warning: null };
    }
    if (st.size > MAX_CACHE_FILE_BYTES) {
      throw new Error(
        `Refusing to overwrite oversized file at --cache "${cachePath}" (${st.size} bytes exceeds ${MAX_CACHE_FILE_BYTES} bytes audit cache cap)`
      );
    }
    const raw = readFileSync(fd, "utf8");
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(
        `Refusing to overwrite non-cache file at --cache "${cachePath}" (not valid audit cache JSON)`
      );
    }
    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      typeof parsed.schemaVersion === "string" &&
      parsed.entries &&
      typeof parsed.entries === "object" &&
      !Array.isArray(parsed.entries)
    ) {
      if (parsed.schemaVersion === CACHE_SCHEMA_VERSION) {
        return { ...parsed, _warning: null };
      }
      return {
        schemaVersion: CACHE_SCHEMA_VERSION,
        entries: {},
        _warning: `Audit cache "${relPath}" schema version "${parsed.schemaVersion}" migrated to ${CACHE_SCHEMA_VERSION}.`,
      };
    }
    throw new Error(
      `Refusing to overwrite existing non-cache JSON file at --cache "${cachePath}" (missing schemaVersion/entries)`
    );
  } finally {
    closeSync(fd);
  }
}

function pruneCacheEntries(entriesObj, { activeKeys = null, maxEntries = MAX_CACHE_ENTRIES } = {}) {
  const keys = Object.keys(entriesObj || {});
  if (keys.length <= maxEntries) {
    return { ...entriesObj };
  }
  const activeSet = activeKeys instanceof Set ? activeKeys : new Set(activeKeys || []);
  const kept = {};
  // Always keep active keys from the current run first
  for (const k of keys) {
    if (activeSet.has(k)) {
      kept[k] = entriesObj[k];
    }
  }
  // Fill remaining capacity with most recently inserted entries (avoid .slice(-0) returning all!)
  const inactive = keys.filter((k) => !activeSet.has(k));
  const remainingSlots = Math.max(0, maxEntries - Object.keys(kept).length);
  const toKeepInactive = remainingSlots > 0 ? inactive.slice(-remainingSlots) : [];
  for (const k of toKeepInactive) {
    kept[k] = entriesObj[k];
  }
  return kept;
}

/**
 * Atomically saves the incremental audit cache strictly inside `workspaceRoot` via `O_NOFOLLOW`,
 * writing compact JSON and evicting stale entries until size fits within `MAX_CACHE_FILE_BYTES`.
 */
export function saveAuditCache(
  workspaceRoot,
  cachePath,
  cacheData,
  secretsToRedact = [],
  { activeKeys = null, maxEntries = MAX_CACHE_ENTRIES } = {}
) {
  if (!cachePath) return null;
  const { absPath, relPath } = resolveSafeWorkspacePath(workspaceRoot, cachePath, {
    mustExist: false,
  });
  if (!relPath.toLowerCase().endsWith(".json")) {
    throw new Error(`Invalid --cache path "${cachePath}": audit cache file must use a .json extension`);
  }
  const dir = dirname(absPath);
  mkdirSync(dir, { recursive: true });

  const activeSet = activeKeys instanceof Set ? activeKeys : new Set(activeKeys || []);
  const prunedEntries = pruneCacheEntries(cacheData?.entries || {}, {
    activeKeys: activeSet,
    maxEntries,
  });

  // O(N) linear byte-budget eviction: redact & measure each entry once, evict before final serialization
  const wrapperOverhead = Buffer.byteLength(
    `{"schemaVersion":"${CACHE_SCHEMA_VERSION}","entries":{}}\n`,
    "utf8"
  );
  const measured = new Map();
  let estimatedBytes = wrapperOverhead;
  for (const [k, rawVal] of Object.entries(prunedEntries)) {
    const safeVal = redactObjectDeep(rawVal, secretsToRedact);
    const entryJson = `${JSON.stringify(k)}:${JSON.stringify(safeVal)}`;
    const entryBytes = Buffer.byteLength(entryJson, "utf8") + 1; // +1 for comma
    measured.set(k, { safeVal, entryBytes });
    estimatedBytes += entryBytes;
  }

  if (estimatedBytes > MAX_CACHE_FILE_BYTES) {
    const inactiveKeys = Array.from(measured.keys()).filter((k) => !activeSet.has(k));
    for (const k of inactiveKeys) {
      estimatedBytes -= measured.get(k).entryBytes;
      measured.delete(k);
      if (estimatedBytes <= MAX_CACHE_FILE_BYTES) break;
    }
  }
  if (estimatedBytes > MAX_CACHE_FILE_BYTES) {
    for (const k of Array.from(measured.keys())) {
      estimatedBytes -= measured.get(k).entryBytes;
      measured.delete(k);
      if (estimatedBytes <= MAX_CACHE_FILE_BYTES) break;
    }
  }

  const finalEntries = {};
  for (const [k, { safeVal }] of measured.entries()) {
    finalEntries[k] = safeVal;
  }
  const serialized = `${JSON.stringify({
    schemaVersion: CACHE_SCHEMA_VERSION,
    entries: finalEntries,
  })}\n`;

  const tmpPath = join(dir, `.dos-audit-cache-${process.pid}-${randomBytes(6).toString("hex")}.tmp`);
  let fd;
  try {
    fd = openSync(
      tmpPath,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | O_NOFOLLOW,
      0o600
    );
    writeFileSync(fd, serialized, "utf8");
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(tmpPath, absPath);
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore
      }
    }
    try {
      unlinkSync(tmpPath);
    } catch {
      // Ignore
    }
    throw err;
  }
  return relPath;
}

/**
 * Runs a complete batch legal folder audit across `local`, `gdrive`, or `sharepoint`.
 */
export async function auditFolder({
  source = "local",
  folderDir = null,
  folderId = null,
  driveId = null,
  workspaceRoot = process.cwd(),
  asOfDate = null,
  offline = false,
  dosApiKey = "",
  dosBaseUrl = DEFAULT_DOS_LAW_BASE_URL,
  googleAccessToken = "",
  googleApiBaseUrl = undefined,
  sharePointAccessToken = "",
  sharePointGraphBaseUrl = undefined,
  cachePath = null,
  cacheStore = null,
  excludePaths = [],
  allowLoopback = false,
  maxFiles = undefined,
  maxRetries = undefined,
  retryBaseDelayMs = undefined,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  nowImpl = () => new Date(),
} = {}) {
  const effectiveAsOf = asOfDate
    ? validateIsoDate(asOfDate, "as_of_date")
    : formatVietnamIsoDate(nowImpl());
  const mode = offline ? "offline" : "live";
  const secretsToRedact = [dosApiKey, googleAccessToken, sharePointAccessToken].filter(Boolean);

  const provider = createSourceProvider({
    source,
    folderDir: source === "local" ? folderDir || workspaceRoot : undefined,
    folderId: folderId || (source === "sharepoint" ? "root" : undefined),
    driveId,
    accessToken:
      source === "gdrive"
        ? googleAccessToken
        : source === "sharepoint"
          ? sharePointAccessToken
          : undefined,
    ...(googleApiBaseUrl ? { apiBaseUrl: googleApiBaseUrl } : {}),
    ...(sharePointGraphBaseUrl ? { graphBaseUrl: sharePointGraphBaseUrl } : {}),
    allowLoopback,
    timeoutMs,
    ...(maxFiles !== undefined ? { maxFiles } : {}),
    ...(Array.isArray(excludePaths) && excludePaths.length > 0 ? { excludePaths } : {}),
    fetchImpl,
  });

  const dosClient = offline
    ? null
    : new DosLawClient({
        apiKey: dosApiKey,
        baseUrl: dosBaseUrl,
        allowLoopback,
        timeoutMs,
        fetchImpl,
        ...(maxRetries !== undefined ? { maxRetries } : {}),
        ...(retryBaseDelayMs !== undefined ? { retryBaseDelayMs } : {}),
      });

  const loadedCache =
    cacheStore && typeof cacheStore === "object"
      ? cacheStore
      : cachePath
        ? loadAuditCache(workspaceRoot, cachePath)
        : { schemaVersion: CACHE_SCHEMA_VERSION, entries: {}, _warning: null };
  if (!loadedCache.entries || typeof loadedCache.entries !== "object") {
    loadedCache.entries = {};
  }
  const cacheWarning = typeof loadedCache._warning === "string" ? loadedCache._warning : null;

  // Compute workspace-relative prefix for local SARIF artifact URIs (GitHub Code Scanning)
  let localWorkspacePrefix = "";
  if (source === "local") {
    try {
      const realWorkspace = assertSafeWorkspaceRoot(workspaceRoot);
      if (isWithinRoot(realWorkspace, provider.rootDir)) {
        localWorkspacePrefix = relative(realWorkspace, provider.rootDir).replace(/\\/g, "/");
      }
    } catch {
      localWorkspacePrefix = "";
    }
  }
  const toSarifUriPath = (relPath) =>
    localWorkspacePrefix ? `${localWorkspacePrefix}/${relPath}` : relPath;

  const scan = await provider.listAndLoadDocuments();

  const files = [];
  const allFindings = [];
  const activeCacheKeys = new Set();
  let cacheHits = 0;
  let cacheMisses = 0;

  try {
    for (const doc of scan.documents) {
      const contentHash = computeContentHash(doc.buffer);
      const sarifPath = toSarifUriPath(doc.relPath);
      const cacheKey = buildAuditCacheKey({
        provider: doc.provider,
        relPath: `${doc.id}:${doc.relPath}`,
        contentHash,
        asOfDate: effectiveAsOf,
        mode,
        dosBaseUrl: dosClient ? dosClient.baseUrl : "",
      });
      activeCacheKeys.add(cacheKey);

      const cached = loadedCache.entries[cacheKey];
      if (cached && cached.contentHash === contentHash && cached.asOfDate === effectiveAsOf) {
        cacheHits += 1;
        const hydrated = {
          ...cached,
          sarifPath,
          cacheHit: true,
        };
        files.push(hydrated);
        for (const f of hydrated.findings || []) {
          allFindings.push({
            ...f,
            fileId: hydrated.id,
            relPath: hydrated.relPath,
            sarifPath,
            provider: hydrated.provider,
          });
        }
        continue;
      }

      cacheMisses += 1;
      let extracted;
      try {
        extracted = extractTextFromBuffer(doc.buffer, doc.format);
      } catch (err) {
        const safeMsg = redactSecrets(err?.message || String(err), secretsToRedact);
        const parseFinding = {
          source: "extractor",
          ruleId: "document-extraction-blocked",
          category: "document_security",
          severity: "high",
          line: 1,
          citation: doc.relPath,
          excerpt: safeMsg,
          fileId: doc.id,
          relPath: doc.relPath,
          sarifPath,
          provider: doc.provider,
          title: {
            en: `Document extraction blocked or failed: ${doc.relPath}`,
            vi: `Không thể đọc hoặc đã chặn tài liệu: ${doc.relPath}`,
          },
          riskSummary: { en: safeMsg, vi: safeMsg },
          recommendation: {
            en: "Inspect the file for corruption, invalid UTF-8, zip-bomb ratios, or XXE payloads.",
            vi: "Kiểm tra tệp bị hỏng, sai mã hóa UTF-8, tỷ lệ nén bất thường hoặc khai báo XXE.",
          },
        };
        const failedRecord = {
          id: doc.id,
          provider: doc.provider,
          relPath: doc.relPath,
          sarifPath,
          name: doc.name,
          format: doc.format,
          byteSize: doc.byteSize,
          lineCount: 0,
          modifiedTime: doc.modifiedTime || null,
          contentHash,
          asOfDate: effectiveAsOf,
          mode,
          cacheHit: false,
          status: "extraction_error",
          error: safeMsg,
          entities: [],
          findings: [parseFinding],
          counts: {
            totalEntities: 0,
            operativeCount: 0,
            vbhnCount: 0,
            expiredOrSupersededCount: 0,
            tthcCount: 0,
            tthcDriftCount: 0,
            hsCodeCount: 0,
            critical: 0,
            high: 1,
            medium: 0,
            low: 0,
          },
        };
        failedRecord.sync_hash = computeSyncHash(failedRecord);
        files.push(failedRecord);
        allFindings.push(parseFinding);
        continue;
      }

      const entitiesRaw = extractLegalEntities(extracted.lines);
      const verifiedEntities = [];
      const fileFindings = [];
      let hadApiError = false;

      for (const entity of entitiesRaw.all) {
        let verified = null;
        try {
          if (offline) {
            verified = verifyEntityOffline(entity, effectiveAsOf);
          } else if (entity.kind === "canonical_uri") {
            verified = await dosClient.verifyCanonicalUri(entity, effectiveAsOf);
          } else if (entity.kind === "statute") {
            verified = await dosClient.verifyStatute(entity, effectiveAsOf);
          } else if (entity.kind === "tthc_procedure") {
            verified = await dosClient.verifyProcedure(entity, effectiveAsOf);
          } else if (entity.kind === "hs_code") {
            verified = await dosClient.verifyHsCode(entity, effectiveAsOf);
          }
        } catch (err) {
          hadApiError = true;
          const safeMsg = redactSecrets(err?.message || String(err), secretsToRedact);
          const apiFinding = {
            source: "dos_api",
            ruleId: "dos-api-verification-failed",
            category: "api_error",
            severity: "high",
            line: entity.line || 1,
            citation: entity.citedDocNumber || entity.canonicalUri || entity.procedureCode || entity.hsCode || entity.raw,
            excerpt: safeMsg,
            fileId: doc.id,
            relPath: doc.relPath,
            sarifPath,
            provider: doc.provider,
            title: {
              en: `Live DOS Legal API verification failed for ${entity.raw}`,
              vi: `Xác minh trực tiếp qua DOS Legal API thất bại cho ${entity.raw}`,
            },
            riskSummary: { en: safeMsg, vi: safeMsg },
            recommendation: {
              en: "Re-run once DOS Legal API availability or rate limits recover; cached files will be skipped automatically.",
              vi: "Chạy lại sau khi DOS Legal API ổn định hoặc hết giới hạn tần suất; các tệp đã đệm sẽ tự động bỏ qua.",
            },
          };
          fileFindings.push(apiFinding);
          verifiedEntities.push({
            ...entity,
            mode: "live",
            asOfDate: effectiveAsOf,
            status: "API_ERROR",
            verdict: "api_error",
            severity: "high",
            verified: false,
            superseded: false,
            warnings: [safeMsg],
          });
          continue;
        }

        if (verified) {
          verifiedEntities.push(verified);
          if (verified.finding) {
            fileFindings.push({
              ...verified.finding,
              fileId: doc.id,
              relPath: doc.relPath,
              sarifPath,
              provider: doc.provider,
            });
          }
        }
      }

      fileFindings.sort((a, b) => {
        const rankDiff = (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0);
        if (rankDiff !== 0) return rankDiff;
        if ((a.line || 0) !== (b.line || 0)) return (a.line || 0) - (b.line || 0);
        return String(a.ruleId || "").localeCompare(String(b.ruleId || ""));
      });

      const critical = fileFindings.filter((f) => f.severity === "critical").length;
      const high = fileFindings.filter((f) => f.severity === "high").length;
      const medium = fileFindings.filter((f) => f.severity === "medium").length;
      const low = fileFindings.filter((f) => f.severity === "low").length;

      const hasUnverifiedEntities = verifiedEntities.some(
        (e) => e.status === "OFFLINE_UNVERIFIED" || e.verdict === "unverified_offline"
      );
      const status = hadApiError
        ? "api_error"
        : critical > 0 || high > 0
          ? "action_required"
          : medium > 0 || low > 0
            ? "review_recommended"
            : hasUnverifiedEntities
              ? "unverified"
              : "clean";

      const fileRecord = {
        id: doc.id,
        provider: doc.provider,
        relPath: doc.relPath,
        sarifPath,
        name: doc.name,
        format: doc.format,
        byteSize: doc.byteSize,
        lineCount: extracted.lines.length,
        modifiedTime: doc.modifiedTime || null,
        contentHash,
        asOfDate: effectiveAsOf,
        mode,
        cacheHit: false,
        status,
        entities: verifiedEntities.map(({ finding: _omit, ...rest }) => rest),
        findings: fileFindings,
        counts: {
          totalEntities: verifiedEntities.length,
          operativeCount: verifiedEntities.filter(
            (e) => (e.kind === "statute" || e.kind === "canonical_uri") && !e.isVbhn
          ).length,
          vbhnCount: verifiedEntities.filter((e) => e.isVbhn).length,
          expiredOrSupersededCount: verifiedEntities.filter(
            (e) => e.superseded || e.verdict === "expired"
          ).length,
          tthcCount: verifiedEntities.filter((e) => e.kind === "tthc_procedure").length,
          tthcDriftCount: verifiedEntities.filter(
            (e) => e.kind === "tthc_procedure" && e.hasDriftAlert
          ).length,
          hsCodeCount: verifiedEntities.filter((e) => e.kind === "hs_code").length,
          critical,
          high,
          medium,
          low,
        },
      };
      fileRecord.sync_hash = computeSyncHash(fileRecord);

      // Never cache files that encountered transient API errors
      if (!hadApiError) {
        loadedCache.entries[cacheKey] = redactObjectDeep(fileRecord, secretsToRedact);
      }
      files.push(fileRecord);
      allFindings.push(...fileFindings);
    }

    // Fail-closed CI coverage: emit a gate-visible `high` finding for every unreadable,
    // download-failed, oversized, or depth-limited item that could not be audited!
    for (const item of scan.skippedOversized) {
      const reason = item.reason || `exceeded max allowed size (${item.bytes ?? "?"} > ${item.maxBytes ?? "?"} bytes)`;
      allFindings.push({
        source: "provider",
        ruleId: "document-not-audited",
        category: "audit_coverage",
        severity: "high",
        line: 1,
        citation: item.relPath,
        excerpt: reason,
        fileId: `skipped:oversized:${item.relPath}`,
        relPath: item.relPath,
        sarifPath: toSarifUriPath(item.relPath),
        provider: scan.source,
        title: {
          en: `Document skipped (oversized) and not audited: ${item.relPath}`,
          vi: `Tài liệu bị bỏ qua (vượt dung lượng) và chưa được kiểm toán: ${item.relPath}`,
        },
        riskSummary: { en: reason, vi: reason },
        recommendation: {
          en: "Split or review the oversized document manually before certifying folder compliance.",
          vi: "Tách nhỏ hoặc rà soát thủ công tài liệu vượt giới hạn dung lượng trước khi xác nhận tuân thủ.",
        },
      });
    }

    for (const item of scan.skippedSymlinks) {
      const reason = redactSecrets(item.reason || "symlink_blocked", secretsToRedact);
      allFindings.push({
        source: "provider",
        ruleId: "document-not-audited",
        category: "audit_coverage",
        severity: "high",
        line: 1,
        citation: item.relPath,
        excerpt: reason,
        fileId: `skipped:symlink:${item.relPath}`,
        relPath: item.relPath,
        sarifPath: toSarifUriPath(item.relPath),
        provider: scan.source,
        title: {
          en: `Symlink skipped (${reason}) and not audited: ${item.relPath}`,
          vi: `Liên kết tượng trưng (symlink) bị chặn (${reason}) và chưa được kiểm toán: ${item.relPath}`,
        },
        riskSummary: { en: reason, vi: reason },
        recommendation: {
          en: "Replace escaping/broken symlinks with regular files inside the audited folder.",
          vi: "Thay symlink thoát thư mục/hỏng bằng tệp thật nằm trong thư mục kiểm toán.",
        },
      });
    }

    for (const item of scan.skippedUnreadable) {
      const reason = redactSecrets(item.reason || "unreadable", secretsToRedact);
      allFindings.push({
        source: "provider",
        ruleId: "document-not-audited",
        category: "audit_coverage",
        severity: "high",
        line: 1,
        citation: item.relPath,
        excerpt: reason,
        fileId: `skipped:unreadable:${item.relPath}`,
        relPath: item.relPath,
        sarifPath: toSarifUriPath(item.relPath),
        provider: scan.source,
        title: {
          en: `Document or folder could not be read/downloaded and was not audited: ${item.relPath}`,
          vi: `Không thể đọc/tải tài liệu hoặc thư mục (chưa được kiểm toán): ${item.relPath}`,
        },
        riskSummary: { en: reason, vi: reason },
        recommendation: {
          en: "Fix permissions, network/download errors, or folder depth limits and re-run the audit.",
          vi: "Khắc phục quyền truy cập, lỗi tải tệp hoặc giới hạn độ sâu thư mục và chạy lại kiểm toán.",
        },
      });
    }
  } finally {
    if (cachePath) {
      saveAuditCache(workspaceRoot, cachePath, loadedCache, secretsToRedact, {
        activeKeys: activeCacheKeys,
      });
    }
  }

  allFindings.sort((a, b) => {
    const rankDiff = (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0);
    if (rankDiff !== 0) return rankDiff;
    if (a.relPath !== b.relPath) return a.relPath < b.relPath ? -1 : 1;
    return (a.line || 0) - (b.line || 0);
  });

  const summary = {
    filesScanned: files.length,
    filesActionRequired: files.filter(
      (f) => f.status === "action_required" || f.status === "extraction_error" || f.status === "api_error"
    ).length,
    filesReviewRecommended: files.filter((f) => f.status === "review_recommended").length,
    filesUnverified: files.filter((f) => f.status === "unverified").length,
    filesClean: files.filter((f) => f.status === "clean").length,
    cacheHits,
    cacheMisses,
    dosApiRequests: dosClient ? dosClient.requestCount : 0,
    totalFindings: allFindings.length,
    critical: allFindings.filter((f) => f.severity === "critical").length,
    high: allFindings.filter((f) => f.severity === "high").length,
    medium: allFindings.filter((f) => f.severity === "medium").length,
    low: allFindings.filter((f) => f.severity === "low").length,
    totalEntities: files.reduce((sum, f) => sum + f.counts.totalEntities, 0),
    vbhnCount: files.reduce((sum, f) => sum + f.counts.vbhnCount, 0),
    expiredOrSupersededCount: files.reduce((sum, f) => sum + f.counts.expiredOrSupersededCount, 0),
    tthcCount: files.reduce((sum, f) => sum + f.counts.tthcCount, 0),
    tthcDriftCount: files.reduce((sum, f) => sum + f.counts.tthcDriftCount, 0),
    hsCodeCount: files.reduce((sum, f) => sum + f.counts.hsCodeCount, 0),
    skippedSymlinks: scan.skippedSymlinks.length,
    skippedOversized: scan.skippedOversized.length,
    skippedUnsupported: scan.skippedUnsupported.length,
    skippedUnreadable: scan.skippedUnreadable.length,
  };

  return redactObjectDeep(
    {
      tool: {
        name: "dos-law-cloud-drive-legal-folder-auditor",
        version: "0.54.0",
      },
      source: scan.source,
      rootLabel: scan.rootLabel,
      mode: offline ? "offline_dry_run" : "live",
      asOfDate: effectiveAsOf,
      ...(cacheWarning ? { cacheWarning } : {}),
      summary,
      files,
      allFindings,
      skipped: {
        symlinks: scan.skippedSymlinks,
        oversized: scan.skippedOversized,
        unsupported: scan.skippedUnsupported,
        unreadable: scan.skippedUnreadable,
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    },
    secretsToRedact
  );
}
