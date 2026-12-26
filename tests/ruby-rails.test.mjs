/**
 * Repo-level Contract & Hygiene Test Suite for `examples/ruby-rails` (Issue #651).
 *
 * Wave v0.51.0 Stage A disjoint scope: this PR intentionally touches only
 * `examples/ruby-rails/**` and `tests/ruby-rails.test.mjs`. Wiring this suite
 * (with `ruby/setup-ruby` and `REQUIRE_RUBY_TESTS=1`) into `.github/workflows/ci.yml`
 * and syncing `examples/README.md` / `README*.md` / `docs/**` is owned by Stage B (#654).
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "ruby-rails");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|example|placeholder|demo_)[A-Za-z0-9_-]{12,}/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;
const CLOSED_CORE_LEAK_RE = /\bdos-core\b|\bsupabase_service_role_key\b|\bpostgres:\/\/[^\s]+@/i;
const FORBIDDEN_COMMITTED_PATH_RE =
  /(?:^|\/)(?:vendor|bundle|tmp|log|node_modules|Gemfile|Gemfile\.lock)\b/i;

const REQUIRED_FILES = [
  ".env.example",
  "README.md",
  "README.vi.md",
  "bin/demo_server",
  "lib/dos_law_rails.rb",
  "lib/dos_law_rails/version.rb",
  "lib/dos_law_rails/security.rb",
  "lib/dos_law_rails/webhook_replay_cache.rb",
  "lib/dos_law_rails/webhook_verifier.rb",
  "lib/dos_law_rails/compliance_guard.rb",
  "lib/dos_law_rails/rack_webhook_middleware.rb",
  "lib/dos_law_rails/demo_server.rb",
  "templates/config/initializers/dos_law.rb",
  "templates/app/controllers/dos_legal_webhooks_controller.rb",
  "test/run_tests.rb",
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

function findRuby32Plus() {
  const candidates = [
    process.env.RUBY_BIN,
    "ruby",
    "/opt/homebrew/opt/ruby/bin/ruby",
    "/usr/local/opt/ruby/bin/ruby",
  ].filter(Boolean);
  for (const bin of candidates) {
    const res = spawnSync(bin, ["-e", "puts RUBY_VERSION"], { encoding: "utf8" });
    if (res.status !== 0) continue;
    const ver = res.stdout.trim();
    const parts = ver.split(".").map((n) => Number.parseInt(n, 10));
    if (parts.length >= 2 && (parts[0] > 3 || (parts[0] === 3 && parts[1] >= 2))) {
      return { bin, version: ver };
    }
  }
  return null;
}

describe("examples/ruby-rails repo-level contract & hygiene (Issue #651)", () => {
  it("ships all required files, Apache-2.0, VERSION 0.54.0 anchor, and zero external gem manifests", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/ruby-rails/${rel}`,
      );
    }

    const versionFile = readFileSync(join(STARTER_DIR, "lib/dos_law_rails/version.rb"), "utf8");
    assert.match(versionFile, /VERSION\s*=\s*"0\.54\.0"/, "version.rb must anchor VERSION = '0.54.0'");
    assert.match(versionFile, /LICENSE\s*=\s*"Apache-2\.0"/, "version.rb must declare Apache-2.0");

    assert.ok(!existsSync(join(STARTER_DIR, "Gemfile")), "Zero-dependency starter must not ship Gemfile");
    assert.ok(!existsSync(join(STARTER_DIR, "Gemfile.lock")), "Zero-dependency starter must not ship Gemfile.lock");
  });

  it("enforces zero retired hosts, zero tenant_org_id, zero real keys, zero obsolete TTHC codes, zero Closed-Core leakage, and zero webrick require", () => {
    const files = collectFiles(STARTER_DIR);
    for (const fullPath of files) {
      const rel = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
      assert.ok(!FORBIDDEN_COMMITTED_PATH_RE.test(rel), `Forbidden file/artifact committed: ${rel}`);

      const text = readFileSync(fullPath, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host law.dos.ai found in ${rel}`);
      assert.ok(!TENANT_ORG_ID_RE.test(text), `Server-bound tenant_org_id found in ${rel}`);
      assert.equal(text.match(REAL_API_KEY_RE), null, `Possible real dos_sk_ API key found in ${rel}`);
      assert.ok(!OBSOLETE_TTHC_CODE_RE.test(text), `Obsolete TTHC code found in ${rel}`);
      assert.ok(!CLOSED_CORE_LEAK_RE.test(text), `Possible Closed-Core leakage found in ${rel}`);
      if (fullPath.endsWith(".rb")) {
        assert.ok(
          !/^\s*require\s+["']webrick["']/m.test(text),
          `${rel} must not require removed stdlib gem 'webrick'`,
        );
      }
    }
  });

  it("ships bilingual README.md and README.vi.md with plain EN/VI disclaimers and canonical Vietnam legal anchors", () => {
    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");

    assert.ok(readmeEn.includes("./README.vi.md"), "README.md missing switcher to ./README.vi.md");
    assert.ok(readmeVi.includes("./README.md"), "README.vi.md missing switcher to ./README.md");

    for (const doc of [readmeEn, readmeVi]) {
      assert.ok(doc.includes("https://api.dos.ai/v1/law"));
      assert.ok(doc.includes("https://dichvucong.gov.vn/"));
      assert.ok(doc.includes("https://hoadondientu.gdt.gov.vn/"));
      assert.ok(doc.includes("X-DOS-Legal-Signature"));
      assert.ok(doc.includes("EXECUTION_GATE_BLOCKED"));
      assert.ok(doc.includes("48/2024/QH15"));
      assert.ok(doc.includes("5,000,000"));
      assert.ok(doc.includes("01/2021/NĐ-CP"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("2.002043") && doc.includes("Đăng ký thành lập doanh nghiệp"));
      assert.ok(doc.includes("1.001193") && doc.includes("Đăng ký khai sinh"));
      assert.ok(doc.includes("1.004602") && doc.includes("lữ hành quốc tế"));
      assert.ok(/Not legal or tax advice/i.test(doc), "Missing plain EN non-legal/non-tax advice disclaimer");
      assert.ok(/Không phải tư vấn pháp lý hoặc thuế/i.test(doc), "Missing plain VI non-legal/non-tax advice disclaimer");
    }
  });

  it("implements enterprise starter security & compliance markers across lib/dos_law_rails/*.rb", () => {
    const libFiles = collectFiles(join(STARTER_DIR, "lib")).filter((f) => f.endsWith(".rb"));
    const combined = libFiles.map((f) => readFileSync(f, "utf8")).join("\n");

    assert.match(combined, /\bDosLawWebhookVerifier\b/);
    assert.match(combined, /\bWebhookReplayCache\b/);
    assert.match(combined, /\bRackWebhookMiddleware\b/);
    assert.match(combined, /\bLegalComplianceGuard\b/);
    assert.match(combined, /\bDemoServer\b/);
    assert.ok(combined.includes("EXECUTION_GATE_BLOCKED"));
    assert.ok(combined.includes("VBHN") && combined.includes("consolidated_legal_doc_ref?"));
    assert.ok(combined.includes("impact_basis") && combined.includes("unmapped_text_change"));
    assert.ok(combined.includes("operative_amending_acts"));
    assert.ok(combined.includes("normalize_hs_code_input") && combined.includes("hs_fta_regime?"));
    assert.ok(combined.includes("valid_procedure_code_or_slug?") && combined.includes("valid_dvcqg_source_url?"));
    assert.ok(combined.includes("HOLD_DRIFT_DETECTED") && combined.includes("TTHC_LEGAL_BASIS_DRIFT"));
    assert.ok(combined.includes("fixed_length_secure_compare"));
    assert.ok(combined.includes("413") && combined.includes("PAYLOAD_TOO_LARGE"));
    assert.ok(combined.includes("no-store") && combined.includes("nosniff"));
  });

  it("passes Ruby syntax checks and pure-stdlib Minitest suite when Ruby >= 3.2 is installed", (t) => {
    const ruby = findRuby32Plus();
    if (!ruby) {
      if (process.env.REQUIRE_RUBY_TESTS === "1") {
        assert.fail("Ruby >= 3.2 is required when REQUIRE_RUBY_TESTS=1");
      }
      t.skip("Ruby >= 3.2 not installed in this environment");
      return;
    }

    const rbFiles = collectFiles(STARTER_DIR).filter((f) => f.endsWith(".rb") || f.endsWith("/bin/demo_server"));
    assert.ok(rbFiles.length >= 10, `Expected >= 10 Ruby files, found ${rbFiles.length}`);
    for (const file of rbFiles) {
      const check = spawnSync(ruby.bin, ["-c", file], { encoding: "utf8" });
      assert.equal(
        check.status,
        0,
        `Ruby syntax check failed for ${relative(REPO_ROOT, file)}: ${check.stderr}`,
      );
    }

    const suite = spawnSync(ruby.bin, [join(STARTER_DIR, "test/run_tests.rb")], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.equal(
      suite.status,
      0,
      `Ruby Minitest suite failed (ruby ${ruby.version}):\nSTDOUT:\n${suite.stdout}\nSTDERR:\n${suite.stderr}`,
    );
    assert.match(suite.stdout, /0 failures, 0 errors/);
  });
});
