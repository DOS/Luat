import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

import {
  auditFolder,
  buildAuditCacheKey,
  computeContentHash,
  computeSyncHash,
  extractLegalEntities,
  verifyEntityOffline,
} from "../src/auditor.mjs";
import { parseCliArgs, runCli, shouldFailOnSeverity } from "../src/cli.mjs";
import {
  buildDocxBuffer,
  buildZipBuffer,
  computeCrc32,
  DocxSecurityError,
  extractTextFromBuffer,
  parseDocxBuffer,
  readDocumentFile,
} from "../src/docx-reader.mjs";
import { GoogleDriveProvider, LocalFolderProvider, SharePointProvider } from "../src/providers.mjs";
import {
  buildSarifReport,
  formatCsvReport,
  formatJsonReport,
  formatMarkdownReport,
  SARIF_SCHEMA_URL,
} from "../src/reporters.mjs";
import {
  escapeSpreadsheetFormula,
  formatVietnamIsoDate,
  isSsrfBlockedHost,
  redactObjectDeep,
  redactSecrets,
  sanitizeCloudSegment,
  validateDosLawBaseUrl,
  validateGoogleDriveApiBaseUrl,
  validateSharePointDownloadUrl,
  validateSharePointGraphBaseUrl,
} from "../src/security.mjs";

