import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { handleLawRequest, type LawAppConfig } from "../src/handlers.ts";
import { createPreviewServer } from "../src/preview-server.ts";
import {
  loadDosLawSdk,
  redactSecrets,
  validateLawBaseUrl,
} from "../src/sdk.ts";
import { escapeHtml, renderHomePage } from "../src/ui.ts";
import { WebhookReplayCache } from "../src/webhook.ts";

const TEST_API_KEY = "dos_sk_test_sveltekit_example_secret_12345";
const TEST_WEBHOOK_SECRET = "whsec_sveltekit_test_secret_at_least_16_chars";

interface MockUpstreamState {
  hits: Array<{ method: string; path: string; auth: string | undefined }>;
  catalogDegraded: boolean;
  riskForceStatus: number | null;
}

function createMockDosLawUpstream(state: MockUpstreamState): Server {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = (req.method ?? "GET").toUpperCase();
    state.hits.push({
      method,
      path: url.pathname + url.search,
      auth: req.headers.authorization,
    });

    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const rawBody = Buffer.concat(chunks).toString("utf8");

    const send = (status: number, body: unknown) => {
      res.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify(body));
    };

    if (req.headers.authorization !== `Bearer ${TEST_API_KEY}`) {
      return send(401, {
        error: {
          code: "UNAUTHORIZED",
          message: `Invalid key ${TEST_API_KEY} in Authorization: Bearer ${TEST_API_KEY}`,
        },
      });
    }

    if (method === "POST" && url.pathname === "/v1/law/search") {
      return send(200, {
        query_as_of_date: "2026-01-01",
        answer_mode: "knowledge",
        confidence: "high",
        evidence: [
          {
            node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
            version_id: "ver-123-nd-cp-2020",
            doc_number: "123/2020/NĐ-CP",
            quality_tier: "gold",
            effectiveness_at_date: "effective",
            valid_range: ["2022-07-01", null],
            excerpt: "Nội dung hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP.",
            official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=1",
            related_modifications: [],
            title: "Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
          },
          {
            node_uri: "vn/vbhn/2024/10-vbhn-vpqh/art-1",
            version_id: "ver-vbhn-2024",
            doc_number: "10/VBHN-VPQH",
            quality_tier: "silver",
            effectiveness_at_date: "effective",
            valid_range: ["2024-01-01", null],
            excerpt: "Văn bản hợp nhất Luật Quản lý thuế.",
            official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=2",
            related_modifications: [],
            title: "Văn bản hợp nhất 10/VBHN-VPQH",
          },
        ],
        wiki_context: [],
        warnings: [],
      });
    }

    if (method === "GET" && url.pathname === "/v1/law/catalog") {
      return send(200, {
        items: [
          {
            doc_uri: "vn/vbhn/2024/10-vbhn-vpqh",
            doc_number: "10/VBHN-VPQH",
            title: "Văn bản hợp nhất Luật Quản lý thuế",
            doc_type: "vbhn",
            doc_type_label: "Văn bản hợp nhất",
            issuer: "Văn phòng Quốc hội",
            issued_date: "2024-01-15",
            effective_date: "2024-01-15",
            domains: ["tax"],
            effectiveness_status: "effective",
            official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=2",
            quality_tier: "silver",
          },
        ],
        pagination: {
          page: Number(url.searchParams.get("page") ?? "1"),
          limit: Number(url.searchParams.get("limit") ?? "20"),
          total_items: 1,
          total_pages: 1,
        },
        facets: {
          total_documents: 1,
          counts_by_domain: [{ key: "tax", label: "Thuế", count: 1 }],
          counts_by_doc_type: [{ key: "vbhn", label: "VBHN", count: 1 }],
        },
        as_of_date: "2026-01-01",
        degraded: state.catalogDegraded,
      });
    }

    if (method === "POST" && url.pathname === "/v1/law/effectiveness") {
      const payload = JSON.parse(rawBody) as {
        doc_uri_or_node_uri: string;
        as_of_date: string;
      };
      return send(200, {
        uri: payload.doc_uri_or_node_uri,
        as_of_date: payload.as_of_date,
        effectiveness_status: "effective",
        valid_range: ["2024-01-01", null],
        modifying_edges: [],
        warnings: [],
      });
    }

    if (method === "GET" && url.pathname === "/v1/law/templates") {
      return send(200, {
        items: [
          {
            id: "curated:hop-dong-lao-dong-co-thoi-han",
            title: "Hợp đồng lao động xác định thời hạn",
            form_code: "HDLD-01",
            source_type: "curated_contract",
            domain: "lao-dong",
            issuing_body: "DOS Legal",
            legal_basis_doc_uri: "vn/bl/2019/45-2019-qh14",
            legal_basis_doc_number: "45/2019/QH14",
            effectiveness_status: "valid",
            download_url: null,
            file_type: "docx",
            reader_node_uri: null,
            procedure_code: null,
            docx_download_path:
              "/v1/law/templates/curated:hop-dong-lao-dong-co-thoi-han/docx",
            updated_at: "2026-01-01T00:00:00Z",
          },
          {
            id: "proc:1.000123",
            title: "Tờ khai thủ tục hành chính (PDF)",
            form_code: "TK-01",
            source_type: "procedure_attachment",
            domain: "lao-dong",
            issuing_body: "Bộ LĐTBXH",
            legal_basis_doc_uri: null,
            legal_basis_doc_number: null,
            effectiveness_status: "valid",
            download_url: "https://dichvucong.gov.vn/form.pdf",
            file_type: "pdf",
            reader_node_uri: null,
            procedure_code: "1.000123",
            docx_download_path: null,
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        pagination: { page: 1, limit: 20, total_items: 2, total_pages: 1 },
        as_of_date: "2026-01-01",
        filters: { q: null, domain: null, source_type: "all", status: "all" },
        available_domains: ["lao-dong"],
      });
    }

    if (
      method === "GET" &&
      url.pathname ===
        "/v1/law/templates/curated%3Ahop-dong-lao-dong-co-thoi-han"
    ) {
      return send(200, {
        id: "curated:hop-dong-lao-dong-co-thoi-han",
        title: "Hợp đồng lao động xác định thời hạn",
        form_code: "HDLD-01",
        source_type: "curated_contract",
        domain: "lao-dong",
        issuing_body: "DOS Legal",
        legal_basis_doc_uri: "vn/bl/2019/45-2019-qh14",
        legal_basis_doc_number: "45/2019/QH14",
        effectiveness_status: "valid",
        download_url: null,
        file_type: "docx",
        reader_node_uri: null,
        procedure_code: null,
        docx_download_path:
          "/v1/law/templates/curated:hop-dong-lao-dong-co-thoi-han/docx",
        updated_at: "2026-01-01T00:00:00Z",
        as_of_date: "2026-01-01",
        file_name: "hop-dong-lao-dong.docx",
        component_name: null,
        preview_text: "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM",
        legal_bases: [],
        source_url: null,
      });
    }

    if (
      method === "GET" &&
      url.pathname ===
        "/v1/law/templates/curated%3Ahop-dong-lao-dong-co-thoi-han/docx"
    ) {
      res.writeHead(200, {
        "content-type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "content-disposition": 'attachment; filename="hop-dong-lao-dong.docx"',
      });
      res.end(Buffer.from("PK\x03\x04mock-docx-bytes", "binary"));
      return;
    }

    if (method === "POST" && url.pathname === "/v1/law/risk/lookup") {
      if (state.riskForceStatus !== null) {
        return send(state.riskForceStatus, {
          error: {
            code: `MOCK_${state.riskForceStatus}`,
            message: `Upstream failure with leaked key ${TEST_API_KEY}`,
          },
        });
      }
      const payload = JSON.parse(rawBody) as { tax_code: string };
      return send(200, {
        tax_code: payload.tax_code,
        evaluated_at: "2026-01-15T00:00:00Z",
        entity_profile: {
          entity_kind: "enterprise",
          official_name: "CÔNG TY TNHH MẪU",
          official_address: "Hà Nội",
          tax_department: "Cục Thuế TP Hà Nội",
          tax_status_code: "00",
          tax_status_verbatim: "Đang hoạt động",
          primary_industry: null,
          industries: [],
          provider: "gdt",
          degraded: false,
          fetched_at: "2026-01-15T00:00:00Z",
        },
        overall_status: "no_adverse_record",
        confirmed_signals: [],
        fuzzy_candidates: [],
        official_deep_links: {
          gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn",
          gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn",
          gdt_public_disclosure: "https://gdt.gov.vn",
          moj_secured_transactions: "https://dktructuyen.moj.gov.vn",
          procurement_violators: "https://muasamcong.mpi.gov.vn",
          court_judgments_search: "https://congbobanan.toaan.gov.vn",
        },
        coverage_disclaimers: [],
      });
    }

    if (method === "POST" && url.pathname === "/v1/law/risk/invoice-check") {
      if (state.riskForceStatus !== null) {
        return send(state.riskForceStatus, {
          error: {
            code: `MOCK_${state.riskForceStatus}`,
            message: `Upstream failure with Authorization: Bearer ${TEST_API_KEY}`,
          },
        });
      }
      const payload = JSON.parse(rawBody) as {
        tax_code: string;
        invoice_date: string;
      };
      return send(200, {
        tax_code: payload.tax_code,
        invoice_date: payload.invoice_date,
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: null,
        earliest_subsequent_adverse_notice_date: null,
        triggering_notices: [],
        statutory_citations: [],
        explanatory_dossier_checklist: [],
        warnings: [],
        business_risk_summary: {
          tax_code: payload.tax_code,
          evaluated_at: "2026-01-15T00:00:00Z",
          entity_profile: {
            entity_kind: "enterprise",
            official_name: "CÔNG TY TNHH MẪU",
            official_address: "Hà Nội",
            tax_department: "Cục Thuế TP Hà Nội",
            tax_status_code: "00",
            tax_status_verbatim: "Đang hoạt động",
            primary_industry: null,
            industries: [],
            provider: "gdt",
            degraded: false,
            fetched_at: "2026-01-15T00:00:00Z",
          },
          overall_status: "no_adverse_record",
          confirmed_signals: [],
          fuzzy_candidates: [],
          official_deep_links: {
            gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn",
            gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn",
            gdt_public_disclosure: "https://gdt.gov.vn",
            moj_secured_transactions: "https://dktructuyen.moj.gov.vn",
            procurement_violators: "https://muasamcong.mpi.gov.vn",
            court_judgments_search: "https://congbobanan.toaan.gov.vn",
          },
          coverage_disclaimers: [],
        },
      });
    }

    if (method === "GET" && url.pathname === "/v1/law/hs-codes") {
      return send(200, {
        items: [
          {
            code: "84713020",
            chapter: "84",
            level: 8,
            description_vi: "Máy tính xách tay",
            description_en: "Laptops including notebooks",
            mfn_rate_pct: 0,
            best_fta_regime: "EVFTA",
            best_fta_rate_pct: 0,
            source_url: "https://customs.gov.vn/tariff/84713020",
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
      });
    }

    if (method === "POST" && url.pathname === "/v1/law/hs-codes/calculate") {
      const payload = JSON.parse(rawBody) as {
        hs_code: string;
        cif_value: number;
        currency?: string;
        exchange_rate_vnd?: number;
        regime?: string;
      };
      const currency = payload.currency ?? "VND";
      const cifVnd =
        currency === "USD"
          ? payload.cif_value * (payload.exchange_rate_vnd ?? 25000)
          : payload.cif_value;
      return send(200, {
        hs_code: payload.hs_code,
        regime: payload.regime ?? "MFN",
        currency,
        cif_value: payload.cif_value,
        cif_value_vnd: cifVnd,
        import_duty_rate_pct: payload.regime === "EVFTA" ? 0 : 5,
        import_duty_vnd: payload.regime === "EVFTA" ? 0 : Math.round(cifVnd * 0.05),
        vat_rate_pct: 10,
        vat_vnd: Math.round(cifVnd * 0.1),
        total_tax_vnd: Math.round(cifVnd * (payload.regime === "EVFTA" ? 0.1 : 0.15)),
      });
    }

    if (method === "GET" && url.pathname === "/v1/law/procedures") {
      return send(200, {
        items: [
          {
            id: "proc-1",
            dvcqg_id: "2002043",
            procedure_code: "2.002043",
            slug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
            name: "Đăng ký thành lập công ty cổ phần",
            formality_type: "TTHC",
            state: "active",
            decision_number: "1234/QĐ-BKHĐT",
            decision_date: "2024-01-10",
            publication_date: "2024-01-15",
            promulgating_agency_code: "BKHDT",
            promulgating_agency_name: "Bộ Kế hoạch và Đầu tư",
            executing_agencies: "Sở Kế hoạch và Đầu tư",
            is_ministry: false,
            is_province: true,
            is_ward: false,
            is_other_agency: false,
            is_full_process: true,
            is_non_territorial: false,
            is_offline_only: false,
            categories: ["doanh-nghiep"],
            source_url:
              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
            source_updated_at: "2026-01-10T00:00:00Z",
            legal_basis_count: 2,
            linked_legal_basis_count: 2,
            has_drift_alert: false,
          },
          {
            id: "proc-2",
            dvcqg_id: "2002044",
            procedure_code: "2.002044",
            slug: "2-002044-spoofed",
            name: "Thủ tục URL giả mạo",
            formality_type: "TTHC",
            state: "active",
            decision_number: null,
            decision_date: null,
            publication_date: null,
            promulgating_agency_code: null,
            promulgating_agency_name: null,
            executing_agencies: null,
            is_ministry: true,
            is_province: false,
            is_ward: false,
            is_other_agency: false,
            is_full_process: false,
            is_non_territorial: false,
            is_offline_only: false,
            categories: [],
            source_url: "https://evil.example/phish",
            source_updated_at: null,
            legal_basis_count: 0,
            linked_legal_basis_count: 0,
            has_drift_alert: false,
          },
        ],
        pagination: { page: 1, page_size: 20, total_items: 2, total_pages: 1 },
        filters: {
          q: url.searchParams.get("q"),
          level: url.searchParams.get("level"),
          agency_code: null,
          category: null,
          full_process: null,
        },
      });
    }

    if (method === "GET" && url.pathname.startsWith("/v1/law/procedures/")) {
      const codeOrSlug = decodeURIComponent(url.pathname.slice("/v1/law/procedures/".length));
      const isSpoofed = codeOrSlug === "2.002044";
      return send(200, {
        id: "proc-1",
        dvcqg_id: "2002043",
        procedure_code: isSpoofed ? "2.002044" : "2.002043",
        slug: codeOrSlug,
        name: "Đăng ký thành lập công ty cổ phần",
        formality_type: "TTHC",
        state: "active",
        decision_number: "1234/QĐ-BKHĐT",
        decision_date: "2024-01-10",
        publication_date: "2024-01-15",
        promulgating_agency_code: "BKHDT",
        promulgating_agency_name: "Bộ Kế hoạch và Đầu tư",
        executing_agencies: "Sở Kế hoạch và Đầu tư",
        is_ministry: false,
        is_province: true,
        is_ward: false,
        is_other_agency: false,
        is_full_process: true,
        is_non_territorial: false,
        is_offline_only: false,
        categories: ["doanh-nghiep"],
        source_url: isSpoofed
          ? "http://dichvucong.gov.vn/insecure"
          : "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
        source_updated_at: "2026-01-10T00:00:00Z",
        legal_basis_count: 1,
        linked_legal_basis_count: 1,
        has_drift_alert: false,
        executing_agencies_details: [],
        categories_details: [],
        subject_types: [],
        results: [],
        execution_methods: [],
        execution_steps: [],
        execution_cases: [],
        requirements_and_conditions: null,
        legal_bases: [],
        attachments: [],
        as_of_date: url.searchParams.get("as_of_date") ?? "2026-01-15",
        content_sha256: "abc123",
      });
    }

    return send(404, { error: { code: "NOT_FOUND", message: "Not found" } });
  });
}

describe("sveltekit-app @dos.ai/law starter", () => {
  const upstreamState: MockUpstreamState = {
    hits: [],
    catalogDegraded: false,
    riskForceStatus: null,
  };
  let upstreamServer: Server;
  let upstreamBaseUrl: string;
  let baseConfig: LawAppConfig;

  before(async () => {
    upstreamServer = createMockDosLawUpstream(upstreamState);
    await new Promise<void>((resolve) =>
      upstreamServer.listen(0, "127.0.0.1", resolve)
    );
    const addr = upstreamServer.address() as AddressInfo;
    upstreamBaseUrl = `http://127.0.0.1:${addr.port}/v1/law`;
    baseConfig = {
      apiKey: TEST_API_KEY,
      baseUrl: upstreamBaseUrl,
      webhookSecret: TEST_WEBHOOK_SECRET,
      maxRetries: 0,
    };
  });

  after(async () => {
    await new Promise<void>((resolve) => upstreamServer.close(() => resolve()));
  });

  it("1. validates DOS_LAW_BASE_URL strictly (allows https and loopback http, rejects non-loopback http & credentials)", () => {
    assert.equal(
      validateLawBaseUrl("https://api.dos.ai/v1/law/"),
      "https://api.dos.ai/v1/law"
    );
    assert.equal(
      validateLawBaseUrl("http://127.0.0.1:8787/v1/law"),
      "http://127.0.0.1:8787/v1/law"
    );
    assert.equal(
      validateLawBaseUrl("http://localhost:8787/v1/law"),
      "http://localhost:8787/v1/law"
    );
    assert.equal(
      validateLawBaseUrl("http://[::1]:8787/v1/law"),
      "http://[::1]:8787/v1/law"
    );

    assert.throws(
      () => validateLawBaseUrl("http://api.dos.ai/v1/law"),
      RangeError
    );
    assert.throws(
      () => validateLawBaseUrl("http://localhost.evil.com/v1/law"),
      RangeError
    );
    assert.throws(
      () => validateLawBaseUrl("http://169.254.169.254/latest/meta-data"),
      RangeError
    );
    assert.throws(
      () => validateLawBaseUrl("https://user:pass@api.dos.ai/v1/law"),
      RangeError
    );
    assert.throws(
      () => validateLawBaseUrl("https://api.dos.ai/v1/law?foo=1"),
      RangeError
    );
    assert.throws(
      () => validateLawBaseUrl("https://api.dos.ai/v1/law#frag"),
      RangeError
    );
    assert.throws(() => validateLawBaseUrl("file:///etc/passwd"), RangeError);
  });

  it("2. redacts DOS API keys, Bearer/Basic tokens, and quoted/unquoted Authorization & X-API-Key headers", () => {
    const raw = `Failed with dos_sk_live_abc123456, Authorization: Bearer tok_xyz987, Authorization: Basic dXNlcjpwYXNz, Bearer solo_tok_555, {"x-api-key": "json_secret_val"}`;
    const redacted = redactSecrets(raw);
    assert.ok(!redacted.includes("dos_sk_live_abc123456"));
    assert.ok(!redacted.includes("tok_xyz987"));
    assert.ok(!redacted.includes("dXNlcjpwYXNz"));
    assert.ok(!redacted.includes("solo_tok_555"));
    assert.ok(!redacted.includes("json_secret_val"));
    assert.ok(redacted.includes("[REDACTED_DOS_API_KEY]"));
    assert.ok(redacted.includes("Authorization: [REDACTED]"));
    assert.ok(redacted.includes("Bearer [REDACTED]"));
    assert.ok(redacted.includes("x-api-key: [REDACTED]"));
  });

  it("3. GET /api/law/search returns EvidencePack citations with VBHN detection", async () => {
    const res = await handleLawRequest(
      new Request(
        "http://127.0.0.1:5173/api/law/search?q=h%C3%B3a%20%C4%91%C6%A1n&domain=tax&as_of=2026-01-01"
      ),
      baseConfig
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    const body = (await res.json()) as {
      confidence: string;
      citations: Array<{ doc_number: string; is_vbhn: boolean }>;
    };
    assert.equal(body.confidence, "high");
    assert.equal(body.citations.length, 2);
    assert.equal(body.citations[0]?.is_vbhn, false);
    assert.equal(body.citations[1]?.is_vbhn, true);
  });

  it("4. GET /api/law/catalog rejects trimmed q > 160 chars with HTTP 400 BEFORE any upstream HTTP call", async () => {
    const hitsBefore = upstreamState.hits.length;
    const longQ = "a".repeat(161);
    const res = await handleLawRequest(
      new Request(
        `http://127.0.0.1:5173/api/law/catalog?q=${encodeURIComponent(longQ)}`
      ),
      baseConfig
    );
    assert.equal(res.status, 400);
    assert.equal(
      upstreamState.hits.length,
      hitsBefore,
      "Must not call upstream DOS Legal API when trimmed q > 160"
    );
    const body = (await res.json()) as { error: { code: string } };
    assert.equal(body.error.code, "INVALID_CATALOG_QUERY");
  });

  it("5. GET /api/law/catalog sets Cache-Control: no-store and warning when degraded === true", async () => {
    upstreamState.catalogDegraded = false;
    const normalRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/catalog?q=thu%E1%BA%BF&limit=5&offset=0"),
      baseConfig
    );
    assert.equal(normalRes.status, 200);
    assert.equal(normalRes.headers.get("cache-control"), "private, max-age=60");

    upstreamState.catalogDegraded = true;
    try {
      const degradedRes = await handleLawRequest(
        new Request("http://127.0.0.1:5173/api/law/catalog?q=thu%E1%BA%BF"),
        baseConfig
      );
      assert.equal(degradedRes.status, 200);
      assert.equal(degradedRes.headers.get("cache-control"), "no-store");
      const body = (await degradedRes.json()) as {
        degraded?: boolean;
        warning?: string;
        items: Array<{ is_vbhn: boolean }>;
      };
      assert.equal(body.degraded, true);
      assert.ok(typeof body.warning === "string" && body.warning.length > 0);
      assert.equal(body.items[0]?.is_vbhn, true);
    } finally {
      upstreamState.catalogDegraded = false;
    }
  });

  it("6. GET /api/law/effectiveness validates canonical URI and attaches VBHN editorial badge", async () => {
    const badRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/effectiveness?uri=not-a-uri"),
      baseConfig
    );
    assert.equal(badRes.status, 400);

    const vbhnRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:5173/api/law/effectiveness?uri=vn/vbhn/2024/10-vbhn-vpqh&as_of=2026-01-01"
      ),
      baseConfig
    );
    assert.equal(vbhnRes.status, 200);
    const body = (await vbhnRes.json()) as {
      is_vbhn: boolean;
      editorial_badge: { kind: string; label: string } | null;
      effectiveness_status: string;
    };
    assert.equal(body.effectiveness_status, "effective");
    assert.equal(body.is_vbhn, true);
    assert.equal(body.editorial_badge?.kind, "vbhn");

    const stdRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:5173/api/law/effectiveness?uri=vn/nd/2020/123-nd-cp&as_of=2026-01-01"
      ),
      baseConfig
    );
    assert.equal(stdRes.status, 200);
    const stdBody = (await stdRes.json()) as {
      is_vbhn: boolean;
      editorial_badge: unknown;
    };
    assert.equal(stdBody.is_vbhn, false);
    assert.equal(stdBody.editorial_badge, null);
  });

  it("7. GET /api/law/templates & GET /api/law/templates/:id support docx filter, detail, and .docx export", async () => {
    const listRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:5173/api/law/templates?q=lao+%C4%91%E1%BB%99ng&category=lao-dong&docx=true"
      ),
      baseConfig
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      items: Array<{ id: string; docx_export_url: string | null }>;
    };
    assert.equal(listBody.items.length, 1);
    assert.equal(listBody.items[0]?.id, "curated:hop-dong-lao-dong-co-thoi-han");
    assert.equal(
      listBody.items[0]?.docx_export_url,
      "/api/law/templates/curated%3Ahop-dong-lao-dong-co-thoi-han?docx=1"
    );

    const detailRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:5173/api/law/templates/curated%3Ahop-dong-lao-dong-co-thoi-han"
      ),
      baseConfig
    );
    assert.equal(detailRes.status, 200);
    const detailBody = (await detailRes.json()) as {
      id: string;
      docx_export_url: string;
    };
    assert.equal(detailBody.id, "curated:hop-dong-lao-dong-co-thoi-han");
    assert.ok(detailBody.docx_export_url.includes("?docx=1"));

    const docxRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:5173/api/law/templates/curated%3Ahop-dong-lao-dong-co-thoi-han?docx=1"
      ),
      baseConfig
    );
    assert.equal(docxRes.status, 200);
    assert.equal(
      docxRes.headers.get("content-type"),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    assert.equal(
      docxRes.headers.get("content-disposition"),
      'attachment; filename="hop-dong-lao-dong.docx"'
    );
    const bytes = new Uint8Array(await docxRes.arrayBuffer());
    assert.equal(bytes[0], 0x50); // 'P'
    assert.equal(bytes[1], 0x4b); // 'K'
  });

  it("8. POST /api/law/risk handles business & invoice risk and cleanly maps 401/402/503 without leaking secrets", async () => {
    const bizRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/risk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tax_code: "0101234567" }),
      }),
      baseConfig
    );
    assert.equal(bizRes.status, 200);
    const bizBody = (await bizRes.json()) as {
      mode: string;
      result: { overall_status: string };
    };
    assert.equal(bizBody.mode, "business_risk");
    assert.equal(bizBody.result.overall_status, "no_adverse_record");

    const invRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/risk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tax_code: "0101234567",
          invoice_date: "2026-01-15",
          invoice_amount_vnd: 25_000_000,
          invoice_type: "vat_einvoice",
        }),
      }),
      baseConfig
    );
    assert.equal(invRes.status, 200);
    const invBody = (await invRes.json()) as {
      mode: string;
      result: { temporal_verdict: string };
    };
    assert.equal(invBody.mode, "invoice_vendor_risk");
    assert.equal(
      invBody.result.temporal_verdict,
      "no_notice_recorded_verify_directly"
    );

    for (const forcedStatus of [401, 402, 503]) {
      upstreamState.riskForceStatus = forcedStatus;
      try {
        const errRes = await handleLawRequest(
          new Request("http://127.0.0.1:5173/api/law/risk", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tax_code: "0101234567" }),
          }),
          baseConfig
        );
        assert.equal(errRes.status, forcedStatus);
        const rawErrText = await errRes.text();
        assert.ok(
          !rawErrText.includes(TEST_API_KEY),
          `Status ${forcedStatus} response must never leak DOS_API_KEY`
        );
      } finally {
        upstreamState.riskForceStatus = null;
      }
    }
  });

  it("9. POST /api/law/webhooks/legal-watch verifies HMAC-SHA256, rejects invalid/stale (401) & >1 MiB (413), and deduplicates replays (200)", async () => {
    const sdk = await loadDosLawSdk();
    const replayCache = new WebhookReplayCache({ maxEntries: 100, ttlMs: 60_000 });
    const receivedEvents: string[] = [];
    const nowSec = 1_760_000_000;

    const webhookConfig: LawAppConfig = {
      ...baseConfig,
      replayCache,
      webhookNowSeconds: nowSec,
      onWebhookEvent: (event, meta) => {
        receivedEvents.push(`${meta.deliveryId}:${event.event_type}`);
      },
    };

    const payload = JSON.stringify({
      delivery_id: "11111111-2222-4333-8444-555555555555",
      event_type: "legal.document.amended",
      occurred_at: "2026-01-15T00:00:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
    });

    const signed = sdk.signWebhookPayload({
      secret: TEST_WEBHOOK_SECRET,
      rawBody: payload,
      timestampSec: nowSec,
      deliveryId: "11111111-2222-4333-8444-555555555555",
    });

    // Valid delivery
    const okRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...signed.headers,
        },
        body: payload,
      }),
      webhookConfig
    );
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as {
      ok: boolean;
      duplicate: boolean;
      processed: boolean;
    };
    assert.deepEqual(
      { ok: okBody.ok, duplicate: okBody.duplicate, processed: okBody.processed },
      { ok: true, duplicate: false, processed: true }
    );
    assert.equal(receivedEvents.length, 1);

    // Duplicate replay -> idempotent 200 { ok: true, duplicate: true, processed: false }
    const dupRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...signed.headers,
        },
        body: payload,
      }),
      webhookConfig
    );
    assert.equal(dupRes.status, 200);
    const dupBody = (await dupRes.json()) as {
      ok: boolean;
      duplicate: boolean;
      processed: boolean;
    };
    assert.deepEqual(
      {
        ok: dupBody.ok,
        duplicate: dupBody.duplicate,
        processed: dupBody.processed,
      },
      { ok: true, duplicate: true, processed: false }
    );
    assert.equal(receivedEvents.length, 1, "Duplicate must not re-run handler");

    // Invalid signature -> 401
    const badSigRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...signed.headers,
          "X-DOS-Legal-Signature": `v1=${"0".repeat(64)}`,
        },
        body: payload,
      }),
      webhookConfig
    );
    assert.equal(badSigRes.status, 401);

    // Stale timestamp (>5 min) -> 401
    const staleSigned = sdk.signWebhookPayload({
      secret: TEST_WEBHOOK_SECRET,
      rawBody: payload,
      timestampSec: nowSec - 600,
      deliveryId: "22222222-2222-4333-8444-555555555555",
    });
    const staleRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...staleSigned.headers,
        },
        body: payload,
      }),
      webhookConfig
    );
    assert.equal(staleRes.status, 401);

    // Oversized body (> 1 MiB) -> 413
    const oversizedBody = "x".repeat(1024 * 1024 + 16);
    const largeRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...signed.headers,
        },
        body: oversizedBody,
      }),
      webhookConfig
    );
    assert.equal(largeRes.status, 413);
  });

  it("10. GET / HTML UI escapes XSS payloads, renders VBHN badge & degraded banner, and sets security headers", async () => {
    const xssPayload = `<script>alert("xss")</script>'&`;
    assert.equal(
      escapeHtml(xssPayload),
      "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;&#39;&amp;"
    );

    const rendered = renderHomePage({
      query: xssPayload,
      degraded: true,
      citations: [
        {
          docNumber: "10/VBHN-VPQH",
          nodeUri: "vn/vbhn/2024/10-vbhn-vpqh/art-1",
          excerpt: `<img src=x onerror=alert(1)>`,
          isVbhn: true,
        },
      ],
    });
    assert.ok(!rendered.includes("<script>alert"));
    assert.ok(!rendered.includes("<img src=x"));
    assert.ok(rendered.includes("VBHN · Editorial Consolidated Text"));
    assert.ok(rendered.includes("banner-degraded"));

    const homeRes = await handleLawRequest(
      new Request(
        `http://127.0.0.1:5173/?q=${encodeURIComponent(xssPayload)}&degraded=1`
      ),
      baseConfig
    );
    assert.equal(homeRes.status, 200);
    assert.equal(homeRes.headers.get("x-content-type-options"), "nosniff");
    assert.ok(
      homeRes.headers
        .get("content-security-policy")
        ?.includes("default-src 'self'")
    );
    assert.equal(homeRes.headers.get("cache-control"), "no-store");
    const html = await homeRes.text();
    assert.ok(!html.includes("<script>alert"));
    assert.ok(!html.includes(TEST_API_KEY));
  });

  it("11. Preview Node HTTP server serves GET / and proxies /api/law/search end-to-end", async () => {
    const preview = createPreviewServer(baseConfig);
    await new Promise<void>((resolve) => preview.listen(0, "127.0.0.1", resolve));
    try {
      const addr = preview.address() as AddressInfo;
      const res = await fetch(
        `http://127.0.0.1:${addr.port}/api/law/search?q=hoa+don`
      );
      assert.equal(res.status, 200);
      const body = (await res.json()) as { confidence: string };
      assert.equal(body.confidence, "high");
    } finally {
      await new Promise<void>((resolve) => preview.close(() => resolve()));
    }
  });

  it("12. GET /api/law/hs-codes & POST /api/law/hs-codes/calculate enforce pre-HTTP validation and EN/VI disclaimers", async () => {
    const hitsBefore = upstreamState.hits.length;
    const badChapter = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/hs-codes?chapter=9X"),
      baseConfig
    );
    assert.equal(badChapter.status, 400);
    assert.equal(upstreamState.hits.length, hitsBefore);

    const badRegime = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/hs-codes?regime=BOGUS"),
      baseConfig
    );
    assert.equal(badRegime.status, 400);
    assert.equal(upstreamState.hits.length, hitsBefore);

    const badCalcHs = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/hs-codes/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hs_code: "1", cif_value: 500000 }),
      }),
      baseConfig
    );
    assert.equal(badCalcHs.status, 400);
    assert.equal(upstreamState.hits.length, hitsBefore);

    const badCalcUsd = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/hs-codes/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hs_code: "84713020", cif_value: 500, currency: "USD" }),
      }),
      baseConfig
    );
    assert.equal(badCalcUsd.status, 400);
    assert.equal(upstreamState.hits.length, hitsBefore);

    const searchRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/hs-codes?q=laptop&chapter=84&regime=EVFTA"),
      baseConfig
    );
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.headers.get("x-content-type-options"), "nosniff");
    const searchJson = (await searchRes.json()) as {
      items: Array<{ code: string }>;
      disclaimer: { en: string; vi: string };
    };
    assert.equal(searchJson.items[0]?.code, "84713020");
    assert.match(searchJson.disclaimer.en, /not constitute legal/i);
    assert.match(searchJson.disclaimer.vi, /KHÔNG phải tư vấn pháp lý/i);

    const calcRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/hs-codes/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hs_code: "8471.30.20",
          cif_value: 1000,
          currency: "USD",
          exchange_rate_vnd: 25400,
          regime: "EVFTA",
        }),
      }),
      baseConfig
    );
    assert.equal(calcRes.status, 200);
    assert.equal(calcRes.headers.get("cache-control"), "no-store");
    const calcJson = (await calcRes.json()) as {
      hs_code: string;
      cif_value_vnd: number;
      disclaimer: { en: string; vi: string };
    };
    assert.equal(calcJson.hs_code, "84713020");
    assert.equal(calcJson.cif_value_vnd, 25400000);
    assert.match(calcJson.disclaimer.en, /professional advice/i);
    assert.match(calcJson.disclaimer.vi, /tư vấn chuyên môn/i);
  });

  it("13. GET /api/law/procedures & /:codeOrSlug validate ProcedureCodeOrSlug pre-HTTP, enforce https://dichvucong.gov.vn/ allowlist, and include EN/VI disclaimers", async () => {
    const hitsBefore = upstreamState.hits.length;
    const traversal = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/procedures/..%2Fetc%2Fpasswd"),
      baseConfig
    );
    assert.equal(traversal.status, 400);
    assert.equal(upstreamState.hits.length, hitsBefore);

    const listRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/procedures?q=cong+ty&level=province"),
      baseConfig
    );
    assert.equal(listRes.status, 200);
    assert.equal(listRes.headers.get("x-content-type-options"), "nosniff");
    const listJson = (await listRes.json()) as {
      items: Array<{ source_url: string | null; dvcqg_url_verified: boolean }>;
      disclaimer: { en: string; vi: string };
    };
    assert.ok(listJson.items[0]?.source_url?.startsWith("https://dichvucong.gov.vn/"));
    assert.equal(listJson.items[0]?.dvcqg_url_verified, true);
    assert.equal(listJson.items[1]?.source_url, null);
    assert.equal(listJson.items[1]?.dvcqg_url_verified, false);
    assert.match(listJson.disclaimer.en, /https:\/\/dichvucong\.gov\.vn\//);
    assert.match(listJson.disclaimer.vi, /https:\/\/dichvucong\.gov\.vn\//);

    const detailRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/procedures/2.002043"),
      baseConfig
    );
    assert.equal(detailRes.status, 200);
    const detailJson = (await detailRes.json()) as {
      procedure_code: string;
      source_url: string | null;
      dvcqg_url_verified: boolean;
      disclaimer: { en: string; vi: string };
    };
    assert.equal(detailJson.procedure_code, "2.002043");
    assert.equal(detailJson.dvcqg_url_verified, true);
    assert.match(detailJson.disclaimer.en, /not constitute legal/i);

    const spoofedRes = await handleLawRequest(
      new Request("http://127.0.0.1:5173/api/law/procedures/2.002044"),
      baseConfig
    );
    assert.equal(spoofedRes.status, 200);
    const spoofedJson = (await spoofedRes.json()) as {
      source_url: string | null;
      dvcqg_url_verified: boolean;
    };
    assert.equal(spoofedJson.source_url, null);
    assert.equal(spoofedJson.dvcqg_url_verified, false);
  });
});
