#!/usr/bin/env node
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseSimpleYaml } from "./build-docs-site.mjs";

export const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const POSTMAN_REL_PATH = "collections/postman/law-dos-ai-v1.postman_collection.json";
const INSOMNIA_REL_PATH = "collections/insomnia/law-dos-ai-v1.insomnia.json";
const BRUNO_ROOT_REL = "collections/bruno";

const SECRET_KEY_RE = /dos_sk_[A-Za-z0-9]{16,}/;
const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const INSOMNIA_FIXED_TIMESTAMP_MS = 1765584000000;
const INSOMNIA_FIXED_EXPORT_DATE = "2026-12-13T00:00:00.000Z";

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"];

export const DOMAIN_GROUPS = [
  { key: "discovery", name: "Discovery", seq: 1, description: "Gateway OpenAPI 3.1.0 discovery (unauthenticated)." },
  {
    key: "laws-bitemporal",
    name: "Laws & Bitemporal",
    seq: 2,
    description:
      "Point-in-time Vietnamese legal search, clause lookup, consolidation, effectiveness checks, version diffs, temporal knowledge graph, recent changes, and catalog browsing.",
  },
  {
    key: "citations-wiki",
    name: "Citations & Wiki",
    seq: 3,
    description: "Grounded Legal Wiki synthesis and anti-hallucination citation verification.",
  },
  {
    key: "compliance-watch",
    name: "Compliance & Watch",
    seq: 4,
    description:
      "Human-approved compliance obligations and Legal Watch HMAC-SHA256 webhook subscriptions (paid tier; tenant organization ID bound server-side).",
  },
  {
    key: "feedback-annotations",
    name: "Feedback & Annotations",
    seq: 5,
    description:
      "Practitioner legal feedback queue and tenant-isolated bookmarks, notes, and watchlists (paid tier; write role required for mutations).",
  },
  {
    key: "business-risk",
    name: "Business Risk & Entitlements",
    seq: 6,
    description:
      "Commercial entitlements, Vietnamese taxpayer registration & public risk bulletin lookups (POST JSON only), point-in-time e-invoice vendor risk checks, MST watchlists, and right-of-correction requests.",
  },
];

const OPERATION_METADATA = {
  getOpenApiSpec: {
    group: "discovery",
    displayName: "Get OpenAPI Spec",
    slug: "get-openapi-spec",
    tier: "public",
    writeRoleRequired: false,
    auth: "none",
  },
  searchLaws: {
    group: "laws-bitemporal",
    displayName: "Search Laws",
    slug: "search-laws",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      query: "hóa đơn điện tử khởi tạo từ máy tính tiền",
      domains: ["tax", "e-invoices"],
      as_of_date: "2026-01-01",
      min_tier: "silver",
      search_in: "all",
      scope: "all",
      limit: 5,
    },
  },
  getArticle: {
    group: "laws-bitemporal",
    displayName: "Get Article",
    slug: "get-article",
    tier: "free",
    writeRoleRequired: false,
    sampleQuery: {
      node_uri: { value: "vn/nd/2020/123-nd-cp/art-10/cl-2", enabled: true },
      as_of_date: { value: "2025-12-31", enabled: true },
    },
  },
  getLawAsOf: {
    group: "laws-bitemporal",
    displayName: "Get Law As Of",
    slug: "get-law-as-of",
    tier: "free",
    writeRoleRequired: false,
    sampleQuery: {
      doc_uri: { value: "vn/nd/2020/123-nd-cp", enabled: true },
      as_of_date: { value: "2025-12-31", enabled: true },
      locale: { value: "vi", enabled: false },
    },
  },
  checkEffectiveness: {
    group: "laws-bitemporal",
    displayName: "Check Effectiveness",
    slug: "check-effectiveness",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      as_of_date: "2025-12-31",
    },
  },
  compareVersions: {
    group: "laws-bitemporal",
    displayName: "Compare Versions",
    slug: "compare-versions",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      date_a: "2022-07-01",
      date_b: "2026-01-01",
    },
  },
  getRelatedLaws: {
    group: "laws-bitemporal",
    displayName: "Get Related Laws",
    slug: "get-related-laws",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      doc_uri: "vn/nd/2020/123-nd-cp",
      relation_types: ["amends", "guides", "implements"],
      depth: 2,
    },
  },
  getRecentChanges: {
    group: "laws-bitemporal",
    displayName: "Get Recent Changes",
    slug: "get-recent-changes",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      since_date: "2026-01-01",
      domains: ["tax", "e-invoices"],
      impact_level: "high",
    },
  },
  browseCatalog: {
    group: "laws-bitemporal",
    displayName: "Browse Catalog",
    slug: "browse-catalog",
    tier: "free",
    writeRoleRequired: false,
    sampleQuery: {
      domain: { value: "tax", enabled: true },
      doc_type: { value: "luat", enabled: true },
      as_of_date: { value: "2026-01-01", enabled: false },
      status: { value: "effective", enabled: false },
      issuer: { value: "Quốc hội", enabled: false },
      year: { value: "2020", enabled: false },
      scope: { value: "provincial", enabled: false },
      province: { value: "ha-noi", enabled: false },
      sort: { value: "issued_desc", enabled: true },
      page: { value: "1", enabled: true },
      limit: { value: "20", enabled: true },
    },
  },
  searchCaseLawPrecedents: {
    group: "laws-bitemporal",
    displayName: "Search Case Law Precedents",
    slug: "search-case-law-precedents",
    tier: "free",
    writeRoleRequired: false,
    sampleQuery: {
      q: { value: "đồng phạm", enabled: false },
      domain: { value: "dan-su", enabled: true },
      status: { value: "active", enabled: true },
      year: { value: "2016", enabled: false },
      doc_uri: { value: "vn/bl/2015/91-2015-qh13", enabled: false },
      page: { value: "1", enabled: true },
      limit: { value: "20", enabled: true },
    },
  },
  getCaseLawPrecedent: {
    group: "laws-bitemporal",
    displayName: "Get Case Law Precedent",
    slug: "get-case-law-precedent",
    tier: "free",
    writeRoleRequired: false,
    samplePath: {
      slug: "an-le-so-01-2016-al",
    },
  },
  listTemplates: {
    group: "laws-bitemporal",
    displayName: "List Official Legal Templates",
    slug: "list-templates",
    tier: "free",
    writeRoleRequired: false,
    sampleQuery: {
      q: { value: "đăng ký doanh nghiệp", enabled: false },
      domain: { value: "Doanh nghiệp", enabled: false },
      source_type: { value: "all", enabled: true },
      status: { value: "valid", enabled: true },
      as_of_date: { value: "2026-12-20", enabled: false },
      page: { value: "1", enabled: true },
      limit: { value: "20", enabled: true },
    },
  },
  getTemplateById: {
    group: "laws-bitemporal",
    displayName: "Get Official Legal Template By ID",
    slug: "get-template-by-id",
    tier: "free",
    writeRoleRequired: false,
    samplePath: {
      id: "proc:1.000123-mau-01",
    },
    sampleQuery: {
      as_of_date: { value: "2026-12-20", enabled: false },
    },
  },
  downloadTemplateDocx: {
    group: "laws-bitemporal",
    displayName: "Download Curated Contract Template (.docx)",
    slug: "download-template-docx",
    tier: "free",
    writeRoleRequired: false,
    samplePath: {
      id: "curated:hdld-xac-dinh-thoi-han",
    },
  },
  searchHsCodes: {
    group: "laws-bitemporal",
    displayName: "Search HS Codes & FTA Tariffs",
    slug: "search-hs-codes",
    tier: "free",
    writeRoleRequired: false,
    sampleQuery: {
      q: { value: "cà phê", enabled: true },
      chapter: { value: "09", enabled: false },
      level: { value: "8", enabled: false },
      regime: { value: "EVFTA", enabled: false },
      as_of: { value: "2026-01-01", enabled: false },
      as_of_date: { value: "2026-01-01", enabled: false },
      page: { value: "1", enabled: true },
      limit: { value: "20", enabled: true },
    },
  },
  getHsCodeDetail: {
    group: "laws-bitemporal",
    displayName: "Get HS Code Detail & Tariff Rates",
    slug: "get-hs-code-detail",
    tier: "free",
    writeRoleRequired: false,
    samplePath: {
      code: "09012110",
    },
    sampleQuery: {
      regime: { value: "EVFTA", enabled: false },
      as_of: { value: "2026-01-01", enabled: false },
      as_of_date: { value: "2026-01-01", enabled: false },
    },
  },
  calculateHsTariff: {
    group: "laws-bitemporal",
    displayName: "Calculate HS Import Duty, SCT & VAT",
    slug: "calculate-hs-tariff",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      hs_code: "09012110",
      cif_value: 10000,
      currency: "USD",
      exchange_rate_vnd: 25500,
      regime: "EVFTA",
      as_of: "2026-01-01",
    },
  },
  searchProcedures: {
    group: "laws-bitemporal",
    displayName: "Search Administrative Procedures (TTHC)",
    slug: "search-procedures",
    tier: "free",
    writeRoleRequired: false,
    sampleQuery: {
      q: { value: "đăng ký doanh nghiệp", enabled: true },
      level: { value: "province", enabled: false },
      agency_code: { value: "G12", enabled: false },
      category: { value: "Đăng ký doanh nghiệp", enabled: false },
      full_process: { value: "true", enabled: false },
      page: { value: "1", enabled: true },
      page_size: { value: "20", enabled: true },
    },
  },
  getProcedure: {
    group: "laws-bitemporal",
    displayName: "Get Administrative Procedure Detail (TTHC)",
    slug: "get-procedure",
    tier: "free",
    writeRoleRequired: false,
    samplePath: {
      codeOrSlug: "1.000123",
    },
    sampleQuery: {
      as_of_date: { value: "2026-01-01", enabled: false },
    },
  },
  getWikiTopic: {
    group: "citations-wiki",
    displayName: "Get Wiki Topic",
    slug: "get-wiki-topic",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      slug_or_query: "hoa-don-dien-tu-may-tinh-tien",
      include_stale: false,
    },
  },
  getWikiTopicBySlug: {
    group: "citations-wiki",
    displayName: "Get Wiki Topic by Slug",
    slug: "get-wiki-topic-by-slug",
    tier: "free",
    writeRoleRequired: false,
    samplePath: {
      slug: "hoa-don-dien-tu-may-tinh-tien",
    },
    sampleQuery: {
      include_stale: { value: "false", enabled: false },
    },
  },
  verifyCitation: {
    group: "citations-wiki",
    displayName: "Verify Citation",
    slug: "verify-citation",
    tier: "free",
    writeRoleRequired: false,
    sampleBody: {
      claim_text:
        "Hộ kinh doanh nộp thuế theo phương pháp kê khai sử dụng hóa đơn điện tử có mã của cơ quan thuế.",
      cited_doc_number: "123/2020/NĐ-CP",
      cited_article: "Điều 10",
      as_of_date: "2026-01-01",
    },
  },
  checkObligations: {
    group: "compliance-watch",
    displayName: "Check Obligations",
    slug: "check-obligations",
    tier: "paid",
    writeRoleRequired: false,
    sampleBody: {
      entity_profile: {
        entity_type: "sme",
        annual_revenue_vnd: 15000000000,
        tax_method: "deduction",
      },
      period_ym: "2026-07",
    },
  },
  assessRegulatoryImpact: {
    group: "compliance-watch",
    displayName: "Assess Regulatory Impact",
    slug: "assess-regulatory-impact",
    tier: "paid",
    writeRoleRequired: false,
    sampleBody: {
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      date_a: "2025-01-01",
      date_b: "2026-07-01",
      entity_profile: {
        entity_type: "sme",
        industry_code: "4711",
        annual_revenue_vnd: 5000000000,
        employee_count: 25,
        tax_method: "deduction",
      },
      domains: ["tax", "e-invoices"],
    },
  },
  subscribeChanges: {
    group: "compliance-watch",
    displayName: "Subscribe Changes",
    slug: "subscribe-changes",
    tier: "paid",
    writeRoleRequired: true,
    sampleBody: {
      domains: ["tax", "e-invoices"],
      doc_uris: ["vn/nd/2020/123-nd-cp"],
      webhook_url: "https://api.example.vn/webhooks/dos-law",
    },
  },
  listWatchSubscriptions: {
    group: "compliance-watch",
    displayName: "List Watch Subscriptions",
    slug: "list-watch-subscriptions",
    tier: "paid",
    writeRoleRequired: false,
  },
  deleteWatchSubscription: {
    group: "compliance-watch",
    displayName: "Delete Watch Subscription",
    slug: "delete-watch-subscription",
    tier: "paid",
    writeRoleRequired: true,
    samplePath: {
      id: "01950000-0000-7000-8000-000000000001",
    },
  },
  submitFeedback: {
    group: "feedback-annotations",
    displayName: "Submit Feedback",
    slug: "submit-feedback",
    tier: "paid",
    writeRoleRequired: true,
    sampleBody: {
      category: "effectiveness_status",
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      doc_number: "123/2020/NĐ-CP",
      as_of_date: "2026-01-01",
      summary: "Cần đối chiếu hướng dẫn áp dụng hóa đơn khởi tạo từ máy tính tiền.",
      practitioner_role: "accountant",
    },
  },
  listAnnotations: {
    group: "feedback-annotations",
    displayName: "List Annotations",
    slug: "list-annotations",
    tier: "paid",
    writeRoleRequired: false,
  },
  createAnnotation: {
    group: "feedback-annotations",
    displayName: "Create Annotation",
    slug: "create-annotation",
    tier: "paid",
    writeRoleRequired: true,
    sampleBody: {
      kind: "bookmark",
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      title: "Theo dõi quy định hóa đơn điện tử Điều 10 Khoản 2",
      note_body: "Kiểm tra lại trước kỳ kê khai quý tới.",
    },
  },
  deleteAnnotation: {
    group: "feedback-annotations",
    displayName: "Delete Annotation",
    slug: "delete-annotation",
    tier: "paid",
    writeRoleRequired: true,
    samplePath: {
      id: "01950000-0000-7000-8000-000000000009",
    },
  },
  getEntitlements: {
    group: "business-risk",
    displayName: "Get Entitlements",
    slug: "get-entitlements",
    tier: "free",
    writeRoleRequired: false,
  },
  checkBusinessRisk: {
    group: "business-risk",
    displayName: "Check Business Risk",
    slug: "check-business-risk",
    tier: "paid",
    writeRoleRequired: false,
    sampleBody: {
      tax_code: "0101234567",
      include_industries: false,
      include_fuzzy_matches: false,
      force_refresh: false,
    },
  },
  checkInvoiceVendorRisk: {
    group: "business-risk",
    displayName: "Check Invoice Vendor Risk",
    slug: "check-invoice-vendor-risk",
    tier: "paid",
    writeRoleRequired: false,
    sampleBody: {
      tax_code: "0101234567",
      invoice_date: "2026-03-15",
      invoice_amount_vnd: 15000000,
      invoice_type: "vat_einvoice",
    },
  },
  listMstWatchlist: {
    group: "business-risk",
    displayName: "List MST Watchlist",
    slug: "list-mst-watchlist",
    tier: "paid",
    writeRoleRequired: false,
    sampleQuery: {
      limit: { value: "50", enabled: true },
      offset: { value: "0", enabled: true },
    },
  },
  addMstWatchlistItems: {
    group: "business-risk",
    displayName: "Add MST Watchlist Items",
    slug: "add-mst-watchlist-items",
    tier: "paid",
    writeRoleRequired: true,
    sampleBody: {
      items: [
        {
          tax_code: "0101234567",
          label: "Nhà cung cấp vật tư chính",
        },
      ],
    },
  },
  deleteMstWatchlistItem: {
    group: "business-risk",
    displayName: "Delete MST Watchlist Item",
    slug: "delete-mst-watchlist-item",
    tier: "paid",
    writeRoleRequired: true,
    samplePath: {
      id: "01950000-0000-7000-8000-000000000010",
    },
  },
  createBusinessRiskCorrection: {
    group: "business-risk",
    displayName: "Create Business Risk Correction",
    slug: "create-business-risk-correction",
    tier: "paid",
    writeRoleRequired: true,
    sampleBody: {
      tax_code: "0101234567",
      reinstatement_notice_number: "TB-2026-0042/CCT",
      evidence_note: "Cơ quan thuế đã ban hành thông báo khôi phục mã số thuế ngày 2026-02-10.",
    },
  },
};

