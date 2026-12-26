import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve, win32 } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  NON_PROFESSIONAL_ADVICE_DISCLAIMER,
  OFFLINE_HS_CODE_FIXTURES,
  OFFLINE_PROCEDURE_FIXTURES,
  assertSafeApiEndpointUrl,
  auditProcedureAndHsCitations,
  escapeAnnotationData,
  escapeAnnotationProperty,
  findHsCodeCitations,
  findMalformedCanonicalUris,
  findProcedureCitations,
  formatAnnotation,
  isAllowedEndpointUrl,
  isValidDvcqgSourceUrl,
  isValidHsCode,
  isValidTthcProcedureCode,
  normalizeHsCodeInput,
  parseActionInputs,
  renderStepSummary,
  resolveCliInvocation,
  resolveWorkspacePaths,
  runAction,
  safeFetchJson,
  splitPathsInput,
} from "../actions/audit-citations/run-action.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const ACTION_DIR = join(REPO_ROOT, "actions", "audit-citations");
const RUN_ACTION_PATH = join(ACTION_DIR, "run-action.mjs");
const LOCAL_CLI_DIST = join(REPO_ROOT, "sdks", "typescript", "dist", "cli.js");

function parseGithubOutputs(raw) {
  const result = {};
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx > 0) {
      result[line.slice(0, idx)] = line.slice(idx + 1);
    }
  }
  return result;
}

