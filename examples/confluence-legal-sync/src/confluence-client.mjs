/**
 * Zero-dependency Atlassian Confluence Cloud REST API v2
 * (`https://<site>.atlassian.net/wiki/api/v2/pages`) client with
 * deterministic `Sync Hash` idempotency and optimistic `version.number` increment.
 *
 * @license Apache-2.0
 */

import {
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchJsonStrict,
  redactSecrets,
  validateConfluenceBaseUrl,
  validateConfluenceEmail,
  validateConfluencePageId,
  validateConfluencePageTitle,
  validateConfluenceSpaceId,
} from "./security.mjs";
import { extractSyncHashFromStorage } from "./xhtml.mjs";

export const DEFAULT_CONFLUENCE_PAGE_TITLE = "Vietnam Legal Knowledge Base — Compliance Watchlist";

function parseConfluencePage(raw, label) {
  if (!raw || typeof raw !== "object") {
    throw new Error(`Invalid Confluence API v2 response (${label}): expected JSON object`);
  }
  const id = validateConfluencePageId(raw.id);
  const versionNumber = raw.version?.number;
  if (!Number.isInteger(versionNumber) || versionNumber < 1) {
    throw new Error(`Invalid Confluence API v2 response (${label}): missing positive integer version.number`);
  }
  const storageValue =
    typeof raw.body?.storage?.value === "string" ? raw.body.storage.value : null;
  return {
    id,
    spaceId: raw.spaceId !== undefined && raw.spaceId !== null ? validateConfluenceSpaceId(raw.spaceId) : null,
    title: typeof raw.title === "string" ? raw.title : "",
    status: typeof raw.status === "string" ? raw.status : "current",
    versionNumber,
    storageValue,
    syncHash: storageValue !== null ? extractSyncHashFromStorage(storageValue) : null,
  };
}

export class ConfluenceCloudClient {
  #basicAuthValue;

  constructor({
    baseUrl,
    email,
    apiToken,
    spaceId = null,
    pageId = null,
    parentId = null,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    allowLoopback = false,
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.baseUrl = validateConfluenceBaseUrl(baseUrl, { allowLoopback });
    this.email = validateConfluenceEmail(email);
    const cleanToken = typeof apiToken === "string" ? apiToken.trim() : "";
    if (!cleanToken) {
      throw new Error("CONFLUENCE_API_TOKEN is required for live Confluence Cloud API requests");
    }
    this.apiToken = cleanToken;
    this.#basicAuthValue = Buffer.from(`${this.email}:${this.apiToken}`, "utf8").toString("base64");

    this.spaceId = spaceId ? validateConfluenceSpaceId(spaceId) : null;
    this.pageId = pageId ? validateConfluencePageId(pageId) : null;
    this.parentId = parentId ? validateConfluencePageId(parentId) : null;

    if (!this.pageId && !this.spaceId) {
      throw new Error(
        "Either CONFLUENCE_PAGE_ID or CONFLUENCE_SPACE_ID is required to locate or create a Confluence page"
      );
    }

    this.timeoutMs = timeoutMs;
    this.maxResponseBytes = maxResponseBytes;
    this.fetchImpl = fetchImpl;
  }

  #secrets(extra = []) {
    return [
      this.apiToken,
      this.#basicAuthValue,
      `${this.email}:${this.apiToken}`,
      ...extra,
    ].filter(Boolean);
  }

