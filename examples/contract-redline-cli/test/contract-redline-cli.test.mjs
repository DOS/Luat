import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

import { auditContract, runCli } from "../src/cli.mjs";
import {
  computeCrc32,
  DocxSecurityError,
  parseDocxBuffer,
  readContractFile,
} from "../src/docx-reader.mjs";
import { DosLawClient, verifyCitationOffline } from "../src/dos-client.mjs";
import {
  evaluatePlaybook,
  extractLegalCitations,
  loadPlaybook,
} from "../src/playbook-engine.mjs";
import {
  buildSarifReport,
  formatJsonReport,
  formatMarkdownReport,
  SARIF_SCHEMA_URL,
} from "../src/reporter.mjs";
import {
  formatVietnamIsoDate,
  isSsrfBlockedHost,
  redactObjectDeep,
  redactSecrets,
  resolveSafeWorkspacePath,
  validateDosLawBaseUrl,
} from "../src/security.mjs";

const STARTER_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CLI_PATH = join(STARTER_DIR, "src", "cli.mjs");

/**
 * Pure-JS minimal ZIP builder (zero deps) for generating valid `.docx` files and
 * crafting adversarial ZIP/zip-bomb/traversal/encrypted/spoofed-header test fixtures.
 */
function buildZipBuffer(entries) {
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
      entry.rawCompressedData ??
      (method === 8 ? deflateRawSync(rawData) : rawData);
    const crc = entry.crc32 ?? computeCrc32(rawData);
    const declaredCompressedSize = entry.declaredCompressedSize ?? compressedData.length;
    const declaredUncompressedSize = entry.declaredUncompressedSize ?? rawData.length;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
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
    cdh.writeUInt32LE(0x02014b50, 0);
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
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length >>> 0, 12);
  eocd.writeUInt32LE(offset >>> 0, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function escapeXml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function buildMinimalDocxBuffer(paragraphs, { extraXml = "", method = 8 } = {}) {
  const body = paragraphs
    .map((p) => `<w:p><w:r><w:t>${escapeXml(p)}</w:t></w:r></w:p>`)
    .join("");
  const docXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>${body}${extraXml}</w:body></w:document>`;
  return buildZipBuffer([
    {
      name: "[Content_Types].xml",
      data: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
      method,
    },
    {
      name: "word/document.xml",
      data: docXml,
      method,
    },
  ]);
}

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "dos-contract-redline-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function withTempDirAsync(fn) {
  const dir = mkdtempSync(join(tmpdir(), "dos-contract-redline-"));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("1. Pure Node.js .docx reader & zip-bomb / security guards", () => {
  it("extracts Unicode Vietnamese paragraphs, XML entities, tabs, and breaks from a valid .docx", () => {
    const extraXml =
      `<w:p><w:r><w:t>Điều 301 &amp; Luật 36/2005/QH11 &#x110;iều 1 &#273;ồng</w:t><w:tab/><w:t>&lt;15%&gt;</w:t><w:br/><w:t>Dòng mới</w:t></w:r></w:p>`;
    const buf = buildMinimalDocxBuffer(
      [
        "HỢP ĐỒNG DỊCH VỤ SAAS — CÔNG TY VIỆT NAM",
        "Đăng ký theo Nghị định 01/2021/NĐ-CP và phạt vi phạm 12% giá trị hợp đồng.",
      ],
      { extraXml }
    );

    const parsed = parseDocxBuffer(buf);
    assert.equal(parsed.entryCount, 2);
    assert.equal(parsed.paragraphs.length, 4);
    assert.equal(parsed.paragraphs[0], "HỢP ĐỒNG DỊCH VỤ SAAS — CÔNG TY VIỆT NAM");
    assert.match(parsed.paragraphs[1], /01\/2021\/NĐ-CP/);
    assert.equal(parsed.paragraphs[2], "Điều 301 & Luật 36/2005/QH11 Điều 1 đồng\t<15%>");
    assert.equal(parsed.paragraphs[3], "Dòng mới");
  });

  it("rejects zip-bomb whose inflated payload exceeds maxOutputLength even with spoofed ZIP header size", () => {
    // Craft 2.5 MiB highly compressible payload (> 2 MiB cap), but lie in Central Directory claiming 100 bytes
    const hugeXml = `<w:document><w:body><w:p><w:r><w:t>${"A".repeat(2.5 * 1024 * 1024)}</w:t></w:r></w:p></w:body></w:document>`;
    const rawHuge = Buffer.from(hugeXml, "utf8");
    const deflated = deflateRawSync(rawHuge);
    assert.ok(deflated.length < 30_000, "Deflated zip bomb should be small on disk");

    const spoofedBomb = buildZipBuffer([
      {
        name: "word/document.xml",
        data: rawHuge,
        rawCompressedData: deflated,
        declaredCompressedSize: deflated.length,
        declaredUncompressedSize: 100, // Spoofed small header size!
        method: 8,
      },
    ]);

    assert.throws(
      () => parseDocxBuffer(spoofedBomb),
      (err) => err instanceof DocxSecurityError && err.code === "ZIP_BOMB_INFLATE_LIMIT"
    );
  });

  it("rejects zip-bomb with excessive compression ratio (>100x) even when under 2 MiB uncompressed cap", () => {
    const repetitive = `<w:document><w:body><w:p><w:r><w:t>${"Z".repeat(500 * 1024)}</w:t></w:r></w:p></w:body></w:document>`;
    const bomb = buildZipBuffer([{ name: "word/document.xml", data: repetitive, method: 8 }]);

    assert.throws(
      () => parseDocxBuffer(bomb),
      (err) => err instanceof DocxSecurityError && err.code === "ZIP_BOMB_RATIO"
    );
  });

  it("rejects archives exceeding maxCompressedFileBytes, maxEntryCount, path traversal, encryption, XXE, and bad CRC", () => {
    // 1. Compressed size cap
    const smallDocx = buildMinimalDocxBuffer(["hello"]);
    assert.throws(
      () => parseDocxBuffer(smallDocx, { maxCompressedFileBytes: 10 }),
      (err) => err instanceof DocxSecurityError && err.code === "FILE_TOO_LARGE"
    );

    // 2. Entry count > 256
    const manyEntries = Array.from({ length: 260 }, (_, idx) => ({
      name: `part-${idx}.txt`,
      data: "x",
      method: 0,
    }));
    manyEntries.push({
      name: "word/document.xml",
      data: "<w:document><w:body><w:p><w:r><w:t>ok</w:t></w:r></w:p></w:body></w:document>",
      method: 0,
    });
    assert.throws(
      () => parseDocxBuffer(buildZipBuffer(manyEntries)),
      (err) => err instanceof DocxSecurityError && err.code === "TOO_MANY_ENTRIES"
    );

    // 3. ZIP entry path traversal (`../`)
    const traversalZip = buildZipBuffer([
      { name: "../../etc/passwd", data: "root:x:0:0", method: 0 },
      {
        name: "word/document.xml",
        data: "<w:document><w:body><w:p><w:r><w:t>ok</w:t></w:r></w:p></w:body></w:document>",
        method: 0,
      },
    ]);
    assert.throws(
      () => parseDocxBuffer(traversalZip),
      (err) => err instanceof DocxSecurityError && err.code === "ZIP_PATH_TRAVERSAL"
    );

    // 4. Encrypted ZIP entry (flags bit 0)
    const encryptedZip = buildZipBuffer([
      {
        name: "word/document.xml",
        data: "<w:document/>",
        flags: 0x0001,
        method: 0,
      },
    ]);
    assert.throws(
      () => parseDocxBuffer(encryptedZip),
      (err) => err instanceof DocxSecurityError && err.code === "ENCRYPTED_ZIP_ENTRY"
    );

    // 5. XXE / DOCTYPE declaration inside word/document.xml
    const xxeZip = buildZipBuffer([
      {
        name: "word/document.xml",
        data: `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><w:document><w:body><w:p><w:r><w:t>&xxe;</w:t></w:r></w:p></w:body></w:document>`,
        method: 0,
      },
    ]);
    assert.throws(
      () => parseDocxBuffer(xxeZip),
      (err) => err instanceof DocxSecurityError && err.code === "XML_XXE_BLOCKED"
    );

    // 6. Corrupted CRC-32
    const badCrcZip = buildZipBuffer([
      {
        name: "word/document.xml",
        data: "<w:document><w:body><w:p><w:r><w:t>tampered</w:t></w:r></w:p></w:body></w:document>",
        crc32: 0x12345678,
        method: 0,
      },
    ]);
    assert.throws(
      () => parseDocxBuffer(badCrcZip),
      (err) => err instanceof DocxSecurityError && err.code === "CRC_MISMATCH"
    );

    // 7. Missing word/document.xml
    const noDocXml = buildZipBuffer([{ name: "readme.txt", data: "not a docx", method: 0 }]);
    assert.throws(
      () => parseDocxBuffer(noDocXml),
      (err) => err instanceof DocxSecurityError && err.code === "MISSING_DOCUMENT_XML"
    );
  });

  it("rejects workspace path traversal, outside paths, and symlinks (dangling and valid)", () => {
    withTempDir((dir) => {
      const workspace = join(dir, "ws");
      const outside = join(dir, "outside.txt");
      writeFileSync(outside, "secret outside workspace", "utf8");
      const wsDir = mkdtempSync(join(dir, "ws-"));
      const insideFile = join(wsDir, "contract.txt");
      writeFileSync(insideFile, "Normal contract text", "utf8");

      // Symlink pointing outside workspace
      const escapeLink = join(wsDir, "escape.txt");
      symlinkSync(outside, escapeLink);
      // Symlink pointing inside workspace
      const internalLink = join(wsDir, "internal-link.txt");
      symlinkSync(insideFile, internalLink);
      // Dangling symlink
      const danglingLink = join(wsDir, "dangling.txt");
      symlinkSync(join(dir, "does-not-exist.txt"), danglingLink);

      assert.throws(() => resolveSafeWorkspacePath(wsDir, "../outside.txt"), /Path traversal/i);
      assert.throws(() => resolveSafeWorkspacePath(wsDir, outside), /outside workspace/i);
      assert.throws(() => readContractFile(wsDir, "escape.txt"), /Symlink blocked/i);
      assert.throws(() => readContractFile(wsDir, "internal-link.txt"), /Symlink blocked/i);
      assert.throws(() => readContractFile(wsDir, "dangling.txt"), /Symlink blocked/i);

      // Valid file inside workspace works cleanly
      const ok = readContractFile(wsDir, "contract.txt");
      assert.equal(ok.relPath, "contract.txt");
      assert.equal(ok.text, "Normal contract text");
      assert.ok(workspace); // unused variable guard
    });
  });
});

