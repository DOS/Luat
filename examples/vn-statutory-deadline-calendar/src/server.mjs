/**
 * Zero-dependency Node.js >= 20 HTTP `.ics` subscription & reminder preview server
 * for `examples/vn-statutory-deadline-calendar`.
 *
 * Routes:
 * - `GET /healthz` — service liveness & configuration metadata
 * - `GET /calendar.ics` — RFC 5545 iCalendar feed (`Content-Type: text/calendar; charset=utf-8`)
 * - `GET /calendar.json` — deterministic or live-enriched JSON schedule
 * - `GET /calendar.md` — Markdown schedule table with bilingual disclaimers
 * - `POST /v1/reminders/preview` — bounded-body cross-year upcoming-deadline digest preview
 *
 * Security & Resilience controls:
 * - Strict HTTP `Host` header allowlist guard (`403 FORBIDDEN_HOST`, anti-DNS-rebinding)
 * - Pre-HTTP `dos_sk_` API key leak guard across URL, headers, and body
 * - Pre-HTTP rejection of client-supplied server-bound organization fields
 * - Strict `Content-Length` pre-check + streaming body byte cap (`413 PAYLOAD_TOO_LARGE`)
 * - Bounded TTL cache + in-flight request deduplication for live DOS Legal Core enrichment
 * - Hardened HTTP response headers & deep secret redaction on all errors
 *
 * Bind to `127.0.0.1` by default and place behind an authenticated internal TLS gateway.
 *
 * @license Apache-2.0
 */

import http from "node:http";
import {
  CalendarValidationError,
  buildUpcomingDigest,
  formatScheduleMarkdown,
  generateEnrichedStatutorySchedule,
  generateScheduleForReminderWindow,
  getTodayVietnamIsoDate,
  normalizeEnterpriseProfile,
} from "./calendar-engine.mjs";
import { serializeScheduleToIcs } from "./ics.mjs";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_API_BASE_URL,
  MAX_HTTP_BODY_BYTES,
  PACKAGE_VERSION,
  VIETNAM_TIMEZONE,
  buildSecurityHeaders,
  containsDosApiKey,
  containsServerBoundTenantField,
  redactSecrets,
  validateHostHeader,
} from "./security.mjs";

const POSITIVE_INT_RE = /^\d+$/;
const MAX_CUSTOM_HOLIDAYS = 30;
const DEFAULT_CACHE_TTL_MS = 300_000; // 5 minutes
const MAX_CACHE_ENTRIES = 64;

function closeExcessStreamAfterResponse(req, res) {
  req.on("error", () => {});
  res.once("finish", () => {
    if (!req.destroyed) {
      req.destroy();
    }
  });
}

async function readBoundedRawBody(req, maxBytes = MAX_HTTP_BODY_BYTES) {
  const rawContentLength = req.headers["content-length"];
  if (typeof rawContentLength === "string" && POSITIVE_INT_RE.test(rawContentLength.trim())) {
    const declared = Number(rawContentLength.trim());
    if (declared > maxBytes) {
      return {
        ok: false,
        status: 413,
        closeConnection: true,
        error: {
          code: "PAYLOAD_TOO_LARGE",
          message: `Request body exceeds ${maxBytes} bytes.`,
        },
      };
    }
  }

  const chunks = [];
  let total = 0;
  let oversized = false;
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        oversized = true;
        break;
      }
      chunks.push(buf);
    }
  } catch {
    return {
      ok: false,
      status: 400,
      closeConnection: false,
      error: { code: "BODY_STREAM_ERROR", message: "Failed to read request body stream." },
    };
  }

  if (oversized) {
    return {
      ok: false,
      status: 413,
      closeConnection: true,
      error: {
        code: "PAYLOAD_TOO_LARGE",
        message: `Request body exceeds ${maxBytes} bytes.`,
      },
    };
  }

  return { ok: true, status: 200, buffer: Buffer.concat(chunks) };
}

function parseBoolParam(raw, fallback) {
  if (raw === null || raw === undefined || raw === "") return fallback;
  const lower = String(raw).trim().toLowerCase();
  if (lower === "true" || lower === "1" || lower === "yes") return true;
  if (lower === "false" || lower === "0" || lower === "no") return false;
  throw new CalendarValidationError(`Invalid boolean query parameter value "${raw}".`);
}

