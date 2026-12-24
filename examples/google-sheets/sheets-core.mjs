/**
 * Zero-dependency Node.js test harness & offline #545 parity fixtures for
 * `examples/google-sheets/Code.gs` (https://api.dos.ai/v1/law).
 *
 * Evaluates the real `Code.gs` source in a deterministic mock Google Apps Script
 * `vm` sandbox (`UrlFetchApp`, `CacheService`, `PropertiesService`, `Session`,
 * `Utilities`, `Logger`) so every custom formula, 10-minute cache TTL, degraded
 * no-cache guard, URL sanitizer, and secret redactor is verified under `node --test`.
 *
 * Disclaimer: Not legal advice, not tax advice, and not professional advice.
 * Miễn trừ trách nhiệm: Không phải tư vấn pháp lý, không phải tư vấn thuế và không phải tư vấn chuyên môn.
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const HERE = dirname(fileURLToPath(import.meta.url));
export const CODE_GS_PATH = join(HERE, "Code.gs");

export const DEFAULT_TIMEZONE = "Asia/Ho_Chi_Minh";
export const DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const DVCQG_ORIGIN = "https://dichvucong.gov.vn/";
export const CACHE_TTL_SECONDS = 600;

export const NON_ADVICE_DISCLAIMER_EN =
  "Not legal advice, not tax advice, and not professional advice.";
export const NON_ADVICE_DISCLAIMER_VI =
  "Không phải tư vấn pháp lý, không phải tư vấn thuế và không phải tư vấn chuyên môn.";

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

export const OFFICIAL_DVCQG_SAMPLE_CODES = Object.freeze([
  "1.001193",
  "1.004602",
  "2.002043",
]);

export const OFFLINE_TTHC_PARITY_FIXTURES = Object.freeze({
  "1.001193": Object.freeze({
    procedure_code: "1.001193",
    slug: "dang-ky-khai-sinh",
    name: "Đăng ký khai sinh",
    promulgating_agency_name: "Bộ Tư pháp",
    executing_agencies: "Ủy ban nhân dân cấp xã",
    is_ward: true,
    is_full_process: true,
    as_of_date: "2026-01-01",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    has_drift_alert: false,
    execution_methods: [
      {
        submission_method: "Trực tuyến",
        processing_time: 1,
        processing_time_unit: "Ngày làm việc",
        fees: [{ value: 0, currency_name: "VND" }],
      },
    ],
    execution_cases: [
      {
        name: "Khai sinh đúng hạn",
        profile_components: [{ name: "Tờ khai đăng ký khai sinh", required: true }],
      },
    ],
    legal_bases: [
      {
        doc_number: "60/2014/QH13",
        doc_uri: "vn/luat/2014/60-2014-qh13",
        effectiveness_status: "effective",
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
    attachments: [],
  }),
  "1.004602": Object.freeze({
    procedure_code: "1.004602",
    slug: "cap-giay-phep-kinh-doanh-dich-vu-lu-hanh-quoc-te",
    name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
    promulgating_agency_name: "Bộ Văn hóa, Thể thao và Du lịch",
    executing_agencies: "Cục Du lịch Quốc gia Việt Nam",
    is_ministry: true,
    is_full_process: true,
    as_of_date: "2026-01-01",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    has_drift_alert: false,
    execution_methods: [
      {
        submission_method: "Trực tuyến",
        processing_time: 10,
        processing_time_unit: "Ngày làm việc",
        fees: [{ value: 3000000, currency_name: "VND" }],
      },
    ],
    execution_cases: [
      {
        name: "Cấp mới giấy phép lữ hành quốc tế",
        profile_components: [{ name: "Đơn đề nghị cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế", required: true }],
      },
    ],
    legal_bases: [
      {
        doc_number: "09/2017/QH14",
        doc_uri: "vn/luat/2017/09-2017-qh14",
        effectiveness_status: "effective",
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
    attachments: [],
  }),
  "2.002043": Object.freeze({
    procedure_code: "2.002043",
    slug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
    name: "Đăng ký thành lập công ty cổ phần",
    promulgating_agency_name: "Bộ Tài chính",
    executing_agencies: "Phòng Đăng ký kinh doanh cấp tỉnh",
    is_province: true,
    is_full_process: true,
    as_of_date: "2026-01-01",
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
    legal_basis_count: 2,
    linked_legal_basis_count: 2,
    has_drift_alert: true,
    execution_methods: [
      {
        submission_method: "Trực tuyến",
        processing_time: 3,
        processing_time_unit: "Ngày làm việc",
        fees: [{ value: 0, currency_name: "VND" }],
      },
    ],
    execution_cases: [
      {
        name: "Đăng ký thành lập mới",
        profile_components: [
          { name: "Giấy đề nghị đăng ký doanh nghiệp", required: true },
          { name: "Điều lệ công ty", required: true },
        ],
      },
    ],
    legal_bases: [
      {
        doc_number: "59/2020/QH14",
        doc_uri: "vn/luat/2020/59-2020-qh14",
        effectiveness_status: "effective",
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
      {
        doc_number: "01/2021/NĐ-CP",
        doc_uri: "vn/nd/2021/01-2021-nd-cp",
        effectiveness_status: "expired",
        drift_alert: true,
        drift_severity: "expired",
        drift_message:
          "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
      },
    ],
    attachments: [{ id: "att-2002043-1", file_name: "giay-de-nghi-dkdn.docx" }],
  }),
});

export const OFFLINE_HS_TARIFF_FIXTURES = Object.freeze({
  "09012110": Object.freeze({
    code: "09012110",
    code_formatted: "0901.21.10",
    description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
    unit_vi: "kg",
    mfn_rate_pct: 30,
    mfn_rate_text: "30%",
    best_fta_regime: "EVFTA",
    best_fta_rate_pct: 0,
    best_fta_rate_text: "0%",
    best_fta_co_form: "EUR.1 / REX",
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
    as_of: "2026-01-01",
    rates: [
      {
        regime: "MFN",
        rate_pct: 30,
        rate_text: "30%",
        co_form: null,
        source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
        valid_range: ["2023-07-15", null],
      },
      {
        regime: "EVFTA",
        rate_pct: 0,
        rate_text: "0%",
        co_form: "EUR.1 / REX",
        source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
        valid_range: ["2026-01-01", null],
      },
      {
        regime: "ATIGA",
        rate_pct: 5,
        rate_text: "5%",
        co_form: "Form D",
        source_doc_uri: "vn/nd/2022/126-2022-nd-cp",
        valid_range: ["2022-12-30", null],
      },
      {
        regime: "CPTPP",
        rate_pct: 0,
        rate_text: "0%",
        co_form: "C/O CPTPP",
        source_doc_uri: "vn/nd/2022/115-2022-nd-cp",
        valid_range: ["2022-12-30", null],
      },
    ],
  }),
  "84713020": Object.freeze({
    code: "84713020",
    code_formatted: "8471.30.20",
    description_vi: "Máy tính xách tay (laptop), trọng lượng không quá 10 kg",
    unit_vi: "cái",
    mfn_rate_pct: 0,
    mfn_rate_text: "0%",
    best_fta_regime: "EVFTA",
    best_fta_rate_pct: 0,
    best_fta_rate_text: "0%",
    best_fta_co_form: "EUR.1",
    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
    as_of: "2026-01-01",
    rates: [
      {
        regime: "MFN",
        rate_pct: 0,
        rate_text: "0%",
        co_form: null,
        source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
        valid_range: ["2023-07-15", null],
      },
      {
        regime: "EVFTA",
        rate_pct: 0,
        rate_text: "0%",
        co_form: "EUR.1",
        source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
        valid_range: ["2026-01-01", null],
      },
    ],
  }),
});

/**
 * Formats a Date into YYYY-MM-DD in the given IANA timezone (default Asia/Ho_Chi_Minh).
 */
