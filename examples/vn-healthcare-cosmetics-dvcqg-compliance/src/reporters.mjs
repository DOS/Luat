/**
 * Output reporters (JSON, GitHub-Flavored Markdown, SARIF 2.1.0, and formula-injection-safe
 * RFC 4180 CSV) for `examples/vn-healthcare-cosmetics-dvcqg-compliance`.
 *
 * Ensures every serialized output applies deep secret redaction, separates operative primary
 * statutes from non-operative VBHN consolidated texts, and embeds explicit plain EN & VI
 * non-legal/non-medical/non-tax advice disclaimers.
 *
 * @license Apache-2.0
 */

import { serializeCsv } from "./parser.mjs";
import {
  BILINGUAL_DISCLAIMER,
  PACKAGE_VERSION,
  TOOL_NAME,
  VBHN_WARNING,
  redactObjectDeep,
  redactSecrets,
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

function encodeSarifArtifactUri(relPath) {
  return String(relPath || "healthcare-compliance-target")
    .replace(/\\/g, "/")
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function escapeMdCell(raw) {
  return String(raw ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([[\]|])/g, "\\$1")
    .replace(/`/g, "'");
}

function escapeMdInline(raw) {
  return String(raw ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([[\]`])/g, "\\$1")
    .trim();
}

function formatMdCodeSpan(raw) {
  const clean = String(raw ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  if (!clean.includes("`")) return `\`${clean}\``;
  return `\`\` ${clean.replace(/`/g, "'")} \`\``;
}

const RULE_METADATA = Object.freeze({
  "cosmetics-missing-notification-receipt": {
    short: "Cosmetic product missing MOH Notification Receipt (Circular 06/2011/TT-BYT)",
    full: "Cosmetics must hold a valid Phiếu công bố sản phẩm mỹ phẩm prior to circulation.",
    help: "File cosmetic product notification on DVCQG / National Single Window per Circular 06/2011/TT-BYT.",
  },
  "supplement-missing-registration-certificate": {
    short: "Health supplement missing MOH/VFA Product Registration Certificate (Decree 15/2018/NĐ-CP)",
    full: "Health supplements require Giấy tiếp nhận đăng ký bản công bố sản phẩm from MOH/VFA.",
    help: "Register product declaration with MOH/VFA under Decree 15/2018/NĐ-CP Art. 6–8.",
  },
  "supplement-wrong-self-declaration": {
    short: "Health supplement unlawfully filed under ordinary food self-declaration",
    full: "Decree 15/2018/NĐ-CP Art. 6 excludes health supplements from self-declaration.",
    help: "Replace self-declaration with a MOH/VFA Product Registration Certificate.",
  },
  "supplement-missing-mandatory-disclaimer": {
    short: "Health supplement missing mandatory Decree 15/2018/NĐ-CP disclaimer",
    full: 'Health supplement labels and ads must display "Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh".',
    help: 'Add the exact mandatory Vietnamese disclaimer required by Decree 15/2018/NĐ-CP Art. 27(2).',
  },
  "ordinary-food-missing-self-declaration": {
    short: "Ordinary prepackaged food missing Self-Declaration (Decree 15/2018/NĐ-CP)",
    full: "Prepackaged ordinary foods require Tự công bố sản phẩm under Decree 15/2018/NĐ-CP Art. 4–5.",
    help: "Submit Form 01 Self-Declaration to the provincial food safety authority.",
  },
  "medical-device-ab-missing-standards-declaration": {
    short: "Medical Device Class A/B missing Declaration of Applicable Standards (Decree 98/2021/NĐ-CP)",
    full: "Class A/B medical devices require Số công bố tiêu chuẩn áp dụng at the Department of Health.",
    help: "Submit Class A/B standards declaration via MOH Medical Device Portal / DVCQG.",
  },
  "medical-device-cd-missing-circulation-number": {
    short: "Medical Device Class C/D missing MOH Circulation Registration Number",
    full: "Class C/D medical devices require Số đăng ký lưu hành under Decree 98/2021/NĐ-CP & 07/2023/NĐ-CP.",
    help: "Obtain MOH Circulation Registration Number before import or sale.",
  },
  "pharmacy-44-2024-ecommerce-prescription-restricted": {
    short: "Online retail of prescription drugs restricted under Pharmacy Law 44/2024/QH15",
    full: "Effective 2025-07-01, Law 44/2024/QH15 restricts e-commerce retail of prescription drugs.",
    help: "Disable online prescription drug checkout except under MOH-authorized isolation/epidemic exemptions.",
  },
  "prohibited-curative-claim": {
    short: "Prohibited curative/medical claim on cosmetics or functional foods",
    full: "Advertising Law 16/2012/QH13 & Decree 15/2018/NĐ-CP prohibit claiming cosmetics or food cure or treat disease.",
    help: "Remove curative/medical claims and align wording with MOH-approved dossier.",
  },
  "advertising-missing-confirmation": {
    short: "Missing MOH/DOH Advertising Content Confirmation (Giấy xác nhận nội dung quảng cáo)",
    full: "Cosmetics and health supplements require prior Advertising Content Confirmation before publication.",
    help: "Obtain Giấy xác nhận nội dung quảng cáo under Decree 15/2018/NĐ-CP / Circular 09/2015/TT-BYT.",
  },
  "citation-expired-superseded": {
    short: "Expired or superseded Vietnamese statute cited",
    full: "Dossier or copy cites an expired or superseded statute as of the audit date.",
    help: "Update citation to the operative primary statute (e.g., Decree 168/2025/NĐ-CP replacing 01/2021/NĐ-CP).",
  },
  "citation-vbhn-non-operative": {
    short: "Non-operative consolidated text (VBHN) cited instead of operative primary statute",
    full: "VBHN consolidated texts are editorial references only and do not replace primary statutes.",
    help: "Cite the operative primary Law/Decree/Circular directly.",
  },
  "dvcqg-procedure-legal-basis-drift": {
    short: "DVCQG Administrative Procedure (TTHC) references expired/drifted legal basis",
    full: "One or more legal bases linked to the DVCQG procedure code have expired or changed as of as_of_date.",
    help: "Verify updated operative primary statutes on https://luat.app/ and https://dichvucong.gov.vn/.",
  },
});

