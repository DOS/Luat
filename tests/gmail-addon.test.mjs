/**
 * Repo-level contract verification test for `examples/gmail-addon/` (Issue #589).
 *
 * Verifies required starter files, least-privilege Gmail Apps Script manifest,
 * package.json 0.48.0 zero-dependency policy, zero XSS sinks / retired hosts /
 * server-bound tenant_org_id / real API keys / obsolete TTHC codes, bilingual
 * README.md & README.vi.md disclaimers, and core offline #545 + security parity.
 *
 * Run: `node --test tests/gmail-addon.test.mjs`
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  redactSecrets,
  sanitizeAllowedExternalUrl,
  sanitizeDvcqgUrl,
  validateApiBaseUrl,
} from "../examples/gmail-addon/src/security.mjs";
import {
  buildGmailCardModel,
  extractEmailEntities,
  inspectEmailCompliance,
} from "../examples/gmail-addon/src/gmail-core.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const ADDON_DIR = join(REPO_ROOT, "examples", "gmail-addon");

const REQUIRED_FILES = [
  "appsscript.json",
  "Code.gs",
  "package.json",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/gmail-core.mjs",
  "test/gmail-addon.test.mjs",
];

const EN_DISCLAIMER =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

const VI_DISCLAIMER =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!\[REDACTED\]|replace_me\b|test_|mock_|loopback_|unconfigured_|example|placeholder|demo_)[A-Za-z0-9_-]{12,}/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;

function collectFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

describe("Gmail Workspace Add-on Starter — Repo Contract (Issue #589)", () => {
  it("contains all required starter files, Apps Script manifest, pure-JS core, and tests", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(ADDON_DIR, rel)),
        `Missing required file: examples/gmail-addon/${rel}`
      );
    }
  });

  it("enforces least-privilege Gmail OAuth scopes, urlFetchWhitelist, contextualTriggers, and 0.48.0 zero-dep package.json", () => {
    const manifest = JSON.parse(readFileSync(join(ADDON_DIR, "appsscript.json"), "utf8"));
    const pkg = JSON.parse(readFileSync(join(ADDON_DIR, "package.json"), "utf8"));

    assert.equal(manifest.runtimeVersion, "V8");
    assert.equal(manifest.timeZone, "Asia/Ho_Chi_Minh");
    assert.deepEqual(manifest.dependencies, {});
    assert.deepEqual(manifest.urlFetchWhitelist, ["https://api.dos.ai/v1/law/"]);
    assert.deepEqual(manifest.oauthScopes, [
      "https://www.googleapis.com/auth/gmail.addons.execute",
      "https://www.googleapis.com/auth/gmail.addons.current.message.readonly",
      "https://www.googleapis.com/auth/script.external_request",
    ]);
    assert.ok(Array.isArray(manifest.addOns?.gmail?.contextualTriggers));
    assert.ok(manifest.addOns.gmail.contextualTriggers.length >= 1);

    assert.equal(pkg.version, "0.48.0");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, "module");
    assert.deepEqual(pkg.dependencies, {});
    assert.deepEqual(pkg.devDependencies, {});
  });

  it("enforces zero innerHTML/XSS sinks, zero retired hosts, zero tenant_org_id, zero real keys, and zero obsolete TTHC codes", () => {
    for (const fullPath of collectFiles(ADDON_DIR)) {
      const rel = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
      const content = readFileSync(fullPath, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(content), `Retired host law.dos.ai found in ${rel}`);
      assert.ok(!TENANT_ORG_ID_RE.test(content), `Server-bound tenant_org_id found in ${rel}`);
      assert.equal(content.match(REAL_API_KEY_RE), null, `Possible real dos_sk_ key found in ${rel}`);
      assert.ok(!OBSOLETE_TTHC_CODE_RE.test(content), `Obsolete TTHC code found in ${rel}`);
    }

    for (const codeRel of ["Code.gs", "src/gmail-core.mjs", "src/security.mjs"]) {
      const content = readFileSync(join(ADDON_DIR, codeRel), "utf8");
      assert.doesNotMatch(content, /\.innerHTML\b/, `${codeRel} must not use innerHTML`);
      assert.doesNotMatch(content, /\.outerHTML\b/, `${codeRel} must not use outerHTML`);
      assert.doesNotMatch(content, /\bdocument\.write\b/, `${codeRel} must not use document.write`);
      assert.doesNotMatch(content, /\bHtmlService\./, `${codeRel} must use CardService, not HtmlService`);
    }
  });

  it("enforces bilingual README.md and README.vi.md parity with canonical non-professional-advice disclaimers", () => {
    const enReadme = readFileSync(join(ADDON_DIR, "README.md"), "utf8");
    const viReadme = readFileSync(join(ADDON_DIR, "README.vi.md"), "utf8");

    assert.ok(enReadme.includes("./README.vi.md"), "README.md missing switcher to ./README.vi.md");
    assert.ok(viReadme.includes("./README.md"), "README.vi.md missing switcher to ./README.md");
    assert.ok(enReadme.includes(EN_DISCLAIMER), "README.md missing canonical EN disclaimer");
    assert.ok(viReadme.includes(VI_DISCLAIMER), "README.vi.md missing canonical VI disclaimer");

    for (const doc of [enReadme, viReadme]) {
      assert.ok(doc.includes("https://api.dos.ai/v1/law"));
      assert.ok(doc.includes("https://luat.app/"));
      assert.ok(doc.includes("https://dichvucong.gov.vn/"));
      assert.ok(doc.includes("https://anle.toaan.gov.vn/"));
      assert.ok(doc.includes("1.001193"));
      assert.ok(doc.includes("1.004602"));
      assert.ok(doc.includes("2.002043"));
      assert.ok(doc.includes("01/2021/NĐ-CP"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("8517.13.00"));
    }
  });

  it("verifies security guards, offline #545 Decree 01/2021 -> 168/2025 parity, and CardService model safety", async () => {
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateApiBaseUrl("https://attacker.example/v1/law"));
    assert.throws(() => validateApiBaseUrl("http://169.254.169.254/v1/law", { allowLoopbackHttp: true }));
    assert.equal(
      sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043"),
      "https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043"
    );
    assert.equal(sanitizeAllowedExternalUrl("https://luat.app/vn/nd/2025/168-2025-nd-cp"), "https://luat.app/vn/nd/2025/168-2025-nd-cp");
    assert.equal(sanitizeAllowedExternalUrl("https://anle.toaan.gov.vn/"), "https://anle.toaan.gov.vn/");
    assert.equal(sanitizeAllowedExternalUrl("https://evil.example/"), null);

    const scrubbed = redactSecrets("Bearer dos_sk_mock_99999999 DOS_API_KEY=dos_sk_mock_99999999");
    assert.ok(!scrubbed.includes("dos_sk_mock_99999999"));

    const extracted = extractEmailEntities({
      subject: "MST: 0309998888-001",
      body: "Nghị định 01/2021/NĐ-CP, TTHC 2.002043, HS 8517.13.00",
    });
    assert.deepEqual(extracted.taxCodes, ["0309998888-001"]);
    assert.equal(extracted.citations[0].citedDocNumber, "01/2021/NĐ-CP");
    assert.deepEqual(extracted.procedureCodes, ["2.002043"]);
    assert.equal(extracted.hsCodes[0].code, "85171300");

    const report = await inspectEmailCompliance(
      {
        subject: "MST: 0309998888-001",
        body: "Nghị định 01/2021/NĐ-CP, 01/VBHN-BTC, TTHC 2.002043, HS 8517.13.00",
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(report.overall_verdict, "HOLD");
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);
    assert.equal(report.citation_results.find((c) => c.citedDocNumber === "01/2021/NĐ-CP")?.label, "EXPIRED");
    assert.equal(report.citation_results.find((c) => c.citedDocNumber === "01/VBHN-BTC")?.decision, "WARN");
    assert.equal(report.procedure_results[0].has_drift_alert, true);

    const cardModel = buildGmailCardModel(report);
    assert.equal(cardModel.overallVerdict, "HOLD");
    assert.ok(cardModel.sections.length >= 5);
  });
});