describe("2. Corporate Legal Playbook rules & #545 / PDPA / VBHN citation verification", () => {
  const playbook = loadPlaybook();

  it("detects risks across all 8 corporate categories (incl. >8% penalty cap & PDPA) without false positives on compliant clauses", () => {
    const riskyContract = [
      "1. Breach penalty shall be 12% of contract value.",
      "2. Disputes go exclusively to the courts of Singapore.",
      "3. Software as a Service provider has unlimited liability and may unilaterally modify pricing without notice.",
      "4. Personal data is transferred outside Vietnam under Decree 13/2023/NĐ-CP.",
      "5. Online game publishing in Vietnam with perpetual, irrevocable, worldwide license.",
      "6. Confidential Information must be kept secret.",
      "7. Software engineer has a probation period of 90 days.",
      "8. Fees are net of all taxes (gross-up).",
      "9. Contractor agrees to waive all moral rights in source code deliverables.",
    ].join("\n");

    const res = evaluatePlaybook(riskyContract, playbook);
    const ids = new Set(res.findings.map((f) => f.ruleId));

    assert.ok(ids.has("commercial-penalty-cap-8-percent"), "Should flag >8% penalty cap");
    assert.ok(ids.has("commercial-foreign-court-jurisdiction"), "Should flag foreign court");
    assert.ok(ids.has("saas-unlimited-liability"), "Should flag unlimited liability");
    assert.ok(ids.has("saas-unilateral-terms-modification"), "Should flag unilateral terms change");
    assert.ok(ids.has("saas-missing-data-export"), "Should flag missing SaaS data export");
    assert.ok(ids.has("pdpa-legacy-decree-13-2023"), "Should flag legacy Decree 13/2023/NĐ-CP");
    assert.ok(ids.has("pdpa-cross-border-transfer-tia"), "Should flag missing PDPA TIA");
    assert.ok(ids.has("pdpa-breach-notification-72h"), "Should flag missing 72h breach notice");
    assert.ok(ids.has("game-local-licensing-compliance"), "Should flag missing G1/G2/G3/G4 license");
    assert.ok(ids.has("licensing-perpetual-unrestricted-sublicense"), "Should flag perpetual/worldwide license");
    assert.ok(ids.has("nda-missing-return-destruction"), "Should flag missing NDA return/destroy");
    assert.ok(ids.has("labor-probation-exceeds-statutory-cap"), "Should flag 90-day probation");
    assert.ok(ids.has("fct-gross-up-net-of-tax"), "Should flag FCT net-of-tax gross-up");
    assert.ok(ids.has("ip-moral-rights-waiver-unenforceable"), "Should flag blanket moral rights waiver");
    assert.ok(ids.has("ip-background-foreground-blur"), "Should flag missing Background IP split");

    // Clean compliant clauses must NOT trigger false positives
    const cleanContract = [
      "Contractual penalty shall not exceed 8% of the breached obligation under Điều 301 Luật Thương mại 36/2005/QH11.",
      "Disputes shall be resolved at Vietnam International Arbitration Centre (VIAC).",
      "SaaS aggregate liability shall not exceed 12 months fees; Customer has 30 days data export upon termination.",
      "Personal data transferred outside Vietnam includes an Outbound Transfer Impact Assessment dossier and breach notification within 24 hours under Law 91/2025/QH15.",
      "Confidential Information shall be returned or securely destroyed upon termination (return or destroy).",
      "Fees are inclusive of foreign contractor tax (FCT).",
      "Each party retains its Background IP; moral rights consent is granted to the fullest extent permitted by applicable law.",
    ].join("\n");

    const cleanRes = evaluatePlaybook(cleanContract, playbook);
    assert.equal(cleanRes.findings.length, 0, `Unexpected findings on clean contract: ${JSON.stringify(cleanRes.findings.map((f) => f.ruleId))}`);
  });

  it("flags #545 Decree 01/2021/NĐ-CP as expired/superseded -> 168/2025/NĐ-CP from 2025-07-01 and separates VBHN citations", () => {
    const text = [
      "Company registered under Decree 01/2021/NĐ-CP (vn/nd/2021/01-nd-cp).",
      "Consolidated reference: 11/VBHN-VPQH (vn/vbhn/2022/11-vbhn-vpqh).",
    ].join("\n");

    const extracted = extractLegalCitations(text);
    assert.equal(extracted.operative.length, 2);
    assert.equal(extracted.consolidatedVbhn.length, 2);

    // On/after 2025-07-01 -> EXPIRED_SUPERSEDED (critical)
    const afterExpiry = verifyCitationOffline(extracted.operative[0], "2025-07-01");
    assert.equal(afterExpiry.status, "EXPIRED_SUPERSEDED");
    assert.equal(afterExpiry.severity, "critical");
    assert.equal(afterExpiry.superseded, true);
    assert.equal(afterExpiry.replacedByDocNumber, "168/2025/NĐ-CP");
    assert.equal(afterExpiry.replacedByUri, "vn/nd/2025/168-nd-cp");

    // Before 2025-07-01 -> EFFECTIVE with historical advisory note
    const beforeExpiry = verifyCitationOffline(extracted.operative[0], "2025-06-30");
    assert.equal(beforeExpiry.status, "EFFECTIVE");
    assert.equal(beforeExpiry.superseded, false);
    assert.match(beforeExpiry.warnings[0], /168\/2025\/NĐ-CP/);

    // VBHN separated and flagged as non-operative reference
    const vbhnResult = verifyCitationOffline(extracted.consolidatedVbhn[0], "2026-07-01");
    assert.equal(vbhnResult.isVbhn, true);
    assert.equal(vbhnResult.status, "VBHN_NON_OPERATIVE");
    assert.equal(vbhnResult.finding?.ruleId, "citation-vbhn-non-operative");
  });
});

