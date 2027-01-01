/**
 * Output formatters (JSON, Markdown, SARIF 2.1.0, and formula-injection-safe CSV) for
 * `examples/vn-fintech-aml-payments-compliance`.
 *
 * Ensures every serialized report applies deep secret redaction, separates operative primary
 * statutes from non-operative VBHN consolidated texts, neutralizes CSV spreadsheet formula
 * injection, and embeds explicit plain EN & VI non-legal/non-tax advice disclaimers.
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

const GENERIC_RULE_METADATA = Object.freeze({
  "aml-large-value-reporting-required": {
    short: "Large-value transaction (>= 400,000,000 VND) missing mandatory AML report",
    full: "Under AML Law 14/2022/QH15 Art. 25 and Decision 11/2023/QĐ-TTg, transactions >= 400,000,000 VND must be reported to the SBV Anti-Money Laundering Department.",
    help: "File an electronic Large-Value Transaction Report (LVR) with SBV AML Department and mark str_filed=true.",
  },
  "aml-split-structuring-detected": {
    short: "Same-customer same-day split-structuring (>= 400,000,000 VND) detected",
    full: "Multiple same-day transfers by the same customer below the single-transaction threshold aggregate to >= 400,000,000 VND, indicating potential structuring under AML Law 14/2022/QH15 Art. 25–26.",
    help: "Hold disbursement, perform Enhanced Due Diligence (EDD), and file LVR/STR with SBV AML Department.",
  },
  "sbv-biometric-single-tx-required": {
    short: "Electronic transfer > 10,000,000 VND missing SBV biometric authentication",
    full: "Effective 2024-07-01, SBV Decision 2345/QĐ-NHNN (superseded by Circular 50/2024/TT-NHNN from 2025-01-01, amended by Circular 77/2025/TT-NHNN from 2026-03-01) and Circular 17/2024/TT-NHNN require biometric verification (chip CCCD / VNeID) for individual single electronic transfers > 10,000,000 VND.",
    help: "Enforce biometric authentication before executing individual transfers > 10,000,000 VND; verify Circular 77/2025/TT-NHNN Appendices 01/02/04 for organizations.",
  },
  "sbv-biometric-daily-cumulative-required": {
    short: "Cumulative daily electronic transfers > 20,000,000 VND missing SBV biometric authentication",
    full: "Effective 2024-07-01, SBV Decision 2345/QĐ-NHNN (superseded by Circular 50/2024/TT-NHNN from 2025-01-01, amended by Circular 77/2025/TT-NHNN from 2026-03-01) and Circular 17/2024/TT-NHNN require biometric verification once an individual customer's cumulative daily transfers exceed 20,000,000 VND.",
    help: "Step up to chip CCCD / VNeID biometric verification once cumulative daily individual transfers exceed 20,000,000 VND; verify Circular 77/2025/TT-NHNN Appendices 01/02/04 for organizations.",
  },
  "sbv-biometric-org-circular-77-review": {
    short: "Organizational electronic transfer requires manual Circular 77/2025/TT-NHNN biometric review",
    full: "Circular 77/2025/TT-NHNN (Art. 2(11), Art. 10) replaced Appendices 01, 02, and 04 of Circular 50/2024/TT-NHNN (general eff. 2026-03-01; Art. 3 & 10 eff. 2026-07-01 for mixed providers and 2026-10-01 for org-only providers). Official organizational tables require manual verification.",
    help: "Confirm the organization's category and biometric/e-signature requirement against official Circular 77/2025/TT-NHNN Appendices 01, 02, and 04.",
  },
  "vat-cashless-threshold-breach": {
    short: "Cash disbursement breaches VAT Law 48/2024/QH15 cashless proof threshold",
    full: "Effective 2025-07-01, VAT Law 48/2024/QH15 and Decree 181/2025/NĐ-CP require non-cash payment proof for purchases >= 5,000,000 VND (previously 20,000,000 VND).",
    help: "Settle VAT-deductible disbursements >= 5,000,000 VND via licensed cashless payment channels.",
  },
  "counterparty-tax-risk-adverse": {
    short: "Counterparty Vietnamese tax code has adverse tax/business risk bulletin",
    full: "DOS Legal Core /v1/law/risk/lookup reported adverse_bulletin_recorded or tax_status_abnormal for the beneficiary tax code.",
    help: "Place disbursement on HOLD and verify taxpayer status on https://tracuunnt.gdt.gov.vn/.",
  },
  "citation-expired-superseded": {
    short: "Expired or superseded Vietnamese payment/AML/privacy statute cited",
    full: "Policy or transaction cites a superseded statute (e.g., 101/2012/NĐ-CP, 07/2012/QH13, 13/2023/NĐ-CP) as of the audit date.",
    help: "Replace superseded citations with operative primary statutes (52/2024/NĐ-CP, 14/2022/QH15, 91/2025/QH15).",
  },
  "citation-vbhn-non-operative": {
    short: "Consolidated text (VBHN) cited instead of operative primary statute",
    full: "Consolidated texts (Văn bản hợp nhất) are non-operative editorial references and do not replace official primary statutes.",
    help: "Cite the operative primary Law/Decree/Circular/Decision and amending acts directly.",
  },
});

function encodeSarifArtifactUri(relPath) {
  return String(relPath || "fintech-compliance-target")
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
    safeReport.document?.relPath || safeReport.batch?.relPath || "fintech-compliance-target";
  const artifactUri = encodeSarifArtifactUri(relPath);

  for (const finding of safeReport.allFindings || []) {
    const ruleId = String(finding.ruleId || "fintech-compliance-finding");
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
          category: finding.category || "fintech_compliance",
          severity: finding.severity || "medium",
          "security-severity": severityToSecurityScore(finding.severity),
          tags: [
            "vietnam-law",
            "fintech-aml-payments",
            String(finding.category || "fintech_compliance"),
          ],
        },
      });
    }

    const physicalLocation = {
      artifactLocation: {
        uri: artifactUri,
      },
    };
    if (Number.isInteger(finding.line) && finding.line >= 1) {
      physicalLocation.region = {
        startLine: finding.line,
      };
    }
    const location = { physicalLocation };
    if (finding.txId) {
      location.logicalLocations = [
        {
          name: String(finding.txId),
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
        source: finding.source || "fintech_compliance",
        category: finding.category || "fintech_compliance",
        severity: finding.severity || "medium",
        txId: finding.txId || null,
        customerId: finding.customerId || null,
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

/**
 * Formats either a payment batch report or a policy document audit into a
 * formula-injection-safe RFC 4180 CSV report.
 */
