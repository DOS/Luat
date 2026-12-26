import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseSimpleYaml } from "../scripts/build-docs-site.mjs";
import { findMalformedCanonicalUris } from "../scripts/precommit-audit-citations.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const PLUGIN_ROOT = join(REPO_ROOT, "connectors", "claude-code-plugin");
const AI_RULES_ROOT = join(REPO_ROOT, "connectors", "ai-rules");

const EXPECTED_PLUGIN_FILES = [
  "connectors/claude-code-plugin/.claude-plugin/plugin.json",
  "connectors/claude-code-plugin/.mcp.json",
  "connectors/claude-code-plugin/commands/luat-search.md",
  "connectors/claude-code-plugin/commands/luat-verify.md",
  "connectors/claude-code-plugin/commands/luat-audit.md",
  "connectors/claude-code-plugin/commands/luat-check.md",
  "connectors/claude-code-plugin/commands/luat-hs.md",
  "connectors/claude-code-plugin/commands/luat-thutuc.md",
  "connectors/claude-code-plugin/commands/luat-contract.md",
  "connectors/claude-code-plugin/commands/luat-bds.md",
  "connectors/claude-code-plugin/commands/luat-fintech.md",
  "connectors/claude-code-plugin/commands/luat-yte.md",
  "connectors/claude-code-plugin/commands/luat-tmdt.md",
  "connectors/claude-code-plugin/README.md",
  "connectors/claude-code-plugin/README.vi.md",
];

const EXPECTED_AI_RULE_FILES = [
  "connectors/ai-rules/cursor/dos-law.mdc",
  "connectors/ai-rules/windsurf/dos-law.md",
  "connectors/ai-rules/copilot/copilot-instructions.md",
  "connectors/ai-rules/CLAUDE.md",
  "connectors/ai-rules/README.md",
  "connectors/ai-rules/README.vi.md",
];

const ALL_DELIVERABLE_FILES = [...EXPECTED_PLUGIN_FILES, ...EXPECTED_AI_RULE_FILES];

const RETIRED_HOST_RE = new RegExp(`\\b${["law", "dos", "ai"].join("\\.")}\\b`, "i");
const REAL_API_KEY_RE = /\bdos_sk_[A-Za-z0-9]{20,}\b/;
const REAL_WEBHOOK_SECRET_RE = /\bwhsec_[A-Za-z0-9]{20,}\b/;
const ALLOWED_BEARER_PLACEHOLDERS = new Set([
  "${DOS_API_KEY}",
  "${env:DOS_API_KEY}",
  "${input:dos_api_key}",
  "dos_sk_...",
  "dos_sk_your_key_here",
]);

