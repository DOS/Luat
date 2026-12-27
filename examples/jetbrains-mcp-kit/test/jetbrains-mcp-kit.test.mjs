import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  auditFile,
  auditText,
  formatJetBrainsOutput,
  parseCliArgs,
  validateBundledJetBrainsAssets,
} from "../src/audit-file.mjs";
import {
  DosLawClient,
  evaluateCitationOffline,
  OFFLINE_HS_CODE_FIXTURES,
  OFFLINE_LAW_FIXTURES,
  OFFLINE_PROCEDURE_FIXTURES,
} from "../src/dos-client.mjs";
import {
  CANONICAL_MCP_TOOLS,
  expandLiveTemplateDefaults,
  MCP_TOOL_GROUPS,
  validateJetBrainsExternalToolsXml,
  validateJetBrainsLiveTemplatesXml,
  validateJetBrainsMcpConfig,
} from "../src/mcp-config.mjs";
import { parseFileCitations } from "../src/parser.mjs";
import {
  BILINGUAL_DISCLAIMER,
  fetchJsonStrict,
  formatVietnamIsoDate,
  isSsrfBlockedHost,
  redactSecrets,
  resolveSafeWorkspaceFile,
  sanitizeDvcqgUrl,
  sanitizeLuatAppUrl,
  sanitizePrecedentUrl,
  validateCanonicalUriSyntax,
  validateDosLawBaseUrl,
  validateDosMcpUrl,
  validateIsoDate,
} from "../src/security.mjs";

const KIT_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

function createTempDir(prefix = "dos-jetbrains-test-") {
  return mkdtempSync(join(tmpdir(), prefix));
}

