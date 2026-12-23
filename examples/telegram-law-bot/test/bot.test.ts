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
} from "@dos.ai/law";
import {
  CATALOG_QUERY_MAX_LENGTH,
  handleTelegramUpdate,
  HS_TARIFF_REGIMES,
  isCaseLawSlugInput,
  isValidCuratedTemplateId,
  isValidIsoCalendarDate,
  isValidTemplateId,
  isValidVietnameseTaxCode,
  normalizeHsCodeInput,
  parseBotCommand,
  parseCatalogCommandArgs,
  parseCitationInput,
  parseHsCommandArgs,
  parseInvoiceCommandArgs,
  parseProcedureCommandArgs,
  type LawApiClient,
  type TelegramSendMessageParams,
  type TelegramUpdate,
} from "../src/bot.ts";
import {
  CATALOG_DEGRADED_BANNER_HTML,
  ensureTelegramMaxLength,
  escapeHtml,
  escapeMarkdownV2,
  formatCatalogResult,
  formatProcedureDetailResult,
  HS_TARIFF_DISCLAIMER_HTML,
  isValidProcedureCodeOrSlug,
  LUAT_HS_CODE_URL,
  PROCEDURE_DISCLAIMER_HTML,
  redactSecrets,
  resolvePinnedDocxDownloadUrl,
  sanitizeAnLeOfficialUrl,
  sanitizeDvcqgSourceUrl,
  sanitizeHsSourceUrl,
  sanitizeHttpUrl,
  sanitizeOfficialGovUrl,
  TELEGRAM_MAX_MESSAGE_LENGTH,
} from "../src/format.ts";
import {
  createDosLawClient,
  createTelegramClient,
  createTelegramWebhookHandler,
  DEFAULT_LAW_BASE_URL,
  loadBotConfig,
  startPolling,
  verifyTelegramWebhookSecret,
} from "../src/index.ts";

const FAKE_BOT_TOKEN = "987654321:fake_telegram_token_example";
const FAKE_DOS_API_KEY = "dos_sk_fake_test_key";
const FAKE_WEBHOOK_SECRET = "whsec_telegram_test_secret_123";

async function loadSdkErrorClass(): Promise<typeof DosLawApiErrorType> {
  try {
    const sdk = await import("@dos.ai/law");
    return sdk.DosLawApiError;
  } catch {
    for (const rel of [
      "../../../sdks/typescript/dist/index.js",
      "../../../../sdks/typescript/dist/index.js",
    ]) {
      try {
        const sdk = (await import(
          new URL(rel, import.meta.url).href
        )) as typeof import("@dos.ai/law");
        return sdk.DosLawApiError;
      } catch {
        // Try next candidate
      }
    }
    throw new Error("Unable to locate @dos.ai/law or local sdks/typescript/dist build.");
  }
}

const DosLawApiError = await loadSdkErrorClass();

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
          "Ký hiệu mẫu số hóa đơn, ký hiệu hóa đơn, số hóa đơn theo quy định tại Điều 10 <bảng mẫu> & phụ lục.",
        official_url: "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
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
    id: "01950000-0000-7000-8000-000000000010",
    slug: "an-le-so-01-2016-al",
    precedent_number: "Án lệ số 01/2016/AL",
    title: "Về vụ án giết người <tình tiết tăng nặng> & đồng phạm",
    decision_number: "220/QĐ-CA",
    promulgated_date: "2016-04-06",
    effective_date: "2016-06-01",
    status: "active",
    domain_slug: "hinh-su",
    legal_issue:
      "Phân biệt đồng phạm tội giết người với tội cố ý gây thương tích khi người chủ mưu chỉ thuê đánh gây thương tích.",
    situation_summary:
      "Bị cáo A thuê B đánh nạn nhân nhưng không chỉ đạo tước đoạt tính mạng.",
    legal_solution:
      "Tòa án xác định trách nhiệm hình sự theo ý thức chủ quan của từng bị cáo.",
    source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND001",
    updated_at: "2026-01-01T00:00:00Z",
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    full_text: "Nội dung đầy đủ của án lệ số 01/2016/AL...",
    legal_bases: [
      {
        id: "basis-1",
        citation_text: "Điều 93 Bộ luật Hình sự 1999",
        doc_uri: "vn/bl/1999/15-1999-qh10",
        node_uri: "vn/bl/1999/15-1999-qh10/art-93",
        linked_doc_title: "Bộ luật Hình sự",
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
      domains: [{ domain_slug: "hinh-su", count: 1 }],
      statuses: [{ status: "active", count: 1 }],
      years: [{ year: 2016, count: 1 }],
    },
    ...overrides,
  };
}

function makeBusinessRiskResponse(
  overrides?: Partial<CheckBusinessRiskResponse>
): CheckBusinessRiskResponse {
  return {
    tax_code: "0101234567",
    evaluated_at: "2026-06-15T10:00:00Z",
    entity_profile: {
      entity_kind: "enterprise",
      official_name: "Công ty TNHH Thương mại <Minh & Anh>",
      official_address: "Số 10 Phố Huế, Hà Nội",
      tax_department: "Chi cục Thuế khu vực I",
      tax_status_code: "00",
      tax_status_verbatim: "NNT đang hoạt động (đã được cấp GCN ĐKT)",
      primary_industry: { code: "4690", name: "Bán buôn tổng hợp" },
      industries: [{ code: "4690", name: "Bán buôn tổng hợp" }],
      provider: "casso_idkit",
      degraded: false,
      fetched_at: "2026-06-15T09:59:00Z",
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
      "Dữ liệu tổng hợp từ nguồn công khai của cơ quan nhà nước.",
    ],
    ...overrides,
  };
}

function makeInvoiceVendorRiskResponse(
  overrides?: Partial<CheckInvoiceVendorRiskResponse>
): CheckInvoiceVendorRiskResponse {
  return {
    tax_code: "0101234567",
    invoice_date: "2025-06-15",
    temporal_verdict: "no_notice_recorded_verify_directly",
    applicable_regime: {
      regime_label: "Nghị định 123/2020/NĐ-CP & Luật Thuế GTGT 48/2024/QH15",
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
        heading: "Điều 10. Nội dung của hóa đơn",
      },
    ],
    explanatory_dossier_checklist: [],
    warnings: [],
    business_risk_summary: makeBusinessRiskResponse(),
    ...overrides,
  };
}

function makeTelegramUpdate(text: string, chatType = "private"): TelegramUpdate {
  return {
    update_id: 1001,
    message: {
      message_id: 42,
      chat: { id: 555001, type: chatType },
      from: { id: 777, first_name: "Minh" },
      text,
    },
  };
}

function createSpyTelegram() {
  const sent: TelegramSendMessageParams[] = [];
  return {
    sent,
    sender: {
      async sendMessage(params: TelegramSendMessageParams) {
        sent.push(params);
        return { message_id: sent.length };
      },
    },
  };
}

function makeOfficialTemplateDetail(
  overrides?: Partial<TemplateDetail>
): TemplateDetail {
  return {
    id: "proc:1.001234",
    title: 'Giấy đề nghị đăng ký doanh nghiệp <TNHH> & "phụ lục"',
    form_code: "Phụ lục I-2",
    source_type: "procedure_attachment",
    domain: "doanh-nghiep",
    issuing_body: "Bộ Kế hoạch & Đầu tư",
    legal_basis_doc_uri: "vn/tt/2021/01-tt-bkhdt",
    legal_basis_doc_number: "01/2021/TT-BKHĐT",
    effectiveness_status: "valid",
    download_url: "https://dichvucong.gov.vn/p/home/dvc-download.html?id=1001234",
    file_type: "docx",
    reader_node_uri: null,
    procedure_code: "1.001234",
    procedure_name: "Đăng ký thành lập công ty TNHH một thành viên",
    summary: "Biểu mẫu đăng ký thành lập doanh nghiệp theo Thông tư 01/2021/TT-BKHĐT.",
    updated_at: "2026-06-01T00:00:00Z",
    as_of_date: "2026-06-15",
    file_name: "phu-luc-i-2.docx",
    component_name: "Giấy đề nghị đăng ký doanh nghiệp",
    preview_text: "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM <Mẫu I-2>",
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
    id: "curated:hdld-khong-xac-dinh-thoi-han",
    title: 'Hợp đồng lao động không xác định thời hạn <Mẫu chuẩn> & "2026"',
    form_code: null,
    source_type: "curated_contract",
    domain: "lao-dong",
    issuing_body: null,
    legal_basis_doc_uri: "vn/bl/2019/45-qh14",
    legal_basis_doc_number: "45/2019/QH14",
    effectiveness_status: "valid",
    download_url: null,
    file_type: "docx",
    reader_node_uri: null,
    procedure_code: null,
    language: "vi",
    category: "lao-dong-nhan-su",
    summary: "Mẫu hợp đồng lao động không xác định thời hạn tuân thủ Bộ luật Lao động 2019.",
    placeholders: [
      "{{TEN_CONG_TY}}",
      "{{NGUOI_LAO_DONG}}",
      "{{MUC_LUONG_CO_BAN}}",
      "{{DIA_DIEM_LAM_VIEC_<A&B>}}",
    ],
    sections: [
      {
        heading: "Điều 1. Công việc & địa điểm làm việc",
        clauses: ["Người lao động thực hiện công việc theo mô tả."],
      },
      {
        heading: "Điều 2. Tiền lương, phụ cấp & BHXH",
        clauses: ["Mức lương không thấp hơn lương tối thiểu vùng."],
      },
    ],
    curated_legal_bases: [
      {
        doc_uri: "vn/bl/2019/45-qh14",
        doc_number: "45/2019/QH14",
        title: "Bộ luật Lao động 2019",
        articles: "Điều 13, Điều 20, Điều 21",
        verified_in_corpus: true,
      },
    ],
    compliance_notes: [
      "Mức lương cơ bản không được thấp hơn mức lương tối thiểu vùng theo Nghị định hiện hành.",
      'Bắt buộc ghi rõ chế độ BHXH, BHYT, BHTN & <thời gian thử việc> nếu có.',
    ],
    docx_download_path:
      "/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx",
    updated_at: "2026-06-01T00:00:00Z",
    as_of_date: "2026-06-15",
    file_name: "hdld-khong-xac-dinh-thoi-han.docx",
    component_name: null,
    preview_text: null,
    legal_bases: [],
    source_url: "https://quochoi.vn/bo-luat-lao-dong-2019",
    ...overrides,
  };
}