export const SCENARIOS_GROUP = {
  key: "scenarios",
  name: "Scenarios",
  seq: 7,
  description:
    "Curated end-to-end Vietnamese legal workflow scenario packs (VAT transitions, e-invoice compliance, labor & social insurance HR checks, Legal Watch monitoring, Business Risk & invoice vendor audit, Import/Export HS Code & FTA Tariff comparison, Administrative Procedures & Legal-Basis Drift Audit, Vietnam Real Estate & FinTech/AML compliance, and Healthcare/Cosmetics DVCQG & E-Commerce Platform Tax).",
};

export const SCENARIO_PACKS = [
  {
    key: "vat-tax-transitions",
    dirSlug: "01-vat-tax-transitions",
    seq: 1,
    name: "Scenario 1 — VAT & Tax Rate Transitions 2025 → 2026 (Thuế GTGT)",
    description:
      "End-to-end Thuế GTGT workflow across 2025–2026 transitions: search rules, reconstruct consolidated Law 48/2024/QH15 as of 2026-01-01, diff Article 9 across dates, and verify the statutory VAT rate citation.",
    steps: [
      {
        operationId: "searchLaws",
        slug: "01-search-vat-transitions",
        displayName: "01. Search VAT Transitions (2025 -> 2026)",
        note: "Step 1/4 (Thuế GTGT): Search Vietnamese VAT provisions and 2025–2026 tax rate transition rules as of 2026-01-01.",
        bodyOverride: {
          query: "thuế suất thuế giá trị gia tăng 8% 10% chuyển tiếp 2025 2026",
          domains: ["tax"],
          as_of_date: "2026-01-01",
          min_tier: "silver",
          search_in: "all",
          scope: "central",
          limit: 5,
        },
      },
      {
        operationId: "getLawAsOf",
        slug: "02-get-vat-law-as-of",
        displayName: "02. Get VAT Law As Of (2026-01-01)",
        note: "Step 2/4 (Thuế GTGT): Reconstruct point-in-time consolidated view of Law on VAT 48/2024/QH15 (vn/luat/2024/48-2024-qh15) as of 2026-01-01.",
        queryOverrides: {
          doc_uri: { value: "vn/luat/2024/48-2024-qh15", enabled: true },
          as_of_date: { value: "2026-01-01", enabled: true },
          locale: { value: "vi", enabled: true },
        },
      },
      {
        operationId: "compareVersions",
        slug: "03-compare-vat-versions",
        displayName: "03. Compare VAT Versions (2025 vs 2026)",
        note: "Step 3/4 (Thuế GTGT): Compare clause-level text of Article 9 (Tax Rates) between 2025-01-01 and 2026-01-01.",
        bodyOverride: {
          node_uri: "vn/luat/2024/48-2024-qh15/art-9",
          date_a: "2025-01-01",
          date_b: "2026-01-01",
        },
      },
      {
        operationId: "verifyCitation",
        slug: "04-verify-vat-citation",
        displayName: "04. Verify VAT Citation",
        note: "Step 4/4 (Thuế GTGT): Anti-hallucination verification for the 10% standard VAT rate claim under 48/2024/QH15 Điều 9 on 2026-01-01.",
        bodyOverride: {
          claim_text:
            "Mức thuế suất thuế giá trị gia tăng 10% áp dụng đối với hàng hóa, dịch vụ không thuộc đối tượng không chịu thuế hoặc thuế suất 0%, 5% theo Luật Thuế giá trị gia tăng 2024.",
          cited_doc_number: "48/2024/QH15",
          cited_article: "Điều 9",
          as_of_date: "2026-01-01",
        },
      },
    ],
  },
  {
    key: "einvoice-compliance",
    dirSlug: "02-einvoice-compliance",
    seq: 2,
    name: "Scenario 2 — E-Invoice & Accounting Compliance (Hóa đơn điện tử)",
    description:
      "End-to-end Hóa đơn điện tử compliance workflow: fetch Decree 123/2020/NĐ-CP Art. 10 Cl. 2, check effectiveness at 2026-07-01, traverse amending/guiding instruments, and evaluate SME statutory obligations.",
    steps: [
      {
        operationId: "getArticle",
        slug: "01-get-einvoice-article",
        displayName: "01. Get Article (123/2020/ND-CP Art. 10 Cl. 2)",
        note: "Step 1/4 (Hóa đơn điện tử): Fetch exact clause vn/nd/2020/123-nd-cp/art-10/cl-2 and breadcrumbs as of 2026-07-01.",
        queryOverrides: {
          node_uri: { value: "vn/nd/2020/123-nd-cp/art-10/cl-2", enabled: true },
          as_of_date: { value: "2026-07-01", enabled: true },
        },
      },
      {
        operationId: "checkEffectiveness",
        slug: "02-check-einvoice-effectiveness",
        displayName: "02. Check Effectiveness (2026-07-01)",
        note: "Step 2/4 (Hóa đơn điện tử): Deterministically check whether vn/nd/2020/123-nd-cp/art-10/cl-2 is effective or amended on 2026-07-01.",
        bodyOverride: {
          doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          as_of_date: "2026-07-01",
        },
      },
      {
        operationId: "getRelatedLaws",
        slug: "03-get-related-einvoice-laws",
        displayName: "03. Get Related Laws (123/2020/ND-CP)",
        note: "Step 3/4 (Hóa đơn điện tử): Traverse temporal knowledge graph edges (amends, guides, implements) from Decree 123/2020/NĐ-CP.",
        bodyOverride: {
          doc_uri: "vn/nd/2020/123-nd-cp",
          relation_types: ["amends", "guides", "implements"],
          depth: 2,
        },
      },
      {
        operationId: "checkObligations",
        slug: "04-check-einvoice-obligations",
        displayName: "04. Check Obligations (SME Period 2026-07)",
        note: "Step 4/4 (Hóa đơn điện tử): Query human-approved compliance obligations for a retail SME in period 2026-07 (Paid tier).",
        bodyOverride: {
          entity_profile: {
            entity_type: "sme",
            industry_code: "4711",
            annual_revenue_vnd: 15000000000,
            tax_method: "deduction",
          },
          period_ym: "2026-07",
        },
      },
    ],
  },
  {
    key: "labor-social-insurance",
    dirSlug: "03-labor-social-insurance",
    seq: 3,
    name: "Scenario 3 — Labor & Social Insurance HR Check (Lao động & BHXH)",
    description:
      "End-to-end Lao động & BHXH HR compliance check: search mandatory social insurance rules, inspect Legal Wiki synthesis, check Law on Social Insurance 41/2024/QH15 effectiveness, and verify the statutory citation.",
    steps: [
      {
        operationId: "searchLaws",
        slug: "01-search-labor-social-insurance",
        displayName: "01. Search Labor & Social Insurance",
        note: "Step 1/4 (Lao động & BHXH): Search mandatory social insurance eligibility for labor contracts >= 1 month as of 2026-01-01.",
        bodyOverride: {
          query: "đối tượng tham gia bảo hiểm xã hội bắt buộc hợp đồng lao động từ 1 tháng",
          domains: ["labor", "social_insurance"],
          as_of_date: "2026-01-01",
          min_tier: "silver",
          search_in: "all",
          scope: "central",
          limit: 5,
        },
      },
      {
        operationId: "getWikiTopic",
        slug: "02-get-social-insurance-wiki-topic",
        displayName: "02. Get Wiki Topic (Social Insurance)",
        note: "Step 2/4 (Lao động & BHXH): Fetch Legal Wiki synthesis on mandatory social insurance (discovery-only; verify primary articles next).",
        bodyOverride: {
          slug_or_query: "bao-hiem-xa-hoi-bat-buoc",
          include_stale: false,
        },
      },
      {
        operationId: "checkEffectiveness",
        slug: "03-check-social-insurance-effectiveness",
        displayName: "03. Check Effectiveness (41/2024/QH15 Art. 2)",
        note: "Step 3/4 (Lao động & BHXH): Verify point-in-time effectiveness of Law on Social Insurance 41/2024/QH15 Điều 2 on 2026-01-01.",
        bodyOverride: {
          doc_uri_or_node_uri: "vn/luat/2024/41-2024-qh15/art-2",
          as_of_date: "2026-01-01",
        },
      },
      {
        operationId: "verifyCitation",
        slug: "04-verify-social-insurance-citation",
        displayName: "04. Verify Social Insurance Citation",
        note: "Step 4/4 (Lao động & BHXH): Verify HR citation on >= 1-month definite-term contracts under 41/2024/QH15 Điều 2.",
        bodyOverride: {
          claim_text:
            "Người lao động làm việc theo hợp đồng lao động xác định thời hạn có thời hạn từ đủ 01 tháng trở lên thuộc đối tượng tham gia bảo hiểm xã hội bắt buộc.",
          cited_doc_number: "41/2024/QH15",
          cited_article: "Điều 2",
          as_of_date: "2026-01-01",
        },
      },
    ],
  },
  {
    key: "legal-watch-monitoring",
    dirSlug: "04-legal-watch-monitoring",
    seq: 4,
    name: "Scenario 4 — Legal Watch & Change Monitoring (Theo dõi biến động pháp luật)",
    description:
      "End-to-end Legal Watch lifecycle: inspect high-impact recent regulatory changes, subscribe an HTTPS webhook (server-bound tenant isolation), list active subscriptions, and delete by UUID.",
    steps: [
      {
        operationId: "getRecentChanges",
        slug: "01-get-recent-legal-changes",
        displayName: "01. Get Recent Legal Changes",
        note: "Step 1/4 (Theo dõi biến động pháp luật): Poll high-impact regulatory changes in tax, e-invoices, and labor since 2026-01-01.",
        bodyOverride: {
          since_date: "2026-01-01",
          domains: ["tax", "e-invoices", "labor"],
          impact_level: "high",
        },
      },
      {
        operationId: "subscribeChanges",
        slug: "02-subscribe-legal-watch",
        displayName: "02. Subscribe Legal Watch Webhook",
        note: "Step 2/4 (Theo dõi biến động pháp luật): Register an HTTPS webhook subscription using placeholder https://example.com/webhooks/dos-law (Paid tier, non-viewer role; tenant ID is bound server-side). Captures subscription_id into watch_subscription_id for Step 4 cleanup.",
        bodyOverride: {
          domains: ["tax", "e-invoices", "labor"],
          doc_uris: ["vn/nd/2020/123-nd-cp", "vn/luat/2024/48-2024-qh15"],
          webhook_url: "https://example.com/webhooks/dos-law",
        },
        captureVar: {
          name: "watch_subscription_id",
          jsonField: "subscription_id",
        },
      },
      {
        operationId: "listWatchSubscriptions",
        slug: "03-list-watch-subscriptions",
        displayName: "03. List Watch Subscriptions",
        note: "Step 3/4 (Theo dõi biến động pháp luật): List active tenant webhook subscriptions and confirm webhook_url_host without exposing signing secrets.",
      },
      {
        operationId: "deleteWatchSubscription",
        slug: "04-delete-watch-subscription",
        displayName: "04. Delete Watch Subscription",
        note: "Step 4/4 (Theo dõi biến động pháp luật): Clean up subscription using {{watch_subscription_id}} (auto-captured in Postman/Bruno from Step 2; in Insomnia update watch_subscription_id in Base Environment).",
        pathOverrides: {
          id: {
            postman: "{{watch_subscription_id}}",
            insomnia: "{{ _.watch_subscription_id }}",
            bruno: "{{watch_subscription_id}}",
          },
        },
      },
    ],
  },
  {
    key: "business-risk-invoice-audit",
    dirSlug: "05-business-risk-invoice-audit",
    seq: 5,
    name: "Scenario 5 — Business Risk & Invoice Vendor Audit (Rủi ro doanh nghiệp & Hóa đơn)",
    description:
      "End-to-end Business Risk & e-invoice vendor due diligence workflow: inspect entitlements & watchlist quota, look up seller MST registration and public risk bulletins (POST JSON only), evaluate point-in-time invoice risk against Gate 4 cashless thresholds, and add the seller MST to the tenant watchlist.",
    steps: [
      {
        operationId: "getEntitlements",
        slug: "01-get-entitlements",
        displayName: "01. Get Entitlements & Watchlist Cap",
        note: "Step 1/4 (Rủi ro doanh nghiệp & Hóa đơn): Inspect caller commercial tier, MST Watchlist plan (free/starter/business/enterprise), cap, and can_write permission.",
      },
      {
        operationId: "checkBusinessRisk",
        slug: "02-check-business-risk",
        displayName: "02. Check Business Risk (POST /risk/lookup)",
        note: "Step 2/4 (Rủi ro doanh nghiệp & Hóa đơn): Look up Vietnamese taxpayer status (MST/HKD) and CAPTCHA-free public risk bulletins using POST JSON body.",
        bodyOverride: {
          tax_code: "0101234567",
          include_industries: true,
          include_fuzzy_matches: false,
          force_refresh: false,
        },
      },
      {
        operationId: "checkInvoiceVendorRisk",
        slug: "03-check-invoice-vendor-risk",
        displayName: "03. Check Invoice Vendor Risk (2026-03-15)",
        note: "Step 3/4 (Rủi ro doanh nghiệp & Hóa đơn): Evaluate point-in-time e-invoice risk for a 15,000,000 VND VAT invoice on 2026-03-15 (5,000,000 VND cashless threshold under Law 48/2024/QH15).",
        bodyOverride: {
          tax_code: "0101234567",
          invoice_date: "2026-03-15",
          invoice_amount_vnd: 15000000,
          invoice_type: "vat_einvoice",
        },
      },
      {
        operationId: "addMstWatchlistItems",
        slug: "04-add-mst-watchlist-items",
        displayName: "04. Add Seller MST to Watchlist",
        note: "Step 4/4 (Rủi ro doanh nghiệp & Hóa đơn): Add the audited seller MST to the tenant Business Risk watchlist for ongoing monitoring (Paid tier, write role).",
        bodyOverride: {
          items: [
            {
              tax_code: "0101234567",
              label: "Nhà cung cấp kiểm tra hóa đơn Q1/2026",
            },
          ],
        },
      },
    ],
  },
  {
    key: "import-export-hs-fta-tariff",
    dirSlug: "06-import-export-hs-fta-tariff",
    seq: 6,
    name: "Scenario 6 — Import/Export HS Code & FTA Tariff Comparison (Mã HS & Thuế quan FTA)",
    description:
      "End-to-end Vietnam import/export customs tariff workflow: search HS nomenclature codes, inspect 8-digit HS detail & preferential FTA rates (MFN, EVFTA, ATIGA, CPTPP), calculate deterministic import duty, SCT, VAT, and VND landed cost under EVFTA vs MFN, and verify statutory Decree 26/2023/NĐ-CP provenance. Not legal advice, not tax advice, and not professional advice.",
    steps: [
      {
        operationId: "searchHsCodes",
        slug: "01-search-hs-codes",
        displayName: "01. Search HS Codes (Coffee — Chapter 09)",
        note: "Step 1/4 (Mã HS & Thuế quan FTA): Search Vietnam 8-digit HS nomenclature codes for roasted coffee (Chapter 09) as of 2026-01-01 to identify candidate HS codes and MFN/best-FTA tariff highlights.",
        queryOverrides: {
          q: { value: "cà phê", enabled: true },
          chapter: { value: "09", enabled: true },
          level: { value: "8", enabled: true },
          regime: { value: "EVFTA", enabled: false },
          as_of: { value: "2026-01-01", enabled: true },
          as_of_date: { value: "2026-01-01", enabled: false },
          page: { value: "1", enabled: true },
          limit: { value: "10", enabled: true },
        },
      },
      {
        operationId: "getHsCodeDetail",
        slug: "02-get-hs-code-detail",
        displayName: "02. Get HS Code Detail & FTA Rates (09012110)",
        note: "Step 2/4 (Mã HS & Thuế quan FTA): Fetch full HS 09012110 hierarchy breadcrumb, child subheadings, and active MFN, EVFTA, ATIGA, VAT, and SCT rates with C/O form metadata as of 2026-01-01.",
        pathOverrides: {
          code: "09012110",
        },
        queryOverrides: {
          regime: { value: "EVFTA", enabled: false },
          as_of: { value: "2026-01-01", enabled: true },
          as_of_date: { value: "2026-01-01", enabled: false },
        },
      },
      {
        operationId: "calculateHsTariff",
        slug: "03-calculate-hs-tariff",
        displayName: "03. Calculate Import Duty, SCT & VAT (EVFTA vs MFN Landed Cost)",
        note: "Step 3/4 (Mã HS & Thuế quan FTA): Calculate deterministic Vietnam import duty, SCT, VAT, and VND landed cost for HS 09012110 (CIF 10,000 USD at 25,500 VND/USD) under EVFTA — switch regime to MFN or ATIGA to compare preferential savings. Not legal advice, not tax advice, and not professional advice.",
        bodyOverride: {
          hs_code: "09012110",
          cif_value: 10000,
          currency: "USD",
          exchange_rate_vnd: 25500,
          regime: "EVFTA",
          as_of: "2026-01-01",
        },
      },
      {
        operationId: "verifyCitation",
        slug: "04-verify-tariff-decree-citation",
        displayName: "04. Verify Statutory Tariff Decree Citation (26/2023/ND-CP)",
        note: "Step 4/4 (Mã HS & Thuế quan FTA): Anti-hallucination citation verification for Vietnam's Preferential Import Tariff Schedule under Decree 26/2023/NĐ-CP as of 2026-01-01.",
        bodyOverride: {
          claim_text:
            "Biểu thuế xuất khẩu, Biểu thuế nhập khẩu ưu đãi, Danh mục hàng hóa và mức thuế tuyệt đối, thuế hỗn hợp, thuế nhập khẩu ngoài hạn ngạch thuế quan được ban hành kèm theo Nghị định 26/2023/NĐ-CP.",
          cited_doc_number: "26/2023/NĐ-CP",
          cited_article: "Điều 1",
          as_of_date: "2026-01-01",
        },
      },
    ],
  },
  {
    key: "admin-procedures-drift-audit",
    dirSlug: "07-admin-procedures-drift-audit",
    seq: 7,
    name: "Scenario 7 — Administrative Procedures & Legal-Basis Drift Audit (Thủ tục hành chính TTHC)",
    description:
      "End-to-end Vietnamese Administrative Procedures (Thủ tục hành chính / TTHC) compliance workflow: search DVCQG procedures (https://dichvucong.gov.vn/), inspect dossier checklists, fees, and deterministic point-in-time legal-basis drift alerts, check linked statutory VBQPPL effectiveness, and verify statutory provenance. Not legal advice, not tax advice, and not professional advice.",
    steps: [
      {
        operationId: "searchProcedures",
        slug: "01-search-procedures",
        displayName: "01. Search Administrative Procedures (Business Registration — Province)",
        note: "Step 1/4 (Thủ tục hành chính TTHC): Search Vietnam DVCQG administrative procedures for enterprise registration at provincial level (https://dichvucong.gov.vn/) to identify candidate procedure codes and drift-alert indicators.",
        queryOverrides: {
          q: { value: "đăng ký doanh nghiệp", enabled: true },
          level: { value: "province", enabled: true },
          agency_code: { value: "G12", enabled: false },
          category: { value: "Đăng ký doanh nghiệp", enabled: false },
          full_process: { value: "true", enabled: false },
          page: { value: "1", enabled: true },
          page_size: { value: "10", enabled: true },
        },
      },
      {
        operationId: "getProcedure",
        slug: "02-get-procedure-detail",
        displayName: "02. Get Procedure Detail & Legal-Basis Drift Audit (1.000123)",
        note: "Step 2/4 (Thủ tục hành chính TTHC): Fetch full DVCQG procedure detail (dossier profile components, execution methods, fees, attachments, and point-in-time legal-basis drift alerts) as of 2026-01-01. Not legal advice, not tax advice, and not professional advice.",
        pathOverrides: {
          codeOrSlug: "1.000123",
        },
        queryOverrides: {
          as_of_date: { value: "2026-01-01", enabled: true },
        },
      },
      {
        operationId: "checkEffectiveness",
        slug: "03-check-legal-basis-effectiveness",
        displayName: "03. Check Linked Legal Basis Effectiveness (59/2020/QH14)",
        note: "Step 3/4 (Thủ tục hành chính TTHC): Deterministically verify point-in-time effectiveness of the linked statutory legal basis (Law on Enterprises 59/2020/QH14, vn/luat/2020/59-2020-qh14) as of 2026-01-01 to confirm or investigate drift alerts.",
        bodyOverride: {
          doc_uri_or_node_uri: "vn/luat/2020/59-2020-qh14",
          as_of_date: "2026-01-01",
        },
      },
      {
        operationId: "verifyCitation",
        slug: "04-verify-procedure-legal-basis-citation",
        displayName: "04. Verify Procedure Legal-Basis Citation (59/2020/QH14 Art. 26)",
        note: "Step 4/4 (Thủ tục hành chính TTHC): Anti-hallucination citation verification for enterprise registration procedure legal basis under Law on Enterprises 59/2020/QH14 Điều 26 as of 2026-01-01.",
        bodyOverride: {
          claim_text:
            "Người thành lập doanh nghiệp hoặc người được ủy quyền thực hiện đăng ký doanh nghiệp với Cơ quan đăng ký kinh doanh theo quy định của Luật Doanh nghiệp.",
          cited_doc_number: "59/2020/QH14",
          cited_article: "Điều 26",
          as_of_date: "2026-01-01",
        },
      },
    ],
  },
  {
    key: "real-estate-fintech-aml",
    dirSlug: "08-real-estate-fintech-aml",
    seq: 8,
    name: "Scenario 8 — Vietnam Real Estate & FinTech/AML Compliance (Bất động sản & Thanh toán AML)",
    description:
      "End-to-end Vietnam Real Estate (Land Law 31/2024/QH15 & Real Estate Business Law 29/2023/QH15) and FinTech/AML (AML Law 14/2022/QH15, effective 2023-03-01, & Cashless Payments Decree 52/2024/NĐ-CP, effective 2024-07-01) compliance workflow: verify the off-plan housing deposit cap citation (29/2023/QH15 Art. 23), check Land Law 31/2024/QH15 effectiveness (vn/luat/2024/31-2024-qh15), assess before-vs-after regulatory impact across the 2024-07-01 Decree 52/2024/NĐ-CP cutover (date_a <= date_b), and run AML Law 14/2022/QH15 counterparty MST risk due diligence via POST JSON only. Not legal advice, not tax advice, and not professional advice.",
    steps: [
      {
        operationId: "verifyCitation",
        slug: "01-verify-real-estate-deposit-citation",
        displayName: "01. Verify Real Estate Deposit Cap Citation (29/2023/QH15 Art. 23)",
        note: "Step 1/4 (Bất động sản & Thanh toán AML): Anti-hallucination verification of the <= 5% off-plan housing deposit cap under Real Estate Business Law 29/2023/QH15 Điều 23 Khoản 5 (vn/luat/2023/29-2023-qh15, effective 2024-08-01) as of 2026-07-01. Not legal advice, not tax advice, and not professional advice.",
        bodyOverride: {
          claim_text:
            "Chủ đầu tư dự án bất động sản chỉ được thu tiền đặt cọc không quá 5% giá bán, cho thuê mua nhà ở, công trình xây dựng hình thành trong tương lai khi đã có đủ các điều kiện đưa vào kinh doanh theo Luật Kinh doanh bất động sản 29/2023/QH15.",
          cited_doc_number: "29/2023/QH15",
          cited_article: "Điều 23",
          as_of_date: "2026-07-01",
        },
      },
      {
        operationId: "checkEffectiveness",
        slug: "02-check-land-law-effectiveness",
        displayName: "02. Check Land Law Effectiveness (31/2024/QH15 on 2026-07-01)",
        note: "Step 2/4 (Bất động sản & Thanh toán AML): Deterministically verify point-in-time effectiveness of Land Law 31/2024/QH15 (vn/luat/2024/31-2024-qh15, replacing 45/2013/QH13 from 2024-08-01) as of 2026-07-01.",
        bodyOverride: {
          doc_uri_or_node_uri: "vn/luat/2024/31-2024-qh15",
          as_of_date: "2026-07-01",
        },
      },
      {
        operationId: "assessRegulatoryImpact",
        slug: "03-assess-fintech-aml-impact",
        displayName: "03. Assess Cashless Payments Regulatory Impact (52/2024/ND-CP)",
        note: "Step 3/4 (Bất động sản & Thanh toán AML): Assess before-vs-after regulatory impact across the 2024-07-01 Cashless Payments Decree 52/2024/NĐ-CP (vn/nd/2024/52-nd-cp, replacing 101/2012/NĐ-CP) cutover from 2024-01-01 to 2026-07-01 alongside AML Law 14/2022/QH15 (in force since 2023-03-01; date_a <= date_b; Paid tier; tenant organization ID is server-bound). Not legal advice, not tax advice, and not professional advice.",
        bodyOverride: {
          doc_uri: "vn/nd/2024/52-nd-cp",
          date_a: "2024-01-01",
          date_b: "2026-07-01",
          entity_profile: {
            entity_type: "jsc",
            industry_code: "6810",
            annual_revenue_vnd: 120000000000,
            employee_count: 85,
            tax_method: "deduction",
          },
          domains: ["real_estate", "banking", "aml"],
        },
      },
      {
        operationId: "checkBusinessRisk",
        slug: "04-check-counterparty-mst-risk",
        displayName: "04. Check Developer / Payment Counterparty Risk (AML 14/2022/QH15)",
        note: "Step 4/4 (Bất động sản & Thanh toán AML): Strictly POST JSON body (never GET) to run counterparty enterprise MST registration and adverse public bulletin due diligence supporting AML Law 14/2022/QH15 CDD and Decree 52/2024/NĐ-CP cashless disbursement controls (Paid tier).",
        bodyOverride: {
          tax_code: "0101234567",
          include_industries: true,
          include_fuzzy_matches: false,
          force_refresh: false,
        },
      },
    ],
  },
  {
    key: "healthcare-ecommerce-tax",
    dirSlug: "09-healthcare-ecommerce-tax",
    seq: 9,
    name: "Scenario 9 — Vietnam Healthcare/Cosmetics DVCQG & E-Commerce Tax (Y tế/Mỹ phẩm & Thuế TMĐT)",
    description:
      "End-to-end Vietnam Healthcare/Cosmetics DVCQG (06/2011/TT-BYT, 15/2018/NĐ-CP, 98/2021/NĐ-CP) and E-Commerce Platform Tax (2026-07-01 cutover: Decree 252/2026/NĐ-CP Ch. III Arts. 43–46 replacing historical < 2026-07-01 Decree 117/2025/NĐ-CP per Art. 74(3)(d), alongside E-Commerce Law 122/2025/QH15 & Decree 248/2026/NĐ-CP Art. 53 transition through 2027-06-30) workflow: inspect DVCQG procedure 2.002043 (Enterprise Registration #545 drift — preserving exact non-swapped #545 codes 2.002043 Enterprise, 1.001193 Birth Registration, and 1.004602 International Travel), inspect cosmetics HS 33049930 & FTA tariff rates, verify Decree 252/2026/NĐ-CP platform tax withholding citation on 2026-07-01, and run point-in-time e-invoice vendor risk audit against the 5,000,000 VND cashless threshold. Not legal advice, not medical advice, not tax advice, and not professional advice.",
    steps: [
      {
        operationId: "getProcedure",
        slug: "01-get-dvcqg-procedure-detail",
        displayName: "01. Get DVCQG Procedure Detail & #545 Drift (2.002043)",
        note: "Step 1/4 (Y tế/Mỹ phẩm & Thuế TMĐT): Fetch DVCQG administrative procedure 2.002043 (Enterprise Registration — #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP legal-basis drift on/after 2025-07-01; https://dichvucong.gov.vn/) as of 2026-07-01 before filing MOH dossiers under 06/2011/TT-BYT, 15/2018/NĐ-CP, and 98/2021/NĐ-CP. Preserves exact non-swapped #545 DVCQG codes: 2.002043 (Enterprise Registration), 1.001193 (Birth Registration), 1.004602 (International Travel). Not legal advice, not medical advice, not tax advice, and not professional advice.",
        pathOverrides: {
          codeOrSlug: "2.002043",
        },
        queryOverrides: {
          as_of_date: { value: "2026-07-01", enabled: true },
        },
      },
      {
        operationId: "getHsCodeDetail",
        slug: "02-get-cosmetics-hs-code-detail",
        displayName: "02. Get Cosmetics HS Code & FTA Tariff Detail (33049930)",
        note: "Step 2/4 (Y tế/Mỹ phẩm & Thuế TMĐT): Inspect Vietnam 8-digit HS code 33049930 (cosmetics/skincare regulated under Circular 06/2011/TT-BYT; compare with 21069072 health supplements under Decree 15/2018/NĐ-CP and 90189090 medical devices under Decree 98/2021/NĐ-CP) and active MFN, EVFTA, ATIGA, AKFTA, and VAT rates as of 2026-07-01.",
        pathOverrides: {
          code: "33049930",
        },
        queryOverrides: {
          regime: { value: "EVFTA", enabled: false },
          as_of: { value: "2026-07-01", enabled: true },
          as_of_date: { value: "2026-07-01", enabled: false },
        },
      },
      {
        operationId: "verifyCitation",
        slug: "03-verify-ecommerce-tax-citation",
        displayName: "03. Verify E-Commerce Platform Tax Citation (252/2026/ND-CP Art. 44)",
        note: "Step 3/4 (Y tế/Mỹ phẩm & Thuế TMĐT): Anti-hallucination citation verification for payment-enabled e-commerce platform tax withholding (revenue × current VAT/PIT/CIT %, e.g. 1% VAT / 0.5% resident PIT for goods, plus Art. 44(2)(b) highest-rate fallback when supply type cannot be determined) on household/individual sellers under Decree 252/2026/NĐ-CP Chapter III Điều 44 (vn/nd/2026/252-nd-cp, issued 2026-06-30, effective 2026-07-01, replacing historical < 2026-07-01 Decree 117/2025/NĐ-CP per Art. 74(3)(d)) alongside E-Commerce Law 122/2025/QH15 & Decree 248/2026/NĐ-CP (Art. 53 transition through 2027-06-30) as of 2026-07-01.",
        bodyOverride: {
          claim_text:
            "Từ ngày 01/07/2026, tổ chức quản lý nền tảng thương mại điện tử có chức năng thanh toán thực hiện khấu trừ, nộp thuế thay theo doanh thu nhân tỷ lệ phần trăm thuế GTGT và thuế TNCN hiện hành đối với giao dịch bán hàng hóa, cung cấp dịch vụ của hộ, cá nhân kinh doanh trên nền tảng theo Chương III (Điều 43–46, Điều 44) Nghị định 252/2026/NĐ-CP (thay thế Nghị định 117/2025/NĐ-CP trước ngày 01/07/2026 theo điểm d khoản 3 Điều 74; trường hợp không xác định được loại hàng hóa hoặc dịch vụ thì áp dụng mức tỷ lệ cao nhất theo điểm b khoản 2 Điều 44).",
          cited_doc_number: "252/2026/NĐ-CP",
          cited_article: "Điều 44",
          as_of_date: "2026-07-01",
        },
      },
      {
        operationId: "checkInvoiceVendorRisk",
        slug: "04-check-ecommerce-invoice-vendor-risk",
        displayName: "04. Check E-Commerce Seller Invoice Risk (2026-07-01)",
        note: "Step 4/4 (Y tế/Mỹ phẩm & Thuế TMĐT): Evaluate point-in-time e-invoice vendor risk for a 12,000,000 VND corporate marketplace seller VAT invoice on 2026-07-01 against adverse tax notice windows and the 5,000,000 VND cashless threshold under Law 48/2024/QH15, Decree 252/2026/NĐ-CP corporate-seller rules (replacing historical < 2026-07-01 Decree 117/2025/NĐ-CP), and E-Commerce Law 122/2025/QH15 / Decree 248/2026/NĐ-CP (Paid tier). Not legal advice, not tax advice, and not professional advice.",
        bodyOverride: {
          tax_code: "0101234567",
          invoice_date: "2026-07-01",
          invoice_amount_vnd: 12000000,
          invoice_type: "vat_einvoice",
        },
      },
    ],
  },
];

