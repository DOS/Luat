import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import {
  buildSafeDocxDownloadUrl as zaloResolveDocx,
  isValidCuratedTemplateId as zaloIsValidCuratedId,
  isValidDocxDownloadPath as zaloIsValidDocxPath,
  sanitizeOfficialGovDownloadUrl as zaloSanitizeGovUrl,
} from "../examples/zalo-oa-law-bot/src/format.ts";
import {
  resolveSafeDocxDownloadUrl as slackLarkResolveDocx,
  sanitizeOfficialGovDownloadUrl as slackLarkSanitizeGovUrl,
} from "../examples/slack-lark-law-bot/src/format.ts";
import {
  resolvePinnedDocxDownloadUrl as telegramResolveDocx,
  sanitizeOfficialGovUrl as telegramSanitizeGovUrl,
} from "../examples/telegram-law-bot/src/format.ts";
import {
  resolveDocxDownloadUrl as discordResolveDocx,
  sanitizeOfficialGovDownloadUrl as discordSanitizeGovUrl,
} from "../examples/discord-law-bot/src/format.ts";
import {
  resolveDocxDownloadUrl as teamsResolveDocx,
  sanitizeOfficialGovDownloadUrl as teamsSanitizeGovUrl,
} from "../examples/teams-law-bot/src/format.ts";
import {
  isValidCuratedTemplateId as excelCoreIsValidCuratedId,
  isValidDocxDownloadPath as excelCoreIsValidDocxPath,
  resolveDocxDownloadUrl as excelCoreResolveDocx,
  sanitizeOfficialGovDownloadUrl as excelCoreSanitizeGovUrl,
} from "../examples/excel-office-scripts/dos-law-excel-core.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const CHAT_BOT_STARTERS = [
  {
    name: "Zalo OA Vietnamese Law Bot",
    dir: "examples/zalo-oa-law-bot",
    pkgName: "zalo-oa-law-bot",
    readmeCommands: ["/bieumau", "/hopdong"],
    sourcePatterns: [/\/bieumau\b/, /\/hopdong\b/, /\blistTemplates\b/, /\bgetTemplate\b/],
  },
  {
    name: "Slack & Lark/Feishu Vietnamese Law Bot",
    dir: "examples/slack-lark-law-bot",
    pkgName: "slack-lark-law-bot",
    readmeCommands: ["/luat bieumau", "/luat hopdong"],
    sourcePatterns: [/["']bieumau["']/, /["']hopdong["']/, /\blistTemplates\b/, /\bgetTemplate\b/],
  },
  {
    name: "Telegram Vietnamese Law Bot",
    dir: "examples/telegram-law-bot",
    pkgName: "telegram-law-bot",
    readmeCommands: ["/bieumau", "/hopdong"],
    sourcePatterns: [/\/bieumau\b/, /\/hopdong\b/, /\blistTemplates\b/, /\bgetTemplate\b/],
  },
  {
    name: "Discord Vietnamese Law Bot",
    dir: "examples/discord-law-bot",
    pkgName: "discord-law-bot",
    readmeCommands: ["/luat bieumau", "/luat hopdong"],
    sourcePatterns: [/["']bieumau["']/, /["']hopdong["']/, /\blistTemplates\b/, /\bgetTemplate\b/],
  },
  {
    name: "Microsoft Teams Vietnamese Law Bot",
    dir: "examples/teams-law-bot",
    pkgName: "teams-law-bot",
    readmeCommands: ["/bieumau", "/hopdong"],
    sourcePatterns: [/["']bieumau["']/, /["']hopdong["']/, /\blistTemplates\b/, /\bgetTemplate\b/],
  },
];

const SPREADSHEET_STARTERS = [
  {
    name: "Google Sheets Add-on",
    dir: "examples/google-sheets",
    readmeMarkers: ["DOS_LAW_TEMPLATES", "DOS_LAW_CONTRACT_DOCX"],
    requiredFiles: ["Code.gs", "README.md", "README.vi.md"],
  },
  {
    name: "Excel Office Scripts",
    dir: "examples/excel-office-scripts",
    readmeMarkers: ["tra_cuu_bieu_mau", "hop_dong_mau"],
    requiredFiles: [
      "dos-law-excel-core.mjs",
      "dos-law-excel.osts",
      "templates.test.mjs",
      "README.md",
      "README.vi.md",
    ],
  },
];

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|secret_token_9999\b|example|placeholder|demo_|fake_test_key\b|your_key\b|leak_in_title\b|secret_in_template\b)[A-Za-z0-9_-]{12,}/;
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

function loadGoogleSheetsSandbox() {
  const code = readFileSync(join(REPO_ROOT, "examples/google-sheets/Code.gs"), "utf8");
  const sandbox = vm.createContext({
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    JSON,
    Math,
    Date,
    encodeURIComponent,
  });
  vm.runInContext(code, sandbox);
  return sandbox;
}

function loadExcelOstsSandbox() {
  const osts = readFileSync(
    join(REPO_ROOT, "examples/excel-office-scripts/dos-law-excel.osts"),
    "utf8"
  );
  const jsCode = stripTypeScriptTypes(osts, { mode: "strip" });
  const sandbox = vm.createContext({
    Intl,
    RegExp,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    JSON,
    Promise,
    Math,
    Date,
    encodeURIComponent,
  });
  vm.runInContext(jsCode, sandbox);
  return sandbox;
}

describe("Wave v0.24.0 cross-starter /bieumau & /hopdong parity across 5 Chat Bots + 2 Spreadsheets", () => {
  const sheetsVm = loadGoogleSheetsSandbox();
  const ostsVm = loadExcelOstsSandbox();

  const GOV_URL_SANITIZERS = [
    { label: "zalo-oa-law-bot", fn: (u) => zaloSanitizeGovUrl(u) },
    { label: "slack-lark-law-bot", fn: (u) => slackLarkSanitizeGovUrl(u) },
    { label: "telegram-law-bot", fn: (u) => telegramSanitizeGovUrl(u) },
    { label: "discord-law-bot", fn: (u) => discordSanitizeGovUrl(u) },
    { label: "teams-law-bot", fn: (u) => teamsSanitizeGovUrl(u) },
    { label: "google-sheets (Code.gs)", fn: (u) => sheetsVm.sanitizeOfficialGovDownloadUrl_(u) },
    { label: "excel-office-scripts (core)", fn: (u) => excelCoreSanitizeGovUrl(u) },
    { label: "excel-office-scripts (.osts)", fn: (u) => ostsVm.sanitizeOfficialGovDownloadUrl_(u) },
  ];

  const DOCX_RESOLVERS = [
    {
      label: "zalo-oa-law-bot",
      fn: (p) => zaloResolveDocx(p, "https://api.dos.ai/v1/law"),
    },
    {
      label: "slack-lark-law-bot",
      fn: (p) => slackLarkResolveDocx(p, "https://api.dos.ai"),
    },
    {
      label: "telegram-law-bot",
      fn: (p) => telegramResolveDocx(p, "https://api.dos.ai/v1/law"),
    },
    {
      label: "discord-law-bot",
      fn: (p) => discordResolveDocx(p, "https://api.dos.ai/v1/law"),
    },
    {
      label: "teams-law-bot",
      fn: (p) => teamsResolveDocx(p, "https://api.dos.ai/v1/law"),
    },
    {
      label: "google-sheets (Code.gs)",
      fn: (p) => sheetsVm.resolvePinnedDocxUrl_(p) || null,
    },
    {
      label: "excel-office-scripts (core)",
      fn: (p) => excelCoreResolveDocx(p, "https://api.dos.ai/v1/law") || null,
    },
    {
      label: "excel-office-scripts (.osts)",
      fn: (p) => ostsVm.resolveDocxDownloadUrl_(p, "https://api.dos.ai/v1/law") || null,
    },
  ];

  const CURATED_ID_VALIDATORS = [
    { label: "zalo-oa-law-bot", fn: (id) => zaloIsValidCuratedId(id) },
    { label: "google-sheets (Code.gs)", fn: (id) => sheetsVm.isValidCuratedTemplateId_(id) },
    { label: "excel-office-scripts (core)", fn: (id) => excelCoreIsValidCuratedId(id) },
    { label: "excel-office-scripts (.osts)", fn: (id) => ostsVm.isValidCuratedTemplateId_(id) },
  ];

  it("all 5 chat bots and 2 spreadsheet starters have bilingual READMEs documenting templates & curated .docx contracts", () => {
    for (const bot of CHAT_BOT_STARTERS) {
      for (const [readmeName, expectedSwitcher] of [
        ["README.md", "./README.vi.md"],
        ["README.vi.md", "./README.md"],
      ]) {
        const readmePath = join(REPO_ROOT, bot.dir, readmeName);
        assert.ok(existsSync(readmePath), `Missing ${bot.dir}/${readmeName}`);
        const content = readFileSync(readmePath, "utf8");
        assert.ok(
          content.includes(expectedSwitcher),
          `${bot.dir}/${readmeName} missing bilingual switcher (${expectedSwitcher})`
        );
        assert.ok(
          content.includes("https://api.dos.ai/v1/law"),
          `${bot.dir}/${readmeName} must reference canonical https://api.dos.ai/v1/law`
        );
        for (const cmd of bot.readmeCommands) {
          assert.ok(
            content.includes(cmd),
            `${bot.dir}/${readmeName} must document ${cmd}`
          );
        }
      }

      const sourceFiles = walkFiles(join(REPO_ROOT, bot.dir, "src"), true).filter((f) =>
        f.endsWith(".ts")
      );
      assert.ok(sourceFiles.length > 0, `Expected TypeScript source files under ${bot.dir}/src`);
      const combined = sourceFiles.map((f) => readFileSync(f, "utf8")).join("\n");
      for (const pattern of bot.sourcePatterns) {
        assert.match(
          combined,
          pattern,
          `${bot.dir}/src missing required template parity pattern ${pattern}`
        );
      }
    }

    for (const sheet of SPREADSHEET_STARTERS) {
      for (const relFile of sheet.requiredFiles) {
        assert.ok(
          existsSync(join(REPO_ROOT, sheet.dir, relFile)),
          `Missing required file ${sheet.dir}/${relFile}`
        );
      }
      for (const [readmeName, expectedSwitcher] of [
        ["README.md", "./README.vi.md"],
        ["README.vi.md", "./README.md"],
      ]) {
        const content = readFileSync(join(REPO_ROOT, sheet.dir, readmeName), "utf8");
        assert.ok(
          content.includes(expectedSwitcher),
          `${sheet.dir}/${readmeName} missing bilingual switcher (${expectedSwitcher})`
        );
        for (const marker of sheet.readmeMarkers) {
          assert.ok(
            content.includes(marker),
            `${sheet.dir}/${readmeName} must document ${marker}`
          );
        }
      }
    }
  });

  it("enforces strict .gov.vn / vbpl.vn / quochoi.vn URL sanitization identically across all 7 starters", () => {
    const validGovUrls = [
      "https://dichvucong.gov.vn/p/home/dvc-tthc-thu-tuc-hanh-chinh.html",
      "https://csdl.dichvucong.gov.vn/web/jsp/download_file.jsp?ma=123",
      "https://csdl.dichvucong.gov.vn:443/web/jsp/download_file.jsp?ma=123",
      "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=150000",
      "https://quochoi.vn/tintuc/Pages/tin-hoat-dong.aspx",
    ];

    const rejectedUrls = [
      "",
      null,
      undefined,
      "http://dichvucong.gov.vn/form.docx",
      "https://evil.example/dichvucong.gov.vn/form.docx",
      "https://gov.vn/form.docx",
      "https://notgov.vn/form.docx",
      "https://dichvucong.gov.vn.evil.com/form.docx",
      "https://user:pass@dichvucong.gov.vn/form.docx",
      "https://dichvucong.gov.vn:8443/form.docx",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "https://dichvucong.gov.vn/form\n.docx",
      "https://dichvucong.gov.vn/form .docx",
    ];

    for (const { label, fn } of GOV_URL_SANITIZERS) {
      for (const url of validGovUrls) {
        const sanitized = fn(url);
        assert.ok(
          typeof sanitized === "string" && sanitized.startsWith("https://"),
          `${label} should accept official gov URL: ${url}, got ${JSON.stringify(sanitized)}`
        );
      }
      for (const badUrl of rejectedUrls) {
        const sanitized = fn(badUrl);
        assert.equal(
          sanitized,
          null,
          `${label} must reject unsafe/non-official URL ${JSON.stringify(badUrl)}, got ${JSON.stringify(sanitized)}`
        );
      }
    }
  });

  it("enforces strict curated:<slug> ID validation (9..128 chars) and pinned https://api.dos.ai .docx path resolution across all 7 starters", () => {
    const validIds = [
      "curated:a",
      "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han",
      `curated:${"a".repeat(120)}`,
    ];

    const invalidIds = [
      "",
      "curated:",
      "curated:-leading-hyphen",
      "curated:UpperCase",
      "curated:bad_underscore",
      "curated:bad/slash",
      `curated:${"a".repeat(121)}`,
      "proc:1.000123",
      "app:123",
      "curated:../etc/passwd",
    ];

    for (const { label, fn } of CURATED_ID_VALIDATORS) {
      for (const id of validIds) {
        assert.equal(fn(id), true, `${label} should accept valid curated ID ${id}`);
      }
      for (const badId of invalidIds) {
        assert.equal(fn(badId), false, `${label} must reject invalid curated ID ${JSON.stringify(badId)}`);
      }
    }

    assert.equal(zaloIsValidDocxPath("/v1/law/templates/curated:hop-dong-thu-viec/docx"), true);
    assert.equal(excelCoreIsValidDocxPath("/v1/law/templates/curated:hop-dong-thu-viec/docx"), true);
    assert.equal(zaloIsValidDocxPath("/v1/law/templates/proc:1.000123/docx"), false);
    assert.equal(excelCoreIsValidDocxPath("/v1/law/templates/proc:1.000123/docx"), false);

    const invalidDocxPaths = [
      "",
      null,
      undefined,
      "/v1/law/templates/curated:/docx",
      "/v1/law/templates/curated:-bad/docx",
      "/v1/law/templates/curated:Bad_Case/docx",
      `/v1/law/templates/curated:${"a".repeat(121)}/docx`,
      "/v1/law/templates/proc:1.000123/docx",
      "/v1/law/templates/curated:../etc/passwd/docx",
      "/v1/law/templates/curated:hop-dong/docx?download=1",
      "/v1/law/templates/curated:hop-dong/docx#frag",
      "https://evil.example/v1/law/templates/curated:hop-dong/docx",
      "//evil.example/v1/law/templates/curated:hop-dong/docx",
    ];

    for (const { label, fn } of DOCX_RESOLVERS) {
      for (const id of validIds) {
        const relPath = `/v1/law/templates/${id}/docx`;
        const resolved = fn(relPath);
        assert.equal(
          resolved,
          `https://api.dos.ai${relPath}`,
          `${label} should resolve ${relPath} against https://api.dos.ai`
        );
      }
      for (const badPath of invalidDocxPaths) {
        const resolved = fn(badPath);
        assert.equal(
          resolved,
          null,
          `${label} must reject invalid .docx path ${JSON.stringify(badPath)}, got ${JSON.stringify(resolved)}`
        );
      }
    }
  });

  it("enforces zero third-party runtime deps, version parity, zero law.dos.ai, zero tenant_org_id, and zero hardcoded secrets across all 7 starters", () => {
    const canonicalSdkVersion = JSON.parse(
      readFileSync(join(REPO_ROOT, "sdks/typescript/package.json"), "utf8")
    ).version;

    for (const bot of CHAT_BOT_STARTERS) {
      const pkg = JSON.parse(readFileSync(join(REPO_ROOT, bot.dir, "package.json"), "utf8"));
      assert.equal(pkg.name, bot.pkgName);
      assert.equal(pkg.license, "Apache-2.0");
      assert.equal(pkg.version, canonicalSdkVersion);
      assert.deepEqual(
        Object.keys(pkg.dependencies ?? {}),
        ["@dos.ai/law"],
        `${bot.dir}/package.json must have zero third-party runtime dependencies`
      );
      assert.equal(
        pkg.dependencies["@dos.ai/law"],
        `^${canonicalSdkVersion}`,
        `${bot.dir}/package.json @dos.ai/law version must match ^${canonicalSdkVersion}`
      );
    }

    const allDirs = [
      ...CHAT_BOT_STARTERS.map((b) => b.dir),
      ...SPREADSHEET_STARTERS.map((s) => s.dir),
    ];

    for (const dir of allDirs) {
      const committed = getCommittedFiles(dir);
      assert.ok(committed.length > 0, `Expected tracked files under ${dir}`);
      for (const relPath of committed) {
        assert.ok(
          !FORBIDDEN_COMMITTED_PATH_RE.test(relPath),
          `Forbidden build/vendor artifact committed under ${dir}: ${relPath}`
        );
      }

      const files = walkFiles(join(REPO_ROOT, dir), true);
      for (const fullPath of files) {
        const relPath = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
        const content = readFileSync(fullPath, "utf8");
        assert.ok(!RETIRED_HOST_RE.test(content), `${relPath} contains retired law.dos.ai host`);
        assert.ok(!TENANT_ORG_ID_RE.test(content), `${relPath} exposes forbidden tenant_org_id`);
        const keyMatch = content.match(REAL_API_KEY_RE);
        assert.equal(
          keyMatch,
          null,
          `${relPath} appears to contain a hardcoded real API key: ${keyMatch?.[0]}`
        );
      }
    }
  });

  it("wires parity test, Excel templates suite, and all 5 chat bot test suites into .github/workflows/ci.yml", () => {
    const ciYaml = readFileSync(join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
    for (const requiredRef of [
      "tests/bots-and-spreadsheets-templates.test.mjs",
      "examples/excel-office-scripts/templates.test.mjs",
      "npm --prefix examples/zalo-oa-law-bot test",
      "npm --prefix examples/slack-lark-law-bot test",
      "npm --prefix examples/discord-law-bot test",
      "npm --prefix examples/teams-law-bot test",
      "examples/telegram-law-bot/test/*.test.ts",
    ]) {
      assert.ok(
        ciYaml.includes(requiredRef),
        `.github/workflows/ci.yml must wire ${requiredRef}`
      );
    }
  });
});
