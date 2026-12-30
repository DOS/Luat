import type { CliIo } from "./cli.js";
import type { ParsedCliArgs } from "./cli-query.js";
import { DEFAULT_BASE_URL, DosLawApiError, DosLawClient } from "./client.js";
import {
  DEFAULT_API_KEY_ENV,
  isAllowedEndpointUrl,
  redactSecrets,
} from "./mcp-proxy.js";
import {
  PROCEDURE_LEVELS,
  type ProcedureDetail,
  type ProcedureLevel,
  type ProcedureSummary,
  type SearchProceduresParams,
  type SearchProceduresResponse,
} from "./types.js";
import { isValidProcedureCodeOrSlug } from "./uri.js";

const VALID_PROCEDURE_LEVELS = new Set<ProcedureLevel>(PROCEDURE_LEVELS);

const PROCEDURES_BOOLEAN_FLAGS: ReadonlySet<string> = new Set([
  "json",
  "mock",
  "full-process",
]);

const PROCEDURES_VALIDATE_CODE_ALLOWED_FLAGS = new Set([
  "validate-code",
  "json",
]);

const PROCEDURES_SEARCH_ALLOWED_FLAGS = new Set([
  "query",
  "q",
  "level",
  "agency-code",
  "category",
  "full-process",
  "page",
  "page-size",
  "mock",
  "json",
  "base-url",
  "api-key",
  "api-key-env",
]);

const PROCEDURES_DETAIL_ALLOWED_FLAGS = new Set([
  "as-of",
  "mock",
  "json",
  "base-url",
  "api-key",
  "api-key-env",
]);

export const PROCEDURES_HELP_TEXT = `dos-law-check procedures — Search & inspect Vietnam Administrative Procedures (TTHC) with Legal-Basis Drift Alerts (/v1/law/procedures)

Usage:
  dos-law-check procedures --validate-code <code_or_slug> [--json]
  dos-law-check procedures search [query] [--query <text> | --q <text>] [--level <ministry|province|ward>] [--agency-code <code>] [--category <text>] [--full-process] [--page <n>] [--page-size <1..50>] [--mock] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check procedures detail <code_or_slug> [--as-of <YYYY-MM-DD>] [--mock] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]

Offline Modes (zero network, no API key required):
  --validate-code <val>    Validate a procedure code (e.g. 2.002043) or slug offline (exit 0 valid, 1 invalid)
  --mock                   Return deterministic offline TTHC fixtures for search or detail

Levels:
  ${PROCEDURE_LEVELS.join(", ")}

Security:
  --base-url enforces https:// or loopback http://127.0.0.1 / http://localhost.
  API keys are never printed (prefer DOS_API_KEY / --api-key-env over --api-key).`;

export function getProceduresBooleanFlags(): ReadonlySet<string> {
  return PROCEDURES_BOOLEAN_FLAGS;
}

function createRedactingIo(
  parsed: ParsedCliArgs,
  io: CliIo
): {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
} {
  const rawApiKeyEnv = parsed.flags["api-key-env"];
  const flagApiKeys = !parsed.missingValueFlags.has("api-key")
    ? (parsed.flagValues["api-key"] ?? [])
    : [];
  const envApiKey =
    rawApiKeyEnv && !parsed.missingValueFlags.has("api-key-env")
      ? io.env[rawApiKeyEnv.trim()]
      : undefined;

  const secrets = Array.from(
    new Set(
      [...flagApiKeys, envApiKey, io.env[DEFAULT_API_KEY_ENV]]
        .flatMap((value) => (value ? [value, value.trim()] : []))
        .filter((value) => value.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  const redact = (text: string): string => {
    let out = redactSecrets(text);
    out = out.replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]");
    for (const secret of secrets) {
      out = redactSecrets(out, secret);
    }
    return out;
  };

  return {
    stdout: (line: string) => io.stdout(redact(line)),
    stderr: (line: string) => io.stderr(redact(line)),
  };
}

function parseBooleanFlag(
  parsed: ParsedCliArgs,
  name: string,
  stderr: (line: string) => void
): boolean | null {
  const raw = parsed.flags[name];
  if (raw !== undefined && raw !== "true" && raw !== "false") {
    stderr(`Error: --${name} does not accept a value ("${raw}").`);
    return null;
  }
  return raw === "true";
}

function parseOptionalBooleanFlag(
  parsed: ParsedCliArgs,
  name: string,
  stderr: (line: string) => void
): boolean | undefined | null {
  const raw = parsed.flags[name];
  if (raw === undefined) {
    return undefined;
  }
  if (raw === "true") {
    return true;
  }
  if (raw === "false") {
    return false;
  }
  stderr(`Error: --${name} expects true or false (got "${raw}").`);
  return null;
}

function parseIntInRange(raw: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return null;
  }
  return parsed;
}

function parseIsoDate(raw: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return null;
  }
  const [yRaw, mRaw, dRaw] = raw.split("-");
  const year = Number(yRaw);
  const month = Number(mRaw);
  const day = Number(dRaw);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return raw;
}

