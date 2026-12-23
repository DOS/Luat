import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import type {
  BrowseCatalogInput,
  BrowseCatalogOutput,
  CaseLawPrecedentDetail,
  CaseLawSearchOutput,
  CheckBusinessRiskResponse,
  CheckEffectivenessResponse,
  CheckInvoiceVendorRiskRequest,
  CheckInvoiceVendorRiskResponse,
  DosLawApiError as DosLawApiErrorType,
  EvidencePack,
  HsCodeDetail,
  HsCodeSearchResponse,
  HsTariffCalculateResponse,
  ListTemplatesParams,
  ProcedureDetail,
  ProcedureSearchResponse,
  TemplateDetail,
  TemplatesListResponse,
  VerifyCitationResponse,
  WebhookEvent,
} from "@dos.ai/law";
import {
  ANLE_OFFICIAL_URL_PREFIX,
  buildSafeDocxDownloadUrl,
  CATALOG_DEGRADED_WARNING_BANNER,
  ensureZaloMaxLength,
  formatHelpMessage,
  formatLegalWatchAlert,
  formatProcedureDetailResult,
  formatProcedureSearchResult,
  HS_TARIFF_DISCLAIMER_TEXT,
  isCatalogItemVbhn,
  isValidCuratedTemplateId,
  isValidDocxDownloadPath,
  isValidProcedureCodeOrSlug,
  isValidTemplateId,
  LUAT_HS_CODE_URL,
  PROCEDURE_DISCLAIMER_TEXT,
  redactSecrets,
  sanitizeAnLeSourceUrl,
  sanitizeDvcqgSourceUrl,
  sanitizeHsSourceUrl,
  sanitizeHttpUrl,
  sanitizeOfficialGovDownloadUrl,
  VBHN_NON_OPERATIVE_NOTICE,
  ZALO_MAX_MESSAGE_LENGTH,
} from "../src/format.ts";
import {
  createZaloBotServerHandler,
  loadBotConfig,
} from "../src/index.ts";
import {
  createDosLawClient,
  DEFAULT_LAW_BASE_URL,
  loadDosLawSdk,
  type LawApiClient,
} from "../src/sdk.ts";
import {
  CATALOG_QUERY_MAX_LENGTH,
  computeZaloWebhookSignature,
  createZaloOaClient,
  handleZaloWebhookEvent,
  HS_TARIFF_REGIMES,
  normalizeHsCodeInput,
  parseBotCommand,
  parseCatalogCommandArgs,
  parseCitationInput,
  parseHsCommandArgs,
  parseInvoiceCommandArgs,
  parseProcedureCommandArgs,
  verifyZaloWebhookSignature,
  type ZaloOaSender,
  type ZaloWebhookEvent,
} from "../src/zalo.ts";

const sdk = await loadDosLawSdk();
const DosLawApiError: typeof DosLawApiErrorType = sdk.DosLawApiError;
const { signWebhookPayload, verifyWebhookSignature } = sdk;

const FAKE_ZALO_APP_ID = "1234567890123456789";
const FAKE_ZALO_OA_SECRET = "zalo_oa_test_secret_example_999";
const FAKE_ZALO_ACCESS_TOKEN = "zalo_access_token_test_example_123";
const FAKE_DOS_API_KEY = "dos_sk_fake_test_key";
const FAKE_LEGAL_WATCH_SECRET = "whsec_zalo_test_secret_1234567890";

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
        excerpt:
          "Ký hiệu mẫu số hóa đơn, ký hiệu hóa đơn, số hóa đơn theo quy định tại Điều 10.",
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

function makeZaloTextEvent(
  text: string,
  userId = "zalo_user_101",
  timestamp = "1765800000000"
): ZaloWebhookEvent {
  return {
    app_id: FAKE_ZALO_APP_ID,
    sender: { id: userId },
    recipient: { id: "zalo_oa_999" },
    event_name: "user_send_text",
    message: { msg_id: "msg-001", text },
    timestamp,
  };
}

function createSpyZaloSender() {
  const sent: Array<{ userId: string; text: string }> = [];
  return {
    sent,
    sender: {
      async sendTextMessage(userId: string, text: string) {
        sent.push({ userId, text });
        return { error: 0, message: "Success", data: { message_id: `m-${sent.length}` } };
      },
    } satisfies ZaloOaSender,
  };
}

function makeCaseLawDetail(
  overrides?: Partial<CaseLawPrecedentDetail>
): CaseLawPrecedentDetail {
  return {
    id: "01950000-0000-7000-8000-000000000701",
    slug: "an-le-so-01-2016-al",
    precedent_number: "01/2016/AL",
    title: "Án lệ về vụ án giết người và xác định lỗi",
    decision_number: "220/QĐ-CA",
    promulgated_date: "2016-04-06",
    effective_date: "2016-06-01",
    status: "active",
    domain_slug: "hinh-su",
    legal_issue: "Xác định đồng phạm trong vụ án cố ý gây thương tích dẫn đến chết người.",
    situation_summary: "Bị cáo thuê người đánh gây thương tích nhưng dẫn đến hậu quả chết người.",
    legal_solution: "Tòa án xác định người thuê phải chịu trách nhiệm hình sự về tội giết người nếu không kiểm soát được hậu quả.",
    source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND0101",
    updated_at: "2026-01-01T00:00:00Z",
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    full_text: "Nội dung toàn văn án lệ...",
    legal_bases: [
      {
        id: "basis-1",
        citation_text: "Điều 93 Bộ luật Hình sự 1999",
        doc_uri: "vn/bl/1999/15-1999-qh10",
        node_uri: "vn/bl/1999/15-1999-qh10/art-93",
        ordinal: 1,
      },
    ],
    ...overrides,
  };
}

function makeCaseLawSearchOutput(
  overrides?: Partial<CaseLawSearchOutput>
): CaseLawSearchOutput {
  const detail = makeCaseLawDetail();
  return {
    items: [
      {
        id: detail.id,
        slug: detail.slug,
        precedent_number: detail.precedent_number,
        title: detail.title,
        decision_number: detail.decision_number,
        promulgated_date: detail.promulgated_date,
        effective_date: detail.effective_date,
        status: detail.status,
        domain_slug: detail.domain_slug,
        legal_issue: detail.legal_issue,
        situation_summary: detail.situation_summary,
        legal_solution: detail.legal_solution,
        source_url: detail.source_url,
        updated_at: detail.updated_at,
        legal_basis_count: detail.legal_basis_count,
        linked_legal_basis_count: detail.linked_legal_basis_count,
      },
    ],
    total: 1,
    page: 1,
    limit: 5,
    facets: { domains: [], statuses: [], years: [] },
    ...overrides,
  };
}

function makeBusinessRiskResponse(
  overrides?: Partial<CheckBusinessRiskResponse>
): CheckBusinessRiskResponse {
  return {
    tax_code: "0101234567",
    evaluated_at: "2026-03-20T00:00:00Z",
    entity_profile: {
      entity_kind: "enterprise",
      official_name: "CÔNG TY TNHH MẪU KIỂM THỬ",
      official_address: "Hà Nội",
      tax_department: "Cục Thuế TP Hà Nội",
      tax_status_code: "00",
      tax_status_verbatim: "NNT đang hoạt động (đã được cấp GCN ĐKT)",
      primary_industry: null,
      industries: [],
      provider: "casso_idkit",
      degraded: false,
      fetched_at: "2026-03-20T00:00:00Z",
    },
    overall_status: "no_adverse_record",
    confirmed_signals: [],
    upcoming_notices: [],
    fuzzy_candidates: [],
    official_deep_links: {
      gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
      gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
      gdt_public_disclosure: "https://gdt.gov.vn/",
      moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
      procurement_violators: "https://muasamcong.mpi.gov.vn/",
      court_judgments_search: "https://congbobanan.toaan.gov.vn/",
    },
    coverage_disclaimers: [
      "Kết quả tổng hợp từ nguồn công khai, cần đối chiếu trực tiếp Tổng cục Thuế trước khi duyệt chi.",
    ],
    ...overrides,
  };
}

function makeInvoiceVendorRiskResponse(
  overrides?: Partial<CheckInvoiceVendorRiskResponse>
): CheckInvoiceVendorRiskResponse {
  return {
    tax_code: "0101234567",
    invoice_date: "2026-03-15",
    temporal_verdict: "no_notice_recorded_verify_directly",
    applicable_regime: {
      regime_label: "Nghị định 123/2020/NĐ-CP & Luật Thuế GTGT 2024",
      gate4_approved: true,
      cashless_threshold_vnd: 5_000_000,
      cashless_proof_required: "mandatory",
    },
    earliest_subsequent_adverse_notice_date: null,
    triggering_notices: [],
    statutory_citations: [
      {
        node_uri: "vn/nd/2020/123-nd-cp/art-10",
        doc_number: "123/2020/NĐ-CP",
        heading: "Điều 10 — Nội dung của hóa đơn",
      },
    ],
    explanatory_dossier_checklist: [],
    warnings: [],
    business_risk_summary: makeBusinessRiskResponse(),
    ...overrides,
  };
}

function makeTemplateDetail(
  overrides?: Partial<TemplateDetail>
): TemplateDetail {
  return {
    id: "proc:1.001526",
    title: "Giấy đề nghị đăng ký doanh nghiệp công ty TNHH một thành viên",
    form_code: "Phụ lục I-2",
    source_type: "procedure_attachment",
    domain: "doanh-nghiep",
    issuing_body: "Bộ Kế hoạch và Đầu tư",
    legal_basis_doc_uri: "vn/tt/2021/01-2021-tt-bkhdt",
    legal_basis_doc_number: "01/2021/TT-BKHĐT",
    effectiveness_status: "valid",
    download_url:
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001526",
    file_type: "docx",
    reader_node_uri: null,
    procedure_code: "1.001526",
    procedure_name: "Đăng ký thành lập công ty trách nhiệm hữu hạn một thành viên",
    updated_at: "2026-03-01T00:00:00Z",
    as_of_date: "2026-03-20",
    file_name: "phu-luc-i-2.docx",
    component_name: "Giấy đề nghị đăng ký doanh nghiệp",
    preview_text:
      "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM — Giấy đề nghị đăng ký doanh nghiệp theo Thông tư 01/2021/TT-BKHĐT.",
    legal_bases: [
      {
        doc_uri: "vn/tt/2021/01-2021-tt-bkhdt",
        doc_number: "01/2021/TT-BKHĐT",
        doc_title: "Thông tư hướng dẫn về đăng ký doanh nghiệp",
        effectiveness_status: "valid",
      },
    ],
    source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=147000",
    ...overrides,
  };
}

function makeCuratedContractDetail(
  overrides?: Partial<TemplateDetail>
): TemplateDetail {
  return {
    id: "curated:hop-dong-lao-dong",
    title: "Hợp đồng lao động xác định thời hạn (Chuẩn BLLĐ 2019)",
    form_code: null,
    source_type: "curated_contract",
    domain: "lao-dong",
    issuing_body: null,
    legal_basis_doc_uri: "vn/bl/2019/45-2019-qh14",
    legal_basis_doc_number: "45/2019/QH14",
    effectiveness_status: "valid",
    download_url: null,
    file_type: "docx",
    reader_node_uri: null,
    procedure_code: null,
    language: "vi",
    category: "lao-dong-nhan-su",
    summary:
      "Mẫu hợp đồng lao động xác định thời hạn từ 12 đến 36 tháng theo Bộ luật Lao động 2019.",
    placeholders: [
      "TEN_CONG_TY",
      "MA_SO_THUE",
      "HO_TEN_NGUOI_LAO_DONG",
      "SO_CCCD",
      "MUC_LUONG_CO_BAN",
      "NGAY_BAT_DAU",
    ],
    compliance_notes: [
      "Hợp đồng xác định thời hạn chỉ được ký thêm tối đa 01 lần (Điều 20 BLLĐ 2019).",
      "Mức lương không được thấp hơn lương tối thiểu vùng tại thời điểm giao kết.",
    ],
    curated_legal_bases: [
      {
        doc_uri: "vn/bl/2019/45-2019-qh14",
        doc_number: "45/2019/QH14",
        title: "Bộ luật Lao động 2019",
        articles: "Điều 13, 20, 21",
        verified_in_corpus: true,
      },
    ],
    docx_download_path: "/v1/law/templates/curated:hop-dong-lao-dong/docx",
    updated_at: "2026-03-10T00:00:00Z",
    as_of_date: "2026-03-20",
    file_name: "hop-dong-lao-dong.docx",
    component_name: null,
    preview_text: null,
    legal_bases: [],
    source_url: null,
    ...overrides,
  };
}