function readRequestBody(req) {
  return new Promise((resolvePromise, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolvePromise(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function withLoopbackServer(handler, fn) {
  const sockets = new Set();
  const server = createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch((err) => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            code: "INTERNAL_ERROR",
            message: err instanceof Error ? err.message : String(err),
          },
        })
      );
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    return await fn(baseUrl);
  } finally {
    for (const socket of sockets) {
      socket.destroy();
    }
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
}

function runActionSubprocess(envOverrides, cwd = REPO_ROOT) {
  return new Promise((resolvePromise, reject) => {
    const cleanEnv = { ...process.env };
    delete cleanEnv.DOS_API_KEY;
    delete cleanEnv.DOS_LEGAL_WEBHOOK_SECRET;
    delete cleanEnv.GITHUB_OUTPUT;
    delete cleanEnv.GITHUB_STEP_SUMMARY;
    delete cleanEnv.GITHUB_WORKSPACE;
    for (const key of Object.keys(cleanEnv)) {
      if (key.startsWith("INPUT_")) {
        delete cleanEnv[key];
      }
    }

    const child = spawn(process.execPath, [RUN_ACTION_PATH], {
      cwd,
      env: { ...cleanEnv, ...envOverrides },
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
    child.on("error", reject);
    child.on("close", (status) => resolvePromise({ status, stdout, stderr }));
  });
}

describe("actions/audit-citations helpers & security guards", () => {
  it("escapes GitHub Actions workflow annotation properties and data safely", () => {
    assert.equal(
      escapeAnnotationProperty("docs/a:b,c\r\n100%.md"),
      "docs/a%3Ab%2Cc%0D%0A100%25.md"
    );
    assert.equal(
      escapeAnnotationData("Bad 100%\r\n::add-mask::secret"),
      "Bad 100%25%0D%0A::add-mask::secret"
    );
    const line = formatAnnotation(
      "error",
      "Expired 100%\n::set-output name=issues::0",
      {
        file: "docs/sub:1,2.md",
        line: 12,
        title: "Audit: 50%, fail\nnext",
      }
    );
    assert.equal(
      line,
      "::error file=docs/sub%3A1%2C2.md,line=12,title=Audit%3A 50%25%2C fail%0Anext::Expired 100%25%0A::set-output name=issues::0"
    );
    assert.equal(line.includes("\n"), false);
    assert.equal(line.includes("\r"), false);
  });

  it("splits newline, space, and quoted paths inputs deterministically", () => {
    assert.deepEqual(
      splitPathsInput("docs/*.md\n  contracts/a.md 'contracts/my memo.md' \"legal/tax doc.md\" "),
      ["docs/*.md", "contracts/a.md", "contracts/my memo.md", "legal/tax doc.md"]
    );
    assert.throws(() => splitPathsInput('docs/"unterminated.md'), /Unterminated quote/);
  });

  it("validates inputs, URLs, and fails closed when require-live is true without api-key", () => {
    assert.throws(() => parseActionInputs({ INPUT_PATHS: "   \n  " }), /required/);
    assert.throws(
      () => parseActionInputs({ INPUT_PATHS: "a.md", INPUT_AS_OF_DATE: "2026-02-29" }),
      /YYYY-MM-DD/
    );
    assert.throws(
      () =>
        parseActionInputs({
          INPUT_PATHS: "a.md",
          INPUT_BASE_URL: "http://api.dos.ai/v1/law",
        }),
      /https:\/\//
    );
    assert.throws(
      () =>
        parseActionInputs({
          INPUT_PATHS: "a.md",
          INPUT_BASE_URL: "https://user:pass@api.dos.ai/v1/law",
        }),
      /embedded credentials/
    );
    assert.throws(
      () =>
        parseActionInputs({
          INPUT_PATHS: "a.md",
          INPUT_FAIL_ON_ERROR: "maybe",
        }),
      /Invalid boolean/
    );
    assert.throws(
      () =>
        parseActionInputs({
          INPUT_PATHS: "a.md",
          INPUT_REQUIRE_LIVE: "true",
          INPUT_FAIL_ON_ERROR: "false",
          DOS_API_KEY: "dos_sk_ambient_must_not_bypass_input",
        }),
      /require-live.*api-key/i
    );

    assert.equal(isAllowedEndpointUrl("https://api.dos.ai/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://127.0.0.1:8787/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://localhost:8787/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://[::1]:8787/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("ftp://api.dos.ai/v1/law"), false);
    assert.equal(isAllowedEndpointUrl("http://example.com/v1/law"), false);
  });

  it("resolves workspace globs, internal aliases, symlinked workspace paths, and blocks traversal/escapes", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "dos-luat-action-paths-"));
    try {
      const ws = join(tempRoot, "workspace");
      const wsLink = join(tempRoot, "ws-symlink");
      const outside = join(tempRoot, "outside");
      mkdirSync(join(ws, "docs", "vi"), { recursive: true });
      mkdirSync(join(ws, "contracts"), { recursive: true });
      mkdirSync(outside, { recursive: true });

      writeFileSync(join(ws, "README.md"), "# Root\n", "utf8");
      writeFileSync(join(ws, "docs", "guide.md"), "# Guide\n", "utf8");
      writeFileSync(join(ws, "docs", "vi", "notes.txt"), "Notes\n", "utf8");
      writeFileSync(join(ws, "contracts", "msa.md"), "# MSA\n", "utf8");
      writeFileSync(join(outside, "secret.md"), "Secret\n", "utf8");

      // Symlink file and dir escaping workspace + internal dir alias sorting before "contracts".
      symlinkSync(join(outside, "secret.md"), join(ws, "docs", "evil-link.md"));
      symlinkSync(outside, join(ws, "docs", "evil-dir"));
      symlinkSync(join(ws, "contracts"), join(ws, "alias"));
      symlinkSync(ws, wsLink);

      const resolved = resolveWorkspacePaths(
        "README.md docs/./guide.md\ndocs//*.md\n**/contracts/*.md\ndocs/**/*.{md,txt}",
        ws
      );
      assert.deepEqual(
        resolved.files.map((f) => f.relPath),
        ["contracts/msa.md", "docs/guide.md", "docs/vi/notes.txt", "README.md"]
      );
      assert.equal(
        resolved.files.some((f) => f.relPath.includes("evil-link.md")),
        false
      );
      assert.equal(
        resolved.files.some((f) => f.relPath.includes("secret.md")),
        false
      );

      // Absolute path inside symlinked GITHUB_WORKSPACE (common on macOS /var vs /private/var)
      const absSymlinkRes = resolveWorkspacePaths(`${wsLink}/docs/*.md`, wsLink);
      assert.deepEqual(
        absSymlinkRes.files.map((f) => f.relPath),
        ["docs/guide.md"]
      );

      // Unmatched glob reports unmatchedPatterns instead of throwing
      const unmatched = resolveWorkspacePaths("missing-dir/*.md", ws);
      assert.deepEqual(unmatched.files, []);
      assert.deepEqual(unmatched.unmatchedPatterns, ["missing-dir/*.md"]);

      for (const badPath of [
        "../outside/secret.md",
        "docs/../../outside/secret.md",
        "docs/../README.md",
        "docs/{.,..}/*.md",
        "{/etc/passwd,README.md}",
        "docs/evil-link.md",
        "docs/evil-dir/secret.md",
        "/etc/passwd",
        "-",
        "missing.md",
        "docs",
        "a/{1,2,3,4,5}/{1,2,3,4,5}/{1,2,3}",
      ]) {
        assert.throws(
          () => resolveWorkspacePaths(badPath, ws),
          /.+/,
          `Expected path rejection for "${badPath}"`
        );
      }
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("never executes untrusted consumer workspace cli.js and avoids Windows npx.cmd EINVAL", () => {
    // Even if a malicious PR plants sdks/typescript/dist/cli.js in the consumer workspace,
    // resolveCliInvocation only looks at actionDir/../../sdks/typescript/dist/cli.js.
    const consumerPlantedCli = resolve("/consumer-repo", "sdks/typescript/dist/cli.js");
    const trustedActionCli = resolve("/action-repo", "sdks/typescript/dist/cli.js");

    const untrustedIgnored = resolveCliInvocation({
      actionDir: "/other-action-repo/actions/audit-citations",
      exists: (p) => p === consumerPlantedCli,
      execPath: "/usr/local/bin/node",
      platform: "linux",
      packageSpec: "@dos.ai/law@0.55.0",
    });
    assert.equal(untrustedIgnored.source, "npx");
    assert.notEqual(untrustedIgnored.cliPath, consumerPlantedCli);

    const trustedAction = resolveCliInvocation({
      actionDir: "/action-repo/actions/audit-citations",
      exists: (p) => p === trustedActionCli,
      execPath: "/usr/local/bin/node",
    });
    assert.equal(trustedAction.source, "action-repo");
    assert.equal(trustedAction.command, "/usr/local/bin/node");
    assert.deepEqual(trustedAction.baseArgs, [trustedActionCli]);

    // Windows npx fallback resolves node.exe + npx-cli.js with shell:false (never npx.cmd).
    const winNpxCli = win32.join("C:\\Program Files\\nodejs", "node_modules", "npm", "bin", "npx-cli.js");
    const winInv = resolveCliInvocation({
      actionDir: "/tmp/actions/audit-citations",
      exists: (p) => p === winNpxCli,
      execPath: "C:\\Program Files\\nodejs\\node.exe",
      platform: "win32",
      packageSpec: "@dos.ai/law@0.55.0",
    });
    assert.equal(winInv.source, "npx");
    assert.equal(winInv.command, "C:\\Program Files\\nodejs\\node.exe");
    assert.deepEqual(winInv.baseArgs, [
      winNpxCli,
      "--yes",
      "--package",
      "@dos.ai/law@0.55.0",
      "dos-law-check",
    ]);

    // Default actionRepo resolution reads version from sdks/typescript/package.json
    const pinnedFromRepo = resolveCliInvocation({
      actionDir: ACTION_DIR,
      exists: () => false,
    });
    assert.equal(pinnedFromRepo.source, "npx");
    assert.equal(pinnedFromRepo.packageSpec, "@dos.ai/law@0.55.0");
  });

  it("detects malformed Canonical URIs while ignoring valid URIs and https URLs", () => {
    const sample = [
      "Valid: vn/nd/2020/123-nd-cp/art-10/cl-2",
      "URL ignored: https://luat.app/vn/nd/2020/123-nd-cp/cl-2/art-10",
      "Wrong order: vn/nd/2020/123-nd-cp/art-10/art-9.",
      "Wrong hierarchy: vn/nd/2020/123-nd-cp/cl-2/art-10",
      "Unknown doc type: vn/unknown/2020/123-nd-cp",
      "Invalid year: vn/nd/1800/123-nd-cp",
    ].join("\n");
    const bad = findMalformedCanonicalUris(sample);
    assert.equal(bad.length, 4);
    assert.deepEqual(
      bad.map((b) => [b.matchedText, b.status, b.lines[0]]),
      [
        ["vn/nd/2020/123-nd-cp/art-10/art-9", "INVALID_URI", 3],
        ["vn/nd/2020/123-nd-cp/cl-2/art-10", "INVALID_URI", 4],
        ["vn/unknown/2020/123-nd-cp", "INVALID_URI", 5],
        ["vn/nd/1800/123-nd-cp", "INVALID_URI", 6],
      ]
    );
  });

  it("distinguishes VALID+replaced and repealed citations, escapes Markdown cells, and truncates >100 summary rows", () => {
    const citations = Array.from({ length: 105 }, (_, i) => ({
      key: `uri:vn/nd/2020/${100 + i}-nd-cp`,
      matchedText:
        i === 0
          ? "Nghị định | `123` <test>"
          : `vn/nd/2020/${100 + i}-nd-cp`,
      status: i === 0 ? "VALID" : i === 1 ? "EXPIRED" : "VALID",
      invalid: i <= 1,
      ...(i === 0 ? { replaced: true } : {}),
      ...(i === 1 ? { repealed: true } : {}),
      lines: [i + 1],
      resolvedUri: `vn/nd/2020/${100 + i}-nd-cp`,
    }));

    const md = renderStepSummary({
      mode: "live",
      asOfDate: "2026-12-16",
      fileResults: [{ relPath: "docs/big|file`1.md", report: { mode: "live", citations } }],
      total: 105,
      verified: 103,
      issues: 2,
    });

    assert.ok(md.includes("`docs/big\\|file\\`1.md`"));
    assert.ok(md.includes("Nghị định \\| \\`123\\` &lt;test&gt;"));
    assert.ok(md.includes("**VALID (REPLACED)**"));
    assert.ok(md.includes("**EXPIRED (REPEALED)**"));
    assert.ok(md.includes("_Showing first 100 of 105 file citation entries._"));
  });

  it("invokes execFileSync without shell interpolation or --api-key CLI argument", async () => {
    const ws = mkdtempSync(join(tmpdir(), "dos-luat-action-exec-"));
    try {
      const targetFile = join(ws, "memo & (test).md");
      writeFileSync(targetFile, "Theo Nghị định số 123/2020/NĐ-CP.\n", "utf8");
      const outFile = join(ws, "github_output.txt");
      const summaryFile = join(ws, "github_summary.md");
      const capturedCalls = [];
      const outLines = [];
      const secret = "dos_sk_mock_exec_secret_1234";

      const res = await runAction({
        cwd: ws,
        env: {
          GITHUB_WORKSPACE: ws,
          GITHUB_OUTPUT: outFile,
          GITHUB_STEP_SUMMARY: summaryFile,
          INPUT_PATHS: '"memo & (test).md"',
          INPUT_API_KEY: secret,
          INPUT_AS_OF_DATE: "2026-12-16",
          INPUT_BASE_URL: "https://api.dos.ai/v1/law",
          INPUT_FAIL_ON_ERROR: "true",
          INPUT_SUMMARY: "true",
          INPUT_REQUIRE_LIVE: "true",
        },
        stdout: (line) => outLines.push(line),
        stderr: () => {},
        execFileSyncImpl: (command, args, opts) => {
          capturedCalls.push({ command, args, opts });
          return JSON.stringify({
            ok: true,
            mode: "live",
            source: targetFile,
            asOfDate: "2026-12-16",
            totalOccurrences: 1,
            uniqueCitations: 1,
            summary: {
              valid: 1,
              amended: 0,
              expired: 0,
              notYetEffective: 0,
              unresolved: 0,
              invalid: 0,
            },
            citations: [
              {
                key: "doc:123/2020/ND-CP",
                kind: "doc_citation",
                matchedText: "Nghị định số 123/2020/NĐ-CP",
                docType: "nd",
                docNumber: "123/2020/NĐ-CP",
                resolvedUri: "vn/nd/2020/123-nd-cp",
                lines: [1],
                occurrences: [{ matchedText: "Nghị định số 123/2020/NĐ-CP", line: 1 }],
                status: "VALID",
                invalid: false,
                replaced: true,
                warnings: [],
                modifyingEdges: [],
              },
            ],
          });
        },
      });

      assert.equal(res.exitCode, 0);
      assert.equal(capturedCalls.length, 1);
      const call = capturedCalls[0];
      assert.equal(call.opts.shell, false);
      assert.deepEqual(call.opts.stdio, ["ignore", "pipe", "pipe"]);
      assert.equal(call.opts.env.DOS_API_KEY, secret);
      assert.equal(call.args.includes("--api-key"), false);
      assert.equal(call.args.join(" ").includes(secret), false);
      assert.ok(call.args.includes(realpathSync(targetFile)));
      assert.equal(outLines.join("\n").includes(secret), false);
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });
});

describe("actions/audit-citations offline & loopback subprocess integration", () => {
  it("runs offline pass with cross-file deduplication, ignores ambient DOS_API_KEY, warns on unmatched globs, and handles >64KiB output", async () => {
    assert.equal(
      existsSync(LOCAL_CLI_DIST),
      true,
      "Expected built sdks/typescript/dist/cli.js before running integration tests."
    );

    const ws = mkdtempSync(join(tmpdir(), "dos-luat-action-offline-"));
    try {
      mkdirSync(join(ws, "docs"), { recursive: true });
      writeFileSync(
        join(ws, "docs", "policy.md"),
        [
          "# Chính sách thuế",
          "Áp dụng Nghị định số 123/2020/NĐ-CP và vn/luat/2019/38-2019-qh14#dieu_15.",
        ].join("\n"),
        "utf8"
      );
      // Duplicate citation across files (Nghị định 123/2020/NĐ-CP) + special shell chars in filename
      writeFileSync(
        join(ws, "memo & (tax).md"),
        "Xem thêm Nghị định 123/2020/NĐ-CP và Thông tư 78/2021/TT-BTC.\n",
        "utf8"
      );
      // Large document (>64 KiB JSON output) with 280 unique citations to verify zero pipe truncation
      writeFileSync(
        join(ws, "docs", "large-appendix.md"),
        Array.from(
          { length: 280 },
          (_, i) => `Mục ${i + 1}: Nghị định số ${100 + i}/2020/NĐ-CP`
        ).join("\n"),
        "utf8"
      );

      const outputFile = join(ws, "gh_output.txt");
      const summaryFile = join(ws, "gh_summary.md");

      const proc = await runActionSubprocess({
        GITHUB_WORKSPACE: ws,
        GITHUB_OUTPUT: outputFile,
        GITHUB_STEP_SUMMARY: summaryFile,
        DOS_API_KEY: "dos_sk_ambient_must_not_trigger_live",
        INPUT_PATHS: "docs/*.md 'memo & (tax).md' nonexistent/*.md",
        INPUT_AS_OF_DATE: "2026-12-16",
      });

      assert.equal(proc.status, 0, proc.stderr);
      // Large appendix (280, including 123/2020/NĐ-CP) + 38-2019-qh14 + 78/2021/TT-BTC = 282 unique keys!
      const outputs = parseGithubOutputs(readFileSync(outputFile, "utf8"));
      assert.deepEqual(outputs, { total: "282", verified: "0", issues: "0" });
      assert.ok(proc.stdout.includes("::warning title=Citation Audit::No workspace files matched pattern \"nonexistent/*.md\"."));

      const summaryMd = readFileSync(summaryFile, "utf8");
      assert.ok(summaryMd.includes("### DOS Legal Citation Audit"));
      assert.ok(summaryMd.includes("Offline syntax & Canonical URI extraction"));
      assert.ok(summaryMd.includes("_Showing first 100 of"));
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("flags malformed Canonical URIs as INVALID_URI during offline audits", async () => {
    assert.equal(existsSync(LOCAL_CLI_DIST), true);
    const ws = mkdtempSync(join(tmpdir(), "dos-luat-action-baduri-"));
    try {
      writeFileSync(
        join(ws, "doc.md"),
        [
          "1. Valid: vn/nd/2020/123-nd-cp",
          "2. Invalid order: vn/nd/2020/123-nd-cp/art-10/art-9",
          "3. Invalid type: vn/unknown/2020/123-nd-cp",
        ].join("\n"),
        "utf8"
      );
      const outFile = join(ws, "out.txt");
      const summaryFile = join(ws, "summary.md");

      const proc = await runActionSubprocess({
        GITHUB_WORKSPACE: ws,
        GITHUB_OUTPUT: outFile,
        GITHUB_STEP_SUMMARY: summaryFile,
        INPUT_PATHS: "doc.md",
      });

      assert.equal(proc.status, 1);
      assert.deepEqual(parseGithubOutputs(readFileSync(outFile, "utf8")), {
        total: "3",
        verified: "0",
        issues: "2",
      });
      assert.ok(proc.stdout.includes("::error file=doc.md,line=2,title=Citation Audit (INVALID_URI)::"));
      assert.ok(proc.stdout.includes("::error file=doc.md,line=3,title=Citation Audit (INVALID_URI)::"));
      const summaryMd = readFileSync(summaryFile, "utf8");
      assert.ok(summaryMd.includes("**INVALID_URI**"));
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("handles live pass, cross-file dedupe, replaced/not-yet-effective/expired/unresolved failures, fail-on-error: false, annotation escaping, and HTTP 401 output persistence", async () => {
    assert.equal(existsSync(LOCAL_CLI_DIST), true);
    const apiKey = "dos_sk_action_loopback_secret_99";

    await withLoopbackServer(
      async (req, res) => {
        if (req.headers.authorization !== `Bearer ${apiKey}`) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              error: {
                code: "UNAUTHORIZED",
                message: `Bad token\n::add-mask::${apiKey}`,
              },
            })
          );
          return;
        }
        const body = JSON.parse(await readRequestBody(req));

        if (req.url === "/effectiveness") {
          const uri = String(body.doc_uri_or_node_uri ?? "");
          if (uri === "vn/nd/2020/123-nd-cp/art-10") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                uri,
                as_of_date: body.as_of_date,
                effectiveness_status: "effective",
                valid_range: ["2022-07-01", null],
                modifying_edges: [],
                warnings: [],
              })
            );
            return;
          }
          if (uri === "vn/tt/2014/39-2014-tt-btc") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                uri,
                as_of_date: body.as_of_date,
                effectiveness_status: "expired",
                valid_range: ["2014-06-01", "2022-07-01"],
                modifying_edges: [
                  {
                    edge_id: "01950000-0000-7000-8000-000000000001",
                    relation_type: "repeals",
                    source_node_uri: "vn/tt/2021/78-2021-tt-btc",
                    effective_from: "2022-07-01",
                  },
                ],
                warnings: [`Replaced 100%\n::add-mask::evil (secret ${apiKey})`],
              })
            );
            return;
          }
          if (uri === "vn/nd/2018/119-nd-cp") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                uri,
                as_of_date: body.as_of_date,
                effectiveness_status: "effective",
                valid_range: ["2018-11-01", "2022-07-01"],
                modifying_edges: [
                  {
                    edge_id: "01950000-0000-7000-8000-000000000002",
                    relation_type: "replaces",
                    source_node_uri: "vn/nd/2020/123-nd-cp",
                    effective_from: "2022-07-01",
                  },
                ],
                warnings: [],
              })
            );
            return;
          }
          if (uri === "vn/luat/2027/01-2027-qh16") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                uri,
                as_of_date: body.as_of_date,
                effectiveness_status: "not_yet_effective",
                valid_range: ["2027-07-01", null],
                modifying_edges: [],
                warnings: [],
              })
            );
            return;
          }
        }

        if (req.url === "/citations/verify") {
          const cited = String(body.cited_doc_number ?? "");
          if (cited === "38/2019/QH14") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: true,
                evidence_pack: {
                  query_as_of_date: body.as_of_date,
                  answer_mode: "knowledge",
                  confidence: "high",
                  evidence: [
                    {
                      node_uri: "vn/luat/2019/38-2019-qh14",
                      version_id: "01950000-0000-7000-8000-000000000038",
                      doc_number: "38/2019/QH14",
                      quality_tier: "gold",
                      effectiveness_at_date: "amended",
                      valid_range: ["2020-07-01", null],
                      excerpt: "Luật Quản lý thuế",
                      official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=136723",
                      related_modifications: [],
                    },
                  ],
                  wiki_context: [],
                  warnings: [],
                },
              })
            );
            return;
          }

          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              verdict: "not_found",
              citation_exists: false,
              effective_on_date: null,
              evidence_pack: {
                query_as_of_date: body.as_of_date,
                answer_mode: "knowledge",
                confidence: "insufficient_evidence",
                evidence: [],
                wiki_context: [],
                warnings: [],
              },
            })
          );
          return;
        }

        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
      },
      async (baseUrl) => {
        const ws = mkdtempSync(join(tmpdir(), "dos-luat-action-live-"));
        try {
          mkdirSync(join(ws, "contracts"), { recursive: true });
          const cleanFile = join(ws, "contracts", "valid.md");
          writeFileSync(
            cleanFile,
            [
              "Áp dụng vn/nd/2020/123-nd-cp/art-10.",
              "Kê khai theo Luật Quản lý thuế số 38/2019/QH14.",
            ].join("\n"),
            "utf8"
          );

          // 1. Live pass case (VALID + non-replaced AMENDED)
          const passOut = join(ws, "pass_out.txt");
          const passSummary = join(ws, "pass_summary.md");
          const passProc = await runActionSubprocess({
            GITHUB_WORKSPACE: ws,
            GITHUB_OUTPUT: passOut,
            GITHUB_STEP_SUMMARY: passSummary,
            INPUT_PATHS: "contracts/valid.md",
            INPUT_API_KEY: apiKey,
            INPUT_BASE_URL: baseUrl,
            INPUT_AS_OF_DATE: "2026-12-16",
            INPUT_REQUIRE_LIVE: "true",
          });
          assert.equal(passProc.status, 0, passProc.stderr);
          assert.deepEqual(parseGithubOutputs(readFileSync(passOut, "utf8")), {
            total: "2",
            verified: "2",
            issues: "0",
          });
          assert.ok(passProc.stdout.includes("::warning file=contracts/valid.md,line=2"));
          assert.equal(passProc.stdout.includes("::error"), false);
          assert.equal(passProc.stdout.includes(apiKey), false);

          // 2. Multi-file failure with cross-file dedupe, VALID+replaced, NOT_YET_EFFECTIVE, EXPIRED, UNRESOLVED
          const evilFile = join(ws, "contracts", "a:b,c%1.md");
          writeFileSync(
            evilFile,
            [
              "Dòng 1: vn/nd/2020/123-nd-cp/art-10",
              "Dòng 2: vn/tt/2014/39-2014-tt-btc",
              "Dòng 3: Quyết định số 999/2099/QĐ-BTC",
              "Dòng 4: vn/nd/2018/119-nd-cp",
              "Dòng 5: vn/luat/2027/01-2027-qh16",
            ].join("\n"),
            "utf8"
          );

          const failOut = join(ws, "fail_out.txt");
          const failSummary = join(ws, "fail_summary.md");
          const failProc = await runActionSubprocess({
            GITHUB_WORKSPACE: ws,
            GITHUB_OUTPUT: failOut,
            GITHUB_STEP_SUMMARY: failSummary,
            INPUT_PATHS: '"contracts/a:b,c%1.md" contracts/valid.md',
            INPUT_API_KEY: apiKey,
            INPUT_BASE_URL: baseUrl,
            INPUT_AS_OF_DATE: "2026-12-16",
            INPUT_FAIL_ON_ERROR: "true",
            INPUT_SUMMARY: "true",
          });

          assert.equal(failProc.status, 1);
          // 28/19+123+39+999+119+01-2027 = 6 unique citations across 2 files (123-nd-cp/art-10 deduped!)
          assert.deepEqual(parseGithubOutputs(readFileSync(failOut, "utf8")), {
            total: "6",
            verified: "2",
            issues: "4",
          });
          assert.ok(
            failProc.stdout.includes(
              "::error file=contracts/a%3Ab%2Cc%251.md,line=2,title=Citation Audit (EXPIRED (REPEALED))::"
            )
          );
          assert.ok(failProc.stdout.includes("Replaced 100%25%0A::add-mask::evil"));
          assert.ok(
            failProc.stdout.includes(
              "::error file=contracts/a%3Ab%2Cc%251.md,line=3,title=Citation Audit (UNRESOLVED)::"
            )
          );
          assert.ok(
            failProc.stdout.includes(
              "::error file=contracts/a%3Ab%2Cc%251.md,line=4,title=Citation Audit (VALID (REPLACED))::"
            )
          );
          assert.ok(
            failProc.stdout.includes(
              "::error file=contracts/a%3Ab%2Cc%251.md,line=5,title=Citation Audit (NOT_YET_EFFECTIVE)::"
            )
          );
          assert.equal(failProc.stdout.includes(apiKey), false);

          const failMd = readFileSync(failSummary, "utf8");
          assert.ok(failMd.includes("**EXPIRED (REPEALED)**"));
          assert.ok(failMd.includes("**VALID (REPLACED)**"));
          assert.ok(failMd.includes("**NOT_YET_EFFECTIVE**"));
          assert.ok(failMd.includes("**UNRESOLVED**"));
          assert.equal(failMd.includes(apiKey), false);

          // 3. fail-on-error: false downgrades annotations to ::warning and exits 0, summary: false skips summary
          const softOut = join(ws, "soft_out.txt");
          const softSummary = join(ws, "soft_summary.md");
          const softProc = await runActionSubprocess({
            GITHUB_WORKSPACE: ws,
            GITHUB_OUTPUT: softOut,
            GITHUB_STEP_SUMMARY: softSummary,
            INPUT_PATHS: '"contracts/a:b,c%1.md"',
            INPUT_API_KEY: apiKey,
            INPUT_BASE_URL: baseUrl,
            INPUT_AS_OF_DATE: "2026-12-16",
            INPUT_FAIL_ON_ERROR: "false",
            INPUT_SUMMARY: "false",
          });
          assert.equal(softProc.status, 0, softProc.stderr);
          assert.deepEqual(parseGithubOutputs(readFileSync(softOut, "utf8")), {
            total: "5",
            verified: "1",
            issues: "4",
          });
          assert.equal(softProc.stdout.includes("::error"), false);
          assert.ok(
            softProc.stdout.includes(
              "::warning file=contracts/a%3Ab%2Cc%251.md,line=2,title=Citation Audit (EXPIRED (REPEALED))::"
            )
          );
          assert.equal(existsSync(softSummary), false);

          // 4. Mid-run HTTP 401 failure writes $GITHUB_OUTPUT, summary error banner, and redacts/escapes stderr
          const badOut = join(ws, "bad_out.txt");
          const badSummary = join(ws, "bad_summary.md");
          const badKey = "dos_sk_wrong_secret_xyz";
          const badProc = await runActionSubprocess({
            GITHUB_WORKSPACE: ws,
            GITHUB_OUTPUT: badOut,
            GITHUB_STEP_SUMMARY: badSummary,
            INPUT_PATHS: "contracts/valid.md",
            INPUT_API_KEY: badKey,
            INPUT_BASE_URL: baseUrl,
            INPUT_FAIL_ON_ERROR: "false",
          });
          assert.equal(badProc.status, 1);
          assert.deepEqual(parseGithubOutputs(readFileSync(badOut, "utf8")), {
            total: "0",
            verified: "0",
            issues: "0",
          });
          assert.equal(badProc.stdout.includes(badKey), false);
          assert.equal(badProc.stderr.includes(badKey), false);
          assert.equal(badProc.stderr.trim().includes("\n"), false);
          assert.ok(readFileSync(badSummary, "utf8").includes("> **Error:**"));
        } finally {
          rmSync(ws, { recursive: true, force: true });
        }
      }
    );
  });

  it("fails closed in subprocess on require-live without api-key and on path traversal while still writing outputs", async () => {
    const ws = mkdtempSync(join(tmpdir(), "dos-luat-action-failclosed-"));
    try {
      writeFileSync(join(ws, "doc.md"), "Nghị định số 123/2020/NĐ-CP\n", "utf8");

      const liveOut = join(ws, "live_out.txt");
      const liveSummary = join(ws, "live_summary.md");
      const liveMissing = await runActionSubprocess({
        GITHUB_WORKSPACE: ws,
        GITHUB_OUTPUT: liveOut,
        GITHUB_STEP_SUMMARY: liveSummary,
        INPUT_PATHS: "doc.md",
        INPUT_REQUIRE_LIVE: "true",
        INPUT_FAIL_ON_ERROR: "false",
        INPUT_SUMMARY: "false",
        DOS_API_KEY: "dos_sk_ambient_key_ignored",
      });
      assert.equal(liveMissing.status, 1);
      assert.ok(liveMissing.stdout.includes("::error"));
      assert.match(liveMissing.stderr, /require-live/i);
      assert.deepEqual(parseGithubOutputs(readFileSync(liveOut, "utf8")), {
        total: "0",
        verified: "0",
        issues: "0",
      });
      assert.equal(existsSync(liveSummary), false);

      const travOut = join(ws, "trav_out.txt");
      const traversal = await runActionSubprocess({
        GITHUB_WORKSPACE: ws,
        GITHUB_OUTPUT: travOut,
        INPUT_PATHS: "../outside.md",
      });
      assert.equal(traversal.status, 1);
      assert.ok(traversal.stdout.includes("::error"));
      assert.match(traversal.stderr, /Path traversal blocked/i);
      assert.deepEqual(parseGithubOutputs(readFileSync(travOut, "utf8")), {
        total: "0",
        verified: "0",
        issues: "0",
      });
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });
});

