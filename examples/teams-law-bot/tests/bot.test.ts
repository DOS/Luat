import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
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
  ADAPTIVE_CARD_CONTENT_TYPE,
  ADAPTIVE_CARD_SCHEMA_URL,
  buildLuatAppUrl,
  escapeTeamsMarkdown,
  formatTeamsLegalWatchCard,
  HS_TARIFF_DISCLAIMER_TEXT,
  LUAT_HS_CODE_URL,
  PROCEDURE_DISCLAIMER_TEXT,
  renderTeamsCommandCard,
  resolveDocxDownloadUrl,
  sanitizeDvcqgSourceUrl,
  sanitizeHsSourceUrl,
  sanitizeHttpUrl,
  sanitizeOfficialGovDownloadUrl,
  type TeamsMessagePayload,
} from "../src/format.ts";
import {
  createTeamsBotServerHandler,
  loadBotConfig,
} from "../src/index.ts";
import {
  createDosLawClient,
  DEFAULT_LAW_BASE_URL,
  loadDosLawSdk,
  type LawApiClient,
} from "../src/sdk.ts";
import {
  computeTeamsHmacSignature,
  createTeamsOutgoingWebhookHandler,
  createTeamsWebhookSender,
  extractTeamsCommandText,
  isValidTeamsHmacSecret,
  validateTeamsWebhookUrl,
  verifyTeamsHmacSignature,
  type TeamsWebhookSender,
} from "../src/teams.ts";

const sdk = await loadDosLawSdk();
const DosLawApiError: typeof DosLawApiErrorType = sdk.DosLawApiError;
const { signWebhookPayload, verifyWebhookSignature } = sdk;

const FAKE_DOS_API_KEY = "dos_sk_fake_test_key";
const FAKE_LEGAL_WATCH_SECRET = "whsec_teams_test_secret_1234567";
const FAKE_TEAMS_HMAC_SECRET = randomBytes(32).toString("base64");
const FAKE_TEAMS_INCOMING_WEBHOOK =
  "https://contoso.webhook.office.com/webhookb2/11111111-1111-1111-1111-111111111111@22222222-2222-2222-2222-222222222222/IncomingWebhook/abcdef1234567890/33333333-3333-3333-3333-333333333333";
const FAKE_TEAMS_WORKFLOWS_WEBHOOK =
  "https://prod-01.southeastasia.logic.azure.com:443/workflows/0123456789abcdef/triggers/manual/paths/invoke?api-version=2016-06-01&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=fake_sig_value";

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
        excerpt: "Ký hiệu mẫu số hóa đơn [bảng mẫu] & *phụ lục* theo Điều 10.",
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
        effectiveness_status: "amended",
        is_partially_repealed: false,
        drift_alert: true,
        drift_severity: "amended",
        drift_message: "Đã được sửa đổi, bổ sung",
      },
    ],
    attachments: [],
    as_of_date: "2026-06-01",
    content_sha256: "e".repeat(64),
    ...overrides,
  };
}

test("Teams Authorization: HMAC <base64> constant-time verification fails closed on tampering and invalid inputs", () => {
  const rawBody = JSON.stringify({
    type: "message",
    id: "msg-1",
    text: "<at>LuatBot</at> /tra hóa đơn điện tử",
  });
  const authHeader = computeTeamsHmacSignature({
    hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
    rawBody,
  });

  assert.match(authHeader, /^HMAC [A-Za-z0-9+/]+=*$/);
  assert.equal(
    verifyTeamsHmacSignature({
      hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
      rawBody,
      headers: { authorization: authHeader },
    }).valid,
    true
  );

  // Case-insensitive scheme and header key
  assert.equal(
    verifyTeamsHmacSignature({
      hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
      rawBody,
      headers: { Authorization: authHeader.replace(/^HMAC/, "hmac") },
    }).valid,
    true
  );

  // Tampered body rejected
  assert.equal(
    verifyTeamsHmacSignature({
      hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
      rawBody: `${rawBody} `,
      headers: { authorization: authHeader },
    }).valid,
    false
  );

  // Wrong secret rejected
  assert.equal(
    verifyTeamsHmacSignature({
      hmacSecretBase64: randomBytes(32).toString("base64"),
      rawBody,
      headers: { authorization: authHeader },
    }).valid,
    false
  );

  // Invalid / too short / all-zero secret fails closed
  assert.equal(isValidTeamsHmacSecret("not-valid-base64!"), false);
  assert.equal(
    isValidTeamsHmacSecret(Buffer.alloc(32, 0).toString("base64")),
    false
  );
  assert.equal(
    isValidTeamsHmacSecret(randomBytes(8).toString("base64")),
    false
  );
  assert.equal(
    verifyTeamsHmacSignature({
      hmacSecretBase64: "",
      rawBody,
      headers: { authorization: authHeader },
    }).valid,
    false
  );

  // Missing, Bearer scheme, malformed base64, or duplicate Authorization header rejected
  for (const headers of [
    {},
    { authorization: "Bearer token123" },
    { authorization: "HMAC not_base64!" },
    { authorization: [authHeader, authHeader] },
  ] as Array<Record<string, string | string[] | undefined>>) {
    assert.equal(
      verifyTeamsHmacSignature({
        hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
        rawBody,
        headers,
      }).valid,
      false
    );
  }
});

