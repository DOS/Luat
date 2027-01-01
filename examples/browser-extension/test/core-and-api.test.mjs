import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, test } from "node:test";

import {
  BETA_API_BASE_URL,
  CANONICAL_545_PROCEDURES,
  CANONICAL_MCP_TOOLS,
  CANONICAL_REST_V1_OPERATIONS,
  CURATED_CONTRACT_CATEGORIES,
  DECREE_117_RATES,
  DEFAULT_API_BASE_URL,
  HS_TARIFF_DISCLAIMERS,
  HS_TARIFF_REGIMES,
  MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER_VI,
  PROCEDURE_DISCLAIMERS,
  PROCEDURE_LEVELS,
  TEMPLATE_LANGUAGES,
  TEMPLATE_SOURCE_FILTERS,
  TEMPLATE_SOURCE_TYPES,
  VERTICAL_COMPLIANCE_DISCLAIMERS,
  assertAllowedApiBaseUrl,
  calculateDecree117Withholding,
  classifyRiskGate,
  detect545TthcAndHsInText,
  detectHsCode8,
  detectProcedureCode,
  detectSelectionIntent,
  extractVndAmounts,
  formatHsCodeDisplay,
  getCanonical545Procedure,
  isAllowedApiBaseUrl,
  isConsolidatedVbhn,
  isOfficialDvcqgUrl,
  isOfficialPrecedentUrl,
  isProcedureSlug,
  isValidCaseLawSlug,
  isValidCuratedTemplateId,
  isValidDocxDownloadPath,
  isValidHsCode,
  isValidIsoDate,
  isValidPeriodYm,
  isValidProcedureCodeOrSlug,
  isValidTaxCode,
  isValidTemplateId,
  isValidUuid,
  normalizeHsCodeInput,
  partitionOperativeAndVbhn,
  redactSecrets,
  sanitizeDvcqgSourceUrl,
  sanitizeOfficialGovDownloadUrl,
  scanVietnamVerticalCompliance,
  summarizeProcedureDrift,
} from "../src/core.mjs";
import {
  DosLawExtensionApiError,
  createDosLawExtensionClient,
} from "../src/api-client.mjs";

const RETIRED_HOST_URL = ["https://", "law", ".dos.ai/v1/law"].join("");

describe("core.mjs — constants & validators", () => {
  test("exports canonical production & beta API base URLs", () => {
    assert.equal(DEFAULT_API_BASE_URL, "https://api.dos.ai/v1/law");
    assert.equal(BETA_API_BASE_URL, "https://beta-api.dos.ai/v1/law");
  });

  test("isValidTaxCode accepts 10-digit MST, 10-3 branch MST, and 12-digit CCCD", () => {
    assert.equal(isValidTaxCode("0101234567"), true);
    assert.equal(isValidTaxCode("0101234567-001"), true);
    assert.equal(isValidTaxCode("001090012345"), true);
    assert.equal(isValidTaxCode(" 0101234567 "), true);

    assert.equal(isValidTaxCode(""), false);
    assert.equal(isValidTaxCode("123456789"), false);
    assert.equal(isValidTaxCode("12345678901"), false);
    assert.equal(isValidTaxCode("1234567890123"), false);
    assert.equal(isValidTaxCode("0101234567-01"), false);
    assert.equal(isValidTaxCode("010123456A"), false);
    assert.equal(isValidTaxCode(null), false);
  });

  test("isValidTemplateId enforces proc:/app: prefix, charset, and 5..200 length", () => {
    assert.equal(isValidTemplateId("proc:1.000123-mau-01"), true);
    assert.equal(isValidTemplateId("app:a"), true);
    assert.equal(isValidTemplateId("app:nd-123-2020_phu_luc_01"), true);

    assert.equal(isValidTemplateId("app:"), false);
    assert.equal(isValidTemplateId("other:1.000123"), false);
    assert.equal(isValidTemplateId("proc:-leading-dash"), false);
    assert.equal(isValidTemplateId("proc:bad/path"), false);
    assert.equal(isValidTemplateId("proc:" + "a".repeat(200)), false);
    assert.equal(isValidTemplateId(12345), false);
  });

  test("isValidCaseLawSlug enforces lowercase kebab-case ASCII (3..160 chars)", () => {
    assert.equal(isValidCaseLawSlug("an-le-so-01-2016-al"), true);
    assert.equal(isValidCaseLawSlug("abc"), true);

    assert.equal(isValidCaseLawSlug("ab"), false);
    assert.equal(isValidCaseLawSlug("An-Le-01"), false);
    assert.equal(isValidCaseLawSlug("an-le-"), false);
    assert.equal(isValidCaseLawSlug("an--le"), false);
    assert.equal(isValidCaseLawSlug("../etc/passwd"), false);
    assert.equal(isValidCaseLawSlug("a".repeat(161)), false);
    assert.equal(isValidCaseLawSlug(undefined), false);
  });

  test("isValidIsoDate rejects non-existent calendar dates", () => {
    assert.equal(isValidIsoDate("2025-07-01"), true);
    assert.equal(isValidIsoDate("2024-02-29"), true);
    assert.equal(isValidIsoDate("2025-02-29"), false);
    assert.equal(isValidIsoDate("2025-13-01"), false);
    assert.equal(isValidIsoDate("2025/07/01"), false);
  });
});

describe("core.mjs — URL sanitizers & SSRF guards", () => {
  test("sanitizeOfficialGovDownloadUrl permits only HTTPS *.gov.vn, vbpl.vn, quochoi.vn", () => {
    assert.equal(
      sanitizeOfficialGovDownloadUrl(
        "https://dichvucong.gov.vn/p/home/dvc-download.pdf?id=1"
      ),
      "https://dichvucong.gov.vn/p/home/dvc-download.pdf?id=1"
    );
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"),
      "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"
    );
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://quochoi.vn/files/luat-48-2024.pdf"),
      "https://quochoi.vn/files/luat-48-2024.pdf"
    );
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://mof.gov.vn:443/mau-01.docx"),
      "https://mof.gov.vn/mau-01.docx"
    );

    // Rejections
    assert.equal(sanitizeOfficialGovDownloadUrl("http://vbpl.vn/file.pdf"), null);
    assert.equal(sanitizeOfficialGovDownloadUrl("https://evilgov.vn/file.pdf"), null);
    assert.equal(sanitizeOfficialGovDownloadUrl("https://vbpl.vn.evil.com/file.pdf"), null);
    assert.equal(sanitizeOfficialGovDownloadUrl("https://gov.vn/file.pdf"), null);
    assert.equal(sanitizeOfficialGovDownloadUrl("https://user:pass@vbpl.vn/file.pdf"), null);
    assert.equal(sanitizeOfficialGovDownloadUrl("https://vbpl.vn:8443/file.pdf"), null);
    assert.equal(sanitizeOfficialGovDownloadUrl("https://vbpl.vn/file.pdf\r\nX-Inject: 1"), null);
    assert.equal(sanitizeOfficialGovDownloadUrl("https://vbpl.vn/file with space.pdf"), null);
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://vbpl.vn/" + "a".repeat(2040)),
      null
    );
  });

  test("isOfficialPrecedentUrl pins strictly to https://anle.toaan.gov.vn", () => {
    assert.equal(
      isOfficialPrecedentUrl("https://anle.toaan.gov.vn/webcenter/portal/anle/home"),
      true
    );
    assert.equal(isOfficialPrecedentUrl("http://anle.toaan.gov.vn/anle"), false);
    assert.equal(isOfficialPrecedentUrl("https://toaan.gov.vn/anle"), false);
    assert.equal(isOfficialPrecedentUrl("https://anle.toaan.gov.vn.evil.com/x"), false);
    assert.equal(isOfficialPrecedentUrl("https://user@anle.toaan.gov.vn/x"), false);
    assert.equal(isOfficialPrecedentUrl("https://anle.toaan.gov.vn:8443/x"), false);
    assert.equal(isOfficialPrecedentUrl("https://anle.toaan.gov.vn/x\n"), false);
  });

  test("isAllowedApiBaseUrl pins to api.dos.ai, beta-api.dos.ai, and loopback HTTP only", () => {
    assert.equal(isAllowedApiBaseUrl("https://api.dos.ai/v1/law"), true);
    assert.equal(isAllowedApiBaseUrl("https://beta-api.dos.ai/v1/law"), true);
    assert.equal(isAllowedApiBaseUrl("http://127.0.0.1:8787/v1/law"), true);
    assert.equal(isAllowedApiBaseUrl("http://localhost:3000/v1/law"), true);
    assert.equal(isAllowedApiBaseUrl("http://[::1]:8080/v1/law"), true);

    assert.equal(isAllowedApiBaseUrl(RETIRED_HOST_URL), false);
    assert.equal(isAllowedApiBaseUrl("https://evil.example.com/v1/law"), false);
    assert.equal(isAllowedApiBaseUrl("http://api.dos.ai/v1/law"), false);
    assert.equal(isAllowedApiBaseUrl("http://169.254.169.254/latest/meta-data"), false);
    assert.equal(isAllowedApiBaseUrl("https://user:pass@api.dos.ai/v1/law"), false);
    assert.equal(isAllowedApiBaseUrl("https://api.dos.ai/v1/law?x=1"), false);
    assert.equal(isAllowedApiBaseUrl("https://api.dos.ai/v1/law#frag"), false);
    assert.equal(isAllowedApiBaseUrl("https://api.dos.ai:8443/v1/law"), false);
    assert.equal(isAllowedApiBaseUrl("file:///etc/passwd"), false);

    assert.equal(
      assertAllowedApiBaseUrl("https://api.dos.ai/v1/law///"),
      "https://api.dos.ai/v1/law"
    );
    assert.throws(() => assertAllowedApiBaseUrl(RETIRED_HOST_URL), /Disallowed/);
  });

  test("redactSecrets strips dos_sk_ keys, Bearer tokens, and caller secrets", () => {
    const fakeKey = ["dos_sk", "live_secret_987654321"].join("_");
    const input = `Auth failed: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig and key=${fakeKey} custom=my-super-secret`;
    const redacted = redactSecrets(input, ["my-super-secret"]);

    assert.equal(redacted.includes("eyJhbGciOiJIUzI1NiJ9"), false);
    assert.equal(redacted.includes("live_secret_987654321"), false);
    assert.equal(redacted.includes("my-super-secret"), false);
    assert.match(redacted, /Bearer \[REDACTED\]/);
    assert.match(redacted, /dos_sk_\[REDACTED\]/);
  });
});

describe("core.mjs — detectSelectionIntent, classifyRiskGate & VBHN separation", () => {
  test("detectSelectionIntent classifies all 6 intents accurately", () => {
    assert.deepEqual(detectSelectionIntent("  proc:1.000123-mau-01  "), {
      intent: "template_id",
      normalized: "proc:1.000123-mau-01",
      raw: "  proc:1.000123-mau-01  ",
    });

    assert.equal(
      detectSelectionIntent("vn/nd/2020/123-nd-cp/art-10/cl-2").intent,
      "canonical_uri"
    );

    assert.equal(detectSelectionIntent("0101234567").intent, "mst");
    assert.equal(detectSelectionIntent("0101234567-001").intent, "mst");
    assert.equal(detectSelectionIntent("001090012345").intent, "mst");
    const prefixed = detectSelectionIntent("MST: 0101234567");
    assert.equal(prefixed.intent, "mst");
    assert.equal(prefixed.normalized, "0101234567");

    assert.equal(detectSelectionIntent("Án lệ số 01/2016/AL").intent, "precedent");
    assert.equal(detectSelectionIntent("Án lệ số 5").intent, "precedent");
    assert.equal(detectSelectionIntent("an-le-so-01-2016-al").intent, "precedent");

    assert.equal(detectSelectionIntent("Nghị định 123/2020/NĐ-CP").intent, "citation");
    assert.equal(detectSelectionIntent("Luật 48/2024/QH15").intent, "citation");
    assert.equal(detectSelectionIntent("Thông tư 78/2021/TT-BTC").intent, "citation");
    assert.equal(detectSelectionIntent("Chỉ thị 16 năm 2020").intent, "citation");
    assert.equal(
      detectSelectionIntent("Điều 10 Bộ luật Lao động 2019").intent,
      "citation"
    );

    assert.equal(
      detectSelectionIntent("hóa đơn điện tử khởi tạo từ máy tính tiền").intent,
      "keyword"
    );
    assert.equal(detectSelectionIntent("   ").intent, "keyword");
  });

  test("classifyRiskGate is strictly fail-closed across canonical OpenAPI & conflicting fields", () => {
    assert.equal(classifyRiskGate(null).decision, "REFUSE");
    assert.equal(classifyRiskGate(undefined).decision, "REFUSE");
    assert.equal(classifyRiskGate({ overall_status: "revoked" }).decision, "REFUSE");
    assert.equal(classifyRiskGate({ overall_status: "not_found" }).decision, "REFUSE");
    assert.equal(
      classifyRiskGate({ temporal_verdict: "seller_not_found" }).decision,
      "REFUSE"
    );

    // Conflicting fields must fail closed (never ALLOW)
    assert.equal(
      classifyRiskGate({ overall_status: "low", status: "revoked" }).decision,
      "REFUSE"
    );
    assert.equal(
      classifyRiskGate({ overall_status: "low", risk_level: "high" }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "low",
        temporal_verdict: "unrecognized_verdict",
      }).decision,
      "HOLD"
    );

    assert.equal(classifyRiskGate({}).decision, "HOLD");
    assert.equal(classifyRiskGate({ overall_status: "mystery" }).decision, "HOLD");
    assert.equal(classifyRiskGate({ overall_status: "high" }).decision, "HOLD");
    assert.equal(classifyRiskGate({ overall_status: "critical" }).decision, "HOLD");
    assert.equal(
      classifyRiskGate({ overall_status: "adverse_bulletin_recorded" }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({ overall_status: "tax_status_abnormal" }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({ overall_status: "status_unverified" }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "no_adverse_record",
        entity_profile: { tax_status_code: "00", degraded: true },
      }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: { gate4_approved: false },
      }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "no_adverse_record",
        confirmed_signals: [
          { notice_type: "tax_high_risk_invoice", is_active: true },
        ],
      }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({
        temporal_verdict: "no_notice_recorded_verify_directly",
        business_risk_summary: {
          overall_status: "adverse_bulletin_recorded",
        },
      }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "low",
        entity_profile: { taxpayer_status: "suspended" },
      }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "low",
        entity_profile: { tax_status_code: "03" },
      }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({
        temporal_verdict: "issued_during_adverse_notice_window",
      }).decision,
      "HOLD"
    );

    assert.equal(classifyRiskGate({ overall_status: "medium" }).decision, "WARN");
    assert.equal(
      classifyRiskGate({ temporal_verdict: "issued_before_notice" }).decision,
      "WARN"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "no_adverse_record",
        warnings: ["Partial registry coverage"],
      }).decision,
      "WARN"
    );

    // Canonical OpenAPI ALLOW cases
    assert.equal(
      classifyRiskGate({
        overall_status: "no_adverse_record",
        entity_profile: { tax_status_code: "00", degraded: false },
        confirmed_signals: [],
      }).decision,
      "ALLOW"
    );
    assert.equal(
      classifyRiskGate({
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: { gate4_approved: true },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          entity_profile: { tax_status_code: "00", degraded: false },
          confirmed_signals: [],
        },
      }).decision,
      "ALLOW"
    );
  });

  test("isConsolidatedVbhn & partitionOperativeAndVbhn separate VBHN from operative laws", () => {
    const docs = [
      { doc_uri: "vn/nd/2020/123-nd-cp", doc_type: "nd", doc_number: "123/2020/NĐ-CP" },
      { doc_uri: "vn/vbhn/2024/01-vbhn-btc", doc_type: "vbhn", doc_number: "01/VBHN-BTC" },
      { doc_uri: "vn/luat/2024/48-2024-qh15", doc_number: "48/2024/QH15" },
      { title: "Văn bản hợp nhất Luật Thuế GTGT" },
    ];

    assert.equal(isConsolidatedVbhn(docs[0]), false);
    assert.equal(isConsolidatedVbhn(docs[1]), true);
    assert.equal(isConsolidatedVbhn("vn/vbhn/2024/01-vbhn-btc"), true);
    assert.equal(isConsolidatedVbhn(docs[3]), true);

    const { operative, consolidatedVbhn } = partitionOperativeAndVbhn(docs);
    assert.equal(operative.length, 2);
    assert.equal(consolidatedVbhn.length, 2);
  });
});

