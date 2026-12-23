import assert from "node:assert/strict";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import type {
  BrowseCatalogOutput,
  CaseLawPrecedentDetail,
  CaseLawSearchOutput,
  CheckBusinessRiskResponse,
  CheckEffectivenessResponse,
  CheckInvoiceVendorRiskResponse,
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
  isCaseLawSlugInput,
  isCuratedTemplateIdInput,
  isTemplateIdInput,
  isValidProcedureCodeOrSlug,
  normalizeHsCodeInput,
  parseCatalogCommandArgs,
  parseCitationInput,
  parseHsCommandArgs,
  parseInvoiceCommandArgs,
  parseLawCommand,
  parseProcedureCommandArgs,
  redactSecrets,
  validateVietnameseTaxCode,
} from "../src/commands.ts";
import {
  ANLE_HIERARCHY_GUARDRAIL_VI,
  CATALOG_DEGRADED_WARNING_VI,
  CATALOG_VBHN_SEPARATION_NOTICE_VI,
  escapeSlackMrkdwn,
  evaluateBusinessRiskGate,
  evaluateInvoiceRiskGate,
  formatLarkLegalWatchCard,
  formatSlackLegalWatchPayload,
  HS_TARIFF_DISCLAIMER_TEXT,
  isCatalogVbhnItem,
  LUAT_HS_CODE_URL,
  PROCEDURE_DISCLAIMER_TEXT,
  renderLarkCommandCard,
  renderSlackCommandPayload,
  resolveSafeDocxDownloadUrl,
  sanitizeAnleSourceUrl,
  sanitizeDvcqgSourceUrl,
  sanitizeHsSourceUrl,
  sanitizeHttpUrl,
  sanitizeOfficialGovDownloadUrl,
  type LarkInteractiveCardPayload,
  type SlackBlockKitPayload,
} from "../src/format.ts";
import {
  createSlackLarkServerHandler,
  loadBotConfig,
} from "../src/index.ts";
import {
  computeLarkCustomBotSign,
  computeLarkEventSignature,
  createLarkClient,
  verifyLarkWebhookRequest,
  type LarkInteractiveSender,
  type LarkWebhookAlertSender,
} from "../src/lark.ts";
import {
  createDosLawClient,
  DEFAULT_LAW_BASE_URL,
  loadDosLawSdk,
  type LawApiClient,
} from "../src/sdk.ts";
import {
  computeSlackSignature,
  createSlackAlertSender,
  handleSlackSlashCommand,
  isAllowedSlackResponseUrl,
  parseSlackSlashCommand,
  verifySlackSignature,
  type SlackAlertSender,
} from "../src/slack.ts";

const sdk = await loadDosLawSdk();
const DosLawApiError: typeof DosLawApiErrorType = sdk.DosLawApiError;
const { signWebhookPayload, verifyWebhookSignature } = sdk;

const FAKE_DOS_API_KEY = "dos_sk_fake_test_key";
const FAKE_LEGAL_WATCH_SECRET = "whsec_slack_lark_test_secret_12345";
const FAKE_SLACK_SIGNING_SECRET = "slack_signing_secret_test_only_123";
const FAKE_SLACK_BOT_TOKEN = "xoxb-000000000000-test-bot-token";
const FAKE_LARK_VERIFICATION_TOKEN = "lark_verify_token_test_123";
const FAKE_LARK_ENCRYPT_KEY = "lark_encrypt_key_test_123456";
const FAKE_LARK_APP_ID = "cli_test_app_123";
const FAKE_LARK_APP_SECRET = "lark_app_secret_test_123";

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
          "Ký hiệu mẫu số hóa đơn <bảng mẫu> & phụ lục theo Điều 10.",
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

function makeCaseLawDetail(
  overrides?: Partial<CaseLawPrecedentDetail>
): CaseLawPrecedentDetail {
  return {
    id: "01950000-0000-7000-8000-000000000201",
    slug: "an-le-so-25-2018-al",
    precedent_number: "Án lệ số 25/2018/AL",
    title: "Về không phải chịu phạt cọc vì lý do khách quan",
    decision_number: "269/QĐ-CA",
    promulgated_date: "2018-11-06",
    effective_date: "2018-11-06",
    status: "active",
    domain_slug: "dan-su",
    legal_issue:
      "Bên nhận đặt cọc không phải chịu phạt cọc nếu việc không ký kết hợp đồng là do trở ngại khách quan.",
    situation_summary:
      "Các bên ký hợp đồng đặt cọc mua bán nhà nhưng cơ quan có thẩm quyền chậm hoàn tất thủ tục pháp lý.",
    legal_solution:
      "Tòa án xác định bên nhận đặt cọc không có lỗi nên không phải chịu phạt cọc.",
    source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND054901",
    updated_at: "2026-01-10T00:00:00Z",
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    full_text: "Nội dung toàn văn án lệ số 25/2018/AL...",
    legal_bases: [
      {
        id: "basis-1",
        citation_text: "Điều 328 Bộ luật Dân sự 2015",
        doc_uri: "vn/bl/2015/91-2015-qh13",
        node_uri: "vn/bl/2015/91-2015-qh13/art-328",
        linked_doc_title: "Bộ luật Dân sự 2015",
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
    facets: {
      domains: [{ domain_slug: "dan-su", count: 1 }],
      statuses: [{ status: "active", count: 1 }],
      years: [{ year: 2018, count: 1 }],
    },
    ...overrides,
  };
}

function makeBusinessRiskResponse(
  overrides?: Partial<CheckBusinessRiskResponse>
): CheckBusinessRiskResponse {
  return {
    tax_code: "0101234567",
    evaluated_at: "2026-03-20T03:00:00Z",
    entity_profile: {
      entity_kind: "enterprise",
      official_name: "CÔNG TY TNHH THƯƠNG MẠI MẪU",
      official_address: "Quận Hoàn Kiếm, TP. Hà Nội",
      tax_department: "Chi cục Thuế khu vực I",
      tax_status_code: "00",
      tax_status_verbatim: "NNT đang hoạt động (đã được cấp GCN ĐKT)",
      primary_industry: { code: "4651", name: "Bán buôn máy vi tính" },
      industries: [{ code: "4651", name: "Bán buôn máy vi tính" }],
      provider: "casso_idkit",
      degraded: false,
      fetched_at: "2026-03-20T03:00:00Z",
    },
    overall_status: "no_adverse_record",
    confirmed_signals: [],
    upcoming_notices: [],
    fuzzy_candidates: [],
    official_deep_links: {
      gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
      gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
      gdt_public_disclosure: "https://www.gdt.gov.vn/",
      moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
      procurement_violators: "https://muasamcong.mpi.gov.vn/",
      court_judgments_search: "https://congbobanan.toaan.gov.vn/",
    },
    coverage_disclaimers: [
      "Dữ liệu chỉ phản ánh thông báo công khai tại thời điểm đồng bộ.",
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
      regime_label: "Nghị định 70/2025/NĐ-CP & Luật Thuế GTGT 48/2024/QH15",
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
        heading: "Nội dung của hóa đơn",
      },
    ],
    explanatory_dossier_checklist: [
      {
        item_code: "CASHLESS_PAYMENT_PROOF",
        title_vi: "Chứng từ thanh toán không dùng tiền mặt qua ngân hàng",
        required_level: "mandatory",
        notes_vi: "Áp dụng cho hóa đơn từ 5 triệu đồng trở lên từ 01/07/2025.",
      },
    ],
    warnings: [],
    business_risk_summary: makeBusinessRiskResponse(),
    ...overrides,
  };
}

function makeTemplatesListResponse(
  overrides?: Partial<TemplatesListResponse>
): TemplatesListResponse {
  return {
    items: [
      {
        id: "proc:1.001234",
        title: "Giấy đề nghị đăng ký doanh nghiệp Công ty TNHH một thành viên",
        form_code: "Phụ lục I-2",
        source_type: "procedure_attachment",
        domain: "doanh-nghiep",
        issuing_body: "Bộ Kế hoạch và Đầu tư",
        legal_basis_doc_uri: "vn/tt/2021/01-tt-bkHDt",
        legal_basis_doc_number: "01/2021/TT-BKHĐT",
        effectiveness_status: "valid",
        download_url: "https://dichvucong.gov.vn/p/home/dvc-bieu-mau-i-2.docx",
        file_type: "docx",
        reader_node_uri: "vn/tt/2021/01-tt-bkHDt",
        procedure_code: "1.001234",
        updated_at: "2026-01-10T00:00:00Z",
      },
    ],
    pagination: {
      page: 1,
      limit: 5,
      total_items: 1,
      total_pages: 1,
    },
    as_of_date: "2026-03-15",
    filters: {
      q: "đăng ký doanh nghiệp",
      domain: null,
      source_type: "all",
      status: "all",
    },
    available_domains: ["doanh-nghiep", "lao-dong"],
    ...overrides,
  };
}

function makeTemplateDetail(
  overrides?: Partial<TemplateDetail>
): TemplateDetail {
  return {
    id: "proc:1.001234",
    title: "Giấy đề nghị đăng ký doanh nghiệp Công ty TNHH một thành viên",
    form_code: "Phụ lục I-2",
    source_type: "procedure_attachment",
    domain: "doanh-nghiep",
    issuing_body: "Bộ Kế hoạch và Đầu tư",
    legal_basis_doc_uri: "vn/tt/2021/01-tt-bkhdt",
    legal_basis_doc_number: "01/2021/TT-BKHĐT",
    effectiveness_status: "valid",
    download_url: "https://dichvucong.gov.vn/p/home/dvc-bieu-mau-i-2.docx",
    file_type: "docx",
    reader_node_uri: "vn/tt/2021/01-tt-bkhdt",
    procedure_code: "1.001234",
    updated_at: "2026-01-10T00:00:00Z",
    as_of_date: "2026-03-15",
    file_name: "phu-luc-i-2.docx",
    component_name: "Hồ sơ đăng ký doanh nghiệp",
    preview_text:
      "Kính gửi: Phòng Đăng ký kinh doanh tỉnh, thành phố trực thuộc Trung ương.",
    legal_bases: [
      {
        doc_uri: "vn/tt/2021/01-tt-bkhdt",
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
    id: "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han",
    title: "Hợp đồng lao động không xác định thời hạn (BLLĐ 2019)",
    form_code: null,
    source_type: "curated_contract",
    domain: "lao-dong",
    issuing_body: null,
    legal_basis_doc_uri: "vn/luat/2019/45-2019-qh14",
    legal_basis_doc_number: "45/2019/QH14",
    effectiveness_status: "valid",
    download_url: null,
    file_type: "docx",
    reader_node_uri: "vn/luat/2019/45-2019-qh14",
    procedure_code: null,
    language: "vi",
    category: "lao-dong-nhan-su",
    summary:
      "Mẫu hợp đồng lao động không xác định thời hạn tuân thủ Điều 21 Bộ luật Lao động 2019.",
    placeholders: [
      "TEN_CONG_TY",
      "MA_SO_THUE",
      "HO_TEN_NGUOI_LAO_DONG",
      "SO_CCCD",
      "MUC_LUONG_CO_BAN",
      "NGAY_HIEU_LUC",
    ],
    sections: [
      { heading: "Điều 1. Công việc và địa điểm làm việc", clauses: ["1.1", "1.2"] },
      { heading: "Điều 2. Thời hạn hợp đồng và thử việc", clauses: ["2.1"] },
      { heading: "Điều 3. Tiền lương, phụ cấp và BHXH", clauses: ["3.1", "3.2", "3.3"] },
    ],
    curated_legal_bases: [
      {
        doc_uri: "vn/luat/2019/45-2019-qh14",
        doc_number: "45/2019/QH14",
        title: "Bộ luật Lao động 2019",
        articles: "Điều 13, 20, 21",
        verified_in_corpus: true,
      },
    ],
    compliance_notes: [
      "Mức lương không được thấp hơn mức lương tối thiểu vùng hiện hành.",
      "Phải đóng BHXH bắt buộc ngay từ tháng đầu tiên ký hợp đồng từ đủ 01 tháng trở lên.",
    ],
    docx_download_path:
      "/v1/law/templates/curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han/docx",
    updated_at: "2026-03-01T00:00:00Z",
    as_of_date: "2026-03-15",
    file_name: "hop-dong-lao-dong-khong-xac-dinh-thoi-han.docx",
    component_name: null,
    preview_text: null,
    legal_bases: [],
    source_url: null,
    ...overrides,
  };
}

function makeCatalogResponse(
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
        official_url: "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
        quality_tier: "gold",
      },
      {
        doc_uri: "vn/vbhn/2025/04-vbhn-btc",
        doc_number: "04/VBHN-BTC",
        title: "Văn bản hợp nhất Nghị định quy định về hóa đơn, chứng từ",
        doc_type: "vbhn",
        doc_type_label: "Văn bản hợp nhất",
        issuer: "Bộ Tài chính",
        issued_date: "2025-06-10",
        effective_date: null,
        domains: ["thue"],
        effectiveness_status: "effective",
        official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=170000",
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
      total_documents: 25000,
      counts_by_domain: [{ key: "thue", label: "Thuế", count: 2 }],
      counts_by_doc_type: [
        { key: "nd", label: "Nghị định", count: 1 },
        { key: "vbhn", label: "Văn bản hợp nhất", count: 1 },
      ],
    },
    as_of_date: "2026-04-15",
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
    checkEffectiveness:
      partial?.checkEffectiveness ?? (async () => makeEffectivenessResponse()),
    verifyCitation:
      partial?.verifyCitation ?? (async () => makeVerifyCitationResponse()),
    searchCaseLawPrecedents:
      partial?.searchCaseLawPrecedents ?? (async () => makeCaseLawSearchOutput()),
    getCaseLawPrecedent:
      partial?.getCaseLawPrecedent ?? (async () => makeCaseLawDetail()),
    checkBusinessRisk:
      partial?.checkBusinessRisk ?? (async () => makeBusinessRiskResponse()),
    checkInvoiceVendorRisk:
      partial?.checkInvoiceVendorRisk ??
      (async () => makeInvoiceVendorRiskResponse()),
    listTemplates:
      partial?.listTemplates ??
      (async (params) =>
        params?.source_type === "curated_contract"
          ? makeTemplatesListResponse({
              items: [makeCuratedContractDetail()],
              filters: {
                q: params.q ?? null,
                domain: null,
                source_type: "curated_contract",
                status: "all",
              },
            })
          : makeTemplatesListResponse()),
    getTemplate:
      partial?.getTemplate ??
      (async (id) =>
        id.startsWith("curated:")
          ? makeCuratedContractDetail({ id })
          : makeTemplateDetail({ id })),
    browseCatalog:
      partial?.browseCatalog ?? (async () => makeCatalogResponse()),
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
        effectiveness_status: "partially_repealed" as unknown as "amended",
        is_partially_repealed: true,
        drift_alert: true,
        drift_severity: "partially_repealed",
        drift_message: "Bãi bỏ một phần theo Luật mới",
      },
    ],
    attachments: [],
    as_of_date: "2026-06-01",
    content_sha256: "c".repeat(64),
    ...overrides,
  };
}

