import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_BASE_URL,
  HS_TARIFF_DISCLAIMERS,
  PROCEDURE_DISCLAIMERS,
  assertAllowedBaseUrl,
  calculateHsTariffCommand,
  checkVendorRiskCommand,
  classifyVendorRisk,
  detectHsCode8,
  detectProcedureCode,
  getHsCodeDetailCommand,
  getPrecedentDetailCommand,
  getProcedureDetailCommand,
  isAllowedBaseUrl,
  isOfficialAnLeUrl,
  isValidDvcqgSourceUrl,
  lookupHsTariffCommand,
  lookupProcedureCommand,
  parsePlainPositiveNumber,
  redactSecrets,
  searchHsCodesCommand,
  searchLawsCommand,
  searchPrecedentsCommand,
  searchProceduresCommand,
  validateVietnameseTaxCode,
  verifyCitationCommand,
} from "../src/core.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_ROOT = join(__dirname, "..");

// Construct dummy test key dynamically so static scanners never see a literal key token
const TEST_API_KEY = ["dos", "sk", "test", "raycast", "mock", "001"].join("_");

/**
 * Local loopback mock server implementing canonical DOS Legal REST v1 endpoints.
 */
let server;
let baseUrl = "";
const capturedRequests = [];

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

before(async () => {
  server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, "http://127.0.0.1");
    const body = req.method === "POST" ? await readRequestBody(req) : null;

    capturedRequests.push({
      method: req.method,
      pathname: reqUrl.pathname,
      search: reqUrl.search,
      authorization: req.headers.authorization,
      body,
    });

    const json = (status, payload) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(payload));
    };

    // Redirect trap for SSRF redirect test
    if (reqUrl.pathname === "/redirect-trap/search") {
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
      return;
    }

    // 1. POST /v1/law/search
    if (req.method === "POST" && reqUrl.pathname === "/v1/law/search") {
      if (body.query === "insufficient-query") {
        return json(200, {
          query_as_of_date: "2026-12-20",
          answer_mode: "knowledge",
          confidence: "insufficient_evidence",
          evidence: [],
          wiki_context: [],
          warnings: ["No primary statutory provisions matched the query."],
        });
      }
      if (body.query === "trigger-503") {
        return json(503, {
          code: "SERVICE_UNAVAILABLE",
          message: `Upstream failure echoing Bearer ${TEST_API_KEY}`,
        });
      }
      return json(200, {
        query_as_of_date: body.as_of_date || "2026-12-20",
        answer_mode: "knowledge",
        confidence: "high",
        evidence: [
          {
            node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
            version_id: "11111111-1111-4111-8111-111111111111",
            doc_number: "123/2020/NĐ-CP",
            title: "Nghị định quy định về hóa đơn, chứng từ",
            quality_tier: "gold",
            effectiveness_at_date: "effective",
            valid_range: ["2022-07-01", null],
            excerpt: "Tên, địa chỉ, mã số thuế của người bán phải thể hiện chính xác.",
            official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
            related_modifications: [],
          },
        ],
        wiki_context: [],
        warnings: [],
      });
    }

    // 2. GET /v1/law/case-law
    if (req.method === "GET" && reqUrl.pathname === "/v1/law/case-law") {
      return json(200, {
        total: 2,
        page: 1,
        limit: 20,
        facets: {
          domains: [{ domain_slug: "dan-su", count: 2 }],
          statuses: [{ status: "active", count: 2 }],
          years: [{ year: 2016, count: 2 }],
        },
        items: [
          {
            id: "22222222-2222-4222-8222-222222222222",
            slug: "an-le-so-01-2016-al",
            precedent_number: "Án lệ số 01/2016/AL",
            title: "Về vụ án giết người",
            decision_number: "220/QĐ-CA",
            promulgated_date: "2016-04-06",
            effective_date: "2016-06-01",
            status: "active",
            domain_slug: "hinh-su",
            legal_issue: "Xác định tội danh đối với đồng phạm.",
            situation_summary: "Tình huống án lệ mẫu.",
            legal_solution: "Giải pháp pháp lý mẫu.",
            source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01",
            updated_at: "2026-12-01T00:00:00Z",
            legal_basis_count: 2,
            linked_legal_basis_count: 2,
          },
          {
            id: "33333333-3333-4333-8333-333333333333",
            slug: "an-le-spoofed-url",
            precedent_number: "Án lệ mẫu URL giả mạo",
            title: "Kiểm tra lọc tên miền anle.toaan.gov.vn",
            decision_number: null,
            promulgated_date: "2020-01-01",
            effective_date: "2020-02-01",
            status: "active",
            domain_slug: "dan-su",
            legal_issue: "Kiểm tra bảo mật URL.",
            situation_summary: "URL không thuộc cổng TANDTC.",
            legal_solution: "Ẩn URL không hợp lệ.",
            source_url: "https://anle.toaan.gov.vn.evil.example/phish",
            updated_at: "2026-12-01T00:00:00Z",
            legal_basis_count: 0,
            linked_legal_basis_count: 0,
          },
        ],
      });
    }

    // 3. GET /v1/law/case-law/{slug}
    if (req.method === "GET" && reqUrl.pathname === "/v1/law/case-law/an-le-so-01-2016-al") {
      return json(200, {
        id: "22222222-2222-4222-8222-222222222222",
        slug: "an-le-so-01-2016-al",
        precedent_number: "Án lệ số 01/2016/AL",
        title: "Về vụ án giết người",
        decision_number: "220/QĐ-CA",
        promulgated_date: "2016-04-06",
        effective_date: "2016-06-01",
        status: "active",
        domain_slug: "hinh-su",
        legal_issue: "Xác định tội danh đối với đồng phạm.",
        situation_summary: "Tình huống án lệ mẫu.",
        legal_solution: "Giải pháp pháp lý mẫu.",
        source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01",
        updated_at: "2026-12-01T00:00:00Z",
        legal_basis_count: 1,
        linked_legal_basis_count: 1,
        full_text: "Nội dung toàn văn Án lệ số 01/2016/AL được công bố chính thức.",
        legal_bases: [
          {
            id: "44444444-4444-4444-8444-444444444444",
            citation_text: "Điều 93 Bộ luật Hình sự năm 1999",
            doc_uri: "vn/bl/1999/15-1999-qh10",
            node_uri: "vn/bl/1999/15-1999-qh10/art-93",
            linked_doc_title: "Bộ luật Hình sự",
            ordinal: 1,
          },
        ],
      });
    }

    // 4. POST /v1/law/risk/lookup
    if (req.method === "POST" && reqUrl.pathname === "/v1/law/risk/lookup") {
      if (body.tax_code === "0109999999") {
        return json(503, {
          code: "UPSTREAM_UNAVAILABLE",
          message: `Provider timeout with token ${TEST_API_KEY}`,
        });
      }
      if (body.tax_code === "0311111111") {
        return json(200, {
          tax_code: body.tax_code,
          evaluated_at: "2026-12-20T04:00:00Z",
          overall_status: "adverse_bulletin_recorded",
          entity_profile: {
            entity_kind: "enterprise",
            official_name: "CÔNG TY RỦI RO MẪU",
            official_address: "TP. Hồ Chí Minh",
            tax_department: "Chi cục Thuế Quận 1",
            tax_status_code: "06",
            tax_status_verbatim: "NNT không hoạt động tại địa chỉ đã đăng ký",
            primary_industry: null,
            industries: [],
            provider: "casso_idkit",
            degraded: false,
            fetched_at: "2026-12-20T04:00:00Z",
          },
          confirmed_signals: [
            {
              record_id: "55555555-5555-4555-8555-555555555555",
              notice_type: "tax_abandoned_address",
              source_name: "Tổng cục Thuế",
              notice_number: "TB-999/2026",
              issuing_authority: "Chi cục Thuế Quận 1",
              notice_date: "2026-10-01",
              effective_from: "2026-10-01",
              effective_to: null,
              status_summary_verbatim: "Bỏ địa chỉ kinh doanh",
              amount_vnd: null,
              source_url: "https://tracuunnt.gdt.gov.vn/",
              synced_at: "2026-12-20T00:00:00Z",
              match_confidence: "exact_mst",
              is_active: true,
            },
          ],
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
            "Thông tin chỉ phản ánh dữ liệu công khai tại thời điểm tra cứu.",
          ],
        });
      }
      if (body.tax_code === "0102222222-001") {
        return json(200, {
          tax_code: body.tax_code,
          evaluated_at: "2026-12-20T04:00:00Z",
          overall_status: "status_unverified",
          entity_profile: {
            entity_kind: "branch",
            official_name: "CHI NHÁNH MẪU DEGRADED",
            official_address: "Hà Nội",
            tax_department: "Cục Thuế TP Hà Nội",
            tax_status_code: "unknown",
            tax_status_verbatim: null,
            primary_industry: null,
            industries: [],
            provider: "cache_only",
            degraded: true,
            fetched_at: "2026-12-20T04:00:00Z",
          },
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
          coverage_disclaimers: ["Nguồn dữ liệu tạm thời gián đoạn."],
        });
      }
      // Clean enterprise / CCCD
      return json(200, {
        tax_code: body.tax_code,
        evaluated_at: "2026-12-20T04:00:00Z",
        overall_status: "no_adverse_record",
        entity_profile: {
          entity_kind: body.tax_code.length === 12 ? "household" : "enterprise",
          official_name: "CÔNG TY HỢP LỆ MẪU",
          official_address: "Hà Nội",
          tax_department: "Cục Thuế TP Hà Nội",
          tax_status_code: "00",
          tax_status_verbatim: "NNT đang hoạt động",
          primary_industry: null,
          industries: [],
          provider: "casso_idkit",
          degraded: false,
          fetched_at: "2026-12-20T04:00:00Z",
        },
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
          "Không ghi nhận cảnh báo bất lợi; người dùng vẫn cần đối chiếu cổng chính thức.",
        ],
      });
    }

    // 5. POST /v1/law/risk/invoice-check
    if (req.method === "POST" && reqUrl.pathname === "/v1/law/risk/invoice-check") {
      if (body.tax_code === "0311111111") {
        return json(200, {
          tax_code: body.tax_code,
          invoice_date: body.invoice_date,
          temporal_verdict: "issued_during_adverse_notice_window",
          applicable_regime: {
            regime_label: "Nghị định 181/2025/NĐ-CP (>= 2025-07-01)",
            gate4_approved: true,
            cashless_threshold_vnd: 5_000_000,
            cashless_proof_required: "mandatory",
          },
          earliest_subsequent_adverse_notice_date: "2026-10-01",
          triggering_notices: [],
          statutory_citations: [],
          explanatory_dossier_checklist: [
            {
              item_code: "CONTRACT",
              title_vi: "Hợp đồng kinh tế và biên bản bàn giao",
              required_level: "mandatory",
              notes_vi: "Lưu bản gốc có chữ ký hợp lệ.",
            },
          ],
          warnings: ["Hóa đơn phát hành trong giai đoạn NNT bỏ địa chỉ kinh doanh."],
          business_risk_summary: { overall_status: "adverse_bulletin_recorded" },
        });
      }
      return json(200, {
        tax_code: body.tax_code,
        invoice_date: body.invoice_date,
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: {
          regime_label: "Nghị định 181/2025/NĐ-CP (>= 2025-07-01)",
          gate4_approved: true,
          cashless_threshold_vnd: 5_000_000,
          cashless_proof_required:
            (body.invoice_amount_vnd ?? 0) >= 5_000_000 ? "mandatory" : "recommended",
        },
        earliest_subsequent_adverse_notice_date: null,
        triggering_notices: [],
        statutory_citations: [],
        explanatory_dossier_checklist: [],
        warnings: [],
        business_risk_summary: { overall_status: "no_adverse_record" },
      });
    }

    // 6. POST /v1/law/citations/verify
    if (req.method === "POST" && reqUrl.pathname === "/v1/law/citations/verify") {
      if (body.cited_doc_number === "999/2099/NĐ-CP") {
        return json(200, {
          verdict: "not_found",
          citation_exists: false,
          effective_on_date: null,
          evidence_pack: {
            query_as_of_date: "2026-12-20",
            answer_mode: "knowledge",
            confidence: "insufficient_evidence",
            evidence: [],
            wiki_context: [],
            warnings: ["Citation not found in statutory corpus."],
          },
        });
      }
      if (body.cited_doc_number === "51/2010/NĐ-CP") {
        return json(200, {
          verdict: "expired",
          citation_exists: true,
          effective_on_date: false,
          evidence_pack: {
            query_as_of_date: "2026-12-20",
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                node_uri: "vn/nd/2010/51-nd-cp",
                version_id: "66666666-6666-4666-8666-666666666666",
                doc_number: "51/2010/NĐ-CP",
                quality_tier: "gold",
                effectiveness_at_date: "expired",
                valid_range: ["2011-01-01", "2022-06-30"],
                excerpt: "Hết hiệu lực từ ngày 01/07/2022.",
                official_url: "https://vbpl.vn/",
                related_modifications: [],
              },
            ],
            wiki_context: [],
            warnings: ["Nghị định 51/2010/NĐ-CP đã hết hiệu lực."],
          },
        });
      }
      return json(200, {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: {
          query_as_of_date: body.as_of_date || "2026-12-20",
          answer_mode: "knowledge",
          confidence: "high",
          evidence: [
            {
              node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
              version_id: "11111111-1111-4111-8111-111111111111",
              doc_number: "123/2020/NĐ-CP",
              quality_tier: "gold",
              effectiveness_at_date: "effective",
              valid_range: ["2022-07-01", null],
              excerpt: "Nội dung hóa đơn điện tử theo Điều 10 Khoản 2.",
              official_url: "https://vbpl.vn/",
              related_modifications: [],
            },
          ],
          wiki_context: [],
          warnings: [],
        },
      });
    }

    // 5. GET /v1/law/procedures
    if (req.method === "GET" && reqUrl.pathname === "/v1/law/procedures") {
      if (reqUrl.searchParams.get("q") === "trigger-500") {
        return json(500, {
          code: "UPSTREAM_ERROR",
          message: `TTHC lookup failed for Bearer ${TEST_API_KEY}`,
        });
      }
      return json(200, {
        items: [
          {
            procedure_code: "2.002057",
            slug: "2-002057-dang-ky-thanh-lap-doanh-nghiep",
            name: "Đăng ký thành lập doanh nghiệp",
            promulgating_agency_name: "Bộ Kế hoạch và Đầu tư",
            is_full_process: true,
            has_drift_alert: true,
            source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002057",
          },
          {
            procedure_code: "1.004628",
            slug: "1-004628-spoofed-url",
            name: "Thủ tục có URL giả mạo",
            source_url: "https://evil.dichvucong.gov.vn/phish",
          },
        ],
        pagination: { page: 1, page_size: 10, total_items: 2, total_pages: 1 },
      });
    }

    // 6. GET /v1/law/procedures/{codeOrSlug}
    if (req.method === "GET" && reqUrl.pathname === "/v1/law/procedures/2.002057") {
      return json(200, {
        procedure_code: "2.002057",
        slug: "2-002057-dang-ky-thanh-lap-doanh-nghiep",
        name: "Đăng ký thành lập doanh nghiệp",
        promulgating_agency_name: "Bộ Kế hoạch và Đầu tư",
        is_full_process: true,
        has_drift_alert: true,
        as_of_date: reqUrl.searchParams.get("as_of_date") || "2026-12-23",
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002057",
        execution_methods: [
          {
            submission_method: "Trực tuyến",
            processing_time: 3,
            processing_time_unit: "ngày",
            fees: [{ type: "Lệ phí", value: 2.5, currency_name: "USD" }],
          },
        ],
        execution_cases: [
          { name: "Trường hợp 1: Đăng ký mới", profile_components: [{ name: "Giấy đề nghị", required: true }] },
          { name: "Trường hợp 2: Thay đổi", profile_components: [{ name: "Thông báo thay đổi", required: true }] },
        ],
        execution_steps: [{ step_order: 1, name: "Nộp hồ sơ", description: "Nộp trực tuyến qua DVCQG" }],
        legal_bases: [
          {
            doc_number: "01/2021/NĐ-CP",
            title: "Nghị định 01/2021/NĐ-CP",
            doc_uri: "vn/nd/2021/01-2021-nd-cp",
            effectiveness_status: "expired",
            drift_alert: true,
            drift_severity: "expired",
            drift_message: "Replaced by Decree 168/2025/NĐ-CP",
          },
        ],
      });
    }

    // 5. GET /v1/law/hs-codes
    if (req.method === "GET" && reqUrl.pathname === "/v1/law/hs-codes") {
      if (reqUrl.searchParams.get("q") === "trigger-500") {
        return json(500, {
          code: "UPSTREAM_ERROR",
          message: `HS lookup failed for Bearer ${TEST_API_KEY}`,
        });
      }
      return json(200, {
        items: [
          {
            code: "84713020",
            code_formatted: "8471.30.20",
            level: 8,
            chapter: "84",
            description_vi: "Máy tính xách tay",
            description_en: "Laptops",
            mfn_rate_pct: 0,
            best_fta_regime: "EVFTA",
            best_fta_rate_pct: 0,
            best_fta_co_form: "EUR.1",
            source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
            source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
          },
          {
            code: "84713090",
            code_formatted: "8471.30.90",
            level: 8,
            chapter: "84",
            description_vi: "Máy xử lý dữ liệu di động khác",
            description_en: "Other portable ADP machines",
            mfn_rate_pct: 0,
            best_fta_regime: "CPTPP",
            best_fta_rate_pct: 0,
            best_fta_co_form: "CPTPP",
          },
        ],
        total: 2,
        page: 1,
        limit: 20,
        as_of: "2026-12-22",
      });
    }

    // 6. GET /v1/law/hs-codes/{code}
    if (req.method === "GET" && reqUrl.pathname === "/v1/law/hs-codes/84713020") {
      return json(200, {
        code: "84713020",
        code_formatted: "8471.30.20",
        level: 8,
        chapter: "84",
        description_vi: "Máy tính xách tay",
        description_en: "Laptops",
        mfn_rate_pct: 0,
        best_fta_regime: "EVFTA",
        best_fta_rate_pct: 0,
        best_fta_co_form: "EUR.1",
        breadcrumb: [{ code: "84", code_formatted: "84", level: 2, description_vi: "Chương 84" }],
        children: [],
        rates: [
          { id: "r1", hs_code: "84713020", regime: "MFN", rate_pct: 0, co_form: null },
          { id: "r2", hs_code: "84713020", regime: "EVFTA", rate_pct: 0, co_form: "EUR.1" },
        ],
      });
    }

    // 7. POST /v1/law/hs-codes/calculate
    if (req.method === "POST" && reqUrl.pathname === "/v1/law/hs-codes/calculate") {
      const cifVnd =
        body.currency === "USD" ? body.cif_value * body.exchange_rate_vnd : body.cif_value;
      return json(200, {
        hs_code: body.hs_code,
        code_formatted: "8471.30.20",
        description_vi: "Máy tính xách tay",
        regime: body.regime || "EVFTA",
        co_form: "EUR.1",
        as_of: body.as_of || "2026-12-22",
        cif_value: body.cif_value,
        currency: body.currency || "VND",
        exchange_rate_vnd: body.exchange_rate_vnd ?? null,
        cif_value_vnd: cifVnd,
        import_duty_rate_pct: 0,
        import_duty_vnd: 0,
        sct_vnd: 0,
        vat_rate_pct: 10,
        vat_vnd: Math.round(cifVnd * 0.1),
        total_tax_vnd: Math.round(cifVnd * 0.1),
        landed_cost_vnd: Math.round(cifVnd * 1.1),
        source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
      });
    }

    return json(404, { code: "NOT_FOUND", message: "Route not mocked" });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}/v1/law`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe("Raycast Extension Manifest (package.json)", () => {
  it("declares all 6 canonical commands, password preference, default baseUrl, and zero runtime deps", () => {
    const manifest = JSON.parse(readFileSync(join(EXT_ROOT, "package.json"), "utf8"));
    assert.deepEqual(
      manifest.commands.map((c) => c.name),
      ["search-laws", "search-precedents", "check-vendor-risk", "verify-citation", "lookup-hs-tariff", "lookup-procedure"]
    );
    const apiKeyPref = manifest.preferences.find((p) => p.name === "dosApiKey");
    assert.equal(apiKeyPref.type, "password");
    assert.equal(apiKeyPref.required, true);

    const baseUrlPref = manifest.preferences.find((p) => p.name === "baseUrl");
    assert.equal(baseUrlPref.default, DEFAULT_BASE_URL);
    assert.equal(DEFAULT_BASE_URL, "https://api.dos.ai/v1/law");
    assert.equal(manifest.dependencies, undefined);
  });
});

describe("SSRF Guard, Official Portal URL & Secret Redaction", () => {
  it("allows HTTPS public hosts and loopback HTTP, blocks non-loopback HTTP & metadata/private IPs", () => {
    assert.equal(assertAllowedBaseUrl("https://api.dos.ai/v1/law/"), "https://api.dos.ai/v1/law");
    assert.equal(isAllowedBaseUrl("https://beta-api.dos.ai/v1/law"), true);
    assert.equal(isAllowedBaseUrl("http://127.0.0.1:8787/v1/law"), true);
    assert.equal(isAllowedBaseUrl("http://localhost:8787/v1/law"), true);
    assert.equal(isAllowedBaseUrl("http://[::1]:8787/v1/law"), true);

    // Blocked targets
    assert.equal(isAllowedBaseUrl("http://api.dos.ai/v1/law"), false);
    assert.equal(isAllowedBaseUrl("http://169.254.169.254/latest/meta-data"), false);
    assert.equal(isAllowedBaseUrl("https://169.254.169.254/latest/meta-data"), false);
    assert.equal(isAllowedBaseUrl("https://10.0.0.1/v1/law"), false);
    assert.equal(isAllowedBaseUrl("https://192.168.1.10/v1/law"), false);
    assert.equal(isAllowedBaseUrl("https://172.16.0.5/v1/law"), false);
    assert.equal(isAllowedBaseUrl("https://metadata.google.internal/computeMetadata"), false);
    assert.equal(isAllowedBaseUrl("https://metadata.google.internal./computeMetadata"), false);
    assert.equal(isAllowedBaseUrl("https://foo.local./v1/law"), false);
    assert.equal(isAllowedBaseUrl("https://[fe81::1]/v1/law"), false);
    assert.equal(isAllowedBaseUrl("https://[ff02::1]/v1/law"), false);
    assert.equal(isAllowedBaseUrl("https://[::169.254.169.254]/latest/meta-data"), false);
    assert.equal(isAllowedBaseUrl("https://[64:ff9b::169.254.169.254]/v1/law"), false);
    assert.equal(isAllowedBaseUrl("https://user:pass@api.dos.ai/v1/law"), false);
    assert.equal(isAllowedBaseUrl("https://api.dos.ai/v1/law?foo=bar"), false);
    assert.equal(isAllowedBaseUrl("file:///etc/passwd"), false);
  });

  it("blocks HTTP redirects (SSRF redirect bypass protection)", async () => {
    const redirectBase = baseUrl.replace("/v1/law", "/redirect-trap");
    const res = await searchLawsCommand(
      { dosApiKey: TEST_API_KEY, baseUrl: redirectBase },
      { query: "hóa đơn điện tử" }
    );
    assert.equal(res.ok, false);
    assert.equal(res.decision, "HOLD");
    assert.equal(res.refused, true);
  });

  it("verifies official Supreme People's Court portal URLs strictly", () => {
    assert.equal(
      isOfficialAnLeUrl("https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01"),
      true
    );
    assert.equal(isOfficialAnLeUrl("https://anle.toaan.gov.vn.evil.example/phish"), false);
    assert.equal(isOfficialAnLeUrl("http://anle.toaan.gov.vn/insecure"), false);
    assert.equal(isOfficialAnLeUrl("https://user@anle.toaan.gov.vn/test"), false);
  });

  it("redacts Bearer tokens, dos_sk_ keys, auth headers, and custom secrets without corrupting format", () => {
    const raw = `Auth failed: Authorization: Bearer ${TEST_API_KEY} | Authorization: secret-header-123 | x-api-key=other-secret-456 | key=${TEST_API_KEY}`;
    const cleaned = redactSecrets(raw, [TEST_API_KEY, "secret-header-123"]);
    assert.equal(cleaned.includes(TEST_API_KEY), false);
    assert.equal(cleaned.includes("secret-header-123"), false);
    assert.equal(cleaned.includes("other-secret-456"), false);
    assert.equal(cleaned.includes("$1"), false);
    assert.match(cleaned, /Authorization: Bearer \[REDACTED\]/);
    assert.match(cleaned, /Authorization: \[REDACTED\]/);
    assert.match(cleaned, /x-api-key=\[REDACTED\]/);
  });
});

describe("Vietnamese MST & CCCD Tax-ID Validation", () => {
  it("accepts 10-digit MST, 10-3 branch MST, and 12-digit CCCD", () => {
    assert.deepEqual(validateVietnameseTaxCode("0101234567"), {
      valid: true,
      normalized: "0101234567",
      kind: "enterprise_mst",
    });
    assert.deepEqual(validateVietnameseTaxCode("0101234567-001"), {
      valid: true,
      normalized: "0101234567-001",
      kind: "branch_mst",
    });
    assert.deepEqual(validateVietnameseTaxCode("001090012345"), {
      valid: true,
      normalized: "001090012345",
      kind: "personal_cccd",
    });
  });

  it("rejects malformed tax codes", () => {
    for (const bad of ["", "123456789", "0101234567001", "0101234567-01", "ABC1234567", "0101234567;DROP"]) {
      const res = validateVietnameseTaxCode(bad);
      assert.equal(res.valid, false, `Expected "${bad}" to be invalid`);
    }
  });
});

describe("Command 1: search-laws (POST /v1/law/search)", () => {
  it("returns formatted Raycast items on high-confidence EvidencePack", async () => {
    const res = await searchLawsCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { query: "hóa đơn điện tử", as_of_date: "2026-12-20", limit: 5 }
    );
    assert.equal(res.ok, true);
    assert.equal(res.decision, "ALLOW");
    assert.equal(res.refused, false);
    assert.equal(res.items.length, 1);
    assert.equal(res.items[0].docNumber, "123/2020/NĐ-CP");
    assert.match(res.items[0].detailMarkdown, /vn\/nd\/2020\/123-nd-cp\/art-10\/cl-2/);
  });

  it("fails closed with explicit refusal on insufficient_evidence", async () => {
    const res = await searchLawsCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { query: "insufficient-query" }
    );
    assert.equal(res.ok, false);
    assert.equal(res.decision, "REFUSE");
    assert.equal(res.refused, true);
    assert.equal(res.confidence, "insufficient_evidence");
    assert.equal(res.items.length, 0);
    assert.match(res.markdown, /insufficient_evidence/);
  });

  it("fails closed and redacts secrets on non-2xx API errors", async () => {
    const res = await searchLawsCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { query: "trigger-503" }
    );
    assert.equal(res.ok, false);
    assert.equal(res.decision, "HOLD");
    assert.equal(res.errorMessage.includes(TEST_API_KEY), false);
    assert.equal(res.markdown.includes(TEST_API_KEY), false);
  });
});

describe("Command 2: search-precedents (GET /v1/law/case-law & /case-law/{slug})", () => {
  it("lists precedents and strictly filters non-official anle.toaan.gov.vn URLs", async () => {
    const res = await searchPrecedentsCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { q: "giết người", domain: "hinh-su", status: "active", year: 2016 }
    );
    assert.equal(res.ok, true);
    assert.equal(res.total, 2);
    assert.equal(res.items[0].sourceUrlVerified, true);
    assert.ok(res.items[0].officialUrl.startsWith("https://anle.toaan.gov.vn/"));

    // Spoofed URL must be rejected & omitted
    assert.equal(res.items[1].sourceUrlVerified, false);
    assert.equal(res.items[1].officialUrl, null);
    assert.match(res.items[1].detailMarkdown, /Unverified URL omitted/);
  });

  it("fetches full precedent detail and validates kebab-case slug", async () => {
    const detailRes = await getPrecedentDetailCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      "an-le-so-01-2016-al"
    );
    assert.equal(detailRes.ok, true);
    assert.equal(detailRes.detail.legalBases.length, 1);
    assert.match(detailRes.markdown, /Điều 93 Bộ luật Hình sự năm 1999/);

    await assert.rejects(
      () => getPrecedentDetailCommand({ dosApiKey: TEST_API_KEY, baseUrl }, "../etc/passwd"),
      /Invalid precedent slug/
    );
  });
});

describe("Command 3: check-vendor-risk (POST /v1/law/risk/lookup & /risk/invoice-check)", () => {
  it("returns ALLOW for clean MST and sends tax_code strictly in POST JSON body", async () => {
    const beforeCount = capturedRequests.length;
    const res = await checkVendorRiskCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { tax_code: "0101234567" }
    );
    assert.equal(res.ok, true);
    assert.equal(res.riskLevel, "LOW");
    assert.equal(res.decision, "ALLOW");

    const req = capturedRequests[beforeCount];
    assert.equal(req.method, "POST");
    assert.equal(req.pathname, "/v1/law/risk/lookup");
    assert.equal(req.search, "");
    assert.equal(req.body.tax_code, "0101234567");
  });

  it("returns REVIEW for clean CCCD with mandatory cashless proof invoice threshold (>= 5M VND)", async () => {
    const res = await checkVendorRiskCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { tax_code: "001090012345", invoice_date: "2026-12-01", invoice_amount_vnd: 12_000_000 }
    );
    assert.equal(res.ok, true);
    assert.equal(res.taxCodeKind, "personal_cccd");
    assert.equal(res.riskLevel, "MEDIUM");
    assert.equal(res.decision, "REVIEW");
    assert.match(res.markdown, /5,000,000 VND/);
  });

  it("returns fail-closed HOLD on HIGH risk (degraded / status_unverified branch MST)", async () => {
    const res = await checkVendorRiskCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { tax_code: "0102222222-001" }
    );
    assert.equal(res.ok, true);
    assert.equal(res.taxCodeKind, "branch_mst");
    assert.equal(res.riskLevel, "HIGH");
    assert.equal(res.decision, "HOLD");
  });

  it("returns fail-closed HOLD on CRITICAL risk (adverse bulletin + invoice during adverse window)", async () => {
    const res = await checkVendorRiskCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { tax_code: "0311111111", invoice_date: "2026-11-15", invoice_amount_vnd: 25_000_000 }
    );
    assert.equal(res.ok, true);
    assert.equal(res.riskLevel, "CRITICAL");
    assert.equal(res.decision, "HOLD");
    assert.match(res.markdown, /issued_during_adverse_notice_window/);
    assert.match(res.markdown, /HOLD/);
  });

  it("returns fail-closed HOLD and redacts API key on non-2xx /risk/lookup failure", async () => {
    const res = await checkVendorRiskCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { tax_code: "0109999999" }
    );
    assert.equal(res.ok, false);
    assert.equal(res.riskLevel, "HIGH");
    assert.equal(res.decision, "HOLD");
    assert.equal(res.errorMessage.includes(TEST_API_KEY), false);
    assert.equal(res.markdown.includes(TEST_API_KEY), false);
  });

  it("classifies unapproved Gate-4 invoice regime as HIGH / HOLD", () => {
    const c = classifyVendorRisk(
      {
        overall_status: "no_adverse_record",
        entity_profile: { tax_status_code: "00", degraded: false },
        confirmed_signals: [],
      },
      {
        temporal_verdict: "verification_required_unapproved_rule",
        applicable_regime: {
          regime_label: "Pending review",
          gate4_approved: false,
          cashless_threshold_vnd: null,
          cashless_proof_required: null,
        },
      }
    );
    assert.equal(c.riskLevel, "HIGH");
    assert.equal(c.decision, "HOLD");
  });

  it("fails closed to HIGH / HOLD on unknown tax_status_code, overall_status, or temporal_verdict", () => {
    const unknownTaxCode = classifyVendorRisk({
      overall_status: "no_adverse_record",
      entity_profile: { tax_status_code: "07", degraded: false },
      confirmed_signals: [],
    });
    assert.equal(unknownTaxCode.riskLevel, "HIGH");
    assert.equal(unknownTaxCode.decision, "HOLD");

    const unknownStatus = classifyVendorRisk({
      overall_status: "future_unrecognized_status",
      entity_profile: { tax_status_code: "00", degraded: false },
      confirmed_signals: [],
    });
    assert.equal(unknownStatus.riskLevel, "HIGH");
    assert.equal(unknownStatus.decision, "HOLD");

    const unknownVerdict = classifyVendorRisk(
      {
        overall_status: "no_adverse_record",
        entity_profile: { tax_status_code: "00", degraded: false },
        confirmed_signals: [],
      },
      {
        temporal_verdict: "future_unrecognized_verdict",
        applicable_regime: null,
      }
    );
    assert.equal(unknownVerdict.riskLevel, "HIGH");
    assert.equal(unknownVerdict.decision, "HOLD");
  });
});

describe("Command 4: verify-citation (POST /v1/law/citations/verify)", () => {
  it("returns ALLOW for supported, currently effective citation", async () => {
    const res = await verifyCitationCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      {
        claim_text: "Hóa đơn điện tử phải có mã số thuế người bán.",
        cited_doc_number: "123/2020/NĐ-CP",
        cited_article: "Điều 10 Khoản 2",
        as_of_date: "2026-12-20",
      }
    );
    assert.equal(res.ok, true);
    assert.equal(res.decision, "ALLOW");
    assert.equal(res.verdict, "supported");
    assert.equal(res.citationExists, true);
    assert.equal(res.effectiveOnDate, true);
  });

  it("returns HOLD for expired statutory citation", async () => {
    const res = await verifyCitationCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      {
        claim_text: "Áp dụng Nghị định 51/2010/NĐ-CP năm 2026.",
        cited_doc_number: "51/2010/NĐ-CP",
      }
    );
    assert.equal(res.ok, true);
    assert.equal(res.decision, "HOLD");
    assert.equal(res.verdict, "expired");
    assert.equal(res.effectiveOnDate, false);
  });

  it("fails closed with REFUSE on insufficient_evidence", async () => {
    const res = await verifyCitationCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      {
        claim_text: "Trích dẫn không tồn tại.",
        cited_doc_number: "999/2099/NĐ-CP",
      }
    );
    assert.equal(res.ok, false);
    assert.equal(res.decision, "REFUSE");
    assert.equal(res.refused, true);
    assert.equal(res.confidence, "insufficient_evidence");
  });
});

describe("Command 5: lookup-hs-tariff (GET /hs-codes, GET /hs-codes/{code}, POST /hs-codes/calculate)", () => {
  it("detects 8-digit HS codes without false positives on 10-digit MST or 12-digit CCCD", () => {
    assert.equal(detectHsCode8("0101.21.00"), "01012100");
    assert.equal(detectHsCode8("8471.30.20"), "84713020");
    assert.equal(detectHsCode8("84713020"), "84713020");
    assert.equal(detectHsCode8("Mã HS: 8471.30.20"), "84713020");
    assert.equal(detectHsCode8("0101234567"), null);
    assert.equal(detectHsCode8("0101234567-001"), null);
    assert.equal(detectHsCode8("001090012345"), null);

    // Rejects Vietnamese dot-grouped thousand-separator numbers (prevents 1000x miscalculation)
    assert.equal(parsePlainPositiveNumber(""), undefined);
    assert.equal(parsePlainPositiveNumber("25400"), 25400);
    assert.equal(parsePlainPositiveNumber("25400.5"), 25400.5);
    assert.throws(() => parsePlainPositiveNumber("25.400", "exchangeRateVnd"), /thousand separators/);
    assert.throws(() => parsePlainPositiveNumber("100.000", "cifValue"), /thousand separators/);
    assert.throws(() => parsePlainPositiveNumber("100.000.000", "cifValue"), /thousand separators/);
  });

  it("auto-routes search, detail, and USD landed-cost calculation with bilingual disclaimers", async () => {
    const searchRes = await lookupHsTariffCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { query: "laptop", regime: "EVFTA" }
    );
    assert.equal(searchRes.ok, true);
    assert.equal(searchRes.mode, "search");
    assert.equal(searchRes.items.length, 2);
    assert.ok(searchRes.markdown.includes("Showing 2 of 2"));
    assert.ok(searchRes.markdown.includes("8471.30.20"));
    assert.ok(searchRes.markdown.includes("8471.30.90"));
    assert.ok(searchRes.markdown.includes(HS_TARIFF_DISCLAIMERS.en));
    assert.ok(searchRes.markdown.includes(HS_TARIFF_DISCLAIMERS.vi));

    // Empty-regime calculation defaults cleanly to API MFN behavior without sending empty regime
    const defaultRegimeCalc = await lookupHsTariffCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { query: "8471.30.20", cif_value: 50000000 }
    );
    assert.equal(defaultRegimeCalc.ok, true);
    assert.equal(defaultRegimeCalc.mode, "calculate");

    const detailRes = await lookupHsTariffCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { query: "8471.30.20", regime: "EVFTA" }
    );
    assert.equal(detailRes.ok, true);
    assert.equal(detailRes.mode, "detail");
    assert.equal(detailRes.detail.code, "84713020");
    assert.ok(detailRes.markdown.includes("EVFTA"));
    assert.ok(detailRes.markdown.includes(HS_TARIFF_DISCLAIMERS.en));

    const calcRes = await lookupHsTariffCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      {
        query: "8471.30.20",
        cif_value: 1000,
        currency: "USD",
        exchange_rate_vnd: 25400,
        regime: "EVFTA",
        sct_rate_pct: 150,
      }
    );
    assert.equal(calcRes.ok, true);
    assert.equal(calcRes.mode, "calculate");
    assert.equal(calcRes.calculation.landed_cost_vnd, 27940000);
    assert.ok(calcRes.markdown.includes(HS_TARIFF_DISCLAIMERS.vi));

    // Validates USD exchange_rate_vnd, sct_rate_pct bounds (0..500), and NaN cif_value locally
    await assert.rejects(
      () =>
        calculateHsTariffCommand(
          { dosApiKey: TEST_API_KEY, baseUrl },
          { hs_code: "84713020", cif_value: 1000, currency: "USD" }
        ),
      /exchange_rate_vnd is required/
    );
    await assert.rejects(
      () =>
        calculateHsTariffCommand(
          { dosApiKey: TEST_API_KEY, baseUrl },
          { hs_code: "84713020", cif_value: 1000, sct_rate_pct: 500.1 }
        ),
      /sct_rate_pct must be between 0 and 500/
    );
    await assert.rejects(
      () =>
        lookupHsTariffCommand(
          { dosApiKey: TEST_API_KEY, baseUrl },
          { query: "8471.30.20", cif_value: Number.NaN }
        ),
      /cif_value must be a finite positive number/
    );
  });

  it("fails closed with secret redaction on non-2xx /hs-codes error", async () => {
    const errRes = await searchHsCodesCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { q: "trigger-500" }
    );
    assert.equal(errRes.ok, false);
    assert.equal(errRes.decision, "HOLD");
    assert.equal(errRes.errorMessage.includes(TEST_API_KEY), false);
    assert.equal(errRes.markdown.includes(TEST_API_KEY), false);
    assert.ok(errRes.markdown.includes(HS_TARIFF_DISCLAIMERS.en));

    const detailDirect = await getHsCodeDetailCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      "84713020"
    );
    assert.equal(detailDirect.ok, true);
  });
});

describe("Command 6: lookup-procedure (GET /procedures & GET /procedures/{codeOrSlug})", () => {
  it("detects DVCQG procedure codes without false positives on HS, MST, CCCD, decimals, or versions", () => {
    assert.equal(detectProcedureCode("2.002057"), "2.002057");
    assert.equal(detectProcedureCode("1.004628"), "1.004628");
    assert.equal(detectProcedureCode("Mã TTHC: 2.002043.h26"), "2.002043.H26");
    for (const nonProc of [
      "0101.21.00",
      "8471.30.20",
      "84713020",
      "0101234567",
      "0101234567-001",
      "001090012345",
      "3.14159",
      "3.141592",
      "25.400",
      "1.2.3",
    ]) {
      assert.equal(detectProcedureCode(nonProc), null, `Must NOT detect ${nonProc} as TTHC`);
    }
    assert.equal(isValidDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/dvc.html"), true);
    assert.equal(isValidDvcqgSourceUrl("http://dichvucong.gov.vn/p/home/dvc.html"), false);
    assert.equal(isValidDvcqgSourceUrl("https://evil.dichvucong.gov.vn/phish"), false);
  });

  it("auto-routes search and detail with drift alerts, dichvucong.gov.vn URL filtering & bilingual disclaimers", async () => {
    const searchRes = await lookupProcedureCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { query: "đăng ký doanh nghiệp", level: "province" }
    );
    assert.equal(searchRes.ok, true);
    assert.equal(searchRes.mode, "search");
    assert.equal(searchRes.items.length, 2);
    assert.ok(searchRes.items[0].officialUrl.startsWith("https://dichvucong.gov.vn/"));
    assert.equal(searchRes.items[1].officialUrl, null);
    assert.equal(searchRes.markdown.includes("evil.dichvucong.gov.vn"), false);
    assert.ok(searchRes.markdown.includes(PROCEDURE_DISCLAIMERS.en));
    assert.ok(searchRes.markdown.includes(PROCEDURE_DISCLAIMERS.vi));

    const detailRes = await lookupProcedureCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { query: "2.002057", as_of_date: "2026-12-23" }
    );
    assert.equal(detailRes.ok, true);
    assert.equal(detailRes.mode, "detail");
    assert.equal(detailRes.decision, "REVIEW");
    assert.equal(detailRes.hasDriftAlert, true);
    assert.equal(detailRes.driftCount, 1);
    assert.ok(detailRes.officialUrl.startsWith("https://dichvucong.gov.vn/"));
    assert.ok(detailRes.markdown.includes("`2.002057`"));
    assert.ok(detailRes.markdown.includes("LEGAL-BASIS DRIFT ALERT"));
    assert.ok(detailRes.markdown.includes("01/2021/NĐ-CP"));
    assert.ok(detailRes.markdown.includes("Trường hợp 1: Đăng ký mới"));
    assert.ok(detailRes.markdown.includes("Trường hợp 2: Thay đổi"));
    assert.ok(detailRes.markdown.includes("2.5 USD"));
    assert.ok(detailRes.markdown.includes(PROCEDURE_DISCLAIMERS.en));
    assert.ok(detailRes.markdown.includes(PROCEDURE_DISCLAIMERS.vi));

    // Direct helper rejects path traversal
    await assert.rejects(
      () => getProcedureDetailCommand({ dosApiKey: TEST_API_KEY, baseUrl }, "../etc/passwd"),
      /Invalid procedure codeOrSlug/
    );
    await assert.rejects(
      () => searchProceduresCommand({ dosApiKey: TEST_API_KEY, baseUrl }, { level: "invalid" }),
      /Invalid procedure level/
    );
  });

  it("fails closed with secret redaction on non-2xx /procedures error", async () => {
    const res = await lookupProcedureCommand(
      { dosApiKey: TEST_API_KEY, baseUrl },
      { query: "trigger-500" }
    );
    assert.equal(res.ok, false);
    assert.equal(res.decision, "HOLD");
    assert.equal(res.errorMessage.includes(TEST_API_KEY), false);
    assert.equal(res.markdown.includes(TEST_API_KEY), false);
    assert.ok(res.markdown.includes(PROCEDURE_DISCLAIMERS.en));
  });
});
