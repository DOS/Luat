/**
 * Pure Node.js zero-dependency `.docx`, `.md`, and `.txt` contract text extractor.
 *
 * Parses Office Open XML (`.docx`) archives using pure `node:zlib` (`inflateRawSync`
 * with strict `maxOutputLength` cap) and a minimal ZIP EOCD / Central Directory /
 * Local File Header reader targeting `word/document.xml`.
 *
 * Security & Zip-Bomb Guards:
 * - Strict workspace path-traversal & symlink rejection (via `resolveSafeWorkspacePath`)
 * - Max compressed `.docx` file size (default 5 MiB)
 * - Max ZIP entry count (default 256)
 * - Max uncompressed `word/document.xml` size (default 2 MiB) & `inflateRawSync` `maxOutputLength` cap
 * - Max total declared uncompressed size across archive (default 10 MiB)
 * - Max compression ratio check (default 100:1 for payloads > 4 KiB)
 * - Reject path traversal in ZIP entry names (`..`, leading `/`, Windows drive letters, NUL/control chars)
 * - Reject encrypted ZIP entries (General Purpose Bit Flag bit 0)
 * - Reject ZIP64 / multi-disk archives, duplicate `word/document.xml`, and CRC-32 mismatches
 * - Reject XML `<!DOCTYPE` / `<!ENTITY` declarations (XXE / billion-laughs defense)
 *
 * @license Apache-2.0
 */

import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import { inflateRawSync } from "node:zlib";
import { ASCII_CONTROL_RE, resolveSafeWorkspacePath } from "./security.mjs";

export const DOCX_LIMITS = Object.freeze({
  maxCompressedFileBytes: 5 * 1024 * 1024, // 5 MiB
  maxEntryCount: 256,
  maxUncompressedXmlBytes: 2 * 1024 * 1024, // 2 MiB
  maxTotalUncompressedBytes: 10 * 1024 * 1024, // 10 MiB
  maxCompressionRatio: 100,
  ratioCheckMinBytes: 4096,
  maxTextFileBytes: 2 * 1024 * 1024, // 2 MiB for .md / .txt
});

const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_CD_SIG = 0x02014b50;
const ZIP_LFH_SIG = 0x04034b50;

const SUPPORTED_EXTENSIONS = new Set([".docx", ".md", ".txt"]);

export class DocxSecurityError extends Error {
  /**
   * @param {string} message
   * @param {string} [code]
   */
  constructor(message, code = "DOCX_SECURITY_ERROR") {
    super(message);
    this.name = "DocxSecurityError";
    this.code = code;
  }
}

// Standard IEEE 802.3 CRC-32 table (pure JS, zero deps)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/**
 * Computes unsigned IEEE 802.3 CRC-32 for a Buffer/Uint8Array.
 *
 * @param {Uint8Array} buf
 * @returns {number}
 */
export function computeCrc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Validates a ZIP entry path against traversal, absolute paths, drive letters, and control chars.
 *
 * @param {string} entryName
 */
export function validateZipEntryName(entryName) {
  if (typeof entryName !== "string" || entryName.length === 0 || entryName.length > 512) {
    throw new DocxSecurityError(
      "Invalid ZIP entry name: empty or exceeds 512 characters",
      "INVALID_ZIP_ENTRY_NAME"
    );
  }
  if (entryName.includes("\0") || ASCII_CONTROL_RE.test(entryName)) {
    throw new DocxSecurityError(
      `ZIP entry name contains NUL or control characters`,
      "INVALID_ZIP_ENTRY_NAME"
    );
  }
  if (
    entryName.startsWith("/") ||
    entryName.startsWith("\\") ||
    /^[A-Za-z]:/.test(entryName)
  ) {
    throw new DocxSecurityError(
      `ZIP path traversal blocked: absolute or drive-prefixed entry "${entryName.slice(0, 80)}"`,
      "ZIP_PATH_TRAVERSAL"
    );
  }
  const normalized = entryName.replace(/\\/g, "/");
  const segments = normalized.split("/");
  for (const seg of segments) {
    if (seg === "..") {
      throw new DocxSecurityError(
        `ZIP path traversal blocked: '..' segment in entry "${entryName.slice(0, 80)}"`,
        "ZIP_PATH_TRAVERSAL"
      );
    }
  }
  return normalized;
}

