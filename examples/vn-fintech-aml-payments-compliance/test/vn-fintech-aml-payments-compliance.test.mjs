/**
 * Comprehensive unit & integration test suite for `examples/vn-fintech-aml-payments-compliance`.
 * Zero external runtime dependencies — Node.js >= 20 built-in test runner only.
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  auditComplianceDocument,
  auditFintechTarget,
  auditPaymentBatch,
  DosLawFintechClient,
  extractLegalCitations,
  lookupCounterpartyRiskOffline,
  verifyCitationOffline,
} from "../src/auditor.mjs";
import { parseCliArgs, runCli } from "../src/cli.mjs";
import {
  parseCsvRows,
  parseCsvTransactions,
  parseJsonTransactions,
  parsePaymentBatch,
  serializeCsv,
} from "../src/parser.mjs";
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
  isConsolidatedVbhn,
  isSsrfBlockedHost,
  neutralizeCsvFormula,
  partitionOperativeAndVbhn,
  redactObjectDeep,
  redactSecrets,
  resolveSafeWorkspacePath,
  sanitizeOfficialLegalUrl,
  validateCanonicalUriSyntax,
  validateDosLawBaseUrl,
  validateIsoDate,
  validateTaxCode,
} from "../src/security.mjs";
import { createFintechComplianceServer } from "../src/server.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_ROOT = resolve(__dirname, "..");

async function startTempServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address();
  return {
    server,
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

describe("security.mjs — SSRF, redirect, leak prevention, redaction, formula neutralization & workspace containment", () => {
  it("enforces strict HTTPS allowlist & blocks private/metadata/loopback hosts by default", () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateDosLawBaseUrl("https://beta-api.dos.ai/v1/law/"),
      "https://beta-api.dos.ai/v1/law"
    );
    assert.throws(() => validateDosLawBaseUrl("http://api.dos.ai/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://api.dos.ai:8443/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://api.dos.ai/v1/other"));
    assert.throws(() => validateDosLawBaseUrl("https://user:pass@api.dos.ai/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("http://127.0.0.1:8080/v1/law"));
    assert.equal(
      validateDosLawBaseUrl("http://127.0.0.1:8080/v1/law", { allowLoopback: true }),
      "http://127.0.0.1:8080/v1/law"
    );

    for (const host of [
      "169.254.169.254",
      "10.0.0.1",
      "172.16.0.5",
      "192.168.1.10",
      "100.64.0.1",
      "127.0.0.1",
      "::1",
      "fe80::1",
      "fc00::1",
      "::ffff:169.254.169.254",
      "metadata.google.internal",
      "service.internal",
      "2130706433",
    ]) {
      assert.equal(isSsrfBlockedHost(host), true, `Expected SSRF block for ${host}`);
    }
    assert.equal(isSsrfBlockedHost("api.dos.ai"), false);
  });

  it("blocks 3xx redirects fail-closed and blocks pre-HTTP dos_sk_ leaks in URL or body", async () => {
    const mock = await startTempServer((req, res) => {
      if (req.url === "/v1/law/redirect") {
        res.writeHead(302, { Location: "https://evil.example.com/steal" });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    try {
      await assert.rejects(
        () =>
          fetchJsonStrict(`${mock.baseUrl}/v1/law/redirect`, {
            allowLoopback: true,
            expectedOrigin: mock.baseUrl,
          }),
        /Redirect blocked fail-closed/
      );
      await assert.rejects(
        () =>
          fetchJsonStrict(`${mock.baseUrl}/v1/law/ok?k=dos_sk_mock_leak_1234`, {
            allowLoopback: true,
            expectedOrigin: mock.baseUrl,
          }),
        /CLIENT_API_KEY_FORBIDDEN/
      );
      await assert.rejects(
        () =>
          fetchJsonStrict(`${mock.baseUrl}/v1/law/ok`, {
            method: "POST",
            body: JSON.stringify({ nested: "dos_sk%5Fmock_leak_5678" }),
            allowLoopback: true,
            expectedOrigin: mock.baseUrl,
          }),
        /CLIENT_API_KEY_FORBIDDEN/
      );
    } finally {
      await mock.close();
    }
  });

  it("detects raw/percent-encoded dos_sk_ leaks, redacts secrets deeply, and neutralizes CSV formulas", () => {
    assert.equal(containsDosApiKey("https://api.dos.ai/?token=dos_sk_test_999"), true);
    assert.equal(containsDosApiKey({ a: ["%64%6f%73%5f%73%6b%5fmock"] }), true);
    assert.equal(containsDosApiKey({ safe: "hello" }), false);

    const redacted = redactObjectDeep(
      {
        msg: "Failed with Bearer dos_sk_mock_1234567890 and custom-secret-xyz",
        apiKey: "super-secret-value",
        nested: { x: "x-api-key=dos_sk_mock_987654321" },
      },
      ["custom-secret-xyz"]
    );
    assert.ok(!JSON.stringify(redacted).includes("dos_sk_mock_1234567890"));
    assert.ok(!JSON.stringify(redacted).includes("dos_sk_mock_987654321"));
    assert.ok(!JSON.stringify(redacted).includes("custom-secret-xyz"));
    assert.equal(redacted.apiKey, "[REDACTED]");

    assert.equal(neutralizeCsvFormula("=SUM(A1:A5)"), "'=SUM(A1:A5)");
    assert.equal(neutralizeCsvFormula("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0");
    assert.equal(neutralizeCsvFormula("-1+1"), "'-1+1");
    assert.equal(neutralizeCsvFormula("@HYPERLINK(\"http://evil\")"), "'@HYPERLINK(\"http://evil\")");
    assert.equal(neutralizeCsvFormula("  =1+1"), "'  =1+1");
    assert.equal(neutralizeCsvFormula(450000000), "450000000");
    assert.equal(neutralizeCsvFormula("Normal text"), "Normal text");
  });

  it("validates dates (Asia/Ho_Chi_Minh), tax codes, canonical URIs, official URLs, VBHN, and workspace symlinks", () => {
    assert.equal(formatVietnamIsoDate(new Date("2026-07-01T18:30:00Z")), "2026-07-02");
    assert.equal(validateIsoDate("2026-01-01"), "2026-01-01");
    assert.throws(() => validateIsoDate("2026-02-30"));
    assert.throws(() => validateIsoDate("01/07/2026"));

    assert.equal(validateTaxCode("0101234567"), "0101234567");
    assert.equal(validateTaxCode("0101234567-001"), "0101234567-001");
    assert.equal(validateTaxCode("079090012345"), "079090012345");
    assert.throws(() => validateTaxCode("12345"));
    assert.throws(() => validateTaxCode("0101234567; DROP TABLE"));

    assert.equal(validateCanonicalUriSyntax("vn/nd/2024/52-nd-cp"), null);
    assert.equal(validateCanonicalUriSyntax("vn/luat/2022/14-2022-qh15/art-25"), null);
    assert.notEqual(validateCanonicalUriSyntax("vn/unknown/2024/52-nd-cp"), null);

    assert.equal(sanitizeOfficialLegalUrl("https://www.sbv.gov.vn/webcenter/portal/vi"), "https://www.sbv.gov.vn/webcenter/portal/vi");
    assert.equal(sanitizeOfficialLegalUrl("https://luat.app/law/vn/nd/2024/52-nd-cp"), "https://luat.app/law/vn/nd/2024/52-nd-cp");
    assert.equal(sanitizeOfficialLegalUrl("https://evil.example.com/"), null);

    assert.equal(isConsolidatedVbhn("05/VBHN-NHNN"), true);
    assert.equal(isConsolidatedVbhn("vn/vbhn/2023/05-vbhn-nhnn"), true);
    assert.equal(isConsolidatedVbhn("52/2024/NĐ-CP"), false);
    const part = partitionOperativeAndVbhn(["52/2024/NĐ-CP", "05/VBHN-NHNN"]);
    assert.equal(part.operative.length, 1);
    assert.equal(part.consolidatedVbhn.length, 1);

    const tmp = mkdtempSync(join(tmpdir(), "fintech-ws-"));
    try {
      const target = join(tmp, "policy.md");
      writeFileSync(target, "# Test\n", "utf8");
      const linkPath = join(tmp, "evil-link.md");
      symlinkSync(target, linkPath);

      const resolved = resolveSafeWorkspacePath(tmp, "policy.md");
      assert.equal(resolved.relPath, "policy.md");
      assert.throws(() => resolveSafeWorkspacePath(tmp, "../etc/passwd"), /Path traversal blocked/);
      assert.throws(() => resolveSafeWorkspacePath(tmp, "evil-link.md"), /Symlink blocked/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("parser.mjs — RFC 4180 CSV, JSON & prototype-pollution safety", () => {
  it("parses RFC 4180 CSV with BOM, CRLF, quoted commas/newlines, Vietnamese headers & rejects malformed inputs", () => {
    const csv =
      '\uFEFF"Mã giao dịch","Mã khách hàng","Ngày giao dịch","Số tiền","Kênh thanh toán","Nội dung"\r\n' +
      '"TX-1","CUST-1","2026-07-01",15000000,"bank_transfer","Line 1, ""quoted""\nLine 2"\r\n';
    const parsed = parseCsvTransactions(csv);
    assert.equal(parsed.source_format, "csv");
    assert.equal(parsed.transactions.length, 1);
    assert.equal(parsed.transactions[0].tx_id, "TX-1");
    assert.equal(parsed.transactions[0].customer_id, "CUST-1");
    assert.equal(parsed.transactions[0].amount_vnd, 15000000);
    assert.equal(parsed.transactions[0].notes, 'Line 1, "quoted"\nLine 2');

    // Reject ambiguous Vietnamese dot-grouped thousands
    const dotCsv = "tx_id,customer_id,amount_vnd\nTX-DOT,C1,400.000.000\n";
    const dotParsed = parseCsvTransactions(dotCsv);
    assert.ok(Number.isNaN(dotParsed.transactions[0].amount_vnd));

    // Reject unclosed quotes & column mismatch
    assert.throws(() => parseCsvRows('a,b\n"unclosed,1'));
    assert.throws(() => parseCsvTransactions("tx_id,amount_vnd\nTX-1,1000,extra\n"));
  });

  it("blocks prototype pollution keys and enforces maxRows cap", () => {
    const jsonPayload =
      '{"transactions":[{"tx_id":"TX-PP","customer_id":"C1","amount_vnd":5000000,"__proto__":{"polluted":true},"constructor":{"bad":true}}]}';
    const parsed = parseJsonTransactions(jsonPayload);
    assert.equal(parsed.transactions.length, 1);
    assert.equal(({}).polluted, undefined);

    const many = Array.from({ length: 5 }, (_, i) => ({
      tx_id: `TX-${i}`,
      customer_id: "C1",
      amount_vnd: 1000000,
    }));
    assert.throws(() => parsePaymentBatch(many, { maxRows: 3 }), /exceeds maximum limit/);

    const exported = serializeCsv(["tx_id", "note"], [["TX-1", "=HYPERLINK(\"http://evil\")"]]);
    assert.ok(exported.includes('"\'=HYPERLINK(""http://evil"")"'));
  });
});

describe("auditor.mjs — AML 400M, split-structuring, SBV biometric, VAT 5M, PDPA 91/2025 & point-in-time rules", () => {
  it("audits sample-payment-batch.csv and catches all statutory violations deterministically", async () => {
    const report = await auditPaymentBatch({
      filePath: "samples/sample-payment-batch.csv",
      workspaceRoot: STARTER_ROOT,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(report.decision, "HOLD");
    assert.equal(report.batch.transactionCount, 11);
    assert.equal(report.structuringClusters.length, 1);
    assert.equal(report.structuringClusters[0].customer_id, "CUST-SPLIT-01");
    assert.equal(report.structuringClusters[0].aggregate_amount_vnd, 450_000_000);

    const rules = new Set(report.allFindings.map((f) => f.ruleId));
    assert.ok(rules.has("aml-large-value-reporting-required"), "Missing AML >=400M LVR finding");
    assert.ok(rules.has("aml-split-structuring-detected"), "Missing AML split-structuring finding");
    assert.ok(rules.has("sbv-biometric-single-tx-required"), "Missing SBV >10M biometric finding");
    assert.ok(
      rules.has("sbv-biometric-daily-cumulative-required"),
      "Missing SBV >20M cumulative daily biometric finding"
    );
    assert.ok(rules.has("vat-cashless-threshold-breach"), "Missing VAT 5M cashless finding");
    assert.ok(rules.has("counterparty-tax-risk-adverse"), "Missing counterparty adverse risk finding");

    // TX-001 should be ALLOW
    const tx001 = report.transactions.find((t) => t.tx_id === "TX-001");
    assert.equal(tx001.decision, "ALLOW");
  });

  it("allows compliant payment batch & compliant 2026 policy document", async () => {
    const batchReport = await auditPaymentBatch({
      filePath: "samples/sample-payment-batch-compliant.json",
      workspaceRoot: STARTER_ROOT,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(batchReport.decision, "ALLOW");
    assert.equal(batchReport.summary.totalFindings, 0);

    const policyReport = await auditComplianceDocument({
      filePath: "samples/sample-fintech-policy-compliant.md",
      workspaceRoot: STARTER_ROOT,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(policyReport.decision, "ALLOW");
    assert.equal(policyReport.summary.totalFindings, 0);
    assert.ok(policyReport.citations.operativeCount >= 7);
    assert.equal(policyReport.citations.vbhnCount, 0);
  });

  it("enforces exact point-in-time cutovers (101/2012->52/2024, 07/2012->14/2022, 13/2023->91/2025, VAT 48/2024 5M, SBV 2345)", async () => {
    // 1. Decree 13/2023/NĐ-CP -> Law 91/2025/QH15 cutover on 2026-01-01
    const dec13Before = verifyCitationOffline(
      { kind: "doc_number", raw: "13/2023/NĐ-CP", citedDocNumber: "13/2023/NĐ-CP", line: 1 },
      "2025-12-31"
    );
    assert.equal(dec13Before.status, "EFFECTIVE");

    const dec13After = verifyCitationOffline(
      { kind: "doc_number", raw: "13/2023/NĐ-CP", citedDocNumber: "13/2023/NĐ-CP", line: 1 },
      "2026-01-01"
    );
    assert.equal(dec13After.status, "EXPIRED_SUPERSEDED");
    assert.equal(dec13After.replacedByDocNumber, "91/2025/QH15");

    const law91Before = verifyCitationOffline(
      { kind: "doc_number", raw: "91/2025/QH15", citedDocNumber: "91/2025/QH15", line: 1 },
      "2025-12-31"
    );
    assert.equal(law91Before.status, "NOT_YET_EFFECTIVE");

    const law91After = verifyCitationOffline(
      { kind: "doc_number", raw: "91/2025/QH15", citedDocNumber: "91/2025/QH15", line: 1 },
      "2026-01-01"
    );
    assert.equal(law91After.status, "EFFECTIVE");

    // 2. Decree 101/2012/NĐ-CP -> 52/2024/NĐ-CP cutover on 2024-07-01
    assert.equal(
      verifyCitationOffline(
        { kind: "doc_number", raw: "101/2012/NĐ-CP", citedDocNumber: "101/2012/NĐ-CP", line: 1 },
        "2024-06-30"
      ).status,
      "EFFECTIVE"
    );
    assert.equal(
      verifyCitationOffline(
        { kind: "doc_number", raw: "101/2012/NĐ-CP", citedDocNumber: "101/2012/NĐ-CP", line: 1 },
        "2024-07-01"
      ).replacedByDocNumber,
      "52/2024/NĐ-CP"
    );

    // 3. AML Law 07/2012/QH13 -> 14/2022/QH15 cutover on 2023-03-01
    assert.equal(
      verifyCitationOffline(
        { kind: "doc_number", raw: "07/2012/QH13", citedDocNumber: "07/2012/QH13", line: 1 },
        "2023-02-28"
      ).status,
      "EFFECTIVE"
    );
    assert.equal(
      verifyCitationOffline(
        { kind: "doc_number", raw: "07/2012/QH13", citedDocNumber: "07/2012/QH13", line: 1 },
        "2023-03-01"
      ).replacedByDocNumber,
      "14/2022/QH15"
    );

    // 4. VAT Law 48/2024/QH15 cashless threshold: 8,500,000 VND cash is ALLOW on 2025-06-30 (<20M) and HOLD on 2025-07-01 (>=5M)
    const cashTx = [
      {
        tx_id: "TX-VAT-CUT",
        customer_id: "CUST-1",
        amount_vnd: 8_500_000,
        payment_channel: "cash",
        ekyc_status: "verified",
        is_vat_deductible_expense: true,
        counterparty_tax_code: "0101234567",
      },
    ];
    const preVat = await auditPaymentBatch({
      batch: cashTx,
      asOfDate: "2025-06-30",
      offline: true,
    });
    assert.equal(preVat.decision, "ALLOW");

    const postVat = await auditPaymentBatch({
      batch: cashTx,
      asOfDate: "2025-07-01",
      offline: true,
    });
    assert.equal(postVat.decision, "HOLD");
    assert.ok(postVat.allFindings.some((f) => f.ruleId === "vat-cashless-threshold-breach"));

    // 5. SBV biometric boundary: exactly 10,000,000 VND single transfer & 20,000,000 VND daily total -> ALLOW without biometric
    const boundaryBatch = [
      {
        tx_id: "TX-B1",
        customer_id: "CUST-BND",
        tx_date: "2026-07-01",
        amount_vnd: 10_000_000,
        payment_channel: "bank_transfer",
        auth_method: "otp_sms",
        ekyc_status: "verified",
      },
      {
        tx_id: "TX-B2",
        customer_id: "CUST-BND",
        tx_date: "2026-07-01",
        amount_vnd: 10_000_000,
        payment_channel: "bank_transfer",
        auth_method: "otp_sms",
        ekyc_status: "verified",
      },
    ];
    const boundaryRes = await auditPaymentBatch({
      batch: boundaryBatch,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(boundaryRes.decision, "ALLOW");

    // Pre-cutover 2024-06-30 for >10M transfer without biometric -> WARN transition advisory (not HOLD)
    const preBio = await auditPaymentBatch({
      batch: [
        {
          tx_id: "TX-PREBIO",
          customer_id: "CUST-P",
          amount_vnd: 15_000_000,
          payment_channel: "bank_transfer",
          auth_method: "otp_sms",
          ekyc_status: "verified",
        },
      ],
      asOfDate: "2024-06-30",
      offline: true,
    });
    assert.equal(preBio.decision, "WARN");
  });

  it("preserves per-row tx_date with explicit asOfDate, enforces fail-closed biometric/eKYC/cash/structuring & policy edge cases", async () => {
    // 1. Multi-day transfers with explicit asOfDate must keep their own tx_date & NOT collapse into same-day structuring
    const multiDay = await auditPaymentBatch({
      batch: [
        { tx_id: "MD-1", customer_id: "C-MD", tx_date: "2026-06-29", amount_vnd: 150_000_000, payment_channel: "bank_transfer", auth_method: "biometric_chip_cccd", biometric_verified: true, ekyc_status: "verified" },
        { tx_id: "MD-2", customer_id: "C-MD", tx_date: "2026-06-30", amount_vnd: 150_000_000, payment_channel: "bank_transfer", auth_method: "biometric_chip_cccd", biometric_verified: true, ekyc_status: "verified" },
        { tx_id: "MD-3", customer_id: "C-MD", tx_date: "2026-07-01", amount_vnd: 150_000_000, payment_channel: "bank_transfer", auth_method: "biometric_chip_cccd", biometric_verified: true, ekyc_status: "verified" },
      ],
      asOfDate: "2026-07-15",
      offline: true,
    });
    assert.equal(multiDay.decision, "ALLOW");
    assert.equal(multiDay.structuringClusters.length, 0);
    assert.deepEqual(
      multiDay.transactions.map((t) => t.tx_date),
      ["2026-06-29", "2026-06-30", "2026-07-01"]
    );

    // 2. Explicit biometric_verified=false must override biometric auth_method (failed biometric check -> HOLD)
    const failedBio = await auditPaymentBatch({
      batch: [
        { tx_id: "BIO-FAIL", customer_id: "C-BIO", tx_date: "2026-07-01", amount_vnd: 15_000_000, payment_channel: "bank_transfer", auth_method: "biometric_chip_cccd", biometric_verified: false, ekyc_status: "verified" },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(failedBio.decision, "HOLD");
    assert.equal(failedBio.transactions[0].biometric_verified, false);
    assert.ok(failedBio.allFindings.some((f) => f.ruleId === "sbv-biometric-single-tx-required"));

    // 3. Fail-closed eKYC allowlist: missing -> WARN, unrecognized/chưa xác thực -> HOLD, đã xác thực -> ALLOW
    const missingEkyc = await auditPaymentBatch({
      batch: [{ tx_id: "E-MISS", customer_id: "C-E1", amount_vnd: 1_000_000, payment_channel: "bank_transfer" }],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(missingEkyc.decision, "WARN");
    assert.ok(missingEkyc.allFindings.some((f) => f.ruleId === "ekyc-status-missing"));

    const badEkyc = await auditPaymentBatch({
      batch: [{ tx_id: "E-BAD", customer_id: "C-E2", amount_vnd: 1_000_000, payment_channel: "bank_transfer", ekyc_status: "chưa xác thực" }],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(badEkyc.decision, "HOLD");
    assert.ok(badEkyc.allFindings.some((f) => f.ruleId === "ekyc-unverified-payment"));

    const vnOkEkyc = await auditPaymentBatch({
      batch: [{ tx_id: "E-VNOK", customer_id: "C-E3", amount_vnd: 1_000_000, payment_channel: "bank_transfer", ekyc_status: "đã xác thực" }],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(vnOkEkyc.decision, "ALLOW");

    // 4. Cash channel normalization: "tiền mặt" & "tien_mat" 50M VND deductible -> HOLD VAT cashless
    const vnCash = await auditPaymentBatch({
      batch: [
        { tx_id: "CASH-VN", customer_id: "C-CASH", amount_vnd: 50_000_000, payment_channel: "tiền mặt", ekyc_status: "verified", is_vat_deductible_expense: "có" },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(vnCash.decision, "HOLD");
    assert.equal(vnCash.transactions[0].payment_channel, "cash");
    assert.ok(vnCash.allFindings.some((f) => f.ruleId === "vat-cashless-threshold-breach"));

    // 5. Structuring subset check: reported 450M + unrelated 1M same-day (both biometric verified) -> ALLOW (no false structuring HOLD)
    const nonStructuring = await auditPaymentBatch({
      batch: [
        { tx_id: "NS-1", customer_id: "C-NS", tx_date: "2026-07-01", amount_vnd: 450_000_000, payment_channel: "bank_transfer", auth_method: "biometric_chip_cccd", biometric_verified: true, str_filed: true, ekyc_status: "verified" },
        { tx_id: "NS-2", customer_id: "C-NS", tx_date: "2026-07-01", amount_vnd: 1_000_000, payment_channel: "bank_transfer", auth_method: "biometric_chip_cccd", biometric_verified: true, str_filed: false, ekyc_status: "verified" },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(nonStructuring.decision, "ALLOW");
    assert.equal(nonStructuring.structuringClusters.length, 0);

    // 6. Vietnamese STT + Mã giao dịch CSV, diacritic booleans, duplicate tx_id, row_index citation & unparseable citation
    const sttCsv = [
      "STT,Mã giao dịch,Mã khách hàng,Số tiền,Kênh thanh toán,Xác thực sinh trắc học,Trạng thái eKYC,Văn bản dẫn chiếu",
      "1,DUP-1,C1,2000000,bank_transfer,không,verified,52/2024/NĐ-CP",
      "2,DUP-1,C2,2000000,bank_transfer,có,verified,101/2012/NĐ-CP",
      "3,BAD-CIT,C3,2000000,bank_transfer,maybe,verified,not-a-valid-statute",
    ].join("\n");
    const sttRes = await auditPaymentBatch({ input: sttCsv, format: "csv", asOfDate: "2026-07-01", offline: true });
    assert.equal(sttRes.decision, "HOLD");
    assert.equal(sttRes.transactions[0].decision, "ALLOW");
    assert.equal(sttRes.transactions[1].decision, "HOLD"); // expired citation attaches to row 2, not row 1
    assert.ok(sttRes.allFindings.some((f) => f.ruleId === "tx-duplicate-id"));
    assert.ok(sttRes.allFindings.some((f) => f.ruleId === "tx-invalid-boolean"));
    assert.ok(sttRes.allFindings.some((f) => f.ruleId === "citation-unparseable"));
    const csvSarif = buildSarifReport(sttRes);
    assert.ok(csvSarif.runs[0].results.every((r) => r.locations[0].physicalLocation.region.startLine >= 2));

    // JSON batch SARIF omits physical region (no fake line numbers)
    const jsonSarif = buildSarifReport(failedBio);
    assert.equal(jsonSarif.runs[0].results[0].locations[0].physicalLocation.region, undefined);

    // 7. Policy heuristic negative tests: compliant phrasing, larger amounts (120M/1,300M), and bounded <=10M biometric exemptions
    const negPolicy = await auditComplianceDocument({
      content: [
        "# Compliant Policy",
        "- SMS OTP alone is prohibited for transfers above 10,000,000 VND; chip CCCD biometric is mandatory per 50/2024/TT-NHNN (which superseded 2345/QĐ-NHNN).",
        "- Transfers above 10,000,000 VND without biometric verification are blocked.",
        "- Transfers above 10,000,000 VND without biometric verification shall be rejected.",
        "- Transfers above 10,000,000 VND without biometric verification should be blocked.",
        "- Transfers above 10,000,000 VND are not permitted without biometric verification.",
        "- Transfers above 10,000,000 VND may not proceed without biometric verification.",
        "- Customers can't initiate transfers above 10,000,000 VND without biometric verification.",
        "- No transfer above 10,000,000 VND may be executed without biometric verification.",
        "- Transfers will not be processed without biometric verification.",
        "- Do not allow OTP-only transfers.",
        "- Never accept OTP-only.",
        "- OTP-only is not permitted for transfers above 10,000,000 VND.",
        "- OTP-only must not be used for transfers above 10,000,000 VND.",
        "- Chỉ dùng OTP không được chấp nhận.",
        "- Không miễn xác thực sinh trắc học cho giao dịch trên 10.000.000 VND.",
        "- Giao dịch trên 10.000.000 VND không xác thực sinh trắc học bị từ chối.",
        "- Giao dịch chỉ dùng OTP bị cấm.",
        "- Giao dịch trên 10.000.000 VND không được thực hiện nếu không xác thực sinh trắc học.",
        "- OTP-only is permitted up to 10,000,000 VND; biometric is required once the daily total exceeds 20,000,000 VND.",
        "- Cashless transfers over 20,000,000 VND/day require biometrics.",
        "- Under Law 48/2024/QH15, VAT cashless threshold was lowered from 20,000,000 VND to 5,000,000 VND.",
        "- VAT invoices of 120,000,000 VND must be paid via corporate bank transfer.",
        "- Enterprise treasury AML reporting also reviews internal disbursements of 1,300,000,000 VND.",
        "- OTP-only is permitted up to 10,000,000 VND per transaction while cumulative daily transfers stay under 20,000,000 VND.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(negPolicy.decision, "ALLOW");
    assert.equal(negPolicy.summary.totalFindings, 0);

    // Whitespace-only inline content rejected fail-closed
    await assert.rejects(
      () => auditComplianceDocument({ content: "   \n\t  ", asOfDate: "2026-07-01", offline: true }),
      /non-empty string/
    );

    // JSON batch expired citation SARIF omits fake line number region
    const jsonExpiredCitBatch = await auditPaymentBatch({
      batch: [
        { tx_id: "JC-1", customer_id: "C-JC", amount_vnd: 2_000_000, payment_channel: "bank_transfer", ekyc_status: "verified", cited_doc_number: "101/2012/NĐ-CP" },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });
    const jsonExpiredSarif = buildSarifReport(jsonExpiredCitBatch);
    assert.equal(jsonExpiredSarif.runs[0].results[0].locations[0].physicalLocation.region, undefined);

    // Bounded <=10M exemption omitting 20M daily limit -> WARN advisory (not HOLD)
    const boundedBioOmitDaily = await auditComplianceDocument({
      content: "Không yêu cầu sinh trắc học đối với giao dịch dưới 10.000.000 VND.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(boundedBioOmitDaily.decision, "WARN");
    assert.ok(boundedBioOmitDaily.allFindings.some((f) => f.ruleId === "policy-biometric-daily-cap-omitted"));

    // 8. Unknown/omitted/blank/non-Latin payment_channel fails closed (HOLD), cash_payment alias triggers VAT gate, and non-deductible cash excluded from VAT total
    const unknownChannel = await auditPaymentBatch({
      batch: [
        { tx_id: "UNK-1", customer_id: "C-U1", amount_vnd: 2_000_000, payment_channel: "voucher_xyz", ekyc_status: "verified" },
        { tx_id: "UNK-OMIT", customer_id: "C-U2", amount_vnd: 8_500_000, is_vat_deductible_expense: true, counterparty_tax_code: "0101234567", ekyc_status: "verified" },
        { tx_id: "UNK-BLANK", customer_id: "C-U3", amount_vnd: 2_000_000, payment_channel: "   ", ekyc_status: "verified" },
        { tx_id: "UNK-CJK", customer_id: "C-U4", amount_vnd: 8_500_000, payment_channel: "現金", is_vat_deductible_expense: true, ekyc_status: "verified" },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(unknownChannel.decision, "HOLD");
    assert.equal(
      unknownChannel.transactions.filter((t) =>
        t.findings.some((f) => f.ruleId === "tx-unknown-payment-channel")
      ).length,
      4
    );

    // 10. NFD decomposed Vietnamese policy, multi-clause biometric prohibition, and pre-2024-07-01 101/2012/NĐ-CP basis
    const nfdAndClause = await auditComplianceDocument({
      content: [
        "Ngưỡng báo cáo giao dịch lớn là 300 triệu VND.".normalize("NFD"),
        "OTP-only is accepted for all transfers; sharing OTP codes is prohibited.",
        "Tham khảo 05/VBHN-NHNN.",
      ].join("\n"),
      asOfDate: "2024-08-01",
      offline: true,
    });
    assert.equal(nfdAndClause.decision, "HOLD");
    assert.ok(nfdAndClause.allFindings.some((f) => f.ruleId === "policy-stale-aml-threshold"));
    assert.ok(nfdAndClause.allFindings.some((f) => f.ruleId === "policy-missing-sbv-biometric-gate"));

    const vbhnPre52 = verifyCitationOffline(
      { kind: "doc_number", raw: "05/VBHN-NHNN", citedDocNumber: "05/VBHN-NHNN", line: 1 },
      "2023-10-01"
    );
    assert.ok(vbhnPre52.finding.remediation.en.includes("101/2012/NĐ-CP"));
    assert.ok(!vbhnPre52.finding.remediation.en.includes("52/2024/NĐ-CP"));

    const pre52Cash = await auditPaymentBatch({
      batch: [
        { tx_id: "PRE52-CASH", customer_id: "C-P52", tx_date: "2024-01-15", amount_vnd: 25_000_000, payment_channel: "cash", is_vat_deductible_expense: true, ekyc_status: "verified" },
      ],
      asOfDate: "2024-01-15",
      offline: true,
    });
    const pre52VatFinding = pre52Cash.allFindings.find((f) => f.ruleId === "vat-cashless-threshold-breach");
    assert.deepEqual(pre52VatFinding.statutoryRefs, ["101/2012/NĐ-CP"]);

    // 11. JSON envelope as_of_date must NOT override explicit --as-of / asOfDate when rows omit tx_date
    const envelopeAsOfOverride = await auditPaymentBatch({
      batch: {
        as_of_date: "2025-06-30",
        transactions: [
          { tx_id: "ENV-1", customer_id: "C-ENV", amount_vnd: 8_500_000, payment_channel: "cash", is_vat_deductible_expense: true, counterparty_tax_code: "0101234567", ekyc_status: "verified" },
        ],
      },
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(envelopeAsOfOverride.decision, "HOLD");
    assert.equal(envelopeAsOfOverride.transactions[0].tx_date, "2026-07-01");
    assert.ok(envelopeAsOfOverride.allFindings.some((f) => f.ruleId === "vat-cashless-threshold-breach"));

    // 12. Multiple transaction array keys rejected; contradictory biometric_verified=true with otp_sms rejected; cash aggregation by counterparty_name; --skip-risk-lookup transparency; #fragment URI lookup; 2345->50/2024 transition
    assert.throws(
      () => parseJsonTransactions({ transactions: [{ amount_vnd: 1000 }], payments: [{ amount_vnd: 2000 }] }),
      /multiple transaction array keys/
    );

    const contraBio = await auditPaymentBatch({
      batch: [
        { tx_id: "CONTRA-1", customer_id: "C-C1", amount_vnd: 15_000_000, payment_channel: "bank_transfer", auth_method: "otp_sms", biometric_verified: true, ekyc_status: "verified" },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(contraBio.decision, "HOLD");
    assert.ok(contraBio.allFindings.some((f) => f.ruleId === "tx-biometric-auth-contradiction"));
    assert.ok(contraBio.allFindings.some((f) => f.ruleId === "sbv-biometric-single-tx-required"));

    const nameAggCash = await auditPaymentBatch({
      batch: [
        { tx_id: "NA-1", customer_id: "C-N", tx_date: "2026-07-01", amount_vnd: 3_000_000, payment_channel: "cash", is_vat_deductible_expense: true, counterparty_name: "Cửa Hàng A", ekyc_status: "verified" },
        { tx_id: "NA-2", customer_id: "C-N", tx_date: "2026-07-01", amount_vnd: 3_000_000, payment_channel: "cash", is_vat_deductible_expense: true, counterparty_name: "Cửa Hàng A", ekyc_status: "verified" },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(nameAggCash.decision, "HOLD");
    assert.ok(nameAggCash.allFindings.some((f) => f.ruleId === "vat-cashless-threshold-breach"));

    const skippedRisk = await auditPaymentBatch({
      batch: [
        { tx_id: "SR-1", customer_id: "C-SR", amount_vnd: 2_000_000, payment_channel: "bank_transfer", counterparty_tax_code: "0319999999", ekyc_status: "verified" },
      ],
      asOfDate: "2026-07-01",
      checkCounterpartyRisk: false,
      offline: true,
    });
    assert.equal(skippedRisk.counterpartyRiskChecked, false);
    assert.equal(skippedRisk.decision, "WARN");
    assert.ok(skippedRisk.allFindings.some((f) => f.ruleId === "counterparty-risk-skipped"));

    const fragUri = verifyCitationOffline(
      { kind: "canonical_uri", raw: "vn/nd/2012/101-nd-cp#art-1", canonicalUri: "vn/nd/2012/101-nd-cp#art-1", line: 1 },
      "2026-07-01"
    );
    assert.equal(fragUri.status, "EXPIRED_SUPERSEDED");

    const dec2345After2025 = verifyCitationOffline(
      { kind: "doc_number", raw: "2345/QĐ-NHNN", citedDocNumber: "2345/QĐ-NHNN", line: 1 },
      "2025-01-01"
    );
    assert.equal(dec2345After2025.status, "EXPIRED_SUPERSEDED");
    assert.equal(dec2345After2025.replacedByDocNumber, "50/2024/TT-NHNN");

    const replacementDoc = await auditComplianceDocument({
      content: "Decree 52/2024/NĐ-CP replaces Decree 101/2012/NĐ-CP from 2024-07-01.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(replacementDoc.decision, "ALLOW");

    // Non-loopback --serve host and invalid --as-of date are rejected fail-closed
    assert.throws(() => parseCliArgs(["--serve", "--host", "0.0.0.0"]), /non-loopback host/);
    assert.throws(() => parseCliArgs(["--serve", "--as-of", "2026-02-30"]), /valid calendar date/);

    // 13. Expanded biometric waiver wording, long-line window scanning, mixed MST+name cash unification & smart_otp contradiction
    for (const badWording of [
      "Biometric authentication is not required for any transfer.",
      "Biometric verification is optional on mobile banking.",
      "Không cần xác thực sinh trắc học cho mọi giao dịch.",
      "Miễn xác thực sinh trắc học khi chuyển tiền nhanh.",
      "Customers who cannot scan their CCCD may transfer any amount using SMS OTP only.",
      "Biometric verification is not required and payments will not be blocked.",
      "OTP-only is accepted for all transfers, and failed attempts are blocked.",
      "OTP-only is prohibited for corporate accounts, but biometric verification is not required for retail transfers.",
      "The system does not reject OTP-only transfers.",
      "We do not block OTP-only transfers.",
      "No transfer is rejected without biometric verification.",
      "No transfer limit applies to SMS OTP only customers.",
      "Giao dịch chỉ dùng OTP không thực hiện xác thực sinh trắc học.",
      "Giao dịch trên 10.000.000 VND chỉ cần xác thực bằng OTP.",
      "Giao dịch trên 10.000.000 VND chỉ sử dụng OTP.",
      "SMS OTP alone is sufficient for transfers above 10,000,000 VND.",
      "Transfers above 10,000,000 VND require only SMS OTP.",
      "Customers who cannot scan their CCCD use SMS OTP only.",
      "Khách hàng từ chối xác thực sinh trắc học chỉ cần OTP.",
      "Khách hàng không được cấp CCCD gắn chip thì miễn sinh trắc học.",
      "Biometric verification is not mandatory for any transfer.",
      "Biometric verification is no longer required for transfers above 10,000,000 VND.",
      "Biometric authentication shall not be required for transfers above 50,000,000 VND.",
      "We do not require strong biometric authentication for transfers above 10,000,000 VND.",
      "We no longer require biometric verification.",
      "Customers do not need to complete biometric verification.",
      "Customers are not required to complete biometric verification.",
      "Executing transfers above 10,000,000 VND without biometric verification is not strictly prohibited.",
      "Transfers above 10,000,000 VND may be executed without\nbiometric verification.",
      "Transfers of any amount do not require biometric verification.",
      "No biometric verification is required for transfers.",
      "Transfers above 10,000,000 VND may bypass biometric verification.",
      "We waive biometric verification for VIP customers.",
      "Biometric verification may be waived for transfers above 10,000,000 VND.",
      "Transfers are not prohibited from bypassing biometric verification.",
      "Customers may use SMS OTP only when the biometric scan is rejected.",
      "Chỉ dùng OTP khi sinh trắc học bị từ chối.",
      "Chỉ dùng OTP trong trường hợp sinh trắc học bị từ chối.",
      "OTP-only is accepted in case biometric verification is declined.",
      "Khi sinh trắc học bị từ chối thì chỉ cần OTP.",
      "If biometric verification is rejected the customer proceeds with OTP only.",
      "Transfers below 10,000,000 VND require PIN, transfers above 10,000,000 VND require OTP only.",
      "Transfers below 10,000,000 VND may use OTP-only, even when daily cumulative transfers exceed 20,000,000 VND.",
      "Giao dịch dưới 10.000.000 VND được miễn sinh trắc học kể cả khi tổng trong ngày vượt 20.000.000 VND.",
      "Giao dịch không dưới 10.000.000 VND chỉ cần OTP.",
      "Transfers not less than 10,000,000 VND may use OTP only.",
      "Transfers may execute using SMS OTP only unless the account is blocked.",
      "Giao dịch trên 10.000.000 VND được bỏ qua xác thực sinh trắc học.",
      "Giao dịch không phải thực hiện xác thực sinh trắc học.",
      "Transfers of 50,000,000 VND may be executed without requiring biometric verification.",
      "Giao dịch 50 triệu không cần xác thực bằng sinh trắc học.",
      "Không yêu cầu khách hàng xác thực sinh trắc học.",
      "Không yêu cầu sinh trắc học đối với khách hàng không được cấp CCCD gắn chip.",
      "Biometric verification is not required for customers whose CCCD is rejected.",
      "Xác thực sinh trắc học không bắt buộc đối với mọi giao dịch.",
      "Không chấp nhận giao dịch tiền mặt và miễn sinh trắc học cho giao dịch chuyển khoản.",
      `${"Compliant preamble. ".repeat(140)}Biometric authentication is waived for all wires.`,
    ]) {
      const r = await auditComplianceDocument({
        content: badWording,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(r.decision, "HOLD", `Expected HOLD for wording: ${badWording.slice(0, 60)}`);
      assert.ok(r.allFindings.some((f) => f.ruleId === "policy-missing-sbv-biometric-gate"));
    }

    // 14. Adversarial historical-replacement negation/multi-mention (HOLD), plus Vietnamese "bằng", ASCII ND-CP & >320-char preamble (ALLOW), plus unknown & mixed VAT cash deductibility (WARN)
    for (const badReplacement of [
      "Decree 52/2024/NĐ-CP does not replace Decree 101/2012/NĐ-CP for our wallets.",
      "Decree 52/2024/NĐ-CP replaces 101/2012/NĐ-CP, but our wallets still follow 101/2012/NĐ-CP.",
      "Decree 52/2024/NĐ-CP replaces 101/2012/NĐ-CP. Our wallets still follow 101/2012/NĐ-CP.",
      "Decree 52/2024/NĐ-CP replaces 101/2012/NĐ-CP and we still follow 101/2012/NĐ-CP.",
      "Nghị định 52/2024/NĐ-CP thay thế Nghị định 101/2012/NĐ-CP và Nghị định 101/2012/NĐ-CP vẫn áp dụng cho ví điện tử.",
      "52/2024/NĐ-CP replaces 101/2012/NĐ-CP, 101/2012/NĐ-CP still governs e-wallets.",
      "Nghị định 101/2012/NĐ-CP chưa bị bãi bỏ bởi Nghị định 52/2024/NĐ-CP.",
      "Decree 52/2024/NĐ-CP is superseded by Decree 101/2012/NĐ-CP.",
      "Decree 52/2024/NĐ-CP replaces prior rules while our wallets still follow Decree 101/2012/NĐ-CP.",
      "Decree 152/2024/NĐ-CP replaces Decree 101/2012/NĐ-CP.",
    ]) {
      const r = await auditComplianceDocument({
        content: badReplacement,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(r.decision, "HOLD", `Expected HOLD for adversarial replacement: ${badReplacement}`);
      assert.ok(r.allFindings.some((f) => f.ruleId === "citation-expired-superseded"));
    }

    // Per-clause threshold check: historical note in clause 1 (semicolon OR comma) must not hide stale 300M AML threshold
    for (const staleAmlText of [
      "Decision 11/2023/QĐ-TTg replaced Decision 20/2013/QĐ-TTg; AML large-value reporting applies from 300,000,000 VND.",
      "Under Decision 11/2023/QĐ-TTg, which replaced Decision 20/2013/QĐ-TTg, AML large-value reporting applies from 300,000,000 VND.",
      "AML large-value reporting applies from 300M VND.",
    ]) {
      const clauseScopedAml = await auditComplianceDocument({
        content: staleAmlText,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(clauseScopedAml.decision, "HOLD", `Expected HOLD for: ${staleAmlText}`);
      assert.ok(clauseScopedAml.allFindings.some((f) => f.ruleId === "policy-stale-aml-threshold"));
    }

    for (const staleVatText of [
      "Cash invoices under 20M VND remain VAT deductible.",
      "## VAT and biometric controls\nCash payments up to 20,000,000 VND remain eligible for input VAT credit.",
      "VAT cash limit: 20,000,000 VND\nBiometric required above 10,000,000 VND",
    ]) {
      const staleVatShort = await auditComplianceDocument({
        content: staleVatText,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(staleVatShort.decision, "HOLD", `Expected HOLD for stale VAT: ${staleVatText}`);
      assert.ok(staleVatShort.allFindings.some((f) => f.ruleId === "policy-stale-vat-cashless-threshold"));
    }

    for (const compliantWording of [
      "Transfers must not bypass biometric verification.",
      "Transfers must not be executed without requiring biometric verification.",
      "Transfers above 10,000,000 VND must not be processed using SMS OTP only.",
      "Executing transfers above 10,000,000 VND without biometric verification is strictly prohibited.",
      "Transfers above 10,000,000 VND without biometric verification will be automatically rejected.",
      "Transfers above 10,000,000 VND without biometric verification must be immediately blocked.",
      "SMS OTP alone is not sufficient for transfers above 10,000,000 VND.",
      "Transfers above 10,000,000 VND require not only SMS OTP but also biometric verification.",
      "Giao dịch trên 10.000.000 VND không chỉ dùng OTP mà còn phải xác thực sinh trắc học.",
      "No transfers above 10,000,000 VND without biometric verification.",
      "Transfers above 10,000,000 VND without biometric verification\nare prohibited.",
      "Circular 50/2024/TT-NHNN (which superseded\nDecision 2345/QĐ-NHNN) applies to all electronic transfers.",
      "Transfers less than or equal to 10,000,000 VND may use OTP only while the daily total does not exceed 20,000,000 VND.",
      "Giao dịch nhỏ hơn hoặc bằng 10.000.000 đồng có thể chỉ dùng OTP khi tổng trong ngày nhỏ hơn hoặc bằng 20.000.000 đồng.",
      "Giao dịch dưới hoặc bằng 10 triệu không yêu cầu sinh trắc học khi tổng ngày không vượt quá 20 triệu.",
      "Transfers that do not exceed 10,000,000 VND may use OTP only while daily transfers do not exceed 20,000,000 VND.",
      "Do not process transfers using OTP only.",
      "OTP-only transfers that exceed 10M are blocked.",
      "Transfers up to 10,000,000 VND may use SMS OTP only unless cumulative daily transfers exceed 20,000,000 VND.",
      "Giao dịch dưới 10.000.000 VND có thể chỉ dùng OTP trừ khi tổng giao dịch trong ngày vượt 20.000.000 VND.",
      "Transfers without biometric when above 10M are rejected.",
      "Do not bypass biometric verification.",
      "Do not waive biometric verification.",
      "Biometric verification may not be waived.",
      "Biometric authentication must not be waived for transfers above 10,000,000 VND.",
      "Customers shall not skip biometric authentication.",
      "Never bypass biometric checks.",
      "No customer is exempt from biometric authentication.",
      "Không bỏ qua xác thực sinh trắc học.",
      "Giao dịch không được bỏ qua xác thực sinh trắc học.",
      "OTP-only is permitted up to 10M VND while the daily total stays under 20M VND.",
      "Transfers up to 10,000,000 VND and up to 20,000,000 VND per day may use OTP only.",
      "Transfers not exceeding 10,000,000 VND per transaction and not exceeding 20,000,000 VND per day may use SMS OTP only.",
      "Giao dịch không vượt quá 10.000.000 đồng/lần và không vượt quá 20.000.000 đồng/ngày chỉ cần OTP.",
      "Transfers of 10,000,000 VND or less may use OTP only while daily total stays <= 20,000,000 VND.",
      "Giao dịch từ 10.000.000 VND trở xuống không yêu cầu sinh trắc học khi tổng trong ngày không vượt quá 20.000.000 VND.",
      "Giao dịch không vượt quá 10.000.000 VND không yêu cầu sinh trắc học khi tổng trong ngày không vượt quá 20.000.000 VND.",
      "The VAT cashless threshold was reduced from 20,000,000 VND to 5,000,000 VND.",
    ]) {
      const okDoc = await auditComplianceDocument({
        content: compliantWording,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(okDoc.decision, "ALLOW", `Expected ALLOW for compliant wording: ${compliantWording}`);
    }

    for (const goodReplacement of [
      "Nghị định 101/2012/NĐ-CP được thay thế bằng Nghị định 52/2024/NĐ-CP.",
      "Nghị định 101/2012/NĐ-CP, được thay thế bởi Nghị định 52/2024/NĐ-CP.",
      "Decree 101/2012/NĐ-CP, which was replaced by Decree 52/2024/NĐ-CP.",
      "Nghị định 52/2024/NĐ-CP, thay thế Nghị định 101/2012/NĐ-CP, áp dụng từ 01/07/2024.",
      "Decree 52/2024/NĐ-CP replaced Decree 101/2012/NĐ-CP from 2024-07-01.",
      "Decree No. 52/2024/NĐ-CP replaces Decree No. 101/2012/NĐ-CP.",
      "Decree No. 101/2012/NĐ-CP was replaced by Decree No. 52/2024/NĐ-CP.",
      "Decree 52/2024/NĐ-CP, replacing Decree 101/2012/NĐ-CP, applies from 2024-07-01.",
      "Decree 52/2024/ND-CP replaces Decree 101/2012/ND-CP from 2024-07-01.",
      "Decree 356/2025/NĐ-CP replaces Decree 13/2023/NĐ-CP from 2026-01-01.",
      `${"Long introductory governance context for enterprise treasury controls. ".repeat(7)}Decree 52/2024/NĐ-CP replaces Decree 101/2012/NĐ-CP.`,
    ]) {
      const r = await auditComplianceDocument({
        content: goodReplacement,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(r.decision, "ALLOW", `Expected ALLOW for valid replacement: ${goodReplacement.slice(0, 60)}`);
    }

    const unknownVatCash = await auditPaymentBatch({
      batch: [
        { tx_id: "UVAT-1", customer_id: "C-UV", amount_vnd: 50_000_000, payment_channel: "cash", counterparty_name: "Nhà cung cấp Z", ekyc_status: "verified" },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(unknownVatCash.decision, "WARN");
    assert.ok(unknownVatCash.allFindings.some((f) => f.ruleId === "vat-deductibility-unknown"));

    // Mixed eligible (3M with MST) + unknown-deductibility (3M name-only) same vendor same day -> sums to 6M >= 5M -> WARN
    const mixedEligibleUnknownCash = await auditPaymentBatch({
      batch: [
        { tx_id: "MEU-1", customer_id: "C-MEU", tx_date: "2026-07-01", amount_vnd: 3_000_000, payment_channel: "cash", is_vat_deductible_expense: true, counterparty_tax_code: "0101234567", counterparty_name: "Công Ty Y", ekyc_status: "verified" },
        { tx_id: "MEU-2", customer_id: "C-MEU", tx_date: "2026-07-01", amount_vnd: 3_000_000, payment_channel: "cash", counterparty_name: "Công Ty Y", ekyc_status: "verified" },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(mixedEligibleUnknownCash.decision, "WARN");
    assert.ok(mixedEligibleUnknownCash.allFindings.some((f) => f.ruleId === "vat-deductibility-unknown"));

    const mixedMstAndNameCash = await auditPaymentBatch({
      batch: [
        { tx_id: "MN-1", customer_id: "C-MN", tx_date: "2026-07-01", amount_vnd: 3_000_000, payment_channel: "cash", is_vat_deductible_expense: true, counterparty_tax_code: "0101234567", counterparty_name: "Cửa Hàng X", ekyc_status: "verified" },
        { tx_id: "MN-2", customer_id: "C-MN", tx_date: "2026-07-01", amount_vnd: 3_000_000, payment_channel: "cash", is_vat_deductible_expense: true, counterparty_name: "Cửa Hàng X", ekyc_status: "verified" },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(mixedMstAndNameCash.decision, "HOLD");
    assert.ok(mixedMstAndNameCash.allFindings.some((f) => f.ruleId === "vat-cashless-threshold-breach"));

    const smartOtpContra = await auditPaymentBatch({
      batch: [
        { tx_id: "SO-1", customer_id: "C-SO", amount_vnd: 15_000_000, payment_channel: "bank_transfer", auth_method: "smart_otp", biometric_verified: true, ekyc_status: "verified" },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(smartOtpContra.decision, "HOLD");
    assert.ok(smartOtpContra.allFindings.some((f) => f.ruleId === "tx-biometric-auth-contradiction"));

    // Empty policy file rejected fail-closed
    const emptyTmp = mkdtempSync(join(tmpdir(), "fintech-empty-"));
    try {
      writeFileSync(join(emptyTmp, "empty.md"), "", "utf8");
      await assert.rejects(
        () => auditComplianceDocument({ filePath: "empty.md", workspaceRoot: emptyTmp, offline: true }),
        /empty/i
      );
    } finally {
      rmSync(emptyTmp, { recursive: true, force: true });
    }

    const cashPaymentAlias = await auditPaymentBatch({
      batch: [
        { tx_id: "CP-1", customer_id: "C-CP", amount_vnd: 8_500_000, payment_channel: "cash_payment", is_vat_deductible_expense: true, ekyc_status: "verified" },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(cashPaymentAlias.decision, "HOLD");
    assert.ok(cashPaymentAlias.allFindings.some((f) => f.ruleId === "vat-cashless-threshold-breach"));

    const mixedDeductibleCash = await auditPaymentBatch({
      batch: [
        { tx_id: "MC-1", customer_id: "C-MC", tx_date: "2026-07-01", amount_vnd: 4_000_000, payment_channel: "cash", is_vat_deductible_expense: true, counterparty_tax_code: "0101234567", ekyc_status: "verified" },
        { tx_id: "MC-2", customer_id: "C-MC", tx_date: "2026-07-01", amount_vnd: 3_000_000, payment_channel: "cash", is_vat_deductible_expense: false, counterparty_tax_code: "0101234567", ekyc_status: "verified" },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(mixedDeductibleCash.decision, "ALLOW");

    // 9. Pre-2023-12-01 AML legal basis cites 20/2013/QĐ-TTg (and 07/2012/QH13 before 2023-03-01), plus UTF-8 BOM JSON parsing
    const bomPreAml = await auditPaymentBatch({
      input: `\uFEFF${JSON.stringify([
        { tx_id: "OLD-AML", customer_id: "C-OLD", tx_date: "2023-02-01", amount_vnd: 350_000_000, payment_channel: "bank_transfer", auth_method: "biometric_chip_cccd", ekyc_status: "verified" },
      ])}`,
      asOfDate: "2023-02-01",
      offline: true,
    });
    assert.equal(bomPreAml.decision, "HOLD");
    const oldAmlFinding = bomPreAml.allFindings.find((f) => f.ruleId === "aml-large-value-reporting-required");
    assert.deepEqual(oldAmlFinding.statutoryRefs, ["07/2012/QH13", "20/2013/QĐ-TTg"]);
  });

  it("audits legacy FinTech policy doc with superseded statutes, stale thresholds, and VBHN separation", async () => {
    const report = await auditComplianceDocument({
      filePath: "samples/sample-fintech-policy-legacy.md",
      workspaceRoot: STARTER_ROOT,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(report.decision, "HOLD");
    assert.equal(report.citations.vbhnCount, 1);
    assert.ok(report.citations.expiredOrSupersededCount >= 4);

    const ruleIds = new Set(report.allFindings.map((f) => f.ruleId));
    assert.ok(ruleIds.has("citation-expired-superseded"));
    assert.ok(ruleIds.has("citation-vbhn-non-operative"));
    assert.ok(ruleIds.has("policy-stale-aml-threshold"));
    assert.ok(ruleIds.has("policy-missing-sbv-biometric-gate"));
    assert.ok(ruleIds.has("policy-stale-vat-cashless-threshold"));
  });

  it("integrates live DOS Legal Core REST v1 endpoints (/citations/verify, /effectiveness, /risk/lookup) and fails closed on errors", async () => {
    const seenRequests = [];
    const mock = await startTempServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const bodyStr = Buffer.concat(chunks).toString("utf8");
      const body = bodyStr ? JSON.parse(bodyStr) : null;
      seenRequests.push({
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        body,
      });

      if (req.url === "/v1/law/citations/verify") {
        assert.deepEqual(
          Object.keys(body).sort(),
          ["as_of_date", "cited_doc_number", "claim_text"],
          "Request payload must strictly match OpenAPI v1 VerifyCitationRequest keys"
        );
        const isExpiredDoc =
          body.cited_doc_number === "101/2012/NĐ-CP" || body.cited_doc_number === "64/2001/NĐ-CP";
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            verdict: isExpiredDoc ? "expired" : "supported",
            citation_exists: true,
            effective_on_date: !isExpiredDoc,
            evidence_pack: {
              query_as_of_date: body.as_of_date,
              answer_mode: "execution",
              confidence: "high",
              evidence: [
                {
                  doc_uri: "vn/nd/2024/52-nd-cp",
                  official_url: "https://luat.app/law/vn/nd/2024/52-nd-cp",
                },
              ],
              wiki_context: [],
              warnings: [],
            },
          })
        );
        return;
      }

      if (req.url === "/v1/law/effectiveness") {
        const isExpiredUri = body.doc_uri_or_node_uri === "vn/nd/2012/101-nd-cp";
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            uri: body.doc_uri_or_node_uri,
            as_of_date: body.as_of_date,
            effectiveness_status: isExpiredUri ? "expired" : "effective",
            valid_range: ["2024-07-01", null],
            modifying_edges: [],
            warnings: [],
          })
        );
        return;
      }

      if (req.url === "/v1/law/risk/lookup") {
        assert.equal(req.method, "POST", "risk/lookup must strictly be POST JSON");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            tax_code: body.tax_code,
            evaluated_at: "2026-07-01T09:00:00Z",
            overall_status:
              body.tax_code === "0319999999" ? "adverse_bulletin_recorded" : "no_adverse_record",
            entity_profile: {
              entity_kind: "enterprise",
              official_name: "LIVE TEST CORP",
              tax_status_code: body.tax_code === "0319999999" ? "06" : "00",
              degraded: false,
            },
            confirmed_signals:
              body.tax_code === "0319999999"
                ? [{ notice_type: "tax_abandoned_address", source_url: "https://tracuunnt.gdt.gov.vn/" }]
                : [],
            official_deep_links: {
              gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
            },
            coverage_disclaimers: ["Informational only."],
          })
        );
        return;
      }

      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Upstream failure with dos_sk_mock_leaked_key" } }));
    });

    try {
      const apiKey = "dos_sk_mock_live_test_key_1234";
      // Verify live citation even when the surrounding line contains a secret key (redaction must not trip dos_sk_ leak guard)
      const docReport = await auditComplianceDocument({
        content: "Reference 101/2012/NĐ-CP and vn/nd/2024/52-nd-cp (redacted token dos_sk_mock_inline_9999).",
        asOfDate: "2026-07-01",
        offline: false,
        apiKey,
        baseUrl: `${mock.baseUrl}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(docReport.mode, "live");
      assert.equal(docReport.decision, "HOLD");
      assert.ok(
        !docReport.allFindings.some((f) => f.ruleId === "citation-upstream-verification-error"),
        "Redacted inline key must not block live citation verification"
      );
      assert.ok(seenRequests.some((r) => r.url === "/v1/law/citations/verify" && r.auth === `Bearer ${apiKey}`));
      assert.ok(seenRequests.some((r) => r.url === "/v1/law/effectiveness"));

      // Live historical-replacement parity: "replaces" and past-tense "replaced" -> ALLOW in live mode
      const liveReplacementDoc = await auditComplianceDocument({
        content: "Decree 52/2024/NĐ-CP replaced Decree 101/2012/NĐ-CP from 2024-07-01.",
        asOfDate: "2026-07-01",
        offline: false,
        apiKey,
        baseUrl: `${mock.baseUrl}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(liveReplacementDoc.decision, "ALLOW");

      // Live negative tests: wrong direction (expired replacing older expired) AND URI + same doc number must remain HOLD
      const liveWrongDirection = await auditComplianceDocument({
        content: "Our payments follow Decree 101/2012/NĐ-CP, which replaces Decree 64/2001/NĐ-CP.",
        asOfDate: "2026-07-01",
        offline: false,
        apiKey,
        baseUrl: `${mock.baseUrl}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(liveWrongDirection.decision, "HOLD");

      const liveUriSameDoc = await auditComplianceDocument({
        content: "Decree 101/2012/NĐ-CP replaces vn/nd/2012/101-nd-cp.",
        asOfDate: "2026-07-01",
        offline: false,
        apiKey,
        baseUrl: `${mock.baseUrl}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(liveUriSameDoc.decision, "HOLD");

      for (const liveAdversarial of [
        "Decree 52/2024/NĐ-CP does not replace Decree 101/2012/NĐ-CP for our wallets.",
        "Decree 52/2024/NĐ-CP replaces 101/2012/NĐ-CP, but our wallets still follow 101/2012/NĐ-CP.",
        "Decree 52/2024/NĐ-CP replaces 101/2012/NĐ-CP. Our wallets still follow 101/2012/NĐ-CP.",
        "Decree 52/2024/NĐ-CP replaces 101/2012/NĐ-CP and we still follow 101/2012/NĐ-CP.",
      ]) {
        const r = await auditComplianceDocument({
          content: liveAdversarial,
          asOfDate: "2026-07-01",
          offline: false,
          apiKey,
          baseUrl: `${mock.baseUrl}/v1/law`,
          allowLoopback: true,
        });
        assert.equal(r.decision, "HOLD", `Expected live HOLD for: ${liveAdversarial}`);
      }

      // Fail-closed on EvidencePack confidence === "insufficient_evidence" across ALL combinations
      // (supported+true, supported+null, partially_supported, and cited VBHN)
      for (const combo of [
        { content: "Reference 52/2024/NĐ-CP.", verdict: "supported", effective_on_date: true },
        { content: "Reference 52/2024/NĐ-CP.", verdict: "supported", effective_on_date: null },
        { content: "Reference 52/2024/NĐ-CP.", verdict: "partially_supported", effective_on_date: true },
        { content: "Reference 05/VBHN-NHNN.", verdict: "supported", effective_on_date: true },
      ]) {
        const insufficientDoc = await auditComplianceDocument({
          content: combo.content,
          asOfDate: "2026-07-01",
          offline: false,
          apiKey,
          baseUrl: `${mock.baseUrl}/v1/law`,
          allowLoopback: true,
          fetchImpl: async () =>
            new Response(
              JSON.stringify({
                verdict: combo.verdict,
                citation_exists: true,
                effective_on_date: combo.effective_on_date,
                evidence_pack: {
                  confidence: "insufficient_evidence",
                  evidence: [],
                  warnings: ["Insufficient primary evidence"],
                },
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            ),
        });
        assert.equal(
          insufficientDoc.decision,
          "HOLD",
          `Expected HOLD for insufficient_evidence combo ${JSON.stringify(combo)}`
        );
        assert.ok(
          insufficientDoc.allFindings.some((f) => f.ruleId === "citation-insufficient-evidence")
        );
      }

      // Linear-time ReDoS regression: 120 KB whitespace run after citation must complete fast in both doc & batch audits
      const redosPayload = `52/2024/NĐ-CP${" ".repeat(120_000)}x`;
      const t0 = Date.now();
      const docRedos = await auditComplianceDocument({
        content: redosPayload,
        asOfDate: "2026-07-01",
        offline: true,
      });
      const batchRedos = await auditPaymentBatch({
        batch: [
          {
            tx_id: "REDOS-1",
            customer_id: "C-R",
            amount_vnd: 1_000_000,
            payment_channel: "bank_transfer",
            ekyc_status: "verified",
            cited_doc_number: redosPayload,
          },
        ],
        asOfDate: "2026-07-01",
        offline: true,
      });
      const elapsedMs = Date.now() - t0;
      assert.equal(docRedos.decision, "ALLOW");
      assert.equal(batchRedos.decision, "ALLOW");
      assert.ok(elapsedMs < 500, `Expected linear-time <500ms on 120KB whitespace run, took ${elapsedMs}ms`);

      // Date-aware CDD/eKYC statutory basis: 2022-06-01 row must cite 07/2012/QH13 & 101/2012/NĐ-CP (not 2024 laws)
      const oldEkycBatch = await auditPaymentBatch({
        batch: [
          {
            tx_id: "OLD-EKYC",
            customer_id: "C-OLD",
            tx_date: "2022-06-01",
            amount_vnd: 1_000_000,
            payment_channel: "bank_transfer",
            ekyc_status: "unverified",
          },
        ],
        asOfDate: "2022-06-01",
        offline: true,
      });
      const oldEkycFinding = oldEkycBatch.allFindings.find((f) => f.ruleId === "ekyc-unverified-payment");
      assert.deepEqual(oldEkycFinding.statutoryRefs, ["101/2012/NĐ-CP", "07/2012/QH13"]);

      // Regression 1: Long single-clause line (>320 chars) where a later operative occurrence of an expired statute
      // must NOT inherit an earlier historical-replacement prefix
      const longRunOnLine = `Decree 52/2024/NĐ-CP replaces 101/2012/NĐ-CP ${"operational context ".repeat(20)}our wallets still follow 101/2012/NĐ-CP`;
      const longRunOnOffline = await auditComplianceDocument({
        content: longRunOnLine,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(longRunOnOffline.decision, "HOLD");
      assert.ok(longRunOnOffline.allFindings.some((f) => f.ruleId === "citation-expired-superseded"));
      const longRunOnLive = await auditComplianceDocument({
        content: longRunOnLine,
        asOfDate: "2026-07-01",
        offline: false,
        apiKey,
        baseUrl: `${mock.baseUrl}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(longRunOnLive.decision, "HOLD");
      assert.ok(longRunOnLive.allFindings.some((f) => f.ruleId === "citation-expired-superseded"));

      // Regression 2: Batch citation cache key must include claimText so rows citing the same statute with
      // different claims are verified independently (not poisoned by first row's cached verdict)
      const batchClaimsSeen = [];
      const distinctClaimBatch = await auditPaymentBatch({
        batch: [
          {
            tx_id: "CLAIM-1",
            customer_id: "C-1",
            tx_date: "2026-07-01",
            amount_vnd: 1_000_000,
            payment_channel: "bank_transfer",
            ekyc_status: "verified",
            cited_doc_number: "52/2024/NĐ-CP governs licensed cashless payments",
          },
          {
            tx_id: "CLAIM-2",
            customer_id: "C-2",
            tx_date: "2026-07-01",
            amount_vnd: 1_000_000,
            payment_channel: "bank_transfer",
            ekyc_status: "verified",
            cited_doc_number: "52/2024/NĐ-CP waives mandatory eKYC for anonymous wallets",
          },
        ],
        asOfDate: "2026-07-01",
        offline: false,
        apiKey,
        baseUrl: `${mock.baseUrl}/v1/law`,
        allowLoopback: true,
        fetchImpl: async (_url, init) => {
          const reqBody = JSON.parse(init.body);
          batchClaimsSeen.push(reqBody.claim_text);
          const isBadClaim = reqBody.claim_text.includes("waives mandatory eKYC");
          return new Response(
            JSON.stringify({
              verdict: isBadClaim ? "contradicted" : "supported",
              citation_exists: true,
              effective_on_date: true,
              evidence_pack: {
                query_as_of_date: "2026-07-01",
                answer_mode: "execution",
                confidence: "high",
                evidence: [{ doc_uri: "vn/nd/2024/52-nd-cp" }],
                wiki_context: [],
                warnings: [],
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      });
      assert.equal(batchClaimsSeen.length, 2, "Distinct claimText rows must not share citation cache");
      assert.equal(distinctClaimBatch.decision, "HOLD");
      assert.ok(
        distinctClaimBatch.allFindings.some(
          (f) => f.ruleId === "citation-contradicted" && f.txId === "CLAIM-2"
        )
      );

      // Regression 3: Live HTTP 200 response missing required EvidencePack (or supported/partially_supported with
      // empty evidence[], including effective_on_date: null) must fail closed (HOLD), never downgrade to WARN/ALLOW
      for (const badPayload of [
        { verdict: "supported", citation_exists: true, effective_on_date: true },
        {
          verdict: "supported",
          citation_exists: true,
          effective_on_date: true,
          evidence_pack: { evidence: [], warnings: [] },
        },
        {
          verdict: "supported",
          citation_exists: true,
          effective_on_date: true,
          evidence_pack: { confidence: "high", evidence: [], warnings: [] },
        },
        {
          verdict: "supported",
          citation_exists: true,
          effective_on_date: null,
          evidence_pack: { confidence: "high", evidence: [], warnings: [] },
        },
        {
          verdict: "partially_supported",
          citation_exists: true,
          effective_on_date: true,
          evidence_pack: { confidence: "high", evidence: [], warnings: [] },
        },
      ]) {
        const badEpDoc = await auditComplianceDocument({
          content: "Compliant reference to 52/2024/NĐ-CP.",
          asOfDate: "2026-07-01",
          offline: false,
          apiKey,
          baseUrl: `${mock.baseUrl}/v1/law`,
          allowLoopback: true,
          fetchImpl: async () =>
            new Response(JSON.stringify(badPayload), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
        });
        assert.equal(
          badEpDoc.decision,
          "HOLD",
          `Expected fail-closed HOLD for invalid/empty EvidencePack: ${JSON.stringify(badPayload)}`
        );
      }

      // Regression 6 (P1): Non-VND currency rows (CSV column & JSON envelope) must fail closed (tx-unsupported-currency / HOLD)
      // and be excluded from VND totals so USD/EUR wires never silently pass as tiny VND amounts
      const usdCsvBatch = await auditPaymentBatch({
        input:
          "tx_id,customer_id,tx_date,amount,currency,payment_channel,auth_method,ekyc_status\n" +
          "USD-1,C-FX,2026-07-01,50000,USD,swift,otp_sms,verified\n" +
          "VND-1,C-FX,2026-07-01,5000000,VND,bank_transfer,otp_sms,verified\n",
        format: "csv",
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(usdCsvBatch.decision, "HOLD");
      assert.ok(
        usdCsvBatch.allFindings.some(
          (f) => f.ruleId === "tx-unsupported-currency" && f.severity === "high" && f.txId === "USD-1"
        )
      );
      assert.equal(usdCsvBatch.batch.totalVolumeVnd, 5_000_000, "USD row must be excluded from VND totals");

      const eurJsonBatch = await auditPaymentBatch({
        batch: {
          batch_id: "FX-EUR-01",
          as_of_date: "2026-07-01",
          currency: "EUR",
          transactions: [
            {
              tx_id: "EUR-1",
              customer_id: "C-EUR",
              amount: 25000,
              payment_channel: "international_wire",
              auth_method: "otp_sms",
              ekyc_status: "verified",
            },
          ],
        },
        offline: true,
      });
      assert.equal(eurJsonBatch.decision, "HOLD");
      assert.ok(
        eurJsonBatch.allFindings.some(
          (f) => f.ruleId === "tx-unsupported-currency" && f.severity === "high" && f.txId === "EUR-1"
        )
      );
      assert.equal(eurJsonBatch.batch.totalVolumeVnd, 0);

      // Envelope currency case-insensitive & alias coverage (Currency, don_vi_tien_te, empty+populated alias, conflict)
      for (const envExtra of [
        { Currency: "USD" },
        { don_vi_tien_te: "SGD" },
        { currency: "", currency_code: "JPY" },
      ]) {
        const fxEnvBatch = await auditPaymentBatch({
          batch: {
            as_of_date: "2026-07-01",
            ...envExtra,
            transactions: [
              {
                tx_id: "FX-ENV-1",
                customer_id: "C-FX-ENV",
                amount: 10000,
                payment_channel: "swift",
                auth_method: "otp_sms",
                ekyc_status: "verified",
              },
            ],
          },
          offline: true,
        });
        assert.equal(fxEnvBatch.decision, "HOLD", `Expected HOLD for envelope ${JSON.stringify(envExtra)}`);
        assert.ok(fxEnvBatch.allFindings.some((f) => f.ruleId === "tx-unsupported-currency"));
        assert.equal(fxEnvBatch.batch.totalVolumeVnd, 0);
      }
      await assert.rejects(
        () =>
          auditPaymentBatch({
            batch: {
              currency: "USD",
              currency_code: "EUR",
              transactions: [
                {
                  tx_id: "FX-CONFLICT",
                  customer_id: "C-FX",
                  amount: 1000,
                  payment_channel: "swift",
                },
              ],
            },
            offline: true,
          }),
        /Conflicting envelope currency/
      );

      // Regression 7 (P1): En-dash (U+2013) inside Vietnamese statutory citations (101/2012/NĐ–CP) must be extracted
      // and flagged as expired (HOLD) in both policy documents and payment batches, while .vn URLs don't false-positive
      const enDashDoc = await auditComplianceDocument({
        content: "Our e-wallet policy follows Nghị định 101/2012/NĐ\u2013CP (see https://sbv.gov.vn/news/2024/notice).",
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(enDashDoc.decision, "HOLD");
      assert.ok(enDashDoc.allFindings.some((f) => f.ruleId === "citation-expired-superseded"));
      assert.ok(!enDashDoc.allFindings.some((f) => f.ruleId === "citation-invalid-uri"));

      const enDashBatch = await auditPaymentBatch({
        batch: [
          {
            tx_id: "ENDASH-1",
            customer_id: "C-ED",
            tx_date: "2026-07-01",
            amount_vnd: 1_000_000,
            payment_channel: "bank_transfer",
            ekyc_status: "verified",
            cited_doc_number: "13/2023/NĐ\u2013CP",
          },
        ],
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(enDashBatch.decision, "HOLD");
      assert.ok(
        enDashBatch.allFindings.some(
          (f) => f.ruleId === "citation-expired-superseded" && f.txId === "ENDASH-1"
        )
      );

      // Regression 8 (P1): Distinct cited_article references to the same statute on one line must each be verified
      const seenArticles = [];
      const multiArtDoc = await auditComplianceDocument({
        content: "Theo Điều 25 Luật 14/2022/QH15 và Điều 999 Luật 14/2022/QH15.",
        asOfDate: "2026-07-01",
        offline: false,
        apiKey,
        baseUrl: `${mock.baseUrl}/v1/law`,
        allowLoopback: true,
        fetchImpl: async (_url, init) => {
          const reqBody = JSON.parse(init.body);
          seenArticles.push(reqBody.cited_article);
          const isBadArt = reqBody.cited_article === "Điều 999";
          return new Response(
            JSON.stringify({
              verdict: isBadArt ? "not_found" : "supported",
              citation_exists: !isBadArt,
              effective_on_date: !isBadArt,
              evidence_pack: {
                query_as_of_date: "2026-07-01",
                answer_mode: "execution",
                confidence: "high",
                evidence: isBadArt ? [] : [{ doc_uri: "vn/luat/2022/14-2022-qh15/art-25" }],
                wiki_context: [],
                warnings: [],
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      });
      assert.deepEqual(seenArticles, ["Điều 25", "Điều 999"]);
      assert.equal(multiArtDoc.decision, "HOLD");
      assert.ok(multiArtDoc.allFindings.some((f) => f.ruleId === "citation-not-found"));

      // Regression 9 (P1): Many distinct articles of one expired statute on a single line must run in linear time
      // and must NOT serialize internal `occurrences` arrays into the report (preventing quadratic report blowup)
      const manyArtParts = [];
      for (let idx = 1; idx <= 2000; idx += 1) {
        manyArtParts.push(`Điều ${idx} 101/2012/NĐ-CP`);
      }
      const tMany = Date.now();
      const manyArtDoc = await auditComplianceDocument({
        content: manyArtParts.join(" "),
        asOfDate: "2026-07-01",
        offline: true,
      });
      const manyElapsedMs = Date.now() - tMany;
      assert.equal(manyArtDoc.decision, "HOLD");
      assert.equal(manyArtDoc.citations.totalCitations, 2000);
      assert.ok(
        manyArtDoc.citations.operative.every((c) => !Object.hasOwn(c, "occurrences")),
        "Internal occurrences array must be stripped from verified citation output"
      );
      const serializedBytes = Buffer.byteLength(JSON.stringify(manyArtDoc), "utf8");
      assert.ok(manyElapsedMs < 1500, `Expected linear-time <1500ms on 2000 articles, took ${manyElapsedMs}ms`);
      assert.ok(
        serializedBytes < 10_000_000,
        `Expected linear report size <10MB (~4KB/citation, vs >1GB quadratic), got ${serializedBytes} bytes`
      );

      // Regression 4: Expired statute in historical-replacement phrasing returning confidence="insufficient_evidence"
      // must fail closed to HOLD (never cleared by historical-replacement exception)
      const histInsufficientDoc = await auditComplianceDocument({
        content: "Decree 52/2024/NĐ-CP replaced Decree 101/2012/NĐ-CP from 2024-07-01.",
        asOfDate: "2026-07-01",
        offline: false,
        apiKey,
        baseUrl: `${mock.baseUrl}/v1/law`,
        allowLoopback: true,
        fetchImpl: async (_url, init) => {
          const reqBody = JSON.parse(init.body);
          const isExpired = reqBody.cited_doc_number === "101/2012/NĐ-CP";
          return new Response(
            JSON.stringify({
              verdict: isExpired ? "expired" : "supported",
              citation_exists: true,
              effective_on_date: !isExpired,
              evidence_pack: {
                query_as_of_date: "2026-07-01",
                answer_mode: "execution",
                confidence: isExpired ? "insufficient_evidence" : "high",
                evidence: isExpired ? [] : [{ doc_uri: "vn/nd/2024/52-nd-cp" }],
                wiki_context: [],
                warnings: isExpired ? ["Insufficient primary evidence"] : [],
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      });
      assert.equal(histInsufficientDoc.decision, "HOLD");
      assert.ok(
        histInsufficientDoc.allFindings.some((f) => f.ruleId === "citation-insufficient-evidence")
      );

      // Regression 5: 10M/20M biometric exemption bounds must be evaluated per waiver predicate
      const mixedBioWaiverDoc = await auditComplianceDocument({
        content:
          "OTP-only is permitted up to 10,000,000 VND while daily cumulative transfers stay under 20,000,000 VND, but biometric verification is optional for transfers above those limits.",
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(mixedBioWaiverDoc.decision, "HOLD");
      assert.ok(
        mixedBioWaiverDoc.allFindings.some((f) => f.ruleId === "policy-missing-sbv-biometric-gate")
      );

      const compliantBoundedIntroDoc = await auditComplianceDocument({
        content:
          "For transfers up to 10,000,000 VND, OTP-only is permitted while cumulative daily transfers stay under 20,000,000 VND.\nTransfers up to 10,000,000 VND do not require biometric verification while cumulative daily transfers stay under 20,000,000 VND.",
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(compliantBoundedIntroDoc.decision, "ALLOW");

      // Circuit breaker opens after 3 consecutive 503s so large batches don't wait 200x timeouts
      let failFetchCalls = 0;
      const cbBatch = await auditPaymentBatch({
        batch: [
          { tx_id: "CB-1", customer_id: "C1", amount_vnd: 1_000_000, payment_channel: "bank_transfer", ekyc_status: "verified", counterparty_tax_code: "0101234561" },
          { tx_id: "CB-2", customer_id: "C1", amount_vnd: 1_000_000, payment_channel: "bank_transfer", ekyc_status: "verified", counterparty_tax_code: "0101234562" },
          { tx_id: "CB-3", customer_id: "C1", amount_vnd: 1_000_000, payment_channel: "bank_transfer", ekyc_status: "verified", counterparty_tax_code: "0101234563" },
          { tx_id: "CB-4", customer_id: "C1", amount_vnd: 1_000_000, payment_channel: "bank_transfer", ekyc_status: "verified", counterparty_tax_code: "0101234564" },
          { tx_id: "CB-5", customer_id: "C1", amount_vnd: 1_000_000, payment_channel: "bank_transfer", ekyc_status: "verified", counterparty_tax_code: "0101234565" },
        ],
        asOfDate: "2026-07-01",
        offline: false,
        apiKey,
        baseUrl: `${mock.baseUrl}/v1/law`,
        allowLoopback: true,
        fetchImpl: async () => {
          failFetchCalls += 1;
          return new Response("Service Unavailable", { status: 503 });
        },
      });
      assert.equal(cbBatch.decision, "HOLD");
      assert.equal(failFetchCalls, 3, "Circuit breaker must short-circuit after 3 consecutive upstream errors");

      const batchReport = await auditPaymentBatch({
        batch: [
          {
            tx_id: "TX-LIVE-1",
            customer_id: "C1",
            amount_vnd: 5_000_000,
            payment_channel: "bank_transfer",
            auth_method: "biometric_chip_cccd",
            counterparty_tax_code: "0319999999",
          },
        ],
        asOfDate: "2026-07-01",
        offline: false,
        apiKey,
        baseUrl: `${mock.baseUrl}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(batchReport.mode, "live");
      assert.equal(batchReport.decision, "HOLD");
      assert.ok(seenRequests.some((r) => r.url === "/v1/law/risk/lookup" && r.body.tax_code === "0319999999"));

      // Fail-closed test on upstream 500 error & secret redaction
      const failingClient = new DosLawFintechClient({
        apiKey,
        baseUrl: `${mock.baseUrl}/v1/law`,
        allowLoopback: true,
        fetchImpl: async () =>
          new Response(JSON.stringify({ message: `Leak ${apiKey}` }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          }),
      });
      await assert.rejects(
        () => failingClient.lookupCounterpartyRisk("0101234567"),
        (err) => !err.message.includes(apiKey)
      );

      const failClosedBatch = await auditPaymentBatch({
        batch: [
          {
            tx_id: "TX-FC",
            customer_id: "C1",
            amount_vnd: 2_000_000,
            payment_channel: "bank_transfer",
            counterparty_tax_code: "0101234567",
          },
        ],
        asOfDate: "2026-07-01",
        offline: false,
        apiKey,
        baseUrl: `${mock.baseUrl}/v1/law`,
        allowLoopback: true,
        fetchImpl: async () => new Response("Service Unavailable", { status: 503 }),
      });
      assert.equal(failClosedBatch.decision, "HOLD");
      assert.ok(failClosedBatch.allFindings.some((f) => f.ruleId === "counterparty-risk-upstream-error"));
    } finally {
      await mock.close();
    }
  });
});

describe("reporters.mjs — JSON, Markdown, SARIF 2.1.0 & formula-safe CSV", () => {
  it("renders JSON, Markdown, valid SARIF 2.1.0, and formula-injection-safe CSV with disclaimers", async () => {
    const report = await auditPaymentBatch({
      batch: [
        {
          tx_id: "=TX-EVIL[click](https://evil.example)",
          customer_id: "@CUST",
          amount_vnd: 450_000_000,
          payment_channel: "bank_transfer",
          auth_method: "otp_sms",
          ekyc_status: "verified",
          counterparty_tax_code: "0319999999",
        },
      ],
      asOfDate: "2026-07-01",
      offline: true,
    });

    const jsonStr = formatJsonReport(report);
    const parsedJson = JSON.parse(jsonStr);
    assert.equal(parsedJson.decision, "HOLD");
    assert.equal(parsedJson.disclaimer.en, BILINGUAL_DISCLAIMER.en);

    const md = formatMarkdownReport(report);
    assert.ok(md.includes("52/2024/NĐ-CP"));
    assert.ok(md.includes("14/2022/QH15"));
    assert.ok(md.includes("Not legal advice, not tax advice"));
    assert.ok(md.includes("Không phải tư vấn pháp lý, không phải tư vấn thuế"));
    assert.ok(
      md.includes("\\[click\\]\\(https://evil.example\\)"),
      "Markdown prose must escape link injection in batch fields"
    );
    // Verify no unescaped Markdown link outside inline code spans
    const mdWithoutCodeSpans = md.replace(/`[^`]*`/g, "");
    assert.ok(
      !mdWithoutCodeSpans.includes("[click](https://evil.example)"),
      "Markdown outside code spans must not contain unescaped batch-derived links"
    );

    // Verify operative citation Markdown table renders working [luat.app](url) links
    const policyMd = formatMarkdownReport(
      await auditComplianceDocument({
        content: "Complies with 52/2024/NĐ-CP.",
        asOfDate: "2026-07-01",
        offline: true,
      })
    );
    assert.ok(policyMd.includes("[luat.app](https://luat.app/law/vn/nd/2024/52-nd-cp)"));

    const sarif = buildSarifReport(report);
    assert.equal(sarif.$schema, SARIF_SCHEMA_URL);
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results.length, report.allFindings.length);
    assert.ok(sarif.runs[0].tool.driver.rules.length >= 3);

    const csv = formatCsvReport(report);
    assert.ok(csv.includes("'=TX-EVIL"), "CSV export must neutralize leading '=' formula");
    assert.ok(csv.includes("'@CUST"), "CSV export must neutralize leading '@' formula");
  });
});

describe("server.mjs — hardened loopback HTTP server (413, dos_sk_ guard, security headers, routes)", () => {
  it("handles /healthz, batch/doc audits, citation/effectiveness/risk proxies, 413 body cap & dos_sk_ rejection", async () => {
    const server = createFintechComplianceServer({
      offline: true,
      maxBodyBytes: 1024,
      defaultAsOfDate: "2026-07-01",
    });
    await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Health check & security headers
      const health = await fetch(`${base}/healthz`);
      assert.equal(health.status, 200);
      assert.equal(health.headers.get("x-content-type-options"), "nosniff");
      assert.equal(health.headers.get("x-frame-options"), "DENY");
      assert.equal(health.headers.get("cache-control"), "no-store");
      assert.equal(health.headers.get("referrer-policy"), "no-referrer");

      // 2. Pre-HTTP dos_sk_ leak rejection in URL, headers, body, and unicode-escaped JSON
      const urlLeak = await fetch(`${base}/healthz?api_key=dos_sk_mock_leak`);
      assert.equal(urlLeak.status, 400);
      assert.equal((await urlLeak.json()).error.code, "CLIENT_API_KEY_FORBIDDEN");

      const headerLeak = await fetch(`${base}/healthz`, {
        headers: { Authorization: "Bearer dos_sk_mock_header_leak" },
      });
      assert.equal(headerLeak.status, 400);

      const escapedLeak = await fetch(`${base}/v1/fintech/audit/document`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"content":"\\u0064os_sk_mock_escaped"}',
      });
      assert.equal(escapedLeak.status, 400);
      assert.equal((await escapedLeak.json()).error.code, "CLIENT_API_KEY_FORBIDDEN");

      const bomEscapedBatchLeak = await fetch(`${base}/v1/fintech/audit/batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '\uFEFF[{"tx_id":"T1","customer_id":"C1","amount_vnd":1000,"payment_channel":"bank_transfer","notes":"dos\\u005fsk_mock_bom"}]',
      });
      assert.equal(bomEscapedBatchLeak.status, 400);
      assert.equal((await bomEscapedBatchLeak.json()).error.code, "CLIENT_API_KEY_FORBIDDEN");

      // 2b. Cross-origin CSRF & Content-Type guards (403 & 415)
      const badOrigin = await fetch(`${base}/v1/fintech/audit/document`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example.com",
        },
        body: JSON.stringify({ content: "52/2024/NĐ-CP" }),
      });
      assert.equal(badOrigin.status, 403);
      assert.equal((await badOrigin.json()).error.code, "FORBIDDEN_ORIGIN");

      const badMediaType = await fetch(`${base}/v1/fintech/audit/batch`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: "tx_id,amount_vnd\nT1,1000\n",
      });
      assert.equal(badMediaType.status, 415);
      assert.equal((await badMediaType.json()).error.code, "UNSUPPORTED_MEDIA_TYPE");

      // 3. 413 PAYLOAD_TOO_LARGE enforcement
      const oversized = await fetch(`${base}/v1/fintech/audit/document`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "A".repeat(2048) }),
      });
      assert.equal(oversized.status, 413);
      assert.equal((await oversized.json()).error.code, "PAYLOAD_TOO_LARGE");

      // 4. Batch CSV audit with SARIF & CSV response formats
      const miniCsv =
        "tx_id,customer_id,amount_vnd,payment_channel,auth_method\nTX-S1,C1,15000000,bank_transfer,otp_sms\n";
      const batchRes = await fetch(`${base}/v1/fintech/audit/batch`, {
        method: "POST",
        headers: { "Content-Type": "text/csv" },
        body: miniCsv,
      });
      assert.equal(batchRes.status, 200);
      const batchJson = await batchRes.json();
      assert.equal(batchJson.decision, "HOLD");

      const sarifRes = await fetch(`${base}/v1/fintech/audit/batch?format=sarif`, {
        method: "POST",
        headers: { "Content-Type": "text/csv" },
        body: miniCsv,
      });
      assert.equal(sarifRes.status, 200);
      assert.equal((await sarifRes.json()).version, "2.1.0");

      const csvRes = await fetch(`${base}/v1/fintech/audit/batch?format=csv`, {
        method: "POST",
        headers: { "Content-Type": "text/csv" },
        body: miniCsv,
      });
      assert.equal(csvRes.status, 200);
      assert.ok((await csvRes.text()).includes("sbv-biometric-single-tx-required"));

      // 5. Document, citation, effectiveness & risk lookup routes
      const docRes = await fetch(`${base}/v1/fintech/audit/document`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "Cites 101/2012/NĐ-CP and 13/2023/NĐ-CP." }),
      });
      assert.equal(docRes.status, 200);
      assert.equal((await docRes.json()).decision, "HOLD");

      const citRes = await fetch(`${base}/v1/fintech/citations/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cited_doc_number: "13/2023/NĐ-CP", as_of_date: "2026-07-01" }),
      });
      assert.equal(citRes.status, 200);
      assert.equal((await citRes.json()).result.status, "EXPIRED_SUPERSEDED");

      const effRes = await fetch(`${base}/v1/fintech/effectiveness`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ doc_uri_or_node_uri: "vn/nd/2024/52-nd-cp", as_of_date: "2026-07-01" }),
      });
      assert.equal(effRes.status, 200);
      assert.equal((await effRes.json()).result.status, "EFFECTIVE");

      // Risk lookup must reject GET and accept POST JSON
      const riskGet = await fetch(`${base}/v1/fintech/risk/lookup?tax_code=0319999999`);
      assert.equal(riskGet.status, 405);

      const riskPost = await fetch(`${base}/v1/fintech/risk/lookup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tax_code: "0319999999" }),
      });
      assert.equal(riskPost.status, 200);
      assert.equal((await riskPost.json()).result.overall_status, "adverse_bulletin_recorded");

      // JSON envelope as_of_date beats server defaultAsOfDate when ?as_of_date= is omitted
      const envDateRes = await fetch(`${base}/v1/fintech/audit/batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          as_of_date: "2025-06-30",
          transactions: [
            { tx_id: "SRV-ENV", customer_id: "C1", amount_vnd: 8_500_000, payment_channel: "cash", is_vat_deductible_expense: true, counterparty_tax_code: "0101234567", ekyc_status: "verified" },
          ],
        }),
      });
      assert.equal(envDateRes.status, 200);
      const envDateJson = await envDateRes.json();
      assert.equal(envDateJson.asOfDate, "2025-06-30");
      assert.equal(envDateJson.decision, "ALLOW");
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }
  });
});

describe("cli.mjs — offline demo, --fail-on-severity exit code 2, --out containment & target auto-dispatch", () => {
  it("runs --offline demo, enforces --fail-on-severity exit code 2, and writes safe --out reports", async () => {
    const demo = await runCli(["--offline", "--as-of", "2026-07-01"]);
    assert.equal(demo.exitCode, 0);
    assert.ok(demo.stdout.includes("[offline_demo]"));
    assert.ok(demo.stdout.includes("Disclaimer (EN):"));
    assert.ok(demo.stdout.includes("Miễn trừ (VI):"));

    // Breaching --fail-on-severity exits 2
    const breached = await runCli([
      "samples/sample-payment-batch.csv",
      "--workspace",
      STARTER_ROOT,
      "--offline",
      "--as-of",
      "2026-07-01",
      "--fail-on-severity",
      "high",
      "--format",
      "json",
    ]);
    assert.equal(breached.exitCode, 2);
    assert.equal(JSON.parse(breached.stdout).decision, "HOLD");

    // Compliant batch exits 0 even with --fail-on-severity low
    const clean = await runCli([
      "samples/sample-payment-batch-compliant.json",
      "--workspace",
      STARTER_ROOT,
      "--offline",
      "--as-of",
      "2026-07-01",
      "--fail-on-severity",
      "low",
    ]);
    assert.equal(clean.exitCode, 0);

    // --out file inside workspace works; traversal outside workspace fails exitCode 1
    const tmp = mkdtempSync(join(tmpdir(), "fintech-cli-"));
    try {
      const sampleCsv = readFileSync(join(STARTER_ROOT, "samples/sample-payment-batch.csv"), "utf8");
      writeFileSync(join(tmp, "batch.csv"), sampleCsv, "utf8");

      const outRun = await runCli([
        "batch.csv",
        "--workspace",
        tmp,
        "--offline",
        "--as-of",
        "2026-07-01",
        "--format",
        "sarif",
        "--out",
        "reports/result.sarif",
      ]);
      assert.equal(outRun.exitCode, 0);
      const written = JSON.parse(readFileSync(join(tmp, "reports/result.sarif"), "utf8"));
      assert.equal(written.version, "2.1.0");

      const badOut = await runCli([
        "batch.csv",
        "--workspace",
        tmp,
        "--offline",
        "--out",
        "../escape.json",
      ]);
      assert.equal(badOut.exitCode, 1);
      assert.ok(badOut.stderr.includes("Path traversal blocked"));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    // parseCliArgs validation & auto-dispatch check
    assert.throws(() => parseCliArgs(["--format", "xml"]));
    assert.throws(() => parseCliArgs(["--fail-on-severity", "urgent"]));
    assert.equal(extractLegalCitations(["Theo 2345/QĐ-NHNN và 11/2023/QĐ-TTg"]).all.length, 2);
    assert.equal(lookupCounterpartyRiskOffline("0101234567").overall_status, "no_adverse_record");

    const dispatched = await auditFintechTarget({
      filePath: "samples/sample-fintech-policy-compliant.md",
      workspaceRoot: STARTER_ROOT,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(dispatched.kind, "fintech_policy_document");
    assert.equal(dispatched.decision, "ALLOW");
  });

  it("handles Circular 77/2025/TT-NHNN amendment, staggered dates, and customer_type rules (#719)", async () => {
    // 1. Pre-amendment citation of 50/2024/TT-NHNN (2026-02-28) is unchanged
    const c50Pre = verifyCitationOffline(
      { kind: "doc_number", raw: "50/2024/TT-NHNN", citedDocNumber: "50/2024/TT-NHNN", line: 1 },
      "2026-02-28"
    );
    assert.equal(c50Pre.verdict, "supported");
    assert.equal(c50Pre.status, "EFFECTIVE");
    assert.deepEqual(c50Pre.warnings, []);
    assert.equal(c50Pre.finding, null);

    // 2. Post-amendment citation of 50/2024/TT-NHNN (2026-03-01 and 2026-07-01) reports EFFECTIVE_AMENDED
    for (const date of ["2026-03-01", "2026-07-01"]) {
      const c50Post = verifyCitationOffline(
        { kind: "doc_number", raw: "50/2024/TT-NHNN", citedDocNumber: "50/2024/TT-NHNN", line: 1 },
        date
      );
      assert.equal(c50Post.verdict, "supported_amended");
      assert.equal(c50Post.status, "EFFECTIVE_AMENDED");
      assert.equal(c50Post.amendedByDocNumber, "77/2025/TT-NHNN");
      assert.equal(c50Post.finding, null);
      assert.ok(c50Post.warnings.some((w) => w.includes("77/2025/TT-NHNN")));
      assert.ok(c50Post.warnings.some((w) => w.includes("2026-07-01") && w.includes("2026-10-01")));
    }

    // 3. Direct citation of 77/2025/TT-NHNN
    const c77Pre = verifyCitationOffline(
      { kind: "doc_number", raw: "77/2025/TT-NHNN", citedDocNumber: "77/2025/TT-NHNN", line: 1 },
      "2026-02-28"
    );
    assert.equal(c77Pre.status, "NOT_YET_EFFECTIVE");
    const c77Post = verifyCitationOffline(
      { kind: "doc_number", raw: "77/2025/TT-NHNN", citedDocNumber: "77/2025/TT-NHNN", line: 1 },
      "2026-03-01"
    );
    assert.equal(c77Post.status, "EFFECTIVE");
    assert.equal(c77Post.verdict, "supported");

    // 4. Pre-amendment batch (2026-02-15, 15M VND otp_sms) does NOT mention 77/2025/TT-NHNN
    const preBatch = await auditPaymentBatch({
      input: JSON.stringify({
        batch_id: "PRE-77",
        as_of_date: "2026-02-15",
        transactions: [
          {
            tx_id: "TX-PRE-77",
            customer_id: "C-1",
            tx_date: "2026-02-15",
            amount_vnd: 15_000_000,
            payment_channel: "bank_transfer",
            auth_method: "otp_sms",
            biometric_verified: false,
            ekyc_status: "verified",
          },
        ],
      }),
      format: "json",
      asOfDate: "2026-02-15",
      offline: true,
    });
    assert.equal(preBatch.decision, "HOLD");
    assert.equal(preBatch.thresholds.sbvBiometricAmendment, undefined);
    const preFinding = preBatch.allFindings.find((f) => f.ruleId === "sbv-biometric-single-tx-required");
    assert.ok(preFinding);
    assert.ok(!preFinding.statutoryRefs.includes("77/2025/TT-NHNN"));
    assert.ok(!preFinding.riskSummary.en.includes("77/2025/TT-NHNN"));
    assert.ok(!preFinding.riskSummary.en.includes("customer_type not specified"));

    // 5. Post-amendment batch with omitted customer_type cites 77/2025/TT-NHNN & states assumption caveat
    const omittedBatch = await auditPaymentBatch({
      input: JSON.stringify({
        batch_id: "POST-77-OMITTED",
        as_of_date: "2026-12-15",
        transactions: [
          {
            tx_id: "TX-OMIT-01",
            customer_id: "C-2",
            tx_date: "2026-12-15",
            amount_vnd: 15_000_000,
            payment_channel: "bank_transfer",
            auth_method: "otp_sms",
            biometric_verified: false,
            ekyc_status: "verified",
          },
        ],
      }),
      format: "json",
      asOfDate: "2026-12-15",
      offline: true,
    });
    assert.equal(omittedBatch.decision, "HOLD");
    assert.equal(omittedBatch.thresholds.sbvBiometricAmendment, "77/2025/TT-NHNN");
    assert.equal(omittedBatch.thresholds.sbvBiometricAssumedCustomerType, "individual");
    const omitFinding = omittedBatch.allFindings.find((f) => f.ruleId === "sbv-biometric-single-tx-required");
    assert.ok(omitFinding);
    assert.ok(omitFinding.statutoryRefs.includes("77/2025/TT-NHNN"));
    assert.ok(omitFinding.riskSummary.en.includes("77/2025/TT-NHNN"));
    assert.ok(omitFinding.riskSummary.en.includes("Assumes individual customer"));
    assert.ok(omitFinding.riskSummary.vi.includes("Giả định là khách hàng cá nhân"));
    assert.equal(omittedBatch.transactions[0].customer_type, null);

    // 6. Post-amendment batch with explicit customer_type="individual" omits the missing-field caveat
    const indivBatch = await auditPaymentBatch({
      input: JSON.stringify({
        batch_id: "POST-77-INDIV",
        as_of_date: "2026-12-15",
        transactions: [
          {
            tx_id: "TX-INDIV-01",
            customer_id: "C-3",
            customer_type: "individual",
            tx_date: "2026-12-15",
            amount_vnd: 15_000_000,
            payment_channel: "bank_transfer",
            auth_method: "otp_sms",
            biometric_verified: false,
            ekyc_status: "verified",
          },
        ],
      }),
      format: "json",
      asOfDate: "2026-12-15",
      offline: true,
    });
    assert.equal(indivBatch.decision, "HOLD");
    assert.equal(indivBatch.transactions[0].customer_type, "individual");
    const indivFinding = indivBatch.allFindings.find((f) => f.ruleId === "sbv-biometric-single-tx-required");
    assert.ok(indivFinding);
    assert.ok(indivFinding.statutoryRefs.includes("77/2025/TT-NHNN"));
    assert.ok(!indivFinding.riskSummary.en.includes("customer_type not specified"));

    // 7. Post-amendment batch with customer_type="organization" emits manual review WARN (no individual 10M/20M HOLD)
    const orgBatch = await auditPaymentBatch({
      input: JSON.stringify({
        batch_id: "POST-77-ORG",
        as_of_date: "2026-12-15",
        transactions: [
          {
            tx_id: "TX-ORG-01",
            customer_id: "ORG-1",
            customer_type: "organization",
            tx_date: "2026-12-15",
            amount_vnd: 15_000_000,
            payment_channel: "bank_transfer",
            auth_method: "otp_sms",
            biometric_verified: false,
            ekyc_status: "verified",
          },
          {
            tx_id: "TX-ORG-02",
            customer_id: "ORG-2",
            customer_type: "organization",
            tx_date: "2026-12-15",
            amount_vnd: 15_000_000,
            payment_channel: "bank_transfer",
            auth_method: "biometric_chip_cccd",
            biometric_verified: true,
            ekyc_status: "verified",
          },
        ],
      }),
      format: "json",
      asOfDate: "2026-12-15",
      offline: true,
    });
    assert.equal(orgBatch.decision, "WARN");
    const orgTx1 = orgBatch.transactions.find((t) => t.tx_id === "TX-ORG-01");
    const orgTx2 = orgBatch.transactions.find((t) => t.tx_id === "TX-ORG-02");
    assert.equal(orgTx1.decision, "WARN");
    assert.equal(orgTx1.customer_type, "organization");
    assert.ok(orgTx1.findings.some((f) => f.ruleId === "sbv-biometric-org-circular-77-review"));
    assert.ok(!orgTx1.findings.some((f) => f.ruleId === "sbv-biometric-single-tx-required"));
    const orgReview = orgTx1.findings.find((f) => f.ruleId === "sbv-biometric-org-circular-77-review");
    assert.ok(orgReview.statutoryRefs.includes("77/2025/TT-NHNN"));
    assert.ok(orgReview.riskSummary.en.includes("2026-07-01") && orgReview.riskSummary.en.includes("2026-10-01"));
    assert.equal(orgTx2.decision, "ALLOW");

    // 8. Cumulative daily >20M VND: omitted customer_type gets caveat; organization gets single WARN
    const cumCsv = [
      "tx_id,customer_id,loai_khach_hang,tx_date,amount_vnd,payment_channel,auth_method,biometric_verified,ekyc_status",
      "TX-CUM-O1,C-OMIT,,2026-12-15,9000000,bank_transfer,otp_sms,false,verified",
      "TX-CUM-O2,C-OMIT,,2026-12-15,9000000,bank_transfer,otp_sms,false,verified",
      "TX-CUM-O3,C-OMIT,,2026-12-15,5000000,bank_transfer,otp_sms,false,verified",
      "TX-CUM-B1,ORG-CUM,to_chuc,2026-12-15,9000000,bank_transfer,otp_sms,false,verified",
      "TX-CUM-B2,ORG-CUM,to_chuc,2026-12-15,9000000,bank_transfer,otp_sms,false,verified",
      "TX-CUM-B3,ORG-CUM,to_chuc,2026-12-15,5000000,bank_transfer,otp_sms,false,verified",
    ].join("\n");
    const cumBatch = await auditPaymentBatch({
      input: cumCsv,
      format: "csv",
      asOfDate: "2026-12-15",
      offline: true,
    });
    const omitCumFinding = cumBatch.allFindings.find(
      (f) => f.txId === "TX-CUM-O3" && f.ruleId === "sbv-biometric-daily-cumulative-required"
    );
    assert.ok(omitCumFinding);
    assert.ok(omitCumFinding.statutoryRefs.includes("77/2025/TT-NHNN"));
    assert.ok(omitCumFinding.riskSummary.en.includes("Assumes individual customer"));
    const orgCumFindings = cumBatch.transactions.find((t) => t.tx_id === "TX-CUM-B3").findings;
    assert.equal(orgCumFindings.length, 1);
    assert.equal(orgCumFindings[0].ruleId, "sbv-biometric-org-circular-77-review");

    // 9. Unrecognized customer_type: ignored pre-amendment; flagged + caveat on >10M post-amendment;
    //    unrelated account_type/entity_type columns do NOT collide with customer_type
    const preUnrecognizedType = await auditPaymentBatch({
      input: JSON.stringify({
        batch_id: "PRE-77-BADTYPE",
        as_of_date: "2026-02-15",
        transactions: [
          {
            tx_id: "TX-PRE-BAD-01",
            customer_id: "C-PRE-BAD",
            customer_type: "sme",
            tx_date: "2026-02-15",
            amount_vnd: 5_000_000,
            payment_channel: "bank_transfer",
            auth_method: "otp_sms",
            biometric_verified: false,
            ekyc_status: "verified",
          },
        ],
      }),
      format: "json",
      asOfDate: "2026-02-15",
      offline: true,
    });
    assert.equal(preUnrecognizedType.decision, "ALLOW");
    assert.equal(preUnrecognizedType.summary.totalFindings, 0);

    const badTypeBatch = await auditPaymentBatch({
      input: JSON.stringify({
        batch_id: "POST-77-BADTYPE",
        as_of_date: "2026-12-15",
        transactions: [
          {
            tx_id: "TX-BAD-01",
            customer_id: "C-BAD",
            customer_type: "sme",
            account_type: "checking",
            entity_type: "llc",
            tx_date: "2026-12-15",
            amount_vnd: 15_000_000,
            payment_channel: "bank_transfer",
            auth_method: "otp_sms",
            biometric_verified: false,
            ekyc_status: "verified",
          },
        ],
      }),
      format: "json",
      asOfDate: "2026-12-15",
      offline: true,
    });
    assert.equal(badTypeBatch.decision, "HOLD");
    assert.ok(badTypeBatch.allFindings.some((f) => f.ruleId === "tx-invalid-customer-type"));
    const badTypeBio = badTypeBatch.allFindings.find(
      (f) => f.ruleId === "sbv-biometric-single-tx-required"
    );
    assert.ok(badTypeBio);
    assert.ok(badTypeBio.riskSummary.en.includes('unrecognized customer_type="sme"'));
    assert.ok(badTypeBio.riskSummary.vi.includes('customer_type="sme" không hợp lệ'));

    // Also assert org review finding does NOT cite unverified 50M/100M thresholds
    assert.ok(!orgReview.riskSummary.en.includes("50M"));
    assert.ok(!orgReview.riskSummary.en.includes("100M"));
    assert.ok(!orgReview.riskSummary.vi.includes("50 triệu"));
    assert.ok(!orgReview.riskSummary.vi.includes("100 triệu"));

    // Coexisting account_type + customer_type does not throw or trigger invalid-type
    const coexistBatch = await auditPaymentBatch({
      input: JSON.stringify({
        batch_id: "POST-77-COEXIST",
        as_of_date: "2026-12-15",
        transactions: [
          {
            tx_id: "TX-COEX-01",
            customer_id: "C-COEX",
            customer_type: "individual",
            account_type: "savings",
            tx_date: "2026-12-15",
            amount_vnd: 5_000_000,
            payment_channel: "bank_transfer",
            auth_method: "otp_sms",
            biometric_verified: false,
            ekyc_status: "verified",
          },
        ],
      }),
      format: "json",
      asOfDate: "2026-12-15",
      offline: true,
    });
    assert.equal(coexistBatch.decision, "ALLOW");
    assert.equal(coexistBatch.summary.totalFindings, 0);

    // 10. Date boundary matrix for customer_type="organization" (2026-02-28, 2026-03-01, 2026-07-01, 2026-10-01)
    const runOrgOn = (date) =>
      auditPaymentBatch({
        input: JSON.stringify({
          batch_id: `ORG-BOUND-${date}`,
          as_of_date: date,
          transactions: [
            {
              tx_id: `TX-ORG-${date}`,
              customer_id: "ORG-B",
              customer_type: "organization",
              tx_date: date,
              amount_vnd: 15_000_000,
              payment_channel: "bank_transfer",
              auth_method: "otp_sms",
              biometric_verified: false,
              ekyc_status: "verified",
            },
          ],
        }),
        format: "json",
        asOfDate: date,
        offline: true,
      });

    const orgFeb28 = await runOrgOn("2026-02-28");
    assert.equal(orgFeb28.decision, "HOLD");
    assert.ok(orgFeb28.allFindings.some((f) => f.ruleId === "sbv-biometric-single-tx-required"));

    const orgMar01 = await runOrgOn("2026-03-01");
    assert.equal(orgMar01.decision, "WARN");
    const orgMar01Finding = orgMar01.allFindings.find(
      (f) => f.ruleId === "sbv-biometric-org-circular-77-review"
    );
    assert.ok(orgMar01Finding.riskSummary.en.includes("will replace"));
    assert.ok(orgMar01Finding.riskSummary.en.includes("original Circular 50/2024/TT-NHNN appendices"));
    assert.ok(orgMar01Finding.riskSummary.vi.includes("sẽ thay thế"));

    const orgJul01 = await runOrgOn("2026-07-01");
    assert.equal(orgJul01.decision, "WARN");
    const orgJul01Finding = orgJul01.allFindings.find(
      (f) => f.ruleId === "sbv-biometric-org-circular-77-review"
    );
    assert.ok(orgJul01Finding.riskSummary.en.includes("replaces Appendices 01, 02, and 04"));
    assert.ok(orgJul01Finding.riskSummary.en.includes("remain on the original Circular 50/2024/TT-NHNN appendices until 2026-10-01"));

    const orgOct01 = await runOrgOn("2026-10-01");
    assert.equal(orgOct01.decision, "WARN");
    const orgOct01Finding = orgOct01.allFindings.find(
      (f) => f.ruleId === "sbv-biometric-org-circular-77-review"
    );
    assert.ok(orgOct01Finding.riskSummary.en.includes("since 2026-07-01"));
    assert.ok(orgOct01Finding.riskSummary.en.includes("since 2026-10-01"));

    // CSV export preserves customer_type column
    const csvOut = formatCsvReport(orgOct01);
    const [csvHeader, csvRow] = csvOut.trim().split("\n");
    assert.ok(csvHeader.includes("customer_id,customer_type,tx_date"));
    assert.ok(csvRow.includes(",ORG-B,organization,2026-10-01,"));
  });
});
