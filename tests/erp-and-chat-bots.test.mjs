import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const WAVE_019_STARTERS = [
  {
    name: "MISA AMIS / meInvoice & Bravo ERP Webhook Adapter",
    dir: "examples/erp-misa-bravo-adapter",
    kind: "erp-node",
    sourceExts: [".mjs"],
    ssrfPattern: /\bvalidateApiBaseUrl\b/,
    redirectPattern: /redirect:\s*["']error["']/,
    redactionPattern: /\bredactSecrets\b/,
    holdPattern: /decision:\s*["']HOLD["']/,
  },
  {
    name: "Odoo 17/18 Vietnam Localization (l10n_vn) Legal Risk & Watch Bridge",
    dir: "examples/erp-odoo-vn",
    kind: "erp-python",
    sourceExts: [".py", ".py.example"],
    ssrfPattern: /\bvalidate_base_url\b/,
    redirectPattern: /\bHTTPRedirectHandler\b/,
    redactionPattern: /\bredact_text\b/,
    holdPattern: /decision\s*=\s*["']HOLD["']/,
  },
  {
    name: "Zalo OA Vietnamese Law Bot",
    dir: "examples/zalo-oa-law-bot",
    kind: "chat-bot",
    pkgName: "zalo-oa-law-bot",
    sourceExts: [".ts"],
    redactionPattern: /\bredactSecrets\b/,
    holdPattern: /\bHOLD\b/,
    commandPatterns: [/\/anle\b/, /\/mst\b/, /\/hoadon\b/],
  },
  {
    name: "Slack & Lark/Feishu Vietnamese Law Bot",
    dir: "examples/slack-lark-law-bot",
    kind: "chat-bot",
    pkgName: "slack-lark-law-bot",
    sourceExts: [".ts"],
    ssrfPattern: /\bisAllowedSlackResponseUrl\b/,
    redirectPattern: /redirect:\s*["']error["']/,
    redactionPattern: /\bredactSecrets\b/,
    holdPattern: /\bHOLD\b/,
    commandPatterns: [/["']anle["']/, /["']mst["']/, /["']hoadon["']/],
  },
  {
    name: "Telegram Vietnamese Law Bot",
    dir: "examples/telegram-law-bot",
    kind: "chat-bot",
    pkgName: "telegram-law-bot",
    sourceExts: [".ts"],
    redactionPattern: /\bredactSecrets\b/,
    holdPattern: /\bHOLD\b/,
    commandPatterns: [/\/anle\b/, /\/mst\b/, /\/hoadon\b/],
  },
];

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|secret_token_9999\b|example|placeholder|demo_|fake_test_key\b)[A-Za-z0-9_-]{12,}/;
const FORBIDDEN_COMMITTED_PATH_RE =
  /(?:^|\/)(?:node_modules|__pycache__|vendor|dist|build|target|bin|obj)\/|(?:^|\/)Cargo\.lock$|\.class$|\.pyc$/i;

function walkFiles(dirPath, skipBuildDirs = false) {
  const results = [];
  if (!existsSync(dirPath)) return results;
  for (const entry of readdirSync(dirPath)) {
    const full = join(dirPath, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (
        skipBuildDirs &&
        /^(?:node_modules|__pycache__|vendor|dist|build|target|bin|obj)$/.test(entry)
      ) {
        continue;
      }
      results.push(...walkFiles(full, skipBuildDirs));
    } else {
      results.push(full);
    }
  }
  return results;
}

function getCommittedFiles(relDir) {
  const gitRes = spawnSync("git", ["ls-files", relDir], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  if (gitRes.status === 0 && gitRes.stdout.trim().length > 0) {
    return gitRes.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }
  return walkFiles(join(REPO_ROOT, relDir), false).map((full) =>
    relative(REPO_ROOT, full).replace(/\\/g, "/")
  );
}

describe("Wave v0.19.0 Vietnam ERP Adapters & Chat-Bot Upgrades hygiene & security parity", () => {
  it("all 5 starters have non-empty bilingual README.md and README.vi.md with switchers and canonical endpoints", () => {
    for (const starter of WAVE_019_STARTERS) {
      for (const [readmeName, expectedSwitcher] of [
        ["README.md", "./README.vi.md"],
        ["README.vi.md", "./README.md"],
      ]) {
        const readmePath = join(REPO_ROOT, starter.dir, readmeName);
        assert.ok(
          existsSync(readmePath),
          `Missing ${starter.dir}/${readmeName} for ${starter.name}`
        );
        const content = readFileSync(readmePath, "utf8").trim();
        assert.ok(
          content.length >= 200,
          `${starter.dir}/${readmeName} is unexpectedly short (${content.length} chars)`
        );
        assert.ok(
          content.includes(expectedSwitcher),
          `${starter.dir}/${readmeName} missing bilingual language switcher (${expectedSwitcher})`
        );
        assert.ok(
          content.includes("https://api.dos.ai/v1/law"),
          `${starter.dir}/${readmeName} must reference canonical https://api.dos.ai/v1/law`
        );
      }
    }
  });

  it("validates manifest schemas, version parity, and zero third-party runtime dependencies across all 5 starters", () => {
    const canonicalSdkVersion = JSON.parse(
      readFileSync(join(REPO_ROOT, "sdks/typescript/package.json"), "utf8")
    ).version;

    // 1. MISA AMIS / meInvoice & Bravo ERP adapter (zero deps)
    const misaPkg = JSON.parse(
      readFileSync(join(REPO_ROOT, "examples/erp-misa-bravo-adapter/package.json"), "utf8")
    );
    assert.equal(misaPkg.name, "erp-misa-bravo-adapter");
    assert.equal(misaPkg.license, "Apache-2.0");
    assert.equal(misaPkg.type, "module");
    assert.equal(misaPkg.private, true);
    assert.equal(misaPkg.version, canonicalSdkVersion);
    assert.equal(
      misaPkg.dependencies,
      undefined,
      "erp-misa-bravo-adapter must have zero runtime dependencies"
    );
    assert.equal(
      misaPkg.devDependencies,
      undefined,
      "erp-misa-bravo-adapter must have zero devDependencies"
    );

    // 2. Odoo 17/18 Vietnam Localization starter (pure Python 3.11+ stdlib)
    for (const forbiddenPyManifest of [
      "requirements.txt",
      "pyproject.toml",
      "Pipfile",
      "poetry.lock",
    ]) {
      assert.ok(
        !existsSync(join(REPO_ROOT, "examples/erp-odoo-vn", forbiddenPyManifest)),
        `examples/erp-odoo-vn must remain zero-dependency stdlib without ${forbiddenPyManifest}`
      );
    }
    const odooManifest = readFileSync(
      join(REPO_ROOT, "examples/erp-odoo-vn/odoo_addon_example/__manifest__.py.example"),
      "utf8"
    );
    assert.ok(
      odooManifest.includes('"Apache-2.0"'),
      "examples/erp-odoo-vn addon manifest must declare Apache-2.0 license"
    );
    assert.ok(
      odooManifest.includes("https://api.dos.ai/v1/law"),
      "examples/erp-odoo-vn addon manifest must reference https://api.dos.ai/v1/law"
    );
    const odooBridge = readFileSync(
      join(REPO_ROOT, "examples/erp-odoo-vn/odoo_dos_law_bridge.py"),
      "utf8"
    );
    assert.ok(
      odooBridge.includes(`dos-law-odoo-vn-starter/${canonicalSdkVersion}`),
      `examples/erp-odoo-vn/odoo_dos_law_bridge.py USER_AGENT must match version ${canonicalSdkVersion}`
    );

    // 3-5. Zalo OA, Slack/Lark, Telegram chat bots (only @dos.ai/law as runtime dependency)
    for (const bot of WAVE_019_STARTERS.filter((s) => s.kind === "chat-bot")) {
      const pkg = JSON.parse(
        readFileSync(join(REPO_ROOT, bot.dir, "package.json"), "utf8")
      );
      assert.equal(pkg.name, bot.pkgName);
      assert.equal(pkg.license, "Apache-2.0");
      assert.equal(pkg.type, "module");
      assert.equal(pkg.private, true);
      assert.equal(pkg.version, canonicalSdkVersion);
      const depKeys = Object.keys(pkg.dependencies ?? {});
      assert.deepEqual(
        depKeys,
        ["@dos.ai/law"],
        `${bot.dir}/package.json must only depend on @dos.ai/law (zero third-party runtime deps), found ${JSON.stringify(depKeys)}`
      );
      assert.equal(
        pkg.dependencies["@dos.ai/law"],
        `^${canonicalSdkVersion}`,
        `${bot.dir}/package.json @dos.ai/law dependency must match ^${canonicalSdkVersion}`
      );
    }
  });

  it("enforces zero retired law.dos.ai refs, zero tenant_org_id, zero real dos_sk_ keys, and zero committed build/vendor artifacts", () => {
    for (const starter of WAVE_019_STARTERS) {
      const committed = getCommittedFiles(starter.dir);
      assert.ok(
        committed.length > 0,
        `Expected tracked/source files under ${starter.dir}`
      );
      for (const relPath of committed) {
        assert.ok(
          !FORBIDDEN_COMMITTED_PATH_RE.test(relPath),
          `Forbidden build/vendor artifact committed in ${starter.dir}: ${relPath}`
        );
      }

      const files = walkFiles(join(REPO_ROOT, starter.dir), true);
      for (const fullPath of files) {
        const relPath = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
        const content = readFileSync(fullPath, "utf8");
        assert.ok(
          !RETIRED_HOST_RE.test(content),
          `${relPath} contains retired law.dos.ai reference`
        );
        assert.ok(
          !TENANT_ORG_ID_RE.test(content),
          `${relPath} must never expose server-bound tenant_org_id`
        );
        const keyMatch = content.match(REAL_API_KEY_RE);
        assert.equal(
          keyMatch,
          null,
          `${relPath} appears to contain a hardcoded real API key: ${keyMatch?.[0]}`
        );
      }
    }
  });

  it("all 5 starters implement SSRF/redirect guards, secret redaction, fail-closed HOLD, anle.toaan.gov.vn validation, and /anle+/mst+/hoadon parity", () => {
    for (const starter of WAVE_019_STARTERS) {
      const sourceFiles = walkFiles(join(REPO_ROOT, starter.dir), true).filter((f) => {
        const rel = relative(join(REPO_ROOT, starter.dir), f).replace(/\\/g, "/");
        if (/(?:^|\/)(?:test|tests)\/|^test_.*\.py$/i.test(rel)) return false;
        return starter.sourceExts.some((ext) => f.endsWith(ext));
      });
      assert.ok(
        sourceFiles.length > 0,
        `Expected source files matching ${starter.sourceExts.join(", ")} in ${starter.dir}`
      );
      const combined = sourceFiles.map((f) => readFileSync(f, "utf8")).join("\n");

      if (starter.ssrfPattern) {
        assert.match(
          combined,
          starter.ssrfPattern,
          `${starter.dir} missing SSRF endpoint guard marker`
        );
      }
      if (starter.redirectPattern) {
        assert.match(
          combined,
          starter.redirectPattern,
          `${starter.dir} missing HTTP redirect blocking guard`
        );
      }
      assert.match(
        combined,
        starter.redactionPattern,
        `${starter.dir} missing secret redaction marker`
      );
      assert.match(
        combined,
        starter.holdPattern,
        `${starter.dir} missing fail-closed HOLD decision marker`
      );
      assert.ok(
        combined.includes("https://anle.toaan.gov.vn/"),
        `${starter.dir} must strictly verify official TANDTC precedent portal URL (https://anle.toaan.gov.vn/)`
      );

      if (starter.kind === "erp-node" || starter.kind === "erp-python") {
        assert.ok(
          combined.includes("block_posting"),
          `${starter.dir} must expose fail-closed block_posting gate flag`
        );
        assert.ok(
          /x-dos-(?:legal-)?signature/i.test(combined) &&
            /\b(?:timingSafeEqual|compare_digest)\b/.test(combined),
          `${starter.dir} must verify HMAC-SHA256 Legal Watch webhook signatures in constant time`
        );
      }

      if (starter.kind === "chat-bot") {
        assert.ok(
          combined.includes("DosLawClient"),
          `${starter.dir} must route DOS Legal API calls through DosLawClient (@dos.ai/law)`
        );
        for (const cmdPattern of starter.commandPatterns) {
          assert.match(
            combined,
            cmdPattern,
            `${starter.dir} missing required Wave v0.19.0 command parity pattern (${cmdPattern})`
          );
        }
      }
    }
  });

  it("CI workflow and validate-specs.mjs wire Wave v0.19.0 ERP & chat-bot tests", () => {
    const ciYaml = readFileSync(join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
    for (const requiredCiRef of [
      "tests/erp-and-chat-bots.test.mjs",
      "examples/erp-misa-bravo-adapter/test/erp-adapter.test.mjs",
      "unittest discover -s examples/erp-odoo-vn",
      "npm --prefix examples/zalo-oa-law-bot test",
      "npm --prefix examples/slack-lark-law-bot test",
      "examples/telegram-law-bot/test/*.test.ts",
    ]) {
      assert.ok(
        ciYaml.includes(requiredCiRef),
        `.github/workflows/ci.yml must wire ${requiredCiRef}`
      );
    }

    const validateSpecs = readFileSync(
      join(REPO_ROOT, "scripts/validate-specs.mjs"),
      "utf8"
    );
    for (const erpDir of [
      "examples/erp-misa-bravo-adapter",
      "examples/erp-odoo-vn",
    ]) {
      assert.ok(
        validateSpecs.includes(erpDir),
        `scripts/validate-specs.mjs must validate ${erpDir}`
      );
    }
  });
});