function findEocdOffset(buf) {
  const minEocdSize = 22;
  if (buf.length < minEocdSize) {
    throw new DocxSecurityError("File is too small to be a valid ZIP/.docx archive", "INVALID_ZIP");
  }
  const maxCommentLen = 65535;
  const searchStart = Math.max(0, buf.length - minEocdSize - maxCommentLen);
  for (let i = buf.length - minEocdSize; i >= searchStart; i -= 1) {
    if (buf.readUInt32LE(i) === ZIP_EOCD_SIG) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + minEocdSize + commentLen === buf.length) {
        return i;
      }
    }
  }
  throw new DocxSecurityError(
    "Missing ZIP End of Central Directory (EOCD) signature",
    "INVALID_ZIP"
  );
}

function checkCompressionRatio(compressedSize, uncompressedSize, limits, label) {
  if (uncompressedSize <= limits.ratioCheckMinBytes) {
    return;
  }
  if (compressedSize === 0) {
    throw new DocxSecurityError(
      `Zip-bomb guard triggered for ${label}: non-empty uncompressed payload with 0 compressed bytes`,
      "ZIP_BOMB_RATIO"
    );
  }
  const ratio = uncompressedSize / compressedSize;
  if (ratio > limits.maxCompressionRatio) {
    throw new DocxSecurityError(
      `Zip-bomb guard triggered for ${label}: compression ratio ${ratio.toFixed(1)}x exceeds max ${limits.maxCompressionRatio}x`,
      "ZIP_BOMB_RATIO"
    );
  }
}

/**
 * Decodes XML character entities (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;`, `&#NNN;`, `&#xHHH;`)
 * safely without double-unescaping.
 *
 * @param {string} raw
 * @returns {string}
 */
export function decodeXmlEntities(raw) {
  return String(raw ?? "").replace(
    /&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/g,
    (full, entity) => {
      if (entity === "amp") return "&";
      if (entity === "lt") return "<";
      if (entity === "gt") return ">";
      if (entity === "quot") return '"';
      if (entity === "apos") return "'";
      const codePoint =
        entity[1] === "x" || entity[1] === "X"
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
      if (
        !Number.isInteger(codePoint) ||
        codePoint < 0 ||
        codePoint > 0x10ffff ||
        (codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        return "";
      }
      if (codePoint === 0) return "";
      return String.fromCodePoint(codePoint);
    }
  );
}

/**
 * Extracts paragraphs from OOXML `word/document.xml` in strictly linear O(N) time,
 * blocking XXE/DTD declarations, properly handling self-closing `<w:p .../>` / `<w:t .../>`,
 * preserving outer paragraph text around nested `<w:p>` (e.g., textboxes/shapes),
 * and supporting `<w:tab/>`, `<w:br/>`/`<w:br></w:br>`, and `<w:cr/>`.
 *
 * @param {string} xml
 * @returns {string[]}
 */
export function extractParagraphsFromDocumentXml(xml) {
  if (typeof xml !== "string" || xml.trim().length === 0) {
    throw new DocxSecurityError("word/document.xml is empty", "INVALID_DOCX_XML");
  }
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml)) {
    throw new DocxSecurityError(
      "Blocked XML DOCTYPE/ENTITY declaration in word/document.xml (XXE protection)",
      "XML_XXE_BLOCKED"
    );
  }

  const paragraphs = [];
  const pStack = [];
  let inText = false;
  let textStart = -1;

  const pushParagraphText = (rawText) => {
    const cleaned = rawText.replace(/\r/g, "");
    if (cleaned.includes("\n")) {
      for (const sub of cleaned.split("\n")) {
        paragraphs.push(sub);
      }
    } else {
      paragraphs.push(cleaned);
    }
  };

  // Single linear-time tag scanner (zero backtracking / zero O(N^2) ReDoS)
  const tagRe = /<(\/?)w:(p|t|tab|br|cr)(?=[\s/>])([^>]*)>/g;
  let m;
  while ((m = tagRe.exec(xml)) !== null) {
    const isClosing = m[1] === "/";
    const tagName = m[2];
    const rawAttrs = m[3] || "";
    const isSelfClosing = !isClosing && rawAttrs.trimEnd().endsWith("/");

    if (inText) {
      if (isClosing && tagName === "t") {
        if (pStack.length > 0 && textStart >= 0) {
          pStack[pStack.length - 1].push(decodeXmlEntities(xml.slice(textStart, m.index)));
        }
        inText = false;
        textStart = -1;
      }
      continue;
    }

    if (tagName === "p") {
      if (isSelfClosing) {
        paragraphs.push("");
      } else if (!isClosing) {
        pStack.push([]);
      } else if (pStack.length > 0) {
        const buf = pStack.pop();
        pushParagraphText(buf.join(""));
      }
    } else if (tagName === "t") {
      if (!isClosing && !isSelfClosing && pStack.length > 0) {
        inText = true;
        textStart = tagRe.lastIndex;
      }
    } else if (tagName === "tab") {
      if (!isClosing && pStack.length > 0) {
        pStack[pStack.length - 1].push("\t");
      }
    } else if (tagName === "br" || tagName === "cr") {
      if (!isClosing && pStack.length > 0) {
        pStack[pStack.length - 1].push("\n");
      }
    }
  }

  return paragraphs;
}

