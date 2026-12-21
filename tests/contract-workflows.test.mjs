import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseSimpleYaml } from "../scripts/build-docs-site.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CONTRACT_SMOKE_PATH = join(REPO_ROOT, ".github/workflows/contract-smoke.yml");
const SCHEMA_DRIFT_PATH = join(REPO_ROOT, ".github/workflows/schema-drift.yml");

const SHA40_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*@[a-f0-9]{40}$/;

function assertHardenedWorkflow(raw, wf, label) {
  assert.ok(!raw.includes("pull_request_target"), `${label}: must never use pull_request_target`);
  assert.ok(!/\blaw\.dos\.ai\b/i.test(raw), `${label}: must not reference retired law.dos.ai host`);

  // Raw-text guard: every `${{` expression must appear only on an `if:` or `env:` assignment line
  // (catches `${{` hidden behind a `#` comment inside `run: |` that YAML comment-stripping would hide).
  for (const [idx, line] of raw.split(/\r?\n/).entries()) {
    if (line.includes("${{")) {
      assert.match(
        line,
        /^\s*(?:if:|[A-Z][A-Z0-9_]*:\s*\$\{\{)/,
        `${label} line ${idx + 1}: \${{ expression is only allowed in if: or env: assignments`
      );
    }
  }

  // Top-level permissions: contents: read only
  assert.deepEqual(
    wf.permissions,
    { contents: "read" },
    `${label}: top-level permissions must be strictly { contents: "read" }`
  );

  // Trigger parity: schedule + workflow_dispatch
  assert.deepEqual(
    Object.keys(wf.on ?? {}).sort(),
    ["schedule", "workflow_dispatch"],
    `${label}: triggers must be schedule and workflow_dispatch`
  );
  assert.ok(
    Array.isArray(wf.on?.schedule) && wf.on.schedule.length > 0,
    `${label}: must define a schedule trigger`
  );

  const jobs = Object.entries(wf.jobs ?? {});
  assert.ok(jobs.length > 0, `${label}: must define at least one job`);

  for (const [jobName, job] of jobs) {
    assert.deepEqual(
      job.permissions,
      { contents: "read" },
      `${label} job "${jobName}": permissions must be strictly { contents: "read" }`
    );
    assert.ok(Array.isArray(job.steps) && job.steps.length > 0, `${label} job "${jobName}": must define steps`);

    let sawCheckout = false;
    for (const step of job.steps) {
      if (step.uses !== undefined) {
        const usesVal = String(step.uses);
        assert.match(
          usesVal,
          SHA40_RE,
          `${label} job "${jobName}": action "${usesVal}" must be pinned to a 40-char commit SHA`
        );
        if (usesVal.startsWith("actions/checkout@")) {
          sawCheckout = true;
          assert.equal(
            step.with?.["persist-credentials"],
            false,
            `${label} job "${jobName}": actions/checkout must set persist-credentials: false`
          );
        }
      }

      if (step.run !== undefined) {
        const runText = String(step.run);
        assert.ok(
          !runText.includes("${{"),
          `${label} job "${jobName}" step "${step.name ?? "<unnamed>"}": must never interpolate \${{ inside run:`
        );
        assert.ok(
          !runText.includes("DOS_API_KEY"),
          `${label} job "${jobName}" step "${step.name ?? "<unnamed>"}": must not reference DOS_API_KEY inside run:`
        );
        assert.ok(
          !runText.includes("DOS_SMOKE_API_KEY"),
          `${label} job "${jobName}" step "${step.name ?? "<unnamed>"}": must not reference DOS_SMOKE_API_KEY inside run:`
        );
      }
    }

    assert.ok(sawCheckout, `${label} job "${jobName}": must use actions/checkout`);
  }
}

describe("Hardened contract & schema-drift GitHub Actions workflows", () => {
  it("validates .github/workflows/contract-smoke.yml security, offline checks, matrix input, and gated live smoke", () => {
    const raw = readFileSync(CONTRACT_SMOKE_PATH, "utf8");
    const wf = parseSimpleYaml(raw);

    assertHardenedWorkflow(raw, wf, "contract-smoke.yml");

    const inputs = wf.on?.workflow_dispatch?.inputs ?? {};
    assert.equal(inputs.base_url?.default, "https://api.dos.ai/v1/law");
    assert.equal(inputs.mcp_url?.default, "https://api.dos.ai/mcp/law");
    assert.equal(inputs.env_matrix?.default, "single");
    assert.equal(inputs.env_matrix?.type, "choice");
    assert.deepEqual(inputs.env_matrix?.options, ["single", "both"]);

    const job = wf.jobs?.["contract-smoke"];
    assert.ok(job, "contract-smoke job must exist");

    // Unconditional offline checks
    const smokeUnitStep = job.steps.find((s) =>
      String(s.run ?? "").includes("node --test tests/smoke-live-contract.test.mjs")
    );
    assert.ok(smokeUnitStep, "offline smoke unit test step must exist");
    assert.equal(smokeUnitStep.if, undefined);

    const internalDriftStep = job.steps.find((s) =>
      String(s.run ?? "").includes("node scripts/detect-schema-drift.mjs --internal --fail-on-drift")
    );
    assert.ok(internalDriftStep, "offline internal drift check step must exist");
    assert.equal(internalDriftStep.if, undefined);

    const sdkMatrixStep = job.steps.find((s) =>
      String(s.run ?? "").includes("node scripts/verify-sdk-contract-matrix.mjs --check --markdown")
    );
    assert.ok(sdkMatrixStep, "offline 7-SDK & 7-CLI contract matrix step must exist");
    assert.equal(sdkMatrixStep.if, undefined);

    // Gated schedule notice
    const gatedNotice = job.steps.find(
      (s) =>
        s.if === "github.event_name == 'schedule' && vars.ENABLE_LIVE_CONTRACT_SMOKE != 'true'"
    );
    assert.ok(gatedNotice, "gated schedule notice step must exist");
    assert.equal(gatedNotice.env?.DOS_API_KEY, undefined);

    // Live smoke step
    const liveStep = job.steps.find((s) =>
      String(s.run ?? "").includes("node scripts/smoke-live-contract.mjs")
    );
    assert.ok(liveStep, "live smoke step must exist");
    assert.equal(
      liveStep.if,
      "github.event_name == 'workflow_dispatch' || vars.ENABLE_LIVE_CONTRACT_SMOKE == 'true'"
    );
    assert.equal(liveStep.env?.DOS_API_KEY, "${{ secrets.DOS_SMOKE_API_KEY }}");
    assert.equal(liveStep.env?.SMOKE_BASE_URL, "${{ inputs.base_url || 'https://api.dos.ai/v1/law' }}");
    assert.equal(liveStep.env?.SMOKE_MCP_URL, "${{ inputs.mcp_url || 'https://api.dos.ai/mcp/law' }}");
    assert.equal(liveStep.env?.SMOKE_ENV_MATRIX, "${{ inputs.env_matrix || 'single' }}");

    const liveRun = String(liveStep.run ?? "");
    assert.ok(liveRun.includes("api.dos.ai"), "live step must allowlist api.dos.ai");
    assert.ok(liveRun.includes("beta-api.dos.ai"), "live step must allowlist beta-api.dos.ai");
    assert.ok(liveRun.includes("--env-matrix prod,beta"), "live step must support --env-matrix prod,beta when env_matrix=both");
  });

  it("validates .github/workflows/schema-drift.yml security, offline checks, target_env input, and gated live drift", () => {
    const raw = readFileSync(SCHEMA_DRIFT_PATH, "utf8");
    const wf = parseSimpleYaml(raw);

    assertHardenedWorkflow(raw, wf, "schema-drift.yml");

    const inputs = wf.on?.workflow_dispatch?.inputs ?? {};
    assert.equal(inputs.target_env?.default, "prod");
    assert.equal(inputs.target_env?.type, "choice");
    assert.deepEqual(inputs.target_env?.options, ["prod", "beta"]);

    const job = wf.jobs?.["schema-drift"];
    assert.ok(job, "schema-drift job must exist");

    // Unconditional offline checks
    const driftUnitStep = job.steps.find((s) =>
      String(s.run ?? "").includes("node --test tests/schema-drift-detector.test.mjs")
    );
    assert.ok(driftUnitStep, "offline schema-drift unit test step must exist");
    assert.equal(driftUnitStep.if, undefined);

    const internalDriftStep = job.steps.find((s) =>
      String(s.run ?? "").includes(
        "node scripts/detect-schema-drift.mjs --internal --fail-on-drift --markdown"
      )
    );
    assert.ok(internalDriftStep, "offline internal drift check step must exist");
    assert.equal(internalDriftStep.if, undefined);

    // Gated schedule notice
    const gatedNotice = job.steps.find(
      (s) =>
        s.if === "github.event_name == 'schedule' && vars.ENABLE_LIVE_CONTRACT_SMOKE != 'true'"
    );
    assert.ok(gatedNotice, "gated schedule notice step must exist");
    assert.equal(gatedNotice.env?.DOS_API_KEY, undefined);

    // Live drift check step
    const liveStep = job.steps.find((s) =>
      String(s.run ?? "").includes("--live-openapi") &&
      String(s.run ?? "").includes("--live-mcp")
    );
    assert.ok(liveStep, "live schema drift step must exist");
    assert.equal(
      liveStep.if,
      "github.event_name == 'workflow_dispatch' || vars.ENABLE_LIVE_CONTRACT_SMOKE == 'true'"
    );
    assert.equal(liveStep.env?.TARGET_ENV, "${{ inputs.target_env || 'prod' }}");
    assert.equal(liveStep.env?.DOS_API_KEY, "${{ secrets.DOS_SMOKE_API_KEY }}");

    const liveRun = String(liveStep.run ?? "");
    assert.ok(liveRun.includes("https://api.dos.ai/v1/law/openapi.json"));
    assert.ok(liveRun.includes("https://api.dos.ai/mcp/law"));
    assert.ok(liveRun.includes("https://beta-api.dos.ai/v1/law/openapi.json"));
    assert.ok(liveRun.includes("https://beta-api.dos.ai/mcp/law"));
    assert.ok(liveRun.includes("--markdown"));
    assert.ok(liveRun.includes("--fail-on-drift"));
  });
});