describe("api-client.mjs — all 9 REST v1 routes & security guards", () => {
  let server;
  let baseUrl;
  const recordedRequests = [];

  before(async () => {
    server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const rawBody = Buffer.concat(chunks).toString("utf8");
      let jsonBody = null;
      if (rawBody) {
        try {
          jsonBody = JSON.parse(rawBody);
        } catch {
          jsonBody = rawBody;
        }
      }

      recordedRequests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: jsonBody,
      });

      const reqUrl = new URL(req.url, "http://127.0.0.1");
      const reqId = req.headers["x-request-id"] || "srv-req-1";
      res.setHeader("X-Request-Id", String(reqId));

      if (reqUrl.pathname === "/v1/law/redirect-test") {
        res.statusCode = 302;
        res.setHeader("Location", "https://evil.example.com/steal");
        res.end();
        return;
      }

      if (reqUrl.pathname === "/v1/law/slow-test") {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: true }));
          }
        }, 300);
        return;
      }

      if (reqUrl.pathname === "/v1/law/search" && req.method === "POST") {
        if (jsonBody?.query === "TRIGGER_401_LEAK") {
          res.statusCode = 401;
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              error: {
                code: "UNAUTHORIZED",
                message: `Rejected header ${req.headers.authorization}`,
                request_id: "srv-err-401",
              },
            })
          );
          return;
        }
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            confidence: "high",
            evidence: [{ node_uri: "vn/nd/2020/123-nd-cp/art-10" }],
          })
        );
        return;
      }

      if (reqUrl.pathname === "/v1/law/citations/verify" && req.method === "POST") {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ verdict: "supported", citation_exists: true }));
        return;
      }

      if (reqUrl.pathname === "/v1/law/effectiveness" && req.method === "POST") {
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            uri: jsonBody.doc_uri_or_node_uri,
            as_of_date: jsonBody.as_of_date,
            effectiveness_status: "effective",
          })
        );
        return;
      }

      if (reqUrl.pathname === "/v1/law/case-law" && req.method === "GET") {
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            items: [
              {
                slug: "an-le-so-01-2016-al",
                source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/01",
              },
              {
                slug: "an-le-spoofed",
                source_url: "https://evil.example.com/fake",
              },
            ],
          })
        );
        return;
      }

      if (
        reqUrl.pathname === "/v1/law/case-law/an-le-so-01-2016-al" &&
        req.method === "GET"
      ) {
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            slug: "an-le-so-01-2016-al",
            source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/01",
          })
        );
        return;
      }

      if (reqUrl.pathname === "/v1/law/templates" && req.method === "GET") {
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            items: [
              {
                id: "proc:1.000123-mau-01",
                download_url: "https://dichvucong.gov.vn/files/mau-01.docx",
              },
            ],
            total: 1,
          })
        );
        return;
      }

      if (
        reqUrl.pathname === "/v1/law/templates/proc%3A1.000123-mau-01" &&
        req.method === "GET"
      ) {
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            id: "proc:1.000123-mau-01",
            download_url: "https://dichvucong.gov.vn/files/mau-01.docx",
            source_url: "https://evil.example.com/not-gov.docx",
          })
        );
        return;
      }

      if (reqUrl.pathname === "/v1/law/risk/lookup" && req.method === "POST") {
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            tax_code: jsonBody.tax_code,
            overall_status: "no_adverse_record",
            entity_profile: {
              taxpayer_status: "active",
              tax_status_code: "00",
              degraded: false,
            },
            confirmed_signals: [],
          })
        );
        return;
      }

      if (reqUrl.pathname === "/v1/law/risk/invoice-check" && req.method === "POST") {
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            tax_code: jsonBody.tax_code,
            invoice_date: jsonBody.invoice_date,
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: { gate4_approved: true },
          })
        );
        return;
      }

      res.statusCode = 404;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}/v1/law`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test("executes all 9 canonical REST v1 routes with Bearer auth & X-Request-Id", async () => {
    const fakeKey = ["dos_sk", "test_key_00112233"].join("_");
    const client = createDosLawExtensionClient({ baseUrl, apiKey: fakeKey });

    // 1. searchLaws
    const searchRes = await client.searchLaws({
      query: "hóa đơn điện tử",
      asOfDate: "2025-07-01",
      limit: 5,
    });
    assert.equal(searchRes.confidence, "high");

    // 2. verifyCitation
    const verifyRes = await client.verifyCitation({
      claimText: "Hóa đơn điện tử bắt buộc áp dụng",
      citedDocNumber: "123/2020/NĐ-CP",
      citedArticle: "Điều 10",
      asOfDate: "2025-07-01",
    });
    assert.equal(verifyRes.verdict, "supported");

    // 3. checkEffectiveness
    const effRes = await client.checkEffectiveness({
      docUriOrNodeUri: "vn/nd/2020/123-nd-cp",
      asOfDate: "2025-07-01",
    });
    assert.equal(effRes.effectiveness_status, "effective");

    // 4. listCaseLaw
    const caseListRes = await client.listCaseLaw({
      q: "hợp đồng",
      domain: "dan-su",
      limit: 10,
    });
    assert.equal(caseListRes.items[0].source_url_valid, true);
    assert.equal(caseListRes.items[1].source_url_valid, false);

    // 5. getCaseLaw
    const caseDetailRes = await client.getCaseLaw("an-le-so-01-2016-al");
    assert.equal(caseDetailRes.source_url_valid, true);

    // 6. listTemplates (verifies download_url sanitization on list items)
    const tplListRes = await client.listTemplates({
      q: "mẫu 01",
      sourceType: "procedure",
      asOfDate: "2025-07-01",
    });
    assert.equal(tplListRes.total, 1);
    assert.equal(
      tplListRes.items[0].sanitized_download_url,
      "https://dichvucong.gov.vn/files/mau-01.docx"
    );

    // 7. getTemplateById (verifies `:` -> `%3A` encoding & gov download URL sanitization)
    const tplDetailRes = await client.getTemplateById(
      "proc:1.000123-mau-01",
      "2025-07-01"
    );
    assert.equal(
      tplDetailRes.sanitized_download_url,
      "https://dichvucong.gov.vn/files/mau-01.docx"
    );
    assert.equal(tplDetailRes.sanitized_source_url, null);

    // 8. lookupBusinessRisk
    const riskRes = await client.lookupBusinessRisk({
      taxCode: "0101234567",
      includeIndustries: true,
    });
    assert.equal(classifyRiskGate(riskRes).decision, "ALLOW");

    // 9. checkInvoiceVendorRisk
    const invRes = await client.checkInvoiceVendorRisk({
      taxCode: "0101234567-001",
      invoiceDate: "2025-07-15",
      invoiceAmountVnd: 10_000_000,
    });
    assert.equal(invRes.temporal_verdict, "no_notice_recorded_verify_directly");
    assert.equal(classifyRiskGate(invRes).decision, "ALLOW");

    // Verify headers & exact encoded template URL on server
    const tplReq = recordedRequests.find((r) =>
      r.url.startsWith("/v1/law/templates/proc%3A1.000123-mau-01")
    );
    assert.ok(tplReq, "Expected percent-encoded template path proc%3A1.000123-mau-01");
    assert.match(tplReq.url, /as_of_date=2025-07-01/);
    assert.equal(tplReq.headers.authorization, `Bearer ${fakeKey}`);
    assert.match(String(tplReq.headers["x-request-id"]), /^ext-/);
  });

  test("redacts secrets in HTTP error messages and propagates X-Request-Id", async () => {
    const fakeKey = ["dos_sk", "secret_leak_check_999"].join("_");
    const client = createDosLawExtensionClient({ baseUrl, apiKey: fakeKey });

    await assert.rejects(
      () => client.searchLaws({ query: "TRIGGER_401_LEAK" }),
      (err) => {
        assert.ok(err instanceof DosLawExtensionApiError);
        assert.equal(err.status, 401);
        assert.equal(err.code, "UNAUTHORIZED");
        assert.equal(err.requestId, "srv-err-401");
        assert.equal(err.message.includes("secret_leak_check_999"), false);
        assert.match(err.message, /Bearer \[REDACTED\]/);
        return true;
      }
    );
  });

  test("rejects SSRF baseUrls, HTTP redirects, and timeouts", async () => {
    assert.throws(
      () => createDosLawExtensionClient({ baseUrl: RETIRED_HOST_URL }),
      /Disallowed/
    );
    assert.throws(
      () =>
        createDosLawExtensionClient({
          baseUrl: "http://169.254.169.254/latest/meta-data",
        }),
      /Disallowed/
    );

    // Redirect rejection via redirect: "error"
    const directRedirectClient = createDosLawExtensionClient({
      baseUrl,
      fetchImpl: (url, init) => {
        assert.equal(init.redirect, "error");
        return globalThis.fetch(
          url.replace("/v1/law/search", "/v1/law/redirect-test"),
          init
        );
      },
    });
    await assert.rejects(
      () => directRedirectClient.searchLaws({ query: "redirect" }),
      (err) => err instanceof DosLawExtensionApiError && err.code === "NETWORK_ERROR"
    );

    // Timeout rejection via AbortController
    const timeoutClient = createDosLawExtensionClient({
      baseUrl,
      timeoutMs: 40,
      fetchImpl: (url, init) =>
        globalThis.fetch(url.replace("/v1/law/search", "/v1/law/slow-test"), init),
    });
    await assert.rejects(
      () => timeoutClient.searchLaws({ query: "slow" }),
      (err) => err instanceof DosLawExtensionApiError && err.code === "TIMEOUT"
    );
  });

  test("checkEffectiveness defaults as_of_date to Vietnam local date (Asia/Ho_Chi_Minh)", async () => {
    // 2025-06-30T18:30:00Z is 2025-07-01 01:30:00 in Asia/Ho_Chi_Minh (UTC+7)
    const vnClockClient = createDosLawExtensionClient({
      baseUrl,
      nowImpl: () => new Date("2025-06-30T18:30:00.000Z"),
    });
    const res = await vnClockClient.checkEffectiveness({
      docUriOrNodeUri: "vn/nd/2020/123-nd-cp",
    });
    assert.equal(res.as_of_date, "2025-07-01");
  });

  test("validates inputs locally before issuing network requests", async () => {
    const client = createDosLawExtensionClient({
      baseUrl,
      fetchImpl: () => {
        throw new Error("fetch should not be called on invalid input");
      },
    });

    await assert.rejects(() => client.searchLaws({ query: "   " }), /non-empty/);
    await assert.rejects(
      () => client.verifyCitation({ claimText: "x", citedDocNumber: "" }),
      /requires/
    );
    await assert.rejects(
      () => client.checkEffectiveness({ docUriOrNodeUri: "vn/nd/2020/123-nd-cp", asOfDate: "2025-02-30" }),
      /Invalid as_of_date/
    );
    await assert.rejects(() => client.getCaseLaw("Bad_Slug"), /Invalid case-law slug/);
    await assert.rejects(() => client.getTemplateById("bad:id"), /Invalid template id/);
    await assert.rejects(
      () => client.downloadTemplateDocx("proc:1.000123-01"),
      /Invalid curated template id/
    );
    await assert.rejects(
      () => client.downloadTemplateDocx("curated:BAD_ID"),
      /Invalid curated template id/
    );
    await assert.rejects(
      () => client.lookupBusinessRisk({ taxCode: "12345" }),
      /Invalid tax_code/
    );
    await assert.rejects(
      () =>
        client.checkInvoiceVendorRisk({
          taxCode: "0101234567",
          invoiceDate: "not-a-date",
        }),
      /Invalid invoice_date/
    );
    await assert.rejects(
      () =>
        client.checkInvoiceVendorRisk({
          taxCode: "0101234567",
          invoiceDate: "2025-07-15",
          invoiceAmountVnd: -100,
        }),
      /Invalid invoice_amount_vnd/
    );
  });

  test("curated contract template validators, intent detection, and binary downloadTemplateDocx", async () => {
    assert.deepEqual(TEMPLATE_SOURCE_TYPES, [
      "procedure_attachment",
      "statutory_appendix",
      "curated_contract",
    ]);
    assert.deepEqual(TEMPLATE_SOURCE_FILTERS, [
      "all",
      "curated_contract",
      "procedure",
      "appendix",
    ]);
    assert.deepEqual(TEMPLATE_LANGUAGES, ["vi", "vi-en"]);
    assert.deepEqual(CURATED_CONTRACT_CATEGORIES, [
      "lao-dong-nhan-su",
      "thuong-mai-dich-vu",
      "bat-dong-san-thue",
      "doanh-nghiep-dau-tu",
      "dan-su",
    ]);

    const curatedId = "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han";
    assert.equal(isValidCuratedTemplateId(curatedId), true);
    assert.equal(isValidCuratedTemplateId("  curated:nda-song-ngu-01  "), true);
    assert.equal(isValidCuratedTemplateId(`curated:${"a".repeat(120)}`), true);
    assert.equal(isValidCuratedTemplateId(`curated:${"a".repeat(121)}`), false);
    assert.equal(isValidCuratedTemplateId("curated:"), false);
    assert.equal(isValidCuratedTemplateId("curated:-bad"), false);
    assert.equal(isValidCuratedTemplateId("curated:a--b"), false);
    assert.equal(isValidCuratedTemplateId("curated:UPPER"), false);
    assert.equal(isValidCuratedTemplateId("proc:1.000123-01"), false);

    assert.equal(isValidTemplateId(curatedId), true);
    assert.equal(isValidTemplateId("curated:BAD"), false);

    assert.equal(isValidDocxDownloadPath(`/v1/law/templates/${curatedId}/docx`), true);
    assert.equal(isValidDocxDownloadPath("/v1/law/templates/proc:1.000123-01/docx"), false);
    assert.equal(isValidDocxDownloadPath(`https://api.dos.ai/v1/law/templates/${curatedId}/docx`), false);
    assert.equal(isValidDocxDownloadPath(`/v1/law/templates/curated:${"a".repeat(130)}/docx`), false);

    const intent = detectSelectionIntent(`  ${curatedId}  `);
    assert.equal(intent.intent, "template_id");
    assert.equal(intent.normalized, curatedId);

    const binaryBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00, 0xfe, 0x80]);
    const calls = [];
    const client = createDosLawExtensionClient({
      baseUrl: "https://api.dos.ai/v1/law",
      apiKey: "dos_sk_curated_ext_secret",
      async fetchImpl(url, init) {
        calls.push({ url, init });
        return {
          ok: true,
          status: 200,
          headers: new Headers({
            "content-type":
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "content-disposition":
              'attachment; filename="hdld.docx"; filename*=UTF-8\'\'hop-dong-lao-dong.docx',
            "x-request-id": "req-ext-docx-1",
          }),
          async arrayBuffer() {
            return binaryBytes.buffer.slice(0);
          },
        };
      },
    });

    const result = await client.downloadTemplateDocx(`  ${curatedId}  `);
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0].url,
      "https://api.dos.ai/v1/law/templates/curated%3Ahop-dong-lao-dong-khong-xac-dinh-thoi-han/docx"
    );
    assert.equal(calls[0].init.method, "GET");
    assert.equal(calls[0].init.redirect, "error");
    assert.equal(calls[0].init.headers.Authorization, "Bearer dos_sk_curated_ext_secret");
    assert.ok(result.bytes instanceof Uint8Array);
    assert.deepEqual(Array.from(result.bytes), Array.from(binaryBytes));
    assert.equal(
      result.contentType,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    assert.equal(result.filename, "hop-dong-lao-dong.docx");
    assert.equal(result.requestId, "req-ext-docx-1");
  });

  test("HS Code 8-digit detection, zero MST/CCCD false positives, and HS & FTA Tariff REST v1 routes", async () => {
    assert.ok(HS_TARIFF_REGIMES.includes("EVFTA"));
    assert.ok(HS_TARIFF_REGIMES.includes("CPTPP"));
    assert.ok(HS_TARIFF_DISCLAIMERS.en.includes("do NOT constitute legal, tax, customs, or professional advice"));
    assert.ok(HS_TARIFF_DISCLAIMERS.vi.includes("KHÔNG phải tư vấn pháp lý, tư vấn thuế"));

    // 8-digit HS detection (dotted, spaced, bare, prefixed)
    assert.equal(detectHsCode8("0101.21.00"), "01012100");
    assert.equal(detectHsCode8("8471.30.20"), "84713020");
    assert.equal(detectHsCode8("84713020"), "84713020");
    assert.equal(detectHsCode8("8471 30 20"), "84713020");
    assert.equal(detectHsCode8("HS Code: 8471.30.20"), "84713020");
    assert.equal(detectHsCode8("Mã HS: 0101.21.00"), "01012100");
    assert.equal(formatHsCodeDisplay("84713020"), "8471.30.20");
    assert.equal(normalizeHsCodeInput("8471.30"), "847130");
    assert.equal(isValidHsCode("84"), true);
    assert.equal(isValidHsCode("847130201"), false);

    // Zero false positives against 10-digit MST, 10-3 branch MST, and 12-digit CCCD
    assert.equal(detectHsCode8("0101234567"), null);
    assert.equal(detectHsCode8("0101234567-001"), null);
    assert.equal(detectHsCode8("001090012345"), null);
    assert.equal(detectHsCode8("MST: 0101234567"), null);
    assert.equal(detectSelectionIntent("0101234567").intent, "mst");
    assert.equal(detectSelectionIntent("0101234567-001").intent, "mst");
    assert.equal(detectSelectionIntent("001090012345").intent, "mst");
    assert.deepEqual(detectSelectionIntent("  8471.30.20  "), {
      intent: "hs_code",
      normalized: "84713020",
      raw: "  8471.30.20  ",
    });
    assert.equal(detectSelectionIntent("0101.21.00").intent, "hs_code");
    assert.equal(detectSelectionIntent("84713020").intent, "hs_code");

    // Loopback mock server for GET /hs-codes, GET /hs-codes/{code}, POST /hs-codes/calculate
    const requests = [];
    const srv = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => {
        body += c;
      });
      req.on("end", () => {
        const u = new URL(req.url, "http://127.0.0.1");
        requests.push({ method: req.method, pathname: u.pathname, query: u.search, body: body ? JSON.parse(body) : null });
        res.writeHead(200, { "Content-Type": "application/json", "X-Request-Id": "req-hs-1" });
        if (req.method === "GET" && u.pathname === "/v1/law/hs-codes") {
          return res.end(
            JSON.stringify({
              items: [
                {
                  code: "84713020",
                  code_formatted: "8471.30.20",
                  level: 8,
                  chapter: "84",
                  description_vi: "Máy tính xách tay",
                  mfn_rate_pct: 0,
                  best_fta_regime: "EVFTA",
                  best_fta_rate_pct: 0,
                  best_fta_co_form: "EUR.1",
                  source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
                },
              ],
              total: 1,
              page: 1,
              limit: 20,
              as_of: "2026-12-22",
            })
          );
        }
        if (req.method === "GET" && u.pathname === "/v1/law/hs-codes/84713020") {
          return res.end(
            JSON.stringify({
              code: "84713020",
              code_formatted: "8471.30.20",
              description_vi: "Máy tính xách tay",
              mfn_rate_pct: 0,
              breadcrumb: [{ code: "84", code_formatted: "84", level: 2, description_vi: "Chương 84" }],
              children: [],
              rates: [
                {
                  id: "r1",
                  hs_code: "84713020",
                  regime: "EVFTA",
                  rate_pct: 0,
                  co_form: "EUR.1",
                  source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
                  source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
                },
              ],
            })
          );
        }
        if (req.method === "POST" && u.pathname === "/v1/law/hs-codes/calculate") {
          return res.end(
            JSON.stringify({
              hs_code: "84713020",
              code_formatted: "8471.30.20",
              description_vi: "Máy tính xách tay",
              regime: "EVFTA",
              co_form: "EUR.1",
              as_of: "2026-12-22",
              cif_value: 1000,
              currency: "USD",
              exchange_rate_vnd: 25400,
              cif_value_vnd: 25400000,
              import_duty_rate_pct: 0,
              import_duty_vnd: 0,
              sct_vnd: 0,
              vat_rate_pct: 10,
              vat_vnd: 2540000,
              total_tax_vnd: 2540000,
              landed_cost_vnd: 27940000,
              source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
            })
          );
        }
        res.statusCode = 404;
        res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
      });
    });

    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const client = createDosLawExtensionClient({
        baseUrl: `http://127.0.0.1:${srv.address().port}/v1/law`,
        apiKey: "dos_sk_hs_ext_test_key",
      });

      const searchRes = await client.searchHsCodes({ q: "laptop", regime: "EVFTA", level: 8, asOf: "2026-12-22" });
      assert.equal(searchRes.items.length, 1);
      assert.equal(searchRes.items[0].sanitized_source_url, "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx");

      const detailRes = await client.getHsCodeDetail("8471.30.20", { regime: "EVFTA" });
      assert.equal(detailRes.code, "84713020");
      assert.equal(detailRes.rates[0].regime, "EVFTA");

      const calcRes = await client.calculateHsTariff({
        hsCode: "8471.30.20",
        cifValue: 1000,
        currency: "USD",
        exchangeRateVnd: 25400,
        regime: "EVFTA",
        sctRatePct: 150,
        asOf: "2026-12-22",
      });
      assert.equal(calcRes.total_tax_vnd, 2540000);
      assert.equal(calcRes.landed_cost_vnd, 27940000);

      // Local validation rejects USD without exchange_rate_vnd, sct_rate_pct > 500, and invalid HS code
      await assert.rejects(
        () => client.calculateHsTariff({ hsCode: "84713020", cifValue: 1000, currency: "USD" }),
        /exchange_rate_vnd is required/
      );
      await assert.rejects(
        () => client.calculateHsTariff({ hsCode: "84713020", cifValue: 1000, sctRatePct: 500.1 }),
        /sct_rate_pct must be a finite number between 0 and 500/
      );
      await assert.rejects(() => client.getHsCodeDetail("0101234567"), /Invalid hs_code/);
    } finally {
      await new Promise((r) => srv.close(r));
    }
  });

  test("DVCQG TTHC procedure detection, zero HS/MST/CCCD/decimal false positives, URL allowlist & REST v1 routes", async () => {
    assert.deepEqual(PROCEDURE_LEVELS, ["ministry", "province", "ward"]);
    assert.ok(PROCEDURE_DISCLAIMERS.vi.includes("KHÔNG phải tư vấn pháp lý"));
    assert.ok(PROCEDURE_DISCLAIMERS.en.includes("do NOT constitute legal"));

    // Valid DVCQG procedure codes & prefixed forms
    assert.equal(detectProcedureCode("2.002057"), "2.002057");
    assert.equal(detectProcedureCode("1.004628"), "1.004628");
    assert.equal(detectProcedureCode("2.002043.h26"), "2.002043.H26");
    assert.equal(detectProcedureCode("TTHC 2.002057"), "2.002057");
    assert.equal(detectProcedureCode("Mã TTHC: 1.004628"), "1.004628");
    assert.equal(detectProcedureCode("Mã thủ tục: 2.002043.H26"), "2.002043.H26");
    assert.equal(isProcedureSlug("2-002043-dang-ky-thanh-lap-cong-ty-co-phan"), true);

    // Zero false positives against HS codes, MST, CCCD, ordinary decimals, and versions
    for (const nonProc of [
      "0101.21.00",
      "8471.30.20",
      "84713020",
      "0101234567",
      "0101234567-001",
      "001090012345",
      "1.25",
      "3.14159",
      "3.141592",
      "25.400",
      "100.000",
      "1.2.3",
      "v2.0.14",
      "proc:1.000123-mau-01",
    ]) {
      assert.equal(detectProcedureCode(nonProc), null, `Must NOT detect ${nonProc} as TTHC`);
    }

    // Selection intent routing keeps template_id, mst, hs_code, and procedure strictly separated
    assert.equal(detectSelectionIntent("2.002057").intent, "procedure");
    assert.equal(detectSelectionIntent("1.004628").intent, "procedure");
    assert.equal(detectSelectionIntent("2-002043-dang-ky-thanh-lap-cong-ty-co-phan").intent, "procedure");
    assert.equal(detectSelectionIntent("proc:1.000123-mau-01").intent, "template_id");
    assert.equal(detectSelectionIntent("8471.30.20").intent, "hs_code");
    assert.equal(detectSelectionIntent("0101234567").intent, "mst");
    assert.equal(detectSelectionIntent("001090012345").intent, "mst");

    // Strict https://dichvucong.gov.vn/ URL allowlist
    assert.equal(
      sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002057"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002057"
    );
    assert.equal(isOfficialDvcqgUrl("http://dichvucong.gov.vn/p/home/dvc.html"), false);
    assert.equal(isOfficialDvcqgUrl("https://evil.dichvucong.gov.vn/p/home"), false);
    assert.equal(isOfficialDvcqgUrl("https://dichvucong.gov.vn.evil.com/p/home"), false);
    assert.equal(isOfficialDvcqgUrl("https://user:pass@dichvucong.gov.vn/p/home"), false);
    assert.equal(isOfficialDvcqgUrl("https://dichvucong.gov.vn:8443/p/home"), false);

    // Code/slug validator rejects path traversal & control chars
    assert.equal(isValidProcedureCodeOrSlug("2.002057"), true);
    assert.equal(isValidProcedureCodeOrSlug("../etc/passwd"), false);
    assert.equal(isValidProcedureCodeOrSlug("2.002057/../../x"), false);

    const driftSummary = summarizeProcedureDrift({
      has_drift_alert: true,
      legal_bases: [
        { doc_number: "01/2021/NĐ-CP", drift_alert: true, drift_severity: "expired", effectiveness_status: "expired" },
        { doc_number: "59/2020/QH14", drift_alert: false, effectiveness_status: "effective" },
      ],
    });
    assert.equal(driftSummary.hasDriftAlert, true);
    assert.equal(driftSummary.driftedBases.length, 1);
    assert.equal(driftSummary.highestSeverity, "expired");

    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, "http://127.0.0.1");
      res.setHeader("Content-Type", "application/json");
      res.setHeader("X-Request-Id", "req-tthc-1");
      if (req.method === "GET" && u.pathname === "/v1/law/procedures") {
        return res.end(
          JSON.stringify({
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
                slug: "1-004628-cap-giay-phep",
                name: "Cấp giấy phép kinh doanh",
                source_url: "https://evil.example.com/phish",
              },
            ],
            pagination: { page: 1, page_size: 10, total_items: 2, total_pages: 1 },
          })
        );
      }
      if (req.method === "GET" && u.pathname === "/v1/law/procedures/2.002057") {
        return res.end(
          JSON.stringify({
            procedure_code: "2.002057",
            slug: "2-002057-dang-ky-thanh-lap-doanh-nghiep",
            name: "Đăng ký thành lập doanh nghiệp",
            promulgating_agency_name: "Bộ Kế hoạch và Đầu tư",
            is_full_process: true,
            has_drift_alert: true,
            as_of_date: u.searchParams.get("as_of_date") || "2026-12-23",
            source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002057",
            legal_bases: [
              {
                doc_number: "01/2021/NĐ-CP",
                title: "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp",
                doc_uri: "vn/nd/2021/01-2021-nd-cp",
                effectiveness_status: "expired",
                drift_alert: true,
                drift_severity: "expired",
                drift_message: "Replaced by Decree 168/2025/NĐ-CP",
              },
            ],
            execution_methods: [],
            execution_steps: [],
            execution_cases: [],
          })
        );
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
    });

    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const client = createDosLawExtensionClient({
        baseUrl: `http://127.0.0.1:${srv.address().port}/v1/law`,
        apiKey: "dos_sk_tthc_ext_test_key",
      });

      const searchRes = await client.searchProcedures({
        q: "đăng ký doanh nghiệp",
        level: "province",
        fullProcess: true,
        pageSize: 10,
      });
      assert.equal(searchRes.items.length, 2);
      assert.equal(searchRes.items[0].source_url_valid, true);
      assert.equal(searchRes.items[1].source_url_valid, false);
      assert.equal(searchRes.items[1].sanitized_source_url, null);

      const detailRes = await client.getProcedureDetail("2.002057", { asOfDate: "2026-12-23" });
      assert.equal(detailRes.procedure_code, "2.002057");
      assert.equal(detailRes.has_drift_alert, true);
      assert.equal(detailRes.source_url_valid, true);

      await assert.rejects(() => client.getProcedureDetail("../bad"), /Invalid procedure codeOrSlug/);
      await assert.rejects(() => client.searchProcedures({ level: "invalid" }), /Invalid level/);
    } finally {
      await new Promise((r) => srv.close(r));
    }
  });
});

