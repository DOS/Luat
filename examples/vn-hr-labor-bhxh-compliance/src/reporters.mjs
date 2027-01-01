/**
 * Output formatters (JSON, Markdown, SARIF 2.1.0) for `examples/vn-hr-labor-bhxh-compliance`.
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
    short: "Expired or superseded Vietnamese statute cited",
    full: "HR contract or onboarding record cites a Vietnamese legal instrument that is expired or superseded as of the audit date.",
    help: "Replace expired citations (such as Law 58/2014/QH13 or Decree 01/2021/NĐ-CP) with currently effective statutes (Law 41/2024/QH15, Decree 168/2025/NĐ-CP).",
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
  "bhxh-41-2024-part-time-compulsory": {
    short: "Part-time worker requires compulsory BHXH under Law 41/2024/QH15 Art. 2(1)(l)",
    full: "Effective 2025-07-01, part-time employees on >=1-month contracts earning >= statutory reference level must be enrolled in compulsory BHXH.",
    help: "Enroll eligible part-time workers in compulsory BHXH (Form TK1-TS) under Law 41/2024/QH15.",
  },
  "bhxh-41-2024-enterprise-manager-compulsory": {
    short: "Non-salaried enterprise manager requires compulsory BHXH under Law 41/2024/QH15 Art. 2(1)(n)",
    full: "Effective 2025-07-01, non-salaried enterprise managers and controllers are subject to compulsory BHXH.",
    help: "Register compulsory BHXH for non-salaried enterprise managers under Law 41/2024/QH15.",
  },
  "bhxh-41-2024-hkd-owner-compulsory": {
    short: "Registered household business owner requires compulsory BHXH under Law 41/2024/QH15 Art. 2(1)(m)",
    full: "Effective 2025-07-01, declaration-method registered household business owners require compulsory BHXH (Decree 158/2025/NĐ-CP).",
    help: "Register compulsory BHXH under Law 41/2024/QH15 and Decree 158/2025/NĐ-CP.",
  },
  "labor-probation-cap-exceeded": {
    short: "Probation duration exceeds Labor Code 45/2019/QH14 Art. 25 statutory cap",
    full: "Statutory probation limits are 180d (enterprise executives), 60d (college+), 30d (vocational), and 6 working days (other).",
    help: "Reduce probation period to stay within Art. 25 Labor Code 45/2019/QH14 limits.",
  },
  "labor-overtime-monthly-cap": {
    short: "Monthly overtime exceeds Labor Code 45/2019/QH14 Art. 107 40h/month cap",
    full: "Statutory monthly overtime cannot exceed 40 hours per month.",
    help: "Cap monthly overtime at <= 40 hours/month.",
  },
  "labor-overtime-annual-cap": {
    short: "Annual overtime exceeds Labor Code 45/2019/QH14 Art. 107 statutory ceiling",
    full: "Annual overtime is capped at 200h/year (or 300h/year only in eligible special sectors with provincial notice).",
    help: "Reduce annual overtime within statutory Art. 107 ceilings.",
  },
  "labor-termination-notice-insufficient": {
    short: "Unilateral termination advance notice below Labor Code 45/2019/QH14 / Decree 145/2020/NĐ-CP minimum",
    full: "Minimum advance notice is 120d (enterprise executives per Decree 145/2020 Art. 7), 45d (indefinite), 30d (12-36m), or 3 working days (<12m).",
    help: "Update termination notice period to meet statutory minimums.",
  },
});

function encodeSarifArtifactUri(relPath) {
  return String(relPath || "hr-target")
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
    safeReport.document?.relPath || safeReport.batch?.relPath || "hr-compliance-target";
  const artifactUri = encodeSarifArtifactUri(relPath);

  for (const finding of safeReport.allFindings || []) {
    const ruleId = String(finding.ruleId || "hr-compliance-finding");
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
          category: finding.category || "hr_compliance",
          severity: finding.severity || "medium",
          "security-severity": severityToSecurityScore(finding.severity),
          tags: [
            "vietnam-law",
            "hr-labor-bhxh",
            String(finding.category || "hr_compliance"),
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
    if (finding.employeeId) {
      location.logicalLocations = [
        {
          name: finding.employeeId,
          kind: "employee",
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
        source: finding.source || "hr_compliance",
        category: finding.category || "hr_compliance",
        severity: finding.severity || "medium",
        employeeId: finding.employeeId || null,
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

function formatMdCodeSpan(raw) {
  const clean = String(raw ?? "").replace(/[\r\n]+/g, " ");
  if (!clean.includes("`")) return `\`${clean}\``;
  return `\`\` ${clean.replace(/`/g, "'")} \`\``;
}

export function formatMarkdownReport(report, { lang = "bilingual", secretsToRedact = [] } = {}) {
  const safe = redactObjectDeep(report, secretsToRedact);
  const lines = [];

  lines.push("# DOS.AI Vietnam HR, Labor Contract & Social Insurance (BHXH 41/2024/QH15) Compliance Report");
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
      `- **Onboarding Batch:** ${formatMdCodeSpan(safe.batch.batchId)} (${formatMdCodeSpan(safe.batch.relPath)}, ${safe.batch.employeeCount} employees — ALLOW: **${safe.batch.decisionCounts.allow}**, WARN: **${safe.batch.decisionCounts.warn}**, HOLD: **${safe.batch.decisionCounts.hold}**)`
    );
    if (Array.isArray(safe.referenceLevelsApplied) && safe.referenceLevelsApplied.length > 0) {
      const levelsList = safe.referenceLevelsApplied
        .map((v) => `${Number(v).toLocaleString("en-US")} VND/month`)
        .join("; ");
      const differsFromBatchDefault =
        safe.referenceLevelsApplied.length > 1 ||
        safe.referenceLevelsApplied[0] !== safe.referenceLevelVnd;
      lines.push(
        differsFromBatchDefault
          ? `- **BHXH Reference Level:** \`${levelsList}\` (by employee \`as_of_date\`; batch-date default: \`${Number(safe.referenceLevelVnd).toLocaleString("en-US")} VND/month\`)`
          : `- **BHXH Reference Level:** \`${levelsList}\``
      );
    } else {
      lines.push(
        `- **BHXH Reference Level:** \`${Number(safe.referenceLevelVnd).toLocaleString("en-US")} VND/month\``
      );
    }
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

  if (Array.isArray(safe.employees) && safe.employees.length > 0) {
    lines.push("## 1. Employee Onboarding Gate Results");
    lines.push("");
    lines.push("| Employee | Worker Type | Term (m) | Probation (d) | Salary (VND) | BHXH Enrolled | Decision | Findings |");
    lines.push("| --- | --- | ---: | ---: | ---: | --- | --- | ---: |");
    for (const emp of safe.employees) {
      const term = emp.contract_term_months === null ? "Indefinite" : String(emp.contract_term_months);
      lines.push(
        `| \`${escapeMdCell(emp.employee_id)}\` | \`${escapeMdCell(emp.worker_type)}\` | ${term} | ${emp.probation_days} | ${Number(emp.monthly_salary_vnd).toLocaleString("en-US")} | ${emp.bhxh_enrolled ? "Yes" : "No"} | **${emp.decision}** | ${emp.findings.length} |`
      );
    }
    lines.push("");
  }

  lines.push("## 2. Detailed Compliance Findings");
  lines.push("");
  if (!safe.allFindings || safe.allFindings.length === 0) {
    lines.push("_No labor contract, BHXH, or statutory citation issues detected._");
    lines.push("");
  } else {
    for (const f of safe.allFindings) {
      const targetMeta = f.employeeId
        ? `Employee ${formatMdCodeSpan(f.employeeId)}`
        : `Line ${f.line || 1}`;
      lines.push(
        `### [${String(f.severity || "medium").toUpperCase()}] \`${escapeMdCell(f.ruleId)}\` (${targetMeta}, category: \`${escapeMdCell(f.category)}\`)`
      );
      lines.push("");
      lines.push(`- **Issue:** ${pickLocalizedText(f.title, lang)}`);
      if (f.excerpt) {
        lines.push(`- **Evidence / Excerpt:** ${formatMdCodeSpan(f.excerpt)}`);
      }
      lines.push(`- **Risk Summary:** ${pickLocalizedText(f.riskSummary, lang)}`);
      lines.push(`- **Remediation:** ${pickLocalizedText(f.remediation, lang)}`);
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
        const target = c.employeeId ? escapeMdCell(c.employeeId) : `Line ${c.line || 1}`;
        const label = escapeMdCell(c.docNumber || c.canonicalUri || c.raw);
        const note = escapeMdCell(
          (c.warnings || []).join(" ") || (c.resolvedUrl ? `[luat.app](${c.resolvedUrl})` : "—")
        );
        lines.push(`| ${target} | \`${label}\` | \`${escapeMdCell(c.status)}\` | \`${escapeMdCell(c.verdict)}\` | ${note} |`);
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
        const target = v.employeeId
          ? `Employee ${formatMdCodeSpan(v.employeeId)}`
          : `Line ${v.line || 1}`;
        const label = escapeMdCell(v.docNumber || v.canonicalUri || v.raw);
        lines.push(`- **${target}:** \`${label}\` — \`${escapeMdCell(v.status)}\``);
      }
      lines.push("");
    }
  }

  if (safe.complianceImpact) {
    lines.push("## 5. Regulatory Impact Summary (58/2014/QH13 -> 41/2024/QH15)");
    lines.push("");
    lines.push(
      `- **Target URI:** \`${safe.complianceImpact.target_uri}\` (${safe.complianceImpact.date_a} -> ${safe.complianceImpact.date_b})`
    );
    lines.push(`- **Impact Level:** \`${safe.complianceImpact.impact_level}\` | **Human Review Required:** \`${Boolean(safe.complianceImpact.human_review_required)}\``);
    for (const item of safe.complianceImpact.action_items || []) {
      lines.push(`  - ${item}`);
    }
    lines.push("");
  }

  if (safe.templates && Array.isArray(safe.templates.items) && safe.templates.items.length > 0) {
    lines.push("## 6. Official & Curated HR Legal Templates");
    lines.push("");
    for (const tpl of safe.templates.items) {
      const link = tpl.download_url ? ` — [Official Source](${tpl.download_url})` : "";
      lines.push(`- \`${tpl.id}\` — ${tpl.title} (Basis: \`${tpl.legal_basis_doc_number || "N/A"}\`)${link}`);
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
