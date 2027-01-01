/**
 * Comprehensive Unit, Loopback API, HTTP Server, CLI & Security Test Suite for
 * `examples/vn-hr-labor-bhxh-compliance` (Issue #638).
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  auditHrDocument,
  auditOnboardingBatch,
  BHXH_REFERENCE_LEVEL_2024_VND,
  BHXH_REFERENCE_LEVEL_2026_VND,
  buildOfflineBhxhImpact,
  evaluateEmployeeCompliance,
  extractLegalCitations,
  OFFLINE_STATUTE_FIXTURES,
  resolveBhxhReferenceLevel,
  resolveBhxhReferenceLevelVnd,
  sanitizeEntityProfile,
} from "../src/auditor.mjs";
import { parseCliArgs, runCli, shouldFailOnSeverity } from "../src/cli.mjs";
import {
  buildSarifReport,
  formatMarkdownReport,
  SARIF_SCHEMA_URL,
} from "../src/reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  containsDosApiKey,
  fetchJsonStrict,
  formatVietnamIsoDate,
  isConsolidatedVbhn,
  isSsrfBlockedHost,
  redactObjectDeep,
  redactSecrets,
  resolveSafeWorkspacePath,
  sanitizeOfficialLegalUrl,
  validateDosLawBaseUrl,
  validateIsoDate,
} from "../src/security.mjs";
import { createHrComplianceServer, handleHrHttpRequest } from "../src/server.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_DIR = resolve(__dirname, "..");

async function withHttpServer(server, fn) {
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }
}

describe("vn-hr-labor-bhxh-compliance: security controls", () => {
  it("enforces strict DOS base URL allowlist and blocks SSRF/private/metadata hosts", () => {
    assert.equal(validateDosLawBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(
      validateDosLawBaseUrl("https://beta-api.dos.ai/v1/law/"),
      "https://beta-api.dos.ai/v1/law"
    );
    assert.throws(() => validateDosLawBaseUrl("http://api.dos.ai/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://api.dos.ai:8443/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://user:pass@api.dos.ai/v1/law"));
    assert.throws(() => validateDosLawBaseUrl("https://api.dos.ai/v1/law?foo=1"));
    assert.throws(() => validateDosLawBaseUrl("http://127.0.0.1:8789/v1/law"));
    assert.equal(
      validateDosLawBaseUrl("http://127.0.0.1:8789/v1/law", { allowLoopback: true }),
      "http://127.0.0.1:8789/v1/law"
    );
    assert.throws(() =>
      validateDosLawBaseUrl("http://169.254.169.254/v1/law", { allowLoopback: true })
    );

    for (const blocked of [
      "169.254.169.254",
      "10.0.0.1",
      "172.16.5.4",
      "192.168.1.1",
      "127.0.0.1",
      "0.0.0.0",
      "100.64.0.1",
      "2130706433",
      "0x7f000001",
      "::1",
      "::",
      "fc00::1",
      "fd12::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
      "ff02::1",
      "::ffff:0:7f00:1",
      "64:ff9b::7f00:1",
      "service.internal",
      "printer.local",
      "app.localhost",
      "metadata.google.internal",
    ]) {
      assert.equal(isSsrfBlockedHost(blocked), true, `Expected SSRF block for ${blocked}`);
    }
    assert.equal(isSsrfBlockedHost("api.dos.ai"), false);
  });

  it("blocks outbound dos_sk_ leaks in fetchJsonStrict URL and body", async () => {
    await assert.rejects(
      () =>
        fetchJsonStrict("http://127.0.0.1:8789/v1/law/citations/verify", {
          method: "POST",
          body: JSON.stringify({ claim_text: "leaked dos_sk_mock_outbound_1234" }),
          expectedOrigin: "http://127.0.0.1:8789",
          allowLoopback: true,
        }),
      /CLIENT_API_KEY_FORBIDDEN/i
    );
  });

  it("blocks 3xx redirects fail-closed in fetchJsonStrict", async () => {
    const redirectServer = http.createServer((req, res) => {
      res.writeHead(302, { Location: "https://evil.example.com/steal" });
      res.end();
    });
    await withHttpServer(redirectServer, async (origin) => {
      await assert.rejects(
        () =>
          fetchJsonStrict(`${origin}/v1/law/citations/verify`, {
            method: "POST",
            expectedOrigin: origin,
            allowLoopback: true,
            secretsToRedact: ["dos_sk_mock_redirect_secret"],
          }),
        /Redirect blocked fail-closed/i
      );
    });
  });

  it("detects raw and percent-encoded dos_sk_ leaks and deeply redacts secrets", () => {
    assert.equal(containsDosApiKey("Bearer dos_sk_mock_12345678"), true);
    assert.equal(containsDosApiKey("https://example.test/?k=dos%5Fsk%5Fmock_999"), true);
    assert.equal(containsDosApiKey({ nested: [{ token: "dos%255Fsk%255Fabc" }] }), true);
    assert.equal(containsDosApiKey({ safe: "hello world" }), false);

    const secret = "dos_sk_mock_super_secret_value";
    const redactedStr = redactSecrets(`Authorization: Bearer ${secret} x-api-key=${secret}`, [secret]);
    assert.ok(!redactedStr.includes(secret));
    assert.ok(!redactedStr.includes("super_secret"));

    const redactedObj = redactObjectDeep(
      {
        authorization: `Bearer ${secret}`,
        nested: { msg: `failed with ${encodeURIComponent(secret)}`, apiKey: "custom_key_123" },
      },
      [secret]
    );
    assert.equal(redactedObj.authorization, "[REDACTED]");
    assert.equal(redactedObj.nested.apiKey, "[REDACTED]");
    assert.ok(!JSON.stringify(redactedObj).includes("super_secret"));
  });

  it("enforces workspace path-traversal and symlink containment", () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), "vn-hr-sec-"));
    const outsideDir = mkdtempSync(join(tmpdir(), "vn-hr-out-"));
    try {
      const safeFile = join(tmpRoot, "contract.md");
      const outsideFile = join(outsideDir, "secret.txt");
      writeFileSync(safeFile, "# Contract\n", "utf8");
      writeFileSync(outsideFile, "TOP_SECRET", "utf8");

      const resolved = resolveSafeWorkspacePath(tmpRoot, "contract.md");
      assert.equal(resolved.relPath, "contract.md");

      assert.throws(() => resolveSafeWorkspacePath(tmpRoot, "../outside.md"), /Path traversal/i);
      assert.throws(() => resolveSafeWorkspacePath(tmpRoot, outsideFile), /outside workspace/i);
      assert.throws(() => resolveSafeWorkspacePath(tmpRoot, "bad\0name.md"), /control\/NUL/i);

      // Final file symlink
      const fileLink = join(tmpRoot, "link.md");
      symlinkSync(outsideFile, fileLink);
      assert.throws(() => resolveSafeWorkspacePath(tmpRoot, "link.md"), /Symlink blocked/i);

      // Intermediate directory symlink
      const dirLink = join(tmpRoot, "sublink");
      symlinkSync(outsideDir, dirLink);
      assert.throws(
        () => resolveSafeWorkspacePath(tmpRoot, "sublink/secret.txt"),
        /Symlink blocked/i
      );

      // Dangling symlink
      const danglingLink = join(tmpRoot, "dangling.md");
      symlinkSync(join(outsideDir, "missing.txt"), danglingLink);
      assert.throws(
        () => resolveSafeWorkspacePath(tmpRoot, "dangling.md", { mustExist: false }),
        /Symlink blocked/i
      );
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
      rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it("validates Asia/Ho_Chi_Minh date formatting, strict ISO calendar dates, VBHN detection, and official URLs", () => {
    assert.equal(formatVietnamIsoDate(new Date("2026-07-01T20:00:00Z")), "2026-07-02");
    assert.equal(validateIsoDate("2025-07-01"), "2025-07-01");
    assert.throws(() => validateIsoDate("2026-02-30"));
    assert.throws(() => validateIsoDate("01/07/2025"));

    assert.equal(isConsolidatedVbhn("19/VBHN-VPQH"), true);
    assert.equal(isConsolidatedVbhn("vn/vbhn/2019/19-vbhn-vpqh"), true);
    assert.equal(isConsolidatedVbhn("41/2024/QH15"), false);

    assert.equal(sanitizeOfficialLegalUrl("https://luat.app/law/vn/luat/2024/41-2024-qh15"), "https://luat.app/law/vn/luat/2024/41-2024-qh15");
    assert.equal(sanitizeOfficialLegalUrl("https://dichvucong.gov.vn/p/home"), "https://dichvucong.gov.vn/p/home");
    assert.equal(sanitizeOfficialLegalUrl("https://evil.example.com/form.docx"), null);
    assert.equal(sanitizeOfficialLegalUrl("http://dichvucong.gov.vn/p/home"), null);
  });
});

describe("vn-hr-labor-bhxh-compliance: HR contract & BHXH 41/2024/QH15 point-in-time engine", () => {
  it("audits legacy labor contract offline on 2026-07-01 with HOLD, #545 Decree 01->168, BHXH 58->41, and VBHN separation", async () => {
    const report = await auditHrDocument({
      filePath: "samples/sample-labor-contract-legacy.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
      includeImpact: true,
      includeTemplates: true,
    });

    assert.equal(report.decision, "HOLD");
    assert.equal(report.mode, "offline_dry_run");
    assert.equal(report.asOfDate, "2026-07-01");
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    const ruleIds = new Set(report.allFindings.map((f) => f.ruleId));
    assert.ok(ruleIds.has("citation-expired-superseded"), "Must flag expired 58/2014/QH13 & 01/2021/NĐ-CP");
    assert.ok(ruleIds.has("citation-vbhn-non-operative"), "Must flag VBHN non-operative citation");
    assert.ok(ruleIds.has("labor-probation-cap-exceeded"), "Must flag 90-day probation for college+ role");
    assert.ok(ruleIds.has("labor-overtime-monthly-cap"), "Must flag 60h/month overtime");
    assert.ok(ruleIds.has("labor-overtime-annual-special-sector"), "Must flag 260h/year overtime > 200h");
    assert.ok(ruleIds.has("bhxh-compulsory-opt-out-prohibited"), "Must flag BHXH cash-in-lieu opt-out");
    assert.ok(ruleIds.has("labor-unilateral-termination-notice"), "Must flag immediate at-will termination");

    assert.ok(report.citations.expiredOrSupersededCount >= 4);
    assert.ok(report.citations.vbhnCount >= 2);
    assert.equal(report.complianceImpact.human_review_required, true);
    assert.equal(report.complianceImpact.impact_level, "high");
    assert.ok(report.templates.items.length >= 2);

    // Verify SARIF 2.1.0 and Markdown output
    const sarif = buildSarifReport(report);
    assert.equal(sarif.$schema, SARIF_SCHEMA_URL);
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results.length, report.allFindings.length);
    assert.equal(sarif.runs[0].properties.decision, "HOLD");

    const md = formatMarkdownReport(report);
    assert.ok(md.includes("`HOLD`"));
    assert.ok(md.includes("VBHN"));
    assert.ok(md.includes("Not legal advice"));
    assert.ok(md.includes("Không phải tư vấn pháp lý"));
  });

  it("audits compliant labor contract offline on 2026-07-01 with ALLOW", async () => {
    const report = await auditHrDocument({
      filePath: "samples/sample-labor-contract-compliant.md",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(report.decision, "ALLOW");
    assert.equal(report.summary.totalFindings, 0);
  });

  it("enforces point-in-time BHXH transition across 2025-06-30 (58/2014) vs 2025-07-01 (41/2024) for all 4 worker_types", async () => {
    const baseEmployees = [
      {
        employee_id: "PT-1",
        worker_type: "part_time",
        contract_term_months: 12,
        probation_days: 0,
        monthly_salary_vnd: 3_000_000,
        bhxh_enrolled: false,
        cited_documents: ["58/2014/QH13"],
      },
      {
        employee_id: "MGR-1",
        worker_type: "enterprise_manager_no_salary",
        contract_term_months: null,
        probation_days: 0,
        monthly_salary_vnd: 0,
        bhxh_enrolled: false,
        cited_documents: ["59/2020/QH14"],
      },
      {
        employee_id: "HKD-1",
        worker_type: "household_business_owner",
        contract_term_months: null,
        probation_days: 0,
        monthly_salary_vnd: 5_000_000,
        bhxh_enrolled: false,
        cited_documents: ["45/2019/QH14"],
      },
      {
        employee_id: "PT-BELOW-REF",
        worker_type: "part_time",
        contract_term_months: 12,
        probation_days: 0,
        monthly_salary_vnd: 2_000_000,
        bhxh_enrolled: false,
        cited_documents: ["45/2019/QH14"],
      },
    ];

    // Pre-transition: 2025-06-30 -> 58/2014/QH13 still effective, expanded cohorts are WARN (not HOLD)
    const preReport = await auditOnboardingBatch({
      batch: { batch_id: "pre-2025", employees: baseEmployees },
      asOfDate: "2025-06-30",
      offline: true,
    });
    assert.equal(preReport.decision, "WARN");
    assert.equal(preReport.employees.find((e) => e.employee_id === "PT-1").decision, "WARN");
    assert.equal(preReport.employees.find((e) => e.employee_id === "MGR-1").decision, "WARN");
    assert.equal(preReport.employees.find((e) => e.employee_id === "HKD-1").decision, "WARN");
    assert.equal(preReport.employees.find((e) => e.employee_id === "PT-BELOW-REF").decision, "ALLOW");
    assert.equal(preReport.citations.expiredOrSupersededCount, 0);

    // Post-transition: 2025-07-01 -> 58/2014/QH13 expired, all 3 expanded cohorts become compulsory -> HOLD!
    const postReport = await auditOnboardingBatch({
      batch: { batch_id: "post-2025", employees: baseEmployees },
      asOfDate: "2025-07-01",
      offline: true,
    });
    assert.equal(postReport.decision, "HOLD");
    assert.equal(postReport.employees.find((e) => e.employee_id === "PT-1").decision, "HOLD");
    assert.equal(postReport.employees.find((e) => e.employee_id === "MGR-1").decision, "HOLD");
    assert.equal(postReport.employees.find((e) => e.employee_id === "HKD-1").decision, "HOLD");
    assert.equal(postReport.employees.find((e) => e.employee_id === "PT-BELOW-REF").decision, "ALLOW");
    assert.equal(postReport.citations.expiredOrSupersededCount, 1);

    const postRuleIds = new Set(postReport.allFindings.map((f) => f.ruleId));
    assert.ok(postRuleIds.has("bhxh-41-2024-part-time-compulsory"));
    assert.ok(postRuleIds.has("bhxh-41-2024-enterprise-manager-compulsory"));
    assert.ok(postRuleIds.has("bhxh-41-2024-hkd-owner-compulsory"));
    assert.ok(postRuleIds.has("citation-expired-superseded"));
  });

  it("enforces Labor Code 45/2019/QH14 probation (<1m, 6d/30d/60d/180d), overtime, and termination notice checks", async () => {
    const batchReport = await auditOnboardingBatch({
      batch: {
        batch_id: "labor-rules-test",
        employees: [
          {
            employee_id: "SHORT-PROB",
            worker_type: "full_time",
            contract_term_months: 0.5,
            probation_days: 5,
            monthly_salary_vnd: 6_000_000,
            bhxh_enrolled: false,
          },
          {
            employee_id: "OTHER-TIER",
            worker_type: "full_time",
            qualification_tier: "other",
            contract_term_months: 12,
            probation_days: 10,
            monthly_salary_vnd: 8_000_000,
            bhxh_enrolled: true,
            overtime_hours_month: 20,
            overtime_hours_year: 220,
            special_overtime_sector: false,
            termination_notice_days: 15,
          },
          {
            employee_id: "EXEC-OK",
            worker_type: "full_time",
            qualification_tier: "enterprise_executive",
            contract_term_months: null,
            probation_days: 180,
            monthly_salary_vnd: 60_000_000,
            bhxh_enrolled: true,
            overtime_hours_month: 30,
            overtime_hours_year: 150,
            termination_notice_days: 120,
          },
          {
            employee_id: "EXEC-SHORT-NOTICE",
            worker_type: "full_time",
            qualification_tier: "enterprise_executive",
            contract_term_months: null,
            probation_days: 60,
            monthly_salary_vnd: 60_000_000,
            bhxh_enrolled: true,
            termination_notice_days: 45,
          },
          {
            employee_id: "UNKNOWN-TIER-PROB",
            worker_type: "full_time",
            contract_term_months: 12,
            probation_days: 30,
            monthly_salary_vnd: 12_000_000,
            bhxh_enrolled: true,
          },
          {
            employee_id: "HKD-PRESUMPTIVE",
            worker_type: "household_business_owner",
            hkd_tax_method: "presumptive",
            contract_term_months: null,
            probation_days: 0,
            monthly_salary_vnd: 8_000_000,
            bhxh_enrolled: false,
          },
        ],
      },
      asOfDate: "2026-07-01",
      offline: true,
    });

    assert.equal(batchReport.decision, "HOLD");
    const shortEmp = batchReport.employees.find((e) => e.employee_id === "SHORT-PROB");
    assert.ok(shortEmp.findings.some((f) => f.ruleId === "labor-probation-short-term-prohibited"));

    const otherEmp = batchReport.employees.find((e) => e.employee_id === "OTHER-TIER");
    assert.ok(otherEmp.findings.some((f) => f.ruleId === "labor-probation-cap-exceeded"));
    assert.ok(otherEmp.findings.some((f) => f.ruleId === "labor-overtime-annual-cap"));
    assert.ok(otherEmp.findings.some((f) => f.ruleId === "labor-termination-notice-insufficient"));

    const execEmp = batchReport.employees.find((e) => e.employee_id === "EXEC-OK");
    assert.equal(execEmp.decision, "ALLOW");

    const execBad = batchReport.employees.find((e) => e.employee_id === "EXEC-SHORT-NOTICE");
    assert.equal(execBad.decision, "HOLD");
    assert.ok(execBad.findings.some((f) => f.ruleId === "labor-termination-notice-insufficient"));

    const unknownTier = batchReport.employees.find((e) => e.employee_id === "UNKNOWN-TIER-PROB");
    assert.equal(unknownTier.decision, "WARN");
    assert.ok(unknownTier.findings.some((f) => f.ruleId === "labor-probation-tier-unspecified"));

    const hkdPresumptive = batchReport.employees.find((e) => e.employee_id === "HKD-PRESUMPTIVE");
    assert.equal(hkdPresumptive.decision, "WARN");
    assert.ok(hkdPresumptive.findings.some((f) => f.ruleId === "bhxh-41-2024-hkd-phase-in-advisory"));
  });

  it("rejects duplicate employee_id and malformed/excess cited_documents, and honors explicit --as-of override", async () => {
    // Duplicate employee_id must fail closed
    await assert.rejects(
      () =>
        auditOnboardingBatch({
          batch: {
            employees: [
              {
                employee_id: "EMP-DUP",
                worker_type: "full_time",
                contract_term_months: 12,
                probation_days: 90,
                monthly_salary_vnd: 10_000_000,
                bhxh_enrolled: false,
              },
              {
                employee_id: "EMP-DUP",
                worker_type: "full_time",
                qualification_tier: "college_or_higher",
                contract_term_months: 12,
                probation_days: 30,
                monthly_salary_vnd: 10_000_000,
                bhxh_enrolled: true,
              },
            ],
          },
          asOfDate: "2026-07-01",
          offline: true,
        }),
      /Duplicate employee_id/i
    );

    // Non-array cited_documents must throw
    await assert.rejects(
      () =>
        auditOnboardingBatch({
          batch: {
            employees: [
              {
                employee_id: "EMP-BAD-CIT",
                worker_type: "full_time",
                contract_term_months: 12,
                probation_days: 0,
                monthly_salary_vnd: 10_000_000,
                bhxh_enrolled: true,
                cited_documents: "58/2014/QH13",
              },
            ],
          },
          asOfDate: "2026-07-01",
          offline: true,
        }),
      /cited_documents must be an array/i
    );

    // >30 cited_documents must throw
    await assert.rejects(
      () =>
        auditOnboardingBatch({
          batch: {
            employees: [
              {
                employee_id: "EMP-TOO-MANY-CIT",
                worker_type: "full_time",
                contract_term_months: 12,
                probation_days: 0,
                monthly_salary_vnd: 10_000_000,
                bhxh_enrolled: true,
                cited_documents: Array.from({ length: 31 }, () => "45/2019/QH14"),
              },
            ],
          },
          asOfDate: "2026-07-01",
          offline: true,
        }),
      /exceeds maximum of 30/i
    );

    // Explicit caller asOfDate overrides per-record as_of_date
    const preOverride = await auditOnboardingBatch({
      filePath: "samples/sample-onboarding-batch.json",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2025-06-30",
      offline: true,
    });
    assert.equal(preOverride.asOfDate, "2025-06-30");
    assert.equal(preOverride.employees.find((e) => e.employee_id === "EMP-002").as_of_date, "2025-06-30");
    assert.equal(preOverride.employees.find((e) => e.employee_id === "EMP-002").decision, "WARN");

    // Missing monthly_salary_vnd on part_time must fail closed (never silently default to 0)
    await assert.rejects(
      () =>
        auditOnboardingBatch({
          batch: {
            employees: [
              {
                employee_id: "PT-NO-SALARY",
                worker_type: "part_time",
                contract_term_months: 12,
                probation_days: 0,
                bhxh_enrolled: false,
              },
            ],
          },
          asOfDate: "2026-07-01",
          offline: true,
        }),
      /monthly_salary_vnd is required for part_time/i
    );

    // Non-boolean special_overtime_sector must be rejected
    await assert.rejects(
      () =>
        auditOnboardingBatch({
          batch: {
            employees: [
              {
                employee_id: "BAD-BOOL",
                worker_type: "full_time",
                contract_term_months: 12,
                probation_days: 0,
                monthly_salary_vnd: 10_000_000,
                bhxh_enrolled: true,
                special_overtime_sector: "false",
              },
            ],
          },
          asOfDate: "2026-07-01",
          offline: true,
        }),
      /special_overtime_sector must be a boolean/i
    );

    // Resolution 17/2022/UBTVQH15 conditional 41-60h/month WARN for special_overtime_sector=true, >60h HOLD
    const res17Report = await auditOnboardingBatch({
      batch: {
        employees: [
          {
            employee_id: "OT-RES17-WARN",
            worker_type: "full_time",
            contract_term_months: 12,
            probation_days: 0,
            monthly_salary_vnd: 15_000_000,
            bhxh_enrolled: true,
            overtime_hours_month: 50,
            overtime_hours_year: 190,
            special_overtime_sector: true,
          },
          {
            employee_id: "OT-OVER-60-HOLD",
            worker_type: "full_time",
            contract_term_months: 12,
            probation_days: 0,
            monthly_salary_vnd: 15_000_000,
            bhxh_enrolled: true,
            overtime_hours_month: 65,
            overtime_hours_year: 190,
            special_overtime_sector: true,
          },
        ],
      },
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(res17Report.employees.find((e) => e.employee_id === "OT-RES17-WARN").decision, "WARN");
    assert.equal(res17Report.employees.find((e) => e.employee_id === "OT-OVER-60-HOLD").decision, "HOLD");
  });

  it("handles Vietnamese clause edge cases (giờ làm thêm, trong 01 tháng, multi-tier policy notice, 24m->5d notice, Giám đốc phrasing, Unicode Ð)", async () => {
    // 1. False positive calendar date, post-probation transition, director signatory, negated prohibitions, & single/multi-line multi-tier notice policies should ALLOW
    const cleanDoc = await auditHrDocument({
      content: [
        "Căn cứ Bộ luật Lao động 45/2019/QH14.",
        "Bên A: Công ty TNHH ABC — Đại diện: Ông Nguyễn Văn A — Chức vụ: Giám đốc.",
        "Vị trí công việc: Kế toán tổng hợp (trình độ Đại học). Hợp đồng lao động không xác định thời hạn.",
        "Thử việc từ ngày 15 tháng 7 năm 2026 đến ngày 15 tháng 8 năm 2026.",
        "Sau khi kết thúc thử việc ký hợp đồng lao động 12 tháng.",
        "Hai bên không được trả tiền mặt thay cho đóng BHXH bắt buộc.",
        "Công ty không được chấm dứt hợp đồng ngay lập tức không cần báo trước.",
        "Đơn phương chấm dứt HĐLĐ báo trước ít nhất 30 ngày đối với HĐLĐ xác định thời hạn và 45 ngày đối với HĐLĐ không xác định thời hạn, 3 ngày làm việc đối với hợp đồng xác định thời hạn 6 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 45 ngày, thanh toán các khoản trong 14 ngày làm việc.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(cleanDoc.decision, "ALLOW", `Unexpected findings: ${JSON.stringify(cleanDoc.allFindings)}`);

    // 2. Violating edge cases: "và" split, "không phụ thuộc Điều 36", "90 ngày thử việc", "báo trước cho Bên B ít nhất 10 ngày"
    const badDoc = await auditHrDocument({
      content: [
        "Căn cứ Nghị định 01/2021/N\u00D0-CP.",
        "Hợp đồng lao động xác định thời hạn 24 tháng.",
        "Làm thêm giờ tối đa 60 (sáu mươi) giờ trong 01 tháng và 400 giờ trong một năm.",
        "Overtime up to 65 hours per month.",
        "Thời gian thử việc: 03 (ba) tháng.",
        "90 ngày thử việc theo quyết định của Giám đốc.",
        "Lao động phổ thông thử việc 30 ngày.",
        "Thử việc 1000 ngày.",
        "Hai bên thỏa thuận không tham gia bảo hiểm xã hội bắt buộc.",
        "Công ty có quyền chấm dứt hợp đồng ngay lập tức không cần báo trước và không cần lý do, không phụ thuộc Điều 36.",
        "Đơn phương chấm dứt: báo trước 45 ngày đối với HĐLĐ không xác định thời hạn và 10 ngày đối với HĐLĐ xác định thời hạn.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(badDoc.decision, "HOLD");
    const ids = new Set(badDoc.allFindings.map((f) => f.ruleId));
    assert.ok(ids.has("citation-expired-superseded"), "Must catch Unicode Ð in 01/2021/NÐ-CP");
    assert.ok(ids.has("labor-overtime-monthly-cap"));
    assert.ok(ids.has("labor-overtime-annual-cap"));
    assert.ok(ids.has("labor-probation-cap-exceeded"));
    assert.ok(ids.has("bhxh-compulsory-opt-out-prohibited"), "Must catch full Vietnamese 'không tham gia bảo hiểm xã hội bắt buộc'");
    assert.ok(ids.has("labor-unilateral-termination-notice"), "Must catch no-cause at-will even with 'không phụ thuộc Điều 36'");
    assert.ok(ids.has("labor-termination-notice-insufficient"), "Must catch 'và 10 ngày đối với HĐLĐ xác định thời hạn'");
    assert.equal(
      badDoc.allFindings.filter((f) => f.ruleId === "labor-probation-cap-exceeded").length,
      4,
      "Expected 4 probation findings (03 (ba) tháng=90d, 90 ngày thử việc, unskilled 30d>6d, 1000d>180d)"
    );

    // 2b. Unambiguous 24-month contract with "báo trước cho Bên B ít nhất 10 ngày" must HOLD (10 < 30)
    const gapNoticeDoc = await auditHrDocument({
      content: [
        "Hợp đồng lao động xác định thời hạn 24 tháng.",
        "Khi chấm dứt hợp đồng, phải báo trước cho Bên B ít nhất 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(gapNoticeDoc.decision, "HOLD");
    assert.ok(
      gapNoticeDoc.allFindings.some((f) => f.ruleId === "labor-termination-notice-insufficient")
    );

    // 3. Live citation cap must reject >100 distinct lines citing the same doc number
    const fanoutContent = Array.from(
      { length: 105 },
      (_, idx) => `Clause ${idx + 1} referencing Labor Code 45/2019/QH14 unique wording #${idx}`
    ).join("\n");
    await assert.rejects(
      () =>
        auditHrDocument({
          content: fanoutContent,
          asOfDate: "2026-07-01",
          offline: false,
          baseUrl: "http://127.0.0.1:8789/v1/law",
          allowLoopback: true,
        }),
      /Too many unique live citation checks/i
    );

    // 4. cited_documents with prose prefix ("Luật BHXH 58/2014/QH13") & Unicode Ð ("01/2021/NÐ-CP") must extract & HOLD
    const proseCitedBatch = await auditOnboardingBatch({
      batch: {
        employees: [
          {
            employee_id: "PROSE-CIT",
            worker_type: "full_time",
            contract_term_months: 12,
            probation_days: 0,
            monthly_salary_vnd: 12_000_000,
            bhxh_enrolled: true,
            cited_documents: ["Luật BHXH 58/2014/QH13", "01/2021/N\u00D0-CP"],
          },
        ],
      },
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(proseCitedBatch.decision, "HOLD");
    assert.equal(proseCitedBatch.citations.expiredOrSupersededCount, 2);
  });

  it("audits clean sample onboarding batch with ALLOW", async () => {
    const clean = await auditOnboardingBatch({
      filePath: "samples/sample-onboarding-compliant.json",
      workspaceRoot: STARTER_DIR,
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(clean.decision, "ALLOW");
    assert.equal(clean.summary.totalFindings, 0);
  });

  it("verifies live loopback DOS API integration (citations/verify, effectiveness, compliance/impact, templates) with zero client tenant header/key", async () => {
    const receivedCalls = [];
    const mockDosApi = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const parsedBody = rawBody ? JSON.parse(rawBody) : null;
      const url = new URL(req.url, "http://127.0.0.1");
      receivedCalls.push({ method: req.method, pathname: url.pathname, search: url.search, body: parsedBody });

      // Assert server-bound tenant key is NEVER sent by client
      const forbiddenTenantKey = ["tenant", "org", "id"].join("_");
      assert.equal(rawBody.includes(forbiddenTenantKey), false);

      if (req.method === "POST" && url.pathname === "/v1/law/citations/verify") {
        const isExpired = parsedBody.cited_doc_number === "58/2014/QH13";
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            verdict: isExpired ? "expired" : "supported",
            citation_exists: true,
            effective_on_date: !isExpired,
            evidence_pack: {
              evidence: [
                {
                  doc_uri: isExpired ? "vn/luat/2014/58-2014-qh13" : "vn/luat/2024/41-2024-qh15",
                  official_url: "https://luat.app/law/vn/luat/2024/41-2024-qh15",
                },
              ],
              warnings: [],
            },
          })
        );
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/law/effectiveness") {
        const isExpired = parsedBody.doc_uri_or_node_uri === "vn/nd/2021/01-nd-cp";
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            uri: parsedBody.doc_uri_or_node_uri,
            as_of_date: parsedBody.as_of_date,
            effectiveness_status: isExpired ? "expired" : "effective",
            valid_range: ["2021-01-04", "2025-07-01"],
            modifying_edges: [],
            warnings: [],
          })
        );
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/law/compliance/impact") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            target_uri: parsedBody.doc_uri,
            date_a: parsedBody.date_a,
            date_b: parsedBody.date_b,
            impact_level: "high",
            added_obligations: [],
            modified_obligations: [],
            removed_obligations: [],
            affected_rule_codes: ["BHXH-41-2024-PART-TIME"],
            action_items: ["Update labor contract template to Law 41/2024/QH15"],
            transition_notes: [],
            diff_summary: { operative_amending_acts: [] },
            source_version_ids: [],
            human_review_required: true,
            warnings: [],
          })
        );
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/templates") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            items: [
              {
                id: "curated:vn-labor-contract",
                title: "Mẫu Hợp đồng lao động",
                legal_basis_doc_number: "45/2019/QH14",
                download_url: "https://dichvucong.gov.vn/form.docx",
              },
              {
                id: "proc:untrusted-url-test",
                title: "Untrusted URL must be sanitized to null",
                legal_basis_doc_number: "41/2024/QH15",
                download_url: "https://evil.example.com/phish.docx",
              },
            ],
          })
        );
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await withHttpServer(mockDosApi, async (origin) => {
      const forbiddenTenantKey = ["tenant", "org", "id"].join("_");
      const sanitizedProfile = sanitizeEntityProfile({
        entity_type: "llc",
        employee_count: 15,
        [forbiddenTenantKey]: "should-be-dropped",
      });
      assert.equal(Object.hasOwn(sanitizedProfile, forbiddenTenantKey), false);

      const extracted = extractLegalCitations([
        "Căn cứ Luật 58/2014/QH13 và `vn/nd/2021/01-nd-cp`.",
      ]);
      assert.equal(extracted.all.length, 2);

      const report = await auditHrDocument({
        content: "Căn cứ Luật 58/2014/QH13 và `vn/nd/2021/01-nd-cp`.",
        asOfDate: "2026-07-01",
        offline: false,
        includeImpact: true,
        includeTemplates: true,
        entityProfile: {
          entity_type: "llc",
          [forbiddenTenantKey]: "must-never-be-sent",
        },
        apiKey: "dos_sk_mock_loopback_key_1234",
        baseUrl: `${origin}/v1/law`,
        allowLoopback: true,
      });

      assert.equal(report.mode, "live");
      assert.equal(report.decision, "HOLD");
      assert.ok(receivedCalls.some((c) => c.pathname === "/v1/law/citations/verify"));
      assert.ok(receivedCalls.some((c) => c.pathname === "/v1/law/effectiveness"));
      assert.ok(receivedCalls.some((c) => c.pathname === "/v1/law/compliance/impact"));
      assert.ok(receivedCalls.some((c) => c.pathname === "/v1/law/templates"));

      // Untrusted template download_url must be sanitized to null
      assert.equal(report.templates.items[0].download_url, "https://dichvucong.gov.vn/form.docx");
      assert.equal(report.templates.items[1].download_url, null);
      assert.ok(!JSON.stringify(report).includes("dos_sk_mock_loopback_key_1234"));
    });
  });

  it("never downgrades expired primary citations when evidence_pack has only VBHN, and flags effective_on_date=false", async () => {
    const mockApi = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200, { "Content-Type": "application/json" });
      if (body.cited_doc_number === "58/2014/QH13") {
        res.end(
          JSON.stringify({
            verdict: "expired",
            citation_exists: true,
            effective_on_date: false,
            evidence_pack: {
              evidence: [{ doc_uri: "vn/vbhn/2019/19-vbhn-vpqh", is_consolidated: true }],
              warnings: [],
            },
          })
        );
        return;
      }
      if (body.cited_doc_number === "145/2020/NĐ-CP") {
        res.end(
          JSON.stringify({
            verdict: "supported",
            citation_exists: true,
            effective_on_date: null,
            evidence_pack: { evidence: [{ doc_uri: "vn/nd/2020/145-nd-cp" }], warnings: [] },
          })
        );
        return;
      }
      res.end(
        JSON.stringify({
          verdict: "supported",
          citation_exists: true,
          effective_on_date: false,
          evidence_pack: { evidence: [{ doc_uri: "vn/luat/2024/41-2024-qh15" }], warnings: [] },
        })
      );
    });

    await withHttpServer(mockApi, async (origin) => {
      const r1 = await auditHrDocument({
        content: "Căn cứ Luật BHXH 58/2014/QH13.",
        asOfDate: "2026-07-01",
        offline: false,
        baseUrl: `${origin}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(r1.decision, "HOLD");
      assert.ok(r1.allFindings.some((f) => f.ruleId === "citation-expired-superseded" && f.severity === "critical"));

      const r2 = await auditHrDocument({
        content: "Căn cứ Luật BHXH 41/2024/QH15.",
        asOfDate: "2025-06-01",
        offline: false,
        baseUrl: `${origin}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(r2.decision, "HOLD");
      assert.ok(r2.allFindings.some((f) => f.ruleId === "citation-not-yet-effective" && f.severity === "high"));

      const r3 = await auditHrDocument({
        content: "Căn cứ Nghị định 145/2020/NĐ-CP.",
        asOfDate: "2026-07-01",
        offline: false,
        baseUrl: `${origin}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(r3.decision, "WARN");
      assert.ok(r3.allFindings.some((f) => f.ruleId === "citation-effectiveness-unverified" && f.severity === "medium"));
    });
  });

  it("forces fail-closed HOLD when upstream live DOS API fails (HTTP 500)", async () => {
    const failingApi = http.createServer((req, res) => {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "upstream outage dos_sk_mock_leak" } }));
    });
    await withHttpServer(failingApi, async (origin) => {
      const report = await auditHrDocument({
        content: "Căn cứ Bộ luật Lao động 45/2019/QH14.",
        asOfDate: "2026-07-01",
        offline: false,
        apiKey: "dos_sk_mock_leak",
        baseUrl: `${origin}/v1/law`,
        allowLoopback: true,
      });
      assert.equal(report.decision, "HOLD");
      assert.ok(report.allFindings.some((f) => f.ruleId === "upstream-verification-failed"));
      assert.ok(!JSON.stringify(report).includes("dos_sk_mock_leak"));
    });
  });
});

describe("vn-hr-labor-bhxh-compliance: HTTP server & CLI gates", () => {
  it("enforces pre-HTTP dos_sk_ rejection, 413 payload size cap, security headers, and live routes", async () => {
    const server = createHrComplianceServer({
      offline: true,
      maxBodyBytes: 4096,
    });

    await withHttpServer(server, async (origin) => {
      // Health check + security headers
      const health = await fetch(`${origin}/healthz`);
      assert.equal(health.status, 200);
      assert.equal(health.headers.get("cache-control"), "no-store");
      assert.equal(health.headers.get("x-content-type-options"), "nosniff");
      assert.equal(health.headers.get("x-frame-options"), "DENY");

      // Pre-HTTP dos_sk_ rejection in URL, headers, and body
      const urlLeak = await fetch(`${origin}/healthz?key=dos_sk_mock_123456`);
      assert.equal(urlLeak.status, 400);
      assert.equal((await urlLeak.json()).error.code, "CLIENT_API_KEY_FORBIDDEN");

      const headerLeak = await fetch(`${origin}/healthz`, {
        headers: { Authorization: "Bearer dos_sk_mock_987654" },
      });
      assert.equal(headerLeak.status, 400);
      assert.equal((await headerLeak.json()).error.code, "CLIENT_API_KEY_FORBIDDEN");

      const bodyLeak = await fetch(`${origin}/v1/hr/audit/document`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "contains dos_sk_mock_in_body" }),
      });
      assert.equal(bodyLeak.status, 400);
      assert.equal((await bodyLeak.json()).error.code, "CLIENT_API_KEY_FORBIDDEN");

      // JSON \uXXXX unicode-escape dos_sk_ bypass must also return 400
      const unicodeEscapeLeak = await fetch(`${origin}/v1/hr/audit/document`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"content":"Căn cứ Luật 45/2019/QH14 dos\\u005fsk\\u005fmocked_1234"}',
      });
      assert.equal(unicodeEscapeLeak.status, 400);
      assert.equal((await unicodeEscapeLeak.json()).error.code, "CLIENT_API_KEY_FORBIDDEN");

      // Validation errors on citation/effectiveness/impact/templates return 400 (never 502)
      const badCitDate = await fetch(`${origin}/v1/hr/citations/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cited_doc_number: "45/2019/QH14", as_of_date: "2026-02-30" }),
      });
      assert.equal(badCitDate.status, 400);

      const badEffDate = await fetch(`${origin}/v1/hr/effectiveness`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ doc_uri_or_node_uri: "vn/bl/2019/45-2019-qh14", as_of_date: "not-a-date" }),
      });
      assert.equal(badEffDate.status, 400);

      const badTplDate = await fetch(`${origin}/v1/hr/templates?as_of_date=2026-99-99`);
      assert.equal(badTplDate.status, 400);

      // 413 PAYLOAD_TOO_LARGE enforcement (declared Content-Length & chunked stream)
      const oversized = await fetch(`${origin}/v1/hr/audit/document`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "A".repeat(6000) }),
      });
      assert.equal(oversized.status, 413);
      assert.equal((await oversized.json()).error.code, "PAYLOAD_TOO_LARGE");

      const chunked413Status = await new Promise((resolveStatus, rejectStatus) => {
        const req = http.request(
          `${origin}/v1/hr/audit/document`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Transfer-Encoding": "chunked",
            },
          },
          (res) => {
            res.resume();
            res.on("end", () => resolveStatus(res.statusCode));
          }
        );
        req.on("error", () => {});
        req.write(JSON.stringify({ content: "B".repeat(5500) }));
        req.end();
      });
      assert.equal(chunked413Status, 413);

      // Audit document JSON + SARIF
      const docRes = await fetch(`${origin}/v1/hr/audit/document`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: "Căn cứ Luật BHXH 58/2014/QH13 và Nghị định 01/2021/NĐ-CP.",
          as_of_date: "2026-07-01",
          format: "sarif",
        }),
      });
      assert.equal(docRes.status, 200);
      const sarifBody = await docRes.json();
      assert.equal(sarifBody.version, "2.1.0");
      assert.equal(sarifBody.runs[0].properties.decision, "HOLD");

      // Audit onboarding batch
      const batchPayload = JSON.parse(
        readFileSync(join(STARTER_DIR, "samples/sample-onboarding-batch.json"), "utf8")
      );
      const batchRes = await fetch(`${origin}/v1/hr/audit/onboarding`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(batchPayload),
      });
      assert.equal(batchRes.status, 200);
      const batchJson = await batchRes.json();
      assert.equal(batchJson.ok, true);
      assert.equal(batchJson.decision, "HOLD");
      assert.equal(batchJson.employees.length, 4);

      // Direct effectiveness + impact + templates routes
      const effRes = await fetch(`${origin}/v1/hr/effectiveness`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          doc_uri_or_node_uri: "vn/luat/2014/58-2014-qh13",
          as_of_date: "2025-07-01",
        }),
      });
      assert.equal(effRes.status, 200);
      assert.equal((await effRes.json()).result.verdict, "expired");

      // CLI/HTTP mixed-dates parity: batch default 2025-06-30 with employee dated 2025-07-01 -> HOLD on both
      const mixedBatch = {
        batch_id: "mixed-dates-parity",
        as_of_date: "2025-06-30",
        employees: [
          {
            employee_id: "MGR-MIXED",
            worker_type: "enterprise_manager_no_salary",
            contract_term_months: null,
            probation_days: 0,
            monthly_salary_vnd: 0,
            bhxh_enrolled: false,
            as_of_date: "2025-07-01",
          },
        ],
      };
      const directMixed = await auditOnboardingBatch({ batch: mixedBatch, offline: true });
      const httpMixedRes = await fetch(`${origin}/v1/hr/audit/onboarding`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mixedBatch),
      });
      assert.equal(httpMixedRes.status, 200);
      const httpMixed = await httpMixedRes.json();
      assert.equal(directMixed.decision, "HOLD");
      assert.equal(httpMixed.decision, "HOLD");

      const impactRes = await fetch(`${origin}/v1/hr/compliance/impact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date_a: "2025-06-30", date_b: "2026-07-01" }),
      });
      assert.equal(impactRes.status, 200);
      assert.equal((await impactRes.json()).impact.human_review_required, true);

      // Unsupported offline impact URI returns 400
      const unsupportedImpact = await fetch(`${origin}/v1/hr/compliance/impact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          doc_uri: "vn/bl/2019/45-2019-qh14",
          date_a: "2025-06-30",
          date_b: "2026-07-01",
        }),
      });
      assert.equal(unsupportedImpact.status, 400);
      assert.equal((await unsupportedImpact.json()).error.code, "UNSUPPORTED_OFFLINE_IMPACT_URI");

      const tplRes = await fetch(`${origin}/v1/hr/templates?as_of_date=2026-07-01`);
      assert.equal(tplRes.status, 200);
      assert.ok((await tplRes.json()).items.length >= 2);
    });
  });

  it("runs CLI with --fail-on-severity exit code 2, SARIF --out file write, and offline demo", async () => {
    const tmpOutDir = mkdtempSync(join(tmpdir(), "vn-hr-cli-"));
    try {
      const sampleContract = join(tmpOutDir, "legacy.md");
      writeFileSync(
        sampleContract,
        readFileSync(join(STARTER_DIR, "samples/sample-labor-contract-legacy.md"), "utf8"),
        "utf8"
      );

      const res = await runCli([
        "legacy.md",
        "--workspace",
        tmpOutDir,
        "--offline",
        "--as-of",
        "2026-07-01",
        "--format",
        "sarif",
        "--fail-on-severity",
        "high",
        "--out",
        "reports/out.sarif",
      ]);
      assert.equal(res.exitCode, 2);
      const sarifOnDisk = JSON.parse(readFileSync(join(tmpOutDir, "reports/out.sarif"), "utf8"));
      assert.equal(sarifOnDisk.version, "2.1.0");
      assert.equal(sarifOnDisk.runs[0].properties.decision, "HOLD");

      const demoRes = await runCli(["--offline", "--as-of", "2026-07-01"]);
      assert.equal(demoRes.exitCode, 0);
      assert.ok(demoRes.stdout.includes("[offline_demo]"));
      assert.ok(demoRes.stdout.includes("Disclaimer (EN):"));
      assert.ok(demoRes.stdout.includes("Miễn trừ (VI):"));

      const demoSarifRes = await runCli([
        "--offline",
        "--as-of",
        "2026-07-01",
        "--format",
        "sarif",
        "--workspace",
        tmpOutDir,
        "--out",
        "reports/demo.sarif",
      ]);
      assert.equal(demoSarifRes.exitCode, 0);
      const demoSarif = JSON.parse(readFileSync(join(tmpOutDir, "reports/demo.sarif"), "utf8"));
      assert.equal(demoSarif.version, "2.1.0");
      assert.equal(demoSarif.runs.length, 2);

      assert.equal(shouldFailOnSeverity([{ severity: "medium" }], "high"), false);
      assert.equal(shouldFailOnSeverity([{ severity: "high" }], "high"), true);
    } finally {
      rmSync(tmpOutDir, { recursive: true, force: true });
    }
  });

  it("hardens Node 20.0-20.4 request stream fallback, --reference-level validation, indefinite regex, Art. 24(3) probation, and short-term executive notice (#652)", async () => {
    // 1. server.mjs: request stream without req.iterator (Node 20.0.0-20.4.x compatibility)
    const invokeWithoutIterator = async (payloadStr, maxBodyBytes = 1024 * 1024) => {
      const req = Readable.from([Buffer.from(payloadStr, "utf8")]);
      Object.defineProperty(req, "iterator", { value: undefined, configurable: true });
      req.method = "POST";
      req.url = "/v1/hr/audit/document";
      req.headers = { "content-type": "application/json" };

      let statusCode = null;
      let responseBody = "";
      const finishListeners = [];
      const res = {
        writableEnded: false,
        writeHead(code) {
          statusCode = code;
        },
        end(chunk) {
          if (chunk) responseBody += String(chunk);
          this.writableEnded = true;
          for (const fn of finishListeners) fn();
        },
        once(event, fn) {
          if (event === "finish") finishListeners.push(fn);
        },
      };
      await handleHrHttpRequest({ offline: true, maxBodyBytes }, req, res);
      return { statusCode, body: JSON.parse(responseBody) };
    };

    const okStreamRes = await invokeWithoutIterator(
      JSON.stringify({
        content: "Căn cứ Bộ luật Lao động 45/2019/QH14.",
        as_of_date: "2026-07-01",
      })
    );
    assert.equal(okStreamRes.statusCode, 200);
    assert.equal(okStreamRes.body.ok, true);
    assert.equal(okStreamRes.body.decision, "ALLOW");

    const tooLargeStreamRes = await invokeWithoutIterator(
      JSON.stringify({ content: "X".repeat(256) }),
      64
    );
    assert.equal(tooLargeStreamRes.statusCode, 413);
    assert.equal(tooLargeStreamRes.body.error.code, "PAYLOAD_TOO_LARGE");

    // Verify real TCP HTTP server still delivers 413 without socket reset when req.iterator is absent
    const fallbackServer = http.createServer((req, res) => {
      Object.defineProperty(req, "iterator", { value: undefined, configurable: true });
      void handleHrHttpRequest({ offline: true, maxBodyBytes: 64 }, req, res);
    });
    await withHttpServer(fallbackServer, async (origin) => {
      const status413 = await new Promise((resolveStatus) => {
        const clientReq = http.request(
          `${origin}/v1/hr/audit/document`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "Transfer-Encoding": "chunked" },
          },
          (clientRes) => {
            let body = "";
            clientRes.setEncoding("utf8");
            clientRes.on("data", (c) => {
              body += c;
            });
            clientRes.on("end", () => resolveStatus({ status: clientRes.statusCode, body }));
          }
        );
        clientReq.on("error", () => {});
        clientReq.write(JSON.stringify({ content: "Z".repeat(512) }));
        clientReq.end();
      });
      assert.equal(status413.status, 413);
      assert.equal(JSON.parse(status413.body).error.code, "PAYLOAD_TOO_LARGE");
    });

    // 2. cli.mjs: --reference-level validation (positive integer 1..MAX_SALARY_VND only)
    assert.equal(parseCliArgs(["--offline", "--reference-level", "2500000"]).referenceLevelVnd, 2500000);
    for (const badArgs of [
      ["--offline", "--reference-level=0"],
      ["--offline", "--reference-level=abc"],
      ["--offline", "--reference-level", "NaN"],
      ["--offline", "--reference-level", "-1"],
      ["--offline", "--reference-level=2340000.5"],
      ["--offline", "--reference-level=Infinity"],
      ["--offline", "--reference-level=1e6"],
      ["--offline", "--reference-level=9999999999999"],
    ]) {
      assert.throws(() => parseCliArgs(badArgs), /Invalid --reference-level/i);
    }
    const badCliRes = await runCli(["--offline", "--reference-level=abc"]);
    assert.equal(badCliRes.exitCode, 1);
    assert.match(badCliRes.stderr, /Invalid --reference-level/i);

    // 3. auditor.mjs: "Indefinite term contract" & hyphenated "indefinite-term contract" trigger 45-day threshold,
    //    and definite-term notice clauses (10 days) must NOT be misparsed as 10-day contracts
    for (const heading of ["Indefinite term contract", "Indefinite-term contract"]) {
      const indefShort = await auditHrDocument({
        content: `${heading}\nTermination requires advance notice of 30 days.`,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(indefShort.decision, "HOLD", `Expected HOLD for "${heading}" with 30d notice`);
      const noticeFinding = indefShort.allFindings.find(
        (f) => f.ruleId === "labor-termination-notice-insufficient"
      );
      assert.ok(noticeFinding);
      assert.match(noticeFinding.title.en, /minimum \(45 days\)/);

      const indefOk = await auditHrDocument({
        content: `${heading}\nTermination requires advance notice of 45 days.`,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(indefOk.decision, "ALLOW", `Expected ALLOW for "${heading}" with 45d notice`);
    }

    for (const definiteNoticeLine of [
      "Chấm dứt hợp đồng xác định thời hạn phải báo trước 10 ngày.",
      "Termination of a definite-term contract requires advance notice of 10 days.",
      "Chấm dứt hợp đồng báo trước: không xác định thời hạn 45 ngày, xác định thời hạn 10 ngày.",
    ]) {
      const defShortNotice = await auditHrDocument({
        content: definiteNoticeLine,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(defShortNotice.decision, "HOLD", `Expected HOLD for "${definiteNoticeLine}"`);
      const nf = defShortNotice.allFindings.find(
        (f) => f.ruleId === "labor-termination-notice-insufficient"
      );
      assert.ok(nf);
      assert.match(nf.title.en, /minimum \(30 days\)/);
    }

    // Notice phrase "báo trước 3 ngày" on "<12 months" line must NOT turn the doc into a 3-day (<1m) contract
    const shortNoticeNoFalseUnder1m = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn dưới 12 tháng báo trước 3 ngày.",
        "Vị trí: Kỹ sư (trình độ Đại học). Thử việc: 30 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(shortNoticeNoFalseUnder1m.decision, "ALLOW");

    // 4. auditor.mjs: Art. 24(3) under-1-month contract probation prohibition in document audits
    const shortTermProbation = await auditHrDocument({
      content: "Hợp đồng lao động xác định thời hạn 20 ngày.\nThử việc: 5 ngày.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(shortTermProbation.decision, "HOLD");
    assert.ok(
      shortTermProbation.allFindings.some(
        (f) => f.ruleId === "labor-probation-short-term-prohibited" && f.severity === "critical"
      )
    );

    // Non-probation negation ("không được gia hạn") on 20-day contract must NOT suppress Art. 24(3) violation
    const shortTermNoRenewProbation = await auditHrDocument({
      content: "Hợp đồng xác định thời hạn 20 ngày không được gia hạn.\nThử việc: 5 ngày.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(shortTermNoRenewProbation.decision, "HOLD");
    assert.ok(
      shortTermNoRenewProbation.allFindings.some(
        (f) => f.ruleId === "labor-probation-short-term-prohibited" && f.severity === "critical"
      )
    );

    const shortTermNoProbation = await auditHrDocument({
      content: "Hợp đồng lao động xác định thời hạn 20 ngày.\nThử việc: 0 ngày.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(shortTermNoProbation.decision, "ALLOW");

    const shortTermSameLine = await auditHrDocument({
      content: "HĐLĐ thời hạn dưới 1 tháng, thử việc 3 ngày.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(shortTermSameLine.decision, "HOLD");
    assert.ok(
      shortTermSameLine.allFindings.some((f) => f.ruleId === "labor-probation-short-term-prohibited")
    );

    // Compliant Art. 24(3) exemption clauses (both word orders & separate-line) and year-based terms must NOT trigger false critical
    for (const compliantExemption of [
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày; không áp dụng thử việc đối với hợp đồng dưới 01 tháng.",
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày; đối với hợp đồng dưới 01 tháng, không áp dụng thử việc.",
      [
        "Thời hạn hợp đồng: 12 tháng.",
        "Vị trí: Kỹ sư (trình độ Đại học). Thử việc: 30 ngày.",
        "Không áp dụng thử việc đối với hợp đồng dưới 01 tháng.",
      ].join("\n"),
      [
        "Hợp đồng xác định thời hạn 1 năm.",
        "Hợp đồng dưới 1 tháng trả lương theo ngày.",
        "Vị trí: Kỹ sư (trình độ Đại học). Thử việc: 30 ngày.",
      ].join("\n"),
    ]) {
      const exemptionRes = await auditHrDocument({
        content: compliantExemption,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(
        exemptionRes.decision,
        "ALLOW",
        `Expected ALLOW for compliant document: ${compliantExemption}`
      );
    }

    // Year + month contract ("1 năm 6 tháng" = 18 months >= 12) keeps 120-day executive threshold
    const execOneYearSixMonths = await auditHrDocument({
      content: [
        "Chức danh: Người quản lý doanh nghiệp",
        "Thời hạn hợp đồng: 1 năm 6 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 45 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(execOneYearSixMonths.decision, "HOLD");
    const exec18mFinding = execOneYearSixMonths.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(exec18mFinding);
    assert.match(exec18mFinding.title.en, /minimum \(120 days\)/);

    // 5. auditor.mjs: Quarter-duration (>= 1/4) minimum notice for short-term (<12m) executive contracts in BOTH branches
    // Branch A: single-segment executive + short-term contract (segExec)
    const execShortSegBad = await auditHrDocument({
      content:
        "Người quản lý doanh nghiệp ký HĐLĐ xác định thời hạn 6 tháng, chấm dứt hợp đồng báo trước 3 ngày.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(execShortSegBad.decision, "HOLD");
    const execSegFinding = execShortSegBad.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(execSegFinding);
    assert.match(execSegFinding.title.en, /minimum \(45 days\)/);

    const execShortSegOk = await auditHrDocument({
      content:
        "Người quản lý doanh nghiệp ký HĐLĐ xác định thời hạn 6 tháng, chấm dứt hợp đồng báo trước 45 ngày.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(execShortSegOk.decision, "ALLOW");

    // Branch B: document-level executive + short-term contract (unambiguousDocExec),
    // including "Thời hạn hợp đồng: 6 tháng" and termination clause repeating "hợp đồng xác định thời hạn"
    for (const termLine of [
      "Hợp đồng lao động xác định thời hạn 6 tháng.",
      "Thời hạn hợp đồng: 6 tháng.",
    ]) {
      for (const noticePrefix of [
        "Khi chấm dứt hợp đồng phải báo trước",
        "Khi chấm dứt hợp đồng xác định thời hạn phải báo trước",
      ]) {
        const execShortDocBad = await auditHrDocument({
          content: [
            "Chức danh: Người quản lý doanh nghiệp",
            termLine,
            `${noticePrefix} 3 ngày.`,
          ].join("\n"),
          asOfDate: "2026-07-01",
          offline: true,
        });
        assert.equal(execShortDocBad.decision, "HOLD");
        const execDocFinding = execShortDocBad.allFindings.find(
          (f) => f.ruleId === "labor-termination-notice-insufficient"
        );
        assert.ok(execDocFinding);
        assert.match(execDocFinding.title.en, /minimum \(45 days\)/);

        const execShortDocOk = await auditHrDocument({
          content: [
            "Chức danh: Người quản lý doanh nghiệp",
            termLine,
            `${noticePrefix} 45 ngày.`,
          ].join("\n"),
          asOfDate: "2026-07-01",
          offline: true,
        });
        assert.equal(
          execShortDocOk.decision,
          "ALLOW",
          `Expected ALLOW for "${termLine}" / "${noticePrefix} 45 ngày."`
        );
      }
    }

    // 6. Renewal lead time ("trước khi hết thời hạn hợp đồng 15 ngày") and month-year calendar dates ("tháng 1 năm 2026")
    const renewalLeadTimeDoc = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn từ 01/01/2026 đến 31/12/2027.",
        "Trước khi hết thời hạn hợp đồng 15 ngày, hai bên thỏa thuận gia hạn.",
        "Vị trí: Kỹ sư (Đại học). Thử việc: 30 ngày.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(renewalLeadTimeDoc.decision, "HOLD");
    assert.ok(
      !renewalLeadTimeDoc.allFindings.some((f) => f.ruleId === "labor-probation-short-term-prohibited"),
      "Renewal lead time must NOT trigger under-1-month probation prohibition"
    );
    const renewalNoticeFinding = renewalLeadTimeDoc.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(renewalNoticeFinding, "Renewal lead time must NOT lower notice minimum from 30d to 3d");
    assert.match(renewalNoticeFinding.title.en, /minimum \(30 days\)/);

    const monthYearCalendarDoc = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn 6 tháng từ tháng 1 năm 2026 đến tháng 6 năm 2026.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(
      monthYearCalendarDoc.decision,
      "ALLOW",
      "6-month contract with 'tháng 1 năm 2026' must stay short_definite (3-day notice), not 1-year"
    );

    // 7. Annual leave days ("nghỉ phép năm 12 ngày"), date-range contracts, multi-duration policies, and Markdown/labeled term headers
    const leaveDaysDoc = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn từ 01/01/2026 đến 31/12/2027.",
        "Người lao động ký hợp đồng xác định thời hạn được nghỉ phép năm 12 ngày.",
        "Vị trí: Kỹ sư (Đại học). Thử việc: 30 ngày.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(leaveDaysDoc.decision, "HOLD");
    assert.ok(
      !leaveDaysDoc.allFindings.some((f) => f.ruleId === "labor-probation-short-term-prohibited"),
      "Annual leave 12 days must NOT be misread as an under-1-month contract"
    );
    const leaveNoticeFinding = leaveDaysDoc.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(leaveNoticeFinding);
    assert.match(leaveNoticeFinding.title.en, /minimum \(30 days\)/);

    const dateRangeWithUnder1mMention = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn từ 01/01/2026 đến 31/12/2027.",
        "Hợp đồng dưới 1 tháng trả lương theo ngày.",
        "Vị trí: Kỹ sư (Đại học). Thử việc: 30 ngày.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(dateRangeWithUnder1mMention.decision, "HOLD");
    assert.ok(
      !dateRangeWithUnder1mMention.allFindings.some(
        (f) => f.ruleId === "labor-probation-short-term-prohibited"
      )
    );
    const dateRangeNotice = dateRangeWithUnder1mMention.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(dateRangeNotice);
    assert.match(dateRangeNotice.title.en, /minimum \(30 days\)/);

    // Non-contract-term "dưới 12 tháng" (e.g. prorated annual leave) must NOT downgrade indefinite (45d) or 24-month (30d) floors
    for (const [termHeader, expectedMin] of [
      ["Hợp đồng lao động không xác định thời hạn.", "45 days"],
      ["Hợp đồng xác định thời hạn 24 tháng.", "30 days"],
    ]) {
      const leaveUnder12Doc = await auditHrDocument({
        content: [
          termHeader,
          "Người lao động làm việc dưới 12 tháng được nghỉ phép theo tỷ lệ.",
          "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
        ].join("\n"),
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(leaveUnder12Doc.decision, "HOLD", `Expected HOLD for "${termHeader}"`);
      const nf = leaveUnder12Doc.allFindings.find(
        (f) => f.ruleId === "labor-termination-notice-insufficient"
      );
      assert.ok(nf);
      assert.ok(nf.title.en.includes(`minimum (${expectedMin})`), `Expected ${expectedMin}, got ${nf.title.en}`);
    }

    // Vietnamese word-form date range ("từ ngày 01 tháng 01 năm 2026 đến ngày 31 tháng 12 năm 2027")
    // and full February calendar month ("từ 01/02/2026 đến 28/02/2026") must NOT trigger Art. 24(3) false critical
    const vnWordDateRangeDoc = await auditHrDocument({
      content: [
        "Thời hạn hợp đồng: từ ngày 01 tháng 01 năm 2026 đến ngày 31 tháng 12 năm 2027.",
        "Hợp đồng dưới 1 tháng trả lương theo ngày.",
        "Vị trí: Kỹ sư (Đại học). Thử việc: 30 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(vnWordDateRangeDoc.decision, "ALLOW");

    const fullFebruaryMonthDoc = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn từ 01/02/2026 đến 28/02/2026.",
        "Vị trí: Lao động phổ thông. Thử việc: 5 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(fullFebruaryMonthDoc.decision, "ALLOW");

    // 8. Term + "không thử việc" on same sentence, expanded probation-exemption wording,
    //    "Hợp đồng lao động có thời hạn ..." / "HĐLĐ thời hạn ..." / "Thời hạn của hợp đồng: ..." anchors,
    //    and non-term "được tăng lương sau 6 tháng" on a 24-month contract
    const shortTermNoProbSameSentence = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn 6 tháng, không thử việc.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(shortTermNoProbSameSentence.decision, "ALLOW");

    for (const expandedExemption of [
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày; không áp dụng thời gian thử việc đối với hợp đồng dưới 01 tháng.",
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày; không phải thử việc đối với hợp đồng dưới 01 tháng.",
      "Position: Engineer (University). Probation 30 days; probation shall not apply to contracts under 1 month.",
    ]) {
      const expRes = await auditHrDocument({
        content: expandedExemption,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(expRes.decision, "ALLOW", `Expected ALLOW for: ${expandedExemption}`);
    }

    for (const standardTermHeader of [
      "Hợp đồng lao động có thời hạn 12 tháng.",
      "HĐLĐ thời hạn 12 tháng.",
      "Thời hạn của hợp đồng: 12 tháng.",
    ]) {
      const stdRes = await auditHrDocument({
        content: [
          standardTermHeader,
          "Hợp đồng dưới 1 tháng trả lương theo ngày.",
          "Vị trí: Kỹ sư (Đại học). Thử việc: 30 ngày.",
        ].join("\n"),
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(stdRes.decision, "ALLOW", `Expected ALLOW for: ${standardTermHeader}`);
    }

    const coThoiHan20Days = await auditHrDocument({
      content: "Hợp đồng lao động có thời hạn 20 ngày.\nThử việc: 5 ngày.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(coThoiHan20Days.decision, "HOLD");
    assert.ok(
      coThoiHan20Days.allFindings.some(
        (f) => f.ruleId === "labor-probation-short-term-prohibited" && f.severity === "critical"
      )
    );

    const raiseAfter6MonthsDoc = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn 24 tháng.",
        "Người lao động ký hợp đồng xác định thời hạn được tăng lương sau 6 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(raiseAfter6MonthsDoc.decision, "HOLD");
    const raiseNoticeFinding = raiseAfter6MonthsDoc.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(raiseNoticeFinding);
    assert.match(raiseNoticeFinding.title.en, /minimum \(30 days\)/);

    // 9. Standard Vietnamese contract title line ("HỢP ĐỒNG LAO ĐỘNG XÁC ĐỊNH THỜI HẠN"),
    //    comma-connector ("Hợp đồng xác định thời hạn, thời hạn 6 tháng."), sentence-initial "Thời hạn: 6 tháng.",
    //    and >=365-day explicit durations ("Thời hạn hợp đồng: 730 ngày.")
    const titledUnder1mDoc = await auditHrDocument({
      content: [
        "HỢP ĐỒNG LAO ĐỘNG XÁC ĐỊNH THỜI HẠN",
        "Thời hạn hợp đồng: 20 ngày.",
        "Thử việc: 5 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(titledUnder1mDoc.decision, "HOLD");
    assert.ok(
      titledUnder1mDoc.allFindings.some(
        (f) => f.ruleId === "labor-probation-short-term-prohibited" && f.severity === "critical"
      )
    );

    const titledExec6mDoc = await auditHrDocument({
      content: [
        "HỢP ĐỒNG LAO ĐỘNG XÁC ĐỊNH THỜI HẠN",
        "Chức danh: Người quản lý doanh nghiệp",
        "Thời hạn hợp đồng: 6 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 45 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(titledExec6mDoc.decision, "ALLOW");

    for (const shortTermVariant of [
      [
        "Hợp đồng xác định thời hạn, thời hạn 6 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      [
        "HỢP ĐỒNG LAO ĐỘNG XÁC ĐỊNH THỜI HẠN",
        "Thời hạn: 6 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
    ]) {
      const shortVarRes = await auditHrDocument({
        content: shortTermVariant,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(shortVarRes.decision, "ALLOW", `Expected ALLOW for:\n${shortTermVariant}`);
    }

    const longDaysDoc = await auditHrDocument({
      content: [
        "Thời hạn hợp đồng: 730 ngày.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(longDaysDoc.decision, "HOLD");
    const longDaysNotice = longDaysDoc.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(longDaysNotice);
    assert.match(longDaysNotice.title.en, /minimum \(30 days\)/);

    // 10. Bare "- Thời hạn: 60 ngày" under probation section must NOT downgrade indefinite (45d) or 24-month (30d) floors;
    //     multi-tier policy with executive probation line must NOT force 120d onto general tiers;
    //     and "trừ" / "except" Art. 24(3) carve-outs must remain ALLOW
    for (const [termHeader, expectedMin] of [
      ["Hợp đồng lao động không xác định thời hạn.", "45 days"],
      ["Hợp đồng xác định thời hạn 24 tháng.", "30 days"],
    ]) {
      const probationSubLabelDoc = await auditHrDocument({
        content: [
          termHeader,
          "Điều 2. Thử việc",
          "- Thời hạn: 60 ngày",
          "Vị trí: Kỹ sư (Đại học).",
          "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
        ].join("\n"),
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(probationSubLabelDoc.decision, "HOLD", `Expected HOLD for "${termHeader}"`);
      const nf = probationSubLabelDoc.allFindings.find(
        (f) => f.ruleId === "labor-termination-notice-insufficient"
      );
      assert.ok(nf);
      assert.ok(nf.title.en.includes(`minimum (${expectedMin})`), `Expected ${expectedMin}, got ${nf.title.en}`);
    }

    const multiTierWithExecLine = await auditHrDocument({
      content: [
        "Chức danh: Người quản lý doanh nghiệp: thử việc 180 ngày.",
        "Khi chấm dứt hợp đồng, báo trước 45 ngày đối với hợp đồng không xác định thời hạn, 30 ngày đối với hợp đồng xác định thời hạn.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(multiTierWithExecLine.decision, "ALLOW");

    for (const carveOutDoc of [
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày, trừ hợp đồng dưới 01 tháng.",
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày, ngoại trừ đối với hợp đồng dưới 01 tháng.",
      "Position: Engineer (University). Probation 30 days, except for contracts under 1 month.",
      "Position: Engineer (University). Probation 30 days, excluding contracts under 1 month.",
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày; hợp đồng dưới 01 tháng không có thử việc.",
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày; hợp đồng dưới 01 tháng: 0 ngày thử việc.",
      "Position: Engineer (University). Probation 30 days; contracts under 1 month without probation.",
    ]) {
      const coRes = await auditHrDocument({
        content: carveOutDoc,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(coRes.decision, "ALLOW", `Expected ALLOW for carve-out: ${carveOutDoc}`);
    }

    // 11. Notice period ("Thời hạn báo trước khi chấm dứt hợp đồng xác định thời hạn là 30/10 ngày") must NOT be read as contract length
    const noticeNotTerm24m = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn 24 tháng.",
        "Thời hạn báo trước khi chấm dứt hợp đồng xác định thời hạn là 30 ngày.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(noticeNotTerm24m.decision, "HOLD");
    const notice24mFinding = noticeNotTerm24m.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(notice24mFinding);
    assert.match(notice24mFinding.title.en, /minimum \(30 days\)/);

    const noticeNotUnder1mDoc = await auditHrDocument({
      content: [
        "Hợp đồng lao động xác định thời hạn.",
        "Thời hạn báo trước khi chấm dứt hợp đồng xác định thời hạn là 10 ngày.",
        "Vị trí: Kỹ sư (Đại học). Thử việc: 30 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.ok(
      !noticeNotUnder1mDoc.allFindings.some((f) => f.ruleId === "labor-probation-short-term-prohibited"),
      "10-day termination notice must NOT mark contract as under-1-month for probation prohibition"
    );

    // 12. Notice period in months ("là 1 tháng"), renewal mentioning 6 months on 24m contract,
    //     "trong thời gian ..." / "for a period of ...", and incidental under-1m sentence on probation line
    for (const mixed24mDoc of [
      [
        "Hợp đồng xác định thời hạn 24 tháng.",
        "Thời hạn báo trước khi chấm dứt hợp đồng xác định thời hạn là 1 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      [
        "Hợp đồng xác định thời hạn 24 tháng.",
        "Có thể gia hạn hợp đồng xác định thời hạn 6 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
    ]) {
      const mRes = await auditHrDocument({ content: mixed24mDoc, asOfDate: "2026-07-01", offline: true });
      assert.equal(mRes.decision, "HOLD", `Expected HOLD for:\n${mixed24mDoc}`);
      const nf = mRes.allFindings.find((f) => f.ruleId === "labor-termination-notice-insufficient");
      assert.ok(nf);
      assert.match(nf.title.en, /minimum \(30 days\)/);
    }

    for (const periodOf6mDoc of [
      "Hợp đồng xác định thời hạn trong thời gian 6 tháng.\nKhi chấm dứt hợp đồng phải báo trước 3 ngày.",
      "Definite-term contract for a period of 6 months.\nTermination requires advance notice of 3 days.",
    ]) {
      const p6Res = await auditHrDocument({ content: periodOf6mDoc, asOfDate: "2026-07-01", offline: true });
      assert.equal(p6Res.decision, "ALLOW", `Expected ALLOW for:\n${periodOf6mDoc}`);
    }

    const periodOf20dProb = await auditHrDocument({
      content: "Hợp đồng xác định thời hạn trong thời gian 20 ngày.\nThử việc: 5 ngày.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(periodOf20dProb.decision, "HOLD");
    assert.ok(
      periodOf20dProb.allFindings.some((f) => f.ruleId === "labor-probation-short-term-prohibited")
    );

    const incidentalSameLineOn24m = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn 24 tháng.",
        "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày; hợp đồng dưới 01 tháng trả lương theo ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(incidentalSameLineOn24m.decision, "ALLOW");

    // 13. Incidental bare "Hợp đồng dưới 01 tháng" must NOT drop definite-term 30d floor to 3d;
    //     colon-less date ranges ("Thời hạn hợp đồng từ ngày ..."); and signing deadline ("trong 7 ngày")
    const incidentalVsDefiniteNotice = await auditHrDocument({
      content: [
        "Hợp đồng dưới 01 tháng trả lương theo ngày.",
        "Chấm dứt hợp đồng xác định thời hạn phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(incidentalVsDefiniteNotice.decision, "HOLD");
    const incNoticeFinding = incidentalVsDefiniteNotice.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(incNoticeFinding);
    assert.match(incNoticeFinding.title.en, /minimum \(30 days\)/);

    const colonless2YearRange = await auditHrDocument({
      content: [
        "Thời hạn hợp đồng từ ngày 01/01/2026 đến ngày 31/12/2027.",
        "Hợp đồng dưới 1 tháng trả lương theo ngày.",
        "Kỹ sư (Đại học). Thử việc: 30 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(colonless2YearRange.decision, "ALLOW");

    const colonless20DayRange = await auditHrDocument({
      content: [
        "Thời hạn hợp đồng từ ngày 01/07/2026 đến ngày 20/07/2026.",
        "Thử việc: 5 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(colonless20DayRange.decision, "HOLD");
    assert.ok(
      colonless20DayRange.allFindings.some((f) => f.ruleId === "labor-probation-short-term-prohibited")
    );

    const signingDeadlineIn7Days = await auditHrDocument({
      content:
        "Kỹ sư (Đại học). Thử việc 30 ngày, ký hợp đồng xác định thời hạn trong 7 ngày sau khi đạt yêu cầu.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(signingDeadlineIn7Days.decision, "ALLOW");

    // 14. Probation duration "dưới 1 tháng" / "under 1 month" must NOT be misread as an under-1-month contract
    for (const probationUnder1mDoc of [
      "Vị trí: Kỹ sư (Đại học). Thời hạn thử việc: dưới 1 tháng.",
      "Hợp đồng xác định thời hạn 24 tháng có thời gian thử việc dưới 1 tháng (Vị trí: Kỹ sư Đại học).",
      "Position: Engineer (University). Contract with probation under 1 month.",
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày, không áp dụng đối với hợp đồng dưới 01 tháng.",
      "Hợp đồng xác định thời hạn 24 tháng.\nVị trí: Kỹ sư (Đại học). Thử việc 30 ngày, không áp dụng đối với hợp đồng dưới 01 tháng.",
      "Hợp đồng dưới 01 tháng trả lương theo ngày.\nVị trí: Kỹ sư (Đại học). Thử việc: 30 ngày.",
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày; hợp đồng dưới 01 tháng trả lương theo ngày.",
    ]) {
      const puRes = await auditHrDocument({
        content: probationUnder1mDoc,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(puRes.decision, "ALLOW", `Expected ALLOW for: ${probationUnder1mDoc}`);
    }

    // 15. Colon-less "Thời hạn hợp đồng 20 ngày." / "Thời hạn hợp đồng 6 tháng."
    const colonless20d = await auditHrDocument({
      content: [
        "HỢP ĐỒNG LAO ĐỘNG XÁC ĐỊNH THỜI HẠN",
        "Thời hạn hợp đồng 20 ngày.",
        "Thử việc: 5 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(colonless20d.decision, "HOLD");
    assert.ok(colonless20d.allFindings.some((f) => f.ruleId === "labor-probation-short-term-prohibited"));

    const colonless6m = await auditHrDocument({
      content: [
        "HỢP ĐỒNG LAO ĐỘNG XÁC ĐỊNH THỜI HẠN",
        "Thời hạn hợp đồng 6 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(colonless6m.decision, "ALLOW");

    // 16. Negated "không dưới 12/01 tháng", wrapped newline duration, non-contract section "Điều 5. Bảo mật",
    //     statutory carve-out "trừ người lao động giao kết hợp đồng...", and "Thời hạn hợp đồng là: 20 ngày."
    const notUnder12mDoc = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn không dưới 12 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(notUnder12mDoc.decision, "HOLD");
    const notUnder12Finding = notUnder12mDoc.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(notUnder12Finding);
    assert.match(notUnder12Finding.title.en, /minimum \(30 days\)/);

    for (const compliantNegatedOrWrapped of [
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày áp dụng đối với hợp đồng có thời hạn không dưới 01 tháng.",
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày, trừ người lao động giao kết hợp đồng lao động có thời hạn dưới 01 tháng.",
      [
        "Hợp đồng lao động xác định thời hạn",
        "06 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
    ]) {
      const res = await auditHrDocument({
        content: compliantNegatedOrWrapped,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(res.decision, "ALLOW", `Expected ALLOW for:\n${compliantNegatedOrWrapped}`);
    }

    for (const ndaHeading of ["Điều 5. Bảo mật", "5. Bảo mật", "V. Bảo mật"]) {
      const ndaSectionDeadline = await auditHrDocument({
        content: [
          "Hợp đồng lao động xác định thời hạn.",
          ndaHeading,
          "Thời hạn: 20 ngày.",
          "Vị trí: Kỹ sư (Đại học). Thử việc: 5 ngày.",
          "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
        ].join("\n"),
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.ok(
        !ndaSectionDeadline.allFindings.some((f) => f.ruleId === "labor-probation-short-term-prohibited"),
        `Confidentiality section "${ndaHeading}" deadline must NOT trigger under-1-month probation prohibition`
      );
      const ndaNotice = ndaSectionDeadline.allFindings.find(
        (f) => f.ruleId === "labor-termination-notice-insufficient"
      );
      assert.ok(ndaNotice);
      assert.match(ndaNotice.title.en, /minimum \(30 days\)/);
    }

    const thoiHanVaCongViecDoc = await auditHrDocument({
      content: [
        "HỢP ĐỒNG LAO ĐỘNG XÁC ĐỊNH THỜI HẠN",
        "Điều 1. Thời hạn và công việc hợp đồng",
        "- Thời hạn: 6 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(thoiHanVaCongViecDoc.decision, "ALLOW");

    const laColon20d = await auditHrDocument({
      content: "Thời hạn hợp đồng là: 20 ngày.\nThử việc: 5 ngày.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(laColon20d.decision, "HOLD");
    assert.ok(laColon20d.allFindings.some((f) => f.ruleId === "labor-probation-short-term-prohibited"));

    // 17. Titled definite-term contract with "dưới 01 tháng" / "dưới 12 tháng" phrase terms,
    //     indefinite contract replacing an earlier 12-month contract, and wrapped bare "Thời hạn:\n6 tháng."
    const titledUnder1mPhrase = await auditHrDocument({
      content: [
        "HỢP ĐỒNG LAO ĐỘNG XÁC ĐỊNH THỜI HẠN",
        "Thời hạn hợp đồng: dưới 01 tháng.",
        "Thử việc: 5 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(titledUnder1mPhrase.decision, "HOLD");
    assert.ok(
      titledUnder1mPhrase.allFindings.some(
        (f) => f.ruleId === "labor-probation-short-term-prohibited" && f.severity === "critical"
      )
    );

    const titledUnder12mPhrase = await auditHrDocument({
      content: [
        "HỢP ĐỒNG LAO ĐỘNG XÁC ĐỊNH THỜI HẠN",
        "Thời hạn hợp đồng: dưới 12 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(titledUnder12mPhrase.decision, "ALLOW");

    const indefReplacingEarlier12m = await auditHrDocument({
      content: [
        "Hợp đồng lao động không xác định thời hạn.",
        "Thay thế hợp đồng có thời hạn 12 tháng đã ký trước đó.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(indefReplacingEarlier12m.decision, "HOLD");
    const indefReplaceNotice = indefReplacingEarlier12m.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(indefReplaceNotice);
    assert.match(indefReplaceNotice.title.en, /minimum \(45 days\)/);

    const wrappedBareTermLabel = await auditHrDocument({
      content: [
        "HỢP ĐỒNG LAO ĐỘNG XÁC ĐỊNH THỜI HẠN",
        "Thời hạn:",
        "6 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(wrappedBareTermLabel.decision, "ALLOW");

    // 18. Upper-bound qualifiers ("dưới 6 tháng", "không quá 6 tháng", "tối đa 6 tháng", "từ 3 đến 6 tháng",
    //     "không quá 20 ngày") and parenthesized "01 (một) tháng"
    for (const upperBoundShortDoc of [
      "Hợp đồng xác định thời hạn dưới 6 tháng.\nKhi chấm dứt hợp đồng phải báo trước 3 ngày.",
      "Hợp đồng xác định thời hạn không quá 6 tháng.\nKhi chấm dứt hợp đồng phải báo trước 3 ngày.",
      "Hợp đồng xác định thời hạn tối đa 6 tháng.\nKhi chấm dứt hợp đồng phải báo trước 3 ngày.",
      "Hợp đồng xác định thời hạn từ 3 đến 6 tháng.\nKhi chấm dứt hợp đồng phải báo trước 3 ngày.",
      "Hợp đồng xác định thời hạn từ 3 tháng đến 6 tháng.\nKhi chấm dứt hợp đồng phải báo trước 3 ngày.",
      "Hợp đồng xác định thời hạn \u2013 6 tháng.\nKhi chấm dứt hợp đồng phải báo trước 3 ngày.",
      "Chấm dứt hợp đồng xác định thời hạn dưới 6 tháng báo trước 3 ngày.",
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày; không được yêu cầu thử việc đối với hợp đồng dưới 01 tháng.",
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày; không được thỏa thuận thử việc đối với hợp đồng dưới 01 tháng.",
      "Position: Engineer (University). Probation 30 days; probation is not permitted for a contract under 1 month.",
      "Position: Engineer (University). Probation 30 days; probation is not allowed for a contract under 1 month.",
    ]) {
      const ubRes = await auditHrDocument({
        content: upperBoundShortDoc,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(ubRes.decision, "ALLOW", `Expected ALLOW for:\n${upperBoundShortDoc}`);
    }

    for (const upperBoundUnder1mDoc of [
      "Hợp đồng xác định thời hạn không quá 20 ngày.\nThử việc: 5 ngày.",
      "Thời hạn hợp đồng: dưới 01 (một) tháng.\nThử việc: 5 ngày.",
    ]) {
      const ub1mRes = await auditHrDocument({
        content: upperBoundUnder1mDoc,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(ub1mRes.decision, "HOLD", `Expected HOLD for:\n${upperBoundUnder1mDoc}`);
      assert.ok(
        ub1mRes.allFindings.some((f) => f.ruleId === "labor-probation-short-term-prohibited")
      );
    }

    // 19. Art. 20(2) conversion clause ("trở thành hợp đồng không xác định thời hạn") must NOT override
    //     definite-term 24m/6m/20d contracts, and segment-level day/week terms ("180 ngày", "20 tuần") work
    const art20ConversionLine =
      "Hết thời hạn 30 ngày nếu không ký hợp đồng mới thì trở thành hợp đồng không xác định thời hạn.";
    for (const art20AllowDoc of [
      [
        "Hợp đồng xác định thời hạn 24 tháng.",
        art20ConversionLine,
        "Khi chấm dứt hợp đồng phải báo trước 30 ngày.",
      ].join("\n"),
      [
        "Hợp đồng xác định thời hạn 6 tháng.",
        art20ConversionLine,
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      "Chấm dứt hợp đồng xác định thời hạn 180 ngày phải báo trước 3 ngày.",
      "Chấm dứt hợp đồng xác định thời hạn 20 tuần phải báo trước 3 ngày.",
    ]) {
      const aRes = await auditHrDocument({
        content: art20AllowDoc,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(aRes.decision, "ALLOW", `Expected ALLOW for:\n${art20AllowDoc}`);
    }

    const art20Under1mHold = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn 20 ngày.",
        art20ConversionLine,
        "Thử việc: 5 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(art20Under1mHold.decision, "HOLD");
    assert.ok(
      art20Under1mHold.allFindings.some((f) => f.ruleId === "labor-probation-short-term-prohibited")
    );

    // Operative conversion to indefinite contract (no definite/short term present) must still enforce 45-day notice
    const operativeConversionHold = await auditHrDocument({
      content: [
        "Hai bên thỏa thuận chuyển sang hợp đồng lao động không xác định thời hạn.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(operativeConversionHold.decision, "HOLD");
    const operativeConvFinding = operativeConversionHold.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(operativeConvFinding);
    assert.match(operativeConvFinding.title.en, /minimum \(45 days\)/);

    // 20. Lawful probation wording "Thử việc với/có thời hạn dưới 01 tháng", future renewal to indefinite,
    //     and dash-separated repeated "Thời hạn:" connector
    for (const allowDoc of [
      "Hợp đồng xác định thời hạn 24 tháng.\nVị trí: Kỹ sư (Đại học). Thử việc với thời hạn dưới 01 tháng.",
      "Hợp đồng xác định thời hạn 24 tháng.\nVị trí: Kỹ sư (Đại học). Thử việc có thời hạn dưới 01 tháng.",
      [
        "Hợp đồng xác định thời hạn 6 tháng.",
        "Sau khi hết hạn, hai bên có thể ký hợp đồng không xác định thời hạn.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      [
        "HỢP ĐỒNG LAO ĐỘNG XÁC ĐỊNH THỜI HẠN",
        "Loại hợp đồng: Xác định thời hạn - Thời hạn: 6 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
    ]) {
      const res20 = await auditHrDocument({
        content: allowDoc,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(res20.decision, "ALLOW", `Expected ALLOW for:\n${allowDoc}`);
    }

    const renewalUnder1mHold = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn 20 ngày.",
        "Sau khi hết hạn, hai bên có thể ký hợp đồng không xác định thời hạn.",
        "Thử việc: 5 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(renewalUnder1mHold.decision, "HOLD");
    assert.ok(
      renewalUnder1mHold.allFindings.some((f) => f.ruleId === "labor-probation-short-term-prohibited")
    );

    // 21. Expiry/renewal lead-time ("Trước khi hết hạn hợp đồng xác định thời hạn 15 ngày")
    //     must NOT be read as contract duration; comma-separated date ranges must be recognized
    const expiryLeadTimeHold = await auditHrDocument({
      content: [
        "Hợp đồng lao động xác định thời hạn.",
        "Trước khi hết hạn hợp đồng xác định thời hạn 15 ngày, hai bên thỏa thuận gia hạn.",
        "Vị trí: Kỹ sư (Đại học). Thử việc: 30 ngày.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(expiryLeadTimeHold.decision, "HOLD");
    assert.ok(
      !expiryLeadTimeHold.allFindings.some(
        (f) => f.ruleId === "labor-probation-short-term-prohibited"
      )
    );
    const expiryNoticeFinding = expiryLeadTimeHold.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(expiryNoticeFinding);
    assert.match(expiryNoticeFinding.title.en, /minimum \(30 days\)/);

    const commaRangeUnder1mHold = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn, từ ngày 01/07/2026 đến ngày 20/07/2026.",
        "Thử việc: 5 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(commaRangeUnder1mHold.decision, "HOLD");
    assert.ok(
      commaRangeUnder1mHold.allFindings.some(
        (f) => f.ruleId === "labor-probation-short-term-prohibited"
      )
    );

    const commaRange6mAllow = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn, từ ngày 01/07/2026 đến ngày 31/12/2026.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(commaRange6mAllow.decision, "ALLOW");

    // 22. Linear-time ReDoS guard after calendar-date stripping & multi-tier conditional policy isolation
    const redosStart = performance.now();
    const redosRes = await auditHrDocument({
      content: `xác định thời hạn ${"ngày 1 tháng 1 ".repeat(500)}không có thời hạn cụ thể.`,
      asOfDate: "2026-07-01",
      offline: true,
    });
    const redosElapsedMs = performance.now() - redosStart;
    assert.equal(redosRes.decision, "ALLOW");
    assert.ok(
      redosElapsedMs < 500,
      `Expected linear-time evaluation (<500ms) for repeated calendar dates, got ${redosElapsedMs.toFixed(1)}ms`
    );

    const multiTierConditionalHold = await auditHrDocument({
      content: [
        "Đối với hợp đồng xác định thời hạn dưới 12 tháng, khi chấm dứt phải báo trước 3 ngày.",
        "Khi chấm dứt hợp đồng xác định thời hạn phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(multiTierConditionalHold.decision, "HOLD");
    const multiTierCondFinding = multiTierConditionalHold.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(multiTierCondFinding);
    assert.match(multiTierCondFinding.title.en, /minimum \(30 days\)/);

    // 23. Lawful <1-month contract waiving probation in the same sentence (standard & executive),
    //     and standalone probation contract (Art. 24(1)) preserving Art. 25 cap checks
    const under1mNoProbationStandard = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn 20 ngày, không thử việc.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(under1mNoProbationStandard.decision, "ALLOW");

    const under1mNoProbationExecHold = await auditHrDocument({
      content: [
        "Chức danh: Người quản lý doanh nghiệp",
        "Hợp đồng xác định thời hạn 20 ngày, không thử việc.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(under1mNoProbationExecHold.decision, "HOLD");
    const exec20dFinding = under1mNoProbationExecHold.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(exec20dFinding);
    assert.match(exec20dFinding.title.en, /minimum \(5 days\)/);

    const standaloneProbationAllow = await auditHrDocument({
      content: [
        "HỢP ĐỒNG THỬ VIỆC",
        "Vị trí: Kỹ sư (Đại học).",
        "Thời hạn hợp đồng: 25 ngày.",
        "Thời gian thử việc: 25 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(standaloneProbationAllow.decision, "ALLOW");

    const standaloneProbationCapExceeded = await auditHrDocument({
      content: [
        "HỢP ĐỒNG THỬ VIỆC",
        "Vị trí: Kỹ sư (Đại học).",
        "Thời hạn hợp đồng: 90 ngày.",
        "Thời gian thử việc: 90 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(standaloneProbationCapExceeded.decision, "HOLD");
    assert.ok(
      standaloneProbationCapExceeded.allFindings.some(
        (f) => f.ruleId === "labor-probation-cap-exceeded"
      )
    );
    assert.ok(
      !standaloneProbationCapExceeded.allFindings.some(
        (f) => f.ruleId === "labor-probation-short-term-prohibited"
      )
    );

    // 24. Executive quarter-duration notice must ignore null upper-bound entries regardless of line order,
    //     and spelled-out Vietnamese "dưới một tháng" must trigger Art. 24(3) probation prohibition
    for (const execOrderLines of [
      [
        "Chức danh: Người quản lý doanh nghiệp",
        "Loại hợp đồng: Hợp đồng xác định thời hạn dưới 12 tháng.",
        "Thời hạn hợp đồng: 6 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ],
      [
        "Chức danh: Người quản lý doanh nghiệp",
        "Thời hạn hợp đồng: 6 tháng.",
        "Loại hợp đồng: Hợp đồng xác định thời hạn dưới 12 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ],
    ]) {
      const execOrderRes = await auditHrDocument({
        content: execOrderLines.join("\n"),
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(execOrderRes.decision, "HOLD");
      const execOrderFinding = execOrderRes.allFindings.find(
        (f) => f.ruleId === "labor-termination-notice-insufficient"
      );
      assert.ok(execOrderFinding);
      assert.match(execOrderFinding.title.en, /minimum \(45 days\)/);
    }

    const spelledOutUnder1m = await auditHrDocument({
      content: "Thời hạn hợp đồng: dưới một tháng.\nThử việc: 5 ngày.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(spelledOutUnder1m.decision, "HOLD");
    assert.ok(
      spelledOutUnder1m.allFindings.some(
        (f) => f.ruleId === "labor-probation-short-term-prohibited"
      )
    );

    // 25. Future renewal to a definite-term contract must NOT override current 20d/6m contract term
    //     (Art. 24(3) probation, 3-day standard notice, 45-day executive notice), and full Vietnamese
    //     header above HỢP ĐỒNG THỬ VIỆC (>3 lines) must still be detected as standalone probation
    const renewalDefiniteUnder1mHold = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn 20 ngày.",
        "Sau khi hết hạn, hai bên có thể ký hợp đồng xác định thời hạn 12 tháng.",
        "Thử việc: 5 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(renewalDefiniteUnder1mHold.decision, "HOLD");
    assert.ok(
      renewalDefiniteUnder1mHold.allFindings.some(
        (f) => f.ruleId === "labor-probation-short-term-prohibited"
      )
    );

    const renewalDefinite6mAllow = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn 6 tháng.",
        "Sau khi hết hạn, hai bên có thể ký hợp đồng xác định thời hạn 12 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(renewalDefinite6mAllow.decision, "ALLOW");

    const renewalDefinite6mExecHold = await auditHrDocument({
      content: [
        "Chức danh: Người quản lý doanh nghiệp",
        "Hợp đồng xác định thời hạn 6 tháng.",
        "Sau khi hết hạn, hai bên có thể ký hợp đồng xác định thời hạn 12 tháng.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(renewalDefinite6mExecHold.decision, "HOLD");
    const renewalExecFinding = renewalDefinite6mExecHold.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(renewalExecFinding);
    assert.match(renewalExecFinding.title.en, /minimum \(45 days\)/);

    const standaloneProbationFullHeaderAllow = await auditHrDocument({
      content: [
        "CÔNG TY TNHH ABC",
        "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM",
        "Độc lập - Tự do - Hạnh phúc",
        "---",
        "Số: 01/2026/HĐTV",
        "HỢP ĐỒNG THỬ VIỆC",
        "Vị trí: Kỹ sư (Đại học).",
        "Thời hạn hợp đồng: 25 ngày.",
        "Thời gian thử việc: 25 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(standaloneProbationFullHeaderAllow.decision, "ALLOW");

    // 26. Compliant prohibition restatements ("nghiêm cấm", "must not be applied") and
    //     signing deadline ("trong thời hạn 7 ngày sau khi đạt yêu cầu") must return ALLOW
    for (const compliantWording of [
      "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày; nghiêm cấm áp dụng thử việc với hợp đồng dưới 01 tháng.",
      "Role: University Engineer. Probation 30 days; probation must not be applied to contracts under 1 month.",
      "Kỹ sư (Đại học). Thử việc 30 ngày, ký hợp đồng xác định thời hạn trong thời hạn 7 ngày sau khi đạt yêu cầu.",
    ]) {
      const cwRes = await auditHrDocument({
        content: compliantWording,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(cwRes.decision, "ALLOW", `Expected ALLOW for:\n${compliantWording}`);
    }

    // 27. Statutory indefinite-contract boilerplate (both sentence-start and mid-sentence) must NOT
    //     override an explicit 20d/6m/24m contract term
    const boilerplateVariants = [
      "Đối với hợp đồng không xác định thời hạn, khi chấm dứt phải báo trước 45 ngày.",
      "Theo luật định, khi chấm dứt phải báo trước 45 ngày đối với hợp đồng không xác định thời hạn.",
    ];
    for (const bp of boilerplateVariants) {
      const bp20d = await auditHrDocument({
        content: ["Hợp đồng xác định thời hạn 20 ngày.", "Thử việc: 5 ngày.", bp].join("\n"),
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(bp20d.decision, "HOLD", `Expected HOLD for 20d + boilerplate:\n${bp}`);
      assert.ok(
        bp20d.allFindings.some((f) => f.ruleId === "labor-probation-short-term-prohibited")
      );

      const bp24m = await auditHrDocument({
        content: [
          "Hợp đồng xác định thời hạn 24 tháng.",
          "Khi chấm dứt hợp đồng phải báo trước 30 ngày.",
          bp,
        ].join("\n"),
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(bp24m.decision, "ALLOW", `Expected ALLOW for 24m + boilerplate:\n${bp}`);

      const bp6m = await auditHrDocument({
        content: [
          "Hợp đồng xác định thời hạn 6 tháng.",
          "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
          bp,
        ].join("\n"),
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(bp6m.decision, "ALLOW", `Expected ALLOW for 6m + boilerplate:\n${bp}`);
    }

    // 28. Wrapped multi-line contract-type titles & phrases, plus inline duration between "báo trước:" and notice days
    const wrappedDefiniteTitle = await auditHrDocument({
      content: [
        "HỢP ĐỒNG LAO ĐỘNG",
        "XÁC ĐỊNH THỜI HẠN",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(wrappedDefiniteTitle.decision, "HOLD");
    const wrappedDefFinding = wrappedDefiniteTitle.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(wrappedDefFinding);
    assert.match(wrappedDefFinding.title.en, /minimum \(30 days\)/);

    const wrappedIndefinitePhrase = await auditHrDocument({
      content: [
        "Loại hợp đồng: Không xác định",
        "thời hạn.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(wrappedIndefinitePhrase.decision, "HOLD");
    const wrappedIndefFinding = wrappedIndefinitePhrase.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(wrappedIndefFinding);
    assert.match(wrappedIndefFinding.title.en, /minimum \(45 days\)/);

    const inlineNoticeAfterPrefix = await auditHrDocument({
      content: "Chấm dứt hợp đồng báo trước: xác định thời hạn 6 tháng 3 ngày.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(inlineNoticeAfterPrefix.decision, "ALLOW");

    // 29. Plural English "contracts" Art. 24(3) detection, linear-time wrapped-line join cap,
    //     and comma-separated incidental under-1m mention on a 24-month contract
    const pluralContractsHold = await auditHrDocument({
      content: "Probation of 5 days applies to contracts under 1 month.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(pluralContractsHold.decision, "HOLD");
    assert.ok(
      pluralContractsHold.allFindings.some(
        (f) => f.ruleId === "labor-probation-short-term-prohibited" && f.severity === "critical"
      )
    );

    const manyLinesStart = performance.now();
    const manyLinesRes = await auditHrDocument({
      content: "thời hạn xác định\n".repeat(4000),
      asOfDate: "2026-07-01",
      offline: true,
    });
    const manyLinesElapsedMs = performance.now() - manyLinesStart;
    assert.equal(manyLinesRes.decision, "ALLOW");
    assert.ok(
      manyLinesElapsedMs < 500,
      `Expected linear-time evaluation (<500ms) for 4000 repeated lines, got ${manyLinesElapsedMs.toFixed(1)}ms`
    );

    const commaIncidentalUnder1mAllow = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn 24 tháng.",
        "Vị trí: Kỹ sư (Đại học). Thử việc 30 ngày, hợp đồng dưới 01 tháng trả lương theo ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(commaIncidentalUnder1mAllow.decision, "ALLOW");

    // 30. Incidental worker-class reference ("Người lao động làm việc theo hợp đồng có thời hạn dưới 01 tháng"),
    //     non-contract bare "Thời hạn thanh toán lương/bảo hành", unresolved definite + 20d future renewal,
    //     and "có hiệu lực 6 tháng" connector
    const incidentalWorkerClassAllow = await auditHrDocument({
      content: [
        "Thử việc: 30 ngày (trình độ trung cấp).",
        "Người lao động làm việc theo hợp đồng có thời hạn dưới 01 tháng được trả lương theo ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(incidentalWorkerClassAllow.decision, "ALLOW");

    const incidentalWorkerClassDefiniteHold = await auditHrDocument({
      content: [
        "HỢP ĐỒNG LAO ĐỘNG XÁC ĐỊNH THỜI HẠN",
        "Người lao động làm việc theo hợp đồng có thời hạn dưới 01 tháng được trả lương theo ngày.",
        "Khi chấm dứt hợp đồng phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(incidentalWorkerClassDefiniteHold.decision, "HOLD");
    const incDefFinding = incidentalWorkerClassDefiniteHold.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(incDefFinding);
    assert.match(incDefFinding.title.en, /minimum \(30 days\)/);

    const nonContractPayTermAllow = await auditHrDocument({
      content: [
        "Thời hạn thanh toán lương dưới 01 tháng.",
        "Kỹ sư (Đại học). Thử việc: 30 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(nonContractPayTermAllow.decision, "ALLOW");

    const unresolvedDefiniteWith20dRenewalAllow = await auditHrDocument({
      content: [
        "Hợp đồng lao động xác định thời hạn.",
        "Sau khi hết hạn, hai bên có thể gia hạn hợp đồng xác định thời hạn 20 ngày.",
        "Thử việc: 5 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(unresolvedDefiniteWith20dRenewalAllow.decision, "ALLOW");

    const coHieuLuc6mAllow = await auditHrDocument({
      content: [
        "Hợp đồng lao động xác định thời hạn, có hiệu lực 6 tháng kể từ ngày ký.",
        "Khi chấm dứt hợp đồng phải báo trước 3 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(coHieuLuc6mAllow.decision, "ALLOW");

    const multiDurationPolicy = await auditHrDocument({
      content: [
        "Hợp đồng xác định thời hạn 6 tháng áp dụng cho dự án ngắn.",
        "Hợp đồng xác định thời hạn 24 tháng áp dụng cho nhân sự chính thức.",
        "Khi chấm dứt hợp đồng xác định thời hạn phải báo trước 10 ngày.",
      ].join("\n"),
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(multiDurationPolicy.decision, "HOLD");
    const multiDurFinding = multiDurationPolicy.allFindings.find(
      (f) => f.ruleId === "labor-termination-notice-insufficient"
    );
    assert.ok(multiDurFinding);
    assert.match(multiDurFinding.title.en, /minimum \(30 days\)/);

    for (const labeledShortTerm of [
      "Thời hạn hợp đồng lao động: 20 ngày.\nThử việc: 5 ngày.",
      "**Thời hạn hợp đồng:** 20 ngày.\nThử việc: 5 ngày.",
    ]) {
      const labeledRes = await auditHrDocument({
        content: labeledShortTerm,
        asOfDate: "2026-07-01",
        offline: true,
      });
      assert.equal(labeledRes.decision, "HOLD", `Expected HOLD for "${labeledShortTerm}"`);
      assert.ok(
        labeledRes.allFindings.some(
          (f) => f.ruleId === "labor-probation-short-term-prohibited" && f.severity === "critical"
        )
      );
    }
  });

  it("enforces Decree 161/2026/NĐ-CP reference level cutover (2,340,000 -> 2,530,000 VND) and Decree 73/2024 expiry on 2026-07-01 (Issue #718)", async () => {
    // 1. Constants, fixture metadata & resolver
    assert.equal(BHXH_REFERENCE_LEVEL_2024_VND, 2_340_000);
    assert.equal(BHXH_REFERENCE_LEVEL_2026_VND, 2_530_000);
    assert.equal(OFFLINE_STATUTE_FIXTURES["73/2024/NĐ-CP"].expired_on, "2026-07-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["73/2024/NĐ-CP"].replaced_by_doc_number, "161/2026/NĐ-CP");
    assert.equal(OFFLINE_STATUTE_FIXTURES["73/2024/NĐ-CP"].replaced_by_uri, "vn/nd/2026/161-nd-cp");
    assert.equal(OFFLINE_STATUTE_FIXTURES["161/2026/NĐ-CP"].valid_from, "2026-07-01");
    assert.equal(OFFLINE_STATUTE_FIXTURES["161/2026/NĐ-CP"].expired_on, null);

    assert.equal(resolveBhxhReferenceLevelVnd("2026-06-30"), 2_340_000);
    assert.equal(resolveBhxhReferenceLevel("2026-06-30").decreeDocNumber, "73/2024/NĐ-CP");
    assert.equal(resolveBhxhReferenceLevelVnd("2026-07-01"), 2_530_000);
    assert.equal(resolveBhxhReferenceLevel("2026-07-01").decreeDocNumber, "161/2026/NĐ-CP");
    assert.equal(resolveBhxhReferenceLevelVnd("2027-01-01"), 2_530_000);
    assert.equal(resolveBhxhReferenceLevel("2027-01-01").decreeDocNumber, "161/2026/NĐ-CP");

    // 2. Part-time worker matrix at 2026-06-30 and 2026-07-01 for 2,340,000 / 2,529,999 / 2,530,000
    const matrix = [
      { asOfDate: "2026-06-30", salary: 2_340_000, expectCompulsory: true, expectDecree: "73/2024/NĐ-CP" },
      { asOfDate: "2026-06-30", salary: 2_529_999, expectCompulsory: true, expectDecree: "73/2024/NĐ-CP" },
      { asOfDate: "2026-06-30", salary: 2_530_000, expectCompulsory: true, expectDecree: "73/2024/NĐ-CP" },
      { asOfDate: "2026-07-01", salary: 2_340_000, expectCompulsory: false, expectDecree: null },
      { asOfDate: "2026-07-01", salary: 2_529_999, expectCompulsory: false, expectDecree: null },
      { asOfDate: "2026-07-01", salary: 2_530_000, expectCompulsory: true, expectDecree: "161/2026/NĐ-CP" },
    ];
    for (const row of matrix) {
      const emp = {
        employee_id: `PT-${row.asOfDate}-${row.salary}`,
        worker_type: "part_time",
        qualification_tier: "other",
        contract_term_months: 12,
        probation_days: 0,
        monthly_salary_vnd: row.salary,
        bhxh_enrolled: false,
        overtime_hours_month: 0,
        overtime_hours_year: 0,
        termination_notice_days: null,
        as_of_date: row.asOfDate,
        cited_documents: [],
      };
      const findings = evaluateEmployeeCompliance(emp);
      const compulsory = findings.find((f) => f.ruleId === "bhxh-41-2024-part-time-compulsory");
      if (row.expectCompulsory) {
        assert.ok(compulsory, `Expected compulsory finding for ${row.asOfDate} salary=${row.salary}`);
        assert.equal(compulsory.severity, "critical");
        assert.ok(
          compulsory.statutoryRefs.includes(row.expectDecree),
          `Expected ${row.expectDecree} in statutoryRefs for ${row.asOfDate}, got ${JSON.stringify(compulsory.statutoryRefs)}`
        );
      } else {
        assert.equal(compulsory, undefined, `Did not expect compulsory finding for ${row.asOfDate} salary=${row.salary}`);
      }
    }

    // 3. auditOnboardingBatch resolves defaults per employee in mixed-date batches and preserves explicit override
    const mixedDateBatch = await auditOnboardingBatch({
      batch: {
        batch_id: "batch-decree-161-cutover",
        as_of_date: "2026-07-01",
        employees: [
          {
            employee_id: "EMP-PRE",
            worker_type: "part_time",
            contract_term_months: 12,
            monthly_salary_vnd: 2_400_000,
            bhxh_enrolled: false,
            as_of_date: "2026-06-30",
          },
          {
            employee_id: "EMP-POST-BELOW",
            worker_type: "part_time",
            contract_term_months: 12,
            monthly_salary_vnd: 2_400_000,
            bhxh_enrolled: false,
            as_of_date: "2026-07-01",
          },
          {
            employee_id: "EMP-POST-AT",
            worker_type: "part_time",
            contract_term_months: 12,
            monthly_salary_vnd: 2_530_000,
            bhxh_enrolled: false,
            as_of_date: "2026-07-01",
          },
        ],
      },
      offline: true,
    });
    assert.equal(mixedDateBatch.referenceLevelVnd, 2_530_000);
    assert.deepEqual(mixedDateBatch.referenceLevelsApplied, [2_340_000, 2_530_000]);
    const mixedMd = formatMarkdownReport(mixedDateBatch);
    assert.ok(mixedMd.includes("2,340,000 VND/month; 2,530,000 VND/month"));
    const empPre = mixedDateBatch.employees.find((e) => e.employee_id === "EMP-PRE");
    const empPostBelow = mixedDateBatch.employees.find((e) => e.employee_id === "EMP-POST-BELOW");
    const empPostAt = mixedDateBatch.employees.find((e) => e.employee_id === "EMP-POST-AT");
    assert.equal(empPre.reference_level_vnd, 2_340_000);
    assert.equal(empPostBelow.reference_level_vnd, 2_530_000);
    assert.equal(empPostAt.reference_level_vnd, 2_530_000);
    assert.equal(empPre.decision, "HOLD");
    assert.ok(empPre.findings[0].statutoryRefs.includes("73/2024/NĐ-CP"));
    assert.equal(empPostBelow.decision, "ALLOW");
    assert.equal(empPostAt.decision, "HOLD");
    assert.ok(empPostAt.findings[0].statutoryRefs.includes("161/2026/NĐ-CP"));

    // Explicit override still wins and does not attribute caller override to Decree 161/2026/NĐ-CP
    const overrideBatch = await auditOnboardingBatch({
      batch: {
        batch_id: "batch-explicit-override",
        as_of_date: "2026-07-01",
        employees: [
          {
            employee_id: "EMP-OVR",
            worker_type: "part_time",
            contract_term_months: 12,
            monthly_salary_vnd: 2_400_000,
            bhxh_enrolled: false,
          },
        ],
      },
      referenceLevelVnd: 2_340_000,
      offline: true,
    });
    assert.equal(overrideBatch.referenceLevelVnd, 2_340_000);
    assert.equal(overrideBatch.decision, "HOLD");
    assert.ok(
      overrideBatch.employees[0].findings[0].statutoryRefs.includes(
        "caller-supplied --reference-level override"
      )
    );
    assert.ok(!overrideBatch.employees[0].findings[0].statutoryRefs.includes("161/2026/NĐ-CP"));

    // Matching explicit override still attributes to caller-supplied override (not Decree 161)
    const matchingOverrideBatch = await auditOnboardingBatch({
      batch: {
        batch_id: "batch-matching-override",
        as_of_date: "2026-07-01",
        employees: [
          {
            employee_id: "EMP-OVR-MATCH",
            worker_type: "part_time",
            contract_term_months: 12,
            monthly_salary_vnd: 2_530_000,
            bhxh_enrolled: false,
          },
        ],
      },
      referenceLevelVnd: 2_530_000,
      offline: true,
    });
    assert.ok(
      matchingOverrideBatch.employees[0].findings[0].statutoryRefs.includes(
        "caller-supplied --reference-level override"
      )
    );
    assert.ok(
      !matchingOverrideBatch.employees[0].findings[0].statutoryRefs.includes("161/2026/NĐ-CP")
    );

    // Single pre-cutover employee inside a post-cutover batch prints 2,340,000 in Markdown header
    const singlePreInPostBatch = await auditOnboardingBatch({
      batch: {
        batch_id: "batch-single-pre-in-post",
        as_of_date: "2026-07-01",
        employees: [
          {
            employee_id: "EMP-ONLY-PRE",
            worker_type: "part_time",
            contract_term_months: 12,
            monthly_salary_vnd: 2_400_000,
            bhxh_enrolled: false,
            as_of_date: "2026-06-30",
          },
        ],
      },
      offline: true,
    });
    assert.deepEqual(singlePreInPostBatch.referenceLevelsApplied, [2_340_000]);
    const singlePreMd = formatMarkdownReport(singlePreInPostBatch);
    assert.ok(singlePreMd.includes("`2,340,000 VND/month` (by employee `as_of_date`; batch-date default: `2,530,000 VND/month`)"));

    // 4. Citation effectiveness for 73/2024/NĐ-CP and 161/2026/NĐ-CP before/on/after 2026-07-01
    const doc73Pre = await auditHrDocument({
      content: "Mức lương cơ sở áp dụng theo Nghị định 73/2024/NĐ-CP.",
      asOfDate: "2026-06-30",
      offline: true,
    });
    assert.equal(doc73Pre.decision, "ALLOW");
    assert.equal(doc73Pre.citations.results[0].verdict, "supported");
    assert.equal(doc73Pre.citations.results[0].status, "EFFECTIVE");

    for (const postDate of ["2026-07-01", "2027-01-01"]) {
      const doc73Post = await auditHrDocument({
        content: "Mức lương cơ sở áp dụng theo Nghị định 73/2024/NĐ-CP.",
        asOfDate: postDate,
        offline: true,
      });
      assert.equal(doc73Post.decision, "HOLD", `Expected HOLD for 73/2024/NĐ-CP on ${postDate}`);
      assert.equal(doc73Post.citations.results[0].verdict, "expired");
      assert.equal(doc73Post.citations.results[0].status, "EXPIRED_SUPERSEDED");
      assert.equal(doc73Post.citations.results[0].replacedByDocNumber, "161/2026/NĐ-CP");
      assert.equal(doc73Post.citations.results[0].replacedByUri, "vn/nd/2026/161-nd-cp");
    }

    const doc161Pre = await auditHrDocument({
      content: "Mức lương cơ sở áp dụng theo Nghị định 161/2026/NĐ-CP.",
      asOfDate: "2026-06-30",
      offline: true,
    });
    assert.equal(doc161Pre.citations.results[0].verdict, "not_yet_effective");
    assert.equal(doc161Pre.citations.results[0].status, "NOT_YET_EFFECTIVE");

    const doc161Post = await auditHrDocument({
      content: "Mức lương cơ sở áp dụng theo Nghị định 161/2026/NĐ-CP.",
      asOfDate: "2026-07-01",
      offline: true,
    });
    assert.equal(doc161Post.decision, "ALLOW");
    assert.equal(doc161Post.citations.results[0].verdict, "supported");
    assert.equal(doc161Post.citations.results[0].status, "EFFECTIVE");

    // 5. buildOfflineBhxhImpact reflects Decree 161/2026/NĐ-CP when crossing or at/after 2026-07-01
    const impactPre = buildOfflineBhxhImpact({ dateA: "2025-06-30", dateB: "2026-06-30" });
    assert.equal(impactPre.impact_level, "high");
    assert.match(impactPre.modified_obligations[0].change_summary, /2,340,000/);
    assert.match(impactPre.modified_obligations[0].change_summary, /73\/2024\/NĐ-CP/);
    assert.ok(!impactPre.action_items.some((a) => a.includes("161/2026/NĐ-CP")));

    const impactCrossBoth = buildOfflineBhxhImpact({ dateA: "2025-06-30", dateB: "2026-07-01" });
    assert.equal(impactCrossBoth.impact_level, "high");
    assert.match(impactCrossBoth.modified_obligations[0].change_summary, /2,530,000/);
    assert.match(impactCrossBoth.modified_obligations[0].change_summary, /161\/2026\/NĐ-CP/);
    assert.ok(impactCrossBoth.action_items.some((a) => a.includes("161/2026/NĐ-CP")));
    assert.ok(
      impactCrossBoth.action_items.some(
        (a) =>
          a.includes("2,340,000 VND/month for 2025-07-01 to 2026-06-30") &&
          a.includes("2,530,000 VND/month from 2026-07-01")
      )
    );
    assert.ok(
      impactCrossBoth.diff_summary.operative_amending_acts.some((a) => a.doc_number === "161/2026/NĐ-CP")
    );

    const impact161Only = buildOfflineBhxhImpact({ dateA: "2026-06-30", dateB: "2026-07-01" });
    assert.equal(impact161Only.impact_level, "medium");
    assert.deepEqual(impact161Only.affected_rule_codes, ["BHXH-REFERENCE-LEVEL"]);
    assert.match(impact161Only.modified_obligations[0].change_summary, /2,530,000/);

    // 6. CLI defaults to null (auto-resolve by as_of_date) and flags 73/2024/NĐ-CP as expired on 2027-01-01
    assert.equal(parseCliArgs(["--offline"]).referenceLevelVnd, null);
    const tmpDir = mkdtempSync(join(tmpdir(), "dos-hr-718-"));
    try {
      const policyPath = join(tmpDir, "policy.md");
      writeFileSync(policyPath, "Mức lương cơ sở theo Nghị định 73/2024/NĐ-CP.\n", "utf8");
      const cliOut = await runCli([
        policyPath,
        "--workspace",
        tmpDir,
        "--offline",
        "--as-of=2027-01-01",
        "--format",
        "json",
      ]);
      assert.equal(cliOut.exitCode, 0, cliOut.stderr);
      const parsed = JSON.parse(cliOut.stdout);
      assert.equal(parsed.decision, "HOLD");
      assert.equal(parsed.citations.results[0].verdict, "expired");
      assert.equal(parsed.citations.results[0].replacedByDocNumber, "161/2026/NĐ-CP");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    // 7. Server /v1/hr/audit/onboarding auto-resolves reference level by as_of_date
    const srv = createHrComplianceServer({ offline: true });
    await new Promise((resolveListen) => srv.listen(0, "127.0.0.1", resolveListen));
    try {
      const { port } = srv.address();
      const resp = await fetch(`http://127.0.0.1:${port}/v1/hr/audit/onboarding`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          as_of_date: "2026-07-01",
          employees: [
            {
              employee_id: "SRV-PT",
              worker_type: "part_time",
              contract_term_months: 12,
              monthly_salary_vnd: 2_400_000,
              bhxh_enrolled: false,
            },
          ],
        }),
      });
      assert.equal(resp.status, 200);
      const data = await resp.json();
      assert.equal(data.referenceLevelVnd, 2_530_000);
      assert.equal(data.decision, "ALLOW");
    } finally {
      await new Promise((resolveClose) => srv.close(resolveClose));
    }
  });
});
