/**
 * Pure Node.js zero-dependency `.docx`, `.md`, and `.txt` document text extractor.
 *
 * Parses Office Open XML (`.docx`) archives using pure `node:zlib` (`inflateRawSync`
 * with strict `maxOutputLength` cap) and a minimal ZIP EOCD / Central Directory /
 * Local File Header reader targeting `word/document.xml` — zero Microsoft Word,
 * zero LibreOffice, zero third-party npm packages.
 *
 * Security & Zip-Bomb Guards:
 * - Strict workspace path-traversal & symlink rejection (via `resolveSafeWorkspacePath` + `O_NOFOLLOW`)
 * - Max compressed `.docx` file size (default 5 MiB)
 * - Max ZIP entry count (default 256)
 * - Max uncompressed `word/document.xml` size (default 2 MiB) & `inflateRawSync` `maxOutputLength` cap
 * - Max total declared uncompressed size across archive (default 10 MiB)
 * - Max compression ratio check (default 100:1 for payloads > 4 KiB)
 * - Reject path traversal in ZIP entry names (`..`, leading `/`, Windows drive letters, NUL/control chars)
 * - Reject encrypted ZIP entries (General Purpose Bit Flag bit 0)
 * - Reject ZIP64 / multi-disk archives, duplicate `word/document.xml`, and CRC-32 mismatches
 * - Reject XML `<!DOCTYPE` / `<!ENTITY` declarations (XXE / billion-laughs defense)
 * - Strict fatal UTF-8 decoding for `.md` and `.txt` files
 *
 * @license Apache-2.0
 */

import { closeSync, constants as fsConstants, fstatSync, openSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";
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
const O_NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0;
const FATAL_UTF8_DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export const SUPPORTED_EXTENSIONS = Object.freeze(new Set([".docx", ".md", ".txt"]));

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
 * @returns {string}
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
      "ZIP entry name contains NUL or control characters",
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
        codePoint <= 0 ||
        codePoint > 0x10ffff ||
        (codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        return "";
      }
      return String.fromCodePoint(codePoint);
    }
  );
}

/**
 * Extracts paragraphs from OOXML `word/document.xml` in strictly linear O(N) time,
 * blocking XXE/DTD declarations, handling self-closing `<w:p .../>` / `<w:t .../>`,
 * preserving outer paragraph text around nested `<w:p>`, and supporting
 * `<w:tab/>`, `<w:br/>`, and `<w:cr/>`.
 *
 * @param {string} xml
 * @returns {string[]}
 */
const WORDPROCESSINGML_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

