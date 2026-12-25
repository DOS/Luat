/**
 * Standards-compliant RFC 5545 iCalendar (`.ics`) serializer for
 * `examples/vn-statutory-deadline-calendar`.
 *
 * Guarantees:
 * - Strict CRLF (`\r\n`) line endings throughout
 * - RFC 5545 Section 3.1 75-octet UTF-8 line folding that iterates by Unicode
 *   code points so multi-byte Vietnamese diacritics & astral characters are NEVER
 *   split mid-UTF-8 sequence or mid-surrogate pair
 * - RFC 5545 Section 3.3.11 `TEXT` escaping (`\\`, `\;`, `\,`, `\n`) + control-char stripping
 * - Deterministic `UID` (`<slug>@luat.app`), `DTSTAMP`, `VALUE=DATE` all-day events,
 *   `VTIMEZONE` for `Asia/Ho_Chi_Minh`, `VALARM` reminders, and bilingual EN/VI disclaimers
 *
 * Zero external runtime dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import {
  BILINGUAL_DISCLAIMER,
  PACKAGE_VERSION,
  VIETNAM_TIMEZONE,
  sanitizeOfficialLegalUrl,
} from "./security.mjs";

const CRLF = "\r\n";
const MAX_LINE_OCTETS = 75;
const UNSAFE_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Escape a property value per RFC 5545 Section 3.3.11 (`TEXT`).
 * Normalizes line breaks to literal `\n`, strips unsafe ASCII controls, and escapes
 * backslashes, semicolons, and commas.
 */