function findRubyBinary() {
  for (const candidate of ["/opt/homebrew/opt/ruby/bin/ruby", "ruby"]) {
    try {
      const out = execFileSync(candidate, ["-ryaml", "-e", "puts YAML.name"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
      if (out === "YAML") return candidate;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function readRepoText(relPath) {
  return readFileSync(join(REPO_ROOT, relPath), "utf8");
}

function readMcpManifest() {
  return JSON.parse(readRepoText("mcp/tools.json"));
}

function extractYamlFrontmatter(markdownText, relPath) {
  const match = markdownText.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  assert.ok(match, `${relPath} must start with valid YAML frontmatter (--- ... ---)`);
  const parsed = parseSimpleYaml(match[1]);
  assert.ok(
    parsed && typeof parsed === "object" && !Array.isArray(parsed),
    `${relPath} YAML frontmatter must parse as a mapping`
  );
  return { frontmatter: parsed, body: match[2] };
}

function collectFilesRecursive(rootDir) {
  const files = [];
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    const abs = join(rootDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFilesRecursive(abs));
    } else if (entry.isFile()) {
      files.push(relative(REPO_ROOT, abs).replace(/\\/g, "/"));
    }
  }
  return files.sort();
}

function isWithinDirectory(parentDir, targetPath) {
  const rel = relative(parentDir, targetPath);
  return rel !== "" && rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel);
}

function extractLocalMarkdownLinks(markdownText) {
  const links = [];
  const linkRe = /\[[^\]]+\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match;
  while ((match = linkRe.exec(markdownText)) !== null) {
    const href = match[1];
    if (
      href.startsWith("http://") ||
      href.startsWith("https://") ||
      href.startsWith("mailto:") ||
      href.startsWith("#")
    ) {
      continue;
    }
    const cleanTarget = href.split("#")[0];
    if (cleanTarget) {
      links.push(cleanTarget);
    }
  }
  return links;
}

describe("Claude Code plugin bundle (connectors/claude-code-plugin/)", () => {
  it("contains only the expected plugin files with no stray artifacts", () => {
    const actualFiles = collectFilesRecursive(PLUGIN_ROOT);
    assert.deepEqual(actualFiles, [...EXPECTED_PLUGIN_FILES].sort());
  });

  it("validates .claude-plugin/plugin.json metadata and internal file references", () => {
    const pluginJson = JSON.parse(
      readRepoText("connectors/claude-code-plugin/.claude-plugin/plugin.json")
    );
    assert.equal(pluginJson.name, "dos-law");
    assert.equal(pluginJson.version, "0.54.0");
    assert.equal(pluginJson.license, "Apache-2.0");
    assert.equal(typeof pluginJson.description, "string");
    assert.ok(pluginJson.description.trim().length >= 30);
    assert.equal(pluginJson.homepage, "https://luat.app/api-mcp");
    assert.equal(pluginJson.privacyPolicyUrl, "https://luat.app/api-mcp");
    assert.equal(pluginJson.repository, "https://github.com/DOS/Luat");

    assert.equal(pluginJson.mcpServers, "./.mcp.json");
    const mcpResolved = resolve(PLUGIN_ROOT, pluginJson.mcpServers);
    assert.ok(isWithinDirectory(PLUGIN_ROOT, mcpResolved));
    assert.equal(existsSync(mcpResolved), true);

    assert.ok(Array.isArray(pluginJson.commands), "plugin.json must reference commands");
    assert.deepEqual(
      [...pluginJson.commands].sort(),
      [
        "./commands/luat-audit.md",
        "./commands/luat-bds.md",
        "./commands/luat-check.md",
        "./commands/luat-contract.md",
        "./commands/luat-fintech.md",
        "./commands/luat-hs.md",
        "./commands/luat-search.md",
        "./commands/luat-thutuc.md",
        "./commands/luat-tmdt.md",
        "./commands/luat-verify.md",
        "./commands/luat-yte.md",
      ]
    );
    for (const cmdRel of pluginJson.commands) {
      const resolved = resolve(PLUGIN_ROOT, cmdRel);
      assert.ok(
        isWithinDirectory(PLUGIN_ROOT, resolved),
        `Command path escapes plugin root: ${cmdRel}`
      );
      assert.equal(existsSync(resolved), true, `Missing referenced command: ${cmdRel}`);
    }
  });

  it("aligns .mcp.json with mcp/tools.json and mcp/configs/claude-code.json", () => {
    const mcpManifest = readMcpManifest();
    const referenceConfig = JSON.parse(readRepoText("mcp/configs/claude-code.json"));
    const pluginMcp = JSON.parse(readRepoText("connectors/claude-code-plugin/.mcp.json"));

    assert.deepEqual(pluginMcp, referenceConfig);
    const server = pluginMcp.mcpServers["dos-law"];
    assert.ok(server, "Missing dos-law entry in plugin .mcp.json");
    assert.equal(server.type, "http");
    assert.equal(server.url, mcpManifest.endpoint);
    assert.equal(server.url, "https://api.dos.ai/mcp/law");
    assert.equal(server.headers.Authorization, "Bearer ${DOS_API_KEY}");
    assert.equal(server.headers["MCP-Protocol-Version"], mcpManifest.protocolVersion);
    assert.equal(server.headers["MCP-Protocol-Version"], "2025-03-26");
  });

  it("validates slash commands (frontmatter, as_of_date, Canonical URIs, fail-closed checks, and 22 MCP tools)", () => {
    const mcpManifest = readMcpManifest();
    const canonicalToolNames = mcpManifest.tools.map((t) => t.name);
    assert.equal(canonicalToolNames.length, 25);

    const commandFiles = [
      "connectors/claude-code-plugin/commands/luat-search.md",
      "connectors/claude-code-plugin/commands/luat-verify.md",
      "connectors/claude-code-plugin/commands/luat-audit.md",
      "connectors/claude-code-plugin/commands/luat-check.md",
      "connectors/claude-code-plugin/commands/luat-hs.md",
      "connectors/claude-code-plugin/commands/luat-thutuc.md",
      "connectors/claude-code-plugin/commands/luat-contract.md",
      "connectors/claude-code-plugin/commands/luat-bds.md",
      "connectors/claude-code-plugin/commands/luat-fintech.md",
      "connectors/claude-code-plugin/commands/luat-yte.md",
      "connectors/claude-code-plugin/commands/luat-tmdt.md",
    ];

    const combinedText = commandFiles
      .map((relPath) => {
        const raw = readRepoText(relPath);
        const fmBlock = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
        assert.ok(fmBlock, `${relPath} must start with YAML frontmatter`);
        assert.match(
          fmBlock[1],
          /^description:\s*"[^"\r\n]+"$/m,
          `${relPath} YAML description must be a strict quoted string`
        );
        assert.match(
          fmBlock[1],
          /^argument-hint:\s*"[^"\r\n]+"$/m,
          `${relPath} YAML argument-hint must be a strict quoted string`
        );
        const { frontmatter, body } = extractYamlFrontmatter(raw, relPath);
        assert.equal(typeof frontmatter.description, "string");
        assert.ok(frontmatter.description.trim().length > 20, `${relPath} needs clear description`);
        assert.equal(typeof frontmatter["argument-hint"], "string");
        assert.ok(
          frontmatter["argument-hint"].includes("--as-of YYYY-MM-DD"),
          `${relPath} argument-hint should document --as-of YYYY-MM-DD`
        );
        assert.ok(body.includes("as_of_date"), `${relPath} must enforce as_of_date`);
        assert.ok(
          body.includes("vn/{doc_type}/{year}/{normalized_number}"),
          `${relPath} must document Canonical ELI/AKN URI grammar`
        );
        assert.ok(
          body.includes("check_effectiveness") && body.includes("verify_citation"),
          `${relPath} must require check_effectiveness and verify_citation`
        );
        assert.ok(
          body.includes("insufficient_evidence") && body.includes("official_url"),
          `${relPath} must enforce fail-closed handling on insufficient_evidence and surface official_url`
        );
        return raw;
      })
      .join("\n");

    for (const toolName of canonicalToolNames) {
      assert.ok(
        combinedText.includes(toolName),
        `Slash commands missing canonical MCP tool from mcp/tools.json: ${toolName}`
      );
    }

    // luat-audit.md maps the entire 22-tool surface and Knowledge-vs-Execution gate
    const auditText = readRepoText("connectors/claude-code-plugin/commands/luat-audit.md");
    for (const toolName of canonicalToolNames) {
      assert.ok(
        auditText.includes(toolName),
        `luat-audit.md must align with canonical MCP tool: ${toolName}`
      );
    }
    assert.ok(auditText.includes("human_approved"));
    assert.ok(auditText.includes("tenant_org_id"));
    assert.equal(/\bAll 18\b/.test(auditText), false, "luat-audit.md must not retain stale 18-tool heading");

    // 4 new bilingual workflow commands (/luat-check, /luat-hs, /luat-thutuc, /luat-contract)
    const bilingualWorkflowCommands = [
      "connectors/claude-code-plugin/commands/luat-check.md",
      "connectors/claude-code-plugin/commands/luat-hs.md",
      "connectors/claude-code-plugin/commands/luat-thutuc.md",
      "connectors/claude-code-plugin/commands/luat-contract.md",
    ];
    for (const relPath of bilingualWorkflowCommands) {
      const content = readRepoText(relPath);
      for (const marker of [
        "VBHN",
        "official_source_disclaimer",
        "Not legal advice, not tax advice, and not professional advice",
        "không phải tư vấn pháp lý, không phải tư vấn thuế",
      ]) {
        assert.ok(content.includes(marker), `${relPath} missing required guardrail marker: ${marker}`);
      }
    }

    const checkText = readRepoText("connectors/claude-code-plugin/commands/luat-check.md");
    for (const marker of [
      "search_laws",
      "get_article",
      "get_law_as_of",
      "check_effectiveness",
      "verify_citation",
      "check_obligations",
      "human_approved",
      "assess_regulatory_impact",
      "search_precedents",
      "get_precedent",
      "search_templates",
      "get_template",
      "check_business_risk",
      "check_invoice_vendor_risk",
      "tenant_org_id",
    ]) {
      assert.ok(checkText.includes(marker), `luat-check.md missing required marker: ${marker}`);
    }

    const hsText = readRepoText("connectors/claude-code-plugin/commands/luat-hs.md");
    for (const marker of [
      "search_hs_codes",
      "get_hs_tariff",
      "^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$",
      "co_form",
      "source_doc_uri",
      "source_url",
      "MFN",
      "ATIGA",
      "EVFTA",
      "CPTPP",
      "RCEP",
      "VIFTA",
      "exchange_rate_vnd",
    ]) {
      assert.ok(hsText.includes(marker), `luat-hs.md missing required marker: ${marker}`);
    }

    const thutucText = readRepoText("connectors/claude-code-plugin/commands/luat-thutuc.md");
    for (const marker of [
      "search_procedures",
      "get_procedure",
      "https://dichvucong.gov.vn/",
      "^(?!.*\\.\\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$",
      "has_drift_alert",
      "drift_alert === true",
      "drift_severity",
      "drift_message",
      "doc_uri: null",
    ]) {
      assert.ok(thutucText.includes(marker), `luat-thutuc.md missing required marker: ${marker}`);
    }

    const contractText = readRepoText("connectors/claude-code-plugin/commands/luat-contract.md");
    for (const marker of [
      "examples/word-addin/playbooks/vn-corporate-tech-game.json",
      "nda",
      "saas",
      "cross_border_licensing",
      "fct_tax",
      "pdpa",
      "ip_ownership",
      "governing_law_arbitration",
      "compare_versions",
      "get_related_laws",
      "get_law_as_of",
      "91/2025/QH15",
      "356/2025/NĐ-CP",
    ]) {
      assert.ok(contractText.includes(marker), `luat-contract.md missing required marker: ${marker}`);
    }

    // 4 new Wave v0.53.0 Vietnam enterprise vertical slash commands (/luat-bds, /luat-fintech, /luat-yte, /luat-tmdt)
    const verticalWorkflowCommands = [
      "connectors/claude-code-plugin/commands/luat-bds.md",
      "connectors/claude-code-plugin/commands/luat-fintech.md",
      "connectors/claude-code-plugin/commands/luat-yte.md",
      "connectors/claude-code-plugin/commands/luat-tmdt.md",
    ];
    for (const relPath of verticalWorkflowCommands) {
      const content = readRepoText(relPath);
      for (const marker of [
        "date_a <= date_b",
        "tenant_org_id",
        "VBHN",
        "official_source_disclaimer",
        "https://dichvucong.gov.vn/",
        "2.002043",
        "1.001193",
        "1.004602",
        "Enterprise Registration",
        "Birth Registration",
        "International Travel Business Licensing",
        "Not legal advice, not tax advice, and not professional advice",
        "not medical",
        "không phải tư vấn pháp lý, không phải tư vấn thuế",
        "không phải tư vấn y tế",
      ]) {
        assert.ok(content.includes(marker), `${relPath} missing required vertical guardrail marker: ${marker}`);
      }
      // Verify canonical #545 DVCQG codes are not swapped across titles
      assert.match(content, /`2\.002043`\s*=\s*Enterprise Registration/);
      assert.match(content, /`1\.001193`\s*=\s*Birth Registration/);
      assert.match(content, /`1\.004602`\s*=\s*International Travel Business Licensing/);
    }

    const bdsText = readRepoText("connectors/claude-code-plugin/commands/luat-bds.md");
    for (const marker of [
      "--developer domestic|fdi",
      "31/2024/QH15",
      "27/2023/QH15",
      "29/2023/QH15",
      "2024-08-01",
      "45/2013/QH13",
      "65/2014/QH13",
      "66/2014/QH13",
      "<= 5%",
      "<= 30%",
      "<= 70%",
      "<= 50%",
      "<= 95%",
      "Art. 48",
      "48/2024/QH15",
      "5,000,000 VND",
      "01/2021/NĐ-CP",
      "168/2025/NĐ-CP",
    ]) {
      assert.ok(bdsText.includes(marker), `luat-bds.md missing required marker: ${marker}`);
    }

    const fintechText = readRepoText("connectors/claude-code-plugin/commands/luat-fintech.md");
    for (const marker of [
      "52/2024/NĐ-CP",
      "101/2012/NĐ-CP",
      "14/2022/QH15",
      "11/2023/QĐ-TTg",
      "400M VND",
      "LVR",
      "STR",
      "2345/QĐ-NHNN",
      "10M/tx",
      "20M/day",
      "50/2024/TT-NHNN",
      "17/2024/TT-NHNN",
      "27/2025/TT-NHNN",
      "500M VND",
      "USD 1,000",
      "13/2023/NĐ-CP",
      "91/2025/QH15",
      "356/2025/NĐ-CP",
    ]) {
      assert.ok(fintechText.includes(marker), `luat-fintech.md missing required marker: ${marker}`);
    }

    const yteText = readRepoText("connectors/claude-code-plugin/commands/luat-yte.md");
    for (const marker of [
      "06/2011/TT-BYT",
      "15/2018/NĐ-CP",
      "Art. 27",
      "Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh",
      "98/2021/NĐ-CP",
      "07/2023/NĐ-CP",
      "Class A & B",
      "Class C & D",
      "44/2024/QH15",
      "16/2012/QH13",
      "chữa bệnh",
      "has_drift_alert",
    ]) {
      assert.ok(yteText.includes(marker), `luat-yte.md missing required marker: ${marker}`);
    }

    const tmdtText = readRepoText("connectors/claude-code-plugin/commands/luat-tmdt.md");
    for (const marker of [
      "117/2025/NĐ-CP",
      "252/2026/NĐ-CP",
      "vn/nd/2026/252-nd-cp",
      "Art. 74(3)(a)–(b), (d)",
      "Art. 44(2)(b)",
      "Art. 24(2)",
      "Art. 24(3)(a)",
      "126/2020/NĐ-CP",
      "91/2022/NĐ-CP",
      "122/2025/QH15",
      "vn/luat/2025/122-2025-qh15",
      "248/2026/NĐ-CP",
      "vn/nd/2026/248-nd-cp",
      "Art. 53",
      "2027-06-30",
      "2025-07-01",
      "`goods`",
      "`services`",
      "`transport_or_attached_services`",
      "`resident`",
      "`non_resident`",
      "`corporate`",
      "52/2013/NĐ-CP",
      "85/2021/NĐ-CP",
      "19/2023/QH15",
      "70/2025/NĐ-CP",
      "2025-06-01",
      "254/2026/NĐ-CP",
      "108/2025/QH15",
      "/v1/law/risk/invoice-check",
    ]) {
      assert.ok(tmdtText.includes(marker), `luat-tmdt.md missing required marker: ${marker}`);
    }
    // Verify exact Decree 117/2025/NĐ-CP / 252/2026/NĐ-CP VAT + PIT withholding table rates
    assert.match(tmdtText, /\|\s*`goods`\s*\|\s*\*\*1%\*\*\s*\|\s*\*\*0\.5%\*\*\s*\|\s*\*\*1%\*\*\s*\|/);
    assert.match(tmdtText, /\|\s*`services`\s*\|\s*\*\*5%\*\*\s*\|\s*\*\*2%\*\*\s*\|\s*\*\*5%\*\*\s*\|/);
    assert.match(
      tmdtText,
      /\|\s*`transport_or_attached_services`\s*\|\s*\*\*3%\*\*\s*\|\s*\*\*1\.5%\*\*\s*\|\s*\*\*2%\*\*\s*\|/
    );

    // Strict Ruby YAML.safe_load verification on all 11 Claude Code plugin command frontmatters when Ruby is available
    const rubyBin = findRubyBinary();
    if (rubyBin) {
      const rubyScript = `
        require "yaml"
        require "json"
        files = Dir["connectors/claude-code-plugin/commands/*.md"].sort
        raise "Expected 11 command files, got #{files.length}" unless files.length == 11
        parsed = files.map do |f|
          raw = File.read(f, encoding: "UTF-8")
          parts = raw.split(/^---\\s*$/, 3)
          raise "Missing YAML frontmatter in #{f}" unless parts.length >= 3
          doc = YAML.safe_load(parts[1])
          raise "Invalid YAML mapping in #{f}" unless doc.is_a?(Hash)
          raise "Empty description in #{f}" unless doc["description"].is_a?(String) && !doc["description"].strip.empty?
          raise "Empty argument-hint in #{f}" unless doc["argument-hint"].is_a?(String) && !doc["argument-hint"].strip.empty?
          f
        end
        puts JSON.generate(parsed)
      `;
      const out = execFileSync(rubyBin, ["-e", rubyScript], {
        cwd: REPO_ROOT,
        encoding: "utf8",
      }).trim();
      assert.deepEqual(JSON.parse(out), [...commandFiles].sort());
    }
  });
});

