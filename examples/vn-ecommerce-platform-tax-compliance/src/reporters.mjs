/**
 * Output formatters (JSON, Markdown, SARIF 2.1.0, and formula-injection-safe RFC 4180 CSV)
 * for `examples/vn-ecommerce-platform-tax-compliance`.
 *
 * Ensures every serialized report applies deep secret redaction, separates operative primary
 * statutes from non-operative VBHN consolidated texts, neutralizes spreadsheet formulas in CSV,
 * and embeds explicit plain EN & VI non-legal/non-tax advice disclaimers.
 *
 * @license Apache-2.0
 */

import { serializeCsv } from "./parser.mjs";
import {
  BILINGUAL_DISCLAIMER,
  PACKAGE_VERSION,
  redactObjectDeep,
  redactSecrets,
  TOOL_NAME,
  VBHN_WARNING,
} from "./security.mjs";

export const SARIF_SCHEMA_URL = "https://json.schemastore.org/sarif-2.1.0.json";
export const TOOL_INFO_URI = "https://luat.app/";

function severityToSarifLevel(severity) {
  if (severity === "critical" || severity === "high") return "error";
  if (severity === "medium") return "warning";
  return "note";
}

function severityToSecurityScore(severity) {
  if (severity === "critical") return "9.5";
  if (severity === "high") return "7.5";
  if (severity === "medium") return "5.0";
  return "2.5";
}

function pickLocalizedText(bilingual, lang = "bilingual") {
  if (!bilingual) return "";
  if (typeof bilingual === "string") return bilingual;
  if (lang === "vi") return bilingual.vi || bilingual.en || "";
  if (lang === "en") return bilingual.en || bilingual.vi || "";
  if (bilingual.en && bilingual.vi && bilingual.en !== bilingual.vi) {
    return `${bilingual.en} / ${bilingual.vi}`;
  }
  return bilingual.en || bilingual.vi || "";
}

function formatVnd(amount) {
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    return "N/A";
  }
  return amount.toLocaleString("en-US");
}

function escapeMdCell(raw) {
  return String(raw ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([|[\]!])/g, "\\$1")
    .replace(/`/g, "'");
}

function escapeMdInlineText(raw) {
  return String(raw ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([[\]!`*_~])/g, "\\$1");
}

function formatMdCodeSpan(raw) {
  const clean = String(raw ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  if (!clean.includes("`")) return `\`${clean}\``;
  return `\`\` ${clean.replace(/`/g, "'")} \`\``;
}

