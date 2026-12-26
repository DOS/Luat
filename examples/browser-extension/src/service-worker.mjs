/**
 * Luat.app — DOS Vietnamese Legal Assistant
 * Manifest V3 Stateless Service Worker
 *
 * Strict MV3 invariants:
 * - Zero mutable module-level state (persisted only in chrome.storage.local / chrome.storage.session)
 * - 100% async/await without Promise callback chaining
 * - Uses chrome.alarms for badge clearing (no timer polling)
 * - Auto-registers only when running inside an actual extension runtime (globalThis.chrome?.runtime?.id)
 */

import {
  classifyRiskGate,
  detectHsCode8,
  detectProcedureCode,
  detectSelectionIntent,
  isProcedureSlug,
  isValidCaseLawSlug,
  isValidCuratedTemplateId,
  isValidIsoDate,
  isValidProcedureCodeOrSlug,
  isValidTaxCode,
  isValidTemplateId,
  normalizeHsCodeInput,
  scanVietnamVerticalCompliance,
} from "./core.mjs";
import { createDosLawExtensionClient } from "./api-client.mjs";

export const DEFAULT_API_BASE_URL = "https://api.dos.ai";

export const STORAGE_KEYS = Object.freeze({
  CONFIG: "dosLawConfig",
  PENDING_LOOKUP: "dosLawPendingLookup",
  LAST_RESULT: "dosLawLastResult",
});

export const BADGE_CLEAR_ALARM = "dos-law-clear-badge";
export const BADGE_COLOR = "#0AA06E";
export const BADGE_TEXT = "OK";
export const BADGE_CLEAR_DELAY_MINUTES = 0.1;

export const CONTEXT_MENU_ITEMS = Object.freeze([
  Object.freeze({
    id: "dos-law-auto",
    title: "Luat.app: Tự động tra cứu / Auto Lookup",
    contexts: Object.freeze(["selection"]),
  }),
  Object.freeze({
    id: "dos-law-citation",
    title: "Luat.app: Kiểm tra trích dẫn & hiệu lực",
    contexts: Object.freeze(["selection"]),
  }),
  Object.freeze({
    id: "dos-law-precedent",
    title: "Luat.app: Tra cứu Án lệ TANDTC",
    contexts: Object.freeze(["selection"]),
  }),
  Object.freeze({
    id: "dos-law-template",
    title: "Luat.app: Tìm Biểu mẫu .gov.vn",
    contexts: Object.freeze(["selection"]),
  }),
  Object.freeze({
    id: "dos-law-risk",
    title: "Luat.app: Kiểm tra MST & Rủi ro Hóa đơn",
    contexts: Object.freeze(["selection"]),
  }),
  Object.freeze({
    id: "dos-law-hs",
    title: "Luat.app: Tra cứu Mã HS & Thuế FTA",
    contexts: Object.freeze(["selection"]),
  }),
  Object.freeze({
    id: "dos-law-procedure",
    title: "Luat.app: Tra cứu Thủ tục hành chính (TTHC)",
    contexts: Object.freeze(["selection"]),
  }),
  Object.freeze({
    id: "dos-law-compliance",
    title: "Luat.app: Quét tuân thủ 4 ngành VN",
    contexts: Object.freeze(["selection"]),
  }),
]);

export const MESSAGE_TYPES = Object.freeze({
  GET_CONFIG: "DOS_LAW_GET_CONFIG",
  SAVE_CONFIG: "DOS_LAW_SAVE_CONFIG",
  TEST_CONNECTION: "DOS_LAW_TEST_CONNECTION",
  GET_PENDING_LOOKUP: "DOS_LAW_GET_PENDING_LOOKUP",
  CLEAR_PENDING_LOOKUP: "DOS_LAW_CLEAR_PENDING_LOOKUP",
  LOOKUP: "DOS_LAW_LOOKUP",
  SCAN_COMPLIANCE: "DOS_LAW_SCAN_COMPLIANCE",
  DOWNLOAD_TEMPLATE_DOCX: "DOS_LAW_DOWNLOAD_TEMPLATE_DOCX",
});

const ALLOWED_HTTPS_HOSTS = Object.freeze(["api.dos.ai", "beta-api.dos.ai"]);
const ALLOWED_LOOPBACK_HOSTS = Object.freeze(["localhost", "127.0.0.1", "[::1]"]);
const VALID_MENU_IDS = Object.freeze(CONTEXT_MENU_ITEMS.map((item) => item.id));
const SENSITIVE_KEY_PATTERN = /^(x[-_])?api[-_]?key$|^authorization$|^access[-_]?token$|^secret$/i;
const QUERYLESS_LOOKUP_ACTIONS = new Set([
  "entitlements",
  "obligations",
  "recent_changes",
  "compare",
  "article",
  "as_of",
  "related",
  "impact",
  "catalog",
]);