/**
 * Parses a `.docx` Buffer using pure `node:zlib`, validating all ZIP security guards
 * and extracting `word/document.xml` paragraphs.
 *
 * @param {Buffer} buffer
 * @param {Partial<typeof DOCX_LIMITS>} [customLimits]
 * @returns {{
 *   text: string,
 *   paragraphs: string[],
 *   entryCount: number,
 *   xmlCompressedBytes: number,
 *   xmlUncompressedBytes: number,
 * }}
 */
export function parseDocxBuffer(buffer, customLimits = {}) {
  const limits = { ...DOCX_LIMITS, ...customLimits };
  if (!Buffer.isBuffer(buffer)) {
    throw new DocxSecurityError("Expected a Node.js Buffer for .docx parsing", "INVALID_INPUT");
  }
  if (buffer.length > limits.maxCompressedFileBytes) {
    throw new DocxSecurityError(
      `DOCX compressed size (${buffer.length} bytes) exceeds maximum allowed (${limits.maxCompressedFileBytes} bytes)`,
      "FILE_TOO_LARGE"
    );
  }

  const eocdOffset = findEocdOffset(buffer);
  const diskNumber = buffer.readUInt16LE(eocdOffset + 4);
  const cdStartDisk = buffer.readUInt16LE(eocdOffset + 6);
  const entriesOnDisk = buffer.readUInt16LE(eocdOffset + 8);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new DocxSecurityError("Multi-disk ZIP archives are not supported", "UNSUPPORTED_ZIP");
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new DocxSecurityError("ZIP64 archives are not supported", "UNSUPPORTED_ZIP64");
  }
  if (totalEntries === 0) {
    throw new DocxSecurityError("ZIP archive contains zero entries", "INVALID_ZIP");
  }
  if (totalEntries > limits.maxEntryCount) {
    throw new DocxSecurityError(
      `ZIP entry count (${totalEntries}) exceeds maximum allowed (${limits.maxEntryCount})`,
      "TOO_MANY_ENTRIES"
    );
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new DocxSecurityError(
      "ZIP Central Directory extends past EOCD offset",
      "CORRUPT_ZIP"
    );
  }

  let cursor = cdOffset;
  let totalDeclaredUncompressed = 0;
  let documentEntry = null;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > cdOffset + cdSize) {
      throw new DocxSecurityError(
        "Truncated ZIP Central Directory entry header",
        "CORRUPT_ZIP"
      );
    }
    if (buffer.readUInt32LE(cursor) !== ZIP_CD_SIG) {
      throw new DocxSecurityError("Invalid ZIP Central Directory signature", "CORRUPT_ZIP");
    }

    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const crc32 = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const headerEnd = cursor + 46 + nameLen + extraLen + commentLen;
    if (headerEnd > cdOffset + cdSize) {
      throw new DocxSecurityError("Truncated ZIP Central Directory entry data", "CORRUPT_ZIP");
    }

    if ((flags & 0x0001) !== 0) {
      throw new DocxSecurityError(
        "Encrypted ZIP entries are not supported",
        "ENCRYPTED_ZIP_ENTRY"
      );
    }

    const rawName = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    const safeName = validateZipEntryName(rawName);

    totalDeclaredUncompressed += uncompressedSize;
    if (totalDeclaredUncompressed > limits.maxTotalUncompressedBytes) {
      throw new DocxSecurityError(
        `ZIP total declared uncompressed size (${totalDeclaredUncompressed} bytes) exceeds cap (${limits.maxTotalUncompressedBytes} bytes)`,
        "ZIP_BOMB_TOTAL_SIZE"
      );
    }
    checkCompressionRatio(compressedSize, uncompressedSize, limits, safeName);

    if (safeName === "word/document.xml") {
      if (documentEntry !== null) {
        throw new DocxSecurityError(
          "Ambiguous DOCX archive: duplicate word/document.xml entry",
          "DUPLICATE_DOCUMENT_XML"
        );
      }
      if (uncompressedSize > limits.maxUncompressedXmlBytes) {
        throw new DocxSecurityError(
          `word/document.xml declared size (${uncompressedSize} bytes) exceeds cap (${limits.maxUncompressedXmlBytes} bytes)`,
          "ZIP_BOMB_XML_SIZE"
        );
      }
      documentEntry = {
        name: safeName,
        flags,
        method,
        crc32,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      };
    }

    cursor = headerEnd;
  }

  if (!documentEntry) {
    throw new DocxSecurityError(
      "Missing word/document.xml: file is not a valid .docx document",
      "MISSING_DOCUMENT_XML"
    );
  }

  const lfh = documentEntry.localHeaderOffset;
  if (lfh + 30 > cdOffset) {
    throw new DocxSecurityError("Invalid Local File Header offset", "CORRUPT_ZIP");
  }
  if (buffer.readUInt32LE(lfh) !== ZIP_LFH_SIG) {
    throw new DocxSecurityError("Invalid Local File Header signature", "CORRUPT_ZIP");
  }
  const localFlags = buffer.readUInt16LE(lfh + 6);
  if ((localFlags & 0x0001) !== 0) {
    throw new DocxSecurityError("Encrypted Local File Header entry rejected", "ENCRYPTED_ZIP_ENTRY");
  }
  const localMethod = buffer.readUInt16LE(lfh + 8);
  const localCrc = buffer.readUInt32LE(lfh + 14);
  const localCompressedSize = buffer.readUInt32LE(lfh + 18);
  const localUncompressedSize = buffer.readUInt32LE(lfh + 22);
  const localNameLen = buffer.readUInt16LE(lfh + 26);
  const localExtraLen = buffer.readUInt16LE(lfh + 28);
  const dataStart = lfh + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + documentEntry.compressedSize;
  if (dataStart > cdOffset || dataEnd > cdOffset) {
    throw new DocxSecurityError("Compressed payload extends beyond Central Directory", "CORRUPT_ZIP");
  }
  const localName = validateZipEntryName(
    buffer.subarray(lfh + 30, lfh + 30 + localNameLen).toString("utf8")
  );
  if (localName !== documentEntry.name) {
    throw new DocxSecurityError(
      `ZIP Local File Header filename mismatch ("${localName}" vs "${documentEntry.name}")`,
      "CORRUPT_ZIP"
    );
  }
  if (localMethod !== documentEntry.method) {
    throw new DocxSecurityError(
      `ZIP Local File Header compression method mismatch (${localMethod} vs ${documentEntry.method})`,
      "CORRUPT_ZIP"
    );
  }
  if (
    (localFlags & 0x0008) === 0 &&
    (localCrc !== documentEntry.crc32 ||
      localCompressedSize !== documentEntry.compressedSize ||
      localUncompressedSize !== documentEntry.uncompressedSize)
  ) {
    throw new DocxSecurityError(
      "ZIP Local File Header metadata does not match Central Directory",
      "CORRUPT_ZIP"
    );
  }

  const compressedPayload = buffer.subarray(dataStart, dataEnd);
  let xmlBuffer;
  if (documentEntry.method === 0) {
    if (compressedPayload.length > limits.maxUncompressedXmlBytes) {
      throw new DocxSecurityError(
        `Stored word/document.xml (${compressedPayload.length} bytes) exceeds cap (${limits.maxUncompressedXmlBytes} bytes)`,
        "ZIP_BOMB_XML_SIZE"
      );
    }
    xmlBuffer = compressedPayload;
  } else if (documentEntry.method === 8) {
    try {
      xmlBuffer = inflateRawSync(compressedPayload, {
        maxOutputLength: limits.maxUncompressedXmlBytes,
      });
    } catch (err) {
      if (
        err?.code === "ERR_BUFFER_TOO_LARGE" ||
        /maxOutputLength|too large|buffer length/i.test(String(err?.message || ""))
      ) {
        throw new DocxSecurityError(
          `Zip-bomb guard: inflated word/document.xml exceeded ${limits.maxUncompressedXmlBytes} bytes`,
          "ZIP_BOMB_INFLATE_LIMIT"
        );
      }
      throw new DocxSecurityError(
        `Failed to inflate word/document.xml: ${err?.message || String(err)}`,
        "CORRUPT_DEFLATE"
      );
    }
  } else {
    throw new DocxSecurityError(
      `Unsupported ZIP compression method ${documentEntry.method} (only STORE=0 and DEFLATE=8 supported)`,
      "UNSUPPORTED_COMPRESSION"
    );
  }

  if (xmlBuffer.length > limits.maxUncompressedXmlBytes) {
    throw new DocxSecurityError(
      `Inflated word/document.xml (${xmlBuffer.length} bytes) exceeds cap (${limits.maxUncompressedXmlBytes} bytes)`,
      "ZIP_BOMB_XML_SIZE"
    );
  }
  checkCompressionRatio(
    documentEntry.compressedSize,
    xmlBuffer.length,
    limits,
    "word/document.xml (inflated)"
  );

  const actualCrc = computeCrc32(xmlBuffer);
  if (actualCrc !== documentEntry.crc32) {
    throw new DocxSecurityError(
      `CRC-32 mismatch for word/document.xml (expected 0x${documentEntry.crc32.toString(16)}, got 0x${actualCrc.toString(16)})`,
      "CRC_MISMATCH"
    );
  }

  const xmlText = xmlBuffer.toString("utf8");
  const paragraphs = extractParagraphsFromDocumentXml(xmlText);

  return {
    text: paragraphs.join("\n"),
    paragraphs,
    entryCount: totalEntries,
    xmlCompressedBytes: documentEntry.compressedSize,
    xmlUncompressedBytes: xmlBuffer.length,
  };
}

