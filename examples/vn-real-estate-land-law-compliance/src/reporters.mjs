/**
 * Output formatters (JSON, Markdown, SARIF 2.1.0) for `examples/vn-real-estate-land-law-compliance`.
 *
 * Ensures every serialized report applies deep secret redaction, separates operative primary
 * statutes from non-operative VBHN consolidated texts, and embeds explicit plain EN & VI
 * non-legal/non-tax advice disclaimers.
 *
 * @license Apache-2.0
 */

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

const GENERIC_RULE_METADATA = Object.freeze({
  "citation-expired-superseded": {
    short: "Expired or superseded Vietnamese real estate / land statute cited",
    full: "Contract or transaction batch cites a Vietnamese legal instrument that is expired or superseded as of the audit date.",
    help: "Replace superseded citations (45/2013/QH13 -> 31/2024/QH15, 65/2014/QH13 -> 27/2023/QH15, 66/2014/QH13 -> 29/2023/QH15, 01/2021/NĐ-CP -> 168/2025/NĐ-CP, 13/2008/QH12 -> 48/2024/QH15).",
  },
  "citation-vbhn-non-operative": {
    short: "Consolidated text (VBHN) cited instead of operative primary statute",
    full: "Consolidated texts (Văn bản hợp nhất) are non-operative editorial references and do not replace primary statutes.",
    help: "Cite the operative primary Law/Decree/Circular and amending statutes directly.",
  },
  "citation-not-found": {
    short: "Vietnamese statutory citation not found in DOS Legal registry",
    full: "Extracted citation could not be matched to an official primary statute.",
    help: "Verify exact statutory document number and article on https://luat.app/.",
  },
  "citation-not-yet-effective": {
    short: "Vietnamese statute not effective on audit date",
    full: "Cited statute is not effective as of the configured as-of date.",
    help: "Cite the operative statute effective on the audit date.",
  },
  "re-offplan-deposit-cap": {
    short: "Off-plan housing deposit exceeds 5% statutory ceiling (Art. 23(5) Law 29/2023/QH15)",
    full: "Effective 2024-08-01, developers may collect an off-plan housing deposit of at most 5% of the sale/lease-purchase price.",
    help: "Cap off-plan deposit at <= 5% and collect only after meeting Art. 24 sales eligibility conditions.",
  },
  "re-offplan-deposit-before-eligibility": {
    short: "Off-plan deposit collected prior to sales eligibility (Art. 23(5) & Art. 24 Law 29/2023/QH15)",
    full: "Project developers may only collect off-plan deposits after housing satisfies statutory eligibility conditions under Art. 24.",
    help: "Obtain written provincial housing authority eligibility notice before collecting any off-plan deposit.",
  },
  "re-offplan-initial-payment-cap": {
    short: "Off-plan initial payment exceeds 30% including deposit (Art. 25(1) Law 29/2023/QH15)",
    full: "First payment for off-plan housing cannot exceed 30% of contract value, explicitly including the deposit.",
    help: "Cap first installment (inclusive of deposit) at <= 30% of contract value.",
  },
  "re-offplan-prehandover-cap": {
    short: "Pre-handover cumulative payment exceeds 70% (domestic) / 50% (FDI or lease-purchase) cap (Art. 25 Law 29/2023/QH15)",
    full: "Cumulative pre-handover payments cannot exceed 70% for domestic developers or 50% for foreign-invested (FDI) developers and off-plan lease-purchase contracts.",
    help: "Restructure installment schedule within statutory pre-handover ceilings.",
  },
  "re-offplan-pre-lurc-cap": {
    short: "Pre-LURC/pink-book cumulative payment exceeds 95% cap (Art. 25(3) Law 29/2023/QH15)",
    full: "Developers cannot collect more than 95% of contract value before the buyer is issued the LURC/pink book.",
    help: "Retain >= 5% of contract value payable upon LURC/pink-book issuance.",
  },
  "re-offplan-bank-guarantee": {
    short: "Missing mandatory off-plan housing bank guarantee approval/option (Art. 26 Law 29/2023/QH15)",
    full: "Off-plan housing developers must obtain commercial bank guarantee approval and provide buyers a written choice.",
    help: "Secure commercial bank guarantee approval and document the buyer's written choice.",
  },
  "re-non-cash-bank-payment-required": {
    short: "Cash payment violates mandatory bank-account receipt rule for real estate enterprises (Art. 48 Law 29/2023/QH15)",
    full: "Real estate project developers and real estate business/service enterprises must receive payments via lawful bank accounts in Vietnam.",
    help: "Require bank transfer to a licensed credit institution or foreign bank branch in Vietnam.",
  },
  "vat-48-2024-cashless-threshold": {
    short: "Cash payment breaches 5,000,000 VND VAT cashless threshold (Law 48/2024/QH15 & Decree 181/2025/NĐ-CP)",
    full: "Effective 2025-07-01, input VAT creditability requires non-cash payment vouchers for purchases >= 5,000,000 VND.",
    help: "Settle via non-cash bank transfer and retain payment vouchers for VAT creditability.",
  },
  "re-payment-method-missing": {
    short: "Required payment_method field omitted (fail-closed WARN)",
    full: "Explicit payment_method is required to verify Art. 48 Law 29/2023/QH15 bank-transfer and Law 48/2024/QH15 VAT cashless compliance.",
    help: 'Populate payment_method ("bank_transfer", "cash", or "mixed_cash_bank") and re-run.',
  },
  "re-offplan-insufficient-data": {
    short: "Required off-plan housing compliance field omitted (fail-closed WARN)",
    full: "Off-plan transactions require explicit deposit, installment, pre-handover, pre-LURC, sales eligibility notice, and bank guarantee fields so the gate never defaults to ALLOW on missing data.",
    help: "Populate all required off-plan compliance fields in the transaction JSON and re-run the audit.",
  },
  "re-dual-price-tax-evasion": {
    short: "Dual-price / under-declared contract price clause violates Art. 47 Law 29/2023/QH15",
    full: "Real estate business contracts must record the actual transaction price truthfully.",
    help: "Remove dual-price clauses and record the full actual transaction price.",
  },
});