  async #request(method, pathWithQuery, body = undefined) {
    const url = `${this.baseUrl}${pathWithQuery}`;
    return fetchJsonStrict(url, {
      method,
      headers: {
        Authorization: `Basic ${this.#basicAuthValue}`,
      },
      body,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      secretsToRedact: this.#secrets(),
      fetchImpl: this.fetchImpl,
    });
  }

  /**
   * Fetches an existing Confluence page by ID (`GET /wiki/api/v2/pages/{id}?body-format=storage`).
   */
  async getPageById(pageId = this.pageId) {
    const validPageId = validateConfluencePageId(pageId);
    const params = new URLSearchParams({ "body-format": "storage" });
    const data = await this.#request(
      "GET",
      `/pages/${encodeURIComponent(validPageId)}?${params.toString()}`
    );
    return parseConfluencePage(data, `GET /pages/${validPageId}`);
  }

  /**
   * Finds an existing Confluence page by Space ID and exact Title
   * (`GET /wiki/api/v2/pages?space-id=...&title=...&body-format=storage&limit=25`).
   */
  async findPageBySpaceAndTitle(spaceId = this.spaceId, title = DEFAULT_CONFLUENCE_PAGE_TITLE) {
    const validSpaceId = validateConfluenceSpaceId(spaceId);
    const validTitle = validateConfluencePageTitle(title);
    const params = new URLSearchParams({
      "space-id": validSpaceId,
      title: validTitle,
      "body-format": "storage",
      status: "current",
      limit: "25",
    });
    const data = await this.#request("GET", `/pages?${params.toString()}`);
    const results = Array.isArray(data?.results) ? data.results : [];
    const lowerTitle = validTitle.toLowerCase();
    const match = results.find(
      (item) =>
        item &&
        typeof item === "object" &&
        typeof item.title === "string" &&
        (item.title === validTitle || item.title.toLowerCase() === lowerTitle) &&
        (!item.spaceId || String(item.spaceId) === validSpaceId) &&
        (!item.status || item.status === "current")
    );
    if (!match) {
      return null;
    }
    const parsed = parseConfluencePage(match, `GET /pages?space-id=${validSpaceId}`);
    if (parsed.storageValue === null) {
      return this.getPageById(parsed.id);
    }
    return parsed;
  }

  /**
   * Creates a new Confluence page (`POST /wiki/api/v2/pages`) in Storage Format XHTML.
   */
  async createPage({
    spaceId = this.spaceId,
    title = DEFAULT_CONFLUENCE_PAGE_TITLE,
    storageValue,
    parentId = this.parentId,
  }) {
    const validSpaceId = validateConfluenceSpaceId(spaceId);
    const validTitle = validateConfluencePageTitle(title);
    if (typeof storageValue !== "string" || !storageValue.trim()) {
      throw new Error("Confluence storageValue XHTML must be a non-empty string");
    }

    const payload = {
      spaceId: validSpaceId,
      status: "current",
      title: validTitle,
      body: {
        representation: "storage",
        value: storageValue,
      },
    };
    if (parentId) {
      payload.parentId = validateConfluencePageId(parentId);
    }

    const data = await this.#request("POST", "/pages", payload);
    return parseConfluencePage(data, "POST /pages");
  }

  /**
   * Updates an existing Confluence page (`PUT /wiki/api/v2/pages/{id}`),
   * cleanly incrementing `version.number` by 1 for optimistic concurrency safety.
   */
  async updatePage({
    pageId,
    title,
    storageValue,
    currentVersionNumber,
    versionMessage = "Sync Vietnamese legal watchlist from DOS Legal Core",
  }) {
    const validPageId = validateConfluencePageId(pageId);
    const validTitle = validateConfluencePageTitle(title);
    if (typeof storageValue !== "string" || !storageValue.trim()) {
      throw new Error("Confluence storageValue XHTML must be a non-empty string");
    }
    if (!Number.isInteger(currentVersionNumber) || currentVersionNumber < 1) {
      throw new Error("currentVersionNumber must be a positive integer");
    }

    const nextVersion = currentVersionNumber + 1;
    const payload = {
      id: validPageId,
      status: "current",
      title: validTitle,
      body: {
        representation: "storage",
        value: storageValue,
      },
      version: {
        number: nextVersion,
        message: String(versionMessage || "").trim().slice(0, 200),
      },
    };

    const data = await this.#request(
      "PUT",
      `/pages/${encodeURIComponent(validPageId)}`,
      payload
    );
    return parseConfluencePage(data, `PUT /pages/${validPageId}`);
  }

  /**
   * Idempotently upserts the compliance knowledge base page:
   * - Looks up by `pageId` (when specified) or `spaceId` + `title`.
   * - Compares embedded `dos-law-sync-hash:<sha256>` (plus exact title):
   *   - Unchanged -> skips `PUT /pages/{id}` (`action: "unchanged"`).
   *   - Changed -> `PUT /pages/{id}` with `version.number = current + 1` (`action: "updated"`).
   *   - Absent (space+title lookup) -> `POST /pages` (`action: "created"`).
   */
  async upsertCompliancePage({
    pageId = this.pageId,
    spaceId = this.spaceId,
    parentId = this.parentId,
    title = DEFAULT_CONFLUENCE_PAGE_TITLE,
    storageValue,
    syncHash,
    versionMessage = "Sync Vietnamese legal watchlist from DOS Legal Core",
  }) {
    const validTitle = validateConfluencePageTitle(title);
    const cleanHash = typeof syncHash === "string" ? syncHash.trim().toLowerCase() : "";
    if (!/^[a-f0-9]{64}$/.test(cleanHash)) {
      throw new Error("syncHash must be a 64-character lowercase hex SHA-256 digest");
    }

    try {
      const existing = pageId
        ? await this.getPageById(pageId)
        : await this.findPageBySpaceAndTitle(spaceId, validTitle);

      if (existing) {
        if (existing.syncHash === cleanHash && existing.title === validTitle) {
          return {
            action: "unchanged",
            pageId: existing.id,
            spaceId: existing.spaceId || spaceId || null,
            title: existing.title,
            previousVersion: existing.versionNumber,
            versionNumber: existing.versionNumber,
            syncHash: cleanHash,
          };
        }

        const updated = await this.updatePage({
          pageId: existing.id,
          title: validTitle,
          storageValue,
          currentVersionNumber: existing.versionNumber,
          versionMessage,
        });
        return {
          action: "updated",
          pageId: updated.id,
          spaceId: updated.spaceId || existing.spaceId || spaceId || null,
          title: updated.title,
          previousVersion: existing.versionNumber,
          versionNumber: updated.versionNumber,
          syncHash: cleanHash,
        };
      }

      if (!spaceId) {
        throw new Error(
          "CONFLUENCE_SPACE_ID is required to create a new Confluence page when no existing page matches"
        );
      }

      const created = await this.createPage({
        spaceId,
        parentId,
        title: validTitle,
        storageValue,
      });
      return {
        action: "created",
        pageId: created.id,
        spaceId: created.spaceId || spaceId,
        title: created.title,
        previousVersion: null,
        versionNumber: created.versionNumber,
        syncHash: cleanHash,
      };
    } catch (err) {
      throw new Error(redactSecrets(err?.message || String(err), this.#secrets()));
    }
  }
}
