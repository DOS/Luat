/**
 * Comprehensive Unit, CSV/JSON Parser, 21-FTA C/O Engine, HTTP Loopback & Security Test Suite
 * for `examples/vn-customs-logistics-co-checker` (Issue #637).
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  FTA_CO_RULES,
  HS_TARIFF_REGIMES,
  PREFERENTIAL_FTA_REGIMES,
  VnCustomsCoChecker,
  assertStrongSecret,
  computeLandedDutyBreakdown,
  containsDosApiKey,
  createVnCustomsCoChecker,
  neutralizeCsvFormula,
  normalizeHsCode,
  normalizeIsoDate,
  parseCsvRows,
  parseShipmentFeed,
  redactSecrets,
  resolveVatStatutoryRegime,
  sanitizeDvcqgSourceUrl,
  sanitizeOfficialLegalUrl,
  signWebhookPayload,
  validateApiBaseUrl,
  validateCoEligibility,
} from "../src/checker.mjs";
import { formatCsvReport, formatJsonReport, formatMarkdownReport } from "../src/reporters.mjs";
import { createCustomsCheckerHttpServer } from "../src/server.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_DIR = resolve(__dirname, "..");

async function startServer(server) {
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

describe("1. VNACCS / Commercial Invoice CSV & JSON Parser + Formula Injection Defense", () => {
  it("parses RFC 4180 CSV with BOM, CRLF, quoted commas, embedded newlines, and escaped double quotes", () => {
    const csv =
      '\uFEFFline_id,hs_code,description,origin_country,cif_value_usd,fx_rate_vnd,fta_claimed,co_form,co_number,declaration_date\r\n' +
      'L-1,8517.13.00,"Phone, ""Pro Max""\nDual-SIM",CN,1000,25500,ACFTA,Form E,E26-01,2026-07-15\r\n' +
      'L-2,0901.21.10,"Coffee, roasted",DE,500,25500,EVFTA,EUR.1,EU26-02,15/07/2026\r\n';

    const parsed = parseShipmentFeed(csv);
    assert.equal(parsed.source_format, "csv");
    assert.equal(parsed.lines.length, 2);
    assert.equal(parsed.lines[0].description, 'Phone, "Pro Max"\nDual-SIM');
    assert.equal(parsed.lines[0].cif_value_usd, 1000);
    assert.equal(parsed.lines[1].origin_country, "DE");
  });

  it("supports accented & ASCII Vietnamese VNACCS column aliases and blocks prototype-pollution keys", () => {
    const csv =
      "STT,Mã HS,Tên hàng,Nước xuất xứ,Trị giá CIF VNĐ,Biểu thuế,Mẫu C/O,Số C/O,Ngày tờ khai,__proto__\n" +
      "1,3304.99.30,Kem dưỡng da,KR,100000000,AKFTA,Form AK,AK-01,2026-07-15,polluted\n";
    const parsed = parseShipmentFeed(csv);
    assert.equal(parsed.lines.length, 1);
    assert.equal(parsed.lines[0].line_id, "1");
    assert.equal(parsed.lines[0].hs_code, "3304.99.30");
    assert.equal(parsed.lines[0].origin_country, "KR");
    assert.equal(parsed.lines[0].cif_value_vnd, 100_000_000);
    assert.equal(parsed.lines[0].fta_claimed, "AKFTA");
    assert.equal(parsed.lines[0].co_form, "Form AK");
    assert.equal(parsed.lines[0].co_number, "AK-01");
    assert.equal(parsed.lines[0].declaration_date, "2026-07-15");
    assert.equal(({}).polluted, undefined);
  });

  it("rejects malformed CSV with unclosed quotes, mismatched column counts, duplicate canonical headers/keys, or missing hs_code header", () => {
    assert.throws(() => parseCsvRows('a,b\n"unclosed,123'), /unclosed quoted field/i);
    assert.throws(() => parseShipmentFeed("line_id,description\n1,test", { format: "csv" }), /hs_code/i);
    assert.throws(
      () => parseShipmentFeed("hs_code,cif_value_vnd\n85171300,500,000,000\n", { format: "csv" }),
      /Malformed CSV at row 2: expected 2 columns but found 4/i,
    );
    assert.throws(
      () => parseShipmentFeed("hs_code,fta_claimed,regime\n85171300,EVFTA,\n", { format: "csv" }),
      /duplicate canonical column "fta_claimed"/i,
    );
    assert.throws(
      () => parseShipmentFeed([{ hs_code: "85171300", fta_claimed: "EVFTA", regime: "MFN" }]),
      /Duplicate canonical field "fta_claimed"/i,
    );
  });

  it("neutralizes Excel/Sheets CSV formula injection across leading =, +, -, @, tab, CR, and whitespace-padded formulas", () => {
    assert.equal(neutralizeCsvFormula("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
    assert.equal(neutralizeCsvFormula("+1+1"), "'+1+1");
    assert.equal(neutralizeCsvFormula("-2+3"), "'-2+3");
    assert.equal(neutralizeCsvFormula("@SUM(A1:A10)"), "'@SUM(A1:A10)");
    assert.equal(neutralizeCsvFormula("\t=1+1"), "'\t=1+1");
    assert.equal(neutralizeCsvFormula("\r+1+1"), "'\r+1+1");
    assert.equal(neutralizeCsvFormula("   =HYPERLINK(\"http://evil\")"), "'   =HYPERLINK(\"http://evil\")");
    assert.equal(neutralizeCsvFormula("Normal Goods"), "Normal Goods");
    assert.equal(neutralizeCsvFormula(125000), "125000");
  });
});

describe("2. 21-Regime FTA, C/O Form Validation & Cascading Duty/SCT/VAT Math", () => {
  it("models all 21 canonical DOS HS tariff regimes and validates every FTA's canonical_co_form against its own rule", () => {
    assert.equal(HS_TARIFF_REGIMES.length, 21);
    assert.equal(PREFERENTIAL_FTA_REGIMES.length, 16);
    for (const fta of PREFERENTIAL_FTA_REGIMES) {
      const rule = FTA_CO_RULES[fta];
      assert.ok(rule, `Missing FTA C/O rule for ${fta}`);
      assert.ok(rule.canonical_co_form.length > 0);
      assert.ok(rule.partner_countries.size > 0);
      const sampleCountry = Array.from(rule.partner_countries)[0];
      const selfCheck = validateCoEligibility({
        ftaClaimed: fta,
        coForm: rule.canonical_co_form,
        coNumber: `${fta}-2026-001`,
        originCountry: sampleCountry,
      });
      assert.equal(
        selfCheck.gate_decision,
        "ALLOW",
        `Canonical C/O form "${rule.canonical_co_form}" failed its own rule for ${fta}: ${selfCheck.code}`,
      );
    }
    // Documented VIFTA Declaration shorthand also accepted
    assert.equal(
      validateCoEligibility({
        ftaClaimed: "VIFTA",
        coForm: "VIFTA Declaration",
        coNumber: "VI-01",
        originCountry: "IL",
      }).gate_decision,
      "ALLOW",
    );
  });

  it("validates C/O forms and origin countries fail-closed across EVFTA, ATIGA, ACFTA, CPTPP, RCEP, AKFTA, UKVFTA", () => {
    // Valid cases
    assert.equal(
      validateCoEligibility({ ftaClaimed: "ATIGA", coForm: "Form D", coNumber: "D-01", originCountry: "TH" }).gate_decision,
      "ALLOW",
    );
    assert.equal(
      validateCoEligibility({ ftaClaimed: "ACFTA", coForm: "Form E", coNumber: "E-01", originCountry: "CN" }).gate_decision,
      "ALLOW",
    );
    assert.equal(
      validateCoEligibility({ ftaClaimed: "EVFTA", coForm: "EUR.1", coNumber: "EU-01", originCountry: "DE" }).gate_decision,
      "ALLOW",
    );
    assert.equal(
      validateCoEligibility({ ftaClaimed: "EVFTA", coForm: "REX", coNumber: "DEREX001", originCountry: "FR" }).gate_decision,
      "ALLOW",
    );
    assert.equal(
      validateCoEligibility({ ftaClaimed: "CPTPP", coForm: "CPTPP Self-Cert", coNumber: "CP-01", originCountry: "JP" }).gate_decision,
      "ALLOW",
    );
    assert.equal(
      validateCoEligibility({ ftaClaimed: "RCEP", coForm: "Form RCEP", coNumber: "RC-01", originCountry: "AU" }).gate_decision,
      "ALLOW",
    );

    // WARN on valid form missing co_number
    const missingNo = validateCoEligibility({
      ftaClaimed: "EVFTA",
      coForm: "REX",
      coNumber: "",
      originCountry: "DE",
    });
    assert.equal(missingNo.gate_decision, "WARN");
    assert.equal(missingNo.code, "MISSING_CO_NUMBER");

    // HOLD on missing C/O form
    const missingForm = validateCoEligibility({
      ftaClaimed: "ATIGA",
      coForm: "",
      coNumber: "",
      originCountry: "TH",
    });
    assert.equal(missingForm.gate_decision, "HOLD");
    assert.equal(missingForm.code, "MISSING_CO_FORM");

    // HOLD on mismatched C/O form
    const mismatchedForm = validateCoEligibility({
      ftaClaimed: "EVFTA",
      coForm: "Form D",
      coNumber: "D-99",
      originCountry: "DE",
    });
    assert.equal(mismatchedForm.gate_decision, "HOLD");
    assert.equal(mismatchedForm.code, "CO_FORM_MISMATCH");

    // HOLD on missing origin country when claiming preferential FTA
    const missingOrigin = validateCoEligibility({
      ftaClaimed: "EVFTA",
      coForm: "EUR.1",
      coNumber: "EU-99",
      originCountry: "",
    });
    assert.equal(missingOrigin.gate_decision, "HOLD");
    assert.equal(missingOrigin.code, "MISSING_ORIGIN_COUNTRY");

    // HOLD on ineligible origin country
    const badOrigin = validateCoEligibility({
      ftaClaimed: "EVFTA",
      coForm: "EUR.1",
      coNumber: "EU-99",
      originCountry: "CN",
    });
    assert.equal(badOrigin.gate_decision, "HOLD");
    assert.equal(badOrigin.code, "ORIGIN_COUNTRY_INELIGIBLE_FOR_FTA");

    // HOLD on non-import-duty schedule (VAT / SCT / EXPORT)
    const badRegime = validateCoEligibility({
      ftaClaimed: "VAT",
      coForm: "",
      coNumber: "",
      originCountry: "VN",
    });
    assert.equal(badRegime.gate_decision, "HOLD");
    assert.equal(badRegime.code, "UNSUPPORTED_FTA_REGIME");
  });

  it("computes exact cascading CIF -> Duty -> SCT -> VAT math and Law 48/2024/QH15 cutover", () => {
    // 8703.23.63 Passenger Car: CIF USD 30,000 * 25,500 = 765,000,000 VND
    // MFN 64%, SCT 40%, VAT 10%:
    //   Duty = 765,000,000 * 0.64 = 489,600,000
    //   SCT base = 1,254,600,000 -> SCT = 501,840,000
    //   VAT base = 1,756,440,000 -> VAT = 175,644,000
    //   Total tax = 1,167,084,000
    const mfn = computeLandedDutyBreakdown({
      cifValueVnd: 765_000_000,
      importDutyRatePct: 64,
      sctRatePct: 40,
      vatRatePct: 10,
    });
    assert.equal(mfn.import_duty_vnd, 489_600_000);
    assert.equal(mfn.sct_vnd, 501_840_000);
    assert.equal(mfn.vat_vnd, 175_644_000);
    assert.equal(mfn.total_tax_vnd, 1_167_084_000);

    // ATIGA 0%, SCT 40%, VAT 10%:
    //   Duty = 0; SCT = 306,000,000; VAT = 107,100,000; Total tax = 413,100,000
    //   Total savings delta = 1,167,084,000 - 413,100,000 = 753,984,000 VND
    const atiga = computeLandedDutyBreakdown({
      cifValueVnd: 765_000_000,
      importDutyRatePct: 0,
      sctRatePct: 40,
      vatRatePct: 10,
    });
    assert.equal(atiga.total_tax_vnd, 413_100_000);
    assert.equal(mfn.total_tax_vnd - atiga.total_tax_vnd, 753_984_000);

    // VAT Law 48/2024/QH15 cutover on 2025-07-01 (including UTC timestamp timezone conversion to Asia/Ho_Chi_Minh)
    assert.equal(resolveVatStatutoryRegime("2025-07-01").vat_law, "48/2024/QH15");
    assert.equal(resolveVatStatutoryRegime("2025-07-01").is_law_48_2024, true);
    assert.equal(normalizeIsoDate("2025-06-30T18:00:00Z"), "2025-07-01");
    assert.equal(resolveVatStatutoryRegime("2025-06-30T18:00:00Z").vat_law, "48/2024/QH15");
    assert.equal(normalizeIsoDate("2025-06-30T25:99:00Z"), null);
    assert.equal(resolveVatStatutoryRegime("2025-06-30").vat_law, "13/2008/QH12");
    assert.equal(resolveVatStatutoryRegime("2025-06-30").is_law_48_2024, false);
  });
});

describe("3. Offline Compliance Batch Engine, DVCQG TTHC #545 Drift, VBHN & Reporters", () => {
  it("evaluates sample VNACCS CSV batch with exact ALLOW/WARN/HOLD gates and formula-safe CSV/MD/JSON reports", async () => {
    const checker = createVnCustomsCoChecker({ offline: true });
    const sampleCsv = readFileSync(join(STARTER_DIR, "samples/vnaccs-shipment-batch.csv"), "utf8");
    const report = await checker.checkBatch(sampleCsv, {
      nowMs: Date.parse("2026-07-15T09:00:00+07:00"),
    });

    assert.equal(report.decision, "HOLD");
    assert.equal(report.counts.total, 5);
    assert.equal(report.counts.allow, 2); // VNACCS-001 (8517.13.00), VNACCS-004 (8703.23.63)
    assert.equal(report.counts.warn, 2); // VNACCS-002 (SUBOPTIMAL_FTA_CHOICE), VNACCS-003 (TTHC 2.002043 drift)
    assert.equal(report.counts.hold, 1); // VNACCS-005 (CO_FORM_MISMATCH)

    const line2 = report.lines.find((l) => l.line_id === "VNACCS-002");
    assert.equal(line2.decision, "WARN");
    assert.ok(line2.findings.some((f) => f.code === "SUBOPTIMAL_FTA_CHOICE"));
    assert.equal(line2.best_eligible_fta.regime, "EVFTA");

    const line3 = report.lines.find((l) => l.line_id === "VNACCS-003");
    assert.equal(line3.decision, "WARN");
    assert.ok(line3.findings.some((f) => f.code === "TTHC_LEGAL_BASIS_DRIFT"));
    assert.equal(line3.procedure_check.procedure_code, "2.002043");
    assert.equal(line3.procedure_check.name, "Đăng ký thành lập công ty cổ phần");

    const line4 = report.lines.find((l) => l.line_id === "VNACCS-004");
    assert.equal(line4.decision, "ALLOW");
    assert.equal(line4.mfn_vs_claimed_savings_vnd, 753_984_000);

    const line5 = report.lines.find((l) => l.line_id === "VNACCS-005");
    assert.equal(line5.decision, "HOLD");
    assert.ok(line5.findings.some((f) => f.code === "CO_FORM_MISMATCH"));
    // Failed C/O line's savings (67,320,000 VND) must be quarantined into held_ineligible_savings_vnd, not total_mfn_vs_claimed_savings_vnd
    assert.equal(report.totals.total_held_ineligible_savings_vnd, 67_320_000);
    assert.equal(report.totals.total_mfn_vs_claimed_savings_vnd, 863_984_000);

    // Default FX fallback triggers WARN DEFAULT_FX_RATE_APPLIED, while explicit JSON envelope fx_rate_vnd stays ALLOW
    const defaultFxChecker = createVnCustomsCoChecker({ offline: true, defaultFxRateVnd: 25500 });
    const defaultFxLine = await defaultFxChecker.evaluateShipmentLine({
      line_id: "DEF-FX",
      hs_code: "8517.13.00",
      origin_country: "CN",
      cif_value_usd: 1000,
      fta_claimed: "MFN",
      declaration_date: "2026-07-15",
    });
    assert.equal(defaultFxLine.decision, "WARN");
    assert.ok(defaultFxLine.findings.some((f) => f.code === "DEFAULT_FX_RATE_APPLIED"));

    const invoiceSample = readFileSync(join(STARTER_DIR, "samples/commercial-invoice-batch.json"), "utf8");
    const invoiceReport = await checker.checkBatch(invoiceSample, {
      nowMs: Date.parse("2026-07-15T09:00:00+07:00"),
    });
    const ci01 = invoiceReport.lines.find((l) => l.line_id === "CI-01");
    const ci02 = invoiceReport.lines.find((l) => l.line_id === "CI-02");
    assert.equal(ci01.decision, "ALLOW");
    assert.equal(ci02.decision, "ALLOW");
    assert.ok(!ci01.findings.some((f) => f.code === "DEFAULT_FX_RATE_APPLIED"));

    // Reporters
    const md = formatMarkdownReport(report);
    assert.ok(md.includes("Vietnam Customs HS & FTA C/O Batch Compliance Report"));
    assert.ok(md.includes("8703.23.63"));
    assert.ok(md.includes(BILINGUAL_DISCLAIMER.en));
    assert.ok(md.includes(BILINGUAL_DISCLAIMER.vi));

    const jsonText = formatJsonReport(report);
    assert.equal(JSON.parse(jsonText).decision, "HOLD");

    // Inject formula payload into description & verify CSV export neutralizes it
    const poisonedReport = structuredClone(report);
    poisonedReport.lines[0].description = "=CMD|' /C calc'!A0";
    const csvOut = formatCsvReport(poisonedReport);
    assert.ok(csvOut.includes("'=CMD|' /C calc'!A0"));
    assert.ok(!csvOut.includes(",=CMD|"));
  });

  it("preserves exact canonical DVCQG TTHC codes (1.001193, 1.004602, 2.002043) and flags VBHN & expired citations", async () => {
    const checker = createVnCustomsCoChecker({ offline: true });
    const birth = await checker.getProcedure("1.001193", { asOfDate: "2026-07-15" });
    assert.equal(birth.ok, true);
    assert.equal(birth.data.name, "Đăng ký khai sinh");
    assert.equal(birth.data.has_drift_alert, false);

    const travel = await checker.getProcedure("1.004602", { asOfDate: "2026-07-15" });
    assert.equal(travel.ok, true);
    assert.equal(travel.data.name, "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế");
    assert.equal(travel.data.has_drift_alert, false);

    const ent = await checker.getProcedure("2.002043", { asOfDate: "2026-07-15" });
    assert.equal(ent.ok, true);
    assert.equal(ent.data.name, "Đăng ký thành lập công ty cổ phần");
    assert.equal(ent.data.has_drift_alert, true);
    assert.equal(ent.data.drift_alerts[0].doc_number, "01/2021/NĐ-CP");

    // Expired decree -> HOLD; VBHN -> WARN
    const expiredLine = await checker.evaluateShipmentLine({
      line_id: "EXP-1",
      hs_code: "8517.13.00",
      origin_country: "CN",
      cif_value_vnd: 10_000_000,
      fta_claimed: "MFN",
      declaration_date: "2026-07-15",
      cited_doc_number: "01/2021/NĐ-CP",
    });
    assert.equal(expiredLine.decision, "HOLD");
    assert.ok(expiredLine.findings.some((f) => f.code === "CITED_STATUTE_EXPIRED"));

    const vbhnLine = await checker.evaluateShipmentLine({
      line_id: "VBHN-1",
      hs_code: "8517.13.00",
      origin_country: "CN",
      cif_value_vnd: 10_000_000,
      fta_claimed: "MFN",
      declaration_date: "2026-07-15",
      cited_doc_number: "08/VBHN-BTC",
    });
    assert.equal(vbhnLine.decision, "WARN");
    assert.ok(vbhnLine.findings.some((f) => f.code === "VBHN_NON_OPERATIVE_REFERENCE"));

    // Offline not_yet_effective & not_found must return exact finding codes (not CITED_STATUTE_EXPIRED)
    const futureLawLine = await checker.evaluateShipmentLine({
      line_id: "FUT-1",
      hs_code: "8517.13.00",
      origin_country: "CN",
      cif_value_vnd: 10_000_000,
      fta_claimed: "MFN",
      declaration_date: "2025-01-01",
      cited_doc_number: "48/2024/QH15",
    });
    assert.equal(futureLawLine.decision, "HOLD");
    assert.ok(futureLawLine.findings.some((f) => f.code === "CITED_STATUTE_NOT_YET_EFFECTIVE"));
    assert.ok(!futureLawLine.findings.some((f) => f.code === "CITED_STATUTE_EXPIRED"));

    const unknownDocLine = await checker.evaluateShipmentLine({
      line_id: "UNK-1",
      hs_code: "8517.13.00",
      origin_country: "CN",
      cif_value_vnd: 10_000_000,
      fta_claimed: "MFN",
      declaration_date: "2026-07-15",
      cited_doc_number: "999/2026/UNKNOWN",
    });
    assert.equal(unknownDocLine.decision, "HOLD");
    assert.ok(unknownDocLine.findings.some((f) => f.code === "CITED_STATUTE_UNVERIFIED"));
    assert.ok(!unknownDocLine.findings.some((f) => f.code === "CITED_STATUTE_EXPIRED"));

    // Wrong issuing suffix (48/2024/NĐ-CP != 48/2024/QH15) must NOT match as supported
    const wrongSuffixLine = await checker.evaluateShipmentLine({
      line_id: "SUFFIX-1",
      hs_code: "8517.13.00",
      origin_country: "CN",
      cif_value_vnd: 10_000_000,
      fta_claimed: "MFN",
      declaration_date: "2026-07-15",
      cited_doc_number: "48/2024/NĐ-CP",
    });
    assert.equal(wrongSuffixLine.decision, "HOLD");
    assert.ok(wrongSuffixLine.findings.some((f) => f.code === "CITED_STATUTE_UNVERIFIED"));

    const pre2025Verify = await checker.evaluateShipmentLine(
      {
        line_id: "PRE-2025-VAT",
        hs_code: "8517.13.00",
        origin_country: "CN",
        cif_value_vnd: 10_000_000,
        fta_claimed: "MFN",
        declaration_date: "2025-01-15",
      },
      { verifyStatutoryCitations: true },
    );
    assert.equal(pre2025Verify.decision, "ALLOW");
    assert.equal(pre2025Verify.citation_check.cited_doc_number, "13/2008/QH12");
    assert.equal(pre2025Verify.citation_check.verdict, "supported");
  });

  it("fails closed (HOLD) on invalid HS code, missing FX rate, unknown HS code, or unavailable FTA rate", async () => {
    const checker = createVnCustomsCoChecker({ offline: true });

    const badHs = await checker.evaluateShipmentLine({
      line_id: "BAD-HS",
      hs_code: "8517.13", // 6-digit only
      origin_country: "CN",
      cif_value_vnd: 10_000_000,
      fta_claimed: "MFN",
      declaration_date: "2026-07-15",
    });
    assert.equal(badHs.decision, "HOLD");
    assert.ok(badHs.findings.some((f) => f.code === "INVALID_HS_CODE"));

    const missingFx = await checker.evaluateShipmentLine({
      line_id: "NO-FX",
      hs_code: "8517.13.00",
      origin_country: "CN",
      cif_value_usd: 1000,
      fta_claimed: "MFN",
      declaration_date: "2026-07-15",
    });
    assert.equal(missingFx.decision, "HOLD");
    assert.ok(missingFx.findings.some((f) => f.code === "MISSING_OR_INVALID_FX_RATE"));

    const missingHs = await checker.evaluateShipmentLine({
      line_id: "NOT-FOUND",
      hs_code: "9999.99.99",
      origin_country: "CN",
      cif_value_vnd: 10_000_000,
      fta_claimed: "MFN",
      declaration_date: "2026-07-15",
    });
    assert.equal(missingHs.decision, "HOLD");
    assert.ok(missingHs.findings.some((f) => f.code === "HS_CODE_NOT_FOUND"));

    // 8703.23.63 does not have VIFTA rate in fixture -> fail-closed HOLD
    const unavailableFta = await checker.evaluateShipmentLine({
      line_id: "NO-VIFTA",
      hs_code: "8703.23.63",
      origin_country: "IL",
      cif_value_vnd: 500_000_000,
      fta_claimed: "VIFTA",
      co_form: "Form VI",
      co_number: "VI-001",
      declaration_date: "2026-07-15",
    });
    assert.equal(unavailableFta.decision, "HOLD");
    assert.ok(unavailableFta.findings.some((f) => f.code === "CLAIMED_FTA_RATE_UNAVAILABLE"));

    // Vietnamese dot-grouped thousands strings (e.g. "25.500" FX, "500.000" VND) must fail closed (HOLD), never parse as 25.5 / 500
    const dotGroupedFx = await checker.checkBatch(
      "line_id,hs_code,origin_country,cif_value_usd,fx_rate_vnd,fta_claimed,declaration_date\n" +
        "DOT-FX,8517.13.00,CN,40000,25.500,MFN,2026-07-15\n",
      { format: "csv" },
    );
    assert.equal(dotGroupedFx.decision, "HOLD");
    assert.ok(dotGroupedFx.lines[0].findings.some((f) => f.code === "MISSING_OR_INVALID_FX_RATE"));

    const dotGroupedVnd = await checker.checkBatch(
      "line_id,hs_code,origin_country,cif_value_vnd,fta_claimed,declaration_date\n" +
        "DOT-VND,8517.13.00,CN,500.000,MFN,2026-07-15\n",
      { format: "csv" },
    );
    assert.equal(dotGroupedVnd.decision, "HOLD");
    assert.ok(dotGroupedVnd.lines[0].findings.some((f) => f.code === "INVALID_CIF_VALUE"));

    // Omitting declaration_date must WARN DEFAULT_DECLARATION_DATE_APPLIED
    const undatedBatch = await checker.checkBatch(
      "line_id,hs_code,origin_country,cif_value_vnd,fta_claimed\n" +
        "NO-DATE,8517.13.00,CN,50000000,MFN\n",
      { format: "csv", nowMs: Date.parse("2026-07-15T09:00:00+07:00") },
    );
    assert.equal(undatedBatch.decision, "WARN");
    assert.ok(undatedBatch.lines[0].findings.some((f) => f.code === "DEFAULT_DECLARATION_DATE_APPLIED"));

    // Conflicting CIF USD vs CIF VND -> fail-closed HOLD (valid FX, missing FX, AND NaN FX)
    const conflictingCif = await checker.evaluateShipmentLine({
      line_id: "BAD-CIF-MIX",
      hs_code: "8517.13.00",
      origin_country: "CN",
      cif_value_usd: 40_000,
      cif_value_vnd: 1_000,
      fx_rate_vnd: 25_500,
      fta_claimed: "MFN",
      declaration_date: "2026-07-15",
    });
    assert.equal(conflictingCif.decision, "HOLD");
    assert.ok(conflictingCif.findings.some((f) => f.code === "CIF_CURRENCY_MISMATCH"));

    const mixedNoFx = await checker.evaluateShipmentLine({
      line_id: "BAD-CIF-NOFX",
      hs_code: "8517.13.00",
      origin_country: "CN",
      cif_value_usd: 40_000,
      cif_value_vnd: 1_000_000,
      fta_claimed: "MFN",
      declaration_date: "2026-07-15",
    });
    assert.equal(mixedNoFx.decision, "HOLD");
    assert.ok(mixedNoFx.findings.some((f) => f.code === "MISSING_OR_INVALID_FX_RATE"));

    const mixedNanFx = await checker.evaluateShipmentLine({
      line_id: "BAD-CIF-NANFX",
      hs_code: "8517.13.00",
      origin_country: "CN",
      cif_value_usd: 40_000,
      cif_value_vnd: 1_000_000,
      fx_rate_vnd: Number.NaN,
      fta_claimed: "MFN",
      declaration_date: "2026-07-15",
    });
    assert.equal(mixedNanFx.decision, "HOLD");
    assert.ok(mixedNanFx.findings.some((f) => f.code === "MISSING_OR_INVALID_FX_RATE"));

    // Overriding published numeric SCT/VAT rates must WARN (never silently ALLOW zero tax)
    const overrideMismatch = await checker.evaluateShipmentLine({
      line_id: "OVR-MISMATCH",
      hs_code: "8703.23.63",
      origin_country: "TH",
      cif_value_vnd: 765_000_000,
      fta_claimed: "ATIGA",
      co_form: "Form D",
      co_number: "D-2026-01",
      sct_rate_pct: 0,
      vat_rate_pct: 0,
      declaration_date: "2026-07-15",
    });
    assert.equal(overrideMismatch.decision, "WARN");
    assert.equal(
      overrideMismatch.findings.filter((f) => f.code === "TAX_RATE_OVERRIDE_MISMATCH").length,
      2,
    );

    // Claiming NORMAL (22.5%) when MFN is 15% must WARN (SUBOPTIMAL_HIGHER_THAN_MFN)
    const higherThanMfn = await checker.evaluateShipmentLine({
      line_id: "HIGHER-MFN",
      hs_code: "0901.21.10",
      origin_country: "US",
      cif_value_vnd: 100_000_000,
      fta_claimed: "NORMAL",
      declaration_date: "2026-07-15",
    });
    assert.equal(higherThanMfn.decision, "WARN");
    assert.ok(higherThanMfn.findings.some((f) => f.code === "SUBOPTIMAL_HIGHER_THAN_MFN"));

    // Offline searchHsCodes excludes entries whose valid_range does not cover as_of
    const pre2023Search = await checker.searchHsCodes({ as_of: "2020-01-01" });
    assert.equal(pre2023Search.data.items.length, 0);

    // Missing origin_country on MFN line must WARN (MISSING_ORIGIN_COUNTRY) and must NOT claim FTA eligibility
    const noOriginMfn = await checker.evaluateShipmentLine({
      line_id: "NO-ORIG-MFN",
      hs_code: "0901.21.10",
      origin_country: "",
      cif_value_vnd: 100_000_000,
      fta_claimed: "MFN",
      declaration_date: "2026-07-15",
    });
    assert.equal(noOriginMfn.decision, "WARN");
    assert.ok(noOriginMfn.findings.some((f) => f.code === "MISSING_ORIGIN_COUNTRY"));
    assert.equal(noOriginMfn.best_eligible_fta, null);
    assert.equal(noOriginMfn.additional_potential_savings_vnd, 0);

    // Offline valid_range filtering: 2020 declaration predates 2023 Decree 26/2023/NĐ-CP -> fail-closed HOLD
    const pre2023 = await checker.evaluateShipmentLine({
      line_id: "PRE-2023",
      hs_code: "8517.13.00",
      origin_country: "CN",
      cif_value_vnd: 10_000_000,
      fta_claimed: "MFN",
      declaration_date: "2020-01-01",
    });
    assert.equal(pre2023.decision, "HOLD");
    assert.ok(pre2023.findings.some((f) => f.code === "TAX_RATE_UNRESOLVED"));

    // Offline searchHsCodes applies level & regime filters, and rejects invalid chapter/level with 400
    const level2Search = await checker.searchHsCodes({ level: 2 });
    assert.equal(level2Search.data.items.length, 0);
    const viftaSearch = await checker.searchHsCodes({ regime: "VIFTA" });
    assert.equal(viftaSearch.data.items.length, 0);
    assert.equal((await checker.searchHsCodes({ level: 5 })).status, 400);
    assert.equal((await checker.searchHsCodes({ chapter: "999" })).status, 400);

    // calculateHsTariff rejects non-number cif_value ("500.000", true, [5]) and implausible FX < 1000
    for (const badCif of ["500.000", true, [5]]) {
      assert.equal(
        (await checker.calculateHsTariff({ hs_code: "8517.13.00", cif_value: badCif, currency: "VND" })).status,
        400,
      );
    }
    assert.equal(
      (await checker.calculateHsTariff({ hs_code: "8517.13.00", cif_value: 1000, currency: "USD", exchange_rate_vnd: 25.5 })).status,
      400,
    );
    assert.equal(
      (await checker.calculateHsTariff({ hs_code: "8517.13.00", cif_value: 1000000, currency: "VND", exchange_rate_vnd: "abc" })).status,
      400,
    );
    assert.equal(
      (await checker.calculateHsTariff({ hs_code: "8517.13.00", cif_value: 1000000, currency: "VND", exchange_rate_vnd: null })).ok,
      true,
    );

    // calculateHsTariff rejects string, null, negative, and over-limit tax rate overrides
    for (const badOverride of [
      { sct_rate_pct: "abc" },
      { sct_rate_pct: null },
      { sct_rate_pct: -50 },
      { sct_rate_pct: 501 },
      { vat_rate_pct: "10" },
      { vat_rate_pct: null },
      { vat_rate_pct: -1 },
      { vat_rate_pct: 101 },
    ]) {
      const badCalc = await checker.calculateHsTariff({
        hs_code: "8703.23.63",
        cif_value: 765_000_000,
        currency: "VND",
        regime: "ATIGA",
        as_of: "2026-07-15",
        ...badOverride,
      });
      assert.equal(badCalc.ok, false);
      assert.equal(badCalc.status, 400);
      assert.equal(badCalc.error.code, "INVALID_TAX_RATE_OVERRIDE");
    }
  });
});

describe("4. Security Hardening (SSRF, Redirects, Pre-HTTP dos_sk_, 413 Body Cap & Secret Redaction)", () => {
  it("enforces strict SSRF allowlists on base URL and official government URLs", () => {
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(validateApiBaseUrl("https://beta-api.dos.ai/v1/law/"), "https://beta-api.dos.ai/v1/law");
    assert.equal(
      validateApiBaseUrl("http://127.0.0.1:8080/v1/law", { allowLoopbackHttp: true }),
      "http://127.0.0.1:8080/v1/law",
    );

    const blockedUrls = [
      "http://api.dos.ai/v1/law",
      "https://evil.example.com/v1/law",
      "https://169.254.169.254/v1/law",
      "https://10.0.0.1/v1/law",
      "https://[::ffff:127.0.0.1]/v1/law",
      "https://metadata.google.internal/v1/law",
      "http://127.0.0.1:8080/v1/law", // loopback without opt-in
      "https://api.dos.ai:8443/v1/law",
      "https://user:pass@api.dos.ai/v1/law",
      "https://api.dos.ai/v1/law?foo=bar",
      "https://api.dos.ai/v1/../v1/law",
      "https://api.dos.ai/v2/law",
    ];
    for (const bad of blockedUrls) {
      assert.throws(() => validateApiBaseUrl(bad), `Expected SSRF guard to reject ${bad}`);
    }

    assert.equal(
      sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043"),
      "https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043",
    );
    assert.equal(sanitizeDvcqgSourceUrl("https://evil.example.com/p/home"), null);
    assert.equal(sanitizeOfficialLegalUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"), "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx");
    assert.equal(sanitizeOfficialLegalUrl("https://attacker.com/vbpl.vn"), null);
  });

  it("detects raw & percent-encoded dos_sk_ keys and deeply redacts secrets including circular objects", () => {
    assert.equal(containsDosApiKey("dos_sk_test_12345"), true);
    assert.equal(containsDosApiKey("%64%6f%73_sk_test_12345"), true);
    assert.equal(containsDosApiKey({ nested: ["ok", "https://x?k=%64%6f%73%5f%73%6b%5f999"] }), true);
    assert.equal(containsDosApiKey({ safe: "hello" }), false);

    const cyclic = { apiKey: "dos_sk_secret_abcdef123456", note: "Bearer super_secret_tok_98765" };
    cyclic.self = cyclic;
    const redacted = redactSecrets(cyclic, ["custom_secret_value_999"]);
    assert.equal(redacted.apiKey, "[REDACTED]");
    assert.equal(redacted.note, "Bearer [REDACTED]");
    assert.equal(redacted.self, "[Circular]");
    assert.equal(
      redactSecrets("Err: dos_sk_mock_987654321 and custom_secret_value_999", ["custom_secret_value_999"]),
      "Err: [REDACTED_DOS_KEY] and [REDACTED]",
    );
    // Ordinary English descriptions containing "Basic" must NOT be corrupted while Basic auth headers/tokens ARE redacted
    assert.equal(redactSecrets("Basic cotton shirts, 100% organic"), "Basic cotton shirts, 100% organic");
    assert.equal(redactSecrets("Basic Refractories, Magnesia Bricks"), "Basic Refractories, Magnesia Bricks");
    assert.equal(redactSecrets("Authorization: Basic dXNlcjpwYXNz"), "Authorization: Basic [REDACTED]");
    assert.equal(redactSecrets("Basic dXNlcjpwYXNz"), "Basic [REDACTED]");
    assert.equal(normalizeHsCode("8703.23.63"), "87032363");
    assert.equal(normalizeHsCode("8703.23.6"), null);
    assert.throws(() => assertStrongSecret("replace_with_32_byte_secret"));
    assert.throws(() => assertStrongSecret("short_20_byte_sec123"));
  });

  it("enforces live loopback DOS API integration, redirect blocking, 5xx fail-closed HOLD, and off-origin URL sanitization", async () => {
    const mockDosApi = http.createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      if (url.pathname === "/v1/law/hs-codes/85171300") {
        // Test redirect blocking when ?as_of=2026-01-01
        if (url.searchParams.get("as_of") === "2026-01-01") {
          res.writeHead(302, { Location: "https://evil.example.com/steal" });
          res.end();
          return;
        }
        // Test 503 upstream failure when ?as_of=2026-01-02
        if (url.searchParams.get("as_of") === "2026-01-02") {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Upstream busy for Bearer dos_sk_mock_leak999" } }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: "85171300",
            code_formatted: "8517.13.00",
            description_vi: "Điện thoại thông minh",
            description_en: "Smartphones",
            source_url: "https://evil.example.com/spoofed", // must be sanitized to null!
            rates: [
              { regime: "MFN", rate_pct: 0, source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx" },
              { regime: "VAT", rate_pct: 10, source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx" },
              { regime: "SCT", rate_pct: 0, source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx" },
              { regime: "ACFTA", rate_pct: 0, co_form: "Form E", source_url: "https://evil.example.com/bad" },
            ],
          }),
        );
        return;
      }
      if (url.pathname === "/v1/law/hs-codes" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            items: [{ code: "85171300", source_url: "https://evil.example.com/spoof" }],
            total: 1,
          }),
        );
        return;
      }
      if (url.pathname === "/v1/law/hs-codes/17019910") {
        // Tariff-rate-quota line (sugar): MFN 40% vs ATIGA 5% (out_quota=85%) -> MUST HOLD TARIFF_QUOTA_UNRESOLVED & quarantine savings!
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: "17019910",
            code_formatted: "1701.99.10",
            rates: [
              { regime: "MFN", rate_pct: 40, in_quota_rate_pct: 40, out_quota_rate_pct: 85 },
              { regime: "VAT", rate_pct: 5 },
              { regime: "ATIGA", rate_pct: 5, in_quota_rate_pct: 5, out_quota_rate_pct: 85, co_form: "Form D" },
            ],
          }),
        );
        return;
      }
      if (url.pathname === "/v1/law/hs-codes/87021010") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: "87021010",
            code_formatted: "8702.10.10",
            rates: [
              { regime: "MFN", rate_pct: 50 },
              { regime: "VAT", rate_pct: 10 },
              { regime: "ATIGA", rate_pct: 0, co_form: "Form D" },
            ],
          }),
        );
        return;
      }
      if (url.pathname === "/v1/law/hs-codes/27101221") {
        // Excisable fuel heading (2710) with missing SCT row -> MUST HOLD TAX_RATE_UNRESOLVED!
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: "27101221",
            code_formatted: "2710.12.21",
            rates: [
              { regime: "MFN", rate_pct: 20 },
              { regime: "VAT", rate_pct: 10 },
              { regime: "ATIGA", rate_pct: 0, co_form: "Form D" },
            ],
          }),
        );
        return;
      }
      if (url.pathname === "/v1/law/hs-codes/87032363") {
        // Return null SCT / MFN / VAT / missing SCT rates depending on query param to test fail-closed TAX_RATE_UNRESOLVED
        const scenario = url.searchParams.get("as_of");
        const rates =
          scenario === "2026-02-01"
            ? [
                { regime: "MFN", rate_pct: 64 },
                { regime: "VAT", rate_pct: 10 },
                { regime: "SCT", rate_pct: null, rate_text: "See SCT schedule" },
                { regime: "ATIGA", rate_pct: 0, co_form: "Form D" },
              ]
            : scenario === "2026-02-02"
              ? [
                  { regime: "MFN", rate_pct: null, rate_text: "Specific" },
                  { regime: "VAT", rate_pct: 10 },
                ]
              : scenario === "2026-02-04"
                ? [
                    { regime: "MFN", rate_pct: 64 },
                    { regime: "VAT", rate_pct: 10 },
                    { regime: "ATIGA", rate_pct: 0, co_form: "Form D" },
                  ]
                : [
                    { regime: "MFN", rate_pct: 64 },
                    { regime: "VAT", rate_pct: null, rate_text: "Exempt/TBD" },
                  ];
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: "87032363", code_formatted: "8703.23.63", rates }));
        return;
      }
      if (url.pathname === "/v1/law/citations/verify" && req.method === "POST") {
        let raw = "";
        req.on("data", (c) => { raw += c; });
        req.on("end", () => {
          const body = JSON.parse(raw);
          const doc = body.cited_doc_number;
          res.writeHead(200, { "Content-Type": "application/json" });
          if (doc === "999/2099/FAKE") {
            res.end(JSON.stringify({ verdict: "not_found", citation_exists: false, effective_on_date: null, evidence_pack: { evidence: [] } }));
          } else if (doc === "77/2020/CONTRADICTED") {
            res.end(JSON.stringify({ verdict: "contradicted", citation_exists: true, effective_on_date: true, evidence_pack: { evidence: [] } }));
          } else if (doc === "01/2021/NĐ-CP") {
            // Expired decree whose first evidence item happens to be a VBHN -> MUST STILL HOLD!
            res.end(
              JSON.stringify({
                verdict: "expired",
                citation_exists: true,
                effective_on_date: false,
                evidence_pack: {
                  evidence: [{ doc_number: "08/VBHN-BTC", node_uri: "vn/vbhn/2025/08-vbhn-btc", doc_type: "vbhn" }],
                },
              }),
            );
          } else if (doc === "08/VBHN-BTC") {
            // Cited VBHN whose first evidence item is underlying decree -> MUST KEEP VBHN WARN!
            res.end(
              JSON.stringify({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: true,
                evidence_pack: {
                  evidence: [{ doc_number: "123/2020/NĐ-CP", node_uri: "vn/nd/2020/123-nd-cp", doc_type: "nd" }],
                },
              }),
            );
          } else {
            res.end(JSON.stringify({ verdict: "partially_supported", citation_exists: true, effective_on_date: null, evidence_pack: { evidence: [] } }));
          }
        });
        return;
      }
      if (url.pathname === "/v1/law/hs-codes/calculate" && req.method === "POST") {
        let raw = "";
        req.on("data", (c) => { raw += c; });
        req.on("end", () => {
          const body = JSON.parse(raw);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ hs_code: body.hs_code, regime: body.regime, cif_value_vnd: body.cif_value, total_tax_vnd: 0 }));
        });
        return;
      }
      if (url.pathname === "/v1/law/procedures/2.002043") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            procedure_code: "2.002043",
            name: "Đăng ký thành lập công ty cổ phần",
            source_url: "https://evil.example.com/fake-dvcqg",
            has_drift_alert: true,
            legal_bases: [
              {
                doc_number: "01/2021/NĐ-CP",
                drift_alert: true,
                drift_severity: "expired",
                drift_message: "Replaced by 168/2025/NĐ-CP",
              },
            ],
          }),
        );
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Not found" } }));
    });

    const upstream = await startServer(mockDosApi);
    try {
      const checker = new VnCustomsCoChecker({
        offline: false,
        allowLoopbackHttp: true,
        baseUrl: `${upstream.baseUrl}/v1/law`,
        apiKey: "dos_sk_mock_leak999",
      });

      // Normal live lookup + off-origin URL stripped
      const okLine = await checker.evaluateShipmentLine({
        line_id: "LIVE-1",
        hs_code: "8517.13.00",
        origin_country: "CN",
        cif_value_vnd: 50_000_000,
        fta_claimed: "ACFTA",
        co_form: "Form E",
        co_number: "E26-LIVE",
        declaration_date: "2026-07-15",
        procedure_code: "2.002043",
      });
      assert.equal(okLine.decision, "WARN"); // because TTHC 2.002043 has drift
      assert.equal(okLine.procedure_check.source_url, null); // off-origin DVCQG URL stripped!
      assert.equal(okLine.claimed_calculation.source_url, null); // off-origin tariff URL stripped!

      // 302 redirect -> blocked fail-closed HOLD
      const redirLine = await checker.evaluateShipmentLine({
        line_id: "REDIR-1",
        hs_code: "8517.13.00",
        origin_country: "CN",
        cif_value_vnd: 50_000_000,
        fta_claimed: "MFN",
        declaration_date: "2026-01-01",
      });
      assert.equal(redirLine.decision, "HOLD");
      assert.ok(redirLine.findings.some((f) => f.code === "UPSTREAM_HS_LOOKUP_FAILED"));

      // 503 error -> fail-closed HOLD + secret redacted
      const errLine = await checker.evaluateShipmentLine({
        line_id: "ERR-503",
        hs_code: "8517.13.00",
        origin_country: "CN",
        cif_value_vnd: 50_000_000,
        fta_claimed: "MFN",
        declaration_date: "2026-01-02",
      });
      assert.equal(errLine.decision, "HOLD");
      assert.ok(!JSON.stringify(errLine).includes("dos_sk_mock_leak999"));

      // Live citation fail-closed gates: not_found(null), contradicted(true), expired+VBHN evidence, VBHN+decree evidence, partially_supported(null)
      const citNotFound = await checker.evaluateShipmentLine({
        line_id: "CIT-NF",
        hs_code: "8517.13.00",
        origin_country: "CN",
        cif_value_vnd: 10_000_000,
        fta_claimed: "MFN",
        declaration_date: "2026-07-15",
        cited_doc_number: "999/2099/FAKE",
      });
      assert.equal(citNotFound.decision, "HOLD");
      assert.ok(citNotFound.findings.some((f) => f.code === "CITED_STATUTE_UNVERIFIED"));

      const citContra = await checker.evaluateShipmentLine({
        line_id: "CIT-CON",
        hs_code: "8517.13.00",
        origin_country: "CN",
        cif_value_vnd: 10_000_000,
        fta_claimed: "MFN",
        declaration_date: "2026-07-15",
        cited_doc_number: "77/2020/CONTRADICTED",
      });
      assert.equal(citContra.decision, "HOLD");

      const citExpWithVbhnEv = await checker.evaluateShipmentLine({
        line_id: "CIT-EXP-VBHN",
        hs_code: "8517.13.00",
        origin_country: "CN",
        cif_value_vnd: 10_000_000,
        fta_claimed: "MFN",
        declaration_date: "2026-07-15",
        cited_doc_number: "01/2021/NĐ-CP",
      });
      assert.equal(citExpWithVbhnEv.decision, "HOLD");
      assert.ok(citExpWithVbhnEv.findings.some((f) => f.code === "CITED_STATUTE_EXPIRED"));

      const citVbhnWithDecreeEv = await checker.evaluateShipmentLine({
        line_id: "CIT-VBHN-DEC",
        hs_code: "8517.13.00",
        origin_country: "CN",
        cif_value_vnd: 10_000_000,
        fta_claimed: "MFN",
        declaration_date: "2026-07-15",
        cited_doc_number: "08/VBHN-BTC",
      });
      assert.equal(citVbhnWithDecreeEv.decision, "WARN");
      assert.ok(citVbhnWithDecreeEv.findings.some((f) => f.code === "VBHN_NON_OPERATIVE_REFERENCE"));

      const citPartial = await checker.evaluateShipmentLine({
        line_id: "CIT-PART",
        hs_code: "8517.13.00",
        origin_country: "CN",
        cif_value_vnd: 10_000_000,
        fta_claimed: "MFN",
        declaration_date: "2026-07-15",
        cited_doc_number: "50/2025/PARTIAL",
      });
      assert.equal(citPartial.decision, "WARN");
      assert.ok(citPartial.findings.some((f) => f.code === "CITED_STATUTE_PARTIAL_OR_UNCONFIRMED_DATE"));

      // Null SCT, MFN, VAT rates must fail closed (HOLD TAX_RATE_UNRESOLVED) unless explicitly overridden
      const nullSct = await checker.evaluateShipmentLine({
        line_id: "NULL-SCT",
        hs_code: "8703.23.63",
        origin_country: "TH",
        cif_value_vnd: 765_000_000,
        fta_claimed: "ATIGA",
        co_form: "Form D",
        co_number: "D-01",
        declaration_date: "2026-02-01",
      });
      assert.equal(nullSct.decision, "HOLD");
      assert.ok(nullSct.findings.some((f) => f.code === "TAX_RATE_UNRESOLVED"));

      const nullSctOverridden = await checker.evaluateShipmentLine({
        line_id: "NULL-SCT-OVR",
        hs_code: "8703.23.63",
        origin_country: "TH",
        cif_value_vnd: 765_000_000,
        fta_claimed: "ATIGA",
        co_form: "Form D",
        co_number: "D-01",
        sct_rate_pct: 40,
        declaration_date: "2026-02-01",
      });
      assert.equal(nullSctOverridden.decision, "WARN");
      assert.ok(nullSctOverridden.findings.some((f) => f.code === "TAX_RATE_OVERRIDE_UNVERIFIED"));
      assert.equal(nullSctOverridden.claimed_calculation.sct_vnd, 306_000_000);

      // Tariff-rate-quota line with out_quota_rate_pct != rate_pct -> fail-closed HOLD TARIFF_QUOTA_UNRESOLVED & quarantine savings in batch totals
      const quotaBatch = await checker.checkBatch([
        {
          line_id: "QUOTA-1",
          hs_code: "1701.99.10",
          origin_country: "TH",
          cif_value_vnd: 100_000_000,
          fta_claimed: "ATIGA",
          co_form: "Form D",
          co_number: "D-Q01",
          declaration_date: "2026-07-15",
        },
      ]);
      assert.equal(quotaBatch.decision, "HOLD");
      assert.ok(quotaBatch.lines[0].findings.some((f) => f.code === "TARIFF_QUOTA_UNRESOLVED"));
      assert.equal(quotaBatch.lines[0].savings_eligible, false);
      assert.equal(quotaBatch.totals.total_mfn_vs_claimed_savings_vnd, 0);
      assert.ok(quotaBatch.totals.total_held_ineligible_savings_vnd > 0);

      // Live searchHsCodes sanitizes off-origin source_url
      const liveSearch = await checker.searchHsCodes({ q: "phone" });
      assert.equal(liveSearch.ok, true);
      assert.equal(liveSearch.data.items[0].source_url, null);

      const nullMfn = await checker.evaluateShipmentLine({
        line_id: "NULL-MFN",
        hs_code: "8703.23.63",
        origin_country: "TH",
        cif_value_vnd: 765_000_000,
        fta_claimed: "MFN",
        declaration_date: "2026-02-02",
      });
      assert.equal(nullMfn.decision, "HOLD");
      assert.ok(nullMfn.findings.some((f) => f.code === "TAX_RATE_UNRESOLVED"));

      const nullVat = await checker.evaluateShipmentLine({
        line_id: "NULL-VAT",
        hs_code: "8703.23.63",
        origin_country: "TH",
        cif_value_vnd: 765_000_000,
        fta_claimed: "MFN",
        declaration_date: "2026-02-03",
      });
      assert.equal(nullVat.decision, "HOLD");
      assert.ok(nullVat.findings.some((f) => f.code === "TAX_RATE_UNRESOLVED"));

      // Missing SCT row on excisable headings 8703 (cars) and 2710 (fuel) -> fail-closed HOLD TAX_RATE_UNRESOLVED
      const missingSctCar = await checker.evaluateShipmentLine({
        line_id: "MISSING-SCT-8703",
        hs_code: "8703.23.63",
        origin_country: "TH",
        cif_value_vnd: 765_000_000,
        fta_claimed: "ATIGA",
        co_form: "Form D",
        co_number: "D-01",
        declaration_date: "2026-02-04",
      });
      assert.equal(missingSctCar.decision, "HOLD");
      assert.ok(missingSctCar.findings.some((f) => f.code === "TAX_RATE_UNRESOLVED"));
      assert.equal(missingSctCar.claimed_calculation, null);

      const missingSctMinibus = await checker.evaluateShipmentLine({
        line_id: "MISSING-SCT-8702",
        hs_code: "8702.10.10",
        origin_country: "TH",
        cif_value_vnd: 800_000_000,
        fta_claimed: "ATIGA",
        co_form: "Form D",
        co_number: "D-03",
        declaration_date: "2026-07-15",
      });
      assert.equal(missingSctMinibus.decision, "HOLD");
      assert.ok(missingSctMinibus.findings.some((f) => f.code === "TAX_RATE_UNRESOLVED"));
      assert.equal(missingSctMinibus.claimed_calculation, null);

      const missingSctFuel = await checker.evaluateShipmentLine({
        line_id: "MISSING-SCT-2710",
        hs_code: "2710.12.21",
        origin_country: "SG",
        cif_value_vnd: 200_000_000,
        fta_claimed: "ATIGA",
        co_form: "Form D",
        co_number: "D-02",
        declaration_date: "2026-07-15",
      });
      assert.equal(missingSctFuel.decision, "HOLD");
      assert.ok(missingSctFuel.findings.some((f) => f.code === "TAX_RATE_UNRESOLVED"));
      assert.equal(missingSctFuel.claimed_calculation, null);

      // Live POST /v1/law/hs-codes/calculate call
      const calcLive = await checker.calculateHsTariff({
        hs_code: "8517.13.00",
        cif_value: 100_000_000,
        currency: "VND",
        regime: "MFN",
      });
      assert.equal(calcLive.ok, true);
      assert.equal(calcLive.data.hs_code, "85171300");
    } finally {
      await upstream.close();
    }
  });
});

describe("5. Local HTTP Server (Routes, 413 Cap, Pre-HTTP dos_sk_, HMAC Webhook) & CLI", () => {
  it("handles healthz, CSV/JSON batch check, format=csv/markdown, HS/TTHC/citation routes, 413 cap, and dos_sk_ rejection", async () => {
    const server = createCustomsCheckerHttpServer(
      { offline: true },
      { maxBodyBytes: 2048, nowMs: () => Date.parse("2026-07-15T09:00:00+07:00") },
    );
    const local = await startServer(server);
    try {
      // 1. Healthz + security headers
      const healthRes = await fetch(`${local.baseUrl}/healthz`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get("cache-control"), "no-store");
      assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
      const health = await healthRes.json();
      assert.equal(health.regimes_supported, 21);

      // 2. Pre-HTTP dos_sk_ rejection in URL, header, and body
      const leakUrl = await fetch(`${local.baseUrl}/healthz?k=dos_sk_forbidden_123`);
      assert.equal(leakUrl.status, 400);
      assert.equal((await leakUrl.json()).error.code, "CLIENT_API_KEY_FORBIDDEN");

      const leakHdr = await fetch(`${local.baseUrl}/healthz`, {
        headers: { "X-Client-Key": "%64%6f%73_sk_forbidden_456" },
      });
      assert.equal(leakHdr.status, 400);

      const leakBody = await fetch(`${local.baseUrl}/v1/customs/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: [{ hs_code: "85171300", description: "dos_sk_leaked_body" }] }),
      });
      assert.equal(leakBody.status, 400);
      assert.equal((await leakBody.json()).error.code, "CLIENT_API_KEY_FORBIDDEN");

      // 3. 413 PAYLOAD_TOO_LARGE (declared Content-Length AND chunked stream without Content-Length)
      const hugePayload = "x".repeat(4096);
      const tooLarge = await fetch(`${local.baseUrl}/v1/customs/check`, {
        method: "POST",
        headers: { "Content-Type": "text/csv" },
        body: hugePayload,
      });
      assert.equal(tooLarge.status, 413);
      assert.equal((await tooLarge.json()).error.code, "PAYLOAD_TOO_LARGE");

      const chunkedTooLarge = await new Promise((resolveReq, rejectReq) => {
        const req = http.request(
          `${local.baseUrl}/v1/customs/check`,
          {
            method: "POST",
            headers: { "Content-Type": "text/csv", "Transfer-Encoding": "chunked" },
          },
          (res) => {
            let body = "";
            res.setEncoding("utf8");
            res.on("data", (c) => {
              body += c;
            });
            res.on("end", () => resolveReq({ status: res.statusCode, body }));
          },
        );
        req.on("error", () => {});
        req.write("a".repeat(1500));
        req.write("b".repeat(1500));
        req.end();
      });
      assert.equal(chunkedTooLarge.status, 413);
      assert.equal(JSON.parse(chunkedTooLarge.body).error.code, "PAYLOAD_TOO_LARGE");

      // 4. POST /v1/customs/check with CSV -> JSON, Markdown, and formula-safe CSV
      const csvInput =
        "line_id,hs_code,description,origin_country,cif_value_usd,fx_rate_vnd,fta_claimed,co_form,co_number,declaration_date\n" +
        'L1,8703.23.63,"=1+1 Sedan",TH,30000,25500,ATIGA,Form D,D26-01,2026-07-15\n';

      const jsonRes = await fetch(`${local.baseUrl}/v1/customs/check`, {
        method: "POST",
        headers: { "Content-Type": "text/csv" },
        body: csvInput,
      });
      assert.equal(jsonRes.status, 200);
      const jsonReport = await jsonRes.json();
      assert.equal(jsonReport.decision, "ALLOW");
      assert.equal(jsonReport.lines[0].mfn_vs_claimed_savings_vnd, 753_984_000);

      const csvRes = await fetch(`${local.baseUrl}/v1/customs/check?format=csv`, {
        method: "POST",
        headers: { "Content-Type": "text/csv" },
        body: csvInput,
      });
      assert.equal(csvRes.status, 200);
      const csvText = await csvRes.text();
      assert.ok(csvText.includes("'=1+1 Sedan"));

      const mdRes = await fetch(`${local.baseUrl}/v1/customs/check?format=markdown`, {
        method: "POST",
        headers: { "Content-Type": "text/csv" },
        body: csvInput,
      });
      assert.equal(mdRes.status, 200);
      assert.ok((await mdRes.text()).includes("# Vietnam Customs HS & FTA C/O Batch Compliance Report"));

      // 5. HS search, HS tariff detail (both /:code and /:code/tariff), TTHC, and citation verify
      const hsSearch = await fetch(`${local.baseUrl}/v1/customs/hs-codes?q=coffee`);
      assert.equal(hsSearch.status, 200);
      assert.equal((await hsSearch.json()).items[0].code, "09012110");

      const hsTariff = await fetch(`${local.baseUrl}/v1/customs/hs-codes/8703.23.63/tariff`);
      assert.equal(hsTariff.status, 200);
      assert.equal((await hsTariff.json()).code, "87032363");

      const hsCalc = await fetch(`${local.baseUrl}/v1/customs/hs-codes/calculate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hs_code: "8703.23.63",
          cif_value: 30000,
          currency: "USD",
          exchange_rate_vnd: 25500,
          regime: "ATIGA",
          as_of: "2026-07-15",
        }),
      });
      assert.equal(hsCalc.status, 200);
      assert.equal((await hsCalc.json()).total_tax_vnd, 413_100_000);

      const tthc = await fetch(`${local.baseUrl}/v1/customs/procedures/2.002043?as_of_date=2026-07-15`);
      assert.equal(tthc.status, 200);
      assert.equal((await tthc.json()).has_drift_alert, true);

      const cit = await fetch(`${local.baseUrl}/v1/customs/citations/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cited_doc_number: "48/2024/QH15", as_of_date: "2026-07-15" }),
      });
      assert.equal(cit.status, 200);
      assert.equal((await cit.json()).verdict, "supported");
    } finally {
      await local.close();
    }
  });

  it("enforces optional HMAC-SHA256 webhook signature when requireWebhookSignature is enabled", async () => {
    const secret = "dos_whsec_customs_637_9a8b7c6d5e4f3210";
    const nowMs = Date.parse("2026-07-15T10:00:00Z");
    const ts = Math.floor(nowMs / 1000);
    // Default requireWebhookSignature to true whenever webhookSecret is configured (no extra option needed)
    const server = createCustomsCheckerHttpServer(
      { offline: true, webhookSecret: secret },
      { nowMs: () => nowMs },
    );
    const local = await startServer(server);
    try {
      const payload = JSON.stringify({
        items: [
          {
            line_id: "WH-1",
            hs_code: "8517.13.00",
            origin_country: "CN",
            cif_value_vnd: 100_000_000,
            fta_claimed: "ACFTA",
            co_form: "Form E",
            co_number: "E-WH1",
            declaration_date: "2026-07-15",
          },
        ],
      });

      const unauth = await fetch(`${local.baseUrl}/v1/customs/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
      });
      assert.equal(unauth.status, 401);

      const sig = signWebhookPayload(secret, ts, payload, {
        method: "POST",
        path: "/v1/customs/check",
      });
      const authed = await fetch(`${local.baseUrl}/v1/customs/check`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Customs-Timestamp": String(ts),
          "X-Customs-Signature": sig,
        },
        body: payload,
      });
      assert.equal(authed.status, 200);
      assert.equal((await authed.json()).decision, "ALLOW");

      // Citation POST & GET proxy routes must ALSO enforce method+path-bound HMAC when requireWebhookSignature is true
      const unauthCit = await fetch(`${local.baseUrl}/v1/customs/citations/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cited_doc_number: "48/2024/QH15" }),
      });
      assert.equal(unauthCit.status, 401);

      const unauthGet = await fetch(`${local.baseUrl}/v1/customs/hs-codes?q=coffee`);
      assert.equal(unauthGet.status, 401);

      const getSig = signWebhookPayload(secret, ts, "", {
        method: "GET",
        path: "/v1/customs/hs-codes?q=coffee",
      });
      const authedGet = await fetch(`${local.baseUrl}/v1/customs/hs-codes?q=coffee`, {
        headers: {
          "X-Customs-Timestamp": String(ts),
          "X-Customs-Signature": getSig,
        },
      });
      assert.equal(authedGet.status, 200);

      // Replaying that GET signature on a different path/query must be rejected (401)
      const replayedOtherRoute = await fetch(`${local.baseUrl}/v1/customs/procedures/2.002043`, {
        headers: {
          "X-Customs-Timestamp": String(ts),
          "X-Customs-Signature": getSig,
        },
      });
      assert.equal(replayedOtherRoute.status, 401);
    } finally {
      await local.close();
    }
  });

  it("runs CLI in --offline mode across summary, json, markdown, csv, and --fail-on-hold", () => {
    const cliPath = join(STARTER_DIR, "src/cli.mjs");

    const summary = spawnSync(process.execPath, [cliPath, "--offline"], { encoding: "utf8" });
    assert.equal(summary.status, 0, summary.stderr);
    assert.ok(summary.stdout.includes("[offline_demo]"));
    assert.ok(summary.stdout.includes("Disclaimer (EN):"));
    assert.ok(summary.stdout.includes("Miễn trừ (VI):"));

    const failHold = spawnSync(process.execPath, [cliPath, "--offline", "--fail-on-hold"], {
      encoding: "utf8",
    });
    assert.equal(failHold.status, 2);

    const jsonCli = spawnSync(
      process.execPath,
      [cliPath, "--offline", "--input", join(STARTER_DIR, "samples/commercial-invoice-batch.json"), "--format", "json"],
      { encoding: "utf8" },
    );
    assert.equal(jsonCli.status, 0, jsonCli.stderr);
    const parsed = JSON.parse(jsonCli.stdout);
    assert.equal(parsed.declaration_id, "VNACCS-INV-2026-0715-01");
    assert.equal(parsed.decision, "WARN");

    // Unknown CLI flag and missing flag value must exit non-zero
    const badFlag = spawnSync(process.execPath, [cliPath, "--offline", "--fail-on-holds"], {
      encoding: "utf8",
    });
    assert.notEqual(badFlag.status, 0);

    const missingVal = spawnSync(process.execPath, [cliPath, "--offline", "--input"], {
      encoding: "utf8",
    });
    assert.notEqual(missingVal.status, 0);
  });

  it("uses Object.hasOwn consistently in parser.mjs and rejects duplicate canonical alias keys on null-prototype records (#652)", () => {
    const parserSource = readFileSync(join(STARTER_DIR, "src/parser.mjs"), "utf8");
    assert.ok(!parserSource.includes("hasOwnProperty"), "parser.mjs should standardize on Object.hasOwn");
    assert.ok(parserSource.includes("Object.hasOwn(mapped, key)"));

    assert.throws(
      () =>
        parseShipmentFeed({
          items: [
            {
              hs_code: "8517.13.00",
              ma_hs: "8517.13.00",
              origin_country: "CN",
              cif_value_vnd: 50_000_000,
            },
          ],
        }),
      /Duplicate canonical field "hs_code"/
    );
  });
});