function buildProfileFromQuery(searchParams, defaults = {}) {
  const holidays = searchParams.getAll("holiday").filter((v) => v.trim().length > 0);
  if (holidays.length > MAX_CUSTOM_HOLIDAYS) {
    throw new CalendarValidationError(
      `At most ${MAX_CUSTOM_HOLIDAYS} custom holiday query parameters are allowed.`,
    );
  }

  const yearRaw = searchParams.get("year");
  const fyeRaw = searchParams.get("fye_month") ?? searchParams.get("fiscal_year_end_month");
  const baseDefaults = { ...defaults };
  // Never force a corporate tax_method default onto a query-selected entity_type (e.g. ?entity_type=hkd)
  if (searchParams.get("entity_type") !== null && searchParams.get("tax_method") === null) {
    delete baseDefaults.tax_method;
  }

  return {
    ...baseDefaults,
    ...(yearRaw !== null ? { year: Number(yearRaw) } : {}),
    ...(searchParams.get("cadence") !== null
      ? { filing_cadence: searchParams.get("cadence") }
      : {}),
    ...(searchParams.get("filing_cadence") !== null
      ? { filing_cadence: searchParams.get("filing_cadence") }
      : {}),
    ...(searchParams.get("entity_type") !== null
      ? { entity_type: searchParams.get("entity_type") }
      : {}),
    ...(searchParams.get("tax_method") !== null
      ? { tax_method: searchParams.get("tax_method") }
      : {}),
    ...(fyeRaw !== null ? { fiscal_year_end_month: Number(fyeRaw) } : {}),
    include_bhxh: parseBoolParam(searchParams.get("bhxh"), defaults.include_bhxh !== false),
    include_transitions: parseBoolParam(
      searchParams.get("transitions"),
      defaults.include_transitions !== false,
    ),
    include_annual: parseBoolParam(searchParams.get("annual"), defaults.include_annual !== false),
    ...(holidays.length > 0 ? { custom_holidays: holidays } : {}),
  };
}

/**
 * Bounded TTL + in-flight deduplication cache for live-enriched schedules.
 */
export function createScheduleCache({
  ttlMs = DEFAULT_CACHE_TTL_MS,
  degradedTtlMs = 30_000,
  maxEntries = MAX_CACHE_ENTRIES,
} = {}) {
  const entries = new Map();
  const inFlight = new Map();

  return {
    async getOrCompute(key, nowMsVal, computeFn) {
      const existing = entries.get(key);
      if (existing && nowMsVal < existing.expiresAt) {
        return existing.value;
      }
      if (existing) {
        entries.delete(key);
      }
      if (inFlight.has(key)) {
        return inFlight.get(key);
      }
      const promise = Promise.resolve()
        .then(computeFn)
        .then((value) => {
          inFlight.delete(key);
          const enrichStatus = value?.enrichment?.status;
          const isHealthy = !value?.enrichment?.enabled || enrichStatus === "ok";
          const effectiveTtl = isHealthy ? ttlMs : Math.min(ttlMs, degradedTtlMs);
          if (effectiveTtl > 0) {
            if (entries.size >= maxEntries) {
              const oldestKey = entries.keys().next().value;
              if (oldestKey !== undefined) entries.delete(oldestKey);
            }
            entries.set(key, { value, expiresAt: nowMsVal + effectiveTtl });
          }
          return value;
        })
        .catch((err) => {
          inFlight.delete(key);
          throw err;
        });
      inFlight.set(key, promise);
      return promise;
    },
    size() {
      return entries.size;
    },
  };
}

/**
 * Dispatch an HTTP request against the statutory deadline calendar subscription server.
 */