/**
 * Validates that an API base URL is pinned strictly to api.dos.ai, beta-api.dos.ai,
 * or a local loopback address for development/testing.
 */
export function isAllowedApiBaseUrl(rawUrl) {
  if (typeof rawUrl !== "string") {
    return false;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return false;
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.username || parsed.password) {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (ALLOWED_HTTPS_HOSTS.includes(host)) {
    return parsed.protocol === "https:" && (parsed.port === "" || parsed.port === "443");
  }

  if (ALLOWED_LOOPBACK_HOSTS.includes(host)) {
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  }

  return false;
}

/**
 * Normalizes a validated API base URL (strips trailing slashes, query, and hash).
 */
export function normalizeApiBaseUrl(rawUrl) {
  if (!isAllowedApiBaseUrl(rawUrl)) {
    throw new Error(
      "Invalid API base URL. Allowed hosts: https://api.dos.ai, https://beta-api.dos.ai, or loopback.",
    );
  }
  const parsed = new URL(rawUrl.trim());
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}

/**
 * Redacts API keys and auth tokens from any string before logging or returning errors.
 */
export function redactSecrets(input) {
  if (typeof input !== "string") {
    return "";
  }
  return input
    .replace(/dos_sk_[A-Za-z0-9_-]+/gi, "[REDACTED_API_KEY]")
    .replace(/(Bearer\s+)\S+/gi, "$1[REDACTED_TOKEN]")
    .replace(/(x-api-key\s*[:=]\s*)\S+/gi, "$1[REDACTED_API_KEY]");
}

/**
 * Produces a non-reversible masked preview of an API key for UI display.
 */
export function maskApiKey(apiKey) {
  if (typeof apiKey !== "string") {
    return "";
  }
  const trimmed = apiKey.trim();
  if (!trimmed) {
    return "";
  }
  if (trimmed.length >= 12) {
    return `${trimmed.slice(0, 7)}****${trimmed.slice(-4)}`;
  }
  return "****";
}

/**
 * Extracts a safe, secret-redacted error message.
 */
export function sanitizeError(err) {
  const raw = err instanceof Error ? err.message : String(err ?? "Unknown error");
  return redactSecrets(raw) || "Unknown error";
}

/**
 * Recursively redacts secret patterns from data before persisting into chrome.storage.session.
 */
export function sanitizeForSession(value, depth = 0) {
  if (depth > 8) {
    return null;
  }
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string") {
    return redactSecrets(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForSession(item, depth + 1));
  }
  if (typeof value === "object") {
    const clean = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        continue;
      }
      clean[key] = sanitizeForSession(entry, depth + 1);
    }
    return clean;
  }
  return null;
}

function uint8ArrayToBase64(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    return "";
  }
  if (typeof globalThis.Buffer === "function") {
    return globalThis.Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return globalThis.btoa(binary);
}

/**
 * Normalizes an allowlisted API base URL so it always targets `/v1/law`
 * exactly once (supporting both `https://api.dos.ai` and `https://api.dos.ai/v1/law`).
 */
export function toApiV1BaseUrl(rawUrl) {
  const normalized = normalizeApiBaseUrl(rawUrl);
  return normalized.endsWith("/v1/law") ? normalized : `${normalized}/v1/law`;
}

/**
 * MV3-safe default lookup handler wired statically to `./core.mjs` and `./api-client.mjs`
 * (zero dynamic `import()`, which is disallowed in ServiceWorkerGlobalScope).
 */
