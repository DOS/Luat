/**
 * Zero-dependency VS Code Extension entrypoint for DOS.AI Vietnamese Law & Precedents.
 *
 * Supports dependency injection via `activate(context, vscodeApi)` so the full extension
 * (commands, HoverProvider, DiagnosticCollection, SecretStorage) can be verified 100% offline.
 */

import {
  DEFAULT_BASE_URL,
  HS_TARIFF_DISCLAIMERS,
  HS_TARIFF_REGIMES,
  PROCEDURE_DISCLAIMERS,
  createDosLawClient,
  detectHsCode8,
  detectProcedureCode,
  extractCanonicalUris,
  extractHsCodes,
  extractProcedureCodes,
  formatHsCodeDisplay,
  isConsolidatedLegalDocRef,
  isProcedureSlug,
  isValidDvcqgSourceUrl,
  isValidIsoDate,
  isValidPrecedentSourceUrl,
  isValidProcedureCodeOrSlug,
  normalizeHsCodeInput,
  partitionEvidencePack,
  redactSecrets,
  sanitizeDvcqgSourceUrl,
  validateBaseUrl,
  validateCanonicalUri,
} from "./client.mjs";
import {
  BILINGUAL_DISCLAIMER,
  CANONICAL_TTHC_FIXTURES,
  DECREE_117_RATES,
  MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER,
  OPERATIVE_2026_TAX_ECOMMERCE_STATUTES,
  SUPERSEDED_STATUTE_RULES,
  VBHN_WARNING,
  analyzeComplianceDocument,
  findOperative2026Statute,
  findSupersededStatuteRule,
  formatVietnamIsoDate,
  getCanonicalOfflineProcedure,
} from "./compliance-rules.mjs";
import {
  CANONICAL_MCP_TOOLS,
  CANONICAL_REST_OPERATIONS,
  DEFAULT_MCP_URL,
  MCP_PROTOCOL_VERSION,
  buildCursorMcpConfig,
  buildVsCodeMcpConfig,
  buildWindsurfMcpConfig,
  createDosMcpClient,
  parseSseJsonRpcResponse,
  validateIdeMcpConfig,
  validateMcpUrl,
} from "./mcp-config.mjs";

export const API_KEY_SECRET_KEY = "dosLaw.apiKey";
export const DIAGNOSTIC_SOURCE = "dos-law";
export const SUPPORTED_LANGUAGES = [
  "markdown",
  "plaintext",
  "typescript",
  "javascript",
  "json",
  "yaml",
];

export {
  BILINGUAL_DISCLAIMER,
  CANONICAL_MCP_TOOLS,
  CANONICAL_REST_OPERATIONS,
  CANONICAL_TTHC_FIXTURES,
  DECREE_117_RATES,
  DEFAULT_MCP_URL,
  HS_TARIFF_REGIMES,
  MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER,
  MCP_PROTOCOL_VERSION,
  OPERATIVE_2026_TAX_ECOMMERCE_STATUTES,
  SUPERSEDED_STATUTE_RULES,
  VBHN_WARNING,
  analyzeComplianceDocument,
  buildCursorMcpConfig,
  buildVsCodeMcpConfig,
  buildWindsurfMcpConfig,
  createDosMcpClient,
  findOperative2026Statute,
  findSupersededStatuteRule,
  formatVietnamIsoDate,
  getCanonicalOfflineProcedure,
  parseSseJsonRpcResponse,
  validateIdeMcpConfig,
  validateMcpUrl,
};

const MAX_HOVER_CACHE_ENTRIES = 128;
const MAX_LIVE_URIS_PER_DOC = 50;
const DOC_NUMBER_RE =
  /(?<![\p{L}\d])(?:\d{1,4}\/\d{4}\/[\p{L}\d-]+|\d{1,4}\/VBHN-[\p{L}\d-]+)(?![\p{L}\d-])/u;
const ARTICLE_RE = /(?:Điều|Article)\s+(\d+[a-z]?)/iu;

/**
 * Extracts a Vietnamese legal document number (e.g. `123/2020/NĐ-CP`) from free text.
 */
export function extractDocNumberFromText(text) {
  if (typeof text !== "string") return null;
  const match = DOC_NUMBER_RE.exec(text);
  return match ? match[0] : null;
}

/**
 * Extracts an article reference (e.g. `Điều 10`) from free text.
 */
export function extractArticleFromText(text) {
  if (typeof text !== "string") return null;
  const match = ARTICLE_RE.exec(text);
  return match ? match[0] : null;
}

/**
 * Reads `dosLaw.baseUrl` strictly from application/global user settings (never workspace settings),
 * preventing untrusted `.vscode/settings.json` files from redirecting API keys to attacker hosts.
 */
export function getConfiguredBaseUrl(vscodeApi) {
  const config = vscodeApi.workspace.getConfiguration("dosLaw");
  let raw = DEFAULT_BASE_URL;
  if (typeof config?.inspect === "function") {
    const inspected = config.inspect("baseUrl");
    raw = inspected?.globalValue ?? inspected?.defaultValue ?? DEFAULT_BASE_URL;
  } else {
    raw = config?.get?.("baseUrl", DEFAULT_BASE_URL) ?? DEFAULT_BASE_URL;
  }
  return validateBaseUrl(raw);
}

/**
 * Reads `dosLaw.mcpUrl` strictly from application/global user settings (never workspace settings),
 * preventing untrusted `.vscode/settings.json` files from redirecting MCP requests to attacker hosts.
 */
export function getConfiguredMcpUrl(vscodeApi) {
  const config = vscodeApi.workspace.getConfiguration("dosLaw");
  let raw = DEFAULT_MCP_URL;
  if (typeof config?.inspect === "function") {
    const inspected = config.inspect("mcpUrl");
    raw = inspected?.globalValue ?? inspected?.defaultValue ?? DEFAULT_MCP_URL;
  } else {
    raw = config?.get?.("mcpUrl", DEFAULT_MCP_URL) ?? DEFAULT_MCP_URL;
  }
  return validateMcpUrl(raw);
}

/**
 * Reads resource-scoped `dosLaw.enableVerticalDiagnostics` (defaults to true).
 */
export function getVerticalDiagnosticsEnabled(vscodeApi, resourceUri = undefined) {
  const config = vscodeApi?.workspace?.getConfiguration?.("dosLaw", resourceUri);
  const val = config?.get?.("enableVerticalDiagnostics", true);
  return val !== false;
}

/**
 * Clears the stored DOS.AI API key from VS Code SecretStorage (e.g. after HTTP 401 rejection).
 * When `rejectedKey` is supplied, only deletes the stored key if it still matches `rejectedKey`,
 * preventing an in-flight 401 from an old key from deleting a newly saved replacement key.
 */
export async function clearStoredApiKey(context, rejectedKey = null) {
  if (typeof context?.secrets?.delete !== "function") {
    return false;
  }
  if (
    typeof rejectedKey === "string" &&
    rejectedKey.trim().length > 0 &&
    typeof context?.secrets?.get === "function"
  ) {
    const current = (await context.secrets.get(API_KEY_SECRET_KEY))?.trim() ?? "";
    if (!current || current !== rejectedKey.trim()) {
      return false;
    }
  }
  await context.secrets.delete(API_KEY_SECRET_KEY);
  return true;
}

/**
 * Reads API key exclusively from VS Code SecretStorage (never plaintext settings).
 * Optionally prompts the user via a password-masked InputBox if missing.
 */
export async function resolveApiKey(context, vscodeApi, { promptIfMissing = true } = {}) {
  const existing = (await context.secrets.get(API_KEY_SECRET_KEY))?.trim() ?? "";
  if (existing) {
    return existing;
  }
  if (!promptIfMissing) {
    return "";
  }
  const entered = await vscodeApi.window.showInputBox({
    prompt: "Enter your DOS.AI Legal API key (stored securely in VS Code SecretStorage)",
    placeHolder: "dos_sk_...",
    password: true,
    ignoreFocusOut: true,
  });
  const trimmed = typeof entered === "string" ? entered.trim() : "";
  if (!trimmed) {
    return "";
  }
  await context.secrets.store(API_KEY_SECRET_KEY, trimmed);
  return trimmed;
}

function rangesOverlap(a, b) {
  if (!a || !b) return false;
  const aEndsBeforeB =
    a.end.line < b.start.line ||
    (a.end.line === b.start.line && a.end.character <= b.start.character);
  const bEndsBeforeA =
    b.end.line < a.start.line ||
    (b.end.line === a.start.line && b.end.character <= a.start.character);
  return !aEndsBeforeB && !bEndsBeforeA;
}

function makeRange(vscodeApi, startLine, startChar, endLine, endChar) {
  return new vscodeApi.Range(
    new vscodeApi.Position(startLine, startChar),
    new vscodeApi.Position(endLine, endChar)
  );
}

/**
 * Formats a Canonical URI effectiveness hover card as Markdown.
 */
