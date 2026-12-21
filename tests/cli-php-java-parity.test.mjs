import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const PHP_BIN = process.env.PHP_BIN || "php";
const JAVAC_BIN = process.env.JAVAC_BIN || "javac";
const JAVA_BIN = process.env.JAVA_BIN || "java";

const DEGRADED_WARNING_LINE =
  "Warning: catalog response is degraded (partial/fallback results; Cache-Control: no-store).";

const EXPECTED_MCP_TEST_STEPS = [
  "initialize",
  "tools/list",
  "tools/call:search_laws",
  "tools/call:verify_citation",
  "tools/call:check_effectiveness",
  "tools/call:assess_regulatory_impact",
  "tools/call:search_precedents",
  "tools/call:search_templates",
];

const FAKE_SECRET = "dos_sk_test_parity_secret_9876543210";
const REAL_SECRET_RE = /dos_sk_[A-Za-z0-9_]{16,}/;

const serverJson = JSON.parse(readFileSync(join(REPO_ROOT, "server.json"), "utf8"));
const EXPECTED_VERSION = serverJson.version;

function collectJavaFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJavaFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".java")) {
      results.push(fullPath);
    }
  }
  return results;
}

function runCliAsync(command, baseArgs, cliArgs, envOverrides = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const env = { ...process.env };
    delete env.DOS_API_KEY;
    for (const [key, val] of Object.entries(envOverrides)) {
      if (val === undefined || val === null) {
        delete env[key];
      } else {
        env[key] = val;
      }
    }

    const child = spawn(command, [...baseArgs, ...cliArgs], {
      cwd: REPO_ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      rejectRun(
        new Error(
          `CLI timed out after 30s: ${command} ${[...baseArgs, ...cliArgs].join(" ")}`
        )
      );
    }, 30_000);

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

function buildPhpCli() {
  const binPath = join(REPO_ROOT, "sdks/php/bin/dos-law-check");
  assert.ok(existsSync(binPath), `PHP CLI entrypoint missing at ${binPath}`);
  return { label: "PHP", command: PHP_BIN, baseArgs: [binPath] };
}

function buildJavaCli(tmpRoot) {
  const outDir = join(tmpRoot, "java-classes");
  const javaSrcDir = join(REPO_ROOT, "sdks/java/src/main/java");
  const javaFiles = collectJavaFiles(javaSrcDir);
  assert.ok(javaFiles.length > 0, `No Java source files found under ${javaSrcDir}`);

  const res = spawnSync(
    JAVAC_BIN,
    ["--release", "17", "-Xlint:all", "-Werror", "-d", outDir, ...javaFiles],
    {
      cwd: join(REPO_ROOT, "sdks/java"),
      encoding: "utf8",
      timeout: 120_000,
    }
  );
  assert.equal(
    res.status,
    0,
    `Java CLI javac --release 17 build failed (status=${res.status}):\nstdout: ${res.stdout}\nstderr: ${res.stderr}`
  );
  const cliClass = join(outDir, "ai/dos/law/DosLawCheckCli.class");
  assert.ok(existsSync(cliClass), `Java CLI class missing at ${cliClass}`);
  return {
    label: "Java",
    command: JAVA_BIN,
    baseArgs: ["-cp", outDir, "ai.dos.law.DosLawCheckCli"],
  };
}

describe("Wave v0.29.0 PHP & Java/Kotlin dos-law-check cross-CLI parity & hygiene", () => {
  let tmpRoot = null;
  let clis = [];

  before(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "luat-php-java-cli-parity-"));
    try {
      clis = [buildPhpCli(), buildJavaCli(tmpRoot)];
    } catch (err) {
      rmSync(tmpRoot, { recursive: true, force: true });
      tmpRoot = null;
      throw err;
    }
  });

  after(() => {
    if (tmpRoot) {
      rmSync(tmpRoot, { recursive: true, force: true });
      tmpRoot = null;
    }
  });

  it("reports exact synchronized version across PHP & Java CLIs (--version)", async () => {
    for (const cli of clis) {
      const res = await runCliAsync(cli.command, cli.baseArgs, ["--version"]);
      assert.equal(
        res.status,
        0,
        `${cli.label} --version failed (status=${res.status}): ${res.stderr}`
      );
      assert.ok(
        res.stdout.includes(EXPECTED_VERSION),
        `${cli.label} --version output ${JSON.stringify(res.stdout)} must include ${EXPECTED_VERSION}`
      );
    }
  });

  it("runs `doctor --mock --json` & `doctor --offline --json` with secret redaction across PHP & Java CLIs", async () => {
    for (const cli of clis) {
      // 1. doctor --mock --json
      const mockRes = await runCliAsync(
        cli.command,
        cli.baseArgs,
        ["doctor", "--mock", "--json"],
        { DOS_API_KEY: FAKE_SECRET }
      );
      assert.equal(
        mockRes.status,
        0,
        `${cli.label} doctor --mock --json failed (status=${mockRes.status}):\nstdout: ${mockRes.stdout}\nstderr: ${mockRes.stderr}`
      );
      assert.ok(
        !mockRes.stdout.includes(FAKE_SECRET) && !mockRes.stderr.includes(FAKE_SECRET),
        `${cli.label} doctor --mock leaked raw DOS_API_KEY`
      );
      assert.ok(
        !REAL_SECRET_RE.test(mockRes.stdout) && !REAL_SECRET_RE.test(mockRes.stderr),
        `${cli.label} doctor --mock output matched unredacted secret pattern`
      );

      const mockReport = JSON.parse(mockRes.stdout);
      assert.equal(mockReport.ok, true, `${cli.label} doctor --mock report.ok must be true`);
      assert.equal(mockReport.mode, "mock", `${cli.label} doctor --mock report.mode must be "mock"`);
      assert.equal(
        mockReport.version,
        EXPECTED_VERSION,
        `${cli.label} doctor --mock report.version must be ${EXPECTED_VERSION}`
      );
      assert.equal(
        mockReport.sdk_version,
        EXPECTED_VERSION,
        `${cli.label} doctor --mock report.sdk_version must be ${EXPECTED_VERSION}`
      );
      assert.ok(
        Array.isArray(mockReport.checks) && mockReport.checks.length >= 2,
        `${cli.label} doctor --mock report.checks must be a non-empty array`
      );
      assert.ok(
        mockReport.checks.some(
          (c) => c.name === "rest_health" && (c.ok === true || c.status === "pass")
        ),
        `${cli.label} doctor --mock report must include passing rest_health check`
      );

      // 2. doctor --offline --json
      const offlineRes = await runCliAsync(
        cli.command,
        cli.baseArgs,
        ["doctor", "--offline", "--json"],
        { DOS_API_KEY: FAKE_SECRET }
      );
      assert.equal(
        offlineRes.status,
        0,
        `${cli.label} doctor --offline --json failed (status=${offlineRes.status}):\nstdout: ${offlineRes.stdout}\nstderr: ${offlineRes.stderr}`
      );
      assert.ok(
        !offlineRes.stdout.includes(FAKE_SECRET) && !offlineRes.stderr.includes(FAKE_SECRET),
        `${cli.label} doctor --offline leaked raw DOS_API_KEY`
      );
      assert.ok(
        !REAL_SECRET_RE.test(offlineRes.stdout) && !REAL_SECRET_RE.test(offlineRes.stderr),
        `${cli.label} doctor --offline output matched unredacted secret pattern`
      );

      const offlineReport = JSON.parse(offlineRes.stdout);
      assert.equal(offlineReport.ok, true, `${cli.label} doctor --offline report.ok must be true`);
      assert.equal(
        offlineReport.mode,
        "offline",
        `${cli.label} doctor --offline report.mode must be "offline"`
      );
      assert.equal(
        offlineReport.version,
        EXPECTED_VERSION,
        `${cli.label} doctor --offline report.version must be ${EXPECTED_VERSION}`
      );
      assert.equal(
        offlineReport.sdk_version,
        EXPECTED_VERSION,
        `${cli.label} doctor --offline report.sdk_version must be ${EXPECTED_VERSION}`
      );
      assert.ok(
        Array.isArray(offlineReport.checks) && offlineReport.checks.length >= 2,
        `${cli.label} doctor --offline report.checks must be a non-empty array`
      );
    }
  });

  it("runs `mcp-test --mock --all --json` with 20 canonical MCP tools & 6 safe read-only calls", async () => {
    for (const cli of clis) {
      const res = await runCliAsync(
        cli.command,
        cli.baseArgs,
        ["mcp-test", "--mock", "--all", "--json"],
        { DOS_API_KEY: FAKE_SECRET }
      );
      assert.equal(
        res.status,
        0,
        `${cli.label} mcp-test --mock --all --json failed (status=${res.status}):\nstdout: ${res.stdout}\nstderr: ${res.stderr}`
      );
      assert.ok(
        !res.stdout.includes(FAKE_SECRET) && !res.stderr.includes(FAKE_SECRET),
        `${cli.label} mcp-test leaked raw DOS_API_KEY`
      );
      assert.ok(
        !REAL_SECRET_RE.test(res.stdout) && !REAL_SECRET_RE.test(res.stderr),
        `${cli.label} mcp-test output matched unredacted secret pattern`
      );

      const report = JSON.parse(res.stdout);
      assert.equal(report.ok, true, `${cli.label} mcp-test report.ok must be true`);
      assert.equal(report.mode, "mock", `${cli.label} mcp-test report.mode must be "mock"`);
      assert.equal(
        report.protocol_version,
        "2025-03-26",
        `${cli.label} mcp-test protocol_version must be 2025-03-26`
      );
      assert.equal(report.tool_count, 20, `${cli.label} mcp-test tool_count must be 20`);
      assert.equal(
        report.expected_tool_count,
        20,
        `${cli.label} mcp-test expected_tool_count must be 20`
      );
      assert.deepEqual(
        report.missing_tools,
        [],
        `${cli.label} mcp-test missing_tools must be empty`
      );
      assert.ok(Array.isArray(report.steps), `${cli.label} mcp-test steps must be an array`);

      const stepNames = report.steps.map((s) => s.name);
      assert.deepEqual(
        stepNames,
        EXPECTED_MCP_TEST_STEPS,
        `${cli.label} mcp-test step names mismatch`
      );
      for (const step of report.steps) {
        assert.equal(step.ok, true, `${cli.label} mcp-test step ${step.name} must be ok`);
      }
      assert.ok(
        !stepNames.some((name) => name.includes("subscribe_changes")),
        `${cli.label} mcp-test --all must never invoke mutating subscribe_changes`
      );
    }
  });

  it("enforces offline `templates --validate-id` & `--check-url` strict rules across PHP & Java CLIs", async () => {
    const validIds = [
      "proc:1.002345",
      "app:ver-2026-01",
      "curated:hop-dong-lao-dong",
    ];
    const invalidIds = [
      "bad",
      "proc:../etc",
      "curated:UPPER",
      "unknown:12345",
    ];
    const validUrls = [
      "https://dichvucong.gov.vn/files/mau-01.docx",
      "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
      "https://quochoi.vn/documents/bieu-mau.pdf",
    ];
    const rejectedUrls = [
      "http://dichvucong.gov.vn/files/mau-01.docx",
      "javascript:alert(1)",
      "https://user:pass@dichvucong.gov.vn/f.pdf",
      "https://evil.example.com/dichvucong.gov.vn/f.pdf",
      "https://dichvucong.gov.vn:8443/f.pdf",
    ];

    for (const cli of clis) {
      for (const id of validIds) {
        const res = await runCliAsync(cli.command, cli.baseArgs, [
          "templates",
          "--validate-id",
          id,
          "--json",
        ]);
        assert.equal(
          res.status,
          0,
          `${cli.label} templates --validate-id ${id} expected exit 0, got ${res.status}: ${res.stderr}`
        );
        const parsed = JSON.parse(res.stdout);
        assert.equal(parsed.valid, true, `${cli.label} expected valid=true for ${id}`);
      }

      for (const id of invalidIds) {
        const res = await runCliAsync(cli.command, cli.baseArgs, [
          "templates",
          "--validate-id",
          id,
          "--json",
        ]);
        assert.equal(
          res.status,
          1,
          `${cli.label} templates --validate-id ${id} expected exit 1, got ${res.status}`
        );
      }

      for (const url of validUrls) {
        const res = await runCliAsync(cli.command, cli.baseArgs, [
          "templates",
          "--check-url",
          url,
          "--json",
        ]);
        assert.equal(
          res.status,
          0,
          `${cli.label} templates --check-url ${url} expected exit 0, got ${res.status}: ${res.stderr}`
        );
        const parsed = JSON.parse(res.stdout);
        assert.equal(parsed.valid, true, `${cli.label} expected valid=true for ${url}`);
      }

      for (const url of rejectedUrls) {
        const res = await runCliAsync(cli.command, cli.baseArgs, [
          "templates",
          "--check-url",
          url,
          "--json",
        ]);
        assert.equal(
          res.status,
          1,
          `${cli.label} templates --check-url ${url} expected exit 1, got ${res.status}`
        );
      }
    }
  });

  it("enforces `catalog` q > 160 & cleartext non-loopback pre-HTTP exit 2, loopback degraded stderr warning & pure --json stdout", async () => {
    let serverHits = 0;
    const capturedUrls = [];

    const server = createServer((req, res) => {
      serverHits += 1;
      capturedUrls.push(req.url || "");
      const payload = JSON.stringify({
        as_of_date: "2026-01-01",
        degraded: true,
        items: [
          {
            doc_uri: "vn/nd/2020/123-nd-cp",
            doc_type: "nd",
            doc_number: "123/2020/NĐ-CP",
            title: "Nghị định về hóa đơn, chứng từ",
            issuer: "Chính phủ",
            effectiveness_status: "effective",
            quality_tier: "gold",
          },
        ],
        pagination: { page: 1, limit: 10, total_items: 1, total_pages: 1 },
        facets: { total_documents: 1 },
      });
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(payload);
    });

    await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}/v1/law`;

    try {
      const over160 = "a".repeat(161);

      for (const cli of clis) {
        const hitsBefore = serverHits;

        // 1. q > 160 chars rejected BEFORE HTTP call with exit code 2
        const longRes = await runCliAsync(
          cli.command,
          cli.baseArgs,
          ["catalog", "--q", over160, "--base-url", baseUrl],
          { DOS_API_KEY: FAKE_SECRET }
        );
        assert.equal(
          longRes.status,
          2,
          `${cli.label} catalog q>160 expected exit 2, got ${longRes.status} (stderr: ${longRes.stderr})`
        );
        assert.equal(
          serverHits,
          hitsBefore,
          `${cli.label} catalog q>160 must NOT make an HTTP request`
        );
        assert.ok(
          !longRes.stdout.includes(FAKE_SECRET) && !longRes.stderr.includes(FAKE_SECRET),
          `${cli.label} catalog q>160 error leaked raw secret`
        );

        // 2. Conflicting positional and --q rejected BEFORE HTTP call with exit code 2
        const conflictRes = await runCliAsync(
          cli.command,
          cli.baseArgs,
          ["catalog", "hóa đơn", "--q", "thuế GTGT", "--base-url", baseUrl],
          { DOS_API_KEY: FAKE_SECRET }
        );
        assert.equal(
          conflictRes.status,
          2,
          `${cli.label} catalog conflicting positional/--q expected exit 2, got ${conflictRes.status}`
        );
        assert.equal(
          serverHits,
          hitsBefore,
          `${cli.label} catalog conflicting positional/--q must NOT make an HTTP request`
        );

        // 3. Cleartext non-loopback http:// rejected BEFORE HTTP call with exit code 2
        const cleartextRes = await runCliAsync(
          cli.command,
          cli.baseArgs,
          ["catalog", "--q", "hóa đơn", "--base-url", "http://api.example.com/v1/law"],
          { DOS_API_KEY: FAKE_SECRET }
        );
        assert.equal(
          cleartextRes.status,
          2,
          `${cli.label} catalog cleartext non-loopback http:// expected exit 2, got ${cleartextRes.status}`
        );
        assert.equal(
          serverHits,
          hitsBefore,
          `${cli.label} catalog cleartext non-loopback http:// must NOT make an HTTP request`
        );
        assert.ok(
          !cleartextRes.stdout.includes(FAKE_SECRET) && !cleartextRes.stderr.includes(FAKE_SECRET),
          `${cli.label} catalog cleartext error leaked raw secret`
        );

        // 4. Human output forwards trimmed q & prints exact degraded warning on stderr & stdout
        const humanRes = await runCliAsync(
          cli.command,
          cli.baseArgs,
          ["catalog", "--q", "  hóa đơn  ", "--base-url", baseUrl],
          { DOS_API_KEY: FAKE_SECRET }
        );
        assert.equal(
          humanRes.status,
          0,
          `${cli.label} catalog human mode failed (status=${humanRes.status}): ${humanRes.stderr}`
        );
        assert.equal(
          serverHits,
          hitsBefore + 1,
          `${cli.label} catalog human mode expected exactly 1 HTTP request`
        );
        const lastUrl = capturedUrls[capturedUrls.length - 1];
        assert.ok(
          lastUrl.includes("/catalog") && lastUrl.includes("q="),
          `${cli.label} catalog human mode must forward q to /catalog, got ${lastUrl}`
        );
        assert.ok(
          humanRes.stderr.includes(DEGRADED_WARNING_LINE),
          `${cli.label} catalog human stderr missing degraded warning line:\n${humanRes.stderr}`
        );
        assert.ok(
          humanRes.stdout.includes(DEGRADED_WARNING_LINE),
          `${cli.label} catalog human stdout missing degraded warning line:\n${humanRes.stdout}`
        );
        assert.ok(
          !humanRes.stdout.includes(FAKE_SECRET) && !humanRes.stderr.includes(FAKE_SECRET),
          `${cli.label} catalog human output leaked raw secret`
        );

        // 5. --json output emits exact degraded warning on stderr while keeping stdout pure valid JSON
        const jsonRes = await runCliAsync(
          cli.command,
          cli.baseArgs,
          ["catalog", "--q", "hóa đơn", "--base-url", baseUrl, "--json"],
          { DOS_API_KEY: FAKE_SECRET }
        );
        assert.equal(
          jsonRes.status,
          0,
          `${cli.label} catalog --json failed (status=${jsonRes.status}): ${jsonRes.stderr}`
        );
        assert.ok(
          jsonRes.stderr.includes(DEGRADED_WARNING_LINE),
          `${cli.label} catalog --json stderr missing degraded warning line:\n${jsonRes.stderr}`
        );
        assert.ok(
          !jsonRes.stdout.includes(DEGRADED_WARNING_LINE),
          `${cli.label} catalog --json must keep stdout pure JSON without degraded warning line`
        );
        const parsed = JSON.parse(jsonRes.stdout);
        assert.equal(
          parsed.degraded,
          true,
          `${cli.label} catalog --json must preserve degraded: true`
        );
        assert.ok(
          !jsonRes.stdout.includes(FAKE_SECRET) && !jsonRes.stderr.includes(FAKE_SECRET),
          `${cli.label} catalog --json output leaked raw secret`
        );
      }
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }
  });
});
