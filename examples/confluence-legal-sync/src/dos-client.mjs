/**
 * Zero-dependency DOS Legal Core REST v1 client (`https://api.dos.ai/v1/law`)
 * for watched Vietnamese laws, DVCQG TTHC procedures, and HS/FTA tariff lines.
 *
 * Canonical endpoints:
 * - POST /v1/law/effectiveness
 * - GET  /v1/law/procedures/{codeOrSlug}
 * - GET  /v1/law/hs-codes/{code}
 *
 * @license Apache-2.0
 */

import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  buildLuatAppUriUrl,
  fetchJsonStrict,
  normalizeHsCode,
  sanitizeDvcqgUrl,
  sanitizeOfficialLegalUrl,
  validateCanonicalUri,
  validateDosLawBaseUrl,
  validateHsRegime,
  validateIsoDate,
  validateProcedureCodeOrSlug,
} from "./security.mjs";

export const EFFECTIVENESS_LABELS_VI = Object.freeze({
  effective: "Còn hiệu lực",
  amended: "Sửa đổi một phần",
  expired: "Hết hiệu lực",
  not_yet_effective: "Chưa có hiệu lực",
});

export const DRIFT_SEVERITY_LABELS_VI = Object.freeze({
  expired: "Hết hiệu lực",
  partially_repealed: "Bãi bỏ một phần",
  amended: "Đã sửa đổi / bổ sung",
  not_yet_effective: "Chưa có hiệu lực",
});

/**
 * Identifies whether a Canonical URI or response metadata represents a VBHN
 * (Văn bản hợp nhất — editorial consolidated text, non-operative).
 */
export function isVbhnDocument(uri, rawData = null) {
  if (typeof uri === "string" && uri.trim().toLowerCase().startsWith("vn/vbhn/")) {
    return true;
  }
  if (rawData && typeof rawData === "object") {
    if (rawData.is_vbhn === true) return true;
    if (typeof rawData.doc_type === "string" && rawData.doc_type.toLowerCase() === "vbhn") {
      return true;
    }
  }
  return false;
}

/**
 * Extracts structured legal-basis drift alerts from a `ProcedureDetail` response.
 */
export function extractProcedureDriftAlerts(detail) {
  const bases = Array.isArray(detail?.legal_bases) ? detail.legal_bases : [];
  const alerts = [];
  for (const basis of bases) {
    if (!basis || typeof basis !== "object") continue;
    const severity =
      typeof basis.drift_severity === "string" && basis.drift_severity
        ? basis.drift_severity
        : basis.is_partially_repealed
          ? "partially_repealed"
          : basis.effectiveness_status && basis.effectiveness_status !== "effective"
            ? basis.effectiveness_status
            : null;
    if (!basis.drift_alert && !severity) continue;

    alerts.push({
      doc_number: String(basis.doc_number || basis.raw_code || "unknown"),
      doc_uri: typeof basis.doc_uri === "string" ? basis.doc_uri : null,
      title: String(basis.linked_doc_title || basis.title || ""),
      effectiveness_status: basis.effectiveness_status || null,
      drift_severity: severity || "amended",
      drift_severity_vi: DRIFT_SEVERITY_LABELS_VI[severity || "amended"] || severity || "Cảnh báo",
      drift_message:
        typeof basis.drift_message === "string" && basis.drift_message.trim()
          ? basis.drift_message.trim()
          : `${basis.doc_number || basis.raw_code}: ${severity || "drift detected"}`,
    });
  }
  return alerts;
}

/**
 * Formats a `[start, end]` valid_range tuple cleanly for Confluence table display.
 */
export function formatValidRange(validRange) {
  if (!Array.isArray(validRange) || validRange.length < 2) {
    return "N/A";
  }
  const start = validRange[0] || "...";
  const end = validRange[1] || "present";
  return `${start} -> ${end}`;
}

