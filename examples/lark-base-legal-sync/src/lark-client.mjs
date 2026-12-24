/**
 * Zero-dependency Lark Open Platform Bitable v1 API
 * (`https://open.larksuite.com/open-apis/bitable/v1/`) client and deterministic
 * idempotent batch upsert builder (up to 500 records per `batch_create` /
 * `batch_update` call) for a Lark Base Legal Register compliance table.
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_LARK_API_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchJsonStrict,
  redactSecrets,
  sanitizeDvcqgUrl,
  sanitizeOfficialLegalUrl,
  validateIsoDate,
  validateLarkApiBaseUrl,
  validateLarkAppId,
  validateLarkBitableAppToken,
  validateLarkBitableRecordId,
  validateLarkBitableTableId,
} from "./security.mjs";

export const LARK_MAX_BATCH_SIZE = 500;
export const LARK_MAX_LIST_PAGES = 100;
export const LARK_MAX_SHORT_TEXT = 500;
export const LARK_MAX_LONG_TEXT = 50_000;
const LARK_TOKEN_EXPIRED_CODES = new Set([99991663, 99991668]);

const COMPLIANCE_STATUS_MAP = Object.freeze({
  effective: "Effective",
  amended: "Amended",
  expired: "Expired",
  not_yet_effective: "Not Yet Effective",
  drift_alert: "Drift Alert",
  tariff_active: "Tariff Active",
  action_required: "Action Required",
});

/**
 * Resolves a safe Source URL strictly matching the item type's allowlist.
 */
function resolveSafeSourceUrl(record) {
  if (!record?.sourceUrl) return null;
  if (record.itemType === "TTHC Procedure") {
    return sanitizeDvcqgUrl(record.sourceUrl);
  }
  return sanitizeOfficialLegalUrl(record.sourceUrl);
}

/**
 * Converts a validated `YYYY-MM-DD` ISO date into Unix epoch milliseconds (UTC midnight)
 * as required by Lark Base (Bitable) Date columns (`type: 5`).
 */
export function isoDateToLarkTimestampMs(rawIsoDate) {
  if (!rawIsoDate) return null;
  const iso = validateIsoDate(String(rawIsoDate), "as_of_date");
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/**
 * Extracts plain text from a Lark Bitable text cell value, supporting both
 * plain string responses and rich-text segment arrays (`[{ text, type }]`).
 */
export function extractLarkTextField(rawValue) {
  if (typeof rawValue === "string") {
    return rawValue.trim();
  }
  if (Array.isArray(rawValue)) {
    return rawValue
      .map((seg) => {
        if (typeof seg === "string") return seg;
        if (seg && typeof seg === "object" && typeof seg.text === "string") return seg.text;
        return "";
      })
      .join("")
      .trim();
  }
  return "";
}

/**
 * Computes a deterministic SHA-256 hash over the normalized legal state fields
 * (strictly excluding volatile query metadata such as `asOfDate`) so consecutive
 * daily runs with unchanged legal state skip redundant `batch_update` calls.
 */
export function computeSyncHash(record) {
  const canonical = {
    externalKey: String(record.externalKey || ""),
    itemType: String(record.itemType || ""),
    name: String(record.name || record.title || record.reference || ""),
    reference: String(record.reference || ""),
    owner: String(record.owner || ""),
    complianceStatus: COMPLIANCE_STATUS_MAP[record.effectivenessStatus] || "Action Required",
    hasDriftAlert: Boolean(record.hasDriftAlert),
    driftSummary: String(record.driftSummary || ""),
    validRange: String(record.validRange || ""),
    tariffSummary: String(record.tariffSummary || ""),
    sourceUrl: resolveSafeSourceUrl(record),
  };
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

/**
 * Builds an idempotent Lark Base (Bitable) record `fields` object for the Legal Register table.
 */
export function buildLarkRecordFields(record, syncHash = computeSyncHash(record)) {
  const name = String(record.name || record.title || record.reference || record.externalKey || "Untitled")
    .trim()
    .slice(0, LARK_MAX_SHORT_TEXT);
  const complianceStatus = COMPLIANCE_STATUS_MAP[record.effectivenessStatus] || "Action Required";
  const safeSourceUrl = resolveSafeSourceUrl(record);
  const bilingualDisclaimerText = `EN: ${BILINGUAL_DISCLAIMER.en}\nVI: ${BILINGUAL_DISCLAIMER.vi}`;

  return {
    Name: name,
    "External Key": String(record.externalKey || "").trim().slice(0, LARK_MAX_SHORT_TEXT),
    "Item Type": String(record.itemType || "Law"),
    Reference: String(record.reference || "").trim().slice(0, LARK_MAX_SHORT_TEXT),
    Owner: String(record.owner || "Unassigned").trim().slice(0, LARK_MAX_SHORT_TEXT),
    "Compliance Status": complianceStatus,
    "Drift Alert": Boolean(record.hasDriftAlert),
    "Drift Summary": String(record.driftSummary || "").trim().slice(0, LARK_MAX_LONG_TEXT),
    "As Of Date": record.asOfDate ? isoDateToLarkTimestampMs(record.asOfDate) : null,
    "Valid Range": String(record.validRange || "N/A").trim().slice(0, LARK_MAX_SHORT_TEXT),
    "Tariff Summary": String(record.tariffSummary || "").trim().slice(0, LARK_MAX_LONG_TEXT),
    "Source URL": safeSourceUrl ? { text: safeSourceUrl, link: safeSourceUrl } : null,
    "Sync Hash": String(syncHash),
    Disclaimer: bilingualDisclaimerText,
  };
}

/**
 * Splits an array into deterministic chunks of at most `batchSize` (default 500 for Lark Bitable).
 */
export function chunkRecords(items, batchSize = LARK_MAX_BATCH_SIZE) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > LARK_MAX_BATCH_SIZE) {
    throw new Error(`Lark Bitable batchSize must be an integer between 1 and ${LARK_MAX_BATCH_SIZE}`);
  }
  const chunks = [];
  for (let i = 0; i < items.length; i += batchSize) {
    chunks.push(items.slice(i, i + batchSize));
  }
  return chunks;
}

