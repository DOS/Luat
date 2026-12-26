import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SKILLS_DIR = join(REPO_ROOT, "skills");
const MCP_TOOLS_PATH = join(REPO_ROOT, "mcp/tools.json");

const EXPECTED_20_SKILLS = [
  "vn-admin-procedures",
  "vn-citation-verify",
  "vn-cloud-drive-legal-audit",
  "vn-compliance-check",
  "vn-contract-review",
  "vn-customs-co-audit",
  "vn-ecommerce-tax-117-2025",
  "vn-fintech-aml-52-2024",
  "vn-healthcare-cosmetics-dvcqg",
  "vn-hr-bhxh-41-2024",
  "vn-hs-tariff",
  "vn-invoice-vendor-risk-check",
  "vn-labor-hr-check",
  "vn-law-research",
  "vn-legal-templates",
  "vn-precedent-research",
  "vn-real-estate-land-31-2024",
  "vn-regulatory-impact",
  "vn-statutory-calendar",
  "vn-tax-deadline-check",
];

const NEW_4_VERTICAL_SKILLS = [
  "vn-real-estate-land-31-2024",
  "vn-fintech-aml-52-2024",
  "vn-healthcare-cosmetics-dvcqg",
  "vn-ecommerce-tax-117-2025",
];

const STANDARD_EN_DISCLAIMER =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

const STANDARD_VI_DISCLAIMER =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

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

