import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const CANONICAL_MCP_ENDPOINT = "https://api.dos.ai/mcp/law";
const CANONICAL_REST_BASE = "https://api.dos.ai/v1/law";
const DVCQG_ORIGIN = "https://dichvucong.gov.vn/";

const EN_DISCLAIMER =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

const VI_DISCLAIMER =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_SECRET_RE = /\bdos_sk_[A-Za-z0-9]{20,}\b/;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/i;

const STALE_COUNT_PATTERNS = [
  /\b11 canonical tools\b/i,
  /\b9 Free-tier\b/i,
  /\b16 Canonical (?:MCP )?Tools\b/i,
  /\b16-Tool Annotation Map\b/i,
  /(?<!\d)16 công cụ(?!\p{L})/iu,
];

const EXPECTED_PAID_TOOLS = [
  "check_obligations",
  "subscribe_changes",
  "assess_regulatory_impact",
  "check_business_risk",
  "check_invoice_vendor_risk",
];

const EXPECTED_WRITE_TOOLS = ["subscribe_changes"];

const EXPECTED_21_HS_REGIMES = [
  "MFN",
  "NORMAL",
  "EXPORT",
  "VAT",
  "SCT",
  "ATIGA",
  "ACFTA",
  "AJCEP",
  "VJEPA",
  "AKFTA",
  "AANZFTA",
  "AIFTA",
  "VKFTA",
  "VCFTA",
  "VN_EAEU",
  "CPTPP",
  "EVFTA",
  "UKVFTA",
  "RCEP",
  "AHKFTA",
  "VIFTA",
];

const EXPECTED_PROCEDURE_LEVELS = ["ministry", "province", "ward"];

const CONNECTOR_DIRS = [
  "connectors/gemini-extensions",
  "connectors/openai-apps",
  "connectors/claude",
];

function readUtf8(relPath) {
  const fullPath = join(REPO_ROOT, relPath);
  assert.ok(existsSync(fullPath), `Missing required file: ${relPath}`);
  return readFileSync(fullPath, "utf8");
}

function readJson(relPath) {
  const raw = readUtf8(relPath);
  try {
    return JSON.parse(raw);
  } catch (err) {
    assert.fail(`${relPath} is not valid JSON: ${err.message}`);
  }
}

function walkFiles(dirRel) {
  const results = [];
  const start = join(REPO_ROOT, dirRel);
  if (!existsSync(start)) return results;

  const stack = [start];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of readdirSync(current)) {
      const full = join(current, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        stack.push(full);
      } else if (st.isFile()) {
        results.push(relative(REPO_ROOT, full).replace(/\\/g, "/"));
      }
    }
  }
  return results.sort();
}

function assertHygiene(text, label) {
  assert.equal(RETIRED_HOST_RE.test(text), false, `${label} must not reference retired law.dos.ai`);
  assert.equal(REAL_SECRET_RE.test(text), false, `${label} must not contain a hardcoded real API key`);
  assert.equal(TENANT_ORG_ID_RE.test(text), false, `${label} must not expose tenant_org_id`);
  for (const re of STALE_COUNT_PATTERNS) {
    assert.equal(re.test(text), false, `${label} contains stale tool count matching ${re}`);
  }
}

function assertAll22ToolsMentioned(text, canonicalTools, label) {
  for (const toolName of canonicalTools) {
    assert.ok(
      text.includes(`\`${toolName}\``) || text.includes(`"${toolName}"`),
      `${label} is missing canonical MCP tool reference: ${toolName}`
    );
  }
}

function assertGuardrails(text, label) {
  assert.ok(text.includes(DVCQG_ORIGIN), `${label} must reference DVCQG provenance ${DVCQG_ORIGIN}`);
  assert.match(text, /has_drift_alert|drift_alert/i, `${label} must enforce legal-basis drift alerts`);
  assert.match(text, /fail[- ]closed/i, `${label} must specify fail-closed handling`);
  assert.match(text, /VBHN/i, `${label} must include VBHN primary-source separation guidance`);
  assert.match(
    text,
    /operative_amending_acts/i,
    `${label} must distinguish operative_amending_acts from VBHN references`
  );
}

