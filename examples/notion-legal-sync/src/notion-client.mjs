/**
 * Zero-dependency Notion REST API (`https://api.notion.com/v1/`) client and
 * deterministic idempotent upsert payload builder for a Legal Register database.
 *
 * @license Apache-2.0
 */

import { createHash } from "node:crypto";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_NOTION_API_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  fetchJsonStrict,
  sanitizeDvcqgUrl,
  sanitizeOfficialLegalUrl,
  validateNotionBaseUrl,
  validateNotionDatabaseId,
} from "./security.mjs";

export const NOTION_API_VERSION = "2022-06-28";
export const NOTION_MAX_RICH_TEXT_CHUNK = 1900; // Strictly below Notion's 2000-char limit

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
 * Splits a string into Notion `rich_text` chunks <= 1900 chars each.
 */
export function toNotionRichText(value) {
  const str = String(value ?? "").trim();
  if (!str) return [];
  const chunks = [];
  for (let i = 0; i < str.length; i += NOTION_MAX_RICH_TEXT_CHUNK) {
    chunks.push({
      type: "text",
      text: { content: str.slice(i, i + NOTION_MAX_RICH_TEXT_CHUNK) },
    });
  }
  return chunks;
}

/**
 * Extracts plain text from a Notion `rich_text` property array.
 */
export function fromNotionRichText(prop) {
  const items = Array.isArray(prop?.rich_text) ? prop.rich_text : [];
  return items.map((item) => item?.plain_text ?? item?.text?.content ?? "").join("").trim();
}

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
 * Computes a deterministic SHA-256 hash over the normalized compliance fields
 * so unchanged Notion rows are skipped without redundant PATCH calls.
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
    asOfDate: String(record.asOfDate || ""),
    validRange: String(record.validRange || ""),
    tariffSummary: String(record.tariffSummary || ""),
    sourceUrl: resolveSafeSourceUrl(record),
  };
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

/**
 * Builds an idempotent Notion Database Page `properties` object.
 */
export function buildNotionPageProperties(record, syncHash = computeSyncHash(record)) {
  const name = String(record.name || record.title || record.reference || record.externalKey || "Untitled").slice(
    0,
    1900
  );
  const complianceStatus = COMPLIANCE_STATUS_MAP[record.effectivenessStatus] || "Action Required";
  const safeSourceUrl = resolveSafeSourceUrl(record);
  const bilingualDisclaimerText = `EN: ${BILINGUAL_DISCLAIMER.en}\nVI: ${BILINGUAL_DISCLAIMER.vi}`;

  const properties = {
    Name: {
      title: toNotionRichText(name),
    },
    "External Key": {
      rich_text: toNotionRichText(record.externalKey),
    },
    "Item Type": {
      select: { name: String(record.itemType || "Law") },
    },
    Reference: {
      rich_text: toNotionRichText(record.reference),
    },
    Owner: {
      rich_text: toNotionRichText(record.owner || "Unassigned"),
    },
    "Compliance Status": {
      select: { name: complianceStatus },
    },
    "Drift Alert": {
      checkbox: Boolean(record.hasDriftAlert),
    },
    "Drift Summary": {
      rich_text: toNotionRichText(record.driftSummary || ""),
    },
    "As Of Date": record.asOfDate
      ? { date: { start: String(record.asOfDate) } }
      : { date: null },
    "Valid Range": {
      rich_text: toNotionRichText(record.validRange || "N/A"),
    },
    "Tariff Summary": {
      rich_text: toNotionRichText(record.tariffSummary || ""),
    },
    "Source URL": {
      url: safeSourceUrl,
    },
    "Sync Hash": {
      rich_text: toNotionRichText(syncHash),
    },
    Disclaimer: {
      rich_text: toNotionRichText(bilingualDisclaimerText),
    },
  };

  return properties;
}

/**
 * Builds Notion page body blocks (callout with drift alert + bilingual EN/VI disclaimer).
 */
