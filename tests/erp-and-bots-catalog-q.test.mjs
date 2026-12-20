import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CATALOG_DEGRADED_WARNING,
  CATALOG_QUERY_MAX_LENGTH,
  annotateCatalogItems,
  createErpLegalAdapter,
  normalizeCatalogQuery,
} from "../examples/erp-misa-bravo-adapter/src/adapter.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const WAVE_027_STARTERS = [
  {
    name: "MISA AMIS / meInvoice & Bravo ERP Webhook Adapter",
    dir: "examples/erp-misa-bravo-adapter",
    kind: "erp-node",
    sourceExts: [".mjs"],
    readmeCommandRe: /GET\s+\/v1\/(?:erp|law)\/catalog/,
    catalogCallRe: /["']\/catalog["']/,
    maxLengthRe: /CATALOG_QUERY_MAX_LENGTH\s*=\s*160/,
    degradedRe: /\bdegraded\b[\s\S]*no-store/i,
    vbhnRe: /\b(?:VBHN|is_vbhn)\b/,
  },
  {
    name: "Odoo 17/18 Vietnam Localization (l10n_vn) Legal Risk & Watch Bridge",
    dir: "examples/erp-odoo-vn",
    kind: "erp-python",
    sourceExts: [".py", ".py.example"],
    readmeCommandRe: /GET\s+\/v1\/law\/catalog/,
    catalogCallRe: /["']\/catalog["']/,
    maxLengthRe: /CATALOG_QUERY_MAX_LENGTH\s*=\s*160/,
    degradedRe: /\bdegraded\b[\s\S]*no-store/i,
    vbhnRe: /\b(?:VBHN|is_vbhn)\b/,
  },
  {
    name: "Zalo OA Vietnamese Law Bot",
    dir: "examples/zalo-oa-law-bot",
    kind: "chat-bot",
    pkgName: "zalo-oa-law-bot",
    sourceExts: [".ts"],
    readmeCommandRe: /\/danhmuc\b/,
    catalogCallRe: /\bbrowseCatalog\b/,
    maxLengthRe: /\b160\b/,
    degradedRe: /\bdegraded\b[\s\S]*no-store/i,
    vbhnRe: /\bVBHN\b/,
  },
  {
    name: "Slack & Lark/Feishu Vietnamese Law Bot",
    dir: "examples/slack-lark-law-bot",
    kind: "chat-bot",
    pkgName: "slack-lark-law-bot",
    sourceExts: [".ts"],
    readmeCommandRe: /\/luat\s+danhmuc\b/,
    catalogCallRe: /\bbrowseCatalog\b/,
    maxLengthRe: /\b160\b/,
    degradedRe: /\bdegraded\b[\s\S]*no-store/i,
    vbhnRe: /\bVBHN\b/,
  },
  {
    name: "Telegram Vietnamese Law Bot",
    dir: "examples/telegram-law-bot",
    kind: "chat-bot",
    pkgName: "telegram-law-bot",
    sourceExts: [".ts"],
    readmeCommandRe: /\/danhmuc\b/,
    catalogCallRe: /\bbrowseCatalog\b/,
    maxLengthRe: /\b160\b/,
    degradedRe: /\bdegraded\b[\s\S]*no-store/i,
    vbhnRe: /\bVBHN\b/,
  },
  {
    name: "Discord Vietnamese Law Bot",
    dir: "examples/discord-law-bot",
    kind: "chat-bot",
    pkgName: "discord-law-bot",
    sourceExts: [".ts"],
    readmeCommandRe: /\/luat\s+danhmuc\b/,
    catalogCallRe: /\bbrowseCatalog\b/,
    maxLengthRe: /\b160\b/,
    degradedRe: /\bdegraded\b[\s\S]*no-store/i,
    vbhnRe: /\bVBHN\b/,
  },
  {
    name: "Microsoft Teams Vietnamese Law Bot",
    dir: "examples/teams-law-bot",
    kind: "chat-bot",
    pkgName: "teams-law-bot",
    sourceExts: [".ts"],
    readmeCommandRe: /\/danhmuc\b/,
    catalogCallRe: /\bbrowseCatalog\b/,
    maxLengthRe: /\b160\b/,
    degradedRe: /\bdegraded\b[\s\S]*no-store/i,
    vbhnRe: /\bVBHN\b/,
  },
];

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|secret_token_9999\b|example|placeholder|demo_|fake_|leak_in_|secret_in_)[A-Za-z0-9_-]{12,}/;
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

