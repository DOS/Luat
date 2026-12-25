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
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  auditHrDocument,
  auditOnboardingBatch,
  extractLegalCitations,
  sanitizeEntityProfile,
} from "../src/auditor.mjs";
import { runCli, shouldFailOnSeverity } from "../src/cli.mjs";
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
import { createHrComplianceServer } from "../src/server.mjs";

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
});