export function escapeIcsText(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(UNSAFE_CONTROL_RE, "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

/**
 * Fold a single logical RFC 5545 content line so every physical line is at most
 * `maxOctets` (default 75) UTF-8 bytes excluding `\r\n`, never splitting multi-byte
 * UTF-8 code points or UTF-16 surrogate pairs.
 */
export function foldIcsLine(logicalLine, maxOctets = MAX_LINE_OCTETS) {
  if (!Number.isInteger(maxOctets) || maxOctets < 8) {
    throw new RangeError("maxOctets must be an integer >= 8.");
  }
  const clean = String(logicalLine ?? "")
    .replace(/\r\n/g, " ")
    .replace(/[\r\n]/g, " ")
    .replace(UNSAFE_CONTROL_RE, "");

  if (Buffer.byteLength(clean, "utf8") <= maxOctets) {
    return clean;
  }

  const lines = [];
  let current = "";
  let currentBytes = 0;

  for (const ch of clean) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (currentBytes + chBytes > maxOctets && current.length > 0) {
      lines.push(current);
      current = ` ${ch}`;
      currentBytes = 1 + chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }

  if (current.length > 0) {
    lines.push(current);
  }
  return lines.join(CRLF);
}

/**
 * Unfold RFC 5545 folded lines (`CRLF` followed by a single SPACE or HTAB).
 */
export function unfoldIcs(icsText) {
  return String(icsText ?? "").replace(/\r\n[ \t]/g, "");
}

/**
 * Format an ISO date (`YYYY-MM-DD`) as RFC 5545 `DATE` (`YYYYMMDD`).
 */
export function toIcsDate(isoDate) {
  const match = ISO_DATE_RE.exec(String(isoDate ?? "").trim());
  if (!match) {
    throw new Error(`Invalid ISO date for RFC 5545 DATE: "${isoDate}"`);
  }
  return `${match[1]}${match[2]}${match[3]}`;
}

/**
 * Add `days` to an ISO `YYYY-MM-DD` date using pure UTC math (DST/timezone-safe).
 */
function addDaysIsoUtc(isoDate, days) {
  const match = ISO_DATE_RE.exec(String(isoDate ?? "").trim());
  if (!match) {
    throw new Error(`Invalid ISO date: "${isoDate}"`);
  }
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days);
  const d = new Date(ms);
  const y = String(d.getUTCFullYear()).padStart(4, "0");
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Format a UTC timestamp (`Date`, epoch ms, ISO string, or already-formatted `YYYYMMDDTHHMMSSZ`)
 * as RFC 5545 `DATE-TIME` in UTC.
 */
export function formatIcsUtcTimestamp(input) {
  if (typeof input === "string" && /^\d{8}T\d{6}Z$/.test(input.trim())) {
    return input.trim();
  }
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid timestamp for DTSTAMP: "${input}"`);
  }
  const y = String(d.getUTCFullYear()).padStart(4, "0");
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  const h = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  const s = String(d.getUTCSeconds()).padStart(2, "0");
  return `${y}${mo}${da}T${h}${mi}${s}Z`;
}

/**
 * Build a deterministic RFC 5545 `UID` scoped to `@luat.app`.
 */
export function buildDeterministicUid(eventId) {
  const slug = String(eventId ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) {
    throw new Error("Event id must produce a non-empty deterministic UID slug.");
  }
  return `${slug}@luat.app`;
}

function buildEventDescription(event) {
  const lines = [];
  if (event.description_en) {
    lines.push(event.description_en);
  }
  if (event.description_vi) {
    lines.push(event.description_vi);
  }
  lines.push("");
  lines.push(`Nominal Statutory Date: ${event.nominal_date}`);
  lines.push(`Effective Due Date: ${event.effective_due_date}`);
  if (event.rollover_applied) {
    const skipped = Array.isArray(event.skipped_days) ? event.skipped_days.join(", ") : "";
    lines.push(
      `Holiday/Weekend Rollover (${event.rollover_direction ?? "forward"}): moved by ${event.rollover_days ?? 0} day(s)${skipped ? ` — skipped: ${skipped}` : ""}`,
    );
  }
  if (Array.isArray(event.legal_basis) && event.legal_basis.length > 0) {
    lines.push(`Legal Basis: ${event.legal_basis.join(", ")}`);
  }
  if (event.rule_code) {
    lines.push(`DOS Compliance Rule Code: ${event.rule_code} (status: ${event.rule_status ?? "human_approved"})`);
  }
  if (Array.isArray(event.source_version_ids) && event.source_version_ids.length > 0) {
    lines.push(`DOS Source Version IDs: ${event.source_version_ids.join(", ")}`);
  }
  if (event.preliminary === true) {
    lines.push(
      "[PRELIMINARY / SƠ BỘ] Discovery alert from DOS Legal Core recent-changes feed — verify effectiveness before relying on this date.",
    );
  }
  lines.push("");
  lines.push(`Disclaimer (EN): ${BILINGUAL_DISCLAIMER.en}`);
  lines.push(`Miễn trừ (VI): ${BILINGUAL_DISCLAIMER.vi}`);
  return lines.join("\n");
}

function buildVtimezoneBlock(tzid) {
  if (tzid !== VIETNAM_TIMEZONE) {
    return [];
  }
  return [
    "BEGIN:VTIMEZONE",
    `TZID:${VIETNAM_TIMEZONE}`,
    `X-LIC-LOCATION:${VIETNAM_TIMEZONE}`,
    "BEGIN:STANDARD",
    "TZOFFSETFROM:+0700",
    "TZOFFSETTO:+0700",
    "TZNAME:ICT",
    "DTSTART:19700101T000000",
    "END:STANDARD",
    "END:VTIMEZONE",
  ];
}

/**
 * Serialize a generated statutory deadline schedule into a standards-compliant
 * RFC 5545 iCalendar (`.ics`) document.
 */
export function serializeScheduleToIcs(schedule, options = {}) {
  const profile = schedule?.profile ?? {};
  const year = profile.year ?? 2026;
  const cadence = profile.filing_cadence ?? "quarterly";
  const timezone = profile.timezone ?? VIETNAM_TIMEZONE;
  const dtstamp = formatIcsUtcTimestamp(
    options.dtstamp ?? schedule?.generated_at_utc ?? `${year}-01-01T00:00:00Z`,
  );
  const calendarName =
    options.calendarName ??
    `Vietnam Statutory Legal, Tax & BHXH Deadlines (${year} · ${cadence})`;
  const enrichment = schedule?.enrichment ?? null;
  const calDescParts = [BILINGUAL_DISCLAIMER.en, BILINGUAL_DISCLAIMER.vi];
  if (enrichment?.enabled) {
    calDescParts.push(`Live Enrichment Status: ${enrichment.status ?? "unknown"}`);
    if (Array.isArray(enrichment.warnings) && enrichment.warnings.length > 0) {
      const preview = enrichment.warnings.slice(0, 5).join(" | ");
      calDescParts.push(`Enrichment Warnings: ${preview}`);
    }
  }
  const calendarDesc = calDescParts.join("\n");
  const defaultAlarmDays = Array.isArray(options.alarmDays) ? options.alarmDays : [7, 1];

  const logicalLines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:-//DOS Legal Core//VN Statutory Deadline Calendar ${PACKAGE_VERSION}//EN`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    `X-WR-TIMEZONE:${escapeIcsText(timezone)}`,
    `X-WR-CALDESC:${escapeIcsText(calendarDesc)}`,
    ...(enrichment?.enabled
      ? [`X-DOS-ENRICHMENT-STATUS:${escapeIcsText(enrichment.status ?? "unknown")}`]
      : []),
    ...buildVtimezoneBlock(timezone),
  ];

  const events = Array.isArray(schedule?.events) ? schedule.events : [];
  for (const event of events) {
    const uid = buildDeterministicUid(event.id);
    const dtstart = toIcsDate(event.effective_due_date);
    const dtend = toIcsDate(addDaysIsoUtc(event.effective_due_date, 1));
    const summaryPrefix = event.preliminary === true ? "[PRELIMINARY] " : "";
    const summary = `${summaryPrefix}${event.title_vi ? `${event.title_en} / ${event.title_vi}` : event.title_en}`;
    const description = buildEventDescription(event);
    const categories = Array.isArray(event.categories) && event.categories.length > 0
      ? event.categories.map((c) => escapeIcsText(c)).join(",")
      : escapeIcsText(event.category ?? "compliance");
    const safeUrl = event.official_url ? sanitizeOfficialLegalUrl(event.official_url) : null;

    logicalLines.push("BEGIN:VEVENT");
    logicalLines.push(`UID:${uid}`);
    logicalLines.push(`DTSTAMP:${dtstamp}`);
    logicalLines.push(`DTSTART;VALUE=DATE:${dtstart}`);
    logicalLines.push(`DTEND;VALUE=DATE:${dtend}`);
    logicalLines.push(`SUMMARY:${escapeIcsText(summary)}`);
    logicalLines.push(`DESCRIPTION:${escapeIcsText(description)}`);
    logicalLines.push(`CATEGORIES:${categories}`);
    logicalLines.push("TRANSP:TRANSPARENT");
    logicalLines.push(`STATUS:${event.preliminary === true ? "TENTATIVE" : "CONFIRMED"}`);
    if (safeUrl) {
      logicalLines.push(`URL:${safeUrl}`);
    }
    logicalLines.push(`X-DOS-NOMINAL-DATE:${escapeIcsText(event.nominal_date)}`);
    logicalLines.push(`X-DOS-EFFECTIVE-DUE-DATE:${escapeIcsText(event.effective_due_date)}`);
    logicalLines.push(`X-DOS-ROLLOVER-APPLIED:${event.rollover_applied ? "TRUE" : "FALSE"}`);
    if (Array.isArray(event.legal_basis) && event.legal_basis.length > 0) {
      logicalLines.push(`X-DOS-LEGAL-BASIS:${escapeIcsText(event.legal_basis.join(","))}`);
    }

    const alarmDays = Array.isArray(event.alarm_days) ? event.alarm_days : defaultAlarmDays;
    for (const daysBefore of alarmDays) {
      const n = Number(daysBefore);
      if (!Number.isInteger(n) || n < 0 || n > 90) continue;
      const trigger = n === 0 ? "PT0S" : `-P${n}D`;
      logicalLines.push("BEGIN:VALARM");
      logicalLines.push("ACTION:DISPLAY");
      logicalLines.push(`TRIGGER:${trigger}`);
      logicalLines.push(
        `DESCRIPTION:${escapeIcsText(`Reminder (${n}d before): ${event.title_en} — due ${event.effective_due_date}`)}`,
      );
      logicalLines.push("END:VALARM");
    }

    logicalLines.push("END:VEVENT");
  }

  logicalLines.push("END:VCALENDAR");

  return `${logicalLines.map((line) => foldIcsLine(line, MAX_LINE_OCTETS)).join(CRLF)}${CRLF}`;
}