describe("Wave v0.27.0 ERP & Chat Bots /danhmuc + GET /catalog q & degraded parity", () => {
  it("all 2 ERPs + 5 Chat Bots have bilingual READMEs documenting catalog q (1..160), degraded warning, and canonical API base", () => {
    assert.equal(WAVE_027_STARTERS.length, 7);

    for (const starter of WAVE_027_STARTERS) {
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
          content.includes(expectedSwitcher),
          `${starter.dir}/${readmeName} missing bilingual language switcher (${expectedSwitcher})`
        );
        assert.ok(
          content.includes("https://api.dos.ai/v1/law"),
          `${starter.dir}/${readmeName} must reference canonical https://api.dos.ai/v1/law`
        );
        assert.match(
          content,
          starter.readmeCommandRe,
          `${starter.dir}/${readmeName} must document catalog command/endpoint (${starter.readmeCommandRe})`
        );
        assert.match(
          content,
          /\b160\b/,
          `${starter.dir}/${readmeName} must document q max length (160 chars)`
        );
        assert.match(
          content,
          /\bdegraded\b/i,
          `${starter.dir}/${readmeName} must document degraded warning behavior`
        );
        assert.match(
          content,
          /no-store/i,
          `${starter.dir}/${readmeName} must document Cache-Control: no-store on degraded catalog responses`
        );
      }
    }
  });

  it("enforces version parity, Apache-2.0 licensing, and zero third-party runtime deps across all 2 ERPs + 5 Chat Bots", () => {
    const canonicalSdkVersion = JSON.parse(
      readFileSync(join(REPO_ROOT, "sdks/typescript/package.json"), "utf8")
    ).version;

    // 1. MISA/Bravo ERP (zero deps)
    const misaPkg = JSON.parse(
      readFileSync(join(REPO_ROOT, "examples/erp-misa-bravo-adapter/package.json"), "utf8")
    );
    assert.equal(misaPkg.version, canonicalSdkVersion);
    assert.equal(misaPkg.license, "Apache-2.0");
    assert.equal(misaPkg.dependencies, undefined);

    // 2. Odoo VN ERP (pure Python stdlib)
    const odooBridge = readFileSync(
      join(REPO_ROOT, "examples/erp-odoo-vn/odoo_dos_law_bridge.py"),
      "utf8"
    );
    assert.ok(
      odooBridge.includes(`dos-law-odoo-vn-starter/${canonicalSdkVersion}`),
      `examples/erp-odoo-vn/odoo_dos_law_bridge.py USER_AGENT must match ${canonicalSdkVersion}`
    );

    // 3-7. All 5 Chat Bots (only @dos.ai/law runtime dependency)
    const bots = WAVE_027_STARTERS.filter((s) => s.kind === "chat-bot");
    assert.equal(bots.length, 5);
    for (const bot of bots) {
      const pkg = JSON.parse(
        readFileSync(join(REPO_ROOT, bot.dir, "package.json"), "utf8")
      );
      assert.equal(pkg.name, bot.pkgName);
      assert.equal(pkg.license, "Apache-2.0");
      assert.equal(pkg.private, true);
      assert.equal(pkg.version, canonicalSdkVersion);
      assert.deepEqual(
        Object.keys(pkg.dependencies ?? {}),
        ["@dos.ai/law"],
        `${bot.dir}/package.json must only depend on @dos.ai/law`
      );
      assert.equal(
        pkg.dependencies["@dos.ai/law"],
        `^${canonicalSdkVersion}`,
        `${bot.dir}/package.json @dos.ai/law must match ^${canonicalSdkVersion}`
      );
    }
  });

  it("enforces Closed-Core hygiene (zero law.dos.ai, zero tenant_org_id, zero real keys, zero build artifacts) across all 7 starters", () => {
    for (const starter of WAVE_027_STARTERS) {
      const committed = getCommittedFiles(starter.dir);
      assert.ok(committed.length > 0, `Expected tracked files under ${starter.dir}`);
      for (const relPath of committed) {
        assert.ok(
          !FORBIDDEN_COMMITTED_PATH_RE.test(relPath),
          `Forbidden build/vendor artifact committed in ${starter.dir}: ${relPath}`
        );
      }

      for (const fullPath of walkFiles(join(REPO_ROOT, starter.dir), true)) {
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

  it("all 2 ERPs + 5 Chat Bots implement catalog q (1..160), degraded warning (Cache-Control: no-store), and VBHN separation", () => {
    for (const starter of WAVE_027_STARTERS) {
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

      assert.match(
        combined,
        starter.catalogCallRe,
        `${starter.dir} missing catalog API call marker (${starter.catalogCallRe})`
      );
      assert.match(
        combined,
        starter.maxLengthRe,
        `${starter.dir} missing 160-char q length guard (${starter.maxLengthRe})`
      );
      assert.match(
        combined,
        starter.degradedRe,
        `${starter.dir} missing degraded + Cache-Control: no-store warning marker`
      );
      assert.match(
        combined,
        starter.vbhnRe,
        `${starter.dir} missing VBHN non-operative separation marker`
      );
    }
  });

  it("runtime parity: MISA/Bravo ERP adapter validates q (trim, whitespace omission, >160 pre-HTTP reject), degraded no-store & VBHN flags", async () => {
    assert.equal(CATALOG_QUERY_MAX_LENGTH, 160);
    assert.match(CATALOG_DEGRADED_WARNING, /no-store/i);

    // 1. Trims q and omits whitespace-only q
    const trimmed = normalizeCatalogQuery({ q: "  hóa đơn điện tử  ", domain: "tax" });
    assert.equal(trimmed.valid, true);
    assert.equal(trimmed.query.q, "hóa đơn điện tử");

    const wsOnly = normalizeCatalogQuery({ q: "   \t\n  ", domain: "tax" });
    assert.equal(wsOnly.valid, true);
    assert.equal("q" in wsOnly.query, false);

    // 2. Rejects > 160 chars pre-HTTP (0 fetch calls)
    let fetchCalls = 0;
    const seenUrls = [];
    const adapter = createErpLegalAdapter({
      apiKey: "dos_sk_test_catalog_parity_key_0001",
      baseUrl: "https://api.dos.ai/v1/law",
      fetchImpl: async (url) => {
        fetchCalls += 1;
        seenUrls.push(String(url));
        return new Response(
          JSON.stringify({
            items: [
              {
                doc_uri: "vn/vbhn/2025/01-vbhn-btc",
                doc_number: "01/VBHN-BTC",
                doc_type: "vbhn",
                title: "Văn bản hợp nhất Nghị định hóa đơn điện tử",
                status: "active",
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
            degraded: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
    });

    const oversized = await adapter.browseCatalog({ q: "a".repeat(161) });
    assert.equal(oversized.ok, false);
    assert.equal(oversized.status, 400);
    assert.equal(oversized.headers?.["Cache-Control"], "no-store");
    assert.equal(fetchCalls, 0, "Oversized q (>160) must be rejected before any HTTP call");

    // 3. Valid q -> forwards trimmed q, propagates degraded + no-store + VBHN annotation
    const res = await adapter.browseCatalog({ q: "  hóa đơn  ", domain: "tax" });
    assert.equal(fetchCalls, 1);
    assert.equal(res.ok, true);
    assert.equal(res.data.degraded, true);
    assert.equal(res.data.degraded_warning, CATALOG_DEGRADED_WARNING);
    assert.equal(res.headers?.["Cache-Control"], "no-store");
    assert.equal(res.data.has_vbhn_references, true);
    assert.equal(res.data.items[0].is_vbhn, true);
    assert.match(res.data.items[0].vbhn_notice, /non-operative/i);
    const parsedUrl = new URL(seenUrls[0]);
    assert.equal(parsedUrl.searchParams.get("q"), "hóa đơn");

    // 4. VBHN annotation helper marks non-VBHN operative statutes cleanly
    const annotated = annotateCatalogItems([
      { doc_uri: "vn/nd/2020/123-nd-cp", doc_number: "123/2020/NĐ-CP", doc_type: "nd" },
    ]);
    assert.equal(annotated[0].is_vbhn, false);
    assert.equal(annotated[0].is_reference_only, false);
  });

  it("runtime parity: Odoo VN Python bridge validates q (>160 pre-HTTP ValueError, trim, whitespace omission), degraded no-store & VBHN", () => {
    const pyScript = `
import json, sys
sys.path.insert(0, ${JSON.stringify(join(REPO_ROOT, "examples/erp-odoo-vn"))})
import odoo_dos_law_bridge as m

assert m.CATALOG_QUERY_MAX_LENGTH == 160
bridge = m.OdooDosLawBridge(api_key="dos_sk_test_odoo_catalog_parity_0001")
calls = []
def fake_request(method, path, payload=None, query_params=None):
    calls.append((method, path, dict(query_params or {})))
    return {
        "items": [{
            "doc_uri": "vn/vbhn/2025/01-vbhn-btc",
            "doc_number": "01/VBHN-BTC",
            "doc_type": "vbhn",
            "title": "VBHN hóa đơn",
            "status": "active",
        }],
        "total": 1,
        "page": 1,
        "limit": 20,
        "degraded": True,
    }
bridge._request_json = fake_request

# 1. Oversized q (>160) raises ValueError before HTTP
raised = False
try:
    bridge.browse_catalog(q="x" * 161)
except ValueError:
    raised = True
assert raised, "Expected ValueError for q > 160"
assert len(calls) == 0, "Expected 0 HTTP calls for q > 160"

# 2. Whitespace-only q omitted
res_ws = bridge.browse_catalog(q="   \\t  ", domain="tax")
assert "q" not in calls[-1][2], f"Expected q omitted, got {calls[-1][2]}"

# 3. Trimmed q forwarded + degraded + cache_control + VBHN + chatter_html
res = bridge.browse_catalog(q="  hóa đơn  ", domain="tax")
assert calls[-1][2]["q"] == "hóa đơn"
assert res["degraded"] is True
assert res["cache_control"] == "no-store"
assert res["degraded_warning"] == m.CATALOG_DEGRADED_WARNING
assert res["has_vbhn_references"] is True
assert res["items"][0]["is_vbhn"] is True
assert "no-store" in res["chatter_html"] or "Degraded" in res["chatter_html"] or "suy giảm" in res["chatter_html"]
assert "VBHN" in res["chatter_html"]
print("OK")
`;
    const pyRes = spawnSync("python3", ["-B", "-c", pyScript], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.equal(
      pyRes.status,
      0,
      `Odoo Python catalog parity probe failed:\nSTDOUT: ${pyRes.stdout}\nSTDERR: ${pyRes.stderr}`
    );
    assert.match(pyRes.stdout, /OK/);
  });

  it("CI workflow wires tests/erp-and-bots-catalog-q.test.mjs, both ERP suites, and all 5 chat-bot test suites", () => {
    const ciYaml = readFileSync(join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
    for (const requiredCiRef of [
      "tests/erp-and-bots-catalog-q.test.mjs",
      "examples/erp-misa-bravo-adapter/test/erp-adapter.test.mjs",
      "unittest discover -s examples/erp-odoo-vn",
      "npm --prefix examples/zalo-oa-law-bot test",
      "npm --prefix examples/slack-lark-law-bot test",
      "npm --prefix examples/discord-law-bot test",
      "npm --prefix examples/teams-law-bot test",
      "examples/telegram-law-bot/test/*.test.ts",
    ]) {
      assert.ok(
        ciYaml.includes(requiredCiRef),
        `.github/workflows/ci.yml must wire ${requiredCiRef}`
      );
    }
  });
});