export class DosLawClient {
  constructor({
    apiKey,
    baseUrl = DEFAULT_DOS_LAW_BASE_URL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    allowLoopback = false,
    fetchImpl = globalThis.fetch,
  } = {}) {
    const cleanKey = typeof apiKey === "string" ? apiKey.trim() : "";
    if (!cleanKey) {
      throw new Error("DOS_API_KEY is required for live DOS Legal Core API requests");
    }
    this.apiKey = cleanKey;
    this.baseUrl = validateDosLawBaseUrl(baseUrl, { allowLoopback });
    this.timeoutMs = timeoutMs;
    this.maxResponseBytes = maxResponseBytes;
    this.fetchImpl = fetchImpl;
  }

  async #request(method, pathWithQuery, body = undefined) {
    const url = `${this.baseUrl}${pathWithQuery}`;
    return fetchJsonStrict(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
      },
      body,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: [this.apiKey],
      fetchImpl: this.fetchImpl,
    });
  }

  /**
   * Checks deterministic point-in-time legal effectiveness (`POST /v1/law/effectiveness`).
   */
  async checkEffectiveness(uri, asOfDate) {
    const validUri = validateCanonicalUri(uri);
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const data = await this.#request("POST", "/effectiveness", {
      doc_uri_or_node_uri: validUri,
      as_of_date: validDate,
    });

    if (
      !data ||
      typeof data !== "object" ||
      typeof data.effectiveness_status !== "string" ||
      !Object.hasOwn(EFFECTIVENESS_LABELS_VI, data.effectiveness_status) ||
      !Array.isArray(data.modifying_edges) ||
      !Array.isArray(data.warnings)
    ) {
      throw new Error(
        `Invalid CheckEffectivenessResponse payload for ${validUri}: missing valid effectiveness_status, modifying_edges, or warnings`
      );
    }

    const status = data.effectiveness_status;
    const modifyingEdges = data.modifying_edges;
    const warnings = data.warnings;
    const isVbhn = isVbhnDocument(validUri, data);
    const hasDriftAlert = status !== "effective" || modifyingEdges.length > 0;
    const warningSuffix = warnings.length > 0 ? `\nWarnings: ${warnings.join(" | ")}` : "";
    const vbhnNote = isVbhn
      ? "VBHN (Văn bản hợp nhất) — editorial consolidated reference only, non-operative."
      : null;

    return {
      itemType: "Law",
      externalKey: `law:${validUri}`,
      reference: validUri,
      asOfDate: data.as_of_date || validDate,
      effectivenessStatus: status,
      effectivenessStatusVi: EFFECTIVENESS_LABELS_VI[status] || status,
      validRange: formatValidRange(data.valid_range),
      hasDriftAlert,
      isVbhn,
      driftSummary: hasDriftAlert
        ? [
            `Status: ${status} (${EFFECTIVENESS_LABELS_VI[status] || status})`,
            modifyingEdges.length > 0
              ? `Modifying edges (${modifyingEdges.length}): ${modifyingEdges
                  .slice(0, 5)
                  .map((e) => `${e.relation_type} by ${e.source_node_uri} (${e.effective_from})`)
                  .join("; ")}`
              : null,
            vbhnNote,
            warnings.length > 0 ? `Warnings: ${warnings.join(" | ")}` : null,
          ]
            .filter(Boolean)
            .join("\n")
        : [
            `No drift detected — statute is effective at as_of_date.${warningSuffix}`,
            vbhnNote,
          ]
            .filter(Boolean)
            .join("\n"),
      tariffSummary: "",
      luatUrl: buildLuatAppUriUrl(validUri),
      sourceUrl: sanitizeOfficialLegalUrl(data.source_url) || null,
      disclaimer: BILINGUAL_DISCLAIMER,
      raw: data,
    };
  }

  /**
   * Fetches DVCQG Administrative Procedure (TTHC) detail & legal-basis drift alerts
   * (`GET /v1/law/procedures/{codeOrSlug}`).
   */
  async getProcedureDetail(codeOrSlug, asOfDate) {
    const validCode = validateProcedureCodeOrSlug(codeOrSlug);
    const validDate = validateIsoDate(asOfDate, "as_of_date");
    const query = new URLSearchParams({ as_of_date: validDate });
    const data = await this.#request(
      "GET",
      `/procedures/${encodeURIComponent(validCode)}?${query.toString()}`
    );

    // Fail closed on malformed/empty ProcedureDetail responses so an incomplete payload
    // can never clear an existing Drift Alert.
    if (
      !data ||
      typeof data !== "object" ||
      !Array.isArray(data.legal_bases) ||
      typeof data.has_drift_alert !== "boolean" ||
      typeof data.legal_basis_count !== "number" ||
      typeof data.linked_legal_basis_count !== "number"
    ) {
      throw new Error(
        `Invalid ProcedureDetail payload for ${validCode}: missing required legal_bases, has_drift_alert, or basis count fields`
      );
    }

    const driftAlerts = extractProcedureDriftAlerts(data);
    const hasDriftAlert = data.has_drift_alert || driftAlerts.length > 0;
    const safeSourceUrl = sanitizeDvcqgUrl(data.source_url);
    const canonicalCode = String(data.procedure_code || validCode);
    const totalBases = data.legal_basis_count;
    const linkedBases = data.linked_legal_basis_count;
    const hasNullBasisStatus = data.legal_bases.some(
      (b) => b && typeof b === "object" && (b.effectiveness_status === null || b.effectiveness_status === undefined)
    );
    const hasUnverifiedBases = totalBases === 0 || linkedBases < totalBases || hasNullBasisStatus;

    let effectivenessStatus = "effective";
    let driftSummary = `All ${linkedBases}/${totalBases} linked legal bases effective.`;
    if (hasDriftAlert) {
      effectivenessStatus = "drift_alert";
      driftSummary =
        driftAlerts
          .slice(0, 8)
          .map((a) => `[${a.drift_severity}] ${a.doc_number}: ${a.drift_message}`)
          .join("\n") || "Legal-basis drift flagged by DOS Legal Core.";
    } else if (hasUnverifiedBases) {
      effectivenessStatus = "action_required";
      driftSummary =
        totalBases === 0
          ? "Unverified legal bases: procedure reports 0 legal bases; manual DVCQG review required."
          : `Unverified legal bases: ${linkedBases}/${totalBases} linked bases (or null effectiveness status).`;
    }

    return {
      itemType: "TTHC Procedure",
      externalKey: `tthc:${canonicalCode}`,
      reference: canonicalCode,
      title: String(data.name || canonicalCode),
      agency: String(data.promulgating_agency_name || data.executing_agencies || ""),
      asOfDate: data.as_of_date || validDate,
      effectivenessStatus,
      validRange: data.decision_date ? `${data.decision_date} -> present` : "N/A",
      hasDriftAlert,
      isVbhn: false,
      driftAlerts,
      driftSummary,
      tariffSummary: "",
      luatUrl: null,
      sourceUrl: safeSourceUrl,
      disclaimer: BILINGUAL_DISCLAIMER,
      raw: data,
    };
  }

  /**
   * Fetches Vietnam HS code detail and active MFN/FTA tariff rates
   * (`GET /v1/law/hs-codes/{code}`).
   */
  async getHsCodeDetail(code, { regime = null, asOfDate } = {}) {
    const normalizedCode = normalizeHsCode(code);
    const validRegime = validateHsRegime(regime);
    const validDate = validateIsoDate(asOfDate, "as_of_date");

    const params = new URLSearchParams({ as_of_date: validDate });
    if (validRegime) {
      params.set("regime", validRegime);
    }

    const data = await this.#request(
      "GET",
      `/hs-codes/${encodeURIComponent(normalizedCode)}?${params.toString()}`
    );

    if (
      !data ||
      typeof data !== "object" ||
      typeof data.code !== "string" ||
      !data.code.trim() ||
      !Array.isArray(data.rates)
    ) {
      throw new Error(
        `Invalid HsCodeDetail payload for ${normalizedCode}: missing required code or rates array`
      );
    }

    const formattedCode = String(data.code_formatted || normalizedCode);
    const mfnText =
      data.mfn_rate_text || (typeof data.mfn_rate_pct === "number" ? `${data.mfn_rate_pct}%` : "N/A");
    const bestFta = data.best_fta_regime
      ? `${data.best_fta_regime}: ${
          data.best_fta_rate_text ||
          (typeof data.best_fta_rate_pct === "number" ? `${data.best_fta_rate_pct}%` : "N/A")
        }${data.best_fta_co_form ? ` (C/O ${data.best_fta_co_form})` : ""}`
      : "None";

    const rates = Array.isArray(data.rates) ? data.rates : [];
    const matchedRegimeRate = validRegime
      ? rates.find((r) => String(r?.regime || "").toUpperCase() === validRegime)
      : null;
    const requestedSummary = validRegime
      ? matchedRegimeRate
        ? `${validRegime}: ${
            matchedRegimeRate.rate_text ||
            (typeof matchedRegimeRate.rate_pct === "number" ? `${matchedRegimeRate.rate_pct}%` : "N/A")
          }${matchedRegimeRate.co_form ? ` (C/O ${matchedRegimeRate.co_form})` : ""}`
        : `${validRegime}: no active rate`
      : null;

    // Prefer per-regime statutory provenance (`source_doc_uri`, `source_url`, `valid_range`)
    // when a specific regime rate matched; fall back to top-level HS record only when omitted.
    const effectiveSourceDocUri =
      matchedRegimeRate?.source_doc_uri || data.source_doc_uri || null;
    const usedTopLevelDocFallback = Boolean(
      matchedRegimeRate && !matchedRegimeRate.source_doc_uri && data.source_doc_uri
    );
    const canFallbackTopLevelUrl =
      !matchedRegimeRate ||
      usedTopLevelDocFallback ||
      (matchedRegimeRate.source_doc_uri && matchedRegimeRate.source_doc_uri === data.source_doc_uri);
    const effectiveSourceUrlRaw =
      matchedRegimeRate?.source_url || (canFallbackTopLevelUrl ? data.source_url : null) || null;
    const effectiveValidRange =
      Array.isArray(matchedRegimeRate?.valid_range) && matchedRegimeRate.valid_range.length >= 2
        ? matchedRegimeRate.valid_range
        : data.valid_range;

    const tariffParts = [`MFN: ${mfnText}`, `Best FTA: ${bestFta}`];
    if (requestedSummary) {
      tariffParts.unshift(`Requested ${requestedSummary}`);
    }
    if (effectiveSourceDocUri) {
      tariffParts.push(
        usedTopLevelDocFallback
          ? `Basis (fallback HS decree): ${effectiveSourceDocUri}`
          : `Basis: ${effectiveSourceDocUri}`
      );
    }

    const missingRequestedRegime = Boolean(validRegime && !matchedRegimeRate);
    const noActiveRates = rates.length === 0;
    const needsAction = missingRequestedRegime || noActiveRates;

    let driftSummary;
    if (missingRequestedRegime) {
      driftSummary = `Requested regime ${validRegime} has no active tariff schedule for HS ${formattedCode}.`;
    } else if (noActiveRates) {
      driftSummary = `No active tariff rate entries returned for HS ${formattedCode}.`;
    } else {
      driftSummary = `Active Vietnam tariff schedule (${rates.length} rate entries).`;
    }

    return {
      itemType: "HS / FTA Tariff",
      externalKey: `hs:${normalizedCode}:${validRegime || "ALL"}`,
      reference: formattedCode,
      title: String(data.description_vi || data.description_en || formattedCode),
      asOfDate: validDate,
      effectivenessStatus: needsAction ? "action_required" : "tariff_active",
      validRange: formatValidRange(effectiveValidRange),
      hasDriftAlert: needsAction,
      isVbhn: false,
      driftSummary,
      tariffSummary: tariffParts.join(" | "),
      luatUrl: null,
      sourceUrl: sanitizeOfficialLegalUrl(effectiveSourceUrlRaw) || null,
      disclaimer: BILINGUAL_DISCLAIMER,
      raw: data,
    };
  }
}