/**
 * Builds a deterministic idempotent Lark Base (Bitable) batch upsert plan
 * (`batch_create` & `batch_update`, up to 500 records per API call) from normalized
 * records and an optional map of existing Bitable records keyed by `External Key`.
 *
 * `existingIndex`: `Map<string, { recordId: string, syncHash: string }>`
 */
export function buildLarkBatchUpsertPlan(
  records,
  existingIndex = new Map(),
  { batchSize = LARK_MAX_BATCH_SIZE } = {}
) {
  if (!Array.isArray(records)) {
    throw new Error("records must be an array");
  }
  const toCreate = [];
  const toUpdate = [];
  const unchanged = [];
  const seenKeys = new Set();

  for (const record of records) {
    const externalKey = String(record.externalKey || "").trim();
    if (!externalKey) {
      throw new Error("Each Legal Register record must have a non-empty externalKey");
    }
    if (seenKeys.has(externalKey)) {
      throw new Error(`Duplicate External Key in batch plan: "${externalKey}"`);
    }
    seenKeys.add(externalKey);

    const syncHash = computeSyncHash(record);
    const fields = buildLarkRecordFields(record, syncHash);
    const existing = existingIndex instanceof Map ? existingIndex.get(externalKey) : null;
    const rawExistingId = existing?.recordId ?? existing?.id;

    if (existing && typeof rawExistingId === "string") {
      const validRecId = validateLarkBitableRecordId(rawExistingId);
      const existingHash = typeof existing.syncHash === "string" ? existing.syncHash.trim() : "";
      if (existingHash && existingHash === syncHash) {
        unchanged.push({
          action: "unchanged",
          recordId: validRecId,
          externalKey,
          itemType: record.itemType,
          hasDriftAlert: Boolean(record.hasDriftAlert),
          syncHash,
        });
      } else {
        toUpdate.push({
          recordId: validRecId,
          externalKey,
          itemType: record.itemType,
          hasDriftAlert: Boolean(record.hasDriftAlert),
          syncHash,
          payload: { record_id: validRecId, fields },
        });
      }
    } else {
      toCreate.push({
        externalKey,
        itemType: record.itemType,
        hasDriftAlert: Boolean(record.hasDriftAlert),
        syncHash,
        payload: { fields },
      });
    }
  }

  const createBatches = chunkRecords(toCreate, batchSize).map((items) => ({
    items,
    body: {
      records: items.map((item) => item.payload),
    },
  }));

  const updateBatches = chunkRecords(toUpdate, batchSize).map((items) => ({
    items,
    body: {
      records: items.map((item) => item.payload),
    },
  }));

  return {
    toCreate,
    toUpdate,
    unchanged,
    createBatches,
    updateBatches,
  };
}

export class LarkBitableClient {
  #cachedToken = null;
  #tokenExpiresAtMs = 0;