function resolveRuleMetadata(ruleId, regime) {
  const wStatute =
    regime === "mixed"
      ? "Decree 117/2025/NĐ-CP (through 2026-06-30) / Decree 252/2026/NĐ-CP (from 2026-07-01)"
      : regime === "decree_252"
        ? "Decree 252/2026/NĐ-CP"
        : "Decree 117/2025/NĐ-CP";
  const wClause =
    regime === "mixed"
      ? "Decree 117/2025/NĐ-CP Art. 5 (through 2026-06-30) or Decree 252/2026/NĐ-CP Ch. III Arts. 43-46 (from 2026-07-01)"
      : regime === "decree_252"
        ? "Decree 252/2026/NĐ-CP Ch. III (Arts. 43-46, guiding Law 108/2025/QH15, effective 2026-07-01)"
        : "Decree 117/2025/NĐ-CP Art. 5 (effective 2025-07-01 through 2026-06-30)";
  const includes252 = regime === "decree_252" || regime === "mixed";

  const table = {
    "decree-117-under-withholding": {
      short: `Platform VAT/PIT under-withholding under ${wStatute}`,
      full: `Payment-enabled e-commerce platform withheld less VAT or PIT than mandated by ${wClause}.`,
      help: includes252
        ? "Hold seller payout and withhold full statutory VAT & PIT rates (Goods 1%/0.5%-1%, Services 5%/2%-5%, Transport/Attached 3%/1.5%-2%; from 2026-07-01 undetermined category defaults to highest rate 5% VAT + 2%/5% PIT per Decree 252/2026 Art. 44(2)(b))."
        : "Hold seller payout and withhold full statutory VAT & PIT rates (Goods 1%/0.5%-1%, Services 5%/2%-5%, Transport/Attached 3%/1.5%-2%).",
    },
    "decree-117-over-withholding": {
      short: `Platform VAT/PIT over-withholding under ${wStatute}`,
      full: `Platform deducted more VAT/PIT than required under ${wClause}.`,
      help: "Reconcile and refund/offset excess tax withheld to the seller.",
    },
    "decree-117-non-payment-self-declaration": {
      short: `Non-payment platform requires seller self-declaration notice under ${wStatute}`,
      full: `Platforms without payment functionality do not withhold tax under ${wStatute}, but household/individual sellers must self-declare via thuongmaidientu.gdt.gov.vn.`,
      help: "Send automated self-declaration notice to the seller and report seller KYC data to GDT.",
    },
    "decree-252-art44-2b-highest-rate-fallback": {
      short: "Decree 252/2026/NĐ-CP Art. 44(2)(b) highest-rate fallback applied for undetermined category",
      full: "When the platform cannot determine whether a transaction is goods vs. services (or specific service category), Decree 252/2026/NĐ-CP Art. 44(2)(b) requires withholding at the highest applicable tax rate (5% VAT + 2% resident / 5% non-resident PIT).",
      help: "Retain highest-rate withholding or classify the SKU accurately into goods, services, or transport_or_attached_services.",
    },
    "policy-decree-252-art44-2b-unclassified-rate-violation": {
      short: "Policy violates Decree 252/2026/NĐ-CP Art. 44(2)(b) highest-rate rule for undetermined transactions",
      full: "Effective 2026-07-01, Decree 252/2026/NĐ-CP Art. 44(2)(b) prohibits applying the lowest/goods rate or zero withholding when a transaction's goods/service category cannot be determined.",
      help: "Update policy to mandate the highest applicable VAT/PIT rate (5% VAT + 2% resident / 5% non-resident PIT) whenever goods vs. services cannot be determined.",
    },
    "policy-decree-252-art44-2b-fallback-omitted": {
      short: "Policy withholding schedule omits Decree 252/2026/NĐ-CP Art. 44(2)(b) highest-rate fallback",
      full: "Effective 2026-07-01, platform withholding schedules should explicitly document the Art. 44(2)(b) highest-rate fallback when goods vs. services cannot be determined.",
      help: "Add an explicit Art. 44(2)(b) fallback clause requiring highest-rate withholding (5% VAT + 2%/5% PIT) for undetermined transactions.",
    },
    "policy-ecommerce-law-122-decree-248-disclosure": {
      short: "Policy omits E-Commerce Law 122/2025/QH15 & Decree 248/2026/NĐ-CP registration & KYC disclosures",
      full: "Effective 2026-07-01, E-Commerce Law 122/2025/QH15 and Decree 248/2026/NĐ-CP (repealing Decrees 52/2013/NĐ-CP and 85/2021/NĐ-CP) govern MOIT marketplace registration and seller KYC disclosures.",
      help: "Add MOIT registration (https://online.gov.vn/) and seller KYC terms citing Law 122/2025/QH15 and Decree 248/2026/NĐ-CP.",
    },
    "policy-ecommerce-decree-52-85-disclosure": {
      short: "Policy omits E-Commerce Decree 52/2013/NĐ-CP & 85/2021/NĐ-CP registration & KYC disclosures",
      full: "Prior to 2026-07-01, Decrees 52/2013/NĐ-CP and 85/2021/NĐ-CP governed MOIT marketplace registration and seller KYC obligations.",
      help: "Add MOIT registration (https://online.gov.vn/) and seller KYC terms citing Decrees 52/2013/NĐ-CP & 85/2021/NĐ-CP.",
    },
    "corporate-seller-improper-withholding": {
      short: `Corporate enterprise seller improperly subjected to ${wStatute} withholding`,
      full: `Corporate enterprises are excluded from ${wStatute} individual/HKD withholding and self-declare VAT/CIT.`,
      help: "Reverse improper withholding and verify corporate e-invoice compliance instead.",
    },
    "corporate-mst-invalid": {
      short: "Corporate seller missing or invalid Vietnam enterprise MST check digit",
      full: "Enterprise sellers must provide a valid 10-digit or 13-digit (10-3) MST passing Vietnam's official weighted mod-11 check digit.",
      help: "Verify enterprise MST on https://tracuunnt.gdt.gov.vn/ before granting corporate withholding exclusion.",
    },
    "corporate-seller-tax-risk-adverse": {
      short: "Adverse GDT taxpayer risk bulletin recorded for corporate seller MST",
      full: "Corporate seller MST has an active adverse taxpayer notice (e.g. abandoned address or suspended e-invoices).",
      help: "HOLD settlement payout and verify MST status on https://tracuunnt.gdt.gov.vn/.",
    },
    "corporate-einvoice-missing": {
      short: "Corporate seller missing compliant e-invoice",
      full: "Corporate sellers must issue compliant e-invoices under Decree 123/2020/NĐ-CP -> 70/2025/NĐ-CP -> 254/2026/NĐ-CP.",
      help: "Require verified e-invoice XML on https://hoadondientu.gdt.gov.vn/ before finalizing settlement.",
    },
    "law-48-2024-cashless-threshold-violation": {
      short: "Corporate settlement breaches Law 48/2024/QH15 5,000,000 VND cashless VAT threshold",
      full: "Effective 2025-07-01, Law 48/2024/QH15 requires cashless payment proof for transactions >= 5,000,000 VND to deduct input VAT.",
      help: "Use verified cashless bank transfer / escrow channels and retain UNC proof.",
    },
    "seller-identity-missing-or-invalid": {
      short: "Household/individual seller missing or invalid MST / 12-digit CCCD",
      full: `${wStatute} and Circular 86/2024/TT-BTC require valid MST or 12-digit CCCD/personal ID.`,
      help: "Block payout until seller provides verified MST or 12-digit CCCD.",
    },
    "citation-expired-superseded": {
      short: "Expired or superseded Vietnamese statute cited",
      full: "Policy or settlement record cites a Vietnamese statute that is expired or superseded as of the audit date.",
      help: "Replace expired statutes (e.g. 59/2010/QH12, 01/2021/NĐ-CP, 13/2008/QH12, 38/2019/QH14, 117/2025/NĐ-CP, 91/2022/NĐ-CP, 52/2013/NĐ-CP, 85/2021/NĐ-CP) with operative primary statutes.",
    },
    "citation-vbhn-non-operative": {
      short: "Consolidated text (VBHN) cited instead of operative primary statute",
      full: "Consolidated texts (Văn bản hợp nhất) are non-operative editorial references.",
      help: "Cite the operative primary Law/Decree/Circular and amending statutes directly.",
    },
  };
  return table[ruleId] || null;
}

