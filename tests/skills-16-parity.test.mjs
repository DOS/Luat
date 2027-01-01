import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SKILLS_DIR = join(REPO_ROOT, "skills");
const MCP_TOOLS_PATH = join(REPO_ROOT, "mcp/tools.json");

const EXPECTED_16_SKILLS = [
  "vn-admin-procedures",
  "vn-citation-verify",
  "vn-cloud-drive-legal-audit",
  "vn-compliance-check",
  "vn-contract-review",
  "vn-customs-co-audit",
  "vn-hr-bhxh-41-2024",
  "vn-hs-tariff",
  "vn-invoice-vendor-risk-check",
  "vn-labor-hr-check",
  "vn-law-research",
  "vn-legal-templates",
  "vn-precedent-research",
  "vn-regulatory-impact",
  "vn-statutory-calendar",
  "vn-tax-deadline-check",
];

const NEW_4_SKILLS = [
  "vn-customs-co-audit",
  "vn-hr-bhxh-41-2024",
  "vn-statutory-calendar",
  "vn-cloud-drive-legal-audit",
];

const EN_DISCLAIMER =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

const VI_DISCLAIMER =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

describe("DOS/Luat 16 Vietnam Enterprise Agent Skills Parity (Issue #653)", () => {
  const mcpToolsJson = JSON.parse(readFileSync(MCP_TOOLS_PATH, "utf8"));
  const validToolNames = new Set(mcpToolsJson.tools.map((t) => t.name));

  it("exposes all 16 Agent Skill directories with valid YAML frontmatter, canonical api.dos.ai endpoints, and valid 22-tool MCP names", () => {
    assert.equal(validToolNames.size, 26);

    const actualDirs = readdirSync(SKILLS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    assert.ok(actualDirs.length >= 16, `Expected at least 16 skills, found ${actualDirs.length}`);
    for (const expected of EXPECTED_16_SKILLS) {
      assert.ok(actualDirs.includes(expected), `skills/ missing baseline skill '${expected}'`);
    }

    for (const dirName of EXPECTED_16_SKILLS) {
      const rel = `skills/${dirName}/SKILL.md`;
      const fullPath = join(REPO_ROOT, rel);
      assert.ok(existsSync(fullPath), `Missing ${rel}`);
      const content = readFileSync(fullPath, "utf8");

      const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
      assert.ok(fmMatch, `${rel} must start with YAML frontmatter`);
      const fm = fmMatch[1];
      const nameMatch = fm.match(/^name:\s*(.+)$/m);
      const descMatch = fm.match(/^description:\s*(.+)$/m);
      assert.equal(nameMatch?.[1]?.trim(), dirName, `${rel} frontmatter name mismatch`);
      assert.ok(Boolean(descMatch?.[1]?.trim()), `${rel} missing frontmatter description`);

      // Strict YAML single-line scalar hygiene: unquoted scalars containing ": " break YAML parsers
      // (mapping values are not allowed in this context — breaks `npx skills add` & YAML loaders).
      const rawDescVal = descMatch[1].trim();
      const isDoubleQuoted = rawDescVal.startsWith('"') && rawDescVal.endsWith('"') && rawDescVal.length >= 2;
      const isSingleQuoted = rawDescVal.startsWith("'") && rawDescVal.endsWith("'") && rawDescVal.length >= 2;
      if (!isDoubleQuoted && !isSingleQuoted) {
        assert.equal(
          /:\s/.test(rawDescVal) || rawDescVal.endsWith(":"),
          false,
          `${rel} unquoted YAML description contains ': ' mapping syntax — wrap description in double quotes`
        );
        assert.equal(
          /^[[\]{}*&!|>%@`]/.test(rawDescVal),
          false,
          `${rel} unquoted YAML description starts with YAML indicator character`
        );
      } else if (isDoubleQuoted) {
        // Ensure no unescaped double quotes inside the double-quoted YAML scalar
        const inner = rawDescVal.slice(1, -1).replace(/\\"/g, "");
        assert.equal(inner.includes('"'), false, `${rel} double-quoted YAML description contains unescaped quote`);
      }

      const toolsGroupMatch = descMatch[1].match(/MCP tools \(([^)]+)\)/);
      assert.ok(toolsGroupMatch, `${rel} frontmatter description must include 'MCP tools (...)'`);
      const listedTools = [...toolsGroupMatch[1].matchAll(/`([a-z][a-z0-9_]+)`/g)].map(
        (m) => m[1]
      );
      assert.ok(listedTools.length >= 2, `${rel} should list at least 2 MCP tools`);
      for (const toolName of listedTools) {
        assert.ok(validToolNames.has(toolName), `${rel} references unknown MCP tool '${toolName}'`);
      }

      assert.ok(content.includes("https://api.dos.ai/mcp/law"), `${rel} missing canonical MCP endpoint`);
      assert.equal(/\blaw\.dos\.ai\b/i.test(content), false, `${rel} references retired host law.dos.ai`);
      assert.equal(/dos_sk_[A-Za-z0-9]{16,}/.test(content), false, `${rel} leaked API key`);
    }
  });

  it("enforces @dos.ai/law@0.56.0 anchor, bilingual EN+VI disclaimers, and Closed-Core boundaries on the 4 new skills", () => {
    const toolSchemas = new Map(
      mcpToolsJson.tools.map((t) => [t.name, new Set(Object.keys(t.inputSchema?.properties || {}))])
    );
    for (const dirName of NEW_4_SKILLS) {
      const rel = `skills/${dirName}/SKILL.md`;
      const content = readFileSync(join(REPO_ROOT, rel), "utf8");

      assert.ok(content.includes("@dos.ai/law@0.56.0"), `${rel} must anchor @dos.ai/law@0.56.0`);
      assert.equal(content.includes("0.50.0"), false, `${rel} must not contain stale 0.50.0 anchor`);
      assert.ok(content.includes("https://api.dos.ai/v1/law"), `${rel} missing canonical REST v1 endpoint`);
      assert.ok(content.includes(EN_DISCLAIMER), `${rel} missing canonical EN non-legal/non-tax disclaimer`);
      assert.ok(content.includes(VI_DISCLAIMER), `${rel} missing canonical VI non-legal/non-tax disclaimer`);
      assert.ok(
        /never pass `tenant_org_id`|never pass `tenant_org_id` in/i.test(content),
        `${rel} must explicitly forbid client-supplied tenant_org_id`
      );
      assert.equal(
        content.includes('"social-insurance"'),
        false,
        `${rel} must use canonical domain slug "social_insurance", not "social-insurance"`
      );

      // Verify documented MCP tool call signatures only reference allowed inputSchema.properties
      for (const match of content.matchAll(/`([a-z][a-z0-9_]+)\(([^)`]+)\)`/g)) {
        const [, toolName, rawArgs] = match;
        const allowedProps = toolSchemas.get(toolName);
        if (!allowedProps) continue;
        // Strip bracketed array literals like ["a", "b"] before splitting top-level args
        const stripped = rawArgs.replace(/\[[^\]]*\]/g, "[]");
        for (const argPart of stripped.split(",")) {
          const argKeyMatch = argPart.trim().match(/^([a-z][a-z0-9_]*)(?:\s*:|$)/);
          if (!argKeyMatch) continue;
          const argKey = argKeyMatch[1];
          assert.ok(
            allowedProps.has(argKey),
            `${rel} documents invalid parameter '${argKey}' on MCP tool '${toolName}' (allowed: ${[...allowedProps].join(", ")})`
          );
        }
      }
    }
  });

  it("verifies vn-customs-co-audit covers all 21 tariff regimes, C/O matrix, cascading tax math, and fail-closed gates", () => {
    const content = readFileSync(join(SKILLS_DIR, "vn-customs-co-audit/SKILL.md"), "utf8");
    for (const marker of [
      "VNACCS/VCIS",
      "HOLD",
      "WARN",
      "ALLOW",
      "MFN",
      "NORMAL",
      "EXPORT",
      "VAT",
      "SCT",
      "ATIGA",
      "ACFTA",
      "AKFTA",
      "VKFTA",
      "AJCEP",
      "VJEPA",
      "AANZFTA",
      "AIFTA",
      "VCFTA",
      "VN_EAEU",
      "CPTPP",
      "EVFTA",
      "UKVFTA",
      "RCEP",
      "AHKFTA",
      "VIFTA",
      "Form D",
      "EUR.1",
      "POST /hs-codes/calculate",
      "import_duty_vnd",
      "sct_vnd",
      "vat_vnd",
      "48/2024/QH15",
      "SUBOPTIMAL_FTA_CHOICE",
      "https://dichvucong.gov.vn/",
      "VBHN",
      "Do NOT place non-preferential `MFN` or `NORMAL` shipments on `HOLD`",
    ]) {
      assert.ok(content.includes(marker), `vn-customs-co-audit missing required marker: ${marker}`);
    }
  });

  it("verifies vn-hr-bhxh-41-2024 covers Labor Code 45/2019, Decree 145/2020, Res 17/2022, BHXH 41/2024 cohorts & jurisdiction safety", () => {
    const content = readFileSync(join(SKILLS_DIR, "vn-hr-bhxh-41-2024/SKILL.md"), "utf8");
    for (const marker of [
      "45/2019/QH14",
      "145/2020/NĐ-CP",
      "17/2022/UBTVQH15",
      "58/2014/QH13",
      "41/2024/QH15",
      "2025-07-01",
      "full_time",
      "part_time",
      "enterprise_manager_no_salary",
      "household_business_owner",
      "2,340,000",
      "2,530,000",
      "2026-07-01",
      "73/2024/NĐ-CP",
      "161/2026/NĐ-CP",
      "180 days",
      "60 days",
      "30 days",
      "6 working days",
      "40 hours/month",
      "Art. 107(2)(b)",
      "Art. 108",
      "expired after `2022-12-31`",
      "date_a <= date_b",
      "200 hours/year",
      "45 days",
      "3 working days",
      "168/2025/NĐ-CP",
      "VBHN",
      'scope: "central"',
      "human_review_required: true",
    ]) {
      assert.ok(content.includes(marker), `vn-hr-bhxh-41-2024 missing required marker: ${marker}`);
    }
  });

  it("verifies vn-statutory-calendar covers Law 38/2019 -> 108/2025, Circular 80 Art. 86 rollover, 90-day FS, BHXH Art. 34(4) & RFC 5545 .ics", () => {
    const content = readFileSync(join(SKILLS_DIR, "vn-statutory-calendar/SKILL.md"), "utf8");
    for (const marker of [
      "38/2019/QH14",
      "108/2025/QH15",
      "Art. 52",
      "2026-07-01",
      "198/2025/QH15",
      "80/2021/TT-BTC",
      "vn/tt/2021/80-tt-btc#dieu_86",
      "88/2015/QH13",
      "Art. 29(3)",
      "90 days",
      "mandatory independent audit",
      "41/2024/QH15",
      "Art. 34(4)",
      "last day of the following month",
      "operational bank-settlement buffer",
      "254/2026/NĐ-CP",
      "168/2025/NĐ-CP",
      "RFC 5545",
      "CRLF",
      "75-octet",
      "Asia/Ho_Chi_Minh",
      "VTIMEZONE",
      "VALARM",
      "human_approved",
      "preliminary: true",
    ]) {
      assert.ok(content.includes(marker), `vn-statutory-calendar missing required marker: ${marker}`);
    }
  });

  it("verifies vn-cloud-drive-legal-audit enforces exact non-swapped #545 TTHC codes, VBHN separation, cloud credential isolation & SARIF/CSV hygiene", () => {
    const content = readFileSync(join(SKILLS_DIR, "vn-cloud-drive-legal-audit/SKILL.md"), "utf8");
    for (const marker of [
      ".docx",
      ".md",
      ".txt",
      "https://www.googleapis.com",
      "https://graph.microsoft.com",
      "GOOGLE_DRIVE_ACCESS_TOKEN",
      "SHAREPOINT_ACCESS_TOKEN",
      "@microsoft.graph.downloadUrl",
      "VBHN",
      "#545",
      "168/2025/NĐ-CP",
      "41/2024/QH15",
      "48/2024/QH15",
      "254/2026/NĐ-CP",
      "91/2025/QH15",
      "https://dichvucong.gov.vn/",
      "SARIF 2.1.0",
      "XXE",
      "CRC-32",
    ]) {
      assert.ok(content.includes(marker), `vn-cloud-drive-legal-audit missing required marker: ${marker}`);
    }
    // Verify canonical DVCQG TTHC codes are NEVER swapped
    assert.match(content, /2\.002043[\s\S]{0,120}Enterprise Establishment/i);
    assert.match(content, /1\.001193[\s\S]{0,80}Birth Registration/i);
    assert.match(content, /1\.004602[\s\S]{0,80}International Travel Business Licensing/i);
  });

  it("updates skills/README.md and skills/README.vi.md index tables and install commands to all 16 skills", () => {
    const readmeEn = readFileSync(join(SKILLS_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(SKILLS_DIR, "README.vi.md"), "utf8");

    assert.ok(readmeEn.includes("[Tiếng Việt](./README.vi.md)"));
    assert.ok(readmeVi.includes("[English](./README.md)"));

    for (const [label, md] of [
      ["skills/README.md", readmeEn],
      ["skills/README.vi.md", readmeVi],
    ]) {
      assert.ok(md.includes("@dos.ai/law@0.56.0"), `${label} must preserve @dos.ai/law@0.56.0 anchor`);
      assert.equal(/\b12 (?:skills|kỹ năng)\b/i.test(md), false, `${label} still has stale 12-skill count`);
      assert.match(md, /\b(?:16|20) (?:skills|kỹ năng)/i, `${label} must announce at least 16 skills`);
      const tableRows = md.split(/\r?\n/).filter((line) => line.startsWith("| **`vn-"));
      assert.ok(tableRows.length >= 16, `${label} expected at least 16 skill table rows, got ${tableRows.length}`);
      for (const skill of EXPECTED_16_SKILLS) {
        assert.ok(md.includes(`\`${skill}\``), `${label} missing ${skill}`);
        assert.ok(md.includes(`./${skill}/SKILL.md`), `${label} missing link to ./${skill}/SKILL.md`);
        assert.ok(md.includes(`--skill ${skill}`), `${label} npx skills add command missing --skill ${skill}`);
      }
      for (const row of tableRows) {
        const cols = row.split("|").map((c) => c.trim());
        const tools = [...(cols[3] || "").matchAll(/`([a-z][a-z0-9_]+)`/g)].map((m) => m[1]);
        assert.ok(tools.length >= 2, `${label} row missing tools: ${row}`);
        for (const tool of tools) {
          assert.ok(validToolNames.has(tool), `${label} lists unknown MCP tool '${tool}'`);
        }
      }
    }
  });
});
