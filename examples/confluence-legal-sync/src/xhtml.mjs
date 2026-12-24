/**
 * Safe Confluence Storage Format XHTML renderer and deterministic `Sync Hash` helper.
 *
 * Security invariants:
 * - Strictly XML-escapes every dynamic field (titles, URIs, owners, drift summaries,
 *   tariff notes, and href attributes) so untrusted strings can never inject raw HTML,
 *   scripts, event handlers, or Confluence macro breakouts.
 * - Sanitizes all outbound hrefs against strict HTTPS allowlists (`https://dichvucong.gov.vn/`,
 *   `https://luat.app/`, `*.gov.vn`, `vbpl.vn`, `quochoi.vn`, `https://api.dos.ai`).
 * - Computes SHA-256 `Sync Hash` strictly excluding volatile query metadata (`asOfDate`)
 *   so consecutive-date runs with unchanged legal state skip redundant `PUT /pages/{id}` calls.
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import {
  BILINGUAL_DISCLAIMER,
  sanitizeDvcqgUrl,
  sanitizeLuatAppUrl,
  sanitizeOfficialLegalUrl,
} from "./security.mjs";

export const SYNC_HASH_MARKER_PREFIX = "dos-law-sync-hash:";
const SYNC_HASH_MARKER_GLOBAL_RE = /dos-law-sync-hash:([a-f0-9]{64})/gi;
const ILLEGAL_XML_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export const STATUS_LOZENGE_MAP = Object.freeze({
  effective: Object.freeze({ title: "Active", colour: "Green" }),
  tariff_active: Object.freeze({ title: "Active", colour: "Green" }),
  amended: Object.freeze({ title: "Amended", colour: "Yellow" }),
  not_yet_effective: Object.freeze({ title: "Not Yet Effective", colour: "Blue" }),
  expired: Object.freeze({ title: "Expired", colour: "Red" }),
  drift_alert: Object.freeze({ title: "Drift Alert", colour: "Red" }),
  action_required: Object.freeze({ title: "Action Required", colour: "Yellow" }),
});

/**
 * Strictly escapes XML/XHTML special characters and strips illegal XML 1.0 control characters.
 */
