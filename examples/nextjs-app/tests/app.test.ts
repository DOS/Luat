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
import {
  escapeHtml,
  renderDegradedBanner,
  renderHomePage,
  renderVbhnBadge,
} from "../src/ui.ts";
import {
  MAX_WEBHOOK_BODY_BYTES,
  WebhookReplayCache,
} from "../src/webhook.ts";

const TEST_API_KEY = "dos_sk_test_example_secret_9876543210";
const TEST_WEBHOOK_SECRET = "whsec_test_nextjs_starter_secret_123456";

interface MockUpstreamState {
  hits: number;
  lastAuthHeader: string | null;
  degradedCatalog: boolean;
  riskErrorStatus: number | null;
}

function startMockDosApiServer(state: MockUpstreamState): Promise<{
  server: Server;
  baseUrl: string;
}> {
  return new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      state.hits += 1;
      state.lastAuthHeader =
        typeof req.headers.authorization === "string"
          ? req.headers.authorization
          : null;

      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const path = url.pathname;
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const rawBody = Buffer.concat(chunks).toString("utf8");

      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };

      if (path === "/v1/law/search" && req.method === "POST") {
        const parsed = JSON.parse(rawBody) as { query?: string; as_of_date?: string };
        send(200, {
          query_as_of_date: parsed.as_of_date ?? "2026-01-15",
          answer_mode: "knowledge",
          confidence: "high",
          evidence: [
            {
              node_uri: "vn/nd/2020/123-nd-cp/art-10",
              version_id: "ver-123-art-10",
              doc_number: "123/2020/NĐ-CP",
              quality_tier: "gold",
              effectiveness_at_date: "effective",
              valid_range: ["2022-07-01", null],
              excerpt: `Quy định về ${parsed.query ?? "hóa đơn điện tử"}`,
              official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
              related_modifications: [],
            },
            {
              node_uri: "vn/vbhn/2023/15-vbhn-vpqh/art-1",
              version_id: "ver-vbhn-15",
              doc_number: "15/VBHN-VPQH",
              quality_tier: "silver",
              effectiveness_at_date: "effective",
              valid_range: ["2023-07-01", null],
              excerpt: "Văn bản hợp nhất tham khảo",
              official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160001",
              related_modifications: [],
            },
          ],
          wiki_context: [],
          warnings: [],
        });
        return;
      }

      if (path === "/v1/law/catalog" && req.method === "GET") {
        send(200, {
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
              official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
              quality_tier: "gold",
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
            counts_by_doc_type: [{ key: "nd", label: "Nghị định", count: 1 }],
          },
          as_of_date: "2026-01-15",
          ...(state.degradedCatalog ? { degraded: true } : {}),
        });
        return;
      }

      if (path === "/v1/law/effectiveness" && req.method === "POST") {
        const parsed = JSON.parse(rawBody) as {
          doc_uri_or_node_uri: string;
          as_of_date: string;
        };
        send(200, {
          uri: parsed.doc_uri_or_node_uri,
          as_of_date: parsed.as_of_date,
          effectiveness_status: "effective",
          valid_range: ["2023-07-01", null],
          modifying_edges: [],
          warnings: [],
        });
        return;
      }

      if (path === "/v1/law/templates" && req.method === "GET") {
        send(200, {
          items: [
            {
              id: "curated:hop-dong-lao-dong",
              title: "Hợp đồng lao động xác định thời hạn",
              form_code: "HDLD-01",
              source_type: "curated_contract",
              domain: "labor",
              issuing_body: "DOS Legal Editorial",
              legal_basis_doc_uri: "vn/luat/2019/45-2019-qh14",
              legal_basis_doc_number: "45/2019/QH14",
              effectiveness_status: "valid",
              download_url: null,
              file_type: "docx",
              reader_node_uri: null,
              procedure_code: null,
              docx_download_path: "/v1/law/templates/curated:hop-dong-lao-dong/docx",
              updated_at: "2026-01-10T00:00:00Z",
            },
          ],
          pagination: { page: 1, limit: 20, total_items: 1, total_pages: 1 },
          as_of_date: "2026-01-15",
          filters: { q: url.searchParams.get("q"), domain: null, source_type: "all", status: "all" },
          available_domains: ["labor", "tax"],
        });
        return;
      }

      if (
        path === "/v1/law/templates/curated%3Ahop-dong-lao-dong" &&
        req.method === "GET"
      ) {
        send(200, {
          id: "curated:hop-dong-lao-dong",
          title: "Hợp đồng lao động xác định thời hạn",
          form_code: "HDLD-01",
          source_type: "curated_contract",
          domain: "labor",
          issuing_body: "DOS Legal Editorial",
          legal_basis_doc_uri: "vn/luat/2019/45-2019-qh14",
          legal_basis_doc_number: "45/2019/QH14",
          effectiveness_status: "valid",
          download_url: null,
          file_type: "docx",
          reader_node_uri: null,
          procedure_code: null,
          docx_download_path: "/v1/law/templates/curated:hop-dong-lao-dong/docx",
          updated_at: "2026-01-10T00:00:00Z",
          as_of_date: "2026-01-15",
          file_name: "hop-dong-lao-dong.docx",
          component_name: null,
          preview_text: "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM",
          legal_bases: [],
          source_url: null,
        });
        return;
      }

      if (
        path === "/v1/law/templates/curated%3Ahop-dong-lao-dong/docx" &&
        req.method === "GET"
      ) {
        res.writeHead(200, {
          "content-type":
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "content-disposition": 'attachment; filename="hop-dong-lao-dong.docx"',
        });
        res.end(Buffer.from("PK\x03\x04mock-docx-bytes", "binary"));
        return;
      }

      if (path === "/v1/law/risk/lookup" && req.method === "POST") {
        if (state.riskErrorStatus !== null) {
          send(state.riskErrorStatus, {
            error: {
              code: `HTTP_${state.riskErrorStatus}`,
              message: `Upstream failure for key ${TEST_API_KEY} Authorization: Bearer ${TEST_API_KEY}`,
            },
          });
          return;
        }
        const parsed = JSON.parse(rawBody) as { tax_code: string };
        send(200, {
          tax_code: parsed.tax_code,
          evaluated_at: "2026-01-15T00:00:00Z",
          entity_profile: {
            entity_kind: "enterprise",
            official_name: "CÔNG TY TNHH MẪU",
            official_address: "Hà Nội",
            tax_department: "Cục Thuế TP Hà Nội",
            tax_status_code: "00",
            tax_status_verbatim: "NNT đang hoạt động",
            primary_industry: null,
            industries: [],
            provider: "casso_idkit",
            degraded: false,
            fetched_at: "2026-01-15T00:00:00Z",
          },
          overall_status: "no_adverse_record",
          confirmed_signals: [],
          fuzzy_candidates: [],
          official_deep_links: {
            gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/",
            gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
            gdt_public_disclosure: "https://www.gdt.gov.vn/",
            moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
            procurement_violators: "https://muasamcong.mpi.gov.vn/",
            court_judgments_search: "https://congbobanan.toaan.gov.vn/",
          },
          coverage_disclaimers: [],
        });
        return;
      }

      if (path === "/v1/law/risk/invoice-check" && req.method === "POST") {
        const parsed = JSON.parse(rawBody) as {
          tax_code: string;
          invoice_date: string;
        };
        send(200, {
          tax_code: parsed.tax_code,
          invoice_date: parsed.invoice_date,
          temporal_verdict: "no_notice_recorded_verify_directly",
          applicable_regime: null,
          earliest_subsequent_adverse_notice_date: null,
          triggering_notices: [],
          statutory_citations: [],
          explanatory_dossier_checklist: [],
          warnings: [],
          business_risk_summary: {
            tax_code: parsed.tax_code,
            evaluated_at: "2026-01-15T00:00:00Z",
            entity_profile: {
              entity_kind: "enterprise",
              official_name: "CÔNG TY TNHH MẪU",
              official_address: "Hà Nội",
              tax_department: "Cục Thuế TP Hà Nội",
              tax_status_code: "00",
              tax_status_verbatim: "NNT đang hoạt động",
              primary_industry: null,
              industries: [],
              provider: "casso_idkit",
              degraded: false,
              fetched_at: "2026-01-15T00:00:00Z",
            },
            overall_status: "no_adverse_record",
            confirmed_signals: [],
            fuzzy_candidates: [],
            official_deep_links: {
              gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/",
              gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
              gdt_public_disclosure: "https://www.gdt.gov.vn/",
              moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
              procurement_violators: "https://muasamcong.mpi.gov.vn/",
              court_judgments_search: "https://congbobanan.toaan.gov.vn/",
            },
            coverage_disclaimers: [],
          },
        });
        return;
      }

      if (path === "/v1/law/hs-codes" && req.method === "GET") {
        send(200, {
          items: [
            {
              code: "84713020",
              chapter: "84",
              level: 8,
              description_vi: "Máy tính xách tay",
              description_en: "Laptops including notebooks and subnotebooks",
              mfn_rate_pct: 0,
              best_fta_regime: "EVFTA",
              best_fta_rate_pct: 0,
              source_url: "https://customs.gov.vn/tariff/84713020",
            },
          ],
          total: 1,
          page: Number(url.searchParams.get("page") ?? "1"),
          limit: Number(url.searchParams.get("limit") ?? "20"),
        });
        return;
      }

      if (path === "/v1/law/hs-codes/calculate" && req.method === "POST") {
        if (state.riskErrorStatus !== null) {
          send(state.riskErrorStatus, {
            error: {
              code: `HTTP_${state.riskErrorStatus}`,
              message: `Upstream failure for key ${TEST_API_KEY} Authorization: Bearer ${TEST_API_KEY}`,
            },
          });
          return;
        }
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
        send(200, {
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
        return;
      }

      if (path === "/v1/law/procedures" && req.method === "GET") {
        send(200, {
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
              slug: "2-002044-spoofed-url-check",
              name: "Thủ tục kiểm thử URL không hợp lệ",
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
              source_url: "https://evil.example/phishing?ma_thu_tuc=2.002044",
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
            agency_code: url.searchParams.get("agency_code"),
            category: url.searchParams.get("category"),
            full_process: null,
          },
        });
        return;
      }

      if (
        path.startsWith("/v1/law/procedures/") &&
        req.method === "GET"
      ) {
        const codeOrSlug = decodeURIComponent(path.slice("/v1/law/procedures/".length));
        const isSpoofed = codeOrSlug === "2.002044";
        send(200, {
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
        return;
      }

      send(404, { error: { code: "NOT_FOUND", message: `Unknown mock path: ${path}` } });
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}/v1/law`,
      });
    });
  });
}

describe("Next.js App Router DOS Legal Starter", () => {
  const upstreamState: MockUpstreamState = {
    hits: 0,
    lastAuthHeader: null,
    degradedCatalog: false,
    riskErrorStatus: null,
  };
  let mockServer: Server;
  let mockBaseUrl: string;
  let baseConfig: LawAppConfig;

  before(async () => {
    const started = await startMockDosApiServer(upstreamState);
    mockServer = started.server;
    mockBaseUrl = started.baseUrl;
    baseConfig = {
      apiKey: TEST_API_KEY,
      baseUrl: mockBaseUrl,
      webhookSecret: TEST_WEBHOOK_SECRET,
    };
  });

  after(async () => {
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  });

  it("1. GET /api/law/search returns EvidencePack citations and annotates VBHN items", async () => {
    upstreamState.hits = 0;
    const req = new Request(
      "http://127.0.0.1:3000/api/law/search?q=hóa+đơn+điện+tử&domain=tax&as_of=2026-01-15"
    );
    const res = await handleLawRequest(req, baseConfig);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(upstreamState.hits, 1);
    assert.equal(upstreamState.lastAuthHeader, `Bearer ${TEST_API_KEY}`);

    const data = (await res.json()) as {
      confidence: string;
      evidence: Array<{ doc_number: string; is_consolidated_vbhn: boolean; editorial_badge: string | null }>;
    };
    assert.equal(data.confidence, "high");
    assert.equal(data.evidence.length, 2);
    assert.equal(data.evidence[0]?.is_consolidated_vbhn, false);
    assert.equal(data.evidence[1]?.is_consolidated_vbhn, true);
    assert.ok(data.evidence[1]?.editorial_badge?.includes("VBHN"));
  });

  it("2a. GET /api/law/catalog rejects trimmed q > 160 chars with HTTP 400 BEFORE any upstream HTTP call", async () => {
    upstreamState.hits = 0;
    const longQuery = "a".repeat(161);
    const req = new Request(
      `http://127.0.0.1:3000/api/law/catalog?q=${encodeURIComponent(`  ${longQuery}  `)}`
    );
    const res = await handleLawRequest(req, baseConfig);
    assert.equal(res.status, 400);
    assert.equal(upstreamState.hits, 0, "Must reject q > 160 before calling upstream");
    const body = (await res.json()) as { error: { code: string } };
    assert.equal(body.error.code, "CATALOG_QUERY_TOO_LONG");
  });

  it("2b. GET /api/law/catalog sets Cache-Control: no-store and warning when degraded === true", async () => {
    upstreamState.hits = 0;
    upstreamState.degradedCatalog = true;
    try {
      const req = new Request(
        "http://127.0.0.1:3000/api/law/catalog?q=thuế&domain=tax&limit=10&offset=20"
      );
      const res = await handleLawRequest(req, baseConfig);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const data = (await res.json()) as {
        degraded: boolean;
        warning?: string;
        pagination: { page: number; limit: number };
      };
      assert.equal(data.degraded, true);
      assert.ok(data.warning && data.warning.toLowerCase().includes("degraded"));
      assert.equal(data.pagination.page, 3);
      assert.equal(data.pagination.limit, 10);
    } finally {
      upstreamState.degradedCatalog = false;
    }
  });

  it("3. GET /api/law/effectiveness validates canonical URI pre-HTTP and returns VBHN editorial badge", async () => {
    upstreamState.hits = 0;
    const badReq = new Request(
      "http://127.0.0.1:3000/api/law/effectiveness?uri=invalid-uri-format"
    );
    const badRes = await handleLawRequest(badReq, baseConfig);
    assert.equal(badRes.status, 400);
    assert.equal(upstreamState.hits, 0);

    const vbhnReq = new Request(
      "http://127.0.0.1:3000/api/law/effectiveness?uri=vn/vbhn/2023/15-vbhn-vpqh&as_of=2026-01-15"
    );
    const vbhnRes = await handleLawRequest(vbhnReq, baseConfig);
    assert.equal(vbhnRes.status, 200);
    assert.equal(upstreamState.hits, 1);
    const vbhnData = (await vbhnRes.json()) as {
      effectiveness_status: string;
      is_consolidated_vbhn: boolean;
      editorial_badge: string | null;
    };
    assert.equal(vbhnData.effectiveness_status, "effective");
    assert.equal(vbhnData.is_consolidated_vbhn, true);
    assert.ok(vbhnData.editorial_badge?.includes("VBHN"));
  });

  it("4. GET /api/law/templates, /:id, and /:id/docx return template metadata and .docx export", async () => {
    const listRes = await handleLawRequest(
      new Request("http://127.0.0.1:3000/api/law/templates?q=lao+động&category=labor&docx=true"),
      baseConfig
    );
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as {
      items: Array<{ id: string; docx_export_url: string | null }>;
    };
    assert.equal(listData.items.length, 1);
    assert.equal(
      listData.items[0]?.docx_export_url,
      "/api/law/templates/curated%3Ahop-dong-lao-dong/docx"
    );

    const detailRes = await handleLawRequest(
      new Request("http://127.0.0.1:3000/api/law/templates/curated:hop-dong-lao-dong"),
      baseConfig
    );
    assert.equal(detailRes.status, 200);
    const detailData = (await detailRes.json()) as { id: string; docx_export_url: string | null };
    assert.equal(detailData.id, "curated:hop-dong-lao-dong");
    assert.ok(detailData.docx_export_url?.endsWith("/docx"));

    const docxRes = await handleLawRequest(
      new Request("http://127.0.0.1:3000/api/law/templates/curated:hop-dong-lao-dong/docx"),
      baseConfig
    );
    assert.equal(docxRes.status, 200);
    assert.equal(docxRes.headers.get("cache-control"), "no-store");
    assert.ok(docxRes.headers.get("content-type")?.includes("wordprocessingml.document"));
    const bytes = new Uint8Array(await docxRes.arrayBuffer());
    assert.ok(bytes.byteLength > 0);
  });

  it("5. POST /api/law/risk supports business & invoice risk and handles 401/402/503 without leaking secrets", async () => {
    const bizRes = await handleLawRequest(
      new Request("http://127.0.0.1:3000/api/law/risk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tax_code: "0100109106" }),
      }),
      baseConfig
    );
    assert.equal(bizRes.status, 200);
    assert.equal(bizRes.headers.get("cache-control"), "no-store");
    const bizData = (await bizRes.json()) as { mode: string; overall_status: string };
    assert.equal(bizData.mode, "business_risk");
    assert.equal(bizData.overall_status, "no_adverse_record");

    const invRes = await handleLawRequest(
      new Request("http://127.0.0.1:3000/api/law/risk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tax_code: "0100109106",
          invoice_date: "2026-01-10",
          invoice_amount_vnd: 25_000_000,
        }),
      }),
      baseConfig
    );
    assert.equal(invRes.status, 200);
    const invData = (await invRes.json()) as { mode: string; temporal_verdict: string };
    assert.equal(invData.mode, "invoice_vendor_risk");
    assert.equal(invData.temporal_verdict, "no_notice_recorded_verify_directly");

    for (const status of [401, 402, 503]) {
      upstreamState.riskErrorStatus = status;
      try {
        const errRes = await handleLawRequest(
          new Request("http://127.0.0.1:3000/api/law/risk", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ tax_code: "0100109106" }),
          }),
          baseConfig
        );
        assert.equal(errRes.status, status);
        assert.equal(errRes.headers.get("cache-control"), "no-store");
        const rawErr = await errRes.text();
        assert.equal(rawErr.includes(TEST_API_KEY), false, `Must not leak API key on ${status}`);
        assert.equal(rawErr.includes("dos_sk_"), false, `Must not leak key prefix on ${status}`);
      } finally {
        upstreamState.riskErrorStatus = null;
      }
    }
  });

  it("6. POST /api/law/webhooks/legal-watch verifies HMAC, replays idempotently, rejects invalid/stale (401) and >1 MiB (413)", async () => {
    const sdk = await loadDosLawSdk();
    const replayCache = new WebhookReplayCache();
    let processedCount = 0;
    const nowSec = 1_770_000_000;

    const webhookConfig: LawAppConfig = {
      ...baseConfig,
      replayCache,
      nowSeconds: () => nowSec,
      onWebhookEvent: () => {
        processedCount += 1;
      },
    };

    const payload = JSON.stringify({
      event_type: "legal.document.amended",
      delivery_id: "11111111-2222-4333-8444-555555555555",
      occurred_at: "2026-01-15T00:00:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
    });

    const signed = sdk.signWebhookPayload({
      secret: TEST_WEBHOOK_SECRET,
      rawBody: payload,
      timestampSec: nowSec,
      deliveryId: "11111111-2222-4333-8444-555555555555",
    });

    // Valid delivery -> 200 processed: true
    const okRes = await handleLawRequest(
      new Request("http://127.0.0.1:3000/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...signed.headers,
        },
        body: payload,
      }),
      webhookConfig
    );
    assert.equal(okRes.status, 200);
    const okData = (await okRes.json()) as {
      ok: boolean;
      duplicate: boolean;
      processed: boolean;
    };
    assert.deepEqual(
      { ok: okData.ok, duplicate: okData.duplicate, processed: okData.processed },
      { ok: true, duplicate: false, processed: true }
    );
    assert.equal(processedCount, 1);

    // Duplicate replay -> 200 duplicate: true, processed: false
    const replayRes = await handleLawRequest(
      new Request("http://127.0.0.1:3000/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...signed.headers,
        },
        body: payload,
      }),
      webhookConfig
    );
    assert.equal(replayRes.status, 200);
    const replayData = (await replayRes.json()) as {
      ok: boolean;
      duplicate: boolean;
      processed: boolean;
    };
    assert.deepEqual(
      { ok: replayData.ok, duplicate: replayData.duplicate, processed: replayData.processed },
      { ok: true, duplicate: true, processed: false }
    );
    assert.equal(processedCount, 1, "Duplicate delivery must not invoke onEvent twice");

    // Invalid signature -> 401
    const badSigRes = await handleLawRequest(
      new Request("http://127.0.0.1:3000/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...signed.headers,
          "X-DOS-Legal-Signature": "v1=" + "0".repeat(64),
        },
        body: payload,
      }),
      webhookConfig
    );
    assert.equal(badSigRes.status, 401);

    // Stale timestamp (> 5 minutes old) -> 401
    const staleSigned = sdk.signWebhookPayload({
      secret: TEST_WEBHOOK_SECRET,
      rawBody: payload,
      timestampSec: nowSec - 600,
      deliveryId: "22222222-3333-4444-8555-666666666666",
    });
    const staleRes = await handleLawRequest(
      new Request("http://127.0.0.1:3000/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...staleSigned.headers,
        },
        body: payload,
      }),
      webhookConfig
    );
    assert.equal(staleRes.status, 401);

    // Oversized body (> 1 MiB) -> 413
    const oversizedBody = "x".repeat(MAX_WEBHOOK_BODY_BYTES + 16);
    const oversizedRes = await handleLawRequest(
      new Request("http://127.0.0.1:3000/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...signed.headers,
        },
        body: oversizedBody,
      }),
      webhookConfig
    );
    assert.equal(oversizedRes.status, 413);

    // Transient handler error (500) must NOT poison replay cache; retry succeeds
    let attempts = 0;
    const retryReplayCache = new WebhookReplayCache();
    const retryDeliveryId = "33333333-4444-4555-8666-777777777777";
    const retrySigned = sdk.signWebhookPayload({
      secret: TEST_WEBHOOK_SECRET,
      rawBody: payload,
      timestampSec: nowSec,
      deliveryId: retryDeliveryId,
    });
    const flakyConfig: LawAppConfig = {
      ...baseConfig,
      replayCache: retryReplayCache,
      nowSeconds: () => nowSec,
      onWebhookEvent: () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("Transient DB error");
        }
      },
    };

    const failRes = await handleLawRequest(
      new Request("http://127.0.0.1:3000/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: { "content-type": "application/json", ...retrySigned.headers },
        body: payload,
      }),
      flakyConfig
    );
    assert.equal(failRes.status, 500);

    const retryOkRes = await handleLawRequest(
      new Request("http://127.0.0.1:3000/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: { "content-type": "application/json", ...retrySigned.headers },
        body: payload,
      }),
      flakyConfig
    );
    assert.equal(retryOkRes.status, 200);
    const retryOkData = (await retryOkRes.json()) as {
      ok: boolean;
      duplicate: boolean;
      processed: boolean;
    };
    assert.deepEqual(
      { ok: retryOkData.ok, duplicate: retryOkData.duplicate, processed: retryOkData.processed },
      { ok: true, duplicate: false, processed: true }
    );
    assert.equal(attempts, 2);
  });

  it("7. UI escapes XSS payloads, renders VBHN badge & degraded banner, and sets security headers", async () => {
    const xssPayload = `"><script>alert('xss')</script>`;
    assert.equal(escapeHtml(xssPayload).includes("<script>"), false);
    assert.ok(renderVbhnBadge("vn/vbhn/2023/15-vbhn-vpqh").includes('data-badge="vbhn"'));
    assert.equal(renderVbhnBadge("vn/nd/2020/123-nd-cp"), "");
    assert.ok(renderDegradedBanner("Partial index").includes('data-degraded="true"'));

    const homeRes = await handleLawRequest(
      new Request(
        `http://127.0.0.1:3000/?q=${encodeURIComponent(xssPayload)}&degraded=1&uri=vn/vbhn/2023/15-vbhn-vpqh`
      ),
      baseConfig
    );
    assert.equal(homeRes.status, 200);
    assert.equal(homeRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(homeRes.headers.get("cache-control"), "no-store");
    assert.ok(homeRes.headers.get("content-security-policy")?.includes("script-src 'self'"));

    const html = await homeRes.text();
    assert.equal(html.includes("<script>alert"), false, "Raw script tag must be escaped");
    assert.ok(html.includes('data-badge="vbhn"'));
    assert.ok(html.includes('data-degraded="true"'));
    assert.ok(renderHomePage({ title: "<b>Test</b>" }).includes("&lt;b&gt;Test&lt;/b&gt;"));
  });

  it("8. Secret redaction and strict HTTPS/loopback URL validation block leaks and non-loopback http://", () => {
    const raw = `Failed with ${TEST_API_KEY}, Authorization: Bearer secret_tok_123, X-API-Key: super_secret_xyz`;
    const redacted = redactSecrets(raw, [TEST_WEBHOOK_SECRET]);
    assert.equal(redacted.includes(TEST_API_KEY), false);
    assert.equal(redacted.includes("secret_tok_123"), false);
    assert.equal(redacted.includes("super_secret_xyz"), false);
    assert.ok(redacted.includes("[REDACTED_DOS_KEY]"));

    // Valid URLs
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

    // Rejected non-loopback http:// and DNS bypass attempts
    const badUrls = [
      "http://api.dos.ai/v1/law",
      "http://example.com/v1/law",
      "http://127.0.0.1.evil.com/v1/law",
      "http://localhost.attacker.test/v1/law",
      "http://169.254.169.254/latest/meta-data",
      "http://0.0.0.0:3000/v1/law",
      "https://user:pass@api.dos.ai/v1/law",
      "file:///etc/passwd",
    ];
    for (const bad of badUrls) {
      assert.throws(() => validateLawBaseUrl(bad), RangeError, `Expected rejection for ${bad}`);
    }
  });

  it("9. Preview server serves GET / and /api/law/search end-to-end on loopback", async () => {
    const preview = createPreviewServer(baseConfig);
    await new Promise<void>((resolve) => preview.listen(0, "127.0.0.1", resolve));
    const port = (preview.address() as AddressInfo).port;
    try {
      const uiRes = await fetch(`http://127.0.0.1:${port}/`);
      assert.equal(uiRes.status, 200);
      assert.ok((await uiRes.text()).includes("DOS Legal Core"));

      const apiRes = await fetch(
        `http://127.0.0.1:${port}/api/law/search?q=hóa+đơn+điện+tử`
      );
      assert.equal(apiRes.status, 200);
      const data = (await apiRes.json()) as { confidence: string };
      assert.equal(data.confidence, "high");
    } finally {
      await new Promise<void>((resolve) => preview.close(() => resolve()));
    }
  });

  it("10. GET /api/law/hs-codes & POST /api/law/hs-codes/calculate enforce pre-HTTP validation, EN/VI disclaimers, and secret redaction", async () => {
    const hitsBefore = upstreamState.hits;
    const badChapter = await handleLawRequest(
      new Request("http://localhost:3000/api/law/hs-codes?chapter=ABC"),
      baseConfig
    );
    assert.equal(badChapter.status, 400);
    assert.equal(upstreamState.hits, hitsBefore);

    const badRegime = await handleLawRequest(
      new Request("http://localhost:3000/api/law/hs-codes?regime=FAKEFTA"),
      baseConfig
    );
    assert.equal(badRegime.status, 400);
    assert.equal(upstreamState.hits, hitsBefore);

    const badCalcHs = await handleLawRequest(
      new Request("http://localhost:3000/api/law/hs-codes/calculate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hs_code: "999", cif_value: 1000000 }),
      }),
      baseConfig
    );
    assert.equal(badCalcHs.status, 400);
    assert.equal(upstreamState.hits, hitsBefore);

    const badCalcCif = await handleLawRequest(
      new Request("http://localhost:3000/api/law/hs-codes/calculate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hs_code: "8471.30.20", cif_value: -50 }),
      }),
      baseConfig
    );
    assert.equal(badCalcCif.status, 400);
    assert.equal(upstreamState.hits, hitsBefore);

    const missingUsdRate = await handleLawRequest(
      new Request("http://localhost:3000/api/law/hs-codes/calculate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hs_code: "84713020", cif_value: 1000, currency: "USD" }),
      }),
      baseConfig
    );
    assert.equal(missingUsdRate.status, 400);
    assert.equal(upstreamState.hits, hitsBefore);

    const searchRes = await handleLawRequest(
      new Request("http://localhost:3000/api/law/hs-codes?q=laptop&chapter=84&regime=EVFTA"),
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
      new Request("http://localhost:3000/api/law/hs-codes/calculate", {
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
      baseConfig
    );
    assert.equal(calcRes.status, 200);
    assert.equal(calcRes.headers.get("cache-control"), "no-store");
    assert.equal(calcRes.headers.get("x-content-type-options"), "nosniff");
    const calcJson = (await calcRes.json()) as {
      hs_code: string;
      regime: string;
      cif_value_vnd: number;
      disclaimer: { en: string; vi: string };
    };
    assert.equal(calcJson.hs_code, "84713020");
    assert.equal(calcJson.regime, "EVFTA");
    assert.equal(calcJson.cif_value_vnd, 25400000);
    assert.match(calcJson.disclaimer.en, /professional advice/i);
    assert.match(calcJson.disclaimer.vi, /tư vấn chuyên môn/i);

    // Upstream 503 redacts DOS_API_KEY
    upstreamState.riskErrorStatus = 503;
    try {
      const errRes = await handleLawRequest(
        new Request("http://localhost:3000/api/law/hs-codes/calculate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ hs_code: "84713020", cif_value: 1000000 }),
        }),
        baseConfig
      );
      assert.equal(errRes.status, 503);
      const errText = await errRes.text();
      assert.ok(!errText.includes(TEST_API_KEY));
    } finally {
      upstreamState.riskErrorStatus = null;
    }
  });

  it("11. GET /api/law/procedures & /:codeOrSlug validate ProcedureCodeOrSlug pre-HTTP, enforce https://dichvucong.gov.vn/ allowlist, and include EN/VI disclaimers", async () => {
    const hitsBefore = upstreamState.hits;
    const traversalRes = await handleLawRequest(
      new Request("http://localhost:3000/api/law/procedures/..%2Fetc%2Fpasswd"),
      baseConfig
    );
    assert.equal(traversalRes.status, 400);
    assert.equal(upstreamState.hits, hitsBefore);

    const invalidLevelRes = await handleLawRequest(
      new Request("http://localhost:3000/api/law/procedures?level=invalid"),
      baseConfig
    );
    assert.equal(invalidLevelRes.status, 400);
    assert.equal(upstreamState.hits, hitsBefore);

    const listRes = await handleLawRequest(
      new Request("http://localhost:3000/api/law/procedures?q=cong+ty&level=province&full_process=true"),
      baseConfig
    );
    assert.equal(listRes.status, 200);
    assert.equal(listRes.headers.get("x-content-type-options"), "nosniff");
    const listJson = (await listRes.json()) as {
      items: Array<{ procedure_code: string; source_url: string | null; dvcqg_url_verified: boolean }>;
      disclaimer: { en: string; vi: string };
    };
    assert.equal(listJson.items.length, 2);
    assert.ok(listJson.items[0]?.source_url?.startsWith("https://dichvucong.gov.vn/"));
    assert.equal(listJson.items[0]?.dvcqg_url_verified, true);
    assert.equal(listJson.items[1]?.source_url, null);
    assert.equal(listJson.items[1]?.dvcqg_url_verified, false);
    assert.match(listJson.disclaimer.en, /https:\/\/dichvucong\.gov\.vn\//);
    assert.match(listJson.disclaimer.vi, /https:\/\/dichvucong\.gov\.vn\//);

    const detailRes = await handleLawRequest(
      new Request("http://localhost:3000/api/law/procedures/2.002043?as_of_date=2026-01-15"),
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
    assert.ok(detailJson.source_url?.startsWith("https://dichvucong.gov.vn/"));
    assert.equal(detailJson.dvcqg_url_verified, true);
    assert.match(detailJson.disclaimer.en, /not constitute legal/i);

    // Non-HTTPS dichvucong.gov.vn URL is stripped
    const spoofedDetailRes = await handleLawRequest(
      new Request("http://localhost:3000/api/law/procedures/2.002044"),
      baseConfig
    );
    assert.equal(spoofedDetailRes.status, 200);
    const spoofedJson = (await spoofedDetailRes.json()) as {
      source_url: string | null;
      dvcqg_url_verified: boolean;
    };
    assert.equal(spoofedJson.source_url, null);
    assert.equal(spoofedJson.dvcqg_url_verified, false);
  });
});
