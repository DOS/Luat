import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  assertStrongSecret,
  redactSecrets,
  runCompliancePipeline,
  sanitizeDvcqgSourceUrl,
  signDosLegalWatchPayload,
  validateApiBaseUrl,
  verifyDosLegalWatchWebhook,
} from "../examples/erp-sap-netsuite-adapter/src/adapter.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "erp-sap-netsuite-adapter");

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
  "compliance-sample.example.json",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/normalizers.mjs",
  "src/adapter.mjs",
  "src/cli.mjs",
  "test/sap-netsuite-adapter.test.mjs",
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

describe("examples/erp-sap-netsuite-adapter repo-level contract & hygiene", () => {
  it("contains all required starter files and valid zero-dependency package.json at 0.55.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/erp-sap-netsuite-adapter/${rel}`,
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "erp-sap-netsuite-adapter");
    assert.equal(pkg.version, "0.55.0");
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.dependencies, undefined, "Starter must omit runtime dependencies");
    assert.equal(pkg.devDependencies, undefined, "Starter must omit devDependencies");
  });

  it("enforces zero retired hosts, zero tenant_org_id, zero real keys, zero obsolete TTHC codes, and bilingual README parity", () => {
    const files = collectFiles(STARTER_DIR);
    for (const fullPath of files) {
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
      assert.ok(doc.includes("1.001193"));
      assert.ok(doc.includes("1.004602"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
    }
    assert.ok(/Not legal advice/i.test(readmeEn));
    assert.ok(/Không phải tư vấn pháp lý/i.test(readmeVi));
  });

  it("verifies security guards, timing-safe HMAC, #545 offline dry-run, and CLI execution", async () => {
    // Allowlists & SSRF guards
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateApiBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateApiBaseUrl("http://169.254.169.254/v1/law", { allowLoopbackHttp: true }));
    assert.equal(
      sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home?ma_thu_tuc=1.001193"),
      "https://dichvucong.gov.vn/p/home?ma_thu_tuc=1.001193",
    );
    assert.equal(sanitizeDvcqgSourceUrl("https://evil.example.com/p/home"), null);

    // Secret redaction & .env.example placeholder rejection
    const redacted = redactSecrets("Bearer dos_sk_mock_99999999 B1SESSION=abc12345");
    assert.ok(!redacted.includes("dos_sk_mock_99999999"));
    assert.ok(!redacted.includes("abc12345"));
    const envLines = readFileSync(join(STARTER_DIR, ".env.example"), "utf8")
      .split(/\r?\n/)
      .filter((line) => /^[A-Z0-9_]*SECRET=/.test(line));
    assert.equal(envLines.length, 3);
    for (const line of envLines) {
      assert.throws(() => assertStrongSecret(line.slice(line.indexOf("=") + 1).trim()));
    }

    // Timing-safe X-DOS-Legal-Signature + ±300s replay guard
    const secret = "dos_whsec_repo_contract_test_7b4e9a1c3f6028d5";
    const nowMs = Date.parse("2026-07-01T12:00:00Z");
    const ts = Math.floor(nowMs / 1000);
    const deliveryId = "01950000-0000-7000-8000-000000000566";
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

    assert.equal(
      verifyDosLegalWatchWebhook({
        secret,
        rawBody,
        headers: {
          "X-DOS-Legal-Timestamp": String(ts - 305),
          "X-DOS-Legal-Delivery-Id": deliveryId,
          "X-DOS-Legal-Signature": signDosLegalWatchPayload(secret, ts - 305, rawBody),
        },
        nowMs,
      }).code,
      "WEBHOOK_REPLAY_EXPIRED",
    );

    // Offline dry-run pipeline & #545 parity
    const manifest = JSON.parse(
      readFileSync(join(STARTER_DIR, "compliance-sample.example.json"), "utf8"),
    );
    const report = await runCompliancePipeline({
      manifest,
      offline: true,
      nowMs,
    });
    assert.equal(report.mode, "offline_dry_run");
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);
    assert.equal(report.counts.tthc_drift_alerts, 1);

    const drifted = report.tthc_results.find((p) => p.code === "2.002043")?.result?.data;
    assert.ok(drifted?.has_drift_alert);
    assert.ok(drifted.drift_alerts[0].drift_message.includes("168/2025/NĐ-CP"));

    // Verify source markers required for ERP adapters
    const combinedSrc = ["src/security.mjs", "src/normalizers.mjs", "src/adapter.mjs"]
      .map((f) => readFileSync(join(STARTER_DIR, f), "utf8"))
      .join("\n");
    assert.match(combinedSrc, /\bvalidateApiBaseUrl\b/);
    assert.match(combinedSrc, /redirect:\s*["']error["']/);
    assert.match(combinedSrc, /\bredactSecrets\b/);
    assert.match(combinedSrc, /decision:\s*["']HOLD["']/);
    assert.match(combinedSrc, /\bblock_posting\b/);
    assert.match(combinedSrc, /\btimingSafeEqual\b/);
    assert.ok(combinedSrc.includes("https://anle.toaan.gov.vn/"));

    // Run CLI offline dry-run
    const cliRun = spawnSync(
      process.execPath,
      [
        join(STARTER_DIR, "src/cli.mjs"),
        "--offline",
        "--input",
        join(STARTER_DIR, "compliance-sample.example.json"),
      ],
      { encoding: "utf8" },
    );
    assert.equal(cliRun.status, 0, `CLI failed: ${cliRun.stderr}`);
    assert.ok(cliRun.stdout.includes("[offline_dry_run]"));
    assert.ok(cliRun.stdout.includes("Disclaimer (EN):"));
    assert.ok(cliRun.stdout.includes("Miễn trừ (VI):"));
  });
});
