/**
 * Zero-dependency document source adapters for `examples/cloud-drive-legal-folder-auditor`:
 * 1. `LocalFolderProvider` (`local`): local synced folder (Google Drive / OneDrive / SharePoint
 *    desktop sync or local repo) with strict realpath/symlink containment and `O_NOFOLLOW` reads.
 * 2. `GoogleDriveProvider` (`gdrive`): Google Drive API v3 (`files.list` pagination +
 *    `files.get?alt=media` + Google Docs `.docx` export), pinned strictly to
 *    `https://www.googleapis.com` with destination-scoped OAuth Bearer token.
 * 3. `SharePointProvider` (`sharepoint`): Microsoft Graph SharePoint / OneDrive
 *    (`drives/{driveId}/items/{itemId}/children` + content download), pinned strictly to
 *    `https://graph.microsoft.com` with strict `@microsoft.graph.downloadUrl` HTTPS +
 *    non-private-IP validation and zero auth-header forwarding across cross-origin redirects.
 *
 * @license Apache-2.0
 */

import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { extname, join, relative } from "node:path";
import { DOCX_LIMITS, SUPPORTED_EXTENSIONS } from "./docx-reader.mjs";
import {
  assertSafeWorkspaceRoot,
  DEFAULT_GOOGLE_DRIVE_API_ORIGIN,
  DEFAULT_SHAREPOINT_GRAPH_ORIGIN,
  DEFAULT_TIMEOUT_MS,
  fetchBufferStrict,
  fetchJsonStrict,
  isWithinRoot,
  redactSecrets,
  sanitizeCloudSegment,
  validateGoogleDriveApiBaseUrl,
  validateSharePointDownloadUrl,
  validateSharePointGraphBaseUrl,
} from "./security.mjs";

export const DEFAULT_EXCLUDE_DIRS = Object.freeze(
  new Set([".git", "node_modules", ".obsidian", ".trash", ".dos-audit-cache", ".DS_Store"])
);
export const DEFAULT_MAX_FILES = 500;
export const DEFAULT_MAX_DEPTH = 16;
export const DEFAULT_MAX_PAGES = 50;
export const DEFAULT_MAX_TOTAL_BYTES = 100 * 1024 * 1024; // 100 MiB cumulative memory budget

const RETRYABLE_PROVIDER_STATUSES = new Set([429, 500, 502, 503, 504]);

function isDriveRateLimit403(res) {
  if (res.status !== 403) return false;
  const reasons = Array.isArray(res.data?.error?.errors)
    ? res.data.error.errors.map((e) => String(e?.reason || ""))
    : [];
  if (reasons.some((r) => /rateLimitExceeded|userRateLimitExceeded/i.test(r))) return true;
  return /rateLimitExceeded|userRateLimitExceeded/i.test(res.rawText || "");
}

function isTransientProviderError(err) {
  const msg = String(err?.message || "");
  return (
    /failed:|timeout|aborted|ECONNRESET|ETIMEDOUT|fetch failed|terminated|other side closed|UND_ERR_SOCKET/i.test(
      msg
    ) && !/blocked|SSRF|unexpected redirect|Chained download redirect|413 guard/i.test(msg)
  );
}

