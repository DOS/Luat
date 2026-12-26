import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  auditFile,
  validateBundledJetBrainsAssets,
} from "../examples/jetbrains-mcp-kit/src/audit-file.mjs";
import { OFFLINE_PROCEDURE_FIXTURES } from "../examples/jetbrains-mcp-kit/src/dos-client.mjs";
import { CANONICAL_MCP_TOOLS } from "../examples/jetbrains-mcp-kit/src/mcp-config.mjs";
import {
  BILINGUAL_DISCLAIMER,
  formatVietnamIsoDate,
  redactSecrets,
  sanitizeDvcqgUrl,
  sanitizeLuatAppUrl,
  validateDosLawBaseUrl,
  validateDosMcpUrl,
} from "../examples/jetbrains-mcp-kit/src/security.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "jetbrains-mcp-kit");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const HARDCODED_SECRET_RE =
  /\bdos_sk_(?!REPLACE_ME\b|test_|mock_|loopback_|example|placeholder)[A-Za-z0-9]{16,}\b/;
const UNSAFE_DOM_RE = /\.innerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "README.md",
  "README.vi.md",
  "jetbrains/mcp.json",
  "jetbrains/external-tools/DOS_Law_Tools.xml",
  "jetbrains/live-templates/DOS_Law_Vietnamese_ELI.xml",
  "src/security.mjs",
  "src/parser.mjs",
  "src/dos-client.mjs",
  "src/mcp-config.mjs",
  "src/audit-file.mjs",
  "samples/compliance-notes.md",
  "samples/invoice-validator.ts",
  "test/jetbrains-mcp-kit.test.mjs",
];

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

