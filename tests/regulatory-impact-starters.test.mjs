import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const TS_STARTER = join(REPO_ROOT, "examples/typescript/regulatory-impact-report.ts");
const PY_STARTER = join(REPO_ROOT, "examples/python/regulatory_impact_report.py");
const PYTHON_BIN = process.env.PYTHON_BIN || "python3";

describe("Regulatory Impact Assessment TS & Python starters (#11148)", () => {
  it("runs TypeScript starter in --mock mode (Markdown and --json) separating operative acts from VBHN", () => {
    const mdRes = spawnSync(
      process.execPath,
      ["--experimental-strip-types", TS_STARTER, "--mock"],
      { cwd: REPO_ROOT, encoding: "utf8" }
    );
    assert.equal(mdRes.status, 0, `TS starter --mock failed: ${mdRes.stderr || mdRes.stdout}`);
    assert.ok(mdRes.stdout.includes("`mapped_obligations`"));
    assert.ok(mdRes.stdout.includes("70/2025/NĐ-CP"));
    assert.ok(mdRes.stdout.includes("01/VBHN-BTC"));
    assert.ok(mdRes.stdout.includes("vn/vbhn/2025/01-vbhn-btc"));
    assert.ok(mdRes.stdout.includes("isConsolidatedLegalDocRef=`true`"));
    assert.ok(mdRes.stdout.includes("NEVER cite as an operative amending act"));
    assert.ok(mdRes.stdout.includes("Human Review Required:** `true`"));

    const jsonRes = spawnSync(
      process.execPath,
      ["--experimental-strip-types", TS_STARTER, "--mock", "--json"],
      { cwd: REPO_ROOT, encoding: "utf8" }
    );
    assert.equal(jsonRes.status, 0, `TS starter --mock --json failed: ${jsonRes.stderr || jsonRes.stdout}`);
    const parsed = JSON.parse(jsonRes.stdout);
    assert.equal(parsed.mode, "mock");
    assert.equal(parsed.impact_basis, "mapped_obligations");
    assert.equal(parsed.impact_level, "high");
    assert.equal(parsed.human_review_required, true);
    assert.equal(parsed.operative_amending_acts.length, 1);
    assert.equal(parsed.operative_amending_acts[0].doc_uri, "vn/nd/2025/70-nd-cp");
    assert.equal(parsed.consolidated_references.length, 1);
    assert.equal(parsed.consolidated_references[0].doc_uri, "vn/vbhn/2025/01-vbhn-btc");
  });

  it("runs Python starter in --mock mode (Markdown and --json) separating operative acts from VBHN", () => {
    const env = { ...process.env, PYTHONPATH: join(REPO_ROOT, "sdks/python/src") };

    const mdRes = spawnSync(PYTHON_BIN, [PY_STARTER, "--mock"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      env,
    });
    assert.equal(mdRes.status, 0, `Python starter --mock failed: ${mdRes.stderr || mdRes.stdout}`);
    assert.ok(mdRes.stdout.includes("`mapped_obligations`"));
    assert.ok(mdRes.stdout.includes("70/2025/NĐ-CP"));
    assert.ok(mdRes.stdout.includes("01/VBHN-BTC"));
    assert.ok(mdRes.stdout.includes("vn/vbhn/2025/01-vbhn-btc"));
    assert.ok(mdRes.stdout.includes("is_consolidated_legal_doc_ref=`true`"));
    assert.ok(mdRes.stdout.includes("NEVER cite as an operative amending act"));
    assert.ok(mdRes.stdout.includes("Human Review Required:** `true`"));

    const jsonRes = spawnSync(PYTHON_BIN, [PY_STARTER, "--mock", "--json"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      env,
    });
    assert.equal(
      jsonRes.status,
      0,
      `Python starter --mock --json failed: ${jsonRes.stderr || jsonRes.stdout}`
    );
    const parsed = JSON.parse(jsonRes.stdout);
    assert.equal(parsed.mode, "mock");
    assert.equal(parsed.impact_basis, "mapped_obligations");
    assert.equal(parsed.impact_level, "high");
    assert.equal(parsed.human_review_required, true);
    assert.equal(parsed.operative_amending_acts.length, 1);
    assert.equal(parsed.operative_amending_acts[0].doc_uri, "vn/nd/2025/70-nd-cp");
    assert.equal(parsed.consolidated_references.length, 1);
    assert.equal(parsed.consolidated_references[0].doc_uri, "vn/vbhn/2025/01-vbhn-btc");
  });

  it("enforces fail-closed unmapped_text_change warning and strips misclassified VBHN from operative_amending_acts", async () => {
    const {
      buildMockImpactResponse,
      formatRegulatoryImpactMarkdown,
      separateOperativeFromConsolidated,
    } = await import(TS_STARTER);

    const unmapped = buildMockImpactResponse();
    unmapped.impact_basis = "unmapped_text_change";
    unmapped.added_obligations = [];
    unmapped.diff_summary.operative_amending_acts = [
      {
        doc_uri: "vn/vbhn/2025/01-vbhn-btc",
        doc_number: "01/VBHN-BTC",
        effective_date: "2025-06-15",
        relation_type: "amends",
        affected_node_uris: ["vn/nd/2020/123-nd-cp/art-10/cl-2"],
      },
      {
        doc_uri: "vn/nd/2025/70-nd-cp",
        doc_number: "70/2025/NĐ-CP",
        effective_date: "2025-06-01",
        relation_type: "amends",
        affected_node_uris: ["vn/nd/2020/123-nd-cp/art-10/cl-2"],
      },
    ];

    const separated = separateOperativeFromConsolidated(unmapped);
    assert.equal(separated.operativeActs.length, 1);
    assert.equal(separated.operativeActs[0].doc_uri, "vn/nd/2025/70-nd-cp");
    assert.equal(separated.consolidatedRefs.length, 1);
    assert.equal(separated.consolidatedRefs[0].doc_uri, "vn/vbhn/2025/01-vbhn-btc");

    const md = formatRegulatoryImpactMarkdown(unmapped);
    assert.ok(md.includes("[FAIL-CLOSED] Unmapped Statutory Text Change"));
    assert.ok(md.includes("Do NOT treat this change as `low`"));

    const missingBasis = buildMockImpactResponse();
    delete missingBasis.impact_basis;
    const mdMissing = formatRegulatoryImpactMarkdown(missingBasis);
    assert.ok(mdMissing.includes("[FAIL-CLOSED] Unrecognized or Missing `impact_basis`"));

    const pyCheck = spawnSync(
      PYTHON_BIN,
      [
        "-c",
        `import sys
sys.path.insert(0, ${JSON.stringify(join(REPO_ROOT, "examples/python"))})
import regulatory_impact_report as mod
r = mod.build_mock_impact_response()
r.pop("impact_basis", None)
r["diff_summary"]["operative_amending_acts"].insert(0, {"doc_uri": "vn/vbhn/2025/01-vbhn-btc", "doc_number": "01/VBHN-BTC", "effective_date": "2025-06-15", "relation_type": "amends", "affected_node_uris": []})
op, cons = mod.separate_operative_from_consolidated(r)
assert len(op) == 1 and op[0]["doc_uri"] == "vn/nd/2025/70-nd-cp"
assert len(cons) == 1 and cons[0]["doc_uri"] == "vn/vbhn/2025/01-vbhn-btc"
md = mod.format_regulatory_impact_markdown(r)
assert "[FAIL-CLOSED] Unrecognized or Missing" in md`,
      ],
      {
        cwd: REPO_ROOT,
        encoding: "utf8",
        env: { ...process.env, PYTHONPATH: join(REPO_ROOT, "sdks/python/src") },
      }
    );
    assert.equal(pyCheck.status, 0, `Python fail-closed check failed: ${pyCheck.stderr || pyCheck.stdout}`);
  });

  it("maintains strict boundary and secret hygiene across both starters", () => {
    for (const filePath of [TS_STARTER, PY_STARTER]) {
      const content = readFileSync(filePath, "utf8");
      assert.equal(/\blaw\.dos\.ai\b/i.test(content), false, `${filePath} referenced retired host`);
      assert.equal(/dos_sk_[A-Za-z0-9]{20,}/.test(content), false, `${filePath} leaked real key`);
      assert.equal(/\btenant_org_id\b/.test(content), false, `${filePath} must not pass tenant_org_id`);
    }
  });
});