function makeTemplatesListResponse(
  overrides?: Partial<TemplatesListResponse>
): TemplatesListResponse {
  const detail = makeTemplateDetail();
  return {
    items: [detail],
    pagination: {
      page: 1,
      limit: 5,
      total_items: 1,
      total_pages: 1,
    },
    as_of_date: "2026-03-20",
    filters: {
      q: null,
      domain: null,
      source_type: "all",
      status: "all",
    },
    available_domains: ["doanh-nghiep", "lao-dong"],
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
        domains: ["thue"],
        effectiveness_status: "effective",
        official_url:
          "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
        quality_tier: "gold",
      },
    ],
    pagination: {
      page: 1,
      limit: 5,
      total_items: 1,
      total_pages: 1,
    },
    facets: {
      total_documents: 1,
      counts_by_domain: [{ key: "thue", label: "Thuế", count: 1 }],
      counts_by_doc_type: [{ key: "nd", label: "Nghị định", count: 1 }],
    },
    as_of_date: "2026-03-20",
    degraded: false,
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
    breadcrumb: [
      {
        code: "84",
        code_formatted: "84",
        level: 2,
        description_vi: "Lò phản ứng hạt nhân, nồi hơi, máy và thiết bị cơ khí",
        description_en: "Nuclear reactors, boilers, machinery",
      },
    ],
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
    notes: "Áp dụng ưu đãi EVFTA khi có chứng từ xuất xứ EUR.1 hợp lệ.",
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
    searchCaseLawPrecedents:
      partial?.searchCaseLawPrecedents ??
      (async () => makeCaseLawSearchOutput()),
    getCaseLawPrecedent:
      partial?.getCaseLawPrecedent ?? (async () => makeCaseLawDetail()),
    checkBusinessRisk:
      partial?.checkBusinessRisk ?? (async () => makeBusinessRiskResponse()),
    checkInvoiceVendorRisk:
      partial?.checkInvoiceVendorRisk ??
      (async () => makeInvoiceVendorRiskResponse()),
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
        categories: ["Thành lập và hoạt động của doanh nghiệp"],
        source_url:
          "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
        source_updated_at: "2026-01-10T00:00:00Z",
        legal_basis_count: 2,
        linked_legal_basis_count: 2,
        has_drift_alert: true,
      },
    ],
    pagination: {
      page: 1,
      page_size: 5,
      total_items: 1,
      total_pages: 1,
    },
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
      { id: "cat-1", code: "DN", name: "Thành lập và hoạt động của doanh nghiệp" },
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
          {
            profile_component_id: "pc-2",
            code: "DL",
            name: "Điều lệ công ty",
            original_qty: 1,
            copy_qty: 0,
            required: true,
            attachments: [],
          },
        ],
      },
    ],
    requirements_and_conditions: "Doanh nghiệp có đủ điều kiện theo Luật Doanh nghiệp.",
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
        drift_message: "Đã được sửa đổi, bổ sung bởi Luật số 76/2025/QH15",
      },
    ],
    attachments: [
      {
        id: "att-1",
        dvcqg_file_id: "file-001",
        file_name: "mau-giay-de-nghi.docx",
        component_name: "Giấy đề nghị đăng ký doanh nghiệp",
        case_name: "Đăng ký thành lập mới",
        storage_uri: null,
        mime_type:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        byte_size: 16384,
        ordinal: 1,
      },
    ],
    as_of_date: "2026-06-01",
    content_sha256: "a".repeat(64),
    ...overrides,
  };
}

test("Zalo OA X-ZEvent-Signature verification accepts valid mac, checks ±5m timestamp, and fails closed", () => {
  const nowMs = 1_765_800_000_000;
  const payload = makeZaloTextEvent("/help", "zalo_user_101", String(nowMs));
  const rawBody = JSON.stringify(payload);
  const validMac = computeZaloWebhookSignature({
    appId: FAKE_ZALO_APP_ID,
    oaSecret: FAKE_ZALO_OA_SECRET,
    rawBody,
    timestamp: payload.timestamp!,
  });

  assert.match(validMac, /^mac=[0-9a-f]{64}$/);
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody,
      headers: { "x-zevent-signature": validMac },
      timestamp: payload.timestamp,
      payloadAppId: payload.app_id,
      nowMs,
    }).valid,
    true
  );

  // Uppercase hex variant should also verify cleanly
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody,
      headers: {
        "X-ZEvent-Signature": `mac=${validMac.slice(4).toUpperCase()}`,
      },
      timestamp: payload.timestamp,
      payloadAppId: payload.app_id,
      nowMs,
    }).valid,
    true
  );

  // Stale timestamp (> 5 minutes) rejected
  const stale = verifyZaloWebhookSignature({
    appId: FAKE_ZALO_APP_ID,
    oaSecret: FAKE_ZALO_OA_SECRET,
    rawBody,
    headers: { "x-zevent-signature": validMac },
    timestamp: payload.timestamp,
    payloadAppId: payload.app_id,
    nowMs: nowMs + 300_001,
  });
  assert.equal(stale.valid, false);
  assert.equal(stale.reason, "timestamp_outside_tolerance");

  // Tampered body rejected
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody: `${rawBody} `,
      headers: { "x-zevent-signature": validMac },
      timestamp: payload.timestamp,
      payloadAppId: payload.app_id,
      nowMs,
    }).valid,
    false
  );

  // Wrong app_id rejected
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody,
      headers: { "x-zevent-signature": validMac },
      timestamp: payload.timestamp,
      payloadAppId: "999999999999",
      nowMs,
    }).valid,
    false
  );

  // Missing secret fails closed
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: "",
      rawBody,
      headers: { "x-zevent-signature": validMac },
      timestamp: payload.timestamp,
      nowMs,
    }).valid,
    false
  );

  // Duplicate signature headers rejected
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody,
      headers: { "x-zevent-signature": [validMac, validMac] },
      timestamp: payload.timestamp,
      nowMs,
    }).valid,
    false
  );
});

test("format helpers enforce Zalo 2000-char limit, URL safety, and secret redaction", () => {
  assert.equal(sanitizeHttpUrl("https://luat.app/api-mcp"), "https://luat.app/api-mcp");
  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);

  const longText = "Điều 10 Nghị định 123/2020/NĐ-CP về hóa đơn điện tử.\n".repeat(120);
  const capped = ensureZaloMaxLength(longText, ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(capped.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(capped.includes("2000 ký tự"));

  const raw = `Error calling Zalo access_token=${FAKE_ZALO_ACCESS_TOKEN} Bearer ${FAKE_DOS_API_KEY} secret=${FAKE_ZALO_OA_SECRET}`;
  const clean = redactSecrets(raw, [
    FAKE_ZALO_ACCESS_TOKEN,
    FAKE_DOS_API_KEY,
    FAKE_ZALO_OA_SECRET,
    FAKE_LEGAL_WATCH_SECRET,
  ]);
  assert.ok(!clean.includes(FAKE_ZALO_ACCESS_TOKEN));
  assert.ok(!clean.includes(FAKE_DOS_API_KEY));
  assert.ok(!clean.includes(FAKE_ZALO_OA_SECRET));
  assert.ok(clean.includes("[REDACTED]"));
});

test("command parser & router handle /help, /tra, /hieuluc, /xacminh, empty args, and echo events", async () => {
  assert.deepEqual(parseBotCommand("/tra hóa đơn điện tử"), {
    command: "tra",
    args: "hóa đơn điện tử",
    isSlashCommand: true,
  });
  assert.deepEqual(
    parseCitationInput(
      "Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số",
      "2026-01-15"
    ),
    {
      claim_text: "Hóa đơn điện tử phải có chữ ký số",
      cited_doc_number: "123/2020/NĐ-CP",
      cited_article: "Điều 10",
      as_of_date: "2026-01-15",
    }
  );

  // /help and follow
  const helpSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(makeZaloTextEvent("/help"), {
    lawClient: createMockLawClient(),
    zalo: helpSpy.sender,
  });
  assert.equal(helpSpy.sent.length, 1);
  assert.ok(helpSpy.sent[0]!.text.includes("/tra"));
  assert.ok(helpSpy.sent[0]!.text.includes("/hieuluc"));
  assert.ok(helpSpy.sent[0]!.text.includes("/xacminh"));
  assert.ok(helpSpy.sent[0]!.text.includes("https://luat.app"));

  // /tra <query>
  const searchSpy = createSpyZaloSender();
  const searchCalls: Array<{ query: string; limit?: number }> = [];
  await handleZaloWebhookEvent(makeZaloTextEvent("/tra hóa đơn điện tử"), {
    lawClient: createMockLawClient({
      async searchLaws(params) {
        searchCalls.push({ query: params.query, limit: params.limit });
        return makeEvidencePack();
      },
    }),
    zalo: searchSpy.sender,
  });
  assert.deepEqual(searchCalls, [{ query: "hóa đơn điện tử", limit: 5 }]);
  assert.ok(searchSpy.sent[0]!.text.includes("123/2020/NĐ-CP"));
  assert.ok(searchSpy.sent[0]!.text.includes("vn/nd/2020/123-nd-cp/art-10/cl-2"));

  // /hieuluc <doc_uri> [date]
  const effSpy = createSpyZaloSender();
  const effCalls: Array<{ doc_uri_or_node_uri: string; as_of_date: string }> = [];
  await handleZaloWebhookEvent(
    makeZaloTextEvent("/hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01"),
    {
      lawClient: createMockLawClient({
        async checkEffectiveness(params) {
          effCalls.push(params);
          return makeEffectivenessResponse({ as_of_date: params.as_of_date });
        },
      }),
      zalo: effSpy.sender,
      getTodayIsoDate: () => "2026-01-15",
    }
  );
  assert.deepEqual(effCalls, [
    {
      doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      as_of_date: "2026-07-01",
    },
  ]);
  assert.ok(effSpy.sent[0]!.text.includes("Còn hiệu lực"));

  // /hieuluc with raw document citation resolves to document URI (not clause URI)
  const citationEffSpy = createSpyZaloSender();
  const seq: string[] = [];
  await handleZaloWebhookEvent(makeZaloTextEvent("/hieuluc 123/2020/NĐ-CP"), {
    lawClient: createMockLawClient({
      async verifyCitation(params) {
        seq.push(`verify:${params.cited_doc_number}`);
        return makeVerifyCitationResponse();
      },
      async checkEffectiveness(params) {
        seq.push(`eff:${params.doc_uri_or_node_uri}@${params.as_of_date}`);
        return makeEffectivenessResponse({
          uri: params.doc_uri_or_node_uri,
          effectiveness_status: "not_yet_effective",
          valid_range: ["2027-01-01", null],
          as_of_date: params.as_of_date,
        });
      },
    }),
    zalo: citationEffSpy.sender,
    getTodayIsoDate: () => "2026-07-05",
  });
  assert.deepEqual(seq, [
    "verify:123/2020/NĐ-CP",
    "eff:vn/nd/2020/123-nd-cp@2026-07-05",
  ]);
  assert.ok(citationEffSpy.sent[0]!.text.includes("Chưa có hiệu lực"));
  assert.ok(!citationEffSpy.sent[0]!.text.includes("đang áp dụng"));
  assert.ok(citationEffSpy.sent[0]!.text.includes("vn/nd/2020/123-nd-cp"));

  // /xacminh <citation>
  const verifySpy = createSpyZaloSender();
  await handleZaloWebhookEvent(
    makeZaloTextEvent("/xacminh Điều 10 123/2020/NĐ-CP | Không cần chữ ký số"),
    {
      lawClient: createMockLawClient({
        async verifyCitation() {
          return makeVerifyCitationResponse({
            verdict: "contradicted",
            effective_on_date: false,
          });
        },
      }),
      zalo: verifySpy.sender,
    }
  );
  assert.ok(verifySpy.sent[0]!.text.includes("KHÔNG PHÙ HỢP"));

  // Empty args should not call API
  const emptySpy = createSpyZaloSender();
  let apiCalled = false;
  for (const cmd of ["/tra", "/hieuluc", "/xacminh"]) {
    await handleZaloWebhookEvent(makeZaloTextEvent(cmd), {
      lawClient: createMockLawClient({
        searchLaws: async () => {
          apiCalled = true;
          return makeEvidencePack();
        },
      }),
      zalo: emptySpy.sender,
    });
  }
  assert.equal(apiCalled, false);
  assert.equal(emptySpy.sent.length, 3);

  // OA echo event must be ignored to prevent loops
  const echoSpy = createSpyZaloSender();
  const echoRes = await handleZaloWebhookEvent(
    { event_name: "oa_send_text", sender: { id: "zalo_oa" }, message: { text: "/help" } },
    { lawClient: createMockLawClient(), zalo: echoSpy.sender }
  );
  assert.equal(echoRes.handled, false);
  assert.equal(echoSpy.sent.length, 0);
});

test("DOS API errors (401, 402, 429, AI_DISABLED, network) format safely without leaking secrets", async () => {
  const cases = [
    new DosLawApiError(`Bad key ${FAKE_DOS_API_KEY}`, 401, undefined, "UNAUTHORIZED"),
    new DosLawApiError("Quota", 402, undefined, undefined, undefined, "insufficient_quota"),
    new DosLawApiError("Rate", 429, undefined, "RATE_LIMITED", undefined, "rate_limit_error", 12),
    new DosLawApiError("AI off", 403, undefined, "AI_DISABLED"),
    new TypeError(`fetch failed access_token=${FAKE_ZALO_ACCESS_TOKEN}`),
  ];

  for (const err of cases) {
    const spy = createSpyZaloSender();
    const logs: string[] = [];
    const res = await handleZaloWebhookEvent(makeZaloTextEvent("/tra thuế GTGT"), {
      lawClient: createMockLawClient({
        searchLaws: async () => {
          throw err;
        },
      }),
      zalo: spy.sender,
      secrets: [FAKE_DOS_API_KEY, FAKE_ZALO_ACCESS_TOKEN, FAKE_ZALO_OA_SECRET],
      onError: (msg) => logs.push(msg),
    });

    assert.equal(res.error, true);
    assert.equal(spy.sent.length, 1);
    assert.ok(!spy.sent[0]!.text.includes(FAKE_DOS_API_KEY));
    assert.ok(!spy.sent[0]!.text.includes(FAKE_ZALO_ACCESS_TOKEN));
    assert.ok(!logs[0]!.includes(FAKE_DOS_API_KEY));
    assert.ok(!logs[0]!.includes(FAKE_ZALO_ACCESS_TOKEN));
  }
});

test("formatLegalWatchAlert formats all 5 canonical Legal Watch webhook event types", () => {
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
      summary: "Nghị định mới về hóa đơn điện tử.",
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
      summary: "Trang Wiki cần rà soát lại.",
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
    const alert = formatLegalWatchAlert(ev, ev.delivery_id);
    assert.ok(alert.length <= ZALO_MAX_MESSAGE_LENGTH);
    assert.ok(alert.includes(ev.delivery_id));
    assert.ok(alert.includes("https://luat.app"));
  }
  const impactAlert = formatLegalWatchAlert(events[4]!, events[4]!.delivery_id);
  assert.ok(impactAlert.includes("sme, hkd"));
  assert.ok(impactAlert.includes("Đã kiểm chứng Gold"));
});