function encodeSarifArtifactUri(relPath) {
  return String(relPath || "real-estate-target")
    .replace(/\\/g, "/")
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

/**
 * Builds a valid SARIF 2.1.0 object (compatible with GitHub Code Scanning).
 */
export function buildSarifReport(report, { lang = "en", secretsToRedact = [] } = {}) {
  const safeReport = redactObjectDeep(report, secretsToRedact);
  const rulesById = new Map();
  const results = [];

  const relPath =
    safeReport.document?.relPath || safeReport.batch?.relPath || "real-estate-compliance-target";
  const artifactUri = encodeSarifArtifactUri(relPath);

  for (const finding of safeReport.allFindings || []) {
    const ruleId = String(finding.ruleId || "real-estate-compliance-finding");
    const level = severityToSarifLevel(finding.severity);
    const titleText = pickLocalizedText(finding.title, lang);
    const riskText = pickLocalizedText(finding.riskSummary, lang);
    const remediationText = pickLocalizedText(finding.remediation, lang);

    if (!rulesById.has(ruleId)) {
      const genericMeta = GENERIC_RULE_METADATA[ruleId];
      rulesById.set(ruleId, {
        id: ruleId,
        name: ruleId
          .split(/[^A-Za-z0-9]+/)
          .filter(Boolean)
          .map((w) => w[0].toUpperCase() + w.slice(1))
          .join(""),
        shortDescription: {
          text: redactSecrets(genericMeta ? genericMeta.short : titleText, secretsToRedact),
        },
        fullDescription: {
          text: redactSecrets(
            genericMeta ? genericMeta.full : riskText || titleText,
            secretsToRedact
          ),
        },
        help: {
          text: redactSecrets(
            `${genericMeta ? genericMeta.help : remediationText || "Review against official primary statutes on https://luat.app/."}\n\n${BILINGUAL_DISCLAIMER.en}`,
            secretsToRedact
          ),
        },
        defaultConfiguration: {
          level,
        },
        properties: {
          category: finding.category || "real_estate_compliance",
          severity: finding.severity || "medium",
          "security-severity": severityToSecurityScore(finding.severity),
          tags: [
            "vietnam-law",
            "real-estate-land-law",
            String(finding.category || "real_estate_compliance"),
          ],
        },
      });
    }

    const startLine = Number.isInteger(finding.line) && finding.line >= 1 ? finding.line : 1;
    const location = {
      physicalLocation: {
        artifactLocation: {
          uri: artifactUri,
        },
        region: {
          startLine,
        },
      },
    };
    if (finding.transactionId) {
      location.logicalLocations = [
        {
          name: finding.transactionId,
          kind: "transaction",
        },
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
        source: finding.source || "real_estate_compliance",
        category: finding.category || "real_estate_compliance",
        severity: finding.severity || "medium",
        transactionId: finding.transactionId || null,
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

function escapeMdCell(raw) {
  return String(raw ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\|/g, "\\|")
    .replace(/`/g, "'");
}

function escapeMdInline(raw) {
  return String(raw ?? "")
    .replace(/[\r\n\u0000-\u001F\u007F]+/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/!/g, "&#33;")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/`/g, "'")
    .trim();
}

function formatMdCodeSpan(raw) {
  const clean = String(raw ?? "").replace(/[\r\n]+/g, " ");
  if (!clean.includes("`")) return `\`${clean}\``;
  return `\`\` ${clean.replace(/`/g, "'")} \`\``;
}

export function formatMarkdownReport(report, { lang = "bilingual", secretsToRedact = [] } = {}) {
  const safe = redactObjectDeep(report, secretsToRedact);
  const lines = [];

  lines.push(
    "# DOS.AI Vietnam Real Estate, Land Law (31/2024/QH15), Housing (27/2023/QH15) & Real Estate Business (29/2023/QH15) Compliance Report"
  );
  lines.push("");
  lines.push(`- **Decision (Fail-Closed Gate):** \`${safe.decision}\``);
  lines.push(`- **Audit Kind:** \`${safe.kind}\``);
  lines.push(`- **Verification Mode:** \`${safe.mode}\``);
  lines.push(`- **As-Of Date (Asia/Ho_Chi_Minh):** \`${safe.asOfDate}\``);

  if (safe.document) {
    lines.push(
      `- **Document:** ${formatMdCodeSpan(safe.document.relPath)} (${safe.document.format.toUpperCase()}, ${safe.document.byteSize} bytes)`
    );
  }
  if (safe.batch) {
    lines.push(
      `- **Project Batch:** ${formatMdCodeSpan(safe.batch.batchId)} (${formatMdCodeSpan(safe.batch.relPath)}, ${safe.batch.transactionCount} transactions — ALLOW: **${safe.batch.decisionCounts.allow}**, WARN: **${safe.batch.decisionCounts.warn}**, HOLD: **${safe.batch.decisionCounts.hold}**)`
    );
  }
  lines.push(
    `- **Findings Summary:** Critical: **${safe.summary.critical}** | High: **${safe.summary.high}** | Medium: **${safe.summary.medium}** | Low: **${safe.summary.low}** (Total: **${safe.summary.totalFindings}**)`
  );
  if (safe.citations) {
    lines.push(
      `- **Citations Checked:** ${safe.citations.totalCitations} total (Operative primary: **${safe.citations.operativeCount}**, Consolidated VBHN: **${safe.citations.vbhnCount}**, Expired/Superseded: **${safe.citations.expiredOrSupersededCount}**)`
    );
  }
  lines.push("");

  if (Array.isArray(safe.transactions) && safe.transactions.length > 0) {
    lines.push("## 1. Real Estate Transaction Gate Results");
    lines.push("");
    lines.push(
      "| Transaction | Type | Developer | Deposit % | Initial % | Pre-Handover % | Pre-LURC % | Payment | Decision | Findings |"
    );
    lines.push("| --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- | ---: |");
    const fmtPct = (v) => (v === null || v === undefined ? "—" : `${v}%`);
    for (const tx of safe.transactions) {
      lines.push(
        `| \`${escapeMdCell(tx.transaction_id)}\` | \`${escapeMdCell(tx.transaction_type)}\` | \`${escapeMdCell(tx.developer_type || "—")}\` | ${fmtPct(tx.deposit_percent)} | ${fmtPct(tx.initial_payment_percent)} | ${fmtPct(tx.pre_handover_cumulative_percent)} | ${fmtPct(tx.pre_lurc_cumulative_percent)} | \`${escapeMdCell(tx.payment_method || "—")}\` | **${tx.decision}** | ${tx.findings.length} |`
      );
    }
    lines.push("");
  }

  lines.push("## 2. Detailed Compliance Findings");
  lines.push("");
  if (!safe.allFindings || safe.allFindings.length === 0) {
    lines.push("_No real estate, land law, housing payment cap, cashless, or citation issues detected._");
    lines.push("");
  } else {
    for (const f of safe.allFindings) {
      const targetMeta = f.transactionId
        ? `Transaction ${formatMdCodeSpan(f.transactionId)}`
        : `Line ${f.line || 1}`;
      lines.push(
        `### [${String(f.severity || "medium").toUpperCase()}] \`${escapeMdCell(f.ruleId)}\` (${targetMeta}, category: \`${escapeMdCell(f.category)}\`)`
      );
      lines.push("");
      lines.push(`- **Issue:** ${escapeMdInline(pickLocalizedText(f.title, lang))}`);
      if (f.excerpt) {
        lines.push(`- **Evidence / Excerpt:** ${formatMdCodeSpan(f.excerpt)}`);
      }
      lines.push(`- **Risk Summary:** ${escapeMdInline(pickLocalizedText(f.riskSummary, lang))}`);
      lines.push(`- **Remediation:** ${escapeMdInline(pickLocalizedText(f.remediation, lang))}`);
      if (Array.isArray(f.statutoryRefs) && f.statutoryRefs.length > 0) {
        lines.push(`- **Statutory Basis:** ${f.statutoryRefs.map(escapeMdInline).join(", ")}`);
      }
      lines.push("");
    }
  }

  if (safe.citations) {
    lines.push("## 3. Operative Primary Statute Verification");
    lines.push("");
    if (safe.citations.operative.length === 0) {
      lines.push("_No operative primary statutory citations extracted._");
      lines.push("");
    } else {
      lines.push("| Target | Citation | Status | Verdict | Notes |");
      lines.push("| --- | --- | --- | --- | --- |");
      for (const c of safe.citations.operative) {
        const target = c.transactionId ? escapeMdCell(c.transactionId) : `Line ${c.line || 1}`;
        const label = escapeMdCell(c.docNumber || c.canonicalUri || c.raw);
        const note = escapeMdCell(
          (c.warnings || []).join(" ") || (c.resolvedUrl ? `[luat.app](${c.resolvedUrl})` : "—")
        );
        lines.push(
          `| ${target} | \`${label}\` | \`${escapeMdCell(c.status)}\` | \`${escapeMdCell(c.verdict)}\` | ${note} |`
        );
      }
      lines.push("");
    }

    lines.push("## 4. Consolidated Texts (VBHN / Văn bản hợp nhất) — Non-Operative Reference Separation");
    lines.push("");
    if (safe.citations.consolidatedVbhn.length === 0) {
      lines.push("_No consolidated VBHN references detected._");
      lines.push("");
    } else {
      lines.push(`> **EN:** ${VBHN_WARNING.en}`);
      lines.push(`> **VI:** ${VBHN_WARNING.vi}`);
      lines.push("");
      for (const v of safe.citations.consolidatedVbhn) {
        const target = v.transactionId
          ? `Transaction ${formatMdCodeSpan(v.transactionId)}`
          : `Line ${v.line || 1}`;
        const label = escapeMdCell(v.docNumber || v.canonicalUri || v.raw);
        lines.push(`- **${target}:** \`${label}\` — \`${escapeMdCell(v.status)}\``);
      }
      lines.push("");
    }
  }

  if (safe.complianceImpact) {
    lines.push("## 5. Regulatory Impact Summary (2024-08-01 Triple-Law Cutover & VAT 48/2024/QH15)");
    lines.push("");
    lines.push(
      `- **Target URI:** ${formatMdCodeSpan(safe.complianceImpact.target_uri)} (${escapeMdInline(safe.complianceImpact.date_a)} -> ${escapeMdInline(safe.complianceImpact.date_b)})`
    );
    lines.push(
      `- **Impact Level:** ${formatMdCodeSpan(safe.complianceImpact.impact_level)} | **Human Review Required:** ${formatMdCodeSpan(String(Boolean(safe.complianceImpact.human_review_required)))}`
    );
    for (const item of safe.complianceImpact.action_items || []) {
      lines.push(`  - ${escapeMdInline(item)}`);
    }
    lines.push("");
  }

  if (safe.templates && Array.isArray(safe.templates.items) && safe.templates.items.length > 0) {
    lines.push("## 6. Official & Curated Real Estate Legal Templates");
    lines.push("");
    for (const tpl of safe.templates.items) {
      const link = tpl.download_url ? ` — [Official Source](${tpl.download_url})` : "";
      lines.push(
        `- ${formatMdCodeSpan(tpl.id)} — ${escapeMdInline(tpl.title)} (Basis: ${formatMdCodeSpan(tpl.legal_basis_doc_number || "N/A")})${link}`
      );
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
