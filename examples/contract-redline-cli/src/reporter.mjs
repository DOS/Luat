/**
 * Output formatters (Markdown, JSON, SARIF 2.1.0) for `examples/contract-redline-cli`.
 *
 * Ensures every serialized report applies deep secret redaction and embeds bilingual
 * EN/VI non-legal / non-tax / non-professional-advice disclaimers plus VBHN primary-source
 * separation notices.
 *
 * @license Apache-2.0
 */

import {
  BILINGUAL_DISCLAIMER,
  redactObjectDeep,
  redactSecrets,
  VBHN_WARNING,
} from "./security.mjs";

export const SARIF_SCHEMA_URL = "https://json.schemastore.org/sarif-2.1.0.json";
export const TOOL_NAME = "dos-law-contract-redline-cli";
export const TOOL_VERSION = "0.52.0";
export const TOOL_INFO_URI = "https://luat.app/";

function severityToSarifLevel(severity) {
  if (severity === "critical" || severity === "high") return "error";
  if (severity === "medium") return "warning";
  return "note";
}

function severityRankToScore(severity) {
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

const GENERIC_CITATION_RULE_METADATA = Object.freeze({
  "citation-expired-superseded": {
    short: "Expired or superseded Vietnamese statute cited",
    full: "Contract cites a Vietnamese legal instrument that is expired or superseded as of the configured audit date.",
    help: "Replace expired or superseded citations with the currently effective replacement statute verified via DOS Legal API.",
  },
  "citation-vbhn-non-operative": {
    short: "Consolidated text (VBHN) cited instead of operative primary statute",
    full: "Consolidated texts (Văn bản hợp nhất) are non-operative editorial references and do not replace primary statutes.",
    help: "Cite the operative primary Law/Decree/Circular and amending statutes directly.",
  },
  "citation-not-found": {
    short: "Vietnamese statutory citation not found in DOS Legal registry",
    full: "Extracted legal citation could not be matched to an official primary statute (possible typo or hallucination).",
    help: "Verify exact statutory document number and article on https://luat.app/.",
  },
  "citation-not-yet-effective": {
    short: "Vietnamese statute not yet effective as of audit date",
    full: "Contract cites a statute whose effective start date is later than the configured as-of date.",
    help: "Align contract effective dates or cite the statute operative on the audit date.",
  },
  "citation-invalid-uri": {
    short: "Invalid canonical ELI/AKN legal URI syntax",
    full: "Canonical URI does not conform to vn/{doc_type}/{year}/{slug} structural hierarchy.",
    help: "Fix canonical URI formatting and verify on https://luat.app/.",
  },
  "citation-contradicted": {
    short: "Contract legal claim contradicted by primary statutory text",
    full: "DOS Legal API determined that the contract clause contradicts the cited primary statute.",
    help: "Align contract clause wording with the official primary statutory text.",
  },
  "citation-partially-supported": {
    short: "Contract legal claim only partially supported by cited statute",
    full: "Contract clause referencing a Vietnamese statute requires manual counsel review against primary text.",
    help: "Verify clause wording against official primary text on https://luat.app/.",
  },
});

function encodeSarifArtifactUri(relPath) {
  return String(relPath || "contract")
    .replace(/\\/g, "/")
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

/**
 * Formats an audit report as a valid SARIF 2.1.0 object (compatible with GitHub Code Scanning).
 *
 * @param {object} report
 * @param {{ lang?: "en" | "vi" | "bilingual", secretsToRedact?: string[] }} [options]
 * @returns {object}
 */
export function buildSarifReport(report, { lang = "en", secretsToRedact = [] } = {}) {
  const safeReport = redactObjectDeep(report, secretsToRedact);
  const rulesById = new Map();
  const results = [];

  const artifactUri = encodeSarifArtifactUri(safeReport.contract?.relPath || "contract");

  for (const finding of safeReport.allFindings || []) {
    const ruleId = String(finding.ruleId || "unknown-rule");
    const level = severityToSarifLevel(finding.severity);
    const titleText = pickLocalizedText(finding.title, lang);
    const riskText = pickLocalizedText(finding.riskSummary, lang);
    const redlineText = pickLocalizedText(finding.redlineSuggestion, lang);

    if (!rulesById.has(ruleId)) {
      const genericMeta = GENERIC_CITATION_RULE_METADATA[ruleId];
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
            `${genericMeta ? genericMeta.help : redlineText}\n\n${BILINGUAL_DISCLAIMER.en}`,
            secretsToRedact
          ),
        },
        defaultConfiguration: {
          level,
        },
        properties: {
          category: finding.category || "legal_playbook",
          severity: finding.severity || "medium",
          "security-severity": severityRankToScore(finding.severity),
          tags: [
            "vietnam-law",
            "contract-redline",
            String(finding.category || "legal_playbook"),
          ],
        },
      });
    }

    const startLine = Number.isInteger(finding.line) && finding.line >= 1 ? finding.line : 1;
    results.push({
      ruleId,
      level,
      message: {
        text: redactSecrets(
          `${titleText}. ${riskText}${redlineText ? ` | Redline: ${redlineText}` : ""}`,
          secretsToRedact
        ),
      },
      locations: [
        {
          physicalLocation: {
            artifactLocation: {
              uri: artifactUri,
            },
            region: {
              startLine,
            },
          },
        },
      ],
      properties: {
        source: finding.source || "playbook",
        category: finding.category || "legal_playbook",
        severity: finding.severity || "medium",
        asOfDate: safeReport.asOfDate,
        redlineSuggestion: redactSecrets(redlineText, secretsToRedact),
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
              version: TOOL_VERSION,
              informationUri: TOOL_INFO_URI,
              rules: Array.from(rulesById.values()),
            },
          },
          properties: {
            mode: safeReport.mode,
            asOfDate: safeReport.asOfDate,
            playbookId: safeReport.playbook?.playbookId,
            disclaimer: BILINGUAL_DISCLAIMER,
          },
          results,
        },
      ],
    },
    secretsToRedact
  );
}

