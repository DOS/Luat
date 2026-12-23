import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { handleLawRequest, type LawAppConfig } from "../src/handlers.ts";
import { createPreviewServer } from "../src/preview-server.ts";
import {
  loadDosLawSdk,
  MAX_WEBHOOK_BODY_BYTES,
  redactSecrets,
  validateLawBaseUrl,
} from "../src/sdk.ts";
import { escapeHtml, renderHomePage } from "../src/ui.ts";
import { WebhookReplayCache } from "../src/webhook.ts";

const TEST_API_KEY = "dos_sk_test_example_key_1234567890";
const TEST_WEBHOOK_SECRET = "whsec_test_secret_at_least_16_chars";

interface MockUpstreamState {
  hits: number;
  lastPath: string | null;
  lastAuth: string | null;
  catalogDegraded: boolean;
  riskForceStatus: number | null;
}

function readNodeBody(req: import("node:http").IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

describe("nuxt-dos-law-app integration suite", () => {
  let mockServer: Server;
  let mockBaseUrl: string;
  let previewServer: Server;
  let previewBaseUrl: string;

  const state: MockUpstreamState = {
    hits: 0,
    lastPath: null,
    lastAuth: null,
    catalogDegraded: false,
    riskForceStatus: null,
  };

  function makeConfig(overrides?: Partial<LawAppConfig>): LawAppConfig {
    return {
      apiKey: TEST_API_KEY,
      baseUrl: mockBaseUrl,
      webhookSecret: TEST_WEBHOOK_SECRET,
      replayCache: new WebhookReplayCache(),
      ...overrides,
    };
  }

  before(async () => {
    mockServer = createServer((req, res) => {
      void (async () => {
        state.hits += 1;
        state.lastPath = req.url ?? "/";
        state.lastAuth = req.headers.authorization ?? null;

        const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
        const pathname = parsedUrl.pathname;

        const sendJson = (status: number, body: unknown) => {
          res.writeHead(status, {
            "content-type": "application/json; charset=utf-8",
          });
          res.end(JSON.stringify(body));
        };

        // 1. POST /v1/law/search
        if (req.method === "POST" && pathname === "/v1/law/search") {
          const raw = await readNodeBody(req);
          const payload = JSON.parse(raw) as { query?: string; as_of_date?: string };
          return sendJson(200, {
            query_as_of_date: payload.as_of_date ?? "2026-01-01",
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                node_uri: "vn/nd/2020/123-nd-cp/art-10",
                version_id: "ver-123",
                doc_number: "123/2020/NĐ-CP",
                quality_tier: "gold",
                effectiveness_at_date: "effective",
                valid_range: ["2022-07-01", null],
                excerpt: `Quy định về ${payload.query ?? "hóa đơn điện tử"}`,
                official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
                related_modifications: [],
                title: "Nghị định 123/2020/NĐ-CP",
              },
              {
                node_uri: "vn/vbhn/2023/12-vbhn-vpqh/art-5",
                version_id: "ver-vbhn",
                doc_number: "12/VBHN-VPQH",
                quality_tier: "silver",
                effectiveness_at_date: "effective",
                valid_range: ["2023-06-01", null],
                excerpt: "Văn bản hợp nhất tham khảo",
                official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
                related_modifications: [],
                title: "Văn bản hợp nhất 12/VBHN-VPQH",
              },
            ],
            wiki_context: [],
            warnings: [],
          });
        }

        // 2. GET /v1/law/catalog
        if (req.method === "GET" && pathname === "/v1/law/catalog") {
          const page = Number(parsedUrl.searchParams.get("page") ?? "1");
          const limit = Number(parsedUrl.searchParams.get("limit") ?? "20");
          return sendJson(200, {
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
                domains: ["tax"],
                effectiveness_status: "effective",
                official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
                quality_tier: "gold",
              },
            ],
            pagination: {
              page,
              limit,
              total_items: 1,
              total_pages: 1,
            },
            facets: {
              total_documents: 1,
              counts_by_domain: [{ key: "tax", label: "Thuế", count: 1 }],
              counts_by_doc_type: [{ key: "nd", label: "Nghị định", count: 1 }],
            },
            as_of_date: "2026-01-01",
            degraded: state.catalogDegraded,
          });
        }

        // 3. POST /v1/law/effectiveness
        if (req.method === "POST" && pathname === "/v1/law/effectiveness") {
          const raw = await readNodeBody(req);
          const payload = JSON.parse(raw) as {
            doc_uri_or_node_uri: string;
            as_of_date: string;
          };
          return sendJson(200, {
            uri: payload.doc_uri_or_node_uri,
            as_of_date: payload.as_of_date,
            effectiveness_status: "effective",
            valid_range: ["2022-07-01", null],
            modifying_edges: [],
            warnings: [],
          });
        }

        // 4a. GET /v1/law/templates
        if (req.method === "GET" && pathname === "/v1/law/templates") {
          return sendJson(200, {
            items: [
              {
                id: "curated:hop-dong-lao-dong-xac-dinh-thoi-han",
                title: "Hợp đồng lao động xác định thời hạn",
                form_code: null,
                source_type: "curated_contract",
                domain: "labor",
                issuing_body: null,
                legal_basis_doc_uri: "vn/bl/2019/45-2019-qh14",
                legal_basis_doc_number: "45/2019/QH14",
                effectiveness_status: "valid",
                download_url: null,
                file_type: "docx",
                reader_node_uri: null,
                procedure_code: null,
                category: "lao-dong-nhan-su",
                docx_download_path:
                  "/v1/law/templates/curated:hop-dong-lao-dong-xac-dinh-thoi-han/docx",
                updated_at: "2026-01-01T00:00:00Z",
              },
              {
                id: "proc:1.000123",
                title: "Tờ khai đăng ký thuế (PDF)",
                form_code: "01-ĐK-TCT",
                source_type: "procedure_attachment",
                domain: "tax",
                issuing_body: "Bộ Tài chính",
                legal_basis_doc_uri: "vn/tt/2020/105-2020-tt-btc",
                legal_basis_doc_number: "105/2020/TT-BTC",
                effectiveness_status: "valid",
                download_url: "https://dichvucong.gov.vn/form.pdf",
                file_type: "pdf",
                reader_node_uri: null,
                procedure_code: "1.000123",
                docx_download_path: null,
                updated_at: "2026-01-01T00:00:00Z",
              },
            ],
            pagination: {
              page: 1,
              limit: 20,
              total_items: 2,
              total_pages: 1,
            },
            as_of_date: "2026-01-01",
            filters: {
              q: parsedUrl.searchParams.get("q"),
              domain: parsedUrl.searchParams.get("domain"),
              source_type: "all",
              status: "all",
            },
            available_domains: ["labor", "tax"],
          });
        }

        // 4b. GET /v1/law/templates/:id/docx
        if (
          req.method === "GET" &&
          pathname ===
            "/v1/law/templates/curated%3Ahop-dong-lao-dong-xac-dinh-thoi-han/docx"
        ) {
          res.writeHead(200, {
            "content-type":
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "content-disposition":
              'attachment; filename="hop-dong-lao-dong.docx"',
          });
          res.end(Buffer.from("PK\x03\x04mock-docx-bytes", "binary"));
          return;
        }

        // 4c. GET /v1/law/templates/:id
        if (
          req.method === "GET" &&
          pathname ===
            "/v1/law/templates/curated%3Ahop-dong-lao-dong-xac-dinh-thoi-han"
        ) {
          return sendJson(200, {
            id: "curated:hop-dong-lao-dong-xac-dinh-thoi-han",
            title: "Hợp đồng lao động xác định thời hạn",
            form_code: null,
            source_type: "curated_contract",
            domain: "labor",
            issuing_body: null,
            legal_basis_doc_uri: "vn/bl/2019/45-2019-qh14",
            legal_basis_doc_number: "45/2019/QH14",
            effectiveness_status: "valid",
            download_url: null,
            file_type: "docx",
            reader_node_uri: null,
            procedure_code: null,
            docx_download_path:
              "/v1/law/templates/curated:hop-dong-lao-dong-xac-dinh-thoi-han/docx",
            updated_at: "2026-01-01T00:00:00Z",
            as_of_date: "2026-01-01",
            file_name: "hop-dong-lao-dong.docx",
            component_name: null,
            preview_text: "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM...",
            legal_bases: [],
            source_url: null,
          });
        }

        // 5a. POST /v1/law/risk/lookup
        if (req.method === "POST" && pathname === "/v1/law/risk/lookup") {
          if (state.riskForceStatus !== null) {
            return sendJson(state.riskForceStatus, {
              error: {
                code: `FORCED_${state.riskForceStatus}`,
                message: `Upstream failure with leaked key ${TEST_API_KEY} and Authorization: Bearer secret_token_xyz`,
              },
            });
          }
          const raw = await readNodeBody(req);
          const payload = JSON.parse(raw) as { tax_code: string };
          return sendJson(200, {
            tax_code: payload.tax_code,
            evaluated_at: "2026-01-01T00:00:00Z",
            entity_profile: {
              entity_kind: "enterprise",
              official_name: "CÔNG TY TNHH MẪU",
              official_address: "Hà Nội",
              tax_department: "Cục Thuế TP Hà Nội",
              tax_status_code: "00",
              tax_status_verbatim: "Đang hoạt động",
              primary_industry: null,
              industries: [],
              provider: "casso_idkit",
              degraded: false,
              fetched_at: "2026-01-01T00:00:00Z",
            },
            overall_status: "no_adverse_record",
            confirmed_signals: [],
            fuzzy_candidates: [],
            official_deep_links: {
              gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/",
              gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
              gdt_public_disclosure: "https://gdt.gov.vn/",
              moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
              procurement_violators: "https://muasamcong.mpi.gov.vn/",
              court_judgments_search: "https://congbobanan.toaan.gov.vn/",
            },
            coverage_disclaimers: [],
          });
        }

        // 5b. POST /v1/law/risk/invoice-check
        if (
          req.method === "POST" &&
          pathname === "/v1/law/risk/invoice-check"
        ) {
          const raw = await readNodeBody(req);
          const payload = JSON.parse(raw) as {
            tax_code: string;
            invoice_date: string;
          };
          return sendJson(200, {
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
              evaluated_at: "2026-01-01T00:00:00Z",
              entity_profile: {
                entity_kind: "enterprise",
                official_name: "CÔNG TY TNHH MẪU",
                official_address: "Hà Nội",
                tax_department: "Cục Thuế TP Hà Nội",
                tax_status_code: "00",
                tax_status_verbatim: "Đang hoạt động",
                primary_industry: null,
                industries: [],
                provider: "casso_idkit",
                degraded: false,
                fetched_at: "2026-01-01T00:00:00Z",
              },
              overall_status: "no_adverse_record",
              confirmed_signals: [],
              fuzzy_candidates: [],
              official_deep_links: {
                gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/",
                gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
                gdt_public_disclosure: "https://gdt.gov.vn/",
                moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
                procurement_violators: "https://muasamcong.mpi.gov.vn/",
                court_judgments_search: "https://congbobanan.toaan.gov.vn/",
              },
              coverage_disclaimers: [],
            },
          });
        }

        // 7. GET /v1/law/hs-codes
        if (req.method === "GET" && pathname === "/v1/law/hs-codes") {
          return sendJson(200, {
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

        // 8. POST /v1/law/hs-codes/calculate
        if (req.method === "POST" && pathname === "/v1/law/hs-codes/calculate") {
          const rawBody = await readNodeBody(req);
          const parsed = JSON.parse(rawBody) as {
            hs_code: string;
            cif_value: number;
            currency?: string;
            exchange_rate_vnd?: number;
            regime?: string;
          };
          const currency = parsed.currency ?? "VND";
          const cifVnd =
            currency === "USD"
              ? parsed.cif_value * (parsed.exchange_rate_vnd ?? 25000)
              : parsed.cif_value;
          return sendJson(200, {
            hs_code: parsed.hs_code,
            regime: parsed.regime ?? "MFN",
            currency,
            cif_value: parsed.cif_value,
            cif_value_vnd: cifVnd,
            import_duty_rate_pct: parsed.regime === "EVFTA" ? 0 : 5,
            import_duty_vnd: parsed.regime === "EVFTA" ? 0 : Math.round(cifVnd * 0.05),
            vat_rate_pct: 10,
            vat_vnd: Math.round(cifVnd * 0.1),
            total_tax_vnd: Math.round(cifVnd * (parsed.regime === "EVFTA" ? 0.1 : 0.15)),
          });
        }

        // 9. GET /v1/law/procedures
        if (req.method === "GET" && pathname === "/v1/law/procedures") {
          return sendJson(200, {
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
                slug: "2-002044-spoofed-url",
                name: "Thủ tục URL không hợp lệ",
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
                source_url: "https://evil.example/fake",
                source_updated_at: null,
                legal_basis_count: 0,
                linked_legal_basis_count: 0,
                has_drift_alert: false,
              },
            ],
            pagination: { page: 1, page_size: 20, total_items: 2, total_pages: 1 },
            filters: {
              q: parsedUrl.searchParams.get("q"),
              level: parsedUrl.searchParams.get("level"),
              agency_code: null,
              category: null,
              full_process: null,
            },
          });
        }

        // 10. GET /v1/law/procedures/:codeOrSlug
        if (req.method === "GET" && pathname.startsWith("/v1/law/procedures/")) {
          const codeOrSlug = decodeURIComponent(pathname.slice("/v1/law/procedures/".length));
          const isSpoofed = codeOrSlug === "2.002044";
          return sendJson(200, {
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
            as_of_date: parsedUrl.searchParams.get("as_of_date") ?? "2026-01-15",
            content_sha256: "abc123",
          });
        }

        return sendJson(404, { error: { code: "NOT_FOUND", message: "Not found" } });
      })();
    });

    await new Promise<void>((resolve) => {
      mockServer.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = mockServer.address();
    assert(addr && typeof addr === "object");
    mockBaseUrl = `http://127.0.0.1:${addr.port}/v1/law`;

    previewServer = createPreviewServer(makeConfig());
    await new Promise<void>((resolve) => {
      previewServer.listen(0, "127.0.0.1", () => resolve());
    });
    const pAddr = previewServer.address();
    assert(pAddr && typeof pAddr === "object");
    previewBaseUrl = `http://127.0.0.1:${pAddr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => previewServer.close(() => resolve()));
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  });

  it("1. GET /api/law/search returns EvidencePack citations with VBHN flags and rejects missing q", async () => {
    const missingRes = await handleLawRequest(
      new Request("http://127.0.0.1/api/law/search"),
      makeConfig()
    );
    assert.equal(missingRes.status, 400);

    const res = await handleLawRequest(
      new Request(
        "http://127.0.0.1/api/law/search?q=h%C3%B3a+%C4%91%C6%A1n&domain=tax&as_of=2026-01-01"
      ),
      makeConfig()
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    const body = (await res.json()) as {
      confidence: string;
      evidence: Array<{ doc_number: string; is_consolidated_vbhn: boolean }>;
    };
    assert.equal(body.confidence, "high");
    assert.equal(body.evidence.length, 2);
    assert.equal(body.evidence[0]?.is_consolidated_vbhn, false);
    assert.equal(body.evidence[1]?.is_consolidated_vbhn, true);
    assert.equal(state.lastAuth, `Bearer ${TEST_API_KEY}`);
  });

  it("2. GET /api/law/catalog rejects trimmed q > 160 chars with 400 BEFORE any upstream HTTP call", async () => {
    const hitsBefore = state.hits;
    const tooLongQ = "a".repeat(161);
    const res = await handleLawRequest(
      new Request(
        `http://127.0.0.1/api/law/catalog?q=${encodeURIComponent(`   ${tooLongQ}   `)}`
      ),
      makeConfig()
    );
    assert.equal(res.status, 400);
    assert.equal(state.hits, hitsBefore, "Must not make any upstream HTTP call");
    const body = (await res.json()) as { error: { code: string } };
    assert.equal(body.error.code, "CATALOG_QUERY_TOO_LONG");
  });

  it("3. GET /api/law/catalog sets Cache-Control: no-store and warning when degraded is true", async () => {
    state.catalogDegraded = true;
    try {
      const res = await handleLawRequest(
        new Request("http://127.0.0.1/api/law/catalog?q=thu%E1%BA%BF&limit=10&offset=20"),
        makeConfig()
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const body = (await res.json()) as {
        degraded?: boolean;
        warning?: string;
        pagination: { page: number; limit: number };
      };
      assert.equal(body.degraded, true);
      assert.ok(body.warning && body.warning.length > 0);
      assert.equal(body.pagination.page, 3);
      assert.equal(body.pagination.limit, 10);
    } finally {
      state.catalogDegraded = false;
    }
  });

  it("4. GET /api/law/effectiveness validates canonical URI pre-HTTP and returns VBHN editorial badge", async () => {
    const hitsBefore = state.hits;
    const badRes = await handleLawRequest(
      new Request("http://127.0.0.1/api/law/effectiveness?uri=../etc/passwd"),
      makeConfig()
    );
    assert.equal(badRes.status, 400);
    assert.equal(state.hits, hitsBefore);

    const normalRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1/api/law/effectiveness?uri=vn/nd/2020/123-nd-cp/art-10&as_of=2026-01-01"
      ),
      makeConfig()
    );
    assert.equal(normalRes.status, 200);
    const normalBody = (await normalRes.json()) as {
      is_consolidated_vbhn: boolean;
      vbhn_editorial_badge: { is_vbhn: boolean };
    };
    assert.equal(normalBody.is_consolidated_vbhn, false);
    assert.equal(normalBody.vbhn_editorial_badge.is_vbhn, false);

    const vbhnRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1/api/law/effectiveness?uri=vn/vbhn/2023/12-vbhn-vpqh&as_of=2026-01-01"
      ),
      makeConfig()
    );
    assert.equal(vbhnRes.status, 200);
    const vbhnBody = (await vbhnRes.json()) as {
      is_consolidated_vbhn: boolean;
      vbhn_editorial_badge: { is_vbhn: boolean; label?: string };
    };
    assert.equal(vbhnBody.is_consolidated_vbhn, true);
    assert.equal(vbhnBody.vbhn_editorial_badge.is_vbhn, true);
    assert.match(vbhnBody.vbhn_editorial_badge.label ?? "", /VBHN/);
  });

  it("5. GET /api/law/templates, :id, and :id/docx support filtering and server-proxied .docx export", async () => {
    const listRes = await handleLawRequest(
      new Request("http://127.0.0.1/api/law/templates?docx=true"),
      makeConfig()
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      items: Array<{ id: string; docx_export_url: string | null }>;
    };
    assert.equal(listBody.items.length, 1);
    assert.equal(
      listBody.items[0]?.docx_export_url,
      "/api/law/templates/curated%3Ahop-dong-lao-dong-xac-dinh-thoi-han/docx"
    );

    const detailRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1/api/law/templates/curated%3Ahop-dong-lao-dong-xac-dinh-thoi-han"
      ),
      makeConfig()
    );
    assert.equal(detailRes.status, 200);
    const detailBody = (await detailRes.json()) as {
      id: string;
      docx_export_url: string | null;
    };
    assert.equal(
      detailBody.id,
      "curated:hop-dong-lao-dong-xac-dinh-thoi-han"
    );
    assert.ok(detailBody.docx_export_url?.endsWith("/docx"));

    const docxRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1/api/law/templates/curated%3Ahop-dong-lao-dong-xac-dinh-thoi-han/docx"
      ),
      makeConfig()
    );
    assert.equal(docxRes.status, 200);
    assert.equal(docxRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(docxRes.headers.get("cache-control"), "no-store");
    assert.match(
      docxRes.headers.get("content-disposition") ?? "",
      /hop-dong-lao-dong\.docx/
    );
    const bytes = new Uint8Array(await docxRes.arrayBuffer());
    assert.ok(bytes.byteLength > 0);
  });

  it("6. POST /api/law/risk handles business risk, invoice vendor risk, and clean 401/402/503 without leaking secrets", async () => {
    const bizRes = await handleLawRequest(
      new Request("http://127.0.0.1/api/law/risk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tax_code: "0101234567" }),
      }),
      makeConfig()
    );
    assert.equal(bizRes.status, 200);
    assert.equal(bizRes.headers.get("cache-control"), "no-store");
    const bizBody = (await bizRes.json()) as { overall_status: string };
    assert.equal(bizBody.overall_status, "no_adverse_record");

    const invRes = await handleLawRequest(
      new Request("http://127.0.0.1/api/law/risk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tax_code: "0101234567",
          invoice_date: "2026-01-15",
          invoice_amount_vnd: 25_000_000,
        }),
      }),
      makeConfig()
    );
    assert.equal(invRes.status, 200);
    const invBody = (await invRes.json()) as { temporal_verdict: string };
    assert.equal(
      invBody.temporal_verdict,
      "no_notice_recorded_verify_directly"
    );

    for (const forcedStatus of [401, 402, 503]) {
      state.riskForceStatus = forcedStatus;
      try {
        const errRes = await handleLawRequest(
          new Request("http://127.0.0.1/api/law/risk", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ tax_code: "0101234567" }),
          }),
          makeConfig()
        );
        assert.equal(errRes.status, forcedStatus);
        assert.equal(errRes.headers.get("cache-control"), "no-store");
        const errText = await errRes.text();
        assert.ok(
          !errText.includes(TEST_API_KEY),
          `Response for ${forcedStatus} must never leak DOS_API_KEY`
        );
        assert.ok(
          !errText.includes("secret_token_xyz"),
          `Response for ${forcedStatus} must never leak Bearer tokens`
        );
      } finally {
        state.riskForceStatus = null;
      }
    }
  });

  it("7. POST /api/law/webhooks/legal-watch verifies HMAC-SHA256, replay cache, stale timestamp, and 1 MiB limit", async () => {
    const sdk = await loadDosLawSdk();
    const replayCache = new WebhookReplayCache();
    let handledCount = 0;
    const config = makeConfig({
      replayCache,
      onWebhookEvent: () => {
        handledCount += 1;
      },
    });

    const rawBody = JSON.stringify({
      event_type: "legal.document.amended",
      delivery_id: "11111111-1111-4111-8111-111111111111",
      occurred_at: "2026-01-01T00:00:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
    });
    const signed = sdk.signWebhookPayload({
      secret: TEST_WEBHOOK_SECRET,
      rawBody,
      deliveryId: "11111111-1111-4111-8111-111111111111",
    });

    // Valid first delivery
    const okRes = await handleLawRequest(
      new Request("http://127.0.0.1/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...signed.headers,
        },
        body: rawBody,
      }),
      config
    );
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as {
      ok: boolean;
      duplicate: boolean;
      processed: boolean;
    };
    assert.deepEqual(
      { ok: okJson.ok, duplicate: okJson.duplicate, processed: okJson.processed },
      { ok: true, duplicate: false, processed: true }
    );
    assert.equal(handledCount, 1);

    // Duplicate delivery ID -> idempotent 200 { ok: true, duplicate: true, processed: false }
    const dupRes = await handleLawRequest(
      new Request("http://127.0.0.1/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...signed.headers,
        },
        body: rawBody,
      }),
      config
    );
    assert.equal(dupRes.status, 200);
    const dupJson = (await dupRes.json()) as {
      ok: boolean;
      duplicate: boolean;
      processed: boolean;
    };
    assert.deepEqual(
      {
        ok: dupJson.ok,
        duplicate: dupJson.duplicate,
        processed: dupJson.processed,
      },
      { ok: true, duplicate: true, processed: false }
    );
    assert.equal(handledCount, 1);

    // Invalid signature -> 401
    const badSigRes = await handleLawRequest(
      new Request("http://127.0.0.1/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...signed.headers,
          "X-DOS-Legal-Signature": `v1=${"0".repeat(64)}`,
        },
        body: rawBody,
      }),
      config
    );
    assert.equal(badSigRes.status, 401);

    // Stale timestamp -> 401
    const staleSigned = sdk.signWebhookPayload({
      secret: TEST_WEBHOOK_SECRET,
      rawBody,
      timestampSec: Math.floor(Date.now() / 1000) - 3600,
      deliveryId: "22222222-2222-4222-8222-222222222222",
    });
    const staleRes = await handleLawRequest(
      new Request("http://127.0.0.1/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...staleSigned.headers,
        },
        body: rawBody,
      }),
      config
    );
    assert.equal(staleRes.status, 401);

    // Oversized body (> 1 MiB) -> 413
    const oversizedBody = "x".repeat(MAX_WEBHOOK_BODY_BYTES + 1);
    const bigRes = await handleLawRequest(
      new Request("http://127.0.0.1/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...signed.headers,
        },
        body: oversizedBody,
      }),
      config
    );
    assert.equal(bigRes.status, 413);

    // Transient onEvent failure -> 500 and delivery ID is NOT permanently poisoned in replay cache
    let shouldFail = true;
    let retryHandledCount = 0;
    const retryConfig = makeConfig({
      replayCache: new WebhookReplayCache(),
      onWebhookEvent: () => {
        if (shouldFail) {
          shouldFail = false;
          throw new Error("Transient downstream DB error");
        }
        retryHandledCount += 1;
      },
    });
    const retryDeliveryId = "33333333-3333-4333-8333-333333333333";
    const retrySigned = sdk.signWebhookPayload({
      secret: TEST_WEBHOOK_SECRET,
      rawBody,
      deliveryId: retryDeliveryId,
    });

    const firstAttempt = await handleLawRequest(
      new Request("http://127.0.0.1/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...retrySigned.headers,
        },
        body: rawBody,
      }),
      retryConfig
    );
    assert.equal(firstAttempt.status, 500);
    assert.equal(retryHandledCount, 0);

    const secondAttempt = await handleLawRequest(
      new Request("http://127.0.0.1/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...retrySigned.headers,
        },
        body: rawBody,
      }),
      retryConfig
    );
    assert.equal(secondAttempt.status, 200);
    const secondJson = (await secondAttempt.json()) as {
      ok: boolean;
      duplicate: boolean;
      processed: boolean;
    };
    assert.deepEqual(
      {
        ok: secondJson.ok,
        duplicate: secondJson.duplicate,
        processed: secondJson.processed,
      },
      { ok: true, duplicate: false, processed: true }
    );
    assert.equal(retryHandledCount, 1);

    // Missing server-side DOS_API_KEY returns 503 SERVER_MISCONFIGURED (not 400)
    const misconfigRes = await handleLawRequest(
      new Request("http://127.0.0.1/api/law/search?q=test"),
      makeConfig({ apiKey: "" })
    );
    assert.equal(misconfigRes.status, 503);
    const misconfigBody = (await misconfigRes.json()) as {
      error: { code: string };
    };
    assert.equal(misconfigBody.error.code, "SERVER_MISCONFIGURED");
  });

  it("8. GET / renders XSS-escaped HTML with CSP, nosniff, VBHN badge, and degraded banner", async () => {
    const xssPayload = '"><script>alert(1)</script>';
    const res = await fetch(
      `${previewBaseUrl}/?q=${encodeURIComponent(xssPayload)}&degraded=true&warning=${encodeURIComponent("<img src=x onerror=alert(2)>")}&uri=vn/vbhn/2023/12-vbhn-vpqh`
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.ok(res.headers.get("content-security-policy")?.includes("default-src 'none'"));
    assert.equal(res.headers.get("cache-control"), "no-store");

    const html = await res.text();
    assert.ok(!html.includes("<script>alert(1)</script>"));
    assert.ok(!html.includes("<img src=x onerror=alert(2)>"));
    assert.ok(html.includes(escapeHtml(xssPayload)));
    assert.ok(html.includes('data-vbhn-badge="true"'));
    assert.ok(html.includes('data-degraded-banner="true"'));
    assert.ok(!html.includes(TEST_API_KEY));

    const directHtml = renderHomePage({
      initialQuery: "<script>",
      degraded: true,
      isVbhn: true,
    });
    assert.ok(directHtml.includes("&lt;script&gt;"));
  });

  it("9. validateLawBaseUrl and redactSecrets enforce strict HTTPS/loopback and secret redaction", () => {
    assert.equal(
      validateLawBaseUrl("https://api.dos.ai/v1/law/"),
      "https://api.dos.ai/v1/law"
    );
    assert.equal(
      validateLawBaseUrl("http://127.0.0.1:8787/v1/law"),
      "http://127.0.0.1:8787/v1/law"
    );
    assert.equal(
      validateLawBaseUrl("http://localhost:3000/v1/law"),
      "http://localhost:3000/v1/law"
    );
    assert.equal(
      validateLawBaseUrl("http://[::1]:8787/v1/law"),
      "http://[::1]:8787/v1/law"
    );

    const invalidUrls = [
      "http://api.dos.ai/v1/law",
      "http://127.0.0.1.evil.com/v1/law",
      "http://localhost.evil.com/v1/law",
      "http://169.254.169.254/latest/meta-data",
      "http://0.0.0.0:3000/v1/law",
      "https://user:pass@api.dos.ai/v1/law",
      "ftp://api.dos.ai/v1/law",
    ];
    for (const bad of invalidUrls) {
      assert.throws(() => validateLawBaseUrl(bad), RangeError, `Should reject ${bad}`);
    }

    const redacted = redactSecrets(
      `Failed with dos_sk_live_abc123 Authorization: Bearer tok_999 X-API-Key: my_secret_key`
    );
    assert.ok(!redacted.includes("dos_sk_live_abc123"));
    assert.ok(!redacted.includes("tok_999"));
    assert.ok(!redacted.includes("my_secret_key"));
    assert.ok(redacted.includes("[REDACTED_DOS_KEY]"));
  });

  it("10. GET /api/law/hs-codes & POST /api/law/hs-codes/calculate enforce pre-HTTP validation and EN/VI disclaimers", async () => {
    const callsBefore = state.hits;
    const badChapter = await handleLawRequest(
      new Request(`${previewBaseUrl}/api/law/hs-codes?chapter=ZZ`),
      makeConfig()
    );
    assert.equal(badChapter.status, 400);
    assert.equal(state.hits, callsBefore);

    const badRegime = await handleLawRequest(
      new Request(`${previewBaseUrl}/api/law/hs-codes?regime=INVALID`),
      makeConfig()
    );
    assert.equal(badRegime.status, 400);
    assert.equal(state.hits, callsBefore);

    const badCalc = await handleLawRequest(
      new Request(`${previewBaseUrl}/api/law/hs-codes/calculate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hs_code: "123", cif_value: 1000 }),
      }),
      makeConfig()
    );
    assert.equal(badCalc.status, 400);
    assert.equal(state.hits, callsBefore);

    const badCif = await handleLawRequest(
      new Request(`${previewBaseUrl}/api/law/hs-codes/calculate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hs_code: "84713020", cif_value: 0 }),
      }),
      makeConfig()
    );
    assert.equal(badCif.status, 400);
    assert.equal(state.hits, callsBefore);

    const searchRes = await handleLawRequest(
      new Request(`${previewBaseUrl}/api/law/hs-codes?q=laptop&chapter=84&regime=EVFTA`),
      makeConfig()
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
      new Request(`${previewBaseUrl}/api/law/hs-codes/calculate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hs_code: "8471.30.20",
          cif_value: 1000,
          currency: "USD",
          exchange_rate_vnd: 25400,
          regime: "EVFTA",
        }),
      }),
      makeConfig()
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

  it("11. GET /api/law/procedures & /:codeOrSlug validate ProcedureCodeOrSlug pre-HTTP, enforce https://dichvucong.gov.vn/ allowlist, and include EN/VI disclaimers", async () => {
    const callsBefore = state.hits;
    const traversal = await handleLawRequest(
      new Request(`${previewBaseUrl}/api/law/procedures/..%2Fetc%2Fpasswd`),
      makeConfig()
    );
    assert.equal(traversal.status, 400);
    assert.equal(state.hits, callsBefore);

    const listRes = await handleLawRequest(
      new Request(`${previewBaseUrl}/api/law/procedures?q=cong+ty&level=province`),
      makeConfig()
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
      new Request(`${previewBaseUrl}/api/law/procedures/2.002043`),
      makeConfig()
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
      new Request(`${previewBaseUrl}/api/law/procedures/2.002044`),
      makeConfig()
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
