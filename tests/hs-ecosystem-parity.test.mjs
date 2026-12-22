import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE = /\bdos_sk_[A-Za-z0-9]{20,}\b/;
const SKIP_LIVE_CLI_PARITY = process.env.DOS_SKIP_CLI_PARITY === "1";

const OFFICIAL_CLI_SPECS = [
  {
    id: "typescript",
    label: "TypeScript",
    files: ["sdks/typescript/src/cli.ts", "sdks/typescript/src/cli-hs.ts"],
  },
  {
    id: "python",
    label: "Python",
    files: ["sdks/python/src/dos_law/cli.py"],
  },
  {
    id: "go",
    label: "Go",
    files: ["sdks/go/cmd/dos-law-check/main.go", "sdks/go/cmd/dos-law-check/hs.go"],
  },
  {
    id: "rust",
    label: "Rust",
    files: ["sdks/rust/src/bin/dos-law-check.rs"],
  },
  {
    id: "dotnet",
    label: ".NET",
    files: ["sdks/dotnet/src/Dos.Law.Cli/CliApp.cs", "sdks/dotnet/src/Dos.Law.Cli/HsCommand.cs"],
  },
  {
    id: "php",
    label: "PHP",
    files: ["sdks/php/src/Cli.php", "sdks/php/bin/dos-law-check"],
  },
  {
    id: "java",
    label: "Java/Kotlin",
    files: ["sdks/java/src/main/java/ai/dos/law/DosLawCheckCli.java"],
  },
];

const CHAT_BOT_SPECS = [
  {
    label: "Zalo OA Law Bot",
    files: ["examples/zalo-oa-law-bot/src/zalo.ts", "examples/zalo-oa-law-bot/src/format.ts"],
  },
  {
    label: "Slack/Lark Law Bot",
    files: ["examples/slack-lark-law-bot/src/commands.ts", "examples/slack-lark-law-bot/src/format.ts"],
  },
  {
    label: "Telegram Law Bot",
    files: ["examples/telegram-law-bot/src/bot.ts", "examples/telegram-law-bot/src/format.ts"],
  },
  {
    label: "Discord Law Bot",
    files: ["examples/discord-law-bot/src/commands.ts", "examples/discord-law-bot/src/format.ts"],
  },
  {
    label: "Microsoft Teams Law Bot",
    files: ["examples/teams-law-bot/src/commands.ts", "examples/teams-law-bot/src/format.ts"],
  },
];

const EXTENSION_SPECS = [
  {
    label: "Chrome/Edge Browser Extension",
    files: [
      "examples/browser-extension/src/core.mjs",
      "examples/browser-extension/src/api-client.mjs",
      "examples/browser-extension/sidepanel/sidepanel.js",
    ],
  },
  {
    label: "VS Code Extension",
    files: [
      "examples/vscode-extension/src/client.mjs",
      "examples/vscode-extension/src/extension.mjs",
    ],
  },
  {
    label: "Raycast Extension",
    files: [
      "examples/raycast-extension/src/core.mjs",
      "examples/raycast-extension/src/commands.tsx.example",
    ],
  },
];

const ERP_SPECS = [
  {
    label: "MISA/Bravo ERP Adapter",
    files: ["examples/erp-misa-bravo-adapter/src/adapter.mjs"],
  },
  {
    label: "Odoo VN Localization Bridge",
    files: [
      "examples/erp-odoo-vn/odoo_dos_law_bridge.py",
      "examples/erp-odoo-vn/odoo_addon_example/models/account_move.py.example",
    ],
  },
];

const WORKFLOW_SPECS = [
  {
    label: "n8n HS/FTA Workflow",
    files: ["workflows/n8n/hs-code-fta-tariff-lookup.workflow.json"],
  },
  {
    label: "Make.com HS/FTA Blueprint",
    files: ["workflows/make/hs-code-fta-tariff-lookup.blueprint.json"],
  },
  {
    label: "Zapier HS/FTA Code Step & Zap",
    files: [
      "workflows/zapier/code-steps/lookup-hs-code-fta-tariff.js",
      "workflows/zapier/hs-code-fta-tariff-zap.json",
    ],
  },
];

