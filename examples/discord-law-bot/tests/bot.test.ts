import assert from "node:assert/strict";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import type {
  BrowseCatalogInput,
  BrowseCatalogOutput,
  CheckEffectivenessResponse,
  DosLawApiError as DosLawApiErrorType,
  EvidencePack,
  HsCodeDetail,
  HsCodeSearchResponse,
  HsTariffCalculateResponse,
  ProcedureDetail,
  ProcedureSearchResponse,
  TemplateDetail,
  TemplatesListResponse,
  VerifyCitationResponse,
  WebhookEvent,
} from "@dos.ai/law";
import {
  CATALOG_QUERY_MAX_LENGTH,
  executeLawCommand,
  HS_TARIFF_REGIMES,
  isValidCuratedTemplateId,
  isValidIsoDate,
  isValidProcedureCodeOrSlug,
  isValidTemplateId,
  normalizeHsCodeInput,
  parseCatalogArgs,
  parseCitationInput,
  parseHsCommandArgs,
  parseLawCommand,
  parseProcedureCommandArgs,
  redactSecrets,
} from "../src/commands.ts";
import {
  createDiscordWebhookSender,
  DISCORD_LUAT_COMMAND_DEFINITION,
  extractDiscordCommandInput,
  validateDiscordWebhookUrl,
  verifyDiscordSignature,
  type DiscordInteractionPayload,
  type DiscordWebhookSender,
} from "../src/discord.ts";
import {
  buildLuatAppUrl,
  DISCORD_EPHEMERAL_FLAG,
  escapeDiscordMarkdown,
  formatDiscordLegalWatchPayload,
  HS_TARIFF_DISCLAIMER_TEXT,
  LUAT_HS_CODE_URL,
  PROCEDURE_DISCLAIMER_TEXT,
  renderDiscordCommandResponse,
  resolveDocxDownloadUrl,
  sanitizeDvcqgSourceUrl,
  sanitizeHsSourceUrl,
  sanitizeHttpUrl,
  sanitizeOfficialGovDownloadUrl,
  type DiscordInteractionResponse,
  type DiscordWebhookPayload,
} from "../src/format.ts";
import {
  createDiscordBotServerHandler,
  loadBotConfig,
} from "../src/index.ts";
import {
  createDosLawClient,
  DEFAULT_LAW_BASE_URL,
  loadDosLawSdk,
  type LawApiClient,
} from "../src/sdk.ts";

const sdk = await loadDosLawSdk();
const DosLawApiError: typeof DosLawApiErrorType = sdk.DosLawApiError;
const { signWebhookPayload, verifyWebhookSignature } = sdk;

const FAKE_DOS_API_KEY = "dos_sk_fake_test_key";
const FAKE_LEGAL_WATCH_SECRET = "whsec_discord_test_secret_123456";
const FAKE_DISCORD_WEBHOOK_URL =
  "https://discord.com/api/webhooks/123456789012345678/fake_discord_webhook_token_12345";

function createEd25519TestKeyPair(): {
  publicKeyHex: string;
  privateKey: KeyObject;
} {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" }) as { x?: string };
  assert.ok(jwk.x);
  const publicKeyHex = Buffer.from(jwk.x, "base64url").toString("hex");
  assert.equal(publicKeyHex.length, 64);
  return { publicKeyHex, privateKey };
}

function signDiscordBody(
  privateKey: KeyObject,
  timestampSec: number | string,
  rawBody: string | Uint8Array
): string {
  const bodyBuf =
    typeof rawBody === "string"
      ? Buffer.from(rawBody, "utf8")
      : Buffer.from(rawBody);
  const msg = Buffer.concat([Buffer.from(String(timestampSec), "utf8"), bodyBuf]);
  return sign(null, msg, privateKey).toString("hex");
}

function makeEvidencePack(overrides?: Partial<EvidencePack>): EvidencePack {
  return {
    query_as_of_date: "2025-12-31",
    answer_mode: "knowledge",
    confidence: "high",
    evidence: [
      {
        node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
        version_id: "01950000-0000-7000-8000-000000000001",
        doc_number: "123/2020/NĐ-CP",
        title: "Nghị định quy định về hóa đơn, chứng từ",
        quality_tier: "gold",
        effectiveness_at_date: "effective",
        valid_range: ["2022-07-01", "2026-07-01"],
        excerpt: "Ký hiệu mẫu số hóa đơn <bảng mẫu> & *phụ lục* theo Điều 10.",
        official_url:
          "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
        breadcrumb: "Chương II > Điều 10 > Khoản 2",
        related_modifications: [],
      },
    ],
    wiki_context: [],
    warnings: [],
    ...overrides,
  };
}

function makeEffectivenessResponse(
  overrides?: Partial<CheckEffectivenessResponse>
): CheckEffectivenessResponse {
  return {
    uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
    as_of_date: "2026-01-15",
    effectiveness_status: "effective",
    valid_range: ["2022-07-01", "2026-07-01"],
    modifying_edges: [
      {
        edge_id: "edge-1",
        relation_type: "replaces",
        source_node_uri: "vn/nd/2026/254-nd-cp",
        effective_from: "2026-07-01",
      },
    ],
    warnings: [],
    ...overrides,
  };
}

function makeVerifyCitationResponse(
  overrides?: Partial<VerifyCitationResponse>
): VerifyCitationResponse {
  return {
    verdict: "supported",
    citation_exists: true,
    effective_on_date: true,
    evidence_pack: makeEvidencePack(),
    ...overrides,
  };
}

function makeTemplateDetail(
  overrides?: Partial<TemplateDetail>
): TemplateDetail {
  return {
    id: "curated:hop-dong-lao-dong",
    title: "Hợp đồng lao động xác định thời hạn",
    form_code: "HDLD-01",
    source_type: "curated_contract",
    domain: "labor",
    issuing_body: "DOS Legal Curated",
    legal_basis_doc_uri: "vn/luat/2019/45-2019-qh14",
    legal_basis_doc_number: "45/2019/QH14",
    effectiveness_status: "valid",
    download_url: "https://dichvucong.gov.vn/files/mau-hdld.docx",
    file_type: "docx",
    reader_node_uri: "vn/luat/2019/45-2019-qh14/art-20",
    procedure_code: null,
    language: "vi",
    category: "lao-dong-nhan-su",
    summary: "Mẫu hợp đồng lao động chuẩn Bộ luật Lao động 2019.",
    placeholders: [
      "{{TEN_CONG_TY}}",
      "{{NGUOI_LAO_DONG}}",
      "{{MUC_LUONG_CO_BAN}}",
    ],
    curated_legal_bases: [
      {
        doc_uri: "vn/luat/2019/45-2019-qh14",
        doc_number: "45/2019/QH14",
        title: "Bộ luật Lao động 2019",
        articles: "Điều 13, Điều 20, Điều 21",
      },
    ],
    compliance_notes: [
      "Mức lương không được thấp hơn lương tối thiểu vùng.",
      "Đóng BHXH bắt buộc từ tháng đầu tiên với HĐLĐ từ đủ 1 tháng.",
    ],
    docx_download_path: "/v1/law/templates/curated:hop-dong-lao-dong/docx",
    updated_at: "2026-12-15T00:00:00Z",
    as_of_date: "2026-12-20",
    file_name: "hop-dong-lao-dong.docx",
    component_name: null,
    preview_text: "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM...",
    legal_bases: [],
    source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=139252",
    ...overrides,
  };
}

function makeTemplatesListResponse(
  overrides?: Partial<TemplatesListResponse>
): TemplatesListResponse {
  return {
    items: [makeTemplateDetail()],
    pagination: {
      page: 1,
      limit: 5,
      total_items: 1,
      total_pages: 1,
    },
    as_of_date: "2026-12-20",
    filters: {
      q: "lao động",
      domain: null,
      source_type: "all",
      status: "all",
    },
    available_domains: ["labor", "enterprise"],
    ...overrides,
  };
}

function makeBrowseCatalogOutput(
  overrides?: Partial<BrowseCatalogOutput>
): BrowseCatalogOutput {
  return {
    items: [
      {
        doc_uri: "vn/nd/2020/123-nd-cp",
        doc_number: "123/2020/NĐ-CP",
        title: "Nghị định quy định về hóa đơn, chứng từ",
        doc_type: "nd",
        doc_type_label: "Nghị định",
        issuer: "Chính phủ",
        issued_date: "2020-10-19",
        effective_date: "2022-07-01",
        domains: ["thue", "ke-toan"],
        effectiveness_status: "effective",
        official_url:
          "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
        quality_tier: "gold",
      },
      {
        doc_uri: "vn/vbhn/2024/05-vbhn-btc",
        doc_number: "05/VBHN-BTC",
        title: "Văn bản hợp nhất hướng dẫn về hóa đơn điện tử",
        doc_type: "vbhn",
        doc_type_label: "Văn bản hợp nhất",
        issuer: "Bộ Tài chính",
        issued_date: "2024-03-15",
        effective_date: "2024-03-15",
        domains: ["thue"],
        effectiveness_status: "effective",
        official_url: "javascript:alert(1)",
        quality_tier: "silver",
      },
    ],
    pagination: {
      page: 1,
      limit: 5,
      total_items: 2,
      total_pages: 1,
    },
    facets: {
      total_documents: 2,
      counts_by_domain: [{ key: "thue", label: "Thuế", count: 2 }],
      counts_by_doc_type: [
        { key: "nd", label: "Nghị định", count: 1 },
        { key: "vbhn", label: "Văn bản hợp nhất", count: 1 },
      ],
    },
    as_of_date: "2026-12-20",
    ...overrides,
  };
}

function makeHsSearchResponse(
  overrides?: Partial<HsCodeSearchResponse>
): HsCodeSearchResponse {
  return {
    items: [
      {
        code: "84713020",
        code_formatted: "8471.30.20",
        parent_code: "847130",
        level: 8,
        chapter: "84",
        description_vi: "Máy tính xách tay kể cả notebook và subnotebook",
        description_en: "Laptops including notebooks and subnotebooks",
        unit_vi: "Chiếc",
        unit_en: "Unit",
        source_doc_uri: "vn/nd/2023/26-nd-cp",
        source_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=208000",
        valid_range: ["2023-07-15", null],
        mfn_rate_pct: 0,
        mfn_rate_text: "0%",
        best_fta_regime: "EVFTA",
        best_fta_rate_pct: 0,
        best_fta_rate_text: "0%",
        best_fta_co_form: "EUR.1",
        updated_at: "2026-03-01T00:00:00Z",
      },
    ],
    total: 1,
    page: 1,
    limit: 5,
    as_of: "2026-03-20",
    ...overrides,
  };
}

