/**
 * Comprehensive unit, HTTP loopback, statutory timeline, and security negative test suite
 * for `examples/vn-accounting-einvoice-bridge` (Issue #613).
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
  DeliveryReplayCache,
  LAW_48_2024_CASHLESS_THRESHOLD_VND,
  assertStrongSecret,
  containsDosApiKey,
  createVnAccountingBridge,
  detectVbhnCitation,
  evaluateCashlessPaymentGate,
  fetchJsonStrict,
  normalizeBaseVnPayload,
  normalizeFastAccountingPayload,
  normalizeMisaAmisPayload,
  normalizePaymentMethod,
  redactSecrets,
  resolveEinvoiceDecreeTimeline,
  sanitizeDvcqgSourceUrl,
  signDosLegalWatchPayload,
  signPlatformWebhookPayload,
  validateApiBaseUrl,
  verifyDosLegalWatchWebhook,
  verifyPlatformWebhookSignature,
} from "../src/bridge.mjs";
import { createBridgeHttpServer } from "../src/server.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_DIR = resolve(__dirname, "..");

const TEST_DOS_SECRET = "dos_whsec_bridge613_key_7f9a2c4e8b1d6035";
const TEST_MISA_SECRET = "misa_whsec_bridge613_key_1a2b3c4d5e6f7081";
const TEST_FAST_SECRET = "fast_whsec_bridge613_key_9a8b7c6d5e4f3021";
const TEST_BASE_SECRET = "base_whsec_bridge613_key_4c5d6e7f8a9b0123";
const FIXED_NOW_MS = Date.parse("2026-07-15T10:00:00Z");
const FIXED_TS = Math.floor(FIXED_NOW_MS / 1000);

async function startServer(server) {
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  return server.address().port;
}

async function stopServer(server) {
  await new Promise((resolveClose) => server.close(resolveClose));
}

describe("Statutory E-Invoice Timeline & Law 48/2024/QH15 Cashless Gate", () => {
  it("tracks exact Vietnam e-invoice & enterprise decree boundaries (123/2020 -> 70/2025 -> 254/2026 & 01/2021 -> 168/2025)", () => {
    const legacy = resolveEinvoiceDecreeTimeline("2022-06-30");
    assert.equal(legacy.out_of_modern_window, true);
    assert.equal(legacy.cashless_threshold_vnd, null);

    const dec123 = resolveEinvoiceDecreeTimeline("2022-07-01");
    assert.equal(dec123.out_of_modern_window, false);
    assert.equal(dec123.operative_einvoice_decree, "123/2020/NĐ-CP");
    assert.equal(dec123.cashless_threshold_vnd, 20_000_000);
    assert.equal(dec123.enterprise_reg_decree, "01/2021/NĐ-CP");

    const dec70PreLaw48 = resolveEinvoiceDecreeTimeline("2025-06-15");
    assert.equal(dec70PreLaw48.operative_einvoice_decree, "123/2020/NĐ-CP");
    assert.equal(dec70PreLaw48.amending_decree, "70/2025/NĐ-CP");
    assert.equal(dec70PreLaw48.cashless_threshold_vnd, 20_000_000);

    const law48Day = resolveEinvoiceDecreeTimeline("2025-07-01");
    assert.equal(law48Day.operative_einvoice_decree, "123/2020/NĐ-CP");
    assert.equal(law48Day.amending_decree, "70/2025/NĐ-CP");
    assert.equal(law48Day.vat_cashless_law, "48/2024/QH15");
    assert.equal(law48Day.cashless_threshold_vnd, 5_000_000);
    assert.equal(law48Day.enterprise_reg_decree, "168/2025/NĐ-CP");

    const pre254 = resolveEinvoiceDecreeTimeline("2026-06-30");
    assert.equal(pre254.operative_einvoice_decree, "123/2020/NĐ-CP");
    assert.equal(pre254.amending_decree, "70/2025/NĐ-CP");

    const dec254Day = resolveEinvoiceDecreeTimeline("2026-07-01");
    assert.equal(dec254Day.operative_einvoice_decree, "254/2026/NĐ-CP");
    assert.ok(dec254Day.superseded_decrees.includes("123/2020/NĐ-CP"));
    assert.ok(dec254Day.superseded_decrees.includes("70/2025/NĐ-CP"));
    assert.ok(dec254Day.superseded_decrees.includes("01/2021/NĐ-CP"));
    assert.equal(dec254Day.cashless_threshold_vnd, 5_000_000);
  });

  it("unconditionally enforces Law 48/2024/QH15 5,000,000 VND cashless threshold even against stale upstream 20M threshold", () => {
    const cashHold = evaluateCashlessPaymentGate({
      invoiceDate: "2025-07-01",
      totalAmountVnd: 5_000_000,
      paymentMethod: "cash",
      cashlessVerified: false,
      upstreamRegime: { cashless_threshold_vnd: 20_000_000 },
    });
    assert.equal(cashHold.threshold_vnd, LAW_48_2024_CASHLESS_THRESHOLD_VND);
    assert.equal(cashHold.gate_decision, "HOLD");
    assert.equal(cashHold.code, "CASHLESS_THRESHOLD_VIOLATION");

    // Same-day cumulative invoices >= 5,000,000 VND also trigger HOLD
    const sameDayHold = evaluateCashlessPaymentGate({
      invoiceDate: "2026-07-15",
      totalAmountVnd: 3_000_000,
      sameDayTotalVnd: 5_200_000,
      paymentMethod: "cash",
      cashlessVerified: false,
    });
    assert.equal(sameDayHold.gate_decision, "HOLD");
    assert.equal(sameDayHold.code, "CASHLESS_THRESHOLD_VIOLATION");

    // Ambiguous TM/CK >= 5M VND triggers HOLD until bank transfer proof confirmed
    const tmCk = normalizePaymentMethod("TM/CK");
    assert.equal(tmCk.method, "cash_or_transfer_unverified");
    assert.equal(tmCk.cashless_verified, false);
    const tmCkGate = evaluateCashlessPaymentGate({
      invoiceDate: "2026-07-15",
      totalAmountVnd: 6_000_000,
      paymentMethod: tmCk.method,
      cashlessVerified: tmCk.cashless_verified,
    });
    assert.equal(tmCkGate.gate_decision, "HOLD");
    assert.equal(tmCkGate.code, "CASHLESS_PROOF_UNVERIFIED");

    // Verified bank transfer >= 5M VND passes cashless gate with UNC retention reminder
    const bankAllow = evaluateCashlessPaymentGate({
      invoiceDate: "2026-07-15",
      totalAmountVnd: 15_000_000,
      paymentMethod: "bank_transfer",
      cashlessVerified: true,
    });
    assert.equal(bankAllow.gate_decision, "ALLOW");
    assert.equal(bankAllow.code, "CASHLESS_VERIFIED_RETAIN_UNC");

    // Cash < 5M without same_day_total_vnd emits WARN to check same-day aggregate
    const cashBelowWarn = evaluateCashlessPaymentGate({
      invoiceDate: "2026-07-15",
      totalAmountVnd: 4_999_999,
      paymentMethod: "cash",
      cashlessVerified: false,
    });
    assert.equal(cashBelowWarn.gate_decision, "WARN");
    assert.equal(cashBelowWarn.code, "CHECK_SAME_DAY_AGGREGATE");

    // Cash < 5M WITH same_day_total_vnd < 5M allows
    const cashBelowAllow = evaluateCashlessPaymentGate({
      invoiceDate: "2026-07-15",
      totalAmountVnd: 3_000_000,
      sameDayTotalVnd: 4_500_000,
      paymentMethod: "cash",
      cashlessVerified: false,
    });
    assert.equal(cashBelowAllow.gate_decision, "ALLOW");

    // Impossible same_day_total_vnd < total_amount_vnd (e.g. ERP default 0) MUST NOT suppress WARN
    const impossibleSameDay = evaluateCashlessPaymentGate({
      invoiceDate: "2026-07-15",
      totalAmountVnd: 4_900_000,
      sameDayTotalVnd: 0,
      paymentMethod: "cash",
      cashlessVerified: false,
    });
    assert.equal(impossibleSameDay.gate_decision, "WARN");
    assert.equal(impossibleSameDay.code, "CHECK_SAME_DAY_AGGREGATE");

    // Unverified TM/CK and unknown payment methods < 5M without same_day_total_vnd ALSO emit WARN
    for (const unverifiedMethod of ["cash_or_transfer_unverified", "unknown"]) {
      const unverifiedWarn = evaluateCashlessPaymentGate({
        invoiceDate: "2026-07-15",
        totalAmountVnd: 4_900_000,
        paymentMethod: unverifiedMethod,
        cashlessVerified: false,
      });
      assert.equal(unverifiedWarn.gate_decision, "WARN");
      assert.equal(unverifiedWarn.code, "CHECK_SAME_DAY_AGGREGATE");
    }

    // Direct caller with DD/MM/YYYY date gets normalized 5M threshold (not 20M)
    const slashDateHold = evaluateCashlessPaymentGate({
      invoiceDate: "15/07/2026",
      totalAmountVnd: 6_000_000,
      paymentMethod: "cash",
      cashlessVerified: false,
    });
    assert.equal(slashDateHold.threshold_vnd, 5_000_000);
    assert.equal(slashDateHold.gate_decision, "HOLD");

    // Mixed and negated Vietnamese payment labels MUST fail closed (never cashless_verified: true)
    for (const riskyLabel of [
      "TM/Chuyển khoản",
      "Chưa chuyển khoản",
      "Không chuyển khoản",
      "Tiền mặt/Bù trừ",
      "TM/CK",
      "Tiền mặt + Ví điện tử",
    ]) {
      const parsed = normalizePaymentMethod(riskyLabel);
      assert.equal(parsed.cashless_verified, false, `Expected fail-closed for "${riskyLabel}"`);
    }
    assert.equal(normalizePaymentMethod("Không dùng tiền mặt").cashless_verified, true);
    assert.equal(normalizePaymentMethod("Chuyển khoản").cashless_verified, true);
    const debtOffset = normalizePaymentMethod("Bù trừ công nợ");
    assert.equal(debtOffset.method, "offset");
    assert.equal(debtOffset.cashless_verified, true);
  });

  it("flags VBHN consolidated texts as non-operative editorial references", () => {
    const vbhn = detectVbhnCitation("08/VBHN-BTC");
    assert.equal(vbhn.is_vbhn, true);
    assert.equal(vbhn.is_reference_only, true);
    assert.match(vbhn.warning_en, /non-operative/i);
    assert.match(vbhn.warning_vi, /Văn bản hợp nhất/i);

    const operative = detectVbhnCitation("254/2026/NĐ-CP", "vn/nd/2026/254-nd-cp", "nd");
    assert.equal(operative.is_vbhn, false);
  });
});

describe("Platform Adapters & Offline Compliance Engine (MISA AMIS, Fast Accounting, Base.vn)", () => {
  const bridge = createVnAccountingBridge({ offline: true });

  it("evaluates MISA AMIS fixture and blocks cash >= 5M VND even for a clean supplier MST", async () => {
    const payload = JSON.parse(
      readFileSync(join(STARTER_DIR, "samples/misa-amis-voucher.json"), "utf8"),
    );
    const res = await bridge.handlePlatformEvent("misa_amis", payload, { nowMs: FIXED_NOW_MS });
    assert.equal(res.platform, "misa_amis");
    assert.equal(res.decision, "HOLD");
    assert.equal(res.block_posting, true);
    assert.equal(res.voucher_status, "BLOCKED_PRE_POSTING");
    assert.equal(res.einvoice_regime.operative_einvoice_decree, "254/2026/NĐ-CP");
    assert.equal(res.cashless_gate.code, "CASHLESS_THRESHOLD_VIOLATION");
    assert.equal(res.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(res.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    // Also verifies MISA meInvoice PascalCase XML-JSON alias normalization
    const normalized = normalizeMisaAmisPayload({
      SellerTaxCode: "0101234567",
      InvNo: "00001234",
      InvSeries: "1C26TAA",
      TotalAmount: 10_000_000,
      PaymentMethodName: "Chuyển khoản",
      InvDate: "15/07/2026",
      OrgRefId: "MISA-XML-01",
    });
    assert.equal(normalized.validation_errors.length, 0);
    assert.equal(normalized.invoice_date, "2026-07-15");
    assert.equal(normalized.payment_method, "bank_transfer");
    assert.equal(normalized.cashless_verified, true);

    // P1 regression: TotalAmountOC (foreign currency) without VND amount & missing invoice_date (only posted_date) must fail closed
    const misaForeign = normalizeMisaAmisPayload({
      tax_code: "0101234567",
      TotalAmountOC: 10_000,
      CurrencyCode: "USD",
      posted_date: "2026-07-15",
      payment_method: "Tiền mặt",
    });
    assert.ok(misaForeign.validation_errors.includes("FOREIGN_CURRENCY_MISSING_VND_AMOUNT"));
    assert.ok(misaForeign.validation_errors.includes("MISSING_INVOICE_DATE"));
    const misaForeignEval = await bridge.handlePlatformEvent("misa_amis", {
      tax_code: "0101234567",
      TotalAmountOC: 10_000,
      CurrencyCode: "USD",
      posted_date: "2026-07-15",
    });
    assert.equal(misaForeignEval.decision, "HOLD");
    assert.equal(misaForeignEval.block_posting, true);

    // Positive FX test: explicit total_amount_vnd alongside USD TotalAmountOC succeeds with bank transfer
    const misaConverted = await bridge.handlePlatformEvent(
      "misa_amis",
      {
        tax_code: "0101234567",
        invoice_date: "2026-07-15",
        CurrencyCode: "USD",
        TotalAmountOC: 1000,
        total_amount_vnd: 25_400_000,
        payment_method: "Chuyển khoản",
      },
      { nowMs: FIXED_NOW_MS },
    );
    assert.equal(misaConverted.decision, "ALLOW");
    assert.equal(misaConverted.invoice_ref.total_amount_vnd, 25_400_000);

    // Positive FX test: explicit TotalAmount (VND) paired with USD TotalAmountOC succeeds with bank transfer
    const misaPair = await bridge.handlePlatformEvent(
      "misa_amis",
      {
        tax_code: "0101234567",
        invoice_date: "2026-07-15",
        CurrencyCode: "USD",
        TotalAmountOC: 1000,
        TotalAmount: 25_400_000,
        payment_method: "Chuyển khoản",
      },
      { nowMs: FIXED_NOW_MS },
    );
    assert.equal(misaPair.decision, "ALLOW");
    assert.equal(misaPair.invoice_ref.total_amount_vnd, 25_400_000);

    // Nested invoice object still picks up top-level total_amount_vnd
    const misaNested = await bridge.handlePlatformEvent(
      "misa_amis",
      {
        total_amount_vnd: 8_500_000,
        payment_method: "Tiền mặt",
        invoice: { tax_code: "0101234567", invoice_date: "2026-07-15" },
      },
      { nowMs: FIXED_NOW_MS },
    );
    assert.equal(misaNested.decision, "HOLD");
    assert.equal(misaNested.cashless_gate.code, "CASHLESS_THRESHOLD_VIOLATION");
  });

  it("evaluates Fast Accounting batch with ALLOW + WARN (VBHN & issued_before_notice) + HOLD (adverse MST)", async () => {
    const payload = JSON.parse(
      readFileSync(join(STARTER_DIR, "samples/fast-accounting-batch.json"), "utf8"),
    );
    const res = await bridge.handlePlatformEvent("fast_accounting", payload, { nowMs: FIXED_NOW_MS });
    assert.equal(res.platform, "fast_accounting");
    assert.equal(res.is_batch, true);
    assert.equal(res.decision, "HOLD");
    assert.equal(res.block_posting, true);
    assert.deepEqual(res.counts, { total: 3, allow: 1, warn: 1, hold: 1 });
    assert.equal(res.results[0].decision, "ALLOW");
    assert.equal(res.results[1].decision, "WARN");
    assert.equal(res.results[1].citation_checks[0].is_vbhn, true);
    assert.ok(res.results[1].dossier_checklist.length >= 3);
    assert.equal(res.results[2].decision, "HOLD");
    assert.equal(res.results[2].vendor_risk.temporal_verdict, "issued_during_adverse_notice_window");

    // Supplier MST-only lookup & oversized batch guard
    const mstOnly = await bridge.handlePlatformEvent(
      "fast_accounting",
      { ma_so_thue: "0101234567", ma_dvcs: "FAST-01" },
      { nowMs: FIXED_NOW_MS },
    );
    assert.equal(mstOnly.decision, "ALLOW");
    assert.equal(mstOnly.results[0].record_kind, "supplier_mst");

    // P1 regression: Fast voucher carrying stt_rec/ma_ct or inside vouchers[] MUST NOT downgrade to supplier_mst;
    // t_tt_nt (foreign currency) and missing ngay_hd (only ngay_ct) MUST fail closed to HOLD.
    const incompleteFastVoucher = await bridge.handlePlatformEvent(
      "fast_accounting",
      { stt_rec: "AP999", ma_ct: "PN1", ma_so_thue: "0101234567", ngay_ct: "2026-07-15", t_tt_nt: 10_000, ma_nt: "USD" },
      { nowMs: FIXED_NOW_MS },
    );
    assert.equal(incompleteFastVoucher.decision, "HOLD");
    assert.equal(incompleteFastVoucher.block_posting, true);
    assert.equal(incompleteFastVoucher.results[0].record_kind, "invoice");

    // Positive FX test for Fast: t_tt (VND) alongside t_tt_nt (USD) + ma_nt: "USD" succeeds
    const fastConverted = await bridge.handlePlatformEvent(
      "fast_accounting",
      {
        stt_rec: "AP1000",
        ma_ct: "PN1",
        ma_so_thue: "0101234567",
        ngay_hd: "2026-07-15",
        ma_nt: "USD",
        t_tt_nt: 1000,
        t_tt: 25_400_000,
        ht_tt: "CK",
      },
      { nowMs: FIXED_NOW_MS },
    );
    assert.equal(fastConverted.decision, "ALLOW");

    // Batch same-day aggregation: two 3,000,000 VND cash invoices from same supplier on same day -> 6M >= 5M HOLD
    const splitCashBatch = await bridge.handlePlatformEvent(
      "fast_accounting",
      {
        batch_id: "FAST-SPLIT-CASH-01",
        vouchers: [
          {
            stt_rec: "S1",
            ma_so_thue: "0101234567",
            ngay_hd: "2026-07-15",
            tong_tien: 3_000_000,
            ht_tt: "TM",
          },
          {
            stt_rec: "S2",
            ma_so_thue: "0101234567",
            ngay_hd: "2026-07-15",
            tong_tien: 3_000_000,
            ht_tt: "TM",
          },
        ],
      },
      { nowMs: FIXED_NOW_MS },
    );
    assert.equal(splitCashBatch.decision, "HOLD");
    assert.equal(splitCashBatch.results[0].cashless_gate.code, "CASHLESS_THRESHOLD_VIOLATION");
    assert.equal(splitCashBatch.results[1].cashless_gate.code, "CASHLESS_THRESHOLD_VIOLATION");

    // P2 regression (#628): same-day batch totals are scoped per purchasing org (org_ref_id / ma_dvcs):
    // two 3M VND cash vouchers for DIFFERENT purchasing orgs (ORG-A vs ORG-B) MUST both return ALLOW,
    // while two 3M VND cash vouchers for the SAME purchasing org (ORG-A / normalized case/whitespace) MUST both return HOLD.
    const distinctOrgBatch = await bridge.handlePlatformEvent(
      "fast_accounting",
      {
        batch_id: "FAST-ORG-ISOLATED-01",
        vouchers: [
          {
            stt_rec: "OA-1",
            ma_dvcs: "ORG-A",
            ma_so_thue: "0101234567",
            ngay_hd: "2026-07-15",
            tong_tien: 3_000_000,
            same_day_total_vnd: 3_000_000,
            ht_tt: "TM",
          },
          {
            stt_rec: "OB-1",
            ma_dvcs: "ORG-B",
            ma_so_thue: "0101234567",
            ngay_hd: "2026-07-15",
            tong_tien: 3_000_000,
            same_day_total_vnd: 3_000_000,
            ht_tt: "TM",
          },
        ],
      },
      { nowMs: FIXED_NOW_MS },
    );
    assert.equal(distinctOrgBatch.decision, "ALLOW");
    assert.equal(distinctOrgBatch.results[0].decision, "ALLOW");
    assert.equal(distinctOrgBatch.results[0].cashless_gate.code, "BELOW_CASHLESS_THRESHOLD");
    assert.equal(distinctOrgBatch.results[1].decision, "ALLOW");
    assert.equal(distinctOrgBatch.results[1].cashless_gate.code, "BELOW_CASHLESS_THRESHOLD");

    const sameOrgBatch = await bridge.handlePlatformEvent(
      "fast_accounting",
      {
        batch_id: "FAST-ORG-SAME-01",
        vouchers: [
          {
            stt_rec: "OA-2",
            ma_dvcs: "ORG-A",
            ma_so_thue: "0101234567",
            ngay_hd: "2026-07-15",
            tong_tien: 3_000_000,
            same_day_total_vnd: 3_000_000,
            ht_tt: "TM",
          },
          {
            stt_rec: "OA-3",
            ma_dvcs: " org-a ",
            ma_so_thue: "0101234567",
            ngay_hd: "2026-07-15",
            tong_tien: 3_000_000,
            same_day_total_vnd: 3_000_000,
            ht_tt: "TM",
          },
        ],
      },
      { nowMs: FIXED_NOW_MS },
    );
    assert.equal(sameOrgBatch.decision, "HOLD");
    assert.equal(sameOrgBatch.results[0].decision, "HOLD");
    assert.equal(sameOrgBatch.results[0].cashless_gate.code, "CASHLESS_THRESHOLD_VIOLATION");
    assert.equal(sameOrgBatch.results[1].decision, "HOLD");
    assert.equal(sameOrgBatch.results[1].cashless_gate.code, "CASHLESS_THRESHOLD_VIOLATION");

    // P1 regression: partial batch sum (2M + 2M = 4M < 5M) MUST stay WARN (not ALLOW) when caller omits same_day_total_vnd
    const partialCashBatch = await bridge.handlePlatformEvent(
      "fast_accounting",
      {
        batch_id: "FAST-SPLIT-2M-2M",
        vouchers: [
          { stt_rec: "P1", ma_so_thue: "0101234567", ngay_hd: "2026-07-15", tong_tien: 2_000_000, ht_tt: "TM" },
          { stt_rec: "P2", ma_so_thue: "0101234567", ngay_hd: "2026-07-15", tong_tien: 2_000_000, ht_tt: "TM" },
        ],
      },
      { nowMs: FIXED_NOW_MS },
    );
    assert.equal(partialCashBatch.decision, "WARN");
    assert.equal(partialCashBatch.results[0].cashless_gate.code, "CHECK_SAME_DAY_AGGREGATE");
    assert.equal(partialCashBatch.results[1].cashless_gate.code, "CHECK_SAME_DAY_AGGREGATE");

    // P2 regression: malformed non-array vouchers object MUST fail closed to HOLD (not fall through to supplier_mst)
    const badBatchObj = await bridge.handlePlatformEvent(
      "fast_accounting",
      { ma_so_thue: "0101234567", vouchers: { broken: true } },
      { nowMs: FIXED_NOW_MS },
    );
    assert.equal(badBatchObj.decision, "HOLD");
    assert.equal(badBatchObj.block_posting, true);

    const hugeBatch = normalizeFastAccountingPayload({
      vouchers: Array.from({ length: 55 }, () => ({ ma_so_thue: "0101234567" })),
    });
    assert.ok(hugeBatch.validation_errors.includes("BATCH_TOO_LARGE"));
  });

  it("evaluates Base.vn Workflow request card with expired 123/2020 citation & #545 TTHC 2.002043 drift", async () => {
    const payload = JSON.parse(
      readFileSync(join(STARTER_DIR, "samples/base-vn-approval-request.json"), "utf8"),
    );
    const res = await bridge.handlePlatformEvent("base_vn", payload, { nowMs: FIXED_NOW_MS });
    assert.equal(res.platform, "base_vn");
    assert.equal(res.request_id, "BASE-REQ-2026-8841");
    assert.equal(res.decision, "WARN");
    assert.equal(res.badge.tone, "warning");
    assert.ok(res.reason_bullets_vi.length >= 3);
    assert.ok(res.reason_bullets_en.length >= 3);

    // Decree 123/2020/NĐ-CP is expired on 2026-07-15 (replaced by 254/2026/NĐ-CP)
    assert.equal(res.citations[0].verdict, "expired");
    // TTHC 1.001193 clean, 2.002043 has #545 drift alert (01/2021 -> 168/2025)
    const procClean = res.tthc_alerts.find((t) => t.procedure_code === "1.001193");
    const procDrift = res.tthc_alerts.find((t) => t.procedure_code === "2.002043");
    assert.equal(procClean.has_drift_alert, false);
    assert.equal(procDrift.has_drift_alert, true);
    assert.ok(procDrift.drift_alerts[0].drift_message.includes("168/2025/NĐ-CP"));

    // Rejects locale-ambiguous amount string fail-closed
    const badNorm = normalizeBaseVnPayload({
      tax_code: "0101234567",
      invoice_date: "2026-07-15",
      total_amount_vnd: "6,500,000",
    });
    assert.ok(badNorm.validation_errors.includes("INVALID_TOTAL_AMOUNT_VND"));

    // P1 regression: Base.vn USD request without VND amount MUST fail closed to HOLD
    const baseUsdHold = await bridge.handlePlatformEvent(
      "base_vn",
      {
        request_id: "BASE-USD-01",
        tax_code: "0101234567",
        invoice_date: "2026-07-15",
        total_amount: 10_000,
        currency: "USD",
        payment_method: "Tiền mặt",
      },
      { nowMs: FIXED_NOW_MS },
    );
    assert.equal(baseUsdHold.decision, "HOLD");
    assert.equal(baseUsdHold.block_approval, true);

    // P2 regression: null top-level total_amount_vnd must NOT overwrite form_data.total_amount_vnd
    const baseNullOverwrite = await bridge.handlePlatformEvent(
      "base_vn",
      {
        request_id: "BASE-NULL-01",
        total_amount_vnd: null,
        form_data: {
          tax_code: "0101234567",
          invoice_date: "2026-07-15",
          total_amount_vnd: 8_500_000,
          payment_method: "Tiền mặt",
        },
      },
      { nowMs: FIXED_NOW_MS },
    );
    assert.equal(baseNullOverwrite.decision, "HOLD");
    assert.equal(baseNullOverwrite.cashless_gate.code, "CASHLESS_THRESHOLD_VIOLATION");
  });
});

describe("Security Guards: SSRF, Redirects, Secret Redaction, Pre-HTTP dos_sk_ & HMAC Replay Cache", () => {
  it("enforces strict DOS base URL allowlist, private IPv4/IPv6 SSRF blocks, and DVCQG URL sanitization", () => {
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateApiBaseUrl("http://127.0.0.1:9999/v1/law", { allowLoopbackHttp: true }),
      "http://127.0.0.1:9999/v1/law",
    );
    assert.throws(() => validateApiBaseUrl("http://127.0.0.1:9999/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://169.254.169.254/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://10.0.0.5/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://[::ffff:127.0.0.1]/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://[fc00::1]/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://api.dos.ai/v1/law/../admin"));
    assert.throws(() => validateApiBaseUrl("https://user:pass@api.dos.ai/v1/law"));

    assert.equal(
      sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home?ma_thu_tuc=1.004602"),
      "https://dichvucong.gov.vn/p/home?ma_thu_tuc=1.004602",
    );
    assert.equal(sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn.evil.com/p/home"), null);
    assert.equal(sanitizeDvcqgSourceUrl("http://dichvucong.gov.vn/p/home"), null);
  });

  it("blocks raw and percent-encoded dos_sk_ keys pre-HTTP and deeply redacts secrets", async () => {
    assert.equal(containsDosApiKey("dos_sk_mock_123456"), true);
    assert.equal(containsDosApiKey("https://example.com/?q=dos%5Fsk%5Fleak"), true);
    assert.equal(containsDosApiKey("10% VAT invoice note dos%5Fsk%5Fleak"), true);
    assert.equal(containsDosApiKey({ nested: [{ a: "dos%255Fsk%255Fdouble" }] }), true);
    assert.equal(containsDosApiKey({ safe: "0101234567" }), false);

    // fetchJsonStrict blocks outbound URL/body containing dos_sk_ BEFORE invoking fetchImpl
    let fetchCalled = false;
    const blocked = await fetchJsonStrict("https://api.dos.ai/v1/law/risk/lookup", {
      method: "POST",
      body: { tax_code: "dos_sk_mock_leak_999999" },
      fetchImpl: async () => {
        fetchCalled = true;
        throw new Error("Should never be called");
      },
    });
    assert.equal(fetchCalled, false);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.error.code, "PRE_HTTP_SECRET_LEAK_BLOCKED");

    // Deep secret redaction (shared non-circular refs preserved, true circular refs -> [Circular])
    const shared = { tag: "shared-ok", token: "secret_should_redact" };
    const circular = {
      authorization: "Bearer dos_sk_mock_secret_value_123",
      msg: `Error with ${TEST_MISA_SECRET} and v1=${"a".repeat(64)}`,
      refA: shared,
      refB: shared,
    };
    circular.self = circular;
    const clean = redactSecrets(circular, [TEST_MISA_SECRET]);
    assert.equal(clean.authorization, "[REDACTED]");
    assert.equal(clean.self, "[Circular]");
    assert.equal(clean.refA.tag, "shared-ok");
    assert.equal(clean.refB.tag, "shared-ok");
    assert.equal(clean.refB.token, "[REDACTED]");
    assert.ok(!clean.msg.includes(TEST_MISA_SECRET));
    assert.ok(!clean.msg.includes("a".repeat(64)));

    // Placeholder secret rejection
    assert.throws(() => assertStrongSecret("replace_with_32_byte_secret"));
    assert.throws(() => assertStrongSecret("short"));
    assert.throws(() => assertStrongSecret("aaaaaaaaaaaaaaaaaaaa"));
  });

  it("verifies DOS Legal Watch HMAC-SHA256, ±300s replay window, duplicate headers & in_flight eviction", () => {
    const cache = new DeliveryReplayCache({ maxEntries: 2 });
    const deliveryId = "01950000-0000-7000-8000-000000000613";
    const rawBody = JSON.stringify({ event_type: "business.risk.detected", delivery_id: deliveryId });
    const sig = signDosLegalWatchPayload(TEST_DOS_SECRET, FIXED_TS, rawBody);

    // Valid signature + markInFlight
    const okRes = verifyDosLegalWatchWebhook({
      secret: TEST_DOS_SECRET,
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(FIXED_TS),
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": sig,
      },
      replayCache: cache,
      nowMs: FIXED_NOW_MS,
      markInFlight: true,
    });
    assert.equal(okRes.ok, true);
    assert.equal(cache.getState(deliveryId, FIXED_NOW_MS), "in_flight");

    // Duplicate while in_flight -> 503
    const inFlightRes = verifyDosLegalWatchWebhook({
      secret: TEST_DOS_SECRET,
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(FIXED_TS),
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": sig,
      },
      replayCache: cache,
      nowMs: FIXED_NOW_MS,
      markInFlight: true,
    });
    assert.equal(inFlightRes.ok, false);
    assert.equal(inFlightRes.status, 503);
    assert.equal(inFlightRes.code, "WEBHOOK_DELIVERY_IN_FLIGHT");

    // Evict on error -> retry succeeds -> markDone -> duplicate returns 409
    cache.delete(deliveryId);
    const retryRes = verifyDosLegalWatchWebhook({
      secret: TEST_DOS_SECRET,
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(FIXED_TS),
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": sig,
      },
      replayCache: cache,
      nowMs: FIXED_NOW_MS,
    });
    assert.equal(retryRes.ok, true);

    const dupDone = verifyDosLegalWatchWebhook({
      secret: TEST_DOS_SECRET,
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(FIXED_TS),
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": sig,
      },
      replayCache: cache,
      nowMs: FIXED_NOW_MS,
    });
    assert.equal(dupDone.status, 409);
    assert.equal(dupDone.code, "WEBHOOK_DUPLICATE_DELIVERY");

    // Expired timestamp (>300s) rejected
    const expired = verifyDosLegalWatchWebhook({
      secret: TEST_DOS_SECRET,
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(FIXED_TS - 301),
        "X-DOS-Legal-Delivery-Id": "01950000-0000-7000-8000-000000000614",
        "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, FIXED_TS - 301, rawBody),
      },
      nowMs: FIXED_NOW_MS,
    });
    assert.equal(expired.status, 401);
    assert.equal(expired.code, "WEBHOOK_REPLAY_EXPIRED");

    // Duplicate headers rejected
    const dupHeader = verifyDosLegalWatchWebhook({
      secret: TEST_DOS_SECRET,
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": [String(FIXED_TS), String(FIXED_TS)],
        "X-DOS-Legal-Delivery-Id": "01950000-0000-7000-8000-000000000615",
        "X-DOS-Legal-Signature": sig,
      },
      nowMs: FIXED_NOW_MS,
    });
    assert.equal(dupHeader.status, 400);
    assert.equal(dupHeader.code, "WEBHOOK_DUPLICATE_HEADER");

    // Saturated replay cache (all in_flight) returns 503 WEBHOOK_CACHE_SATURATED
    const satCache = new DeliveryReplayCache({ maxEntries: 1 });
    satCache.markInFlight("01950000-0000-7000-8000-000000000901", FIXED_NOW_MS);
    const satId = "01950000-0000-7000-8000-000000000902";
    const satBody = JSON.stringify({ event_type: "legal.document.amended", delivery_id: satId });
    const satRes = verifyDosLegalWatchWebhook({
      secret: TEST_DOS_SECRET,
      rawBody: satBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(FIXED_TS),
        "X-DOS-Legal-Delivery-Id": satId,
        "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, FIXED_TS, satBody),
      },
      replayCache: satCache,
      nowMs: FIXED_NOW_MS,
      markInFlight: true,
    });
    assert.equal(satRes.status, 503);
    assert.equal(satRes.code, "WEBHOOK_CACHE_SATURATED");
  });

  it("verifies platform webhook HMAC signatures (MISA, Fast, Base.vn) with timestamped v1= and sha256=", () => {
    const body = JSON.stringify({ tax_code: "0101234567" });
    const sigV1 = signPlatformWebhookPayload(TEST_MISA_SECRET, body, { timestamp: FIXED_TS });
    const okV1 = verifyPlatformWebhookSignature({
      platform: "misa_amis",
      secret: TEST_MISA_SECRET,
      rawBody: body,
      headers: { "X-MISA-Signature": sigV1, "X-MISA-Timestamp": String(FIXED_TS) },
      nowMs: FIXED_NOW_MS,
    });
    assert.equal(okV1.ok, true);

    const sigSha = signPlatformWebhookPayload(TEST_FAST_SECRET, body);
    const okSha = verifyPlatformWebhookSignature({
      platform: "fast_accounting",
      secret: TEST_FAST_SECRET,
      rawBody: body,
      headers: { "X-Fast-Signature": sigSha },
      nowMs: FIXED_NOW_MS,
    });
    assert.equal(okSha.ok, true);

    const badSig = verifyPlatformWebhookSignature({
      platform: "base_vn",
      secret: TEST_BASE_SECRET,
      rawBody: body,
      headers: { "X-Base-Signature": `sha256=${"0".repeat(64)}` },
      nowMs: FIXED_NOW_MS,
    });
    assert.equal(badSig.ok, false);
    assert.equal(badSig.status, 401);
  });
});

describe("HTTP Loopback Server, Upstream Redirect/5xx Fail-Closed & CLI Execution", () => {
  it("handles signed platform webhooks, 413 body cap, dos_sk_ rejection, missing handler 503, and in_flight error eviction", async () => {
    let shouldFailHandler = true;
    const receivedEvents = [];

    const bridge = createVnAccountingBridge({
      offline: true,
      dosLegalWebhookSecret: TEST_DOS_SECRET,
      misaWebhookSecret: TEST_MISA_SECRET,
      fastWebhookSecret: TEST_FAST_SECRET,
      baseVnWebhookSecret: TEST_BASE_SECRET,
      onLegalWatchEvent: async (ev) => {
        if (shouldFailHandler) {
          throw new Error(`Transient error containing ${TEST_DOS_SECRET}`);
        }
        receivedEvents.push(ev);
        return { accepted: true };
      },
    });

    const server = createBridgeHttpServer(bridge, {
      maxBodyBytes: 4096,
      nowMs: () => FIXED_NOW_MS,
    });
    const port = await startServer(server);
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Health check
      const health = await fetch(`${baseUrl}/healthz`);
      assert.equal(health.status, 200);
      assert.equal(health.headers.get("cache-control"), "no-store");
      assert.equal(health.headers.get("x-content-type-options"), "nosniff");

      // 2. Signed MISA AMIS webhook
      const misaRaw = readFileSync(join(STARTER_DIR, "samples/misa-amis-voucher.json"), "utf8");
      const misaRes = await fetch(`${baseUrl}/v1/bridge/misa-amis/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-MISA-Timestamp": String(FIXED_TS),
          "X-MISA-Signature": signPlatformWebhookPayload(TEST_MISA_SECRET, misaRaw, {
            timestamp: FIXED_TS,
          }),
          "X-MISA-Delivery-Id": "misa-evt-0001",
        },
        body: misaRaw,
      });
      assert.equal(misaRes.status, 200);
      const misaJson = await misaRes.json();
      assert.equal(misaJson.decision, "HOLD");
      assert.equal(misaJson.cashless_gate.code, "CASHLESS_THRESHOLD_VIOLATION");

      // 2b. Unsigned-timestamp platform webhook rejected by default (strict ±300s replay guard)
      const noTsRes = await fetch(`${baseUrl}/v1/bridge/misa-amis/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-MISA-Signature": signPlatformWebhookPayload(TEST_MISA_SECRET, misaRaw),
        },
        body: misaRaw,
      });
      assert.equal(noTsRes.status, 401);
      const noTsJson = await noTsRes.json();
      assert.equal(noTsJson.error.code, "PLATFORM_TIMESTAMP_MISSING");

      // 3. Rejects client dos_sk_ API key in header pre-HTTP
      const leakRes = await fetch(`${baseUrl}/v1/bridge/procedures/1.001193`, {
        headers: { Authorization: "Bearer dos_sk_mock_forbidden_client_key" },
      });
      assert.equal(leakRes.status, 400);
      const leakJson = await leakRes.json();
      assert.equal(leakJson.error.code, "CLIENT_API_KEY_FORBIDDEN");

      // 4. Rejects oversized body via Content-Length AND via chunked stream without Content-Length (413)
      const hugeBody = JSON.stringify({ pad: "x".repeat(5000) });
      const tooLargeRes = await fetch(`${baseUrl}/v1/bridge/misa-amis/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-MISA-Signature": signPlatformWebhookPayload(TEST_MISA_SECRET, hugeBody),
        },
        body: hugeBody,
      });
      assert.equal(tooLargeRes.status, 413);
      const tooLargeJson = await tooLargeRes.json();
      assert.equal(tooLargeJson.error.code, "PAYLOAD_TOO_LARGE");

      const chunkedStatus = await new Promise((resolveStatus, rejectStatus) => {
        const req = http.request(
          {
            hostname: "127.0.0.1",
            port,
            path: "/v1/bridge/misa-amis/webhook",
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Transfer-Encoding": "chunked",
              "X-MISA-Signature": signPlatformWebhookPayload(TEST_MISA_SECRET, hugeBody),
            },
          },
          (res) => {
            res.resume();
            res.on("end", () => resolveStatus(res.statusCode));
          },
        );
        req.on("error", () => {});
        req.write(hugeBody.slice(0, 2000));
        req.write(hugeBody.slice(2000));
        req.end();
      });
      assert.equal(chunkedStatus, 413);

      // 5. DOS Legal Watch webhook error evicts in_flight & redacts secret; retry succeeds
      const deliveryId = "01950000-0000-7000-8000-000000000777";
      const watchBody = JSON.stringify({
        event_type: "business.risk.detected",
        delivery_id: deliveryId,
        tax_code: "0309999999",
      });
      const watchHeaders = {
        "Content-Type": "application/json",
        "X-DOS-Legal-Timestamp": String(FIXED_TS),
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, FIXED_TS, watchBody),
      };

      const failRes = await fetch(`${baseUrl}/v1/bridge/webhooks/dos-legal`, {
        method: "POST",
        headers: watchHeaders,
        body: watchBody,
      });
      assert.equal(failRes.status, 500);
      const failText = await failRes.text();
      assert.ok(!failText.includes(TEST_DOS_SECRET), "Webhook error must redact signing secret");

      shouldFailHandler = false;
      const retryRes = await fetch(`${baseUrl}/v1/bridge/webhooks/dos-legal`, {
        method: "POST",
        headers: watchHeaders,
        body: watchBody,
      });
      assert.equal(retryRes.status, 200);
      assert.equal(receivedEvents.length, 1);

      // 6. TTHC alias route (/v1/bridge/tthc/2.002043) surfaces #545 drift alert
      const tthcRes = await fetch(`${baseUrl}/v1/bridge/tthc/2.002043?as_of_date=2026-07-15`);
      assert.equal(tthcRes.status, 200);
      const tthcJson = await tthcRes.json();
      assert.equal(tthcJson.has_drift_alert, true);
      assert.ok(tthcJson.source_url.startsWith("https://dichvucong.gov.vn/"));
    } finally {
      await stopServer(server);
    }

    // 7. Fail-closed 503 when DOS Legal Watch handler is unconfigured (default)
    const noHandlerServer = createBridgeHttpServer(
      { offline: true, dosLegalWebhookSecret: TEST_DOS_SECRET },
      { nowMs: () => FIXED_NOW_MS },
    );
    const noHandlerPort = await startServer(noHandlerServer);
    try {
      const deliveryId = "01950000-0000-7000-8000-000000000888";
      const watchBody = JSON.stringify({ event_type: "legal.document.amended", delivery_id: deliveryId });
      const res = await fetch(`http://127.0.0.1:${noHandlerPort}/v1/bridge/webhooks/dos-legal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-DOS-Legal-Timestamp": String(FIXED_TS),
          "X-DOS-Legal-Delivery-Id": deliveryId,
          "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, FIXED_TS, watchBody),
        },
        body: watchBody,
      });
      assert.equal(res.status, 503);
      const json = await res.json();
      assert.equal(json.code, "WEBHOOK_HANDLER_UNCONFIGURED");
    } finally {
      await stopServer(noHandlerServer);
    }
  });

  it("fails closed to HOLD on upstream 5xx, blocked HTTP 302 redirect, or null applicable_regime via loopback mock", async () => {
    let mode = "500";
    const mockUpstream = http.createServer((req, res) => {
      if (mode === "redirect") {
        res.writeHead(302, { Location: "https://evil.example.com/steal" });
        res.end();
        return;
      }
      if (mode === "null_regime") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            tax_code: "0101234567",
            invoice_date: "2026-07-15",
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: null,
            earliest_subsequent_adverse_notice_date: null,
            triggering_notices: [],
            statutory_citations: [],
            explanatory_dossier_checklist: [],
            warnings: [],
            business_risk_summary: {
              overall_status: "no_adverse_record",
              confirmed_signals: [],
              entity_profile: { degraded: false },
            },
          }),
        );
        return;
      }
      if (mode === "upcoming_notice" || mode === "citation_contradicted" || mode === "citation_missing") {
        res.writeHead(200, { "Content-Type": "application/json" });
        if (req.url?.endsWith("/citations/verify")) {
          res.end(
            JSON.stringify(
              mode === "citation_contradicted"
                ? {
                    verdict: "contradicted",
                    citation_exists: true,
                    effective_on_date: false,
                    evidence_pack: { query_as_of_date: "2026-07-15", answer_mode: "verified_only", confidence: 0.9, evidence: [], wiki_context: [], warnings: [] },
                  }
                : {
                    verdict: "supported",
                    citation_exists: false,
                    effective_on_date: true,
                    evidence_pack: { query_as_of_date: "2026-07-15", answer_mode: "verified_only", confidence: 0.5, evidence: [], wiki_context: [], warnings: [] },
                  },
            ),
          );
          return;
        }
        const upcoming =
          mode === "upcoming_notice"
            ? [
                {
                  notice_type: "tax_coercive_invoice_suspension",
                  notice_number: "TB-2026/CCT-UPCOMING-01",
                  notice_date: "2026-07-20",
                  is_active: false,
                  source_url: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
                },
              ]
            : [];
        if (req.url?.endsWith("/risk/lookup")) {
          res.end(
            JSON.stringify({
              tax_code: "0101234567",
              evaluated_at: "2026-07-15T10:00:00Z",
              entity_profile: { degraded: false },
              overall_status: "no_adverse_record",
              confirmed_signals: [],
              upcoming_notices: upcoming,
              fuzzy_candidates: [],
              official_deep_links: { gdt: "https://tracuunnt.gdt.gov.vn/", spoof: "https://evil.example/" },
              coverage_disclaimers: ["Reference only."],
            }),
          );
          return;
        }
        res.end(
          JSON.stringify({
            tax_code: "0101234567",
            invoice_date: "2026-07-15",
            temporal_verdict: "no_notice_recorded_verify_directly",
            applicable_regime: {
              regime_label: "Nghị định 181/2025/NĐ-CP",
              gate4_approved: true,
              cashless_threshold_vnd: 5_000_000,
              cashless_proof_required: "mandatory",
            },
            earliest_subsequent_adverse_notice_date: null,
            triggering_notices: [],
            statutory_citations: [],
            explanatory_dossier_checklist: [],
            warnings: [],
            business_risk_summary: {
              overall_status: "no_adverse_record",
              confirmed_signals: [],
              upcoming_notices: upcoming,
              entity_profile: { degraded: false },
            },
          }),
        );
        return;
      }
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Upstream temporarily unavailable" } }));
    });
    const upstreamPort = await startServer(mockUpstream);

    try {
      const liveBridge = createVnAccountingBridge({
        offline: false,
        allowLoopbackHttp: true,
        baseUrl: `http://127.0.0.1:${upstreamPort}/v1/law`,
        apiKey: "dos_sk_mock_loopback_key_12345678",
      });

      const res503 = await liveBridge.handlePlatformEvent("misa_amis", {
        tax_code: "0101234567",
        invoice_date: "2026-07-15",
        total_amount_vnd: 2_000_000,
        payment_method: "Chuyển khoản",
      });
      assert.equal(res503.decision, "HOLD");
      assert.equal(res503.block_posting, true);
      assert.equal(res503.vendor_risk.ok, false);
      assert.equal(res503.vendor_risk.error.code, "UPSTREAM_HTTP_503");

      mode = "redirect";
      const resRedir = await liveBridge.handlePlatformEvent("misa_amis", {
        tax_code: "0101234567",
        invoice_date: "2026-07-15",
        total_amount_vnd: 2_000_000,
        payment_method: "Chuyển khoản",
      });
      assert.equal(resRedir.decision, "HOLD");
      assert.equal(resRedir.vendor_risk.ok, false);

      mode = "null_regime";
      const resNullRegime = await liveBridge.handlePlatformEvent("misa_amis", {
        tax_code: "0101234567",
        invoice_date: "2026-07-15",
        total_amount_vnd: 12_000_000,
        payment_method: "Chuyển khoản",
      });
      assert.equal(resNullRegime.decision, "HOLD");
      assert.equal(resNullRegime.block_posting, true);
      assert.ok(resNullRegime.reasons_en.some((r) => r.includes("EXECUTION_GATE_BLOCKED")));

      // P1 regression: upcoming_notices escalates to WARN on both invoice & supplier MST paths
      mode = "upcoming_notice";
      const invUpcoming = await liveBridge.handlePlatformEvent("misa_amis", {
        tax_code: "0101234567",
        invoice_date: "2026-07-15",
        total_amount_vnd: 12_000_000,
        payment_method: "Bù trừ công nợ",
      });
      assert.equal(invUpcoming.decision, "WARN");
      assert.equal(invUpcoming.vendor_risk.upcoming_notices.length, 1);

      const mstUpcoming = await liveBridge.handlePlatformEvent("fast_accounting", {
        ma_so_thue: "0101234567",
        ma_dvcs: "FAST-01",
      });
      assert.equal(mstUpcoming.decision, "WARN");
      assert.equal(mstUpcoming.results[0].vendor_risk.upcoming_notices.length, 1);

      // P1 regressions: contradicted+effective_on_date=false and supported+citation_exists=false MUST return HOLD
      mode = "citation_contradicted";
      const contradictedHold = await liveBridge.handlePlatformEvent("misa_amis", {
        tax_code: "0101234567",
        invoice_date: "2026-07-15",
        total_amount_vnd: 12_000_000,
        payment_method: "Chuyển khoản",
        cited_documents: [{ cited_doc_number: "999/2026/NĐ-CP", claim_text: "False claim" }],
      });
      assert.equal(contradictedHold.decision, "HOLD");
      assert.equal(contradictedHold.block_posting, true);

      mode = "citation_missing";
      const missingCiteHold = await liveBridge.handlePlatformEvent("misa_amis", {
        tax_code: "0101234567",
        invoice_date: "2026-07-15",
        total_amount_vnd: 12_000_000,
        payment_method: "Chuyển khoản",
        cited_documents: [{ cited_doc_number: "888/2026/NĐ-CP", claim_text: "Nonexistent citation" }],
      });
      assert.equal(missingCiteHold.decision, "HOLD");
      assert.equal(missingCiteHold.block_posting, true);
    } finally {
      await stopServer(mockUpstream);
    }
  });

  it("runs CLI --offline and --offline --json cleanly with bilingual disclaimers", () => {
    const cliText = spawnSync(process.execPath, [join(STARTER_DIR, "src/cli.mjs"), "--offline"], {
      encoding: "utf8",
    });
    assert.equal(cliText.status, 0, `CLI text failed: ${cliText.stderr}`);
    assert.ok(cliText.stdout.includes("[offline_demo]"));
    assert.ok(cliText.stdout.includes("Disclaimer (EN):"));
    assert.ok(cliText.stdout.includes("Miễn trừ (VI):"));

    const cliJson = spawnSync(
      process.execPath,
      [join(STARTER_DIR, "src/cli.mjs"), "--offline", "--json"],
      { encoding: "utf8" },
    );
    assert.equal(cliJson.status, 0, `CLI json failed: ${cliJson.stderr}`);
    const parsed = JSON.parse(cliJson.stdout);
    assert.equal(parsed.platforms.misa_amis.decision, "HOLD");
    assert.equal(parsed.platforms.fast_accounting.decision, "HOLD");
    assert.equal(parsed.platforms.base_vn.decision, "WARN");
    assert.equal(parsed.reference_checks.tthc_2_002043_drift, true);
    assert.equal(parsed.reference_checks.vbhn_08_btc_non_operative, true);
  });
});