export function formatIsoDateInTimeZone(dateObj, timeZone = DEFAULT_TIMEZONE) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone || DEFAULT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(dateObj instanceof Date ? dateObj : new Date());
}

/**
 * Creates a deterministic offline fetch handler serving #545 TTHC and HS/FTA fixtures.
 */
export function createOfflineParityFetch({ degraded = false, noStoreHeader = false } = {}) {
  return (url) => {
    const parsedUrl = new URL(url);
    const headers = noStoreHeader ? { "Cache-Control": "no-store, private" } : {};
    const wrap = (payload) => {
      const body = degraded ? { ...payload, degraded: true } : payload;
      return {
        getResponseCode: () => 200,
        getAllHeaders: () => headers,
        getContentText: () => JSON.stringify(body),
      };
    };

    if (parsedUrl.pathname.startsWith("/v1/law/hs-codes/")) {
      const code = decodeURIComponent(parsedUrl.pathname.slice("/v1/law/hs-codes/".length));
      const fixture = OFFLINE_HS_TARIFF_FIXTURES[code];
      if (fixture) {
        const asOf = parsedUrl.searchParams.get("as_of") || fixture.as_of;
        return wrap({ ...fixture, as_of: asOf });
      }
      return {
        getResponseCode: () => 404,
        getAllHeaders: () => ({}),
        getContentText: () => JSON.stringify({ error: { code: "NOT_FOUND", message: "HS code not found" } }),
      };
    }

    if (parsedUrl.pathname === "/v1/law/hs-codes") {
      const q = (parsedUrl.searchParams.get("q") || "").toLowerCase();
      const limit = Number(parsedUrl.searchParams.get("limit") || 10);
      const items = Object.values(OFFLINE_HS_TARIFF_FIXTURES)
        .filter((f) => !q || f.code.includes(q) || f.description_vi.toLowerCase().includes(q))
        .slice(0, limit);
      return wrap({ items, total: items.length, page: 1, limit });
    }

    if (parsedUrl.pathname.startsWith("/v1/law/procedures/")) {
      const code = decodeURIComponent(parsedUrl.pathname.slice("/v1/law/procedures/".length));
      const fixture =
        OFFLINE_TTHC_PARITY_FIXTURES[code] ||
        Object.values(OFFLINE_TTHC_PARITY_FIXTURES).find((f) => f.slug === code);
      if (fixture) {
        const asOfDate = parsedUrl.searchParams.get("as_of_date") || fixture.as_of_date;
        return wrap({ ...fixture, as_of_date: asOfDate });
      }
      return {
        getResponseCode: () => 404,
        getAllHeaders: () => ({}),
        getContentText: () => JSON.stringify({ error: { code: "NOT_FOUND", message: "Procedure not found" } }),
      };
    }

    if (parsedUrl.pathname === "/v1/law/procedures") {
      const q = (parsedUrl.searchParams.get("q") || "").toLowerCase();
      const pageSize = Number(parsedUrl.searchParams.get("page_size") || 10);
      const items = Object.values(OFFLINE_TTHC_PARITY_FIXTURES)
        .filter(
          (f) =>
            !q ||
            f.procedure_code.toLowerCase().includes(q) ||
            f.name.toLowerCase().includes(q) ||
            f.slug.toLowerCase().includes(q)
        )
        .slice(0, pageSize);
      return wrap({ items, pagination: { page: 1, page_size: pageSize, total_items: items.length, total_pages: 1 } });
    }

    return {
      getResponseCode: () => 404,
      getAllHeaders: () => ({}),
      getContentText: () => JSON.stringify({ error: { code: "NOT_FOUND", message: "Unknown route" } }),
    };
  };
}