function makeTemplatesListResponse(
  overrides?: Partial<TemplatesListResponse>
): TemplatesListResponse {
  return {
    items: [makeOfficialTemplateDetail()],
    pagination: {
      page: 1,
      limit: 5,
      total_items: 1,
      total_pages: 1,
    },
    as_of_date: "2026-06-15",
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

function makeBrowseCatalogOutput(
  overrides?: Partial<BrowseCatalogOutput>
): BrowseCatalogOutput {
  return {
    items: [
      {
        doc_uri: "vn/nd/2020/123-nd-cp",
        doc_number: "123/2020/NĐ-CP",
        title: "Nghị định quy định về hóa đơn <điện tử> & chứng từ",
        doc_type: "nd",
        doc_type_label: "Nghị định",
        issuer: "Chính phủ",
        issued_date: "2020-10-19",
        effective_date: "2022-07-01",
        domains: ["tax"],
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
      counts_by_domain: [{ key: "tax", label: "Thuế", count: 1 }],
      counts_by_doc_type: [{ key: "nd", label: "Nghị định", count: 1 }],
    },
    as_of_date: "2026-06-01",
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
        description_vi: "Máy tính xách tay <notebook> & subnotebook",
        description_en: "Laptops including notebooks & subnotebooks",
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
      partial?.listTemplates ?? (async () => makeTemplatesListResponse()),
    getTemplate:
      partial?.getTemplate ?? (async () => makeOfficialTemplateDetail()),
    browseCatalog:
      partial?.browseCatalog ?? (async () => makeBrowseCatalogOutput()),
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
        name: "Đăng ký thành lập công ty cổ phần <script>alert(1)</script>",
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
    name: "Đăng ký thành lập công ty cổ phần",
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
        effectiveness_status: "expired",
        is_partially_repealed: false,
        drift_alert: true,
        drift_severity: "expired",
        drift_message: "Đã hết hiệu lực theo Luật mới",
      },
    ],
    attachments: [],
    as_of_date: "2026-06-01",
    content_sha256: "b".repeat(64),
    ...overrides,
  };
}

test("format helpers: HTML & MarkdownV2 escaping, URL sanitization, and redaction", () => {
  assert.equal(escapeHtml(`A & B <tag> "quoted"`), "A &amp; B &lt;tag&gt; &quot;quoted&quot;");
  assert.equal(
    escapeMarkdownV2("123/2020/NĐ-CP (Điều 10.2)!"),
    "123/2020/NĐ\\-CP \\(Điều 10\\.2\\)\\!"
  );
  assert.equal(sanitizeHttpUrl("https://luat.app/api-mcp"), "https://luat.app/api-mcp");
  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);

  const rawLog = `Request https://api.telegram.org/bot${FAKE_BOT_TOKEN}/sendMessage failed with Bearer ${FAKE_DOS_API_KEY} and ${encodeURIComponent(FAKE_BOT_TOKEN)}`;
  const sanitized = redactSecrets(rawLog, [FAKE_BOT_TOKEN, FAKE_DOS_API_KEY]);
  assert.ok(!sanitized.includes(FAKE_BOT_TOKEN));
  assert.ok(!sanitized.includes(FAKE_DOS_API_KEY));
  assert.ok(!sanitized.includes(encodeURIComponent(FAKE_BOT_TOKEN)));
  assert.ok(sanitized.includes("[REDACTED]"));
});

test("ensureTelegramMaxLength keeps length <= 4096 and balances HTML tags", () => {
  const longHtml =
    "<b>Kết quả</b>\n" +
    `<a href="https://luat.app">` +
    "Điều khoản pháp luật Việt Nam &amp; nội dung dài ".repeat(150) +
    "</a>";
  const truncated = ensureTelegramMaxLength(longHtml, TELEGRAM_MAX_MESSAGE_LENGTH);
  assert.ok(truncated.length <= TELEGRAM_MAX_MESSAGE_LENGTH);
  assert.ok(!truncated.endsWith("&amp"));
  assert.ok(truncated.includes("</a>"));
  assert.ok(truncated.includes("4096 ký tự"));
});

test("parseBotCommand & parseCitationInput normalize @botname and Vietnamese citations", () => {
  const cmd = parseBotCommand("/tra@luat_vn_bot hóa đơn điện tử");
  assert.deepEqual(cmd, {
    command: "tra",
    args: "hóa đơn điện tử",
    isSlashCommand: true,
  });

  const citation = parseCitationInput(
    "Điều 10 Nghị định 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số",
    "2025-12-31"
  );
  assert.deepEqual(citation, {
    claim_text: "Hóa đơn điện tử phải có chữ ký số",
    cited_doc_number: "123/2020/NĐ-CP",
    cited_article: "Điều 10",
    as_of_date: "2025-12-31",
  });
});

test("/start and /help respond with bilingual commands, examples, and luat.app disclaimer", async () => {
  for (const commandText of ["/start", "/help", "/help@luat_bot"]) {
    const spy = createSpyTelegram();
    const res = await handleTelegramUpdate(makeTelegramUpdate(commandText), {
      lawClient: createMockLawClient(),
      telegram: spy.sender,
    });
    assert.equal(res.handled, true);
    assert.equal(spy.sent.length, 1);
    const body = spy.sent[0]!.text;
    assert.equal(spy.sent[0]!.parse_mode, "HTML");
    assert.ok(body.includes("/tra"));
    assert.ok(body.includes("/danhmuc"));
    assert.ok(body.includes("/hieuluc"));
    assert.ok(body.includes("/xacminh"));
    assert.ok(body.includes("/anle"));
    assert.ok(body.includes("/mst"));
    assert.ok(body.includes("/hoadon"));
    assert.ok(body.includes("https://luat.app"));
    assert.ok(body.includes("không phải tư vấn pháp lý"));
  }
});

test("/tra <query> calls searchLaws(limit: 5) and renders grounded Canonical URI + luat.app link", async () => {
  const calls: Array<{ query: string; limit?: number }> = [];
  const spy = createSpyTelegram();
  const client = createMockLawClient({
    async searchLaws(params) {
      calls.push({ query: params.query, limit: params.limit });
      return makeEvidencePack();
    },
  });

  const res = await handleTelegramUpdate(
    makeTelegramUpdate("/tra hóa đơn điện tử"),
    { lawClient: client, telegram: spy.sender }
  );

  assert.equal(res.handled, true);
  assert.equal(res.command, "tra");
  assert.deepEqual(calls, [{ query: "hóa đơn điện tử", limit: 5 }]);
  assert.equal(spy.sent.length, 1);
  const text = spy.sent[0]!.text;
  assert.ok(text.includes("123/2020/NĐ-CP"));
  assert.ok(text.includes("vn/nd/2020/123-nd-cp/art-10/cl-2"));
  assert.ok(text.includes("&lt;bảng mẫu&gt; &amp; phụ lục"));
  assert.ok(text.includes("https://luat.app"));
  assert.ok(text.includes("vanban.chinhphu.vn"));
});

test("/tra truncates oversized multi-item payloads cleanly within 4096 chars", async () => {
  const spy = createSpyTelegram();
  const baseItem = makeEvidencePack().evidence[0]!;
  const hugePack = makeEvidencePack({
    evidence: Array.from({ length: 15 }, (_, idx) => ({
      ...baseItem,
      node_uri: `vn/nd/2020/123-nd-cp/art-${idx + 1}`,
      doc_number: `${idx + 1}/2020/NĐ-CP`,
      excerpt: "Quy định chi tiết về hóa đơn điện tử và chứng từ điện tử. ".repeat(12),
    })),
  });

  await handleTelegramUpdate(makeTelegramUpdate("/tra hóa đơn"), {
    lawClient: createMockLawClient({ searchLaws: async () => hugePack }),
    telegram: spy.sender,
  });

  assert.equal(spy.sent.length, 1);
  assert.ok(spy.sent[0]!.text.length <= TELEGRAM_MAX_MESSAGE_LENGTH);
  assert.ok(spy.sent[0]!.text.includes("luat.app"));
});

test("/hieuluc with vn/ URI calls checkEffectiveness directly", async () => {
  let verifyCalled = false;
  const effCalls: Array<{ doc_uri_or_node_uri: string; as_of_date: string }> = [];
  const spy = createSpyTelegram();

  const client = createMockLawClient({
    async verifyCitation() {
      verifyCalled = true;
      return makeVerifyCitationResponse();
    },
    async checkEffectiveness(params) {
      effCalls.push(params);
      return makeEffectivenessResponse({ as_of_date: params.as_of_date });
    },
  });

  await handleTelegramUpdate(
    makeTelegramUpdate("/hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01"),
    {
      lawClient: client,
      telegram: spy.sender,
      getTodayIsoDate: () => "2026-01-15",
    }
  );

  assert.equal(verifyCalled, false);
  assert.deepEqual(effCalls, [
    {
      doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      as_of_date: "2026-07-01",
    },
  ]);
  const text = spy.sent[0]!.text;
  assert.ok(text.includes("vn/nd/2020/123-nd-cp/art-10/cl-2"));
  assert.ok(text.includes("Còn hiệu lực"));
  assert.ok(text.includes("vn/nd/2026/254-nd-cp"));
});

test("/hieuluc with raw citation calls verifyCitation first then checkEffectiveness", async () => {
  const sequence: string[] = [];
  const spy = createSpyTelegram();

  const client = createMockLawClient({
    async verifyCitation(params) {
      sequence.push(`verify:${params.cited_doc_number}`);
      return makeVerifyCitationResponse();
    },
    async checkEffectiveness(params) {
      sequence.push(`eff:${params.doc_uri_or_node_uri}@${params.as_of_date}`);
      return makeEffectivenessResponse({
        effectiveness_status: "expired",
        as_of_date: params.as_of_date,
      });
    },
  });

  await handleTelegramUpdate(makeTelegramUpdate("/hieuluc 123/2020/NĐ-CP"), {
    lawClient: client,
    telegram: spy.sender,
    getTodayIsoDate: () => "2026-07-05",
  });

  assert.deepEqual(sequence, [
    "verify:123/2020/NĐ-CP",
    "eff:vn/nd/2020/123-nd-cp/art-10/cl-2@2026-07-05",
  ]);
  assert.ok(spy.sent[0]!.text.includes("Hết hiệu lực"));
  assert.ok(spy.sent[0]!.text.includes("123/2020/NĐ-CP"));
});

test("/xacminh verifies citation and displays clear verdict badge", async () => {
  const spy = createSpyTelegram();
  const client = createMockLawClient({
    async verifyCitation(params) {
      assert.equal(params.cited_doc_number, "123/2020/NĐ-CP");
      assert.equal(params.cited_article, "Điều 10");
      return makeVerifyCitationResponse({
        verdict: "contradicted",
        citation_exists: true,
        effective_on_date: false,
      });
    },
  });

  await handleTelegramUpdate(
    makeTelegramUpdate("/xacminh Điều 10 123/2020/NĐ-CP | Không cần chữ ký số"),
    {
      lawClient: client,
      telegram: spy.sender,
      getTodayIsoDate: () => "2026-07-05",
    }
  );

  assert.equal(spy.sent.length, 1);
  const text = spy.sent[0]!.text;
  assert.ok(text.includes("KHÔNG PHÙ HỢP"));
  assert.ok(text.includes("Không còn hiệu lực"));
  assert.ok(text.includes("vn/nd/2020/123-nd-cp/art-10/cl-2"));
});