describe("22-MCP Connector Parity: Gemini CLI Extension, OpenAI Apps SDK & Claude Desktop (#535)", () => {
  const mcpManifest = readJson("mcp/tools.json");
  const canonicalTools = mcpManifest.tools.map((t) => t.name);
  const mcpToolMap = new Map(mcpManifest.tools.map((t) => [t.name, t]));

  it("confirms canonical mcp/tools.json defines 25 tools (20 Free / 5 Paid, 24 Read-Only / 1 Write)", () => {
    assert.equal(canonicalTools.length, 25);
    for (const toolName of [
      "search_hs_codes",
      "get_hs_tariff",
      "search_procedures",
      "get_procedure",
    ]) {
      assert.ok(mcpToolMap.has(toolName), `mcp/tools.json missing ${toolName}`);
    }
  });

  it("validates connectors/gemini-extensions/ manifests, GEMINI.md, and Vertex AI Gemini schema compatibility", () => {
    const geminiExt = readJson("connectors/gemini-extensions/gemini-extension.json");
    assert.equal(geminiExt.name, "dos-law");
    assert.equal(geminiExt.contextFileName, "GEMINI.md");
    assert.equal(geminiExt.mcpServers?.["dos-law"]?.httpUrl, CANONICAL_MCP_ENDPOINT);
    assert.ok(geminiExt.description.includes("25 structured tools"));
    assert.ok(geminiExt.description.includes("20 Free / 5 Paid"));
    assert.ok(geminiExt.description.includes("24 Read-Only / 1 Write"));
    assert.ok(geminiExt.description.includes(DVCQG_ORIGIN));
    assert.ok(geminiExt.description.includes(EN_DISCLAIMER));

    const geminiMd = readUtf8("connectors/gemini-extensions/GEMINI.md");
    assertHygiene(geminiMd, "connectors/gemini-extensions/GEMINI.md");
    assertAll22ToolsMentioned(geminiMd, canonicalTools, "connectors/gemini-extensions/GEMINI.md");
    assertGuardrails(geminiMd, "connectors/gemini-extensions/GEMINI.md");
    assert.ok(geminiMd.includes(EN_DISCLAIMER), "GEMINI.md must include canonical EN disclaimer");
    assert.ok(geminiMd.includes(VI_DISCLAIMER), "GEMINI.md must include canonical VI disclaimer");

    const vertexRaw = readUtf8("connectors/gemini-extensions/vertex-ai-tool.json");
    assertHygiene(vertexRaw, "connectors/gemini-extensions/vertex-ai-tool.json");
    assert.equal(
      vertexRaw.includes("additionalProperties"),
      false,
      "vertex-ai-tool.json must omit additionalProperties for Gemini compatibility"
    );
    const vertex = JSON.parse(vertexRaw);
    assert.equal(vertex.endpoints?.restBaseUrl, CANONICAL_REST_BASE);
    assert.equal(vertex.endpoints?.mcpStreamableHttpUrl, CANONICAL_MCP_ENDPOINT);
    assert.equal(vertex.guardrails?.dvcqgSourceUrlPrefix, DVCQG_ORIGIN);
    assert.equal(vertex.guardrails?.failClosedOnLegalBasisDrift, true);
    assert.equal(vertex.guardrails?.vbhnPrimarySourceCheckRequired, true);
    assert.equal(vertex.guardrails?.nonProfessionalAdviceDisclaimerRequired, true);
    assert.deepEqual(vertex.guardrails?.toolSummary, {
      total: 25,
      free: 20,
      paid: 5,
      readOnly: 24,
      write: 1,
    });
    assertGuardrails(vertex.systemInstruction ?? "", "vertex-ai-tool.json systemInstruction");
    assert.ok((vertex.systemInstruction ?? "").includes(EN_DISCLAIMER));
    assert.ok((vertex.description ?? "").includes(EN_DISCLAIMER));

    const decls = vertex.tools?.[0]?.functionDeclarations ?? [];
    assert.deepEqual(
      decls.map((d) => d.name),
      canonicalTools
    );
    assert.deepEqual(Object.keys(vertex.restOperationMap ?? {}), canonicalTools);

    const ALLOWED_GEMINI_STRING_FORMATS = new Set(["enum", "date-time"]);
    for (const decl of decls) {
      const canonicalTool = mcpToolMap.get(decl.name);
      assert.ok(canonicalTool, `Unknown tool in vertex-ai-tool.json: ${decl.name}`);
      assert.deepEqual(
        Object.keys(decl.parameters?.properties ?? {}).sort(),
        Object.keys(canonicalTool.inputSchema?.properties ?? {}).sort(),
        `vertex-ai-tool.json ${decl.name} parameter keys must match mcp/tools.json`
      );
      assert.deepEqual(
        [...(decl.parameters?.required ?? [])].sort(),
        [...(canonicalTool.inputSchema?.required ?? [])].sort(),
        `vertex-ai-tool.json ${decl.name} required parameters must match mcp/tools.json`
      );
      for (const [propName, propSchema] of Object.entries(decl.parameters?.properties ?? {})) {
        assert.equal(
          Boolean(propSchema?.enum && propSchema?.type !== "string"),
          false,
          `Gemini Schema.enum is only allowed for STRING type: ${decl.name}.${propName} has type=${propSchema?.type}`
        );
        if (propSchema?.type === "string" && propSchema?.format !== undefined) {
          assert.ok(
            ALLOWED_GEMINI_STRING_FORMATS.has(propSchema.format),
            `Gemini Schema STRING format must be enum or date-time: ${decl.name}.${propName} has format=${propSchema.format}`
          );
        }
      }
    }

    const declMap = new Map(decls.map((d) => [d.name, d]));
    assert.deepEqual(
      declMap.get("search_hs_codes")?.parameters?.properties?.regime?.enum,
      EXPECTED_21_HS_REGIMES
    );
    assert.equal(declMap.get("search_hs_codes")?.parameters?.properties?.level?.type, "integer");
    assert.equal(declMap.get("search_hs_codes")?.parameters?.properties?.level?.enum, undefined);
    assert.deepEqual(
      declMap.get("get_hs_tariff")?.parameters?.properties?.regime?.enum,
      EXPECTED_21_HS_REGIMES
    );
    assert.deepEqual(
      declMap.get("search_procedures")?.parameters?.properties?.level?.enum,
      EXPECTED_PROCEDURE_LEVELS
    );
    assert.equal(
      declMap.get("get_procedure")?.parameters?.properties?.code_or_slug?.pattern,
      mcpToolMap.get("get_procedure")?.inputSchema?.properties?.code_or_slug?.pattern
    );
  });

  it("validates connectors/openai-apps/ manifests for 22-tool parity (17 Free / 5 Paid, 21 Read-Only / 1 Write) & guardrails", () => {
    const appsSdk = readJson("connectors/openai-apps/apps-sdk-manifest.json");
    assert.equal(appsSdk.mcp?.endpoint, CANONICAL_MCP_ENDPOINT);
    assert.equal(appsSdk.guardrails?.dvcqg_source_url_prefix, DVCQG_ORIGIN);
    assert.equal(appsSdk.guardrails?.fail_closed_on_legal_basis_drift, true);
    assert.equal(appsSdk.guardrails?.vbhn_primary_source_check_required, true);
    assert.equal(appsSdk.guardrails?.non_professional_advice_disclaimer_required, true);
    assert.deepEqual(appsSdk.guardrails?.tool_summary, {
      total: 25,
      free: 20,
      paid: 5,
      read_only: 24,
      write: 1,
    });
    assert.deepEqual(
      appsSdk.tools.map((t) => t.name),
      canonicalTools
    );
    const freeTools = appsSdk.tools.filter((t) => t.tier === "free").map((t) => t.name);
    const paidTools = appsSdk.tools.filter((t) => t.tier === "paid").map((t) => t.name);
    const readOnlyTools = appsSdk.tools
      .filter((t) => t.annotations?.readOnlyHint === true)
      .map((t) => t.name);
    const writeTools = appsSdk.tools
      .filter((t) => t.annotations?.readOnlyHint === false)
      .map((t) => t.name);

    assert.equal(freeTools.length, 20);
    assert.deepEqual(paidTools, EXPECTED_PAID_TOOLS);
    assert.equal(readOnlyTools.length, 24);
    assert.deepEqual(writeTools, EXPECTED_WRITE_TOOLS);

    const chatgpt = readJson("connectors/openai-apps/chatgpt-connector.json");
    assert.equal(chatgpt.mcp?.server_url, CANONICAL_MCP_ENDPOINT);
    assert.equal(chatgpt.tools?.count, 25);
    assert.equal(chatgpt.tools?.free_count, 20);
    assert.equal(chatgpt.tools?.paid_count, 5);
    assert.deepEqual(chatgpt.tools?.all, canonicalTools);
    assert.equal(chatgpt.tools?.read_only?.length, 24);
    assert.deepEqual(chatgpt.tools?.write_requires_confirmation, EXPECTED_WRITE_TOOLS);
    assert.ok(chatgpt.description.includes(DVCQG_ORIGIN));
    assert.ok(chatgpt.description.includes(EN_DISCLAIMER));
    assertGuardrails(chatgpt.system_instructions, "chatgpt-connector.json system_instructions");
    assert.ok(chatgpt.system_instructions.includes(EN_DISCLAIMER));

    const responsesMcp = readJson("connectors/openai-apps/responses-mcp.json");
    assert.equal(responsesMcp.server_url, CANONICAL_MCP_ENDPOINT);
    assert.deepEqual(responsesMcp.allowed_tools, canonicalTools);
    assert.equal(responsesMcp.require_approval?.never?.tool_names?.length, 24);
    assert.deepEqual(responsesMcp.require_approval?.always?.tool_names, EXPECTED_WRITE_TOOLS);
  });

  it("validates connectors/claude/ config template and bilingual READMEs for 22-tool parity", () => {
    const claudeDesktop = readJson("connectors/claude/claude-desktop-config.json");
    const serverCfg = claudeDesktop.mcpServers?.["dos-law"];
    assert.equal(serverCfg?.type, "http");
    assert.equal(serverCfg?.url, CANONICAL_MCP_ENDPOINT);
    assert.equal(serverCfg?.headers?.Authorization, "Bearer ${DOS_API_KEY}");
    assert.equal(serverCfg?.headers?.["MCP-Protocol-Version"], "2025-03-26");

    const canonicalClaudeDesktop = readJson("mcp/configs/claude-desktop.json");
    assert.deepEqual(claudeDesktop, canonicalClaudeDesktop);
  });

  it("validates bilingual EN/VI READMEs across all three connector directories", () => {
    const readmePairs = [
      ["connectors/gemini-extensions/README.md", "./README.vi.md", EN_DISCLAIMER],
      ["connectors/gemini-extensions/README.vi.md", "./README.md", VI_DISCLAIMER],
      ["connectors/openai-apps/README.md", "./README.vi.md", EN_DISCLAIMER],
      ["connectors/openai-apps/README.vi.md", "./README.md", VI_DISCLAIMER],
      ["connectors/claude/README.md", "./README.vi.md", EN_DISCLAIMER],
      ["connectors/claude/README.vi.md", "./README.md", VI_DISCLAIMER],
    ];

    for (const [relPath, expectedSwitcher, expectedDisclaimer] of readmePairs) {
      const content = readUtf8(relPath);
      assertHygiene(content, relPath);
      assert.ok(content.includes(expectedSwitcher), `${relPath} missing language switcher ${expectedSwitcher}`);
      assert.ok(content.includes(expectedDisclaimer), `${relPath} missing canonical disclaimer`);
      assertAll22ToolsMentioned(content, canonicalTools, relPath);
      assertGuardrails(content, relPath);
    }
  });

  it("enforces clean hygiene across every file in all three connector directories", () => {
    const allFiles = CONNECTOR_DIRS.flatMap((dir) => walkFiles(dir));
    assert.ok(allFiles.length >= 13, `Expected at least 13 connector files, got ${allFiles.length}`);
    for (const relPath of allFiles) {
      assertHygiene(readUtf8(relPath), relPath);
    }
  });
});
