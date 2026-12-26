/**
 * Repo-level verification contract test for `examples/dosclaw-luat-agent-kit/` (Issue #567).
 *
 * Verifies strict alignment with:
 * - `mcp/tools.json` (all 22 MCP tools in canonical order, protocolVersion 2025-03-26, https://api.dos.ai/mcp/law)
 * - `mcp/configs/dosclaw.json` (1:1 config parity)
 * - `scripts/announce-dosclaw-release.mjs` (dos_ag_* Bearer key, 36-char lowercase UUID, Idempotency-Key, stream: false, 5 official links)
 * - Strict https://api.dos.ai & https://dichvucong.gov.vn/ URL allowlists, secret redaction
 * - #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP (2025-07-01) & DVCQG official codes (1.001193, 1.004602, 2.002043)
 * - Zero external runtime/dev dependencies, package.json at 0.55.0, bilingual README.md / README.vi.md & EN/VI disclaimers
 *
 * Run: `node --test tests/dosclaw-luat-agent-kit.test.mjs`
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_BASE_URL as ANNOUNCE_DEFAULT_BASE_URL,
  LINKS as ANNOUNCE_LINKS,
  SESSION_USER as ANNOUNCE_SESSION_USER,
} from "../scripts/announce-dosclaw-release.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_AGENT_API_ORIGIN,
  DEFAULT_SESSION_USER,
  DVCQG_ORIGIN_PREFIX,
  OFFICIAL_RELEASE_LINKS,
  redactSecrets,
  sanitizeDvcqgUrl,
  validateBaseUrl,
} from "../examples/dosclaw-luat-agent-kit/src/security.mjs";
import {
  CANONICAL_22_MCP_TOOLS,
  OFFLINE_LEGAL_FIXTURES,
  evaluateProcedureDriftGate,
  validateMcpToolCall,
} from "../examples/dosclaw-luat-agent-kit/src/mcp-guardrails.mjs";
import {
  SUPPORTED_CHANNELS,
  formatMultiChannelBroadcast,
} from "../examples/dosclaw-luat-agent-kit/src/channels.mjs";
import {
  runOfflineLoopbackSelfTest,
  validateBlueprintKit,
} from "../examples/dosclaw-luat-agent-kit/src/agent-chat-harness.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const KIT_DIR = join(REPO_ROOT, "examples", "dosclaw-luat-agent-kit");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE =
  /\b(?:dos_sk|dos_ag)_(?!\[REDACTED\])(?!REPLACE_ME)(?!demo)(?!sample)(?!test)[A-Za-z0-9._-]{16,}/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "SOUL.md",
  "AGENTS.md",
  "README.md",
  "README.vi.md",
  "config/dosclaw.json",
  "config/mcp-tool-guardrails.json",
  "templates/telegram.md",
  "templates/discord.md",
  "templates/zalo.md",
  "templates/facebook.md",
  "src/security.mjs",
  "src/mcp-guardrails.mjs",
  "src/channels.mjs",
  "src/agent-chat-harness.mjs",
  "src/cli.mjs",
  "test/guardrails-and-channels.test.mjs",
  "test/agent-chat-harness.test.mjs",
];

const IGNORED_SCAN_DIRS = new Set(["node_modules", ".git"]);

function collectFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_SCAN_DIRS.has(entry.name)) continue;
      results.push(...collectFiles(join(dir, entry.name)));
    } else {
      if (
        (entry.name === ".env" || entry.name.startsWith(".env.")) &&
        entry.name !== ".env.example"
      ) {
        continue;
      }
      results.push(join(dir, entry.name));
    }
  }
  return results;
}

describe("examples/dosclaw-luat-agent-kit repo-level contract (Issue #567)", () => {
  const canonicalMcpManifest = JSON.parse(
    readFileSync(join(REPO_ROOT, "mcp", "tools.json"), "utf8")
  );
  const canonicalDosclawConfig = JSON.parse(
    readFileSync(join(REPO_ROOT, "mcp", "configs", "dosclaw.json"), "utf8")
  );

  it("contains all required files and a zero-dependency package.json at 0.55.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(KIT_DIR, rel)),
        `Missing required file: examples/dosclaw-luat-agent-kit/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(KIT_DIR, "package.json"), "utf8"));
    assert.equal(pkg.version, "0.55.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.private, true);
    assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0);
    assert.equal(Object.keys(pkg.devDependencies ?? {}).length, 0);

    const validation = validateBlueprintKit(KIT_DIR);
    assert.equal(
      validation.ok,
      true,
      `Blueprint validator failed: ${validation.errors.join("; ")}`
    );
  });

  it("strictly matches mcp/tools.json (all 22 MCP tools), mcp/configs/dosclaw.json, and announce-dosclaw-release.mjs", () => {
    const canonicalToolNames = canonicalMcpManifest.tools.map((t) => t.name);
    assert.equal(canonicalToolNames.length, 25);
    assert.deepEqual(CANONICAL_22_MCP_TOOLS, canonicalToolNames);

    const kitDosclawConfig = JSON.parse(
      readFileSync(join(KIT_DIR, "config", "dosclaw.json"), "utf8")
    );
    assert.deepEqual(kitDosclawConfig, canonicalDosclawConfig);

    const kitGuardrails = JSON.parse(
      readFileSync(join(KIT_DIR, "config", "mcp-tool-guardrails.json"), "utf8")
    );
    assert.equal(kitGuardrails.protocolVersion, canonicalMcpManifest.protocolVersion);
    assert.equal(kitGuardrails.transport, canonicalMcpManifest.transport);
    assert.equal(kitGuardrails.mcpEndpoint, canonicalMcpManifest.endpoint);
    assert.deepEqual(
      kitGuardrails.tools.map((t) => t.name),
      canonicalToolNames
    );

    // Verify requiredInputs parity with mcp/tools.json inputSchema.required
    for (const canonicalTool of canonicalMcpManifest.tools) {
      const entry = kitGuardrails.tools.find((t) => t.name === canonicalTool.name);
      assert.ok(entry, `Missing guardrail entry for ${canonicalTool.name}`);
      const expectedRequired = canonicalTool.inputSchema?.required ?? [];
      assert.deepEqual(
        entry.requiredInputs,
        expectedRequired,
        `requiredInputs mismatch for ${canonicalTool.name}`
      );
    }

    // Verify parity with scripts/announce-dosclaw-release.mjs
    assert.equal(DEFAULT_AGENT_API_ORIGIN, ANNOUNCE_DEFAULT_BASE_URL);
    assert.equal(DEFAULT_SESSION_USER, ANNOUNCE_SESSION_USER);
    assert.deepEqual(OFFICIAL_RELEASE_LINKS, ANNOUNCE_LINKS);
  });

  it("maintains strict hygiene (zero retired hosts, real keys, tenant_org_id in JSON, or obsolete #545 TTHC codes) and bilingual docs/disclaimers", () => {
    for (const file of collectFiles(KIT_DIR)) {
      const content = readFileSync(file, "utf8");
      assert.equal(RETIRED_HOST_RE.test(content), false, `Retired host found in ${file}`);
      assert.equal(HARDCODED_SECRET_RE.test(content), false, `Hardcoded secret found in ${file}`);
      assert.equal(OBSOLETE_TTHC_CODE_RE.test(content), false, `Obsolete TTHC code found in ${file}`);
      if (file.endsWith(".json")) {
        assert.equal(content.includes("tenant_org_id"), false, `tenant_org_id found in ${file}`);
      }
    }

    const readmeEn = readFileSync(join(KIT_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(KIT_DIR, "README.vi.md"), "utf8");
    assert.ok(readmeEn.includes("./README.vi.md"), "README.md missing VI switcher link");
    assert.ok(readmeVi.includes("./README.md"), "README.vi.md missing EN switcher link");

    for (const doc of [readmeEn, readmeVi]) {
      assert.ok(doc.includes("https://api.dos.ai/mcp/law"));
      assert.ok(doc.includes("https://dichvucong.gov.vn/"));
      assert.ok(doc.includes("01/2021/NĐ-CP"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("1.001193"));
      assert.ok(doc.includes("1.004602"));
      assert.ok(doc.includes("2.002043"));
      assert.ok(doc.includes(BILINGUAL_DISCLAIMER.en));
      assert.ok(doc.includes(BILINGUAL_DISCLAIMER.vi));
    }
  });

  it("enforces URL allowlists, dos_ag_* redaction, #545 Decree 168/2025 parity, 4-channel broadcasts, and offline loopback harness", async () => {
    assert.equal(validateBaseUrl("https://api.dos.ai"), "https://api.dos.ai");
    assert.throws(() => validateBaseUrl("https://evil.example"));
    assert.equal(
      sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602"
    );
    assert.equal(sanitizeDvcqgUrl("https://evil.example/dvc"), null);

    const redacted = redactSecrets("Authorization: Bearer dos_ag_sample_12345678 ses_sample_99");
    assert.ok(!redacted.includes("dos_ag_sample_12345678"));
    assert.ok(!redacted.includes("ses_sample_99"));

    // #545 parity checks
    assert.equal(OFFLINE_LEGAL_FIXTURES.effectivenessExpiredDecree01.effectiveness_status, "expired");
    assert.equal(
      OFFLINE_LEGAL_FIXTURES.effectivenessExpiredDecree01.modifying_edges[0].source_node_uri,
      "vn/nd/2025/168-nd-cp"
    );
    assert.equal(
      OFFLINE_LEGAL_FIXTURES.effectivenessExpiredDecree01.modifying_edges[0].effective_from,
      "2025-07-01"
    );
    assert.equal(
      evaluateProcedureDriftGate(OFFLINE_LEGAL_FIXTURES.procedureEnterpriseDrifted).decision,
      "HOLD_FOR_LEGAL_REVIEW"
    );
    assert.equal(
      evaluateProcedureDriftGate(OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration).approved,
      true
    );
    assert.ok(
      OFFLINE_LEGAL_FIXTURES.procedureIntlTravelLicense.source_url.startsWith(DVCQG_ORIGIN_PREFIX)
    );

    // 22-tool guardrail blocks unapproved subscribe_changes
    assert.throws(() =>
      validateMcpToolCall("subscribe_changes", { domains: ["tax"], delivery_mode: "in_app_only" })
    );

    // Multi-channel broadcast covers Telegram, Discord, Zalo, Facebook
    const broadcast = formatMultiChannelBroadcast({
      channels: SUPPORTED_CHANNELS,
      tag: "v0.55.0",
      releaseDate: "2026-12-24",
      changelogBody: "- Zero-dependency DOS Claw / OpenClaw Legal Assistant & Release Broadcaster kit.",
      mode: "auto",
    });
    assert.deepEqual(broadcast.channels, ["telegram", "discord", "zalo", "facebook"]);

    // Full offline loopback Direct Agent Chat API harness passes
    const selfTest = await runOfflineLoopbackSelfTest();
    assert.equal(selfTest.ok, true);
  });
});