function resolveWordprocessingMlPrefix(xml) {
  const nsMatch =
    /xmlns:([A-Za-z_][A-Za-z0-9._-]*)\s*=\s*["']http:\/\/schemas\.openxmlformats\.org\/wordprocessingml\/2006\/main["']/i.exec(
      xml.slice(0, 4096)
    );
  if (nsMatch) return nsMatch[1];
  if (new RegExp(`xmlns\\s*=\\s*["']${WORDPROCESSINGML_NS}["']`, "i").test(xml.slice(0, 4096))) {
    return "";
  }
  return "w";
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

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

  const prefix = resolveWordprocessingMlPrefix(xml);
  const tagPrefix = prefix ? `${escapeRegExp(prefix)}:` : "";
  const rootCheckRe = new RegExp(`<${tagPrefix}(?:document|body|footnotes|endnotes|hdr|ftr)(?=[\\s/>])`);
  if (!rootCheckRe.test(xml)) {
    throw new DocxSecurityError(
      `Invalid OOXML WordprocessingML root element (expected <${prefix ? `${prefix}:` : ""}document|footnotes|endnotes>)`,
      "INVALID_DOCX_XML"
    );
  }

  const paragraphs = [];
  const pStack = [];
  let inText = false;
  let textStart = -1;
  let tableDepth = 0;
  let currentRowCells = null;
  let currentCellBuf = null;
  let currentCellSpan = 1;
  let fallbackDepth = 0;

  const pushParagraphText = (rawText) => {
    const cleaned = rawText.replace(/\r/g, "");
    if (currentCellBuf !== null) {
      const cellText = cleaned.replace(/\n+/g, " ").replace(/\|/g, "/").trim();
      if (cellText) currentCellBuf.push(cellText);
      return;
    }
    if (cleaned.includes("\n")) {
      for (const sub of cleaned.split("\n")) {
        paragraphs.push(sub);
      }
    } else {
      paragraphs.push(cleaned);
    }
  };

  const tagRe = new RegExp(
    `<(\\/?)(?:(mc:Fallback)|${tagPrefix}(p|t|tab|br|cr|noBreakHyphen|tbl|tr|tc|gridSpan))(?=[\\s/>])([^<>]*)>`,
    "g"
  );
  let m;
  while ((m = tagRe.exec(xml)) !== null) {
    const isClosing = m[1] === "/";
    const isFallbackTag = Boolean(m[2]);
    const tagName = m[3] || "";
    const rawAttrs = m[4] || "";
    const isSelfClosing = !isClosing && rawAttrs.trimEnd().endsWith("/");

    if (isFallbackTag) {
      if (!isClosing && !isSelfClosing) {
        fallbackDepth += 1;
      } else if (isClosing && fallbackDepth > 0) {
        fallbackDepth -= 1;
      }
      continue;
    }
    if (fallbackDepth > 0) {
      continue;
    }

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

    if (tagName === "tbl") {
      if (!isClosing && !isSelfClosing) {
        tableDepth += 1;
      } else if (isClosing && tableDepth > 0) {
        tableDepth -= 1;
        if (tableDepth === 0) {
          paragraphs.push(""); // Terminate table boundary cleanly
        }
      }
    } else if (tagName === "tr") {
      if (!isClosing && !isSelfClosing && tableDepth === 1) {
        currentRowCells = [];
      } else if (isClosing && tableDepth === 1 && currentRowCells !== null) {
        if (currentRowCells.some((c) => c.length > 0)) {
          paragraphs.push(`| ${currentRowCells.join(" | ")} |`);
        }
        currentRowCells = null;
      }
    } else if (tagName === "tc") {
      if (!isClosing && !isSelfClosing && tableDepth === 1 && currentRowCells !== null) {
        currentCellBuf = [];
        currentCellSpan = 1;
      } else if (isClosing && tableDepth === 1 && currentRowCells !== null && currentCellBuf !== null) {
        currentRowCells.push(currentCellBuf.join(" ").trim());
        for (let s = 1; s < currentCellSpan; s += 1) {
          currentRowCells.push("");
        }
        currentCellBuf = null;
        currentCellSpan = 1;
      }
    } else if (tagName === "gridSpan") {
      if (!isClosing && tableDepth === 1 && currentCellBuf !== null) {
        const valMatch = /\bval\s*=\s*["'](\d{1,2})["']/i.exec(rawAttrs);
        if (valMatch) {
          const parsedSpan = Number(valMatch[1]);
          if (Number.isInteger(parsedSpan) && parsedSpan >= 1 && parsedSpan <= 32) {
            currentCellSpan = parsedSpan;
          }
        }
      }
    } else if (tagName === "p") {
      if (isSelfClosing) {
        if (currentCellBuf === null) {
          paragraphs.push("");
        }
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
    } else if (tagName === "noBreakHyphen") {
      if (!isClosing && pStack.length > 0) {
        pStack[pStack.length - 1].push("-");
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
  let relsEntry = null;
  let footnotesEntry = null;
  let endnotesEntry = null;
  const headerFooterEntries = [];
  const allEntriesByName = new Map();
  const seenExtraNames = new Set();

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

    const entryMeta = {
      name: safeName,
      flags,
      method,
      crc32,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    };
    if (allEntriesByName.has(safeName)) {
      if (safeName === "word/document.xml" || safeName === "_rels/.rels") {
        throw new DocxSecurityError(
          `Ambiguous DOCX archive: duplicate ${safeName} entry`,
          "DUPLICATE_DOCUMENT_XML"
        );
      }
    } else {
      allEntriesByName.set(safeName, entryMeta);
    }

    if (safeName === "_rels/.rels") {
      relsEntry = entryMeta;
    } else if (safeName === "word/document.xml") {
      if (uncompressedSize > limits.maxUncompressedXmlBytes) {
        throw new DocxSecurityError(
          `word/document.xml declared size (${uncompressedSize} bytes) exceeds cap (${limits.maxUncompressedXmlBytes} bytes)`,
          "ZIP_BOMB_XML_SIZE"
        );
      }
      documentEntry = entryMeta;
    } else if (
      safeName === "word/footnotes.xml" ||
      safeName === "word/endnotes.xml" ||
      /^word\/(?:header|footer)\d*\.xml$/.test(safeName)
    ) {
      if (seenExtraNames.has(safeName)) {
        throw new DocxSecurityError(
          `Ambiguous DOCX archive: duplicate ${safeName} entry`,
          "DUPLICATE_DOCUMENT_XML"
        );
      }
      seenExtraNames.add(safeName);
      if (uncompressedSize > limits.maxUncompressedXmlBytes) {
        throw new DocxSecurityError(
          `${safeName} declared size (${uncompressedSize} bytes) exceeds cap (${limits.maxUncompressedXmlBytes} bytes)`,
          "ZIP_BOMB_XML_SIZE"
        );
      }
      if (safeName === "word/footnotes.xml") footnotesEntry = entryMeta;
      else if (safeName === "word/endnotes.xml") endnotesEntry = entryMeta;
      else headerFooterEntries.push(entryMeta);
    }

    cursor = headerEnd;
  }

  const readValidatedXmlEntry = (entry, maxBytesRemaining) => {
    const lfh = entry.localHeaderOffset;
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
    const dataEnd = dataStart + entry.compressedSize;
    if (dataStart > cdOffset || dataEnd > cdOffset) {
      throw new DocxSecurityError("Compressed payload extends beyond Central Directory", "CORRUPT_ZIP");
    }
    const localName = validateZipEntryName(
      buffer.subarray(lfh + 30, lfh + 30 + localNameLen).toString("utf8")
    );
    if (localName !== entry.name) {
      throw new DocxSecurityError(
        `ZIP Local File Header filename mismatch ("${localName}" vs "${entry.name}")`,
        "CORRUPT_ZIP"
      );
    }
    if (localMethod !== entry.method) {
      throw new DocxSecurityError(
        `ZIP Local File Header compression method mismatch (${localMethod} vs ${entry.method})`,
        "CORRUPT_ZIP"
      );
    }
    if (
      (localFlags & 0x0008) === 0 &&
      (localCrc !== entry.crc32 ||
        localCompressedSize !== entry.compressedSize ||
        localUncompressedSize !== entry.uncompressedSize)
    ) {
      throw new DocxSecurityError(
        "ZIP Local File Header metadata does not match Central Directory",
        "CORRUPT_ZIP"
      );
    }

    const compressedPayload = buffer.subarray(dataStart, dataEnd);
    let xmlBuffer;
    if (entry.method === 0) {
      if (compressedPayload.length > maxBytesRemaining) {
        throw new DocxSecurityError(
          `Stored ${entry.name} (${compressedPayload.length} bytes) exceeds cap (${maxBytesRemaining} bytes)`,
          "ZIP_BOMB_XML_SIZE"
        );
      }
      xmlBuffer = compressedPayload;
    } else if (entry.method === 8) {
      try {
        xmlBuffer = inflateRawSync(compressedPayload, {
          maxOutputLength: maxBytesRemaining,
        });
      } catch (err) {
        if (
          err?.code === "ERR_BUFFER_TOO_LARGE" ||
          /maxOutputLength|too large|buffer length/i.test(String(err?.message || ""))
        ) {
          throw new DocxSecurityError(
            `Zip-bomb guard: inflated ${entry.name} exceeded ${maxBytesRemaining} bytes`,
            "ZIP_BOMB_INFLATE_LIMIT"
          );
        }
        throw new DocxSecurityError(
          `Failed to inflate ${entry.name}: ${err?.message || String(err)}`,
          "CORRUPT_DEFLATE"
        );
      }
    } else {
      throw new DocxSecurityError(
        `Unsupported ZIP compression method ${entry.method} (only STORE=0 and DEFLATE=8 supported)`,
        "UNSUPPORTED_COMPRESSION"
      );
    }

    if (xmlBuffer.length > maxBytesRemaining) {
      throw new DocxSecurityError(
        `Inflated ${entry.name} (${xmlBuffer.length} bytes) exceeds cap (${maxBytesRemaining} bytes)`,
        "ZIP_BOMB_XML_SIZE"
      );
    }
    checkCompressionRatio(entry.compressedSize, xmlBuffer.length, limits, `${entry.name} (inflated)`);

    const actualCrc = computeCrc32(xmlBuffer);
    if (actualCrc !== entry.crc32) {
      throw new DocxSecurityError(
        `CRC-32 mismatch for ${entry.name} (expected 0x${entry.crc32.toString(16)}, got 0x${actualCrc.toString(16)})`,
        "CRC_MISMATCH"
      );
    }
    return xmlBuffer;
  };

  let remainingXmlBudget = limits.maxUncompressedXmlBytes;

  // Always resolve `_rels/.rels` officeDocument relationship FIRST when present,
  // so a decoy `word/document.xml` cannot override a declared `word/document2.xml` main part.
  if (relsEntry) {
    const relsBuf = readValidatedXmlEntry(relsEntry, Math.min(remainingXmlBudget, 256 * 1024));
    remainingXmlBudget -= relsBuf.length;
    const relsXml = relsBuf.toString("utf8");
    if (/<!(?:DOCTYPE|ENTITY)\b/i.test(relsXml)) {
      throw new DocxSecurityError(
        "Blocked XML DOCTYPE/ENTITY declaration in _rels/.rels (XXE protection)",
        "XML_XXE_BLOCKED"
      );
    }
    const relTagRe = /<Relationship\b([^<>]*)>/gi;
    let rm;
    while ((rm = relTagRe.exec(relsXml)) !== null) {
      const attrs = rm[1] || "";
      const relType = /\bType\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
      if (!relType || !/\/relationships\/officeDocument$/i.test(relType)) continue;
      const targetMatch = /\bTarget\s*=\s*["']([^"']+)["']/i.exec(attrs);
      if (!targetMatch) continue;
      const normalizedTarget = validateZipEntryName(targetMatch[1].replace(/^\/+/, ""));
      const candidate = allEntriesByName.get(normalizedTarget);
      if (!candidate) {
        throw new DocxSecurityError(
          `Declared officeDocument target "${normalizedTarget}" is missing from .docx archive`,
          "MISSING_DOCUMENT_XML"
        );
      }
      if (candidate.uncompressedSize > limits.maxUncompressedXmlBytes) {
        throw new DocxSecurityError(
          `${normalizedTarget} declared size (${candidate.uncompressedSize} bytes) exceeds cap (${limits.maxUncompressedXmlBytes} bytes)`,
          "ZIP_BOMB_XML_SIZE"
        );
      }
      documentEntry = candidate;
      break;
    }
  }

  if (!documentEntry) {
    throw new DocxSecurityError(
      "Missing word/document.xml: file is not a valid .docx document",
      "MISSING_DOCUMENT_XML"
    );
  }

  const docXmlBuf = readValidatedXmlEntry(documentEntry, remainingXmlBudget);
  remainingXmlBudget -= docXmlBuf.length;
  const paragraphs = extractParagraphsFromDocumentXml(docXmlBuf.toString("utf8"));

  let totalXmlCompressed = documentEntry.compressedSize;
  let totalXmlUncompressed = docXmlBuf.length;

  headerFooterEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const extraEntry of [...headerFooterEntries, footnotesEntry, endnotesEntry]) {
    if (!extraEntry) continue;
    const extraBuf = readValidatedXmlEntry(extraEntry, Math.max(0, remainingXmlBudget));
    remainingXmlBudget -= extraBuf.length;
    totalXmlCompressed += extraEntry.compressedSize;
    totalXmlUncompressed += extraBuf.length;
    const extraParagraphs = extractParagraphsFromDocumentXml(extraBuf.toString("utf8")).filter(
      (p) => p.trim().length > 0
    );
    paragraphs.push(...extraParagraphs);
  }

  return {
    text: paragraphs.join("\n"),
    paragraphs,
    entryCount: totalEntries,
    xmlCompressedBytes: totalXmlCompressed,
    xmlUncompressedBytes: totalXmlUncompressed,
  };
}

/**
 * Extracts normalized text lines from an in-memory `.docx`, `.md`, or `.txt` Buffer
 * (used by local, Google Drive, and SharePoint adapters).
 *
 * @param {Buffer} buffer
 * @param {"docx" | "md" | "txt"} format
 * @param {Partial<typeof DOCX_LIMITS>} [customLimits]
 */
export function extractTextFromBuffer(buffer, format, customLimits = {}) {
  const limits = { ...DOCX_LIMITS, ...customLimits };
  if (!Buffer.isBuffer(buffer)) {
    throw new DocxSecurityError("Expected a Node.js Buffer for document extraction", "INVALID_INPUT");
  }
  const normalizedFormat = String(format || "").toLowerCase().replace(/^\./, "");

  if (normalizedFormat === "docx") {
    const parsed = parseDocxBuffer(buffer, limits);
    return {
      format: "docx",
      text: parsed.text,
      lines: parsed.paragraphs,
      byteSize: buffer.length,
      metadata: {
        entryCount: parsed.entryCount,
        xmlCompressedBytes: parsed.xmlCompressedBytes,
        xmlUncompressedBytes: parsed.xmlUncompressedBytes,
      },
    };
  }

  if (normalizedFormat === "md" || normalizedFormat === "txt") {
    if (buffer.length > limits.maxTextFileBytes) {
      throw new DocxSecurityError(
        `Text document (${buffer.length} bytes) exceeds maximum allowed (${limits.maxTextFileBytes} bytes)`,
        "FILE_TOO_LARGE"
      );
    }
    let decoded;
    try {
      decoded = FATAL_UTF8_DECODER.decode(buffer);
    } catch {
      throw new DocxSecurityError(
        "Document is not valid UTF-8 text (non-UTF-8 encoding rejected)",
        "INVALID_UTF8"
      );
    }
    const cleanText = decoded.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    return {
      format: /** @type {"md" | "txt"} */ (normalizedFormat),
      text: cleanText,
      lines: cleanText.split("\n"),
      byteSize: buffer.length,
      metadata: {},
    };
  }

  throw new DocxSecurityError(
    `Unsupported document format "${format}": supported formats are docx, md, txt`,
    "UNSUPPORTED_FORMAT"
  );
}

/**
 * Safely reads a `.docx`, `.md`, or `.txt` file strictly inside `workspaceRoot` using `O_NOFOLLOW`.
 *
 * @param {string} workspaceRoot
 * @param {string} targetPath
 * @param {Partial<typeof DOCX_LIMITS>} [customLimits]
 */
export function readDocumentFile(workspaceRoot, targetPath, customLimits = {}) {
  const limits = { ...DOCX_LIMITS, ...customLimits };
  const { absPath, relPath } = resolveSafeWorkspacePath(workspaceRoot, targetPath, {
    mustExist: true,
  });

  const ext = extname(absPath).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new DocxSecurityError(
      `Unsupported document extension "${ext || "(none)"}": supported formats are .docx, .md, .txt`,
      "UNSUPPORTED_FORMAT"
    );
  }

  const fd = openSync(absPath, fsConstants.O_RDONLY | O_NOFOLLOW);
  let raw;
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new DocxSecurityError(`Path is not a regular file: "${relPath}"`, "NOT_A_FILE");
    }
    const maxAllowed = ext === ".docx" ? limits.maxCompressedFileBytes : limits.maxTextFileBytes;
    if (st.size > maxAllowed) {
      throw new DocxSecurityError(
        `Document "${relPath}" (${st.size} bytes) exceeds maximum allowed (${maxAllowed} bytes)`,
        "FILE_TOO_LARGE"
      );
    }
    raw = readFileSync(fd);
  } finally {
    closeSync(fd);
  }

  const extracted = extractTextFromBuffer(raw, /** @type {"docx" | "md" | "txt"} */ (ext.slice(1)), limits);
  return {
    absPath,
    relPath,
    rawBuffer: raw,
    ...extracted,
  };
}