test("HTTP server handles Zalo OA webhook, Legal Watch replay/dedup/partial-retry, 401, 413, and /healthz", async () => {
  let nowSec = 1_765_800_000;
  let failUser2Once = true;
  const delivered: Array<{ userId: string; text: string }> = [];

  const sender: ZaloOaSender = {
    async sendTextMessage(userId, text) {
      if (userId === "u_sub_2" && failUser2Once) {
        failUser2Once = false;
        throw new Error("Transient Zalo OA error");
      }
      delivered.push({ userId, text });
      return { error: 0 };
    },
  };

  const handler = createZaloBotServerHandler({
    zaloAppId: FAKE_ZALO_APP_ID,
    zaloOaSecret: FAKE_ZALO_OA_SECRET,
    dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
    verifyWebhookSignature,
    lawClient: createMockLawClient(),
    zalo: sender,
    subscribedUserIds: ["u_sub_1", "u_sub_2"],
    nowSeconds: () => nowSec,
  });

  const server = createServer(handler);
  await new Promise<void>((resolveListen) =>
    server.listen(0, "127.0.0.1", resolveListen)
  );

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    // Health check & method/path validation
    const health = await fetch(`${base}/healthz`);
    assert.equal(health.status, 200);
    assert.equal((await fetch(`${base}/unknown`, { method: "POST" })).status, 404);
    assert.equal((await fetch(`${base}/webhooks/zalo`, { method: "GET" })).status, 405);

    // Unauthenticated Zalo webhook rejected (401)
    const zaloEvent = makeZaloTextEvent("/tra hóa đơn");
    const zaloRaw = JSON.stringify(zaloEvent);
    const badZaloRes = await fetch(`${base}/webhooks/zalo`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-zevent-signature": "mac=" + "0".repeat(64),
      },
      body: zaloRaw,
    });
    assert.equal(badZaloRes.status, 401);

    // Valid Zalo webhook accepted & routed, and duplicate msg_id ignored idempotently
    const validZaloMac = computeZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody: zaloRaw,
      timestamp: zaloEvent.timestamp!,
    });
    const okZaloRes = await fetch(`${base}/webhooks/zalo`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-zevent-signature": validZaloMac,
      },
      body: zaloRaw,
    });
    assert.equal(okZaloRes.status, 200);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0]!.userId, "zalo_user_101");

    const dupZaloRes = await fetch(`${base}/webhooks/zalo`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-zevent-signature": validZaloMac,
      },
      body: zaloRaw,
    });
    assert.equal(dupZaloRes.status, 200);
    assert.equal(((await dupZaloRes.json()) as { status: string }).status, "duplicate");
    assert.equal(delivered.length, 1);

    // 1 MiB body limit enforced (413)
    const oversized = JSON.stringify({
      app_id: FAKE_ZALO_APP_ID,
      timestamp: "1765800000000",
      padding: "x".repeat(1024 * 1024 + 64),
    });
    const tooLargeRes = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: oversized,
    });
    assert.equal(tooLargeRes.status, 413);

    // Legal Watch webhook: transient partial failure on u_sub_2 -> 500, retry only sends u_sub_2 -> 200, next retry -> 200 duplicate
    const watchEvent: WebhookEvent = {
      event_type: "legal.obligation.impacted",
      delivery_id: "01950000-0000-7000-8000-000000000501",
      occurred_at: "2026-12-16T00:00:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      doc_number: "123/2020/NĐ-CP",
      domains: ["tax", "e-invoices"],
      effective_from: "2026-07-01",
      affected_entity_profiles: ["sme"],
      gold_verified: true,
    };
    const watchBody = JSON.stringify(watchEvent);
    const signedWatch = signWebhookPayload({
      secret: FAKE_LEGAL_WATCH_SECRET,
      rawBody: watchBody,
      timestampSec: nowSec,
      deliveryId: watchEvent.delivery_id,
    });

    const firstAttempt = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(firstAttempt.status, 500);
    // u_sub_1 succeeded before u_sub_2 threw
    assert.equal(delivered.filter((d) => d.userId === "u_sub_1").length, 1);
    assert.equal(delivered.filter((d) => d.userId === "u_sub_2").length, 0);

    const retryAttempt = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(retryAttempt.status, 200);
    const retryBody = (await retryAttempt.json()) as { status: string; delivered_count: number };
    assert.equal(retryBody.status, "processed");
    assert.equal(retryBody.delivered_count, 1);
    // u_sub_1 was NOT spammed twice!
    assert.equal(delivered.filter((d) => d.userId === "u_sub_1").length, 1);
    assert.equal(delivered.filter((d) => d.userId === "u_sub_2").length, 1);

    const dupAttempt = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(dupAttempt.status, 200);
    assert.equal(((await dupAttempt.json()) as { status: string }).status, "duplicate");

    // Invalid signature -> 401
    const badSigAttempt = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: `${watchBody} `,
    });
    assert.equal(badSigAttempt.status, 401);
    assert.equal(
      ((await badSigAttempt.json()) as { error: string }).error,
      "WEBHOOK_SIGNATURE_INVALID"
    );

    // Replay > 5 minutes -> 401 WEBHOOK_REPLAY_EXPIRED
    nowSec += 301;
    const replayAttempt = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(replayAttempt.status, 401);
    assert.equal(
      ((await replayAttempt.json()) as { error: string }).error,
      "WEBHOOK_REPLAY_EXPIRED"
    );
  } finally {
    await new Promise<void>((resolveClose) =>
      server.close(() => resolveClose())
    );
  }
});

test("createZaloOaClient, createDosLawClient, and loadBotConfig work offline", async () => {
  const requests: Array<{ url: string; accessToken: string | null; body: string }> = [];
  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    requests.push({
      url: String(input),
      accessToken: headers.get("access_token"),
      body: typeof init?.body === "string" ? init.body : "",
    });
    return new Response(
      JSON.stringify({ error: 0, message: "Success", data: { message_id: "z-1" } }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };

  const zaloClient = createZaloOaClient({
    accessToken: FAKE_ZALO_ACCESS_TOKEN,
    apiBaseUrl: "https://mock.zalo.local",
    fetchImpl: mockFetch,
  });
  await zaloClient.sendTextMessage("user_abc", "Xin chào");
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.url, "https://mock.zalo.local/v3.0/oa/message/cs");
  assert.equal(requests[0]!.accessToken, FAKE_ZALO_ACCESS_TOKEN);

  const config = loadBotConfig({
    ZALO_APP_ID: FAKE_ZALO_APP_ID,
    ZALO_OA_SECRET: FAKE_ZALO_OA_SECRET,
    ZALO_OA_ACCESS_TOKEN: FAKE_ZALO_ACCESS_TOKEN,
    ZALO_ALERT_USER_IDS: "u1, u2, u1",
    DOS_API_KEY: FAKE_DOS_API_KEY,
    DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
  });
  assert.equal(config.dosLawBaseUrl, DEFAULT_LAW_BASE_URL);
  assert.deepEqual(config.zaloAlertUserIds, ["u1", "u2"]);
  assert.equal(config.dosLegalWebhookPath, "/webhooks/dos-law");

  const realLawClient = await createDosLawClient({
    apiKey: FAKE_DOS_API_KEY,
    baseUrl: DEFAULT_LAW_BASE_URL,
    fetch: mockFetch,
  });
  assert.equal(typeof realLawClient.searchLaws, "function");
  assert.equal(typeof realLawClient.checkEffectiveness, "function");
  assert.equal(typeof realLawClient.verifyCitation, "function");
  assert.equal(typeof realLawClient.searchCaseLawPrecedents, "function");
  assert.equal(typeof realLawClient.getCaseLawPrecedent, "function");
  assert.equal(typeof realLawClient.checkBusinessRisk, "function");
  assert.equal(typeof realLawClient.checkInvoiceVendorRisk, "function");
});

test("edge cases: follow event, guide text, unknown slash, malformed app_id, and fail-closed config", async () => {
  const spy = createSpyZaloSender();
  await handleZaloWebhookEvent(
    { event_name: "follow", follower: { id: "follower_1" } },
    { lawClient: createMockLawClient(), zalo: spy.sender }
  );
  await handleZaloWebhookEvent(makeZaloTextEvent("xin chào bot"), {
    lawClient: createMockLawClient(),
    zalo: spy.sender,
  });
  await handleZaloWebhookEvent(makeZaloTextEvent("/khongtontai abc"), {
    lawClient: createMockLawClient(),
    zalo: spy.sender,
  });
  assert.equal(spy.sent.length, 3);
  assert.ok(spy.sent[0]!.text.includes("/tra"));
  assert.ok(spy.sent[1]!.text.includes("/help"));
  assert.ok(spy.sent[2]!.text.includes("Lệnh không được hỗ trợ"));

  // Non-string payload app_id fails closed cleanly without throwing
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody: "{}",
      headers: { "x-zevent-signature": "mac=" + "a".repeat(64) },
      timestamp: "1765800000000",
      payloadAppId: 12345,
    }).valid,
    false
  );

  // Fail-closed Legal Watch handler when webhookSecret < 16 chars
  const weakSecretServer = createServer(
    createZaloBotServerHandler({
      zaloAppId: FAKE_ZALO_APP_ID,
      zaloOaSecret: FAKE_ZALO_OA_SECRET,
      dosLegalWebhookSecret: "short",
      verifyWebhookSignature,
      lawClient: createMockLawClient(),
      zalo: spy.sender,
      subscribedUserIds: [],
    })
  );
  await new Promise<void>((r) => weakSecretServer.listen(0, "127.0.0.1", r));
  try {
    const port = (weakSecretServer.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(res.status, 401);
  } finally {
    await new Promise<void>((r) => weakSecretServer.close(() => r()));
  }

  assert.throws(() =>
    loadBotConfig({
      ZALO_APP_ID: FAKE_ZALO_APP_ID,
      ZALO_OA_SECRET: FAKE_ZALO_OA_SECRET,
      ZALO_OA_ACCESS_TOKEN: FAKE_ZALO_ACCESS_TOKEN,
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: "too-short",
    })
  );

  // Malformed req.url returns 400 without throwing ERR_INVALID_URL
  let statusSeen = 0;
  let bodySeen = "";
  const malformedReq = {
    method: "GET",
    url: "//:80",
    headers: {},
  } as unknown as Parameters<ReturnType<typeof createZaloBotServerHandler>>[0];
  const mockRes = {
    headersSent: false,
    writableEnded: false,
    writeHead(code: number) {
      statusSeen = code;
      mockRes.headersSent = true;
      return mockRes;
    },
    end(chunk?: string) {
      bodySeen = String(chunk ?? "");
      mockRes.writableEnded = true;
      return mockRes;
    },
  };
  await createZaloBotServerHandler({
    zaloAppId: FAKE_ZALO_APP_ID,
    zaloOaSecret: FAKE_ZALO_OA_SECRET,
    dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
    verifyWebhookSignature,
    lawClient: createMockLawClient(),
    zalo: spy.sender,
    subscribedUserIds: [],
  })(malformedReq, mockRes as unknown as Parameters<ReturnType<typeof createZaloBotServerHandler>>[1]);
  assert.equal(statusSeen, 400);
  assert.ok(bodySeen.includes("bad_request"));

  // Zalo OA client rejects HTTP 200 invalid non-JSON body and classifies permanent -213 errors
  const badZaloClient = createZaloOaClient({
    accessToken: FAKE_ZALO_ACCESS_TOKEN,
    fetchImpl: async () => new Response("invalid-not-json", { status: 200 }),
  });
  await assert.rejects(() => badZaloClient.sendTextMessage("u1", "hi"), /invalid_zalo_response_body/);

  const permanentZaloClient = createZaloOaClient({
    accessToken: FAKE_ZALO_ACCESS_TOKEN,
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: -213, message: "Out of 48h window" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  });
  const permServer = createServer(
    createZaloBotServerHandler({
      zaloAppId: FAKE_ZALO_APP_ID,
      zaloOaSecret: FAKE_ZALO_OA_SECRET,
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      lawClient: createMockLawClient(),
      zalo: permanentZaloClient,
      subscribedUserIds: ["u_expired_48h"],
      nowSeconds: () => 1_765_800_000,
    })
  );
  await new Promise<void>((r) => permServer.listen(0, "127.0.0.1", r));
  try {
    const port = (permServer.address() as AddressInfo).port;
    const permEv: WebhookEvent = {
      event_type: "legal.wiki.stale",
      delivery_id: "01950000-0000-7000-8000-000000000999",
      occurred_at: "2026-12-16T00:00:00Z",
      domains: ["tax"],
    };
    const permBody = JSON.stringify(permEv);
    const permSigned = signWebhookPayload({
      secret: FAKE_LEGAL_WATCH_SECRET,
      rawBody: permBody,
      timestampSec: 1_765_800_000,
      deliveryId: permEv.delivery_id,
    });
    const permRes = await fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...permSigned.headers },
      body: permBody,
    });
    assert.equal(permRes.status, 200);
    const permJson = (await permRes.json()) as { status: string; delivered_count: number };
    assert.equal(permJson.status, "processed");
    assert.equal(permJson.delivered_count, 0);
  } finally {
    await new Promise<void>((r) => permServer.close(() => r()));
  }
});