test("empty argument hints, unknown command, and non-command messages behave cleanly", async () => {
  for (const emptyCmd of ["/tra", "/hieuluc", "/xacminh", "/anle", "/mst", "/hoadon"]) {
    let apiCalled = false;
    const spy = createSpyTelegram();
    await handleTelegramUpdate(makeTelegramUpdate(emptyCmd), {
      lawClient: createMockLawClient({
        searchLaws: async () => {
          apiCalled = true;
          return makeEvidencePack();
        },
        checkEffectiveness: async () => {
          apiCalled = true;
          return makeEffectivenessResponse();
        },
        verifyCitation: async () => {
          apiCalled = true;
          return makeVerifyCitationResponse();
        },
        searchCaseLawPrecedents: async () => {
          apiCalled = true;
          return makeCaseLawSearchOutput();
        },
        getCaseLawPrecedent: async () => {
          apiCalled = true;
          return makeCaseLawDetail();
        },
        checkBusinessRisk: async () => {
          apiCalled = true;
          return makeBusinessRiskResponse();
        },
        checkInvoiceVendorRisk: async () => {
          apiCalled = true;
          return makeInvoiceVendorRiskResponse();
        },
      }),
      telegram: spy.sender,
    });
    assert.equal(apiCalled, false);
    assert.ok(spy.sent[0]!.text.includes("Cách dùng"));
  }

  const unknownSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/khongtontai test"), {
    lawClient: createMockLawClient(),
    telegram: unknownSpy.sender,
  });
  assert.ok(unknownSpy.sent[0]!.text.includes("Lệnh không được hỗ trợ"));
  assert.ok(unknownSpy.sent[0]!.text.includes("/help"));

  const groupSpy = createSpyTelegram();
  const groupRes = await handleTelegramUpdate(
    makeTelegramUpdate("nói chuyện bình thường trong nhóm", "group"),
    { lawClient: createMockLawClient(), telegram: groupSpy.sender }
  );
  assert.equal(groupRes.handled, false);
  assert.equal(groupSpy.sent.length, 0);
});

test("API 401, 402, 429, AI_DISABLED, and network errors format Vietnamese text & redact secrets", async () => {
  const cases: Array<{ name: string; err: unknown; expectedSnippet: string }> = [
    {
      name: "401 Unauthorized",
      err: new DosLawApiError(
        `Invalid Bearer ${FAKE_DOS_API_KEY}`,
        401,
        { error: { code: "UNAUTHORIZED" } },
        "UNAUTHORIZED"
      ),
      expectedSnippet: "401 Unauthorized",
    },
    {
      name: "402 Payment Required",
      err: new DosLawApiError(
        "Quota exhausted",
        402,
        { error: { type: "insufficient_quota" } },
        undefined,
        undefined,
        "insufficient_quota"
      ),
      expectedSnippet: "402 Payment Required",
    },
    {
      name: "429 Rate Limited",
      err: new DosLawApiError(
        "Too many requests",
        429,
        { error: { code: "RATE_LIMITED" } },
        "RATE_LIMITED",
        undefined,
        "rate_limit_error",
        15
      ),
      expectedSnippet: "15 giây",
    },
    {
      name: "AI_DISABLED",
      err: new DosLawApiError(
        "AI feature disabled",
        403,
        { error: { code: "AI_DISABLED" } },
        "AI_DISABLED"
      ),
      expectedSnippet: "AI_DISABLED",
    },
    {
      name: "Network error leaking bot token & API key",
      err: new TypeError(
        `fetch failed for https://api.telegram.org/bot${FAKE_BOT_TOKEN}/sendMessage with key ${FAKE_DOS_API_KEY}`
      ),
      expectedSnippet: "Không thể kết nối tới máy chủ",
    },
  ];

  for (const tc of cases) {
    const spy = createSpyTelegram();
    const errorLogs: string[] = [];
    const res = await handleTelegramUpdate(makeTelegramUpdate("/tra thuế GTGT"), {
      lawClient: createMockLawClient({
        searchLaws: async () => {
          throw tc.err;
        },
      }),
      telegram: spy.sender,
      secrets: [FAKE_BOT_TOKEN, FAKE_DOS_API_KEY, FAKE_WEBHOOK_SECRET],
      onError: (msg) => errorLogs.push(msg),
    });

    assert.equal(res.error, true, tc.name);
    assert.equal(spy.sent.length, 1, tc.name);
    const reply = spy.sent[0]!.text;
    assert.ok(reply.includes(tc.expectedSnippet), `${tc.name}: ${reply}`);
    assert.ok(!reply.includes(FAKE_BOT_TOKEN), `${tc.name}: leaked bot token in reply`);
    assert.ok(!reply.includes(FAKE_DOS_API_KEY), `${tc.name}: leaked API key in reply`);

    assert.equal(errorLogs.length, 1, tc.name);
    assert.ok(!errorLogs[0]!.includes(FAKE_BOT_TOKEN), `${tc.name}: leaked bot token in log`);
    assert.ok(!errorLogs[0]!.includes(FAKE_DOS_API_KEY), `${tc.name}: leaked API key in log`);
  }
});

test("webhook secret verification and HTTP handler (401, 200, 400, 413, 405, /healthz)", async () => {
  assert.equal(verifyTelegramWebhookSecret(FAKE_WEBHOOK_SECRET, FAKE_WEBHOOK_SECRET), true);
  assert.equal(verifyTelegramWebhookSecret("wrong-secret", FAKE_WEBHOOK_SECRET), false);
  assert.equal(verifyTelegramWebhookSecret(undefined, FAKE_WEBHOOK_SECRET), false);
  assert.equal(verifyTelegramWebhookSecret(["a", "b"], FAKE_WEBHOOK_SECRET), false);
  assert.equal(verifyTelegramWebhookSecret(undefined, undefined), true);

  const spy = createSpyTelegram();
  const handler = createTelegramWebhookHandler({
    lawClient: createMockLawClient(),
    telegram: spy.sender,
    webhookSecret: FAKE_WEBHOOK_SECRET,
    webhookPath: "/webhook",
    secrets: [FAKE_BOT_TOKEN, FAKE_DOS_API_KEY, FAKE_WEBHOOK_SECRET],
  });

  const server = createServer(handler);
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    const healthRes = await fetch(`${base}/healthz`);
    assert.equal(healthRes.status, 200);

    const getWebhookRes = await fetch(`${base}/webhook`);
    assert.equal(getWebhookRes.status, 405);

    const unauthRes = await fetch(`${base}/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(makeTelegramUpdate("/start")),
    });
    assert.equal(unauthRes.status, 401);
    assert.equal(spy.sent.length, 0);

    const okRes = await fetch(`${base}/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": FAKE_WEBHOOK_SECRET,
      },
      body: JSON.stringify(makeTelegramUpdate("/start")),
    });
    assert.equal(okRes.status, 200);
    assert.equal(spy.sent.length, 1);

    const badJsonRes = await fetch(`${base}/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": FAKE_WEBHOOK_SECRET,
      },
      body: "{not-json",
    });
    assert.equal(badJsonRes.status, 400);

    const oversizedBody = JSON.stringify({
      update_id: 99,
      padding: "x".repeat(1024 * 1024 + 64),
    });
    const tooLargeRes = await fetch(`${base}/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": FAKE_WEBHOOK_SECRET,
      },
      body: oversizedBody,
    });
    assert.equal(tooLargeRes.status, 413);
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
});