// Stage A starter contract for Issue #568 (strictly disjoint to `examples/jetbrains-mcp-kit/`
// and `tests/jetbrains-mcp-kit.test.mjs`; `.github/workflows/ci.yml`, `examples/README.md`,
// `CHANGELOG.md`, and portal/GitBook sync are wired in Stage B release-wave Issue #570).
describe("examples/jetbrains-mcp-kit repo-level contract (Issue #568)", () => {
  it("contains all required starter files and valid zero-dependency package.json pinned at 0.53.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/jetbrains-mcp-kit/${rel}`
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "dos-law-jetbrains-mcp-kit");
    assert.equal(pkg.version, "0.53.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(
      Object.keys(pkg.dependencies || {}).length,
      0,
      "Starter must have zero runtime dependencies"
    );
    assert.equal(
      Object.keys(pkg.devDependencies || {}).length,
      0,
      "Starter must have zero devDependencies"
    );
  });

  it("matches canonical mcp/configs/jetbrains.json and all 22 tools in mcp/tools.json", () => {
    const canonicalMcpTools = JSON.parse(
      readFileSync(join(REPO_ROOT, "mcp", "tools.json"), "utf8")
    );
    const expectedToolNames = canonicalMcpTools.tools.map((t) => t.name);
    assert.equal(expectedToolNames.length, 22);
    assert.deepEqual(CANONICAL_MCP_TOOLS, expectedToolNames);

    const canonicalJetBrainsConfig = JSON.parse(
      readFileSync(join(REPO_ROOT, "mcp", "configs", "jetbrains.json"), "utf8")
    );
    const starterMcpConfig = JSON.parse(
      readFileSync(join(STARTER_DIR, "jetbrains", "mcp.json"), "utf8")
    );
    assert.deepEqual(starterMcpConfig, canonicalJetBrainsConfig);

    const assetsCheck = validateBundledJetBrainsAssets(STARTER_DIR);
    assert.equal(assetsCheck.valid, true, assetsCheck.errors.join("; "));
    assert.equal(assetsCheck.mcpToolCount, 22);

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");
    for (const toolName of expectedToolNames) {
      assert.ok(readmeEn.includes(toolName), `README.md must document MCP tool ${toolName}`);
      assert.ok(readmeVi.includes(toolName), `README.vi.md must document MCP tool ${toolName}`);
    }
  });

  it("enforces hygiene (zero retired hosts, hardcoded secrets, tenant_org_id, unsafe DOM, or obsolete TTHC codes) and bilingual disclaimers", () => {
    const files = collectFiles(STARTER_DIR);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host found in ${file}`);
      assert.ok(!TENANT_ORG_ID_RE.test(text), `tenant_org_id found in ${file}`);
      assert.ok(!HARDCODED_SECRET_RE.test(text), `Possible hardcoded secret found in ${file}`);
      assert.ok(!OBSOLETE_TTHC_CODE_RE.test(text), `Obsolete TTHC code found in ${file}`);
      if (/\.(?:mjs|js|ts|html)$/i.test(file)) {
        assert.ok(!UNSAFE_DOM_RE.test(text), `Unsafe DOM HTML injection API found in ${file}`);
      }
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");

    assert.ok(readmeEn.includes("./README.vi.md"), "README.md missing Vietnamese switcher");
    assert.ok(readmeVi.includes("./README.md"), "README.vi.md missing English switcher");

    for (const url of [
      "https://api.dos.ai/mcp/law",
      "https://api.dos.ai/v1/law",
      "https://luat.app/",
      "https://dichvucong.gov.vn/",
    ]) {
      assert.ok(readmeEn.includes(url), `README.md missing ${url}`);
      assert.ok(readmeVi.includes(url), `README.vi.md missing ${url}`);
    }

    assert.match(readmeEn, /Not legal advice/i);
    assert.match(readmeEn, /not tax advice/i);
    assert.match(readmeEn, /not professional advice/i);
    assert.match(readmeVi, /Không phải tư vấn pháp lý/i);
    assert.match(readmeVi, /tư vấn thuế/i);
    assert.match(readmeVi, /tư vấn chuyên môn/i);
  });

  it("enforces Issue #545 offline TTHC & superseded decree parity (01/2021/NĐ-CP -> 168/2025/NĐ-CP, 1.001193, 1.004602)", () => {
    assert.equal(OFFLINE_PROCEDURE_FIXTURES["1.001193"]?.name, "Đăng ký khai sinh");
    assert.equal(
      OFFLINE_PROCEDURE_FIXTURES["1.004602"]?.name,
      "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế"
    );

    const corpProc = OFFLINE_PROCEDURE_FIXTURES["2.002043"];
    assert.ok(corpProc);
    assert.equal(corpProc.has_drift_alert, true);
    const basis = corpProc.legal_bases.find((b) => b.doc_number === "01/2021/NĐ-CP");
    assert.ok(basis);
    assert.equal(basis.effectiveness_status, "expired");
    assert.equal(basis.drift_alert, true);
    assert.equal(basis.drift_severity, "expired");
    assert.match(basis.drift_message, /168\/2025\/NĐ-CP/);
  });

  it("runs offline sample file audits with URL allowlists, secret redaction, and Asia/Ho_Chi_Minh date default", async () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(validateDosMcpUrl("https://api.dos.ai/mcp/law"), "https://api.dos.ai/mcp/law");
    assert.equal(
      sanitizeLuatAppUrl("https://luat.app/law/vn/nd/2025/168-nd-cp"),
      "https://luat.app/law/vn/nd/2025/168-nd-cp"
    );
    assert.equal(sanitizeLuatAppUrl("https://evil.example.com/law"), null);
    assert.equal(
      sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home"),
      "https://dichvucong.gov.vn/p/home"
    );
    assert.equal(sanitizeDvcqgUrl("https://evil.example.com/p/home"), null);

    const redacted = redactSecrets("Bearer dos_sk_sample_123", ["dos_sk_sample_123"]);
    assert.ok(!redacted.includes("dos_sk_sample_123"));

    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");

    const mdReport = await auditFile({
      filePath: "samples/compliance-notes.md",
      workspaceDir: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(mdReport.mode, "offline_dry_run");
    assert.equal(mdReport.status, "action_required");
    assert.equal(mdReport.summary.errors, 0);
    assert.ok(mdReport.summary.superseded >= 1);
    assert.equal(mdReport.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(mdReport.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);
    assert.ok(mdReport.citations.some((c) => c.procedureCode === "1.001193"));
    assert.ok(mdReport.citations.some((c) => c.procedureCode === "1.004602"));
    assert.ok(mdReport.citations.some((c) => c.hsCode === "84713020"));
    assert.ok(mdReport.citations.some((c) => c.hsCode === "09012110"));
    assert.ok(mdReport.citations.some((c) => c.hsCode === "85171300"));

    const tsReport = await auditFile({
      filePath: "samples/invoice-validator.ts",
      workspaceDir: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(tsReport.status, "clean");
    assert.equal(tsReport.summary.errors, 0);
  });
});