export function formatHoverMarkdown(uriInfo, effectiveness = null) {
  const lines = [`**DOS.AI Canonical Legal URI**: \`${uriInfo.uri}\``];

  if (!uriInfo.valid) {
    lines.push("", `⚠️ **Invalid Canonical URI**: ${uriInfo.error}`);
    return lines.join("\n");
  }

  if (uriInfo.docType === "vbhn") {
    lines.push(
      "",
      `ℹ️ **Consolidated Text (VBHN)**: ${VBHN_WARNING.en}`
    );
  }

  const supersededRule = findSupersededStatuteRule(uriInfo.uri, effectiveness?.as_of_date ?? formatVietnamIsoDate());
  if (supersededRule) {
    lines.push(
      "",
      `⚠️ **Superseded Statute (offline check)**: ${supersededRule.reason}`,
      `- **Replacement:** \`${supersededRule.replacementDocNumber}\` (\`${supersededRule.replacementUri}\`)`
    );
  }

  if (!effectiveness) {
    lines.push(
      "",
      `Document type: \`${uriInfo.docType}\` · Year: \`${uriInfo.year}\``,
      `- **Portal:** [luat.app](https://luat.app/law/${uriInfo.uri})`,
      "",
      "_Run any DOS Law command to store your API key in VS Code SecretStorage for live point-in-time effectiveness previews._"
    );
    return lines.join("\n");
  }

  lines.push(
    "",
    `- **Status** (as of \`${effectiveness.as_of_date}\`): \`${effectiveness.effectiveness_status}\``
  );
  if (Array.isArray(effectiveness.valid_range) && effectiveness.valid_range.length === 2) {
    const [from, to] = effectiveness.valid_range;
    lines.push(`- **Valid range**: \`${from ?? "unknown"}\` → \`${to ?? "present"}\``);
  }
  if (Array.isArray(effectiveness.modifying_edges) && effectiveness.modifying_edges.length > 0) {
    const operativeEdges = [];
    const vbhnEdges = [];
    for (const edge of effectiveness.modifying_edges) {
      if (isConsolidatedLegalDocRef(edge.source_node_uri, "", "")) {
        vbhnEdges.push(edge);
      } else {
        operativeEdges.push(edge);
      }
    }
    if (operativeEdges.length > 0) {
      lines.push("", "**Operative Modifying Acts:**");
      for (const edge of operativeEdges.slice(0, 5)) {
        lines.push(
          `- \`${edge.relation_type}\` by \`${edge.source_node_uri}\` (effective \`${edge.effective_from}\`)`
        );
      }
    }
    if (vbhnEdges.length > 0) {
      lines.push("", "**Consolidated VBHN References (non-operative):**");
      for (const edge of vbhnEdges.slice(0, 5)) {
        lines.push(
          `- \`${edge.relation_type}\` via \`${edge.source_node_uri}\` (\`${edge.effective_from}\`)`
        );
      }
    }
  }
  if (Array.isArray(effectiveness.warnings) && effectiveness.warnings.length > 0) {
    lines.push("", "**Warnings:**");
    for (const w of effectiveness.warnings) {
      lines.push(`- ${w}`);
    }
  }
  return lines.join("\n");
}

/**
 * Formats an 8-digit Vietnam HS Code & FTA Tariff hover card as Markdown,
 * including explicit bilingual EN/VI non-legal/non-tax/non-professional-advice disclaimers.
 */
export function formatHsHoverMarkdown(hsInfo, detail = null) {
  const formatted = hsInfo.formatted || formatHsCodeDisplay(hsInfo.code);
  const lines = [`**DOS.AI Vietnam HS Code**: \`${formatted}\` (\`${hsInfo.code}\`)`];

  if (!detail) {
    lines.push(
      "",
      `Chapter: \`${hsInfo.code.slice(0, 2)}\` · Heading: \`${hsInfo.code.slice(0, 4)}\``,
      "",
      "_Run any DOS Law command to store your API key in VS Code SecretStorage for live MFN/FTA tariff rates._",
      "",
      `_${HS_TARIFF_DISCLAIMERS.en}_`,
      `_${HS_TARIFF_DISCLAIMERS.vi}_`
    );
    return lines.join("\n");
  }

  if (detail.description_vi) {
    lines.push("", `**Description (VI):** ${detail.description_vi}`);
  }
  if (detail.description_en) {
    lines.push(`**Description (EN):** ${detail.description_en}`);
  }
  const mfn =
    typeof detail.mfn_rate_pct === "number"
      ? `${detail.mfn_rate_pct}%`
      : detail.mfn_rate_text ?? "N/A";
  lines.push("", `- **MFN Rate:** \`${mfn}\``);

  if (detail.best_preferential_rate?.regime) {
    const r = detail.best_preferential_rate;
    const rateVal = typeof r.rate_pct === "number" ? `${r.rate_pct}%` : r.rate_text ?? "N/A";
    const co = r.co_form ? ` (C/O: \`${r.co_form}\`)` : "";
    lines.push(`- **Best FTA:** \`${r.regime}\` — \`${rateVal}\`${co}`);
  } else if (detail.best_fta_regime) {
    const rateVal =
      typeof detail.best_fta_rate_pct === "number"
        ? `${detail.best_fta_rate_pct}%`
        : detail.best_fta_rate_text ?? "N/A";
    const co = detail.best_fta_co_form ? ` (C/O: \`${detail.best_fta_co_form}\`)` : "";
    lines.push(`- **Best FTA:** \`${detail.best_fta_regime}\` — \`${rateVal}\`${co}`);
  }

  if (Array.isArray(detail.rates) && detail.rates.length > 0) {
    lines.push("", "**Tariff Schedule Highlights:**");
    for (const rate of detail.rates.slice(0, 6)) {
      const val =
        typeof rate.rate_pct === "number" ? `${rate.rate_pct}%` : rate.rate_text ?? "N/A";
      const quotaParts = [];
      if (typeof rate.in_quota_rate_pct === "number" && Number.isFinite(rate.in_quota_rate_pct)) {
        quotaParts.push(`in-quota \`${rate.in_quota_rate_pct}%\``);
      }
      if (typeof rate.out_quota_rate_pct === "number" && Number.isFinite(rate.out_quota_rate_pct)) {
        quotaParts.push(`out-quota \`${rate.out_quota_rate_pct}%\``);
      }
      const quota = quotaParts.length > 0 ? ` [${quotaParts.join(" / ")}]` : "";
      const co = rate.co_form ? ` (C/O: \`${rate.co_form}\`)` : "";
      const notes = typeof rate.notes === "string" && rate.notes.trim() ? ` — ${rate.notes.trim()}` : "";
      lines.push(`- \`${rate.regime}\`: \`${val}\`${quota}${co}${notes}`);
    }
  }

  if (Array.isArray(detail.children) && detail.children.length > 0) {
    lines.push("", "**Child HS Subheadings:**");
    for (const child of detail.children.slice(0, 6)) {
      const cCode = child.code_formatted ?? child.code ?? "";
      const cDesc = child.description_vi ?? child.description_en ?? "";
      lines.push(`- \`${cCode}\`: ${cDesc}`);
    }
  }

  lines.push("", `_${HS_TARIFF_DISCLAIMERS.en}_`, `_${HS_TARIFF_DISCLAIMERS.vi}_`);
  return lines.join("\n");
}

/**
 * Formats an offline superseded Vietnam statute hover card as Markdown.
 */
export function formatStatuteHoverMarkdown(matchedText, rule, asOfDate = formatVietnamIsoDate()) {
  const replacementLabel = rule.parentLawDocNumber
    ? `\`${rule.parentLawDocNumber}\` & \`${rule.replacementDocNumber}\``
    : `\`${rule.replacementDocNumber}\``;
  const lines = [
    `**DOS.AI Superseded Vietnam Statute**: \`${matchedText}\``,
    "",
    `⚠️ **Expired since \`${rule.expiredOn}\`** (as of \`${asOfDate}\`): ${rule.reason}`,
    `- **Replacement Statute:** ${replacementLabel}`,
    `- **Canonical ELI/AKN URI:** \`${rule.replacementUri}\``,
    `- **Primary Reference:** [luat.app](https://luat.app/law/${rule.replacementUri})`,
    ...(rule.transitionUntil
      ? [
          `- **Art. 53 Transition:** Platforms confirmed/registered before \`${rule.expiredOn}\` transition through \`${rule.transitionUntil}\`.`,
        ]
      : []),
    "",
    `_${BILINGUAL_DISCLAIMER.en}_`,
    `_${BILINGUAL_DISCLAIMER.vi}_`,
  ];
  return lines.join("\n");
}

/**
 * Formats an offline hover card for current operative 2026-07-01 Tax & E-Commerce statutes
 * (`108/2025/QH15`, `252/2026/NĐ-CP`, `122/2025/QH15`, `248/2026/NĐ-CP`).
 */
export function formatOperativeStatuteHoverMarkdown(
  matchedText,
  entry,
  asOfDate = formatVietnamIsoDate()
) {
  const primaryUri = entry.uris[0];
  const lines = [
    `**DOS.AI Operative Vietnam Statute**: \`${matchedText}\``,
    "",
    `✅ **Operative since \`${entry.effectiveFrom}\`** (as of \`${asOfDate}\`): ${entry.title}`,
    "",
    entry.summary,
    `- **Canonical ELI/AKN URI:** \`${primaryUri}\``,
    `- **Primary Reference:** [luat.app](https://luat.app/law/${primaryUri})`,
    "",
    `_${BILINGUAL_DISCLAIMER.en}_`,
    `_${BILINGUAL_DISCLAIMER.vi}_`,
  ];
  return lines.join("\n");
}

/**
 * Formats a DVCQG Administrative Procedure (TTHC) hover card as Markdown,
 * including canonical #545 offline fallback (`2.002043`, `1.001193`, `1.004602`),
 * legal-basis drift alerts, strict `https://dichvucong.gov.vn/` URL allowlisting,
 * and bilingual EN/VI non-legal/non-professional-advice disclaimers.
 */
export function formatProcedureHoverMarkdown(procInfo, detail = null) {
  const code = procInfo.code || detail?.procedure_code || "TTHC";
  const lines = [`**DOS.AI DVCQG Procedure (TTHC)**: \`${code}\``];

  const offlineFixture = !detail ? getCanonicalOfflineProcedure(code) : null;
  const effectiveDetail = detail ?? offlineFixture;

  if (!effectiveDetail) {
    lines.push(
      "",
      "_Run any DOS Law command to store your API key in VS Code SecretStorage for live DVCQG dossier checklists and legal-basis drift alerts._",
      "",
      `_${PROCEDURE_DISCLAIMERS.en}_`,
      `_${PROCEDURE_DISCLAIMERS.vi}_`
    );
    return lines.join("\n");
  }

  if (!detail && offlineFixture) {
    lines.push("", "_Offline canonical #545 DVCQG preview (store API key in SecretStorage for live dossier checklist)._");
  }

  if (effectiveDetail.name) {
    lines.push("", `**Procedure:** ${effectiveDetail.name}`);
  }
  const agency = [effectiveDetail.promulgating_agency_name, effectiveDetail.executing_agencies]
    .filter((v) => typeof v === "string" && v.trim())
    .join(" · ");
  if (agency) {
    lines.push(`- **Agency:** ${agency}`);
  }
  if (effectiveDetail.is_full_process === true) {
    lines.push("- **Online Delivery:** Full-process online (Trực tuyến toàn trình)");
  }

  const legalBases = Array.isArray(effectiveDetail.legal_bases) ? effectiveDetail.legal_bases : [];
  const driftedBases = legalBases.filter(
    (lb) =>
      lb &&
      typeof lb === "object" &&
      (lb.drift_alert === true ||
        Boolean(lb.drift_severity) ||
        lb.is_partially_repealed === true ||
        lb.effectiveness_status === "expired")
  );
  if (effectiveDetail.has_drift_alert === true || driftedBases.length > 0) {
    lines.push("", "⚠️ **LEGAL-BASIS DRIFT ALERT:**");
    for (const lb of driftedBases.slice(0, 5)) {
      const sev = String(lb.drift_severity ?? lb.effectiveness_status ?? "drift").toUpperCase();
      const msg = lb.drift_message ? ` — ${lb.drift_message}` : "";
      lines.push(`- \`[${sev}]\` \`${lb.doc_number || lb.raw_code || "Doc"}\`${msg}`);
    }
  }

  const cases = Array.isArray(effectiveDetail.execution_cases) ? effectiveDetail.execution_cases : [];
  const componentCount = cases.reduce(
    (sum, ec) => sum + (Array.isArray(ec?.profile_components) ? ec.profile_components.length : 0),
    0
  );
  const stepsCount = Array.isArray(effectiveDetail.execution_steps) ? effectiveDetail.execution_steps.length : 0;
  if (componentCount > 0 || stepsCount > 0) {
    lines.push(`- **Dossier & Steps:** ${componentCount} component(s) · ${stepsCount} step(s)`);
  }

  const safeUrl = sanitizeDvcqgSourceUrl(effectiveDetail.source_url);
  if (safeUrl) {
    lines.push(`- **Official Portal:** [dichvucong.gov.vn](${safeUrl})`);
  }

  lines.push("", `_${PROCEDURE_DISCLAIMERS.en}_`, `_${PROCEDURE_DISCLAIMERS.vi}_`);
  return lines.join("\n");
}