function deterministicUuid(seed) {
  const hex = createHash("sha256").update(seed).digest("hex");
  const p1 = hex.slice(0, 8);
  const p2 = hex.slice(8, 12);
  const p3 = `4${hex.slice(13, 16)}`;
  const variantNibble = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const p4 = `${variantNibble}${hex.slice(17, 20)}`;
  const p5 = hex.slice(20, 32);
  return `${p1}-${p2}-${p3}-${p4}-${p5}`;
}

function deterministicInsomniaId(prefix, seed) {
  const hex = createHash("sha256").update(`${prefix}:${seed}`).digest("hex").slice(0, 24);
  return `${prefix}_${hex}`;
}

function toKebabCase(value) {
  return String(value)
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

function toTitleCase(value) {
  return String(value)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase())
    .trim();
}

const CORE_LAW_PATHS = new Set([
  "/catalog",
  "/search",
  "/article",
  "/as-of",
  "/effectiveness",
  "/compare",
  "/related",
  "/recent-changes",
]);

function inferDomainGroup(routePath) {
  if (routePath === "/openapi.json") return "discovery";
  if (
    CORE_LAW_PATHS.has(routePath) ||
    routePath.startsWith("/laws/") ||
    routePath === "/case-law" ||
    routePath.startsWith("/case-law/") ||
    routePath === "/templates" ||
    routePath.startsWith("/templates/")
  ) {
    return "laws-bitemporal";
  }
  if (routePath.startsWith("/wiki/") || routePath.startsWith("/citations/")) {
    return "citations-wiki";
  }
  if (routePath.startsWith("/compliance/") || routePath.startsWith("/watch/")) {
    return "compliance-watch";
  }
  if (routePath.startsWith("/feedback") || routePath.startsWith("/annotations")) {
    return "feedback-annotations";
  }
  if (routePath === "/entitlements" || routePath.startsWith("/risk/")) {
    return "business-risk";
  }
  throw new Error(`Unmapped OpenAPI path domain group: ${routePath}`);
}

