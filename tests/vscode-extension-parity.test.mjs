/**
 * Repo-level Contract & Parity Test Suite for `examples/vscode-extension` (Issue #675).
 *
 * Stage A disjoint scope: strictly touches `examples/vscode-extension/**` and
 * `tests/vscode-extension-parity.test.mjs`; Stage B release-wave Issue #679 wires this
 * test suite into `.github/workflows/ci.yml`, catalog docs, and the `0.52.0` -> `0.53.0` bump.
 *
 * Verifies:
 * - Zero-dependency manifest pinned at `0.54.0` (Apache-2.0, 6 manifested commands, SecretStorage-only auth)
 * - 1:1 parity with `mcp/tools.json` (all 22 MCP 2025-03-26 tools) & `docs/openapi-v1.yaml` (all 37 REST v1 ops)
 * - 1:1 parity of bundled VS Code & Cursor MCP configs with `mcp/configs/vscode.json` & `mcp/configs/cursor.json`
 * - `#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`, canonical DVCQG TTHC (`2.002043`, `1.001193`, `1.004602`),
 *   21-regime HS/FTA lookup, and VBHN non-operative warning
 * - Wave `v0.50.0`–`v0.52.0` superseded statutes (incl. point-in-time `38/2019/QH14` -> `108/2025/QH15` on `2026-07-01`)
 *   and all 4 Vietnam enterprise vertical diagnostics + Quick-Fix suggestions
 * - Strict hygiene (zero retired host, zero forbidden tenant field, zero real API keys, zero obsolete TTHC codes)
 *   and explicit plain EN & VI non-legal/non-medical/non-tax advice disclaimers.
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  HS_TARIFF_REGIMES,
  createDosLawClient,
  isAllowedEndpointUrl,
  redactSecrets,
  sanitizeDvcqgSourceUrl,
} from "../examples/vscode-extension/src/client.mjs";
import {
  BILINGUAL_DISCLAIMER,
  CANONICAL_TTHC_FIXTURES,
  DECREE_117_RATES,
  MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER,
  analyzeComplianceDocument,
  formatVietnamIsoDate,
  getCanonicalOfflineProcedure,
} from "../examples/vscode-extension/src/compliance-rules.mjs";
import {
  CANONICAL_MCP_TOOLS,
  CANONICAL_REST_OPERATIONS,
  DEFAULT_MCP_URL,
  MCP_PROTOCOL_VERSION,
  buildCursorMcpConfig,
  buildVsCodeMcpConfig,
  validateIdeMcpConfig,
  validateMcpUrl,
} from "../examples/vscode-extension/src/mcp-config.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const EXT_DIR = join(REPO_ROOT, "examples", "vscode-extension");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|example|placeholder|demo_)[A-Za-z0-9_-]{16,}/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;
const UNSAFE_DOM_RE = /\.innerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/;
const FORBIDDEN_COMMITTED_PATH_RE =
  /(?:^|\/)(?:node_modules|__pycache__|vendor|dist|build|target|bin|obj)\//i;

const REQUIRED_FILES = [
  "package.json",
  "README.md",
  "README.vi.md",
  "src/client.mjs",
  "src/mcp-config.mjs",
  "src/compliance-rules.mjs",
  "src/extension.mjs",
  "mcp/vscode.mcp.json",
  "mcp/cursor.mcp.json",
  "test/extension.test.mjs",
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

describe("examples/vscode-extension repo-level parity & compliance contract (Issue #675)", () => {
  it("ships all required files and valid zero-dependency package.json pinned at 0.54.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(existsSync(join(EXT_DIR, rel)), `Missing required file: examples/vscode-extension/${rel}`);
    }

    const pkg = JSON.parse(readFileSync(join(EXT_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "dos-law-vscode");
    assert.equal(pkg.version, "0.54.0");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.dependencies, undefined, "Extension must have zero runtime dependencies");
    assert.equal(pkg.devDependencies, undefined, "Extension must have zero devDependencies");
    assert.equal(pkg.contributes.commands.length, 6, "Must preserve 6 manifested commands");
    assert.equal(pkg.contributes.configuration.properties["dosLaw.baseUrl"].default, "https://api.dos.ai/v1/law");
    assert.equal(pkg.contributes.configuration.properties["dosLaw.baseUrl"].scope, "application");
    assert.equal(pkg.contributes.configuration.properties["dosLaw.mcpUrl"].default, "https://api.dos.ai/mcp/law");
    assert.equal(pkg.contributes.configuration.properties["dosLaw.mcpUrl"].scope, "application");
    assert.equal(pkg.contributes.configuration.properties["dosLaw.enableVerticalDiagnostics"].scope, "resource");
    assert.equal(pkg.contributes.configuration.properties["dosLaw.apiKey"], undefined);
  });

  it("matches mcp/tools.json (22 MCP 2025-03-26 tools), docs/openapi-v1.yaml (37 REST v1 ops), and canonical IDE MCP configs", () => {
    const mcpManifest = JSON.parse(readFileSync(join(REPO_ROOT, "mcp", "tools.json"), "utf8"));
    assert.equal(mcpManifest.protocolVersion, MCP_PROTOCOL_VERSION);
    assert.equal(mcpManifest.endpoint, DEFAULT_MCP_URL);

    const expectedTools = mcpManifest.tools.map((t) => t.name);
    assert.equal(expectedTools.length, 22);
    assert.deepEqual(CANONICAL_MCP_TOOLS, expectedTools);

    // Verify exact 37 REST v1 (operationId, method, path) tuples from docs/openapi-v1.yaml
    const openApiRaw = readFileSync(join(REPO_ROOT, "docs", "openapi-v1.yaml"), "utf8");
    const openApiEntries = [];
    let currentPath = null;
    let currentMethod = null;
    for (const line of openApiRaw.split(/\r?\n/)) {
      const pathMatch = line.match(/^  (\/[^:\s]+):\s*$/);
      if (pathMatch) {
        currentPath = pathMatch[1];
        currentMethod = null;
        continue;
      }
      const methodMatch = line.match(/^    (get|post|put|patch|delete):\s*$/i);
      if (methodMatch && currentPath) {
        currentMethod = methodMatch[1].toUpperCase();
        continue;
      }
      const opMatch = line.match(/^      operationId:\s+([A-Za-z0-9_]+)\s*$/);
      if (opMatch && currentPath && currentMethod) {
        openApiEntries.push({
          operationId: opMatch[1],
          method: currentMethod,
          path: currentPath,
        });
      }
    }
    assert.equal(openApiEntries.length, 37);
    assert.equal(CANONICAL_REST_OPERATIONS.length, 37);
    assert.deepEqual(
      CANONICAL_REST_OPERATIONS.map(({ operationId, method, path }) => ({
        operationId,
        method,
        path,
      })),
      openApiEntries
    );

    const client = createDosLawClient({ baseUrl: "https://api.dos.ai/v1/law" });
    for (const { operationId } of openApiEntries) {
      assert.equal(typeof client[operationId], "function", `createDosLawClient() missing method ${operationId}`);
    }

    // Verify bundled & generated VS Code / Cursor MCP configs match canonical repo configs 1:1
    const canonicalVsCode = JSON.parse(readFileSync(join(REPO_ROOT, "mcp", "configs", "vscode.json"), "utf8"));
    const canonicalCursor = JSON.parse(readFileSync(join(REPO_ROOT, "mcp", "configs", "cursor.json"), "utf8"));
    const bundledVsCode = JSON.parse(readFileSync(join(EXT_DIR, "mcp", "vscode.mcp.json"), "utf8"));
    const bundledCursor = JSON.parse(readFileSync(join(EXT_DIR, "mcp", "cursor.mcp.json"), "utf8"));

    assert.deepEqual(bundledVsCode, canonicalVsCode);
    assert.deepEqual(bundledCursor, canonicalCursor);
    assert.deepEqual(buildVsCodeMcpConfig(), canonicalVsCode);
    assert.deepEqual(buildCursorMcpConfig(), canonicalCursor);
    assert.equal(validateIdeMcpConfig(bundledVsCode, "vscode").valid, true);
    assert.equal(validateIdeMcpConfig(bundledCursor, "cursor").valid, true);

    // 21 HS tariff regimes parity
    assert.equal(HS_TARIFF_REGIMES.length, 21);
  });

  it("enforces strict hygiene and bilingual EN/VI non-legal/non-medical/non-tax advice disclaimers", () => {
    for (const fullPath of collectFiles(EXT_DIR)) {
      const rel = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
      assert.ok(!FORBIDDEN_COMMITTED_PATH_RE.test(rel), `Forbidden artifact committed: ${rel}`);
      const content = readFileSync(fullPath, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(content), `Retired host found in ${rel}`);
      assert.ok(!TENANT_ORG_ID_RE.test(content), `Server-bound tenant field found in ${rel}`);
      assert.equal(content.match(REAL_API_KEY_RE), null, `Possible real API key found in ${rel}`);
      assert.ok(!OBSOLETE_TTHC_CODE_RE.test(content), `Obsolete TTHC code found in ${rel}`);
      if (/\.(?:mjs|js|ts|html)$/i.test(fullPath)) {
        assert.ok(!UNSAFE_DOM_RE.test(content), `Unsafe DOM injection API found in ${rel}`);
      }
    }

    const readmeEn = readFileSync(join(EXT_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(EXT_DIR, "README.vi.md"), "utf8");
    assert.ok(readmeEn.includes("./README.vi.md"));
    assert.ok(readmeVi.includes("./README.md"));

    for (const toolName of CANONICAL_MCP_TOOLS) {
      assert.ok(readmeEn.includes(toolName), `README.md must document MCP tool ${toolName}`);
      assert.ok(readmeVi.includes(toolName), `README.vi.md must document MCP tool ${toolName}`);
    }

    for (const doc of [readmeEn, readmeVi]) {
      assert.ok(doc.includes("https://api.dos.ai/mcp/law"));
      assert.ok(doc.includes("https://api.dos.ai/v1/law"));
      assert.ok(doc.includes("https://luat.app/"));
      assert.ok(doc.includes("https://dichvucong.gov.vn/"));
      assert.ok(doc.includes("2.002043"));
      assert.ok(doc.includes("1.001193"));
      assert.ok(doc.includes("1.004602"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("VBHN"));
      assert.match(doc, /Not legal advice, not medical advice, not tax advice/i);
      assert.match(doc, /Không phải tư vấn pháp lý, không phải tư vấn y tế, không phải tư vấn thuế/i);
    }

    assert.match(BILINGUAL_DISCLAIMER.en, /Not legal advice, not medical advice, not tax advice/i);
    assert.match(BILINGUAL_DISCLAIMER.vi, /Không phải tư vấn pháp lý, không phải tư vấn y tế, không phải tư vấn thuế/i);
  });

  it("verifies #545 canonical DVCQG TTHC fixtures, SSRF guards, superseded statutes, and all 4 VN vertical diagnostics", () => {
    // #545 canonical DVCQG TTHC codes (never swapped)
    assert.equal(getCanonicalOfflineProcedure("2.002043")?.name, "Đăng ký thành lập công ty cổ phần");
    assert.equal(getCanonicalOfflineProcedure("1.001193")?.name, "Đăng ký khai sinh");
    assert.equal(
      getCanonicalOfflineProcedure("1.004602")?.name,
      "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế"
    );
    const basis01 = CANONICAL_TTHC_FIXTURES["2.002043"].legal_bases.find(
      (b) => b.doc_number === "01/2021/NĐ-CP"
    );
    assert.equal(basis01.effectiveness_status, "expired");
    assert.equal(basis01.drift_alert, true);
    assert.equal(basis01.drift_severity, "expired");
    assert.match(basis01.drift_message, /168\/2025\/NĐ-CP/);

    // Security invariants
    assert.equal(isAllowedEndpointUrl("https://api.dos.ai/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("https://evil.example/v1/law"), false);
    assert.equal(validateMcpUrl("https://api.dos.ai/mcp/law"), "https://api.dos.ai/mcp/law");
    assert.throws(() => validateMcpUrl("https://evil.example/mcp/law"));
    assert.equal(sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home"), "https://dichvucong.gov.vn/p/home");
    assert.equal(sanitizeDvcqgSourceUrl("https://evil.example/p/home"), null);
    assert.ok(!redactSecrets("Bearer dos_sk_mock_999999").includes("dos_sk_mock_999999"));
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");

    // All 7 required superseded statutes + point-in-time 38/2019 -> 108/2025 on 2026-07-01
    const allLegacyStatutes =
      "01/2021/NĐ-CP 45/2013/QH13 65/2014/QH13 66/2014/QH13 101/2012/NĐ-CP 58/2014/QH13 38/2019/QH14 04/VBHN-VPQH";
    const findingsPreJuly2026 = analyzeComplianceDocument(allLegacyStatutes, { asOfDate: "2026-06-30" });
    assert.equal(
      findingsPreJuly2026.filter((f) => f.code === "SUPERSEDED_STATUTE").length,
      6,
      "38/2019/QH14 must NOT be flagged as expired before 2026-07-01"
    );
    const findingsOnJuly2026 = analyzeComplianceDocument(allLegacyStatutes, { asOfDate: "2026-07-01" });
    const replacements = findingsOnJuly2026
      .filter((f) => f.code === "SUPERSEDED_STATUTE")
      .map((f) => f.quickFix.replacement)
      .sort();
    assert.deepEqual(replacements, [
      "108/2025/QH15",
      "168/2025/NĐ-CP",
      "27/2023/QH15",
      "29/2023/QH15",
      "31/2024/QH15",
      "41/2024/QH15",
      "52/2024/NĐ-CP",
    ]);
    assert.ok(findingsOnJuly2026.some((f) => f.code === "CONSOLIDATED_VBHN_NOTICE"));

    // 4 Vietnam Enterprise Verticals
    const verticalBlob = [
      "Hợp đồng căn hộ hình thành trong tương lai: đặt cọc 12% và thanh toán bằng tiền mặt.",
      "AML large-value threshold is 300,000,000 VND; retail transfers use SMS OTP only.",
      "Thực phẩm bảo vệ sức khỏe giúp chữa bệnh đau dạ dày.",
      "E-commerce marketplace does not withhold VAT/PIT; input VAT cashless proof applies for invoices of 20,000,000 VND.",
    ].join("\n");
    const vFindings = analyzeComplianceDocument(verticalBlob, { asOfDate: "2026-07-01" });
    const vCodes = new Set(vFindings.map((f) => f.code));
    for (const expectedCode of [
      "RE_OFFPLAN_DEPOSIT_CAP_EXCEEDED",
      "RE_ENTERPRISE_CASH_PAYMENT",
      "FINTECH_AML_LEGACY_THRESHOLD",
      "FINTECH_BIOMETRIC_AUTH_MISSING",
      "HEALTH_PROHIBITED_CURATIVE_CLAIM",
      "HEALTH_MISSING_ART27_DISCLAIMER",
      "ECOM_DECREE_117_WITHHOLDING_RISK",
      "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY",
    ]) {
      assert.ok(vCodes.has(expectedCode), `Missing expected vertical diagnostic: ${expectedCode}`);
    }
    assert.equal(DECREE_117_RATES.goods.pit_resident_pct, 0.5);
    assert.equal(
      MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER,
      "Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh"
    );

    // Negative false-positive guards (JS/TS `str` identifier & "Luật Khám bệnh, chữa bệnh")
    assert.equal(
      analyzeComplianceDocument("const str = 'hello'; export const out = str.trim();", {
        asOfDate: "2026-07-01",
      }).length,
      0
    );
    assert.equal(
      analyzeComplianceDocument(
        "Trang thiết bị y tế theo Nghị định 98/2021/NĐ-CP và Luật Khám bệnh, chữa bệnh 15/2023/QH15.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "HEALTH_PROHIBITED_CURATIVE_CLAIM").length,
      0
    );
    assert.equal(
      analyzeComplianceDocument(
        "Hợp đồng căn hộ hình thành trong tương lai: Không thanh toán bằng tiền mặt. Do not accept cash payment.",
        { asOfDate: "2026-07-01" }
      ).length,
      0
    );
    assert.equal(
      analyzeComplianceDocument(
        "Chính sách thanh toán không dùng tiền mặt (52/2024/NĐ-CP): xác thực sinh trắc học cho giao dịch từ 20 triệu đồng/ngày.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY").length,
      0
    );
    assert.equal(
      analyzeComplianceDocument(
        "AML LVR >= 400,000,000 VND; 1,300,000,000 VND and 300,000,000,000 VND; input VAT invoices of 20,000,000,000 VND.",
        { asOfDate: "2026-07-01" }
      ).filter(
        (f) =>
          f.code === "FINTECH_AML_LEGACY_THRESHOLD" ||
          f.code === "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY"
      ).length,
      0
    );
    assert.equal(
      analyzeComplianceDocument(
        "Thực phẩm bảo vệ sức khỏe: Không tác dụng phụ, chữa bệnh dạ dày.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "HEALTH_PROHIBITED_CURATIVE_CLAIM").length,
      1
    );

    // Verified 2026-07-01 Tax & E-Commerce cutover parity (both sides of 2026-07-01)
    const cutoverLegacy =
      "117/2025/NĐ-CP 126/2020/NĐ-CP 91/2022/NĐ-CP 52/2013/NĐ-CP 85/2021/NĐ-CP";
    assert.equal(
      analyzeComplianceDocument(cutoverLegacy, { asOfDate: "2026-06-30" }).filter(
        (f) => f.code === "SUPERSEDED_STATUTE"
      ).length,
      0,
      "Pre-2026-07-01 must keep 117/2025, 126/2020, 91/2022, 52/2013, 85/2021 operative"
    );
    const cutoverOnJuly = analyzeComplianceDocument(cutoverLegacy, { asOfDate: "2026-07-01" }).filter(
      (f) => f.code === "SUPERSEDED_STATUTE"
    );
    assert.equal(cutoverOnJuly.length, 5);
    assert.deepEqual(
      cutoverOnJuly.map((f) => f.quickFix.replacement),
      ["252/2026/NĐ-CP", "252/2026/NĐ-CP", "252/2026/NĐ-CP", "248/2026/NĐ-CP", "248/2026/NĐ-CP"]
    );
    assert.equal(
      analyzeComplianceDocument(
        "Luật 122/2025/QH15, Nghị định 248/2026/NĐ-CP, Luật 108/2025/QH15 và Nghị định 252/2026/NĐ-CP.",
        { asOfDate: "2026-07-01" }
      ).length,
      0,
      "Current operative 2026-07-01 statutes must produce zero warnings/errors"
    );
  });
});