function validateAllowedFlags(
  parsed: ParsedCliArgs,
  allowed: ReadonlySet<string>,
  label: string,
  stderr: (line: string) => void
): boolean {
  for (const key of Object.keys(parsed.flags)) {
    if (!allowed.has(key)) {
      stderr(`Error: unknown option --${key} for ${label}.`);
      return false;
    }
  }
  for (const missing of parsed.missingValueFlags) {
    stderr(`Error: --${missing} requires a value.`);
    return false;
  }
  return true;
}

function resolveNetworkClient(
  parsed: ParsedCliArgs,
  io: CliIo,
  stderr: (line: string) => void
): DosLawClient | null {
  const rawBaseUrl = parsed.flags["base-url"] ?? DEFAULT_BASE_URL;
  if (rawBaseUrl.trim().length === 0 || !isAllowedEndpointUrl(rawBaseUrl)) {
    stderr(
      "Error: --base-url must use https:// or local loopback http://127.0.0.1 / http://localhost."
    );
    return null;
  }
  const baseUrl = rawBaseUrl.trim().replace(/\/+$/, "");

  const rawApiKeyEnv = parsed.flags["api-key-env"];
  if (rawApiKeyEnv !== undefined && rawApiKeyEnv.trim().length === 0) {
    stderr(
      "Error: --api-key-env requires a non-empty environment variable name."
    );
    return null;
  }
  const apiKeyEnv = rawApiKeyEnv?.trim() || DEFAULT_API_KEY_ENV;

  const rawApiKey = parsed.flags["api-key"];
  if (rawApiKey !== undefined && rawApiKey.trim().length === 0) {
    stderr("Error: --api-key requires a non-empty API key.");
    return null;
  }

  const resolvedKey =
    rawApiKey !== undefined ? rawApiKey.trim() : io.env[apiKeyEnv]?.trim();
  if (!resolvedKey) {
    stderr(
      `Error: API key is required. Set ${apiKeyEnv} or pass --api-key <key> (or pass --mock for offline fixtures).`
    );
    return null;
  }

  return new DosLawClient({
    apiKey: resolvedKey,
    baseUrl,
    ...(io.fetch ? { fetch: io.fetch } : {}),
  });
}

