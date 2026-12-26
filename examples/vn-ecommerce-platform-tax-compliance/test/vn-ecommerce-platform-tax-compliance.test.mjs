/**
 * Comprehensive Unit & Integration Test Suite for
 * `examples/vn-ecommerce-platform-tax-compliance` (Issue #663).
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  auditPolicyDocument,
  auditSettlementBatch,
  buildOfflineEcommerceTaxImpact,
  computeDecree117Withholding,
  computePlatformWithholding,
  DECREE_117_RATES,
  DECREE_252_ART44_2B_FALLBACK_RATE,
  DosLawEcommerceClient,
  extractLegalCitations,
  OFFLINE_STATUTE_FIXTURES,
  resolveEcommerceTaxTimeline,
  verifyCitationOffline,
} from "../src/auditor.mjs";
import { parseCliArgs, runCli, shouldFailOnSeverity } from "../src/cli.mjs";
import { parseCsvRows, parseSettlementFeed } from "../src/parser.mjs";
import {
  buildSarifReport,
  formatCsvReport,
  formatJsonReport,
  formatMarkdownReport,
  SARIF_SCHEMA_URL,
} from "../src/reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  containsDosApiKey,
  fetchJsonStrict,
  formatVietnamIsoDate,
  isSsrfBlockedHost,
  neutralizeCsvFormula,
  redactObjectDeep,
  redactSecrets,
  resolveSafeWorkspacePath,
  sanitizeOfficialLegalUrl,
  validateDosLawBaseUrl,
  validateVietnamCccd,
  validateVietnamMst,
} from "../src/security.mjs";
import { createEcommerceTaxServer } from "../src/server.mjs";

const STARTER_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

describe("Decree 117/2025/NĐ-CP Withholding Engine & Statutory Timelines", () => {
  it("computes exact VAT & PIT rates for all 6 (supply_category, residency_status) combinations", () => {
    assert.deepEqual(DECREE_117_RATES.goods, { vat_pct: 1, pit_resident_pct: 0.5, pit_non_resident_pct: 1 });
    assert.deepEqual(DECREE_117_RATES.services, { vat_pct: 5, pit_resident_pct: 2, pit_non_resident_pct: 5 });
    assert.deepEqual(DECREE_117_RATES.transport_or_attached_services, {
      vat_pct: 3,
      pit_resident_pct: 1.5,
      pit_non_resident_pct: 2,
    });

    const cases = [
      ["goods", "resident", 10_000_000, 100_000, 50_000],
      ["goods", "non_resident", 10_000_000, 100_000, 100_000],
      ["services", "resident", 10_000_000, 500_000, 200_000],
      ["services", "non_resident", 10_000_000, 500_000, 500_000],
      ["transport_or_attached_services", "resident", 10_000_000, 300_000, 150_000],
      ["transport_or_attached_services", "non_resident", 10_000_000, 300_000, 200_000],
    ];

    for (const [supplyCategory, residencyStatus, gross, expVat, expPit] of cases) {
      const res = computeDecree117Withholding({
        sellerType: "household_business",
        residencyStatus,
        supplyCategory,
        grossRevenueVnd: gross,
        platformHasPayment: true,
        settlementDate: "2025-07-01",
      });
      assert.equal(res.withholding_applicable, true);
      assert.equal(res.expected_vat_vnd, expVat);
      assert.equal(res.expected_pit_vnd, expPit);
      assert.equal(res.expected_total_withheld_vnd, expVat + expPit);
    }
  });

  it("handles corporate exclusion, non-payment platforms, and pre-2025-07-01 cutover", () => {
    const corp = computeDecree117Withholding({
      sellerType: "corporate",
      residencyStatus: null,
      supplyCategory: "goods",
      grossRevenueVnd: 10_000_000,
      platformHasPayment: true,
      settlementDate: "2026-07-15",
    });
    assert.equal(corp.withholding_applicable, false);
    assert.equal(corp.reason, "CORPORATE_SELLER_EXCLUDED");
    assert.equal(corp.expected_total_withheld_vnd, 0);

    const pre = computeDecree117Withholding({
      sellerType: "individual",
      residencyStatus: "resident",
      supplyCategory: "goods",
      grossRevenueVnd: 10_000_000,
      platformHasPayment: true,
      settlementDate: "2025-06-30",
    });
    assert.equal(pre.withholding_applicable, false);
    assert.equal(pre.reason, "PRE_DECREE_117_CUTOVER");

    const nonPay = computeDecree117Withholding({
      sellerType: "individual",
      residencyStatus: "resident",
      supplyCategory: "goods",
      grossRevenueVnd: 10_000_000,
      platformHasPayment: false,
      settlementDate: "2026-07-15",
    });
    assert.equal(nonPay.withholding_applicable, false);
    assert.equal(nonPay.reason, "NON_PAYMENT_PLATFORM_SELLER_SELF_DECLARE");

    // Unknown/invalid sellerType must NOT compute mandatory withholding or inflate expected totals
    const unknownSeller = computeDecree117Withholding({
      sellerType: "unknown",
      residencyStatus: "resident",
      supplyCategory: "goods",
      grossRevenueVnd: 10_000_000,
      platformHasPayment: true,
      settlementDate: "2026-07-15",
    });
    assert.equal(unknownSeller.withholding_applicable, null);
    assert.equal(unknownSeller.reason, "INSUFFICIENT_OR_INVALID_INPUTS");
    assert.equal(unknownSeller.expected_vat_vnd, null);
    assert.equal(unknownSeller.expected_pit_vnd, null);
  });

  it("resolves point-in-time statutory timelines across 2024, 2025, and 2026 cutovers", () => {
    const t2024 = resolveEcommerceTaxTimeline("2024-06-15");
    assert.equal(t2024.consumer_protection_law, "59/2010/QH12");
    assert.equal(t2024.decree_117_2025_active, false);
    assert.equal(t2024.cashless_threshold_vnd, 20_000_000);
    assert.equal(t2024.operative_einvoice_decree, "123/2020/NĐ-CP");
    assert.equal(t2024.enterprise_registration_decree, "01/2021/NĐ-CP");

    const t2025June = resolveEcommerceTaxTimeline("2025-06-15");
    assert.equal(t2025June.consumer_protection_law, "19/2023/QH15");
    assert.equal(t2025June.amending_einvoice_decree, "70/2025/NĐ-CP");
    assert.equal(t2025June.decree_117_2025_active, false);
    assert.equal(t2025June.cashless_threshold_vnd, 20_000_000);

    const t2025July = resolveEcommerceTaxTimeline("2025-07-01");
    assert.equal(t2025July.decree_117_2025_active, true);
    assert.equal(t2025July.vat_law, "48/2024/QH15");
    assert.equal(t2025July.cashless_threshold_vnd, 5_000_000);
    assert.equal(t2025July.enterprise_registration_decree, "168/2025/NĐ-CP");
    assert.equal(t2025July.tax_administration_law, "38/2019/QH14");

    const t2026Jan = resolveEcommerceTaxTimeline("2026-01-01");
    assert.equal(t2026Jan.tax_administration_law, "38/2019/QH14");
    assert.equal(t2026Jan.hkd_law_108_art_52_active, true);
    assert.equal(t2026Jan.operative_einvoice_decree, "123/2020/NĐ-CP");

    const t2026July = resolveEcommerceTaxTimeline("2026-07-01");
    assert.equal(t2026July.tax_administration_law, "108/2025/QH15");
    assert.equal(t2026July.hkd_law_108_art_52_active, true);
    assert.equal(t2026July.operative_einvoice_decree, "254/2026/NĐ-CP");
    assert.equal(t2026July.amending_einvoice_decree, null);

    // Law 38/2019/QH14 remains generally effective until 2026-07-01; Law 108/2025 Art. 52 is effective from 2026-01-01
    const law38Feb2026 = verifyCitationOffline(
      { kind: "doc_number", raw: "38/2019/QH14", citedDocNumber: "38/2019/QH14", line: 1 },
      "2026-02-15"
    );
    assert.equal(law38Feb2026.status, "EFFECTIVE");
    const law38Jul2026 = verifyCitationOffline(
      { kind: "doc_number", raw: "38/2019/QH14", citedDocNumber: "38/2019/QH14", line: 1 },
      "2026-07-01"
    );
    assert.equal(law38Jul2026.status, "EXPIRED");
    const law108Art52Feb2026 = verifyCitationOffline(
      {
        kind: "doc_number",
        raw: "108/2025/QH15",
        citedDocNumber: "108/2025/QH15",
        citedArticle: "Điều 52",
        claimText: "Điều 52 Luật 108/2025/QH15",
        line: 1,
      },
      "2026-02-15"
    );
    assert.equal(law108Art52Feb2026.status, "EFFECTIVE");

    const law108Article52Feb2026 = verifyCitationOffline(
      {
        kind: "doc_number",
        raw: "108/2025/QH15",
        citedDocNumber: "108/2025/QH15",
        citedArticle: "Article 52",
        claimText: "Article 52 of Law 108/2025/QH15",
        line: 1,
      },
      "2026-02-15"
    );
    assert.equal(law108Article52Feb2026.status, "EFFECTIVE");
    // Điều 10 on a line mentioning another statute's Art. 52 must NOT inherit Art. 52 early effectiveness
    const law108Art10Feb2026 = verifyCitationOffline(
      {
        kind: "doc_number",
        raw: "108/2025/QH15",
        citedDocNumber: "108/2025/QH15",
        citedArticle: "Điều 10",
        claimText: "See Art. 52 of another law and Điều 10 Luật 108/2025/QH15",
        line: 1,
      },
      "2026-02-15"
    );
    assert.equal(law108Art10Feb2026.status, "NOT_YET_EFFECTIVE");

    // Law 48/2024/QH15 is AMENDED by 90/2025/QH15 (2025-07-01) and 149/2025/QH15 (2026-01-01)
    const law48Amended = verifyCitationOffline(
      { kind: "doc_number", raw: "48/2024/QH15", citedDocNumber: "48/2024/QH15", line: 1 },
      "2026-07-15"
    );
    assert.equal(law48Amended.status, "AMENDED");
    assert.equal(law48Amended.verified, true);
    assert.ok(law48Amended.warnings[0].includes("90/2025/QH15"));
    assert.ok(law48Amended.warnings[0].includes("149/2025/QH15"));
  });

  it("validates Vietnam enterprise MST weighted mod-11 check digits and 12-digit CCCD", () => {
    assert.equal(validateVietnamMst("0100112437").valid, true);
    assert.equal(validateVietnamMst("0101234565").valid, true);
    assert.equal(validateVietnamMst("0101234565-001").valid, true);
    assert.equal(validateVietnamMst("0101234565001").valid, true);
    assert.equal(validateVietnamMst("0101234565001").tax_code, "0101234565-001");
    assert.equal(validateVietnamMst("0101234569").valid, false);
    assert.equal(validateVietnamMst("0101234569").reason, "INVALID_MST_CHECK_DIGIT");
    assert.equal(validateVietnamMst("0101234565-000").valid, false);
    assert.equal(validateVietnamMst("001095012345").valid, false); // 12-digit CCCD is NOT corporate MST

    assert.equal(validateVietnamCccd("001095012345").valid, true);
    assert.equal(validateVietnamCccd("099095012345").valid, false); // Invalid province code > 96
  });
});

describe("Parser, Settlement Batch Auditor & Policy Auditor (Offline Mode)", () => {
  it("parses RFC 4180 CSV with BOM, quoted commas/newlines, escapes, and rejects prototype pollution & dot-grouped VND", () => {
    const csv =
      '\uFEFForder_id,__proto__,seller_type,gross_revenue_vnd,seller_name\r\n' +
      'ORD-1,evil,household_business,5000000,"Shop ""An Khang"", Q.1"\r\n';
    const rows = parseCsvRows(csv);
    assert.equal(rows.length, 2);
    assert.equal(rows[1][4], 'Shop "An Khang", Q.1');

    const parsed = parseSettlementFeed(csv, { format: "csv" });
    assert.equal(parsed.orders.length, 1);
    assert.equal(({}).polluted, undefined);
    assert.equal(parsed.orders[0].gross_revenue_vnd, 5_000_000);

    // Dot-grouped thousands like "5.000.000" must parse as NaN (fail-closed)
    const ambiguous = parseSettlementFeed(
      "order_id,seller_type,gross_revenue_vnd\nORD-2,household_business,5.000.000\n",
      { format: "csv" }
    );
    assert.ok(Number.isNaN(ambiguous.orders[0].gross_revenue_vnd));

    // UTF-8 BOM-prefixed JSON settlement input parses cleanly
    const bomJson = parseSettlementFeed(
      '\uFEFF{"orders":[{"order_id":"BOM-1","seller_type":"corporate","gross_revenue_vnd":1000000}]}'
    );
    assert.equal(bomJson.orders[0].order_id, "BOM-1");
  });

  it("audits sample Shopee/TikTok CSV settlement batch with exact HOLD/WARN/ALLOW gates", async () => {
    const report = await auditSettlementBatch({
      filePath: "samples/shopee-tiktok-settlement-batch.csv",
      workspaceRoot: STARTER_ROOT,
      asOfDate: "2026-07-15",
      offline: true,
      includeImpact: true,
    });

    assert.equal(report.decision, "HOLD");
    assert.equal(report.batch.orderCount, 7);
    assert.equal(report.batch.decisionCounts.allow, 2);
    assert.equal(report.batch.decisionCounts.warn, 1);
    assert.equal(report.batch.decisionCounts.hold, 4);
    assert.equal(report.totals.total_shortfall_vnd, 600_000);

    const byId = new Map(report.orders.map((o) => [o.order_id, o]));
    assert.equal(byId.get("SHP-2026-001").decision, "ALLOW");
    assert.equal(byId.get("SHP-2026-001").seller_id_validation.value, "********2345"); // CCCD masked
    assert.equal(byId.get("TTS-2026-002").decision, "HOLD");
    assert.equal(byId.get("TTS-2026-002").seller_id_validation.value, "*****7766"); // Passport masked
    assert.ok(byId.get("TTS-2026-002").findings.some((f) => f.ruleId === "decree-117-under-withholding"));
    assert.ok(byId.get("SHP-2026-003").findings.some((f) => f.ruleId === "seller-identity-missing-or-invalid"));
    assert.equal(byId.get("TTS-2026-004").decision, "ALLOW");
    assert.ok(byId.get("SHP-2026-005").findings.some((f) => f.ruleId === "corporate-seller-tax-risk-adverse"));
    assert.ok(byId.get("SHP-2026-005").findings.some((f) => f.ruleId === "law-48-2024-cashless-threshold-violation"));
    assert.ok(byId.get("SHP-2026-005").findings.some((f) => f.ruleId === "corporate-einvoice-missing"));
    assert.equal(byId.get("CLS-2026-006").decision, "WARN");
    assert.ok(byId.get("CLS-2026-006").findings.some((f) => f.ruleId === "decree-117-non-payment-self-declaration"));
    assert.ok(byId.get("SHP-2026-007").findings.some((f) => f.ruleId === "corporate-seller-improper-withholding"));
    assert.ok(byId.get("SHP-2026-007").findings.some((f) => f.ruleId === "corporate-mst-invalid"));
    assert.equal(report.complianceImpact.human_review_required, true);
  });

  it("audits compliant settlement batch as ALLOW with 0 findings and Lazada JSON batch with pre-cutover & Law 108 transition", async () => {
    const clean = await auditSettlementBatch({
      filePath: "samples/settlement-batch-compliant.json",
      workspaceRoot: STARTER_ROOT,
      asOfDate: "2026-07-15",
      offline: true,
    });
    assert.equal(clean.decision, "ALLOW");
    assert.equal(clean.summary.totalFindings, 0);

    const lazada = await auditSettlementBatch({
      filePath: "samples/lazada-seller-settlement-batch.json",
      workspaceRoot: STARTER_ROOT,
      asOfDate: "2026-07-15",
      offline: true,
    });
    assert.equal(lazada.decision, "HOLD");
    const byId = new Map(lazada.orders.map((o) => [o.order_id, o]));
    assert.ok(byId.get("LZD-2026-101").findings.some((f) => f.ruleId === "hkd-law-108-2025-presumptive-obsolete"));
    assert.equal(byId.get("LZD-2026-102").decision, "ALLOW");
    // Explicit batch --as-of must NEVER overwrite LZD-2025-PRE-103's real 2025-06-15 settlement_date
    assert.equal(byId.get("LZD-2025-PRE-103").settlement_date, "2025-06-15");
    assert.equal(byId.get("LZD-2025-PRE-103").decision, "ALLOW");
    assert.equal(byId.get("LZD-2025-PRE-103").withholding.reason, "PRE_DECREE_117_CUTOVER");

    // Verify invalid row date is caught even with explicit asOfDate, plus Vietnamese hkd_tax_method,
    // fail-closed corporate einvoice_issued (missing/"chưa"), CSV co-occurring headers & physical SARIF line numbers
    const edgeCsv =
      "stt,ma_don_hang,order_date,settlement_date,seller_type,residency_status,seller_tax_id,seller_cccd,supply_category,gross_revenue_vnd,vat_withheld_vnd,pit_withheld_vnd,payment_method,einvoice_issued,phuong_phap_tinh_thue,seller_name\r\n" +
      '1,EDGE-1,2026-07-01,2026-07-15,household_business,resident,,001095012345,goods,10000000,100000,50000,platform_escrow,true,"Thuế khoán","Shop\nMultiline"\r\n' +
      "2,EDGE-2,2026-07-01,2026-07-15,corporate,,0101234565,,goods,4000000,0,0,bank_transfer,chưa,,Corp Missing Einv\r\n" +
      "3,EDGE-3,2026-07-01,not-a-date,corporate,,0101234565,,goods,4000000,0,0,bank_transfer,,,Corp Bad Date\r\n" +
      "4,EDGE-4,2026-07-01,2026-07-15,household_business,resident,,001095012345,goods,10000000,100000,50000,platform_escrow,true,unknown_method,Shop Bad Method\r\n";

    const edgeRes = await auditSettlementBatch({
      input: edgeCsv,
      format: "csv",
      asOfDate: "2026-07-15",
      offline: true,
    });
    assert.equal(edgeRes.decision, "HOLD");
    const edgeMap = new Map(edgeRes.orders.map((o) => [o.order_id, o]));
    assert.equal(edgeMap.get("EDGE-1").settlement_date, "2026-07-15");
    assert.ok(edgeMap.get("EDGE-1").findings.some((f) => f.ruleId === "hkd-law-108-2025-presumptive-obsolete"));
    assert.equal(edgeMap.get("EDGE-1").findings[0].line, 2); // Physical line 2 (after header on line 1)
    assert.ok(edgeMap.get("EDGE-2").findings.some((f) => f.ruleId === "corporate-einvoice-unverified"));
    assert.equal(edgeMap.get("EDGE-2").findings[0].line, 4); // Shifted past multiline row (lines 2-3)
    assert.ok(edgeMap.get("EDGE-3").findings.some((f) => f.ruleId === "settlement-date-invalid"));
    assert.ok(edgeMap.get("EDGE-3").findings.some((f) => f.ruleId === "corporate-einvoice-unverified"));
    assert.ok(edgeMap.get("EDGE-4").findings.some((f) => f.ruleId === "hkd-tax-method-invalid"));

    // Blank higher-priority alias column must NEVER erase a populated lower-priority alias column (both column orders)
    const aliasOrder1 =
      "order_id,phuong_phap_tinh_thue,hkd_tax_method,seller_type,residency_status,seller_cccd,supply_category,gross_revenue_vnd,vat_withheld_vnd,pit_withheld_vnd,settlement_date\r\n" +
      'AL-1,"Thuế khoán",,household_business,resident,001095012345,goods,10000000,100000,50000,2026-07-15\r\n';
    const aliasOrder2 =
      "order_id,hkd_tax_method,phuong_phap_tinh_thue,seller_type,residency_status,seller_cccd,supply_category,gross_revenue_vnd,vat_withheld_vnd,pit_withheld_vnd,settlement_date\r\n" +
      'AL-2,,"Thuế khoán",household_business,resident,001095012345,goods,10000000,100000,50000,2026-07-15\r\n';
    const alRes1 = await auditSettlementBatch({ input: aliasOrder1, format: "csv", offline: true });
    const alRes2 = await auditSettlementBatch({ input: aliasOrder2, format: "csv", offline: true });
    assert.ok(alRes1.allFindings.some((f) => f.ruleId === "hkd-law-108-2025-presumptive-obsolete"));
    assert.ok(alRes2.allFindings.some((f) => f.ruleId === "hkd-law-108-2025-presumptive-obsolete"));

    // Unrecognized per-row cited_doc_number & malformed annual_revenue_vnd & invalid envelope platform_has_payment / as_of_date
    const failClosedJson = await auditSettlementBatch({
      input: {
        batch_id: "FAIL-CLOSED-EDGE",
        platform_has_payment: "maybe",
        orders: [
          {
            order_id: "FC-1",
            seller_type: "household_business",
            residency_status: "resident",
            seller_cccd: "001095012345",
            supply_category: "goods",
            gross_revenue_vnd: 10_000_000,
            vat_withheld_vnd: 100_000,
            pit_withheld_vnd: 50_000,
            annual_revenue_vnd: "1.200.000.000",
            cited_doc_number: "Nghị định 117",
            settlement_date: "2026-07-15",
            einvoice_issued: false,
          },
        ],
      },
      offline: true,
    });
    assert.equal(failClosedJson.decision, "HOLD");
    assert.ok(failClosedJson.allFindings.some((f) => f.ruleId === "platform-payment-flag-invalid"));
    assert.ok(failClosedJson.allFindings.some((f) => f.ruleId === "annual-revenue-invalid"));
    assert.ok(failClosedJson.allFindings.some((f) => f.ruleId === "citation-unrecognized"));
    assert.equal(failClosedJson.citations.totalCitations, 1);

    // JSON findings (including recognized expired citations) omit fake physical region in SARIF and rely on logicalLocations
    const expiredCitJson = await auditSettlementBatch({
      input: {
        settlement_date: "2025-06-15",
        orders: [
          {
            order_id: "ENV-PRE-1",
            seller_type: "individual",
            residency_status: "resident",
            seller_cccd: "001095012345",
            supply_category: "goods",
            gross_revenue_vnd: 5_000_000,
            vat_withheld_vnd: 0,
            pit_withheld_vnd: 0,
            cited_doc_number: "59/2010/QH12",
          },
        ],
      },
      asOfDate: "2026-07-15",
      includeImpact: true,
      offline: true,
    });
    // Envelope settlement_date (2025-06-15) must NOT be overwritten by explicit --as-of (2026-07-15)
    assert.equal(expiredCitJson.orders[0].settlement_date, "2025-06-15");
    assert.equal(expiredCitJson.orders[0].withholding.reason, "PRE_DECREE_117_CUTOVER");
    const expiredJsonSarif = buildSarifReport(expiredCitJson);
    assert.equal(expiredJsonSarif.runs[0].results[0].locations[0].physicalLocation.region, undefined);

    // Pre-2025-06-30 asOfDate with includeImpact:true must clamp dateA and never throw
    const preCutoverBatch = await auditSettlementBatch({
      filePath: "samples/settlement-batch-compliant.json",
      workspaceRoot: STARTER_ROOT,
      asOfDate: "2025-06-15",
      includeImpact: true,
      offline: true,
    });
    assert.equal(preCutoverBatch.complianceImpact.date_a, "2025-06-15");
    assert.equal(preCutoverBatch.complianceImpact.date_b, "2025-06-15");

    const preCutoverPolicy = await auditPolicyDocument({
      filePath: "samples/platform-seller-policy-compliant.md",
      workspaceRoot: STARTER_ROOT,
      asOfDate: "2025-06-15",
      includeImpact: true,
      offline: true,
    });
    assert.equal(preCutoverPolicy.complianceImpact.date_a, "2025-06-15");
    assert.equal(preCutoverPolicy.complianceImpact.date_b, "2025-06-15");

    // Missing settlement_date (neither row nor envelope) must fail closed even with pre-cutover --as-of
    const undatedOrder = await auditSettlementBatch({
      input: {
        orders: [
          {
            order_id: "NO-DATE-1",
            seller_type: "household_business",
            residency_status: "resident",
            seller_cccd: "001095012345",
            supply_category: "goods",
            gross_revenue_vnd: 5_000_000,
            vat_withheld_vnd: 0,
            pit_withheld_vnd: 0,
          },
        ],
      },
      asOfDate: "2025-06-15",
      offline: true,
    });
    assert.equal(undatedOrder.decision, "HOLD");
    assert.ok(undatedOrder.allFindings.some((f) => f.ruleId === "settlement-date-missing"));

    // Unknown valid MST in offline mode must fail closed (status_unverified -> HOLD), never fabricate clean active profile
    const unknownOfflineCorp = await auditSettlementBatch({
      input: {
        orders: [
          {
            order_id: "UNK-CORP-1",
            seller_type: "corporate",
            seller_tax_id: "0312345673",
            supply_category: "goods",
            gross_revenue_vnd: 4_000_000,
            vat_withheld_vnd: 0,
            pit_withheld_vnd: 0,
            settlement_date: "2026-07-15",
            payment_method: "bank_transfer",
            einvoice_issued: true,
          },
        ],
      },
      offline: true,
    });
    assert.equal(unknownOfflineCorp.decision, "HOLD");
    assert.equal(unknownOfflineCorp.orders[0].business_risk.overall_status, "status_unverified");
    assert.ok(
      unknownOfflineCorp.allFindings.some((f) => f.ruleId === "corporate-seller-tax-risk-unverified")
    );

    // High-revenue HKD with missing/unverified einvoice_issued (including 2025-06-15 Decree 70 window),
    // HKD omitting annual_revenue_vnd with einvoice_issued=false, and non-payment platform over-withholding
    const unverifiedHkdEinv = await auditSettlementBatch({
      input: {
        orders: [
          {
            order_id: "HKD-UNV-1",
            seller_type: "household_business",
            residency_status: "resident",
            seller_cccd: "001095012345",
            supply_category: "goods",
            gross_revenue_vnd: 10_000_000,
            vat_withheld_vnd: 100_000,
            pit_withheld_vnd: 50_000,
            annual_revenue_vnd: 1_500_000_000,
            settlement_date: "2026-07-15",
          },
          {
            order_id: "HKD-DEC70-2025",
            seller_type: "household_business",
            residency_status: "resident",
            seller_cccd: "001095012345",
            supply_category: "goods",
            gross_revenue_vnd: 10_000_000,
            vat_withheld_vnd: 100_000,
            pit_withheld_vnd: 50_000,
            annual_revenue_vnd: 1_500_000_000,
            einvoice_issued: false,
            settlement_date: "2025-08-15",
          },
          {
            order_id: "HKD-NO-ANNREV",
            seller_type: "household_business",
            residency_status: "resident",
            seller_cccd: "001095012345",
            supply_category: "goods",
            gross_revenue_vnd: 10_000_000,
            vat_withheld_vnd: 100_000,
            pit_withheld_vnd: 50_000,
            einvoice_issued: false,
            settlement_date: "2026-07-15",
          },
          {
            order_id: "NONPAY-OVER",
            platform: "RaoVatVN",
            platform_has_payment: false,
            seller_type: "individual",
            residency_status: "resident",
            seller_cccd: "001095012345",
            supply_category: "goods",
            gross_revenue_vnd: 10_000_000,
            vat_withheld_vnd: 100_000,
            pit_withheld_vnd: 0,
            settlement_date: "2026-07-15",
          },
        ],
      },
      offline: true,
    });
    assert.ok(unverifiedHkdEinv.allFindings.some((f) => f.ruleId === "hkd-einvoice-pos-unverified"));
    assert.ok(unverifiedHkdEinv.allFindings.some((f) => f.ruleId === "hkd-einvoice-pos-missing"));
    assert.ok(unverifiedHkdEinv.allFindings.some((f) => f.ruleId === "hkd-annual-revenue-unverified"));
    assert.ok(unverifiedHkdEinv.allFindings.some((f) => f.ruleId === "decree-117-over-withholding"));

    // order_date-only, row as_of_date-only, and blank settlement_date + order_date must NEVER bypass settlement-date-missing
    const noSettleCsv =
      "order_id,order_date,settlement_date,seller_type,residency_status,seller_cccd,supply_category,gross_revenue_vnd,vat_withheld_vnd,pit_withheld_vnd\r\n" +
      "ONLY-OD-1,2025-06-28,,household_business,resident,001095012345,goods,10000000,0,0\r\n";
    const noSettleRes = await auditSettlementBatch({
      input: noSettleCsv,
      format: "csv",
      asOfDate: "2025-06-28",
      offline: true,
    });
    assert.equal(noSettleRes.decision, "HOLD");
    assert.ok(noSettleRes.allFindings.some((f) => f.ruleId === "settlement-date-missing"));

    const rowAsOfOnly = await auditSettlementBatch({
      input: {
        orders: [
          {
            order_id: "ONLY-ASOF-1",
            as_of_date: "2025-06-28",
            seller_type: "household_business",
            residency_status: "resident",
            seller_cccd: "001095012345",
            supply_category: "goods",
            gross_revenue_vnd: 10_000_000,
            vat_withheld_vnd: 0,
            pit_withheld_vnd: 0,
          },
          {
            order_id: "ONLY-OD-JSON",
            order_date: "2025-06-28",
            seller_type: "household_business",
            residency_status: "resident",
            seller_cccd: "001095012345",
            supply_category: "goods",
            gross_revenue_vnd: 10_000_000,
            vat_withheld_vnd: 0,
            pit_withheld_vnd: 0,
          },
        ],
      },
      asOfDate: "2025-06-28",
      offline: true,
    });
    assert.equal(rowAsOfOnly.decision, "HOLD");
    assert.equal(
      rowAsOfOnly.allFindings.filter((f) => f.ruleId === "settlement-date-missing").length,
      2
    );

    const jsonSarif = buildSarifReport(failClosedJson);
    assert.equal(jsonSarif.runs[0].results[0].locations[0].physicalLocation.region, undefined);
    assert.ok(jsonSarif.runs[0].results[0].locations[0].logicalLocations.some((l) => l.name === "FC-1"));

    // Invalid JSON batch envelope as_of_date throws rather than silently falling back to today
    await assert.rejects(
      () =>
        auditSettlementBatch({
          input: {
            as_of_date: "2025-06-31",
            orders: [{ order_id: "BAD-DT", seller_type: "corporate", gross_revenue_vnd: 1000 }],
          },
          offline: true,
        }),
      /Invalid batch as_of_date/
    );
  });

  it("audits legacy vs compliant policy documents with expired statute detection & VBHN separation", async () => {
    const legacy = await auditPolicyDocument({
      filePath: "samples/platform-seller-policy-legacy.md",
      workspaceRoot: STARTER_ROOT,
      asOfDate: "2026-07-15",
      offline: true,
    });
    assert.equal(legacy.decision, "HOLD");
    assert.ok(legacy.citations.vbhnCount >= 1);
    assert.ok(legacy.citations.consolidatedVbhn.some((c) => c.docNumber === "15/VBHN-BTC"));
    assert.ok(legacy.citations.expiredOrSupersededCount >= 4);
    assert.ok(legacy.allFindings.some((f) => f.ruleId === "policy-decree-117-withholding-omitted"));
    assert.ok(legacy.allFindings.some((f) => f.ruleId === "policy-law-48-2024-legacy-20m-threshold"));
    assert.ok(legacy.allFindings.some((f) => f.ruleId === "policy-law-108-2025-presumptive-legacy"));

    const compliant = await auditPolicyDocument({
      filePath: "samples/platform-seller-policy-compliant.md",
      workspaceRoot: STARTER_ROOT,
      asOfDate: "2026-07-15",
      offline: true,
    });
    assert.equal(compliant.decision, "ALLOW");
    assert.equal(compliant.summary.totalFindings, 0);
    assert.equal(compliant.citations.vbhnCount, 0);

    // Verify point-in-time citation check for Decree 117 before vs after 2025-07-01
    const pre117 = verifyCitationOffline(
      { kind: "doc_number", raw: "117/2025/NĐ-CP", citedDocNumber: "117/2025/NĐ-CP", line: 1 },
      "2025-06-30"
    );
    assert.equal(pre117.status, "NOT_YET_EFFECTIVE");
    const post117 = verifyCitationOffline(
      { kind: "doc_number", raw: "117/2025/NĐ-CP", citedDocNumber: "117/2025/NĐ-CP", line: 1 },
      "2025-07-01"
    );
    assert.equal(post117.status, "EFFECTIVE");

    // Negative policy clause tests: corporate exclusion, URL non-URI false positive, and "tax return" non-consumer match
    const scopedPolicy = await auditPolicyDocument({
      content: [
        "# Scoped Corporate Exclusion Policy",
        "Registered with MOIT at https://moit.gov.vn/tin-tuc/2025/abc (E-Commerce Law 122/2025/QH15 & Decree 248/2026/NĐ-CP).",
        "The platform does not withhold VAT/PIT for corporate sellers but withholds for household sellers under Decree 252/2026/NĐ-CP.",
        "The platform withholds VAT/PIT for household sellers and does not withhold VAT/PIT for corporate sellers.",
        "Corporate sellers issue their own e-invoices and are not withheld under Decree 252/2026/NĐ-CP.",
        "Doanh nghiệp tự kê khai và không bị khấu trừ thuế.",
        "The platform does not withhold seller payouts for more than 7 days.",
        "Shipping fees are not deducted from seller payouts.",
        "Hóa đơn từ 5.000.000 đồng thanh toán tiền mặt không được khấu trừ thuế GTGT đầu vào.",
        "Input VAT shall not be deducted for cash invoices.",
        "Seller withdrawals are limited to 20,000,000 VND per bank transfer.",
        "Sàn khấu trừ thuế cho hộ kinh doanh và không khấu trừ thuế đối với doanh nghiệp.",
        "This non-payment platform does not withhold VAT/PIT for household sellers.",
        "Sàn không khấu trừ thuế đối với doanh nghiệp đã đăng ký MST.",
        "Hộ kinh doanh không còn tiếp tục áp dụng thuế khoán từ 01/01/2026 theo Điều 52 Luật 108/2025/QH15.",
        "The presumptive tax regime discontinues from 2026-01-01; presumptive tax no longer continues unchanged.",
        "Cashless VAT threshold was lowered from 20,000,000 VND to 5,000,000 VND (orders up to 120,000,000 VND and 20.000.000.000 VNĐ VAT cashless).",
        "The former 20,000,000 VND cashless VAT threshold no longer applies; 20,000,000 VND cashless threshold abolished; now 5,000,000 VND.",
        "Annual listing fee: 20,000,000 VND (excluding VAT).",
        "New sellers receive a 20 million VND activation bonus on private campaigns.",
        "Sellers must file their own tax return on time.",
      ].join("\n"),
      asOfDate: "2026-07-15",
      offline: true,
    });
    assert.equal(
      scopedPolicy.allFindings.some((f) => f.ruleId === "policy-decree-117-withholding-omitted"),
      false,
      "Corporate-only (including 'but' clauses) and non-payment-platform clauses must not trigger Decree 117 omission"
    );
    assert.equal(
      scopedPolicy.allFindings.some((f) => f.ruleId === "policy-law-108-2025-presumptive-legacy"),
      false,
      "Negated presumptive tax statements (EN & VI) must not trigger Law 108 HOLD"
    );
    assert.equal(
      scopedPolicy.allFindings.some((f) => f.ruleId === "policy-law-48-2024-legacy-20m-threshold"),
      false,
      "Compliant 20M->5M wording, 120,000,000 VND, and 'activation'/'private' must not trigger legacy 20M threshold HOLD"
    );

    // Same-line multi-article deduplication + trailing article boundary attribution + long-line centered claimText
    const multiArt = extractLegalCitations([
      "Theo Điều 5 Nghị định 117/2025/NĐ-CP và Điều 99 Nghị định 117/2025/NĐ-CP; Law 108/2025/QH15 Art. 52 and Decree 254/2026/NĐ-CP.",
      "Nghị định 117/2025/NĐ-CP, Điều 52 Luật 108/2025/QH15.",
      "Nghị định 117/2025/NĐ-CP, Điều 8 Thông tư 40/2021/TT-BTC.",
      "Nghị định 117/2025/NĐ-CP, Điều 8 của Thông tư 40/2021/TT-BTC.",
      "Article 52 of the Law on Tax Administration No. 108/2025/QH15.",
      `${"filler ".repeat(80)}Pursuant to Decree 117/2025/NĐ-CP withholding applies.`,
    ]);
    assert.equal(multiArt.all.length, 12);
    assert.equal(multiArt.all[0].citedArticle, "Điều 5");
    assert.equal(multiArt.all[1].citedArticle, "Điều 99");
    assert.equal(multiArt.all[2].citedDocNumber, "108/2025/QH15");
    assert.equal(multiArt.all[2].citedArticle, "Art. 52");
    assert.equal(multiArt.all[3].citedDocNumber, "254/2026/NĐ-CP");
    assert.equal(multiArt.all[3].citedArticle, null); // Consumed Art. 52 must not bleed to Decree 254
    assert.equal(multiArt.all[4].citedDocNumber, "117/2025/NĐ-CP");
    assert.equal(multiArt.all[4].citedArticle, null); // Điều 52 belongs to following Luật 108/2025/QH15
    assert.equal(multiArt.all[5].citedDocNumber, "108/2025/QH15");
    assert.equal(multiArt.all[5].citedArticle, "Điều 52");
    assert.equal(multiArt.all[6].citedDocNumber, "117/2025/NĐ-CP");
    assert.equal(multiArt.all[6].citedArticle, null); // Điều 8 belongs to following Thông tư 40/2021/TT-BTC
    assert.equal(multiArt.all[7].citedDocNumber, "40/2021/TT-BTC");
    assert.equal(multiArt.all[7].citedArticle, "Điều 8");
    assert.equal(multiArt.all[8].citedDocNumber, "117/2025/NĐ-CP");
    assert.equal(multiArt.all[8].citedArticle, null); // Điều 8 của Thông tư 40/2021/TT-BTC
    assert.equal(multiArt.all[9].citedDocNumber, "40/2021/TT-BTC");
    assert.equal(multiArt.all[9].citedArticle, "Điều 8");
    assert.equal(multiArt.all[10].citedDocNumber, "108/2025/QH15");
    assert.equal(multiArt.all[10].citedArticle, "Article 52"); // Full English law title (>40 chars lookback)
    assert.ok(multiArt.all[11].claimText.includes("117/2025/NĐ-CP"));

    // Unseparated 20000000 VND legacy cashless threshold must also be caught
    const unsep20m = await auditPolicyDocument({
      content: "Cashless VAT proof applies to invoices >= 20000000 VND.",
      asOfDate: "2026-07-15",
      offline: true,
    });
    assert.ok(unsep20m.allFindings.some((f) => f.ruleId === "policy-law-48-2024-legacy-20m-threshold"));

    // Reversed word order, 5.000.000.000 (5 billion), & next-sentence "replaced" must NOT suppress a real 20M HOLD
    const reversed20mPolicy = await auditPolicyDocument({
      content:
        "Cashless payment is required for invoices of 20,000,000 VND or more (annual platform cap 5.000.000.000 VNĐ). This policy replaced the 2023 draft.",
      asOfDate: "2026-07-15",
      offline: true,
    });
    assert.ok(
      reversed20mPolicy.allFindings.some((f) => f.ruleId === "policy-law-48-2024-legacy-20m-threshold"),
      "Legacy 20M cashless threshold must be caught when keyword precedes amount and not suppressed by 5B or next sentence"
    );

    // Ordinary EN & VI active + passive non-withholding phrasings (including decimals & direct refusals) must trigger HOLD
    for (const badClause of [
      "The platform will not withhold VAT/PIT for household sellers.",
      "The platform no longer withholds VAT/PIT for household sellers.",
      "The platform does not collect or remit VAT/PIT for household sellers.",
      "The platform does not withhold the 0.5% PIT for household sellers.",
      "The platform does not collect or withhold VAT/PIT for household sellers.",
      "The platform never withholds VAT/PIT for household sellers.",
      "The platform does not withhold taxes for household or individual sellers.",
      "The platform is not responsible for withholding VAT/PIT for household sellers.",
      "The platform shall not be responsible for withholding VAT/PIT for household sellers.",
      "The platform will not be liable for withholding VAT/PIT for household sellers.",
      "The platform does not currently withhold VAT/PIT for household sellers.",
      "The platform is not responsible for VAT/PIT withholding for household sellers.",
      "The platform cannot withhold VAT/PIT for household sellers.",
      "The platform doesn't withhold VAT/PIT for household sellers.",
      "Shopee does not withhold any VAT for household sellers.",
      "The platform does not withhold\nVAT/PIT for household sellers.",
      "# Enterprise Marketplace Policy\nThe platform does not withhold VAT/PIT for sellers.",
      "The marketplace does not deduct VAT/PIT for individual sellers.",
      "The platform does not withhold VAT/PIT for any seller, including corporate sellers.",
      "VAT/PIT is not withheld for household sellers.",
      "VAT/PIT isn't withheld for household sellers.",
      "Taxes aren't withheld by the platform.",
      "VAT/PIT will not be withheld by the platform.",
      "VAT/PIT won't be withheld by the platform for household sellers.",
      "VAT/PIT cannot be withheld by the platform for household sellers.",
      "VAT and PIT are the seller's responsibility and will not be withheld by the platform.",
      "VAT and PIT are the seller's responsibility and won't be withheld by the platform.",
      "Household sellers owe VAT/PIT but the platform does not withhold it.",
      "The platform does not withhold VAT/PIT from sellers issuing invoices to corporate buyers.",
      "The platform does not withhold VAT/PIT on cancelled orders or completed orders.",
      "Doanh nghiệp vận hành sàn không khấu trừ thuế GTGT/TNCN cho người bán.",
      "Sàn không khấu trừ GTGT/TNCN đối với hộ kinh doanh.",
      "Sàn không còn khấu trừ thuế cho hộ kinh doanh.",
      "Sàn không nộp thay thuế cho hộ kinh doanh.",
      "Sàn không phải khấu trừ thuế cho hộ kinh doanh.",
      "Sàn không phải chịu trách nhiệm khấu trừ thuế cho hộ kinh doanh.",
      "Sàn không chịu trách nhiệm khấu trừ thuế cho hộ kinh doanh.",
      "Sàn không chịu trách nhiệm về việc khấu trừ thuế cho hộ kinh doanh.",
      "Sàn không có nghĩa vụ kê khai, khấu trừ thuế cho hộ kinh doanh.",
      "Sàn không có nghĩa vụ kê khai và khấu trừ thuế cho hộ kinh doanh.",
      "Sàn không khấu trừ và nộp thay thuế GTGT, TNCN cho hộ kinh doanh.",
      "Thuế GTGT/TNCN không được khấu trừ đối với hộ kinh doanh.",
      "Sàn không có trách nhiệm khấu trừ thuế cho hộ kinh doanh.",
    ]) {
      const res = await auditPolicyDocument({
        content: `MOIT online.gov.vn & refund policy.\n${badClause}`,
        asOfDate: "2026-07-15",
        offline: true,
      });
      assert.ok(
        res.allFindings.some((f) => f.ruleId === "policy-decree-117-withholding-omitted"),
        `Expected Decree 117 omission HOLD for: ${badClause}`
      );
    }

    // Reverse-order & compound EN/VI presumptive tax continuation clauses must trigger Law 108 HOLD
    for (const badPresumptive of [
      "Hộ kinh doanh tiếp tục áp dụng thuế khoán.",
      "Hộ kinh doanh vẫn nộp thuế khoán.",
      "Thuế khoán vẫn được áp dụng.",
      "Thuế khoán vẫn còn áp dụng cho hộ kinh doanh.",
      "Household sellers continue to pay presumptive tax.",
      "Presumptive tax remains applicable and household sellers do not need e-invoices.",
      "Presumptive tax continues unchanged and household sellers no longer need e-invoices.",
    ]) {
      const res = await auditPolicyDocument({
        content: `MOIT online.gov.vn & refund policy.\n${badPresumptive}`,
        asOfDate: "2026-07-15",
        offline: true,
      });
      assert.ok(
        res.allFindings.some((f) => f.ruleId === "policy-law-108-2025-presumptive-legacy"),
        `Expected Law 108 presumptive tax HOLD for: ${badPresumptive}`
      );
    }

    // Long whitespace runs must complete in linear time (no quadratic regex backtracking)
    const wsStart = performance.now();
    const wsRes = await auditPolicyDocument({
      content: `MOIT online.gov.vn & refund policy.\na${" ".repeat(200_000)}b`,
      asOfDate: "2026-07-15",
      offline: true,
    });
    const wsElapsedMs = performance.now() - wsStart;
    assert.equal(wsRes.decision, "ALLOW");
    assert.ok(wsElapsedMs < 1000, `Policy audit with 200k spaces took ${wsElapsedMs.toFixed(1)}ms (expected <1000ms)`);

    // Heading & list lead-in scope must preserve lawful corporate & non-payment-platform exclusions,
    // and seller-subject "do not declare" must not false-positive as a platform withholding disclaimer
    for (const lawfulScopedDoc of [
      "MOIT online.gov.vn & refund policy.\n## Corporate sellers\n- The platform does not withhold VAT/PIT.",
      "MOIT online.gov.vn & refund policy.\n## Non-payment platforms\n- The platform does not withhold VAT/PIT.",
      "MOIT online.gov.vn & refund policy.\nFor corporate sellers:\n- The platform does not withhold VAT/PIT.",
      "MOIT online.gov.vn & refund policy.\nHousehold sellers do not declare VAT separately on orders already withheld by the platform.",
      "MOIT online.gov.vn & refund policy.\nThe platform reports VAT and does not withhold seller payouts.",
      "MOIT online.gov.vn & refund policy.\nThe platform does not withhold VAT/PIT on cancelled orders.",
      "MOIT online.gov.vn & refund policy.\nSàn không khấu trừ thuế đối với đơn hàng bị hủy.",
      "MOIT online.gov.vn & refund policy.\nHộ kinh doanh không phải tiếp tục nộp thuế khoán từ 01/01/2026.",
    ]) {
      const lawfulRes = await auditPolicyDocument({
        content: lawfulScopedDoc,
        asOfDate: "2026-07-15",
        offline: true,
      });
      assert.equal(
        lawfulRes.allFindings.some(
          (f) =>
            f.ruleId === "policy-decree-117-withholding-omitted" ||
            f.ruleId === "policy-law-108-2025-presumptive-legacy"
        ),
        false,
        `Lawful scoped policy must NOT trigger Decree 117 or Law 108 HOLD:\n${lawfulScopedDoc}`
      );
    }

    // Offline impact for Law 108/2025/QH15 general cutover (2026-07-01 replacing Law 38/2019/QH14)
    const law108GeneralImpact = buildOfflineEcommerceTaxImpact({
      docUri: "vn/luat/2025/108-2025-qh15",
      dateA: "2026-06-30",
      dateB: "2026-07-15",
    });
    assert.equal(law108GeneralImpact.impact_level, "high");
    assert.ok(
      law108GeneralImpact.affected_rule_codes.includes("LAW-108-2025-GENERAL-CUTOVER"),
      "Law 108/2025/QH15 impact crossing 2026-07-01 must emit LAW-108-2025-GENERAL-CUTOVER"
    );
    // Offline unknown statute & unknown VBHN fail closed (WARN, verified=false)
    const unknownOffline = verifyCitationOffline(
      { kind: "doc_number", raw: "999/2025/NĐ-CP", citedDocNumber: "999/2025/NĐ-CP", line: 1 },
      "2026-07-15"
    );
    assert.equal(unknownOffline.severity, "medium");
    const unknownVbhn = verifyCitationOffline(
      { kind: "doc_number", raw: "999/VBHN-BTC", citedDocNumber: "999/VBHN-BTC", line: 1, isVbhn: true },
      "2026-07-15"
    );
    assert.equal(unknownVbhn.verified, false);
    assert.equal(
      scopedPolicy.allFindings.some((f) => f.ruleId === "citation-invalid-uri"),
      false,
      "URLs like https://moit.gov.vn/tin-tuc/2025/abc must not be extracted as vn/ Canonical URIs"
    );
    assert.equal(
      scopedPolicy.allFindings.some((f) => f.ruleId === "policy-consumer-protection-19-2023-disclosure"),
      true,
      'Mentioning "tax return" alone must not suppress Consumer Protection Law 19/2023 disclosure check'
    );
  });
});

describe("Security Guards, Reporters (JSON/Markdown/SARIF 2.1.0/CSV) & Live API Parity", () => {
  it("enforces HTTPS allowlist, SSRF/IPv4/IPv6/metadata blocking, redirect:manual, dos_sk_ leak blocking & secret redaction", async () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(validateDosLawBaseUrl("https://beta-api.dos.ai/v1/law"), "https://beta-api.dos.ai/v1/law");
    assert.throws(() => validateDosLawBaseUrl("http://api.dos.ai/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://api.dos.ai:8443/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("http://169.254.169.254/v1/law", { allowLoopback: true }));
    assert.throws(() => validateDosLawBaseUrl("http://127.0.0.1:8791/v1/law", { allowLoopback: false }));
    assert.equal(
      validateDosLawBaseUrl("http://127.0.0.1:8791/v1/law", { allowLoopback: true }),
      "http://127.0.0.1:8791/v1/law"
    );

    assert.equal(isSsrfBlockedHost("169.254.169.254"), true);
    assert.equal(isSsrfBlockedHost("localhost"), true);
    assert.equal(redactSecrets("prefix_dos_sk_live_abc123456"), "prefix_[REDACTED_DOS_KEY]");
    assert.equal(isSsrfBlockedHost("metadata.google.internal"), true);
    assert.equal(isSsrfBlockedHost("10.0.0.1"), true);
    assert.equal(isSsrfBlockedHost("::1"), true);
    assert.equal(isSsrfBlockedHost("fc00::1"), true);
    assert.equal(isSsrfBlockedHost("::ffff:169.254.169.254"), true);
    assert.equal(isSsrfBlockedHost("api.dos.ai"), false);

    assert.equal(containsDosApiKey("dos_sk_mock_abc12345"), true);
    assert.equal(containsDosApiKey("dos%5Fsk%5Fmock_abc12345"), true);
    assert.equal(containsDosApiKey({ nested: ["safe", "dos_sk_mock_xyz"] }), true);
    assert.equal(containsDosApiKey("normal-text"), false);

    // Pre-HTTP leak block before fetchImpl is ever called
    let fetchCalled = false;
    await assert.rejects(
      () =>
        fetchJsonStrict("https://api.dos.ai/v1/law/citations/verify?k=dos_sk_mock_leak", {
          fetchImpl: async () => {
            fetchCalled = true;
            return new Response("{}");
          },
        }),
      /PRE_HTTP_SECRET_LEAK_BLOCKED/
    );
    assert.equal(fetchCalled, false);

    // Fail-closed redirect rejection (`redirect: "manual"`)
    await assert.rejects(
      () =>
        fetchJsonStrict("https://api.dos.ai/v1/law/citations/verify", {
          method: "POST",
          body: "{}",
          fetchImpl: async (_url, init) => {
            assert.equal(init.redirect, "manual");
            return new Response(null, { status: 302, headers: { Location: "https://evil.example/" } });
          },
        }),
      /Redirect blocked fail-closed/
    );

    const secret = "dos_sk_mock_secret_value_9999";
    assert.ok(!redactSecrets(`Bearer ${secret}`).includes(secret));
    const deep = redactObjectDeep({ apiKey: secret, msg: `err ${secret}` }, [secret]);
    assert.equal(deep.apiKey, "[REDACTED]");
    assert.ok(!deep.msg.includes(secret));

    assert.equal(sanitizeOfficialLegalUrl("https://thuongmaidientu.gdt.gov.vn/"), "https://thuongmaidientu.gdt.gov.vn/");
    assert.equal(sanitizeOfficialLegalUrl("https://evil.example.com/"), null);
    assert.equal(formatVietnamIsoDate(new Date("2026-07-14T20:00:00Z")), "2026-07-15");
  });

  it("blocks workspace path traversal and symlinks", () => {
    const tmp = mkdtempSync(join(tmpdir(), "vn-ecom-sec-"));
    try {
      const legit = join(tmp, "ok.md");
      writeFileSync(legit, "# ok\n", "utf8");
      const link = join(tmp, "escape.md");
      symlinkSync(legit, link);

      assert.throws(() => resolveSafeWorkspacePath(tmp, "../etc/passwd"), /Path traversal blocked/);
      assert.throws(() => resolveSafeWorkspacePath(tmp, "escape.md"), /Symlink blocked/);
      assert.equal(resolveSafeWorkspacePath(tmp, "ok.md").relPath, "ok.md");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("formats JSON, Markdown, SARIF 2.1.0, and formula-injection-safe CSV reports", async () => {
    const formulaBatch = {
      batch_id: "FORMULA-TEST",
      platform: "Shopee",
      platform_has_payment: true,
      orders: [
        {
          order_id: "=CMD|' /C calc'!A0",
          seller_id: "+SUM(1,2)",
          seller_name: "@EVIL(1)",
          seller_type: "household_business",
          residency_status: "resident",
          seller_cccd: "001095012345",
          supply_category: "goods",
          gross_revenue_vnd: 10_000_000,
          vat_withheld_vnd: 0,
          pit_withheld_vnd: 0,
          settlement_date: "2026-07-15",
        },
      ],
    };

    const report = await auditSettlementBatch({ input: formulaBatch, offline: true });
    const csv = formatCsvReport(report);
    assert.ok(csv.includes("'=CMD"));
    assert.ok(csv.includes("'+SUM(1,2)"));
    assert.ok(csv.includes("'@EVIL(1)"));
    assert.equal(neutralizeCsvFormula("=1+1"), "'=1+1");
    assert.equal(neutralizeCsvFormula("-2+3"), "'-2+3");
    assert.equal(neutralizeCsvFormula("\t=1"), "'\t=1");

    const sarif = buildSarifReport(report);
    assert.equal(sarif.$schema, SARIF_SCHEMA_URL);
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results.length, report.allFindings.length);
    assert.ok(sarif.runs[0].properties.disclaimer.en.includes("Not legal advice"));

    const md = formatMarkdownReport(report);
    assert.ok(md.includes("Decree 117/2025/NĐ-CP"));
    assert.ok(md.includes("Không phải tư vấn pháp lý"));

    // Markdown injection escaping in table cells and detailed findings (including backslashes & image links)
    const xssReport = await auditSettlementBatch({
      input: {
        orders: [
          {
            order_id: "<script>alert(1)</script>",
            platform: "![img](https://evil.example/x.png)",
            seller_id: "\\[evil\\](https://evil.example)",
            seller_type: "household_business",
            residency_status: "resident",
            supply_category: "goods",
            gross_revenue_vnd: 1_000_000,
            vat_withheld_vnd: 0,
            pit_withheld_vnd: 0,
            settlement_date: "2026-07-15",
          },
        ],
      },
      offline: true,
    });
    const xssMd = formatMarkdownReport(xssReport);
    assert.ok(!xssMd.includes("<script>"));
    assert.ok(xssMd.includes("&lt;script&gt;"));
    assert.ok(!xssMd.includes("![img](https://evil.example/x.png)"));
    assert.ok(xssMd.includes("\\!\\[img\\]"));
    assert.ok(!xssMd.includes("\\\\[evil\\\\](https://evil.example)"));

    const jsonStr = formatJsonReport(report);
    assert.equal(JSON.parse(jsonStr).decision, "HOLD");

    // 12-digit CCCD misclassified as corporate MST must be masked in JSON, Markdown, SARIF, and CSV outputs
    const misclassifiedCccd = "001095012345";
    const cccdLeakReport = await auditSettlementBatch({
      input: {
        orders: [
          {
            order_id: "CORP-CCCD-1",
            seller_type: "corporate",
            seller_tax_id: misclassifiedCccd,
            supply_category: "goods",
            gross_revenue_vnd: 4_000_000,
            vat_withheld_vnd: 0,
            pit_withheld_vnd: 0,
            settlement_date: "2026-07-15",
            payment_method: "bank_transfer",
            einvoice_issued: true,
          },
        ],
      },
      offline: true,
    });
    for (const rendered of [
      formatJsonReport(cccdLeakReport),
      formatMarkdownReport(cccdLeakReport),
      JSON.stringify(buildSarifReport(cccdLeakReport)),
      formatCsvReport(cccdLeakReport),
    ]) {
      assert.equal(rendered.includes(misclassifiedCccd), false, "Raw 12-digit CCCD must never leak into reports");
    }
  });

  it("calls all 4 canonical DOS Legal Core REST v1 endpoints in live mode with server-bound tenant auth", async () => {
    const forbiddenTenantField = ["tenant", "org", "id"].join("_");
    const seenCalls = [];
    const mockApi = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        seenCalls.push({ path: req.url, method: req.method, auth: req.headers.authorization, body });
        assert.equal(
          Object.hasOwn(body, forbiddenTenantField),
          false,
          "Must never send server-bound tenant identifier in request body"
        );

        if (req.url === "/v1/law/citations/verify") {
          res.writeHead(200, { "Content-Type": "application/json" });
          if (body.cited_doc_number === "59/2010/QH12") {
            res.end(
              JSON.stringify({
                verdict: "expired",
                citation_exists: true,
                effective_on_date: false,
                evidence_pack: {
                  query_as_of_date: body.as_of_date,
                  answer_mode: "extractive",
                  confidence: 0.99,
                  evidence: [{ node_uri: "vn/luat/2010/59-2010-qh12", doc_number: body.cited_doc_number }],
                  wiki_context: [],
                  warnings: [],
                },
              })
            );
            return;
          }
          if (body.cited_doc_number === "52/2013/NĐ-CP") {
            res.end(
              JSON.stringify({
                verdict: "partially_supported",
                citation_exists: true,
                effective_on_date: true,
                evidence_pack: {
                  query_as_of_date: body.as_of_date,
                  answer_mode: "extractive",
                  confidence: 0.75,
                  evidence: [{ node_uri: "vn/nd/2013/52-nd-cp", doc_number: body.cited_doc_number }],
                  wiki_context: [],
                  warnings: [],
                },
              })
            );
            return;
          }
          if (body.cited_doc_number === "254/2026/NĐ-CP" && body.as_of_date < "2026-07-01") {
            res.end(
              JSON.stringify({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: false,
                evidence_pack: {
                  query_as_of_date: body.as_of_date,
                  answer_mode: "extractive",
                  confidence: 0.99,
                  evidence: [
                    {
                      node_uri: "vn/nd/2026/254-nd-cp",
                      doc_number: body.cited_doc_number,
                      effectiveness_at_date: "not_yet_effective",
                      valid_range: ["2026-07-01", null],
                    },
                  ],
                  wiki_context: [],
                  warnings: [],
                },
              })
            );
            return;
          }
          if (body.cited_doc_number === "91/2022/NĐ-CP") {
            res.end(
              JSON.stringify({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: null,
                evidence_pack: {
                  query_as_of_date: body.as_of_date,
                  answer_mode: "extractive",
                  confidence: "high",
                  evidence: [{ node_uri: "vn/nd/2022/91-nd-cp", doc_number: body.cited_doc_number }],
                  wiki_context: [],
                  warnings: [],
                },
              })
            );
            return;
          }
          if (body.cited_doc_number === "999/VBHN-BTC") {
            res.end(
              JSON.stringify({
                verdict: "not_found",
                citation_exists: false,
                effective_on_date: null,
                evidence_pack: {
                  query_as_of_date: body.as_of_date,
                  answer_mode: "extractive",
                  confidence: "low",
                  evidence: [],
                  wiki_context: [],
                  warnings: [],
                },
              })
            );
            return;
          }
          if (body.cited_doc_number === "13/2008/QH12") {
            res.end(
              JSON.stringify({
                verdict: "expired",
                citation_exists: true,
                effective_on_date: false,
                evidence_pack: {
                  query_as_of_date: body.as_of_date,
                  answer_mode: "extractive",
                  confidence: "high",
                  evidence: [{ node_uri: "vn/vbhn/2018/01-vbhn-vpqh", doc_number: "01/VBHN-VPQH", is_consolidated: true }],
                  wiki_context: [],
                  warnings: [],
                },
              })
            );
            return;
          }
          if (body.cited_doc_number === "40/2021/TT-BTC") {
            res.end(
              JSON.stringify({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: true,
                evidence_pack: {
                  query_as_of_date: body.as_of_date,
                  answer_mode: "extractive",
                  confidence: "insufficient_evidence",
                  evidence: [{ node_uri: "vn/tt/2021/40-2021-tt-btc", doc_number: body.cited_doc_number }],
                  wiki_context: [],
                  warnings: [],
                },
              })
            );
            return;
          }
          res.end(
            JSON.stringify({
              verdict: "supported",
              citation_exists: true,
              effective_on_date: true,
              evidence_pack: {
                query_as_of_date: body.as_of_date,
                answer_mode: "extractive",
                confidence: "high",
                evidence: [{ node_uri: "vn/nd/2025/117-nd-cp", doc_number: body.cited_doc_number }],
                wiki_context: [],
                warnings: [],
              },
            })
          );
          return;
        }
        if (req.url === "/v1/law/effectiveness") {
          res.writeHead(200, { "Content-Type": "application/json" });
          const status =
            body.doc_uri_or_node_uri === "vn/nd/2025/999-nd-cp"
              ? "unknown"
              : body.doc_uri_or_node_uri === "vn/nd/2025/998-nd-cp"
                ? undefined
                : body.doc_uri_or_node_uri === "vn/vbhn/2020/99-vbhn-btc"
                  ? "expired"
                  : "effective";
          const payload = {
            uri: body.doc_uri_or_node_uri,
            as_of_date: body.as_of_date,
            valid_range: ["2025-07-01", null],
            modifying_edges: [],
            warnings: [],
          };
          if (status !== undefined) payload.effectiveness_status = status;
          res.end(JSON.stringify(payload));
          return;
        }
        if (req.url === "/v1/law/risk/lookup") {
          res.writeHead(200, { "Content-Type": "application/json" });
          const statusByMst = {
            "0101234565": { overall: "no_adverse_record", degraded: false, entityKind: "enterprise" },
            "0100112437": { overall: "tax_status_abnormal", degraded: false, entityKind: "enterprise" },
            "0312345673": { overall: "status_unverified", degraded: false, entityKind: "enterprise" },
            "0102030405": { overall: "no_adverse_record", degraded: true, entityKind: "enterprise" },
            "0101248141": { overall: "no_adverse_record", degraded: false, entityKind: "household" },
            "0101245486": { overall: "no_adverse_record", degraded: false, entityKind: "not_found" },
            "0300588569": { overall: "no_adverse_record", degraded: false, entityKind: undefined },
          };
          const entry = statusByMst[body.tax_code] || {
            overall: "no_adverse_record",
            degraded: false,
            entityKind: "enterprise",
          };
          const profile = {
            tax_code: body.tax_code,
            tax_status_code: entry.overall === "tax_status_abnormal" ? "03" : "00",
            tax_status_verbatim: entry.overall,
            degraded: entry.degraded,
          };
          if (entry.entityKind !== undefined) {
            profile.entity_kind = entry.entityKind;
          }
          res.end(
            JSON.stringify({
              tax_code: body.tax_code,
              evaluated_at: "2026-07-15T00:00:00Z",
              entity_profile: profile,
              overall_status: entry.overall,
              confirmed_signals: [
                {
                  notice_type: "tax_invoice_suspension_lifted",
                  is_active: true,
                },
                {
                  notice_type: "tax_abandoned_address",
                  is_active: false,
                },
              ],
              fuzzy_candidates: [],
              official_deep_links: { gdt: "https://tracuunnt.gdt.gov.vn/" },
              coverage_disclaimers: [],
            })
          );
          return;
        }
        if (req.url === "/v1/law/compliance/impact") {
          if (body.date_b === "2026-05-01") {
            res.writeHead(503, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "temporary_unavailable" }));
            return;
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              target_uri: body.doc_uri,
              date_a: body.date_a,
              date_b: body.date_b,
              impact_level: "high",
              added_obligations: [{ rule_code: "DECREE-117-WITHHOLDING" }],
              modified_obligations: [],
              removed_obligations: [],
              action_items: ["Enable Decree 117/2025/NĐ-CP withholding"],
              human_review_required: true,
            })
          );
          return;
        }
        res.writeHead(404);
        res.end("{}");
      });
    });

    await new Promise((r) => mockApi.listen(0, "127.0.0.1", r));
    try {
      const { port } = mockApi.address();
      const baseUrl = `http://127.0.0.1:${port}/v1/law`;
      const mockKey = "dos_sk_mock_live_test_key_0001";

      const policyRes = await auditPolicyDocument({
        content:
          "Policy citing Decree 117/2025/NĐ-CP, Law 108/2025/QH15 Art. 52, vn/nd/2025/117-nd-cp, Decree 52/2013/NĐ-CP, and expired 59/2010/QH12 with return & refund channels.",
        asOfDate: "2026-07-15",
        includeImpact: true,
        offline: false,
        apiKey: mockKey,
        baseUrl,
        allowLoopback: true,
      });
      assert.equal(policyRes.mode, "live");
      assert.equal(policyRes.decision, "HOLD");
      assert.ok(policyRes.allFindings.some((f) => f.ruleId === "citation-partially-supported"));
      assert.equal(policyRes.complianceImpact.human_review_required, true);
      assert.ok(
        seenCalls.some(
          (c) =>
            c.path === "/v1/law/citations/verify" &&
            c.body.cited_doc_number === "108/2025/QH15" &&
            c.body.cited_article === "Art. 52"
        ),
        "Live /citations/verify call must forward parsed trailing cited_article ('Art. 52')"
      );

      // Live not_yet_effective + graceful compliance/impact failure preserving audit
      const prePolicyRes = await auditPolicyDocument({
        content: "Citing Decree 254/2026/NĐ-CP with MOIT online.gov.vn and refund complaint channel.",
        asOfDate: "2026-05-01",
        includeImpact: true,
        offline: false,
        apiKey: mockKey,
        baseUrl,
        allowLoopback: true,
      });
      assert.ok(prePolicyRes.allFindings.some((f) => f.ruleId === "citation-not-yet-effective"));
      assert.ok(prePolicyRes.allFindings.some((f) => f.ruleId === "dos-api-impact-failed"));
      assert.equal(prePolicyRes.complianceImpact.mode, "live_error");

      // Fail-closed live citations: effective_on_date=null, confidence="insufficient_evidence",
      // nonexistent VBHN, expired statute with VBHN-only evidence, expired VBHN URI, and unknown/missing effectiveness status must all HOLD
      const unconfRes = await auditPolicyDocument({
        content:
          "Citing 91/2022/NĐ-CP, 40/2021/TT-BTC, 999/VBHN-BTC, 13/2008/QH12, vn/nd/2025/999-nd-cp, vn/nd/2025/998-nd-cp, and vn/vbhn/2020/99-vbhn-btc with MOIT online.gov.vn and refund policy.",
        asOfDate: "2026-07-15",
        offline: false,
        apiKey: mockKey,
        baseUrl,
        allowLoopback: true,
      });
      assert.equal(unconfRes.decision, "HOLD");
      const unconfFindings = unconfRes.allFindings.filter((f) => f.ruleId === "citation-unverified-live");
      assert.equal(unconfFindings.length, 4); // 91/2022, 40/2021, vn/nd/2025/999-nd-cp (unknown), and vn/nd/2025/998-nd-cp (missing status)
      assert.equal(
        unconfRes.citations.expiredOrSupersededCount,
        0,
        "Missing effectiveness_status on operative URI vn/nd/2025/998-nd-cp must NOT inflate operative expiredOrSupersededCount"
      );
      assert.ok(
        unconfRes.allFindings.some((f) => f.ruleId === "citation-not-found" && f.severity === "high"),
        "Nonexistent VBHN must fail closed as high/not-found"
      );
      assert.equal(
        unconfRes.allFindings.filter((f) => f.ruleId === "citation-expired-superseded" && f.severity === "high")
          .length,
        2,
        "Both expired statute with VBHN-only evidence and expired VBHN URI must remain high/expired"
      );

      // Live risk fail-closed across no_adverse_record, tax_status_abnormal, status_unverified, and degraded:true
      const batchRes = await auditSettlementBatch({
        input: {
          batch_id: "LIVE-CORP",
          orders: [
            {
              order_id: "CORP-OK",
              seller_type: "corporate",
              seller_tax_id: "0101234565",
              supply_category: "goods",
              gross_revenue_vnd: 10_000_000,
              vat_withheld_vnd: 0,
              pit_withheld_vnd: 0,
              settlement_date: "2026-07-15",
              payment_method: "bank_transfer",
              einvoice_issued: true,
            },
            {
              order_id: "CORP-ABNORMAL",
              seller_type: "corporate",
              seller_tax_id: "0100112437",
              supply_category: "goods",
              gross_revenue_vnd: 10_000_000,
              vat_withheld_vnd: 0,
              pit_withheld_vnd: 0,
              settlement_date: "2026-07-15",
              payment_method: "bank_transfer",
              einvoice_issued: true,
            },
            {
              order_id: "CORP-UNVERIFIED",
              seller_type: "corporate",
              seller_tax_id: "0312345673",
              supply_category: "goods",
              gross_revenue_vnd: 10_000_000,
              vat_withheld_vnd: 0,
              pit_withheld_vnd: 0,
              settlement_date: "2026-07-15",
              payment_method: "bank_transfer",
              einvoice_issued: true,
            },
            {
              order_id: "CORP-DEGRADED",
              seller_type: "corporate",
              seller_tax_id: "0102030405",
              supply_category: "goods",
              gross_revenue_vnd: 10_000_000,
              vat_withheld_vnd: 0,
              pit_withheld_vnd: 0,
              settlement_date: "2026-07-15",
              payment_method: "bank_transfer",
              einvoice_issued: true,
            },
            {
              order_id: "CORP-AS-HKD",
              seller_type: "corporate",
              seller_tax_id: "0101248141",
              supply_category: "goods",
              gross_revenue_vnd: 10_000_000,
              vat_withheld_vnd: 0,
              pit_withheld_vnd: 0,
              settlement_date: "2026-07-15",
              payment_method: "bank_transfer",
              einvoice_issued: true,
            },
            {
              order_id: "CORP-KIND-NOT-FOUND",
              seller_type: "corporate",
              seller_tax_id: "0101245486",
              supply_category: "goods",
              gross_revenue_vnd: 10_000_000,
              vat_withheld_vnd: 0,
              pit_withheld_vnd: 0,
              settlement_date: "2026-07-15",
              payment_method: "bank_transfer",
              einvoice_issued: true,
            },
            {
              order_id: "CORP-KIND-MISSING",
              seller_type: "corporate",
              seller_tax_id: "0300588569",
              supply_category: "goods",
              gross_revenue_vnd: 10_000_000,
              vat_withheld_vnd: 0,
              pit_withheld_vnd: 0,
              settlement_date: "2026-07-15",
              payment_method: "bank_transfer",
              einvoice_issued: true,
            },
          ],
        },
        offline: false,
        apiKey: mockKey,
        baseUrl,
        allowLoopback: true,
      });
      const liveOrders = new Map(batchRes.orders.map((o) => [o.order_id, o]));
      assert.equal(liveOrders.get("CORP-OK").decision, "ALLOW");
      assert.equal(liveOrders.get("CORP-OK").business_risk.active_signals, 0);
      assert.equal(liveOrders.get("CORP-ABNORMAL").decision, "HOLD");
      assert.ok(
        liveOrders.get("CORP-ABNORMAL").findings.some((f) => f.ruleId === "corporate-seller-tax-status-abnormal")
      );
      assert.equal(liveOrders.get("CORP-UNVERIFIED").decision, "HOLD");
      assert.ok(
        liveOrders.get("CORP-UNVERIFIED").findings.some((f) => f.ruleId === "corporate-seller-tax-risk-unverified")
      );
      assert.equal(liveOrders.get("CORP-DEGRADED").decision, "HOLD");
      assert.ok(
        liveOrders.get("CORP-DEGRADED").findings.some((f) => f.ruleId === "corporate-seller-tax-risk-unverified")
      );
      assert.equal(liveOrders.get("CORP-AS-HKD").decision, "HOLD");
      assert.ok(
        liveOrders.get("CORP-AS-HKD").findings.some((f) => f.ruleId === "corporate-seller-entity-kind-mismatch")
      );
      assert.equal(liveOrders.get("CORP-KIND-NOT-FOUND").decision, "HOLD");
      assert.ok(
        liveOrders.get("CORP-KIND-NOT-FOUND").findings.some((f) => f.ruleId === "corporate-seller-entity-kind-unverified")
      );
      assert.equal(liveOrders.get("CORP-KIND-MISSING").decision, "HOLD");
      assert.ok(
        liveOrders.get("CORP-KIND-MISSING").findings.some((f) => f.ruleId === "corporate-seller-entity-kind-unverified")
      );

      const paths = new Set(seenCalls.map((c) => c.path));
      assert.ok(paths.has("/v1/law/citations/verify"));
      assert.ok(paths.has("/v1/law/effectiveness"));
      assert.ok(paths.has("/v1/law/risk/lookup"));
      assert.ok(paths.has("/v1/law/compliance/impact"));
      for (const call of seenCalls) {
        assert.equal(call.method, "POST");
        assert.equal(call.auth, `Bearer ${mockKey}`);
      }

      // Live failure caching & circuit breaker: duplicate failing MST hits network once,
      // and consecutive upstream 503s trip circuit breaker and fail-closed HOLD remaining rows
      let failingCalls = 0;
      const failBatch = await auditSettlementBatch({
        input: {
          batch_id: "FAIL-BREAKER-BATCH",
          orders: [
            {
              order_id: "F-1",
              seller_type: "corporate",
              seller_tax_id: "0101234565",
              supply_category: "goods",
              gross_revenue_vnd: 10_000_000,
              vat_withheld_vnd: 0,
              pit_withheld_vnd: 0,
              settlement_date: "2026-07-15",
              payment_method: "bank_transfer",
              einvoice_issued: true,
            },
            {
              order_id: "F-1-DUP",
              seller_type: "corporate",
              seller_tax_id: "0101234565",
              supply_category: "goods",
              gross_revenue_vnd: 10_000_000,
              vat_withheld_vnd: 0,
              pit_withheld_vnd: 0,
              settlement_date: "2026-07-15",
              payment_method: "bank_transfer",
              einvoice_issued: true,
            },
            {
              order_id: "F-2",
              seller_type: "corporate",
              seller_tax_id: "0100112437",
              supply_category: "goods",
              gross_revenue_vnd: 10_000_000,
              vat_withheld_vnd: 0,
              pit_withheld_vnd: 0,
              settlement_date: "2026-07-15",
              payment_method: "bank_transfer",
              einvoice_issued: true,
            },
            {
              order_id: "F-3-SHORTCIRCUITED",
              seller_type: "corporate",
              seller_tax_id: "0312345673",
              supply_category: "goods",
              gross_revenue_vnd: 10_000_000,
              vat_withheld_vnd: 0,
              pit_withheld_vnd: 0,
              settlement_date: "2026-07-15",
              payment_method: "bank_transfer",
              einvoice_issued: true,
            },
          ],
        },
        offline: false,
        apiKey: mockKey,
        baseUrl,
        allowLoopback: true,
        maxConsecutiveFailures: 2,
        fetchImpl: async () => {
          failingCalls += 1;
          return new Response(JSON.stringify({ error: "upstream_down" }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          });
        },
      });
      assert.equal(failingCalls, 2, "Duplicate MST must hit failedCache and circuit breaker must stop after 2 consecutive failures");
      assert.equal(failBatch.decision, "HOLD");
      for (const o of failBatch.orders) {
        assert.equal(o.decision, "HOLD");
        assert.ok(o.findings.some((f) => f.ruleId === "dos-api-risk-lookup-failed"));
      }
    } finally {
      await new Promise((r) => mockApi.close(r));
    }
  });
});

describe("Hardened Loopback HTTP Server & CLI", () => {
  it("serves all compliance routes, rejects dos_sk_ leaks, enforces 413 cap & security headers", async () => {
    const server = createEcommerceTaxServer({
      offline: true,
      maxBodyBytes: 2048,
      defaultAsOfDate: "2026-07-15",
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      const health = await fetch(`${base}/healthz`);
      assert.equal(health.status, 200);
      assert.equal(health.headers.get("x-content-type-options"), "nosniff");
      assert.equal(health.headers.get("x-frame-options"), "DENY");
      assert.equal(health.headers.get("cache-control"), "no-store");

      // DNS-rebinding Host & cross-origin Origin rejection
      const badOrigin = await fetch(`${base}/healthz`, {
        headers: { Origin: "https://evil.example" },
      });
      assert.equal(badOrigin.status, 403);
      const badHostStatus = await new Promise((resolveStatus, rejectReq) => {
        const req = http.request(
          { host: "127.0.0.1", port, path: "/healthz", method: "GET", headers: { Host: "evil.example" } },
          (res) => {
            res.resume();
            resolveStatus(res.statusCode);
          }
        );
        req.on("error", rejectReq);
        req.end();
      });
      assert.equal(badHostStatus, 403);

      // Pre-HTTP dos_sk_ rejection on URL, header, and unicode-escaped JSON body
      const leakUrl = await fetch(`${base}/healthz?token=dos_sk_mock_leak_url`);
      assert.equal(leakUrl.status, 400);
      const leakBody = await fetch(`${base}/v1/ecommerce-tax/audit/policy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"content":"\\u0064os_sk_mock_unicode_leak"}',
      });
      assert.equal(leakBody.status, 400);

      // UTF-8 BOM-prefixed valid JSON must be accepted on parseJsonRequestBody endpoints (e.g. /audit/policy)
      const bomPolicy = await fetch(`${base}/v1/ecommerce-tax/audit/policy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '\uFEFF{"content":"MOIT online.gov.vn & refund policy.","as_of_date":"2026-07-15"}',
      });
      assert.equal(bomPolicy.status, 200);
      assert.equal((await bomPolicy.json()).decision, "ALLOW");

      // UTF-8 BOM + unicode-escaped dos_sk_ on settlement endpoint must also be rejected 400
      const bomLeakSettlement = await fetch(`${base}/v1/ecommerce-tax/audit/settlement`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '\uFEFF{"orders":[{"order_id":"\\u0064os_sk_mock_bom_leak"}]}',
      });
      assert.equal(bomLeakSettlement.status, 400);

      // 413 PAYLOAD_TOO_LARGE
      const tooBig = await fetch(`${base}/v1/ecommerce-tax/audit/policy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "x".repeat(4000) }),
      });
      assert.equal(tooBig.status, 413);

      // Settlement CSV audit -> SARIF 2.1.0 & CSV
      const csvInput = readFileSync(
        join(STARTER_ROOT, "samples/shopee-tiktok-settlement-batch.csv"),
        "utf8"
      );
      const sarifRes = await fetch(`${base}/v1/ecommerce-tax/audit/settlement?format=sarif`, {
        method: "POST",
        headers: { "Content-Type": "text/csv" },
        body: csvInput,
      });
      assert.equal(sarifRes.status, 200);
      const sarifData = await sarifRes.json();
      assert.equal(sarifData.version, "2.1.0");

      // Risk lookup & impact endpoints
      const riskRes = await fetch(`${base}/v1/ecommerce-tax/risk/lookup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tax_code: "0309999997" }),
      });
      assert.equal(riskRes.status, 200);
      assert.equal((await riskRes.json()).risk.overall_status, "adverse_bulletin_recorded");

      const badMstRisk = await fetch(`${base}/v1/ecommerce-tax/risk/lookup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tax_code: "0101234569" }),
      });
      assert.equal(badMstRisk.status, 400);

      const impactRes = await fetch(`${base}/v1/ecommerce-tax/compliance/impact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          doc_uri: "vn/nd/2025/117-nd-cp#art5",
          date_a: "2025-06-30",
          date_b: "2026-07-15",
        }),
      });
      assert.equal(impactRes.status, 200);
      const impactPayload = await impactRes.json();
      assert.equal(impactPayload.impact.human_review_required, true);
      assert.equal(impactPayload.impact.target_uri, "vn/nd/2025/117-nd-cp");
      assert.equal(impactPayload.impact.impact_level, "high");

      // #fragment on /effectiveness must also normalize to canonical URI and respect 2026-07-01 cutover
      const effFragPreRes = await fetch(`${base}/v1/ecommerce-tax/effectiveness`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ doc_uri_or_node_uri: "vn/nd/2025/117-nd-cp#art5", as_of_date: "2026-06-30" }),
      });
      assert.equal(effFragPreRes.status, 200);
      const effFragPrePayload = await effFragPreRes.json();
      assert.equal(effFragPrePayload.result.status, "EFFECTIVE");
      assert.equal(effFragPrePayload.result.canonicalUri, "vn/nd/2025/117-nd-cp");

      const effFragPostExpiredRes = await fetch(`${base}/v1/ecommerce-tax/effectiveness`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ doc_uri_or_node_uri: "vn/nd/2025/117-nd-cp#art5", as_of_date: "2026-07-15" }),
      });
      assert.equal(effFragPostExpiredRes.status, 200);
      const effFragPostExpiredPayload = await effFragPostExpiredRes.json();
      assert.equal(effFragPostExpiredPayload.result.status, "EXPIRED");
      assert.equal(effFragPostExpiredPayload.result.superseded, true);

      const effFrag252Res = await fetch(`${base}/v1/ecommerce-tax/effectiveness`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ doc_uri_or_node_uri: "vn/nd/2026/252-nd-cp#art44", as_of_date: "2026-07-15" }),
      });
      assert.equal(effFrag252Res.status, 200);
      const effFrag252Payload = await effFrag252Res.json();
      assert.equal(effFrag252Payload.result.status, "EFFECTIVE");
      assert.equal(effFrag252Payload.result.canonicalUri, "vn/nd/2026/252-nd-cp");

      // Pre-cutover impact request omitting date_a clamps default date_a to date_b instead of 400
      const preImpactRes = await fetch(`${base}/v1/ecommerce-tax/compliance/impact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date_b: "2025-06-15" }),
      });
      assert.equal(preImpactRes.status, 200);
      assert.equal((await preImpactRes.json()).impact.date_a, "2025-06-15");
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it("supports CLI --offline demo, --fail-on-severity exit code 2, and compliant exit code 0", async () => {
    const demo = await runCli(["--offline", "--as-of", "2026-07-15"]);
    assert.equal(demo.exitCode, 0);
    assert.ok(demo.stdout.includes("[offline_demo]"));
    assert.ok(demo.stdout.includes("Disclaimer (EN):"));
    assert.ok(demo.stdout.includes("Miễn trừ (VI):"));

    // Pre-cutover CLI demo (as-of < 2025-06-30) must succeed without throwing date_a > date_b
    const preDemo = await runCli(["--offline", "--as-of", "2025-06-15"]);
    assert.equal(preDemo.exitCode, 0);
    assert.ok(preDemo.stdout.includes("[offline_demo]"));

    const failRun = spawnSync(
      process.execPath,
      [
        join(STARTER_ROOT, "src/cli.mjs"),
        "samples/platform-seller-policy-legacy.md",
        "--workspace",
        STARTER_ROOT,
        "--offline",
        "--as-of",
        "2026-07-15",
        "--fail-on-severity",
        "high",
      ],
      { encoding: "utf8" }
    );
    assert.equal(failRun.status, 2);

    const passRun = spawnSync(
      process.execPath,
      [
        join(STARTER_ROOT, "src/cli.mjs"),
        "samples/platform-seller-policy-compliant.md",
        "--workspace",
        STARTER_ROOT,
        "--offline",
        "--as-of",
        "2026-07-15",
        "--fail-on-severity",
        "medium",
      ],
      { encoding: "utf8" }
    );
    assert.equal(passRun.status, 0);
    assert.equal(shouldFailOnSeverity([{ severity: "high" }], "high"), true);
    assert.equal(parseCliArgs(["--format", "sarif"]).format, "sarif");
    assert.deepEqual(
      parseCliArgs(["--allowed-host", "tax-gw.internal"]).allowedHosts,
      ["tax-gw.internal"]
    );
    assert.equal(OFFLINE_STATUTE_FIXTURES["01/2021/NĐ-CP"].replaced_by_doc_number, "168/2025/NĐ-CP");
    assert.equal(buildOfflineEcommerceTaxImpact().human_review_required, true);
    assert.equal(
      buildOfflineEcommerceTaxImpact({ docUri: "vn/luat/2023/19-2023-qh15" }).impact_level,
      "unverified_offline"
    );
    const dec254Pre = buildOfflineEcommerceTaxImpact({
      docUri: "vn/nd/2026/254-nd-cp",
      dateA: "2025-06-30",
      dateB: "2025-12-31",
    });
    assert.equal(dec254Pre.impact_level, "low");
    assert.equal(dec254Pre.added_obligations.length, 0);
    assert.equal(dec254Pre.modified_obligations.length, 0);
    assert.equal(extractLegalCitations(["Decree 117/2025/NĐ-CP & 15/VBHN-BTC"]).consolidatedVbhn.length, 1);
    assert.ok(BILINGUAL_DISCLAIMER.en.includes("Not legal advice"));
  });
});

describe("2026-07-01 Statutory Cutover (252/2026, 122/2025, 248/2026, Art. 53 & Art. 44(2)(b)) — Issue #672", () => {
  it("switches timeline accurately across 2026-06-30, 2026-07-01, 2026-12-26, and 2027-07-01", () => {
    const pre = resolveEcommerceTaxTimeline("2026-06-30");
    assert.equal(pre.platform_withholding_active, true);
    assert.equal(pre.decree_117_2025_active, true);
    assert.equal(pre.decree_252_2026_active, false);
    assert.equal(pre.platform_withholding_statute, "117/2025/NĐ-CP");
    assert.equal(pre.tax_administration_law, "38/2019/QH14");
    assert.equal(pre.tax_administration_decree, "91/2022/NĐ-CP");
    assert.equal(pre.ecommerce_law, null);
    assert.equal(pre.ecommerce_decree, "52/2013/NĐ-CP");
    assert.equal(pre.ecommerce_amending_decree, "85/2021/NĐ-CP");
    assert.equal(pre.decree_248_2026_active, false);
    assert.equal(pre.ecommerce_art_53_transition_active, false);
    assert.equal(pre.ecommerce_art_53_transition_end_date, null);

    for (const postDate of ["2026-07-01", "2026-12-26"]) {
      const post = resolveEcommerceTaxTimeline(postDate);
      assert.equal(post.platform_withholding_active, true);
      assert.equal(post.decree_117_2025_active, false);
      assert.equal(post.decree_252_2026_active, true);
      assert.equal(post.platform_withholding_statute, "252/2026/NĐ-CP");
      assert.equal(post.tax_administration_law, "108/2025/QH15");
      assert.equal(post.tax_administration_decree, "252/2026/NĐ-CP");
      assert.equal(post.ecommerce_law, "122/2025/QH15");
      assert.equal(post.ecommerce_decree, "248/2026/NĐ-CP");
      assert.equal(post.ecommerce_amending_decree, null);
      assert.equal(post.decree_248_2026_active, true);
      assert.equal(post.ecommerce_art_53_transition_active, true);
      assert.equal(post.ecommerce_art_53_transition_end_date, "2027-06-30");
    }

    const postArt53 = resolveEcommerceTaxTimeline("2027-07-01");
    assert.equal(postArt53.decree_248_2026_active, true);
    assert.equal(postArt53.ecommerce_art_53_transition_active, false);
    assert.equal(postArt53.ecommerce_art_53_transition_end_date, "2027-06-30");
  });

  it("verifies expired old decrees and operative new statutes (doc numbers & canonical URIs) on both sides of 2026-07-01", () => {
    const oldDecrees = [
      ["117/2025/NĐ-CP", "EFFECTIVE", "252/2026/NĐ-CP"],
      ["91/2022/NĐ-CP", "EFFECTIVE", "252/2026/NĐ-CP"],
      ["126/2020/NĐ-CP", "AMENDED", "252/2026/NĐ-CP"],
      ["52/2013/NĐ-CP", "AMENDED", "248/2026/NĐ-CP"],
      ["85/2021/NĐ-CP", "EFFECTIVE", "248/2026/NĐ-CP"],
    ];

    for (const [docNum, preStatus, replacement] of oldDecrees) {
      const preRes = verifyCitationOffline(
        { kind: "doc_number", raw: docNum, citedDocNumber: docNum, claimText: `Pursuant to ${docNum}`, line: 1 },
        "2026-06-30"
      );
      assert.equal(preRes.status, preStatus, `${docNum} must be ${preStatus} on 2026-06-30`);
      assert.equal(preRes.superseded, false);
      assert.equal(preRes.finding, null);

      for (const postDate of ["2026-07-01", "2026-12-26"]) {
        const postRes = verifyCitationOffline(
          { kind: "doc_number", raw: docNum, citedDocNumber: docNum, claimText: `Pursuant to ${docNum}`, line: 1 },
          postDate
        );
        assert.equal(postRes.status, "EXPIRED", `${docNum} must be EXPIRED on ${postDate}`);
        assert.equal(postRes.superseded, true);
        assert.equal(postRes.replacedBy, replacement);
        assert.equal(postRes.finding?.ruleId, "citation-expired-superseded");
        assert.equal(postRes.finding?.severity, "high");
      }
    }

    const newStatutes = [
      ["122/2025/QH15", "vn/luat/2025/122-2025-qh15"],
      ["248/2026/NĐ-CP", "vn/nd/2026/248-nd-cp"],
      ["252/2026/NĐ-CP", "vn/nd/2026/252-nd-cp"],
    ];

    for (const [docNum, uri] of newStatutes) {
      const preDoc = verifyCitationOffline(
        { kind: "doc_number", raw: docNum, citedDocNumber: docNum, line: 1 },
        "2026-06-30"
      );
      assert.equal(preDoc.status, "NOT_YET_EFFECTIVE");

      for (const postDate of ["2026-07-01", "2026-12-26"]) {
        const postDoc = verifyCitationOffline(
          { kind: "doc_number", raw: docNum, citedDocNumber: docNum, line: 1 },
          postDate
        );
        assert.equal(postDoc.status, "EFFECTIVE", `${docNum} must be EFFECTIVE on ${postDate}`);
        assert.equal(postDoc.canonicalUri, uri);
        assert.equal(postDoc.verified, true);
        assert.equal(postDoc.finding, null);

        const postUri = verifyCitationOffline(
          { kind: "canonical_uri", raw: uri, canonicalUri: uri, line: 1, invalidSyntax: false },
          postDate
        );
        assert.equal(postUri.status, "EFFECTIVE", `${uri} must be EFFECTIVE on ${postDate}`);
        assert.equal(postUri.docNumber, docNum);
        assert.equal(postUri.finding, null);
      }
    }

    // VBHN remediation on/after 2026-07-01 must point to new operative statutes, never expired decrees
    const vbhnBctPost = verifyCitationOffline(
      { kind: "doc_number", raw: "01/VBHN-BCT", citedDocNumber: "01/VBHN-BCT", isVbhn: true, line: 1 },
      "2026-12-26"
    );
    assert.ok(vbhnBctPost.finding.remediation.en.includes("122/2025/QH15"));
    assert.ok(vbhnBctPost.finding.remediation.en.includes("248/2026/NĐ-CP"));
    assert.equal(vbhnBctPost.finding.remediation.en.includes("52/2013"), false);

    const vbhnBtcPost = verifyCitationOffline(
      { kind: "doc_number", raw: "15/VBHN-BTC", citedDocNumber: "15/VBHN-BTC", isVbhn: true, line: 1 },
      "2026-12-26"
    );
    assert.ok(vbhnBtcPost.finding.remediation.en.includes("252/2026/NĐ-CP"));
    assert.equal(vbhnBtcPost.finding.remediation.en.includes("117/2025"), false);
  });

  it("models Decree 248/2026 Art. 53 transition (through 2027-06-30), historical context, and post-2026-07-01 remediation", async () => {
    // 1. Policy citing current 2026-07-01 statutes produces ALLOW with 0 findings and no UNVERIFIED_OFFLINE
    const modernPolicy = await auditPolicyDocument({
      content: [
        "# Post-2026-07-01 Platform Policy",
        "Registered with MOIT (https://online.gov.vn/) under E-Commerce Law 122/2025/QH15 and Decree 248/2026/NĐ-CP.",
        "Platform withholds VAT & PIT under Law 108/2025/QH15 and Decree 252/2026/NĐ-CP (Arts. 43-46): goods 1% VAT / 0.5% PIT, services 5% VAT / 2% PIT; undetermined orders apply the highest rate per Art. 44(2)(b).",
        "Consumer return, refund, and sponsored ad disclosures follow Law 19/2023/QH15.",
      ].join("\n"),
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(modernPolicy.decision, "ALLOW");
    assert.equal(modernPolicy.summary.totalFindings, 0);
    assert.equal(modernPolicy.citations.operative.some((c) => c.status === "UNVERIFIED_OFFLINE"), false);

    // 2. Updated sample compliant policy passes at 2026-07-01 and 2026-12-26
    for (const d of ["2026-07-01", "2026-12-26"]) {
      const sampleRes = await auditPolicyDocument({
        filePath: "samples/platform-seller-policy-compliant.md",
        workspaceRoot: STARTER_ROOT,
        asOfDate: d,
        offline: true,
      });
      assert.equal(sampleRes.decision, "ALLOW", `Compliant sample must ALLOW on ${d}`);
      assert.equal(sampleRes.summary.totalFindings, 0);
    }

    // 3. Policy citing old decrees as operative at 2026-12-26 MUST HOLD with superseded findings
    const oldOperativePolicy = await auditPolicyDocument({
      content: [
        "# Outdated 2025 Policy",
        "Registered with MOIT (https://online.gov.vn/) pursuant to Decree 52/2013/NĐ-CP and Decree 85/2021/NĐ-CP.",
        "Platform withholds VAT & PIT under Decree 117/2025/NĐ-CP and reports seller data under Decree 91/2022/NĐ-CP.",
        "Return & refund channel under Law 19/2023/QH15.",
      ].join("\n"),
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(oldOperativePolicy.decision, "HOLD");
    assert.equal(oldOperativePolicy.citations.expiredOrSupersededCount, 4);
    assert.equal(
      oldOperativePolicy.allFindings.filter((f) => f.ruleId === "citation-expired-superseded").length,
      4
    );

    // 4. Legitimate Art. 53 legacy confirmation transition is recognized through 2027-06-30, and EXPIRED on 2027-07-01
    const art53PolicyContent = [
      "# Legacy-Confirmed Marketplace Operating Under Art. 53 Transition",
      "This platform was confirmed with MOIT (https://online.gov.vn/) prior to 2026-07-01 under Decree 52/2013/NĐ-CP (amended by Decree 85/2021/NĐ-CP) and continues operating under Decree 248/2026/NĐ-CP Art. 53 transition through 2027-06-30 while filing dossier amendments to comply with Law 122/2025/QH15 and Decree 248/2026/NĐ-CP.",
      "Platform tax withholding complies with Law 108/2025/QH15 and Decree 252/2026/NĐ-CP (replacing Decree 117/2025/NĐ-CP effective 2026-07-01).",
      "Return & refund channel follows Law 19/2023/QH15.",
    ].join("\n");

    const art53DuringWindow = await auditPolicyDocument({
      content: art53PolicyContent,
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(art53DuringWindow.decision, "ALLOW");
    assert.equal(art53DuringWindow.summary.totalFindings, 0);
    assert.equal(
      art53DuringWindow.citations.operative.find((c) => c.docNumber === "52/2013/NĐ-CP")?.status,
      "TRANSITIONAL"
    );
    assert.equal(
      art53DuringWindow.citations.operative.find((c) => c.docNumber === "85/2021/NĐ-CP")?.status,
      "TRANSITIONAL"
    );
    assert.equal(
      art53DuringWindow.citations.operative.find((c) => c.docNumber === "117/2025/NĐ-CP")?.status,
      "HISTORICAL_REFERENCE"
    );

    const art53AfterExpiry = await auditPolicyDocument({
      content: art53PolicyContent,
      asOfDate: "2027-07-01",
      offline: true,
    });
    assert.equal(art53AfterExpiry.decision, "HOLD");
    assert.equal(
      art53AfterExpiry.citations.operative.find((c) => c.docNumber === "52/2013/NĐ-CP")?.status,
      "EXPIRED"
    );
    assert.equal(
      art53AfterExpiry.citations.operative.find((c) => c.docNumber === "85/2021/NĐ-CP")?.status,
      "EXPIRED"
    );
    assert.ok(
      art53AfterExpiry.allFindings.some(
        (f) => f.ruleId === "citation-expired-superseded" && f.riskSummary.en.includes("2027-06-30")
      )
    );

    // 5. Missing MOIT disclosure remediation: pre-2026-07-01 cites 52/2013 & 85/2021; post-2026-07-01 cites 122/2025 & 248/2026 ONLY
    const missingPre = await auditPolicyDocument({
      content: "Return & refund channel under Law 19/2023/QH15.",
      asOfDate: "2026-06-30",
      offline: true,
    });
    const preEcomFinding = missingPre.allFindings.find(
      (f) => f.ruleId === "policy-ecommerce-decree-52-85-disclosure"
    );
    assert.ok(preEcomFinding, "Pre-2026-07-01 missing MOIT disclosure should cite 52/2013 & 85/2021");
    assert.deepEqual(preEcomFinding.statutoryRefs, ["52/2013/NĐ-CP", "85/2021/NĐ-CP"]);

    const missingPost = await auditPolicyDocument({
      content: "Return & refund channel under Law 19/2023/QH15.",
      asOfDate: "2026-12-26",
      offline: true,
    });
    const postEcomFinding = missingPost.allFindings.find(
      (f) => f.ruleId === "policy-ecommerce-law-122-decree-248-disclosure"
    );
    assert.ok(postEcomFinding, "Post-2026-07-01 missing MOIT disclosure should cite 122/2025 & 248/2026");
    assert.deepEqual(postEcomFinding.statutoryRefs, ["122/2025/QH15", "248/2026/NĐ-CP"]);
    assert.equal(postEcomFinding.remediation.en.includes("52/2013"), false);
    assert.equal(postEcomFinding.remediation.en.includes("85/2021"), false);
    assert.equal(postEcomFinding.remediation.vi.includes("52/2013"), false);
    assert.equal(postEcomFinding.remediation.vi.includes("85/2021"), false);
  });

  it("enforces Decree 252/2026 Art. 44(2)(b) highest-rate fallback in withholding math, settlement batches, policies & SARIF", async () => {
    assert.deepEqual(DECREE_252_ART44_2B_FALLBACK_RATE, {
      vat_pct: 5,
      pit_resident_pct: 2,
      pit_non_resident_pct: 5,
    });

    // Pre-cutover (2026-06-30): unclassified fails as INSUFFICIENT_OR_INVALID_INPUTS
    const preUnclass = computePlatformWithholding({
      sellerType: "household_business",
      residencyStatus: "resident",
      supplyCategory: "unclassified",
      grossRevenueVnd: 10_000_000,
      platformHasPayment: true,
      settlementDate: "2026-06-30",
    });
    assert.equal(preUnclass.operative_statute, "117/2025/NĐ-CP");
    assert.equal(preUnclass.highest_rate_fallback_applied, false);
    assert.equal(preUnclass.reason, "INSUFFICIENT_OR_INVALID_INPUTS");

    // Post-cutover (2026-07-01 & 2026-12-26): unclassified applies highest rate (5% VAT + 2% resident / 5% non-resident PIT)
    const postResUnclass = computePlatformWithholding({
      sellerType: "household_business",
      residencyStatus: "resident",
      supplyCategory: "unclassified",
      grossRevenueVnd: 10_000_000,
      platformHasPayment: true,
      settlementDate: "2026-07-01",
    });
    assert.equal(postResUnclass.operative_statute, "252/2026/NĐ-CP");
    assert.equal(postResUnclass.highest_rate_fallback_applied, true);
    assert.equal(postResUnclass.reason, "DECREE_252_2026_ART44_2B_HIGHEST_RATE_FALLBACK");
    assert.equal(postResUnclass.vat_rate_pct, 5);
    assert.equal(postResUnclass.pit_rate_pct, 2);
    assert.equal(postResUnclass.expected_vat_vnd, 500_000);
    assert.equal(postResUnclass.expected_pit_vnd, 200_000);

    const postNonResUnclass = computePlatformWithholding({
      sellerType: "individual",
      residencyStatus: "non_resident",
      supplyCategory: null,
      grossRevenueVnd: 10_000_000,
      platformHasPayment: true,
      settlementDate: "2026-12-26",
    });
    assert.equal(postNonResUnclass.highest_rate_fallback_applied, true);
    assert.equal(postNonResUnclass.expected_vat_vnd, 500_000);
    assert.equal(postNonResUnclass.expected_pit_vnd, 500_000);

    // Settlement batch with unclassified orders (including Vietnamese alias "không xác định")
    const batch = await auditSettlementBatch({
      input: {
        batch_id: "ART44-2B-BATCH",
        platform: "Shopee",
        platform_has_payment: true,
        orders: [
          {
            order_id: "UNCLASS-OK",
            seller_id: "HKD-U1",
            seller_type: "household_business",
            residency_status: "resident",
            seller_cccd: "001095012345",
            supply_category: "không xác định",
            gross_revenue_vnd: 10_000_000,
            vat_withheld_vnd: 500_000,
            pit_withheld_vnd: 200_000,
            settlement_date: "2026-12-26",
            einvoice_issued: true,
          },
          {
            order_id: "UNCLASS-SHORT",
            seller_id: "HKD-U2",
            seller_type: "household_business",
            residency_status: "resident",
            seller_cccd: "001095012345",
            supply_category: "unclassified",
            gross_revenue_vnd: 10_000_000,
            vat_withheld_vnd: 100_000,
            pit_withheld_vnd: 50_000,
            settlement_date: "2026-12-26",
            einvoice_issued: true,
          },
        ],
      },
      asOfDate: "2026-12-26",
      offline: true,
    });
    const byId = new Map(batch.orders.map((o) => [o.order_id, o]));
    assert.equal(byId.get("UNCLASS-OK").supply_category, "unclassified");
    assert.equal(byId.get("UNCLASS-OK").decision, "ALLOW");
    assert.ok(
      byId.get("UNCLASS-OK").findings.some(
        (f) => f.ruleId === "decree-252-art44-2b-highest-rate-fallback" && f.severity === "low"
      )
    );
    assert.equal(byId.get("UNCLASS-SHORT").decision, "HOLD");
    const shortFinding = byId
      .get("UNCLASS-SHORT")
      .findings.find((f) => f.ruleId === "decree-117-under-withholding");
    assert.ok(shortFinding);
    assert.equal(shortFinding.severity, "critical");
    assert.ok(shortFinding.title.en.includes("Decree 252/2026/NĐ-CP"));
    assert.ok(shortFinding.title.en.includes("Art. 44(2)(b)"));
    assert.deepEqual(shortFinding.statutoryRefs, ["252/2026/NĐ-CP", "108/2025/QH15"]);
    assert.equal(batch.totals.total_shortfall_vnd, 550_000);

    // SARIF & Markdown & CSV for post-2026-07-01 settlement name 252/2026/NĐ-CP as legal basis
    const sarif = buildSarifReport(batch);
    assert.equal(sarif.runs[0].properties.operativeWithholdingStatute, "252/2026/NĐ-CP");
    assert.equal(sarif.runs[0].properties.operativeEcommerceStatute, "122/2025/QH15 + 248/2026/NĐ-CP");
    const underRule = sarif.runs[0].tool.driver.rules.find((r) => r.id === "decree-117-under-withholding");
    assert.ok(underRule.shortDescription.text.includes("252/2026/NĐ-CP"));
    assert.ok(underRule.properties.tags.includes("decree-252-2026"));
    const csv = formatCsvReport(batch);
    assert.ok(csv.includes("252/2026/NĐ-CP"));
    const md = formatMarkdownReport(batch);
    assert.ok(md.includes("122/2025/QH15 + 248/2026/NĐ-CP"));
    assert.ok(md.includes("Withholding `252/2026/NĐ-CP`"));

    // Policy clause rule: defaulting undetermined transactions to lowest/goods rate MUST HOLD
    const badFallbackPolicy = await auditPolicyDocument({
      content: [
        "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) and return/refund under Law 19/2023/QH15.",
        "Where the platform cannot determine whether a transaction is goods or services, it defaults to the 1% VAT goods rate.",
      ].join("\n"),
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(badFallbackPolicy.decision, "HOLD");
    assert.ok(
      badFallbackPolicy.allFindings.some(
        (f) => f.ruleId === "policy-decree-252-art44-2b-unclassified-rate-violation" && f.severity === "high"
      )
    );

    // Policy clause rule: rate schedule omitting Art. 44(2)(b) fallback MUST WARN
    const omittedFallbackPolicy = await auditPolicyDocument({
      content: [
        "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) and return/refund under Law 19/2023/QH15.",
        "Under Decree 252/2026/NĐ-CP, the platform withholds VAT & PIT: goods 1% VAT + 0.5% PIT; services 5% VAT + 2% PIT.",
      ].join("\n"),
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(omittedFallbackPolicy.decision, "WARN");
    assert.ok(
      omittedFallbackPolicy.allFindings.some(
        (f) => f.ruleId === "policy-decree-252-art44-2b-fallback-omitted" && f.severity === "medium"
      )
    );

    // Offline regulatory impact fixtures cover 252/2026, 248/2026, and 122/2025
    const impact252 = buildOfflineEcommerceTaxImpact({
      docUri: "vn/nd/2026/252-nd-cp",
      dateA: "2026-06-30",
      dateB: "2026-12-26",
    });
    assert.equal(impact252.impact_level, "high");
    assert.ok(impact252.affected_rule_codes.includes("DECREE-252-2026-WITHHOLDING-REPLACEMENT"));

    const impact248 = buildOfflineEcommerceTaxImpact({
      docUri: "vn/nd/2026/248-nd-cp",
      dateA: "2026-06-30",
      dateB: "2026-12-26",
    });
    assert.equal(impact248.impact_level, "high");
    assert.ok(impact248.affected_rule_codes.includes("LAW-122-2025-DECREE-248-2026-ECOMMERCE"));
  });

  it("blocks historical-reference & Art. 44(2)(b) bypasses, handles wrapped Art. 53, non-payment unclassified, Art. 11 pre-cutover, and live Art. 53 parity", async () => {
    // 1. P1 regression: historical_reference must NOT hide operative reliance on expired 117/2025
    // across clauses, long single-line paragraphs (>480 chars), or same-clause contrast ("still applies" / "vẫn áp dụng")
    for (const deceptivePolicy of [
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nDecree 252/2026/NĐ-CP replaces Decree 126/2020/NĐ-CP; the platform withholds VAT & PIT under Decree 117/2025/NĐ-CP.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nDecree 252/2026/NĐ-CP replaces Decree 117/2025/NĐ-CP. The platform withholds VAT & PIT under Decree 117/2025/NĐ-CP.",
      `MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nDecree 252/2026/NĐ-CP replaces Decree 117/2025/NĐ-CP. ${"Additional settlement documentation details. ".repeat(18)}The platform withholds under Decree 117/2025/NĐ-CP.`,
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nAlthough Decree 252/2026/NĐ-CP replaced Decree 117/2025/NĐ-CP, the platform still applies Decree 117/2025/NĐ-CP rates.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nNghị định 252/2026/NĐ-CP thay thế Nghị định 117/2025/NĐ-CP nhưng sàn vẫn áp dụng Nghị định 117/2025/NĐ-CP.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nNghị định 252/2026/NĐ-CP không thay thế Nghị định 117/2025/NĐ-CP.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nDecree 252/2026/NĐ-CP has not replaced Decree 117/2025/NĐ-CP.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nNghị định 117/2025/NĐ-CP chưa bị bãi bỏ bởi Nghị định 252/2026/NĐ-CP.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nDecree 252/2026/NĐ-CP replaces Decree 117/2025/NĐ-CP. The platform withholds VAT & PIT under vn/nd/2025/117-nd-cp.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nDecree 252/2026/NĐ-CP replaces Decree 117/2025/NĐ-CP, with VAT and PIT withheld in accordance with Decree 117/2025/NĐ-CP.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nThe platform continues to withhold under Decree 117/2025/NĐ-CP, not Decree 252/2026/NĐ-CP, as before 2026-07-01.",
    ]) {
      const res = await auditPolicyDocument({
        content: deceptivePolicy,
        asOfDate: "2026-12-26",
        offline: true,
      });
      assert.equal(res.decision, "HOLD", `Must HOLD deceptive reliance on 117/2025:\n${deceptivePolicy}`);
      assert.ok(
        res.citations.operative.some(
          (c) => c.docNumber === "117/2025/NĐ-CP" && c.status === "EXPIRED" && c.superseded === true
        ),
        `Expected EXPIRED 117/2025/NĐ-CP finding for:\n${deceptivePolicy}`
      );
    }

    // 1a. P1 regression: plural base verb form ("repeal") is valid historical replacement; negated plural ("do not repeal") MUST HOLD
    const pluralRepealAllow = await auditPolicyDocument({
      content:
        "MOIT online.gov.vn & refund policy (Law 19/2023/QH15).\nLaw 122/2025/QH15 and Decree 248/2026/NĐ-CP repeal Decrees 52/2013/NĐ-CP and 85/2021/NĐ-CP.",
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(pluralRepealAllow.decision, "ALLOW");
    assert.equal(pluralRepealAllow.summary.totalFindings, 0);
    assert.equal(
      pluralRepealAllow.citations.operative.find((c) => c.docNumber === "52/2013/NĐ-CP")?.status,
      "HISTORICAL_REFERENCE"
    );
    assert.equal(
      pluralRepealAllow.citations.operative.find((c) => c.docNumber === "85/2021/NĐ-CP")?.status,
      "HISTORICAL_REFERENCE"
    );

    const pluralRepealNegatedHold = await auditPolicyDocument({
      content:
        "MOIT online.gov.vn & refund policy (Law 19/2023/QH15).\nLaw 122/2025/QH15 and Decree 248/2026/NĐ-CP do not repeal Decrees 52/2013/NĐ-CP and 85/2021/NĐ-CP.",
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(pluralRepealNegatedHold.decision, "HOLD");
    assert.equal(pluralRepealNegatedHold.citations.expiredOrSupersededCount, 2);

    // 1a2. P2 regression: Arts./Ch. abbreviations AND mixed lawful Art. 53 + historical clauses in one paragraph must ALLOW
    const artsAbbrevAllow = await auditPolicyDocument({
      content:
        "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nDecree 252/2026/NĐ-CP (Ch. III, Arts. 43-46) replaces Decree 117/2025/NĐ-CP.",
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(artsAbbrevAllow.decision, "ALLOW");
    assert.equal(artsAbbrevAllow.summary.totalFindings, 0);
    assert.equal(
      artsAbbrevAllow.citations.operative.find((c) => c.docNumber === "117/2025/NĐ-CP")?.status,
      "HISTORICAL_REFERENCE"
    );

    const mixedArt53AndHistAllow = await auditPolicyDocument({
      content:
        "MOIT online.gov.vn & refund policy (Law 19/2023/QH15).\nThis platform was registered before 2026-07-01 under Decree 52/2013/NĐ-CP and continues under Decree 248/2026/NĐ-CP Art. 53. Decree 248/2026/NĐ-CP replaces Decree 52/2013/NĐ-CP.",
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(mixedArt53AndHistAllow.decision, "ALLOW");
    assert.equal(mixedArt53AndHistAllow.summary.totalFindings, 0);
    const mixed52Cits = mixedArt53AndHistAllow.citations.operative.filter(
      (c) => c.docNumber === "52/2013/NĐ-CP"
    );
    assert.equal(mixed52Cits.length, 2);
    assert.equal(mixed52Cits[0].status, "TRANSITIONAL");
    assert.equal(mixed52Cits[1].status, "HISTORICAL_REFERENCE");

    // 1b. P1/P2 regression: ineligible Art. 53 claims (post-cutover registration, negated 248/2026, negated prior registration, mixed operative clause / URI) MUST HOLD
    for (const badArt53Policy of [
      "MOIT online.gov.vn & refund policy (Law 19/2023/QH15).\nThis platform registered in August 2026 under Decree 52/2013/NĐ-CP pursuant to Decree 248/2026/NĐ-CP Art. 53.",
      "MOIT online.gov.vn & refund policy (Law 19/2023/QH15).\nDecree 52/2013/NĐ-CP, not Decree 248/2026/NĐ-CP Art. 53, governs this platform.",
      "MOIT online.gov.vn & refund policy (Law 19/2023/QH15).\nPlatforms not registered before 2026-07-01 may operate under Decree 52/2013/NĐ-CP pursuant to Decree 248/2026/NĐ-CP Art. 53.",
      "MOIT online.gov.vn & refund policy (Law 19/2023/QH15).\nConfirmed prior to 2026-07-01 under Decree 52/2013/NĐ-CP under Decree 248/2026/NĐ-CP Art. 53 transition. New sellers register under Decree 52/2013/NĐ-CP.",
      "MOIT online.gov.vn & refund policy (Law 19/2023/QH15).\nConfirmed prior to 2026-07-01 under Decree 52/2013/NĐ-CP under Decree 248/2026/NĐ-CP Art. 53 transition. New sellers register under vn/nd/2013/52-nd-cp.",
    ]) {
      const res = await auditPolicyDocument({
        content: badArt53Policy,
        asOfDate: "2026-12-26",
        offline: true,
      });
      assert.equal(res.decision, "HOLD", `Must HOLD invalid Art. 53 claim:\n${badArt53Policy}`);
      assert.ok(
        res.citations.operative.some((c) => c.docNumber === "52/2013/NĐ-CP" && c.status === "EXPIRED")
      );
    }

    // 2. P1 regression: citing Art. 44(2)(b) / Điều 44 or negating "highest rate" / numeric "5% VAT + 2% PIT" while applying lowest/goods rate MUST still HOLD (EN & VI)
    for (const badArt44Policy of [
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions under Decree 252/2026/NĐ-CP Art. 44(2)(b) are withheld at the lowest rate.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nTheo điểm b khoản 2 Điều 44 Nghị định 252/2026/NĐ-CP, giao dịch không xác định được hàng hóa hay dịch vụ áp dụng mức thuế suất thấp nhất (1% GTGT).",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions are withheld at the goods rate, not the highest rate.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions are withheld at the goods rate and do not use the highest rate.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions are withheld at the goods rate and does not apply the highest rate.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions are withheld at the goods rate, not withheld at the highest rate.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nGiao dịch không xác định được áp dụng mức hàng hóa, không khấu trừ theo mức cao nhất.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nGoods 1% VAT + 0.5% PIT, services 5% VAT + 2% PIT, and unclassified transactions 1% VAT + 0.5% PIT.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nGoods 1% VAT + 0.5% PIT, services 5% VAT + 2% PIT and unclassified transactions 1% VAT + 0.5% PIT.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nHàng hóa 1% GTGT + 0,5% TNCN, dịch vụ 5% GTGT + 2% TNCN, giao dịch chưa phân loại 1% GTGT + 0,5% TNCN.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nHàng hóa 1% GTGT + 0,5% TNCN, dịch vụ 5% GTGT + 2% TNCN và giao dịch chưa phân loại 1% GTGT + 0,5% TNCN.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nWhere the platform cannot determine whether a transaction is goods, services, or transport, it defaults to the 1% VAT goods rate.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nGiao dịch không xác định được hàng hóa, dịch vụ áp dụng mức thấp nhất.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nFor undetermined transactions, goods rate applies.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n1% VAT + 0.5% PIT for goods and unclassified transactions, 5% VAT + 2% PIT for services.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\n1% GTGT + 0,5% TNCN cho hàng hóa và giao dịch chưa phân loại, 5% GTGT + 2% TNCN cho dịch vụ.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUnclassified transactions: VAT 1%, PIT 0.5%.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nGiao dịch chưa phân loại: GTGT 1%, TNCN 0,5%.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUnclassified transactions 3% VAT + 1.5% PIT.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions are withheld at 1% VAT + 0.5% PIT, not 5% VAT + 2% PIT.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions are withheld at 1% VAT + 0.5% PIT instead of 5% VAT + 2% PIT.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nGiao dịch không xác định được hàng hóa hay dịch vụ khấu trừ theo mức hàng hóa, không áp dụng mức cao nhất.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nGiao dịch không xác định được hàng hóa hay dịch vụ khấu trừ 1% GTGT + 0,5% TNCN thay vì 5% GTGT + 2% TNCN.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUnclassified transactions: 5% VAT + 2% PIT (non-resident).",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | VAT | PIT |\n| --- | --- | --- |\n| Goods | 1% | 0.5% |\n| Services | 5% | 2% |\n| Unclassified | 1% | 0.5% |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | VAT | Resident PIT | Non-Resident PIT |\n| --- | --- | --- | --- |\n| Goods | 1% | 0.5% | 1% |\n| Unclassified | 5% | 2% | 1% |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | VAT | PIT (resident / non-resident) |\n| --- | --- | --- |\n| Goods | 1% | 0.5% / 1% |\n| Unclassified | 5% | 2% / 2% |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | VAT | PIT Rate (`non_resident`) |\n| --- | --- | --- |\n| Goods | 1% | 1% |\n| Unclassified | 5% | 2% |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions are withheld at the highest rate of 1% VAT + 0.5% PIT.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions: 5% VAT + 0.5% resident / 5% non-resident PIT.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions: 5% VAT + 5% non-resident / 0.5% resident PIT.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nGiao dịch chưa phân loại: 5% GTGT + 0,5% cư trú / 5% không cư trú TNCN.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | VAT + PIT |\n| --- | --- |\n| Goods | 1% + 0.5% |\n| Unclassified | 1% + 0.5% |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUnclassified transactions from non-resident sellers: 5% VAT + 2% PIT.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | Residency | VAT | PIT |\n| --- | --- | --- | --- |\n| Goods | Non-resident | 1% | 1% |\n| Unclassified | Non-resident | 5% | 2% |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions: 5% VAT + 2% PIT for non-residents.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | VAT | PIT (non-residents) |\n| --- | --- | --- |\n| Goods | 1% | 1% |\n| Unclassified | 5% | 2% |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nWhere the platform cannot determine whether a transaction is goods vs. services, it withholds at the goods rate (1% VAT + 0.5% PIT).",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nWhen the supply category cannot be determined, the platform withholds at the goods rate (1% VAT + 0.5% PIT).",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\nUnclassified transactions:\n- 1% VAT + 0.5% PIT",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | Withholding rate |\n| --- | --- |\n| Goods | 1% VAT + 0.5% PIT |\n| Services | 5% VAT + 2% PIT |\n| Unclassified | 1% VAT + 0.5% PIT |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUnclassified transactions are withheld at the goods rate even though the law prescribes the highest applicable rate.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nGiao dịch không xác định được: sàn không khấu trừ theo mức cao nhất.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUnclassified transactions: 5% VAT + 2% PIT (1% for non-resident sellers).",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUnclassified transactions: 5% VAT + 2% PIT (2% for non-resident sellers).",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nGiao dịch chưa phân loại: 5% GTGT + 2% TNCN (1% nếu không cư trú).",
    ]) {
      const res = await auditPolicyDocument({
        content: badArt44Policy,
        asOfDate: "2026-12-26",
        offline: true,
      });
      assert.equal(res.decision, "HOLD", `Must HOLD Art. 44(2)(b) violation:\n${badArt44Policy}`);
      assert.ok(
        res.allFindings.some((f) => f.ruleId === "policy-decree-252-art44-2b-unclassified-rate-violation"),
        `Expected policy-decree-252-art44-2b-unclassified-rate-violation for:\n${badArt44Policy}`
      );
    }

    // 2b. P2 regression: lawful one-sentence withholding schedule, contrastive prohibition, and VI "mức khấu trừ cao nhất" must ALLOW
    for (const lawfulArt44Doc of [
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUnder Decree 252/2026/NĐ-CP, the platform withholds: Goods 1% VAT + 0.5% PIT, services 5% VAT + 2% PIT, unclassified transactions 5% VAT + 2% PIT.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions must not default to the goods rate; the highest applicable rate applies.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions are withheld at the highest applicable VAT & PIT rate, not the goods rate.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nTheo Nghị định 252/2026/NĐ-CP, sàn khấu trừ: Hàng hóa GTGT 1%, TNCN 0,5%; dịch vụ GTGT 5%, TNCN 2%; giao dịch chưa phân loại áp dụng mức khấu trừ cao nhất.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUnclassified transactions: 5% VAT + 2% PIT (5% for non-resident sellers).",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nGiao dịch chưa phân loại: 5% GTGT + 2% TNCN (5% nếu không cư trú).",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | VAT | Resident PIT | Non-Resident PIT |\n| --- | --- | --- | --- |\n| Goods | 1% | 0.5% | 1% |\n| Services | 5% | 2% | 5% |\n| Unclassified / Undetermined | 5% | 2% | 5% |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | VAT | PIT (resident / non-resident) |\n| --- | --- | --- |\n| Goods | 1% | 0.5% / 1% |\n| Services | 5% | 2% / 5% |\n| Unclassified | 5% | 2% / 5% |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\n\n| Nhóm giao dịch | GTGT | TNCN (cư trú / không cư trú) |\n| --- | --- | --- |\n| Hàng hóa | 1% | 0,5% / 1% |\n| Dịch vụ | 5% | 2% / 5% |\n| Chưa phân loại | 5% | 2% / 5% |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions are withheld at the highest rate (5% VAT + 2% PIT), not 1% VAT + 0.5% PIT.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions are withheld at the highest rate (5% VAT + 2% PIT), not the goods rate (1% VAT + 0.5% PIT).",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUndetermined transactions: 5% VAT + 2% resident / 5% non-resident PIT.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | VAT + PIT |\n| --- | --- |\n| Goods | 1% + 0.5% |\n| Services | 5% + 2% |\n| Unclassified | 5% + 2% |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | Residency | VAT | PIT |\n| --- | --- | --- | --- |\n| Goods | Non-resident | 1% | 1% |\n| Unclassified | Non-resident | 5% | 5% |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | VAT | PIT (residents / non-residents) |\n| --- | --- | --- |\n| Goods | 1% | 0.5% / 1% |\n| Services | 5% | 2% / 5% |\n| Unclassified | 5% | 2% / 5% |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nThe platform withholds 1% VAT + 0.5% PIT for goods and 5% VAT + 2% PIT for services. When the supply category cannot be determined, the highest applicable rate applies.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\nUnclassified transactions:\n- 5% VAT + 2% PIT",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | Withholding rate |\n| --- | --- |\n| Goods | 1% VAT + 0.5% PIT |\n| Services | 5% VAT + 2% PIT |\n| Unclassified | 5% VAT + 2% PIT |",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUnclassified transactions: 5% VAT + 5% PIT for non-residents and 2% PIT for residents.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nGiao dịch chưa phân loại: 5% GTGT + 5% TNCN đối với cá nhân không cư trú và 2% TNCN đối với cá nhân cư trú.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUnclassified transactions shall not be exempt from withholding and are withheld at the highest rate.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nGiao dịch không xác định được: sàn không khấu trừ theo mức thấp nhất mà áp dụng mức cao nhất.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nGiao dịch không xác định được: sàn không khấu trừ thuế theo mức thấp nhất mà áp dụng mức cao nhất.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Category | VAT | Non-Resident PIT | Resident PIT |\n| --- | --- | --- | --- |\n| Goods | 1% | 1% | 0.5% |\n| Services | 5% | 5% | 2% |\n| Unclassified | 5% | 5% | 2% |",
    ]) {
      const lawfulArt44 = await auditPolicyDocument({
        content: lawfulArt44Doc,
        asOfDate: "2026-12-26",
        offline: true,
      });
      assert.equal(lawfulArt44.decision, "ALLOW", `Lawful Art. 44(2)(b) policy must ALLOW:\n${lawfulArt44Doc}`);
      assert.equal(lawfulArt44.summary.totalFindings, 0);
    }

    // 2c. P2 regression: SARIF rule metadata respects per-order regime on pre-2026-07-01 and mixed-date batches
    const preOrderPostAsOfBatch = await auditSettlementBatch({
      input: {
        orders: [
          {
            order_id: "JUNE-SHORT",
            seller_id: "HKD-J1",
            seller_type: "household_business",
            residency_status: "resident",
            seller_cccd: "001095012345",
            supply_category: "goods",
            gross_revenue_vnd: 10_000_000,
            vat_withheld_vnd: 0,
            pit_withheld_vnd: 0,
            settlement_date: "2026-06-30",
            einvoice_issued: true,
          },
        ],
      },
      asOfDate: "2026-12-26",
      offline: true,
    });
    const preOrderSarif = buildSarifReport(preOrderPostAsOfBatch);
    const preUnderRule = preOrderSarif.runs[0].tool.driver.rules.find(
      (r) => r.id === "decree-117-under-withholding"
    );
    assert.ok(preUnderRule.shortDescription.text.includes("117/2025/NĐ-CP"));
    assert.equal(preUnderRule.shortDescription.text.includes("252/2026/NĐ-CP"), false);
    assert.ok(preUnderRule.properties.tags.includes("decree-117-2025"));
    assert.equal(preUnderRule.properties.tags.includes("decree-252-2026"), false);

    // 3. P2 regression: hard-wrapped Art. 53 transition across physical lines must be recognized
    const wrappedArt53 = await auditPolicyDocument({
      content: [
        "This marketplace was confirmed with MOIT (https://online.gov.vn/) prior to 2026-07-01 under Decree 52/2013/NĐ-CP",
        "and continues operating under Decree 248/2026/NĐ-CP Art. 53 transition through 2027-06-30 while amending dossiers.",
        "Return & refund channel follows Law 19/2023/QH15.",
      ].join("\n"),
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(wrappedArt53.decision, "ALLOW");
    const wrapped52 = wrappedArt53.citations.operative.find((c) => c.docNumber === "52/2013/NĐ-CP");
    assert.equal(wrapped52?.status, "TRANSITIONAL");
    assert.equal(wrapped52?.line, 1);

    // 4. P2 regression: non-payment platform + unclassified order must NOT emit highest-rate-fallback or supply-category-invalid
    const nonPayUnclass = await auditSettlementBatch({
      input: {
        orders: [
          {
            order_id: "NP-UNCLASS-1",
            platform: "RaoVatVN",
            platform_has_payment: false,
            seller_id: "IND-NP-1",
            seller_type: "individual",
            residency_status: "resident",
            seller_cccd: "001095012345",
            supply_category: "unclassified",
            gross_revenue_vnd: 5_000_000,
            vat_withheld_vnd: 0,
            pit_withheld_vnd: 0,
            settlement_date: "2026-12-26",
          },
        ],
      },
      offline: true,
    });
    assert.equal(nonPayUnclass.decision, "WARN");
    assert.equal(
      nonPayUnclass.allFindings.some((f) => f.ruleId === "decree-252-art44-2b-highest-rate-fallback"),
      false
    );
    assert.equal(
      nonPayUnclass.allFindings.some((f) => f.ruleId === "supply-category-invalid"),
      false
    );

    // 5. P2 regression: pre-2026-07-01 seller-identity findings cite Decree 117/2025 Art. 11 (not Art. 5)
    const preIdMissing = await auditSettlementBatch({
      input: {
        orders: [
          {
            order_id: "PRE-ID-1",
            seller_id: "HKD-PRE-1",
            seller_type: "household_business",
            residency_status: "resident",
            supply_category: "goods",
            gross_revenue_vnd: 5_000_000,
            vat_withheld_vnd: 50_000,
            pit_withheld_vnd: 25_000,
            settlement_date: "2026-06-30",
            einvoice_issued: true,
          },
        ],
      },
      offline: true,
    });
    const idFinding = preIdMissing.allFindings.find(
      (f) => f.ruleId === "seller-identity-missing-or-invalid"
    );
    assert.ok(idFinding?.riskSummary.en.includes("Art. 11"));
    assert.ok(idFinding?.riskSummary.vi.includes("Điều 11"));

    // 6. P2 regression: live mode parity for Decree 248/2026 Art. 53 transition & historical replacement
    const mockArt53Api = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        res.writeHead(200, { "Content-Type": "application/json" });
        if (req.url === "/v1/law/citations/verify") {
          const isOld = body.cited_doc_number === "52/2013/NĐ-CP" || body.cited_doc_number === "117/2025/NĐ-CP";
          const uri =
            body.cited_doc_number === "52/2013/NĐ-CP"
              ? "vn/nd/2013/52-nd-cp"
              : body.cited_doc_number === "117/2025/NĐ-CP"
                ? "vn/nd/2025/117-nd-cp"
                : body.cited_doc_number === "252/2026/NĐ-CP"
                  ? "vn/nd/2026/252-nd-cp"
                  : "vn/nd/2026/248-nd-cp";
          res.end(
            JSON.stringify({
              verdict: isOld ? "expired" : "supported",
              citation_exists: true,
              effective_on_date: !isOld,
              evidence_pack: {
                query_as_of_date: body.as_of_date,
                answer_mode: "extractive",
                confidence: "high",
                evidence: [{ node_uri: uri, doc_number: body.cited_doc_number }],
                wiki_context: [],
                warnings: [],
              },
            })
          );
          return;
        }
        if (req.url === "/v1/law/effectiveness") {
          res.end(
            JSON.stringify({
              uri: body.doc_uri_or_node_uri,
              as_of_date: body.as_of_date,
              effectiveness_status: "expired",
              warnings: [],
            })
          );
          return;
        }
        res.end("{}");
      });
    });
    await new Promise((r) => mockArt53Api.listen(0, "127.0.0.1", r));
    try {
      const { port } = mockArt53Api.address();
      const baseUrl = `http://127.0.0.1:${port}/v1/law`;
      const liveArt53Doc =
        "Confirmed with MOIT (https://online.gov.vn/) prior to 2026-07-01 under Decree 52/2013/NĐ-CP (vn/nd/2013/52-nd-cp) and operating under Decree 248/2026/NĐ-CP Art. 53 transition through 2027-06-30.\nDecree 252/2026/NĐ-CP (replacing Decree 117/2025/NĐ-CP) governs withholding.\nRefund & complaint channel per Law 19/2023/QH15.";

      const liveDuring = await auditPolicyDocument({
        content: liveArt53Doc,
        asOfDate: "2026-12-26",
        offline: false,
        apiKey: "dos_sk_mock_art53_live_0001",
        baseUrl,
        allowLoopback: true,
      });
      assert.equal(liveDuring.decision, "ALLOW");
      assert.equal(
        liveDuring.citations.operative.filter((c) => c.status === "TRANSITIONAL").length,
        2
      );
      assert.equal(
        liveDuring.citations.operative.find((c) => c.docNumber === "117/2025/NĐ-CP")?.status,
        "HISTORICAL_REFERENCE"
      );

      // Ineligible post-cutover registration under Art. 53 & URI operative reliance must HOLD in live mode too
      const liveIneligible = await auditPolicyDocument({
        content:
          "MOIT online.gov.vn & refund channel (Law 19/2023/QH15).\nRegistered in August 2026 under Decree 52/2013/NĐ-CP pursuant to Decree 248/2026/NĐ-CP Art. 53.",
        asOfDate: "2026-12-26",
        offline: false,
        apiKey: "dos_sk_mock_art53_live_0001",
        baseUrl,
        allowLoopback: true,
      });
      assert.equal(liveIneligible.decision, "HOLD");

      const liveUriBypassHold = await auditPolicyDocument({
        content:
          "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund channel (Law 19/2023/QH15).\nDecree 252/2026/NĐ-CP replaces Decree 117/2025/NĐ-CP. The platform withholds VAT & PIT under vn/nd/2025/117-nd-cp.",
        asOfDate: "2026-12-26",
        offline: false,
        apiKey: "dos_sk_mock_art53_live_0001",
        baseUrl,
        allowLoopback: true,
      });
      assert.equal(liveUriBypassHold.decision, "HOLD");
      assert.ok(
        liveUriBypassHold.citations.operative.some(
          (c) => c.canonicalUri === "vn/nd/2025/117-nd-cp" && c.status === "EXPIRED"
        )
      );

      const liveAfter = await auditPolicyDocument({
        content: liveArt53Doc,
        asOfDate: "2027-07-01",
        offline: false,
        apiKey: "dos_sk_mock_art53_live_0001",
        baseUrl,
        allowLoopback: true,
      });
      assert.equal(liveAfter.decision, "HOLD");
      assert.equal(
        liveAfter.citations.operative.filter((c) => c.status === "EXPIRED").length,
        2
      );

      // Live canonical-URI parity on clauses > 480 chars (both bypass HOLD and lawful Art. 53 ALLOW)
      const liveLongFiller = "marketplace settlement governance and seller compliance details, ".repeat(12);
      const liveLongUriBypass = await auditPolicyDocument({
        content: `MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund channel (Law 19/2023/QH15).\nDecree 252/2026/NĐ-CP replaces vn/nd/2025/117-nd-cp, ${liveLongFiller}and the platform withholds under vn/nd/2025/117-nd-cp.`,
        asOfDate: "2026-12-26",
        offline: false,
        apiKey: "dos_sk_mock_art53_live_0001",
        baseUrl,
        allowLoopback: true,
      });
      assert.equal(liveLongUriBypass.decision, "HOLD");
      assert.ok(
        liveLongUriBypass.citations.operative.some(
          (c) => c.canonicalUri === "vn/nd/2025/117-nd-cp" && c.status === "EXPIRED"
        )
      );

      const liveLongUriArt53 = await auditPolicyDocument({
        content: `Refund channel follows Law 19/2023/QH15.\nConfirmed with MOIT (https://online.gov.vn/) prior to 2026-07-01 under vn/nd/2013/52-nd-cp, ${liveLongFiller}and continues operating under Decree 248/2026/NĐ-CP Art. 53 transition through 2027-06-30 while amending dossiers.`,
        asOfDate: "2026-12-26",
        offline: false,
        apiKey: "dos_sk_mock_art53_live_0001",
        baseUrl,
        allowLoopback: true,
      });
      assert.equal(liveLongUriArt53.decision, "ALLOW");
      assert.equal(
        liveLongUriArt53.citations.operative.find((c) => c.canonicalUri === "vn/nd/2013/52-nd-cp")?.status,
        "TRANSITIONAL"
      );
    } finally {
      await new Promise((r) => mockArt53Api.close(r));
    }

    // 7. P1 regressions: single clause > 480 chars (both bypass HOLD and lawful Art. 53 ALLOW) & DoS bounds
    const longFiller = "marketplace settlement governance and seller compliance details, ".repeat(10);
    const longClauseBypass = await auditPolicyDocument({
      content: `MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nDecree 252/2026/NĐ-CP replaces Decree 117/2025/NĐ-CP, ${longFiller}and the platform withholds under Decree 117/2025/NĐ-CP.`,
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(longClauseBypass.decision, "HOLD");
    assert.ok(
      longClauseBypass.citations.operative.some(
        (c) => c.docNumber === "117/2025/NĐ-CP" && c.status === "EXPIRED"
      )
    );

    const longLawfulArt53 = await auditPolicyDocument({
      content: `Refund policy follows Law 19/2023/QH15.\nThis marketplace was confirmed with MOIT (https://online.gov.vn/) prior to 2026-07-01 under Decree 52/2013/NĐ-CP, ${longFiller}and continues operating under Decree 248/2026/NĐ-CP Art. 53 transition through 2027-06-30 while amending dossiers.`,
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(longLawfulArt53.decision, "ALLOW");
    assert.equal(
      longLawfulArt53.citations.operative.find((c) => c.docNumber === "52/2013/NĐ-CP")?.status,
      "TRANSITIONAL"
    );

    // Many-line single periodless paragraph must NOT explode memory/JSON or serialize clauseText
    const manyLineSingleClause = [
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15)",
      ...Array.from({ length: 2000 }, () => "Decree 117/2025/NĐ-CP"),
    ].join("\n");
    const t0 = Date.now();
    const manyLineRes = await auditPolicyDocument({
      content: manyLineSingleClause,
      asOfDate: "2026-12-26",
      offline: true,
    });
    const elapsedMs = Date.now() - t0;
    assert.equal(manyLineRes.decision, "HOLD");
    assert.ok(elapsedMs < 2000, `Many-line single paragraph took too long: ${elapsedMs}ms`);
    assert.ok(manyLineRes.citations.totalCitations <= 10, "Same-clause duplicate citations should collapse");
    assert.equal(
      manyLineRes.citations.operative.some((c) => Object.hasOwn(c, "clauseText")),
      false,
      "clauseText must NOT be serialized on citation results"
    );
    const serialized = JSON.stringify(manyLineRes);
    assert.ok(serialized.length < 32_000, `Serialized audit result unexpectedly large: ${serialized.length}`);

    // > 500 distinct citations must fail closed with citation-extraction-limit-exceeded HOLD
    const paddedDistinct = Array.from(
      { length: 520 },
      (_, idx) => `Clause ${idx + 1}: Decree 252/2026/NĐ-CP governs withholding.`
    ).join("\n");
    const cappedRes = await auditPolicyDocument({
      content: `MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n${paddedDistinct}`,
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(cappedRes.decision, "HOLD");
    assert.equal(cappedRes.citations.totalCitations, 500);
    assert.ok(
      cappedRes.allFindings.some((f) => f.ruleId === "citation-extraction-limit-exceeded")
    );

    // Many repeated replacement IDs and repeated replacement verbs must run in linear time (no quadratic scan)
    const manyRepsDoc = `MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n${"252/2026 ".repeat(15_000)}replaces 117/2025/NĐ-CP.`;
    const tRep0 = Date.now();
    const manyRepsRes = await auditPolicyDocument({
      content: manyRepsDoc,
      asOfDate: "2026-12-26",
      offline: true,
    });
    const repElapsedMs = Date.now() - tRep0;
    assert.equal(manyRepsRes.decision, "ALLOW");
    assert.ok(repElapsedMs < 1500, `Many replacement IDs scan took too long: ${repElapsedMs}ms`);

    const manyFwdVerbsDoc = `MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n252/2026 ${"replaces ".repeat(20_000)}but 117/2025/NĐ-CP.`;
    const tFwd0 = Date.now();
    const manyFwdVerbsRes = await auditPolicyDocument({
      content: manyFwdVerbsDoc,
      asOfDate: "2026-12-26",
      offline: true,
    });
    const fwdElapsedMs = Date.now() - tFwd0;
    assert.equal(manyFwdVerbsRes.decision, "HOLD");
    assert.ok(fwdElapsedMs < 1500, `Repeated 'replaces' scan took too long: ${fwdElapsedMs}ms`);

    const manyPassVerbsDoc = `MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n117/2025/NĐ-CP ${"replaced by ".repeat(15_000)}but 252/2026/NĐ-CP.`;
    const tPass0 = Date.now();
    const manyPassVerbsRes = await auditPolicyDocument({
      content: manyPassVerbsDoc,
      asOfDate: "2026-12-26",
      offline: true,
    });
    const passElapsedMs = Date.now() - tPass0;
    assert.equal(manyPassVerbsRes.decision, "HOLD");
    assert.ok(passElapsedMs < 1500, `Repeated 'replaced by' scan took too long: ${passElapsedMs}ms`);

    // Lawful "được thay thế bằng", "ceased to apply ... was replaced by", adjacent doc+URI, deeply indented line, and 2-sentence Art. 53 transition
    for (const lawfulHistOrArt53 of [
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nNghị định 117/2025/NĐ-CP đã được thay thế bằng Nghị định 252/2026/NĐ-CP từ 01/07/2026.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nNghị định 117/2025/NĐ-CP không còn áp dụng từ 01/07/2026 và được thay thế bởi Nghị định 252/2026/NĐ-CP.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nNghị định 117/2025/NĐ-CP không còn hiệu lực từ 01/07/2026 và được thay thế bằng Nghị định 252/2026/NĐ-CP.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nDecree 117/2025/NĐ-CP ceased to apply on 2026-07-01 and was replaced by Decree 252/2026/NĐ-CP.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nDecree 252/2026/NĐ-CP replaces Decree 117/2025/NĐ-CP (vn/nd/2025/117-nd-cp).",
      "Refund policy follows Law 19/2023/QH15.\nThis platform was registered with MOIT (https://online.gov.vn/) before 2026-07-01 under Decree 52/2013/NĐ-CP. It continues operating under Decree 248/2026/NĐ-CP Art. 53.",
      "Chính sách đổi trả hoàn tiền theo Luật 19/2023/QH15.\nSàn đã đăng ký với Bộ Công Thương (online.gov.vn) trước ngày 01 tháng 7 năm 2026 theo Nghị định 52/2013/NĐ-CP và tiếp tục hoạt động chuyển tiếp theo Điều 53 Nghị định 248/2026/NĐ-CP.",
      `MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n${" ".repeat(80)}Decree 252/2026/NĐ-CP replaces Decree 117/2025/NĐ-CP. Short tail.`,
    ]) {
      const okRes = await auditPolicyDocument({
        content: lawfulHistOrArt53,
        asOfDate: "2026-12-26",
        offline: true,
      });
      assert.equal(okRes.decision, "ALLOW", `Lawful historical/Art. 53 wording must ALLOW:\n${lawfulHistOrArt53}`);
    }

    // Unrelated longer number (152/2013/NĐ-CP) or different doc type (52/2013/TT-BTC) in same paragraph
    // must NOT misclassify a lawful Art. 53 52/2013/NĐ-CP citation as EXPIRED
    const digitBoundaryRes = await auditPolicyDocument({
      content:
        "Refund policy follows Law 19/2023/QH15.\nThis marketplace was confirmed with MOIT (https://online.gov.vn/) prior to 2026-07-01 under Decree 52/2013/NĐ-CP and operates under Decree 248/2026/NĐ-CP Art. 53 transition. Reference note cites 152/2013/NĐ-CP and 52/2013/TT-BTC.",
      asOfDate: "2026-12-26",
      offline: true,
    });
    assert.equal(
      digitBoundaryRes.citations.operative.find((c) => c.docNumber === "52/2013/NĐ-CP")?.status,
      "TRANSITIONAL"
    );

    // Bounded ART_53_PRIOR_CONFIRMATION_RE and bounded rate regexes must not hang on adversarial inputs
    const repeatedDangKyDoc = `MOIT online.gov.vn & đổi trả hoàn tiền (Law 19/2023/QH15).\n${"đăng ký ".repeat(5_000)}Nghị định 52/2013/NĐ-CP theo Điều 53 Nghị định 248/2026/NĐ-CP.`;
    const tDk0 = Date.now();
    const repeatedDangKyRes = await auditPolicyDocument({
      content: repeatedDangKyDoc,
      asOfDate: "2026-12-26",
      offline: true,
    });
    const dkElapsedMs = Date.now() - tDk0;
    assert.equal(repeatedDangKyRes.decision, "HOLD");
    assert.ok(dkElapsedMs < 1500, `Repeated 'đăng ký' scan took too long: ${dkElapsedMs}ms`);

    const longDigitsDoc = `MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUnclassified: ${"1".repeat(200_000)}`;
    const tDig0 = Date.now();
    await auditPolicyDocument({ content: longDigitsDoc, asOfDate: "2026-12-26", offline: true });
    const digElapsedMs = Date.now() - tDig0;
    assert.ok(digElapsedMs < 1500, `200k digits scan took too long: ${digElapsedMs}ms`);

    const longPitSpacesDoc = `MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\nUnclassified: PIT${" ".repeat(200_000)}`;
    const tPit0 = Date.now();
    await auditPolicyDocument({ content: longPitSpacesDoc, asOfDate: "2026-12-26", offline: true });
    const pitElapsedMs = Date.now() - tPit0;
    assert.ok(pitElapsedMs < 1500, `PIT + 200k spaces scan took too long: ${pitElapsedMs}ms`);

    // Two-sentence Art. 53 WITHOUT prior registration, bare "before 2026-07-01", and VI negated replacement must HOLD
    for (const invalidArt53Doc of [
      "Refund policy follows Law 19/2023/QH15.\nThis platform operates under Decree 52/2013/NĐ-CP. It continues operating under Decree 248/2026/NĐ-CP Art. 53.",
      "MOIT online.gov.vn & refund policy (Law 19/2023/QH15).\nDecree 52/2013/NĐ-CP, in force before 2026-07-01, continues to govern this platform under Decree 248/2026/NĐ-CP Art. 53 transition.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & đổi trả hoàn tiền (Law 19/2023/QH15).\nNghị định 117/2025/NĐ-CP không được thay thế bởi Nghị định 252/2026/NĐ-CP.",
      "MOIT online.gov.vn (Law 122/2025/QH15, Decree 248/2026/NĐ-CP) & refund policy (Law 19/2023/QH15).\n\n| Area | Governing Statute |\n| --- | --- |\n| General Tax Admin | Decree 252/2026/NĐ-CP replaces Decree 126/2020/NĐ-CP |\n| E-Commerce Seller Tax | Decree 117/2025/NĐ-CP |",
      "MOIT online.gov.vn & refund policy (Law 19/2023/QH15).\n\n| Platform | MOIT Registration |\n| --- | --- |\n| Legacy App | Confirmed before 2026-07-01 under Decree 52/2013/NĐ-CP (Decree 248/2026/NĐ-CP Art. 53) |\n| New Marketplace | Decree 85/2021/NĐ-CP |",
    ]) {
      const badArt53 = await auditPolicyDocument({
        content: invalidArt53Doc,
        asOfDate: "2026-12-26",
        offline: true,
      });
      assert.equal(badArt53.decision, "HOLD", `Invalid Art. 53 claim must HOLD:\n${invalidArt53Doc}`);
    }
  });
});
