import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  escapeAnnotationData,
  escapeAnnotationProperty,
  formatAnnotation,
  isAllowedEndpointUrl,
  isConsolidatedLegalDocRef,
  isValidDvcqgSourceUrl,
  isValidIsoDate,
  isValidProcedureCodeOrSlug,
  parseActionInputs,
  parseCanonicalUri,
  parseDocUrisInput,
  parseProcedureCodesInput,
  redactSecrets,
  renderStepSummary,
  runAction,
  separateOperativeFromConsolidated,
  validateCaseLawPrecedent,
  validateProcedureDetail,
  writeGithubOutputs,
} from "./run-action.mjs";

const ACTION_DIR = dirname(fileURLToPath(import.meta.url));
const RUN_ACTION_PATH = join(ACTION_DIR, "run-action.mjs");

function parseGithubOutputs(raw) {
  const result = {};
  const lines = raw.split("\n");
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

function runSubprocess(extraEnv) {
  const dir = mkdtempSync(join(tmpdir(), "legal-watch-test-"));
  const outputFile = join(dir, "github_output.txt");
  const summaryFile = join(dir, "github_summary.md");
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [RUN_ACTION_PATH], {
      env: {
        PATH: process.env.PATH,
        GITHUB_OUTPUT: outputFile,
        GITHUB_STEP_SUMMARY: summaryFile,
        ...extraEnv,
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", (err) => {
      rmSync(dir, { recursive: true, force: true });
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
      rmSync(dir, { recursive: true, force: true });
      resolve({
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

describe("actions/legal-watch-digest helpers & security guards", () => {
  it("validates Canonical ELI/AKN URIs and rejects malformed or out-of-order segments", () => {
    const doc = parseCanonicalUri("vn/nd/2020/123-nd-cp");
    assert.equal(doc.error, undefined);
    assert.equal(doc.isDocumentUri, true);
    assert.equal(doc.docUri, "vn/nd/2020/123-nd-cp");

    const node = parseCanonicalUri("vn/bl/2015/91-2015-qh13/art-10/cl-2");
    assert.equal(node.error, undefined);
    assert.equal(node.isDocumentUri, false);
    assert.equal(node.docUri, "vn/bl/2015/91-2015-qh13");

    assert.ok(parseCanonicalUri("vn/unknown/2020/123-nd-cp").error);
    assert.ok(parseCanonicalUri("vn/nd/1899/123-nd-cp").error);
    assert.ok(parseCanonicalUri("vn/nd/2020/123-nd-cp/cl-2/art-10").error);
    assert.ok(parseCanonicalUri("vn/nd/2020/123-nd-cp#frag").error);
    assert.ok(parseCanonicalUri("vn/nd/2020/123-nd-cp?foo=bar").error);
  });

  it("deduplicates doc-uris and validates ISO-8601 dates", () => {
    const list = parseDocUrisInput(
      "vn/nd/2020/123-nd-cp,\nvn/bl/2015/91-2015-qh13\nvn/nd/2020/123-nd-cp"
    );
    assert.equal(list.length, 2);
    assert.equal(isValidIsoDate("2026-12-20"), true);
    assert.equal(isValidIsoDate("2026-02-30"), false);
    assert.equal(isValidIsoDate("2026/12/20"), false);
  });

  it("enforces strict SSRF allowlist and blocks private/metadata IPs, credentials, and query/hash", () => {
    assert.equal(isAllowedEndpointUrl("https://api.dos.ai/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://127.0.0.1:8787/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://localhost:3000/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://[::1]:8787/v1/law"), true);

    for (const bad of [
      "http://api.dos.ai/v1/law",
      "http://169.254.169.254/latest",
      "https://169.254.169.254/v1",
      "https://10.0.0.1/v1",
      "https://172.16.0.1/v1",
      "https://192.168.1.1/v1",
      "https://metadata.google.internal/v1",
      "https://metadata.google.internal./v1",
      "https://[fd00:ec2::254]/v1",
      "https://[::ffff:169.254.169.254]/v1",
      "https://user:pass@api.dos.ai/v1/law",
      "https://api.dos.ai/v1/law?foo=1",
      "https://api.dos.ai/v1/law#frag",
      "file:///etc/passwd",
    ]) {
      assert.equal(isAllowedEndpointUrl(bad), false, `Expected SSRF rejection for ${bad}`);
    }
  });

  it("redacts secrets and escapes workflow annotations safely", () => {
    const raw = "Bearer tok_abc123 dos_sk_secret999 whsec_xyz customSecretVal";
    const redacted = redactSecrets(raw, ["customSecretVal"]);
    assert.ok(!redacted.includes("tok_abc123"));
    assert.ok(!redacted.includes("secret999"));
    assert.ok(!redacted.includes("whsec_xyz"));
    assert.ok(!redacted.includes("customSecretVal"));

    assert.equal(escapeAnnotationProperty("a:b,c\n%d"), "a%3Ab%2Cc%0A%25d");
    assert.equal(escapeAnnotationData("line1\nline2%"), "line1%0Aline2%25");
    assert.equal(
      formatAnnotation("warning", "msg\n2", { title: "A:B,C", ignored: "x" }),
      "::warning title=A%3AB%2CC::msg%0A2"
    );
  });

  it("strictly separates operative amending acts from VBHN consolidated references", () => {
    assert.equal(isConsolidatedLegalDocRef("vn/vbhn/2025/01-vbhn-btc", null), true);
    assert.equal(isConsolidatedLegalDocRef(null, "01/VBHN-BTC"), true);
    assert.equal(isConsolidatedLegalDocRef("vn/nd/2025/70-nd-cp", "70/2025/NĐ-CP"), false);

    const { operativeActs, consolidatedRefs } = separateOperativeFromConsolidated({
      operative_amending_acts: [
        { doc_uri: "vn/nd/2025/70-nd-cp", doc_number: "70/2025/NĐ-CP", effective_date: "2025-06-01" },
        { doc_uri: "vn/vbhn/2025/01-vbhn-btc", doc_number: "01/VBHN-BTC", effective_date: "2025-06-15" },
      ],
      consolidated_source_doc_uri: "vn/vbhn/2025/01-vbhn-btc",
      consolidated_source_doc_number: "01/VBHN-BTC",
      consolidated_source_effective_date: "2025-06-15",
    });
    assert.equal(operativeActs.length, 1);
    assert.equal(operativeActs[0].doc_uri, "vn/nd/2025/70-nd-cp");
    assert.equal(consolidatedRefs.length, 1);
    assert.equal(consolidatedRefs[0].non_operative_reference, true);
  });

  it("validates official Supreme Court Precedent URLs and statuses", () => {
    const valid = validateCaseLawPrecedent({
      slug: "an-le-so-01-2016-al",
      precedent_number: "01/2016/AL",
      title: "Án lệ số 01/2016/AL",
      status: "active",
      domain_slug: "dan-su",
      effective_date: "2016-06-01",
      source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND0001",
    });
    assert.equal(valid.status, "active");

    assert.throws(() =>
      validateCaseLawPrecedent({
        status: "active",
        source_url: "https://evil.example/al",
      })
    );
    assert.throws(() =>
      validateCaseLawPrecedent({
        status: "unknown_status",
        source_url: "https://anle.toaan.gov.vn/al",
      })
    );
  });

  it("fails closed when require-live is true without api-key", () => {
    assert.throws(
      () =>
        parseActionInputs({
          INPUT_DOC_URIS: "vn/nd/2020/123-nd-cp",
          INPUT_REQUIRE_LIVE: "true",
        }),
      /require-live/
    );
  });

  it("writes multiline report-json safely with a random delimiter and renders clean Markdown", () => {
    const dir = mkdtempSync(join(tmpdir(), "legal-watch-out-"));
    try {
      const outPath = join(dir, "out.txt");
      const payload = JSON.stringify({ line: "a\nb", ok: true });
      writeGithubOutputs(outPath, {
        watched: 1,
        changed: 0,
        precedents: 0,
        reportJson: payload,
      });
      const parsed = parseGithubOutputs(readFileSync(outPath, "utf8"));
      assert.equal(parsed.watched, "1");
      assert.equal(parsed["report-json"], payload);

      const md = renderStepSummary({
        mode: "live",
        as_of_date: "2026-12-20",
        impact_window: { date_a: "2026-11-20", date_b: "2026-12-20" },
        watched: 1,
        changed: 1,
        precedents: 0,
        items: [
          {
            uri: "vn/nd/2020/123-nd-cp",
            effectiveness: {
              effectiveness_status: "amended",
              modifying_edges_count: 1,
              recent_modifying_edges_count: 1,
            },
            impact: {
              impact_level: "high",
              impact_basis: "mapped_obligations",
              operative_amending_acts: [{ doc_number: "70/2025/NĐ-CP" }],
              consolidated_reference_docs: [{ doc_number: "01/VBHN-BTC" }],
            },
            precedents: [],
          },
        ],
      });
      assert.ok(md.includes("high (`mapped_obligations`)"));
      assert.ok(!md.includes("\\`mapped_obligations\\`"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not flag historical amendments outside the 30-day window as changed when impact has no change", async () => {
    const res = await runAction({
      env: {
        INPUT_DOC_URIS: "vn/nd/2020/123-nd-cp",
        INPUT_AS_OF_DATE: "2026-12-20",
        INPUT_API_KEY: "dos_sk_mock_key_001",
        INPUT_INCLUDE_PRECEDENTS: "false",
      },
      stdout: () => {},
      stderr: () => {},
      fetchImpl: async (url) => {
        if (url.endsWith("/effectiveness")) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                uri: "vn/nd/2020/123-nd-cp",
                as_of_date: "2026-12-20",
                effectiveness_status: "amended",
                valid_range: ["2022-07-01", null],
                modifying_edges: [
                  {
                    edge_id: "01950000-0000-7000-8000-000000000010",
                    relation_type: "amends",
                    source_node_uri: "vn/nd/2025/70-nd-cp",
                    effective_from: "2025-06-01", // Historical (> 30 days ago)
                  },
                ],
                warnings: [],
              }),
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              target_uri: "vn/nd/2020/123-nd-cp",
              date_a: "2026-11-20",
              date_b: "2026-12-20",
              impact_level: "none",
              impact_basis: "no_change",
              added_obligations: [],
              modified_obligations: [],
              removed_obligations: [],
              affected_rule_codes: [],
              diff_summary: { changed: false, operative_amending_acts: [] },
              source_version_ids: [],
              human_review_required: true,
              warnings: [],
            }),
        };
      },
    });
    assert.equal(res.exitCode, 0);
    assert.equal(res.watched, 1);
    assert.equal(res.changed, 0);
  });

  it("strictly validates DVCQG procedure codes/slugs and enforces https://dichvucong.gov.vn/ URL allowlist", () => {
    assert.equal(isValidProcedureCodeOrSlug("1.002044"), true);
    assert.equal(isValidProcedureCodeOrSlug("2.002043.H26"), true);
    assert.equal(
      isValidProcedureCodeOrSlug("2-002043-dang-ky-thanh-lap-cong-ty-co-phan"),
      true
    );

    for (const bad of [
      "",
      "   ",
      "../etc/passwd",
      "1..002044",
      ".1.002044",
      "-1.002044",
      "1.002044/extra",
      "1.002044?as_of_date=2026-01-01",
      "1.002044#frag",
      "1.002044 with spaces",
      "1.002044\x00",
      "a".repeat(201),
    ]) {
      assert.equal(
        isValidProcedureCodeOrSlug(bad),
        false,
        `Expected procedure code rejection for ${JSON.stringify(bad)}`
      );
    }

    const deduped = parseProcedureCodesInput("1.002044,\n2.002043\n1.002044");
    assert.deepEqual(deduped, ["1.002044", "2.002043"]);
    assert.throws(() => parseProcedureCodesInput("1.002044, ../bad"), /Malformed DVCQG/);

    assert.throws(() => parseActionInputs({}), /At least one of 'doc-uris' or 'procedure-codes'/);

    // DVCQG source URL allowlist
    assert.equal(
      isValidDvcqgSourceUrl(
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044"
      ),
      true
    );
    assert.equal(
      isValidDvcqgSourceUrl("https://dichvucong.gov.vn:443/p/home/dvc-tthc.html"),
      true
    );
    for (const badUrl of [
      "",
      "http://dichvucong.gov.vn/p/home/dvc-tthc.html",
      "https://evil.dichvucong.gov.vn/p/home/dvc-tthc.html",
      "https://dichvucong.gov.vn.evil.com/p/home/dvc-tthc.html",
      "https://user:pass@dichvucong.gov.vn/p/home/dvc-tthc.html",
      "https://dichvucong.gov.vn:8443/p/home/dvc-tthc.html",
      "https://dichvucong.gov.vn/p/home/dvc tthc.html",
      "https://dichvucong.gov.vn/p/home/dvc\n.html",
    ]) {
      assert.equal(
        isValidDvcqgSourceUrl(badUrl),
        false,
        `Expected DVCQG URL rejection for ${JSON.stringify(badUrl)}`
      );
    }

    const validated = validateProcedureDetail(
      {
        procedure_code: "1.002044",
        slug: "1-002044-dang-ky-doanh-nghiep",
        name: "Đăng ký thành lập doanh nghiệp",
        source_url:
          "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
        has_drift_alert: true,
        legal_basis_count: 2,
        linked_legal_basis_count: 2,
        legal_bases: [
          {
            doc_number: "01/2021/NĐ-CP",
            title: "Nghị định về đăng ký doanh nghiệp",
            doc_uri: "vn/nd/2021/01-2021-nd-cp",
            effectiveness_status: "expired",
            is_partially_repealed: false,
            drift_alert: true,
            drift_severity: "expired",
            drift_message: "Replaced by Decree 168/2025/NĐ-CP",
          },
        ],
      },
      "1.002044",
      "2026-12-20"
    );
    assert.equal(validated.has_drift_alert, true);
    assert.equal(validated.drift_alerts_count, 1);
    assert.equal(validated.drifted_legal_bases[0].drift_severity, "expired");

    assert.throws(
      () =>
        validateProcedureDetail(
          {
            procedure_code: "1.002044",
            source_url: "https://spoofed.example.com/tthc",
            legal_bases: [],
          },
          "1.002044"
        ),
      /dichvucong\.gov\.vn/
    );
    assert.throws(
      () =>
        validateProcedureDetail(
          {
            procedure_code: "1.002044",
            source_url: "https://dichvucong.gov.vn/p/home/tthc.html",
            has_drift_alert: true,
            legal_bases: [{ drift_severity: "unknown_severity" }],
          },
          "1.002044"
        ),
      /drift_severity/
    );
    assert.throws(
      () =>
        validateProcedureDetail(
          {
            procedure_code: "1.002044",
            source_url: "https://dichvucong.gov.vn/p/home/tthc.html",
            has_drift_alert: false,
          },
          "1.002044"
        ),
      /legal_bases/
    );
    assert.throws(
      () =>
        validateProcedureDetail(
          {
            procedure_code: "1.002044",
            source_url: "https://dichvucong.gov.vn/p/home/tthc.html",
            legal_bases: [],
          },
          "1.002044"
        ),
      /has_drift_alert/
    );
  });

  it("rejects malformed procedure codes before issuing any HTTP requests", async () => {
    let fetchCalls = 0;
    const res = await runAction({
      env: {
        INPUT_PROCEDURE_CODES: "1.002044, ../traversal",
        INPUT_API_KEY: "dos_sk_mock_key_002",
      },
      stdout: () => {},
      stderr: () => {},
      fetchImpl: async () => {
        fetchCalls += 1;
        throw new Error("Should not call fetch");
      },
    });
    assert.equal(res.exitCode, 1);
    assert.equal(fetchCalls, 0);
  });
});

describe("actions/legal-watch-digest subprocess & loopback integration", () => {
  it("runs offline dry-run, live loopback watch, VBHN separation, per-URI error resilience, and secret redaction", async () => {
    const offlineRes = await runSubprocess({
      INPUT_DOC_URIS: "vn/nd/2020/123-nd-cp, vn/bl/2015/91-2015-qh13",
      INPUT_AS_OF_DATE: "2026-12-20",
    });
    assert.equal(offlineRes.status, 0);
    assert.equal(offlineRes.outputs.watched, "2");
    assert.equal(offlineRes.outputs.changed, "0");
    assert.equal(offlineRes.outputs.precedents, "0");

    const FAKE_SECRET = "dos_sk_subproc_secret_554433";
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        if (req.method === "POST" && req.url === "/v1/law/effectiveness") {
          const parsed = JSON.parse(body);
          if (parsed.doc_uri_or_node_uri === "vn/luat/2020/59-2020-qh14") {
            res.writeHead(404, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: `Not found leaking ${FAKE_SECRET}` }));
            return;
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              uri: parsed.doc_uri_or_node_uri,
              as_of_date: parsed.as_of_date,
              effectiveness_status: "amended",
              valid_range: ["2022-07-01", null],
              modifying_edges: [
                {
                  edge_id: "01950000-0000-7000-8000-000000000099",
                  relation_type: "amends",
                  source_node_uri: "vn/nd/2026/99-nd-cp",
                  effective_from: "2026-12-10",
                },
              ],
              warnings: [],
            })
          );
          return;
        }
        if (req.method === "POST" && req.url === "/v1/law/compliance/impact") {
          const parsed = JSON.parse(body);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              target_uri: parsed.doc_uri ?? parsed.node_uri,
              date_a: parsed.date_a,
              date_b: parsed.date_b,
              impact_level: "high",
              impact_basis: "mapped_obligations",
              added_obligations: [{ rule_code: "R1" }],
              modified_obligations: [],
              removed_obligations: [],
              affected_rule_codes: ["R1"],
              diff_summary: {
                changed: true,
                operative_amending_acts: [
                  { doc_uri: "vn/nd/2026/99-nd-cp", doc_number: "99/2026/NĐ-CP" },
                ],
                consolidated_source_doc_uri: "vn/vbhn/2026/02-vbhn-btc",
                consolidated_source_doc_number: "02/VBHN-BTC",
              },
              source_version_ids: [],
              human_review_required: true,
              warnings: [],
            })
          );
          return;
        }
        if (req.method === "GET" && req.url.startsWith("/v1/law/case-law?")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              items: [
                {
                  slug: "an-le-so-01-2016-al",
                  precedent_number: "01/2016/AL",
                  title: "Án lệ số 01/2016/AL",
                  status: "active",
                  domain_slug: "dan-su",
                  effective_date: "2016-06-01",
                  source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND0001",
                },
              ],
              total: 1,
              page: 1,
              limit: 50,
              facets: { domains: [], statuses: [], years: [] },
            })
          );
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
      // One URI 404s, second URI still succeeds, outputs report watched=2, changed=1, precedents=1, exitCode=1
      const liveRes = await runSubprocess({
        INPUT_DOC_URIS: "vn/luat/2020/59-2020-qh14\nvn/nd/2020/123-nd-cp",
        INPUT_AS_OF_DATE: "2026-12-20",
        INPUT_API_KEY: FAKE_SECRET,
        INPUT_BASE_URL: `http://127.0.0.1:${port}/v1/law`,
        INPUT_FAIL_ON_CHANGES: "false",
      });
      assert.equal(liveRes.status, 1);
      assert.equal(liveRes.outputs.watched, "2");
      assert.equal(liveRes.outputs.changed, "1");
      assert.equal(liveRes.outputs.precedents, "1");
      assert.ok(!liveRes.stdout.includes(FAKE_SECRET));
      assert.ok(!liveRes.stderr.includes(FAKE_SECRET));
      assert.ok(!liveRes.outputRaw.includes(FAKE_SECRET));
      assert.ok(!liveRes.summaryRaw.includes(FAKE_SECRET));
    } finally {
      server.close();
    }
  });
});
