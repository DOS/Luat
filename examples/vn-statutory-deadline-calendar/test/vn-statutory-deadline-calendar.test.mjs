/**
 * Comprehensive Unit, RFC 5545 UTF-8 Folding, Vietnam Holiday Rollover,
 * Live Enrichment, SSRF Security & HTTP Loopback Test Suite for
 * `examples/vn-statutory-deadline-calendar` (Issue #640).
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
  resolveLastWorkingDayOfMonth,
  rolloverForwardToBusinessDay,
  sendWebhookDigest,
} from "../src/calendar-engine.mjs";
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

describe("Vietnam Statutory Calendar Engine & Holiday Rollover", () => {
  it("generates deterministic 2026 quarterly & monthly schedules with exact statutory event counts", () => {
    const q2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    const q2026Again = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    assert.deepEqual(q2026, q2026Again, "Schedule generation must be 100% deterministic");

    // 4 quarterly VAT/PIT + 4 provisional CIT + 2 annual + 12 BHXH + 1 transition (Decree 254/2026) = 23
    assert.equal(q2026.summary.tax_events, 9); // 4 VAT/PIT + 4 prov CIT + 1 annual CIT/PIT
    assert.equal(q2026.summary.accounting_events, 1); // 1 audited FS
    assert.equal(q2026.summary.bhxh_events, 12);
    assert.equal(q2026.summary.transition_events, 1);
    assert.equal(q2026.summary.total_events, 23);

    const m2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "monthly" });
    // 12 monthly VAT/PIT + 4 prov CIT + 2 annual + 12 BHXH + 1 transition = 31
    assert.equal(m2026.summary.tax_events, 17);
    assert.equal(m2026.summary.total_events, 31);
  });

  it("rolls 2026 Tet (Feb 20) and Reunification/Labor Day (Apr 30) tax deadlines forward to next business day per Circular 80/2021/TT-BTC", () => {
    const m2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "monthly" });
    const janFiling = m2026.events.find((e) => e.id === "vn-tax-monthly-vat-pit-2026-01-due-2026-02");
    assert.ok(janFiling, "Expected Jan 2026 monthly VAT/PIT filing event");
    // 2026-02-20 is Fri (Tet Binh Ngo), Feb 21 Sat, Feb 22 Sun -> Mon 2026-02-23
    assert.equal(janFiling.nominal_date, "2026-02-20");
    assert.equal(janFiling.effective_due_date, "2026-02-23");
    assert.equal(janFiling.rollover_applied, true);
    assert.equal(janFiling.rollover_days, 3);
    assert.ok(janFiling.legal_basis.includes("vn/tt/2021/80-tt-btc#dieu_86"));

    const q2026 = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    const q1VatPit = q2026.events.find((e) => e.id === "vn-tax-quarterly-vat-pit-2026-q1");
    assert.ok(q1VatPit);
    // 2026-04-30 Thu (30/4), 2026-05-01 Fri (1/5), 2026-05-02 Sat, 2026-05-03 Sun -> Mon 2026-05-04
    assert.equal(q1VatPit.nominal_date, "2026-04-30");
    assert.equal(q1VatPit.effective_due_date, "2026-05-04");
    assert.equal(q1VatPit.rollover_applied, true);
    assert.equal(q1VatPit.rollover_days, 4);

    // 2026-01-31 is Saturday -> rolls forward to Mon 2026-02-02
    const q4VatPit = q2026.events.find((e) => e.id === "vn-tax-quarterly-vat-pit-2025-q4");
    assert.equal(q4VatPit.nominal_date, "2026-01-31");
    assert.equal(q4VatPit.effective_due_date, "2026-02-02");
    assert.equal(q4VatPit.rollover_applied, true);
  });

  it("resolves monthly BHXH contribution to last working day of month & switches legal basis at 2025-07-01", () => {
    const s2025 = generateStatutorySchedule({ year: 2025, filing_cadence: "quarterly" });
    const bhxhJun = s2025.events.find((e) => e.id === "vn-bhxh-monthly-contribution-2025-06");
    const bhxhJul = s2025.events.find((e) => e.id === "vn-bhxh-monthly-contribution-2025-07");
    const bhxhAug = s2025.events.find((e) => e.id === "vn-bhxh-monthly-contribution-2025-08");
    assert.ok(bhxhJun.legal_basis.includes("vn/luat/2014/58-2014-qh13"));
    assert.deepEqual(bhxhJul.legal_basis, ["vn/luat/2024/41-2024-qh15"]);
    // 2025-08-31 is Sunday -> last working day is Fri 2025-08-29
    assert.equal(bhxhAug.nominal_date, "2025-08-31");
    assert.equal(bhxhAug.effective_due_date, "2025-08-29");
    assert.equal(bhxhAug.rollover_direction, "backward_in_month");

    // 2026-04-30 is Reunification Day -> BHXH April 2026 moves to Wed 2026-04-29
    const holidayMap2026 = buildVietnamHolidayMap(2026);
    const apr2026 = resolveLastWorkingDayOfMonth(2026, 4, holidayMap2026);
    assert.equal(apr2026.nominal_date, "2026-04-30");
    assert.equal(apr2026.effective_due_date, "2026-04-29");
  });

  it("includes all 2025-07-01 and 2026-07-01 major statutory regulatory cutovers", () => {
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
    assert.ok(cutover2026);
    assert.equal(cutover2026.effective_due_date, "2026-07-01");
    assert.ok(cutover2026.legal_basis.includes("vn/nd/2026/254-nd-cp"));
    assert.ok(cutover2026.legal_basis.includes("vn/nd/2020/123-nd-cp"));
    assert.ok(cutover2026.legal_basis.includes("vn/nd/2025/70-nd-cp"));
  });

  it("supports custom fiscal_year_end_month, custom holiday overrides, and rejects invalid inputs & server-bound tenant fields", () => {
    const custom = generateStatutorySchedule({
      year: 2026,
      filing_cadence: "quarterly",
      fiscal_year_end_month: 3, // FYE March -> annual due June 30
      custom_holidays: ["2026-06-30"],
    });
    const annual = custom.events.find((e) => e.category === "tax_annual");
    assert.equal(annual.nominal_date, "2026-06-30");
    assert.equal(annual.effective_due_date, "2026-07-01");
    assert.equal(annual.rollover_applied, true);

    assert.throws(() => generateStatutorySchedule({ year: 2024 }), /Unsupported calendar year/);
    assert.throws(() => generateStatutorySchedule({ year: 2026, filing_cadence: "weekly" }), /Invalid filing_cadence/);
    assert.throws(
      () => generateStatutorySchedule({ year: 2026, [FORBIDDEN_TENANT_KEY]: "org-evil" }),
      /strictly forbidden/i,
    );

    const hm = buildVietnamHolidayMap(2027);
    const feb2027 = rolloverForwardToBusinessDay("2027-02-05", hm);
    // 2027-02-05..10 are Tet Dinh Mui + weekend -> Thu 2027-02-11
    assert.equal(feb2027.effective_due_date, "2027-02-11");
  });
});

describe("RFC 5545 iCalendar (.ics) Serializer & UTF-8 Line Folding", () => {
  it("escapes RFC 5545 TEXT safely and strips unsafe control characters", () => {
    const raw = "Law 38/2019; Decree 126, Path C:\\tax\r\nLine 2\u0000\u0007";
    assert.equal(escapeIcsText(raw), "Law 38/2019\\; Decree 126\\, Path C:\\\\tax\\nLine 2");
  });

  it("folds multi-byte Vietnamese UTF-8 & astral characters at <= 75 octets without ever splitting mid-codepoint", () => {
    const sample =
      "SUMMARY:Nghị định 168/2025/NĐ-CP — Quyết toán thuế TNDN & TNCN, Chủ sở hữu hưởng lợi (Điều 86 Thông tư 80/2021/TT-BTC) 🇻🇳📅 " +
      "Đóng BHXH bắt buộc theo Luật 41/2024/QH15 thay thế Luật 58/2014/QH13";

    for (let pad = 0; pad < 10; pad += 1) {
      const candidate = `${"A".repeat(pad)}${sample}`;
      const folded = foldIcsLine(candidate, 75);
      const physicalLines = folded.split("\r\n");
      assert.ok(physicalLines.length > 1, "Long line must be folded");
      for (const line of physicalLines) {
        assert.ok(
          Buffer.byteLength(line, "utf8") <= 75,
          `Folded physical line exceeded 75 octets: ${Buffer.byteLength(line, "utf8")} bytes`,
        );
        // Re-encoding UTF-8 round-trip must produce zero replacement chars
        assert.ok(!line.includes("\uFFFD"), "Line folding corrupted UTF-8 sequence");
      }
      for (let i = 1; i < physicalLines.length; i += 1) {
        assert.ok(physicalLines[i].startsWith(" "), "Continuation line must start with SPACE");
      }
      assert.equal(unfoldIcs(folded), candidate, "Unfolded line must exactly match original");
    }
  });

  it("emits valid CRLF-only RFC 5545 .ics with deterministic @luat.app UIDs, VALARM, VTIMEZONE, and bilingual disclaimers", () => {
    const schedule = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    const icsA = serializeScheduleToIcs(schedule);
    const icsB = serializeScheduleToIcs(schedule);
    assert.equal(icsA, icsB, ".ics output must be byte-for-byte deterministic");

    // Strict CRLF check: removing all \r\n must leave zero \r or \n
    const withoutCrlf = icsA.replace(/\r\n/g, "");
    assert.ok(!withoutCrlf.includes("\n"), "Found bare LF line ending in .ics");
    assert.ok(!withoutCrlf.includes("\r"), "Found bare CR line ending in .ics");

    // Every physical line <= 75 UTF-8 octets
    const physLines = icsA.split("\r\n");
    for (const line of physLines) {
      assert.ok(
        Buffer.byteLength(line, "utf8") <= 75,
        `Physical .ics line exceeded 75 octets (${Buffer.byteLength(line, "utf8")}): ${line}`,
      );
    }

    const unfolded = unfoldIcs(icsA);
    assert.ok(unfolded.startsWith("BEGIN:VCALENDAR\r\n"));
    assert.ok(unfolded.includes("VERSION:2.0\r\n"));
    assert.ok(unfolded.includes("BEGIN:VTIMEZONE\r\nTZID:Asia/Ho_Chi_Minh\r\n"));
    assert.ok(unfolded.includes("DTSTART;VALUE=DATE:20260504\r\nDTEND;VALUE=DATE:20260505\r\n"));
    assert.ok(unfolded.includes("BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-P7D\r\n"));
    assert.ok(unfolded.includes("Not legal or tax advice"));
    assert.ok(unfolded.includes("Không phải tư vấn pháp lý hoặc thuế"));
    assert.ok(unfolded.trimEnd().endsWith("END:VCALENDAR"));

    const uids = [...unfolded.matchAll(/^UID:(.+)$/gm)].map((m) => m[1]);
    assert.equal(uids.length, schedule.events.length);
    assert.equal(new Set(uids).size, uids.length, "All VEVENT UIDs must be unique");
    for (const uid of uids) {
      assert.ok(uid.endsWith("@luat.app"), `UID must end with @luat.app: ${uid}`);
    }
    assert.equal(buildDeterministicUid("VN_Tax 2026/Q1"), "vn_tax-2026-q1@luat.app");
  });
});

describe("Live DOS Legal Core Enrichment & Gate 4 Fail-Closed Enforcement", () => {
  it("enriches from loopback mock DOS Legal Core, enforces Gate 4 human_approved, tags preliminary changes, and never sends tenant org ID", async () => {
    const receivedRequests = [];
    const mockApi = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const parsed = raw ? JSON.parse(raw) : null;
        receivedRequests.push({
          method: req.method,
          url: req.url,
          auth: req.headers.authorization,
          body: parsed,
        });

        if (req.url === "/v1/law/compliance/obligations") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              period_ym: parsed.period_ym,
              obligations: [
                {
                  rule_id: "01950000-0000-7000-8000-000000000001",
                  rule_code: "VN_ENV_TAX_Q1",
                  domain: "tax",
                  title: "Environmental Protection Tax Filing",
                  due_date: "2026-04-30", // should roll forward to 2026-05-04!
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
              ],
              warnings: [],
            }),
          );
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
      const enriched = await generateEnrichedStatutorySchedule(
        { year: 2026, filing_cadence: "quarterly" },
        {
          offline: false,
          apiKey: testApiKey,
          baseUrl: `${srv.baseUrl}/v1/law`,
          allowLoopbackHttp: true,
          enrichPeriods: ["2026-04"],
        },
      );

      assert.equal(enriched.mode, "live_enriched");
      assert.equal(enriched.enrichment.status, "ok");
      assert.equal(enriched.enrichment.obligations_added, 1);
      assert.equal(enriched.enrichment.unapproved_rules_rejected, 1);
      assert.equal(enriched.enrichment.changes_added, 1);

      // Verify zero server-bound tenant org ID sent on wire
      assert.equal(receivedRequests.length, 2);
      for (const reqLog of receivedRequests) {
        assert.equal(reqLog.auth, `Bearer ${testApiKey}`);
        assert.ok(!Object.hasOwn(reqLog.body, FORBIDDEN_TENANT_KEY));
      }

      const approvedEvent = enriched.events.find((e) => e.rule_code === "VN_ENV_TAX_Q1");
      assert.ok(approvedEvent);
      assert.equal(approvedEvent.nominal_date, "2026-04-30");
      assert.equal(approvedEvent.effective_due_date, "2026-05-04");
      assert.equal(
        enriched.events.find((e) => e.rule_code === "VN_UNAPPROVED_DRAFT_RULE"),
        undefined,
        "Draft rule must be excluded fail-closed",
      );

      const prelimEvent = enriched.events.find((e) => e.category === "dos_recent_change");
      assert.ok(prelimEvent);
      assert.equal(prelimEvent.preliminary, true);

      const ics = unfoldIcs(serializeScheduleToIcs(enriched));
      assert.ok(ics.includes("STATUS:TENTATIVE"));
      assert.ok(ics.includes("[PRELIMINARY]"));
      assert.ok(!ics.includes(testApiKey), "API key must never appear in .ics output");
    } finally {
      await srv.close();
    }
  });
});

describe("Security, SSRF/DNS, Redirect, Redaction & Local HTTP Subscription Server", () => {
  it("enforces strict SSRF/DNS webhook & API base URL guards and deep secret redaction", async () => {
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateApiBaseUrl("https://evil.example.com/v1/law"));
    assert.throws(() => validateApiBaseUrl("http://169.254.169.254/v1/law", { allowLoopbackHttp: true }));
    assert.throws(() => validateApiBaseUrl("http://127.0.0.1:8789/v1/law"));

    // Outbound webhook SSRF & DNS rebinding checks
    await assert.rejects(() => validateWebhookUrl("http://hooks.slack.com/services/T/B/X"), /https:\/\//);
    await assert.rejects(() => validateWebhookUrl("https://169.254.169.254/latest/meta-data/"), /private or reserved/);
    await assert.rejects(() => validateWebhookUrl("https://10.0.0.5/hook"), /private or reserved/);
    await assert.rejects(() => validateWebhookUrl("https://[::ffff:169.254.169.254]/hook"), /private or reserved/);
    await assert.rejects(() => validateWebhookUrl("https://metadata.google.internal/hook"), /internal/);
    await assert.rejects(
      () =>
        validateWebhookUrl("https://rebind.example.com/hook", {
          dnsLookup: async () => [{ address: "127.0.0.1", family: 4 }],
        }),
      /blocked private\/reserved/,
    );
    await assert.rejects(
      () =>
        validateWebhookUrl("https://rebind-v6.example.com/hook", {
          dnsLookup: async () => [{ address: "fe80::1", family: 6 }],
        }),
      /blocked private\/reserved/,
    );
    const okHook = await validateWebhookUrl("https://hooks.slack.com/services/T000/B000/XXX", {
      dnsLookup: async () => [{ address: "54.230.1.10", family: 4 }],
    });
    assert.equal(okHook, "https://hooks.slack.com/services/T000/B000/XXX");

    // Deep secret redaction
    const redacted = redactSecrets({
      authorization: "Bearer dos_sk_mock_secret_123456",
      slack: "Failed posting to https://hooks.slack.com/services/T123/B456/secretToken999",
      err: new Error("sig=supersecretvalue&v1=" + "a".repeat(64)),
    });
    assert.equal(redacted.authorization, "[REDACTED]");
    assert.ok(!redacted.slack.includes("secretToken999"));
    assert.ok(!redacted.err.message.includes("supersecretvalue"));
    assert.ok(redacted.err.message.includes("v1=[REDACTED_SIG]"));

    assert.equal(containsDosApiKey("https://example.com/?k=dos%5Fsk%5Fabc"), true);
    assert.throws(() => assertStrongSecret("replace_with_32_byte_calendar_webhook_secret"));
    assert.equal(validateHostHeader("127.0.0.1:8789").ok, true);
    assert.equal(validateHostHeader("evil.attacker.com").ok, false);
  });

  it("serves /healthz, /calendar.ics, /calendar.json, /calendar.md, enforces Host header, body caps & webhook delivery", async () => {
    const server = createCalendarHttpServer({ offline: true, maxBodyBytes: 512 });
    const srv = await listenLoopback(server);

    // Loopback webhook receiver + redirect trap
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
      assert.equal(health.headers.get("x-content-type-options"), "nosniff");
      const healthJson = await health.json();
      assert.equal(healthJson.ok, true);
      assert.equal(healthJson.timezone, "Asia/Ho_Chi_Minh");

      const icsRes = await fetch(`${srv.baseUrl}/calendar.ics?year=2026&cadence=quarterly`);
      assert.equal(icsRes.status, 200);
      assert.equal(icsRes.headers.get("content-type"), "text/calendar; charset=utf-8");
      const icsText = await icsRes.text();
      assert.ok(icsText.includes("BEGIN:VCALENDAR\r\n"));
      assert.ok(unfoldIcs(icsText).includes("DTSTART;VALUE=DATE:20260504"));

      const mdRes = await fetch(`${srv.baseUrl}/calendar.md?year=2026&cadence=quarterly`);
      assert.equal(mdRes.status, 200);
      assert.ok((await mdRes.text()).includes("2026-05-04"));

      // Reject inbound dos_sk_ leak
      const leakRes = await fetch(`${srv.baseUrl}/calendar.ics?k=dos_sk_mock_999999`);
      assert.equal(leakRes.status, 400);

      // Reject client-supplied server-bound tenant org ID
      const tenantRes = await fetch(`${srv.baseUrl}/calendar.json?${FORBIDDEN_TENANT_KEY}=org-1`);
      assert.equal(tenantRes.status, 400);

      // Reject spoofed Host header (raw http.request so Node allows custom Host)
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

      // Reject oversized body on POST /v1/reminders/preview with 413
      const bigRes = await fetch(`${srv.baseUrl}/v1/reminders/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pad: "x".repeat(1024) }),
      });
      assert.equal(bigRes.status, 413);

      // Valid POST /v1/reminders/preview
      const previewRes = await fetch(`${srv.baseUrl}/v1/reminders/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year: 2026, from_date: "2026-04-25", window_days: 14, format: "teams" }),
      });
      assert.equal(previewRes.status, 200);
      const previewJson = await previewRes.json();
      assert.equal(previewJson.ok, true);
      assert.equal(previewJson.digest["@type"], "MessageCard");
      assert.ok(previewJson.digest.metadata.upcoming_count >= 2);

      // Outbound webhook digest delivery with HMAC signature + redirect block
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
      const expectedSig = signCalendarWebhookPayload(
        whSecret,
        Math.floor(fixedNowMs / 1000),
        delivered[0].rawBody,
      );
      assert.equal(delivered[0].headers["x-dos-calendar-signature"], expectedSig);

      const redirected = await sendWebhookDigest(`${whSrv.baseUrl}/redirect`, slackDigest, {
        allowLoopbackHttp: true,
      });
      assert.equal(redirected.ok, false);
    } finally {
      await srv.close();
      await whSrv.close();
    }
  });
});

describe("CLI generate & remind Integration", () => {
  it("runs generate across ics, json, markdown formats, --output file, and remind --dry-run", () => {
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
    assert.equal(parsedJson.profile.year, 2025);
    assert.equal(parsedJson.profile.filing_cadence, "monthly");
    assert.equal(formatScheduleJson(parsedJson).trim(), jsonRun.stdout.trim());

    const mdRun = spawnSync(
      process.execPath,
      [cliPath, "generate", "--year", "2026", "--cadence", "quarterly", "--format", "markdown", "--offline"],
      { encoding: "utf8" },
    );
    assert.equal(mdRun.status, 0, `CLI markdown failed: ${mdRun.stderr}`);
    assert.ok(mdRun.stdout.includes("Disclaimer (EN):"));
    assert.ok(mdRun.stdout.includes("Miễn trừ trách nhiệm (VI):"));
    assert.ok(formatScheduleMarkdown(parsedJson).includes("48/2024/QH15"));

    const tmpDir = mkdtempSync(join(tmpdir(), "vn-cal-640-"));
    try {
      const outPath = join(tmpDir, "vn-2026.ics");
      const outRun = spawnSync(
        process.execPath,
        [cliPath, "generate", "--year", "2026", "--cadence", "quarterly", "--format", "ics", "--offline", "--output", outPath],
        { encoding: "utf8" },
      );
      assert.equal(outRun.status, 0, `CLI --output failed: ${outRun.stderr}`);
      const written = readFileSync(outPath, "utf8");
      assert.ok(written.startsWith("BEGIN:VCALENDAR\r\n"));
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