function formatApiError(action: string, err: unknown): string {
  if (err instanceof DosLawApiError) {
    const meta: string[] = [`HTTP ${err.status}`];
    if (err.code) {
      meta.push(String(err.code));
    }
    if (err.errorType) {
      meta.push(err.errorType);
    }
    const suffix: string[] = [];
    if (err.requestId) {
      suffix.push(`request_id=${err.requestId}`);
    }
    if (err.retryAfterSeconds !== undefined) {
      suffix.push(`retry_after=${err.retryAfterSeconds}s`);
    }
    const suffixText = suffix.length > 0 ? ` [${suffix.join(", ")}]` : "";
    return `Error: procedures ${action} failed (${meta.join(", ")}): ${err.message}${suffixText}`;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return `Error: procedures ${action} failed: ${msg}`;
}

const MOCK_AS_OF_DATE = "2026-12-23";
const MOCK_SOURCE_UPDATED_AT = "2026-12-20T00:00:00.000Z";
const MOCK_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const MOCK_PROCEDURES_CATALOG: readonly ProcedureDetail[] = [
  {
    id: "019d2bfc-e1a1-723a-9dd8-0513fa05b150",
    dvcqg_id: "019d2bfc-e1a1-723a-9dd8-0513fa05b150",
    procedure_code: "2.002043",
    slug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
    name: "Đăng ký thành lập công ty cổ phần",
    formality_type: "STANDARD",
    state: "UPDATED",
    decision_number: "2370/BTC-QĐ",
    decision_date: "2026-08-24",
    publication_date: "2026-08-27",
    promulgating_agency_code: "G12",
    promulgating_agency_name: "Bộ Tài chính",
    executing_agencies: "Sở Tài chính các tỉnh, thành phố",
    is_ministry: false,
    is_province: true,
    is_ward: false,
    is_other_agency: false,
    is_full_process: true,
    is_non_territorial: false,
    is_offline_only: false,
    categories: ["Thành lập và hoạt động của doanh nghiệp"],
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
    source_updated_at: MOCK_SOURCE_UPDATED_AT,
    legal_basis_count: 2,
    linked_legal_basis_count: 2,
    has_drift_alert: true,
    executing_agencies_details: [
      {
        code: "G12.SO",
        name: "Cơ quan đăng ký kinh doanh cấp tỉnh (Sở Tài chính)",
      },
    ],
    categories_details: [
      { code: "DN-01", name: "Thành lập và hoạt động của doanh nghiệp" },
    ],
    subject_types: [
      { code: "DT1", name: "Công dân Việt Nam" },
      { code: "DT2", name: "Tổ chức, cá nhân trong nước và nước ngoài" },
    ],
    results: [{ name: "Giấy chứng nhận đăng ký doanh nghiệp" }],
    execution_methods: [
      {
        submission_method: "ONLINE",
        processing_time: 3,
        processing_time_unit: "WORKING_DAY",
        description: "Nộp hồ sơ qua Cổng Dịch vụ công quốc gia.",
        fees: [
          {
            type: "FEE",
            value: 0,
            currency_name: "VNĐ",
            description: "Miễn lệ phí đăng ký doanh nghiệp qua mạng điện tử.",
          },
        ],
      },
    ],
    execution_steps: [
      {
        step_order: 1,
        name: "Chuẩn bị và nộp hồ sơ đăng ký thành lập",
        description: "Chuẩn bị hồ sơ và nộp trực tuyến hoặc trực tiếp.",
      },
      {
        step_order: 2,
        name: "Tiếp nhận và trả kết quả",
        description:
          "Trong 03 ngày làm việc cấp Giấy chứng nhận đăng ký doanh nghiệp.",
      },
    ],
    execution_cases: [
      {
        name: "Hồ sơ đăng ký thành lập mới",
        profile_components: [
          {
            profile_component_id: "019fa6ef-0001-7000-8000-000000000001",
            code: "000.00.00.G12-001",
            name: "Giấy đề nghị đăng ký doanh nghiệp theo mẫu quy định.",
            original_qty: 1,
            copy_qty: 0,
            required: true,
            attachments: [
              {
                id: "019fa6f1-b43a-701e-8301-216a97fa1935",
                file_name: "Mau-giay-de-nghi-DKDN.docx",
              },
            ],
          },
        ],
      },
    ],
    requirements_and_conditions:
      "Tên doanh nghiệp không trùng hoặc gây nhầm lẫn; ngành nghề không bị cấm.",
    legal_bases: [
      {
        id: "019fa6f0-0001-7000-8000-000000000001",
        raw_code: "59/2020/QH14",
        doc_number: "59/2020/QH14",
        title: "Luật Doanh nghiệp",
        ordinal: 1,
        doc_uri: "vn/luat/2020/59-2020-qh14",
        linked_doc_title: "Luật Doanh nghiệp 2020",
        effectiveness_status: "amended",
        is_partially_repealed: false,
        drift_alert: true,
        drift_severity: "amended",
        drift_message: "Văn bản căn cứ pháp lý đã được sửa đổi, bổ sung.",
      },
      {
        id: "019fa6f0-0001-7000-8000-000000000002",
        raw_code: "01/2021/NĐ-CP",
        doc_number: "01/2021/NĐ-CP",
        title: "Nghị định về đăng ký doanh nghiệp",
        ordinal: 2,
        doc_uri: "vn/nd/2021/01-2021-nd-cp",
        linked_doc_title: "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp",
        effectiveness_status: "expired",
        is_partially_repealed: false,
        drift_alert: true,
        drift_severity: "expired",
        drift_message:
          "Văn bản căn cứ pháp lý đã hết hiệu lực, được thay thế bởi Nghị định 168/2025/NĐ-CP từ ngày 2025-07-01.",
      },
    ],
    attachments: [
      {
        id: "019fa6f1-b43a-701e-8301-216a97fa1935",
        dvcqg_file_id: "file-2002043-01",
        file_name: "Mau-giay-de-nghi-DKDN.docx",
        component_name: "Giấy đề nghị đăng ký doanh nghiệp theo mẫu quy định.",
        case_name: "Hồ sơ đăng ký thành lập mới",
        storage_uri: null,
        mime_type:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        byte_size: 48120,
        ordinal: 1,
      },
    ],
    as_of_date: MOCK_AS_OF_DATE,
    content_sha256: MOCK_SHA256,
  },
  {
    id: "019d2bfc-e1a1-723a-9dd8-0513fa05b151",
    dvcqg_id: "019d2bfc-e1a1-723a-9dd8-0513fa05b151",
    procedure_code: "1.004602",
    slug: "1-004602-cap-giay-phep-kinh-doanh-lu-hanh-quoc-te",
    name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
    formality_type: "STANDARD",
    state: "PUBLISHED",
    decision_number: "1200/QĐ-BVHTTDL",
    decision_date: "2025-05-12",
    publication_date: "2025-05-15",
    promulgating_agency_code: "G16",
    promulgating_agency_name: "Bộ Văn hóa, Thể thao và Du lịch",
    executing_agencies: "Cục Du lịch Quốc gia Việt Nam",
    is_ministry: true,
    is_province: false,
    is_ward: false,
    is_other_agency: false,
    is_full_process: true,
    is_non_territorial: false,
    is_offline_only: false,
    categories: ["Du lịch"],
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
    source_updated_at: MOCK_SOURCE_UPDATED_AT,
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    has_drift_alert: false,
    executing_agencies_details: [
      { code: "G16.CDL", name: "Cục Du lịch Quốc gia Việt Nam" },
    ],
    categories_details: [{ code: "DL-01", name: "Du lịch" }],
    subject_types: [{ code: "DT2", name: "Doanh nghiệp" }],
    results: [{ name: "Giấy phép kinh doanh dịch vụ lữ hành quốc tế" }],
    execution_methods: [
      {
        submission_method: "ONLINE",
        processing_time: 10,
        processing_time_unit: "WORKING_DAY",
        description: "Nộp trực tuyến qua Cổng Dịch vụ công quốc gia.",
        fees: [
          {
            type: "FEE",
            value: 3000000,
            currency_name: "VNĐ",
            description: "Phí thẩm định cấp Giấy phép kinh doanh lữ hành quốc tế.",
          },
        ],
      },
    ],
    execution_steps: [
      {
        step_order: 1,
        name: "Nộp hồ sơ đề nghị cấp phép",
        description: "Doanh nghiệp nộp hồ sơ đến Cục Du lịch Quốc gia Việt Nam.",
      },
    ],
    execution_cases: [],
    requirements_and_conditions:
      "Ký quỹ kinh doanh dịch vụ lữ hành quốc tế tại ngân hàng theo quy định.",
    legal_bases: [
      {
        id: "019fa6f0-0002-7000-8000-000000000001",
        raw_code: "09/2017/QH14",
        doc_number: "09/2017/QH14",
        title: "Luật Du lịch",
        ordinal: 1,
        doc_uri: "vn/luat/2017/09-2017-qh14",
        linked_doc_title: "Luật Du lịch 2017",
        effectiveness_status: "effective",
        is_partially_repealed: false,
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
    attachments: [],
    as_of_date: MOCK_AS_OF_DATE,
    content_sha256: MOCK_SHA256,
  },
  {
    id: "019d2bfc-e1a1-723a-9dd8-0513fa05b152",
    dvcqg_id: "019d2bfc-e1a1-723a-9dd8-0513fa05b152",
    procedure_code: "1.001193",
    slug: "1-001193-dang-ky-khai-sinh",
    name: "Đăng ký khai sinh",
    formality_type: "STANDARD",
    state: "PUBLISHED",
    decision_number: "1872/QĐ-BTP",
    decision_date: "2024-09-04",
    publication_date: "2024-09-05",
    promulgating_agency_code: "G18",
    promulgating_agency_name: "Bộ Tư pháp",
    executing_agencies: "Ủy ban nhân dân cấp xã",
    is_ministry: false,
    is_province: false,
    is_ward: true,
    is_other_agency: false,
    is_full_process: false,
    is_non_territorial: false,
    is_offline_only: false,
    categories: ["Hộ tịch"],
    source_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
    source_updated_at: MOCK_SOURCE_UPDATED_AT,
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    has_drift_alert: false,
    executing_agencies_details: [
      { code: "G18.XA", name: "Ủy ban nhân dân cấp xã" },
    ],
    categories_details: [{ code: "HT-01", name: "Hộ tịch" }],
    subject_types: [{ code: "DT1", name: "Công dân Việt Nam" }],
    results: [{ name: "Giấy khai sinh" }],
    execution_methods: [
      {
        submission_method: "DIRECT",
        processing_time: 1,
        processing_time_unit: "WORKING_DAY",
        description: "Nộp trực tiếp tại UBND cấp xã hoặc trực tuyến.",
        fees: [
          {
            type: "FEE",
            value: 0,
            currency_name: "VNĐ",
            description: "Miễn lệ phí đăng ký khai sinh đúng hạn.",
          },
        ],
      },
    ],
    execution_steps: [
      {
        step_order: 1,
        name: "Nộp tờ khai đăng ký khai sinh",
        description: "Người đi đăng ký nộp tờ khai và giấy chứng sinh.",
      },
    ],
    execution_cases: [],
    requirements_and_conditions: null,
    legal_bases: [
      {
        id: "019fa6f0-0003-7000-8000-000000000001",
        raw_code: "60/2014/QH13",
        doc_number: "60/2014/QH13",
        title: "Luật Hộ tịch",
        ordinal: 1,
        doc_uri: "vn/luat/2014/60-2014-qh13",
        linked_doc_title: "Luật Hộ tịch 2014",
        effectiveness_status: "effective",
        is_partially_repealed: false,
        drift_alert: false,
        drift_severity: null,
        drift_message: null,
      },
    ],
    attachments: [],
    as_of_date: MOCK_AS_OF_DATE,
    content_sha256: MOCK_SHA256,
  },
];

function toSummary(detail: ProcedureDetail): ProcedureSummary {
  const {
    executing_agencies_details: _ead,
    categories_details: _cd,
    subject_types: _st,
    results: _r,
    execution_methods: _em,
    execution_steps: _es,
    execution_cases: _ec,
    requirements_and_conditions: _rc,
    legal_bases: _lb,
    attachments: _att,
    as_of_date: _aod,
    content_sha256: _sha,
    ...summary
  } = detail;
  return summary;
}

function buildMockSearchResponse(
  query: SearchProceduresParams
): SearchProceduresResponse {
  const qLower = query.q?.toLowerCase();
  const agencyUpper = query.agency_code?.toUpperCase();
  const categoryLower = query.category?.toLowerCase();

  const filtered = MOCK_PROCEDURES_CATALOG.filter((item) => {
    if (query.level === "ministry" && !item.is_ministry) return false;
    if (query.level === "province" && !item.is_province) return false;
    if (query.level === "ward" && !item.is_ward) return false;
    if (
      agencyUpper !== undefined &&
      (item.promulgating_agency_code ?? "").toUpperCase() !== agencyUpper
    ) {
      return false;
    }
    if (
      categoryLower !== undefined &&
      !item.categories.some((c) => c.toLowerCase().includes(categoryLower))
    ) {
      return false;
    }
    if (
      query.full_process !== undefined &&
      item.is_full_process !== query.full_process
    ) {
      return false;
    }
    if (qLower !== undefined) {
      const hay = [
        item.procedure_code,
        item.slug,
        item.name,
        item.promulgating_agency_name ?? "",
        ...item.categories,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(qLower)) {
        return false;
      }
    }
    return true;
  });

  const page = query.page ?? 1;
  const pageSize = query.page_size ?? 20;
  const start = (page - 1) * pageSize;
  const items = filtered.slice(start, start + pageSize).map(toSummary);
  const totalPages =
    filtered.length === 0 ? 0 : Math.ceil(filtered.length / pageSize);

  return {
    items,
    pagination: {
      page,
      page_size: pageSize,
      total_items: filtered.length,
      total_pages: totalPages,
    },
    filters: {
      q: query.q ?? null,
      level: query.level ?? null,
      agency_code: query.agency_code ?? null,
      category: query.category ?? null,
      full_process: query.full_process ?? null,
    },
  };
}

function buildMockDetailResponse(
  codeOrSlug: string,
  asOfDate?: string
): ProcedureDetail {
  const target = codeOrSlug.toLowerCase();
  const existing = MOCK_PROCEDURES_CATALOG.find(
    (item) =>
      item.procedure_code.toLowerCase() === target ||
      item.slug.toLowerCase() === target
  );
  if (existing) {
    return {
      ...existing,
      as_of_date: asOfDate ?? MOCK_AS_OF_DATE,
    };
  }
  const fallback = MOCK_PROCEDURES_CATALOG[0]!;
  return {
    ...fallback,
    procedure_code: codeOrSlug,
    slug: codeOrSlug.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    name: `Thủ tục hành chính ${codeOrSlug} (mock fixture)`,
    source_url: `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(codeOrSlug)}`,
    as_of_date: asOfDate ?? MOCK_AS_OF_DATE,
  };
}

export function formatProceduresSearchSummary(
  output: SearchProceduresResponse
): string {
  const items = Array.isArray(output.items) ? output.items : [];
  const { page, page_size, total_items, total_pages } = output.pagination;
  const lines: string[] = [
    `Vietnam Administrative Procedures (TTHC) — ${total_items} matching item(s) (page ${page}/${Math.max(1, total_pages)}, page_size ${page_size})`,
  ];
  if (items.length === 0) {
    lines.push("", "No matching administrative procedures found.");
    return lines.join("\n");
  }
  lines.push("", "Items:");
  items.forEach((item, idx) => {
    const levels: string[] = [];
    if (item.is_ministry) levels.push("ministry");
    if (item.is_province) levels.push("province");
    if (item.is_ward) levels.push("ward");
    const levelLabel = levels.length > 0 ? levels.join("/") : "other";
    const driftTag = item.has_drift_alert ? " [DRIFT ALERT]" : "";
    lines.push(
      `  ${idx + 1}. ${item.procedure_code} — ${item.name}${driftTag}`
    );
    lines.push(
      `     Agency: ${item.promulgating_agency_name ?? "n/a"} | Level: ${levelLabel} | Full-process: ${item.is_full_process ? "yes" : "no"} | Legal bases: ${item.linked_legal_basis_count}/${item.legal_basis_count}`
    );
  });
  return lines.join("\n");
}

export function formatProcedureDetailSummary(detail: ProcedureDetail): string {
  const lines: string[] = [
    `Procedure: ${detail.procedure_code} — ${detail.name}`,
    `Slug: ${detail.slug}`,
    `Agency: ${detail.promulgating_agency_name ?? "n/a"}${detail.promulgating_agency_code ? ` (${detail.promulgating_agency_code})` : ""}`,
    `As of: ${detail.as_of_date}`,
    `Full-process online: ${detail.is_full_process ? "yes" : "no"} | Drift alert: ${detail.has_drift_alert ? "YES" : "no"}`,
    `Source URL: ${detail.source_url}`,
  ];
  if (Array.isArray(detail.legal_bases) && detail.legal_bases.length > 0) {
    lines.push("", "Legal Bases:");
    for (const basis of detail.legal_bases) {
      const drift = basis.drift_alert
        ? ` [DRIFT: ${basis.drift_severity ?? "alert"}]`
        : "";
      const uri = basis.doc_uri ? ` (${basis.doc_uri})` : "";
      lines.push(`  - ${basis.doc_number}: ${basis.title}${uri}${drift}`);
    }
  }
  if (
    Array.isArray(detail.execution_steps) &&
    detail.execution_steps.length > 0
  ) {
    lines.push("", "Execution Steps:");
    for (const step of detail.execution_steps) {
      const title = step.name ? `${step.name}: ` : "";
      lines.push(`  ${step.step_order}. ${title}${step.description}`);
    }
  }
  return lines.join("\n");
}

export async function runProceduresCommand(
  parsed: ParsedCliArgs,
  io: CliIo
): Promise<number> {
  const { stdout, stderr } = createRedactingIo(parsed, io);

  // Offline --validate-code mode
  if (parsed.flags["validate-code"] !== undefined) {
    if (parsed.positional.length > 0) {
      stderr(
        `Error: --validate-code cannot be combined with subcommand "${parsed.positional[0]}".`
      );
      return 1;
    }
    if (
      !validateAllowedFlags(
        parsed,
        PROCEDURES_VALIDATE_CODE_ALLOWED_FLAGS,
        "procedures --validate-code",
        stderr
      )
    ) {
      return 1;
    }
    const asJson = parseBooleanFlag(parsed, "json", stderr);
    if (asJson === null) {
      return 1;
    }
    const rawCode = parsed.flags["validate-code"]!;
    const valid = isValidProcedureCodeOrSlug(rawCode);
    if (!valid) {
      const reason =
        "Procedure code or slug must be 1..200 ASCII alphanumeric, '.', '_', or '-' characters starting with an ASCII letter or digit, rejecting '..' and slashes.";
      if (asJson) {
        stdout(
          JSON.stringify(
            {
              valid: false,
              input: rawCode,
              normalized: null,
              reason,
            },
            null,
            2
          )
        );
      } else {
        stderr(`Error: invalid procedure code or slug "${rawCode}". ${reason}`);
      }
      return 1;
    }

    const normalized = rawCode.trim();
    if (asJson) {
      stdout(
        JSON.stringify(
          {
            valid: true,
            input: rawCode,
            normalized,
          },
          null,
          2
        )
      );
    } else {
      stdout(normalized);
    }
    return 0;
  }

  const subcommand = parsed.positional[0];
  if (!subcommand) {
    if (Object.keys(parsed.flags).length > 0) {
      stderr(
        "Error: procedures requires a subcommand (search, detail) or --validate-code <code_or_slug>."
      );
      return 1;
    }
    stdout(PROCEDURES_HELP_TEXT);
    return 0;
  }

  if (subcommand === "search") {
    if (
      !validateAllowedFlags(
        parsed,
        PROCEDURES_SEARCH_ALLOWED_FLAGS,
        "procedures search",
        stderr
      )
    ) {
      return 1;
    }
    const asJson = parseBooleanFlag(parsed, "json", stderr);
    const isMock = parseBooleanFlag(parsed, "mock", stderr);
    const fullProcess = parseOptionalBooleanFlag(
      parsed,
      "full-process",
      stderr
    );
    if (asJson === null || isMock === null || fullProcess === null) {
      return 1;
    }
    if (parsed.positional.length > 2) {
      stderr(
        `Error: unexpected argument "${parsed.positional[2]}" for procedures search.`
      );
      return 1;
    }

    const posQuery = parsed.positional[1];
    const flagQuery = parsed.flags["query"] ?? parsed.flags["q"];
    if (parsed.flags["query"] !== undefined && parsed.flags["q"] !== undefined) {
      stderr("Error: specify either --query or --q, not both.");
      return 1;
    }
    if (posQuery !== undefined && flagQuery !== undefined) {
      stderr(
        "Error: specify search query either positionally or via --query/--q, not both."
      );
      return 1;
    }

    let q: string | undefined;
    const rawQuery = posQuery ?? flagQuery;
    if (rawQuery !== undefined) {
      const trimmed = rawQuery.trim();
      if (trimmed.length < 1 || trimmed.length > 200) {
        stderr(
          "Error: query must be between 1 and 200 non-whitespace characters."
        );
        return 1;
      }
      q = trimmed;
    }

    let level: ProcedureLevel | undefined;
    if (parsed.flags["level"] !== undefined) {
      const normalizedLevel = parsed.flags["level"]
        .trim()
        .toLowerCase() as ProcedureLevel;
      if (!VALID_PROCEDURE_LEVELS.has(normalizedLevel)) {
        stderr(
          `Error: --level must be one of ${PROCEDURE_LEVELS.join(", ")}.`
        );
        return 1;
      }
      level = normalizedLevel;
    }

    let agencyCode: string | undefined;
    if (parsed.flags["agency-code"] !== undefined) {
      const trimmed = parsed.flags["agency-code"].trim();
      if (trimmed.length < 1 || trimmed.length > 64) {
        stderr(
          "Error: --agency-code must be between 1 and 64 non-whitespace characters."
        );
        return 1;
      }
      agencyCode = trimmed;
    }

    let category: string | undefined;
    if (parsed.flags["category"] !== undefined) {
      const trimmed = parsed.flags["category"].trim();
      if (trimmed.length < 1 || trimmed.length > 200) {
        stderr(
          "Error: --category must be between 1 and 200 non-whitespace characters."
        );
        return 1;
      }
      category = trimmed;
    }

    let page: number | undefined;
    if (parsed.flags["page"] !== undefined) {
      const parsedPage = parseIntInRange(parsed.flags["page"], 1, 1000);
      if (parsedPage === null) {
        stderr("Error: --page must be an integer between 1 and 1000.");
        return 1;
      }
      page = parsedPage;
    }

    let pageSize: number | undefined;
    if (parsed.flags["page-size"] !== undefined) {
      const parsedSize = parseIntInRange(parsed.flags["page-size"], 1, 50);
      if (parsedSize === null) {
        stderr("Error: --page-size must be an integer between 1 and 50.");
        return 1;
      }
      pageSize = parsedSize;
    }

    const params: SearchProceduresParams = {
      ...(q !== undefined ? { q } : {}),
      ...(level !== undefined ? { level } : {}),
      ...(agencyCode !== undefined ? { agency_code: agencyCode } : {}),
      ...(category !== undefined ? { category } : {}),
      ...(fullProcess !== undefined ? { full_process: fullProcess } : {}),
      ...(page !== undefined ? { page } : {}),
      ...(pageSize !== undefined ? { page_size: pageSize } : {}),
    };

    if (isMock) {
      const mockResult = buildMockSearchResponse(params);
      if (asJson) {
        stdout(JSON.stringify(mockResult, null, 2));
      } else {
        stdout(formatProceduresSearchSummary(mockResult));
      }
      return 0;
    }

    const client = resolveNetworkClient(parsed, io, stderr);
    if (!client) {
      return 1;
    }

    try {
      const result = await client.searchProcedures(params);
      if (asJson) {
        stdout(JSON.stringify(result, null, 2));
      } else {
        stdout(formatProceduresSearchSummary(result));
      }
      return 0;
    } catch (err) {
      stderr(formatApiError("search", err));
      return 1;
    }
  }

  if (subcommand === "detail") {
    if (
      !validateAllowedFlags(
        parsed,
        PROCEDURES_DETAIL_ALLOWED_FLAGS,
        "procedures detail",
        stderr
      )
    ) {
      return 1;
    }
    const asJson = parseBooleanFlag(parsed, "json", stderr);
    const isMock = parseBooleanFlag(parsed, "mock", stderr);
    if (asJson === null || isMock === null) {
      return 1;
    }
    if (parsed.positional.length < 2) {
      stderr("Error: procedures detail requires a <code_or_slug> argument.");
      return 1;
    }
    if (parsed.positional.length > 2) {
      stderr(
        `Error: unexpected argument "${parsed.positional[2]}" for procedures detail.`
      );
      return 1;
    }

    const rawCode = parsed.positional[1]!;
    if (!isValidProcedureCodeOrSlug(rawCode)) {
      stderr(
        `Error: invalid procedure code or slug "${rawCode}". Must be 1..200 ASCII alphanumeric/dot/underscore/hyphen characters starting with an ASCII letter or digit (no '..' or slashes).`
      );
      return 1;
    }
    const codeOrSlug = rawCode.trim();

    let asOfDate: string | undefined;
    if (parsed.flags["as-of"] !== undefined) {
      const parsedDate = parseIsoDate(parsed.flags["as-of"]);
      if (parsedDate === null) {
        stderr("Error: --as-of must be a valid YYYY-MM-DD date.");
        return 1;
      }
      asOfDate = parsedDate;
    }

    if (isMock) {
      const mockDetail = buildMockDetailResponse(codeOrSlug, asOfDate);
      if (asJson) {
        stdout(JSON.stringify(mockDetail, null, 2));
      } else {
        stdout(formatProcedureDetailSummary(mockDetail));
      }
      return 0;
    }

    const client = resolveNetworkClient(parsed, io, stderr);
    if (!client) {
      return 1;
    }

    try {
      const detail = await client.getProcedure(
        codeOrSlug,
        asOfDate !== undefined ? { as_of_date: asOfDate } : undefined
      );
      if (asJson) {
        stdout(JSON.stringify(detail, null, 2));
      } else {
        stdout(formatProcedureDetailSummary(detail));
      }
      return 0;
    } catch (err) {
      stderr(formatApiError("detail", err));
      return 1;
    }
  }

  stderr(
    `Error: unknown procedures subcommand "${subcommand}". Expected search, detail, or --validate-code.`
  );
  return 1;
}