test("Teams mention extraction, command parsing, SSRF webhook validation, and secret redaction work cleanly", () => {
  assert.equal(
    extractTeamsCommandText({
      text: "<at>LuatBot</at> /tra hóa đơn điện tử",
      entities: [{ type: "mention", text: "<at>LuatBot</at>" }],
    }),
    "/tra hóa đơn điện tử"
  );

  assert.equal(
    extractTeamsCommandText({
      textFormat: "html",
      entities: [null as unknown as { type: string }],
      text: "<p><at>LuatBot</at>&nbsp;/xacminh Điều 10 123/2020/NĐ-CP | Thuế &lt; 10% &amp;lt;literal&amp;gt;</p>",
    }),
    "/xacminh Điều 10 123/2020/NĐ-CP | Thuế < 10% &lt;literal&gt;"
  );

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

  assert.deepEqual(parseLawCommand("/tra hóa đơn điện tử", { requireSlash: true }), {
    command: "tra",
    args: "hóa đơn điện tử",
    recognized: true,
  });
  assert.deepEqual(
    parseLawCommand("hóa đơn điện tử", { requireSlash: true }),
    {
      command: "",
      args: "hóa đơn điện tử",
      recognized: false,
    }
  );
  assert.deepEqual(
    parseCitationInput("Điều 10 123/2020/NĐ-CP | Hóa đơn phải có chữ ký số", "2026-01-15"),
    {
      claim_text: "Hóa đơn phải có chữ ký số",
      cited_doc_number: "123/2020/NĐ-CP",
      cited_article: "Điều 10",
      as_of_date: "2026-01-15",
    }
  );
  assert.equal(isValidIsoDate("2026-07-01"), true);
  assert.equal(isValidIsoDate("2026-02-30"), false);

  // SSRF validation on Teams Incoming Webhook & Workflows URLs
  assert.equal(
    validateTeamsWebhookUrl(FAKE_TEAMS_INCOMING_WEBHOOK),
    FAKE_TEAMS_INCOMING_WEBHOOK
  );
  assert.ok(validateTeamsWebhookUrl(FAKE_TEAMS_WORKFLOWS_WEBHOOK));
  assert.ok(
    validateTeamsWebhookUrl(
      "https://default123.01.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/abc/triggers/manual/paths/invoke?api-version=1"
    )
  );
  assert.equal(
    validateTeamsWebhookUrl(
      "http://contoso.webhook.office.com/webhookb2/abc"
    ),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl("https://169.254.169.254/latest/meta-data"),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl("https://127.0.0.1/webhookb2/abc"),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl("https://evil.example/webhookb2/abc"),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl(
      "https://user:pass@contoso.webhook.office.com/webhookb2/abc"
    ),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl(
      "https://contoso.webhook.office.com:8443/webhookb2/abc"
    ),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl(
      "https://contoso.webhook.office.com/other/path"
    ),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl(
      "https://contoso.webhook.office.com/webhookb2/../other"
    ),
    null
  );

  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);
  assert.equal(escapeTeamsMarkdown("*a* [b](c)"), "\\*a\\* \\[b\\]\\(c\\)");

  const hmacDigest = randomBytes(32).toString("base64");
  const authSig = `HMAC ${hmacDigest}`;
  const redacted = redactSecrets(
    `key=${FAKE_DOS_API_KEY} url=${FAKE_TEAMS_WORKFLOWS_WEBHOOK} auth=${authSig}`,
    [FAKE_DOS_API_KEY, FAKE_TEAMS_WORKFLOWS_WEBHOOK, FAKE_TEAMS_HMAC_SECRET]
  );
  assert.ok(!redacted.includes(FAKE_DOS_API_KEY));
  assert.ok(!redacted.includes("fake_sig_value"));
  assert.ok(!redacted.includes(hmacDigest));
  assert.ok(redacted.includes("HMAC [REDACTED]"));
});

