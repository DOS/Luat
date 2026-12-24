import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const EXPECTED_RELEASE_VERSION = "0.41.0";

const CANONICAL_ROUTES = [
  "/api/law/search",
  "/api/law/catalog",
  "/api/law/effectiveness",
  "/api/law/templates",
  "/api/law/risk",
  "/api/law/hs-codes",
  "/api/law/hs-codes/calculate",
  "/api/law/procedures",
  "/api/law/procedures/",
  "/api/law/webhooks/legal-watch",
];

const FULLSTACK_WEB_STARTERS = [
  {
    name: "Next.js App Router",
    dir: "examples/nextjs-app",
    kind: "node",
    sourceExts: [".ts", ".tsx.example", ".ts.example"],
    hmacPattern: /\bverifyWebhookSignature\b/,
    replayPattern: /\bWebhookReplayCache\b/,
    vbhnPattern: /\bisConsolidatedLegalDocRef\b/,
    expectedAdapters: [
      "adapters/app/api/law/[...path]/route.ts.example",
      "adapters/app/page.tsx.example",
      "adapters/next.config.ts.example",
    ],
  },
  {
    name: "Nuxt 3/4 Nitro",
    dir: "examples/nuxt-app",
    kind: "node",
    sourceExts: [".ts", ".vue.example", ".ts.example"],
    hmacPattern: /\bverifyWebhookSignature\b/,
    replayPattern: /\bWebhookReplayCache\b/,
    vbhnPattern: /\bisConsolidatedLegalDocRef\b/,
    expectedAdapters: [
      "adapters/nuxt.config.ts.example",
      "adapters/pages/index.vue.example",
      "adapters/server/api/law/[...path].ts.example",
    ],
  },
  {
    name: "SvelteKit 2",
    dir: "examples/sveltekit-app",
    kind: "node",
    sourceExts: [".ts", ".svelte.example", ".ts.example", ".js.example"],
    hmacPattern: /\bverifyWebhookSignature\b/,
    replayPattern: /\bWebhookReplayCache\b/,
    vbhnPattern: /\bisConsolidatedLegalDocRef\b/,
    expectedAdapters: [
      "adapters/src/routes/+page.server.ts.example",
      "adapters/src/routes/+page.svelte.example",
      "adapters/src/routes/api/law/[...path]/+server.ts.example",
      "adapters/svelte.config.js.example",
    ],
  },
  {
    name: "FastAPI",
    dir: "examples/fastapi-app",
    kind: "python",
    sourceExts: [".py", ".py.example"],
    hmacPattern: /\bverify_webhook_signature\b/,
    replayPattern: /\b(?:WebhookReplayCache|ReplayCache|replay_cache)\b/,
    vbhnPattern: /\bis_consolidated_legal_doc_ref\b/,
    expectedAdapters: ["adapters/main.py.example"],
  },
  {
    name: "Django 5",
    dir: "examples/django-app",
    kind: "python",
    sourceExts: [".py", ".py.example", ".html.example"],
    hmacPattern: /\bverify_webhook_signature\b/,
    replayPattern: /\b(?:WebhookReplayCache|ReplayCache|replay_cache)\b/,
    vbhnPattern: /\bis_consolidated_legal_doc_ref\b/,
    expectedAdapters: [
      "adapters/settings_snippet.py.example",
      "adapters/templates/law/index.html.example",
      "adapters/urls.py.example",
      "adapters/views.py.example",
    ],
  },
];

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|secret_token_9999\b|example|placeholder|demo_|fake_|sample_|live_abc123456\b)[A-Za-z0-9_-]{12,}/;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const FORBIDDEN_COMMITTED_PATH_RE =
  /(?:^|\/)(?:dist|node_modules|__pycache__|\.next|\.nuxt|\.svelte-kit|build|target|vendor|bin|obj)\/|\.pyc$/i;

