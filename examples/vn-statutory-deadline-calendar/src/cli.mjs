#!/usr/bin/env node
/**
 * Zero-dependency CLI for `examples/vn-statutory-deadline-calendar`:
 * - `generate`: emit RFC 5545 `.ics`, JSON, or Markdown Vietnam statutory deadline calendar
 * - `serve`: start hardened local `.ics` subscription HTTP server (`/calendar.ics`, `/healthz`)
 * - `remind`: preview or push upcoming-deadline digest to a validated HTTPS Slack/Teams/generic webhook
 *
 * @license Apache-2.0
 */

import { realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildUpcomingDigest,
  formatScheduleJson,
  formatScheduleMarkdown,
  generateEnrichedStatutorySchedule,
  generateScheduleForReminderWindow,
  getTodayVietnamIsoDate,
  sendWebhookDigest,
} from "./calendar-engine.mjs";
import { serializeScheduleToIcs } from "./ics.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_API_BASE_URL,
  PACKAGE_VERSION,
  redactSecrets,
} from "./security.mjs";
import { createCalendarHttpServer } from "./server.mjs";

const USAGE = `Vietnam Statutory Legal, Tax & BHXH Deadline Calendar Generator v${PACKAGE_VERSION}
Zero-dependency Node.js 20+ ESM starter for DOS Legal Core (https://api.dos.ai/v1/law)

Usage:
  node src/cli.mjs generate [options]
  node src/cli.mjs serve [options]
  node src/cli.mjs remind [options]

Commands:
  generate   Generate RFC 5545 .ics, JSON, or Markdown compliance calendar (default)
  serve      Start local HTTP .ics subscription server (/calendar.ics, /calendar.json, /healthz)
  remind     Build or push upcoming-deadline reminder digest to a Slack/Teams/generic webhook

Options:
  --year <2025|2026|2027>          Target calendar year (default: current Vietnam year clamped to 2025–2027)
  --cadence <quarterly|monthly>    VAT/PIT filing cadence (default: quarterly)
  --format <ics|json|markdown>     Output format for generate (default: ics)
  --entity-type <type>             sme|hkd|llc|jsc|fdi|individual|other (default: sme)
  --tax-method <method>            deduction|direct|presumptive (default: direct for hkd, deduction otherwise)
  --fye-month <1..12>              Fiscal year-end month (default: 12)
  --no-bhxh                        Exclude monthly BHXH/BHYT/BHTN contribution deadlines
  --no-transitions                 Exclude statutory regulatory cutover milestones
  --no-annual                      Exclude annual CIT/PIT finalization & financial statements
  --holiday <YYYY-MM-DD>           Add custom public/compensatory holiday (repeatable)
  --output <path>                  Write generated calendar to UTF-8 file instead of stdout
  --offline                        Deterministic offline mode (no network calls)
  --live                           Enable live DOS Legal Core enrichment (requires DOS_API_KEY)
  --host <addr>                    Bind host for serve (default: 127.0.0.1)
  --port <num>                     Bind port for serve (default: 8789)
  --allowed-host <host>            Extra allowed HTTP Host header for serve (repeatable)
  --from <YYYY-MM-DD>              Start date for remind window (default: today in Asia/Ho_Chi_Minh)
  --window-days <0..366>           Reminder lookahead window in days (default: 14)
  --enrich-periods <YYYY-MM,...>   Optional comma-separated months for live obligations (default: all 12)
  --webhook-url <https://...>      Outbound webhook URL for remind
  --webhook-format <fmt>           generic|slack|teams (default: generic)
  --dry-run                        Print remind digest JSON to stdout without sending HTTP
  -h, --help                       Show this help

Disclaimer (EN): ${BILINGUAL_DISCLAIMER.en}
Miễn trừ (VI): ${BILINGUAL_DISCLAIMER.vi}
`;