function makeHsCodeDetail(overrides?: Partial<HsCodeDetail>): HsCodeDetail {
  return {
    ...makeHsSearchResponse().items[0]!,
    as_of: "2026-03-20",
    breadcrumb: [],
    children: [],
    rates: [
      {
        id: "rate-mfn-1",
        hs_code: "84713020",
        regime: "MFN",
        rate_pct: 0,
        rate_text: "0%",
        in_quota_rate_pct: null,
        out_quota_rate_pct: null,
        co_form: null,
        source_doc_uri: "vn/nd/2023/26-nd-cp",
        source_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=208000",
        notes: null,
        effective_year: 2026,
        valid_range: ["2023-07-15", null],
        updated_at: "2026-03-01T00:00:00Z",
      },
      {
        id: "rate-evfta-1",
        hs_code: "84713020",
        regime: "EVFTA",
        rate_pct: 0,
        rate_text: "0%",
        in_quota_rate_pct: null,
        out_quota_rate_pct: null,
        co_form: "EUR.1",
        source_doc_uri: "vn/nd/2022/116-nd-cp",
        source_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=207116",
        notes: null,
        effective_year: 2026,
        valid_range: ["2022-12-30", null],
        updated_at: "2026-03-01T00:00:00Z",
      },
    ],
    best_preferential_rate: {
      id: "rate-evfta-1",
      hs_code: "84713020",
      regime: "EVFTA",
      rate_pct: 0,
      rate_text: "0%",
      in_quota_rate_pct: null,
      out_quota_rate_pct: null,
      co_form: "EUR.1",
      source_doc_uri: "vn/nd/2022/116-nd-cp",
      source_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=207116",
      notes: null,
      effective_year: 2026,
      valid_range: ["2022-12-30", null],
      updated_at: "2026-03-01T00:00:00Z",
    },
    ...overrides,
  };
}

function makeHsCalculateResponse(
  overrides?: Partial<HsTariffCalculateResponse>
): HsTariffCalculateResponse {
  return {
    hs_code: "84713020",
    code_formatted: "8471.30.20",
    description_vi: "Máy tính xách tay kể cả notebook và subnotebook",
    regime: "EVFTA",
    co_form: "EUR.1",
    as_of: "2026-03-20",
    cif_value: 10_000,
    currency: "VND",
    exchange_rate_vnd: null,
    cif_value_vnd: 10_000,
    import_duty_rate_pct: 0,
    import_duty_rate_text: "0%",
    import_duty_vnd: 0,
    sct_rate_pct: null,
    sct_vnd: 0,
    vat_rate_pct: 10,
    vat_rate_text: "10%",
    vat_vnd: 1_000,
    total_tax_vnd: 1_000,
    landed_cost_vnd: 11_000,
    source_doc_uri: "vn/nd/2022/116-nd-cp",
    notes: "Áp dụng ưu đãi EVFTA với C/O EUR.1.",
    ...overrides,
  };
}

function createMockLawClient(partial?: Partial<LawApiClient>): LawApiClient {
  return {
    searchLaws: partial?.searchLaws ?? (async () => makeEvidencePack()),
    browseCatalog:
      partial?.browseCatalog ?? (async () => makeBrowseCatalogOutput()),
    checkEffectiveness:
      partial?.checkEffectiveness ?? (async () => makeEffectivenessResponse()),
    verifyCitation:
      partial?.verifyCitation ?? (async () => makeVerifyCitationResponse()),
    listTemplates:
      partial?.listTemplates ?? (async () => makeTemplatesListResponse()),
    getTemplate: partial?.getTemplate ?? (async () => makeTemplateDetail()),
    searchHsCodes:
      partial?.searchHsCodes ?? (async () => makeHsSearchResponse()),
    getHsCodeDetail:
      partial?.getHsCodeDetail ?? (async () => makeHsCodeDetail()),
    calculateHsTariff:
      partial?.calculateHsTariff ?? (async () => makeHsCalculateResponse()),
    searchProcedures:
      partial?.searchProcedures ?? (async () => makeProcedureSearchResponse()),
    getProcedure:
      partial?.getProcedure ?? (async () => makeProcedureDetail()),
  };
}

function makeProcedureSearchResponse(
  overrides?: Partial<ProcedureSearchResponse>
): ProcedureSearchResponse {
  return {
    items: [
      {
        id: "proc-001",
        dvcqg_id: "2002043",
        procedure_code: "2.002043.H26",
        slug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
        name: "Đăng ký thành lập công ty cổ phần",
        formality_type: "Thủ tục hành chính thông thường",
        state: "active",
        decision_number: "123/QĐ-BKHĐT",
        decision_date: "2025-01-15",
        publication_date: "2025-01-20",
        promulgating_agency_code: "G05",
        promulgating_agency_name: "Bộ Kế hoạch và Đầu tư",
        executing_agencies: "Sở Kế hoạch và Đầu tư",
        is_ministry: false,
        is_province: true,
        is_ward: false,
        is_other_agency: false,
        is_full_process: true,
        is_non_territorial: false,
        is_offline_only: false,
        categories: ["Thành lập doanh nghiệp"],
        source_url:
          "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
        source_updated_at: "2026-01-10T00:00:00Z",
        legal_basis_count: 2,
        linked_legal_basis_count: 2,
        has_drift_alert: true,
      },
    ],
    pagination: { page: 1, page_size: 5, total_items: 1, total_pages: 1 },
    filters: {
      q: "đăng ký doanh nghiệp",
      level: null,
      agency_code: null,
      category: null,
      full_process: null,
    },
    ...overrides,
  };
}

function makeProcedureDetail(
  overrides?: Partial<ProcedureDetail>
): ProcedureDetail {
  return {
    ...makeProcedureSearchResponse().items[0]!,
    executing_agencies_details: [
      { id: "ag-1", code: "SKHDT", name: "Sở Kế hoạch và Đầu tư" },
    ],
    categories_details: [
      { id: "cat-1", code: "DN", name: "Thành lập doanh nghiệp" },
    ],
    subject_types: [{ id: "st-1", code: "DN", name: "Doanh nghiệp" }],
    results: [
      { id: "res-1", code: "GCN", name: "Giấy chứng nhận đăng ký doanh nghiệp" },
    ],
    execution_methods: [
      {
        submission_method: "Trực tuyến qua Cổng DVCQG",
        processing_time: 3,
        processing_time_unit: "Ngày làm việc",
        description: "Nộp hồ sơ điện tử toàn trình",
        fees: [
          {
            type: "Lệ phí đăng ký doanh nghiệp",
            value: 50000,
            currency_name: "VND",
            description: "Miễn lệ phí khi nộp trực tuyến",
          },
        ],
      },
    ],
    execution_steps: [
      {
        step_order: 1,
        name: "Nộp hồ sơ",
        description: "Người thành lập doanh nghiệp nộp hồ sơ tại Phòng ĐKKD",
      },
    ],
    execution_cases: [
      {
        name: "Đăng ký thành lập mới",
        profile_components: [
          {
            profile_component_id: "pc-1",
            code: "GDN",
            name: "Giấy đề nghị đăng ký doanh nghiệp",
            original_qty: 1,
            copy_qty: 0,
            required: true,
            attachments: [{ id: "att-1", file_name: "mau-giay-de-nghi.docx" }],
          },
        ],
      },
    ],
    requirements_and_conditions: "Theo Luật Doanh nghiệp.",
    legal_bases: [
      {
        id: "lb-1",
        raw_code: "59/2020/QH14",
        doc_number: "59/2020/QH14",
        title: "Luật Doanh nghiệp 2020",
        ordinal: 1,
        doc_uri: "vn/luat/2020/59-2020-qh14",
        linked_doc_title: "Luật Doanh nghiệp",
        effectiveness_status: "not_yet_effective",
        is_partially_repealed: false,
        drift_alert: true,
        drift_severity: "not_yet_effective",
        drift_message: "Chưa có hiệu lực tại mốc ngày kiểm tra",
      },
    ],
    attachments: [],
    as_of_date: "2026-06-01",
    content_sha256: "d".repeat(64),
    ...overrides,
  };
}