test("/anle command handles keyword search, slug detail, status badges, verified anle.toaan.gov.vn URL, and statutory disclaimer", async () => {
  // sanitizeAnLeSourceUrl only accepts https://anle.toaan.gov.vn/
  assert.equal(
    sanitizeAnLeSourceUrl("https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND0101"),
    "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND0101"
  );
  assert.equal(sanitizeAnLeSourceUrl("http://anle.toaan.gov.vn/insecure"), null);
  assert.equal(sanitizeAnLeSourceUrl("https://evil.example.com/anle"), null);
  assert.equal(sanitizeAnLeSourceUrl("https://anle.toaan.gov.vn:8443/anle"), null);
  assert.equal(sanitizeAnLeSourceUrl("https://user:pass@anle.toaan.gov.vn/anle"), null);

  // /anle <keyword> calls searchCaseLawPrecedents
  const searchSpy = createSpyZaloSender();
  const searchCalls: Array<{ q?: string; limit?: number }> = [];
  await handleZaloWebhookEvent(makeZaloTextEvent("/anle hợp đồng tín dụng"), {
    lawClient: createMockLawClient({
      async searchCaseLawPrecedents(input) {
        searchCalls.push({ q: input?.q, limit: input?.limit });
        return makeCaseLawSearchOutput({
          total: 2,
          items: [
            makeCaseLawSearchOutput().items[0]!,
            {
              ...makeCaseLawSearchOutput().items[0]!,
              slug: "an-le-so-08-2016-al",
              precedent_number: "08/2016/AL",
              title: "Án lệ về xác định lãi suất trong hợp đồng tín dụng",
              status: "superseded",
              source_url: "https://untrusted.example.com/spoof",
            },
          ],
        });
      },
    }),
    zalo: searchSpy.sender,
  });
  assert.deepEqual(searchCalls, [{ q: "hợp đồng tín dụng", limit: 5 }]);
  const searchText = searchSpy.sent[0]!.text;
  assert.ok(searchText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(searchText.includes("01/2016/AL"));
  assert.ok(searchText.includes("active"));
  assert.ok(searchText.includes("08/2016/AL"));
  assert.ok(searchText.includes("superseded"));
  assert.ok(searchText.includes(ANLE_OFFICIAL_URL_PREFIX));
  assert.ok(!searchText.includes("untrusted.example.com"));
  assert.ok(searchText.includes("Thứ bậc nguồn luật"));

  // /anle <slug> calls getCaseLawPrecedent when input is a valid slug
  const detailSpy = createSpyZaloSender();
  const detailSlugs: string[] = [];
  await handleZaloWebhookEvent(makeZaloTextEvent("/anle an-le-so-01-2016-al"), {
    lawClient: createMockLawClient({
      async getCaseLawPrecedent(slug) {
        detailSlugs.push(slug);
        return makeCaseLawDetail({ status: "revoked" });
      },
    }),
    zalo: detailSpy.sender,
  });
  assert.deepEqual(detailSlugs, ["an-le-so-01-2016-al"]);
  const detailText = detailSpy.sent[0]!.text;
  assert.ok(detailText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(detailText.includes("01/2016/AL"));
  assert.ok(detailText.includes("revoked"));
  assert.ok(detailText.includes("https://anle.toaan.gov.vn/"));
  assert.ok(detailText.includes("Thứ bậc nguồn luật"));

  // /anle <single-ascii-word> falls back to searchCaseLawPrecedents on 404
  const fallbackSpy = createSpyZaloSender();
  const fallbackQueries: string[] = [];
  await handleZaloWebhookEvent(makeZaloTextEvent("/anle thue"), {
    lawClient: createMockLawClient({
      async getCaseLawPrecedent() {
        throw new DosLawApiError("Not found", 404, undefined, "NOT_FOUND");
      },
      async searchCaseLawPrecedents(input) {
        fallbackQueries.push(input?.q ?? "");
        return makeCaseLawSearchOutput();
      },
    }),
    zalo: fallbackSpy.sender,
  });
  assert.deepEqual(fallbackQueries, ["thue"]);
  assert.ok(fallbackSpy.sent[0]!.text.includes("01/2016/AL"));

  // Empty /anle returns usage hint without calling API
  const emptySpy = createSpyZaloSender();
  let called = false;
  await handleZaloWebhookEvent(makeZaloTextEvent("/anle"), {
    lawClient: createMockLawClient({
      searchCaseLawPrecedents: async () => {
        called = true;
        return makeCaseLawSearchOutput();
      },
      getCaseLawPrecedent: async () => {
        called = true;
        return makeCaseLawDetail();
      },
    }),
    zalo: emptySpy.sender,
  });
  assert.equal(called, false);
  assert.ok(emptySpy.sent[0]!.text.includes("Cách dùng /anle"));
});

test("/mst command validates 10 / 10-3 / 12-digit MST and fails closed on invalid MST, HIGH, CRITICAL, and API errors", async () => {
  // Invalid MST fails closed without calling API
  for (const badMst of ["12345", "010123456a", "0101234567-01", "0101234567 extra"]) {
    const spy = createSpyZaloSender();
    let called = false;
    await handleZaloWebhookEvent(makeZaloTextEvent(`/mst ${badMst}`), {
      lawClient: createMockLawClient({
        checkBusinessRisk: async () => {
          called = true;
          return makeBusinessRiskResponse();
        },
      }),
      zalo: spy.sender,
    });
    assert.equal(called, false);
    assert.ok(spy.sent[0]!.text.includes("FAIL-CLOSED"));
  }

  // Valid 10, 10-3, and 12-digit CCCD tax codes succeed
  const seenMsts: string[] = [];
  for (const validMst of ["0101234567", "0101234567-001", "001090012345"]) {
    const spy = createSpyZaloSender();
    await handleZaloWebhookEvent(makeZaloTextEvent(`/mst ${validMst}`), {
      lawClient: createMockLawClient({
        checkBusinessRisk: async (req) => {
          seenMsts.push(req.tax_code);
          return makeBusinessRiskResponse({ tax_code: req.tax_code });
        },
      }),
      zalo: spy.sender,
    });
    assert.ok(spy.sent[0]!.text.includes("ĐẠT (PASS)"));
  }
  assert.deepEqual(seenMsts, ["0101234567", "0101234567-001", "001090012345"]);

  // CRITICAL: tax_status_abnormal fails closed with HOLD
  const critSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(makeZaloTextEvent("/mst 0101234567"), {
    lawClient: createMockLawClient({
      checkBusinessRisk: async () =>
        makeBusinessRiskResponse({
          overall_status: "tax_status_abnormal",
          entity_profile: {
            ...makeBusinessRiskResponse().entity_profile,
            tax_status_code: "06",
            tax_status_verbatim: "NNT không hoạt động tại địa chỉ đã đăng ký",
          },
          confirmed_signals: [
            {
              record_id: "rec-1",
              notice_type: "tax_abandoned_address",
              source_name: "GDT",
              notice_number: "TB-01/2026",
              issuing_authority: "Chi cục Thuế Ba Đình",
              notice_date: "2026-02-01",
              effective_from: "2026-02-01",
              effective_to: null,
              status_summary_verbatim: "Bỏ địa chỉ kinh doanh",
              amount_vnd: null,
              source_url: "https://gdt.gov.vn/notice/1",
              synced_at: "2026-03-01T00:00:00Z",
              match_confidence: "exact_mst",
              is_active: true,
            },
          ],
        }),
    }),
    zalo: critSpy.sender,
  });
  assert.ok(critSpy.sent[0]!.text.includes("CRITICAL"));
  assert.ok(critSpy.sent[0]!.text.includes("FAIL-CLOSED / HOLD"));

  // HIGH: adverse_bulletin_recorded (non-invoice) & degraded status_unverified fail closed
  const highSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(makeZaloTextEvent("/mst 0101234567"), {
    lawClient: createMockLawClient({
      checkBusinessRisk: async () =>
        makeBusinessRiskResponse({
          overall_status: "status_unverified",
          entity_profile: {
            ...makeBusinessRiskResponse().entity_profile,
            tax_status_code: "unknown",
            degraded: true,
          },
        }),
    }),
    zalo: highSpy.sender,
  });
  assert.ok(highSpy.sent[0]!.text.includes("HIGH"));
  assert.ok(highSpy.sent[0]!.text.includes("FAIL-CLOSED / HOLD"));

  // API error fails closed without leaking secrets
  const errSpy = createSpyZaloSender();
  const errRes = await handleZaloWebhookEvent(makeZaloTextEvent("/mst 0101234567"), {
    lawClient: createMockLawClient({
      checkBusinessRisk: async () => {
        throw new DosLawApiError(`Server fail ${FAKE_DOS_API_KEY}`, 503, undefined);
      },
    }),
    zalo: errSpy.sender,
    secrets: [FAKE_DOS_API_KEY],
  });
  assert.equal(errRes.error, true);
  assert.ok(errSpy.sent[0]!.text.includes("HOLD — FAIL-CLOSED"));
  assert.ok(!errSpy.sent[0]!.text.includes(FAKE_DOS_API_KEY));
});

test("/hoadon command parses args, preserves issued_before_notice as PASS, and formats HOLD vs PASS", async () => {
  // Argument parser checks
  assert.deepEqual(parseInvoiceCommandArgs("0101234567 2026-03-15 vat_einvoice 25000000"), {
    ok: true,
    taxCode: "0101234567",
    invoiceDate: "2026-03-15",
    invoiceType: "vat_einvoice",
    invoiceAmountVnd: 25_000_000,
  });
  assert.deepEqual(parseInvoiceCommandArgs("0101234567-001 2026-03-15 gtgt 25.000.000vnd"), {
    ok: true,
    taxCode: "0101234567-001",
    invoiceDate: "2026-03-15",
    invoiceType: "vat_einvoice",
    invoiceAmountVnd: 25_000_000,
  });
  assert.deepEqual(parseInvoiceCommandArgs("001090012345 2026-03-15 10000000"), {
    ok: true,
    taxCode: "001090012345",
    invoiceDate: "2026-03-15",
    invoiceAmountVnd: 10_000_000,
  });
  assert.equal(parseInvoiceCommandArgs("0101234567 2026-02-30").ok, false);
  assert.equal(parseInvoiceCommandArgs("0101234567 2026-03-15 vat_einvoice 1,5").ok, false);
  assert.equal(parseInvoiceCommandArgs("0101234567 2026-03-15 vat_einvoice 2.5").ok, false);
  assert.equal(parseInvoiceCommandArgs("0101234567").ok, false);

  // Invalid MST or date fails closed with CHẶN THANH TOÁN (HOLD) without calling API
  let apiCalled = false;
  const badSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(makeZaloTextEvent("/hoadon badmst 2026-03-15"), {
    lawClient: createMockLawClient({
      checkInvoiceVendorRisk: async () => {
        apiCalled = true;
        return makeInvoiceVendorRiskResponse();
      },
    }),
    zalo: badSpy.sender,
  });
  assert.equal(apiCalled, false);
  assert.ok(badSpy.sent[0]!.text.includes("CHẶN THANH TOÁN (HOLD"));

  // Point-in-time issued_before_notice MUST be preserved as ĐẠT (PASS)
  const beforeSpy = createSpyZaloSender();
  const capturedReqs: CheckInvoiceVendorRiskRequest[] = [];
  await handleZaloWebhookEvent(
    makeZaloTextEvent("/hoadon 0101234567 2025-12-10 vat_einvoice 25000000"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async (req) => {
          capturedReqs.push(req);
          return makeInvoiceVendorRiskResponse({
            tax_code: req.tax_code,
            invoice_date: req.invoice_date,
            temporal_verdict: "issued_before_notice",
            earliest_subsequent_adverse_notice_date: "2026-02-01",
            explanatory_dossier_checklist: [
              {
                item_code: "DOC_01",
                title_vi: "Hợp đồng kinh tế & biên bản giao nhận hàng hóa",
                required_level: "mandatory",
                notes_vi: "Lưu trữ đối chiếu khi cơ quan thuế kiểm tra",
              },
            ],
          });
        },
      }),
      zalo: beforeSpy.sender,
    }
  );
  assert.deepEqual(capturedReqs, [
    {
      tax_code: "0101234567",
      invoice_date: "2025-12-10",
      invoice_type: "vat_einvoice",
      invoice_amount_vnd: 25_000_000,
    },
  ]);
  const beforeText = beforeSpy.sent[0]!.text;
  assert.ok(beforeText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(beforeText.includes("ĐẠT (PASS)"));
  assert.ok(beforeText.includes("issued_before_notice"));
  assert.ok(beforeText.includes("2026-02-01"));
  assert.ok(!beforeText.includes("CHẶN THANH TOÁN (HOLD)"));

  // issued_during_adverse_notice_window -> CHẶN THANH TOÁN (HOLD)
  const holdSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(
    makeZaloTextEvent("/hoadon 0101234567 2026-03-15 pos_cash_register 8000000"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async () =>
          makeInvoiceVendorRiskResponse({
            temporal_verdict: "issued_during_adverse_notice_window",
            triggering_notices: [
              {
                record_id: "rec-inv-1",
                notice_type: "tax_high_risk_invoice",
                source_name: "GDT",
                notice_number: "TB-99/2026",
                issuing_authority: "Cục Thuế TP.HCM",
                notice_date: "2026-01-10",
                effective_from: "2026-01-10",
                effective_to: null,
                status_summary_verbatim: "Thuộc diện rủi ro cao về hóa đơn",
                amount_vnd: null,
                source_url: "https://gdt.gov.vn/notice/99",
                synced_at: "2026-03-01T00:00:00Z",
                match_confidence: "exact_mst",
                is_active: true,
              },
            ],
          }),
      }),
      zalo: holdSpy.sender,
    }
  );
  const holdText = holdSpy.sent[0]!.text;
  assert.ok(holdText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(holdText.includes("CHẶN THANH TOÁN (HOLD)"));
  assert.ok(holdText.includes("TB-99/2026"));

  // API error on /hoadon fails closed with CHẶN THANH TOÁN (HOLD — FAIL-CLOSED)
  const errSpy = createSpyZaloSender();
  const errRes = await handleZaloWebhookEvent(
    makeZaloTextEvent("/hoadon 0101234567 2026-03-15"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async () => {
          throw new TypeError("fetch failed");
        },
      }),
      zalo: errSpy.sender,
    }
  );
  assert.equal(errRes.error, true);
  assert.ok(errSpy.sent[0]!.text.includes("CHẶN THANH TOÁN (HOLD — FAIL-CLOSED)"));

  // /help lists all 8 domain commands within 2000 chars
  const helpSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(makeZaloTextEvent("/help"), {
    lawClient: createMockLawClient(),
    zalo: helpSpy.sender,
  });
  const helpText = helpSpy.sent[0]!.text;
  assert.ok(helpText.length <= ZALO_MAX_MESSAGE_LENGTH);
  for (const cmd of [
    "/tra",
    "/hieuluc",
    "/xacminh",
    "/anle",
    "/mst",
    "/hoadon",
    "/bieumau",
    "/hopdong",
  ]) {
    assert.ok(helpText.includes(cmd), `Expected /help to include ${cmd}`);
  }
});

