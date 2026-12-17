import {
  DosLawApiError,
  DosLawClient,
  classifyTaxCodeKind,
  normalizeTaxCode,
  type CheckInvoiceVendorRiskResponse,
} from "../../sdks/typescript/dist/index.js";

const FAIL_CLOSED_VERDICTS = new Set<
  CheckInvoiceVendorRiskResponse["temporal_verdict"]
>([
  "verification_required_unapproved_rule",
  "seller_status_unverified",
  "seller_status_abnormal_date_unknown",
  "seller_not_found",
]);

function summarizeInvoiceVerdict(result: CheckInvoiceVendorRiskResponse): void {
  console.log("\n=== 3. Point-in-Time E-Invoice Vendor Risk ===");
  console.log("Tax code:", result.tax_code);
  console.log("Invoice date:", result.invoice_date);
  console.log("Temporal verdict:", result.temporal_verdict);

  // Fail closed whenever invoice_date predates the modern e-invoice window (2022-07-01),
  // Gate 4 human-approved rules are absent, or seller status cannot be verified.
  const outOfModernWindow =
    result.invoice_date < "2022-07-01" ||
    result.warnings.some((w) => w.includes("OUT_OF_MODERN_EINVOICE_WINDOW"));

  if (
    outOfModernWindow ||
    FAIL_CLOSED_VERDICTS.has(result.temporal_verdict) ||
    result.applicable_regime === null ||
    result.applicable_regime.gate4_approved === false
  ) {
    console.warn(
      outOfModernWindow
        ? "[FAIL-CLOSED] OUT_OF_MODERN_EINVOICE_WINDOW (pre-2022-07-01): Automated modern e-invoice evaluation halted."
        : "[FAIL-CLOSED] Automated VAT/CIT tax deductibility advice halted: unapproved rule or unverified seller status."
    );
    console.warn(
      "Escalate to a licensed tax advisor / chief accountant with official deep links below."
    );
  } else {
    console.log(
      "Applicable regime:",
      result.applicable_regime.regime_label,
      `(Gate 4 approved, cashless threshold: ${result.applicable_regime.cashless_threshold_vnd.toLocaleString("en-US")} VND, proof: ${result.applicable_regime.cashless_proof_required})`
    );
  }

  if (result.earliest_subsequent_adverse_notice_date) {
    console.log(
      "Earliest subsequent adverse notice:",
      result.earliest_subsequent_adverse_notice_date
    );
  }

  if (result.triggering_notices.length > 0) {
    console.log("Triggering adverse notices:");
    for (const notice of result.triggering_notices) {
      console.log(
        `- [${notice.notice_type}] ${notice.notice_number} (${notice.issuing_authority}, effective ${notice.effective_from ?? "unknown"} -> ${notice.effective_to ?? "ongoing"}) — ${notice.source_url}`
      );
    }
  }

  if (result.statutory_citations.length > 0) {
    console.log("Statutory citations:");
    for (const cite of result.statutory_citations) {
      console.log(`- ${cite.doc_number}: ${cite.heading} (${cite.node_uri})`);
    }
  }

  if (result.explanatory_dossier_checklist.length > 0) {
    console.log("Explanatory dossier checklist:");
    for (const item of result.explanatory_dossier_checklist) {
      console.log(`- [${item.required_level}] ${item.item_code}: ${item.title_vi}`);
    }
  }

  if (result.warnings.length > 0) {
    console.warn("Warnings:", result.warnings.join(" | "));
  }
}

async function main(): Promise<void> {
  const apiKey = process.env.DOS_API_KEY;
  if (!apiKey) {
    throw new Error("Set DOS_API_KEY (dos_sk_...) before running this example.");
  }

  const taxCode = normalizeTaxCode(process.env.DOS_TAX_CODE ?? "0101234567");
  const invoiceDate = process.env.DOS_INVOICE_DATE ?? "2026-03-15";
  const invoiceAmountVnd = Number(process.env.DOS_INVOICE_AMOUNT_VND ?? "15000000");
  if (!Number.isFinite(invoiceAmountVnd) || invoiceAmountVnd < 0) {
    throw new Error("DOS_INVOICE_AMOUNT_VND must be a non-negative number.");
  }

  const client = new DosLawClient({
    apiKey,
    baseUrl: process.env.DOS_LAW_BASE_URL ?? "https://api.dos.ai/v1/law",
  });

  // 1. Inspect caller commercial tier and MST Watchlist entitlements
  const entitlements = await client.getEntitlements();
  console.log("=== 1. Entitlements ===");
  console.log(
    `Tier: ${entitlements.tier} | Watchlist plan: ${entitlements.watchlist_plan} (max ${entitlements.watchlist_max_msts} MSTs) | can_write: ${entitlements.can_write}`
  );

  // 2. Look up seller taxpayer status & public risk bulletins (strictly POST JSON body, never GET query string)
  console.log(
    `\n=== 2. Business Risk Lookup (${taxCode}, kind: ${classifyTaxCodeKind(taxCode)}) ===`
  );
  const risk = await client.checkBusinessRisk({
    tax_code: taxCode,
    include_industries: true,
    include_fuzzy_matches: false,
    force_refresh: false,
  });
  console.log("Overall status:", risk.overall_status);
  console.log(
    "Taxpayer profile:",
    risk.entity_profile.official_name ?? "(unnamed)",
    "| tax_status_code:",
    risk.entity_profile.tax_status_code,
    "| degraded:",
    risk.entity_profile.degraded
  );
  console.log(
    `Confirmed signals: ${risk.confirmed_signals.length} | Upcoming notices: ${risk.upcoming_notices?.length ?? 0} | Fuzzy candidates: ${risk.fuzzy_candidates.length}`
  );
  console.log("Official deep links (CAPTCHA-free handoff):");
  console.log("- GDT taxpayer lookup:", risk.official_deep_links.gdt_taxpayer_lookup);
  console.log(
    "- GDT e-invoice risk lookup:",
    risk.official_deep_links.gdt_invoice_risk_lookup
  );
  console.log("Coverage disclaimers:", risk.coverage_disclaimers.join(" | "));

  // 3. Evaluate point-in-time e-invoice vendor risk (Gate 4 cashless thresholds: 5M VND from 2025-07-01, 20M VND prior)
  const invoiceAudit = await client.checkInvoiceVendorRisk({
    tax_code: taxCode,
    invoice_date: invoiceDate,
    invoice_amount_vnd: invoiceAmountVnd,
    invoice_type: "vat_einvoice",
  });
  summarizeInvoiceVerdict(invoiceAudit);
}

main().catch((err: unknown) => {
  if (err instanceof DosLawApiError) {
    if (err.code === "EXECUTION_GATE_BLOCKED") {
      console.error(
        `[FAIL-CLOSED] EXECUTION_GATE_BLOCKED (${err.status}): Zero automated tax advice emitted — escalate to a licensed tax advisor.`
      );
      process.exit(1);
    }
    if (err.status === 402 || err.code === "PAYMENT_REQUIRED") {
      console.error(
        `[FAIL-CLOSED] Paid tier required (${err.code}): upgrade or top up at https://app.dos.ai/billing.`
      );
      process.exit(1);
    }
    console.error(
      `DOS Legal API error [${err.status} ${err.code}] (request_id=${err.requestId ?? "n/a"}): ${err.message}`
    );
    process.exit(1);
  }
  console.error(err);
  process.exit(1);
});