const STARTER_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SAMPLES_DIR = join(STARTER_DIR, "samples");

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "dos-cloud-drive-audit-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function withTempDirAsync(fn) {
  const dir = mkdtempSync(join(tmpdir(), "dos-cloud-drive-audit-"));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function startLoopbackServer(handler) {
  return new Promise((resolveServer, reject) => {
    const server = http.createServer(handler);
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolveServer({
        server,
        origin: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

describe("1. Pure Node.js node:zlib .docx reader & zip-bomb / CRC-32 / XXE guards", () => {
  it("extracts Vietnamese paragraphs, entities, tabs, and breaks from a valid .docx", () => {
    const extraXml =
      `<w:p><w:r><w:t>Nghị định 01/2021/NĐ-CP &amp; Luật 58/2014/QH13 &#x110;iều 2</w:t><w:tab/><w:t>&lt;TTHC 2.002043&gt;</w:t><w:br/><w:t>Dòng kế tiếp</w:t></w:r></w:p>`;
    const buf = buildDocxBuffer(["QUY CHẾ PHÁP CHẾ NỘI BỘ"], { extraXml });
    const parsed = parseDocxBuffer(buf);

    assert.equal(parsed.entryCount, 3);
    assert.equal(parsed.paragraphs.length, 3);
    assert.equal(parsed.paragraphs[0], "QUY CHẾ PHÁP CHẾ NỘI BỘ");
    assert.equal(parsed.paragraphs[1], "Nghị định 01/2021/NĐ-CP & Luật 58/2014/QH13 Điều 2\t<TTHC 2.002043>");
    assert.equal(parsed.paragraphs[2], "Dòng kế tiếp");
  });

  it("blocks zip-bomb exceeding maxOutputLength even when ZIP header lies about uncompressed size", () => {
    const hugeXml = `<w:document><w:body><w:p><w:r><w:t>${"A".repeat(2.5 * 1024 * 1024)}</w:t></w:r></w:p></w:body></w:document>`;
    const rawHuge = Buffer.from(hugeXml, "utf8");
    const deflated = deflateRawSync(rawHuge);
    assert.ok(deflated.length < 30_000);

    const bomb = buildZipBuffer([
      {
        name: "word/document.xml",
        data: rawHuge,
        rawCompressedData: deflated,
        declaredCompressedSize: deflated.length,
        declaredUncompressedSize: 128,
      },
    ]);

    assert.throws(
      () => parseDocxBuffer(bomb),
      (err) => err instanceof DocxSecurityError && err.code === "ZIP_BOMB_INFLATE_LIMIT"
    );
  });

  it("blocks high compression-ratio zip bomb (> 100:1)", () => {
    const repetitive = `<w:document><w:body><w:p><w:r><w:t>${"B".repeat(500_000)}</w:t></w:r></w:p></w:body></w:document>`;
    const buf = buildZipBuffer([{ name: "word/document.xml", data: repetitive }]);
    assert.throws(
      () => parseDocxBuffer(buf),
      (err) => err instanceof DocxSecurityError && err.code === "ZIP_BOMB_RATIO"
    );
  });

  it("blocks excessive ZIP entry count, ZIP path traversal, encrypted entries, CRC-32 mismatch, and XXE", () => {
    // Excessive entry count
    const tooMany = Array.from({ length: 12 }, (_, idx) => ({
      name: `file-${idx}.xml`,
      data: "<x/>",
      method: 0,
    }));
    assert.throws(
      () => parseDocxBuffer(buildZipBuffer(tooMany), { maxEntryCount: 5 }),
      (err) => err instanceof DocxSecurityError && err.code === "TOO_MANY_ENTRIES"
    );

    // Path traversal inside ZIP
    const traversalZip = buildZipBuffer([
      { name: "../evil.txt", data: "escape", method: 0 },
      { name: "word/document.xml", data: "<w:document><w:body/></w:document>", method: 0 },
    ]);
    assert.throws(
      () => parseDocxBuffer(traversalZip),
      (err) => err instanceof DocxSecurityError && err.code === "ZIP_PATH_TRAVERSAL"
    );

    // Encrypted entry
    const encryptedZip = buildZipBuffer([
      {
        name: "word/document.xml",
        data: "<w:document><w:body/></w:document>",
        method: 0,
        flags: 0x0001,
      },
    ]);
    assert.throws(
      () => parseDocxBuffer(encryptedZip),
      (err) => err instanceof DocxSecurityError && err.code === "ENCRYPTED_ZIP_ENTRY"
    );

    // CRC-32 mismatch
    const badCrc = buildZipBuffer([
      {
        name: "word/document.xml",
        data: "<w:document><w:body><w:p><w:r><w:t>Test</w:t></w:r></w:p></w:body></w:document>",
        method: 0,
        crc32: 0xdeadbeef,
      },
    ]);
    assert.throws(
      () => parseDocxBuffer(badCrc),
      (err) => err instanceof DocxSecurityError && err.code === "CRC_MISMATCH"
    );

    // XXE DOCTYPE/ENTITY blocked
    const xxeXml =
      `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>` +
      `<w:document><w:body><w:p><w:r><w:t>&xxe;</w:t></w:r></w:p></w:body></w:document>`;
    const xxeZip = buildZipBuffer([{ name: "word/document.xml", data: xxeXml, method: 8 }]);
    assert.throws(
      () => parseDocxBuffer(xxeZip),
      (err) => err instanceof DocxSecurityError && err.code === "XML_XXE_BLOCKED"
    );
  });

  it("rejects non-UTF-8 .md/.txt buffers and reads bundled sample .docx cleanly", () => {
    const invalidUtf8 = Buffer.from([0xff, 0xfe, 0x00, 0x41]);
    assert.throws(
      () => extractTextFromBuffer(invalidUtf8, "txt"),
      (err) => err instanceof DocxSecurityError && err.code === "INVALID_UTF8"
    );

    const sampleDoc = readDocumentFile(SAMPLES_DIR, "enterprise-registration-policy.docx");
    assert.equal(sampleDoc.format, "docx");
    assert.match(sampleDoc.text, /01\/2021\/NĐ-CP/);
    assert.match(sampleDoc.text, /2\.002043/);
    assert.match(sampleDoc.text, /05\/VBHN-BTC/);
  });
});

describe("2. Security controls: SSRF, origin pinning, downloadUrl guard, secret redaction & CSV safety", () => {
  it("pins DOS, Google Drive, and Microsoft Graph origins strictly over HTTPS", () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateGoogleDriveApiBaseUrl("https://www.googleapis.com"),
      "https://www.googleapis.com"
    );
    assert.equal(
      validateSharePointGraphBaseUrl("https://graph.microsoft.com"),
      "https://graph.microsoft.com"
    );

    assert.throws(() => validateDosLawBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("http://api.dos.ai/v1/law"));
    assert.throws(() => validateGoogleDriveApiBaseUrl("https://evil.googleapis.com"));
    assert.throws(() => validateSharePointGraphBaseUrl("https://graph.microsoft.com.evil.com"));
    assert.throws(() => validateGoogleDriveApiBaseUrl("http://127.0.0.1:9999"));
    assert.equal(
      validateGoogleDriveApiBaseUrl("http://127.0.0.1:9999", { allowLoopback: true }),
      "http://127.0.0.1:9999"
    );
  });

  it("enforces strict HTTPS + non-private-IP validation on SharePoint downloadUrl", () => {
    assert.equal(
      validateSharePointDownloadUrl(
        "https://contoso.sharepoint.com/sites/legal/_layouts/15/download.aspx?tempauth=abc"
      ),
      "https://contoso.sharepoint.com/sites/legal/_layouts/15/download.aspx?tempauth=abc"
    );

    for (const bad of [
      "http://contoso.sharepoint.com/file.docx",
      "https://169.254.169.254/latest/meta-data/",
      "https://10.0.0.5/internal.docx",
      "https://192.168.1.10/secret.docx",
      "https://172.16.0.1/secret.docx",
      "https://127.0.0.1/local.docx",
      "https://[::1]/local.docx",
      "https://[::ffff:127.0.0.1]/local.docx",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://user:pass@contoso.sharepoint.com/file.docx",
      "https://contoso.sharepoint.com:8443/file.docx",
    ]) {
      assert.throws(
        () => validateSharePointDownloadUrl(bad),
        `Expected SharePoint downloadUrl to reject: ${bad}`
      );
    }

    assert.equal(isSsrfBlockedHost("169.254.169.254"), true);
    assert.equal(isSsrfBlockedHost("fd00::1"), true);
    assert.equal(isSsrfBlockedHost("contoso.sharepoint.com"), false);
  });

  it("deeply redacts DOS keys, Google ya29 tokens, Microsoft JWTs, Bearer headers & URL-encoded secrets", () => {
    const fakeDos = "dos_sk_test_secret_token_9999";
    const fakeGoogle = "ya29.a0AfH6SMB_example_google_token_123456";
    const fakeJwt = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.signaturePayloadXYZ123";
    const msg = `Auth Bearer ${fakeDos} google=${fakeGoogle} jwt=${fakeJwt} encoded=${encodeURIComponent(fakeDos)}`;

    const clean = redactSecrets(msg, [fakeDos, fakeGoogle, fakeJwt]);
    assert.ok(!clean.includes(fakeDos));
    assert.ok(!clean.includes(fakeGoogle));
    assert.ok(!clean.includes(fakeJwt));
    assert.ok(!clean.includes(encodeURIComponent(fakeDos)));

    const nested = redactObjectDeep(
      {
        authorization: `Bearer ${fakeDos}`,
        access_token: fakeGoogle,
        nested: [{ note: `Leak ${fakeJwt}` }],
      },
      [fakeDos, fakeGoogle, fakeJwt]
    );
    assert.equal(nested.authorization, "[REDACTED]");
    assert.equal(nested.access_token, "[REDACTED]");
    assert.ok(!nested.nested[0].note.includes(fakeJwt));
  });

  it("neutralizes spreadsheet CSV formula injection payloads and computes Asia/Ho_Chi_Minh date", () => {
    assert.equal(escapeSpreadsheetFormula("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
    assert.equal(escapeSpreadsheetFormula("+SUM(A1:A5)"), "'+SUM(A1:A5)");
    assert.equal(escapeSpreadsheetFormula("-2+3"), "'-2+3");
    assert.equal(escapeSpreadsheetFormula("@SUM(1,2)"), "'@SUM(1,2)");
    assert.equal(escapeSpreadsheetFormula("  =HYPERLINK(\"https://evil\")"), "'  =HYPERLINK(\"https://evil\")");
    assert.equal(escapeSpreadsheetFormula("Decree 168/2025/NĐ-CP"), "Decree 168/2025/NĐ-CP");
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");
  });
});

describe("3. LocalFolderProvider symlink containment & path traversal guards", () => {
  it("blocks symlinks escaping root, broken symlinks, and symlink cycles while reading valid files", async () => {
    await withTempDirAsync(async (baseDir) => {
      const rootDir = join(baseDir, "legal-root");
      const outsideDir = join(baseDir, "outside-secret");
      mkdirSync(rootDir, { recursive: true });
      mkdirSync(outsideDir, { recursive: true });
      mkdirSync(join(rootDir, "sub"), { recursive: true });

      writeFileSync(join(outsideDir, "secret.md"), "Secret 01/2021/NĐ-CP", "utf8");
      writeFileSync(join(rootDir, "valid.md"), "Decree 01/2021/NĐ-CP", "utf8");
      writeFileSync(
        join(rootDir, "sub", "policy.docx"),
        buildDocxBuffer(["Luật 58/2014/QH13 và TTHC 2.002043"])
      );

      // Escaping file symlink
      symlinkSync(join(outsideDir, "secret.md"), join(rootDir, "escape-file.md"));
      // Escaping directory symlink
      symlinkSync(outsideDir, join(rootDir, "escape-dir"));
      // Broken symlink
      symlinkSync(join(rootDir, "does-not-exist.md"), join(rootDir, "broken.md"));
      // Cycle symlink
      symlinkSync(rootDir, join(rootDir, "sub", "loop-back"));

      const provider = new LocalFolderProvider({ folderDir: rootDir });
      const scan = await provider.listAndLoadDocuments();

      assert.deepEqual(
        scan.documents.map((d) => d.relPath),
        ["sub/policy.docx", "valid.md"]
      );
      assert.ok(scan.skippedSymlinks.some((s) => s.relPath === "escape-file.md" && s.reason === "escapes_root"));
      assert.ok(scan.skippedSymlinks.some((s) => s.relPath === "escape-dir" && s.reason === "escapes_root"));
      assert.ok(scan.skippedSymlinks.some((s) => s.relPath === "broken.md" && s.reason === "broken_symlink"));
      assert.ok(scan.skippedSymlinks.some((s) => s.relPath === "sub/loop-back" && s.reason === "symlink_cycle"));
    });
  });
});

describe("4. Offline legal drift audit: superseded chains, VBHN, TTHC, HS & point-in-time dates", () => {
  it("tracks all required superseded chains across point-in-time boundaries", () => {
    const text = [
      "Decree 01/2021/NĐ-CP (vn/nd/2021/01-nd-cp)",
      "Law 58/2014/QH13 and Law 13/2008/QH12",
      "Decree 123/2020/NĐ-CP and Decree 70/2025/NĐ-CP and Decree 254/2026/NĐ-CP",
      "Consolidated text 11/VBHN-VPQH",
      "TTHC 2.002043, 1.001193, 1.004602",
      "HS 8471.30.20, 0901.21.10, 8517.13.00",
    ];
    const extracted = extractLegalEntities(text);

    // On 2026-07-01: 01/2021, 58/2014, 13/2008, 123/2020, 70/2025 are all EXPIRED_SUPERSEDED; 254/2026 is EFFECTIVE
    const on20260701 = extracted.all.map((e) => verifyEntityOffline(e, "2026-07-01"));
    const byDoc = (doc) => on20260701.find((r) => r.kind === "statute" && r.docNumber === doc);

    assert.equal(byDoc("01/2021/NĐ-CP")?.status, "EXPIRED_SUPERSEDED");
    assert.equal(byDoc("01/2021/NĐ-CP")?.replacedByDocNumber, "168/2025/NĐ-CP");
    assert.equal(byDoc("58/2014/QH13")?.status, "EXPIRED_SUPERSEDED");
    assert.equal(byDoc("58/2014/QH13")?.replacedByDocNumber, "41/2024/QH15");
    assert.equal(byDoc("13/2008/QH12")?.status, "EXPIRED_SUPERSEDED");
    assert.equal(byDoc("13/2008/QH12")?.replacedByDocNumber, "48/2024/QH15");
    assert.equal(byDoc("123/2020/NĐ-CP")?.status, "EXPIRED_SUPERSEDED");
    assert.equal(byDoc("123/2020/NĐ-CP")?.replacedByDocNumber, "254/2026/NĐ-CP");
    assert.equal(byDoc("70/2025/NĐ-CP")?.status, "EXPIRED_SUPERSEDED");
    assert.equal(byDoc("70/2025/NĐ-CP")?.replacedByDocNumber, "254/2026/NĐ-CP");
    assert.equal(byDoc("254/2026/NĐ-CP")?.status, "EFFECTIVE");

    // VBHN non-operative warning
    assert.equal(byDoc("11/VBHN-VPQH")?.status, "VBHN_NON_OPERATIVE");
    assert.equal(byDoc("11/VBHN-VPQH")?.isVbhn, true);

    // TTHC codes
    const proc2043 = on20260701.find((r) => r.procedureCode === "2.002043");
    const proc1193 = on20260701.find((r) => r.procedureCode === "1.001193");
    const proc4602 = on20260701.find((r) => r.procedureCode === "1.004602");
    assert.equal(proc2043?.status, "TTHC_DRIFT_ALERT");
    assert.equal(proc1193?.status, "VALID");
    assert.equal(proc4602?.status, "VALID");

    // On 2025-06-15: 123/2020 is AMENDED by 70/2025; 254/2026 is NOT_YET_EFFECTIVE; 01/2021 still EFFECTIVE
    const on20250615 = extracted.all.map((e) => verifyEntityOffline(e, "2025-06-15"));
    const byDoc2025 = (doc) => on20250615.find((r) => r.kind === "statute" && r.docNumber === doc);
    assert.equal(byDoc2025("123/2020/NĐ-CP")?.status, "AMENDED");
    assert.equal(byDoc2025("70/2025/NĐ-CP")?.status, "EFFECTIVE");
    assert.equal(byDoc2025("254/2026/NĐ-CP")?.status, "NOT_YET_EFFECTIVE");
    assert.equal(byDoc2025("01/2021/NĐ-CP")?.status, "EFFECTIVE");
  });
});

describe("5. Incremental SHA-256 cache (contentHash + as_of_date) & stable sync_hash (excluding as_of_date)", () => {
  it("hits cache on unchanged content + same as_of_date, misses on date change, and keeps sync_hash independent of as_of_date", async () => {
    await withTempDirAsync(async (dir) => {
      const folderDir = join(dir, "docs");
      mkdirSync(folderDir, { recursive: true });
      writeFileSync(
        join(folderDir, "policy.md"),
        "Citing Decree 01/2021/NĐ-CP and TTHC 2.002043.\n",
        "utf8"
      );

      const cacheRel = ".audit-cache.json";

      // Run 1: 2026-07-01 -> cache miss
      const run1 = await auditFolder({
        source: "local",
        folderDir,
        workspaceRoot: dir,
        asOfDate: "2026-07-01",
        offline: true,
        cachePath: cacheRel,
      });
      assert.equal(run1.summary.cacheHits, 0);
      assert.equal(run1.summary.cacheMisses, 1);

      // Run 2: same content, same date -> cache hit!
      const run2 = await auditFolder({
        source: "local",
        folderDir,
        workspaceRoot: dir,
        asOfDate: "2026-07-01",
        offline: true,
        cachePath: cacheRel,
      });
      assert.equal(run2.summary.cacheHits, 1);
      assert.equal(run2.summary.cacheMisses, 0);
      assert.equal(run2.files[0].cacheHit, true);
      assert.equal(run2.files[0].sync_hash, run1.files[0].sync_hash);

      // Run 3: same content, different date (2026-07-15) -> cache MISS, but identical findings => IDENTICAL sync_hash!
      const run3 = await auditFolder({
        source: "local",
        folderDir,
        workspaceRoot: dir,
        asOfDate: "2026-07-15",
        offline: true,
        cachePath: cacheRel,
      });
      assert.equal(run3.summary.cacheHits, 0);
      assert.equal(run3.summary.cacheMisses, 1);
      assert.equal(run3.files[0].contentHash, run1.files[0].contentHash);
      assert.equal(
        run3.files[0].sync_hash,
        run1.files[0].sync_hash,
        "sync_hash must remain stable across as_of_date changes when findings do not change"
      );

      // Run 4: date before 2025-07-01 -> different findings => different sync_hash
      const run4 = await auditFolder({
        source: "local",
        folderDir,
        workspaceRoot: dir,
        asOfDate: "2025-05-01",
        offline: true,
        cachePath: cacheRel,
      });
      assert.notEqual(run4.files[0].sync_hash, run1.files[0].sync_hash);

      // Verify helper contracts directly
      const h = computeContentHash(Buffer.from("abc"));
      assert.notEqual(
        buildAuditCacheKey({ provider: "local", relPath: "a.md", contentHash: h, asOfDate: "2026-07-01", mode: "offline" }),
        buildAuditCacheKey({ provider: "local", relPath: "a.md", contentHash: h, asOfDate: "2026-07-02", mode: "offline" })
      );
      assert.equal(
        computeSyncHash({ ...run1.files[0], asOfDate: "2026-07-01" }),
        computeSyncHash({ ...run1.files[0], asOfDate: "2026-09-01" })
      );
    });
  });
});

describe("6. Loopback integration: Mock Google Drive v3 + Mock SharePoint Graph + Mock DOS API v1", () => {
  it("audits paginated Google Drive folder + native Google Doc .docx export with strict credential isolation", async () => {
    const GOOGLE_TOKEN = "ya29.mock_google_drive_token_only_for_google_12345";
    const DOS_KEY = "dos_sk_mock_dos_key_only_for_dos_67890";

    const googleDocxBuf = buildDocxBuffer([
      "Google Doc Policy citing Decree 01/2021/NĐ-CP and vn/nd/2021/01-nd-cp and TTHC 2.002043",
    ]);
    const seenAuthByGoogle = [];
    const seenAuthByDos = [];

    const mockGoogle = await startLoopbackServer((req, res) => {
      const auth = req.headers.authorization || "";
      seenAuthByGoogle.push(auth);
      assert.equal(auth, `Bearer ${GOOGLE_TOKEN}`, "Google Drive must receive ONLY Google OAuth token");
      assert.ok(!auth.includes(DOS_KEY), "DOS API key must NEVER leak to Google Drive");

      const u = new URL(req.url, "http://127.0.0.1");
      if (u.pathname === "/drive/v3/files") {
        const q = u.searchParams.get("q") || "";
        const pageToken = u.searchParams.get("pageToken");
        res.writeHead(200, { "Content-Type": "application/json" });
        if (q.includes("'root-folder-1'") && !pageToken) {
          res.end(
            JSON.stringify({
              nextPageToken: "page-2-token",
              files: [
                {
                  id: "gdoc-1",
                  name: "Enterprise Policy",
                  mimeType: "application/vnd.google-apps.document",
                  modifiedTime: "2026-06-30T10:00:00Z",
                },
                {
                  id: "sub-folder-1",
                  name: "Tax",
                  mimeType: "application/vnd.google-apps.folder",
                },
              ],
            })
          );
          return;
        }
        if (q.includes("'root-folder-1'") && pageToken === "page-2-token") {
          res.end(
            JSON.stringify({
              files: [
                {
                  id: "img-skip",
                  name: "logo.png",
                  mimeType: "image/png",
                  size: "1024",
                },
              ],
            })
          );
          return;
        }
        if (q.includes("'sub-folder-1'")) {
          res.end(
            JSON.stringify({
              files: [
                {
                  id: "md-1",
                  name: "customs.md",
                  mimeType: "text/markdown",
                  size: "80",
                },
              ],
            })
          );
          return;
        }
      }

      if (u.pathname === "/drive/v3/files/gdoc-1/export") {
        res.writeHead(200, {
          "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
        res.end(googleDocxBuf);
        return;
      }

      if (
        u.pathname === "/drive/v3/files/md-1" &&
        u.searchParams.get("alt") === "media" &&
        u.searchParams.get("supportsAllDrives") === "true"
      ) {
        res.writeHead(200, { "Content-Type": "text/markdown" });
        res.end("Export HS 8471.30.20 under Decree 26/2023/NĐ-CP\n");
        return;
      }

      res.writeHead(404);
      res.end("Not Found");
    });

    const mockDos = await startLoopbackServer((req, res) => {
      const auth = req.headers.authorization || "";
      seenAuthByDos.push(auth);
      assert.equal(auth, `Bearer ${DOS_KEY}`, "DOS API must receive ONLY DOS_API_KEY");
      assert.ok(!auth.includes(GOOGLE_TOKEN), "Google token must NEVER leak to DOS API");

      let rawBody = "";
      req.on("data", (chunk) => {
        rawBody += chunk;
      });
      req.on("end", () => {
        const u = new URL(req.url, "http://127.0.0.1");
        res.writeHead(200, { "Content-Type": "application/json" });
        if (req.method === "POST" && u.pathname === "/v1/law/citations/verify") {
          const body = JSON.parse(rawBody);
          if (body.cited_doc_number === "01/2021/NĐ-CP") {
            res.end(
              JSON.stringify({
                verdict: "expired",
                citation_exists: true,
                effective_on_date: false,
                evidence_pack: {
                  confidence: "high",
                  evidence: [
                    {
                      doc_uri: "vn/nd/2021/01-nd-cp",
                      doc_number: "01/2021/NĐ-CP",
                      effectiveness_at_date: "expired",
                      official_url: "https://luat.app/law/vn/nd/2021/01-nd-cp",
                    },
                  ],
                  warnings: ["Replaced by Decree 168/2025/NĐ-CP"],
                },
              })
            );
            return;
          }
          res.end(
            JSON.stringify({
              verdict: "supported",
              citation_exists: true,
              effective_on_date: true,
              evidence_pack: { confidence: "high", evidence: [], warnings: [] },
            })
          );
          return;
        }
        if (req.method === "POST" && u.pathname === "/v1/law/effectiveness") {
          res.end(
            JSON.stringify({
              effectiveness_status: "expired",
              official_url: "https://luat.app/law/vn/nd/2021/01-nd-cp",
              warnings: ["Superseded by vn/nd/2025/168-nd-cp"],
            })
          );
          return;
        }
        if (req.method === "GET" && u.pathname === "/v1/law/procedures/2.002043") {
          res.end(
            JSON.stringify({
              procedure_code: "2.002043",
              name: "Đăng ký thành lập công ty cổ phần",
              state: "UPDATED",
              source_url:
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
              has_drift_alert: true,
              legal_bases: [
                {
                  doc_number: "01/2021/NĐ-CP",
                  effectiveness_status: "expired",
                  drift_alert: true,
                  drift_severity: "expired",
                  drift_message: "Replaced by Decree 168/2025/NĐ-CP",
                },
              ],
            })
          );
          return;
        }
        if (req.method === "GET" && u.pathname === "/v1/law/hs-codes/84713020") {
          res.end(
            JSON.stringify({
              code: "84713020",
              description_vi: "Máy tính xách tay",
              rates: [
                { regime: "EXPORT", rate_pct: 0 },
                { regime: "SCT", rate_pct: 0 },
                { regime: "MFN", rate_pct: 10 },
                { regime: "ATIGA", rate_pct: 5 },
                { regime: "EVFTA", rate_pct: 2 },
              ],
              source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
            })
          );
          return;
        }
        res.writeHead(404);
        res.end(JSON.stringify({ error: { message: "Not found" } }));
      });
    });

    try {
      const report = await auditFolder({
        source: "gdrive",
        folderId: "root-folder-1",
        asOfDate: "2026-07-01",
        offline: false,
        dosApiKey: DOS_KEY,
        dosBaseUrl: `${mockDos.origin}/v1/law`,
        googleAccessToken: GOOGLE_TOKEN,
        googleApiBaseUrl: mockGoogle.origin,
        allowLoopback: true,
      });

      assert.equal(report.source, "gdrive");
      assert.equal(report.mode, "live");
      assert.equal(report.summary.filesScanned, 2);
      assert.equal(report.summary.skippedUnsupported, 1);
      assert.ok(report.files.some((f) => f.relPath === "Enterprise Policy.docx"));
      assert.ok(report.files.some((f) => f.relPath === "Tax/customs.md"));
      assert.ok(report.summary.critical >= 2);
      assert.equal(report.summary.tthcDriftCount, 1);
      assert.equal(report.summary.hsCodeCount, 1);
      const customsFile = report.files.find((f) => f.relPath === "Tax/customs.md");
      const hsEntity = customsFile?.entities.find((e) => e.kind === "hs_code");
      assert.equal(hsEntity?.mfnRatePct, 10);
      assert.equal(hsEntity?.bestFtaRegime, "EVFTA", "EXPORT/SCT 0% must NOT override FTA allowlist");
      assert.equal(hsEntity?.bestFtaRatePct, 2);
      assert.ok(seenAuthByGoogle.length >= 4);
      assert.ok(seenAuthByDos.length >= 4);

      const serialized = formatJsonReport(report, { secretsToRedact: [DOS_KEY, GOOGLE_TOKEN] });
      assert.ok(!serialized.includes(GOOGLE_TOKEN));
      assert.ok(!serialized.includes(DOS_KEY));
    } finally {
      await mockGoogle.close();
      await mockDos.close();
    }
  });

  it("audits SharePoint Graph with direct downloadUrl & 302 /content redirect stripping Authorization across origins", async () => {
    const SP_TOKEN = "eyJhbGciOiJSUzI1NiJ9.eyJhcHAiOiJzaGFyZXBvaW50In0.graphTokenSecret999";
    const storageAuthHeaders = [];
    const docxPayload = buildDocxBuffer(["SharePoint SOP citing Law 58/2014/QH13"]);

    // Separate origin acting as SharePoint pre-authenticated blob storage host
    const mockStorage = await startLoopbackServer((req, res) => {
      storageAuthHeaders.push(req.headers.authorization || null);
      if (req.url === "/blob/direct.docx") {
        res.writeHead(200, {
          "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
        res.end(docxPayload);
        return;
      }
      if (req.url === "/blob/redirected.txt") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("VAT note citing Law 13/2008/QH12 and TTHC 1.001193\n");
        return;
      }
      res.writeHead(404);
      res.end("Not Found");
    });

    const mockGraph = await startLoopbackServer((req, res) => {
      assert.equal(req.headers.authorization, `Bearer ${SP_TOKEN}`);
      const u = new URL(req.url, "http://127.0.0.1");
      if (u.pathname === "/v1.0/drives/drive-vn-1/root/children") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            value: [
              {
                id: "item-direct",
                name: "hr-sop.docx",
                file: {
                  mimeType:
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                },
                size: docxPayload.length,
                "@microsoft.graph.downloadUrl": `${mockStorage.origin}/blob/direct.docx`,
              },
            ],
            "@odata.nextLink": `${mockGraph.origin}/v1.0/drives/drive-vn-1/root/children?skiptoken=p2`,
          })
        );
        return;
      }
      if (
        u.pathname === "/v1.0/drives/drive-vn-1/root/children" &&
        u.searchParams.get("skiptoken") === "p2"
      ) {
        // Note: check above branch order; handle skiptoken cleanly below
      }
      if (u.pathname === "/v1.0/drives/drive-vn-1/items/item-redirect/content") {
        res.writeHead(302, {
          Location: `${mockStorage.origin}/blob/redirected.txt`,
        });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });

    // Replace request listener to properly branch on skiptoken
    mockGraph.server.removeAllListeners("request");
    mockGraph.server.on("request", (req, res) => {
      assert.equal(req.headers.authorization, `Bearer ${SP_TOKEN}`);
      const u = new URL(req.url, "http://127.0.0.1");
      if (u.pathname === "/v1.0/drives/drive-vn-1/root/children") {
        res.writeHead(200, { "Content-Type": "application/json" });
        if (u.searchParams.get("skiptoken") === "p2") {
          res.end(
            JSON.stringify({
              value: [
                {
                  id: "item-redirect",
                  name: "vat-memo.txt",
                  file: { mimeType: "text/plain" },
                  size: 64,
                },
              ],
            })
          );
          return;
        }
        res.end(
          JSON.stringify({
            value: [
              {
                id: "item-direct",
                name: "hr-sop.docx",
                file: {
                  mimeType:
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                },
                size: docxPayload.length,
                "@microsoft.graph.downloadUrl": `${mockStorage.origin}/blob/direct.docx`,
              },
            ],
            "@odata.nextLink": `${mockGraph.origin}/v1.0/drives/drive-vn-1/root/children?skiptoken=p2`,
          })
        );
        return;
      }
      if (u.pathname === "/v1.0/drives/drive-vn-1/items/item-redirect/content") {
        res.writeHead(302, {
          Location: `${mockStorage.origin}/blob/redirected.txt`,
        });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });

    try {
      const report = await auditFolder({
        source: "sharepoint",
        driveId: "drive-vn-1",
        folderId: "root",
        asOfDate: "2026-07-01",
        offline: true,
        sharePointAccessToken: SP_TOKEN,
        sharePointGraphBaseUrl: mockGraph.origin,
        allowLoopback: true,
      });

      assert.equal(report.source, "sharepoint");
      assert.equal(report.summary.filesScanned, 2);
      assert.deepEqual(
        report.files.map((f) => f.relPath),
        ["hr-sop.docx", "vat-memo.txt"]
      );
      assert.equal(report.summary.critical, 2); // 58/2014/QH13 + 13/2008/QH12
      assert.equal(storageAuthHeaders.length, 2);
      assert.deepEqual(
        storageAuthHeaders,
        [null, null],
        "Authorization header MUST NEVER be forwarded to @microsoft.graph.downloadUrl or cross-origin /content redirects"
      );
    } finally {
      await mockGraph.close();
      await mockStorage.close();
    }
  });

  it("blocks poisoned cross-origin @odata.nextLink and private-IP SharePoint download redirects", async () => {
    const mockBadGraph = await startLoopbackServer((req, res) => {
      const u = new URL(req.url, "http://127.0.0.1");
      if (u.pathname === "/v1.0/drives/drive-evil/root/children") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            value: [],
            "@odata.nextLink": "https://evil.example.com/steal-token",
          })
        );
        return;
      }
      if (u.pathname === "/v1.0/drives/drive-ssrf/root/children") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            value: [
              {
                id: "bad-dl",
                name: "ssrf.txt",
                file: { mimeType: "text/plain" },
                "@microsoft.graph.downloadUrl": "https://169.254.169.254/latest/meta-data/",
              },
            ],
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const badNextProvider = new SharePointProvider({
        driveId: "drive-evil",
        accessToken: "sp-token-1234",
        graphBaseUrl: mockBadGraph.origin,
        allowLoopback: true,
      });
      await assert.rejects(
        () => badNextProvider.listAndLoadDocuments(),
        /@odata\.nextLink origin mismatch/i
      );

      const ssrfDlProvider = new SharePointProvider({
        driveId: "drive-ssrf",
        accessToken: "sp-token-1234",
        graphBaseUrl: mockBadGraph.origin,
        allowLoopback: true,
      });
      const scan = await ssrfDlProvider.listAndLoadDocuments();
      assert.equal(scan.documents.length, 0);
      assert.equal(scan.skippedUnreadable.length, 1);
      assert.match(scan.skippedUnreadable[0].reason, /SSRF guard/i);
    } finally {
      await mockBadGraph.close();
    }
  });

  it("blocks oversized 413 responses and unexpected 3xx redirects on Google Drive API", async () => {
    const mockBadGoogle = await startLoopbackServer((req, res) => {
      const u = new URL(req.url, "http://127.0.0.1");
      if (u.pathname === "/drive/v3/files") {
        const q = u.searchParams.get("q") || "";
        if (q.includes("'folder-oversized'")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              files: [
                {
                  id: "huge-file",
                  name: "oversized.txt",
                  mimeType: "text/plain",
                },
              ],
            })
          );
          return;
        }
        res.writeHead(302, { Location: "https://evil.example.com/phish" });
        res.end();
        return;
      }
      if (u.pathname === "/drive/v3/files/huge-file") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("X".repeat(2048));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const provider = new GoogleDriveProvider({
        folderId: "folder-redirect",
        accessToken: "ya29.test_token_redirect_123456",
        apiBaseUrl: mockBadGoogle.origin,
        allowLoopback: true,
      });
      await assert.rejects(
        () => provider.listAndLoadDocuments(),
        /unexpected redirect \(302\) is not permitted/i
      );

      const boundedProvider = new GoogleDriveProvider({
        folderId: "folder-oversized",
        accessToken: "ya29.test_token_413_123456",
        apiBaseUrl: mockBadGoogle.origin,
        allowLoopback: true,
        limits: { maxTextFileBytes: 512 },
      });
      const scan = await boundedProvider.listAndLoadDocuments();
      assert.equal(scan.documents.length, 0);
      assert.equal(scan.skippedOversized.length, 1);
      assert.match(scan.skippedOversized[0].reason, /413 guard/i);
    } finally {
      await mockBadGoogle.close();
    }
  });
});

describe("7. Reporters (JSON, Markdown, SARIF 2.1.0, formula-safe CSV) & CLI severity exit gates", () => {
  it("produces deterministic JSON, Markdown, SARIF 2.1.0, and formula-injection-safe CSV outputs", async () => {
    await withTempDirAsync(async (dir) => {
      const docsDir = join(dir, "docs");
      mkdirSync(docsDir, { recursive: true });
      // Filename starting with '=' to test CSV formula-injection neutralization!
      writeFileSync(
        join(docsDir, "=cmd-injection.md"),
        "Policy citing Decree 01/2021/NĐ-CP and 11/VBHN-VPQH.\n",
        "utf8"
      );

      const report = await auditFolder({
        source: "local",
        folderDir: docsDir,
        workspaceRoot: dir,
        asOfDate: "2026-07-01",
        offline: true,
      });

      const sarif = buildSarifReport(report);
      assert.equal(sarif.$schema, SARIF_SCHEMA_URL);
      assert.equal(sarif.version, "2.1.0");
      assert.ok(sarif.runs[0].tool.driver.rules.length >= 2);
      assert.equal(sarif.runs[0].results.length, report.allFindings.length);

      const csv = formatCsvReport(report);
      assert.ok(csv.includes("'=cmd-injection.md"), "Leading '=' in CSV cell must be prefixed with apostrophe");

      const md = formatMarkdownReport(report);
      assert.match(md, /Not legal advice/i);
      assert.match(md, /Không phải tư vấn pháp lý/i);
      assert.match(md, /01\/2021\/NĐ-CP/);
    });
  });

  it("enforces --fail-on-severity exit codes (0, 2, 1), --out, --cache, and secret-redacted errors via runCli", async () => {
    await withTempDirAsync(async (dir) => {
      const outFile = "out/report.sarif";
      const cacheFile = "out/cache.json";

      // Breaches --fail-on-severity critical -> exit 2
      const breached = await runCli([
        "--source",
        "local",
        "--folder",
        SAMPLES_DIR,
        "--workspace",
        dir,
        "--offline",
        "--as-of",
        "2026-07-01",
        "--format",
        "sarif",
        "--cache",
        cacheFile,
        "--out",
        outFile,
        "--fail-on-severity",
        "critical",
      ]);
      assert.equal(breached.exitCode, 2);
      assert.equal(breached.stdout, "");
      const writtenSarif = JSON.parse(readFileSync(join(dir, outFile), "utf8"));
      assert.equal(writtenSarif.version, "2.1.0");
      assert.ok(writtenSarif.runs[0].results.length >= 5);

      // Re-run with --fail-on-severity none -> exit 0 and 100% cache hit!
      const okRun = await runCli([
        "--source",
        "local",
        "--folder",
        SAMPLES_DIR,
        "--workspace",
        dir,
        "--offline",
        "--as-of",
        "2026-07-01",
        "--format",
        "json",
        "--cache",
        cacheFile,
        "--fail-on-severity",
        "none",
      ]);
      assert.equal(okRun.exitCode, 0);
      const parsed = JSON.parse(okRun.stdout);
      assert.equal(parsed.summary.filesScanned, 3);
      assert.equal(parsed.summary.cacheHits, 3);
      assert.equal(parsed.summary.cacheMisses, 0);

      // Error path redacts secrets & exits 1
      const errRun = await runCli(
        ["--source", "gdrive", "--folder-id", "bad id with spaces"],
        { GOOGLE_DRIVE_ACCESS_TOKEN: "ya29.super_secret_should_not_appear" }
      );
      assert.equal(errRun.exitCode, 1);
      assert.ok(!errRun.stderr.includes("ya29.super_secret_should_not_appear"));

      // Helper assertions
      assert.equal(shouldFailOnSeverity([{ severity: "medium" }], "high"), false);
      assert.equal(shouldFailOnSeverity([{ severity: "high" }], "high"), true);
      assert.equal(parseCliArgs(["--source=local", "--format=csv"]).format, "csv");
    });
  });
});

describe("8. Review hardening: fail-closed skips, pagination cap, HS negative cases, Google Doc titles, 429/503 retries & P2 fixes", () => {
  it("extracts <w:noBreakHyphen/> and U+2011 hyphens in statutory numbers and rejects non-HS decimals/dates", () => {
    const extraXml =
      `<w:p><w:r><w:t>Nghị định 01/2021/NĐ</w:t><w:noBreakHyphen/><w:t>CP và 123/2020/NĐ\u2011CP</w:t></w:r></w:p>`;
    const buf = buildDocxBuffer(["Invoice total: 1500.00 USD, amount 1234.56, date 2025.07.01"], {
      extraXml,
    });
    const parsed = parseDocxBuffer(buf);
    const extracted = extractLegalEntities(parsed.paragraphs);

    assert.ok(extracted.statuteCitations.some((c) => c.citedDocNumber === "01/2021/NĐ-CP"));
    assert.ok(extracted.statuteCitations.some((c) => c.citedDocNumber === "123/2020/NĐ-CP"));
    assert.equal(
      extracted.hsCodes.length,
      0,
      "Ordinary decimals (1500.00, 1234.56) and dotted dates (2025.07.01) without HS context must NOT match as HS codes"
    );

    const withContext = extractLegalEntities([
      "Mã HS: 8471.30, trị giá 1500.00 USD, ngày 2025.07.01 không phải HS, nhưng HS 8471.30.20 hợp lệ.",
    ]);
    assert.deepEqual(
      withContext.hsCodes.map((h) => h.hsCode).sort(),
      ["847130", "84713020"],
      "Only explicit HS codes 847130 and 84713020 must be extracted (excluding 1500.00 USD and 2025.07.01)"
    );
  });

  it("exports native Google Docs titled *.txt as .docx, fails pagination at maxPages, and fails closed on 403 downloads", async () => {
    const docxPayload = buildDocxBuffer(["Google Doc titled .txt citing 01/2021/NĐ-CP"]);
    const mockGoogle = await startLoopbackServer((req, res) => {
      const u = new URL(req.url, "http://127.0.0.1");
      if (u.pathname === "/drive/v3/files") {
        const q = u.searchParams.get("q") || "";
        res.writeHead(200, { "Content-Type": "application/json" });
        if (q.includes("'folder-trunc'")) {
          res.end(JSON.stringify({ nextPageToken: "still-more", files: [] }));
          return;
        }
        if (q.includes("'folder-403'")) {
          res.end(
            JSON.stringify({
              files: [{ id: "f-403", name: "secret.txt", mimeType: "text/plain" }],
            })
          );
          return;
        }
        if (q.includes("'folder-gdoc-txt'")) {
          res.end(
            JSON.stringify({
              files: [
                {
                  id: "gdoc-txt-1",
                  name: "policy.txt",
                  mimeType: "application/vnd.google-apps.document",
                },
              ],
            })
          );
          return;
        }
      }
      if (u.pathname === "/drive/v3/files/gdoc-txt-1/export") {
        res.writeHead(200, {
          "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
        res.end(docxPayload);
        return;
      }
      if (u.pathname === "/drive/v3/files/f-403") {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Forbidden" } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      // 1. Native Google Doc titled `policy.txt` parsed as `.docx`
      const gdocReport = await auditFolder({
        source: "gdrive",
        folderId: "folder-gdoc-txt",
        asOfDate: "2026-07-01",
        offline: true,
        googleAccessToken: "ya29.mock_token_123456",
        googleApiBaseUrl: mockGoogle.origin,
        allowLoopback: true,
      });
      assert.equal(gdocReport.summary.filesScanned, 1);
      assert.equal(gdocReport.files[0].format, "docx");
      assert.equal(gdocReport.files[0].relPath, "policy.txt.docx");
      assert.equal(gdocReport.summary.critical, 1);

      // 2. Pagination truncation throws when nextPageToken remains at maxPages
      const truncProvider = new GoogleDriveProvider({
        folderId: "folder-trunc",
        accessToken: "ya29.mock_token_123456",
        apiBaseUrl: mockGoogle.origin,
        allowLoopback: true,
        maxPages: 2,
      });
      await assert.rejects(
        () => truncProvider.listAndLoadDocuments(),
        /pagination truncated.*exceeded maxPages/i
      );

      // 3. 403 download failure emits high `document-not-audited` finding & exits 2 under --fail-on-severity high
      const cliRes = await runCli(
        [
          "--source",
          "gdrive",
          "--folder-id",
          "folder-403",
          "--offline",
          "--as-of",
          "2026-07-01",
          "--google-api-base-url",
          mockGoogle.origin,
          "--allow-loopback",
          "--fail-on-severity",
          "high",
          "--format",
          "markdown",
        ],
        { GOOGLE_DRIVE_ACCESS_TOKEN: "ya29.mock_token_403_123456" }
      );
      assert.equal(cliRes.exitCode, 2);
      assert.match(cliRes.stdout, /document-not-audited/);
      assert.match(cliRes.stdout, /Unreadable\/Download failures: \*\*1\*\*/);
    } finally {
      await mockGoogle.close();
    }
  });

  it("retries transient DOS 429 with Retry-After, isolates persistent 503 per-file, preserves cache, and handles clean CSV + workspace SARIF paths", async () => {
    await withTempDirAsync(async (dir) => {
      const subDir = join(dir, "docs", "legal");
      mkdirSync(subDir, { recursive: true });
      writeFileSync(join(subDir, "01-retry.md"), "Citing Decree 168/2025/NĐ-CP.\n", "utf8");
      writeFileSync(join(subDir, "02-fail503.md"), "Citing Law 58/2014/QH13.\n", "utf8");
      writeFileSync(join(subDir, "03-clean.md"), "General meeting minutes without citations.\n", "utf8");

      let retryAttempts = 0;
      const mockDos = await startLoopbackServer((req, res) => {
        let body = "";
        req.on("data", (c) => {
          body += c;
        });
        req.on("end", () => {
          const parsed = body ? JSON.parse(body) : {};
          if (parsed.cited_doc_number === "168/2025/NĐ-CP") {
            retryAttempts += 1;
            if (retryAttempts === 1) {
              res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "0" });
              res.end(JSON.stringify({ error: { message: "Rate limited" } }));
              return;
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: true,
                evidence_pack: { confidence: "high", evidence: [], warnings: [] },
              })
            );
            return;
          }
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Upstream unavailable" } }));
        });
      });

      try {
        const report = await auditFolder({
          source: "local",
          folderDir: subDir,
          workspaceRoot: dir,
          asOfDate: "2026-07-01",
          offline: false,
          dosApiKey: "dos_sk_retry_test_key_1234",
          dosBaseUrl: `${mockDos.origin}/v1/law`,
          cachePath: ".retry-cache.json",
          allowLoopback: true,
          maxRetries: 1,
          retryBaseDelayMs: 5,
        });

        assert.equal(retryAttempts, 2, "429 response should be retried once and succeed");
        assert.equal(report.summary.filesScanned, 3, "Persistent 503 on one file must NOT discard the batch");
        assert.equal(report.files.find((f) => f.relPath === "01-retry.md")?.status, "clean");
        assert.equal(report.files.find((f) => f.relPath === "02-fail503.md")?.status, "api_error");
        assert.equal(report.files.find((f) => f.relPath === "03-clean.md")?.status, "clean");
        assert.ok(report.allFindings.some((f) => f.ruleId === "dos-api-verification-failed"));

        // Cache persisted healthy files (01-retry.md & 03-clean.md) and did NOT cache failed 02-fail503.md
        const cacheDisk = JSON.parse(readFileSync(join(dir, ".retry-cache.json"), "utf8"));
        assert.equal(Object.keys(cacheDisk.entries).length, 2);

        // CSV always includes clean files alongside findings
        const csv = formatCsvReport(report);
        assert.ok(csv.includes("01-retry.md"));
        assert.ok(csv.includes("02-fail503.md"));
        assert.ok(csv.includes("03-clean.md"));

        // SARIF emits workspace-relative paths (`docs/legal/02-fail503.md`)
        const sarif = buildSarifReport(report);
        assert.equal(
          sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri,
          "docs/legal/02-fail503.md"
        );
      } finally {
        await mockDos.close();
      }
    });
  });

  it("handles footnotes, long-paragraph claimText windows (>320 chars), en-dash, full TTHC codes, VBHN-only expired evidence, malformed 200 payloads, and offline unverified status", async () => {
    // 1. Footnotes extraction in .docx
    const footnoteDocx = buildZipBuffer([
      {
        name: "word/document.xml",
        data: `<w:document><w:body><w:p><w:r><w:t>Main body clean.</w:t></w:r></w:p></w:body></w:document>`,
      },
      {
        name: "word/footnotes.xml",
        data: `<w:footnotes><w:footnote><w:p><w:r><w:t>Footnote cites Decree 01/2021/NĐ\u2013CP and TTHC 2.002043.000.00.00.H26.</w:t></w:r></w:p></w:footnote></w:footnotes>`,
      },
    ]);
    const parsedFn = parseDocxBuffer(footnoteDocx);
    const fnEntities = extractLegalEntities(parsedFn.paragraphs);
    assert.ok(fnEntities.statuteCitations.some((c) => c.citedDocNumber === "01/2021/NĐ-CP"));
    assert.ok(fnEntities.procedureCodes.some((p) => p.procedureCode === "2.002043.H26"));

    // 2. Long paragraph (> 320 chars) + bounded article prefixWindow
    const longPara = `${"Padding text ".repeat(35)}Điều 5 Luật 58/2014/QH13 và Luật 13/2008/QH12.`;
    const longEntities = extractLegalEntities([longPara]);
    const law58 = longEntities.statuteCitations.find((c) => c.citedDocNumber === "58/2014/QH13");
    const law13 = longEntities.statuteCitations.find((c) => c.citedDocNumber === "13/2008/QH12");
    assert.ok(law58?.claimText.includes("58/2014/QH13"), "claimText must contain citation past char 320");
    assert.equal(law58?.citedArticle, "Điều 5");
    assert.equal(law13?.citedArticle, null, "Second statute must NOT inherit Điều 5 from first statute");

    // 3. Live DOS API: expired with VBHN-only evidence stays critical; malformed {} & empty 200 on procedure/HS become api_error
    await withTempDirAsync(async (dir) => {
      const docsDir = join(dir, "live-edge");
      mkdirSync(docsDir, { recursive: true });
      writeFileSync(
        join(docsDir, "edge.md"),
        "Decree 123/2020/NĐ-CP; TTHC 1.001193; HS 8471.30.20\n",
        "utf8"
      );
      writeFileSync(join(docsDir, "unknown.md"), "Unknown statute 99/2020/TT-BTTTT.\n", "utf8");

      const mockDos = await startLoopbackServer((req, res) => {
        const u = new URL(req.url, "http://127.0.0.1");
        if (req.method === "POST" && u.pathname === "/v1/law/citations/verify") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              verdict: "expired",
              citation_exists: true,
              effective_on_date: false,
              evidence_pack: {
                confidence: "high",
                evidence: [{ doc_uri: "vn/vbhn/2024/05-vbhn-btc", doc_number: "05/VBHN-BTC", is_consolidated: true }],
                warnings: [],
              },
            })
          );
          return;
        }
        if (req.method === "GET" && u.pathname === "/v1/law/procedures/1.001193") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end("{}"); // Malformed empty object
          return;
        }
        if (req.method === "GET" && u.pathname === "/v1/law/hs-codes/84713020") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(""); // Empty 200 body
          return;
        }
        res.writeHead(404);
        res.end();
      });

      try {
        const liveReport = await auditFolder({
          source: "local",
          folderDir: docsDir,
          workspaceRoot: dir,
          asOfDate: "2026-07-01",
          offline: false,
          dosApiKey: "dos_sk_edge_key_1234",
          dosBaseUrl: `${mockDos.origin}/v1/law`,
          allowLoopback: true,
          maxRetries: 0,
        });
        const edgeFile = liveReport.files.find((f) => f.relPath === "edge.md");
        assert.ok(edgeFile);
        const expiredFinding = edgeFile.findings.find((f) => f.citation === "123/2020/NĐ-CP");
        assert.equal(expiredFinding?.severity, "critical", "Expired primary statute with VBHN-only evidence MUST stay critical");
        const apiErrors = edgeFile.findings.filter((f) => f.ruleId === "dos-api-verification-failed");
        assert.equal(apiErrors.length, 2, "Malformed {} procedure and empty 200 HS response must fail closed as api_error");

        // 4. Offline unverified file status != clean
        const offlineReport = await auditFolder({
          source: "local",
          folderDir: docsDir,
          workspaceRoot: dir,
          asOfDate: "2026-07-01",
          offline: true,
        });
        const unverifiedFile = offlineReport.files.find((f) => f.relPath === "unknown.md");
        assert.equal(unverifiedFile?.status, "unverified");
        assert.equal(offlineReport.summary.filesUnverified, 1);
        const csv = formatCsvReport(offlineReport);
        assert.match(csv, /unverified_offline/);
      } finally {
        await mockDos.close();
      }
    });
  });

  it("enforces fail-closed effective_on_date/citation_exists/confidence, Google Drive slash names, multi-article dedup, custom XML prefix, trailing-slash URIs, Law 59/2020 amendment & backtick MD escaping", async () => {
    // 1. Multi-article dedup + trailing-slash canonical URI + Law 59/2020/QH14 amended by 76/2025/QH15
    const multi = extractLegalEntities([
      "Điều 5 Luật 58/2014/QH13 và Điều 200 Luật 58/2014/QH13; link https://luat.app/law/vn/nd/2021/01-nd-cp/ và Luật 59/2020/QH14.",
    ]);
    assert.equal(multi.statuteCitations.filter((c) => c.citedDocNumber === "58/2014/QH13").length, 2);
    assert.ok(multi.canonicalUris.some((u) => u.canonicalUri === "vn/nd/2021/01-nd-cp"));
    const law59 = verifyEntityOffline(
      multi.statuteCitations.find((c) => c.citedDocNumber === "59/2020/QH14"),
      "2026-07-01"
    );
    assert.equal(law59.status, "AMENDED");
    assert.match(law59.warnings[0], /76\/2025\/QH15/);

    // 2. Custom WordprocessingML prefix (`ns0:`) works; unrelated XML root throws INVALID_DOCX_XML
    const ns0Docx = buildZipBuffer([
      {
        name: "word/document.xml",
        data: `<?xml version="1.0"?><ns0:document xmlns:ns0="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><ns0:body><ns0:p><ns0:r><ns0:t>Decree 01/2021/NĐ-CP</ns0:t></ns0:r></ns0:p></ns0:body></ns0:document>`,
      },
    ]);
    assert.deepEqual(parseDocxBuffer(ns0Docx).paragraphs, ["Decree 01/2021/NĐ-CP"]);

    const bogusDocx = buildZipBuffer([
      { name: "word/document.xml", data: `<root><item>Not OOXML</item></root>` },
    ]);
    assert.throws(
      () => parseDocxBuffer(bogusDocx),
      (err) => err instanceof DocxSecurityError && err.code === "INVALID_DOCX_XML"
    );

    // 3. Google Drive items with `/` in folder & file names (`Q1/2025` / `Nghị định 01/2021/NĐ-CP.docx`)
    const slashDocx = buildDocxBuffer(["Citing Decree 01/2021/NĐ-CP"]);
    const mockDriveSlash = await startLoopbackServer((req, res) => {
      const u = new URL(req.url, "http://127.0.0.1");
      if (u.pathname === "/drive/v3/files") {
        const q = u.searchParams.get("q") || "";
        res.writeHead(200, { "Content-Type": "application/json" });
        if (q.includes("'root-slash'")) {
          res.end(
            JSON.stringify({
              files: [
                { id: "q1-folder", name: "Q1/2025", mimeType: "application/vnd.google-apps.folder" },
              ],
            })
          );
          return;
        }
        if (q.includes("'q1-folder'")) {
          res.end(
            JSON.stringify({
              files: [
                {
                  id: "slash-docx-1",
                  name: "Nghị định 01/2021/NĐ-CP.docx",
                  mimeType:
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                },
              ],
            })
          );
          return;
        }
      }
      if (
        u.pathname === "/drive/v3/files/slash-docx-1" &&
        u.searchParams.get("supportsAllDrives") === "true"
      ) {
        res.writeHead(200, {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
        res.end(slashDocx);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    // 4. Fail-closed verifyStatute for citation_exists=false, effective_on_date=false (expired & not_yet_effective), effective_on_date=null / insufficient_evidence
    const mockFailClosedDos = await startLoopbackServer((req, res) => {
      let body = "";
      req.on("data", (c) => {
        body += c;
      });
      req.on("end", () => {
        const p = JSON.parse(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        if (p.cited_doc_number === "11/2020/NĐ-CP") {
          res.end(
            JSON.stringify({
              verdict: "supported",
              citation_exists: false,
              effective_on_date: true,
              evidence_pack: { confidence: "high", evidence: [], warnings: [] },
            })
          );
          return;
        }
        if (p.cited_doc_number === "22/2020/NĐ-CP") {
          res.end(
            JSON.stringify({
              verdict: "supported",
              citation_exists: true,
              effective_on_date: false,
              evidence_pack: {
                confidence: "high",
                evidence: [{ effectiveness_at_date: "expired" }],
                warnings: [],
              },
            })
          );
          return;
        }
        if (p.cited_doc_number === "33/2026/NĐ-CP") {
          res.end(
            JSON.stringify({
              verdict: "supported",
              citation_exists: true,
              effective_on_date: false,
              evidence_pack: {
                confidence: "high",
                evidence: [{ effectiveness_at_date: "not_yet_effective" }],
                warnings: [],
              },
            })
          );
          return;
        }
        res.end(
          JSON.stringify({
            verdict: "supported",
            citation_exists: true,
            effective_on_date: null,
            evidence_pack: { confidence: "insufficient_evidence", evidence: [], warnings: [] },
          })
        );
      });
    });

    try {
      const slashReport = await auditFolder({
        source: "gdrive",
        folderId: "root-slash",
        asOfDate: "2026-07-01",
        offline: true,
        googleAccessToken: "ya29.slash_test_token_1234",
        googleApiBaseUrl: mockDriveSlash.origin,
        allowLoopback: true,
      });
      assert.equal(slashReport.summary.filesScanned, 1);
      assert.equal(slashReport.files[0].relPath, "Q1\u22152025/Nghị định 01\u22152021\u2215NĐ-CP.docx");
      assert.equal(slashReport.summary.critical, 1);

      await withTempDirAsync(async (dir) => {
        const docsDir = join(dir, "fc");
        mkdirSync(docsDir, { recursive: true });
        writeFileSync(
          join(docsDir, "backtick`[evil](mailto:x)`.md"),
          "11/2020/NĐ-CP; 22/2020/NĐ-CP; 33/2026/NĐ-CP; 44/2025/NĐ-CP\n",
          "utf8"
        );
        const fcReport = await auditFolder({
          source: "local",
          folderDir: docsDir,
          workspaceRoot: dir,
          asOfDate: "2026-07-01",
          offline: false,
          dosApiKey: "dos_sk_fc_test_key_1234",
          dosBaseUrl: `${mockFailClosedDos.origin}/v1/law`,
          allowLoopback: true,
          maxRetries: 0,
        });
        const rules = new Map(fcReport.allFindings.map((f) => [f.citation, f]));
        assert.equal(rules.get("11/2020/NĐ-CP")?.ruleId, "citation-not-found");
        assert.equal(rules.get("22/2020/NĐ-CP")?.ruleId, "citation-expired-superseded");
        assert.equal(rules.get("22/2020/NĐ-CP")?.severity, "critical");
        assert.equal(rules.get("33/2026/NĐ-CP")?.ruleId, "citation-not-yet-effective");
        assert.equal(rules.get("33/2026/NĐ-CP")?.severity, "high");
        assert.equal(rules.get("44/2025/NĐ-CP")?.ruleId, "citation-unverified-effectiveness");
        assert.equal(rules.get("44/2025/NĐ-CP")?.severity, "medium");

        // Backticks in filename are safely fenced with ``...`` in Markdown
        const md = formatMarkdownReport(fcReport);
        assert.ok(md.includes("``backtick`[evil](mailto:x)`.md``"));
      });
    } finally {
      await mockDriveSlash.close();
      await mockFailClosedDos.close();
    }
  });

  it("completes adversarial ReDoS inputs in linear time (<200ms) and covers headers, multi-HS lines, date-aware VBHN & --cache --offline rejection", () => {
    // 1. Timed adversarial HS whitespace backtracking
    const t0 = performance.now();
    const hsAdversarial = `hs${" ".repeat(80_000)}not-a-digit`;
    const hsRes = extractLegalEntities([hsAdversarial]);
    assert.equal(hsRes.hsCodes.length, 0);
    assert.ok(performance.now() - t0 < 200, "HS_CONTEXTUAL_RE must run in linear time");

    // 2. Timed adversarial Canonical URI repeated path
    const t1 = performance.now();
    const uriAdversarial = `${"vn/a/2020/a/".repeat(5_000)}//`;
    extractLegalEntities([uriAdversarial]);
    assert.ok(performance.now() - t1 < 200, "CANONICAL_URI_RE must run in linear time");

    // 3. Timed adversarial stored DOCX XML with 50,000 unclosed `<w:p ` tags
    const t2 = performance.now();
    const unclosedXml = `<w:document><w:body>${"<w:p ".repeat(50_000)}<w:p><w:r><w:t>OK 01/2021/NĐ-CP</w:t></w:r></w:p></w:body></w:document>`;
    const storedBomb = buildZipBuffer([
      { name: "word/document.xml", data: unclosedXml, method: 0 },
    ]);
    const parsedBomb = parseDocxBuffer(storedBomb);
    assert.ok(parsedBomb.text.includes("01/2021/NĐ-CP"));
    assert.ok(performance.now() - t2 < 200, "DOCX tagRe must run in linear time");

    // 4. DOCX word/header1.xml & word/footer1.xml extraction
    const hfDocx = buildZipBuffer([
      {
        name: "word/document.xml",
        data: `<w:document><w:body><w:p><w:r><w:t>Body text.</w:t></w:r></w:p></w:body></w:document>`,
      },
      {
        name: "word/header1.xml",
        data: `<w:hdr><w:p><w:r><w:t>Header cites 58/2014/QH13</w:t></w:r></w:p></w:hdr>`,
      },
      {
        name: "word/footer1.xml",
        data: `<w:ftr><w:p><w:r><w:t>Footer cites 13/2008/QH12</w:t></w:r></w:p></w:ftr>`,
      },
    ]);
    const hfParsed = parseDocxBuffer(hfDocx);
    assert.match(hfParsed.text, /58\/2014\/QH13/);
    assert.match(hfParsed.text, /13\/2008\/QH12/);

    // 5. Multiple undotted HS codes on one HS-context line
    const multiHs = extractLegalEntities(["Mã HS: 84713020, 09012110 và 85171300"]);
    assert.deepEqual(
      multiHs.hsCodes.map((h) => h.hsCode).sort(),
      ["09012110", "84713020", "85171300"]
    );

    // 6. Date-aware 05/VBHN-BTC primary statute recommendation
    const vbhnEntity = extractLegalEntities(["05/VBHN-BTC"]).statuteCitations[0];
    const vbhnBefore = verifyEntityOffline(vbhnEntity, "2025-10-01");
    assert.match(vbhnBefore.finding.recommendation.en, /123\/2020\/NĐ-CP & 70\/2025\/NĐ-CP/);
    assert.ok(!vbhnBefore.finding.recommendation.en.includes("254/2026/NĐ-CP"));
    const vbhnAfter = verifyEntityOffline(vbhnEntity, "2026-07-01");
    assert.match(vbhnAfter.finding.recommendation.en, /254\/2026\/NĐ-CP/);

    // 7. Reject `--cache --offline` missing flag value
    assert.throws(() => parseCliArgs(["--cache", "--offline"]), /Missing value for --cache/i);

    // 8. Ignore `vn/...` inside non-luat.app URLs and ignore YYYYMMDD/bare numbers/dates/amounts without explicit HS label
    const noise = extractLegalEntities([
      "See https://www.pwc.com/vn/en/2024/tax-guide for commentary.",
      "Customs declaration filed 20250701, value 500000 VND.",
      "Customs rules effective 2026.07.01, customs fee 1500.00 USD.",
      "Attachment 2.002043.docx should not absorb .docx as agency suffix.",
    ]);
    assert.equal(noise.canonicalUris.length, 0, "Non-luat.app URL must NOT produce fake canonical URI");
    assert.equal(noise.hsCodes.length, 0, "Dates/amounts without explicit HS label must NOT match as HS codes");
    assert.equal(noise.procedureCodes.length, 0, "2.002043.docx must NOT parse .docx as a TTHC agency suffix");

    // 9. Timed adversarial pipe-separated URI scan (bounded O(1) lookback in isInsideNonLuatUrl)
    const tPipe = performance.now();
    extractLegalEntities(["vn/a/2020/a|".repeat(20_000)]);
    assert.ok(performance.now() - tPipe < 300, "Pipe-separated URI lookback must stay linear");

    // 10. Statutory numbers followed by `-` or `–` or `A–B` ranges, HS quantity exclusion, and non-TTHC decimals
    const dashEdge = extractLegalEntities([
      "Nghị định 01/2021/NĐ-CP– đã hết hiệu lực; 15/2020/TT-BTC– hướng dẫn; 58/2014/QH13–41/2024/QH15.",
      "Mã HS 8471.30.20, số lượng 100000 chiếc; Hệ số 1.234567.",
    ]);
    assert.deepEqual(
      dashEdge.statuteCitations.map((c) => c.citedDocNumber),
      ["01/2021/NĐ-CP", "15/2020/TT-BTC", "58/2014/QH13", "41/2024/QH15"]
    );
    assert.deepEqual(
      dashEdge.hsCodes.map((h) => h.hsCode),
      ["84713020"],
      "Quantity `100000 chiếc` must NOT be treated as an HS code"
    );
    assert.equal(dashEdge.procedureCodes.length, 0, "Unlabeled decimal `Hệ số 1.234567` must NOT match as TTHC");

    // 11. Non-fixture TTHC codes in DOCX table cells and bulleted lists (prose resets carried context without needing `#`),
    //     plus HS codes in Markdown tables, DOCX tables, `Mã HS | 84713020`, `HS codes: 84713020`, and scheme-less URL/path URI guards
    const tableDocx = buildDocxBuffer([
      "Mã TTHC",
      "1.002345",
      "Danh mục TTHC:",
      "- 2.009876",
      "Đây là đoạn văn bản thông thường kết thúc phần danh mục để kiểm tra tự động ngắt ngữ cảnh.",
      "Hệ số 1.234567 trong bảng tính",
      "Mã HS",
      "Mô tả",
      "84713020",
      "Laptop",
    ]);
    const tableEntities = extractLegalEntities(parseDocxBuffer(tableDocx).paragraphs);
    assert.deepEqual(
      tableEntities.procedureCodes.map((p) => p.procedureCode),
      ["1.002345", "2.009876"]
    );
    assert.deepEqual(
      tableEntities.hsCodes.map((h) => h.hsCode),
      ["84713020"]
    );

    const mdTableAndPaths = extractLegalEntities([
      "| Mã HS | Mô tả |",
      "| --- | --- |",
      "| 09012110 | Cà phê rang |",
      "| 19011020 | Thực phẩm chế biến |",
      "| 2101.11.11 | Chiết xuất cà phê |",
      "",
      "| Số lượng | Ghi chú |",
      "| --- | --- |",
      "| 150000 | Không phải bảng HS |",
      "Mã HS | 85171300",
      "HS codes: 87032391",
      "**Mã HS:** 84713020, 19011020",
      "Mã HS: **09012110** và **HS code:** 8471.30",
      "URI punctuation: **vn/nd/2021/01-nd-cp**, URI:vn/luat/2014/58-2014-qh13, “vn/nd/2020/123-nd-cp”",
      "Ignore www.pwc.com/vn/en/2024/tax-guide and assets/vn/images/2024/logo.png",
    ]);
    assert.deepEqual(
      Array.from(new Set(mdTableAndPaths.hsCodes.map((h) => h.hsCode))).sort(),
      ["09012110", "19011020", "21011111", "847130", "84713020", "85171300", "87032391"]
    );
    assert.deepEqual(
      mdTableAndPaths.canonicalUris.map((u) => u.canonicalUri),
      ["vn/nd/2021/01-nd-cp", "vn/luat/2014/58-2014-qh13", "vn/nd/2020/123-nd-cp"]
    );

    // 12. Explicitly labeled & 8-digit dotted HS codes followed by Vietnamese product descriptions
    //     starting with unit words (`Bộ`, `Hộp`, `Cái`), scheme-less `luat.app/law/...`, and numeric cell without TTHC context
    const descAndCells = extractLegalEntities([
      "Mã HS: 8517.62.51 Bộ định tuyến",
      "HS 4819.10.00 Hộp carton",
      "HS 3926.90.99 Cái móc",
      "Link luat.app/law/vn/nd/2021/01-nd-cp and http://luat.app/law/vn/luat/2014/58-2014-qh13",
      "1.234567",
    ]);
    assert.deepEqual(
      descAndCells.hsCodes.map((h) => h.hsCode),
      ["85176251", "48191000", "39269099"]
    );
    assert.deepEqual(
      descAndCells.canonicalUris.map((u) => u.canonicalUri),
      ["vn/nd/2021/01-nd-cp", "vn/luat/2014/58-2014-qh13"]
    );
    assert.equal(descAndCells.procedureCodes.length, 0, "Standalone numeric cell `1.234567` without TTHC context must NOT match");

    // 13. Multi-row OOXML DOCX tables (`<w:tbl>/<w:tr>/<w:tc>`) with >48-char descriptions for both TTHC and HS,
    //     plus timed adversarial 200,000-dot non-ending punctuation run (linear-time trailing punct trim)
    const multiRowTableXml =
      `<w:tbl>` +
      `<w:tr><w:tc><w:p><w:r><w:t>Mã TTHC</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Tên thủ tục hành chính</w:t></w:r></w:p></w:tc></w:tr>` +
      `<w:tr><w:tc><w:p><w:r><w:t>1.002345</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Cấp giấy phép hoạt động đối với bệnh viện thuộc thẩm quyền của Bộ Y tế</w:t></w:r></w:p></w:tc></w:tr>` +
      `<w:tr><w:tc><w:p><w:r><w:t>1.002346</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Điều chỉnh giấy phép hoạt động cơ sở khám bệnh chữa bệnh</w:t></w:r></w:p></w:tc></w:tr>` +
      `</w:tbl>` +
      `<w:tbl>` +
      `<w:tr><w:tc><w:p><w:r><w:t>Mã HS</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Mô tả hàng hóa</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Ngày khai</w:t></w:r></w:p></w:tc></w:tr>` +
      `<w:tr><w:tc><w:p><w:r><w:t>84713020</w:t></w:r></w:p><w:p><w:r><w:t>85171300</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Máy tính xách tay (laptop), trọng lượng không quá 10 kg</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc></w:tr>` +
      `<w:tr><w:tc><w:p><w:r><w:t>09012110</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Cà phê đã rang, chưa khử chất cafein, chưa xay</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>20250702</w:t></w:r></w:p></w:tc></w:tr>` +
      `</w:tbl>`;
    const tblDocx = buildDocxBuffer([], { extraXml: multiRowTableXml });
    const tblEntities = extractLegalEntities(parseDocxBuffer(tblDocx).paragraphs);
    assert.deepEqual(
      tblEntities.procedureCodes.map((p) => p.procedureCode),
      ["1.002345", "1.002346"]
    );
    assert.deepEqual(
      tblEntities.hsCodes.map((h) => h.hsCode),
      ["84713020", "85171300", "09012110"],
      "DOCX table must preserve column context across <w:p/> empty cells, multi-paragraph HS cells, and long descriptions"
    );

    const tDot = performance.now();
    extractLegalEntities([`${".".repeat(200_000)}x`]);
    assert.ok(performance.now() - tDot < 150, "Trailing punctuation trim must stay O(N)");

    // 14. HS table with multi-code row & blank-code row whose description mentions "HS",
    //     6-agency TTLT circular, Vietnamese URI label `Nguồn:vn/...`, label reset before account number,
    //     and custom `_rels/.rels` `word/document2.xml` target
    const tableAndLabels = extractLegalEntities([
      "| Mã HS | Mô tả |",
      "| --- | --- |",
      "| 84713020, 85171300 | Nhóm mã HS máy tính |",
      "|  | Ghi chú HS bổ sung |",
      "| 19011020 | Sữa |",
      "",
      "Mã HS: 87032391",
      "Số tài khoản:",
      "10234567",
      "Thông tư liên tịch 11/2013/TTLT-BTP-BCA-BQP-BTC-VKSNDTC-TANDTC; Nguồn:vn/nd/2021/01-nd-cp",
    ]);
    assert.deepEqual(
      tableAndLabels.hsCodes.map((h) => h.hsCode),
      ["84713020", "85171300", "19011020", "87032391"],
      "HS table must keep column 0 across multi-code/HS-description rows and NOT capture account number 10234567"
    );
    assert.deepEqual(
      tableAndLabels.statuteCitations.map((c) => c.citedDocNumber),
      ["11/2013/TTLT-BTP-BCA-BQP-BTC-VKSNDTC-TANDTC"]
    );
    assert.deepEqual(
      tableAndLabels.canonicalUris.map((u) => u.canonicalUri),
      ["vn/nd/2021/01-nd-cp"]
    );

    const doc2Zip = buildZipBuffer([
      {
        name: "_rels/.rels",
        data:
          `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>` +
          `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document2.xml"/>` +
          `</Relationships>`,
      },
      {
        name: "docProps/app.xml",
        data: `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Word</Application></Properties>`,
      },
      {
        name: "word/document.xml",
        data: `<w:document><w:body><w:p><w:r><w:t>Benign decoy</w:t></w:r></w:p></w:body></w:document>`,
      },
      {
        name: "word/document2.xml",
        data: `<w:document><w:body><w:p><w:r><w:t>Custom part Decree 01/2021/NĐ-CP</w:t></w:r></w:p><mc:AlternateContent><mc:Choice><w:p><w:r><w:t>Choice 58/2014/QH13</w:t></w:r></w:p></mc:Choice><mc:Fallback><w:p><w:r><w:t>Fallback 58/2014/QH13</w:t></w:r></w:p></mc:Fallback></mc:AlternateContent></w:body></w:document>`,
      },
    ]);
    const doc2Parsed = parseDocxBuffer(doc2Zip);
    assert.match(doc2Parsed.text, /01\/2021\/NĐ-CP/);
    assert.ok(!doc2Parsed.text.includes("Benign decoy"), "_rels/.rels target must win over decoy word/document.xml");
    assert.ok(!doc2Parsed.text.includes("Fallback"), "mc:Fallback must be skipped to prevent duplicate findings");

    // 15. DOCX merged title row (`gridSpan=3`) before real header `| STT | Mã HS | Tên hàng |` + bullet `- 84713020: Laptop`
    const mergedTitleXml =
      `<w:tbl>` +
      `<w:tr><w:tc><w:tcPr><w:gridSpan w:val="3"/></w:tcPr><w:p><w:r><w:t>Danh mục mã HS nhập khẩu</w:t></w:r></w:p></w:tc></w:tr>` +
      `<w:tr><w:tc><w:p><w:r><w:t>STT</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Mã HS</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Tên hàng</w:t></w:r></w:p></w:tc></w:tr>` +
      `<w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>84713020</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Laptop</w:t></w:r></w:p></w:tc></w:tr>` +
      `</w:tbl>` +
      `<w:p><w:r><w:t>Mã HS:</w:t></w:r></w:p>` +
      `<w:p><w:r><w:t>- 09012110: Cà phê rang</w:t></w:r></w:p>`;
    const mergedDocx = buildDocxBuffer([], { extraXml: mergedTitleXml });
    const mergedEntities = extractLegalEntities(parseDocxBuffer(mergedDocx).paragraphs);
    assert.deepEqual(
      mergedEntities.hsCodes.map((h) => h.hsCode),
      ["84713020", "09012110"]
    );
  });

  it("flags SharePoint remoteItem shortcuts as document-not-audited and refuses to overwrite non-cache --cache files", async () => {
    const mockShortcutGraph = await startLoopbackServer((req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          value: [
            {
              id: "remote-1",
              name: "Legal Docs Shortcut",
              remoteItem: { id: "target-folder", parentReference: { driveId: "other-drive" } },
            },
          ],
        })
      );
    });

    try {
      const report = await auditFolder({
        source: "sharepoint",
        driveId: "drive-1",
        folderId: "root",
        asOfDate: "2026-07-01",
        offline: true,
        sharePointAccessToken: "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJzcCJ9.sig123456",
        sharePointGraphBaseUrl: mockShortcutGraph.origin,
        allowLoopback: true,
      });
      assert.equal(report.summary.skippedUnreadable, 1);
      assert.ok(
        report.allFindings.some(
          (f) => f.ruleId === "document-not-audited" && f.excerpt === "sharepoint_shortcut_not_resolved"
        )
      );
    } finally {
      await mockShortcutGraph.close();
    }

    await withTempDirAsync(async (dir) => {
      writeFileSync(join(dir, "policy.md"), "Important user document\n", "utf8");
      writeFileSync(join(dir, "config.json"), '{"app":"my-app"}\n', "utf8");
      await assert.rejects(
        () =>
          auditFolder({
            source: "local",
            folderDir: dir,
            workspaceRoot: dir,
            asOfDate: "2026-07-01",
            offline: true,
            cachePath: "policy.md",
          }),
        /must use a \.json extension/i
      );
      await assert.rejects(
        () =>
          auditFolder({
            source: "local",
            folderDir: dir,
            workspaceRoot: dir,
            asOfDate: "2026-07-01",
            offline: true,
            cachePath: "config.json",
          }),
        /Refusing to overwrite existing non-cache JSON/i
      );
      assert.equal(readFileSync(join(dir, "policy.md"), "utf8"), "Important user document\n");
      assert.equal(readFileSync(join(dir, "config.json"), "utf8"), '{"app":"my-app"}\n');

      // Oversized (> 5 MiB) user JSON file must NOT be overwritten
      const bigPath = join(dir, "big-data.json");
      const bigPayload = Buffer.concat([
        Buffer.from('{"data":"'),
        Buffer.alloc(5 * 1024 * 1024 + 64, 0x61),
        Buffer.from('"}'),
      ]);
      writeFileSync(bigPath, bigPayload);
      await assert.rejects(
        () =>
          auditFolder({
            source: "local",
            folderDir: dir,
            workspaceRoot: dir,
            asOfDate: "2026-07-01",
            offline: true,
            cachePath: "big-data.json",
          }),
        /Refusing to overwrite oversized file/i
      );
      assert.equal(Buffer.compare(readFileSync(bigPath), bigPayload), 0);
    });

    // Live TTHC `state: "ABOLISHED"` with `has_drift_alert: false` emits critical `tthc-procedure-expired`
    // Plus direct-label HS `19011020` & short Decree 26/2023 URI `vn/nd/2023/26-nd-cp`
    const hs1901 = extractLegalEntities(["Mã HS: 19011020 và vn/nd/2023/26-nd-cp"]);
    assert.deepEqual(hs1901.hsCodes.map((h) => h.hsCode), ["19011020"]);
    assert.equal(verifyEntityOffline(hs1901.canonicalUris[0], "2026-07-01").status, "EFFECTIVE");

    let procCalls = 0;
    const mockAbolishedDos = await startLoopbackServer((req, res) => {
      const u = new URL(req.url, "http://127.0.0.1");
      if (u.pathname === "/v1/law/procedures/1.001193") {
        procCalls += 1;
        if (procCalls === 1) {
          res.writeHead(502, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Bad Gateway" } }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            procedure_code: "1.001193",
            name: "Thủ tục đã bãi bỏ",
            state: "ABOLISHED",
            source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
            has_drift_alert: false,
            legal_bases: [],
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      await withTempDirAsync(async (dir) => {
        writeFileSync(join(dir, "proc.md"), "TTHC 1.001193\n", "utf8");
        const rep = await auditFolder({
          source: "local",
          folderDir: dir,
          workspaceRoot: dir,
          asOfDate: "2026-07-01",
          offline: false,
          dosApiKey: "dos_sk_abolished_key_1234",
          dosBaseUrl: `${mockAbolishedDos.origin}/v1/law`,
          allowLoopback: true,
          maxRetries: 1,
          retryBaseDelayMs: 5,
        });
        assert.equal(procCalls, 2, "Transient 502 must be retried and succeed");
        const exp = rep.allFindings.find((f) => f.ruleId === "tthc-procedure-expired");
        assert.ok(exp, "ABOLISHED procedure must emit tthc-procedure-expired finding");
        assert.equal(exp.severity, "critical");
      });
    } finally {
      await mockAbolishedDos.close();
    }
  });

  it("handles 1-column & blank-sibling HS tables, /uri/ luat.app links, natural HS phrasing, and lone UTF-16 surrogates", () => {
    // 1. One-column Markdown HS table (`| Mã HS |`) with 8-digit & 6-digit codes
    const oneColMd = extractLegalEntities(["| Mã HS |", "| --- |", "| 84713020 |", "| 847130 |"]);
    assert.deepEqual(
      oneColMd.hsCodes.map((h) => h.hsCode),
      ["84713020", "847130"]
    );

    // 2. Blank-sibling Markdown HS table (`| | Mã HS |`) including a non-HS data row
    const blankSiblingMd = extractLegalEntities([
      "| | Mã HS |",
      "| --- | --- |",
      "| Laptop | 84713020 |",
      "| Desk | N/A |",
      "| Coffee | 09012110 |",
    ]);
    assert.deepEqual(
      blankSiblingMd.hsCodes.map((h) => h.hsCode),
      ["84713020", "09012110"]
    );

    // 3. One-column DOCX table (`| Mã HS |`), blank-sibling DOCX table (`| | Mã HS |`),
    //    and merged title row overridden by a weak multi-cell header (`Biểu thuế HS (8 số)`)
    const docxTablesXml =
      `<w:tbl>` +
      `<w:tr><w:tc><w:p><w:r><w:t>Mã HS</w:t></w:r></w:p></w:tc></w:tr>` +
      `<w:tr><w:tc><w:p><w:r><w:t>84713020</w:t></w:r></w:p></w:tc></w:tr>` +
      `<w:tr><w:tc><w:p><w:r><w:t>847130</w:t></w:r></w:p></w:tc></w:tr>` +
      `</w:tbl>` +
      `<w:p><w:r><w:t></w:t></w:r></w:p>` +
      `<w:tbl>` +
      `<w:tr><w:tc><w:p><w:r><w:t></w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Mã HS</w:t></w:r></w:p></w:tc></w:tr>` +
      `<w:tr><w:tc><w:p><w:r><w:t>Phone</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>85171300</w:t></w:r></w:p></w:tc></w:tr>` +
      `</w:tbl>` +
      `<w:p><w:r><w:t></w:t></w:r></w:p>` +
      `<w:tbl>` +
      `<w:tr><w:tc><w:tcPr><w:gridSpan w:val="3"/></w:tcPr><w:p><w:r><w:t>Danh mục mã HS nhập khẩu</w:t></w:r></w:p></w:tc></w:tr>` +
      `<w:tr><w:tc><w:p><w:r><w:t>STT</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Tên hàng</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Biểu thuế HS (8 số)</w:t></w:r></w:p></w:tc></w:tr>` +
      `<w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Cà phê</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>09012110</w:t></w:r></w:p></w:tc></w:tr>` +
      `</w:tbl>`;
    const docxTables = buildDocxBuffer([], { extraXml: docxTablesXml });
    const docxEntities = extractLegalEntities(parseDocxBuffer(docxTables).paragraphs);
    assert.deepEqual(
      docxEntities.hsCodes.map((h) => h.hsCode),
      ["84713020", "847130", "85171300", "09012110"]
    );

    // 4. `https://luat.app/uri/vn/...` accepted while non-luat or unknown path prefix remains rejected
    const uriEntities = extractLegalEntities([
      "Tham chiếu https://luat.app/uri/vn/nd/2021/01-nd-cp và luat.app/uri/vn/luat/2014/58-2014-qh13",
      "Ignore https://evil.com/uri/vn/nd/2021/01-nd-cp and https://luat.app/other/vn/nd/2021/01-nd-cp",
    ]);
    assert.deepEqual(
      uriEntities.canonicalUris.map((u) => u.canonicalUri),
      ["vn/nd/2021/01-nd-cp", "vn/luat/2014/58-2014-qh13"]
    );

    // 5. Natural HS phrasing: `là`, `is`, and bounded parenthetical `(8 số)`
    const naturalHs = extractLegalEntities([
      "Mã HS là 84713020 cho máy tính xách tay.",
      "HS code is 85171300 for smartphones.",
      "Mã HS (8 số): 09012110 và Mã HS (8 số) là 19011020.",
    ]);
    assert.deepEqual(
      naturalHs.hsCodes.map((h) => h.hsCode),
      ["84713020", "85171300", "09012110", "19011020"]
    );

    // 6. Lone UTF-16 surrogates in cloud filenames & SARIF artifact URI encoding never throw URIError
    const sanitized = sanitizeCloudSegment("legal_\uD83D_policy.md");
    assert.equal(sanitized, "legal_\uFFFD_policy.md");

    const sarif = buildSarifReport({
      source: "gdrive",
      asOfDate: "2026-07-01",
      offline: true,
      totals: {
        filesScanned: 1,
        filesAudited: 1,
        filesSkipped: 0,
        cacheHits: 0,
        cacheMisses: 1,
        entitiesChecked: 1,
        errors: 0,
        findingsBySeverity: { critical: 1, high: 0, medium: 0, low: 0 },
      },
      skipped: [],
      files: [],
      allFindings: [
        {
          fileId: "gd-1",
          relPath: "folder/broken_\uD83D_emoji.md",
          ruleId: "citation-expired-superseded",
          severity: "critical",
          line: 1,
          entityKind: "statute",
          entityValue: "01/2021/NĐ-CP",
          status: "EXPIRED",
          message: { en: "Expired", vi: "Hết hiệu lực" },
        },
      ],
    });
    assert.equal(sarif.runs[0].results.length, 1);
    assert.equal(
      sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri,
      "folder/broken_%EF%BF%BD_emoji.md"
    );

    // 7. <w:gridSpan> matches only w:val or val (word boundary), NOT interval="..." or approval="..." (#652)
    const gridSpanAttrXml =
      `<w:tbl>` +
      `<w:tr>` +
      `<w:tc><w:tcPr><w:gridSpan custom:interval="5" w:val="2"/></w:tcPr><w:p><w:r><w:t>Span2</w:t></w:r></w:p></w:tc>` +
      `<w:tc><w:tcPr><w:gridSpan approval="4"/></w:tcPr><w:p><w:r><w:t>NoVal</w:t></w:r></w:p></w:tc>` +
      `<w:tc><w:tcPr><w:gridSpan val="3"/></w:tcPr><w:p><w:r><w:t>BareVal3</w:t></w:r></w:p></w:tc>` +
      `</w:tr>` +
      `</w:tbl>`;
    const gridSpanDocx = buildDocxBuffer([], { extraXml: gridSpanAttrXml });
    const gridSpanRows = parseDocxBuffer(gridSpanDocx).paragraphs.filter((p) => p.startsWith("|"));
    assert.deepEqual(gridSpanRows, ["| Span2 |  | NoVal | BareVal3 |  |  |"]);
  });
});