async function fetchJsonWithRetry(
  url,
  opts,
  { maxRetries = 2, retryBaseDelayMs = 200, maxRetryDelayMs = 60_000 } = {}
) {
  let attempt = 0;
  while (true) {
    try {
      const res = await fetchJsonStrict(url, opts);
      if (
        (RETRYABLE_PROVIDER_STATUSES.has(res.status) || isDriveRateLimit403(res)) &&
        attempt < maxRetries
      ) {
        attempt += 1;
        const backoff = Math.min(retryBaseDelayMs * 2 ** (attempt - 1), maxRetryDelayMs);
        const delayMs =
          typeof res.retryAfterMs === "number"
            ? Math.min(res.retryAfterMs, maxRetryDelayMs)
            : backoff;
        if (delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
        continue;
      }
      return res;
    } catch (err) {
      if (isTransientProviderError(err) && attempt < maxRetries) {
        attempt += 1;
        const backoff = Math.min(retryBaseDelayMs * 2 ** (attempt - 1), maxRetryDelayMs);
        if (backoff > 0) {
          await new Promise((r) => setTimeout(r, backoff));
        }
        continue;
      }
      throw err;
    }
  }
}

const O_NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0;

const GDRIVE_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SHAREPOINT_ID_RE = /^[A-Za-z0-9._!:-]{1,160}$/;

const GDRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";
const GDRIVE_DOC_MIME = "application/vnd.google-apps.document";
const GDRIVE_SHORTCUT_MIME = "application/vnd.google-apps.shortcut";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function isDriveRateLimit403Buffer(res) {
  if (res.status !== 403 || !Buffer.isBuffer(res.buffer)) return false;
  const snippet = res.buffer.subarray(0, 4096).toString("utf8");
  return /rateLimitExceeded|userRateLimitExceeded/i.test(snippet);
}

async function fetchBufferWithRetry(
  url,
  opts,
  { maxRetries = 2, retryBaseDelayMs = 200, maxRetryDelayMs = 60_000 } = {}
) {
  let attempt = 0;
  while (true) {
    try {
      const res = await fetchBufferStrict(url, opts);
      if (
        (RETRYABLE_PROVIDER_STATUSES.has(res.status) || isDriveRateLimit403Buffer(res)) &&
        attempt < maxRetries
      ) {
        attempt += 1;
        const backoff = Math.min(retryBaseDelayMs * 2 ** (attempt - 1), maxRetryDelayMs);
        const delayMs =
          typeof res.retryAfterMs === "number"
            ? Math.min(res.retryAfterMs, maxRetryDelayMs)
            : backoff;
        if (delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
        continue;
      }
      return res;
    } catch (err) {
      if (isTransientProviderError(err) && attempt < maxRetries) {
        attempt += 1;
        const backoff = Math.min(retryBaseDelayMs * 2 ** (attempt - 1), maxRetryDelayMs);
        if (backoff > 0) {
          await new Promise((r) => setTimeout(r, backoff));
        }
        continue;
      }
      throw err;
    }
  }
}

function deterministicCompare(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function hasExcludedSegment(rootDir, realTarget, excludeDirs) {
  const rel = relative(rootDir, realTarget).replace(/\\/g, "/");
  if (!rel || rel === ".") return false;
  return rel.split("/").some((seg) => excludeDirs.has(seg));
}

function inferFormatFromNameAndMime(name, mimeType = "") {
  const mime = String(mimeType || "").toLowerCase();
  // Native Google Docs are always exported to .docx regardless of document title (e.g. "policy.txt")
  if (mime === GDRIVE_DOC_MIME) return "docx";
  const ext = extname(String(name || "")).toLowerCase();
  if (ext === ".docx") return "docx";
  if (ext === ".md") return "md";
  if (ext === ".txt") return "txt";
  if (mime === DOCX_MIME) return "docx";
  if (mime === "text/markdown" || mime === "text/x-markdown") return "md";
  if (mime === "text/plain") return "txt";
  return null;
}

function maxBytesForFormat(format, limits) {
  return format === "docx" ? limits.maxCompressedFileBytes : limits.maxTextFileBytes;
}

/**
 * 1. Local synced folder adapter with strict realpath/symlink containment and `O_NOFOLLOW` reads.
 */
export class LocalFolderProvider {
  constructor({
    folderDir,
    excludeDirs = DEFAULT_EXCLUDE_DIRS,
    excludePaths = [],
    maxFiles = DEFAULT_MAX_FILES,
    maxDepth = DEFAULT_MAX_DEPTH,
    maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES,
    limits = DOCX_LIMITS,
  }) {
    this.source = "local";
    this.rootDir = assertSafeWorkspaceRoot(folderDir);
    this.excludeDirs = excludeDirs instanceof Set ? excludeDirs : new Set(excludeDirs);
    this.excludePaths = new Set(
      (Array.isArray(excludePaths) ? excludePaths : []).filter((p) => typeof p === "string" && p)
    );
    this.maxFiles = maxFiles;
    this.maxDepth = maxDepth;
    this.maxTotalBytes = maxTotalBytes;
    this.limits = { ...DOCX_LIMITS, ...limits };
  }

  async listAndLoadDocuments() {
    const documents = [];
    const skippedSymlinks = [];
    const skippedOversized = [];
    const skippedUnsupported = [];
    const skippedUnreadable = [];
    const visitedRealFiles = new Set();
    let totalBytesLoaded = 0;

    const readLocalFile = (realTarget, relPath, format) => {
      if (visitedRealFiles.has(realTarget)) return;
      if (this.excludePaths.has(realTarget)) return;
      if (hasExcludedSegment(this.rootDir, realTarget, this.excludeDirs)) return;
      if (documents.length >= this.maxFiles) {
        throw new Error(`Folder file limit exceeded (max ${this.maxFiles} documents)`);
      }

      const maxBytes = maxBytesForFormat(format, this.limits);
      let fd;
      try {
        fd = openSync(realTarget, fsConstants.O_RDONLY | O_NOFOLLOW);
        const st = fstatSync(fd);
        if (!st.isFile()) return;
        if (st.size > maxBytes) {
          skippedOversized.push({ relPath, bytes: st.size, maxBytes });
          return;
        }
        if (totalBytesLoaded + st.size > this.maxTotalBytes) {
          skippedOversized.push({
            relPath,
            bytes: st.size,
            maxBytes: this.maxTotalBytes,
            reason: `Total folder memory budget (${this.maxTotalBytes} bytes) exceeded`,
          });
          return;
        }
        const buffer = readFileSync(fd);
        totalBytesLoaded += buffer.length;
        visitedRealFiles.add(realTarget);
        documents.push({
          id: relPath,
          provider: "local",
          relPath,
          name: relPath.split("/").pop() || relPath,
          format,
          byteSize: buffer.length,
          modifiedTime: st.mtime ? st.mtime.toISOString() : null,
          buffer,
        });
      } catch (err) {
        skippedUnreadable.push({
          relPath,
          reason: err?.code || err?.message || "read_failed",
        });
      } finally {
        if (fd !== undefined) {
          try {
            closeSync(fd);
          } catch {
            // Ignore close error
          }
        }
      }
    };

    const walkDir = (currentDir, currentRelPosix, ancestorRealDirs, depth) => {
      if (depth > this.maxDepth) {
        skippedUnreadable.push({ relPath: currentRelPosix || ".", reason: "max_depth_exceeded" });
        return;
      }

      let realDir;
      try {
        realDir = realpathSync(currentDir);
      } catch (err) {
        skippedUnreadable.push({
          relPath: currentRelPosix || ".",
          reason: err?.code || "realpath_failed",
        });
        return;
      }

      if (!isWithinRoot(this.rootDir, realDir)) {
        skippedSymlinks.push({ relPath: currentRelPosix || ".", reason: "escapes_root" });
        return;
      }
      if (hasExcludedSegment(this.rootDir, realDir, this.excludeDirs)) {
        return;
      }
      if (ancestorRealDirs.has(realDir)) {
        skippedSymlinks.push({ relPath: currentRelPosix || ".", reason: "symlink_cycle" });
        return;
      }

      const nextAncestors = new Set(ancestorRealDirs);
      nextAncestors.add(realDir);

      let entries;
      try {
        entries = readdirSync(currentDir, { withFileTypes: true });
      } catch (err) {
        skippedUnreadable.push({
          relPath: currentRelPosix || ".",
          reason: err?.code || "readdir_failed",
        });
        return;
      }
      entries.sort((a, b) => deterministicCompare(a.name, b.name));

      for (const entry of entries) {
        if (this.excludeDirs.has(entry.name)) continue;

        const childAbs = join(currentDir, entry.name);
        const childRel = currentRelPosix ? `${currentRelPosix}/${entry.name}` : entry.name;

        let lstat;
        try {
          lstat = lstatSync(childAbs);
        } catch (err) {
          skippedUnreadable.push({ relPath: childRel, reason: err?.code || "lstat_failed" });
          continue;
        }

        let realTarget;
        let targetStat;
        try {
          realTarget = realpathSync(childAbs);
          targetStat = statSync(realTarget);
        } catch (err) {
          if (lstat.isSymbolicLink()) {
            skippedSymlinks.push({ relPath: childRel, reason: "broken_symlink" });
          } else {
            skippedUnreadable.push({ relPath: childRel, reason: err?.code || "stat_failed" });
          }
          continue;
        }

        if (!isWithinRoot(this.rootDir, realTarget)) {
          skippedSymlinks.push({ relPath: childRel, reason: "escapes_root" });
          continue;
        }
        if (hasExcludedSegment(this.rootDir, realTarget, this.excludeDirs)) {
          continue;
        }

        if (targetStat.isDirectory()) {
          walkDir(childAbs, childRel, nextAncestors, depth + 1);
        } else if (targetStat.isFile() && (lstat.isFile() || lstat.isSymbolicLink())) {
          if (entry.name.startsWith("~$")) {
            skippedUnsupported.push({ relPath: childRel, ext: "word_lock_file" });
            continue;
          }
          const ext = extname(entry.name).toLowerCase();
          if (!SUPPORTED_EXTENSIONS.has(ext)) {
            skippedUnsupported.push({ relPath: childRel, ext: ext || "(none)" });
            continue;
          }
          readLocalFile(realTarget, childRel, /** @type {"docx"|"md"|"txt"} */ (ext.slice(1)));
        }
      }
    };

    walkDir(this.rootDir, "", new Set(), 0);
    documents.sort((a, b) => deterministicCompare(a.relPath, b.relPath));

    return {
      source: "local",
      rootLabel: this.rootDir,
      documents,
      skippedSymlinks,
      skippedOversized,
      skippedUnsupported,
      skippedUnreadable,
    };
  }
}

/**
 * 2. Google Drive API v3 adapter:
 *    - Strictly pinned to `https://www.googleapis.com` (or loopback when `allowLoopback: true`)
 *    - Uses destination-scoped OAuth Bearer token (`googleAccessToken`)
 *    - Supports `files.list` pagination (`nextPageToken`), recursive folder walk,
 *      `files.get?alt=media` for `.docx`/`.md`/`.txt`, and `files.export` to `.docx`
 *      for native Google Docs (`application/vnd.google-apps.document`).
 */
export class GoogleDriveProvider {
  constructor({
    folderId,
    accessToken,
    apiBaseUrl = DEFAULT_GOOGLE_DRIVE_API_ORIGIN,
    allowLoopback = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxFiles = DEFAULT_MAX_FILES,
    maxDepth = DEFAULT_MAX_DEPTH,
    maxPages = DEFAULT_MAX_PAGES,
    maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES,
    pageSize = 100,
    limits = DOCX_LIMITS,
    fetchImpl = globalThis.fetch,
  }) {
    const cleanFolder = typeof folderId === "string" ? folderId.trim() : "";
    if (!GDRIVE_ID_RE.test(cleanFolder)) {
      throw new Error(
        `Invalid Google Drive folderId "${String(folderId ?? "").slice(0, 48)}": expected 1..128 alphanumeric/._- characters`
      );
    }
    const cleanToken = typeof accessToken === "string" ? accessToken.trim() : "";
    if (!cleanToken) {
      throw new Error(
        "GOOGLE_DRIVE_ACCESS_TOKEN is required for --source gdrive (scoped strictly to https://www.googleapis.com)"
      );
    }
    this.source = "gdrive";
    this.folderId = cleanFolder;
    this.accessToken = cleanToken;
    this.apiOrigin = validateGoogleDriveApiBaseUrl(apiBaseUrl, { allowLoopback });
    this.allowLoopback = Boolean(allowLoopback);
    this.timeoutMs = timeoutMs;
    this.maxFiles = maxFiles;
    this.maxDepth = maxDepth;
    this.maxPages = maxPages;
    this.maxTotalBytes = maxTotalBytes;
    this.pageSize = Math.min(Math.max(1, Number(pageSize) || 100), 1000);
    this.limits = { ...DOCX_LIMITS, ...limits };
    this.fetchImpl = fetchImpl;
  }

  #authHeaders() {
    return {
      Authorization: `Bearer ${this.accessToken}`,
    };
  }

  async #listFolderChildren(folderId) {
    const items = [];
    let pageToken = null;
    let pages = 0;

    while (pages < this.maxPages) {
      pages += 1;
      const params = new URLSearchParams({
        q: `'${folderId}' in parents and trashed = false`,
        fields: "nextPageToken,files(id,name,mimeType,modifiedTime,size,trashed)",
        pageSize: String(this.pageSize),
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      if (pageToken) {
        params.set("pageToken", pageToken);
      }

      const url = `${this.apiOrigin}/drive/v3/files?${params.toString()}`;
      const res = await fetchJsonWithRetry(url, {
        method: "GET",
        headers: this.#authHeaders(),
        expectedOrigin: this.apiOrigin,
        allowLoopback: this.allowLoopback,
        timeoutMs: this.timeoutMs,
        secretsToRedact: [this.accessToken],
        fetchImpl: this.fetchImpl,
      });

      if (!res.ok) {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(
            `Google Drive files.list failed for folder ${folderId} (HTTP ${res.status}): ${msg}`,
            [this.accessToken]
          )
        );
      }

      if (!res.data || !Array.isArray(res.data.files)) {
        throw new Error(`Malformed Google Drive files.list response for folder ${folderId}`);
      }

      items.push(...res.data.files);

      if (typeof res.data.nextPageToken === "string" && res.data.nextPageToken.trim()) {
        pageToken = res.data.nextPageToken.trim();
        if (pages >= this.maxPages) {
          throw new Error(
            `Google Drive pagination truncated for folder ${folderId}: exceeded maxPages (${this.maxPages}) with remaining nextPageToken`
          );
        }
      } else {
        pageToken = null;
        break;
      }
    }

    return items;
  }

  async #downloadFile(file, format) {
    const fileId = String(file.id || "").trim();
    if (!GDRIVE_ID_RE.test(fileId)) {
      throw new Error(`Invalid Google Drive file id "${fileId.slice(0, 48)}"`);
    }
    const maxBytes = maxBytesForFormat(format, this.limits);
    const isGoogleDoc = String(file.mimeType || "").toLowerCase() === GDRIVE_DOC_MIME;
    const url = isGoogleDoc
      ? `${this.apiOrigin}/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(DOCX_MIME)}`
      : `${this.apiOrigin}/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;

    const res = await fetchBufferWithRetry(url, {
      method: "GET",
      headers: this.#authHeaders(),
      expectedOrigin: this.apiOrigin,
      allowLoopback: this.allowLoopback,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: maxBytes,
      followValidatedDownloadRedirect: false,
      secretsToRedact: [this.accessToken],
      fetchImpl: this.fetchImpl,
    });

    if (!res.ok) {
      throw new Error(
        redactSecrets(
          `Google Drive download failed for file ${fileId} (HTTP ${res.status})`,
          [this.accessToken]
        )
      );
    }

    return res.buffer;
  }

  async listAndLoadDocuments() {
    const documents = [];
    const skippedOversized = [];
    const skippedUnsupported = [];
    const skippedUnreadable = [];
    const visitedFolders = new Set();
    let totalBytesLoaded = 0;

    const traverse = async (folderId, relPrefix, depth) => {
      if (visitedFolders.has(folderId)) return;
      if (depth > this.maxDepth) {
        skippedUnreadable.push({ relPath: relPrefix || folderId, reason: "max_depth_exceeded" });
        return;
      }
      visitedFolders.add(folderId);

      let children;
      try {
        children = await this.#listFolderChildren(folderId);
      } catch (err) {
        if (depth === 0) throw err;
        skippedUnreadable.push({
          relPath: relPrefix || folderId,
          reason: redactSecrets(err?.message || String(err), [this.accessToken]),
        });
        return;
      }
      children.sort((a, b) => deterministicCompare(String(a?.name || ""), String(b?.name || "")));

      for (const item of children) {
        if (!item || typeof item !== "object" || item.trashed === true) continue;

        let safeName;
        try {
          safeName = sanitizeCloudSegment(item.name, { allowSlashes: true });
        } catch (err) {
          skippedUnreadable.push({
            relPath: relPrefix ? `${relPrefix}/(unsafe-name)` : "(unsafe-name)",
            reason: err?.message || "unsafe_name",
          });
          continue;
        }

        const relPath = relPrefix ? `${relPrefix}/${safeName}` : safeName;
        const mimeType = String(item.mimeType || "").toLowerCase();

        if (mimeType === GDRIVE_FOLDER_MIME) {
          const childId = String(item.id || "").trim();
          if (GDRIVE_ID_RE.test(childId)) {
            await traverse(childId, relPath, depth + 1);
          } else {
            skippedUnreadable.push({ relPath, reason: "invalid_folder_id" });
          }
          continue;
        }

        if (mimeType === GDRIVE_SHORTCUT_MIME) {
          skippedUnreadable.push({
            relPath,
            reason: "gdrive_shortcut_not_resolved",
          });
          continue;
        }

        if (safeName.startsWith("~$")) {
          skippedUnsupported.push({ relPath, mimeType: "word_lock_file" });
          continue;
        }

        const format = inferFormatFromNameAndMime(safeName, mimeType);
        if (!format) {
          skippedUnsupported.push({ relPath, mimeType: mimeType || "(unknown)" });
          continue;
        }

        if (documents.length >= this.maxFiles) {
          throw new Error(`Google Drive folder file limit exceeded (max ${this.maxFiles} documents)`);
        }

        const maxBytes = maxBytesForFormat(format, this.limits);
        const declaredSize = item.size !== undefined && item.size !== null ? Number(item.size) : null;
        if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
          skippedOversized.push({ relPath, bytes: declaredSize, maxBytes });
          continue;
        }

        const virtualRelPath =
          mimeType === GDRIVE_DOC_MIME && !relPath.toLowerCase().endsWith(".docx")
            ? `${relPath}.docx`
            : relPath;

        try {
          const buffer = await this.#downloadFile(item, format);
          if (totalBytesLoaded + buffer.length > this.maxTotalBytes) {
            skippedOversized.push({
              relPath: virtualRelPath,
              bytes: buffer.length,
              maxBytes: this.maxTotalBytes,
              reason: `Total folder memory budget (${this.maxTotalBytes} bytes) exceeded`,
            });
            continue;
          }
          totalBytesLoaded += buffer.length;
          documents.push({
            id: String(item.id),
            provider: "gdrive",
            relPath: virtualRelPath,
            name: virtualRelPath.split("/").pop() || safeName,
            format,
            byteSize: buffer.length,
            modifiedTime: typeof item.modifiedTime === "string" ? item.modifiedTime : null,
            exportedFromGoogleDoc: mimeType === GDRIVE_DOC_MIME,
            buffer,
          });
        } catch (err) {
          const safeMsg = redactSecrets(err?.message || String(err), [this.accessToken]);
          if (/413 guard|exceeded maximum allowed size/i.test(safeMsg)) {
            skippedOversized.push({ relPath: virtualRelPath, maxBytes, reason: safeMsg });
          } else {
            skippedUnreadable.push({ relPath: virtualRelPath, reason: safeMsg });
          }
        }
      }
    };

    await traverse(this.folderId, "", 0);
    documents.sort((a, b) => deterministicCompare(a.relPath, b.relPath));

    return {
      source: "gdrive",
      rootLabel: `gdrive://${this.folderId}`,
      documents,
      skippedSymlinks: [],
      skippedOversized,
      skippedUnsupported,
      skippedUnreadable,
    };
  }
}