async function performDefaultLookup({
  query,
  mode = "dos-law-auto",
  action,
  tab,
  taxCode,
  asOfDate,
  asOf,
  invoiceDate,
  citedDocNumber,
  citedArticle,
  docUriOrNodeUri,
  regime,
  cifValue,
  currency,
  exchangeRateVnd,
  vatRatePct,
  sctRatePct,
  level,
  agencyCode,
  category,
  fullProcess,
  page,
  pageSize,
  vertical,
  liveVerify,
  nodeUri,
  docUri,
  dateA,
  dateB,
  sinceDate,
  periodYm,
  entityProfile,
  entityProfileId,
  projectId,
  baseUrl,
  apiKey,
  fetchImpl = globalThis.fetch,
}) {
  const effectiveAction = typeof action === "string" ? action.trim().toLowerCase() : "";
  const effectiveTab = typeof tab === "string" ? tab.trim().toLowerCase() : "";

  const isCompliance =
    mode === "dos-law-compliance" ||
    effectiveTab === "compliance" ||
    effectiveAction === "compliance" ||
    effectiveAction === "compliance_scan";

  if (isCompliance) {
    const normalizedAsOfDate =
      typeof asOfDate === "string" && asOfDate.trim() ? asOfDate.trim() : undefined;
    if (normalizedAsOfDate !== undefined && !isValidIsoDate(normalizedAsOfDate)) {
      throw new Error("Invalid asOfDate/as_of_date (expected YYYY-MM-DD).");
    }
    const scanReport = scanVietnamVerticalCompliance(query, {
      vertical: typeof vertical === "string" ? vertical : "all",
      asOfDate: normalizedAsOfDate,
    });
    if (liveVerify === true && typeof fetchImpl === "function") {
      const liveClient = createDosLawExtensionClient({
        baseUrl: toApiV1BaseUrl(baseUrl),
        apiKey,
        fetchImpl,
      });
      const MAX_LIVE_CODES_PER_TYPE = 3;
      const liveProcedures = [];
      const liveHsCodes = [];
      const liveErrors = [];
      const skippedCodes = [
        ...scanReport.detected_tthc_codes
          .slice(MAX_LIVE_CODES_PER_TYPE)
          .map((p) => `TTHC ${p.procedure_code}`),
        ...scanReport.detected_hs_codes
          .slice(MAX_LIVE_CODES_PER_TYPE)
          .map((h) => `HS ${h.code_formatted ?? h.code}`),
      ];
      for (const proc of scanReport.detected_tthc_codes.slice(0, MAX_LIVE_CODES_PER_TYPE)) {
        try {
          const detail = await liveClient.getProcedureDetail(proc.procedure_code, {
            asOfDate: scanReport.as_of_date,
          });
          liveProcedures.push(detail);
        } catch (err) {
          liveErrors.push(`TTHC ${proc.procedure_code}: ${sanitizeError(err)}`);
        }
      }
      for (const hs of scanReport.detected_hs_codes.slice(0, MAX_LIVE_CODES_PER_TYPE)) {
        try {
          const detail = await liveClient.getHsCodeDetail(hs.code, {
            asOf: scanReport.as_of_date,
          });
          liveHsCodes.push(detail);
        } catch (err) {
          liveErrors.push(`HS ${hs.code}: ${sanitizeError(err)}`);
        }
      }
      const liveDriftDetected = liveProcedures.some(
        (p) =>
          p?.has_drift_alert === true ||
          (Array.isArray(p?.legal_bases) &&
            p.legal_bases.some(
              (lb) =>
                lb?.drift_alert === true ||
                lb?.effectiveness_status === "expired" ||
                lb?.is_partially_repealed === true ||
                Boolean(lb?.drift_severity)
            ))
      );
      let escalatedDecision = scanReport.decision;
      if (liveDriftDetected) {
        escalatedDecision = "HOLD";
      } else if ((liveErrors.length > 0 || skippedCodes.length > 0) && escalatedDecision === "ALLOW") {
        escalatedDecision = "WARN";
      }
      return {
        ...scanReport,
        decision: escalatedDecision,
        live_verified:
          liveErrors.length === 0 &&
          skippedCodes.length === 0 &&
          (liveProcedures.length > 0 || liveHsCodes.length > 0),
        live_procedures: liveProcedures,
        live_hs_codes: liveHsCodes,
        ...(skippedCodes.length > 0 ? { live_skipped_codes: skippedCodes } : {}),
        ...(liveErrors.length > 0 ? { live_verification_errors: liveErrors } : {}),
      };
    }
    return scanReport;
  }

  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch API is unavailable for lookup.");
  }

  const client = createDosLawExtensionClient({
    baseUrl: toApiV1BaseUrl(baseUrl),
    apiKey,
    fetchImpl,
  });

  if (effectiveAction === "article") {
    return await client.getArticle({ nodeUri: nodeUri || query, asOfDate });
  }
  if (effectiveAction === "as_of") {
    return await client.getLawAsOf({ docUri: docUri || query, asOfDate });
  }
  if (effectiveAction === "compare") {
    return await client.compareVersions({ nodeUri: nodeUri || query, dateA, dateB });
  }
  if (effectiveAction === "related") {
    return await client.getRelatedLaws({ docUri: docUri || query });
  }
  if (effectiveAction === "recent_changes") {
    return await client.getRecentChanges({ sinceDate: sinceDate || asOfDate });
  }
  if (effectiveAction === "catalog") {
    return await client.browseCatalog({ q: query, asOfDate, page });
  }
  if (effectiveAction === "wiki") {
    return await client.getWikiTopic({ slugOrQuery: query });
  }
  if (effectiveAction === "obligations") {
    return await client.checkObligations({ periodYm, entityProfile, entityProfileId });
  }
  if (effectiveAction === "impact") {
    return await client.assessRegulatoryImpact({
      nodeUri,
      docUri: docUri || (!nodeUri ? query : undefined),
      dateA,
      dateB,
      entityProfile,
      entityProfileId,
      projectId,
    });
  }
  if (effectiveAction === "entitlements") {
    return await client.getEntitlements();
  }

  const detected = detectSelectionIntent(query);

  const isRisk =
    mode === "dos-law-risk" ||
    effectiveTab === "risk" ||
    effectiveAction === "risk_lookup" ||
    effectiveAction === "invoice_check" ||
    (mode === "dos-law-auto" && !effectiveTab && !effectiveAction && detected.intent === "mst");

  if (isRisk) {
    const candidateTax =
      typeof taxCode === "string" && taxCode.trim()
        ? detectSelectionIntent(taxCode).normalized
        : detected.normalized;
    if (!isValidTaxCode(candidateTax)) {
      throw new Error(
        `Invalid tax_code "${candidateTax}": expected 10-digit MST, 10-3 branch MST, or 12-digit CCCD.`,
      );
    }
    const rawRisk =
      effectiveAction === "invoice_check" || (typeof invoiceDate === "string" && invoiceDate.trim())
        ? await client.checkInvoiceVendorRisk({
            taxCode: candidateTax,
            invoiceDate: String(invoiceDate ?? "").trim(),
          })
        : await client.lookupBusinessRisk({ taxCode: candidateTax });
    const gate = classifyRiskGate(rawRisk);
    return {
      ...rawRisk,
      decision: gate.decision,
      risk_gate: gate,
    };
  }

  const isHs =
    mode === "dos-law-hs" ||
    effectiveTab === "hs" ||
    effectiveAction === "hs" ||
    effectiveAction === "hs_search" ||
    effectiveAction === "hs_detail" ||
    effectiveAction === "hs_calculate" ||
    (mode === "dos-law-auto" && !effectiveTab && !effectiveAction && detected.intent === "hs_code");

  if (isHs) {
    const effectiveAsOf = asOf ?? asOfDate;
    const detectedHs8 = detectHsCode8(query);
    const normalizedHs = detectedHs8 ?? normalizeHsCodeInput(detected.normalized);
    const hasCif = typeof cifValue === "number" && Number.isFinite(cifValue);

    if (effectiveAction === "hs_calculate" || hasCif) {
      if (!normalizedHs) {
        throw new Error(
          `Invalid hs_code "${query}": expected 2, 4, 6, or 8 ASCII digits for tariff calculation.`,
        );
      }
      return await client.calculateHsTariff({
        hsCode: normalizedHs,
        cifValue,
        currency,
        exchangeRateVnd,
        regime,
        vatRatePct,
        sctRatePct,
        asOf: effectiveAsOf,
      });
    }

    if (effectiveAction === "hs_detail" || (effectiveAction !== "hs_search" && normalizedHs)) {
      if (!normalizedHs) {
        throw new Error(
          `Invalid hs_code "${query}": expected 2, 4, 6, or 8 ASCII digits.`,
        );
      }
      return await client.getHsCodeDetail(normalizedHs, {
        regime,
        asOf: effectiveAsOf,
      });
    }

    return await client.searchHsCodes({
      q: query,
      regime,
      asOf: effectiveAsOf,
    });
  }

  const isProcedure =
    mode === "dos-law-procedure" ||
    effectiveTab === "procedure" ||
    effectiveAction === "procedure" ||
    effectiveAction === "procedure_search" ||
    effectiveAction === "procedure_detail" ||
    (mode === "dos-law-auto" && !effectiveTab && !effectiveAction && detected.intent === "procedure");

  if (isProcedure) {
    const detectedProcCode = detectProcedureCode(query);
    const lowerTrimmed = query.trim().toLowerCase();
    const detectedSlug = isProcedureSlug(lowerTrimmed) ? lowerTrimmed : null;
    const detailCandidate =
      detectedProcCode ??
      detectedSlug ??
      (effectiveAction === "procedure_detail" && isValidProcedureCodeOrSlug(query)
        ? query.trim()
        : null);

    if (effectiveAction === "procedure_detail" || (effectiveAction !== "procedure_search" && detailCandidate)) {
      if (!detailCandidate) {
        throw new Error(
          `Invalid procedure codeOrSlug "${query}": expected a DVCQG code (e.g. 2.002057) or canonical slug.`,
        );
      }
      return await client.getProcedureDetail(detailCandidate, {
        asOfDate,
      });
    }

    return await client.searchProcedures({
      q: query,
      level,
      agencyCode,
      category,
      fullProcess,
      page,
      pageSize,
    });
  }

  const isTemplate =
    mode === "dos-law-template" ||
    effectiveTab === "template" ||
    effectiveAction === "template" ||
    (mode === "dos-law-auto" && !effectiveTab && !effectiveAction && detected.intent === "template_id");

  if (isTemplate) {
    if (isValidTemplateId(detected.normalized)) {
      return await client.getTemplateById(detected.normalized, asOfDate);
    }
    return await client.listTemplates({ q: query, asOfDate });
  }

  const isPrecedent =
    mode === "dos-law-precedent" ||
    effectiveTab === "precedent" ||
    effectiveAction === "precedent" ||
    (mode === "dos-law-auto" && !effectiveTab && !effectiveAction && detected.intent === "precedent");

  if (isPrecedent) {
    const lowerSlug = detected.normalized.toLowerCase();
    if (isValidCaseLawSlug(lowerSlug)) {
      return await client.getCaseLaw(lowerSlug);
    }
    return await client.listCaseLaw({ q: query });
  }

  if (effectiveAction === "citation" && typeof citedDocNumber === "string" && citedDocNumber.trim()) {
    return await client.verifyCitation({
      claimText: query,
      citedDocNumber: citedDocNumber.trim(),
      citedArticle,
      asOfDate,
    });
  }

  const candidateUri =
    typeof docUriOrNodeUri === "string" && docUriOrNodeUri.trim()
      ? docUriOrNodeUri.trim()
      : detected.intent === "canonical_uri"
        ? detected.normalized
        : "";

  if (candidateUri && effectiveAction !== "search") {
    return await client.checkEffectiveness({
      docUriOrNodeUri: candidateUri,
      asOfDate,
    });
  }

  return await client.searchLaws({ query, asOfDate });
}

