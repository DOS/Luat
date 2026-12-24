/**
 * Zero-dependency Airtable REST API (`https://api.airtable.com/v0/`) client and
 * deterministic idempotent batch upsert builder (up to 10 records per POST/PATCH call)
 * for a Legal Register base.
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_AIRTABLE_API_BASE_URL,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchJsonStrict,
  sanitizeDvcqgUrl,
  sanitizeOfficialLegalUrl,
  validateAirtableBaseId,
  validateAirtableBaseUrl,
  validateAirtableRecordId,
  validateAirtableTableRef,
} from "./security.mjs";

export const AIRTABLE_MAX_BATCH_SIZE = 10;
export const AIRTABLE_MAX_LIST_PAGES = 100;
export const AIRTABLE_MAX_SHORT_TEXT = 500;
export const AIRTABLE_MAX_LONG_TEXT = 50_000;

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
 * Computes a deterministic SHA-256 hash over the normalized legal state fields
 * (strictly excluding volatile query metadata such as `asOfDate`) so consecutive
 * daily runs with unchanged legal state skip redundant PATCH calls.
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
 * Builds an idempotent Airtable record `fields` object for the Legal Register table.
 */
export function buildAirtableRecordFields(record, syncHash = computeSyncHash(record)) {
  const name = String(record.name || record.title || record.reference || record.externalKey || "Untitled")
    .trim()
    .slice(0, AIRTABLE_MAX_SHORT_TEXT);
  const complianceStatus = COMPLIANCE_STATUS_MAP[record.effectivenessStatus] || "Action Required";
  const safeSourceUrl = resolveSafeSourceUrl(record);
  const bilingualDisclaimerText = `EN: ${BILINGUAL_DISCLAIMER.en}\nVI: ${BILINGUAL_DISCLAIMER.vi}`;

  return {
    Name: name,
    "External Key": String(record.externalKey || "").trim().slice(0, AIRTABLE_MAX_SHORT_TEXT),
    "Item Type": String(record.itemType || "Law"),
    Reference: String(record.reference || "").trim().slice(0, AIRTABLE_MAX_SHORT_TEXT),
    Owner: String(record.owner || "Unassigned").trim().slice(0, AIRTABLE_MAX_SHORT_TEXT),
    "Compliance Status": complianceStatus,
    "Drift Alert": Boolean(record.hasDriftAlert),
    "Drift Summary": String(record.driftSummary || "").trim().slice(0, AIRTABLE_MAX_LONG_TEXT),
    "As Of Date": record.asOfDate ? String(record.asOfDate) : null,
    "Valid Range": String(record.validRange || "N/A").trim().slice(0, AIRTABLE_MAX_SHORT_TEXT),
    "Tariff Summary": String(record.tariffSummary || "").trim().slice(0, AIRTABLE_MAX_LONG_TEXT),
    "Source URL": safeSourceUrl,
    "Sync Hash": String(syncHash),
    Disclaimer: bilingualDisclaimerText,
  };
}

/**
 * Splits an array into deterministic chunks of at most `batchSize` (default 10 for Airtable API).
 */
export function chunkRecords(items, batchSize = AIRTABLE_MAX_BATCH_SIZE) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > AIRTABLE_MAX_BATCH_SIZE) {
    throw new Error(`Airtable batchSize must be an integer between 1 and ${AIRTABLE_MAX_BATCH_SIZE}`);
  }
  const chunks = [];
  for (let i = 0; i < items.length; i += batchSize) {
    chunks.push(items.slice(i, i + batchSize));
  }
  return chunks;
}

/**
 * Builds a deterministic idempotent Airtable batch upsert plan (`POST` & `PATCH`,
 * up to 10 records per API call) from normalized records and an optional map of
 * existing Airtable records keyed by `External Key`.
 *
 * `existingIndex`: `Map<string, { id: string, syncHash: string }>`
 */