/**
 * Safely reads a `.docx`, `.md`, or `.txt` contract strictly inside `workspaceRoot`.
 * Rejects symlinks, path traversal, unsupported extensions, oversized files, and zip bombs.
 *
 * @param {string} workspaceRoot
 * @param {string} targetPath
 * @param {Partial<typeof DOCX_LIMITS>} [customLimits]
 * @returns {{
 *   absPath: string,
 *   relPath: string,
 *   format: "docx" | "md" | "txt",
 *   text: string,
 *   lines: string[],
 *   byteSize: number,
 *   metadata: Record<string, unknown>,
 * }}
 */
export function readContractFile(workspaceRoot, targetPath, customLimits = {}) {
  const limits = { ...DOCX_LIMITS, ...customLimits };
  const { absPath, relPath } = resolveSafeWorkspacePath(workspaceRoot, targetPath, {
    mustExist: true,
  });

  const ext = extname(absPath).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new DocxSecurityError(
      `Unsupported contract file extension "${ext || "(none)"}": supported formats are .docx, .md, .txt`,
      "UNSUPPORTED_FORMAT"
    );
  }

  const st = statSync(absPath);
  if (!st.isFile()) {
    throw new DocxSecurityError(`Contract path is not a regular file: "${relPath}"`, "NOT_A_FILE");
  }

  if (ext === ".docx") {
    if (st.size > limits.maxCompressedFileBytes) {
      throw new DocxSecurityError(
        `DOCX file "${relPath}" (${st.size} bytes) exceeds maximum allowed (${limits.maxCompressedFileBytes} bytes)`,
        "FILE_TOO_LARGE"
      );
    }
    const raw = readFileSync(absPath);
    const parsed = parseDocxBuffer(raw, limits);
    return {
      absPath,
      relPath,
      format: "docx",
      text: parsed.text,
      lines: parsed.paragraphs,
      byteSize: st.size,
      metadata: {
        entryCount: parsed.entryCount,
        xmlCompressedBytes: parsed.xmlCompressedBytes,
        xmlUncompressedBytes: parsed.xmlUncompressedBytes,
      },
    };
  }

  if (st.size > limits.maxTextFileBytes) {
    throw new DocxSecurityError(
      `Contract file "${relPath}" (${st.size} bytes) exceeds maximum allowed (${limits.maxTextFileBytes} bytes)`,
      "FILE_TOO_LARGE"
    );
  }

  const rawText = readFileSync(absPath, "utf8").replace(/\r\n?/g, "\n");
  return {
    absPath,
    relPath,
    format: /** @type {"md" | "txt"} */ (ext.slice(1)),
    text: rawText,
    lines: rawText.split("\n"),
    byteSize: st.size,
    metadata: {},
  };
}