test("createTelegramClient, startPolling AbortSignal shutdown, and loadBotConfig work offline", async () => {
  const controller = new AbortController();
  const requests: Array<{ url: string; body: string }> = [];
  let pollCount = 0;

  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : "";
    requests.push({ url, body });

    if (url.endsWith("/getUpdates")) {
      pollCount++;
      if (pollCount === 1) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: [makeTelegramUpdate("/help")],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      controller.abort();
      return new Response(JSON.stringify({ ok: true, result: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (url.endsWith("/sendMessage")) {
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    throw new Error(`Unexpected URL: ${url}`);
  };

  const telegram = createTelegramClient({
    botToken: FAKE_BOT_TOKEN,
    apiBaseUrl: "https://mock.telegram.local",
    fetchImpl: mockFetch,
  });

  await startPolling({
    telegram,
    lawClient: createMockLawClient(),
    signal: controller.signal,
    pollTimeoutSeconds: 1,
    secrets: [FAKE_BOT_TOKEN, FAKE_DOS_API_KEY],
  });

  assert.equal(pollCount, 2);
  assert.ok(requests.some((r) => r.url.endsWith("/sendMessage")));

  const config = loadBotConfig({
    TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
    DOS_API_KEY: FAKE_DOS_API_KEY,
  });
  assert.equal(config.botMode, "polling");
  assert.equal(config.dosLawBaseUrl, DEFAULT_LAW_BASE_URL);

  const realClient: LawApiClient = await createDosLawClient({
    apiKey: FAKE_DOS_API_KEY,
    baseUrl: DEFAULT_LAW_BASE_URL,
    fetch: mockFetch,
  });
  assert.equal(typeof realClient.searchLaws, "function");
  assert.equal(typeof realClient.checkEffectiveness, "function");
  assert.equal(typeof realClient.verifyCitation, "function");
  assert.equal(typeof realClient.searchCaseLawPrecedents, "function");
  assert.equal(typeof realClient.getCaseLawPrecedent, "function");
  assert.equal(typeof realClient.checkBusinessRisk, "function");
  assert.equal(typeof realClient.checkInvoiceVendorRisk, "function");
});

test("/hieuluc unresolvable citation and empty /tra results render helpful Vietnamese guidance", async () => {
  let checkCalled = false;
  const spy = createSpyTelegram();
  const client = createMockLawClient({
    async verifyCitation() {
      return makeVerifyCitationResponse({
        verdict: "not_found",
        citation_exists: false,
        effective_on_date: null,
        evidence_pack: makeEvidencePack({
          confidence: "insufficient_evidence",
          evidence: [],
        }),
      });
    },
    async checkEffectiveness() {
      checkCalled = true;
      return makeEffectivenessResponse();
    },
    async searchLaws() {
      return makeEvidencePack({
        confidence: "insufficient_evidence",
        evidence: [],
        warnings: ["Không tìm thấy văn bản phù hợp."],
      });
    },
  });

  await handleTelegramUpdate(makeTelegramUpdate("/hieuluc 999/2099/NĐ-CP"), {
    lawClient: client,
    telegram: spy.sender,
  });
  assert.equal(checkCalled, false);
  assert.ok(spy.sent[0]!.text.includes("Không xác định được Canonical URI"));

  await handleTelegramUpdate(makeTelegramUpdate("/tra cụm từ không tồn tại"), {
    lawClient: client,
    telegram: spy.sender,
  });
  assert.ok(spy.sent[1]!.text.includes("Không tìm thấy điều khoản khớp"));
  assert.ok(spy.sent[1]!.text.includes("https://luat.app"));
});

test("validators: MST (10, 10-3, 12 CCCD), ISO calendar date, case-law slug, and anle.toaan.gov.vn URL", () => {
  assert.equal(isValidVietnameseTaxCode("0101234567"), true);
  assert.equal(isValidVietnameseTaxCode("0101234567-001"), true);
  assert.equal(isValidVietnameseTaxCode("001090123456"), true);
  assert.equal(isValidVietnameseTaxCode("010123456"), false);
  assert.equal(isValidVietnameseTaxCode("01012345678"), false);
  assert.equal(isValidVietnameseTaxCode("0101234567-01"), false);
  assert.equal(isValidVietnameseTaxCode("010123456A"), false);

  assert.equal(isValidIsoCalendarDate("2025-06-15"), true);
  assert.equal(isValidIsoCalendarDate("2024-02-29"), true);
  assert.equal(isValidIsoCalendarDate("2025-02-29"), false);
  assert.equal(isValidIsoCalendarDate("2025-02-30"), false);
  assert.equal(isValidIsoCalendarDate("15-06-2025"), false);

  assert.equal(isCaseLawSlugInput("an-le-so-01-2016-al"), true);
  assert.equal(isCaseLawSlugInput("AN-LE-SO-70-2023-AL"), true);
  assert.equal(isCaseLawSlugInput("thue"), false);
  assert.equal(isCaseLawSlugInput("thue-gtgt"), false);
  assert.equal(isCaseLawSlugInput("hop-dong"), false);
  assert.equal(isCaseLawSlugInput("tranh chấp đất đai"), false);
  assert.equal(isCaseLawSlugInput("-an-le-01"), false);

  assert.equal(
    sanitizeAnLeOfficialUrl("https://anle.toaan.gov.vn/webcenter/portal/anle/home"),
    "https://anle.toaan.gov.vn/webcenter/portal/anle/home"
  );
  assert.equal(sanitizeAnLeOfficialUrl("http://anle.toaan.gov.vn/anle"), null);
  assert.equal(sanitizeAnLeOfficialUrl("https://anle.toaan.gov.vn.evil.example/a"), null);
  assert.equal(sanitizeAnLeOfficialUrl("https://user:pass@anle.toaan.gov.vn/a"), null);
  assert.equal(sanitizeAnLeOfficialUrl("javascript:alert(1)"), null);
});

test("/anle <query> searches precedents, escapes HTML, verifies official URL, and includes statutory hierarchy disclaimer", async () => {
  const searchCalls: Array<{ q?: string; limit?: number }> = [];
  const spy = createSpyTelegram();
  const baseItem = makeCaseLawSearchOutput().items[0]!;
  const client = createMockLawClient({
    async searchCaseLawPrecedents(input) {
      searchCalls.push({ q: input?.q, limit: input?.limit });
      return makeCaseLawSearchOutput({
        total: 2,
        items: [
          baseItem,
          {
            ...baseItem,
            id: "id-2",
            slug: "an-le-so-02-2016-al",
            precedent_number: "Án lệ số 02/2016/AL",
            status: "superseded",
            source_url: "https://spoofed.example.com/fake-anle",
          },
        ],
      });
    },
  });

  const res = await handleTelegramUpdate(
    makeTelegramUpdate("/anle tranh chấp đất đai"),
    { lawClient: client, telegram: spy.sender }
  );

  assert.equal(res.handled, true);
  assert.equal(res.command, "anle");
  assert.deepEqual(searchCalls, [{ q: "tranh chấp đất đai", limit: 5 }]);
  const text = spy.sent[0]!.text;
  assert.ok(text.includes("Án lệ số 01/2016/AL"));
  assert.ok(text.includes("&lt;tình tiết tăng nặng&gt; &amp; đồng phạm"));
  assert.ok(text.includes("Đang áp dụng (active)"));
  assert.ok(text.includes("Đã bị thay thế (superseded)"));
  assert.ok(text.includes("https://anle.toaan.gov.vn/"));
  assert.ok(!text.includes("spoofed.example.com"));
  assert.ok(text.includes("không thay thế văn bản quy phạm pháp luật"));
});

test("/anle <slug> calls getCaseLawPrecedent and renders revoked status + verified URL + disclaimer", async () => {
  const slugs: string[] = [];
  const spy = createSpyTelegram();
  const client = createMockLawClient({
    async getCaseLawPrecedent(slug) {
      slugs.push(slug);
      return makeCaseLawDetail({
        slug,
        precedent_number: "Án lệ số 08/2016/AL",
        status: "revoked",
      });
    },
  });

  const res = await handleTelegramUpdate(
    makeTelegramUpdate("/anle AN-LE-SO-08-2016-AL"),
    { lawClient: client, telegram: spy.sender }
  );

  assert.equal(res.handled, true);
  assert.equal(res.command, "anle");
  assert.deepEqual(slugs, ["an-le-so-08-2016-al"]);
  const text = spy.sent[0]!.text;
  assert.ok(text.includes("Án lệ số 08/2016/AL"));
  assert.ok(text.includes("Đã bãi bỏ (revoked)"));
  assert.ok(text.includes("vn/bl/1999/15-1999-qh10/art-93"));
  assert.ok(text.includes("https://anle.toaan.gov.vn/"));
  assert.ok(text.includes("không thay thế văn bản quy phạm pháp luật"));

  // Slug 404 falls back cleanly to keyword search
  const fallbackSearches: string[] = [];
  const fallbackSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/anle an-le-999-2099-al"), {
    lawClient: createMockLawClient({
      async getCaseLawPrecedent() {
        throw new DosLawApiError("Not found", 404, { error: { code: "NOT_FOUND" } }, "NOT_FOUND");
      },
      async searchCaseLawPrecedents(input) {
        fallbackSearches.push(input?.q ?? "");
        return makeCaseLawSearchOutput();
      },
    }),
    telegram: fallbackSpy.sender,
  });
  assert.deepEqual(fallbackSearches, ["an-le-999-2099-al"]);
  assert.ok(fallbackSpy.sent[0]!.text.includes("Tra cứu Án lệ TANDTC"));
});

test("/mst validates 10, 10-3, 12-digit CCCD MSTs, renders PASS vs HOLD, and fails closed on errors", async () => {
  // 1. Invalid MST rejected locally without calling API
  let called = false;
  const invalidSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/mst 12345"), {
    lawClient: createMockLawClient({
      checkBusinessRisk: async () => {
        called = true;
        return makeBusinessRiskResponse();
      },
    }),
    telegram: invalidSpy.sender,
  });
  assert.equal(called, false);
  assert.ok(invalidSpy.sent[0]!.text.includes("Mã số thuế không hợp lệ"));

  // 2. Valid 10-3 branch MST -> PASS
  const passSpy = createSpyTelegram();
  const seenCodes: string[] = [];
  await handleTelegramUpdate(makeTelegramUpdate("/mst 0101234567-001"), {
    lawClient: createMockLawClient({
      checkBusinessRisk: async (req) => {
        seenCodes.push(req.tax_code);
        return makeBusinessRiskResponse({ tax_code: req.tax_code });
      },
    }),
    telegram: passSpy.sender,
  });
  assert.deepEqual(seenCodes, ["0101234567-001"]);
  assert.ok(passSpy.sent[0]!.text.includes("ĐẠT (PASS)"));
  assert.ok(passSpy.sent[0]!.text.includes("&lt;Minh &amp; Anh&gt;"));

  // 3. Valid 12-digit CCCD MST with adverse bulletin -> HOLD
  const holdSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/mst 001090123456"), {
    lawClient: createMockLawClient({
      checkBusinessRisk: async (req) =>
        makeBusinessRiskResponse({
          tax_code: req.tax_code,
          overall_status: "adverse_bulletin_recorded",
          entity_profile: {
            ...makeBusinessRiskResponse().entity_profile,
            entity_kind: "household",
            tax_status_code: "06",
            tax_status_verbatim: "NNT không hoạt động tại địa chỉ đã đăng ký",
          },
          confirmed_signals: [
            {
              record_id: "rec-1",
              notice_type: "tax_abandoned_address",
              source_name: "Tổng cục Thuế",
              notice_number: "TB-123/CCT",
              issuing_authority: "Chi cục Thuế Ba Đình",
              notice_date: "2026-01-10",
              effective_from: "2026-01-10",
              effective_to: null,
              status_summary_verbatim: "Bỏ địa chỉ kinh doanh <rủi ro cao>",
              amount_vnd: null,
              source_url: "https://tracuunnt.gdt.gov.vn/notice/123",
              synced_at: "2026-06-15T00:00:00Z",
              match_confidence: "exact_mst",
              is_active: true,
            },
          ],
        }),
    }),
    telegram: holdSpy.sender,
  });
  assert.ok(holdSpy.sent[0]!.text.includes("CHẶN THANH TOÁN (HOLD)"));
  assert.ok(holdSpy.sent[0]!.text.includes("&lt;rủi ro cao&gt;"));

  // 4. Fail-closed HOLD on API/network error + secret redaction
  const errSpy = createSpyTelegram();
  const res = await handleTelegramUpdate(makeTelegramUpdate("/mst 0101234567"), {
    lawClient: createMockLawClient({
      checkBusinessRisk: async () => {
        throw new TypeError(`fetch failed using ${FAKE_DOS_API_KEY}`);
      },
    }),
    telegram: errSpy.sender,
    secrets: [FAKE_BOT_TOKEN, FAKE_DOS_API_KEY],
  });
  assert.equal(res.error, true);
  assert.ok(errSpy.sent[0]!.text.includes("CHẶN THANH TOÁN (HOLD)"));
  assert.ok(!errSpy.sent[0]!.text.includes(FAKE_DOS_API_KEY));
});