async function withLoopbackServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/v1/law`;
  try {
    return await fn({ baseUrl, port });
  } finally {
    await new Promise((res) => server.close(res));
  }
}

describe("JetBrains MCP Kit — Security, URL allowlists, SSRF & redaction", () => {
  it("enforces strict DOS REST and MCP URL allowlists and rejects SSRF / off-origin URLs", () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateDosLawBaseUrl("https://beta-api.dos.ai/v1/law/"),
      "https://beta-api.dos.ai/v1/law"
    );
    assert.equal(validateDosMcpUrl("https://api.dos.ai/mcp/law"), "https://api.dos.ai/mcp/law");

    assert.throws(() => validateDosLawBaseUrl("https://legacy.dos.ai/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("http://api.dos.ai/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://api.dos.ai:8443/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://user:pass@api.dos.ai/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://api.dos.ai/v1/law?foo=1"));
    assert.throws(() => validateDosLawBaseUrl("https://api.dos.ai/v1/other"));
    assert.throws(() => validateDosLawBaseUrl("http://127.0.0.1:8080/v1/law"));
    assert.equal(
      validateDosLawBaseUrl("http://127.0.0.1:8080/v1/law", { allowLoopback: true }),
      "http://127.0.0.1:8080/v1/law"
    );

    assert.throws(() => validateDosMcpUrl("https://evil.example.com/mcp/law"));
    assert.throws(() => validateDosMcpUrl("https://api.dos.ai/v1/law"));

    // Portal allowlists
    assert.equal(
      sanitizeLuatAppUrl("https://luat.app/law/vn/nd/2025/168-nd-cp"),
      "https://luat.app/law/vn/nd/2025/168-nd-cp"
    );
    assert.equal(sanitizeLuatAppUrl("http://luat.app/law/vn/nd/2025/168-nd-cp"), null);
    assert.equal(sanitizeLuatAppUrl("https://luat.app.evil.example/law/vn/nd/2025/168-nd-cp"), null);

    assert.equal(
      sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"
    );
    assert.equal(sanitizeDvcqgUrl("http://dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgUrl("https://dichvucong.gov.vn.evil.example/p/home"), null);
    assert.equal(sanitizeDvcqgUrl("https://dichvucong.gov.vn:8443/p/home"), null);

    assert.equal(
      sanitizePrecedentUrl("https://anle.toaan.gov.vn/webcenter/portal/anle/home"),
      "https://anle.toaan.gov.vn/webcenter/portal/anle/home"
    );
    assert.equal(sanitizePrecedentUrl("https://evil.example.com/anle"), null);

    // SSRF host blocking
    for (const blocked of [
      "127.0.0.1",
      "10.0.0.1",
      "172.16.5.10",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "metadata.google.internal",
      "::1",
      "fc00::1",
      "fe80::1",
      "::ffff:169.254.169.254",
      "2130706433",
      "0x7f000001",
    ]) {
      assert.equal(isSsrfBlockedHost(blocked), true, `Expected SSRF host ${blocked} to be blocked`);
    }
    assert.equal(isSsrfBlockedHost("api.dos.ai"), false);
  });

  it("redacts secrets, formats Asia/Ho_Chi_Minh dates, validates ISO dates and Canonical URI grammar", () => {
    const raw =
      "Authorization: Bearer dos_sk_live_secret_token_9999 whsec_abcd1234 customKey=mySuperSecret123";
    const redacted = redactSecrets(raw, ["mySuperSecret123"]);
    assert.ok(!redacted.includes("dos_sk_live_secret_token_9999"));
    assert.ok(!redacted.includes("whsec_abcd1234"));
    assert.ok(!redacted.includes("mySuperSecret123"));
    assert.ok(redacted.includes("Bearer [REDACTED]"));

    // 2026-12-22T20:00:00Z is 2026-12-23T03:00:00+07:00 in Asia/Ho_Chi_Minh
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T10:00:00Z")), "2026-12-22");

    assert.equal(validateIsoDate("2026-07-01"), "2026-07-01");
    assert.throws(() => validateIsoDate("2026-02-30"));
    assert.throws(() => validateIsoDate("01-07-2026"));

    assert.equal(validateCanonicalUriSyntax("vn/nd/2025/168-nd-cp/art-10/cl-1"), null);
    assert.notEqual(validateCanonicalUriSyntax("vn/nd/2025/168-nd-cp/cl-1/art-10"), null);
    assert.notEqual(validateCanonicalUriSyntax("vn/invalidtype/2025/168-nd-cp"), null);
    assert.notEqual(validateCanonicalUriSyntax("us/nd/2025/168-nd-cp"), null);
  });

  it("blocks CLI path traversal, external absolute paths, symlink escapes, dangling symlinks, and oversized files", () => {
    const root = createTempDir("dos-jb-ws-");
    const outside = createTempDir("dos-jb-out-");
    try {
      const subDir = join(root, "docs");
      mkdirSync(subDir);
      const safeFile = join(subDir, "note.md");
      writeFileSync(safeFile, "vn/nd/2025/168-nd-cp\n", "utf8");

      const outsideFile = join(outside, "secret.txt");
      writeFileSync(outsideFile, "top secret\n", "utf8");

      const escapeLink = join(root, "escape.md");
      symlinkSync(outsideFile, escapeLink);

      const danglingLink = join(root, "dangling.md");
      symlinkSync(join(outside, "nonexistent.md"), danglingLink);

      const oversized = join(root, "big.md");
      writeFileSync(oversized, "a".repeat(2048), "utf8");

      // Valid relative and absolute paths inside workspace
      const resolvedRel = resolveSafeWorkspaceFile(root, "docs/note.md");
      assert.equal(resolvedRel.relPath, "docs/note.md");

      const resolvedAbs = resolveSafeWorkspaceFile(root, safeFile);
      assert.equal(resolvedAbs.relPath, "docs/note.md");

      // Blocked cases
      assert.throws(() => resolveSafeWorkspaceFile(root, "../secret.txt"), /Path traversal/);
      assert.throws(() => resolveSafeWorkspaceFile(root, "docs/../../secret.txt"), /Path traversal/);
      assert.throws(() => resolveSafeWorkspaceFile(root, outsideFile), /outside workspace root/);
      assert.throws(() => resolveSafeWorkspaceFile(root, "escape.md"), /Symlink escape/);
      assert.throws(() => resolveSafeWorkspaceFile(root, "dangling.md"), /Dangling symlink/);
      assert.throws(() => resolveSafeWorkspaceFile(root, "docs"), /not a regular file/);
      assert.throws(() => resolveSafeWorkspaceFile(root, "docs/note.md\0"), /control\/NUL/);
      assert.throws(
        () => resolveSafeWorkspaceFile(root, "big.md", { maxFileBytes: 1024 }),
        /exceeds maximum allowed size/
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe("JetBrains MCP Kit — Parser & Offline Audit (#545 parity)", () => {
  it("parses Canonical URIs, superseded decrees, DVCQG TTHC codes, and HS codes with accurate 1-based line:column", () => {
    const sample = [
      "Line 1: Decree 01/2021/NĐ-CP and vn/nd/2025/168-nd-cp",
      "Line 2: Bad URI vn/nd/2025/168-nd-cp/cl-1/art-2 and VBHN vn/vbhn/2024/01-vbhn-vpqh",
      "Line 3: Mã TTHC: 1.001193, 1.004602 and https://evil.dichvucong.gov.vn/p/home",
      "Line 4: HS Code: 8471.30.20 (skip HS 2022 and mã HS 8 chữ số and 10 chiếc)",
      "Line 5: Invalid luat link http://luat.app/law/vn/nd/2025/168-nd-cp",
    ].join("\n");

    const parsed = parseFileCitations(sample);
    const byKey = new Map(parsed.citations.map((c) => [c.key, c]));

    assert.ok(byKey.has("uri:vn/nd/2021/01-nd-cp"));
    assert.equal(byKey.get("uri:vn/nd/2021/01-nd-cp").line, 1);

    assert.ok(byKey.has("uri:vn/nd/2025/168-nd-cp"));
    assert.equal(byKey.get("uri:vn/nd/2025/168-nd-cp").line, 1);

    assert.equal(byKey.get("bad-uri:vn/nd/2025/168-nd-cp/cl-1/art-2")?.invalid, true);
    assert.equal(byKey.get("uri:vn/vbhn/2024/01-vbhn-vpqh")?.isConsolidatedVbhn, true);

    assert.ok(byKey.has("tthc:1.001193"));
    assert.equal(byKey.get("tthc:1.001193").line, 3);
    assert.ok(byKey.has("tthc:1.004602"));
    assert.equal(byKey.get("bad-dvcqg-url:https://evil.dichvucong.gov.vn/p/home")?.invalid, true);

    assert.ok(byKey.has("hs:84713020"));
    assert.equal(byKey.get("hs:84713020").line, 4);
    assert.ok(!byKey.has("hs:2022"), "HS 2022 edition year must not false-positive");
    assert.ok(!byKey.has("hs:10"), "10 chiếc quantity must not false-positive");
    assert.equal(byKey.get("bad-luat-url:http://luat.app/law/vn/nd/2025/168-nd-cp")?.invalid, true);
  });

  it("enforces #545 offline Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP and official DVCQG 1.001193/1.004602 parity", async () => {
    assert.equal(OFFLINE_LAW_FIXTURES["vn/nd/2021/01-nd-cp"].replaced_by_doc_number, "168/2025/NĐ-CP");
    assert.equal(OFFLINE_PROCEDURE_FIXTURES["1.001193"].name, "Đăng ký khai sinh");
    assert.equal(
      OFFLINE_PROCEDURE_FIXTURES["1.004602"].name,
      "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế"
    );
    assert.equal(OFFLINE_PROCEDURE_FIXTURES["2.002043"].has_drift_alert, true);
    assert.equal(OFFLINE_HS_CODE_FIXTURES["84713020"].best_fta_regime, "EVFTA");

    // Point-in-time evaluation of Decree 01/2021/NĐ-CP
    const uriItem = {
      key: "uri:vn/nd/2021/01-nd-cp",
      kind: "canonical_uri",
      canonicalUri: "vn/nd/2021/01-nd-cp",
      invalid: false,
      warnings: [],
    };
    const afterExpiry = evaluateCitationOffline(uriItem, "2026-07-01");
    assert.equal(afterExpiry.status, "SUPERSEDED");
    assert.equal(afterExpiry.superseded, true);
    assert.equal(afterExpiry.replacementDocNumber, "168/2025/NĐ-CP");

    const beforeExpiry = evaluateCitationOffline(uriItem, "2024-06-01");
    assert.equal(beforeExpiry.status, "VALID");
    assert.equal(beforeExpiry.superseded, false);

    const beforeStart = evaluateCitationOffline(uriItem, "2020-12-01");
    assert.equal(beforeStart.status, "NOT_YET_EFFECTIVE");

    // Full sample file audit
    const report = await auditFile({
      filePath: "samples/compliance-notes.md",
      workspaceDir: KIT_ROOT,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(report.mode, "offline_dry_run");
    assert.equal(report.status, "action_required");
    assert.ok(report.summary.superseded >= 1);
    assert.equal(report.summary.errors, 0);
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    const tsReport = await auditFile({
      filePath: "samples/invoice-validator.ts",
      workspaceDir: KIT_ROOT,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(tsReport.status, "clean");
    assert.ok(tsReport.citations.some((c) => c.canonicalUri === "vn/nd/2025/168-nd-cp"));
    assert.ok(tsReport.citations.some((c) => c.procedureCode === "1.001193"));
    assert.ok(tsReport.citations.some((c) => c.procedureCode === "1.004602"));
    assert.ok(tsReport.citations.some((c) => c.hsCode === "84713020"));

    const jbText = formatJetBrainsOutput(report);
    assert.match(jbText, /compliance-notes\.md:\d+:\d+\s+\[ERROR\]\s+\[SUPERSEDED\]/);
    assert.ok(jbText.includes("168/2025/NĐ-CP"));
  });

  it("ignores ordinary .vn URLs/hosts, tracks exact table HS cell columns, emits all duplicate occurrences, and redacts leaked secrets in reports", async () => {
    // 1. Ordinary .vn URLs and schemeless .vn hosts must not false-positive
    const dotVnText = [
      "Visit https://example.com.vn/news/2024/foo for news.",
      "Also https://example.vn/nd/2025/168-nd-cp is not a canonical URI.",
      "Schemeless host example.com.vn/news/2024/bar should be ignored.",
      "Sentence-final valid citation: vn/nd/2025/168-nd-cp.",
    ].join("\n");
    const dotVnParsed = parseFileCitations(dotVnText);
    assert.equal(dotVnParsed.citations.length, 1);
    assert.equal(dotVnParsed.citations[0].canonicalUri, "vn/nd/2025/168-nd-cp");
    assert.equal(dotVnParsed.citations[0].line, 4);

    // 2. Markdown table HS column offset skips identical digits in earlier cells
    const tableText = [
      "| SKU | Mã HS |",
      "| --- | --- |",
      "| SKU-84713020 | 84713020 |",
    ].join("\n");
    const tableParsed = parseFileCitations(tableText);
    assert.equal(tableParsed.citations.length, 1);
    const hsCitation = tableParsed.citations[0];
    assert.equal(hsCitation.hsCode, "84713020");
    assert.equal(hsCitation.line, 3);
    const row3 = "| SKU-84713020 | 84713020 |";
    const expectedCol = row3.lastIndexOf("84713020") + 1;
    assert.equal(hsCitation.column, expectedCol);

    // 3. Multiple occurrences of a superseded decree emit clickable lines for every occurrence
    const multiText = [
      "Line 1: Decree 01/2021/NĐ-CP",
      "Line 2: plain prose",
      "Line 3: vn/nd/2021/01-nd-cp",
      "Line 4: plain prose",
      "Line 5: 01/2021/NĐ-CP again",
    ].join("\n");
    const multiReport = await auditText({
      content: multiText,
      filePath: "multi.md",
      asOfDate: "2026-07-01",
      offline: true,
    });
    const multiOut = formatJetBrainsOutput(multiReport);
    assert.match(multiOut, /multi\.md:1:\d+\s+\[ERROR\]\s+\[SUPERSEDED\]/);
    assert.match(multiOut, /multi\.md:3:\d+\s+\[ERROR\]\s+\[SUPERSEDED\]/);
    assert.match(multiOut, /multi\.md:5:\d+\s+\[ERROR\]\s+\[SUPERSEDED\]/);

    // 4. Secret embedded inside an audited file URL is redacted from both report data and console output
    const leakToken = "dos_sk_mock_leaked_in_note_987654";
    const leakReport = await auditText({
      content: `Bad link: https://luat.app.evil.example/?k=${leakToken}`,
      filePath: "leak.md",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.ok(!JSON.stringify(leakReport).includes(leakToken));
    const leakOut = formatJetBrainsOutput(leakReport);
    assert.ok(!leakOut.includes(leakToken));
    assert.ok(leakOut.includes("dos_sk_[REDACTED]"));

    // 5. Blank --as-of "" (empty JetBrains $Prompt$) defaults cleanly to today in Asia/Ho_Chi_Minh
    const blankAsOfArgs = parseCliArgs(["--file", "doc.md", "--as-of", "", "--offline"]);
    assert.equal(blankAsOfArgs.asOfDate, null);

    // 6. Unknown sub-article of an amended decree stays unverified offline before 2026-07-01 cutover (never verified: true)
    const unknownAmendedSub = evaluateCitationOffline(
      {
        key: "uri:vn/nd/2020/123-nd-cp/art-999",
        kind: "canonical_uri",
        canonicalUri: "vn/nd/2020/123-nd-cp/art-999",
        invalid: false,
        warnings: [],
      },
      "2026-06-30"
    );
    assert.equal(unknownAmendedSub.status, "OFFLINE_SYNTAX_OK");
    assert.equal(unknownAmendedSub.verified, false);
    assert.equal(unknownAmendedSub.unverified, true);
    assert.equal(unknownAmendedSub.hasDriftAlert, true);
    assert.ok(unknownAmendedSub.warnings.some((w) => /amended/i.test(w)));
    assert.ok(unknownAmendedSub.warnings.some((w) => /not in offline fixtures/i.test(w)));

    // 7. Numeric decimal literals & bare `hs = 100` variables in source code never false-positive,
    // while unambiguous bare `// HS 8471.30.20` and Markdown bold/blockquote/HTML/slash TTHC forms ARE extracted cleanly
    const tsCode = [
      "const RATE = 1.012345;",
      "const FACTOR = 2.000123;",
      "const hs = 100;",
      "let hs2 = 10;",
      "// HS 8471.30.20",
      'const proc = { procedureCode: "1.001193", hsCode: "09012110" };',
    ].join("\n");
    const tsParsed = parseFileCitations(tsCode, { filePath: "pricing.ts" });
    assert.deepEqual(
      tsParsed.citations.filter((c) => c.kind === "procedure_code").map((c) => c.procedureCode),
      ["1.001193"]
    );
    assert.deepEqual(
      tsParsed.citations.filter((c) => c.kind === "hs_code").map((c) => c.hsCode).sort(),
      ["09012110", "84713020"]
    );

    const mdProseTthc = [
      "```ts",
      "const RATE = 1.012345;",
      "```",
      "| Thủ tục | Mã TTHC |",
      "| --- | --- |",
      "| Đăng ký công ty cổ phần | **2.002043** |",
      "> 1.001193 — Đăng ký khai sinh",
      "<td>1.004602</td>",
      "Danh sách: **1.001193** / 2.002043, (1.004602)",
    ].join("\n");
    const mdProseParsed = parseFileCitations(mdProseTthc, { filePath: "notes.md" });
    assert.deepEqual(
      mdProseParsed.citations.map((c) => c.procedureCode).sort(),
      ["1.001193", "1.004602", "2.002043"]
    );

    // 8. Interpolated, printf, and concatenated portal URLs & bare URI templates in source files are skipped
    // (off-origin templates still fail), while HTML tags (`</td>`, `<br>`, `</li>`) preserve real citations!
    const templateCode = [
      "const dvcqg = `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${code}`;",
      'const dvcqgConcat = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=" + code;',
      'const dvcqgPrintf = "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=%s";',
      "const luat = `https://luat.app/law/vn/nd/${year}/${slug}`;",
      'const luatConcat = "https://luat.app/law/vn/nd/" + slug;',
      'const luatPrintf = "https://luat.app/law/vn/nd/%s/%s";',
      "const bareUri = `vn/nd/2020/123-nd-cp/art-${article}`;",
      'const bareConcat = "vn/nd/2020/123-nd-cp/art-" + n;',
      'const barePrintf = "vn/nd/2020/123-nd-cp/art-%d";',
      "const badOrigin = `http://luat.app.evil.example/law/${slug}`;",
    ].join("\n");
    const templateParsed = parseFileCitations(templateCode, { filePath: "client.ts" });
    assert.equal(templateParsed.citations.length, 1);
    assert.equal(templateParsed.citations[0].status, "INVALID_LUAT_APP_URL");

    const htmlUrls = [
      "<td>https://luat.app/law/vn/nd/2021/01-nd-cp</td>",
      "| Ref | https://luat.app/law/vn/nd/2025/168-nd-cp<br>note |",
      "<li>https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043</li>",
      "https://example.com<br>vn/nd/2020/123-nd-cp/art-10",
    ].join("\n");
    const htmlParsed = parseFileCitations(htmlUrls, { filePath: "table.md" });
    const htmlKeys = htmlParsed.citations.map((c) => c.key).sort();
    assert.deepEqual(htmlKeys, [
      "tthc:2.002043",
      "uri:vn/nd/2020/123-nd-cp/art-10",
      "uri:vn/nd/2021/01-nd-cp",
      "uri:vn/nd/2025/168-nd-cp",
    ]);

    // 9. Typed variable declarations & multi-character operators across Kotlin, TypeScript, Python, Go, and PHP
    const kotlinParsed = parseFileCitations('val hsCode: String = "8471.30.20"', {
      filePath: "Tariff.kt",
    });
    assert.deepEqual(
      kotlinParsed.citations.map((c) => c.hsCode),
      ["84713020"]
    );
    const tsTypedParsed = parseFileCitations(
      'const procedureCode: string = "2.002043"; if (procedureCode === "1.001193") {}',
      { filePath: "filing.ts" }
    );
    assert.deepEqual(
      tsTypedParsed.citations.map((c) => c.procedureCode).sort(),
      ["1.001193", "2.002043"]
    );
    const pyTypedParsed = parseFileCitations('hs_code: str = "09012110"', {
      filePath: "customs.py",
    });
    assert.deepEqual(
      pyTypedParsed.citations.map((c) => c.hsCode),
      ["09012110"]
    );
    const goParsed = parseFileCitations(
      'hsCode := "85171300"\nprocedureCode := "1.004602"\nvar hsCode2 string = "84713020"\nconst procedureCode string = "2.002043"',
      { filePath: "tariff.go" }
    );
    assert.deepEqual(
      goParsed.citations.map((c) => c.hsCode || c.procedureCode).sort(),
      ["1.004602", "2.002043", "85171300"]
    );
    const goTypedHs = parseFileCitations('var hsCode string = "84713020"', { filePath: "hs.go" });
    assert.deepEqual(
      goTypedHs.citations.map((c) => c.hsCode),
      ["84713020"]
    );
    const rustParsed = parseFileCitations(
      'let hs_code: &str = "84713020";\nlet procedure_code: &\'static str = "1.001193";',
      { filePath: "tariff.rs" }
    );
    assert.deepEqual(
      rustParsed.citations.map((c) => c.hsCode || c.procedureCode).sort(),
      ["1.001193", "84713020"]
    );
    const phpParsed = parseFileCitations("['hs_code' => '84713020', 'procedure_code' => '1.001193']", {
      filePath: "customs.php",
    });
    assert.deepEqual(
      phpParsed.citations.map((c) => c.hsCode || c.procedureCode).sort(),
      ["1.001193", "84713020"]
    );

    // Percent-encoded portal query strings (`%20doanh`) are NOT printf templates and remain audited
    const encodedUrls = [
      "https://luat.app/law/vn/nd/2021/01-nd-cp?q=thanh%20doanh",
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043&ten=thanh%20doanh",
    ].join("\n");
    const encodedParsed = parseFileCitations(encodedUrls, { filePath: "links.md" });
    assert.deepEqual(
      encodedParsed.citations.map((c) => c.key).sort(),
      ["tthc:2.002043", "uri:vn/nd/2021/01-nd-cp"]
    );

    // Compact slash-separated TTHC list & spaced slash / or / hoặc continuations in source files
    const slashProcParsed = parseFileCitations("Mã TTHC: 1.001193/2.002043", {
      filePath: "checklist.md",
    });
    assert.deepEqual(
      slashProcParsed.citations.map((c) => c.procedureCode).sort(),
      ["1.001193", "2.002043"]
    );
    const tsProcCont = parseFileCitations("// Mã TTHC: 1.001193 / 2.002043 or 1.004602", {
      filePath: "service.ts",
    });
    assert.deepEqual(
      tsProcCont.citations.map((c) => c.procedureCode).sort(),
      ["1.001193", "1.004602", "2.002043"]
    );

    // Compact HS list advances each part's 1-based column accurately
    const hsListLine = "Mã HS: 8471.30.20/8517.13.00";
    const hsListParsed = parseFileCitations(hsListLine, { filePath: "tariff.md" });
    const hsFirst = hsListParsed.citations.find((c) => c.hsCode === "84713020");
    const hsSecond = hsListParsed.citations.find((c) => c.hsCode === "85171300");
    assert.equal(hsFirst?.column, hsListLine.indexOf("8471.30.20") + 1);
    assert.equal(hsSecond?.column, hsListLine.indexOf("8517.13.00") + 1);

    // 10. Schemeless luat.app links are audited, while unrelated `*luat.app` domains are ignored
    const schemelessParsed = parseFileCitations(
      "Check luat.app/law/vn/nd/2021/01-nd-cp and ignore https://baoluat.app/news",
      { filePath: "links.md" }
    );
    assert.deepEqual(
      schemelessParsed.citations.map((c) => c.key),
      ["uri:vn/nd/2021/01-nd-cp"]
    );

    // 10. Uppercase Canonical URI slugs are captured and flagged as INVALID_URI (never silently skipped)
    const upperUriParsed = parseFileCitations("Bad slug: vn/nd/2021/01-ND-CP");
    assert.equal(upperUriParsed.citations.length, 1);
    assert.equal(upperUriParsed.citations[0].status, "INVALID_URI");
    assert.equal(upperUriParsed.citations[0].invalid, true);

    // 11. Console summary prints expired and amended counts explicitly (2026-06-30 amended vs 2026-07-01 superseded by 254/2026)
    const amendedSummaryOut = formatJetBrainsOutput(
      await auditText({
        content: "vn/nd/2020/123-nd-cp/art-10",
        filePath: "amended.md",
        asOfDate: "2026-06-30",
        offline: true,
      })
    );
    assert.match(amendedSummaryOut, /expired=0 amended=1/);

    const superseded123SummaryOut = formatJetBrainsOutput(
      await auditText({
        content: "vn/nd/2020/123-nd-cp/art-10",
        filePath: "superseded.md",
        asOfDate: "2026-07-01",
        offline: true,
      })
    );
    assert.match(superseded123SummaryOut, /superseded=1 expired=0 amended=0/);
  });

  it("enforces 2026-06-30 vs 2026-07-01 Decree 123/2020 & 70/2025 -> 254/2026/NĐ-CP cutover boundary", () => {
    const preCutover123 = evaluateCitationOffline(
      { key: "uri:vn/nd/2020/123-nd-cp", kind: "canonical_uri", canonicalUri: "vn/nd/2020/123-nd-cp", invalid: false, warnings: [] },
      "2026-06-30"
    );
    assert.equal(preCutover123.status, "AMENDED");
    assert.equal(preCutover123.effectivenessStatus, "amended");
    assert.equal(preCutover123.superseded, false);
    assert.equal(preCutover123.verified, true);

    const postCutover123 = evaluateCitationOffline(
      { key: "uri:vn/nd/2020/123-nd-cp", kind: "canonical_uri", canonicalUri: "vn/nd/2020/123-nd-cp", invalid: false, warnings: [] },
      "2026-07-01"
    );
    assert.equal(postCutover123.status, "SUPERSEDED");
    assert.equal(postCutover123.effectivenessStatus, "expired");
    assert.equal(postCutover123.superseded, true);
    assert.equal(postCutover123.replacementDocNumber, "254/2026/NĐ-CP");
    assert.equal(postCutover123.replacementUri, "vn/nd/2026/254-nd-cp");
    assert.ok(postCutover123.warnings.some((w) => /Art\. 44\(2\)/.test(w) && /2026-12-31/.test(w)));

    const preCutover70 = evaluateCitationOffline(
      { key: "uri:vn/nd/2025/70-nd-cp", kind: "canonical_uri", canonicalUri: "vn/nd/2025/70-nd-cp", invalid: false, warnings: [] },
      "2026-06-30"
    );
    assert.equal(preCutover70.status, "VALID");
    assert.equal(preCutover70.effectivenessStatus, "effective");
    assert.equal(preCutover70.superseded, false);

    const postCutover70 = evaluateCitationOffline(
      { key: "uri:vn/nd/2025/70-nd-cp", kind: "canonical_uri", canonicalUri: "vn/nd/2025/70-nd-cp", invalid: false, warnings: [] },
      "2026-07-01"
    );
    assert.equal(postCutover70.status, "SUPERSEDED");
    assert.equal(postCutover70.effectivenessStatus, "expired");
    assert.equal(postCutover70.superseded, true);
    assert.equal(postCutover70.replacementDocNumber, "254/2026/NĐ-CP");
    assert.equal(postCutover70.replacementUri, "vn/nd/2026/254-nd-cp");

    const preCutover254 = evaluateCitationOffline(
      { key: "uri:vn/nd/2026/254-nd-cp", kind: "canonical_uri", canonicalUri: "vn/nd/2026/254-nd-cp", invalid: false, warnings: [] },
      "2026-06-30"
    );
    assert.equal(preCutover254.status, "NOT_YET_EFFECTIVE");
    assert.equal(preCutover254.effectivenessStatus, "not_yet_effective");

    const postCutover254 = evaluateCitationOffline(
      { key: "uri:vn/nd/2026/254-nd-cp", kind: "canonical_uri", canonicalUri: "vn/nd/2026/254-nd-cp", invalid: false, warnings: [] },
      "2026-07-01"
    );
    assert.equal(postCutover254.status, "VALID");
    assert.equal(postCutover254.effectivenessStatus, "effective");
  });
});

