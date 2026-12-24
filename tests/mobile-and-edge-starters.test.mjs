import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const EXPECTED_RELEASE_VERSION = "0.41.0";

const CANONICAL_EDGE_ROUTES = [
  "/health",
  "/api/law/search",
  "/api/law/catalog",
  "/api/law/effectiveness",
  "/api/law/templates",
  "/api/law/risk",
  "/api/law/hs-codes",
  "/api/law/hs-codes/calculate",
  "/api/law/procedures",
  "/api/law/webhooks/legal-watch",
];

const MOBILE_STARTERS = [
  {
    name: "React Native / Expo",
    dir: "examples/react-native-expo",
    manifestKind: "react-native-npm",
    sourceDir: "src",
    sourceExts: [".ts"],
    expectedAdapters: [
      "adapters/app.json.example",
      "adapters/src/hooks/useDosLawSearch.ts.example",
      "adapters/src/screens/LegalSearchScreen.tsx.example",
    ],
  },
  {
    name: "Flutter / Dart 3",
    dir: "examples/flutter-dart",
    manifestKind: "dart-pubspec",
    sourceDir: "lib",
    sourceExts: [".dart"],
    expectedAdapters: [
      "adapters/lib/main.dart.example",
      "adapters/lib/screens/legal_search_page.dart.example",
    ],
  },
];

const EDGE_STARTERS = [
  {
    name: "Cloudflare Workers",
    dir: "examples/cloudflare-workers",
    manifestKind: "edge-npm",
    sourceDir: "src",
    sourceExts: [".ts"],
  },
  {
    name: "Deno Deploy",
    dir: "examples/deno-deploy",
    manifestKind: "deno-json",
    sourceDir: "src",
    sourceExts: [".ts"],
  },
];

const ALL_MOBILE_AND_EDGE_STARTERS = [...MOBILE_STARTERS, ...EDGE_STARTERS];

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|secret_token_9999\b|secret_mock_token_9999\b|leaked_key_999\b|example|placeholder|demo_|fake_|sample_|live_(?:123456|abc123|abc12345|abc123456|leaked_key|secret999)\b)[A-Za-z0-9_-]{12,}/;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const FORBIDDEN_COMMITTED_PATH_RE =
  /(?:^|\/)(?:dist|node_modules|\.wrangler|\.dart_tool|__pycache__|\.next|\.nuxt|\.svelte-kit|build|target|vendor|bin|obj)\/|(?:^|\/)(?:pubspec\.lock|deno\.lock)$|\.pyc$/i;
const NODE_BUILTIN_IMPORT_RE =
  /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+["']node:|\bimport\s*\(\s*["']node:|\brequire\s*\(\s*["']node:|(?:^|\n)\s*import\s+["']node:/;

function walkFiles(dirPath, skipBuildDirs = false) {
  const results = [];
  if (!existsSync(dirPath)) return results;
  for (const entry of readdirSync(dirPath)) {
    const full = join(dirPath, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (
        skipBuildDirs &&
        /^(?:dist|node_modules|\.wrangler|\.dart_tool|__pycache__|\.next|\.nuxt|\.svelte-kit|build|target|vendor|bin|obj)$/.test(
          entry
        )
      ) {
        continue;
      }
      results.push(...walkFiles(full, skipBuildDirs));
    } else {
      if (skipBuildDirs && /^(?:pubspec\.lock|deno\.lock)$|\.pyc$/i.test(entry)) {
        continue;
      }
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

/**
 * Strips single-line (`// ...`) and block (`/* ... *\/`) comments from JSONC
 * while preserving strings (including URLs like `https://...`).
 */
function stripJsonComments(jsonc) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < jsonc.length; i += 1) {
    const ch = jsonc[i];
    const next = jsonc[i + 1];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < jsonc.length && jsonc[i] !== "\n") i += 1;
      if (i < jsonc.length) out += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i + 1 < jsonc.length && !(jsonc[i] === "*" && jsonc[i + 1] === "/")) {
        i += 1;
      }
      i += 1;
      continue;
    }
    out += ch;
  }
  // Remove trailing commas before } or ]
  return out.replace(/,\s*([}\]])/g, "$1");
}