function resolveSchemaRef(schemaNode, schemas) {
  if (!schemaNode || typeof schemaNode !== "object") return null;
  if (schemaNode.$ref) {
    const prefix = "#/components/schemas/";
    if (!String(schemaNode.$ref).startsWith(prefix)) return null;
    const refName = String(schemaNode.$ref).slice(prefix.length);
    return schemas?.[refName] ?? null;
  }
  return schemaNode;
}

function synthesizeScalarSample(propName, propSchema) {
  if (!propSchema || typeof propSchema !== "object") return "example";
  if (propSchema.const !== undefined) return propSchema.const;
  if (propSchema.default !== undefined) return propSchema.default;
  if (Array.isArray(propSchema.enum) && propSchema.enum.length > 0) {
    return propSchema.enum[0];
  }
  if (propSchema.format === "date") return "2026-01-01";
  if (propSchema.format === "date-time") return "2026-01-01T00:00:00Z";
  if (propSchema.format === "uuid") return "01950000-0000-7000-8000-000000000001";
  if (propSchema.format === "uri") return "https://api.example.vn/webhooks/dos-law";
  const t = Array.isArray(propSchema.type) ? propSchema.type[0] : propSchema.type;
  if (t === "boolean") return false;
  if (t === "integer" || t === "number") return propSchema.minimum ?? 1;
  if (t === "array") {
    const itemVal = synthesizeScalarSample(propName, propSchema.items ?? { type: "string" });
    return [itemVal];
  }
  if (t === "object") return {};
  if (propName.includes("uri")) return "vn/nd/2020/123-nd-cp";
  return "example";
}

