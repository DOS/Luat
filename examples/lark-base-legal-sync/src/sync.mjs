/**
 * Watchlist sync orchestrator for DOS Legal Core -> Lark Base (Bitable) Legal Register.
 *
 * Supports:
 * - Offline dry-run (`offline: true`): zero network requests, builds full Lark Bitable batch
 *   upsert payloads & drift alerts from deterministic local `#545`-aligned fixtures.
 * - Live dry-run (`dryRun: true`): fetches live data from `https://api.dos.ai/v1/law`,
 *   builds Lark Bitable batch upsert payloads without writing to Lark Base.
 * - Live sync (`dryRun: false`, `offline: false`): fetches from DOS Legal Core and
 *   idempotently batch-upserts rows into Lark Base (`batch_create`/`batch_update`, up to 500 records per call).
 *
 * @license Apache-2.0
 */

import { DosLawClient, EFFECTIVENESS_LABELS_VI, formatValidRange } from "./dos-client.mjs";
import {
  LARK_MAX_BATCH_SIZE,
  LarkBitableClient,
  buildLarkBatchUpsertPlan,
} from "./lark-client.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_DOS_LAW_BASE_URL,
  DEFAULT_LARK_API_BASE_URL,
  normalizeHsCode,
  redactSecrets,
  sanitizeDvcqgUrl,
  sanitizeOfficialLegalUrl,
  validateCanonicalUri,
  validateHsRegime,
  validateIsoDate,
  validateLarkBitableAppToken,
  validateLarkBitableTableId,
  validateProcedureCodeOrSlug,
} from "./security.mjs";