test("template ID validators, .gov.vn URL sanitizer, and curated .docx path builder enforce strict allowlists", () => {
  // isValidTemplateId & isValidCuratedTemplateId
  assert.equal(isValidTemplateId("proc:1.001526"), true);
  assert.equal(isValidTemplateId("app:nd-168-2025-pl1"), true);
  assert.equal(isValidTemplateId("curated:hop-dong-lao-dong"), true);
  assert.equal(isValidTemplateId("curated:a"), true); // length 9
  assert.equal(isValidTemplateId("curated:"), false);
  assert.equal(isValidTemplateId("curated:UpperCase"), false);
  assert.equal(isValidTemplateId("proc:../etc/passwd"), false);
  assert.equal(isValidTemplateId("proc:abc\ndef"), false);
  assert.equal(isValidTemplateId("đăng ký doanh nghiệp"), false);

  assert.equal(isValidCuratedTemplateId("curated:hop-dong-lao-dong"), true);
  assert.equal(isValidCuratedTemplateId("curated:a"), true);
  assert.equal(
    isValidCuratedTemplateId(`curated:${"a".repeat(120)}`),
    true // length 128
  );
  assert.equal(
    isValidCuratedTemplateId(`curated:${"a".repeat(121)}`),
    false // length 129
  );
  assert.equal(isValidCuratedTemplateId("proc:1.001526"), false);
  assert.equal(isValidCuratedTemplateId("curated:bad_slug"), false);
  assert.equal(isValidCuratedTemplateId("curated:bad--slug"), false);
  assert.equal(isValidCuratedTemplateId("curated:bad\u0000slug"), false);

  // sanitizeOfficialGovDownloadUrl — ALLOWLIST
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/files/mau-01.docx"),
    "https://dichvucong.gov.vn/files/mau-01.docx"
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl(
      "https://thutuc.dichvucong.gov.vn:443/doc.pdf"
    ),
    "https://thutuc.dichvucong.gov.vn/doc.pdf"
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://vbpl.vn/TW/Pages/vbpq.aspx"),
    "https://vbpl.vn/TW/Pages/vbpq.aspx"
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://www.vbpl.vn/files/a.pdf"),
    "https://www.vbpl.vn/files/a.pdf"
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://quochoi.vn/vanban/1.pdf"),
    "https://quochoi.vn/vanban/1.pdf"
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://www.quochoi.vn/vanban/1.pdf"),
    "https://www.quochoi.vn/vanban/1.pdf"
  );

  // sanitizeOfficialGovDownloadUrl — REJECTLIST
  const rejectedGovUrls = [
    "http://dichvucong.gov.vn/files/mau-01.docx", // HTTP not HTTPS
    "https://gov.vn/files/mau-01.docx", // bare gov.vn
    "https://evil-gov.vn/files/mau-01.docx",
    "https://dichvucong.gov.vn.evil.com/files/mau-01.docx",
    "https://fakevbpl.vn/a.pdf",
    "https://myquochoi.vn/a.pdf",
    "https://example.com/file.docx",
    "https://user:pass@dichvucong.gov.vn/file.docx", // userinfo
    "https://user@dichvucong.gov.vn/file.docx", // userinfo
    "https://dichvucong.gov.vn:8443/file.docx", // non-default port
    "https://dichvucong.gov.vn/file name.docx", // whitespace
    "https://dichvucong.gov.vn/file\nname.docx", // control char
    "javascript:alert(1)",
    `https://dichvucong.gov.vn/${"a".repeat(2040)}`, // > 2048 chars
    "",
    null,
    undefined,
  ];
  for (const bad of rejectedGovUrls) {
    assert.equal(
      sanitizeOfficialGovDownloadUrl(bad),
      null,
      `Expected sanitizeOfficialGovDownloadUrl to reject: ${String(bad)}`
    );
  }

  // isValidDocxDownloadPath & buildSafeDocxDownloadUrl
  assert.equal(
    isValidDocxDownloadPath("/v1/law/templates/curated:hop-dong-lao-dong/docx"),
    true
  );
  assert.equal(
    buildSafeDocxDownloadUrl(
      "/v1/law/templates/curated:hop-dong-lao-dong/docx"
    ),
    "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong/docx"
  );
  assert.equal(
    buildSafeDocxDownloadUrl(
      "/v1/law/templates/curated:hop-dong-lao-dong/docx",
      "https://sandbox.dos.ai/v1/law"
    ),
    "https://sandbox.dos.ai/v1/law/templates/curated:hop-dong-lao-dong/docx"
  );

  const rejectedDocxPaths = [
    "/v1/law/templates/proc:1.001526/docx",
    "/v1/law/templates/app:nd-168-2025/docx",
    "https://evil.com/v1/law/templates/curated:hop-dong-lao-dong/docx",
    "//evil.com/v1/law/templates/curated:hop-dong-lao-dong/docx",
    "/v1/law/templates/curated:hop-dong-lao-dong/docx?download=1",
    "/v1/law/templates/curated:hop-dong-lao-dong/docx#top",
    "/v1/law/templates/curated:../other/docx",
    "/v1/law/templates/curated:UPPER/docx",
    "/v1/law/templates/curated:a\nb/docx",
    `/v1/law/templates/curated:${"a".repeat(121)}/docx`,
    "",
    null,
    undefined,
  ];
  for (const badPath of rejectedDocxPaths) {
    assert.equal(
      buildSafeDocxDownloadUrl(badPath),
      null,
      `Expected buildSafeDocxDownloadUrl to reject: ${String(badPath)}`
    );
  }
  assert.equal(
    buildSafeDocxDownloadUrl(
      "/v1/law/templates/curated:hop-dong-lao-dong/docx",
      "https://user:pass@api.dos.ai/v1/law"
    ),
    null
  );
});

