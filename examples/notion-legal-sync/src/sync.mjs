/**
 * Watchlist sync orchestrator for DOS Legal Core -> Notion Legal Register.
 *
 * Supports:
 * - Offline dry-run (`offline: true`): zero network requests, builds full Notion upsert
 *   payloads & drift alerts from deterministic local fixture snapshots.
 * - Live dry-run (`dryRun: true`): fetches live data from `https://api.dos.ai/v1/law`,
 *   builds Notion upsert payloads without writing to Notion.
 * - Live sync (`dryRun: false`, `offline: false`): fetches from DOS Legal Core and
 *   idempotently upserts rows into Notion.
 *
 * @license Apache-2.0
 */

import { DosLawClient, EFFECTIVENESS_LABELS_VI, formatValidRange } from "./dos-client.mjs";
import { buildNotionUpsertPayload, NotionLegalRegisterClient } from "./notion-client.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_NOTION_API_BASE_URL,
  normalizeHsCode,
  redactSecrets,
  sanitizeDvcqgUrl,
  sanitizeOfficialLegalUrl,
  validateCanonicalUri,
  validateHsRegime,
  validateIsoDate,
  validateNotionDatabaseId,
  validateProcedureCodeOrSlug,
} from "./security.mjs";

const FALLBACK_DRY_RUN_DB_ID = "00000000-0000-0000-0000-000000000000";
const VIETNAM_TIMEZONE = "Asia/Ho_Chi_Minh";

const ALLOWED_WATCHLIST_KEYS = new Set(["as_of_date", "laws", "procedures", "hs_codes"]);

/**
 * Formats a Date as YYYY-MM-DD in Vietnam time (Asia/Ho_Chi_Minh, UTC+7)
 * so runs before 07:00 Vietnam time evaluate today's Vietnam calendar date.
 */
export function formatVietnamIsoDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: VIETNAM_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

/**
 * Validates and normalizes a watchlist configuration object.
 */
export function validateWatchlist(watchlist, overrideAsOfDate = null, now = new Date()) {
  if (!watchlist || typeof watchlist !== "object" || Array.isArray(watchlist)) {
    throw new Error("Watchlist must be a JSON object");
  }

  for (const key of Object.keys(watchlist)) {
    if (!ALLOWED_WATCHLIST_KEYS.has(key)) {
      throw new Error(`Unknown watchlist key "${key}" (allowed: as_of_date, laws, procedures, hs_codes)`);
    }
  }

  for (const section of ["laws", "procedures", "hs_codes"]) {
    if (watchlist[section] !== undefined && !Array.isArray(watchlist[section])) {
      throw new Error(`watchlist.${section} must be an array when present`);
    }
  }

  const todayIso = formatVietnamIsoDate(now);
  const asOfDate = validateIsoDate(
    overrideAsOfDate || watchlist.as_of_date || todayIso,
    "as_of_date"
  );

  const laws = (watchlist.laws || []).map((entry, idx) => {
    if (!entry || typeof entry !== "object") {
      throw new Error(`watchlist.laws[${idx}] must be an object`);
    }
    const uri = validateCanonicalUri(entry.uri);
    return {
      uri,
      label: typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : uri,
      owner: typeof entry.owner === "string" ? entry.owner.trim() : "Legal",
    };
  });

  const procedures = (watchlist.procedures || []).map(
    (entry, idx) => {
      if (!entry || typeof entry !== "object") {
        throw new Error(`watchlist.procedures[${idx}] must be an object`);
      }
      const code = validateProcedureCodeOrSlug(entry.code);
      return {
        code,
        label: typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : null,
        owner: typeof entry.owner === "string" ? entry.owner.trim() : "Compliance",
      };
    }
  );

  const hsCodes = (watchlist.hs_codes || []).map(
    (entry, idx) => {
      if (!entry || typeof entry !== "object") {
        throw new Error(`watchlist.hs_codes[${idx}] must be an object`);
      }
      const code = normalizeHsCode(entry.code);
      const regime = validateHsRegime(entry.regime);
      return {
        code,
        rawCode: String(entry.code).trim(),
        regime,
        label: typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : null,
        owner: typeof entry.owner === "string" ? entry.owner.trim() : "Customs",
      };
    }
  );

  if (laws.length + procedures.length + hsCodes.length === 0) {
    throw new Error("Watchlist must contain at least one item in laws, procedures, or hs_codes");
  }

  return { asOfDate, laws, procedures, hsCodes };
}

