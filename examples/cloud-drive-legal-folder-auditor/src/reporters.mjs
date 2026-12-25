/**
 * Deterministic report formatters for `examples/cloud-drive-legal-folder-auditor`:
 * - JSON (`formatJsonReport`)
 * - Markdown (`formatMarkdownReport`)
 * - SARIF 2.1.0 (`buildSarifReport`, `formatSarifReport`)
 * - Formula-injection-safe CSV audit register (`formatCsvReport`)
 *
 * Every serialized output applies deep secret redaction and includes plain EN & VI
 * non-legal / non-tax / non-professional advice disclaimers.
 *
 * @license Apache-2.0
 */

import {
  BILINGUAL_DISCLAIMER,
  escapeSpreadsheetFormula,
  redactObjectDeep,
  redactSecrets,
  VBHN_WARNING,
} from "./security.mjs";

export const SARIF_SCHEMA_URL = "https://json.schemastore.org/sarif-2.1.0.json";
export const TOOL_NAME = "dos-law-cloud-drive-legal-folder-auditor";
export const TOOL_VERSION = "0.49.0";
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

function encodeSarifArtifactUri(relPath) {
  const raw = String(relPath || "document");
  const wellFormed =
    typeof raw.toWellFormed === "function"
      ? raw.toWellFormed()
      : raw.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
  return wellFormed
    .replace(/\\/g, "/")
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

const RULE_METADATA = Object.freeze({
  "citation-expired-superseded": {
    short: "Expired or superseded Vietnamese statute cited",
    full: "Document cites a Vietnamese legal instrument that is expired or superseded as of the configured audit date.",
    help: "Update document to reference the operative replacement statute verified via DOS Legal API.",
  },
  "citation-vbhn-non-operative": {
    short: "Consolidated text (VBHN) cited instead of operative primary statute",
    full: "Consolidated texts (Văn bản hợp nhất) are non-operative editorial references and do not replace primary statutes.",
    help: "Cite the operative primary Law/Decree/Circular and amending statutes directly.",
  },
  "citation-amended-statute": {
    short: "Amended Vietnamese statute cited — verify clause wording",
    full: "Document references a statute that has been partially amended as of the audit date.",
    help: "Confirm affected articles against amending statutes on https://luat.app/.",
  },
  "citation-not-found": {
    short: "Vietnamese statutory citation not found in DOS Legal registry",
    full: "Extracted legal citation could not be matched to an official statute.",
    help: "Verify exact statutory document number and article on https://luat.app/.",
  },
  "citation-not-yet-effective": {
    short: "Vietnamese statute not yet effective as of audit date",
    full: "Document cites a statute whose effective start date is after the configured as_of_date.",
    help: "Confirm the statute operative on the audit date or align adoption schedule.",
  },
  "citation-invalid-uri": {
    short: "Invalid canonical ELI/AKN legal URI syntax",
    full: "Canonical URI does not conform to vn/{doc_type}/{year}/{slug} structural hierarchy.",
    help: "Fix canonical URI formatting and verify on https://luat.app/.",
  },
  "citation-contradicted": {
    short: "Document legal claim contradicted by primary statutory text",
    full: "DOS Legal API determined that the cited statutory claim is contradicted by official text.",
    help: "Align document wording with the official primary statutory text.",
  },
  "citation-partially-supported": {
    short: "Document legal claim only partially supported by cited statute",
    full: "Clause referencing a Vietnamese statute requires manual counsel verification.",
    help: "Verify clause wording against official primary text on https://luat.app/.",
  },
  "citation-unverified-effectiveness": {
    short: "Vietnamese statute point-in-time effectiveness could not be confirmed",
    full: "DOS Legal API returned null effective_on_date or insufficient_evidence; fail-closed review is required.",
    help: "Verify statute effectiveness directly on https://luat.app/.",
  },
  "tthc-legal-basis-drift": {
    short: "DVCQG TTHC administrative procedure has legal-basis drift",
    full: "One or more statutory legal bases linked to this DVCQG TTHC procedure code expired or were superseded.",
    help: "Confirm updated filing checklist on https://dichvucong.gov.vn/ and align with superseding statutes.",
  },
  "tthc-procedure-expired": {
    short: "DVCQG TTHC administrative procedure is expired, repealed, or abolished",
    full: "The cited DVCQG TTHC procedure has a terminal state (EXPIRED, REPEALED, or ABOLISHED).",
    help: "Replace with the active procedure code verified on https://dichvucong.gov.vn/.",
  },
  "tthc-not-found": {
    short: "DVCQG TTHC procedure code not found",
    full: "Extracted administrative procedure code could not be found in the DVCQG registry.",
    help: "Verify active procedure code on https://dichvucong.gov.vn/.",
  },
  "hs-code-not-found": {
    short: "Vietnam HS tariff code not found",
    full: "Extracted HS tariff code could not be resolved in Vietnam's tariff schedule.",
    help: "Verify exact 8-digit HS code under Decree 26/2023/NĐ-CP on https://luat.app/.",
  },
  "document-extraction-blocked": {
    short: "Document extraction blocked by security or format guard",
    full: "Document failed pure Node.js OOXML/UTF-8 safety checks (zip-bomb, CRC-32, XXE, or encoding guard).",
    help: "Inspect the source document before including it in automated compliance workflows.",
  },
  "document-not-audited": {
    short: "Document or folder skipped (download failure, oversized, or depth-limited) and not audited",
    full: "A file or subfolder could not be read or downloaded, so compliance coverage is incomplete.",
    help: "Resolve permissions, download errors, size caps, or folder depth limits and re-run the audit.",
  },
  "dos-api-verification-failed": {
    short: "Live DOS Legal API verification failed after bounded retries",
    full: "A citation, procedure, or HS code could not be verified due to a persistent DOS Legal API error.",
    help: "Re-run once DOS Legal API availability or rate limits recover.",
  },
});

/**
 * Formats a folder audit report as pretty deterministic JSON with deep secret redaction.
 */
export function formatJsonReport(report, { secretsToRedact = [] } = {}) {
  const safe = redactObjectDeep(report, secretsToRedact);
  return `${JSON.stringify(safe, null, 2)}\n`;
}

/**
 * Builds a valid SARIF 2.1.0 report object compatible with GitHub Code Scanning.
 */
export function buildSarifReport(report, { lang = "en", secretsToRedact = [] } = {}) {
  const safeReport = redactObjectDeep(report, secretsToRedact);
  const rulesById = new Map();
  const results = [];

  for (const finding of safeReport.allFindings || []) {
    const ruleId = String(finding.ruleId || "legal-audit-finding");
    const level = severityToSarifLevel(finding.severity);
    const titleText = pickLocalizedText(finding.title, lang);
    const riskText = pickLocalizedText(finding.riskSummary, lang);
    const recText = pickLocalizedText(finding.recommendation, lang);

    if (!rulesById.has(ruleId)) {
      const meta = RULE_METADATA[ruleId];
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
            `${meta ? meta.help : recText}\n\n${BILINGUAL_DISCLAIMER.en}`,
            secretsToRedact
          ),
        },
        defaultConfiguration: { level },
        properties: {
          category: finding.category || "legal_audit",
          severity: finding.severity || "medium",
          "security-severity": severityToSecurityScore(finding.severity),
          tags: ["vietnam-law", "cloud-drive-audit", String(finding.category || "legal_audit")],
        },
      });
    }

    const startLine = Number.isInteger(finding.line) && finding.line >= 1 ? finding.line : 1;
    results.push({
      ruleId,
      level,
      message: {
        text: redactSecrets(
          `${titleText}. ${riskText}${recText ? ` | Action: ${recText}` : ""}`,
          secretsToRedact
        ),
      },
      locations: [
        {
          physicalLocation: {
            artifactLocation: {
              uri: encodeSarifArtifactUri(finding.sarifPath || finding.relPath || "document"),
            },
            region: {
              startLine,
            },
          },
        },
      ],
      properties: {
        provider: finding.provider || safeReport.source,
        citation: finding.citation || "",
        category: finding.category || "legal_audit",
        severity: finding.severity || "medium",
        asOfDate: safeReport.asOfDate,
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
            source: safeReport.source,
            mode: safeReport.mode,
            asOfDate: safeReport.asOfDate,
            skippedSummary: {
              symlinks: safeReport.summary?.skippedSymlinks ?? 0,
              oversized: safeReport.summary?.skippedOversized ?? 0,
              unsupported: safeReport.summary?.skippedUnsupported ?? 0,
              unreadable: safeReport.summary?.skippedUnreadable ?? 0,
            },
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
 * Formats a folder audit report as a SARIF 2.1.0 JSON string.
 */
export function formatSarifReport(report, { lang = "en", secretsToRedact = [] } = {}) {
  return `${JSON.stringify(buildSarifReport(report, { lang, secretsToRedact }), null, 2)}\n`;
}

function escapeCsvCell(value, secretsToRedact = []) {
  const redacted = redactSecrets(String(value ?? ""), secretsToRedact).replace(/[\r\n]+/g, " ");
  const safeFormula = escapeSpreadsheetFormula(redacted);
  if (/[",]/.test(safeFormula)) {
    return `"${safeFormula.replaceAll('"', '""')}"`;
  }
  return safeFormula;
}

/**
 * Formats a folder audit report as a deterministic, formula-injection-safe CSV audit register.
 * Every cell passes through `escapeSpreadsheetFormula` (`=`, `+`, `-`, `@`, `\t`, `\r` neutralized)
 * and RFC 4180 CSV quoting.
 */
export function formatCsvReport(report, { lang = "en", secretsToRedact = [] } = {}) {
  const safe = redactObjectDeep(report, secretsToRedact);
  const headers = [
    "provider",
    "file_id",
    "file_path",
    "format",
    "file_status",
    "severity",
    "rule_id",
    "category",
    "line",
    "citation",
    "title",
    "recommendation",
    "as_of_date",
    "content_hash",
    "sync_hash",
  ];

  const rows = [headers.join(",")];
  const fileById = new Map((safe.files || []).map((f) => [f.id, f]));
  const fileByPath = new Map((safe.files || []).map((f) => [f.relPath, f]));
  const emittedFileIds = new Set();

  for (const f of safe.allFindings || []) {
    const fileMeta = f.fileId ? fileById.get(f.fileId) : fileByPath.get(f.relPath);
    if (fileMeta?.id) emittedFileIds.add(fileMeta.id);
    const cells = [
      f.provider || safe.source,
      f.fileId || fileMeta?.id || "",
      f.relPath || "",
      fileMeta?.format || "",
      fileMeta?.status || "not_audited",
      f.severity || "",
      f.ruleId || "",
      f.category || "",
      f.line ?? "",
      f.citation || "",
      pickLocalizedText(f.title, lang),
      pickLocalizedText(f.recommendation, lang),
      safe.asOfDate,
      fileMeta?.contentHash || "",
      fileMeta?.sync_hash || "",
    ];
    rows.push(cells.map((c) => escapeCsvCell(c, secretsToRedact)).join(","));
  }

  // Always emit a register row for every file without findings (clean or offline unverified)
  for (const file of safe.files || []) {
    if (emittedFileIds.has(file.id)) continue;
    const isUnverified = file.status === "unverified";
    const cells = [
      file.provider,
      file.id || "",
      file.relPath,
      file.format,
      file.status,
      "none",
      "",
      isUnverified ? "unverified_offline" : "clean",
      "",
      "",
      isUnverified
        ? "Citations present but unverified in offline mode (run live with DOS_API_KEY)"
        : "No legal drift or obsolete citations detected",
      isUnverified ? "Re-run without --offline using DOS_API_KEY to verify live." : "",
      safe.asOfDate,
      file.contentHash,
      file.sync_hash,
    ];
    rows.push(cells.map((c) => escapeCsvCell(c, secretsToRedact)).join(","));
  }

  return `${rows.join("\n")}\n`;
}

function escapeMdCell(value) {
  return String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\|/g, "\\|");
}

function escapeMdText(value) {
  return String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .replaceAll("\\", "\\\\")
    .replace(/([|[\]<>`*])/g, "\\$1");
}

/**
 * Formats an untrusted value as a CommonMark-safe inline code span inside a table cell,
 * using a backtick fence strictly longer than any contiguous backtick run in `value`
 * so untrusted filenames with backticks can never break out and inject Markdown links/images.
 */
function formatMdCodeSpan(value) {
  const safe = escapeMdCell(value);
  let maxRun = 0;
  for (const m of safe.matchAll(/`+/g)) {
    if (m[0].length > maxRun) maxRun = m[0].length;
  }
  const fence = "`".repeat(maxRun + 1);
  const needsPadding = safe.startsWith("`") || safe.endsWith("`");
  return needsPadding ? `${fence} ${safe} ${fence}` : `${fence}${safe}${fence}`;
}

/**
 * Formats a folder audit report as a deterministic bilingual Markdown audit register.
 */
export function formatMarkdownReport(report, { lang = "bilingual", secretsToRedact = [] } = {}) {
  const safe = redactObjectDeep(report, secretsToRedact);
  const lines = [];

  lines.push("# DOS.AI Cloud Drive & SharePoint Batch Legal Folder Audit Report");
  lines.push("");
  lines.push(`- **Source Adapter:** \`${safe.source}\` (\`${safe.rootLabel}\`)`);
  lines.push(`- **Verification Mode:** \`${safe.mode}\``);
  lines.push(`- **As-Of Date (Asia/Ho_Chi_Minh):** \`${safe.asOfDate}\``);
  lines.push(
    `- **Files Scanned:** **${safe.summary.filesScanned}** (Action required: **${safe.summary.filesActionRequired}**, Review recommended: **${safe.summary.filesReviewRecommended}**, Unverified offline: **${safe.summary.filesUnverified ?? 0}**, Clean: **${safe.summary.filesClean}**) | Cache hits: **${safe.summary.cacheHits}**, misses: **${safe.summary.cacheMisses}**`
  );
  lines.push(
    `- **Findings:** Critical: **${safe.summary.critical}** | High: **${safe.summary.high}** | Medium: **${safe.summary.medium}** | Low: **${safe.summary.low}** (Total: **${safe.summary.totalFindings}**)`
  );
  lines.push(
    `- **Entities Audited:** **${safe.summary.totalEntities}** total (Expired/Superseded: **${safe.summary.expiredOrSupersededCount}**, VBHN warnings: **${safe.summary.vbhnCount}**, DVCQG TTHC: **${safe.summary.tthcCount}** [${safe.summary.tthcDriftCount} drift], HS Codes: **${safe.summary.hsCodeCount}**)`
  );
  lines.push(
    `- **Skipped / Unaudited Items:** Unreadable/Download failures: **${safe.summary.skippedUnreadable}** | Oversized: **${safe.summary.skippedOversized}** | Blocked symlinks: **${safe.summary.skippedSymlinks}** | Unsupported formats: **${safe.summary.skippedUnsupported}**`
  );
  if (safe.cacheWarning) {
    lines.push(`- **Cache Notice:** ${safe.cacheWarning}`);
  }
  lines.push("");

  // Section 1: File Summary Table
  lines.push("## 1. Folder Inventory & Sync Hashes");
  lines.push("");
  if ((safe.files || []).length === 0) {
    lines.push("_No supported `.docx`, `.md`, or `.txt` files found._");
    lines.push("");
  } else {
    lines.push("| File | Format | Status | Findings | Entities | Cache | Sync Hash (12) |");
    lines.push("| --- | --- | --- | ---: | ---: | --- | --- |");
    for (const file of safe.files) {
      lines.push(
        `| ${formatMdCodeSpan(file.relPath)} | \`${file.format}\` | \`${file.status}\` | ${file.findings.length} | ${file.counts.totalEntities} | ${file.cacheHit ? "HIT" : "MISS"} | \`${String(file.sync_hash || "").slice(0, 12)}\` |`
      );
    }
    lines.push("");
  }

  // Section 2: Findings
  lines.push("## 2. Legal Drift, Obsolete Citations, VBHN & TTHC Findings");
  lines.push("");
  if ((safe.allFindings || []).length === 0) {
    lines.push("_No obsolete statutes, VBHN warnings, or TTHC drift alerts detected._");
    lines.push("");
  } else {
    lines.push("| Severity | File | Line | Rule | Citation | Summary & Action |");
    lines.push("| --- | --- | ---: | --- | --- | --- |");
    for (const f of safe.allFindings) {
      const detail = `${pickLocalizedText(f.title, lang)} — ${pickLocalizedText(f.recommendation, lang)}`;
      lines.push(
        `| **${String(f.severity || "").toUpperCase()}** | ${formatMdCodeSpan(f.relPath)} | ${f.line || 1} | ${formatMdCodeSpan(f.ruleId)} | ${formatMdCodeSpan(f.citation)} | ${escapeMdText(detail)} |`
      );
    }
    lines.push("");
  }

  // Section 3: VBHN Notice if any
  if (safe.summary.vbhnCount > 0) {
    lines.push("## 3. Consolidated Texts (VBHN / Văn bản hợp nhất) — Primary-Source Notice");
    lines.push("");
    lines.push(`> **EN:** ${VBHN_WARNING.en}`);
    lines.push(`> **VI:** ${VBHN_WARNING.vi}`);
    lines.push("");
  }

  // Section 4: Bilingual Disclaimer
  lines.push("## Legal & Professional Advice Disclaimer / Tuyên bố miễn trừ trách nhiệm");
  lines.push("");
  lines.push(`> **EN:** ${BILINGUAL_DISCLAIMER.en}`);
  lines.push(">");
  lines.push(`> **VI:** ${BILINGUAL_DISCLAIMER.vi}`);
  lines.push("");

  return redactSecrets(lines.join("\n"), secretsToRedact);
}