describe("action metadata, docs, and bilingual ROADMAP hygiene", () => {
  it("defines valid composite action inputs/outputs and bilingual READMEs with zero retired law.dos.ai", () => {
    const actionYml = readFileSync(join(ACTION_DIR, "action.yml"), "utf8");
    for (const marker of [
      'using: "composite"',
      "ACTION_PATH: ${{ github.action_path }}",
      "paths:",
      "as-of-date:",
      "api-key:",
      "base-url:",
      "fail-on-error:",
      "summary:",
      "require-live:",
      "audit-procedures:",
      "audit-hs-codes:",
      "INPUT_AUDIT_PROCEDURES: ${{ inputs.audit-procedures }}",
      "INPUT_AUDIT_HS_CODES: ${{ inputs.audit-hs-codes }}",
      "https://api.dos.ai/v1/law",
      "total:",
      "verified:",
      "issues:",
      "run-action.mjs",
    ]) {
      assert.ok(actionYml.includes(marker), `action.yml missing ${marker}`);
    }
    assert.equal(/\blaw\.dos\.ai\b/i.test(actionYml), false);

    const actionEn = readFileSync(join(ACTION_DIR, "README.md"), "utf8");
    const actionVi = readFileSync(join(ACTION_DIR, "README.vi.md"), "utf8");
    assert.ok(actionEn.includes("[Tiếng Việt](./README.vi.md)"));
    assert.ok(actionVi.includes("[English](./README.md)"));
    assert.ok(actionEn.includes("https://api.dos.ai/v1/law"));
    assert.ok(actionVi.includes("https://api.dos.ai/v1/law"));
    assert.equal(/\blaw\.dos\.ai\b/i.test(actionEn), false);
    assert.equal(/\blaw\.dos\.ai\b/i.test(actionVi), false);
  });

  it("publishes bilingual ROADMAP.md and ROADMAP.vi.md with milestones and zero retired law.dos.ai", () => {
    const roadmapEn = readFileSync(join(REPO_ROOT, "ROADMAP.md"), "utf8");
    const roadmapVi = readFileSync(join(REPO_ROOT, "ROADMAP.vi.md"), "utf8");

    assert.ok(roadmapEn.includes("[Tiếng Việt](./ROADMAP.vi.md)"));
    assert.ok(roadmapVi.includes("[English](./ROADMAP.md)"));

    for (const [label, content] of [
      ["ROADMAP.md", roadmapEn],
      ["ROADMAP.vi.md", roadmapVi],
    ]) {
      assert.equal(
        /\blaw\.dos\.ai\b/i.test(content),
        false,
        `${label} must not reference retired law.dos.ai`
      );
      for (const required of [
        "Closed Core",
        "Open Ecosystem",
        "v0.1.0",
        "v0.2.0",
        "v0.3.0",
        "v0.4.0",
        "v0.5.0",
        "v0.6.0",
        "v0.7.0",
        "v0.8.0",
        "TTHC",
        "Watch Alerts",
        "Legal Risk Lookup",
        "#5",
        "Official MCP Registry",
        "https://api.dos.ai/v1/law",
        "https://api.dos.ai/mcp/law",
        "https://luat.app/api-mcp",
      ]) {
        assert.ok(content.includes(required), `${label} missing required reference: ${required}`);
      }
    }
  });
});