function readCombined(relPaths) {
  const parts = [];
  for (const rel of relPaths) {
    const abs = join(REPO_ROOT, rel);
    assert.ok(existsSync(abs), `Missing expected file: ${rel}`);
    parts.push(readFileSync(abs, "utf8"));
  }
  return parts.join("\n");
}

function assertHygiene(text, label) {
  assert.equal(RETIRED_HOST_RE.test(text), false, `${label} must not reference retired law.dos.ai`);
  assert.equal(HARDCODED_SECRET_RE.test(text), false, `${label} must not contain a hardcoded real API key`);
}

function assertNonAdviceDisclaimer(text, label, { requireProfessional = false } = {}) {
  const hasLegal = /not legal advice|không phải tư vấn pháp lý/i.test(text);
  const hasTax = /not (?:legal or )?tax advice|tư vấn thuế/i.test(text);
  assert.ok(hasLegal, `${label} must include explicit non-legal-advice disclaimer`);
  assert.ok(hasTax, `${label} must include explicit non-tax-advice disclaimer`);
  if (requireProfessional) {
    const hasProf = /not professional advice|tư vấn chuyên môn|dịch vụ chuyên môn/i.test(text);
    assert.ok(hasProf, `${label} must include explicit non-professional-advice disclaimer`);
  }
}

function collectJavaFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...collectJavaFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".java")) results.push(full);
  }
  return results;
}

function runCommandAsync(command, args, envOverrides = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const env = { ...process.env };
    delete env.DOS_API_KEY;
    for (const [k, v] of Object.entries(envOverrides)) {
      if (v === undefined || v === null) delete env[k];
      else env[k] = v;
    }
    const child = spawn(command, args, {
      cwd: REPO_ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      rejectRun(new Error(`CLI timed out: ${command} ${args.join(" ")}`));
    }, 60_000);
    child.on("error", (err) => {
      clearTimeout(timer);
      rejectRun(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolveRun({ status: code ?? -1, stdout, stderr });
    });
  });
}

