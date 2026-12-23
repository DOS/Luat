import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const EN_DISCLAIMER =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

const VI_DISCLAIMER =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

const EN_MARKDOWN_TARGETS = [
  "connectors/claude-code-plugin/README.md",
  "connectors/openai-apps/README.md",
  "connectors/directories/README.md",
];

const VI_MARKDOWN_TARGETS = [
  "connectors/claude-code-plugin/README.vi.md",
  "connectors/openai-apps/README.vi.md",
  "connectors/directories/README.vi.md",
];

const BILINGUAL_SKILL_TARGETS = [
  "skills/vn-tax-deadline-check/SKILL.md",
  "skills/vn-invoice-vendor-risk-check/SKILL.md",
  "skills/vn-hs-tariff/SKILL.md",
  "skills/vn-admin-procedures/SKILL.md",
];

const JSON_MANIFEST_TARGETS = [
  {
    path: "connectors/openai-apps/chatgpt-connector.json",
    fields: ["description", "system_instructions"],
  },
  {
    path: "connectors/openai-apps/apps-sdk-manifest.json",
    fields: ["description"],
  },
  {
    path: "connectors/directories/pulsemcp-listing.json",
    fields: ["description"],
  },
];

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_SECRET_RE = /\bdos_sk_[A-Za-z0-9]{20,}\b/;

function readUtf8(relPath) {
  const fullPath = join(REPO_ROOT, relPath);
  assert.ok(existsSync(fullPath), `Missing target file: ${relPath}`);
  return readFileSync(fullPath, "utf8");
}

function assertEnDisclaimer(text, label) {
  assert.ok(
    text.includes(EN_DISCLAIMER),
    `${label} must include the canonical English non-professional-advice disclaimer`
  );
  assert.match(text, /not legal advice/i, `${label} must state "not legal advice"`);
  assert.match(text, /not tax advice/i, `${label} must state "not tax advice"`);
  assert.match(text, /not professional advice/i, `${label} must state "not professional advice"`);
}

function assertViDisclaimer(text, label) {
  assert.ok(
    text.includes(VI_DISCLAIMER),
    `${label} must include the canonical Vietnamese non-professional-advice disclaimer`
  );
  assert.match(text, /không phải tư vấn pháp lý/i, `${label} must state "không phải tư vấn pháp lý"`);
  assert.match(text, /không phải tư vấn thuế/i, `${label} must state "không phải tư vấn thuế"`);
  assert.match(
    text,
    /không thay thế tư vấn chuyên môn/i,
    `${label} must state "không thay thế tư vấn chuyên môn"`
  );
}

describe("Store & directory non-professional-advice disclaimer parity (Issue #449)", () => {
  it("enforces English non-legal/non-tax/non-professional advice disclaimer in EN connector & directory READMEs", () => {
    for (const relPath of EN_MARKDOWN_TARGETS) {
      const content = readUtf8(relPath);
      assertEnDisclaimer(content, relPath);
    }
  });

  it("enforces Vietnamese non-legal/non-tax/non-professional advice disclaimer in VI connector & directory READMEs", () => {
    for (const relPath of VI_MARKDOWN_TARGETS) {
      const content = readUtf8(relPath);
      assertViDisclaimer(content, relPath);
    }
  });

  it("enforces bilingual EN + VI disclaimers in high-sensitivity tax and e-invoice risk SKILL.md files", () => {
    for (const relPath of BILINGUAL_SKILL_TARGETS) {
      const content = readUtf8(relPath);
      assertEnDisclaimer(content, relPath);
      assertViDisclaimer(content, relPath);
    }
  });

  it("enforces plain English disclaimer inside valid JSON directory & OpenAI manifests without breaking schema", () => {
    for (const { path: relPath, fields } of JSON_MANIFEST_TARGETS) {
      const raw = readUtf8(relPath);
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        assert.fail(`${relPath} is not valid JSON: ${err.message}`);
      }
      for (const field of fields) {
        assert.equal(
          typeof parsed[field],
          "string",
          `${relPath} field "${field}" must be a string`
        );
        assertEnDisclaimer(parsed[field], `${relPath}#${field}`);
      }
    }
  });

  it("keeps all disclaimer target files free of retired host references and hardcoded secrets", () => {
    const allTargets = [
      ...EN_MARKDOWN_TARGETS,
      ...VI_MARKDOWN_TARGETS,
      ...BILINGUAL_SKILL_TARGETS,
      ...JSON_MANIFEST_TARGETS.map((t) => t.path),
    ];

    for (const relPath of allTargets) {
      const content = readUtf8(relPath);
      assert.equal(
        RETIRED_HOST_RE.test(content),
        false,
        `${relPath} must not contain retired host reference`
      );
      assert.equal(
        REAL_SECRET_RE.test(content),
        false,
        `${relPath} must not contain a hardcoded real API key`
      );
    }
  });
});
