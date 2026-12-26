/**
 * Repo-level contract & hygiene test suite for `examples/eval-langfuse-phoenix/`
 * (Issue #601).
 *
 * Verifies:
 * 1. Exact required starter file layout and zero-dependency `package.json` @ `0.53.0`
 *    (matching `sdks/typescript/package.json`), `Apache-2.0`, Node.js >= 20 ESM.
 * 2. Zero retired `law.dos.ai` hosts, zero `tenant_org_id`, zero real `dos_sk_*`
 *    keys, and zero obsolete TTHC codes (`1.007410`, `1.004567`, `1.004912`) across
 *    `examples/eval-langfuse-phoenix/**`.
 * 3. Fail-closed rejection of obsolete TTHC codes (`1.007410`, `1.004567`, `1.004912`)
 *    by the evaluator (never accepted as valid).
 * 4. Bilingual `README.md` & `README.vi.md` parity with canonical EN & VI
 *    non-legal/non-tax/non-professional advice disclaimers and legal/exporter anchors.
 * 5. End-to-end offline 5-axis evaluation parity (`#545` Decree `01/2021/NĐ-CP` ->
 *    `168/2025/NĐ-CP`, VBHN separation, TTHC `1.001193`/`1.004602`/`2.002043`,
 *    disclaimers) + Langfuse & Arize Phoenix payload schema contracts.
 *
 * Run: `node --test tests/eval-langfuse-phoenix.test.mjs`
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  evaluateAnswer,
  evaluateDataset,
} from "../examples/eval-langfuse-phoenix/src/evaluator.mjs";
import {
  buildLangfuseIngestionBatch,
  buildPhoenixOtlpPayload,
  parseTraceparent,
} from "../examples/eval-langfuse-phoenix/src/exporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  redactSecrets,
  validateDosApiBaseUrl,
  validateLangfuseBaseUrl,
  validatePhoenixEndpoint,
} from "../examples/eval-langfuse-phoenix/src/security.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "eval-langfuse-phoenix");

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "README.md",
  "README.vi.md",
  "samples/eval-dataset.json",
  "src/security.mjs",
  "src/evaluator.mjs",
  "src/exporters.mjs",
  "src/cli.mjs",
  "test/eval-langfuse-phoenix.test.mjs",
];

const EN_DISCLAIMER =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

const VI_DISCLAIMER =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!\[REDACTED\]|replace_me\b|test_|mock_|loopback_|unconfigured_|example|placeholder|demo_)[A-Za-z0-9_-]{12,}/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;

function collectFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

describe("Langfuse & Arize Phoenix Legal Citation Eval Starter — Repo Contract (Issue #601)", () => {
  it("ships all required files and zero-dependency package.json at 0.53.0 (Node.js >= 20 ESM)", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/eval-langfuse-phoenix/${rel}`
      );
    }

    const tsPkg = JSON.parse(readFileSync(join(REPO_ROOT, "sdks/typescript/package.json"), "utf8"));
    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));

    assert.equal(pkg.version, tsPkg.version);
    assert.equal(pkg.version, "0.53.0");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, "module");
    assert.equal(pkg.engines?.node, ">=20.0.0");
    assert.deepEqual(pkg.dependencies, {});
    assert.deepEqual(pkg.devDependencies, {});

    const envExample = readFileSync(join(STARTER_DIR, ".env.example"), "utf8");
    for (const key of [
      "DOS_API_KEY=",
      "DOS_LAW_BASE_URL=https://api.dos.ai/v1/law",
      "LANGFUSE_BASE_URL=https://cloud.langfuse.com",
      "LANGFUSE_PUBLIC_KEY=",
      "LANGFUSE_SECRET_KEY=",
      "PHOENIX_COLLECTOR_ENDPOINT=https://app.phoenix.arize.com",
      "PHOENIX_API_KEY=",
    ]) {
      assert.ok(envExample.includes(key), `.env.example missing ${key}`);
    }
  });

  it("enforces zero retired hosts, zero tenant_org_id, zero real keys, and zero obsolete TTHC codes", () => {
    for (const fullPath of collectFiles(STARTER_DIR)) {
      const rel = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
      const content = readFileSync(fullPath, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(content), `Retired host law.dos.ai found in ${rel}`);
      assert.ok(!TENANT_ORG_ID_RE.test(content), `Server-bound tenant_org_id found in ${rel}`);
      assert.equal(content.match(REAL_API_KEY_RE), null, `Possible real dos_sk_ key found in ${rel}`);
      assert.ok(!OBSOLETE_TTHC_CODE_RE.test(content), `Obsolete TTHC code found in ${rel}`);
    }
  });

  it("enforces bilingual README.md and README.vi.md parity with canonical EN & VI disclaimers and anchors", () => {
    const enReadme = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const viReadme = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");

    assert.ok(enReadme.includes("./README.vi.md"), "README.md missing switcher to ./README.vi.md");
    assert.ok(viReadme.includes("./README.md"), "README.vi.md missing switcher to ./README.md");

    for (const doc of [enReadme, viReadme]) {
      assert.ok(doc.includes(EN_DISCLAIMER), "Missing canonical EN disclaimer");
      assert.ok(doc.includes(VI_DISCLAIMER), "Missing canonical VI disclaimer");
      assert.ok(doc.includes("https://api.dos.ai/v1/law"));
      assert.ok(doc.includes("https://luat.app/"));
      assert.ok(doc.includes("https://dichvucong.gov.vn/"));
      assert.ok(doc.includes("https://cloud.langfuse.com"));
      assert.ok(doc.includes("https://us.cloud.langfuse.com"));
      assert.ok(doc.includes("https://app.phoenix.arize.com"));
      assert.ok(doc.includes("01/2021/NĐ-CP"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("2025-07-01"));
      assert.ok(doc.includes("1.001193"));
      assert.ok(doc.includes("1.004602"));
      assert.ok(doc.includes("2.002043"));
      assert.ok(doc.includes("VBHN"));
      assert.ok(doc.includes("openinference.span.kind"));
      assert.ok(doc.includes("dos.law.eval."));
      assert.ok(doc.includes("traceparent"));
    }

    assert.equal(BILINGUAL_DISCLAIMER.en, EN_DISCLAIMER);
    assert.equal(BILINGUAL_DISCLAIMER.vi, VI_DISCLAIMER);
  });

  it("verifies fail-closed obsolete TTHC rejection, #545 parity, security guards, and Langfuse/Phoenix payload schemas", async () => {
    // Obsolete TTHC codes must NEVER evaluate as valid
    for (const obsoleteCode of ["1.007410", "1.004567", "1.004912"]) {
      const res = await evaluateAnswer(
        {
          id: `obsolete-${obsoleteCode}`,
          agent_answer: `Áp dụng Luật 59/2020/QH14 và mã TTHC ${obsoleteCode}.\n\n${EN_DISCLAIMER}`,
        },
        { offline: true, asOfDate: "2025-07-01" }
      );
      assert.equal(res.verdict, "FAIL", `Obsolete TTHC ${obsoleteCode} must fail`);
      assert.equal(res.axes.tthc_drift.score, 0);
      assert.equal(res.axes.tthc_drift.passed, false);
    }

    // Strict allowlist + redaction checks
    assert.equal(validateDosApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(validateLangfuseBaseUrl("https://cloud.langfuse.com"), "https://cloud.langfuse.com");
    assert.equal(validatePhoenixEndpoint("https://app.phoenix.arize.com"), "https://app.phoenix.arize.com");
    assert.throws(() => validateDosApiBaseUrl("https://attacker.example/v1/law"));
    assert.throws(() => validateLangfuseBaseUrl("https://attacker.example"));
    assert.throws(() => validatePhoenixEndpoint("https://attacker.example"));

    const redacted = redactSecrets(
      "DOS_API_KEY=dos_sk_mock_999999 LANGFUSE_SECRET_KEY=sk-lf-mock_888888 PHOENIX_API_KEY=phx_mock_777777"
    );
    assert.ok(!redacted.includes("dos_sk_mock_999999"));
    assert.ok(!redacted.includes("sk-lf-mock_888888"));
    assert.ok(!redacted.includes("phx_mock_777777"));

    // End-to-end sample dataset + exporter payload contracts
    const dataset = JSON.parse(
      readFileSync(join(STARTER_DIR, "samples/eval-dataset.json"), "utf8")
    );
    const report = await evaluateDataset(dataset, { offline: true, asOfDate: "2025-07-01" });
    assert.equal(report.summary.total_cases, 6);
    assert.equal(
      report.results.find((r) => r.case_id === "case-02-superseded-decree-01-trap")?.axes
        .superseded_decree.score,
      0
    );
    assert.equal(
      report.results.find((r) => r.case_id === "case-03-vbhn-primary-source-violation")?.axes
        .vbhn_primary_source.score,
      0
    );
    assert.equal(
      report.results.find((r) => r.case_id === "case-04-tthc-2002043-drift-unflagged")?.axes
        .tthc_drift.score,
      0
    );

    const lfBatch = buildLangfuseIngestionBatch(report);
    assert.equal(lfBatch.batch.filter((e) => e.type === "trace-create").length, 6);
    assert.equal(lfBatch.batch.filter((e) => e.type === "score-create").length, 36);

    const phx = buildPhoenixOtlpPayload(report);
    assert.equal(phx.spanCount, 6);
    assert.ok(parseTraceparent(phx.traceparent));
    const spans = phx.payload.resourceSpans[0].scopeSpans[0].spans;
    for (const span of spans) {
      const attrMap = Object.fromEntries(span.attributes.map((a) => [a.key, a.value]));
      assert.equal(attrMap["openinference.span.kind"].stringValue, "EVALUATOR");
      assert.ok("dos.law.eval.overall_score" in attrMap);
    }
  });
});