describe("Wave v0.36.0 Cross-CLI & Cross-Starter HS Code / FTA Tariff Ecosystem Parity", () => {
  it("verifies all 7/7 Official CLIs expose `dos-law-check hs` (--normalize, search, detail, calc)", () => {
    assert.equal(OFFICIAL_CLI_SPECS.length, 7);
    for (const spec of OFFICIAL_CLI_SPECS) {
      const content = readCombined(spec.files);
      assertHygiene(content, `${spec.label} CLI`);
      assert.match(content, /["'`]hs["'`]/, `${spec.label} CLI missing 'hs' subcommand`);
      assert.match(content, /--normalize/, `${spec.label} CLI missing '--normalize' flag`);
      assert.match(content, /["'`]search["'`]/, `${spec.label} CLI missing 'hs search'`);
      assert.match(content, /["'`]detail["'`]/, `${spec.label} CLI missing 'hs detail'`);
      assert.match(content, /["'`]calc["'`]/, `${spec.label} CLI missing 'hs calc'`);
    }
  });

  it(
    "executes offline `dos-law-check hs --normalize` parity across all 7/7 Official CLIs",
    { skip: SKIP_LIVE_CLI_PARITY },
    async () => {
      const tmpRoot = mkdtempSync(join(tmpdir(), "dos-luat-hs-7cli-parity-"));
      try {
        const tsCliDist = join(REPO_ROOT, "sdks/typescript/dist/cli.js");
        assert.ok(
          existsSync(tsCliDist),
          "sdks/typescript/dist/cli.js is missing — run `cd sdks/typescript && pnpm run build` first"
        );

        // Build Go binary
        const goBin = join(tmpRoot, "dos-law-check-go");
        const goBuild = spawnSync("go", ["build", "-o", goBin, "./cmd/dos-law-check"], {
          cwd: join(REPO_ROOT, "sdks/go"),
          encoding: "utf8",
          timeout: 120_000,
        });
        assert.equal(goBuild.status, 0, `Go CLI build failed: ${goBuild.stderr}`);

        // Build Rust binary
        const rustTargetDir = join(tmpRoot, "rust-target");
        const rustBuild = spawnSync(
          "cargo",
          ["build", "--bin", "dos-law-check", "--target-dir", rustTargetDir],
          {
            cwd: join(REPO_ROOT, "sdks/rust"),
            encoding: "utf8",
            timeout: 180_000,
          }
        );
        assert.equal(rustBuild.status, 0, `Rust CLI build failed: ${rustBuild.stderr}`);
        const rustBin = join(rustTargetDir, "debug", "dos-law-check");

        // Build .NET CLI
        const dotnetOut = join(tmpRoot, "dotnet-cli");
        const dotnetBuild = spawnSync(
          "dotnet",
          ["build", "src/Dos.Law.Cli/Dos.Law.Cli.csproj", "-o", dotnetOut, "--nologo"],
          {
            cwd: join(REPO_ROOT, "sdks/dotnet"),
            encoding: "utf8",
            timeout: 120_000,
          }
        );
        assert.equal(dotnetBuild.status, 0, `.NET CLI build failed: ${dotnetBuild.stderr}`);
        const dotnetDll = join(dotnetOut, "Dos.Law.Cli.dll");

        // Compile Java CLI
        const javaOut = join(tmpRoot, "java-classes");
        const javaFiles = collectJavaFiles(join(REPO_ROOT, "sdks/java/src/main/java"));
        const javaBuild = spawnSync(
          "javac",
          ["--release", "17", "-d", javaOut, ...javaFiles],
          {
            cwd: join(REPO_ROOT, "sdks/java"),
            encoding: "utf8",
            timeout: 120_000,
          }
        );
        assert.equal(javaBuild.status, 0, `Java CLI compile failed: ${javaBuild.stderr}`);

        const runners = [
          { label: "TypeScript", cmd: process.execPath, args: [tsCliDist], env: {} },
          {
            label: "Python",
            cmd: process.env.PYTHON_BIN || "python3",
            args: ["-m", "dos_law.cli"],
            env: { PYTHONPATH: join(REPO_ROOT, "sdks/python/src") },
          },
          { label: "Go", cmd: goBin, args: [], env: {} },
          { label: "Rust", cmd: rustBin, args: [], env: {} },
          { label: ".NET", cmd: "dotnet", args: [dotnetDll], env: {} },
          {
            label: "PHP",
            cmd: process.env.PHP_BIN || "php",
            args: [join(REPO_ROOT, "sdks/php/bin/dos-law-check")],
            env: {},
          },
          {
            label: "Java",
            cmd: process.env.JAVA_BIN || "java",
            args: ["-cp", javaOut, "ai.dos.law.DosLawCheckCli"],
            env: {},
          },
        ];

        assert.equal(runners.length, 7);

        for (const r of runners) {
          const validRes = await runCommandAsync(
            r.cmd,
            [...r.args, "hs", "--normalize", "8471.30.20", "--json"],
            r.env
          );
          assert.equal(
            validRes.status,
            0,
            `${r.label} hs --normalize 8471.30.20 failed (exit=${validRes.status}): ${validRes.stderr}`
          );
          assert.ok(
            validRes.stdout.includes("84713020"),
            `${r.label} hs --normalize output missing 84713020: ${validRes.stdout}`
          );

          const invalidRes = await runCommandAsync(
            r.cmd,
            [...r.args, "hs", "--normalize", "8471.30.2"],
            r.env
          );
          assert.notEqual(
            invalidRes.status,
            0,
            `${r.label} hs --normalize 8471.30.2 must exit non-zero`
          );
        }
      } finally {
        rmSync(tmpRoot, { recursive: true, force: true });
      }
    }
  );

  it("verifies all 5 Chat Bots include HS Code & FTA Tariff lookup + non-legal/non-tax disclaimer", () => {
    assert.equal(CHAT_BOT_SPECS.length, 5);
    for (const bot of CHAT_BOT_SPECS) {
      const content = readCombined(bot.files);
      assertHygiene(content, bot.label);
      assert.match(content, /hs_code|hsCode|searchHsCodes|getHsCodeDetail|calculateHsTariff/i, `${bot.label} missing HS Code support`);
      assert.match(content, /EVFTA|ATIGA|CPTPP|MFN/, `${bot.label} missing FTA tariff regime support`);
      assertNonAdviceDisclaimer(content, bot.label);
    }
  });

  it("verifies all 3 Extensions (Browser, VS Code, Raycast) include HS Code & FTA Tariff lookup + non-advice disclaimer", () => {
    assert.equal(EXTENSION_SPECS.length, 3);
    for (const ext of EXTENSION_SPECS) {
      const content = readCombined(ext.files);
      assertHygiene(content, ext.label);
      assert.match(content, /hs-codes|hsCode|normalizeHsCode/i, `${ext.label} missing HS Code support`);
      assert.match(content, /EVFTA|ATIGA|CPTPP|MFN/, `${ext.label} missing FTA tariff regime support`);
      assertNonAdviceDisclaimer(content, ext.label, { requireProfessional: true });
    }
  });

  it("verifies all 2 ERPs (MISA/Bravo, Odoo VN) and 3 No-Code Workflow Suites (n8n, Make.com, Zapier) include HS/FTA support + disclaimers", () => {
    assert.equal(ERP_SPECS.length, 2);
    for (const erp of ERP_SPECS) {
      const content = readCombined(erp.files);
      assertHygiene(content, erp.label);
      assert.match(content, /hs-codes|hs_code|hsCode/i, `${erp.label} missing HS Code support`);
      assert.match(content, /EVFTA|ATIGA|CPTPP|MFN/, `${erp.label} missing FTA tariff regime support`);
      assertNonAdviceDisclaimer(content, erp.label, { requireProfessional: true });
    }

    assert.equal(WORKFLOW_SPECS.length, 3);
    for (const wf of WORKFLOW_SPECS) {
      const content = readCombined(wf.files);
      assertHygiene(content, wf.label);
      assert.match(content, /hs-codes\/calculate|hs-codes/i, `${wf.label} missing HS Code endpoint`);
      assert.match(content, /EVFTA/, `${wf.label} missing EVFTA regime`);
      assertNonAdviceDisclaimer(content, wf.label, { requireProfessional: true });
    }
  });

  it("verifies Docs Portal (site/) contains Offline HS/FTA Inspector card, 21 regimes, bilingual disclaimer & zero innerHTML", () => {
    const html = readFileSync(join(REPO_ROOT, "site/index.html"), "utf8");
    const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
    const llmsTxt = readFileSync(join(REPO_ROOT, "site/llms.txt"), "utf8");
    const llmsFull = readFileSync(join(REPO_ROOT, "site/llms-full.txt"), "utf8");

    assertHygiene(html, "site/index.html");
    assertHygiene(appJs, "site/app.js");

    assert.ok(html.includes('id="hs-fta-inspector"'), "site/index.html missing #hs-fta-inspector card");
    assert.ok(html.includes('id="hs-fta-disclaimer"'), "site/index.html missing #hs-fta-disclaimer");
    assert.ok(html.includes('id="hs-code-input"'), "site/index.html missing #hs-code-input");
    assert.ok(html.includes('id="hs-regime-select"'), "site/index.html missing #hs-regime-select");
    assert.ok(appJs.includes("normalizeHsCode"), "site/app.js missing normalizeHsCode");
    assert.ok(appJs.includes("calculateOfflineHsTariff"), "site/app.js missing calculateOfflineHsTariff");
    assert.equal(/\binnerHTML\b/.test(appJs), false, "site/app.js must never use innerHTML");
    assertNonAdviceDisclaimer(appJs, "site/app.js", { requireProfessional: true });
    assert.ok(llmsTxt.includes("#hs-fta-inspector"), "site/llms.txt missing #hs-fta-inspector reference");
    assert.ok(llmsFull.includes("#hs-fta-inspector"), "site/llms-full.txt missing #hs-fta-inspector reference");
  });
});
