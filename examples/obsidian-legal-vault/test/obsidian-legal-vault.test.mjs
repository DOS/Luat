import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { auditMarkdownNote, auditVault } from "../src/auditor.mjs";
import {
  OFFLINE_HS_CODE_FIXTURES,
  OFFLINE_PROCEDURE_FIXTURES,
} from "../src/dos-client.mjs";
import {
  encodeMarkdownUrl,
  renderObsidianCallout,
  sanitizeMarkdownText,
  upsertAuditCallout,
  upsertAuditFrontmatter,
} from "../src/formatter.mjs";
import {
  DosLawCitationAuditorPlugin,
  sanitizePluginReportPath,
} from "../src/obsidian-plugin.mjs";
import {
  AUDIT_BLOCK_END,
  AUDIT_BLOCK_START,
  findHsCodeCitations,
  findLegalCitations,
  findProcedureCitations,
  parseNoteCitations,
  VAULT_REPORT_MARKER,
} from "../src/parser.mjs";
import {
  BILINGUAL_DISCLAIMER,
  buildLuatAppUriUrl,
  fetchJsonStrict,
  formatVietnamIsoDate,
  isSsrfBlockedHost,
  isValidTthcProcedureCode,
  normalizeHsCodeInput,
  redactSecrets,
  resolveSafeVaultPath,
  sanitizeDvcqgUrl,
  sanitizeLuatAppUrl,
  sanitizeOfficialLegalUrl,
  validateCanonicalUri,
  validateDosLawBaseUrl,
  validateIsoDate,
} from "../src/security.mjs";
import { scanVault } from "../src/vault-scanner.mjs";

const EXAMPLE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SAMPLE_VAULT = join(EXAMPLE_ROOT, "sample-vault");

