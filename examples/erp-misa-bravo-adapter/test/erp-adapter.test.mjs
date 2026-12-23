import assert from "node:assert/strict";
import http from "node:http";
import { describe, it, before, after } from "node:test";

import {
  CANONICAL_CASE_LAW_ORIGIN,
  CANONICAL_DVCQG_ORIGIN,
  CATALOG_DEGRADED_WARNING,
  CATALOG_QUERY_MAX_LENGTH,
  DeliveryReplayCache,
  HS_NON_ADVICE_DISCLAIMER_EN,
  HS_NON_ADVICE_DISCLAIMER_VI,
  PROCEDURE_NON_ADVICE_DISCLAIMER_EN,
  PROCEDURE_NON_ADVICE_DISCLAIMER_VI,
  annotateCatalogItems,
  assertStrongSecret,
  browseCatalog,
  calculateHsTariff,
  createErpHttpServer,
  createErpLegalAdapter,
  evaluateAccountingGate,
  extractProcedureDriftAlerts,
  formatProcedureDetailHtml,
  getHsCodeDetail,
  getProcedureDetail,
  normalizeBravoPayload,
  normalizeCatalogQuery,
  normalizeHsCalculateRequest,
  normalizeHsCodeInput,
  normalizeHsSearchQuery,
  normalizeMisaPayload,
  normalizeProcedureCodeOrSlug,
  normalizeProcedureSearchQuery,
  redactSecrets,
  sanitizeDvcqgSourceUrl,
  searchHsCodes,
  searchProcedures,
  signDosLegalWatchPayload,
  signErpWebhookPayload,
  validateApiBaseUrl,
  verifyDosLegalWatchWebhook,
  verifyErpWebhookSignature,
} from "../src/adapter.mjs";

const STRONG_ERP_SECRET = "erp_misa_bravo_hmac_k9q2w8x4m7p3v6z1";
const STRONG_DOS_WATCH_SECRET = "dos_watch_hmac_s7n4b2c9f5h8j1k6r3t0";
const SYNTHETIC_API_KEY = ["dos", "sk", "offline_mock_adapter_key_9a8b7c6d"].join("_");

function makeBaseBusinessRiskSummary(taxCode, overallStatus = "no_adverse_record", confirmedSignals = []) {
  return {
    tax_code: taxCode,
    evaluated_at: "2026-12-20T05:00:00Z",
    entity_profile: {
      entity_kind: "enterprise",
      official_name: "CONG TY TNHH THUONG MAI MINH ANH",
      official_address: "Ha Noi, Viet Nam",
      tax_department: "Chi cuc Thue khu vuc I",
      tax_status_code: overallStatus === "no_adverse_record" ? "00" : "06",
      tax_status_verbatim: overallStatus === "no_adverse_record" ? "NNT dang hoat dong" : "NNT khong hoat dong tai dia chi da dang ky",
      primary_industry: null,
      industries: [],
      provider: "casso_idkit",
      degraded: false,
      fetched_at: "2026-12-20T05:00:00Z",
    },
    overall_status: overallStatus,
    confirmed_signals: confirmedSignals,
    upcoming_notices: [],
    fuzzy_candidates: [],
    official_deep_links: {
      gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/",
      gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
      gdt_public_disclosure: "https://gdt.gov.vn/",
      moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
      procurement_violators: "https://muasamcong.mpi.gov.vn/",
      court_judgments_search: "https://congbobanan.toaan.gov.vn/",
    },
    coverage_disclaimers: ["Official public registry snapshot; verify directly on GDT portal."],
  };
}