/**
 * E-invoice decree lifecycle used by the offline fixtures (parity with `#703` / PR #705):
 * Decrees 123/2020/NĐ-CP and 70/2025/NĐ-CP stay in force through 2026-06-30 and are replaced
 * by Decree 254/2026/NĐ-CP from 2026-07-01.
 */
const DECREE_254_2026_EFFECTIVE_DATE = "2026-07-01";
const DECREE_70_2025_EFFECTIVE_DATE = "2025-06-01";
const OFFLINE_EINVOICE_STATUTES = Object.freeze([
  Object.freeze({
    docNumber: "123/2020/NĐ-CP",
    uris: Object.freeze(["vn/nd/2020/123-nd-cp", "vn/nd/2020/123-2020-nd-cp"]),
    validRange: Object.freeze(["2022-07-01", DECREE_254_2026_EFFECTIVE_DATE]),
    amendedFrom: DECREE_70_2025_EFFECTIVE_DATE,
  }),
  Object.freeze({
    docNumber: "70/2025/NĐ-CP",
    uris: Object.freeze(["vn/nd/2025/70-nd-cp", "vn/nd/2025/70-2025-nd-cp"]),
    validRange: Object.freeze([DECREE_70_2025_EFFECTIVE_DATE, DECREE_254_2026_EFFECTIVE_DATE]),
  }),
  Object.freeze({
    docNumber: "01/VBHN-BTC",
    consolidates: "123/2020/NĐ-CP",
    uris: Object.freeze(["vn/vbhn/2024/01-vbhn-btc"]),
    validRange: Object.freeze(["2024-01-01", DECREE_254_2026_EFFECTIVE_DATE]),
  }),
  Object.freeze({
    docNumber: "254/2026/NĐ-CP",
    uris: Object.freeze(["vn/nd/2026/254-nd-cp", "vn/nd/2026/254-2026-nd-cp"]),
    validRange: Object.freeze([DECREE_254_2026_EFFECTIVE_DATE, null]),
  }),
]);

/**
 * Resolves the offline status of an e-invoice decree (or one of its articles) at `asOfDate`.
 * Returns null when the URI is not one of the e-invoice statutes above.
 */
function resolveOfflineEinvoiceStatute(uri, asOfDate) {
  const statute = OFFLINE_EINVOICE_STATUTES.find((entry) =>
    entry.uris.some((base) => uri === base || uri.startsWith(`${base}/`))
  );
  if (!statute) return null;

  const { docNumber, consolidates, validRange, amendedFrom } = statute;
  const [start, end] = validRange;
  if (asOfDate < start) {
    return {
      status: "not_yet_effective",
      validRange,
      driftSummary: `Offline dry-run sample: ${docNumber} not yet effective (Chưa có hiệu lực) — takes effect ${start}.`,
    };
  }
  if (end && asOfDate >= end) {
    const subject = consolidates ? `underlying decree ${consolidates} ` : "";
    return {
      status: "expired",
      validRange,
      driftSummary:
        `[expired] ${docNumber}: Offline dry-run sample — ${subject}expired (Hết hiệu lực), replaced by 254/2026/NĐ-CP ` +
        `(vn/nd/2026/254-nd-cp) effective ${end}; Art. 44(2) paper-receipt transitional exception applies through 2026-12-31.`,
    };
  }
  if (amendedFrom && asOfDate >= amendedFrom) {
    return {
      status: "amended",
      validRange,
      driftSummary: `Offline dry-run sample: Status amended (Sửa đổi một phần) by 70/2025/NĐ-CP effective ${amendedFrom} — verify amended clauses via live sync.`,
    };
  }
  return {
    status: "effective",
    validRange,
    driftSummary: "Offline dry-run sample: Effective at as_of_date.",
  };
}