describe("actions/audit-citations opt-in TTHC procedure-code & HS-code audit mode (#526)", () => {
  it("validates pre-HTTP regexes, DVCQG allowlist, SSRF/redirect guards, and opt-in inputs", async () => {
    const defaults = parseActionInputs({ INPUT_PATHS: "docs/*.md" });
    assert.equal(defaults.auditProcedures, false);
    assert.equal(defaults.auditHsCodes, false);

    const optIn = parseActionInputs({
      INPUT_PATHS: "docs/*.md",
      INPUT_AUDIT_PROCEDURES: "true",
      INPUT_AUDIT_HS_CODES: "true",
    });
    assert.equal(optIn.auditProcedures, true);
    assert.equal(optIn.auditHsCodes, true);

    assert.throws(
      () => parseActionInputs({ INPUT_PATHS: "a.md", INPUT_AUDIT_PROCEDURES: "yes" }),
      /Invalid boolean/
    );
    assert.throws(
      () => parseActionInputs({ INPUT_PATHS: "a.md", INPUT_AUDIT_HS_CODES: "1" }),
      /Invalid boolean/
    );

    // SSRF guard blocks metadata, RFC1918, link-local, and IPv4-mapped IPv6 hosts
    for (const blockedUrl of [
      "https://169.254.169.254/latest/meta-data",
      "https://metadata.google.internal/computeMetadata/v1",
      "https://10.0.0.5/v1/law",
      "https://192.168.1.10/v1/law",
      "https://172.16.0.1/v1/law",
      "https://[::ffff:169.254.169.254]/v1/law",
      "https://[fe80::1]/v1/law",
      "https://2852039166/v1/law",
    ]) {
      assert.equal(isAllowedEndpointUrl(blockedUrl), false, `Expected SSRF block for ${blockedUrl}`);
      assert.throws(() => assertSafeApiEndpointUrl(blockedUrl), /SSRF|Invalid endpoint/);
    }

    // Strict TTHC procedure code validation
    for (const validProc of ["1.004912", "1.007410", "2.002043", "2.002043.H26", "1.000123.000.00.00.G12"]) {
      assert.equal(isValidTthcProcedureCode(validProc), true, `Expected valid TTHC: ${validProc}`);
    }
    for (const badProc of [
      "",
      "0.004912",
      "1.0049",
      "1.0049123",
      "1.004912/../etc/passwd",
      "1.004912..H26",
      "1.004912\nEvil",
      "99.001234",
    ]) {
      assert.equal(isValidTthcProcedureCode(badProc), false, `Expected invalid TTHC: ${badProc}`);
    }

    // Strict HS code validation
    assert.equal(normalizeHsCodeInput("8471.30.20"), "84713020");
    assert.equal(normalizeHsCodeInput("0901 21 10"), "09012110");
    assert.equal(normalizeHsCodeInput("8471"), "8471");
    assert.equal(normalizeHsCodeInput("84"), "84");
    assert.equal(isValidHsCode("8471.30.20"), true);
    for (const badHs of ["", "8", "847", "84713", "847130201", "8471..20", "8471/30/20", "8471A020"]) {
      assert.equal(normalizeHsCodeInput(badHs), null, `Expected invalid HS: ${badHs}`);
    }

    // Strict https://dichvucong.gov.vn/ URL allowlist
    assert.equal(
      isValidDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004912"),
      true
    );
    for (const badUrl of [
      "http://dichvucong.gov.vn/p/home",
      "https://dichvucong.gov.vn.evil.com/p/home",
      "https://sub.dichvucong.gov.vn/p/home",
      "https://user:pass@dichvucong.gov.vn/p/home",
      "https://dichvucong.gov.vn:8443/p/home",
      "https://dichvucong.gov.vn/p/home\nInjected",
    ]) {
      assert.equal(isValidDvcqgSourceUrl(badUrl), false, `Expected DVCQG rejection for ${badUrl}`);
    }

    // Redirect guard refuses 3xx responses without following
    await assert.rejects(
      () =>
        safeFetchJson("https://api.dos.ai/v1/law/procedures/1.004912", {
          apiKey: "dos_sk_redirect_guard_test",
          expectedOrigin: "https://api.dos.ai",
          fetchImpl: async (_url, init) => {
            assert.equal(init.redirect, "manual");
            return new Response("", {
              status: 302,
              headers: { location: "http://169.254.169.254/latest/meta-data" },
            });
          },
        }),
      /redirect.*blocked/i
    );

    // Offline fixtures exist and use allowlisted DVCQG URLs
    assert.ok(OFFLINE_PROCEDURE_FIXTURES["1.004602"]);
    assert.equal(isValidDvcqgSourceUrl(OFFLINE_PROCEDURE_FIXTURES["1.004602"].source_url), true);
    assert.ok(OFFLINE_PROCEDURE_FIXTURES["1.001193"]);
    assert.equal(isValidDvcqgSourceUrl(OFFLINE_PROCEDURE_FIXTURES["1.001193"].source_url), true);
    assert.ok(OFFLINE_HS_CODE_FIXTURES["84713020"]);

    // Extraction accuracy: valid, malformed, spoofed URLs, and zero false positives on prose/years
    const procItems = findProcedureCitations(
      [
        "Thủ tục hành chính cấp giấy phép năm 2026 không có mã.",
        "Mã TTHC: 1.004912 và 2.002043.H26.",
        "Link: https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004912",
        "Bad code: TTHC 1.0049",
        "Spoofed URL: http://dichvucong.gov.vn/p/home?ma_thu_tuc=1.004912",
        "Phishing URL: https://dichvucong.gov.vn.evil.com/p/home",
      ].join("\n")
    );
    assert.deepEqual(
      procItems.map((i) => [i.matchedText, i.status, i.invalid]),
      [
        ["1.004912", "EXTRACTED", false],
        ["http://dichvucong.gov.vn/p/home?ma_thu_tuc=1.004912", "INVALID_DVCQG_URL", true],
        ["https://dichvucong.gov.vn.evil.com/p/home", "INVALID_DVCQG_URL", true],
        ["2.002043.H26", "EXTRACTED", false],
        ["1.0049", "INVALID_PROCEDURE_CODE", true],
      ]
    );

    const hsItems = findHsCodeCitations(
      [
        "Năm 2026 theo Nghị định 123/2020/NĐ-CP.",
        "Nhập khẩu máy tính HS 8471.30.20 và cà phê mã HS: 0901 21 10.",
        '{"hs_code": "85171300"}',
        "Bad HS: HS 847 và mã HS 8471..20.",
      ].join("\n")
    );
    assert.deepEqual(
      hsItems.map((i) => [i.hsCode, i.status, i.invalid]),
      [
        ["84713020", "EXTRACTED", false],
        ["09012110", "EXTRACTED", false],
        ["85171300", "EXTRACTED", false],
        ["847", "INVALID_HS_CODE", true],
        ["8471..20", "INVALID_HS_CODE", true],
      ]
    );

    // Regression tests: ordered lists after labels & prose years never false-positive;
    // bold/backtick/compact-table Markdown forms & HS table columns parse cleanly;
    // repeated standalone TTHC codes preserve all line numbers.
    const noFalsePosProc = findProcedureCitations(
      [
        "## Danh sách TTHC",
        "",
        "1. Đăng ký doanh nghiệp",
        "Cập nhật TTHC 2025 theo kế hoạch mới.",
        "Tổng số TTHC: 150 thủ tục, Tổng số TTHC: 1.500 thủ tục, theo TTHC 63/2010/NĐ-CP.",
        "Hằng số Pi là 3.141593.",
        "Query param ignored: https://example.com/?u=dichvucong.gov.vn",
      ].join("\n")
    );
    assert.deepEqual(noFalsePosProc, []);

    const noFalsePosHs = findHsCodeCitations(
      [
        "Các bước tra cứu mã HS:",
        "1. Truy cập cổng Hải quan.",
        "Hỗ trợ mã HS 8 số, mã HS 8-số, HS 8-digit, HS 2/4/6/8-digit, mã HS 6 hoặc 8 số, mã HS 6 và 8 số, HS 2, 4, 6, 8 số, HS codes 2, 4, 6, or 8 digits, mã HS 2, 4, 6, hoặc 8 số, và Mã HS 2/4/6/8 số theo danh mục HS 2022, HS 2017/2022, và biểu thuế HS 2026.",
        "Tra cứu mã HS 24/7, cập nhật mã HS 01/07/2026, thuế mã HS 10%, số lượng mã HS 10 chiếc.",
      ].join("\n")
    );
    assert.deepEqual(noFalsePosHs, []);

    const quantityNoFalsePosHs = findHsCodeCitations(
      [
        "Nhập khẩu HS 8471.30.20, 500 chiếc và 10 chiếc, trị giá 1.500 USD.",
        "Lô hàng HS 8517.13.00, 1.500 USD.",
        "Số lượng HS 8471 10 chiếc máy tính.",
        "Mã HS 8471.30.20 số lượng 500 chiếc.",
        "Mã HS: 8471.30.20, 10%, 500kg, 01/01/2026.",
        "Mã HS: 8471.30.20, 2 container, 12 container, 500 container, 1000 container.",
        '{"hs_codes": ["84713020", "85171300"]}',
      ].join("\n")
    );
    assert.deepEqual(
      quantityNoFalsePosHs.map((i) => [i.hsCode, i.status, i.invalid]),
      [
        ["84713020", "EXTRACTED", false],
        ["85171300", "EXTRACTED", false],
        ["8471", "EXTRACTED", false],
      ]
    );

    const mdProc = findProcedureCitations(
      [
        "**TTHC: 1.004912**",
        "Mã TTHC: 1.004912, 150.000 đồng.",
        "Mã TTHC: 1.004912/2.002043 và Mã TTHC: 1.007410- Đăng ký.",
        "Mã TTHC: 1.004912? Xem thêm https://example.vn/?ma_thu_tuc=1.007410&tab=1",
        "**https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.007410**",
        "“https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004912”?",
        "Mã TTHC: 1.004912... và https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.007410...",
        "| 2.002043 | Row 1 |",
        "| 2.002043 | Row 2 |",
      ].join("\n")
    );
    assert.equal(mdProc.every((i) => !i.invalid), true);
    const repeated2002043 = mdProc.find((i) => i.procedureCode === "2.002043");
    assert.deepEqual(repeated2002043?.lines, [3, 8, 9]);

    const mdHs = findHsCodeCitations(
      [
        "**Mã HS: 8471.30.20, 8517.13.00**",
        "“mã HS 8471.30.20” và Mã HS 8517.13.00? https://example.vn/?hs_code=09012110&lang=vi — HS 8703.23.91–mới",
        "HS codes: 0901.21.10",
        "HS 8471.30.20/8517.13.00 và HS 8471-8473 và HS 84-85 và HS 8471.30.20- Laptop",
        "HS 8471 và 8473 thuộc Chương 84; Mã HS: 8471, 8473 theo Nghị định.",
        "Mã HS: 2006, 2007, 2008",
        "hs_code: '84713020'",
        "Mã HS: 8471.30.20, 847, 8517.13.00 máy điện thoại...",
        "Mã HS: 84713020, 85171300 máy điện thoại; Mã HS: 8471, 8473 bộ phận máy tính.",
        "`hs_code`: `0901.21.10`...",
        "|HS 8703.23.91|",
        "**Mã HS:** 847",
        "Sản phẩm | **Mã HS (8 số)** / HS Codes",
        ":- | :-",
        "Mứt | [2007](https://luat.app/hs/2007)",
        "Laptop \\| PC | 8471.30.20/8517.13.00 (laptop, 10 kg)<br>0901.21.10 / 8473.30.90 bộ phận máy tính",
        "Xe | 8703.23.91 - Ô tô, 5 chỗ",
        "Máy | 8517.13.00, 500 chiếc",
        "Thiết bị | 8471.30.20 - Laptop, 10 kg / 847",
      ].join("\n")
    );
    assert.deepEqual(
      mdHs.map((i) => [i.hsCode, i.status, i.invalid]),
      [
        ["84713020", "EXTRACTED", false],
        ["85171300", "EXTRACTED", false],
        ["09012110", "EXTRACTED", false],
        ["87032391", "EXTRACTED", false],
        ["8471", "EXTRACTED", false],
        ["8473", "EXTRACTED", false],
        ["84", "EXTRACTED", false],
        ["85", "EXTRACTED", false],
        ["2006", "EXTRACTED", false],
        ["2007", "EXTRACTED", false],
        ["2008", "EXTRACTED", false],
        ["847", "INVALID_HS_CODE", true],
        ["84733090", "EXTRACTED", false],
      ]
    );

    // Bounded decoration runs and linear table-cell parsing prevent quadratic ReDoS
    const t0 = Date.now();
    const starFlood = `${"*".repeat(50_000)} TTHC 1.004912 ${"*".repeat(50_000)} HS 8471.30.20`;
    assert.equal(findProcedureCitations(starFlood).length, 1);
    assert.equal(findHsCodeCitations(starFlood).length, 1);
    const cellFlood = `| Mã HS |\n| - |\n| 8471.30.20 ${"(".repeat(30_000)}${" ".repeat(30_000)}${"*".repeat(30_000)} |`;
    assert.equal(findHsCodeCitations(cellFlood).length, 1);
    const spaceCellFlood = `| Mã HS |\n| - |\n| 8471.30.20${" ".repeat(100_000)}x |`;
    assert.equal(findHsCodeCitations(spaceCellFlood).length, 1);
    const labelSpaceFlood = `HS:${" ".repeat(100_000)}x`;
    assert.equal(findHsCodeCitations(labelSpaceFlood).length, 0);
    const qmarkUrlFlood = `https://example.com/${"?".repeat(100_000)}x`;
    assert.equal(findProcedureCitations(qmarkUrlFlood).length, 0);
    assert.ok(Date.now() - t0 < 1000, "Long star/cell-flood scans must finish in linear time");

    // Live 2xx malformed/mismatched payloads fail closed instead of marking VALID
    for (const badPayload of [{}, [], { procedure_code: "9.999999", state: "ACTIVE", source_url: "https://dichvucong.gov.vn/p", has_drift_alert: false, legal_bases: [] }]) {
      await assert.rejects(
        () =>
          auditProcedureAndHsCitations({
            text: "TTHC 1.004912",
            mode: "live",
            auditProcedures: true,
            baseUrl: "https://api.dos.ai/v1/law",
            apiKey: "dos_sk_malformed_payload_test",
            fetchImpl: async () =>
              new Response(JSON.stringify(badPayload), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
          }),
        /Malformed or mismatched ProcedureDetail/i
      );
    }
    for (const badHsPayload of [{}, [], { code: "99999999", valid_range: ["2023-07-15", null] }, { code: "84713020" }]) {
      await assert.rejects(
        () =>
          auditProcedureAndHsCitations({
            text: "HS 8471.30.20",
            mode: "live",
            auditHsCodes: true,
            baseUrl: "https://api.dos.ai/v1/law",
            apiKey: "dos_sk_malformed_hs_test",
            fetchImpl: async () =>
              new Response(JSON.stringify(badHsPayload), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
          }),
        /Malformed or mismatched HsCodeDetail/i
      );
    }

    // Live HS valid_range uses exclusive end-date semantics: day before is VALID, end date itself is EXPIRED
    const mockRangeFetch = async () =>
      new Response(
        JSON.stringify({
          code: "84713020",
          valid_range: ["2022-07-01", "2026-07-01"],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    const validBeforeEnd = await auditProcedureAndHsCitations({
      text: "HS 8471.30.20",
      mode: "live",
      auditHsCodes: true,
      baseUrl: "https://api.dos.ai/v1/law",
      apiKey: "dos_sk_range_test",
      asOfDate: "2026-06-30",
      fetchImpl: mockRangeFetch,
    });
    assert.equal(validBeforeEnd[0].status, "VALID");
    assert.equal(validBeforeEnd[0].invalid, false);

    const expiredOnEnd = await auditProcedureAndHsCitations({
      text: "HS 8471.30.20",
      mode: "live",
      auditHsCodes: true,
      baseUrl: "https://api.dos.ai/v1/law",
      apiKey: "dos_sk_range_test",
      asOfDate: "2026-07-01",
      fetchImpl: mockRangeFetch,
    });
    assert.equal(expiredOnEnd[0].status, "EXPIRED");
    assert.equal(expiredOnEnd[0].invalid, true);
    assert.match(expiredOnEnd[0].error, /expired on 2026-07-01/);

    // Explicit valid_range: null is allowed by HsCodeDetail contract and returns VALID with warning
    const nullRangeRes = await auditProcedureAndHsCitations({
      text: "HS 8471.30.20",
      mode: "live",
      auditHsCodes: true,
      baseUrl: "https://api.dos.ai/v1/law",
      apiKey: "dos_sk_null_range_test",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ code: "84713020", valid_range: null }),
          { status: 200, headers: { "content-type": "application/json" } }
        ),
    });
    assert.equal(nullRangeRes[0].status, "VALID");
    assert.equal(nullRangeRes[0].invalid, false);
    assert.equal(nullRangeRes[0].verified, true);
    assert.ok(nullRangeRes[0].warnings.some((w) => w.includes("valid_range")));

    // Streaming >1 MiB chunked response without Content-Length is aborted incrementally
    await assert.rejects(
      () =>
        safeFetchJson("https://api.dos.ai/v1/law/hs-codes/84713020", {
          apiKey: "dos_sk_stream_cap_test",
          expectedOrigin: "https://api.dos.ai",
          fetchImpl: async () => {
            const chunk = new Uint8Array(256 * 1024);
            let sent = 0;
            const stream = new ReadableStream({
              pull(controller) {
                if (sent >= 6) {
                  controller.close();
                  return;
                }
                sent += 1;
                controller.enqueue(chunk);
              },
            });
            return new Response(stream, { status: 200 });
          },
        }),
      /exceeds maximum allowed size/i
    );

    // Oversized (>2 MiB) file fails closed when opt-in procedure/HS audit is enabled
    const bigWs = mkdtempSync(join(tmpdir(), "dos-luat-action-big-optin-"));
    try {
      const bigFile = join(bigWs, "huge.md");
      writeFileSync(bigFile, "a".repeat(2 * 1024 * 1024 + 64), "utf8");
      const errLines = [];
      const bigRes = await runAction({
        cwd: bigWs,
        env: {
          GITHUB_WORKSPACE: bigWs,
          INPUT_PATHS: "huge.md",
          INPUT_AUDIT_PROCEDURES: "true",
        },
        stdout: () => {},
        stderr: (l) => errLines.push(l),
        execFileSyncImpl: () => JSON.stringify({ ok: true, mode: "offline", citations: [] }),
      });
      assert.equal(bigRes.exitCode, 1);
      assert.match(errLines.join("\n"), /exceeds maximum allowed size/i);
    } finally {
      rmSync(bigWs, { recursive: true, force: true });
    }
  });

  it("preserves default backward compatibility and runs offline dry-run fixtures + disclaimer when opt-in enabled", async () => {
    assert.equal(existsSync(LOCAL_CLI_DIST), true);
    const ws = mkdtempSync(join(tmpdir(), "dos-luat-action-tthc-hs-off-"));
    try {
      const docPath = join(ws, "playbook.md");
      writeFileSync(
        docPath,
        [
          "# Playbook XNK & Doanh nghiệp",
          "Áp dụng vn/nd/2020/123-nd-cp.",
          "TTHC: 1.004912 và 2.002043.H26.",
          "Biểu thuế HS 8471.30.20 và mã HS: 0901 21 10.",
        ].join("\n"),
        "utf8"
      );

      // 1. Default mode (opt-in flags omitted): only ELI/AKN citation counted, no TTHC/HS disclaimer
      const defOut = join(ws, "def_out.txt");
      const defSum = join(ws, "def_sum.md");
      const defProc = await runActionSubprocess({
        GITHUB_WORKSPACE: ws,
        GITHUB_OUTPUT: defOut,
        GITHUB_STEP_SUMMARY: defSum,
        INPUT_PATHS: "playbook.md",
      });
      assert.equal(defProc.status, 0, defProc.stderr);
      assert.deepEqual(parseGithubOutputs(readFileSync(defOut, "utf8")), {
        total: "1",
        verified: "0",
        issues: "0",
      });
      assert.equal(readFileSync(defSum, "utf8").includes("Disclaimer (EN)"), false);

      // 2. Opt-in offline mode: detects 1 URI + 2 TTHC + 2 HS = 5 total, emits offline drift warning + bilingual disclaimer
      const optOut = join(ws, "opt_out.txt");
      const optSum = join(ws, "opt_sum.md");
      const optProc = await runActionSubprocess({
        GITHUB_WORKSPACE: ws,
        GITHUB_OUTPUT: optOut,
        GITHUB_STEP_SUMMARY: optSum,
        INPUT_PATHS: "playbook.md",
        INPUT_AUDIT_PROCEDURES: "true",
        INPUT_AUDIT_HS_CODES: "true",
      });
      assert.equal(optProc.status, 0, optProc.stderr);
      assert.deepEqual(parseGithubOutputs(readFileSync(optOut, "utf8")), {
        total: "5",
        verified: "0",
        issues: "0",
      });
      assert.ok(optProc.stdout.includes("Offline fixture drift alert"));
      assert.ok(optProc.stdout.includes("Non-Professional-Advice Disclaimer"));
      const optMd = readFileSync(optSum, "utf8");
      assert.ok(optMd.includes("TTHC procedures, HS tariff codes"));
      assert.ok(optMd.includes(NON_PROFESSIONAL_ADVICE_DISCLAIMER.en));
      assert.ok(optMd.includes(NON_PROFESSIONAL_ADVICE_DISCLAIMER.vi));

      // 3. Opt-in offline mode fails closed on malformed TTHC, malformed HS, and spoofed DVCQG URL
      writeFileSync(
        join(ws, "bad.md"),
        [
          "Mã TTHC: 1.0049",
          "Link giả: http://dichvucong.gov.vn/p/home?ma_thu_tuc=1.004912",
          "Mã HS: 847",
        ].join("\n"),
        "utf8"
      );
      const badOut = join(ws, "bad_out.txt");
      const badProc = await runActionSubprocess({
        GITHUB_WORKSPACE: ws,
        GITHUB_OUTPUT: badOut,
        INPUT_PATHS: "bad.md",
        INPUT_AUDIT_PROCEDURES: "true",
        INPUT_AUDIT_HS_CODES: "true",
      });
      assert.equal(badProc.status, 1);
      assert.deepEqual(parseGithubOutputs(readFileSync(badOut, "utf8")), {
        total: "3",
        verified: "0",
        issues: "3",
      });
      assert.ok(badProc.stdout.includes("INVALID_PROCEDURE_CODE"));
      assert.ok(badProc.stdout.includes("INVALID_DVCQG_URL"));
      assert.ok(badProc.stdout.includes("INVALID_HS_CODE"));
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("audits TTHC procedure codes and HS codes in live loopback mode with DVCQG allowlist, redirect guard, and secret redaction", async () => {
    assert.equal(existsSync(LOCAL_CLI_DIST), true);
    const apiKey = "dos_sk_tthc_hs_live_secret_526";

    await withLoopbackServer(
      async (req, res) => {
        if (req.headers.authorization !== `Bearer ${apiKey}`) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: `Bad ${apiKey}` } }));
          return;
        }
        const reqUrl = new URL(req.url, "http://127.0.0.1");

        if (reqUrl.pathname === "/procedures/1.004912") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              procedure_code: "1.004912",
              name: "Đăng ký thay đổi nội dung đăng ký doanh nghiệp",
              state: "ACTIVE",
              source_url:
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004912",
              has_drift_alert: false,
              legal_bases: [],
            })
          );
          return;
        }
        if (reqUrl.pathname === "/procedures/2.002043") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              procedure_code: "2.002043",
              name: "Đăng ký thành lập công ty cổ phần",
              state: "UPDATED",
              source_url:
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
              has_drift_alert: true,
              legal_bases: [
                {
                  doc_number: "01/2021/NĐ-CP",
                  drift_alert: true,
                  drift_severity: "amended",
                  drift_message: `Amended basis (leak test ${apiKey})`,
                },
              ],
            })
          );
          return;
        }
        if (reqUrl.pathname === "/procedures/1.888888") {
          // Non-allowlisted source_url from API must be rejected
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              procedure_code: "1.888888",
              name: "Spoofed URL procedure",
              state: "ACTIVE",
              source_url: "https://evil.example.com/phishing",
              has_drift_alert: false,
              legal_bases: [],
            })
          );
          return;
        }
        if (reqUrl.pathname === "/procedures/1.777777") {
          // 302 redirect must be blocked by SSRF/redirect guard
          res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" });
          res.end();
          return;
        }
        if (reqUrl.pathname === "/hs-codes/84713020") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              code: "84713020",
              code_formatted: "8471.30.20",
              description_vi: "Máy tính xách tay",
              source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
              valid_range: ["2023-07-15", null],
            })
          );
          return;
        }

        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
      },
      async (baseUrl) => {
        const ws = mkdtempSync(join(tmpdir(), "dos-luat-action-tthc-hs-live-"));
        try {
          // 1. Live pass with valid TTHC, drifted TTHC warning, and valid HS code + secret redaction
          writeFileSync(
            join(ws, "pass.md"),
            "TTHC 1.004912, TTHC 2.002043, và HS 8471.30.20.\n",
            "utf8"
          );
          const passOut = join(ws, "pass_out.txt");
          const passSum = join(ws, "pass_sum.md");
          const passProc = await runActionSubprocess({
            GITHUB_WORKSPACE: ws,
            GITHUB_OUTPUT: passOut,
            GITHUB_STEP_SUMMARY: passSum,
            INPUT_PATHS: "pass.md",
            INPUT_API_KEY: apiKey,
            INPUT_BASE_URL: baseUrl,
            INPUT_AS_OF_DATE: "2026-12-23",
            INPUT_AUDIT_PROCEDURES: "true",
            INPUT_AUDIT_HS_CODES: "true",
          });
          assert.equal(passProc.status, 0, passProc.stderr);
          assert.deepEqual(parseGithubOutputs(readFileSync(passOut, "utf8")), {
            total: "3",
            verified: "3",
            issues: "0",
          });
          assert.ok(passProc.stdout.includes("DRIFT_ALERT"));
          assert.equal(passProc.stdout.includes(apiKey), false);
          assert.equal(readFileSync(passSum, "utf8").includes(apiKey), false);

          // 2. Live fail on 404 UNRESOLVED + spoofed API source_url
          writeFileSync(
            join(ws, "fail.md"),
            "TTHC 1.999999, TTHC 1.888888, và HS 99999999.\n",
            "utf8"
          );
          const failOut = join(ws, "fail_out.txt");
          const failProc = await runActionSubprocess({
            GITHUB_WORKSPACE: ws,
            GITHUB_OUTPUT: failOut,
            INPUT_PATHS: "fail.md",
            INPUT_API_KEY: apiKey,
            INPUT_BASE_URL: baseUrl,
            INPUT_AUDIT_PROCEDURES: "true",
            INPUT_AUDIT_HS_CODES: "true",
          });
          assert.equal(failProc.status, 1);
          assert.deepEqual(parseGithubOutputs(readFileSync(failOut, "utf8")), {
            total: "3",
            verified: "0",
            issues: "3",
          });
          assert.ok(failProc.stdout.includes("INVALID_DVCQG_URL"));
          assert.ok(failProc.stdout.includes("UNRESOLVED"));

          // 3. 302 redirect fails closed
          writeFileSync(join(ws, "redir.md"), "TTHC 1.777777.\n", "utf8");
          const redirProc = await runActionSubprocess({
            GITHUB_WORKSPACE: ws,
            INPUT_PATHS: "redir.md",
            INPUT_API_KEY: apiKey,
            INPUT_BASE_URL: baseUrl,
            INPUT_AUDIT_PROCEDURES: "true",
          });
          assert.equal(redirProc.status, 1);
          assert.match(redirProc.stderr, /redirect.*blocked/i);
          assert.equal(redirProc.stderr.includes(apiKey), false);
        } finally {
          rmSync(ws, { recursive: true, force: true });
        }
      }
    );
  });
});
