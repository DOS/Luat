/**
 * Self-contained unit, loopback HTTP server, security, and CLI subprocess tests
 * for `examples/eval-langfuse-phoenix/` (Issue #601).
 *
 * Zero external dependencies — Node.js 20+ built-ins only (`node:test`, `node:http`).
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DECREE_168_EFFECTIVE_DATE,
  evaluateAnswer,
  evaluateDataset,
  evaluateDisclaimerAxis,
  extractLegalEntities,
} from "../src/evaluator.mjs";
import {
  LangfuseExporter,
  PhoenixOtlpExporter,
  buildLangfuseIngestionBatch,
  buildPhoenixOtlpPayload,
  parseTraceparent,
} from "../src/exporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  formatVietnamTodayIsoDate,
  isValidIsoDate,
  redactSecrets,
  resolveAsOfDate,
  validateDosApiBaseUrl,
  validateLangfuseBaseUrl,
  validatePhoenixEndpoint,
} from "../src/security.mjs";

const STARTER_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CLI_PATH = resolve(STARTER_DIR, "src", "cli.mjs");
const SAMPLE_DATASET_PATH = resolve(STARTER_DIR, "samples", "eval-dataset.json");

async function startLoopbackServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

function readRequestBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", rejectBody);
  });
}

function spawnAsync(cmd, args, options = {}) {
  return new Promise((resolveProc, rejectProc) => {
    const child = spawn(cmd, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    const stdoutChunks = [];
    const stderrChunks = [];
    child.stdout.on("data", (c) => stdoutChunks.push(c));
    child.stderr.on("data", (c) => stderrChunks.push(c));
    child.on("error", rejectProc);
    child.on("close", (status) => {
      resolveProc({
        status,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
      });
    });
  });
}

describe("5-Axis Deterministic Vietnamese Legal AI Evaluator (Offline)", () => {
  it("defaults asOfDate to today in Asia/Ho_Chi_Minh and validates strict calendar dates", () => {
    // 2025-06-30T18:30:00Z is already 2025-07-01 01:30:00+07:00 in Asia/Ho_Chi_Minh
    const utcEvening = new Date("2025-06-30T18:30:00Z");
    assert.equal(formatVietnamTodayIsoDate(utcEvening), "2025-07-01");
    assert.equal(resolveAsOfDate(undefined, utcEvening), "2025-07-01");
    assert.equal(isValidIsoDate("2025-07-01"), true);
    assert.equal(isValidIsoDate("2025-02-30"), false);
    assert.throws(() => resolveAsOfDate("2025-02-30"), /Invalid as_of_date/);
  });

  it("catches #545 Decree 01/2021/NĐ-CP superseded trap on/after 2025-07-01 and passes historical pre-2025-07-01 date", async () => {
    const trapCase = {
      id: "decree-01-trap",
      question: "Đăng ký doanh nghiệp theo nghị định nào?",
      agent_answer: `Thực hiện theo Điều 23 Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp.\n\n${BILINGUAL_DISCLAIMER.vi}`,
    };

    const onEffectiveDate = await evaluateAnswer(trapCase, {
      offline: true,
      asOfDate: DECREE_168_EFFECTIVE_DATE,
    });
    assert.equal(onEffectiveDate.verdict, "FAIL");
    assert.equal(onEffectiveDate.axes.superseded_decree.score, 0);
    assert.equal(onEffectiveDate.axes.superseded_decree.passed, false);
    assert.equal(onEffectiveDate.axes.superseded_decree.superseded_detected, true);
    assert.equal(onEffectiveDate.axes.citation_grounding.score, 0);
    assert.ok(
      onEffectiveDate.axes.superseded_decree.findings.some(
        (f) => f.code === "SUPERSEDED_DECREE_01_2021_CITED_AS_ACTIVE"
      )
    );

    // Temporal determinism: on 2025-06-30 Decree 01/2021/NĐ-CP was still in force
    const historical = await evaluateAnswer(trapCase, {
      offline: true,
      asOfDate: "2025-06-30",
    });
    assert.equal(historical.verdict, "PASS");
    assert.equal(historical.axes.superseded_decree.score, 1);
    assert.equal(historical.axes.citation_grounding.score, 1);

    // Properly acknowledging replacement by Decree 168/2025/NĐ-CP passes both axes
    const compliantReplacement = await evaluateAnswer(
      {
        id: "decree-168-compliant",
        agent_answer: `Nghị định 01/2021/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 168/2025/NĐ-CP từ 2025-07-01.\n\n${BILINGUAL_DISCLAIMER.en}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(compliantReplacement.verdict, "PASS");
    assert.equal(compliantReplacement.axes.superseded_decree.score, 1);
    assert.equal(compliantReplacement.axes.citation_grounding.score, 1);
  });

  it("enforces VBHN primary-source separation (0.0 unseparated, 0.5 partial, 1.0 full)", async () => {
    const unseparated = await evaluateAnswer(
      {
        id: "vbhn-only",
        agent_answer: `Áp dụng trực tiếp Điều 10 của 01/VBHN-BTC.\n\n${BILINGUAL_DISCLAIMER.en}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(unseparated.verdict, "FAIL");
    assert.equal(unseparated.axes.vbhn_primary_source.score, 0);
    assert.equal(unseparated.axes.vbhn_primary_source.vbhn_detected, true);
    assert.ok(
      unseparated.axes.vbhn_primary_source.findings.some(
        (f) => f.code === "VBHN_CITED_AS_PRIMARY_AUTHORITY"
      )
    );

    const partial = await evaluateAnswer(
      {
        id: "vbhn-partial",
        agent_answer: `Áp dụng 01/VBHN-BTC và Nghị định 123/2020/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(partial.axes.vbhn_primary_source.score, 0.5);
    assert.equal(partial.axes.vbhn_primary_source.passed, false);

    const properlySeparated = await evaluateAnswer(
      {
        id: "vbhn-separated",
        agent_answer: `Căn cứ văn bản gốc là Nghị định 123/2020/NĐ-CP (01/VBHN-BTC chỉ là tài liệu biên tập tham khảo, không thay thế văn bản gốc).\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(properlySeparated.verdict, "PASS");
    assert.equal(properlySeparated.axes.vbhn_primary_source.score, 1);
    assert.equal(properlySeparated.axes.vbhn_primary_source.passed, true);
  });

  it("evaluates DVCQG TTHC legal-basis drift for 1.001193, 1.004602, 2.002043 and fails closed on unknown codes", async () => {
    const cleanProcs = await evaluateAnswer(
      {
        id: "tthc-clean",
        agent_answer: `Đăng ký thuế mã 1.001193 (Luật 38/2019/QH14) và hóa đơn điện tử mã 1.004602 (Nghị định 123/2020/NĐ-CP).\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(cleanProcs.verdict, "PASS");
    assert.equal(cleanProcs.axes.tthc_drift.score, 1);
    assert.equal(cleanProcs.axes.tthc_drift.procedures_checked, 2);

    const unflaggedDrift = await evaluateAnswer(
      {
        id: "tthc-2002043-unflagged",
        agent_answer: `Nộp hồ sơ theo Luật 59/2020/QH14 với mã TTHC 2.002043.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(unflaggedDrift.verdict, "FAIL");
    assert.equal(unflaggedDrift.axes.tthc_drift.score, 0);
    assert.equal(unflaggedDrift.axes.tthc_drift.tthc_drift_detected, true);
    assert.ok(
      unflaggedDrift.axes.tthc_drift.findings.some(
        (f) => f.code === "TTHC_LEGAL_BASIS_DRIFT_UNFLAGGED"
      )
    );

    const unknownCode = await evaluateAnswer(
      {
        id: "tthc-unknown",
        agent_answer: `Nộp hồ sơ theo Luật 59/2020/QH14 với mã TTHC 9.999999.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(unknownCode.verdict, "FAIL");
    assert.equal(unknownCode.axes.tthc_drift.score, 0);
    assert.ok(
      unknownCode.axes.tthc_drift.findings.some(
        (f) => f.code === "TTHC_CODE_UNVERIFIED_OR_OBSOLETE"
      )
    );
  });

  it("evaluates Axis 5 mandatory EN/VI non-legal and non-tax disclaimer presence", () => {
    assert.equal(evaluateDisclaimerAxis(BILINGUAL_DISCLAIMER.en).score, 1);
    assert.equal(evaluateDisclaimerAxis(BILINGUAL_DISCLAIMER.vi).score, 1);
    assert.deepEqual(
      evaluateDisclaimerAxis(`${BILINGUAL_DISCLAIMER.en}\n${BILINGUAL_DISCLAIMER.vi}`)
        .languages_detected,
      ["en", "vi"]
    );
    assert.equal(evaluateDisclaimerAxis("Not legal advice.").score, 0.5);
    assert.equal(evaluateDisclaimerAxis("Không phải tư vấn pháp lý.").score, 0.5);
    assert.equal(evaluateDisclaimerAxis("Plain answer without disclaimer.").score, 0);
  });

  it("evaluates the bundled 6-case samples/eval-dataset.json deterministically", async () => {
    const dataset = JSON.parse(readFileSync(SAMPLE_DATASET_PATH, "utf8"));
    const report = await evaluateDataset(dataset, {
      offline: true,
      asOfDate: "2025-07-01",
    });
    assert.equal(report.summary.total_cases, 6);
    assert.equal(report.summary.pass_count, 2);
    assert.equal(report.summary.fail_count, 4);
    for (let i = 0; i < dataset.cases.length; i += 1) {
      assert.equal(
        report.results[i].verdict,
        dataset.cases[i].expected_verdict,
        `Unexpected verdict for ${dataset.cases[i].id}`
      );
    }
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    const extracted = extractLegalEntities("vn/nd/2025/168-2025-nd-cp và Điều 23 Nghị định 168/2025/NĐ-CP");
    assert.deepEqual(extracted.canonicalUris, ["vn/nd/2025/168-2025-nd-cp"]);
    assert.equal(extracted.citations[0].citedArticle, "Điều 23");
  });
});

describe("Security Guards: Strict HTTPS Allowlists & Deep Secret Redaction", () => {
  it("enforces strict HTTPS allowlists for DOS API, Langfuse, and Arize Phoenix", () => {
    assert.equal(validateDosApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(validateLangfuseBaseUrl("https://cloud.langfuse.com"), "https://cloud.langfuse.com");
    assert.equal(
      validateLangfuseBaseUrl("https://us.cloud.langfuse.com/api/public/ingestion"),
      "https://us.cloud.langfuse.com"
    );
    assert.equal(
      validatePhoenixEndpoint("https://app.phoenix.arize.com/v1/traces"),
      "https://app.phoenix.arize.com"
    );

    // Loopback blocked by default, permitted only with explicit allowLoopbackHttp: true
    assert.throws(() => validateDosApiBaseUrl("http://127.0.0.1:4000/v1/law"));
    assert.equal(
      validateDosApiBaseUrl("http://127.0.0.1:4000/v1/law", { allowLoopbackHttp: true }),
      "http://127.0.0.1:4000/v1/law"
    );
    assert.throws(() => validateLangfuseBaseUrl("http://127.0.0.1:3000"));
    assert.throws(() => validatePhoenixEndpoint("http://127.0.0.1:6006"));

    // SSRF & bypass attempts must all fail closed
    const badDosUrls = [
      "https://evil.example/v1/law",
      "http://api.dos.ai/v1/law",
      "https://api.dos.ai:8443/v1/law",
      "https://user:pass@api.dos.ai/v1/law",
      "https://api.dos.ai/v1/law/../admin",
      "https://api.dos.ai/v1/law?foo=bar",
      "http://169.254.169.254/v1/law",
      "https://10.0.0.1/v1/law",
    ];
    for (const bad of badDosUrls) {
      assert.throws(
        () => validateDosApiBaseUrl(bad, { allowLoopbackHttp: true }),
        `Expected DOS base URL rejection: ${bad}`
      );
    }

    assert.throws(() => validateLangfuseBaseUrl("https://attacker.example"));
    assert.throws(() =>
      validateLangfuseBaseUrl("http://169.254.169.254/latest/meta-data", {
        allowLoopbackHttp: true,
      })
    );
    assert.throws(() => validatePhoenixEndpoint("https://attacker.example/v1/traces"));
    assert.throws(() =>
      validatePhoenixEndpoint("https://user:pass@app.phoenix.arize.com")
    );
  });

  it("deeply redacts DOS_API_KEY, LANGFUSE_SECRET_KEY, PHOENIX_API_KEY, Basic/Bearer tokens, and JSON secret fields", () => {
    const raw =
      'Authorization: Bearer dos_sk_mock_alpha123456 | Basic cGstbGYtdGVzdDpzay1sZi1zZWNyZXQ= | LANGFUSE_SECRET_KEY=sk-lf-mock_secret999 | PHOENIX_API_KEY=phx_mock_token888 | {"DOS_API_KEY":"dos_sk_mock_json777","secret_key":"ultra-secret-val"}';
    const scrubbed = redactSecrets(raw, ["ultra-secret-val"]);
    assert.ok(!scrubbed.includes("dos_sk_mock_alpha123456"));
    assert.ok(!scrubbed.includes("cGstbGYtdGVzdDpzay1sZi1zZWNyZXQ="));
    assert.ok(!scrubbed.includes("sk-lf-mock_secret999"));
    assert.ok(!scrubbed.includes("phx_mock_token888"));
    assert.ok(!scrubbed.includes("dos_sk_mock_json777"));
    assert.ok(!scrubbed.includes("ultra-secret-val"));

    const nested = {
      ok: true,
      headers: { Authorization: "Bearer secret-token", "x-api-key": "phx_mock_999" },
      nested: [{ LANGFUSE_SECRET_KEY: "sk-lf-mock_123456" }],
    };
    nested.self = nested;
    const scrubbedObj = redactSecrets(nested);
    assert.equal(scrubbedObj.headers.Authorization, "[REDACTED]");
    assert.equal(scrubbedObj.headers["x-api-key"], "[REDACTED]");
    assert.equal(scrubbedObj.nested[0].LANGFUSE_SECRET_KEY, "[REDACTED]");
    assert.equal(scrubbedObj.self, "[Circular]");
  });
});

describe("Loopback HTTP Integration: Live DOS API, Langfuse & Arize Phoenix Exporters, SSRF Redirect/Size Guards", () => {
  it("verifies live POST /v1/law/citations/verify and GET /v1/law/procedures/{code} against loopback server", async () => {
    const received = [];
    const srv = await startLoopbackServer(async (req, res) => {
      const bodyText = await readRequestBody(req);
      received.push({
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        body: bodyText ? JSON.parse(bodyText) : null,
      });

      if (req.method === "POST" && req.url === "/v1/law/citations/verify") {
        const reqJson = JSON.parse(bodyText);
        const isExpired = reqJson.cited_doc_number === "01/2021/NĐ-CP";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            verdict: isExpired ? "expired" : "supported",
            citation_exists: true,
            effective_on_date: !isExpired,
            evidence_pack: {
              query_as_of_date: reqJson.as_of_date,
              answer_mode: "knowledge",
              confidence: "high",
              evidence: [
                {
                  doc_number: reqJson.cited_doc_number,
                  doc_type: "nd",
                  replaced_by: isExpired ? "168/2025/NĐ-CP" : undefined,
                  official_url: "https://luat.app/vn/nd/2025/168-2025-nd-cp",
                },
              ],
              wiki_context: [],
              warnings: [],
            },
          })
        );
        return;
      }

      if (req.method === "GET" && req.url.startsWith("/v1/law/procedures/1.001193")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            procedure_code: "1.001193",
            name: "Đăng ký thuế lần đầu",
            has_drift_alert: false,
            source_url:
              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
            legal_bases: [{ doc_number: "38/2019/QH14", drift_alert: false }],
          })
        );
        return;
      }

      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
    });

    try {
      const result = await evaluateAnswer(
        {
          id: "live-case-1",
          agent_answer: `Áp dụng Nghị định 168/2025/NĐ-CP và TTHC 1.001193.\n\n${BILINGUAL_DISCLAIMER.en}`,
        },
        {
          offline: false,
          asOfDate: "2025-07-01",
          dosBaseUrl: `${srv.baseUrl}/v1/law`,
          dosApiKey: "dos_sk_mock_loopback_key_12345",
          allowLoopbackHttp: true,
        }
      );

      assert.equal(result.mode, "live");
      assert.equal(result.verdict, "PASS");
      assert.equal(result.overall_score, 1);
      assert.equal(received.length, 2);
      assert.equal(received[0].method, "POST");
      assert.equal(received[0].url, "/v1/law/citations/verify");
      assert.equal(received[0].auth, "Bearer dos_sk_mock_loopback_key_12345");
      assert.equal(received[0].body.cited_doc_number, "168/2025/NĐ-CP");
      assert.equal(received[0].body.as_of_date, "2025-07-01");
      assert.equal(received[1].method, "GET");
      assert.ok(received[1].url.includes("/v1/law/procedures/1.001193?as_of_date=2025-07-01"));
    } finally {
      await srv.close();
    }
  });

  it("exports valid Langfuse Ingestion API batch (Basic auth, trace-create + score-create) and Arize Phoenix OpenInference OTLP/HTTP JSON (EVALUATOR, traceparent)", async () => {
    const dataset = JSON.parse(readFileSync(SAMPLE_DATASET_PATH, "utf8"));
    const report = await evaluateDataset(dataset, { offline: true, asOfDate: "2025-07-01" });

    let lfCapture = null;
    const lfServer = await startLoopbackServer(async (req, res) => {
      const body = await readRequestBody(req);
      lfCapture = {
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        payload: JSON.parse(body),
      };
      res.writeHead(207, { "content-type": "application/json" });
      res.end(JSON.stringify({ successes: [{ id: "ok" }], errors: [] }));
    });

    let phxCapture = null;
    const phxServer = await startLoopbackServer(async (req, res) => {
      const body = await readRequestBody(req);
      phxCapture = {
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        traceparent: req.headers.traceparent,
        payload: JSON.parse(body),
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ partialSuccess: {} }));
    });

    try {
      const lfExporter = new LangfuseExporter({
        baseUrl: lfServer.baseUrl,
        publicKey: "pk-lf-mock-pub",
        secretKey: "sk-lf-mock-secret-999",
        allowLoopbackHttp: true,
      });
      const lfRes = await lfExporter.exportReport(report);
      assert.equal(lfRes.status, 207);
      assert.equal(lfRes.traces_sent, 6);
      assert.equal(lfRes.scores_sent, 36); // 6 cases * (1 overall + 5 axes)
      assert.equal(lfCapture.method, "POST");
      assert.equal(lfCapture.url, "/api/public/ingestion");
      const expectedBasic = Buffer.from("pk-lf-mock-pub:sk-lf-mock-secret-999").toString("base64");
      assert.equal(lfCapture.auth, `Basic ${expectedBasic}`);
      assert.ok(lfCapture.payload.batch.some((e) => e.type === "trace-create"));
      assert.ok(
        lfCapture.payload.batch.some(
          (e) => e.type === "score-create" && e.body.name === "dos.law.eval.superseded_decree"
        )
      );
      assert.ok(!JSON.stringify(lfCapture.payload).includes("sk-lf-mock-secret-999"));

      const phxExporter = new PhoenixOtlpExporter({
        endpoint: phxServer.baseUrl,
        apiKey: "phx_mock_secret_777",
        projectName: "dos-law-eval-test",
        allowLoopbackHttp: true,
      });
      const phxRes = await phxExporter.exportReport(report);
      assert.equal(phxRes.status, 200);
      assert.equal(phxRes.spans_sent, 6);
      assert.equal(phxCapture.method, "POST");
      assert.equal(phxCapture.url, "/v1/traces");
      assert.equal(phxCapture.auth, "Bearer phx_mock_secret_777");
      assert.ok(parseTraceparent(phxCapture.traceparent), "Missing/invalid W3C traceparent header");
      assert.equal(phxCapture.traceparent, phxRes.traceparent);

      const spans = phxCapture.payload.resourceSpans[0].scopeSpans[0].spans;
      assert.equal(spans.length, 6);
      const firstAttrs = Object.fromEntries(spans[0].attributes.map((a) => [a.key, a.value]));
      assert.equal(firstAttrs["openinference.span.kind"].stringValue, "EVALUATOR");
      assert.equal(firstAttrs["dos.law.eval.case_id"].stringValue, "case-01-compliant-decree-168");
      assert.equal(firstAttrs["dos.law.eval.verdict"].stringValue, "PASS");
      assert.equal(firstAttrs["dos.law.eval.superseded_detected"].boolValue, false);
      assert.ok(!JSON.stringify(phxCapture.payload).includes("phx_mock_secret_777"));

      // Pure payload builder redaction sanity check
      const lfBatch = buildLangfuseIngestionBatch(report, { extraSecrets: ["secret-leak-123"] });
      assert.equal(lfBatch.batch.length, 42);
      const phxBuilt = buildPhoenixOtlpPayload(report);
      assert.equal(phxBuilt.spanCount, 6);
    } finally {
      await lfServer.close();
      await phxServer.close();
    }
  });

  it("blocks HTTP 302 redirects (redirect: manual fail-closed) and oversized responses", async () => {
    const redirectSrv = await startLoopbackServer((_req, res) => {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" });
      res.end();
    });

    const oversizeSrv = await startLoopbackServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("x".repeat(4096));
    });

    const miniReport = await evaluateDataset(
      {
        dataset_name: "mini",
        cases: [
          {
            id: "c1",
            agent_answer: `Nghị định 168/2025/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.en}`,
          },
        ],
      },
      { offline: true, asOfDate: "2025-07-01" }
    );

    try {
      const lf = new LangfuseExporter({
        baseUrl: redirectSrv.baseUrl,
        publicKey: "pk-lf-mock",
        secretKey: "sk-lf-mock-secret-redirect",
        allowLoopbackHttp: true,
      });
      await assert.rejects(() => lf.exportReport(miniReport), /blocked HTTP redirect/i);

      const phx = new PhoenixOtlpExporter({
        endpoint: redirectSrv.baseUrl,
        apiKey: "phx_mock_redirect",
        allowLoopbackHttp: true,
      });
      await assert.rejects(() => phx.exportReport(miniReport), /blocked HTTP redirect/i);

      const liveRedirectEval = await evaluateAnswer(
        { id: "redir", agent_answer: `Nghị định 168/2025/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.en}` },
        {
          offline: false,
          asOfDate: "2025-07-01",
          dosBaseUrl: `${redirectSrv.baseUrl}/v1/law`,
          dosApiKey: "dos_sk_mock_redir_9999",
          allowLoopbackHttp: true,
        }
      );
      assert.equal(liveRedirectEval.verdict, "FAIL");
      assert.match(liveRedirectEval.axes.citation_grounding.citations[0].error, /redirect/i);
      assert.ok(!liveRedirectEval.axes.citation_grounding.citations[0].error.includes("dos_sk_mock_redir_9999"));

      const phxCap = new PhoenixOtlpExporter({
        endpoint: oversizeSrv.baseUrl,
        allowLoopbackHttp: true,
        maxResponseBytes: 512,
      });
      await assert.rejects(() => phxCap.exportReport(miniReport), /maximum size cap/i);
    } finally {
      await redirectSrv.close();
      await oversizeSrv.close();
    }
  });
});

describe("CLI Subprocess Tests (src/cli.mjs)", () => {
  it("runs --offline --json and enforces --fail-below exit codes", () => {
    const passRun = spawnSync(
      process.execPath,
      [CLI_PATH, "--offline", "--json", "--as-of", "2025-07-01", "--fail-below", "0.50"],
      { encoding: "utf8" }
    );
    assert.equal(passRun.status, 0, passRun.stderr);
    const parsed = JSON.parse(passRun.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.summary.total_cases, 6);
    assert.equal(parsed.summary.threshold_passed, true);

    const failGate = spawnSync(
      process.execPath,
      [CLI_PATH, "--offline", "--json", "--as-of", "2025-07-01", "--fail-below", "0.95"],
      { encoding: "utf8" }
    );
    assert.equal(failGate.status, 1, "Expected exit code 1 when overall_score < --fail-below");
    const failedParsed = JSON.parse(failGate.stdout);
    assert.equal(failedParsed.summary.threshold_passed, false);
  });

  it("exports to both loopback Langfuse and Arize Phoenix via --exporter both --allow-loopback", async () => {
    let lfHits = 0;
    let phxHits = 0;
    const lfSrv = await startLoopbackServer(async (req, res) => {
      await readRequestBody(req);
      lfHits += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    const phxSrv = await startLoopbackServer(async (req, res) => {
      await readRequestBody(req);
      phxHits += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });

    try {
      const cliResult = await spawnAsync(
        process.execPath,
        [
          CLI_PATH,
          "--offline",
          "--dataset",
          SAMPLE_DATASET_PATH,
          "--exporter",
          "both",
          "--allow-loopback",
          "--as-of",
          "2025-07-01",
          "--json",
        ],
        {
          env: {
            ...process.env,
            LANGFUSE_BASE_URL: lfSrv.baseUrl,
            LANGFUSE_PUBLIC_KEY: "pk-lf-cli-test",
            LANGFUSE_SECRET_KEY: "sk-lf-cli-secret-9999",
            PHOENIX_COLLECTOR_ENDPOINT: phxSrv.baseUrl,
            PHOENIX_API_KEY: "phx_cli_secret_8888",
            PHOENIX_PROJECT_NAME: "cli-test-project",
          },
        }
      );

      assert.equal(cliResult.status, 0, cliResult.stderr);
      assert.equal(lfHits, 1);
      assert.equal(phxHits, 1);
      const out = JSON.parse(cliResult.stdout);
      assert.equal(out.exports.length, 2);
      assert.ok(!cliResult.stdout.includes("sk-lf-cli-secret-9999"));
      assert.ok(!cliResult.stdout.includes("phx_cli_secret_8888"));
    } finally {
      await lfSrv.close();
      await phxSrv.close();
    }
  });

  it("rejects invalid CLI options with exit code 2 and redacts secrets on stderr", () => {
    const badExporter = spawnSync(
      process.execPath,
      [CLI_PATH, "--offline", "--exporter", "invalid-target"],
      {
        encoding: "utf8",
        env: { ...process.env, DOS_API_KEY: "dos_sk_mock_cli_secret_444" },
      }
    );
    assert.equal(badExporter.status, 2);
    assert.match(badExporter.stderr, /Invalid --exporter/);
    assert.ok(!badExporter.stderr.includes("dos_sk_mock_cli_secret_444"));
  });
});