export function buildNotionPageChildren(record) {
  const blocks = [];

  if (record.hasDriftAlert && record.driftSummary) {
    blocks.push({
      object: "block",
      type: "callout",
      callout: {
        icon: { type: "emoji", emoji: "⚠️" },
        color: "red_background",
        rich_text: toNotionRichText(`Legal-Basis / Compliance Drift Alert:\n${record.driftSummary}`),
      },
    });
  }

  blocks.push({
    object: "block",
    type: "callout",
    callout: {
      icon: { type: "emoji", emoji: "ℹ️" },
      color: "gray_background",
      rich_text: toNotionRichText(`EN: ${BILINGUAL_DISCLAIMER.en}\n\nVI: ${BILINGUAL_DISCLAIMER.vi}`),
    },
  });

  return blocks;
}

/**
 * Builds a complete Notion `POST /v1/pages` create payload (and corresponding `PATCH` payload).
 */
export function buildNotionUpsertPayload(databaseId, record) {
  const canonicalDbId = validateNotionDatabaseId(databaseId);
  const syncHash = computeSyncHash(record);
  const properties = buildNotionPageProperties(record, syncHash);
  const children = buildNotionPageChildren(record);

  return {
    externalKey: String(record.externalKey),
    syncHash,
    createPayload: {
      parent: { database_id: canonicalDbId },
      properties,
      children,
    },
    updatePayload: {
      properties,
    },
  };
}

export class NotionLegalRegisterClient {
  constructor({
    token,
    databaseId,
    baseUrl = DEFAULT_NOTION_API_BASE_URL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    allowLoopback = false,
    fetchImpl = globalThis.fetch,
  } = {}) {
    const cleanToken = typeof token === "string" ? token.trim() : "";
    if (!cleanToken) {
      throw new Error("NOTION_TOKEN is required for live Notion API requests");
    }
    this.token = cleanToken;
    this.databaseId = validateNotionDatabaseId(databaseId);
    this.baseUrl = validateNotionBaseUrl(baseUrl, { allowLoopback });
    this.timeoutMs = timeoutMs;
    this.maxResponseBytes = maxResponseBytes;
    this.fetchImpl = fetchImpl;
  }

  async #request(method, path, body = undefined) {
    const url = `${this.baseUrl}${path}`;
    return fetchJsonStrict(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Notion-Version": NOTION_API_VERSION,
      },
      body,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: [this.token],
      fetchImpl: this.fetchImpl,
    });
  }

  /**
   * Queries the Legal Register database by exact `External Key` match.
   */
  async findPageByExternalKey(externalKey) {
    const data = await this.#request("POST", `/databases/${this.databaseId}/query`, {
      filter: {
        property: "External Key",
        rich_text: { equals: String(externalKey) },
      },
      page_size: 1,
    });
    const results = Array.isArray(data?.results) ? data.results : [];
    return results.length > 0 ? results[0] : null;
  }

  /**
   * Idempotently upserts a Legal Register row:
   * - If existing page has matching `Sync Hash`, skips PATCH (`action: "unchanged"`).
   * - If existing page has different `Sync Hash`, calls `PATCH /v1/pages/{page_id}` (`action: "updated"`).
   * - If no page exists, calls `POST /v1/pages` (`action: "created"`).
   */
  async upsertRegisterItem(record) {
    const { externalKey, syncHash, createPayload, updatePayload } = buildNotionUpsertPayload(
      this.databaseId,
      record
    );

    const existing = await this.findPageByExternalKey(externalKey);
    if (existing && typeof existing.id === "string") {
      const existingHash = fromNotionRichText(existing.properties?.["Sync Hash"]);
      if (existingHash && existingHash === syncHash) {
        return {
          action: "unchanged",
          pageId: existing.id,
          externalKey,
          syncHash,
        };
      }

      const updated = await this.#request("PATCH", `/pages/${existing.id}`, updatePayload);
      return {
        action: "updated",
        pageId: updated?.id || existing.id,
        externalKey,
        syncHash,
      };
    }

    const created = await this.#request("POST", "/pages", createPayload);
    return {
      action: "created",
      pageId: created?.id || null,
      externalKey,
      syncHash,
    };
  }
}