describe("JetBrains MCP Kit — Live Loopback HTTP & Redirect/Redaction Guards", () => {
  it("verifies Canonical URI, DVCQG procedure, and HS code against a loopback server and blocks off-origin procedure URLs", async () => {
    const requests = [];
    await withLoopbackServer(
      (req, res) => {
        requests.push({ method: req.method, url: req.url, auth: req.headers.authorization });
        let body = "";
        req.on("data", (chunk) => {
          body += chunk;
        });
        req.on("end", () => {
          if (req.method === "POST" && req.url === "/v1/law/effectiveness") {
            const payload = JSON.parse(body);
            if (payload.doc_uri_or_node_uri === "vn/nd/2021/01-nd-cp") {
              res.writeHead(200, { "Content-Type": "application/json" });
              res.end(
                JSON.stringify({
                  effectiveness_status: "expired",
                  valid_range: ["2021-01-04", "2025-07-01"],
                  modifying_edges: [
                    {
                      relation_type: "replaces",
                      source_node_uri: "vn/nd/2025/168-nd-cp",
                      effective_from: "2025-07-01",
                    },
                  ],
                })
              );
              return;
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                effectiveness_status: "effective",
                valid_range: ["2025-07-01", null],
                modifying_edges: [
                  {
                    relation_type: "amends",
                    source_node_uri: "vn/nd/2027/01-nd-cp",
                    effective_from: "2027-01-01",
                  },
                ],
              })
            );
            return;
          }

          if (req.method === "GET" && req.url.startsWith("/v1/law/procedures/1.001193")) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                procedure_code: "1.001193",
                name: "Đăng ký khai sinh",
                state: "PUBLISHED",
                source_url:
                  "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
                has_drift_alert: false,
                legal_bases: [],
              })
            );
            return;
          }

          if (req.method === "GET" && req.url.startsWith("/v1/law/procedures/1.004602")) {
            // Return spoofed off-origin URL to confirm client rejects it fail-closed.
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                procedure_code: "1.004602",
                name: "Spoofed Portal",
                state: "PUBLISHED",
                source_url: "https://evil.example.com/p/home",
                has_drift_alert: false,
                legal_bases: [],
              })
            );
            return;
          }

          if (req.method === "GET" && req.url.startsWith("/v1/law/hs-codes/84713020")) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                code: "84713020",
                code_formatted: "8471.30.20",
                description_vi: "Máy tính xách tay",
                valid_range: ["2023-07-15", null],
                mfn_rate_pct: 0,
                best_fta_regime: "EVFTA",
                best_fta_rate_pct: 0,
                source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
              })
            );
            return;
          }

          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Not found" } }));
        });
      },
      async ({ baseUrl }) => {
        const client = new DosLawClient({
          apiKey: "dos_sk_loopback_test_token_1234",
          baseUrl,
          allowLoopback: true,
        });

        const report = await auditText({
          content: [
            "vn/nd/2021/01-nd-cp",
            "vn/nd/2025/168-nd-cp",
            "Mã TTHC: 1.001193, 1.004602",
            "HS Code: 8471.30.20",
          ].join("\n"),
          filePath: "live-sample.md",
          asOfDate: "2026-07-01",
          offline: false,
          dosClient: client,
          secretsToRedact: ["dos_sk_loopback_test_token_1234"],
        });

        assert.equal(report.mode, "live");
        assert.equal(report.summary.errors, 0);
        const byKey = new Map(report.citations.map((c) => [c.key, c]));
        assert.equal(byKey.get("uri:vn/nd/2021/01-nd-cp").status, "SUPERSEDED");
        assert.equal(byKey.get("uri:vn/nd/2025/168-nd-cp").status, "VALID");
        assert.equal(
          byKey.get("uri:vn/nd/2025/168-nd-cp").hasDriftAlert,
          false,
          "Future-dated modifying_edges after as_of_date must not raise hasDriftAlert"
        );
        assert.ok(
          byKey
            .get("uri:vn/nd/2025/168-nd-cp")
            .warnings.some((w) => /Upcoming modifying edges/.test(w))
        );
        assert.equal(byKey.get("tthc:1.001193").status, "VALID");
        assert.equal(byKey.get("tthc:1.004602").status, "INVALID_DVCQG_URL");
        assert.equal(byKey.get("tthc:1.004602").invalid, true);
        assert.equal(byKey.get("hs:84713020").status, "VALID");
        assert.ok(byKey.get("hs:84713020").tariffSummary.includes("EVFTA"));
        assert.ok(requests.every((r) => r.auth === "Bearer dos_sk_loopback_test_token_1234"));
      }
    );
  });

  it("blocks HTTP 302 redirects fail-closed, rejects oversized responses, and redacts API keys on error", async () => {
    await withLoopbackServer(
      (req, res) => {
        if (req.url === "/v1/law/redirect") {
          res.writeHead(302, { Location: "https://evil.example.com/steal" });
          res.end();
          return;
        }
        if (req.url === "/v1/law/huge") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ blob: "x".repeat(4096) }));
          return;
        }
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: { message: "Rejected Bearer dos_sk_loopback_secret_987654" },
          })
        );
      },
      async ({ baseUrl }) => {
        await assert.rejects(
          () =>
            fetchJsonStrict(`${baseUrl}/redirect`, {
              allowLoopback: true,
              expectedOrigin: new URL(baseUrl).origin,
            }),
          /unexpected redirect \(302\)/
        );

        await assert.rejects(
          () =>
            fetchJsonStrict(`${baseUrl}/huge`, {
              allowLoopback: true,
              expectedOrigin: new URL(baseUrl).origin,
              maxResponseBytes: 512,
            }),
          /exceeded maximum allowed size/
        );

        const client = new DosLawClient({
          apiKey: "dos_sk_loopback_secret_987654",
          baseUrl,
          allowLoopback: true,
        });
        const report = await auditText({
          content: "vn/nd/2025/168-nd-cp",
          filePath: "auth-fail.md",
          asOfDate: "2026-07-01",
          offline: false,
          dosClient: client,
          secretsToRedact: ["dos_sk_loopback_secret_987654"],
        });
        assert.equal(report.summary.errors, 1);
        assert.ok(!report.errors[0].message.includes("dos_sk_loopback_secret_987654"));
        assert.ok(report.errors[0].message.includes("[REDACTED]"));
      }
    );
  });
});