describe("MISA AMIS / meInvoice & Bravo 8R3 ERP Adapter", () => {
  let server;
  let baseUrl;
  const recordedRequests = [];

  before(async () => {
    server = http.createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const parsedBody = rawBody ? JSON.parse(rawBody) : null;

      recordedRequests.push({
        method: req.method,
        pathname: url.pathname,
        searchParams: Object.fromEntries(url.searchParams.entries()),
        auth: req.headers.authorization,
        body: parsedBody,
      });

      if (url.pathname.startsWith("/v1/law/redirect-trap")) {
        res.writeHead(302, { Location: "https://169.254.169.254/latest/meta-data/" });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/law/risk/invoice-check") {
        const { tax_code, invoice_date, invoice_amount_vnd } = parsedBody;

        // Simulate upstream 503 outage
        if (tax_code === "0109999999") {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "SERVICE_UNAVAILABLE", message: "Upstream GDT gateway timeout" }));
          return;
        }

        // Simulate Gate 4 unapproved rule
        if (tax_code === "0108888888") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              tax_code,
              invoice_date,
              temporal_verdict: "verification_required_unapproved_rule",
              applicable_regime: {
                regime_label: "Pending Gate 4 approval",
                gate4_approved: false,
                cashless_threshold_vnd: null,
                cashless_proof_required: null,
              },
              earliest_subsequent_adverse_notice_date: null,
              triggering_notices: [],
              statutory_citations: [],
              explanatory_dossier_checklist: [],
              warnings: ["Rule awaiting Gate 4 sign-off"],
              business_risk_summary: makeBaseBusinessRiskSummary(tax_code, "no_adverse_record"),
            }),
          );
          return;
        }

        // Simulate point-in-time issued_before_notice
        if (tax_code === "0107777777") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              tax_code,
              invoice_date,
              temporal_verdict: "issued_before_notice",
              applicable_regime: {
                regime_label: "Post-2025-07-01 Cashless Threshold (5,000,000 VND)",
                gate4_approved: true,
                cashless_threshold_vnd: 5_000_000,
                cashless_proof_required: (invoice_amount_vnd ?? 0) >= 5_000_000 ? "mandatory" : "conditional_on_same_day_total",
              },
              earliest_subsequent_adverse_notice_date: "2026-09-15",
              triggering_notices: [],
              statutory_citations: [
                {
                  node_uri: "vn/nd/2020/123-nd-cp/art-10",
                  doc_number: "123/2020/ND-CP",
                  heading: "Noi dung hoa don dien tu",
                },
              ],
              explanatory_dossier_checklist: [
                {
                  item_code: "BANK_PAYMENT_PROOF",
                  title_vi: "Chung tu thanh toan khong dung tien mat",
                  required_level: "mandatory",
                  notes_vi: "Luu uy nhiem chi khop ngay hoa don va so tien.",
                },
                {
                  item_code: "ECONOMIC_CONTRACT",
                  title_vi: "Hop dong kinh te va bien ban giao nhan",
                  required_level: "mandatory",
                  notes_vi: "Chung minh giao dich thuc te truoc ngay thong bao rui ro.",
                },
              ],
              warnings: [],
              business_risk_summary: makeBaseBusinessRiskSummary(tax_code, "adverse_bulletin_recorded"),
            }),
          );
          return;
        }

        // Simulate CRITICAL adverse notice window
        if (tax_code === "0106666666") {
          const signal = {
            record_id: "01950000-0000-7000-8000-000000000666",
            notice_type: "tax_abandoned_address",
            source_name: "Tong cuc Thue",
            notice_number: "TB-2026-666",
            issuing_authority: "Chi cuc Thue Quan 1",
            notice_date: "2026-05-01",
            effective_from: "2026-05-01",
            effective_to: null,
            status_summary_verbatim: "NNT khong hoat dong tai dia chi da dang ky",
            amount_vnd: null,
            source_url: "https://tracuunnt.gdt.gov.vn/",
            synced_at: "2026-12-20T05:00:00Z",
            match_confidence: "exact_mst",
            is_active: true,
          };
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              tax_code,
              invoice_date,
              temporal_verdict: "issued_during_adverse_notice_window",
              applicable_regime: {
                regime_label: "Post-2025-07-01 Cashless Threshold (5,000,000 VND)",
                gate4_approved: true,
                cashless_threshold_vnd: 5_000_000,
                cashless_proof_required: "mandatory",
              },
              earliest_subsequent_adverse_notice_date: null,
              triggering_notices: [signal],
              statutory_citations: [],
              explanatory_dossier_checklist: [],
              warnings: ["Seller had active adverse notice on invoice_date"],
              business_risk_summary: makeBaseBusinessRiskSummary(tax_code, "adverse_bulletin_recorded", [signal]),
            }),
          );
          return;
        }

        // Default clean invoice verdict
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            tax_code,
            invoice_date,
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: {
              regime_label: "Post-2025-07-01 Cashless Threshold (5,000,000 VND)",
              gate4_approved: true,
              cashless_threshold_vnd: 5_000_000,
              cashless_proof_required: (invoice_amount_vnd ?? 0) >= 5_000_000 ? "mandatory" : "recommended",
            },
            earliest_subsequent_adverse_notice_date: null,
            triggering_notices: [],
            statutory_citations: [],
            explanatory_dossier_checklist: [],
            warnings: [],
            business_risk_summary: makeBaseBusinessRiskSummary(tax_code, "no_adverse_record"),
          }),
        );
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/law/risk/lookup") {
        const { tax_code } = parsedBody;
        if (tax_code === "0306666666") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(makeBaseBusinessRiskSummary(tax_code, "tax_status_abnormal")));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(makeBaseBusinessRiskSummary(tax_code, "no_adverse_record")));
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/law/compliance/impact") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            target_uri: parsedBody.doc_uri ?? parsedBody.node_uri,
            date_a: parsedBody.date_a,
            date_b: parsedBody.date_b,
            impact_level: "high",
            added_obligations: [],
            modified_obligations: [],
            removed_obligations: [],
            affected_rule_codes: ["VAT_CASHLESS_5M_VND"],
            action_items: ["Update ERP AP posting threshold to 5,000,000 VND."],
            transition_notes: ["Applies from 2025-07-01."],
            diff_summary: {
              node_uri: "vn/nd/2020/123-nd-cp/art-10",
              version_a_id: "01950000-0000-7000-8000-000000000011",
              version_b_id: "01950000-0000-7000-8000-000000000012",
              changed: true,
              added_hunks: 1,
              deleted_hunks: 0,
              replaced_hunks: 1,
              amending_doc_number: "70/2025/ND-CP",
              amending_doc_uri: "vn/nd/2025/70-2025-nd-cp",
              amendment_effective_date: "2025-06-01",
              operative_amending_acts: [
                {
                  doc_uri: "vn/nd/2025/70-2025-nd-cp",
                  doc_number: "70/2025/ND-CP",
                  effective_date: "2025-06-01",
                  relation_type: "amends",
                  affected_node_uris: ["vn/nd/2020/123-nd-cp/art-10"],
                },
              ],
              consolidated_source_doc_number: "05/VBHN-BTC",
              consolidated_source_doc_uri: "vn/vbhn/2025/05-vbhn-btc",
              consolidated_source_effective_date: "2025-07-10",
            },
            source_version_ids: ["01950000-0000-7000-8000-000000000012"],
            human_review_required: true,
            warnings: [],
          }),
        );
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/case-law") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            items: [
              {
                id: "01950000-0000-7000-8000-000000000101",
                slug: "an-le-so-55-2022-al",
                precedent_number: "55/2022/AL",
                title: "An le ve hoa don va nghia vu thue",
                decision_number: "323/QD-CA",
                promulgated_date: "2022-10-14",
                effective_date: "2022-11-15",
                status: "active",
                domain_slug: "thue-tai-chinh",
                legal_issue: "Xac dinh nghia vu thue doi voi hoa don dien tu",
                situation_summary: "Tranh chap khau tru thue GTGT",
                legal_solution: "Can cu chung tu thanh toan va thoi diem phat hanh hoa don",
                source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chi-tiet-an-le?dDocName=TAND255",
                updated_at: "2026-12-01T00:00:00Z",
                legal_basis_count: 2,
                linked_legal_basis_count: 2,
              },
              {
                id: "01950000-0000-7000-8000-000000000102",
                slug: "spoofed-precedent",
                precedent_number: "99/2026/AL",
                title: "Non-canonical URL must be dropped",
                decision_number: null,
                promulgated_date: null,
                effective_date: null,
                status: "active",
                domain_slug: "thue-tai-chinh",
                legal_issue: "Spoof",
                situation_summary: "Spoof",
                legal_solution: "Spoof",
                source_url: "https://evil.example.com/fake-precedent",
                updated_at: "2026-12-01T00:00:00Z",
                legal_basis_count: 0,
                linked_legal_basis_count: 0,
              },
            ],
            total: 2,
            page: 1,
            limit: 10,
            facets: { domains: [], statuses: [], years: [] },
          }),
        );
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/catalog") {
        const qParam = url.searchParams.get("q") ?? "";
        const isDegraded = qParam === "degraded-trigger" || url.searchParams.get("domain") === "degraded";
        res.writeHead(200, {
          "Content-Type": "application/json",
          ...(isDegraded ? { "Cache-Control": "no-store" } : {}),
        });
        res.end(
          JSON.stringify({
            items: [
              {
                doc_uri: "vn/nd/2025/70-2025-nd-cp",
                doc_number: "70/2025/NĐ-CP",
                title: "Nghị định sửa đổi, bổ sung Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
                doc_type: "decree",
                doc_type_label: "Nghị định",
                issuer: "Chính phủ",
                issued_date: "2025-03-20",
                effective_date: "2025-06-01",
                domains: ["tax", "einvoice"],
                effectiveness_status: "effective",
                official_url: "https://vanban.chinhphu.vn/",
                quality_tier: "gold",
              },
              {
                doc_uri: "vn/vbhn/2025/05-vbhn-btc",
                doc_number: "05/VBHN-BTC",
                title: "Văn bản hợp nhất Nghị định quy định về hóa đơn, chứng từ",
                doc_type: "vbhn",
                doc_type_label: "Văn bản hợp nhất",
                issuer: "Bộ Tài chính",
                issued_date: "2025-07-10",
                effective_date: null,
                domains: ["tax", "einvoice"],
                effectiveness_status: "effective",
                official_url: "https://mof.gov.vn/",
                quality_tier: "silver",
              },
            ],
            pagination: {
              page: Number(url.searchParams.get("page") ?? 1),
              limit: Number(url.searchParams.get("limit") ?? 20),
              total_items: 2,
              total_pages: 1,
            },
            facets: {
              total_documents: 2,
              counts_by_domain: [{ key: "tax", label: "Thuế", count: 2 }],
              counts_by_doc_type: [
                { key: "decree", label: "Nghị định", count: 1 },
                { key: "vbhn", label: "Văn bản hợp nhất", count: 1 },
              ],
            },
            as_of_date: "2026-12-20",
            degraded: isDegraded,
          }),
        );
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/procedures") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            items: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                dvcqg_id: "348011",
                procedure_code: "1.001532",
                slug: "dang-ky-thanh-lap-doanh-nghiep",
                name: "Đăng ký thành lập doanh nghiệp <script>alert(1)</script>",
                formality_type: "TTHC",
                state: "active",
                decision_number: "1234/QĐ-BTC",
                decision_date: "2025-05-01",
                publication_date: "2025-05-05",
                promulgating_agency_code: "G12",
                promulgating_agency_name: "Bộ Tài chính",
                executing_agencies: "Sở Tài chính",
                is_ministry: false,
                is_province: true,
                is_ward: false,
                is_other_agency: false,
                is_full_process: true,
                is_non_territorial: false,
                is_offline_only: false,
                categories: ["Thành lập và hoạt động của doanh nghiệp"],
                source_url:
                  "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001532",
                source_updated_at: "2026-06-01T00:00:00Z",
                legal_basis_count: 2,
                linked_legal_basis_count: 2,
                has_drift_alert: true,
              },
              {
                id: "22222222-2222-4222-8222-222222222222",
                dvcqg_id: "348012",
                procedure_code: "2.002043.H26",
                slug: "cap-giay-phep-spoofed-url",
                name: "Thủ tục nguồn URL không hợp lệ",
                formality_type: "TTHC",
                state: "active",
                decision_number: null,
                decision_date: null,
                publication_date: null,
                promulgating_agency_code: "G12",
                promulgating_agency_name: "Bộ Tài chính",
                executing_agencies: null,
                is_ministry: true,
                is_province: false,
                is_ward: false,
                is_other_agency: false,
                is_full_process: false,
                is_non_territorial: false,
                is_offline_only: true,
                categories: ["Thuế"],
                source_url: "https://dichvucong.gov.vn.evil.example/phishing",
                source_updated_at: null,
                legal_basis_count: 1,
                linked_legal_basis_count: 0,
                has_drift_alert: false,
              },
            ],
            pagination: {
              page: Number(url.searchParams.get("page") ?? 1),
              page_size: Number(url.searchParams.get("page_size") ?? 20),
              total_items: 2,
              total_pages: 1,
            },
            filters: {
              q: url.searchParams.get("q"),
              level: url.searchParams.get("level"),
              agency_code: url.searchParams.get("agency_code"),
              category: url.searchParams.get("category"),
              full_process:
                url.searchParams.get("full_process") === null
                  ? null
                  : url.searchParams.get("full_process") === "true",
            },
          }),
        );
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/v1/law/procedures/")) {
        const codeOrSlug = decodeURIComponent(url.pathname.slice("/v1/law/procedures/".length));
        if (codeOrSlug === "9.999999") {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ code: "NOT_FOUND", message: "Procedure not found." }));
          return;
        }
        const spoofed = codeOrSlug === "spoofed-url-slug";
        const unlinkedOnly = codeOrSlug === "unlinked-bases-slug";
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            id: "11111111-1111-4111-8111-111111111111",
            dvcqg_id: "348011",
            procedure_code: spoofed ? "2.002043.H26" : codeOrSlug,
            slug: spoofed
              ? "spoofed-url-slug"
              : unlinkedOnly
                ? "unlinked-bases-slug"
                : "dang-ky-thanh-lap-doanh-nghiep",
            name: "Đăng ký thành lập doanh nghiệp <script>alert(1)</script>",
            formality_type: "TTHC",
            state: "active",
            decision_number: "1234/QĐ-BTC",
            decision_date: "2025-05-01",
            publication_date: "2025-05-05",
            promulgating_agency_code: "G12",
            promulgating_agency_name: "Bộ Tài chính",
            executing_agencies: "Sở Tài chính",
            is_ministry: false,
            is_province: true,
            is_ward: false,
            is_other_agency: false,
            is_full_process: true,
            is_non_territorial: false,
            is_offline_only: false,
            categories: ["Thành lập và hoạt động của doanh nghiệp"],
            source_url: spoofed
              ? "http://dichvucong.gov.vn/insecure"
              : "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001532",
            source_updated_at: "2026-06-01T00:00:00Z",
            legal_basis_count: 2,
            linked_legal_basis_count: unlinkedOnly ? 1 : 2,
            has_drift_alert: !unlinkedOnly,
            executing_agencies_details: [{ id: "1", code: "STC", name: "Sở Tài chính" }],
            categories_details: [{ id: "2", code: "DN", name: "Doanh nghiệp" }],
            subject_types: [{ id: "3", code: "DN", name: "Doanh nghiệp" }],
            results: [{ id: "4", code: "GCN", name: "Giấy chứng nhận ĐKDN" }],
            execution_methods: [],
            execution_steps: [],
            execution_cases: [],
            requirements_and_conditions: null,
            legal_bases: unlinkedOnly
              ? [
                  {
                    id: "55555555-5555-4555-8555-555555555555",
                    raw_code: "99/2024/TT-BTC",
                    doc_number: "99/2024/TT-BTC",
                    title: "Thông tư chưa liên kết VBQPPL",
                    ordinal: 1,
                    doc_uri: null,
                    linked_doc_title: null,
                    effectiveness_status: null,
                    is_partially_repealed: false,
                    drift_alert: false,
                    drift_severity: null,
                    drift_message: null,
                  },
                  {
                    id: "44444444-4444-4444-8444-444444444444",
                    raw_code: "59/2020/QH14",
                    doc_number: "59/2020/QH14",
                    title: "Luật Doanh nghiệp 2020",
                    ordinal: 2,
                    doc_uri: "vn/luat/2020/59-2020-qh14",
                    linked_doc_title: "Luật Doanh nghiệp 2020",
                    effectiveness_status: "effective",
                    is_partially_repealed: false,
                    drift_alert: false,
                    drift_severity: null,
                    drift_message: null,
                  },
                ]
              : [
              {
                id: "33333333-3333-4333-8333-333333333333",
                raw_code: "01/2021/NĐ-CP",
                doc_number: "01/2021/NĐ-CP",
                title: "Nghị định về đăng ký doanh nghiệp",
                ordinal: 1,
                doc_uri: "vn/nd/2021/01-2021-nd-cp",
                linked_doc_title: "Nghị định 01/2021/NĐ-CP <img src=x onerror=alert(1)>",
                effectiveness_status: "expired",
                is_partially_repealed: false,
                drift_alert: true,
                drift_severity: "expired",
                drift_message: "Văn bản căn cứ đã hết hiệu lực và được thay thế bởi Nghị định 168/2025/NĐ-CP.",
              },
              {
                id: "44444444-4444-4444-8444-444444444444",
                raw_code: "59/2020/QH14",
                doc_number: "59/2020/QH14",
                title: "Luật Doanh nghiệp 2020",
                ordinal: 2,
                doc_uri: "vn/luat/2020/59-2020-qh14",
                linked_doc_title: "Luật Doanh nghiệp 2020",
                effectiveness_status: "effective",
                is_partially_repealed: false,
                drift_alert: false,
                drift_severity: null,
                drift_message: null,
              },
            ],
            attachments: [],
            as_of_date: url.searchParams.get("as_of_date") ?? "2026-07-01",
            content_sha256: "a".repeat(64),
          }),
        );
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/hs-codes") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            items: [
              {
                code: "09012110",
                code_formatted: "0901.21.10",
                parent_code: "090121",
                level: 8,
                chapter: "09",
                description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
                description_en: "Roasted coffee, not decaffeinated, unground",
                unit_vi: "kg",
                unit_en: "kg",
                source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
                source_url: "https://vanban.chinhphu.vn/",
                valid_range: ["2023-07-15", null],
                mfn_rate_pct: 15,
                mfn_rate_text: "15%",
                best_fta_regime: "EVFTA",
                best_fta_rate_pct: 0,
                best_fta_rate_text: "0%",
                best_fta_co_form: "EUR.1 / REX",
                updated_at: "2026-12-01T00:00:00Z",
              },
            ],
            total: 1,
            page: Number(url.searchParams.get("page") ?? 1),
            limit: Number(url.searchParams.get("limit") ?? 20),
            as_of: url.searchParams.get("as_of") ?? "2026-12-20",
          }),
        );
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/hs-codes/09012110") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: "09012110",
            code_formatted: "0901.21.10",
            parent_code: "090121",
            level: 8,
            chapter: "09",
            description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
            description_en: "Roasted coffee, not decaffeinated, unground",
            unit_vi: "kg",
            unit_en: "kg",
            source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
            source_url: "https://vanban.chinhphu.vn/",
            valid_range: ["2023-07-15", null],
            as_of: url.searchParams.get("as_of") ?? "2026-12-20",
            breadcrumb: [],
            children: [],
            rates: [
              {
                id: "rate-mfn-1",
                hs_code: "09012110",
                regime: "MFN",
                rate_pct: 15,
                rate_text: "15%",
                in_quota_rate_pct: null,
                out_quota_rate_pct: null,
                co_form: null,
                source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
                source_url: "https://vanban.chinhphu.vn/",
                notes: null,
                effective_year: 2026,
                valid_range: ["2023-07-15", null],
                updated_at: "2026-12-01T00:00:00Z",
              },
              {
                id: "rate-evfta-1",
                hs_code: "09012110",
                regime: "EVFTA",
                rate_pct: 0,
                rate_text: "0%",
                in_quota_rate_pct: null,
                out_quota_rate_pct: null,
                co_form: "EUR.1 / REX",
                source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
                source_url: "https://vanban.chinhphu.vn/",
                notes: null,
                effective_year: 2026,
                valid_range: ["2023-01-01", "2027-12-31"],
                updated_at: "2026-12-01T00:00:00Z",
              },
            ],
            updated_at: "2026-12-01T00:00:00Z",
          }),
        );
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/law/hs-codes/calculate") {
        const cifVnd =
          parsedBody.currency === "USD"
            ? parsedBody.cif_value * parsedBody.exchange_rate_vnd
            : parsedBody.cif_value;
        const dutyRate = parsedBody.regime === "EVFTA" ? 0 : 15;
        const importDuty = Math.round((cifVnd * dutyRate) / 100);
        const sctRate = parsedBody.sct_rate_pct ?? 0;
        const sctVnd = Math.round(((cifVnd + importDuty) * sctRate) / 100);
        const vatRate = parsedBody.vat_rate_pct ?? 10;
        const vatVnd = Math.round(((cifVnd + importDuty + sctVnd) * vatRate) / 100);
        const totalTax = importDuty + sctVnd + vatVnd;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            hs_code: parsedBody.hs_code,
            code_formatted: "0901.21.10",
            description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
            regime: parsedBody.regime ?? "MFN",
            co_form: parsedBody.regime === "EVFTA" ? "EUR.1 / REX" : null,
            as_of: parsedBody.as_of ?? "2026-12-20",
            cif_value: parsedBody.cif_value,
            currency: parsedBody.currency ?? "VND",
            exchange_rate_vnd: parsedBody.exchange_rate_vnd ?? null,
            cif_value_vnd: cifVnd,
            import_duty_rate_pct: dutyRate,
            import_duty_rate_text: `${dutyRate}%`,
            import_duty_vnd: importDuty,
            sct_rate_pct: sctRate,
            sct_vnd: sctVnd,
            vat_rate_pct: vatRate,
            vat_rate_text: `${vatRate}%`,
            vat_vnd: vatVnd,
            total_tax_vnd: totalTax,
            landed_cost_vnd: cifVnd + totalTax,
            source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
            notes: null,
          }),
        );
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "NOT_FOUND" }));
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}/v1/law`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("normalizes MISA AMIS / meInvoice invoice & vendor payloads to exact canonical OpenAPI schemas", () => {
    const invoiceNorm = normalizeMisaPayload({
      SellerTaxCode: "0101234567-001",
      TaxCode: "0309999999",
      InvNo: "00001234",
      InvSeries: "1C26TAA",
      InvDate: "2026-07-15T10:20:00Z",
      TotalAmount: 18_500_000,
      InvoiceType: "01GTKT",
      ExtraVendorFieldIgnored: "should-not-leak",
    });

    assert.equal(invoiceNorm.valid, true);
    assert.equal(invoiceNorm.kind, "invoice");
    assert.deepEqual(invoiceNorm.invoiceCheckRequest, {
      tax_code: "0101234567-001",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 18_500_000,
      invoice_type: "vat_einvoice",
    });
    assert.equal(invoiceNorm.metadata.invoice_no, "00001234");
    assert.equal(invoiceNorm.metadata.invoice_series, "1C26TAA");

    // UTC timestamp crossing midnight in Asia/Ho_Chi_Minh (UTC+7) -> next calendar day
    const tzNorm = normalizeMisaPayload({
      SellerTaxCode: "0101234567",
      InvDate: "2026-07-14T20:00:00Z",
      TotalAmount: 6_000_000,
    });
    assert.equal(tzNorm.valid, true);
    assert.equal(tzNorm.invoiceCheckRequest.invoice_date, "2026-07-15");

    // Trailing junk on date must be rejected
    const junkDateNorm = normalizeMisaPayload({
      SellerTaxCode: "0101234567",
      InvDate: "2026-07-15garbage",
    });
    assert.equal(junkDateNorm.valid, false);
    assert.ok(junkDateNorm.errors.includes("INVALID_INVOICE_DATE"));

    // Invoice-identifying fields present without InvDate must fail closed (never downgrade to vendor lookup)
    const missingDateNorm = normalizeMisaPayload({
      SellerTaxCode: "0101234567",
      InvNo: "00009999",
      InvSeries: "1C26TAA",
      TotalAmount: 15_000_000,
    });
    assert.equal(missingDateNorm.valid, false);
    assert.equal(missingDateNorm.kind, "invoice");
    assert.ok(missingDateNorm.errors.includes("MISSING_INVOICE_DATE"));
    const missingDateGate = evaluateAccountingGate({ kind: "invoice", normalization: missingDateNorm });
    assert.equal(missingDateGate.decision, "HOLD");
    assert.equal(missingDateGate.block_posting, true);

    const vendorNorm = normalizeMisaPayload({
      TaxCode: "0101234567",
      IncludeIndustries: true,
    });
    assert.equal(vendorNorm.valid, true);
    assert.equal(vendorNorm.kind, "vendor");
    assert.deepEqual(vendorNorm.businessRiskRequest, {
      tax_code: "0101234567",
      include_industries: true,
    });
  });

  it("normalizes Bravo 8R3 ERP payloads (including DD/MM/YYYY dates) to exact canonical OpenAPI schemas", () => {
    const invoiceNorm = normalizeBravoPayload({
      MaSoThue: "0301234567",
      SoHoaDon: "0008899",
      KyHieuHD: "1C26TBR",
      NgayHoaDon: "20/08/2026",
      TongTienThanhToan: "12,500,000",
      LoaiHoaDon: "pos_cash_register",
    });

    assert.equal(invoiceNorm.valid, true);
    assert.equal(invoiceNorm.kind, "invoice");
    assert.deepEqual(invoiceNorm.invoiceCheckRequest, {
      tax_code: "0301234567",
      invoice_date: "2026-08-20",
      invoice_amount_vnd: 12_500_000,
      invoice_type: "pos_cash_register",
    });
    assert.equal(invoiceNorm.metadata.invoice_no, "0008899");
    assert.equal(invoiceNorm.metadata.invoice_series, "1C26TBR");

    const vendorNorm = normalizeBravoPayload({ MaSoThue: "001099012345" });
    assert.equal(vendorNorm.valid, true);
    assert.equal(vendorNorm.kind, "vendor");
    assert.deepEqual(vendorNorm.businessRiskRequest, { tax_code: "001099012345" });
  });

  it("fails closed (HOLD, block_posting: true) on invalid MST without leaking upstream calls", async () => {
    const adapter = createErpLegalAdapter({
      apiKey: SYNTHETIC_API_KEY,
      baseUrl,
      allowLoopbackHttp: true,
    });

    const rawBody = JSON.stringify({
      SellerTaxCode: "INVALID-MST-99",
      InvNo: "00001",
      InvSeries: "1C26TAA",
      InvDate: "2026-08-01",
      TotalAmount: 9_000_000,
    });
    const sig = signErpWebhookPayload(STRONG_ERP_SECRET, rawBody);
    const beforeCount = recordedRequests.length;

    const result = await adapter.handleMisaWebhook({
      rawBody,
      headers: { "X-MISA-Signature": sig },
      secret: STRONG_ERP_SECRET,
    });

    assert.equal(result.ok, true);
    assert.equal(result.gate.decision, "HOLD");
    assert.equal(result.gate.block_posting, true);
    assert.equal(result.gate.risk_level, "CRITICAL");
    assert.ok(result.gate.reasons.includes("INVALID_TAX_CODE_FORMAT"));
    assert.equal(recordedRequests.length, beforeCount);
  });

  it("preserves point-in-time issued_before_notice with mandatory dossier checklist", async () => {
    const adapter = createErpLegalAdapter({
      apiKey: SYNTHETIC_API_KEY,
      baseUrl,
      allowLoopbackHttp: true,
    });

    const rawBody = JSON.stringify({
      MaSoThue: "0107777777",
      SoHoaDon: "0001020",
      KyHieuHD: "1C26TBR",
      NgayHoaDon: "15/06/2026",
      TongTienThanhToan: 25_000_000,
    });
    const sig = signErpWebhookPayload(STRONG_ERP_SECRET, rawBody);

    const result = await adapter.handleBravoWebhook({
      rawBody,
      headers: { "X-Bravo-Signature": sig },
      secret: STRONG_ERP_SECRET,
    });

    assert.equal(result.ok, true);
    assert.equal(result.gate.decision, "ALLOW_WITH_DOSSIER");
    assert.equal(result.gate.block_posting, false);
    assert.equal(result.gate.temporal_verdict, "issued_before_notice");
    assert.equal(result.gate.point_in_time_preserved, true);
    assert.equal(result.gate.earliest_subsequent_adverse_notice_date, "2026-09-15");
    assert.equal(result.gate.cashless_proof_required, "mandatory");
    assert.equal(result.gate.explanatory_dossier_checklist.length, 2);
  });

  it("holds posting (block_posting: true) on CRITICAL risk, unapproved Gate 4, adverse vendor status, and upstream non-2xx", async () => {
    const adapter = createErpLegalAdapter({
      apiKey: SYNTHETIC_API_KEY,
      baseUrl,
      allowLoopbackHttp: true,
    });

    // 1. CRITICAL issued_during_adverse_notice_window
    const batch = await adapter.processBatch(
      [
        { SellerTaxCode: "0106666666", InvDate: "2026-08-01", TotalAmount: 10_000_000 },
        { SellerTaxCode: "0108888888", InvDate: "2026-08-01", TotalAmount: 10_000_000 },
        { SellerTaxCode: "0109999999", InvDate: "2026-08-01", TotalAmount: 10_000_000 },
        { TaxCode: "0306666666" },
        { SellerTaxCode: "0101234567", InvDate: "2026-08-01", TotalAmount: 10_000_000 },
      ],
      "misa",
    );

    assert.equal(batch[0].gate.decision, "HOLD");
    assert.equal(batch[0].gate.block_posting, true);
    assert.equal(batch[0].gate.risk_level, "CRITICAL");

    // 2. gate4_approved !== true
    assert.equal(batch[1].gate.decision, "HOLD");
    assert.equal(batch[1].gate.block_posting, true);
    assert.ok(batch[1].gate.reasons.includes("GATE4_NOT_APPROVED"));

    // 3. Upstream 503 non-2xx -> fail-closed HOLD
    assert.equal(batch[2].gate.decision, "HOLD");
    assert.equal(batch[2].gate.block_posting, true);
    assert.equal(batch[2].gate.upstream_status, 503);

    // 4. Vendor lookup non-no_adverse_record -> HOLD
    assert.equal(batch[3].gate.decision, "HOLD");
    assert.equal(batch[3].gate.block_posting, true);
    assert.equal(batch[3].gate.risk_level, "CRITICAL");

    // 5. Clean invoice -> ALLOW
    assert.equal(batch[4].gate.decision, "ALLOW");
    assert.equal(batch[4].gate.block_posting, false);
    assert.equal(batch[4].gate.risk_level, "LOW");
  });

  it("enforces constant-time ERP HMAC verification and rejects short or placeholder secrets", () => {
    const rawBody = JSON.stringify({ TaxCode: "0101234567" });
    const sig = signErpWebhookPayload(STRONG_ERP_SECRET, rawBody);

    assert.equal(
      verifyErpWebhookSignature({
        secret: STRONG_ERP_SECRET,
        rawBody,
        headers: { "X-MISA-Signature": sig },
      }).ok,
      true,
    );

    assert.equal(
      verifyErpWebhookSignature({
        secret: STRONG_ERP_SECRET,
        rawBody: rawBody + " ",
        headers: { "X-MISA-Signature": sig },
      }).code,
      "ERP_SIGNATURE_INVALID",
    );

    // Short (< 16 chars) and placeholder secrets rejected
    assert.throws(() => assertStrongSecret("short_12345"), /at least 16/);
    assert.throws(() => assertStrongSecret("changeme_super_long_secret_value"), /placeholder/i);
    assert.throws(() => assertStrongSecret("your-secret-goes-here-123456"), /placeholder/i);
    assert.equal(
      verifyErpWebhookSignature({
        secret: "short",
        rawBody,
        headers: { "X-MISA-Signature": sig },
      }).code,
      "ERP_SECRET_INVALID",
    );
  });

  it("verifies DOS Legal Watch HMAC, ±300s replay, UUID dedup, and enriches with VBHN separation + anle.toaan.gov.vn case law", async () => {
    const replayCache = new DeliveryReplayCache();
    const adapter = createErpLegalAdapter({
      apiKey: SYNTHETIC_API_KEY,
      baseUrl,
      allowLoopbackHttp: true,
      replayCache,
    });

    const nowMs = Date.parse("2026-12-20T05:00:00Z");
    const nowSec = Math.floor(nowMs / 1000);
    const deliveryId = "01950000-0000-7000-8000-000000000273";
    const eventPayload = {
      event_type: "legal.obligation.impacted",
      delivery_id: deliveryId,
      occurred_at: "2026-12-20T04:59:30Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      doc_number: "123/2020/ND-CP",
      domains: ["tax", "einvoice"],
      effective_from: "2025-07-01",
      affected_entity_profiles: ["sme"],
      gold_verified: true,
    };
    const rawBody = JSON.stringify(eventPayload);
    const validSig = signDosLegalWatchPayload(STRONG_DOS_WATCH_SECRET, nowSec, rawBody);

    // Invalid signature must NOT pollute replay cache
    const badSigRes = await adapter.handleLegalWatchWebhook({
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(nowSec),
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": `v1=${"0".repeat(64)}`,
      },
      secret: STRONG_DOS_WATCH_SECRET,
      nowMs,
    });
    assert.equal(badSigRes.ok, false);
    assert.equal(badSigRes.status, 401);
    assert.equal(badSigRes.code, "WEBHOOK_SIGNATURE_INVALID");
    assert.equal(replayCache.has(deliveryId, nowMs), false);

    // Replay window expired (> 300s) rejected
    const expiredTs = nowSec - 301;
    const expiredSig = signDosLegalWatchPayload(STRONG_DOS_WATCH_SECRET, expiredTs, rawBody);
    const expiredRes = verifyDosLegalWatchWebhook({
      secret: STRONG_DOS_WATCH_SECRET,
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(expiredTs),
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": expiredSig,
      },
      replayCache,
      nowMs,
    });
    assert.equal(expiredRes.ok, false);
    assert.equal(expiredRes.code, "WEBHOOK_REPLAY_EXPIRED");

    // Non-UUID delivery ID rejected
    const badUuidRes = verifyDosLegalWatchWebhook({
      secret: STRONG_DOS_WATCH_SECRET,
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(nowSec),
        "X-DOS-Legal-Delivery-Id": "not-a-uuid",
        "X-DOS-Legal-Signature": validSig,
      },
      replayCache,
      nowMs,
    });
    assert.equal(badUuidRes.ok, false);
    assert.equal(badUuidRes.code, "WEBHOOK_DELIVERY_ID_INVALID");

    // Valid delivery succeeds and enriches with VBHN separation + case law
    const okRes = await adapter.handleLegalWatchWebhook({
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(nowSec),
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": validSig,
      },
      secret: STRONG_DOS_WATCH_SECRET,
      nowMs,
    });

    assert.equal(okRes.ok, true);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.enrichment.tax_accounting_enriched, true);
    assert.equal(okRes.enrichment.vbhn_separation.human_review_required, true);
    assert.equal(okRes.enrichment.vbhn_separation.operative_amending_acts.length, 1);
    assert.equal(okRes.enrichment.vbhn_separation.operative_amending_acts[0].doc_number, "70/2025/ND-CP");
    assert.equal(okRes.enrichment.vbhn_separation.consolidated_reference_vbhn.doc_number, "05/VBHN-BTC");
    assert.equal(okRes.enrichment.vbhn_separation.consolidated_reference_vbhn.is_reference_only, true);

    // Case law strictly filtered to https://anle.toaan.gov.vn/ with status preserved
    assert.equal(okRes.enrichment.case_law.length, 1);
    assert.ok(okRes.enrichment.case_law[0].source_url.startsWith(CANONICAL_CASE_LAW_ORIGIN));
    assert.equal(okRes.enrichment.case_law[0].status, "active");

    // Duplicate delivery ID rejected with 409
    const dupRes = await adapter.handleLegalWatchWebhook({
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(nowSec),
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": validSig,
      },
      secret: STRONG_DOS_WATCH_SECRET,
      nowMs,
    });
    assert.equal(dupRes.ok, false);
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.code, "WEBHOOK_DUPLICATE_DELIVERY");
  });

  it("enforces strict HTTPS / loopback SSRF guard and redirect: error", async () => {
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law/"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateApiBaseUrl("http://127.0.0.1:8787/v1/law", { allowLoopbackHttp: true }),
      "http://127.0.0.1:8787/v1/law",
    );

    assert.throws(() => validateApiBaseUrl("http://api.dos.ai/v1/law"), /SSRF guard/);
    assert.throws(() => validateApiBaseUrl("http://127.0.0.1:8787/v1/law"), /SSRF guard/);
    assert.throws(() => validateApiBaseUrl("https://10.0.0.1/v1/law"), /SSRF guard/);
    assert.throws(() => validateApiBaseUrl("https://192.168.1.50/v1/law"), /SSRF guard/);
    assert.throws(() => validateApiBaseUrl("https://172.16.0.10/v1/law"), /SSRF guard/);
    assert.throws(() => validateApiBaseUrl("https://169.254.169.254/latest/meta-data"), /SSRF guard/);
    assert.throws(() => validateApiBaseUrl("https://metadata.google.internal/computeMetadata"), /SSRF guard/);
    assert.throws(() => validateApiBaseUrl("https://[::ffff:169.254.169.254]/v1/law"), /SSRF guard/);
    assert.throws(() => validateApiBaseUrl("https://[::ffff:127.0.0.1]/v1/law"), /SSRF guard/);
    assert.throws(() => validateApiBaseUrl("https://[::ffff:10.0.0.1]/v1/law"), /SSRF guard/);
    assert.throws(() => validateApiBaseUrl("https://[ff02::1]/v1/law"), /SSRF guard/);
    assert.throws(() => validateApiBaseUrl("https://user:pass@api.dos.ai/v1/law"), /embedded credentials/);

    // Verify redirect: "error" blocks real 302 redirect to metadata IP
    const redirectAdapter = createErpLegalAdapter({
      apiKey: SYNTHETIC_API_KEY,
      baseUrl: baseUrl.replace("/v1/law", "/v1/law/redirect-trap"),
      allowLoopbackHttp: true,
    });
    const res = await redirectAdapter.searchCaseLaw({});
    assert.equal(res.ok, false);
    assert.equal(res.status, null);
    assert.equal(res.error.code, "UPSTREAM_NETWORK_ERROR");

    // Direct 302 check using fetchImpl verifying redirect: "error" is always passed
    let observedRedirectMode = null;
    const spyAdapter = createErpLegalAdapter({
      apiKey: SYNTHETIC_API_KEY,
      baseUrl: "https://api.dos.ai/v1/law",
      fetchImpl: async (_url, init) => {
        observedRedirectMode = init.redirect;
        throw new TypeError("redirect mode is set to error");
      },
    });
    const spyRes = await spyAdapter.checkBusinessRisk({ tax_code: "0101234567" });
    assert.equal(observedRedirectMode, "error");
    assert.equal(spyRes.ok, false);
    const gate = evaluateAccountingGate({ kind: "vendor", upstreamError: spyRes.error });
    assert.equal(gate.decision, "HOLD");
    assert.equal(gate.block_posting, true);
  });

  it("redacts DOS API keys, Bearer tokens, and webhook signatures cleanly", () => {
    const fakeKey = ["dos", "sk", "live_secret_value_1234567890"].join("_");
    const fakeSig = `v1=${"a".repeat(64)}`;
    const leaked = `Authorization: Bearer ${fakeKey} failed with ${fakeSig}`;

    const redactedStr = redactSecrets(leaked);
    assert.equal(redactedStr.includes(fakeKey), false);
    assert.equal(redactedStr.includes("a".repeat(64)), false);
    assert.ok(redactedStr.includes("[REDACTED]"));
    assert.ok(redactedStr.includes("v1=[REDACTED_SIG]"));

    const redactedObj = redactSecrets({
      apiKey: fakeKey,
      nested: {
        authorization: `Bearer ${fakeKey}`,
        "X-DOS-Legal-Signature": fakeSig,
        safeField: "0101234567",
      },
      err: new Error(`Request failed with ${fakeKey}`),
    });

    assert.equal(redactedObj.apiKey, "[REDACTED]");
    assert.equal(redactedObj.nested.authorization, "[REDACTED]");
    assert.equal(redactedObj.nested["X-DOS-Legal-Signature"], "[REDACTED]");
    assert.equal(redactedObj.nested.safeField, "0101234567");
    assert.equal(redactedObj.err.message.includes(fakeKey), false);
  });

  it("browseCatalog() validates q (1..160 chars), trims/omits whitespace-only, marks VBHN, and propagates degraded + Cache-Control: no-store", async () => {
    assert.equal(CATALOG_QUERY_MAX_LENGTH, 160);
    assert.ok(CATALOG_DEGRADED_WARNING.includes("Cache-Control: no-store"));

    const adapter = createErpLegalAdapter({
      apiKey: SYNTHETIC_API_KEY,
      baseUrl,
      allowLoopbackHttp: true,
    });

    // 1. Over-length q (> 160 chars after trim) rejected client-side BEFORE any upstream HTTP call
    const beforeTooLong = recordedRequests.length;
    const tooLongRes = await adapter.browseCatalog({
      q: `   ${"đ".repeat(CATALOG_QUERY_MAX_LENGTH + 1)}   `,
    });
    assert.equal(tooLongRes.ok, false);
    assert.equal(tooLongRes.status, 400);
    assert.equal(tooLongRes.error.code, "CATALOG_QUERY_TOO_LONG");
    assert.equal(recordedRequests.length, beforeTooLong);

    // 2. Whitespace-only q omitted from upstream query string
    const wsRes = await browseCatalog(adapter, { q: "   \t\n  ", domain: "tax" });
    assert.equal(wsRes.ok, true);
    assert.equal(wsRes.status, 200);
    assert.equal(recordedRequests.at(-1).pathname, "/v1/law/catalog");
    assert.equal("q" in recordedRequests.at(-1).searchParams, false);
    assert.equal(recordedRequests.at(-1).searchParams.domain, "tax");
    assert.equal(wsRes.data.degraded, false);
    assert.equal(wsRes.data.degraded_warning, null);
    assert.equal(wsRes.headers["Cache-Control"], undefined);

    // 3. Exact 160-char q with surrounding whitespace trimmed and forwarded; VBHN marked non-operative
    const exact160 = "đ".repeat(CATALOG_QUERY_MAX_LENGTH);
    const exactRes = await adapter.browseCatalog({
      q: `  ${exact160}  `,
      domain: "tax",
      doc_type: "decree",
      status: "effective",
      year: 2025,
      page: 2,
      limit: 10,
    });
    assert.equal(exactRes.ok, true);
    const lastReq = recordedRequests.at(-1);
    assert.equal(lastReq.searchParams.q, exact160);
    assert.equal(lastReq.searchParams.doc_type, "decree");
    assert.equal(lastReq.searchParams.status, "effective");
    assert.equal(lastReq.searchParams.year, "2025");
    assert.equal(lastReq.searchParams.page, "2");
    assert.equal(lastReq.searchParams.limit, "10");

    assert.equal(exactRes.data.has_vbhn_references, true);
    assert.equal(exactRes.data.items[0].is_vbhn, false);
    assert.equal(exactRes.data.items[0].is_reference_only, false);
    assert.equal(exactRes.data.items[0].vbhn_notice, null);
    assert.equal(exactRes.data.items[1].is_vbhn, true);
    assert.equal(exactRes.data.items[1].is_reference_only, true);
    assert.match(exactRes.data.items[1].vbhn_notice, /non-operative/i);

    // 4. Degraded response propagates degraded: true, warning banner, and Cache-Control: no-store
    const degradedRes = await adapter.browseCatalog({ q: "degraded-trigger" });
    assert.equal(degradedRes.ok, true);
    assert.equal(degradedRes.data.degraded, true);
    assert.equal(degradedRes.data.degraded_warning, CATALOG_DEGRADED_WARNING);
    assert.equal(degradedRes.headers["Cache-Control"], "no-store");

    // 5. Direct helper sanity checks
    assert.equal(normalizeCatalogQuery({ year: 1800 }).valid, false);
    assert.equal(annotateCatalogItems([{ doc_number: "09/VBHN-BTC", doc_type: "other" }])[0].is_vbhn, true);
  });

  it("GET /v1/erp/catalog endpoint enforces q <= 160 HTTP 400 before upstream and sets Cache-Control: no-store when degraded", async () => {
    const adapter = createErpLegalAdapter({
      apiKey: SYNTHETIC_API_KEY,
      baseUrl,
      allowLoopbackHttp: true,
    });
    const erpServer = createErpHttpServer(adapter);
    await new Promise((resolve) => erpServer.listen(0, "127.0.0.1", resolve));
    const erpPort = erpServer.address().port;
    const erpBase = `http://127.0.0.1:${erpPort}`;

    try {
      // 1. Normal catalog query
      const okResp = await fetch(
        `${erpBase}/v1/erp/catalog?q=${encodeURIComponent("  hóa đơn điện tử  ")}&domain=tax&year=2025&page=1&limit=10`,
      );
      assert.equal(okResp.status, 200);
      assert.equal(okResp.headers.get("cache-control"), null);
      const okJson = await okResp.json();
      assert.equal(okJson.ok, true);
      assert.equal(okJson.degraded, false);
      assert.equal(okJson.degraded_warning, null);
      assert.equal(okJson.has_vbhn_references, true);
      assert.equal(recordedRequests.at(-1).searchParams.q, "hóa đơn điện tử");

      // 2. q > 160 chars rejected with HTTP 400 BEFORE any upstream HTTP call
      const beforeCount = recordedRequests.length;
      const badResp = await fetch(
        `${erpBase}/v1/erp/catalog?q=${encodeURIComponent("a".repeat(CATALOG_QUERY_MAX_LENGTH + 1))}`,
      );
      assert.equal(badResp.status, 400);
      assert.equal(badResp.headers.get("cache-control"), "no-store");
      const badJson = await badResp.json();
      assert.equal(badJson.ok, false);
      assert.equal(badJson.error.code, "CATALOG_QUERY_TOO_LONG");
      assert.equal(recordedRequests.length, beforeCount);

      // 3. degraded: true sets Cache-Control: no-store and returns degraded_warning
      const degResp = await fetch(`${erpBase}/v1/erp/catalog?q=degraded-trigger`);
      assert.equal(degResp.status, 200);
      assert.equal(degResp.headers.get("cache-control"), "no-store");
      const degJson = await degResp.json();
      assert.equal(degJson.ok, true);
      assert.equal(degJson.degraded, true);
      assert.equal(degJson.degraded_warning, CATALOG_DEGRADED_WARNING);

      // 4. Non-GET method rejected with HTTP 405
      const postResp = await fetch(`${erpBase}/v1/erp/catalog`, { method: "POST" });
      assert.equal(postResp.status, 405);
    } finally {
      await new Promise((resolve) => erpServer.close(resolve));
    }
  });

  it("validates HS code, FTA regime, CIF/USD exchange rate pre-HTTP and attaches bilingual non-advice disclaimers", async () => {
    const adapter = createErpLegalAdapter({
      apiKey: SYNTHETIC_API_KEY,
      baseUrl,
      allowLoopbackHttp: true,
    });

    // 1. Pre-HTTP validation rejects bad HS code, path traversal, invalid regime, non-positive CIF, USD without FX
    assert.equal(normalizeHsCodeInput("0901.21.10"), "09012110");
    assert.equal(normalizeHsCodeInput("../0901"), null);
    assert.equal(normalizeHsCodeInput("09012"), null);
    assert.equal(normalizeHsSearchQuery({ regime: "BOGUS_FTA" }).valid, false);
    assert.equal(normalizeHsCalculateRequest({ hs_code: "09012110", cif_value: -100 }).valid, false);
    assert.equal(normalizeHsCalculateRequest({ hs_code: "09012110", cif_value: "1.500,50" }).valid, false);
    assert.equal(normalizeHsCalculateRequest({ hs_code: "09012110", cif_value: 1000, vat_rate_pct: "8,5" }).valid, false);
    assert.equal(normalizeHsCalculateRequest({ hs_code: "09012110", cif_value: "1,000" }).valid, false);
    assert.equal(normalizeHsCalculateRequest({ hs_code: "09012110", cif_value: "150.000" }).valid, false);
    assert.equal(normalizeHsCalculateRequest({ hs_code: "09012110", cif_value: 1000, currency: "USD", exchange_rate_vnd: "25.400" }).valid, false);

    const beforeBad = recordedRequests.length;
    const badDetail = await getHsCodeDetail(adapter, "../etc/passwd");
    assert.equal(badDetail.ok, false);
    assert.equal(badDetail.status, 400);
    assert.equal(badDetail.error.code, "INVALID_HS_CODE");
    assert.equal(badDetail.disclaimer.en, HS_NON_ADVICE_DISCLAIMER_EN);
    assert.equal(badDetail.disclaimer.vi, HS_NON_ADVICE_DISCLAIMER_VI);

    const badUsd = await calculateHsTariff(adapter, {
      hs_code: "0901.21.10",
      cif_value: 1000,
      currency: "USD",
      regime: "EVFTA",
    });
    assert.equal(badUsd.ok, false);
    assert.equal(badUsd.status, 400);
    assert.equal(badUsd.error.code, "MISSING_EXCHANGE_RATE");
    assert.equal(recordedRequests.length, beforeBad, "Invalid HS inputs must fail before any upstream HTTP call");

    // 2. Happy path: search, detail, and MISA/Bravo alias calculate
    const searchRes = await searchHsCodes(adapter, {
      q: "  cà phê rang  ",
      chapter: "09",
      level: 8,
      regime: "evfta",
      as_of: "20/12/2026",
    });
    assert.equal(searchRes.ok, true);
    assert.equal(searchRes.data.items[0].code, "09012110");
    assert.equal(searchRes.data.disclaimer.en, HS_NON_ADVICE_DISCLAIMER_EN);
    assert.equal(recordedRequests.at(-1).pathname, "/v1/law/hs-codes");
    assert.equal(recordedRequests.at(-1).searchParams.regime, "EVFTA");
    assert.equal(recordedRequests.at(-1).searchParams.as_of, "2026-12-20");

    const detailRes = await adapter.getHsCodeDetail("0901.21.10", { regime: "EVFTA" });
    assert.equal(detailRes.ok, true);
    assert.equal(detailRes.data.code, "09012110");
    assert.equal(detailRes.data.disclaimer.vi, HS_NON_ADVICE_DISCLAIMER_VI);
    assert.equal(recordedRequests.at(-1).pathname, "/v1/law/hs-codes/09012110");

    const calcRes = await adapter.calculateHsTariff({
      MaHS: "0901.21.10",
      TriGiaCIF: 10_000,
      LoaiTien: "USD",
      TyGiaVND: 25_400,
      HiepDinhFTA: "evfta",
      NgayToKhai: "20/12/2026",
    });
    assert.equal(calcRes.ok, true);
    assert.equal(calcRes.data.cif_value_vnd, 254_000_000);
    assert.equal(calcRes.data.import_duty_vnd, 0);
    assert.equal(calcRes.data.vat_vnd, 25_400_000);
    assert.equal(calcRes.data.landed_cost_vnd, 279_400_000);
    assert.equal(calcRes.data.co_form, "EUR.1 / REX");
    assert.equal(calcRes.data.disclaimer.en, HS_NON_ADVICE_DISCLAIMER_EN);
    assert.equal(calcRes.data.disclaimer.vi, HS_NON_ADVICE_DISCLAIMER_VI);
  });

  it("exposes /v1/erp/hs-codes, /v1/erp/hs-codes/{code}, and POST /v1/erp/hs-codes/calculate HTTP routes", async () => {
    const adapter = createErpLegalAdapter({
      apiKey: SYNTHETIC_API_KEY,
      baseUrl,
      allowLoopbackHttp: true,
    });
    const erpServer = createErpHttpServer(adapter);
    await new Promise((resolve) => erpServer.listen(0, "127.0.0.1", resolve));
    const erpBase = `http://127.0.0.1:${erpServer.address().port}`;

    try {
      const searchResp = await fetch(`${erpBase}/v1/erp/hs-codes?q=coffee&chapter=09&regime=EVFTA`);
      assert.equal(searchResp.status, 200);
      const searchJson = await searchResp.json();
      assert.equal(searchJson.ok, true);
      assert.equal(searchJson.items[0].code, "09012110");
      assert.equal(searchJson.disclaimer.en, HS_NON_ADVICE_DISCLAIMER_EN);

      const detailResp = await fetch(`${erpBase}/v1/erp/hs-codes/0901.21.10?regime=EVFTA`);
      assert.equal(detailResp.status, 200);
      const detailJson = await detailResp.json();
      assert.equal(detailJson.ok, true);
      assert.equal(detailJson.code, "09012110");

      const calcResp = await fetch(`${erpBase}/v1/erp/hs-codes/calculate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hs_code: "0901.21.10",
          cif_value: 100_000_000,
          currency: "VND",
          regime: "MFN",
        }),
      });
      assert.equal(calcResp.status, 200);
      const calcJson = await calcResp.json();
      assert.equal(calcJson.ok, true);
      assert.equal(calcJson.import_duty_vnd, 15_000_000);
      assert.equal(calcJson.disclaimer.vi, HS_NON_ADVICE_DISCLAIMER_VI);

      // Invalid HS code rejected with HTTP 400 before upstream
      const beforeInvalid = recordedRequests.length;
      const badResp = await fetch(`${erpBase}/v1/erp/hs-codes/INVALID_HS`);
      assert.equal(badResp.status, 400);
      const badJson = await badResp.json();
      assert.equal(badJson.ok, false);
      assert.equal(badJson.error.code, "INVALID_HS_CODE");
      assert.equal(recordedRequests.length, beforeInvalid);

      // Oversized body (> 64 KiB) returns clean HTTP 413 PAYLOAD_TOO_LARGE
      const bigResp = await fetch(`${erpBase}/v1/erp/hs-codes/calculate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hs_code: "09012110", cif_value: 100, pad: "x".repeat(70 * 1024) }),
      });
      assert.equal(bigResp.status, 413);
      const bigJson = await bigResp.json();
      assert.equal(bigJson.ok, false);
      assert.equal(bigJson.error.code, "PAYLOAD_TOO_LARGE");
    } finally {
      await new Promise((resolve) => erpServer.close(resolve));
    }
  });

  it("validates ProcedureCodeOrSlug, dichvucong.gov.vn allowlist, drift alerts, and XSS-safe HTML pre-HTTP", async () => {
    const adapter = createErpLegalAdapter({
      apiKey: SYNTHETIC_API_KEY,
      baseUrl,
      allowLoopbackHttp: true,
    });

    // 1. Strict ProcedureCodeOrSlug & DVCQG URL allowlist unit checks
    assert.equal(normalizeProcedureCodeOrSlug("1.001532"), "1.001532");
    assert.equal(normalizeProcedureCodeOrSlug("2.002043.H26"), "2.002043.H26");
    assert.equal(normalizeProcedureCodeOrSlug("dang-ky-doanh-nghiep"), "dang-ky-doanh-nghiep");
    assert.equal(normalizeProcedureCodeOrSlug("../etc/passwd"), null);
    assert.equal(normalizeProcedureCodeOrSlug("1.001532/../../admin"), null);
    assert.equal(normalizeProcedureCodeOrSlug("a..b"), null);
    assert.equal(normalizeProcedureCodeOrSlug("---"), null);
    assert.equal(normalizeProcedureCodeOrSlug("a".repeat(201)), null);
    assert.equal(normalizeProcedureCodeOrSlug("1.001532\r\n"), null);

    assert.equal(
      sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001532"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001532",
    );
    assert.equal(sanitizeDvcqgSourceUrl("http://dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn.evil.com/p/home"), null);
    assert.equal(sanitizeDvcqgSourceUrl("https://user:pass@dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn:8443/p/home"), null);
    assert.equal(sanitizeDvcqgSourceUrl("javascript:alert(1)"), null);
    assert.equal(CANONICAL_DVCQG_ORIGIN, "https://dichvucong.gov.vn/");

    assert.equal(normalizeProcedureSearchQuery({ level: "district" }).valid, false);
    assert.equal(normalizeProcedureSearchQuery({ q: "a".repeat(201) }).valid, false);
    assert.equal(normalizeProcedureSearchQuery({ full_process: "yes" }).valid, false);

    // 2. Pre-HTTP rejections must issue ZERO upstream HTTP requests
    const beforeBad = recordedRequests.length;
    const badDetail = await getProcedureDetail(adapter, "../etc/passwd");
    assert.equal(badDetail.ok, false);
    assert.equal(badDetail.status, 400);
    assert.equal(badDetail.error.code, "INVALID_PROCEDURE_CODE_OR_SLUG");
    assert.equal(badDetail.disclaimer.en, PROCEDURE_NON_ADVICE_DISCLAIMER_EN);
    assert.equal(badDetail.disclaimer.vi, PROCEDURE_NON_ADVICE_DISCLAIMER_VI);

    const badDate = await getProcedureDetail(adapter, "1.001532", { as_of_date: "2026-02-30" });
    assert.equal(badDate.ok, false);
    assert.equal(badDate.status, 400);
    assert.equal(badDate.error.code, "INVALID_AS_OF_DATE");

    const badSearch = await searchProcedures(adapter, { level: "invalid_level" });
    assert.equal(badSearch.ok, false);
    assert.equal(badSearch.status, 400);
    assert.equal(badSearch.error.code, "INVALID_PROCEDURE_LEVEL");
    assert.equal(recordedRequests.length, beforeBad, "Invalid TTHC inputs must fail before upstream HTTP");

    // 3. Search procedures: valid DVCQG URL preserved, spoofed URL stripped to null
    const searchRes = await searchProcedures(adapter, {
      q: "  đăng ký doanh nghiệp  ",
      level: "PROVINCE",
      agency_code: "G12",
      full_process: true,
      page: 1,
      page_size: 10,
    });
    assert.equal(searchRes.ok, true);
    assert.equal(searchRes.data.items.length, 2);
    assert.equal(searchRes.data.items[0].source_url_verified, true);
    assert.ok(searchRes.data.items[0].source_url.startsWith(CANONICAL_DVCQG_ORIGIN));
    assert.equal(searchRes.data.items[1].source_url, null);
    assert.equal(searchRes.data.items[1].source_url_verified, false);
    assert.equal(searchRes.data.has_any_drift_alert, true);
    assert.equal(searchRes.data.disclaimer.en, PROCEDURE_NON_ADVICE_DISCLAIMER_EN);
    assert.equal(recordedRequests.at(-1).pathname, "/v1/law/procedures");
    assert.equal(recordedRequests.at(-1).searchParams.level, "province");
    assert.equal(recordedRequests.at(-1).searchParams.full_process, "true");

    // 4. Detail with legal-basis drift alert + XSS-safe HTML + bilingual disclaimers
    const detailRes = await getProcedureDetail(adapter, "1.001532", { as_of_date: "01/07/2026" });
    assert.equal(detailRes.ok, true);
    assert.equal(recordedRequests.at(-1).pathname, "/v1/law/procedures/1.001532");
    assert.equal(recordedRequests.at(-1).searchParams.as_of_date, "2026-07-01");
    assert.equal(detailRes.data.source_url_verified, true);
    assert.equal(detailRes.data.has_drift_alert, true);
    assert.equal(detailRes.data.drift_alert_count, 1);
    assert.equal(detailRes.data.human_review_required, true);
    assert.equal(detailRes.data.drift_alerts[0].drift_severity, "expired");
    assert.equal(extractProcedureDriftAlerts(detailRes.data).length, 1);
    assert.equal(detailRes.data.disclaimer.en, PROCEDURE_NON_ADVICE_DISCLAIMER_EN);
    assert.equal(detailRes.data.disclaimer.vi, PROCEDURE_NON_ADVICE_DISCLAIMER_VI);

    const htmlOut = detailRes.data.chatter_html;
    assert.ok(!htmlOut.includes("<script>"));
    assert.ok(!htmlOut.includes("<img "));
    assert.ok(htmlOut.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(htmlOut.includes("&lt;img src=x onerror=alert(1)&gt;"));
    assert.ok(htmlOut.includes("LEGAL-BASIS DRIFT ALERT"));
    assert.ok(htmlOut.includes("HẾT HIỆU LỰC (expired)"));
    assert.ok(htmlOut.includes("Not legal advice and not professional advice"));
    assert.ok(htmlOut.includes("Không phải tư vấn pháp lý hay tư vấn chuyên môn"));

    // 5. Spoofed source_url on detail is blocked from <a href> rendering
    const spoofedRes = await getProcedureDetail(adapter, "spoofed-url-slug");
    assert.equal(spoofedRes.ok, true);
    assert.equal(spoofedRes.data.source_url, null);
    assert.equal(spoofedRes.data.source_url_verified, false);
    assert.ok(!formatProcedureDetailHtml(spoofedRes.data).includes('href="http://dichvucong.gov.vn'));

    // 6. Partially linked legal bases with no drift must FAIL CLOSED (human_review_required: true)
    //    and never claim "No legal-basis drift detected"
    const unlinkedRes = await getProcedureDetail(adapter, "unlinked-bases-slug");
    assert.equal(unlinkedRes.ok, true);
    assert.equal(unlinkedRes.data.has_drift_alert, false);
    assert.equal(unlinkedRes.data.unlinked_legal_basis_count, 1);
    assert.equal(unlinkedRes.data.human_review_required, true);
    assert.ok(!unlinkedRes.data.chatter_html.includes("No legal-basis drift detected"));
    assert.ok(unlinkedRes.data.chatter_html.includes("UNLINKED LEGAL BASES"));
    assert.ok(unlinkedRes.data.chatter_html.includes("1 legal basis document(s) not linked"));
  });

  it("exposes GET /v1/erp/procedures and GET /v1/erp/procedures/{codeOrSlug} HTTP routes", async () => {
    const adapter = createErpLegalAdapter({
      apiKey: SYNTHETIC_API_KEY,
      baseUrl,
      allowLoopbackHttp: true,
    });
    const erpServer = createErpHttpServer(adapter);
    await new Promise((resolve) => erpServer.listen(0, "127.0.0.1", resolve));
    const erpBase = `http://127.0.0.1:${erpServer.address().port}`;

    try {
      const searchResp = await fetch(
        `${erpBase}/v1/erp/procedures?q=${encodeURIComponent("doanh nghiệp")}&level=province&full_process=true`,
      );
      assert.equal(searchResp.status, 200);
      const searchJson = await searchResp.json();
      assert.equal(searchJson.ok, true);
      assert.equal(searchJson.items[0].procedure_code, "1.001532");
      assert.equal(searchJson.items[1].source_url, null);
      assert.equal(searchJson.disclaimer.en, PROCEDURE_NON_ADVICE_DISCLAIMER_EN);

      const detailResp = await fetch(`${erpBase}/v1/erp/procedures/1.001532?as_of_date=2026-07-01`);
      assert.equal(detailResp.status, 200);
      const detailJson = await detailResp.json();
      assert.equal(detailJson.ok, true);
      assert.equal(detailJson.has_drift_alert, true);
      assert.equal(detailJson.drift_alert_count, 1);
      assert.equal(detailJson.disclaimer.vi, PROCEDURE_NON_ADVICE_DISCLAIMER_VI);

      // Upstream 404 propagates as HTTP 404
      const notFoundResp = await fetch(`${erpBase}/v1/erp/procedures/9.999999`);
      assert.equal(notFoundResp.status, 404);

      // Invalid codeOrSlug rejected with HTTP 400 before upstream
      const beforeInvalid = recordedRequests.length;
      const badResp = await fetch(`${erpBase}/v1/erp/procedures/bad..slug`);
      assert.equal(badResp.status, 400);
      const badJson = await badResp.json();
      assert.equal(badJson.ok, false);
      assert.equal(badJson.error.code, "INVALID_PROCEDURE_CODE_OR_SLUG");
      assert.equal(recordedRequests.length, beforeInvalid);

      // Non-GET rejected with HTTP 405
      const postResp = await fetch(`${erpBase}/v1/erp/procedures`, { method: "POST" });
      assert.equal(postResp.status, 405);
    } finally {
      await new Promise((resolve) => erpServer.close(resolve));
    }
  });
});
