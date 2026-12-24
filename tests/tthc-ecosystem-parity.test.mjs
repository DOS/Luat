import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { OFFLINE_PROCEDURE_FIXTURES as AUDIT_OFFLINE_PROCEDURE_FIXTURES } from "../actions/audit-citations/procedure-hs-audit.mjs";
import { OFFLINE_PROCEDURE_FIXTURES as VENDOR_OFFLINE_PROCEDURE_FIXTURES } from "../actions/vendor-risk-gate/run-action.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE = /\bdos_sk_[A-Za-z0-9]{20,}\b/;
const SKIP_LIVE_CLI_PARITY = process.env.DOS_SKIP_CLI_PARITY === "1";

const OFFICIAL_CLI_SPECS = [
  {
    id: "typescript",
    label: "TypeScript",
    files: ["sdks/typescript/src/cli.ts", "sdks/typescript/src/cli-procedures.ts"],
  },
  {
    id: "python",
    label: "Python",
    files: ["sdks/python/src/dos_law/cli.py"],
  },
  {
    id: "go",
    label: "Go",
    files: ["sdks/go/cmd/dos-law-check/main.go", "sdks/go/cmd/dos-law-check/procedures.go"],
  },
  {
    id: "rust",
    label: "Rust",
    files: ["sdks/rust/src/bin/dos-law-check.rs"],
  },
  {
    id: "dotnet",
    label: ".NET",
    files: [
      "sdks/dotnet/src/Dos.Law.Cli/CliApp.cs",
      "sdks/dotnet/src/Dos.Law.Cli/ProceduresCommand.cs",
    ],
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

const SCENARIO_AND_SPREADSHEET_SPECS = [
  {
    label: "Bruno Scenario 7 (TTHC Drift Audit)",
    files: [
      "collections/bruno/scenarios/07-admin-procedures-drift-audit/01-search-procedures.bru",
      "collections/bruno/scenarios/07-admin-procedures-drift-audit/02-get-procedure-detail.bru",
      "collections/bruno/scenarios/07-admin-procedures-drift-audit/03-check-legal-basis-effectiveness.bru",
      "collections/bruno/scenarios/07-admin-procedures-drift-audit/04-verify-procedure-legal-basis-citation.bru",
    ],
  },
  {
    label: "Google Sheets Apps Script (TTHC)",
    files: ["examples/google-sheets/Code.gs", "examples/google-sheets/README.md"],
  },
  {
    label: "Microsoft Excel Office Scripts (TTHC)",
    files: [
      "examples/excel-office-scripts/dos-law-excel-core.mjs",
      "examples/excel-office-scripts/dos-law-excel.osts",
    ],
  },
];

const WORKFLOW_SPECS = [
  {
    label: "n8n TTHC Drift Alert Workflow",
    files: ["workflows/n8n/tthc-procedure-drift-alert.workflow.json"],
  },
  {
    label: "Make.com TTHC Drift Alert Blueprint",
    files: ["workflows/make/tthc-procedure-drift-alert.blueprint.json"],
  },
  {
    label: "Zapier TTHC Drift Alert Code Step & Zap",
    files: [
      "workflows/zapier/code-steps/audit-tthc-procedure-drift.js",
      "workflows/zapier/tthc-procedure-drift-alert-zap.json",
    ],
  },
];

const WORD_ADDIN_FILES = [
  "examples/word-addin/manifest.xml",
  "examples/word-addin/package.json",
  "examples/word-addin/src/core.mjs",
  "examples/word-addin/src/api-client.mjs",
  "examples/word-addin/taskpane/taskpane.html",
  "examples/word-addin/taskpane/taskpane.js",
  "examples/word-addin/README.md",
  "examples/word-addin/README.vi.md",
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

function assertNonProfessionalAdviceDisclaimer(text, label) {
  const hasLegal = /not legal advice|do not constitute legal|không phải tư vấn pháp lý/i.test(text);
  const hasProf = /not professional advice|legal or professional advice|tư vấn chuyên môn|dịch vụ hành chính công|dịch vụ chuyên môn/i.test(
    text
  );
  assert.ok(hasLegal, `${label} must include explicit non-legal-advice disclaimer`);
  assert.ok(hasProf, `${label} must include explicit non-professional-advice disclaimer`);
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

describe("Wave v0.38.0 Cross-CLI, Cross-Starter TTHC & Word Add-in Ecosystem Parity", () => {
  it("verifies all 7/7 Official CLIs expose `dos-law-check procedures` (--validate-code, search, detail)", () => {
    assert.equal(OFFICIAL_CLI_SPECS.length, 7);
    for (const spec of OFFICIAL_CLI_SPECS) {
      const content = readCombined(spec.files);
      assertHygiene(content, `${spec.label} CLI`);
      assert.match(content, /["'`]procedures["'`]/, `${spec.label} CLI missing 'procedures' subcommand`);
      assert.match(content, /--validate-code/, `${spec.label} CLI missing '--validate-code' flag`);
      assert.match(content, /["'`]search["'`]/, `${spec.label} CLI missing 'procedures search'`);
      assert.match(content, /["'`]detail["'`]/, `${spec.label} CLI missing 'procedures detail'`);
    }
  });

  it(
    "executes offline `dos-law-check procedures --validate-code` parity across all 7/7 Official CLIs",
    { skip: SKIP_LIVE_CLI_PARITY },
    async () => {
      const tmpRoot = mkdtempSync(join(tmpdir(), "dos-luat-tthc-7cli-parity-"));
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
          const validCodeRes = await runCommandAsync(
            r.cmd,
            [...r.args, "procedures", "--validate-code", "2.002043", "--json"],
            r.env
          );
          assert.equal(
            validCodeRes.status,
            0,
            `${r.label} procedures --validate-code 2.002043 failed (exit=${validCodeRes.status}): ${validCodeRes.stderr}`
          );
          assert.ok(
            validCodeRes.stdout.includes("2.002043"),
            `${r.label} procedures --validate-code output missing 2.002043: ${validCodeRes.stdout}`
          );

          const validSlugRes = await runCommandAsync(
            r.cmd,
            [
              ...r.args,
              "procedures",
              "--validate-code",
              "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
              "--json",
            ],
            r.env
          );
          assert.equal(
            validSlugRes.status,
            0,
            `${r.label} procedures --validate-code slug failed (exit=${validSlugRes.status}): ${validSlugRes.stderr}`
          );

          const traversalRes = await runCommandAsync(
            r.cmd,
            [...r.args, "procedures", "--validate-code", "../etc/passwd"],
            r.env
          );
          assert.notEqual(
            traversalRes.status,
            0,
            `${r.label} procedures --validate-code ../etc/passwd must exit non-zero`
          );

          const spaceRes = await runCommandAsync(
            r.cmd,
            [...r.args, "procedures", "--validate-code", "2.002043 extra"],
            r.env
          );
          assert.notEqual(
            spaceRes.status,
            0,
            `${r.label} procedures --validate-code with whitespace must exit non-zero`
          );

          // Issue #545: verify offline --mock fixtures across all 7/7 CLIs report
          // replaced Decree 01/2021/NĐ-CP as expired (naming 168/2025/NĐ-CP) and
          // map "Đăng ký khai sinh" to official MOJ/DVCQG code 1.001193.
          const enterpriseCode = r.label === "Python" ? "2.002043.H26" : "2.002043";
          const detailRes = await runCommandAsync(
            r.cmd,
            [...r.args, "procedures", "detail", enterpriseCode, "--mock", "--json"],
            r.env
          );
          assert.equal(
            detailRes.status,
            0,
            `${r.label} procedures detail ${enterpriseCode} --mock --json failed: ${detailRes.stderr}`
          );
          const detailJson = JSON.parse(detailRes.stdout);
          const decreeBasis = (detailJson.legal_bases || []).find(
            (b) => b.doc_number === "01/2021/NĐ-CP"
          );
          assert.ok(decreeBasis, `${r.label} detail missing 01/2021/NĐ-CP legal basis`);
          assert.equal(
            decreeBasis.effectiveness_status,
            "expired",
            `${r.label} must report 01/2021/NĐ-CP as expired`
          );
          assert.equal(
            decreeBasis.drift_alert,
            true,
            `${r.label} must set drift_alert=true for 01/2021/NĐ-CP`
          );
          assert.equal(
            decreeBasis.drift_severity,
            "expired",
            `${r.label} must set drift_severity=expired for 01/2021/NĐ-CP`
          );
          assert.match(
            String(decreeBasis.drift_message || ""),
            /168\/2025\/NĐ-CP/,
            `${r.label} drift_message must name replacement Decree 168/2025/NĐ-CP`
          );

          const birthSearchRes = await runCommandAsync(
            r.cmd,
            [...r.args, "procedures", "search", "khai sinh", "--mock", "--json"],
            r.env
          );
          assert.equal(
            birthSearchRes.status,
            0,
            `${r.label} procedures search "khai sinh" --mock --json failed: ${birthSearchRes.stderr}`
          );
          const birthJson = JSON.parse(birthSearchRes.stdout);
          const birthItem = (birthJson.items || []).find((i) => i.name === "Đăng ký khai sinh");
          assert.ok(birthItem, `${r.label} mock search missing "Đăng ký khai sinh"`);
          assert.equal(
            birthItem.procedure_code,
            "1.001193",
            `${r.label} must map "Đăng ký khai sinh" to official MOJ/DVCQG code 1.001193`
          );
          assert.ok(
            String(birthItem.source_url || "").includes("ma_thu_tuc=1.001193"),
            `${r.label} source_url must reference ma_thu_tuc=1.001193`
          );
        }
      } finally {
        rmSync(tmpRoot, { recursive: true, force: true });
      }
    }
  );

  it("verifies all 5 Chat Bots include /thutuc TTHC lookup + non-professional-advice disclaimer", () => {
    assert.equal(CHAT_BOT_SPECS.length, 5);
    for (const bot of CHAT_BOT_SPECS) {
      const content = readCombined(bot.files);
      assertHygiene(content, bot.label);
      assert.match(content, /\bthutuc\b/i, `${bot.label} missing /thutuc command support`);
      assert.match(content, /searchProcedures|getProcedure|dichvucong\.gov\.vn/i, `${bot.label} missing TTHC procedure lookup`);
      assertNonProfessionalAdviceDisclaimer(content, bot.label);
    }
  });

  it("verifies all 3 Extensions (Browser, VS Code, Raycast) include DVCQG TTHC lookup + non-professional-advice disclaimer", () => {
    assert.equal(EXTENSION_SPECS.length, 3);
    for (const ext of EXTENSION_SPECS) {
      const content = readCombined(ext.files);
      assertHygiene(content, ext.label);
      assert.match(content, /dichvucong\.gov\.vn/i, `${ext.label} missing DVCQG URL support`);
      assert.match(content, /\/procedures|searchProcedures|getProcedure/i, `${ext.label} missing TTHC endpoint support`);
      assertNonProfessionalAdviceDisclaimer(content, ext.label);
    }
  });

  it("verifies Scenario 7, Sheets/Excel & all 3 No-Code Workflow Suites (n8n, Make.com, Zapier) include TTHC support + disclaimers", () => {
    assert.equal(SCENARIO_AND_SPREADSHEET_SPECS.length, 3);
    for (const item of SCENARIO_AND_SPREADSHEET_SPECS) {
      const content = readCombined(item.files);
      assertHygiene(content, item.label);
      assert.match(content, /\/procedures|searchProcedures|getProcedure|TTHC/i, `${item.label} missing TTHC support`);
    }
    const sheetsContent = readCombined(SCENARIO_AND_SPREADSHEET_SPECS[1].files);
    assertNonProfessionalAdviceDisclaimer(sheetsContent, "Google Sheets Apps Script");
    const excelContent = readCombined(SCENARIO_AND_SPREADSHEET_SPECS[2].files);
    assertNonProfessionalAdviceDisclaimer(excelContent, "Microsoft Excel Office Scripts");

    assert.equal(WORKFLOW_SPECS.length, 3);
    for (const wf of WORKFLOW_SPECS) {
      const content = readCombined(wf.files);
      assertHygiene(content, wf.label);
      assert.match(content, /\/procedures/i, `${wf.label} missing /procedures endpoint`);
      assert.match(content, /dichvucong\.gov\.vn/i, `${wf.label} missing DVCQG provenance check`);
      assertNonProfessionalAdviceDisclaimer(content, wf.label);
    }
  });

  it("verifies Microsoft Word Add-in starter (examples/word-addin/) includes citation verification, MST risk, TTHC lookup, zero innerHTML & disclaimers", () => {
    const combined = readCombined(WORD_ADDIN_FILES);
    assertHygiene(combined, "Microsoft Word Add-in");
    assert.match(combined, /\/verify-citations|verifyCitation/i, "Word Add-in missing citation verification");
    assert.match(combined, /\/risk\/lookup|lookupBusinessRisk/i, "Word Add-in missing MST risk lookup");
    assert.match(combined, /\/procedures|getProcedure|searchProcedures/i, "Word Add-in missing TTHC lookup");
    assertNonProfessionalAdviceDisclaimer(combined, "Microsoft Word Add-in");

    const taskpaneJs = readFileSync(join(REPO_ROOT, "examples/word-addin/taskpane/taskpane.js"), "utf8");
    assert.equal(
      /\.innerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/.test(taskpaneJs),
      false,
      "Word Add-in taskpane.js must never use innerHTML/outerHTML/insertAdjacentHTML"
    );
  });

  it("enforces Issue #545 offline fixture parity across all 7 CLIs and GitHub Actions (Decree 01/2021/NĐ-CP expired + official DVCQG codes)", () => {
    const actionFixtureSets = [
      ["actions/audit-citations", AUDIT_OFFLINE_PROCEDURE_FIXTURES],
      ["actions/vendor-risk-gate", VENDOR_OFFLINE_PROCEDURE_FIXTURES],
    ];
    for (const [label, fixtures] of actionFixtureSets) {
      assert.equal(fixtures["1.007410"], undefined, `${label} must not ship mismatched code 1.007410`);
      assert.equal(fixtures["1.004912"], undefined, `${label} must not ship unverified code 1.004912`);

      const birth = fixtures["1.001193"];
      assert.ok(birth, `${label} must ship official MOJ/DVCQG code 1.001193`);
      assert.equal(birth.name, "Đăng ký khai sinh");
      assert.ok(birth.source_url.includes("ma_thu_tuc=1.001193"));

      const travel = fixtures["1.004602"];
      assert.ok(travel, `${label} must ship official DVCQG code 1.004602`);
      assert.equal(travel.name, "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế");
      assert.ok(travel.source_url.includes("ma_thu_tuc=1.004602"));

      let checkedDecree = 0;
      for (const fixture of Object.values(fixtures)) {
        for (const lb of fixture.legal_bases || []) {
          if (lb.doc_number === "01/2021/NĐ-CP") {
            checkedDecree += 1;
            assert.equal(
              lb.effectiveness_status,
              "expired",
              `${label} ${fixture.procedure_code} must report 01/2021/NĐ-CP as expired`
            );
            assert.equal(
              lb.drift_alert,
              true,
              `${label} ${fixture.procedure_code} must set drift_alert=true for 01/2021/NĐ-CP`
            );
            assert.equal(
              lb.drift_severity,
              "expired",
              `${label} ${fixture.procedure_code} must set drift_severity=expired for 01/2021/NĐ-CP`
            );
            assert.match(
              String(lb.drift_message || ""),
              /168\/2025\/NĐ-CP/,
              `${label} ${fixture.procedure_code} drift_message must name 168/2025/NĐ-CP`
            );
          }
        }
      }
      assert.ok(checkedDecree >= 2, `${label} expected >= 2 fixtures referencing 01/2021/NĐ-CP`);
    }

    for (const spec of OFFICIAL_CLI_SPECS) {
      const content = readCombined(spec.files);
      assert.equal(
        /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/.test(content),
        false,
        `${spec.label} CLI must not contain obsolete/mismatched procedure codes (1.007410, 1.004567, 1.004912)`
      );
      assert.match(content, /1\.001193/, `${spec.label} CLI must use official code 1.001193 for Đăng ký khai sinh`);
      assert.match(content, /168\/2025\/NĐ-CP/, `${spec.label} CLI must name replacement Decree 168/2025/NĐ-CP`);
    }

    // Issue #545: assert remaining offline samples & Docs Portal never regress Decree 01/2021/NĐ-CP
    // to valid/effective/amended or reintroduce mismatched DVCQG codes (1.007410, 1.004912).
    const offlineSampleFiles = [
      "site/app.js",
      "site/index.html",
      "examples/notion-legal-sync/src/sync.mjs",
      "examples/playwright-demos/src/demo-server.mjs",
      "examples/sandbox-templates/mcp-agent-inspector/index.mjs",
      "examples/python/integration_crewai.py",
      "examples/python/integration_google_adk.py",
      "examples/python/integration_pydantic_ai.py",
      "examples/python/integration_llamaindex.py",
      "examples/typescript/integration-claude-agent.ts",
    ];
    for (const rel of offlineSampleFiles) {
      const content = readFileSync(join(REPO_ROOT, rel), "utf8");
      assert.equal(
        /\b1\.007410\b|\b1\.004912\b/.test(content),
        false,
        `${rel} must not contain obsolete/mismatched procedure codes (1.007410, 1.004912)`
      );
      if (content.includes("01/2021/NĐ-CP")) {
        assert.match(
          content,
          /168\/2025\/NĐ-CP/,
          `${rel} referencing 01/2021/NĐ-CP must name replacement Decree 168/2025/NĐ-CP`
        );
        assert.equal(
          /01\/2021\/NĐ-CP["'][\s\S]{0,220}effectiveness_status["']?\s*:\s*["'](?:valid|effective|amended)["']/.test(
            content
          ),
          false,
          `${rel} must mark 01/2021/NĐ-CP as expired (never valid/effective/amended)`
        );
        if (rel !== "examples/notion-legal-sync/src/sync.mjs") {
          assert.equal(
            /01\/2021\/NĐ-CP["'][\s\S]{0,320}drift_alert["']?\s*:\s*(?:false|False)\b/.test(
              content
            ),
            false,
            `${rel} must set drift_alert=true for expired 01/2021/NĐ-CP`
          );
        }
      }
    }
    const siteHtml = readFileSync(join(REPO_ROOT, "site/index.html"), "utf8");
    const siteAppJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
    assert.ok(siteHtml.includes('data-tthc-preset="1.004602"'), "site/index.html must use official DVCQG code 1.004602");
    assert.ok(siteAppJs.includes("1.004602"), "site/app.js must use official DVCQG code 1.004602");
    assert.equal(
      /drift_severity\s*:\s*["']warning["']/.test(siteAppJs),
      false,
      "site/app.js must not use non-enum drift_severity: 'warning'"
    );
    const agentSampleFiles = [
      "examples/python/integration_crewai.py",
      "examples/python/integration_google_adk.py",
      "examples/python/integration_pydantic_ai.py",
      "examples/python/integration_llamaindex.py",
      "examples/typescript/integration-claude-agent.ts",
    ];
    for (const rel of agentSampleFiles) {
      const content = readFileSync(join(REPO_ROOT, rel), "utf8");
      assert.equal(
        /has_drift_alert["']?\s*:\s*(?:false|False)\b/.test(content),
        false,
        `${rel} must set top-level has_drift_alert=true for expired 01/2021/NĐ-CP`
      );
    }
  });

  it("verifies Docs Portal (site/) contains Offline TTHC Inspector card (#tthc-inspector), bilingual disclaimer & zero innerHTML", () => {
    const html = readFileSync(join(REPO_ROOT, "site/index.html"), "utf8");
    const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
    const llmsTxt = readFileSync(join(REPO_ROOT, "site/llms.txt"), "utf8");
    const llmsFull = readFileSync(join(REPO_ROOT, "site/llms-full.txt"), "utf8");

    assertHygiene(html, "site/index.html");
    assertHygiene(appJs, "site/app.js");

    assert.ok(html.includes('id="tthc-inspector"'), "site/index.html missing #tthc-inspector card");
    assert.ok(html.includes('id="tthc-disclaimer"'), "site/index.html missing #tthc-disclaimer");
    assert.ok(html.includes('id="tthc-code-input"'), "site/index.html missing #tthc-code-input");
    assert.ok(html.includes('id="tthc-url-input"'), "site/index.html missing #tthc-url-input");
    assert.ok(appJs.includes("validateProcedureCodeOrSlug"), "site/app.js missing validateProcedureCodeOrSlug");
    assert.ok(appJs.includes("inspectDvcqgSourceUrl"), "site/app.js missing inspectDvcqgSourceUrl");
    assert.equal(/\binnerHTML\b/.test(appJs), false, "site/app.js must never use innerHTML");
    assertNonProfessionalAdviceDisclaimer(appJs, "site/app.js");
    assert.ok(llmsTxt.includes("#tthc-inspector"), "site/llms.txt missing #tthc-inspector reference");
    assert.ok(llmsFull.includes("#tthc-inspector"), "site/llms-full.txt missing #tthc-inspector reference");
  });
});
