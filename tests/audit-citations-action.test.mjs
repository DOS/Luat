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
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  escapeAnnotationData,
  escapeAnnotationProperty,
  formatAnnotation,
  isAllowedEndpointUrl,
  parseActionInputs,
  resolveCliInvocation,
  resolveWorkspacePaths,
  runAction,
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
    // Must remain a single physical line so injected workflow commands cannot execute.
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

  it("validates inputs and fails closed when require-live is true without api-key", () => {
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
    assert.equal(isAllowedEndpointUrl("http://example.com/v1/law"), false);
  });

  it("resolves workspace globs and blocks path traversal and escaping symlinks", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "dos-luat-action-paths-"));
    try {
      const ws = join(tempRoot, "workspace");
      const outside = join(tempRoot, "outside");
      mkdirSync(join(ws, "docs", "vi"), { recursive: true });
      mkdirSync(join(ws, "contracts"), { recursive: true });
      mkdirSync(outside, { recursive: true });

      writeFileSync(join(ws, "README.md"), "# Root\n", "utf8");
      writeFileSync(join(ws, "docs", "guide.md"), "# Guide\n", "utf8");
      writeFileSync(join(ws, "docs", "vi", "notes.txt"), "Notes\n", "utf8");
      writeFileSync(join(ws, "contracts", "msa.md"), "# MSA\n", "utf8");
      writeFileSync(join(outside, "secret.md"), "Secret\n", "utf8");
      symlinkSync(join(outside, "secret.md"), join(ws, "docs", "evil-link.md"));

      const resolved = resolveWorkspacePaths(
        "README.md docs/*.md\ncontracts/**/*.md\ndocs/**/*.{md,txt}",
        ws
      );
      assert.deepEqual(
        resolved.files.map((f) => f.relPath),
        ["contracts/msa.md", "docs/guide.md", "docs/vi/notes.txt", "README.md"]
      );
      // Symlink pointing outside workspace must never be returned by glob walks.
      assert.equal(
        resolved.files.some((f) => f.relPath.includes("evil-link.md")),
        false
      );

      for (const badPath of [
        "../outside/secret.md",
        "docs/../../outside/secret.md",
        "docs/../README.md",
        "docs/evil-link.md",
        "/etc/passwd",
        "-",
        "missing.md",
        "docs",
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

  it("resolves local sdks/typescript/dist/cli.js when present or falls back to npx", () => {
    const wsLocal = resolveCliInvocation({
      workspaceRoot: "/ws",
      actionDir: "/other/actions/audit-citations",
      exists: (p) => p === resolve("/ws", "sdks/typescript/dist/cli.js"),
    });
    assert.equal(wsLocal.source, "workspace");
    assert.equal(wsLocal.command, process.execPath);
    assert.deepEqual(wsLocal.baseArgs, [resolve("/ws", "sdks/typescript/dist/cli.js")]);

    const repoLocal = resolveCliInvocation({
      workspaceRoot: "/tmp/ws",
      actionDir: "/repo/actions/audit-citations",
      exists: (p) => p === resolve("/repo/sdks/typescript/dist/cli.js"),
    });
    assert.equal(repoLocal.source, "action-repo");
    assert.equal(repoLocal.command, process.execPath);

    const npxFallback = resolveCliInvocation({
      workspaceRoot: "/tmp/ws",
      actionDir: "/tmp/actions/audit-citations",
      exists: () => false,
    });
    assert.equal(npxFallback.source, "npx");
    assert.ok(npxFallback.command.startsWith("npx"));
    assert.deepEqual(npxFallback.baseArgs, [
      "--yes",
      "--package",
      "@dos.ai/law",
      "dos-law-check",
    ]);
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
  it("runs offline syntax/Canonical URI pass case and writes $GITHUB_OUTPUT and $GITHUB_STEP_SUMMARY", async () => {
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
      writeFileSync(
        join(ws, "README.md"),
        "Xem thêm Thông tư 78/2021/TT-BTC.\n",
        "utf8"
      );
      const outputFile = join(ws, "gh_output.txt");
      const summaryFile = join(ws, "gh_summary.md");

      const proc = await runActionSubprocess({
        GITHUB_WORKSPACE: ws,
        GITHUB_OUTPUT: outputFile,
        GITHUB_STEP_SUMMARY: summaryFile,
        INPUT_PATHS: "docs/*.md README.md",
        INPUT_AS_OF_DATE: "2026-12-16",
      });

      assert.equal(proc.status, 0, proc.stderr);
      const outputs = parseGithubOutputs(readFileSync(outputFile, "utf8"));
      assert.deepEqual(outputs, { total: "3", verified: "0", issues: "0" });

      const summaryMd = readFileSync(summaryFile, "utf8");
      assert.ok(summaryMd.includes("### DOS Legal Citation Audit"));
      assert.ok(summaryMd.includes("Offline syntax & Canonical URI extraction"));
      assert.ok(summaryMd.includes("`docs/policy.md`"));
      assert.ok(summaryMd.includes("`README.md`"));
      assert.ok(summaryMd.includes("**EXTRACTED**"));
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("handles live pass, expired/unresolved failures, fail-on-error: false, annotation escaping, and summary: false", async () => {
    assert.equal(
      existsSync(LOCAL_CLI_DIST),
      true,
      "Expected built sdks/typescript/dist/cli.js before running integration tests."
    );
    const apiKey = "dos_sk_action_loopback_secret_99";

    await withLoopbackServer(
      async (req, res) => {
        if (req.headers.authorization !== `Bearer ${apiKey}`) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Bad token" } }));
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
                warnings: [
                  `Replaced 100%\n::add-mask::evil (secret ${apiKey})`,
                ],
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

          // 2. Invalid/expired citation failure (fail-on-error: true) + escaped special filename/message
          const evilFile = join(ws, "contracts", "a:b,c%1.md");
          writeFileSync(
            evilFile,
            [
              "Dòng 1: vn/nd/2020/123-nd-cp/art-10",
              "Dòng 2: vn/tt/2014/39-2014-tt-btc",
              "Dòng 3: Quyết định số 999/2099/QĐ-BTC",
            ].join("\n"),
            "utf8"
          );

          const failOut = join(ws, "fail_out.txt");
          const failSummary = join(ws, "fail_summary.md");
          const failProc = await runActionSubprocess({
            GITHUB_WORKSPACE: ws,
            GITHUB_OUTPUT: failOut,
            GITHUB_STEP_SUMMARY: failSummary,
            INPUT_PATHS: '"contracts/a:b,c%1.md"',
            INPUT_API_KEY: apiKey,
            INPUT_BASE_URL: baseUrl,
            INPUT_AS_OF_DATE: "2026-12-16",
            INPUT_FAIL_ON_ERROR: "true",
            INPUT_SUMMARY: "true",
          });

          assert.equal(failProc.status, 1);
          assert.deepEqual(parseGithubOutputs(readFileSync(failOut, "utf8")), {
            total: "3",
            verified: "1",
            issues: "2",
          });
          assert.ok(
            failProc.stdout.includes(
              "::error file=contracts/a%3Ab%2Cc%251.md,line=2,title=Citation Audit (EXPIRED)::"
            )
          );
          assert.ok(failProc.stdout.includes("Replaced 100%25%0A::add-mask::evil"));
          assert.ok(
            failProc.stdout.includes(
              "::error file=contracts/a%3Ab%2Cc%251.md,line=3,title=Citation Audit (UNRESOLVED)::"
            )
          );
          assert.equal(failProc.stdout.includes(apiKey), false);

          const failMd = readFileSync(failSummary, "utf8");
          assert.ok(failMd.includes("**EXPIRED**"));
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
            total: "3",
            verified: "1",
            issues: "2",
          });
          assert.equal(softProc.stdout.includes("::error"), false);
          assert.ok(
            softProc.stdout.includes(
              "::warning file=contracts/a%3Ab%2Cc%251.md,line=2,title=Citation Audit (EXPIRED)::"
            )
          );
          assert.equal(existsSync(softSummary), false);
        } finally {
          rmSync(ws, { recursive: true, force: true });
        }
      }
    );
  });

  it("fails closed in subprocess on require-live without api-key and on path traversal", async () => {
    const ws = mkdtempSync(join(tmpdir(), "dos-luat-action-failclosed-"));
    try {
      writeFileSync(join(ws, "doc.md"), "Nghị định số 123/2020/NĐ-CP\n", "utf8");

      const liveMissing = await runActionSubprocess({
        GITHUB_WORKSPACE: ws,
        INPUT_PATHS: "doc.md",
        INPUT_REQUIRE_LIVE: "true",
        INPUT_FAIL_ON_ERROR: "false",
        DOS_API_KEY: "dos_sk_ambient_key_ignored",
      });
      assert.equal(liveMissing.status, 1);
      assert.ok(liveMissing.stdout.includes("::error"));
      assert.match(liveMissing.stderr, /require-live/i);

      const traversal = await runActionSubprocess({
        GITHUB_WORKSPACE: ws,
        INPUT_PATHS: "../outside.md",
      });
      assert.equal(traversal.status, 1);
      assert.ok(traversal.stdout.includes("::error"));
      assert.match(traversal.stderr, /Path traversal blocked/i);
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
      "paths:",
      "as-of-date:",
      "api-key:",
      "base-url:",
      "fail-on-error:",
      "summary:",
      "require-live:",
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