  constructor({
    appId,
    appSecret,
    appToken,
    tableId,
    baseUrl = DEFAULT_LARK_API_BASE_URL,
    batchSize = LARK_MAX_BATCH_SIZE,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    allowLoopback = false,
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.appId = validateLarkAppId(appId);
    const cleanSecret = typeof appSecret === "string" ? appSecret.trim() : "";
    if (!cleanSecret) {
      throw new Error("LARK_APP_SECRET is required for live Lark Open Platform API requests");
    }
    this.appSecret = cleanSecret;
    this.appToken = validateLarkBitableAppToken(appToken);
    this.tableId = validateLarkBitableTableId(tableId);
    this.baseUrl = validateLarkApiBaseUrl(baseUrl, { allowLoopback });
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > LARK_MAX_BATCH_SIZE) {
      throw new Error(`Lark Bitable batchSize must be an integer between 1 and ${LARK_MAX_BATCH_SIZE}`);
    }
    this.batchSize = batchSize;
    this.timeoutMs = timeoutMs;
    this.maxResponseBytes = maxResponseBytes;
    this.fetchImpl = fetchImpl;
  }

  get #tablePath() {
    return `/bitable/v1/apps/${encodeURIComponent(this.appToken)}/tables/${encodeURIComponent(this.tableId)}`;
  }

  #secrets(extra = []) {
    return [this.appId, this.appSecret, this.#cachedToken, ...extra].filter(Boolean);
  }

  /**
   * Exchanges `LARK_APP_ID` + `LARK_APP_SECRET` for an internal `tenant_access_token`
   * (`POST /open-apis/auth/v3/tenant_access_token/internal`) and caches it in memory
   * until 5 minutes before expiry.
   */
  async getTenantAccessToken({ forceRefresh = false } = {}) {
    const now = Date.now();
    if (!forceRefresh && this.#cachedToken && now < this.#tokenExpiresAtMs) {
      return this.#cachedToken;
    }

    const url = `${this.baseUrl}/auth/v3/tenant_access_token/internal`;
    const data = await fetchJsonStrict(url, {
      method: "POST",
      body: {
        app_id: this.appId,
        app_secret: this.appSecret,
      },
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.#secrets(),
      fetchImpl: this.fetchImpl,
    });

    if (
      !data ||
      typeof data !== "object" ||
      data.code !== 0 ||
      typeof data.tenant_access_token !== "string" ||
      !data.tenant_access_token.trim()
    ) {
      const code = typeof data?.code === "number" ? data.code : "unknown";
      const msg = typeof data?.msg === "string" ? data.msg : "missing tenant_access_token";
      throw new Error(
        redactSecrets(
          `Lark auth failed (code=${code}): ${msg}`,
          this.#secrets([data?.tenant_access_token])
        )
      );
    }

    const token = data.tenant_access_token.trim();
    const expireSec = typeof data.expire === "number" && data.expire > 0 ? data.expire : 7200;
    const ttlMs = Math.max(60, expireSec - 300) * 1000;
    this.#cachedToken = token;
    this.#tokenExpiresAtMs = now + ttlMs;
    return token;
  }

  async #bitableRequest(method, pathWithQuery, body = undefined, retried = false) {
    const token = await this.getTenantAccessToken({ forceRefresh: retried });
    const url = `${this.baseUrl}${pathWithQuery}`;
    let data;
    try {
      data = await fetchJsonStrict(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body,
        timeoutMs: this.timeoutMs,
        maxResponseBytes: this.maxResponseBytes,
        secretsToRedact: this.#secrets([token]),
        fetchImpl: this.fetchImpl,
      });
    } catch (err) {
      if (
        !retried &&
        (LARK_TOKEN_EXPIRED_CODES.has(err?.apiCode) || err?.status === 401)
      ) {
        this.#cachedToken = null;
        this.#tokenExpiresAtMs = 0;
        return this.#bitableRequest(method, pathWithQuery, body, true);
      }
      throw err;
    }

    if (!data || typeof data !== "object" || typeof data.code !== "number") {
      throw new Error(
        redactSecrets(`Invalid Lark Bitable response from ${method} ${url}: missing numeric code`, this.#secrets([token]))
      );
    }

    if (LARK_TOKEN_EXPIRED_CODES.has(data.code) && !retried) {
      this.#cachedToken = null;
      this.#tokenExpiresAtMs = 0;
      return this.#bitableRequest(method, pathWithQuery, body, true);
    }

    if (data.code !== 0) {
      const msg = typeof data.msg === "string" ? data.msg : "unknown Lark Bitable error";
      throw new Error(
        redactSecrets(
          `Lark Bitable API error (code=${data.code}) on ${method} ${url}: ${msg}`,
          this.#secrets([token])
        )
      );
    }

    return data.data ?? {};
  }

  /**
   * Lists existing Legal Register records (paginated via `page_token`) and builds an index
   * `Map<externalKey, { recordId, syncHash }>` without filter-formula interpolation.
   */
  async listExistingIndex() {
    const index = new Map();
    let pageToken = null;
    const seenTokens = new Set();
    let pages = 0;

    while (true) {
      pages += 1;
      if (pages > LARK_MAX_LIST_PAGES) {
        throw new Error(`Lark Bitable pagination exceeded maximum allowed pages (${LARK_MAX_LIST_PAGES})`);
      }

      const params = new URLSearchParams();
      params.set("page_size", String(LARK_MAX_BATCH_SIZE));
      params.set("field_names", JSON.stringify(["External Key", "Sync Hash"]));
      if (pageToken) {
        params.set("page_token", pageToken);
      }

      const data = await this.#bitableRequest("GET", `${this.#tablePath}/records?${params.toString()}`);
      const items = Array.isArray(data?.items) ? data.items : [];

      for (const row of items) {
        if (!row || typeof row !== "object" || typeof row.record_id !== "string") continue;
        const key = extractLarkTextField(row.fields?.["External Key"]);
        if (!key || index.has(key)) continue;
        const syncHash = extractLarkTextField(row.fields?.["Sync Hash"]);
        index.set(key, {
          recordId: validateLarkBitableRecordId(row.record_id),
          syncHash,
        });
      }

      if (data?.has_more === true) {
        const nextToken = typeof data.page_token === "string" ? data.page_token.trim() : "";
        if (!nextToken || seenTokens.has(nextToken)) {
          throw new Error("Lark Bitable pagination returned invalid or repeated page_token");
        }
        seenTokens.add(nextToken);
        pageToken = nextToken;
      } else {
        break;
      }
    }

    return index;
  }

  /**
   * Idempotently batch-upserts Legal Register records into Lark Base (Bitable):
   * - Lists existing `(External Key -> { recordId, syncHash })` via paginated GET.
   * - Skips records whose `Sync Hash` matches (`action: "unchanged"`, 0 `batch_update` calls).
   * - Batches creates (`records/batch_create`) and updates (`records/batch_update`) in chunks of at most `batchSize` (<= 500).
   */
  async batchUpsertRegisterItems(records) {
    const existingIndex = await this.listExistingIndex();
    const plan = buildLarkBatchUpsertPlan(records, existingIndex, {
      batchSize: this.batchSize,
    });

    const results = [...plan.unchanged];
    const errors = [];

    for (const batch of plan.createBatches) {
      try {
        const created = await this.#bitableRequest("POST", `${this.#tablePath}/records/batch_create`, batch.body);
        const createdRows = Array.isArray(created?.records) ? created.records : [];
        for (let i = 0; i < batch.items.length; i += 1) {
          const item = batch.items[i];
          const matchedRow =
            createdRows.find((r) => extractLarkTextField(r?.fields?.["External Key"]) === item.externalKey) ||
            createdRows[i];
          results.push({
            action: "created",
            recordId: matchedRow?.record_id || null,
            externalKey: item.externalKey,
            itemType: item.itemType,
            hasDriftAlert: item.hasDriftAlert,
            syncHash: item.syncHash,
          });
        }
      } catch (err) {
        const message = redactSecrets(err?.message || String(err), this.#secrets());
        for (const item of batch.items) {
          errors.push({
            externalKey: item.externalKey,
            itemType: item.itemType,
            message,
          });
        }
      }
    }

    for (const batch of plan.updateBatches) {
      try {
        const updated = await this.#bitableRequest("POST", `${this.#tablePath}/records/batch_update`, batch.body);
        const updatedRows = Array.isArray(updated?.records) ? updated.records : [];
        for (let i = 0; i < batch.items.length; i += 1) {
          const item = batch.items[i];
          const matchedRow = updatedRows.find((r) => r?.record_id === item.recordId) || updatedRows[i];
          results.push({
            action: "updated",
            recordId: matchedRow?.record_id || item.recordId,
            externalKey: item.externalKey,
            itemType: item.itemType,
            hasDriftAlert: item.hasDriftAlert,
            syncHash: item.syncHash,
          });
        }
      } catch (err) {
        const message = redactSecrets(err?.message || String(err), this.#secrets());
        for (const item of batch.items) {
          errors.push({
            externalKey: item.externalKey,
            itemType: item.itemType,
            message,
          });
        }
      }
    }

    // Preserve deterministic input ordering in results
    const order = new Map(records.map((rec, idx) => [String(rec.externalKey || "").trim(), idx]));
    results.sort((a, b) => (order.get(a.externalKey) ?? 0) - (order.get(b.externalKey) ?? 0));

    return {
      results,
      errors,
      batchStats: {
        createBatchCount: plan.createBatches.length,
        updateBatchCount: plan.updateBatches.length,
      },
    };
  }
}