describe("AI coding rule packs (connectors/ai-rules/)", () => {
  it("contains only the expected rule pack files", () => {
    const actualFiles = collectFilesRecursive(AI_RULES_ROOT);
    assert.deepEqual(actualFiles, [...EXPECTED_AI_RULE_FILES].sort());
  });

  it("validates Cursor .mdc YAML frontmatter (description, globs, alwaysApply: false) and content", () => {
    const relPath = "connectors/ai-rules/cursor/dos-law.mdc";
    const { frontmatter, body } = extractYamlFrontmatter(readRepoText(relPath), relPath);

    assert.equal(typeof frontmatter.description, "string");
    assert.ok(frontmatter.description.trim().length >= 20);
    assert.equal(typeof frontmatter.globs, "string");
    assert.ok(frontmatter.globs.includes("md") && frontmatter.globs.includes("ts"));
    assert.strictEqual(frontmatter.alwaysApply, false);

    assert.ok(body.includes("https://api.dos.ai/mcp/law"));
    assert.ok(body.includes("https://api.dos.ai/v1/law"));
    assert.ok(body.includes("https://luat.app/api-mcp"));
    assert.ok(body.includes("as_of_date"));
    assert.ok(body.includes("vn/{doc_type}/{year}/{normalized_number}"));
    assert.ok(body.includes("human_approved"));
    assert.ok(body.includes("tenant_org_id"));
  });

  it("validates Windsurf rule YAML frontmatter and required invariants", () => {
    const relPath = "connectors/ai-rules/windsurf/dos-law.md";
    const { frontmatter, body } = extractYamlFrontmatter(readRepoText(relPath), relPath);

    assert.ok(
      ["model_decision", "always_on", "glob", "manual"].includes(frontmatter.trigger),
      `Unexpected Windsurf trigger: ${String(frontmatter.trigger)}`
    );
    assert.equal(typeof frontmatter.description, "string");
    assert.ok(frontmatter.description.trim().length >= 20);
    assert.ok(body.includes("https://api.dos.ai/mcp/law"));
    assert.ok(body.includes("https://api.dos.ai/v1/law"));
    assert.ok(body.includes("as_of_date"));
  });

  it("aligns all 4 AI rule packs with the exact 22 tools in mcp/tools.json, HS/TTHC/VBHN guardrails, and bilingual disclaimers", () => {
    const canonicalToolNames = readMcpManifest().tools.map((t) => t.name);
    assert.equal(canonicalToolNames.length, 25);
    const ruleFiles = [
      "connectors/ai-rules/cursor/dos-law.mdc",
      "connectors/ai-rules/windsurf/dos-law.md",
      "connectors/ai-rules/copilot/copilot-instructions.md",
      "connectors/ai-rules/CLAUDE.md",
    ];

    for (const relPath of ruleFiles) {
      const content = readRepoText(relPath);
      for (const toolName of canonicalToolNames) {
        assert.ok(
          content.includes(toolName),
          `${relPath} missing canonical MCP tool from mcp/tools.json: ${toolName}`
        );
      }
      assert.equal(
        /\b1[56]\s+(?:free|MCP)\s+tools?\b/i.test(content),
        false,
        `${relPath} contains stale 15/16 tool count`
      );
      for (const requiredMarker of [
        "https://api.dos.ai/mcp/law",
        "https://api.dos.ai/v1/law",
        "https://luat.app/api-mcp",
        "${DOS_API_KEY}",
        "as_of_date",
        "vn/{doc_type}/{year}/{normalized_number}",
        "version_id",
        "official_url",
        "insufficient_evidence",
        "human_approved",
        "source_version_ids",
        "tenant_org_id",
        "17 Free / 5 Paid",
        "21 Read-Only / 1 Write",
        "^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$",
        "^(?!.*\\.\\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$",
        "co_form",
        "source_doc_uri",
        "source_url",
        "https://dichvucong.gov.vn/",
        "has_drift_alert",
        "drift_alert === true",
        "drift_severity",
        "drift_message",
        "VBHN",
        "official_source_disclaimer",
        "curated:<slug>",
        "docx_download_path",
        "date_a <= date_b",
        "20 Agent Skills",
        "/dos-law:luat-bds",
        "/dos-law:luat-fintech",
        "/dos-law:luat-yte",
        "/dos-law:luat-tmdt",
        "2.002043",
        "1.001193",
        "1.004602",
        "31/2024/QH15",
        "29/2023/QH15",
        "52/2024/NĐ-CP",
        "14/2022/QH15",
        "2345/QĐ-NHNN",
        "27/2025/TT-NHNN",
        "06/2011/TT-BYT",
        "15/2018/NĐ-CP",
        "98/2021/NĐ-CP",
        "44/2024/QH15",
        "16/2012/QH13",
        "117/2025/NĐ-CP",
        "252/2026/NĐ-CP",
        "Art. 44(2)(b)",
        "Art. 24(2)",
        "122/2025/QH15",
        "248/2026/NĐ-CP",
        "Art. 53",
        "2027-06-30",
        "19/2023/QH15",
        "254/2026/NĐ-CP",
        "Not legal advice, not tax advice, and not professional advice",
        "not medical advice",
        "không phải tư vấn pháp lý, không phải tư vấn thuế",
        "không phải tư vấn y tế",
      ]) {
        assert.ok(content.includes(requiredMarker), `${relPath} missing required marker: ${requiredMarker}`);
      }
      assert.match(content, /`2\.002043`\s*=\s*Enterprise Registration/);
      assert.match(content, /`1\.001193`\s*=\s*Birth Registration/);
      assert.match(content, /`1\.004602`\s*=\s*International Travel Business Licensing/);
    }
  });
});