describe("DOS/Luat 20 Vietnam Enterprise & Vertical Agent Skills Parity (Issue #678)", () => {
  const mcpToolsJson = JSON.parse(readFileSync(MCP_TOOLS_PATH, "utf8"));
  const validToolNames = new Set(mcpToolsJson.tools.map((t) => t.name));

  it("exposes all 20 Agent Skill directories with strict YAML frontmatter (Ruby YAML.safe_load + JS checks), canonical api.dos.ai endpoints, and valid 22-tool MCP names", () => {
    assert.equal(validToolNames.size, 26);

    const actualDirs = readdirSync(SKILLS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    assert.deepEqual(actualDirs, EXPECTED_20_SKILLS);
    assert.equal(actualDirs.length, 20);

    for (const dirName of EXPECTED_20_SKILLS) {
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

      // Strict YAML single-line scalar hygiene (breaks `npx skills add` & Ruby YAML.safe_load if violated)
      const rawDescVal = descMatch[1].trim();
      const isDoubleQuoted =
        rawDescVal.startsWith('"') && rawDescVal.endsWith('"') && rawDescVal.length >= 2;
      const isSingleQuoted =
        rawDescVal.startsWith("'") && rawDescVal.endsWith("'") && rawDescVal.length >= 2;
      if (NEW_4_VERTICAL_SKILLS.includes(dirName)) {
        assert.ok(
          isDoubleQuoted,
          `${rel} must double-quote its YAML frontmatter description scalar`
        );
      }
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
        const inner = rawDescVal.slice(1, -1).replace(/\\"/g, "");
        assert.equal(
          inner.includes('"'),
          false,
          `${rel} double-quoted YAML description contains unescaped quote`
        );
      }
      if (dirName === "vn-statutory-calendar" || dirName === "vn-ecommerce-tax-117-2025") {
        const unquotedDesc =
          isDoubleQuoted || isSingleQuoted ? rawDescVal.slice(1, -1) : rawDescVal;
        assert.ok(
          unquotedDesc.length <= 1024,
          `${rel} frontmatter description must be <= 1024 chars (got ${unquotedDesc.length})`
        );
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

      assert.ok(
        content.includes("https://api.dos.ai/mcp/law"),
        `${rel} missing canonical MCP endpoint`
      );
      assert.equal(
        /\blaw\.dos\.ai\b/i.test(content),
        false,
        `${rel} references retired host law.dos.ai`
      );
      assert.equal(/dos_sk_[A-Za-z0-9]{16,}/.test(content), false, `${rel} leaked API key`);
    }

    // Strict Ruby YAML.safe_load verification on all 20/20 SKILL.md frontmatters when Ruby is available
    const rubyBin = findRubyBinary();
    if (rubyBin) {
      const rubyScript = `
        require "yaml"
        require "json"
        files = Dir["skills/*/SKILL.md"].sort
        raise "Expected 20 skills, got #{files.length}" unless files.length == 20
        parsed = files.map do |f|
          raw = File.read(f, encoding: "UTF-8")
          parts = raw.split(/^---\\s*$/, 3)
          raise "Missing YAML frontmatter in #{f}" unless parts.length >= 3
          doc = YAML.safe_load(parts[1])
          raise "Invalid YAML mapping in #{f}" unless doc.is_a?(Hash)
          dir = File.basename(File.dirname(f))
          raise "Name mismatch in #{f}: #{doc['name']}" unless doc["name"] == dir
          raise "Empty description in #{f}" unless doc["description"].is_a?(String) && !doc["description"].strip.empty?
          doc["name"]
        end
        puts JSON.generate(parsed)
      `;
      const out = execFileSync(rubyBin, ["-e", rubyScript], {
        cwd: REPO_ROOT,
        encoding: "utf8",
      }).trim();
      assert.deepEqual(JSON.parse(out), EXPECTED_20_SKILLS);
    }
  });

  it("enforces @dos.ai/law@0.56.0 anchor, bilingual EN+VI disclaimers, Closed-Core hygiene, date_a <= date_b, #545 non-swapped codes & valid MCP args on the 4 new vertical skills", () => {
    const toolSchemas = new Map(
      mcpToolsJson.tools.map((t) => [t.name, new Set(Object.keys(t.inputSchema?.properties || {}))])
    );
    for (const dirName of NEW_4_VERTICAL_SKILLS) {
      const rel = `skills/${dirName}/SKILL.md`;
      const content = readFileSync(join(REPO_ROOT, rel), "utf8");

      assert.ok(content.includes("@dos.ai/law@0.56.0"), `${rel} must anchor @dos.ai/law@0.56.0`);
      assert.equal(content.includes("0.50.0"), false, `${rel} must not contain stale 0.50.0 anchor`);
      assert.equal(content.includes("0.52.0"), false, `${rel} must not contain stale 0.52.0 anchor`);
      assert.equal(content.includes("0.53.0"), false, `${rel} must not contain stale 0.53.0 anchor`);
      assert.equal(content.includes("0.54.0"), false, `${rel} must not contain stale 0.54.0 anchor`);
      assert.equal(content.includes("0.55.0"), false, `${rel} must not contain stale 0.55.0 anchor`);
      assert.ok(content.includes("https://api.dos.ai/v1/law"), `${rel} missing canonical REST v1 endpoint`);
      assert.ok(content.includes("HOLD"), `${rel} missing HOLD gate`);
      assert.ok(content.includes("WARN"), `${rel} missing WARN gate`);
      assert.ok(content.includes("ALLOW"), `${rel} missing ALLOW gate`);
      assert.ok(content.includes("date_a <= date_b"), `${rel} must enforce date_a <= date_b`);
      assert.ok(
        content.includes("human_review_required: true"),
        `${rel} must enforce human_review_required: true`
      );
      assert.ok(
        /never pass `tenant_org_id`/i.test(content),
        `${rel} must explicitly forbid client-supplied tenant_org_id`
      );
      assert.equal(
        /vn\/nd\/\d{4}\/\d+-\d{4}-nd-cp/.test(content),
        false,
        `${rel} must use canonical Decree URI form vn/nd/{year}/{num}-nd-cp (never vn/nd/{year}/{num}-{year}-nd-cp)`
      );
      assert.ok(content.includes("VBHN"), `${rel} must enforce VBHN primary-source separation`);
      assert.ok(content.includes("168/2025/NĐ-CP"), `${rel} missing #545 168/2025/NĐ-CP cutover`);
      assert.match(content, /2\.002043[\s\S]{0,120}Enterprise Establishment/i);
      assert.match(content, /1\.001193[\s\S]{0,80}Birth Registration/i);
      assert.match(content, /1\.004602[\s\S]{0,80}International Travel Business Licensing/i);

      if (dirName === "vn-healthcare-cosmetics-dvcqg") {
        assert.ok(
          content.includes("Not legal advice, not medical advice, not tax advice"),
          `${rel} missing EN non-legal/non-medical/non-tax disclaimer`
        );
        assert.ok(
          content.includes("không phải tư vấn pháp lý, không phải tư vấn y tế, không phải tư vấn thuế"),
          `${rel} missing VI non-legal/non-medical/non-tax disclaimer`
        );
      } else {
        assert.ok(
          content.includes(STANDARD_EN_DISCLAIMER),
          `${rel} missing canonical EN non-legal/non-tax disclaimer`
        );
        assert.ok(
          content.includes(STANDARD_VI_DISCLAIMER),
          `${rel} missing canonical VI non-legal/non-tax disclaimer`
        );
      }

      // Verify documented MCP tool call signatures only reference allowed inputSchema.properties
      for (const match of content.matchAll(/`([a-z][a-z0-9_]+)\(([^)`]+)\)`/g)) {
        const [, toolName, rawArgs] = match;
        const allowedProps = toolSchemas.get(toolName);
        if (!allowedProps) continue;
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

  it("verifies vn-real-estate-land-31-2024 covers 2024-08-01 triple-law cutover, 5%/30%/70%/50%/95% off-plan caps & Art. 48 non-cash", () => {
    const content = readFileSync(join(SKILLS_DIR, "vn-real-estate-land-31-2024/SKILL.md"), "utf8");
    for (const marker of [
      "31/2024/QH15",
      "27/2023/QH15",
      "29/2023/QH15",
      "43/2024/QH15",
      "45/2013/QH13",
      "65/2014/QH13",
      "66/2014/QH13",
      "2024-08-01",
      "5%",
      "30%",
      "70%",
      "50%",
      "95%",
      "Art. 23(5)",
      "Art. 25(1)",
      "Art. 25(3)",
      "Art. 48",
      "48/2024/QH15",
      "5,000,000 VND",
      'scope: "central"',
      "examples/vn-real-estate-land-law-compliance/src/cli.mjs",
    ]) {
      assert.ok(content.includes(marker), `vn-real-estate-land-31-2024 missing required marker: ${marker}`);
    }
  });

  it("verifies vn-fintech-aml-52-2024 covers AML 14/2022, 400M LVR/STR, Decree 52/2024, 10M/20M biometric, Circular 27/2025 EFT & PDPA 91/2025", () => {
    const content = readFileSync(join(SKILLS_DIR, "vn-fintech-aml-52-2024/SKILL.md"), "utf8");
    for (const marker of [
      "14/2022/QH15",
      "11/2023/QĐ-TTg",
      "400,000,000 VND",
      "400M VND",
      "52/2024/NĐ-CP",
      "101/2012/NĐ-CP",
      "2345/QĐ-NHNN",
      "50/2024/TT-NHNN",
      "17/2024/TT-NHNN",
      "10,000,000 VND",
      "20,000,000 VND",
      "10M/tx",
      "20M/day",
      "27/2025/TT-NHNN",
      "09/2023/TT-NHNN",
      'doc_uri: "vn/nd/2012/101-nd-cp"',
      'doc_uri: "vn/tt/2023/09-2023-tt-nhnn"',
      "2025-11-01",
      "500,000,000 VND",
      "USD 1,000",
      "13/2023/NĐ-CP",
      "vn/nd/2024/52-nd-cp",
      "vn/nd/2023/13-nd-cp",
      "91/2025/QH15",
      "356/2025/NĐ-CP",
      "2026-01-01",
      "https://www.sbv.gov.vn/",
      "examples/vn-fintech-aml-payments-compliance/src/cli.mjs",
      "does not yet enforce the `27/2025/TT-NHNN`",
    ]) {
      assert.ok(content.includes(marker), `vn-fintech-aml-52-2024 missing required marker: ${marker}`);
    }
  });

  it("verifies vn-healthcare-cosmetics-dvcqg covers Circular 06/2011, Decree 15/2018 + Art. 27 disclaimer, 98/2021 & 07/2023 A-D, Pharmacy 44/2024 & Ad Law 16/2012", () => {
    const content = readFileSync(
      join(SKILLS_DIR, "vn-healthcare-cosmetics-dvcqg/SKILL.md"),
      "utf8"
    );
    for (const marker of [
      "06/2011/TT-BYT",
      "09/2015/TT-BYT",
      "15/2018/NĐ-CP",
      "vn/nd/2018/15-nd-cp",
      "Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh",
      "Art. 27(2)",
      "ordinary_food",
      "health_supplement",
      "98/2021/NĐ-CP",
      "vn/nd/2021/98-nd-cp",
      "07/2023/NĐ-CP",
      "vn/nd/2023/07-nd-cp",
      "Class A / Class B",
      "Class C / Class D",
      "105/2016/QH13",
      "44/2024/QH15",
      "2025-07-01",
      "16/2012/QH13",
      "chữa bệnh",
      "https://dichvucong.gov.vn/",
      "https://moh.gov.vn/",
      "examples/vn-healthcare-cosmetics-dvcqg-compliance/src/cli.mjs",
    ]) {
      assert.ok(
        content.includes(marker),
        `vn-healthcare-cosmetics-dvcqg missing required marker: ${marker}`
      );
    }
  });

  it("verifies vn-ecommerce-tax-117-2025 covers 2026-07-01 cutover (117/2025 -> 252/2026 Art. 74(3), Ch. III Art. 44(2)(b) & Art. 24(2), 52/2013 & 85/2021 -> 122/2025 & 248/2026 Art. 53 to 2027-06-30), withholding matrix, corporate exclusion, 19/2023, 70/2025 & 254/2026 & Law 108/2025 Art. 52", () => {
    const content = readFileSync(join(SKILLS_DIR, "vn-ecommerce-tax-117-2025/SKILL.md"), "utf8");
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
      'doc_uri: "vn/nd/2025/117-nd-cp"',
      'doc_uri: "vn/luat/2019/38-2019-qh14"',
      'doc_uri: "vn/nd/2013/52-nd-cp"',
      "2025-07-01",
      "goods",
      "services",
      "transport_or_attached_services",
      "resident",
      "non_resident",
      "1%",
      "0.5%",
      "5%",
      "2%",
      "3%",
      "1.5%",
      "corporate",
      "52/2013/NĐ-CP",
      "85/2021/NĐ-CP",
      "19/2023/QH15",
      "70/2025/NĐ-CP",
      "254/2026/NĐ-CP",
      "108/2025/QH15",
      "Art. 52",
      "2026-01-01",
      "38/2019/QH14",
      "2026-07-01",
      "48/2024/QH15",
      "5,000,000 VND",
      "https://thuongmaidientu.gdt.gov.vn/",
      "https://hoadondientu.gdt.gov.vn/",
      "https://online.gov.vn/",
      "POST /risk/invoice-check",
      "examples/vn-ecommerce-platform-tax-compliance/src/cli.mjs",
    ]) {
      assert.ok(content.includes(marker), `vn-ecommerce-tax-117-2025 missing required marker: ${marker}`);
    }
    assert.equal(
      content.includes("Older offline"),
      false,
      "vn-ecommerce-tax-117-2025 must not retain temporary Stage A starter-scope caveat after Stage A merge"
    );
    assert.equal(
      content.includes("invoice-vendor-check"),
      false,
      "vn-ecommerce-tax-117-2025 must use canonical REST path /risk/invoice-check, not /risk/invoice-vendor-check"
    );

    const calendarContent = readFileSync(join(SKILLS_DIR, "vn-statutory-calendar/SKILL.md"), "utf8");
    for (const marker of [
      "252/2026/NĐ-CP",
      "vn/nd/2026/252-nd-cp",
      "Art. 74(3)(a)–(b), (d)",
      "Art. 24(2)",
      "Art. 24(3)(a)",
      "30/04",
      "31/07",
      "31/10",
      "31/01",
      "126/2020/NĐ-CP",
      "91/2022/NĐ-CP",
      "117/2025/NĐ-CP",
      "122/2025/QH15",
      "248/2026/NĐ-CP",
      "Art. 53",
      "2027-06-30",
      "2026-07-31",
      "2026-11-02",
    ]) {
      assert.ok(
        calendarContent.includes(marker),
        `vn-statutory-calendar missing 2026-07-01 cutover marker: ${marker}`
      );
    }
    assert.equal(
      calendarContent.includes("Older offline"),
      false,
      "vn-statutory-calendar must not retain temporary Stage A starter-scope caveat after Stage A merge"
    );
  });

  it("updates skills/README.md, skills/README.vi.md, site/llms.txt, and site/llms-full.txt to all 20 skills", () => {
    const readmeEn = readFileSync(join(SKILLS_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(SKILLS_DIR, "README.vi.md"), "utf8");
    const llmsTxt = readFileSync(join(REPO_ROOT, "site/llms.txt"), "utf8");
    const llmsFullTxt = readFileSync(join(REPO_ROOT, "site/llms-full.txt"), "utf8");

    assert.ok(readmeEn.includes("[Tiếng Việt](./README.vi.md)"));
    assert.ok(readmeVi.includes("[English](./README.md)"));

    for (const [label, md] of [
      ["skills/README.md", readmeEn],
      ["skills/README.vi.md", readmeVi],
    ]) {
      assert.ok(md.includes("@dos.ai/law@0.56.0"), `${label} must preserve @dos.ai/law@0.56.0 anchor`);
      assert.equal(/\b16 (?:skills|kỹ năng)\b/i.test(md), false, `${label} still has stale 16-skill count`);
      assert.match(md, /\b20 (?:skills|kỹ năng)/i, `${label} must announce 20 skills`);
      const tableRows = md.split(/\r?\n/).filter((line) => line.startsWith("| **`vn-"));
      assert.equal(tableRows.length, 20, `${label} expected 20 skill table rows`);
      for (const skill of EXPECTED_20_SKILLS) {
        assert.ok(md.includes(`\`${skill}\``), `${label} missing ${skill}`);
        assert.ok(md.includes(`./${skill}/SKILL.md`), `${label} missing link to ./${skill}/SKILL.md`);
        assert.ok(
          md.includes(`--skill ${skill}`),
          `${label} npx skills add command missing --skill ${skill}`
        );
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

    assert.ok(llmsTxt.includes("20 Agent Skills"), "site/llms.txt must announce 20 Agent Skills");
    assert.ok(
      llmsFullTxt.includes("20 Agent Skills"),
      "site/llms-full.txt must announce 20 Agent Skills"
    );
    for (const skill of NEW_4_VERTICAL_SKILLS) {
      assert.ok(llmsTxt.includes(`\`${skill}\``), `site/llms.txt missing ${skill}`);
      assert.ok(llmsFullTxt.includes(`\`${skill}\``), `site/llms-full.txt missing ${skill}`);
    }
    for (const cutoverMarker of ["252/2026/NĐ-CP", "122/2025/QH15", "248/2026/NĐ-CP", "2027-06-30"]) {
      assert.ok(readmeEn.includes(cutoverMarker), `skills/README.md missing ${cutoverMarker}`);
      assert.ok(readmeVi.includes(cutoverMarker), `skills/README.vi.md missing ${cutoverMarker}`);
      assert.ok(llmsFullTxt.includes(cutoverMarker), `site/llms-full.txt missing ${cutoverMarker}`);
    }
  });
});
