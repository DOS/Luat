/**
 * Repo-level Contract & Hygiene Test Suite for `examples/vn-accounting-einvoice-bridge` (Issue #613).
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  assertStrongSecret,
  createVnAccountingBridge,
  redactSecrets,
  resolveEinvoiceDecreeTimeline,
  sanitizeDvcqgSourceUrl,
  signDosLegalWatchPayload,
  validateApiBaseUrl,
  verifyDosLegalWatchWebhook,
} from "../examples/vn-accounting-einvoice-bridge/src/bridge.mjs";
import { createBridgeHttpServer } from "../examples/vn-accounting-einvoice-bridge/src/server.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "vn-accounting-einvoice-bridge");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|example|placeholder|demo_)[A-Za-z0-9_-]{12,}/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;
const FORBIDDEN_COMMITTED_PATH_RE =
  /(?:^|\/)(?:node_modules|__pycache__|vendor|dist|build|target|bin|obj)\//i;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/adapters.mjs",
  "src/bridge.mjs",
  "src/server.mjs",
  "src/cli.mjs",
  "samples/misa-amis-voucher.json",
  "samples/fast-accounting-batch.json",
  "samples/base-vn-approval-request.json",
  "test/vn-accounting-einvoice-bridge.test.mjs",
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

describe("examples/vn-accounting-einvoice-bridge repo-level contract & hygiene (Issue #613)", () => {
  it("ships all required files and valid zero-dependency package.json at 0.52.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/vn-accounting-einvoice-bridge/${rel}`,
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "vn-accounting-einvoice-bridge");
    assert.equal(pkg.version, "0.52.0");
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.dependencies, undefined, "Starter must omit runtime dependencies");
    assert.equal(pkg.devDependencies, undefined, "Starter must omit devDependencies");
  });

  it("enforces zero retired hosts, zero tenant_org_id, zero real keys, zero obsolete TTHC codes, and bilingual README parity", () => {
    for (const fullPath of collectFiles(STARTER_DIR)) {
      const rel = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
      assert.ok(!FORBIDDEN_COMMITTED_PATH_RE.test(rel), `Forbidden artifact committed: ${rel}`);
      const text = readFileSync(fullPath, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host law.dos.ai found in ${rel}`);
      assert.ok(!TENANT_ORG_ID_RE.test(text), `Server-bound tenant_org_id found in ${rel}`);
      assert.equal(text.match(REAL_API_KEY_RE), null, `Possible real dos_sk_ API key found in ${rel}`);
      assert.ok(!OBSOLETE_TTHC_CODE_RE.test(text), `Obsolete TTHC code found in ${rel}`);
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");
    assert.ok(readmeEn.includes("./README.vi.md"), "README.md missing switcher to ./README.vi.md");
    assert.ok(readmeVi.includes("./README.md"), "README.vi.md missing switcher to ./README.md");

    for (const doc of [readmeEn, readmeVi]) {
      assert.ok(doc.includes("https://api.dos.ai/v1/law"));
      assert.ok(doc.includes("https://dichvucong.gov.vn/"));
      assert.ok(doc.includes("X-DOS-Legal-Signature"));
      assert.ok(doc.includes("48/2024/QH15"));
      assert.ok(doc.includes("123/2020/NĐ-CP"));
      assert.ok(doc.includes("70/2025/NĐ-CP"));
      assert.ok(doc.includes("254/2026/NĐ-CP"));
      assert.ok(doc.includes("01/2021/NĐ-CP"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("1.001193"));
      assert.ok(doc.includes("1.004602"));
      assert.ok(doc.includes("2.002043"));
      assert.ok(/Not legal or tax advice/i.test(doc));
      assert.ok(/Không phải tư vấn pháp lý hoặc thuế/i.test(doc));
    }

    assert.ok(/Not legal or tax advice/i.test(BILINGUAL_DISCLAIMER.en));
    assert.ok(/Không phải tư vấn pháp lý hoặc thuế/i.test(BILINGUAL_DISCLAIMER.vi));
  });

  it("verifies security guards, .env.example placeholder rejection, offline bridge contract, and CLI demo", async () => {
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateApiBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateApiBaseUrl("http://169.254.169.254/v1/law", { allowLoopbackHttp: true }));
    assert.equal(
      sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home?ma_thu_tuc=1.001193"),
      "https://dichvucong.gov.vn/p/home?ma_thu_tuc=1.001193",
    );
    assert.equal(sanitizeDvcqgSourceUrl("https://evil.example.com/p/home"), null);

    const redacted = redactSecrets("Bearer dos_sk_mock_99999999");
    assert.ok(!redacted.includes("dos_sk_mock_99999999"));

    const envSecretLines = readFileSync(join(STARTER_DIR, ".env.example"), "utf8")
      .split(/\r?\n/)
      .filter((line) => /^[A-Z0-9_]*SECRET=/.test(line));
    assert.equal(envSecretLines.length, 4);
    for (const line of envSecretLines) {
      assert.throws(() => assertStrongSecret(line.slice(line.indexOf("=") + 1).trim()));
    }

    // Timing-safe DOS Legal Watch webhook verification
    const secret = "dos_whsec_repo_contract_613_8b2d4e6f1a3c5970";
    const nowMs = Date.parse("2026-07-15T10:00:00Z");
    const ts = Math.floor(nowMs / 1000);
    const deliveryId = "01950000-0000-7000-8000-000000000613";
    const rawBody = JSON.stringify({ event_type: "legal.document.amended", delivery_id: deliveryId });
    const sig = signDosLegalWatchPayload(secret, ts, rawBody);

    assert.equal(
      verifyDosLegalWatchWebhook({
        secret,
        rawBody,
        headers: {
          "X-DOS-Legal-Timestamp": String(ts),
          "X-DOS-Legal-Delivery-Id": deliveryId,
          "X-DOS-Legal-Signature": sig,
        },
        nowMs,
      }).ok,
      true,
    );

    // Decree 254/2026/NĐ-CP timeline + offline bridge check across all 3 platforms
    assert.equal(resolveEinvoiceDecreeTimeline("2026-07-01").operative_einvoice_decree, "254/2026/NĐ-CP");

    const bridge = createVnAccountingBridge({ offline: true });
    const misa = await bridge.handlePlatformEvent(
      "misa_amis",
      JSON.parse(readFileSync(join(STARTER_DIR, "samples/misa-amis-voucher.json"), "utf8")),
      { nowMs },
    );
    assert.equal(misa.decision, "HOLD");
    assert.equal(misa.cashless_gate.threshold_vnd, 5_000_000);

    const server = createBridgeHttpServer({ offline: true });
    await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    try {
      const { port } = server.address();
      const health = await fetch(`http://127.0.0.1:${port}/healthz`);
      assert.equal(health.status, 200);
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }

    const cliRun = spawnSync(
      process.execPath,
      [join(STARTER_DIR, "src/cli.mjs"), "--offline"],
      { encoding: "utf8" },
    );
    assert.equal(cliRun.status, 0, `CLI failed: ${cliRun.stderr}`);
    assert.ok(cliRun.stdout.includes("[offline_demo]"));
    assert.ok(cliRun.stdout.includes("Disclaimer (EN):"));
    assert.ok(cliRun.stdout.includes("Miễn trừ (VI):"));
  });
});
