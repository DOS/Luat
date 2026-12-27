/**
 * Unit, Security & Loopback HTTP E2E Test Suite for `examples/zalo-miniapp-compliance`.
 *
 * Covers:
 * 1. Pre-HTTP `dos_sk_` rejection guard in `ZaloComplianceClient` (0 HTTP calls made).
 * 2. Strict security headers (`CSP`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`,
 *    `Cache-Control: no-store` on API/degraded/error responses) & HTTP `405` / `413` enforcement.
 * 3. Strict HTTPS URL allowlists (`https://api.dos.ai/v1/law`, `https://dichvucong.gov.vn/`,
 *    `https://luat.app/`), `redirect: "manual"` SSRF fail-closed guard, response size cap,
 *    `Asia/Ho_Chi_Minh` date default, and deep secret redaction (`DOS_API_KEY`, `ZALO_APP_SECRET`,
 *    `Bearer ...`, JSON secret fields).
 * 4. Full loopback BFF server + mock DOS Legal Core E2E flows for:
 *    - HS Code & 21-FTA tariff lookup & calculation (VND + USD explicit FX gate)
 *    - DVCQG TTHC sub-license & #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP drift (`1.001193`, `1.004602`, `2.002043`)
 *    - Supplier MST & Law 48/2024/QH15 5,000,000 VND cashless e-invoice risk gate (`HOLD`, `REFUSE`, `OUT_OF_MODERN_EINVOICE_WINDOW`, `gate4_approved: false`)
 * 5. CLI `--offline` & `--offline --json` execution.
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import http from "node:http";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { createBffServer, evaluateSellerInvoiceGate } from "../src/bff-server.mjs";
import { getOfflineInvoiceRisk } from "../src/fixtures.mjs";
import {
  MiniAppApiError,
  MiniAppSecurityError,
  ZaloComplianceClient,
} from "../src/miniapp-client.mjs";
import {
  BILINGUAL_DISCLAIMER,
  fetchJsonStrict,
  formatVietnamIsoDate,
  HS_TARIFF_REGIMES,
  redactSecrets,
  sanitizeDvcqgUrl,
  sanitizeLuatAppUrl,
  sanitizeOfficialLegalUrl,
  validateDosLawBaseUrl,
} from "../src/security.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_DIR = resolve(__dirname, "..");

async function startServer(server) {
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

async function startMockDosLegalCoreServer() {
  const requests = [];
  let mode = "ok";

  const server = http.createServer((req, res) => {
    let rawBody = "";
    req.on("data", (chunk) => {
      rawBody += chunk;
    });
    req.on("end", () => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const parsedBody = rawBody ? JSON.parse(rawBody) : null;
      requests.push({
        method: req.method,
        pathname: url.pathname,
        searchParams: Object.fromEntries(url.searchParams.entries()),
        authorization: req.headers.authorization || "",
        body: parsedBody,
      });

      if (mode === "redirect") {
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
        res.end();
        return;
      }

      if (mode === "oversized") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ pad: "x".repeat(4096) }));
        return;
      }

      if (mode === "malformed_json_shape") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ unexpected: true }));
        return;
      }

      if (mode === "gate4_402") {
        res.writeHead(402, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: "EXECUTION_GATE_BLOCKED", message: "Paid plan or Gate 4 required" }));
        return;
      }

      if (mode === "leak_error") {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: {
              message:
                'Upstream failed with dos_sk_live_server_secret_999 Bearer tok_leak_777 {"zalo_app_secret":"zalo_secret_top_888"}',
            },
          })
        );
        return;
      }

      const sendJson = (status, payload) => {
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(payload));
      };

      if (req.method === "GET" && url.pathname === "/v1/law/hs-codes/09012110") {
        return sendJson(200, {
          code: "09012110",
          code_formatted: "0901.21.10",
          level: 8,
          description_vi: "Cà phê đã rang, chưa khử chất cafein",
          description_en: "Roasted coffee, not decaffeinated",
          as_of: url.searchParams.get("as_of") || "2026-12-24",
          source_doc_uri: "vn/nd/2023/26-nd-cp",
          source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160852",
          rates: [
            { regime: "MFN", rate_pct: 15, rate_text: "15%", co_form: null },
            { regime: "EVFTA", rate_pct: 0, rate_text: "0%", co_form: "EUR.1 / REX" },
            { regime: "VAT", rate_pct: 10, rate_text: "10%", co_form: null },
          ],
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/hs-codes/calculate") {
        const cifVnd =
          parsedBody.currency === "USD"
            ? Math.round(parsedBody.cif_value * parsedBody.exchange_rate_vnd)
            : Math.round(parsedBody.cif_value);
        const dutyRate = parsedBody.regime === "EVFTA" ? 0 : 15;
        const dutyVnd = Math.round((cifVnd * dutyRate) / 100);
        const vatVnd = Math.round(((cifVnd + dutyVnd) * 10) / 100);
        return sendJson(200, {
          hs_code: parsedBody.hs_code,
          code_formatted: "0901.21.10",
          description_vi: "Cà phê đã rang, chưa khử chất cafein",
          regime: parsedBody.regime,
          co_form: parsedBody.regime === "EVFTA" ? "EUR.1 / REX" : null,
          as_of: parsedBody.as_of,
          cif_value: parsedBody.cif_value,
          currency: parsedBody.currency,
          exchange_rate_vnd: parsedBody.exchange_rate_vnd ?? null,
          cif_value_vnd: cifVnd,
          import_duty_rate_pct: dutyRate,
          import_duty_rate_text: `${dutyRate}%`,
          import_duty_vnd: dutyVnd,
          sct_rate_pct: 0,
          sct_vnd: 0,
          vat_rate_pct: 10,
          vat_rate_text: "10%",
          vat_vnd: vatVnd,
          total_tax_vnd: dutyVnd + vatVnd,
          landed_cost_vnd: cifVnd + dutyVnd + vatVnd,
          source_doc_uri: "vn/nd/2022/116-nd-cp",
          source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158585",
          notes: "Requires EUR.1 / REX C/O for 0% EVFTA.",
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/procedures/2.002043") {
        return sendJson(200, {
          procedure_code: "2.002043",
          slug: "2-002043",
          name: "Đăng ký thành lập công ty cổ phần",
          promulgating_agency_name: "Bộ Tài chính",
          executing_agencies: "Phòng Đăng ký kinh doanh cấp tỉnh",
          is_full_process: true,
          as_of_date: url.searchParams.get("as_of_date") || "2026-12-24",
          source_url:
            "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
          legal_basis_count: 2,
          linked_legal_basis_count: 2,
          has_drift_alert: true,
          legal_bases: [
            {
              doc_number: "01/2021/NĐ-CP",
              doc_uri: "vn/nd/2021/01-nd-cp",
              linked_doc_title: "Nghị định 01/2021/NĐ-CP",
              effectiveness_status: "expired",
              drift_alert: true,
              drift_severity: "expired",
              drift_message:
                "Decree 01/2021/NĐ-CP expired and replaced by Decree 168/2025/NĐ-CP effective 2025-07-01.",
            },
          ],
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/risk/lookup") {
        if (parsedBody.tax_code === "0312345678") {
          return sendJson(200, {
            tax_code: "0312345678",
            overall_status: "adverse_bulletin_recorded",
            entity_profile: { taxpayer_status: "ceased", tax_status_code: "03", degraded: false },
            confirmed_signals: [
              {
                notice_type: "tax_abandoned_address",
                is_active: true,
                source_url: "https://evil.example.com/fake-notice",
              },
            ],
            official_deep_links: {
              gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
              evil_link: "https://evil.example.com/phish",
            },
          });
        }
        return sendJson(200, {
          tax_code: parsedBody.tax_code,
          overall_status: "no_adverse_record",
          entity_profile: { taxpayer_status: "active", tax_status_code: "00", degraded: false },
          confirmed_signals: [],
          official_deep_links: {
            gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
          },
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/risk/invoice-check") {
        if (parsedBody.tax_code === "0312345678") {
          return sendJson(200, {
            tax_code: "0312345678",
            invoice_date: parsedBody.invoice_date,
            temporal_verdict: "issued_during_adverse_notice_window",
            applicable_regime: {
              regime_label: "Law 48/2024/QH15",
              gate4_approved: true,
              cashless_threshold_vnd: 5_000_000,
              cashless_proof_required: "mandatory",
            },
            triggering_notices: [
              {
                notice_type: "tax_abandoned_address",
                notice_number: "TB-2026-00412",
                source_url: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
              },
            ],
            statutory_citations: [
              {
                node_uri: "vn/luat/2024/48-2024-qh15",
                doc_number: "48/2024/QH15",
                heading: "Luật Thuế GTGT 2024",
              },
            ],
            warnings: [],
            business_risk_summary: {
              tax_code: "0312345678",
              overall_status: "adverse_bulletin_recorded",
              official_deep_links: {
                gdt_invoice_risk_lookup: "https://tracuuhoadon.gdt.gov.vn/",
              },
            },
          });
        }
        if (parsedBody.tax_code === "0107777777") {
          return sendJson(200, {
            tax_code: "0107777777",
            invoice_date: parsedBody.invoice_date,
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: {
              regime_label: "Law 48/2024/QH15",
              gate4_approved: true,
              cashless_threshold_vnd: 5_000_000,
              cashless_proof_required: "conditional_on_same_day_total",
            },
            triggering_notices: [],
            statutory_citations: [],
            warnings: [],
            business_risk_summary: {
              tax_code: "0107777777",
              overall_status: "no_adverse_record",
              entity_profile: { degraded: true },
              official_deep_links: {},
            },
          });
        }
        if (parsedBody.tax_code === "0108888888") {
          return sendJson(200, {
            tax_code: "0108888888",
            invoice_date: parsedBody.invoice_date,
            temporal_verdict: "verification_required_unapproved_rule",
            applicable_regime: {
              regime_label: "Unapproved draft rule",
              gate4_approved: false,
              cashless_threshold_vnd: null,
              cashless_proof_required: null,
            },
            triggering_notices: [],
            statutory_citations: [],
            warnings: ["EXECUTION_GATE_BLOCKED"],
          });
        }
        if (parsedBody.tax_code === "0106666666") {
          return sendJson(200, {
            tax_code: "0106666666",
            invoice_date: parsedBody.invoice_date,
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: {
              regime_label: "Legacy weaker upstream response",
              gate4_approved: true,
              cashless_threshold_vnd: 20_000_000,
              cashless_proof_required: "conditional_on_same_day_total",
            },
            triggering_notices: [],
            statutory_citations: [],
            warnings: [],
            business_risk_summary: {
              tax_code: "0106666666",
              overall_status: "no_adverse_record",
              official_deep_links: {},
            },
          });
        }
        return sendJson(200, {
          tax_code: parsedBody.tax_code,
          invoice_date: parsedBody.invoice_date,
          temporal_verdict: "no_notice_recorded_verify_directly",
          applicable_regime: {
            regime_label: "Law 48/2024/QH15",
            gate4_approved: true,
            cashless_threshold_vnd: 5_000_000,
            cashless_proof_required:
              (parsedBody.invoice_amount_vnd ?? 0) >= 5_000_000 ||
              (parsedBody.same_day_total_vnd ?? 0) >= 5_000_000
                ? "mandatory"
                : "conditional_on_same_day_total",
          },
          triggering_notices: [],
          statutory_citations: [
            {
              node_uri: "vn/luat/2024/48-2024-qh15",
              doc_number: "48/2024/QH15",
              heading: "Luật Thuế GTGT 2024",
            },
          ],
          warnings: [],
          business_risk_summary: {
            tax_code: parsedBody.tax_code,
            overall_status: "no_adverse_record",
            official_deep_links: {
              gdt_invoice_risk_lookup: "https://tracuuhoadon.gdt.gov.vn/",
            },
          },
        });
      }

      return sendJson(404, { error: { code: "NOT_FOUND", message: "Route not found" } });
    });
  });

  const started = await startServer(server);
  return {
    baseUrl: `${started.baseUrl}/v1/law`,
    requests,
    setMode: (nextMode) => {
      mode = nextMode;
    },
    close: started.close,
  };
}

describe("1. Pre-HTTP dos_sk_ Rejection Guard in ZaloComplianceClient", () => {
  it("blocks dos_sk_ in constructor options, baseUrl, headers, payload, and getSessionToken with ZERO HTTP calls", async () => {
    let fetchCalls = 0;
    const countingFetch = async () => {
      fetchCalls += 1;
      throw new Error("fetch must NEVER be called when dos_sk_ guard triggers");
    };

    assert.throws(
      () => new ZaloComplianceClient({ baseUrl: "https://bff.example.com", apiKey: "dos_sk_sample_123" }),
      MiniAppSecurityError
    );
    assert.throws(
      () => new ZaloComplianceClient({ baseUrl: "https://bff.example.com", dosApiKey: "dos_sk_sample_123" }),
      MiniAppSecurityError
    );
    assert.throws(
      () => new ZaloComplianceClient({ baseUrl: "https://bff.example.com?key=dos_sk_sample_123" }),
      MiniAppSecurityError
    );
    assert.throws(
      () =>
        new ZaloComplianceClient({
          baseUrl: "https://bff.example.com",
          defaultHeaders: { Authorization: "Bearer dos_sk_sample_123" },
        }),
      MiniAppSecurityError
    );
    assert.throws(
      () =>
        new ZaloComplianceClient({
          baseUrl: "https://bff.example.com",
          defaultHeaders: { "X-API-Key": "anything" },
        }),
      MiniAppSecurityError
    );
    assert.throws(
      () => new ZaloComplianceClient({ baseUrl: "https://api.dos.ai/v1/law" }),
      MiniAppSecurityError
    );

    const clientWithBadToken = new ZaloComplianceClient({
      baseUrl: "https://bff.example.com",
      getSessionToken: async () => "Bearer dos_sk_leaked_from_session",
      fetchImpl: countingFetch,
    });
    await assert.rejects(() => clientWithBadToken.health(), MiniAppSecurityError);

    const cleanClient = new ZaloComplianceClient({
      baseUrl: "https://bff.example.com",
      fetchImpl: countingFetch,
    });
    await assert.rejects(
      () => cleanClient.checkInvoiceRisk({ tax_code: "dos_sk_leak_in_body" }),
      MiniAppSecurityError
    );

    // P1-1 regressions: toJSON() bypass, Headers instance, percent-encoded dos%5Fsk%5F
    assert.throws(
      () =>
        new ZaloComplianceClient({
          baseUrl: "https://bff.example.com",
          defaultHeaders: new Headers({ Authorization: "Bearer dos_sk_in_headers_instance" }),
        }),
      MiniAppSecurityError
    );
    assert.throws(
      () => new ZaloComplianceClient({ baseUrl: "https://bff.example.com/dos%5Fsk%5Fencoded" }),
      MiniAppSecurityError
    );
    await assert.rejects(
      () =>
        cleanClient.checkInvoiceRisk({
          toJSON() {
            return { tax_code: "0101234567", hidden: "dos_sk_via_tojson" };
          },
        }),
      MiniAppSecurityError
    );
    const opaqueRedirectClient = new ZaloComplianceClient({
      baseUrl: "https://bff.example.com",
      fetchImpl: async () => ({
        type: "opaqueredirect",
        status: 0,
        ok: false,
        body: null,
        text: async () => "",
      }),
    });
    await assert.rejects(
      () => opaqueRedirectClient.health(),
      (err) => err instanceof MiniAppApiError && err.code === "REDIRECT_BLOCKED"
    );

    assert.equal(fetchCalls, 0, "Pre-HTTP guard must trigger zero network calls");
  });
});

describe("2. Strict URL Allowlists, Redirect SSRF Guard, Response Size Cap, Timezone & Deep Secret Redaction", () => {
  it("enforces strict HTTPS allowlists, Asia/Ho_Chi_Minh dates, and all 21 HS regimes", () => {
    assert.equal(HS_TARIFF_REGIMES.length, 21);
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateDosLawBaseUrl("http://api.dos.ai/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://api.dos.ai:8443/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://api.dos.ai/v1/other"));

    assert.equal(
      sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"
    );
    assert.equal(sanitizeDvcqgUrl("http://dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgUrl("https://evil.dichvucong.gov.vn.attacker.com/"), null);

    assert.equal(
      sanitizeLuatAppUrl("https://luat.app/law/vn/nd/2025/168-nd-cp"),
      "https://luat.app/law/vn/nd/2025/168-nd-cp"
    );
    assert.equal(sanitizeLuatAppUrl("https://evil.example.com/law"), null);
    assert.equal(sanitizeOfficialLegalUrl("https://tracuuhoadon.gdt.gov.vn/"), "https://tracuuhoadon.gdt.gov.vn/");
    assert.equal(sanitizeOfficialLegalUrl("javascript:alert(1)"), null);

    // 20:00Z on Dec 22 is 03:00+07 on Dec 23 in Asia/Ho_Chi_Minh
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");
  });

  it("deeply redacts DOS_API_KEY, ZALO_APP_SECRET, Bearer tokens, and nested JSON secret fields", () => {
    const sample = {
      msg: 'Error with dos_sk_sample_secret_111 and Bearer sess_token_222 and {"zalo_app_secret":"zalo_secret_333"}',
      nested: {
        dos_api_key: "dos_sk_sample_secret_111",
        zalo_app_secret: "zalo_secret_333",
        safe_field: "Decree 168/2025/NĐ-CP",
      },
    };
    const redacted = redactSecrets(sample, ["dos_sk_sample_secret_111", "zalo_secret_333"]);
    const serialized = JSON.stringify(redacted);
    assert.equal(serialized.includes("dos_sk_sample_secret_111"), false);
    assert.equal(serialized.includes("zalo_secret_333"), false);
    assert.equal(serialized.includes("sess_token_222"), false);
    assert.equal(redacted.nested.dos_api_key, "[REDACTED]");
    assert.equal(redacted.nested.zalo_app_secret, "[REDACTED]");
    assert.equal(redacted.nested.safe_field, "Decree 168/2025/NĐ-CP");
  });

  it("blocks 3xx redirects fail-closed and enforces response size cap", async () => {
    const mock = await startMockDosLegalCoreServer();
    try {
      mock.setMode("redirect");
      await assert.rejects(
        () => fetchJsonStrict(`${mock.baseUrl}/hs-codes/09012110`),
        /unexpected redirect \(302\)/
      );

      mock.setMode("oversized");
      await assert.rejects(
        () => fetchJsonStrict(`${mock.baseUrl}/hs-codes/09012110`, { maxResponseBytes: 512 }),
        /exceeded maximum allowed size/
      );
    } finally {
      await mock.close();
    }
  });
});

describe("3. Hardened BFF Server + Mock DOS Legal Core End-to-End Tests", () => {
  it("enforces CSP/nosniff/Referrer-Policy/no-store headers, 405, 413, and live HS/FTA, TTHC drift & 5M VND invoice flows", async () => {
    const mockDos = await startMockDosLegalCoreServer();
    const bffServer = createBffServer({
      apiKey: "dos_sk_live_server_secret_999",
      zaloAppSecret: "zalo_secret_top_888",
      dosLawBaseUrl: mockDos.baseUrl,
      bffSessionToken: "zalo_bff_session_token_abc",
      allowedOrigins: ["https://h5.zdn.vn"],
      allowLoopback: true,
      maxBodyBytes: 1024,
      now: () => new Date("2026-12-23T20:00:00Z"), // 2026-12-24 in Asia/Ho_Chi_Minh
    });
    const bff = await startServer(bffServer);

    try {
      // Static UI headers check (CSP, nosniff, Referrer-Policy, DENY)
      const htmlRes = await fetch(`${bff.baseUrl}/`);
      assert.equal(htmlRes.status, 200);
      assert.ok(htmlRes.headers.get("content-security-policy")?.includes("script-src 'self'"));
      assert.ok(htmlRes.headers.get("content-security-policy")?.includes("object-src 'none'"));
      assert.equal(htmlRes.headers.get("x-content-type-options"), "nosniff");
      assert.equal(htmlRes.headers.get("referrer-policy"), "no-referrer");
      assert.equal(htmlRes.headers.get("x-frame-options"), "DENY");

      const clientAssetRes = await fetch(`${bff.baseUrl}/src/miniapp-client.mjs`);
      assert.equal(clientAssetRes.status, 200);
      assert.equal(clientAssetRes.headers.get("x-content-type-options"), "nosniff");

      const traversalRes = await fetch(`${bff.baseUrl}/../package.json`);
      assert.equal(traversalRes.status, 404);

      // HTTP 405 Method Not Allowed check
      const method405 = await fetch(`${bff.baseUrl}/api/seller/invoice-check`, {
        method: "GET",
        headers: { Authorization: "Bearer zalo_bff_session_token_abc" },
      });
      assert.equal(method405.status, 405);
      assert.equal(method405.headers.get("allow"), "POST");
      assert.equal(method405.headers.get("cache-control"), "no-store");

      // HTTP 413 Payload Too Large check (declared Content-Length + Connection: close)
      const large413 = await fetch(`${bff.baseUrl}/api/seller/invoice-check`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer zalo_bff_session_token_abc",
        },
        body: JSON.stringify({ tax_code: "0101234567", pad: "a".repeat(2048) }),
      });
      assert.equal(large413.status, 413);
      assert.equal(large413.headers.get("cache-control"), "no-store");
      assert.equal(large413.headers.get("connection"), "close");

      // Chunked HTTP 413 (no Content-Length) returns 413 + Connection: close
      const chunked413 = await new Promise((resolveReq, rejectReq) => {
        const req = http.request(
          `${bff.baseUrl}/api/seller/invoice-check`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Transfer-Encoding": "chunked",
              Authorization: "Bearer zalo_bff_session_token_abc",
            },
          },
          (res) => {
            let body = "";
            res.on("data", (d) => {
              body += d;
            });
            res.on("end", () => resolveReq({ status: res.statusCode, headers: res.headers, body }));
          }
        );
        req.on("error", rejectReq);
        req.write('{"tax_code":"0101234567","pad":"');
        req.write("b".repeat(1500));
        req.end('"}');
      });
      assert.equal(chunked413.status, 413);
      assert.equal(chunked413.headers["cache-control"], "no-store");
      assert.equal(chunked413.headers.connection, "close");

      // Unauthorized session (401) and CORS OPTIONS allowlist check
      const unauthRes = await fetch(`${bff.baseUrl}/api/seller/hs-codes/09012110`);
      assert.equal(unauthRes.status, 401);
      assert.equal(unauthRes.headers.get("cache-control"), "no-store");

      const corsAllowed = await fetch(`${bff.baseUrl}/api/seller/hs-codes/09012110`, {
        method: "OPTIONS",
        headers: { Origin: "https://h5.zdn.vn" },
      });
      assert.equal(corsAllowed.status, 204);
      assert.equal(corsAllowed.headers.get("access-control-allow-origin"), "https://h5.zdn.vn");

      const corsBlocked = await fetch(`${bff.baseUrl}/api/seller/hs-codes/09012110`, {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example.com" },
      });
      assert.equal(corsBlocked.headers.get("access-control-allow-origin"), null);

      // Client mistakenly sending dos_sk_ (or percent-encoded dos%5Fsk%5F in custom header) is rejected with 400 + no-store
      const clientKeyRes = await fetch(`${bff.baseUrl}/api/seller/hs-codes/09012110`, {
        headers: { Authorization: "Bearer dos_sk_mistaken_client_key" },
      });
      assert.equal(clientKeyRes.status, 400);
      assert.equal(clientKeyRes.headers.get("cache-control"), "no-store");
      const clientKeyBody = await clientKeyRes.json();
      assert.equal(clientKeyBody.code, "CLIENT_API_KEY_FORBIDDEN");
      assert.equal(JSON.stringify(clientKeyBody).includes("dos_sk_mistaken_client_key"), false);

      const encodedHeaderKeyRes = await fetch(`${bff.baseUrl}/api/seller/hs-codes/09012110`, {
        headers: {
          Authorization: "Bearer zalo_bff_session_token_abc",
          "X-Custom-Key": "dos%5Fsk%5Fencoded_leak",
        },
      });
      assert.equal(encodedHeaderKeyRes.status, 400);
      assert.equal((await encodedHeaderKeyRes.json()).code, "CLIENT_API_KEY_FORBIDDEN");

      // Authenticated Mini App client targeting BFF
      const client = new ZaloComplianceClient({
        baseUrl: bff.baseUrl,
        getSessionToken: async () => "zalo_bff_session_token_abc",
      });

      // Health check verifies Asia/Ho_Chi_Minh default date
      const health = await client.health();
      assert.equal(health.ok, true);
      assert.equal(health.default_as_of_date, "2026-12-24");

      // (a) HS Code 21-FTA lookup & USD landed-cost calculation
      const hsDetail = await client.getHsCode("0901.21.10");
      assert.equal(hsDetail.ok, true);
      assert.equal(hsDetail.data.code, "09012110");
      assert.equal(hsDetail.data.best_fta.regime, "EVFTA");
      assert.equal(hsDetail.data.co_reminder.co_form, "EUR.1 / REX");

      // Non-import-duty schedules (VAT / SCT / EXPORT) rejected on hs-calculate (prevents double-taxation)
      await assert.rejects(
        () =>
          client.calculateHsTariff({
            hs_code: "09012110",
            cif_value: 50_000_000,
            currency: "VND",
            regime: "VAT",
          }),
        (err) => err instanceof MiniAppApiError && err.status === 400
      );

      // USD without explicit exchange_rate_vnd fails closed (HTTP 400)
      await assert.rejects(
        () =>
          client.calculateHsTariff({
            hs_code: "09012110",
            cif_value: 2500,
            currency: "USD",
            regime: "EVFTA",
          }),
        (err) => err instanceof MiniAppApiError && err.status === 400
      );

      const hsCalc = await client.calculateHsTariff({
        hs_code: "09012110",
        cif_value: 2500,
        currency: "USD",
        exchange_rate_vnd: 25400,
        regime: "EVFTA",
      });
      assert.equal(hsCalc.ok, true);
      assert.equal(hsCalc.data.cif_value_vnd, 63_500_000);
      assert.equal(hsCalc.data.import_duty_vnd, 0);
      assert.equal(hsCalc.data.vat_vnd, 6_350_000);
      assert.equal(hsCalc.data.landed_cost_vnd, 69_850_000);

      // Verify BFF attached server-side DOS_API_KEY to upstream call
      const calcUpstream = mockDos.requests.find((r) => r.pathname === "/v1/law/hs-codes/calculate");
      assert.equal(calcUpstream?.authorization, "Bearer dos_sk_live_server_secret_999");

      // (b) DVCQG TTHC drift check (#545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP)
      const proc = await client.getProcedure("2.002043");
      assert.equal(proc.ok, true);
      assert.equal(proc.data.has_drift_alert, true);
      assert.equal(proc.data.source_url_verified, true);
      assert.ok(proc.data.source_url.startsWith("https://dichvucong.gov.vn/"));
      assert.ok(proc.data.drift_alerts[0].drift_message.includes("168/2025/NĐ-CP"));

      // (c) Supplier MST & Law 48/2024/QH15 5,000,000 VND cashless e-invoice gate
      const invCashless = await client.checkInvoiceRisk({
        tax_code: "0101234567",
        invoice_date: "2026-12-24",
        invoice_amount_vnd: 5_000_000,
        same_day_total_vnd: 5_000_000,
      });
      assert.equal(invCashless.ok, true);
      assert.equal(invCashless.decision, "VERIFY_CASHLESS_AND_GDT");
      assert.equal(invCashless.cashless_gate.threshold_vnd, 5_000_000);
      assert.equal(invCashless.cashless_gate.cashless_proof_required, "mandatory");

      // Adverse supplier -> HOLD
      const invHold = await client.checkInvoiceRisk({
        tax_code: "0312345678",
        invoice_date: "2026-12-24",
        invoice_amount_vnd: 12_000_000,
      });
      assert.equal(invHold.decision, "HOLD");

      // Unapproved Gate 4 rule -> fail-closed HOLD & automated_tax_advice_blocked
      const invGate4 = await client.checkInvoiceRisk({
        tax_code: "0108888888",
        invoice_date: "2026-12-24",
        invoice_amount_vnd: 8_000_000,
      });
      assert.equal(invGate4.decision, "HOLD");
      assert.equal(invGate4.degraded, true);
      assert.equal(invGate4.automated_tax_advice_blocked, true);

      // Explicit null invoice_amount_vnd (from NaN JSON serialization) rejected fail-closed with 400
      await assert.rejects(
        () =>
          client.checkInvoiceRisk({
            tax_code: "0101234567",
            invoice_date: "2026-12-24",
            invoice_amount_vnd: null,
          }),
        (err) => err instanceof MiniAppApiError && err.status === 400
      );

      // Degraded business_risk_summary forces fail-closed HOLD
      const invDegraded = await client.checkInvoiceRisk({
        tax_code: "0107777777",
        invoice_date: "2026-12-24",
        invoice_amount_vnd: 2_000_000,
      });
      assert.equal(invDegraded.decision, "HOLD");
      assert.equal(invDegraded.degraded, true);

      // Risk lookup strips non-official evil deep links AND evil signal source_url
      const riskLookup = await client.lookupSupplierRisk({ tax_code: "0312345678" });
      assert.equal(riskLookup.decision, "HOLD");
      assert.equal(
        riskLookup.data.official_deep_links.gdt_taxpayer_lookup,
        "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp"
      );
      assert.equal(riskLookup.data.official_deep_links.evil_link, undefined);
      assert.equal(riskLookup.data.confirmed_signals[0].source_url, null);

      // Malformed upstream JSON shape fails closed with 502 degraded HOLD
      mockDos.setMode("malformed_json_shape");
      const malformedRes = await fetch(`${bff.baseUrl}/api/seller/hs-codes/09012110`, {
        headers: { Authorization: "Bearer zalo_bff_session_token_abc" },
      });
      assert.equal(malformedRes.status, 502);
      assert.equal(malformedRes.headers.get("cache-control"), "no-store");
      const malformedBody = await malformedRes.json();
      assert.equal(malformedBody.degraded, true);
      assert.equal(malformedBody.decision, "HOLD");

      // Upstream 402 EXECUTION_GATE_BLOCKED halts automated tax advice
      mockDos.setMode("gate4_402");
      const gate402Res = await fetch(`${bff.baseUrl}/api/seller/invoice-check`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer zalo_bff_session_token_abc",
        },
        body: JSON.stringify({ tax_code: "0101234567", invoice_date: "2026-12-24" }),
      });
      assert.equal(gate402Res.status, 402);
      assert.equal(gate402Res.headers.get("cache-control"), "no-store");
      const gate402Body = await gate402Res.json();
      assert.equal(gate402Body.automated_tax_advice_blocked, true);
      assert.equal(gate402Body.decision, "HOLD");

      // Degraded upstream error redacts all server secrets and sets Cache-Control: no-store
      mockDos.setMode("leak_error");
      const degradedRes = await fetch(`${bff.baseUrl}/api/seller/hs-codes/09012110`, {
        headers: { Authorization: "Bearer zalo_bff_session_token_abc" },
      });
      assert.equal(degradedRes.status, 502);
      assert.equal(degradedRes.headers.get("cache-control"), "no-store");
      assert.equal(degradedRes.headers.get("x-content-type-options"), "nosniff");
      const degradedText = await degradedRes.text();
      assert.equal(degradedText.includes("dos_sk_live_server_secret_999"), false);
      assert.equal(degradedText.includes("zalo_secret_top_888"), false);
      assert.equal(degradedText.includes("tok_leak_777"), false);
    } finally {
      await bff.close();
      await mockDos.close();
    }
  });
});

describe("4. Offline BFF Mode & CLI Preview (--offline / --json)", () => {
  it("runs offline BFF for #545 fixtures (1.001193, 1.004602, 2.002043) & pre-2022-07-01 invoice gate", async () => {
    const bffServer = createBffServer({ offline: true });
    const bff = await startServer(bffServer);
    try {
      const client = new ZaloComplianceClient({ baseUrl: bff.baseUrl });
      const p1 = await client.getProcedure("1.001193", { asOfDate: "2026-12-24" });
      const p2 = await client.getProcedure("1.004602", { asOfDate: "2026-12-24" });
      const p3 = await client.getProcedure("2.002043", { asOfDate: "2026-12-24" });
      assert.equal(p1.data.has_drift_alert, false);
      assert.equal(p2.data.has_drift_alert, false);
      assert.equal(p3.data.has_drift_alert, true);
      assert.ok(p3.data.drift_alerts[0].drift_message.includes("01/2021/NĐ-CP"));
      assert.ok(p3.data.drift_alerts[0].drift_message.includes("168/2025/NĐ-CP"));

      const oldInvoice = await client.checkInvoiceRisk({
        tax_code: "0101234567",
        invoice_date: "2021-06-15",
        invoice_amount_vnd: 10_000_000,
      });
      assert.equal(oldInvoice.decision, "HOLD");
      assert.equal(oldInvoice.degraded, true);
      assert.equal(oldInvoice.automated_tax_advice_blocked, true);

      const unknownSupplier = await client.checkInvoiceRisk({
        tax_code: "0109999999",
        invoice_date: "2026-12-24",
        invoice_amount_vnd: 6_000_000,
      });
      assert.equal(unknownSupplier.decision, "REFUSE");

      // Pre-2025-07-01 invoice uses 20,000,000 VND threshold and cites prior VAT law (not Law 48/2024/QH15)
      const pre2025Invoice = await client.checkInvoiceRisk({
        tax_code: "0101234567",
        invoice_date: "2025-06-15",
        invoice_amount_vnd: 25_000_000,
      });
      assert.equal(pre2025Invoice.decision, "VERIFY_CASHLESS_AND_GDT");
      assert.equal(pre2025Invoice.cashless_gate.threshold_vnd, 20_000_000);
      assert.equal(pre2025Invoice.reason_en.includes("Law 48/2024/QH15"), false);

      // same_day_total_vnd >= 5,000,000 triggers mandatory cashless proof even when single invoice < 5M
      const sameDaySplit = await client.checkInvoiceRisk({
        tax_code: "0101234567",
        invoice_date: "2026-12-24",
        invoice_amount_vnd: 3_000_000,
        same_day_total_vnd: 5_500_000,
      });
      assert.equal(sameDaySplit.decision, "VERIFY_CASHLESS_AND_GDT");
      assert.equal(sameDaySplit.cashless_gate.cashless_proof_required, "mandatory");

      // Boundary-date e-invoice citation cutover: 2026-06-30 (123/2020) vs 2026-07-01 (254/2026)
      const preCutoverRisk = getOfflineInvoiceRisk({
        tax_code: "0101234567",
        invoice_date: "2026-06-30",
        invoice_amount_vnd: 6_000_000,
      });
      assert.ok(preCutoverRisk.statutory_citations.some((c) => c.doc_number === "123/2020/NĐ-CP"));
      assert.ok(!preCutoverRisk.statutory_citations.some((c) => c.doc_number === "254/2026/NĐ-CP"));

      const postCutoverRisk = getOfflineInvoiceRisk({
        tax_code: "0101234567",
        invoice_date: "2026-07-01",
        invoice_amount_vnd: 6_000_000,
      });
      assert.ok(
        postCutoverRisk.statutory_citations.some(
          (c) => c.doc_number === "254/2026/NĐ-CP" && c.node_uri === "vn/nd/2026/254-nd-cp"
        )
      );
      assert.ok(!postCutoverRisk.statutory_citations.some((c) => c.doc_number === "123/2020/NĐ-CP"));
    } finally {
      await bff.close();
    }
  });

  it("executes CLI --offline --json with deterministic #545 & Law 48/2024/QH15 output", () => {
    const stdout = execFileSync(
      process.execPath,
      [join(STARTER_DIR, "src/cli.mjs"), "--offline", "--json", "--as-of", "2026-12-24"],
      { encoding: "utf8" }
    );
    const report = JSON.parse(stdout);
    assert.equal(report.ok, true);
    assert.equal(report.mode, "offline_preview");
    assert.equal(report.as_of_date, "2026-12-24");
    assert.equal(report.hs_tariff_samples.length, 2);
    assert.deepEqual(
      report.tthc_procedures.map((p) => p.procedure_code),
      ["1.001193", "1.004602", "2.002043"]
    );
    assert.equal(report.tthc_procedures[2].has_drift_alert, true);
    assert.equal(report.invoice_risk_samples[0].cashless_gate.threshold_vnd, 5_000_000);
    assert.equal(report.invoice_risk_samples[0].cashless_gate.cashless_proof_required, "mandatory");
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);
  });
});

describe("5. Issue #603 Statutory Law 48/2024/QH15 5,000,000 VND Cashless Gate Unconditional Enforcement", () => {
  it("enforces mandatory cashless proof and 5,000,000 VND threshold even when upstream returns conditional_on_same_day_total or legacy 20,000,000 VND regime", async () => {
    // Direct unit test 1: upstream returns weaker conditional_on_same_day_total on >= 2025-07-01 invoice >= 5M VND
    const weakUpstreamGate = evaluateSellerInvoiceGate(
      {
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: {
          regime_label: "Law 48/2024/QH15",
          gate4_approved: true,
          cashless_threshold_vnd: 5_000_000,
          cashless_proof_required: "conditional_on_same_day_total",
        },
        warnings: [],
      },
      {
        invoiceDate: "2025-07-01",
        invoiceAmountVnd: 5_000_000,
      }
    );
    assert.equal(weakUpstreamGate.decision, "VERIFY_CASHLESS_AND_GDT");
    assert.equal(weakUpstreamGate.cashless_gate.threshold_vnd, 5_000_000);
    assert.equal(weakUpstreamGate.cashless_gate.cashless_proof_required, "mandatory");

    // Direct unit test 2: upstream returns legacy 20,000,000 VND threshold + conditional_on_same_day_total for >= 2025-07-01
    const legacyRegimeGate = evaluateSellerInvoiceGate(
      {
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: {
          regime_label: "Legacy 20M VND regime",
          gate4_approved: true,
          cashless_threshold_vnd: 20_000_000,
          cashless_proof_required: "conditional_on_same_day_total",
        },
        warnings: [],
      },
      {
        invoiceDate: "2026-12-24",
        invoiceAmountVnd: 6_500_000,
      }
    );
    assert.equal(legacyRegimeGate.decision, "VERIFY_CASHLESS_AND_GDT");
    assert.equal(legacyRegimeGate.cashless_gate.threshold_vnd, 5_000_000);
    assert.equal(legacyRegimeGate.cashless_gate.cashless_proof_required, "mandatory");

    // Direct unit test 3: same_day_total_vnd >= 5,000,000 with weaker upstream still enforces mandatory
    const sameDayWeakGate = evaluateSellerInvoiceGate(
      {
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: {
          regime_label: "Legacy 20M VND regime",
          gate4_approved: true,
          cashless_threshold_vnd: 20_000_000,
          cashless_proof_required: "recommended",
        },
        warnings: [],
      },
      {
        invoiceDate: "2026-08-15",
        invoiceAmountVnd: 3_000_000,
        sameDayTotalVnd: 5_000_000,
      }
    );
    assert.equal(sameDayWeakGate.decision, "VERIFY_CASHLESS_AND_GDT");
    assert.equal(sameDayWeakGate.cashless_gate.threshold_vnd, 5_000_000);
    assert.equal(sameDayWeakGate.cashless_gate.cashless_proof_required, "mandatory");

    // Direct unit test 4: sub-5M invoice >= 2025-07-01 still reports statutory 5,000,000 VND threshold (never legacy 20M)
    const sub5mLegacyGate = evaluateSellerInvoiceGate(
      {
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: {
          regime_label: "Legacy 20M VND regime",
          gate4_approved: true,
          cashless_threshold_vnd: 20_000_000,
          cashless_proof_required: "conditional_on_same_day_total",
        },
        warnings: [],
      },
      {
        invoiceDate: "2026-08-15",
        invoiceAmountVnd: 2_500_000,
      }
    );
    assert.equal(sub5mLegacyGate.decision, "PROCEED_VERIFY_DIRECTLY");
    assert.equal(sub5mLegacyGate.cashless_gate.threshold_vnd, 5_000_000);
    assert.equal(sub5mLegacyGate.cashless_gate.cashless_proof_required, "conditional_on_same_day_total");

    // End-to-end loopback BFF test against mock DOS Legal Core returning legacy 20M + conditional_on_same_day_total
    const mockDos = await startMockDosLegalCoreServer();
    const bffServer = createBffServer({
      apiKey: "dos_sk_live_server_secret_999",
      dosLawBaseUrl: mockDos.baseUrl,
      allowLoopback: true,
    });
    const bff = await startServer(bffServer);
    try {
      const client = new ZaloComplianceClient({ baseUrl: bff.baseUrl });
      const res = await client.checkInvoiceRisk({
        tax_code: "0106666666",
        invoice_date: "2026-12-24",
        invoice_amount_vnd: 6_500_000,
      });
      assert.equal(res.ok, true);
      assert.equal(res.decision, "VERIFY_CASHLESS_AND_GDT");
      assert.equal(res.cashless_gate.threshold_vnd, 5_000_000);
      assert.equal(res.cashless_gate.cashless_proof_required, "mandatory");
    } finally {
      await bff.close();
      await mockDos.close();
    }
  });
});