function startLoopbackServer(handler) {
  return new Promise((resolveServer, reject) => {
    const server = createServer(handler);
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolveServer({
        server,
        origin: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

function readRequestBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

describe("Security allowlists, SSRF/redirect guards, date defaults, and secret redaction", () => {
  it("enforces strict https://api.dos.ai/v1/law, https://luat.app/, and https://dichvucong.gov.vn/ allowlists", () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateDosLawBaseUrl("https://beta-api.dos.ai/v1/law/"),
      "https://beta-api.dos.ai/v1/law"
    );

    for (const badDos of [
      "http://api.dos.ai/v1/law",
      "https://evil.example.com/v1/law",
      "https://api.dos.ai:8443/v1/law",
      "https://user:pass@api.dos.ai/v1/law",
      "https://api.dos.ai/v1/law?foo=1",
      "https://api.dos.ai/v1/law#frag",
      "https://api.dos.ai/v1/law/../admin",
      "https://api.dos.ai/v2/law",
      "http://169.254.169.254/v1/law",
      "http://127.0.0.1:8080/v1/law",
    ]) {
      assert.throws(() => validateDosLawBaseUrl(badDos));
    }

    assert.equal(
      validateDosLawBaseUrl("http://127.0.0.1:4321/v1/law", { allowLoopback: true }),
      "http://127.0.0.1:4321/v1/law"
    );

    // Luat.app allowlist
    assert.equal(
      sanitizeLuatAppUrl("https://luat.app/law/vn/nd/2025/168-nd-cp"),
      "https://luat.app/law/vn/nd/2025/168-nd-cp"
    );
    assert.equal(
      buildLuatAppUriUrl("vn/nd/2025/168-nd-cp"),
      "https://luat.app/law/vn/nd/2025/168-nd-cp"
    );
    for (const badLuat of [
      "http://luat.app/law/vn/nd/2025/168-nd-cp",
      "https://luat.app:8443/law/vn/nd/2025/168-nd-cp",
      "https://user:pass@luat.app/law/vn/nd/2025/168-nd-cp",
      "https://evil-luat.app/law/vn/nd/2025/168-nd-cp",
      "https://luat.app.evil.com/law/vn/nd/2025/168-nd-cp",
      "javascript:alert(1)",
    ]) {
      assert.equal(sanitizeLuatAppUrl(badLuat), null, `Expected null for ${badLuat}`);
    }

    // DVCQG allowlist
    assert.equal(
      sanitizeDvcqgUrl(
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"
      ),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"
    );
    for (const badDvcqg of [
      "http://dichvucong.gov.vn/p/home",
      "https://dichvucong.gov.vn:8443/p/home",
      "https://user:pass@dichvucong.gov.vn/p/home",
      "https://evil-dichvucong.gov.vn/p/home",
      "https://dichvucong.gov.vn.evil.com/p/home",
    ]) {
      assert.equal(sanitizeDvcqgUrl(badDvcqg), null, `Expected null for ${badDvcqg}`);
    }

    assert.equal(
      sanitizeOfficialLegalUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"),
      "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"
    );
    assert.equal(sanitizeOfficialLegalUrl("https://169.254.169.254/latest/meta-data/"), null);
    assert.equal(sanitizeOfficialLegalUrl("https://evil.example.com/law"), null);
  });

  it("blocks private/metadata/obfuscated SSRF hosts, HTTP 3xx redirects, and oversized bodies", async () => {
    for (const blocked of [
      "169.254.169.254",
      "10.0.0.1",
      "172.16.0.5",
      "192.168.1.1",
      "100.64.0.1",
      "127.0.0.1",
      "metadata.google.internal",
      "2852039166",
      "0x7f000001",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:169.254.169.254",
    ]) {
      assert.equal(isSsrfBlockedHost(blocked), true, `Expected SSRF block for ${blocked}`);
    }
    assert.equal(isSsrfBlockedHost("api.dos.ai"), false);

    const mock = await startLoopbackServer((req, res) => {
      if (req.url === "/redirect") {
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
        res.end();
        return;
      }
      if (req.url === "/huge") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ payload: "A".repeat(4096) }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      await assert.rejects(
        () =>
          fetchJsonStrict(`${mock.origin}/redirect`, {
            allowLoopback: true,
            secretsToRedact: ["dos_sk_mock_999"],
          }),
        /unexpected redirect \(302\)/i
      );
      await assert.rejects(
        () =>
          fetchJsonStrict(`${mock.origin}/huge`, {
            allowLoopback: true,
            maxResponseBytes: 512,
          }),
        /exceeded maximum allowed size/i
      );
      await assert.rejects(
        () => fetchJsonStrict(`${mock.origin}/huge`, { allowLoopback: false }),
        /blocked by SSRF guard/i
      );
    } finally {
      await mock.close();
    }
  });

  it("redacts secrets, validates inputs, and defaults dates to Asia/Ho_Chi_Minh (UTC+7)", () => {
    const fakeKey = "dos_sk_test_887766";
    const redacted = redactSecrets(
      `Failed Authorization: Bearer ${fakeKey} / whsec_test_5544 / raw ${fakeKey}`,
      [fakeKey]
    );
    assert.ok(!redacted.includes(fakeKey));
    assert.ok(!redacted.includes("whsec_test_5544"));
    assert.match(redacted, /Bearer \[REDACTED\]/);
    assert.match(redacted, /whsec_\[REDACTED\]/);

    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T16:59:59Z")), "2026-12-22");
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T17:00:00Z")), "2026-12-23");
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");

    assert.equal(validateIsoDate("2026-07-01"), "2026-07-01");
    assert.throws(() => validateIsoDate("2026-02-30"));

    assert.equal(
      validateCanonicalUri("vn/nd/2025/168-nd-cp/art-10"),
      "vn/nd/2025/168-nd-cp/art-10"
    );
    assert.throws(() => validateCanonicalUri("vn/nd/2025/168-nd-cp/cl-1/art-10"));
    assert.throws(() => validateCanonicalUri("vn/unknown/2025/168-nd-cp"));

    assert.equal(isValidTthcProcedureCode("1.001193"), true);
    assert.equal(isValidTthcProcedureCode("1.004602"), true);
    assert.equal(isValidTthcProcedureCode("2.002043.H26"), true);
    assert.equal(isValidTthcProcedureCode("../etc/passwd"), false);

    assert.equal(normalizeHsCodeInput("8471.30.20"), "84713020");
    assert.equal(normalizeHsCodeInput("0901 21 10"), "09012110");
    assert.equal(normalizeHsCodeInput("84713"), null);
  });
});

describe("Vault path-traversal, dangling symlink, and report protection guards", () => {
  it("blocks .. traversal, NUL bytes, live/dangling symlinks, symlink cycles, and report clobbering", async () => {
    const baseTmp = mkdtempSync(join(tmpdir(), "dos-obsidian-sec-"));
    const vaultDir = join(baseTmp, "vault");
    const outsideDir = join(baseTmp, "outside");
    mkdirSync(vaultDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    try {
      const secretOutside = join(outsideDir, "secret.md");
      const danglingOutsideTarget = join(outsideDir, "never-create-me.md");
      writeFileSync(secretOutside, "# Secret\nvn/nd/2021/01-nd-cp\n", "utf8");
      writeFileSync(join(vaultDir, "safe.md"), "# Safe\n`1.001193`\n", "utf8");
      writeFileSync(join(vaultDir, "UserNote.md"), "# User Note\nDo not clobber!\n", "utf8");

      // Live symlink file & directory pointing outside vault
      symlinkSync(secretOutside, join(vaultDir, "escape-note.md"));
      symlinkSync(outsideDir, join(vaultDir, "escape-dir"));
      // Dangling symlink pointing to a non-existent file outside vault
      symlinkSync(danglingOutsideTarget, join(vaultDir, "dangling-report.md"));
      // Dangling directory symlink
      symlinkSync(join(outsideDir, "nonexistent-sub"), join(vaultDir, "dangling-dir"));
      // Cyclic symlink back to vault root
      symlinkSync(vaultDir, join(vaultDir, "loop-dir"));

      const scanned = scanVault(vaultDir);
      assert.deepEqual(
        scanned.notes.map((n) => n.relPath),
        ["safe.md", "UserNote.md"]
      );
      assert.ok(
        scanned.skippedSymlinks.some(
          (s) => s.relPath === "escape-note.md" && s.reason === "escapes_vault_root"
        )
      );
      assert.ok(
        scanned.skippedSymlinks.some(
          (s) => s.relPath === "escape-dir" && s.reason === "escapes_vault_root"
        )
      );
      assert.ok(
        scanned.skippedSymlinks.some(
          (s) => s.relPath === "loop-dir" && s.reason === "symlink_cycle"
        )
      );

      // Direct path traversal & live/dangling symlink rejections
      assert.throws(() => resolveSafeVaultPath(vaultDir, "../outside/secret.md"), /traversal/i);
      assert.throws(() => resolveSafeVaultPath(vaultDir, "safe.md\0.txt"), /control\/NUL/i);
      assert.throws(() => resolveSafeVaultPath(vaultDir, secretOutside), /outside vault root/i);
      assert.throws(
        () => resolveSafeVaultPath(vaultDir, "escape-note.md", { mustExist: true }),
        /Symlink escape/i
      );
      assert.throws(
        () => resolveSafeVaultPath(vaultDir, "escape-note.md", { mustExist: false }),
        /Refusing to write through symlink/i
      );
      assert.throws(
        () => resolveSafeVaultPath(vaultDir, "dangling-report.md", { mustExist: false }),
        /Refusing to write through symlink/i
      );
      assert.throws(
        () => resolveSafeVaultPath(vaultDir, "dangling-dir/report.md", { mustExist: false }),
        /Dangling symlink/i
      );
      assert.throws(
        () => resolveSafeVaultPath(vaultDir, "escape-dir/new-report.md", { mustExist: false }),
        /Symlink escape/i
      );

      // auditVault must refuse to write through dangling symlink and never create target outside vault
      await assert.rejects(
        () =>
          auditVault({
            vaultDir,
            offline: true,
            writeReportPath: "dangling-report.md",
          }),
        /Refusing to write through symlink/i
      );
      assert.equal(existsSync(danglingOutsideTarget), false);

      // --report must require .md, reject excluded directories (.obsidian), and refuse clobbering user notes
      await assert.rejects(
        () => auditVault({ vaultDir, offline: true, writeReportPath: "report.txt" }),
        /must be a \.md Markdown file/i
      );
      await assert.rejects(
        () => auditVault({ vaultDir, offline: true, writeReportPath: ".obsidian/report.md" }),
        /excluded directory/i
      );
      await assert.rejects(
        () => auditVault({ vaultDir, offline: true, writeReportPath: "UserNote.md" }),
        /missing generated-report marker/i
      );
    } finally {
      rmSync(baseTmp, { recursive: true, force: true });
    }
  });
});

describe("Obsidian citation parser, unclosed markers, temporal offline fixtures, BOM & escaping", () => {
  it("extracts vn/... URIs, superseded 01/2021/NĐ-CP, TTHC codes, HS tables, and flags invalid URLs/codes", () => {
    const note = [
      "---",
      "title: Combined Legal Research Note",
      "---",
      "",
      "Legacy decree: 01/2021/NĐ-CP replaced by https://luat.app/law/vn/nd/2025/168-nd-cp",
      "Bad luat link: http://luat.app/law/vn/nd/2020/123-nd-cp",
      "Bad URI hierarchy: vn/nd/2020/123-nd-cp/cl-1/art-10",
      "Official TTHC: Mã TTHC: 1.001193, 1.004602 and 2.002043",
      "Bad DVCQG link: https://dichvucong.gov.vn.evil.com/p/home?ma_thu_tuc=1.001193",
      "",
      "| Item | Mã HS |",
      "| --- | --- |",
      "| Laptop | `8471.30.20` |",
      "| Bad HS | `84713` |",
      "",
      "> [!note] Quoted HS Table",
      "> | Product | Mã HS |",
      "> | --- | --- |",
      "> | Coffee | `0901.21.10` |",
      "",
      "Italic and trailing slash URIs: _vn/nd/2021/01-nd-cp_, _vn/nd/2021/01-nd-cp/art-24_, _vn/nd/2025/168-nd-cp#sec1_, __vn/nd/2020/123-nd-cp__, and vn/nd/2023/26-2023-nd-cp/.",
      "",
      "Prose ignore: HS 2022 uses mã HS 8 số for 10 chiếc and mã HS 100 chiếc.",
    ].join("\n");

    const legal = findLegalCitations(note);
    assert.ok(legal.some((c) => c.canonicalUri === "vn/nd/2021/01-nd-cp" && !c.invalid));
    assert.ok(legal.some((c) => c.canonicalUri === "vn/nd/2021/01-nd-cp/art-24" && !c.invalid));
    assert.ok(legal.some((c) => c.canonicalUri === "vn/nd/2025/168-nd-cp" && !c.invalid));
    assert.ok(legal.some((c) => c.canonicalUri === "vn/nd/2020/123-nd-cp" && !c.invalid));
    assert.ok(legal.some((c) => c.canonicalUri === "vn/nd/2023/26-2023-nd-cp" && !c.invalid));
    assert.ok(legal.some((c) => c.status === "INVALID_LUAT_APP_URL" && c.invalid));
    assert.ok(legal.some((c) => c.status === "INVALID_URI" && c.invalid));

    const procs = findProcedureCitations(note);
    assert.ok(procs.some((c) => c.procedureCode === "1.001193" && !c.invalid));
    assert.ok(procs.some((c) => c.procedureCode === "1.004602" && !c.invalid));
    assert.ok(procs.some((c) => c.procedureCode === "2.002043" && !c.invalid));
    assert.ok(procs.some((c) => c.status === "INVALID_DVCQG_URL" && c.invalid));

    const hs = findHsCodeCitations(note);
    assert.ok(hs.some((c) => c.hsCode === "84713020" && !c.invalid));
    assert.ok(hs.some((c) => c.hsCode === "09012110" && !c.invalid));
    assert.ok(hs.some((c) => c.status === "INVALID_HS_CODE" && c.invalid));
    assert.equal(hs.filter((c) => !c.invalid).length, 2);
  });

  it("refuses to overwrite notes with unclosed or orphaned audit start markers while preserving parsed citations", async () => {
    const brokenNote = [
      "# Research Note",
      AUDIT_BLOCK_START,
      "Important user content after unclosed marker citing 01/2021/NĐ-CP and 1.001193.",
    ].join("\n");

    // Parser must NOT mask to EOF when end marker is missing
    const parsed = parseNoteCitations(brokenNote);
    assert.equal(parsed.counts.total, 2);

    // Formatter must refuse to delete content after unclosed start marker
    assert.throws(
      () => upsertAuditCallout(brokenNote, `${AUDIT_BLOCK_START}\nnew\n${AUDIT_BLOCK_END}`),
      /Unclosed .* marker/i
    );

    // auditMarkdownNote preserves parsed citations even when formatter refuses write-back
    const auditedBroken = await auditMarkdownNote({
      relPath: "Broken.md",
      content: brokenNote,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(auditedBroken.changed, false);
    assert.equal(auditedBroken.updatedMarkdown, brokenNote);
    assert.equal(auditedBroken.summary.total, 2);
    assert.equal(auditedBroken.summary.superseded, 1);
    assert.equal(auditedBroken.errors.length, 1);
    assert.match(auditedBroken.errors[0].message, /Unclosed .* marker/i);

    // Orphaned start marker followed later by a complete block (`START ... user text ... START ... END`)
    const orphanedBeforeComplete = [
      "# Research Note",
      AUDIT_BLOCK_START,
      "User prose citing vn/nd/2021/01-2021-nd-cp and vn/nd/2021/01-2021-nd-cp/art-24",
      AUDIT_BLOCK_START,
      "> [!info] Old audit block",
      AUDIT_BLOCK_END,
    ].join("\n");

    const parsedOrphan = parseNoteCitations(orphanedBeforeComplete);
    assert.equal(parsedOrphan.counts.total, 2);
    assert.throws(
      () =>
        upsertAuditCallout(
          orphanedBeforeComplete,
          `${AUDIT_BLOCK_START}\nnew\n${AUDIT_BLOCK_END}`
        ),
      /Orphaned .* marker/i
    );

    const auditedOrphan = await auditMarkdownNote({
      relPath: "Orphan.md",
      content: orphanedBeforeComplete,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(auditedOrphan.changed, false);
    assert.equal(auditedOrphan.updatedMarkdown, orphanedBeforeComplete);
    assert.equal(auditedOrphan.summary.total, 2);
    assert.equal(auditedOrphan.summary.superseded, 2);
    for (const c of auditedOrphan.citations) {
      assert.equal(c.status, "SUPERSEDED");
      assert.equal(c.replacementDocNumber, "168/2025/NĐ-CP");
    }
    assert.equal(auditedOrphan.errors.length, 1);
    assert.match(auditedOrphan.errors[0].message, /Orphaned .* marker/i);
  });

  it("marks unknown offline citations as unverified (neutral [!info]) rather than green Verified", async () => {
    const unknownNote = [
      "# Unknown Citations",
      "- URI: `vn/nd/2024/999-nd-cp`",
      "- Unknown sub-article of effective law: `vn/bl/2019/45-2019-qh14/art-9999`",
      "- TTHC: `1.009999`",
      "- HS: `HS 9999.99.99`",
    ].join("\n");

    const result = await auditMarkdownNote({
      relPath: "Unknown.md",
      content: unknownNote,
      asOfDate: "2026-07-01",
      offline: true,
    });

    assert.equal(result.status, "unverified");
    assert.equal(result.summary.total, 4);
    assert.equal(result.summary.valid, 0);
    assert.equal(result.summary.unverified, 4);
    for (const c of result.citations) {
      assert.equal(c.status, "OFFLINE_SYNTAX_OK");
      assert.equal(c.verified, false);
    }
    assert.ok(result.calloutMarkdown.includes("> [!info] DOS Legal Citation Audit"));
    assert.ok(!result.calloutMarkdown.includes("> [!success]"));
  });

  it("handles UTF-8 BOM, empty frontmatter, backslash/table escaping, and Markdown URL injection", async () => {
    // UTF-8 BOM + empty frontmatter
    const bomEmptyFm = "\uFEFF---\n---\n\nCheck `1.001193`.\n\n---\nHorizontal rule below.\n";
    const pass1 = await auditMarkdownNote({
      relPath: "BomEmpty.md",
      content: bomEmptyFm,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.ok(pass1.updatedMarkdown.startsWith("\uFEFF---\ndos_law_audit_date:"));
    assert.ok(pass1.updatedMarkdown.includes("Horizontal rule below."));
    // Ensure a second YAML frontmatter block was NOT prepended
    assert.equal(pass1.updatedMarkdown.match(/^---\r?$/gm)?.length, 2); // closing --- of frontmatter + horizontal rule (first --- has BOM)

    // Re-auditing BOM note is 100% idempotent
    const pass2 = await auditMarkdownNote({
      relPath: "BomEmpty.md",
      content: pass1.updatedMarkdown,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(pass2.changed, false);

    // Backslash & Markdown link/table injection checks
    const backslashLink = "\\[x\\](https://evil.example) and \\| pipe";
    const safeCell = sanitizeMarkdownText(backslashLink);
    assert.ok(safeCell.includes("\\\\\\[x\\\\\\]"));
    assert.ok(safeCell.includes("\\\\\\|"));

    // Allowlisted URL containing Markdown link/image breakout characters must be percent-encoded
    const maliciousAllowlistedUrl =
      "https://dichvucong.gov.vn/p/home?ma_thu_tuc=1.001193)[pwn](https://evil.com)|";
    const encoded = encodeMarkdownUrl(maliciousAllowlistedUrl);
    assert.ok(!encoded.includes(")"));
    assert.ok(!encoded.includes("["));
    assert.ok(!encoded.includes("|"));
    assert.ok(encoded.includes("%29%5Bpwn%5D%28"));

    const safeCallout = renderObsidianCallout({
      asOfDate: "2026-07-01",
      mode: "live",
      status: "warning",
      summary: { total: 1, superseded: 0, expired: 0, driftAlerts: 1, invalid: 0, unverified: 0 },
      citations: [
        {
          kind: "procedure_code",
          procedureCode: "1.001193",
          lines: [4],
          status: "DRIFT_ALERT",
          procedureName: backslashLink,
          resolvedUrl: maliciousAllowlistedUrl,
          warnings: ['<script>alert(1)</script>'],
        },
      ],
    });
    assert.ok(!safeCallout.includes("<script>"));
    assert.ok(!safeCallout.includes(")[pwn]("));
    assert.ok(safeCallout.includes("%29%5Bpwn%5D%28"));
  });

  it("respects historical as_of_date across Decree 01/2021, Decree 123/2020, and Procedure 2.002043", async () => {
    const note = "Refs: `vn/nd/2021/01-nd-cp`, `vn/nd/2020/123-nd-cp/art-10`, TTHC `2.002043`.";

    // Before 2021-01-04: Decree 01/2021 and HS 84713020 (basis Decree 26/2023) not yet effective
    const pre2021 = await auditMarkdownNote({
      relPath: "Hist.md",
      content: `${note} HS 8471.30.20.`,
      asOfDate: "2020-12-01",
      offline: true,
    });
    const d01Pre2021 = pre2021.citations.find((c) => c.canonicalUri === "vn/nd/2021/01-nd-cp");
    assert.equal(d01Pre2021.status, "NOT_YET_EFFECTIVE");
    const hsPre2023 = pre2021.citations.find((c) => c.hsCode === "84713020");
    assert.equal(hsPre2023.status, "NOT_YET_EFFECTIVE");
    assert.equal(hsPre2023.verified, false);

    // On 2024-06-01: 01/2021 effective, 123/2020 effective (before 2025-06-01 amendment), 2.002043 not expired yet
    const mid2024 = await auditMarkdownNote({
      relPath: "Hist.md",
      content: note,
      asOfDate: "2024-06-01",
      offline: true,
    });
    assert.equal(
      mid2024.citations.find((c) => c.canonicalUri === "vn/nd/2021/01-nd-cp").status,
      "VALID"
    );
    assert.equal(
      mid2024.citations.find((c) => c.canonicalUri === "vn/nd/2020/123-nd-cp/art-10").status,
      "VALID"
    );
    assert.equal(
      mid2024.citations.find((c) => c.procedureCode === "2.002043").status,
      "VALID"
    );

    // On 2025-07-01: 01/2021 superseded by 168/2025, 123/2020 amended, 2.002043 drift alert
    const post2025 = await auditMarkdownNote({
      relPath: "Hist.md",
      content: note,
      asOfDate: "2025-07-01",
      offline: true,
    });
    assert.equal(
      post2025.citations.find((c) => c.canonicalUri === "vn/nd/2021/01-nd-cp").status,
      "SUPERSEDED"
    );
    assert.equal(
      post2025.citations.find((c) => c.canonicalUri === "vn/nd/2020/123-nd-cp/art-10").status,
      "AMENDED"
    );
    assert.equal(
      post2025.citations.find((c) => c.procedureCode === "2.002043").status,
      "DRIFT_ALERT"
    );

    // Boundary-date cutover for Decree 123/2020 & 70/2025 -> 254/2026/NĐ-CP (2026-06-30 vs 2026-07-01)
    const einvoiceNote =
      "Refs: `vn/nd/2020/123-nd-cp`, `vn/nd/2020/123-nd-cp/art-10`, `vn/nd/2025/70-nd-cp`, `vn/nd/2026/254-nd-cp`.";
    const preCutover = await auditMarkdownNote({
      relPath: "Einvoice.md",
      content: einvoiceNote,
      asOfDate: "2026-06-30",
      offline: true,
    });
    const d123Pre = preCutover.citations.find((c) => c.canonicalUri === "vn/nd/2020/123-nd-cp");
    assert.equal(d123Pre.status, "AMENDED");
    assert.equal(d123Pre.effectivenessStatus, "amended");
    assert.equal(d123Pre.superseded, false);
    assert.equal(
      preCutover.citations.find((c) => c.canonicalUri === "vn/nd/2020/123-nd-cp/art-10").status,
      "AMENDED"
    );
    assert.equal(
      preCutover.citations.find((c) => c.canonicalUri === "vn/nd/2025/70-nd-cp").status,
      "VALID"
    );
    assert.equal(
      preCutover.citations.find((c) => c.canonicalUri === "vn/nd/2026/254-nd-cp").status,
      "NOT_YET_EFFECTIVE"
    );

    const postCutover = await auditMarkdownNote({
      relPath: "Einvoice.md",
      content: einvoiceNote,
      asOfDate: "2026-07-01",
      offline: true,
    });
    const d123Post = postCutover.citations.find((c) => c.canonicalUri === "vn/nd/2020/123-nd-cp");
    assert.equal(d123Post.status, "SUPERSEDED");
    assert.equal(d123Post.effectivenessStatus, "expired");
    assert.equal(d123Post.superseded, true);
    assert.equal(d123Post.replacementDocNumber, "254/2026/NĐ-CP");
    assert.equal(d123Post.replacementUri, "vn/nd/2026/254-nd-cp");
    assert.ok(d123Post.warnings.some((w) => /Art\. 44\(2\)/.test(w) && /2026-12-31/.test(w)));

    const d70Post = postCutover.citations.find((c) => c.canonicalUri === "vn/nd/2025/70-nd-cp");
    assert.equal(d70Post.status, "SUPERSEDED");
    assert.equal(d70Post.effectivenessStatus, "expired");
    assert.equal(d70Post.replacementDocNumber, "254/2026/NĐ-CP");
    assert.equal(d70Post.replacementUri, "vn/nd/2026/254-nd-cp");

    assert.equal(
      postCutover.citations.find((c) => c.canonicalUri === "vn/nd/2026/254-nd-cp").status,
      "VALID"
    );
  });
});

describe("End-to-end live loopback vault audit, concurrent edit guard, Obsidian plugin & main.js, and CLI", () => {
  it("audits full vault live with caching, idempotent re-run excluding --report, and concurrent-edit refusal", async () => {
    const calls = { effectiveness: 0, procedures: 0, hs: 0 };
    let concurrentEditHook = null;

    const dosMock = await startLoopbackServer(async (req, res) => {
      assert.equal(req.headers.authorization, "Bearer dos_sk_loopback_key");
      const reqUrl = new URL(req.url, "http://127.0.0.1");

      if (concurrentEditHook) {
        const fn = concurrentEditHook;
        concurrentEditHook = null;
        fn();
      }

      if (req.method === "POST" && reqUrl.pathname === "/v1/law/effectiveness") {
        calls.effectiveness += 1;
        const body = JSON.parse(await readRequestBody(req));
        const isSuperseded = body.doc_uri_or_node_uri.startsWith("vn/nd/2021/01-nd-cp");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            uri: body.doc_uri_or_node_uri,
            as_of_date: body.as_of_date,
            effectiveness_status: isSuperseded ? "expired" : "effective",
            valid_range: isSuperseded ? ["2021-01-04", "2025-07-01"] : ["2025-07-01", null],
            modifying_edges: isSuperseded
              ? [
                  {
                    relation_type: "replaces",
                    source_node_uri: "vn/nd/2025/168-nd-cp",
                    effective_from: "2025-07-01",
                  },
                ]
              : [],
            warnings: [],
          })
        );
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/v1/law/procedures/1.001193") {
        calls.procedures += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(OFFLINE_PROCEDURE_FIXTURES["1.001193"]));
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/v1/law/hs-codes/84713020") {
        calls.hs += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        // Return canonical OpenAPI HsCodeDetail using ONLY `rates[]` & `best_preferential_rate`
        // (omitting optional top-level `mfn_rate_pct` / `best_fta_regime` summaries).
        res.end(
          JSON.stringify({
            code: "84713020",
            code_formatted: "8471.30.20",
            description_vi: OFFLINE_HS_CODE_FIXTURES["84713020"].description_vi,
            source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
            valid_range: ["2023-07-15", null],
            best_preferential_rate: { regime: "EVFTA", rate_pct: 0, rate_text: "0%" },
            rates: [
              { regime: "MFN", rate_pct: 5, rate_text: "5%" },
              { regime: "EVFTA", rate_pct: 0, rate_text: "0%" },
            ],
          })
        );
        return;
      }

      res.writeHead(404);
      res.end(JSON.stringify({ error: "not_found" }));
    });

    const tmpVault = mkdtempSync(join(tmpdir(), "dos-obsidian-live-"));
    try {
      writeFileSync(
        join(tmpVault, "NoteA.md"),
        "# Note A\n- Decree `vn/nd/2021/01-nd-cp`\n- TTHC `1.001193`\n- HS `8471.30.20`\n",
        "utf8"
      );
      writeFileSync(
        join(tmpVault, "NoteB.md"),
        "# Note B\n- Duplicate refs `vn/nd/2021/01-nd-cp` and `1.001193`\n",
        "utf8"
      );

      // Run 1: full vault write + report
      const run1 = await auditVault({
        vaultDir: tmpVault,
        asOfDate: "2026-07-01",
        offline: false,
        writeNotes: true,
        writeReportPath: "Legal-Audit-Report.md",
        dosApiKey: "dos_sk_loopback_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        allowLoopback: true,
      });

      assert.equal(run1.mode, "live_write");
      assert.equal(run1.counts.notesScanned, 2);
      assert.equal(run1.counts.notesUpdated, 2);
      assert.equal(run1.counts.superseded, 2);
      assert.equal(run1.counts.errors, 0);
      assert.equal(calls.effectiveness, 1);
      assert.equal(calls.procedures, 1);
      assert.equal(calls.hs, 1);
      const liveHs = run1.notes[0].citations.find((c) => c.hsCode === "84713020");
      assert.equal(liveHs.tariffSummary, "MFN 5% | Best FTA: EVFTA 0% | Basis: vn/nd/2023/26-2023-nd-cp");

      const writtenReport = readFileSync(join(tmpVault, "Legal-Audit-Report.md"), "utf8");
      assert.ok(writtenReport.includes(VAULT_REPORT_MARKER));
      assert.ok(writtenReport.includes("[[NoteA]]"));
      assert.ok(writtenReport.includes("[[NoteB]]"));
      assert.ok(!writtenReport.includes("[[Legal-Audit-Report]]"));

      // Run 2: full vault re-run WITHOUT includePaths and WITH --report -> strictly idempotent (0 updates, 2 notes scanned)
      const run2 = await auditVault({
        vaultDir: tmpVault,
        asOfDate: "2026-07-01",
        offline: false,
        writeNotes: true,
        writeReportPath: "Legal-Audit-Report.md",
        dosApiKey: "dos_sk_loopback_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(run2.counts.notesScanned, 2);
      assert.equal(run2.counts.notesUpdated, 0);
      assert.equal(run2.counts.totalCitations, run1.counts.totalCitations);
      assert.equal(run2.counts.errors, 0);

      // Run 3: full vault scan WITHOUT --report still ignores generated Legal-Audit-Report.md via marker
      const run3 = await auditVault({
        vaultDir: tmpVault,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(run3.counts.notesScanned, 2);

      // Concurrent edit protection: simulate user editing NoteA.md while API request is in flight
      writeFileSync(
        join(tmpVault, "NoteC.md"),
        "# Note C\n- Ref `vn/nd/2021/01-nd-cp`\n",
        "utf8"
      );
      concurrentEditHook = () => {
        writeFileSync(
          join(tmpVault, "NoteC.md"),
          "# Note C\n- Ref `vn/nd/2021/01-nd-cp`\n- User live edit!\n",
          "utf8"
        );
      };
      const runConcurrent = await auditVault({
        vaultDir: tmpVault,
        includePaths: ["NoteC.md"],
        asOfDate: "2026-07-01",
        offline: false,
        writeNotes: true,
        dosApiKey: "dos_sk_loopback_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(runConcurrent.counts.notesUpdated, 0);
      assert.equal(runConcurrent.counts.errors, 1);
      assert.match(runConcurrent.errors[0].message, /modified concurrently/i);
      assert.ok(readFileSync(join(tmpVault, "NoteC.md"), "utf8").includes("User live edit!"));
    } finally {
      await dosMock.close();
      rmSync(tmpVault, { recursive: true, force: true });
    }
  });

  it("validates main.js extending Obsidian Plugin, plugin path guards, and vault.process race safety", async () => {
    // sanitizePluginReportPath rejects backslash leading slashes, Windows drives, control chars, excluded dirs, non-.md
    for (const badPath of [
      "\\evil\\report.md",
      "\\\\server\\share\\report.md",
      "C:\\evil\\report.md",
      "C:/evil/report.md",
      "/abs/report.md",
      "./Legal-Audit-Report.md",
      "../escape.md",
      "folder\nname/report.md",
      ".obsidian/report.md",
      "report.txt",
    ]) {
      assert.throws(() => sanitizePluginReportPath(badPath), /Invalid Obsidian vault report path/i);
    }
    assert.equal(sanitizePluginReportPath("Reports\\Audit.md"), "Reports/Audit.md");

    // Execute real CommonJS main.js with mock `require("obsidian")` (Plugin + Notice)
    const store = new Map([
      ["Research/Enterprise.md", "# Enterprise\nLegacy decree 01/2021/NĐ-CP and TTHC 1.004602.\n"],
    ]);
    const files = [{ path: "Research/Enterprise.md" }];
    const notices = [];
    const registeredCommands = [];
    let persistedSettings = { offlineMode: true, asOfDate: "2026-07-01" };

    class MockObsidianPlugin {
      constructor(app, manifest) {
        this.app = app;
        this.manifest = manifest;
      }
      addCommand(cmd) {
        registeredCommands.push(cmd);
        return cmd;
      }
      async loadData() {
        return persistedSettings;
      }
      async saveData(data) {
        persistedSettings = data;
      }
    }
    class MockNotice {
      constructor(msg) {
        notices.push(msg);
      }
    }

    const mockApp = {
      workspace: { getActiveFile: () => files[0] },
      vault: {
        adapter: {
          getResourcePath: (rel) =>
            pathToFileURL(join(EXAMPLE_ROOT, rel.replace(/^[^/]+\//, ""))).href,
        },
        getMarkdownFiles: () => files,
        getAbstractFileByPath: (p) => files.find((f) => f.path === p) || null,
        read: async (f) => store.get(f.path),
        modify: async (f, content) => store.set(f.path, content),
        process: async (f, fn) => {
          const next = fn(store.get(f.path));
          store.set(f.path, next);
          return next;
        },
        create: async (p, content) => {
          const entry = { path: p };
          files.push(entry);
          store.set(p, content);
          return entry;
        },
      },
    };

    const mainSource = readFileSync(join(EXAMPLE_ROOT, "main.js"), "utf8");
    const cjsModule = { exports: {} };
    // Execute main.js using a CommonJS wrapper function (matching Obsidian's plugin loader)
    const runner = new Function("require", "module", "exports", mainSource);
    runner(
      (id) => {
        if (id === "obsidian") return { Plugin: MockObsidianPlugin, Notice: MockNotice };
        throw new Error(`Unexpected require(${id})`);
      },
      cjsModule,
      cjsModule.exports
    );

    const MainPluginClass = cjsModule.exports;
    assert.equal(Object.getPrototypeOf(MainPluginClass), MockObsidianPlugin);

    const manifest = {
      ...JSON.parse(readFileSync(join(EXAMPLE_ROOT, "manifest.json"), "utf8")),
      dir: "dos-law-citation-auditor",
    };
    const instance = new MainPluginClass(mockApp, manifest);
    await instance.onload();

    assert.equal(registeredCommands.length, 3);
    // Run audit-active-note via real Obsidian command callback
    await registeredCommands.find((c) => c.id === "audit-active-note").callback();
    assert.ok(store.get("Research/Enterprise.md").includes("168/2025/NĐ-CP"));

    // Run audit-vault-citations via real Obsidian command callback
    await registeredCommands.find((c) => c.id === "audit-vault-citations").callback();
    assert.ok(store.has("Legal-Audit-Report.md"));
    assert.ok(store.get("Legal-Audit-Report.md").includes("[[Research/Enterprise]]"));
    assert.ok(notices.length >= 2);

    // Concurrent edit detection via vault.process
    const concurrentApp = {
      ...mockApp,
      vault: {
        ...mockApp.vault,
        read: async () => "# Fresh\n01/2021/NĐ-CP\n",
        process: async (_f, fn) => fn("# Edited concurrently!\n"),
      },
    };
    const standalonePlugin = new DosLawCitationAuditorPlugin(concurrentApp, manifest, {
      notify: (m) => notices.push(m),
    });
    await standalonePlugin.onload();
    await assert.rejects(() => standalonePlugin.auditActiveNote(), /modified concurrently/i);
  });

  it("runs CLI --offline --vault sample-vault --json and enforces --fail-on-issues & secret redaction", () => {
    const cliPath = join(EXAMPLE_ROOT, "src/cli.mjs");

    const res = spawnSync(
      process.execPath,
      [cliPath, "--offline", "--vault", SAMPLE_VAULT, "--as-of", "2026-07-01", "--json"],
      {
        encoding: "utf8",
        env: { ...process.env, DOS_API_KEY: "" },
      }
    );
    assert.equal(res.status, 0, `CLI failed: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.mode, "offline_dry_run");
    assert.equal(parsed.counts.notesScanned, 3);
    assert.ok(parsed.counts.superseded >= 1);
    assert.ok(parsed.counts.driftAlerts >= 2);
    assert.equal(parsed.counts.errors, 0);
    assert.ok(parsed.disclaimer.en.includes("Not legal advice"));
    assert.ok(parsed.disclaimer.vi.includes("Không phải tư vấn pháp lý"));

    const failRes = spawnSync(
      process.execPath,
      [cliPath, "--offline", "--vault", SAMPLE_VAULT, "--fail-on-issues"],
      {
        encoding: "utf8",
        env: { ...process.env, DOS_API_KEY: "" },
      }
    );
    assert.equal(failRes.status, 2);

    const secretVal = "dos_sk_secret_cli_test";
    const errRes = spawnSync(
      process.execPath,
      [cliPath, "--vault", SAMPLE_VAULT, "--path", "../outside.md"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          DOS_API_KEY: secretVal,
          DOS_LAW_BASE_URL: "https://evil.example.com/v1/law",
        },
      }
    );
    assert.equal(errRes.status, 1);
    assert.ok(!errRes.stderr.includes(secretVal));
  });

  it("refuses to read or modify non-Markdown active files (.canvas, .png), survives broken notes in vault audit, and preserves notes on API 500/401", async () => {
    // 1. Non-Markdown files (.canvas, .png) must never be read or modified by plugin commands
    let readCalled = false;
    let modifyCalled = false;
    const notices = [];
    for (const nonMd of [
      { path: "Board.canvas", extension: "canvas" },
      { path: "Diagram.png", extension: "png" },
    ]) {
      const app = {
        workspace: { getActiveFile: () => nonMd },
        vault: {
          read: async () => {
            readCalled = true;
            return "{}";
          },
          modify: async () => {
            modifyCalled = true;
          },
          process: async () => {
            modifyCalled = true;
          },
        },
      };
      const plugin = new DosLawCitationAuditorPlugin(app, { id: "dos-law-citation-auditor" }, {
        notify: (m) => notices.push(m),
      });
      await plugin.onload();
      assert.equal(await plugin.auditActiveNote(), null);
      assert.equal(await plugin.insertDisclaimerCallout(), null);
    }
    assert.equal(readCalled, false);
    assert.equal(modifyCalled, false);

    // 2. One unclosed-marker note and one unreadable note must NOT abort plugin.auditEntireVault,
    //    nested reportPath creates missing parent folders, and invalid data.json falls back cleanly.
    const store = new Map([
      ["Broken.md", `# Broken\n${AUDIT_BLOCK_START}\nText citing 01/2021/NĐ-CP without end marker\n`],
      ["Good.md", "# Good\n`1.001193`\n"],
    ]);
    const folders = new Set();
    const files = [{ path: "Broken.md" }, { path: "Good.md" }, { path: "Vanished.md" }];
    const vaultApp = {
      vault: {
        getMarkdownFiles: () => files,
        getAbstractFileByPath: (p) =>
          folders.has(p) ? { path: p } : files.find((f) => f.path === p) || null,
        createFolder: async (folder) => {
          folders.add(folder);
        },
        read: async (f) => {
          if (!store.has(f.path)) throw new Error("ENOENT: vanished");
          return store.get(f.path);
        },
        modify: async (f, content) => store.set(f.path, content),
        create: async (p, content) => {
          const parent = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
          if (parent && !folders.has(parent)) {
            throw new Error(`Parent folder does not exist: ${parent}`);
          }
          const entry = { path: p };
          files.push(entry);
          store.set(p, content);
          return entry;
        },
      },
    };
    const fallbackNotices = [];
    const vaultPlugin = new DosLawCitationAuditorPlugin(vaultApp, { id: "test" }, {
      notify: (m) => fallbackNotices.push(m),
    });
    // Simulate corrupted data.json on startup -> onload must reset bad fields instead of crashing
    vaultPlugin.loadData = async () => ({
      dosBaseUrl: "https://evil.example.com/v1/law",
      reportPath: "../bad.md",
      asOfDate: "2026-02-30",
      offlineMode: true,
    });
    await vaultPlugin.onload();
    assert.equal(vaultPlugin.registeredCommands.length, 3);
    assert.equal(vaultPlugin.settings.dosBaseUrl, "https://api.dos.ai/v1/law");
    assert.equal(vaultPlugin.settings.reportPath, "Legal-Audit-Report.md");
    assert.equal(vaultPlugin.settings.asOfDate, "");
    assert.ok(fallbackNotices.length >= 3);

    await vaultPlugin.saveSettings({ reportPath: "Reports/2026/Legal-Audit-Report.md" });
    const vaultRes = await vaultPlugin.auditEntireVault();
    assert.equal(vaultRes.counts.notesScanned, 3);
    assert.equal(vaultRes.counts.errors, 2); // Broken.md format error + Vanished.md read error
    assert.ok(folders.has("Reports"));
    assert.ok(folders.has("Reports/2026"));
    assert.ok(store.has("Reports/2026/Legal-Audit-Report.md"));
    assert.ok(store.get("Reports/2026/Legal-Audit-Report.md").includes("[[Good]]"));
    assert.ok(store.get("Reports/2026/Legal-Audit-Report.md").includes("[[Broken]]"));

    // 3. HTTP 500 or unrecognized effectiveness_status must NOT overwrite notes on disk
    const failingMock = await startLoopbackServer(async (req, res) => {
      if (req.url === "/v1/law/effectiveness") {
        const body = JSON.parse(await readRequestBody(req));
        if (body.doc_uri_or_node_uri.includes("168-nd-cp")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ effectiveness_status: "mystery_status" }));
          return;
        }
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "upstream outage" } }));
        return;
      }
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "expired key" } }));
    });

    const tmpVault = mkdtempSync(join(tmpdir(), "dos-obsidian-fail-"));
    try {
      const origA = "# Outage Test\nCheck `vn/nd/2021/01-nd-cp` and `vn/nd/2025/168-nd-cp`.\n";
      const noteAPath = join(tmpVault, "Outage.md");
      writeFileSync(noteAPath, origA, "utf8");

      const res = await auditVault({
        vaultDir: tmpVault,
        asOfDate: "2026-07-01",
        offline: false,
        writeNotes: true,
        dosApiKey: "dos_sk_mock_fail",
        dosBaseUrl: `${failingMock.origin}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(res.counts.notesUpdated, 0);
      assert.equal(res.counts.errors, 2);
      assert.equal(res.counts.driftAlerts, 0); // API errors must NOT be miscounted as legal drift
      assert.equal(readFileSync(noteAPath, "utf8"), origA);

      // Plugin live 401/500 error must NOT modify note and must notify with error count & "note not updated"
      const outageNotices = [];
      let outageModified = false;
      const outagePlugin = new DosLawCitationAuditorPlugin(
        {
          workspace: { getActiveFile: () => ({ path: "Outage.md", extension: "md" }) },
          vault: {
            read: async () => origA,
            modify: async () => {
              outageModified = true;
            },
            process: async () => {
              outageModified = true;
            },
          },
        },
        { id: "test" },
        { notify: (m) => outageNotices.push(m) }
      );
      await outagePlugin.onload();
      outagePlugin.settings.offlineMode = false;
      outagePlugin.settings.dosApiKey = "dos_sk_mock_fail";
      outagePlugin.settings.dosBaseUrl = `${failingMock.origin}/v1/law`;
      const pluginOutageRes = await outagePlugin.auditActiveNote({ allowLoopback: true });
      assert.equal(pluginOutageRes.errors.length, 2);
      assert.equal(pluginOutageRes.summary.driftAlerts, 0);
      assert.equal(outageModified, false);
      assert.ok(outageNotices.some((m) => /2 error\(s\) — note not updated/i.test(m)));

      // Explicit --path to excluded directory or non-.md file must throw instead of silently scanning 0 notes
      writeFileSync(join(tmpVault, "notes.txt"), "not markdown\n", "utf8");
      assert.throws(() => scanVault(tmpVault, { includePaths: ["notes.txt"] }), /must be a directory or a \.md/i);
      mkdirSync(join(tmpVault, ".trash"), { recursive: true });
      assert.throws(() => scanVault(tmpVault, { includePaths: [".trash"] }), /excluded vault directory/i);
    } finally {
      await failingMock.close();
      rmSync(tmpVault, { recursive: true, force: true });
    }
  });

  it("converges post-write line numbers when citations follow a growing callout, and skips non-UTF-8 files cleanly", async () => {
    // 1. Citation placed AFTER an existing short callout that grows when updated
    const noteWithCalloutAbove = [
      "---",
      "title: Callout Above Citation",
      "---",
      "",
      AUDIT_BLOCK_START,
      "> [!info] Old tiny callout",
      AUDIT_BLOCK_END,
      "",
      "Citation below callout: `01/2021/NĐ-CP` and `1.001193`.",
    ].join("\n");

    const pass1 = await auditMarkdownNote({
      relPath: "Below.md",
      content: noteWithCalloutAbove,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(pass1.changed, true);

    const pass2 = await auditMarkdownNote({
      relPath: "Below.md",
      content: pass1.updatedMarkdown,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(pass2.changed, false);
    assert.equal(pass2.contentHash, pass1.contentHash);

    // Verify exact line number written in callout matches actual line of citation in updatedMarkdown
    const writtenLines = pass1.updatedMarkdown.split("\n");
    const actualCitationLine =
      writtenLines.findIndex((ln) => ln.includes("Citation below callout:")) + 1;
    assert.ok(pass1.calloutMarkdown.includes(`| ${actualCitationLine} |`));

    // CRLF line endings must be preserved without mixing bare LF into CRLF notes
    const crlfNote = "---\r\ntitle: Windows Note\r\n---\r\n\r\nCheck `1.001193`.\r\n";
    const crlfPass1 = await auditMarkdownNote({
      relPath: "Windows.md",
      content: crlfNote,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(/(?<!\r)\n/.test(crlfPass1.updatedMarkdown), false);
    const crlfPass2 = await auditMarkdownNote({
      relPath: "Windows.md",
      content: crlfPass1.updatedMarkdown,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(crlfPass2.changed, false);

    // 2. Non-UTF-8 (UTF-16LE with BOM) note is skipped, left byte-identical, and fails --fail-on-issues
    const tmpVault = mkdtempSync(join(tmpdir(), "dos-obsidian-utf16-"));
    try {
      const utf16Path = join(tmpVault, "LegacyUtf16.md");
      const utf16Buf = Buffer.concat([
        Buffer.from([0xff, 0xfe]),
        Buffer.from("# UTF-16 Note\n1.001193\n", "utf16le"),
      ]);
      writeFileSync(utf16Path, utf16Buf);
      writeFileSync(join(tmpVault, "ValidUtf8.md"), "# Valid\n`1.001193`\n", "utf8");
      const personalContent = "# Personal Grocery List\n- Coffee\n- Tea\n";
      const personalPath = join(tmpVault, "Personal.md");
      writeFileSync(personalPath, personalContent, "utf8");

      // Symlink pointing into excluded `.trash` must still be excluded
      mkdirSync(join(tmpVault, ".trash"), { recursive: true });
      writeFileSync(join(tmpVault, ".trash", "Deleted.md"), "# Deleted\n01/2021/NĐ-CP\n", "utf8");
      symlinkSync(join(tmpVault, ".trash"), join(tmpVault, "TrashAlias"));

      const report = await auditVault({
        vaultDir: tmpVault,
        asOfDate: "2026-07-01",
        offline: true,
        writeNotes: true,
        writeReportPath: "Legal-Audit-Report.md",
      });
      assert.equal(report.counts.notesScanned, 2); // ValidUtf8.md + Personal.md (never .trash / TrashAlias)
      assert.equal(report.counts.notesUpdated, 1); // Only ValidUtf8.md updated; Personal.md untouched!
      assert.equal(readFileSync(personalPath, "utf8"), personalContent);
      assert.equal(report.counts.skippedInvalidEncoding, 1);
      assert.equal(report.skippedInvalidEncoding[0].relPath, "LegacyUtf16.md");
      assert.ok(report.reportMarkdown.includes("LegacyUtf16.md"));
      // UTF-16 file must remain untouched byte-for-byte
      assert.equal(Buffer.compare(readFileSync(utf16Path), utf16Buf), 0);

      // Plugin auditActiveNote must skip a generated report carrying VAULT_REPORT_MARKER
      const reportFile = { path: "Legal-Audit-Report.md", extension: "md" };
      let reportModified = false;
      const reportPlugin = new DosLawCitationAuditorPlugin(
        {
          workspace: { getActiveFile: () => reportFile },
          vault: {
            read: async () => report.reportMarkdown,
            modify: async () => {
              reportModified = true;
            },
            process: async () => {
              reportModified = true;
            },
          },
        },
        { id: "test" },
        { notify: () => {} }
      );
      await reportPlugin.onload();
      assert.equal(await reportPlugin.auditActiveNote(), null);
      assert.equal(reportModified, false);

      // CLI --fail-on-issues must exit 2 when non-UTF-8 notes were skipped
      const cliPath = join(EXAMPLE_ROOT, "src/cli.mjs");
      const cliRes = spawnSync(
        process.execPath,
        [cliPath, "--offline", "--vault", tmpVault, "--fail-on-issues"],
        { encoding: "utf8" }
      );
      assert.equal(cliRes.status, 2);
      assert.match(cliRes.stderr, /skipped non-UTF-8 note: LegacyUtf16\.md/i);
    } finally {
      rmSync(tmpVault, { recursive: true, force: true });
    }
  });
});