function walkFiles(dirPath, skipBuildDirs = false) {
  const results = [];
  if (!existsSync(dirPath)) return results;
  for (const entry of readdirSync(dirPath)) {
    const full = join(dirPath, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (
        skipBuildDirs &&
        /^(?:dist|node_modules|__pycache__|\.next|\.nuxt|\.svelte-kit|build|target|vendor|bin|obj)$/.test(
          entry
        )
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

describe("Wave v0.41.0 Full-Stack Web App Starters parity & hygiene", () => {
  it("all 5 full-stack web starters have non-empty bilingual README.md and README.vi.md (>= 200 chars)", () => {
    for (const starter of FULLSTACK_WEB_STARTERS) {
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

  it("all 5 full-stack web starters have zero third-party runtime dependencies and match v0.41.0", () => {
    for (const starter of FULLSTACK_WEB_STARTERS) {
      if (starter.kind === "node") {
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
      } else {
        const reqPath = join(REPO_ROOT, starter.dir, "requirements.txt");
        assert.ok(existsSync(reqPath), `Missing ${starter.dir}/requirements.txt`);
        const uncommented = readFileSync(reqPath, "utf8")
          .split(/\r?\n/)
          .map((line) => line.replace(/#.*$/, "").trim())
          .filter(Boolean);
        assert.deepEqual(
          uncommented,
          [`dos-law>=${EXPECTED_RELEASE_VERSION}`],
          `${starter.dir}/requirements.txt must only contain dos-law>=${EXPECTED_RELEASE_VERSION}, found: ${JSON.stringify(uncommented)}`
        );
      }
    }
  });

  it("all 5 full-stack web starters have zero retired law.dos.ai refs, zero real dos_sk_ keys, zero tenant_org_id, and zero committed build/cache artifacts", () => {
    for (const starter of FULLSTACK_WEB_STARTERS) {
      const committed = getCommittedFiles(starter.dir);
      assert.ok(
        committed.length > 0,
        `Expected tracked/source files under ${starter.dir}`
      );
      for (const relPath of committed) {
        assert.ok(
          !FORBIDDEN_COMMITTED_PATH_RE.test(relPath),
          `Forbidden build/cache artifact committed in ${starter.dir}: ${relPath}`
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

  it("all 5 full-stack web starters provide drop-in framework adapters/*.example files", () => {
    for (const starter of FULLSTACK_WEB_STARTERS) {
      const adaptersDir = join(REPO_ROOT, starter.dir, "adapters");
      assert.ok(
        existsSync(adaptersDir),
        `Missing adapters/ directory in ${starter.dir}`
      );
      const adapterFiles = walkFiles(adaptersDir, true).filter((f) =>
        f.endsWith(".example")
      );
      assert.ok(
        adapterFiles.length > 0,
        `Expected at least one adapters/*.example file in ${starter.dir}`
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

  it("all 5 full-stack web starters implement all 10 canonical routes and required security/feature parity markers", () => {
    for (const starter of FULLSTACK_WEB_STARTERS) {
      const files = walkFiles(join(REPO_ROOT, starter.dir), true).filter((f) => {
        const rel = relative(join(REPO_ROOT, starter.dir), f).replace(/\\/g, "/");
        if (/(?:^|\/)(?:test|tests)\/|^test_.*\.py$/i.test(rel)) return false;
        return starter.sourceExts.some((ext) => f.endsWith(ext));
      });
      assert.ok(
        files.length > 0,
        `Expected source files matching ${starter.sourceExts.join(", ")} in ${starter.dir}`
      );
      const combined = files.map((f) => readFileSync(f, "utf8")).join("\n");

      for (const route of CANONICAL_ROUTES) {
        assert.ok(
          combined.includes(route),
          `${starter.dir} missing canonical route ${route}`
        );
      }

      assert.match(
        combined,
        starter.hmacPattern,
        `${starter.dir} missing HMAC webhook signature verification marker`
      );
      assert.match(
        combined,
        starter.replayPattern,
        `${starter.dir} missing webhook replay cache marker`
      );
      assert.ok(
        /\bVBHN\b/.test(combined) && starter.vbhnPattern.test(combined),
        `${starter.dir} missing VBHN editorial consolidation separation guard`
      );
      assert.ok(
        /degraded/i.test(combined) && /no-store/i.test(combined) && /cache-control/i.test(combined),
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
      assert.ok(
        /https:\/\/dichvucong\.gov\.vn\//.test(combined) &&
          /(?:isValidDvcqgSourceUrl|is_valid_dvcqg_source_url)/.test(combined),
        `${starter.dir} missing https://dichvucong.gov.vn/ URL allowlist guard`
      );
      assert.ok(
        /(?:normalizeHsCodeInput|normalize_hs_code_input)/.test(combined) &&
          /(?:isValidProcedureCodeOrSlug|is_valid_procedure_code_or_slug)/.test(combined),
        `${starter.dir} missing pre-HTTP HS code or ProcedureCodeOrSlug validation`
      );
      assert.ok(
        /HS_TARIFF_DISCLAIMER/.test(combined) &&
          /TTHC_PROCEDURE_DISCLAIMER/.test(combined) &&
          /not constitute legal/i.test(combined) &&
          /KHÔNG phải tư vấn pháp lý/i.test(combined),
        `${starter.dir} missing explicit EN/VI non-professional-advice disclaimers`
      );
    }
  });

  it("CI workflow wires all 5 full-stack web starters and this parity test suite", () => {
    const ciYaml = readFileSync(join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
    assert.ok(
      ciYaml.includes("tests/fullstack-web-starters.test.mjs"),
      ".github/workflows/ci.yml must run tests/fullstack-web-starters.test.mjs"
    );
    for (const starter of FULLSTACK_WEB_STARTERS) {
      assert.ok(
        ciYaml.includes(starter.dir),
        `.github/workflows/ci.yml must wire ${starter.dir}`
      );
    }
  });
});