function buildDescription(op) {
  const tierLabel =
    op.auth === "none"
      ? "Public (no authentication required)"
      : op.writeRoleRequired
        ? "Paid tier (non-viewer organization role required)"
        : op.tier === "paid"
          ? "Paid tier"
          : "Free & Paid tiers";

  const lines = [];
  if (op.scenarioNote) {
    lines.push(op.scenarioNote, "");
  }
  lines.push(op.summary);
  if (op.description && op.description !== op.summary) {
    const cleanDesc = op.description.replace(/\btenant_org_id\b/g, "tenant organization ID");
    lines.push("", cleanDesc);
  }
  lines.push("", `Operation ID: ${op.operationId}`, `Access: ${tierLabel}`);
  if (op.operationId === "subscribeChanges") {
    lines.push(
      "Security: tenant organization ID is strictly server-bound from the verified API key / DOS.Me claim and must never be sent in the request body."
    );
  }
  return lines.join("\n");
}

function assertSafeRequestBody(operationId, body, requiredFields = []) {
  if (body && typeof body === "object" && "tenant_org_id" in body) {
    throw new Error(
      `Security violation: sample body for ${operationId} must never include tenant_org_id`
    );
  }
  if (
    body &&
    typeof body === "object" &&
    typeof body.date_a === "string" &&
    typeof body.date_b === "string" &&
    body.date_a > body.date_b
  ) {
    throw new Error(
      `Invalid date range in ${operationId}: date_a (${body.date_a}) must be <= date_b (${body.date_b})`
    );
  }
  for (const reqField of requiredFields) {
    if (!body || !(reqField in body)) {
      throw new Error(
        `Scenario or sample body for ${operationId} missing required field ${reqField}`
      );
    }
  }
}

function loadNormalizedOperations(repoRoot) {
  const openApiRaw = readFileSync(join(repoRoot, "docs/openapi-v1.yaml"), "utf8");
  const openApi = parseSimpleYaml(openApiRaw);
  const serverUrl = openApi?.servers?.[0]?.url ?? "https://api.dos.ai/v1/law";
  const defaultBaseUrl = serverUrl.replace(/\/+$/, "");
  const v1Prefix = "";
  const schemas = openApi?.components?.schemas ?? {};

  const operations = [];

  // 1. Gateway OpenAPI discovery route (documented in docs/openapi-v1.yaml)
  const discoveryMeta = OPERATION_METADATA.getOpenApiSpec;
  operations.push({
    operationId: "getOpenApiSpec",
    method: "GET",
    openApiPath: "/openapi.json",
    fullPath: "/openapi.json",
    displayName: discoveryMeta.displayName,
    slug: discoveryMeta.slug,
    group: discoveryMeta.group,
    tier: discoveryMeta.tier,
    writeRoleRequired: false,
    auth: "none",
    summary: "Fetch live host-matched OpenAPI 3.1.0 specification",
    description:
      "Public discovery endpoint exposed by the unified api.dos.ai/v1/law gateway with host-matched servers.",
    pathParams: [],
    queryParams: [],
    requiredBodyFields: [],
    body: null,
  });

  // 2. All REST v1 operations from docs/openapi-v1.yaml (preserving YAML path & method order)
  for (const [routePath, pathItem] of Object.entries(openApi?.paths ?? {})) {
    if (!pathItem || typeof pathItem !== "object") continue;
    for (const methodKey of Object.keys(pathItem)) {
      if (!HTTP_METHODS.includes(methodKey)) continue;
      const op = pathItem[methodKey];
      if (!op || typeof op !== "object") continue;
      const method = methodKey.toUpperCase();
      const operationId = op.operationId;
      if (!operationId) {
        throw new Error(`OpenAPI operation ${method} ${routePath} missing operationId`);
      }

      const meta = OPERATION_METADATA[operationId] ?? {
        group: inferDomainGroup(routePath),
        displayName: toTitleCase(operationId),
        slug: toKebabCase(operationId),
        tier: "paid",
        writeRoleRequired: method !== "GET",
      };

      const rawParams = Array.isArray(op.parameters) ? op.parameters : [];
      const pathParams = [];
      const queryParams = [];

      for (const param of rawParams) {
        const resolvedSchema = resolveSchemaRef(param.schema, schemas) ?? param.schema ?? {};
        if (param.in === "path") {
          const sampleValue =
            meta.samplePath?.[param.name] ??
            String(synthesizeScalarSample(param.name, resolvedSchema));
          pathParams.push({
            name: param.name,
            required: Boolean(param.required),
            value: String(sampleValue),
            description: param.description ?? "",
          });
        } else if (param.in === "query") {
          const sampleCfg = meta.sampleQuery?.[param.name];
          const value =
            sampleCfg?.value !== undefined
              ? String(sampleCfg.value)
              : String(synthesizeScalarSample(param.name, resolvedSchema));
          const enabled =
            sampleCfg?.enabled !== undefined ? Boolean(sampleCfg.enabled) : Boolean(param.required);
          queryParams.push({
            name: param.name,
            required: Boolean(param.required),
            value,
            enabled,
            description: param.description ?? "",
          });
        }
      }

      let body = null;
      let requiredBodyFields = [];
      const reqBodySchema = op.requestBody?.content?.["application/json"]?.schema;
      if (reqBodySchema) {
        const resolvedBodySchema = resolveSchemaRef(reqBodySchema, schemas) ?? {};
        requiredBodyFields = Array.isArray(resolvedBodySchema.required)
          ? [...resolvedBodySchema.required]
          : [];
        const sample = meta.sampleBody ? structuredClone(meta.sampleBody) : {};
        for (const reqField of requiredBodyFields) {
          if (!(reqField in sample)) {
            const propSchema =
              resolveSchemaRef(resolvedBodySchema.properties?.[reqField], schemas) ??
              resolvedBodySchema.properties?.[reqField];
            sample[reqField] = synthesizeScalarSample(reqField, propSchema);
          }
        }
        assertSafeRequestBody(operationId, sample, requiredBodyFields);
        body = sample;
      }

      const successMediaTypes = Object.keys(op?.responses?.["200"]?.content ?? {});
      const acceptHeader =
        successMediaTypes.length > 0 && !successMediaTypes.includes("application/json")
          ? `${successMediaTypes[0]}, application/json`
          : "application/json";

      operations.push({
        operationId,
        method,
        openApiPath: routePath,
        fullPath: `${v1Prefix}${routePath}`,
        displayName: meta.displayName,
        slug: meta.slug,
        group: meta.group,
        tier: meta.tier,
        writeRoleRequired: Boolean(meta.writeRoleRequired),
        auth: "bearer",
        acceptHeader,
        summary: op.summary ?? meta.displayName,
        description: op.description ?? op.summary ?? "",
        pathParams,
        queryParams,
        requiredBodyFields,
        body,
      });
    }
  }

  const scenarios = buildScenarioPacks(operations);

  return {
    openApi,
    defaultBaseUrl,
    v1Prefix,
    operations,
    scenarios,
  };
}