test("Discord Ed25519 signature verification (crypto.verify) & ±5-min replay defense fail closed", () => {
  const { publicKeyHex, privateKey } = createEd25519TestKeyPair();
  const otherKeys = createEd25519TestKeyPair();
  const nowSec = 1_765_800_000;
  const rawBody = JSON.stringify({ type: 1 });
  const sigHex = signDiscordBody(privateKey, nowSec, rawBody);

  assert.equal(sigHex.length, 128);
  assert.equal(
    verifyDiscordSignature({
      publicKeyHex,
      rawBody,
      headers: {
        "x-signature-ed25519": sigHex,
        "x-signature-timestamp": String(nowSec),
      },
      nowSeconds: nowSec + 120,
    }).valid,
    true
  );

  // Tampered body rejected
  assert.equal(
    verifyDiscordSignature({
      publicKeyHex,
      rawBody: JSON.stringify({ type: 2 }),
      headers: {
        "x-signature-ed25519": sigHex,
        "x-signature-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );

  // Wrong public key rejected
  assert.equal(
    verifyDiscordSignature({
      publicKeyHex: otherKeys.publicKeyHex,
      rawBody,
      headers: {
        "x-signature-ed25519": sigHex,
        "x-signature-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );

  // Replay older than 5 minutes (301s) rejected
  const expired = verifyDiscordSignature({
    publicKeyHex,
    rawBody,
    headers: {
      "x-signature-ed25519": sigHex,
      "x-signature-timestamp": String(nowSec),
    },
    nowSeconds: nowSec + 301,
  });
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, "timestamp_outside_tolerance");

  // Future timestamp > 5 minutes rejected
  const futureExpired = verifyDiscordSignature({
    publicKeyHex,
    rawBody,
    headers: {
      "x-signature-ed25519": sigHex,
      "x-signature-timestamp": String(nowSec),
    },
    nowSeconds: nowSec - 301,
  });
  assert.equal(futureExpired.valid, false);
  assert.equal(futureExpired.reason, "timestamp_outside_tolerance");

  // Missing / malformed / duplicate headers & invalid key fail closed
  assert.equal(
    verifyDiscordSignature({
      publicKeyHex: "not-hex",
      rawBody,
      headers: {
        "x-signature-ed25519": sigHex,
        "x-signature-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );
  assert.equal(
    verifyDiscordSignature({
      publicKeyHex,
      rawBody,
      headers: {
        "x-signature-ed25519": [sigHex, sigHex],
        "x-signature-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );
  assert.equal(
    verifyDiscordSignature({
      publicKeyHex,
      rawBody,
      headers: {
        "x-signature-ed25519": "abcd",
        "x-signature-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );
});

test("Discord slash option parser, date validation, SSRF webhook validation, and secret redaction work cleanly", () => {
  assert.equal(DISCORD_LUAT_COMMAND_DEFINITION.name, "luat");
  assert.deepEqual(
    DISCORD_LUAT_COMMAND_DEFINITION.options.map((o) => o.name),
    [
      "tra",
      "danhmuc",
      "hieuluc",
      "xacminh",
      "bieumau",
      "hopdong",
      "hs",
      "thutuc",
      "help",
    ]
  );

  const traInteraction: DiscordInteractionPayload = {
    type: 2,
    data: {
      name: "luat",
      options: [
        {
          name: "tra",
          type: 1,
          options: [{ name: "query", type: 3, value: "thuế GTGT" }],
        },
      ],
    },
  };
  assert.deepEqual(extractDiscordCommandInput(traInteraction), {
    parsed: { command: "tra", args: "thuế GTGT", recognized: true },
  });

  const hieulucInteraction: DiscordInteractionPayload = {
    type: 2,
    data: {
      name: "luat",
      options: [
        {
          name: "hieuluc",
          type: 1,
          options: [
            { name: "target", type: 3, value: "vn/nd/2020/123-nd-cp" },
            { name: "as_of_date", type: 3, value: "2026-07-01" },
          ],
        },
      ],
    },
  };
  assert.deepEqual(extractDiscordCommandInput(hieulucInteraction), {
    parsed: {
      command: "hieuluc",
      args: "vn/nd/2020/123-nd-cp",
      recognized: true,
    },
    explicitAsOfDate: "2026-07-01",
  });

  const xacminhInteraction: DiscordInteractionPayload = {
    type: 2,
    data: {
      name: "luat",
      options: [
        {
          name: "xacminh",
          type: 1,
          options: [
            { name: "citation", type: 3, value: "Điều 10 123/2020/NĐ-CP" },
            { name: "claim", type: 3, value: "Phải có chữ ký số" },
          ],
        },
      ],
    },
  };
  assert.deepEqual(extractDiscordCommandInput(xacminhInteraction), {
    parsed: {
      command: "xacminh",
      args: "Điều 10 123/2020/NĐ-CP | Phải có chữ ký số",
      recognized: true,
    },
  });

  assert.equal(isValidIsoDate("2026-07-01"), true);
  assert.equal(isValidIsoDate("2026-02-30"), false);
  assert.deepEqual(parseLawCommand("/luat tra hóa đơn"), {
    command: "tra",
    args: "hóa đơn",
    recognized: true,
  });
  assert.deepEqual(
    parseCitationInput("Điều 2 Quyết định 123/QĐ-TTg", "2026-01-15"),
    {
      claim_text: "Điều 2 Quyết định 123/QĐ-TTg",
      cited_doc_number: "123/QĐ-TTg",
      cited_article: "Điều 2",
      as_of_date: "2026-01-15",
    }
  );
  assert.doesNotThrow(() => buildLuatAppUrl(`${"a".repeat(199)}🚨`));

  // SSRF validation on Discord webhook URLs
  assert.equal(
    validateDiscordWebhookUrl(FAKE_DISCORD_WEBHOOK_URL),
    FAKE_DISCORD_WEBHOOK_URL
  );
  assert.equal(
    validateDiscordWebhookUrl(
      "https://ptb.discord.com/api/v10/webhooks/123456789/tok_abc?wait=true&thread_id=42"
    ),
    "https://ptb.discord.com/api/v10/webhooks/123456789/tok_abc?wait=true&thread_id=42"
  );
  assert.equal(
    validateDiscordWebhookUrl("http://discord.com/api/webhooks/123/abc"),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl("https://169.254.169.254/latest/meta-data"),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl("https://127.0.0.1/api/webhooks/123/abc"),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl("https://evil.example/api/webhooks/123/abc"),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl(
      "https://user:pass@discord.com/api/webhooks/123/abc"
    ),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl("https://discord.com:8443/api/webhooks/123/abc"),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl("https://discord.com/api/v10/users/@me"),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl(
      "https://discord.com/api/webhooks/123/abc?redirect=https://evil.com"
    ),
    null
  );

  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);
  assert.equal(escapeDiscordMarkdown("*a* [b](c)"), "\\*a\\* \\[b\\]\\(c\\)");

  const redacted = redactSecrets(
    `API ${FAKE_DOS_API_KEY} webhook=${FAKE_DISCORD_WEBHOOK_URL} secret=${FAKE_LEGAL_WATCH_SECRET}`,
    [FAKE_DOS_API_KEY, FAKE_DISCORD_WEBHOOK_URL, FAKE_LEGAL_WATCH_SECRET]
  );
  assert.ok(!redacted.includes(FAKE_DOS_API_KEY));
  assert.ok(!redacted.includes("fake_discord_webhook_token_12345"));
  assert.ok(!redacted.includes(FAKE_LEGAL_WATCH_SECRET));
});

test("Discord Embed formatters handle all 5 Legal Watch events and embed character limits", () => {
  const events: WebhookEvent[] = [
    {
      event_type: "legal.document.published",
      delivery_id: "01950000-0000-7000-8000-000000000101",
      occurred_at: "2026-12-10T02:00:00Z",
      doc_uri: "vn/nd/2026/254-nd-cp",
      doc_number: "254/2026/NĐ-CP",
      domains: ["tax", "e-invoices"],
      effective_from: "2026-07-01",
      preliminary: true,
      summary: "Nghị định mới quy định về hóa đơn điện tử [mẫu mới].",
    },
    {
      event_type: "legal.document.amended",
      delivery_id: "01950000-0000-7000-8000-000000000102",
      occurred_at: "2026-12-10T02:05:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      doc_number: "123/2020/NĐ-CP",
      domains: ["tax"],
      effective_from: "2026-06-01",
      preliminary: false,
      summary: "Sửa đổi Điều 10 Khoản 2.",
    },
    {
      event_type: "legal.document.repealed",
      delivery_id: "01950000-0000-7000-8000-000000000103",
      occurred_at: "2026-12-10T02:10:00Z",
      doc_uri: "vn/tt/2021/78-2021-tt-btc",
      doc_number: "78/2021/TT-BTC",
      domains: ["tax"],
      effective_from: "2026-07-01",
      preliminary: false,
    },
    {
      event_type: "legal.wiki.stale",
      delivery_id: "01950000-0000-7000-8000-000000000104",
      occurred_at: "2026-12-10T02:15:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      domains: ["tax"],
      preliminary: true,
      summary: "Wiki page stale.",
    },
    {
      event_type: "legal.obligation.impacted",
      delivery_id: "01950000-0000-7000-8000-000000000105",
      occurred_at: "2026-12-10T02:20:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      doc_number: "123/2020/NĐ-CP",
      domains: ["tax", "e-invoices"],
      effective_from: "2026-07-01",
      affected_entity_profiles: ["sme", "hkd"],
      gold_verified: true,
    },
  ];

  for (const ev of events) {
    const payload = formatDiscordLegalWatchPayload(ev, ev.delivery_id);
    assert.equal(payload.embeds.length, 1);
    const serialized = JSON.stringify(payload);
    assert.ok(serialized.includes(ev.delivery_id));
    assert.ok(serialized.includes("https://luat.app"));
  }

  const publishedPayload = formatDiscordLegalWatchPayload(
    events[0]!,
    events[0]!.delivery_id
  );
  const summaryField = publishedPayload.embeds[0]?.fields?.find(
    (f) => f.name === "Tóm tắt"
  );
  assert.ok(summaryField?.value.includes("\\[mẫu mới\\]"));

  const impacted = formatDiscordLegalWatchPayload(
    events[4]!,
    events[4]!.delivery_id
  );
  assert.ok(JSON.stringify(impacted).includes("sme, hkd"));
  assert.ok(JSON.stringify(impacted).includes("Đã kiểm chứng Gold"));

  // Enforce Discord <= 6000 char combined embed budget even on oversized inputs
  const hugeOutcome = renderDiscordCommandResponse({
    kind: "search",
    query: "a".repeat(300),
    pack: makeEvidencePack({
      evidence: Array.from({ length: 5 }, (_, idx) => ({
        node_uri: `vn/nd/2020/123-nd-cp/art-${idx + 1}`,
        version_id: `01950000-0000-7000-8000-00000000000${idx + 1}`,
        doc_number: `12${idx}/2020/NĐ-CP`,
        title: "T".repeat(200),
        quality_tier: "gold",
        effectiveness_at_date: "effective",
        valid_range: ["2022-07-01", null],
        excerpt: "E".repeat(1200),
        official_url: "https://vanban.chinhphu.vn/doc",
        breadcrumb: "B".repeat(200),
        related_modifications: [],
      })),
      warnings: ["W".repeat(500), "W".repeat(500), "W".repeat(500)],
    }),
  });
  const totalEmbedChars = (hugeOutcome.data?.embeds ?? []).reduce(
    (sum, embed) =>
      sum +
      (embed.title?.length ?? 0) +
      (embed.description?.length ?? 0) +
      (embed.footer?.text.length ?? 0) +
      (embed.fields ?? []).reduce((s, f) => s + f.name.length + f.value.length, 0),
    0
  );
  assert.ok(totalEmbedChars <= 6000, `Expected <= 6000, got ${totalEmbedChars}`);
});

test("unified HTTP server handles Discord PING, /luat slash commands, Legal Watch embeds, idempotency, replay, 401, and 413", async () => {
  const { publicKeyHex, privateKey } = createEd25519TestKeyPair();
  let nowSec = 1_765_800_000;
  let failDiscordWebhookOnce = true;
  const sentEmbeds: DiscordWebhookPayload[] = [];

  const discordSender: DiscordWebhookSender = {
    async sendEmbeds(payload) {
      if (failDiscordWebhookOnce) {
        failDiscordWebhookOnce = false;
        throw new Error("Transient Discord 503");
      }
      sentEmbeds.push(payload);
    },
  };

  const handler = createDiscordBotServerHandler({
    dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
    verifyWebhookSignature,
    discordPublicKey: publicKeyHex,
    lawClient: createMockLawClient(),
    discordSender,
    nowSeconds: () => nowSec,
    getTodayIsoDate: () => "2026-01-15",
  });

  const server = createServer(handler);
  await new Promise<void>((resolveListen) =>
    server.listen(0, "127.0.0.1", resolveListen)
  );

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    // Health check & method checks
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    assert.equal((await fetch(`${base}/unknown`, { method: "POST" })).status, 404);
    assert.equal(
      (await fetch(`${base}/discord/interactions`, { method: "GET" })).status,
      405
    );

    // 1. PING (type: 1) rejects invalid signature with 401 and accepts valid Ed25519 with 200 { type: 1 }
    const pingBody = JSON.stringify({ type: 1 });
    const badPing = await fetch(`${base}/discord/interactions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-timestamp": String(nowSec),
        "x-signature-ed25519": "0".repeat(128),
      },
      body: pingBody,
    });
    assert.equal(badPing.status, 401);

    const pingSig = signDiscordBody(privateKey, nowSec, pingBody);
    const okPing = await fetch(`${base}/discord/interactions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-timestamp": String(nowSec),
        "x-signature-ed25519": pingSig,
      },
      body: pingBody,
    });
    assert.equal(okPing.status, 200);
    assert.deepEqual(await okPing.json(), { type: 1 });

    // 2. /luat slash subcommands (help, tra, hieuluc, xacminh, unknown, invalid date)
    const slashCases: Array<{
      interaction: DiscordInteractionPayload;
      expectedSnippet: string;
      expectEphemeral?: boolean;
    }> = [
      {
        interaction: {
          type: 2,
          data: { name: "luat", options: [{ name: "help", type: 1 }] },
        },
        expectedSnippet: "/luat tra",
        expectEphemeral: true,
      },
      {
        interaction: {
          type: 2,
          data: {
            name: "luat",
            options: [
              {
                name: "tra",
                type: 1,
                options: [{ name: "query", type: 3, value: "hóa đơn điện tử" }],
              },
            ],
          },
        },
        expectedSnippet: "123/2020/NĐ-CP",
      },
      {
        interaction: {
          type: 2,
          data: {
            name: "luat",
            options: [
              {
                name: "hieuluc",
                type: 1,
                options: [
                  {
                    name: "target",
                    type: 3,
                    value: "vn/nd/2020/123-nd-cp/art-10/cl-2",
                  },
                  { name: "as_of_date", type: 3, value: "2026-07-01" },
                ],
              },
            ],
          },
        },
        expectedSnippet: "Còn hiệu lực",
      },
      {
        interaction: {
          type: 2,
          data: {
            name: "luat",
            options: [
              {
                name: "hieuluc",
                type: 1,
                options: [
                  { name: "target", type: 3, value: "123/2020/NĐ-CP" },
                ],
              },
            ],
          },
        },
        expectedSnippet: "Còn hiệu lực",
      },
      {
        interaction: {
          type: 2,
          data: {
            name: "luat",
            options: [
              {
                name: "hieuluc",
                type: 1,
                options: [
                  { name: "target", type: 3, value: "123/2020/NĐ-CP" },
                  { name: "as_of_date", type: 3, value: "2026-02-30" },
                ],
              },
            ],
          },
        },
        expectedSnippet: "Ngày tra cứu không hợp lệ",
        expectEphemeral: true,
      },
      {
        interaction: {
          type: 2,
          data: {
            name: "luat",
            options: [
              {
                name: "xacminh",
                type: 1,
                options: [
                  { name: "citation", type: 3, value: "Điều 10 123/2020/NĐ-CP" },
                  { name: "claim", type: 3, value: "Phải có chữ ký số" },
                ],
              },
            ],
          },
        },
        expectedSnippet: "ĐÃ XÁC MINH",
      },
      {
        interaction: {
          type: 2,
          data: {
            name: "luat",
            options: [{ name: "unknown_sub", type: 1 }],
          },
        },
        expectedSnippet: "chưa được hỗ trợ",
        expectEphemeral: true,
      },
    ];

    for (const tc of slashCases) {
      const body = JSON.stringify(tc.interaction);
      const sig = signDiscordBody(privateKey, nowSec, body);
      const res = await fetch(`${base}/discord/interactions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-signature-timestamp": String(nowSec),
          "x-signature-ed25519": sig,
        },
        body,
      });
      assert.equal(res.status, 200);
      const json = (await res.json()) as DiscordInteractionResponse;
      assert.equal(json.type, 4);
      assert.ok(json.data?.embeds && json.data.embeds.length > 0);
      assert.ok(JSON.stringify(json).includes(tc.expectedSnippet));
      if (tc.expectEphemeral) {
        assert.equal(json.data?.flags, DISCORD_EPHEMERAL_FLAG);
      } else {
        assert.equal(json.data?.flags, undefined);
      }
    }

    // 3. Strict 1 MiB body cap (413)
    const oversized = JSON.stringify({ padding: "x".repeat(1024 * 1024 + 64) });
    assert.equal(
      (
        await fetch(`${base}/discord/interactions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: oversized,
        })
      ).status,
      413
    );
    assert.equal(
      (
        await fetch(`${base}/webhooks/dos-law`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: oversized,
        })
      ).status,
      413
    );

    // 4. Legal Watch HMAC-SHA256 webhook: failure retry, idempotency, replay window
    const watchEvent: WebhookEvent = {
      event_type: "legal.document.amended",
      delivery_id: "01950000-0000-7000-8000-000000000701",
      occurred_at: "2026-12-16T01:00:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      doc_number: "123/2020/NĐ-CP",
      domains: ["tax", "e-invoices"],
      effective_from: "2026-06-01",
      preliminary: false,
      summary: "Sửa đổi Điều 10 về hóa đơn điện tử.",
    };
    const watchBody = JSON.stringify(watchEvent);
    const signedWatch = signWebhookPayload({
      secret: FAKE_LEGAL_WATCH_SECRET,
      rawBody: watchBody,
      timestampSec: nowSec,
      deliveryId: watchEvent.delivery_id,
    });

    // Attempt 1: Discord webhook fails -> 500, NOT marked seen
    const w1 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(w1.status, 500);
    assert.equal(sentEmbeds.length, 0);

    // Attempt 2: Retry succeeds -> 200 processed
    const w2 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(w2.status, 200);
    assert.equal(((await w2.json()) as { status: string }).status, "processed");
    assert.equal(sentEmbeds.length, 1);

    // Attempt 3: Duplicate -> 200 duplicate without resending
    const w3 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(w3.status, 200);
    assert.equal(((await w3.json()) as { status: string }).status, "duplicate");
    assert.equal(sentEmbeds.length, 1);

    // Attempt 4: Replay outside ±5 minutes -> 401 WEBHOOK_REPLAY_EXPIRED
    nowSec += 301;
    const wExpired = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(wExpired.status, 401);
    assert.equal(
      ((await wExpired.json()) as { error: string }).error,
      "WEBHOOK_REPLAY_EXPIRED"
    );
  } finally {
    await new Promise<void>((resolveClose) =>
      server.close(() => resolveClose())
    );
  }
});

test("Discord deferred response mode, outbound webhook sender (redirect:error), API error redaction, and loadBotConfig work offline", async () => {
  const { publicKeyHex, privateKey } = createEd25519TestKeyPair();
  const nowSec = 1_765_800_000;

  // Outbound webhook sender checks wait=true, redirect: "error", JSON confirmation, and secret redaction
  const fetchCalls: Array<{
    url: string;
    method: string | undefined;
    redirect: string | undefined;
    body: string;
  }> = [];
  let webhookMode: "ok" | "bad_json" | "http_err" = "ok";

  const sender = createDiscordWebhookSender({
    webhookUrl: FAKE_DISCORD_WEBHOOK_URL,
    fetchImpl: async (input, init) => {
      fetchCalls.push({
        url: String(input),
        method: init?.method,
        redirect: init?.redirect,
        body: typeof init?.body === "string" ? init.body : "",
      });
      if (webhookMode === "http_err") {
        return new Response(`Error for ${FAKE_DISCORD_WEBHOOK_URL}`, {
          status: 400,
        });
      }
      if (webhookMode === "bad_json") {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({ id: "msg_confirmed_1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  await sender.sendEmbeds({ embeds: [{ title: "Test" }] });
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0]!.url, `${FAKE_DISCORD_WEBHOOK_URL}?wait=true`);
  assert.equal(fetchCalls[0]!.redirect, "error");

  webhookMode = "bad_json";
  await assert.rejects(
    () => sender.sendEmbeds({ embeds: [{ title: "Test" }] }),
    /confirmation missing valid JSON/
  );

  webhookMode = "http_err";
  await assert.rejects(
    () => sender.sendEmbeds({ embeds: [{ title: "Test" }] }),
    (err: Error) => !err.message.includes("fake_discord_webhook_token_12345")
  );

  // Reject invalid webhook URL in constructor
  assert.throws(() =>
    createDiscordWebhookSender({ webhookUrl: "https://evil.example/hook" })
  );

  // Deferred interaction PATCH mode (strips flags on public PATCH, uses ephemeral follow-up + DELETE on error)
  const patchCalls: Array<{
    url: string;
    method: string | undefined;
    redirect: string | undefined;
    body: string;
  }> = [];
  let failSearchWithApiErr = false;
  const deferHandler = createDiscordBotServerHandler({
    dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
    verifyWebhookSignature,
    discordPublicKey: publicKeyHex,
    deferResponse: true,
    nowSeconds: () => nowSec,
    lawClient: createMockLawClient({
      async searchLaws() {
        if (failSearchWithApiErr) {
          throw new DosLawApiError("Rate limited", 429, undefined, "RATE_LIMITED");
        }
        return makeEvidencePack();
      },
    }),
    fetchImpl: async (input, init) => {
      patchCalls.push({
        url: String(input),
        method: init?.method,
        redirect: init?.redirect,
        body: typeof init?.body === "string" ? init.body : "",
      });
      return new Response("{}", { status: 200 });
    },
  });

  const deferServer = createServer(deferHandler);
  await new Promise<void>((r) => deferServer.listen(0, "127.0.0.1", r));
  try {
    const port = (deferServer.address() as AddressInfo).port;
    const body = JSON.stringify({
      type: 2,
      application_id: "123456789012345678",
      token: "interaction_token_test_1234567890",
      data: {
        name: "luat",
        options: [
          {
            name: "tra",
            type: 1,
            options: [{ name: "query", type: 3, value: "hóa đơn" }],
          },
        ],
      },
    });
    const sig = signDiscordBody(privateKey, nowSec, body);
    const res = await fetch(`http://127.0.0.1:${port}/discord/interactions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-timestamp": String(nowSec),
        "x-signature-ed25519": sig,
      },
      body,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { type: 5 });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(patchCalls.length, 1);
    assert.equal(
      patchCalls[0]!.url,
      "https://discord.com/api/v10/webhooks/123456789012345678/interaction_token_test_1234567890/messages/@original"
    );
    assert.equal(patchCalls[0]!.method, "PATCH");
    assert.equal(patchCalls[0]!.redirect, "error");
    assert.ok(patchCalls[0]!.body.includes("123/2020/NĐ-CP"));
    assert.equal((JSON.parse(patchCalls[0]!.body) as { flags?: number }).flags, undefined);

    // Ephemeral API error uses POST ephemeral follow-up + DELETE @original
    failSearchWithApiErr = true;
    const resErr = await fetch(`http://127.0.0.1:${port}/discord/interactions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-timestamp": String(nowSec),
        "x-signature-ed25519": sig,
      },
      body,
    });
    assert.equal(resErr.status, 200);
    assert.deepEqual(await resErr.json(), { type: 5 });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(patchCalls.length, 3);
    assert.equal(patchCalls[1]!.method, "POST");
    assert.equal(
      patchCalls[1]!.url,
      "https://discord.com/api/v10/webhooks/123456789012345678/interaction_token_test_1234567890"
    );
    assert.equal(
      (JSON.parse(patchCalls[1]!.body) as { flags?: number }).flags,
      DISCORD_EPHEMERAL_FLAG
    );
    assert.equal(patchCalls[2]!.method, "DELETE");
    assert.equal(
      patchCalls[2]!.url,
      "https://discord.com/api/v10/webhooks/123456789012345678/interaction_token_test_1234567890/messages/@original"
    );
  } finally {
    await new Promise<void>((r) => deferServer.close(() => r()));
  }

  // Redact BEFORE Markdown escaping (underscores in dos_sk_fake_test_key must not bypass redaction)
  const verifWithSecret = renderDiscordCommandResponse(
    {
      kind: "verification",
      rawInput: `Điều 10 123/2020/NĐ-CP | key=${FAKE_DOS_API_KEY}`,
      result: makeVerifyCitationResponse(),
    },
    [FAKE_DOS_API_KEY]
  );
  const verifSerialized = JSON.stringify(verifWithSecret);
  assert.ok(!verifSerialized.includes("fake_test_key"));
  assert.ok(!verifSerialized.includes("fake\\_test\\_key"));

  // Article-level hieuluc checks /art-10 (not /art-10/cl-2) and rejects malformed date suffixes
  let checkedUri = "";
  await executeLawCommand(parseLawCommand("/luat hieuluc Điều 10 123/2020/NĐ-CP"), {
    lawClient: createMockLawClient({
      async checkEffectiveness(p) {
        checkedUri = p.doc_uri_or_node_uri;
        return makeEffectivenessResponse({ uri: checkedUri });
      },
    }),
  });
  assert.equal(checkedUri, "vn/nd/2020/123-nd-cp/art-10");

  const malformedDateOutcome = await executeLawCommand(
    parseLawCommand("/luat hieuluc 123/2020/NĐ-CP 2021-2-01"),
    { lawClient: createMockLawClient() }
  );
  assert.equal(malformedDateOutcome.kind, "invalid_date");

  // API error handling & redaction
  const errLogs: string[] = [];
  const errOutcome = await executeLawCommand(parseLawCommand("tra thuế"), {
    lawClient: createMockLawClient({
      async searchLaws() {
        throw new DosLawApiError(
          `Failed ${FAKE_DOS_API_KEY}`,
          403,
          undefined,
          "AI_DISABLED"
        );
      },
    }),
    secrets: [FAKE_DOS_API_KEY],
    onError: (m) => errLogs.push(m),
  });
  const errReply = renderDiscordCommandResponse(errOutcome, [FAKE_DOS_API_KEY]);
  assert.equal(errReply.data?.flags, DISCORD_EPHEMERAL_FLAG);
  assert.ok(!JSON.stringify(errReply).includes(FAKE_DOS_API_KEY));
  assert.ok(!errLogs[0]!.includes(FAKE_DOS_API_KEY));

  // loadBotConfig validation & placeholder secret rejection
  const cfg = loadBotConfig({
    DOS_API_KEY: FAKE_DOS_API_KEY,
    DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
    DISCORD_PUBLIC_KEY: publicKeyHex,
    DISCORD_WEBHOOK_URL: FAKE_DISCORD_WEBHOOK_URL,
  });
  assert.equal(cfg.dosLawBaseUrl, DEFAULT_LAW_BASE_URL);
  assert.equal(cfg.discordDeferResponse, true);
  assert.equal(cfg.discordInteractionsPath, "/discord/interactions");
  assert.equal(cfg.dosLegalWebhookPath, "/webhooks/dos-law");

  for (const badEnv of [
    {
      DOS_API_KEY: "dos_sk_replace_me",
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      DISCORD_PUBLIC_KEY: publicKeyHex,
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: "whsec_replace_with_at_least_16_chars",
      DISCORD_PUBLIC_KEY: publicKeyHex,
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      DISCORD_PUBLIC_KEY: "0".repeat(64),
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      DISCORD_PUBLIC_KEY: publicKeyHex,
      PORT: "8080abc",
    },
  ]) {
    assert.throws(() => loadBotConfig(badEnv));
  }

  assert.throws(() =>
    loadBotConfig({
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      DISCORD_PUBLIC_KEY: "bad-key",
    })
  );
  assert.throws(() =>
    loadBotConfig({
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      DISCORD_PUBLIC_KEY: publicKeyHex,
      DISCORD_WEBHOOK_URL: "http://127.0.0.1/hook",
    })
  );

  // Real DosLawClient constructor offline check
  const client = await createDosLawClient({
    apiKey: FAKE_DOS_API_KEY,
    baseUrl: DEFAULT_LAW_BASE_URL,
    fetch: async () => new Response("{}", { status: 200 }),
  });
  assert.equal(typeof client.searchLaws, "function");

  // Concurrent duplicate delivery_id on /webhooks/dos-law returns 409 in_progress,
  // and onEvent error retry does not re-send to Discord
  let releaseWatch!: () => void;
  const watchGate = new Promise<void>((r) => {
    releaseWatch = r;
  });
  let discordSendCount = 0;
  let failOnEventOnce = true;
  const slowServer = createServer(
    createDiscordBotServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      discordPublicKey: publicKeyHex,
      lawClient: createMockLawClient(),
      nowSeconds: () => nowSec,
      discordSender: {
        async sendEmbeds() {
          discordSendCount++;
          await watchGate;
        },
      },
      async onLegalWatchEvent() {
        if (failOnEventOnce) {
          failOnEventOnce = false;
          throw new Error("Callback transient failure");
        }
      },
    })
  );
  await new Promise<void>((r) => slowServer.listen(0, "127.0.0.1", r));
  try {
    const port = (slowServer.address() as AddressInfo).port;
    const ev: WebhookEvent = {
      event_type: "legal.document.published",
      delivery_id: "01950000-0000-7000-8000-000000000999",
      occurred_at: "2026-12-16T01:00:00Z",
      domains: ["tax"],
    };
    const evBody = JSON.stringify(ev);
    const signed = signWebhookPayload({
      secret: FAKE_LEGAL_WATCH_SECRET,
      rawBody: evBody,
      timestampSec: nowSec,
      deliveryId: ev.delivery_id,
    });
    const p1 = fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body: evBody,
    });
    await new Promise((r) => setTimeout(r, 20));
    const r2 = await fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body: evBody,
    });
    assert.equal(r2.status, 409);
    assert.equal(((await r2.json()) as { status: string }).status, "in_progress");
    releaseWatch();
    assert.equal((await p1).status, 500);
    assert.equal(discordSendCount, 1);

    // Retry succeeds without duplicating Discord send
    const r3 = await fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body: evBody,
    });
    assert.equal(r3.status, 200);
    assert.equal(discordSendCount, 1);
  } finally {
    await new Promise<void>((r) => slowServer.close(() => r()));
  }
});

test("Discord /bieumau & /hopdong commands, official gov URL sanitization, and pinned .docx download links work offline", async () => {
  // 1. Slash command definition & extraction for bieumau and hopdong
  const subNames = DISCORD_LUAT_COMMAND_DEFINITION.options.map((o) => o.name);
  assert.ok(subNames.includes("bieumau"));
  assert.ok(subNames.includes("hopdong"));

  assert.deepEqual(parseLawCommand("/bieumau proc:1.000123"), {
    command: "bieumau",
    args: "proc:1.000123",
    recognized: true,
  });
  assert.deepEqual(parseLawCommand("/luat hopdong curated:hop-dong-lao-dong"), {
    command: "hopdong",
    args: "curated:hop-dong-lao-dong",
    recognized: true,
  });

  assert.deepEqual(
    extractDiscordCommandInput({
      type: 2,
      data: {
        name: "luat",
        options: [
          {
            name: "bieumau",
            type: 1,
            options: [{ name: "query", type: 3, value: "đăng ký doanh nghiệp" }],
          },
        ],
      },
    }).parsed,
    { command: "bieumau", args: "đăng ký doanh nghiệp", recognized: true }
  );
  assert.deepEqual(
    extractDiscordCommandInput({
      type: 2,
      data: {
        name: "hopdong",
        options: [
          { name: "query", type: 3, value: "curated:hop-dong-lao-dong" },
        ],
      },
    }).parsed,
    { command: "hopdong", args: "curated:hop-dong-lao-dong", recognized: true }
  );

  // 2. Template ID & Curated ID validation
  assert.equal(isValidTemplateId("proc:1.000123-mau-01"), true);
  assert.equal(isValidTemplateId("proc:1.000123"), true);
  assert.equal(isValidTemplateId("app:vn_nd_2020_123"), true);
  assert.equal(isValidTemplateId("curated:hop-dong-lao-dong"), true);
  assert.equal(isValidTemplateId("curated:a"), true); // 9 chars
  assert.equal(isValidTemplateId("curated:"), false); // 8 chars
  assert.equal(isValidTemplateId("curated:UPPER"), false);
  assert.equal(isValidTemplateId("proc:bad\nid"), false);
  assert.equal(isValidTemplateId("đăng ký kinh doanh"), false);

  assert.equal(isValidCuratedTemplateId("curated:hop-dong-lao-dong"), true);
  assert.equal(isValidCuratedTemplateId("curated:" + "a".repeat(120)), true); // 128 chars
  assert.equal(isValidCuratedTemplateId("curated:" + "a".repeat(121)), false); // 129 chars
  assert.equal(isValidCuratedTemplateId("proc:1.000123"), false);

  // 3. Official government URL sanitization (*.gov.vn, vbpl.vn, quochoi.vn, HTTPS-only, default port, no userinfo/control chars)
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/files/mau-01.pdf"),
    "https://dichvucong.gov.vn/files/mau-01.pdf"
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"),
    "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://quochoi.vn:443/files/luat.pdf"),
    "https://quochoi.vn/files/luat.pdf"
  );
  for (const badUrl of [
    "http://dichvucong.gov.vn/mau.pdf",
    "https://gov.vn/mau.pdf",
    "https://vbpl.vn.evil.com/mau.pdf",
    "https://evil-gov.vn/mau.pdf",
    "https://user:pass@vbpl.vn/mau.pdf",
    "https://vbpl.vn:8443/mau.pdf",
    "https://vbpl.vn/mau.pdf\r\nX-Inject: 1",
    "https://vbpl.vn/mau with space.pdf",
    "javascript:alert(1)",
    `https://vbpl.vn/${"a".repeat(2050)}`,
  ]) {
    assert.equal(
      sanitizeOfficialGovDownloadUrl(badUrl),
      null,
      `Expected rejected official URL: ${badUrl}`
    );
  }

  // 4. Pinned API origin .docx resolution
  assert.equal(
    resolveDocxDownloadUrl("/v1/law/templates/curated:hop-dong-lao-dong/docx"),
    "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong/docx"
  );
  assert.equal(
    resolveDocxDownloadUrl(
      "/v1/law/templates/curated:hop-dong-dich-vu/docx",
      "https://staging-api.dos.ai/v1/law"
    ),
    "https://staging-api.dos.ai/v1/law/templates/curated:hop-dong-dich-vu/docx"
  );
  for (const badPath of [
    "https://evil.example.com/v1/law/templates/curated:hop-dong/docx",
    "//evil.example.com/v1/law/templates/curated:hop-dong/docx",
    "/v1/law/templates/proc:1.000123/docx",
    "/v1/law/templates/curated:hop-dong/docx?redirect=https://evil.com",
    "/v1/law/templates/curated:hop-dong/../admin/docx",
    "/v1/law/templates/curated:BAD_UPPER/docx",
    "/v1/law/templates/curated:hop-dong/docx\n",
  ]) {
    assert.equal(
      resolveDocxDownloadUrl(badPath),
      null,
      `Expected rejected docx_download_path: ${badPath}`
    );
  }

  // 5. Execution & Embed rendering for /bieumau (search + detail) and /hopdong (search + detail)
  const calls: Array<{ method: string; arg: unknown }> = [];
  const lawClient = createMockLawClient({
    async listTemplates(params) {
      calls.push({ method: "listTemplates", arg: params });
      return makeTemplatesListResponse({
        items: [
          makeTemplateDetail({
            id: "proc:1.000123",
            title: "Tờ khai đăng ký thuế dos_sk_leak_in_title",
            source_type: "procedure_attachment",
            download_url: "https://dichvucong.gov.vn/files/tk-01.docx",
            docx_download_path: null,
          }),
          makeTemplateDetail({
            id: "curated:hop-dong-dich-vu",
            title: "Hợp đồng cung cấp dịch vụ",
            source_type: "curated_contract",
            download_url: "https://evil.example.com/malware.exe",
            docx_download_path:
              "/v1/law/templates/curated:hop-dong-dich-vu/docx",
          }),
        ],
        pagination: { page: 1, limit: 5, total_items: 2, total_pages: 1 },
      });
    },
    async getTemplate(id, opts) {
      calls.push({ method: "getTemplate", arg: { id, opts } });
      return makeTemplateDetail({
        id,
        download_url: "https://evil.example.com/phish.pdf",
        source_url: "https://quochoi.vn/vanban/45-2019-qh14.pdf",
        docx_download_path:
          id === "curated:hop-dong-lao-dong"
            ? "/v1/law/templates/curated:hop-dong-lao-dong/docx"
            : "https://evil.example.com/bad.docx",
      });
    },
  });

  // /bieumau <query> -> listTemplates without source_type filter
  const bmSearch = await executeLawCommand(
    { command: "bieumau", args: "đăng ký thuế", recognized: true },
    { lawClient, getTodayIsoDate: () => "2026-12-20" }
  );
  assert.equal(bmSearch.kind, "template_list");
  assert.deepEqual(calls[0], {
    method: "listTemplates",
    arg: { q: "đăng ký thuế", limit: 5, as_of_date: "2026-12-20" },
  });
  const bmSearchResp = renderDiscordCommandResponse(bmSearch, [
    FAKE_DOS_API_KEY,
  ]);
  const bmSearchJson = JSON.stringify(bmSearchResp);
  assert.ok(bmSearchJson.includes("https://dichvucong.gov.vn/files/tk-01.docx"));
  assert.ok(!bmSearchJson.includes("evil.example.com"));
  assert.ok(!bmSearchJson.includes("dos_sk_leak_in_title"));
  assert.ok(bmSearchJson.includes("dos_sk_[REDACTED]"));

  // /bieumau <valid id> -> getTemplate
  const bmDetail = await executeLawCommand(
    { command: "bieumau", args: "proc:1.000123", recognized: true },
    { lawClient, getTodayIsoDate: () => "2026-12-20" }
  );
  assert.equal(bmDetail.kind, "template_detail");
  const bmDetailResp = renderDiscordCommandResponse(bmDetail);
  const bmDetailJson = JSON.stringify(bmDetailResp);
  assert.ok(bmDetailJson.includes("https://quochoi.vn/vanban/45-2019-qh14.pdf"));
  assert.ok(!bmDetailJson.includes("evil.example.com"));

  // /hopdong <query> -> listTemplates with source_type: "curated_contract"
  const hdSearch = await executeLawCommand(
    { command: "hopdong", args: "dịch vụ", recognized: true },
    { lawClient, getTodayIsoDate: () => "2026-12-20" }
  );
  assert.equal(hdSearch.kind, "template_list");
  assert.deepEqual(calls[2], {
    method: "listTemplates",
    arg: {
      q: "dịch vụ",
      source_type: "curated_contract",
      limit: 5,
      as_of_date: "2026-12-20",
    },
  });

  // /hopdong curated:<slug> -> getTemplate with placeholders, compliance notes, and pinned .docx URL
  const hdDetail = await executeLawCommand(
    {
      command: "hopdong",
      args: "curated:hop-dong-lao-dong",
      recognized: true,
    },
    { lawClient, getTodayIsoDate: () => "2026-12-20" }
  );
  assert.equal(hdDetail.kind, "template_detail");
  const hdDetailResp = renderDiscordCommandResponse(
    hdDetail,
    [FAKE_DOS_API_KEY],
    "https://api.dos.ai/v1/law"
  );
  const hdDetailJson = JSON.stringify(hdDetailResp);
  assert.ok(hdDetailJson.includes("{{TEN_CONG_TY}}"));
  assert.ok(hdDetailJson.includes("lương tối thiểu vùng"));
  assert.ok(
    hdDetailJson.includes(
      "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong/docx"
    )
  );
  assert.ok(!hdDetailJson.includes("evil.example.com"));

  // Usage hints when args missing
  const bmUsage = await executeLawCommand(
    { command: "bieumau", args: "", recognized: true },
    { lawClient }
  );
  assert.deepEqual(bmUsage, { kind: "usage", command: "bieumau" });
  const hdUsage = await executeLawCommand(
    { command: "hopdong", args: "", recognized: true },
    { lawClient }
  );
  assert.deepEqual(hdUsage, { kind: "usage", command: "hopdong" });

  // End-to-end HTTP interaction for /luat hopdong
  const { publicKeyHex, privateKey } = createEd25519TestKeyPair();
  const nowSec = 1_765_800_000;
  const server = createServer(
    createDiscordBotServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      discordPublicKey: publicKeyHex,
      lawClient,
      apiBaseUrl: "https://api.dos.ai/v1/law",
      deferResponse: false,
      nowSeconds: () => nowSec,
      getTodayIsoDate: () => "2026-12-20",
    })
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = (server.address() as AddressInfo).port;
    const payload = JSON.stringify({
      type: 2,
      data: {
        name: "luat",
        options: [
          {
            name: "hopdong",
            type: 1,
            options: [
              { name: "query", type: 3, value: "curated:hop-dong-lao-dong" },
            ],
          },
        ],
      },
    });
    const sig = signDiscordBody(privateKey, nowSec, payload);
    const res = await fetch(`http://127.0.0.1:${port}/discord/interactions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-ed25519": sig,
        "x-signature-timestamp": String(nowSec),
      },
      body: payload,
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as DiscordInteractionResponse;
    assert.equal(body.type, 4);
    const serialized = JSON.stringify(body);
    assert.ok(
      serialized.includes(
        "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong/docx"
      )
    );
    assert.ok(serialized.includes("{{NGUOI_LAO_DONG}}"));
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("Discord /luat danhmuc: parses q (1..160) & inline/slash filters, rejects >160 before HTTP call, renders VBHN notice & degraded warning callout", async () => {
  // 1. Slash command definition includes danhmuc with q + optional domain/loai/nam
  const danhmucCmd = DISCORD_LUAT_COMMAND_DEFINITION.options.find(
    (opt) => opt.name === "danhmuc"
  );
  assert.ok(danhmucCmd, "DISCORD_LUAT_COMMAND_DEFINITION must define danhmuc");
  const optionNames = (danhmucCmd.options ?? []).map((o) => o.name);
  assert.deepEqual(optionNames, ["q", "domain", "loai", "nam"]);

  // 2. Text command parsing & inline filters
  assert.deepEqual(parseLawCommand("/danhmuc hóa đơn domain:thue loai:nd nam:2020"), {
    command: "danhmuc",
    args: "hóa đơn domain:thue loai:nd nam:2020",
    recognized: true,
  });
  assert.deepEqual(parseLawCommand("/luat danhmuc thuế GTGT"), {
    command: "danhmuc",
    args: "thuế GTGT",
    recognized: true,
  });

  // 3. Exact 160-char trimmed q passes; 161-char q rejected BEFORE HTTP call
  const exact160 = `  ${"a".repeat(CATALOG_QUERY_MAX_LENGTH)}  `;
  const parsed160 = parseCatalogArgs(exact160);
  assert.equal(parsed160.ok, true);
  if (parsed160.ok) {
    assert.equal(parsed160.value.q?.length, 160);
  }

  let catalogCalls = 0;
  let lastParams: BrowseCatalogInput | undefined;
  const mockClient = createMockLawClient({
    browseCatalog: async (params) => {
      catalogCalls += 1;
      lastParams = params;
      return makeBrowseCatalogOutput({
        degraded: params?.q?.includes("degraded") ? true : false,
      });
    },
  });

  const overLimitOutcome = await executeLawCommand(
    { command: "danhmuc", args: "a".repeat(161), recognized: true },
    { lawClient: mockClient, getTodayIsoDate: () => "2026-12-20" }
  );
  assert.equal(overLimitOutcome.kind, "invalid_catalog_query");
  assert.equal(catalogCalls, 0, "Oversized q (>160) must be rejected before HTTP call");
  const overLimitReply = renderDiscordCommandResponse(overLimitOutcome);
  assert.equal(overLimitReply.data?.flags, DISCORD_EPHEMERAL_FLAG);
  assert.ok(JSON.stringify(overLimitReply).includes("160"));

  // Invalid inline filters rejected before HTTP call
  for (const badArgs of [
    "hóa đơn nam:abcd",
    "hóa đơn nam:1800",
    "hóa đơn loai:not_a_type",
    "hóa đơn domain:bad/slug",
  ]) {
    const badOutcome = await executeLawCommand(
      { command: "danhmuc", args: badArgs, recognized: true },
      { lawClient: mockClient, getTodayIsoDate: () => "2026-12-20" }
    );
    assert.equal(badOutcome.kind, "invalid_catalog_filter");
  }
  assert.equal(catalogCalls, 0, "Invalid filters must be rejected before HTTP call");

  // Empty args returns usage
  const emptyOutcome = await executeLawCommand(
    { command: "danhmuc", args: "   ", recognized: true },
    { lawClient: mockClient, getTodayIsoDate: () => "2026-12-20" }
  );
  assert.equal(emptyOutcome.kind, "usage");
  assert.equal(catalogCalls, 0);

  // 4. Normal catalog search with inline filters + VBHN notice + safe official URLs
  const normalOutcome = await executeLawCommand(
    {
      command: "danhmuc",
      args: "  hóa đơn điện tử   domain:THUE loai:ND nam:2020  ",
      recognized: true,
    },
    { lawClient: mockClient, getTodayIsoDate: () => "2026-12-20" }
  );
  assert.equal(catalogCalls, 1);
  assert.deepEqual(lastParams, {
    q: "hóa đơn điện tử",
    domain: "thue",
    doc_type: "nd",
    year: 2020,
    as_of_date: "2026-12-20",
    limit: 5,
  });
  assert.equal(normalOutcome.kind, "catalog");

  const normalReply = renderDiscordCommandResponse(normalOutcome);
  const normalJson = JSON.stringify(normalReply);
  assert.ok(normalJson.includes("123/2020/NĐ-CP"));
  assert.ok(normalJson.includes("https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371"));
  assert.ok(!normalJson.includes("javascript:alert"), "Unsafe official_url must be stripped");
  assert.ok(normalJson.includes("Văn bản hợp nhất (VBHN)"), "VBHN non-operative notice must be rendered");
  assert.ok(!normalJson.includes("Cache-Control: no-store"), "Non-degraded response must not show degraded banner");

  // 5. Degraded catalog response renders prominent Vietnamese warning callout (Cache-Control: no-store)
  const degradedOutcome = await executeLawCommand(
    { command: "danhmuc", args: "hóa đơn degraded", recognized: true },
    { lawClient: mockClient, getTodayIsoDate: () => "2026-12-20" }
  );
  assert.equal(degradedOutcome.kind, "catalog");
  const degradedReply = renderDiscordCommandResponse(degradedOutcome);
  const degradedEmbed = degradedReply.data?.embeds?.[0];
  assert.ok(degradedEmbed?.description?.includes("Cache-Control: no-store"));
  assert.ok(degradedEmbed?.description?.includes("Cảnh báo suy giảm dữ liệu"));

  // 6. /help includes /luat danhmuc
  const helpReply = renderDiscordCommandResponse({ kind: "help" });
  assert.ok(JSON.stringify(helpReply).includes("/luat danhmuc"));

  // 7. End-to-end signed HTTP interaction for /luat danhmuc (slash options + oversized q)
  const { publicKeyHex, privateKey } = createEd25519TestKeyPair();
  const nowSec = 1_765_800_000;
  const server = createServer(
    createDiscordBotServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      discordPublicKey: publicKeyHex,
      lawClient: mockClient,
      deferResponse: false,
      nowSeconds: () => nowSec,
      getTodayIsoDate: () => "2026-12-20",
    })
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = (server.address() as AddressInfo).port;
    const payload = JSON.stringify({
      type: 2,
      data: {
        name: "luat",
        options: [
          {
            name: "danhmuc",
            type: 1,
            options: [
              { name: "q", type: 3, value: "hóa đơn degraded" },
              { name: "domain", type: 3, value: "thue" },
              { name: "loai", type: 3, value: "nd" },
              { name: "nam", type: 3, value: "2020" },
            ],
          },
        ],
      },
    });
    const sig = signDiscordBody(privateKey, nowSec, payload);
    const res = await fetch(`http://127.0.0.1:${port}/discord/interactions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-ed25519": sig,
        "x-signature-timestamp": String(nowSec),
      },
      body: payload,
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as DiscordInteractionResponse;
    assert.equal(body.type, 4);
    const serialized = JSON.stringify(body);
    assert.ok(serialized.includes("Cache-Control: no-store"));
    assert.ok(serialized.includes("123/2020/NĐ-CP"));
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }

  // 8. Deferred mode fast-rejects oversized q (>160) with immediate ephemeral type: 4 without HTTP API call
  const callsBeforeDefer = catalogCalls;
  const deferServer = createServer(
    createDiscordBotServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      discordPublicKey: publicKeyHex,
      lawClient: mockClient,
      deferResponse: true,
      nowSeconds: () => nowSec,
      getTodayIsoDate: () => "2026-12-20",
    })
  );
  await new Promise<void>((r) => deferServer.listen(0, "127.0.0.1", r));
  try {
    const port = (deferServer.address() as AddressInfo).port;
    const oversizedPayload = JSON.stringify({
      type: 2,
      application_id: "123456789012345678",
      token: "interaction_token_valid_1234567890",
      data: {
        name: "luat",
        options: [
          {
            name: "danhmuc",
            type: 1,
            options: [{ name: "q", type: 3, value: "x".repeat(161) }],
          },
        ],
      },
    });
    const sig = signDiscordBody(privateKey, nowSec, oversizedPayload);
    const res = await fetch(`http://127.0.0.1:${port}/discord/interactions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-ed25519": sig,
        "x-signature-timestamp": String(nowSec),
      },
      body: oversizedPayload,
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as DiscordInteractionResponse;
    assert.equal(body.type, 4, "Oversized q must return immediate type: 4, not deferred type: 5");
    assert.equal(body.data?.flags, DISCORD_EPHEMERAL_FLAG);
    assert.equal(catalogCalls, callsBeforeDefer, "Oversized q over HTTP must not invoke browseCatalog");
  } finally {
    await new Promise<void>((r) => deferServer.close(() => r()));
  }
});

test("Discord /luat hs validates 21 regimes & HS codes pre-HTTP, extracts slash options, and renders Embeds via offline loopback mock", async () => {
  assert.equal(HS_TARIFF_REGIMES.length, 21);
  assert.equal(normalizeHsCodeInput("8471.30.20"), "84713020");
  assert.equal(normalizeHsCodeInput("8471302"), null);
  assert.equal(normalizeHsCodeInput("../84713020"), null);
  assert.equal(sanitizeHsSourceUrl("https://vanban.chinhphu.vn/?docid=1"), "https://vanban.chinhphu.vn/?docid=1");
  assert.equal(sanitizeHsSourceUrl("http://vanban.chinhphu.vn/?docid=1"), null);
  assert.equal(parseHsCommandArgs("84713020 10000 INVALID").ok, false);
  assert.equal(parseHsCommandArgs("84713020 -50 EVFTA").ok, false);
  assert.deepEqual(parseHsCommandArgs("84713020 10.000 EVFTA"), {
    ok: true,
    mode: "calculate",
    request: { hs_code: "84713020", cif_value: 10000, regime: "EVFTA" },
  });
  assert.deepEqual(parseHsCommandArgs("84713020 250.000.000 EVFTA"), {
    ok: true,
    mode: "calculate",
    request: { hs_code: "84713020", cif_value: 250_000_000, regime: "EVFTA" },
  });
  assert.deepEqual(parseHsCommandArgs("calc 84713020 10000.5 EVFTA USD 25.500"), {
    ok: true,
    mode: "calculate",
    request: {
      hs_code: "84713020",
      cif_value: 10000.5,
      regime: "EVFTA",
      currency: "USD",
      exchange_rate_vnd: 25500,
    },
  });
  assert.deepEqual(parseHsCommandArgs("8471 30 20"), {
    ok: true,
    mode: "detail",
    code: "84713020",
  });
  assert.deepEqual(parseHsCommandArgs("3 pha motor"), {
    ok: true,
    mode: "search",
    query: "3 pha motor",
  });
  assert.deepEqual(parseHsCommandArgs("12 volt battery"), {
    ok: true,
    mode: "search",
    query: "12 volt battery",
  });
  assert.deepEqual(parseHsCommandArgs("tinh bột sắn"), {
    ok: true,
    mode: "search",
    query: "tinh bột sắn",
  });
  assert.deepEqual(parseHsCommandArgs("tinh dầu"), {
    ok: true,
    mode: "search",
    query: "tinh dầu",
  });
  assert.deepEqual(parseHsCommandArgs("8471 5000"), {
    ok: true,
    mode: "calculate",
    request: { hs_code: "8471", cif_value: 5000 },
  });
  assert.deepEqual(parseHsCommandArgs("84 1000"), {
    ok: true,
    mode: "calculate",
    request: { hs_code: "84", cif_value: 1000 },
  });
  assert.equal(parseHsCommandArgs("84713020 10k EVFTA").ok, false);
  assert.equal(parseHsCommandArgs("84713020 0,125 EVFTA").ok, false);

  // Typed Discord slash options avoid string round-tripping
  assert.deepEqual(parseHsCommandArgs("8471", { cifValue: 5000 }), {
    ok: true,
    mode: "calculate",
    request: { hs_code: "8471", cif_value: 5000 },
  });
  assert.deepEqual(parseHsCommandArgs("8471", { cifValue: 30 }), {
    ok: true,
    mode: "calculate",
    request: { hs_code: "8471", cif_value: 30 },
  });
  assert.deepEqual(parseHsCommandArgs("8471 30 20", { cifValue: 10000 }), {
    ok: true,
    mode: "calculate",
    request: { hs_code: "84713020", cif_value: 10000 },
  });
  assert.deepEqual(parseHsCommandArgs("84713020", { cifValue: 12.345, regime: "EVFTA" }), {
    ok: true,
    mode: "calculate",
    request: { hs_code: "84713020", cif_value: 12.345, regime: "EVFTA" },
  });
  assert.deepEqual(parseHsCommandArgs("8471 5000", { regime: "EVFTA" }), {
    ok: true,
    mode: "calculate",
    request: { hs_code: "8471", cif_value: 5000, regime: "EVFTA" },
  });
  assert.deepEqual(parseHsCommandArgs("84713020 10000", { regime: "EVFTA" }), {
    ok: true,
    mode: "calculate",
    request: { hs_code: "84713020", cif_value: 10000, regime: "EVFTA" },
  });
  assert.equal(parseHsCommandArgs("84713020 10000", { cifValue: 5000 }).ok, false);
  assert.deepEqual(parseHsCommandArgs("84713020 10000 USD 25500"), {
    ok: true,
    mode: "calculate",
    request: {
      hs_code: "84713020",
      cif_value: 10000,
      currency: "USD",
      exchange_rate_vnd: 25500,
    },
  });
  assert.deepEqual(parseHsCommandArgs("2.5 mm cable"), {
    ok: true,
    mode: "search",
    query: "2.5 mm cable",
  });
  assert.ok(DISCORD_LUAT_COMMAND_DEFINITION.options.some((o) => o.name === "hs"));

  const extractedCalc = extractDiscordCommandInput({
    data: {
      name: "luat",
      options: [
        {
          name: "hs",
          type: 1,
          options: [
            { name: "query", type: 3, value: "84713020" },
            { name: "cif_value", type: 10, value: 10000 },
            { name: "regime", type: 3, value: "EVFTA" },
          ],
        },
      ],
    },
  });
  assert.deepEqual(extractedCalc.parsed, {
    command: "hs",
    args: "84713020",
    recognized: true,
  });
  assert.deepEqual(extractedCalc.explicitHsOptions, {
    cifValue: 10000,
    regime: "EVFTA",
  });

  const seenRequests: Array<{ method: string; url: string }> = [];
  const mockApi = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const bodyText = Buffer.concat(chunks).toString("utf8");
    const url = req.url ?? "/";
    seenRequests.push({ method: req.method ?? "GET", url });

    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    if (req.method === "GET" && url.startsWith("/v1/law/hs-codes?")) {
      res.end(JSON.stringify(makeHsSearchResponse()));
      return;
    }
    if (req.method === "GET" && url.startsWith("/v1/law/hs-codes/84713020")) {
      res.end(JSON.stringify(makeHsCodeDetail()));
      return;
    }
    if (req.method === "POST" && url === "/v1/law/hs-codes/calculate") {
      const payload = JSON.parse(bodyText) as { hs_code: string; cif_value: number; regime?: string };
      res.end(
        JSON.stringify(
          makeHsCalculateResponse({
            hs_code: payload.hs_code,
            cif_value: payload.cif_value,
            cif_value_vnd: payload.cif_value,
            regime: (payload.regime as "EVFTA") ?? "MFN",
          })
        )
      );
      return;
    }
    res.writeHead(404);
    res.end(JSON.stringify({ error: "not_found" }));
  });

  await new Promise<void>((resolve) => mockApi.listen(0, "127.0.0.1", resolve));
  const address = mockApi.address() as AddressInfo;
  const lawClient = await createDosLawClient({
    apiKey: FAKE_DOS_API_KEY,
    baseUrl: `http://127.0.0.1:${address.port}/v1/law`,
  });

  try {
    // 1. Search
    const searchOutcome = await executeLawCommand(parseLawCommand("/luat hs laptop"), {
      lawClient,
      secrets: [FAKE_DOS_API_KEY],
    });
    assert.equal(searchOutcome.kind, "hs_search");
    const searchEmbed = JSON.stringify(renderDiscordCommandResponse(searchOutcome, [FAKE_DOS_API_KEY]));
    assert.ok(searchEmbed.includes("8471.30.20"));
    assert.ok(searchEmbed.includes(LUAT_HS_CODE_URL));
    assert.ok(searchEmbed.includes(HS_TARIFF_DISCLAIMER_TEXT));

    // 2. Detail
    const detailOutcome = await executeLawCommand(parseLawCommand("/luat hs 8471.30.20"), {
      lawClient,
      secrets: [FAKE_DOS_API_KEY],
    });
    assert.equal(detailOutcome.kind, "hs_detail");
    const detailEmbed = JSON.stringify(renderDiscordCommandResponse(detailOutcome, [FAKE_DOS_API_KEY]));
    assert.ok(detailEmbed.includes("Chi tiết mã HS 8471.30.20"));
    assert.ok(detailEmbed.includes("EVFTA"));
    assert.ok(detailEmbed.includes(LUAT_HS_CODE_URL));
    assert.ok(detailEmbed.includes(HS_TARIFF_DISCLAIMER_TEXT));

    // 3. Calculate
    const calcOutcome = await executeLawCommand(extractedCalc.parsed, {
      lawClient,
      explicitHsOptions: extractedCalc.explicitHsOptions,
      secrets: [FAKE_DOS_API_KEY],
    });
    assert.equal(calcOutcome.kind, "hs_calculate");
    const calcEmbed = JSON.stringify(renderDiscordCommandResponse(calcOutcome, [FAKE_DOS_API_KEY]));
    assert.ok(calcEmbed.includes("Ước tính thuế nhập khẩu"));
    assert.ok(calcEmbed.includes("EVFTA"));
    assert.ok(calcEmbed.includes(LUAT_HS_CODE_URL));
    assert.ok(calcEmbed.includes(HS_TARIFF_DISCLAIMER_TEXT));
    assert.equal(seenRequests.length, 3);

    // 4. Invalid input rejected pre-HTTP
    const badOutcome = await executeLawCommand(parseLawCommand("/luat hs 8471302"), {
      lawClient,
    });
    assert.equal(badOutcome.kind, "error");
    assert.equal(seenRequests.length, 3);

    // 5. Missing requested regime shows explicit notice and generic heading
    const missingOutcome = await executeLawCommand(
      parseLawCommand("/luat hs 84713020 CPTPP"),
      { lawClient }
    );
    assert.equal(missingOutcome.kind, "hs_detail");
    const missingEmbed = JSON.stringify(renderDiscordCommandResponse(missingOutcome));
    assert.ok(missingEmbed.includes("Không có dữ liệu biểu thuế `CPTPP`"));
    assert.ok(missingEmbed.includes("Biểu thuế hiện có"));
  } finally {
    await new Promise<void>((resolve) => mockApi.close(() => resolve()));
  }
});