function encryptLarkPayload(obj: unknown, encryptKey: string): string {
  const key = createHash("sha256").update(encryptKey, "utf8").digest();
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-cbc", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(obj), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, ciphertext]).toString("base64");
}

test("Slack X-Slack-Signature & ±5-min timestamp verification works and fails closed", () => {
  const nowSec = 1_765_800_000;
  const rawBody = new URLSearchParams({
    command: "/luat",
    text: "tra hóa đơn điện tử",
    user_id: "U123",
  }).toString();
  const validSig = computeSlackSignature({
    signingSecret: FAKE_SLACK_SIGNING_SECRET,
    timestamp: nowSec,
    rawBody,
  });

  assert.match(validSig, /^v0=[0-9a-f]{64}$/);
  assert.equal(
    verifySlackSignature({
      signingSecret: FAKE_SLACK_SIGNING_SECRET,
      rawBody,
      headers: {
        "x-slack-signature": validSig,
        "x-slack-request-timestamp": String(nowSec),
      },
      nowSeconds: nowSec + 120,
    }).valid,
    true
  );

  // Tampered body rejected
  assert.equal(
    verifySlackSignature({
      signingSecret: FAKE_SLACK_SIGNING_SECRET,
      rawBody: `${rawBody}&extra=1`,
      headers: {
        "x-slack-signature": validSig,
        "x-slack-request-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );

  // Replay older than 5 minutes (301s) rejected
  const expired = verifySlackSignature({
    signingSecret: FAKE_SLACK_SIGNING_SECRET,
    rawBody,
    headers: {
      "x-slack-signature": validSig,
      "x-slack-request-timestamp": String(nowSec),
    },
    nowSeconds: nowSec + 301,
  });
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, "timestamp_outside_tolerance");

  // Missing signing secret fails closed
  assert.equal(
    verifySlackSignature({
      signingSecret: "",
      rawBody,
      headers: {
        "x-slack-signature": validSig,
        "x-slack-request-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );

  // Duplicate signature header rejected
  assert.equal(
    verifySlackSignature({
      signingSecret: FAKE_SLACK_SIGNING_SECRET,
      rawBody,
      headers: {
        "x-slack-signature": [validSig, validSig],
        "x-slack-request-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );
});

test("Lark verification supports Verification Token, X-Lark-Signature, AES-256-CBC decryption, and fails closed", () => {
  const nowSec = 1_765_800_000;
  const challengePayload = {
    challenge: "challenge_xyz_999",
    token: FAKE_LARK_VERIFICATION_TOKEN,
    type: "url_verification",
  };
  const rawPlain = JSON.stringify(challengePayload);

  // Verification token only mode
  const tokenOk = verifyLarkWebhookRequest({
    verificationToken: FAKE_LARK_VERIFICATION_TOKEN,
    rawBody: rawPlain,
    headers: {},
    nowSeconds: nowSec,
  });
  assert.equal(tokenOk.valid, true);

  const badToken = verifyLarkWebhookRequest({
    verificationToken: FAKE_LARK_VERIFICATION_TOKEN,
    rawBody: JSON.stringify({ ...challengePayload, token: "wrong" }),
    headers: {},
    nowSeconds: nowSec,
  });
  assert.equal(badToken.valid, false);
  assert.equal(badToken.statusCode, 401);

  // Encrypt Key + X-Lark-Signature + AES-256-CBC encrypted body
  const encryptedBody = JSON.stringify({
    encrypt: encryptLarkPayload(challengePayload, FAKE_LARK_ENCRYPT_KEY),
  });
  const nonce = "nonce_abc_123";
  const larkSig = computeLarkEventSignature({
    timestamp: nowSec,
    nonce,
    encryptKey: FAKE_LARK_ENCRYPT_KEY,
    rawBody: encryptedBody,
  });

  const encOk = verifyLarkWebhookRequest({
    verificationToken: FAKE_LARK_VERIFICATION_TOKEN,
    encryptKey: FAKE_LARK_ENCRYPT_KEY,
    rawBody: encryptedBody,
    headers: {
      "x-lark-request-timestamp": String(nowSec),
      "x-lark-request-nonce": nonce,
      "x-lark-signature": larkSig,
    },
    nowSeconds: nowSec + 10,
  });
  assert.equal(encOk.valid, true);
  if (encOk.valid) {
    assert.equal(encOk.payload.challenge, "challenge_xyz_999");
  }

  // Expired Lark timestamp (> 5 min) rejected
  const encExpired = verifyLarkWebhookRequest({
    encryptKey: FAKE_LARK_ENCRYPT_KEY,
    rawBody: encryptedBody,
    headers: {
      "x-lark-request-timestamp": String(nowSec),
      "x-lark-request-nonce": nonce,
      "x-lark-signature": larkSig,
    },
    nowSeconds: nowSec + 305,
  });
  assert.equal(encExpired.valid, false);

  // Fails closed when neither verificationToken nor encryptKey is set
  const noCreds = verifyLarkWebhookRequest({
    rawBody: rawPlain,
    headers: {},
    nowSeconds: nowSec,
  });
  assert.equal(noCreds.valid, false);
  assert.equal(noCreds.statusCode, 401);

  // Encrypted url_verification challenge succeeds WITHOUT X-Lark-Signature headers (Lark setup handshake)
  const encChallengeNoSig = verifyLarkWebhookRequest({
    encryptKey: FAKE_LARK_ENCRYPT_KEY,
    rawBody: encryptedBody,
    headers: {},
    nowSeconds: nowSec,
  });
  assert.equal(encChallengeNoSig.valid, true);
  if (encChallengeNoSig.valid) {
    assert.equal(encChallengeNoSig.payload.challenge, "challenge_xyz_999");
  }

  // Plaintext url_verification without token or signature fails closed when only encryptKey is set
  const plainNoAuth = verifyLarkWebhookRequest({
    encryptKey: FAKE_LARK_ENCRYPT_KEY,
    rawBody: JSON.stringify({ type: "url_verification", challenge: "fake" }),
    headers: {},
    nowSeconds: nowSec,
  });
  assert.equal(plainNoAuth.valid, false);
  assert.equal(plainNoAuth.statusCode, 401);
});

test("command parser, citation parser, escaping, SSRF URL checks, and secret redaction work cleanly", async () => {
  assert.deepEqual(parseLawCommand("tra hóa đơn điện tử"), {
    command: "tra",
    args: "hóa đơn điện tử",
    recognized: true,
  });
  assert.deepEqual(parseLawCommand("@_user_1 /luat hieuluc vn/nd/2020/123-nd-cp 2026-07-01"), {
    command: "hieuluc",
    args: "vn/nd/2020/123-nd-cp 2026-07-01",
    recognized: true,
  });
  assert.deepEqual(
    parseCitationInput("Điều 10 123/2020/NĐ-CP | Hóa đơn phải có chữ ký số", "2026-01-15"),
    {
      claim_text: "Hóa đơn phải có chữ ký số",
      cited_doc_number: "123/2020/NĐ-CP",
      cited_article: "Điều 10",
      as_of_date: "2026-01-15",
    }
  );

  assert.equal(escapeSlackMrkdwn("A < B & C > D"), "A &lt; B &amp; C &gt; D");
  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);
  assert.equal(
    isAllowedSlackResponseUrl("https://hooks.slack.com/commands/T1/B1/abc"),
    "https://hooks.slack.com/commands/T1/B1/abc"
  );
  assert.equal(isAllowedSlackResponseUrl("http://169.254.169.254/latest"), null);

  const parsedSlash = parseSlackSlashCommand(
    "command=%2Fluat&text=tra+thu%E1%BA%BF+GTGT&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2F1"
  );
  assert.equal(parsedSlash.command, "/luat");
  assert.equal(parsedSlash.text, "tra thuế GTGT");

  const leaked = `Bearer ${FAKE_DOS_API_KEY} token=${FAKE_SLACK_BOT_TOKEN} secret=${FAKE_SLACK_SIGNING_SECRET}`;
  const redacted = redactSecrets(leaked, [
    FAKE_DOS_API_KEY,
    FAKE_SLACK_BOT_TOKEN,
    FAKE_SLACK_SIGNING_SECRET,
  ]);
  assert.ok(!redacted.includes(FAKE_DOS_API_KEY));
  assert.ok(!redacted.includes(FAKE_SLACK_BOT_TOKEN));
  assert.ok(!redacted.includes(FAKE_SLACK_SIGNING_SECRET));

  // Verify API error redaction in executeLawCommand
  const logs: string[] = [];
  const errOutcome = await executeLawCommand(parseLawCommand("tra thuế"), {
    lawClient: createMockLawClient({
      searchLaws: async () => {
        throw new DosLawApiError(
          `Failed with ${FAKE_DOS_API_KEY}`,
          403,
          undefined,
          "AI_DISABLED"
        );
      },
    }),
    secrets: [FAKE_DOS_API_KEY],
    onError: (msg) => logs.push(msg),
  });
  assert.equal(errOutcome.kind, "error");
  if (errOutcome.kind === "error") {
    assert.equal(errOutcome.code, "AI_DISABLED");
  }
  assert.ok(!logs[0]!.includes(FAKE_DOS_API_KEY));
});

test("Slack Block Kit and Lark Interactive Card formatters handle all 5 Legal Watch events", () => {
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
      summary: "Nghị định mới quy định về hóa đơn điện tử <mẫu mới>.",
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
    const slack = formatSlackLegalWatchPayload(ev, ev.delivery_id);
    assert.ok(slack.blocks.length >= 3 && slack.blocks.length <= 50);
    assert.equal(slack.blocks[0]!.type, "header");
    assert.ok(JSON.stringify(slack).includes(ev.delivery_id));
    assert.ok(JSON.stringify(slack).includes("https://luat.app"));

    const lark = formatLarkLegalWatchCard(ev, ev.delivery_id);
    assert.equal(lark.msg_type, "interactive");
    assert.ok(lark.card.elements.length >= 3);
    assert.ok(JSON.stringify(lark).includes(ev.delivery_id));
    assert.ok(JSON.stringify(lark).includes("https://luat.app"));
  }

  const slackPublished = JSON.stringify(
    formatSlackLegalWatchPayload(events[0]!, events[0]!.delivery_id)
  );
  assert.ok(slackPublished.includes("&lt;mẫu mới&gt;"));

  const larkImpacted = formatLarkLegalWatchCard(events[4]!, events[4]!.delivery_id);
  assert.equal(larkImpacted.card.header.template, "red");
  assert.ok(JSON.stringify(larkImpacted).includes("123/2020/NĐ-CP"));
  assert.ok(JSON.stringify(larkImpacted).includes("sme, hkd"));
});

test("unified HTTP server handles Slack /luat, Lark challenge/events, Legal Watch replay/dedup/partial-retry, 401, and 413", async () => {
  let nowSec = 1_765_800_000;
  let failLarkOnce = true;

  const slackAlerts: SlackBlockKitPayload[] = [];
  const larkAlerts: LarkInteractiveCardPayload[] = [];
  const larkReplies: Array<{ messageId: string; card: LarkInteractiveCardPayload }> = [];

  const slackAlertSender: SlackAlertSender = {
    async sendBlockKitMessage(payload) {
      slackAlerts.push(payload);
    },
  };
  const larkWebhookSender: LarkWebhookAlertSender = {
    async sendCardAlert(card) {
      if (failLarkOnce) {
        failLarkOnce = false;
        throw new Error("Transient Lark webhook failure");
      }
      larkAlerts.push(card);
    },
  };
  const larkReplySender: LarkInteractiveSender = {
    async replyMessage(messageId, card) {
      larkReplies.push({ messageId, card });
    },
  };

  const handler = createSlackLarkServerHandler({
    dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
    verifyWebhookSignature,
    slackSigningSecret: FAKE_SLACK_SIGNING_SECRET,
    larkVerificationToken: FAKE_LARK_VERIFICATION_TOKEN,
    lawClient: createMockLawClient(),
    slackAlertSender,
    larkReplySender,
    larkWebhookSender,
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
    assert.equal((await fetch(`${base}/nope`, { method: "POST" })).status, 404);
    assert.equal((await fetch(`${base}/slack/commands`, { method: "GET" })).status, 405);

    // 1. Slack /luat commands (invalid signature -> 401, valid /luat tra, /luat hieuluc, /luat xacminh -> 200 Block Kit)
    const slackTraBody = new URLSearchParams({
      command: "/luat",
      text: "tra hóa đơn điện tử",
    }).toString();
    const badSlack = await fetch(`${base}/slack/commands`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-slack-request-timestamp": String(nowSec),
        "x-slack-signature": "v0=" + "0".repeat(64),
      },
      body: slackTraBody,
    });
    assert.equal(badSlack.status, 401);

    for (const [text, expectedSnippet] of [
      ["help", "/luat tra"],
      ["tra hóa đơn điện tử", "123/2020/NĐ-CP"],
      ["hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01", "Còn hiệu lực"],
      ["xacminh Điều 10 123/2020/NĐ-CP", "ĐÃ XÁC MINH"],
    ] as const) {
      const formBody = new URLSearchParams({ command: "/luat", text }).toString();
      const sig = computeSlackSignature({
        signingSecret: FAKE_SLACK_SIGNING_SECRET,
        timestamp: nowSec,
        rawBody: formBody,
      });
      const res = await fetch(`${base}/slack/commands`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-slack-request-timestamp": String(nowSec),
          "x-slack-signature": sig,
        },
        body: formBody,
      });
      assert.equal(res.status, 200);
      const json = (await res.json()) as SlackBlockKitPayload;
      assert.ok(Array.isArray(json.blocks) && json.blocks.length > 0);
      assert.ok(JSON.stringify(json).includes(expectedSnippet), text);
    }

    // 2. Lark url_verification challenge & im.message.receive_v1 event + deduplication
    const badChallenge = await fetch(`${base}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "url_verification",
        token: "wrong_token",
        challenge: "abc",
      }),
    });
    assert.equal(badChallenge.status, 401);

    const okChallenge = await fetch(`${base}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "url_verification",
        token: FAKE_LARK_VERIFICATION_TOKEN,
        challenge: "challenge_999",
      }),
    });
    assert.equal(okChallenge.status, 200);
    assert.deepEqual(await okChallenge.json(), { challenge: "challenge_999" });

    const larkMsgBody = JSON.stringify({
      schema: "2.0",
      header: {
        event_id: "evt_lark_001",
        event_type: "im.message.receive_v1",
        token: FAKE_LARK_VERIFICATION_TOKEN,
      },
      event: {
        sender: { sender_type: "user" },
        message: {
          message_id: "om_msg_1",
          chat_id: "oc_chat_1",
          chat_type: "group",
          message_type: "text",
          mentions: [{ key: "@_user_1" }],
          content: JSON.stringify({
            text: "@_user_1 /xacminh Điều 10 123/2020/NĐ-CP",
          }),
        },
      },
    });
    const larkRes1 = await fetch(`${base}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: larkMsgBody,
    });
    assert.equal(larkRes1.status, 200);
    assert.equal(larkReplies.length, 1);
    assert.equal(larkReplies[0]!.messageId, "om_msg_1");
    assert.ok(JSON.stringify(larkReplies[0]!.card).includes("123/2020/NĐ-CP"));

    // Duplicate event_id ignored idempotently
    const larkResDup = await fetch(`${base}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: larkMsgBody,
    });
    assert.equal(larkResDup.status, 200);
    assert.equal(((await larkResDup.json()) as { status: string }).status, "duplicate");
    assert.equal(larkReplies.length, 1);

    // 3. Oversized payload (> 1 MiB) rejected with 413
    const oversized = JSON.stringify({ padding: "x".repeat(1024 * 1024 + 64) });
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

    // 4. Legal Watch webhook: partial failure retry recovery + idempotency + replay rejection
    const watchEvent: WebhookEvent = {
      event_type: "legal.document.amended",
      delivery_id: "01950000-0000-7000-8000-000000000601",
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

    // Attempt 1: Slack succeeds, Lark fails -> 500
    const watch1 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(watch1.status, 500);
    assert.equal(slackAlerts.length, 1);
    assert.equal(larkAlerts.length, 0);

    // Retry: only Lark receives, Slack is NOT duplicated -> 200 processed
    const watch2 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(watch2.status, 200);
    assert.equal(slackAlerts.length, 1);
    assert.equal(larkAlerts.length, 1);

    // Subsequent retry -> 200 duplicate
    const watch3 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(watch3.status, 200);
    assert.equal(((await watch3.json()) as { status: string }).status, "duplicate");

    // Replay > 5 minutes -> 401 WEBHOOK_REPLAY_EXPIRED
    nowSec += 301;
    const watchExpired = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(watchExpired.status, 401);
    assert.equal(
      ((await watchExpired.json()) as { error: string }).error,
      "WEBHOOK_REPLAY_EXPIRED"
    );
  } finally {
    await new Promise<void>((resolveClose) =>
      server.close(() => resolveClose())
    );
  }
});

test("outbound Slack/Lark clients, custom bot signing, loadBotConfig, and createDosLawClient work offline", async () => {
  const calls: Array<{ url: string; body: string; auth: string | null }> = [];
  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : "";
    const auth = new Headers(init?.headers).get("authorization");
    calls.push({ url, body, auth });

    if (url.endsWith("/tenant_access_token/internal")) {
      return new Response(
        JSON.stringify({ code: 0, tenant_access_token: "t-token-123", expire: 7200 }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url.includes("/im/v1/messages/")) {
      return new Response(JSON.stringify({ code: 0, msg: "ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("mock.lark.local/bot")) {
      return new Response(JSON.stringify({ StatusCode: 0, msg: "ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const slackSender = createSlackAlertSender({
    botToken: FAKE_SLACK_BOT_TOKEN,
    alertChannel: "C012345",
    apiBaseUrl: "https://mock.slack.local/api",
    fetchImpl: mockFetch,
  });
  await slackSender.sendBlockKitMessage({ text: "Alert", blocks: [] });
  assert.equal(calls[0]!.url, "https://mock.slack.local/api/chat.postMessage");
  assert.equal(calls[0]!.auth, `Bearer ${FAKE_SLACK_BOT_TOKEN}`);

  const larkClient = createLarkClient({
    appId: FAKE_LARK_APP_ID,
    appSecret: FAKE_LARK_APP_SECRET,
    apiBaseUrl: "https://mock.lark.local",
    botWebhookUrl: "https://mock.lark.local/bot/hook/123",
    botWebhookSecret: "bot_sec_123",
    fetchImpl: mockFetch,
    nowSeconds: () => 1_765_800_000,
  });

  const sampleCard = formatLarkLegalWatchCard(
    {
      event_type: "legal.wiki.stale",
      delivery_id: "01950000-0000-7000-8000-000000000104",
      occurred_at: "2026-12-10T02:15:00Z",
      domains: ["tax"],
    },
    "01950000-0000-7000-8000-000000000104"
  );
  await larkClient.replyMessage("om_123", sampleCard);
  await larkClient.sendCardAlert(sampleCard);

  const botHookBody = JSON.parse(calls[3]!.body) as {
    timestamp: string;
    sign: string;
    msg_type: string;
  };
  assert.equal(botHookBody.msg_type, "interactive");
  assert.equal(
    botHookBody.sign,
    computeLarkCustomBotSign("1765800000", "bot_sec_123")
  );

  const config = loadBotConfig({
    DOS_API_KEY: FAKE_DOS_API_KEY,
    DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
    SLACK_SIGNING_SECRET: FAKE_SLACK_SIGNING_SECRET,
    LARK_VERIFICATION_TOKEN: FAKE_LARK_VERIFICATION_TOKEN,
  });
  assert.equal(config.dosLawBaseUrl, DEFAULT_LAW_BASE_URL);
  assert.equal(config.slackCommandsPath, "/slack/commands");
  assert.equal(config.larkEventsPath, "/lark/events");
  assert.equal(config.dosLegalWebhookPath, "/webhooks/dos-law");

  assert.throws(() =>
    loadBotConfig({
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      SLACK_SIGNING_SECRET: FAKE_SLACK_SIGNING_SECRET,
    })
  );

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

test("edge cases: async response_url errors, document-scope hieuluc, Lark concurrency/mentions, JSON-token secret redaction, and malformed req.url", async () => {
  const asyncDeliveries: Array<{ url: string; body: string }> = [];
  const asyncErrors: string[] = [];
  let failAsyncOnce = false;
  let apiCalls = 0;

  const asyncHandler = createSlackLarkServerHandler({
    dosLegalWebhookSecret: "short",
    verifyWebhookSignature,
    slackSigningSecret: FAKE_SLACK_SIGNING_SECRET,
    larkVerificationToken: FAKE_LARK_VERIFICATION_TOKEN,
    larkBotOpenId: "ou_bot_self",
    allowLarkUnrepliedPreview: true,
    lawClient: createMockLawClient({
      async searchLaws() {
        apiCalls++;
        return makeEvidencePack();
      },
    }),
    allowArbitrarySlackResponseUrl: true,
    fetchImpl: async (input, init) => {
      asyncDeliveries.push({
        url: String(input),
        body: typeof init?.body === "string" ? init.body : "",
      });
      if (failAsyncOnce) {
        return new Response("expired", { status: 404 });
      }
      return new Response("ok", { status: 200 });
    },
    onError: (msg) => asyncErrors.push(msg),
  });

  const server = createServer(asyncHandler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const nowSec = Math.floor(Date.now() / 1000);

    // Legal Watch fails closed when secret < 16 chars
    const watchRes = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(watchRes.status, 401);

    // Async response_url is enabled by default when response_url is supplied
    const form = new URLSearchParams({
      command: "/luat",
      text: "tra hóa đơn điện tử",
      response_url: "https://mock.slack.local/response/1",
    }).toString();
    const sig = computeSlackSignature({
      signingSecret: FAKE_SLACK_SIGNING_SECRET,
      timestamp: nowSec,
      rawBody: form,
    });
    const ackRes = await fetch(`${base}/slack/commands`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-slack-request-timestamp": String(nowSec),
        "x-slack-signature": sig,
      },
      body: form,
    });
    assert.equal(ackRes.status, 200);
    const ackBody = (await ackRes.json()) as { text: string };
    assert.ok(ackBody.text.includes("Đang tra cứu"));

    await new Promise((r) => setTimeout(r, 25));
    assert.equal(asyncDeliveries.length, 1);
    assert.equal(asyncDeliveries[0]!.url, "https://mock.slack.local/response/1");
    assert.ok(asyncDeliveries[0]!.body.includes("123/2020/NĐ-CP"));

    // Non-2xx response_url delivery triggers onError
    failAsyncOnce = true;
    await fetch(`${base}/slack/commands`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-slack-request-timestamp": String(nowSec),
        "x-slack-signature": sig,
      },
      body: form,
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.ok(asyncErrors.some((e) => e.includes("HTTP 404")));

    // Group message mentioning colleague (not bot) is ignored without calling DOS API
    const beforeCalls = apiCalls;
    const otherMentionRes = await fetch(`${base}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        schema: "2.0",
        header: {
          event_id: "evt_other_mention",
          event_type: "im.message.receive_v1",
          token: FAKE_LARK_VERIFICATION_TOKEN,
        },
        event: {
          sender: { sender_type: "user" },
          message: {
            message_id: "om_colleague",
            chat_type: "group",
            message_type: "text",
            mentions: [{ key: "@_user_1", id: { open_id: "ou_colleague" } }],
            content: JSON.stringify({ text: "@_user_1 chào đồng nghiệp" }),
          },
        },
      }),
    });
    assert.equal(otherMentionRes.status, 200);
    assert.equal(((await otherMentionRes.json()) as { handled: boolean }).handled, false);
    assert.equal(apiCalls, beforeCalls);

    // Lark p2p plain message renders guide card
    const p2pRes = await fetch(`${base}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        schema: "2.0",
        header: {
          event_id: "evt_p2p_1",
          event_type: "im.message.receive_v1",
          token: FAKE_LARK_VERIFICATION_TOKEN,
        },
        event: {
          sender: { sender_type: "user" },
          message: {
            message_id: "om_p2p",
            chat_type: "p2p",
            message_type: "text",
            content: JSON.stringify({ text: "chào bot" }),
          },
        },
      }),
    });
    assert.equal(p2pRes.status, 200);
    const p2pJson = (await p2pRes.json()) as { handled: boolean; command: string };
    assert.equal(p2pJson.handled, true);
    assert.equal(p2pJson.command, "guide");
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }

  // Document-only /luat hieuluc resolves to document URI & not_yet_effective avoids "đang áp dụng"
  let checkedUri = "";
  const docEffOutcome = await executeLawCommand(parseLawCommand("hieuluc 123/2020/NĐ-CP"), {
    lawClient: createMockLawClient({
      async checkEffectiveness(params) {
        checkedUri = params.doc_uri_or_node_uri;
        return makeEffectivenessResponse({
          uri: params.doc_uri_or_node_uri,
          effectiveness_status: "not_yet_effective",
          valid_range: ["2027-01-01", null],
          warnings: ["Văn bản chưa tới ngày có hiệu lực."],
        });
      },
    }),
  });
  assert.equal(checkedUri, "vn/nd/2020/123-nd-cp");
  const larkEffCard = renderLarkCommandCard(docEffOutcome, ["true"]);
  const slackEffPayload = renderSlackCommandPayload(docEffOutcome, ["true"]);
  assert.equal(larkEffCard.card.config.wide_screen_mode, true);
  assert.ok(JSON.stringify(larkEffCard).includes("chưa có ngày hết hiệu lực"));
  assert.ok(!JSON.stringify(larkEffCard).includes("đang áp dụng"));
  assert.ok(JSON.stringify(larkEffCard).includes("chưa tới ngày có hiệu lực"));
  assert.ok(JSON.stringify(slackEffPayload).includes("chưa có ngày hết hiệu lực"));

  // Concurrent Lark event retries coalesce via in_progress without double execution
  let releaseLookup!: () => void;
  const lookupGate = new Promise<void>((resolve) => {
    releaseLookup = resolve;
  });
  let slowSearchCount = 0;
  let larkReplyCount = 0;
  const slowServer = createServer(
    createSlackLarkServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      slackSigningSecret: FAKE_SLACK_SIGNING_SECRET,
      larkVerificationToken: FAKE_LARK_VERIFICATION_TOKEN,
      larkReplySender: {
        async replyMessage() {
          larkReplyCount++;
        },
      },
      lawClient: createMockLawClient({
        async searchLaws() {
          slowSearchCount++;
          await lookupGate;
          return makeEvidencePack();
        },
      }),
    })
  );
  await new Promise<void>((r) => slowServer.listen(0, "127.0.0.1", r));
  try {
    const port = (slowServer.address() as AddressInfo).port;
    const eventPayload = JSON.stringify({
      schema: "2.0",
      header: {
        event_id: "evt_concurrent_1",
        event_type: "im.message.receive_v1",
        token: FAKE_LARK_VERIFICATION_TOKEN,
      },
      event: {
        sender: { sender_type: "user" },
        message: {
          message_id: "om_conc",
          chat_type: "p2p",
          message_type: "text",
          content: JSON.stringify({ text: "/tra thuế" }),
        },
      },
    });
    const req1 = fetch(`http://127.0.0.1:${port}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: eventPayload,
    });
    await new Promise((r) => setTimeout(r, 20));
    const req2 = await fetch(`http://127.0.0.1:${port}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: eventPayload,
    });
    assert.equal(req2.status, 409);
    assert.equal(((await req2.json()) as { status: string }).status, "in_progress");
    releaseLookup();
    assert.equal((await req1).status, 200);
    assert.equal(slowSearchCount, 1);
    assert.equal(larkReplyCount, 1);
  } finally {
    await new Promise<void>((r) => slowServer.close(() => r()));
  }

  // Malformed req.url returns 400 without crashing
  let statusSeen = 0;
  let bodySeen = "";
  const mockMalformedRes = {
    headersSent: false,
    writableEnded: false,
    writeHead(code: number) {
      statusSeen = code;
      mockMalformedRes.headersSent = true;
      return mockMalformedRes;
    },
    end(chunk?: string) {
      bodySeen = String(chunk ?? "");
      mockMalformedRes.writableEnded = true;
      return mockMalformedRes;
    },
  };
  await asyncHandler(
    { method: "GET", url: "//:80", headers: {} } as unknown as Parameters<typeof asyncHandler>[0],
    mockMalformedRes as unknown as Parameters<typeof asyncHandler>[1]
  );
  assert.equal(statusSeen, 400);
  assert.ok(bodySeen.includes("bad_request"));

  // Missing larkReplySender skips im.message.receive_v1 without burning DOS API calls
  let skippedApiCalled = false;
  const noReplyServer = createServer(
    createSlackLarkServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      slackSigningSecret: FAKE_SLACK_SIGNING_SECRET,
      larkVerificationToken: FAKE_LARK_VERIFICATION_TOKEN,
      lawClient: createMockLawClient({
        async searchLaws() {
          skippedApiCalled = true;
          return makeEvidencePack();
        },
      }),
    })
  );
  await new Promise<void>((r) => noReplyServer.listen(0, "127.0.0.1", r));
  try {
    const port = (noReplyServer.address() as AddressInfo).port;
    const skipRes = await fetch(`http://127.0.0.1:${port}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        schema: "2.0",
        header: {
          event_id: "evt_skip_1",
          event_type: "im.message.receive_v1",
          token: FAKE_LARK_VERIFICATION_TOKEN,
        },
        event: {
          sender: { sender_type: "user" },
          message: {
            message_id: "om_skip",
            chat_type: "p2p",
            message_type: "text",
            content: JSON.stringify({ text: "/tra thuế" }),
          },
        },
      }),
    });
    assert.equal(skipRes.status, 200);
    assert.equal(
      ((await skipRes.json()) as { skipped: string }).skipped,
      "lark_reply_sender_not_configured"
    );
    assert.equal(skippedApiCalled, false);
  } finally {
    await new Promise<void>((r) => noReplyServer.close(() => r()));
  }

  // Lark custom bot client rejects non-JSON 200 response & non-JSON 502 token error safely
  const badLarkClient = createLarkClient({
    appId: FAKE_LARK_APP_ID,
    appSecret: FAKE_LARK_APP_SECRET,
    apiBaseUrl: "https://mock.lark.local",
    botWebhookUrl: "https://mock.lark.local/bot/hook/123",
    fetchImpl: async (input) => {
      if (String(input).includes("tenant_access_token")) {
        return new Response("<html>Bad Gateway</html>", { status: 502 });
      }
      return new Response("plain-text-not-json", { status: 200 });
    },
  });
  await assert.rejects(() => badLarkClient.sendCardAlert(larkEffCard), /invalid_lark_response_body/);
  await assert.rejects(() => badLarkClient.replyMessage("om_1", larkEffCard), /HTTP 502/);
});

test("/luat anle supports search & slug detail on Slack Block Kit and Lark Cards with verified anle.toaan.gov.vn link and hierarchy guardrail", async () => {
  assert.equal(isCaseLawSlugInput("an-le-so-25-2018-al"), true);
  assert.equal(isCaseLawSlugInput("tranh chấp hợp đồng"), false);
  assert.equal(isCaseLawSlugInput("thuế"), false);
  assert.equal(
    sanitizeAnleSourceUrl("https://anle.toaan.gov.vn/webcenter/portal/anle/test"),
    "https://anle.toaan.gov.vn/webcenter/portal/anle/test"
  );
  assert.equal(sanitizeAnleSourceUrl("https://evil.example.com/anle"), null);
  assert.equal(sanitizeAnleSourceUrl("http://anle.toaan.gov.vn/insecure"), null);
  assert.equal(sanitizeAnleSourceUrl("https://user@anle.toaan.gov.vn/anle"), null);
  assert.equal(sanitizeAnleSourceUrl("https://anle.toaan.gov.vn:8443/anle"), null);
  assert.equal(sanitizeAnleSourceUrl("javascript:alert(1)"), null);

  let searchedQuery = "";
  let fetchedSlug = "";
  const client = createMockLawClient({
    async searchCaseLawPrecedents(input) {
      searchedQuery = input?.q ?? "";
      return makeCaseLawSearchOutput();
    },
    async getCaseLawPrecedent(slug) {
      fetchedSlug = slug;
      return makeCaseLawDetail({
        slug,
        status: "superseded",
        source_url: "https://untrusted.example.com/spoof",
      });
    },
  });

  // Search query path
  const searchOutcome = await executeLawCommand(
    parseLawCommand("/luat anle tranh chấp hợp đồng đặt cọc"),
    { lawClient: client }
  );
  assert.equal(searchOutcome.kind, "anle_search");
  assert.equal(searchedQuery, "tranh chấp hợp đồng đặt cọc");

  const slackSearch = renderSlackCommandPayload(searchOutcome);
  const larkSearch = renderLarkCommandCard(searchOutcome);
  assert.ok(JSON.stringify(slackSearch).includes("Án lệ số 25/2018/AL"));
  assert.ok(JSON.stringify(slackSearch).includes("https://anle.toaan.gov.vn/"));
  assert.ok(JSON.stringify(slackSearch).includes(ANLE_HIERARCHY_GUARDRAIL_VI));
  assert.ok(JSON.stringify(larkSearch).includes("Án lệ số 25/2018/AL"));
  assert.ok(JSON.stringify(larkSearch).includes("https://anle.toaan.gov.vn/"));
  assert.ok(JSON.stringify(larkSearch).includes(ANLE_HIERARCHY_GUARDRAIL_VI));

  // Slug detail path (untrusted source_url is stripped & falls back to official anle.toaan.gov.vn root)
  const detailOutcome = await executeLawCommand(
    parseLawCommand("/luat anle an-le-so-25-2018-al"),
    { lawClient: client }
  );
  assert.equal(detailOutcome.kind, "anle_detail");
  assert.equal(fetchedSlug, "an-le-so-25-2018-al");

  const slackDetail = renderSlackCommandPayload(detailOutcome);
  const larkDetail = renderLarkCommandCard(detailOutcome);
  assert.ok(JSON.stringify(slackDetail).includes("superseded"));
  assert.ok(!JSON.stringify(slackDetail).includes("untrusted.example.com"));
  assert.ok(JSON.stringify(slackDetail).includes("https://anle.toaan.gov.vn/"));
  assert.ok(JSON.stringify(slackDetail).includes(ANLE_HIERARCHY_GUARDRAIL_VI));
  assert.equal(larkDetail.card.header.template, "orange");
  assert.ok(!JSON.stringify(larkDetail).includes("untrusted.example.com"));
  assert.ok(JSON.stringify(larkDetail).includes("https://anle.toaan.gov.vn/"));
  assert.ok(JSON.stringify(larkDetail).includes(ANLE_HIERARCHY_GUARDRAIL_VI));

  // Hyphenated search term (e.g. covid-19) falls back to searchCaseLawPrecedents on 404
  const fallbackClient = createMockLawClient({
    async getCaseLawPrecedent() {
      throw new DosLawApiError("Not found", 404, undefined, "NOT_FOUND");
    },
    async searchCaseLawPrecedents(input) {
      searchedQuery = input?.q ?? "";
      return makeCaseLawSearchOutput();
    },
  });
  const fallbackOutcome = await executeLawCommand(
    parseLawCommand("/luat anle covid-19"),
    { lawClient: fallbackClient }
  );
  assert.equal(fallbackOutcome.kind, "anle_search");
  assert.equal(searchedQuery, "covid-19");

  // Empty args -> usage
  const usageOutcome = await executeLawCommand(parseLawCommand("/luat anle"), {
    lawClient: client,
  });
  assert.equal(usageOutcome.kind, "usage");
});

test("/luat mst validates 10, 10-3, and 12-digit Vietnamese MSTs and renders PASS vs fail-closed HOLD badges", async () => {
  assert.equal(validateVietnameseTaxCode("0101234567"), "0101234567");
  assert.equal(validateVietnameseTaxCode("0101234567-001"), "0101234567-001");
  assert.equal(validateVietnameseTaxCode("012345678901"), "012345678901");
  assert.equal(validateVietnameseTaxCode("12345"), null);
  assert.equal(validateVietnameseTaxCode("0101234567-01"), null);
  assert.equal(validateVietnameseTaxCode("010123456A"), null);

  let mstCalls = 0;
  const client = createMockLawClient({
    async checkBusinessRisk(req) {
      mstCalls++;
      if (req.tax_code === "0101234567-001") {
        return makeBusinessRiskResponse({
          tax_code: req.tax_code,
          overall_status: "adverse_bulletin_recorded",
          entity_profile: {
            ...makeBusinessRiskResponse().entity_profile,
            entity_kind: "branch",
            tax_status_code: "06",
            tax_status_verbatim: "NNT không hoạt động tại địa chỉ đã đăng ký",
          },
          confirmed_signals: [
            {
              record_id: "01950000-0000-7000-8000-000000000301",
              notice_type: "tax_abandoned_address",
              source_name: "GDT",
              notice_number: "TB-2026-99",
              issuing_authority: "Chi cục Thuế khu vực I",
              notice_date: "2026-02-01",
              effective_from: "2026-02-01",
              effective_to: null,
              status_summary_verbatim: "Bỏ địa chỉ kinh doanh",
              amount_vnd: null,
              source_url: "https://tracuunnt.gdt.gov.vn/",
              synced_at: "2026-03-01T00:00:00Z",
              match_confidence: "exact_mst",
              is_active: true,
            },
          ],
        });
      }
      return makeBusinessRiskResponse({ tax_code: req.tax_code });
    },
  });

  // Invalid MST fails closed before hitting API
  const badMst = await executeLawCommand(parseLawCommand("/luat mst 12345"), {
    lawClient: client,
  });
  assert.equal(badMst.kind, "error");
  assert.equal(mstCalls, 0);
  if (badMst.kind === "error") {
    assert.equal(badMst.code, "INVALID_TAX_CODE");
    assert.ok(badMst.summaryVi.includes("HOLD"));
  }

  // Clean 12-digit CCCD HKD -> PASS
  const passMst = await executeLawCommand(
    parseLawCommand("/luat mst 012345678901"),
    { lawClient: client }
  );
  assert.equal(passMst.kind, "business_risk");
  assert.equal(mstCalls, 1);
  if (passMst.kind === "business_risk") {
    assert.equal(evaluateBusinessRiskGate(passMst.result).decision, "PASS");
  }
  const slackPass = renderSlackCommandPayload(passMst);
  const larkPass = renderLarkCommandCard(passMst);
  assert.ok(slackPass.text.includes("[PASS]"));
  assert.equal(larkPass.card.header.template, "green");

  // Adverse 10-3 branch -> HOLD
  const holdMst = await executeLawCommand(
    parseLawCommand("/luat mst 0101234567-001"),
    { lawClient: client }
  );
  assert.equal(holdMst.kind, "business_risk");
  const slackHold = renderSlackCommandPayload(holdMst);
  const larkHold = renderLarkCommandCard(holdMst);
  assert.ok(slackHold.text.includes("[HOLD]"));
  assert.ok(JSON.stringify(slackHold).includes("TB-2026-99"));
  assert.equal(larkHold.card.header.template, "red");
  assert.ok(JSON.stringify(larkHold).includes("HOLD"));

  // Degraded profile with no_adverse_record still fails closed to HOLD
  const degradedGate = evaluateBusinessRiskGate(
    makeBusinessRiskResponse({
      entity_profile: {
        ...makeBusinessRiskResponse().entity_profile,
        degraded: true,
      },
    })
  );
  assert.equal(degradedGate.decision, "HOLD");
});

test("/luat hoadon preserves issued_before_notice, validates args, enforces fail-closed HOLD, and redacts secrets", async () => {
  const parsedFull = parseInvoiceCommandArgs(
    "0101234567 2026-03-15 vat_einvoice 15,000,000"
  );
  assert.equal(parsedFull.ok, true);
  if (parsedFull.ok) {
    assert.deepEqual(parsedFull.params, {
      tax_code: "0101234567",
      invoice_date: "2026-03-15",
      invoice_type: "vat_einvoice",
      invoice_amount_vnd: 15_000_000,
    });
  }

  const parsedAmountOnly = parseInvoiceCommandArgs("0101234567 2026-03-15 8000000");
  assert.equal(parsedAmountOnly.ok, true);
  if (parsedAmountOnly.ok) {
    assert.equal(parsedAmountOnly.params.invoice_amount_vnd, 8_000_000);
    assert.equal(parsedAmountOnly.params.invoice_type, undefined);
  }

  // Vietnamese thousands separator (e.g. 15.000 and 15.000.000) parsed as integer VND; decimals rejected
  const parsedViShort = parseInvoiceCommandArgs("0101234567 2026-03-15 15.000");
  assert.equal(parsedViShort.ok, true);
  if (parsedViShort.ok) {
    assert.equal(parsedViShort.params.invoice_amount_vnd, 15_000);
  }
  const parsedViFull = parseInvoiceCommandArgs(
    "0101234567 2026-03-15 vat_einvoice 15.000.000"
  );
  assert.equal(parsedViFull.ok, true);
  if (parsedViFull.ok) {
    assert.equal(parsedViFull.params.invoice_amount_vnd, 15_000_000);
  }
  assert.equal(parseInvoiceCommandArgs("0101234567 2026-03-15 15.5").ok, false);

  // Invalid date (Feb 30) and invalid invoice_type fail closed
  assert.equal(parseInvoiceCommandArgs("0101234567 2026-02-30").ok, false);
  assert.equal(
    parseInvoiceCommandArgs("0101234567 2026-03-15 bad_type 1000").ok,
    false
  );

  // Point-in-time issued_before_notice -> PASS with explicit issued_before_notice preserved
  const issuedBeforeResp = makeInvoiceVendorRiskResponse({
    temporal_verdict: "issued_before_notice",
    earliest_subsequent_adverse_notice_date: "2026-04-01",
  });
  assert.equal(evaluateInvoiceRiskGate(issuedBeforeResp).decision, "PASS");

  const issuedBeforeOutcome = await executeLawCommand(
    parseLawCommand("/luat hoadon 0101234567 2026-03-15 vat_einvoice 15000000"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async () => issuedBeforeResp,
      }),
    }
  );
  assert.equal(issuedBeforeOutcome.kind, "invoice_risk");
  const slackBefore = renderSlackCommandPayload(issuedBeforeOutcome);
  const larkBefore = renderLarkCommandCard(issuedBeforeOutcome);
  assert.ok(slackBefore.text.includes("[PASS]"));
  assert.ok(JSON.stringify(slackBefore).includes("issued_before_notice"));
  assert.ok(JSON.stringify(slackBefore).includes("2026-04-01"));
  assert.ok(JSON.stringify(larkBefore).includes("issued_before_notice"));
  assert.equal(larkBefore.card.header.template, "orange");

  // Adverse notice window -> HOLD
  const adverseOutcome = await executeLawCommand(
    parseLawCommand("/luat hoadon 0101234567 2026-04-10"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async () =>
          makeInvoiceVendorRiskResponse({
            invoice_date: "2026-04-10",
            temporal_verdict: "issued_during_adverse_notice_window",
          }),
      }),
    }
  );
  const slackAdverse = renderSlackCommandPayload(adverseOutcome);
  const larkAdverse = renderLarkCommandCard(adverseOutcome);
  assert.ok(slackAdverse.text.includes("[HOLD]"));
  assert.equal(larkAdverse.card.header.template, "red");

  // Pre-2022-07-01 or unapproved Gate 4 regime -> fail-closed HOLD
  assert.equal(
    evaluateInvoiceRiskGate(
      makeInvoiceVendorRiskResponse({ invoice_date: "2022-06-30" })
    ).decision,
    "HOLD"
  );
  assert.equal(
    evaluateInvoiceRiskGate(
      makeInvoiceVendorRiskResponse({
        applicable_regime: {
          regime_label: "Pending",
          gate4_approved: false,
          cashless_threshold_vnd: null,
          cashless_proof_required: null,
        },
      })
    ).decision,
    "HOLD"
  );

  // Unknown future temporal_verdict fails closed to HOLD (allowlist invariant)
  assert.equal(
    evaluateInvoiceRiskGate(
      makeInvoiceVendorRiskResponse({
        temporal_verdict:
          "future_unrecognized_verdict" as CheckInvoiceVendorRiskResponse["temporal_verdict"],
      })
    ).decision,
    "HOLD"
  );

  // EXECUTION_GATE_BLOCKED error fails closed & redacts secrets
  const errLogs: string[] = [];
  const gateErrOutcome = await executeLawCommand(
    parseLawCommand("/luat hoadon 0101234567 2026-03-15"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async () => {
          throw new DosLawApiError(
            `Blocked for ${FAKE_DOS_API_KEY}`,
            422,
            undefined,
            "EXECUTION_GATE_BLOCKED"
          );
        },
      }),
      secrets: [FAKE_DOS_API_KEY],
      onError: (msg) => errLogs.push(msg),
    }
  );
  assert.equal(gateErrOutcome.kind, "error");
  if (gateErrOutcome.kind === "error") {
    assert.equal(gateErrOutcome.code, "EXECUTION_GATE_BLOCKED");
    assert.ok(gateErrOutcome.summaryVi.includes("HOLD"));
  }
  assert.ok(!errLogs[0]!.includes(FAKE_DOS_API_KEY));
  const slackGateErr = renderSlackCommandPayload(gateErrOutcome, [FAKE_DOS_API_KEY]);
  assert.ok(!JSON.stringify(slackGateErr).includes(FAKE_DOS_API_KEY));
});

test("HTTP server routes /luat anle, /luat mst, and /luat hoadon on both Slack and Lark", async () => {
  const nowSec = 1_765_800_000;
  const larkReplies: Array<{ messageId: string; card: LarkInteractiveCardPayload }> = [];

  const server = createServer(
    createSlackLarkServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      slackSigningSecret: FAKE_SLACK_SIGNING_SECRET,
      larkVerificationToken: FAKE_LARK_VERIFICATION_TOKEN,
      lawClient: createMockLawClient(),
      larkReplySender: {
        async replyMessage(messageId, card) {
          larkReplies.push({ messageId, card });
        },
      },
      nowSeconds: () => nowSec,
    })
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    for (const [command, text, snippet] of [
      ["/luat", "anle an-le-so-25-2018-al", "anle.toaan.gov.vn"],
      ["/luat", "mst 0101234567", "[PASS]"],
      ["/luat", "hoadon 0101234567 2026-03-15 vat_einvoice 15000000", "[PASS]"],
      ["/anle", "đặt cọc", "Án lệ số 25/2018/AL"],
      ["/mst", "0101234567", "0101234567"],
      ["/hoadon", "0101234567 2026-03-15", "2026-03-15"],
    ] as const) {
      const formBody = new URLSearchParams({ command, text }).toString();
      const sig = computeSlackSignature({
        signingSecret: FAKE_SLACK_SIGNING_SECRET,
        timestamp: nowSec,
        rawBody: formBody,
      });
      const res = await fetch(`${base}/slack/commands`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-slack-request-timestamp": String(nowSec),
          "x-slack-signature": sig,
        },
        body: formBody,
      });
      assert.equal(res.status, 200);
      const json = (await res.json()) as SlackBlockKitPayload;
      assert.ok(JSON.stringify(json).includes(snippet), `${command} ${text}`);
    }

    for (const [idx, larkText] of [
      "/anle an-le-so-25-2018-al",
      "/mst 0101234567",
      "/hoadon 0101234567 2026-03-15 vat_einvoice 15000000",
    ].entries()) {
      const larkRes = await fetch(`${base}/lark/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          schema: "2.0",
          header: {
            event_id: `evt_new_cmd_${idx}`,
            event_type: "im.message.receive_v1",
            token: FAKE_LARK_VERIFICATION_TOKEN,
          },
          event: {
            sender: { sender_type: "user" },
            message: {
              message_id: `om_new_${idx}`,
              chat_type: "p2p",
              message_type: "text",
              content: JSON.stringify({ text: larkText }),
            },
          },
        }),
      });
      assert.equal(larkRes.status, 200);
    }

    assert.equal(larkReplies.length, 3);
    assert.ok(JSON.stringify(larkReplies[0]!.card).includes("anle.toaan.gov.vn"));
    assert.ok(JSON.stringify(larkReplies[1]!.card).includes("PASS"));
    assert.ok(JSON.stringify(larkReplies[2]!.card).includes("PASS"));
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("template ID validators, official .gov.vn/vbpl.vn/quochoi.vn URL sanitizer, and pinned .docx resolver fail closed", () => {
  // Valid IDs
  assert.equal(isTemplateIdInput("proc:1.001234"), true);
  assert.equal(isTemplateIdInput("app:nd-01-2021_phu-luc-1"), true);
  assert.equal(
    isTemplateIdInput("curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han"),
    true
  );
  assert.equal(isCuratedTemplateIdInput("curated:nda-song-ngu"), true);

  // Invalid IDs
  assert.equal(isTemplateIdInput("đăng ký doanh nghiệp"), false);
  assert.equal(isTemplateIdInput("proc:../etc/passwd"), false);
  assert.equal(isTemplateIdInput("curated:Upper_Case"), false);
  assert.equal(isCuratedTemplateIdInput("curated:"), false);
  assert.equal(isCuratedTemplateIdInput("proc:1.001234"), false);
  assert.equal(isCuratedTemplateIdInput("curated:a\nb"), false);
  assert.equal(isCuratedTemplateIdInput(`curated:${"a".repeat(125)}`), false);

  // Official government URL sanitizer
  assert.equal(
    sanitizeOfficialGovDownloadUrl(
      "https://dichvucong.gov.vn/p/home/dvc-bieu-mau.docx"
    ),
    "https://dichvucong.gov.vn/p/home/dvc-bieu-mau.docx"
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://vbpl.vn/TW/Pages/doc.aspx"),
    "https://vbpl.vn/TW/Pages/doc.aspx"
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://www.quochoi.vn/vanban/1.pdf"),
    "https://www.quochoi.vn/vanban/1.pdf"
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://thuedientu.gdt.gov.vn:443/form.doc"),
    "https://thuedientu.gdt.gov.vn/form.doc"
  );

  // Rejected unverified/malicious URLs
  assert.equal(
    sanitizeOfficialGovDownloadUrl("http://dichvucong.gov.vn/form.docx"),
    null
  );
  assert.equal(sanitizeOfficialGovDownloadUrl("https://gov.vn/form.docx"), null);
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://evil-gov.vn/form.docx"),
    null
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn.evil.com/form.docx"),
    null
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://vbpl.vn.evil.com/doc"),
    null
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://thuvienphapluat.vn/mau.docx"),
    null
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn:8443/form.docx"),
    null
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl(
      "https://user:pass@dichvucong.gov.vn/form.docx"
    ),
    null
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/form\r\n.docx"),
    null
  );
  assert.equal(
    sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/form with space"),
    null
  );
  assert.equal(sanitizeOfficialGovDownloadUrl("javascript:alert(1)"), null);

  // Pinned .docx resolver
  assert.equal(
    resolveSafeDocxDownloadUrl(
      "/v1/law/templates/curated:hop-dong-lao-dong/docx"
    ),
    "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong/docx"
  );
  assert.equal(
    resolveSafeDocxDownloadUrl(
      "/v1/law/templates/curated:nda-song-ngu/docx",
      "https://staging.dos.ai/v1/law"
    ),
    "https://staging.dos.ai/v1/law/templates/curated:nda-song-ngu/docx"
  );
  assert.equal(
    resolveSafeDocxDownloadUrl(
      "https://evil.com/v1/law/templates/curated:nda/docx"
    ),
    null
  );
  assert.equal(
    resolveSafeDocxDownloadUrl(
      "//evil.com/v1/law/templates/curated:nda/docx"
    ),
    null
  );
  assert.equal(
    resolveSafeDocxDownloadUrl(
      "/v1/law/templates/curated:nda/docx?redirect=https://evil.com"
    ),
    null
  );
  assert.equal(
    resolveSafeDocxDownloadUrl("/v1/law/templates/curated:nda/docx#hash"),
    null
  );
  assert.equal(
    resolveSafeDocxDownloadUrl("/v1/law/templates/proc:1.001234/docx"),
    null
  );
  assert.equal(
    resolveSafeDocxDownloadUrl("/v1/law/templates/curated:Upper/docx"),
    null
  );
  assert.equal(
    resolveSafeDocxDownloadUrl(
      "/v1/law/templates/curated:nda/docx",
      "http://api.dos.ai/v1/law"
    ),
    null
  );
  assert.equal(
    resolveSafeDocxDownloadUrl(
      "/v1/law/templates/curated:nda/docx",
      "https://user:pass@api.dos.ai/v1/law"
    ),
    null
  );
});

