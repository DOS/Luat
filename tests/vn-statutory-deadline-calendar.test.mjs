/**
 * Repo-level Contract & Hygiene Test Suite for `examples/vn-statutory-deadline-calendar` (Issue #640).
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildUpcomingDigest,
  generateStatutorySchedule,
} from "../examples/vn-statutory-deadline-calendar/src/calendar-engine.mjs";
import {
  foldIcsLine,
  serializeScheduleToIcs,
  unfoldIcs,
} from "../examples/vn-statutory-deadline-calendar/src/ics.mjs";
import {
  BILINGUAL_DISCLAIMER,
  assertStrongSecret,
  redactSecrets,
  validateApiBaseUrl,
  validateWebhookUrl,
} from "../examples/vn-statutory-deadline-calendar/src/security.mjs";
import { createCalendarHttpServer } from "../examples/vn-statutory-deadline-calendar/src/server.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "vn-statutory-deadline-calendar");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const REAL_API_KEY_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|unconfigured_|example|placeholder|demo_)[A-Za-z0-9_-]{12,}/;
const FORBIDDEN_COMMITTED_PATH_RE =
  /(?:^|\/)(?:node_modules|__pycache__|vendor|dist|build|target|bin|obj)\//i;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/calendar-engine.mjs",
  "src/ics.mjs",
  "src/server.mjs",
  "src/cli.mjs",
  "test/vn-statutory-deadline-calendar.test.mjs",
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

describe("examples/vn-statutory-deadline-calendar repo-level contract & hygiene (Issue #640)", () => {
  it("ships all required files and valid zero-dependency package.json at 0.53.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/vn-statutory-deadline-calendar/${rel}`,
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.name, "vn-statutory-deadline-calendar");
    assert.equal(pkg.version, "0.53.0");
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.dependencies, undefined, "Starter must omit runtime dependencies");
    assert.equal(pkg.devDependencies, undefined, "Starter must omit devDependencies");
  });

  it("enforces zero retired hosts, zero tenant_org_id, zero real keys, and bilingual README parity", () => {
    for (const fullPath of collectFiles(STARTER_DIR)) {
      const rel = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
      assert.ok(!FORBIDDEN_COMMITTED_PATH_RE.test(rel), `Forbidden artifact committed: ${rel}`);
      const text = readFileSync(fullPath, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host law.dos.ai found in ${rel}`);
      assert.ok(!TENANT_ORG_ID_RE.test(text), `Server-bound tenant_org_id found in ${rel}`);
      assert.equal(text.match(REAL_API_KEY_RE), null, `Possible real dos_sk_ API key found in ${rel}`);
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");
    assert.ok(readmeEn.includes("./README.vi.md"), "README.md missing switcher to ./README.vi.md");
    assert.ok(readmeVi.includes("./README.md"), "README.vi.md missing switcher to ./README.md");

    for (const doc of [readmeEn, readmeVi]) {
      assert.ok(doc.includes("https://api.dos.ai/v1/law"));
      assert.ok(doc.includes("38/2019/QH14"));
      assert.ok(doc.includes("126/2020/NĐ-CP") || doc.includes("126/2020/ND-CP") || doc.includes("126-nd-cp"));
      assert.ok(doc.includes("80/2021/TT-BTC"));
      assert.ok(doc.includes("41/2024/QH15"));
      assert.ok(doc.includes("58/2014/QH13"));
      assert.ok(doc.includes("48/2024/QH15"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("01/2021/NĐ-CP"));
      assert.ok(doc.includes("76/2025/QH15"));
      assert.ok(doc.includes("108/2025/QH15"));
      assert.ok(doc.includes("252/2026/NĐ-CP"));
      assert.ok(doc.includes("vn/nd/2026/252-nd-cp"));
      assert.ok(doc.includes("254/2026/NĐ-CP"));
      assert.ok(doc.includes("RFC 5545"));
      assert.ok(doc.includes("Asia/Ho_Chi_Minh"));
      assert.ok(/Not legal or tax advice/i.test(doc));
      assert.ok(/Không phải tư vấn pháp lý hoặc thuế/i.test(doc));
    }

    assert.ok(/Not legal or tax advice/i.test(BILINGUAL_DISCLAIMER.en));
    assert.ok(/Không phải tư vấn pháp lý hoặc thuế/i.test(BILINGUAL_DISCLAIMER.vi));
  });

  it("verifies security guards, .env.example placeholder rejection, RFC 5545 rollover contract, HTTP server, and CLI", async () => {
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateApiBaseUrl("https://evil.example.com/v1/law"));
    await assert.rejects(() => validateWebhookUrl("https://169.254.169.254/hook"));

    const redacted = redactSecrets("Bearer dos_sk_mock_99999999");
    assert.ok(!redacted.includes("dos_sk_mock_99999999"));

    const envSecretLines = readFileSync(join(STARTER_DIR, ".env.example"), "utf8")
      .split(/\r?\n/)
      .filter((line) => /^[A-Z0-9_]*SECRET=/.test(line));
    assert.equal(envSecretLines.length, 1);
    for (const line of envSecretLines) {
      assert.throws(() => assertStrongSecret(line.slice(line.indexOf("=") + 1).trim()));
    }

    // Core statutory rollover + Decree 252/2026/ND-CP 2026-07-01 cutover + RFC 5545 UTF-8 folding verification
    const schedule = generateStatutorySchedule({ year: 2026, filing_cadence: "quarterly" });
    const q1 = schedule.events.find((e) => e.id === "vn-tax-quarterly-vat-pit-2026-q1");
    assert.equal(q1.nominal_date, "2026-04-30");
    assert.equal(q1.effective_due_date, "2026-05-04");
    assert.ok(q1.legal_basis.includes("vn/nd/2020/126-nd-cp"));

    const q2Cit = schedule.events.find((e) => e.id === "vn-tax-provisional-cit-2026-q2");
    assert.equal(q2Cit.nominal_date, "2026-07-31");
    assert.equal(q2Cit.effective_due_date, "2026-07-31");
    assert.deepEqual(q2Cit.legal_basis, ["vn/luat/2025/108-2025-qh15", "vn/nd/2026/252-nd-cp"]);

    const q3Cit = schedule.events.find((e) => e.id === "vn-tax-provisional-cit-2026-q3");
    assert.equal(q3Cit.nominal_date, "2026-10-31");
    assert.equal(q3Cit.effective_due_date, "2026-11-02");

    assert.ok(
      schedule.events.some(
        (e) =>
          e.id === "transition-2026-07-01-decree-252-2026-tax-admin-guidance" &&
          e.nominal_date === "2026-07-01" &&
          e.legal_basis.includes("vn/nd/2026/252-nd-cp"),
      ),
    );

    const schedule2027 = generateStatutorySchedule({ year: 2027, filing_cadence: "quarterly" });
    const q4Cit2026 = schedule2027.events.find((e) => e.id === "vn-tax-provisional-cit-2026-q4");
    assert.equal(q4Cit2026.nominal_date, "2027-01-31");
    assert.equal(q4Cit2026.effective_due_date, "2027-02-01");

    const replacedDecreeRe = /126\/2020|126-nd-cp|91\/2022|91-nd-cp/i;
    for (const ev of [...schedule.events, ...schedule2027.events]) {
      if (ev.nominal_date >= "2026-07-01") {
        assert.ok(
          ev.legal_basis.every((uri) => !replacedDecreeRe.test(uri)),
          `${ev.id} must not cite replaced 126/2020 or 91/2022 URI on/after 2026-07-01`,
        );
        if (ev.category.startsWith("tax_")) {
          assert.ok(
            !replacedDecreeRe.test(`${ev.title_en} ${ev.title_vi} ${ev.description_en} ${ev.description_vi}`),
            `${ev.id} must not cite replaced 126/2020 or 91/2022 in text on/after 2026-07-01`,
          );
        }
      }
    }

    const ics = serializeScheduleToIcs(schedule);
    assert.ok(!ics.replace(/\r\n/g, "").includes("\n"));
    for (const line of ics.split("\r\n")) {
      assert.ok(Buffer.byteLength(line, "utf8") <= 75);
    }
    const ics2027 = serializeScheduleToIcs(schedule2027);
    assert.ok(!ics2027.replace(/\r\n/g, "").includes("\n"));
    for (const line of ics2027.split("\r\n")) {
      assert.ok(Buffer.byteLength(line, "utf8") <= 75);
    }
    const viLine = "DESCRIPTION:Nghị định 254/2026/NĐ-CP thay thế Nghị định 123/2020/NĐ-CP & 70/2025/NĐ-CP";
    assert.equal(unfoldIcs(foldIcsLine(viLine, 75)), viLine);

    const digest = buildUpcomingDigest(schedule, { fromDate: "2026-04-25", windowDays: 14 });
    assert.ok(digest.upcoming_count >= 2);

    // Loopback HTTP server check
    const server = createCalendarHttpServer({ offline: true });
    await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    try {
      const { port } = server.address();
      const health = await fetch(`http://127.0.0.1:${port}/healthz`);
      assert.equal(health.status, 200);
      const cal = await fetch(`http://127.0.0.1:${port}/calendar.ics?year=2026&cadence=quarterly`);
      assert.equal(cal.status, 200);
      assert.equal(cal.headers.get("content-type"), "text/calendar; charset=utf-8");
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }

    // CLI check
    const cliRun = spawnSync(
      process.execPath,
      [
        join(STARTER_DIR, "src/cli.mjs"),
        "generate",
        "--year",
        "2026",
        "--cadence",
        "quarterly",
        "--format",
        "ics",
        "--offline",
      ],
      { encoding: "utf8" },
    );
    assert.equal(cliRun.status, 0, `CLI failed: ${cliRun.stderr}`);
    assert.ok(cliRun.stdout.includes("BEGIN:VCALENDAR\r\n"));
  });
});