test("Discord /luat thutuc validates ProcedureCodeOrSlug & DVCQG URL pre-HTTP, extracts slash options, and renders Embeds via offline loopback mock", async () => {
  assert.ok(
    DISCORD_LUAT_COMMAND_DEFINITION.options.some((o) => o.name === "thutuc")
  );
  assert.equal(isValidProcedureCodeOrSlug("2.002043.H26"), true);
  assert.equal(isValidProcedureCodeOrSlug("../etc/passwd"), false);
  assert.equal(isValidProcedureCodeOrSlug("2.002043/foo"), false);

  assert.equal(
    sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/test"),
    "https://dichvucong.gov.vn/p/home/test"
  );
  assert.equal(sanitizeDvcqgSourceUrl("https://evil.example.com/p/home"), null);
  assert.equal(sanitizeDvcqgSourceUrl("http://dichvucong.gov.vn/p/home"), null);

  assert.equal(parseProcedureCommandArgs("khai sinh page_size:51").ok, false);
  assert.equal(
    parseProcedureCommandArgs("2.002043.H26", { asOfDate: "2026-02-30" }).ok,
    false
  );
  // Conflicting code + search-only level option fails closed with specific conflict code
  const conflictRes = parseProcedureCommandArgs("2.002043.H26", {
    level: "province",
  });
  assert.equal(conflictRes.ok, false);
  if (!conflictRes.ok) {
    assert.equal(conflictRes.code, "CONFLICTING_PROCEDURE_FILTERS");
  }
  assert.deepEqual(
    parseProcedureCommandArgs('đăng ký linhvuc:"Thành lập doanh nghiệp"'),
    {
      ok: true,
      mode: "search",
      params: {
        q: "đăng ký",
        category: "Thành lập doanh nghiệp",
        page_size: 5,
      },
      displayLabel: "đăng ký",
    }
  );
  assert.deepEqual(parseProcedureCommandArgs("e-visa"), {
    ok: true,
    mode: "search",
    params: { q: "e-visa", page_size: 5 },
    displayLabel: "e-visa",
  });
  assert.deepEqual(parseProcedureCommandArgs("C/O"), {
    ok: true,
    mode: "search",
    params: { q: "C/O", page_size: 5 },
    displayLabel: "C/O",
  });

  const extracted = extractDiscordCommandInput({
    type: 2,
    id: "inter_thutuc_1",
    application_id: "app_1",
    token: "tok_1",
    data: {
      name: "luat",
      options: [
        {
          name: "thutuc",
          type: 1,
          options: [
            { name: "query", type: 3, value: "2.002043.H26" },
            { name: "as_of_date", type: 3, value: "2026-06-01" },
          ],
        },
      ],
    },
  });
  assert.equal(extracted.parsed.command, "thutuc");
  assert.equal(extracted.parsed.args, "2.002043.H26");
  assert.equal(extracted.explicitProcedureOptions?.asOfDate, "2026-06-01");

  const seenRequests: { method: string; url: string }[] = [];
  const mockApi = createServer((req, res) => {
    const url = req.url ?? "/";
    seenRequests.push({ method: req.method ?? "GET", url });

    if (url.startsWith("/v1/law/procedures?")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(makeProcedureSearchResponse()));
      return;
    }
    if (url.startsWith("/v1/law/procedures/2.002043.H26")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(makeProcedureDetail()));
      return;
    }
    if (url.startsWith("/v1/law/procedures/1.000555")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          makeProcedureDetail({
            procedure_code: "1.000555",
            source_url: "https://evil.example.com/phish",
            has_drift_alert: false,
            legal_bases: [],
          })
        )
      );
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ code: "NOT_FOUND", message: "Not found" }));
  });

  await new Promise<void>((resolve) => mockApi.listen(0, "127.0.0.1", resolve));
  const address = mockApi.address() as AddressInfo;
  const lawClient = await createDosLawClient({
    apiKey: FAKE_DOS_API_KEY,
    baseUrl: `http://127.0.0.1:${address.port}/v1/law`,
    maxRetries: 0,
  });

  try {
    // 1. Keyword search
    const searchOutcome = await executeLawCommand(
      parseLawCommand("/luat thutuc đăng ký doanh nghiệp"),
      { lawClient }
    );
    assert.equal(searchOutcome.kind, "thutuc_search");
    const searchEmbed = JSON.stringify(renderDiscordCommandResponse(searchOutcome));
    assert.ok(searchEmbed.includes("2.002043.H26"));
    assert.ok(searchEmbed.includes("https://dichvucong.gov.vn/"));
    assert.ok(searchEmbed.includes("CẢNH BÁO CĂN CỨ PHÁP LÝ"));
    assert.ok(searchEmbed.includes(PROCEDURE_DISCLAIMER_TEXT));

    // 2. Detail via extracted Discord slash options with as_of_date
    const detailOutcome = await executeLawCommand(extracted.parsed, {
      lawClient,
      explicitProcedureOptions: extracted.explicitProcedureOptions,
    });
    assert.equal(detailOutcome.kind, "thutuc_detail");
    assert.equal(
      seenRequests[1]!.url,
      "/v1/law/procedures/2.002043.H26?as_of_date=2026-06-01"
    );
    const detailEmbed = JSON.stringify(renderDiscordCommandResponse(detailOutcome));
    assert.ok(detailEmbed.includes("LEGAL-BASIS DRIFT ALERT"));
    assert.ok(detailEmbed.includes("CHƯA CÓ HIỆU LỰC"));
    assert.ok(detailEmbed.includes("Giấy đề nghị đăng ký doanh nghiệp"));
    assert.ok(detailEmbed.includes("3 Ngày làm việc"));
    assert.ok(detailEmbed.includes("50.000 VND"));
    assert.ok(detailEmbed.includes(PROCEDURE_DISCLAIMER_TEXT));

    // 3. Untrusted source_url suppressed
    const badUrlOutcome = await executeLawCommand(
      parseLawCommand("/luat thutuc 1.000555"),
      { lawClient }
    );
    const badUrlEmbed = JSON.stringify(renderDiscordCommandResponse(badUrlOutcome));
    assert.ok(!badUrlEmbed.includes("evil.example.com"));

    // 4. Invalid code/slug rejected pre-HTTP
    const reqsBeforeInvalid = seenRequests.length;
    const badOutcome = await executeLawCommand(
      parseLawCommand("/luat thutuc ../admin"),
      { lawClient }
    );
    assert.equal(badOutcome.kind, "error");
    assert.equal(seenRequests.length, reqsBeforeInvalid);
  } finally {
    await new Promise<void>((resolve) => mockApi.close(() => resolve()));
  }
});
