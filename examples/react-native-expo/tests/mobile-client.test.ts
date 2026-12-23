import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import {
  InvalidMobileBaseUrlError,
  MobileDosLawClient,
  MobileLawApiError,
  MobileSecurityError,
  createMobileDosLawClient,
  formatDegradedBanner,
  formatEvidenceCard,
  formatHsCodeCard,
  formatHsTariffCalculation,
  formatProcedureCard,
  formatVbhnBadge,
  isSafeExternalLegalUrl,
  redactMobileSecrets,
  sanitizeDvcqgPortalUrl,
  validateMobileBaseUrl,
} from "../src/index.ts";

interface MockRequestRecord {
  method: string;
  url: string;
  authorization: string | undefined;
  body: string;
}

describe("MobileDosLawClient & view-models", () => {
  let server: http.Server;
  let baseUrl: string;
  const requests: MockRequestRecord[] = [];
  let catalogMode: "normal" | "degraded" | "no-store" = "normal";
  let delayMs = 0;

  before(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        const urlStr = req.url ?? "/";
        requests.push({
          method: req.method ?? "GET",
          url: urlStr,
          authorization: req.headers.authorization,
          body,
        });

        const respond = (): void => {
          const parsedUrl = new URL(urlStr, "http://127.0.0.1");
          const pathname = parsedUrl.pathname;

          if (pathname === "/api/law/search" && req.method === "POST") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                query_as_of_date: "2025-01-01",
                answer_mode: "knowledge",
                confidence: "high",
                evidence: [
                  {
                    node_uri: "vn/vbhn/2020/01-vbhn-vpqh/art-10",
                    version_id: "ver-1",
                    doc_number: "01/VBHN-VPQH",
                    quality_tier: "gold",
                    effectiveness_at_date: "effective",
                    valid_range: ["2020-01-01", null],
                    excerpt: "Quy định về hợp đồng lao động.",
                    official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=1",
                    related_modifications: [],
                    title: "Văn bản hợp nhất Bộ luật Lao động",
                  },
                ],
                wiki_context: [],
                warnings: [],
              })
            );
            return;
          }

          if (pathname === "/api/law/catalog" && req.method === "GET") {
            const headers: Record<string, string> = {
              "Content-Type": "application/json",
            };
            if (catalogMode === "no-store") {
              headers["Cache-Control"] = "private, no-store";
            }
            res.writeHead(200, headers);
            res.end(
              JSON.stringify({
                items: [
                  {
                    doc_uri: "vn/luat/2019/45-2019-qh14",
                    doc_number: "45/2019/QH14",
                    title: "Bộ luật Lao động 2019",
                    doc_type: "bl",
                    doc_type_label: "Bộ luật",
                    issuer: "Quốc hội",
                    issued_date: "2019-11-20",
                    effective_date: "2021-01-01",
                    domains: ["lao-dong"],
                    effectiveness_status: "effective",
                    official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=139257",
                    quality_tier: "gold",
                  },
                ],
                pagination: { page: 1, limit: 10, total_items: 1, total_pages: 1 },
                facets: {
                  total_documents: 1,
                  counts_by_domain: [],
                  counts_by_doc_type: [],
                },
                as_of_date: "2025-01-01",
                degraded: catalogMode === "degraded",
                ...(catalogMode === "degraded"
                  ? { warning: "Search index warming up; fallback active." }
                  : {}),
              })
            );
            return;
          }

          if (pathname === "/api/law/effectiveness" && req.method === "POST") {
            const payload = JSON.parse(body) as {
              doc_uri_or_node_uri: string;
              as_of_date: string;
            };
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                uri: payload.doc_uri_or_node_uri,
                as_of_date: payload.as_of_date,
                effectiveness_status: "effective",
                valid_range: ["2021-01-01", null],
                modifying_edges: [],
                warnings: [],
              })
            );
            return;
          }

          if (pathname === "/api/law/case-law" && req.method === "GET") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                items: [
                  {
                    id: "al-01",
                    slug: "an-le-so-01-2016-al",
                    precedent_number: "01/2016/AL",
                    title: "Án lệ số 01/2016/AL",
                    decision_number: "220/QĐ-CA",
                    promulgated_date: "2016-04-06",
                    effective_date: "2016-06-01",
                    status: "active",
                    domain_slug: "hinh-su",
                    legal_issue: "Xác định đồng phạm",
                    situation_summary: "Tình huống án lệ",
                    legal_solution: "Giải pháp pháp lý",
                    source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01",
                    updated_at: "2025-01-01T00:00:00Z",
                    legal_basis_count: 1,
                    linked_legal_basis_count: 1,
                  },
                  {
                    id: "al-evil-1",
                    slug: "an-le-evil-subdomain",
                    precedent_number: "99/2025/AL",
                    title: "Spoofed portal host",
                    decision_number: null,
                    promulgated_date: null,
                    effective_date: null,
                    status: "active",
                    domain_slug: "dan-su",
                    legal_issue: "Test",
                    situation_summary: "Test",
                    legal_solution: "Test",
                    source_url: "https://anle.toaan.gov.vn.evil.com/phish",
                    updated_at: "2025-01-01T00:00:00Z",
                    legal_basis_count: 0,
                    linked_legal_basis_count: 0,
                  },
                  {
                    id: "al-evil-2",
                    slug: "an-le-evil-scheme",
                    precedent_number: "98/2025/AL",
                    title: "Insecure scheme",
                    decision_number: null,
                    promulgated_date: null,
                    effective_date: null,
                    status: "active",
                    domain_slug: "dan-su",
                    legal_issue: "Test",
                    situation_summary: "Test",
                    legal_solution: "Test",
                    source_url: "http://anle.toaan.gov.vn/insecure",
                    updated_at: "2025-01-01T00:00:00Z",
                    legal_basis_count: 0,
                    linked_legal_basis_count: 0,
                  },
                ],
                total: 3,
                page: 1,
                limit: 10,
                facets: { domains: [], statuses: [], years: [] },
              })
            );
            return;
          }

          if (pathname === "/api/law/templates" && req.method === "GET") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                items: [
                  {
                    id: "curated:hdld-khong-xac-dinh-thoi-han",
                    title: "Hợp đồng lao động không xác định thời hạn",
                    form_code: "HDLD-01",
                    source_type: "curated_contract",
                    domain: "lao-dong",
                    issuing_body: "DOS Legal",
                    legal_basis_doc_uri: "vn/luat/2019/45-2019-qh14",
                    legal_basis_doc_number: "45/2019/QH14",
                    effectiveness_status: "valid",
                    download_url: "https://dichvucong.gov.vn/forms/hdld.docx",
                    file_type: "docx",
                    reader_node_uri: null,
                    procedure_code: null,
                    docx_download_path:
                      "/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx",
                    updated_at: "2025-01-01T00:00:00Z",
                  },
                  {
                    id: "proc:evil-link",
                    title: "Template with untrusted download",
                    form_code: "EVIL-01",
                    source_type: "procedure_attachment",
                    domain: "dan-su",
                    issuing_body: null,
                    legal_basis_doc_uri: null,
                    legal_basis_doc_number: null,
                    effectiveness_status: "valid",
                    download_url: "javascript:alert(1)",
                    file_type: "docx",
                    reader_node_uri: null,
                    procedure_code: "P-1",
                    docx_download_path: "https://evil.example/payload.docx",
                    updated_at: "2025-01-01T00:00:00Z",
                  },
                ],
                pagination: { page: 1, limit: 10, total_items: 2, total_pages: 1 },
                as_of_date: "2025-01-01",
                filters: { q: null, domain: null, source_type: "all", status: "all" },
                available_domains: ["lao-dong"],
              })
            );
            return;
          }

          if (
            pathname ===
              "/api/law/templates/curated%3Ahdld-khong-xac-dinh-thoi-han" &&
            req.method === "GET"
          ) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                id: "curated:hdld-khong-xac-dinh-thoi-han",
                title: "Hợp đồng lao động không xác định thời hạn",
                form_code: "HDLD-01",
                source_type: "curated_contract",
                domain: "lao-dong",
                issuing_body: "DOS Legal",
                legal_basis_doc_uri: "vn/luat/2019/45-2019-qh14",
                legal_basis_doc_number: "45/2019/QH14",
                effectiveness_status: "valid",
                download_url: null,
                file_type: "docx",
                reader_node_uri: null,
                procedure_code: null,
                docx_download_path:
                  "/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx",
                updated_at: "2025-01-01T00:00:00Z",
                as_of_date: "2025-01-01",
                file_name: "hdld.docx",
                component_name: null,
                preview_text: "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM",
                legal_bases: [],
                source_url: null,
              })
            );
            return;
          }

          if (pathname === "/api/law/hs-codes" && req.method === "GET") {
            const headers: Record<string, string> = {
              "Content-Type": "application/json",
            };
            if (catalogMode === "no-store") {
              headers["Cache-Control"] = "no-store";
            }
            res.writeHead(200, headers);
            res.end(
              JSON.stringify({
                items: [
                  {
                    code: "84713020",
                    code_formatted: "8471.30.20",
                    parent_code: "847130",
                    level: 8,
                    chapter: "84",
                    description_vi: "Máy tính xách tay",
                    description_en: "Laptops including notebooks",
                    unit_vi: "Chiếc",
                    unit_en: "Unit",
                    source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
                    source_url: "https://customs.gov.vn/bieu-thue/84713020",
                    valid_range: ["2023-07-15", null],
                    mfn_rate_pct: 0,
                    mfn_rate_text: "0%",
                    best_fta_regime: "EVFTA",
                    best_fta_rate_pct: 0,
                    best_fta_rate_text: "0%",
                    best_fta_co_form: "EUR.1",
                    updated_at: "2026-01-01T00:00:00Z",
                  },
                ],
                total: 1,
                page: 1,
                limit: 20,
                as_of: "2026-01-01",
                ...(catalogMode === "degraded" ? { degraded: true } : {}),
              })
            );
            return;
          }

          if (pathname === "/api/law/hs-codes/84713020" && req.method === "GET") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                code: "84713020",
                code_formatted: "8471.30.20",
                parent_code: "847130",
                level: 8,
                chapter: "84",
                description_vi: "Máy tính xách tay",
                description_en: "Laptops including notebooks",
                unit_vi: "Chiếc",
                unit_en: "Unit",
                source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
                source_url: "https://customs.gov.vn/bieu-thue/84713020",
                valid_range: ["2023-07-15", null],
                updated_at: "2026-01-01T00:00:00Z",
                as_of: "2026-01-01",
                breadcrumb: [],
                children: [],
                rates: [
                  {
                    id: "rate-1",
                    hs_code: "84713020",
                    regime: "EVFTA",
                    rate_pct: 0,
                    rate_text: "0%",
                    in_quota_rate_pct: null,
                    out_quota_rate_pct: null,
                    co_form: "EUR.1",
                    source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
                    source_url: "https://customs.gov.vn/evfta/84713020",
                    notes: null,
                    effective_year: 2026,
                    valid_range: ["2026-01-01", "2026-12-31"],
                    updated_at: "2026-01-01T00:00:00Z",
                  },
                ],
                best_preferential_rate: null,
              })
            );
            return;
          }

          if (pathname === "/api/law/hs-codes/calculate" && req.method === "POST") {
            const payload = JSON.parse(body) as {
              hs_code: string;
              cif_value: number;
              currency?: string;
              exchange_rate_vnd?: number;
              regime?: string;
            };
            const rate = payload.exchange_rate_vnd ?? 1;
            const cifVnd = payload.currency === "USD" ? payload.cif_value * rate : payload.cif_value;
            const vatVnd = Math.round(cifVnd * 0.1);
            res.writeHead(200, {
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
            });
            res.end(
              JSON.stringify({
                hs_code: payload.hs_code,
                code_formatted: "8471.30.20",
                description_vi: "Máy tính xách tay",
                regime: payload.regime ?? "EVFTA",
                co_form: "EUR.1",
                as_of: "2026-01-01",
                cif_value: payload.cif_value,
                currency: payload.currency ?? "VND",
                exchange_rate_vnd: payload.currency === "USD" ? rate : null,
                cif_value_vnd: cifVnd,
                import_duty_rate_pct: 0,
                import_duty_rate_text: "0%",
                import_duty_vnd: 0,
                sct_rate_pct: null,
                sct_vnd: 0,
                vat_rate_pct: 10,
                vat_rate_text: "10%",
                vat_vnd: vatVnd,
                total_tax_vnd: vatVnd,
                landed_cost_vnd: cifVnd + vatVnd,
                source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
                notes: null,
              })
            );
            return;
          }

          if (pathname === "/api/law/procedures" && req.method === "GET") {
            res.writeHead(200, {
              "Content-Type": "application/json",
              ...(catalogMode === "no-store" ? { "Cache-Control": "no-store" } : {}),
            });
            res.end(
              JSON.stringify({
                items: [
                  {
                    id: "proc-1",
                    dvcqg_id: "12345",
                    procedure_code: "2.002043",
                    slug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
                    name: "Đăng ký thành lập công ty cổ phần",
                    formality_type: "Cấp mới",
                    state: "active",
                    decision_number: "1234/QĐ-BKHĐT",
                    decision_date: "2024-01-01",
                    publication_date: "2024-01-05",
                    promulgating_agency_code: "BKHDT",
                    promulgating_agency_name: "Bộ Kế hoạch và Đầu tư",
                    executing_agencies: "Phòng Đăng ký kinh doanh",
                    is_ministry: false,
                    is_province: true,
                    is_ward: false,
                    is_other_agency: false,
                    is_full_process: true,
                    is_non_territorial: false,
                    is_offline_only: false,
                    categories: ["Doanh nghiệp"],
                    source_url:
                      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
                    source_updated_at: "2026-01-01T00:00:00Z",
                    legal_basis_count: 2,
                    linked_legal_basis_count: 2,
                    has_drift_alert: false,
                  },
                  {
                    id: "proc-2",
                    dvcqg_id: "99999",
                    procedure_code: "2.999999",
                    slug: "2-999999-spoofed",
                    name: "Thủ tục có URL giả mạo",
                    formality_type: "Cấp mới",
                    state: "active",
                    decision_number: null,
                    decision_date: null,
                    publication_date: null,
                    promulgating_agency_code: null,
                    promulgating_agency_name: null,
                    executing_agencies: null,
                    is_ministry: false,
                    is_province: true,
                    is_ward: false,
                    is_other_agency: false,
                    is_full_process: false,
                    is_non_territorial: false,
                    is_offline_only: false,
                    categories: [],
                    source_url: "https://dichvucong.gov.vn.evil.com/phish",
                    source_updated_at: null,
                    legal_basis_count: 0,
                    linked_legal_basis_count: 0,
                    has_drift_alert: true,
                  },
                ],
                pagination: {
                  page: 1,
                  page_size: 20,
                  total_items: 2,
                  total_pages: 1,
                },
                filters: {
                  q: parsedUrl.searchParams.get("q"),
                  level: null,
                  agency_code: null,
                  category: null,
                  full_process: null,
                },
                ...(catalogMode === "degraded" ? { degraded: true } : {}),
              })
            );
            return;
          }

          if (pathname === "/api/law/procedures/2.002043" && req.method === "GET") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                id: "proc-1",
                dvcqg_id: "12345",
                procedure_code: "2.002043",
                slug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
                name: "Đăng ký thành lập công ty cổ phần",
                formality_type: "Cấp mới",
                state: "active",
                decision_number: "1234/QĐ-BKHĐT",
                decision_date: "2024-01-01",
                publication_date: "2024-01-05",
                promulgating_agency_code: "BKHDT",
                promulgating_agency_name: "Bộ Kế hoạch và Đầu tư",
                executing_agencies: "Phòng Đăng ký kinh doanh",
                is_ministry: false,
                is_province: true,
                is_ward: false,
                is_other_agency: false,
                is_full_process: true,
                is_non_territorial: false,
                is_offline_only: false,
                categories: ["Doanh nghiệp"],
                source_url:
                  "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
                source_updated_at: "2026-01-01T00:00:00Z",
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
                as_of_date: "2026-01-01",
                content_sha256: "abc123",
              })
            );
            return;
          }

          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
        };

        if (delayMs > 0) {
          setTimeout(respond, delayMs);
        } else {
          respond();
        }
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    baseUrl = `http://127.0.0.1:${addr.port}/api/law`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("rejects hardcoded dos_sk_... API keys in client config and headers", () => {
    assert.throws(
      () =>
        new MobileDosLawClient({
          mode: "bff",
          baseUrl,
          apiKey: "dos_sk_live_123456",
        } as unknown as ConstructorParameters<typeof MobileDosLawClient>[0]),
      MobileSecurityError
    );

    assert.throws(
      () =>
        new MobileDosLawClient({
          mode: "bff",
          baseUrl,
          defaultHeaders: {
            Authorization: "Bearer dos_sk_live_123456",
          },
        }),
      MobileSecurityError
    );

    assert.throws(
      () =>
        new MobileDosLawClient({
          mode: "bff",
          baseUrl,
          defaultHeaders: {
            "X-API-Key": "static-key",
          },
        }),
      MobileSecurityError
    );

    assert.throws(
      () =>
        new MobileDosLawClient({
          mode: "bff",
          baseUrl: `${baseUrl}?key=dos_sk_live_123456`,
        }),
      MobileSecurityError
    );
  });

  it("rejects dos_sk_... returned by getSessionToken() before sending HTTP", async () => {
    const startCount = requests.length;
    const client = createMobileDosLawClient({
      mode: "bff",
      baseUrl,
      getSessionToken: async () => "dos_sk_live_leaked_key",
    });

    await assert.rejects(
      () => client.browseCatalog({ q: "lao động" }),
      MobileSecurityError
    );

    const bearerClient = createMobileDosLawClient({
      mode: "bff",
      baseUrl,
      getSessionToken: async () => "Bearer dos_sk_test_leaked_key",
    });

    await assert.rejects(
      () => bearerClient.browseCatalog({ q: "lao động" }),
      MobileSecurityError
    );

    assert.equal(requests.length, startCount);
  });

  it("validates HTTPS and exact loopback URLs while rejecting non-loopback http:// and DNS bypasses", () => {
    assert.equal(
      validateMobileBaseUrl("https://api.dos.ai/v1/law/"),
      "https://api.dos.ai/v1/law"
    );
    assert.equal(
      validateMobileBaseUrl("http://127.0.0.1:3000/api/law"),
      "http://127.0.0.1:3000/api/law"
    );
    assert.equal(
      validateMobileBaseUrl("http://localhost:3000/api/law"),
      "http://localhost:3000/api/law"
    );
    assert.equal(
      validateMobileBaseUrl("http://[::1]:3000/api/law"),
      "http://[::1]:3000/api/law"
    );

    for (const bad of [
      "http://api.dos.ai/v1/law",
      "http://localhost.evil.com/api/law",
      "http://127.0.0.1.nip.io/api/law",
      "http://0.0.0.0:3000/api/law",
      "https://user:pass@api.dos.ai/v1/law",
      "https://your-bff.example/api/law?v=1",
      "https://your-bff.example/api/law#frag",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "",
    ]) {
      assert.throws(() => validateMobileBaseUrl(bad), InvalidMobileBaseUrlError);
    }
  });

  it("executes all 5 mobile-safe legal ops with BFF session auth and validations", async () => {
    catalogMode = "normal";
    const client = createMobileDosLawClient({
      mode: "bff",
      baseUrl,
      getSessionToken: async () => "mobile_jwt_session_abc123",
    });

    // 1. searchLaws
    const searchRes = await client.searchLaws({ query: "hợp đồng lao động" });
    assert.equal(searchRes.evidence.length, 1);
    const card = formatEvidenceCard(searchRes.evidence[0]!);
    assert.equal(card.vbhnBadge?.code, "VBHN");
    assert.equal(
      card.safeOfficialUrl,
      "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=1"
    );
    assert.equal(
      requests[requests.length - 1]?.authorization,
      "Bearer mobile_jwt_session_abc123"
    );

    // 2. browseCatalog
    const catalogRes = await client.browseCatalog({ q: "Bộ luật Lao động" });
    assert.equal(catalogRes.degraded, false);
    assert.equal(catalogRes.degradedWarning, null);
    assert.equal(catalogRes.items.length, 1);

    // 3. checkEffectiveness (VBHN badge + canonical URI)
    const effRes = await client.checkEffectiveness({
      doc_uri_or_node_uri: "vn/vbhn/2020/01-vbhn-vpqh",
      as_of_date: "2025-01-01",
    });
    assert.equal(effRes.effectiveness_status, "effective");
    assert.equal(effRes.isConsolidatedText, true);
    assert.equal(effRes.vbhnBadge?.code, "VBHN");

    // Pre-HTTP invalid canonical URI rejection
    const beforeBadUri = requests.length;
    await assert.rejects(
      () =>
        client.checkEffectiveness({
          doc_uri_or_node_uri: "../not-a-canonical-uri",
          as_of_date: "2025-01-01",
        }),
      RangeError
    );
    assert.equal(requests.length, beforeBadUri);

    // 4. searchPrecedents (anle.toaan.gov.vn allowlist guard)
    const precedents = await client.searchPrecedents({ q: "đồng phạm" });
    assert.equal(precedents.items.length, 3);
    assert.equal(precedents.items[0]?.source_url_verified, true);
    assert.equal(
      precedents.items[0]?.safe_source_url,
      "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01"
    );
    assert.equal(precedents.items[1]?.source_url_verified, false);
    assert.equal(precedents.items[1]?.safe_source_url, null);
    assert.equal(precedents.items[2]?.source_url_verified, false);
    assert.equal(precedents.items[2]?.safe_source_url, null);

    // 5. listTemplates & getTemplate (.docx URL validation)
    const templates = await client.listTemplates({ q: "lao động" });
    assert.equal(templates.items.length, 2);
    assert.equal(
      templates.items[0]?.safe_docx_url,
      `${baseUrl}/templates/curated%3Ahdld-khong-xac-dinh-thoi-han/docx`
    );
    assert.equal(
      templates.items[0]?.safe_download_url,
      "https://dichvucong.gov.vn/forms/hdld.docx"
    );
    assert.equal(templates.items[1]?.safe_docx_url, null);
    assert.equal(templates.items[1]?.safe_download_url, null);

    const detail = await client.getTemplate(
      "curated:hdld-khong-xac-dinh-thoi-han"
    );
    assert.equal(
      detail.safe_docx_url,
      `${baseUrl}/templates/curated%3Ahdld-khong-xac-dinh-thoi-han/docx`
    );
  });

  it("rejects browseCatalog q > 160 chars or whitespace-only pre-HTTP", async () => {
    const startCount = requests.length;
    const client = createMobileDosLawClient({
      mode: "direct-free",
      baseUrl,
    });

    await assert.rejects(
      () => client.browseCatalog({ q: "a".repeat(161) }),
      RangeError
    );
    await assert.rejects(
      () => client.browseCatalog({ q: "   " }),
      RangeError
    );
    assert.equal(requests.length, startCount);
  });

  it("never caches degraded: true or Cache-Control: no-store responses, while caching normal responses with TTL & LRU", async () => {
    let fakeNow = 1_000_000;
    const client = createMobileDosLawClient({
      mode: "direct-free",
      baseUrl,
      cache: { maxEntries: 2, ttlMs: 10_000 },
      now: () => fakeNow,
    });

    // Normal response is cached
    catalogMode = "normal";
    const beforeNormal = requests.length;
    await client.browseCatalog({ q: "cache-hit" });
    await client.browseCatalog({ q: "cache-hit" });
    assert.equal(requests.length - beforeNormal, 1);
    assert.equal(client.getCacheSize(), 1);

    // TTL expiry triggers fresh fetch
    fakeNow += 15_000;
    await client.browseCatalog({ q: "cache-hit" });
    assert.equal(requests.length - beforeNormal, 2);

    // LRU eviction (maxEntries = 2)
    await client.browseCatalog({ q: "entry-2" });
    await client.browseCatalog({ q: "entry-3" });
    assert.equal(client.getCacheSize(), 2);

    // degraded: true MUST NOT be cached
    catalogMode = "degraded";
    const beforeDegraded = requests.length;
    const degradedRes1 = await client.browseCatalog({ q: "degraded-q" });
    const degradedRes2 = await client.browseCatalog({ q: "degraded-q" });
    assert.equal(degradedRes1.degraded, true);
    assert.ok(degradedRes1.degradedWarning?.includes("Search index warming up"));
    assert.equal(degradedRes2.degraded, true);
    assert.equal(requests.length - beforeDegraded, 2);

    const banner = formatDegradedBanner(
      degradedRes1.degraded,
      degradedRes1.degradedWarning
    );
    assert.equal(banner.visible, true);
    assert.equal(banner.severity, "warning");

    // Cache-Control: no-store MUST NOT be cached
    catalogMode = "no-store";
    const beforeNoStore = requests.length;
    await client.browseCatalog({ q: "no-store-q" });
    await client.browseCatalog({ q: "no-store-q" });
    assert.equal(requests.length - beforeNoStore, 2);

    catalogMode = "normal";
  });

  it("clears cache on session token switch and clones cached responses", async () => {
    catalogMode = "normal";
    let activeToken = "session_user_A_token";
    const client = createMobileDosLawClient({
      mode: "bff",
      baseUrl,
      getSessionToken: async () => activeToken,
    });

    const beforeFirst = requests.length;
    const first = await client.browseCatalog({ q: "user-isolation" });
    first.items.push({ ...first.items[0]!, doc_number: "MUTATED" });

    // Same user hits cache and receives an unmutated clone
    const second = await client.browseCatalog({ q: "user-isolation" });
    assert.equal(requests.length - beforeFirst, 1);
    assert.equal(second.items.length, 1);

    // Switching user token clears cache and fetches fresh response
    activeToken = "session_user_B_token";
    await client.browseCatalog({ q: "user-isolation" });
    assert.equal(requests.length - beforeFirst, 2);
  });

  it("supports AbortSignal cancellation (pre-aborted and mid-flight)", async () => {
    const client = createMobileDosLawClient({
      mode: "direct-free",
      baseUrl,
      cache: { maxEntries: 0 },
    });

    // Pre-aborted signal makes 0 HTTP requests
    const preAborted = new AbortController();
    preAborted.abort();
    const beforePre = requests.length;
    await assert.rejects(
      () => client.browseCatalog({ q: "abort-pre" }, { signal: preAborted.signal }),
      (err: unknown) => err instanceof Error && err.name === "AbortError"
    );
    assert.equal(requests.length, beforePre);

    // Mid-flight abort
    delayMs = 200;
    try {
      const midController = new AbortController();
      setTimeout(() => midController.abort(), 30);
      await assert.rejects(
        () =>
          client.browseCatalog(
            { q: "abort-mid" },
            { signal: midController.signal }
          ),
        (err: unknown) => err instanceof Error && err.name === "AbortError"
      );
    } finally {
      delayMs = 0;
    }
  });

  it("redacts secrets in redactMobileSecrets and MobileLawApiError", async () => {
    const redacted = redactMobileSecrets(
      "Failed with _dos_sk_live_abc123 Authorization: Bearer my_secret_jwt_999 X-API-Key: k_123",
      ["custom_session_token_xyz"]
    );
    assert.equal(redacted.includes("dos_sk_live_abc123"), false);
    assert.equal(redacted.includes("my_secret_jwt_999"), false);
    assert.equal(redacted.includes("k_123"), false);

    // Trigger upstream error containing secrets via custom fetch
    const leakClient = createMobileDosLawClient({
      mode: "bff",
      baseUrl,
      getSessionToken: async () => "mobile_jwt_secret_token_abc",
      fetch: async () =>
        new Response(
          JSON.stringify({
            error: {
              code: "UNAUTHORIZED",
              message:
                "Rejected dos_sk_live_secret999 and mobile_jwt_secret_token_abc",
            },
          }),
          {
            status: 401,
            headers: {
              "content-type": "application/json",
              "x-request-id": "req-401",
            },
          }
        ),
    });

    await assert.rejects(
      () => leakClient.browseCatalog({ q: "leak-test" }),
      (err: unknown) => {
        assert.ok(err instanceof MobileLawApiError);
        assert.equal(err.status, 401);
        assert.equal(err.requestId, "req-401");
        assert.equal(err.message.includes("dos_sk_live_secret999"), false);
        assert.equal(
          err.message.includes("mobile_jwt_secret_token_abc"),
          false
        );
        return true;
      }
    );
  });

  it("validates view-model helpers formatVbhnBadge and isSafeExternalLegalUrl", () => {
    assert.equal(formatVbhnBadge("vn/luat/2019/45-2019-qh14", "45/2019/QH14"), null);
    assert.equal(formatVbhnBadge("vn/vbhn/2020/01-vbhn-vpqh", null)?.code, "VBHN");
    assert.equal(formatVbhnBadge(null, "12/VBHN-BTC")?.code, "VBHN");

    assert.equal(
      isSafeExternalLegalUrl("https://anle.toaan.gov.vn/webcenter/portal/anle"),
      true
    );
    assert.equal(isSafeExternalLegalUrl("https://vbpl.vn/TW/Pages/home.aspx"), true);
    assert.equal(
      isSafeExternalLegalUrl("https://evil.example/phish.docx"),
      false
    );
    assert.equal(isSafeExternalLegalUrl("javascript:alert(1)"), false);
    assert.equal(
      isSafeExternalLegalUrl("https://your-bff.example/api/law/templates/curated:a/docx", {
        allowedOrigins: ["https://your-bff.example"],
      }),
      true
    );
  });

  it("rejects non-JSON 2xx responses (e.g. captive portal HTML) without caching", async () => {
    const htmlClient = createMobileDosLawClient({
      mode: "direct-free",
      baseUrl,
      fetch: async () =>
        new Response("<html><body>Captive Portal</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    });

    await assert.rejects(
      () => htmlClient.browseCatalog({ q: "captive-portal" }),
      (err: unknown) => {
        assert.ok(err instanceof MobileLawApiError);
        assert.equal(err.code, "INVALID_RESPONSE");
        assert.equal(err.status, 200);
        return true;
      }
    );
    assert.equal(htmlClient.getCacheSize(), 0);
  });

  it("supports HS Code/FTA search, detail, and tariff calculation with pre-HTTP validation, cache bypass, and EN/VI disclaimers", async () => {
    catalogMode = "normal";
    const client = createMobileDosLawClient({
      mode: "bff",
      baseUrl,
      getSessionToken: async () => "mobile_jwt_hs_token",
    });

    const hsList = await client.searchHsCodes({
      q: "máy tính xách tay",
      chapter: "84",
      level: 8,
      regime: "EVFTA",
    });
    assert.equal(hsList.items.length, 1);
    assert.equal(hsList.items[0]?.code, "84713020");
    assert.equal(
      hsList.items[0]?.safe_source_url,
      "https://customs.gov.vn/bieu-thue/84713020"
    );
    assert.ok(hsList.disclaimer.en.includes("not a binding customs ruling"));
    assert.ok(hsList.disclaimer.vi.includes("tham khảo"));

    const hsCard = formatHsCodeCard(hsList.items[0]!);
    assert.equal(hsCard.bestFtaRegime, "EVFTA");
    assert.equal(hsCard.bestFtaCoForm, "EUR.1");

    // Normalizes dotted HS code before HTTP
    const hsDetail = await client.getHsCodeDetail("8471.30.20", {
      regime: "EVFTA",
      as_of: "2026-01-01",
    });
    assert.equal(hsDetail.code, "84713020");
    assert.equal(hsDetail.rates.length, 1);
    assert.equal(
      hsDetail.rates[0]?.safe_source_url,
      "https://customs.gov.vn/evfta/84713020"
    );
    assert.ok(hsDetail.disclaimer.en.length > 20);

    // Tariff calculation (no-store response must not be cached)
    const beforeCalc = requests.length;
    const calc = await client.calculateHsTariff({
      hs_code: "8471.30.20",
      cif_value: 1000,
      currency: "USD",
      exchange_rate_vnd: 25_000,
      regime: "EVFTA",
    });
    assert.equal(calc.cif_value_vnd, 25_000_000);
    assert.equal(calc.vat_vnd, 2_500_000);
    assert.equal(calc.landed_cost_vnd, 27_500_000);
    const calcVm = formatHsTariffCalculation(calc);
    assert.equal(calcVm.landedCostVnd, 27_500_000);

    // Repeat call hits network again because calculate returns Cache-Control: no-store
    await client.calculateHsTariff({
      hs_code: "8471.30.20",
      cif_value: 1000,
      currency: "USD",
      exchange_rate_vnd: 25_000,
      regime: "EVFTA",
    });
    assert.equal(requests.length - beforeCalc, 2);

    // Pre-HTTP validation rejects bad HS code, missing USD exchange rate, bad chapter
    const beforeInvalid = requests.length;
    await assert.rejects(() => client.getHsCodeDetail("123"), RangeError);
    await assert.rejects(
      () => client.searchHsCodes({ chapter: "8A" }),
      RangeError
    );
    await assert.rejects(
      () =>
        client.calculateHsTariff({
          hs_code: "84713020",
          cif_value: 1000,
          currency: "USD",
        }),
      RangeError
    );
    assert.equal(requests.length, beforeInvalid);

    // Degraded HS search must NOT be cached
    catalogMode = "degraded";
    const beforeDegraded = requests.length;
    await client.searchHsCodes({ q: "degraded-hs" });
    await client.searchHsCodes({ q: "degraded-hs" });
    assert.equal(requests.length - beforeDegraded, 2);
    catalogMode = "normal";
  });

  it("supports TTHC procedures search & detail with strict https://dichvucong.gov.vn/ allowlist, pre-HTTP guards, and EN/VI disclaimers", async () => {
    catalogMode = "normal";
    const client = createMobileDosLawClient({
      mode: "bff",
      baseUrl,
      getSessionToken: async () => "mobile_jwt_tthc_token",
    });

    const list = await client.searchProcedures({
      q: "đăng ký doanh nghiệp",
      level: "province",
      full_process: true,
      page_size: 20,
    });
    assert.equal(list.items.length, 2);
    assert.equal(list.items[0]?.source_url_verified, true);
    assert.equal(
      list.items[0]?.safe_source_url,
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043"
    );
    // Spoofed suffix domain MUST be rejected by strict DVCQG allowlist
    assert.equal(list.items[1]?.source_url_verified, false);
    assert.equal(list.items[1]?.safe_source_url, null);
    assert.ok(list.disclaimer.en.includes("https://dichvucong.gov.vn/"));
    assert.ok(list.disclaimer.vi.includes("https://dichvucong.gov.vn/"));

    const procCard = formatProcedureCard(list.items[0]!);
    assert.equal(procCard.hasVerifiedPortalUrl, true);
    assert.equal(procCard.procedureCode, "2.002043");

    const detail = await client.getProcedure("2.002043", {
      as_of_date: "2026-01-01",
    });
    assert.equal(detail.procedure_code, "2.002043");
    assert.equal(detail.source_url_verified, true);
    assert.ok(detail.safe_source_url?.startsWith("https://dichvucong.gov.vn/"));

    // Strict DVCQG URL allowlist edge cases
    assert.equal(sanitizeDvcqgPortalUrl("http://dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgPortalUrl("https://sub.dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgPortalUrl("https://dichvucong.gov.vn:8443/p/home"), null);
    assert.equal(sanitizeDvcqgPortalUrl("https://user@dichvucong.gov.vn/p/home"), null);

    // Pre-HTTP rejection of path traversal / invalid procedure code / page > 1000
    const beforeInvalid = requests.length;
    await assert.rejects(() => client.getProcedure("../etc/passwd"), RangeError);
    await assert.rejects(() => client.getProcedure(".."), RangeError);
    await assert.rejects(
      () => client.searchProcedures({ page_size: 51 }),
      RangeError
    );
    await assert.rejects(
      () => client.searchProcedures({ page: 1001 }),
      RangeError
    );
    assert.equal(requests.length, beforeInvalid);

    // Boundary pages 201 and 1000 are accepted
    const page201 = await client.searchProcedures({ page: 201 });
    assert.equal(page201.items.length, 2);
    const page1000 = await client.searchProcedures({ page: 1000 });
    assert.equal(page1000.items.length, 2);

    // Degraded TTHC search must NOT be cached
    catalogMode = "degraded";
    const beforeDegraded = requests.length;
    await client.searchProcedures({ q: "degraded-proc" });
    await client.searchProcedures({ q: "degraded-proc" });
    assert.equal(requests.length - beforeDegraded, 2);
    catalogMode = "normal";
  });
});
