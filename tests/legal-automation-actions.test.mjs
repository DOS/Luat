import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const LEGAL_WATCH_ACTION = join(REPO_ROOT, "actions/legal-watch-digest/run-action.mjs");
const VENDOR_RISK_ACTION = join(REPO_ROOT, "actions/vendor-risk-gate/run-action.mjs");

function parseGithubOutputs(raw) {
  const result = {};
  const lines = raw.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line) {
      i += 1;
      continue;
    }
    const delimIdx = line.indexOf("<<");
    if (delimIdx > 0) {
      const key = line.slice(0, delimIdx);
      const delim = line.slice(delimIdx + 2);
      const buf = [];
      i += 1;
      while (i < lines.length && lines[i] !== delim) {
        buf.push(lines[i]);
        i += 1;
      }
      result[key] = buf.join("\n");
      i += 1;
      continue;
    }
    const eqIdx = line.indexOf("=");
    if (eqIdx > 0) {
      result[line.slice(0, eqIdx)] = line.slice(eqIdx + 1);
    }
    i += 1;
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
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/v1/law`;
  try {
    return await fn(baseUrl);
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
}

function runActionSubprocess(scriptPath, extraEnv, { workspaceDir } = {}) {
  const tempDir = mkdtempSync(join(tmpdir(), "dos-action-test-"));
  const outputFile = join(tempDir, "github_output.txt");
  const summaryFile = join(tempDir, "github_summary.md");

  return new Promise((resolvePromise, reject) => {
    const cleanEnv = { PATH: process.env.PATH };
    const child = spawn(process.execPath, [scriptPath], {
      cwd: workspaceDir || REPO_ROOT,
      env: {
        ...cleanEnv,
        GITHUB_OUTPUT: outputFile,
        GITHUB_STEP_SUMMARY: summaryFile,
        ...(workspaceDir ? { GITHUB_WORKSPACE: workspaceDir } : {}),
        ...extraEnv,
      },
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
    child.on("error", (err) => {
      rmSync(tempDir, { recursive: true, force: true });
      reject(err);
    });
    child.on("close", (status) => {
      let outputRaw = "";
      let summaryRaw = "";
      try {
        outputRaw = readFileSync(outputFile, "utf8");
      } catch {}
      try {
        summaryRaw = readFileSync(summaryFile, "utf8");
      } catch {}
      rmSync(tempDir, { recursive: true, force: true });
      resolvePromise({
        status,
        stdout,
        stderr,
        outputs: parseGithubOutputs(outputRaw),
        outputRaw,
        summaryRaw,
      });
    });
  });
}

describe("actions/legal-watch-digest subprocess integration", () => {
  it("runs offline dry-run cleanly, writes GITHUB_OUTPUT & GITHUB_STEP_SUMMARY, and rejects malformed URIs", async () => {
    const okRun = await runActionSubprocess(LEGAL_WATCH_ACTION, {
      INPUT_DOC_URIS: "vn/nd/2020/123-nd-cp\nvn/bl/2015/91-2015-qh13/art-10",
      INPUT_SUMMARY: "true",
      INPUT_REQUIRE_LIVE: "false",
    });
    assert.equal(okRun.status, 0);
    assert.equal(okRun.outputs.watched, "2");
    assert.equal(okRun.outputs.changed, "0");
    assert.equal(okRun.outputs.precedents, "0");
    assert.ok(okRun.outputs["report-json"]);
    assert.ok(okRun.summaryRaw.includes("vn/nd/2020/123-nd-cp"));

    const badUriRun = await runActionSubprocess(LEGAL_WATCH_ACTION, {
      INPUT_DOC_URIS: "not-a-valid-canonical-uri",
      INPUT_REQUIRE_LIVE: "false",
    });
    assert.equal(badUriRun.status, 1);
  });

  it("fails closed on require-live=true without api-key and rejects SSRF base-url", async () => {
    const requireLiveFail = await runActionSubprocess(LEGAL_WATCH_ACTION, {
      INPUT_DOC_URIS: "vn/nd/2020/123-nd-cp",
      INPUT_REQUIRE_LIVE: "true",
    });
    assert.equal(requireLiveFail.status, 1);

    const ssrfMetadata = await runActionSubprocess(LEGAL_WATCH_ACTION, {
      INPUT_DOC_URIS: "vn/nd/2020/123-nd-cp",
      INPUT_API_KEY: "dos_sk_test_secret_123456",
      INPUT_BASE_URL: "http://169.254.169.254/latest/meta-data",
    });
    assert.equal(ssrfMetadata.status, 1);
    assert.equal(ssrfMetadata.stdout.includes("dos_sk_test_secret_123456"), false);
    assert.equal(ssrfMetadata.stderr.includes("dos_sk_test_secret_123456"), false);

    const ssrfPlainHttp = await runActionSubprocess(LEGAL_WATCH_ACTION, {
      INPUT_DOC_URIS: "vn/nd/2020/123-nd-cp",
      INPUT_API_KEY: "dos_sk_test_secret_123456",
      INPUT_BASE_URL: "http://example.com/v1/law",
    });
    assert.equal(ssrfPlainHttp.status, 1);
  });

  it("executes live mode against loopback mock server, preserves VBHN separation, validates Án lệ URLs, and honors fail-on-changes", async () => {
    const apiKey = "dos_sk_live_mock_watch_key_999";
    await withLoopbackServer(
      async (req, res) => {
        const url = new URL(req.url, "http://127.0.0.1");
        assert.equal(req.headers.authorization, `Bearer ${apiKey}`);

        if (req.method === "POST" && url.pathname === "/v1/law/effectiveness") {
          const parsed = JSON.parse(await readRequestBody(req));
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              uri: parsed.doc_uri_or_node_uri,
              as_of_date: parsed.as_of_date || "2026-07-15",
              effectiveness_status: "amended",
              valid_range: ["2020-10-19", null],
              modifying_edges: [
                {
                  edge_id: "01950000-0000-7000-8000-000000000001",
                  relation_type: "amends",
                  source_node_uri: "vn/nd/2025/70-2025-nd-cp",
                  effective_from: "2026-07-01",
                },
              ],
              warnings: [],
            })
          );
          return;
        }
        if (req.method === "POST" && url.pathname === "/v1/law/compliance/impact") {
          const parsed = JSON.parse(await readRequestBody(req));
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              target_uri: parsed.doc_uri ?? "vn/nd/2020/123-nd-cp",
              date_a: parsed.date_a,
              date_b: parsed.date_b,
              impact_level: "high",
              impact_basis: "mapped_obligations",
              human_review_required: true,
              added_obligations: [{ rule_code: "R1", title: "Cập nhật mẫu hóa đơn" }],
              modified_obligations: [],
              removed_obligations: [],
              affected_rule_codes: ["R1"],
              diff_summary: {
                changed: true,
                operative_amending_acts: [
                  { doc_uri: "vn/nd/2025/70-2025-nd-cp", doc_number: "70/2025/NĐ-CP" },
                ],
                consolidated_source_doc_uri: "vn/vbhn/2025/01-vbhn-btc",
                consolidated_source_doc_number: "01/VBHN-BTC",
              },
              source_version_ids: [],
              warnings: [],
            })
          );
          return;
        }
        if (req.method === "GET" && url.pathname === "/v1/law/case-law") {
          const docUriParam = url.searchParams.get("doc_uri");
          if (docUriParam === "vn/bl/2015/91-2015-qh13") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                total: 1,
                items: [
                  {
                    slug: "fake-an-le",
                    precedent_number: "Fake",
                    title: "Spoofed",
                    status: "active",
                    source_url: "https://spoofed.example.com/fake",
                  },
                ],
              })
            );
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              total: 1,
              items: [
                {
                  slug: "an-le-08-2016",
                  precedent_number: "Án lệ số 08/2016/AL",
                  title: "Về xác định lãi suất",
                  status: "active",
                  source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND008",
                },
              ],
            })
          );
          return;
        }
        res.writeHead(404);
        res.end();
      },
      async (baseUrl) => {
        const passRun = await runActionSubprocess(LEGAL_WATCH_ACTION, {
          INPUT_DOC_URIS: "vn/nd/2020/123-nd-cp",
          INPUT_AS_OF_DATE: "2026-07-15",
          INPUT_INCLUDE_PRECEDENTS: "true",
          INPUT_INCLUDE_IMPACT: "true",
          INPUT_API_KEY: apiKey,
          INPUT_BASE_URL: baseUrl,
          INPUT_FAIL_ON_CHANGES: "false",
          INPUT_SUMMARY: "true",
        });
        assert.equal(passRun.status, 0);
        assert.equal(passRun.outputs.watched, "1");
        assert.equal(passRun.outputs.changed, "1");
        assert.equal(passRun.outputs.precedents, "1");
        assert.ok(passRun.summaryRaw.includes("70/2025/NĐ-CP"));
        assert.ok(passRun.summaryRaw.includes("Án lệ số 08/2016/AL"));
        assert.equal(passRun.summaryRaw.includes(apiKey), false);

        const failRun = await runActionSubprocess(LEGAL_WATCH_ACTION, {
          INPUT_DOC_URIS: "vn/nd/2020/123-nd-cp",
          INPUT_AS_OF_DATE: "2026-07-15",
          INPUT_INCLUDE_PRECEDENTS: "true",
          INPUT_INCLUDE_IMPACT: "true",
          INPUT_API_KEY: apiKey,
          INPUT_BASE_URL: baseUrl,
          INPUT_FAIL_ON_CHANGES: "true",
          INPUT_SUMMARY: "true",
        });
        assert.equal(failRun.status, 1);
        assert.equal(failRun.outputs.changed, "1");

        const spoofedPrecedentRun = await runActionSubprocess(LEGAL_WATCH_ACTION, {
          INPUT_DOC_URIS: "vn/bl/2015/91-2015-qh13",
          INPUT_AS_OF_DATE: "2026-07-15",
          INPUT_INCLUDE_PRECEDENTS: "true",
          INPUT_INCLUDE_IMPACT: "false",
          INPUT_API_KEY: apiKey,
          INPUT_BASE_URL: baseUrl,
          INPUT_FAIL_ON_CHANGES: "false",
          INPUT_SUMMARY: "false",
        });
        assert.equal(spoofedPrecedentRun.status, 1);
      }
    );
  });

  it("supports TTHC procedure-codes offline dry-run, live legal-basis drift audit, DVCQG URL allowlist, redirect blocking, and secret redaction", async () => {
    // 1. Offline procedure-only dry-run
    const offlineProc = await runActionSubprocess(LEGAL_WATCH_ACTION, {
      INPUT_PROCEDURE_CODES: "1.002044\n2.002043.H26\n1.002044",
      INPUT_AS_OF_DATE: "2026-07-15",
      INPUT_SUMMARY: "true",
      INPUT_REQUIRE_LIVE: "false",
    });
    assert.equal(offlineProc.status, 0);
    assert.equal(offlineProc.outputs.watched, "0");
    assert.equal(offlineProc.outputs["procedures-watched"], "2");
    assert.equal(offlineProc.outputs["procedure-drifts"], "0");
    assert.ok(offlineProc.summaryRaw.includes("1.002044"));
    assert.ok(offlineProc.summaryRaw.includes("OFFLINE_VALIDATED"));
    assert.ok(offlineProc.summaryRaw.includes("not** constitute formal legal or professional advice"));

    // 2. Malformed procedure code rejected fail-closed
    const badProc = await runActionSubprocess(LEGAL_WATCH_ACTION, {
      INPUT_PROCEDURE_CODES: "1.002044, ../evil",
      INPUT_REQUIRE_LIVE: "false",
    });
    assert.equal(badProc.status, 1);

    // 3. require-live=true without api-key fails closed on procedure-only mode
    const requireLiveProc = await runActionSubprocess(LEGAL_WATCH_ACTION, {
      INPUT_PROCEDURE_CODES: "1.002044",
      INPUT_REQUIRE_LIVE: "true",
    });
    assert.equal(requireLiveProc.status, 1);

    // 4. Live loopback TTHC legal-basis drift audit + DVCQG URL allowlist + redirect guard + secret redaction
    const apiKey = "dos_sk_tthc_secret_key_777";
    await withLoopbackServer(
      async (req, res) => {
        const url = new URL(req.url, "http://127.0.0.1");
        assert.equal(req.headers.authorization, `Bearer ${apiKey}`);

        if (req.method === "GET" && url.pathname === "/v1/law/procedures/1.002044") {
          assert.equal(url.searchParams.get("as_of_date"), "2026-07-15");
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              procedure_code: "1.002044",
              slug: "1-002044-dang-ky-thanh-lap-doanh-nghiep",
              name: "Đăng ký thành lập doanh nghiệp",
              state: "active",
              promulgating_agency_name: "Bộ Tài chính",
              source_url:
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
              as_of_date: "2026-07-15",
              legal_basis_count: 2,
              linked_legal_basis_count: 2,
              has_drift_alert: true,
              legal_bases: [
                {
                  doc_number: "01/2021/NĐ-CP",
                  title: "Nghị định về đăng ký doanh nghiệp",
                  doc_uri: "vn/nd/2021/01-2021-nd-cp",
                  effectiveness_status: "expired",
                  is_partially_repealed: false,
                  drift_alert: true,
                  drift_severity: "expired",
                  drift_message: `Expired basis leaking ${apiKey}`,
                },
                {
                  doc_number: "59/2020/QH14",
                  title: "Luật Doanh nghiệp",
                  doc_uri: "vn/luat/2020/59-2020-qh14",
                  effectiveness_status: "effective",
                  is_partially_repealed: false,
                  drift_alert: false,
                },
              ],
            })
          );
          return;
        }
        if (req.method === "GET" && url.pathname === "/v1/law/procedures/2.002043") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              procedure_code: "2.002043",
              slug: "2-002043-thu-tuc-sach",
              name: "Thủ tục không lệch căn cứ",
              state: "active",
              source_url:
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
              as_of_date: "2026-07-15",
              legal_basis_count: 1,
              linked_legal_basis_count: 1,
              has_drift_alert: false,
              legal_bases: [
                {
                  doc_number: "38/2019/QH14",
                  title: "Luật Quản lý thuế",
                  doc_uri: "vn/luat/2019/38-2019-qh14",
                  effectiveness_status: "effective",
                  is_partially_repealed: false,
                  drift_alert: false,
                },
              ],
            })
          );
          return;
        }
        if (req.method === "GET" && url.pathname === "/v1/law/procedures/9.999999") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              procedure_code: "9.999999",
              name: "Spoofed DVCQG URL",
              source_url: "https://spoofed.example.com/tthc/9.999999",
              has_drift_alert: false,
              legal_bases: [],
            })
          );
          return;
        }
        if (req.method === "GET" && url.pathname === "/v1/law/procedures/3.000302") {
          res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data" });
          res.end();
          return;
        }
        res.writeHead(404);
        res.end();
      },
      async (baseUrl) => {
        // Live drift detected, fail-on-changes=false -> exit 0, drift surfaced, secret redacted
        const warnRun = await runActionSubprocess(LEGAL_WATCH_ACTION, {
          INPUT_PROCEDURE_CODES: "1.002044\n2.002043",
          INPUT_AS_OF_DATE: "2026-07-15",
          INPUT_API_KEY: apiKey,
          INPUT_BASE_URL: baseUrl,
          INPUT_FAIL_ON_CHANGES: "false",
          INPUT_SUMMARY: "true",
        });
        assert.equal(warnRun.status, 0);
        assert.equal(warnRun.outputs.watched, "0");
        assert.equal(warnRun.outputs["procedures-watched"], "2");
        assert.equal(warnRun.outputs["procedure-drifts"], "1");
        assert.ok(warnRun.summaryRaw.includes("DRIFT ALERT"));
        assert.ok(warnRun.summaryRaw.includes("01/2021/NĐ-CP (expired)"));
        assert.ok(warnRun.summaryRaw.includes("https://dichvucong.gov.vn/"));
        assert.equal(warnRun.stdout.includes(apiKey), false);
        assert.equal(warnRun.stderr.includes(apiKey), false);
        assert.equal(warnRun.outputRaw.includes(apiKey), false);
        assert.equal(warnRun.summaryRaw.includes(apiKey), false);

        const parsedReport = JSON.parse(warnRun.outputs["report-json"]);
        assert.equal(parsedReport.procedures_watched, 2);
        assert.equal(parsedReport.procedure_drifts, 1);
        assert.equal(parsedReport.human_review_required, true);
        assert.ok(parsedReport.disclaimer.includes("not constitute formal legal or professional advice"));

        // Live drift detected, fail-on-changes=true -> exit 1
        const failDriftRun = await runActionSubprocess(LEGAL_WATCH_ACTION, {
          INPUT_PROCEDURE_CODES: "1.002044",
          INPUT_AS_OF_DATE: "2026-07-15",
          INPUT_API_KEY: apiKey,
          INPUT_BASE_URL: baseUrl,
          INPUT_FAIL_ON_CHANGES: "true",
          INPUT_SUMMARY: "true",
        });
        assert.equal(failDriftRun.status, 1);
        assert.equal(failDriftRun.outputs["procedure-drifts"], "1");

        // Spoofed DVCQG source_url -> fail closed (exit 1)
        const spoofedUrlRun = await runActionSubprocess(LEGAL_WATCH_ACTION, {
          INPUT_PROCEDURE_CODES: "9.999999",
          INPUT_AS_OF_DATE: "2026-07-15",
          INPUT_API_KEY: apiKey,
          INPUT_BASE_URL: baseUrl,
          INPUT_FAIL_ON_CHANGES: "false",
          INPUT_SUMMARY: "false",
        });
        assert.equal(spoofedUrlRun.status, 1);

        // HTTP 302 redirect -> blocked by redirect: "error" (exit 1)
        const redirectRun = await runActionSubprocess(LEGAL_WATCH_ACTION, {
          INPUT_PROCEDURE_CODES: "3.000302",
          INPUT_AS_OF_DATE: "2026-07-15",
          INPUT_API_KEY: apiKey,
          INPUT_BASE_URL: baseUrl,
          INPUT_FAIL_ON_CHANGES: "false",
          INPUT_SUMMARY: "false",
        });
        assert.equal(redirectRun.status, 1);
        assert.equal(redirectRun.stdout.includes(apiKey), false);
        assert.equal(redirectRun.stderr.includes(apiKey), false);
      }
    );
  });
});

describe("actions/vendor-risk-gate subprocess integration", () => {
  it("runs offline dry-run for valid & invalid MSTs and CSV manifests", async () => {
    const ws = mkdtempSync(join(tmpdir(), "dos-vendor-ws-"));
    try {
      mkdirSync(join(ws, "vendors"), { recursive: true });
      writeFileSync(
        join(ws, "vendors/approved.csv"),
        "tax_code,invoice_date,invoice_amount_vnd\n0101234567,2026-07-15,12000000\n0101234567-001,,\n",
        "utf8"
      );

      const okRun = await runActionSubprocess(
        VENDOR_RISK_ACTION,
        {
          INPUT_MANIFEST_PATH: "vendors/approved.csv",
          INPUT_SUMMARY: "true",
          INPUT_REQUIRE_LIVE: "false",
        },
        { workspaceDir: ws }
      );
      assert.equal(okRun.status, 0);
      assert.equal(okRun.outputs.checked, "2");
      assert.equal(okRun.outputs.flagged, "0");
      assert.equal(okRun.outputs["high-risk"], "0");
      assert.equal(okRun.outputs.passed, "true");
      assert.ok(okRun.summaryRaw.includes("0101234567"));

      const badMstRun = await runActionSubprocess(
        VENDOR_RISK_ACTION,
        {
          INPUT_TAX_IDS: "0101234567,INVALID-MST",
          INPUT_REQUIRE_LIVE: "false",
        },
        { workspaceDir: ws }
      );
      assert.equal(badMstRun.status, 1);
      assert.equal(badMstRun.outputs.passed, "false");
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("fails closed on require-live=true without api-key, SSRF base-url, and manifest path traversal / symlink escape", async () => {
    const outer = mkdtempSync(join(tmpdir(), "dos-vendor-outer-"));
    const ws = join(outer, "workspace");
    mkdirSync(ws, { recursive: true });
    writeFileSync(join(outer, "secret.csv"), "tax_code\n0101234567\n", "utf8");
    symlinkSync(join(outer, "secret.csv"), join(ws, "escape.csv"));

    try {
      const requireLiveFail = await runActionSubprocess(
        VENDOR_RISK_ACTION,
        {
          INPUT_TAX_IDS: "0101234567",
          INPUT_REQUIRE_LIVE: "true",
        },
        { workspaceDir: ws }
      );
      assert.equal(requireLiveFail.status, 1);
      assert.equal(requireLiveFail.outputs.passed, "false");

      const ssrfFail = await runActionSubprocess(
        VENDOR_RISK_ACTION,
        {
          INPUT_TAX_IDS: "0101234567",
          INPUT_API_KEY: "dos_sk_vendor_secret_12345",
          INPUT_BASE_URL: "http://169.254.169.254/latest/meta-data",
        },
        { workspaceDir: ws }
      );
      assert.equal(ssrfFail.status, 1);
      assert.equal(ssrfFail.stdout.includes("dos_sk_vendor_secret_12345"), false);
      assert.equal(ssrfFail.stderr.includes("dos_sk_vendor_secret_12345"), false);

      const traversalFail = await runActionSubprocess(
        VENDOR_RISK_ACTION,
        {
          INPUT_MANIFEST_PATH: "../secret.csv",
          INPUT_REQUIRE_LIVE: "false",
        },
        { workspaceDir: ws }
      );
      assert.equal(traversalFail.status, 1);
      assert.equal(traversalFail.outputs.passed, "false");

      const symlinkFail = await runActionSubprocess(
        VENDOR_RISK_ACTION,
        {
          INPUT_MANIFEST_PATH: "escape.csv",
          INPUT_REQUIRE_LIVE: "false",
        },
        { workspaceDir: ws }
      );
      assert.equal(symlinkFail.status, 1);
      assert.equal(symlinkFail.outputs.passed, "false");
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });

  it("executes live mode against loopback mock server (POST /risk/lookup & POST /risk/invoice-check) and fails on HIGH/CRITICAL risk", async () => {
    const apiKey = "dos_sk_live_vendor_gate_key_888";
    const ws = mkdtempSync(join(tmpdir(), "dos-vendor-live-"));
    writeFileSync(
      join(ws, "invoices.json"),
      JSON.stringify([
        { tax_code: "0101234567", invoice_date: "2026-07-15", invoice_amount_vnd: 4000000 },
        { tax_code: "0109999999", invoice_date: "2026-07-15", invoice_amount_vnd: 25000000 },
      ]),
      "utf8"
    );

    try {
      await withLoopbackServer(
        async (req, res) => {
          const url = new URL(req.url, "http://127.0.0.1");
          assert.equal(req.method, "POST");
          assert.equal(req.headers.authorization, `Bearer ${apiKey}`);
          const body = JSON.parse(await readRequestBody(req));

          if (url.pathname === "/v1/law/risk/lookup") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                tax_code: body.tax_code,
                overall_status: "no_adverse_record",
                entity_profile: { official_name: "Cong ty Sach", tax_status_code: "00" },
                confirmed_signals: [],
              })
            );
            return;
          }

          if (url.pathname === "/v1/law/risk/invoice-check") {
            if (body.tax_code === "0101234567") {
              res.writeHead(200, { "content-type": "application/json" });
              res.end(
                JSON.stringify({
                  tax_code: body.tax_code,
                  temporal_verdict: "no_notice_recorded_verify_directly",
                  applicable_regime: { gate4_approved: true, cashless_proof_required: "not_required" },
                  business_risk_summary: {
                    overall_status: "no_adverse_record",
                    entity_profile: { official_name: "Cong ty Sach", tax_status_code: "00" },
                  },
                })
              );
              return;
            }
            if (body.tax_code === "0109999999") {
              res.writeHead(200, { "content-type": "application/json" });
              res.end(
                JSON.stringify({
                  tax_code: body.tax_code,
                  temporal_verdict: "issued_during_adverse_notice_window",
                  triggering_notices: [{ notice_type: "tax_high_risk_invoice", notice_number: "TB-99" }],
                  business_risk_summary: {
                    overall_status: "adverse_bulletin_recorded",
                    entity_profile: { official_name: "Cong ty Risk", tax_status_code: "06" },
                  },
                })
              );
              return;
            }
          }
          res.writeHead(404);
          res.end();
        },
        async (baseUrl) => {
          // 1. Live clean PASS via tax-ids
          const passRun = await runActionSubprocess(
            VENDOR_RISK_ACTION,
            {
              INPUT_TAX_IDS: "0101234567",
              INPUT_API_KEY: apiKey,
              INPUT_BASE_URL: baseUrl,
              INPUT_FAIL_ON_LEVEL: "high",
              INPUT_SUMMARY: "true",
            },
            { workspaceDir: ws }
          );
          assert.equal(passRun.status, 0);
          assert.equal(passRun.outputs.checked, "1");
          assert.equal(passRun.outputs.flagged, "0");
          assert.equal(passRun.outputs["high-risk"], "0");
          assert.equal(passRun.outputs.passed, "true");
          assert.ok(passRun.summaryRaw.includes("0101234567"));
          assert.equal(passRun.summaryRaw.includes(apiKey), false);

          // 2. Live CRITICAL invoice risk -> non-zero exit 1
          const failRun = await runActionSubprocess(
            VENDOR_RISK_ACTION,
            {
              INPUT_MANIFEST_PATH: "invoices.json",
              INPUT_API_KEY: apiKey,
              INPUT_BASE_URL: baseUrl,
              INPUT_FAIL_ON_LEVEL: "high",
              INPUT_SUMMARY: "true",
            },
            { workspaceDir: ws }
          );
          assert.equal(failRun.status, 1);
          assert.equal(failRun.outputs.checked, "2");
          assert.equal(failRun.outputs["high-risk"], "1");
          assert.equal(failRun.outputs.passed, "false");
          assert.ok(failRun.summaryRaw.includes("0109999999"));
          assert.equal(failRun.summaryRaw.includes(apiKey), false);
        }
      );
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("supports opt-in hs-codes and procedure-codes offline dry-run, pre-HTTP regex rejection, live HS/TTHC verification, DVCQG allowlist, redirect blocking, and secret redaction", async () => {
    // 1. Offline dry-run with HS fixtures + TTHC fixtures + MST + bilingual disclaimers
    const offlineRun = await runActionSubprocess(VENDOR_RISK_ACTION, {
      INPUT_TAX_IDS: "0101234567",
      INPUT_HS_CODES: "8471.30.20\n0901.21.10\n84713020",
      INPUT_PROCEDURE_CODES: "1.004912\n2.002043.H26",
      INPUT_AS_OF_DATE: "2026-07-15",
      INPUT_SUMMARY: "true",
      INPUT_REQUIRE_LIVE: "false",
    });
    assert.equal(offlineRun.status, 0);
    assert.equal(offlineRun.outputs.checked, "1");
    assert.equal(offlineRun.outputs["hs-checked"], "2");
    assert.equal(offlineRun.outputs["hs-flagged"], "0");
    assert.equal(offlineRun.outputs["procedures-checked"], "2");
    assert.equal(offlineRun.outputs["procedure-drifts"], "0");
    assert.equal(offlineRun.outputs.passed, "true");
    assert.ok(offlineRun.summaryRaw.includes("8471.30.20"));
    assert.ok(offlineRun.summaryRaw.includes("OFFLINE_FIXTURE"));
    assert.ok(offlineRun.summaryRaw.includes("https://dichvucong.gov.vn/"));
    assert.ok(offlineRun.summaryRaw.includes("Not legal advice, not tax advice"));
    assert.ok(offlineRun.summaryRaw.includes("Không phải tư vấn pháp lý, tư vấn thuế"));

    // 2. Pre-HTTP rejection of malformed HS code and malformed procedure code
    const badHsRun = await runActionSubprocess(VENDOR_RISK_ACTION, {
      INPUT_HS_CODES: "8471.30.20, ../bad-hs",
      INPUT_REQUIRE_LIVE: "false",
    });
    assert.equal(badHsRun.status, 1);
    assert.equal(badHsRun.outputs["hs-flagged"], "1");
    assert.equal(badHsRun.outputs.passed, "false");

    const badProcRun = await runActionSubprocess(VENDOR_RISK_ACTION, {
      INPUT_PROCEDURE_CODES: "1.004912, ../evil-proc",
      INPUT_REQUIRE_LIVE: "false",
    });
    assert.equal(badProcRun.status, 1);
    assert.equal(badProcRun.outputs["procedure-drifts"], "1");
    assert.equal(badProcRun.outputs.passed, "false");

    // 3. require-live=true without api-key fails closed on HS/procedure-only mode
    const requireLiveHs = await runActionSubprocess(VENDOR_RISK_ACTION, {
      INPUT_HS_CODES: "84713020",
      INPUT_PROCEDURE_CODES: "1.004912",
      INPUT_REQUIRE_LIVE: "true",
    });
    assert.equal(requireLiveHs.status, 1);
    assert.equal(requireLiveHs.outputs.passed, "false");

    // 4. Live loopback tests for GET /hs-codes/{code} and GET /procedures/{codeOrSlug}
    const apiKey = "dos_sk_vendor_hs_tthc_secret_536";
    await withLoopbackServer(
      async (req, res) => {
        const url = new URL(req.url, "http://127.0.0.1");
        assert.equal(req.headers.authorization, `Bearer ${apiKey}`);

        if (req.method === "POST" && url.pathname === "/v1/law/risk/lookup") {
          const body = JSON.parse(await readRequestBody(req));
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              tax_code: body.tax_code,
              overall_status: "no_adverse_record",
              entity_profile: { official_name: "Cong ty XNK Sach", tax_status_code: "00" },
              confirmed_signals: [],
            })
          );
          return;
        }

        if (req.method === "GET" && url.pathname === "/v1/law/hs-codes/84713020") {
          assert.equal(url.searchParams.get("as_of"), "2026-07-15");
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              code: "84713020",
              code_formatted: "8471.30.20",
              description_vi: "Máy tính xách tay (laptop)",
              valid_range: ["2023-07-15", null],
              rates: [{ regime: "MFN", rate_pct: 0 }],
              best_preferential_rate: { regime: "EVFTA", rate_pct: 0 },
              source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
            })
          );
          return;
        }

        if (req.method === "GET" && url.pathname === "/v1/law/hs-codes/99999999") {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "HS code not found" } }));
          return;
        }

        if (req.method === "GET" && url.pathname === "/v1/law/hs-codes/85171300") {
          res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data" });
          res.end();
          return;
        }

        if (req.method === "GET" && url.pathname === "/v1/law/procedures/1.004912") {
          assert.equal(url.searchParams.get("as_of_date"), "2026-07-15");
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              procedure_code: "1.004912",
              name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
              state: "PUBLISHED",
              source_url:
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004912",
              has_drift_alert: false,
              legal_bases: [
                {
                  doc_number: "09/2017/QH14",
                  drift_alert: false,
                },
              ],
            })
          );
          return;
        }

        if (req.method === "GET" && url.pathname === "/v1/law/procedures/1.002044") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              procedure_code: "1.002044",
              name: "Đăng ký thành lập doanh nghiệp",
              state: "active",
              source_url:
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
              has_drift_alert: true,
              legal_bases: [
                {
                  doc_number: "01/2021/NĐ-CP",
                  drift_alert: true,
                  drift_severity: "expired",
                  drift_message: `Expired basis leaking ${apiKey}`,
                },
              ],
            })
          );
          return;
        }

        if (req.method === "GET" && url.pathname === "/v1/law/procedures/9.999999") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              procedure_code: "9.999999",
              name: "Spoofed DVCQG URL",
              state: "active",
              source_url: "https://spoofed.example.com/tthc/9.999999",
              has_drift_alert: false,
              legal_bases: [],
            })
          );
          return;
        }

        res.writeHead(404);
        res.end();
      },
      async (baseUrl) => {
        // 4a. Combined clean PASS (MST + HS + TTHC)
        const cleanPass = await runActionSubprocess(VENDOR_RISK_ACTION, {
          INPUT_TAX_IDS: "0101234567",
          INPUT_HS_CODES: "8471.30.20",
          INPUT_PROCEDURE_CODES: "1.004912",
          INPUT_AS_OF_DATE: "2026-07-15",
          INPUT_API_KEY: apiKey,
          INPUT_BASE_URL: baseUrl,
          INPUT_FAIL_ON_LEVEL: "high",
          INPUT_SUMMARY: "true",
        });
        assert.equal(cleanPass.status, 0);
        assert.equal(cleanPass.outputs.checked, "1");
        assert.equal(cleanPass.outputs["hs-checked"], "1");
        assert.equal(cleanPass.outputs["hs-flagged"], "0");
        assert.equal(cleanPass.outputs["procedures-checked"], "1");
        assert.equal(cleanPass.outputs["procedure-drifts"], "0");
        assert.equal(cleanPass.outputs.passed, "true");
        assert.ok(cleanPass.summaryRaw.includes("8471.30.20"));
        assert.ok(cleanPass.summaryRaw.includes("1.004912"));
        assert.ok(cleanPass.summaryRaw.includes("EVFTA 0%"));
        assert.equal(cleanPass.summaryRaw.includes(apiKey), false);

        // 4b. Unresolved HS code (404) + expired TTHC drift -> exit 1 & secret redacted
        const failDrift = await runActionSubprocess(VENDOR_RISK_ACTION, {
          INPUT_HS_CODES: "99999999",
          INPUT_PROCEDURE_CODES: "1.002044",
          INPUT_AS_OF_DATE: "2026-07-15",
          INPUT_API_KEY: apiKey,
          INPUT_BASE_URL: baseUrl,
          INPUT_FAIL_ON_LEVEL: "high",
          INPUT_SUMMARY: "true",
        });
        assert.equal(failDrift.status, 1);
        assert.equal(failDrift.outputs["hs-flagged"], "1");
        assert.equal(failDrift.outputs["procedure-drifts"], "1");
        assert.equal(failDrift.outputs.passed, "false");
        assert.ok(failDrift.summaryRaw.includes("UNRESOLVED"));
        assert.ok(failDrift.summaryRaw.includes("DRIFT_ALERT"));
        assert.equal(failDrift.stdout.includes(apiKey), false);
        assert.equal(failDrift.stderr.includes(apiKey), false);
        assert.equal(failDrift.summaryRaw.includes(apiKey), false);

        // 4c. Spoofed DVCQG source_url -> fail closed (exit 1)
        const spoofedUrl = await runActionSubprocess(VENDOR_RISK_ACTION, {
          INPUT_PROCEDURE_CODES: "9.999999",
          INPUT_API_KEY: apiKey,
          INPUT_BASE_URL: baseUrl,
          INPUT_FAIL_ON_LEVEL: "critical",
          INPUT_SUMMARY: "false",
        });
        assert.equal(spoofedUrl.status, 1);
        assert.equal(spoofedUrl.outputs.passed, "false");

        // 4d. HTTP 302 redirect on HS lookup -> blocked by redirect: "error" (exit 1)
        const redirectBlocked = await runActionSubprocess(VENDOR_RISK_ACTION, {
          INPUT_HS_CODES: "85171300",
          INPUT_API_KEY: apiKey,
          INPUT_BASE_URL: baseUrl,
          INPUT_SUMMARY: "false",
        });
        assert.equal(redirectBlocked.status, 1);
        assert.equal(redirectBlocked.outputs.passed, "false");
        assert.equal(redirectBlocked.stdout.includes(apiKey), false);
        assert.equal(redirectBlocked.stderr.includes(apiKey), false);

        // 4e. 404 UNRESOLVED on HS & TTHC fails closed even at fail-on-level: critical
        const critical404Hs = await runActionSubprocess(VENDOR_RISK_ACTION, {
          INPUT_HS_CODES: "99999999",
          INPUT_API_KEY: apiKey,
          INPUT_BASE_URL: baseUrl,
          INPUT_FAIL_ON_LEVEL: "critical",
          INPUT_SUMMARY: "false",
        });
        assert.equal(critical404Hs.status, 1);
        assert.equal(critical404Hs.outputs["hs-flagged"], "1");
        assert.equal(critical404Hs.outputs.passed, "false");

        const critical404Proc = await runActionSubprocess(VENDOR_RISK_ACTION, {
          INPUT_PROCEDURE_CODES: "8.888888",
          INPUT_API_KEY: apiKey,
          INPUT_BASE_URL: baseUrl,
          INPUT_FAIL_ON_LEVEL: "critical",
          INPUT_SUMMARY: "false",
        });
        assert.equal(critical404Proc.status, 1);
        assert.equal(critical404Proc.outputs["procedure-drifts"], "1");
        assert.equal(critical404Proc.outputs.passed, "false");
      }
    );
  });
});