describe("Wave v0.41.0 Mobile & Edge Starters parity & hygiene", () => {
  it("all 4 mobile & edge starters have non-empty bilingual README.md and README.vi.md (>= 200 chars)", () => {
    for (const starter of ALL_MOBILE_AND_EDGE_STARTERS) {
      for (const readmeName of ["README.md", "README.vi.md"]) {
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
      }
    }
  });

  it("all 4 mobile & edge starters have zero third-party runtime dependencies and align to v0.41.0", () => {
    for (const starter of ALL_MOBILE_AND_EDGE_STARTERS) {
      if (starter.manifestKind === "react-native-npm") {
        const pkgPath = join(REPO_ROOT, starter.dir, "package.json");
        assert.ok(existsSync(pkgPath), `Missing ${starter.dir}/package.json`);
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
        assert.equal(
          pkg.version,
          EXPECTED_RELEASE_VERSION,
          `${starter.dir}/package.json version must be ${EXPECTED_RELEASE_VERSION}`
        );
        assert.equal(
          pkg.license,
          "Apache-2.0",
          `${starter.dir}/package.json license must be Apache-2.0`
        );
        assert.equal(
          pkg.private,
          true,
          `${starter.dir}/package.json must set private: true`
        );
        const depKeys = Object.keys(pkg.dependencies ?? {});
        assert.deepEqual(
          depKeys,
          ["@dos.ai/law"],
          `${starter.dir}/package.json must only depend on @dos.ai/law, found: ${JSON.stringify(depKeys)}`
        );
        assert.equal(
          pkg.dependencies["@dos.ai/law"],
          `^${EXPECTED_RELEASE_VERSION}`,
          `${starter.dir}/package.json @dos.ai/law range must be ^${EXPECTED_RELEASE_VERSION}`
        );
      } else if (starter.manifestKind === "dart-pubspec") {
        const pubspecPath = join(REPO_ROOT, starter.dir, "pubspec.yaml");
        assert.ok(existsSync(pubspecPath), `Missing ${starter.dir}/pubspec.yaml`);
        const raw = readFileSync(pubspecPath, "utf8");
        const uncommentedLines = raw
          .split(/\r?\n/)
          .map((line) => line.replace(/#.*$/, ""))
          .filter((line) => line.trim().length > 0);
        const versionLine = uncommentedLines.find((line) => /^version\s*:/.test(line));
        assert.ok(versionLine, `${starter.dir}/pubspec.yaml must declare version:`);
        assert.equal(
          versionLine.replace(/^version\s*:\s*/, "").trim(),
          EXPECTED_RELEASE_VERSION,
          `${starter.dir}/pubspec.yaml version must be ${EXPECTED_RELEASE_VERSION}`
        );
        const hasExternalDeps = uncommentedLines.some((line) =>
          /^(?:dependencies|dev_dependencies|dependency_overrides)\s*:/.test(line)
        );
        assert.equal(
          hasExternalDeps,
          false,
          `${starter.dir}/pubspec.yaml must not declare active external dependencies:`
        );
      } else if (starter.manifestKind === "edge-npm") {
        const pkgPath = join(REPO_ROOT, starter.dir, "package.json");
        assert.ok(existsSync(pkgPath), `Missing ${starter.dir}/package.json`);
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
        assert.equal(
          pkg.version,
          EXPECTED_RELEASE_VERSION,
          `${starter.dir}/package.json version must be ${EXPECTED_RELEASE_VERSION}`
        );
        assert.equal(
          pkg.license,
          "Apache-2.0",
          `${starter.dir}/package.json license must be Apache-2.0`
        );
        assert.equal(
          pkg.private,
          true,
          `${starter.dir}/package.json must set private: true`
        );
        const depKeys = Object.keys(pkg.dependencies ?? {});
        assert.deepEqual(
          depKeys,
          [],
          `${starter.dir}/package.json must have empty dependencies, found: ${JSON.stringify(depKeys)}`
        );
      } else if (starter.manifestKind === "deno-json") {
        const denoPath = join(REPO_ROOT, starter.dir, "deno.json");
        assert.ok(existsSync(denoPath), `Missing ${starter.dir}/deno.json`);
        const denoCfg = JSON.parse(readFileSync(denoPath, "utf8"));
        assert.equal(
          denoCfg.version,
          EXPECTED_RELEASE_VERSION,
          `${starter.dir}/deno.json version must be ${EXPECTED_RELEASE_VERSION}`
        );
        assert.equal(
          denoCfg.license,
          "Apache-2.0",
          `${starter.dir}/deno.json license must be Apache-2.0`
        );
        assert.equal(
          denoCfg.lock,
          false,
          `${starter.dir}/deno.json must set "lock": false`
        );
        const importKeys = Object.keys(denoCfg.imports ?? {});
        assert.deepEqual(
          importKeys,
          [],
          `${starter.dir}/deno.json must have zero third-party imports, found: ${JSON.stringify(importKeys)}`
        );
      }
    }
  });

  it("all 4 mobile & edge starters have zero retired law.dos.ai refs, zero real dos_sk_ keys, zero tenant_org_id, and zero committed build/cache/lock artifacts", () => {
    for (const starter of ALL_MOBILE_AND_EDGE_STARTERS) {
      const committed = getCommittedFiles(starter.dir);
      assert.ok(
        committed.length > 0,
        `Expected tracked/source files under ${starter.dir}`
      );
      for (const relPath of committed) {
        assert.ok(
          !FORBIDDEN_COMMITTED_PATH_RE.test(relPath),
          `Forbidden build/cache/lock artifact committed in ${starter.dir}: ${relPath}`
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
        const keyMatch = content.match(REAL_API_KEY_RE);
        assert.equal(
          keyMatch,
          null,
          `${relPath} appears to contain a hardcoded real API key: ${keyMatch?.[0]}`
        );
        assert.ok(
          !TENANT_ORG_ID_RE.test(content),
          `${relPath} contains forbidden literal tenant_org_id`
        );
      }
    }
  });

  it("mobile starters enforce dos_sk_ rejection guard, anle.toaan.gov.vn link guard, VBHN check, degraded cache bypass, and drop-in adapters/*.example", () => {
    for (const starter of MOBILE_STARTERS) {
      const srcDir = join(REPO_ROOT, starter.dir, starter.sourceDir);
      const srcFiles = walkFiles(srcDir, true).filter((f) =>
        starter.sourceExts.some((ext) => f.endsWith(ext))
      );
      assert.ok(
        srcFiles.length > 0,
        `Expected source files under ${starter.dir}/${starter.sourceDir}`
      );
      const combined = srcFiles.map((f) => readFileSync(f, "utf8")).join("\n");

      assert.ok(
        /dos_sk_/i.test(combined),
        `${starter.dir} missing dos_sk_ mobile security rejection guard`
      );
      assert.ok(
        combined.includes("anle.toaan.gov.vn"),
        `${starter.dir} missing anle.toaan.gov.vn official case law portal link guard`
      );
      assert.ok(
        combined.includes("https://dichvucong.gov.vn/"),
        `${starter.dir} missing https://dichvucong.gov.vn/ DVCQG TTHC portal link guard`
      );
      assert.ok(
        combined.includes("/hs-codes") &&
          combined.includes("/hs-codes/calculate") &&
          combined.includes("/procedures"),
        `${starter.dir} missing HS Code/FTA or TTHC Procedure endpoint support`
      );
      assert.ok(
        /not a binding customs ruling/i.test(combined) &&
          /not legal advice/i.test(combined) &&
          /tham khảo/i.test(combined),
        `${starter.dir} missing explicit EN/VI non-professional-advice disclaimers`
      );
      assert.ok(
        /\bVBHN\b/.test(combined),
        `${starter.dir} missing VBHN editorial consolidation separation check`
      );
      assert.ok(
        /degraded/i.test(combined) && /no-store/i.test(combined),
        `${starter.dir} missing degraded / no-store cache bypass guard`
      );

      const adaptersDir = join(REPO_ROOT, starter.dir, "adapters");
      assert.ok(
        existsSync(adaptersDir),
        `Missing adapters/ directory in ${starter.dir}`
      );
      for (const expectedRel of starter.expectedAdapters) {
        const full = join(REPO_ROOT, starter.dir, expectedRel);
        assert.ok(
          existsSync(full),
          `Missing expected adapter template ${starter.dir}/${expectedRel}`
        );
        const content = readFileSync(full, "utf8").trim();
        assert.ok(
          content.length >= 80,
          `${starter.dir}/${expectedRel} is unexpectedly short (${content.length} chars)`
        );
      }
    }
  });

  it("edge starters have zero node:* imports in src/, pure Web Crypto HMAC-SHA256, 6 canonical /api/law/* routes + /health, degraded no-store, CSP + nosniff, and valid wrangler.jsonc observability", () => {
    for (const starter of EDGE_STARTERS) {
      const srcDir = join(REPO_ROOT, starter.dir, starter.sourceDir);
      const srcFiles = walkFiles(srcDir, true).filter((f) =>
        starter.sourceExts.some((ext) => f.endsWith(ext))
      );
      assert.ok(
        srcFiles.length > 0,
        `Expected source files under ${starter.dir}/${starter.sourceDir}`
      );

      for (const fullPath of srcFiles) {
        const relPath = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
        const content = readFileSync(fullPath, "utf8");
        assert.equal(
          NODE_BUILTIN_IMPORT_RE.test(content),
          false,
          `${relPath} must not import any node:* builtin modules`
        );
      }

      const combined = srcFiles.map((f) => readFileSync(f, "utf8")).join("\n");

      assert.ok(
        /crypto\.subtle\.importKey/.test(combined) &&
          /crypto\.subtle\.sign/.test(combined) &&
          /\bHMAC\b/.test(combined) &&
          /SHA-256/i.test(combined),
        `${starter.dir} must implement pure Web Crypto (crypto.subtle) HMAC-SHA256 verification`
      );

      for (const route of CANONICAL_EDGE_ROUTES) {
        assert.ok(
          combined.includes(route),
          `${starter.dir} missing canonical edge route ${route}`
        );
      }

      assert.ok(
        combined.includes("https://dichvucong.gov.vn/"),
        `${starter.dir} missing https://dichvucong.gov.vn/ DVCQG TTHC portal link guard`
      );
      assert.ok(
        /not a binding customs ruling/i.test(combined) &&
          /not legal advice/i.test(combined) &&
          /tham khảo/i.test(combined),
        `${starter.dir} missing explicit EN/VI non-professional-advice disclaimers`
      );

      assert.ok(
        /degraded/i.test(combined) &&
          /no-store/i.test(combined) &&
          /cache-control/i.test(combined),
        `${starter.dir} missing degraded Cache-Control: no-store handling`
      );
      assert.ok(
        /content-security-policy/i.test(combined),
        `${starter.dir} missing Content-Security-Policy header`
      );
      assert.ok(
        /x-content-type-options/i.test(combined) && /\bnosniff\b/i.test(combined),
        `${starter.dir} missing X-Content-Type-Options: nosniff header`
      );
    }

    // Verify Cloudflare Workers wrangler.jsonc compatibility_date & observability (logs + traces)
    const wranglerPath = join(
      REPO_ROOT,
      "examples/cloudflare-workers/wrangler.jsonc"
    );
    assert.ok(existsSync(wranglerPath), "Missing examples/cloudflare-workers/wrangler.jsonc");
    const wranglerRaw = readFileSync(wranglerPath, "utf8");
    const wranglerCfg = JSON.parse(stripJsonComments(wranglerRaw));
    assert.match(
      String(wranglerCfg.compatibility_date ?? ""),
      /^\d{4}-\d{2}-\d{2}$/,
      "examples/cloudflare-workers/wrangler.jsonc must declare compatibility_date (YYYY-MM-DD)"
    );
    assert.equal(
      wranglerCfg.observability?.enabled,
      true,
      "examples/cloudflare-workers/wrangler.jsonc must set observability.enabled: true"
    );
    assert.equal(
      wranglerCfg.observability?.traces?.enabled,
      true,
      "examples/cloudflare-workers/wrangler.jsonc must set observability.traces.enabled: true"
    );
  });

  it("CI workflow wires all 4 mobile & edge starters and this parity test suite", () => {
    const ciYaml = readFileSync(
      join(REPO_ROOT, ".github/workflows/ci.yml"),
      "utf8"
    );
    assert.ok(
      ciYaml.includes("tests/mobile-and-edge-starters.test.mjs"),
      ".github/workflows/ci.yml must run tests/mobile-and-edge-starters.test.mjs"
    );
    for (const starter of ALL_MOBILE_AND_EDGE_STARTERS) {
      assert.ok(
        ciYaml.includes(starter.dir),
        `.github/workflows/ci.yml must wire ${starter.dir}`
      );
    }
  });
});