/**
 * Registers all Manifest V3 listeners on the provided chrome API surface.
 * Completely stateless — all persistent data flows through chromeApi.storage.
 */
export function registerServiceWorker(chromeApi, deps = {}) {
  if (!chromeApi || typeof chromeApi !== "object") {
    throw new TypeError("chromeApi object is required to register the service worker.");
  }

  const nowIso =
    typeof deps.nowIso === "function" ? deps.nowIso : () => new Date().toISOString();
  const generateRequestId =
    typeof deps.generateRequestId === "function"
      ? deps.generateRequestId
      : () =>
          typeof globalThis.crypto?.randomUUID === "function"
            ? globalThis.crypto.randomUUID()
            : `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const performLookup =
    typeof deps.performLookup === "function"
      ? deps.performLookup
      : (params) => performDefaultLookup({ ...params, fetchImpl: deps.fetchImpl });

  async function readStoredConfig() {
    const stored = await chromeApi.storage.local.get(STORAGE_KEYS.CONFIG);
    const raw = stored?.[STORAGE_KEYS.CONFIG] ?? {};
    const baseUrl = isAllowedApiBaseUrl(raw.baseUrl)
      ? normalizeApiBaseUrl(raw.baseUrl)
      : DEFAULT_API_BASE_URL;
    const apiKey = typeof raw.apiKey === "string" ? raw.apiKey.trim() : "";
    return { baseUrl, apiKey };
  }

  function toPublicConfig(config) {
    return {
      baseUrl: config.baseUrl,
      hasApiKey: Boolean(config.apiKey),
      apiKeyPreview: maskApiKey(config.apiKey),
    };
  }

  async function handleInstalled() {
    try {
      if (typeof chromeApi.sidePanel?.setPanelBehavior === "function") {
        await chromeApi.sidePanel.setPanelBehavior({
          openPanelOnActionClick: true,
        });
      }

      if (typeof chromeApi.contextMenus?.removeAll === "function") {
        await chromeApi.contextMenus.removeAll();
      }

      if (typeof chromeApi.contextMenus?.create === "function") {
        for (const item of CONTEXT_MENU_ITEMS) {
          await chromeApi.contextMenus.create({
            id: item.id,
            title: item.title,
            contexts: [...item.contexts],
          });
        }
      }
    } catch (err) {
      if (typeof deps.onError === "function") {
        deps.onError(sanitizeError(err));
      }
    }
  }

  async function handleContextMenuClick(info, tab) {
    if (!info || !VALID_MENU_IDS.includes(info.menuItemId)) {
      return;
    }

    const selectionText =
      typeof info.selectionText === "string" ? info.selectionText.trim() : "";
    const pendingLookup = {
      requestId: generateRequestId(),
      menuItemId: info.menuItemId,
      selectionText,
      createdAt: nowIso(),
    };

    try {
      // Initiate sidePanel.open synchronously before any await to preserve the MV3 user gesture.
      const hasOpen =
        tab?.windowId != null && typeof chromeApi.sidePanel?.open === "function";
      const openPromise = hasOpen
        ? chromeApi.sidePanel.open({ windowId: tab.windowId })
        : null;
      const storagePromise = chromeApi.storage.session.set({
        [STORAGE_KEYS.PENDING_LOOKUP]: pendingLookup,
      });

      const results = await Promise.allSettled(
        openPromise ? [openPromise, storagePromise] : [storagePromise],
      );
      const openResult = openPromise ? results[0] : null;
      const storageResult = openPromise ? results[1] : results[0];

      if (openResult?.status === "rejected" && typeof deps.onError === "function") {
        deps.onError(sanitizeError(openResult.reason));
      }

      if (storageResult.status === "rejected") {
        if (typeof deps.onError === "function") {
          deps.onError(sanitizeError(storageResult.reason));
        }
        return;
      }

      if (typeof chromeApi.action?.setBadgeBackgroundColor === "function") {
        await chromeApi.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
      }
      if (typeof chromeApi.action?.setBadgeText === "function") {
        await chromeApi.action.setBadgeText({ text: BADGE_TEXT });
      }
      if (typeof chromeApi.alarms?.create === "function") {
        await chromeApi.alarms.create(BADGE_CLEAR_ALARM, {
          delayInMinutes: BADGE_CLEAR_DELAY_MINUTES,
        });
      }
    } catch (err) {
      if (typeof deps.onError === "function") {
        deps.onError(sanitizeError(err));
      }
    }
  }

  async function handleAlarm(alarm) {
    if (alarm?.name !== BADGE_CLEAR_ALARM) {
      return;
    }
    try {
      if (typeof chromeApi.action?.setBadgeText === "function") {
        await chromeApi.action.setBadgeText({ text: "" });
      }
    } catch (err) {
      if (typeof deps.onError === "function") {
        deps.onError(sanitizeError(err));
      }
    }
  }

  function isAuthorizedSender(sender) {
    if (!chromeApi.runtime?.id) {
      return false;
    }
    if (sender?.id !== chromeApi.runtime.id) {
      return false;
    }
    const extensionOrigin =
      typeof chromeApi.runtime.getURL === "function"
        ? chromeApi.runtime.getURL("")
        : `chrome-extension://${chromeApi.runtime.id}/`;
    if (typeof sender.url === "string") {
      return sender.url.startsWith(extensionOrigin);
    }
    // Reject tab/content-script senders without a verified extension URL
    return sender.tab == null;
  }

  async function processMessage(message, sender) {
    if (!isAuthorizedSender(sender)) {
      return { ok: false, error: "Unauthorized message sender." };
    }

    if (!message || typeof message !== "object" || typeof message.type !== "string") {
      return { ok: false, error: "Invalid message payload." };
    }

    switch (message.type) {
      case MESSAGE_TYPES.GET_CONFIG: {
        const config = await readStoredConfig();
        return { ok: true, config: toPublicConfig(config) };
      }

      case MESSAGE_TYPES.SAVE_CONFIG: {
        const current = await readStoredConfig();
        const rawPayload =
          message.config && typeof message.config === "object"
            ? message.config
            : message;
        const nextBaseUrl =
          rawPayload.baseUrl !== undefined
            ? normalizeApiBaseUrl(rawPayload.baseUrl)
            : current.baseUrl;
        if (rawPayload.apiKey !== undefined && typeof rawPayload.apiKey !== "string") {
          return { ok: false, error: "apiKey must be a string." };
        }
        const nextApiKey =
          rawPayload.apiKey !== undefined ? rawPayload.apiKey.trim() : current.apiKey;

        const nextConfig = { baseUrl: nextBaseUrl, apiKey: nextApiKey };
        await chromeApi.storage.local.set({
          [STORAGE_KEYS.CONFIG]: nextConfig,
        });
        return { ok: true, config: toPublicConfig(nextConfig) };
      }

      case MESSAGE_TYPES.TEST_CONNECTION: {
        const current = await readStoredConfig();
        const rawPayload =
          message.config && typeof message.config === "object"
            ? message.config
            : message;
        const testBaseUrl =
          rawPayload.baseUrl !== undefined
            ? normalizeApiBaseUrl(rawPayload.baseUrl)
            : current.baseUrl;
        if (rawPayload.apiKey !== undefined && typeof rawPayload.apiKey !== "string") {
          return { ok: false, error: "apiKey must be a string." };
        }
        const testApiKey =
          rawPayload.apiKey !== undefined && rawPayload.apiKey.trim()
            ? rawPayload.apiKey.trim()
            : current.apiKey;

        await performLookup({
          query: "Luật Doanh nghiệp",
          mode: "dos-law-citation",
          action: "search",
          baseUrl: testBaseUrl,
          apiKey: testApiKey,
          requestId: generateRequestId(),
        });
        return { ok: true, baseUrl: testBaseUrl };
      }

      case MESSAGE_TYPES.GET_PENDING_LOOKUP: {
        const stored = await chromeApi.storage.session.get(
          STORAGE_KEYS.PENDING_LOOKUP,
        );
        return {
          ok: true,
          pendingLookup: stored?.[STORAGE_KEYS.PENDING_LOOKUP] ?? null,
        };
      }

      case MESSAGE_TYPES.CLEAR_PENDING_LOOKUP: {
        await chromeApi.storage.session.remove(STORAGE_KEYS.PENDING_LOOKUP);
        return { ok: true };
      }

      case MESSAGE_TYPES.LOOKUP: {
        const query =
          typeof message.query === "string"
            ? message.query.trim()
            : typeof message.selectionText === "string"
              ? message.selectionText.trim()
              : "";
        const lookupAction =
          typeof message.action === "string" ? message.action.trim().toLowerCase() : "";
        if (!query && !QUERYLESS_LOOKUP_ACTIONS.has(lookupAction)) {
          return { ok: false, error: "Lookup query must be a non-empty string." };
        }

        const storedConfig = await readStoredConfig();
        const baseUrl = storedConfig.baseUrl;
        const rawMode =
          typeof message.mode === "string"
            ? message.mode
            : typeof message.menuItemId === "string"
              ? message.menuItemId
              : "dos-law-auto";
        const mode = VALID_MENU_IDS.includes(rawMode) ? rawMode : "dos-law-auto";
        const requestId =
          typeof message.requestId === "string" && message.requestId.trim()
            ? message.requestId.trim()
            : generateRequestId();

        const rawResult = await performLookup({
          query,
          mode,
          action: typeof message.action === "string" ? message.action : undefined,
          tab: typeof message.tab === "string" ? message.tab : undefined,
          taxCode: typeof message.taxCode === "string" ? message.taxCode : undefined,
          asOfDate:
            typeof message.asOfDate === "string" && message.asOfDate.trim()
              ? message.asOfDate.trim()
              : typeof message.as_of_date === "string" && message.as_of_date.trim()
                ? message.as_of_date.trim()
                : undefined,
          asOf:
            typeof message.asOf === "string"
              ? message.asOf
              : typeof message.as_of === "string"
                ? message.as_of
                : undefined,
          invoiceDate: typeof message.invoiceDate === "string" ? message.invoiceDate : undefined,
          regime: typeof message.regime === "string" ? message.regime : undefined,
          cifValue:
            typeof message.cifValue === "number"
              ? message.cifValue
              : typeof message.cif_value === "number"
                ? message.cif_value
                : undefined,
          currency: typeof message.currency === "string" ? message.currency : undefined,
          exchangeRateVnd:
            typeof message.exchangeRateVnd === "number"
              ? message.exchangeRateVnd
              : typeof message.exchange_rate_vnd === "number"
                ? message.exchange_rate_vnd
                : undefined,
          vatRatePct:
            typeof message.vatRatePct === "number"
              ? message.vatRatePct
              : typeof message.vat_rate_pct === "number"
                ? message.vat_rate_pct
                : undefined,
          sctRatePct:
            typeof message.sctRatePct === "number"
              ? message.sctRatePct
              : typeof message.sct_rate_pct === "number"
                ? message.sct_rate_pct
                : undefined,
          level: typeof message.level === "string" ? message.level : undefined,
          agencyCode:
            typeof message.agencyCode === "string"
              ? message.agencyCode
              : typeof message.agency_code === "string"
                ? message.agency_code
                : undefined,
          category: typeof message.category === "string" ? message.category : undefined,
          fullProcess:
            typeof message.fullProcess === "boolean"
              ? message.fullProcess
              : typeof message.full_process === "boolean"
                ? message.full_process
                : undefined,
          page: typeof message.page === "number" ? message.page : undefined,
          pageSize:
            typeof message.pageSize === "number"
              ? message.pageSize
              : typeof message.page_size === "number"
                ? message.page_size
                : undefined,
          citedDocNumber:
            typeof message.citedDocNumber === "string"
              ? message.citedDocNumber
              : typeof message.cited_doc_number === "string"
                ? message.cited_doc_number
                : undefined,
          citedArticle:
            typeof message.citedArticle === "string"
              ? message.citedArticle
              : typeof message.cited_article === "string"
                ? message.cited_article
                : undefined,
          docUriOrNodeUri:
            typeof message.docUriOrNodeUri === "string"
              ? message.docUriOrNodeUri
              : typeof message.doc_uri_or_node_uri === "string"
                ? message.doc_uri_or_node_uri
                : undefined,
          vertical: typeof message.vertical === "string" ? message.vertical : undefined,
          liveVerify:
            typeof message.liveVerify === "boolean"
              ? message.liveVerify
              : typeof message.live_verify === "boolean"
                ? message.live_verify
                : undefined,
          nodeUri:
            typeof message.nodeUri === "string"
              ? message.nodeUri
              : typeof message.node_uri === "string"
                ? message.node_uri
                : undefined,
          docUri:
            typeof message.docUri === "string"
              ? message.docUri
              : typeof message.doc_uri === "string"
                ? message.doc_uri
                : undefined,
          dateA:
            typeof message.dateA === "string"
              ? message.dateA
              : typeof message.date_a === "string"
                ? message.date_a
                : undefined,
          dateB:
            typeof message.dateB === "string"
              ? message.dateB
              : typeof message.date_b === "string"
                ? message.date_b
                : undefined,
          sinceDate:
            typeof message.sinceDate === "string"
              ? message.sinceDate
              : typeof message.since_date === "string"
                ? message.since_date
                : undefined,
          periodYm:
            typeof message.periodYm === "string"
              ? message.periodYm
              : typeof message.period_ym === "string"
                ? message.period_ym
                : undefined,
          entityProfile:
            message.entityProfile && typeof message.entityProfile === "object"
              ? message.entityProfile
              : message.entity_profile && typeof message.entity_profile === "object"
                ? message.entity_profile
                : undefined,
          entityProfileId:
            typeof message.entityProfileId === "string"
              ? message.entityProfileId
              : typeof message.entity_profile_id === "string"
                ? message.entity_profile_id
                : undefined,
          projectId:
            typeof message.projectId === "string"
              ? message.projectId
              : typeof message.project_id === "string"
                ? message.project_id
                : undefined,
          baseUrl,
          apiKey: storedConfig.apiKey,
          requestId,
        });
        const sanitizedResult = sanitizeForSession(rawResult);

        try {
          await chromeApi.storage.session.set({
            [STORAGE_KEYS.LAST_RESULT]: {
              requestId,
              mode,
              query: redactSecrets(query),
              result: sanitizedResult,
              updatedAt: nowIso(),
            },
          });
        } catch (storageErr) {
          if (typeof deps.onError === "function") {
            deps.onError(sanitizeError(storageErr));
          }
        }

        return { ok: true, requestId, data: sanitizedResult };
      }

      case MESSAGE_TYPES.SCAN_COMPLIANCE: {
        const text =
          typeof message.text === "string"
            ? message.text.trim()
            : typeof message.query === "string"
              ? message.query.trim()
              : typeof message.selectionText === "string"
                ? message.selectionText.trim()
                : "";
        if (!text) {
          return { ok: false, error: "Compliance scan text must be a non-empty string." };
        }
        const rawAsOfDate =
          typeof message.asOfDate === "string" && message.asOfDate.trim()
            ? message.asOfDate.trim()
            : typeof message.as_of_date === "string" && message.as_of_date.trim()
              ? message.as_of_date.trim()
              : undefined;
        if (rawAsOfDate !== undefined && !isValidIsoDate(rawAsOfDate)) {
          return {
            ok: false,
            error: "Invalid asOfDate/as_of_date (expected YYYY-MM-DD).",
          };
        }
        const storedConfig = await readStoredConfig();
        const requestId =
          typeof message.requestId === "string" && message.requestId.trim()
            ? message.requestId.trim()
            : generateRequestId();
        const rawScan = await performLookup({
          query: text,
          mode: "dos-law-compliance",
          tab: "compliance",
          action: "compliance_scan",
          vertical: typeof message.vertical === "string" ? message.vertical : "all",
          asOfDate: rawAsOfDate,
          liveVerify:
            typeof message.liveVerify === "boolean"
              ? message.liveVerify
              : typeof message.live_verify === "boolean"
                ? message.live_verify
                : false,
          baseUrl: storedConfig.baseUrl,
          apiKey: storedConfig.apiKey,
          requestId,
        });
        const sanitizedScan = sanitizeForSession(rawScan);
        return { ok: true, requestId, data: sanitizedScan };
      }

      case MESSAGE_TYPES.DOWNLOAD_TEMPLATE_DOCX: {
        const rawTemplateId =
          typeof message.templateId === "string"
            ? message.templateId.trim()
            : typeof message.id === "string"
              ? message.id.trim()
              : "";
        if (!isValidCuratedTemplateId(rawTemplateId)) {
          return {
            ok: false,
            error: "Invalid curated template id (expected curated:<slug>).",
          };
        }

        const storedConfig = await readStoredConfig();
        const requestId =
          typeof message.requestId === "string" && message.requestId.trim()
            ? message.requestId.trim()
            : generateRequestId();
        const client = createDosLawExtensionClient({
          baseUrl: toApiV1BaseUrl(storedConfig.baseUrl),
          apiKey: storedConfig.apiKey,
          fetchImpl: deps.fetchImpl,
        });
        const download = await client.downloadTemplateDocx(rawTemplateId, {
          requestId,
        });
        return {
          ok: true,
          requestId: download.requestId,
          contentType: download.contentType,
          contentDisposition: download.contentDisposition,
          filename: download.filename ?? `${rawTemplateId.slice("curated:".length)}.docx`,
          base64: uint8ArrayToBase64(download.bytes),
          byteLength: download.bytes.byteLength,
        };
      }

      default:
        return { ok: false, error: "Unsupported message type." };
    }
  }

  function handleMessage(message, sender, sendResponse) {
    (async () => {
      try {
        const response = await processMessage(message, sender);
        sendResponse(response);
      } catch (err) {
        sendResponse({
          ok: false,
          error: sanitizeError(err),
        });
      }
    })();
    return true;
  }

  chromeApi.runtime.onInstalled.addListener(handleInstalled);
  chromeApi.contextMenus.onClicked.addListener(handleContextMenuClick);
  chromeApi.alarms.onAlarm.addListener(handleAlarm);
  chromeApi.runtime.onMessage.addListener(handleMessage);

  return {
    handleInstalled,
    handleContextMenuClick,
    handleAlarm,
    handleMessage,
  };
}

if (globalThis.chrome?.runtime?.id) {
  registerServiceWorker(globalThis.chrome);
}