/**
 * Formats an audit report as pretty JSON with deep secret redaction.
 *
 * @param {object} report
 * @param {{ secretsToRedact?: string[] }} [options]
 * @returns {string}
 */
export function formatJsonReport(report, { secretsToRedact = [] } = {}) {
  const safe = redactObjectDeep(report, secretsToRedact);
  return `${JSON.stringify(safe, null, 2)}\n`;
}

/**
 * Formats an audit report as SARIF 2.1.0 JSON string.
 *
 * @param {object} report
 * @param {{ lang?: "en" | "vi" | "bilingual", secretsToRedact?: string[] }} [options]
 * @returns {string}
 */
export function formatSarifReport(report, { lang = "en", secretsToRedact = [] } = {}) {
  const sarif = buildSarifReport(report, { lang, secretsToRedact });
  return `${JSON.stringify(sarif, null, 2)}\n`;
}

/**
 * Formats an audit report as a human-readable bilingual Markdown redline report.
 *
 * @param {object} report
 * @param {{ lang?: "en" | "vi" | "bilingual", secretsToRedact?: string[] }} [options]
 * @returns {string}
 */
export function formatMarkdownReport(report, { lang = "bilingual", secretsToRedact = [] } = {}) {
  const safe = redactObjectDeep(report, secretsToRedact);
  const lines = [];

  lines.push("# DOS.AI Contract Redline & Legal Playbook Audit Report");
  lines.push("");
  lines.push(`- **Contract:** \`${safe.contract.relPath}\` (${safe.contract.format.toUpperCase()}, ${safe.contract.byteSize} bytes)`);
  lines.push(`- **Playbook:** \`${safe.playbook.playbookId}\` v${safe.playbook.playbookVersion}`);
  lines.push(`- **Verification Mode:** \`${safe.mode}\``);
  lines.push(`- **As-Of Date (Asia/Ho_Chi_Minh):** \`${safe.asOfDate}\``);
  lines.push(
    `- **Findings Summary:** Critical: **${safe.summary.critical}** | High: **${safe.summary.high}** | Medium: **${safe.summary.medium}** | Low: **${safe.summary.low}** (Total: **${safe.summary.totalFindings}**)`
  );
  lines.push(
    `- **Citations Extracted:** ${safe.citations.totalCitations} total (Operative primary: **${safe.citations.operativeCount}**, Consolidated VBHN: **${safe.citations.vbhnCount}**, Expired/Superseded: **${safe.citations.expiredOrSupersededCount}**)`
  );
  lines.push("");

  // Section 1: Playbook Findings
  lines.push("## 1. Corporate Legal Playbook Redline Findings");
  lines.push("");
  if (safe.playbook.findings.length === 0) {
    lines.push("_No playbook risk patterns or missing safeguards triggered._");
    lines.push("");
  } else {
    for (const f of safe.playbook.findings) {
      lines.push(`### [${f.severity.toUpperCase()}] \`${f.ruleId}\` (Line ${f.line}, category: \`${f.category}\`)`);
      lines.push("");
      lines.push(`- **Issue:** ${pickLocalizedText(f.title, lang)}`);
      lines.push(`- **Matched Signal:** \`${f.matchedSignal}\``);
      if (f.excerpt) {
        lines.push(`- **Excerpt:** > ${f.excerpt}`);
      }
      lines.push(`- **Risk Summary:** ${pickLocalizedText(f.riskSummary, lang)}`);
      lines.push(`- **Suggested Redline:** ${pickLocalizedText(f.redlineSuggestion, lang)}`);
      if (Array.isArray(f.statutoryRefs) && f.statutoryRefs.length > 0) {
        const refText = f.statutoryRefs
          .map((r) => `${r.doc_number}${r.article ? ` (${r.article})` : ""}`)
          .join(", ");
        lines.push(`- **Statutory References:** ${refText}`);
      }
      lines.push("");
    }
  }

  // Section 2: Operative Primary Citations
  lines.push("## 2. Operative Primary Statute Verification");
  lines.push("");
  if (safe.citations.operative.length === 0) {
    lines.push("_No operative statutory citations or canonical ELI/AKN URIs extracted._");
    lines.push("");
  } else {
    lines.push("| Line | Citation | Status | Verdict | Notes / Replacement |");
    lines.push("| ---: | --- | --- | --- | --- |");
    for (const c of safe.citations.operative) {
      const label = String(c.docNumber || c.canonicalUri || c.raw).replace(/[\r\n]+/g, " ");
      const note = (
        (c.warnings || []).join(" ") ||
        (c.resolvedUrl ? `[luat.app](${c.resolvedUrl})` : "—")
      ).replace(/[\r\n]+/g, " ");
      lines.push(
        `| ${c.line} | \`${label.replace(/\|/g, "\\|")}\` | \`${c.status}\` | \`${c.verdict}\` | ${note.replace(/\|/g, "\\|")} |`
      );
    }
    lines.push("");
  }

  // Section 3: Consolidated VBHN Separation
  lines.push("## 3. Consolidated Texts (VBHN / Văn bản hợp nhất) — Primary-Source Separation");
  lines.push("");
  if (safe.citations.consolidatedVbhn.length === 0) {
    lines.push("_No consolidated VBHN citations detected._");
    lines.push("");
  } else {
    lines.push(`> **Notice:** ${VBHN_WARNING.en}`);
    lines.push(`> **Lưu ý:** ${VBHN_WARNING.vi}`);
    lines.push("");
    for (const v of safe.citations.consolidatedVbhn) {
      const label = v.docNumber || v.canonicalUri || v.raw;
      lines.push(`- **Line ${v.line}:** \`${label}\` — \`${v.status}\` (${(v.warnings || []).join(" ")})`);
    }
    lines.push("");
  }

  // Section 4: Bilingual Disclaimers
  lines.push("## Legal & Professional Advice Disclaimer / Tuyên bố miễn trừ trách nhiệm");
  lines.push("");
  lines.push(`> **EN:** ${BILINGUAL_DISCLAIMER.en}`);
  lines.push(">");
  lines.push(`> **VI:** ${BILINGUAL_DISCLAIMER.vi}`);
  lines.push("");

  return redactSecrets(lines.join("\n"), secretsToRedact);
}