test("/luat bieumau searches and inspects templates while suppressing unverified external URLs", async () => {
  assert.deepEqual(parseLawCommand("/luat bieumau đăng ký doanh nghiệp"), {
    command: "bieumau",
    args: "đăng ký doanh nghiệp",
    recognized: true,
  });
  assert.deepEqual(parseLawCommand("/bieumau proc:1.001234"), {
    command: "bieumau",
    args: "proc:1.001234",
    recognized: true,
  });

  // Empty args -> usage
  const usageOutcome = await executeLawCommand(parseLawCommand("/luat bieumau"), {
    lawClient: createMockLawClient(),
  });
  assert.deepEqual(usageOutcome, { kind: "usage", command: "bieumau" });
  assert.ok(renderSlackCommandPayload(usageOutcome).text.includes("bieumau"));
  assert.ok(
    JSON.stringify(renderLarkCommandCard(usageOutcome)).includes("/bieumau")
  );

  // Search query with 1 verified gov.vn URL and 1 poisoned evil.com URL
  let capturedQuery: unknown;
  const searchOutcome = await executeLawCommand(
    parseLawCommand("/luat bieumau đăng ký doanh nghiệp"),
    {
      lawClient: createMockLawClient({
        listTemplates: async (params) => {
          capturedQuery = params;
          return makeTemplatesListResponse({
            items: [
              makeTemplateDetail({
                id: "proc:1.001234",
                download_url: "https://dichvucong.gov.vn/files/mau-1.docx",
              }),
              makeTemplateDetail({
                id: "app:2.009999",
                title: "Biểu mẫu có URL không chính thức",
                download_url: "https://evil-phishing.example.com/malware.docx",
              }),
            ],
            pagination: { page: 1, limit: 5, total_items: 2, total_pages: 1 },
          });
        },
      }),
      getTodayIsoDate: () => "2026-03-15",
    }
  );
  assert.deepEqual(capturedQuery, {
    q: "đăng ký doanh nghiệp",
    as_of_date: "2026-03-15",
    limit: 5,
  });
  assert.equal(searchOutcome.kind, "bieumau_search");

  const slackSearch = renderSlackCommandPayload(searchOutcome);
  const larkSearch = renderLarkCommandCard(searchOutcome);
  const slackSearchJson = JSON.stringify(slackSearch);
  const larkSearchJson = JSON.stringify(larkSearch);
  assert.ok(slackSearchJson.includes("https://dichvucong.gov.vn/files/mau-1.docx"));
  assert.ok(larkSearchJson.includes("https://dichvucong.gov.vn/files/mau-1.docx"));
  assert.ok(!slackSearchJson.includes("evil-phishing.example.com"));
  assert.ok(!larkSearchJson.includes("evil-phishing.example.com"));

  // Detail lookup by ID: verified gov.vn + vbpl.vn buttons rendered
  const detailOutcome = await executeLawCommand(
    parseLawCommand("/luat bieumau proc:1.001234"),
    {
      lawClient: createMockLawClient(),
      getTodayIsoDate: () => "2026-03-15",
    }
  );
  assert.equal(detailOutcome.kind, "bieumau_detail");
  const slackDetail = renderSlackCommandPayload(detailOutcome);
  const larkDetail = renderLarkCommandCard(detailOutcome);
  const slackActionBlock = slackDetail.blocks.find((b) => b.type === "actions");
  assert.ok(slackActionBlock && slackActionBlock.type === "actions");
  assert.ok(
    slackActionBlock.elements.some(
      (btn) =>
        btn.url === "https://dichvucong.gov.vn/p/home/dvc-bieu-mau-i-2.docx"
    )
  );
  assert.ok(
    slackActionBlock.elements.some(
      (btn) =>
        btn.url === "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=147000"
    )
  );
  const larkActionBlock = larkDetail.card.elements.find(
    (e) => e.tag === "action"
  );
  assert.ok(larkActionBlock && larkActionBlock.tag === "action");
  assert.ok(
    larkActionBlock.actions.some(
      (btn) =>
        btn.url === "https://dichvucong.gov.vn/p/home/dvc-bieu-mau-i-2.docx"
    )
  );

  // Detail lookup with unverified external URLs -> NO clickable buttons emitted for them
  const unverifiedDetailOutcome = await executeLawCommand(
    parseLawCommand("/luat bieumau app:unsafe-1"),
    {
      lawClient: createMockLawClient({
        getTemplate: async () =>
          makeTemplateDetail({
            id: "app:unsafe-1",
            download_url: "https://untrusted.example.com/steal.docx",
            source_url: "http://dichvucong.gov.vn/downgraded.html",
            summary: `Leaked key ${FAKE_DOS_API_KEY}`,
          }),
      }),
      secrets: [FAKE_DOS_API_KEY],
    }
  );
  const slackUnverified = renderSlackCommandPayload(unverifiedDetailOutcome, [
    FAKE_DOS_API_KEY,
  ]);
  const larkUnverified = renderLarkCommandCard(unverifiedDetailOutcome, [
    FAKE_DOS_API_KEY,
  ]);
  const slackUnverifiedJson = JSON.stringify(slackUnverified);
  const larkUnverifiedJson = JSON.stringify(larkUnverified);
  assert.ok(!slackUnverifiedJson.includes("untrusted.example.com"));
  assert.ok(!larkUnverifiedJson.includes("untrusted.example.com"));
  assert.ok(!slackUnverifiedJson.includes("http://dichvucong.gov.vn"));
  assert.ok(!larkUnverifiedJson.includes("http://dichvucong.gov.vn"));
  assert.ok(!slackUnverifiedJson.includes(FAKE_DOS_API_KEY));
  assert.ok(!larkUnverifiedJson.includes(FAKE_DOS_API_KEY));
  assert.ok(slackUnverifiedJson.includes("dos_sk_[REDACTED]"));
  assert.ok(larkUnverifiedJson.includes("dos_sk_[REDACTED]"));
});