const FALLBACK_DRY_RUN_APP_TOKEN = "bascn00000000000000";
const FALLBACK_DRY_RUN_TABLE_ID = "tbl00000000000000";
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
 * Validates and normalizes a watchlist configuration object, rejecting unknown keys,
 * invalid identifiers, empty watchlists, and duplicate external keys.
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

  const seenKeys = new Set();
  const trackKey = (externalKey) => {
    if (seenKeys.has(externalKey)) {
      throw new Error(`Duplicate watchlist item for External Key "${externalKey}"`);
    }
    seenKeys.add(externalKey);
  };

  const laws = (watchlist.laws || []).map((entry, idx) => {
    if (!entry || typeof entry !== "object") {
      throw new Error(`watchlist.laws[${idx}] must be an object`);
    }
    const uri = validateCanonicalUri(entry.uri);
    trackKey(`law:${uri}`);
    return {
      uri,
      label: typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : uri,
      owner: typeof entry.owner === "string" && entry.owner.trim() ? entry.owner.trim() : "Legal",
    };
  });

  const procedures = (watchlist.procedures || []).map((entry, idx) => {
    if (!entry || typeof entry !== "object") {
      throw new Error(`watchlist.procedures[${idx}] must be an object`);
    }
    const code = validateProcedureCodeOrSlug(entry.code);
    trackKey(`tthc:${code}`);
    return {
      code,
      label: typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : null,
      owner: typeof entry.owner === "string" && entry.owner.trim() ? entry.owner.trim() : "Compliance",
    };
  });

  const hsCodes = (watchlist.hs_codes || []).map((entry, idx) => {
    if (!entry || typeof entry !== "object") {
      throw new Error(`watchlist.hs_codes[${idx}] must be an object`);
    }
    const code = normalizeHsCode(entry.code);
    const regime = validateHsRegime(entry.regime);
    trackKey(`hs:${code}:${regime || "ALL"}`);
    return {
      code,
      rawCode: String(entry.code).trim(),
      regime,
      label: typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : null,
      owner: typeof entry.owner === "string" && entry.owner.trim() ? entry.owner.trim() : "Customs",
    };
  });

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
 * Generates deterministic offline fixture records aligned with #545 so users and CI
 * can preview full Lark Base (Bitable) batch upsert payloads without API keys or internet access.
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
  const safeDvcqgUrl = sanitizeDvcqgUrl(
    `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(item.code)}`
  );

  if (item.code === "1.001193") {
    return {
      itemType: "TTHC Procedure",
      externalKey: "tthc:1.001193",
      name: item.label || "Đăng ký khai sinh",
      reference: "1.001193",
      owner: item.owner,
      asOfDate,
      effectivenessStatus: "effective",
      validRange: "2016-01-01 -> present",
      hasDriftAlert: false,
      driftSummary: "Offline dry-run sample: All 1/1 linked legal bases effective (60/2014/QH13).",
      tariffSummary: "",
      sourceUrl: safeDvcqgUrl,
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }

  if (item.code === "1.004602") {
    return {
      itemType: "TTHC Procedure",
      externalKey: "tthc:1.004602",
      name: item.label || "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
      reference: "1.004602",
      owner: item.owner,
      asOfDate,
      effectivenessStatus: "effective",
      validRange: "2018-01-01 -> present",
      hasDriftAlert: false,
      driftSummary: "Offline dry-run sample: All 1/1 linked legal bases effective (09/2017/QH14).",
      tariffSummary: "",
      sourceUrl: safeDvcqgUrl,
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  }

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
      "[expired] 01/2021/NĐ-CP: Offline dry-run sample drift alert — linked decree expired (replaced by 168/2025/NĐ-CP effective 2025-07-01); verify latest filing checklist on DVCQG.",
    tariffSummary: "",
    sourceUrl: safeDvcqgUrl,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

function buildOfflineHsRecord(item, asOfDate) {
  const tariffParts = ["MFN: 15%", "Best FTA: EVFTA: 0% (C/O EUR.1)"];
  if (item.regime) {
    if (item.regime === "MFN") {
      tariffParts.unshift("Requested MFN: 15%");
    } else if (item.regime === "EVFTA") {
      tariffParts.unshift("Requested EVFTA: 0% (C/O EUR.1)");
    } else {
      tariffParts.unshift(`Requested ${item.regime}: 0%`);
    }
  }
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
    tariffSummary: tariffParts.join(" | "),
    sourceUrl: sanitizeOfficialLegalUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"),
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}

/**
 * Syncs a watchlist from DOS Legal Core into a Lark Base (Bitable) Legal Register table.
 */
export async function syncWatchlistToLarkBase({
  watchlist,
  asOfDate = null,
  dryRun = false,
  offline = false,
  dosApiKey = "",
  dosBaseUrl = DEFAULT_DOS_LAW_BASE_URL,
  larkAppId = "",
  larkAppSecret = "",
  larkAppToken = FALLBACK_DRY_RUN_APP_TOKEN,
  larkTableId = FALLBACK_DRY_RUN_TABLE_ID,
  larkBaseUrl = DEFAULT_LARK_API_BASE_URL,
  batchSize = LARK_MAX_BATCH_SIZE,
  allowLoopback = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  const normalized = validateWatchlist(watchlist, asOfDate);
  const effectiveDryRun = Boolean(dryRun || offline);
  const canonicalAppToken = validateLarkBitableAppToken(larkAppToken || FALLBACK_DRY_RUN_APP_TOKEN);
  const canonicalTableId = validateLarkBitableTableId(larkTableId || FALLBACK_DRY_RUN_TABLE_ID);
  const secretsToRedact = [dosApiKey, larkAppId, larkAppSecret].filter(Boolean);

  const dosClient = offline
    ? null
    : new DosLawClient({
        apiKey: dosApiKey,
        baseUrl: dosBaseUrl,
        allowLoopback,
        fetchImpl,
      });

  const larkClient = effectiveDryRun
    ? null
    : new LarkBitableClient({
        appId: larkAppId,
        appSecret: larkAppSecret,
        appToken: canonicalAppToken,
        tableId: canonicalTableId,
        baseUrl: larkBaseUrl,
        batchSize,
        allowLoopback,
        fetchImpl,
      });

  const records = [];
  const errors = [];
  const seenCanonicalKeys = new Set();

  const pushUniqueRecord = (record, sourceKey) => {
    const canonicalKey = String(record.externalKey || "").trim();
    if (seenCanonicalKeys.has(canonicalKey)) {
      errors.push({
        externalKey: sourceKey || canonicalKey,
        itemType: record.itemType,
        message: `Duplicate canonical External Key "${canonicalKey}" resolved from watchlist entry "${sourceKey || canonicalKey}"; skipped duplicate.`,
      });
      return;
    }
    seenCanonicalKeys.add(canonicalKey);
    records.push(record);
  };

  for (const law of normalized.laws) {
    try {
      if (offline) {
        pushUniqueRecord(buildOfflineLawRecord(law, normalized.asOfDate), `law:${law.uri}`);
      } else {
        const fetched = await dosClient.checkEffectiveness(law.uri, normalized.asOfDate);
        pushUniqueRecord({ ...fetched, name: law.label, owner: law.owner }, `law:${law.uri}`);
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
        pushUniqueRecord(buildOfflineProcedureRecord(proc, normalized.asOfDate), `tthc:${proc.code}`);
      } else {
        const fetched = await dosClient.getProcedureDetail(proc.code, normalized.asOfDate);
        pushUniqueRecord(
          {
            ...fetched,
            name: proc.label || fetched.title,
            owner: proc.owner,
          },
          `tthc:${proc.code}`
        );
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
    const sourceKey = `hs:${hs.code}:${hs.regime || "ALL"}`;
    try {
      if (offline) {
        pushUniqueRecord(buildOfflineHsRecord(hs, normalized.asOfDate), sourceKey);
      } else {
        const fetched = await dosClient.getHsCodeDetail(hs.code, {
          regime: hs.regime,
          asOfDate: normalized.asOfDate,
        });
        pushUniqueRecord(
          {
            ...fetched,
            name: hs.label || fetched.title,
            owner: hs.owner,
          },
          sourceKey
        );
      }
    } catch (err) {
      errors.push({
        externalKey: sourceKey,
        itemType: "HS / FTA Tariff",
        message: redactSecrets(err?.message || String(err), secretsToRedact),
      });
    }
  }

  const counts = {
    total: records.length,
    created: 0,
    updated: 0,
    unchanged: 0,
    dryRun: 0,
    driftAlerts: records.filter((r) => Boolean(r.hasDriftAlert)).length,
    errors: errors.length,
  };

  let results = [];
  let batches = [];
  let batchStats = { createBatchCount: 0, updateBatchCount: 0 };

  if (effectiveDryRun) {
    const plan = buildLarkBatchUpsertPlan(records, new Map(), { batchSize });
    batchStats = {
      createBatchCount: plan.createBatches.length,
      updateBatchCount: 0,
    };
    batches = plan.createBatches.map((b) => b.body);
    results = plan.toCreate.map((item) => {
      counts.dryRun += 1;
      return {
        action: offline ? "offline_dry_run" : "dry_run",
        externalKey: item.externalKey,
        itemType: item.itemType,
        hasDriftAlert: item.hasDriftAlert,
        syncHash: item.syncHash,
        payload: item.payload,
      };
    });
  } else if (records.length > 0) {
    try {
      const outcome = await larkClient.batchUpsertRegisterItems(records);
      results = outcome.results;
      batchStats = outcome.batchStats;
      for (const item of outcome.results) {
        counts[item.action] = (counts[item.action] || 0) + 1;
      }
      for (const err of outcome.errors) {
        counts.errors += 1;
        errors.push({
          ...err,
          message: redactSecrets(err.message, secretsToRedact),
        });
      }
    } catch (err) {
      counts.errors += 1;
      errors.push({
        externalKey: "lark:batch",
        itemType: "Lark Base",
        message: redactSecrets(err?.message || String(err), secretsToRedact),
      });
    }
  }

  return {
    mode: offline ? "offline_dry_run" : effectiveDryRun ? "dry_run" : "live",
    asOfDate: normalized.asOfDate,
    appToken: canonicalAppToken,
    tableId: canonicalTableId,
    counts,
    batchStats,
    batches,
    results,
    errors,
    disclaimer: BILINGUAL_DISCLAIMER,
  };
}
