/**
 * Comprehensive Unit, RFC 5545 UTF-8 Folding, Vietnam Holiday Rollover,
 * Entity-Type Gating, Law 108/2025/QH15 Cutover, Cross-Year Reminder Window,
 * Live Enrichment & TTL Cache, SSRF/DNS-Pinning Security & HTTP Loopback Test Suite
 * for `examples/vn-statutory-deadline-calendar` (Issue #640).
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DECREE_252_2026_EFFECTIVE_DATE,
  buildUpcomingDigest,
  buildVietnamHolidayMap,
  formatScheduleJson,
  formatScheduleMarkdown,
  generateEnrichedStatutorySchedule,
  generateScheduleForReminderWindow,
  generateStatutorySchedule,
  getTodayVietnamIsoDate,
  normalizeEnterpriseProfile,
  resolveLastWorkingDayOfMonth,
  resolveOperativeTaxAdminDecree,
  rolloverForwardToBusinessDay,
  sendWebhookDigest,
} from "../src/calendar-engine.mjs";
import { runCli } from "../src/cli.mjs";
import {
  buildDeterministicUid,
  escapeIcsText,
  foldIcsLine,
  serializeScheduleToIcs,
  unfoldIcs,
} from "../src/ics.mjs";
import {
  BILINGUAL_DISCLAIMER,
  assertStrongSecret,
  containsDosApiKey,
  fetchJsonStrict,
  redactSecrets,
  resolveValidatedWebhookTarget,
  signCalendarWebhookPayload,
  validateApiBaseUrl,
  validateHostHeader,
  validateWebhookUrl,
} from "../src/security.mjs";
import { createCalendarHttpServer } from "../src/server.mjs";

const STARTER_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));
const FORBIDDEN_TENANT_KEY = ["tenant", "org", "id"].join("_");

async function listenLoopback(server) {
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const addr = server.address();
  return {
    port: addr.port,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

describe("Vietnam Statutory Calendar Engine, Entity Gating, Law 108/2025/QH15 & Holiday Rollover", () => {
  it("generates deterministic 2026 quarterly & monthly corporate schedules with 2026-07-01 Law 108/2025/QH15, Decree 252/2026 & Decree 254/2026 cutovers", () => {
    const q2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    const q2026Again = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    assert.deepEqual(q2026, q2026Again, "Schedule generation must be 100% deterministic");

    // 4 quarterly VAT/PIT + 4 provisional CIT + 1 annual PIT + 1 annual CIT + 1 audited FS + 12 BHXH + 3 transitions (108/2025 + 252/2026 + 254/2026) = 26
    assert.equal(q2026.summary.tax_events, 10);
    assert.equal(q2026.summary.accounting_events, 1);
    assert.equal(q2026.summary.bhxh_events, 12);
    assert.equal(q2026.summary.transition_events, 3);
    assert.equal(q2026.summary.total_events, 26);

    // Pre-2026-07-01 cites Law 38/2019/QH14 + Decree 126/2020; post-2026-07-01 cites Law 108/2025/QH15 + Decree 252/2026!
    const q1Vat2026 = q2026.events.find((e) => e.id === "vn-tax-quarterly-vat-pit-2026-q1");
    const q2Vat2026 = q2026.events.find((e) => e.id === "vn-tax-quarterly-vat-pit-2026-q2");
    assert.ok(q1Vat2026.legal_basis.includes("vn/luat/2019/38-2019-qh14#dieu_44"));
    assert.ok(q1Vat2026.legal_basis.includes("vn/nd/2020/126-nd-cp"));
    assert.ok(q2Vat2026.legal_basis.includes("vn/luat/2025/108-2025-qh15"));
    assert.ok(q2Vat2026.legal_basis.includes("vn/nd/2026/252-nd-cp"));

    const m2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "monthly" });
    assert.equal(m2026.summary.tax_events, 18);
    assert.equal(m2026.summary.total_events, 34);
  });

  it("enforces Decree 252/2026/ND-CP cutover on 2026-07-01: month-end provisional CIT dates & zero replaced 126/2020 or 91/2022 operative citations (#673)", () => {
    assert.equal(DECREE_252_2026_EFFECTIVE_DATE, "2026-07-01");

    // Direct resolver check across cutover boundary
    const preDecree = resolveOperativeTaxAdminDecree("2026-06-30", { includeProvisionalCit: true });
    assert.equal(preDecree.isNewDecree, false);
    assert.deepEqual(preDecree.uris, ["vn/nd/2020/126-nd-cp", "vn/nd/2022/91-nd-cp"]);

    const postDecree = resolveOperativeTaxAdminDecree("2026-07-01", { includeProvisionalCit: true });
    assert.equal(postDecree.isNewDecree, true);
    assert.deepEqual(postDecree.uris, ["vn/nd/2026/252-nd-cp"]);

    // Pre-cutover events (2025 & 2026 < 2026-07-01) remain completely unchanged
    const q2025 = generateStatutorySchedule({ year: 2025, filing_cadence: "quarterly" });
    assert.equal(
      q2025.events.find((e) => e.id === "vn-tax-provisional-cit-2025-q2").nominal_date,
      "2025-07-30",
    );
    assert.equal(
      q2025.events.find((e) => e.id === "vn-tax-provisional-cit-2025-q3").nominal_date,
      "2025-10-30",
    );
    for (const ev of q2025.events.filter((e) => e.category.startsWith("tax_"))) {
      assert.ok(ev.legal_basis.includes("vn/nd/2020/126-nd-cp"), `${ev.id} must retain 126/2020 in 2025`);
    }

    const q2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    const q4Cit2025 = q2026.events.find((e) => e.id === "vn-tax-provisional-cit-2025-q4");
    assert.equal(q4Cit2025.nominal_date, "2026-01-30");
    assert.ok(q4Cit2025.legal_basis.includes("vn/nd/2020/126-nd-cp"));
    assert.ok(q4Cit2025.legal_basis.includes("vn/nd/2022/91-nd-cp"));
    assert.ok(q4Cit2025.description_en.includes("Decree 91/2022/ND-CP"));

    const q1Cit2026 = q2026.events.find((e) => e.id === "vn-tax-provisional-cit-2026-q1");
    assert.equal(q1Cit2026.nominal_date, "2026-04-30");
    assert.equal(q1Cit2026.effective_due_date, "2026-05-04");
    assert.ok(q1Cit2026.legal_basis.includes("vn/nd/2020/126-nd-cp"));
    assert.ok(q1Cit2026.legal_basis.includes("vn/nd/2022/91-nd-cp"));

    // Post-cutover provisional CIT nominal & rolled-over dates per Decree 252/2026 Art. 24(2) & Art. 24(3)(a)
    const q2Cit2026 = q2026.events.find((e) => e.id === "vn-tax-provisional-cit-2026-q2");
    assert.equal(q2Cit2026.nominal_date, "2026-07-31");
    assert.equal(q2Cit2026.effective_due_date, "2026-07-31");
    assert.equal(q2Cit2026.rollover_applied, false);
    assert.deepEqual(q2Cit2026.legal_basis, ["vn/luat/2025/108-2025-qh15", "vn/nd/2026/252-nd-cp"]);
    assert.ok(q2Cit2026.description_en.includes("last day of the first month"));
    assert.ok(q2Cit2026.description_en.includes("Art. 24(2)"));

    const q3Cit2026 = q2026.events.find((e) => e.id === "vn-tax-provisional-cit-2026-q3");
    assert.equal(q3Cit2026.nominal_date, "2026-10-31");
    assert.equal(q3Cit2026.effective_due_date, "2026-11-02");
    assert.equal(q3Cit2026.rollover_applied, true);
    assert.deepEqual(q3Cit2026.legal_basis, [
      "vn/luat/2025/108-2025-qh15",
      "vn/nd/2026/252-nd-cp",
      "vn/tt/2021/80-tt-btc#dieu_86",
    ]);

    const q2027 = generateStatutorySchedule({ year: 2027, filing_cadence: "quarterly" });
    const q4Cit2026 = q2027.events.find((e) => e.id === "vn-tax-provisional-cit-2026-q4");
    assert.equal(q4Cit2026.nominal_date, "2027-01-31");
    assert.equal(q4Cit2026.effective_due_date, "2027-02-01");
    assert.equal(q4Cit2026.rollover_applied, true);
    assert.ok(q4Cit2026.description_en.includes("80%"));
    assert.ok(q4Cit2026.description_en.includes("Art. 24(3)(a) Decree 252/2026/ND-CP"));
    assert.ok(q4Cit2026.description_vi.includes("Điều 24(3)(a) Nghị định 252/2026/NĐ-CP"));

    assert.equal(
      q2027.events.find((e) => e.id === "vn-tax-provisional-cit-2027-q1").nominal_date,
      "2027-04-30",
    );
    assert.equal(
      q2027.events.find((e) => e.id === "vn-tax-provisional-cit-2027-q2").nominal_date,
      "2027-07-31",
    );
    assert.equal(
      q2027.events.find((e) => e.id === "vn-tax-provisional-cit-2027-q3").nominal_date,
      "2027-10-31",
    );

    // Decree 252/2026 cutover milestone on 2026-07-01
    const decree252Cutover = q2026.events.find(
      (e) => e.id === "transition-2026-07-01-decree-252-2026-tax-admin-guidance",
    );
    assert.ok(decree252Cutover, "2026 schedule must include Decree 252/2026/ND-CP cutover milestone");
    assert.equal(decree252Cutover.nominal_date, "2026-07-01");
    assert.equal(decree252Cutover.effective_due_date, "2026-07-01");
    assert.deepEqual(decree252Cutover.legal_basis, [
      "vn/nd/2026/252-nd-cp",
      "vn/luat/2025/108-2025-qh15",
    ]);

    // Exhaustive invariant: across all entity types, cadences, and FYEs in 2026 & 2027,
    // ZERO events on/after 2026-07-01 cite 126/2020 or 91/2022 as operative legal_basis,
    // and ZERO tax_* events on/after 2026-07-01 mention 126/2020 or 91/2022 anywhere.
    const replacedRe = /126\/2020|126-nd-cp|91\/2022|91-nd-cp/i;
    const profilesToCheck = [
      { year: 2026, filing_cadence: "monthly", entity_type: "sme", fiscal_year_end_month: 12 },
      { year: 2026, filing_cadence: "quarterly", entity_type: "sme", fiscal_year_end_month: 6 },
      { year: 2026, filing_cadence: "quarterly", entity_type: "sme", fiscal_year_end_month: 9 },
      { year: 2026, filing_cadence: "monthly", entity_type: "hkd" },
      { year: 2026, filing_cadence: "quarterly", entity_type: "hkd" },
      { year: 2027, filing_cadence: "monthly", entity_type: "sme", fiscal_year_end_month: 12 },
      { year: 2027, filing_cadence: "quarterly", entity_type: "sme", fiscal_year_end_month: 3 },
      { year: 2027, filing_cadence: "quarterly", entity_type: "hkd" },
      { year: 2027, entity_type: "individual" },
    ];
    for (const prof of profilesToCheck) {
      const sched = generateStatutorySchedule(prof);
      for (const ev of sched.events) {
        if (ev.nominal_date >= "2026-07-01") {
          for (const uri of ev.legal_basis) {
            assert.ok(
              !replacedRe.test(uri),
              `${ev.id} (${ev.nominal_date}) must not cite replaced decree URI "${uri}"`,
            );
          }
          if (ev.category.startsWith("tax_")) {
            assert.ok(
              ev.legal_basis.includes("vn/luat/2025/108-2025-qh15"),
              `${ev.id} (${ev.nominal_date}) must cite vn/luat/2025/108-2025-qh15`,
            );
            assert.ok(
              ev.legal_basis.includes("vn/nd/2026/252-nd-cp"),
              `${ev.id} (${ev.nominal_date}) must cite vn/nd/2026/252-nd-cp`,
            );
            const combined = `${ev.title_en} ${ev.title_vi} ${ev.description_en} ${ev.description_vi}`;
            assert.ok(
              !replacedRe.test(combined),
              `${ev.id} (${ev.nominal_date}) text must not cite replaced 126/2020 or 91/2022`,
            );
          }
        } else if (ev.category.startsWith("tax_") && ev.category !== "tax_hkd_presumptive") {
          assert.ok(
            ev.legal_basis.includes("vn/nd/2020/126-nd-cp"),
            `Pre-cutover ${ev.id} (${ev.nominal_date}) must keep vn/nd/2020/126-nd-cp`,
          );
        }
      }
    }

    // RFC 5545 .ics validity for both 2026 and 2027 schedules
    for (const sched of [q2026, q2027]) {
      const ics = serializeScheduleToIcs(sched);
      assert.ok(!ics.replace(/\r\n/g, "").includes("\n"), "ICS must use strict CRLF");
      for (const line of ics.split("\r\n")) {
        assert.ok(Buffer.byteLength(line, "utf8") <= 75, `ICS line exceeds 75 UTF-8 octets: ${line}`);
      }
      const unfolded = unfoldIcs(ics);
      assert.ok(unfolded.includes("vn/nd/2026/252-nd-cp"));
    }
    const unfolded2026 = unfoldIcs(serializeScheduleToIcs(q2026));
    assert.ok(unfolded2026.includes("X-DOS-NOMINAL-DATE:2026-07-31"));
    assert.ok(unfolded2026.includes("X-DOS-NOMINAL-DATE:2026-10-31"));
    const unfolded2027 = unfoldIcs(serializeScheduleToIcs(q2027));
    assert.ok(unfolded2027.includes("X-DOS-NOMINAL-DATE:2027-01-31"));
  });

  it("gates corporate CIT & audited FS obligations by entity_type (hkd, individual) and validates tax_method", () => {
    const hkd2026 = generateStatutorySchedule({
      year: 2026,
      entity_type: "hkd",
      filing_cadence: "quarterly",
    });
    assert.equal(hkd2026.profile.tax_method, "direct");
    assert.equal(hkd2026.events.filter((e) => e.category.includes("cit")).length, 0);
    assert.equal(hkd2026.events.filter((e) => e.category === "financial_statements").length, 0);
    assert.equal(hkd2026.events.filter((e) => e.category === "tax_quarterly").length, 4);
    assert.equal(hkd2026.events.filter((e) => e.category === "bhxh_monthly").length, 12);

    const hkdPresumptive2025 = generateStatutorySchedule({
      year: 2025,
      entity_type: "hkd",
      tax_method: "presumptive",
    });
    assert.ok(hkdPresumptive2025.events.some((e) => e.category === "tax_hkd_presumptive"));
    assert.throws(
      () => generateStatutorySchedule({ year: 2026, entity_type: "hkd", tax_method: "presumptive" }),
      /198\/2025\/QH15/,
    );
    assert.throws(
      () => generateStatutorySchedule({ year: 2025, entity_type: "sme", tax_method: "presumptive" }),
      /only applicable to household businesses/,
    );

    const ind2026 = generateStatutorySchedule({ year: 2026, entity_type: "individual" });
    assert.equal(ind2026.events.filter((e) => e.category.includes("cit")).length, 0);
    assert.equal(ind2026.events.filter((e) => e.category === "bhxh_monthly").length, 0);
    const indPit = ind2026.events.find((e) => e.category === "tax_annual_pit");
    assert.equal(indPit.nominal_date, "2026-04-30");
    assert.equal(indPit.effective_due_date, "2026-05-04");
  });

  it("keeps Annual PIT on Mar 31, shifts CIT to end of 3rd month, and computes Audited FS at exact 90 days across FYE 3, 6, 9, 12", () => {
    const fyeCases = [
      { fyeMonth: 12, expectedCit: "2026-03-31", expectedFs: "2026-03-31" },
      { fyeMonth: 3, expectedCit: "2026-06-30", expectedFs: "2026-06-29" },
      { fyeMonth: 6, expectedCit: "2026-09-30", expectedFs: "2026-09-28" },
      { fyeMonth: 9, expectedCit: "2026-12-31", expectedFs: "2026-12-29" },
    ];
    for (const tc of fyeCases) {
      const sched = generateStatutorySchedule({
        year: 2026,
        filing_cadence: "quarterly",
        fiscal_year_end_month: tc.fyeMonth,
      });
      const pit = sched.events.find((e) => e.category === "tax_annual_pit");
      const cit = sched.events.find((e) => e.category === "tax_annual_cit");
      const fs = sched.events.find((e) => e.category === "financial_statements");
      assert.equal(pit.nominal_date, "2026-03-31", `FYE ${tc.fyeMonth}: PIT must remain Mar 31`);
      assert.equal(cit.nominal_date, tc.expectedCit, `FYE ${tc.fyeMonth}: CIT nominal mismatch`);
      assert.equal(fs.nominal_date, tc.expectedFs, `FYE ${tc.fyeMonth}: Audited FS 90-day nominal mismatch`);
    }

    // Custom holiday on 2026-06-30 rolls Mar-FYE CIT to 2026-07-01 while FS stays 2026-06-29
    const fyeMar = generateStatutorySchedule({
      year: 2026,
      filing_cadence: "quarterly",
      fiscal_year_end_month: 3,
      custom_holidays: ["2026-06-30"],
    });
    assert.equal(fyeMar.events.find((e) => e.category === "tax_annual_cit").effective_due_date, "2026-07-01");
    assert.equal(fyeMar.events.find((e) => e.category === "financial_statements").effective_due_date, "2026-06-29");

    const provCitQ4 = fyeMar.events.find(
      (e) => e.category === "tax_provisional_cit" && e.fiscal_quarter === 4,
    );
    assert.equal(provCitQ4.nominal_date, "2026-04-30");
    assert.ok(provCitQ4.description_en.includes("80%"));
  });

  it("rolls 2025-05-02 swapped holiday, 2026 Tet/Apr 30/Aug 31, and 2027 Tet (2 comp days) & May 1 comp accurately", () => {
    // 2025: Apr 30 Wed, May 1 Thu, May 2 Fri (swapped off), May 3 Sat, May 4 Sun -> Mon 2025-05-05!
    const q2025 = generateStatutorySchedule({ year: 2025, filing_cadence: "quarterly" });
    const q1_2025 = q2025.events.find((e) => e.id === "vn-tax-quarterly-vat-pit-2025-q1");
    assert.equal(q1_2025.nominal_date, "2025-04-30");
    assert.equal(q1_2025.effective_due_date, "2025-05-05");
    assert.equal(q1_2025.rollover_days, 5);

    // 2026 Tet: Feb 20 Fri -> Mon 2026-02-23
    const m2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "monthly" });
    const janFiling = m2026.events.find((e) => e.id === "vn-tax-monthly-vat-pit-2026-01-due-2026-02");
    assert.equal(janFiling.nominal_date, "2026-02-20");
    assert.equal(janFiling.effective_due_date, "2026-02-23");

    // 2026 Apr 30 -> May 4; Aug 31 swapped -> BHXH Aug 28
    const q2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    const q1_2026 = q2026.events.find((e) => e.id === "vn-tax-quarterly-vat-pit-2026-q1");
    assert.equal(q1_2026.effective_due_date, "2026-05-04");
    const bhxhAug2026 = q2026.events.find(
      (e) => e.id === "vn-bhxh-monthly-contribution-2026-07-due-2026-08",
    );
    assert.equal(bhxhAug2026.nominal_date, "2026-08-31");
    assert.equal(bhxhAug2026.effective_due_date, "2026-08-28");

    // 2027: May 1 Sat -> comp Mon May 3 -> Q1/2027 resolves to Tue 2027-05-04; Tet Feb 5..11 (2 comp days) -> Fri 2027-02-12!
    const q2027 = generateStatutorySchedule({ year: 2027, filing_cadence: "quarterly" });
    const q1_2027 = q2027.events.find((e) => e.id === "vn-tax-quarterly-vat-pit-2027-q1");
    assert.equal(q1_2027.effective_due_date, "2027-05-04");
    assert.ok(q1_2027.legal_basis.includes("vn/luat/2025/108-2025-qh15"));

    const hm2027 = buildVietnamHolidayMap(2027);
    assert.ok(hm2027.has("2027-05-03"));
    assert.ok(hm2027.has("2027-02-11"));
    assert.equal(rolloverForwardToBusinessDay("2027-02-05", hm2027).effective_due_date, "2027-02-12");
  });

  it("models Law 41/2024/QH15 Art. 34(4) following-month BHXH statutory deadline & all 2025/2026 statutory cutovers", () => {
    const s2025 = generateStatutorySchedule({ year: 2025, filing_cadence: "quarterly" });
    const bhxhEvents2025 = s2025.events.filter((e) => e.category === "bhxh_monthly");
    assert.equal(bhxhEvents2025.length, 11);
    const bhxhJul = bhxhEvents2025.find((e) => e.period === "2025-07");
    assert.equal(bhxhJul.nominal_date, "2025-08-31");
    assert.equal(bhxhJul.effective_due_date, "2025-08-29");

    const cutoverIds2025 = s2025.events
      .filter((e) => e.category === "regulatory_cutover")
      .map((e) => e.id);
    assert.ok(cutoverIds2025.includes("transition-2025-07-01-law-48-2024-vat-5m-cashless"));
    assert.ok(cutoverIds2025.includes("transition-2025-07-01-decree-168-2025-enterprise-registration"));
    assert.ok(cutoverIds2025.includes("transition-2025-07-01-law-41-2024-bhxh"));
    assert.ok(cutoverIds2025.includes("transition-2025-07-01-law-76-2025-beneficial-ownership"));

    const s2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    const cutoverIds2026 = s2026.events
      .filter((e) => e.category === "regulatory_cutover")
      .map((e) => e.id);
    assert.ok(cutoverIds2026.includes("transition-2026-07-01-law-108-2025-tax-administration"));
    assert.ok(cutoverIds2026.includes("transition-2026-07-01-decree-252-2026-tax-admin-guidance"));
    assert.ok(cutoverIds2026.includes("transition-2026-07-01-decree-254-2026-einvoice-cutover"));

    assert.equal(
      resolveLastWorkingDayOfMonth(2026, 4, buildVietnamHolidayMap(2026)).effective_due_date,
      "2026-04-29",
    );
    assert.throws(() => generateStatutorySchedule({ year: 2024 }), /Unsupported calendar year/);
    assert.throws(
      () => generateStatutorySchedule({ year: 2026, [FORBIDDEN_TENANT_KEY]: "org-evil" }),
      /strictly forbidden/i,
    );
  });

  it("merges cross-year reminder windows (e.g. 2026-12-25 + 30d includes 2027-01-20) and chunks large Slack digests across section blocks", async () => {
    const merged = await generateScheduleForReminderWindow(
      { filing_cadence: "monthly" },
      { fromDate: "2026-12-25", windowDays: 30, offline: true },
    );
    assert.deepEqual(merged.years_covered, [2026, 2027]);
    const digest = buildUpcomingDigest(merged, { fromDate: "2026-12-25", windowDays: 30 });
    assert.ok(
      digest.events.some((e) => e.effective_due_date === "2027-01-20"),
      "Cross-year window must include 2027-01-20 monthly VAT/PIT filing",
    );
    assert.ok(
      digest.events.some((e) => e.effective_due_date === "2026-12-31"),
      "Cross-year window must include 2026-12-31 BHXH contribution",
    );

    // Window crossing 2025->2026 for HKD presumptive auto-transitions 2026 to direct with warning
    // AND omits Q4/2025 self-declaration (due 2026-02-02) because 2025 was presumptive!
    const hkdCross = await generateScheduleForReminderWindow(
      { entity_type: "hkd", tax_method: "presumptive", filing_cadence: "quarterly" },
      { fromDate: "2025-12-10", windowDays: 150, offline: true },
    );
    assert.ok(hkdCross.events.some((e) => e.category === "tax_hkd_presumptive"));
    assert.equal(
      hkdCross.events.some((e) => e.id === "vn-tax-quarterly-vat-pit-2025-q4"),
      false,
      "2025 presumptive HKD must NOT get Q4/2025 self-declaration due 2026-02-02",
    );
    assert.ok(
      hkdCross.events.some((e) => e.id === "vn-tax-quarterly-vat-pit-2026-q1"),
      "2026 Q1 HKD self-declaration must appear under Law 108/2025/QH15",
    );
    assert.ok(hkdCross.window_warnings.some((w) => w.includes("198/2025/QH15")));
    assert.throws(
      () => generateStatutorySchedule({ year: 2026, custom_holidays: "2026-06-30" }),
      /must be an array/,
    );

    // Window partially leaving 2027 adds warning visibly in Slack & Teams; wholly outside throws
    const partialOut = await generateScheduleForReminderWindow(
      { filing_cadence: "quarterly" },
      { fromDate: "2027-12-25", windowDays: 14, offline: true },
    );
    assert.ok(partialOut.window_warnings.some((w) => w.includes("2028")));
    const slackWarn = buildUpcomingDigest(partialOut, {
      fromDate: "2027-12-25",
      windowDays: 14,
      format: "slack",
    });
    assert.ok(slackWarn.blocks.some((b) => b.type === "section" && b.text.text.includes("Warnings:")));
    const teamsWarn = buildUpcomingDigest(partialOut, {
      fromDate: "2027-12-25",
      windowDays: 14,
      format: "teams",
    });
    assert.ok(teamsWarn.sections[0].facts.some((f) => f.name === "Warnings" && f.value.includes("2028")));
    await assert.rejects(
      () => generateScheduleForReminderWindow({}, { fromDate: "2028-02-01", windowDays: 14, offline: true }),
      /outside supported statutory calendar years/,
    );

    // Large 366-day monthly Slack digest splits across multiple section blocks without silent truncation
    const m2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "monthly" });
    const slackFull = buildUpcomingDigest(m2026, {
      fromDate: "2026-01-01",
      windowDays: 365,
      format: "slack",
    });
    const sectionBlocks = slackFull.blocks.filter((b) => b.type === "section");
    assert.ok(sectionBlocks.length >= 2, "365-day monthly Slack digest must span multiple section blocks");
    const combinedText = sectionBlocks.map((b) => b.text.text).join("\n");
    const lastEvent = m2026.events[m2026.events.length - 1];
    assert.ok(
      combinedText.includes(lastEvent.effective_due_date),
      "Last event of the year must not be silently truncated from Slack blocks",
    );
  });
});

describe("RFC 5545 iCalendar (.ics) Serializer & UTF-8 Line Folding", () => {
  it("escapes RFC 5545 TEXT safely and folds multi-byte Vietnamese UTF-8 at <= 75 octets cleanly", () => {
    assert.equal(
      escapeIcsText("Law 38/2019; Decree 126, Path C:\\tax\r\nLine 2\u0000\u0007"),
      "Law 38/2019\\; Decree 126\\, Path C:\\\\tax\\nLine 2",
    );

    const sample =
      "SUMMARY:Nghị định 168/2025/NĐ-CP — Quyết toán thuế TNDN & TNCN, Chủ sở hữu hưởng lợi (Điều 86 Thông tư 80/2021/TT-BTC) 🇻🇳📅 " +
      "Đóng BHXH bắt buộc theo Luật 41/2024/QH15 thay thế Luật 58/2014/QH13";

    for (let pad = 0; pad < 10; pad += 1) {
      const candidate = `${"A".repeat(pad)}${sample}`;
      const folded = foldIcsLine(candidate, 75);
      for (const line of folded.split("\r\n")) {
        assert.ok(Buffer.byteLength(line, "utf8") <= 75);
        assert.ok(!line.includes("\uFFFD"));
      }
      assert.equal(unfoldIcs(folded), candidate);
    }
  });

  it("emits valid CRLF-only RFC 5545 .ics with deterministic @luat.app UIDs, VALARM, VTIMEZONE, and disclaimers", () => {
    const schedule = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    const icsA = serializeScheduleToIcs(schedule);
    const icsB = serializeScheduleToIcs(schedule);
    assert.equal(icsA, icsB);
    assert.ok(!icsA.replace(/\r\n/g, "").includes("\n"));
    for (const line of icsA.split("\r\n")) {
      assert.ok(Buffer.byteLength(line, "utf8") <= 75);
    }

    const unfolded = unfoldIcs(icsA);
    assert.ok(unfolded.startsWith("BEGIN:VCALENDAR\r\n"));
    assert.ok(unfolded.includes("BEGIN:VTIMEZONE\r\nTZID:Asia/Ho_Chi_Minh\r\n"));
    assert.ok(unfolded.includes("DTSTART;VALUE=DATE:20260504\r\nDTEND;VALUE=DATE:20260505\r\n"));
    assert.ok(unfolded.includes("Not legal or tax advice"));
    assert.ok(unfolded.includes("Không phải tư vấn pháp lý hoặc thuế"));

    const uids = [...unfolded.matchAll(/^UID:(.+)$/gm)].map((m) => m[1]);
    assert.equal(uids.length, schedule.events.length);
    assert.equal(new Set(uids).size, uids.length);
    assert.equal(buildDeterministicUid("VN_Tax 2026/Q1"), "vn_tax-2026-q1@luat.app");
  });
});

describe("Live DOS Legal Core Enrichment (12 Months, Live DTSTAMP, BHXH Backward Rollover, ICS Warnings & Server Cache)", () => {
  it("queries all 12 months, applies backward rollover to live BHXH rules, sets real live DTSTAMP, surfaces warnings in ICS, and caches on HTTP server", async () => {
    let obligationsCallCount = 0;
    const mockApi = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const parsed = raw ? JSON.parse(raw) : null;

        if (req.url === "/v1/law/compliance/obligations") {
          assert.ok(!Object.hasOwn(parsed, FORBIDDEN_TENANT_KEY));
          obligationsCallCount += 1;
          const obligations =
            parsed.period_ym === "2026-04"
              ? [
                  {
                    rule_id: "01950000-0000-7000-8000-000000000001",
                    rule_code: "VN_ENV_TAX_Q1",
                    domain: "tax",
                    title: "Environmental Protection Tax Filing",
                    due_date: "2026-04-30",
                    status: "human_approved",
                    source_version_ids: ["01950000-0000-7000-8000-000000000099"],
                    details_jsonb: {},
                  },
                  {
                    rule_id: "01950000-0000-7000-8000-000000000002",
                    rule_code: "VN_UNAPPROVED_DRAFT_RULE",
                    domain: "tax",
                    title: "Unapproved Draft Rule Must Be Rejected",
                    due_date: "2026-05-15",
                    status: "draft",
                    source_version_ids: ["01950000-0000-7000-8000-000000000098"],
                    details_jsonb: {},
                  },
                  {
                    rule_id: "01950000-0000-7000-8000-000000000003",
                    rule_code: "VN_EVENT_TRIGGERED_RULE",
                    domain: "enterprise",
                    title: "Beneficial Ownership Update Upon Change",
                    due_date: null,
                    status: "human_approved",
                    source_version_ids: ["01950000-0000-7000-8000-000000000097"],
                    details_jsonb: {},
                  },
                  {
                    rule_id: "01950000-0000-7000-8000-000000000006",
                    rule_code: "VAT_NONCASH_THRESHOLD",
                    domain: "tax",
                    title: "Non-Cash VAT Payment Documentation Check",
                    due_date: "2026-04-20", // same date as monthly VAT filing — must NOT be swallowed!
                    status: "human_approved",
                    source_version_ids: ["01950000-0000-7000-8000-000000000094"],
                    details_jsonb: {},
                  },
                  {
                    rule_id: "01950000-0000-7000-8000-000000000007",
                    rule_code: "FDI_CAPITAL_QUARTERLY_REPORT",
                    domain: "enterprise",
                    title: "FDI Capital Account Quarterly Report",
                    due_date: "2026-04-15", // contains "PIT" inside "CAPITAL" — must NOT be dropped for monthly filers!
                    status: "human_approved",
                    source_version_ids: ["01950000-0000-7000-8000-000000000093"],
                    details_jsonb: {},
                  },
                ]
              : parsed.period_ym === "2026-08"
                ? [
                    {
                      rule_id: "01950000-0000-7000-8000-000000000004",
                      rule_code: "VN_BHXH_MONTHLY_CONTRIBUTION",
                      domain: "social_insurance",
                      title: "Live BHXH Social Insurance Remittance",
                      due_date: "2026-08-31", // swapped holiday -> rolls BACKWARD to 2026-08-28 & merges into built-in!
                      status: "human_approved",
                      source_version_ids: ["01950000-0000-7000-8000-000000000096"],
                      details_jsonb: {},
                    },
                  ]
                : parsed.period_ym === "2026-12"
                  ? [
                      {
                        rule_id: "01950000-0000-7000-8000-000000000005",
                        rule_code: "VN_DEC_2026_NEXT_MONTH",
                        domain: "tax",
                        title: "December 2026 Following-Month Tax Obligation",
                        due_date: "2027-01-20",
                        status: "human_approved",
                        source_version_ids: ["01950000-0000-7000-8000-000000000095"],
                        details_jsonb: {},
                      },
                    ]
                  : [];
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ period_ym: parsed.period_ym, obligations, warnings: [] }));
          return;
        }

        if (req.url === "/v1/law/recent-changes") {
          assert.ok(
            Array.isArray(parsed.domains) && parsed.domains.includes("social_insurance"),
            "POST /recent-changes must send canonical domain slug 'social_insurance'",
          );
          assert.ok(
            !parsed.domains.includes("social-insurance"),
            "POST /recent-changes must not send hyphenated 'social-insurance'",
          );
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              since_date: parsed.since_date,
              changes: [
                {
                  doc_uri: "vn/tt/2026/12-tt-btc",
                  doc_number: "12/2026/TT-BTC",
                  title: "Draft Circular Guiding Decree 254/2026/ND-CP",
                  change_type: "upcoming_effective",
                  effective_from: "2026-08-01",
                  impact_level: "high",
                  preliminary: true,
                  domains: ["e-invoices", "tax"],
                },
                {
                  doc_uri: "vn/nd/2026/252-nd-cp",
                  doc_number: "252/2026/NĐ-CP",
                  title: "Duplicate built-in Decree 252/2026 cutover must be deduplicated",
                  change_type: "upcoming_effective",
                  effective_from: "2026-07-01",
                  impact_level: "critical",
                  preliminary: false,
                  domains: ["tax"],
                },
                {
                  doc_uri: "vn/nd/2026/254-nd-cp",
                  doc_number: "254/2026/NĐ-CP",
                  title: "Duplicate built-in cutover must be deduplicated",
                  change_type: "upcoming_effective",
                  effective_from: "2026-07-01",
                  impact_level: "critical",
                  preliminary: false,
                  domains: ["e-invoices"],
                },
              ],
            }),
          );
          return;
        }

        res.writeHead(404);
        res.end();
      });
    });

    const mockSrv = await listenLoopback(mockApi);
    const liveClockMs = Date.parse("2026-06-15T09:30:00Z");
    const testApiKey = "dos_sk_loopback_test_calendar_640";

    const liveHttpServer = createCalendarHttpServer({
      offline: false,
      apiKey: testApiKey,
      baseUrl: `${mockSrv.baseUrl}/v1/law`,
      allowLoopbackHttp: true,
      nowMs: () => liveClockMs,
      cacheTtlMs: 60_000,
    });
    const calSrv = await listenLoopback(liveHttpServer);

    try {
      const full = await generateEnrichedStatutorySchedule(
        { year: 2026, filing_cadence: "monthly" },
        {
          offline: false,
          apiKey: testApiKey,
          baseUrl: `${mockSrv.baseUrl}/v1/law`,
          allowLoopbackHttp: true,
          nowMs: () => liveClockMs,
        },
      );
      assert.equal(obligationsCallCount, 13);
      assert.equal(full.generated_at_utc, "2026-06-15T09:30:00.000Z");
      assert.equal(full.enrichment.status, "ok");
      assert.equal(full.enrichment.obligations_added, 3, "Non-filing VAT_NONCASH_THRESHOLD & FDI_CAPITAL_QUARTERLY_REPORT must stay distinct while BHXH contribution merges");
      assert.ok(full.events.some((e) => e.rule_code === "VAT_NONCASH_THRESHOLD"));
      assert.ok(full.events.some((e) => e.rule_code === "FDI_CAPITAL_QUARTERLY_REPORT"));
      assert.equal(full.enrichment.changes_added, 1, "Duplicate built-in Decree 254/2026 cutover must be deduplicated");
      assert.equal(full.enrichment.unapproved_rules_rejected, 1);
      assert.equal(full.enrichment.null_due_date_skipped, 1);

      // Verify in-place merge of live BHXH contribution rule onto built-in Aug 2026 BHXH event (zero duplicate VEVENT!)
      const mergedBhxh = full.events.find(
        (e) => e.id === "vn-bhxh-monthly-contribution-2026-07-due-2026-08",
      );
      assert.equal(mergedBhxh.rule_code, "VN_BHXH_MONTHLY_CONTRIBUTION");
      assert.equal(mergedBhxh.effective_due_date, "2026-08-28");
      assert.equal(
        full.events.filter((e) => e.rule_code === "VN_BHXH_MONTHLY_CONTRIBUTION").length,
        1,
      );
      assert.ok(full.enrichment.warnings.some((w) => w.includes("Merged approved live obligation")));

      // Honoring include_bhxh: false & include_transitions: false in live mode skips live BHXH & recent-changes
      const filteredLive = await generateEnrichedStatutorySchedule(
        { year: 2026, filing_cadence: "quarterly", include_bhxh: false, include_transitions: false },
        {
          offline: false,
          apiKey: testApiKey,
          baseUrl: `${mockSrv.baseUrl}/v1/law`,
          allowLoopbackHttp: true,
          nowMs: () => liveClockMs,
        },
      );
      assert.equal(filteredLive.events.find((e) => e.rule_code === "VN_BHXH_MONTHLY_CONTRIBUTION"), undefined);
      assert.equal(filteredLive.enrichment.changes_added, 0);
      // Out-of-year 2027-01-20 due_date during 2026 enrichment must emit an explicit warning
      assert.ok(full.enrichment.warnings.some((w) => w.includes("falls outside target calendar year 2026")));

      // 2027 enrichment queries 2026-12 and captures the 2027-01-20 obligation!
      const live2027 = await generateEnrichedStatutorySchedule(
        { year: 2027, filing_cadence: "monthly" },
        {
          offline: false,
          apiKey: testApiKey,
          baseUrl: `${mockSrv.baseUrl}/v1/law`,
          allowLoopbackHttp: true,
          nowMs: () => liveClockMs,
        },
      );
      const decBoundary = live2027.events.find((e) => e.rule_code === "VN_DEC_2026_NEXT_MONTH");
      assert.ok(decBoundary, "2027 live calendar must capture period 2026-12 obligation due 2027-01-20");
      assert.equal(decBoundary.effective_due_date, "2027-01-20");

      // Preliminary change alert must show [PRELIMINARY] visibly in Markdown, Slack, Teams & ICS!
      const mdOut = formatScheduleMarkdown(full);
      assert.ok(mdOut.includes("[PRELIMINARY] 12/2026/TT-BTC"));
      const slackPrelim = buildUpcomingDigest(full, {
        fromDate: "2026-07-25",
        windowDays: 14,
        format: "slack",
      });
      assert.ok(slackPrelim.text.includes("[PRELIMINARY] 12/2026/TT-BTC"));
      const teamsPrelim = buildUpcomingDigest(full, {
        fromDate: "2026-07-25",
        windowDays: 14,
        format: "teams",
      });
      assert.ok(
        teamsPrelim.sections[0].facts.some((f) => f.value.includes("[PRELIMINARY] 12/2026/TT-BTC")),
      );

      // Live BHXH obligation rolled backward from 2026-08-31 to 2026-08-28!
      const liveBhxh = full.events.find((e) => e.rule_code === "VN_BHXH_MONTHLY_CONTRIBUTION");
      assert.equal(liveBhxh.nominal_date, "2026-08-31");
      assert.equal(liveBhxh.effective_due_date, "2026-08-28");
      assert.equal(liveBhxh.rollover_direction, "backward_in_month");

      const ics = unfoldIcs(serializeScheduleToIcs(full));
      assert.ok(ics.includes("DTSTAMP:20260615T093000Z"));
      assert.ok(ics.includes("X-DOS-ENRICHMENT-STATUS:ok"));
      assert.ok(ics.includes("Live Enrichment Status: ok"));
      assert.ok(ics.includes("due_date is null"));
      assert.ok(ics.includes("STATUS:TENTATIVE"));
      assert.ok(!ics.includes(testApiKey));

      // Verify HTTP server TTL + in-flight cache: two concurrent GET + follow-up GET + live reminder preview hit upstream only ONCE (13 calls total)
      obligationsCallCount = 0;
      const [r1, r2] = await Promise.all([
        fetch(`${calSrv.baseUrl}/calendar.ics?year=2026&cadence=quarterly`),
        fetch(`${calSrv.baseUrl}/calendar.ics?year=2026&cadence=quarterly`),
      ]);
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      const r3 = await fetch(`${calSrv.baseUrl}/calendar.json?year=2026&cadence=quarterly`);
      assert.equal(r3.status, 200);
      const r4 = await fetch(`${calSrv.baseUrl}/v1/reminders/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from_date: "2026-04-25", window_days: 14 }),
      });
      assert.equal(r4.status, 200);
      assert.equal(obligationsCallCount, 13, "In-flight + TTL cache must coalesce calendar GETs and live previews");
    } finally {
      await calSrv.close();
      await mockSrv.close();
    }
  });
});

describe("Security, DNS-Pinned SSRF, Redirect, Redaction & Local HTTP Subscription Server", () => {
  it("enforces strict SSRF/DNS-pinning webhook & API base URL guards and deep secret redaction", async () => {
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateApiBaseUrl("https://evil.example.com/v1/law"));
    await assert.rejects(() => validateWebhookUrl("http://hooks.slack.com/services/T/B/X"), /https:\/\//);
    await assert.rejects(() => validateWebhookUrl("https://169.254.169.254/latest/meta-data/"), /private or reserved/);
    await assert.rejects(
      () =>
        validateWebhookUrl("https://rebind.example.com/hook", {
          dnsLookup: async () => [{ address: "127.0.0.1", family: 4 }],
        }),
      /blocked private\/reserved/,
    );
    const resolved = await resolveValidatedWebhookTarget(
      "https://hooks.slack.com/services/T000/B000/XXX",
      { dnsLookup: async () => [{ address: "54.230.1.10", family: 4 }] },
    );
    assert.equal(resolved.address, "54.230.1.10");

    const redacted = redactSecrets({
      authorization: "Bearer dos_sk_mock_secret_123456",
      slack: "Failed posting to https://hooks.slack.com/services/T123/B456/secretToken999",
    });
    assert.equal(redacted.authorization, "[REDACTED]");
    assert.ok(!redacted.slack.includes("secretToken999"));
    assert.equal(containsDosApiKey("https://example.com/?k=dos%5Fsk%5Fabc"), true);
    assert.throws(() => assertStrongSecret("replace_with_32_byte_calendar_webhook_secret"));
    assert.equal(validateHostHeader("evil.attacker.com").ok, false);
  });

  it("serves /healthz, /calendar.ics, HKD tax_method default, 400 on 2026-02-30, Host guard, body caps, cross-year preview & DNS-pinned webhook", async () => {
    const server = createCalendarHttpServer({
      offline: true,
      maxBodyBytes: 512,
      nowMs: () => Date.parse("2026-12-26T03:00:00Z"),
    });
    const srv = await listenLoopback(server);

    const delivered = [];
    const webhookReceiver = http.createServer((req, res) => {
      if (req.url === "/redirect") {
        res.writeHead(302, { Location: "http://127.0.0.1:80/" });
        res.end();
        return;
      }
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        delivered.push({ headers: req.headers, rawBody: Buffer.concat(chunks).toString("utf8") });
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("ok");
      });
    });
    const whSrv = await listenLoopback(webhookReceiver);

    try {
      assert.equal((await fetch(`${srv.baseUrl}/healthz`)).status, 200);
      const icsRes = await fetch(`${srv.baseUrl}/calendar.ics?year=2026&cadence=quarterly`);
      assert.equal(icsRes.status, 200);
      assert.equal(icsRes.headers.get("content-type"), "text/calendar; charset=utf-8");

      // Server HKD query must default tax_method to "direct" (not "deduction")
      const hkdRes = await fetch(`${srv.baseUrl}/calendar.json?year=2026&entity_type=hkd`);
      assert.equal(hkdRes.status, 200);
      const hkdJson = await hkdRes.json();
      assert.equal(hkdJson.profile.entity_type, "hkd");
      assert.equal(hkdJson.profile.tax_method, "direct");

      // Invalid non-existent calendar date returns 400 (not 500)
      assert.equal((await fetch(`${srv.baseUrl}/calendar.ics?holiday=2026-02-30`)).status, 400);
      assert.equal((await fetch(`${srv.baseUrl}/calendar.ics?k=dos_sk_mock_999999`)).status, 400);
      assert.equal(
        (await fetch(`${srv.baseUrl}/calendar.json?${FORBIDDEN_TENANT_KEY}=org-1`)).status,
        400,
      );

      const spoofStatus = await new Promise((resolveStatus, rejectStatus) => {
        const req = http.request(
          { host: "127.0.0.1", port: srv.port, path: "/calendar.ics", headers: { Host: "evil.attacker.com" } },
          (res) => {
            res.resume();
            resolveStatus(res.statusCode);
          },
        );
        req.on("error", rejectStatus);
        req.end();
      });
      assert.equal(spoofStatus, 403);

      // Oversized body -> 413
      const bigRes = await fetch(`${srv.baseUrl}/v1/reminders/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pad: "x".repeat(1024) }),
      });
      assert.equal(bigRes.status, 413);

      // Cross-year preview without from_date uses server clock (2026-12-26) + 30d -> includes 2027-01-20!
      const previewRes = await fetch(`${srv.baseUrl}/v1/reminders/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filing_cadence: "monthly", window_days: 30, format: "generic" }),
      });
      assert.equal(previewRes.status, 200);
      const previewJson = await previewRes.json();
      assert.equal(previewJson.digest.window.from_date, "2026-12-26");
      assert.deepEqual(previewJson.digest.years_covered, [2026, 2027]);
      assert.ok(previewJson.digest.events.some((e) => e.effective_due_date === "2027-01-20"));

      // Server with defaultProfile { entity_type: "hkd", tax_method: "presumptive", year: 2025 } preserves tax_method on /v1/reminders/preview!
      const hkdServer = createCalendarHttpServer({
        offline: true,
        defaultProfile: { entity_type: "hkd", tax_method: "presumptive", year: 2025 },
      });
      const hkdSrv = await listenLoopback(hkdServer);
      try {
        const hkdPrev = await fetch(`${hkdSrv.baseUrl}/v1/reminders/preview`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ from_date: "2025-12-01", window_days: 20 }),
        });
        assert.equal(hkdPrev.status, 200);
        const hkdPrevJson = await hkdPrev.json();
        assert.equal(hkdPrevJson.digest.profile.tax_method, "presumptive");
        assert.ok(hkdPrevJson.digest.events.some((e) => e.category === "tax_hkd_presumptive"));
      } finally {
        await hkdSrv.close();
      }

      // DNS-pinned webhook delivery + HMAC signature + redirect block
      const schedule = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
      const slackDigest = buildUpcomingDigest(schedule, {
        fromDate: "2026-04-25",
        windowDays: 14,
        format: "slack",
      });
      const whSecret = "cal_whsec_9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d";
      const fixedNowMs = Date.parse("2026-04-25T08:00:00Z");
      const sent = await sendWebhookDigest(`${whSrv.baseUrl}/hook`, slackDigest, {
        webhookSecret: whSecret,
        allowLoopbackHttp: true,
        nowMs: fixedNowMs,
      });
      assert.equal(sent.ok, true);
      assert.equal(
        delivered[0].headers["x-dos-calendar-signature"],
        signCalendarWebhookPayload(whSecret, Math.floor(fixedNowMs / 1000), delivered[0].rawBody),
      );
      const redirected = await sendWebhookDigest(`${whSrv.baseUrl}/redirect`, slackDigest, {
        allowLoopbackHttp: true,
      });
      assert.equal(redirected.error.code, "UPSTREAM_REDIRECT_BLOCKED");
    } finally {
      await srv.close();
      await whSrv.close();
    }
  });
});

describe("CLI generate & remind Integration", () => {
  it("defaults HKD tax_method to direct, merges cross-year remind windows from Vietnam clock, and fails closed on placeholder secret", async () => {
    // 1. CLI generate --entity-type hkd must default tax_method to "direct"
    let hkdOut = "";
    const hkdCode = await runCli(
      ["generate", "--year", "2026", "--entity-type", "hkd", "--format", "json", "--offline"],
      {},
      { stdout: { write: (s) => { hkdOut += s; } }, stderr: { write: () => {} } },
    );
    assert.equal(hkdCode, 0);
    assert.equal(JSON.parse(hkdOut).profile.tax_method, "direct");

    // 2. CLI remind without --from uses injected Vietnam clock (2026-12-25 01:30 ICT) across New Year!
    const vnClockMs = Date.parse("2026-12-24T18:30:00Z");
    assert.equal(getTodayVietnamIsoDate(vnClockMs), "2026-12-25");
    let remindOut = "";
    const code = await runCli(
      ["remind", "--cadence", "monthly", "--window-days", "30", "--dry-run", "--offline"],
      {},
      {
        nowMs: () => vnClockMs,
        stdout: { write: (s) => { remindOut += s; } },
        stderr: { write: () => {} },
      },
    );
    assert.equal(code, 0);
    const digest = JSON.parse(remindOut);
    assert.equal(digest.window.from_date, "2026-12-25");
    assert.deepEqual(digest.years_covered, [2026, 2027]);
    assert.ok(digest.events.some((e) => e.effective_due_date === "2027-01-20"));

    // 3. Missing API key in --live mode prints enrichment warning to stderr AND embeds in ICS
    let liveIcs = "";
    let liveErr = "";
    await runCli(
      ["generate", "--year", "2026", "--format", "ics", "--live"],
      { DOS_API_KEY: "dos_sk_replace_me" },
      {
        stdout: { write: (s) => { liveIcs += s; } },
        stderr: { write: (s) => { liveErr += s; } },
      },
    );
    assert.ok(liveErr.includes("skipped_missing_api_key"));
    assert.ok(unfoldIcs(liveIcs).includes("X-DOS-ENRICHMENT-STATUS:skipped_missing_api_key"));

    // 4. Placeholder CALENDAR_WEBHOOK_SECRET fails closed
    let capturedErr = "";
    const failCode = await runCli(
      [
        "remind",
        "--from",
        "2026-04-25",
        "--webhook-url",
        "https://hooks.slack.com/services/T000/B000/XXX",
        "--offline",
      ],
      { CALENDAR_WEBHOOK_SECRET: "replace_with_32_byte_calendar_webhook_secret" },
      { stdout: { write: () => {} }, stderr: { write: (s) => { capturedErr += s; } } },
    );
    assert.equal(failCode, 1);
    assert.ok(capturedErr.includes("Webhook delivery failed"));
  });

  it("runs generate across ics, json, markdown formats and --output file via subprocess", () => {
    const cliPath = join(STARTER_DIR, "src", "cli.mjs");

    const icsRun = spawnSync(
      process.execPath,
      [cliPath, "generate", "--year", "2026", "--cadence", "quarterly", "--format", "ics", "--offline"],
      { encoding: "utf8" },
    );
    assert.equal(icsRun.status, 0, `CLI ics failed: ${icsRun.stderr}`);
    assert.ok(icsRun.stdout.includes("BEGIN:VCALENDAR\r\n"));

    const jsonRun = spawnSync(
      process.execPath,
      [cliPath, "generate", "--year", "2025", "--cadence", "monthly", "--format", "json", "--offline"],
      { encoding: "utf8" },
    );
    assert.equal(jsonRun.status, 0);
    const parsedJson = JSON.parse(jsonRun.stdout);
    assert.equal(formatScheduleJson(parsedJson).trim(), jsonRun.stdout.trim());

    const mdRun = spawnSync(
      process.execPath,
      [cliPath, "generate", "--year", "2026", "--cadence", "quarterly", "--format", "markdown", "--offline"],
      { encoding: "utf8" },
    );
    assert.equal(mdRun.status, 0);
    assert.ok(mdRun.stdout.includes("Disclaimer (EN):"));
    assert.ok(formatScheduleMarkdown(parsedJson).includes("48/2024/QH15"));

    const tmpDir = mkdtempSync(join(tmpdir(), "vn-cal-640-"));
    try {
      const outPath = join(tmpDir, "vn-2026.ics");
      const outRun = spawnSync(
        process.execPath,
        [cliPath, "generate", "--year", "2026", "--cadence", "quarterly", "--format", "ics", "--offline", "--output", outPath],
        { encoding: "utf8" },
      );
      assert.equal(outRun.status, 0);
      assert.ok(readFileSync(outPath, "utf8").startsWith("BEGIN:VCALENDAR\r\n"));
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    const remindRun = spawnSync(
      process.execPath,
      [
        cliPath,
        "remind",
        "--from",
        "2026-04-25",
        "--window-days",
        "14",
        "--webhook-format",
        "slack",
        "--dry-run",
        "--offline",
      ],
      { encoding: "utf8" },
    );
    assert.equal(remindRun.status, 0);
    const digest = JSON.parse(remindRun.stdout);
    assert.ok(Array.isArray(digest.blocks));
    assert.ok(digest.text.includes(BILINGUAL_DISCLAIMER.en));
  });

  it("hardens null profile metrics, Web/Node stream body teardown, and post-headersSent error req.destroy() (#652)", async () => {
    // 1. calendar-engine.mjs: explicit null or blank strings for annual_revenue_vnd / employee_count stay undefined (never coerce to 0)
    const nullProfile = normalizeEnterpriseProfile({
      year: 2026,
      annual_revenue_vnd: null,
      employee_count: null,
    });
    assert.equal(nullProfile.annual_revenue_vnd, undefined);
    assert.equal(nullProfile.employee_count, undefined);

    const blankProfile = normalizeEnterpriseProfile({
      year: 2026,
      annual_revenue_vnd: "",
      employee_count: "   ",
    });
    assert.equal(blankProfile.annual_revenue_vnd, undefined);
    assert.equal(blankProfile.employee_count, undefined);

    const zeroProfile = normalizeEnterpriseProfile({
      year: 2026,
      annual_revenue_vnd: 0,
      employee_count: 0,
    });
    assert.equal(zeroProfile.annual_revenue_vnd, 0);
    assert.equal(zeroProfile.employee_count, 0);

    // 2. security.mjs: support both Web ReadableStream (cancel) and Node Readable (destroy) on redirect & oversized Content-Length
    const nodeRedirectBody = Readable.from(["redirecting..."]);
    const nodeRedirRes = await fetchJsonStrict("https://api.dos.ai/v1/law/recent-changes", {
      fetchImpl: async () => ({
        status: 302,
        ok: false,
        headers: new Headers({ location: "https://evil.example.com" }),
        body: nodeRedirectBody,
      }),
    });
    assert.equal(nodeRedirRes.ok, false);
    assert.equal(nodeRedirRes.error.code, "UPSTREAM_REDIRECT_BLOCKED");
    assert.equal(nodeRedirectBody.destroyed, true);

    let webRedirCancelled = false;
    const webRedirRes = await fetchJsonStrict("https://api.dos.ai/v1/law/recent-changes", {
      fetchImpl: async () => ({
        status: 301,
        ok: false,
        headers: new Headers({ location: "https://evil.example.com" }),
        body: new ReadableStream({
          cancel() {
            webRedirCancelled = true;
          },
        }),
      }),
    });
    assert.equal(webRedirRes.ok, false);
    assert.equal(webRedirRes.error.code, "UPSTREAM_REDIRECT_BLOCKED");
    assert.equal(webRedirCancelled, true);

    const nodeLargeBody = Readable.from(["x".repeat(512)]);
    const nodeLargeRes = await fetchJsonStrict("https://api.dos.ai/v1/law/recent-changes", {
      maxResponseBytes: 100,
      fetchImpl: async () => ({
        status: 200,
        ok: true,
        headers: new Headers({ "content-length": "512" }),
        body: nodeLargeBody,
      }),
    });
    assert.equal(nodeLargeRes.ok, false);
    assert.equal(nodeLargeRes.error.code, "UPSTREAM_RESPONSE_TOO_LARGE");
    assert.equal(nodeLargeBody.destroyed, true);

    let webLargeCancelled = false;
    const webLargeRes = await fetchJsonStrict("https://api.dos.ai/v1/law/recent-changes", {
      maxResponseBytes: 100,
      fetchImpl: async () => ({
        status: 200,
        ok: true,
        headers: new Headers({ "content-length": "512" }),
        body: new ReadableStream({
          cancel() {
            webLargeCancelled = true;
          },
        }),
      }),
    });
    assert.equal(webLargeRes.ok, false);
    assert.equal(webLargeRes.error.code, "UPSTREAM_RESPONSE_TOO_LARGE");
    assert.equal(webLargeCancelled, true);

    const nodeChunkedBody = Readable.from(["a".repeat(60), "b".repeat(60)]);
    const nodeChunkedRes = await fetchJsonStrict("https://api.dos.ai/v1/law/recent-changes", {
      maxResponseBytes: 100,
      fetchImpl: async () => ({
        status: 200,
        ok: true,
        headers: new Headers(),
        body: nodeChunkedBody,
      }),
    });
    assert.equal(nodeChunkedRes.ok, false);
    assert.equal(nodeChunkedRes.error.code, "UPSTREAM_RESPONSE_TOO_LARGE");
    assert.equal(nodeChunkedBody.destroyed, true);

    // 3. server.mjs: destroy request when handleCalendarHttpRequest rejects after res.headersSent === true
    const server = createCalendarHttpServer({ offline: true });
    let reqDestroyed = false;
    const fakeReq = {
      method: "GET",
      url: "/healthz",
      headers: { host: "127.0.0.1" },
      destroy() {
        reqDestroyed = true;
      },
    };
    const fakeRes = {
      headersSent: false,
      writableEnded: false,
      writeHead() {
        this.headersSent = true;
      },
      end() {
        throw new Error("Simulated write failure after headersSent");
      },
    };
    server.emit("request", fakeReq, fakeRes);
    await new Promise((r) => setImmediate(r));
    assert.equal(reqDestroyed, true, "Expected req.destroy() when handler fails after headersSent");
  });
});