test("/hoadon parses arguments, preserves point-in-time issued_before_notice, renders HOLD vs PASS, and fails closed", async () => {
  // 1. Argument parsing checks
  const parsedFull = parseInvoiceCommandArgs(
    "0101234567 2025-06-15 vat_einvoice 25000000"
  );
  assert.equal(parsedFull.ok, true);
  if (parsedFull.ok) {
    assert.deepEqual(parsedFull.params, {
      tax_code: "0101234567",
      invoice_date: "2025-06-15",
      invoice_type: "vat_einvoice",
      invoice_amount_vnd: 25_000_000,
    });
  }

  const parsedAmountOnly = parseInvoiceCommandArgs("0101234567 2025-06-15 15,000,000");
  assert.equal(parsedAmountOnly.ok, true);
  if (parsedAmountOnly.ok) {
    assert.deepEqual(parsedAmountOnly.params, {
      tax_code: "0101234567",
      invoice_date: "2025-06-15",
      invoice_amount_vnd: 15_000_000,
    });
  }

  // Vietnamese dot thousands separators must never be misparsed as decimals
  const parsedDotThousands20k = parseInvoiceCommandArgs("0101234567 2025-06-15 20.000");
  assert.equal(parsedDotThousands20k.ok, true);
  if (parsedDotThousands20k.ok) {
    assert.equal(parsedDotThousands20k.params.invoice_amount_vnd, 20_000);
  }
  const parsedDotThousands25m = parseInvoiceCommandArgs(
    "0101234567 2025-06-15 vat_einvoice 25.000.000"
  );
  assert.equal(parsedDotThousands25m.ok, true);
  if (parsedDotThousands25m.ok) {
    assert.equal(parsedDotThousands25m.params.invoice_amount_vnd, 25_000_000);
  }
  assert.equal(parseInvoiceCommandArgs("0101234567 2025-06-15 20.5").ok, false);
  assert.equal(parseInvoiceCommandArgs("0101234567 2025-06-15 20.000.00").ok, false);

  const parsedBadDate = parseInvoiceCommandArgs("0101234567 2025-02-30");
  assert.equal(parsedBadDate.ok, false);

  // 2. Clean invoice -> PASS
  const passSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/hoadon 0101234567 2025-06-15 vat_einvoice 25000000"),
    {
      lawClient: createMockLawClient(),
      telegram: passSpy.sender,
    }
  );
  assert.ok(passSpy.sent[0]!.text.includes("ĐẠT (PASS)"));
  assert.ok(passSpy.sent[0]!.text.includes("5.000.000 đ"));

  // 3. Point-in-time issued_before_notice preserved (even when seller currently has adverse status)
  const beforeNoticeSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/hoadon 0101234567 2025-03-01 vat_einvoice 10000000"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async (req) =>
          makeInvoiceVendorRiskResponse({
            tax_code: req.tax_code,
            invoice_date: req.invoice_date,
            temporal_verdict: "issued_before_notice",
            earliest_subsequent_adverse_notice_date: "2025-08-01",
            explanatory_dossier_checklist: [
              {
                item_code: "bank_slip",
                title_vi: "Chứng từ thanh toán không dùng tiền mặt",
                required_level: "mandatory",
                notes_vi: "Lưu ủy nhiệm chi / sao kê ngân hàng <bản gốc>",
              },
            ],
            business_risk_summary: makeBusinessRiskResponse({
              overall_status: "adverse_bulletin_recorded",
              entity_profile: {
                ...makeBusinessRiskResponse().entity_profile,
                tax_status_code: "06",
              },
            }),
          }),
      }),
      telegram: beforeNoticeSpy.sender,
    }
  );
  const beforeText = beforeNoticeSpy.sent[0]!.text;
  assert.ok(beforeText.includes("issued_before_notice"));
  assert.ok(beforeText.includes("ĐẠT (PASS — issued_before_notice)"));
  assert.ok(!beforeText.includes("CHẶN THANH TOÁN (HOLD)"));
  assert.ok(beforeText.includes("2025-08-01"));
  assert.ok(beforeText.includes("&lt;bản gốc&gt;"));

  // 4. Issued during adverse notice window -> HOLD
  const holdSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/hoadon 0101234567 2025-09-01 pos_cash_register 8000000"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async (req) =>
          makeInvoiceVendorRiskResponse({
            tax_code: req.tax_code,
            invoice_date: req.invoice_date,
            temporal_verdict: "issued_during_adverse_notice_window",
            triggering_notices: [
              {
                record_id: "trig-1",
                notice_type: "tax_high_risk_invoice",
                source_name: "Tổng cục Thuế",
                notice_number: "TB-999/CT",
                issuing_authority: "Cục Thuế TP.HCM",
                notice_date: "2025-08-01",
                effective_from: "2025-08-01",
                effective_to: null,
                status_summary_verbatim: "Người bán thuộc danh sách rủi ro cao về hóa đơn",
                amount_vnd: null,
                source_url: "https://hoadondientu.gdt.gov.vn/notice/999",
                synced_at: "2026-06-15T00:00:00Z",
                match_confidence: "exact_mst",
                is_active: true,
              },
            ],
          }),
      }),
      telegram: holdSpy.sender,
    }
  );
  assert.ok(holdSpy.sent[0]!.text.includes("CHẶN THANH TOÁN (HOLD)"));
  assert.ok(holdSpy.sent[0]!.text.includes("TB-999/CT"));

  // 4b. Degraded business_risk_summary under no_notice_recorded_verify_directly -> fail-closed HOLD
  const degradedSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/hoadon 0101234567 2025-06-15 vat_einvoice 25000000"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async () =>
          makeInvoiceVendorRiskResponse({
            temporal_verdict: "no_notice_recorded_verify_directly",
            business_risk_summary: makeBusinessRiskResponse({
              entity_profile: {
                ...makeBusinessRiskResponse().entity_profile,
                degraded: true,
              },
            }),
          }),
      }),
      telegram: degradedSpy.sender,
    }
  );
  assert.ok(degradedSpy.sent[0]!.text.includes("CHẶN THANH TOÁN (HOLD)"));

  // 5. Fail-closed HOLD on API 503 error
  const failSpy = createSpyTelegram();
  const failRes = await handleTelegramUpdate(
    makeTelegramUpdate("/hoadon 0101234567 2025-09-01"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async () => {
          throw new DosLawApiError("Service unavailable", 503, {
            error: { code: "INTERNAL_ERROR" },
          });
        },
      }),
      telegram: failSpy.sender,
    }
  );
  assert.equal(failRes.error, true);
  assert.ok(failSpy.sent[0]!.text.includes("CHẶN THANH TOÁN (HOLD)"));
});

test("template ID, official gov URL, and pinned .docx download path validators enforce strict security rules", () => {
  // Template ID validation
  assert.equal(isValidTemplateId("proc:1.001234"), true);
  assert.equal(isValidTemplateId("app:vn_nd_2020_123-form-1"), true);
  assert.equal(isValidTemplateId("curated:hdld-khong-xac-dinh-thoi-han"), true);
  assert.equal(isValidTemplateId("curated:a"), true); // length 9
  assert.equal(isValidTemplateId("curated:" + "a".repeat(120)), true); // length 128
  assert.equal(isValidTemplateId("curated:" + "a".repeat(121)), false); // length 129
  assert.equal(isValidTemplateId("curated:"), false); // length 8
  assert.equal(isValidTemplateId("curated:Upper-Case"), false);
  assert.equal(isValidTemplateId("proc:../etc/passwd"), false);
  assert.equal(isValidTemplateId("proc:1.001\n234"), false);
  assert.equal(isValidTemplateId("đăng ký doanh nghiệp"), false);

  assert.equal(isValidCuratedTemplateId("curated:hdld-thu-viec"), true);
  assert.equal(isValidCuratedTemplateId("proc:1.001234"), false);
  assert.equal(isValidCuratedTemplateId("curated:bad_slug"), false);
  assert.equal(isValidCuratedTemplateId("curated:-leading"), false);
  assert.equal(isValidCuratedTemplateId("curated:trailing-"), false);

  // Official gov.vn / vbpl.vn / quochoi.vn HTTPS URL sanitization
  assert.equal(
    sanitizeOfficialGovUrl("https://dichvucong.gov.vn/p/home/dvc.html"),
    "https://dichvucong.gov.vn/p/home/dvc.html"
  );
  assert.equal(
    sanitizeOfficialGovUrl("https://thutuc.dichvucong.gov.vn:443/form.pdf"),
    "https://thutuc.dichvucong.gov.vn/form.pdf"
  );
  assert.equal(
    sanitizeOfficialGovUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"),
    "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"
  );
  assert.equal(
    sanitizeOfficialGovUrl("https://www.vbpl.vn/file.docx"),
    "https://www.vbpl.vn/file.docx"
  );
  assert.equal(
    sanitizeOfficialGovUrl("https://quochoi.vn/doc/123"),
    "https://quochoi.vn/doc/123"
  );
  assert.equal(
    sanitizeOfficialGovUrl("https://duthaoonline.quochoi.vn/doc.pdf"),
    "https://duthaoonline.quochoi.vn/doc.pdf"
  );

  // Rejected URLs
  assert.equal(sanitizeOfficialGovUrl("http://dichvucong.gov.vn/form.pdf"), null);
  assert.equal(sanitizeOfficialGovUrl("https://gov.vn/form.pdf"), null);
  assert.equal(sanitizeOfficialGovUrl("https://gov.vn.evil.com/form.pdf"), null);
  assert.equal(sanitizeOfficialGovUrl("https://evil-gov.vn/form.pdf"), null);
  assert.equal(sanitizeOfficialGovUrl("https://vbpl.vn.evil.com/form.pdf"), null);
  assert.equal(sanitizeOfficialGovUrl("https://quochoi.vn.evil.com/form.pdf"), null);
  assert.equal(sanitizeOfficialGovUrl("https://example.com/form.pdf"), null);
  assert.equal(
    sanitizeOfficialGovUrl("https://user:pass@dichvucong.gov.vn/form.pdf"),
    null
  );
  assert.equal(
    sanitizeOfficialGovUrl("https://dichvucong.gov.vn:8443/form.pdf"),
    null
  );
  assert.equal(sanitizeOfficialGovUrl("javascript:alert(1)"), null);
  assert.equal(
    sanitizeOfficialGovUrl("https://dichvucong.gov.vn/form.pdf\nInjected"),
    null
  );
  assert.equal(
    sanitizeOfficialGovUrl("https://dichvucong.gov.vn/form with spaces.pdf"),
    null
  );
  assert.equal(
    sanitizeOfficialGovUrl("https://dichvucong.gov.vn/" + "a".repeat(2040)),
    null
  );

  // Pinned-origin .docx download path resolution
  assert.equal(
    resolvePinnedDocxDownloadUrl(
      "/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx"
    ),
    "https://api.dos.ai/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx"
  );
  assert.equal(
    resolvePinnedDocxDownloadUrl(
      "/v1/law/templates/curated:hdld-thu-viec/docx",
      "https://staging.api.dos.ai/v1/law"
    ),
    "https://staging.api.dos.ai/v1/law/templates/curated:hdld-thu-viec/docx"
  );
  // Reject non-matching paths, query/hash, traversal, external origins, or non-HTTPS API base
  assert.equal(
    resolvePinnedDocxDownloadUrl("https://evil.example/v1/law/templates/curated:hdld/docx"),
    null
  );
  assert.equal(
    resolvePinnedDocxDownloadUrl("//evil.example/v1/law/templates/curated:hdld/docx"),
    null
  );
  assert.equal(
    resolvePinnedDocxDownloadUrl("/v1/law/templates/curated:hdld/docx?redirect=evil"),
    null
  );
  assert.equal(
    resolvePinnedDocxDownloadUrl("/v1/law/templates/curated:hdld/docx#frag"),
    null
  );
  assert.equal(
    resolvePinnedDocxDownloadUrl("/v1/law/templates/proc:1.001234/docx"),
    null
  );
  assert.equal(
    resolvePinnedDocxDownloadUrl("/v1/law/templates/curated:Upper/docx"),
    null
  );
  assert.equal(
    resolvePinnedDocxDownloadUrl("/v1/law/templates/curated:" + "a".repeat(121) + "/docx"),
    null
  );
  assert.equal(
    resolvePinnedDocxDownloadUrl(
      "/v1/law/templates/curated:hdld-thu-viec/docx",
      "http://127.0.0.1:8787/v1/law"
    ),
    null
  );
  assert.equal(
    resolvePinnedDocxDownloadUrl(
      "/v1/law/templates/curated:hdld-thu-viec/docx",
      "https://user:pass@api.dos.ai/v1/law"
    ),
    null
  );
});

