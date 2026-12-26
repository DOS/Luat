/**
 * Comprehensive Unit, Loopback API, HTTP Server, CLI & Security Test Suite for
 * `examples/vn-real-estate-land-law-compliance` (Issue #660).
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  auditProjectBatch,
  auditRealEstateDocument,
  buildOfflineRealEstateImpact,
  evaluateRealEstateContractClauses,
  evaluateTransactionCompliance,
  extractLegalCitations,
  OFFLINE_STATUTE_FIXTURES,
  sanitizeEntityProfile,
  verifyCitationOffline,
} from "../src/auditor.mjs";
import { parseCliArgs, runCli, shouldFailOnSeverity } from "../src/cli.mjs";
import {
  buildSarifReport,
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
  partitionOperativeAndVbhn,
  redactObjectDeep,
  redactSecrets,
  resolveSafeWorkspacePath,
  sanitizeLuatAppUrl,
  sanitizeOfficialLegalUrl,
  validateDosLawBaseUrl,
  validateIsoDate,
} from "../src/security.mjs";
import {
  createRealEstateComplianceServer,
  handleRealEstateHttpRequest,
} from "../src/server.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_DIR = resolve(__dirname, "..");

async function withHttpServer(server, fn) {
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }
}

describe("vn-real-estate-land-law-compliance: security controls", () => {
  it("enforces strict DOS base URL allowlist and blocks SSRF/private/metadata hosts", () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateDosLawBaseUrl("https://beta-api.dos.ai/v1/law/"),
      "https://beta-api.dos.ai/v1/law"
    );
    assert.throws(() => validateDosLawBaseUrl("http://api.dos.ai/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://api.dos.ai:8443/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://user:pass@api.dos.ai/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://api.dos.ai/v1/law?foo=1"));
    assert.throws(() => validateDosLawBaseUrl("http://127.0.0.1:8791/v1/law"));
    assert.equal(
      validateDosLawBaseUrl("http://127.0.0.1:8791/v1/law", { allowLoopback: true }),
      "http://127.0.0.1:8791/v1/law"
    );
    assert.throws(() =>
      validateDosLawBaseUrl("http://169.254.169.254/v1/law", { allowLoopback: true })
    );

    for (const blocked of [
      "169.254.169.254",
      "10.0.0.1",
      "172.16.5.4",
      "192.168.1.1",
      "127.0.0.1",
      "0.0.0.0",
      "100.64.0.1",
      "2130706433",
      "0x7f000001",
      "::1",
      "::",
      "fc00::1",
      "fd12::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
      "ff02::1",
      "::ffff:0:7f00:1",
      "64:ff9b::7f00:1",
      "service.internal",
      "printer.local",
      "app.localhost",
      "metadata.google.internal",
    ]) {
      assert.equal(isSsrfBlockedHost(blocked), true, `Expected SSRF block for ${blocked}`);
    }
    assert.equal(isSsrfBlockedHost("api.dos.ai"), false);
  });

  it("detects raw and percent-encoded dos_sk_ leaks and deeply redacts secrets", async () => {
    assert.equal(containsDosApiKey("dos_sk_mock_leak_1234"), true);
    assert.equal(containsDosApiKey("dos%5Fsk%5Fmock_leak"), true);
    assert.equal(containsDosApiKey("dos%255Fsk%255Fmock_leak"), true);
    assert.equal(containsDosApiKey({ nested: [Buffer.from("dos_sk_mock_buf")] }), true);
    assert.equal(containsDosApiKey({ safe: "31/2024/QH15" }), false);

    const redacted = redactSecrets(
      "Authorization: Bearer dos_sk_mock_secret_123 whsec_mock_456 x-api-key=custom_secret_val",
      ["custom_secret_val"]
    );
    assert.ok(!redacted.includes("dos_sk_mock_secret_123"));
    assert.ok(!redacted.includes("whsec_mock_456"));
    assert.ok(!redacted.includes("custom_secret_val"));

    const deepObj = { apiKey: "my_secret_key", nested: { note: "Bearer dos_sk_mock_xyz" } };
    deepObj.self = deepObj;
    const safeObj = redactObjectDeep(deepObj, ["my_secret_key"]);
    assert.equal(safeObj.apiKey, "[REDACTED]");
    assert.ok(!safeObj.nested.note.includes("dos_sk_mock_xyz"));
    assert.equal(safeObj.self, "[Circular]");

    await assert.rejects(
      () =>
        fetchJsonStrict("http://127.0.0.1:8791/v1/law/citations/verify", {
          method: "POST",
          body: JSON.stringify({ claim_text: "leaked dos_sk_mock_outbound_1234" }),
          expectedOrigin: "http://127.0.0.1:8791",
          allowLoopback: true,
        }),
      /CLIENT_API_KEY_FORBIDDEN/
    );
  });

  it("blocks 3xx redirects fail-closed in fetchJsonStrict", async () => {
    const redirectServer = http.createServer((_req, res) => {
      res.writeHead(302, { Location: "https://evil.example.com/" });
      res.end();
    });
    await withHttpServer(redirectServer, async (origin) => {
      await assert.rejects(
        () =>
          fetchJsonStrict(`${origin}/v1/law/citations/verify`, {
            method: "POST",
            expectedOrigin: origin,
            allowLoopback: true,
          }),
        /Redirect blocked fail-closed/
      );
    });
  });

  it("validates workspace containment, symlink rejection, Vietnam timezone, and official URLs", () => {
    const tmp = mkdtempSync(join(tmpdir(), "vn-re-sec-"));
    try {
      const okFile = join(tmp, "contract.md");
      writeFileSync(okFile, "# test", "utf8");
      const linkFile = join(tmp, "link.md");
      symlinkSync(okFile, linkFile);

      const safe = resolveSafeWorkspacePath(tmp, "contract.md");
      assert.equal(safe.relPath, "contract.md");
      assert.throws(() => resolveSafeWorkspacePath(tmp, "../outside.md"), /Path traversal/);
      assert.throws(() => resolveSafeWorkspacePath(tmp, "link.md"), /Symlink blocked/);
      assert.throws(() => resolveSafeWorkspacePath(tmp, "bad\u0000name.md"), /control\/NUL/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");
    assert.equal(validateIsoDate("2024-08-01"), "2024-08-01");
    assert.throws(() => validateIsoDate("2026-02-30"), /not a valid calendar date/);

    assert.equal(
      sanitizeLuatAppUrl("https://luat.app/law/vn/luat/2024/31-2024-qh15"),
      "https://luat.app/law/vn/luat/2024/31-2024-qh15"
    );
    assert.equal(sanitizeLuatAppUrl("https://evil.example.com/luat"), null);
    assert.equal(
      sanitizeOfficialLegalUrl("https://dichvucong.gov.vn/p/home/dvc.html"),
      "https://dichvucong.gov.vn/p/home/dvc.html"
    );
    assert.equal(sanitizeOfficialLegalUrl("http://127.0.0.1/test"), null);
    assert.equal(sanitizeOfficialLegalUrl("https://evil.example.com/doc"), null);

    assert.equal(isConsolidatedVbhn("04/VBHN-VPQH"), true);
    assert.equal(isConsolidatedVbhn("vn/vbhn/2020/04-vbhn-vpqh"), true);
    assert.equal(isConsolidatedVbhn("31/2024/QH15"), false);
    const part = partitionOperativeAndVbhn(["31/2024/QH15", "04/VBHN-VPQH"]);
    assert.deepEqual(part.operative, ["31/2024/QH15"]);
    assert.deepEqual(part.consolidatedVbhn, ["04/VBHN-VPQH"]);
  });
});

describe("vn-real-estate-land-law-compliance: statutory rules & point-in-time cutovers", () => {
  it("gates 2024-08-01 triple-law cutover and 2025-07-01 Decree 168 & VAT 48 accurately", () => {
    // Pre-cutover 2024-07-31: 2013/2014 laws are still EFFECTIVE; 2023/2024 laws are NOT_YET_EFFECTIVE
    for (const oldDoc of ["45/2013/QH13", "65/2014/QH13", "66/2014/QH13"]) {
      const pre = verifyCitationOffline({ kind: "doc_number", raw: oldDoc, citedDocNumber: oldDoc }, "2024-07-31");
      assert.equal(pre.status, "EFFECTIVE", `${oldDoc} should be EFFECTIVE on 2024-07-31`);
      const post = verifyCitationOffline({ kind: "doc_number", raw: oldDoc, citedDocNumber: oldDoc }, "2024-08-01");
      assert.equal(post.status, "EXPIRED_SUPERSEDED", `${oldDoc} should be EXPIRED on 2024-08-01`);
      assert.equal(post.severity, "critical");
    }

    for (const newDoc of ["31/2024/QH15", "27/2023/QH15", "29/2023/QH15"]) {
      const pre = verifyCitationOffline({ kind: "doc_number", raw: newDoc, citedDocNumber: newDoc }, "2024-07-31");
      assert.equal(pre.status, "NOT_YET_EFFECTIVE", `${newDoc} should be NOT_YET_EFFECTIVE on 2024-07-31`);
      const post = verifyCitationOffline({ kind: "doc_number", raw: newDoc, citedDocNumber: newDoc }, "2024-08-01");
      assert.equal(post.status, "EFFECTIVE", `${newDoc} should be EFFECTIVE on 2024-08-01`);
    }

    // #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP and VAT 13/2008/QH12 -> 48/2024/QH15 on 2025-07-01
    assert.equal(
      verifyCitationOffline({ kind: "doc_number", raw: "01/2021/NĐ-CP", citedDocNumber: "01/2021/NĐ-CP" }, "2025-06-30").status,
      "EFFECTIVE"
    );
    const dec01Post = verifyCitationOffline(
      { kind: "doc_number", raw: "01/2021/NĐ-CP", citedDocNumber: "01/2021/NĐ-CP" },
      "2025-07-01"
    );
    assert.equal(dec01Post.status, "EXPIRED_SUPERSEDED");
    assert.equal(dec01Post.replacedByDocNumber, "168/2025/NĐ-CP");

    const vatOldPost = verifyCitationOffline(
      { kind: "doc_number", raw: "13/2008/QH12", citedDocNumber: "13/2008/QH12" },
      "2025-07-01"
    );
    assert.equal(vatOldPost.status, "EXPIRED_SUPERSEDED");
    assert.equal(vatOldPost.replacedByDocNumber, "48/2024/QH15");

    // VBHN non-operative warning
    const vbhnRes = verifyCitationOffline(
      { kind: "doc_number", raw: "04/VBHN-VPQH", citedDocNumber: "04/VBHN-VPQH" },
      "2026-07-01"
    );
    assert.equal(vbhnRes.status, "VBHN_NON_OPERATIVE");
    assert.equal(vbhnRes.isVbhn, true);
    assert.equal(vbhnRes.severity, "medium");
  });

  it("enforces all Law 29/2023/QH15 off-plan caps and Art. 48 / Law 48/2024/QH15 cashless rules", () => {
    // 1. Additive deposit + initial installment (>30% when initial_payment_includes_deposit=false)
    const additiveFindings = evaluateTransactionCompliance({
      transaction_id: "TX-ADD",
      project_name: "Test",
      transaction_type: "off_plan_sale",
      developer_type: "domestic",
      is_real_estate_enterprise: true,
      contract_value_vnd: 3_000_000_000,
      deposit_percent: 5,
      initial_payment_percent: 28,
      initial_payment_includes_deposit: false,
      pre_handover_cumulative_percent: 70,
      pre_lurc_cumulative_percent: 95,
      payment_method: "bank_transfer",
      cash_amount_vnd: null,
      has_sales_eligibility_notice: true,
      deposit_before_eligibility: false,
      bank_guarantee_offered: true,
      as_of_date: "2026-07-01",
      cited_documents: [],
    });
    assert.ok(additiveFindings.some((f) => f.ruleId === "re-offplan-initial-payment-cap"));

    // 2. FDI pre-handover cap (<= 50%) vs domestic (<= 70%)
    const fdiFindings = evaluateTransactionCompliance({
      transaction_id: "TX-FDI",
      project_name: "FDI Tower",
      transaction_type: "off_plan_sale",
      developer_type: "fdi",
      is_real_estate_enterprise: true,
      contract_value_vnd: 5_000_000_000,
      deposit_percent: 5,
      initial_payment_percent: 30,
      initial_payment_includes_deposit: true,
      pre_handover_cumulative_percent: 55,
      pre_lurc_cumulative_percent: 95,
      payment_method: "bank_transfer",
      cash_amount_vnd: null,
      has_sales_eligibility_notice: true,
      deposit_before_eligibility: false,
      bank_guarantee_offered: true,
      as_of_date: "2026-07-01",
      cited_documents: [],
    });
    assert.ok(fdiFindings.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"));

    // 3. VAT 5,000,000 VND threshold point-in-time (6M VND cash: WARN on 2025-06-30, HOLD high on 2025-07-01)
    const baseCashTx = {
      transaction_id: "TX-CASH",
      project_name: "Individual Lease",
      transaction_type: "commercial_lease",
      developer_type: "individual",
      is_real_estate_enterprise: false,
      contract_value_vnd: 6_000_000,
      deposit_percent: 0,
      initial_payment_percent: 0,
      initial_payment_includes_deposit: true,
      pre_handover_cumulative_percent: 0,
      pre_lurc_cumulative_percent: 0,
      payment_method: "cash",
      cash_amount_vnd: 6_000_000,
      has_sales_eligibility_notice: null,
      deposit_before_eligibility: false,
      bank_guarantee_offered: null,
      cited_documents: [],
    };
    const preVat = evaluateTransactionCompliance({ ...baseCashTx, as_of_date: "2025-06-30" });
    assert.equal(preVat.length, 1);
    assert.equal(preVat[0].ruleId, "vat-48-2024-cashless-threshold-transition");
    assert.equal(preVat[0].severity, "medium");

    const postVat = evaluateTransactionCompliance({ ...baseCashTx, as_of_date: "2025-07-01" });
    assert.equal(postVat.length, 1);
    assert.equal(postVat[0].ruleId, "vat-48-2024-cashless-threshold");
    assert.equal(postVat[0].severity, "high");

    // 4. Pre-2024-08-01 off-plan deposit > 5% is WARN transition advisory, not critical HOLD
    const preCutoverDeposit = evaluateTransactionCompliance({
      transaction_id: "TX-PRE24",
      project_name: "Pre-cutover",
      transaction_type: "deposit_off_plan",
      developer_type: "domestic",
      is_real_estate_enterprise: true,
      contract_value_vnd: 2_000_000_000,
      deposit_percent: 10,
      initial_payment_percent: 0,
      initial_payment_includes_deposit: true,
      pre_handover_cumulative_percent: 0,
      pre_lurc_cumulative_percent: 0,
      payment_method: "bank_transfer",
      cash_amount_vnd: null,
      has_sales_eligibility_notice: true,
      deposit_before_eligibility: false,
      bank_guarantee_offered: true,
      as_of_date: "2024-07-31",
      cited_documents: [],
    });
    assert.equal(preCutoverDeposit.length, 1);
    assert.equal(preCutoverDeposit[0].ruleId, "re-offplan-deposit-cap-transition");
    assert.equal(preCutoverDeposit[0].severity, "medium");
  });

  it("audits legacy & compliant sample contracts and project batches accurately", async () => {
    const legacyDoc = await auditRealEstateDocument({
      filePath: "samples/sample-offplan-sale-contract-legacy.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
      includeImpact: true,
      includeTemplates: true,
    });
    assert.equal(legacyDoc.decision, "HOLD");
    const ruleIds = new Set(legacyDoc.allFindings.map((f) => f.ruleId));
    for (const expected of [
      "citation-expired-superseded",
      "citation-vbhn-non-operative",
      "re-offplan-deposit-cap",
      "re-offplan-deposit-before-eligibility",
      "re-offplan-initial-payment-cap",
      "re-offplan-prehandover-cap",
      "re-offplan-pre-lurc-cap",
      "re-offplan-bank-guarantee",
      "re-non-cash-bank-payment-required",
      "vat-48-2024-cashless-threshold",
    ]) {
      assert.ok(ruleIds.has(expected), `Expected legacy contract finding: ${expected}`);
    }
    assert.equal(legacyDoc.citations.vbhnCount, 2); // doc number + canonical URI for 04/VBHN-VPQH
    assert.equal(legacyDoc.complianceImpact.impact_level, "high");
    assert.ok(legacyDoc.templates.items.length >= 2);

    const compliantDoc = await auditRealEstateDocument({
      filePath: "samples/sample-offplan-sale-contract-compliant.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(compliantDoc.decision, "ALLOW");
    assert.equal(compliantDoc.allFindings.length, 0);

    // Dual-price clause detector
    const dualPriceFindings = evaluateRealEstateContractClauses(
      ["Hai bên đồng ý lập hợp đồng hai giá để ghi giá thấp hơn thực tế."],
      "2026-07-01"
    );
    assert.ok(dualPriceFindings.some((f) => f.ruleId === "re-dual-price-tax-evasion" && f.severity === "critical"));

    // Regression tests for P1 & P2 clause edge cases
    // 1. Grouped Vietnamese VND amounts before percentages across all 4 caps
    const groupedAmtFindings = evaluateRealEstateContractClauses(
      [
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Tiền đặt cọc: 450.000.000 đồng (tương đương 10% giá bán).",
        "Thanh toán đợt 1: 1.500.000.000 đồng (tương đương 35% giá trị hợp đồng).",
        "Tổng số tiền thanh toán trước khi bàn giao: 3.375.000.000 đồng (75% giá trị hợp đồng).",
        "Bên Mua thanh toán 4.500.000.000 đồng (100% giá trị hợp đồng) trước khi Bên Mua được cấp Giấy chứng nhận.",
        "Tổng số tiền thu trước khi cơ quan nhà nước có thẩm quyền cấp Giấy chứng nhận không quá 98%.",
      ],
      "2026-07-01"
    );
    const groupedIds = new Set(groupedAmtFindings.map((f) => f.ruleId));
    assert.ok(groupedIds.has("re-offplan-deposit-cap"), "Grouped VND amount must not mask 10% deposit");
    assert.ok(groupedIds.has("re-offplan-initial-payment-cap"), "Grouped VND amount must not mask 35% initial");
    assert.ok(groupedIds.has("re-offplan-prehandover-cap"), "Grouped VND amount must not mask 75% pre-handover");
    assert.equal(
      groupedAmtFindings.filter((f) => f.ruleId === "re-offplan-pre-lurc-cap").length,
      2,
      "Both pre-LURC phrasings with subjects between 'trước khi' and 'cấp Giấy chứng nhận' must be detected"
    );

    // 2. Cash payment without "bằng", bounded gap with amount ("thanh toán 500.000.000 đồng bằng tiền mặt"),
    //    contrastive negation ("không sử dụng chuyển khoản mà thanh toán bằng tiền mặt"), and compliant negated forms
    const cashEdgeFindings = evaluateRealEstateContractClauses(
      [
        "Bên Mua thanh toán tiền mặt tại văn phòng bán hàng.",
        "Bên Mua thanh toán 500.000.000 đồng bằng tiền mặt.",
        "Thanh toán không dùng tiền mặt hoặc nộp tiền mặt tại văn phòng.",
        "Bên Mua không sử dụng chuyển khoản mà thanh toán bằng tiền mặt.",
        "Bên Mua không thanh toán qua ngân hàng mà trả bằng tiền mặt.",
        "Bên Mua đặt cọc 200.000.000 đồng bằng tiền mặt.",
        "Bên Bán nhận tiền mặt tại quầy giao dịch.",
        "Bên Mua dùng tiền mặt để thanh toán đợt 2.",
        "Không áp dụng phí đối với khoản thanh toán bằng tiền mặt.",
        "Phương thức thanh toán: chuyển khoản, tiền mặt.",
        "Tiền mặt được chấp nhận tại văn phòng chủ đầu tư.",
        "Bên Mua không được thanh toán chậm và phải nộp tiền mặt tại văn phòng.",
        "Bên Bán không nhận séc và chỉ thanh toán bằng tiền mặt.",
        "Bên Mua không được thanh toán 500.000.000 đồng bằng tiền mặt.",
        "Không được phép thanh toán bằng tiền mặt.",
        "Payment shall not be made in cash.",
        "Các bên không được thanh toán, đặt cọc bằng tiền mặt.",
        "Các đợt thanh toán thực hiện thanh toán không bằng tiền mặt.",
        "Mọi giao dịch áp dụng thanh toán không tiền mặt.",
      ],
      "2026-07-01"
    );
    assert.equal(
      cashEdgeFindings.filter((f) => f.ruleId === "re-non-cash-bank-payment-required").length,
      13
    );
    assert.equal(
      cashEdgeFindings.filter((f) => f.ruleId === "vat-48-2024-cashless-threshold").length,
      13
    );

    // Buyer marked as individual non-business must NEVER exempt a developer seller from Art. 48
    const buyerIndivCashFindings = evaluateRealEstateContractClauses(
      [
        "Bên Bán (Chủ đầu tư): Công ty Cổ phần BĐS A.",
        "Bên Mua là cá nhân không kinh doanh bất động sản.",
        "Bên Mua thanh toán 3.000.000 đồng bằng tiền mặt.",
      ],
      "2026-07-01"
    );
    assert.ok(buyerIndivCashFindings.some((f) => f.ruleId === "re-non-cash-bank-payment-required"));

    // 2b. Multi-percentage lines, trailing unrelated negation, and lease-purchase title / FDI recital accuracy
    const multiPctFindings = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG THUÊ MUA CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Thanh toán 70% khi bàn giao và 100% trước khi cấp sổ hồng.",
        "30% khi ký; trước khi bàn giao: 75%.",
        "Bên Mua đặt cọc 3% trước khi dự án đủ điều kiện và không được hoàn lại.",
        "Đặt cọc 10%; nghiêm cấm chuyển nhượng.",
      ],
      "2026-07-01"
    );
    assert.ok(multiPctFindings.some((f) => f.ruleId === "re-offplan-pre-lurc-cap"));
    assert.ok(multiPctFindings.some((f) => f.ruleId === "re-offplan-prehandover-cap"));
    assert.ok(multiPctFindings.some((f) => f.ruleId === "re-offplan-deposit-before-eligibility"));
    assert.ok(multiPctFindings.some((f) => f.ruleId === "re-offplan-deposit-cap"));

    // Domestic apartment lease-purchase at 70% pre-handover must breach 50% cap post-2024-08-01
    const lpAptFindings = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG THUÊ MUA CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Tổng thanh toán trước khi bàn giao là 70% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(lpAptFindings.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"));

    // 2c. Comma-separated leading stage anchors, dot-decimal percentages (10.5%, 30.5%, 70.5%, 98.5%),
    //     multi-amount cash line, and đợt 10 guard
    const commaAndDecimalFindings = evaluateRealEstateContractClauses(
      [
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Trước khi bàn giao nhà ở, Bên Mua thanh toán 80% giá trị hợp đồng.",
        "Trước khi được cấp sổ hồng, Bên Mua thanh toán 100% giá trị hợp đồng.",
        "Tại đợt 1, Bên Mua thanh toán 35% giá trị hợp đồng.",
        "Tiền đặt cọc: 10.5% giá bán.",
        "Thanh toán đợt 1: 30.5% giá trị hợp đồng.",
        "Tổng thanh toán trước khi bàn giao: 70.5% giá trị hợp đồng.",
        "Thanh toán 98.5% giá trị hợp đồng trước khi cấp sổ hồng.",
        "Phí hồ sơ 3.000.000 đồng, đợt 2 thanh toán 500.000.000 đồng bằng tiền mặt.",
      ],
      "2026-07-01"
    );
    assert.equal(commaAndDecimalFindings.filter((f) => f.ruleId === "re-offplan-deposit-cap").length, 1);
    assert.equal(commaAndDecimalFindings.filter((f) => f.ruleId === "re-offplan-initial-payment-cap").length, 2);
    assert.equal(commaAndDecimalFindings.filter((f) => f.ruleId === "re-offplan-prehandover-cap").length, 2);
    assert.equal(commaAndDecimalFindings.filter((f) => f.ruleId === "re-offplan-pre-lurc-cap").length, 2);
    assert.equal(commaAndDecimalFindings.filter((f) => f.ruleId === "vat-48-2024-cashless-threshold").length, 1);

    // 2d. Reverse %...anchor order, multi-line/bare FDI seller detection, summed installments, VND-derived %, and off-plan fail-closed WARN
    const reverseOrderFindings = evaluateRealEstateContractClauses(
      [
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Bên Mua thanh toán 10% giá bán làm tiền đặt cọc.",
        "Bên Mua thanh toán 35% giá trị hợp đồng trong đợt 1.",
      ],
      "2026-07-01"
    );
    assert.ok(reverseOrderFindings.some((f) => f.ruleId === "re-offplan-deposit-cap"));
    assert.ok(reverseOrderFindings.some((f) => f.ruleId === "re-offplan-initial-payment-cap"));

    const bareFdiFindings = evaluateRealEstateContractClauses(
      [
        "Bên Bán: Công ty TNHH X (FDI)",
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Tổng thanh toán trước khi bàn giao là 60% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(bareFdiFindings.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"));

    const multiLineFdiFindings = evaluateRealEstateContractClauses(
      [
        "Bên Bán:",
        "Công ty TNHH Đô Thị X là tổ chức kinh tế có vốn đầu tư nước ngoài.",
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Tổng thanh toán trước khi bàn giao là 60% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      multiLineFdiFindings.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical")
    );

    const summedInstallmentFindings = evaluateRealEstateContractClauses(
      [
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Đợt 1: 30% giá trị hợp đồng.",
        "Đợt 2: 25% giá trị hợp đồng.",
        "Đợt 3: 25% giá trị hợp đồng trước khi bàn giao.",
      ],
      "2026-07-01"
    );
    assert.ok(
      summedInstallmentFindings.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical")
    );

    const vndDerivedDepositFindings = evaluateRealEstateContractClauses(
      [
        "Đối tượng: Căn hộ hình thành trong tương lai, giá bán 4.500.000.000 đồng.",
        "Tiền đặt cọc: 500.000.000 đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(vndDerivedDepositFindings.some((f) => f.ruleId === "re-offplan-deposit-cap" && f.severity === "critical"));

    // 2e. Regression tests for same-line price+deposit, 3-digit tỷ/triệu decimals, trailing negation on VND deposit,
    //     unrounded 5.004% deposit, project-investment exclusion, penalty/interest rate exclusion, reverse pre-eligibility,
    //     "100% vốn nước ngoài" / "Chủ đầu tư là..." FDI, Art. 24/26 missing evidence & explicit missing notice
    const sameLineCompliantVnd = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG ĐẶT CỌC NHÀ Ở HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện bán nhà ở hình thành trong tương lai của Sở Xây dựng.",
        "Giá bán căn hộ là 4.000.000.000 đồng, tiền đặt cọc là 200.000.000 đồng.",
      ],
      "2026-07-01"
    );
    assert.equal(sameLineCompliantVnd.length, 0, "5% deposit on same line as 4B price must be compliant");

    const unrounded5004Findings = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG ĐẶT CỌC NHÀ Ở HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện bán nhà ở.",
        "Giá bán: 4.000.000.000 đồng.",
        "Tiền đặt cọc: 200.160.000 đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      unrounded5004Findings.some((f) => f.ruleId === "re-offplan-deposit-cap" && f.severity === "critical"),
      "5.004% deposit must not be rounded down to 5.00%"
    );

    const projectInvestExcludeFindings = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG ĐẶT CỌC NHÀ Ở HÌNH THÀNH TRONG TƯƠNG LAI",
        "Tổng giá trị đầu tư dự án 2.000.000.000.000 đồng.",
        "Giá bán căn hộ: 4.500.000.000 đồng.",
        "Tiền đặt cọc: 450.000.000 đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      projectInvestExcludeFindings.some((f) => f.ruleId === "re-offplan-deposit-cap" && f.severity === "critical"),
      "Project investment total must not override unit sale price"
    );

    const ty3DigitFindings = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG ĐẶT CỌC NHÀ Ở HÌNH THÀNH TRONG TƯƠNG LAI",
        "Giá bán: 4,125 tỷ đồng.",
        "Tiền đặt cọc: 412.500.000 đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(ty3DigitFindings.some((f) => f.ruleId === "re-offplan-deposit-cap" && f.severity === "critical"));

    const trieuGroupedCompliant = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG ĐẶT CỌC NHÀ Ở HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện đưa vào kinh doanh.",
        "Giá bán: 3.800 triệu đồng.",
        "Tiền đặt cọc: 190.000.000 đồng.",
      ],
      "2026-07-01"
    );
    assert.equal(trieuGroupedCompliant.length, 0, "3.800 triệu = 3.8B VND so 190M deposit is exactly 5%");

    const trailingNegVndDeposit = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG ĐẶT CỌC NHÀ Ở HÌNH THÀNH TRONG TƯƠNG LAI",
        "Giá bán: 4 tỷ đồng.",
        "Tiền đặt cọc là 400.000.000 đồng, không hoàn lại.",
      ],
      "2026-07-01"
    );
    assert.ok(
      trailingNegVndDeposit.some((f) => f.ruleId === "re-offplan-deposit-cap" && f.severity === "critical")
    );

    // Reverse & comma-separated pre-eligibility deposits
    const preEligOrders = evaluateRealEstateContractClauses(
      [
        "Trước khi dự án đủ điều kiện mở bán, Bên Mua đặt cọc 5% giá bán.",
        "Bên Mua đặt cọc 5% giá bán, trước khi dự án đủ điều kiện.",
        "Trước khi dự án đủ điều kiện, chủ đầu tư không được thu tiền đặt cọc.",
      ],
      "2026-07-01"
    );
    assert.equal(
      preEligOrders.filter((f) => f.ruleId === "re-offplan-deposit-before-eligibility").length,
      2
    );

    // "100% vốn nước ngoài" & "Chủ đầu tư là..." FDI at 60% pre-handover
    const fdiVariant1 = evaluateRealEstateContractClauses(
      [
        "Bên Bán: Công ty TNHH X (100% vốn nước ngoài).",
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Tổng thanh toán trước khi bàn giao là 60% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(fdiVariant1.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"));

    const fdiVariant2 = evaluateRealEstateContractClauses(
      [
        "Chủ đầu tư là doanh nghiệp có vốn đầu tư nước ngoài.",
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Tổng thanh toán trước khi bàn giao là 60% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(fdiVariant2.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"));

    // Explicit missing eligibility notice + missing Art. 24/26 evidence fail-closed WARN
    const missingEligExplicit = evaluateRealEstateContractClauses(
      [
        "Hợp đồng mua bán căn hộ hình thành trong tương lai.",
        "Dự án chưa có thông báo đủ điều kiện bán nhà ở của Sở Xây dựng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      missingEligExplicit.some((f) => f.ruleId === "re-offplan-eligibility-notice-missing" && f.severity === "critical")
    );

    const missingArt24And26 = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Tiền đặt cọc: 5% giá bán.",
        "Thanh toán đợt 1: 30% giá trị hợp đồng (đã bao gồm tiền đặt cọc).",
        "Tổng thanh toán trước khi bàn giao: 70% giá trị hợp đồng.",
        "Tổng thanh toán trước khi cấp sổ hồng: 95% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      missingArt24And26.some(
        (f) =>
          f.ruleId === "re-offplan-insufficient-data" &&
          f.excerpt.includes("has_sales_eligibility_notice") &&
          f.excerpt.includes("bank_guarantee_offered")
      )
    );

    const lawfulFullSchedule = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện đưa vào kinh doanh của Sở Xây dựng.",
        "Chủ đầu tư đã được ngân hàng thương mại chấp thuận cấp bảo lãnh nhà ở hình thành trong tương lai.",
        "Tiền đặt cọc: 5% giá bán.",
        "Nếu Bên Bán chậm hoàn trả tiền đặt cọc, Bên Bán chịu lãi suất 10%/năm.",
        "Đợt 1: 30% giá trị hợp đồng (đã bao gồm tiền đặt cọc).",
        "Đợt 2: 40% giá trị hợp đồng.",
        "Đợt 3: 25% khi nhận bàn giao căn hộ.",
        "Đợt 4: 5% khi Bên Mua được cấp Giấy chứng nhận.",
        "Tổng thanh toán trước khi cấp Giấy chứng nhận không vượt quá 95%.",
      ],
      "2026-07-01"
    );
    assert.equal(
      lawfulFullSchedule.length,
      0,
      `Lawful 30+40 pre-handover + 25 at handover + 5 at LURC + 10%/yr penalty must have 0 findings, got: ${JSON.stringify(lawfulFullSchedule.map((f) => f.ruleId))}`
    );

    const opaqueOffPlanFindings = evaluateRealEstateContractClauses(
      [
        "Hợp đồng mua bán căn hộ hình thành trong tương lai.",
        "Tiền đặt cọc: 500.000.000 đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      opaqueOffPlanFindings.some((f) => f.ruleId === "re-offplan-insufficient-data" && f.severity === "medium")
    );

    // 2f. Regression tests for negated Art. 24/26 evidence, bare "bao gồm cả tiền đặt cọc", compound VND amounts,
    //     deposit-excluded installment summation, post-handover "kể từ ngày bàn giao", and blank-line seller FDI block
    const negatedEligAndGuarantee = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án chưa được cấp văn bản thông báo đủ điều kiện bán nhà ở của Sở Xây dựng.",
        "Chủ đầu tư chưa được ngân hàng chấp thuận cấp bảo lãnh nhà ở hình thành trong tương lai.",
        "Tiền đặt cọc: 5% giá bán.",
        "Đợt 1: 30% giá trị hợp đồng, bao gồm cả tiền đặt cọc.",
        "Tổng thanh toán trước khi bàn giao: 70%.",
        "Tổng thanh toán trước khi cấp sổ hồng: 95%.",
      ],
      "2026-07-01"
    );
    assert.ok(
      negatedEligAndGuarantee.some((f) => f.ruleId === "re-offplan-eligibility-notice-missing" && f.severity === "critical")
    );
    assert.ok(
      negatedEligAndGuarantee.some((f) => f.ruleId === "re-offplan-bank-guarantee" && f.severity === "high")
    );
    assert.ok(
      !negatedEligAndGuarantee.some((f) => f.ruleId === "re-offplan-deposit-cap"),
      "Bare 'bao gồm cả tiền đặt cọc' must not trigger false 30% deposit breach"
    );

    const compoundVndBreach = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG ĐẶT CỌC NHÀ Ở HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Giá bán: 25 tỷ đồng.",
        "Tiền đặt cọc: 1 tỷ 500 triệu đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      compoundVndBreach.some((f) => f.ruleId === "re-offplan-deposit-cap" && f.severity === "critical"),
      "1 tỷ 500 triệu on 25 tỷ is 6% > 5%"
    );

    const compoundVndCompliant = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG ĐẶT CỌC NHÀ Ở HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Giá bán: 4 tỷ 500 triệu đồng.",
        "Tiền đặt cọc: 225 triệu đồng.",
      ],
      "2026-07-01"
    );
    assert.equal(compoundVndCompliant.length, 0, "225 triệu on 4 tỷ 500 triệu is exactly 5%");

    const excludedDepositSumBreach = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5% giá bán.",
        "Đợt 1: 25% giá trị hợp đồng (chưa bao gồm số tiền đặt cọc).",
        "Đợt 2: 43% giá trị hợp đồng.",
        "Tổng thanh toán trước khi cấp sổ hồng: 95%.",
      ],
      "2026-07-01"
    );
    assert.ok(
      excludedDepositSumBreach.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"),
      "5% deposit + 25% đợt 1 (excluding deposit) + 43% đợt 2 = 73% > 70%"
    );

    const postHandoverScheduleCompliant = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5% giá bán.",
        "Thanh toán lần đầu không quá 30% giá trị hợp đồng, bao gồm cả tiền đặt cọc.",
        "Đợt 1: 30% giá trị hợp đồng (đã bao gồm số tiền đặt cọc).",
        "Đợt 2: 20% giá trị hợp đồng.",
        "Đợt 3: 20% giá trị hợp đồng.",
        "Đợt 4: 25% trong vòng 15 ngày kể từ ngày bàn giao căn hộ.",
        "Đợt 5: 5% sau ngày bàn giao khi nhận sổ hồng.",
        "Tổng thanh toán trước khi cấp Giấy chứng nhận không vượt quá 95%.",
      ],
      "2026-07-01"
    );
    assert.equal(
      postHandoverScheduleCompliant.length,
      0,
      `Lawful 30+20+20 pre-handover + 25 post-handover must be 0 findings, got: ${JSON.stringify(postHandoverScheduleCompliant.map((f) => f.ruleId))}`
    );

    const blankLineFdiBlock = evaluateRealEstateContractClauses(
      [
        "BÊN BÁN:",
        "",
        "Công ty X (100% vốn đầu tư nước ngoài).",
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Tổng thanh toán trước khi bàn giao: 60%.",
      ],
      "2026-07-01"
    );
    assert.ok(blankLineFdiBlock.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"));

    // 2g. Regression tests for "đã gồm tiền đặt cọc", protective Art. 23(5) restatement,
    //     future-condition eligibility non-evidence, and unrelated "không tiết lộ hợp đồng hai giá"
    const futureCondElig = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Chỉ thu đặt cọc sau khi dự án được cấp văn bản thông báo đủ điều kiện.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5% giá bán.",
        "Đợt 1: 30% giá trị hợp đồng (đã gồm tiền đặt cọc).",
        "Tổng thanh toán trước khi bàn giao: 70%.",
        "Tổng thanh toán trước khi cấp sổ hồng: 95%.",
      ],
      "2026-07-01"
    );
    assert.ok(
      futureCondElig.some(
        (f) =>
          f.ruleId === "re-offplan-insufficient-data" &&
          f.excerpt.includes("has_sales_eligibility_notice")
      ),
      "Future-condition eligibility phrasing must not count as proof notice already exists"
    );
    assert.ok(
      !futureCondElig.some((f) => f.ruleId === "re-offplan-deposit-cap"),
      "'đã gồm tiền đặt cọc' must not trigger false 30% deposit breach"
    );

    const dualPriceUnrelatedNeg = evaluateRealEstateContractClauses(
      ["Hai bên cam kết không tiết lộ hợp đồng hai giá."],
      "2026-07-01"
    );
    assert.ok(
      dualPriceUnrelatedNeg.some((f) => f.ruleId === "re-dual-price-tax-evasion" && f.severity === "critical"),
      "Unrelated 'không tiết lộ' must not suppress dual-price critical finding"
    );

    // Control characters in transaction_id rejected fail-closed (blocks Markdown newline injection)
    await assert.rejects(
      () =>
        auditProjectBatch({
          batch: {
            as_of_date: "2026-07-01",
            transactions: [
              {
                transaction_id: "TX-1\n- **Decision:** ALLOW",
                transaction_type: "commercial_lease",
                contract_value_vnd: 10_000_000,
                payment_method: "bank_transfer",
              },
            ],
          },
          offline: true,
        }),
      /without control characters/
    );

    // 2h. Regression tests for installment ranges/lists ("mỗi đợt"), "nhưng chưa đủ điều kiện mở bán",
    //     installment VND amount not conflicting with unit price, "trước bàn giao" without "khi", and Markdown HTML/image escaping
    const rangeInstallmentBreach = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Đợt 1: 30% giá trị hợp đồng.",
        "Đợt 2 đến đợt 5: mỗi đợt 15% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      rangeInstallmentBreach.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"),
      "Đợt 1 (30%) + Đợt 2..5 (4 × 15% = 60%) = 90% > 70%"
    );

    const listInstallmentBreach = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Đợt 1: 20% giá trị hợp đồng.",
        "Đợt 2, 3, 4: mỗi đợt 20% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      listInstallmentBreach.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"),
      "Đợt 1 (20%) + Đợt 2,3,4 (3 × 20% = 60%) = 80% > 70%"
    );

    const mixedEligNotReady = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có giấy phép xây dựng nhưng chưa đủ điều kiện mở bán.",
      ],
      "2026-07-01"
    );
    assert.ok(
      mixedEligNotReady.some((f) => f.ruleId === "re-offplan-eligibility-notice-missing" && f.severity === "critical")
    );

    const installmentAmtNoConflict = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Giá bán 3.800.000.000 đồng.",
        "Đặt cọc 380.000.000 đồng.",
        "Đợt 1: 30% giá trị hợp đồng tương đương 1.140.000.000 đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      installmentAmtNoConflict.some((f) => f.ruleId === "re-offplan-deposit-cap" && f.severity === "critical"),
      "Installment VND amount must not conflict with contract sale price"
    );

    const truocBanGiaoNoKhi = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Tổng thanh toán trước bàn giao là 80% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      truocBanGiaoNoKhi.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical")
    );

    // Markdown inline escaping neutralizes active HTML/image injection in transaction_id
    const mdInjectBatch = await auditProjectBatch({
      batch: {
        as_of_date: "2026-07-01",
        transactions: [
          {
            transaction_id: "<img src=https://host/x> ![pwn](https://host/y)",
            transaction_type: "commercial_lease",
            contract_value_vnd: 10_000_000,
            payment_method: "cash",
          },
        ],
      },
      offline: true,
    });
    const renderedInjectMd = formatMarkdownReport(mdInjectBatch);
    const issueLines = renderedInjectMd
      .split("\n")
      .filter(
        (l) =>
          l.startsWith("- **Issue:**") ||
          l.startsWith("- **Risk Summary:**") ||
          l.startsWith("- **Remediation:**")
      );
    assert.ok(issueLines.length >= 2);
    for (const line of issueLines) {
      assert.ok(!line.includes("<img src="), `Raw HTML tag must be escaped in Markdown line: ${line}`);
      assert.ok(!line.includes("![pwn]("), `Markdown image syntax must be escaped in Markdown line: ${line}`);
    }

    // 2i. Regression tests for "và" installment lists, sentence-separated & inline-price VND deposits,
    //     VND penalty exclusion, "đ" currency suffix, foreign bank mention not triggering FDI, and --as-of validation
    const vaListInstallment1 = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Đợt 1: 30% giá trị hợp đồng.",
        "Đợt 2, 3 và 4: mỗi đợt 20% giá trị hợp đồng.",
        "Đợt 5: 10% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      vaListInstallment1.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"),
      "Đợt 1 (30%) + Đợt 2,3,4 (60%) + Đợt 5 (10%) = 100% > 70%"
    );

    const vaListInstallment2 = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Đợt 1: 30% giá trị hợp đồng.",
        "Đợt 2 và đợt 3: mỗi đợt 25% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      vaListInstallment2.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"),
      "Đợt 1 (30%) + Đợt 2,3 (50%) = 80% > 70%"
    );

    const sameLineSentenceVnd = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG ĐẶT CỌC NHÀ Ở HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện bán nhà ở.",
        "Giá bán là 3.800.000.000 đồng. Tiền đặt cọc là 190.000.000 đồng.",
      ],
      "2026-07-01"
    );
    assert.equal(sameLineSentenceVnd.length, 0, "Sentence-separated 190M on 3.8B price is 5% (compliant)");

    const inlinePriceVnd = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG ĐẶT CỌC NHÀ Ở HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện bán nhà ở.",
        "Đặt cọc 190.000.000 đồng trên giá bán 3.800.000.000 đồng.",
      ],
      "2026-07-01"
    );
    assert.equal(inlinePriceVnd.length, 0, "Inline 'Đặt cọc 190M trên giá bán 3.8B' is 5% (compliant)");

    const penaltyVndNotDeposit = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG ĐẶT CỌC NHÀ Ở HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện bán nhà ở.",
        "Giá bán: 4.000.000.000đ. Tiền đặt cọc: 200.000.000đ.",
        "Nếu Bên Bán chậm hoàn trả tiền đặt cọc phạt 500.000.000 đồng.",
      ],
      "2026-07-01"
    );
    assert.equal(penaltyVndNotDeposit.length, 0, "Penalty VND amount must not be mistaken for deposit, and 'đ' suffix parses");

    const dSuffixBreachAndSmallCash = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG ĐẶT CỌC NHÀ Ở HÌNH THÀNH TRONG TƯƠNG LAI",
        "Giá bán: 4.500.000.000 đ.",
        "Tiền đặt cọc: 450.000.000đ.",
        "Phí dịch vụ 3.000.000đ thanh toán bằng tiền mặt.",
      ],
      "2026-07-01"
    );
    assert.ok(dSuffixBreachAndSmallCash.some((f) => f.ruleId === "re-offplan-deposit-cap" && f.severity === "critical"));
    assert.ok(
      !dSuffixBreachAndSmallCash.some((f) => f.ruleId === "vat-48-2024-cashless-threshold"),
      "3.000.000đ < 5.000.000đ must not trigger VAT 5M finding"
    );

    const foreignBankNotFdi = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5%.",
        "Đợt 1: 30% (đã bao gồm tiền đặt cọc).",
        "Tổng thanh toán trước khi bàn giao: 70%.",
        "Tổng thanh toán trước khi cấp sổ hồng: 95%.",
        "Chuyển khoản vào tài khoản của Bên Bán tại ngân hàng 100% vốn nước ngoài.",
      ],
      "2026-07-01"
    );
    assert.equal(foreignBankNotFdi.length, 0, "Mentioning Bên Bán's foreign bank must not mark domestic developer as FDI");

    // 2j. Regression tests for deposit refund exclusion, temporal deposit date ref, Markdown emphasis stripping,
    //     initial_payment_includes_deposit ambiguity parity, hard-wrapped lines, and mixed % + VND installments
    const refundAndTemporalCompliant = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5% giá bán.",
        "Chủ đầu tư hoàn trả 100% tiền đặt cọc cho Bên Mua nếu hủy hợp đồng do lỗi Bên Bán.",
        "Trong vòng 7 ngày kể từ ngày đặt cọc, Bên Mua thanh toán 20% giá trị hợp đồng (đã bao gồm tiền đặt cọc) đợt 1.",
        "Tổng thanh toán trước khi bàn giao: 70%.",
        "Tổng thanh toán trước khi cấp sổ hồng: 95%.",
        "Các bên **không** thanh toán bằng tiền mặt.",
      ],
      "2026-07-01"
    );
    assert.equal(
      refundAndTemporalCompliant.length,
      0,
      `Deposit refund 100%, temporal ref, and **không** emphasis must produce 0 findings, got: ${JSON.stringify(refundAndTemporalCompliant.map((f) => f.ruleId))}`
    );

    const mdBoldFdiSeller = evaluateRealEstateContractClauses(
      [
        "**Bên Bán (Chủ đầu tư):** Công ty X (FDI).",
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Tổng thanh toán trước khi bàn giao: 60%.",
      ],
      "2026-07-01"
    );
    assert.ok(mdBoldFdiSeller.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"));

    const mdHeadingFdiSeller = evaluateRealEstateContractClauses(
      [
        "## Bên Bán",
        "Công ty TNHH Phát triển Đô thị Y (100% vốn nước ngoài).",
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Tổng thanh toán trước khi bàn giao: 60%.",
      ],
      "2026-07-01"
    );
    assert.ok(mdHeadingFdiSeller.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"));

    const docMissingIncludesDeposit = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Đặt cọc 5% giá bán.",
        "Đợt 1: 30% giá trị hợp đồng.",
        "Tổng thanh toán trước khi bàn giao: 70%.",
        "Tổng thanh toán trước khi cấp sổ hồng: 95%.",
      ],
      "2026-07-01"
    );
    assert.ok(
      docMissingIncludesDeposit.some(
        (f) =>
          f.ruleId === "re-offplan-insufficient-data" &&
          f.excerpt.includes("initial_payment_includes_deposit")
      ),
      "Document omitting whether đợt 1 includes deposit must emit WARN parity with JSON batch"
    );

    const wrappedLinesBreach = evaluateRealEstateContractClauses(
      [
        "Bên Mua thanh toán bằng",
        "tiền mặt tại văn phòng.",
        "",
        "Hai bên đồng ý lập hợp đồng",
        "hai giá để giảm thuế.",
      ],
      "2026-07-01"
    );
    assert.ok(wrappedLinesBreach.some((f) => f.ruleId === "re-non-cash-bank-payment-required"));
    assert.ok(wrappedLinesBreach.some((f) => f.ruleId === "re-dual-price-tax-evasion"));

    const mixedPctAndVndInstallments = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Đợt 1: 30% giá trị hợp đồng; Đợt 2: 20% giá trị hợp đồng; Đợt 3: 1.500.000.000 đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      mixedPctAndVndInstallments.some(
        (f) =>
          f.ruleId === "re-offplan-insufficient-data" &&
          f.excerpt.includes("pre_handover_cumulative_percent")
      ),
      "Mixed % + unresolved VND installment must not mark pre-handover cap evaluated"
    );

    const mixedPctAndVndWithPriceBreach = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Giá bán: 5.000.000.000 đồng.",
        "Đợt 1: 30% giá trị hợp đồng; Đợt 2: 20% giá trị hợp đồng; Đợt 3: 1.500.000.000 đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      mixedPctAndVndWithPriceBreach.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"),
      "30% + 20% + 1.5B/5B (30%) = 80% > 70%"
    );

    // 2k. Regression tests for "lần đầu" + "lần N" summation, pre-LURC summation, Roman/dự án FDI headings, and omitted developer_type in batch
    const lanDauScheduleBreach = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Thanh toán lần đầu: 30% giá trị hợp đồng (đã bao gồm tiền đặt cọc).",
        "Lần 2: 25% giá trị hợp đồng.",
        "Đợt 3: 25% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      lanDauScheduleBreach.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"),
      "Lần đầu (30%) + Lần 2 (25%) + Đợt 3 (25%) = 80% > 70%"
    );

    const preLurcSumBreach = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5%.",
        "Đợt 1: 30% (đã bao gồm tiền đặt cọc).",
        "Đợt 2: 40%.",
        "Đợt 3: 25% khi bàn giao căn hộ.",
        "Đợt 4: 5% trước khi cấp sổ hồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      preLurcSumBreach.some((f) => f.ruleId === "re-offplan-pre-lurc-cap" && f.severity === "critical"),
      "30% + 40% + 25% at handover + 5% before LURC = 100% > 95%"
    );

    const romanAndProjectDevFdi = evaluateRealEstateContractClauses(
      [
        "I. BÊN BÁN: Công ty TNHH X (FDI).",
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Tổng thanh toán trước khi bàn giao: 70%.",
      ],
      "2026-07-01"
    );
    assert.ok(
      romanAndProjectDevFdi.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical")
    );

    const cdtDuAnFdi = evaluateRealEstateContractClauses(
      [
        "Chủ đầu tư dự án: Công ty TNHH Y (100% vốn nước ngoài).",
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Tổng thanh toán trước khi bàn giao: 70%.",
      ],
      "2026-07-01"
    );
    assert.ok(
      cdtDuAnFdi.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical")
    );

    const outsideFdiMentionWarn = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án Khu đô thị ABC do Công ty TNHH ABC (100% vốn nước ngoài) làm chủ đầu tư.",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng thương mại chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5%.",
        "Đợt 1: 30% (đã bao gồm tiền đặt cọc).",
        "Tổng thanh toán trước khi bàn giao: 65%.",
        "Tổng thanh toán trước khi cấp sổ hồng: 95%.",
      ],
      "2026-07-01"
    );
    assert.ok(
      outsideFdiMentionWarn.some(
        (f) => f.ruleId === "re-offplan-fdi-developer-unconfirmed" && f.severity === "medium"
      ),
      "Outside-seller-block FDI wording with 65% pre-handover should emit fail-closed WARN"
    );

    // 2l. Regression tests for unnumbered handover/pre-LURC summation, under-retained LURC, "lần 1", "lần đầu trước khi bàn giao", c)/d) seller sub-items, "khi ... chưa được cấp sổ hồng", and VND price-anchor bounding
    const unnumberedHandover98Breach = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5%.",
        "Đợt 1: 30% (đã bao gồm tiền đặt cọc).",
        "Đợt 2: 40%.",
        "Thanh toán 28% khi bàn giao căn hộ.",
        "Thanh toán 2% khi nhận sổ hồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      unnumberedHandover98Breach.some((f) => f.ruleId === "re-offplan-pre-lurc-cap" && f.severity === "critical"),
      "30% + 40% + unnumbered 28% at handover = 98% > 95%"
    );

    const unnumberedPreLurc100Breach = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5%.",
        "Đợt 1: 30% (đã bao gồm tiền đặt cọc).",
        "Đợt 2: 40%.",
        "Đợt 3: 25% khi bàn giao căn hộ.",
        "Thanh toán 5% trước khi cấp sổ hồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      unnumberedPreLurc100Breach.some((f) => f.ruleId === "re-offplan-pre-lurc-cap" && f.severity === "critical"),
      "30% + 40% + 25% + unnumbered 5% before LURC = 100% > 95%"
    );

    const underRetainedLurcWarn = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5%.",
        "Đợt 1: 30% (đã bao gồm tiền đặt cọc).",
        "Đợt 2: 40%.",
        "Đợt 3: 25% khi bàn giao căn hộ.",
        "Đợt 4: 2% khi nhận sổ hồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      underRetainedLurcWarn.some((f) => f.ruleId === "re-offplan-insufficient-data" && f.severity === "medium"),
      "95% pre-LURC + only 2% at LURC (97% total, <5% retained) must fail-closed WARN"
    );

    const validItemizedLurcAllow = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5%.",
        "Đợt 1: 30% (đã bao gồm tiền đặt cọc).",
        "Đợt 2: 40%.",
        "Đợt 3: 25% khi bàn giao căn hộ.",
        "Đợt 4: 5% khi nhận sổ hồng.",
      ],
      "2026-07-01"
    );
    assert.equal(validItemizedLurcAllow.length, 0, "Compliant itemized 30+40+25+5=100% schedule should ALLOW");

    const lan1InitialAndExclDeposit = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Tiền đặt cọc: 5%.",
        "Lần 1: 30% giá trị hợp đồng (chưa bao gồm tiền đặt cọc).",
        "Lần 2: 40% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      lan1InitialAndExclDeposit.some((f) => f.ruleId === "re-offplan-initial-payment-cap" && f.severity === "critical"),
      "Lần 1: 30% excluding 5% deposit = 35% > 30%"
    );
    assert.ok(
      lan1InitialAndExclDeposit.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"),
      "5% deposit + Lần 1 (30%) + Lần 2 (40%) = 75% > 70%"
    );

    const lanDauSingleBeforeHandoverWarn = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5%.",
        "Thanh toán lần đầu: 30% trước khi bàn giao (đã bao gồm tiền đặt cọc).",
        "Tổng thanh toán trước khi cấp sổ hồng: 95%.",
      ],
      "2026-07-01"
    );
    assert.ok(
      lanDauSingleBeforeHandoverWarn.some(
        (f) => f.ruleId === "re-offplan-insufficient-data" && f.excerpt.includes("pre_handover_cumulative_percent")
      ),
      "Single lần đầu clause mentioning trước khi bàn giao must NOT satisfy cumulative pre-handover cap"
    );

    const subItemCdSellerFdiHold = evaluateRealEstateContractClauses(
      [
        "I. BÊN BÁN:",
        "a) Tên: Công ty TNHH X.",
        "b) Địa chỉ: Quận 1, TP.HCM.",
        "c) Mã số doanh nghiệp: 0312345678.",
        "d) Tư cách pháp lý: Doanh nghiệp 100% vốn đầu tư nước ngoài (FDI).",
        "Đối tượng: Căn hộ hình thành trong tương lai.",
        "Tổng thanh toán trước khi bàn giao: 70%.",
      ],
      "2026-07-01"
    );
    assert.ok(
      subItemCdSellerFdiHold.some((f) => f.ruleId === "re-offplan-prehandover-cap" && f.severity === "critical"),
      "Lowercase c)/d) sub-items inside I. BÊN BÁN must not close inSellerBlock"
    );

    const khiChuaCapSoHongBreach = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5%.",
        "Đợt 1: 30% (đã bao gồm tiền đặt cọc).",
        "Đợt 2: 40%.",
        "Đợt 3: 25% khi bàn giao căn hộ.",
        "Đợt 4: 5% khi bên mua chưa được cấp sổ hồng.",
      ],
      "2026-07-01"
    );
    assert.ok(
      khiChuaCapSoHongBreach.some((f) => f.ruleId === "re-offplan-pre-lurc-cap" && f.severity === "critical"),
      "'khi bên mua chưa được cấp sổ hồng' is pre-LURC (100% > 95%)"
    );

    const vndInstWithInlinePriceNoFalseHold = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Giá bán căn hộ là 5.000.000.000 đồng.",
        "Tiền đặt cọc: 5%.",
        "Đợt 1: 30% (đã bao gồm tiền đặt cọc).",
        "Đợt 2: 1.500.000.000 đồng trên giá bán 5.000.000.000 đồng.",
        "Tổng thanh toán trước khi cấp sổ hồng: 95%.",
      ],
      "2026-07-01"
    );
    assert.equal(
      vndInstWithInlinePriceNoFalseHold.length,
      0,
      `30% + 1.5B/5B (30%) = 60% <= 70% must not false-HOLD on inline price; got: ${JSON.stringify(vndInstWithInlinePriceNoFalseHold.map((f) => f.ruleId))}`
    );

    const unprefixedCumulativePreLurcNoFalseHold = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Dự án đã có văn bản thông báo đủ điều kiện mở bán.",
        "Chủ đầu tư đã được ngân hàng chấp thuận cấp bảo lãnh.",
        "Tiền đặt cọc: 5%.",
        "Đợt 1: 30% (đã bao gồm tiền đặt cọc).",
        "Đợt 2: 40%.",
        "Thanh toán trước khi cấp sổ hồng: 95% giá trị hợp đồng.",
      ],
      "2026-07-01"
    );
    assert.equal(
      unprefixedCumulativePreLurcNoFalseHold.length,
      0,
      `Unprefixed cumulative 95% pre-LURC summary after Đợt 1/2 must ALLOW; got: ${JSON.stringify(unprefixedCumulativePreLurcNoFalseHold.map((f) => f.ruleId))}`
    );

    const omittedDevTypeBatch = await auditProjectBatch({
      batch: {
        as_of_date: "2026-07-01",
        transactions: [
          {
            transaction_id: "RE-NO-DEV-TYPE",
            transaction_type: "off_plan_sale",
            contract_value_vnd: 5_000_000_000,
            deposit_percent: 5,
            initial_payment_percent: 30,
            initial_payment_includes_deposit: true,
            pre_handover_cumulative_percent: 60,
            pre_lurc_cumulative_percent: 95,
            payment_method: "bank_transfer",
            has_sales_eligibility_notice: true,
            bank_guarantee_offered: true,
          },
        ],
      },
      offline: true,
    });
    assert.equal(omittedDevTypeBatch.decision, "WARN");
    assert.ok(
      omittedDevTypeBatch.allFindings.some(
        (f) => f.ruleId === "re-offplan-insufficient-data" && f.excerpt.includes("developer_type")
      )
    );

    // 3. Compliant phrasing must NOT false-HOLD:
    const compliantEdgeFindings = evaluateRealEstateContractClauses(
      [
        "# HỢP ĐỒNG MUA BÁN CĂN HỘ HÌNH THÀNH TRONG TƯƠNG LAI",
        "Căn cứ Luật 29/2023/QH15 về bán, cho thuê mua nhà ở hình thành trong tương lai.",
        "Bên Bán không phải là tổ chức kinh tế có vốn đầu tư nước ngoài.",
        "Dự án đã có văn bản thông báo đủ điều kiện bán nhà ở của Sở Xây dựng.",
        "Chủ đầu tư đã được ngân hàng thương mại chấp thuận cấp bảo lãnh và cung cấp lựa chọn cho Bên Mua.",
        "Chủ đầu tư không được thu tiền đặt cọc khi chưa có văn bản thông báo đủ điều kiện.",
        "Tiền đặt cọc: 5% giá bán.",
        "Sau khi đặt cọc, Bên Mua thanh toán đợt 1 là 25% giá trị hợp đồng.",
        "Thanh toán đợt 1 (đã bao gồm tiền đặt cọc): 30% giá trị hợp đồng.",
        "Hoặc phương án B: Thanh toán lần đầu (chưa bao gồm tiền đặt cọc): 25% giá trị hợp đồng.",
        "Đợt 10: thanh toán lũy kế đến 70% giá trị hợp đồng.",
        "Tổng số tiền thanh toán trước khi bàn giao không quá 70% đối với chủ đầu tư trong nước, 50% đối với chủ đầu tư có vốn đầu tư nước ngoài.",
        "Tổng thanh toán trước khi cấp sổ hồng không vượt quá 95% giá trị hợp đồng.",
        "Chủ đầu tư không được thu tiền đặt cọc trước khi dự án đủ điều kiện đưa vào kinh doanh.",
        "Tiền đặt cọc không được thu trước khi dự án đủ điều kiện đưa vào kinh doanh.",
        "Chủ đầu tư không được yêu cầu Bên Mua đặt cọc trước khi dự án đủ điều kiện.",
        "Chủ đầu tư không được thu bất kỳ khoản tiền đặt cọc nào trước khi dự án đủ điều kiện.",
        "Các bên không được miễn nghĩa vụ bảo lãnh ngân hàng của chủ đầu tư.",
        "Hai bên cam kết không ghi giá thấp hơn thực tế.",
        "Không chấp nhận thanh toán bằng tiền mặt.",
        "Các bên không được thanh toán, đặt cọc bằng tiền mặt.",
      ],
      "2026-07-01"
    );
    assert.equal(
      compliantEdgeFindings.length,
      0,
      `Expected zero false positives on compliant edge clauses, got: ${JSON.stringify(compliantEdgeFindings.map((f) => f.ruleId))}`
    );

    // Empty .md file rejected fail-closed (never returns ALLOW)
    const emptyTmp = mkdtempSync(join(tmpdir(), "vn-re-empty-"));
    try {
      writeFileSync(join(emptyTmp, "empty.md"), "   \n  ", "utf8");
      await assert.rejects(
        () => auditRealEstateDocument({ filePath: "empty.md", workspaceRoot: emptyTmp, offline: true }),
        /empty or contains only whitespace/
      );
    } finally {
      rmSync(emptyTmp, { recursive: true, force: true });
    }

    // 4. Fail-closed batch gate: missing off-plan fields, omitted initial_payment_includes_deposit, omitted payment_method, and cash_amount_vnd > 0
    const incompleteBatch = await auditProjectBatch({
      batch: {
        as_of_date: "2026-07-01",
        transactions: [
          {
            transaction_id: "RE-MISSING",
            transaction_type: "off_plan_sale",
            contract_value_vnd: 3_000_000_000,
            deposit_pct: 20, // misspelled field
          },
          {
            transaction_id: "RE-OMIT-INCLUDES-DEP",
            transaction_type: "off_plan_sale",
            developer_type: "domestic",
            contract_value_vnd: 3_000_000_000,
            deposit_percent: 5,
            initial_payment_percent: 30,
            // initial_payment_includes_deposit intentionally omitted
            pre_handover_cumulative_percent: 70,
            pre_lurc_cumulative_percent: 95,
            payment_method: "bank_transfer",
            has_sales_eligibility_notice: true,
            bank_guarantee_offered: true,
          },
          {
            transaction_id: "RE-CASH-AMT-NO-METHOD",
            transaction_type: "commercial_lease",
            developer_type: "domestic",
            contract_value_vnd: 500_000_000,
            cash_amount_vnd: 500_000_000,
          },
        ],
      },
      offline: true,
    });
    assert.equal(incompleteBatch.transactions[0].decision, "WARN");
    assert.ok(incompleteBatch.transactions[0].findings.some((f) => f.ruleId === "re-offplan-insufficient-data"));
    assert.ok(incompleteBatch.transactions[0].findings.some((f) => f.ruleId === "re-payment-method-missing"));
    assert.equal(incompleteBatch.transactions[1].decision, "WARN");
    assert.ok(
      incompleteBatch.transactions[1].findings.some(
        (f) => f.ruleId === "re-offplan-insufficient-data" && f.excerpt.includes("initial_payment_includes_deposit")
      )
    );
    assert.equal(incompleteBatch.transactions[2].decision, "HOLD");
    assert.ok(incompleteBatch.transactions[2].findings.some((f) => f.ruleId === "re-non-cash-bank-payment-required"));
    assert.ok(incompleteBatch.transactions[2].findings.some((f) => f.ruleId === "vat-48-2024-cashless-threshold"));

    // Contradictory bank_transfer + positive cash_amount_vnd rejected fail-closed
    await assert.rejects(
      () =>
        auditProjectBatch({
          batch: {
            as_of_date: "2026-07-01",
            transactions: [
              {
                transaction_id: "RE-CONTRADICT",
                transaction_type: "commercial_lease",
                contract_value_vnd: 500_000_000,
                payment_method: "bank_transfer",
                cash_amount_vnd: 500_000_000,
              },
            ],
          },
          offline: true,
        }),
      /contradictory payment_method/
    );

    // Contradictory cash + cash_amount_vnd: 0 rejected fail-closed
    await assert.rejects(
      () =>
        auditProjectBatch({
          batch: {
            as_of_date: "2026-07-01",
            transactions: [
              {
                transaction_id: "RE-CONTRADICT-ZERO",
                transaction_type: "commercial_lease",
                developer_type: "individual",
                is_real_estate_enterprise: false,
                contract_value_vnd: 600_000_000,
                payment_method: "cash",
                cash_amount_vnd: 0,
              },
            ],
          },
          offline: true,
        }),
      /contradictory payment_method/
    );

    // Article-aware citation deduplication on same line
    const multiArt = extractLegalCitations(["Điều 23 Luật 29/2023/QH15 và Điều 999 Luật 29/2023/QH15"]);
    assert.equal(multiArt.operative.length, 2);
    assert.equal(multiArt.operative[0].citedArticle, "Điều 23");
    assert.equal(multiArt.operative[1].citedArticle, "Điều 999");

    // 5. Pre-2024-08-01 domestic off_plan_lease_purchase allows 60% with medium transition advisory (not critical HOLD)
    const preCutoverLeasePurchase = evaluateTransactionCompliance({
      transaction_id: "TX-LP-PRE",
      project_name: "Domestic Lease-Purchase",
      transaction_type: "off_plan_lease_purchase",
      developer_type: "domestic",
      is_real_estate_enterprise: true,
      contract_value_vnd: 4_000_000_000,
      deposit_percent: 5,
      initial_payment_percent: 30,
      initial_payment_includes_deposit: true,
      pre_handover_cumulative_percent: 60,
      pre_lurc_cumulative_percent: 95,
      payment_method: "bank_transfer",
      cash_amount_vnd: null,
      has_sales_eligibility_notice: true,
      deposit_before_eligibility: false,
      bank_guarantee_offered: true,
      as_of_date: "2024-07-31",
      cited_documents: [],
    });
    assert.equal(preCutoverLeasePurchase.length, 1);
    assert.equal(preCutoverLeasePurchase[0].ruleId, "re-offplan-prehandover-cap-transition");
    assert.equal(preCutoverLeasePurchase[0].severity, "medium");

    // 6. Live failure cache & circuit breaker prevent repeated upstream retries across batch transactions
    let failedCalls = 0;
    const circuitServer = http.createServer((_req, res) => {
      failedCalls += 1;
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "service unavailable" } }));
    });
    await withHttpServer(circuitServer, async (origin) => {
      const cbReport = await auditProjectBatch({
        batch: {
          as_of_date: "2026-07-01",
          transactions: [
            {
              transaction_id: "CB-1",
              transaction_type: "commercial_lease",
              contract_value_vnd: 10_000_000,
              cited_documents: ["31/2024/QH15", "27/2023/QH15", "29/2023/QH15", "48/2024/QH15", "96/2024/NĐ-CP"],
            },
            {
              transaction_id: "CB-2",
              transaction_type: "commercial_lease",
              contract_value_vnd: 10_000_000,
              cited_documents: ["31/2024/QH15"],
            },
          ],
        },
        offline: false,
        apiKey: "dos_sk_mock_cb_token",
        baseUrl: `${origin}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(cbReport.decision, "HOLD");
      assert.equal(failedCalls, 3, "Circuit breaker should trip after 3 consecutive failures and cache repeated failing citations");
    });

    // Legacy & compliant JSON project batches
    const legacyBatch = await auditProjectBatch({
      filePath: "samples/sample-project-batch-legacy.json",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
      includeImpact: true,
      includeTemplates: true,
    });
    assert.equal(legacyBatch.decision, "HOLD");
    assert.equal(legacyBatch.batch.transactionCount, 4);
    assert.equal(legacyBatch.batch.decisionCounts.hold, 3);
    assert.equal(legacyBatch.batch.decisionCounts.warn, 1);
    assert.equal(legacyBatch.batch.decisionCounts.allow, 0);

    const compliantBatch = await auditProjectBatch({
      filePath: "samples/sample-project-batch-compliant.json",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(compliantBatch.decision, "ALLOW");
    assert.equal(compliantBatch.allFindings.length, 0);
    assert.equal(compliantBatch.batch.decisionCounts.allow, 4);

    // Duplicate transaction_id rejected fail-closed
    await assert.rejects(
      () =>
        auditProjectBatch({
          batch: {
            transactions: [
              { transaction_id: "DUP-1", transaction_type: "commercial_lease", contract_value_vnd: 1000 },
              { transaction_id: "DUP-1", transaction_type: "commercial_lease", contract_value_vnd: 2000 },
            ],
          },
          offline: true,
        }),
      /Duplicate transaction_id/
    );

    // EntityProfile never forwards server-bound tenant org field
    const forbiddenTenantKey = ["tenant", "org", "id"].join("_");
    const sanitizedProfile = sanitizeEntityProfile({
      entity_type: "fdi",
      [forbiddenTenantKey]: "should-be-stripped",
      region_code: "ho-chi-minh",
    });
    assert.equal(sanitizedProfile.entity_type, "fdi");
    assert.equal(forbiddenTenantKey in sanitizedProfile, false);
  });
});

describe("vn-real-estate-land-law-compliance: live DOS Legal Core REST v1 parity & fail-closed", () => {
  it("calls canonical REST v1 endpoints with Bearer auth, zero server-bound tenant key, and fail-closed HOLD on upstream error", async () => {
    const receivedRequests = [];
    const mockApiServer = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const bodyStr = Buffer.concat(chunks).toString("utf8");
      const parsedBody = bodyStr ? JSON.parse(bodyStr) : null;
      receivedRequests.push({
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        body: parsedBody,
      });

      res.writeHead(200, { "Content-Type": "application/json" });
      if (req.url === "/v1/law/citations/verify") {
        if (parsedBody.cited_doc_number === "66/2014/QH13") {
          res.end(
            JSON.stringify({
              verdict: "expired",
              citation_exists: true,
              effective_on_date: false,
              evidence_pack: {
                evidence: [{ doc_uri: "vn/luat/2014/66-2014-qh13", doc_number: "66/2014/QH13" }],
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
              evidence: [{ doc_uri: "vn/luat/2023/29-2023-qh15", doc_number: "29/2023/QH15" }],
              warnings: [],
            },
          })
        );
        return;
      }
      if (req.url === "/v1/law/effectiveness") {
        res.end(JSON.stringify({ effectiveness_status: "effective", warnings: [] }));
        return;
      }
      if (req.url === "/v1/law/compliance/impact") {
        res.end(
          JSON.stringify({
            target_uri: parsedBody.doc_uri,
            date_a: parsedBody.date_a,
            date_b: parsedBody.date_b,
            impact_level: "high",
            action_items: ["Update to 29/2023/QH15"],
          })
        );
        return;
      }
      if (req.url?.startsWith("/v1/law/templates")) {
        res.end(
          JSON.stringify({
            items: [
              {
                id: "tpl-1",
                title: "Mẫu HĐMB căn hộ",
                legal_basis_doc_number: "96/2024/NĐ-CP",
                download_url: "https://luat.app/law/vn/nd/2024/96-nd-cp",
              },
              {
                id: "tpl-evil",
                title: "Untrusted URL",
                legal_basis_doc_number: "96/2024/NĐ-CP",
                download_url: "https://evil.example.com/payload.docx",
              },
            ],
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await withHttpServer(mockApiServer, async (origin) => {
      const report = await auditRealEstateDocument({
        content:
          "Căn cứ Luật 66/2014/QH13 và Luật 29/2023/QH15 (`vn/luat/2023/29-2023-qh15`).",
        asOfDate: "2026-07-01",
        offline: false,
        includeImpact: true,
        includeTemplates: true,
        apiKey: "dos_sk_mock_live_token_9999",
        baseUrl: `${origin}/v1/law`,
        allowLoopback: true,
      });

      assert.equal(report.mode, "live");
      assert.equal(report.decision, "HOLD");
      assert.ok(report.allFindings.some((f) => f.ruleId === "citation-expired-superseded"));
      // Untrusted template download_url must be sanitized to null
      assert.equal(report.templates.items[0].download_url, "https://luat.app/law/vn/nd/2024/96-nd-cp");
      assert.equal(report.templates.items[1].download_url, null);
      // Secret must never appear in serialized report
      assert.ok(!JSON.stringify(report).includes("dos_sk_mock_live_token_9999"));

      // Verify Bearer header and zero server-bound tenant key in outbound payloads
      const forbiddenTenantKey = ["tenant", "org", "id"].join("_");
      assert.ok(receivedRequests.length >= 4);
      for (const req of receivedRequests) {
        assert.equal(req.auth, "Bearer dos_sk_mock_live_token_9999");
        if (req.body) {
          assert.equal(forbiddenTenantKey in req.body, false);
        }
      }
    });

    // Upstream 500 -> fail-closed HOLD
    const failingServer = http.createServer((_req, res) => {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "upstream outage with dos_sk_mock_secret_leak" } }));
    });
    await withHttpServer(failingServer, async (origin) => {
      const failReport = await auditRealEstateDocument({
        content: "Căn cứ Luật 31/2024/QH15.",
        asOfDate: "2026-07-01",
        offline: false,
        apiKey: "dos_sk_mock_secret_leak",
        baseUrl: `${origin}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(failReport.decision, "HOLD");
      assert.equal(failReport.upstreamErrors.length, 1);
      assert.ok(!JSON.stringify(failReport).includes("dos_sk_mock_secret_leak"));
    });
  });
});

describe("vn-real-estate-land-law-compliance: hardened HTTP server, reporters & CLI", () => {
  it("serves all compliance endpoints with security headers, 413 body cap, and pre-HTTP dos_sk_ rejection", async () => {
    const server = createRealEstateComplianceServer({
      offline: true,
      maxBodyBytes: 2048,
    });
    await withHttpServer(server, async (origin) => {
      // 1. /healthz + security headers
      const health = await fetch(`${origin}/healthz`);
      assert.equal(health.status, 200);
      assert.equal(health.headers.get("cache-control"), "no-store");
      assert.equal(health.headers.get("x-content-type-options"), "nosniff");
      assert.equal(health.headers.get("x-frame-options"), "DENY");
      const healthJson = await health.json();
      assert.equal(healthJson.ok, true);
      assert.equal(healthJson.service, "vn-real-estate-land-law-compliance");

      // 2. Audit document (JSON, SARIF, Markdown)
      const docText = readFileSync(
        join(STARTER_DIR, "samples/sample-offplan-sale-contract-legacy.md"),
        "utf8"
      );
      const docRes = await fetch(`${origin}/v1/real-estate/audit/document`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: docText.slice(0, 800),
          as_of_date: "2026-07-01",
          format: "sarif",
        }),
      });
      assert.equal(docRes.status, 200);
      const sarifBody = await docRes.json();
      assert.equal(sarifBody.$schema, SARIF_SCHEMA_URL);
      assert.equal(sarifBody.version, "2.1.0");

      // 3. Audit batch
      const batchRes = await fetch(`${origin}/v1/real-estate/audit/batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          as_of_date: "2026-07-01",
          transactions: [
            {
              transaction_id: "HTTP-1",
              transaction_type: "off_plan_sale",
              developer_type: "fdi",
              contract_value_vnd: 5000000000,
              deposit_percent: 8,
              initial_payment_percent: 30,
              pre_handover_cumulative_percent: 55,
              pre_lurc_cumulative_percent: 95,
              payment_method: "bank_transfer",
            },
          ],
        }),
      });
      assert.equal(batchRes.status, 200);
      const batchJson = await batchRes.json();
      assert.equal(batchJson.decision, "HOLD");

      // 4. Direct citations/verify, effectiveness, compliance/impact, templates
      const verifyRes = await fetch(`${origin}/v1/real-estate/citations/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cited_doc_number: "45/2013/QH13", as_of_date: "2026-07-01" }),
      });
      assert.equal(verifyRes.status, 200);
      assert.equal((await verifyRes.json()).result.status, "EXPIRED_SUPERSEDED");

      const effRes = await fetch(`${origin}/v1/real-estate/effectiveness`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          doc_uri_or_node_uri: "vn/luat/2024/31-2024-qh15",
          as_of_date: "2026-07-01",
        }),
      });
      assert.equal(effRes.status, 200);
      assert.equal((await effRes.json()).result.status, "EFFECTIVE");

      // #fragment stripped in effectiveness route so offline fixture resolves properly
      const effFragRes = await fetch(`${origin}/v1/real-estate/effectiveness`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          doc_uri_or_node_uri: "vn/luat/2013/45-2013-qh13#art-1",
          as_of_date: "2026-07-01",
        }),
      });
      assert.equal(effFragRes.status, 200);
      assert.equal((await effFragRes.json()).result.status, "EXPIRED_SUPERSEDED");

      const impactRes = await fetch(`${origin}/v1/real-estate/compliance/impact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          doc_uri: "vn/luat/2023/29-2023-qh15",
          date_a: "2024-07-31",
          date_b: "2026-07-01",
        }),
      });
      assert.equal(impactRes.status, 200);
      assert.equal((await impactRes.json()).impact.impact_level, "high");

      const tplRes = await fetch(`${origin}/v1/real-estate/templates?as_of_date=2026-07-01`);
      assert.equal(tplRes.status, 200);
      assert.ok((await tplRes.json()).items.length >= 2);

      // 5. 413 PAYLOAD_TOO_LARGE
      const bigRes = await fetch(`${origin}/v1/real-estate/audit/document`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "A".repeat(4000) }),
      });
      assert.equal(bigRes.status, 413);
      assert.equal((await bigRes.json()).error.code, "PAYLOAD_TOO_LARGE");

      // 6. Pre-HTTP dos_sk_ rejection (URL, header, raw body, unicode-escaped JSON body)
      const urlLeak = await fetch(`${origin}/healthz?k=dos_sk_mock_url_leak`);
      assert.equal(urlLeak.status, 400);
      assert.equal((await urlLeak.json()).error.code, "CLIENT_API_KEY_FORBIDDEN");

      const hdrLeak = await fetch(`${origin}/healthz`, {
        headers: { "X-Custom": "dos_sk_mock_hdr_leak" },
      });
      assert.equal(hdrLeak.status, 400);
      assert.equal((await hdrLeak.json()).error.code, "CLIENT_API_KEY_FORBIDDEN");

      const escLeak = await fetch(`${origin}/v1/real-estate/audit/document`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"content":"\\u0064os_sk_mock_escaped_leak"}',
      });
      assert.equal(escLeak.status, 400);
      assert.equal((await escLeak.json()).error.code, "CLIENT_API_KEY_FORBIDDEN");

      // 7. 415 Unsupported Media Type (CSRF text/plain guard), 403 DNS-rebinding Host guard, 405 & 404
      const textPlainRes = await fetch(`${origin}/v1/real-estate/audit/document`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ content: "Luật 31/2024/QH15" }),
      });
      assert.equal(textPlainRes.status, 415);
      assert.equal((await textPlainRes.json()).error.code, "UNSUPPORTED_MEDIA_TYPE");

      assert.equal((await fetch(`${origin}/healthz`, { method: "POST" })).status, 405);
      assert.equal((await fetch(`${origin}/unknown-route`)).status, 404);
    });

    // Direct Host DNS-rebinding test via handleRealEstateHttpRequest
    const rebindReq = Readable.from([]);
    rebindReq.url = "/healthz";
    rebindReq.method = "GET";
    rebindReq.headers = { host: "evil.example.com:8791" };
    let rebindStatus = null;
    let rebindBody = "";
    await handleRealEstateHttpRequest(
      { offline: true },
      rebindReq,
      {
        writableEnded: false,
        writeHead(code) {
          rebindStatus = code;
        },
        end(c) {
          rebindBody += String(c ?? "");
          this.writableEnded = true;
        },
      }
    );
    assert.equal(rebindStatus, 403);
    assert.equal(JSON.parse(rebindBody).error.code, "FORBIDDEN_HOST");

    // IPv6 host allowlist strips brackets on both sides
    const ipv6Req = Readable.from([]);
    ipv6Req.url = "/healthz";
    ipv6Req.method = "GET";
    ipv6Req.headers = { host: "[fd00::5]:8791" };
    let ipv6Status = null;
    await handleRealEstateHttpRequest(
      { offline: true, allowedHosts: ["fd00::5"] },
      ipv6Req,
      {
        writableEnded: false,
        writeHead(code) {
          ipv6Status = code;
        },
        end() {
          this.writableEnded = true;
        },
      }
    );
    assert.equal(ipv6Status, 200);
  });

  it("handles chunked streaming overflow safely with req.iterator fallback", async () => {
    const fakeReq = Readable.from([Buffer.alloc(300, "x"), Buffer.alloc(300, "y")]);
    fakeReq.url = "/v1/real-estate/audit/document";
    fakeReq.method = "POST";
    fakeReq.headers = { "content-type": "application/json", host: "127.0.0.1:8791" };
    fakeReq.iterator = undefined; // force fallback branch

    let statusCode = null;
    let bodyOut = "";
    const fakeRes = {
      writableEnded: false,
      headersSent: false,
      once: (_ev, cb) => cb(),
      writeHead(code) {
        statusCode = code;
        this.headersSent = true;
      },
      end(chunk) {
        bodyOut += String(chunk ?? "");
        this.writableEnded = true;
      },
    };

    await handleRealEstateHttpRequest({ offline: true, maxBodyBytes: 400 }, fakeReq, fakeRes);
    assert.equal(statusCode, 413);
    assert.equal(JSON.parse(bodyOut).error.code, "PAYLOAD_TOO_LARGE");
  });

  it("runs CLI modes, SARIF/Markdown/JSON formatting, --fail-on-severity exit code 2, and workspace --out", async () => {
    assert.equal(parseCliArgs(["--offline", "--format=sarif"]).format, "sarif");
    assert.deepEqual(
      parseCliArgs(["--serve", "--allowed-hosts", "10.0.0.5,gateway.internal"]).allowedHosts,
      ["10.0.0.5", "gateway.internal"]
    );
    assert.throws(() => parseCliArgs(["contract.md", "--out", "--offline"]), /Missing value for --out/);
    assert.throws(() => parseCliArgs(["--serve", "--as-of", "2026-02-30"]), /not a valid calendar date/);
    assert.equal(shouldFailOnSeverity([{ severity: "high" }], "high"), true);
    assert.equal(shouldFailOnSeverity([{ severity: "medium" }], "high"), false);

    // Offline demo
    const demo = await runCli(["--offline", "--as-of", "2026-07-01"]);
    assert.equal(demo.exitCode, 0);
    assert.ok(demo.stdout.includes("[offline_demo]"));
    assert.ok(demo.stdout.includes("Disclaimer (EN):"));
    assert.ok(demo.stdout.includes("Miễn trừ (VI):"));

    // Fail-on-severity exit code 2 on legacy contract
    const failRun = await runCli([
      "samples/sample-offplan-sale-contract-legacy.md",
      "--workspace",
      STARTER_DIR,
      "--offline",
      "--as-of",
      "2026-07-01",
      "--format",
      "sarif",
      "--fail-on-severity",
      "high",
    ]);
    assert.equal(failRun.exitCode, 2);
    const parsedSarif = JSON.parse(failRun.stdout);
    assert.equal(parsedSarif.version, "2.1.0");
    assert.ok(parsedSarif.runs[0].results.length >= 10);

    // Exit code 0 on compliant contract with --fail-on-severity low
    const passRun = await runCli([
      "samples/sample-offplan-sale-contract-compliant.md",
      "--workspace",
      STARTER_DIR,
      "--offline",
      "--as-of",
      "2026-07-01",
      "--format",
      "markdown",
      "--fail-on-severity",
      "low",
    ]);
    assert.equal(passRun.exitCode, 0);
    assert.ok(passRun.stdout.includes("`ALLOW`"));
    assert.ok(passRun.stdout.includes(BILINGUAL_DISCLAIMER.en));
    assert.ok(passRun.stdout.includes(BILINGUAL_DISCLAIMER.vi));

    // --out inside workspace works; path traversal fails with exit code 1
    const tmp = mkdtempSync(join(tmpdir(), "vn-re-cli-"));
    try {
      const sampleCopy = join(tmp, "batch.json");
      writeFileSync(
        sampleCopy,
        readFileSync(join(STARTER_DIR, "samples/sample-project-batch-compliant.json"), "utf8"),
        "utf8"
      );
      const outRun = await runCli([
        "batch.json",
        "--workspace",
        tmp,
        "--offline",
        "--format",
        "json",
        "--out",
        "reports/out.json",
      ]);
      assert.equal(outRun.exitCode, 0);
      assert.equal(outRun.stdout, "");
      const saved = JSON.parse(readFileSync(join(tmp, "reports/out.json"), "utf8"));
      assert.equal(saved.decision, "ALLOW");

      const escapeRun = await runCli([
        "batch.json",
        "--workspace",
        tmp,
        "--offline",
        "--out",
        "../escape.json",
      ]);
      assert.equal(escapeRun.exitCode, 1);
      assert.match(escapeRun.stderr, /Path traversal blocked/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    // Markdown & JSON reporter helpers
    const md = formatMarkdownReport(passRun.report);
    const js = formatJsonReport(passRun.report);
    assert.ok(md.includes("DOS.AI Vietnam Real Estate"));
    assert.equal(JSON.parse(js).decision, "ALLOW");
    assert.ok(buildOfflineRealEstateImpact().added_obligations.length >= 3);
    assert.ok(extractLegalCitations(["Luật 31/2024/QH15"]).operative.length === 1);
    assert.equal(OFFLINE_STATUTE_FIXTURES["45/2013/QH13"].replaced_by_doc_number, "31/2024/QH15");
  });
});