function buildScenarioPacks(operations) {
  const opById = new Map(operations.map((op) => [op.operationId, op]));
  return SCENARIO_PACKS.map((scenario) => {
    const resolvedSteps = scenario.steps.map((step, index) => {
      const baseOp = opById.get(step.operationId);
      if (!baseOp) {
        throw new Error(
          `Scenario ${scenario.key} references unknown OpenAPI operationId: ${step.operationId}`
        );
      }

      const pathParams = baseOp.pathParams.map((p) => {
        const override = step.pathOverrides?.[p.name];
        if (override === undefined) return { ...p };
        if (override && typeof override === "object") {
          return {
            ...p,
            value: override.postman,
            valueByClient: override,
          };
        }
        return {
          ...p,
          value: String(override),
        };
      });
      if (step.pathOverrides) {
        for (const paramName of Object.keys(step.pathOverrides)) {
          if (!pathParams.some((p) => p.name === paramName)) {
            throw new Error(
              `Scenario ${scenario.key} step ${step.slug} overrides unknown path param ${paramName}`
            );
          }
        }
      }

      const queryParams = baseOp.queryParams.map((q) => {
        const override = step.queryOverrides?.[q.name];
        if (!override) return { ...q };
        return {
          ...q,
          value: override.value !== undefined ? String(override.value) : q.value,
          enabled: override.enabled !== undefined ? Boolean(override.enabled) : q.enabled,
        };
      });
      if (step.queryOverrides) {
        for (const paramName of Object.keys(step.queryOverrides)) {
          if (!queryParams.some((q) => q.name === paramName)) {
            throw new Error(
              `Scenario ${scenario.key} step ${step.slug} overrides unknown query param ${paramName}`
            );
          }
        }
      }

      let body = baseOp.body ? structuredClone(baseOp.body) : null;
      if (step.bodyOverride !== undefined) {
        if (baseOp.body === null) {
          throw new Error(
            `Scenario ${scenario.key} step ${step.slug} sets bodyOverride on bodyless operation ${step.operationId}`
          );
        }
        if (step.bodyOverride === null) {
          throw new Error(
            `Scenario ${scenario.key} step ${step.slug} cannot set bodyOverride to null for ${step.operationId}`
          );
        }
        body = structuredClone(step.bodyOverride);
      }
      if (body !== null) {
        assertSafeRequestBody(step.operationId, body, baseOp.requiredBodyFields);
      }

      return {
        ...baseOp,
        displayName: step.displayName,
        slug: step.slug,
        stepNumber: index + 1,
        scenarioKey: scenario.key,
        scenarioNote: step.note,
        captureVar: step.captureVar ?? null,
        pathParams,
        queryParams,
        body,
      };
    });

    return {
      key: scenario.key,
      dirSlug: scenario.dirSlug,
      seq: scenario.seq,
      name: scenario.name,
      description: scenario.description,
      steps: resolvedSteps,
    };
  });
}

function toColonPath(pathTemplate) {
  return pathTemplate.replace(/\{([^}]+)\}/g, ":$1");
}

function buildPostmanRequestItem(op) {
  const colonPath = toColonPath(op.fullPath);
  const pathSegments = colonPath.replace(/^\/+/, "").split("/");
  const enabledQuery = op.queryParams.filter((q) => q.enabled);
  const qs = enabledQuery.map((q) => `${q.name}=${q.value}`).join("&");
  const rawUrl = `{{base_url}}${colonPath}${qs ? `?${qs}` : ""}`;

  const urlObj = {
    raw: rawUrl,
    host: ["{{base_url}}"],
    path: pathSegments,
  };

  if (op.pathParams.length > 0) {
    urlObj.variable = op.pathParams.map((p) => ({
      key: p.name,
      value: p.valueByClient?.postman ?? p.value,
      description: p.description || `Path parameter: ${p.name}`,
    }));
  }

  if (op.queryParams.length > 0) {
    urlObj.query = op.queryParams.map((q) => ({
      key: q.name,
      value: q.value,
      disabled: !q.enabled,
      description: q.description || `Query parameter: ${q.name}`,
    }));
  }

  const headers = [];
  if (op.body !== null) {
    headers.push({
      key: "Content-Type",
      value: "application/json",
      type: "text",
    });
  }
  headers.push({
    key: "Accept",
    value: op.acceptHeader || "application/json",
    type: "text",
  });

  const requestObj = {
    method: op.method,
    header: headers,
    url: urlObj,
    description: buildDescription(op),
  };

  if (op.auth === "none") {
    requestObj.auth = { type: "noauth" };
  }

  if (op.body !== null) {
    requestObj.body = {
      mode: "raw",
      raw: JSON.stringify(op.body, null, 2),
      options: {
        raw: {
          language: "json",
        },
      },
    };
  }

  const itemObj = {
    name: op.displayName,
    request: requestObj,
    response: [],
  };

  if (op.captureVar) {
    const { name, jsonField } = op.captureVar;
    itemObj.event = [
      {
        listen: "test",
        script: {
          type: "text/javascript",
          exec: [
            "if (pm.response.code >= 200 && pm.response.code < 300) {",
            "  const payload = pm.response.json();",
            `  if (payload && payload.${jsonField}) {`,
            `    pm.collectionVariables.set(${JSON.stringify(name)}, String(payload.${jsonField}));`,
            "  }",
            "}",
          ],
        },
      },
    ];
  }

  return itemObj;
}