export function formatCsvReport(report, { lang = "en", secretsToRedact = [] } = {}) {
  const safe = redactObjectDeep(report, secretsToRedact);

  if (Array.isArray(safe.transactions) && safe.transactions.length > 0) {
    const headers = [
      "tx_id",
      "customer_id",
      "customer_type",
      "tx_date",
      "amount_vnd",
      "payment_channel",
      "auth_method",
      "biometric_verified",
      "ekyc_status",
      "str_filed",
      "counterparty_tax_code",
      "counterparty_risk_status",
      "cumulative_daily_electronic_vnd",
      "same_day_customer_total_vnd",
      "decision",
      "finding_rules",
      "finding_summary",
    ];
    const rows = safe.transactions.map((tx) => {
      const ruleIds = (tx.findings || []).map((f) => f.ruleId).join("; ");
      const summaries = (tx.findings || [])
        .map((f) => pickLocalizedText(f.title, lang))
        .join(" | ");
      return [
        tx.tx_id,
        tx.customer_id || "",
        tx.customer_type || "",
        tx.tx_date || "",
        tx.amount_vnd ?? "",
        tx.payment_channel || "",
        tx.auth_method || "",
        tx.biometric_verified ? "true" : "false",
        tx.ekyc_status || "",
        tx.str_filed ? "true" : "false",
        tx.counterparty_tax_code || "",
        tx.counterparty_risk_status || "",
        tx.cumulative_daily_electronic_vnd ?? 0,
        tx.same_day_customer_total_vnd ?? 0,
        tx.decision,
        ruleIds,
        summaries,
      ];
    });
    return redactSecrets(serializeCsv(headers, rows), secretsToRedact);
  }

  const headers = [
    "line",
    "severity",
    "rule_id",
    "category",
    "decision",
    "as_of_date",
    "title",
    "remediation",
  ];
  const rows = (safe.allFindings || []).map((f) => [
    f.line || 1,
    f.severity || "medium",
    f.ruleId || "",
    f.category || "",
    safe.decision || "",
    safe.asOfDate || "",
    pickLocalizedText(f.title, lang),
    pickLocalizedText(f.remediation, lang),
  ]);
  return redactSecrets(serializeCsv(headers, rows), secretsToRedact);
}