export function buildAirtableBatchUpsertPlan(
  records,
  existingIndex = new Map(),
  { batchSize = AIRTABLE_MAX_BATCH_SIZE, typecast = false } = {}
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
    const fields = buildAirtableRecordFields(record, syncHash);
    const existing = existingIndex instanceof Map ? existingIndex.get(externalKey) : null;

    if (existing && typeof existing.id === "string") {
      const validRecId = validateAirtableRecordId(existing.id);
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
          payload: { id: validRecId, fields },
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
      typecast: Boolean(typecast),
    },
  }));

  const updateBatches = chunkRecords(toUpdate, batchSize).map((items) => ({
    items,
    body: {
      records: items.map((item) => item.payload),
      typecast: Boolean(typecast),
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

export class AirtableLegalRegisterClient {
  constructor({
    pat,
    baseId,
    tableName = "Legal Register",
    baseUrl = DEFAULT_AIRTABLE_API_BASE_URL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    allowLoopback = false,
    typecast = false,
    fetchImpl = globalThis.fetch,
  } = {}) {
    const cleanPat = typeof pat === "string" ? pat.trim() : "";
    if (!cleanPat) {
      throw new Error("AIRTABLE_PAT is required for live Airtable API requests");
    }
    this.pat = cleanPat;
    this.baseId = validateAirtableBaseId(baseId);
    this.tableName = validateAirtableTableRef(tableName);
    this.baseUrl = validateAirtableBaseUrl(baseUrl, { allowLoopback });
    this.timeoutMs = timeoutMs;
    this.maxResponseBytes = maxResponseBytes;
    this.typecast = Boolean(typecast);
    this.fetchImpl = fetchImpl;
  }

  get #tablePath() {
    return `/${this.baseId}/${encodeURIComponent(this.tableName)}`;
  }

  async #request(method, pathWithQuery, body = undefined) {
    const url = `${this.baseUrl}${pathWithQuery}`;
    return fetchJsonStrict(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.pat}`,
      },
      body,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: [this.pat],
      fetchImpl: this.fetchImpl,
    });
  }

  /**
   * Lists existing Legal Register records (paginated) and builds an index
   * `Map<externalKey, { id, syncHash }>` without using formula interpolation.
   */
  async listExistingIndex() {
    const index = new Map();
    let offset = null;
    let pages = 0;

    while (true) {
      pages += 1;
      if (pages > AIRTABLE_MAX_LIST_PAGES) {
        throw new Error(`Airtable pagination exceeded maximum allowed pages (${AIRTABLE_MAX_LIST_PAGES})`);
      }

      const params = new URLSearchParams();
      params.append("pageSize", "100");
      params.append("fields[]", "External Key");
      params.append("fields[]", "Sync Hash");
      if (offset) {
        params.append("offset", offset);
      }

      const data = await this.#request("GET", `${this.#tablePath}?${params.toString()}`);
      const rows = Array.isArray(data?.records) ? data.records : [];
      for (const row of rows) {
        if (!row || typeof row !== "object" || typeof row.id !== "string") continue;
        const rawKey = row.fields?.["External Key"];
        const key = typeof rawKey === "string" ? rawKey.trim() : "";
        if (!key || index.has(key)) continue;
        const rawHash = row.fields?.["Sync Hash"];
        index.set(key, {
          id: validateAirtableRecordId(row.id),
          syncHash: typeof rawHash === "string" ? rawHash.trim() : "",
        });
      }

      if (typeof data?.offset === "string" && data.offset.trim()) {
        offset = data.offset.trim();
      } else {
        break;
      }
    }

    return index;
  }

  /**
   * Idempotently batch-upserts Legal Register records into Airtable:
   * - Fetches existing `(External Key -> { id, syncHash })` index via paginated GET.
   * - Skips records whose `Sync Hash` matches (`action: "unchanged"`, 0 PATCH calls).
   * - Batches creates (`POST`) and updates (`PATCH`) in chunks of at most 10 records.
   */
  async batchUpsertRegisterItems(records) {
    const existingIndex = await this.listExistingIndex();
    const plan = buildAirtableBatchUpsertPlan(records, existingIndex, {
      batchSize: AIRTABLE_MAX_BATCH_SIZE,
      typecast: this.typecast,
    });

    const results = [...plan.unchanged];
    const errors = [];

    for (const batch of plan.createBatches) {
      try {
        const created = await this.#request("POST", this.#tablePath, batch.body);
        const createdRows = Array.isArray(created?.records) ? created.records : [];
        for (let i = 0; i < batch.items.length; i += 1) {
          const item = batch.items[i];
          const matchedRow =
            createdRows.find((r) => r?.fields?.["External Key"] === item.externalKey) || createdRows[i];
          results.push({
            action: "created",
            recordId: matchedRow?.id || null,
            externalKey: item.externalKey,
            itemType: item.itemType,
            hasDriftAlert: item.hasDriftAlert,
            syncHash: item.syncHash,
          });
        }
      } catch (err) {
        const message = err?.message || String(err);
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
        const updated = await this.#request("PATCH", this.#tablePath, batch.body);
        const updatedRows = Array.isArray(updated?.records) ? updated.records : [];
        for (let i = 0; i < batch.items.length; i += 1) {
          const item = batch.items[i];
          const matchedRow = updatedRows.find((r) => r?.id === item.recordId) || updatedRows[i];
          results.push({
            action: "updated",
            recordId: matchedRow?.id || item.recordId,
            externalKey: item.externalKey,
            itemType: item.itemType,
            hasDriftAlert: item.hasDriftAlert,
            syncHash: item.syncHash,
          });
        }
      } catch (err) {
        const message = err?.message || String(err);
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
