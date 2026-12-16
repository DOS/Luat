import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { runCli, type CliIo } from "../src/cli.js";
import {
  MAX_AUDIT_FILE_BYTES,
  auditCitationsText,
  extractCitationsFromText,
  type AuditCitationsReport,
} from "../src/index.js";

function createCaptureIo(
  env: Record<string, string | undefined> = {},
  extra?: Partial<CliIo>
) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    env,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    ...extra,
  };
  return { io, out, err };
}

async function withLoopbackServer(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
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

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function readBodyJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

async function runSubprocessWithStdin(
  args: string[],
  stdinText: string | null,
  env: Record<string, string | undefined>
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      env: { ...process.env, ...env },
      stdio: stdinText !== null ? ["pipe", "pipe", "pipe"] : ["ignore", "pipe", "pipe"],
    });
    assert.ok(child.stdout && child.stderr);
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    if (stdinText !== null && child.stdin) {
      child.stdin.write(stdinText);
      child.stdin.end();
    }
  });
}

describe("audit-citations extractor & CLI subcommand", () => {
  it("extracts Canonical URIs and Vietnamese legal citations with line numbers and deduplication", () => {
    const sampleDoc = [
      "# Hợp đồng dịch vụ tư vấn thuế",
      "1. Căn cứ Luật Quản lý thuế số 38/2019/QH14 và Bộ luật Lao động số 45/2019/QH14.",
      "2. Hóa đơn điện tử thực hiện theo Nghị định số 123/2020/NĐ-CP và Thông tư 78/2021/TT-BTC.",
      "3. Tham chiếu bổ sung Nghị định 123/2020/ND-CP và bare 123/2020/NĐ-CP.",
      "4. Áp dụng Thông tư liên tịch số 01/2016/TTLT-TANDTC-VKSNDTC-BTP.",
      "5. Theo Quyết định số 15/2020/QĐ-TTg, Quyết định 1389/QĐ-TCT, Nghị quyết 43/2022/QH15 và Nghị quyết số 02/2024/NQ-CP.",
      "6. Công văn số 1234/TCT-CS hướng dẫn thực hiện (lưu ý không khớp công văn 12/tháng 5).",
      "7. Theo Bộ luật Dân sự và Luật Thương mại số 36/2005/QH11.",
      "8. Tham chiếu URI: vn/nd/2020/123-nd-cp/art-10/cl-2 và vn/luat/2019/38-2019-qh14#dieu_15.",
      "9. Lặp lại vn/nd/2020/123-nd-cp/art-10/cl-2 ở dòng 9.",
      "10. Bỏ qua URI sai vn/unknown/2020/123-nd-cp, vn/nd/2020/123-nd-cp/cl-2/art-10, và https://luat.app/vn/nd/2020/123-nd-cp.",
    ].join("\n");

    const citations = extractCitationsFromText(sampleDoc);
    const byMatched = new Map(citations.map((c) => [c.matchedText, c]));

    assert.equal(citations.length, 13);

    const taxLaw = byMatched.get("Luật Quản lý thuế số 38/2019/QH14");
    assert.ok(taxLaw);
    assert.equal(taxLaw.docType, "luat");
    assert.equal(taxLaw.docNumber, "38/2019/QH14");
    assert.deepEqual(taxLaw.lines, [2]);

    const laborCode = byMatched.get("Bộ luật Lao động số 45/2019/QH14");
    assert.ok(laborCode);
    assert.equal(laborCode.docType, "bl");
    assert.equal(laborCode.docNumber, "45/2019/QH14");
    assert.deepEqual(laborCode.lines, [2]);

    const decree123 = byMatched.get("Nghị định số 123/2020/NĐ-CP");
    assert.ok(decree123);
    assert.equal(decree123.docType, "nd");
    assert.equal(decree123.docNumber, "123/2020/NĐ-CP");
    assert.deepEqual(decree123.lines, [3, 4]);
    assert.deepEqual(decree123.occurrences, [
      { matchedText: "Nghị định số 123/2020/NĐ-CP", line: 3 },
      { matchedText: "Nghị định 123/2020/ND-CP", line: 4 },
      { matchedText: "123/2020/NĐ-CP", line: 4 },
    ]);

    const tt78 = byMatched.get("Thông tư 78/2021/TT-BTC");
    assert.ok(tt78);
    assert.equal(tt78.docType, "tt");
    assert.equal(tt78.docNumber, "78/2021/TT-BTC");

    const ttlt = byMatched.get("Thông tư liên tịch số 01/2016/TTLT-TANDTC-VKSNDTC-BTP");
    assert.ok(ttlt);
    assert.equal(ttlt.docType, "ttlt");
    assert.equal(ttlt.docNumber, "01/2016/TTLT-TANDTC-VKSNDTC-BTP");

    const qd15 = byMatched.get("Quyết định số 15/2020/QĐ-TTg");
    assert.ok(qd15);
    assert.equal(qd15.docType, "qd");

    const qd1389 = byMatched.get("Quyết định 1389/QĐ-TCT");
    assert.ok(qd1389);
    assert.equal(qd1389.docType, "qd");
    assert.equal(qd1389.docNumber, "1389/QĐ-TCT");

    const nq43 = byMatched.get("Nghị quyết 43/2022/QH15");
    assert.ok(nq43);
    assert.equal(nq43.docType, "nq");
    assert.equal(nq43.docNumber, "43/2022/QH15");

    const nq02 = byMatched.get("Nghị quyết số 02/2024/NQ-CP");
    assert.ok(nq02);
    assert.equal(nq02.docType, "nq");

    const cv1234 = byMatched.get("Công văn số 1234/TCT-CS");
    assert.ok(cv1234);
    assert.equal(cv1234.docType, "cv");
    assert.equal(cv1234.docNumber, "1234/TCT-CS");

    const commercialLaw = byMatched.get("Luật Thương mại số 36/2005/QH11");
    assert.ok(commercialLaw);
    assert.equal(commercialLaw.docType, "luat");
    assert.equal(commercialLaw.docNumber, "36/2005/QH11");

    const uriArt = byMatched.get("vn/nd/2020/123-nd-cp/art-10/cl-2");
    assert.ok(uriArt);
    assert.equal(uriArt.kind, "canonical_uri");
    assert.equal(uriArt.canonicalUri, "vn/nd/2020/123-nd-cp/art-10/cl-2");
    assert.deepEqual(uriArt.lines, [9, 10]);

    const uriFrag = byMatched.get("vn/luat/2019/38-2019-qh14#dieu_15");
    assert.ok(uriFrag);
    assert.equal(uriFrag.kind, "canonical_uri");
    assert.equal(uriFrag.canonicalUri, "vn/luat/2019/38-2019-qh14/art-15");
    assert.equal(uriFrag.fragment, "dieu_15");
    assert.equal(uriFrag.article, "Điều 15");
    assert.deepEqual(uriFrag.lines, [9]);

    // Multi-segment fragment resolves cleanly and dense inputs run in linear time
    const multiFrag = extractCitationsFromText(
      "Xem vn/nd/2020/123-nd-cp#dieu_10_khoan_2 và vn/nd/2020/123-nd-cp/art-10#khoan_2."
    );
    assert.equal(multiFrag.length, 1);
    assert.equal(multiFrag[0]!.canonicalUri, "vn/nd/2020/123-nd-cp/art-10/cl-2");
    assert.deepEqual(multiFrag[0]!.occurrences.length, 2);

    const denseInput = Array.from(
      { length: 5000 },
      (_, idx) => `Dòng ${idx + 1}: vn/nd/2020/123-nd-cp và Nghị định số 123/2020/NĐ-CP.`
    ).join("\n");
    const t0 = performance.now();
    const denseRes = extractCitationsFromText(denseInput);
    const elapsedMs = performance.now() - t0;
    assert.equal(denseRes.length, 2);
    assert.equal(denseRes[0]!.occurrences.length, 5000);
    assert.equal(denseRes[1]!.occurrences.length, 5000);
    assert.ok(elapsedMs < 2000, `Dense extraction took too long: ${elapsedMs}ms`);
  });

  it("supports --help, --offline, and --extract-only on files and stdin without network calls", async () => {
    const topHelp = createCaptureIo();
    assert.equal(await runCli(["--help"], topHelp.io), 0);
    assert.ok(topHelp.out.join("\n").includes("dos-law-check audit-citations"));

    const subHelp = createCaptureIo();
    assert.equal(await runCli(["audit-citations", "--help"], subHelp.io), 0);
    const subHelpText = subHelp.out.join("\n");
    assert.ok(subHelpText.includes("--offline"));
    assert.ok(subHelpText.includes("--extract-only"));
    assert.ok(subHelpText.includes("--fail-on-invalid"));

    const dir = mkdtempSync(join(tmpdir(), "dos-law-audit-offline-"));
    try {
      const docPath = join(dir, "contract.md");
      writeFileSync(
        docPath,
        [
          "Theo Nghị định số 123/2020/NĐ-CP và Thông tư 78/2021/TT-BTC.",
          "Lặp lại Nghị định 123/2020/NĐ-CP.",
          "URI: vn/luat/2019/38-2019-qh14#dieu_10",
        ].join("\n"),
        "utf8"
      );

      const forbidFetch: typeof globalThis.fetch = async () => {
        throw new Error("Offline mode must never make network calls");
      };

      const offlineHuman = createCaptureIo({}, { fetch: forbidFetch });
      const code1 = await runCli(
        ["audit-citations", docPath, "--offline"],
        offlineHuman.io
      );
      assert.equal(code1, 0);
      assert.equal(offlineHuman.err.length, 0);
      const text = offlineHuman.out.join("\n");
      assert.ok(text.includes("Citation Audit (offline)"));
      assert.ok(text.includes("[EXTRACTED] Nghị định số 123/2020/NĐ-CP | lines: 1, 2"));
      assert.ok(text.includes("3 unique citation(s) extracted across 4 occurrence(s)"));

      // --extract-only via stdin '-' with --json
      const stdinCap = createCaptureIo(
        {},
        {
          fetch: forbidFetch,
          stdin: Readable.from(["Căn cứ Luật số 59/2020/QH14.\n"]),
        }
      );
      const code2 = await runCli(
        ["audit-citations", "-", "--extract-only", "--json"],
        stdinCap.io
      );
      assert.equal(code2, 0);
      const report = JSON.parse(stdinCap.out[0]!) as AuditCitationsReport;
      assert.equal(report.mode, "offline");
      assert.equal(report.source, "<stdin>");
      assert.equal(report.uniqueCitations, 1);
      assert.equal(report.citations[0]!.status, "EXTRACTED");
      assert.equal(report.citations[0]!.docNumber, "59/2020/QH14");

      // Empty file succeeds cleanly
      const emptyPath = join(dir, "empty.txt");
      writeFileSync(emptyPath, "Không có trích dẫn văn bản pháp luật nào.\n", "utf8");
      const emptyCap = createCaptureIo({}, { fetch: forbidFetch });
      assert.equal(
        await runCli(["audit-citations", emptyPath, "--offline"], emptyCap.io),
        0
      );
      assert.ok(emptyCap.out.join("\n").includes("No Vietnamese legal citations found."));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("verifies citations against loopback server (VALID, AMENDED, EXPIRED, UNRESOLVED), handles --fail-on-invalid, and redacts secrets", async () => {
    const apiKey = "dos_sk_test_audit_live_01";
    const verifyCalls: Array<Record<string, unknown>> = [];
    const effCalls: Array<Record<string, unknown>> = [];

    await withLoopbackServer(
      async (req, res) => {
        const auth = req.headers["authorization"];
        if (auth !== `Bearer ${apiKey}`) {
          res.writeHead(401, {
            "content-type": "application/json",
            "x-request-id": `req-auth-${apiKey}`,
          });
          res.end(
            JSON.stringify({
              error: {
                type: "permission_error",
                code: "UNAUTHORIZED",
                message: `Bad token Bearer ${apiKey} (${apiKey})`,
              },
            })
          );
          return;
        }

        const body = await readBodyJson(req);
        if (req.url === "/effectiveness") {
          effCalls.push(body);
          const uri = String(body["doc_uri_or_node_uri"] ?? "");
          const asOf = String(body["as_of_date"] ?? "2026-12-16");

          if (uri === "vn/nd/2020/123-nd-cp/art-10") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                uri,
                as_of_date: asOf,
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
                as_of_date: asOf,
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
                warnings: [`Replaced by 78/2021/TT-BTC (token ${apiKey})`],
              })
            );
            return;
          }
          if (uri === "vn/nd/2018/119-nd-cp") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                uri,
                as_of_date: asOf,
                effectiveness_status: "amended",
                valid_range: ["2018-11-01", "2022-07-01"],
                modifying_edges: [
                  {
                    edge_id: "01950000-0000-7000-8000-000000000002",
                    relation_type: "replaces",
                    source_node_uri: "vn/nd/2020/123-nd-cp",
                    effective_from: "2022-07-01",
                  },
                ],
                warnings: ["Amended and replaced by 123/2020/NĐ-CP"],
              })
            );
            return;
          }

          res.writeHead(404, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              error: { code: "NOT_FOUND", message: `Unknown URI ${uri}` },
            })
          );
          return;
        }

        if (req.url === "/citations/verify") {
          verifyCalls.push(body);
          const citedDoc = String(body["cited_doc_number"] ?? "");
          const asOf = String(body["as_of_date"] ?? "2026-12-16");

          if (citedDoc === "38/2019/QH14") {
            // Returns amended (not replaced) with effectiveness_at_date already included
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: true,
                evidence_pack: {
                  query_as_of_date: asOf,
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
                      related_modifications: [
                        {
                          relation_type: "amended_by",
                          target_doc: "56/2024/QH15",
                          target_uri: "vn/luat/2024/56-2024-qh15",
                          effective_from: "2025-01-01",
                        },
                      ],
                    },
                  ],
                  wiki_context: [],
                  warnings: [],
                },
              })
            );
            return;
          }

          if (citedDoc === "39/2014/TT-BTC") {
            // Resolved to URI with effective_on_date: null and no effectiveness_at_date -> triggers /effectiveness!
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: null,
                evidence_pack: {
                  query_as_of_date: asOf,
                  answer_mode: "knowledge",
                  confidence: "medium",
                  evidence: [
                    {
                      node_uri: "vn/tt/2014/39-2014-tt-btc",
                      version_id: "01950000-0000-7000-8000-000000000039",
                      doc_number: "39/2014/TT-BTC",
                      quality_tier: "gold",
                      valid_range: ["2014-06-01", "2022-07-01"],
                      excerpt: "Thông tư 39/2014/TT-BTC",
                      official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=34000",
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

          if (citedDoc === "119/2018/NĐ-CP") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: null,
                evidence_pack: {
                  query_as_of_date: asOf,
                  answer_mode: "knowledge",
                  confidence: "medium",
                  evidence: [
                    {
                      node_uri: "vn/nd/2018/119-nd-cp",
                      version_id: "01950000-0000-7000-8000-000000000119",
                      doc_number: "119/2018/ND-CP",
                      quality_tier: "gold",
                      valid_range: ["2018-11-01", "2022-07-01"],
                      excerpt: "Nghị định 119/2018/NĐ-CP",
                      official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=131000",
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
                query_as_of_date: asOf,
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

        res.writeHead(404);
        res.end();
      },
      async (baseUrl) => {
        const dir = mkdtempSync(join(tmpdir(), "dos-law-audit-live-"));
        try {
          // 1. Valid + non-replaced AMENDED passes --fail-on-invalid (exit 0)
          const validPath = join(dir, "valid.md");
          writeFileSync(
            validPath,
            [
              "Áp dụng vn/nd/2020/123-nd-cp/art-10.",
              "Kê khai theo Luật Quản lý thuế số 38/2019/QH14.",
            ].join("\n"),
            "utf8"
          );

          const okCap = createCaptureIo({ DOS_API_KEY: apiKey });
          const okCode = await runCli(
            [
              "audit-citations",
              validPath,
              "--as-of",
              "2026-12-16",
              "--base-url",
              baseUrl,
              "--fail-on-invalid",
            ],
            okCap.io
          );
          assert.equal(okCode, 0);
          const okText = okCap.out.join("\n");
          assert.ok(okText.includes("[VALID] vn/nd/2020/123-nd-cp/art-10"));
          assert.ok(okText.includes("[AMENDED] Luật Quản lý thuế số 38/2019/QH14"));
          assert.ok(okText.includes("1 valid, 1 amended, 0 expired, 0 unresolved"));
          assert.equal(okText.includes(apiKey), false);
          // Canonical URI called /effectiveness directly; 38/2019/QH14 already returned effectiveness
          assert.deepEqual(
            effCalls.map((c) => c["doc_uri_or_node_uri"]),
            ["vn/nd/2020/123-nd-cp/art-10"]
          );
          assert.deepEqual(
            verifyCalls.map((c) => c["cited_doc_number"]),
            ["38/2019/QH14"]
          );

          // 2. Mixed doc with EXPIRED, amended-replaced, and UNRESOLVED -> --json + --fail-on-invalid exits 1 with full JSON & redacts leaked secret
          const mixedPath = join(dir, "mixed.md");
          writeFileSync(
            mixedPath,
            [
              "1. vn/nd/2020/123-nd-cp/art-10",
              "2. Thông tư số 39/2014/TT-BTC",
              "3. Nghị định số 119/2018/NĐ-CP",
              "4. Quyết định số 999/2099/QĐ-BTC",
            ].join("\n"),
            "utf8"
          );

          const failCap = createCaptureIo({});
          const failCode = await runCli(
            [
              "audit-citations",
              mixedPath,
              "--as-of",
              "2026-12-16",
              "--base-url",
              baseUrl,
              "--api-key",
              apiKey,
              "--json",
              "--fail-on-invalid",
            ],
            failCap.io
          );
          assert.equal(failCode, 1);
          assert.equal(failCap.err.length, 0);
          const failJsonText = failCap.out.join("\n");
          assert.equal(failJsonText.includes(apiKey), false);
          assert.ok(failJsonText.includes("[REDACTED]"));

          const parsedReport = JSON.parse(failJsonText) as AuditCitationsReport;
          assert.equal(parsedReport.ok, false);
          assert.equal(parsedReport.mode, "live");
          assert.equal(parsedReport.asOfDate, "2026-12-16");
          assert.deepEqual(parsedReport.summary, {
            valid: 1,
            amended: 1,
            expired: 1,
            notYetEffective: 0,
            unresolved: 1,
            invalid: 3,
          });
          assert.equal(parsedReport.citations[0]!.status, "VALID");
          assert.equal(parsedReport.citations[1]!.status, "EXPIRED");
          assert.equal(parsedReport.citations[1]!.repealed, true);
          assert.equal(parsedReport.citations[2]!.status, "AMENDED");
          assert.equal(parsedReport.citations[2]!.replaced, true);
          assert.equal(parsedReport.citations[2]!.invalid, true);
          assert.equal(parsedReport.citations[3]!.status, "UNRESOLVED");

          // Without --fail-on-invalid, report still succeeds with exit 0
          const softCap = createCaptureIo({ CUSTOM_KEY: apiKey });
          const softCode = await runCli(
            [
              "audit-citations",
              mixedPath,
              "--base-url",
              baseUrl,
              "--api-key-env",
              "CUSTOM_KEY",
            ],
            softCap.io
          );
          assert.equal(softCode, 0);
          assert.ok(softCap.out.join("\n").includes("[EXPIRED] Thông tư số 39/2014/TT-BTC"));
          assert.ok(softCap.out.join("\n").includes("[UNRESOLVED] Quyết định số 999/2099/QĐ-BTC"));

          // 3. 401 auth error fails cleanly with redacted secret
          const badSecret = "dos_sk_wrong_audit_99";
          const authErrCap = createCaptureIo({});
          const authErrCode = await runCli(
            [
              "audit-citations",
              validPath,
              "--base-url",
              baseUrl,
              "--api-key",
              badSecret,
            ],
            authErrCap.io
          );
          assert.equal(authErrCode, 1);
          assert.equal(authErrCap.out.length, 0);
          const authErrText = authErrCap.err.join("\n");
          assert.ok(authErrText.includes("HTTP 401"));
          assert.equal(authErrText.includes(badSecret), false);
          assert.equal(authErrText.includes(apiKey), false);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }
    );
  });

  it("enforces HTTPS/loopback guard, argument validation, and 2 MiB size bounds", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dos-law-audit-guard-"));
    try {
      const samplePath = join(dir, "sample.txt");
      writeFileSync(samplePath, "Nghị định số 123/2020/NĐ-CP\n", "utf8");

      const bigPath = join(dir, "huge.txt");
      writeFileSync(bigPath, Buffer.alloc(MAX_AUDIT_FILE_BYTES + 1, "a"));

      const badUtf8Path = join(dir, "binary.bin");
      writeFileSync(badUtf8Path, Buffer.from([0xff, 0xfe, 0x00, 0x80]));

      const apiKey = "dos_sk_guard_test_01";
      const invalidCases: Array<{
        args: string[];
        expectedErr: RegExp;
        env?: Record<string, string | undefined>;
        stdin?: Readable;
      }> = [
        {
          args: ["audit-citations"],
          expectedErr: /requires a <file> path/,
        },
        {
          args: ["audit-citations", samplePath, "extra.txt"],
          expectedErr: /unexpected argument/,
        },
        {
          args: ["audit-citations", samplePath, "--unknown", "1"],
          expectedErr: /unknown option --unknown/,
        },
        {
          args: ["audit-citations", samplePath, "-x"],
          expectedErr: /unknown option -x/,
        },
        {
          args: ["audit-citations", samplePath, "--offline=nope"],
          expectedErr: /--offline does not accept a value/,
        },
        {
          args: ["audit-citations", samplePath, "--as-of", "2026-02-29", "--offline"],
          expectedErr: /--as-of must be a valid YYYY-MM-DD/,
        },
        {
          args: ["audit-citations", samplePath, "--base-url", "http://example.com/v1/law"],
          expectedErr: /https:\/\/ or local loopback/,
        },
        {
          args: ["audit-citations", samplePath, "--base-url", "ftp://api.dos.ai/v1/law"],
          expectedErr: /https:\/\/ or local loopback/,
        },
        {
          args: ["audit-citations", samplePath, "--api-key", ""],
          expectedErr: /--api-key requires a non-empty/,
        },
        {
          args: ["audit-citations", samplePath, "--api-key-env", ""],
          expectedErr: /--api-key-env requires a non-empty/,
        },
        {
          args: ["audit-citations", samplePath],
          env: {},
          expectedErr: /API key is required/,
        },
        {
          args: ["audit-citations", join(dir, "missing.md"), "--offline"],
          expectedErr: /unable to access file/,
        },
        {
          args: ["audit-citations", dir, "--offline"],
          expectedErr: /is a directory/,
        },
        {
          args: ["audit-citations", bigPath, "--offline"],
          expectedErr: /exceeds maximum allowed size of 2 MiB/,
        },
        {
          args: ["audit-citations", badUtf8Path, "--offline"],
          expectedErr: /not valid UTF-8/,
        },
        {
          args: ["audit-citations", "-", "--offline"],
          stdin: Readable.from([Buffer.alloc(MAX_AUDIT_FILE_BYTES + 10, "a")]),
          expectedErr: /stdin exceeds maximum allowed size of 2 MiB/,
        },
      ];

      for (const tc of invalidCases) {
        const cap = createCaptureIo(tc.env ?? { DOS_API_KEY: apiKey }, {
          ...(tc.stdin ? { stdin: tc.stdin } : {}),
        });
        const code = await runCli(tc.args, cap.io);
        assert.equal(code, 1, `Expected exit 1 for ${JSON.stringify(tc.args)}`);
        const errText = cap.err.join("\n");
        assert.match(errText, tc.expectedErr);
        assert.equal(errText.includes(apiKey), false);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("handles 404 from checkEffectiveness as UNRESOLVED and runs subprocess CLI via stdin", async () => {
    const cliPath = fileURLToPath(new URL("../src/cli.js", import.meta.url));
    const apiKey = "dos_sk_subproc_audit_01";

    await withLoopbackServer(
      async (req, res) => {
        assert.equal(req.url, "/effectiveness");
        res.writeHead(404, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            error: { code: "NOT_FOUND", message: "Document URI not found" },
          })
        );
      },
      async (baseUrl) => {
        const report = await auditCitationsText("Xem vn/nd/2020/999-nd-cp.", {
          source: "inline",
          asOfDate: "2026-12-16",
          client: {
            checkEffectiveness: async (params) => {
              const resp = await fetch(`${baseUrl}/effectiveness`, {
                method: "POST",
                headers: {
                  "content-type": "application/json",
                  authorization: `Bearer ${apiKey}`,
                },
                body: JSON.stringify(params),
              });
              const data = (await resp.json()) as Record<string, unknown>;
              if (!resp.ok) {
                const { DosLawApiError } = await import("../src/client.js");
                const errObj = data["error"] as { code?: string; message?: string };
                throw new DosLawApiError(
                  errObj.message ?? "Not found",
                  resp.status,
                  data,
                  errObj.code
                );
              }
              return data as never;
            },
            verifyCitation: async () => {
              throw new Error("Should not call verifyCitation for Canonical URI");
            },
          },
        });
        assert.equal(report.citations[0]!.status, "UNRESOLVED");
        assert.equal(report.summary.invalid, 1);

        // Future replacement edge (effective_from > asOfDate) must NOT mark invalid
        const futureReport = await auditCitationsText("Xem vn/nd/2020/123-nd-cp.", {
          source: "inline-future",
          asOfDate: "2026-01-01",
          client: {
            checkEffectiveness: async () => ({
              uri: "vn/nd/2020/123-nd-cp",
              as_of_date: "2026-01-01",
              effectiveness_status: "amended",
              valid_range: ["2022-07-01", "2027-01-01"],
              modifying_edges: [
                {
                  edge_id: "01950000-0000-7000-8000-000000000003",
                  relation_type: "replaces",
                  source_node_uri: "vn/nd/2026/254-nd-cp",
                  effective_from: "2027-01-01",
                },
              ],
              warnings: ["Upcoming replacement on 2027-01-01"],
            }),
            verifyCitation: async () => {
              throw new Error("Should not call verifyCitation for Canonical URI");
            },
          },
        });
        assert.equal(futureReport.citations[0]!.status, "AMENDED");
        assert.equal(futureReport.citations[0]!.invalid, false);
        assert.equal(futureReport.citations[0]!.replaced, undefined);

        // not_yet_effective maps to NOT_YET_EFFECTIVE and marks invalid
        const futureLawReport = await auditCitationsText("Xem vn/luat/2027/01-2027-qh16.", {
          source: "inline-not-yet",
          asOfDate: "2026-12-16",
          client: {
            checkEffectiveness: async () => ({
              uri: "vn/luat/2027/01-2027-qh16",
              as_of_date: "2026-12-16",
              effectiveness_status: "not_yet_effective",
              valid_range: ["2027-07-01", null],
              modifying_edges: [],
              warnings: [],
            }),
            verifyCitation: async () => {
              throw new Error("Should not call verifyCitation");
            },
          },
        });
        assert.equal(futureLawReport.citations[0]!.status, "NOT_YET_EFFECTIVE");
        assert.equal(futureLawReport.citations[0]!.invalid, true);

        // Outgoing `repeals` in related_modifications (this law repealed an older one)
        // must keep an effective law VALID, while `#dieu_10` queries the resolved article node URI.
        const effCheckedUris: string[] = [];
        const directionReport = await auditCitationsText(
          "Tuân thủ Nghị định số 123/2020/NĐ-CP và vn/nd/2020/123-nd-cp#dieu_10.",
          {
            source: "inline-direction",
            asOfDate: "2026-12-16",
            client: {
              verifyCitation: async () => ({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: true,
                evidence_pack: {
                  query_as_of_date: "2026-12-16",
                  answer_mode: "knowledge",
                  confidence: "high",
                  evidence: [
                    {
                      node_uri: "vn/nd/2020/123-nd-cp",
                      version_id: "01950000-0000-7000-8000-000000000123",
                      doc_number: "123/2020/ND-CP",
                      quality_tier: "gold",
                      effectiveness_at_date: "effective",
                      valid_range: ["2022-07-01", null],
                      excerpt: "Nghị định 123/2020/NĐ-CP",
                      official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                      related_modifications: [
                        {
                          relation_type: "repeals",
                          target_doc: "51/2010/NĐ-CP",
                          target_uri: "vn/nd/2010/51-nd-cp",
                          effective_from: "2022-07-01",
                        },
                      ],
                    },
                  ],
                  wiki_context: [],
                  warnings: [],
                },
              }),
              checkEffectiveness: async (params) => {
                effCheckedUris.push(params.doc_uri_or_node_uri);
                return {
                  uri: params.doc_uri_or_node_uri,
                  as_of_date: "2026-12-16",
                  effectiveness_status: "expired",
                  valid_range: ["2022-07-01", "2025-06-01"],
                  modifying_edges: [
                    {
                      edge_id: "01950000-0000-7000-8000-000000000070",
                      relation_type: "repeals",
                      source_node_uri: "vn/nd/2025/70-nd-cp",
                      effective_from: "2025-06-01",
                    },
                  ],
                  warnings: [],
                };
              },
            },
          }
        );
        assert.equal(directionReport.citations[0]!.status, "VALID");
        assert.equal(directionReport.citations[0]!.invalid, false);
        assert.deepEqual(effCheckedUris, ["vn/nd/2020/123-nd-cp/art-10"]);
        assert.equal(directionReport.citations[1]!.status, "EXPIRED");
        assert.equal(directionReport.citations[1]!.invalid, true);

        const proc = await runSubprocessWithStdin(
          [cliPath, "audit-citations", "-", "--offline", "--json"],
          "Căn cứ Nghị định số 123/2020/NĐ-CP và vn/nd/2020/123-nd-cp.\n",
          {}
        );
        assert.equal(proc.status, 0, proc.stderr);
        const out = JSON.parse(proc.stdout) as AuditCitationsReport;
        assert.equal(out.source, "<stdin>");
        assert.equal(out.uniqueCitations, 2);
      }
    );
  });
});
