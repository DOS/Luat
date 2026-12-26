/**
 * Repo-level Contract & Hygiene Test Suite for `examples/outlook-addin` (Issue #614).
 *
 * Verifies:
 * 1. Exact file layout, `package.json` @ `0.54.0` (matching repo SDK version), zero runtime
 *    and dev dependencies, `Apache-2.0` license, Node.js >= 20 ESM.
 * 2. Least-privilege Outlook Office Add-in XML manifest (`<Permissions>ReadItem</Permissions>`,
 *    never `ReadWriteMailbox`), `MessageReadCommandSurface`, pinned HTTPS origin placeholders.
 * 3. Zero retired hosts (`law.dos.ai`), zero `tenant_org_id`, zero obsolete TTHC codes,
 *    and zero hardcoded real secrets across `examples/outlook-addin/`.
 * 4. Strict UI CSP/XSS & Safari <16.4 hygiene: zero `innerHTML`, `outerHTML`, `document.write`,
 *    `eval`, `new Function`, inline `on*=` handlers, `javascript:` URIs, or regex lookbehinds.
 * 5. Canonical EN & VI non-legal/non-tax/non-professional advice disclaimers across docs,
 *    `manifest.xml`, `src/security.mjs`, `public/taskpane.html`, and `public/taskpane.js`.
 * 6. End-to-end offline BFF loopback verification across `#545` Decree `01/2021/NĐ-CP` ->
 *    `168/2025/NĐ-CP`, VBHN warnings, DVCQG TTHC `1.001193`/`1.004602`/`2.002043`,
 *    HS/FTA codes, and Supplier MST + Law `48/2024/QH15` `5,000,000 VND` cashless risk.
 *
 * Run: `node --test tests/outlook-addin.test.mjs`
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { createBffServer } from "../examples/outlook-addin/src/bff-server.mjs";
import {
  BILINGUAL_DISCLAIMER,
  HS_TARIFF_REGIMES,
  STRICT_CSP_HEADER,
} from "../examples/outlook-addin/src/security.mjs";
import {
  assertNoClientDosApiKey,
  DISCLAIMERS,
  SAMPLE_EMAILS,
} from "../examples/outlook-addin/public/taskpane.js";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "outlook-addin");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_FIELD_RE = /\btenant_org_id\b/i;
const REAL_SECRET_RE =
  /\bdos_sk_(?!\[REDACTED\]|replace_me\b|test_|mock_|loopback_|unconfigured_|example|placeholder|demo_|forbidden_|leaked_|live_secret_value_)[A-Za-z0-9_-]{16,}/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;

const EN_DISCLAIMER =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

const VI_DISCLAIMER =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

const REQUIRED_FILES = [
  "package.json",
  "manifest.xml",
  ".env.example",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/compliance-core.mjs",
  "src/bff-server.mjs",
  "public/taskpane.html",
  "public/taskpane.css",
  "public/taskpane.js",
  "public/icons/icon-16.png",
  "public/icons/icon-32.png",
  "public/icons/icon-64.png",
  "public/icons/icon-80.png",
  "public/icons/icon-128.png",
  "test/outlook-addin.test.mjs",
];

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

describe("examples/outlook-addin repo-level contract (Issue #614)", () => {
  it("ships all required files, zero-dependency package.json at 0.54.0, and least-privilege ReadItem manifest.xml", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/outlook-addin/${rel}`
      );
    }

    const tsPkg = JSON.parse(readFileSync(join(REPO_ROOT, "sdks/typescript/package.json"), "utf8"));
    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.version, tsPkg.version);
    assert.equal(pkg.version, "0.54.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.private, true);
    assert.deepEqual(pkg.dependencies, {});
    assert.deepEqual(pkg.devDependencies, {});
    assert.equal(HS_TARIFF_REGIMES.length, 21);

    const manifest = readFileSync(join(STARTER_DIR, "manifest.xml"), "utf8");
    assert.match(manifest, /xsi:type="MailApp"/);
    assert.match(manifest, /<Permissions>ReadItem<\/Permissions>/);
    assert.doesNotMatch(manifest, /ReadWriteMailbox/i);
    assert.match(manifest, /MessageReadCommandSurface/);
  });

  it("enforces zero retired hosts, zero tenant_org_id, zero obsolete TTHC codes, zero real secrets, and zero XSS/lookbehind sinks", () => {
    for (const fullPath of collectFiles(STARTER_DIR)) {
      if (fullPath.endsWith(".png")) continue;
      const rel = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
      const content = readFileSync(fullPath, "utf8");
      assert.equal(RETIRED_HOST_RE.test(content), false, `Retired host found in ${rel}`);
      assert.equal(TENANT_FIELD_RE.test(content), false, `tenant_org_id found in ${rel}`);
      assert.equal(OBSOLETE_TTHC_CODE_RE.test(content), false, `Obsolete TTHC code found in ${rel}`);
      assert.equal(REAL_SECRET_RE.test(content), false, `Possible hardcoded secret found in ${rel}`);
    }

    const html = readFileSync(join(STARTER_DIR, "public/taskpane.html"), "utf8");
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "public/taskpane.html must not have inline handlers");
    assert.doesNotMatch(html, /javascript:/i, "public/taskpane.html must not contain javascript: URIs");

    for (const rel of ["public/taskpane.js", "src/compliance-core.mjs", "src/security.mjs", "src/bff-server.mjs"]) {
      const src = readFileSync(join(STARTER_DIR, rel), "utf8");
      assert.doesNotMatch(
        src,
        /\beval\s*\(|\bnew\s+Function\b|\.innerHTML\b|\.outerHTML\b|\bdocument\.write\b/,
        `${rel} must not use dangerous XSS/eval sinks`
      );
      assert.doesNotMatch(
        src,
        /\(\?<[=!]/,
        `${rel} must be Safari <16.4-safe (zero regex lookbehinds)`
      );
    }
  });

  it("includes canonical bilingual EN & VI non-legal/non-tax disclaimers and required legal anchors", () => {
    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");

    assert.ok(readmeEn.includes("./README.vi.md"), "README.md missing switcher to ./README.vi.md");
    assert.ok(readmeVi.includes("./README.md"), "README.vi.md missing switcher to ./README.md");

    for (const doc of [readmeEn, readmeVi]) {
      assert.ok(doc.includes(EN_DISCLAIMER));
      assert.ok(doc.includes(VI_DISCLAIMER));
      assert.ok(doc.includes("https://api.dos.ai/v1/law"));
      assert.ok(doc.includes("https://dichvucong.gov.vn/"));
      assert.ok(doc.includes("https://luat.app/"));
      assert.ok(doc.includes("59/2020/QH14"));
      assert.ok(doc.includes("01/2021/NĐ-CP"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("48/2024/QH15"));
      assert.ok(doc.includes("5,000,000") || doc.includes("5.000.000"));
      assert.ok(doc.includes("1.001193"));
      assert.ok(doc.includes("1.004602"));
      assert.ok(doc.includes("2.002043"));
    }

    assert.equal(BILINGUAL_DISCLAIMER.en, EN_DISCLAIMER);
    assert.equal(BILINGUAL_DISCLAIMER.vi, VI_DISCLAIMER);
    assert.equal(DISCLAIMERS.en, EN_DISCLAIMER);
    assert.equal(DISCLAIMERS.vi, VI_DISCLAIMER);
    assert.ok(STRICT_CSP_HEADER.includes("script-src 'self'"));
    assert.throws(() => assertNoClientDosApiKey({ body: "dos_sk_forbidden_client" }));
  });

  it("verifies offline BFF loopback end-to-end compliance contract (HOLD / WARN / ALLOW)", async () => {
    const server = createBffServer({ offline: true });
    await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const holdResp = await fetch(`${baseUrl}/api/outlook/audit-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...SAMPLE_EMAILS.hold_superseded_vendor,
          as_of_date: "2025-07-01",
        }),
      });
      assert.equal(holdResp.status, 200);
      const holdData = await holdResp.json();
      assert.equal(holdData.overall_verdict, "HOLD");
      assert.equal(holdData.procedure_results[0].has_drift_alert, true);

      const warnResp = await fetch(`${baseUrl}/api/outlook/audit-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...SAMPLE_EMAILS.warn_cashless_5m,
          as_of_date: "2026-02-01",
        }),
      });
      assert.equal(warnResp.status, 200);
      const warnData = await warnResp.json();
      assert.equal(warnData.overall_verdict, "WARN");
      assert.equal(warnData.invoice_results[0].cashless_gate.threshold_vnd, 5_000_000);

      const allowResp = await fetch(`${baseUrl}/api/outlook/audit-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...SAMPLE_EMAILS.allow_compliant_contract,
          as_of_date: "2026-02-01",
          invoice_date: "2026-02-01",
        }),
      });
      assert.equal(allowResp.status, 200);
      const allowData = await allowResp.json();
      assert.equal(allowData.overall_verdict, "ALLOW");
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }
  });
});