function encodeSarifArtifactUri(relPath) {
  return String(relPath || "ecommerce-tax-target")
    .replace(/\\/g, "/")
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

/**
 * Builds a valid SARIF 2.1.0 report object (compatible with GitHub Code Scanning).
 */
export function buildSarifReport(report, { lang = "en", secretsToRedact = [] } = {}) {
  const safeReport = redactObjectDeep(report, secretsToRedact);
  const rulesById = new Map();
  const results = [];

  const relPath =
    safeReport.document?.relPath || safeReport.batch?.relPath || "ecommerce-tax-target";
  const artifactUri = encodeSarifArtifactUri(relPath);

  // Determine the actual statutory regime(s) per ruleId from finding.statutoryRefs so mixed-date
  // batches (e.g. June 2026 + Dec 2026 orders) never mislabel a Decree 117 finding as Decree 252.
  const ruleRegimes = new Map();
  for (const finding of safeReport.allFindings || []) {
    const rid = String(finding.ruleId || "ecommerce-tax-finding");
    const refs = Array.isArray(finding.statutoryRefs) ? finding.statutoryRefs : [];
    const has252 = refs.includes("252/2026/NĐ-CP");
    const has117 = refs.includes("117/2025/NĐ-CP");
    const prev = ruleRegimes.get(rid) || { has117: false, has252: false };
    ruleRegimes.set(rid, { has117: prev.has117 || has117, has252: prev.has252 || has252 });
  }
  const getRuleRegime = (rid) => {
    const seen = ruleRegimes.get(rid);
    if (seen?.has117 && seen?.has252) return "mixed";
    if (seen?.has252) return "decree_252";
    if (seen?.has117) return "decree_117";
    return safeReport.timeline?.decree_252_2026_active ? "decree_252" : "decree_117";
  };

  for (const finding of safeReport.allFindings || []) {
    const ruleId = String(finding.ruleId || "ecommerce-tax-finding");
    const level = severityToSarifLevel(finding.severity);
    const titleText = pickLocalizedText(finding.title, lang);
    const riskText = pickLocalizedText(finding.riskSummary, lang);
    const remediationText = pickLocalizedText(finding.remediation, lang);

    if (!rulesById.has(ruleId)) {
      const regime = getRuleRegime(ruleId);
      const meta = resolveRuleMetadata(ruleId, regime);
      const regimeTags =
        regime === "mixed"
          ? ["decree-117-2025", "decree-252-2026"]
          : regime === "decree_252"
            ? ["decree-252-2026"]
            : ["decree-117-2025"];
      rulesById.set(ruleId, {
        id: ruleId,
        name: ruleId
          .split(/[^A-Za-z0-9]+/)
          .filter(Boolean)
          .map((w) => w[0].toUpperCase() + w.slice(1))
          .join(""),
        shortDescription: {
          text: redactSecrets(meta ? meta.short : titleText, secretsToRedact),
        },
        fullDescription: {
          text: redactSecrets(meta ? meta.full : riskText || titleText, secretsToRedact),
        },
        help: {
          text: redactSecrets(
            `${meta ? meta.help : remediationText || "Review against official primary statutes on https://luat.app/."}\n\n${BILINGUAL_DISCLAIMER.en}`,
            secretsToRedact
          ),
        },
        defaultConfiguration: { level },
        properties: {
          category: finding.category || "ecommerce_tax_compliance",
          severity: finding.severity || "medium",
          "security-severity": severityToSecurityScore(finding.severity),
          tags: [
            "vietnam-law",
            "ecommerce-tax",
            ...regimeTags,
            String(finding.category || "ecommerce_tax_compliance"),
          ],
        },
      });
    }

    const physicalLocation = {
      artifactLocation: { uri: artifactUri },
    };
    if (Number.isInteger(finding.line) && finding.line >= 1) {
      physicalLocation.region = { startLine: finding.line };
    }
    const location = { physicalLocation };
    if (finding.orderId || finding.sellerId) {
      location.logicalLocations = [
        ...(finding.orderId ? [{ name: finding.orderId, kind: "order" }] : []),
        ...(finding.sellerId ? [{ name: finding.sellerId, kind: "seller" }] : []),
      ];
    }

    results.push({
      ruleId,
      level,
      message: {
        text: redactSecrets(
          `${titleText}. ${riskText}${remediationText ? ` | Remediation: ${remediationText}` : ""}`,
          secretsToRedact
        ),
      },
      locations: [location],
      properties: {
        source: finding.source || "ecommerce_tax",
        category: finding.category || "ecommerce_tax_compliance",
        severity: finding.severity || "medium",
        orderId: finding.orderId || null,
        sellerId: finding.sellerId || null,
        asOfDate: safeReport.asOfDate,
        decision: safeReport.decision,
        remediation: redactSecrets(remediationText, secretsToRedact),
      },
    });
  }

  return redactObjectDeep(
    {
      $schema: SARIF_SCHEMA_URL,
      version: "2.1.0",
      runs: [
        {
          tool: {
            driver: {
              name: TOOL_NAME,
              version: PACKAGE_VERSION,
              informationUri: TOOL_INFO_URI,
              rules: Array.from(rulesById.values()),
            },
          },
          properties: {
            kind: safeReport.kind,
            mode: safeReport.mode,
            asOfDate: safeReport.asOfDate,
            decision: safeReport.decision,
            operativeWithholdingStatute: safeReport.timeline?.platform_withholding_statute || null,
            operativeEcommerceStatute: safeReport.timeline?.ecommerce_law
              ? `${safeReport.timeline.ecommerce_law} + ${safeReport.timeline.ecommerce_decree}`
              : safeReport.timeline?.ecommerce_decree || null,
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          results,
        },
      ],
    },
    secretsToRedact
  );
}

export function formatJsonReport(report, { secretsToRedact = [] } = {}) {
  const safe = redactObjectDeep(report, secretsToRedact);
  return `${JSON.stringify(safe, null, 2)}\n`;
}

export function formatSarifReport(report, { lang = "en", secretsToRedact = [] } = {}) {
  const sarif = buildSarifReport(report, { lang, secretsToRedact });
  return `${JSON.stringify(sarif, null, 2)}\n`;
}

/**
 * Renders a settlement batch or policy compliance report as GitHub-Flavored Markdown.
 */
export function formatMarkdownReport(report, { lang = "bilingual", secretsToRedact = [] } = {}) {
  const safe = redactObjectDeep(report, secretsToRedact);
  const lines = [];

  lines.push(
    "# DOS.AI Vietnam E-Commerce Platform & Household Seller Tax (Decree 117/2025/NĐ-CP -> 252/2026/NĐ-CP) Compliance Report"
  );
  lines.push("");
  lines.push(`- **Decision (Fail-Closed Gate):** \`${safe.decision}\``);
  lines.push(`- **Audit Kind:** \`${safe.kind}\``);
  lines.push(`- **Verification Mode:** \`${safe.mode}\` | **Starter Version:** \`${safe.version || PACKAGE_VERSION}\``);
  lines.push(`- **As-Of Date (Asia/Ho_Chi_Minh):** \`${safe.asOfDate}\``);

  if (safe.timeline) {
    const ecomLabel = safe.timeline.ecommerce_law
      ? `${safe.timeline.ecommerce_law} + ${safe.timeline.ecommerce_decree}${safe.timeline.ecommerce_art_53_transition_active ? ` (Art. 53 transition through ${safe.timeline.ecommerce_art_53_transition_end_date})` : ""}`
      : `${safe.timeline.ecommerce_decree}${safe.timeline.ecommerce_amending_decree ? ` + ${safe.timeline.ecommerce_amending_decree}` : ""}`;
    lines.push(
      `- **Operative Statutes at As-Of Date:** Withholding \`${safe.timeline.platform_withholding_statute}\` | E-Commerce \`${ecomLabel}\` | E-Invoice \`${safe.timeline.operative_einvoice_decree}${safe.timeline.amending_einvoice_decree ? ` + ${safe.timeline.amending_einvoice_decree}` : ""}\` | VAT \`${safe.timeline.vat_law}\` (Cashless: \`${formatVnd(safe.timeline.cashless_threshold_vnd)} VND\`) | Consumer \`${safe.timeline.consumer_protection_law}\` | Tax Admin \`${safe.timeline.tax_administration_law}\` | Enterprise Reg \`${safe.timeline.enterprise_registration_decree}\``
    );
  }

  if (safe.document) {
    lines.push(
      `- **Document:** ${formatMdCodeSpan(safe.document.relPath)} (${String(safe.document.format || "").toUpperCase()}, ${safe.document.byteSize} bytes)`
    );
  }
  if (safe.batch) {
    const dc = safe.batch.decisionCounts || { allow: 0, warn: 0, hold: 0 };
    lines.push(
      `- **Settlement Batch:** ${formatMdCodeSpan(safe.batch.batchId)} (${formatMdCodeSpan(safe.batch.relPath)}, ${safe.batch.orderCount} orders — ALLOW: **${dc.allow}**, WARN: **${dc.warn}**, HOLD: **${dc.hold}**)`
    );
  }
  if (safe.totals) {
    lines.push(
      `- **Withholding Totals (VND):** Gross Revenue \`${formatVnd(safe.totals.total_gross_revenue_vnd)}\` | Expected VAT \`${formatVnd(safe.totals.total_expected_vat_vnd)}\` | Expected PIT \`${formatVnd(safe.totals.total_expected_pit_vnd)}\` | Actual Withheld \`${formatVnd(safe.totals.total_actual_withheld_vnd)}\` | Shortfall \`${formatVnd(safe.totals.total_shortfall_vnd)}\``
    );
  }
  if (safe.summary) {
    lines.push(
      `- **Findings Summary:** Critical: **${safe.summary.critical}** | High: **${safe.summary.high}** | Medium: **${safe.summary.medium}** | Low: **${safe.summary.low}** (Total: **${safe.summary.totalFindings}**)`
    );
  }
  lines.push("");

  if (Array.isArray(safe.orders) && safe.orders.length > 0) {
    lines.push("## 1. Marketplace Seller Settlement Gate Results");
    lines.push("");
    lines.push(
      "| Order | Platform | Seller | Type | Residency | Category | Gross (VND) | Expected VAT/PIT | Actual VAT/PIT | Decision | Findings |"
    );
    lines.push(
      "| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |"
    );
    for (const o of safe.orders) {
      const expLabel =
        o.withholding?.expected_vat_vnd !== null && o.withholding?.expected_pit_vnd !== null
          ? `${formatVnd(o.withholding.expected_vat_vnd)} / ${formatVnd(o.withholding.expected_pit_vnd)}`
          : "N/A";
      const actLabel = `${formatVnd(o.vat_withheld_vnd)} / ${formatVnd(o.pit_withheld_vnd)}`;
      const codes =
        Array.isArray(o.findings) && o.findings.length > 0
          ? o.findings.map((f) => `${f.severity}:${f.ruleId}`).join("; ")
          : "OK";
      lines.push(
        `| \`${escapeMdCell(o.order_id)}\` | ${escapeMdCell(o.platform)} | \`${escapeMdCell(o.seller_id)}\` | \`${escapeMdCell(o.seller_type)}\` | ${escapeMdCell(o.residency_status || "—")} | \`${escapeMdCell(o.supply_category || "—")}\` | ${formatVnd(o.gross_revenue_vnd)} | ${expLabel} | ${actLabel} | **${escapeMdCell(o.decision)}** | ${escapeMdCell(codes)} |`
      );
    }
    lines.push("");
  }

  lines.push("## 2. Detailed Compliance Findings");
  lines.push("");
  if (!safe.allFindings || safe.allFindings.length === 0) {
    const activeW = safe.timeline?.platform_withholding_statute || "252/2026/NĐ-CP";
    lines.push(`_No ${activeW} withholding, e-commerce governance, e-invoice, consumer protection, or citation issues detected._`);
    lines.push("");
  } else {
    for (const f of safe.allFindings) {
      const targetMeta = f.orderId
        ? `Order ${formatMdCodeSpan(f.orderId)} (Seller ${formatMdCodeSpan(f.sellerId || "N/A")})`
        : `Line ${f.line || 1}`;
      lines.push(
        `### [${String(f.severity || "medium").toUpperCase()}] \`${escapeMdCell(f.ruleId)}\` (${targetMeta}, category: \`${escapeMdCell(f.category)}\`)`
      );
      lines.push("");
      lines.push(`- **Issue:** ${escapeMdInlineText(pickLocalizedText(f.title, lang))}`);
      if (f.excerpt) {
        lines.push(`- **Evidence / Excerpt:** ${formatMdCodeSpan(f.excerpt)}`);
      }
      lines.push(`- **Risk Summary:** ${escapeMdInlineText(pickLocalizedText(f.riskSummary, lang))}`);
      lines.push(`- **Remediation:** ${escapeMdInlineText(pickLocalizedText(f.remediation, lang))}`);
      if (Array.isArray(f.statutoryRefs) && f.statutoryRefs.length > 0) {
        lines.push(`- **Statutory Basis:** ${f.statutoryRefs.join(", ")}`);
      }
      lines.push("");
    }
  }

  if (safe.citations) {
    lines.push("## 3. Operative Primary Statute Verification");
    lines.push("");
    if (!safe.citations.operative || safe.citations.operative.length === 0) {
      lines.push("_No operative primary statutory citations extracted._");
      lines.push("");
    } else {
      lines.push("| Target | Citation | Status | Verdict | Notes |");
      lines.push("| --- | --- | --- | --- | --- |");
      for (const c of safe.citations.operative) {
        const target = c.orderId ? escapeMdCell(c.orderId) : `Line ${c.line || 1}`;
        const label = escapeMdCell(c.docNumber || c.canonicalUri || c.raw);
        const warningText = (c.warnings || []).join(" ");
        const note = warningText
          ? escapeMdCell(warningText)
          : c.resolvedUrl
            ? `[luat.app](${c.resolvedUrl})`
            : "—";
        lines.push(
          `| ${target} | \`${label}\` | \`${escapeMdCell(c.status)}\` | \`${escapeMdCell(c.verdict)}\` | ${note} |`
        );
      }
      lines.push("");
    }

    lines.push("## 4. Consolidated Texts (VBHN / Văn bản hợp nhất) — Non-Operative Reference Separation");
    lines.push("");
    if (!safe.citations.consolidatedVbhn || safe.citations.consolidatedVbhn.length === 0) {
      lines.push("_No consolidated VBHN references detected._");
      lines.push("");
    } else {
      lines.push(`> **EN:** ${VBHN_WARNING.en}`);
      lines.push(`> **VI:** ${VBHN_WARNING.vi}`);
      lines.push("");
      for (const v of safe.citations.consolidatedVbhn) {
        const target = v.orderId ? `Order ${formatMdCodeSpan(v.orderId)}` : `Line ${v.line || 1}`;
        const label = escapeMdCell(v.docNumber || v.canonicalUri || v.raw);
        lines.push(`- **${target}:** \`${label}\` — \`${escapeMdCell(v.status)}\``);
      }
      lines.push("");
    }
  }

  if (safe.complianceImpact) {
    lines.push("## 5. Regulatory Impact Summary (2025–2026 E-Commerce & Tax Reforms: 117/2025 -> 252/2026 & 122/2025 / 248/2026)");
    lines.push("");
    lines.push(
      `- **Target URI:** \`${safe.complianceImpact.target_uri}\` (${safe.complianceImpact.date_a} -> ${safe.complianceImpact.date_b})`
    );
    lines.push(
      `- **Impact Level:** \`${safe.complianceImpact.impact_level}\` | **Human Review Required:** \`${Boolean(safe.complianceImpact.human_review_required)}\``
    );
    for (const item of safe.complianceImpact.action_items || []) {
      lines.push(`  - ${item}`);
    }
    lines.push("");
  }

  lines.push("## Legal & Tax Advice Disclaimer / Tuyên bố miễn trừ trách nhiệm");
  lines.push("");
  lines.push(`> **EN:** ${BILINGUAL_DISCLAIMER.en}`);
  lines.push(">");
  lines.push(`> **VI:** ${BILINGUAL_DISCLAIMER.vi}`);
  lines.push("");

  return redactSecrets(lines.join("\n"), secretsToRedact);
}

/**
 * Renders a settlement batch (or policy findings) report as formula-injection-safe RFC 4180 CSV.
 */
export function formatCsvReport(report, { secretsToRedact = [] } = {}) {
  const safe = redactObjectDeep(report, secretsToRedact);

  if (Array.isArray(safe.orders)) {
    const headers = [
      "order_id",
      "decision",
      "platform",
      "platform_has_payment",
      "seller_id",
      "seller_name",
      "seller_type",
      "residency_status",
      "seller_id_valid",
      "seller_id_kind",
      "supply_category",
      "settlement_date",
      "payment_method",
      "einvoice_issued",
      "operative_withholding_statute",
      "operative_einvoice_decree",
      "gross_revenue_vnd",
      "vat_rate_pct",
      "pit_rate_pct",
      "expected_vat_vnd",
      "expected_pit_vnd",
      "vat_withheld_vnd",
      "pit_withheld_vnd",
      "business_risk_status",
      "finding_codes",
    ];

    const rows = safe.orders.map((o) => [
      o.order_id ?? "",
      o.decision ?? "HOLD",
      o.platform ?? "",
      o.platform_has_payment === true ? "true" : o.platform_has_payment === false ? "false" : "",
      o.seller_id ?? "",
      o.seller_name ?? "",
      o.seller_type ?? "",
      o.residency_status ?? "",
      o.seller_id_validation?.valid ? "true" : "false",
      o.seller_id_validation?.kind ?? "",
      o.supply_category ?? "",
      o.settlement_date ?? "",
      o.payment_method ?? "",
      o.einvoice_issued === true ? "true" : o.einvoice_issued === false ? "false" : "",
      o.timeline?.platform_withholding_statute ?? "",
      o.timeline?.operative_einvoice_decree ?? "",
      o.gross_revenue_vnd ?? "",
      o.withholding?.vat_rate_pct ?? "",
      o.withholding?.pit_rate_pct ?? "",
      o.withholding?.expected_vat_vnd ?? "",
      o.withholding?.expected_pit_vnd ?? "",
      o.vat_withheld_vnd ?? "",
      o.pit_withheld_vnd ?? "",
      o.business_risk?.overall_status ?? "",
      Array.isArray(o.findings) ? o.findings.map((f) => f.ruleId).join(";") : "",
    ]);

    return serializeCsv(headers, rows);
  }

  const headers = [
    "line",
    "severity",
    "rule_id",
    "category",
    "title_en",
    "title_vi",
    "excerpt",
    "statutory_refs",
  ];
  const rows = (safe.allFindings || []).map((f) => [
    f.line ?? 1,
    f.severity ?? "medium",
    f.ruleId ?? "",
    f.category ?? "",
    f.title?.en ?? "",
    f.title?.vi ?? "",
    f.excerpt ?? "",
    Array.isArray(f.statutoryRefs) ? f.statutoryRefs.join(";") : "",
  ]);
  return serializeCsv(headers, rows);
}