/**
 * 3. Microsoft Graph SharePoint / OneDrive adapter:
 *    - Strictly pinned to `https://graph.microsoft.com` (or loopback when `allowLoopback: true`)
 *    - Uses destination-scoped OAuth Bearer token (`sharePointAccessToken`) ONLY against Graph origin
 *    - Validates `@microsoft.graph.downloadUrl` (strict HTTPS + non-private-IP + no embedded creds)
 *      and NEVER sends `Authorization` header to download URLs or across cross-origin redirects!
 */
export class SharePointProvider {
  constructor({
    driveId,
    folderId = "root",
    accessToken,
    graphBaseUrl = DEFAULT_SHAREPOINT_GRAPH_ORIGIN,
    allowLoopback = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxFiles = DEFAULT_MAX_FILES,
    maxDepth = DEFAULT_MAX_DEPTH,
    maxPages = DEFAULT_MAX_PAGES,
    maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES,
    limits = DOCX_LIMITS,
    fetchImpl = globalThis.fetch,
  }) {
    const cleanDrive = typeof driveId === "string" ? driveId.trim() : "";
    if (!SHAREPOINT_ID_RE.test(cleanDrive)) {
      throw new Error(
        `Invalid SharePoint driveId "${String(driveId ?? "").slice(0, 48)}": expected 1..160 safe ID characters`
      );
    }
    const cleanFolder = typeof folderId === "string" && folderId.trim() ? folderId.trim() : "root";
    if (cleanFolder !== "root" && !SHAREPOINT_ID_RE.test(cleanFolder)) {
      throw new Error(`Invalid SharePoint folderId "${cleanFolder.slice(0, 48)}"`);
    }
    const cleanToken = typeof accessToken === "string" ? accessToken.trim() : "";
    if (!cleanToken) {
      throw new Error(
        "SHAREPOINT_ACCESS_TOKEN is required for --source sharepoint (scoped strictly to https://graph.microsoft.com)"
      );
    }

    this.source = "sharepoint";
    this.driveId = cleanDrive;
    this.folderId = cleanFolder;
    this.accessToken = cleanToken;
    this.graphOrigin = validateSharePointGraphBaseUrl(graphBaseUrl, { allowLoopback });
    this.allowLoopback = Boolean(allowLoopback);
    this.timeoutMs = timeoutMs;
    this.maxFiles = maxFiles;
    this.maxDepth = maxDepth;
    this.maxPages = maxPages;
    this.maxTotalBytes = maxTotalBytes;
    this.limits = { ...DOCX_LIMITS, ...limits };
    this.fetchImpl = fetchImpl;
  }