/**
 * Audits all Canonical ELI/AKN URIs in a Markdown/plaintext document and publishes VS Code Diagnostics.
 * - Malformed Canonical URIs are always flagged offline as Error.
 * - When a live `client` is provided, valid URIs are checked via `POST /v1/law/effectiveness`.
 */
export async function auditDocumentCitations(
  document,
  diagnosticCollection,
  {
    client = null,
    vscodeApi,
    asOfDate = formatVietnamIsoDate(),
    apiKeyForRedaction = "",
    isStale = () => false,
    onUnauthorized = null,
    enableVerticalDiagnostics = true,
  } = {}
) {
  if (!document || !SUPPORTED_LANGUAGES.includes(document.languageId)) {
    return [];
  }
  const text = document.getText();
  const occurrences = extractCanonicalUris(text);
  const diagnostics = [];

  const effectivenessCache = new Map();
  let liveLookups = 0;
  let liveCircuitBroken = false;
  let skipNoticeEmitted = false;

  for (const occ of occurrences) {
    if (isStale()) {
      return [];
    }
    const range = makeRange(vscodeApi, occ.line, occ.character, occ.endLine, occ.endCharacter);

    if (!occ.valid) {
      const diag = new vscodeApi.Diagnostic(
        range,
        `Invalid Canonical ELI/AKN URI "${occ.raw}": ${occ.error}`,
        vscodeApi.DiagnosticSeverity.Error
      );
      diag.source = DIAGNOSTIC_SOURCE;
      diag.code = "INVALID_CANONICAL_URI";
      diagnostics.push(diag);
      continue;
    }

    if (occ.docType === "vbhn") {
      const diag = new vscodeApi.Diagnostic(
        range,
        `Consolidated VBHN text (${occ.uri}): cite operative statutory enactments alongside VBHN references.`,
        vscodeApi.DiagnosticSeverity.Information
      );
      diag.source = DIAGNOSTIC_SOURCE;
      diag.code = "CONSOLIDATED_VBHN_NOTICE";
      diagnostics.push(diag);
    }

    if (!client) {
      continue;
    }

    if (liveCircuitBroken) {
      if (!skipNoticeEmitted) {
        skipNoticeEmitted = true;
        const diag = new vscodeApi.Diagnostic(
          range,
          "Live citation verification paused after upstream error (fail-closed).",
          vscodeApi.DiagnosticSeverity.Warning
        );
        diag.source = DIAGNOSTIC_SOURCE;
        diag.code = "VERIFICATION_UNAVAILABLE";
        diagnostics.push(diag);
      }
      continue;
    }

    try {
      let result = effectivenessCache.get(occ.uri);
      if (!result) {
        if (liveLookups >= MAX_LIVE_URIS_PER_DOC) {
          if (!skipNoticeEmitted) {
            skipNoticeEmitted = true;
            const diag = new vscodeApi.Diagnostic(
              range,
              `Live citation verification limit (${MAX_LIVE_URIS_PER_DOC} unique URIs/document) reached (fail-closed).`,
              vscodeApi.DiagnosticSeverity.Warning
            );
            diag.source = DIAGNOSTIC_SOURCE;
            diag.code = "VERIFICATION_UNAVAILABLE";
            diagnostics.push(diag);
          }
          continue;
        }
        liveLookups += 1;
        result = await client.checkEffectiveness({
          docUriOrNodeUri: occ.uri,
          asOfDate,
        });
        if (isStale()) {
          return [];
        }
        effectivenessCache.set(occ.uri, result);
      }

      const status = result?.effectiveness_status;
      if (status === "expired") {
        const diag = new vscodeApi.Diagnostic(
          range,
          `Expired legal citation (${occ.uri}) as of ${result.as_of_date}.`,
          vscodeApi.DiagnosticSeverity.Error
        );
        diag.source = DIAGNOSTIC_SOURCE;
        diag.code = "EXPIRED_CITATION";
        diagnostics.push(diag);
      } else if (status === "amended") {
        const diag = new vscodeApi.Diagnostic(
          range,
          `Amended legal provision (${occ.uri}) as of ${result.as_of_date}: review modifying acts.`,
          vscodeApi.DiagnosticSeverity.Warning
        );
        diag.source = DIAGNOSTIC_SOURCE;
        diag.code = "AMENDED_CITATION";
        diagnostics.push(diag);
      } else if (status === "not_yet_effective") {
        const diag = new vscodeApi.Diagnostic(
          range,
          `Legal provision (${occ.uri}) is not yet effective as of ${result.as_of_date}.`,
          vscodeApi.DiagnosticSeverity.Warning
        );
        diag.source = DIAGNOSTIC_SOURCE;
        diag.code = "NOT_YET_EFFECTIVE";
        diagnostics.push(diag);
      } else if (status !== "effective") {
        // Fail closed on unrecognized or missing effectiveness status.
        const diag = new vscodeApi.Diagnostic(
          range,
          `Insufficient evidence to confirm effectiveness of ${occ.uri} (status: ${String(status)}).`,
          vscodeApi.DiagnosticSeverity.Warning
        );
        diag.source = DIAGNOSTIC_SOURCE;
        diag.code = "INSUFFICIENT_EVIDENCE";
        diagnostics.push(diag);
      }
    } catch (err) {
      if (err?.status === 401 && typeof onUnauthorized === "function") {
        await onUnauthorized();
        liveCircuitBroken = true;
      } else if (err?.code === "NETWORK_ERROR" || err?.status === 429 || err?.status >= 500) {
        liveCircuitBroken = true;
      }
      const safeMsg = redactSecrets(err?.message || String(err), [apiKeyForRedaction]);
      const diag = new vscodeApi.Diagnostic(
        range,
        `Could not verify ${occ.uri} (fail-closed): ${safeMsg}`,
        vscodeApi.DiagnosticSeverity.Warning
      );
      diag.source = DIAGNOSTIC_SOURCE;
      diag.code = "VERIFICATION_UNAVAILABLE";
      diagnostics.push(diag);
    }
  }

  // Offline Vietnam compliance diagnostics (superseded statutes, non-URI VBHN, and 4 verticals)
  if (enableVerticalDiagnostics) {
    const complianceFindings = analyzeComplianceDocument(text, {
      asOfDate,
      languageId: document.languageId,
      canonicalUriRanges: occurrences.map((o) => ({
        start: o.start,
        end: o.end,
        uri: o.uri,
      })),
    });
    for (const finding of complianceFindings) {
      if (isStale()) {
        return [];
      }
      const range = makeRange(
        vscodeApi,
        finding.line,
        finding.character,
        finding.endLine,
        finding.endCharacter
      );
      const severity =
        finding.severity === "error"
          ? vscodeApi.DiagnosticSeverity.Error
          : finding.severity === "warning"
            ? vscodeApi.DiagnosticSeverity.Warning
            : vscodeApi.DiagnosticSeverity.Information;
      const diag = new vscodeApi.Diagnostic(range, finding.message, severity);
      diag.source = DIAGNOSTIC_SOURCE;
      diag.code = finding.code;
      diag._vertical = finding.vertical;
      diag._statute = finding.statute;
      diag._docVersion = document.version;
      if (finding.quickFix) {
        const qfStartPos = finding.quickFix.start;
        const qfEndPos = finding.quickFix.end;
        // Convert quickFix offsets to line/col using document text
        let qfRange = range;
        if (
          typeof qfStartPos === "number" &&
          typeof qfEndPos === "number" &&
          (qfStartPos !== finding.start || qfEndPos !== finding.end)
        ) {
          const beforeStart = text.slice(0, qfStartPos).split("\n");
          const beforeEnd = text.slice(0, qfEndPos).split("\n");
          qfRange = makeRange(
            vscodeApi,
            beforeStart.length - 1,
            beforeStart[beforeStart.length - 1].length,
            beforeEnd.length - 1,
            beforeEnd[beforeEnd.length - 1].length
          );
        }
        diag._quickFix = {
          title: finding.quickFix.title,
          replacement: finding.quickFix.replacement,
          range: qfRange,
        };
      }
      diagnostics.push(diag);
    }
  }

  if (isStale()) {
    return [];
  }
  diagnosticCollection.set(document.uri, diagnostics);
  return diagnostics;
}

/**
 * Builds a VS Code CodeActionProvider turning `dos-law` compliance diagnostics with `_quickFix`
 * metadata into actionable Quick Fixes (superseded statute replacement, 5% deposit cap,
 * 400M VND AML / 10M-20M biometric, Art. 27 supplement disclaimer, Decree 252/2026 & 5M VAT).
 */