/**
 * Generates deterministic offline fixture records so users and CI can preview
 * full Notion upsert payloads without API keys or internet access.
 */
function buildOfflineLawRecord(item, asOfDate) {
  const einvoiceStatute = resolveOfflineEinvoiceStatute(item.uri, asOfDate);
  const status = einvoiceStatute?.status ?? "effective";
  return {
    itemType: "Law",
    externalKey: `law:${item.uri}`,
    name: item.label,
    reference: item.uri,
    owner: item.owner,
    asOfDate,
    effectivenessStatus: status,
    effectivenessStatusVi: EFFECTIVENESS_LABELS_VI[status],
    validRange: formatValidRange(einvoiceStatute?.validRange ?? ["2022-07-01", null]),
    hasDriftAlert: status !== "effective",
    driftSummary: einvoiceStatute?.driftSummary ?? "Offline dry-run sample: Effective at as_of_date.",
    tariffSummary: "",
    sourceUrl: null,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

function buildOfflineProcedureRecord(item, asOfDate) {
  return {
    itemType: "TTHC Procedure",
    externalKey: `tthc:${item.code}`,
    name: item.label || item.code,
    reference: item.code,
    owner: item.owner,
    asOfDate,
    effectivenessStatus: "drift_alert",
    validRange: "2024-01-01 -> present",
    hasDriftAlert: true,
    driftSummary:
      "[expired] 01/2021/NĐ-CP: Offline dry-run sample drift alert — linked decree expired (replaced by 168/2025/NĐ-CP from 2025-07-01); verify on DVCQG.",
    tariffSummary: "",
    sourceUrl: sanitizeDvcqgUrl(
      `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(item.code)}`
    ),
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

function buildOfflineHsRecord(item, asOfDate) {
  const regimeLabel = item.regime || "EVFTA";
  return {
    itemType: "HS / FTA Tariff",
    externalKey: `hs:${item.code}:${item.regime || "ALL"}`,
    name: item.label || `HS ${item.rawCode || item.code}`,
    reference: item.rawCode || item.code,
    owner: item.owner,
    asOfDate,
    effectivenessStatus: "tariff_active",
    validRange: formatValidRange(["2026-01-01", "2026-12-31"]),
    hasDriftAlert: false,
    driftSummary: "Offline dry-run sample: Active Vietnam tariff schedule.",
    tariffSummary: `Requested ${regimeLabel}: 0% (C/O EUR.1) | MFN: 15% | Best FTA: ${regimeLabel}: 0%`,
    sourceUrl: sanitizeOfficialLegalUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"),
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

/**
 * Syncs a watchlist from DOS Legal Core into a Notion Legal Register database.
 */
export async function syncWatchlistToNotion({
  watchlist,
  asOfDate = null,
  dryRun = false,
  offline = false,
  dosApiKey = "",
  dosBaseUrl = DEFAULT_DOS_LAW_BASE_URL,
  notionToken = "",
  notionDatabaseId = FALLBACK_DRY_RUN_DB_ID,
  notionBaseUrl = DEFAULT_NOTION_API_BASE_URL,
  allowLoopback = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  const normalized = validateWatchlist(watchlist, asOfDate);
  const effectiveDryRun = Boolean(dryRun || offline);
  const canonicalDbId = validateNotionDatabaseId(notionDatabaseId || FALLBACK_DRY_RUN_DB_ID);
  const secretsToRedact = [dosApiKey, notionToken].filter(Boolean);

  const dosClient = offline
    ? null
    : new DosLawClient({
        apiKey: dosApiKey,
        baseUrl: dosBaseUrl,
        allowLoopback,
        fetchImpl,
      });

  const notionClient = effectiveDryRun
    ? null
    : new NotionLegalRegisterClient({
        token: notionToken,
        databaseId: canonicalDbId,
        baseUrl: notionBaseUrl,
        allowLoopback,
        fetchImpl,
      });

  const records = [];
  const errors = [];

  for (const law of normalized.laws) {
    try {
      if (offline) {
        records.push(buildOfflineLawRecord(law, normalized.asOfDate));
      } else {
        const fetched = await dosClient.checkEffectiveness(law.uri, normalized.asOfDate);
        records.push({ ...fetched, name: law.label, owner: law.owner });
      }
    } catch (err) {
      errors.push({
        externalKey: `law:${law.uri}`,
        itemType: "Law",
        message: redactSecrets(err?.message || String(err), secretsToRedact),
      });
    }
  }

  for (const proc of normalized.procedures) {
    try {
      if (offline) {
        records.push(buildOfflineProcedureRecord(proc, normalized.asOfDate));
      } else {
        const fetched = await dosClient.getProcedureDetail(proc.code, normalized.asOfDate);
        records.push({
          ...fetched,
          name: proc.label || fetched.title,
          owner: proc.owner,
        });
      }
    } catch (err) {
      errors.push({
        externalKey: `tthc:${proc.code}`,
        itemType: "TTHC Procedure",
        message: redactSecrets(err?.message || String(err), secretsToRedact),
      });
    }
  }

  for (const hs of normalized.hsCodes) {
    try {
      if (offline) {
        records.push(buildOfflineHsRecord(hs, normalized.asOfDate));
      } else {
        const fetched = await dosClient.getHsCodeDetail(hs.code, {
          regime: hs.regime,
          asOfDate: normalized.asOfDate,
        });
        records.push({
          ...fetched,
          name: hs.label || fetched.title,
          owner: hs.owner,
        });
      }
    } catch (err) {
      errors.push({
        externalKey: `hs:${hs.code}:${hs.regime || "ALL"}`,
        itemType: "HS / FTA Tariff",
        message: redactSecrets(err?.message || String(err), secretsToRedact),
      });
    }
  }

  const results = [];
  const counts = {
    total: records.length,
    created: 0,
    updated: 0,
    unchanged: 0,
    dryRun: 0,
    driftAlerts: 0,
    errors: errors.length,
  };

  for (const record of records) {
    if (record.hasDriftAlert) {
      counts.driftAlerts += 1;
    }

    if (effectiveDryRun) {
      const upsert = buildNotionUpsertPayload(canonicalDbId, record);
      counts.dryRun += 1;
      results.push({
        action: offline ? "offline_dry_run" : "dry_run",
        externalKey: upsert.externalKey,
        itemType: record.itemType,
        hasDriftAlert: Boolean(record.hasDriftAlert),
        syncHash: upsert.syncHash,
        payload: upsert.createPayload,
      });
    } else {
      try {
        const outcome = await notionClient.upsertRegisterItem(record);
        counts[outcome.action] = (counts[outcome.action] || 0) + 1;
        results.push({
          ...outcome,
          itemType: record.itemType,
          hasDriftAlert: Boolean(record.hasDriftAlert),
        });
      } catch (err) {
        counts.errors += 1;
        errors.push({
          externalKey: record.externalKey,
          itemType: record.itemType,
          message: redactSecrets(err?.message || String(err), secretsToRedact),
        });
      }
    }
  }

  return {
    mode: offline ? "offline_dry_run" : effectiveDryRun ? "dry_run" : "live",
    asOfDate: normalized.asOfDate,
    databaseId: canonicalDbId,
    counts,
    results,
    errors,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}
