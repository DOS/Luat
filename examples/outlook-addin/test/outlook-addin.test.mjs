/**
 * Comprehensive unit, security, manifest XML, static hygiene, and loopback BFF E2E
 * tests for `examples/outlook-addin` (Issue #614).
 *
 * Run: `node --test examples/outlook-addin/test/*.test.mjs`
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { createBffServer } from "../src/bff-server.mjs";
import {
  auditEmailCompliance,
  classifyCitationVerification,
  classifyEffectivenessStatus,
  classifyProcedureDrift,
  classifyVendorRisk,
  evaluateInvoiceCashlessGate,
  extractEmailEntities,
  normalizeHsTariffDetail,
} from "../src/compliance-core.mjs";
import {
  API_CSP_HEADER,
  assertAllowedDosLawRequestUrl,
  BILINGUAL_DISCLAIMER,
  containsDosApiKey,
  fetchJsonStrict,
  LAW_48_2024_CASHLESS_THRESHOLD_VND,
  normalizeAllowedOrigins,
  redactSecrets,
  sanitizeDvcqgUrl,
  sanitizeOfficialLegalUrl,
  STRICT_CSP_HEADER,
  validateDosLawBaseUrl,
} from "../src/security.mjs";
import {
  assertNoClientDosApiKey,
  buildAuditRequestPayload,
  classifyVerdictTone,
  DISCLAIMERS,
  formatVietnamTodayIso,
  initTaskpaneUi,
  parseOptionalVndInput,
  readActiveOutlookItem,
  registerItemChangedHandler,
  renderAuditReportInto,
  SAMPLE_EMAILS,
  sanitizeEmailPayload,
  sanitizeUiExternalHref,
} from "../public/taskpane.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_DIR = resolve(__dirname, "..");

async function listenEphemeral(server) {
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

async function closeServer(server) {
  await new Promise((resolveClose) => server.close(resolveClose));
}

describe("examples/outlook-addin — Manifest XML & Zero-innerHTML / Safari Hygiene", () => {
  it("ships a valid least-privilege ReadItem Outlook manifest.xml with MessageReadCommandSurface", () => {
    const xml = readFileSync(join(STARTER_DIR, "manifest.xml"), "utf8");
    assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8" standalone="yes"\?>/);
    assert.match(xml, /xsi:type="MailApp"/);
    assert.match(xml, /<Version>0\.56\.0\.0<\/Version>/);
    assert.match(xml, /<Host Name="Mailbox"\/>/);
    assert.match(xml, /<Permissions>ReadItem<\/Permissions>/);
    assert.doesNotMatch(xml, /ReadWriteMailbox|ReadWriteItem/i);
    assert.match(xml, /xsi:type="MessageReadCommandSurface"/);
    assert.match(xml, /<Action xsi:type="ShowTaskpane">/);
    assert.match(xml, /<AppDomain>https:\/\/localhost:3443<\/AppDomain>/);
    assert.match(xml, /<AppDomain>https:\/\/outlook-bff\.example\.com<\/AppDomain>/);
    assert.match(xml, /Not legal or tax advice/i);
    assert.match(xml, /Không phải tư vấn pháp lý hoặc thuế/i);

    // Office Add-in XML schema enforces <= 250 chars on Description DefaultValue and Override Value
    const descMatch = xml.match(/<Description DefaultValue="([^"]+)">[\s\S]*?<Override Locale="vi-VN" Value="([^"]+)"\/>/);
    assert.ok(descMatch, "manifest.xml must include EN & VI Description");
    assert.ok(descMatch[1].length <= 250, `EN Description exceeds 250 chars (${descMatch[1].length})`);
    assert.ok(descMatch[2].length <= 250, `VI Description exceeds 250 chars (${descMatch[2].length})`);
  });

  it("enforces zero innerHTML/XSS sinks and zero regex lookbehinds across UI and core", () => {
    const html = readFileSync(join(STARTER_DIR, "public/taskpane.html"), "utf8");
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "taskpane.html must not contain inline event handlers");
    assert.doesNotMatch(html, /javascript:/i, "taskpane.html must not contain javascript: URIs");
    assert.ok(html.includes(DISCLAIMERS.en), "taskpane.html must embed canonical EN disclaimer");
    assert.ok(html.includes(DISCLAIMERS.vi), "taskpane.html must embed canonical VI disclaimer");

    for (const rel of ["public/taskpane.js", "src/compliance-core.mjs", "src/security.mjs", "src/bff-server.mjs"]) {
      const src = readFileSync(join(STARTER_DIR, rel), "utf8");
      assert.doesNotMatch(
        src,
        /\beval\s*\(|\bnew\s+Function\b|\.innerHTML\b|\.outerHTML\b|\bdocument\.write\b/,
        `${rel} must not use dangerous DOM/eval sinks`
      );
      assert.doesNotMatch(
        src,
        /\(\?<[=!]/,
        `${rel} must not contain regex lookbehinds (Safari <16.4 compatibility)`
      );
    }
  });
});

describe("examples/outlook-addin — Security Controls & Pre-HTTP Guards", () => {
  it("enforces strict DOS Legal Core URL allowlist, SSRF defense, and CORS wildcard rejection", () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateDosLawBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("http://169.254.169.254/v1/law", { allowLoopback: true }));
    assert.throws(() => validateDosLawBaseUrl("https://api.dos.ai/v1/law/../admin"));
    assert.throws(() => validateDosLawBaseUrl("https://user:pass@api.dos.ai/v1/law"));

    assert.equal(
      assertAllowedDosLawRequestUrl("https://api.dos.ai/v1/law/citations/verify"),
      "https://api.dos.ai/v1/law/citations/verify"
    );
    assert.throws(() => assertAllowedDosLawRequestUrl("https://api.dos.ai/v1/law/%2e%2e/secret"));

    assert.throws(() => normalizeAllowedOrigins("*"), /wildcard/i);
    assert.throws(() => normalizeAllowedOrigins("https://*.example.com"), /wildcard/i);
    assert.throws(() => normalizeAllowedOrigins("http://outlook.office.com"), /HTTPS/);

    const origins = normalizeAllowedOrigins(
      "https://localhost:3443, https://outlook.office.com"
    );
    assert.equal(origins.has("https://localhost:3443"), true);
    assert.equal(origins.has("https://outlook.office.com"), true);

    assert.equal(sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043"), "https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043");
    assert.equal(sanitizeDvcqgUrl("https://evil.example.com/dichvucong.gov.vn"), null);
    assert.equal(sanitizeOfficialLegalUrl("https://luat.app/law/vn/nd/2025/168-2025-nd-cp"), "https://luat.app/law/vn/nd/2025/168-2025-nd-cp");
    assert.equal(sanitizeOfficialLegalUrl("https://tracuuhoadon.gdt.gov.vn/"), "https://tracuuhoadon.gdt.gov.vn/");
    assert.equal(sanitizeOfficialLegalUrl("javascript:alert(1)"), null);
  });

  it("detects raw and percent-encoded dos_sk_ keys and deeply redacts secrets", () => {
    assert.equal(containsDosApiKey("dos_sk_mock_123456"), true);
    assert.equal(containsDosApiKey("%64%6f%73_sk_mock_123456"), true);
    assert.equal(containsDosApiKey({ nested: [{ a: "Bearer dos_sk_mock_999" }] }), true);
    assert.equal(containsDosApiKey({ subject: "Luật 59/2020/QH14" }), false);

    // Regression (P0): iterative containsDosApiKey handles 20,000-deep nested array without RangeError
    let deepArr = ["safe"];
    for (let i = 0; i < 20_000; i += 1) deepArr = [deepArr];
    assert.equal(containsDosApiKey(deepArr), false);

    assert.throws(() => assertNoClientDosApiKey({ body: "please use dos_sk_test_000" }));
    assert.throws(() => assertNoClientDosApiKey({ body: "%64os_sk_test_000" }));
    assert.throws(() => sanitizeEmailPayload({ subject: "Key", body: "dos_sk_test_111" }));

    const redacted = redactSecrets(
      {
        error: "Bearer dos_sk_live_secret_value_12345",
        authorization: "Bearer custom_secret_xyz",
        nested: { api_key: "super_secret_token", note: "DOS_API_KEY=dos_sk_abc123" },
      },
      ["custom_secret_xyz"]
    );
    const json = JSON.stringify(redacted);
    assert.ok(!json.includes("dos_sk_live_secret_value_12345"));
    assert.ok(!json.includes("custom_secret_xyz"));
    assert.ok(!json.includes("super_secret_token"));

    // Ordinary prose containing "basic" is NOT corrupted while real Basic credentials ARE redacted
    assert.equal(redactSecrets("HS 2833.29: basic chromium sulphates"), "HS 2833.29: basic chromium sulphates");
    assert.equal(redactSecrets("Basic dXNlcjpwYXNzMTIzNDU2"), "Basic [REDACTED]");
    assert.ok(!redactSecrets("Authorization: Basic dXNlcjpwYXNzMTIzNDU2").includes("dXNlcjpwYXNzMTIzNDU2"));
  });

  it("validates taskpane helper functions and Office.context.mailbox.item ReadItem adapter", async () => {
    assert.equal(classifyVerdictTone("HOLD"), "tone-danger");
    assert.equal(classifyVerdictTone("WARN"), "tone-warn");
    assert.equal(classifyVerdictTone("ALLOW"), "tone-ok");
    assert.equal(parseOptionalVndInput("6500000"), 6500000);
    assert.equal(parseOptionalVndInput(""), undefined);
    assert.throws(() => parseOptionalVndInput("6,500,000"));
    assert.equal(sanitizeUiExternalHref("https://luat.app/law/vn/luat/2020/59-2020-qh14"), "https://luat.app/law/vn/luat/2020/59-2020-qh14");
    assert.equal(sanitizeUiExternalHref("https://evil.example/"), null);
    assert.equal(await readActiveOutlookItem(undefined), null);

    const fakeOffice = {
      CoercionType: { Text: "text" },
      AsyncResultStatus: { Succeeded: "succeeded" },
      context: {
        mailbox: {
          item: {
            subject: "Hợp đồng theo 59/2020/QH14",
            from: { displayName: "Legal Team", emailAddress: "legal@partner.example" },
            body: {
              getAsync(_type, cb) {
                cb({ status: "succeeded", value: "MST: 0101234567 — 6.500.000 VNĐ" });
              },
            },
          },
        },
      },
    };
    const item = await readActiveOutlookItem(fakeOffice);
    assert.equal(item.subject, "Hợp đồng theo 59/2020/QH14");
    assert.equal(item.sender, "Legal Team <legal@partner.example>");
    assert.equal(item.body, "MST: 0101234567 — 6.500.000 VNĐ");

    // Verify ItemChanged registration for pinned taskpanes (SupportsPinning)
    let itemChangedCalls = 0;
    let capturedCb = null;
    const pinnedOffice = {
      EventType: { ItemChanged: "ItemChanged" },
      context: {
        mailbox: {
          addHandlerAsync(evType, cb) {
            assert.equal(evType, "ItemChanged");
            capturedCb = cb;
          },
        },
      },
    };
    assert.equal(registerItemChangedHandler(() => { itemChangedCalls += 1; }, pinnedOffice), true);
    capturedCb();
    assert.equal(itemChangedCalls, 1);

    // Verify pure DOM renderAuditReportInto never passes null to replaceChildren
    const fakeDoc = {
      createElement(tag) {
        return {
          tag,
          className: "",
          textContent: "",
          attrs: {},
          children: [],
          setAttribute(k, v) { this.attrs[k] = v; },
          appendChild(child) { this.children.push(child); },
        };
      },
    };
    let replacedArgs = [];
    const fakeContainer = {
      hidden: true,
      replaceChildren(...args) { replacedArgs = args; },
    };
    const sampleReport = await auditEmailCompliance(SAMPLE_EMAILS.hold_superseded_vendor, {
      offline: true,
      asOfDate: "2025-07-01",
    });
    renderAuditReportInto(fakeContainer, sampleReport, "vi", fakeDoc);
    assert.equal(fakeContainer.hidden, false);
    assert.ok(replacedArgs.length >= 2);
    assert.ok(replacedArgs.every((node) => node !== null && node !== undefined), "replaceChildren must never receive null");

    // Verify failed procedure & HS lookups render error messages (never false "no drift" or "undefined")
    const failedReport = {
      overall_verdict: "HOLD",
      as_of_date: "2026-02-01",
      citation_results: [],
      uri_results: [],
      procedure_results: [
        { ok: false, decision: "HOLD", procedure_code: "9.999999", has_drift_alert: true, drift_alerts: [], message: "Upstream 503 outage" },
      ],
      hs_results: [
        { ok: false, decision: "WARN", code: "99999999", code_formatted: "9999.99.99", message: "HS 9999.99.99 not found" },
      ],
      supplier_results: [],
      invoice_results: [],
      errors: [{ scope: "hs_code", target: "99999999", decision: "WARN", message: "HS 9999.99.99 not found" }],
    };
    const renderedFailed = renderAuditReportInto(fakeContainer, failedReport, "en", fakeDoc);
    const failedText = JSON.stringify(renderedFailed);
    assert.ok(failedText.includes("Upstream 503 outage"));
    assert.ok(failedText.includes("HS 9999.99.99 not found"));
    assert.ok(!failedText.includes("No legal-basis drift detected"));
    assert.ok(!failedText.includes("(undefined)"));
    // Verify non-deadline HS error renders WARN badge, not hardcoded HOLD
    const errSection = renderedFailed[renderedFailed.length - 1];
    assert.equal(errSection.children[1].children[0].children[0].textContent, "WARN");

    // Client-side truncation flag preserved across readActiveOutlookItem -> buildAuditRequestPayload
    const longOffice = {
      CoercionType: { Text: "text" },
      AsyncResultStatus: { Succeeded: "succeeded" },
      context: {
        mailbox: {
          item: {
            subject: "Long email",
            from: { emailAddress: "legal@partner.example" },
            body: {
              getAsync(_type, cb) {
                cb({ status: "succeeded", value: "X".repeat(31000) });
              },
            },
          },
        },
      },
    };
    const longItem = await readActiveOutlookItem(longOffice);
    assert.equal(longItem.body.length, 30000);
    assert.equal(longItem.client_truncated, true);
    const submitPayload = buildAuditRequestPayload(
      { subject: longItem.subject, sender: longItem.sender, body: longItem.body },
      { previouslyTruncated: Boolean(longItem.client_truncated) }
    );
    assert.equal(submitPayload.client_truncated, true);
  });
});

describe("examples/outlook-addin — Compliance Core Extraction & Offline #545 + 5M VND Rules", () => {
  it("extracts statutes, Canonical URIs, VBHN, DVCQG TTHC, HS/FTA, MST/CCCD, and VND amounts", () => {
    const extracted = extractEmailEntities({
      subject: "Hóa đơn 6.500.000 VNĐ — MST 0309998888-001",
      sender: "vendor@example.com",
      body:
        "Điều 10 Luật 59/2020/QH14, Nghị định 01/2021/NĐ-CP (vn/nd/2021/01-2021-nd-cp), " +
        "01/VBHN-BTC, TTHC 2.002043, 1.001193, 1.004602, HS 8517.13.00 (EVFTA), CCCD HKD: 001090012345.",
    });

    assert.deepEqual(extracted.taxCodes, ["0309998888-001", "001090012345"]);
    assert.deepEqual(extracted.canonicalUris, ["vn/nd/2021/01-2021-nd-cp"]);
    assert.deepEqual(
      extracted.citations.map((c) => c.citedDocNumber),
      ["59/2020/QH14", "01/2021/NĐ-CP", "01/VBHN-BTC"]
    );
    assert.equal(extracted.citations[0].citedArticle, "Điều 10");
    assert.equal(extracted.citations[2].isVbhn, true);
    assert.deepEqual(extracted.procedureCodes, ["2.002043", "1.001193", "1.004602"]);
    assert.deepEqual(extracted.hsCodes, [{ code: "85171300", formatted: "8517.13.00" }]);
    assert.deepEqual(extracted.ftaRegimes, ["EVFTA"]);
    assert.equal(extracted.maxInvoiceAmountVnd, 6_500_000);

    // Regression: common Vietnamese VND formats (including decimals) & parenthetical MST label
    const vnFormats = extractEmailEntities({
      subject: "Mã số thuế (MST): 0101234567",
      body:
        "Tổng tiền: 6.500.000đ, hóa đơn 6,500,000.00 VND, phí 7.250.000,00 VNĐ, " +
        "đặt cọc VND 5,000,000.00, thưởng 6,5tr và hạn mức 1,2 tỷ. " +
        "Ngày ký 2025.07.01 cho lô hàng 0901.21.10.",
    });
    assert.deepEqual(vnFormats.taxCodes, ["0101234567"]);
    assert.ok(vnFormats.invoiceAmountsVnd.includes(6_500_000));
    assert.ok(vnFormats.invoiceAmountsVnd.includes(7_250_000));
    assert.ok(vnFormats.invoiceAmountsVnd.includes(5_000_000));
    assert.ok(vnFormats.invoiceAmountsVnd.includes(1_200_000_000));
    // Sentence-ending HS code extracted while dotted calendar date 2025.07.01 is excluded
    assert.deepEqual(vnFormats.hsCodes, [{ code: "09012110", formatted: "0901.21.10" }]);

    // Regression: multi-citation article binding (never bleed previous statute's article)
    const multi1 = extractEmailEntities({
      body: "Căn cứ Điều 10 Luật Doanh nghiệp 59/2020/QH14 và Luật Thuế GTGT 48/2024/QH15.",
    });
    assert.equal(multi1.citations[0].citedDocNumber, "59/2020/QH14");
    assert.equal(multi1.citations[0].citedArticle, "Điều 10");
    assert.equal(multi1.citations[1].citedDocNumber, "48/2024/QH15");
    assert.equal(multi1.citations[1].citedArticle, "");

    // Regression: NBSP (U+00A0 / U+202F), compact 6tr5, decimal USD 1500.00 exclusion, and trailing article guard
    const nbspFormats = extractEmailEntities({
      subject: "MST:\u00A00101234567",
      body:
        "Thanh toán 6.500.000\u00A0₫ và phí 6tr5 (giá trị USD 1500.00). " +
        "Căn cứ Luật 59/2020/QH14, Điều 5 Luật 48/2024/QH15.",
    });
    assert.deepEqual(nbspFormats.taxCodes, ["0101234567"]);
    assert.ok(nbspFormats.invoiceAmountsVnd.includes(6_500_000));
    assert.deepEqual(nbspFormats.hsCodes, []);
    assert.equal(nbspFormats.citations[0].citedDocNumber, "59/2020/QH14");
    assert.equal(nbspFormats.citations[0].citedArticle, "");
    assert.equal(nbspFormats.citations[1].citedDocNumber, "48/2024/QH15");
    assert.equal(nbspFormats.citations[1].citedArticle, "Điều 5");

    const multi2 = extractEmailEntities({
      body: "Theo Điều 5 Luật 59/2020/QH14 và Điều 10 Luật 48/2024/QH15.",
    });
    assert.equal(multi2.citations[0].citedArticle, "Điều 5");
    assert.equal(multi2.citations[1].citedArticle, "Điều 10");

    // Regression: multi-article single law (`Điều 5 và Điều 10 Luật 59/2020/QH14`) emits both articles
    const multiArticles = extractEmailEntities({
      body: "Áp dụng Điều 5 và Điều 10 Luật 59/2020/QH14.",
    });
    assert.deepEqual(
      multiArticles.citations.map((c) => `${c.citedArticle} ${c.citedDocNumber}`),
      ["Điều 5 59/2020/QH14", "Điều 10 59/2020/QH14"]
    );

    // Regression (P1): 21st amount (50M VND) still drives running max & sets entitiesTruncated
    const twentyLines = Array.from({ length: 20 }, (_, i) => `Mục ${i + 1}: ${(i + 1) * 100_000} VNĐ`).join("; ");
    const cappedAmounts = extractEmailEntities({
      body: `MST bên mua: 0101234567; MST người bán: 0309998888; MST/CCCD: 001090012345. ${twentyLines}; Tổng: 50 000 000 VNĐ; phí 4,125 triệu.`,
    });
    assert.deepEqual(cappedAmounts.buyerTaxCodes, ["0101234567"]);
    assert.deepEqual(cappedAmounts.taxCodes, ["0309998888", "001090012345"]);
    assert.equal(cappedAmounts.entitiesTruncated, true);
    assert.equal(cappedAmounts.maxInvoiceAmountVnd, 50_000_000);
    assert.ok(cappedAmounts.invoiceAmountsVnd.every((v) => v !== 125_000_000));

    // Regression (P1/P2): parenthetical currency `Số tiền (VNĐ): 12.000.000`, currency-less `Tổng tiền: 8.500.000`, and `VN-EAEU` -> `VN_EAEU`
    const parenAndFta = extractEmailEntities({
      body: "Số tiền (VNĐ): 12.000.000; Tổng tiền: 8.500.000; biểu thuế VN-EAEU.",
    });
    assert.ok(parenAndFta.invoiceAmountsVnd.includes(12_000_000));
    assert.ok(parenAndFta.invoiceAmountsVnd.includes(8_500_000));
    assert.deepEqual(parenAndFta.ftaRegimes, ["VN_EAEU"]);

    // Regression (P1): typographic dashes (`–`/`—`) in branch MST & decree numbers, plus `1.250 triệu`, `1tỷ2`, `6.500k`, `6.500 nghìn`
    const typoAndScaled = extractEmailEntities({
      subject: "MST: 0309998888–001",
      body: "Nghị định 01/2021/NĐ–CP—hết hiệu lực, hợp đồng 1.250 triệu, đặt cọc 1tỷ2, phí 6.500k và 6.500 nghìn.",
    });
    assert.deepEqual(typoAndScaled.taxCodes, ["0309998888-001"]);
    assert.equal(typoAndScaled.citations[0].citedDocNumber, "01/2021/NĐ-CP");
    assert.ok(typoAndScaled.invoiceAmountsVnd.includes(1_250_000_000));
    assert.ok(typoAndScaled.invoiceAmountsVnd.includes(1_200_000_000));
    assert.ok(typoAndScaled.invoiceAmountsVnd.includes(6_500_000));

    // Regression (P1): greeting "Kính gửi Quý khách hàng" must NOT classify vendor MST as buyer; `NCC:` resets to supplier
    const greetingVendor = extractEmailEntities({
      body: "Kính gửi Quý khách hàng, Công ty ABC (MST: 0309998888) gửi hợp đồng.",
    });
    assert.deepEqual(greetingVendor.buyerTaxCodes, []);
    assert.deepEqual(greetingVendor.taxCodes, ["0309998888"]);

    const headingRoles = extractEmailEntities({
      body:
        "BÊN MUA: Công ty A\nMST: 0101234567\n" +
        "Bên bán (Bên A): Công ty B\nMST: 0309998888\n" +
        "MST khách hàng: 0109999999\n \n" +
        "Đơn vị bán hàng: Công ty C\nMST — 0312345678\n" +
        "HS — 85171300 và 1901.10.20.",
    });
    assert.deepEqual(headingRoles.buyerTaxCodes, ["0101234567", "0109999999"]);
    assert.deepEqual(headingRoles.taxCodes, ["0309998888", "0312345678"]);
    assert.deepEqual(
      headingRoles.hsCodes.map((h) => h.code),
      ["19011020", "85171300"]
    );

    // Regression (P1/P2): same-line & colonless seller marker exit, space-grouped HS, and multi-FTA order
    const inlineSeller = extractEmailEntities({
      body: "Bên mua: Công ty A - MST 0101234567; Bên bán: Công ty B - MST 0309998888. HS 8517 13 00 áp dụng EVFTA và ATIGA.",
    });
    assert.deepEqual(inlineSeller.buyerTaxCodes, ["0101234567"]);
    assert.deepEqual(inlineSeller.taxCodes, ["0309998888"]);
    assert.deepEqual(inlineSeller.hsCodes, [{ code: "85171300", formatted: "8517.13.00" }]);
    assert.deepEqual(inlineSeller.ftaRegimes, ["EVFTA", "ATIGA"]);

    const colonlessSeller = extractEmailEntities({
      body:
        "Bên mua: Công ty A\nMST: 0101234567\n" +
        "Bên B: Công ty B\nMã số thuế/Tax code:\n0309998888 - 001\n" +
        "Mã HS 8517 12 chiếc. Phí 500.000 VNĐ. Tổng số tiền thanh toán: 12.000.000. " +
        "Tổng cộng 12.000 sản phẩm. Contract value 6.5 million VND.",
    });
    assert.deepEqual(colonlessSeller.buyerTaxCodes, ["0101234567"]);
    assert.deepEqual(colonlessSeller.taxCodes, ["0309998888-001"]);
    assert.deepEqual(colonlessSeller.hsCodes, [{ code: "8517", formatted: "8517" }]);
    assert.equal(colonlessSeller.maxInvoiceAmountVnd, 12_000_000);
    assert.ok(colonlessSeller.invoiceAmountsVnd.includes(6_500_000));
    assert.ok(!colonlessSeller.invoiceAmountsVnd.includes(12_000));

    // Regression (P1/P2): zero-width space in MST, `Đơn vị phát hành:` ending buyer block, and repeated buyer MST not reclassified as supplier
    const zeroWidthAndIssuer = extractEmailEntities({
      body:
        "Khách hàng: Công ty A\nĐơn vị phát hành: Công ty B\nMST:\u200B0309998888\n" +
        "MST/MSDN: 0101234567",
    });
    assert.deepEqual(zeroWidthAndIssuer.taxCodes, ["0309998888", "0101234567"]);

    const repeatedBuyer = extractEmailEntities({
      body: "Bên mua: Công ty A\nMST: 0101234567\nXuất hóa đơn theo MST: 0101234567, thanh toán 12.000.000 VNĐ.",
    });
    assert.deepEqual(repeatedBuyer.buyerTaxCodes, ["0101234567"]);
    assert.deepEqual(repeatedBuyer.taxCodes, []);

    // Regression (P1/P2): English comma-grouped `1,250 million VND`, `6.5 million VNĐ`, and `2 triệu USD` exclusion
    const englishAndFx = extractEmailEntities({
      body: "Invoice 1,250 million VND, fee VND 1,250 million, bonus 6.5 million VNĐ, and 2 triệu USD.",
    });
    assert.ok(englishAndFx.invoiceAmountsVnd.includes(1_250_000_000));
    assert.ok(englishAndFx.invoiceAmountsVnd.includes(6_500_000));
    assert.ok(!englishAndFx.invoiceAmountsVnd.includes(2_000_000));

    // Regression (P1/P2): bulleted buyer fields, order-independent subject-first MST, English Buyer/Customer headings, and `đồng thời` exclusion
    const bulletedBuyer = extractEmailEntities({
      subject: "Hóa đơn MST 0101234567",
      body: "Bên mua: Công ty A\n- Địa chỉ: Hà Nội\n- Mã số thuế: 0101234567\nThanh toán 3.000.000 VNĐ.",
    });
    assert.deepEqual(bulletedBuyer.buyerTaxCodes, ["0101234567"]);
    assert.deepEqual(bulletedBuyer.taxCodes, []);

    const englishBuyer = extractEmailEntities({
      body: "Buyer: ABC Co\nTax code: 0101234567\nBuyer tax code: 0109999999\nMST 0309998888 đồng thời gửi hóa đơn 3.000.000 VNĐ.",
    });
    assert.deepEqual(englishBuyer.buyerTaxCodes, ["0101234567", "0109999999"]);
    assert.deepEqual(englishBuyer.taxCodes, ["0309998888"]);
    assert.deepEqual(englishBuyer.invoiceAmountsVnd, [3_000_000]);

    // Regression (P2): compound labeled totals with optional colon (`Tổng tiền thanh toán:`, `Tổng cộng 12.000.000`)
    const compoundTotals = extractEmailEntities({
      body: "Phí giao hàng 500.000 VNĐ. Tổng tiền thanh toán: 12.000.000. Tổng cộng 15.000.000.",
    });
    assert.equal(compoundTotals.maxInvoiceAmountVnd, 15_000_000);
    assert.ok(compoundTotals.invoiceAmountsVnd.includes(12_000_000));
  });

  it("enforces the 2026-06-30 vs 2026-07-01 Decree 123/2020 & 70/2025 -> 254/2026/NĐ-CP cutover", async () => {
    const auditAt = (body, asOfDate) => auditEmailCompliance({ subject: "", body }, { offline: true, asOfDate });
    const einvoiceBody = [
      "Căn cứ Nghị định 123/2020/NĐ-CP (vn/nd/2020/123-nd-cp), Nghị định 70/2025/NĐ-CP (vn/nd/2025/70-nd-cp)",
      "và Nghị định 254/2026/NĐ-CP (vn/nd/2026/254-nd-cp). Thủ tục DVCQG: 1.004602.",
    ].join("\n");
    const cite = (report, doc) => report.citation_results.find((c) => c.citedDocNumber === doc);
    const byUri = (report, uri) => report.uri_results.find((u) => u.uri === uri);

    const pre = await auditAt(einvoiceBody, "2026-06-30");
    assert.equal(cite(pre, "123/2020/NĐ-CP").label, "AMENDED");
    assert.equal(cite(pre, "123/2020/NĐ-CP").decision, "WARN");
    assert.equal(cite(pre, "123/2020/NĐ-CP").replaced_by, null);
    assert.equal(cite(pre, "70/2025/NĐ-CP").label, "VERIFIED");
    assert.equal(cite(pre, "254/2026/NĐ-CP").label, "NOT EFFECTIVE");
    assert.equal(byUri(pre, "vn/nd/2020/123-nd-cp").effectiveness_status, "amended");
    assert.equal(byUri(pre, "vn/nd/2025/70-nd-cp").effectiveness_status, "effective");
    assert.equal(byUri(pre, "vn/nd/2026/254-nd-cp").effectiveness_status, "not_yet_effective");
    assert.equal(pre.procedure_results[0].has_drift_alert, false);

    const post = await auditAt(einvoiceBody, "2026-07-01");
    for (const doc of ["123/2020/NĐ-CP", "70/2025/NĐ-CP"]) {
      assert.equal(cite(post, doc).label, "EXPIRED", doc);
      assert.equal(cite(post, doc).decision, "HOLD", doc);
      assert.equal(cite(post, doc).replaced_by, "254/2026/NĐ-CP", doc);
      assert.ok(cite(post, doc).warnings.some((w) => w.includes("44(2)") && w.includes("2026-12-31")), doc);
    }
    assert.equal(cite(post, "254/2026/NĐ-CP").label, "VERIFIED");
    for (const uri of ["vn/nd/2020/123-nd-cp", "vn/nd/2025/70-nd-cp"]) {
      assert.equal(byUri(post, uri).effectiveness_status, "expired", uri);
      assert.equal(byUri(post, uri).decision, "HOLD", uri);
      assert.ok(byUri(post, uri).replaced_by.includes("vn/nd/2026/254-nd-cp"), uri);
    }
    assert.equal(byUri(post, "vn/nd/2026/254-nd-cp").decision, "ALLOW");
    assert.equal(post.procedure_results[0].decision, "HOLD");
    assert.equal(post.procedure_results[0].drift_alerts[0].superseded_by.doc_number, "254/2026/NĐ-CP");

    // 01/VBHN-BTC consolidates 123/2020 and follows it; unrelated VBHN references do not.
    const vbhnBody = "Tham khảo 01/VBHN-BTC (vn/vbhn/2024/01-vbhn-btc) và 17/VBHN-VPQH.";
    const vbhnPre = await auditAt(vbhnBody, "2026-06-30");
    assert.equal(cite(vbhnPre, "01/VBHN-BTC").label, "VBHN REFERENCE ONLY");
    assert.equal(byUri(vbhnPre, "vn/vbhn/2024/01-vbhn-btc").decision, "WARN");
    const vbhnPost = await auditAt(vbhnBody, "2026-07-01");
    assert.equal(cite(vbhnPost, "01/VBHN-BTC").label, "EXPIRED");
    assert.equal(byUri(vbhnPost, "vn/vbhn/2024/01-vbhn-btc").decision, "HOLD");
    assert.equal(cite(vbhnPost, "17/VBHN-VPQH").label, "VBHN REFERENCE ONLY");
    assert.ok(!cite(vbhnPost, "17/VBHN-VPQH").warnings.some((w) => w.includes("254/2026")));

    // The invoice fixture cites the decree in force on the invoice date.
    for (const [invoiceDate, doc] of [
      ["2026-06-30", "123/2020/NĐ-CP"],
      ["2026-07-01", "254/2026/NĐ-CP"],
    ]) {
      const report = await auditEmailCompliance(
        { subject: "", body: "Hóa đơn GTGT, MST 0312345678, tổng tiền thanh toán: 6.000.000 VNĐ" },
        { offline: true, asOfDate: "2026-07-01", invoiceDate }
      );
      const cited = report.invoice_results[0].statutory_citations.map((c) => c.doc_number);
      assert.deepEqual(cited, ["48/2024/QH15", doc]);
    }
  });

  it("enforces #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP temporal boundary (2025-07-01)", async () => {
    const postCutoff = await auditEmailCompliance(SAMPLE_EMAILS.hold_superseded_vendor, {
      offline: true,
      asOfDate: "2025-07-01",
    });
    assert.equal(postCutoff.overall_verdict, "HOLD");
    assert.equal(
      postCutoff.citation_results.find((c) => c.citedDocNumber === "01/2021/NĐ-CP")?.label,
      "EXPIRED"
    );
    assert.equal(
      postCutoff.citation_results.find((c) => c.citedDocNumber === "01/VBHN-BTC")?.decision,
      "WARN"
    );
    assert.equal(postCutoff.uri_results[0].effectiveness_status, "expired");
    assert.equal(postCutoff.procedure_results[0].has_drift_alert, true);
    assert.equal(postCutoff.supplier_results[0].decision, "HOLD");

    const preCutoff = await auditEmailCompliance(
      { subject: "Check", body: "Nghị định 01/2021/NĐ-CP và TTHC 2.002043" },
      { offline: true, asOfDate: "2025-06-30" }
    );
    assert.equal(preCutoff.overall_verdict, "ALLOW");
    assert.equal(preCutoff.citation_results[0].decision, "ALLOW");
    assert.equal(preCutoff.procedure_results[0].has_drift_alert, false);
  });

  it("enforces Law 48/2024/QH15 5,000,000 VND cashless e-invoice gate (HOLD / WARN / ALLOW)", async () => {
    const warnReport = await auditEmailCompliance(SAMPLE_EMAILS.warn_cashless_5m, {
      offline: true,
      asOfDate: "2026-02-01",
    });
    assert.equal(warnReport.overall_verdict, "WARN");
    assert.equal(warnReport.invoice_results[0].decision, "WARN");
    assert.equal(
      warnReport.invoice_results[0].cashless_gate.threshold_vnd,
      LAW_48_2024_CASHLESS_THRESHOLD_VND
    );
    assert.equal(warnReport.invoice_results[0].cashless_gate.cashless_proof_required, "mandatory");

    // The taskpane runs samples at today's date, so the [WARN] sample must stay WARN after 2026-07-01.
    const warnAfterCutover = await auditEmailCompliance(SAMPLE_EMAILS.warn_cashless_5m, {
      offline: true,
      asOfDate: "2026-07-01",
    });
    assert.equal(warnAfterCutover.overall_verdict, "WARN");

    const allowReport = await auditEmailCompliance(SAMPLE_EMAILS.allow_compliant_contract, {
      offline: true,
      asOfDate: "2026-02-01",
      invoiceDate: "2026-02-01",
    });
    assert.equal(allowReport.overall_verdict, "ALLOW");
    assert.equal(allowReport.invoice_results[0].decision, "ALLOW");
    assert.equal(allowReport.invoice_date_warning, null);
    assert.equal(
      allowReport.invoice_results[0].cashless_gate.cashless_proof_required,
      "conditional_on_same_day_total"
    );

    // Regression: omitting invoiceDate when an invoice check runs fails closed to WARN with invoice_date_warning
    const assumedDateReport = await auditEmailCompliance(SAMPLE_EMAILS.allow_compliant_contract, {
      offline: true,
      asOfDate: "2026-02-01",
    });
    assert.equal(assumedDateReport.overall_verdict, "WARN");
    assert.equal(assumedDateReport.invoice_date_provided, false);
    assert.equal(assumedDateReport.invoice_date_warning?.assumed_invoice_date, "2026-02-01");

    // Regression: invoice >= 5,000,000 VND with NO recognized Supplier MST must NOT return ALLOW
    const missingMstReport = await auditEmailCompliance(
      { subject: "Đề nghị thanh toán", body: "Vui lòng thanh toán hóa đơn 12.000.000đ theo Luật 59/2020/QH14." },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(missingMstReport.overall_verdict, "HOLD");
    assert.equal(missingMstReport.invoice_results[0].tax_code, null);
    assert.equal(missingMstReport.invoice_results[0].decision, "HOLD");

    // Regression: truncated body (> 30,000 chars) or > 20 entities raises verdict to at least WARN
    const truncatedReport = await auditEmailCompliance(
      { subject: "Long", body: `${"A".repeat(30500)} Luật 59/2020/QH14` },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(truncatedReport.overall_verdict, "WARN");
    assert.equal(truncatedReport.extracted.truncated, true);
    assert.ok(truncatedReport.truncation_warning?.en);

    // Fail-closed guards: out-of-window (< 2022-07-01) and unapproved Gate 4 rule
    const legacyGate = evaluateInvoiceCashlessGate(
      { temporal_verdict: "no_notice_recorded_verify_directly", applicable_regime: null },
      { invoiceDate: "2021-12-31", invoiceAmountVnd: 1_000_000 }
    );
    assert.equal(legacyGate.decision, "HOLD");
    assert.equal(legacyGate.automated_tax_advice_blocked, true);

    const blockedGate = evaluateInvoiceCashlessGate(
      {
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: { gate4_approved: false, cashless_threshold_vnd: 5_000_000 },
      },
      { invoiceDate: "2026-02-01", invoiceAmountVnd: 1_000_000 }
    );
    assert.equal(blockedGate.decision, "HOLD");
    assert.equal(blockedGate.automated_tax_advice_blocked, true);

    // Regression: dot-thousands `1.250 triệu` (1.25B VND) triggers mandatory cashless proof (never ALLOW)
    const bigMillionAudit = await auditEmailCompliance(
      { subject: "Hợp đồng", body: "MST: 0101234567, giá trị 1.250 triệu." },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(bigMillionAudit.overall_verdict, "WARN");
    assert.equal(bigMillionAudit.invoice_results[0].cashless_gate.invoice_amount_vnd, 1_250_000_000);
    assert.equal(bigMillionAudit.invoice_results[0].cashless_gate.cashless_proof_required, "mandatory");

    // Regression (P1): `Số tiền (VNĐ): 12.000.000` + clean MST triggers mandatory cashless WARN
    const parenAmountAudit = await auditEmailCompliance(
      { subject: "Hóa đơn", body: "MST: 0101234567. Số tiền (VNĐ): 12.000.000." },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(parenAmountAudit.overall_verdict, "WARN");
    assert.equal(parenAmountAudit.invoice_results[0].cashless_gate.invoice_amount_vnd, 12_000_000);

    // Regression (P1): invoice context with clean MST and no parseable amount runs unknown_amount -> WARN
    const invoiceNoAmtAudit = await auditEmailCompliance(
      { subject: "Hóa đơn GTGT tháng 2", body: "Công ty Minh Anh (MST: 0101234567) gửi hóa đơn đính kèm file PDF." },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(invoiceNoAmtAudit.overall_verdict, "WARN");
    assert.equal(invoiceNoAmtAudit.invoice_results[0].cashless_gate.cashless_proof_required, "unknown_amount");

    // Regression (P1): buyer-only MST is NOT treated as supplier (HOLD >= 5M, WARN < 5M)
    const buyerOnlyHigh = await auditEmailCompliance(
      { subject: "Đề nghị thanh toán", body: "MST bên mua: 0101234567, thanh toán 12.000.000 VNĐ." },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(buyerOnlyHigh.overall_verdict, "HOLD");
    assert.deepEqual(buyerOnlyHigh.extracted.buyer_tax_codes, ["0101234567"]);
    assert.deepEqual(buyerOnlyHigh.extracted.tax_codes, []);
    assert.equal(buyerOnlyHigh.invoice_results[0].tax_code, null);

    const buyerOnlyLow = await auditEmailCompliance(
      { subject: "Đề nghị thanh toán", body: "MST bên mua: 0101234567, thanh toán 3.000.000 VNĐ." },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(buyerOnlyLow.overall_verdict, "WARN");
    assert.equal(buyerOnlyLow.invoice_results[0].tax_code, null);

    // Regression (P1): invoice email with neither MST nor amount returns WARN (never ALLOW)
    const bareInvoiceAudit = await auditEmailCompliance(
      { subject: "Hóa đơn GTGT", body: "Vui lòng thanh toán theo file đính kèm." },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(bareInvoiceAudit.overall_verdict, "WARN");
    assert.equal(bareInvoiceAudit.invoice_results[0].tax_code, null);

    // Regression (P1): repeated buyer MST still triggers missing-supplier HOLD at >= 5M VND
    const repeatedBuyerAudit = await auditEmailCompliance(
      {
        subject: "Hóa đơn",
        body: "Bên mua: Công ty A\nMST: 0101234567\nXuất hóa đơn theo MST: 0101234567, thanh toán 12.000.000 VNĐ.",
      },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(repeatedBuyerAudit.overall_verdict, "HOLD");
    assert.deepEqual(repeatedBuyerAudit.extracted.tax_codes, []);

    // Regression (P1): `Tên công ty:` & `Địa chỉ/Address:` stay inside buyer block (HOLD >= 5M, WARN < 5M)
    const buyerNameSubfieldsHigh = await auditEmailCompliance(
      {
        subject: "Hóa đơn",
        body: "Bên mua:\nTên công ty: Công ty A\nĐịa chỉ/Address: Hà Nội\nMST: 0101234567\nThanh toán 12.000.000 VNĐ.",
      },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(buyerNameSubfieldsHigh.overall_verdict, "HOLD");
    assert.deepEqual(buyerNameSubfieldsHigh.extracted.tax_codes, []);

    const buyerNameSubfieldsLow = await auditEmailCompliance(
      {
        subject: "Hóa đơn",
        body: "Bên mua:\nTên công ty: Công ty A\nMST: 0101234567\nThanh toán 3.000.000 VNĐ.",
      },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(buyerNameSubfieldsLow.overall_verdict, "WARN");
    assert.deepEqual(buyerNameSubfieldsLow.extracted.tax_codes, []);

    // Regression (P1/P2): prose line after `Khách hàng:` ends buyer block, `AUD`, unit-note `(triệu đồng)`, `6,500k VND`, and `Đông Các`/`đôi giày` no false FX
    const proseAfterBuyer = await auditEmailCompliance(
      {
        subject: "Hợp đồng",
        body: "Khách hàng: Công ty ABC\nCông ty chúng tôi (MST: 0309998888-001) gửi hợp đồng.",
      },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(proseAfterBuyer.overall_verdict, "HOLD");
    assert.deepEqual(proseAfterBuyer.extracted.tax_codes, ["0309998888-001"]);

    const audAudit = await auditEmailCompliance(
      { subject: "Invoice", body: "MST: 0101234567. Invoice total: 12,000 AUD." },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(audAudit.overall_verdict, "WARN");
    assert.deepEqual(audAudit.extracted.invoice_amounts_vnd, []);
    assert.ok(audAudit.foreign_currency_warning?.en);

    const unitNoteAudit = await auditEmailCompliance(
      { subject: "Hóa đơn", body: "MST: 0101234567. Số tiền (triệu đồng): 12.500. Tổng tiền: 6,500k VND." },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(unitNoteAudit.overall_verdict, "WARN");
    assert.ok(unitNoteAudit.extracted.invoice_amounts_vnd.includes(12_500_000_000));
    assert.ok(unitNoteAudit.extracted.invoice_amounts_vnd.includes(6_500_000));

    const noFalseFxAddress = await auditEmailCompliance(
      { subject: "Giao hàng", body: "MST: 0101234567. Địa chỉ: Số 68 Đông Các, Hà Nội — 10 đôi giày, giá 2.000.000 VNĐ." },
      { offline: true, asOfDate: "2026-02-01", invoiceDate: "2026-02-01" }
    );
    assert.equal(noFalseFxAddress.overall_verdict, "ALLOW");
    assert.equal(noFalseFxAddress.foreign_currency_warning, null);

    // Regression (P1/P2): grouped decimal totals (`6.500.000,00`, `6,500,000.00`), `US$12,000` / `USD12,000`, `MST là ...`, and street address after MST
    const groupedDecAudit = await auditEmailCompliance(
      {
        subject: "Hóa đơn",
        body: "MST: 0101234567 - 123 Nguyễn Trãi, Hà Nội. Phí giao hàng 200.000 VNĐ. Tổng cộng: 6.500.000,00.",
      },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.deepEqual(groupedDecAudit.extracted.tax_codes, ["0101234567"]);
    assert.equal(groupedDecAudit.overall_verdict, "WARN");
    assert.equal(groupedDecAudit.invoice_results[0].cashless_gate.invoice_amount_vnd, 6_500_000);

    const enGroupedDecAudit = await auditEmailCompliance(
      {
        subject: "Invoice",
        body: "Tax code is 0101234567. Delivery 200,000 VND. Invoice total: 6,500,000.00.",
      },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.deepEqual(enGroupedDecAudit.extracted.tax_codes, ["0101234567"]);
    assert.equal(enGroupedDecAudit.overall_verdict, "WARN");
    assert.equal(enGroupedDecAudit.invoice_results[0].cashless_gate.invoice_amount_vnd, 6_500_000);

    const usDollarPrefixAudit = await auditEmailCompliance(
      {
        subject: "Contract",
        body: "Mã số thuế là 0101234567. Contract value US$12,000 and USD12,000, phí chuyển khoản 500.000 VNĐ.",
      },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.deepEqual(usDollarPrefixAudit.extracted.tax_codes, ["0101234567"]);
    assert.equal(usDollarPrefixAudit.overall_verdict, "WARN");
    assert.ok(usDollarPrefixAudit.foreign_currency_warning?.en);

    // Regression (P1): mixed foreign-currency contract (12,000 USD) + small 500k VND fee raises WARN (never ALLOW)
    const mixedCurrencyAudit = await auditEmailCompliance(
      {
        subject: "Hợp đồng",
        body: "MST: 0101234567. Giá trị hợp đồng 12,000 USD, phí chuyển khoản 500.000 VNĐ.",
      },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(mixedCurrencyAudit.overall_verdict, "WARN");
    assert.ok(mixedCurrencyAudit.foreign_currency_warning?.en);

    // Regression (P2): future-effective decree before 2025-07-01 shows NOT EFFECTIVE (not EXPIRED) while staying HOLD
    const futureDecree = await auditEmailCompliance(
      { subject: "Check", body: "Nghị định 168/2025/NĐ-CP" },
      { offline: true, asOfDate: "2025-06-30" }
    );
    assert.equal(futureDecree.overall_verdict, "HOLD");
    assert.equal(futureDecree.citation_results[0].label, "NOT EFFECTIVE");

    // Regression (P1): `2 triệu USD` is NOT misread as 2M VND -> unknown_amount WARN
    const twoMilUsdAudit = await auditEmailCompliance(
      { subject: "Hợp đồng", body: "MST: 0101234567, thanh toán hợp đồng 2 triệu USD." },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(twoMilUsdAudit.overall_verdict, "WARN");
    assert.deepEqual(twoMilUsdAudit.extracted.invoice_amounts_vnd, []);

    // Regression (P1): `BÊN A (BÊN MUA):` buyer-only contract yields HOLD >= 5M and WARN < 5M; `Bên B:` vendor yields HOLD
    const benABuyerHigh = await auditEmailCompliance(
      { subject: "Hợp đồng", body: "BÊN A (BÊN MUA): Công ty A\nMST: 0101234567\nThanh toán 12.000.000 VNĐ." },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(benABuyerHigh.overall_verdict, "HOLD");
    assert.deepEqual(benABuyerHigh.extracted.buyer_tax_codes, ["0101234567"]);
    assert.deepEqual(benABuyerHigh.extracted.tax_codes, []);

    const benABuyerLow = await auditEmailCompliance(
      { subject: "Hợp đồng", body: "BÊN A (BÊN MUA): Công ty A\nMST: 0101234567\nThanh toán 3.000.000 VNĐ." },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(benABuyerLow.overall_verdict, "WARN");
    assert.deepEqual(benABuyerLow.extracted.tax_codes, []);

    const benBPartyAudit = await auditEmailCompliance(
      { subject: "Hợp đồng", body: "Bên mua: Công ty A\nMST: 0101234567\nBên B: Công ty B\nMST: 0309998888" },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(benBPartyAudit.overall_verdict, "HOLD");
    assert.equal(benBPartyAudit.supplier_results[0].tax_code, "0309998888");

    // Regression (P1/P2): inline/colonless seller triggers HOLD on adverse MST & multi-FTA builds both C/O reminders
    const inlineSellerAudit = await auditEmailCompliance(
      {
        subject: "Hợp đồng",
        body: "Bên mua: Công ty A - MST 0101234567; Bên bán: Công ty B - MST 0309998888. HS 8517 13 00 theo EVFTA và ATIGA.",
      },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(inlineSellerAudit.overall_verdict, "HOLD");
    assert.equal(inlineSellerAudit.supplier_results[0].tax_code, "0309998888");
    assert.deepEqual(
      inlineSellerAudit.hs_results[0].co_reminders.map((r) => r.regime),
      ["EVFTA", "ATIGA"]
    );

    // Regression (P1): foreign-currency USD total must NOT be misread as VND
    const usdAudit = await auditEmailCompliance(
      { subject: "Invoice", body: "MST: 0101234567. Invoice total: 12,000.00 USD." },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.deepEqual(usdAudit.extracted.invoice_amounts_vnd, []);
    assert.equal(usdAudit.overall_verdict, "WARN");
    assert.equal(usdAudit.invoice_results[0].cashless_gate.cashless_proof_required, "unknown_amount");

    // Regression (P1): same_day_total_vnd alone triggers invoice gate (with & without MST)
    const sameDayWithMst = await auditEmailCompliance(
      { subject: "Giao hàng", body: "MST: 0101234567 giao hàng" },
      { offline: true, asOfDate: "2026-02-01", sameDayTotalVnd: 20_000_000 }
    );
    assert.equal(sameDayWithMst.overall_verdict, "WARN");
    assert.equal(sameDayWithMst.invoice_results[0].cashless_gate.cashless_proof_required, "mandatory");

    const sameDayNoMst = await auditEmailCompliance(
      { subject: "Giao hàng", body: "Giao hàng đợt 2" },
      { offline: true, asOfDate: "2026-02-01", sameDayTotalVnd: 20_000_000 }
    );
    assert.equal(sameDayNoMst.overall_verdict, "HOLD");
    assert.equal(sameDayNoMst.invoice_results[0].tax_code, null);

    // Regression (P1): null applicable_regime in 2026 fails closed to HOLD (Gate 4 check)
    const nullRegime2026 = evaluateInvoiceCashlessGate(
      { temporal_verdict: "no_notice_recorded_verify_directly", applicable_regime: null },
      { invoiceDate: "2026-02-01", invoiceAmountVnd: 1_000_000 }
    );
    assert.equal(nullRegime2026.decision, "HOLD");
    assert.equal(nullRegime2026.automated_tax_advice_blocked, true);

    // Regression: unknown_amount on clean MST returns WARN (never ALLOW without evaluating 5M VND gate)
    const unknownAmtGate = evaluateInvoiceCashlessGate(
      { temporal_verdict: "no_notice_recorded_verify_directly", applicable_regime: { gate4_approved: true, cashless_threshold_vnd: 5_000_000 } },
      { invoiceDate: "2026-02-01" }
    );
    assert.equal(unknownAmtGate.decision, "WARN");
    assert.equal(unknownAmtGate.cashless_gate.cashless_proof_required, "unknown_amount");

    // Fail-closed malformed classifier inputs + unknown URI + not_yet_effective URI
    assert.equal(classifyCitationVerification(null).decision, "HOLD");
    assert.equal(classifyEffectivenessStatus(null).decision, "HOLD");
    assert.equal(
      classifyEffectivenessStatus({ effectiveness_status: "not_yet_effective" }).decision,
      "HOLD"
    );
    assert.equal(classifyProcedureDrift(null).decision, "HOLD");
    // Missing drift_severity with drift_alert: true fails closed to HOLD
    assert.equal(
      classifyProcedureDrift({
        procedure_code: "2.002043",
        legal_bases: [{ doc_number: "01/2021/NĐ-CP", drift_alert: true, effectiveness_status: "expired" }],
      }).decision,
      "HOLD"
    );
    assert.equal(
      classifyProcedureDrift({
        procedure_code: "2.002043",
        legal_bases: [{ doc_number: "01/2021/NĐ-CP", drift_alert: true }],
      }).decision,
      "HOLD"
    );
    assert.equal(classifyVendorRisk(null).decision, "HOLD");

    const unknownUriAudit = await auditEmailCompliance(
      { subject: "Check", body: "Tham chiếu vn/nd/2024/999-2024-nd-cp" },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(unknownUriAudit.overall_verdict, "HOLD");
    assert.equal(unknownUriAudit.uri_results[0].effectiveness_status, "unknown");

    // Partial TLS config throws explicitly instead of silently falling back to HTTP
    assert.throws(() => createBffServer({ offline: true, tlsCert: "/tmp/only-cert.pem" }), /BFF_TLS_CERT/);
  });
});

describe("examples/outlook-addin — Hardened BFF Loopback & Live-Mock E2E", () => {
  it("serves static taskpane assets with strict CSP, handles offline API routes, CORS, 405, 413, and dos_sk_ rejection", async () => {
    const server = createBffServer({
      offline: true,
      allowedOrigins: ["https://outlook.office.com", "https://localhost:3443"],
      maxBodyBytes: 4096,
    });
    const baseUrl = await listenEphemeral(server);

    try {
      // 1. Static asset + strict CSP
      const htmlResp = await fetch(`${baseUrl}/taskpane.html`);
      assert.equal(htmlResp.status, 200);
      assert.equal(htmlResp.headers.get("content-security-policy"), STRICT_CSP_HEADER);
      assert.equal(htmlResp.headers.get("x-content-type-options"), "nosniff");
      assert.equal(htmlResp.headers.get("referrer-policy"), "no-referrer");
      const htmlBody = await htmlResp.text();
      assert.ok(htmlBody.includes("Luat.app"));

      // 405 on static asset POST
      const badMethodStatic = await fetch(`${baseUrl}/taskpane.html`, { method: "POST" });
      assert.equal(badMethodStatic.status, 405);
      assert.equal(badMethodStatic.headers.get("allow"), "GET, HEAD");

      // 2. Healthz + API CSP + no-store
      const healthResp = await fetch(`${baseUrl}/api/healthz`, {
        headers: { Origin: "https://outlook.office.com" },
      });
      assert.equal(healthResp.status, 200);
      assert.equal(healthResp.headers.get("content-security-policy"), API_CSP_HEADER);
      assert.equal(healthResp.headers.get("cache-control"), "no-store");
      assert.equal(healthResp.headers.get("x-frame-options"), "DENY");
      assert.equal(healthResp.headers.get("access-control-allow-origin"), "https://outlook.office.com");
      assert.equal(healthResp.headers.get("vary"), "Origin");
      const healthData = await healthResp.json();
      assert.equal(healthData.mode, "offline");
      assert.equal(healthData.version, "0.56.0");
      assert.equal(healthData.disclaimer.en, BILINGUAL_DISCLAIMER.en);

      // Unlisted CORS origin receives no Access-Control-Allow-Origin on GET, and 403 on cross-origin POST
      const unlistedCors = await fetch(`${baseUrl}/api/healthz`, {
        headers: { Origin: "https://attacker.example.com" },
      });
      assert.equal(unlistedCors.headers.get("access-control-allow-origin"), null);

      const csrfBlockedPost = await fetch(`${baseUrl}/api/outlook/audit-email`, {
        method: "POST",
        headers: { Origin: "https://attacker.example.com", "Content-Type": "application/json" },
        body: JSON.stringify({ subject: "CSRF", body: "Luật 59/2020/QH14" }),
      });
      assert.equal(csrfBlockedPost.status, 403);
      assert.equal((await csrfBlockedPost.json()).code, "FORBIDDEN_ORIGIN");

      const textPlainBlockedPost = await fetch(`${baseUrl}/api/outlook/audit-email`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ subject: "NoPreflight", body: "Luật 59/2020/QH14" }),
      });
      assert.equal(textPlainBlockedPost.status, 415);
      assert.equal((await textPlainBlockedPost.json()).code, "UNSUPPORTED_MEDIA_TYPE");

      // DNS-rebinding Host header rejected on GET /api/outlook/*
      const hostileHostRes = await new Promise((resolveHost, rejectHost) => {
        const parsed = new URL(`${baseUrl}/api/outlook/procedures/1.001193`);
        const req = http.request(
          {
            hostname: parsed.hostname,
            port: parsed.port,
            path: parsed.pathname,
            method: "GET",
            headers: { Host: "evil-rebind.example.com" },
          },
          (res) => {
            let body = "";
            res.on("data", (d) => { body += d; });
            res.on("end", () => resolveHost({ status: res.statusCode, json: JSON.parse(body) }));
          }
        );
        req.on("error", rejectHost);
        req.end();
      });
      assert.equal(hostileHostRes.status, 403);
      assert.equal(hostileHostRes.json.code, "FORBIDDEN_HOST");

      // OPTIONS preflight
      const preflight = await fetch(`${baseUrl}/api/outlook/audit-email`, {
        method: "OPTIONS",
        headers: { Origin: "https://localhost:3443" },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get("access-control-allow-origin"), "https://localhost:3443");

      // 3. Pre-HTTP dos_sk_ rejection (header, query, and JSON body)
      const keyInHeader = await fetch(`${baseUrl}/api/outlook/audit-email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer dos_sk_forbidden_client_key",
        },
        body: JSON.stringify({ subject: "Test", body: "Luật 59/2020/QH14" }),
      });
      assert.equal(keyInHeader.status, 400);
      assert.equal((await keyInHeader.json()).code, "CLIENT_API_KEY_FORBIDDEN");

      const keyInBody = await fetch(`${baseUrl}/api/outlook/audit-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: "Test", body: "Key %64os_sk_leaked_in_email" }),
      });
      assert.equal(keyInBody.status, 400);
      assert.equal((await keyInBody.json()).code, "CLIENT_API_KEY_FORBIDDEN");

      // 4. Payload size cap (413) — Content-Length AND Transfer-Encoding: chunked
      const oversized = await fetch(`${baseUrl}/api/outlook/audit-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: "Big", body: "A".repeat(6000) }),
      });
      assert.equal(oversized.status, 413);
      assert.equal((await oversized.json()).code, "PAYLOAD_TOO_LARGE");

      // Chunked upload without Content-Length cleanly returns 413 (no ECONNRESET)
      const chunkedStatus = await new Promise((resolveStatus, rejectStatus) => {
        const parsed = new URL(`${baseUrl}/api/outlook/audit-email`);
        const req = http.request(
          {
            hostname: parsed.hostname,
            port: parsed.port,
            path: parsed.pathname,
            method: "POST",
            headers: { "Content-Type": "application/json", "Transfer-Encoding": "chunked" },
          },
          (res) => {
            let body = "";
            res.on("data", (d) => { body += d; });
            res.on("end", () => resolveStatus({ status: res.statusCode, json: JSON.parse(body) }));
          }
        );
        req.on("error", rejectStatus);
        req.write('{"subject":"Chunked","body":"');
        req.write("B".repeat(5000));
        req.end('"}');
      });
      assert.equal(chunkedStatus.status, 413);
      assert.equal(chunkedStatus.json.code, "PAYLOAD_TOO_LARGE");

      // 4b. Deeply nested JSON (P0 DoS regression) -> 400 JSON_TOO_DEEP, server stays alive
      const deepJson = `{"a":${"[".repeat(500)}1${"]".repeat(500)}}`;
      const deepResp = await fetch(`${baseUrl}/api/outlook/audit-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: deepJson,
      });
      assert.equal(deepResp.status, 400);
      assert.equal((await deepResp.json()).code, "JSON_TOO_DEEP");

      // Served PNG icon asset from manifest.xml with cross-origin CORP for Outlook Web
      const iconResp = await fetch(`${baseUrl}/icons/icon-32.png`);
      assert.equal(iconResp.status, 200);
      assert.equal(iconResp.headers.get("content-type"), "image/png");
      assert.equal(iconResp.headers.get("cross-origin-resource-policy"), "cross-origin");

      // 5. Audit email endpoint (HOLD, WARN, ALLOW)
      const auditResp = await fetch(`${baseUrl}/api/outlook/audit-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...SAMPLE_EMAILS.hold_superseded_vendor,
          as_of_date: "2025-07-01",
        }),
      });
      assert.equal(auditResp.status, 200);
      const auditJson = await auditResp.json();
      assert.equal(auditJson.overall_verdict, "HOLD");
      assert.equal(auditJson.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

      // 6. Direct invoice-check, procedure, and HS endpoints
      const invResp = await fetch(`${baseUrl}/api/outlook/invoice-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tax_code: "0101234567",
          invoice_date: "2026-01-15",
          invoice_amount_vnd: 6_500_000,
        }),
      });
      assert.equal(invResp.status, 200);
      const invJson = await invResp.json();
      assert.equal(invJson.decision, "WARN");
      assert.equal(invJson.cashless_gate.threshold_vnd, 5_000_000);

      const procResp = await fetch(`${baseUrl}/api/outlook/procedures/2.002043?as_of_date=2025-07-01`);
      assert.equal(procResp.status, 200);
      const procJson = await procResp.json();
      assert.equal(procJson.data.has_drift_alert, true);
      assert.equal(procJson.data.decision, "HOLD");

      const hsResp = await fetch(`${baseUrl}/api/outlook/hs-codes/85171300?regime=EVFTA`);
      assert.equal(hsResp.status, 200);
      const hsJson = await hsResp.json();
      assert.equal(hsJson.data.code_formatted, "8517.13.00");
      assert.equal(hsJson.data.best_fta.regime, "EVFTA");
    } finally {
      await closeServer(server);
    }
  });

  it("blocks 3xx redirects, enforces optional BFF_SESSION_TOKEN, and redacts server DOS_API_KEY in live mode", async () => {
    const serverSecret = "dos_sk_mock_server_only_secret_98765";
    const upstreamSeenAuth = [];

    const mockUpstream = http.createServer((req, res) => {
      upstreamSeenAuth.push(req.headers.authorization || "");
      if (req.url?.includes("/procedures/2.002043")) {
        res.writeHead(302, { Location: "https://evil.example/steal" });
        res.end();
        return;
      }
      if (req.url?.includes("/hs-codes/09012110")) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: {
              code: "INTERNAL",
              message: `Upstream failed with key ${serverSecret}`,
            },
          })
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          procedure_code: "1.001193",
          name: "Đăng ký thuế lần đầu",
          has_drift_alert: false,
          legal_basis_count: 1,
          linked_legal_basis_count: 1,
          source_url: "https://dichvucong.gov.vn/p/home?ma_thu_tuc=1.001193",
          legal_bases: [],
        })
      );
    });

    const upstreamUrl = await listenEphemeral(mockUpstream);

    // Rejects dos_sk_ used as BFF_SESSION_TOKEN
    assert.throws(() =>
      createBffServer({
        offline: false,
        apiKey: serverSecret,
        bffSessionToken: "dos_sk_bad_session",
        dosLawBaseUrl: `${upstreamUrl}/v1/law`,
        allowLoopback: true,
      })
    );

    const bffServer = createBffServer({
      offline: false,
      apiKey: serverSecret,
      bffSessionToken: "session_outlook_valid_token",
      dosLawBaseUrl: `${upstreamUrl}/v1/law`,
      allowLoopback: true,
    });
    const bffUrl = await listenEphemeral(bffServer);

    try {
      // Missing session token -> 401
      const unauth = await fetch(`${bffUrl}/api/outlook/procedures/1.001193`);
      assert.equal(unauth.status, 401);

      // HttpOnly cookie session exchange (`POST /api/outlook/session`) -> authenticated access -> logout
      const sessResp = await fetch(`${bffUrl}/api/outlook/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-Proto": "https" },
        body: JSON.stringify({ session_token: "session_outlook_valid_token" }),
      });
      assert.equal(sessResp.status, 200);
      const setCookie = sessResp.headers.get("set-cookie") || "";
      assert.ok(setCookie.includes("dos_bff_session="), "Expected HttpOnly session cookie");
      assert.ok(setCookie.includes("HttpOnly"));
      assert.ok(setCookie.includes("Partitioned"), "HTTPS cookie must include CHIPS Partitioned attribute");
      assert.ok(setCookie.includes("Path=/api;"), "Cookie path must cover /api/healthz and /api/outlook/*");
      const cookiePair = setCookie.split(";")[0];

      const healthWithCookie = await fetch(`${bffUrl}/api/healthz`, {
        headers: { Cookie: cookiePair },
      });
      const healthCookieJson = await healthWithCookie.json();
      assert.equal(healthCookieJson.session_required, true);
      assert.equal(healthCookieJson.session_authenticated, true);

      const cookieAuthResp = await fetch(`${bffUrl}/api/outlook/procedures/1.001193`, {
        headers: { Cookie: cookiePair },
      });
      assert.equal(cookieAuthResp.status, 200);

      const logoutBadOrigin = await fetch(`${bffUrl}/api/outlook/logout`, {
        method: "POST",
        headers: { Origin: "https://attacker.example.com" },
      });
      assert.equal(logoutBadOrigin.status, 403);

      const logoutResp = await fetch(`${bffUrl}/api/outlook/logout`, { method: "POST" });
      assert.equal(logoutResp.status, 200);
      assert.ok((logoutResp.headers.get("set-cookie") || "").includes("Max-Age=0"));
      assert.equal(logoutResp.headers.get("clear-site-data"), null);

      // Valid Bearer session token -> 200 and server attaches DOS_API_KEY
      const okResp = await fetch(`${bffUrl}/api/outlook/procedures/1.001193`, {
        headers: { Authorization: "Bearer session_outlook_valid_token" },
      });
      assert.equal(okResp.status, 200);
      assert.equal(upstreamSeenAuth[0], `Bearer ${serverSecret}`);

      // Redirect blocked fail-closed (502 UPSTREAM_REDIRECT_BLOCKED)
      const redirectResp = await fetch(`${bffUrl}/api/outlook/procedures/2.002043`, {
        headers: { Authorization: "Bearer session_outlook_valid_token" },
      });
      assert.equal(redirectResp.status, 502);
      const redirectJson = await redirectResp.json();
      assert.equal(redirectJson.code, "UPSTREAM_REDIRECT_BLOCKED");

      // Upstream error echoing serverSecret is deeply redacted
      const leakResp = await fetch(`${bffUrl}/api/outlook/hs-codes/09012110`, {
        headers: { Authorization: "Bearer session_outlook_valid_token" },
      });
      assert.equal(leakResp.status, 502);
      const leakText = await leakResp.text();
      assert.ok(!leakText.includes(serverSecret), "Server DOS_API_KEY must never leak to client");

      // Direct fetchJsonStrict redirect block check
      await assert.rejects(
        () =>
          fetchJsonStrict(`${upstreamUrl}/v1/law/procedures/2.002043`, {
            allowLoopback: true,
          }),
        (err) => err?.code === "UPSTREAM_REDIRECT_BLOCKED"
      );

      // Overall audit deadline fails closed to HOLD
      const slowReport = await auditEmailCompliance(
        { subject: "Slow", body: "Luật 59/2020/QH14" },
        {
          offline: false,
          apiKey: serverSecret,
          baseUrl: `${upstreamUrl}/v1/law`,
          allowLoopback: true,
          totalTimeoutMs: 25,
          fetchImpl: () => new Promise(() => {}),
        }
      );
      assert.equal(slowReport.overall_verdict, "HOLD");
      assert.ok(slowReport.errors.some((e) => e.message.includes("deadline")));
    } finally {
      await closeServer(bffServer);
      await closeServer(mockUpstream);
    }
  });

  it("extracts expanded total labels, ₫ prefix, unclassified grouped fallback, HKD tax code immunity, O(n) digit scan, and amended citation WARN", async () => {
    // 1. Expanded total labels + là/is connector + ₫ prefix paired with small 200,000 VND fee
    const totalCases = [
      "MST: 0101234567. Giá trị hóa đơn: 12.000.000. Phí giao hàng 200.000 VNĐ.",
      "MST: 0101234567. Total: 12,000,000. Delivery fee 200,000 VND.",
      "MST: 0101234567. Total amount: 12,000,000. Delivery fee 200,000 VND.",
      "MST: 0101234567. Grand total: 12,000,000. Delivery fee 200,000 VND.",
      "MST: 0101234567. Tổng cộng là 12.000.000. Phí giao hàng 200.000 VNĐ.",
      "MST: 0101234567. Total is 12,000,000. Delivery fee 200,000 VND.",
      "MST: 0101234567. Invoice ₫12,000,000. Phí giao hàng 200.000 VNĐ.",
    ];
    for (const body of totalCases) {
      const ext = extractEmailEntities({ subject: "Invoice", body });
      assert.equal(ext.maxInvoiceAmountVnd, 12_000_000, `Expected 12,000,000 from: ${body}`);
      const audit = await auditEmailCompliance(
        { subject: "Invoice", body },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN", `Expected mandatory cashless WARN for: ${body}`);
      assert.equal(audit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    }

    // 2. Fail-closed unclassified grouped number fallback in invoice context
    const unlabeledBody =
      "Hóa đơn MST: 0101234567. Khoản đối chiếu đợt 1 ~ 12.000.000. Phí giao hàng 200.000 VNĐ.";
    const unlabeledExt = extractEmailEntities({ subject: "Hóa đơn", body: unlabeledBody });
    assert.equal(unlabeledExt.maxInvoiceAmountVnd, 200_000);
    assert.equal(unlabeledExt.maxUnclassifiedGroupedAmountVnd, 12_000_000);
    const unlabeledAudit = await auditEmailCompliance(
      { subject: "Hóa đơn", body: unlabeledBody },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(unlabeledAudit.overall_verdict, "WARN");
    assert.equal(unlabeledAudit.unclassified_amount_warning?.amount_vnd, 12_000_000);

    // 3. Vietnamese HKD ("hộ kinh doanh") tax label must NOT trigger Hong Kong Dollar FX warning
    const hkdTaxBody = "MST HKD 001090012345, giá 3.000.000 VNĐ";
    const hkdTaxExt = extractEmailEntities({ subject: "Báo giá", body: hkdTaxBody });
    assert.deepEqual(hkdTaxExt.taxCodes, ["001090012345"]);
    assert.equal(hkdTaxExt.hasForeignCurrencyAmount, false);
    const hkdTaxAudit = await auditEmailCompliance(
      { subject: "Báo giá", body: hkdTaxBody },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(hkdTaxAudit.foreign_currency_warning, null);
    assert.equal(hkdTaxAudit.overall_verdict, "ALLOW");

    // Genuine Hong Kong dollar amounts still trigger FX warning
    assert.equal(
      extractEmailEntities({ subject: "Invoice", body: "Payment HKD 12,000 due Friday." })
        .hasForeignCurrencyAmount,
      true
    );
    assert.equal(
      extractEmailEntities({ subject: "Invoice", body: "Payment HK$ 5,000 due Friday." })
        .hasForeignCurrencyAmount,
      true
    );

    // 4. Strictly linear-time O(n) timing regression on 30,000-char repeated `111 ` digit groups
    const craftedBody = "111 ".repeat(7500);
    const t0 = performance.now();
    const craftedExt = extractEmailEntities({ subject: "Stress", body: craftedBody });
    const elapsedMs = performance.now() - t0;
    assert.equal(craftedExt.invoiceAmountsVnd.length, 0);
    assert.ok(elapsedMs < 250, `Expected linear-time extraction (< 250ms), took ${elapsedMs.toFixed(1)}ms`);

    // 5. Amended operative evidence in classifyCitationVerification returns WARN / AMENDED
    const amendedCitation = classifyCitationVerification(
      {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: {
          confidence: "high",
          evidence: [
            {
              doc_number: "59/2020/QH14",
              effectiveness_at_date: "amended",
              node_uri: "/vn/act/2020/59-2020-qh14",
              official_url: "https://luat.dos.ai/uri/vn/act/2020/59-2020-qh14",
            },
          ],
        },
      },
      { citedDocNumber: "59/2020/QH14" }
    );
    assert.equal(amendedCitation.decision, "WARN");
    assert.equal(amendedCitation.label, "AMENDED");
    assert.equal(amendedCitation.effectiveness_at_date, "amended");

    // 6. Thousand-unit totals (comma-grouped & numeric `1.000 đồng` / `1.000đ` unit notes) trigger mandatory cashless WARN
    const thousandCases = [
      { body: "MST: 0101234567. Số tiền (nghìn đồng): 6,500", expected: 6_500_000 },
      { body: "MST: 0101234567. Total amount (thousand VND): 12,500", expected: 12_500_000 },
      { body: "MST: 0101234567. Số tiền (1.000 đồng): 6.500", expected: 6_500_000 },
      { body: "MST: 0101234567. Số tiền (1.000đ): 6.500", expected: 6_500_000 },
      { body: "MST: 0101234567. Total (1,000 VND): 12,500", expected: 12_500_000 },
    ];
    for (const { body, expected } of thousandCases) {
      const ext = extractEmailEntities({ subject: "Invoice", body });
      assert.equal(ext.maxInvoiceAmountVnd, expected, `Expected ${expected} from: ${body}`);
      const audit = await auditEmailCompliance(
        { subject: "Invoice", body },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN", `Expected mandatory cashless WARN for: ${body}`);
      assert.equal(audit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    }

    // 7. normalizeHsTariffDetail resolves non-FTA regimes (MFN, VAT) from rates without false requested_regime_missing
    const hsSummaryMfn = normalizeHsTariffDetail(
      {
        code: "85171300",
        code_formatted: "8517.13.00",
        description_vi: "Điện thoại thông minh",
        description_en: "Smartphones",
        mfn_rate_pct: 0,
        rates: [
          { regime: "MFN", rate_pct: 0 },
          { regime: "VAT", rate_pct: 10 },
          { regime: "EVFTA", rate_pct: 0, co_form: "REX" },
        ],
      },
      "MFN"
    );
    assert.equal(hsSummaryMfn.requested_regime, "MFN");
    assert.equal(hsSummaryMfn.requested_regime_missing, false);
    assert.equal(hsSummaryMfn.requested_rate?.rate_pct, 0);
    assert.deepEqual(hsSummaryMfn.co_reminders, []);
    assert.equal(hsSummaryMfn.co_reminder, null);

    // 8. classifyCitationVerification derives replaced_by from OpenAPI v1 related_modifications[]
    const liveShapeReplaced = classifyCitationVerification(
      {
        verdict: "expired",
        citation_exists: true,
        effective_on_date: false,
        evidence_pack: {
          confidence: "high",
          evidence: [
            {
              doc_number: "01/2021/NĐ-CP",
              effectiveness_at_date: "expired",
              node_uri: "/vn/decree/2021/01-2021-nd-cp",
              official_url: "https://luat.dos.ai/uri/vn/decree/2021/01-2021-nd-cp",
              related_modifications: [
                {
                  relation_type: "replaced_by",
                  target_doc: "168/2025/NĐ-CP",
                  target_uri: "/vn/decree/2025/168-2025-nd-cp",
                  effective_from: "2025-07-01",
                },
              ],
            },
          ],
        },
      },
      { citedDocNumber: "01/2021/NĐ-CP" }
    );
    assert.equal(liveShapeReplaced.decision, "HOLD");
    assert.equal(liveShapeReplaced.label, "EXPIRED");
    assert.equal(liveShapeReplaced.replaced_by, "168/2025/NĐ-CP (2025-07-01)");

    // 8b. Outgoing replaces/repeals on an operative decree must NOT populate replaced_by
    const liveShapeOutgoing = classifyCitationVerification(
      {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: {
          confidence: "high",
          evidence: [
            {
              doc_number: "168/2025/NĐ-CP",
              effectiveness_at_date: "effective",
              node_uri: "/vn/decree/2025/168-2025-nd-cp",
              official_url: "https://luat.dos.ai/uri/vn/decree/2025/168-2025-nd-cp",
              related_modifications: [
                {
                  relation_type: "replaces",
                  target_doc: "01/2021/NĐ-CP",
                  effective_from: "2025-07-01",
                },
                {
                  relation_type: "repeals",
                  target_doc: "01/2021/NĐ-CP",
                  effective_from: "2025-07-01",
                },
              ],
            },
          ],
        },
      },
      { citedDocNumber: "168/2025/NĐ-CP" }
    );
    assert.equal(liveShapeOutgoing.decision, "ALLOW");
    assert.equal(liveShapeOutgoing.replaced_by, null);

    // 9. Foreign-currency totals with currency in label `(USD): 12,000.00` or `USD: 12,000` trigger FX WARN
    for (const fxBody of [
      "MST: 0101234567. Giá trị hợp đồng (USD): 12,000.00. Phí chuyển khoản 500.000 VNĐ.",
      "MST: 0101234567. USD: 12,000. Phí chuyển khoản 500.000 VNĐ.",
    ]) {
      const fxExt = extractEmailEntities({ subject: "Invoice", body: fxBody });
      assert.equal(fxExt.hasForeignCurrencyAmount, true, `Expected FX detection for: ${fxBody}`);
      const fxAudit = await auditEmailCompliance(
        { subject: "Invoice", body: fxBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(fxAudit.overall_verdict, "WARN", `Expected FX WARN for: ${fxBody}`);
      assert.ok(fxAudit.foreign_currency_warning);
    }

    // 10. Vietnamese scaled amounts with both thousands dot & decimal comma (`1.250,5 triệu`, `1.250,5 tỷ`, `(triệu đồng): 1.250,5`)
    const vnMixedBody = "MST: 0101234567. Giá trị hợp đồng: 1.250,5 triệu đồng. Phí 500.000 VNĐ.";
    const vnMixedExt = extractEmailEntities({ subject: "Hợp đồng", body: vnMixedBody });
    assert.equal(vnMixedExt.maxInvoiceAmountVnd, 1_250_500_000);
    const vnMixedAudit = await auditEmailCompliance(
      { subject: "Hợp đồng", body: vnMixedBody },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(vnMixedAudit.overall_verdict, "WARN");
    assert.equal(vnMixedAudit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    assert.equal(
      extractEmailEntities({ subject: "Tỷ", body: "Tổng giá trị 1.250,5 tỷ đồng" }).maxInvoiceAmountVnd,
      1_250_500_000_000
    );
    assert.equal(
      extractEmailEntities({ subject: "Triệu", body: "Số tiền (triệu đồng): 1.250,5" }).maxInvoiceAmountVnd,
      1_250_500_000
    );

    // 11. VND bank account numbers must NOT be misread as invoice amounts
    const bankAccBody =
      "MST: 0101234567. Số tài khoản (VND): 19036812345678. Giá trị hóa đơn: 2.000.000 VNĐ.";
    const bankAccExt = extractEmailEntities({ subject: "Thanh toán", body: bankAccBody });
    assert.equal(bankAccExt.maxInvoiceAmountVnd, 2_000_000);
    assert.ok(!bankAccExt.invoiceAmountsVnd.includes(19036812345678));
    const bankAccAudit = await auditEmailCompliance(
      { subject: "Thanh toán", body: bankAccBody },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(bankAccAudit.overall_verdict, "ALLOW");
    assert.deepEqual(
      extractEmailEntities({ subject: "STK", body: "STK VND: 19036812345678" }).invoiceAmountsVnd,
      []
    );

    // 12. Trailing article before `của Luật ...` attaches ONLY to the next statute
    const cuaExt = extractEmailEntities({
      subject: "Căn cứ",
      body: "Nghị định 168/2025/NĐ-CP, Điều 10 của Luật Doanh nghiệp 59/2020/QH14",
    });
    const cit168 = cuaExt.citations.find((c) => c.citedDocNumber === "168/2025/NĐ-CP");
    const cit59 = cuaExt.citations.find((c) => c.citedDocNumber === "59/2020/QH14");
    assert.equal(cit168?.citedArticle, "");
    assert.equal(cit59?.citedArticle, "Điều 10");

    // 13. Old-style Vietnamese tone placement (`hoá đơn`) triggers cashless gate without corrupting `thanh toán` / `tài khoản`
    const oldToneBody =
      "Gửi Quý công ty hoá đơn tháng này. MST: 0101234567. Giá trị hoá đơn: 12.000.000.";
    const oldToneExt = extractEmailEntities({ subject: "Hoá đơn", body: oldToneBody });
    assert.equal(oldToneExt.hasInvoiceContext, true);
    assert.equal(oldToneExt.maxInvoiceAmountVnd, 12_000_000);
    const oldToneAudit = await auditEmailCompliance(
      { subject: "Hoá đơn", body: oldToneBody },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(oldToneAudit.overall_verdict, "WARN");
    assert.equal(oldToneAudit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");

    // 14. Active replacement/repeal relations fail-closed to HOLD when effective_from <= asOfDate
    const activeReplacedCitation = classifyCitationVerification(
      {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: {
          confidence: "high",
          evidence: [
            {
              doc_number: "01/2021/NĐ-CP",
              effectiveness_at_date: "effective",
              node_uri: "/vn/decree/2021/01-2021-nd-cp",
              related_modifications: [
                {
                  relation_type: "replaced_by",
                  target_doc: "168/2025/NĐ-CP",
                  effective_from: "2025-07-01",
                },
              ],
            },
          ],
        },
      },
      { citedDocNumber: "01/2021/NĐ-CP", asOfDate: "2025-07-01" }
    );
    assert.equal(activeReplacedCitation.decision, "HOLD");
    assert.equal(activeReplacedCitation.label, "EXPIRED");
    assert.equal(activeReplacedCitation.replaced_by, "168/2025/NĐ-CP (2025-07-01)");

    const futureReplacedCitation = classifyCitationVerification(
      {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: {
          confidence: "high",
          evidence: [
            {
              doc_number: "01/2021/NĐ-CP",
              effectiveness_at_date: "effective",
              node_uri: "/vn/decree/2021/01-2021-nd-cp",
              related_modifications: [
                {
                  relation_type: "replaced_by",
                  target_doc: "168/2025/NĐ-CP",
                  effective_from: "2025-07-01",
                },
              ],
            },
          ],
        },
      },
      { citedDocNumber: "01/2021/NĐ-CP", asOfDate: "2025-06-30" }
    );
    assert.equal(futureReplacedCitation.decision, "ALLOW");

    const activeRepealedEff = classifyEffectivenessStatus(
      {
        uri: "/vn/decree/2021/01-2021-nd-cp",
        effectiveness_status: "effective",
        modifying_edges: [
          {
            relation_type: "replaces",
            source_node_uri: "/vn/decree/2025/168-2025-nd-cp",
            effective_from: "2025-07-01",
          },
        ],
      },
      { canonicalUri: "/vn/decree/2021/01-2021-nd-cp", asOfDate: "2025-07-01" }
    );
    assert.equal(activeRepealedEff.decision, "HOLD");

    const futureRepealedEff = classifyEffectivenessStatus(
      {
        uri: "/vn/decree/2021/01-2021-nd-cp",
        effectiveness_status: "effective",
        modifying_edges: [
          {
            relation_type: "replaces",
            source_node_uri: "/vn/decree/2025/168-2025-nd-cp",
            effective_from: "2025-07-01",
          },
        ],
      },
      { canonicalUri: "/vn/decree/2021/01-2021-nd-cp", asOfDate: "2025-06-30" }
    );
    assert.equal(futureRepealedEff.decision, "ALLOW");

    // 15. HS-labelled list preserves Chapter 20 codes like `2008.11.10` while unlabeled dates stay skipped
    const hsListExt = extractEmailEntities({
      subject: "Xuất nhập khẩu",
      body: "Mã HS 8517.13.00, 2008.11.10. Ngày ký 2025.07.01.",
    });
    assert.deepEqual(
      hsListExt.hsCodes.map((h) => h.code),
      ["85171300", "20081110"]
    );

    // 16. Active suspension (HOLD) and partial-repeal (WARN) relations in both classifiers
    const suspendedCitation = classifyCitationVerification(
      {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: {
          confidence: "high",
          evidence: [
            {
              doc_number: "59/2020/QH14",
              effectiveness_at_date: "effective",
              related_modifications: [
                { relation_type: "suspended_by", target_doc: "99/2025/QH15", effective_from: "2025-07-01" },
              ],
            },
          ],
        },
      },
      { citedDocNumber: "59/2020/QH14", asOfDate: "2025-07-01" }
    );
    assert.equal(suspendedCitation.decision, "HOLD");
    assert.equal(suspendedCitation.label, "SUSPENDED");

    const partialRepealCitation = classifyCitationVerification(
      {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: {
          confidence: "high",
          evidence: [
            {
              doc_number: "59/2020/QH14",
              effectiveness_at_date: "effective",
              related_modifications: [
                {
                  relation_type: "partially_repealed_by",
                  target_doc: "99/2025/QH15",
                  effective_from: "2025-07-01",
                },
              ],
            },
          ],
        },
      },
      { citedDocNumber: "59/2020/QH14", asOfDate: "2025-07-01" }
    );
    assert.equal(partialRepealCitation.decision, "WARN");
    assert.equal(partialRepealCitation.label, "PARTIALLY REPEALED");

    // Outgoing suspends/partially_repeals on the modifying statute do NOT penalize it
    const outgoingSuspendsCitation = classifyCitationVerification(
      {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: {
          confidence: "high",
          evidence: [
            {
              doc_number: "99/2025/QH15",
              effectiveness_at_date: "effective",
              related_modifications: [
                { relation_type: "suspends", target_doc: "59/2020/QH14", effective_from: "2025-07-01" },
              ],
            },
          ],
        },
      },
      { citedDocNumber: "99/2025/QH15", asOfDate: "2025-07-01" }
    );
    assert.equal(outgoingSuspendsCitation.decision, "ALLOW");

    assert.equal(
      classifyEffectivenessStatus(
        {
          uri: "/vn/act/2020/59-2020-qh14",
          effectiveness_status: "effective",
          modifying_edges: [
            {
              relation_type: "suspends",
              source_node_uri: "/vn/act/2025/99-2025-qh15",
              effective_from: "2025-07-01",
            },
          ],
        },
        { canonicalUri: "/vn/act/2020/59-2020-qh14", asOfDate: "2025-07-01" }
      ).decision,
      "HOLD"
    );
    assert.equal(
      classifyEffectivenessStatus(
        {
          uri: "/vn/act/2020/59-2020-qh14",
          effectiveness_status: "effective",
          modifying_edges: [
            {
              relation_type: "partially_repeals",
              source_node_uri: "/vn/act/2025/99-2025-qh15",
              effective_from: "2025-07-01",
            },
          ],
        },
        { canonicalUri: "/vn/act/2020/59-2020-qh14", asOfDate: "2025-07-01" }
      ).decision,
      "WARN"
    );

    // 17. Table unit headers (`Đơn vị tính: 1.000 đồng`) & trailing unit notes (`Tổng cộng: 6.500 (nghìn đồng)`)
    const tableUnitBody = "MST: 0101234567\nHóa đơn\nĐơn vị tính: 1.000 đồng\nTổng cộng: 6.500";
    const tableUnitExt = extractEmailEntities({ subject: "Bảng kê", body: tableUnitBody });
    assert.equal(tableUnitExt.maxInvoiceAmountVnd, 6_500_000);
    assert.ok(!tableUnitExt.invoiceAmountsVnd.includes(1_000));
    const tableUnitAudit = await auditEmailCompliance(
      { subject: "Bảng kê", body: tableUnitBody },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(tableUnitAudit.overall_verdict, "WARN");
    assert.equal(tableUnitAudit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");

    const trailingUnitBody = "MST: 0101234567. Tổng cộng: 6.500 (nghìn đồng)";
    const trailingUnitAudit = await auditEmailCompliance(
      { subject: "Hóa đơn", body: trailingUnitBody },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(trailingUnitAudit.overall_verdict, "WARN");
    assert.equal(trailingUnitAudit.invoice_results[0]?.cashless_gate?.invoice_amount_vnd, 6_500_000);

    // 18. English scales `thousand`, `M`, `mn`, `B`, `bn` in suffix & prefix VND forms
    for (const [body, expected] of [
      ["MST: 0101234567. Invoice total: 6,500 thousand VND", 6_500_000],
      ["MST: 0101234567. Invoice total: 1,250M VND", 1_250_000_000],
      ["MST: 0101234567. Payment VND 6.500M", 6_500_000],
      ["MST: 0101234567. Invoice total: 1.2bn VND", 1_200_000_000],
    ]) {
      const ext = extractEmailEntities({ subject: "Invoice", body });
      assert.equal(ext.maxInvoiceAmountVnd, expected, `Expected ${expected} from: ${body}`);
      const audit = await auditEmailCompliance(
        { subject: "Invoice", body },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN", `Expected mandatory cashless WARN for: ${body}`);
      assert.equal(audit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    }

    // 19. Common Vietnamese MST phrasings (`MST của chúng tôi`, `MST công ty`, `Mã số thuế của công ty là`) & unparsed MST WARN
    for (const mstBody of [
      "MST của chúng tôi: 0309998888",
      "MST công ty: 0309998888",
      "Mã số thuế của công ty là 0309998888",
    ]) {
      const mstExt = extractEmailEntities({ subject: "Thông tin", body: mstBody });
      assert.deepEqual(mstExt.taxCodes, ["0309998888"], `Expected MST extracted from: ${mstBody}`);
      const mstAudit = await auditEmailCompliance(
        { subject: "Thông tin", body: mstBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(mstAudit.overall_verdict, "HOLD", `Expected adverse MST HOLD for: ${mstBody}`);
    }

    const unparsedMstAudit = await auditEmailCompliance(
      { subject: "Thông tin", body: "MST đối tác khu vực miền Nam tại TP.HCM là 0309998888" },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(unparsedMstAudit.overall_verdict, "WARN");
    assert.ok(unparsedMstAudit.unparsed_tax_code_warning);

    // 20. Non-unit parenthetical `(đã bao gồm VAT)` must NOT override table unit header `Đơn vị tính: nghìn đồng`
    for (const vatNoteBody of [
      "MST: 0101234567\nHóa đơn\nĐơn vị tính: nghìn đồng\nTổng cộng: 6.500 (đã bao gồm VAT)",
      "MST: 0101234567\nHóa đơn\nĐơn vị tính: nghìn đồng\nTổng cộng (đã bao gồm VAT): 6.500",
    ]) {
      const ext = extractEmailEntities({ subject: "Bảng kê", body: vatNoteBody });
      assert.equal(ext.maxInvoiceAmountVnd, 6_500_000, `Expected 6,500,000 from: ${vatNoteBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Bảng kê", body: vatNoteBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN");
      assert.equal(audit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    }

    // 21. Amounts written out in words inside parentheses must NOT act as unit multipliers
    for (const [wordsBody, expected] of [
      ["MST: 0101234567. Tổng cộng: 3.200.000 (ba triệu hai trăm nghìn đồng)", 3_200_000],
      ["MST: 0101234567. Tổng cộng: 500.000 (năm trăm nghìn đồng)", 500_000],
    ]) {
      const ext = extractEmailEntities({ subject: "Hóa đơn", body: wordsBody });
      assert.equal(ext.maxInvoiceAmountVnd, expected, `Expected ${expected} from: ${wordsBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Hóa đơn", body: wordsBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "ALLOW", `Expected ALLOW (<5M) for: ${wordsBody}`);
    }

    // 22. Quantities after an HS code (`Mã HS 8517.13.00, 1500 chiếc`) must NOT be extracted as extra HS codes
    const hsQtyExt = extractEmailEntities({
      subject: "Xuất nhập khẩu",
      body: "Mã HS 8517.13.00, 1500 chiếc",
    });
    assert.deepEqual(
      hsQtyExt.hsCodes.map((h) => h.code),
      ["85171300"]
    );

    // 23. Bank-account numbers with suffix VND (`STK: 19036812345678 VND`) must NOT be extracted as invoice amounts
    const stkSuffixBody =
      "MST: 0101234567. STK: 19036812345678 VND. Giá trị hóa đơn: 2.000.000 VNĐ.";
    const stkSuffixExt = extractEmailEntities({ subject: "Thanh toán", body: stkSuffixBody });
    assert.equal(stkSuffixExt.maxInvoiceAmountVnd, 2_000_000);
    assert.ok(!stkSuffixExt.invoiceAmountsVnd.includes(19036812345678));
    const stkSuffixAudit = await auditEmailCompliance(
      { subject: "Thanh toán", body: stkSuffixBody },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(stkSuffixAudit.overall_verdict, "ALLOW");

    // 24. Cited VBHN uses its own evidence metadata even when accompanying operative evidence exists or is expired
    const vbhnPrimary = classifyCitationVerification(
      {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: {
          confidence: "high",
          evidence: [
            {
              doc_number: "123/2020/NĐ-CP",
              doc_type: "decree",
              effectiveness_at_date: "expired",
              node_uri: "/vn/decree/2020/123-2020-nd-cp",
              official_url: "https://luat.dos.ai/uri/vn/decree/2020/123-2020-nd-cp",
            },
            {
              doc_number: "01/VBHN-BTC",
              doc_type: "vbhn",
              effectiveness_at_date: "effective",
              node_uri: "/vn/vbhn/2024/01-vbhn-btc",
              official_url: "https://luat.dos.ai/uri/vn/vbhn/2024/01-vbhn-btc",
            },
          ],
        },
      },
      { citedDocNumber: "01/VBHN-BTC", isVbhn: true }
    );
    assert.equal(vbhnPrimary.decision, "WARN");
    assert.equal(vbhnPrimary.label, "VBHN REFERENCE ONLY");
    assert.equal(vbhnPrimary.node_uri, "/vn/vbhn/2024/01-vbhn-btc");

    // 25. Same-line unit headers (`ĐVT: nghìn đồng. Tổng cộng: 12.500`, `Unit: thousand VND, Total: 12,500`)
    for (const sameLineBody of [
      "MST: 0101234567\nHóa đơn\nĐVT: nghìn đồng. Tổng cộng: 12.500",
      "MST: 0101234567\nInvoice\nUnit: thousand VND, Total: 12,500",
    ]) {
      const ext = extractEmailEntities({ subject: "Invoice", body: sameLineBody });
      assert.equal(ext.maxInvoiceAmountVnd, 12_500_000, `Expected 12,500,000 from: ${sameLineBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Invoice", body: sameLineBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN");
      assert.equal(audit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    }

    // 26. Explicit VND suffix on total is NEVER multiplied by table unit header (`ĐVT: nghìn đồng\nTổng cộng: 4.500.000 đồng`)
    const explicitUnderHeaderBody =
      "MST: 0101234567\nHóa đơn\nĐVT: nghìn đồng\nTổng cộng: 4.500.000 đồng";
    const explicitUnderHeaderExt = extractEmailEntities({
      subject: "Hóa đơn",
      body: explicitUnderHeaderBody,
    });
    assert.equal(explicitUnderHeaderExt.maxInvoiceAmountVnd, 4_500_000);
    const explicitUnderHeaderAudit = await auditEmailCompliance(
      { subject: "Hóa đơn", body: explicitUnderHeaderBody },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(explicitUnderHeaderAudit.overall_verdict, "ALLOW");

    // 27. Bare `Tổng:` label with ungrouped number & single-separator grouping (`SL 10 500.000đ` -> 500,000)
    const bareTongBody = "MST: 0101234567. Hóa đơn. Phí vận chuyển 100.000đ. Tổng: 12000000";
    const bareTongExt = extractEmailEntities({ subject: "Hóa đơn", body: bareTongBody });
    assert.equal(bareTongExt.maxInvoiceAmountVnd, 12_000_000);
    const bareTongAudit = await auditEmailCompliance(
      { subject: "Hóa đơn", body: bareTongBody },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(bareTongAudit.overall_verdict, "WARN");
    assert.equal(bareTongAudit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");

    const mixedSepExt = extractEmailEntities({
      subject: "Báo giá",
      body: "MST: 0101234567. SL 10 500.000đ",
    });
    assert.equal(mixedSepExt.maxInvoiceAmountVnd, 500_000);

    // 28. ASCII `ND-CP` citation matches Vietnamese `NĐ-CP` evidence, and unrelated evidence metadata is NOT borrowed
    const ndCpMatch = classifyCitationVerification(
      {
        verdict: "expired",
        citation_exists: true,
        effective_on_date: false,
        evidence_pack: {
          confidence: "high",
          evidence: [
            {
              doc_number: "99/2020/NĐ-CP",
              effectiveness_at_date: "effective",
              node_uri: "/vn/decree/2020/99-2020-nd-cp",
            },
            {
              doc_number: "01/2021/NĐ-CP",
              effectiveness_at_date: "expired",
              node_uri: "/vn/decree/2021/01-2021-nd-cp",
              related_modifications: [
                { relation_type: "replaced_by", target_doc: "168/2025/NĐ-CP", effective_from: "2025-07-01" },
              ],
            },
          ],
        },
      },
      { citedDocNumber: "01/2021/ND-CP", asOfDate: "2026-07-01" }
    );
    assert.equal(ndCpMatch.decision, "HOLD");
    assert.equal(ndCpMatch.node_uri, "/vn/decree/2021/01-2021-nd-cp");
    assert.equal(ndCpMatch.replaced_by, "168/2025/NĐ-CP (2025-07-01)");

    const unrelatedEvidence = classifyCitationVerification(
      {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: {
          confidence: "high",
          evidence: [
            {
              doc_number: "99/2020/NĐ-CP",
              effectiveness_at_date: "expired",
              node_uri: "/vn/decree/2020/99-2020-nd-cp",
              related_modifications: [
                { relation_type: "replaced_by", target_doc: "100/2025/NĐ-CP", effective_from: "2025-01-01" },
              ],
            },
          ],
        },
      },
      { citedDocNumber: "59/2020/QH14", asOfDate: "2026-07-01" }
    );
    assert.equal(unrelatedEvidence.decision, "ALLOW");
    assert.equal(unrelatedEvidence.node_uri, null);
    assert.equal(unrelatedEvidence.replaced_by, null);

    // 29. Grouped VND amounts written after `tài khoản` / `TK` are preserved while ungrouped bank accounts stay excluded
    for (const tkAmountBody of [
      "MST: 0101234567. Hóa đơn: phí vận chuyển 200.000 đồng. Vui lòng thanh toán vào tài khoản 12.000.000 đồng.",
      "MST: 0101234567. Hóa đơn thanh toán qua TK 12.000.000đ.",
    ]) {
      const ext = extractEmailEntities({ subject: "Hóa đơn", body: tkAmountBody });
      assert.equal(ext.maxInvoiceAmountVnd, 12_000_000, `Expected 12,000,000 from: ${tkAmountBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Hóa đơn", body: tkAmountBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN");
      assert.equal(audit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    }

    // 30. Non-money count nouns after `triệu`/`tỷ` (`10 triệu người dùng`, `100 triệu cổ phiếu`) are NOT extracted as VND
    const nonMoneyAudit = await auditEmailCompliance(
      { subject: "Bản tin", body: "Nền tảng đạt 10 triệu người dùng và phát hành 100 triệu cổ phiếu." },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.deepEqual(nonMoneyAudit.extracted.invoice_amounts_vnd, []);
    assert.equal(nonMoneyAudit.overall_verdict, "ALLOW");

    // 31. Unhyphenated 13-digit branch MST (`MST: 0309998888001`) normalizes to `0309998888-001` and screens adverse risk
    const mst13Ext = extractEmailEntities({ subject: "Chi nhánh", body: "MST: 0309998888001" });
    assert.deepEqual(mst13Ext.taxCodes, ["0309998888-001"]);
    const mst13Audit = await auditEmailCompliance(
      { subject: "Chi nhánh", body: "MST: 0309998888001" },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(mst13Audit.overall_verdict, "HOLD");

    // 32. `2 đô thị` must NOT trigger false foreign-currency warning
    const doThiExt = extractEmailEntities({
      subject: "Quy hoạch",
      body: "Dự án kết nối 2 đô thị lớn tại khu vực.",
    });
    assert.equal(doThiExt.hasForeignCurrencyAmount, false);

    // 33. Ordinary prose containing `Đơn vị` / `Unit` / `ĐVT: đồng` must NOT trigger ambiguousTableUnitScale
    const trieuAnNoMst = await auditEmailCompliance(
      { subject: "Hóa đơn", body: "Đơn vị bán hàng: Công ty TNHH Triệu An\nTổng cộng: 12.000.000" },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(trieuAnNoMst.overall_verdict, "HOLD");
    assert.equal(trieuAnNoMst.invoice_results[0]?.cashless_gate?.invoice_amount_vnd, 12_000_000);

    for (const proseBody of [
      "MST: 0101234567. Công ty là đơn vị trong ngành logistics. Hóa đơn 2.000.000 VNĐ.",
      "MST: 0101234567. Unit price: 1,000,000 VND. Total: 2,000,000",
    ]) {
      const proseExt = extractEmailEntities({ subject: "Báo giá", body: proseBody });
      assert.equal(proseExt.ambiguousTableUnitScale, false, `Unexpected ambiguous unit scale for: ${proseBody}`);
      const proseAudit = await auditEmailCompliance(
        { subject: "Báo giá", body: proseBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(proseAudit.overall_verdict, "ALLOW", `Expected ALLOW for: ${proseBody}`);
    }

    const dvtDongExt = extractEmailEntities({
      subject: "Hóa đơn",
      body: "MST: 0101234567. ĐVT: đồng. Tổng cộng: 11.000.000",
    });
    assert.equal(dvtDongExt.ambiguousTableUnitScale, false);
    assert.equal(dvtDongExt.maxInvoiceAmountVnd, 11_000_000);

    // 34. Scaled payment amounts followed by dates/times (`12 triệu ngày 15/07`, `12 triệu tháng 7`) are extracted
    for (const datedPayBody of [
      "MST: 0101234567. Hóa đơn phí 3.200.000 VNĐ, thanh toán 12 triệu ngày 15/07",
      "MST: 0101234567. Hóa đơn phí 3.200.000 VNĐ, thanh toán 12 triệu tháng 7",
    ]) {
      const ext = extractEmailEntities({ subject: "Thanh toán", body: datedPayBody });
      assert.equal(ext.maxInvoiceAmountVnd, 12_000_000, `Expected 12,000,000 from: ${datedPayBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Thanh toán", body: datedPayBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN");
      assert.equal(audit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    }

    // 35. English-scaled totals (`Invoice total: 12 million`, `12 million đồng`, `VND12 million`, `VND: 12 million`, `Amount (VND): 12 million`)
    for (const engScaleBody of [
      "MST: 0101234567. Invoice total: 12 million. Delivery fee 200,000 VND.",
      "MST: 0101234567. Payment 12 million đồng. Delivery fee 200,000 VND.",
      "MST: 0101234567. Payment VND12 million. Delivery fee 200,000 VND.",
      "MST: 0101234567. Payment VND: 12 million. Delivery fee 200,000 VND.",
      "MST: 0101234567. Amount (VND): 12 million. Delivery fee 200,000 VND.",
    ]) {
      const ext = extractEmailEntities({ subject: "Invoice", body: engScaleBody });
      assert.equal(ext.maxInvoiceAmountVnd, 12_000_000, `Expected 12,000,000 from: ${engScaleBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Invoice", body: engScaleBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN", `Expected mandatory cashless WARN for: ${engScaleBody}`);
      assert.equal(audit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    }

    const unlabeledEngScaleAudit = await auditEmailCompliance(
      {
        subject: "Invoice",
        body: "MST: 0101234567. Invoice covers deposit of 12 million. Delivery fee 200,000 VND.",
      },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(unlabeledEngScaleAudit.overall_verdict, "WARN");
    assert.equal(unlabeledEngScaleAudit.unclassified_amount_warning?.amount_vnd, 12_000_000);

    // 36. Signature phone number followed by address abbreviation `Đ/c` or `Đ.` must NOT be parsed as VND
    const sigAudit = await auditEmailCompliance(
      {
        subject: "Liên hệ",
        body: "Trân trọng,\nHotline: 0901234567 Đ/c: 12 Lê Lợi\nTel: 0987654321 Đ. Nguyễn Huệ",
      },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.deepEqual(sigAudit.extracted.invoice_amounts_vnd, []);
    assert.equal(sigAudit.overall_verdict, "ALLOW");

    // 37. Missing requested FTA returns WARN and emits reminder even when ftaRates is empty
    const missingFtaEmpty = normalizeHsTariffDetail(
      {
        code: "85171300",
        code_formatted: "8517.13.00",
        mfn_rate_pct: 15,
        rates: [{ regime: "MFN", rate_pct: 15 }],
      },
      ["EVFTA"]
    );
    assert.equal(missingFtaEmpty.decision, "WARN");
    assert.equal(missingFtaEmpty.requested_regime_missing, true);
    assert.equal(missingFtaEmpty.co_reminders.length, 1);
    assert.equal(missingFtaEmpty.co_reminders[0]?.missing, true);
    assert.match(missingFtaEmpty.co_reminders[0]?.en || "", /No EVFTA/i);

    const missingSecondFta = normalizeHsTariffDetail(
      {
        code: "85171300",
        code_formatted: "8517.13.00",
        mfn_rate_pct: 15,
        rates: [
          { regime: "MFN", rate_pct: 15 },
          { regime: "EVFTA", rate_pct: 0, co_form: "REX" },
        ],
      },
      ["EVFTA", "CPTPP"]
    );
    assert.equal(missingSecondFta.decision, "WARN");
    assert.equal(missingSecondFta.requested_regime_missing, true);

    // 38. Sentence-ending `12.000.000đ. <Word>` works cleanly for cashless WARN, missing-MST HOLD, and explicit VND under ĐVT header
    const sentEndWarnAudit = await auditEmailCompliance(
      {
        subject: "Xác nhận",
        body: "MST: 0101234567. Lô hàng trị giá 12.000.000đ. Kính mong quý công ty xác nhận.",
      },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(sentEndWarnAudit.overall_verdict, "WARN");
    assert.equal(sentEndWarnAudit.invoice_results[0]?.cashless_gate?.invoice_amount_vnd, 12_000_000);
    assert.equal(sentEndWarnAudit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");

    const sentEndHoldAudit = await auditEmailCompliance(
      { subject: "Thanh toán", body: "Vui lòng thanh toán hóa đơn 12.000.000đ. Trân trọng" },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(sentEndHoldAudit.overall_verdict, "HOLD");
    assert.equal(sentEndHoldAudit.invoice_results[0]?.cashless_gate?.invoice_amount_vnd, 12_000_000);

    const sentEndUnderDvtAudit = await auditEmailCompliance(
      {
        subject: "Hóa đơn",
        body: "MST: 0101234567\nĐVT: nghìn đồng\nTổng cộng: 4.500.000đ. Kính gửi Quý khách.",
      },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(sentEndUnderDvtAudit.overall_verdict, "ALLOW");
    assert.equal(sentEndUnderDvtAudit.invoice_results[0]?.cashless_gate?.invoice_amount_vnd, 4_500_000);

    // 39. Comma/slash/và/hoặc/newline/parenthesized MST lists screen ALL listed tax codes
    for (const mstListBody of [
      "MST: 0101234567, 0309998888",
      "MST: 0101234567 (Công ty A), 0309998888 (Công ty B)",
      "MST: 0101234567 hoặc 0309998888",
      "MST:\n0101234567\n0309998888",
    ]) {
      const mstListExt = extractEmailEntities({ subject: "Đối chiếu", body: mstListBody });
      assert.deepEqual(mstListExt.taxCodes, ["0101234567", "0309998888"], `Expected both MSTs from: ${mstListBody}`);
      const mstListAudit = await auditEmailCompliance(
        { subject: "Đối chiếu", body: mstListBody },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(mstListAudit.overall_verdict, "HOLD", `Expected adverse HOLD for: ${mstListBody}`);
    }

    // 40. Icelandic Eth lookalike Ð (U+00D0) & spaced hyphens (`01/2021/NÐ-CP`, `01/2021/NĐ - CP`, `12.000.000 VNÐ`)
    for (const decreeVariant of [
      "Áp dụng Nghị định 01/2021/N\u00D0-CP về đăng ký doanh nghiệp.",
      "Áp dụng Nghị định 01/2021/NĐ - CP về đăng ký doanh nghiệp.",
    ]) {
      const ext = extractEmailEntities({ subject: "Đăng ký DN", body: decreeVariant });
      assert.equal(ext.citations[0]?.citedDocNumber, "01/2021/NĐ-CP");
      const audit = await auditEmailCompliance(
        { subject: "Đăng ký DN", body: decreeVariant },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "HOLD");
    }

    const ethVndAudit = await auditEmailCompliance(
      { subject: "Hóa đơn", body: "MST: 0101234567. Tổng thanh toán 12.000.000 VN\u00D0." },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(ethVndAudit.overall_verdict, "WARN");
    assert.equal(ethVndAudit.invoice_results[0]?.cashless_gate?.invoice_amount_vnd, 12_000_000);

    // 41. Spaced-digit tax codes (`Mã số thuế: 0 3 0 9 9 9 8 8 8 8`, `MST: 0309 998 888`) are extracted & screened
    for (const spacedMstBody of [
      "Mã số thuế: 0 3 0 9 9 9 8 8 8 8",
      "MST: 0309 998 888",
    ]) {
      const ext = extractEmailEntities({ subject: "Thông tin", body: spacedMstBody });
      assert.deepEqual(ext.taxCodes, ["0309998888"], `Expected 0309998888 from: ${spacedMstBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Thông tin", body: spacedMstBody },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "HOLD");
    }

    // 42. Scaled foreign-currency totals (`50 nghìn USD`, `50 ngàn đô`, `50 thousand USD`, `5 mn USD`) trigger FX WARN
    for (const scaledFxBody of [
      "MST: 0101234567. Hợp đồng trị giá 50 nghìn USD. Phí chuyển khoản 500.000 VNĐ.",
      "MST: 0101234567. Hợp đồng trị giá 50 ngàn đô. Phí chuyển khoản 500.000 VNĐ.",
      "MST: 0101234567. Contract value 50 thousand USD. Wire fee 500,000 VND.",
      "MST: 0101234567. Contract value 5 mn USD. Wire fee 500,000 VND.",
    ]) {
      const ext = extractEmailEntities({ subject: "Contract", body: scaledFxBody });
      assert.equal(ext.hasForeignCurrencyAmount, true, `Expected FX detection for: ${scaledFxBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Contract", body: scaledFxBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN", `Expected FX WARN for: ${scaledFxBody}`);
      assert.ok(audit.foreign_currency_warning);
    }

    // 43. Signature-block phone numbers (`MST: 0101234567\n0912345678`, `MST: 0101234567\nĐT: 0912345678`, `Zalo: 0356789012`) stay ALLOW
    for (const sigMstBody of [
      "MST: 0101234567\n0912345678",
      "MST: 0101234567\nĐT: 0912345678",
      "MST: 0101234567\nDi động: 0912345678\nZalo: 0356789012",
    ]) {
      const ext = extractEmailEntities({ subject: "Chữ ký", body: sigMstBody });
      assert.deepEqual(ext.taxCodes, ["0101234567"], `Expected only 0101234567 from: ${sigMstBody}`);
      assert.equal(ext.hasUnparsedTaxCode, false, `Expected no false unparsed MST warning for: ${sigMstBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Chữ ký", body: sigMstBody },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "ALLOW", `Expected ALLOW for: ${sigMstBody}`);
    }

    // 44. Currency-less labeled totals with `M`, `B`, `K` (`Invoice total: 12M`, `Tổng cộng: 12M`, `Total: 1.2B`)
    for (const [shortScaleBody, expected] of [
      ["MST: 0101234567. Invoice total: 12M. Shipping fee: 500,000 VND", 12_000_000],
      ["MST: 0101234567. Tổng cộng: 12M", 12_000_000],
      ["MST: 0101234567. Total: 1.2B", 1_200_000_000],
      ["MST: 0101234567. Total: 6,500K", 6_500_000],
    ]) {
      const ext = extractEmailEntities({ subject: "Summary", body: shortScaleBody });
      assert.equal(ext.maxInvoiceAmountVnd, expected, `Expected ${expected} from: ${shortScaleBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Summary", body: shortScaleBody },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN", `Expected mandatory cashless WARN for: ${shortScaleBody}`);
      assert.equal(audit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    }

    // 45. Decimal-comma `6,5M` / `12,5M`, Vietnamese dot-thousands `Tổng cộng: 1.250M`, unaccented `trieu`/`ty`/`nghin`, and lowercase `m` (meters)
    for (const [commaScaleBody, expected] of [
      ["MST: 0101234567. Tổng cộng: 6,5M. Phí giao hàng: 200.000 VNĐ", 6_500_000],
      ["MST: 0101234567. Thanh toán 6,5M VND. Phí giao hàng: 200.000 VNĐ", 6_500_000],
      ["MST: 0101234567. Thanh toán VND 12,5M. Phí giao hàng: 200.000 VNĐ", 12_500_000],
      ["MST: 0101234567. Tổng cộng: 1.250M", 1_250_000_000],
      ["MST: 0101234567. Thanh toan hoa don 12 trieu dong, phi ship 200.000 VND", 12_000_000],
      ["MST: 0101234567. Gia tri hop dong 1,2 ty dong", 1_200_000_000],
      ["MST: 0101234567. Phi dich vu 6.500 nghin dong", 6_500_000],
    ]) {
      const ext = extractEmailEntities({ subject: "Hoa don", body: commaScaleBody });
      assert.equal(ext.maxInvoiceAmountVnd, expected, `Expected ${expected} from: ${commaScaleBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Hoa don", body: commaScaleBody },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN", `Expected mandatory cashless WARN for: ${commaScaleBody}`);
      assert.equal(audit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    }

    // Lowercase `m` (meters) must NOT be parsed as millions of VND
    const metersAudit = await auditEmailCompliance(
      { subject: "Hóa đơn", body: "MST: 0101234567. Hóa đơn cáp mạng 305 m, Tổng: 25 m, giá 3.200.000 VNĐ." },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(metersAudit.overall_verdict, "ALLOW");
    assert.equal(metersAudit.invoice_results[0]?.cashless_gate?.invoice_amount_vnd, 3_200_000);

    // 46. Ambiguous dot-thousands `1.250M VND` and `Total: 1.250M` (even without invoice keywords) fail closed to WARN
    for (const ambigBody of [
      "MST: 0101234567. Thanh toán 1.250M VND",
      "MST: 0101234567. Total: 1.250M",
    ]) {
      const ambigAudit = await auditEmailCompliance(
        { subject: "Summary", body: ambigBody },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(ambigAudit.overall_verdict, "WARN", `Expected ambiguous dot-thousands WARN for: ${ambigBody}`);
      assert.equal(ambigAudit.unclassified_amount_warning?.amount_vnd, 1_250_000_000);
    }

    // 47. Unaccented `2 ti vi` ("2 TVs") must NOT be parsed as 2 billion VND
    const tiviAudit = await auditEmailCompliance(
      { subject: "Mua sắm", body: "Phòng họp cần mua 2 ti vi cho chi nhánh." },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.deepEqual(tiviAudit.extracted.invoice_amounts_vnd, []);
    assert.equal(tiviAudit.overall_verdict, "ALLOW");

    // 48. Spaced MST under `Bên mua:` heading is classified as buyer (not screened as adverse supplier)
    const spacedBuyerAudit = await auditEmailCompliance(
      {
        subject: "Hợp đồng",
        body: "Bên mua:\nMST: 0309 998 888\n\nBên bán:\nMST: 0101234567",
      },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.deepEqual(spacedBuyerAudit.extracted.buyer_tax_codes, ["0309998888"]);
    assert.deepEqual(spacedBuyerAudit.extracted.tax_codes, ["0101234567"]);
    assert.equal(spacedBuyerAudit.overall_verdict, "ALLOW");

    // 49. Unaccented currency-less `Hoa don 1,2 ty` in invoice context fails closed to WARN
    const unaccentedTyAudit = await auditEmailCompliance(
      { subject: "Hoa don", body: "MST: 0101234567. Hoa don 1,2 ty, phi ship 200.000 VND" },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(unaccentedTyAudit.overall_verdict, "WARN");
    assert.equal(unaccentedTyAudit.unclassified_amount_warning?.amount_vnd, 1_200_000_000);

    // 50. Lowercase `m` after money-specific label (`Invoice total: 12m`) fails closed to WARN while `Tổng: 25 m` stays ALLOW
    const lowerMoneyLabelAudit = await auditEmailCompliance(
      { subject: "Invoice", body: "MST: 0101234567. Invoice total: 12m. Shipping fee: 500,000 VND" },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(lowerMoneyLabelAudit.overall_verdict, "WARN");
    assert.equal(lowerMoneyLabelAudit.unclassified_amount_warning?.amount_vnd, 12_000_000);

    // 51. Signatory personal CCCD (`Người đại diện: Nguyễn Văn A, CCCD: 012345678901`) is NOT screened as supplier MST
    const signatoryCccdAudit = await auditEmailCompliance(
      {
        subject: "Hợp đồng",
        body: "MST: 0101234567. Người đại diện: Nguyễn Văn A, CCCD: 012345678901.",
      },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.deepEqual(signatoryCccdAudit.extracted.tax_codes, ["0101234567"]);
    assert.equal(signatoryCccdAudit.overall_verdict, "ALLOW");

    // 52. Bare 03[2-9]/05[2689] 10-digit continuation after newline routes to WARN (never false HOLD)
    for (const ambigPhoneSig of [
      "MST: 0101234567\n0356789012",
      "MST: 0101234567\n0561234567",
    ]) {
      const ext = extractEmailEntities({ subject: "Chữ ký", body: ambigPhoneSig });
      assert.deepEqual(ext.taxCodes, ["0101234567"], `Expected only 0101234567 from: ${ambigPhoneSig}`);
      assert.equal(ext.hasUnparsedTaxCode, true);
      const audit = await auditEmailCompliance(
        { subject: "Chữ ký", body: ambigPhoneSig },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN");
    }

    // 53. Vietnamese word `tin` (`nhắn tin`, `Thông tin:`, `THÔNG TIN:`, spaced) must NOT match English `TIN`, while `TIN: 0309998888` works
    for (const vnTinBody of [
      "Vui lòng nhắn tin 0901234567 để xác nhận lịch họp.",
      "Thông tin: 0987654321",
      "THÔNG TIN: 0987654321",
      "Vui lòng nhắn tin 0901 234 567 trước 17h.",
    ]) {
      const ext = extractEmailEntities({ subject: "Liên hệ", body: vnTinBody });
      assert.deepEqual(ext.taxCodes, [], `Expected zero MSTs from: ${vnTinBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Liên hệ", body: vnTinBody },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "ALLOW", `Expected ALLOW for: ${vnTinBody}`);
    }
    const realTinAudit = await auditEmailCompliance(
      { subject: "Vendor", body: "Supplier TIN: 0309998888" },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.deepEqual(realTinAudit.extracted.tax_codes, ["0309998888"]);
    assert.equal(realTinAudit.overall_verdict, "HOLD");

    // 54. Foreign totals written as words (`12,000 US dollars`, `12.000 Euro`) or trailing `US$` trigger FX WARN with ZERO VND amounts
    for (const fxWordBody of [
      "MST: 0101234567. Invoice total: 12,000 US dollars",
      "MST: 0101234567. Tổng cộng: 12.000 Euro",
      "MST: 0101234567. Total: 12,000 US$",
    ]) {
      const ext = extractEmailEntities({ subject: "Invoice", body: fxWordBody });
      assert.deepEqual(ext.invoiceAmountsVnd, [], `Expected zero VND amounts for: ${fxWordBody}`);
      assert.equal(ext.hasForeignCurrencyAmount, true, `Expected FX detection for: ${fxWordBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Invoice", body: fxWordBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN", `Expected FX WARN for: ${fxWordBody}`);
      assert.ok(audit.foreign_currency_warning);
    }

    // 55. buildAuditRequestPayload forwards invoice_date & extracted `Ngày hóa đơn: 15/06/2021` triggers OUT_OF_MODERN_EINVOICE_WINDOW HOLD
    const payloadWithInvDate = buildAuditRequestPayload(
      { subject: "Hóa đơn", sender: "a@b.example", body: "MST: 0101234567" },
      { asOfDate: "2026-07-01", invoiceDate: "2021-06-15", invoiceAmountVnd: 3_200_000, lang: "vi" }
    );
    assert.equal(payloadWithInvDate.invoice_date, "2021-06-15");
    assert.equal(payloadWithInvDate.as_of_date, "2026-07-01");

    const preModernInvAudit = await auditEmailCompliance(
      {
        subject: "Hóa đơn cũ",
        body: "MST: 0101234567. Ngày hóa đơn: 15/06/2021. Giá trị hóa đơn: 3.200.000 VNĐ.",
      },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(preModernInvAudit.invoice_date, "2021-06-15");
    assert.equal(preModernInvAudit.invoice_date_provided, true);
    assert.equal(preModernInvAudit.overall_verdict, "HOLD");

    // 56. Ungrouped 10-digit amount after MST (`MST: 0101234567, 1200000000 VND`) is parsed as VND amount, NOT a second supplier MST
    const mstThenAmountExt = extractEmailEntities({
      subject: "Thanh toán",
      body: "MST: 0101234567, 1200000000 VND",
    });
    assert.deepEqual(mstThenAmountExt.taxCodes, ["0101234567"]);
    assert.equal(mstThenAmountExt.maxInvoiceAmountVnd, 1_200_000_000);
    const mstThenAmountAudit = await auditEmailCompliance(
      { subject: "Thanh toán", body: "MST: 0101234567, 1200000000 VND" },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(mstThenAmountAudit.overall_verdict, "WARN");
    assert.equal(mstThenAmountAudit.invoice_results[0]?.cashless_gate?.invoice_amount_vnd, 1_200_000_000);
    assert.equal(mstThenAmountAudit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");

    // 57. Multi-date invoice email across 2025-07-01 cutoff uses strictest date & emits ambiguous-date WARN
    const multiDateAudit = await auditEmailCompliance(
      {
        subject: "Đối chiếu hóa đơn",
        body: "MST: 0101234567. Ngày hóa đơn: 30/06/2025, 3.000.000 VNĐ. Ngày hóa đơn: 05/07/2025, 10.000.000 VNĐ.",
      },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(multiDateAudit.invoice_date, "2025-07-05");
    assert.equal(multiDateAudit.overall_verdict, "WARN");
    assert.equal(multiDateAudit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    assert.ok(multiDateAudit.invoice_date_warning);

    // 58. Ambiguous US/international English `Invoice date: 07/01/2025` fails closed to WARN using strictest date
    const usDateAudit = await auditEmailCompliance(
      {
        subject: "Invoice",
        body: "MST: 0101234567. Invoice date: 07/01/2025. Invoice total: 10,000,000 VND.",
      },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(usDateAudit.invoice_date, "2025-07-01");
    assert.equal(usDateAudit.overall_verdict, "WARN");
    assert.equal(usDateAudit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    assert.ok(usDateAudit.invoice_date_warning);

    // 59. Extracted `Ngày HĐ: 15/06/2021` with NO amount triggers invoice gate and returns OUT_OF_MODERN_EINVOICE_WINDOW HOLD
    const dateOnlyHdAudit = await auditEmailCompliance(
      { subject: "Thông báo", body: "MST: 0101234567. Ngày HĐ: 15/06/2021." },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(dateOnlyHdAudit.invoice_date, "2021-06-15");
    assert.equal(dateOnlyHdAudit.invoice_results.length, 1);
    assert.equal(dateOnlyHdAudit.overall_verdict, "HOLD");

    // 60. Behavioral initTaskpaneUi() test with stub DOM + stub Office mailbox firing ItemChanged
    const makeStubEl = (id, tag = "div") => {
      const listeners = new Map();
      const attrs = new Map();
      return {
        id,
        tagName: tag.toUpperCase(),
        value: "",
        textContent: "",
        hidden: false,
        disabled: false,
        children: [],
        addEventListener(type, fn) {
          listeners.set(type, fn);
        },
        setAttribute(k, v) {
          attrs.set(k, String(v));
        },
        getAttribute(k) {
          return attrs.get(k) ?? null;
        },
        removeAttribute(k) {
          attrs.delete(k);
        },
        replaceChildren(...nodes) {
          this.children = nodes;
        },
        focus() {},
        _listeners: listeners,
      };
    };
    const stubEls = new Map(
      [
        ["lang-toggle", "button"],
        ["host-mode-badge", "span"],
        ["outlook-context-pill", "span"],
        ["sample-switcher-box", "div"],
        ["sample-select", "select"],
        ["load-sample-btn", "button"],
        ["read-outlook-btn", "button"],
        ["audit-form", "form"],
        ["audit-submit-btn", "button"],
        ["email-subject", "input"],
        ["email-sender", "input"],
        ["email-body", "textarea"],
        ["audit-as-of", "input"],
        ["invoice-date", "input"],
        ["invoice-amount", "input"],
        ["audit-result", "div"],
        ["status-announcer", "div"],
        ["error-announcer", "div"],
        ["disclaimer-primary", "p"],
        ["disclaimer-secondary", "p"],
        ["session-panel", "div"],
        ["session-form", "form"],
        ["session-token-input", "input"],
        ["session-submit-btn", "button"],
      ].map(([id, tag]) => [id, makeStubEl(id, tag)])
    );
    let itemChangedCallback = null;
    let activeStubItem = {
      subject: "Email A",
      from: { emailAddress: "a@example.com" },
      body: { getAsync: (_t, cb) => cb({ status: "succeeded", value: "Body A" }) },
    };
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevOffice = globalThis.Office;
    const prevFetch = globalThis.fetch;
    try {
      globalThis.document = {
        documentElement: { lang: "vi" },
        getElementById: (id) => stubEls.get(id) || null,
        querySelectorAll: () => [],
      };
      globalThis.window = { Office: null };
      globalThis.Office = {
        AsyncResultStatus: { Succeeded: "succeeded" },
        CoercionType: { Text: "text" },
        EventType: { ItemChanged: "ItemChanged" },
        onReady: (cb) => cb({ host: "Outlook" }),
        context: {
          mailbox: {
            get item() {
              return activeStubItem;
            },
            addHandlerAsync: (_ev, cb) => {
              itemChangedCallback = cb;
            },
          },
        },
      };
      globalThis.window.Office = globalThis.Office;
      globalThis.fetch = async () => ({
        ok: true,
        json: async () => ({ mode: "offline", default_as_of_date: "2026-07-01" }),
      });

      initTaskpaneUi();
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(stubEls.get("email-subject").value, "Email A");
      assert.equal(stubEls.get("audit-submit-btn").disabled, false);

      // Simulate stale fields & rendered result left over from Email A
      stubEls.get("audit-as-of").value = "2024-01-01";
      stubEls.get("invoice-date").value = "2025-06-30";
      stubEls.get("invoice-amount").value = "999999";
      stubEls.get("audit-result").children = [{ stale: true }];
      stubEls.get("audit-result").hidden = false;

      // Switch to Email B and fire ItemChanged
      activeStubItem = {
        subject: "Email B",
        from: { emailAddress: "b@example.com" },
        body: { getAsync: (_t, cb) => cb({ status: "succeeded", value: "Body B" }) },
      };
      assert.equal(typeof itemChangedCallback, "function");
      itemChangedCallback();
      await new Promise((r) => setTimeout(r, 10));

      assert.equal(stubEls.get("email-subject").value, "Email B");
      assert.equal(stubEls.get("email-body").value, "Body B");
      assert.equal(stubEls.get("invoice-amount").value, "");
      assert.equal(stubEls.get("invoice-date").value, "");
      assert.equal(stubEls.get("audit-as-of").value, formatVietnamTodayIso());
      assert.equal(stubEls.get("audit-result").hidden, true);
      assert.equal(stubEls.get("audit-result").children.length, 0);
      assert.equal(stubEls.get("audit-submit-btn").disabled, false);
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      globalThis.Office = prevOffice;
      globalThis.fetch = prevFetch;
    }

    // 61. POST /api/outlook/invoice-check returns 400 VALIDATION_ERROR when invoice_date is omitted
    const invCheckServer = createBffServer({ offline: true, quiet: true });
    const invCheckUrl = await listenEphemeral(invCheckServer);
    try {
      const missingDateResp = await fetch(`${invCheckUrl}/api/outlook/invoice-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tax_code: "0101234567", invoice_amount_vnd: 2_000_000 }),
      });
      assert.equal(missingDateResp.status, 400);
      const missingDateJson = await missingDateResp.json();
      assert.equal(missingDateJson.code, "VALIDATION_ERROR");
    } finally {
      await closeServer(invCheckServer);
    }

    // 62. Contract date `hợp đồng số 12, Ngày HĐ: 01/03/2025` must NOT relax Law 48/2024 5M threshold
    const contractHdAudit = await auditEmailCompliance(
      {
        subject: "Thanh toán",
        body: "MST: 0101234567. Căn cứ hợp đồng số 12, Ngày HĐ: 01/03/2025. Đề nghị thanh toán hóa đơn 10.000.000 VNĐ.",
      },
      { offline: true, asOfDate: "2026-02-01" }
    );
    assert.equal(contractHdAudit.invoice_date, "2026-02-01");
    assert.equal(contractHdAudit.overall_verdict, "WARN");
    assert.equal(contractHdAudit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    assert.ok(contractHdAudit.invoice_date_warning);

    // 63. Malformed mixed-separator amounts (`6.500,000 VNĐ`, `VND 6.500,000`, `VND 6,500.000`, `Tổng cộng: 6.500,000`) fail closed to WARN
    for (const mixedMalformedBody of [
      "MST: 0101234567. Giá trị 6.500,000 VNĐ.",
      "MST: 0101234567. Payment VND 6.500,000.",
      "MST: 0101234567. Payment VND 6,500.000.",
    ]) {
      const mixedMalformedAudit = await auditEmailCompliance(
        { subject: "Hóa đơn", body: mixedMalformedBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(mixedMalformedAudit.overall_verdict, "WARN", `Expected WARN for: ${mixedMalformedBody}`);
      assert.equal(mixedMalformedAudit.unclassified_amount_warning?.amount_vnd, 6_500_000);
    }
    const labeledMixedAudit = await auditEmailCompliance(
      { subject: "Hóa đơn", body: "MST: 0101234567. Tổng cộng: 6.500,000." },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(labeledMixedAudit.overall_verdict, "WARN");
    assert.equal(labeledMixedAudit.invoice_results[0]?.cashless_gate?.invoice_amount_vnd, 6_500_000);

    // 64. International phone `+84901234567` in signature must NOT trigger false unclassified-amount WARN
    const intlPhoneAudit = await auditEmailCompliance(
      {
        subject: "Hóa đơn",
        body: "MST: 0101234567. Giá trị hóa đơn: 2.000.000 VNĐ.\nSĐT: +84901234567\nLiên hệ: +84987654321",
      },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(intlPhoneAudit.unclassified_amount_warning, null);
    assert.equal(intlPhoneAudit.overall_verdict, "ALLOW");

    // 65. Dot-grouped English scale `6.500 thousand VND` and `Unit: million VND. Total: 1.250` fail closed to WARN
    for (const [dotEngBody, expectedUpper] of [
      ["MST: 0101234567. Invoice total: 6.500 thousand VND", 6_500_000],
      ["MST: 0101234567. Unit: million VND. Total: 1.250", 1_250_000_000],
    ]) {
      const audit = await auditEmailCompliance(
        { subject: "Invoice", body: dotEngBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN", `Expected WARN for: ${dotEngBody}`);
      assert.equal(audit.unclassified_amount_warning?.amount_vnd, expectedUpper);
    }

    // 66. `Thanh toán 12 triệu tài khoản Vietcombank` extracts 12,000,000 & `chuyển khoản` triggers invoice context
    const tkPayAudit = await auditEmailCompliance(
      { subject: "Thanh toán", body: "MST: 0101234567. Thanh toán 12 triệu tài khoản Vietcombank. Phí 200.000 VNĐ." },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(tkPayAudit.overall_verdict, "WARN");
    assert.equal(tkPayAudit.invoice_results[0]?.cashless_gate?.invoice_amount_vnd, 12_000_000);

    const ckAudit = await auditEmailCompliance(
      { subject: "Đề nghị", body: "Đề nghị chuyển khoản 12.000.000 cho NCC, MST: 0101234567." },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(ckAudit.overall_verdict, "WARN");
    assert.equal(ckAudit.unclassified_amount_warning?.amount_vnd, 12_000_000);

    // 67. `Hotline: 0901234567-101` is NOT extracted as a standalone branch MST
    const hotlineExtAudit = await auditEmailCompliance(
      { subject: "Liên hệ", body: "Hotline: 0901234567-101, Fax: 0243822123-102" },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.deepEqual(hotlineExtAudit.extracted.tax_codes, []);
    assert.equal(hotlineExtAudit.overall_verdict, "ALLOW");

    // 68. Stray literal `%` (`VAT 10% ... dos%5Fsk_abc`) must NOT disable percent-encoded dos_sk_ detection
    assert.equal(containsDosApiKey("VAT 10% applies; token=dos%5Fsk_test_123"), true);
    assert.equal(containsDosApiKey("VAT 10% applies; token=dos%255Fsk_test_123"), true);
    assert.throws(() => assertNoClientDosApiKey({ body: "VAT 10% ... dos%5Fsk_test_123" }), /dos_sk_/i);

    // 69. Comma-grouped `triệu` amounts (`Hóa đơn 1,250 triệu`, `Số tiền (triệu đồng): 1,250`) fail closed to WARN
    for (const commaTrieuBody of [
      "MST: 0101234567. Hóa đơn 1,250 triệu.",
      "MST: 0101234567. Số tiền (triệu đồng): 1,250.",
    ]) {
      const audit = await auditEmailCompliance(
        { subject: "Hóa đơn", body: commaTrieuBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN", `Expected ambiguous comma-triệu WARN for: ${commaTrieuBody}`);
      assert.equal(audit.unclassified_amount_warning?.amount_vnd, 1_250_000_000);
    }

    // 70. Extended ISO 4217 FTA partner currencies (`12,000 SEK`, `12,000 INR`) trigger FX WARN with ZERO VND amounts
    for (const ftaFxBody of [
      "MST: 0101234567. Invoice total: 12,000 SEK",
      "MST: 0101234567. Invoice total: 12,000 INR",
    ]) {
      const ext = extractEmailEntities({ subject: "Invoice", body: ftaFxBody });
      assert.deepEqual(ext.invoiceAmountsVnd, [], `Expected zero VND amounts for: ${ftaFxBody}`);
      assert.equal(ext.hasForeignCurrencyAmount, true);
      const audit = await auditEmailCompliance(
        { subject: "Invoice", body: ftaFxBody },
        { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN");
      assert.ok(audit.foreign_currency_warning);
    }

    // 71. Space-grouped unlabeled amount (`Hóa đơn 12 000 000, phí 200.000 VNĐ`) & money-specific lowercase `m` (`Giá trị hóa đơn: 12m`)
    const spaceUnlabeledAudit = await auditEmailCompliance(
      { subject: "Hóa đơn", body: "MST: 0101234567. Hóa đơn 12 000 000, phí 200.000 VNĐ." },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(spaceUnlabeledAudit.overall_verdict, "WARN");
    assert.equal(spaceUnlabeledAudit.unclassified_amount_warning?.amount_vnd, 12_000_000);

    const lowerGiaTriAudit = await auditEmailCompliance(
      { subject: "Hóa đơn", body: "MST: 0101234567. Giá trị hóa đơn: 12m, phí 200.000 VNĐ." },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(lowerGiaTriAudit.overall_verdict, "WARN");
    assert.equal(lowerGiaTriAudit.unclassified_amount_warning?.amount_vnd, 12_000_000);

    // 72. Scaled amounts followed by nouns in invoice/payment context (`12 triệu gói`, `đặt cọc 500 triệu căn hộ`) fail closed to WARN
    for (const [nounPayBody, expectedUpper] of [
      ["MST: 0101234567. Ngày hóa đơn: 10/02/2026. Thanh toán 12 triệu gói bảo trì. Phí 200.000 VNĐ.", 12_000_000],
      ["MST: 0101234567. Ngày hóa đơn: 10/02/2026. Đề nghị đặt cọc 500 triệu căn hộ A12.", 500_000_000],
    ]) {
      const audit = await auditEmailCompliance(
        { subject: "Thanh toán", body: nounPayBody },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN", `Expected WARN for: ${nounPayBody}`);
      assert.equal(audit.unclassified_amount_warning?.amount_vnd, expectedUpper);
    }

    // 73. Short ungrouped VND amount after `tài khoản` (`vào tài khoản 12000000 VND`) fails closed to WARN
    const shortTkVndAudit = await auditEmailCompliance(
      { subject: "Thanh toán", body: "MST: 0101234567. Vui lòng thanh toán vào tài khoản 12000000 VND. Phí 200.000 VNĐ." },
      { offline: true, asOfDate: "2026-07-01", invoiceDate: "2026-07-01" }
    );
    assert.equal(shortTkVndAudit.overall_verdict, "WARN");
    assert.equal(shortTkVndAudit.unclassified_amount_warning?.amount_vnd, 12_000_000);

    // 74. Citation followed directly by en-dash or hyphen (`01/2021/NĐ-CP– hướng dẫn…`, `59/2020/QH14- Luật…`) is extracted & audited
    const dashCitAudit = await auditEmailCompliance(
      { subject: "Hướng dẫn", body: "Áp dụng 01/2021/NĐ-CP\u2013 hướng dẫn đăng ký và 59/2020/QH14- Luật Doanh nghiệp." },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(dashCitAudit.overall_verdict, "HOLD");
    assert.ok(dashCitAudit.citation_results.some((c) => c.citedDocNumber === "01/2021/NĐ-CP"));
    assert.ok(dashCitAudit.citation_results.some((c) => c.citedDocNumber === "59/2020/QH14"));

    // 75. `xăng RON 95`, `phần mềm CAD 2025`, and `Danh mục HS 2022` produce zero false FX or HS warnings
    const benignTechAudit = await auditEmailCompliance(
      { subject: "Kỹ thuật", body: "Định mức xăng RON 95, phần mềm CAD 2025 và Danh mục HS 2022." },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(benignTechAudit.foreign_currency_warning, null);
    assert.deepEqual(benignTechAudit.extracted.hs_codes, []);
    assert.equal(benignTechAudit.overall_verdict, "ALLOW");

    // 76. Table column unit headers (`Thành tiền (nghìn đồng)\nTổng cộng: 12.500`, `Đơn vị tính (nghìn đồng)\nTổng cộng: 12.500`)
    for (const colHeaderBody of [
      "MST: 0101234567\nNgày hóa đơn: 15/07/2025\nThành tiền (nghìn đồng)\nTổng cộng: 12.500",
      "MST: 0101234567\nNgày hóa đơn: 15/07/2025\nĐơn vị tính (nghìn đồng)\nTổng cộng: 12.500",
    ]) {
      const ext = extractEmailEntities({ subject: "Bảng kê", body: colHeaderBody });
      assert.equal(ext.maxInvoiceAmountVnd, 12_500_000, `Expected 12,500,000 from: ${colHeaderBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Bảng kê", body: colHeaderBody },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN");
      assert.equal(audit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    }

    // 77. Unlabeled phone extension `Mr. Nam 0901234567-101`, `PHP 8.2` / `try 2`, and `2.002043.Hồ sơ`
    const unlabeledExtAudit = await auditEmailCompliance(
      { subject: "Kỹ thuật", body: "Mr. Nam 0901234567-101 — Nâng cấp PHP 8.2, try 2 options." },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.deepEqual(unlabeledExtAudit.extracted.tax_codes, []);
    assert.equal(unlabeledExtAudit.foreign_currency_warning, null);
    assert.equal(unlabeledExtAudit.overall_verdict, "ALLOW");

    assert.equal(
      extractEmailEntities({ subject: "Invoice", body: "Invoice total: 12,000 TRY" }).hasForeignCurrencyAmount,
      true
    );

    const tthcNoSpaceExt = extractEmailEntities({
      subject: "TTHC",
      body: "Thủ tục 2.002043.Hồ sơ gồm bản sao giấy phép.",
    });
    assert.deepEqual(tthcNoSpaceExt.procedureCodes, ["2.002043"]);

    // 78. Standalone numeric cell under scaled column header (`Thành tiền (nghìn đồng)\n12.500`) fails closed to WARN
    const cellUnderHeaderAudit = await auditEmailCompliance(
      {
        subject: "Bảng kê",
        body: "MST: 0101234567\nNgày hóa đơn: 15/07/2025\nThành tiền (nghìn đồng)\n12.500\nPhí chuyển khoản: 200.000 VNĐ",
      },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(cellUnderHeaderAudit.overall_verdict, "WARN");
    assert.equal(cellUnderHeaderAudit.unclassified_amount_warning?.amount_vnd, 12_500_000);

    // 79. Labeled totals followed by `Đơn vị thụ hưởng` / `Bộ phận kế toán` are NOT dropped as quantity units
    for (const nonQtyBody of [
      "MST: 0101234567. Ngày hóa đơn: 15/07/2025. Phí 200.000 VNĐ. Tổng thanh toán: 12.000.000 Đơn vị thụ hưởng: Minh Anh",
      "MST: 0101234567. Ngày hóa đơn: 15/07/2025. Phí 200.000 VNĐ. Tổng tiền: 12.000.000 Bộ phận kế toán xử lý.",
    ]) {
      const audit = await auditEmailCompliance(
        { subject: "Thanh toán", body: nonQtyBody },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN", `Expected WARN for: ${nonQtyBody}`);
      assert.equal(audit.invoice_results[0]?.cashless_gate?.invoice_amount_vnd, 12_000_000);
      assert.equal(audit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    }

    // 80. 9+ digit ungrouped payment after `vào tài khoản` warns, and `2 AMD EPYC` stays ALLOW
    const longVaoTkAudit = await auditEmailCompliance(
      {
        subject: "Thanh toán",
        body: "MST: 0101234567. Ngày hóa đơn: 15/07/2025. Vui lòng thanh toán vào tài khoản 120000000 VND. Phí 200.000 VNĐ.",
      },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(longVaoTkAudit.overall_verdict, "WARN");
    assert.equal(longVaoTkAudit.unclassified_amount_warning?.amount_vnd, 120_000_000);

    const amdHardwareAudit = await auditEmailCompliance(
      { subject: "Báo giá", body: "MST: 0101234567. Ngày hóa đơn: 15/07/2025. Báo giá 2 AMD EPYC, giá 2.000.000 VNĐ." },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(amdHardwareAudit.foreign_currency_warning, null);
    assert.equal(amdHardwareAudit.overall_verdict, "ALLOW");

    // 81. Tab-separated table headers (`Thành tiền (nghìn đồng)\tGhi chú`) & tab-separated cells (`Dịch vụ A\t12.500`)
    const tabHeaderAudit = await auditEmailCompliance(
      {
        subject: "Bảng kê",
        body: "MST: 0101234567\nNgày hóa đơn: 15/07/2025\nThành tiền (nghìn đồng)\tGhi chú\nTổng cộng: 12.500",
      },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(tabHeaderAudit.overall_verdict, "WARN");
    assert.equal(tabHeaderAudit.invoice_results[0]?.cashless_gate?.invoice_amount_vnd, 12_500_000);

    const tabRowAudit = await auditEmailCompliance(
      {
        subject: "Bảng kê",
        body: "MST: 0101234567\nNgày hóa đơn: 15/07/2025\nNội dung\tThành tiền (nghìn đồng)\nDịch vụ A\t12.500\nPhí chuyển khoản: 200.000 VNĐ",
      },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(tabRowAudit.overall_verdict, "WARN");
    assert.equal(tabRowAudit.unclassified_amount_warning?.amount_vnd, 12_500_000);

    // 82. 13-digit bank account labeled `TK:` on the line after MST must NOT trigger false unparsed-tax-code WARN
    const tkAfterMstAudit = await auditEmailCompliance(
      {
        subject: "Thông tin công ty",
        body: "MST: 0101234567\nTK: 0011004123456 tại Vietcombank",
      },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(tkAfterMstAudit.unparsed_tax_code_warning, null);
    assert.equal(tkAfterMstAudit.overall_verdict, "ALLOW");

    // 83. Compound Vietnamese shorthand (`12tr500k`, `12tr500k VND`, `12 triệu 500 nghìn`) triggers mandatory cashless WARN
    for (const compoundBody of [
      "MST: 0101234567. Ngày hóa đơn: 01/02/2026. Thanh toán hóa đơn 12tr500k, phí ship 50.000đ",
      "MST: 0101234567. Ngày hóa đơn: 01/02/2026. Thanh toán 12tr500k VND.",
      "MST: 0101234567. Ngày hóa đơn: 01/02/2026. Tổng tiền 12 triệu 500 nghìn đồng.",
    ]) {
      const ext = extractEmailEntities({ subject: "Hóa đơn", body: compoundBody });
      assert.equal(ext.maxInvoiceAmountVnd, 12_500_000, `Expected 12,500,000 from: ${compoundBody}`);
      assert.ok(!ext.invoiceAmountsVnd.includes(500_000), `500k must not be double-parsed in: ${compoundBody}`);
      const audit = await auditEmailCompliance(
        { subject: "Hóa đơn", body: compoundBody },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(audit.overall_verdict, "WARN");
      assert.equal(audit.invoice_results[0]?.cashless_gate?.invoice_amount_vnd, 12_500_000);
      assert.equal(audit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");
    }

    // 84. Preserve distinct claims citing the exact same statute/article so a second false claim is verified and triggers HOLD
    const multiClaimEmail = {
      subject: "Kiểm tra điều khoản hợp đồng",
      body: [
        "Theo Điều 10 Luật 59/2020/QH14, doanh nghiệp xã hội phải duy trì mục tiêu giải quyết vấn đề xã hội, môi trường.",
        "Theo Điều 10 Luật 59/2020/QH14, doanh nghiệp xã hội được miễn hoàn toàn nghĩa vụ đăng ký doanh nghiệp.",
        "Theo Điều 10 Luật 59/2020/QH14, doanh nghiệp xã hội phải duy trì mục tiêu giải quyết vấn đề xã hội, môi trường.",
      ].join("\n"),
    };
    const multiClaimExtracted = extractEmailEntities(multiClaimEmail);
    assert.equal(multiClaimExtracted.citations.length, 2, "Two distinct claims must both be kept while exact duplicate sentence is deduplicated");
    assert.notEqual(multiClaimExtracted.citations[0].claimText, multiClaimExtracted.citations[1].claimText);

    const seenVerifiedClaims = [];
    const mockMultiClaimClient = {
      async verifyCitation({ claimText, citedDocNumber, citedArticle }) {
        seenVerifiedClaims.push({ claimText, citedDocNumber, citedArticle });
        const isFalseClaim = claimText.includes("miễn hoàn toàn nghĩa vụ đăng ký doanh nghiệp");
        return {
          ok: true,
          data: {
            verdict: isFalseClaim ? "contradicted" : "supported",
            citation_exists: true,
            effective_on_date: true,
            confidence: "high",
            evidence_pack: [
              {
                doc_number: "59/2020/QH14",
                node_uri: "vn/luat/2020/59-2020-qh14/dieu-10",
                effectiveness_at_date: "in_force",
                official_url: "https://luat.app/v/vn/luat/2020/59-2020-qh14/dieu-10",
              },
            ],
            related_modifications: [],
          },
        };
      },
    };
    const multiClaimAudit = await auditEmailCompliance(multiClaimEmail, {
      offline: false,
      asOfDate: "2026-07-01",
      client: mockMultiClaimClient,
    });
    assert.equal(seenVerifiedClaims.length, 2, "Both distinct claims for Điều 10 Luật 59/2020/QH14 must be verified");
    assert.equal(multiClaimAudit.citation_results.length, 2);
    assert.equal(multiClaimAudit.citation_results[0].decision, "ALLOW");
    assert.equal(multiClaimAudit.citation_results[1].decision, "HOLD");
    assert.equal(multiClaimAudit.overall_verdict, "HOLD");

    // >20 distinct claims on the same statute/article still respect MAX_EXTRACTED_ITEMS and set entitiesTruncated = true
    const over20ClaimsBody = Array.from(
      { length: 22 },
      (_, idx) => `Khẳng định số ${idx + 1} theo Điều 10 Luật 59/2020/QH14 về nghĩa vụ doanh nghiệp ${idx + 1}.`
    ).join("\n");
    const over20ClaimsExt = extractEmailEntities({ subject: "Rà soát", body: over20ClaimsBody });
    assert.equal(over20ClaimsExt.citations.length, 20);
    assert.equal(over20ClaimsExt.entitiesTruncated, true);

    // 85. Multi-invoice VND split-invoice aggregation WARN under Law 48/2024/QH15 (5,000,000 VND)
    const twoSame3MBody =
      "MST: 0101234567.\nNgày hóa đơn: 15/08/2025.\nHóa đơn 1: 3.000.000 VNĐ.\nHóa đơn 2: 3.000.000 VNĐ.";
    const twoSame3MExt = extractEmailEntities({ subject: "Đề nghị thanh toán", body: twoSame3MBody });
    assert.deepEqual(twoSame3MExt.invoiceAmountOccurrencesVnd, [3_000_000, 3_000_000]);
    assert.equal(twoSame3MExt.invoiceAmountSumVnd, 6_000_000);

    const twoSame3MAudit = await auditEmailCompliance(
      { subject: "Đề nghị thanh toán", body: twoSame3MBody },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(twoSame3MAudit.overall_verdict, "WARN");
    assert.ok(twoSame3MAudit.multi_invoice_warning, "Two 3M VND invoices without same_day_total_vnd must emit multi_invoice_warning");
    assert.equal(twoSame3MAudit.multi_invoice_warning.sum_vnd, 6_000_000);
    assert.equal(twoSame3MAudit.multi_invoice_warning.meets_threshold, true);

    const twoDistinct55MAudit = await auditEmailCompliance(
      {
        subject: "Thanh toán 2 hóa đơn",
        body: "MST: 0101234567.\nNgày hóa đơn: 15/08/2025.\nHóa đơn A: 3.000.000 VNĐ.\nHóa đơn B: 2.500.000 VNĐ.",
      },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(twoDistinct55MAudit.overall_verdict, "WARN");
    assert.equal(twoDistinct55MAudit.multi_invoice_warning?.sum_vnd, 5_500_000);

    // Explicit sameDayTotalVnd clears multi_invoice_warning (handled directly by cashless gate)
    const explicitSameDayAudit = await auditEmailCompliance(
      { subject: "Đề nghị thanh toán", body: twoSame3MBody },
      { offline: true, asOfDate: "2026-07-01", sameDayTotalVnd: 6_000_000 }
    );
    assert.equal(explicitSameDayAudit.multi_invoice_warning, null);
    assert.equal(explicitSameDayAudit.invoice_results[0]?.cashless_gate?.cashless_proof_required, "mandatory");

    // Repeating a single 3M invoice amount in both Subject and Body must NOT false-positive
    const repeatedSubjectBodyAudit = await auditEmailCompliance(
      {
        subject: "Thanh toán hóa đơn 3.000.000 VNĐ",
        body: "MST: 0101234567. Ngày hóa đơn: 15/08/2025. Đề nghị thanh toán 3.000.000 VNĐ.",
      },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(repeatedSubjectBodyAudit.multi_invoice_warning, null);
    assert.equal(repeatedSubjectBodyAudit.overall_verdict, "ALLOW");

    // 85b. Adversarial P1 regressions for multi-invoice overlap deduplication:
    // - Vietnamese dot-thousands `k` (`3.000k VNĐ` + `2.500k VNĐ`, `VND 3.000k` + `VND 2.500k`, `Invoice total: 3.000k`)
    //   must fail-closed upgrade overlapping spans to 3,000,000 + 2,500,000 = 5,500,000 -> WARN
    // - Parenthetical amounts inside labeled totals (`Tổng: 3.000.000 (chưa gồm 2.500.000 VNĐ)`,
    //   `Tổng (gồm HĐ1 2.500.000 VNĐ): 3.000.000`, `Tổng (gồm HĐ1 2.500.000 VNĐ): 3M`) must NOT collide on span -> WARN
    for (const splitBody of [
      "MST: 0101234567.\nNgày hóa đơn: 15/08/2025.\nHóa đơn 1: 3.000k VNĐ.\nHóa đơn 2: 2.500k VNĐ.",
      "MST: 0101234567.\nNgày hóa đơn: 15/08/2025.\nInvoice 1: VND 3.000k.\nInvoice 2: VND 2.500k.",
      "MST: 0101234567.\nNgày hóa đơn: 15/08/2025.\nInvoice total: 3.000k.\nInvoice total: 2.500k.",
      "MST: 0101234567.\nNgày hóa đơn: 15/08/2025.\nTổng: 3.000.000 (chưa gồm 2.500.000 VNĐ).",
      "MST: 0101234567.\nNgày hóa đơn: 15/08/2025.\nTổng (gồm HĐ1 2.500.000 VNĐ): 3.000.000.",
      "MST: 0101234567.\nNgày hóa đơn: 15/08/2025.\nTổng (gồm HĐ1 2.500.000 VNĐ): 3M.",
    ]) {
      const splitAudit = await auditEmailCompliance(
        { subject: "Đề nghị thanh toán", body: splitBody },
        { offline: true, asOfDate: "2026-07-01" }
      );
      assert.equal(splitAudit.overall_verdict, "WARN", `Expected WARN for split-invoice body: ${splitBody}`);
      assert.ok(splitAudit.multi_invoice_warning, `Expected multi_invoice_warning for: ${splitBody}`);
      assert.equal(splitAudit.multi_invoice_warning.sum_vnd, 5_500_000, `Expected 5,500,000 sum for: ${splitBody}`);
      assert.equal(splitAudit.multi_invoice_warning.meets_threshold, true);
    }

    // Verify taskpane renderer outputs multi_invoice_warning banner in both VI and EN using pure DOM nodes
    const makeStubDoc = () => ({
      createElement(tag) {
        return {
          tagName: tag.toUpperCase(),
          className: "",
          textContent: "",
          attrs: {},
          children: [],
          setAttribute(k, v) {
            this.attrs[k] = v;
          },
          appendChild(child) {
            this.children.push(child);
            return child;
          },
          replaceChildren(...nodes) {
            this.children = nodes;
          },
        };
      },
    });
    for (const renderLang of ["vi", "en"]) {
      const stubDoc = makeStubDoc();
      const stubContainer = stubDoc.createElement("div");
      renderAuditReportInto(stubContainer, twoSame3MAudit, renderLang, stubDoc);
      const renderedTexts = stubContainer.children.map((n) => n.textContent || "");
      assert.ok(
        renderedTexts.some((t) => t === twoSame3MAudit.multi_invoice_warning[renderLang]),
        `renderAuditReportInto must render multi_invoice_warning banner in ${renderLang}`
      );
    }

    // 86. >20 undotted HS codes in a labeled HS list must trigger entitiesTruncated = true and WARN
    const hs21List = Array.from({ length: 21 }, (_, idx) => String(85171300 + idx)).join(", ");
    const hs21Ext = extractEmailEntities({
      subject: "Danh mục mã HS nhập khẩu",
      body: `Mã HS: ${hs21List}`,
    });
    assert.equal(hs21Ext.hsCodes.length, 20);
    assert.equal(hs21Ext.entitiesTruncated, true, "21st undotted HS code must reach pushHs and trigger entitiesTruncated");
    const hs21Audit = await auditEmailCompliance(
      { subject: "Danh mục mã HS nhập khẩu", body: `Mã HS: ${hs21List}` },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(hs21Audit.overall_verdict, "WARN");
    assert.ok(hs21Audit.truncation_warning, "21-item undotted HS list must emit truncation_warning");
  });
});