test("/luat hopdong searches curated_contract, displays placeholders & compliance notes, and guards .docx buttons", async () => {
  // Empty args -> usage
  const usageOutcome = await executeLawCommand(parseLawCommand("/luat hopdong"), {
    lawClient: createMockLawClient(),
  });
  assert.deepEqual(usageOutcome, { kind: "usage", command: "hopdong" });

  // Search query routes with source_type=curated_contract
  let capturedListParams: unknown;
  const searchOutcome = await executeLawCommand(
    parseLawCommand("/luat hopdong lao động"),
    {
      lawClient: createMockLawClient({
        listTemplates: async (params) => {
          capturedListParams = params;
          return makeTemplatesListResponse({
            items: [makeCuratedContractDetail()],
            filters: {
              q: "lao động",
              domain: null,
              source_type: "curated_contract",
              status: "all",
            },
          });
        },
      }),
      getTodayIsoDate: () => "2026-03-15",
    }
  );
  assert.deepEqual(capturedListParams, {
    q: "lao động",
    source_type: "curated_contract",
    as_of_date: "2026-03-15",
    limit: 5,
  });
  assert.equal(searchOutcome.kind, "hopdong_search");

  const slackSearchJson = JSON.stringify(
    renderSlackCommandPayload(searchOutcome)
  );
  const larkSearchJson = JSON.stringify(renderLarkCommandCard(searchOutcome));
  assert.ok(slackSearchJson.includes("TEN_CONG_TY"));
  assert.ok(larkSearchJson.includes("TEN_CONG_TY"));
  assert.ok(
    slackSearchJson.includes(
      "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han/docx"
    )
  );
  assert.ok(
    larkSearchJson.includes(
      "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han/docx"
    )
  );

  // Non-curated ID passed to /luat hopdong stays on curated_contract search (never calls getTemplate)
  let getTemplateCalled = false;
  const nonCuratedOutcome = await executeLawCommand(
    parseLawCommand("/luat hopdong proc:1.001234"),
    {
      lawClient: createMockLawClient({
        getTemplate: async () => {
          getTemplateCalled = true;
          return makeTemplateDetail();
        },
      }),
    }
  );
  assert.equal(getTemplateCalled, false);
  assert.equal(nonCuratedOutcome.kind, "hopdong_search");

  // Curated slug detail renders placeholders, compliance notes, and safe .docx download button
  const detailOutcome = await executeLawCommand(
    parseLawCommand(
      "/luat hopdong curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han"
    ),
    {
      lawClient: createMockLawClient(),
      getTodayIsoDate: () => "2026-03-15",
    }
  );
  assert.equal(detailOutcome.kind, "hopdong_detail");

  const slackDetail = renderSlackCommandPayload(detailOutcome, [], {
    pinnedApiOrigin: "https://api.dos.ai/v1/law",
  });
  const larkDetail = renderLarkCommandCard(detailOutcome, [], {
    pinnedApiOrigin: "https://api.dos.ai/v1/law",
  });
  const slackDetailJson = JSON.stringify(slackDetail);
  const larkDetailJson = JSON.stringify(larkDetail);
  assert.ok(slackDetailJson.includes("HO_TEN_NGUOI_LAO_DONG"));
  assert.ok(slackDetailJson.includes("BHXH bắt buộc"));
  assert.ok(larkDetailJson.includes("HO_TEN_NGUOI_LAO_DONG"));
  assert.ok(larkDetailJson.includes("BHXH bắt buộc"));

  const slackActions = slackDetail.blocks.find((b) => b.type === "actions");
  assert.ok(slackActions && slackActions.type === "actions");
  assert.equal(
    slackActions.elements[0]?.url,
    "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han/docx"
  );
  const larkActions = larkDetail.card.elements.find((e) => e.tag === "action");
  assert.ok(larkActions && larkActions.tag === "action");
  assert.equal(
    larkActions.actions[0]?.url,
    "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han/docx"
  );

  // Poisoned docx_download_path -> NO .docx download button rendered
  const poisonedOutcome = await executeLawCommand(
    parseLawCommand("/luat hopdong curated:hop-dong-thu-nghiem"),
    {
      lawClient: createMockLawClient({
        getTemplate: async () =>
          makeCuratedContractDetail({
            id: "curated:hop-dong-thu-nghiem",
            docx_download_path:
              "/v1/law/templates/curated:hop-dong-thu-nghiem/docx?redirect=https://evil.com",
          }),
      }),
    }
  );
  const slackPoisoned = renderSlackCommandPayload(poisonedOutcome);
  const larkPoisoned = renderLarkCommandCard(poisonedOutcome);
  assert.ok(!JSON.stringify(slackPoisoned).includes("/docx"));
  assert.ok(!JSON.stringify(larkPoisoned).includes("/docx"));
  assert.ok(!JSON.stringify(slackPoisoned).includes("evil.com"));
  assert.ok(!JSON.stringify(larkPoisoned).includes("evil.com"));
});