describe("core.mjs & api-client.mjs — 22-tool / 37-op parity, #545 TTHC/HS & 4 VN vertical scanners", () => {
  test("exports exact 22 canonical MCP tools and 37 REST v1 operations with full client method parity", async () => {
    assert.equal(CANONICAL_MCP_TOOLS.length, 22);
    assert.equal(new Set(CANONICAL_MCP_TOOLS).size, 22);
    assert.equal(CANONICAL_REST_V1_OPERATIONS.length, 37);
    assert.equal(new Set(CANONICAL_REST_V1_OPERATIONS).size, 37);
    assert.equal(HS_TARIFF_REGIMES.length, 21);

    assert.equal(isValidPeriodYm("2026-12"), true);
    assert.equal(isValidPeriodYm("2026-13"), false);
    assert.equal(isValidUuid("123e4567-e89b-12d3-a456-426614174000"), true);
    assert.equal(isValidUuid("not-a-uuid"), false);

    const calls = [];
    const client = createDosLawExtensionClient({
      baseUrl: "https://api.dos.ai/v1/law",
      apiKey: "dos_sk_parity_test_key",
      async fetchImpl(url, init) {
        calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "x-request-id": "req-parity-1" }),
          async text() {
            return JSON.stringify({ ok: true });
          },
        };
      },
    });

    for (const opId of CANONICAL_REST_V1_OPERATIONS) {
      assert.equal(
        typeof client[opId],
        "function",
        `Expected client.${opId}() to exist for full 37-operation OpenAPI v1 parity`
      );
    }

    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    await client.getArticle({ nodeUri: "vn/nd/2025/168-nd-cp/art-1", asOfDate: "2026-07-01" });
    await client.getLawAsOf({ docUri: "vn/nd/2025/168-nd-cp", asOfDate: "2026-07-01", locale: "vi" });
    await client.compareVersions({ nodeUri: "vn/luat/2024/48-2024-qh15/art-14", dateA: "2025-07-01", dateB: "2026-01-01" });
    await client.getRelatedLaws({ docUri: "vn/nd/2025/117-nd-cp", depth: 2 });
    await client.getRecentChanges({ sinceDate: "2025-07-01", domains: ["tax"] });
    await client.browseCatalog({ q: "bất động sản", scope: "central", page: 1, limit: 10 });
    await client.getWikiTopic({ slugOrQuery: "thue-tmdt-117-2025" });
    await client.getWikiTopicBySlug("thue-tmdt-117-2025", { includeStale: false });
    await client.checkObligations({ periodYm: "2026-07", entityProfile: { entity_type: "sme" } });
    await client.assessRegulatoryImpact({
      docUri: "vn/nd/2025/117-nd-cp",
      dateA: "2025-06-01",
      dateB: "2025-07-01",
      entityProfile: { entity_type: "hkd" },
    });
    await client.subscribeChanges({ domains: ["tax"], deliveryMode: "in_app_only" });
    await client.listWatchSubscriptions();
    await client.deleteWatchSubscription(uuid);
    await client.submitFeedback({
      category: "effectiveness_status",
      summary: "Decree 01/2021/NĐ-CP replaced by 168/2025/NĐ-CP",
      officialReferenceUrl: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
    });
    await client.listAnnotations();
    await client.createAnnotation({
      kind: "bookmark",
      nodeUri: "vn/luat/2023/29-2023-qh15/art-25",
      title: "Off-plan payment caps",
    });
    await client.deleteAnnotation(uuid);
    await client.getEntitlements();
    await client.listMstWatchlist({ limit: 20, offset: 0 });
    await client.addMstWatchlistItems({ items: [{ tax_code: "0101234567" }] });
    await client.deleteMstWatchlistItem(uuid);
    await client.createBusinessRiskCorrection({
      taxCode: "0101234567",
      evidenceNote: "Tax status restored to 00 active per official notice.",
    });
    await client.checkBusinessRisk({ taxCode: "0101234567" });

    assert.equal(calls.length, 23);
    assert.equal(calls[0].method, "GET");
    assert.match(calls[0].url, /\/v1\/law\/article\?node_uri=/);
    assert.equal(calls[12].method, "DELETE");
    assert.match(calls[12].url, /\/v1\/law\/watch\/subscriptions\/123e4567/);

    // Local validation guards
    await assert.rejects(() => client.browseCatalog({ scope: "central", province: "ha-noi" }), /Cannot combine/);
    await assert.rejects(
      () =>
        client.assessRegulatoryImpact({
          docUri: "vn/nd/2025/117-nd-cp",
          dateA: "2026-07-01",
          dateB: "2025-07-01",
          entityProfile: { entity_type: "sme" },
        }),
      /date_a <= date_b/
    );
    await assert.rejects(() => client.deleteAnnotation("bad-id"), /Invalid annotation id/);
    await assert.rejects(
      () =>
        client.submitFeedback({
          category: "text_error",
          summary: "Valid length summary text here",
          officialReferenceUrl: "https://evil.example.com/fake",
        }),
      /\.gov\.vn/
    );
  });

  test("preserves exact canonical #545 TTHC titles (never swapped) and point-in-time Decree 01/2021 -> 168/2025 drift", () => {
    assert.equal(CANONICAL_545_PROCEDURES["2.002043"].name_en, "Enterprise Registration");
    assert.equal(CANONICAL_545_PROCEDURES["1.001193"].name_en, "Birth Registration");
    assert.equal(
      CANONICAL_545_PROCEDURES["1.004602"].name_en,
      "International Travel Business Licensing"
    );

    const preDrift = getCanonical545Procedure("2.002043", "2025-06-30");
    assert.equal(preDrift.has_drift_alert, false);
    assert.equal(preDrift.decision, "ALLOW");

    const postDrift = getCanonical545Procedure("2.002043.H26", "2025-07-01");
    assert.equal(postDrift.has_drift_alert, true);
    assert.equal(postDrift.decision, "HOLD");
    assert.equal(postDrift.name_en, "Enterprise Registration");
    assert.match(postDrift.source_url, /^https:\/\/dichvucong\.gov\.vn\//);

    const birth = getCanonical545Procedure("1.001193", "2026-07-01");
    assert.equal(birth.name_vi, "Đăng ký khai sinh");
    assert.equal(birth.has_drift_alert, false);

    const travel = getCanonical545Procedure("1.004602", "2026-07-01");
    assert.equal(travel.name_vi, "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế");
    assert.equal(travel.has_drift_alert, false);

    const extracted = detect545TthcAndHsInText(
      "Nộp hồ sơ mã 2.002043., 1.001193 và 1.004602; nhập khẩu mã HS 8471.30.20 áp dụng EVFTA / CPTPP / VIFTA.",
      "2026-07-01"
    );
    assert.deepEqual(
      extracted.tthc.map((p) => p.procedure_code),
      ["2.002043", "1.001193", "1.004602"]
    );
    assert.deepEqual(
      extracted.hs.map((h) => h.code),
      ["84713020"]
    );
    assert.ok(extracted.regimes.includes("EVFTA"));
    assert.ok(extracted.regimes.includes("CPTPP"));
    assert.ok(extracted.regimes.includes("VIFTA"));
  });

  test("Vertical 1 — Real Estate scanner flags superseded 45/2013, 65/2014, 66/2014, payment caps & Art. 48 cash", () => {
    const risky = scanVietnamVerticalCompliance(
      "Hợp đồng mua bán căn hộ hình thành trong tương lai căn cứ Luật Đất đai 45/2013/QH13, Luật Nhà ở 65/2014/QH13 và Luật Kinh doanh BĐS 66/2014/QH13. Chủ đầu tư FDI yêu cầu đặt cọc 10%, thanh toán lần đầu 35%, thu trước khi bàn giao 60%, trước khi cấp Sổ hồng 98% và bên mua thanh toán bằng tiền mặt tại văn phòng.",
      { vertical: "real_estate", asOfDate: "2026-07-01" }
    );
    assert.equal(risky.decision, "HOLD");
    const codes = new Set(risky.findings.map((f) => f.code));
    assert.ok(codes.has("RE_SUPERSEDED_LAND_LAW_2013"));
    assert.ok(codes.has("RE_SUPERSEDED_HOUSING_LAW_2014"));
    assert.ok(codes.has("RE_SUPERSEDED_RE_BUSINESS_LAW_2014"));
    assert.ok(codes.has("RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT"));
    assert.ok(codes.has("RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT"));
    assert.ok(codes.has("RE_PRE_HANDOVER_FDI_EXCEEDS_50_PCT"));
    assert.ok(codes.has("RE_PRE_PINK_BOOK_EXCEEDS_95_PCT"));
    assert.ok(codes.has("RE_ART48_CASH_PAYMENT_PROHIBITED"));
    assert.ok(risky.disclaimer.en.includes("Not legal advice, not medical advice, and not tax advice"));
    assert.ok(risky.disclaimer.vi.includes("Không phải tư vấn pháp lý, không phải tư vấn y tế và không phải tư vấn thuế"));

    // Domestic >70% pre-handover cap check
    const domesticOver70 = scanVietnamVerticalCompliance(
      "Chủ đầu tư trong nước thu trước khi bàn giao 75% giá trị hợp đồng.",
      { vertical: "real_estate", asOfDate: "2026-07-01" }
    );
    assert.ok(domesticOver70.findings.some((f) => f.code === "RE_PRE_HANDOVER_DOMESTIC_EXCEEDS_70_PCT"));

    // Compliant contract must ALLOW (no false positive on non-cash / <= caps)
    const compliant = scanVietnamVerticalCompliance(
      "Áp dụng Luật 31/2024/QH15, 27/2023/QH15 và 29/2023/QH15. Đặt cọc 5%, thanh toán lần đầu 30%, trước bàn giao 70%, trước sổ hồng 95%, thanh toán không dùng tiền mặt qua tài khoản ngân hàng.",
      { vertical: "real_estate", asOfDate: "2026-07-01" }
    );
    assert.equal(compliant.decision, "ALLOW");
    assert.equal(compliant.findings.length, 0);
  });

  test("Vertical 2 — FinTech & AML scanner flags 101/2012 -> 52/2024, 400M LVR/STR, 10M/20M biometric & 5M VAT cashless", () => {
    const risky = scanVietnamVerticalCompliance(
      "Chính sách theo Nghị định 101/2012/NĐ-CP và Thông tư 09/2023/TT-NHNN: chuyển khoản 550.000.000 VND không cần xác thực sinh trắc học (OTP-only), chia nhỏ giao dịch để né ngưỡng báo cáo, và hóa đơn 8.000.000 VND thanh toán bằng tiền mặt được khấu trừ VAT theo ngưỡng 20 triệu đồng.",
      { vertical: "fintech_aml", asOfDate: "2026-07-01" }
    );
    assert.equal(risky.decision, "HOLD");
    const codes = new Set(risky.findings.map((f) => f.code));
    assert.ok(codes.has("FINTECH_DECREE_101_2012_SUPERSEDED"));
    assert.ok(codes.has("FINTECH_CIRCULAR_09_2023_SUPERSEDED"));
    assert.ok(codes.has("FINTECH_AML_LVR_AND_EFT_TRIGGERED"));
    assert.ok(codes.has("FINTECH_AML_STR_STRUCTURING_SIGNAL"));
    assert.ok(codes.has("FINTECH_SBV_BIOMETRIC_BYPASS_VIOLATION"));
    assert.ok(codes.has("VAT_CASHLESS_LEGACY_20M_THRESHOLD"));
    assert.ok(codes.has("VAT_CASHLESS_5M_THRESHOLD_RISK"));

    // 15M/tx transfer without bypass produces WARN biometric check
    const bioWarn = scanVietnamVerticalCompliance(
      "Chuyển khoản trực tuyến 15 triệu đồng qua ví điện tử theo NĐ 52/2024/NĐ-CP.",
      { vertical: "fintech_aml", asOfDate: "2026-07-01" }
    );
    assert.equal(bioWarn.decision, "WARN");
    assert.ok(bioWarn.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_REQUIRED"));
  });

  test("Vertical 3 — Healthcare/Cosmetics/Supplements flags curative claims & missing Art. 27 disclaimer without false positives on statutory disclaimer", () => {
    const risky = scanVietnamVerticalCompliance(
      "Thực phẩm bảo vệ sức khỏe XYZ chữa khỏi tiểu đường, đặc trị ung thư, bác sĩ khuyên dùng thay thế thuốc chữa bệnh. Áp dụng Nghị định 36/2016/NĐ-CP.",
      { vertical: "healthcare_cosmetics", asOfDate: "2026-07-01" }
    );
    assert.equal(risky.decision, "HOLD");
    const codes = new Set(risky.findings.map((f) => f.code));
    assert.ok(codes.has("HC_PROHIBITED_CURATIVE_CLAIM"));
    assert.ok(codes.has("HC_MISSING_ART27_SUPPLEMENT_DISCLAIMER"));
    assert.ok(codes.has("HC_MEDICAL_DEVICE_DECREE_SUPERSEDED"));

    // Compliant supplement ad WITH verbatim Art. 27 disclaimer must ALLOW (no false positive on "thuốc chữa bệnh" inside disclaimer)
    const compliant = scanVietnamVerticalCompliance(
      `Thực phẩm bảo vệ sức khỏe hỗ trợ tăng cường đề kháng theo Nghị định 15/2018/NĐ-CP. ${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER_VI}.`,
      { vertical: "healthcare_cosmetics", asOfDate: "2026-07-01" }
    );
    assert.equal(compliant.decision, "ALLOW");
    assert.equal(compliant.findings.length, 0);
  });

  test("Vertical 4 — E-Commerce Platform Tax (117/2025/NĐ-CP) rates, withholding omission & 70/2025 / 254/2026 e-invoice refs", () => {
    assert.deepEqual(DECREE_117_RATES.goods, { vat_pct: 1, pit_resident_pct: 0.5, pit_non_resident_pct: 1 });
    assert.deepEqual(DECREE_117_RATES.services, { vat_pct: 5, pit_resident_pct: 2, pit_non_resident_pct: 5 });
    assert.deepEqual(DECREE_117_RATES.transport_or_attached_services, {
      vat_pct: 3,
      pit_resident_pct: 1.5,
      pit_non_resident_pct: 2,
    });

    const goodsCalc = calculateDecree117Withholding({
      category: "goods",
      grossAmountVnd: 100_000_000,
      residency: "resident",
      asOfDate: "2026-06-30",
    });
    assert.equal(goodsCalc.vat_vnd, 1_000_000);
    assert.equal(goodsCalc.pit_vnd, 500_000);
    assert.equal(goodsCalc.total_withholding_vnd, 1_500_000);
    assert.equal(goodsCalc.legal_basis, "117/2025/NĐ-CP");

    // Default (omitted asOfDate) uses Vietnam today (post-2026-07-01 -> 252/2026/NĐ-CP)
    const goodsDefault = calculateDecree117Withholding({
      category: "goods",
      grossAmountVnd: 100_000_000,
      residency: "resident",
    });
    assert.equal(goodsDefault.legal_basis, "252/2026/NĐ-CP");
    assert.match(goodsDefault.unclassified_fallback_note, /44\(2\)\(b\)/);

    const servicesNonRes = calculateDecree117Withholding({
      category: "services",
      grossAmountVnd: 10_000_000,
      residency: "non_resident",
    });
    assert.equal(servicesNonRes.vat_vnd, 500_000);
    assert.equal(servicesNonRes.pit_vnd, 500_000);

    const transportCalc = calculateDecree117Withholding({
      category: "transport_or_attached_services",
      grossAmountVnd: 20_000_000,
      residency: "resident",
    });
    assert.equal(transportCalc.vat_vnd, 600_000);
    assert.equal(transportCalc.pit_vnd, 300_000);

    const risky = scanVietnamVerticalCompliance(
      "Chính sách sàn TMĐT Shopee: sàn không khấu trừ thuế thay hộ kinh doanh, áp dụng Nghị định 123/2020/NĐ-CP và Luật 59/2010/QH12, chấp nhận COD tiền mặt 6.000.000 VND khấu trừ VAT.",
      { vertical: "ecommerce_tax", asOfDate: "2026-07-01" }
    );
    assert.equal(risky.decision, "HOLD");
    assert.ok(risky.ecommerce_rate_schedule);
    const codes = new Set(risky.findings.map((f) => f.code));
    assert.ok(codes.has("ECOM_DECREE_117_WITHHOLDING_OMITTED"));
    assert.ok(codes.has("ECOM_DECREE_123_2020_SUPERSEDED"));
    assert.ok(codes.has("ECOM_CONSUMER_LAW_59_2010_SUPERSEDED"));
    assert.ok(codes.has("VAT_CASHLESS_5M_THRESHOLD_RISK"));

    // Pre-2026-07-01 (2026-06-30): 117/2025 + 52/2013 + 85/2021 + 126/2020 + 91/2022 + 70/2025 remain operative (ALLOW)
    const compliantPreCutover = scanVietnamVerticalCompliance(
      "Sàn TMĐT hoạt động theo Nghị định 52/2013/NĐ-CP sửa đổi bởi Nghị định 85/2021/NĐ-CP, thực hiện khấu trừ thuế theo Nghị định 117/2025/NĐ-CP, kê khai theo Nghị định 126/2020/NĐ-CP và 91/2022/NĐ-CP, lập hóa đơn theo Nghị định 123/2020/NĐ-CP sửa đổi bởi 70/2025/NĐ-CP.",
      { vertical: "ecommerce_tax", asOfDate: "2026-06-30" }
    );
    assert.equal(compliantPreCutover.decision, "ALLOW");
    assert.equal(compliantPreCutover.findings.length, 0);
    assert.equal(compliantPreCutover.ecommerce_legal_basis.tax_withholding_decree, "117/2025/NĐ-CP");
    assert.deepEqual(compliantPreCutover.ecommerce_rate_schedule, DECREE_117_RATES);

    // Post-2026-07-01: 122/2025/QH15 + 248/2026/NĐ-CP + 252/2026/NĐ-CP + 108/2025/QH15 + 254/2026/NĐ-CP are operative (ALLOW)
    const compliantPostCutover = scanVietnamVerticalCompliance(
      "Sàn TMĐT hoạt động theo Luật Thương mại điện tử 122/2025/QH15 và Nghị định 248/2026/NĐ-CP; thực hiện khấu trừ và nộp thuế thay hộ kinh doanh theo Luật Quản lý thuế 108/2025/QH15 và Nghị định 252/2026/NĐ-CP; lập hóa đơn điện tử theo Nghị định 254/2026/NĐ-CP.",
      { vertical: "ecommerce_tax", asOfDate: "2026-07-01" }
    );
    assert.equal(compliantPostCutover.decision, "ALLOW");
    assert.equal(compliantPostCutover.findings.length, 0);
    assert.equal(compliantPostCutover.ecommerce_legal_basis.tax_withholding_decree, "252/2026/NĐ-CP");
    assert.equal(compliantPostCutover.ecommerce_legal_basis.ecommerce_law, "122/2025/QH15");
    assert.equal(compliantPostCutover.ecommerce_legal_basis.ecommerce_decree, "248/2026/NĐ-CP");
    assert.match(compliantPostCutover.ecommerce_legal_basis.art44_2b_unclassified_fallback, /44\(2\)\(b\)/);
    assert.match(compliantPostCutover.ecommerce_legal_basis.art24_2_provisional_cit_due, /07-31.*10-31.*01-31/);
    assert.deepEqual(compliantPostCutover.ecommerce_rate_schedule, DECREE_117_RATES);
    assert.ok(VERTICAL_COMPLIANCE_DISCLAIMERS.en.includes("Not legal advice"));

    // Post-2026-07-01 calculateDecree117Withholding switches legal_basis to 252/2026/NĐ-CP with Art. 44(2)(b) note
    const goodsPost2026 = calculateDecree117Withholding({
      category: "goods",
      grossAmountVnd: 100_000_000,
      residency: "resident",
      asOfDate: "2026-07-01",
    });
    assert.equal(goodsPost2026.legal_basis, "252/2026/NĐ-CP");
    assert.equal(goodsPost2026.platform_withholding_active, true);
    assert.match(goodsPost2026.unclassified_fallback_note, /44\(2\)\(b\)/);

    // Pre-2025-07-01 (before Decree 117/2025/NĐ-CP took effect): no active platform withholding basis or rate schedule
    const pre117Calc = calculateDecree117Withholding({
      category: "goods",
      grossAmountVnd: 100_000_000,
      residency: "resident",
      asOfDate: "2025-06-30",
    });
    assert.equal(pre117Calc.platform_withholding_active, false);
    assert.equal(pre117Calc.legal_basis, null);
    assert.equal(pre117Calc.total_withholding_vnd, 0);
    assert.equal(pre117Calc.net_settlement_vnd, 100_000_000);

    const pre117Scan = scanVietnamVerticalCompliance(
      "Sàn TMĐT hoạt động theo Nghị định 52/2013/NĐ-CP và 85/2021/NĐ-CP.",
      { vertical: "ecommerce_tax", asOfDate: "2025-06-30" }
    );
    assert.equal(pre117Scan.decision, "ALLOW");
    assert.equal(pre117Scan.ecommerce_legal_basis.tax_withholding_decree, null);
    assert.equal(pre117Scan.ecommerce_legal_basis.platform_withholding_active, false);
    assert.equal(pre117Scan.ecommerce_rate_schedule, undefined);

    // Earlier historical dates respect lower bounds of 38/2019 (2020-07-01) and 85/2021 (2022-01-01)
    const scan2019 = scanVietnamVerticalCompliance("Sàn TMĐT 52/2013/NĐ-CP.", {
      vertical: "ecommerce_tax",
      asOfDate: "2019-06-01",
    });
    assert.equal(scan2019.ecommerce_legal_basis.tax_administration_law, null);
    assert.equal(scan2019.ecommerce_legal_basis.ecommerce_amending_decree, null);
    assert.equal(scan2019.ecommerce_legal_basis.ecommerce_decree, "52/2013/NĐ-CP");
    const scan2021 = scanVietnamVerticalCompliance("Sàn TMĐT 52/2013/NĐ-CP.", {
      vertical: "ecommerce_tax",
      asOfDate: "2021-06-01",
    });
    assert.equal(scan2021.ecommerce_legal_basis.tax_administration_law, "38/2019/QH14");
    assert.equal(scan2021.ecommerce_legal_basis.ecommerce_amending_decree, null);
  });

  test("2026-07-01 Tax & E-Commerce cutover (122/2025, 248/2026, 252/2026) & Art. 53 transition + 4 PR #684 P2 accuracy fixes", () => {
    // A. Verified 2026-07-01 cutover: 117/2025, 126/2020, 91/2022 -> 252/2026; 52/2013 & 85/2021 -> 122/2025 + 248/2026
    const allLegacy2026Text =
      "Sàn TMĐT áp dụng Luật 38/2019/QH14, Nghị định 117/2025/NĐ-CP, Nghị định 126/2020/NĐ-CP, Nghị định 91/2022/NĐ-CP, Nghị định 52/2013/NĐ-CP và Nghị định 85/2021/NĐ-CP.";
    const pre2026Scan = scanVietnamVerticalCompliance(allLegacy2026Text, { asOfDate: "2026-06-30" });
    assert.equal(pre2026Scan.decision, "ALLOW", "Pre-2026-07-01 must keep 117/2025, 126/2020, 91/2022, 52/2013, 85/2021 operative");

    const post2026Scan = scanVietnamVerticalCompliance(allLegacy2026Text, { asOfDate: "2026-07-01" });
    assert.equal(post2026Scan.decision, "HOLD");
    const postCodes = new Set(post2026Scan.findings.map((f) => f.code));
    assert.ok(postCodes.has("TAX_LAW_38_2019_SUPERSEDED"));
    assert.ok(postCodes.has("ECOM_DECREE_117_2025_SUPERSEDED"));
    assert.ok(postCodes.has("TAX_DECREE_126_2020_SUPERSEDED"));
    assert.ok(postCodes.has("TAX_DECREE_91_2022_SUPERSEDED"));
    assert.ok(postCodes.has("ECOM_DECREE_52_2013_SUPERSEDED"));
    assert.ok(postCodes.has("ECOM_DECREE_85_2021_SUPERSEDED"));
    const f117 = post2026Scan.findings.find((f) => f.code === "ECOM_DECREE_117_2025_SUPERSEDED");
    assert.match(f117.detail_en, /252\/2026\/NĐ-CP/);
    assert.match(f117.detail_en, /44\(2\)\(b\)/);
    const f126 = post2026Scan.findings.find((f) => f.code === "TAX_DECREE_126_2020_SUPERSEDED");
    assert.match(f126.detail_en, /24\(2\)/);
    assert.match(f126.detail_en, /07-31/);

    // Historical replacement reference (including English "Art." / "No." abbreviations) must NOT false-positive HOLD
    for (const validHistoricalOrTransition of [
      "Nghị định 252/2026/NĐ-CP thay thế Nghị định 117/2025/NĐ-CP, Nghị định 126/2020/NĐ-CP và Nghị định 91/2022/NĐ-CP từ ngày 01/07/2026.",
      "Decree 252/2026/NĐ-CP replaces Decree No. 117/2025/NĐ-CP.",
      "Decree 252/2026/NĐ-CP replaces Decrees 126/2020/NĐ-CP and 117/2025/NĐ-CP.",
      "Nghị định 117/2025/NĐ-CP ngày 09/06/2025 hết hiệu lực từ 01/07/2026.",
      "Nghị định 252/2026/NĐ-CP thay thế Nghị định 126/2020/NĐ-CP ngày 19/10/2020 và Nghị định 117/2025/NĐ-CP ngày 09/06/2025.",
      "Nghị định 248/2026/NĐ-CP thay thế Nghị định 52/2013/NĐ-CP được sửa đổi, bổ sung bởi Nghị định 85/2021/NĐ-CP.",
      "Nghị định 252/2026/NĐ-CP thay thế Nghị định 126/2020/NĐ-CP được sửa đổi bởi Nghị định 91/2022/NĐ-CP.",
      "Nghị định 52/2013/NĐ-CP (sửa đổi bởi Nghị định 85/2021/NĐ-CP) đã hết hiệu lực từ 01/07/2026.",
      "Decree 248/2026/NĐ-CP replaces Decree 52/2013/NĐ-CP (as amended by Decree 85/2021/NĐ-CP).",
      "Decree `117/2025/NĐ-CP` was replaced by Decree `252/2026/NĐ-CP`.",
      "[52/2013/NĐ-CP](https://vbpl.vn/52-2013) đã hết hiệu lực từ 01/07/2026.",
      "Decree 252/2026/NĐ-CP replaces [126/2020/NĐ-CP](https://luat.app/law/vn/nd/2020/126-nd-cp) and [117/2025/NĐ-CP](https://luat.app/law/vn/nd/2025/117-nd-cp).",
      "Theo Điều 53 [Nghị định 248/2026/NĐ-CP](https://luat.app/law/vn/nd/2026/248-nd-cp), sàn tiếp tục áp dụng Nghị định 52/2013/NĐ-CP.",
      "Sàn đã đăng ký trước ngày 01/7/2026 tiếp tục áp dụng Nghị định 52/2013/NĐ-CP.",
      "Sàn đã được xác nhận trước ngày 01 tháng 7 năm 2026 tiếp tục chuyển tiếp Nghị định 52/2013/NĐ-CP đến ngày 30 tháng 6 năm 2027.",
      "Decree 117/2025/NĐ-CP (replaced by Decree 252/2026/NĐ-CP) previously applied to platforms.",
      "Nghị định 117/2025/NĐ-CP (được thay thế bởi Nghị định 252/2026/NĐ-CP) áp dụng đến 30/06/2026.",
      "Under Art. 53 of Decree 248/2026/NĐ-CP, existing platforms continue applying Decree 52/2013/NĐ-CP.",
    ]) {
      const res = scanVietnamVerticalCompliance(validHistoricalOrTransition, { asOfDate: "2026-07-01" });
      assert.equal(res.decision, "ALLOW", `Expected ALLOW for: ${validHistoricalOrTransition}`);
    }

    // Art. 53 transition for platforms confirmed/registered before 2026-07-01 through 2027-06-30
    const art53PolicyText =
      "Theo Điều 53 Nghị định 248/2026/NĐ-CP, sàn TMĐT đã được xác nhận trước 01/07/2026 tiếp tục thực hiện theo Nghị định 52/2013/NĐ-CP và Nghị định 85/2021/NĐ-CP trong thời gian chuyển tiếp đến 30/06/2027.";
    const art53Transition = scanVietnamVerticalCompliance(art53PolicyText, {
      asOfDate: "2026-12-26",
    });
    assert.equal(art53Transition.decision, "ALLOW", "Valid Art. 53 transition reference through 2027-06-30 must ALLOW");

    // After 2027-06-30, the EXACT same Art. 53 transition text MUST expire -> HOLD
    const postTransition = scanVietnamVerticalCompliance(art53PolicyText, {
      asOfDate: "2027-07-01",
    });
    assert.equal(postTransition.decision, "HOLD", "Post-2027-06-30 must flag 52/2013 & 85/2021 even with 'trước 01/07/2026'");
    assert.ok(postTransition.findings.some((f) => f.code === "ECOM_DECREE_52_2013_SUPERSEDED"));
    assert.ok(postTransition.findings.some((f) => f.code === "ECOM_DECREE_85_2021_SUPERSEDED"));

    // Post-2027-06-30 expired Art. 53 transition mentioning "cũ" + "248/2026" must STILL escalate to HOLD (parity with VS Code)
    const expiredArt53WithCu = scanVietnamVerticalCompliance(
      "Theo Điều 53 Nghị định 248/2026/NĐ-CP, sàn cũ đã đăng ký trước 01/07/2026 áp dụng Nghị định 52/2013/NĐ-CP đến 30/06/2027.",
      { asOfDate: "2027-07-01" }
    );
    assert.equal(expiredArt53WithCu.decision, "HOLD");
    assert.ok(expiredArt53WithCu.findings.some((f) => f.code === "ECOM_DECREE_52_2013_SUPERSEDED"));

    // Active post-cutover 117/2025 citation mentioning "trước 01/07/2026" or "cung cấp" must STILL be flagged (HOLD)
    const activePreDate117 = scanVietnamVerticalCompliance(
      "Sàn TMĐT thành lập trước 01/07/2026 vẫn áp dụng Nghị định 117/2025/NĐ-CP để khấu trừ thuế.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(activePreDate117.decision, "HOLD");
    assert.ok(activePreDate117.findings.some((f) => f.code === "ECOM_DECREE_117_2025_SUPERSEDED"));

    const cungCap52 = scanVietnamVerticalCompliance(
      "Sàn cung cấp dịch vụ theo Nghị định 52/2013/NĐ-CP và Luật 122/2025/QH15.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(cungCap52.decision, "HOLD");
    assert.ok(cungCap52.findings.some((f) => f.code === "ECOM_DECREE_52_2013_SUPERSEDED"));

    // Negative guards for Art. 53 of old decree 52/2013, negated transition/registration, active-voice "thay thế", "thay bằng", and unrelated contract wording
    for (const [sampleText, expectedCode] of [
      ["Sàn thực hiện thông báo theo Điều 53 Nghị định 52/2013/NĐ-CP.", "ECOM_DECREE_52_2013_SUPERSEDED"],
      ["Sàn không thuộc diện chuyển tiếp theo Điều 53 Nghị định 248/2026/NĐ-CP nhưng vẫn áp dụng Nghị định 52/2013/NĐ-CP.", "ECOM_DECREE_52_2013_SUPERSEDED"],
      ["This platform was not registered before 2026-07-01 and applies Decree 52/2013/NĐ-CP.", "ECOM_DECREE_52_2013_SUPERSEDED"],
      ["Platform not yet registered before 2026-07-01 applies Decree 52/2013/NĐ-CP.", "ECOM_DECREE_52_2013_SUPERSEDED"],
      ["This platform wasn't registered before 2026-07-01 and applies Decree 52/2013/NĐ-CP.", "ECOM_DECREE_52_2013_SUPERSEDED"],
      ["Sàn chưa đăng ký trước 01/07/2026 theo Điều 53 Nghị định 248/2026/NĐ-CP vẫn áp dụng Nghị định 52/2013/NĐ-CP.", "ECOM_DECREE_52_2013_SUPERSEDED"],
      ["Hợp đồng này thay thế mọi thỏa thuận trước đó và áp dụng Nghị định 117/2025/NĐ-CP.", "ECOM_DECREE_117_2025_SUPERSEDED"],
      ["Hợp đồng hết hiệu lực sau 12 tháng; áp dụng Nghị định 126/2020/NĐ-CP.", "TAX_DECREE_126_2020_SUPERSEDED"],
      ["Kê khai theo Nghị định 126/2020/NĐ-CP thay thế Nghị định 83/2013/NĐ-CP.", "TAX_DECREE_126_2020_SUPERSEDED"],
      ["Nghị định 83/2013/NĐ-CP được thay bằng Nghị định 126/2020/NĐ-CP.", "TAX_DECREE_126_2020_SUPERSEDED"],
      ["Nghị định 252/2026/NĐ-CP không thay thế Nghị định 126/2020/NĐ-CP.", "TAX_DECREE_126_2020_SUPERSEDED"],
      ["Decree 252/2026/NĐ-CP does not replace Decree 126/2020/NĐ-CP.", "TAX_DECREE_126_2020_SUPERSEDED"],
      ["Nghị định 117/2025/NĐ-CP → khấu trừ 1% GTGT.", "ECOM_DECREE_117_2025_SUPERSEDED"],
      ["Nghị định 117/2025/NĐ-CP về thuế TMĐT chưa hết hiệu lực.", "ECOM_DECREE_117_2025_SUPERSEDED"],
      ["Platforms must obtain prior approval under Decree 52/2013/NĐ-CP and Decree 248/2026/NĐ-CP.", "ECOM_DECREE_52_2013_SUPERSEDED"],
      ["Prior to launch, register under Decree 52/2013/NĐ-CP and Decree 248/2026/NĐ-CP.", "ECOM_DECREE_52_2013_SUPERSEDED"],
      ["Chúng tôi vẫn áp dụng Nghị định 117/2025/NĐ-CP cũ thay vì Nghị định 252/2026/NĐ-CP.", "ECOM_DECREE_117_2025_SUPERSEDED"],
    ]) {
      const res = scanVietnamVerticalCompliance(sampleText, { asOfDate: "2026-07-01" });
      assert.equal(res.decision, "HOLD", `Expected HOLD for: ${sampleText}`);
      assert.ok(res.findings.some((f) => f.code === expectedCode), `Expected ${expectedCode} for: ${sampleText}`);
    }

    // ReDoS safety: adversarial slash-heavy URI-like & repeated-currency strings must finish in well under 250ms
    const redosStart = performance.now();
    const redosPayload = `thay thế ${"vn/".repeat(80)}vn 117/2025/NĐ-CP${"/vn".repeat(80)} !`;
    const redosRes = scanVietnamVerticalCompliance(redosPayload, { asOfDate: "2026-07-01" });
    const redosElapsedMs = performance.now() - redosStart;
    assert.ok(redosElapsedMs < 250, `Expected linear-time scan (<250ms), took ${redosElapsedMs.toFixed(1)}ms`);
    assert.equal(redosRes.decision, "HOLD");

    const vndRedosStart = performance.now();
    const vndRedosPayload = `Chuyển khoản 1 triệu đồng, 1000000${"vnd".repeat(30)} !`;
    scanVietnamVerticalCompliance(vndRedosPayload, { asOfDate: "2026-07-01" });
    const vndRedosMs = performance.now() - vndRedosStart;
    assert.ok(vndRedosMs < 250, `Expected linear-time currency continuation scan (<250ms), took ${vndRedosMs.toFixed(1)}ms`);

    // B. P2 Fix 1 — Initial-payment check preserved when immediately qualified by "before handover"
    const initBeforeHandoverEn = scanVietnamVerticalCompliance(
      "Off-plan apartment. Initial payment: 40% before handover.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(initBeforeHandoverEn.decision, "HOLD");
    assert.ok(
      initBeforeHandoverEn.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT"),
      'Initial payment qualified by "before handover" must still trigger >30% cap'
    );
    const initBeforeHandoverVi = scanVietnamVerticalCompliance(
      "Căn hộ hình thành trong tương lai: Thanh toán lần đầu 40% trước khi bàn giao.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(initBeforeHandoverVi.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT"));
    // Separate milestone after comma or conjunction must still be excluded from initial payment & pre-handover
    const separateMilestoneComma = scanVietnamVerticalCompliance(
      "Hợp đồng căn hộ: Đợt 1 đóng 500 triệu đồng, 70% trước khi bàn giao.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      separateMilestoneComma.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT"),
      false
    );
    const separateMilestoneConj = scanVietnamVerticalCompliance(
      "Căn hộ hình thành trong tương lai: Đợt 1 thanh toán 500 triệu và 70% trước khi bàn giao.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      separateMilestoneConj.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT"),
      false
    );
    const preHandoverBeforePinkBook = scanVietnamVerticalCompliance(
      "Off-plan apartment: pre-handover installment of 500M VND and 95% before pink book.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      preHandoverBeforePinkBook.findings.some((f) => f.code === "RE_PRE_HANDOVER_DOMESTIC_EXCEEDS_70_PCT"),
      false
    );
    // Sector selector "real_estate" alone must not force off-plan status on pure land-use-right transfer
    const landOnlyRealEstate = scanVietnamVerticalCompliance(
      "Chuyển nhượng quyền sử dụng đất, thanh toán đợt 1 50%.",
      { vertical: "real_estate", asOfDate: "2026-07-01" }
    );
    assert.equal(
      landOnlyRealEstate.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT"),
      false
    );

    // C. P2 Fix 2 — Transaction-scoped AML & cash-payment thresholds (incl. multi-line forms & account balances)
    const charterAndSmallTxEn = scanVietnamVerticalCompliance(
      "Bank transfer: 1 million VND. Company charter capital: 500 million VND.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(charterAndSmallTxEn.decision, "ALLOW", "Unrelated charter capital must not trigger AML LVR/EFT");

    const charterAndSmallTxVi = scanVietnamVerticalCompliance(
      "Doanh nghiệp có vốn điều lệ 10 tỷ đồng. Chuyển khoản trực tuyến 5 triệu đồng chỉ cần OTP.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(charterAndSmallTxVi.decision, "ALLOW", "Charter capital must not trigger AML or SBV biometric findings");

    const accountBalanceSameClause = scanVietnamVerticalCompliance(
      "Bank transfer 5M VND, account balance 500M VND.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(accountBalanceSameClause.decision, "ALLOW", "Account balance must not trigger AML or biometric findings");

    const revenueSameClause = scanVietnamVerticalCompliance(
      "Chuyển khoản 5 triệu đồng, doanh thu 10 tỷ đồng.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(revenueSameClause.decision, "ALLOW", "Unrelated revenue metric in same clause must not trigger AML LVR/EFT");

    for (const multiLineForm of [
      "Phương thức: chuyển khoản\nSố tiền: 500.000.000 VND",
      "Số tiền: 500.000.000 VND\nPhương thức: chuyển khoản",
      "Phương thức: chuyển khoản\nNgười nhận: A\nSố tiền: 500.000.000 VND",
      "Phương thức: chuyển khoản\nPhí: 11.000 VND\nSố tiền: 500.000.000 VND",
      "Khách hàng chuyển khoản qua ngân hàng. Số tiền 500 triệu đồng.",
      "Chuyển khoản đợt 1: 5 triệu đồng, đợt 2: 500 triệu đồng.",
      "Chuyển khoản đợt 1: 5 triệu đồng; đợt 2: 500 triệu đồng.",
      "Chuyển khoản đợt 1: 5 triệu đồng\nĐợt 2: 500 triệu đồng",
      "Chuyển khoản:\n- Nguyễn A: 100 triệu đồng\n- Trần B: 500 triệu đồng",
      "Chuyển khoản cho các bên:\nNguyễn A: 5 triệu đồng\nTrần B: 500 triệu đồng",
      "Chuyển khoản:\n\n- Trần B: 500 triệu đồng",
      "Chuyển khoản 5 triệu đồng cho Nguyễn A, 500 triệu đồng cho Trần B.",
      "Chuyển khoản 5 triệu đồng cho Nguyễn A; 500 triệu đồng cho Trần B.",
      "Bank transfer 5M VND to A, 500M VND to B.",
      "Chuyển khoản 100 triệu đồng cho A, khách hàng B nhận 500 triệu đồng.",
      "Chuyển khoản 20.000 USD, tương đương 500 triệu đồng.",
    ]) {
      const formRes = scanVietnamVerticalCompliance(multiLineForm, { asOfDate: "2026-07-01" });
      assert.equal(formRes.decision, "HOLD", `Multi-line transfer form must preserve AML LVR/EFT: ${multiLineForm}`);
      assert.ok(formRes.findings.some((f) => f.code === "FINTECH_AML_LVR_AND_EFT_TRIGGERED"));
      assert.ok(formRes.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_REQUIRED"));
    }

    // Performance safety: many amounts next to a 50k-char amountless line must finish in linear time (<500ms, avoiding multi-second O(N^2) stalls)
    const perfStart = performance.now();
    const perfDoc = `${"note ".repeat(10000)}\n${"1 triệu đồng, ".repeat(400)}chuyển khoản 2 triệu đồng.`;
    scanVietnamVerticalCompliance(perfDoc, { asOfDate: "2026-07-01" });
    const perfMs = performance.now() - perfStart;
    assert.ok(perfMs < 500, `Expected cached O(N) line context scan (<500ms), took ${perfMs.toFixed(1)}ms`);

    // Semicolon & newline USD instalment continuations preserve cross-border EFT detection
    for (const usdInstalment of [
      "International wire transfer to Singapore installment 1: USD 500; installment 2: USD 2,000.",
      "International wire transfer to Singapore installment 1: USD 500\nInstallment 2: USD 2,000",
    ]) {
      const uRes = scanVietnamVerticalCompliance(usdInstalment, { asOfDate: "2026-07-01" });
      assert.equal(uRes.decision, "HOLD", `Expected cross-border USD EFT HOLD for: ${usdInstalment}`);
      assert.ok(uRes.findings.some((f) => f.code === "FINTECH_AML_CROSS_BORDER_EFT_TRIGGERED"));
    }

    // Explicit fintech_aml vertical must still flag non-balance amounts even when an unrelated AML keyword appears above a blank line
    for (const fintechSectorSample of [
      "Khách hàng nộp 500 triệu đồng tiền mặt vào tài khoản.",
      "Quy trình KYC khách hàng.\n\nKhách hàng nộp 500 triệu đồng tiền mặt vào tài khoản.",
    ]) {
      const fRes = scanVietnamVerticalCompliance(fintechSectorSample, {
        vertical: "fintech_aml",
        asOfDate: "2026-07-01",
      });
      assert.equal(fRes.decision, "HOLD", `Explicit fintech_aml must flag LVR for: ${fintechSectorSample}`);
      assert.ok(fRes.findings.some((f) => f.code === "FINTECH_AML_LVR_AND_EFT_TRIGGERED"));
    }

    for (const separateCashCase of [
      "Thanh toán tiền mặt 1 triệu đồng, chuyển khoản 10 triệu đồng.",
      "Paid 10,000,000 VND by bank transfer and 1,000,000 VND in cash.",
      "Paid 10M VND by bank transfer and VND 1M in cash.",
      "Paid 10M VND by bank transfer and settled 1M VND in cash.",
      "Thanh toán 10 triệu đồng qua chuyển khoản ngân hàng và nộp 1 triệu đồng bằng tiền mặt.",
    ]) {
      const res = scanVietnamVerticalCompliance(separateCashCase, { asOfDate: "2026-07-01" });
      assert.equal(
        res.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"),
        false,
        `1M cash payment must not inherit 10M bank transfer: ${separateCashCase}`
      );
    }
    // Neutral metadata & negated non-cash comma segments between >=5M amount and cash method must STILL trigger HOLD
    for (const cashBridgeCase of [
      "Hóa đơn 10.000.000 đồng, xuất ngày 05/08/2026, thanh toán bằng tiền mặt.",
      "Hóa đơn 10.000.000 đồng, không nhận chuyển khoản, thanh toán bằng tiền mặt.",
      "Hóa đơn 10.000.000 đồng, không chuyển khoản, thanh toán bằng tiền mặt.",
    ]) {
      const cRes = scanVietnamVerticalCompliance(cashBridgeCase, { asOfDate: "2026-07-01" });
      assert.equal(cRes.decision, "HOLD", `Expected cash >=5M HOLD for: ${cashBridgeCase}`);
      assert.ok(cRes.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"));
    }

    // D. P2 Fix 3 — Non-payment platforms excluded from withholding-omission critical violations (statement-scoped)
    for (const nonPaymentPolicy of [
      "Sàn TMĐT không có chức năng thanh toán, sàn không khấu trừ thuế; người bán tự kê khai và nộp thuế.",
      "Sàn TMĐT không có chức năng thanh toán, không khấu trừ thuế thay hộ kinh doanh.",
      "Sàn TMĐT chưa có chức năng thanh toán nên không khấu trừ thuế thay người bán.",
      "Sàn rao vặt không còn thu phí nên không khấu trừ thuế thay người bán.",
      "Sàn ABC không có chức năng thanh toán nên Sàn ABC không khấu trừ thuế thay hộ kinh doanh.",
      "Sàn ABC không có chức năng thanh toán nên nền tảng ABC không khấu trừ thuế thay hộ kinh doanh.",
      "Shopee không có chức năng thanh toán nên sàn Shopee không khấu trừ thuế thay hộ kinh doanh.",
      "Our listing-only e-commerce platform has no payment functionality and does not withhold tax.",
    ]) {
      const res = scanVietnamVerticalCompliance(nonPaymentPolicy, { asOfDate: "2026-07-01" });
      assert.equal(
        res.findings.some((f) => f.code === "ECOM_DECREE_117_WITHHOLDING_OMITTED"),
        false,
        `Non-payment platform policy must not trigger withholding omission: ${nonPaymentPolicy}`
      );
      assert.equal(res.decision, "ALLOW");
    }
    // Negative guards: partial method restriction, "no payment receipt/fees", and named platform after semicolon MUST STILL HOLD
    for (const mustStillFlagWithholding of [
      "Sàn A không có chức năng thanh toán nên không khấu trừ thuế. Sàn B có chức năng thanh toán nhưng không khấu trừ thuế thay hộ kinh doanh.",
      "Sàn A không có chức năng thanh toán; Shopee không khấu trừ thuế thay hộ kinh doanh.",
      "Sàn A không có chức năng thanh toán, Shopee không khấu trừ thuế thay hộ kinh doanh.",
      "Shopee không khấu trừ thuế thay hộ kinh doanh, Sàn A không có chức năng thanh toán.",
      "Sàn ABC không có chức năng thanh toán, sàn XYZ không khấu trừ thuế thay hộ kinh doanh.",
      "Sàn A không có chức năng thanh toán, còn Shopee không khấu trừ thuế thay hộ kinh doanh.",
      "Sàn TMĐT không hỗ trợ thanh toán tiền mặt và không khấu trừ thuế thay hộ kinh doanh.",
      "Shopee e-commerce platform does not withhold VAT/PIT when there is no payment receipt.",
      "Our e-commerce platform charges no payment fees and platform does not withhold tax.",
      "Our e-commerce platform does not withhold tax and charges no payment processing fees.",
      "Our e-commerce platform does not withhold tax and suspends sellers for non-payment of fees.",
    ]) {
      const res = scanVietnamVerticalCompliance(mustStillFlagWithholding, { asOfDate: "2026-07-01" });
      assert.equal(res.decision, "HOLD", `Expected HOLD for: ${mustStillFlagWithholding}`);
      assert.ok(
        res.findings.some((f) => f.code === "ECOM_DECREE_117_WITHHOLDING_OMITTED"),
        `Expected withholding omission for: ${mustStillFlagWithholding}`
      );
      const finding = res.findings.find((f) => f.code === "ECOM_DECREE_117_WITHHOLDING_OMITTED");
      assert.match(finding.statute, /252\/2026\/NĐ-CP/);
    }

    // E. P2 Fix 4 — Retired 20M VAT threshold ignored when policy adopts current 5M VND threshold
    for (const retired20mPolicy of [
      "The former VAT cashless threshold of 20 million VND no longer applies; the current threshold is 5 million VND.",
      "For VAT deduction, the threshold of 20 million VND no longer applies.",
      "Khi khấu trừ thuế GTGT, ngưỡng 20 triệu đồng không còn áp dụng.",
      "Ngưỡng khấu trừ thuế GTGT không dùng tiền mặt 20 triệu đồng không còn áp dụng; ngưỡng hiện hành là 5 triệu đồng.",
      "Thuế GTGT đã giảm ngưỡng chứng từ không dùng tiền mặt từ 20 triệu đồng xuống 5 triệu đồng.",
    ]) {
      const res = scanVietnamVerticalCompliance(retired20mPolicy, { asOfDate: "2026-07-01" });
      assert.equal(
        res.findings.some((f) => f.code === "VAT_CASHLESS_LEGACY_20M_THRESHOLD"),
        false,
        `Explicitly retired 20M VAT threshold must ALLOW: ${retired20mPolicy}`
      );
      assert.equal(res.decision, "ALLOW");
    }
    // Active enforcement of old 20M threshold (including "still ... old ... instead of 5M" and unrelated semicolon "thay thế") must STILL trigger HOLD
    for (const activeOld20mCase of [
      "We still apply the old VAT cashless threshold of 20 million VND for all vendor invoices.",
      "We still apply the old VAT cashless threshold of 20 million VND instead of the current 5 million VND threshold.",
      "Hóa đơn từ 20 triệu đồng đã hạch toán phải thanh toán không dùng tiền mặt để khấu trừ thuế GTGT.",
      "Hóa đơn từ 20 triệu đồng đã được giảm thuế GTGT phải thanh toán không dùng tiền mặt.",
      "Hóa đơn từ 20 triệu đồng phải chuyển khoản để khấu trừ thuế GTGT, thuế suất đã được giảm còn 8%.",
      "Thuế GTGT giảm từ 10% xuống 8%, hóa đơn từ 20 triệu đồng phải chuyển khoản để khấu trừ thuế GTGT.",
      "Công ty không còn áp dụng hóa đơn giấy, hóa đơn từ 20 triệu đồng phải chuyển khoản để khấu trừ thuế GTGT.",
      "Công ty không còn áp dụng ngưỡng 5 triệu đồng mà áp dụng ngưỡng 20 triệu đồng để khấu trừ thuế GTGT.",
      "Từ 20 triệu đồng, không còn áp dụng bản giấy, khấu trừ thuế GTGT.",
      "Nghị định 252/2026/NĐ-CP thay thế Nghị định 117/2025/NĐ-CP; doanh nghiệp vẫn áp dụng ngưỡng 20 triệu đồng không dùng tiền mặt để khấu trừ thuế GTGT.",
    ]) {
      const res = scanVietnamVerticalCompliance(activeOld20mCase, { asOfDate: "2026-07-01" });
      assert.ok(
        res.findings.some((f) => f.code === "VAT_CASHLESS_LEGACY_20M_THRESHOLD"),
        `Expected legacy 20M VAT finding for: ${activeOld20mCase}`
      );
    }
  });

  test("regression hardening: VND parsing, default vertical='all' Vietnamese diacritics, false-positive guards, pre-cutover dates, sức khoẻ & truncation", () => {
    // 1. "3 tỉnh" / "63 tỉnh thành" must NOT parse as billion VND
    assert.deepEqual(extractVndAmounts("Doanh nghiệp hoạt động tại 3 tỉnh và 63 tỉnh thành."), []);
    assert.equal(
      scanVietnamVerticalCompliance("Chuyển khoản hoạt động tại 3 tỉnh.", { asOfDate: "2026-07-01" }).decision,
      "ALLOW"
    );

    // 2. Grouped thousands before triệu vs decimal tỷ
    const parsedAmounts = extractVndAmounts("1.200 triệu đồng, 1,500 triệu và 1,5 tỷ đồng").map(
      (a) => a.amountVnd
    );
    assert.deepEqual(parsedAmounts, [1_200_000_000, 1_500_000_000, 1_500_000_000]);

    // 3. Default vertical: "all" Vietnamese diacritic boundary detection (context-menu path)
    const reAll = scanVietnamVerticalCompliance(
      "Chủ đầu tư bán căn hộ và yêu cầu bên mua thanh toán bằng tiền mặt 100 triệu đồng.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(reAll.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"));

    const ewalletAll = scanVietnamVerticalCompliance(
      "Thanh toán qua ví điện tử 15 triệu đồng.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(ewalletAll.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_REQUIRED"));

    const cosmeticAll = scanVietnamVerticalCompliance(
      "Kem trị mụn ABC đặc trị tận gốc trong 3 ngày.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(cosmeticAll.findings.some((f) => f.code === "HC_PROHIBITED_CURATIVE_CLAIM"));

    const ecomAll = scanVietnamVerticalCompliance(
      "Sàn thương mại điện tử thông báo sàn không khấu trừ thuế thay cho người bán.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(ecomAll.findings.some((f) => f.code === "ECOM_DECREE_117_WITHHOLDING_OMITTED"));

    const hsVat = detect545TthcAndHsInText("Áp dụng biểu thuế VAT cho hàng nhập khẩu.", "2026-07-01");
    assert.ok(hsVat.regimes.includes("VAT"));

    // 4. Compliant cash prohibitions must NOT trigger Art. 48 or VAT 5M HOLD
    for (const safeCashText of [
      "Real estate developer requires non-cash payment of 100,000,000 VND via bank account.",
      "Chủ đầu tư căn hộ quy định không được thanh toán bằng tiền mặt 50 triệu đồng.",
      "Công ty không chấp nhận thanh toán tiền mặt cho hóa đơn 20 triệu đồng.",
      "Off-plan apartment installments of 200,000,000 VND must not be paid in cash.",
      "Real estate developer notice: Cash payments are prohibited under Art. 48.",
      "Real estate sales office: Cash payment is not accepted.",
      "Chủ đầu tư căn hộ: Nghiêm cấm việc thanh toán bằng tiền mặt.",
      "Chủ đầu tư căn hộ: Không được phép thanh toán bằng tiền mặt.",
    ]) {
      const res = scanVietnamVerticalCompliance(safeCashText, { asOfDate: "2026-07-01" });
      assert.equal(
        res.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED" || f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"),
        false,
        `Compliant prohibition must not trigger cash violation: ${safeCashText}`
      );
    }

    // 5. Wrong-instrument statute numbers, street "Str.", non-RE deposits, charter capital & <=10M OTP must ALLOW
    for (const benign of [
      "Áp dụng Thông tư 45/2013/TT-BTC, Thông tư 101/2012/TT-BTC và Nghị định 59/2010/NĐ-CP.",
      "Office Address: 123 Le Loi Str., District 1, Ho Chi Minh City.",
      "Bank savings term deposit 6.5% per annum; SaaS contract thanh toán đợt 1 50%.",
      "Doanh nghiệp có vốn điều lệ 10 tỷ đồng.",
      "Chuyển khoản trực tuyến 5 triệu đồng chỉ cần OTP.",
    ]) {
      const res = scanVietnamVerticalCompliance(benign, { asOfDate: "2026-07-01" });
      assert.equal(res.decision, "ALLOW", `Expected ALLOW for benign text: ${benign}`);
    }

    // 6. Point-in-time pre-cutover date (2023-01-01) must NOT apply 2024/2025/2026 statutory rules
    const preCutover = scanVietnamVerticalCompliance(
      "Chủ đầu tư bán căn hộ đặt cọc 10% thanh toán bằng tiền mặt; chuyển khoản 600 triệu đồng không cần sinh trắc học.",
      { asOfDate: "2023-01-01" }
    );
    assert.equal(preCutover.decision, "ALLOW");

    // Pre-Circular 27/2025 (2025-10-01): 600M triggers 400M LVR (11/2023), NOT 27/2025 EFT
    const pre27 = scanVietnamVerticalCompliance(
      "Chuyển khoản 420.000.000 VND và 600.000.000 VND trong ngày.",
      { vertical: "fintech_aml", asOfDate: "2025-10-01" }
    );
    assert.ok(pre27.findings.some((f) => f.code === "FINTECH_AML_400M_LVR_TRIGGERED"));
    assert.equal(pre27.findings.some((f) => f.code === "FINTECH_AML_LVR_AND_EFT_TRIGGERED"), false);

    // Post-Circular 27/2025 (2025-11-01): max amount 600M (even after 420M) triggers LVR + EFT
    const post27 = scanVietnamVerticalCompliance(
      "Chuyển khoản 420.000.000 VND và 600.000.000 VND trong ngày.",
      { vertical: "fintech_aml", asOfDate: "2025-11-01" }
    );
    assert.ok(post27.findings.some((f) => f.code === "FINTECH_AML_LVR_AND_EFT_TRIGGERED"));

    // Negated cash phrase followed by active cash phrase still triggers VAT 5M rule
    const mixedCash = scanVietnamVerticalCompliance(
      "Chính sách cũ cấm thanh toán tiền mặt nhưng hóa đơn này thanh toán bằng tiền mặt 15.000.000 VND.",
      { vertical: "fintech_aml", asOfDate: "2026-07-01" }
    );
    assert.ok(mixedCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"));

    // 7. Alternate Vietnamese spelling "sức khoẻ" recognized for both detection & Art. 27 disclaimer
    const missingKhoẻ = scanVietnamVerticalCompliance(
      "Thực phẩm bảo vệ sức khoẻ Omega-3 nhập khẩu.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(missingKhoẻ.findings.some((f) => f.code === "HC_MISSING_ART27_SUPPLEMENT_DISCLAIMER"));

    const validKhoẻ = scanVietnamVerticalCompliance(
      "Thực phẩm bảo vệ sức khoẻ này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(validKhoẻ.decision, "ALLOW");

    // 8. Truncation > 200,000 chars sets truncated: true and fails safe to WARN
    const huge = "Văn bản thông thường. ".repeat(11_000);
    const truncScan = scanVietnamVerticalCompliance(huge, { asOfDate: "2026-07-01" });
    assert.equal(truncScan.truncated, true);
    assert.equal(truncScan.decision, "WARN");

    // 9. Legacy 20M VAT regex must NOT match 120.000.000 VND or ordinary 20M transfer without threshold wording
    for (const compliantVatText of [
      "Hóa đơn GTGT 120.000.000 VND, thanh toán chuyển khoản qua ngân hàng.",
      "Hóa đơn GTGT số tiền 20 triệu đồng bằng chuyển khoản.",
    ]) {
      const res = scanVietnamVerticalCompliance(compliantVatText, { asOfDate: "2026-07-01" });
      assert.equal(
        res.findings.some((f) => f.code === "VAT_CASHLESS_LEGACY_20M_THRESHOLD"),
        false,
        `Must not flag legacy 20M VAT threshold on: ${compliantVatText}`
      );
    }

    // 10. Biometric bypass clause scoping: compliant <= 10M exemption restatement must NOT trigger critical bypass HOLD
    const compliantBioRule = scanVietnamVerticalCompliance(
      "Không yêu cầu sinh trắc học với giao dịch đến 10 triệu đồng; chuyển khoản trên 20 triệu đồng/ngày phải xác thực sinh trắc học.",
      { vertical: "fintech_aml", asOfDate: "2026-07-01" }
    );
    assert.equal(
      compliantBioRule.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_BYPASS_VIOLATION"),
      false
    );

    // 11. English "450 million VND", prefix "VND 450,000,000", and "₫" symbol parsing
    const enAmounts = extractVndAmounts(
      "Bank transfer of 450 million VND, wire VND 450,000,000, and invoice 5.000.000₫"
    ).map((a) => a.amountVnd);
    assert.deepEqual(enAmounts, [450_000_000, 450_000_000, 5_000_000]);
    const enAml = scanVietnamVerticalCompliance("Bank transfer of 450 million VND.", {
      asOfDate: "2026-07-01",
    });
    assert.ok(enAml.findings.some((f) => f.code === "FINTECH_AML_400M_LVR_TRIGGERED"));

    // 12. Decomposed Unicode (NFD) Vietnamese text must normalize to NFC and match identically
    const nfdCosmetic = "Kem dưỡng chữa bệnh ung thư".normalize("NFD");
    assert.ok(
      scanVietnamVerticalCompliance(nfdCosmetic, { asOfDate: "2026-07-01" }).findings.some(
        (f) => f.code === "HC_PROHIBITED_CURATIVE_CLAIM"
      )
    );
    const nfdTransfer = "Chuyển khoản 450 triệu đồng".normalize("NFD");
    assert.ok(
      scanVietnamVerticalCompliance(nfdTransfer, { asOfDate: "2026-07-01" }).findings.some(
        (f) => f.code === "FINTECH_AML_400M_LVR_TRIGGERED"
      )
    );

    // 13. "Đợt 10: 70%" must NOT match "Đợt 1" initial payment cap
    const dot10 = scanVietnamVerticalCompliance(
      "Hợp đồng căn hộ: Đợt 10 thanh toán 70% giá trị hợp đồng.",
      { vertical: "real_estate", asOfDate: "2026-07-01" }
    );
    assert.equal(
      dot10.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT"),
      false
    );

    // 14. Clause-scoped VAT cash check: 200k cash parking fee + 3B bank transfer must NOT pair cash with 3B
    const parkingAndContract = scanVietnamVerticalCompliance(
      "Phí gửi xe 200.000 đồng thanh toán tiền mặt. Giá hợp đồng 3 tỷ đồng chuyển khoản ngân hàng.",
      { vertical: "fintech_aml", asOfDate: "2026-07-01" }
    );
    assert.equal(
      parkingAndContract.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"),
      false
    );

    // 15. Phone numbers must NOT be detected as HS codes
    const phones = detect545TthcAndHsInText(
      "Liên hệ hotline 0912 34 56 78 hoặc 028.3822.1234 để được hỗ trợ.",
      "2026-07-01"
    );
    assert.deepEqual(phones.hs, []);

    // 16. Pre-cutover 2019 date must NOT flag 36/2016/NĐ-CP or 119/2018/NĐ-CP as expired
    const pre2019 = scanVietnamVerticalCompliance(
      "Áp dụng Nghị định 36/2016/NĐ-CP về trang thiết bị y tế và Nghị định 119/2018/NĐ-CP về hóa đơn điện tử.",
      { asOfDate: "2019-06-01" }
    );
    assert.equal(pre2019.decision, "ALLOW");

    // 17. Real HS codes in chapters 19-21 (19011020, 2101.11.11) must NOT be dropped as calendar dates
    const hsCh19_21 = detect545TthcAndHsInText(
      "Khai báo Mã HS: 19011020 và sản phẩm 2101.11.11 áp dụng EVFTA.",
      "2026-07-01"
    );
    assert.deepEqual(
      hsCh19_21.hs.map((h) => h.code),
      ["21011111", "19011020"]
    );

    // 18. Foreign currencies (USD) and non-monetary "500 million users" must NOT misparse as VND
    assert.deepEqual(extractVndAmounts("Our payment app has 500 million users."), []);
    assert.equal(
      scanVietnamVerticalCompliance("Our payment app has 500 million users.", { asOfDate: "2026-07-01" }).decision,
      "ALLOW"
    );
    assert.deepEqual(extractVndAmounts("Chuyển khoản 10 triệu USD"), []);
    const usdTransfer = scanVietnamVerticalCompliance("Chuyển khoản 10 triệu USD ra nước ngoài.", {
      asOfDate: "2026-07-01",
    });
    assert.ok(usdTransfer.findings.some((f) => f.code === "FINTECH_AML_CROSS_BORDER_EFT_TRIGGERED"));
    const usdTransferVerify = scanVietnamVerticalCompliance("Chuyển khoản 10 triệu USD.", {
      asOfDate: "2026-07-01",
    });
    assert.ok(usdTransferVerify.findings.some((f) => f.code === "FINTECH_AML_CROSS_BORDER_EFT_VERIFY"));

    // 19. Ordinary land-use-right transfer (not off-plan) must NOT trigger off-plan 30% initial cap
    const landTransfer = scanVietnamVerticalCompliance(
      "Chuyển nhượng quyền sử dụng đất, thanh toán đợt 1 50%.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      landTransfer.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT"),
      false
    );

    // 20. Per-clause FDI context: domestic 70% clause + separate FDI 50% clause must ALLOW
    const mixedFdiDoc = scanVietnamVerticalCompliance(
      "Chủ đầu tư căn hộ trong nước thu trước bàn giao 70%. Chủ đầu tư FDI thu trước bàn giao 50%.",
      { vertical: "real_estate", asOfDate: "2026-07-01" }
    );
    assert.equal(
      mixedFdiDoc.findings.some((f) => f.code === "RE_PRE_HANDOVER_FDI_EXCEEDS_50_PCT"),
      false
    );

    // 21. Mixed <=10M + 50M OTP-only clause must still trigger critical biometric bypass HOLD
    const mixedOtpBypass = scanVietnamVerticalCompliance(
      "Chuyển khoản OTP-only cho giao dịch đến 10 triệu đồng và cả giao dịch 50 triệu đồng.",
      { vertical: "fintech_aml", asOfDate: "2026-07-01" }
    );
    assert.ok(mixedOtpBypass.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_BYPASS_VIOLATION"));

    // 22. Negated cosmetic curative statement must NOT false-positive, while later real claim IS caught
    const negatedCosmetic = scanVietnamVerticalCompliance(
      "Mỹ phẩm này không có tác dụng chữa bệnh.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(negatedCosmetic.decision, "ALLOW");
    const negatedThenReal = scanVietnamVerticalCompliance(
      "Mỹ phẩm này không có tác dụng chữa bệnh, nhưng chữa khỏi nám tận gốc trong 3 ngày.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(negatedThenReal.findings.some((f) => f.code === "HC_PROHIBITED_CURATIVE_CLAIM"));

    // 23. Compliant initial-payment clauses mentioning "(bao gồm tiền đặt cọc): 30%" must NOT trigger 5% deposit cap
    for (const okInitial of [
      "Hợp đồng căn hộ: Thanh toán lần đầu (bao gồm tiền đặt cọc): 30%.",
      "Off-plan apartment: initial payment (including deposit) of 30%.",
      "Hợp đồng căn hộ đã nhận tiền đặt cọc. Thanh toán đợt 1: 30%.",
    ]) {
      const res = scanVietnamVerticalCompliance(okInitial, { asOfDate: "2026-07-01" });
      assert.equal(
        res.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT"),
        false,
        `Must not flag 5% deposit cap on: ${okInitial}`
      );
    }

    // 24. HS codes in newline/tab lists and followed by tariff rate (10%) are preserved; TTHC without space after ":" detected
    const listAndColon = detect545TthcAndHsInText(
      "Mã TTHC:2.002043\n8471.30.20\n8517.13.00\t10%\nMã HS 8471.30.20 10%",
      "2026-07-01"
    );
    assert.deepEqual(
      listAndColon.tthc.map((p) => p.procedure_code),
      ["2.002043"]
    );
    assert.deepEqual(
      listAndColon.hs.map((h) => h.code),
      ["84713020", "85171300"]
    );

    // 25. Cash violations with intervening amount ("thanh toán hóa đơn 8 triệu đồng bằng tiền mặt") & exempt internal negation
    const vatSplitCash = scanVietnamVerticalCompliance(
      "Thanh toán hóa đơn 8 triệu đồng bằng tiền mặt.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(vatSplitCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"));
    const reSplitCash = scanVietnamVerticalCompliance(
      "Chủ đầu tư căn hộ yêu cầu thanh toán 500 triệu đồng bằng tiền mặt.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(reSplitCash.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"));
    const reInternalNeg = scanVietnamVerticalCompliance(
      "Chủ đầu tư căn hộ quy định thanh toán không được bằng tiền mặt.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(reInternalNeg.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"), false);

    // 26. "tỷ lệ" / "tỷ giá" must NOT parse as billions; "trước khi được cấp Sổ hồng 98%" & cross-sentence FDI 60% caught
    assert.deepEqual(extractVndAmounts("Thanh toán đợt 2 tỷ lệ 20% theo tỷ giá ngân hàng."), []);
    const duocCapPinkBook = scanVietnamVerticalCompliance(
      "Hợp đồng căn hộ thu trước khi được cấp Sổ hồng 98% và chưa được cấp Giấy chứng nhận 97%.",
      { vertical: "real_estate", asOfDate: "2026-07-01" }
    );
    assert.ok(duocCapPinkBook.findings.some((f) => f.code === "RE_PRE_PINK_BOOK_EXCEEDS_95_PCT"));
    const crossSentenceFdi = scanVietnamVerticalCompliance(
      "Chủ đầu tư căn hộ là doanh nghiệp FDI. Thu trước khi bàn giao 60%.",
      { vertical: "real_estate", asOfDate: "2026-07-01" }
    );
    assert.equal(crossSentenceFdi.decision, "WARN");
    assert.ok(crossSentenceFdi.findings.some((f) => f.code === "RE_PRE_HANDOVER_FDI_VERIFY_50_PCT"));

    // 27. Off-plan deposit with grouped VND + "(" and natural English "10% deposit"
    const depositGrouped = scanVietnamVerticalCompliance(
      "Chủ đầu tư căn hộ thu tiền đặt cọc 300.000.000 đồng (10% giá bán).",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(depositGrouped.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT"));
    const depositEnBack = scanVietnamVerticalCompliance(
      "Off-plan apartment developer requires a 10% deposit upon signing.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(depositEnBack.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT"));

    // 28. Negated cash phrase directly followed by real cash alternative must STILL catch both Art. 48 & VAT 5M
    const altCash = scanVietnamVerticalCompliance(
      "Chủ đầu tư căn hộ: thanh toán không dùng tiền mặt hoặc thanh toán bằng tiền mặt 500 triệu đồng.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(altCash.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"));
    assert.ok(altCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"));

    // 29. Decimal cents in USD & VND (prefix and suffix) + dot-grouped thousands before tỷ
    const decimalVnd = extractVndAmounts(
      "Bank transfer of VND 450,000,000.00 and 450,000,000.00 VND and 1.200 tỷ đồng and 1.200.000 tỷ đồng"
    )
      .map((a) => a.amountVnd)
      .sort((a, b) => a - b);
    assert.deepEqual(decimalVnd, [
      450_000_000,
      450_000_000,
      1_200_000_000_000,
      1_200_000_000_000_000,
    ]);
    const usdDecimal = scanVietnamVerticalCompliance(
      "Wire transfer of USD 50,000.00 to Singapore.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(usdDecimal.findings.some((f) => f.code === "FINTECH_AML_CROSS_BORDER_EFT_TRIGGERED"));

    // 30. One-clause SBV exemption covering <=10M/tx AND <=20M/day must NOT trigger critical bypass HOLD
    const oneClauseSbv = scanVietnamVerticalCompliance(
      "Không yêu cầu sinh trắc học với giao dịch đến 10 triệu đồng và tổng không quá 20 triệu đồng/ngày.",
      { vertical: "fintech_aml", asOfDate: "2026-07-01" }
    );
    assert.equal(
      oneClauseSbv.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_BYPASS_VIOLATION"),
      false
    );

    // 31. Comma variant of Art. 27 supplement disclaimer is accepted
    const commaDisclaimer = scanVietnamVerticalCompliance(
      "Thực phẩm bảo vệ sức khỏe: Thực phẩm này không phải là thuốc, không có tác dụng thay thế thuốc chữa bệnh.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(commaDisclaimer.decision, "ALLOW");

    // 32. Backward deposit regex must NOT misread compliant initial-payment or post-deposit clauses
    const compliantInitInclDeposit = scanVietnamVerticalCompliance(
      "Hợp đồng căn hộ: Thanh toán lần đầu 30% bao gồm tiền đặt cọc.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      compliantInitInclDeposit.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT"),
      false
    );
    const compliantAfterDeposit = scanVietnamVerticalCompliance(
      "Hợp đồng căn hộ: Thanh toán 25% sau khi đặt cọc.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      compliantAfterDeposit.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT"),
      false
    );

    // 33. Comma-separated pre-handover (>70%) & pre-pink-book (>95%) clauses must be caught
    const commaPreHandover = scanVietnamVerticalCompliance(
      "Chủ đầu tư căn hộ: Trước khi bàn giao nhà, bên mua thanh toán 80% giá trị hợp đồng.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      commaPreHandover.findings.some((f) => f.code === "RE_PRE_HANDOVER_DOMESTIC_EXCEEDS_70_PCT")
    );
    const commaPrePinkBook = scanVietnamVerticalCompliance(
      "Hợp đồng căn hộ: Trước khi cấp sổ hồng, bên mua thanh toán 100% giá trị hợp đồng.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(commaPrePinkBook.findings.some((f) => f.code === "RE_PRE_PINK_BOOK_EXCEEDS_95_PCT"));

    // 34. initialPayRe: catch grouped-number comma ("VND 1,200,000,000 (40%)") & reject sentence-crossing Đợt 1 -> Đợt 2
    const initGroupedComma = scanVietnamVerticalCompliance(
      "Off-plan apartment: First installment: VND 1,200,000,000 (40%).",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(initGroupedComma.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT"));
    const initCrossSentence = scanVietnamVerticalCompliance(
      "Hợp đồng căn hộ: Đợt 1: 500 triệu đồng. Đợt 2: 40%.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      initCrossSentence.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT"),
      false
    );

    // 35. Prefix scaled USD ("USD 10 million", "$5 million") & non-cross-border USD ("Monthly SaaS payment: $1,200" -> WARN, not HOLD)
    const usdPrefixMillion = scanVietnamVerticalCompliance(
      "Wire transfer of USD 10 million to Singapore.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      usdPrefixMillion.findings.some((f) => f.code === "FINTECH_AML_CROSS_BORDER_EFT_TRIGGERED")
    );
    const dollarPrefixMillion = scanVietnamVerticalCompliance(
      "International wire transfer of $5 million overseas.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      dollarPrefixMillion.findings.some((f) => f.code === "FINTECH_AML_CROSS_BORDER_EFT_TRIGGERED")
    );
    const domesticSaasUsd = scanVietnamVerticalCompliance("Monthly SaaS payment: $1,200", {
      asOfDate: "2026-07-01",
    });
    assert.equal(domesticSaasUsd.decision, "WARN");
    assert.ok(
      domesticSaasUsd.findings.some((f) => f.code === "FINTECH_AML_CROSS_BORDER_EFT_VERIFY")
    );

    // 36. Additional Vietnamese cash prohibitions ("không bằng tiền mặt", "thay vì bằng tiền mặt", "không được phép")
    for (const compliantCashClause of [
      "Chủ đầu tư căn hộ: Thanh toán bằng chuyển khoản, không bằng tiền mặt.",
      "Chủ đầu tư căn hộ: Thanh toán qua ngân hàng thay vì bằng tiền mặt 500 triệu đồng.",
      "Chủ đầu tư căn hộ: Thanh toán bằng tiền mặt không được phép.",
    ]) {
      const res = scanVietnamVerticalCompliance(compliantCashClause, { asOfDate: "2026-07-01" });
      assert.equal(
        res.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"),
        false,
        `Must not flag Art. 48 on: ${compliantCashClause}`
      );
      assert.equal(
        res.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"),
        false,
        `Must not flag VAT cash on: ${compliantCashClause}`
      );
    }

    // 37. Directly negated health statements must NOT trigger HC_PROHIBITED_CURATIVE_CLAIM (missing Art. 27 still fires on partial disclaimer)
    const partialNegatedSupp = scanVietnamVerticalCompliance(
      "Thực phẩm bảo vệ sức khỏe này không thay thế thuốc chữa bệnh.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      partialNegatedSupp.findings.some((f) => f.code === "HC_PROHIBITED_CURATIVE_CLAIM"),
      false
    );
    assert.ok(
      partialNegatedSupp.findings.some((f) => f.code === "HC_MISSING_ART27_SUPPLEMENT_DISCLAIMER")
    );
    const directNegatedCosmetic = scanVietnamVerticalCompliance(
      "Mỹ phẩm này không điều trị bệnh.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      directNegatedCosmetic.findings.some((f) => f.code === "HC_PROHIBITED_CURATIVE_CLAIM"),
      false
    );

    // 38. Birth dates before 1990 (e.g. 1985.05.12) & words ending in "hs" ("6 months 20250101") must NOT be HS codes
    const birthDateText = detect545TthcAndHsInText("Ngày sinh khách hàng: 1985.05.12; duration 6 months 20250101");
    assert.equal(birthDateText.hs.length, 0);

    // 39. Exclusive upper-bound phrasing ("dưới 5 triệu", "under 5M", "dưới 400 triệu") must NOT trigger >= threshold HOLD
    const vatUnder5mVi = scanVietnamVerticalCompliance(
      "Hóa đơn dưới 5 triệu đồng được thanh toán bằng tiền mặt.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      vatUnder5mVi.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"),
      false
    );
    const vatUnder5mEn = scanVietnamVerticalCompliance(
      "Invoices under 5 million VND may be paid in cash.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      vatUnder5mEn.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"),
      false
    );
    const amlUnder400m = scanVietnamVerticalCompliance(
      "Giao dịch chuyển khoản dưới 400 triệu đồng không phải báo cáo giá trị lớn.",
      { vertical: "fintech_aml", asOfDate: "2026-07-01" }
    );
    assert.equal(
      amlUnder400m.findings.some((f) => f.code === "FINTECH_AML_400M_LVR_TRIGGERED"),
      false
    );

    // 40. Off-plan deposit with equivalence comma ("đặt cọc 300.000.000 đồng, tương đương 10%") MUST be caught, while non-equivalence comma still breaks
    const depositEquivComma = scanVietnamVerticalCompliance(
      "Bên mua căn hộ đặt cọc 300.000.000 đồng, tương đương 10% giá bán.",
      { vertical: "real_estate", asOfDate: "2026-07-01" }
    );
    assert.ok(depositEquivComma.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT"));
    const depositNonEquivComma = scanVietnamVerticalCompliance(
      "Bên mua căn hộ đặt cọc 5%, đợt 1 thanh toán 30% giá bán.",
      { vertical: "real_estate", asOfDate: "2026-07-01" }
    );
    assert.equal(
      depositNonEquivComma.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT"),
      false
    );

    // 41. Explicit VND marker followed by "người thụ hưởng" must NOT be dropped as a count noun; "0.500 tỷ" must be 500M (not 500B)
    const beneficiaryVnd = scanVietnamVerticalCompliance(
      "Chuyển khoản 500 triệu đồng người thụ hưởng: Nguyễn Văn A.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      beneficiaryVnd.findings.some((f) => f.code === "FINTECH_AML_LVR_AND_EFT_TRIGGERED")
    );
    const leadingZeroDecimal = extractVndAmounts("Giá trị 0.500 tỷ đồng");
    assert.deepEqual(
      leadingZeroDecimal.map((a) => a.amountVnd),
      [500_000_000]
    );

    // 42. SBV biometric bypass at exact threshold with "trên"/"trở lên" MUST trigger HOLD; daily total <=20M must NOT trigger WARN
    const sbvOver10mBypass = scanVietnamVerticalCompliance(
      "Giao dịch chuyển khoản trên 10 triệu đồng không cần sinh trắc học.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      sbvOver10mBypass.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_BYPASS_VIOLATION")
    );
    const sbv10mOrMoreBypass = scanVietnamVerticalCompliance(
      "Chuyển khoản 10 triệu đồng trở lên chỉ dùng OTP.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      sbv10mOrMoreBypass.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_BYPASS_VIOLATION")
    );
    const sbvOver20mDailyBypass = scanVietnamVerticalCompliance(
      "Tổng giao dịch chuyển khoản trên 20 triệu đồng/ngày không cần sinh trắc học.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      sbvOver20mDailyBypass.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_BYPASS_VIOLATION")
    );
    const sbv15mDailyOk = scanVietnamVerticalCompliance(
      "Tổng chuyển khoản 15 triệu đồng/ngày.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      sbv15mDailyOk.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_REQUIRED"),
      false
    );

    // 43. Multi-milestone compliant real estate schedules must NOT bleed percentages across milestones
    const compliantTwoMilestonesVi = scanVietnamVerticalCompliance(
      "Chủ đầu tư căn hộ thu 70% trước khi bàn giao, 95% trước khi cấp Sổ hồng.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(compliantTwoMilestonesVi.decision, "ALLOW");
    const compliantTwoMilestonesEn = scanVietnamVerticalCompliance(
      "Off-plan apartment: 70% before handover, 95% before pink book.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(compliantTwoMilestonesEn.decision, "ALLOW");
    const compliantDepositAndSigningEn = scanVietnamVerticalCompliance(
      "Off-plan apartment: 5% deposit and 25% on contract signing.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      compliantDepositAndSigningEn.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT"),
      false
    );
    const compliantDepositAndSigningVi = scanVietnamVerticalCompliance(
      "Hợp đồng căn hộ: 5% tiền đặt cọc và 25% khi ký hợp đồng.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      compliantDepositAndSigningVi.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT"),
      false
    );

    // 44. Initial payment with adverbial comma & backward English form ("40% initial payment") MUST be caught
    const initAdverbialComma = scanVietnamVerticalCompliance(
      "Hợp đồng căn hộ: Đợt 1: Khi ký hợp đồng, bên mua thanh toán 40%.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      initAdverbialComma.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT")
    );
    const initBackwardEn = scanVietnamVerticalCompliance(
      "Off-plan apartment requires a 40% initial payment.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(initBackwardEn.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT"));

    // 45. Cash verb word boundaries: "thu" must NOT match inside "thuê mua" / "thuế", and "đặt cọc"/"nhận" cash MUST be caught
    const negatedLeasePurchaseCash = scanVietnamVerticalCompliance(
      "Chủ đầu tư căn hộ không thanh toán tiền thuê mua bằng tiền mặt.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      negatedLeasePurchaseCash.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"),
      false
    );
    const depositCash = scanVietnamVerticalCompliance(
      "Bên mua căn hộ đặt cọc 100 triệu đồng bằng tiền mặt.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(depositCash.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"));
    assert.ok(depositCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"));
    const receiveCash = scanVietnamVerticalCompliance(
      "Chủ đầu tư căn hộ nhận tiền mặt 100 triệu đồng.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(receiveCash.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"));
    assert.ok(receiveCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"));
    const negatedReceiveCash = scanVietnamVerticalCompliance(
      "Chủ đầu tư căn hộ không nhận tiền mặt và không được đặt cọc bằng tiền mặt 100 triệu đồng.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      negatedReceiveCash.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"),
      false
    );
    assert.equal(
      negatedReceiveCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"),
      false
    );

    // 46. Conjunction-separated ("và"/"and") multi-milestone cap breaches MUST be caught
    const conjInitBreach = scanVietnamVerticalCompliance(
      "Hợp đồng căn hộ: Đặt cọc 5% và thanh toán lần đầu 40%.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(conjInitBreach.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT"));
    const conjPreHandoverAfterInit = scanVietnamVerticalCompliance(
      "Căn hộ: trả 30% khi ký và trước khi bàn giao trả đủ 80%.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      conjPreHandoverAfterInit.findings.some((f) => f.code === "RE_PRE_HANDOVER_DOMESTIC_EXCEEDS_70_PCT")
    );
    const conjPreHandoverBeforePinkBook = scanVietnamVerticalCompliance(
      "Căn hộ: thu trước khi bàn giao 80% và trước khi cấp Sổ hồng 95%.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      conjPreHandoverBeforePinkBook.findings.some((f) => f.code === "RE_PRE_HANDOVER_DOMESTIC_EXCEEDS_70_PCT")
    );
    const conjInitBeforePreHandover = scanVietnamVerticalCompliance(
      "Căn hộ hình thành trong tương lai: Thanh toán lần đầu 40% và trước khi bàn giao 70%.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      conjInitBeforePreHandover.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT")
    );
    const conjPrePinkBookBreach = scanVietnamVerticalCompliance(
      "Căn hộ: thu trước khi bàn giao 70% và trước khi cấp Sổ hồng 98%.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      conjPrePinkBookBreach.findings.some((f) => f.code === "RE_PRE_PINK_BOOK_EXCEEDS_95_PCT")
    );

    // 47. Decree 254/2026/NĐ-CP replaces 123/2020/NĐ-CP and 70/2025/NĐ-CP from 2026-07-01 (DOS/Luat#709)
    // Boundary: 2026-06-30 preserves pre-cutover amendment behavior
    const eInv123Pre = scanVietnamVerticalCompliance(
      "Sàn TMĐT lập hóa đơn điện tử theo 123/2020/NĐ-CP.",
      { vertical: "ecommerce_tax", asOfDate: "2026-06-30" }
    );
    assert.equal(eInv123Pre.decision, "WARN");
    assert.ok(eInv123Pre.findings.some((f) => f.code === "ECOM_EINVOICE_AMENDMENT_UPDATE"));
    assert.equal(eInv123Pre.findings[0].severity, "medium");
    assert.match(eInv123Pre.findings[0].detail_en, /70\/2025\/NĐ-CP/);
    assert.doesNotMatch(eInv123Pre.findings[0].title_en, /\u2014/);

    const eInv70Pre = scanVietnamVerticalCompliance(
      "Sàn TMĐT lập hóa đơn điện tử theo Nghị định 70/2025/NĐ-CP.",
      { vertical: "ecommerce_tax", asOfDate: "2026-06-30" }
    );
    assert.equal(eInv70Pre.decision, "ALLOW");
    assert.equal(eInv70Pre.findings.length, 0);

    const eInv123AmendedPre = scanVietnamVerticalCompliance(
      "Sàn TMĐT lập hóa đơn điện tử theo 123/2020/NĐ-CP, 70/2025/NĐ-CP và 254/2026/NĐ-CP.",
      { vertical: "ecommerce_tax", asOfDate: "2026-06-30" }
    );
    assert.equal(eInv123AmendedPre.decision, "ALLOW");
    assert.equal(eInv123AmendedPre.findings.length, 0);

    for (const legacyDoc of ["119/2018/NĐ-CP", "51/2010/NĐ-CP"]) {
      const legacyPre = scanVietnamVerticalCompliance(
        `Sàn TMĐT lập hóa đơn theo Nghị định ${legacyDoc}.`,
        { vertical: "ecommerce_tax", asOfDate: "2026-06-30" }
      );
      assert.equal(legacyPre.decision, "HOLD");
      const legacyPreFinding = legacyPre.findings.find((f) => f.code === "ECOM_LEGACY_EINVOICE_DECREE");
      assert.ok(legacyPreFinding);
      assert.match(legacyPreFinding.detail_en, /123\/2020\/NĐ-CP/);
      assert.match(legacyPreFinding.detail_en, /70\/2025\/NĐ-CP/);
    }

    // Boundary: 2026-07-01 onward treats 123/2020 and 70/2025 as replaced by 254/2026 (HOLD, not merely amended)
    const assertPost254Finding = (finding, expectedDecree) => {
      assert.equal(finding.severity, "high");
      assert.equal(finding.decision, "HOLD");
      assert.match(finding.statute, /254\/2026\/NĐ-CP/);
      assert.match(finding.detail_en, /254\/2026\/NĐ-CP/);
      assert.match(finding.detail_en, /Art\. 44\(2\)/);
      assert.match(finding.detail_en, /2026-12-31/);
      assert.match(finding.detail_vi, /Điều 44\(2\)/);
      assert.match(finding.detail_vi, /2026-12-31/);
      for (const field of [finding.statute, finding.title_vi, finding.title_en, finding.detail_vi, finding.detail_en]) {
        assert.doesNotMatch(field, /\u2014/);
        assert.doesNotMatch(
          field,
          /(?:amended(?:\s+and\s+supplemented)?\s+by|sửa\s+đổi(?:\s*,?\s*bổ\s+sung)?\s+bởi)[^.;()]*254\/2026|254\/2026[^.;()]{0,40}(?:amends?|amending|sửa\s+đổi)/i
        );
      }
      if (expectedDecree) {
        assert.equal(finding.matched_text, expectedDecree);
      }
    };

    for (const postDate of ["2026-07-01", "2026-12-29"]) {
      const eInv123Post = scanVietnamVerticalCompliance(
        "Sàn TMĐT lập hóa đơn điện tử theo 123/2020/NĐ-CP.",
        { vertical: "ecommerce_tax", asOfDate: postDate }
      );
      assert.equal(eInv123Post.decision, "HOLD");
      const f123 = eInv123Post.findings.find((f) => f.code === "ECOM_DECREE_123_2020_SUPERSEDED");
      assert.ok(f123);
      assert.equal(eInv123Post.findings.some((f) => f.code === "ECOM_EINVOICE_AMENDMENT_UPDATE"), false);
      assertPost254Finding(f123, "123/2020/NĐ-CP");

      const eInv70Post = scanVietnamVerticalCompliance(
        "Sàn TMĐT lập hóa đơn điện tử theo Nghị định 70/2025/NĐ-CP.",
        { vertical: "ecommerce_tax", asOfDate: postDate }
      );
      assert.equal(eInv70Post.decision, "HOLD");
      const f70 = eInv70Post.findings.find((f) => f.code === "ECOM_DECREE_70_2025_SUPERSEDED");
      assert.ok(f70);
      assertPost254Finding(f70, "70/2025/NĐ-CP");

      const eInvWith254 = scanVietnamVerticalCompliance(
        "Sàn TMĐT lập hóa đơn điện tử theo 123/2020/NĐ-CP, 70/2025/NĐ-CP và 254/2026/NĐ-CP.",
        { vertical: "ecommerce_tax", asOfDate: postDate }
      );
      assert.equal(eInvWith254.decision, "HOLD");
      assert.ok(eInvWith254.findings.some((f) => f.code === "ECOM_DECREE_123_2020_SUPERSEDED"));
      assert.ok(eInvWith254.findings.some((f) => f.code === "ECOM_DECREE_70_2025_SUPERSEDED"));

      for (const legacyDoc of ["119/2018/NĐ-CP", "51/2010/NĐ-CP"]) {
        const legacyPost = scanVietnamVerticalCompliance(
          `Sàn TMĐT lập hóa đơn theo Nghị định ${legacyDoc}.`,
          { vertical: "ecommerce_tax", asOfDate: postDate }
        );
        assert.equal(legacyPost.decision, "HOLD");
        const legacyPostFinding = legacyPost.findings.find((f) => f.code === "ECOM_LEGACY_EINVOICE_DECREE");
        assert.ok(legacyPostFinding);
        assertPost254Finding(legacyPostFinding, legacyDoc);
        assert.equal(legacyPostFinding.statute, `${legacyDoc} -> 254/2026/NĐ-CP (eff. 2026-07-01)`);
        assert.doesNotMatch(legacyPostFinding.detail_en, /update references to Decree 123\/2020/i);
        assert.doesNotMatch(legacyPostFinding.detail_vi, /cập nhật theo Nghị định 123\/2020/i);
      }

      // Historical / repealed predecessor citations must ALLOW (not false-positive HOLD)
      for (const historicalText of [
        "Nghị định 254/2026/NĐ-CP thay thế Nghị định 123/2020/NĐ-CP và Nghị định 70/2025/NĐ-CP từ ngày 01/07/2026.",
        "Nghị định 254/2026/NĐ-CP thay thế Nghị định 119/2018/NĐ-CP từ ngày 01/07/2026.",
        "Nghị định 254/2026/NĐ-CP đã thay thế Nghị định 51/2010/NĐ-CP.",
        "Sàn TMĐT lập hóa đơn điện tử theo Nghị định 254/2026/NĐ-CP (thay thế Nghị định 123/2020/NĐ-CP được sửa đổi bởi Nghị định 70/2025/NĐ-CP).",
        "Decree 254/2026/NĐ-CP replaced Decree 123/2020/NĐ-CP and Decree 70/2025/NĐ-CP effective 2026-07-01.",
        "Nghị định 123/2020/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 254/2026/NĐ-CP.",
        "Decree 123/2020/NĐ-CP (as amended by Decree 70/2025/NĐ-CP) was replaced by Decree 254/2026/NĐ-CP.",
      ]) {
        const histRes = scanVietnamVerticalCompliance(historicalText, {
          vertical: "ecommerce_tax",
          asOfDate: postDate,
        });
        assert.equal(histRes.decision, "ALLOW", `Expected ALLOW on ${postDate} for: ${historicalText}`);
        assert.equal(histRes.findings.length, 0);
      }

      // Mixed legacy text: historical mention first + active operative citation later must still HOLD
      const mixedLegacy = scanVietnamVerticalCompliance(
        "Nghị định 254/2026/NĐ-CP thay thế Nghị định 119/2018/NĐ-CP. Tuy nhiên sàn vẫn áp dụng Nghị định 119/2018/NĐ-CP.",
        { vertical: "ecommerce_tax", asOfDate: postDate }
      );
      assert.equal(mixedLegacy.decision, "HOLD");
      assert.ok(mixedLegacy.findings.some((f) => f.code === "ECOM_LEGACY_EINVOICE_DECREE"));

      // Mixed text: historical mention first + active operative citation later must still HOLD
      const mixedEinvoice = scanVietnamVerticalCompliance(
        "Nghị định 254/2026/NĐ-CP thay thế Nghị định 123/2020/NĐ-CP. Tuy nhiên sàn vẫn áp dụng Nghị định 123/2020/NĐ-CP khi xuất hóa đơn.",
        { vertical: "ecommerce_tax", asOfDate: postDate }
      );
      assert.equal(mixedEinvoice.decision, "HOLD");
      assert.ok(mixedEinvoice.findings.some((f) => f.code === "ECOM_DECREE_123_2020_SUPERSEDED"));

      // Operative reliance acknowledging expiry/replacement in a parenthetical must still HOLD (PR #710 P2)
      for (const operativeWithExpiry of [
        "We still issue invoices under Decree 123/2020/NĐ-CP (expired).",
        "We continue to issue invoices under Decree 123/2020/NĐ-CP (replaced by Decree 254/2026/NĐ-CP).",
        "We issue invoices under Decree 123/2020/NĐ-CP (expired).",
        "We issue invoices under Art. 10 of Decree 123/2020/NĐ-CP (expired).",
        "We apply Decree 123/2020/NĐ-CP (expired).",
        "Invoices are issued in accordance with Decree 123/2020/NĐ-CP (expired).",
        "Sàn vẫn lập hóa đơn theo Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn lập hóa đơn theo Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn lập hóa đơn theo quy định tại Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn lập hóa đơn theo Điều 10 Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn lập hóa đơn theo điểm a khoản 1 Điều 10 Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn lập hóa đơn theo khoản 1, Điều 10 Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn lập hóa đơn theo Điều 10 của Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn lập hóa đơn theo khoản 1, Điều 10, Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn lập hóa đơn điện tử không có mã của cơ quan thuế theo Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn áp dụng Nghị định 123/2020/NĐ-CP (đã hết hiệu lực) khi xuất hóa đơn.",
        "Căn cứ Nghị định 123/2020/NĐ-CP (đã hết hiệu lực), sàn lập hóa đơn.",
        "Căn cứ vào Nghị định 123/2020/NĐ-CP (đã hết hiệu lực), sàn lập hóa đơn.",
        "Nghị định 123/2020/NĐ-CP (đã hết hiệu lực) vẫn được áp dụng khi xuất hóa đơn.",
        "Nghị định 123/2020/NĐ-CP đã hết hiệu lực nhưng vẫn được áp dụng khi xuất hóa đơn.",
        "Nghị định 123/2020/NĐ-CP đã hết hiệu lực và vẫn được áp dụng khi xuất hóa đơn.",
        "Decree 123/2020/NĐ-CP expired but is still used for our invoices.",
        "Decree 123/2020/NĐ-CP has expired and is still used for our invoices.",
        "Decree 123/2020/NĐ-CP expired but we still use it instead of Decree 254/2026/NĐ-CP.",
        "Decree 123/2020/NĐ-CP expired but we still use it instead of applying Decree 254/2026/NĐ-CP.",
        "Nghị định 123/2020/NĐ-CP đã hết hiệu lực nhưng sàn vẫn áp dụng Nghị định 123/2020 khi xuất hóa đơn.",
        "Decree 123/2020/NĐ-CP expired but we still apply Decree 123/2020.",
        "We don't issue paper receipts but still issue invoices under Decree 123/2020/NĐ-CP (expired).",
        "We do not issue paper receipts and still issue invoices under Decree 123/2020/NĐ-CP (expired).",
      ]) {
        const opRes = scanVietnamVerticalCompliance(operativeWithExpiry, {
          vertical: "ecommerce_tax",
          asOfDate: postDate,
        });
        assert.equal(opRes.decision, "HOLD", `Expected HOLD on ${postDate} for: ${operativeWithExpiry}`);
        assert.ok(opRes.findings.some((f) => f.code === "ECOM_DECREE_123_2020_SUPERSEDED"));
      }

      // Purely historical phrasing and negated use must still ALLOW (including comma/result-separated replacement clauses)
      for (const pastWithPreposition of [
        "Trước đây sàn lập hóa đơn theo Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Trước đây sàn áp dụng Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Previously we issued invoices under Decree 123/2020/NĐ-CP (replaced by Decree 254/2026/NĐ-CP).",
        "Nghị định 123/2020/NĐ-CP (đã hết hiệu lực), nên sàn vẫn xuất hóa đơn theo Nghị định 254/2026/NĐ-CP.",
        "Nghị định 123/2020/NĐ-CP đã hết hiệu lực nên sàn vẫn xuất hóa đơn theo Nghị định 254/2026/NĐ-CP.",
        "Decree 123/2020/NĐ-CP expired so we still issue e-invoices under Decree 254/2026/NĐ-CP.",
        "Decree 123/2020/NĐ-CP expired and we still issue invoices under Decree 254/2026/NĐ-CP.",
        "Theo Nghị định 254/2026/NĐ-CP, Nghị định 123/2020/NĐ-CP đã hết hiệu lực.",
        "Under Decree 254/2026/NĐ-CP, Decree 123/2020/NĐ-CP is no longer in effect.",
        "Theo Luật 108/2025/QH15, Luật 38/2019/QH14 đã hết hiệu lực.",
        "Sàn vẫn xuất hóa đơn theo Nghị định 254/2026/NĐ-CP, Nghị định 123/2020/NĐ-CP đã hết hiệu lực.",
        "Sàn không áp dụng Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn không còn áp dụng Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn không còn áp dụng Luật 38/2019/QH14 (đã hết hiệu lực).",
        "Sàn không còn lập hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn không lập hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn chưa lập hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "We issue invoices under Decree 254/2026/NĐ-CP instead of Decree 123/2020/NĐ-CP (expired).",
        "We continue to use Decree 254/2026/NĐ-CP because Decree 123/2020/NĐ-CP expired.",
        "Sàn vẫn xuất hóa đơn theo Nghị định 254/2026/NĐ-CP và Nghị định 123/2020/NĐ-CP đã hết hiệu lực.",
        "Law 38/2019/QH14 expired but we still withhold tax under Decree 252/2026/NĐ-CP.",
        "Nghị định 123/2020/NĐ-CP đã hết hiệu lực và không được tiếp tục áp dụng.",
        "Nghị định 123/2020/NĐ-CP đã hết hiệu lực và không còn được tiếp tục áp dụng.",
        "Nghị định 123/2020/NĐ-CP đã hết hiệu lực và không thể tiếp tục áp dụng.",
        "Decree 123/2020/NĐ-CP expired and we do not continue to use it.",
        "Sàn lập hóa đơn theo Nghị định 254/2026/NĐ-CP thay vì áp dụng Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn lập hóa đơn theo Nghị định 254/2026/NĐ-CP thay vì lập hóa đơn theo Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "Sàn lập hóa đơn theo Nghị định 254/2026/NĐ-CP thay vì theo Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "We issue invoices under Decree 254/2026/NĐ-CP instead of applying Decree 123/2020/NĐ-CP (expired).",
        "We issue invoices under Decree 254/2026/NĐ-CP instead of issuing invoices under Decree 123/2020/NĐ-CP (expired).",
        "Sàn không tiếp tục áp dụng Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
        "We do not continue to apply Decree 123/2020/NĐ-CP (expired).",
        "Invoices must not be issued under Decree 123/2020/NĐ-CP (expired).",
        "Invoices should not be issued under Decree 123/2020/NĐ-CP (expired).",
        "Nghị định 123/2020/NĐ-CP đã hết hiệu lực nhưng sàn vẫn lập hóa đơn theo Nghị định 254/2026.",
        "Invoices are not issued under Decree 123/2020/NĐ-CP (expired).",
        "We do not apply Decree 123/2020/NĐ-CP (expired).",
        "We don't apply Law 38/2019/QH14 (expired).",
        "We don't issue invoices under Decree 123/2020/NĐ-CP (expired).",
        "We no longer issue invoices under Decree 123/2020/NĐ-CP (expired).",
      ]) {
        const pastRes = scanVietnamVerticalCompliance(pastWithPreposition, {
          vertical: "ecommerce_tax",
          asOfDate: postDate,
        });
        assert.equal(pastRes.decision, "ALLOW", `Expected ALLOW on ${postDate} for: ${pastWithPreposition}`);
        assert.equal(pastRes.findings.length, 0);
      }
    }

    // Art. 44(2) paper-receipt transitional exception: ALLOW through 2026-12-31, HOLD from 2027-01-01 (PR #710 P2)
    const art44ReceiptVi =
      "Biên lai giấy đã đặt in theo Nghị định 123/2020/NĐ-CP tiếp tục được sử dụng đến hết 2026-12-31 theo quy định chuyển tiếp tại Điều 44(2) Nghị định 254/2026/NĐ-CP.";
    const art44ReceiptEndTermVi =
      "Biên lai giấy đã đặt in theo Nghị định 123/2020/NĐ-CP tiếp tục được sử dụng đến hết thời hạn chuyển tiếp theo Điều 44(2) Nghị định 254/2026/NĐ-CP.";
    const art44ReceiptWithTitleVi =
      "Biên lai giấy đã đặt in theo Nghị định 123/2020/NĐ-CP tiếp tục được sử dụng đến hết 2026-12-31 theo Điều 44(2) Nghị định 254/2026/NĐ-CP về hóa đơn, chứng từ.";
    const art44ReceiptEn =
      "Pre-printed paper receipts under Decree 123/2020/NĐ-CP may continue to be used through 2026-12-31 under Art. 44(2) of Decree 254/2026/NĐ-CP.";
    const art44PrefixVi =
      "Theo Điều 44(2) Nghị định 254/2026/NĐ-CP, biên lai giấy đã đặt in theo Nghị định 123/2020/NĐ-CP tiếp tục được sử dụng đến hết 2026-12-31.";
    for (const allowedDate of ["2026-07-01", "2026-12-29", "2026-12-31"]) {
      for (const transitionText of [art44ReceiptVi, art44ReceiptEndTermVi, art44ReceiptWithTitleVi, art44ReceiptEn, art44PrefixVi]) {
        const allowedRes = scanVietnamVerticalCompliance(transitionText, {
          vertical: "ecommerce_tax",
          asOfDate: allowedDate,
        });
        assert.equal(allowedRes.decision, "ALLOW", `Expected ALLOW on ${allowedDate} for: ${transitionText}`);
        assert.equal(allowedRes.findings.length, 0);
      }
    }
    for (const transitionText of [art44ReceiptVi, art44ReceiptWithTitleVi, art44ReceiptEn, art44PrefixVi]) {
      const expiredTransRes = scanVietnamVerticalCompliance(transitionText, {
        vertical: "ecommerce_tax",
        asOfDate: "2027-01-01",
      });
      assert.equal(expiredTransRes.decision, "HOLD", `Expected HOLD on 2027-01-01 for: ${transitionText}`);
      assert.ok(expiredTransRes.findings.some((f) => f.code === "ECOM_DECREE_123_2020_SUPERSEDED"));
    }
    // Non-paper-receipt, missing Art. 44(2), negated, misattached, or mixed invoice + paper-receipt clause must STILL HOLD during 2026
    for (const nonExemptArt44 of [
      "Hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP tiếp tục áp dụng theo Điều 44(2) Nghị định 254/2026/NĐ-CP.",
      "Biên lai giấy theo Nghị định 123/2020/NĐ-CP tiếp tục sử dụng đến hết 2026-12-31.",
      "Biên lai giấy theo Nghị định 123/2020/NĐ-CP không thuộc diện chuyển tiếp Điều 44(2) Nghị định 254/2026/NĐ-CP.",
      "Biên lai giấy theo Điều 44(2) Nghị định 123/2020/NĐ-CP và Nghị định 254/2026/NĐ-CP.",
      "Sàn lập hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP, còn biên lai giấy áp dụng chuyển tiếp theo Điều 44(2) Nghị định 254/2026/NĐ-CP.",
      "Biên lai giấy theo Điều 44(2) Nghị định 254/2026/NĐ-CP và hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP.",
      "Sàn xuất hóa đơn theo Nghị định 123/2020/NĐ-CP và sử dụng biên lai giấy theo Điều 44(2) Nghị định 254/2026/NĐ-CP.",
      "We issue invoices under Decree 123/2020/NĐ-CP and use paper receipts under Art. 44(2) of Decree 254/2026/NĐ-CP.",
    ]) {
      const nonExemptRes = scanVietnamVerticalCompliance(nonExemptArt44, {
        vertical: "ecommerce_tax",
        asOfDate: "2026-12-29",
      });
      assert.equal(nonExemptRes.decision, "HOLD", `Expected HOLD on 2026-12-29 for: ${nonExemptArt44}`);
      assert.ok(nonExemptRes.findings.some((f) => f.code === "ECOM_DECREE_123_2020_SUPERSEDED"));
    }

    // 48. Explicit real_estate-only scan before 2024-08-01 emits WARN notice rather than silent ALLOW
    const pre2024ReOnly = scanVietnamVerticalCompliance(
      "Hợp đồng mua bán căn hộ: trước khi bàn giao thu 90%.",
      { vertical: "real_estate", asOfDate: "2023-06-01" }
    );
    assert.equal(pre2024ReOnly.decision, "WARN");
    assert.ok(
      pre2024ReOnly.findings.some((f) => f.code === "RE_PRE_2024_CUTOVER_NOT_EVALUATED")
    );

    // 49. Negated upper bounds ("không dưới", "not less than", "not under") mean >= threshold and MUST trigger HOLD
    const notUnder400m = scanVietnamVerticalCompliance(
      "Giao dịch chuyển khoản không dưới 400 triệu đồng.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(notUnder400m.findings.some((f) => f.code === "FINTECH_AML_400M_LVR_TRIGGERED"));
    const notLessThan500m = scanVietnamVerticalCompliance(
      "Electronic bank transfer not less than 500 million VND.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(notLessThan500m.findings.some((f) => f.code === "FINTECH_AML_LVR_AND_EFT_TRIGGERED"));
    const notUnder1000Usd = scanVietnamVerticalCompliance(
      "International wire transfer not under USD 1,000 to Singapore.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      notUnder1000Usd.findings.some((f) => f.code === "FINTECH_AML_CROSS_BORDER_EFT_TRIGGERED")
    );
    const notLessThan5mCash = scanVietnamVerticalCompliance(
      "Hóa đơn thanh toán bằng tiền mặt không ít hơn 5 triệu đồng.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      notLessThan5mCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK")
    );

    // 50. "khi nhận thông báo" is NOT a handover/certificate milestone — 40% initial & 80% pre-handover MUST trigger HOLD
    const initOnNotice = scanVietnamVerticalCompliance(
      "Hợp đồng căn hộ: Đợt 1 thanh toán 40% khi nhận thông báo nộp tiền.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(initOnNotice.findings.some((f) => f.code === "RE_OFFPLAN_INITIAL_EXCEEDS_30_PCT"));
    const preHandoverOnNotice = scanVietnamVerticalCompliance(
      "Hợp đồng căn hộ: Trước khi bàn giao, bên mua thanh toán 80% khi nhận thông báo.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      preHandoverOnNotice.findings.some((f) => f.code === "RE_PRE_HANDOVER_DOMESTIC_EXCEEDS_70_PCT")
    );

    // 51. Single sentence contrasting domestic (70%) and FDI (60%) developers MUST catch FDI 60% breach
    const domesticAndFdiSameSentence = scanVietnamVerticalCompliance(
      "Chủ đầu tư căn hộ trong nước thu trước bàn giao 70%, chủ đầu tư FDI thu trước bàn giao 60%.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      domesticAndFdiSameSentence.findings.some(
        (f) => f.code === "RE_PRE_HANDOVER_FDI_EXCEEDS_50_PCT"
      )
    );

    // 52. Split English cash ("pay 50,000,000 VND in cash", "pay in cash") & VI amount-before-tiền-mặt ("thanh toán 50 triệu đồng tiền mặt")
    const enSplitCash = scanVietnamVerticalCompliance(
      "Real estate developer: the buyer shall pay 50,000,000 VND in cash.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(enSplitCash.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"));
    assert.ok(enSplitCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"));
    const enVatPayInCash = scanVietnamVerticalCompliance(
      "Customers may pay in cash for invoices of 20 million VND.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(enVatPayInCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"));
    const enNegatedSplitCash = scanVietnamVerticalCompliance(
      "Real estate developer: the buyer shall not pay 50,000,000 VND in cash; payment of 50,000,000 VND via bank transfer, not in cash.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      enNegatedSplitCash.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"),
      false
    );
    assert.equal(
      enNegatedSplitCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"),
      false
    );
    const viAmountBeforeCash = scanVietnamVerticalCompliance(
      "Bên mua căn hộ thanh toán 50 triệu đồng tiền mặt.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      viAmountBeforeCash.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED")
    );
    assert.ok(viAmountBeforeCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"));

    // 53. Deposit refund / penalty / forfeiture shares ("hoàn trả 100% tiền đặt cọc", "phạt 10% tiền đặt cọc", "refund 100% of the deposit") must ALLOW
    for (const lawfulDepositShare of [
      "Chủ đầu tư căn hộ hoàn trả 100% tiền đặt cọc cho bên mua.",
      "Hợp đồng căn hộ: phạt 10% tiền đặt cọc nếu vi phạm nghĩa vụ.",
      "Off-plan apartment developer shall refund 100% of the deposit upon cancellation.",
    ]) {
      const res = scanVietnamVerticalCompliance(lawfulDepositShare, { asOfDate: "2026-07-01" });
      assert.equal(
        res.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT"),
        false,
        `Must not flag deposit cap on refund/penalty clause: ${lawfulDepositShare}`
      );
    }

    // 54. Comma-separated compliant SBV biometric restatement must NOT trigger bypass HOLD; bare "tổng số tiền 15 triệu" (no day cue) MUST trigger HOLD
    const compliantSbvComma = scanVietnamVerticalCompliance(
      "Giao dịch chuyển khoản dưới 10 triệu đồng không cần sinh trắc học, giao dịch trên 10 triệu đồng bắt buộc sinh trắc học.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      compliantSbvComma.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_BYPASS_VIOLATION"),
      false
    );
    const bareTotal15mBypass = scanVietnamVerticalCompliance(
      "Chuyển khoản tổng số tiền 15 triệu đồng không cần sinh trắc học.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      bareTotal15mBypass.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_BYPASS_VIOLATION")
    );

    // 55. "transfer or cash" / "chuyển khoản hoặc tiền mặt" must trigger Art. 48 & VAT 5M (and respect negations)
    const viTransferOrCash = scanVietnamVerticalCompliance(
      "Bên mua căn hộ thanh toán 50 triệu đồng bằng chuyển khoản hoặc tiền mặt.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(viTransferOrCash.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"));
    assert.ok(viTransferOrCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"));
    const enTransferOrCash = scanVietnamVerticalCompliance(
      "Real estate developer: the buyer may pay 50,000,000 VND by bank transfer or cash.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(enTransferOrCash.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"));
    assert.ok(enTransferOrCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"));
    const enNegatedByCash = scanVietnamVerticalCompliance(
      "Real estate developer: the buyer shall not pay 50,000,000 VND by bank transfer or cash.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      enNegatedByCash.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"),
      false
    );
    assert.equal(
      enNegatedByCash.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"),
      false
    );

    // 56. Comma before SBV bypass phrase: 50M MUST stay critical HOLD, <=10M MUST stay ALLOW
    const sbvComma50mBypass = scanVietnamVerticalCompliance(
      "Chuyển khoản 50 triệu đồng, không cần xác thực sinh trắc học.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      sbvComma50mBypass.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_BYPASS_VIOLATION")
    );
    const sbvCommaUnder10mOk = scanVietnamVerticalCompliance(
      "Chuyển khoản dưới 10 triệu đồng, không cần sinh trắc học.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(sbvCommaUnder10mOk.decision, "ALLOW");

    // 57. Over-cap deposit mentioning signing MUST be caught; forward-order deposit refund/penalty MUST ALLOW
    const depositOnSigningOver5 = scanVietnamVerticalCompliance(
      "Bên mua căn hộ đặt cọc khi ký hợp đồng 10% giá bán.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      depositOnSigningOver5.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT")
    );
    for (const forwardRefund of [
      "Chủ đầu tư căn hộ vi phạm thì tiền đặt cọc được hoàn trả 100%.",
      "Off-plan apartment: the deposit shall be refunded 100% if delayed.",
    ]) {
      const res = scanVietnamVerticalCompliance(forwardRefund, { asOfDate: "2026-07-01" });
      assert.equal(
        res.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT"),
        false,
        `Forward refund clause must ALLOW: ${forwardRefund}`
      );
    }

    // 58. Additional compliant cash prohibitions ("shall not be made in cash", "không được thực hiện bằng tiền mặt", "do not accept cash payments", "Nghiêm cấm mọi hình thức")
    for (const compliantProhibition of [
      "Real estate developer: Payments of 50,000,000 VND shall not be made in cash.",
      "Chủ đầu tư căn hộ: Thanh toán 50 triệu đồng không được thực hiện bằng tiền mặt.",
      "Real estate developer: We do not accept cash payments for 50,000,000 VND invoices.",
      "Chủ đầu tư căn hộ: Nghiêm cấm mọi hình thức thanh toán bằng tiền mặt 50 triệu đồng.",
    ]) {
      const res = scanVietnamVerticalCompliance(compliantProhibition, { asOfDate: "2026-07-01" });
      assert.equal(
        res.findings.some(
          (f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED" || f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"
        ),
        false,
        `Compliant prohibition must not trigger cash violation: ${compliantProhibition}`
      );
    }

    // 59. Non-refundable over-cap deposits ("đặt cọc không hoàn lại 10%") & separate-sentence deposits MUST trigger HOLD
    const nonRefundableDeposit = scanVietnamVerticalCompliance(
      "Bên mua căn hộ đặt cọc không hoàn lại 10% giá bán.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      nonRefundableDeposit.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT")
    );
    const nextSentenceDeposit = scanVietnamVerticalCompliance(
      "Phí giữ chỗ không hoàn lại. Đặt cọc 10% giá bán căn hộ.",
      { asOfDate: "2026-07-01" }
    );
    assert.ok(
      nextSentenceDeposit.findings.some((f) => f.code === "RE_OFFPLAN_DEPOSIT_EXCEEDS_5_PCT")
    );

    // 60. Prohibited biometric bypasses ("Không được bỏ qua sinh trắc học...", "No transfer... without biometric") must NOT trigger bypass HOLD
    const prohibBypassVi = scanVietnamVerticalCompliance(
      "Không được bỏ qua sinh trắc học đối với giao dịch chuyển khoản trên 10 triệu đồng.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      prohibBypassVi.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_BYPASS_VIOLATION"),
      false
    );
    const prohibBypassEn = scanVietnamVerticalCompliance(
      "No electronic transfer above 10 million VND may proceed without biometric verification.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      prohibBypassEn.findings.some((f) => f.code === "FINTECH_SBV_BIOMETRIC_BYPASS_VIOLATION"),
      false
    );

    // 61. "thousand" and "usage" must NOT match "usa" as a cross-border cue -> WARN, not HOLD
    const usdThousand = scanVietnamVerticalCompliance(
      "Payment: USD 5,000 (five thousand dollars).",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(usdThousand.decision, "WARN");
    assert.ok(usdThousand.findings.some((f) => f.code === "FINTECH_AML_CROSS_BORDER_EFT_VERIFY"));
    const usdUsage = scanVietnamVerticalCompliance("Monthly API usage payment: $1,200.", {
      asOfDate: "2026-07-01",
    });
    assert.equal(usdUsage.decision, "WARN");
    assert.ok(usdUsage.findings.some((f) => f.code === "FINTECH_AML_CROSS_BORDER_EFT_VERIFY"));

    // 62. Spaced phone numbers in customs text ("Hotline 1900 63 6789") must NOT truncate into a bogus HS code
    const hotlineCustoms = detect545TthcAndHsInText(
      "Biểu thuế nhập khẩu — Hotline hỗ trợ hải quan: 1900 63 6789"
    );
    assert.equal(hotlineCustoms.hs.length, 0);

    // 63. Dot-grouped VND ("6.000.000 VND", "500.000.000 VND", "6.5M VND") & "6tr"/"6.000.000đ" shorthand MUST trigger Art. 48 & VAT 5M cash checks
    for (const vatCashCase of [
      "Thanh toán hóa đơn 6.000.000 VND bằng tiền mặt.",
      "Trả 5.000.000 đồng tiền mặt cho hóa đơn văn phòng phẩm.",
      "Pay invoice of 6.5M VND in cash.",
      "Thanh toán hóa đơn 6tr tiền mặt.",
      "Thanh toán hóa đơn 6.000.000đ tiền mặt.",
    ]) {
      const res = scanVietnamVerticalCompliance(vatCashCase, { asOfDate: "2026-07-01" });
      assert.ok(
        res.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"),
        `Expected VAT 5M cash finding for: ${vatCashCase}`
      );
    }
    for (const reDotCashCase of [
      "Chủ đầu tư căn hộ thu 500.000.000 VND bằng tiền mặt.",
      "Real estate developer: buyer pays 500.000.000 VND in cash.",
    ]) {
      const res = scanVietnamVerticalCompliance(reDotCashCase, { asOfDate: "2026-07-01" });
      assert.ok(
        res.findings.some((f) => f.code === "RE_ART48_CASH_PAYMENT_PROHIBITED"),
        `Expected Art. 48 cash finding for: ${reDotCashCase}`
      );
      assert.ok(
        res.findings.some((f) => f.code === "VAT_CASHLESS_5M_THRESHOLD_RISK"),
        `Expected VAT 5M cash finding for: ${reDotCashCase}`
      );
    }

    // 64. Standard Vietnamese E-Commerce withholding omission phrasings ("Sàn TMĐT", "Sàn thương mại điện tử", "Shopee") MUST trigger HOLD
    for (const ecomOmitCase of [
      "Sàn TMĐT không khấu trừ thuế cho hộ kinh doanh theo Nghị định 117/2025/NĐ-CP.",
      "Sàn thương mại điện tử không khấu trừ thuế đối với cá nhân kinh doanh.",
      "Shopee không khấu trừ thuế cho người bán.",
    ]) {
      const res = scanVietnamVerticalCompliance(ecomOmitCase, { asOfDate: "2026-07-01" });
      assert.ok(
        res.findings.some((f) => f.code === "ECOM_DECREE_117_WITHHOLDING_OMITTED"),
        `Expected Decree 117 withholding omission for: ${ecomOmitCase}`
      );
    }

    // 65. Period/semicolon punctuation in Art. 27 supplement disclaimer is accepted
    const periodDisclaimer = scanVietnamVerticalCompliance(
      "Thực phẩm bảo vệ sức khỏe: Thực phẩm này không phải là thuốc. Không có tác dụng thay thế thuốc chữa bệnh.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(periodDisclaimer.decision, "ALLOW");

    // 66. Follow-up regex edge cases from PR #710 (DOS/Luat#711)
    // Case 1 (PRRT_kwDOWNI2KM7KI3Bz): scope operative-use cues across comma to governed decree
    const under252Replaced117 = scanVietnamVerticalCompliance(
      "Under Decree 252/2026/NĐ-CP, Decree 117/2025/NĐ-CP was replaced.",
      { vertical: "ecommerce_tax", asOfDate: "2026-12-29" }
    );
    assert.equal(under252Replaced117.decision, "ALLOW");
    assert.equal(under252Replaced117.findings.length, 0);
    const active123Replaced119 = scanVietnamVerticalCompliance(
      "Decree 123/2020/NĐ-CP replaced Decree 119/2018/NĐ-CP.",
      { vertical: "ecommerce_tax", asOfDate: "2026-12-29" }
    );
    assert.equal(active123Replaced119.decision, "HOLD");
    assert.ok(active123Replaced119.findings.some((f) => f.code === "ECOM_DECREE_123_2020_SUPERSEDED"));

    // Case 2 (PRRT_kwDOWNI2KM7KI3B7): comma-separated amendment chain as historical
    const commaAmendedChain = scanVietnamVerticalCompliance(
      "Decree 254/2026/NĐ-CP replaced Decree 123/2020/NĐ-CP, as amended by Decree 70/2025/NĐ-CP.",
      { vertical: "ecommerce_tax", asOfDate: "2026-12-29" }
    );
    assert.equal(commaAmendedChain.decision, "ALLOW");
    assert.equal(commaAmendedChain.findings.length, 0);

    // Case 3 (PRRT_kwDOWNI2KM7KJKQx): comma-separated follow-up with "yet" or no conjunction
    for (const commaFollowup of [
      "Decree 123/2020/NĐ-CP expired, yet we still use it for invoicing.",
      "Decree 123/2020/NĐ-CP expired, we still use it for invoicing.",
    ]) {
      const followupRes = scanVietnamVerticalCompliance(commaFollowup, {
        vertical: "ecommerce_tax",
        asOfDate: "2026-12-29",
      });
      assert.equal(followupRes.decision, "HOLD", `Expected HOLD for: ${commaFollowup}`);
      assert.ok(followupRes.findings.some((f) => f.code === "ECOM_DECREE_123_2020_SUPERSEDED"));
    }

    // Case 4 (PRRT_kwDOWNI2KM7KJKQ6): preserve receipt context across parenthetical commas
    const parentheticalReceipt =
      "Pre-printed paper receipts, issued under Decree 123/2020/NĐ-CP, may continue to be used through 2026-12-31 under Art. 44(2) of Decree 254/2026/NĐ-CP.";
    const parentheticalReceipt2026 = scanVietnamVerticalCompliance(parentheticalReceipt, {
      vertical: "ecommerce_tax",
      asOfDate: "2026-12-29",
    });
    assert.equal(parentheticalReceipt2026.decision, "ALLOW");
    assert.equal(parentheticalReceipt2026.findings.length, 0);
    const parentheticalReceipt2027 = scanVietnamVerticalCompliance(parentheticalReceipt, {
      vertical: "ecommerce_tax",
      asOfDate: "2027-01-01",
    });
    assert.equal(parentheticalReceipt2027.decision, "HOLD");
    assert.ok(
      parentheticalReceipt2027.findings.some((f) => f.code === "ECOM_DECREE_123_2020_SUPERSEDED")
    );
    const mixedParentheticalInvoice = scanVietnamVerticalCompliance(
      "Pre-printed paper receipts, issued under Decree 123/2020/NĐ-CP, and invoices may continue to be used through 2026-12-31 under Art. 44(2) of Decree 254/2026/NĐ-CP.",
      { vertical: "ecommerce_tax", asOfDate: "2026-12-29" }
    );
    assert.equal(mixedParentheticalInvoice.decision, "HOLD");
    assert.ok(
      mixedParentheticalInvoice.findings.some((f) => f.code === "ECOM_DECREE_123_2020_SUPERSEDED")
    );

    // Case 5 (PRRT_kwDOWNI2KM7KJKRB): historical tense with continued-use cues
    for (const historicalContinuedUse of [
      "Previously we continued to withhold tax under Decree 117/2025/NĐ-CP (replaced by Decree 252/2026/NĐ-CP).",
      "Trước đây sàn vẫn khấu trừ thuế theo Nghị định 117/2025/NĐ-CP (đã hết hiệu lực).",
    ]) {
      const histContRes = scanVietnamVerticalCompliance(historicalContinuedUse, {
        vertical: "ecommerce_tax",
        asOfDate: "2026-12-29",
      });
      assert.equal(histContRes.decision, "ALLOW", `Expected ALLOW for: ${historicalContinuedUse}`);
      assert.equal(histContRes.findings.length, 0);
    }
    const presentOldDecreeHold = scanVietnamVerticalCompliance(
      "Sàn vẫn áp dụng Nghị định cũ 123/2020/NĐ-CP (đã hết hiệu lực).",
      { vertical: "ecommerce_tax", asOfDate: "2026-12-29" }
    );
    assert.equal(presentOldDecreeHold.decision, "HOLD");
    assert.ok(
      presentOldDecreeHold.findings.some((f) => f.code === "ECOM_DECREE_123_2020_SUPERSEDED")
    );

    // Case 6 (PRRT_kwDOWNI2KM7KJShi): check continued-use clauses before exempting legacy direct objects
    const legacyDirectObjStillUsed = scanVietnamVerticalCompliance(
      "Decree 254/2026/NĐ-CP replaced Decree 119/2018/NĐ-CP but we still use the old decree for invoicing.",
      { vertical: "ecommerce_tax", asOfDate: "2026-12-29" }
    );
    assert.equal(legacyDirectObjStillUsed.decision, "HOLD");
    assert.ok(
      legacyDirectObjStillUsed.findings.some((f) => f.code === "ECOM_LEGACY_EINVOICE_DECREE")
    );

    // Opus minor notes included in #711: negation span across so/nên/mà, NĐ abbreviation, continuing to apply
    for (const negSpanViolation of [
      "We don't issue paper receipts so we issue invoices under Decree 123/2020/NĐ-CP (expired).",
      "Sàn không xuất biên lai nên lập hóa đơn theo Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
      "Sàn không dùng hóa đơn giấy mà lập hóa đơn theo Nghị định 123/2020/NĐ-CP (đã hết hiệu lực).",
    ]) {
      const negSpanRes = scanVietnamVerticalCompliance(negSpanViolation, {
        vertical: "ecommerce_tax",
        asOfDate: "2026-12-29",
      });
      assert.equal(negSpanRes.decision, "HOLD", `Expected HOLD for: ${negSpanViolation}`);
      assert.ok(negSpanRes.findings.some((f) => f.code === "ECOM_DECREE_123_2020_SUPERSEDED"));
    }
    for (const opusAllow of [
      "Nghị định 123/2020/NĐ-CP đã hết hiệu lực, nên sàn vẫn xuất hóa đơn theo NĐ 254/2026.",
      "We issue invoices under Decree 254/2026/NĐ-CP instead of continuing to apply Decree 123/2020/NĐ-CP (expired).",
    ]) {
      const opusAllowRes = scanVietnamVerticalCompliance(opusAllow, {
        vertical: "ecommerce_tax",
        asOfDate: "2026-12-29",
      });
      assert.equal(opusAllowRes.decision, "ALLOW", `Expected ALLOW for: ${opusAllow}`);
      assert.equal(opusAllowRes.findings.length, 0);
    }
  });

  test("SBV biometric scanner cites Circular 77/2025/TT-NHNN from 2026-03-01 and leaves earlier dates unchanged (#719)", () => {
    const pre = scanVietnamVerticalCompliance(
      "Chuyển khoản trực tuyến 15 triệu đồng qua ví điện tử theo NĐ 52/2024/NĐ-CP.",
      { vertical: "fintech_aml", asOfDate: "2026-02-15" }
    );
    const preBio = pre.findings.find((f) => f.id === "fintech-sbv-biometric-gate");
    assert.ok(preBio);
    assert.equal(preBio.statute, "2345/QĐ-NHNN; 50/2024/TT-NHNN; 17/2024/TT-NHNN");
    assert.ok(!preBio.detail_en.includes("77/2025/TT-NHNN"));

    const post = scanVietnamVerticalCompliance(
      "Chuyển khoản trực tuyến 15 triệu đồng qua ví điện tử theo NĐ 52/2024/NĐ-CP.",
      { vertical: "fintech_aml", asOfDate: "2026-07-01" }
    );
    const postBio = post.findings.find((f) => f.id === "fintech-sbv-biometric-gate");
    assert.ok(postBio);
    assert.ok(postBio.statute.includes("77/2025/TT-NHNN"));
    assert.ok(postBio.detail_en.includes("77/2025/TT-NHNN"));
    assert.ok(postBio.detail_en.includes("individual"));
    assert.ok(postBio.detail_en.includes("organizational"));
    assert.ok(postBio.detail_vi.includes("77/2025/TT-NHNN"));
  });
});