/**
 * Loads `examples/google-sheets/Code.gs` into a mock Google Apps Script `vm` sandbox.
 */
export function createGoogleSheetsHarness({
  fetchImpl = createOfflineParityFetch(),
  apiKey = "dos_sk_mock_sheets_harness_key",
  scriptTimeZone = "UTC",
} = {}) {
  const code = readFileSync(CODE_GS_PATH, "utf8");
  const cacheStore = new Map();
  const cachePuts = [];
  const propsStore = new Map();
  if (apiKey !== null && apiKey !== undefined) {
    propsStore.set("DOS_API_KEY", apiKey);
  }
  const fetchCalls = [];
  const formattedTimeZones = [];

  const sandbox = vm.createContext({
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propsStore.has(k) ? propsStore.get(k) : null),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v, ttlSeconds) => {
          cacheStore.set(k, v);
          cachePuts.push({ key: k, value: v, ttlSeconds });
        },
      }),
    },
    Session: {
      getScriptTimeZone: () => scriptTimeZone,
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: "sha256" },
      Charset: { UTF_8: "utf8" },
      computeDigest: (_alg, raw) => Array.from(createHash("sha256").update(String(raw)).digest()),
      formatDate: (dt, tz) => {
        formattedTimeZones.push(tz);
        return formatIsoDateInTimeZone(dt, tz);
      },
    },
    Logger: { log: () => {} },
    UrlFetchApp: {
      fetch: (url, options) => {
        fetchCalls.push({
          url,
          method: String(options?.method || "get").toUpperCase(),
          headers: options?.headers || {},
          followRedirects: options?.followRedirects,
          body: options?.payload ? JSON.parse(options.payload) : null,
        });
        return fetchImpl(url, options);
      },
    },
    encodeURIComponent,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Date,
    Math,
    RegExp,
    Error,
  });

  vm.runInContext(code, sandbox);
  return { sandbox, fetchCalls, cacheStore, cachePuts, propsStore, formattedTimeZones };
}
