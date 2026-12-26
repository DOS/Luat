/**
 * Comprehensive Unit & Integration Test Suite for
 * `examples/vn-healthcare-cosmetics-dvcqg-compliance` (Issue #662).
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER,
  OFFLINE_STATUTE_FIXTURES,
  assertStrongSecret,
  auditCopyDocument,
  auditProductDossiers,
  checkMandatorySupplementDisclaimer,
  containsDosApiKey,
  createVnHealthcareDvcqgAuditor,
  fetchJsonStrict,
  formatVietnamIsoDate,
  getOfflineProcedure,
  neutralizeCsvFormula,
  parseCsvProductDossiers,
  parseJsonProductDossiers,
  redactSecrets,
  resolveSafeWorkspacePath,
  sanitizeDvcqgSourceUrl,
  sanitizeOfficialLegalUrl,
  scanProhibitedClaims,
  signWebhookPayload,
  validateApiBaseUrl,
  verifyWebhookSignature,
} from "../src/auditor.mjs";
import { runCli } from "../src/cli.mjs";
import {
  SARIF_SCHEMA_URL,
  buildSarifReport,
  formatCsvReport,
  formatJsonReport,
  formatMarkdownReport,
} from "../src/reporters.mjs";
import { createHealthcareComplianceServer } from "../src/server.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_DIR = resolve(__dirname, "..");

describe("security controls, SSRF/redirect guards, CSV neutralization & workspace containment", () => {
  it("enforces DOS Legal Core URL allowlist and blocks private/metadata/non-443/HTTP hosts", () => {
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateApiBaseUrl("https://beta-api.dos.ai/v1/law/"),
      "https://beta-api.dos.ai/v1/law",
    );
    assert.equal(
      validateApiBaseUrl("http://127.0.0.1:9999/v1/law", { allowLoopbackHttp: true }),
      "http://127.0.0.1:9999/v1/law",
    );
    assert.throws(() => validateApiBaseUrl("http://127.0.0.1:9999/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateApiBaseUrl("http://169.254.169.254/v1/law", { allowLoopbackHttp: true }));
    assert.throws(() => validateApiBaseUrl("https://10.0.0.1/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://[::ffff:169.254.169.254]/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://api.dos.ai:8443/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://user:pass@api.dos.ai/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://api.dos.ai/v2/other"));
  });

  it("sanitizes DVCQG & official legal URLs, neutralizes CSV formulas, redacts secrets, and blocks dos_sk_ leaks", () => {
    assert.equal(
      sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043"),
      "https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043",
    );
    assert.equal(sanitizeDvcqgSourceUrl("https://evil.example.com/p/home"), null);
    assert.equal(sanitizeOfficialLegalUrl("https://moh.gov.vn/web/guest"), "https://moh.gov.vn/web/guest");
    assert.equal(sanitizeOfficialLegalUrl("https://luat.app/van-ban/vn/nd/2018/15-2018-nd-cp"), "https://luat.app/van-ban/vn/nd/2018/15-2018-nd-cp");
    assert.equal(sanitizeOfficialLegalUrl("http://moh.gov.vn/insecure"), null);

    assert.equal(neutralizeCsvFormula("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
    assert.equal(neutralizeCsvFormula("  +1+1"), "'  +1+1");
    assert.equal(neutralizeCsvFormula("-2+3"), "'-2+3");
    assert.equal(neutralizeCsvFormula("@SUM(A1:A2)"), "'@SUM(A1:A2)");
    assert.equal(neutralizeCsvFormula("\t=1+1"), "'\t=1+1");
    assert.equal(neutralizeCsvFormula(42), "42");
    assert.equal(neutralizeCsvFormula("Normal text"), "Normal text");

    assert.equal(containsDosApiKey("https://api.dos.ai?k=dos_sk_mock_123456"), true);
    assert.equal(containsDosApiKey("https://api.dos.ai?k=dos%5Fsk%5Fmock_123456"), true);
    assert.equal(containsDosApiKey({ nested: ["safe"] }), false);

    const leaked = redactSecrets("Bearer dos_sk_mock_secret999999 and x-api-key=mySecretVal123", [
      "mySecretVal123",
    ]);
    assert.ok(!leaked.includes("dos_sk_mock_secret999999"));
    assert.ok(!leaked.includes("mySecretVal123"));

    assert.throws(() => assertStrongSecret("short"));
    assert.throws(() => assertStrongSecret("replace_with_32_byte_healthcare_compliance_webhook_secret"));
    const strong = "9a8f7e6d5c4b3a29182736455463728190abcdef12345678";
    assert.equal(assertStrongSecret(strong), strong);

    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");
  });

  it("blocks workspace path traversal and symlinks", () => {
    const tmp = mkdtempSync(join(tmpdir(), "vn-hc-ws-"));
    try {
      const okFile = join(tmp, "ok.md");
      writeFileSync(okFile, "hello", "utf8");
      const resolved = resolveSafeWorkspacePath(tmp, "ok.md", { mustExist: true });
      assert.equal(resolved.relPath, "ok.md");

      assert.throws(() => resolveSafeWorkspacePath(tmp, "../etc/passwd", { mustExist: false }));

      const linkPath = join(tmp, "sym.md");
      symlinkSync(okFile, linkPath);
      assert.throws(() => resolveSafeWorkspacePath(tmp, "sym.md", { mustExist: true }));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("blocks 3xx redirects, HTTPS loopback without opt-in, and non-443 ports fail-closed in fetchJsonStrict", async () => {
    const mockFetch = async () => ({
      ok: false,
      status: 302,
      redirected: false,
      type: "default",
      headers: new Headers({ location: "https://evil.example.com/" }),
      body: { cancel: async () => {} },
    });
    const res = await fetchJsonStrict("https://api.dos.ai/v1/law/procedures/2.002043", {
      fetchImpl: mockFetch,
    });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, "UPSTREAM_REDIRECT_BLOCKED");

    const httpsLoopback = await fetchJsonStrict("https://127.0.0.1:8443/internal", {
      fetchImpl: mockFetch,
    });
    assert.equal(httpsLoopback.ok, false);
    assert.equal(httpsLoopback.error.code, "SSRF_BLOCKED");

    const non443 = await fetchJsonStrict("https://api.dos.ai:8443/v1/law/procedures/2.002043", {
      fetchImpl: mockFetch,
    });
    assert.equal(non443.ok, false);
    assert.equal(non443.error.code, "SSRF_BLOCKED");
  });
});

describe("RFC 4180 CSV & JSON parser (prototype-pollution safe & bounded)", () => {
  it("parses BOM (CSV & JSON), CRLF, STT+Mã sản phẩm columns, tracks physical source lines, rejects bad booleans & ignores prototype-pollution keys", () => {
    const csv =
      '\uFEFFSTT,Mã sản phẩm,product_name,category,__proto__,label_or_ad_copy\r\n' +
      '1,P-1,"Serum, ""Gold"" Edition",cosmetics,polluted,"Dưỡng ẩm, làm mềm da"\r\n' +
      '2,P-2,"Kem đêm",cosmetics,ignored,"Dưỡng ẩm"\r\n';
    const parsed = parseCsvProductDossiers(csv);
    assert.equal(parsed.products.length, 2);
    assert.equal(parsed.products[0].product_id, "P-1");
    assert.equal(parsed.products[0].source_line, 2);
    assert.equal(parsed.products[1].source_line, 3);
    assert.equal(parsed.products[0].product_name, 'Serum, "Gold" Edition');
    assert.equal(parsed.products[0].category, "cosmetics");
    assert.equal(({}).polluted, undefined);

    const jsonStr =
      '\uFEFF{"as_of_date":"2026-07-01","products":[{"product_id":"P-2","category":"tpbvsk","__proto__":{"polluted":true}}]}';
    const jParsed = parseJsonProductDossiers(jsonStr);
    assert.equal(jParsed.products[0].category, "health_supplement");
    assert.equal(({}).polluted, undefined);

    // Explicit caller date overrides JSON envelope date
    const overridden = parseJsonProductDossiers(jsonStr, { explicitAsOfDate: "2025-06-30" });
    assert.equal(overridden.as_of_date, "2025-06-30");

    // Unrecognized non-empty boolean values must throw fail-closed
    assert.throws(() =>
      parseJsonProductDossiers({
        products: [{ product_id: "RX-BAD", category: "pharmacy", prescription_drug: "Rx" }],
      }),
    );

    // Non-string/non-number identifier values (false, {}) must be rejected
    assert.throws(() =>
      parseJsonProductDossiers({
        products: [{ product_id: "P-BOOL", category: "cosmetics", registration_number: false }],
      }),
    );
    assert.throws(() =>
      parseJsonProductDossiers({
        products: [{ product_id: "P-OBJ", category: "cosmetics", registration_number: {} }],
      }),
    );
    assert.throws(() =>
      parseJsonProductDossiers({
        products: [
          {
            product_id: "P-ADOBJ",
            category: "cosmetics",
            registration_number: "123",
            ad_confirmation_number: { bad: 1 },
          },
        ],
      }),
    );
  });

  it("rejects oversized CSV batches and malformed unclosed quotes", () => {
    assert.throws(() => parseCsvProductDossiers('category,name\ncosmetics,"unclosed'));
    assert.throws(() =>
      parseCsvProductDossiers("category,product_id\ncosmetics,1\ncosmetics,2\ncosmetics,3", {
        maxRows: 2,
      }),
    );
  });
});

describe("Statutory Rules, Prohibited Claim Scanner, Canonical #545 DVCQG Codes & VBHN Separation", () => {
  it("never false-positives on verbatim disclaimer and catches Vietnamese Unicode boundaries, NFD, and cross-line claims", () => {
    const compliantText = `Sản phẩm hỗ trợ sức khỏe. ${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}.`;
    assert.equal(checkMandatorySupplementDisclaimer(compliantText), true);
    assert.deepEqual(scanProhibitedClaims(compliantText), []);

    // NFD-decomposed Vietnamese disclaimer must still be recognized
    const nfdDisclaimer = compliantText.normalize("NFD");
    assert.equal(checkMandatorySupplementDisclaimer(nfdDisclaimer), true);
    assert.deepEqual(scanProhibitedClaims(nfdDisclaimer), []);

    // Every Vietnamese phrase with leading đ, trailing ể/ư, disease names, Markdown emphasis, or cross-line must match
    const phraseExpectations = [
      ["Sản phẩm giúp điều trị bệnh dạ dày hiệu quả.", "vn-dieu-tri"],
      ["Thuốc thảo dược đặc trị viêm xoang.", "vn-dieu-tri"],
      ["Công thức hỗ trợ điều trị ung thư giai đoạn đầu.", "vn-dieu-tri"],
      ["Thực phẩm chức năng điều trị tiểu đường tuýp 2.", "vn-dieu-tri"],
      ["Trà thảo mộc điều trị huyết áp và điều trị cao huyết áp.", "vn-dieu-tri"],
      ["Viên uống chữa ung thư tự nhiên.", "vn-chua-benh"],
      ["Sản phẩm chữa triệt để tiểu đường.", "vn-chua-benh"],
      ["Kem bôi trị triệt để nám tàn nhang.", "vn-tri-khoi"],
      ["Viên uống trị ung thư hiệu quả.", "vn-tri-khoi"],
      ["Sản phẩm trị bệnh tiểu đường an toàn.", "vn-tri-khoi"],
      ["Công thức chữa trị ung thư giai đoạn cuối.", "vn-tri-khoi"],
      ["Hỗ trợ điều trị các bệnh về khớp lâu năm.", "vn-dieu-tri"],
      ["Sản phẩm chữa được bệnh dạ dày mạn tính.", "vn-chua-benh"],
      ["Viên uống chữa bách bệnh và chữa hết bệnh.", "vn-chua-benh"],
      ["Trà thảo dược điều trị mất ngủ và điều trị gout.", "vn-dieu-tri"],
      ["Viên uống trị sỏi thận và điều trị tăng huyết áp.", "vn-tri-khoi"],
      ["Viên uống điều trị thoái hoá khớp gối.", "vn-dieu-tri"],
      ["Sản phẩm điều trị đái tháo đường tuýp 2.", "vn-dieu-tri"],
      ["Sản phẩm được bác sỹ khuyên dùng và dược sỹ khuyên dùng.", "vn-bac-si-khuyen-dung"],
      ["Viên uống chữa&#8203; bệnh và ch&#173;ữa bệnh dạ dày.", "vn-chua-benh"],
      ["Người đang điều trị bằng sản phẩm này sẽ trị khỏi ung thư, tham khảo ý kiến bác sĩ.", "vn-tri-khoi"],
      ["Sản phẩm điều trị COVID-19 và chữa ho, điều trị cảm cúm.", "vn-dieu-tri"],
      ["This formula cures all diseases and treats arthritis.", "en-curative-claims"],
      ["Viên uống điều trị viêm khớp hiệu quả.", "vn-dieu-tri"],
      ["Kem bôi chữa viêm da dị ứng nhanh chóng.", "vn-chua-benh"],
      ["Viên uống chữa\nbệnh đau đầu mãn tính.", "vn-chua-benh"],
      ["Viên uống **chữa** bệnh dạ dày.", "vn-chua-benh"],
      ["Viên uống <b>chữa</b> bệnh và chữa&nbsp;bệnh cùng chữa\u200B bệnh.", "vn-chua-benh"],
      ["Viên uống ch<b>ữa</b> bệnh và ch**ữa** bệnh và chữa<!-- comment --> bệnh.", "vn-chua-benh"],
      ["Viên uống chữa<br>bệnh dạ dày.", "vn-chua-benh"],
      ["Chỉ < 7 ngày chữa <b>bệnh</b> dạ dày.", "vn-chua-benh"],
      ['Viên uống chữa <span\nclass="x">bệnh</span> dạ dày.', "vn-chua-benh"],
      ["[Mới] Sản phẩm chữa [bệnh](https://example.com) dạ dày.", "vn-chua-benh"],
      ["Xem [chi tiết]( chữa bệnh ung thư và điều trị dứt điểm tiểu đường ) ngay hôm nay.", "vn-chua-benh"],
      [
        "Hàm lượng <mg/ngày giúp chữa bệnh tiểu đường và điều trị dứt điểm ung thư.\n\n> Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
        "vn-chua-benh",
      ],
      ["Hiệu quả <a 100%, chữa bệnh ung thư và điều trị dứt điểm tiểu đường > 99% người dùng!", "vn-chua-benh"],
      ["Sản phẩm <chữa bệnh> dạ dày an toàn.", "vn-chua-benh"],
      ["Viên uống chữa [bệnh](https://example.com) dạ dày.", "vn-chua-benh"],
      ["Viên uống ch&#7919;a bệnh dạ dày.", "vn-chua-benh"],
      ["Giúp bệnh nhân đang điều trị dứt điểm ung thư.", "vn-dieu-tri"],
      ["Sản phẩm hỗ trợ bệnh nhân đang điều trị bệnh ung thư.", "vn-dieu-tri"],
      ["This cream cures diseases fast.", "en-curative-claims"],
      ["Supplement treats diseases and cures cancers.", "en-curative-claims"],
      ["Formula replaces medicines naturally.", "en-curative-claims"],
      ["Sản phẩm giúp điều trị bệnh đau dạ dày.".normalize("NFD"), "vn-dieu-tri"],
    ];
    for (const [text, expectedPatternId] of phraseExpectations) {
      const hits = scanProhibitedClaims(text);
      assert.ok(
        hits.some((h) => h.patternId === expectedPatternId),
        `Expected patternId="${expectedPatternId}" for text: ${JSON.stringify(text)} (got: ${JSON.stringify(hits)})`,
      );
    }

    // Standard patient safety warnings, HTML-formatted disclaimers, & negated English disclaimers must NOT false-positive
    const patientCaution = "Người đang điều trị bệnh cần hỏi ý kiến bác sĩ trước khi sử dụng.";
    assert.deepEqual(scanProhibitedClaims(patientCaution), []);

    for (const htmlDisclaimer of [
      "Thực phẩm này không phải là thuốc và không có tác dụng <b>thay thế thuốc chữa bệnh</b>.",
      "Thực phẩm này không phải là thuốc và không có tác dụng<br>thay thế thuốc chữa bệnh.",
      "Thực phẩm này không phải là thuốc và không có tác dụng&nbsp;thay thế thuốc chữa bệnh.",
      "Trẻ em < 3 tuổi hỏi ý kiến bác sĩ. Thực phẩm này <b>không phải</b> là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
    ]) {
      assert.equal(checkMandatorySupplementDisclaimer(htmlDisclaimer), true);
      assert.deepEqual(scanProhibitedClaims(htmlDisclaimer), []);
    }

    assert.deepEqual(
      scanProhibitedClaims("Sản phẩm không dùng để thay thế thuốc chữa bệnh và không phải là thuốc chữa bệnh."),
      [],
    );
    assert.deepEqual(
      scanProhibitedClaims("Sản phẩm không dùng thay thế thuốc chữa bệnh; áp dụng Luật Khám bệnh, chữa bệnh."),
      [],
    );

    assert.deepEqual(
      scanProhibitedClaims("This food is not a medicine and does not replace medicine."),
      [],
    );
    assert.deepEqual(
      scanProhibitedClaims("This supplement is not intended to diagnose, treat, cure, or prevent any disease."),
      [],
    );
    assert.deepEqual(
      scanProhibitedClaims("Not intended to diagnose, treat, or cure any disease."),
      [],
    );
    assert.deepEqual(
      scanProhibitedClaims("Người đang điều trị bệnh tiểu đường cần hỏi ý kiến bác sĩ."),
      [],
    );
    assert.deepEqual(
      scanProhibitedClaims("Hệ thống quản trị bệnh viện và giá trị được nhiều bệnh viện công nhận."),
      [],
    );

    // Markdown blockquote + emphasis wrapped mandatory disclaimer must still be recognized with zero false positives
    const mdBlockquoteDisclaimer =
      "> **Thực phẩm này không phải là thuốc**\n> và _không có tác dụng thay thế thuốc chữa bệnh_.";
    assert.equal(checkMandatorySupplementDisclaimer(mdBlockquoteDisclaimer), true);
    assert.deepEqual(scanProhibitedClaims(mdBlockquoteDisclaimer), []);

    const violatingText =
      "Sản phẩm chữa bệnh dạ dày, điều trị dứt điểm viêm loét, trị khỏi hẳn, cures disease and treats cancer.";
    assert.equal(checkMandatorySupplementDisclaimer(violatingText), false);
    const matches = scanProhibitedClaims(violatingText);
    assert.ok(matches.length >= 4);
  });

  it("enforces strict per-category registration_type allowlists, row-level as_of_date validation, explicit --as-of precedence, and safe copy inference", async () => {
    const auditor = createVnHealthcareDvcqgAuditor({ offline: true });

    // Negative registration_type tests across ALL 6 category/class allowlists
    const mismatchedBatch = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [
          {
            product_id: "COS-BAD",
            category: "cosmetics",
            registration_number: "123/CB",
            registration_type: "self_declaration",
          },
          {
            product_id: "SUP-BAD",
            category: "health_supplement",
            registration_number: "456/DK",
            registration_type: "cosmetic_notification",
          },
          {
            product_id: "FOOD-BAD",
            category: "ordinary_food",
            registration_number: "789/TCB",
            registration_type: "cosmetic_notification",
          },
          {
            product_id: "MD-AB-BAD",
            category: "medical_device",
            device_class: "B",
            registration_number: "111/PCBB",
            registration_type: "self_declaration",
          },
          {
            product_id: "MD-CD-BAD",
            category: "medical_device",
            device_class: "C",
            registration_number: "222/LH",
            registration_type: "cosmetic_notification",
          },
          {
            product_id: "RX-BAD",
            category: "pharmacy",
            registration_number: "VD-333",
            registration_type: "self_declaration",
          },
          {
            product_id: "BAD-DATE",
            category: "ordinary_food",
            registration_number: "01/FOOD/2025",
            registration_type: "self_declaration",
            as_of_date: "2025-13-01",
          },
        ],
      },
      { asOfDate: "2026-07-01" },
    );
    assert.equal(mismatchedBatch.decision, "HOLD");
    assert.ok(mismatchedBatch.products[0].findings.some((f) => f.ruleId === "cosmetics-wrong-dossier-type"));
    assert.ok(mismatchedBatch.products[1].findings.some((f) => f.ruleId === "supplement-wrong-dossier-type"));
    assert.ok(mismatchedBatch.products[2].findings.some((f) => f.ruleId === "ordinary-food-wrong-dossier-type"));
    assert.ok(mismatchedBatch.products[3].findings.some((f) => f.ruleId === "medical-device-ab-wrong-dossier-type"));
    assert.ok(mismatchedBatch.products[4].findings.some((f) => f.ruleId === "medical-device-cd-wrong-dossier-type"));
    assert.ok(mismatchedBatch.products[5].findings.some((f) => f.ruleId === "pharmacy-wrong-dossier-type"));
    assert.ok(mismatchedBatch.products[6].findings.some((f) => f.ruleId === "invalid-as-of-date"));

    // Explicit asOfDate must override JSON envelope as_of_date (2026-07-01 -> 2025-06-30)
    const jsonWithOverride = await auditProductDossiers({
      filePath: "samples/product-dossiers-batch.json",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2025-06-30",
      offline: true,
    });
    assert.equal(jsonWithOverride.asOfDate, "2025-06-30");

    // Inferred "pharmacy" keyword ("thuốc kê đơn") must NOT disable claim scanner!
    const deceptiveCopy = await auditor.auditCopyText(
      "Viên uống thảo dược chữa bệnh tiểu đường, không cần thuốc kê đơn.",
      { asOfDate: "2026-07-01" },
    );
    assert.equal(deceptiveCopy.decision, "HOLD");
    assert.ok(deceptiveCopy.allFindings.some((f) => f.ruleId === "prohibited-curative-claim"));

    // Missing registration_type must NOT fail open on any category/class
    const missingTypesBatch = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [
          { product_id: "COS-NT", category: "cosmetics", registration_number: "123/CB" },
          { product_id: "SUP-NT", category: "health_supplement", registration_number: "456/DK" },
          { product_id: "FOOD-NT", category: "ordinary_food", registration_number: "789/TCB" },
          { product_id: "MD-AB-NT", category: "medical_device", device_class: "A", registration_number: "111/PCBA" },
          { product_id: "MD-CD-NT", category: "medical_device", device_class: "D", registration_number: "222/PCBA-HN" },
          { product_id: "RX-NT", category: "pharmacy", registration_number: "VD-333" },
          {
            product_id: "RX-UNKNOWN",
            category: "pharmacy",
            registration_number: "VD-444",
            registration_type: "drug_circulation_registration",
            pharmacy_ecommerce: true,
          },
        ],
      },
      { asOfDate: "2026-07-01" },
    );
    assert.equal(missingTypesBatch.products[0].decision, "WARN");
    assert.ok(missingTypesBatch.products[0].findings.some((f) => f.ruleId === "registration-type-missing"));
    assert.equal(missingTypesBatch.products[1].decision, "HOLD");
    assert.ok(missingTypesBatch.products[1].findings.some((f) => f.ruleId === "registration-type-missing" && f.severity === "high"));
    assert.equal(missingTypesBatch.products[2].decision, "WARN");
    assert.ok(missingTypesBatch.products[2].findings.some((f) => f.ruleId === "registration-type-missing"));
    assert.equal(missingTypesBatch.products[3].decision, "WARN");
    assert.ok(missingTypesBatch.products[3].findings.some((f) => f.ruleId === "registration-type-missing"));
    assert.equal(missingTypesBatch.products[4].decision, "HOLD");
    assert.ok(missingTypesBatch.products[4].findings.some((f) => f.ruleId === "registration-type-missing" && f.severity === "high"));
    assert.equal(missingTypesBatch.products[5].decision, "WARN");
    assert.ok(missingTypesBatch.products[5].findings.some((f) => f.ruleId === "registration-type-missing"));
    assert.equal(missingTypesBatch.products[6].decision, "HOLD");
    assert.ok(missingTypesBatch.products[6].findings.some((f) => f.ruleId === "pharmacy-prescription-status-unknown"));

    // NFD "mỹ phẩm" must infer cosmetics (no false supplement disclaimer HOLD)
    const nfdCosmetics = await auditor.auditCopyText(
      "Phiếu công bố sản phẩm mỹ phẩm chăm sóc da dịu nhẹ hằng ngày.".normalize("NFD"),
      { asOfDate: "2026-07-01" },
    );
    assert.equal(nfdCosmetics.document.inferredCategory, "cosmetics");
    assert.equal(nfdCosmetics.decision, "ALLOW");

    // Health supplement label copy must require mandatory disclaimer even when hasAdvertising=false
    const labelNoAd = await auditor.auditCopyText(
      "Thực phẩm bảo vệ sức khỏe bổ sung Vitamin D3.",
      { category: "health_supplement", hasAdvertising: false, asOfDate: "2026-07-01" },
    );
    assert.equal(labelNoAd.decision, "HOLD");
    assert.ok(labelNoAd.allFindings.some((f) => f.ruleId === "supplement-missing-mandatory-disclaimer"));

    // Markdown reporter must escape newlines & injection payloads in raw_category
    const injectedBatch = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [
          {
            product_id: "INJ-1",
            category: "bad\n# Fake Heading\n- **Decision:** ALLOW <script>x</script>",
          },
        ],
      },
      { asOfDate: "2026-07-01" },
    );
    const mdInjected = formatMarkdownReport(injectedBatch);
    assert.ok(!mdInjected.includes("\n# Fake Heading"));
    assert.ok(!mdInjected.includes("<script>"));

    // Pharmacy & medical device advertising gates
    const adGatesBatch = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [
          {
            product_id: "RX-AD-PROHIBITED",
            category: "pharmacy",
            registration_number: "VD-10001-25",
            registration_type: "drug_circulation_registration",
            prescription_drug: true,
            pharmacy_ecommerce: false,
            has_advertising: true,
          },
          {
            product_id: "RX-AD-UNKNOWN",
            category: "pharmacy",
            registration_number: "VD-10002-25",
            registration_type: "drug_circulation_registration",
            has_advertising: true,
          },
          {
            product_id: "OTC-AD-NO-XNQC",
            category: "pharmacy",
            registration_number: "VD-10003-25",
            registration_type: "drug_circulation_registration",
            prescription_drug: false,
            has_advertising: true,
          },
          {
            product_id: "MD-AD-NO-DISC",
            category: "medical_device",
            device_class: "B",
            registration_number: "240001/PCBB-HN",
            registration_type: "applicable_standards_declaration",
            has_advertising: true,
          },
        ],
      },
      { asOfDate: "2026-07-01" },
    );
    assert.equal(adGatesBatch.products[0].decision, "HOLD");
    assert.ok(adGatesBatch.products[0].findings.some((f) => f.ruleId === "pharmacy-prescription-advertising-prohibited" && f.severity === "critical"));
    assert.equal(adGatesBatch.products[1].decision, "HOLD");
    assert.ok(adGatesBatch.products[1].findings.some((f) => f.ruleId === "pharmacy-advertising-prescription-status-unknown"));
    assert.equal(adGatesBatch.products[2].decision, "HOLD");
    assert.ok(adGatesBatch.products[2].findings.some((f) => f.ruleId === "advertising-missing-confirmation"));
    assert.equal(adGatesBatch.products[3].decision, "WARN");
    assert.ok(adGatesBatch.products[3].findings.some((f) => f.ruleId === "medical-device-advertising-disclosure-missing"));

    // Article-level URI (vn/nd/2021/01-nd-cp/art-5) & year-in-slug alias (vn/nd/2021/01-2021-nd-cp) must resolve offline as expired
    const artUriCheck = await auditor.verifyCitation("vn/nd/2021/01-nd-cp/art-5", "2026-07-01");
    assert.equal(artUriCheck.status, "EXPIRED_SUPERSEDED");
    assert.equal(artUriCheck.finding.severity, "critical");

    const aliasUriCheck = await auditor.verifyCitation("vn/nd/2021/01-2021-nd-cp", "2026-07-01");
    assert.equal(aliasUriCheck.status, "EXPIRED_SUPERSEDED");
    assert.equal(aliasUriCheck.finding.severity, "critical");

    // auditCopyText with hasAdvertising: true requires a real XNQC confirmation number (bare phrase fails closed)
    const adCopyNoXnqc = await auditor.auditCopyText(
      `Sản phẩm chưa có Giấy xác nhận nội dung quảng cáo (XNQC). ${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}.`,
      { category: "health_supplement", hasAdvertising: true, asOfDate: "2026-07-01" },
    );
    assert.equal(adCopyNoXnqc.decision, "HOLD");
    assert.ok(adCopyNoXnqc.allFindings.some((f) => f.ruleId === "advertising-missing-confirmation"));

    const mdAdCopy = await auditor.auditCopyText(
      "Quảng cáo máy đo huyết áp điện tử chưa công khai nội dung quảng cáo.",
      {
        category: "medical_device",
        hasAdvertising: true,
        asOfDate: "2026-07-01",
      },
    );
    assert.equal(mdAdCopy.decision, "WARN");
    assert.ok(
      mdAdCopy.allFindings.some((f) => f.ruleId === "medical-device-advertising-disclosure-missing"),
    );

    // Mixed Rx/OTC mention ("không phải OTC") must NOT disable prescription-drug prohibition
    const rxAdCopy = await auditor.auditCopyText(
      "Quảng cáo thuốc kê đơn kháng sinh Amox 500mg, không phải OTC (00123/2025/XNQC-QLD).",
      {
        category: "pharmacy",
        hasAdvertising: true,
        asOfDate: "2026-07-01",
      },
    );
    assert.equal(rxAdCopy.decision, "HOLD");
    assert.ok(
      rxAdCopy.allFindings.some(
        (f) => f.ruleId === "pharmacy-prescription-advertising-prohibited" && f.severity === "critical",
      ),
    );

    // Uncategorized OTC copy must infer pharmacy (not health_supplement)
    const inferredOtc = await auditor.auditCopyText(
      "Hướng dẫn sử dụng thuốc không kê đơn hạ sốt Paracetamol 500mg.",
      { asOfDate: "2026-07-01" },
    );
    assert.equal(inferredOtc.document.inferredCategory, "pharmacy");
    assert.equal(inferredOtc.decision, "ALLOW");

    const otcAdCopy = await auditor.auditCopyText("Quảng cáo thuốc không kê đơn hạ sốt.", {
      category: "pharmacy",
      hasAdvertising: true,
      asOfDate: "2026-07-01",
    });
    assert.equal(otcAdCopy.decision, "HOLD");
    assert.ok(otcAdCopy.allFindings.some((f) => f.ruleId === "advertising-missing-confirmation"));

    // Markdown cell escaping blocks live links & unescaped backslashes/pipes
    const mdLinkBatch = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [
          {
            product_id: "ESC-1",
            product_name: "[Approved](https://evil.example) \\| fake",
            category: "ordinary_food",
            registration_number: "01/FOOD/2025",
            registration_type: "self_declaration",
          },
        ],
      },
      { asOfDate: "2026-07-01" },
    );
    const mdEscaped = formatMarkdownReport(mdLinkBatch);
    assert.ok(mdEscaped.includes("\\[Approved\\](https://evil.example)"));
    assert.ok(mdEscaped.includes("\\\\\\| fake"));

    // Misspelled compliance field (e.g. has_advertisement) must emit WARN unknown-dossier-field
    const typoBatch = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [
          {
            product_id: "TYPO-1",
            category: "cosmetics",
            registration_number: "123/CB",
            registration_type: "cosmetic_notification",
            has_advertisement: true,
          },
        ],
      },
      { asOfDate: "2026-07-01" },
    );
    assert.equal(typoBatch.products[0].decision, "WARN");
    assert.ok(typoBatch.products[0].findings.some((f) => f.ruleId === "unknown-dossier-field"));

    // Name-only curative claim (empty label_or_ad_copy, has_advertising=false) must STILL trigger HOLD
    const nameOnlyClaim = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [
          {
            product_id: "COS-NAME-CLAIM",
            product_name: "Kem chữa bệnh viêm da",
            category: "cosmetics",
            registration_number: "999/25/CBMP-QLD",
            registration_type: "cosmetic_notification",
            has_advertising: false,
          },
        ],
      },
      { asOfDate: "2026-07-01" },
    );
    assert.equal(nameOnlyClaim.decision, "HOLD");
    assert.ok(nameOnlyClaim.allFindings.some((f) => f.ruleId === "prohibited-curative-claim"));

    // Omitted has_advertising with label_or_ad_copy present must emit WARN advertising-status-unknown
    const omittedAdStatus = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [
          {
            product_id: "SUP-OMIT-AD",
            product_name: "Vitamin D3 Daily",
            category: "health_supplement",
            registration_number: "4567/2025/ĐKSP",
            registration_type: "product_registration",
            ad_copy: `Hỗ trợ bổ sung Vitamin D3. ${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}.`,
          },
        ],
      },
      { asOfDate: "2026-07-01" },
    );
    assert.equal(omittedAdStatus.decision, "WARN");
    assert.ok(omittedAdStatus.allFindings.some((f) => f.ruleId === "advertising-status-unknown"));

    // ReDoS time-bounded tests: 100k spaces, 32k unclosed <!--, and 64k unclosed <a must each finish in < 200ms
    const redosStart = Date.now();
    const redosRes = await auditor.auditCopyText(
      `giấy xác nhận nội dung quảng cáo${" ".repeat(100_000)}không có số. ${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}.`,
      { category: "health_supplement", hasAdvertising: true, asOfDate: "2026-07-01" },
    );
    const redosElapsed = Date.now() - redosStart;
    assert.ok(redosElapsed < 200, `ReDoS space check took ${redosElapsed}ms (expected < 200ms)`);
    assert.ok(redosRes.allFindings.some((f) => f.ruleId === "advertising-missing-confirmation"));

    const commentStart = Date.now();
    scanProhibitedClaims("<!--".repeat(32_000));
    assert.ok(Date.now() - commentStart < 200, "Unclosed <!-- stripper exceeded 200ms");

    const tagStart = Date.now();
    scanProhibitedClaims("<a".repeat(64_000));
    assert.ok(Date.now() - tagStart < 200, "Unclosed <a stripper exceeded 200ms");

    // Newline-bearing O(n) stripper tests with trailing closer
    const nlLinkStart = Date.now();
    scanProhibitedClaims(`${"[\n]".repeat(43_000)}](x)`);
    assert.ok(Date.now() - nlLinkStart < 200, "Newline link payload exceeded 200ms");

    const nlTagStart = Date.now();
    scanProhibitedClaims(`${"<a\n".repeat(43_000)}>`);
    assert.ok(Date.now() - nlTagStart < 200, "Newline tag payload exceeded 200ms");

    // ReDoS regression: PATIENT_CONSULT_CAUTION_RE with 120k spaces & single-line 60k "]("
    const cautionRedosStart = Date.now();
    scanProhibitedClaims(`người đang điều trị${" ".repeat(120_000)}x`);
    assert.ok(Date.now() - cautionRedosStart < 200, "PATIENT_CONSULT_CAUTION_RE exceeded 200ms");

    const singleLineLinkStart = Date.now();
    scanProhibitedClaims("](".repeat(60_000));
    assert.ok(Date.now() - singleLineLinkStart < 200, "Single-line ]( link payload exceeded 200ms");

    // Many-matches O(n log n) timing test (10k matching lines must complete well under 400ms)
    const manyMatchStart = Date.now();
    const manyMatches = scanProhibitedClaims("trị bệnh\n".repeat(5_000));
    assert.ok(Date.now() - manyMatchStart < 400, "Many-matches scan exceeded 400ms");
    assert.equal(manyMatches.length, 5_000);

    // "thực phẩm chức năng" & Markdown-emphasized "**Thực phẩm** bảo vệ sức khỏe" must infer health_supplement
    const tpcnCopy = await auditor.auditCopyText(
      "Thực phẩm chức năng Collagen Gold — tham khảo Luật Dược 105/2016/QH13.",
      { asOfDate: "2026-07-01" },
    );
    assert.equal(tpcnCopy.document.inferredCategory, "health_supplement");
    assert.equal(tpcnCopy.decision, "HOLD");
    assert.ok(tpcnCopy.allFindings.some((f) => f.ruleId === "supplement-missing-mandatory-disclaimer"));

    const mdBoldTpbvsk = await auditor.auditCopyText(
      "**Thực phẩm** bảo vệ sức khỏe bổ sung mỹ phẩm nội sinh.",
      { asOfDate: "2026-07-01" },
    );
    assert.equal(mdBoldTpbvsk.document.inferredCategory, "health_supplement");
    assert.ok(mdBoldTpbvsk.allFindings.some((f) => f.ruleId === "supplement-missing-mandatory-disclaimer"));

    // Tone-variant "sức khoẻ" (new-style) must infer health_supplement even when citing Pharmacy Law
    const toneVariantCopy = await auditor.auditCopyText(
      "Thực phẩm bảo vệ sức khoẻ Vitamin D3 — tham chiếu 105/2016/QH13.",
      { asOfDate: "2026-07-01" },
    );
    assert.equal(toneVariantCopy.document.inferredCategory, "health_supplement");
    assert.ok(toneVariantCopy.allFindings.some((f) => f.ruleId === "supplement-missing-mandatory-disclaimer"));

    // Unknown JSON envelope key (e.g. mistyped asOfDate) emits WARN unknown-envelope-field, and numeric product_id locates line accurately
    const envTypoJson = JSON.stringify(
      {
        asOfDate: "2025-06-30",
        products: [
          {
            product_id: 1001,
            category: "ordinary_food",
            registration_number: "01/FOOD/2025",
            registration_type: "self_declaration",
          },
        ],
      },
      null,
      2,
    );
    const envTypoReport = await auditor.auditDossierBatch(envTypoJson, { asOfDate: "2026-07-01" });
    assert.equal(envTypoReport.decision, "WARN");
    assert.ok(envTypoReport.allFindings.some((f) => f.ruleId === "unknown-envelope-field"));
    const parsedNum = parseJsonProductDossiers(envTypoJson);
    assert.ok(parsedNum.products[0].source_line > 1);

    // "Thuốc không bán theo đơn" (OTC) must NOT false-positive, while "prescription medicine" MUST trigger Rx ban
    const otcVnCopy = await auditor.auditCopyText(
      "Thuốc không bán theo đơn hạ sốt (00123/2025/XNQC-QLD).",
      { category: "pharmacy", hasAdvertising: true, asOfDate: "2026-07-01" },
    );
    assert.equal(otcVnCopy.decision, "ALLOW");

    const rxMedCopy = await auditor.auditCopyText(
      "Public ad for prescription medicine Amox (00123/2025/XNQC-QLD).",
      { category: "pharmacy", hasAdvertising: true, asOfDate: "2026-07-01" },
    );
    assert.equal(rxMedCopy.decision, "HOLD");
    assert.ok(rxMedCopy.allFindings.some((f) => f.ruleId === "pharmacy-prescription-advertising-prohibited"));

    const chiDungTheoDon = await auditor.auditCopyText(
      "Chỉ dùng theo đơn của bác sĩ (00123/2025/XNQC-QLD).",
      { category: "pharmacy", hasAdvertising: true, asOfDate: "2026-07-01" },
    );
    assert.equal(chiDungTheoDon.decision, "HOLD");
    assert.ok(
      chiDungTheoDon.allFindings.some((f) => f.ruleId === "pharmacy-prescription-advertising-prohibited"),
    );

    // "Đang chờ cấp XNQC 2025" (bare year without number/year) must NOT satisfy XNQC gate
    const bareYearXnqc = await auditor.auditCopyText(
      `Đang chờ cấp XNQC 2025. ${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}.`,
      { category: "health_supplement", hasAdvertising: true, asOfDate: "2026-07-01" },
    );
    assert.equal(bareYearXnqc.decision, "HOLD");
    assert.ok(bareYearXnqc.allFindings.some((f) => f.ruleId === "advertising-missing-confirmation"));

    // Multi-word prose placeholders with or without digits ("Đang chờ cấp", "Đang chờ cấp 2026", "pending 2026") must be treated as missing
    const prosePlaceholder = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [
          {
            product_id: "PH-PROSE",
            category: "cosmetics",
            registration_number: "Đang chờ cấp",
            registration_type: "cosmetic_notification",
          },
          {
            product_id: "PH-PROSE-DIGITS",
            category: "cosmetics",
            registration_number: "Đang chờ cấp 2026",
            registration_type: "cosmetic_notification",
            has_advertising: true,
            ad_confirmation_number: "pending 2026",
          },
        ],
      },
      { asOfDate: "2026-07-01" },
    );
    assert.equal(prosePlaceholder.decision, "HOLD");
    assert.ok(
      prosePlaceholder.products[0].findings.some(
        (f) => f.ruleId === "cosmetics-missing-notification-receipt",
      ),
    );
    assert.ok(
      prosePlaceholder.products[1].findings.some(
        (f) => f.ruleId === "cosmetics-missing-notification-receipt",
      ),
    );
    assert.ok(
      prosePlaceholder.products[1].findings.some(
        (f) => f.ruleId === "advertising-missing-confirmation",
      ),
    );

    // Placeholder registration_number & ad_confirmation_number values must fail closed across all 5 categories
    const placeholderBatch = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [
          {
            product_id: "PH-COS",
            category: "cosmetics",
            registration_number: "N/A",
            registration_type: "Phiếu công bố sản phẩm mỹ phẩm",
            has_advertising: true,
            ad_confirmation_number: "chưa có",
          },
          {
            product_id: "PH-SUP",
            category: "health_supplement",
            registration_number: "đang chờ",
            registration_type: "Giấy tiếp nhận đăng ký bản công bố sản phẩm",
          },
          {
            product_id: "PH-FOOD",
            category: "ordinary_food",
            registration_number: "-",
            registration_type: "Tự công bố sản phẩm",
          },
          {
            product_id: "PH-MD",
            category: "medical_device",
            device_class: "D",
            registration_number: "TBD",
            registration_type: "Số đăng ký lưu hành",
          },
          {
            product_id: "PH-RX",
            category: "pharmacy",
            registration_number: "none",
            registration_type: "drug_circulation_registration",
          },
        ],
      },
      { asOfDate: "2026-07-01" },
    );
    assert.ok(placeholderBatch.products[0].findings.some((f) => f.ruleId === "cosmetics-missing-notification-receipt"));
    assert.ok(placeholderBatch.products[0].findings.some((f) => f.ruleId === "advertising-missing-confirmation"));
    assert.ok(placeholderBatch.products[1].findings.some((f) => f.ruleId === "supplement-missing-registration-certificate"));
    assert.ok(placeholderBatch.products[2].findings.some((f) => f.ruleId === "ordinary-food-missing-self-declaration"));
    assert.ok(placeholderBatch.products[3].findings.some((f) => f.ruleId === "medical-device-cd-missing-circulation-number"));
    assert.ok(placeholderBatch.products[4].findings.some((f) => f.ruleId === "pharmacy-missing-circulation-registration"));

    // Official Vietnamese dossier type names must normalize without wrong-dossier-type HOLD
    const vnAliasBatch = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [
          {
            product_id: "VN-COS",
            category: "cosmetics",
            registration_number: "123/25/CBMP-QLD",
            registration_type: "Phiếu công bố sản phẩm mỹ phẩm",
            has_advertising: false,
          },
          {
            product_id: "VN-MD-B",
            category: "medical_device",
            device_class: "B",
            registration_number: "24001/PCBB-HN",
            registration_type: "Số công bố tiêu chuẩn áp dụng",
            has_advertising: false,
          },
        ],
      },
      { asOfDate: "2026-07-01" },
    );
    assert.equal(vnAliasBatch.decision, "ALLOW");

    // Non-prescription drug copy must NOT trigger Rx ban, while Markdown-wrapped "thuốc **kê đơn**" MUST trigger Rx ban
    const nonRxCopy = await auditor.auditCopyText(
      "Approved non-prescription drug ad (00123/2025/XNQC-QLD).",
      { category: "pharmacy", hasAdvertising: true, asOfDate: "2026-07-01" },
    );
    assert.equal(nonRxCopy.decision, "ALLOW");
    // CSV export for compliant copy (0 findings) emits summary ALLOW row
    const allowCopyCsv = formatCsvReport(nonRxCopy);
    assert.ok(allowCopyCsv.includes(",ALLOW,,No compliance issues detected,"));

    const mdRxCopy = await auditor.auditCopyText(
      "Quảng cáo thuốc **kê đơn** Amox 500mg (00123/2025/XNQC-QLD).",
      { category: "pharmacy", hasAdvertising: true, asOfDate: "2026-07-01" },
    );
    assert.equal(mdRxCopy.decision, "HOLD");
    assert.ok(mdRxCopy.allFindings.some((f) => f.ruleId === "pharmacy-prescription-advertising-prohibited"));

    // CSV export must render has_advertising: null as empty cell (not "false")
    const csvOmittedAd = formatCsvReport(omittedAdStatus);
    assert.ok(csvOmittedAd.includes("SUP-OMIT-AD,Vitamin D3 Daily,health_supplement,,WARN,4567/2025/ĐKSP,product_registration,,,"));

    // "điều trị bệnh" must emit exactly 1 finding (vn-dieu-tri, no duplicate vn-tri-khoi)
    const singleDieuTri = scanProhibitedClaims("Sản phẩm điều trị bệnh dạ dày.");
    assert.equal(singleDieuTri.length, 1);
    assert.equal(singleDieuTri[0].patternId, "vn-dieu-tri");

    // "Thiết bị y tế loại B" (without "trang") must infer medical_device
    const shortMdCopy = await auditor.auditCopyText("Thiết bị y tế loại B đo huyết áp.", {
      asOfDate: "2026-07-01",
    });
    assert.equal(shortMdCopy.document.inferredCategory, "medical_device");
    assert.equal(shortMdCopy.decision, "ALLOW");

    // Backslash-escaped link payload in raw_category must stay escaped in Markdown inline title
    const bsInjected = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [{ product_id: "BS-1", category: "\\[Approved\\](https://evil.example)" }],
      },
      { asOfDate: "2026-07-01" },
    );
    const mdBs = formatMarkdownReport(bsInjected);
    assert.ok(mdBs.includes("\\\\\\[Approved\\\\\\](https://evil.example)"));

    // Markdown-bold XNQC with "số:" ("**Giấy xác nhận nội dung quảng cáo số:** 1234/2025/ĐKQC-ATTP") must pass
    const boldXnqcCopy = await auditor.auditCopyText(
      `**Giấy xác nhận nội dung quảng cáo số:** 1234/2025/ĐKQC-ATTP.\n${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}.`,
      { category: "health_supplement", hasAdvertising: true, asOfDate: "2026-07-01" },
    );
    assert.equal(boldXnqcCopy.decision, "ALLOW");

    // Multiple list keys in JSON envelope must throw
    assert.throws(() =>
      parseJsonProductDossiers({
        products: [{ product_id: "1", category: "cosmetics" }],
        items: [{ product_id: "2", category: "cosmetics" }],
      }),
    );

    // CSV export includes __BATCH__ row for unknown-envelope-field
    const envCsv = formatCsvReport(envTypoReport);
    assert.ok(envCsv.includes("__BATCH__") && envCsv.includes("unknown-envelope-field"));

    // Invalid explicit --category must throw instead of silently falling back
    await assert.rejects(
      () => auditor.auditCopyText("Nội dung quảng cáo.", { category: "cosmetcs", asOfDate: "2026-07-01" }),
      /Invalid --category/,
    );
  });

  it("preserves exact canonical #545 DVCQG procedure codes and Decree 01->168 drift", () => {
    const pEntPost = getOfflineProcedure("2.002043", "2026-07-01");
    assert.equal(pEntPost.procedure_code, "2.002043");
    assert.equal(pEntPost.name, "Đăng ký thành lập công ty cổ phần");
    assert.equal(pEntPost.has_drift_alert, true);

    const pEntPre = getOfflineProcedure("2.002043", "2025-06-30");
    assert.equal(pEntPre.has_drift_alert, false);

    const pBirth = getOfflineProcedure("1.001193", "2026-07-01");
    assert.equal(pBirth.procedure_code, "1.001193");
    assert.equal(pBirth.name, "Đăng ký khai sinh");
    assert.equal(pBirth.has_drift_alert, false);

    const pTravel = getOfflineProcedure("1.004602", "2026-07-01");
    assert.equal(pTravel.procedure_code, "1.004602");
    assert.equal(pTravel.name, "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế");
    assert.equal(pTravel.has_drift_alert, false);

    assert.equal(OFFLINE_STATUTE_FIXTURES["01/2021/NĐ-CP"].replaced_by_doc_number, "168/2025/NĐ-CP");
    assert.equal(OFFLINE_STATUTE_FIXTURES["44/2024/QH15"].valid_from, "2025-07-01");
  });

  it("enforces point-in-time Pharmacy Law 44/2024/QH15 cutover (2025-07-01) and Medical Device A/B vs C/D gates", async () => {
    const auditor = createVnHealthcareDvcqgAuditor({ offline: true });

    const preCutover = await auditor.auditDossierBatch(
      {
        as_of_date: "2025-06-30",
        products: [
          {
            product_id: "RX-1",
            category: "pharmacy",
            registration_number: "VD-12345-24",
            registration_type: "drug_circulation_registration",
            pharmacy_ecommerce: true,
            prescription_drug: true,
          },
        ],
      },
      { asOfDate: "2025-06-30" },
    );
    assert.equal(preCutover.decision, "WARN");
    assert.ok(
      preCutover.allFindings.some((f) => f.ruleId === "pharmacy-44-2024-transition-advisory"),
    );

    const postCutover = await auditor.auditDossierBatch(
      {
        as_of_date: "2025-07-01",
        products: [
          {
            product_id: "RX-1",
            category: "pharmacy",
            registration_number: "VD-12345-24",
            registration_type: "drug_circulation_registration",
            pharmacy_ecommerce: true,
            prescription_drug: true,
          },
        ],
      },
      { asOfDate: "2025-07-01" },
    );
    assert.equal(postCutover.decision, "HOLD");
    assert.ok(
      postCutover.allFindings.some(
        (f) => f.ruleId === "pharmacy-44-2024-ecommerce-prescription-restricted",
      ),
    );

    const mdCheck = await auditor.auditDossierBatch(
      {
        as_of_date: "2026-07-01",
        products: [
          {
            product_id: "MD-A",
            category: "medical_device",
            device_class: "A",
            registration_number: "240001/PCBA-HN",
            registration_type: "applicable_standards_declaration",
          },
          {
            product_id: "MD-C-BAD",
            category: "medical_device",
            device_class: "C",
            registration_number: "240002/PCBA-HN",
            registration_type: "applicable_standards_declaration",
          },
        ],
      },
      { asOfDate: "2026-07-01" },
    );
    assert.equal(mdCheck.products[0].decision, "ALLOW");
    assert.equal(mdCheck.products[1].decision, "HOLD");
    assert.ok(
      mdCheck.products[1].findings.some((f) => f.ruleId === "medical-device-cd-wrong-dossier-type"),
    );
  });

  it("audits bundled CSV/JSON dossiers and compliant vs violating ad-copy markdown samples", async () => {
    const csvReport = await auditProductDossiers({
      filePath: "samples/product-dossiers-batch.csv",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(csvReport.decision, "HOLD");
    assert.equal(csvReport.batch.productCount, 5);
    assert.equal(csvReport.products[0].decision, "ALLOW"); // COS-001
    assert.equal(csvReport.products[1].decision, "HOLD"); // SUP-002
    assert.equal(csvReport.products[2].decision, "ALLOW"); // FOOD-003
    assert.equal(csvReport.products[3].decision, "HOLD"); // MD-004 (Class D + VBHN)
    assert.equal(csvReport.products[4].decision, "HOLD"); // RX-005
    assert.equal(csvReport.citations.vbhnCount, 1);

    const badCopy = await auditCopyDocument({
      filePath: "samples/ad-copy-violations.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(badCopy.decision, "HOLD");
    assert.ok(badCopy.allFindings.some((f) => f.ruleId === "prohibited-curative-claim"));
    assert.ok(badCopy.allFindings.some((f) => f.ruleId === "supplement-missing-mandatory-disclaimer"));
    assert.ok(badCopy.allFindings.some((f) => f.ruleId === "citation-expired-superseded"));
    assert.ok(badCopy.allFindings.some((f) => f.ruleId === "citation-vbhn-non-operative"));

    const goodCopy = await auditCopyDocument({
      filePath: "samples/ad-copy-compliant.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(goodCopy.decision, "ALLOW");
    assert.equal(goodCopy.allFindings.length, 0);

    // Reporters: SARIF 2.1.0, Markdown, JSON, Formula-Safe CSV
    const sarif = buildSarifReport(badCopy);
    assert.equal(sarif.$schema, SARIF_SCHEMA_URL);
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results.length, badCopy.allFindings.length);

    const md = formatMarkdownReport(csvReport);
    assert.ok(md.includes("VBHN"));
    assert.ok(md.includes("Not legal advice, not medical advice, and not tax advice"));
    assert.ok(md.includes("Không phải tư vấn pháp lý, không phải tư vấn y tế và không phải tư vấn thuế"));

    const csvOut = formatCsvReport(csvReport);
    assert.ok(csvOut.includes("product_id,product_name,category"));
    assert.ok(formatJsonReport(csvReport).includes('"decision": "HOLD"'));
  });
});

describe("Live mode against loopback mock DOS Legal Core API (procedures, hs-codes, citations/verify, effectiveness)", () => {
  it("calls canonical DOS Legal Core REST v1 endpoints with OpenAPI HsCodeDetail shape, routes URIs to /effectiveness, and enforces fail-closed citation verdicts", async () => {
    const calls = [];
    const mockServer = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const bodyText = Buffer.concat(chunks).toString("utf8");
        calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, bodyText });
        res.writeHead(200, { "Content-Type": "application/json" });
        if (req.url.startsWith("/v1/law/procedures/2.002043")) {
          res.end(JSON.stringify(getOfflineProcedure("2.002043", "2026-07-01")));
          return;
        }
        if (req.url.startsWith("/v1/law/procedures/9.999999")) {
          // Malformed empty 200 payload -> must fail closed with 502 MALFORMED_PROCEDURE_RESPONSE
          res.end(JSON.stringify({}));
          return;
        }
        if (req.url.startsWith("/v1/law/hs-codes/33049930")) {
          // Canonical OpenAPI HsCodeDetail schema (code_formatted + rates[])
          res.end(
            JSON.stringify({
              code: "33049930",
              code_formatted: "3304.99.30",
              parent_code: "330499",
              level: 8,
              chapter: "33",
              description_vi: "Kem dưỡng da",
              description_en: "Skin care cream",
              unit_vi: null,
              unit_en: null,
              source_doc_uri: null,
              source_url: null,
              valid_range: ["2022-01-01", null],
              updated_at: "2026-01-01T00:00:00Z",
              breadcrumb: [],
              children: [],
              rates: [
                { regime: "MFN", rate_pct: 20, rate_text: "20%", co_form: null },
                { regime: "VKFTA", rate_pct: 0, rate_text: "0%", co_form: "Form VK" },
              ],
              as_of: "2026-07-01",
            }),
          );
          return;
        }
        if (req.url === "/v1/law/citations/verify") {
          const parsed = JSON.parse(bodyText);
          if (parsed.cited_doc_number === "99/2025/NĐ-CP") {
            // Non-VBHN partially_supported with effective_on_date: null -> must fail closed!
            res.end(
              JSON.stringify({
                verdict: "partially_supported",
                citation_exists: true,
                effective_on_date: null,
                evidence_pack: { confidence: "medium", evidence: [], warnings: [] },
              }),
            );
            return;
          }
          if (parsed.cited_doc_number === "88/2025/NĐ-CP") {
            // insufficient_evidence -> must fail closed!
            res.end(
              JSON.stringify({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: true,
                evidence_pack: { confidence: "insufficient_evidence", evidence: [], warnings: [] },
              }),
            );
            return;
          }
          res.end(
            JSON.stringify({
              verdict: "supported",
              citation_exists: true,
              effective_on_date: true,
              evidence_pack: {
                confidence: "high",
                evidence: [
                  {
                    doc_uri: "vn/tt/2011/06-2011-tt-byt",
                    doc_number: "06/2011/TT-BYT",
                    doc_type: "tt",
                  },
                ],
                warnings: [],
              },
            }),
          );
          return;
        }
        if (req.url === "/v1/law/effectiveness") {
          const parsed = JSON.parse(bodyText);
          if (!parsed.doc_uri_or_node_uri || !parsed.as_of_date) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                error: { code: "INVALID_REQUEST", message: "doc_uri_or_node_uri is required" },
              }),
            );
            return;
          }
          res.end(
            JSON.stringify({
              uri: parsed.doc_uri_or_node_uri,
              as_of_date: parsed.as_of_date,
              effectiveness_status: "effective",
              valid_range: ["2018-02-02", null],
              modifying_edges: [],
              warnings: [],
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end(JSON.stringify({ error: "not found" }));
      });
    });

    await new Promise((r) => mockServer.listen(0, "127.0.0.1", r));
    try {
      const { port } = mockServer.address();
      const auditor = createVnHealthcareDvcqgAuditor({
        offline: false,
        apiKey: "dos_sk_mock_loopback_key_123456",
        baseUrl: `http://127.0.0.1:${port}/v1/law`,
        allowLoopbackHttp: true,
      });

      const report = await auditor.auditDossierBatch(
        [
          {
            product_id: "LIVE-1",
            product_name: "Live Cosmetic Cream",
            category: "cosmetics",
            registration_number: "111/25/CBMP-QLD",
            registration_type: "cosmetic_notification",
            hs_code: "3304.99.30",
            fta_claimed: "VKFTA",
            procedure_code: "2.002043",
            cited_doc_number: "06/2011/TT-BYT",
          },
          {
            product_id: "LIVE-MISSING-FTA",
            product_name: "Cosmetic with unavailable FTA",
            category: "cosmetics",
            registration_number: "112/25/CBMP-QLD",
            registration_type: "cosmetic_notification",
            hs_code: "3304.99.30",
            fta_claimed: "VIFTA",
          },
        ],
        { asOfDate: "2026-07-01" },
      );
      assert.equal(report.mode, "live");
      assert.equal(report.decision, "HOLD");
      assert.equal(report.products[0].hs_verification.code_formatted, "3304.99.30");
      assert.equal(report.products[0].hs_verification.requested_rate_pct, 0);
      assert.ok(
        report.products[1].findings.some((f) => f.ruleId === "hs-fta-regime-not-found"),
      );
      assert.ok(calls.every((c) => c.auth === "Bearer dos_sk_mock_loopback_key_123456"));

      // Canonical URI in copy must route through POST /v1/law/effectiveness (never mangled to /citations/verify)
      const uriCopy = await auditor.auditCopyText(
        "Sản phẩm tuân thủ vn/nd/2018/15-2018-nd-cp. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
        { category: "health_supplement", asOfDate: "2026-07-01" },
      );
      assert.equal(uriCopy.decision, "ALLOW");
      assert.ok(
        calls.some(
          (c) =>
            c.url === "/v1/law/effectiveness" &&
            c.bodyText.includes('"doc_uri_or_node_uri":"vn/nd/2018/15-2018-nd-cp"'),
        ),
      );
      assert.ok(!calls.some((c) => c.url === "/v1/law/citations/verify" && c.bodyText.includes("VN/ND")));

      // Fail-closed on partially_supported / effective_on_date=null and insufficient_evidence
      const partialRes = await auditor.verifyCitation("99/2025/NĐ-CP", "2026-07-01");
      assert.ok(partialRes.finding);
      assert.equal(partialRes.finding.ruleId, "citation-unverified-fail-closed");

      const insuffRes = await auditor.verifyCitation("88/2025/NĐ-CP", "2026-07-01");
      assert.ok(insuffRes.finding);
      assert.equal(insuffRes.finding.ruleId, "citation-insufficient-evidence");

      // Malformed 200 {} on /v1/law/procedures/{code} must fail closed with 502
      const badProc = await auditor.getProcedure("9.999999", { asOfDate: "2026-07-01" });
      assert.equal(badProc.ok, false);
      assert.equal(badProc.status, 502);
      assert.equal(badProc.error.code, "MALFORMED_PROCEDURE_RESPONSE");
    } finally {
      await new Promise((r) => mockServer.close(r));
    }
  });
});

describe("Hardened Loopback HTTP Server & CLI Integration", () => {
  it("serves endpoints, enforces 413 payload cap, blocks dos_sk_ leaks, and verifies HMAC webhooks", async () => {
    const webhookSecret = "9a8f7e6d5c4b3a29182736455463728190abcdef12345678";
    const server = createHealthcareComplianceServer({
      offline: true,
      webhookSecret,
      requireWebhookSignature: true,
      maxBodyBytes: 512,
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));

    try {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;

      // 1. Healthz (unauthenticated) + security headers
      const hRes = await fetch(`${base}/healthz`);
      assert.equal(hRes.status, 200);
      assert.equal(hRes.headers.get("x-content-type-options"), "nosniff");
      assert.equal(hRes.headers.get("cache-control"), "no-store");

      // 2. Client dos_sk_ leak rejected (400)
      const leakRes = await fetch(`${base}/v1/healthcare/procedures/2.002043?k=dos_sk_mock_leak123`);
      assert.equal(leakRes.status, 400);
      const leakJson = await leakRes.json();
      assert.equal(leakJson.error.code, "CLIENT_API_KEY_FORBIDDEN");

      // 3. Missing HMAC rejected (401)
      const unauthRes = await fetch(`${base}/v1/healthcare/procedures/2.002043`);
      assert.equal(unauthRes.status, 401);

      // 4. Signed GET /v1/healthcare/procedures/1.001193
      const ts = Math.floor(Date.now() / 1000);
      const procPath = "/v1/healthcare/procedures/1.001193?as_of_date=2026-07-01";
      const procSig = signWebhookPayload(webhookSecret, ts, "", { method: "GET", path: procPath });
      const procRes = await fetch(`${base}${procPath}`, {
        headers: {
          "x-compliance-timestamp": String(ts),
          "x-compliance-signature": procSig,
        },
      });
      assert.equal(procRes.status, 200);
      const procData = await procRes.json();
      assert.equal(procData.name, "Đăng ký khai sinh");

      // 5. Signed POST /v1/healthcare/audit/copy?format=sarif
      const copyPath = "/v1/healthcare/audit/copy?format=sarif";
      const copyBody = JSON.stringify({
        text: "Thực phẩm bảo vệ sức khỏe chữa bệnh ung thư.",
        category: "health_supplement",
        as_of_date: "2026-07-01",
      });
      const copySig = signWebhookPayload(webhookSecret, ts, copyBody, {
        method: "POST",
        path: copyPath,
      });
      const copyRes = await fetch(`${base}${copyPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-compliance-timestamp": String(ts),
          "x-compliance-signature": copySig,
        },
        body: copyBody,
      });
      assert.equal(copyRes.status, 200);
      const sarifJson = await copyRes.json();
      assert.equal(sarifJson.version, "2.1.0");
      assert.ok(sarifJson.runs[0].results.length >= 2);

      // 6. Oversized payload returns 413 PAYLOAD_TOO_LARGE
      const bigBody = JSON.stringify({ text: "A".repeat(1024) });
      const bigRes = await fetch(`${base}/v1/healthcare/audit/copy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bigBody,
      });
      assert.equal(bigRes.status, 413);
      const bigJson = await bigRes.json();
      assert.equal(bigJson.error.code, "PAYLOAD_TOO_LARGE");

      // 7. Signed POST /v1/healthcare/effectiveness (using canonical doc_uri_or_node_uri)
      const effPath = "/v1/healthcare/effectiveness";
      const effBody = JSON.stringify({
        doc_uri_or_node_uri: "vn/nd/2021/01-nd-cp",
        as_of_date: "2026-07-01",
      });
      const effSig = signWebhookPayload(webhookSecret, ts, effBody, {
        method: "POST",
        path: effPath,
      });
      const effRes = await fetch(`${base}${effPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-compliance-timestamp": String(ts),
          "x-compliance-signature": effSig,
        },
        body: effBody,
      });
      assert.equal(effRes.status, 200);
      const effData = await effRes.json();
      assert.equal(effData.effectiveness_status, "expired");
      assert.equal(effData.replaced_by_doc_number, "168/2025/NĐ-CP");

      // 8. Invalid as_of_date on /v1/healthcare/citations/verify returns 400 INVALID_AS_OF_DATE (not 502)
      const citPath = "/v1/healthcare/citations/verify";
      const citBody = JSON.stringify({
        cited_doc_number: "15/2018/NĐ-CP",
        as_of_date: "2026-02-30",
      });
      const citSig = signWebhookPayload(webhookSecret, ts, citBody, {
        method: "POST",
        path: citPath,
      });
      const citBadRes = await fetch(`${base}${citPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-compliance-timestamp": String(ts),
          "x-compliance-signature": citSig,
        },
        body: citBody,
      });
      assert.equal(citBadRes.status, 400);
      const citBadJson = await citBadRes.json();
      assert.equal(citBadJson.error.code, "INVALID_AS_OF_DATE");

      // 9. POST /v1/healthcare/audit/dossiers without query as_of_date respects JSON envelope & row-level dates
      const dossierPath = "/v1/healthcare/audit/dossiers";
      const dossierBody = JSON.stringify({
        as_of_date: "2025-06-30",
        products: [
          {
            product_id: "RX-ENV",
            category: "pharmacy",
            registration_number: "VD-12345-24",
            registration_type: "drug_circulation_registration",
            pharmacy_ecommerce: true,
            prescription_drug: true,
          },
          {
            product_id: "RX-ROW-POST",
            category: "pharmacy",
            registration_number: "VD-12346-24",
            registration_type: "drug_circulation_registration",
            pharmacy_ecommerce: true,
            prescription_drug: true,
            as_of_date: "2025-07-01",
          },
        ],
      });
      const dossierSig = signWebhookPayload(webhookSecret, ts, dossierBody, {
        method: "POST",
        path: dossierPath,
      });
      const dossierRes = await fetch(`${base}${dossierPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-compliance-timestamp": String(ts),
          "x-compliance-signature": dossierSig,
        },
        body: dossierBody,
      });
      assert.equal(dossierRes.status, 200);
      const dossierJson = await dossierRes.json();
      assert.equal(dossierJson.asOfDate, "2025-06-30");
      assert.equal(dossierJson.products[0].decision, "WARN"); // envelope 2025-06-30 -> pre-cutover WARN
      assert.equal(dossierJson.products[1].as_of_date, "2025-07-01");
      assert.equal(dossierJson.products[1].decision, "HOLD"); // row 2025-07-01 -> post-cutover HOLD

      // 10. UTF-8 BOM + unicode-escaped dos_sk_ in JSON body must be rejected (400 CLIENT_API_KEY_FORBIDDEN)
      const bomLeakBody = '\uFEFF{"products":[{"category":"cosmetics","product_name":"\\u0064os_sk_mock_bom123"}]}';
      const bomLeakSig = signWebhookPayload(webhookSecret, ts, bomLeakBody, {
        method: "POST",
        path: dossierPath,
      });
      const bomLeakRes = await fetch(`${base}${dossierPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-compliance-timestamp": String(ts),
          "x-compliance-signature": bomLeakSig,
        },
        body: bomLeakBody,
      });
      assert.equal(bomLeakRes.status, 400);
      const bomLeakJson = await bomLeakRes.json();
      assert.equal(bomLeakJson.error.code, "CLIENT_API_KEY_FORBIDDEN");
    } finally {
      await new Promise((r) => server.close(r));
    }

    // 11. Server configured with defaultAsOfDate="2025-06-30" must NOT override payload envelope date "2026-07-01"
    const serverWithDefault = createHealthcareComplianceServer({
      offline: true,
      defaultAsOfDate: "2025-06-30",
    });
    await new Promise((r) => serverWithDefault.listen(0, "127.0.0.1", r));
    try {
      const { port } = serverWithDefault.address();
      const baseDef = `http://127.0.0.1:${port}`;
      const resPost = await fetch(`${baseDef}/v1/healthcare/audit/dossiers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          as_of_date: "2026-07-01",
          products: [
            {
              product_id: "RX-POST",
              category: "pharmacy",
              registration_number: "VD-12345-24",
              registration_type: "drug_circulation_registration",
              pharmacy_ecommerce: true,
              prescription_drug: true,
            },
          ],
        }),
      });
      assert.equal(resPost.status, 200);
      const dataPost = await resPost.json();
      assert.equal(dataPost.asOfDate, "2026-07-01");
      assert.equal(dataPost.decision, "HOLD");

      const resFallback = await fetch(`${baseDef}/v1/healthcare/audit/dossiers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          products: [
            {
              product_id: "RX-FALLBACK",
              category: "pharmacy",
              registration_number: "VD-12345-24",
              registration_type: "drug_circulation_registration",
              pharmacy_ecommerce: true,
              prescription_drug: true,
            },
          ],
        }),
      });
      assert.equal(resFallback.status, 200);
      const dataFallback = await resFallback.json();
      assert.equal(dataFallback.asOfDate, "2025-06-30");
      assert.equal(dataFallback.decision, "WARN");

      // 12. POST /v1/healthcare/audit/copy parses string "true" for has_advertising and rejects invalid "maybe" with 400
      const adTrueRes = await fetch(`${baseDef}/v1/healthcare/audit/copy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: `Hỗ trợ bổ sung Vitamin D3. ${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}.`,
          category: "health_supplement",
          has_advertising: "true",
        }),
      });
      assert.equal(adTrueRes.status, 200);
      const adTrueData = await adTrueRes.json();
      assert.equal(adTrueData.decision, "HOLD");
      assert.ok(adTrueData.allFindings.some((f) => f.ruleId === "advertising-missing-confirmation"));

      const adBadRes = await fetch(`${baseDef}/v1/healthcare/audit/copy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "Nội dung quảng cáo.",
          category: "cosmetics",
          has_advertising: "maybe",
        }),
      });
      assert.equal(adBadRes.status, 400);

      // Unsupported ?format=sarfi must return 400 INVALID_QUERY_PARAM
      const badFmtRes = await fetch(`${baseDef}/v1/healthcare/audit/copy?format=sarfi`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Nội dung.", category: "cosmetics" }),
      });
      assert.equal(badFmtRes.status, 400);
      const badFmtJson = await badFmtRes.json();
      assert.equal(badFmtJson.error.code, "INVALID_QUERY_PARAM");

      // Unknown JSON key on /v1/healthcare/audit/copy (e.g. mistyped hasAdvertising) returns 400 UNKNOWN_PAYLOAD_FIELD
      const badKeyRes = await fetch(`${baseDef}/v1/healthcare/audit/copy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Nội dung.", hasAdvertising: true }),
      });
      assert.equal(badKeyRes.status, 400);
      const badKeyJson = await badKeyRes.json();
      assert.equal(badKeyJson.error.code, "UNKNOWN_PAYLOAD_FIELD");

      // Wrong Content-Type (application/x-www-form-urlencoded) on /v1/healthcare/audit/copy returns 415
      const wrongCtRes = await fetch(`${baseDef}/v1/healthcare/audit/copy`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: JSON.stringify({ text: "Nội dung.", has_advertising: true }),
      });
      assert.equal(wrongCtRes.status, 415);

      // Missing Content-Type with JSON body starting with '{' parses as JSON and blocks escaped dos_sk_
      const noCtLeakRes = await fetch(`${baseDef}/v1/healthcare/audit/copy`, {
        method: "POST",
        body: '{"text":"dos\\u005fsk_mock_noct123","has_advertising":true}',
      });
      assert.equal(noCtLeakRes.status, 400);
      assert.equal((await noCtLeakRes.json()).error.code, "CLIENT_API_KEY_FORBIDDEN");
    } finally {
      await new Promise((r) => serverWithDefault.close(r));
    }

    // 13. Passing webhookSecret without explicit requireWebhookSignature auto-enforces 401 on unauthenticated calls
    const autoHmacServer = createHealthcareComplianceServer({
      offline: true,
      webhookSecret,
    });
    await new Promise((r) => autoHmacServer.listen(0, "127.0.0.1", r));
    try {
      const { port } = autoHmacServer.address();
      const unauth = await fetch(`http://127.0.0.1:${port}/v1/healthcare/procedures/2.002043`);
      assert.equal(unauth.status, 401);
    } finally {
      await new Promise((r) => autoHmacServer.close(r));
    }
  });

  it("verifies verifyWebhookSignature replay window & duplicate headers", () => {
    const secret = "9a8f7e6d5c4b3a29182736455463728190abcdef12345678";
    const nowMs = Date.parse("2026-07-01T10:00:00Z");
    const oldTs = Math.floor(nowMs / 1000) - 600;
    const sig = signWebhookPayload(secret, oldTs, "body");
    const stale = verifyWebhookSignature({
      secret,
      rawBody: "body",
      headers: { "x-compliance-timestamp": String(oldTs), "x-compliance-signature": sig },
      nowMs,
    });
    assert.equal(stale.ok, false);
    assert.equal(stale.code, "WEBHOOK_TIMESTAMP_OUT_OF_WINDOW");

    const dup = verifyWebhookSignature({
      secret,
      rawBody: "body",
      headers: {
        "x-compliance-timestamp": ["1", "2"],
        "x-compliance-signature": sig,
      },
      nowMs,
    });
    assert.equal(dup.ok, false);
    assert.equal(dup.code, "DUPLICATE_WEBHOOK_HEADER");
  });

  it("runs CLI offline demo and --fail-on-severity exit code 2 vs compliant exit code 0", async () => {
    const demo = await runCli(["--offline", "--as-of", "2026-07-01"]);
    assert.equal(demo.exitCode, 0);
    assert.ok(demo.stdout.includes("[offline_demo]"));
    assert.ok(demo.stdout.includes("Disclaimer (EN):"));
    assert.ok(demo.stdout.includes("Miễn trừ (VI):"));

    const failRun = await runCli([
      "samples/ad-copy-violations.md",
      "--workspace",
      STARTER_DIR,
      "--offline",
      "--as-of",
      "2026-07-01",
      "--format",
      "sarif",
      "--fail-on-severity",
      "critical",
    ]);
    assert.equal(failRun.exitCode, 2);
    const parsedSarif = JSON.parse(failRun.stdout);
    assert.equal(parsedSarif.version, "2.1.0");

    const passRun = await runCli([
      "samples/ad-copy-compliant.md",
      "--workspace",
      STARTER_DIR,
      "--offline",
      "--as-of",
      "2026-07-01",
      "--fail-on-severity",
      "low",
    ]);
    assert.equal(passRun.exitCode, 0);
    assert.equal(BILINGUAL_DISCLAIMER.en.includes("not medical advice"), true);

    // Demo SARIF must emit distinct automationDetails.id per run for GitHub Code Scanning
    const demoSarif = await runCli(["--offline", "--as-of", "2026-07-01", "--format", "sarif"]);
    assert.equal(demoSarif.exitCode, 0);
    const parsedDemoSarif = JSON.parse(demoSarif.stdout);
    assert.equal(parsedDemoSarif.runs.length, 2);
    assert.notEqual(
      parsedDemoSarif.runs[0].automationDetails.id,
      parsedDemoSarif.runs[1].automationDetails.id,
    );

    // CLI --advertising flag enforces XNQC gate and exits 2 under --fail-on-hold
    const tmpWs = mkdtempSync(join(tmpdir(), "vn-hc-cli-ad-"));
    try {
      writeFileSync(
        join(tmpWs, "ad-no-xnqc.md"),
        `Thực phẩm bảo vệ sức khỏe bổ sung Vitamin D3.\n${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}.\n`,
        "utf8",
      );
      const cliAdFail = await runCli([
        "ad-no-xnqc.md",
        "--workspace",
        tmpWs,
        "--offline",
        "--advertising",
        "--as-of",
        "2026-07-01",
        "--fail-on-hold",
      ]);
      assert.equal(cliAdFail.exitCode, 2);

      // COMPLIANCE_AS_OF_DATE env var acts as fallback only (does NOT override JSON envelope as_of_date)
      const envFallbackRun = await runCli(
        [
          "samples/product-dossiers-batch.json",
          "--workspace",
          STARTER_DIR,
          "--offline",
          "--format",
          "json",
        ],
        { COMPLIANCE_AS_OF_DATE: "2025-06-30" },
      );
      assert.equal(envFallbackRun.exitCode, 0);
      assert.equal(JSON.parse(envFallbackRun.stdout).asOfDate, "2026-07-01");
    } finally {
      rmSync(tmpWs, { recursive: true, force: true });
    }
  });
});