describe("JetBrains MCP Kit — Bundled Configs, XML & CLI Subprocess", () => {
  it("validates bundled MCP JSON, 22 canonical tools, External Tools XML, and Live Templates XML", () => {
    assert.equal(CANONICAL_MCP_TOOLS.length, 26);
    const groupedTools = MCP_TOOL_GROUPS.flatMap((g) => g.tools);
    assert.deepEqual(groupedTools, CANONICAL_MCP_TOOLS);

    const assetsCheck = validateBundledJetBrainsAssets(KIT_ROOT);
    assert.equal(assetsCheck.valid, true, assetsCheck.errors.join("; "));
    assert.equal(assetsCheck.mcpToolCount, 26);

    // Expand every Live Template default and assert canonical URI parity with specs/canonical-uri.md
    const templatesXml = readFileSync(
      join(KIT_ROOT, "jetbrains", "live-templates", "DOS_Law_Vietnamese_ELI.xml"),
      "utf8"
    );
    const expanded = expandLiveTemplateDefaults(templatesXml);
    assert.equal(expanded.vnlaw, "vn/luat/2020/59-2020-qh14");
    assert.equal(expanded.vnbl, "vn/bl/2019/45-2019-qh14/art-20");
    assert.equal(expanded.vnnd, "vn/nd/2025/168-nd-cp");
    assert.equal(expanded.vnndart, "vn/nd/2020/123-nd-cp/art-10");
    assert.equal(expanded.vnndcl, "vn/nd/2020/123-nd-cp/art-10/cl-1");
    assert.equal(expanded.vntt, "vn/tt/2021/78-2021-tt-btc");
    assert.equal(expanded.vnqd, "vn/qd/2025/15-2025-qd-ubnd");
    assert.equal(expanded.vnnq, "vn/nq/2025/198-2025-qh15");
    assert.equal(expanded.vnvbhn, "vn/vbhn/2026/03-vbhn-btc");
    assert.equal(expanded.vnluaturl, "https://luat.app/law/vn/nd/2025/168-nd-cp");

    // Negative validator checks
    const badMcp = validateJetBrainsMcpConfig({
      mcpServers: {
        "dos-law": {
          url: "https://legacy.dos.ai/mcp/law",
          headers: {
            Authorization: "Bearer dos_sk_mock_hardcoded_key_1234",
          },
        },
      },
    });
    assert.equal(badMcp.valid, false);
    assert.ok(badMcp.errors.length >= 4);
    assert.ok(badMcp.errors.some((e) => /hardcoded dos_sk_ API key/.test(e)));

    const badToolsXml = validateJetBrainsExternalToolsXml("<toolSet></toolSet>");
    assert.equal(badToolsXml.valid, false);

    const badTemplatesXml = validateJetBrainsLiveTemplatesXml("<templateSet></templateSet>");
    assert.equal(badTemplatesXml.valid, false);
  });

  it("executes CLI subprocess cleanly across --check-config, --offline, --json, --fail-on-issues, and path-traversal block", () => {
    const parsed = parseCliArgs([
      "--workspace",
      "/tmp/ws",
      "--file",
      "doc.md",
      "--as-of",
      "2026-07-01",
      "--offline",
      "--fail-on-issues",
      "--json",
    ]);
    assert.equal(parsed.format, "json");
    assert.equal(parsed.offline, true);
    assert.equal(parsed.failOnIssues, true);

    const cfgRes = spawnSync(process.execPath, ["src/audit-file.mjs", "--check-config"], {
      cwd: KIT_ROOT,
      encoding: "utf8",
    });
    assert.equal(cfgRes.status, 0, cfgRes.stderr);
    assert.match(cfgRes.stdout, /26 canonical MCP tools/);

    const jsonRes = spawnSync(
      process.execPath,
      [
        "src/audit-file.mjs",
        "--offline",
        "--file",
        "samples/compliance-notes.md",
        "--as-of",
        "2026-07-01",
        "--json",
      ],
      { cwd: KIT_ROOT, encoding: "utf8" }
    );
    assert.equal(jsonRes.status, 0, jsonRes.stderr);
    const jsonReport = JSON.parse(jsonRes.stdout);
    assert.equal(jsonReport.status, "action_required");
    assert.ok(jsonReport.summary.superseded >= 1);

    const failRes = spawnSync(
      process.execPath,
      [
        "src/audit-file.mjs",
        "--offline",
        "--file",
        "samples/compliance-notes.md",
        "--as-of",
        "2026-07-01",
        "--fail-on-issues",
      ],
      { cwd: KIT_ROOT, encoding: "utf8" }
    );
    assert.equal(failRes.status, 2);
    assert.match(failRes.stdout, /\[SUPERSEDED\]/);
    assert.match(failRes.stdout, /Not legal advice/);
    assert.match(failRes.stdout, /Không phải tư vấn pháp lý/);

    const cleanRes = spawnSync(
      process.execPath,
      [
        "src/audit-file.mjs",
        "--offline",
        "--file",
        "samples/invoice-validator.ts",
        "--as-of",
        "2026-07-01",
        "--fail-on-issues",
      ],
      { cwd: KIT_ROOT, encoding: "utf8" }
    );
    assert.equal(cleanRes.status, 0, cleanRes.stderr);

    const traversalRes = spawnSync(
      process.execPath,
      ["src/audit-file.mjs", "--offline", "--file", "../../etc/passwd"],
      { cwd: KIT_ROOT, encoding: "utf8" }
    );
    assert.equal(traversalRes.status, 1);
    assert.match(traversalRes.stderr, /Path traversal blocked/);

    // Ensure non-UTF-8 binary files fail closed cleanly
    const tmp = createTempDir("dos-jb-bin-");
    try {
      const binFile = join(tmp, "invalid.bin");
      writeFileSync(binFile, Buffer.from([0xff, 0xfe, 0x00, 0x80]));
      const binRes = spawnSync(
        process.execPath,
        [
          join(KIT_ROOT, "src", "audit-file.mjs"),
          "--offline",
          "--workspace",
          tmp,
          "--file",
          "invalid.bin",
        ],
        { cwd: tmp, encoding: "utf8" }
      );
      assert.equal(binRes.status, 1);
      assert.match(binRes.stderr, /not valid UTF-8/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