test("HTTP server routes /luat bieumau, /luat hopdong, and updated /luat help on both Slack and Lark", async () => {
  const nowSec = 1_765_800_700;
  const larkReplies: Array<{ messageId: string; card: LarkInteractiveCardPayload }> =
    [];

  const server = createServer(
    createSlackLarkServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      slackSigningSecret: FAKE_SLACK_SIGNING_SECRET,
      larkVerificationToken: FAKE_LARK_VERIFICATION_TOKEN,
      useSlackResponseUrl: false,
      pinnedApiOrigin: DEFAULT_LAW_BASE_URL,
      lawClient: createMockLawClient(),
      larkReplySender: {
        async replyMessage(messageId, card) {
          larkReplies.push({ messageId, card });
        },
      },
      nowSeconds: () => nowSec,
    })
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    for (const [command, text, snippet] of [
      ["/luat", "help", "/luat hopdong"],
      ["/luat", "bieumau đăng ký doanh nghiệp", "dichvucong.gov.vn"],
      ["/luat", "bieumau proc:1.001234", "vbpl.vn"],
      [
        "/luat",
        "hopdong curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han",
        "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han/docx",
      ],
      ["/bieumau", "proc:1.001234", "01/2021/TT-BKHĐT"],
      ["/hopdong", "lao động", "TEN_CONG_TY"],
    ] as const) {
      const formBody = new URLSearchParams({ command, text }).toString();
      const sig = computeSlackSignature({
        signingSecret: FAKE_SLACK_SIGNING_SECRET,
        timestamp: nowSec,
        rawBody: formBody,
      });
      const res = await fetch(`${base}/slack/commands`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-slack-request-timestamp": String(nowSec),
          "x-slack-signature": sig,
        },
        body: formBody,
      });
      assert.equal(res.status, 200);
      const json = (await res.json()) as SlackBlockKitPayload;
      assert.ok(JSON.stringify(json).includes(snippet), `${command} ${text}`);
    }

    for (const [idx, larkText] of [
      "/help",
      "/bieumau proc:1.001234",
      "/hopdong curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han",
    ].entries()) {
      const larkRes = await fetch(`${base}/lark/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          schema: "2.0",
          header: {
            event_id: `evt_tpl_cmd_${idx}`,
            event_type: "im.message.receive_v1",
            token: FAKE_LARK_VERIFICATION_TOKEN,
          },
          event: {
            sender: { sender_type: "user" },
            message: {
              message_id: `om_tpl_${idx}`,
              chat_type: "p2p",
              message_type: "text",
              content: JSON.stringify({ text: larkText }),
            },
          },
        }),
      });
      assert.equal(larkRes.status, 200);
    }

    assert.equal(larkReplies.length, 3);
    assert.ok(JSON.stringify(larkReplies[0]!.card).includes("/bieumau"));
    assert.ok(JSON.stringify(larkReplies[0]!.card).includes("/hopdong"));
    assert.ok(JSON.stringify(larkReplies[1]!.card).includes("dichvucong.gov.vn"));
    assert.ok(
      JSON.stringify(larkReplies[2]!.card).includes(
        "https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han/docx"
      )
    );
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("/luat danhmuc parser enforces 160-char q limit, trims, and parses domain:/loai:/nam: filters fail-closed", async () => {
  assert.deepEqual(parseLawCommand("/luat danhmuc hóa đơn domain:thue"), {
    command: "danhmuc",
    args: "hóa đơn domain:thue",
    recognized: true,
  });
  assert.deepEqual(parseLawCommand("/danhmuc loai:nd nam:2020"), {
    command: "danhmuc",
    args: "loai:nd nam:2020",
    recognized: true,
  });

  // Empty args -> usage
  const emptyRes = parseCatalogCommandArgs("   ");
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.empty, true);

  // Exact 160-char q with surrounding spaces -> accepted after trimming
  const exact160 = "a".repeat(CATALOG_QUERY_MAX_LENGTH);
  const ok160 = parseCatalogCommandArgs(`   ${exact160}   `);
  assert.equal(ok160.ok, true);
  if (ok160.ok) {
    assert.equal(ok160.query, exact160);
    assert.equal(ok160.params.q, exact160);
  }

  // 161-char q -> rejected BEFORE any HTTP call
  let httpCalls = 0;
  const over160Outcome = await executeLawCommand(
    parseLawCommand(`/luat danhmuc ${"a".repeat(CATALOG_QUERY_MAX_LENGTH + 1)}`),
    {
      lawClient: createMockLawClient({
        browseCatalog: async () => {
          httpCalls += 1;
          return makeCatalogResponse();
        },
      }),
    }
  );
  assert.equal(httpCalls, 0);
  assert.equal(over160Outcome.kind, "error");
  if (over160Outcome.kind === "error") {
    assert.equal(over160Outcome.code, "CATALOG_QUERY_TOO_LONG");
    assert.ok(over160Outcome.summaryVi.includes("160"));
  }

  // Combined q + inline filters
  const combined = parseCatalogCommandArgs(
    "  hóa đơn điện tử   domain:Thue  loai:ND  nam:2020  "
  );
  assert.equal(combined.ok, true);
  if (combined.ok) {
    assert.deepEqual(combined.params, {
      q: "hóa đơn điện tử",
      domain: "thue",
      doc_type: "nd",
      year: 2020,
    });
  }

  // Filters only (no q)
  const filtersOnly = parseCatalogCommandArgs("domain:lao-dong loai:vbhn nam:2025");
  assert.equal(filtersOnly.ok, true);
  if (filtersOnly.ok) {
    assert.equal(filtersOnly.query, undefined);
    assert.deepEqual(filtersOnly.params, {
      domain: "lao-dong",
      doc_type: "vbhn",
      year: 2025,
    });
  }

  // Normal query with colon stays inside q
  const colonQuery = parseCatalogCommandArgs("Điều 10: hóa đơn điện tử");
  assert.equal(colonQuery.ok, true);
  if (colonQuery.ok) {
    assert.equal(colonQuery.query, "Điều 10: hóa đơn điện tử");
  }

  // Invalid filters fail closed before HTTP call
  for (const [badArgs, expectedCode] of [
    ["domain:", "INVALID_CATALOG_DOMAIN"],
    ["domain:../bad", "INVALID_CATALOG_DOMAIN"],
    ["loai:unknown_type", "INVALID_CATALOG_DOC_TYPE"],
    ["nam:abc", "INVALID_CATALOG_YEAR"],
    ["nam:1800", "INVALID_CATALOG_YEAR"],
    ["nam:2020 nam:2021", "DUPLICATE_CATALOG_FILTER"],
    ["loai:nd loai:tt", "DUPLICATE_CATALOG_FILTER"],
    ["domain:thue domain:dat-dai", "DUPLICATE_CATALOG_FILTER"],
  ] as const) {
    const parsed = parseCatalogCommandArgs(badArgs);
    assert.equal(parsed.ok, false, badArgs);
    if (!parsed.ok && !parsed.empty) {
      assert.equal(parsed.code, expectedCode, badArgs);
    }
    const outcome = await executeLawCommand(
      parseLawCommand(`/luat danhmuc ${badArgs}`),
      {
        lawClient: createMockLawClient({
          browseCatalog: async () => {
            httpCalls += 1;
            return makeCatalogResponse();
          },
        }),
      }
    );
    assert.equal(outcome.kind, "error", badArgs);
  }
  assert.equal(httpCalls, 0);

  // Empty /luat danhmuc -> usage outcome
  const usageOutcome = await executeLawCommand(parseLawCommand("/luat danhmuc"), {
    lawClient: createMockLawClient(),
  });
  assert.deepEqual(usageOutcome, { kind: "usage", command: "danhmuc" });
});

test("/luat danhmuc renders Slack Block Kit & Lark Cards with VBHN separation, safe official URLs, and degraded warning banner", async () => {
  let receivedParams: Record<string, unknown> | undefined;
  const mockClient = createMockLawClient({
    browseCatalog: async (params) => {
      receivedParams = params as Record<string, unknown>;
      return makeCatalogResponse({
        degraded: false,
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
            official_url: "https://vanban.chinhphu.vn/default.aspx?docid=201371",
            quality_tier: "gold",
          },
          {
            doc_uri: "vn/tt/2021/78-tt-btc",
            doc_number: "78/2021/TT-BTC",
            title: "Thông tư hướng dẫn hóa đơn điện tử",
            doc_type: "tt",
            doc_type_label: "Thông tư",
            issuer: "Bộ Tài chính",
            issued_date: "2021-09-17",
            effective_date: "2022-07-01",
            domains: ["thue"],
            effectiveness_status: "amended",
            official_url: "https://evil.example/phish.pdf",
            quality_tier: "silver",
          },
          {
            doc_uri: "vn/vbhn/2025/04-vbhn-btc",
            doc_number: "04/VBHN-BTC",
            title: "Văn bản hợp nhất Nghị định về hóa đơn",
            doc_type: "vbhn",
            doc_type_label: "Văn bản hợp nhất",
            issuer: "Bộ Tài chính",
            issued_date: "2025-06-10",
            effective_date: null,
            domains: ["thue"],
            effectiveness_status: "effective",
            official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=170000",
            quality_tier: "silver",
          },
        ],
      });
    },
  });

  const outcome = await executeLawCommand(
    parseLawCommand("/luat danhmuc hóa đơn điện tử domain:thue loai:nd nam:2020"),
    {
      lawClient: mockClient,
      getTodayIsoDate: () => "2026-04-15",
    }
  );
  assert.equal(outcome.kind, "catalog");
  assert.deepEqual(receivedParams, {
    q: "hóa đơn điện tử",
    domain: "thue",
    doc_type: "nd",
    year: 2020,
    as_of_date: "2026-04-15",
    limit: 5,
  });

  // Normal (non-degraded) rendering in both Slack and Lark
  const slackNormal = renderSlackCommandPayload(outcome);
  const slackNormalJson = JSON.stringify(slackNormal);
  assert.ok(slackNormalJson.includes("123/2020/NĐ-CP"));
  assert.ok(slackNormalJson.includes("04/VBHN-BTC"));
  assert.ok(slackNormalJson.includes("vanban.chinhphu.vn"));
  assert.ok(slackNormalJson.includes("vbpl.vn"));
  assert.ok(!slackNormalJson.includes("evil.example"), "unsafe official_url must be suppressed on Slack");
  assert.ok(slackNormalJson.includes("Tách bạch Văn bản hợp nhất (VBHN)"));
  assert.ok(!slackNormalJson.includes("Cache-Control: no-store"), "degraded banner must NOT appear when degraded=false");

  const larkNormal = renderLarkCommandCard(outcome);
  const larkNormalJson = JSON.stringify(larkNormal);
  assert.equal(larkNormal.card.header.template, "blue");
  assert.ok(larkNormalJson.includes("123/2020/NĐ-CP"));
  assert.ok(larkNormalJson.includes("04/VBHN-BTC"));
  assert.ok(larkNormalJson.includes("vanban.chinhphu.vn"));
  assert.ok(larkNormalJson.includes("vbpl.vn"));
  assert.ok(!larkNormalJson.includes("evil.example"), "unsafe official_url must be suppressed on Lark");
  assert.ok(larkNormalJson.includes("Tách bạch Văn bản hợp nhất (VBHN)"));
  assert.ok(!larkNormalJson.includes("Cache-Control: no-store"), "degraded banner must NOT appear on Lark when degraded=false");

  // VBHN helper check
  assert.equal(
    isCatalogVbhnItem({
      doc_uri: "vn/vbhn/2025/04-vbhn-btc",
      doc_number: "04/VBHN-BTC",
      title: "VBHN",
      doc_type: "vbhn",
      doc_type_label: "Văn bản hợp nhất",
      issuer: "Bộ Tài chính",
      issued_date: null,
      effective_date: null,
      domains: [],
      effectiveness_status: "effective",
      official_url: null,
      quality_tier: "silver",
    }),
    true
  );

  // Degraded === true rendering in both Slack and Lark
  const degradedOutcome = await executeLawCommand(
    parseLawCommand("/luat danhmuc thuế giá trị gia tăng"),
    {
      lawClient: createMockLawClient({
        browseCatalog: async () => makeCatalogResponse({ degraded: true }),
      }),
    }
  );
  assert.equal(degradedOutcome.kind, "catalog");

  const slackDegraded = renderSlackCommandPayload(degradedOutcome);
  const slackDegradedJson = JSON.stringify(slackDegraded);
  assert.ok(slackDegraded.text.includes("[DEGRADED]"));
  assert.ok(slackDegradedJson.includes("Cache-Control: no-store"));
  assert.ok(slackDegradedJson.includes("kết quả một phần / dự phòng"));
  assert.ok(slackDegradedJson.includes(CATALOG_DEGRADED_WARNING_VI.slice(0, 30)));

  const larkDegraded = renderLarkCommandCard(degradedOutcome);
  const larkDegradedJson = JSON.stringify(larkDegraded);
  assert.equal(larkDegraded.card.header.template, "orange");
  assert.ok(larkDegradedJson.includes("Cache-Control: no-store"));
  assert.ok(larkDegradedJson.includes("kết quả một phần / dự phòng"));
  assert.ok(larkDegradedJson.includes(CATALOG_VBHN_SEPARATION_NOTICE_VI.slice(0, 30)));

  // Empty items rendering
  const emptyOutcome = await executeLawCommand(
    parseLawCommand("/luat danhmuc khong-ton-tai-xyz"),
    {
      lawClient: createMockLawClient({
        browseCatalog: async () =>
          makeCatalogResponse({
            items: [],
            pagination: { page: 1, limit: 5, total_items: 0, total_pages: 0 },
          }),
      }),
    }
  );
  assert.ok(
    JSON.stringify(renderSlackCommandPayload(emptyOutcome)).includes(
      "Không tìm thấy văn bản phù hợp"
    )
  );
  assert.ok(
    JSON.stringify(renderLarkCommandCard(emptyOutcome)).includes(
      "Không tìm thấy văn bản phù hợp"
    )
  );
});

test("HTTP server routes /luat danhmuc, /danhmuc, and updated /luat help on both Slack and Lark", async () => {
  const nowSec = 1_760_000_000;
  const larkReplies: Array<{ messageId: string; card: LarkInteractiveCardPayload }> = [];

  const server = createServer(
    createSlackLarkServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      slackSigningSecret: FAKE_SLACK_SIGNING_SECRET,
      larkVerificationToken: FAKE_LARK_VERIFICATION_TOKEN,
      useSlackResponseUrl: false,
      pinnedApiOrigin: DEFAULT_LAW_BASE_URL,
      lawClient: createMockLawClient({
        browseCatalog: async (params) =>
          makeCatalogResponse({
            degraded: params?.q === "degraded-demo",
          }),
      }),
      larkReplySender: {
        async replyMessage(messageId, card) {
          larkReplies.push({ messageId, card });
        },
      },
      nowSeconds: () => nowSec,
    })
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    for (const [command, text, snippet] of [
      ["/luat", "help", "/luat danhmuc"],
      ["/luat", "danhmuc hóa đơn domain:thue loai:nd nam:2020", "123/2020/NĐ-CP"],
      ["/luat", "danhmuc degraded-demo", "Cache-Control: no-store"],
      ["/danhmuc", "hóa đơn", "04/VBHN-BTC"],
    ] as const) {
      const formBody = new URLSearchParams({ command, text }).toString();
      const sig = computeSlackSignature({
        signingSecret: FAKE_SLACK_SIGNING_SECRET,
        timestamp: nowSec,
        rawBody: formBody,
      });
      const res = await fetch(`${base}/slack/commands`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-slack-request-timestamp": String(nowSec),
          "x-slack-signature": sig,
        },
        body: formBody,
      });
      assert.equal(res.status, 200);
      const json = (await res.json()) as SlackBlockKitPayload;
      assert.ok(JSON.stringify(json).includes(snippet), `${command} ${text}`);
    }

    for (const [idx, larkText] of [
      "/help",
      "/danhmuc hóa đơn domain:thue",
      "/luat danhmuc degraded-demo",
    ].entries()) {
      const larkRes = await fetch(`${base}/lark/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          schema: "2.0",
          header: {
            event_id: `evt_cat_cmd_${idx}`,
            event_type: "im.message.receive_v1",
            token: FAKE_LARK_VERIFICATION_TOKEN,
          },
          event: {
            sender: { sender_type: "user" },
            message: {
              message_id: `om_cat_${idx}`,
              chat_type: "p2p",
              message_type: "text",
              content: JSON.stringify({ text: larkText }),
            },
          },
        }),
      });
      assert.equal(larkRes.status, 200);
    }

    assert.equal(larkReplies.length, 3);
    assert.ok(JSON.stringify(larkReplies[0]!.card).includes("/danhmuc"));
    assert.ok(JSON.stringify(larkReplies[1]!.card).includes("123/2020/NĐ-CP"));
    assert.ok(JSON.stringify(larkReplies[2]!.card).includes("Cache-Control: no-store"));
    assert.equal(larkReplies[2]!.card.card.header.template, "orange");
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("/luat hs validates 21 regimes & HS codes pre-HTTP and renders Slack Block Kit & Lark Cards via offline loopback mock", async () => {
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
  assert.equal(parseLawCommand("/luat hs laptop").command, "hs");
  assert.equal(parseLawCommand("/hs 8471.30.20", { requireSlash: true }).command, "hs");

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
    const searchOutcome = await executeLawCommand(
      parseLawCommand("/luat hs laptop"),
      {
        lawClient,
        secrets: [FAKE_DOS_API_KEY],
      }
    );
    assert.equal(searchOutcome.kind, "hs_search");
    const slackSearch = JSON.stringify(renderSlackCommandPayload(searchOutcome, [FAKE_DOS_API_KEY]));
    const larkSearch = JSON.stringify(renderLarkCommandCard(searchOutcome, [FAKE_DOS_API_KEY]));
    for (const rendered of [slackSearch, larkSearch]) {
      assert.ok(rendered.includes("8471.30.20"));
      assert.ok(rendered.includes(LUAT_HS_CODE_URL));
      assert.ok(rendered.includes(HS_TARIFF_DISCLAIMER_TEXT));
    }

    // 2. 8-digit detail
    const detailOutcome = await executeLawCommand(
      parseLawCommand("/luat hs 8471.30.20"),
      {
        lawClient,
        secrets: [FAKE_DOS_API_KEY],
      }
    );
    assert.equal(detailOutcome.kind, "hs_detail");
    const slackDetail = JSON.stringify(renderSlackCommandPayload(detailOutcome, [FAKE_DOS_API_KEY]));
    const larkDetail = JSON.stringify(renderLarkCommandCard(detailOutcome, [FAKE_DOS_API_KEY]));
    for (const rendered of [slackDetail, larkDetail]) {
      assert.ok(rendered.includes("8471.30.20"));
      assert.ok(rendered.includes("EVFTA"));
      assert.ok(rendered.includes(LUAT_HS_CODE_URL));
      assert.ok(rendered.includes(HS_TARIFF_DISCLAIMER_TEXT));
    }

    // 3. Duty calculation
    const calcOutcome = await executeLawCommand(
      parseLawCommand("/luat hs 84713020 10000 EVFTA"),
      {
        lawClient,
        secrets: [FAKE_DOS_API_KEY],
      }
    );
    assert.equal(calcOutcome.kind, "hs_calculate");
    const slackCalc = JSON.stringify(renderSlackCommandPayload(calcOutcome, [FAKE_DOS_API_KEY]));
    const larkCalc = JSON.stringify(renderLarkCommandCard(calcOutcome, [FAKE_DOS_API_KEY]));
    for (const rendered of [slackCalc, larkCalc]) {
      assert.ok(rendered.includes("Ước tính thuế nhập khẩu"));
      assert.ok(rendered.includes("EVFTA"));
      assert.ok(rendered.includes(LUAT_HS_CODE_URL));
      assert.ok(rendered.includes(HS_TARIFF_DISCLAIMER_TEXT));
    }
    assert.equal(seenRequests.length, 3);

    // 4. Invalid input rejected pre-HTTP
    const badOutcome = await executeLawCommand(
      parseLawCommand("/luat hs 84713020 10000 NO_SUCH_FTA"),
      {
        lawClient,
      }
    );
    assert.equal(badOutcome.kind, "error");
    assert.equal(seenRequests.length, 3);

    // 5. Missing requested regime shows explicit notice and generic heading on both Slack & Lark
    const missingOutcome = await executeLawCommand(
      parseLawCommand("/luat hs 84713020 CPTPP"),
      { lawClient }
    );
    assert.equal(missingOutcome.kind, "hs_detail");
    for (const rendered of [
      JSON.stringify(renderSlackCommandPayload(missingOutcome)),
      JSON.stringify(renderLarkCommandCard(missingOutcome)),
    ]) {
      assert.ok(rendered.includes("Không có dữ liệu biểu thuế `CPTPP`"));
      assert.ok(rendered.includes("Biểu thuế hiện có"));
      assert.ok(!rendered.includes("Biểu thuế (CPTPP):"));
    }

    // 6. Native Slack `/hs` slash command routes cleanly through handleSlackSlashCommand
    const nativeHsPayload = await handleSlackSlashCommand(
      { command: "/hs", text: "84713020 10000 EVFTA" },
      { lawClient, secrets: [FAKE_DOS_API_KEY] }
    );
    const nativeHsJson = JSON.stringify(nativeHsPayload);
    assert.ok(nativeHsJson.includes("Ước tính thuế nhập khẩu"));
    assert.ok(nativeHsJson.includes("EVFTA"));
    assert.ok(nativeHsJson.includes(LUAT_HS_CODE_URL));
    assert.ok(nativeHsJson.includes(HS_TARIFF_DISCLAIMER_TEXT));
  } finally {
    await new Promise<void>((resolve) => mockApi.close(() => resolve()));
  }
});