function buildPostmanCollection({ openApi, defaultBaseUrl, operations, scenarios }) {
  const itemsByGroup = new Map(DOMAIN_GROUPS.map((g) => [g.key, []]));

  for (const op of operations) {
    itemsByGroup.get(op.group).push(buildPostmanRequestItem(op));
  }

  const scenarioFolderItem = {
    name: SCENARIOS_GROUP.name,
    description: SCENARIOS_GROUP.description,
    item: scenarios.map((scenario) => ({
      name: scenario.name,
      description: scenario.description,
      item: scenario.steps.map((step) => buildPostmanRequestItem(step)),
    })),
  };

  const collection = {
    info: {
      _postman_id: deterministicUuid("postman:law-dos-ai-v1"),
      name: openApi.info?.title ?? "DOS Legal Core API (api.dos.ai/v1/law / Luat.app)",
      description: `${openApi.info?.description ?? ""}\n\nOpenAPI ${openApi.openapi} (API v${openApi.info?.version ?? "1.0.0"}). Set the collection variable \`api_key\` (Current value) to your dos_sk_... key before calling /v1/law/* endpoints.`,
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    auth: {
      type: "bearer",
      bearer: [
        {
          key: "token",
          value: "{{api_key}}",
          type: "string",
        },
      ],
    },
    variable: [
      {
        key: "base_url",
        value: defaultBaseUrl,
        type: "string",
      },
      {
        key: "api_key",
        value: "",
        type: "string",
      },
      {
        key: "watch_subscription_id",
        value: "01950000-0000-7000-8000-000000000001",
        type: "string",
      },
    ],
    item: [
      ...DOMAIN_GROUPS.map((group) => ({
        name: group.name,
        description: group.description,
        item: itemsByGroup.get(group.key),
      })),
      scenarioFolderItem,
    ],
  };

  return `${JSON.stringify(collection, null, 2)}\n`;
}

function buildInsomniaRequestResource(op, { parentId, sortKey, idSeed }) {
  const colonPath = toColonPath(op.fullPath);
  const headers = [];
  if (op.body !== null) {
    headers.push({
      name: "Content-Type",
      value: "application/json",
    });
  }
  headers.push({
    name: "Accept",
    value: op.acceptHeader || "application/json",
  });

  const parameters = op.queryParams.map((q) => ({
    name: q.name,
    value: q.value,
    disabled: !q.enabled,
    description: q.description || "",
  }));

  const pathParameters = op.pathParams.map((p) => ({
    name: p.name,
    value: p.valueByClient?.insomnia ?? p.value,
  }));

  const authentication =
    op.auth === "none"
      ? {}
      : {
          type: "bearer",
          token: "{{ _.api_key }}",
        };

  const body =
    op.body !== null
      ? {
          mimeType: "application/json",
          text: JSON.stringify(op.body, null, 2),
        }
      : {};

  return {
    _id: deterministicInsomniaId("req", idSeed),
    parentId,
    modified: INSOMNIA_FIXED_TIMESTAMP_MS,
    created: INSOMNIA_FIXED_TIMESTAMP_MS,
    url: `{{ _.base_url }}${colonPath}`,
    name: op.displayName,
    description: buildDescription(op),
    method: op.method,
    body,
    parameters,
    pathParameters,
    headers,
    authentication,
    metaSortKey: sortKey,
    isPrivate: false,
    settingStoreCookies: true,
    settingSendCookies: true,
    settingDisableRenderRequestBody: false,
    settingEncodeUrl: true,
    settingRebuildPath: true,
    settingFollowRedirects: "global",
    _type: "request",
  };
}

function buildInsomniaExport({ openApi, defaultBaseUrl, operations, scenarios }) {
  const workspaceId = deterministicInsomniaId("wrk", "law-dos-ai-v1");
  const envId = deterministicInsomniaId("env", "law-dos-ai-v1:base");

  const resources = [
    {
      _id: workspaceId,
      parentId: null,
      modified: INSOMNIA_FIXED_TIMESTAMP_MS,
      created: INSOMNIA_FIXED_TIMESTAMP_MS,
      name: openApi.info?.title ?? "DOS Legal Core API (api.dos.ai/v1/law / Luat.app)",
      description: `${openApi.info?.description ?? ""} (OpenAPI ${openApi.openapi}, v${openApi.info?.version ?? "1.0.0"})`,
      scope: "collection",
      _type: "workspace",
    },
    {
      _id: envId,
      parentId: workspaceId,
      modified: INSOMNIA_FIXED_TIMESTAMP_MS,
      created: INSOMNIA_FIXED_TIMESTAMP_MS,
      name: "Base Environment",
      data: {
        base_url: defaultBaseUrl,
        api_key: "",
        watch_subscription_id: "01950000-0000-7000-8000-000000000001",
      },
      dataPropertyOrder: {
        "&": ["base_url", "api_key", "watch_subscription_id"],
      },
      color: null,
      isPrivate: false,
      metaSortKey: INSOMNIA_FIXED_TIMESTAMP_MS,
      _type: "environment",
    },
  ];

  const groupIdByKey = new Map();
  for (const group of DOMAIN_GROUPS) {
    const groupId = deterministicInsomniaId("fld", `law-dos-ai-v1:${group.key}`);
    groupIdByKey.set(group.key, groupId);
    resources.push({
      _id: groupId,
      parentId: workspaceId,
      modified: INSOMNIA_FIXED_TIMESTAMP_MS,
      created: INSOMNIA_FIXED_TIMESTAMP_MS,
      name: group.name,
      description: group.description,
      environment: {},
      environmentPropertyOrder: null,
      metaSortKey: group.seq * 1000,
      _type: "request_group",
    });
  }

  const scenariosRootId = deterministicInsomniaId("fld", `law-dos-ai-v1:${SCENARIOS_GROUP.key}`);
  resources.push({
    _id: scenariosRootId,
    parentId: workspaceId,
    modified: INSOMNIA_FIXED_TIMESTAMP_MS,
    created: INSOMNIA_FIXED_TIMESTAMP_MS,
    name: SCENARIOS_GROUP.name,
    description: SCENARIOS_GROUP.description,
    environment: {},
    environmentPropertyOrder: null,
    metaSortKey: SCENARIOS_GROUP.seq * 1000,
    _type: "request_group",
  });

  const scenarioGroupIdByKey = new Map();
  for (const scenario of scenarios) {
    const scenarioGroupId = deterministicInsomniaId(
      "fld",
      `law-dos-ai-v1:scenario:${scenario.key}`
    );
    scenarioGroupIdByKey.set(scenario.key, scenarioGroupId);
    resources.push({
      _id: scenarioGroupId,
      parentId: scenariosRootId,
      modified: INSOMNIA_FIXED_TIMESTAMP_MS,
      created: INSOMNIA_FIXED_TIMESTAMP_MS,
      name: scenario.name,
      description: scenario.description,
      environment: {},
      environmentPropertyOrder: null,
      metaSortKey: scenario.seq * 1000,
      _type: "request_group",
    });
  }

  const perGroupCounter = new Map(DOMAIN_GROUPS.map((g) => [g.key, 0]));

  for (const op of operations) {
    const idx = perGroupCounter.get(op.group) + 1;
    perGroupCounter.set(op.group, idx);

    resources.push(
      buildInsomniaRequestResource(op, {
        parentId: groupIdByKey.get(op.group),
        sortKey: idx * 100,
        idSeed: `law-dos-ai-v1:${op.operationId}`,
      })
    );
  }

  for (const scenario of scenarios) {
    const scenarioParentId = scenarioGroupIdByKey.get(scenario.key);
    for (const step of scenario.steps) {
      resources.push(
        buildInsomniaRequestResource(step, {
          parentId: scenarioParentId,
          sortKey: step.stepNumber * 100,
          idSeed: `law-dos-ai-v1:scenario:${scenario.key}:${step.slug}`,
        })
      );
    }
  }

  const exportDoc = {
    _type: "export",
    __export_format: 4,
    __export_date: INSOMNIA_FIXED_EXPORT_DATE,
    __export_source: "dos-luat.generate-collections:1.0.0",
    resources,
  };

  return `${JSON.stringify(exportDoc, null, 2)}\n`;
}

function buildBrunoDocsSafe(op) {
  return buildDescription(op).replace(/[{}]/g, "");
}

function buildBrunoRequestFile(op, seq) {
  const methodKey = op.method.toLowerCase();
  const colonPath = toColonPath(op.fullPath);
  const bodyMode = op.body !== null ? "json" : "none";
  const authMode = op.auth === "none" ? "none" : "bearer";

  const blocks = [];

  blocks.push(
    [
      "meta {",
      `  name: ${op.displayName}`,
      "  type: http",
      `  seq: ${seq}`,
      "}",
    ].join("\n")
  );

  blocks.push(
    [
      `${methodKey} {`,
      `  url: {{base_url}}${colonPath}`,
      `  body: ${bodyMode}`,
      `  auth: ${authMode}`,
      "}",
    ].join("\n")
  );

  if (op.queryParams.length > 0) {
    const queryLines = op.queryParams.map((q) => {
      const prefix = q.enabled ? "" : "~";
      return `  ${prefix}${q.name}: ${q.value}`;
    });
    blocks.push(["params:query {", ...queryLines, "}"].join("\n"));
  }

  if (op.pathParams.length > 0) {
    const pathLines = op.pathParams.map((p) => `  ${p.name}: ${p.valueByClient?.bruno ?? p.value}`);
    blocks.push(["params:path {", ...pathLines, "}"].join("\n"));
  }

  const headerLines = [];
  if (op.body !== null) {
    headerLines.push("  Content-Type: application/json");
  }
  headerLines.push(`  Accept: ${op.acceptHeader || "application/json"}`);
  blocks.push(["headers {", ...headerLines, "}"].join("\n"));

  if (authMode === "bearer") {
    blocks.push(["auth:bearer {", "  token: {{api_key}}", "}"].join("\n"));
  }

  if (op.body !== null) {
    const indentedBody = JSON.stringify(op.body, null, 2)
      .split("\n")
      .map((line) => `  ${line}`)
      .join("\n");
    blocks.push(["body:json {", indentedBody, "}"].join("\n"));
  }

  if (op.captureVar) {
    const { name, jsonField } = op.captureVar;
    blocks.push(
      [
        "vars:post-response {",
        `  ${name}: res.body?.${jsonField} ?? bru.getEnvVar("${name}")`,
        "}",
      ].join("\n")
    );
  }

  const docsLines = buildBrunoDocsSafe(op)
    .split("\n")
    .map((line) => (line.length > 0 ? `  ${line}` : ""));
  blocks.push(["docs {", ...docsLines, "}"].join("\n"));

  return `${blocks.join("\n\n")}\n`;
}

function buildBrunoFolderFile(name, seq) {
  return ["meta {", `  name: ${name}`, `  seq: ${seq}`, "}", ""].join("\n");
}

function buildBrunoFiles({ openApi, defaultBaseUrl, operations, scenarios }) {
  const files = {};

  files[`${BRUNO_ROOT_REL}/bruno.json`] = `${JSON.stringify(
    {
      version: "1",
      name: openApi.info?.title ?? "DOS Legal Core API (api.dos.ai/v1/law / Luat.app)",
      type: "collection",
      ignore: ["node_modules", ".git"],
    },
    null,
    2
  )}\n`;

  files[`${BRUNO_ROOT_REL}/environments/production.bru`] = [
    "vars {",
    `  base_url: ${defaultBaseUrl}`,
    "  watch_subscription_id: 01950000-0000-7000-8000-000000000001",
    "}",
    "",
    "vars:secret [",
    "  api_key",
    "]",
    "",
  ].join("\n");

  for (const group of DOMAIN_GROUPS) {
    files[`${BRUNO_ROOT_REL}/${group.key}/folder.bru`] = buildBrunoFolderFile(
      group.name,
      group.seq
    );
  }

  const perGroupCounter = new Map(DOMAIN_GROUPS.map((g) => [g.key, 0]));
  for (const op of operations) {
    const seq = perGroupCounter.get(op.group) + 1;
    perGroupCounter.set(op.group, seq);
    files[`${BRUNO_ROOT_REL}/${op.group}/${op.slug}.bru`] = buildBrunoRequestFile(op, seq);
  }

  files[`${BRUNO_ROOT_REL}/${SCENARIOS_GROUP.key}/folder.bru`] = buildBrunoFolderFile(
    SCENARIOS_GROUP.name,
    SCENARIOS_GROUP.seq
  );

  for (const scenario of scenarios) {
    const scenarioDir = `${BRUNO_ROOT_REL}/${SCENARIOS_GROUP.key}/${scenario.dirSlug}`;
    files[`${scenarioDir}/folder.bru`] = buildBrunoFolderFile(scenario.name, scenario.seq);
    for (const step of scenario.steps) {
      files[`${scenarioDir}/${step.slug}.bru`] = buildBrunoRequestFile(step, step.stepNumber);
    }
  }

  return files;
}

export function buildCollections({ repoRoot = REPO_ROOT } = {}) {
  const parsed = loadNormalizedOperations(repoRoot);
  const files = {
    [POSTMAN_REL_PATH]: buildPostmanCollection(parsed),
    [INSOMNIA_REL_PATH]: buildInsomniaExport(parsed),
    ...buildBrunoFiles(parsed),
  };

  return {
    files,
    operations: parsed.operations,
    scenarios: parsed.scenarios,
    defaultBaseUrl: parsed.defaultBaseUrl,
  };
}

function walkRelativeFiles(dirPath, rootBase) {
  if (!existsSync(dirPath)) return [];
  const results = [];
  for (const entry of readdirSync(dirPath)) {
    const full = join(dirPath, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walkRelativeFiles(full, rootBase));
    } else {
      results.push(relative(rootBase, full).replace(/\\/g, "/"));
    }
  }
  return results.sort();
}

export function writeCollections({ repoRoot = REPO_ROOT } = {}) {
  const { files, operations, scenarios } = buildCollections({ repoRoot });
  const expectedSet = new Set(Object.keys(files));

  for (const existingRel of walkRelativeFiles(join(repoRoot, "collections"), repoRoot)) {
    const isGeneratedSubtree =
      existingRel.startsWith("collections/postman/") ||
      existingRel.startsWith("collections/insomnia/") ||
      existingRel.startsWith("collections/bruno/");
    if (isGeneratedSubtree && !expectedSet.has(existingRel)) {
      rmSync(join(repoRoot, existingRel), { force: true });
    }
  }

  for (const [relPath, content] of Object.entries(files)) {
    const absPath = join(repoRoot, relPath);
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, content, "utf8");
  }

  const scenarioRequestCount = scenarios.reduce((sum, s) => sum + s.steps.length, 0);

  return {
    fileCount: Object.keys(files).length,
    operationCount: operations.length,
    scenarioCount: scenarios.length,
    scenarioRequestCount,
    files: Object.keys(files).sort(),
  };
}