function escapeMdCell(raw) {
  return String(raw ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\|/g, "\\|")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/`/g, "'");
}

function escapeMdInline(raw) {
  return String(raw ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/`/g, "'");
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
    "# DOS.AI Vietnam FinTech, Cashless Payments (52/2024/NĐ-CP) & AML (14/2022/QH15) Compliance Report"
  );
  lines.push("");
  lines.push(`- **Decision (Fail-Closed Gate):** \`${safe.decision}\``);
  lines.push(`- **Audit Kind:** \`${safe.kind}\``);
  lines.push(`- **Verification Mode:** \`${safe.mode}\``);
  lines.push(`- **As-Of Date (Asia/Ho_Chi_Minh):** \`${safe.asOfDate}\``);

  if (safe.document) {
    lines.push(
      `- **Document:** ${formatMdCodeSpan(safe.document.relPath)} (${escapeMdInline(String(safe.document.format || "").toUpperCase())}, ${safe.document.byteSize} bytes)`
    );
  }
  if (safe.batch) {
    lines.push(
      `- **Payment Batch:** ${formatMdCodeSpan(safe.batch.batchId)} (${formatMdCodeSpan(safe.batch.relPath)}, ${safe.batch.transactionCount} transactions — ALLOW: **${safe.batch.decisionCounts.allow}**, WARN: **${safe.batch.decisionCounts.warn}**, HOLD: **${safe.batch.decisionCounts.hold}**)`
    );
    lines.push(
      `- **Active Thresholds:** AML LVR >= \`${Number(safe.thresholds.amlLargeValueVnd).toLocaleString("en-US")} VND\` | SBV Biometric > \`${Number(safe.thresholds.sbvBiometricSingleVnd).toLocaleString("en-US")} VND\`/tx or > \`${Number(safe.thresholds.sbvBiometricDailyCumulativeVnd).toLocaleString("en-US")} VND\`/day | VAT Cashless >= \`${Number(safe.thresholds.vatCashlessVnd).toLocaleString("en-US")} VND\``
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
    lines.push("## 1. Payment & Disbursement Gate Results");
    lines.push("");
    lines.push(
      "| Tx ID | Customer | Date | Amount (VND) | Channel | Auth | Biometric | Counterparty Risk | Decision | Findings |"
    );
    lines.push("| --- | --- | --- | ---: | --- | --- | --- | --- | --- | ---: |");
    for (const tx of safe.transactions) {
      const amt = tx.amount_vnd !== null ? Number(tx.amount_vnd).toLocaleString("en-US") : "INVALID";
      lines.push(
        `| \`${escapeMdCell(tx.tx_id)}\` | \`${escapeMdCell(tx.customer_id || "—")}\` | ${escapeMdCell(tx.tx_date)} | ${amt} | \`${escapeMdCell(tx.payment_channel)}\` | \`${escapeMdCell(tx.auth_method)}\` | ${tx.biometric_verified ? "Yes" : "No"} | \`${escapeMdCell(tx.counterparty_risk_status || "—")}\` | **${tx.decision}** | ${tx.findings.length} |`
      );
    }
    lines.push("");
  }

  if (Array.isArray(safe.structuringClusters) && safe.structuringClusters.length > 0) {
    lines.push("## 1b. Same-Customer / Same-Day AML Split-Structuring Alerts");
    lines.push("");
    for (const cluster of safe.structuringClusters) {
      lines.push(
        `- **Customer \`${escapeMdCell(cluster.customer_id)}\` on \`${cluster.date}\`:** ${cluster.transaction_count} transactions (${cluster.tx_ids.map((id) => `\`${escapeMdCell(id)}\``).join(", ")}) summing **${Number(cluster.aggregate_amount_vnd).toLocaleString("en-US")} VND** (>= ${Number(cluster.threshold_vnd).toLocaleString("en-US")} VND)`
      );
    }
    lines.push("");
  }

  lines.push("## 2. Detailed Compliance Findings");
  lines.push("");
  if (!safe.allFindings || safe.allFindings.length === 0) {
    lines.push("_No FinTech, AML, biometric, VAT cashless, or statutory citation issues detected._");
    lines.push("");
  } else {
    for (const f of safe.allFindings) {
      const targetMeta = f.txId
        ? `Tx ${formatMdCodeSpan(f.txId)}`
        : Number.isInteger(f.line) && f.line >= 1
          ? `Line ${f.line}`
          : "Batch";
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
        lines.push(`- **Statutory Basis:** ${f.statutoryRefs.join(", ")}`);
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
        const target = c.txId ? escapeMdCell(c.txId) : `Line ${c.line || 1}`;
        const label = escapeMdCell(c.docNumber || c.canonicalUri || c.raw);
        const warnText = escapeMdCell((c.warnings || []).join(" "));
        const linkPart = c.resolvedUrl ? `[luat.app](${c.resolvedUrl})` : "";
        const note = warnText && linkPart ? `${warnText} (${linkPart})` : warnText || linkPart || "—";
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
        const target = v.txId ? `Tx ${formatMdCodeSpan(v.txId)}` : `Line ${v.line || 1}`;
        const label = escapeMdCell(v.docNumber || v.canonicalUri || v.raw);
        lines.push(`- **${target}:** \`${label}\` — \`${escapeMdCell(v.status)}\``);
      }
      lines.push("");
    }
  }

  lines.push("## Legal & Tax Advice Disclaimer / Tuyên bố miễn trừ trách nhiệm");
  lines.push("");
  lines.push(`> **EN:** ${BILINGUAL_DISCLAIMER.en}`);
  lines.push(">");
  lines.push(`> **VI:** ${BILINGUAL_DISCLAIMER.vi}`);
  lines.push("");

  return redactSecrets(lines.join("\n"), secretsToRedact);
}