  #graphAuthHeaders() {
    return {
      Authorization: `Bearer ${this.accessToken}`,
    };
  }

  async #listChildren(itemId) {
    const items = [];
    const select = "id,name,folder,file,remoteItem,size,lastModifiedDateTime,@microsoft.graph.downloadUrl";
    let nextUrl =
      itemId === "root"
        ? `${this.graphOrigin}/v1.0/drives/${encodeURIComponent(this.driveId)}/root/children?$select=${encodeURIComponent(select)}`
        : `${this.graphOrigin}/v1.0/drives/${encodeURIComponent(this.driveId)}/items/${encodeURIComponent(itemId)}/children?$select=${encodeURIComponent(select)}`;

    let pages = 0;
    while (nextUrl && pages < this.maxPages) {
      pages += 1;
      const res = await fetchJsonWithRetry(nextUrl, {
        method: "GET",
        headers: this.#graphAuthHeaders(),
        expectedOrigin: this.graphOrigin,
        allowLoopback: this.allowLoopback,
        timeoutMs: this.timeoutMs,
        secretsToRedact: [this.accessToken],
        fetchImpl: this.fetchImpl,
      });

      if (!res.ok) {
        const msg =
          res.data?.error?.message ||
          res.data?.message ||
          res.rawText.slice(0, 200) ||
          `HTTP ${res.status}`;
        throw new Error(
          redactSecrets(
            `Microsoft Graph children list failed for item ${itemId} (HTTP ${res.status}): ${msg}`,
            [this.accessToken]
          )
        );
      }

      if (!res.data || !Array.isArray(res.data.value)) {
        throw new Error(`Malformed Microsoft Graph children response for item ${itemId}`);
      }

      items.push(...res.data.value);

      const candidateNext = res.data["@odata.nextLink"];
      if (typeof candidateNext === "string" && candidateNext.trim()) {
        let parsedNext;
        try {
          parsedNext = new URL(candidateNext.trim());
        } catch {
          throw new Error("Microsoft Graph returned an invalid @odata.nextLink URL");
        }
        if (parsedNext.origin !== this.graphOrigin) {
          throw new Error(
            `Microsoft Graph @odata.nextLink origin mismatch blocked by SSRF guard (expected ${this.graphOrigin})`
          );
        }
        nextUrl = parsedNext.toString();
        if (pages >= this.maxPages) {
          throw new Error(
            `Microsoft Graph pagination truncated for item ${itemId}: exceeded maxPages (${this.maxPages}) with remaining @odata.nextLink`
          );
        }
      } else {
        nextUrl = null;
      }
    }

    return items;
  }

  async #downloadItem(item, format) {
    const maxBytes = maxBytesForFormat(format, this.limits);
    const directDownloadUrl = item["@microsoft.graph.downloadUrl"];

    if (typeof directDownloadUrl === "string" && directDownloadUrl.trim()) {
      // Strictly validate HTTPS + non-private-IP + no embedded creds; NEVER forward Graph Bearer token!
      const safeDownloadUrl = validateSharePointDownloadUrl(directDownloadUrl, {
        allowLoopback: this.allowLoopback,
      });
      const res = await fetchBufferWithRetry(safeDownloadUrl, {
        method: "GET",
        headers: {}, // Explicitly zero Authorization header on pre-authenticated downloadUrl
        expectedOrigin: null,
        allowLoopback: this.allowLoopback,
        timeoutMs: this.timeoutMs,
        maxResponseBytes: maxBytes,
        followValidatedDownloadRedirect: false,
        secretsToRedact: [this.accessToken],
        fetchImpl: this.fetchImpl,
      });
      if (!res.ok) {
        throw new Error(
          redactSecrets(`SharePoint downloadUrl failed (HTTP ${res.status})`, [this.accessToken])
        );
      }
      return res.buffer;
    }

    // Fallback: GET /v1.0/drives/{driveId}/items/{itemId}/content on graph.microsoft.com
    // Sends Bearer token ONLY to Graph origin; if Graph responds 302 Location, fetchBufferStrict
    // validates Location (HTTPS + non-private-IP) and strips Authorization on the redirected hop!
    const itemId = String(item.id || "").trim();
    if (!SHAREPOINT_ID_RE.test(itemId)) {
      throw new Error(`Invalid SharePoint item id "${itemId.slice(0, 48)}"`);
    }
    const contentUrl = `${this.graphOrigin}/v1.0/drives/${encodeURIComponent(this.driveId)}/items/${encodeURIComponent(itemId)}/content`;
    const res = await fetchBufferWithRetry(contentUrl, {
      method: "GET",
      headers: this.#graphAuthHeaders(),
      expectedOrigin: this.graphOrigin,
      allowLoopback: this.allowLoopback,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: maxBytes,
      followValidatedDownloadRedirect: true,
      secretsToRedact: [this.accessToken],
      fetchImpl: this.fetchImpl,
    });
    if (!res.ok) {
      throw new Error(
        redactSecrets(`SharePoint /content download failed for ${itemId} (HTTP ${res.status})`, [
          this.accessToken,
        ])
      );
    }
    return res.buffer;
  }

  async listAndLoadDocuments() {
    const documents = [];
    const skippedOversized = [];
    const skippedUnsupported = [];
    const skippedUnreadable = [];
    const visitedFolders = new Set();
    let totalBytesLoaded = 0;

    const traverse = async (itemId, relPrefix, depth) => {
      if (visitedFolders.has(itemId)) return;
      if (depth > this.maxDepth) {
        skippedUnreadable.push({ relPath: relPrefix || itemId, reason: "max_depth_exceeded" });
        return;
      }
      visitedFolders.add(itemId);

      let children;
      try {
        children = await this.#listChildren(itemId);
      } catch (err) {
        if (depth === 0) throw err;
        skippedUnreadable.push({
          relPath: relPrefix || itemId,
          reason: redactSecrets(err?.message || String(err), [this.accessToken]),
        });
        return;
      }
      children.sort((a, b) => deterministicCompare(String(a?.name || ""), String(b?.name || "")));

      for (const item of children) {
        if (!item || typeof item !== "object") continue;

        let safeName;
        try {
          safeName = sanitizeCloudSegment(item.name);
        } catch (err) {
          skippedUnreadable.push({
            relPath: relPrefix ? `${relPrefix}/(unsafe-name)` : "(unsafe-name)",
            reason: err?.message || "unsafe_name",
          });
          continue;
        }

        const relPath = relPrefix ? `${relPrefix}/${safeName}` : safeName;

        if (item.folder && typeof item.folder === "object") {
          const childId = String(item.id || "").trim();
          if (SHAREPOINT_ID_RE.test(childId)) {
            await traverse(childId, relPath, depth + 1);
          } else {
            skippedUnreadable.push({ relPath, reason: "invalid_folder_id" });
          }
          continue;
        }

        if (item.remoteItem && typeof item.remoteItem === "object") {
          skippedUnreadable.push({
            relPath,
            reason: "sharepoint_shortcut_not_resolved",
          });
          continue;
        }

        if (safeName.startsWith("~$")) {
          skippedUnsupported.push({ relPath, mimeType: "word_lock_file" });
          continue;
        }

        const mimeType = String(item.file?.mimeType || "").toLowerCase();
        const format = inferFormatFromNameAndMime(safeName, mimeType);
        if (!format) {
          skippedUnsupported.push({ relPath, mimeType: mimeType || "(unknown)" });
          continue;
        }

        if (documents.length >= this.maxFiles) {
          throw new Error(`SharePoint folder file limit exceeded (max ${this.maxFiles} documents)`);
        }

        const maxBytes = maxBytesForFormat(format, this.limits);
        const declaredSize = item.size !== undefined && item.size !== null ? Number(item.size) : null;
        if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
          skippedOversized.push({ relPath, bytes: declaredSize, maxBytes });
          continue;
        }

        try {
          const buffer = await this.#downloadItem(item, format);
          if (totalBytesLoaded + buffer.length > this.maxTotalBytes) {
            skippedOversized.push({
              relPath,
              bytes: buffer.length,
              maxBytes: this.maxTotalBytes,
              reason: `Total folder memory budget (${this.maxTotalBytes} bytes) exceeded`,
            });
            continue;
          }
          totalBytesLoaded += buffer.length;
          documents.push({
            id: String(item.id),
            provider: "sharepoint",
            relPath,
            name: safeName,
            format,
            byteSize: buffer.length,
            modifiedTime:
              typeof item.lastModifiedDateTime === "string" ? item.lastModifiedDateTime : null,
            buffer,
          });
        } catch (err) {
          const safeMsg = redactSecrets(err?.message || String(err), [this.accessToken]);
          if (/413 guard|exceeded maximum allowed size/i.test(safeMsg)) {
            skippedOversized.push({ relPath, maxBytes, reason: safeMsg });
          } else {
            skippedUnreadable.push({ relPath, reason: safeMsg });
          }
        }
      }
    };

    await traverse(this.folderId, "", 0);
    documents.sort((a, b) => deterministicCompare(a.relPath, b.relPath));

    return {
      source: "sharepoint",
      rootLabel: `sharepoint://${this.driveId}/${this.folderId}`,
      documents,
      skippedSymlinks: [],
      skippedOversized,
      skippedUnsupported,
      skippedUnreadable,
    };
  }
}

/**
 * Factory for the 3 supported source adapters (`local`, `gdrive`, `sharepoint`).
 */
export function createSourceProvider(options = {}) {
  const source = String(options.source || "local").toLowerCase();
  if (source === "local") {
    return new LocalFolderProvider(options);
  }
  if (source === "gdrive") {
    return new GoogleDriveProvider(options);
  }
  if (source === "sharepoint") {
    return new SharePointProvider(options);
  }
  throw new Error(`Unsupported --source "${source}" (expected local|gdrive|sharepoint)`);
}
