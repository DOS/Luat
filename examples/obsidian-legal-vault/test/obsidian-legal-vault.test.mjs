import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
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
import { fileURLToPath } from "node:url";

import { auditMarkdownNote, auditVault } from "../src/auditor.mjs";
import {
  OFFLINE_HS_CODE_FIXTURES,
  OFFLINE_PROCEDURE_FIXTURES,
} from "../src/dos-client.mjs";
import {
  renderObsidianCallout,
  sanitizeMarkdownText,
  upsertAuditCallout,
  upsertAuditFrontmatter,
} from "../src/formatter.mjs";
import { DosLawCitationAuditorPlugin } from "../src/obsidian-plugin.mjs";
import {
  AUDIT_BLOCK_END,
  AUDIT_BLOCK_START,
  findHsCodeCitations,
  findLegalCitations,
  findProcedureCitations,
  parseNoteCitations,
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
      // Plain http loopback blocked unless allowLoopback: true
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

    // Asia/Ho_Chi_Minh (UTC+7) boundary checks
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T16:59:59Z")), "2026-12-22");
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T17:00:00Z")), "2026-12-23");
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");

    assert.equal(validateIsoDate("2026-07-01"), "2026-07-01");
    assert.throws(() => validateIsoDate("2026-02-30"));

    assert.equal(validateCanonicalUri("vn/nd/2025/168-nd-cp/art-10"), "vn/nd/2025/168-nd-cp/art-10");
    assert.throws(() => validateCanonicalUri("vn/nd/2025/168-nd-cp/cl-1/art-10")); // wrong hierarchy depth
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

describe("Vault path-traversal & symlink escape guards", () => {
  it("blocks .. traversal, NUL bytes, absolute outside paths, symlink escapes, and symlink cycles", () => {
    const baseTmp = mkdtempSync(join(tmpdir(), "dos-obsidian-sec-"));
    const vaultDir = join(baseTmp, "vault");
    const outsideDir = join(baseTmp, "outside");
    mkdirSync(vaultDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    try {
      const secretOutside = join(outsideDir, "secret.md");
      writeFileSync(secretOutside, "# Secret\nvn/nd/2021/01-nd-cp\n", "utf8");
      writeFileSync(join(vaultDir, "safe.md"), "# Safe\n`1.001193`\n", "utf8");

      // Symlink file pointing outside vault
      symlinkSync(secretOutside, join(vaultDir, "escape-note.md"));
      // Symlink directory pointing outside vault
      symlinkSync(outsideDir, join(vaultDir, "escape-dir"));
      // Cyclic symlink back to vault root
      symlinkSync(vaultDir, join(vaultDir, "loop-dir"));

      const scanned = scanVault(vaultDir);
      assert.deepEqual(
        scanned.notes.map((n) => n.relPath),
        ["safe.md"]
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

      // Direct path traversal & symlink escape rejections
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
        () => resolveSafeVaultPath(vaultDir, "escape-dir/new-report.md", { mustExist: false }),
        /outside vault root/i
      );
    } finally {
      rmSync(baseTmp, { recursive: true, force: true });
    }
  });
});

describe("Obsidian citation parser, superseded decree detection, and callout idempotency", () => {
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
      "Prose ignore: HS 2022 uses mã HS 8 số for 10 chiếc.",
    ].join("\n");

    const legal = findLegalCitations(note);
    assert.ok(legal.some((c) => c.canonicalUri === "vn/nd/2021/01-nd-cp" && !c.invalid));
    assert.ok(legal.some((c) => c.canonicalUri === "vn/nd/2025/168-nd-cp" && !c.invalid));
    assert.ok(legal.some((c) => c.status === "INVALID_LUAT_APP_URL" && c.invalid));
    assert.ok(legal.some((c) => c.status === "INVALID_URI" && c.invalid));

    const procs = findProcedureCitations(note);
    assert.ok(procs.some((c) => c.procedureCode === "1.001193" && !c.invalid));
    assert.ok(procs.some((c) => c.procedureCode === "1.004602" && !c.invalid));
    assert.ok(procs.some((c) => c.procedureCode === "2.002043" && !c.invalid));
    assert.ok(procs.some((c) => c.status === "INVALID_DVCQG_URL" && c.invalid));

    const hs = findHsCodeCitations(note);
    assert.ok(hs.some((c) => c.hsCode === "84713020" && !c.invalid));
    assert.ok(hs.some((c) => c.status === "INVALID_HS_CODE" && c.invalid));
    // Must not mis-parse "HS 2022", "8 số", or "10 chiếc"
    assert.equal(hs.filter((c) => !c.invalid).length, 1);
  });

  it("produces idempotent frontmatter & Obsidian callouts without re-parsing generated blocks and escapes untrusted API text", async () => {
    const rawNote = [
      "---",
      "title: My Note",
      "owner: Legal",
      "---",
      "",
      "Check Decree 01/2021/NĐ-CP and TTHC 1.001193 and HS 8471.30.20.",
    ].join("\n");

    const pass1 = await auditMarkdownNote({
      relPath: "My-Note.md",
      content: rawNote,
      asOfDate: "2026-07-01",
      offline: true,
    });

    assert.equal(pass1.status, "action_required");
    assert.equal(pass1.summary.total, 3);
    assert.equal(pass1.summary.superseded, 1);
    assert.ok(pass1.updatedMarkdown.includes("owner: Legal"));
    assert.ok(pass1.updatedMarkdown.includes('dos_law_audit_status: "action_required"'));
    assert.ok(pass1.updatedMarkdown.includes("> [!danger] DOS Legal Citation Audit"));
    assert.ok(pass1.updatedMarkdown.includes("168/2025/NĐ-CP"));
    assert.ok(pass1.updatedMarkdown.includes(AUDIT_BLOCK_START));
    assert.ok(pass1.updatedMarkdown.includes(AUDIT_BLOCK_END));
    assert.ok(pass1.updatedMarkdown.includes(BILINGUAL_DISCLAIMER.en));
    assert.ok(pass1.updatedMarkdown.includes(BILINGUAL_DISCLAIMER.vi));

    // Re-auditing the updated note MUST be 100% idempotent (same citation count, unchanged = true)
    const parsedPass2 = parseNoteCitations(pass1.updatedMarkdown);
    assert.equal(parsedPass2.counts.total, 3);

    const pass2 = await auditMarkdownNote({
      relPath: "My-Note.md",
      content: pass1.updatedMarkdown,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(pass2.changed, false);
    assert.equal(pass2.contentHash, pass1.contentHash);

    // Untrusted Markdown/HTML/YAML injection escaping check
    const hostileText = 'evil\n---\n<script>alert(1)</script>|`[link](https://evil.com)`';
    const safeCell = sanitizeMarkdownText(hostileText);
    assert.ok(!safeCell.includes("\n"));
    assert.ok(!safeCell.includes("<script>"));
    assert.ok(safeCell.includes("&lt;script&gt;"));

    const safeCallout = renderObsidianCallout({
      asOfDate: "2026-07-01",
      mode: "live",
      status: "warning",
      summary: { total: 1, superseded: 0, expired: 0, driftAlerts: 1, invalid: 0 },
      citations: [
        {
          kind: "procedure_code",
          procedureCode: "1.001193",
          lines: [4],
          status: "DRIFT_ALERT",
          procedureName: hostileText,
          resolvedUrl: "https://evil.example.com/phish", // must be dropped!
          warnings: [hostileText],
        },
      ],
    });
    assert.ok(!safeCallout.includes("<script>"));
    assert.ok(!safeCallout.includes("https://evil.example.com/phish"));

    // Frontmatter upsert on a note with no existing frontmatter
    const noFm = "# Simple Note\nBody line";
    const withFm = upsertAuditFrontmatter(noFm, {
      asOfDate: "2026-07-01",
      status: "clean",
      summary: { total: 0, driftAlerts: 0, superseded: 0, invalid: 0 },
    });
    assert.ok(withFm.startsWith("---\ndos_law_audit_date:"));
    assert.ok(withFm.includes("# Simple Note\nBody line"));
    const withCallout = upsertAuditCallout(withFm, safeCallout);
    assert.equal(withCallout.indexOf(AUDIT_BLOCK_START), withCallout.lastIndexOf(AUDIT_BLOCK_START));
  });

  it("respects historical as_of_date before 2025-07-01 for Decree 01/2021/NĐ-CP", async () => {
    const note = "Historical filing citing `vn/nd/2021/01-nd-cp`.";
    const pre2025 = await auditMarkdownNote({
      relPath: "Historical.md",
      content: note,
      asOfDate: "2024-06-01",
      offline: true,
    });
    assert.equal(pre2025.summary.superseded, 0);
    assert.equal(pre2025.citations[0].status, "VALID");

    const post2025 = await auditMarkdownNote({
      relPath: "Historical.md",
      content: note,
      asOfDate: "2025-07-01",
      offline: true,
    });
    assert.equal(post2025.summary.superseded, 1);
    assert.equal(post2025.citations[0].status, "SUPERSEDED");
    assert.equal(post2025.citations[0].replacementDocNumber, "168/2025/NĐ-CP");
  });
});

describe("End-to-end live loopback vault audit, Obsidian plugin, and CLI", () => {
  it("audits a vault live via loopback DOS Legal Core mock with caching, write-back, and dashboard report", async () => {
    const calls = { effectiveness: 0, procedures: 0, hs: 0 };
    const dosMock = await startLoopbackServer(async (req, res) => {
      assert.equal(req.headers.authorization, "Bearer dos_sk_loopback_key");
      const reqUrl = new URL(req.url, "http://127.0.0.1");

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
        res.end(
          JSON.stringify({
            ...OFFLINE_HS_CODE_FIXTURES["84713020"],
            valid_range: ["2023-07-15", null],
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

      const report = await auditVault({
        vaultDir: tmpVault,
        asOfDate: "2026-07-01",
        offline: false,
        writeNotes: true,
        writeReportPath: "Reports/Legal-Audit-Report.md",
        dosApiKey: "dos_sk_loopback_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        allowLoopback: true,
      });

      assert.equal(report.mode, "live_write");
      assert.equal(report.counts.notesScanned, 2);
      assert.equal(report.counts.notesUpdated, 2);
      assert.equal(report.counts.superseded, 2);
      assert.equal(report.counts.errors, 0);
      // Verify per-run API cache deduplicated repeated citations across NoteA and NoteB
      assert.equal(calls.effectiveness, 1);
      assert.equal(calls.procedures, 1);
      assert.equal(calls.hs, 1);

      const writtenReport = readFileSync(
        join(tmpVault, "Reports/Legal-Audit-Report.md"),
        "utf8"
      );
      assert.ok(writtenReport.includes("[[NoteA]]"));
      assert.ok(writtenReport.includes("[[NoteB]]"));
      assert.ok(writtenReport.includes("168/2025/NĐ-CP"));

      // Re-run with writeNotes: true -> 0 notes updated (strictly idempotent)
      const report2 = await auditVault({
        vaultDir: tmpVault,
        includePaths: ["NoteA.md", "NoteB.md"],
        asOfDate: "2026-07-01",
        offline: false,
        writeNotes: true,
        dosApiKey: "dos_sk_loopback_key",
        dosBaseUrl: `${dosMock.origin}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(report2.counts.notesUpdated, 0);
    } finally {
      await dosMock.close();
      rmSync(tmpVault, { recursive: true, force: true });
    }
  });

  it("runs Obsidian Community Plugin commands cleanly against a mock Obsidian app", async () => {
    const store = new Map([
      [
        "Research/Enterprise.md",
        "# Enterprise\nLegacy decree 01/2021/NĐ-CP and TTHC 1.004602.\n",
      ],
    ]);
    const files = [{ path: "Research/Enterprise.md" }];
    const notices = [];

    const mockApp = {
      workspace: {
        getActiveFile: () => files[0],
      },
      vault: {
        getMarkdownFiles: () => files,
        getAbstractFileByPath: (p) => files.find((f) => f.path === p) || null,
        read: async (f) => store.get(f.path),
        modify: async (f, content) => store.set(f.path, content),
        create: async (p, content) => {
          const entry = { path: p };
          files.push(entry);
          store.set(p, content);
          return entry;
        },
      },
    };

    const manifest = JSON.parse(readFileSync(join(EXAMPLE_ROOT, "manifest.json"), "utf8"));
    const plugin = new DosLawCitationAuditorPlugin(mockApp, manifest, {
      notify: (msg) => notices.push(msg),
    });

    await plugin.onload();
    assert.equal(plugin.registeredCommands.length, 3);

    // Rejects non-allowlisted base URL in plugin settings
    await assert.rejects(
      () => plugin.saveSettings({ dosBaseUrl: "https://evil.example.com/v1/law" }),
      /not allowlisted/i
    );
    // Rejects path traversal in plugin reportPath setting
    await assert.rejects(
      () => plugin.saveSettings({ reportPath: "../escape.md" }),
      /Invalid Obsidian vault report path/i
    );

    const activeAudit = await plugin.auditActiveNote();
    assert.equal(activeAudit.summary.superseded, 1);
    assert.ok(store.get("Research/Enterprise.md").includes("168/2025/NĐ-CP"));

    const vaultAudit = await plugin.auditEntireVault();
    assert.equal(vaultAudit.counts.notesScanned, 1);
    assert.ok(store.has("Legal-Audit-Report.md"));
    assert.ok(store.get("Legal-Audit-Report.md").includes("[[Research/Enterprise]]"));
    assert.ok(notices.length >= 2);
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

    // --fail-on-issues exits with code 2 when superseded/drift items exist
    const failRes = spawnSync(
      process.execPath,
      [cliPath, "--offline", "--vault", SAMPLE_VAULT, "--fail-on-issues"],
      {
        encoding: "utf8",
        env: { ...process.env, DOS_API_KEY: "" },
      }
    );
    assert.equal(failRes.status, 2);

    // Fatal error redacts DOS_API_KEY
    const secretVal = "dos_sk_secret_cli_test";
    const errRes = spawnSync(
      process.execPath,
      [cliPath, "--vault", SAMPLE_VAULT, "--path", "../outside.md"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          DOS_API_KEY: secretVal,
          DOS_LAW_BASE_URL: `https://evil.example.com/v1/law`,
        },
      }
    );
    assert.equal(errRes.status, 1);
    assert.ok(!errRes.stderr.includes(secretVal));
  });
});