export function verifyCollections({ repoRoot = REPO_ROOT } = {}) {
  const errors = [];
  const { files, operations, scenarios } = buildCollections({ repoRoot });
  const expectedScenarioRequestCount = scenarios.reduce((sum, s) => sum + s.steps.length, 0);

  const restOpsCount = operations.filter((op) => op.operationId !== "getOpenApiSpec").length;
  if (restOpsCount !== 37) {
    errors.push(`Expected 37 REST v1 operations from docs/openapi-v1.yaml, got ${restOpsCount}`);
  }
  if (operations.length !== 38) {
    errors.push(`Expected 38 total operations (37 REST v1 + GET /openapi.json), got ${operations.length}`);
  }
  if (scenarios.length !== 9 || expectedScenarioRequestCount !== 36) {
    errors.push(
      `Expected 9 scenario packs with 36 total requests, got ${scenarios.length} packs / ${expectedScenarioRequestCount} requests`
    );
  }

  const expectedPaths = Object.keys(files).sort();
  const actualGeneratedFiles = [
    ...walkRelativeFiles(join(repoRoot, "collections/postman"), repoRoot),
    ...walkRelativeFiles(join(repoRoot, "collections/insomnia"), repoRoot),
    ...walkRelativeFiles(join(repoRoot, "collections/bruno"), repoRoot),
  ].sort();

  for (const relPath of expectedPaths) {
    const absPath = join(repoRoot, relPath);
    if (!existsSync(absPath)) {
      errors.push(`Missing generated collection file: ${relPath}`);
      continue;
    }
    const actual = readFileSync(absPath, "utf8");
    if (actual !== files[relPath]) {
      errors.push(`Collection drift detected in ${relPath} (run: node scripts/generate-collections.mjs)`);
    }
    if (SECRET_KEY_RE.test(actual)) {
      errors.push(`Secret hygiene violation in ${relPath}: looks like a real dos_sk_ API key`);
    }
    if (RETIRED_HOST_RE.test(actual)) {
      errors.push(`Retired hostname violation in ${relPath}: found law.dos.ai`);
    }
    if (actual.includes("tenant_org_id")) {
      errors.push(`Security violation in ${relPath}: unexpected tenant_org_id reference`);
    }
  }

  const expectedSet = new Set(expectedPaths);
  for (const relPath of actualGeneratedFiles) {
    if (!expectedSet.has(relPath)) {
      errors.push(`Unexpected stale file in collections/: ${relPath}`);
    }
  }

  // Structural checks on Postman v2.1.0
  const postmanRaw = files[POSTMAN_REL_PATH];
  const postman = JSON.parse(postmanRaw);
  if (
    postman?.info?.schema !==
    "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
  ) {
    errors.push(`${POSTMAN_REL_PATH} must use Postman Collection v2.1.0 schema`);
  }
  if (postman?.auth?.type !== "bearer") {
    errors.push(`${POSTMAN_REL_PATH} must define collection-level bearer auth`);
  }
  const postmanVars = Object.fromEntries((postman.variable ?? []).map((v) => [v.key, v.value]));
  if (postmanVars.base_url !== "https://api.dos.ai/v1/law" || postmanVars.api_key !== "") {
    errors.push(`${POSTMAN_REL_PATH} must define base_url="https://api.dos.ai/v1/law" and empty api_key placeholder`);
  }
  const postmanTopFolders = postman.item ?? [];
  const expectedTopFolderCount = DOMAIN_GROUPS.length + 1;
  if (postmanTopFolders.length !== expectedTopFolderCount) {
    errors.push(
      `${POSTMAN_REL_PATH} expected ${expectedTopFolderCount} top-level folders (${DOMAIN_GROUPS.length} domain + Scenarios), found ${postmanTopFolders.length}`
    );
  }
  const postmanDomainFolders = postmanTopFolders.filter((f) =>
    DOMAIN_GROUPS.some((g) => g.name === f.name)
  );
  if (postmanDomainFolders.length !== DOMAIN_GROUPS.length) {
    errors.push(`${POSTMAN_REL_PATH} missing one or more OpenAPI domain folders`);
  }
  const postmanDomainRequests = postmanDomainFolders.flatMap((folder) => folder.item ?? []);
  if (postmanDomainRequests.length !== 38) {
    errors.push(
      `${POSTMAN_REL_PATH} expected 38 OpenAPI endpoint requests across domain folders, found ${postmanDomainRequests.length}`
    );
  }
  const postmanDiscovery = postmanDomainRequests.find(
    (r) => r.request?.url?.raw === "{{base_url}}/openapi.json"
  );
  if (postmanDiscovery?.request?.auth?.type !== "noauth") {
    errors.push(`${POSTMAN_REL_PATH} GET /openapi.json must set auth.type="noauth"`);
  }
  const postmanScenariosFolder = postmanTopFolders.find((f) => f.name === SCENARIOS_GROUP.name);
  const postmanScenarioPacks = postmanScenariosFolder?.item ?? [];
  if (postmanScenarioPacks.length !== scenarios.length) {
    errors.push(
      `${POSTMAN_REL_PATH} expected ${scenarios.length} scenario folders under ${SCENARIOS_GROUP.name}, found ${postmanScenarioPacks.length}`
    );
  }
  const postmanScenarioRequests = postmanScenarioPacks.flatMap((folder) => folder.item ?? []);
  if (postmanScenarioRequests.length !== expectedScenarioRequestCount) {
    errors.push(
      `${POSTMAN_REL_PATH} expected ${expectedScenarioRequestCount} scenario requests, found ${postmanScenarioRequests.length}`
    );
  }

  // Structural checks on Insomnia v4
  const insomniaRaw = files[INSOMNIA_REL_PATH];
  const insomnia = JSON.parse(insomniaRaw);
  if (insomnia?._type !== "export" || insomnia?.__export_format !== 4) {
    errors.push(`${INSOMNIA_REL_PATH} must be a valid Insomnia v4 export`);
  }
  const insomniaEnv = (insomnia.resources ?? []).find((r) => r._type === "environment");
  if (
    insomniaEnv?.data?.base_url !== "https://api.dos.ai/v1/law" ||
    insomniaEnv?.data?.api_key !== ""
  ) {
    errors.push(`${INSOMNIA_REL_PATH} Base Environment must define base_url="https://api.dos.ai/v1/law" and empty api_key`);
  }
  const insomniaWorkspace = (insomnia.resources ?? []).find((r) => r._type === "workspace");
  const insomniaGroups = (insomnia.resources ?? []).filter((r) => r._type === "request_group");
  const expectedInsomniaGroupCount = DOMAIN_GROUPS.length + 1 + scenarios.length;
  if (insomniaGroups.length !== expectedInsomniaGroupCount) {
    errors.push(
      `${INSOMNIA_REL_PATH} expected ${expectedInsomniaGroupCount} request_group resources, found ${insomniaGroups.length}`
    );
  }
  const insomniaDomainGroupIds = new Set(
    insomniaGroups
      .filter((g) => g.parentId === insomniaWorkspace?._id && g.name !== SCENARIOS_GROUP.name)
      .map((g) => g._id)
  );
  const insomniaScenariosRoot = insomniaGroups.find(
    (g) => g.parentId === insomniaWorkspace?._id && g.name === SCENARIOS_GROUP.name
  );
  const insomniaScenarioGroupIds = new Set(
    insomniaGroups
      .filter((g) => insomniaScenariosRoot && g.parentId === insomniaScenariosRoot._id)
      .map((g) => g._id)
  );
  if (insomniaDomainGroupIds.size !== DOMAIN_GROUPS.length) {
    errors.push(`${INSOMNIA_REL_PATH} expected ${DOMAIN_GROUPS.length} domain request_groups`);
  }
  if (insomniaScenarioGroupIds.size !== scenarios.length) {
    errors.push(`${INSOMNIA_REL_PATH} expected ${scenarios.length} scenario request_groups`);
  }
  const insomniaReqs = (insomnia.resources ?? []).filter((r) => r._type === "request");
  const insomniaDomainReqs = insomniaReqs.filter((r) => insomniaDomainGroupIds.has(r.parentId));
  const insomniaScenarioReqs = insomniaReqs.filter((r) => insomniaScenarioGroupIds.has(r.parentId));
  if (insomniaDomainReqs.length !== 38) {
    errors.push(
      `${INSOMNIA_REL_PATH} expected 38 OpenAPI request resources, found ${insomniaDomainReqs.length}`
    );
  }
  if (insomniaScenarioReqs.length !== expectedScenarioRequestCount) {
    errors.push(
      `${INSOMNIA_REL_PATH} expected ${expectedScenarioRequestCount} scenario request resources, found ${insomniaScenarioReqs.length}`
    );
  }
  const insomniaDiscovery = insomniaDomainReqs.find(
    (r) => r.url === "{{ _.base_url }}/openapi.json"
  );
  if (!insomniaDiscovery || Object.keys(insomniaDiscovery.authentication ?? {}).length !== 0) {
    errors.push(`${INSOMNIA_REL_PATH} GET /openapi.json must not require authentication`);
  }
  const insomniaAuthReqs = insomniaReqs.filter((r) => r.url !== "{{ _.base_url }}/openapi.json");
  if (
    insomniaAuthReqs.some(
      (r) => r.authentication?.type !== "bearer" || r.authentication?.token !== "{{ _.api_key }}"
    )
  ) {
    errors.push(`${INSOMNIA_REL_PATH} all /v1/law/* requests must use bearer {{ _.api_key }}`);
  }

  // Structural checks on Bruno
  const brunoJson = JSON.parse(files[`${BRUNO_ROOT_REL}/bruno.json`]);
  if (brunoJson?.type !== "collection" || brunoJson?.version !== "1") {
    errors.push(`${BRUNO_ROOT_REL}/bruno.json must declare version "1" and type "collection"`);
  }
  const brunoEnv = files[`${BRUNO_ROOT_REL}/environments/production.bru`] ?? "";
  if (!brunoEnv.includes("base_url: https://api.dos.ai/v1/law") || !brunoEnv.includes("api_key")) {
    errors.push(`${BRUNO_ROOT_REL}/environments/production.bru missing base_url or api_key`);
  }
  const brunoOpenApi = files[`${BRUNO_ROOT_REL}/discovery/get-openapi-spec.bru`] ?? "";
  if (!brunoOpenApi.includes("auth: none")) {
    errors.push(`${BRUNO_ROOT_REL}/discovery/get-openapi-spec.bru must declare auth: none`);
  }
  for (const op of operations) {
    if (op.operationId === "getOpenApiSpec") continue;
    const bruPath = `${BRUNO_ROOT_REL}/${op.group}/${op.slug}.bru`;
    const bruText = files[bruPath] ?? "";
    if (!bruText.includes("auth: bearer") || !bruText.includes("token: {{api_key}}")) {
      errors.push(`${bruPath} must use bearer auth with {{api_key}}`);
    }
  }
  if (!files[`${BRUNO_ROOT_REL}/${SCENARIOS_GROUP.key}/folder.bru`]) {
    errors.push(`${BRUNO_ROOT_REL}/${SCENARIOS_GROUP.key}/folder.bru missing`);
  }
  for (const scenario of scenarios) {
    const scenarioDir = `${BRUNO_ROOT_REL}/${SCENARIOS_GROUP.key}/${scenario.dirSlug}`;
    if (!files[`${scenarioDir}/folder.bru`]) {
      errors.push(`${scenarioDir}/folder.bru missing`);
    }
    for (const step of scenario.steps) {
      const bruPath = `${scenarioDir}/${step.slug}.bru`;
      const bruText = files[bruPath] ?? "";
      if (!bruText.includes("auth: bearer") || !bruText.includes("token: {{api_key}}")) {
        errors.push(`${bruPath} must use bearer auth with {{api_key}}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    fileCount: expectedPaths.length,
    operationCount: operations.length,
    scenarioCount: scenarios.length,
    scenarioRequestCount: expectedScenarioRequestCount,
  };
}

function parseCliArgs(argv) {
  const opts = { check: false, help: false };
  for (const arg of argv) {
    if (arg === "--check") {
      opts.check = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log("Usage: node scripts/generate-collections.mjs [--check]");
    return;
  }

  if (opts.check) {
    const result = verifyCollections({ repoRoot: REPO_ROOT });
    if (!result.ok) {
      console.error("API collections parity check FAILED:");
      for (const err of result.errors) {
        console.error(`  - ${err}`);
      }
      process.exit(1);
    }
    console.log(
      `API collections parity check PASSED (${result.operationCount} operations + ${result.scenarioRequestCount} scenario requests across ${result.scenarioCount} scenario packs in ${result.fileCount} generated files synced with docs/openapi-v1.yaml).`
    );
    return;
  }

  const writeRes = writeCollections({ repoRoot: REPO_ROOT });
  const verifyRes = verifyCollections({ repoRoot: REPO_ROOT });
  if (!verifyRes.ok) {
    console.error("Generated API collections failed verification:");
    for (const err of verifyRes.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(
    `Generated ${writeRes.fileCount} API collection files (${writeRes.operationCount} operations + ${writeRes.scenarioRequestCount} scenario requests across ${writeRes.scenarioCount} scenario packs) into collections/.`
  );
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