function escapeXml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * Pure-JS minimal ZIP builder (zero dependencies) for generating valid `.docx` fixtures
 * and testing OOXML parsing without external libraries or Microsoft Word.
 *
 * @param {Array<{
 *   name: string,
 *   data: Buffer | string,
 *   method?: number,
 *   flags?: number,
 *   crc32?: number,
 *   rawCompressedData?: Buffer,
 *   declaredCompressedSize?: number,
 *   declaredUncompressedSize?: number,
 * }>} entries
 * @returns {Buffer}
 */
export function buildZipBuffer(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const rawData = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(String(entry.data ?? ""), "utf8");
    const method = entry.method ?? 8;
    const flags = entry.flags ?? 0;
    const compressedData =
      entry.rawCompressedData ?? (method === 8 ? deflateRawSync(rawData) : rawData);
    const crc = entry.crc32 ?? computeCrc32(rawData);
    const declaredCompressedSize = entry.declaredCompressedSize ?? compressedData.length;
    const declaredUncompressedSize = entry.declaredUncompressedSize ?? rawData.length;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(ZIP_LFH_SIG, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(crc >>> 0, 14);
    lfh.writeUInt32LE(declaredCompressedSize >>> 0, 18);
    lfh.writeUInt32LE(declaredUncompressedSize >>> 0, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, compressedData);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(ZIP_CD_SIG, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(flags, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc >>> 0, 16);
    cdh.writeUInt32LE(declaredCompressedSize >>> 0, 20);
    cdh.writeUInt32LE(declaredUncompressedSize >>> 0, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset >>> 0, 42);

    cdParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressedData.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(ZIP_EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length >>> 0, 12);
  eocd.writeUInt32LE(offset >>> 0, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

/**
 * Programmatically builds a standards-compliant minimal OOXML `.docx` Buffer from paragraph strings.
 *
 * @param {string[]} paragraphs
 * @param {{ extraXml?: string, method?: number }} [options]
 * @returns {Buffer}
 */
export function buildDocxBuffer(paragraphs, { extraXml = "", method = 8 } = {}) {
  const body = (Array.isArray(paragraphs) ? paragraphs : [])
    .map((p) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(p)}</w:t></w:r></w:p>`)
    .join("");
  const docXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>${body}${extraXml}</w:body></w:document>`;
  const relsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;
  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `</Types>`;

  return buildZipBuffer([
    { name: "[Content_Types].xml", data: contentTypesXml, method },
    { name: "_rels/.rels", data: relsXml, method },
    { name: "word/document.xml", data: docXml, method },
  ]);
}