test("/bieumau command handles search, proc:/app: detail, .gov.vn URL sanitization, and secret redaction", async () => {
  // Empty args -> usage hint
  const usageSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(makeZaloTextEvent("/bieumau"), {
    lawClient: createMockLawClient(),
    zalo: usageSpy.sender,
  });
  assert.ok(usageSpy.sent[0]!.text.includes("Cách dùng /bieumau"));

  // Keyword search -> calls listTemplates({ q, limit: 5 }) and strips untrusted download_url
  const searchSpy = createSpyZaloSender();
  const capturedListParams: Array<ListTemplatesParams | undefined> = [];
  await handleZaloWebhookEvent(
    makeZaloTextEvent("/bieumau đăng ký doanh nghiệp"),
    {
      lawClient: createMockLawClient({
        listTemplates: async (params) => {
          capturedListParams.push(params);
          return makeTemplatesListResponse({
            items: [
              makeTemplateDetail({
                id: "proc:1.001526",
                form_code: "Phụ lục I-2",
                download_url: "https://dichvucong.gov.vn/mau-i-2.docx",
              }),
              makeTemplateDetail({
                id: "app:untrusted-1",
                title: "Mẫu có liên kết không hợp lệ",
                form_code: "Mẫu X",
                effectiveness_status: "amended",
                download_url: "https://evil.example.com/phishing.docx",
              }),
            ],
            pagination: { page: 1, limit: 5, total_items: 2, total_pages: 1 },
          });
        },
      }),
      zalo: searchSpy.sender,
    }
  );
  assert.deepEqual(capturedListParams, [
    { q: "đăng ký doanh nghiệp", limit: 5 },
  ]);
  const searchText = searchSpy.sent[0]!.text;
  assert.ok(searchText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(searchText.includes("Phụ lục I-2"));
  assert.ok(searchText.includes("Bộ Kế hoạch và Đầu tư"));
  assert.ok(searchText.includes("01/2021/TT-BKHĐT"));
  assert.ok(searchText.includes("https://dichvucong.gov.vn/mau-i-2.docx"));
  assert.ok(!searchText.includes("evil.example.com"));

  // proc:... detail -> calls getTemplate("proc:1.001526") and strips untrusted source_url
  const detailSpy = createSpyZaloSender();
  const capturedIds: string[] = [];
  await handleZaloWebhookEvent(makeZaloTextEvent("/bieumau proc:1.001526"), {
    lawClient: createMockLawClient({
      getTemplate: async (id) => {
        capturedIds.push(id);
        return makeTemplateDetail({
          id,
          download_url: "https://dichvucong.gov.vn/files/phu-luc-i-2.docx",
          source_url: "http://vbpl.vn/insecure-http", // non-HTTPS must be stripped
        });
      },
    }),
    zalo: detailSpy.sender,
  });
  assert.deepEqual(capturedIds, ["proc:1.001526"]);
  const detailText = detailSpy.sent[0]!.text;
  assert.ok(detailText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(detailText.includes("Phụ lục I-2"));
  assert.ok(detailText.includes("Còn hiệu lực"));
  assert.ok(detailText.includes("https://dichvucong.gov.vn/files/phu-luc-i-2.docx"));
  assert.ok(!detailText.includes("insecure-http"));

  // app:... detail -> calls getTemplate("app:nd-168-2025-pl1")
  const appSpy = createSpyZaloSender();
  const capturedAppIds: string[] = [];
  await handleZaloWebhookEvent(
    makeZaloTextEvent("/bieumau app:nd-168-2025-pl1"),
    {
      lawClient: createMockLawClient({
        getTemplate: async (id) => {
          capturedAppIds.push(id);
          return makeTemplateDetail({
            id,
            source_type: "statutory_appendix",
            download_url: null,
            source_url: "https://quochoi.vn/vanban/nd-168-2025.pdf",
          });
        },
      }),
      zalo: appSpy.sender,
    }
  );
  assert.deepEqual(capturedAppIds, ["app:nd-168-2025-pl1"]);
  assert.ok(
    appSpy.sent[0]!.text.includes("https://quochoi.vn/vanban/nd-168-2025.pdf")
  );

  // API error redacts dos_sk_ secret in both reply and onError
  const errSpy = createSpyZaloSender();
  const loggedErrors: string[] = [];
  const errRes = await handleZaloWebhookEvent(
    makeZaloTextEvent("/bieumau proc:1.001526"),
    {
      lawClient: createMockLawClient({
        getTemplate: async () => {
          throw new DosLawApiError(
            `Upstream rejected Bearer ${FAKE_DOS_API_KEY}`,
            418,
            { code: "CUSTOM_ERROR" }
          );
        },
      }),
      zalo: errSpy.sender,
      secrets: [FAKE_DOS_API_KEY],
      onError: (msg) => loggedErrors.push(msg),
    }
  );
  assert.equal(errRes.error, true);
  assert.ok(!errSpy.sent[0]!.text.includes(FAKE_DOS_API_KEY));
  assert.ok(!loggedErrors.join("\n").includes(FAKE_DOS_API_KEY));
});

test("/hopdong command handles curated contract search, curated:<slug> detail, .docx allow/reject, and secret redaction", async () => {
  // Empty args -> usage hint
  const usageSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(makeZaloTextEvent("/hopdong"), {
    lawClient: createMockLawClient(),
    zalo: usageSpy.sender,
  });
  assert.ok(usageSpy.sent[0]!.text.includes("Cách dùng /hopdong"));

  // Keyword search -> calls listTemplates({ q, source_type: "curated_contract", limit: 5 })
  const searchSpy = createSpyZaloSender();
  const capturedListParams: Array<ListTemplatesParams | undefined> = [];
  await handleZaloWebhookEvent(makeZaloTextEvent("/hopdong lao động"), {
    lawClient: createMockLawClient({
      listTemplates: async (params) => {
        capturedListParams.push(params);
        return makeTemplatesListResponse({
          items: [
            makeCuratedContractDetail(),
            makeCuratedContractDetail({
              id: "curated:bad-docx-link",
              title: "Hợp đồng có đường dẫn .docx không hợp lệ",
              docx_download_path: "https://evil.com/steal.docx",
            }),
          ],
          pagination: { page: 1, limit: 5, total_items: 2, total_pages: 1 },
        });
      },
    }),
    lawBaseUrl: "https://api.dos.ai/v1/law",
    zalo: searchSpy.sender,
  });
  assert.deepEqual(capturedListParams, [
    { q: "lao động", source_type: "curated_contract", limit: 5 },
  ]);
  const searchText = searchSpy.sent[0]!.text;
  assert.ok(searchText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(searchText.includes("lao-dong-nhan-su"));
  assert.ok(
    searchText.includes(
      "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong/docx"
    )
  );
  assert.ok(!searchText.includes("evil.com"));

  // Non-curated ID (proc:...) passed to /hopdong -> treated as curated_contract search, NOT getTemplate
  const nonCuratedSpy = createSpyZaloSender();
  let getTemplateCalled = false;
  const nonCuratedListCalls: Array<ListTemplatesParams | undefined> = [];
  await handleZaloWebhookEvent(makeZaloTextEvent("/hopdong proc:1.001526"), {
    lawClient: createMockLawClient({
      getTemplate: async () => {
        getTemplateCalled = true;
        return makeCuratedContractDetail();
      },
      listTemplates: async (params) => {
        nonCuratedListCalls.push(params);
        return makeTemplatesListResponse({
          items: [],
          pagination: { page: 1, limit: 5, total_items: 0, total_pages: 0 },
        });
      },
    }),
    zalo: nonCuratedSpy.sender,
  });
  assert.equal(getTemplateCalled, false);
  assert.deepEqual(nonCuratedListCalls, [
    { q: "proc:1.001526", source_type: "curated_contract", limit: 5 },
  ]);

  // curated:<slug> detail -> calls getTemplate, renders category/language, placeholders, compliance notes, and safe .docx URL
  const detailSpy = createSpyZaloSender();
  const capturedIds: string[] = [];
  await handleZaloWebhookEvent(
    makeZaloTextEvent("/hopdong curated:hop-dong-lao-dong"),
    {
      lawClient: createMockLawClient({
        getTemplate: async (id) => {
          capturedIds.push(id);
          return makeCuratedContractDetail({ id });
        },
      }),
      lawBaseUrl: "https://api.dos.ai/v1/law",
      zalo: detailSpy.sender,
    }
  );
  assert.deepEqual(capturedIds, ["curated:hop-dong-lao-dong"]);
  const detailText = detailSpy.sent[0]!.text;
  assert.ok(detailText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(detailText.includes("lao-dong-nhan-su"));
  assert.ok(detailText.includes("Tiếng Việt (vi)"));
  assert.ok(detailText.includes("TEN_CONG_TY"));
  assert.ok(detailText.includes("Điều 20 BLLĐ 2019"));
  assert.ok(
    detailText.includes(
      "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong/docx"
    )
  );

  // curated:<slug> detail with forged docx_download_path omits download URL
  const forgedSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(
    makeZaloTextEvent("/hopdong curated:hop-dong-lao-dong"),
    {
      lawClient: createMockLawClient({
        getTemplate: async (id) =>
          makeCuratedContractDetail({
            id,
            docx_download_path: "/v1/law/templates/proc:1.001526/docx",
          }),
      }),
      zalo: forgedSpy.sender,
    }
  );
  assert.ok(!forgedSpy.sent[0]!.text.includes("/docx"));

  // API error redacts dos_sk_ secret
  const errSpy = createSpyZaloSender();
  const loggedErrors: string[] = [];
  const errRes = await handleZaloWebhookEvent(
    makeZaloTextEvent("/hopdong curated:hop-dong-lao-dong"),
    {
      lawClient: createMockLawClient({
        getTemplate: async () => {
          throw new DosLawApiError(`Denied key ${FAKE_DOS_API_KEY}`, 418, {
            code: "CUSTOM_ERROR",
          });
        },
      }),
      zalo: errSpy.sender,
      secrets: [FAKE_DOS_API_KEY],
      onError: (msg) => loggedErrors.push(msg),
    }
  );
  assert.equal(errRes.error, true);
  assert.ok(!errSpy.sent[0]!.text.includes(FAKE_DOS_API_KEY));
  assert.ok(!loggedErrors.join("\n").includes(FAKE_DOS_API_KEY));
});

test("parseCatalogCommandArgs trims q, enforces 160-char max, and parses inline filters", () => {
  // Empty input
  const emptyRes = parseCatalogCommandArgs("   ");
  assert.equal(emptyRes.ok, false);
  if (!emptyRes.ok) {
    assert.equal(emptyRes.reason, "empty_args");
  }

  // Trimmed q with exact max length (160)
  const exact160 = "a".repeat(CATALOG_QUERY_MAX_LENGTH);
  const exactRes = parseCatalogCommandArgs(`   ${exact160}   `);
  assert.deepEqual(exactRes, { ok: true, q: exact160 });

  // q > 160 chars rejected
  const over160 = "b".repeat(CATALOG_QUERY_MAX_LENGTH + 1);
  const overRes = parseCatalogCommandArgs(`  ${over160}  `);
  assert.equal(overRes.ok, false);
  if (!overRes.ok) {
    assert.equal(overRes.reason, "query_too_long");
    assert.ok(overRes.detail.includes("160"));
  }

  // Free-text q + inline filters in any position
  const mixedRes = parseCatalogCommandArgs(
    "  domain:Thue  hóa đơn   điện tử  loai:ND  nam:2020 "
  );
  assert.deepEqual(mixedRes, {
    ok: true,
    q: "hóa đơn điện tử",
    domain: "thue",
    doc_type: "nd",
    year: 2020,
  });

  // Inline filters only (no free-text q)
  const filtersOnly = parseCatalogCommandArgs(
    "domain:lao-dong loai:van_ban_hop_nhat nam:2025"
  );
  assert.deepEqual(filtersOnly, {
    ok: true,
    domain: "lao-dong",
    doc_type: "van_ban_hop_nhat",
    year: 2025,
  });

  // Invalid domain, loai, nam
  const badDomain = parseCatalogCommandArgs("domain:../etc hóa đơn");
  assert.equal(badDomain.ok, false);
  if (!badDomain.ok) {
    assert.equal(badDomain.reason, "invalid_domain");
  }

  const badType = parseCatalogCommandArgs("loai:khong_ton_tai hóa đơn");
  assert.equal(badType.ok, false);
  if (!badType.ok) {
    assert.equal(badType.reason, "invalid_doc_type");
  }

  const badYear = parseCatalogCommandArgs("nam:20 hóa đơn");
  assert.equal(badYear.ok, false);
  if (!badYear.ok) {
    assert.equal(badYear.reason, "invalid_year");
  }

  const outOfRangeYear = parseCatalogCommandArgs("nam:1800 hóa đơn");
  assert.equal(outOfRangeYear.ok, false);
  if (!outOfRangeYear.ok) {
    assert.equal(outOfRangeYear.reason, "invalid_year");
  }
});

test("/danhmuc trims q, rejects >160 chars before HTTP call, applies inline filters, and sanitizes URLs", async () => {
  // 1. Empty /danhmuc -> usage hint without calling browseCatalog
  let catalogCalls = 0;
  const emptySpy = createSpyZaloSender();
  const emptyOutcome = await handleZaloWebhookEvent(
    makeZaloTextEvent("/danhmuc"),
    {
      lawClient: createMockLawClient({
        browseCatalog: async () => {
          catalogCalls += 1;
          return makeBrowseCatalogOutput();
        },
      }),
      zalo: emptySpy.sender,
    }
  );
  assert.equal(emptyOutcome.handled, true);
  assert.equal(emptyOutcome.command, "danhmuc");
  assert.equal(catalogCalls, 0);
  assert.ok(emptySpy.sent[0]!.text.includes("Cách dùng /danhmuc"));
  assert.ok(emptySpy.sent[0]!.text.includes("160"));

  // 2. q > 160 chars -> rejected BEFORE HTTP call with clear Vietnamese error
  const tooLongSpy = createSpyZaloSender();
  const tooLongQuery = "x".repeat(161);
  const tooLongOutcome = await handleZaloWebhookEvent(
    makeZaloTextEvent(`/danhmuc ${tooLongQuery}`),
    {
      lawClient: createMockLawClient({
        browseCatalog: async () => {
          catalogCalls += 1;
          return makeBrowseCatalogOutput();
        },
      }),
      zalo: tooLongSpy.sender,
    }
  );
  assert.equal(tooLongOutcome.handled, true);
  assert.equal(catalogCalls, 0);
  assert.ok(tooLongSpy.sent[0]!.text.includes("vượt quá giới hạn"));
  assert.ok(tooLongSpy.sent[0]!.text.includes("160"));

  // 3. Invalid inline filter -> rejected BEFORE HTTP call
  const badFilterSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(
    makeZaloTextEvent("/danhmuc hóa đơn loai:invalid_doc"),
    {
      lawClient: createMockLawClient({
        browseCatalog: async () => {
          catalogCalls += 1;
          return makeBrowseCatalogOutput();
        },
      }),
      zalo: badFilterSpy.sender,
    }
  );
  assert.equal(catalogCalls, 0);
  assert.ok(badFilterSpy.sent[0]!.text.includes("loai:invalid_doc"));

  // 4. Valid q (with surrounding whitespace) + inline filters -> trims q and formats document cleanly
  const capturedParams: Array<BrowseCatalogInput | undefined> = [];
  const okSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(
    makeZaloTextEvent(
      "/danhmuc   hóa đơn điện tử   domain:thue loai:nd nam:2020  "
    ),
    {
      lawClient: createMockLawClient({
        browseCatalog: async (params) => {
          capturedParams.push(params);
          return makeBrowseCatalogOutput({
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
                domains: ["thue"],
                effectiveness_status: "effective",
                official_url:
                  "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
                quality_tier: "gold",
              },
              {
                doc_uri: "vn/tt/2021/78-2021-tt-btc",
                doc_number: "78/2021/TT-BTC",
                title: "Thông tư hướng dẫn thực hiện một số điều của Luật Quản lý thuế",
                doc_type: "tt",
                doc_type_label: "Thông tư",
                issuer: "Bộ Tài chính",
                issued_date: "2021-09-17",
                effective_date: "2022-07-01",
                domains: ["thue"],
                effectiveness_status: "amended",
                official_url: "https://evil.example.com/phishing.pdf",
                quality_tier: "silver",
              },
            ],
            pagination: {
              page: 1,
              limit: 5,
              total_items: 2,
              total_pages: 1,
            },
          });
        },
      }),
      zalo: okSpy.sender,
    }
  );
  assert.deepEqual(capturedParams, [
    {
      q: "hóa đơn điện tử",
      domain: "thue",
      doc_type: "nd",
      year: 2020,
      limit: 5,
    },
  ]);
  const replyText = okSpy.sent[0]!.text;
  assert.ok(replyText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(replyText.includes("123/2020/NĐ-CP"));
  assert.ok(replyText.includes("Nghị định quy định về hóa đơn, chứng từ"));
  assert.ok(replyText.includes("✅ Còn hiệu lực"));
  assert.ok(replyText.includes("🟡 Đã sửa đổi / bổ sung"));
  assert.ok(
    replyText.includes(
      "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371"
    )
  );
  // Unsafe non-gov URL must be stripped
  assert.ok(!replyText.includes("evil.example.com"));
  // Non-degraded response must NOT include degraded banner
  assert.ok(!replyText.includes("DEGRADED"));
  assert.ok(!replyText.includes("Cache-Control: no-store"));
});

test("/danhmuc prepends prominent Vietnamese degraded warning banner when result.degraded === true", async () => {
  // With items
  const degradedSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(
    makeZaloTextEvent("/danhmuc thuế giá trị gia tăng"),
    {
      lawClient: createMockLawClient({
        browseCatalog: async () =>
          makeBrowseCatalogOutput({
            degraded: true,
          }),
      }),
      zalo: degradedSpy.sender,
    }
  );
  const degradedText = degradedSpy.sent[0]!.text;
  assert.ok(degradedText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(
    degradedText.startsWith(CATALOG_DEGRADED_WARNING_BANNER),
    "Degraded warning banner must be visibly prepended at the start of the message"
  );
  assert.ok(degradedText.includes("Cache-Control: no-store"));
  assert.ok(degradedText.includes("partial/fallback"));
  assert.ok(degradedText.includes("123/2020/NĐ-CP"));

  // With 0 items (still prepends degraded warning banner)
  const degradedEmptySpy = createSpyZaloSender();
  await handleZaloWebhookEvent(
    makeZaloTextEvent("/danhmuc không tồn tại"),
    {
      lawClient: createMockLawClient({
        browseCatalog: async () =>
          makeBrowseCatalogOutput({
            items: [],
            pagination: { page: 1, limit: 5, total_items: 0, total_pages: 0 },
            degraded: true,
          }),
      }),
      zalo: degradedEmptySpy.sender,
    }
  );
  const degradedEmptyText = degradedEmptySpy.sent[0]!.text;
  assert.ok(degradedEmptyText.startsWith(CATALOG_DEGRADED_WARNING_BANNER));
  assert.ok(degradedEmptyText.includes("Cache-Control: no-store"));
});

test("/danhmuc separates non-operative VBHN consolidated texts from operative statutes", async () => {
  assert.equal(
    isCatalogItemVbhn({
      doc_uri: "vn/vbhn/2025/04-vbhn-btc",
      doc_number: "04/VBHN-BTC",
      title: "Văn bản hợp nhất Nghị định quy định về hóa đơn, chứng từ",
      doc_type: "vbhn",
      doc_type_label: "Văn bản hợp nhất",
      issuer: "Bộ Tài chính",
      issued_date: "2025-05-10",
      effective_date: null,
      domains: ["thue"],
      effectiveness_status: "effective",
      official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=99999",
      quality_tier: "silver",
    }),
    true
  );

  const vbhnSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(makeZaloTextEvent("/danhmuc hóa đơn"), {
    lawClient: createMockLawClient({
      browseCatalog: async () =>
        makeBrowseCatalogOutput({
          items: [
            {
              doc_uri: "vn/vbhn/2025/04-vbhn-btc",
              doc_number: "04/VBHN-BTC",
              title: "Văn bản hợp nhất Nghị định quy định về hóa đơn, chứng từ",
              doc_type: "vbhn",
              doc_type_label: "Văn bản hợp nhất",
              issuer: "Bộ Tài chính",
              issued_date: "2025-05-10",
              effective_date: null,
              domains: ["thue"],
              effectiveness_status: "effective",
              official_url:
                "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=99999",
              quality_tier: "silver",
            },
            {
              doc_uri: "vn/nd/2020/123-nd-cp",
              doc_number: "123/2020/NĐ-CP",
              title: "Nghị định quy định về hóa đơn, chứng từ",
              doc_type: "nd",
              doc_type_label: "Nghị định",
              issuer: "Chính phủ",
              issued_date: "2020-10-19",
              effective_date: "2022-07-01",
              domains: ["thue"],
              effectiveness_status: "effective",
              official_url:
                "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
              quality_tier: "gold",
            },
          ],
          pagination: { page: 1, limit: 5, total_items: 2, total_pages: 1 },
        }),
    }),
    zalo: vbhnSpy.sender,
  });

  const vbhnText = vbhnSpy.sent[0]!.text;
  assert.ok(vbhnText.length <= ZALO_MAX_MESSAGE_LENGTH);
  // Operative statute appears BEFORE VBHN section
  const operativeIdx = vbhnText.indexOf("123/2020/NĐ-CP");
  const vbhnIdx = vbhnText.indexOf("04/VBHN-BTC");
  assert.ok(operativeIdx >= 0 && vbhnIdx > operativeIdx);
  assert.ok(vbhnText.includes("non-operative"));
  assert.ok(vbhnText.includes(VBHN_NON_OPERATIVE_NOTICE));
  assert.ok(
    vbhnText.includes(
      "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=99999"
    )
  );
});

test("/help, unknown command, and non-slash guide include /danhmuc within Zalo 2000-char limit", async () => {
  const helpText = formatHelpMessage();
  assert.ok(helpText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(
    !helpText.includes("nội dung đã rút gọn"),
    "/help message must fit cleanly under Zalo OA 2000-char limit without truncation"
  );
  assert.ok(helpText.includes("/danhmuc"));

  const unknownSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(makeZaloTextEvent("/khongtontai"), {
    lawClient: createMockLawClient(),
    zalo: unknownSpy.sender,
  });
  assert.ok(unknownSpy.sent[0]!.text.includes("/danhmuc"));

  const guideSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(makeZaloTextEvent("xin chào"), {
    lawClient: createMockLawClient(),
    zalo: guideSpy.sender,
  });
  assert.ok(guideSpy.sent[0]!.text.includes("/danhmuc"));
  assert.ok(guideSpy.sent[0]!.text.includes("/hs"));
  assert.ok(helpText.includes("/hs"));
});

test("/hs parser & URL sanitizer validate 21 regimes, HS normalization, CIF bounds, and reject invalid inputs pre-HTTP", () => {
  assert.equal(HS_TARIFF_REGIMES.length, 21);
  assert.equal(normalizeHsCodeInput("8471.30.20"), "84713020");
  assert.equal(normalizeHsCodeInput("8471 30 20"), "84713020");
  assert.equal(normalizeHsCodeInput("84713020"), "84713020");
  assert.equal(normalizeHsCodeInput("8471"), "8471");
  assert.equal(normalizeHsCodeInput("8471302"), null);
  assert.equal(normalizeHsCodeInput("8471..30"), null);
  assert.equal(normalizeHsCodeInput("../84713020"), null);
  assert.equal(normalizeHsCodeInput("8471\n3020"), null);

  assert.deepEqual(parseHsCommandArgs("laptop"), {
    ok: true,
    mode: "search",
    query: "laptop",
  });
  assert.deepEqual(parseHsCommandArgs("8471.30.20"), {
    ok: true,
    mode: "detail",
    code: "84713020",
  });
  assert.deepEqual(parseHsCommandArgs("84713020 evfta"), {
    ok: true,
    mode: "detail",
    code: "84713020",
    regime: "EVFTA",
  });
  assert.deepEqual(parseHsCommandArgs("84713020 10000 EVFTA"), {
    ok: true,
    mode: "calculate",
    request: {
      hs_code: "84713020",
      cif_value: 10000,
      regime: "EVFTA",
    },
  });
  assert.deepEqual(parseHsCommandArgs("calc 8471.30.20 10,000 EVFTA USD 25500"), {
    ok: true,
    mode: "calculate",
    request: {
      hs_code: "84713020",
      cif_value: 10000,
      regime: "EVFTA",
      currency: "USD",
      exchange_rate_vnd: 25500,
    },
  });
  // vi-VN thousands separators, decimals, spaced HS codes, and leading-number keyword searches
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

  // Invalid inputs fail pre-HTTP
  assert.equal(parseHsCommandArgs("").ok, false);
  assert.equal(parseHsCommandArgs("8471302").ok, false);
  assert.equal(parseHsCommandArgs("../84713020").ok, false);
  assert.equal(parseHsCommandArgs("84713020 10000 FAKE_FTA").ok, false);
  assert.equal(parseHsCommandArgs("84713020 -500 EVFTA").ok, false);
  assert.equal(parseHsCommandArgs("84713020 0 EVFTA").ok, false);
  assert.equal(parseHsCommandArgs("calc 84713020 10000 EVFTA USD").ok, false);
  assert.equal(parseHsCommandArgs("a".repeat(201)).ok, false);

  // Source URL sanitization
  assert.equal(
    sanitizeHsSourceUrl("https://vanban.chinhphu.vn/?docid=208000"),
    "https://vanban.chinhphu.vn/?docid=208000"
  );
  assert.equal(sanitizeHsSourceUrl("http://vanban.chinhphu.vn/doc"), null);
  assert.equal(sanitizeHsSourceUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeHsSourceUrl("https://user:pass@example.com/a"), null);
});

test("/hs offline loopback mock server handles keyword search, 8-digit detail, duty calc, and pre-HTTP invalid input", async () => {
  const seenRequests: Array<{ method: string; url: string; body?: string }> = [];
  const mockApi = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const bodyText = Buffer.concat(chunks).toString("utf8");
    const url = req.url ?? "/";
    seenRequests.push({
      method: req.method ?? "GET",
      url,
      ...(bodyText ? { body: bodyText } : {}),
    });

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
      const payload = JSON.parse(bodyText) as {
        hs_code: string;
        cif_value: number;
        regime?: string;
      };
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
    // 1. Keyword search
    const searchSpy = createSpyZaloSender();
    await handleZaloWebhookEvent(makeZaloTextEvent("/hs laptop"), {
      lawClient,
      zalo: searchSpy.sender,
      secrets: [FAKE_DOS_API_KEY],
    });
    const searchText = searchSpy.sent[0]!.text;
    assert.ok(searchText.length <= ZALO_MAX_MESSAGE_LENGTH);
    assert.ok(searchText.includes("8471.30.20"));
    assert.ok(searchText.includes(LUAT_HS_CODE_URL));
    assert.ok(searchText.includes(HS_TARIFF_DISCLAIMER_TEXT));
    assert.ok(!searchText.includes(FAKE_DOS_API_KEY));

    // 2. 8-digit detail (dotted format normalized)
    const detailSpy = createSpyZaloSender();
    await handleZaloWebhookEvent(makeZaloTextEvent("/hs 8471.30.20"), {
      lawClient,
      zalo: detailSpy.sender,
      secrets: [FAKE_DOS_API_KEY],
    });
    const detailText = detailSpy.sent[0]!.text;
    assert.ok(detailText.length <= ZALO_MAX_MESSAGE_LENGTH);
    assert.ok(detailText.includes("Chi tiết mã HS 8471.30.20"));
    assert.ok(detailText.includes("EVFTA"));
    assert.ok(detailText.includes("EUR.1"));
    assert.ok(detailText.includes(LUAT_HS_CODE_URL));
    assert.ok(detailText.includes(HS_TARIFF_DISCLAIMER_TEXT));

    // 3. Duty calculation
    const calcSpy = createSpyZaloSender();
    await handleZaloWebhookEvent(makeZaloTextEvent("/hs 84713020 10000 EVFTA"), {
      lawClient,
      zalo: calcSpy.sender,
      secrets: [FAKE_DOS_API_KEY],
    });
    const calcText = calcSpy.sent[0]!.text;
    assert.ok(calcText.length <= ZALO_MAX_MESSAGE_LENGTH);
    assert.ok(calcText.includes("Ước tính thuế nhập khẩu"));
    assert.ok(calcText.includes("EVFTA"));
    assert.ok(calcText.includes(LUAT_HS_CODE_URL));
    assert.ok(calcText.includes(HS_TARIFF_DISCLAIMER_TEXT));

    const requestsBeforeInvalid = seenRequests.length;
    assert.equal(requestsBeforeInvalid, 3);
    assert.ok(seenRequests[0]!.url.startsWith("/v1/law/hs-codes?"));
    assert.equal(seenRequests[1]!.url, "/v1/law/hs-codes/84713020");
    assert.equal(seenRequests[2]!.url, "/v1/law/hs-codes/calculate");

    // 4. Invalid inputs MUST NOT trigger any HTTP call
    const invalidSpy = createSpyZaloSender();
    await handleZaloWebhookEvent(makeZaloTextEvent("/hs 84713020 10000 BADFTA"), {
      lawClient,
      zalo: invalidSpy.sender,
    });
    assert.equal(seenRequests.length, requestsBeforeInvalid);
    assert.ok(invalidSpy.sent[0]!.text.includes("không hợp lệ"));
    assert.ok(invalidSpy.sent[0]!.text.includes(HS_TARIFF_DISCLAIMER_TEXT));

    // 5. Missing requested regime shows explicit notice and generic heading for remaining rates
    const missingRegimeSpy = createSpyZaloSender();
    await handleZaloWebhookEvent(makeZaloTextEvent("/hs 84713020 CPTPP"), {
      lawClient,
      zalo: missingRegimeSpy.sender,
    });
    const missingText = missingRegimeSpy.sent[0]!.text;
    assert.ok(missingText.includes("Không có dữ liệu biểu thuế CPTPP"));
    assert.ok(missingText.includes("Biểu thuế hiện có"));
    assert.ok(!missingText.includes("Biểu thuế (CPTPP):"));
  } finally {
    await new Promise<void>((resolve) => mockApi.close(() => resolve()));
  }
});

test("/thutuc validators, DVCQG URL allowlist, and parser reject invalid inputs pre-HTTP", () => {
  assert.equal(isValidProcedureCodeOrSlug("2.002043.H26"), true);
  assert.equal(
    isValidProcedureCodeOrSlug("2-002043-dang-ky-thanh-lap-cong-ty-co-phan"),
    true
  );
  assert.equal(isValidProcedureCodeOrSlug("../etc/passwd"), false);
  assert.equal(isValidProcedureCodeOrSlug("2.002043..1"), false);
  assert.equal(isValidProcedureCodeOrSlug("2.002043/foo"), false);
  assert.equal(isValidProcedureCodeOrSlug("2.002043\\foo"), false);
  assert.equal(isValidProcedureCodeOrSlug("2.002043 foo"), false);
  assert.equal(isValidProcedureCodeOrSlug("..."), false);
  assert.equal(isValidProcedureCodeOrSlug("a".repeat(201)), false);

  assert.equal(
    sanitizeDvcqgSourceUrl(
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26"
    ),
    "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26"
  );
  assert.equal(
    sanitizeDvcqgSourceUrl("http://dichvucong.gov.vn/p/home/test"),
    null
  );
  assert.equal(
    sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn.evil.com/p/home"),
    null
  );
  assert.equal(
    sanitizeDvcqgSourceUrl("https://user:pass@dichvucong.gov.vn/p/home"),
    null
  );
  assert.equal(
    sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn:8443/p/home"),
    null
  );
  assert.equal(sanitizeDvcqgSourceUrl("javascript:alert(1)"), null);

  assert.deepEqual(parseProcedureCommandArgs("đăng ký doanh nghiệp"), {
    ok: true,
    mode: "search",
    params: { q: "đăng ký doanh nghiệp", page_size: 5 },
    displayLabel: "đăng ký doanh nghiệp",
  });
  assert.deepEqual(
    parseProcedureCommandArgs("khai sinh cap:ward toantrinh:true page_size:10"),
    {
      ok: true,
      mode: "search",
      params: { q: "khai sinh", level: "ward", full_process: true, page_size: 10 },
      displayLabel: "khai sinh",
    }
  );
  assert.deepEqual(parseProcedureCommandArgs("2.002043.H26"), {
    ok: true,
    mode: "detail",
    codeOrSlug: "2.002043.H26",
  });
  assert.deepEqual(parseProcedureCommandArgs("2.002043.H26 2026-06-01"), {
    ok: true,
    mode: "detail",
    codeOrSlug: "2.002043.H26",
    asOfDate: "2026-06-01",
  });
  assert.deepEqual(
    parseProcedureCommandArgs(
      "2-002043-dang-ky-thanh-lap-cong-ty-co-phan ngay:2026-06-01"
    ),
    {
      ok: true,
      mode: "detail",
      codeOrSlug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
      asOfDate: "2026-06-01",
    }
  );

  assert.equal(parseProcedureCommandArgs("../etc/passwd").ok, false);
  assert.equal(parseProcedureCommandArgs("2.002043/../../secret").ok, false);
  assert.equal(parseProcedureCommandArgs("2.002043.H26 2026-02-30").ok, false);
  assert.equal(parseProcedureCommandArgs("khai sinh page_size:51").ok, false);
  assert.equal(parseProcedureCommandArgs("khai sinh cap:invalid").ok, false);
  assert.equal(parseProcedureCommandArgs("a".repeat(201)).ok, false);
  assert.equal(parseProcedureCommandArgs("khai sinh\x00").ok, false);

  // Quoted multi-word category, e-visa, and C/O route to search cleanly
  assert.deepEqual(
    parseProcedureCommandArgs(
      'đăng ký linhvuc:"Thành lập doanh nghiệp" cap:province'
    ),
    {
      ok: true,
      mode: "search",
      params: {
        q: "đăng ký",
        category: "Thành lập doanh nghiệp",
        level: "province",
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

  // 5 long items & oversized detail preserve DVCQG link and disclaimer within Zalo 2000-char budget
  const longItems = Array.from({ length: 7 }, (_, i) => ({
    ...makeProcedureSearchResponse().items[0]!,
    id: `proc-${i}`,
    procedure_code: `2.00204${i}.H26`,
    name: `Thủ tục hành chính số ${i + 1} về đăng ký thành lập doanh nghiệp và cấp giấy chứng nhận đầu tư ${"rất dài ".repeat(15)}`,
  }));
  const longSearchText = formatProcedureSearchResult(
    "đăng ký doanh nghiệp",
    makeProcedureSearchResponse({
      items: longItems,
      pagination: { page: 1, page_size: 10, total_items: 7, total_pages: 1 },
    })
  );
  assert.ok(longSearchText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(longSearchText.includes(PROCEDURE_DISCLAIMER_TEXT));
  assert.ok(longSearchText.includes("kết quả khác được rút gọn"));

  const maxDetailText = formatProcedureDetailResult(
    makeProcedureDetail({
      execution_methods: Array.from({ length: 3 }, (_, i) => ({
        submission_method: `Kênh nộp số ${i + 1} qua Cổng DVCQG trực tuyến`,
        processing_time: 5,
        processing_time_unit: "Ngày làm việc",
        description: "Mô tả dài ".repeat(20),
        fees: [
          {
            type: "Lệ phí thẩm định",
            value: 100000,
            currency_name: "VND",
            description: "Miễn lệ phí khi nộp trực tuyến",
          },
        ],
      })),
      execution_cases: [
        {
          name: "Trường hợp 1",
          profile_components: Array.from({ length: 6 }, (_, i) => ({
            profile_component_id: `pc-${i}`,
            code: `C${i}`,
            name: `Thành phần hồ sơ bắt buộc số ${i + 1} ${"chi tiết ".repeat(12)}`,
            original_qty: 1,
            copy_qty: 1,
            required: true,
            attachments: [],
          })),
        },
      ],
    })
  );
  assert.ok(maxDetailText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(maxDetailText.includes("LEGAL-BASIS DRIFT ALERT"));
  assert.ok(maxDetailText.includes("https://dichvucong.gov.vn/"));
  assert.ok(maxDetailText.includes(PROCEDURE_DISCLAIMER_TEXT));
  assert.ok(maxDetailText.includes("Miễn lệ phí khi nộp trực tuyến"));

  const helpText = formatHelpMessage();
  assert.ok(helpText.includes("/thutuc"));
  assert.ok(helpText.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(!helpText.includes("nội dung đã rút gọn"));
});

test("/thutuc offline loopback mock server handles keyword search, code detail with drift alert, URL allowlist, and pre-HTTP rejection", async () => {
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
      res.end(
        JSON.stringify(
          makeProcedureDetail({
            source_url:
              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
          })
        )
      );
      return;
    }

    if (url.startsWith("/v1/law/procedures/1.000999")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          makeProcedureDetail({
            procedure_code: "1.000999",
            slug: "1-000999-test-untrusted-url",
            source_url: "https://evil.example.com/fake-dvcqg",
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
    const searchSpy = createSpyZaloSender();
    await handleZaloWebhookEvent(
      makeZaloTextEvent("/thutuc đăng ký doanh nghiệp"),
      { lawClient, zalo: searchSpy.sender }
    );
    const searchText = searchSpy.sent[0]!.text;
    assert.ok(searchText.length <= ZALO_MAX_MESSAGE_LENGTH);
    assert.ok(searchText.includes("2.002043.H26"));
    assert.ok(searchText.includes("Đăng ký thành lập công ty cổ phần"));
    assert.ok(searchText.includes("https://dichvucong.gov.vn/"));
    assert.ok(searchText.includes("CẢNH BÁO CĂN CỨ PHÁP LÝ"));
    assert.ok(searchText.includes(PROCEDURE_DISCLAIMER_TEXT));

    // 2. Exact code detail with as_of_date & drift alert banner
    const detailSpy = createSpyZaloSender();
    await handleZaloWebhookEvent(
      makeZaloTextEvent("/thutuc 2.002043.H26 2026-06-01"),
      { lawClient, zalo: detailSpy.sender }
    );
    const detailText = detailSpy.sent[0]!.text;
    assert.ok(detailText.length <= ZALO_MAX_MESSAGE_LENGTH);
    assert.ok(detailText.includes("LEGAL-BASIS DRIFT ALERT"));
    assert.ok(detailText.includes("59/2020/QH14"));
    assert.ok(detailText.includes("Giấy đề nghị đăng ký doanh nghiệp"));
    assert.ok(detailText.includes("3 Ngày làm việc"));
    assert.ok(detailText.includes("50.000 VND"));
    assert.ok(detailText.includes("https://dichvucong.gov.vn/"));
    assert.ok(detailText.includes(PROCEDURE_DISCLAIMER_TEXT));
    assert.equal(
      seenRequests[1]!.url,
      "/v1/law/procedures/2.002043.H26?as_of_date=2026-06-01"
    );

    // 3. Untrusted source_url must be suppressed
    const untrustedSpy = createSpyZaloSender();
    await handleZaloWebhookEvent(makeZaloTextEvent("/thutuc 1.000999"), {
      lawClient,
      zalo: untrustedSpy.sender,
    });
    const untrustedText = untrustedSpy.sent[0]!.text;
    assert.ok(!untrustedText.includes("evil.example.com"));

    // 4. Invalid inputs MUST NOT trigger any HTTP call
    const reqsBeforeInvalid = seenRequests.length;
    const invalidSpy = createSpyZaloSender();
    await handleZaloWebhookEvent(makeZaloTextEvent("/thutuc ../admin"), {
      lawClient,
      zalo: invalidSpy.sender,
    });
    await handleZaloWebhookEvent(
      makeZaloTextEvent("/thutuc khai sinh page_size:51"),
      { lawClient, zalo: invalidSpy.sender }
    );
    assert.equal(seenRequests.length, reqsBeforeInvalid);
    assert.ok(invalidSpy.sent[0]!.text.includes("không hợp lệ"));
    assert.ok(invalidSpy.sent[0]!.text.includes(PROCEDURE_DISCLAIMER_TEXT));
  } finally {
    await new Promise<void>((resolve) => mockApi.close(() => resolve()));
  }
});