test("/bieumau searches official templates, fetches by ID, escapes HTML, and blocks untrusted URLs", async () => {
  // 1. /help includes /bieumau and /hopdong
  const helpSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/help"), {
    lawClient: createMockLawClient(),
    telegram: helpSpy.sender,
  });
  assert.ok(helpSpy.sent[0]!.text.includes("/bieumau"));
  assert.ok(helpSpy.sent[0]!.text.includes("/hopdong"));

  // 2. Empty /bieumau returns usage hint without API call
  let apiCalls = 0;
  const usageSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/bieumau"), {
    lawClient: createMockLawClient({
      listTemplates: async () => {
        apiCalls++;
        return makeTemplatesListResponse();
      },
      getTemplate: async () => {
        apiCalls++;
        return makeOfficialTemplateDetail();
      },
    }),
    telegram: usageSpy.sender,
  });
  assert.equal(apiCalls, 0);
  assert.ok(usageSpy.sent[0]!.text.includes("Cách dùng"));
  assert.ok(usageSpy.sent[0]!.text.includes("/bieumau"));

  // 3. Malformed prefixed ID is rejected locally without API call
  const badIdSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/bieumau proc:../etc/passwd"), {
    lawClient: createMockLawClient({
      listTemplates: async () => {
        apiCalls++;
        return makeTemplatesListResponse();
      },
      getTemplate: async () => {
        apiCalls++;
        return makeOfficialTemplateDetail();
      },
    }),
    telegram: badIdSpy.sender,
  });
  assert.equal(apiCalls, 0);
  assert.ok(badIdSpy.sent[0]!.text.includes("Mã biểu mẫu không hợp lệ"));

  // 4. Keyword search calls listTemplates({ q, limit: 5 }) and escapes HTML + verifies gov.vn URLs
  let capturedListParams: unknown;
  const searchSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate('/bieumau đăng ký <doanh nghiệp> & "TNHH"'),
    {
      lawClient: createMockLawClient({
        listTemplates: async (params) => {
          capturedListParams = params;
          return makeTemplatesListResponse({
            items: [
              makeOfficialTemplateDetail(),
              makeOfficialTemplateDetail({
                id: "app:spoof-1",
                title: "Mẫu giả mạo <script>alert(1)</script>",
                download_url: "https://gov.vn.evil.example/malware.exe",
              }),
            ],
            pagination: { page: 1, limit: 5, total_items: 2, total_pages: 1 },
          });
        },
      }),
      telegram: searchSpy.sender,
    }
  );
  assert.deepEqual(capturedListParams, {
    q: 'đăng ký <doanh nghiệp> & "TNHH"',
    limit: 5,
  });
  const searchText = searchSpy.sent[0]!.text;
  assert.ok(searchText.includes("&lt;TNHH&gt; &amp; &quot;phụ lục&quot;"));
  assert.ok(searchText.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(!searchText.includes("<script>"));
  assert.ok(
    searchText.includes(
      'href="https://dichvucong.gov.vn/p/home/dvc-download.html?id=1001234"'
    )
  );
  assert.ok(!searchText.includes("gov.vn.evil.example"));
  assert.ok(searchText.includes("đã ẩn"));

  // 5. Detail fetch by valid template ID calls getTemplate(id) and blocks spoofed source_url
  let capturedId: string | undefined;
  const detailSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/bieumau proc:1.001234"), {
    lawClient: createMockLawClient({
      getTemplate: async (id) => {
        capturedId = id;
        return makeOfficialTemplateDetail({
          source_url: "http://vbpl.vn/insecure-http",
        });
      },
    }),
    telegram: detailSpy.sender,
  });
  assert.equal(capturedId, "proc:1.001234");
  const detailText = detailSpy.sent[0]!.text;
  assert.ok(detailText.includes("proc:1.001234"));
  assert.ok(detailText.includes("01/2021/TT-BKHĐT"));
  assert.ok(
    detailText.includes(
      'href="https://dichvucong.gov.vn/p/home/dvc-download.html?id=1001234"'
    )
  );
  assert.ok(!detailText.includes("http://vbpl.vn/insecure-http"));
  assert.ok(detailText.length <= TELEGRAM_MAX_MESSAGE_LENGTH);

  // 6. Secret redaction when /bieumau API call throws
  const errSpy = createSpyTelegram();
  const loggedErrors: string[] = [];
  const errRes = await handleTelegramUpdate(
    makeTelegramUpdate("/bieumau proc:1.001234"),
    {
      lawClient: createMockLawClient({
        getTemplate: async () => {
          throw new DosLawApiError(
            `Upstream failure with ${FAKE_DOS_API_KEY}`,
            418,
            { error: { code: "UPSTREAM_ERROR" } }
          );
        },
      }),
      telegram: errSpy.sender,
      secrets: [FAKE_DOS_API_KEY],
      onError: (msg) => loggedErrors.push(msg),
    }
  );
  assert.equal(errRes.error, true);
  assert.ok(!errSpy.sent[0]!.text.includes(FAKE_DOS_API_KEY));
  assert.ok(!loggedErrors.join("\n").includes(FAKE_DOS_API_KEY));
});

test("/hopdong searches curated contracts, fetches curated:<slug>, renders placeholders/compliance notes & pinned .docx URL", async () => {
  // 1. Empty /hopdong returns usage hint without API call
  let apiCalls = 0;
  const usageSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/hopdong"), {
    lawClient: createMockLawClient({
      listTemplates: async () => {
        apiCalls++;
        return makeTemplatesListResponse();
      },
      getTemplate: async () => {
        apiCalls++;
        return makeCuratedContractDetail();
      },
    }),
    telegram: usageSpy.sender,
  });
  assert.equal(apiCalls, 0);
  assert.ok(usageSpy.sent[0]!.text.includes("Cách dùng"));
  assert.ok(usageSpy.sent[0]!.text.includes("curated:"));

  // 2. Malformed curated: ID is rejected locally without API call
  const badCuratedSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/hopdong curated:INVALID_SLUG!"),
    {
      lawClient: createMockLawClient({
        getTemplate: async () => {
          apiCalls++;
          return makeCuratedContractDetail();
        },
      }),
      telegram: badCuratedSpy.sender,
    }
  );
  assert.equal(apiCalls, 0);
  assert.ok(badCuratedSpy.sent[0]!.text.includes("Mã hợp đồng mẫu không hợp lệ"));

  // 3. Keyword search passes source_type: "curated_contract" and resolves pinned .docx link
  let capturedListParams: unknown;
  const searchSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/hopdong hợp đồng lao động"),
    {
      lawClient: createMockLawClient({
        listTemplates: async (params) => {
          capturedListParams = params;
          return makeTemplatesListResponse({
            items: [
              makeCuratedContractDetail(),
              makeCuratedContractDetail({
                id: "curated:spoof-docx-contract",
                title: "Hợp đồng có đường dẫn giả",
                docx_download_path: "https://evil.example/steal.docx",
              }),
            ],
            pagination: { page: 1, limit: 5, total_items: 2, total_pages: 1 },
          });
        },
      }),
      telegram: searchSpy.sender,
      apiBaseUrl: "https://api.dos.ai/v1/law",
    }
  );
  assert.deepEqual(capturedListParams, {
    q: "hợp đồng lao động",
    source_type: "curated_contract",
    limit: 5,
  });
  const searchText = searchSpy.sent[0]!.text;
  assert.ok(
    searchText.includes(
      'href="https://api.dos.ai/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx"'
    )
  );
  assert.ok(!searchText.includes("evil.example"));
  assert.ok(searchText.includes("Đường dẫn tải .docx không hợp lệ"));

  // 4. Detail fetch by curated:<slug> displays placeholders, compliance notes, legal bases & pinned .docx URL
  let capturedId: string | undefined;
  const detailSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/hopdong curated:hdld-khong-xac-dinh-thoi-han"),
    {
      lawClient: createMockLawClient({
        getTemplate: async (id) => {
          capturedId = id;
          return makeCuratedContractDetail();
        },
      }),
      telegram: detailSpy.sender,
      apiBaseUrl: "https://custom.api.dos.ai/v1/law",
    }
  );
  assert.equal(capturedId, "curated:hdld-khong-xac-dinh-thoi-han");
  const detailText = detailSpy.sent[0]!.text;
  assert.ok(detailText.includes("Trường cần điền (4)"));
  assert.ok(detailText.includes("{{TEN_CONG_TY}}"));
  assert.ok(detailText.includes("{{DIA_DIEM_LAM_VIEC_&lt;A&amp;B&gt;}}"));
  assert.ok(detailText.includes("Lưu ý tuân thủ (2)"));
  assert.ok(detailText.includes("&lt;thời gian thử việc&gt;"));
  assert.ok(detailText.includes("45/2019/QH14"));
  assert.ok(
    detailText.includes(
      'href="https://custom.api.dos.ai/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx"'
    )
  );
  assert.ok(
    detailText.includes('href="https://quochoi.vn/bo-luat-lao-dong-2019"')
  );
  assert.ok(detailText.length <= TELEGRAM_MAX_MESSAGE_LENGTH);

  // 5. Non-HTTPS apiBaseUrl suppresses .docx <a href> (fail-closed)
  const httpBaseSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/hopdong curated:hdld-khong-xac-dinh-thoi-han"),
    {
      lawClient: createMockLawClient({
        getTemplate: async () => makeCuratedContractDetail(),
      }),
      telegram: httpBaseSpy.sender,
      apiBaseUrl: "http://127.0.0.1:8787/v1/law",
    }
  );
  assert.ok(!httpBaseSpy.sent[0]!.text.includes("127.0.0.1"));
  assert.ok(httpBaseSpy.sent[0]!.text.includes("đã ẩn"));

  // 6. Empty /hopdong search renders helpful fallback
  const emptySpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/hopdong từ khóa không tồn tại"),
    {
      lawClient: createMockLawClient({
        listTemplates: async () =>
          makeTemplatesListResponse({
            items: [],
            pagination: { page: 1, limit: 5, total_items: 0, total_pages: 0 },
          }),
      }),
      telegram: emptySpy.sender,
    }
  );
  assert.ok(emptySpy.sent[0]!.text.includes("Không tìm thấy hợp đồng mẫu"));

  // 7. Oversized queries (>200 chars, including surrogate pair boundary) are clamped to <= 200 chars for SDK compliance
  let capturedBieumauQ = "";
  let capturedHopdongQ = "";
  const longQuery = "a".repeat(199) + "📄" + "b".repeat(50);
  const longSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate(`/bieumau ${longQuery}`), {
    lawClient: createMockLawClient({
      listTemplates: async (params) => {
        capturedBieumauQ = params?.q ?? "";
        return makeTemplatesListResponse();
      },
    }),
    telegram: longSpy.sender,
  });
  await handleTelegramUpdate(makeTelegramUpdate(`/hopdong ${longQuery}`), {
    lawClient: createMockLawClient({
      listTemplates: async (params) => {
        capturedHopdongQ = params?.q ?? "";
        return makeTemplatesListResponse();
      },
    }),
    telegram: longSpy.sender,
  });
  assert.ok(capturedBieumauQ.length > 0 && capturedBieumauQ.length <= 200);
  assert.equal(capturedBieumauQ.length, 199); // did not split surrogate pair at index 199
  assert.ok(capturedHopdongQ.length > 0 && capturedHopdongQ.length <= 200);
  assert.equal(capturedHopdongQ.length, 199);
});