export function parseCliArgs(argv, env = process.env) {
  const args = [...argv];
  let command = "generate";
  if (args.length > 0 && !args[0].startsWith("-")) {
    command = args.shift().trim().toLowerCase();
  }

  const parsed = {
    command,
    help: false,
    year: env.CALENDAR_DEFAULT_YEAR ? Number(env.CALENDAR_DEFAULT_YEAR) : undefined,
    cadence: env.CALENDAR_DEFAULT_CADENCE || "quarterly",
    format: "ics",
    entityType: env.CALENDAR_ENTITY_TYPE || "sme",
    taxMethod: undefined,
    fyeMonth: env.CALENDAR_FISCAL_YEAR_END_MONTH ? Number(env.CALENDAR_FISCAL_YEAR_END_MONTH) : 12,
    includeBhxh: true,
    includeTransitions: true,
    includeAnnual: true,
    holidays: [],
    output: null,
    offline: env.CALENDAR_OFFLINE ? env.CALENDAR_OFFLINE.toLowerCase() !== "false" : true,
    host: env.CALENDAR_HOST || "127.0.0.1",
    port: env.CALENDAR_PORT ? Number(env.CALENDAR_PORT) : 8789,
    allowedHosts: ["127.0.0.1", "localhost", "::1"],
    fromDate: null,
    windowDays: env.CALENDAR_REMINDER_WINDOW_DAYS
      ? Number(env.CALENDAR_REMINDER_WINDOW_DAYS)
      : 14,
    webhookUrl: env.CALENDAR_WEBHOOK_URL || "",
    webhookFormat: env.CALENDAR_WEBHOOK_FORMAT || "generic",
    dryRun: false,
    enrichPeriods: null,
  };

  const nextValue = (flag, idx) => {
    if (idx + 1 >= args.length) {
      throw new Error(`Missing value for option ${flag}.`);
    }
    return args[idx + 1];
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    switch (arg) {
      case "-h":
      case "--help":
        parsed.help = true;
        break;
      case "--year":
        parsed.year = Number(nextValue(arg, i));
        i += 1;
        break;
      case "--cadence":
      case "--filing-cadence":
        parsed.cadence = nextValue(arg, i);
        i += 1;
        break;
      case "--format":
        parsed.format = nextValue(arg, i).trim().toLowerCase();
        i += 1;
        break;
      case "--entity-type":
        parsed.entityType = nextValue(arg, i);
        i += 1;
        break;
      case "--tax-method":
        parsed.taxMethod = nextValue(arg, i);
        i += 1;
        break;
      case "--fye-month":
        parsed.fyeMonth = Number(nextValue(arg, i));
        i += 1;
        break;
      case "--no-bhxh":
        parsed.includeBhxh = false;
        break;
      case "--no-transitions":
        parsed.includeTransitions = false;
        break;
      case "--no-annual":
        parsed.includeAnnual = false;
        break;
      case "--holiday":
        parsed.holidays.push(nextValue(arg, i));
        i += 1;
        break;
      case "--output":
      case "-o":
        parsed.output = nextValue(arg, i);
        i += 1;
        break;
      case "--offline":
        parsed.offline = true;
        break;
      case "--live":
        parsed.offline = false;
        break;
      case "--host":
        parsed.host = nextValue(arg, i);
        i += 1;
        break;
      case "--port":
        parsed.port = Number(nextValue(arg, i));
        i += 1;
        break;
      case "--allowed-host":
        parsed.allowedHosts.push(nextValue(arg, i));
        i += 1;
        break;
      case "--from":
        parsed.fromDate = nextValue(arg, i);
        i += 1;
        break;
      case "--window-days":
        parsed.windowDays = Number(nextValue(arg, i));
        i += 1;
        break;
      case "--webhook-url":
        parsed.webhookUrl = nextValue(arg, i);
        i += 1;
        break;
      case "--webhook-format":
        parsed.webhookFormat = nextValue(arg, i).trim().toLowerCase();
        i += 1;
        break;
      case "--dry-run":
        parsed.dryRun = true;
        break;
      case "--enrich-periods":
        parsed.enrichPeriods = nextValue(arg, i)
          .split(",")
          .map((p) => p.trim())
          .filter(Boolean);
        i += 1;
        break;
      default:
        throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (parsed.command === "help") {
    parsed.help = true;
  } else if (!["generate", "serve", "remind"].includes(parsed.command)) {
    throw new Error(`Unknown command "${parsed.command}". Expected: generate, serve, or remind.`);
  }

  return parsed;
}

export async function runCli(
  argv = process.argv.slice(2),
  env = process.env,
  { nowMs = () => Date.now(), stdout = process.stdout, stderr = process.stderr } = {},
) {
  const opts = parseCliArgs(argv, env);
  if (opts.help) {
    stdout.write(USAGE);
    return 0;
  }

  const profile = {
    ...(opts.year !== undefined ? { year: opts.year } : {}),
    filing_cadence: opts.cadence,
    entity_type: opts.entityType,
    ...(opts.taxMethod !== undefined ? { tax_method: opts.taxMethod } : {}),
    fiscal_year_end_month: opts.fyeMonth,
    include_bhxh: opts.includeBhxh,
    include_transitions: opts.includeTransitions,
    include_annual: opts.includeAnnual,
    custom_holidays: opts.holidays,
  };

  const apiKey = env.DOS_API_KEY || "";
  const baseUrl = env.DOS_LAW_BASE_URL || DEFAULT_API_BASE_URL;
  const webhookSecret = env.CALENDAR_WEBHOOK_SECRET || "";
  const secrets = [apiKey, webhookSecret, opts.webhookUrl].filter(Boolean);

  if (opts.command === "generate") {
    const schedule = await generateEnrichedStatutorySchedule(profile, {
      offline: opts.offline,
      apiKey,
      baseUrl,
      enrichPeriods: opts.enrichPeriods,
      nowMs,
    });

    if (Array.isArray(schedule.enrichment?.warnings) && schedule.enrichment.warnings.length > 0) {
      for (const w of schedule.enrichment.warnings) {
        stderr.write(`[enrichment:${schedule.enrichment.status}] ${redactSecrets(w, secrets)}\n`);
      }
    }

    let rendered;
    if (opts.format === "ics") {
      rendered = serializeScheduleToIcs(schedule);
    } else if (opts.format === "json") {
      rendered = formatScheduleJson(schedule);
    } else if (opts.format === "markdown" || opts.format === "md") {
      rendered = formatScheduleMarkdown(schedule);
    } else {
      throw new Error(`Unsupported --format "${opts.format}". Expected: ics, json, or markdown.`);
    }

    if (opts.output) {
      if (opts.output.includes("\u0000")) {
        throw new Error("Invalid output path containing NUL byte.");
      }
      const targetPath = resolve(opts.output);
      writeFileSync(targetPath, rendered, "utf8");
      stdout.write(
        `Wrote ${schedule.summary.total_events} statutory deadline events (${opts.format}) to ${targetPath}\n`,
      );
    } else {
      stdout.write(rendered);
    }
    return 0;
  }

  if (opts.command === "remind") {
    const currentNowMs = typeof nowMs === "function" ? nowMs() : Number(nowMs);
    const fromDate = opts.fromDate ?? getTodayVietnamIsoDate(currentNowMs);
    const schedule = await generateScheduleForReminderWindow(profile, {
      fromDate,
      windowDays: opts.windowDays,
      offline: opts.offline,
      apiKey,
      baseUrl,
      enrichPeriods: opts.enrichPeriods,
      nowMs: currentNowMs,
    });
    if (Array.isArray(schedule.window_warnings) && schedule.window_warnings.length > 0) {
      for (const w of schedule.window_warnings) {
        stderr.write(`[remind:warning] ${redactSecrets(w, secrets)}\n`);
      }
    }
    const digest = buildUpcomingDigest(schedule, {
      fromDate,
      windowDays: opts.windowDays,
      format: opts.webhookFormat,
      nowMs: currentNowMs,
    });

    if (opts.dryRun || !opts.webhookUrl) {
      stdout.write(`${JSON.stringify(digest, null, 2)}\n`);
      return 0;
    }

    // Fail closed if CALENDAR_WEBHOOK_SECRET is configured with a placeholder value;
    // unsigned delivery is only allowed when CALENDAR_WEBHOOK_SECRET is unset/empty.
    const delivery = await sendWebhookDigest(opts.webhookUrl, digest, {
      webhookSecret: webhookSecret.trim(),
      nowMs: currentNowMs,
    });
    if (!delivery.ok) {
      stderr.write(
        `Webhook delivery failed [${delivery.error?.code}]: ${redactSecrets(delivery.error?.message ?? "unknown error", secrets)}\n`,
      );
      return 1;
    }
    stdout.write(
      `${JSON.stringify({ ok: true, status: delivery.status, upcoming_count: digest.upcoming_count ?? digest.metadata?.upcoming_count ?? 0 })}\n`,
    );
    return 0;
  }

  if (opts.command === "serve") {
    if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
      throw new RangeError(`Invalid --port "${opts.port}". Expected integer 0..65535.`);
    }
    const allowedHosts = Array.from(new Set([...opts.allowedHosts, opts.host]));
    const server = createCalendarHttpServer({
      offline: opts.offline,
      apiKey,
      baseUrl,
      defaultProfile: profile,
      allowedHosts,
      enrichPeriods: opts.enrichPeriods,
      nowMs,
    });

    await new Promise((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(opts.port, opts.host, resolveListen);
    });

    const address = server.address();
    const boundPort = typeof address === "object" && address ? address.port : opts.port;
    stdout.write(
      `VN Statutory Deadline Calendar server listening on http://${opts.host}:${boundPort} (mode: ${opts.offline ? "offline" : "live"})\n` +
        `  - RFC 5545 Feed: http://${opts.host}:${boundPort}/calendar.ics\n` +
        `  - JSON Feed:     http://${opts.host}:${boundPort}/calendar.json\n` +
        `  - Markdown:      http://${opts.host}:${boundPort}/calendar.md\n` +
        `  - Health:        http://${opts.host}:${boundPort}/healthz\n`,
    );

    const shutdown = () => {
      server.close(() => process.exit(0));
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    return 0;
  }

  return 0;
}

function isDirectCliInvocation() {
  if (!process.argv[1]) return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(process.argv[1]) === realpathSync(selfPath);
  } catch {
    return resolve(process.argv[1]) === resolve(selfPath);
  }
}

if (isDirectCliInvocation()) {
  runCli().then(
    (code) => {
      if (code !== 0) process.exit(code);
    },
    (err) => {
      const secrets = [process.env.DOS_API_KEY, process.env.CALENDAR_WEBHOOK_SECRET].filter(Boolean);
      process.stderr.write(
        `Error: ${redactSecrets(err instanceof Error ? err.message : String(err), secrets)}\n`,
      );
      process.exit(1);
    },
  );
}