test("Adaptive Card v1.4 formatters handle all 5 Legal Watch events and Teams payload bounds", () => {
  const events: WebhookEvent[] = [
    {
      event_type: "legal.document.published",
      delivery_id: "01950000-0000-7000-8000-000000000201",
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
      delivery_id: "01950000-0000-7000-8000-000000000202",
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
      delivery_id: "01950000-0000-7000-8000-000000000203",
      occurred_at: "2026-12-10T02:10:00Z",
      doc_uri: "vn/tt/2021/78-2021-tt-btc",
      doc_number: "78/2021/TT-BTC",
      domains: ["tax"],
      effective_from: "2026-07-01",
      preliminary: false,
    },
    {
      event_type: "legal.wiki.stale",
      delivery_id: "01950000-0000-7000-8000-000000000204",
      occurred_at: "2026-12-10T02:15:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      domains: ["tax"],
      preliminary: true,
      summary: "Wiki page stale.",
    },
    {
      event_type: "legal.obligation.impacted",
      delivery_id: "01950000-0000-7000-8000-000000000205",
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
    const msg = formatTeamsLegalWatchCard(ev, ev.delivery_id);
    assert.equal(msg.type, "message");
    assert.equal(msg.attachments[0].contentType, ADAPTIVE_CARD_CONTENT_TYPE);
    assert.equal(msg.attachments[0].content.$schema, ADAPTIVE_CARD_SCHEMA_URL);
    assert.equal(msg.attachments[0].content.type, "AdaptiveCard");
    assert.equal(msg.attachments[0].content.version, "1.4");
    assert.ok(JSON.stringify(msg).includes(ev.delivery_id));
    assert.ok(JSON.stringify(msg).includes("https://luat.app"));
  }

  const publishedMsg = formatTeamsLegalWatchCard(
    events[0]!,
    events[0]!.delivery_id
  );
  const bodyTexts = publishedMsg.attachments[0].content.body
    .filter((b): b is { type: "TextBlock"; text: string } => b.type === "TextBlock")
    .map((b) => b.text)
    .join("\n");
  assert.ok(bodyTexts.includes("\\[mẫu mới\\]"));

  const impactedMsg = formatTeamsLegalWatchCard(
    events[4]!,
    events[4]!.delivery_id
  );
  assert.ok(JSON.stringify(impactedMsg).includes("sme, hkd"));
  assert.ok(JSON.stringify(impactedMsg).includes("Đã kiểm chứng Gold"));
});

test("unified HTTP server handles Teams Outgoing Webhook, Adaptive Card v1.4, Legal Watch retry/idempotency/replay, 401, and 413", async () => {
  let nowSec = 1_765_800_000;
  let failTeamsWebhookOnce = true;
  const sentCards: TeamsMessagePayload[] = [];

  const teamsSender: TeamsWebhookSender = {
    async sendAdaptiveCard(payload) {
      if (failTeamsWebhookOnce) {
        failTeamsWebhookOnce = false;
        throw new Error("Transient Teams webhook failure");
      }
      sentCards.push(payload);
    },
  };

  const handler = createTeamsBotServerHandler({
    dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
    verifyWebhookSignature,
    teamsOutgoingHmacSecret: FAKE_TEAMS_HMAC_SECRET,
    lawClient: createMockLawClient(),
    teamsSender,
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

    // Health check & routing
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    assert.equal((await fetch(`${base}/unknown`, { method: "POST" })).status, 404);
    assert.equal(
      (await fetch(`${base}/teams/messages`, { method: "GET" })).status,
      405
    );

    // 1. Teams Outgoing Webhook rejects bad HMAC with 401
    const badBody = JSON.stringify({
      type: "message",
      text: "<at>LuatBot</at> /tra thuế",
    });
    const badTeams = await fetch(`${base}/teams/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `HMAC ${Buffer.alloc(32, 0).toString("base64")}`,
      },
      body: badBody,
    });
    assert.equal(badTeams.status, 401);

    // 2. Valid HMAC commands: /help, /tra, /hieuluc, /xacminh, unknown, guide
    let msgIdx = 0;
    for (const [text, expectedSnippet] of [
      ["<at>LuatBot</at> /help", "/tra"],
      ["<at>LuatBot</at> /tra hóa đơn điện tử", "123/2020/NĐ-CP"],
      [
        "<at>LuatBot</at> /hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01",
        "Còn hiệu lực",
      ],
      ["<at>LuatBot</at> /hieuluc 123/2020/NĐ-CP", "Còn hiệu lực"],
      ["<at>LuatBot</at> /hieuluc 123/2020/NĐ-CP 2026-02-30", "Ngày tra cứu không hợp lệ"],
      ["<at>LuatBot</at> /xacminh Điều 10 123/2020/NĐ-CP", "ĐÃ XÁC MINH"],
      ["<at>LuatBot</at> /unknown_cmd", "chưa được hỗ trợ"],
      ["<at>LuatBot</at> xin chào", "Hướng dẫn tra cứu nhanh"],
    ] as const) {
      msgIdx++;
      const payload = JSON.stringify({
        type: "message",
        id: `1765800000000-${msgIdx}`,
        timestamp: new Date(nowSec * 1000).toISOString(),
        text,
      });
      const auth = computeTeamsHmacSignature({
        hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
        rawBody: payload,
      });
      const res = await fetch(`${base}/teams/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: auth,
        },
        body: payload,
      });
      assert.equal(res.status, 200);
      const cardMsg = (await res.json()) as TeamsMessagePayload;
      assert.equal(cardMsg.type, "message");
      assert.equal(
        cardMsg.attachments[0].contentType,
        ADAPTIVE_CARD_CONTENT_TYPE
      );
      assert.equal(cardMsg.attachments[0].content.version, "1.4");
      assert.ok(JSON.stringify(cardMsg).includes(expectedSnippet), text);
    }

    // Missing or stale activity.timestamp rejected with 401
    for (const badTsPayload of [
      { type: "message", id: "msg-missing-ts", text: "<at>LuatBot</at> /tra thuế" },
      {
        type: "message",
        id: "msg-stale-1",
        timestamp: new Date((nowSec - 301) * 1000).toISOString(),
        text: "<at>LuatBot</at> /tra thuế",
      },
    ]) {
      const badTsBody = JSON.stringify(badTsPayload);
      const badTsRes = await fetch(`${base}/teams/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: computeTeamsHmacSignature({
            hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
            rawBody: badTsBody,
          }),
        },
        body: badTsBody,
      });
      assert.equal(badTsRes.status, 401);
    }

    // 3. Strict 1 MiB body cap (413)
    const oversized = JSON.stringify({ padding: "x".repeat(1024 * 1024 + 64) });
    assert.equal(
      (
        await fetch(`${base}/teams/messages`, {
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

    // 4. Legal Watch webhook: failure retry, idempotency, replay rejection
    const watchEvent: WebhookEvent = {
      event_type: "legal.obligation.impacted",
      delivery_id: "01950000-0000-7000-8000-000000000801",
      occurred_at: "2026-12-16T01:00:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      doc_number: "123/2020/NĐ-CP",
      domains: ["tax", "e-invoices"],
      effective_from: "2026-07-01",
      affected_entity_profiles: ["sme", "hkd"],
      gold_verified: true,
    };
    const watchBody = JSON.stringify(watchEvent);
    const signedWatch = signWebhookPayload({
      secret: FAKE_LEGAL_WATCH_SECRET,
      rawBody: watchBody,
      timestampSec: nowSec,
      deliveryId: watchEvent.delivery_id,
    });

    const w1 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(w1.status, 500);
    assert.equal(sentCards.length, 0);

    const w2 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(w2.status, 200);
    assert.equal(((await w2.json()) as { status: string }).status, "processed");
    assert.equal(sentCards.length, 1);

    const w3 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(w3.status, 200);
    assert.equal(((await w3.json()) as { status: string }).status, "duplicate");
    assert.equal(sentCards.length, 1);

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

test("Teams outbound sender (redirect:error), concurrent in_progress 409, API error redaction, and loadBotConfig work offline", async () => {
  // Outbound webhook sender enforces redirect: "error", handles delivery failure body, and redacts URL
  const calls: Array<{
    url: string;
    redirect: string | undefined;
    body: string;
  }> = [];
  let mode: "ok" | "text_error" | "http_error" = "ok";

  const sender = createTeamsWebhookSender({
    webhookUrl: FAKE_TEAMS_WORKFLOWS_WEBHOOK,
    fetchImpl: async (input, init) => {
      calls.push({
        url: String(input),
        redirect: init?.redirect,
        body: typeof init?.body === "string" ? init.body : "",
      });
      if (mode === "text_error") {
        return new Response(
          `Webhook message delivery failed with error: bad card (${FAKE_TEAMS_WORKFLOWS_WEBHOOK})`,
          { status: 200 }
        );
      }
      if (mode === "http_error") {
        return new Response(`Denied ${FAKE_TEAMS_WORKFLOWS_WEBHOOK}`, {
          status: 403,
        });
      }
      return new Response("", { status: 202 });
    },
  });

  const sampleCard = formatTeamsLegalWatchCard(
    {
      event_type: "legal.wiki.stale",
      delivery_id: "01950000-0000-7000-8000-000000000299",
      occurred_at: "2026-12-10T02:15:00Z",
      domains: ["tax"],
    },
    "01950000-0000-7000-8000-000000000299"
  );

  await sender.sendAdaptiveCard(sampleCard);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0]!.url,
    validateTeamsWebhookUrl(FAKE_TEAMS_WORKFLOWS_WEBHOOK)
  );
  assert.equal(calls[0]!.redirect, "error");

  mode = "text_error";
  await assert.rejects(
    () => sender.sendAdaptiveCard(sampleCard),
    (err: Error) => !err.message.includes("fake_sig_value")
  );

  mode = "http_error";
  await assert.rejects(
    () => sender.sendAdaptiveCard(sampleCard),
    (err: Error) => !err.message.includes("fake_sig_value")
  );

  assert.throws(() =>
    createTeamsWebhookSender({ webhookUrl: "https://127.0.0.1/hook" })
  );

  // Concurrent duplicate delivery_id returns 409 in_progress,
  // and onEvent error retry does not duplicate Teams post
  let releaseWebhook!: () => void;
  const webhookGate = new Promise<void>((r) => {
    releaseWebhook = r;
  });
  let forwardCount = 0;
  let failOnEventOnce = true;
  const nowSec = 1_765_800_000;
  const slowServer = createServer(
    createTeamsBotServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      teamsOutgoingHmacSecret: FAKE_TEAMS_HMAC_SECRET,
      lawClient: createMockLawClient(),
      nowSeconds: () => nowSec,
      teamsSender: {
        async sendAdaptiveCard() {
          forwardCount++;
          await webhookGate;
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
      delivery_id: "01950000-0000-7000-8000-000000000888",
      occurred_at: "2026-12-16T01:00:00Z",
      domains: ["tax"],
    };
    const body = JSON.stringify(ev);
    const signed = signWebhookPayload({
      secret: FAKE_LEGAL_WATCH_SECRET,
      rawBody: body,
      timestampSec: nowSec,
      deliveryId: ev.delivery_id,
    });

    const p1 = fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body,
    });
    await new Promise((r) => setTimeout(r, 20));
    const r2 = await fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body,
    });
    assert.equal(r2.status, 409);
    assert.equal(((await r2.json()) as { status: string }).status, "in_progress");
    releaseWebhook();
    assert.equal((await p1).status, 500);
    assert.equal(forwardCount, 1);

    const r3 = await fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body,
    });
    assert.equal(r3.status, 200);
    assert.equal(forwardCount, 1);
  } finally {
    await new Promise<void>((r) => slowServer.close(() => r()));
  }

  // Search heading escapes user-provided Markdown links and redacts secrets BEFORE Markdown escaping
  const escapedSearchCard = renderTeamsCommandCard({
    kind: "search",
    query: "[phishing](https://evil.example) thuế",
    pack: makeEvidencePack(),
  });
  const searchHeading = escapedSearchCard.attachments[0].content.body[0];
  assert.equal(searchHeading?.type, "TextBlock");
  if (searchHeading?.type === "TextBlock") {
    assert.ok(searchHeading.text.includes("\\[phishing\\]\\(https://evil.example\\)"));
  }

  const verifWithSecret = renderTeamsCommandCard(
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

  // Article-level hieuluc checks /art-10 and rejects malformed date suffixes
  let checkedUri = "";
  await executeLawCommand(parseLawCommand("/hieuluc Điều 10 123/2020/NĐ-CP"), {
    lawClient: createMockLawClient({
      async checkEffectiveness(p) {
        checkedUri = p.doc_uri_or_node_uri;
        return makeEffectivenessResponse({ uri: checkedUri });
      },
    }),
  });
  assert.equal(checkedUri, "vn/nd/2020/123-nd-cp/art-10");

  const malformedDate = await executeLawCommand(
    parseLawCommand("/hieuluc 123/2020/NĐ-CP 2021-2-01"),
    { lawClient: createMockLawClient() }
  );
  assert.equal(malformedDate.kind, "invalid_date");

  // API error redaction
  const logs: string[] = [];
  const errOutcome = await executeLawCommand(parseLawCommand("/tra thuế"), {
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
    onError: (m) => logs.push(m),
  });
  const errCard = renderTeamsCommandCard(errOutcome, [FAKE_DOS_API_KEY]);
  assert.ok(!JSON.stringify(errCard).includes(FAKE_DOS_API_KEY));
  assert.ok(!logs[0]!.includes(FAKE_DOS_API_KEY));

  // loadBotConfig validation & placeholder rejection
  const cfg = loadBotConfig({
    DOS_API_KEY: FAKE_DOS_API_KEY,
    DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
    TEAMS_OUTGOING_HMAC_SECRET: FAKE_TEAMS_HMAC_SECRET,
    TEAMS_WEBHOOK_URL: FAKE_TEAMS_INCOMING_WEBHOOK,
  });
  assert.equal(cfg.dosLawBaseUrl, DEFAULT_LAW_BASE_URL);
  assert.equal(cfg.teamsWebhookPath, "/teams/messages");
  assert.equal(cfg.dosLegalWebhookPath, "/webhooks/dos-law");

  for (const badEnv of [
    {
      DOS_API_KEY: "dos_sk_replace_me",
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      TEAMS_OUTGOING_HMAC_SECRET: FAKE_TEAMS_HMAC_SECRET,
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: "whsec_replace_with_at_least_16_chars",
      TEAMS_OUTGOING_HMAC_SECRET: FAKE_TEAMS_HMAC_SECRET,
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      TEAMS_OUTGOING_HMAC_SECRET: Buffer.alloc(32, 0).toString("base64"),
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      TEAMS_OUTGOING_HMAC_SECRET: "not-valid-base64",
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      TEAMS_OUTGOING_HMAC_SECRET: FAKE_TEAMS_HMAC_SECRET,
      TEAMS_WEBHOOK_URL: "http://169.254.169.254/latest",
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      TEAMS_OUTGOING_HMAC_SECRET: FAKE_TEAMS_HMAC_SECRET,
      TEAMS_WEBHOOK_URL:
        "https://contoso.webhook.office.com/webhookb2/00000000-0000-0000-0000-000000000001@00000000-0000-0000-0000-000000000002/IncomingWebhook/replace_with_webhook_id/00000000-0000-0000-0000-000000000003",
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      TEAMS_OUTGOING_HMAC_SECRET: FAKE_TEAMS_HMAC_SECRET,
      PORT: "8080abc",
    },
  ]) {
    assert.throws(() => loadBotConfig(badEnv));
  }

  // Real DosLawClient constructor offline check
  const client = await createDosLawClient({
    apiKey: FAKE_DOS_API_KEY,
    baseUrl: DEFAULT_LAW_BASE_URL,
    fetch: async () => new Response("{}", { status: 200 }),
  });
  assert.equal(typeof client.searchLaws, "function");

  // Teams 4s deadline timeout returns timeout card WITHOUT poisoning activity.id cache
  let slowOnce = true;
  const timeoutHandler = createTeamsOutgoingWebhookHandler({
    hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
    commandTimeoutMs: 25,
    nowSeconds: () => nowSec,
    lawClient: createMockLawClient({
      async searchLaws() {
        if (slowOnce) {
          slowOnce = false;
          await new Promise((r) => setTimeout(r, 80));
        }
        return makeEvidencePack();
      },
    }),
  });
  const timeoutServer = createServer(timeoutHandler);
  await new Promise<void>((r) => timeoutServer.listen(0, "127.0.0.1", r));
  try {
    const port = (timeoutServer.address() as AddressInfo).port;
    const body = JSON.stringify({
      type: "message",
      id: "msg-timeout-retry",
      timestamp: new Date(nowSec * 1000).toISOString(),
      text: "<at>LuatBot</at> /tra thuế",
    });
    const auth = computeTeamsHmacSignature({
      hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
      rawBody: body,
    });
    const rTimeout = await fetch(`http://127.0.0.1:${port}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: auth },
      body,
    });
    assert.equal(rTimeout.status, 200);
    assert.ok((await rTimeout.text()).includes("vượt quá giới hạn phản hồi 5 giây"));

    // Retry with same activity.id succeeds (timeout response was NOT cached)
    const rRetry = await fetch(`http://127.0.0.1:${port}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: auth },
      body,
    });
    assert.equal(rRetry.status, 200);
    assert.ok((await rRetry.text()).includes("123/2020/NĐ-CP"));
  } finally {
    await new Promise<void>((r) => timeoutServer.close(() => r()));
  }
});

test("Teams /bieumau & /hopdong Adaptive Card v1.4 commands, gov URL sanitization, and pinned .docx buttons work offline", async () => {
  // 1. Command parsing & template ID validation
  assert.deepEqual(
    parseLawCommand("/bieumau proc:1.000123", { requireSlash: true }),
    { command: "bieumau", args: "proc:1.000123", recognized: true }
  );
  assert.deepEqual(
    parseLawCommand("/hopdong curated:hop-dong-lao-dong", {
      requireSlash: true,
    }),
    {
      command: "hopdong",
      args: "curated:hop-dong-lao-dong",
      recognized: true,
    }
  );
  assert.deepEqual(
    parseLawCommand("/luat hopdong dịch vụ", { requireSlash: true }),
    { command: "hopdong", args: "dịch vụ", recognized: true }
  );

  assert.equal(isValidTemplateId("proc:1.000123-mau-01"), true);
  assert.equal(isValidTemplateId("proc:1.000123"), true);
  assert.equal(isValidTemplateId("app:vn_nd_2020_123"), true);
  assert.equal(isValidTemplateId("curated:hop-dong-lao-dong"), true);
  assert.equal(isValidTemplateId("curated:"), false);
  assert.equal(isValidTemplateId("curated:BAD"), false);
  assert.equal(isValidCuratedTemplateId("curated:hop-dong-lao-dong"), true);
  assert.equal(isValidCuratedTemplateId("curated:" + "a".repeat(120)), true);
  assert.equal(isValidCuratedTemplateId("curated:" + "a".repeat(121)), false);
  assert.equal(isValidCuratedTemplateId("proc:1.000123"), false);

  // 2. Official gov URL sanitization
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/files/mau.docx"),
    "https://dichvucong.gov.vn/files/mau.docx"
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
    "https://user:pass@vbpl.vn/mau.pdf",
    "https://vbpl.vn:8443/mau.pdf",
    "https://vbpl.vn/mau.pdf\r\nX-Inject: 1",
    "https://vbpl.vn/mau with space.pdf",
    "javascript:alert(1)",
  ]) {
    assert.equal(sanitizeOfficialGovDownloadUrl(badUrl), null);
  }

  // 3. Pinned API origin .docx resolution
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
    "/v1/law/templates/proc:1.000123/docx",
    "/v1/law/templates/curated:hop-dong/docx?x=1",
    "/v1/law/templates/curated:hop-dong/../admin/docx",
    "/v1/law/templates/curated:UPPER/docx",
  ]) {
    assert.equal(resolveDocxDownloadUrl(badPath), null);
  }

  // 4. Execution & Adaptive Card v1.4 rendering
  const calls: Array<{ method: string; arg: unknown }> = [];
  const lawClient = createMockLawClient({
    async listTemplates(params) {
      calls.push({ method: "listTemplates", arg: params });
      return makeTemplatesListResponse({
        items: [
          makeTemplateDetail({
            id: "proc:1.000123",
            title: "Tờ khai đăng ký thuế dos_sk_secret_in_template",
            source_type: "procedure_attachment",
            download_url: "https://dichvucong.gov.vn/files/tk-01.docx",
            docx_download_path: null,
          }),
          makeTemplateDetail({
            id: "curated:hop-dong-dich-vu",
            title: "Hợp đồng cung cấp dịch vụ",
            source_type: "curated_contract",
            download_url: "https://evil.example.com/phish.exe",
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

  // /bieumau <query>
  const bmSearch = await executeLawCommand(
    { command: "bieumau", args: "đăng ký thuế", recognized: true },
    { lawClient, getTodayIsoDate: () => "2026-12-20" }
  );
  assert.equal(bmSearch.kind, "template_list");
  assert.deepEqual(calls[0], {
    method: "listTemplates",
    arg: { q: "đăng ký thuế", limit: 5, as_of_date: "2026-12-20" },
  });
  const bmCard = renderTeamsCommandCard(bmSearch, [FAKE_DOS_API_KEY]);
  assert.equal(bmCard.attachments[0].content.version, "1.4");
  const bmCardJson = JSON.stringify(bmCard);
  assert.ok(bmCardJson.includes("https://dichvucong.gov.vn/files/tk-01.docx"));
  assert.ok(!bmCardJson.includes("evil.example.com"));
  assert.ok(!bmCardJson.includes("dos_sk_secret_in_template"));
  assert.ok(bmCardJson.includes("REDACTED"));

  // /hopdong <query> -> source_type: "curated_contract"
  const hdSearch = await executeLawCommand(
    { command: "hopdong", args: "dịch vụ", recognized: true },
    { lawClient, getTodayIsoDate: () => "2026-12-20" }
  );
  assert.equal(hdSearch.kind, "template_list");
  assert.deepEqual(calls[1], {
    method: "listTemplates",
    arg: {
      q: "dịch vụ",
      source_type: "curated_contract",
      limit: 5,
      as_of_date: "2026-12-20",
    },
  });

  // /hopdong curated:<slug> -> Adaptive Card v1.4 with placeholders, compliance notes & Action.OpenUrl .docx button
  const hdDetail = await executeLawCommand(
    {
      command: "hopdong",
      args: "curated:hop-dong-lao-dong",
      recognized: true,
    },
    { lawClient, getTodayIsoDate: () => "2026-12-20" }
  );
  assert.equal(hdDetail.kind, "template_detail");
  const hdCard = renderTeamsCommandCard(
    hdDetail,
    [FAKE_DOS_API_KEY],
    "https://api.dos.ai/v1/law"
  );
  const cardContent = hdCard.attachments[0].content;
  assert.equal(cardContent.version, "1.4");
  assert.equal(cardContent.$schema, ADAPTIVE_CARD_SCHEMA_URL);
  const actionUrls = (cardContent.actions ?? []).map((a) => a.url);
  assert.ok(
    actionUrls.includes(
      "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong/docx"
    )
  );
  assert.ok(actionUrls.includes("https://quochoi.vn/vanban/45-2019-qh14.pdf"));
  assert.ok(!actionUrls.some((u) => u.includes("evil.example.com")));
  const hdCardJson = JSON.stringify(hdCard);
  assert.ok(hdCardJson.includes("{{TEN_CONG_TY}}"));
  assert.ok(hdCardJson.includes("lương tối thiểu vùng"));

  // /bieumau <id> with invalid docx_download_path omits .docx button
  const bmDetail = await executeLawCommand(
    { command: "bieumau", args: "proc:1.000123", recognized: true },
    { lawClient, getTodayIsoDate: () => "2026-12-20" }
  );
  const bmDetailCard = renderTeamsCommandCard(bmDetail);
  const bmDetailUrls = (bmDetailCard.attachments[0].content.actions ?? []).map(
    (a) => a.url
  );
  assert.ok(!bmDetailUrls.some((u) => u.includes("evil.example.com")));
  assert.ok(!bmDetailUrls.some((u) => u.endsWith("/docx")));

  // End-to-end HTTP server test for Teams Outgoing Webhook /hopdong
  const nowSec = 1_765_800_000;
  const server = createServer(
    createTeamsBotServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      teamsOutgoingHmacSecret: FAKE_TEAMS_HMAC_SECRET,
      lawClient,
      apiBaseUrl: "https://api.dos.ai/v1/law",
      nowSeconds: () => nowSec,
      getTodayIsoDate: () => "2026-12-20",
    })
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = (server.address() as AddressInfo).port;
    const body = JSON.stringify({
      type: "message",
      id: "msg-hopdong-1",
      timestamp: new Date(nowSec * 1000).toISOString(),
      text: "<at>LuatBot</at> /hopdong curated:hop-dong-lao-dong",
      entities: [{ type: "mention", text: "<at>LuatBot</at>" }],
    });
    const auth = computeTeamsHmacSignature({
      hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
      rawBody: body,
    });
    const res = await fetch(`http://127.0.0.1:${port}/teams/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: auth },
      body,
    });
    assert.equal(res.status, 200);
    const payload = (await res.json()) as TeamsMessagePayload;
    assert.equal(payload.attachments[0].contentType, ADAPTIVE_CARD_CONTENT_TYPE);
    assert.equal(payload.attachments[0].content.version, "1.4");
    const urls = (payload.attachments[0].content.actions ?? []).map(
      (a) => a.url
    );
    assert.ok(
      urls.includes(
        "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong/docx"
      )
    );
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("Teams /danhmuc: parses q (1..160) & inline filters, rejects >160 before HTTP call, renders Adaptive Card v1.4 VBHN notice & degraded warning callout", async () => {
  // 1. Command parsing
  assert.deepEqual(
    parseLawCommand("/danhmuc hóa đơn domain:thue loai:nd nam:2020", {
      requireSlash: true,
    }),
    {
      command: "danhmuc",
      args: "hóa đơn domain:thue loai:nd nam:2020",
      recognized: true,
    }
  );
  assert.deepEqual(
    parseLawCommand("/luat danhmuc thuế GTGT", { requireSlash: true }),
    {
      command: "danhmuc",
      args: "thuế GTGT",
      recognized: true,
    }
  );

  // 2. Exact 160-char trimmed q passes; >160 rejected BEFORE HTTP call
  const parsed160 = parseCatalogArgs(`  ${"a".repeat(CATALOG_QUERY_MAX_LENGTH)}  `);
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
  const overLimitCard = renderTeamsCommandCard(overLimitOutcome);
  assert.equal(overLimitCard.attachments[0].content.version, "1.4");
  assert.ok(JSON.stringify(overLimitCard).includes("160"));

  // Invalid inline filters rejected before HTTP call
  for (const badArgs of [
    "hóa đơn nam:abcd",
    "hóa đơn nam:1800",
    "hóa đơn loai:invalid_doc_type",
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

  // 3. Normal catalog search with inline filters + VBHN notice + safe official URLs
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

  const normalCard = renderTeamsCommandCard(normalOutcome);
  assert.equal(normalCard.attachments[0].content.version, "1.4");
  const normalJson = JSON.stringify(normalCard);
  assert.ok(normalJson.includes("123/2020/NĐ-CP"));
  assert.ok(normalJson.includes("https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371"));
  assert.ok(!normalJson.includes("javascript:alert"), "Unsafe official_url must be stripped");
  assert.ok(normalJson.includes("Văn bản hợp nhất (VBHN)"), "VBHN non-operative notice must be rendered");
  assert.ok(!normalJson.includes("Cache-Control: no-store"), "Non-degraded card must not show degraded banner");

  // 4. Degraded catalog response renders prominent Adaptive Card v1.4 warning callout (Cache-Control: no-store)
  const degradedOutcome = await executeLawCommand(
    { command: "danhmuc", args: "hóa đơn degraded", recognized: true },
    { lawClient: mockClient, getTodayIsoDate: () => "2026-12-20" }
  );
  assert.equal(degradedOutcome.kind, "catalog");
  const degradedCard = renderTeamsCommandCard(degradedOutcome);
  const degradedJson = JSON.stringify(degradedCard);
  assert.ok(degradedJson.includes("Cache-Control: no-store"));
  assert.ok(degradedJson.includes("Cảnh báo suy giảm dữ liệu"));

  // 5. /help includes /danhmuc
  const helpCard = renderTeamsCommandCard({ kind: "help" });
  assert.ok(JSON.stringify(helpCard).includes("/danhmuc"));

  // 6. End-to-end signed HTTP Outgoing Webhook test for /danhmuc (degraded + oversized q)
  const nowSec = 1_765_800_000;
  const server = createServer(
    createTeamsBotServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      teamsOutgoingHmacSecret: FAKE_TEAMS_HMAC_SECRET,
      lawClient: mockClient,
      apiBaseUrl: "https://api.dos.ai/v1/law",
      nowSeconds: () => nowSec,
      getTodayIsoDate: () => "2026-12-20",
    })
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = (server.address() as AddressInfo).port;
    const body = JSON.stringify({
      type: "message",
      id: "msg-danhmuc-1",
      timestamp: new Date(nowSec * 1000).toISOString(),
      text: "<at>LuatBot</at> /danhmuc hóa đơn degraded domain:thue loai:nd nam:2020",
      entities: [{ type: "mention", text: "<at>LuatBot</at>" }],
    });
    const auth = computeTeamsHmacSignature({
      hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
      rawBody: body,
    });
    const res = await fetch(`http://127.0.0.1:${port}/teams/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: auth },
      body,
    });
    assert.equal(res.status, 200);
    const payload = (await res.json()) as TeamsMessagePayload;
    assert.equal(payload.attachments[0].contentType, ADAPTIVE_CARD_CONTENT_TYPE);
    assert.equal(payload.attachments[0].content.version, "1.4");
    const serialized = JSON.stringify(payload);
    assert.ok(serialized.includes("Cache-Control: no-store"));
    assert.ok(serialized.includes("123/2020/NĐ-CP"));

    // Oversized q (>160) over HTTP returns Adaptive Card warning without calling browseCatalog
    const callsBeforeOversized = catalogCalls;
    const oversizedBody = JSON.stringify({
      type: "message",
      id: "msg-danhmuc-oversized",
      timestamp: new Date(nowSec * 1000).toISOString(),
      text: `<at>LuatBot</at> /danhmuc ${"x".repeat(161)}`,
      entities: [{ type: "mention", text: "<at>LuatBot</at>" }],
    });
    const oversizedAuth = computeTeamsHmacSignature({
      hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
      rawBody: oversizedBody,
    });
    const oversizedRes = await fetch(`http://127.0.0.1:${port}/teams/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: oversizedAuth },
      body: oversizedBody,
    });
    assert.equal(oversizedRes.status, 200);
    const oversizedPayload = (await oversizedRes.json()) as TeamsMessagePayload;
    assert.equal(oversizedPayload.attachments[0].content.version, "1.4");
    assert.ok(JSON.stringify(oversizedPayload).includes("160"));
    assert.equal(catalogCalls, callsBeforeOversized, "Oversized q over HTTP must not invoke browseCatalog");
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("Teams /hs validates 21 regimes & HS codes pre-HTTP and renders Adaptive Card v1.4 via offline loopback mock", async () => {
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
    const searchOutcome = await executeLawCommand(parseLawCommand("/hs laptop"), {
      lawClient,
      secrets: [FAKE_DOS_API_KEY],
    });
    assert.equal(searchOutcome.kind, "hs_search");
    const searchCard = renderTeamsCommandCard(searchOutcome, [FAKE_DOS_API_KEY]);
    assert.equal(searchCard.attachments[0].content.version, "1.4");
    const searchJson = JSON.stringify(searchCard);
    assert.ok(searchJson.includes("8471.30.20"));
    assert.ok(searchJson.includes(LUAT_HS_CODE_URL));
    assert.ok(searchJson.includes(HS_TARIFF_DISCLAIMER_TEXT));

    // 2. Detail
    const detailOutcome = await executeLawCommand(parseLawCommand("/hs 8471.30.20"), {
      lawClient,
      secrets: [FAKE_DOS_API_KEY],
    });
    assert.equal(detailOutcome.kind, "hs_detail");
    const detailCard = renderTeamsCommandCard(detailOutcome, [FAKE_DOS_API_KEY]);
    assert.equal(detailCard.attachments[0].content.version, "1.4");
    const detailJson = JSON.stringify(detailCard);
    assert.ok(detailJson.includes("Chi tiết mã HS 8471.30.20"));
    assert.ok(detailJson.includes("EVFTA"));
    assert.ok(detailJson.includes(LUAT_HS_CODE_URL));
    assert.ok(detailJson.includes(HS_TARIFF_DISCLAIMER_TEXT));

    // 3. Calculate
    const calcOutcome = await executeLawCommand(parseLawCommand("/hs calc 84713020 10000 EVFTA"), {
      lawClient,
      secrets: [FAKE_DOS_API_KEY],
    });
    assert.equal(calcOutcome.kind, "hs_calculate");
    const calcCard = renderTeamsCommandCard(calcOutcome, [FAKE_DOS_API_KEY]);
    assert.equal(calcCard.attachments[0].content.version, "1.4");
    const calcJson = JSON.stringify(calcCard);
    assert.ok(calcJson.includes("Ước tính thuế nhập khẩu"));
    assert.ok(calcJson.includes("EVFTA"));
    assert.ok(calcJson.includes(LUAT_HS_CODE_URL));
    assert.ok(calcJson.includes(HS_TARIFF_DISCLAIMER_TEXT));
    assert.equal(seenRequests.length, 3);

    // 4. Invalid input rejected pre-HTTP
    const badOutcome = await executeLawCommand(parseLawCommand("/hs 84713020 10000 FAKE"), {
      lawClient,
    });
    assert.equal(badOutcome.kind, "error");
    assert.equal(seenRequests.length, 3);

    // 5. Missing requested regime shows explicit notice and generic heading
    const missingOutcome = await executeLawCommand(
      parseLawCommand("/hs 84713020 CPTPP"),
      { lawClient }
    );
    assert.equal(missingOutcome.kind, "hs_detail");
    const missingCard = JSON.stringify(renderTeamsCommandCard(missingOutcome));
    assert.ok(missingCard.includes("Không có dữ liệu biểu thuế `CPTPP`"));
    assert.ok(missingCard.includes("Biểu thuế hiện có"));
    assert.ok(!missingCard.includes("Biểu thuế (CPTPP):"));
  } finally {
    await new Promise<void>((resolve) => mockApi.close(() => resolve()));
  }
});

test("Teams /thutuc validates ProcedureCodeOrSlug & DVCQG URL pre-HTTP and renders Adaptive Card v1.4 via offline loopback mock", async () => {
  assert.equal(isValidProcedureCodeOrSlug("2.002043.H26"), true);
  assert.equal(isValidProcedureCodeOrSlug("../etc/passwd"), false);
  assert.equal(isValidProcedureCodeOrSlug("2.002043/foo"), false);
  assert.equal(isValidProcedureCodeOrSlug("2.002043 foo"), false);

  assert.equal(
    sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/test"),
    "https://dichvucong.gov.vn/p/home/test"
  );
  assert.equal(sanitizeDvcqgSourceUrl("https://evil.example.com/p/home"), null);
  assert.equal(sanitizeDvcqgSourceUrl("http://dichvucong.gov.vn/p/home"), null);

  assert.equal(parseProcedureCommandArgs("khai sinh page_size:51").ok, false);
  assert.equal(parseProcedureCommandArgs("2.002043.H26 2026-02-30").ok, false);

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
    if (url.startsWith("/v1/law/procedures/1.000444")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          makeProcedureDetail({
            procedure_code: "1.000444",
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
      parseLawCommand("/thutuc đăng ký doanh nghiệp"),
      { lawClient }
    );
    assert.equal(searchOutcome.kind, "thutuc_search");
    const searchCard = JSON.stringify(renderTeamsCommandCard(searchOutcome));
    assert.ok(searchCard.includes("2.002043.H26"));
    assert.ok(searchCard.includes("https://dichvucong.gov.vn/"));
    assert.ok(searchCard.includes("CẢNH BÁO CĂN CỨ PHÁP LÝ"));
    assert.ok(searchCard.includes(PROCEDURE_DISCLAIMER_TEXT));

    // 2. Detail lookup with as_of_date & drift alert container
    const detailOutcome = await executeLawCommand(
      parseLawCommand("/thutuc 2.002043.H26 2026-06-01"),
      { lawClient }
    );
    assert.equal(detailOutcome.kind, "thutuc_detail");
    assert.equal(
      seenRequests[1]!.url,
      "/v1/law/procedures/2.002043.H26?as_of_date=2026-06-01"
    );
    const detailCard = JSON.stringify(renderTeamsCommandCard(detailOutcome));
    assert.ok(detailCard.includes("LEGAL-BASIS DRIFT ALERT"));
    assert.ok(detailCard.includes("ĐÃ SỬA ĐỔI"));
    assert.ok(detailCard.includes("Giấy đề nghị đăng ký doanh nghiệp"));
    assert.ok(detailCard.includes("3 Ngày làm việc"));
    assert.ok(detailCard.includes("50.000 VND"));
    assert.ok(detailCard.includes("https://dichvucong.gov.vn/"));
    assert.ok(detailCard.includes(PROCEDURE_DISCLAIMER_TEXT));

    // 3. Untrusted source_url suppressed
    const badUrlOutcome = await executeLawCommand(
      parseLawCommand("/thutuc 1.000444"),
      { lawClient }
    );
    const badUrlCard = JSON.stringify(renderTeamsCommandCard(badUrlOutcome));
    assert.ok(!badUrlCard.includes("evil.example.com"));

    // 4. Invalid code/slug rejected pre-HTTP
    const reqsBeforeInvalid = seenRequests.length;
    const badOutcome = await executeLawCommand(
      parseLawCommand("/thutuc ../admin"),
      { lawClient }
    );
    assert.equal(badOutcome.kind, "error");
    assert.equal(seenRequests.length, reqsBeforeInvalid);
  } finally {
    await new Promise<void>((resolve) => mockApi.close(() => resolve()));
  }
});