/**
 * Build a valid SARIF 2.1.0 report object (compatible with GitHub Code Scanning).
 */
export function buildSarifReport(
  report,
  { lang = "en", secretsToRedact = [], automationId = null } = {},
) {
  const safeReport = redactObjectDeep(report, secretsToRedact);
  const rulesById = new Map();
  const results = [];

  const relPath =
    safeReport.document?.relPath ||
    safeReport.batch?.relPath ||
    "healthcare-compliance-target";
  const artifactUri = encodeSarifArtifactUri(relPath);

  for (const finding of safeReport.allFindings || []) {
    const ruleId = String(finding.ruleId || "healthcare-compliance-finding");
    const level = severityToSarifLevel(finding.severity);
    const titleText = pickLocalizedText(finding.title, lang);
    const riskText = pickLocalizedText(finding.riskSummary, lang);
    const remediationText = pickLocalizedText(finding.remediation, lang);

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
            `${meta ? meta.help : remediationText || "Verify primary statutes on https://luat.app/."}\n\n${BILINGUAL_DISCLAIMER.en}`,
            secretsToRedact,
          ),
        },
        defaultConfiguration: { level },
        properties: {
          category: finding.category || "healthcare_compliance",
          severity: finding.severity || "medium",
          "security-severity": severityToSecurityScore(finding.severity),
          tags: [
            "vietnam-law",
            "healthcare-cosmetics-dvcqg",
            String(finding.category || "healthcare_compliance"),
          ],
        },
      });
    }

    const startLine = Number.isInteger(finding.line) && finding.line >= 1 ? finding.line : 1;
    const location = {
      physicalLocation: {
        artifactLocation: { uri: artifactUri },
        region: { startLine },
      },
    };
    if (finding.productId) {
      location.logicalLocations = [{ name: finding.productId, kind: "product" }];
    }

    results.push({
      ruleId,
      level,
      message: {
        text: redactSecrets(
          `${titleText}. ${riskText}${remediationText ? ` | Remediation: ${remediationText}` : ""}`,
          secretsToRedact,
        ),
      },
      locations: [location],
      properties: {
        source: finding.source || "healthcare_compliance",
        category: finding.category || "healthcare_compliance",
        severity: finding.severity || "medium",
        productId: finding.productId || null,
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
          automationDetails: {
            id: automationId || `${TOOL_NAME}/${safeReport.kind || "audit"}`,
          },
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
    secretsToRedact,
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
 * Render a product dossier batch or ad-copy compliance report as formula-injection-safe RFC 4180 CSV.
 */
export function formatCsvReport(report, { secretsToRedact = [] } = {}) {
  const safe = redactObjectDeep(report, secretsToRedact);

  if (Array.isArray(safe.products) && safe.products.length > 0) {
    const headers = [
      "product_id",
      "product_name",
      "category",
      "device_class",
      "decision",
      "registration_number",
      "registration_type",
      "registration_expiry_date",
      "has_advertising",
      "ad_confirmation_number",
      "hs_code",
      "fta_claimed",
      "procedure_code",
      "as_of_date",
      "finding_count",
      "finding_codes",
    ];
    const rows = safe.products.map((p) => [
      p.product_id ?? "",
      p.product_name ?? "",
      p.category ?? "",
      p.device_class ?? "",
      p.decision ?? "HOLD",
      p.registration_number ?? "",
      p.registration_type ?? "",
      p.registration_expiry_date ?? "",
      p.has_advertising === true ? "true" : p.has_advertising === false ? "false" : "",
      p.ad_confirmation_number ?? "",
      p.hs_code ?? "",
      p.fta_claimed ?? "",
      p.procedure_code ?? "",
      p.as_of_date ?? safe.asOfDate ?? "",
      Array.isArray(p.findings) ? p.findings.length : 0,
      Array.isArray(p.findings) ? p.findings.map((f) => f.ruleId).join(";") : "",
    ]);
    const batchLevelFindings = (safe.allFindings || []).filter((f) => !f.productId);
    if (batchLevelFindings.length > 0) {
      rows.push([
        "__BATCH__",
        safe.batch?.batchId ?? "DOSSIER-BATCH",
        "",
        "",
        safe.decision ?? "WARN",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        safe.asOfDate ?? "",
        batchLevelFindings.length,
        batchLevelFindings.map((f) => f.ruleId).join(";"),
      ]);
    }
    return serializeCsv(headers, rows);
  }

  const headers = [
    "target",
    "line",
    "severity",
    "rule_id",
    "category",
    "decision",
    "excerpt",
    "title_en",
    "statutory_refs",
  ];
  const targetName = safe.document?.relPath || safe.batch?.relPath || "copy-document";
  const findings = Array.isArray(safe.allFindings) ? safe.allFindings : [];
  const rows =
    findings.length > 0
      ? findings.map((f) => [
          f.productId || targetName,
          f.line || 1,
          f.severity || "medium",
          f.ruleId || "",
          f.category || "",
          safe.decision || "HOLD",
          f.excerpt || "",
          pickLocalizedText(f.title, "en"),
          Array.isArray(f.statutoryRefs) ? f.statutoryRefs.join(";") : "",
        ])
      : [[targetName, 1, "none", "", "", safe.decision || "ALLOW", "", "No compliance issues detected", ""]];
  return serializeCsv(headers, rows);
}

/**
 * Render a GitHub-Flavored Markdown compliance report with bilingual findings,
 * VBHN separation, DVCQG TTHC/HS checks, and EN/VI disclaimers.
 */
export function formatMarkdownReport(report, { lang = "bilingual", secretsToRedact = [] } = {}) {
  const safe = redactObjectDeep(report, secretsToRedact);
  const out = [];

  out.push(
    "# DOS.AI Vietnam Healthcare, Cosmetics, Supplements & Medical Device DVCQG Compliance Report",
  );
  out.push("");
  out.push(`- **Decision (Fail-Closed Gate):** \`${safe.decision}\``);
  out.push(`- **Audit Kind:** \`${safe.kind}\``);
  out.push(`- **Mode:** \`${safe.mode}\` | **Version:** \`${safe.version || PACKAGE_VERSION}\``);
  out.push(`- **As-Of Date (Asia/Ho_Chi_Minh):** \`${safe.asOfDate}\``);

  if (safe.document) {
    out.push(
      `- **Document:** ${formatMdCodeSpan(safe.document.relPath)} (${String(safe.document.format || "md").toUpperCase()}, ${safe.document.byteSize} bytes, category: \`${safe.document.inferredCategory}\`)`,
    );
  }
  if (safe.batch) {
    out.push(
      `- **Dossier Batch:** ${formatMdCodeSpan(safe.batch.batchId)} (${formatMdCodeSpan(safe.batch.relPath)}, ${safe.batch.productCount} products — ALLOW: **${safe.batch.decisionCounts.allow}**, WARN: **${safe.batch.decisionCounts.warn}**, HOLD: **${safe.batch.decisionCounts.hold}**)`,
    );
  }
  out.push(
    `- **Findings Summary:** Critical: **${safe.summary?.critical ?? 0}** | High: **${safe.summary?.high ?? 0}** | Medium: **${safe.summary?.medium ?? 0}** | Low: **${safe.summary?.low ?? 0}** (Total: **${safe.summary?.totalFindings ?? 0}**)`,
  );
  if (safe.citations) {
    out.push(
      `- **Citations Checked:** ${safe.citations.totalCitations} total (Operative primary: **${safe.citations.operativeCount}**, Consolidated VBHN: **${safe.citations.vbhnCount}**, Expired/Superseded: **${safe.citations.expiredOrSupersededCount}**)`,
    );
  }
  out.push("");

  if (Array.isArray(safe.products) && safe.products.length > 0) {
    out.push("## 1. Product Dossier MOH/DVCQG Gate Results");
    out.push("");
    out.push(
      "| Product ID | Name | Category | Class | Registration No. | Ad Confirm | HS Code | TTHC | Decision | Findings |",
    );
    out.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | ---: |");
    for (const p of safe.products) {
      out.push(
        `| \`${escapeMdCell(p.product_id)}\` | ${escapeMdCell(p.product_name || "—")} | \`${escapeMdCell(p.category || "invalid")}\` | ${escapeMdCell(p.device_class || "—")} | ${escapeMdCell(p.registration_number || "MISSING")} | ${escapeMdCell(p.ad_confirmation_number || (p.has_advertising ? "MISSING" : "N/A"))} | ${escapeMdCell(p.hs_code || "—")} | ${escapeMdCell(p.procedure_code || "—")} | **${escapeMdCell(p.decision)}** | ${Array.isArray(p.findings) ? p.findings.length : 0} |`,
      );
    }
    out.push("");
  }

  out.push("## 2. Detailed Compliance Findings");
  out.push("");
  if (!safe.allFindings || safe.allFindings.length === 0) {
    out.push("_No MOH/DVCQG registration, advertising claim, or statutory citation issues detected._");
    out.push("");
  } else {
    for (const f of safe.allFindings) {
      const targetMeta = f.productId
        ? `Product ${formatMdCodeSpan(f.productId)} (Row ${f.line || 1})`
        : `Line ${f.line || 1}`;
      out.push(
        `### [${String(f.severity || "medium").toUpperCase()}] \`${escapeMdCell(f.ruleId)}\` (${targetMeta}, category: \`${escapeMdCell(f.category)}\`)`,
      );
      out.push("");
      out.push(`- **Issue:** ${escapeMdInline(pickLocalizedText(f.title, lang))}`);
      if (f.excerpt) {
        out.push(`- **Evidence / Excerpt:** ${formatMdCodeSpan(f.excerpt)}`);
      }
      out.push(`- **Risk Summary:** ${escapeMdInline(pickLocalizedText(f.riskSummary, lang))}`);
      out.push(`- **Remediation:** ${escapeMdInline(pickLocalizedText(f.remediation, lang))}`);
      if (Array.isArray(f.statutoryRefs) && f.statutoryRefs.length > 0) {
        out.push(`- **Statutory Basis:** ${f.statutoryRefs.join(", ")}`);
      }
      out.push("");
    }
  }

  if (safe.citations) {
    out.push("## 3. Operative Primary Statute Verification");
    out.push("");
    if (safe.citations.operative.length === 0) {
      out.push("_No operative primary statutory citations extracted._");
      out.push("");
    } else {
      out.push("| Target | Citation | Status | Verdict | Notes |");
      out.push("| --- | --- | --- | --- | --- |");
      for (const c of safe.citations.operative) {
        const target = c.productId ? escapeMdCell(c.productId) : `Line ${c.line || 1}`;
        const label = escapeMdCell(c.docNumber || c.canonicalUri || c.raw);
        const note = escapeMdCell((c.warnings || []).join(" ") || (c.resolvedUrl ? c.resolvedUrl : "—"));
        out.push(
          `| ${target} | \`${label}\` | \`${escapeMdCell(c.status)}\` | \`${escapeMdCell(c.verdict)}\` | ${note} |`,
        );
      }
      out.push("");
    }

    out.push("## 4. Consolidated Texts (VBHN / Văn bản hợp nhất) — Non-Operative Separation");
    out.push("");
    if (safe.citations.consolidatedVbhn.length === 0) {
      out.push("_No consolidated VBHN references detected._");
      out.push("");
    } else {
      out.push(`> **EN:** ${VBHN_WARNING.en}`);
      out.push(`> **VI:** ${VBHN_WARNING.vi}`);
      out.push("");
      for (const v of safe.citations.consolidatedVbhn) {
        const target = v.productId
          ? `Product ${formatMdCodeSpan(v.productId)}`
          : `Line ${v.line || 1}`;
        out.push(
          `- **${target}:** \`${escapeMdCell(v.docNumber || v.canonicalUri || v.raw)}\` — \`${escapeMdCell(v.status)}\``,
        );
      }
      out.push("");
    }
  }

  if (Array.isArray(safe.procedures) && safe.procedures.length > 0) {
    out.push("## 5. DVCQG Administrative Procedure (TTHC) Verification");
    out.push("");
    for (const p of safe.procedures) {
      out.push(
        `- \`${escapeMdCell(p.procedure_code)}\` — ${escapeMdCell(p.name)} (drift_alert: \`${Boolean(p.has_drift_alert)}\`${p.source_url ? `, [DVCQG](${p.source_url})` : ""})`,
      );
    }
    out.push("");
  }

  out.push("## Legal, Medical & Tax Advice Disclaimer / Tuyên bố miễn trừ trách nhiệm");
  out.push("");
  out.push(`> **EN:** ${BILINGUAL_DISCLAIMER.en}`);
  out.push(">");
  out.push(`> **VI:** ${BILINGUAL_DISCLAIMER.vi}`);
  out.push("");

  return redactSecrets(out.join("\n"), secretsToRedact);
}