describe("3. SARIF 2.1.0 schema validation, SSRF guards, secret redaction & live HTTP server", () => {
  it("produces valid SARIF 2.1.0 output with complete rule coverage and 1-based regions", async () => {
    const report = await auditContract({
      filePath: "samples/sample-saas-contract.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });

    const sarif = buildSarifReport(report);
    assert.equal(sarif.$schema, SARIF_SCHEMA_URL);
    assert.equal(sarif.version, "2.1.0");
    assert.equal(Array.isArray(sarif.runs), true);
    assert.equal(sarif.runs.length, 1);

    const run = sarif.runs[0];
    assert.equal(run.tool.driver.name, "dos-law-contract-redline-cli");
    assert.equal(run.tool.driver.version, "0.56.0");
    assert.ok(run.tool.driver.rules.length > 0);
    assert.ok(run.results.length > 0);

    const ruleIds = new Set(run.tool.driver.rules.map((r) => r.id));
    for (const res of run.results) {
      assert.ok(ruleIds.has(res.ruleId), `SARIF result ruleId "${res.ruleId}" missing from driver.rules`);
      assert.ok(["error", "warning", "note"].includes(res.level));
      assert.equal(res.locations[0].physicalLocation.artifactLocation.uri, "samples/sample-saas-contract.md");
      assert.ok(res.locations[0].physicalLocation.region.startLine >= 1);
    }

    const md = formatMarkdownReport(report);
    assert.match(md, /168\/2025\/NĐ-CP/);
    assert.match(md, /VBHN/);
    assert.match(md, /Not legal advice/i);
    assert.match(md, /Không phải tư vấn pháp lý/i);
  });

  it("enforces strict HTTPS allowlists, SSRF host blocking, Vietnam timezone dates, and deep secret redaction", () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(validateDosLawBaseUrl("https://beta-api.dos.ai/v1/law"), "https://beta-api.dos.ai/v1/law");

    assert.throws(() => validateDosLawBaseUrl("http://api.dos.ai/v1/law"), /not allowlisted/i);
    assert.throws(() => validateDosLawBaseUrl("https://evil.example.com/v1/law"), /not allowlisted/i);
    assert.throws(() => validateDosLawBaseUrl("http://169.254.169.254/v1/law"), /not allowlisted/i);
    assert.throws(() => validateDosLawBaseUrl("http://127.0.0.1:8080/v1/law"), /not allowlisted/i);
    assert.equal(
      validateDosLawBaseUrl("http://127.0.0.1:8080/v1/law", { allowLoopback: true }),
      "http://127.0.0.1:8080/v1/law"
    );

    assert.equal(isSsrfBlockedHost("169.254.169.254"), true);
    assert.equal(isSsrfBlockedHost("10.0.0.5"), true);
    assert.equal(isSsrfBlockedHost("172.16.0.1"), true);
    assert.equal(isSsrfBlockedHost("192.168.1.1"), true);
    assert.equal(isSsrfBlockedHost("metadata.google.internal"), true);
    assert.equal(isSsrfBlockedHost("::ffff:127.0.0.1"), true);
    assert.equal(isSsrfBlockedHost("api.dos.ai"), false);

    // 2026-12-22T20:00:00Z is 2026-12-23T03:00:00+07:00 in Asia/Ho_Chi_Minh
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");

    const secret = "dos_sk_fake_test_secret_token_987654";
    const redactedText = redactSecrets(`Authorization: Bearer ${secret} key=${secret}`, [secret]);
    assert.ok(!redactedText.includes(secret));

    const deep = redactObjectDeep(
      { nested: [{ note: `Leaked ${secret} and whsec_abc123456789` }] },
      [secret]
    );
    assert.ok(!JSON.stringify(deep).includes(secret));
    assert.ok(!JSON.stringify(deep).includes("whsec_abc123456789"));
  });

  it("runs live mode against a real loopback HTTP server, partitions VBHN, blocks redirects, and redacts API keys on error", async () => {
    const seenRequests = [];
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const rawBody = Buffer.concat(chunks).toString("utf8");
        const body = rawBody ? JSON.parse(rawBody) : null;
        seenRequests.push({
          method: req.method,
          url: req.url,
          auth: req.headers.authorization,
          body,
        });

        if (req.url === "/v1/law/citations/verify" && body?.cited_doc_number === "01/2021/NĐ-CP") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              verdict: "expired",
              citation_exists: true,
              effective_on_date: false,
              evidence_pack: {
                evidence: [
                  {
                    doc_uri: "vn/nd/2021/01-nd-cp",
                    doc_type: "nd",
                    is_consolidated: false,
                  },
                  {
                    doc_uri: "vn/vbhn/2022/11-vbhn-vpqh",
                    doc_type: "vbhn",
                    is_consolidated: true,
                  },
                ],
                warnings: ["Replaced by 168/2025/NĐ-CP effective 2025-07-01"],
              },
            })
          );
          return;
        }

        if (req.url === "/v1/law/effectiveness" && body?.doc_uri_or_node_uri === "vn/nd/2021/01-nd-cp") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              effectiveness_status: "expired",
              source_url: "https://luat.app/law/vn/nd/2021/01-nd-cp",
              warnings: ["Expired on 2025-07-01"],
            })
          );
          return;
        }

        if (req.url === "/v1/law/citations/verify" && body?.cited_doc_number === "99/9999/NĐ-CP") {
          // Simulate redirect attack (must be rejected fail-closed)
          res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data" });
          res.end();
          return;
        }

        if (req.url === "/v1/law/citations/verify" && body?.cited_doc_number === "88/2025/NĐ-CP") {
          // Simulate upstream error echoing bearer token (must be redacted!)
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error: { message: `Internal error with header ${req.headers.authorization}` },
            })
          );
          return;
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            verdict: "supported",
            citation_exists: true,
            effective_on_date: true,
            evidence_pack: { evidence: [], warnings: [] },
          })
        );
      });
    });

    await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}/v1/law`;
    const fakeKey = "dos_sk_loopback_secret_123456";

    try {
      await withTempDirAsync(async (dir) => {
        writeFileSync(
          join(dir, "live.md"),
          "Entity registered under Decree 01/2021/NĐ-CP (`vn/nd/2021/01-nd-cp`).\n",
          "utf8"
        );

        const report = await auditContract({
          filePath: "live.md",
          workspaceRoot: dir,
          asOfDate: "2026-07-01",
          offline: false,
          apiKey: fakeKey,
          baseUrl,
          allowLoopback: true,
        });

        assert.equal(report.mode, "live");
        assert.equal(seenRequests.length, 2);
        assert.equal(seenRequests[0].auth, `Bearer ${fakeKey}`);
        const statuteRes = report.citations.results.find((r) => r.docNumber === "01/2021/NĐ-CP");
        assert.equal(statuteRes.verdict, "expired");
        assert.equal(statuteRes.operativeEvidence.length, 1);
        assert.equal(statuteRes.vbhnEvidence.length, 1);
        assert.ok(!formatJsonReport(report, { secretsToRedact: [fakeKey] }).includes(fakeKey));

        // 302 redirect must fail closed
        const client = new DosLawClient({ apiKey: fakeKey, baseUrl, allowLoopback: true });
        await assert.rejects(
          () =>
            client.verifyStatuteCitation(
              { citedDocNumber: "99/9999/NĐ-CP", claimText: "redirect test", line: 1 },
              "2026-07-01"
            ),
          /unexpected redirect \(302\)/i
        );

        // Upstream 500 echoing secret must redact secret from thrown error
        await assert.rejects(
          () =>
            client.verifyStatuteCitation(
              { citedDocNumber: "88/2025/NĐ-CP", claimText: "error secret test", line: 1 },
              "2026-07-01"
            ),
          (err) => !String(err?.message).includes(fakeKey)
        );
      });
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }
  });
});

describe("4. CLI subprocess execution (.md, generated .docx, SARIF/JSON, --fail-on-severity, --out)", () => {
  it("audits a dynamically generated .docx via CLI subprocess and enforces --fail-on-severity exit code 2", () => {
    withTempDir((dir) => {
      const docxPath = join(dir, "draft.docx");
      const docxBuf = buildMinimalDocxBuffer([
        "SAAS AGREEMENT (VIETNAM)",
        "Party registered under Decree 01/2021/NĐ-CP.",
        "Late delivery incurs a contractual penalty of 15% of contract value.",
        "Personal data is transferred outside Vietnam under Decree 13/2023/NĐ-CP.",
      ]);
      writeFileSync(docxPath, docxBuf);

      const outSarif = "reports/audit.sarif";
      const proc = spawnSync(
        process.execPath,
        [
          CLI_PATH,
          "draft.docx",
          "--workspace",
          dir,
          "--offline",
          "--as-of",
          "2026-07-01",
          "--format",
          "sarif",
          "--fail-on-severity",
          "critical",
          "--out",
          outSarif,
        ],
        { encoding: "utf8" }
      );

      assert.equal(proc.status, 2, `Expected exit code 2 for critical finding; stderr=${proc.stderr}`);
      const sarifJson = JSON.parse(readFileSync(join(dir, outSarif), "utf8"));
      assert.equal(sarifJson.version, "2.1.0");
      const ruleIds = new Set(sarifJson.runs[0].results.map((r) => r.ruleId));
      assert.ok(ruleIds.has("commercial-penalty-cap-8-percent"));
      assert.ok(ruleIds.has("citation-expired-superseded"));
      assert.ok(ruleIds.has("pdpa-legacy-decree-13-2023"));
    });
  });

  it("exits 0 on clean contract with --fail-on-severity medium and blocks --out path traversal", async () => {
    await withTempDirAsync(async (dir) => {
      writeFileSync(
        join(dir, "clean.md"),
        "Standard commercial notice referencing Law 36/2005/QH11 with penalty not exceeding 8%.\n",
        "utf8"
      );

      const okRes = await runCli([
        "clean.md",
        "--workspace",
        dir,
        "--offline",
        "--as-of",
        "2026-07-01",
        "--format",
        "json",
        "--fail-on-severity",
        "medium",
      ]);
      assert.equal(okRes.exitCode, 0);
      const parsed = JSON.parse(okRes.stdout);
      assert.equal(parsed.summary.totalFindings, 0);

      const blockedOut = await runCli([
        "clean.md",
        "--workspace",
        dir,
        "--offline",
        "--out",
        "../escape.json",
      ]);
      assert.equal(blockedOut.exitCode, 1);
      assert.match(blockedOut.stderr, /Path traversal blocked/i);
    });
  });
});

describe("5. Pre-PR security & correctness regressions (OOXML, ReDoS, clause scoping, live API fail-closed, redaction)", () => {
  it("handles self-closing OOXML <w:p/> / <w:t/>, nested textbox <w:p>, and runs in linear O(N) time on adversarial XML & citations", () => {
    const complexXml =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
      `<w:body>` +
      `<w:p w14:paraId="1"/>` +
      `<w:p><w:r><w:t xml:space="preserve"/></w:r><w:r><w:t>Penalty 15%</w:t></w:r></w:p>` +
      `<w:p><w:r><w:t>Before </w:t></w:r><w:txbxContent><w:p><w:r><w:t>Textbox Note</w:t></w:r></w:p></w:txbxContent><w:r><w:t>penalty of 15%</w:t></w:r></w:p>` +
      `</w:body></w:document>`;
    const buf = buildZipBuffer([{ name: "word/document.xml", data: complexXml, method: 8 }]);
    const parsed = parseDocxBuffer(buf);

    assert.equal(parsed.paragraphs[0], "");
    assert.equal(parsed.paragraphs[1], "Penalty 15%");
    assert.ok(parsed.paragraphs.includes("Textbox Note"));
    assert.ok(
      parsed.paragraphs.some((p) => p.includes("Before ") && p.includes("penalty of 15%")),
      `Outer paragraph text after nested textbox must not be dropped; got ${JSON.stringify(parsed.paragraphs)}`
    );

    // Linear-time ReDoS regression: 15,000 unclosed <w:p > tags & 5,000 "Điều 1, " tokens must complete fast
    const startXml = Date.now();
    const evilXml = `<w:document><w:body>${"<w:p >".repeat(15_000)}</w:body></w:document>`;
    const evilDocx = buildZipBuffer([{ name: "word/document.xml", data: evilXml, method: 0 }]);
    parseDocxBuffer(evilDocx);
    assert.ok(Date.now() - startXml < 1000, "OOXML scanner must stay linear O(N)");

    const startCite = Date.now();
    const evilLine = `${"Điều 1, ".repeat(5000)}Luật abc`;
    const cited = extractLegalCitations(evilLine);
    assert.equal(cited.all.length, 0);
    assert.ok(Date.now() - startCite < 500, "Citation extractor must stay linear O(N)");
  });

  it("does NOT allow an unrelated clause to silence risk_pattern rules and detects 1000% penalty", () => {
    const playbook = loadPlaybook();
    const mixedContract = [
      "Section 1: Breach penalty shall be 15% of contract value.",
      "Section 9: SLA service credits shall not exceed 8% of monthly fees.",
      "Section 10: Engineers have a probation period of 90 days.",
      "Section 11: The CEO is an enterprise manager.",
    ].join("\n");

    const res = evaluatePlaybook(mixedContract, playbook);
    const ids = new Set(res.findings.map((f) => f.ruleId));
    assert.ok(ids.has("commercial-penalty-cap-8-percent"), "Unrelated 'not exceed 8%' must not mask 15% penalty");
    assert.ok(ids.has("labor-probation-exceeds-statutory-cap"), "Unrelated 'enterprise manager' must not mask 90-day probation");

    const extreme = evaluatePlaybook("Breach penalty is 1000% of total fees.", playbook);
    assert.ok(extreme.findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"));
  });

  it("fails closed on malformed live API responses, separates cache by claim_text, reads official_url, and supports macOS absolute workspace paths", async () => {
    let verifyCalls = 0;
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (req.url === "/v1/law/effectiveness" && body.doc_uri_or_node_uri === "vn/nd/2021/99-nd-cp") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ unexpected: true }));
          return;
        }
        if (req.url === "/v1/law/citations/verify" && body.cited_doc_number === "77/2025/NĐ-CP") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ verdict: "unknown_future_status", citation_exists: true }));
          return;
        }
        if (req.url === "/v1/law/citations/verify" && body.cited_doc_number === "36/2005/QH11") {
          verifyCalls += 1;
          const isBadClaim = body.claim_text.includes("50%");
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              verdict: isBadClaim ? "contradicted" : "supported",
              citation_exists: true,
              effective_on_date: true,
              evidence_pack: {
                evidence: [
                  {
                    doc_uri: "vn/luat/2005/36-2005-qh11",
                    official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=18140",
                  },
                ],
                warnings: [],
              },
            })
          );
          return;
        }
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "not found" } }));
      });
    });

    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const baseUrl = `http://127.0.0.1:${server.address().port}/v1/law`;
    const client = new DosLawClient({
      apiKey: "dos_sk_regression_key_123456",
      baseUrl,
      allowLoopback: true,
    });

    try {
      await assert.rejects(
        () => client.verifyCanonicalUri({ canonicalUri: "vn/nd/2021/99-nd-cp", line: 1 }, "2026-07-01"),
        /Malformed \/effectiveness response/i
      );
      await assert.rejects(
        () =>
          client.verifyStatuteCitation(
            { citedDocNumber: "77/2025/NĐ-CP", claimText: "test", line: 1 },
            "2026-07-01"
          ),
        /Malformed \/citations\/verify response/i
      );

      const okClaim = await client.verifyStatuteCitation(
        { citedDocNumber: "36/2005/QH11", claimText: "Penalty capped at 8% under 36/2005/QH11", line: 1 },
        "2026-07-01"
      );
      const badClaim = await client.verifyStatuteCitation(
        { citedDocNumber: "36/2005/QH11", claimText: "Penalty is 50% under 36/2005/QH11", line: 2 },
        "2026-07-01"
      );
      assert.equal(verifyCalls, 2, "Different claim_text must not share cached verdict");
      assert.equal(okClaim.verdict, "supported");
      assert.equal(okClaim.resolvedUrl, "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=18140");
      assert.equal(badClaim.verdict, "contradicted");

      // macOS /tmp or /var/folders symlinked-ancestor absolute file path inside workspaceRoot
      await withTempDirAsync(async (dir) => {
        const absFile = join(dir, "Draft Agreement #2.md");
        writeFileSync(absFile, "Penalty is 15% under 01/2021/NĐ-CP.\n", "utf8");
        const report = await auditContract({
          filePath: absFile,
          workspaceRoot: dir,
          asOfDate: "2026-07-01",
          offline: true,
        });
        const sarif = buildSarifReport(report);
        assert.equal(
          sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri,
          "Draft%20Agreement%20%232.md"
        );
      });
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it("redacts JSON-quoted headers, URL-encoded Bearer tokens, and sensitive object keys", () => {
    const jsonStr = redactSecrets('{"x-api-key": "my_raw_key_999", "authorization": "raw_hdr_888"}');
    assert.ok(!jsonStr.includes("my_raw_key_999"));
    assert.ok(!jsonStr.includes("raw_hdr_888"));

    const urlStr = redactSecrets("https://api.dos.ai/?authorization=Bearer%20my_raw_token_999");
    assert.ok(!urlStr.includes("my_raw_token_999"));

    const obj = redactObjectDeep({ "x-api-key": "raw_secret_val", nested: { token: "tok_val_123" } });
    assert.equal(obj["x-api-key"], "[REDACTED]");
    assert.equal(obj.nested.token, "[REDACTED]");
  });
});