test("parseCatalogCommandArgs validates q (<= 160 chars) and inline filters (domain:, loai:, nam:)", () => {
  assert.equal(CATALOG_QUERY_MAX_LENGTH, 160);

  // Empty args returns usage hint
  const emptyRes = parseCatalogCommandArgs("   ");
  assert.equal(emptyRes.ok, false);
  if (!emptyRes.ok) {
    assert.ok(emptyRes.errorHtml.includes("/danhmuc"));
  }

  // Exact 160-char boundary after trimming passes
  const exact160 = "a".repeat(160);
  const ok160 = parseCatalogCommandArgs(`   ${exact160}   `);
  assert.equal(ok160.ok, true);
  if (ok160.ok) {
    assert.equal(ok160.params.q, exact160);
    assert.equal(ok160.params.limit, 5);
  }

  // 161-char q fails before HTTP call with Vietnamese error
  const over160 = "a".repeat(161);
  const err161 = parseCatalogCommandArgs(over160);
  assert.equal(err161.ok, false);
  if (!err161.ok) {
    assert.ok(err161.errorHtml.includes("161/160"));
    assert.ok(err161.errorHtml.includes("quá dài"));
  }

  // Free-text q combined with inline filters in any order
  const combined = parseCatalogCommandArgs(
    "  hóa đơn DOMAIN:Tax điện tử LOAI:Nghi_Dinh NAM:2024  "
  );
  assert.equal(combined.ok, true);
  if (combined.ok) {
    assert.deepEqual(combined.params, {
      q: "hóa đơn điện tử",
      domain: "tax",
      doc_type: "nghi_dinh",
      year: 2024,
      limit: 5,
    });
  }

  // Inline filters only (without free-text q)
  const filterOnly = parseCatalogCommandArgs("domain:lao-dong loai:vbhn nam:2025");
  assert.equal(filterOnly.ok, true);
  if (filterOnly.ok) {
    assert.deepEqual(filterOnly.params, {
      domain: "lao-dong",
      doc_type: "vbhn",
      year: 2025,
      limit: 5,
    });
  }

  // Invalid domain, loai, and nam are rejected with escaped HTML errors
  const badDomain = parseCatalogCommandArgs("thuế domain:<script>");
  assert.equal(badDomain.ok, false);
  if (!badDomain.ok) {
    assert.ok(!badDomain.errorHtml.includes("<script>"));
    assert.ok(badDomain.errorHtml.includes("&lt;script&gt;"));
  }

  const badDocType = parseCatalogCommandArgs("thuế loai:unknown_type");
  assert.equal(badDocType.ok, false);
  if (!badDocType.ok) {
    assert.ok(badDocType.errorHtml.includes("loai:"));
  }

  for (const invalidNam of ["nam:24", "nam:abcd", "nam:1944", "nam:2101"]) {
    const badYear = parseCatalogCommandArgs(`thuế ${invalidNam}`);
    assert.equal(badYear.ok, false);
  }
});

test("/danhmuc calls browseCatalog, validates q before HTTP, escapes HTML, separates VBHN, verifies URLs, and shows degraded banner", async () => {
  // 1. Empty /danhmuc shows usage hint without calling browseCatalog
  let calledOnEmpty = false;
  const emptyHintSpy = createSpyTelegram();
  const emptyHintRes = await handleTelegramUpdate(makeTelegramUpdate("/danhmuc"), {
    lawClient: createMockLawClient({
      browseCatalog: async () => {
        calledOnEmpty = true;
        return makeBrowseCatalogOutput();
      },
    }),
    telegram: emptyHintSpy.sender,
  });
  assert.equal(emptyHintRes.handled, true);
  assert.equal(emptyHintRes.command, "danhmuc");
  assert.equal(calledOnEmpty, false);
  assert.ok(emptyHintSpy.sent[0]!.text.includes("Cách dùng <code>/danhmuc</code>"));
  assert.ok(emptyHintSpy.sent[0]!.text.includes("160"));

  // 2. q > 160 chars is rejected BEFORE any HTTP call
  let calledOnTooLong = false;
  const tooLongSpy = createSpyTelegram();
  const tooLongRes = await handleTelegramUpdate(
    makeTelegramUpdate(`/danhmuc ${"x".repeat(161)}`),
    {
      lawClient: createMockLawClient({
        browseCatalog: async () => {
          calledOnTooLong = true;
          return makeBrowseCatalogOutput();
        },
      }),
      telegram: tooLongSpy.sender,
    }
  );
  assert.equal(tooLongRes.handled, true);
  assert.equal(calledOnTooLong, false);
  assert.ok(tooLongSpy.sent[0]!.text.includes("161/160"));

  // 3. Invalid inline filter is rejected BEFORE any HTTP call
  let calledOnBadFilter = false;
  const badFilterSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/danhmuc thuế loai:invalid_doc"),
    {
      lawClient: createMockLawClient({
        browseCatalog: async () => {
          calledOnBadFilter = true;
          return makeBrowseCatalogOutput();
        },
      }),
      telegram: badFilterSpy.sender,
    }
  );
  assert.equal(calledOnBadFilter, false);
  assert.ok(badFilterSpy.sent[0]!.text.includes("không hợp lệ"));

  // 4. Valid /danhmuc with q + inline filters escapes HTML, keeps verified gov URL, separates VBHN, and omits degraded banner when not degraded
  const capturedCalls: Array<BrowseCatalogInput | undefined> = [];
  const validSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate(
      "/danhmuc hóa đơn <xml> domain:tax loai:nd nam:2020"
    ),
    {
      lawClient: createMockLawClient({
        browseCatalog: async (params) => {
          capturedCalls.push(params);
          return makeBrowseCatalogOutput({
            degraded: false,
            items: [
              {
                doc_uri: "vn/nd/2020/123-nd-cp",
                doc_number: "123/2020/NĐ-CP",
                title: "Nghị định về hóa đơn <điện tử> & chứng từ",
                doc_type: "nd",
                doc_type_label: "Nghị định",
                issuer: "Chính phủ",
                issued_date: "2020-10-19",
                effective_date: "2022-07-01",
                domains: ["tax"],
                effectiveness_status: "effective",
                official_url:
                  "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
                quality_tier: "gold",
              },
              {
                doc_uri: "vn/vbhn/2025/05-vbhn-btc",
                doc_number: "05/VBHN-BTC",
                title: "Văn bản hợp nhất Nghị định về hóa đơn <bản hợp nhất>",
                doc_type: "vbhn",
                doc_type_label: "Văn bản hợp nhất",
                issuer: "Bộ Tài chính",
                issued_date: "2025-03-10",
                effective_date: null,
                domains: ["tax"],
                effectiveness_status: "effective",
                official_url: "https://evil.example.com/phish.pdf",
                quality_tier: "silver",
              },
            ],
            pagination: { page: 1, limit: 5, total_items: 2, total_pages: 1 },
          });
        },
      }),
      telegram: validSpy.sender,
    }
  );
  assert.equal(capturedCalls.length, 1);
  assert.deepEqual(capturedCalls[0], {
    q: "hóa đơn <xml>",
    domain: "tax",
    doc_type: "nd",
    year: 2020,
    limit: 5,
  });
  const validText = validSpy.sent[0]!.text;
  assert.ok(!validText.includes("DEGRADED"));
  assert.ok(!validText.includes("Cache-Control: no-store"));
  assert.ok(!validText.includes("<xml>"));
  assert.ok(validText.includes("&lt;xml&gt;"));
  assert.ok(!validText.includes("<điện tử>"));
  assert.ok(validText.includes("&lt;điện tử&gt; &amp; chứng từ"));
  assert.ok(validText.includes("123/2020/NĐ-CP"));
  assert.ok(validText.includes("Còn hiệu lực"));
  assert.ok(
    validText.includes(
      'href="https://vanban.chinhphu.vn/default.aspx?pageid=27160&amp;docid=201371"'
    )
  );
  // VBHN non-operative separation notice is present
  assert.ok(validText.includes("05/VBHN-BTC"));
  assert.ok(validText.includes("Lưu ý VBHN"));
  assert.ok(validText.includes("không thay thế văn bản quy phạm pháp luật gốc"));
  // Spoofed official_url is blocked
  assert.ok(!validText.includes("evil.example.com"));
  assert.ok(validText.includes("đã ẩn"));
  assert.ok(validText.length <= TELEGRAM_MAX_MESSAGE_LENGTH);

  // 5. Degraded response visibly prepends prominent HTML-escaped degraded banner BEFORE header
  const degradedSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/danhmuc thuế thu nhập"), {
    lawClient: createMockLawClient({
      browseCatalog: async () => makeBrowseCatalogOutput({ degraded: true }),
    }),
    telegram: degradedSpy.sender,
  });
  const degradedText = degradedSpy.sent[0]!.text;
  assert.ok(degradedText.startsWith(CATALOG_DEGRADED_BANNER_HTML));
  assert.ok(degradedText.includes("DEGRADED"));
  assert.ok(degradedText.includes("partial/fallback"));
  assert.ok(degradedText.includes("Cache-Control: no-store"));
  assert.ok(
    degradedText.indexOf("DEGRADED") <
      degradedText.indexOf("Danh mục văn bản pháp luật")
  );

  // 6. Empty degraded response STILL prepends degraded banner
  const emptyDegradedText = formatCatalogResult(
    { q: "không có kết quả" },
    makeBrowseCatalogOutput({
      degraded: true,
      items: [],
      pagination: { page: 1, limit: 5, total_items: 0, total_pages: 0 },
    })
  );
  assert.ok(emptyDegradedText.startsWith(CATALOG_DEGRADED_BANNER_HTML));
  assert.ok(emptyDegradedText.includes("Không tìm thấy văn bản pháp luật nào"));
  assert.ok(emptyDegradedText.length <= TELEGRAM_MAX_MESSAGE_LENGTH);
});