export async function handleCalendarHttpRequest(req, res, serverConfig = {}) {
  const {
    offline = true,
    apiKey = "",
    baseUrl = DEFAULT_API_BASE_URL,
    allowLoopbackHttp = false,
    defaultProfile = {},
    allowedHosts = ["127.0.0.1", "localhost", "::1"],
    maxBodyBytes = MAX_HTTP_BODY_BYTES,
    fetchImpl = globalThis.fetch,
    dtstamp = undefined,
    nowMs = () => Date.now(),
    enrichmentDeadlineMs = undefined,
    enrichPeriods = null,
    scheduleCache = null,
  } = serverConfig;

  const secretsToRedact = [apiKey].filter(Boolean);
  const currentNowMs = () => (typeof nowMs === "function" ? nowMs() : Number(nowMs));

  const sendJson = (status, body, extraHeaders = {}) => {
    if (res.writableEnded) return;
    const safeBody = redactSecrets(body, secretsToRedact);
    res.writeHead(status, {
      ...buildSecurityHeaders({ noStore: true, contentType: "application/json; charset=utf-8" }),
      ...extraHeaders,
    });
    res.end(JSON.stringify(safeBody));
  };

  // 1. Strict Host header allowlist guard (anti-DNS-rebinding)
  const rawHost = Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host;
  const hostCheck = validateHostHeader(rawHost, { allowedHosts });
  if (!hostCheck.ok) {
    sendJson(403, {
      ok: false,
      error: { code: "FORBIDDEN_HOST", message: hostCheck.reason },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return;
  }

  // 2. Pre-HTTP dos_sk_ leak guard on inbound URL & headers
  if (containsDosApiKey(req.url) || containsDosApiKey(req.headers)) {
    sendJson(400, {
      ok: false,
      error: {
        code: "CLIENT_API_KEY_FORBIDDEN",
        message:
          "Client requests must never carry a dos_sk_ API key in headers or URL; DOS_API_KEY stays strictly server-side.",
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
  } catch {
    sendJson(400, {
      ok: false,
      error: { code: "INVALID_REQUEST_URL", message: "Malformed request URL." },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return;
  }

  // 3. Reject client-supplied server-bound organization fields in query params
  if (containsServerBoundTenantField(parsedUrl.searchParams)) {
    sendJson(400, {
      ok: false,
      error: {
        code: "FORBIDDEN_SERVER_BOUND_FIELD",
        message:
          "Client requests must never pass server-bound organization identifiers; tenant scope is derived from DOS_API_KEY.",
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    });
    return;
  }

  const method = (req.method ?? "GET").toUpperCase();
  const pathname = parsedUrl.pathname;

  // Route: GET /healthz
  if (pathname === "/healthz") {
    if (method !== "GET" && method !== "HEAD") {
      sendJson(
        405,
        { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Only GET/HEAD supported." } },
        { Allow: "GET, HEAD" },
      );
      return;
    }
    const payload = {
      ok: true,
      service: "vn-statutory-deadline-calendar",
      version: PACKAGE_VERSION,
      offline: Boolean(offline),
      timezone: VIETNAM_TIMEZONE,
      endpoints: ["/healthz", "/calendar.ics", "/calendar.json", "/calendar.md", "/v1/reminders/preview"],
    };
    res.writeHead(
      200,
      buildSecurityHeaders({ noStore: true, contentType: "application/json; charset=utf-8" }),
    );
    res.end(method === "HEAD" ? undefined : JSON.stringify(payload));
    return;
  }

  // Routes: GET /calendar.ics, /calendar.json, /calendar.md
  if (pathname === "/calendar.ics" || pathname === "/calendar.json" || pathname === "/calendar.md") {
    if (method !== "GET" && method !== "HEAD") {
      sendJson(
        405,
        {
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only GET/HEAD supported." },
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        { Allow: "GET, HEAD" },
      );
      return;
    }

    let profile;
    try {
      profile = buildProfileFromQuery(parsedUrl.searchParams, defaultProfile);
      normalizeEnterpriseProfile(profile, { nowMs: currentNowMs() });
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_QUERY_PARAM",
          message: err instanceof Error ? err.message : String(err),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    const computeSchedule = () =>
      generateEnrichedStatutorySchedule(profile, {
        offline: Boolean(offline),
        apiKey,
        baseUrl,
        allowLoopbackHttp,
        enrichPeriods,
        fetchImpl,
        nowMs: currentNowMs,
        ...(enrichmentDeadlineMs !== undefined ? { enrichmentDeadlineMs } : {}),
      });

    let schedule;
    try {
      if (!offline && scheduleCache) {
        const cacheKey = JSON.stringify({
          profile: normalizeEnterpriseProfile(profile, { nowMs: currentNowMs() }),
          enrichPeriods: enrichPeriods ?? null,
        });
        schedule = await scheduleCache.getOrCompute(cacheKey, currentNowMs(), computeSchedule);
      } else {
        schedule = await computeSchedule();
      }
    } catch (err) {
      const isValidationErr =
        err instanceof CalendarValidationError ||
        err instanceof RangeError ||
        /Invalid|Unsupported|Non-existent|must be/i.test(String(err?.message));
      sendJson(isValidationErr ? 400 : 500, {
        ok: false,
        error: {
          code: isValidationErr ? "INVALID_PROFILE" : "CALENDAR_GENERATION_FAILED",
          message: redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    if (pathname === "/calendar.ics") {
      const icsBody = serializeScheduleToIcs(schedule, { dtstamp });
      const filename = `vn-statutory-deadlines-${schedule.profile.year}-${schedule.profile.filing_cadence}.ics`;
      res.writeHead(200, {
        ...buildSecurityHeaders({
          noStore: false,
          cacheControl: "no-cache",
          contentType: "text/calendar; charset=utf-8",
        }),
        "Content-Disposition": `inline; filename="${filename}"`,
      });
      res.end(method === "HEAD" ? undefined : icsBody);
      return;
    }

    if (pathname === "/calendar.md") {
      const mdBody = formatScheduleMarkdown(schedule);
      res.writeHead(
        200,
        buildSecurityHeaders({ noStore: true, contentType: "text/markdown; charset=utf-8" }),
      );
      res.end(method === "HEAD" ? undefined : mdBody);
      return;
    }

    if (method === "HEAD") {
      res.writeHead(
        200,
        buildSecurityHeaders({ noStore: true, contentType: "application/json; charset=utf-8" }),
      );
      res.end();
      return;
    }
    sendJson(200, { ok: true, ...schedule });
    return;
  }

  // Route: POST /v1/reminders/preview (bounded body, cross-year window, zero outbound webhook calls)
  if (pathname === "/v1/reminders/preview") {
    if (method !== "POST") {
      sendJson(
        405,
        {
          ok: false,
          error: { code: "METHOD_NOT_ALLOWED", message: "Only POST is supported." },
          disclaimer: BILINGUAL_DISCLAIMER,
        },
        { Allow: "POST" },
      );
      return;
    }

    const rawRes = await readBoundedRawBody(req, maxBodyBytes);
    if (!rawRes.ok) {
      if (rawRes.closeConnection) closeExcessStreamAfterResponse(req, res);
      sendJson(
        rawRes.status,
        { ok: false, error: rawRes.error, disclaimer: BILINGUAL_DISCLAIMER },
        rawRes.closeConnection ? { Connection: "close" } : {},
      );
      return;
    }

    if (containsDosApiKey(rawRes.buffer)) {
      sendJson(400, {
        ok: false,
        error: {
          code: "CLIENT_API_KEY_FORBIDDEN",
          message: "Request body must never contain a dos_sk_ API key.",
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    let body;
    try {
      const text = rawRes.buffer.toString("utf8").trim();
      body = text ? JSON.parse(text) : {};
    } catch {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_JSON", message: "Request body is not valid JSON." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      sendJson(400, {
        ok: false,
        error: { code: "INVALID_BODY", message: "Request body must be a JSON object." },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    if (containsServerBoundTenantField(body)) {
      sendJson(400, {
        ok: false,
        error: {
          code: "FORBIDDEN_SERVER_BOUND_FIELD",
          message: "Client request body must never pass server-bound organization identifiers.",
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    try {
      const nowVal = currentNowMs();
      const fromDate = body.from_date ?? getTodayVietnamIsoDate(nowVal);
      const windowDays = body.window_days ?? 14;
      const reqProfile = body.profile ?? body;
      const mergedProfile = { ...defaultProfile, ...reqProfile };
      if (reqProfile.entity_type !== undefined && reqProfile.tax_method === undefined) {
        delete mergedProfile.tax_method;
      }

      const schedule = await generateScheduleForReminderWindow(mergedProfile, {
        fromDate,
        windowDays,
        offline: Boolean(offline),
        apiKey,
        baseUrl,
        allowLoopbackHttp,
        enrichPeriods,
        enrichmentDeadlineMs,
        scheduleCache,
        fetchImpl,
        nowMs: nowVal,
      });
      const digest = buildUpcomingDigest(schedule, {
        fromDate,
        windowDays,
        format: body.format ?? "generic",
        nowMs: nowVal,
      });
      sendJson(200, { ok: true, digest });
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: {
          code: "INVALID_PREVIEW_REQUEST",
          message: redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact),
        },
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    }
    return;
  }

  sendJson(404, {
    ok: false,
    error: { code: "NOT_FOUND", message: "Route not found." },
    disclaimer: BILINGUAL_DISCLAIMER,
  });
}

/**
 * Create a hardened zero-dependency Node `http.Server` serving `.ics`, JSON, and Markdown
 * Vietnam statutory deadline feeds (with built-in TTL + in-flight cache in live mode).
 */
export function createCalendarHttpServer(serverConfig = {}) {
  const secretsToRedact = [serverConfig?.apiKey].filter(Boolean);
  const scheduleCache =
    serverConfig.scheduleCache ??
    createScheduleCache({
      ttlMs: serverConfig.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS,
    });

  const mergedConfig = { ...serverConfig, scheduleCache };

  return http.createServer((req, res) => {
    void handleCalendarHttpRequest(req, res, mergedConfig).catch((err) => {
      if (!res.headersSent) {
        res.writeHead(
          500,
          buildSecurityHeaders({ noStore: true, contentType: "application/json; charset=utf-8" }),
        );
        res.end(
          JSON.stringify(
            redactSecrets(
              {
                ok: false,
                error: {
                  code: "INTERNAL_SERVER_ERROR",
                  message: err instanceof Error ? err.message : String(err),
                },
                disclaimer: BILINGUAL_DISCLAIMER,
              },
              secretsToRedact,
            ),
          ),
        );
      } else {
        req.destroy();
      }
    });
  });
}