test("/luat thutuc and native /thutuc validate ProcedureCodeOrSlug, DVCQG URL, and render Slack Block Kit & Lark Cards offline", async () => {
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
    if (url.startsWith("/v1/law/procedures/1.000777")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          makeProcedureDetail({
            procedure_code: "1.000777",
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
    // 1. /luat thutuc keyword search
    const searchOutcome = await executeLawCommand(
      parseLawCommand("/luat thutuc đăng ký doanh nghiệp"),
      { lawClient, secrets: [FAKE_DOS_API_KEY] }
    );
    assert.equal(searchOutcome.kind, "thutuc_search");
    for (const rendered of [
      JSON.stringify(renderSlackCommandPayload(searchOutcome)),
      JSON.stringify(renderLarkCommandCard(searchOutcome)),
    ]) {
      assert.ok(rendered.includes("2.002043.H26"));
      assert.ok(rendered.includes("https://dichvucong.gov.vn/"));
      assert.ok(rendered.includes("CẢNH BÁO CĂN CỨ PHÁP LÝ"));
      assert.ok(rendered.includes(PROCEDURE_DISCLAIMER_TEXT));
    }

    // 2. /luat thutuc detail with as_of_date & drift alert banner
    const detailOutcome = await executeLawCommand(
      parseLawCommand("/luat thutuc 2.002043.H26 2026-06-01"),
      { lawClient, secrets: [FAKE_DOS_API_KEY] }
    );
    assert.equal(detailOutcome.kind, "thutuc_detail");
    assert.equal(
      seenRequests[1]!.url,
      "/v1/law/procedures/2.002043.H26?as_of_date=2026-06-01"
    );
    for (const rendered of [
      JSON.stringify(renderSlackCommandPayload(detailOutcome)),
      JSON.stringify(renderLarkCommandCard(detailOutcome)),
    ]) {
      assert.ok(rendered.includes("LEGAL-BASIS DRIFT ALERT"));
      assert.ok(rendered.includes("BÃI BỎ MỘT PHẦN (partially_repealed)"));
      assert.ok(rendered.includes("Giấy đề nghị đăng ký doanh nghiệp"));
      assert.ok(rendered.includes("3 Ngày làm việc"));
      assert.ok(rendered.includes("50.000 VND"));
      assert.ok(rendered.includes("https://dichvucong.gov.vn/"));
      assert.ok(rendered.includes(PROCEDURE_DISCLAIMER_TEXT));
    }

    // 3. Untrusted source_url suppressed on both Slack & Lark
    const badUrlOutcome = await executeLawCommand(
      parseLawCommand("/luat thutuc 1.000777"),
      { lawClient, secrets: [FAKE_DOS_API_KEY] }
    );
    for (const rendered of [
      JSON.stringify(renderSlackCommandPayload(badUrlOutcome)),
      JSON.stringify(renderLarkCommandCard(badUrlOutcome)),
    ]) {
      assert.ok(!rendered.includes("evil.example.com"));
    }

    // 4. Native Slack `/thutuc` slash command routes cleanly
    const nativePayload = await handleSlackSlashCommand(
      { command: "/thutuc", text: "2.002043.H26 2026-06-01" },
      { lawClient, secrets: [FAKE_DOS_API_KEY] }
    );
    const nativeJson = JSON.stringify(nativePayload);
    assert.ok(nativeJson.includes("LEGAL-BASIS DRIFT ALERT"));
    assert.ok(nativeJson.includes(PROCEDURE_DISCLAIMER_TEXT));

    // 5. Invalid input rejected pre-HTTP
    const reqCountBeforeInvalid = seenRequests.length;
    const invalidOutcome = await executeLawCommand(
      parseLawCommand("/luat thutuc ../admin"),
      { lawClient, secrets: [FAKE_DOS_API_KEY] }
    );
    assert.equal(seenRequests.length, reqCountBeforeInvalid);
    assert.equal(invalidOutcome.kind, "error");
    assert.ok(invalidOutcome.detailVi.includes("dichvucong.gov.vn"));
  } finally {
    await new Promise<void>((resolve) => mockApi.close(() => resolve()));
  }
});