export function escapeXml(value) {
  return String(value ?? "")
    .replace(ILLEGAL_XML_CONTROL_RE, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Escapes multi-line text safely for XHTML cells (`\n` -> `<br />`).
 */
export function escapeXmlMultiline(value) {
  const normalized = String(value ?? "").replace(/\r\n?/g, "\n");
  return normalized
    .split("\n")
    .map((line) => escapeXml(line))
    .join("<br />");
}

/**
 * Resolves a safe outbound link matching the item type's strict HTTPS allowlist.
 */
export function resolveSafeSourceUrl(record) {
  if (!record?.sourceUrl) return null;
  if (record.itemType === "TTHC Procedure") {
    return sanitizeDvcqgUrl(record.sourceUrl);
  }
  return sanitizeOfficialLegalUrl(record.sourceUrl);
}

/**
 * Resolves a safe `https://luat.app/...` reference link when available.
 */
export function resolveSafeLuatUrl(record) {
  if (!record?.luatUrl) return null;
  return sanitizeLuatAppUrl(record.luatUrl);
}

/**
 * Renders an allowlisted `<a href="...">...</a>` element with XML-escaped href and label,
 * or falls back to escaped plain text when the URL is missing or rejected.
 */
export function renderSafeAnchor(rawUrl, label, { itemType = null, fallbackText = "—" } = {}) {
  const safeUrl =
    itemType === "TTHC Procedure"
      ? sanitizeDvcqgUrl(rawUrl)
      : sanitizeOfficialLegalUrl(rawUrl);
  const text = label ? escapeXml(label) : escapeXml(fallbackText);
  if (!safeUrl) {
    return label ? text : escapeXml(fallbackText);
  }
  return `<a href="${escapeXml(safeUrl)}">${text}</a>`;
}

function resolveStatusSpec(effectivenessStatus) {
  return typeof effectivenessStatus === "string" && Object.hasOwn(STATUS_LOZENGE_MAP, effectivenessStatus)
    ? STATUS_LOZENGE_MAP[effectivenessStatus]
    : STATUS_LOZENGE_MAP.action_required;
}

/**
 * Renders a Confluence Storage Format `<ac:structured-macro ac:name="status">` lozenge.
 */
export function renderStatusLozenge(effectivenessStatus) {
  const spec = resolveStatusSpec(effectivenessStatus);
  return (
    `<ac:structured-macro ac:name="status">` +
    `<ac:parameter ac:name="title">${escapeXml(spec.title)}</ac:parameter>` +
    `<ac:parameter ac:name="colour">${escapeXml(spec.colour)}</ac:parameter>` +
    `</ac:structured-macro>`
  );
}

/**
 * Computes a deterministic SHA-256 `Sync Hash` over the full normalized legal state
 * (strictly excluding `asOfDate` and volatile run timestamps) so consecutive daily runs
 * with unchanged legal state produce the exact same hash and skip Confluence `PUT /pages/{id}`.
 */
export function computePageSyncHash(records, { pageTitle = "" } = {}) {
  if (!Array.isArray(records)) {
    throw new Error("records must be an array");
  }
  const canonicalRecords = records.map((record) => {
    const statusSpec = resolveStatusSpec(record.effectivenessStatus);
    return {
      externalKey: String(record.externalKey || ""),
      itemType: String(record.itemType || ""),
      name: String(record.name || record.title || record.reference || ""),
      reference: String(record.reference || ""),
      owner: String(record.owner || ""),
      effectivenessStatus: String(record.effectivenessStatus || "action_required"),
      lozengeTitle: statusSpec.title,
      hasDriftAlert: Boolean(record.hasDriftAlert),
      isVbhn: Boolean(record.isVbhn),
      driftSummary: String(record.driftSummary || ""),
      validRange: String(record.validRange || ""),
      tariffSummary: String(record.tariffSummary || ""),
      luatUrl: resolveSafeLuatUrl(record),
      sourceUrl: resolveSafeSourceUrl(record),
    };
  });

  const payload = {
    schemaVersion: 1,
    pageTitle: String(pageTitle || "").trim(),
    records: canonicalRecords,
  };
  return createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex");
}

/**
 * Extracts the embedded 64-char hex SHA-256 `Sync Hash` from the footer of a Confluence page's
 * Storage Format XHTML body (`dos-law-sync-hash:<sha256>`), matching the last occurrence so
 * synced content cannot shadow the footer marker.
 */
export function extractSyncHashFromStorage(storageXhtml) {
  if (typeof storageXhtml !== "string" || !storageXhtml) {
    return null;
  }
  let lastHash = null;
  for (const match of storageXhtml.matchAll(SYNC_HASH_MARKER_GLOBAL_RE)) {
    lastHash = match[1].toLowerCase();
  }
  return lastHash;
}

function renderLawRows(lawRecords) {
  if (lawRecords.length === 0) {
    return `<tr><td colspan="7"><em>No watched laws configured.</em></td></tr>`;
  }
  return lawRecords
    .map((rec) => {
      const luatUrl = resolveSafeLuatUrl(rec);
      const refCell = luatUrl
        ? `<code>${renderSafeAnchor(luatUrl, rec.reference)}</code>`
        : `<code>${escapeXml(rec.reference)}</code>`;
      const vbhnTag = rec.isVbhn
        ? ` <ac:structured-macro ac:name="status"><ac:parameter ac:name="title">VBHN Editorial</ac:parameter><ac:parameter ac:name="colour">Grey</ac:parameter></ac:structured-macro>`
        : "";
      const titleCell = `${escapeXml(rec.name || rec.title || rec.reference)}${vbhnTag}`;
      const sourceUrl = resolveSafeSourceUrl(rec);
      const sourceCell = sourceUrl
        ? renderSafeAnchor(sourceUrl, "Official Source")
        : luatUrl
          ? renderSafeAnchor(luatUrl, "Luat.app")
          : "—";
      return (
        `<tr>` +
        `<td>${refCell}</td>` +
        `<td>${titleCell}</td>` +
        `<td>${escapeXml(rec.owner || "Legal")}</td>` +
        `<td>${renderStatusLozenge(rec.effectivenessStatus)}</td>` +
        `<td><code>${escapeXml(rec.validRange || "N/A")}</code></td>` +
        `<td>${escapeXmlMultiline(rec.driftSummary || "")}</td>` +
        `<td>${sourceCell}</td>` +
        `</tr>`
      );
    })
    .join("");
}

function renderProcedureRows(procRecords) {
  if (procRecords.length === 0) {
    return `<tr><td colspan="7"><em>No watched DVCQG TTHC procedures configured.</em></td></tr>`;
  }
  return procRecords
    .map((rec) => {
      const sourceUrl = resolveSafeSourceUrl(rec);
      const sourceCell = sourceUrl
        ? renderSafeAnchor(sourceUrl, "DVCQG Portal", { itemType: "TTHC Procedure" })
        : "—";
      return (
        `<tr>` +
        `<td><code>${escapeXml(rec.reference)}</code></td>` +
        `<td>${escapeXml(rec.name || rec.title || rec.reference)}</td>` +
        `<td>${escapeXml(rec.owner || "Compliance")}</td>` +
        `<td>${renderStatusLozenge(rec.effectivenessStatus)}</td>` +
        `<td><code>${escapeXml(rec.validRange || "N/A")}</code></td>` +
        `<td>${escapeXmlMultiline(rec.driftSummary || "")}</td>` +
        `<td>${sourceCell}</td>` +
        `</tr>`
      );
    })
    .join("");
}

function renderHsRows(hsRecords) {
  if (hsRecords.length === 0) {
    return `<tr><td colspan="8"><em>No watched HS / FTA tariff lines configured.</em></td></tr>`;
  }
  return hsRecords
    .map((rec) => {
      const sourceUrl = resolveSafeSourceUrl(rec);
      const sourceCell = sourceUrl ? renderSafeAnchor(sourceUrl, "Tariff Decree") : "—";
      return (
        `<tr>` +
        `<td><code>${escapeXml(rec.reference)}</code></td>` +
        `<td>${escapeXml(rec.name || rec.title || rec.reference)}</td>` +
        `<td>${escapeXml(rec.owner || "Customs")}</td>` +
        `<td>${renderStatusLozenge(rec.effectivenessStatus)}</td>` +
        `<td><code>${escapeXml(rec.validRange || "N/A")}</code></td>` +
        `<td>${escapeXmlMultiline(rec.tariffSummary || "")}</td>` +
        `<td>${escapeXmlMultiline(rec.driftSummary || "")}</td>` +
        `<td>${sourceCell}</td>` +
        `</tr>`
      );
    })
    .join("");
}

/**
 * Renders the full Confluence Storage Format XHTML body containing:
 * - `<ac:structured-macro ac:name="info">` bilingual non-professional-advice disclaimer & VBHN separation banner
 * - `<ac:structured-macro ac:name="warning">` legal-basis drift & expired-statute callout (when alerts exist)
 * - `<ac:structured-macro ac:name="status">` lozenges (`Active`, `Amended`, `Expired`, `Drift Alert`, `Action Required`)
 * - Structured XHTML tables for Watched Laws, DVCQG TTHC Procedures, and HS/FTA Tariffs
 * - Embedded idempotent `dos-law-sync-hash:<sha256>` marker (persisted by Confluence Storage Format)
 */
export function renderConfluenceStorageXhtml({
  pageTitle = "Vietnam Legal Knowledge Base — Compliance Watchlist",
  asOfDate = "",
  records = [],
  syncHash = computePageSyncHash(records, { pageTitle }),
} = {}) {
  const lawRecords = records.filter((r) => r.itemType === "Law");
  const procRecords = records.filter((r) => r.itemType === "TTHC Procedure");
  const hsRecords = records.filter((r) => r.itemType === "HS / FTA Tariff");
  const driftRecords = records.filter(
    (r) => Boolean(r.hasDriftAlert) || r.effectivenessStatus === "action_required"
  );

  const infoBanner =
    `<ac:structured-macro ac:name="info">` +
    `<ac:parameter ac:name="title">Compliance Disclaimer &amp; VBHN Editorial Separation</ac:parameter>` +
    `<ac:rich-text-body>` +
    `<p><strong>Disclaimer (EN):</strong> ${escapeXml(BILINGUAL_DISCLAIMER.en)}</p>` +
    `<p><strong>Miễn trừ trách nhiệm (VI):</strong> ${escapeXml(BILINGUAL_DISCLAIMER.vi)}</p>` +
    `<p><strong>VBHN Separation:</strong> Operative Vietnamese legal acts (<code>vn/luat/...</code>, <code>vn/nd/...</code>, <code>vn/tt/...</code>) govern legal effectiveness. Consolidated texts — <em>VBHN (Văn bản hợp nhất, <code>vn/vbhn/...</code>)</em> — are editorial references only and are strictly non-operative.</p>` +
    `</ac:rich-text-body>` +
    `</ac:structured-macro>`;

  const driftBanner =
    driftRecords.length > 0
      ? `<ac:structured-macro ac:name="warning">` +
        `<ac:parameter ac:name="title">${escapeXml(`Legal-Basis Drift & Compliance Alerts (${driftRecords.length})`)}</ac:parameter>` +
        `<ac:rich-text-body>` +
        `<p>The following watched items require compliance review because of statutory expiry, amendment, legal-basis drift, or missing tariff schedules:</p>` +
        `<ul>` +
        driftRecords
          .map(
            (rec) =>
              `<li>${renderStatusLozenge(rec.effectivenessStatus)} ` +
              `<strong><code>${escapeXml(rec.reference)}</code> — ${escapeXml(rec.name || rec.title || rec.reference)}</strong> ` +
              `(${escapeXml(rec.owner || "Unassigned")}): ${escapeXmlMultiline(rec.driftSummary || "Review required.")}</li>`
          )
          .join("") +
        `</ul>` +
        `</ac:rich-text-body>` +
        `</ac:structured-macro>`
      : `<ac:structured-macro ac:name="info">` +
        `<ac:parameter ac:name="title">No Active Drift Alerts</ac:parameter>` +
        `<ac:rich-text-body><p>All watched Vietnamese laws, DVCQG TTHC procedures, and HS/FTA tariff lines are active with zero drift alerts.</p></ac:rich-text-body>` +
        `</ac:structured-macro>`;

  const overview =
    `<h1>${escapeXml(pageTitle)}</h1>` +
    `<p><strong>Source:</strong> ${renderSafeAnchor("https://api.dos.ai/v1/law", "DOS Legal Core API (https://api.dos.ai/v1/law)")} ` +
    `| <strong>Reference Portal:</strong> ${renderSafeAnchor("https://luat.app/", "Luat.app")} ` +
    `| <strong>Evaluation Date (Asia/Ho_Chi_Minh):</strong> <code>${escapeXml(asOfDate || "N/A")}</code> ` +
    `| <strong>Items:</strong> ${records.length} (${lawRecords.length} Laws, ${procRecords.length} TTHC, ${hsRecords.length} HS/FTA) ` +
    `| <strong>Drift Alerts:</strong> ${driftRecords.length}</p>`;

  const lawsSection =
    `<h2>1. Watched Vietnamese Laws (<code>POST /v1/law/effectiveness</code>)</h2>` +
    `<table><thead><tr>` +
    `<th>Canonical URI</th><th>Title</th><th>Owner</th><th>Status</th><th>Valid Range</th><th>Effectiveness &amp; Modifying Edges</th><th>Source</th>` +
    `</tr></thead><tbody>${renderLawRows(lawRecords)}</tbody></table>`;

  const proceduresSection =
    `<h2>2. DVCQG Administrative Procedures / TTHC (<code>GET /v1/law/procedures/{code}</code>)</h2>` +
    `<table><thead><tr>` +
    `<th>TTHC Code</th><th>Procedure Name</th><th>Owner</th><th>Status</th><th>Valid Range</th><th>Legal-Basis Drift Summary</th><th>DVCQG Portal</th>` +
    `</tr></thead><tbody>${renderProcedureRows(procRecords)}</tbody></table>`;

  const hsSection =
    `<h2>3. Vietnam HS / FTA Tariff Lines (<code>GET /v1/law/hs-codes/{code}</code>)</h2>` +
    `<table><thead><tr>` +
    `<th>HS Code</th><th>Description</th><th>Owner</th><th>Status</th><th>Valid Range</th><th>Tariff Summary (MFN / FTA / C/O)</th><th>Notes</th><th>Source</th>` +
    `</tr></thead><tbody>${renderHsRows(hsRecords)}</tbody></table>`;

  const syncFooter =
    `<hr />` +
    `<p><em>Deterministic Legal State Fingerprint (excludes evaluation date for consecutive-day idempotency):</em> ` +
    `<code>${escapeXml(`${SYNC_HASH_MARKER_PREFIX}${syncHash}`)}</code></p>`;

  return [
    overview,
    infoBanner,
    driftBanner,
    lawsSection,
    proceduresSection,
    hsSection,
    syncFooter,
  ].join("\n");
}