test("/hs validates 21 regimes & HS codes pre-HTTP, escapes HTML, and works against offline loopback mock server", async () => {
  assert.equal(HS_TARIFF_REGIMES.length, 21);
  assert.equal(normalizeHsCodeInput("8471.30.20"), "84713020");
  assert.equal(normalizeHsCodeInput("8471302"), null);
  assert.equal(normalizeHsCodeInput("../84713020"), null);
  assert.equal(sanitizeHsSourceUrl("https://vanban.chinhphu.vn/?docid=1"), "https://vanban.chinhphu.vn/?docid=1");
  assert.equal(sanitizeHsSourceUrl("http://vanban.chinhphu.vn/?docid=1"), null);
  assert.equal(sanitizeHsSourceUrl("javascript:alert(1)"), null);

  assert.equal(parseHsCommandArgs("84713020 10000 INVALID").ok, false);
  assert.equal(parseHsCommandArgs("84713020 -100 EVFTA").ok, false);
  assert.equal(parseHsCommandArgs("calc 84713020 10000 EVFTA USD").ok, false);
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
    // 1. Keyword search (HTML escaped)
    const searchSpy = createSpyTelegram();
    await handleTelegramUpdate(makeTelegramUpdate("/hs laptop"), {
      lawClient,
      telegram: searchSpy.sender,
      secrets: [FAKE_DOS_API_KEY],
    });
    const searchText = searchSpy.sent[0]!.text;
    assert.ok(searchText.length <= TELEGRAM_MAX_MESSAGE_LENGTH);
    assert.ok(searchText.includes("8471.30.20"));
    assert.ok(searchText.includes("&lt;notebook&gt;"));
    assert.ok(searchText.includes(LUAT_HS_CODE_URL));
    assert.ok(searchText.includes(HS_TARIFF_DISCLAIMER_HTML));

    // 2. 8-digit detail
    const detailSpy = createSpyTelegram();
    await handleTelegramUpdate(makeTelegramUpdate("/hs 8471.30.20"), {
      lawClient,
      telegram: detailSpy.sender,
      secrets: [FAKE_DOS_API_KEY],
    });
    const detailText = detailSpy.sent[0]!.text;
    assert.ok(detailText.includes("Chi tiết mã HS"));
    assert.ok(detailText.includes("EVFTA"));
    assert.ok(detailText.includes(LUAT_HS_CODE_URL));
    assert.ok(detailText.includes(HS_TARIFF_DISCLAIMER_HTML));

    // 3. Duty calculation
    const calcSpy = createSpyTelegram();
    await handleTelegramUpdate(makeTelegramUpdate("/hs calc 84713020 10000 EVFTA"), {
      lawClient,
      telegram: calcSpy.sender,
      secrets: [FAKE_DOS_API_KEY],
    });
    const calcText = calcSpy.sent[0]!.text;
    assert.ok(calcText.includes("Ước tính thuế nhập khẩu"));
    assert.ok(calcText.includes("EVFTA"));
    assert.ok(calcText.includes(LUAT_HS_CODE_URL));
    assert.ok(calcText.includes(HS_TARIFF_DISCLAIMER_HTML));
    assert.equal(seenRequests.length, 3);

    // 4. Invalid input rejected pre-HTTP (no 4th request)
    const badSpy = createSpyTelegram();
    await handleTelegramUpdate(makeTelegramUpdate("/hs 8471302"), {
      lawClient,
      telegram: badSpy.sender,
    });
    assert.equal(seenRequests.length, 3);
    assert.ok(badSpy.sent[0]!.text.includes("Mã HS không hợp lệ"));
    assert.ok(badSpy.sent[0]!.text.includes(HS_TARIFF_DISCLAIMER_HTML));

    // 5. Missing requested regime shows explicit notice and generic heading
    const missingRegimeSpy = createSpyTelegram();
    await handleTelegramUpdate(makeTelegramUpdate("/hs 84713020 CPTPP"), {
      lawClient,
      telegram: missingRegimeSpy.sender,
    });
    const missingText = missingRegimeSpy.sent[0]!.text;
    assert.ok(missingText.includes("Không có dữ liệu biểu thuế <code>CPTPP</code>"));
    assert.ok(missingText.includes("Biểu thuế hiện có"));
    assert.ok(!missingText.includes("Biểu thuế (CPTPP):"));
  } finally {
    await new Promise<void>((resolve) => mockApi.close(() => resolve()));
  }
});

test("/thutuc validates ProcedureCodeOrSlug & DVCQG URL pre-HTTP, escapes HTML, and works against offline loopback mock server", async () => {
  assert.equal(isValidProcedureCodeOrSlug("2.002043.H26"), true);
  assert.equal(isValidProcedureCodeOrSlug("../secret"), false);
  assert.equal(isValidProcedureCodeOrSlug("2.002043/foo"), false);
  assert.equal(isValidProcedureCodeOrSlug("2.002043 foo"), false);

  assert.equal(
    sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/test"),
    "https://dichvucong.gov.vn/p/home/test"
  );
  assert.equal(
    sanitizeDvcqgSourceUrl("https://evil.dichvucong.gov.vn/p/home"),
    null
  );
  assert.equal(sanitizeDvcqgSourceUrl("http://dichvucong.gov.vn/p/home"), null);

  assert.equal(parseProcedureCommandArgs("khai sinh page_size:51").ok, false);
  assert.equal(parseProcedureCommandArgs("2.002043.H26 2026-02-30").ok, false);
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

  // Oversized detail preserves DVCQG link and disclaimer within 4096-char Telegram limit
  const oversizedDetailHtml = formatProcedureDetailResult(
    makeProcedureDetail({
      execution_cases: [
        {
          name: "Trường hợp 1",
          profile_components: Array.from({ length: 6 }, (_, i) => ({
            profile_component_id: `pc-${i}`,
            code: `C${i}`,
            name: `Thành phần hồ sơ số ${i + 1} ${"nội dung rất dài ".repeat(20)}`,
            original_qty: 1,
            copy_qty: 1,
            required: true,
            attachments: [],
          })),
        },
        {
          name: "Trường hợp 2",
          profile_components: Array.from({ length: 6 }, (_, i) => ({
            profile_component_id: `pc2-${i}`,
            code: `D${i}`,
            name: `Tài liệu bổ sung số ${i + 1} ${"nội dung rất dài ".repeat(20)}`,
            original_qty: 1,
            copy_qty: 1,
            required: false,
            attachments: [],
          })),
        },
      ],
    })
  );
  assert.ok(oversizedDetailHtml.length <= TELEGRAM_MAX_MESSAGE_LENGTH);
  assert.ok(oversizedDetailHtml.includes("https://dichvucong.gov.vn/"));
  assert.ok(oversizedDetailHtml.includes(PROCEDURE_DISCLAIMER_HTML));
  assert.ok(oversizedDetailHtml.includes("Miễn lệ phí khi nộp trực tuyến"));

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
    if (url.startsWith("/v1/law/procedures/1.000888")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          makeProcedureDetail({
            procedure_code: "1.000888",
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
    // 1. Keyword search escapes HTML and renders verified DVCQG URL
    const searchSpy = createSpyTelegram();
    await handleTelegramUpdate(
      makeTelegramUpdate("/thutuc đăng ký doanh nghiệp"),
      { lawClient, telegram: searchSpy.sender }
    );
    const searchText = searchSpy.sent[0]!.text;
    assert.ok(searchText.length <= TELEGRAM_MAX_MESSAGE_LENGTH);
    assert.ok(!searchText.includes("<script>"));
    assert.ok(searchText.includes("&lt;script&gt;"));
    assert.ok(searchText.includes("https://dichvucong.gov.vn/"));
    assert.ok(searchText.includes(PROCEDURE_DISCLAIMER_HTML));

    // 2. Detail lookup with as_of_date & drift alert banner
    const detailSpy = createSpyTelegram();
    await handleTelegramUpdate(
      makeTelegramUpdate("/thutuc 2.002043.H26 2026-06-01"),
      { lawClient, telegram: detailSpy.sender }
    );
    const detailText = detailSpy.sent[0]!.text;
    assert.ok(detailText.length <= TELEGRAM_MAX_MESSAGE_LENGTH);
    assert.ok(detailText.includes("LEGAL-BASIS DRIFT ALERT"));
    assert.ok(detailText.includes("HẾT HIỆU LỰC (expired)"));
    assert.ok(detailText.includes("Giấy đề nghị đăng ký doanh nghiệp"));
    assert.ok(detailText.includes("3 Ngày làm việc"));
    assert.ok(detailText.includes("50.000 VND"));
    assert.ok(detailText.includes(PROCEDURE_DISCLAIMER_HTML));
    assert.equal(
      seenRequests[1]!.url,
      "/v1/law/procedures/2.002043.H26?as_of_date=2026-06-01"
    );

    // 3. Untrusted source_url is suppressed
    const badUrlSpy = createSpyTelegram();
    await handleTelegramUpdate(makeTelegramUpdate("/thutuc 1.000888"), {
      lawClient,
      telegram: badUrlSpy.sender,
    });
    assert.ok(!badUrlSpy.sent[0]!.text.includes("evil.example.com"));

    // 4. Invalid code/slug rejected pre-HTTP (no extra request)
    const reqCountBeforeInvalid = seenRequests.length;
    const invalidSpy = createSpyTelegram();
    await handleTelegramUpdate(makeTelegramUpdate("/thutuc ../admin"), {
      lawClient,
      telegram: invalidSpy.sender,
    });
    assert.equal(seenRequests.length, reqCountBeforeInvalid);
    assert.ok(invalidSpy.sent[0]!.text.includes("không hợp lệ"));
    assert.ok(invalidSpy.sent[0]!.text.includes(PROCEDURE_DISCLAIMER_HTML));
  } finally {
    await new Promise<void>((resolve) => mockApi.close(() => resolve()));
  }
});
