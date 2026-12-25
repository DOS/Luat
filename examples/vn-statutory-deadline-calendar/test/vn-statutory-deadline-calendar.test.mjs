/**
 * Comprehensive Unit, RFC 5545 UTF-8 Folding, Vietnam Holiday Rollover,
 * Entity-Type Gating, Live Enrichment, SSRF/DNS-Pinning Security & HTTP Loopback Test Suite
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
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildUpcomingDigest,
  buildVietnamHolidayMap,
  formatScheduleJson,
  formatScheduleMarkdown,
  generateEnrichedStatutorySchedule,
  generateStatutorySchedule,
  getTodayVietnamIsoDate,
  resolveLastWorkingDayOfMonth,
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

describe("Vietnam Statutory Calendar Engine, Entity Gating & Holiday Rollover", () => {
  it("generates deterministic 2026 quarterly & monthly corporate schedules with separate annual PIT & CIT events", () => {
    const q2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    const q2026Again = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    assert.deepEqual(q2026, q2026Again, "Schedule generation must be 100% deterministic");

    // 4 quarterly VAT/PIT + 4 provisional CIT + 1 annual PIT + 1 annual CIT + 1 audited FS + 12 BHXH + 1 transition = 24
    assert.equal(q2026.summary.tax_events, 10);
    assert.equal(q2026.summary.accounting_events, 1);
    assert.equal(q2026.summary.bhxh_events, 12);
    assert.equal(q2026.summary.transition_events, 1);
    assert.equal(q2026.summary.total_events, 24);

    const m2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "monthly" });
    // 12 monthly VAT/PIT + 4 prov CIT + 1 annual PIT + 1 annual CIT + 1 audited FS + 12 BHXH + 1 transition = 32
    assert.equal(m2026.summary.tax_events, 18);
    assert.equal(m2026.summary.total_events, 32);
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

    // HKD presumptive allowed in 2025, rejected in 2026+ (Resolution 198/2025/QH15), rejected for SMEs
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

    // Individual gets calendar-year self-finalization PIT (Apr 30 -> May 4 in 2026), zero corporate/BHXH events
    const ind2026 = generateStatutorySchedule({ year: 2026, entity_type: "individual" });
    assert.equal(ind2026.events.filter((e) => e.category.includes("cit")).length, 0);
    assert.equal(ind2026.events.filter((e) => e.category === "bhxh_monthly").length, 0);
    const indPit = ind2026.events.find((e) => e.category === "tax_annual_pit");
    assert.ok(indPit);
    assert.equal(indPit.nominal_date, "2026-04-30");
    assert.equal(indPit.effective_due_date, "2026-05-04");
  });

  it("keeps Annual PIT on Mar 31 while shifting CIT, audited FS, and Fiscal Q4 80% note on non-calendar FYE", () => {
    const fyeMar = generateStatutorySchedule({
      year: 2026,
      filing_cadence: "quarterly",
      fiscal_year_end_month: 3, // FYE March -> annual CIT & FS due June 30; Fiscal Q4 due April 30 (-> May 4)
      custom_holidays: ["2026-06-30"],
    });
    const pit = fyeMar.events.find((e) => e.category === "tax_annual_pit");
    const cit = fyeMar.events.find((e) => e.category === "tax_annual_cit");
    const fs = fyeMar.events.find((e) => e.category === "financial_statements");
    assert.equal(pit.nominal_date, "2026-03-31");
    assert.equal(pit.effective_due_date, "2026-03-31");
    assert.equal(cit.nominal_date, "2026-06-30");
    assert.equal(cit.effective_due_date, "2026-07-01");
    assert.equal(fs.effective_due_date, "2026-07-01");

    const provCitQ4 = fyeMar.events.find(
      (e) => e.category === "tax_provisional_cit" && e.fiscal_quarter === 4,
    );
    assert.ok(provCitQ4);
    assert.equal(provCitQ4.nominal_date, "2026-04-30"); // Fiscal Q4 ending March -> due April 30!
    assert.ok(provCitQ4.description_en.includes("80%"));
  });

  it("rolls 2026 Tet, 2026 Apr 30, 2026 Aug 31 swapped holiday, and 2027 May 1 compensatory May 3 accurately", () => {
    const m2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "monthly" });
    const janFiling = m2026.events.find((e) => e.id === "vn-tax-monthly-vat-pit-2026-01-due-2026-02");
    assert.equal(janFiling.nominal_date, "2026-02-20");
    assert.equal(janFiling.effective_due_date, "2026-02-23");
    assert.equal(janFiling.rollover_days, 3);
    assert.ok(janFiling.legal_basis.includes("vn/tt/2021/80-tt-btc#dieu_86"));

    const q2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    const q1VatPit = q2026.events.find((e) => e.id === "vn-tax-quarterly-vat-pit-2026-q1");
    assert.equal(q1VatPit.nominal_date, "2026-04-30");
    assert.equal(q1VatPit.effective_due_date, "2026-05-04");
    assert.equal(q1VatPit.rollover_days, 4);

    // 2026-08-31 is swapped National Day holiday (Aug 29 Sat, Aug 30 Sun, Aug 31 swapped) -> Aug BHXH moves to Fri 2026-08-28!
    const bhxhAug2026 = q2026.events.find(
      (e) => e.id === "vn-bhxh-monthly-contribution-2026-07-due-2026-08",
    );
    assert.ok(bhxhAug2026);
    assert.equal(bhxhAug2026.nominal_date, "2026-08-31");
    assert.equal(bhxhAug2026.effective_due_date, "2026-08-28");
    assert.equal(bhxhAug2026.rollover_applied, true);

    // 2027-05-01 is Saturday -> compensatory Mon 2027-05-03 -> Q1/2027 VAT/PIT (nominal 2027-04-30) rolls to Tue 2027-05-04!
    const q2027 = generateStatutorySchedule({ year: 2027, filing_cadence: "quarterly" });
    const q1_2027 = q2027.events.find((e) => e.id === "vn-tax-quarterly-vat-pit-2027-q1");
    assert.equal(q1_2027.nominal_date, "2027-04-30");
    assert.equal(q1_2027.effective_due_date, "2027-05-04");
    assert.equal(q1_2027.rollover_days, 4);

    const hm2027 = buildVietnamHolidayMap(2027);
    assert.ok(hm2027.has("2027-05-03"), "2027-05-03 compensatory Labor Day must be auto-derived");
    assert.equal(rolloverForwardToBusinessDay("2027-02-05", hm2027).effective_due_date, "2027-02-11");
  });

  it("models Law 41/2024/QH15 Art. 34(4) following-month BHXH statutory deadline accurately across 2025-07-01 transition", () => {
    const s2025 = generateStatutorySchedule({ year: 2025, filing_cadence: "quarterly" });
    const bhxhEvents2025 = s2025.events.filter((e) => e.category === "bhxh_monthly");
    // 6 legacy months (Jan–Jun 2025 due same month) + 5 new-law months (Jul–Nov 2025 due Aug–Dec 2025) = 11
    assert.equal(bhxhEvents2025.length, 11);

    const bhxhJun = bhxhEvents2025.find((e) => e.period === "2025-06");
    assert.equal(bhxhJun.nominal_date, "2025-06-30");
    assert.ok(bhxhJun.legal_basis.includes("vn/luat/2014/58-2014-qh13"));

    // Period 2025-07 is first period under Law 41/2024/QH15 Art. 34(4) -> due end of August 2025 (2025-08-31 Sun -> 2025-08-29 Fri)
    const bhxhJul = bhxhEvents2025.find((e) => e.period === "2025-07");
    assert.ok(bhxhJul);
    assert.equal(bhxhJul.nominal_date, "2025-08-31");
    assert.equal(bhxhJul.effective_due_date, "2025-08-29");
    assert.deepEqual(bhxhJul.legal_basis, ["vn/luat/2024/41-2024-qh15#dieu_34"]);

    const apr2026 = resolveLastWorkingDayOfMonth(2026, 4, buildVietnamHolidayMap(2026));
    assert.equal(apr2026.effective_due_date, "2026-04-29");
  });

  it("includes all 2025-07-01 and 2026-07-01 major statutory regulatory cutovers and rejects invalid profiles", () => {
    const s2025 = generateStatutorySchedule({ year: 2025, filing_cadence: "quarterly" });
    const cutoverIds2025 = s2025.events
      .filter((e) => e.category === "regulatory_cutover")
      .map((e) => e.id);
    assert.ok(cutoverIds2025.includes("transition-2025-07-01-law-48-2024-vat-5m-cashless"));
    assert.ok(cutoverIds2025.includes("transition-2025-07-01-decree-168-2025-enterprise-registration"));
    assert.ok(cutoverIds2025.includes("transition-2025-07-01-law-41-2024-bhxh"));
    assert.ok(cutoverIds2025.includes("transition-2025-07-01-law-76-2025-beneficial-ownership"));

    const s2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    const cutover2026 = s2026.events.find(
      (e) => e.id === "transition-2026-07-01-decree-254-2026-einvoice-cutover",
    );
    assert.equal(cutover2026.effective_due_date, "2026-07-01");

    assert.throws(() => generateStatutorySchedule({ year: 2024 }), /Unsupported calendar year/);
    assert.throws(
      () => generateStatutorySchedule({ year: 2026, [FORBIDDEN_TENANT_KEY]: "org-evil" }),
      /strictly forbidden/i,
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
      const physicalLines = folded.split("\r\n");
      assert.ok(physicalLines.length > 1);
      for (const line of physicalLines) {
        assert.ok(Buffer.byteLength(line, "utf8") <= 75);
        assert.ok(!line.includes("\uFFFD"));
      }
      assert.equal(unfoldIcs(folded), candidate);
    }
  });

  it("emits valid CRLF-only RFC 5545 .ics with deterministic @luat.app UIDs, VALARM, VTIMEZONE, and bilingual disclaimers", () => {
    const schedule = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    const icsA = serializeScheduleToIcs(schedule);
    const icsB = serializeScheduleToIcs(schedule);
    assert.equal(icsA, icsB);

    const withoutCrlf = icsA.replace(/\r\n/g, "");
    assert.ok(!withoutCrlf.includes("\n"));
    assert.ok(!withoutCrlf.includes("\r"));
    for (const line of icsA.split("\r\n")) {
      assert.ok(Buffer.byteLength(line, "utf8") <= 75);
    }

    const unfolded = unfoldIcs(icsA);
    assert.ok(unfolded.startsWith("BEGIN:VCALENDAR\r\n"));
    assert.ok(unfolded.includes("BEGIN:VTIMEZONE\r\nTZID:Asia/Ho_Chi_Minh\r\n"));
    assert.ok(unfolded.includes("DTSTART;VALUE=DATE:20260504\r\nDTEND;VALUE=DATE:20260505\r\n"));
    assert.ok(unfolded.includes("BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-P7D\r\n"));
    assert.ok(unfolded.includes("Not legal or tax advice"));
    assert.ok(unfolded.includes("Không phải tư vấn pháp lý hoặc thuế"));

    const uids = [...unfolded.matchAll(/^UID:(.+)$/gm)].map((m) => m[1]);
    assert.equal(uids.length, schedule.events.length);
    assert.equal(new Set(uids).size, uids.length);
    assert.equal(buildDeterministicUid("VN_Tax 2026/Q1"), "vn_tax-2026-q1@luat.app");
  });
});

describe("Live DOS Legal Core Enrichment (All 12 Months, Gate 4 Fail-Closed & Null Due Date Warning)", () => {
  it("queries all 12 months by default, enforces Gate 4 human_approved, warns on due_date: null, and reports partial when subset queried", async () => {
    const receivedPeriods = [];
    const mockApi = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const parsed = raw ? JSON.parse(raw) : null;

        if (req.url === "/v1/law/compliance/obligations") {
          assert.ok(!Object.hasOwn(parsed, FORBIDDEN_TENANT_KEY));
          receivedPeriods.push(parsed.period_ym);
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
                ]
              : [];
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ period_ym: parsed.period_ym, obligations, warnings: [] }));
          return;
        }

        if (req.url === "/v1/law/recent-changes") {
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
              ],
            }),
          );
          return;
        }

        res.writeHead(404);
        res.end();
      });
    });

    const srv = await listenLoopback(mockApi);
    try {
      const testApiKey = "dos_sk_loopback_test_calendar_640";
      // Default: queries all 12 months
      const full = await generateEnrichedStatutorySchedule(
        { year: 2026, filing_cadence: "monthly" },
        {
          offline: false,
          apiKey: testApiKey,
          baseUrl: `${srv.baseUrl}/v1/law`,
          allowLoopbackHttp: true,
        },
      );
      assert.equal(receivedPeriods.length, 12);
      assert.equal(full.enrichment.status, "ok");
      assert.equal(full.enrichment.obligations_added, 1);
      assert.equal(full.enrichment.unapproved_rules_rejected, 1);
      assert.equal(full.enrichment.null_due_date_skipped, 1);
      assert.ok(full.enrichment.warnings.some((w) => w.includes("due_date is null")));

      // Subset enrichPeriods -> marks status as "partial" and warns on uncovered periods
      const partial = await generateEnrichedStatutorySchedule(
        { year: 2026, filing_cadence: "quarterly" },
        {
          offline: false,
          apiKey: testApiKey,
          baseUrl: `${srv.baseUrl}/v1/law`,
          allowLoopbackHttp: true,
          enrichPeriods: ["2026-04"],
        },
      );
      assert.equal(partial.enrichment.status, "partial");
      assert.ok(partial.enrichment.warnings.some((w) => w.includes("uncovered periods")));

      const ics = unfoldIcs(serializeScheduleToIcs(full));
      assert.ok(ics.includes("STATUS:TENTATIVE"));
      assert.ok(ics.includes("[PRELIMINARY]"));
      assert.ok(!ics.includes(testApiKey));
    } finally {
      await srv.close();
    }
  });
});

describe("Security, DNS-Pinned SSRF, Redirect, Redaction & Local HTTP Subscription Server", () => {
  it("enforces strict SSRF/DNS-pinning webhook & API base URL guards and deep secret redaction", async () => {
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateApiBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateApiBaseUrl("http://169.254.169.254/v1/law", { allowLoopbackHttp: true }));

    await assert.rejects(() => validateWebhookUrl("http://hooks.slack.com/services/T/B/X"), /https:\/\//);
    await assert.rejects(() => validateWebhookUrl("https://169.254.169.254/latest/meta-data/"), /private or reserved/);
    await assert.rejects(() => validateWebhookUrl("https://[::ffff:169.254.169.254]/hook"), /private or reserved/);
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
    assert.equal(resolved.family, 4);

    const redacted = redactSecrets({
      authorization: "Bearer dos_sk_mock_secret_123456",
      slack: "Failed posting to https://hooks.slack.com/services/T123/B456/secretToken999",
      err: new Error("sig=supersecretvalue&v1=" + "a".repeat(64)),
    });
    assert.equal(redacted.authorization, "[REDACTED]");
    assert.ok(!redacted.slack.includes("secretToken999"));
    assert.ok(!redacted.err.message.includes("supersecretvalue"));
    assert.equal(containsDosApiKey("https://example.com/?k=dos%5Fsk%5Fabc"), true);
    assert.throws(() => assertStrongSecret("replace_with_32_byte_calendar_webhook_secret"));
    assert.equal(validateHostHeader("evil.attacker.com").ok, false);
  });

  it("serves /healthz, /calendar.ics, returns 400 on invalid dates like 2026-02-30, enforces Host, body caps & DNS-pinned webhook delivery", async () => {
    const server = createCalendarHttpServer({
      offline: true,
      maxBodyBytes: 512,
      nowMs: () => Date.parse("2026-04-26T03:00:00Z"), // 2026-04-26 10:00 ICT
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
        delivered.push({
          headers: req.headers,
          rawBody: Buffer.concat(chunks).toString("utf8"),
        });
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("ok");
      });
    });
    const whSrv = await listenLoopback(webhookReceiver);

    try {
      const health = await fetch(`${srv.baseUrl}/healthz`);
      assert.equal(health.status, 200);
      assert.equal((await health.json()).timezone, "Asia/Ho_Chi_Minh");

      const icsRes = await fetch(`${srv.baseUrl}/calendar.ics?year=2026&cadence=quarterly`);
      assert.equal(icsRes.status, 200);
      assert.equal(icsRes.headers.get("content-type"), "text/calendar; charset=utf-8");

      // Invalid non-existent calendar date must return HTTP 400 (not 500)
      const badDateRes = await fetch(`${srv.baseUrl}/calendar.ics?holiday=2026-02-30`);
      assert.equal(badDateRes.status, 400);

      // Reject inbound dos_sk_ & server-bound tenant field
      assert.equal((await fetch(`${srv.baseUrl}/calendar.ics?k=dos_sk_mock_999999`)).status, 400);
      assert.equal(
        (await fetch(`${srv.baseUrl}/calendar.json?${FORBIDDEN_TENANT_KEY}=org-1`)).status,
        400,
      );

      // Reject spoofed Host header
      const spoofStatus = await new Promise((resolveStatus, rejectStatus) => {
        const req = http.request(
          {
            host: "127.0.0.1",
            port: srv.port,
            path: "/calendar.ics",
            headers: { Host: "evil.attacker.com" },
          },
          (res) => {
            res.resume();
            resolveStatus(res.statusCode);
          },
        );
        req.on("error", rejectStatus);
        req.end();
      });
      assert.equal(spoofStatus, 403);

      // Reject oversized body with 413
      const bigRes = await fetch(`${srv.baseUrl}/v1/reminders/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pad: "x".repeat(1024) }),
      });
      assert.equal(bigRes.status, 413);

      // Preview without from_date defaults to today in Asia/Ho_Chi_Minh (2026-04-26 -> sees Apr 29 BHXH & May 4 Q1 tax)
      const previewRes = await fetch(`${srv.baseUrl}/v1/reminders/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year: 2026, window_days: 14, format: "teams" }),
      });
      assert.equal(previewRes.status, 200);
      const previewJson = await previewRes.json();
      assert.equal(previewJson.digest.metadata.window.from_date, "2026-04-26");
      assert.ok(previewJson.digest.metadata.upcoming_count >= 2);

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
      assert.equal(delivered.length, 1);
      assert.equal(
        delivered[0].headers["x-dos-calendar-signature"],
        signCalendarWebhookPayload(whSecret, Math.floor(fixedNowMs / 1000), delivered[0].rawBody),
      );

      // Placeholder secret must fail closed with INVALID_WEBHOOK_SECRET
      const badSec = await sendWebhookDigest(`${whSrv.baseUrl}/hook`, slackDigest, {
        webhookSecret: "replace_with_32_byte_calendar_webhook_secret",
        allowLoopbackHttp: true,
      });
      assert.equal(badSec.ok, false);
      assert.equal(badSec.error.code, "INVALID_WEBHOOK_SECRET");

      const redirected = await sendWebhookDigest(`${whSrv.baseUrl}/redirect`, slackDigest, {
        allowLoopbackHttp: true,
      });
      assert.equal(redirected.ok, false);
      assert.equal(redirected.error.code, "UPSTREAM_REDIRECT_BLOCKED");
    } finally {
      await srv.close();
      await whSrv.close();
    }
  });
});

describe("CLI generate & remind Integration (with injected Asia/Ho_Chi_Minh clock)", () => {
  it("defaults remind --from to today in Asia/Ho_Chi_Minh and fails closed on placeholder CALENDAR_WEBHOOK_SECRET", async () => {
    // 2026-04-25T18:30:00Z is 2026-04-26 01:30 in Asia/Ho_Chi_Minh!
    const vnClockMs = Date.parse("2026-04-25T18:30:00Z");
    assert.equal(getTodayVietnamIsoDate(vnClockMs), "2026-04-26");

    let capturedOut = "";
    const code = await runCli(
      ["remind", "--year", "2026", "--cadence", "quarterly", "--window-days", "14", "--dry-run", "--offline"],
      {},
      {
        nowMs: () => vnClockMs,
        stdout: { write: (s) => { capturedOut += s; } },
        stderr: { write: () => {} },
      },
    );
    assert.equal(code, 0);
    const digest = JSON.parse(capturedOut);
    assert.equal(digest.window.from_date, "2026-04-26");
    assert.ok(digest.upcoming_count >= 2, "Default remind window from 2026-04-26 must find upcoming deadlines");

    // Placeholder CALENDAR_WEBHOOK_SECRET with a webhook URL must fail closed (non-zero exit)
    let capturedErr = "";
    const failCode = await runCli(
      [
        "remind",
        "--year",
        "2026",
        "--from",
        "2026-04-25",
        "--webhook-url",
        "https://hooks.slack.com/services/T000/B000/XXX",
        "--offline",
      ],
      { CALENDAR_WEBHOOK_SECRET: "replace_with_32_byte_calendar_webhook_secret" },
      {
        stdout: { write: () => {} },
        stderr: { write: (s) => { capturedErr += s; } },
      },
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
    assert.equal(jsonRun.status, 0, `CLI json failed: ${jsonRun.stderr}`);
    const parsedJson = JSON.parse(jsonRun.stdout);
    assert.equal(formatScheduleJson(parsedJson).trim(), jsonRun.stdout.trim());

    const mdRun = spawnSync(
      process.execPath,
      [cliPath, "generate", "--year", "2026", "--cadence", "quarterly", "--format", "markdown", "--offline"],
      { encoding: "utf8" },
    );
    assert.equal(mdRun.status, 0, `CLI markdown failed: ${mdRun.stderr}`);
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
        "--year",
        "2026",
        "--cadence",
        "quarterly",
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
    assert.equal(remindRun.status, 0, `CLI remind failed: ${remindRun.stderr}`);
    const digest = JSON.parse(remindRun.stdout);
    assert.ok(Array.isArray(digest.blocks));
    assert.ok(digest.text.includes(BILINGUAL_DISCLAIMER.en));
  });
});