export function createComplianceCodeActionProvider(vscodeApi, diagnosticCollection) {
  return {
    provideCodeActions(document, range, context = {}) {
      if (!document || !SUPPORTED_LANGUAGES.includes(document.languageId)) {
        return [];
      }
      const candidates =
        Array.isArray(context?.diagnostics) && context.diagnostics.length > 0
          ? context.diagnostics
          : Array.from(diagnosticCollection.get(document.uri) ?? []).filter((d) =>
              !range ? true : rangesOverlap(d.range, range)
            );

      const actions = [];
      for (const diag of candidates) {
        if (diag?.source !== DIAGNOSTIC_SOURCE || !diag?._quickFix) {
          continue;
        }
        if (
          diag._docVersion !== undefined &&
          document.version !== undefined &&
          diag._docVersion !== document.version
        ) {
          continue;
        }
        const qf = diag._quickFix;
        const kind = vscodeApi.CodeActionKind?.QuickFix ?? "quickfix";
        const action =
          typeof vscodeApi.CodeAction === "function"
            ? new vscodeApi.CodeAction(qf.title, kind)
            : { title: qf.title, kind };
        action.diagnostics = [diag];
        action.isPreferred = true;

        if (typeof vscodeApi.WorkspaceEdit === "function") {
          const edit = new vscodeApi.WorkspaceEdit();
          edit.replace(document.uri, qf.range ?? diag.range, qf.replacement);
          action.edit = edit;
        } else {
          action.edit = {
            uri: document.uri,
            range: qf.range ?? diag.range,
            newText: qf.replacement,
          };
        }
        actions.push(action);
      }
      return actions;
    },
  };
}

/**
 * VS Code Extension activation entrypoint.
 *
 * @param {object} context - VS Code ExtensionContext (requires `secrets` and `subscriptions`).
 * @param {object} [vscodeApi] - Optional injected VS Code API object for offline testing.
 * @param {object} [options] - Optional runtime overrides (`fetchImpl`, `timeoutMs`).
 */