describe("Bilingual READMEs, link integrity, and boundary/secret hygiene", () => {
  it("verifies EN/VI language switchers and relative links across all 4 READMEs", () => {
    const pairs = [
      [
        "connectors/claude-code-plugin/README.md",
        "connectors/claude-code-plugin/README.vi.md",
        [
          "/dos-law:luat-search",
          "/dos-law:luat-verify",
          "/dos-law:luat-audit",
          "/dos-law:luat-check",
          "/dos-law:luat-hs",
          "/dos-law:luat-thutuc",
          "/dos-law:luat-contract",
          "/dos-law:luat-bds",
          "/dos-law:luat-fintech",
          "/dos-law:luat-yte",
          "/dos-law:luat-tmdt",
          "20 Agent Skills",
          "252/2026/NĐ-CP",
          "122/2025/QH15",
          "248/2026/NĐ-CP",
          "2027-06-30",
          "date_a <= date_b",
          "2.002043",
          "1.001193",
          "1.004602",
          "claude --plugin-dir",
          "17 Free / 5 Paid",
          "21 Read-Only / 1 Write",
          "https://dichvucong.gov.vn/",
          "VBHN",
          "Not legal advice, not tax advice, and not professional advice",
          "not medical advice",
          "không phải tư vấn pháp lý, không phải tư vấn thuế",
          "không phải tư vấn y tế",
        ],
      ],
      [
        "connectors/ai-rules/README.md",
        "connectors/ai-rules/README.vi.md",
        [
          ".cursor/rules/dos-law.mdc",
          ".windsurf/rules/dos-law.md",
          ".github/copilot-instructions.md",
          "CLAUDE.md",
          "20 Agent Skills",
          "252/2026/NĐ-CP",
          "122/2025/QH15",
          "248/2026/NĐ-CP",
          "2027-06-30",
          "date_a <= date_b",
          "2.002043",
          "1.001193",
          "1.004602",
          "/dos-law:luat-bds",
          "/dos-law:luat-fintech",
          "/dos-law:luat-yte",
          "/dos-law:luat-tmdt",
          "17 Free / 5 Paid",
          "21 Read-Only / 1 Write",
          "search_hs_codes",
          "get_hs_tariff",
          "search_procedures",
          "get_procedure",
          "https://dichvucong.gov.vn/",
          "VBHN",
          "Not legal advice, not tax advice, and not professional advice",
          "not medical advice",
          "không phải tư vấn pháp lý, không phải tư vấn thuế",
          "không phải tư vấn y tế",
        ],
      ],
    ];

    const canonicalToolNames = readMcpManifest().tools.map((t) => t.name);

    for (const [enPath, viPath, requiredMarkers] of pairs) {
      const enText = readRepoText(enPath);
      const viText = readRepoText(viPath);

      assert.ok(enText.includes("(./README.vi.md)"), `${enPath} missing link to ./README.vi.md`);
      assert.ok(viText.includes("(./README.md)"), `${viPath} missing link to ./README.md`);

      for (const [docPath, text] of [
        [enPath, enText],
        [viPath, viText],
      ]) {
        for (const marker of requiredMarkers) {
          assert.ok(text.includes(marker), `${docPath} missing expected marker ${marker}`);
        }
        for (const linkTarget of extractLocalMarkdownLinks(text)) {
          const absTarget = resolve(dirname(join(REPO_ROOT, docPath)), linkTarget);
          assert.ok(
            isWithinDirectory(REPO_ROOT, absTarget),
            `Link in ${docPath} escapes repository root: ${linkTarget}`
          );
          assert.equal(
            existsSync(absTarget) && statSync(absTarget).isFile(),
            true,
            `Broken relative link in ${docPath}: ${linkTarget}`
          );
        }
      }
    }

    const aiRulesEn = readRepoText("connectors/ai-rules/README.md");
    const aiRulesVi = readRepoText("connectors/ai-rules/README.vi.md");
    assert.ok(aiRulesEn.includes("22 MCP tools"));
    assert.ok(aiRulesVi.includes("22 công cụ MCP"));
    assert.equal(/\b16\s+(?:MCP\s+tools|công cụ MCP)\b/i.test(aiRulesEn + "\n" + aiRulesVi), false);
    assert.ok(aiRulesEn.includes("Not legal advice, not tax advice, and not professional advice"));
    assert.ok(aiRulesVi.includes("không phải tư vấn pháp lý, không phải tư vấn thuế"));

    const pluginEn = readRepoText("connectors/claude-code-plugin/README.md");
    const pluginVi = readRepoText("connectors/claude-code-plugin/README.vi.md");
    assert.match(pluginEn, /`2\.002043`\s*=\s*Enterprise Registration/);
    assert.match(pluginEn, /`1\.001193`\s*=\s*Birth Registration/);
    assert.match(pluginEn, /`1\.004602`\s*=\s*International Travel Business Licensing/);
    assert.match(pluginVi, /`2\.002043`\s*=\s*Đăng ký thành lập doanh nghiệp/);
    assert.match(pluginVi, /`1\.001193`\s*=\s*Đăng ký khai sinh/);
    assert.match(pluginVi, /`1\.004602`\s*=\s*Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế/);
    const pluginDocs = [pluginEn, pluginVi];
    for (const docText of pluginDocs) {
      for (const toolName of canonicalToolNames) {
        assert.ok(docText.includes(toolName), `Plugin README missing MCP tool: ${toolName}`);
      }
      assert.equal(
        /\b(?:13|14|18|20)\s+(?:structured tools|Tools|công cụ)(?![\p{L}\p{N}_])/iu.test(docText),
        false,
        "Plugin README must not retain stale 13/14/18/20 tool counts"
      );
      assert.equal(
        /\b7\s+(?:fail-closed|lệnh slash command)\b/iu.test(docText),
        false,
        "Plugin README must not retain stale 7 slash command count"
      );
    }
    assert.equal(
      /\b3\s+slash command\b/i.test(aiRulesEn + "\n" + aiRulesVi),
      false,
      "AI Rules READMEs must not retain stale 3 slash command count"
    );
  });

  it("enforces zero retired host references, zero hardcoded secrets, zero misspelled MCP tools, and valid Canonical URIs", () => {
    const canonicalToolPattern = readMcpManifest()
      .tools.map((t) => t.name)
      .join("|");
    const forbiddenMistypedTools = [
      /\bsearch_law\b/,
      /\bget_articles\b/,
      /\bverify_citations\b/,
      /\bcheck_obligation\b/,
      /\bsubscribe_change\b/,
      /\bcheck_effectivity\b/,
      new RegExp(`\\bmcp__dos-law__(?!(?:${canonicalToolPattern})\\b)`),
    ];

    for (const relPath of ALL_DELIVERABLE_FILES) {
      const content = readRepoText(relPath);

      assert.equal(
        RETIRED_HOST_RE.test(content),
        false,
        `Retired host reference found in ${relPath}`
      );
      assert.equal(
        REAL_API_KEY_RE.test(content),
        false,
        `Potential real dos_sk_ API key found in ${relPath}`
      );
      assert.equal(
        REAL_WEBHOOK_SECRET_RE.test(content),
        false,
        `Potential real whsec_ webhook secret found in ${relPath}`
      );

      for (const match of content.matchAll(/Authorization["']?\s*:\s*["']?Bearer\s+([^\s"'`\\]+)/gi)) {
        const token = match[1];
        assert.ok(
          ALLOWED_BEARER_PLACEHOLDERS.has(token),
          `Disallowed Authorization Bearer token literal "${token}" in ${relPath}`
        );
      }
      assert.equal(
        /\bBearer\s+(?:dos_sk_[A-Za-z0-9]{10,}|sk-[A-Za-z0-9]{10,}|eyJ[A-Za-z0-9_-]{10,})/.test(content),
        false,
        `Potential hardcoded Bearer credential found in ${relPath}`
      );

      for (const badRe of forbiddenMistypedTools) {
        assert.equal(badRe.test(content), false, `Misspelled MCP tool (${badRe}) in ${relPath}`);
      }

      const malformedUris = findMalformedCanonicalUris(content);
      assert.deepEqual(
        malformedUris,
        [],
        `Malformed Canonical URI(s) in ${relPath}: ${JSON.stringify(malformedUris)}`
      );
    }
  });
});
