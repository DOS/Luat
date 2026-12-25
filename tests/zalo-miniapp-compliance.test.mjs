/**
 * Repo-level Contract & Hygiene Test Suite for `examples/zalo-miniapp-compliance` (Issue #590).
 *
 * Verifies:
 * 1. Exact file layout, `package.json` @ `0.48.0` (matching repo SDK version), zero runtime
 *    and dev dependencies, `Apache-2.0` license, Node.js >= 20 ESM, valid `app-config.json`.
 * 2. Zero retired hosts (`law.dos.ai`), zero `tenant_org_id`, zero obsolete TTHC codes,
 *    and zero hardcoded real secrets across the starter directory.
 * 3. Strict UI CSP/XSS hygiene: zero `innerHTML`, `outerHTML`, `document.write`, `eval`,
 *    `new Function`, inline `on*=` handlers, `javascript:` URIs, or external CDN URLs.
 * 4. Canonical EN & VI non-legal/non-tax/non-professional advice disclaimers across docs,
 *    `app-config.json`, `src/security.mjs`, and `public/app.js`.
 * 5. End-to-end offline BFF + `ZaloComplianceClient` parity across HS/21-FTA, DVCQG TTHC
 *    `#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` drift, and Law 48/2024/QH15 5M VND gate.
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { createBffServer } from "../examples/zalo-miniapp-compliance/src/bff-server.mjs";
import {
  MiniAppSecurityError,
  ZaloComplianceClient,
} from "../examples/zalo-miniapp-compliance/src/miniapp-client.mjs";
import {
  BILINGUAL_DISCLAIMER,
  HS_TARIFF_REGIMES,
  STRICT_CSP_HEADER,
} from "../examples/zalo-miniapp-compliance/src/security.mjs";
import {
  classifyUiRiskTone,
  DISCLAIMERS,
  parseStrictNumericInput,
  sanitizeUiExternalHref,
} from "../examples/zalo-miniapp-compliance/public/app.js";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "zalo-miniapp-compliance");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_FIELD_RE = /\btenant_org_id\b/i;
const REAL_SECRET_RE = /\bdos_sk_[A-Za-z0-9]{20,}\b/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;

const EN_DISCLAIMER =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

const VI_DISCLAIMER =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

const REQUIRED_FILES = [
  "package.json",
  "app-config.json",
  ".env.example",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/fixtures.mjs",
  "src/miniapp-client.mjs",
  "src/bff-server.mjs",
  "src/cli.mjs",
  "public/index.html",
  "public/styles.css",
  "public/app.js",
  "test/zalo-miniapp-compliance.test.mjs",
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

describe("examples/zalo-miniapp-compliance repo-level contract (Issue #590)", () => {
  it("ships all required files, zero-dependency package.json at 0.48.0, and valid Zalo app-config.json", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/zalo-miniapp-compliance/${rel}`
      );
    }

    const tsPkg = JSON.parse(readFileSync(join(REPO_ROOT, "sdks/typescript/package.json"), "utf8"));
    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.version, tsPkg.version);
    assert.equal(pkg.version, "0.48.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0);
    assert.equal(Object.keys(pkg.devDependencies || {}).length, 0);

    const appConfig = JSON.parse(readFileSync(join(STARTER_DIR, "app-config.json"), "utf8"));
    assert.equal(appConfig.dosCompliance?.allowClientApiKey, false);
    assert.equal(appConfig.dosCompliance?.starterVersion, "0.48.0");
    assert.equal(appConfig.dosCompliance?.disclaimers?.en, EN_DISCLAIMER);
    assert.equal(appConfig.dosCompliance?.disclaimers?.vi, VI_DISCLAIMER);
    assert.equal(HS_TARIFF_REGIMES.length, 21);
  });

  it("enforces zero retired hosts, zero tenant_org_id, zero obsolete TTHC codes, and zero XSS/CDN sinks", () => {
    for (const file of collectFiles(STARTER_DIR)) {
      const content = readFileSync(file, "utf8");
      assert.equal(RETIRED_HOST_RE.test(content), false, `Retired host found in ${file}`);
      assert.equal(TENANT_FIELD_RE.test(content), false, `tenant_org_id found in ${file}`);
      assert.equal(OBSOLETE_TTHC_CODE_RE.test(content), false, `Obsolete TTHC code found in ${file}`);
      assert.equal(REAL_SECRET_RE.test(content), false, `Possible hardcoded secret found in ${file}`);
    }

    const html = readFileSync(join(STARTER_DIR, "public/index.html"), "utf8");
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "public/index.html must not contain inline event handlers");
    assert.doesNotMatch(html, /javascript:/i, "public/index.html must not contain javascript: URIs");
    assert.doesNotMatch(
      html,
      /<(?:script|link)[^>]+(?:src|href)\s*=\s*["']https?:\/\//i,
      "public/index.html must not load external CDNs"
    );

    for (const rel of ["public/app.js", "src/miniapp-client.mjs"]) {
      const src = readFileSync(join(STARTER_DIR, rel), "utf8");
      assert.doesNotMatch(
        src,
        /\beval\s*\(|\bnew\s+Function\b|\.innerHTML\b|\.outerHTML\b|\bdocument\.write\b/,
        `${rel} must not use dangerous XSS/eval sinks`
      );
    }

    assert.equal(classifyUiRiskTone("HOLD"), "tone-danger");
    assert.equal(classifyUiRiskTone("REFUSE"), "tone-danger");
    assert.equal(classifyUiRiskTone("VERIFY_CASHLESS_AND_GDT"), "tone-warn");
    assert.equal(sanitizeUiExternalHref("https://dichvucong.gov.vn/p/home"), "https://dichvucong.gov.vn/p/home");
    assert.equal(sanitizeUiExternalHref("https://luat.app/law/vn/nd/2025/168-nd-cp"), "https://luat.app/law/vn/nd/2025/168-nd-cp");
    assert.equal(sanitizeUiExternalHref("https://www.vbpl.vn/TW/Pages/vbpq-toanvan.aspx"), "https://www.vbpl.vn/TW/Pages/vbpq-toanvan.aspx");
    assert.equal(sanitizeUiExternalHref("https://evil.example.com/"), null);
    assert.equal(sanitizeUiExternalHref("javascript:alert(1)"), null);
    assert.equal(parseStrictNumericInput("6500000", "Amount"), 6500000);
    assert.throws(() => parseStrictNumericInput("6,500,000", "Amount"));
    assert.throws(() => parseStrictNumericInput("abc", "Amount"));
    assert.throws(() => parseStrictNumericInput("", "CIF", { required: true, positive: true }));
  });

  it("includes canonical bilingual EN & VI non-legal/non-tax disclaimers and required legal anchors", () => {
    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");

    for (const doc of [readmeEn, readmeVi]) {
      assert.ok(doc.includes(EN_DISCLAIMER));
      assert.ok(doc.includes(VI_DISCLAIMER));
      assert.ok(doc.includes("https://api.dos.ai/v1/law"));
      assert.ok(doc.includes("https://dichvucong.gov.vn/"));
      assert.ok(doc.includes("https://luat.app/"));
      assert.ok(doc.includes("1.001193"));
      assert.ok(doc.includes("1.004602"));
      assert.ok(doc.includes("2.002043"));
      assert.ok(doc.includes("01/2021/NĐ-CP"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("48/2024/QH15"));
      assert.ok(doc.includes("5,000,000") || doc.includes("5.000.000"));
    }

    assert.equal(BILINGUAL_DISCLAIMER.en, EN_DISCLAIMER);
    assert.equal(BILINGUAL_DISCLAIMER.vi, VI_DISCLAIMER);
    assert.equal(DISCLAIMERS.en, EN_DISCLAIMER);
    assert.equal(DISCLAIMERS.vi, VI_DISCLAIMER);
    assert.ok(STRICT_CSP_HEADER.includes("script-src 'self'"));
  });

  it("verifies offline BFF + ZaloComplianceClient end-to-end compliance contract", async () => {
    assert.throws(
      () => new ZaloComplianceClient({ baseUrl: "https://bff.example.com", apiKey: "dos_sk_forbidden" }),
      MiniAppSecurityError
    );

    const server = createBffServer({ offline: true });
    await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const { port } = server.address();
    try {
      const client = new ZaloComplianceClient({ baseUrl: `http://127.0.0.1:${port}` });
      const calc = await client.calculateHsTariff({
        hs_code: "33049930",
        cif_value: 45_000_000,
        currency: "VND",
        regime: "AKFTA",
        as_of: "2026-12-24",
      });
      assert.equal(calc.ok, true);
      assert.equal(calc.data.co_form, "Form AK");

      const tthc = await client.getProcedure("2.002043", { asOfDate: "2026-12-24" });
      assert.equal(tthc.data.has_drift_alert, true);
      assert.ok(tthc.data.drift_alerts[0].drift_message.includes("168/2025/NĐ-CP"));

      const inv = await client.checkInvoiceRisk({
        tax_code: "0101234567",
        invoice_date: "2026-12-24",
        invoice_amount_vnd: 6_500_000,
      });
      assert.equal(inv.decision, "VERIFY_CASHLESS_AND_GDT");
      assert.equal(inv.cashless_gate.threshold_vnd, 5_000_000);
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }
  });
});