export async function activate(context, vscodeApi = null, options = {}) {
  const api = vscodeApi ?? (await import("vscode"));
  const outputChannel = api.window.createOutputChannel("DOS.AI Vietnamese Law");
  const diagnosticCollection = api.languages.createDiagnosticCollection("dos-law-citations");
  const verificationDiagnostics = api.languages.createDiagnosticCollection("dos-law-verification");
  const hoverCache = new Map();
  const auditGenerations = new Map();
  let nextAuditGeneration = 0;
  const changeDebounceTimers = new Map();

  context.subscriptions.push(outputChannel, diagnosticCollection, verificationDiagnostics, {
    dispose() {
      for (const timer of changeDebounceTimers.values()) clearTimeout(timer);
      changeDebounceTimers.clear();
    },
  });

  function logSafe(line, secret = "") {
    outputChannel.appendLine(redactSecrets(line, [secret]));
  }

  function buildClient(apiKey) {
    const baseUrl = getConfiguredBaseUrl(api);
    return createDosLawClient({
      baseUrl,
      apiKey,
      fetchImpl: options.fetchImpl ?? globalThis.fetch,
      timeoutMs: options.timeoutMs,
    });
  }

  async function handleCommandError(commandName, err, apiKey) {
    if (err?.status === 401) {
      hoverCache.clear();
      const cleared = await clearStoredApiKey(context, apiKey);
      const safe = redactSecrets(err?.message || String(err), [apiKey]);
      if (cleared) {
        logSafe(
          `[${commandName}] 401 Unauthorized — cleared stored API key from SecretStorage: ${safe}`,
          apiKey
        );
        api.window.showErrorMessage(
          "DOS Law: API key was rejected (HTTP 401) and cleared from SecretStorage. Run the command again to enter a valid key."
        );
      } else {
        logSafe(
          `[${commandName}] 401 Unauthorized for superseded key — preserved newer SecretStorage key: ${safe}`,
          apiKey
        );
        api.window.showErrorMessage(
          "DOS Law: Previous API key was rejected (HTTP 401); your newer stored API key was preserved. Retry the command."
        );
      }
      return;
    }
    const safe = redactSecrets(err?.message || String(err), [apiKey]);
    logSafe(`[${commandName}] ERROR: ${safe}`, apiKey);
    api.window.showErrorMessage(`DOS Law ${commandName} failed: ${safe}`);
  }

  // Command 1: dosLaw.searchLaws
  const searchLawsCmd = api.commands.registerCommand("dosLaw.searchLaws", async (arg = {}) => {
    let apiKey = "";
    try {
      const query =
        (typeof arg?.query === "string" ? arg.query.trim() : "") ||
        (
          await api.window.showInputBox({
            prompt: "Search Vietnamese legal documents (e.g. hóa đơn điện tử, thuế GTGT)",
            placeHolder: "Enter legal search query...",
          })
        )?.trim();
      if (!query) return null;

      apiKey = await resolveApiKey(context, api, { promptIfMissing: true });
      if (!apiKey) {
        api.window.showWarningMessage("DOS Law: API key is required (stored in VS Code SecretStorage).");
        return null;
      }

      const client = buildClient(apiKey);
      const result = await client.searchLaws({
        query,
        asOfDate: arg?.asOfDate,
        limit: arg?.limit ?? 10,
      });
      const partition = result._partition ?? partitionEvidencePack(result);

      logSafe(`[searchLaws] query="${query}" confidence=${partition.confidence}`, apiKey);

      if (partition.isInsufficientEvidence) {
        const msg =
          "DOS Law: Insufficient evidence returned for this query (fail-closed; no statutory answer synthesized).";
        logSafe(`  WARNING: ${msg}`, apiKey);
        api.window.showWarningMessage(msg);
        return { result, partition };
      }

      logSafe(
        `  Operative items: ${partition.operative.length} | Consolidated VBHN items: ${partition.consolidatedVbhn.length}`,
        apiKey
      );
      for (const item of partition.operative) {
        logSafe(
          `  [OPERATIVE] ${item.doc_number} (${item.node_uri}) [${item.effectiveness_at_date}] - ${item.title ?? item.excerpt?.slice(0, 80) ?? ""}`,
          apiKey
        );
      }
      for (const item of partition.consolidatedVbhn) {
        logSafe(
          `  [CONSOLIDATED VBHN] ${item.doc_number} (${item.node_uri}) [${item.effectiveness_at_date}]`,
          apiKey
        );
      }

      api.window.showInformationMessage(
        `DOS Law: Found ${partition.operative.length} operative and ${partition.consolidatedVbhn.length} VBHN result(s).`
      );
      return { result, partition };
    } catch (err) {
      await handleCommandError("searchLaws", err, apiKey);
      return null;
    }
  });

  // Command 2: dosLaw.searchPrecedents
  const searchPrecedentsCmd = api.commands.registerCommand(
    "dosLaw.searchPrecedents",
    async (arg = {}) => {
      let apiKey = "";
      try {
        apiKey = await resolveApiKey(context, api, { promptIfMissing: true });
        if (!apiKey) {
          api.window.showWarningMessage("DOS Law: API key is required (stored in VS Code SecretStorage).");
          return null;
        }
        const client = buildClient(apiKey);

        if (typeof arg?.slug === "string" && arg.slug.trim()) {
          const detail = await client.getCaseLawPrecedent(arg.slug.trim());
          logSafe(
            `[precedent] ${detail.precedent_number}: ${detail.title} (${detail.status}) — ${detail.source_url}`,
            apiKey
          );
          api.window.showInformationMessage(
            `DOS Law Precedent ${detail.precedent_number}: ${detail.title}`
          );
          return { detail };
        }

        const q =
          (typeof arg?.q === "string" ? arg.q.trim() : "") ||
          (
            await api.window.showInputBox({
              prompt: "Search Supreme People's Court Precedents (Án lệ TANDTC)",
              placeHolder: "e.g. hợp đồng mua bán nhà, thừa kế, lãi suất...",
            })
          )?.trim();
        if (!q) return null;

        const searchResult = await client.searchCaseLawPrecedents({
          q,
          domain: arg?.domain,
          status: arg?.status,
          limit: arg?.limit ?? 10,
        });

        const validItems = searchResult.items.filter((item) =>
          isValidPrecedentSourceUrl(item.source_url)
        );
        const rejectedCount = searchResult.items.length - validItems.length;

        logSafe(
          `[searchPrecedents] q="${q}" total=${searchResult.total} valid=${validItems.length} rejected_urls=${rejectedCount}`,
          apiKey
        );
        for (const item of validItems) {
          logSafe(
            `  ${item.precedent_number} [${item.status}] ${item.title} (${item.source_url})`,
            apiKey
          );
        }

        api.window.showInformationMessage(
          `DOS Law: Found ${validItems.length} verified Supreme Court precedent(s).`
        );
        return { searchResult, validItems, rejectedCount };
      } catch (err) {
        await handleCommandError("searchPrecedents", err, apiKey);
        return null;
      }
    }
  );

  // Command 3: dosLaw.verifySelection
  const verifySelectionCmd = api.commands.registerCommand(
    "dosLaw.verifySelection",
    async (arg = {}) => {
      let apiKey = "";
      try {
        const editor = api.window.activeTextEditor;
        const capturedDoc = editor?.document ?? null;
        const capturedSelection = editor?.selection ?? null;
        const capturedDocVersion = capturedDoc?.version;
        const explicitText = typeof arg?.text === "string" ? arg.text.trim() : "";
        const selectedText =
          explicitText || (capturedDoc && capturedSelection ? capturedDoc.getText(capturedSelection).trim() : "");
        const verifiedFromEditorSelection =
          !explicitText && Boolean(capturedDoc && capturedSelection && !capturedSelection.isEmpty);

        if (!selectedText) {
          api.window.showWarningMessage("DOS Law: Select a legal claim or citation to verify.");
          return null;
        }

        const citedDocNumber =
          (typeof arg?.citedDocNumber === "string" && arg.citedDocNumber.trim()) ||
          extractDocNumberFromText(selectedText) ||
          (
            await api.window.showInputBox({
              prompt: "Enter cited Vietnamese legal document number (e.g. 123/2020/NĐ-CP)",
              placeHolder: "123/2020/NĐ-CP",
            })
          )?.trim();
        if (!citedDocNumber) return null;

        const citedArticle =
          (typeof arg?.citedArticle === "string" && arg.citedArticle.trim()) ||
          extractArticleFromText(selectedText) ||
          undefined;

        apiKey = await resolveApiKey(context, api, { promptIfMissing: true });
        if (!apiKey) {
          api.window.showWarningMessage("DOS Law: API key is required (stored in VS Code SecretStorage).");
          return null;
        }

        const client = buildClient(apiKey);
        const verification = await client.verifyCitation({
          claimText: selectedText,
          citedDocNumber,
          citedArticle,
          asOfDate: arg?.asOfDate,
        });
        const partition =
          verification._partition ?? partitionEvidencePack(verification.evidence_pack);

        logSafe(
          `[verifySelection] doc="${citedDocNumber}" verdict=${verification.verdict} confidence=${partition.confidence}`,
          apiKey
        );

        // Publish verification diagnostic ONLY when verified text came from the active editor selection.
        // Merge per-range so verifying citation B never wipes diagnostics on citation A.
        const isExplicitErrorVerdict =
          verification.verdict === "expired" ||
          verification.verdict === "contradicted" ||
          (verification.verdict === "not_found" &&
            verification.evidence_pack?.confidence !== "insufficient_evidence");
        const isFailClosedInsufficient =
          !isExplicitErrorVerdict &&
          (partition.isInsufficientEvidence || verification.verdict === "insufficient_evidence");

        if (
          verifiedFromEditorSelection &&
          (capturedDocVersion === undefined || capturedDoc.version === capturedDocVersion)
        ) {
          const selectionRange = capturedSelection;
          const previous = Array.from(verificationDiagnostics.get(capturedDoc.uri) ?? []);
          const preserved = previous.filter((d) => !rangesOverlap(d.range, selectionRange));
          let newDiag = null;
          if (isExplicitErrorVerdict) {
            newDiag = new api.Diagnostic(
              selectionRange,
              `Citation "${citedDocNumber}" verdict: ${verification.verdict}.`,
              api.DiagnosticSeverity.Error
            );
            newDiag.source = DIAGNOSTIC_SOURCE;
            newDiag.code = `CITATION_${verification.verdict.toUpperCase()}`;
          } else if (isFailClosedInsufficient) {
            newDiag = new api.Diagnostic(
              selectionRange,
              `Citation verification fail-closed (insufficient_evidence) for ${citedDocNumber}.`,
              api.DiagnosticSeverity.Warning
            );
            newDiag.source = DIAGNOSTIC_SOURCE;
            newDiag.code = "INSUFFICIENT_EVIDENCE";
          } else if (verification.verdict === "partially_supported") {
            newDiag = new api.Diagnostic(
              selectionRange,
              `Citation "${citedDocNumber}" is only partially supported; review operative text.`,
              api.DiagnosticSeverity.Warning
            );
            newDiag.source = DIAGNOSTIC_SOURCE;
            newDiag.code = "CITATION_PARTIALLY_SUPPORTED";
          } else if (verification.verdict !== "supported") {
            // Fail closed on any unknown/unrecognized verdict.
            newDiag = new api.Diagnostic(
              selectionRange,
              `Citation "${citedDocNumber}" returned unrecognized verdict "${String(verification.verdict)}" (fail-closed).`,
              api.DiagnosticSeverity.Warning
            );
            newDiag.source = DIAGNOSTIC_SOURCE;
            newDiag.code = "INSUFFICIENT_EVIDENCE";
          }
          verificationDiagnostics.set(
            capturedDoc.uri,
            newDiag ? [...preserved, newDiag] : preserved
          );
        }

        if (isFailClosedInsufficient) {
          api.window.showWarningMessage(
            `DOS Law: Insufficient evidence to verify citation "${citedDocNumber}" (fail-closed).`
          );
        } else {
          api.window.showInformationMessage(
            `DOS Law Citation Verdict (${citedDocNumber}): ${verification.verdict}`
          );
        }
        return { verification, partition };
      } catch (err) {
        await handleCommandError("verifySelection", err, apiKey);
        return null;
      }
    }
  );

  // Command 4: dosLaw.checkEffectiveness
  const checkEffectivenessCmd = api.commands.registerCommand(
    "dosLaw.checkEffectiveness",
    async (arg = {}) => {
      let apiKey = "";
      try {
        const editor = api.window.activeTextEditor;
        let uriCandidate = typeof arg?.uri === "string" ? arg.uri.trim() : "";
        if (!uriCandidate && editor) {
          const selText = editor.document.getText(editor.selection).trim();
          const uris = extractCanonicalUris(selText);
          if (uris.length > 0) {
            uriCandidate = uris[0].uri;
          }
        }
        if (!uriCandidate) {
          uriCandidate =
            (
              await api.window.showInputBox({
                prompt: "Enter Canonical ELI/AKN URI (e.g. vn/nd/2020/123-nd-cp/art-10)",
                placeHolder: "vn/nd/2020/123-nd-cp",
              })
            )?.trim() ?? "";
        }
        if (!uriCandidate) return null;

        const uriCheck = validateCanonicalUri(uriCandidate);
        if (!uriCheck.valid) {
          api.window.showErrorMessage(`DOS Law: Invalid Canonical URI — ${uriCheck.error}`);
          return null;
        }

        apiKey = await resolveApiKey(context, api, { promptIfMissing: true });
        if (!apiKey) {
          api.window.showWarningMessage("DOS Law: API key is required (stored in VS Code SecretStorage).");
          return null;
        }

        const asOfDate = arg?.asOfDate || formatVietnamIsoDate();
        const client = buildClient(apiKey);
        const result = await client.checkEffectiveness({
          docUriOrNodeUri: uriCheck.uri,
          asOfDate,
        });

        logSafe(
          `[checkEffectiveness] uri=${result.uri} as_of=${result.as_of_date} status=${result.effectiveness_status}`,
          apiKey
        );
        api.window.showInformationMessage(
          `DOS Law (${result.uri} @ ${result.as_of_date}): ${result.effectiveness_status}`
        );
        return result;
      } catch (err) {
        await handleCommandError("checkEffectiveness", err, apiKey);
        return null;
      }
    }
  );

  // Command 5: dosLaw.lookupHsTariff
  const lookupHsTariffCmd = api.commands.registerCommand(
    "dosLaw.lookupHsTariff",
    async (arg = {}) => {
      let apiKey = "";
      try {
        const editor = api.window.activeTextEditor;
        let rawInput =
          (typeof arg?.hsCode === "string" && arg.hsCode.trim()) ||
          (typeof arg?.query === "string" && arg.query.trim()) ||
          "";

        if (!rawInput && editor) {
          const selText = editor.document.getText(editor.selection).trim();
          const detected8 = detectHsCode8(selText);
          if (detected8) {
            rawInput = detected8;
          } else {
            const inlineCodes = extractHsCodes(selText);
            if (inlineCodes.length > 0) {
              rawInput = inlineCodes[0].code;
            } else if (selText.length <= 200) {
              rawInput = selText;
            }
          }
        }

        if (!rawInput) {
          rawInput =
            (
              await api.window.showInputBox({
                prompt: "Enter 8-digit Vietnam HS Code (e.g. 8471.30.20) or product keyword",
                placeHolder: "8471.30.20 or laptop",
              })
            )?.trim() ?? "";
        }
        if (!rawInput) return null;

        apiKey = await resolveApiKey(context, api, { promptIfMissing: true });
        if (!apiKey) {
          api.window.showWarningMessage(
            "DOS Law: API key is required (stored in VS Code SecretStorage)."
          );
          return null;
        }

        const client = buildClient(apiKey);
        const normalizedCode = detectHsCode8(rawInput) ?? normalizeHsCodeInput(rawInput);
        const cifValue = arg?.cifValue ?? arg?.cif_value;
        const asOf = arg?.asOf ?? arg?.as_of;
        const regime = arg?.regime;

        if (cifValue !== undefined && cifValue !== null && cifValue !== "") {
          if (!normalizedCode) {
            api.window.showErrorMessage(
              `DOS Law: Valid HS code required for tariff calculation (got "${rawInput}").`
            );
            return null;
          }
          const calculation = await client.calculateHsTariff({
            hsCode: normalizedCode,
            cifValue,
            currency: arg?.currency,
            exchangeRateVnd: arg?.exchangeRateVnd ?? arg?.exchange_rate_vnd,
            regime,
            vatRatePct: arg?.vatRatePct ?? arg?.vat_rate_pct,
            sctRatePct: arg?.sctRatePct ?? arg?.sct_rate_pct,
            asOf,
          });
          logSafe(
            `[lookupHsTariff:calculate] hs=${calculation.code_formatted ?? calculation.hs_code} regime=${calculation.regime} total_tax_vnd=${calculation.total_tax_vnd} landed_cost_vnd=${calculation.landed_cost_vnd}`,
            apiKey
          );
          logSafe(`  ${HS_TARIFF_DISCLAIMERS.en}`, apiKey);
          logSafe(`  ${HS_TARIFF_DISCLAIMERS.vi}`, apiKey);
          api.window.showInformationMessage(
            `DOS Law HS ${calculation.code_formatted ?? calculation.hs_code} (${calculation.regime}): Total tax ${calculation.total_tax_vnd} VND`
          );
          return { mode: "calculate", calculation, disclaimers: HS_TARIFF_DISCLAIMERS };
        }

        if (normalizedCode) {
          const detail = await client.getHsCodeDetail(normalizedCode, { regime, asOf });
          const mfnText =
            typeof detail.mfn_rate_pct === "number"
              ? `${detail.mfn_rate_pct}%`
              : detail.mfn_rate_text ?? "N/A";
          let bestFtaText = "N/A";
          if (detail.best_preferential_rate?.regime) {
            const r = detail.best_preferential_rate;
            const rVal = typeof r.rate_pct === "number" ? `${r.rate_pct}%` : r.rate_text ?? "N/A";
            bestFtaText = `${r.regime} ${rVal}${r.co_form ? ` (C/O: ${r.co_form})` : ""}`;
          } else if (detail.best_fta_regime) {
            const rVal =
              typeof detail.best_fta_rate_pct === "number"
                ? `${detail.best_fta_rate_pct}%`
                : detail.best_fta_rate_text ?? "N/A";
            bestFtaText = `${detail.best_fta_regime} ${rVal}${detail.best_fta_co_form ? ` (C/O: ${detail.best_fta_co_form})` : ""}`;
          }
          const rates = Array.isArray(detail.rates) ? detail.rates : [];
          logSafe(
            `[lookupHsTariff:detail] hs=${detail.code_formatted ?? detail.code} desc="${detail.description_vi ?? ""}" MFN=${mfnText} BestFTA=${bestFtaText} rates=${rates.length}`,
            apiKey
          );
          for (const rate of rates) {
            const val =
              typeof rate.rate_pct === "number" ? `${rate.rate_pct}%` : rate.rate_text ?? "N/A";
            const quotaParts = [];
            if (typeof rate.in_quota_rate_pct === "number") {
              quotaParts.push(`in-quota ${rate.in_quota_rate_pct}%`);
            }
            if (typeof rate.out_quota_rate_pct === "number") {
              quotaParts.push(`out-quota ${rate.out_quota_rate_pct}%`);
            }
            const quota = quotaParts.length > 0 ? ` [${quotaParts.join(" / ")}]` : "";
            const co = rate.co_form ? ` (C/O: ${rate.co_form})` : "";
            const notes = typeof rate.notes === "string" && rate.notes.trim() ? ` — ${rate.notes.trim()}` : "";
            logSafe(`  [${rate.regime}] ${val}${quota}${co}${notes}`, apiKey);
          }
          logSafe(`  ${HS_TARIFF_DISCLAIMERS.en}`, apiKey);
          logSafe(`  ${HS_TARIFF_DISCLAIMERS.vi}`, apiKey);
          api.window.showInformationMessage(
            `DOS Law HS ${detail.code_formatted ?? detail.code}: ${detail.description_vi ?? "Loaded"} | MFN: ${mfnText} | Best FTA: ${bestFtaText}`
          );
          return { mode: "detail", detail, disclaimers: HS_TARIFF_DISCLAIMERS };
        }

        const searchResult = await client.searchHsCodes({
          q: rawInput,
          chapter: arg?.chapter,
          level: arg?.level,
          regime,
          asOf,
          limit: arg?.limit ?? 10,
        });
        const items = Array.isArray(searchResult?.items) ? searchResult.items : [];
        logSafe(`[lookupHsTariff:search] q="${rawInput}" matches=${items.length}`, apiKey);
        for (const item of items) {
          const itemMfn =
            typeof item.mfn_rate_pct === "number"
              ? `${item.mfn_rate_pct}%`
              : item.mfn_rate_text ?? "N/A";
          const itemFta = item.best_fta_regime
            ? `${item.best_fta_regime} ${typeof item.best_fta_rate_pct === "number" ? `${item.best_fta_rate_pct}%` : item.best_fta_rate_text ?? "N/A"}`
            : "N/A";
          logSafe(
            `  ${item.code_formatted ?? item.code} — ${item.description_vi ?? item.description_en ?? ""} (MFN: ${itemMfn}, Best FTA: ${itemFta})`,
            apiKey
          );
        }
        logSafe(`  ${HS_TARIFF_DISCLAIMERS.en}`, apiKey);
        logSafe(`  ${HS_TARIFF_DISCLAIMERS.vi}`, apiKey);
        api.window.showInformationMessage(
          `DOS Law HS Search: Found ${items.length} matching HS code(s).`
        );
        return { mode: "search", searchResult, disclaimers: HS_TARIFF_DISCLAIMERS };
      } catch (err) {
        await handleCommandError("lookupHsTariff", err, apiKey);
        return null;
      }
    }
  );

  // Command 6: dosLaw.lookupProcedure
  const lookupProcedureCmd = api.commands.registerCommand(
    "dosLaw.lookupProcedure",
    async (arg = {}) => {
      let apiKey = "";
      try {
        const editor = api.window.activeTextEditor;
        let rawInput =
          (typeof arg?.codeOrSlug === "string" && arg.codeOrSlug.trim()) ||
          (typeof arg?.procedureCode === "string" && arg.procedureCode.trim()) ||
          (typeof arg?.query === "string" && arg.query.trim()) ||
          "";

        if (!rawInput && editor) {
          const selText = editor.document.getText(editor.selection).trim();
          const detectedCode = detectProcedureCode(selText);
          if (detectedCode) {
            rawInput = detectedCode;
          } else if (isProcedureSlug(selText.toLowerCase())) {
            rawInput = selText.toLowerCase();
          } else {
            const inlineCodes = extractProcedureCodes(selText);
            if (inlineCodes.length > 0) {
              rawInput = inlineCodes[0].code;
            } else if (selText.length <= 200) {
              rawInput = selText;
            }
          }
        }

        if (!rawInput) {
          rawInput =
            (
              await api.window.showInputBox({
                prompt: "Enter DVCQG Procedure Code (e.g. 2.002043, 1.001193, 1.004602) or TTHC keyword",
                placeHolder: "2.002043 or đăng ký thành lập công ty cổ phần",
              })
            )?.trim() ?? "";
        }
        if (!rawInput) return null;

        apiKey = await resolveApiKey(context, api, { promptIfMissing: true });
        if (!apiKey) {
          api.window.showWarningMessage(
            "DOS Law: API key is required (stored in VS Code SecretStorage)."
          );
          return null;
        }

        const client = buildClient(apiKey);
        const asOfDate = arg?.asOfDate ?? arg?.as_of_date;
        const detectedCode = detectProcedureCode(rawInput);
        const lowerInput = rawInput.toLowerCase();
        const detailTarget =
          detectedCode ??
          (isProcedureSlug(lowerInput) ? lowerInput : null) ??
          (typeof arg?.codeOrSlug === "string" && isValidProcedureCodeOrSlug(arg.codeOrSlug)
            ? arg.codeOrSlug.trim()
            : null);

        if (detailTarget) {
          const detail = await client.getProcedureDetail(detailTarget, { asOfDate });
          const legalBases = Array.isArray(detail.legal_bases) ? detail.legal_bases : [];
          const driftedBases = legalBases.filter(
            (lb) =>
              lb &&
              typeof lb === "object" &&
              (lb.drift_alert === true ||
                Boolean(lb.drift_severity) ||
                lb.is_partially_repealed === true ||
                lb.effectiveness_status === "expired")
          );
          const hasDriftAlert = detail.has_drift_alert === true || driftedBases.length > 0;
          const verifiedUrl = sanitizeDvcqgSourceUrl(detail.source_url);

          logSafe(
            `[lookupProcedure:detail] code=${detail.procedure_code} name="${detail.name ?? ""}" drift=${hasDriftAlert} bases=${legalBases.length}${verifiedUrl ? ` url=${verifiedUrl}` : " url=[BLOCKED_NON_DVCQG]"}`,
            apiKey
          );
          for (const lb of driftedBases) {
            logSafe(
              `  [DRIFT:${String(lb.drift_severity ?? lb.effectiveness_status ?? "alert").toUpperCase()}] ${lb.doc_number ?? lb.raw_code ?? "Doc"} — ${lb.drift_message ?? lb.title ?? ""}`,
              apiKey
            );
          }
          logSafe(`  ${PROCEDURE_DISCLAIMERS.en}`, apiKey);
          logSafe(`  ${PROCEDURE_DISCLAIMERS.vi}`, apiKey);

          if (hasDriftAlert) {
            api.window.showWarningMessage(
              `DOS Law TTHC ${detail.procedure_code}: ${detail.name ?? "Loaded"} — LEGAL-BASIS DRIFT ALERT (${driftedBases.length} affected basis)`
            );
          } else {
            api.window.showInformationMessage(
              `DOS Law TTHC ${detail.procedure_code}: ${detail.name ?? "Loaded"}`
            );
          }
          return {
            mode: "detail",
            detail,
            hasDriftAlert,
            driftedBases,
            verifiedUrl,
            disclaimers: PROCEDURE_DISCLAIMERS,
          };
        }

        const searchResult = await client.searchProcedures({
          q: rawInput,
          level: arg?.level,
          agencyCode: arg?.agencyCode ?? arg?.agency_code,
          category: arg?.category,
          fullProcess: arg?.fullProcess ?? arg?.full_process,
          page: arg?.page,
          pageSize: arg?.pageSize ?? arg?.page_size ?? 10,
        });
        const items = Array.isArray(searchResult?.items) ? searchResult.items : [];
        const validUrlItems = items.filter((item) => isValidDvcqgSourceUrl(item.source_url));
        const rejectedUrlCount = items.length - validUrlItems.length;

        logSafe(
          `[lookupProcedure:search] q="${rawInput}" matches=${items.length} valid_dvcqg_urls=${validUrlItems.length} rejected_urls=${rejectedUrlCount}`,
          apiKey
        );
        for (const item of items) {
          const safeUrl = sanitizeDvcqgSourceUrl(item.source_url);
          const driftFlag = item.has_drift_alert ? " [DRIFT ALERT]" : "";
          logSafe(
            `  ${item.procedure_code} — ${item.name ?? ""}${driftFlag}${safeUrl ? ` (${safeUrl})` : ""}`,
            apiKey
          );
        }
        logSafe(`  ${PROCEDURE_DISCLAIMERS.en}`, apiKey);
        logSafe(`  ${PROCEDURE_DISCLAIMERS.vi}`, apiKey);
        api.window.showInformationMessage(
          `DOS Law TTHC Search: Found ${items.length} matching procedure(s).`
        );
        return {
          mode: "search",
          searchResult,
          validUrlItems,
          rejectedUrlCount,
          disclaimers: PROCEDURE_DISCLAIMERS,
        };
      } catch (err) {
        await handleCommandError("lookupProcedure", err, apiKey);
        return null;
      }
    }
  );

  // Runtime helper command 7: dosLaw.configureMcp (VS Code / Cursor / Windsurf MCP 2025-03-26 config helper)
  const configureMcpCmd = api.commands.registerCommand(
    "dosLaw.configureMcp",
    async (arg = {}) => {
      try {
        let rawTarget;
        if (typeof arg?.target === "string" && arg.target.trim()) {
          rawTarget = arg.target.trim().toLowerCase();
        } else {
          const entered = await api.window.showInputBox({
            prompt: "Select IDE MCP config target (vscode, cursor, or windsurf)",
            placeHolder: "vscode",
          });
          if (entered === undefined) {
            return null;
          }
          rawTarget = entered.trim().toLowerCase() || "vscode";
        }
        const mcpUrl = arg?.mcpUrl ? validateMcpUrl(arg.mcpUrl) : getConfiguredMcpUrl(api);
        let config;
        if (rawTarget === "vscode") {
          config = buildVsCodeMcpConfig({ mcpUrl });
        } else if (rawTarget === "cursor") {
          config = buildCursorMcpConfig({ mcpUrl });
        } else if (rawTarget === "windsurf") {
          config = buildWindsurfMcpConfig({ mcpUrl });
        } else {
          api.window.showErrorMessage(
            `DOS Law: Unsupported MCP target "${rawTarget}" (expected vscode, cursor, or windsurf).`
          );
          return null;
        }
        const validation = validateIdeMcpConfig(config, rawTarget);
        if (!validation.valid) {
          api.window.showErrorMessage(
            `DOS Law: MCP config validation failed: ${validation.errors.join("; ")}`
          );
          return null;
        }
        logSafe(
          `[configureMcp] target=${rawTarget} url=${mcpUrl} protocol=${MCP_PROTOCOL_VERSION} tools=${CANONICAL_MCP_TOOLS.length}`
        );
        logSafe(JSON.stringify(config, null, 2));
        api.window.showInformationMessage(
          `DOS Law: Generated ${rawTarget} MCP ${MCP_PROTOCOL_VERSION} config (${CANONICAL_MCP_TOOLS.length} tools) for ${mcpUrl}.`
        );
        return {
          target: rawTarget,
          mcpUrl,
          protocolVersion: MCP_PROTOCOL_VERSION,
          config,
          validation,
          tools: CANONICAL_MCP_TOOLS,
          disclaimers: BILINGUAL_DISCLAIMER,
        };
      } catch (err) {
        await handleCommandError("configureMcp", err, "");
        return null;
      }
    }
  );

  // Runtime helper command 8: dosLaw.invokeMcpTool (all 22 canonical MCP 2025-03-26 tools)
  const invokeMcpToolCmd = api.commands.registerCommand(
    "dosLaw.invokeMcpTool",
    async (arg = {}) => {
      let apiKey = "";
      try {
        const toolName =
          (typeof arg?.toolName === "string" && arg.toolName.trim()) ||
          (typeof arg?.name === "string" && arg.name.trim()) ||
          (
            await api.window.showInputBox({
              prompt: "Enter canonical DOS Legal MCP tool name (22 tools, e.g. search_laws, get_procedure)",
              placeHolder: "search_laws",
            })
          )?.trim() ||
          "";
        if (!toolName) return null;

        apiKey = await resolveApiKey(context, api, { promptIfMissing: true });
        if (!apiKey) {
          api.window.showWarningMessage(
            "DOS Law: API key is required (stored in VS Code SecretStorage)."
          );
          return null;
        }

        const mcpUrl = arg?.mcpUrl ? validateMcpUrl(arg.mcpUrl) : getConfiguredMcpUrl(api);
        const mcpClient = createDosMcpClient({
          mcpUrl,
          apiKey,
          fetchImpl: options.fetchImpl ?? globalThis.fetch,
          timeoutMs: options.timeoutMs,
        });

        await mcpClient.initialize();
        const result = await mcpClient.callTool(toolName, arg?.arguments ?? {});
        if (result?.isError === true) {
          const rawErrText = Array.isArray(result?.content)
            ? result.content
                .map((c) => (typeof c?.text === "string" ? c.text : ""))
                .filter(Boolean)
                .join(" ")
            : "MCP tool execution returned isError=true";
          const safeErr = redactSecrets(rawErrText || "MCP tool execution failed", [apiKey]);
          logSafe(`[invokeMcpTool] tool=${toolName} url=${mcpUrl} ok=false: ${safeErr}`, apiKey);
          api.window.showErrorMessage(`DOS Law MCP (${toolName}) failed: ${safeErr}`);
          return {
            ok: false,
            isError: true,
            toolName,
            mcpUrl,
            protocolVersion: MCP_PROTOCOL_VERSION,
            error: safeErr,
            result,
            disclaimers: BILINGUAL_DISCLAIMER,
          };
        }
        logSafe(`[invokeMcpTool] tool=${toolName} url=${mcpUrl} ok=true`, apiKey);
        api.window.showInformationMessage(`DOS Law MCP (${toolName}): completed.`);
        return {
          ok: true,
          isError: false,
          toolName,
          mcpUrl,
          protocolVersion: MCP_PROTOCOL_VERSION,
          result,
          disclaimers: BILINGUAL_DISCLAIMER,
        };
      } catch (err) {
        await handleCommandError("invokeMcpTool", err, apiKey);
        return null;
      }
    }
  );

  // Runtime helper command 9: dosLaw.auditVerticalCompliance (offline + optional live 4-vertical audit)
  const auditVerticalComplianceCmd = api.commands.registerCommand(
    "dosLaw.auditVerticalCompliance",
    async (arg = {}) => {
      try {
        const doc = arg?.document ?? api.window.activeTextEditor?.document ?? null;
        if (!doc) {
          api.window.showWarningMessage("DOS Law: Open a Markdown, plaintext, or code/policy file to audit.");
          return null;
        }
        if (!SUPPORTED_LANGUAGES.includes(doc.languageId)) {
          api.window.showWarningMessage(
            `DOS Law: Unsupported language "${String(doc.languageId ?? "")}" for compliance audit (supported: ${SUPPORTED_LANGUAGES.join(", ")}).`
          );
          return null;
        }
        const rawAsOf = arg?.asOfDate ?? arg?.as_of_date;
        const asOfDate =
          rawAsOf !== undefined && rawAsOf !== null && rawAsOf !== ""
            ? String(rawAsOf).trim()
            : formatVietnamIsoDate();
        if (!isValidIsoDate(asOfDate)) {
          api.window.showErrorMessage(
            `DOS Law: Invalid asOfDate "${asOfDate}" (expected YYYY-MM-DD).`
          );
          return null;
        }
        const outcome = await auditDocument(doc, {
          asOfDate,
          forceVerticalDiagnostics: true,
          returnStatus: true,
        });
        if (outcome.stale) {
          logSafe(`[auditVerticalCompliance] uri=${String(doc.uri)} as_of=${asOfDate} status=stale`);
          api.window.showWarningMessage(
            "DOS Law Compliance Audit was superseded by a newer document edit (incomplete)."
          );
          return {
            uri: doc.uri,
            asOfDate,
            stale: true,
            diagnostics: [],
            byCode: {},
            disclaimers: BILINGUAL_DISCLAIMER,
          };
        }
        const diagnostics = outcome.diagnostics;
        const byCode = {};
        for (const d of diagnostics) {
          byCode[d.code] = (byCode[d.code] ?? 0) + 1;
        }
        logSafe(
          `[auditVerticalCompliance] uri=${String(doc.uri)} as_of=${asOfDate} findings=${diagnostics.length}`
        );
        logSafe(`  ${BILINGUAL_DISCLAIMER.en}`);
        logSafe(`  ${BILINGUAL_DISCLAIMER.vi}`);
        api.window.showInformationMessage(
          `DOS Law Compliance Audit: ${diagnostics.length} finding(s) as of ${asOfDate}.`
        );
        return {
          uri: doc.uri,
          asOfDate,
          stale: false,
          diagnostics,
          byCode,
          disclaimers: BILINGUAL_DISCLAIMER,
        };
      } catch (err) {
        await handleCommandError("auditVerticalCompliance", err, "");
        return null;
      }
    }
  );

  context.subscriptions.push(
    searchLawsCmd,
    searchPrecedentsCmd,
    verifySelectionCmd,
    checkEffectivenessCmd,
    lookupHsTariffCmd,
    lookupProcedureCmd,
    configureMcpCmd,
    invokeMcpToolCmd,
    auditVerticalComplianceCmd
  );

  // Canonical ELI/AKN URI & 8-digit Vietnam HS Code HoverProvider
  const hoverProvider = {
    async provideHover(document, position) {
      if (!document || !SUPPORTED_LANGUAGES.includes(document.languageId)) {
        return null;
      }
      const lineText = document.lineAt(position.line).text;
      const occurrences = extractCanonicalUris(lineText);
      const hit = occurrences.find(
        (occ) => position.character >= occ.character && position.character <= occ.endCharacter
      );

      if (!hit) {
        // Fallback: check for 8-digit Vietnam HS Code at cursor position
        const hsMatches = extractHsCodes(lineText);
        const hsHit = hsMatches.find(
          (occ) => position.character >= occ.character && position.character <= occ.endCharacter
        );
        if (!hsHit) {
          // Fallback: check for DVCQG Administrative Procedure Code (TTHC) at cursor position
          const procMatches = extractProcedureCodes(lineText);
          const procHit = procMatches.find(
            (occ) => position.character >= occ.character && position.character <= occ.endCharacter
          );
          if (!procHit) {
            // Fallback: check for superseded Vietnamese statute document numbers at cursor position
            const asOfDate = formatVietnamIsoDate();
            for (const rule of SUPERSEDED_STATUTE_RULES) {
              if (asOfDate < rule.expiredOn) continue;
              const re = new RegExp(rule.pattern.source, "gi");
              let m;
              while ((m = re.exec(lineText)) !== null) {
                const startChar = m.index;
                const endChar = startChar + m[0].length;
                if (position.character >= startChar && position.character <= endChar) {
                  const statRange = makeRange(api, position.line, startChar, position.line, endChar);
                  const md = new api.MarkdownString(
                    formatStatuteHoverMarkdown(m[0], rule, asOfDate)
                  );
                  return new api.Hover(md, statRange);
                }
              }
            }
            // Fallback: check for current operative 2026-07-01 Tax & E-Commerce statutes
            for (const entry of OPERATIVE_2026_TAX_ECOMMERCE_STATUTES) {
              if (asOfDate < entry.effectiveFrom) continue;
              const re = new RegExp(entry.pattern.source, "gi");
              let m;
              while ((m = re.exec(lineText)) !== null) {
                const startChar = m.index;
                const endChar = startChar + m[0].length;
                if (position.character >= startChar && position.character <= endChar) {
                  const statRange = makeRange(api, position.line, startChar, position.line, endChar);
                  const md = new api.MarkdownString(
                    formatOperativeStatuteHoverMarkdown(m[0], entry, asOfDate)
                  );
                  return new api.Hover(md, statRange);
                }
              }
            }
            return null;
          }
          const procRange = makeRange(
            api,
            position.line,
            procHit.character,
            position.line,
            procHit.endCharacter
          );
          const apiKey = await resolveApiKey(context, api, { promptIfMissing: false });
          if (!apiKey) {
            const md = new api.MarkdownString(formatProcedureHoverMarkdown(procHit, null));
            return new api.Hover(md, procRange);
          }
          let client;
          try {
            client = buildClient(apiKey);
          } catch (err) {
            const safe = redactSecrets(err?.message || String(err), [apiKey]);
            const md = new api.MarkdownString(
              `${formatProcedureHoverMarkdown(procHit, null)}\n\n⚠️ Live TTHC lookup unavailable: ${safe}`
            );
            return new api.Hover(md, procRange);
          }
          const asOfDate = formatVietnamIsoDate();
          const cacheKey = `proc|${client.baseUrl}|${procHit.code}@${asOfDate}`;
          let detail = hoverCache.get(cacheKey);
          if (!detail) {
            try {
              detail = await client.getProcedureDetail(procHit.code, { asOfDate });
              if (hoverCache.size >= MAX_HOVER_CACHE_ENTRIES) {
                const firstKey = hoverCache.keys().next().value;
                hoverCache.delete(firstKey);
              }
              hoverCache.set(cacheKey, detail);
            } catch (err) {
              if (err?.status === 401) {
                hoverCache.clear();
                await clearStoredApiKey(context, apiKey);
              }
              const safe = redactSecrets(err?.message || String(err), [apiKey]);
              const md = new api.MarkdownString(
                `${formatProcedureHoverMarkdown(procHit, null)}\n\n⚠️ Live TTHC lookup failed: ${safe}`
              );
              return new api.Hover(md, procRange);
            }
          }
          const md = new api.MarkdownString(formatProcedureHoverMarkdown(procHit, detail));
          return new api.Hover(md, procRange);
        }
        const hsRange = makeRange(
          api,
          position.line,
          hsHit.character,
          position.line,
          hsHit.endCharacter
        );
        const apiKey = await resolveApiKey(context, api, { promptIfMissing: false });
        if (!apiKey) {
          const md = new api.MarkdownString(formatHsHoverMarkdown(hsHit, null));
          return new api.Hover(md, hsRange);
        }
        let client;
        try {
          client = buildClient(apiKey);
        } catch (err) {
          const safe = redactSecrets(err?.message || String(err), [apiKey]);
          const md = new api.MarkdownString(
            `${formatHsHoverMarkdown(hsHit, null)}\n\n⚠️ Live HS lookup unavailable: ${safe}`
          );
          return new api.Hover(md, hsRange);
        }
        const asOf = formatVietnamIsoDate();
        const cacheKey = `hs|${client.baseUrl}|${hsHit.code}@${asOf}`;
        let detail = hoverCache.get(cacheKey);
        if (!detail) {
          try {
            detail = await client.getHsCodeDetail(hsHit.code, { asOf });
            if (hoverCache.size >= MAX_HOVER_CACHE_ENTRIES) {
              const firstKey = hoverCache.keys().next().value;
              hoverCache.delete(firstKey);
            }
            hoverCache.set(cacheKey, detail);
          } catch (err) {
            if (err?.status === 401) {
              hoverCache.clear();
              await clearStoredApiKey(context, apiKey);
            }
            const safe = redactSecrets(err?.message || String(err), [apiKey]);
            const md = new api.MarkdownString(
              `${formatHsHoverMarkdown(hsHit, null)}\n\n⚠️ Live HS lookup failed: ${safe}`
            );
            return new api.Hover(md, hsRange);
          }
        }
        const md = new api.MarkdownString(formatHsHoverMarkdown(hsHit, detail));
        return new api.Hover(md, hsRange);
      }

      const range = makeRange(api, position.line, hit.character, position.line, hit.endCharacter);
      if (!hit.valid) {
        const md = new api.MarkdownString(formatHoverMarkdown(hit, null));
        return new api.Hover(md, range);
      }

      const apiKey = await resolveApiKey(context, api, { promptIfMissing: false });
      if (!apiKey) {
        const md = new api.MarkdownString(formatHoverMarkdown(hit, null));
        return new api.Hover(md, range);
      }

      const asOfDate = formatVietnamIsoDate();
      let client;
      try {
        client = buildClient(apiKey);
      } catch (err) {
        const safe = redactSecrets(err?.message || String(err), [apiKey]);
        const md = new api.MarkdownString(
          `${formatHoverMarkdown(hit, null)}\n\n⚠️ Live lookup unavailable: ${safe}`
        );
        return new api.Hover(md, range);
      }

      const cacheKey = `${client.baseUrl}|${hit.uri}@${asOfDate}`;
      let effectiveness = hoverCache.get(cacheKey);
      if (!effectiveness) {
        try {
          effectiveness = await client.checkEffectiveness({
            docUriOrNodeUri: hit.uri,
            asOfDate,
          });
          if (hoverCache.size >= MAX_HOVER_CACHE_ENTRIES) {
            const firstKey = hoverCache.keys().next().value;
            hoverCache.delete(firstKey);
          }
          hoverCache.set(cacheKey, effectiveness);
        } catch (err) {
          if (err?.status === 401) {
            hoverCache.clear();
            await clearStoredApiKey(context, apiKey);
          }
          const safe = redactSecrets(err?.message || String(err), [apiKey]);
          const md = new api.MarkdownString(
            `${formatHoverMarkdown(hit, null)}\n\n⚠️ Live lookup failed: ${safe}`
          );
          return new api.Hover(md, range);
        }
      }

      const md = new api.MarkdownString(formatHoverMarkdown(hit, effectiveness));
      return new api.Hover(md, range);
    },
  };

  const hoverDisposable = api.languages.registerHoverProvider(
    SUPPORTED_LANGUAGES.map((language) => ({ language })),
    hoverProvider
  );
  context.subscriptions.push(hoverDisposable);

  const codeActionProvider = createComplianceCodeActionProvider(api, diagnosticCollection);
  if (typeof api.languages.registerCodeActionsProvider === "function") {
    const codeActionDisposable = api.languages.registerCodeActionsProvider(
      SUPPORTED_LANGUAGES.map((language) => ({ language })),
      codeActionProvider,
      {
        providedCodeActionKinds: [api.CodeActionKind?.QuickFix ?? "quickfix"],
      }
    );
    context.subscriptions.push(codeActionDisposable);
  }

  async function auditDocument(
    document,
    { asOfDate = formatVietnamIsoDate(), forceVerticalDiagnostics = false, returnStatus = false } = {}
  ) {
    if (!document || !SUPPORTED_LANGUAGES.includes(document.languageId)) {
      return returnStatus ? { stale: false, diagnostics: [] } : [];
    }
    const uriKey = String(document.uri);
    const pendingTimer = changeDebounceTimers.get(uriKey);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      changeDebounceTimers.delete(uriKey);
    }
    const gen = ++nextAuditGeneration;
    auditGenerations.set(uriKey, gen);
    const isStale = () => auditGenerations.get(uriKey) !== gen;

    const apiKey = await resolveApiKey(context, api, { promptIfMissing: false });
    let client = null;
    if (apiKey) {
      try {
        client = buildClient(apiKey);
      } catch (err) {
        logSafe(`[auditDocument] Live lookup skipped (falling back to offline): ${err?.message ?? err}`, apiKey);
        client = null;
      }
    }
    const diagnostics = await auditDocumentCitations(document, diagnosticCollection, {
      client,
      vscodeApi: api,
      asOfDate,
      apiKeyForRedaction: apiKey,
      isStale,
      enableVerticalDiagnostics:
        forceVerticalDiagnostics || getVerticalDiagnosticsEnabled(api, document.uri),
      onUnauthorized: async () => {
        hoverCache.clear();
        await clearStoredApiKey(context, apiKey);
      },
    });
    if (returnStatus) {
      return { stale: isStale(), diagnostics: isStale() ? [] : diagnostics };
    }
    return diagnostics;
  }

  function triggerBackgroundAudit(doc) {
    auditDocument(doc).catch((err) => {
      logSafe(`[auditDocument] ERROR: ${err?.message ?? err}`);
    });
  }

  // Document lifecycle hooks for Markdown/Contract citation diagnostics
  if (typeof api.workspace.onDidOpenTextDocument === "function") {
    context.subscriptions.push(
      api.workspace.onDidOpenTextDocument((doc) => {
        triggerBackgroundAudit(doc);
      })
    );
  }
  if (typeof api.workspace.onDidSaveTextDocument === "function") {
    context.subscriptions.push(
      api.workspace.onDidSaveTextDocument((doc) => {
        triggerBackgroundAudit(doc);
      })
    );
  }
  if (typeof api.workspace.onDidChangeTextDocument === "function") {
    context.subscriptions.push(
      api.workspace.onDidChangeTextDocument((event) => {
        if (event?.contentChanges?.length === 0) {
          return;
        }
        if (event?.document?.uri) {
          const uriKey = String(event.document.uri);
          const changeGen = ++nextAuditGeneration;
          auditGenerations.set(uriKey, changeGen);
          diagnosticCollection.delete(event.document.uri);
          verificationDiagnostics.delete(event.document.uri);
          const existingTimer = changeDebounceTimers.get(uriKey);
          if (existingTimer) clearTimeout(existingTimer);
          const doc = event.document;
          const timer = setTimeout(() => {
            changeDebounceTimers.delete(uriKey);
            if (auditGenerations.get(uriKey) !== changeGen) {
              return;
            }
            auditDocumentCitations(doc, diagnosticCollection, {
              client: null,
              vscodeApi: api,
              asOfDate: formatVietnamIsoDate(),
              isStale: () => auditGenerations.get(uriKey) !== changeGen,
              enableVerticalDiagnostics: getVerticalDiagnosticsEnabled(api, doc.uri),
            }).catch((err) => {
              logSafe(`[auditDocument:change] ERROR: ${err?.message ?? err}`);
            });
          }, 150);
          timer.unref?.();
          changeDebounceTimers.set(uriKey, timer);
        }
      })
    );
  }
  if (typeof api.workspace.onDidCloseTextDocument === "function") {
    context.subscriptions.push(
      api.workspace.onDidCloseTextDocument((doc) => {
        const uriKey = String(doc.uri);
        const existingTimer = changeDebounceTimers.get(uriKey);
        if (existingTimer) {
          clearTimeout(existingTimer);
          changeDebounceTimers.delete(uriKey);
        }
        auditGenerations.delete(uriKey);
        diagnosticCollection.delete(doc.uri);
        verificationDiagnostics.delete(doc.uri);
      })
    );
  }

  // Audit already-open Markdown/plaintext documents upon activation
  if (Array.isArray(api.workspace.textDocuments)) {
    for (const doc of api.workspace.textDocuments) {
      triggerBackgroundAudit(doc);
    }
  }

  return {
    outputChannel,
    diagnosticCollection,
    verificationDiagnostics,
    hoverProvider,
    codeActionProvider,
    auditDocument,
  };
}

export function deactivate() {
  // All resources are disposed automatically via context.subscriptions.
}
