import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  DeliveryReplayCache,
  VBHN_SEPARATION_NOTICE,
  assertNonPlaceholderCredential,
  assertStrongSecret,
  fetchJsonStrict,
  formatVietnamIsoDate,
  redactSecrets,
  sanitizeAllowedReferenceUrl,
  validateJiraBaseUrl,
  validateLinearApiUrl,
} from "../src/security.mjs";
import {
  signDosLegalWebhook,
  validateWebhookEvent,
  verifyDosLegalWebhook,
} from "../src/webhook.mjs";
import {
  buildJiraAdfDescription,
  extractSyncHashFromAdf,
  upsertJiraIssue,
} from "../src/jira-client.mjs";
import {
  CREATE_ISSUE_MUTATION,
  FIND_ISSUE_BY_EXTERNAL_MARKER_QUERY,
  UPDATE_ISSUE_MUTATION,
  buildLinearDescription,
  extractSyncHashFromMarkdown,
  upsertLinearIssue,
} from "../src/linear-client.mjs";
import {
  computeSyncHash,
  normalizeWebhookEventToTicket,
  syncEventsBatch,
  syncWebhookEvent,
} from "../src/sync.mjs";
import { createWebhookServer } from "../src/server.mjs";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const STARTER_DIR = resolve(TEST_DIR, "..");
const EVENTS_PATH = resolve(STARTER_DIR, "events.example.json");
const SAMPLE_EVENTS = JSON.parse(readFileSync(EVENTS_PATH, "utf8"));
const STRONG_SECRET = "whsec_live_k9m2p7q4r8t1v5w3x6z0b2n4c8d1f7g9";

async function startServer(server) {
  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const addr = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

async function closeServer(server) {
  await new Promise((resolveClose) => server.close(() => resolveClose()));
}

function readHttpJsonBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolveBody(raw ? JSON.parse(raw) : {});
      } catch (err) {
        rejectBody(err);
      }
    });
    req.on("error", rejectBody);
  });
}

describe("security: secrets, deep redaction, HTTPS allowlists, and SSRF guards", () => {
  it("rejects weak, low-entropy, and .env.example placeholder secrets", () => {
    assert.throws(() => assertStrongSecret("short_123"));
    assert.throws(() => assertStrongSecret("aaaaaaaaaaaaaaaaaaaa"));
    assert.throws(() => assertStrongSecret("abababababababababab"));
    assert.throws(() => assertStrongSecret("whsec_aaaaaaaaaaaaaaaa"));
    assert.throws(() => assertStrongSecret("whsec_replace_me_with_32_byte_random_secret"));
    assert.throws(() => assertStrongSecret("<DOS_LEGAL_WEBHOOK_SECRET>"));
    assert.throws(() => assertStrongSecret("my_changeme_secret_123456"));
    assert.throws(() => assertStrongSecret("secret_with_\n_newline_9999"));
    assert.equal(assertStrongSecret(STRONG_SECRET), STRONG_SECRET);

    // Every secret/token line in .env.example must be rejected
    const envRaw = readFileSync(resolve(STARTER_DIR, ".env.example"), "utf8");
    const secretLines = envRaw
      .split(/\r?\n/)
      .filter((line) => /^(?:DOS_LEGAL_WEBHOOK_SECRET|JIRA_API_TOKEN|LINEAR_API_KEY)=/.test(line));
    assert.equal(secretLines.length, 3);
    for (const line of secretLines) {
      const value = line.slice(line.indexOf("=") + 1).trim();
      assert.throws(() => assertNonPlaceholderCredential(value), `Expected .env.example value rejected: ${line}`);
    }
  });

  it("performs deep secret redaction across strings, serialized JSON, Errors, and nested/circular objects", () => {
    const jiraToken = "ATATT3xFfGF0_mock_jira_secret_value_998877";
    const linearKey = "lin_api_9k8j7h6g5f4d3s2a1q0w9e8r";
    const basicB64 = Buffer.from(`bot@acme.vn:${jiraToken}`).toString("base64");
    const sig = `v1=${"a".repeat(64)}`;

    const rawLog = [
      `Authorization: Basic ${basicB64}`,
      `Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig`,
      `DOS_LEGAL_WEBHOOK_SECRET=${STRONG_SECRET}`,
      `JIRA_API_TOKEN=${jiraToken}`,
      `LINEAR_API_KEY=${linearKey}`,
      `X-DOS-Legal-Signature=${sig}`,
      JSON.stringify({
        authorization: `Basic ${basicB64}`,
        jira_api_token: jiraToken,
        linear_api_key: linearKey,
        nested_json: JSON.stringify({ secret: "raw_nested_secret_val_99", apiKey: "k_secret_887766" }),
      }),
    ].join(" ");

    const redactedStr = redactSecrets(rawLog, [STRONG_SECRET, jiraToken, linearKey, basicB64]);
    for (const sensitive of [
      STRONG_SECRET,
      jiraToken,
      linearKey,
      basicB64,
      "eyJhbGciOiJIUzI1NiJ9",
      "raw_nested_secret_val_99",
      "k_secret_887766",
      "a".repeat(64),
    ]) {
      assert.ok(!redactedStr.includes(sensitive), `Secret leaked in string redaction: ${sensitive}`);
    }

    const circular = {
      ok: true,
      Authorization: `Basic ${basicB64}`,
      nested: { JIRA_API_TOKEN: jiraToken, LINEAR_API_KEY: linearKey },
      err: new Error(`Failed with {"api_token":"${jiraToken}","secret":"top_secret_12345"}`),
    };
    circular.self = circular;

    const redactedObj = redactSecrets(circular, [jiraToken, linearKey, basicB64]);
    assert.equal(redactedObj.Authorization, "[REDACTED]");
    assert.equal(redactedObj.nested.JIRA_API_TOKEN, "[REDACTED]");
    assert.equal(redactedObj.nested.LINEAR_API_KEY, "[REDACTED]");
    assert.equal(redactedObj.self, "[Circular]");
    assert.ok(!redactedObj.err.message.includes(jiraToken));
    assert.ok(!redactedObj.err.message.includes("top_secret_12345"));

    // P1-1 regression: base64 `whsec_...+.../...=` and colon-delimited `ATATT3x...:...` must never leak suffixes
    const b64WebhookSecret = "whsec_a1B2c3D4+e5F6g7H8/i9J0k1L2=";
    const colonJiraToken = "ATATT3xFfGF0abc123:DEADBEEF1234";
    const base64Out = redactSecrets(`err ${b64WebhookSecret} and ${colonJiraToken} end`, [
      b64WebhookSecret,
      colonJiraToken,
    ]);
    assert.ok(!base64Out.includes("e5F6g7H8"));
    assert.ok(!base64Out.includes("i9J0k1L2="));
    assert.ok(!base64Out.includes("DEADBEEF1234"));
    // Also fully redacted even without passing extraSecrets
    const unlistedOut = redactSecrets(`err ${b64WebhookSecret} and ${colonJiraToken} end`);
    assert.ok(!unlistedOut.includes("e5F6g7H8"));
    assert.ok(!unlistedOut.includes("DEADBEEF1234"));

    // P2-1 regression: escaped JSON preserves sibling non-secret fields, redacts cookie & multi-token Authorization
    const escapedJsonOut = redactSecrets(
      JSON.stringify({ nested: JSON.stringify({ secret: "s1_top_secret", safe_field: "keep_me" }) }),
    );
    assert.ok(!escapedJsonOut.includes("s1_top_secret"));
    assert.ok(escapedJsonOut.includes("keep_me"));
    const cookieAndAuth = redactSecrets(
      '{"cookie":"session=abc123secret"} Authorization: CustomScheme super_secret_999 JIRA_API_TOKEN=tok123, status=500',
    );
    assert.ok(!cookieAndAuth.includes("abc123secret"));
    assert.ok(!cookieAndAuth.includes("super_secret_999"));
    assert.ok(!cookieAndAuth.includes("tok123"));
    assert.ok(cookieAndAuth.includes("status=500"));
  });

  it("enforces strict HTTPS allowlists for Jira Cloud, Linear GraphQL, and official VN legal URLs", () => {
    assert.equal(
      validateJiraBaseUrl("https://acme-legal.atlassian.net/rest/api/3/"),
      "https://acme-legal.atlassian.net/rest/api/3",
    );
    assert.throws(() => validateJiraBaseUrl("http://acme-legal.atlassian.net/rest/api/3/"));
    assert.throws(() => validateJiraBaseUrl("https://evil.sub.atlassian.net/rest/api/3/"));
    assert.throws(() => validateJiraBaseUrl("https://atlassian.net/rest/api/3/"));
    assert.throws(() => validateJiraBaseUrl("https://user:pass@acme.atlassian.net/rest/api/3/"));
    assert.throws(() => validateJiraBaseUrl("https://acme.atlassian.net:8443/rest/api/3/"));
    assert.throws(() => validateJiraBaseUrl("https://acme.atlassian.net/rest/api/2/"));
    assert.throws(() => validateJiraBaseUrl("https://169.254.169.254/rest/api/3/"));
    assert.throws(() => validateJiraBaseUrl("http://127.0.0.1:8080/rest/api/3/"));
    assert.equal(
      validateJiraBaseUrl("http://127.0.0.1:8080/rest/api/3/", { allowLoopback: true }),
      "http://127.0.0.1:8080/rest/api/3",
    );

    assert.equal(validateLinearApiUrl("https://api.linear.app/graphql"), "https://api.linear.app/graphql");
    assert.throws(() => validateLinearApiUrl("http://api.linear.app/graphql"));
    assert.throws(() => validateLinearApiUrl("https://evil.linear.app/graphql"));
    assert.throws(() => validateLinearApiUrl("https://api.linear.app/graphql?debug=1"));
    assert.throws(() => validateLinearApiUrl("https://[::1]/graphql"));
    assert.equal(
      validateLinearApiUrl("http://127.0.0.1:9999/graphql", { allowLoopback: true }),
      "http://127.0.0.1:9999/graphql",
    );

    assert.equal(
      sanitizeAllowedReferenceUrl("https://luat.app/uri/vn/nd/2025/168-nd-cp"),
      "https://luat.app/uri/vn/nd/2025/168-nd-cp",
    );
    assert.equal(
      sanitizeAllowedReferenceUrl("https://dichvucong.gov.vn/p/home"),
      "https://dichvucong.gov.vn/p/home",
    );
    assert.equal(
      sanitizeAllowedReferenceUrl("https://anle.toaan.gov.vn/webcenter/portal/anle/home"),
      "https://anle.toaan.gov.vn/webcenter/portal/anle/home",
    );
    assert.equal(sanitizeAllowedReferenceUrl("http://luat.app/uri/vn/nd/2025/168-nd-cp"), null);
    assert.equal(sanitizeAllowedReferenceUrl("https://evil.example.com/phish"), null);
    assert.equal(sanitizeAllowedReferenceUrl("javascript:alert(1)"), null);
  });

  it("blocks HTTP redirects fail-closed (`redirect: manual`), enforces response size caps, and handles timeouts", async () => {
    const server = http.createServer((req, res) => {
      if (req.url === "/redirect") {
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
        res.end();
        return;
      }
      if (req.url === "/oversized") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: "x".repeat(4096) }));
        return;
      }
      if (req.url === "/slow") {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end("{}");
          }
        }, 300);
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"ok":true}');
    });

    const baseUrl = await startServer(server);
    try {
      await assert.rejects(
        () => fetchJsonStrict(`${baseUrl}/redirect`, { secretsToRedact: [STRONG_SECRET] }),
        (err) => err.code === "UPSTREAM_REDIRECT_BLOCKED",
      );

      await assert.rejects(
        () => fetchJsonStrict(`${baseUrl}/oversized`, { maxResponseBytes: 512 }),
        (err) => err.code === "UPSTREAM_RESPONSE_TOO_LARGE",
      );

      await assert.rejects(
        () => fetchJsonStrict(`${baseUrl}/slow`, { timeoutMs: 50 }),
        (err) => err.code === "UPSTREAM_TIMEOUT",
      );
    } finally {
      await closeServer(server);
    }
  });
});

describe("webhook: constant-time HMAC, golden UTF-8 vector, ±300s replay, and non-evicting in_flight cache", () => {
  it("matches the golden DOS/Luat Vietnamese UTF-8 HMAC-SHA256 vector", () => {
    const secret = "whsec_conformance_golden_secret_2026_utf8";
    const ts = 1765350000;
    const rawBody =
      '{"event_type":"legal.obligation.impacted","delivery_id":"01950000-0000-7000-8000-000000000999","occurred_at":"2026-12-10T02:00:00Z","doc_uri":"vn/nd/2020/123-nd-cp","domains":["tax","e-invoices"],"effective_from":"2026-07-01","affected_entity_profiles":["sme"],"gold_verified":true,"note":"Hóa đơn điện tử khởi tạo từ máy tính tiền"}';
    const expected = "v1=5ad87d977afc5a96d8849df736c028d670da227de603cf0983f4b4bbcb26011f";
    assert.equal(signDosLegalWebhook(secret, ts, rawBody), expected);
  });

  it("enforces ±300s replay window, single-valued headers, delivery_id match, and constant-time signature", () => {
    const event = SAMPLE_EVENTS[0];
    const rawBody = JSON.stringify(event);
    const nowMs = Date.parse("2026-07-01T12:00:00Z");
    const nowSec = Math.floor(nowMs / 1000);

    const makeHeaders = (ts, override = {}) => ({
      "X-DOS-Legal-Timestamp": String(ts),
      "X-DOS-Legal-Delivery-Id": event.delivery_id,
      "X-DOS-Legal-Signature": signDosLegalWebhook(STRONG_SECRET, ts, rawBody),
      ...override,
    });

    // Exact boundary ±300s passes
    assert.equal(
      verifyDosLegalWebhook({ secret: STRONG_SECRET, rawBody, headers: makeHeaders(nowSec - 300), nowMs }).ok,
      true,
    );
    assert.equal(
      verifyDosLegalWebhook({ secret: STRONG_SECRET, rawBody, headers: makeHeaders(nowSec + 300), nowMs }).ok,
      true,
    );

    // Outside ±300s fails with 401
    const expired = verifyDosLegalWebhook({
      secret: STRONG_SECRET,
      rawBody,
      headers: makeHeaders(nowSec - 301),
      nowMs,
    });
    assert.equal(expired.ok, false);
    assert.equal(expired.status, 401);
    assert.equal(expired.code, "WEBHOOK_REPLAY_EXPIRED");

    const future = verifyDosLegalWebhook({
      secret: STRONG_SECRET,
      rawBody,
      headers: makeHeaders(nowSec + 301),
      nowMs,
    });
    assert.equal(future.ok, false);
    assert.equal(future.status, 401);

    // Tampered signature fails with 401
    const badSig = verifyDosLegalWebhook({
      secret: STRONG_SECRET,
      rawBody,
      headers: makeHeaders(nowSec, { "X-DOS-Legal-Signature": `v1=${"0".repeat(64)}` }),
      nowMs,
    });
    assert.equal(badSig.ok, false);
    assert.equal(badSig.status, 401);
    assert.equal(badSig.code, "WEBHOOK_SIGNATURE_INVALID");

    // Duplicate header fails with 400 (both merged and rawHeaders)
    const dupHeader = verifyDosLegalWebhook({
      secret: STRONG_SECRET,
      rawBody,
      headers: makeHeaders(nowSec),
      rawHeaders: [
        "X-DOS-Legal-Timestamp",
        String(nowSec),
        "X-DOS-Legal-Timestamp",
        String(nowSec),
        "X-DOS-Legal-Delivery-Id",
        event.delivery_id,
        "X-DOS-Legal-Signature",
        signDosLegalWebhook(STRONG_SECRET, nowSec, rawBody),
      ],
      nowMs,
    });
    assert.equal(dupHeader.ok, false);
    assert.equal(dupHeader.status, 400);
    assert.equal(dupHeader.code, "WEBHOOK_DUPLICATE_HEADER");

    // Header/body delivery_id mismatch fails with 400
    const otherUuid = "01950000-0000-7000-8000-000000009999";
    const mismatch = verifyDosLegalWebhook({
      secret: STRONG_SECRET,
      rawBody,
      headers: makeHeaders(nowSec, { "X-DOS-Legal-Delivery-Id": otherUuid }),
      nowMs,
    });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.status, 400);
    assert.equal(mismatch.code, "WEBHOOK_DELIVERY_ID_MISMATCH");
  });

  it("NEVER evicts in_flight entries when full (returns 503), evicts oldest done only, and releases on failure", () => {
    const cache = new DeliveryReplayCache({ maxEntries: 2, ttlMs: 60_000 });
    const nowMs = Date.parse("2026-07-01T12:00:00Z");

    const id1 = "01950000-0000-7000-8000-000000000001";
    const id2 = "01950000-0000-7000-8000-000000000002";
    const id3 = "01950000-0000-7000-8000-000000000003";

    assert.equal(cache.tryAcquireInFlight(id1, nowMs).acquired, true);
    assert.equal(cache.tryAcquireInFlight(id2, nowMs).acquired, true);

    // Cache is now full of in_flight entries: id3 must fail with capacity_full without evicting id1/id2
    const fullAttempt = cache.tryAcquireInFlight(id3, nowMs);
    assert.deepEqual(fullAttempt, { acquired: false, reason: "capacity_full", token: null });
    assert.equal(cache.getState(id1, nowMs), "in_flight");
    assert.equal(cache.getState(id2, nowMs), "in_flight");
    assert.equal(cache.getState(id3, nowMs), null);

    // Duplicate of active in_flight entry returns in_flight
    assert.deepEqual(cache.tryAcquireInFlight(id1, nowMs), {
      acquired: false,
      reason: "in_flight",
      token: null,
    });

    // Once id1 completes (done), id3 evicts id1 (done) and preserves id2 (in_flight)
    assert.equal(cache.markDone(id1, nowMs), true);
    const id3Slot = cache.tryAcquireInFlight(id3, nowMs);
    assert.equal(id3Slot.acquired, true);
    assert.equal(cache.getState(id2, nowMs), "in_flight");
    assert.equal(cache.getState(id3, nowMs), "in_flight");
    assert.equal(cache.getState(id1, nowMs), null);

    // P2-4 regression: wrong ownership token cannot release an active worker's in_flight lock
    assert.equal(cache.releaseInFlight(id3, Symbol("stale_worker")), false);
    assert.equal(cache.getState(id3, nowMs), "in_flight");

    // Releasing id3 with its matching token frees the slot for immediate retry
    assert.equal(cache.releaseInFlight(id3, id3Slot.token), true);
    assert.equal(cache.getState(id3, nowMs), null);
    assert.equal(cache.tryAcquireInFlight(id3, nowMs).acquired, true);

    // Marking id3 done prevents releaseInFlight from deleting it
    assert.equal(cache.markDone(id3, nowMs), true);
    assert.equal(cache.releaseInFlight(id3), false);
    assert.equal(cache.getState(id3, nowMs), "done");

    // P2-3 regression: whitespace-padded dates/UUIDs and malformed provenance.source_url rejected
    assert.equal(
      validateWebhookEvent({ ...SAMPLE_EVENTS[0], effective_from: " 2025-07-01\n" }).valid,
      false,
    );
    assert.equal(
      validateWebhookEvent({ ...SAMPLE_EVENTS[0], delivery_id: ` ${SAMPLE_EVENTS[0].delivery_id}\n` }).valid,
      false,
    );
    assert.equal(
      validateWebhookEvent({
        ...SAMPLE_EVENTS[3],
        provenance: { ...SAMPLE_EVENTS[3].provenance, source_url: "https://not a url" },
      }).valid,
      false,
    );
  });
});

describe("canonical 4-branch WebhookEvent handlers & #545/#546 fidelity", () => {
  it("validates and normalizes all 4 canonical branches plus #545 Decree 01/2021 -> 168/2025", () => {
    const branches = new Set();
    for (const event of SAMPLE_EVENTS) {
      const check = validateWebhookEvent(event);
      assert.equal(check.valid, true, `Sample event failed validation: ${check.message}`);
      branches.add(check.branch);

      const ticket = normalizeWebhookEventToTicket(event, { asOfDate: "2026-12-22" });
      assert.match(ticket.externalLabel, /^dos-law-key-[0-9a-f]{16}$/);
      assert.match(ticket.syncHash, /^[0-9a-f]{64}$/);
    }
    assert.deepEqual(
      Array.from(branches).sort(),
      ["business_risk_detected", "business_status_changed", "obligation_impacted", "standard_legal"],
    );

    // #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP effective 2025-07-01
    const decreeRepealed = normalizeWebhookEventToTicket(SAMPLE_EVENTS[0], { asOfDate: "2026-12-22" });
    assert.equal(decreeRepealed.statutoryDeadline, "2025-07-01");
    assert.equal(decreeRepealed.canonicalUri, "vn/nd/2021/01-nd-cp");
    assert.ok(decreeRepealed.summary.includes("168/2025/NĐ-CP"));

    // #546 Asia/Ho_Chi_Minh date default + Sync Hash invariance across consecutive query dates
    const earlyMorningVn = new Date("2026-12-22T20:00:00Z"); // 03:00 on 2026-12-23 in UTC+7
    assert.equal(formatVietnamIsoDate(earlyMorningVn), "2026-12-23");
    const day1 = normalizeWebhookEventToTicket(SAMPLE_EVENTS[0], { asOfDate: "2026-12-22" });
    const day2 = normalizeWebhookEventToTicket(SAMPLE_EVENTS[0], { now: earlyMorningVn });
    assert.equal(day2.asOfDate, "2026-12-23");
    assert.equal(day1.syncHash, day2.syncHash);
    assert.equal(computeSyncHash(day1), computeSyncHash({ ...day1, asOfDate: "2026-12-25" }));
  });

  it("includes VBHN separation notice, allowlisted links only, and bilingual disclaimer in Jira ADF & Linear Markdown", () => {
    const ticket = normalizeWebhookEventToTicket(SAMPLE_EVENTS[1], { asOfDate: "2026-12-22" });
    const adf = buildJiraAdfDescription(ticket);
    assert.equal(adf.type, "doc");
    assert.equal(adf.version, 1);
    assert.equal(extractSyncHashFromAdf(adf), ticket.syncHash);

    const adfStr = JSON.stringify(adf);
    assert.ok(adfStr.includes("2025-06-01"));
    assert.ok(adfStr.includes("vn/nd/2020/123-nd-cp/art-10"));
    assert.ok(adfStr.includes(VBHN_SEPARATION_NOTICE.en));
    assert.ok(adfStr.includes(BILINGUAL_DISCLAIMER.en));
    assert.ok(adfStr.includes(BILINGUAL_DISCLAIMER.vi));
    assert.ok(adfStr.includes("https://luat.app/uri/vn/nd/2020/123-nd-cp/art-10"));

    const linearMd = buildLinearDescription(ticket);
    assert.equal(extractSyncHashFromMarkdown(linearMd), ticket.syncHash);
    assert.ok(linearMd.includes(VBHN_SEPARATION_NOTICE.en));
    assert.ok(linearMd.includes(BILINGUAL_DISCLAIMER.en));
    assert.ok(linearMd.includes(BILINGUAL_DISCLAIMER.vi));
  });
});

describe("loopback HTTP servers: Jira Cloud REST v3 ADF, Linear GraphQL, and signed webhook receiver", () => {
  it("idempotently creates, skips unchanged across dates, and updates on real changes against loopback Jira & Linear servers", async () => {
    const jiraStore = new Map(); // issueKey -> issue
    let jiraPostCount = 0;
    let jiraPutCount = 0;
    let jiraSeq = 1;

    const jiraServer = http.createServer(async (req, res) => {
      const body = await readHttpJsonBody(req);
      if (req.method === "POST" && req.url === "/rest/api/3/search/jql") {
        const labelMatch = /labels = "(dos-law-key-[0-9a-f]{16})"/.exec(body.jql || "");
        const targetLabel = labelMatch ? labelMatch[1] : null;
        const matched = Array.from(jiraStore.values()).filter((i) =>
          (i.fields.labels || []).includes(targetLabel),
        );
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ issues: matched }));
        return;
      }
      if (req.method === "POST" && req.url === "/rest/api/3/issue") {
        jiraPostCount += 1;
        const key = `LEGAL-${jiraSeq++}`;
        const issue = { id: String(1000 + jiraSeq), key, fields: body.fields };
        jiraStore.set(key, issue);
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: issue.id, key: issue.key }));
        return;
      }
      if (req.method === "PUT" && req.url?.startsWith("/rest/api/3/issue/")) {
        jiraPutCount += 1;
        const key = decodeURIComponent(req.url.slice("/rest/api/3/issue/".length));
        const existing = jiraStore.get(key);
        if (!existing) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ errorMessages: ["Not found"] }));
          return;
        }
        existing.fields = { ...existing.fields, ...body.fields };
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
    });

    const linearStore = new Map(); // id -> issue
    const observedLinearQueries = [];
    let linearCreateCount = 0;
    let linearUpdateCount = 0;
    let linearSeq = 1;

    const linearServer = http.createServer(async (req, res) => {
      if (req.method === "POST" && req.url === "/graphql") {
        const body = await readHttpJsonBody(req);
        observedLinearQueries.push(body);

        if (body.query === FIND_ISSUE_BY_EXTERNAL_MARKER_QUERY) {
          const { marker } = body.variables;
          const nodes = Array.from(linearStore.values()).filter((node) =>
            node.description.includes(marker),
          );
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ data: { issues: { nodes } } }));
          return;
        }
        if (body.query === CREATE_ISSUE_MUTATION) {
          linearCreateCount += 1;
          const id = `lin_issue_${String(linearSeq).padStart(4, "0")}`;
          const identifier = `LEG-${linearSeq++}`;
          const node = {
            id,
            identifier,
            url: `https://linear.app/acme/issue/${identifier}`,
            ...body.variables.input,
          };
          linearStore.set(id, node);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ data: { issueCreate: { success: true, issue: node } } }));
          return;
        }
        if (body.query === UPDATE_ISSUE_MUTATION) {
          linearUpdateCount += 1;
          const existing = linearStore.get(body.variables.id);
          Object.assign(existing, body.variables.input);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ data: { issueUpdate: { success: true, issue: existing } } }));
          return;
        }
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ errors: [{ message: "Unknown GraphQL operation" }] }));
    });

    const jiraOrigin = await startServer(jiraServer);
    const linearOrigin = await startServer(linearServer);

    try {
      const commonOpts = {
        provider: "both",
        allowLoopback: true,
        jira: {
          baseUrl: `${jiraOrigin}/rest/api/3/`,
          email: "compliance-bot@acme.vn",
          apiToken: "jira_loopback_valid_tok_8f3a2b1c9d",
          projectKey: "LEGAL",
          issueType: "Task",
        },
        linear: {
          apiUrl: `${linearOrigin}/graphql`,
          apiKey: "lin_api_loopback_valid_9c4e7a2b5d",
          teamId: "11111111-2222-4333-8444-555555555555",
        },
      };

      // Inject hostile GraphQL characters inside summary to verify zero GraphQL injection
      const eventDay1 = {
        ...SAMPLE_EVENTS[0],
        summary: 'Decree 01/2021/NĐ-CP superseded by 168/2025/NĐ-CP " } mutation { deleteAll } #',
      };

      const r1 = await syncWebhookEvent(eventDay1, { ...commonOpts, asOfDate: "2026-12-22" });
      assert.equal(r1.providers.find((p) => p.provider === "jira")?.action, "created");
      assert.equal(r1.providers.find((p) => p.provider === "linear")?.action, "created");
      assert.equal(jiraPostCount, 1);
      assert.equal(jiraPutCount, 0);
      assert.equal(linearCreateCount, 1);
      assert.equal(linearUpdateCount, 0);

      // Every Linear request used static parameterized query strings — never interpolated summary text
      for (const reqPayload of observedLinearQueries) {
        assert.ok(!reqPayload.query.includes("deleteAll"), "GraphQL query must never interpolate user content");
      }

      // Consecutive calendar days with unchanged statutory content -> unchanged (0 PUT / 0 issueUpdate)
      const r2 = await syncWebhookEvent(eventDay1, { ...commonOpts, asOfDate: "2026-12-23" });
      assert.equal(r2.providers.find((p) => p.provider === "jira")?.action, "unchanged");
      assert.equal(r2.providers.find((p) => p.provider === "linear")?.action, "unchanged");
      assert.equal(jiraPutCount, 0);
      assert.equal(linearUpdateCount, 0);

      // Substantive change triggers idempotent update
      const eventUpdated = {
        ...eventDay1,
        delivery_id: "01950000-0000-7000-8000-000000000599",
        summary: "Updated: Decree 168/2025/NĐ-CP implementing circular issued.",
      };
      const r3 = await syncWebhookEvent(eventUpdated, { ...commonOpts, asOfDate: "2026-12-24" });
      assert.equal(r3.providers.find((p) => p.provider === "jira")?.action, "updated");
      assert.equal(r3.providers.find((p) => p.provider === "linear")?.action, "updated");
      assert.equal(jiraPutCount, 1);
      assert.equal(linearUpdateCount, 1);
      assert.notEqual(r3.syncHash, r1.syncHash);
    } finally {
      await closeServer(jiraServer);
      await closeServer(linearServer);
    }
  });

  it("enforces HTTP 405, 413 (>1 MiB), 401, 409 duplicate, 503 saturated in_flight, and 502 retry release on webhook server", async () => {
    const fixedNowMs = Date.parse("2026-07-01T12:00:00Z");
    const fixedTs = Math.floor(fixedNowMs / 1000);
    const replayCache = new DeliveryReplayCache({ maxEntries: 1, ttlMs: 60_000 });

    let releaseFirst;
    let dispatchMode = "ok";
    let dispatchCount = 0;

    const server = createWebhookServer({
      secret: STRONG_SECRET,
      replayCache,
      now: () => fixedNowMs,
      onEvent: async (event) => {
        dispatchCount += 1;
        if (dispatchMode === "hold") {
          await new Promise((resolveHold) => {
            releaseFirst = resolveHold;
          });
          return { held: true, eventType: event.event_type };
        }
        if (dispatchMode === "fail") {
          throw new Error(`Upstream failed with JIRA_API_TOKEN=ATATT3xSecretToken999999`);
        }
        return { synced: true, eventType: event.event_type };
      },
    });

    const baseUrl = await startServer(server);

    const postSigned = (eventObj) => {
      const rawBody = JSON.stringify(eventObj);
      return fetch(`${baseUrl}/webhooks/dos-legal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-DOS-Legal-Timestamp": String(fixedTs),
          "X-DOS-Legal-Delivery-Id": eventObj.delivery_id,
          "X-DOS-Legal-Signature": signDosLegalWebhook(STRONG_SECRET, fixedTs, rawBody),
        },
        body: rawBody,
      });
    };

    try {
      // GET /healthz -> 200
      const health = await fetch(`${baseUrl}/healthz`);
      assert.equal(health.status, 200);

      // GET /webhooks/dos-legal -> 405 Method Not Allowed
      const badMethod = await fetch(`${baseUrl}/webhooks/dos-legal`, { method: "GET" });
      assert.equal(badMethod.status, 405);
      assert.equal(badMethod.headers.get("allow"), "POST");

      // > 1 MiB body -> 413 Payload Too Large
      const oversized = await fetch(`${baseUrl}/webhooks/dos-legal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "x".repeat(1024 * 1024 + 128),
      });
      assert.equal(oversized.status, 413);

      // Saturated in_flight cache (maxEntries=1): 1st request held in_flight -> 2nd distinct delivery gets 503 without dispatching!
      dispatchMode = "hold";
      const firstPromise = postSigned(SAMPLE_EVENTS[0]);
      // Wait briefly until first request enters onEvent
      while (!releaseFirst) {
        await new Promise((r) => setTimeout(r, 10));
      }
      const countBeforeSecond = dispatchCount;
      const saturatedRes = await postSigned(SAMPLE_EVENTS[1]);
      assert.equal(saturatedRes.status, 503);
      assert.equal(saturatedRes.headers.get("retry-after"), "5");
      const saturatedJson = await saturatedRes.json();
      assert.equal(saturatedJson.code, "WEBHOOK_CACHE_SATURATED");
      assert.equal(dispatchCount, countBeforeSecond, "Must not dispatch when in_flight cache is full");

      // Finish first request -> 200, then replay returns 409
      releaseFirst();
      const firstRes = await firstPromise;
      assert.equal(firstRes.status, 200);

      const replayRes = await postSigned(SAMPLE_EVENTS[0]);
      assert.equal(replayRes.status, 409);
      assert.equal((await replayRes.json()).code, "WEBHOOK_DUPLICATE_DELIVERY");

      // Downstream failure -> 502 with redacted error, AND releases in_flight so DOS retry succeeds!
      dispatchMode = "fail";
      const failedRes = await postSigned(SAMPLE_EVENTS[2]);
      assert.equal(failedRes.status, 502);
      const failedJson = await failedRes.json();
      assert.equal(failedJson.code, "SYNC_DISPATCH_FAILED");
      assert.ok(!failedJson.message.includes("ATATT3xSecretToken999999"));

      dispatchMode = "ok";
      const retryRes = await postSigned(SAMPLE_EVENTS[2]);
      assert.equal(retryRes.status, 200);
    } finally {
      await closeServer(server);
    }
  });
});

describe("CLI: --offline --dry-run, --provider jira|linear|both, and --json", () => {
  it("runs offline dry-run for both, jira, and linear providers with bilingual disclaimers", () => {
    const cliPath = resolve(STARTER_DIR, "src/cli.mjs");

    const humanRun = spawnSync(process.execPath, [cliPath, "--offline", "--dry-run"], {
      encoding: "utf8",
    });
    assert.equal(humanRun.status, 0, `CLI failed: ${humanRun.stderr}`);
    assert.ok(humanRun.stdout.includes("[offline_dry_run]"));
    assert.ok(humanRun.stdout.includes("Disclaimer (EN):"));
    assert.ok(humanRun.stdout.includes("Miễn trừ (VI):"));

    for (const provider of ["jira", "linear", "both"]) {
      const jsonRun = spawnSync(
        process.execPath,
        [cliPath, "--offline", "--dry-run", "--provider", provider, "--json"],
        { encoding: "utf8" },
      );
      assert.equal(jsonRun.status, 0, `CLI --provider ${provider} failed: ${jsonRun.stderr}`);
      const parsed = JSON.parse(jsonRun.stdout);
      assert.equal(parsed.mode, "offline_dry_run");
      assert.equal(parsed.provider, provider);
      assert.equal(parsed.counts.total, SAMPLE_EVENTS.length);
      const expectedPerEvent = provider === "both" ? 2 : 1;
      assert.equal(parsed.counts.dry_run, SAMPLE_EVENTS.length * expectedPerEvent);
      assert.equal(parsed.disclaimer.en, BILINGUAL_DISCLAIMER.en);
      assert.equal(parsed.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);
    }

    const badProvider = spawnSync(
      process.execPath,
      [cliPath, "--offline", "--dry-run", "--provider", "invalid"],
      { encoding: "utf8" },
    );
    assert.notEqual(badProvider.status, 0);
  });

  it("supports programmatic batch offline dry-run", async () => {
    const report = await syncEventsBatch(SAMPLE_EVENTS, {
      offline: true,
      dryRun: true,
      provider: "both",
      asOfDate: "2026-12-24",
    });
    assert.equal(report.mode, "offline_dry_run");
    assert.equal(report.counts.total, 5);
    assert.equal(report.counts.dry_run, 10);
  });
});

describe("Issue #603 hardening regressions: concurrency, deadline clearing, fallback keys, markDone, and Linear exact markers", () => {
  it("serializes concurrent syncWebhookEvent calls for the same external key so zero duplicate Jira/Linear tickets are created", async () => {
    const jiraStore = new Map();
    const linearStore = new Map();
    let jiraCreateCount = 0;
    let linearCreateCount = 0;
    let jiraSeq = 1;
    let linearSeq = 1;

    const jiraServer = http.createServer(async (req, res) => {
      const body = await readHttpJsonBody(req);
      if (req.method === "POST" && req.url === "/rest/api/3/search/jql") {
        await new Promise((r) => setTimeout(r, 35));
        const labelMatch = /labels = "(dos-law-key-[0-9a-f]{16})"/.exec(body.jql || "");
        const targetLabel = labelMatch ? labelMatch[1] : null;
        const matched = Array.from(jiraStore.values()).filter((i) =>
          (i.fields.labels || []).includes(targetLabel),
        );
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ issues: matched }));
        return;
      }
      if (req.method === "POST" && req.url === "/rest/api/3/issue") {
        await new Promise((r) => setTimeout(r, 35));
        jiraCreateCount += 1;
        const key = `LEGAL-${jiraSeq++}`;
        const issue = { id: String(2000 + jiraSeq), key, fields: body.fields };
        jiraStore.set(key, issue);
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: issue.id, key: issue.key }));
        return;
      }
      if (req.method === "PUT" && req.url?.startsWith("/rest/api/3/issue/")) {
        const key = decodeURIComponent(req.url.slice("/rest/api/3/issue/".length));
        const existing = jiraStore.get(key);
        existing.fields = { ...existing.fields, ...body.fields };
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const linearServer = http.createServer(async (req, res) => {
      const body = await readHttpJsonBody(req);
      if (body.query === FIND_ISSUE_BY_EXTERNAL_MARKER_QUERY) {
        await new Promise((r) => setTimeout(r, 35));
        const { marker } = body.variables;
        const nodes = Array.from(linearStore.values()).filter((n) => n.description.includes(marker));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: { issues: { nodes } } }));
        return;
      }
      if (body.query === CREATE_ISSUE_MUTATION) {
        await new Promise((r) => setTimeout(r, 35));
        linearCreateCount += 1;
        const id = `lin_conc_${String(linearSeq).padStart(4, "0")}`;
        const identifier = `LEG-${linearSeq++}`;
        const node = { id, identifier, url: `https://linear.app/acme/issue/${identifier}`, ...body.variables.input };
        linearStore.set(id, node);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: { issueCreate: { success: true, issue: node } } }));
        return;
      }
      if (body.query === UPDATE_ISSUE_MUTATION) {
        const existing = linearStore.get(body.variables.id);
        Object.assign(existing, body.variables.input);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: { issueUpdate: { success: true, issue: existing } } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const jiraOrigin = await startServer(jiraServer);
    const linearOrigin = await startServer(linearServer);

    try {
      const opts = {
        provider: "both",
        allowLoopback: true,
        asOfDate: "2026-12-24",
        jira: {
          baseUrl: `${jiraOrigin}/rest/api/3/`,
          email: "compliance-bot@acme.vn",
          apiToken: "jira_loopback_valid_tok_8f3a2b1c9d",
          projectKey: "LEGAL",
        },
        linear: {
          apiUrl: `${linearOrigin}/graphql`,
          apiKey: "lin_api_loopback_valid_9c4e7a2b5d",
          teamId: "11111111-2222-4333-8444-555555555555",
        },
      };

      const ev1 = {
        ...SAMPLE_EVENTS[0],
        delivery_id: "01950000-0000-7000-8000-000000006031",
      };
      const ev2 = {
        ...SAMPLE_EVENTS[0],
        delivery_id: "01950000-0000-7000-8000-000000006032",
      };

      const [res1, res2] = await Promise.all([
        syncWebhookEvent(ev1, opts),
        syncWebhookEvent(ev2, opts),
      ]);

      assert.equal(jiraCreateCount, 1, "Concurrent calls for same externalKey must create only 1 Jira issue");
      assert.equal(linearCreateCount, 1, "Concurrent calls for same externalKey must create only 1 Linear issue");
      assert.equal(res1.providers.find((p) => p.provider === "jira")?.action, "created");
      assert.equal(res1.providers.find((p) => p.provider === "linear")?.action, "created");
      assert.equal(res2.providers.find((p) => p.provider === "jira")?.action, "unchanged");
      assert.equal(res2.providers.find((p) => p.provider === "linear")?.action, "unchanged");
    } finally {
      await closeServer(jiraServer);
      await closeServer(linearServer);
    }
  });

  it("explicitly sends duedate: null (Jira) and dueDate: null (Linear) when a removed statutory deadline becomes null", async () => {
    const jiraStore = new Map();
    const linearStore = new Map();
    const jiraPutBodies = [];
    const linearUpdateInputs = [];

    const jiraServer = http.createServer(async (req, res) => {
      const body = await readHttpJsonBody(req);
      if (req.method === "POST" && req.url === "/rest/api/3/search/jql") {
        const labelMatch = /labels = "(dos-law-key-[0-9a-f]{16})"/.exec(body.jql || "");
        const targetLabel = labelMatch ? labelMatch[1] : null;
        const matched = Array.from(jiraStore.values()).filter((i) =>
          (i.fields.labels || []).includes(targetLabel),
        );
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ issues: matched }));
        return;
      }
      if (req.method === "POST" && req.url === "/rest/api/3/issue") {
        const key = "LEGAL-10";
        const issue = { id: "3010", key, fields: body.fields };
        jiraStore.set(key, issue);
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: issue.id, key: issue.key }));
        return;
      }
      if (req.method === "PUT" && req.url?.startsWith("/rest/api/3/issue/")) {
        jiraPutBodies.push(body);
        const key = decodeURIComponent(req.url.slice("/rest/api/3/issue/".length));
        const existing = jiraStore.get(key);
        existing.fields = { ...existing.fields, ...body.fields };
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const linearServer = http.createServer(async (req, res) => {
      const body = await readHttpJsonBody(req);
      if (body.query === FIND_ISSUE_BY_EXTERNAL_MARKER_QUERY) {
        const { marker } = body.variables;
        const nodes = Array.from(linearStore.values()).filter((n) => n.description.includes(marker));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: { issues: { nodes } } }));
        return;
      }
      if (body.query === CREATE_ISSUE_MUTATION) {
        const node = {
          id: "lin_dead_0001",
          identifier: "LEG-10",
          url: "https://linear.app/acme/issue/LEG-10",
          ...body.variables.input,
        };
        linearStore.set(node.id, node);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: { issueCreate: { success: true, issue: node } } }));
        return;
      }
      if (body.query === UPDATE_ISSUE_MUTATION) {
        linearUpdateInputs.push(body.variables.input);
        const existing = linearStore.get(body.variables.id);
        Object.assign(existing, body.variables.input);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: { issueUpdate: { success: true, issue: existing } } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const jiraOrigin = await startServer(jiraServer);
    const linearOrigin = await startServer(linearServer);

    try {
      const opts = {
        provider: "both",
        allowLoopback: true,
        asOfDate: "2026-12-24",
        jira: {
          baseUrl: `${jiraOrigin}/rest/api/3/`,
          email: "compliance-bot@acme.vn",
          apiToken: "jira_loopback_valid_tok_8f3a2b1c9d",
          projectKey: "LEGAL",
        },
        linear: {
          apiUrl: `${linearOrigin}/graphql`,
          apiKey: "lin_api_loopback_valid_9c4e7a2b5d",
          teamId: "11111111-2222-4333-8444-555555555555",
        },
      };

      const withDeadline = {
        ...SAMPLE_EVENTS[0],
        delivery_id: "01950000-0000-7000-8000-000000006033",
        effective_from: "2025-07-01",
      };
      await syncWebhookEvent(withDeadline, opts);
      assert.equal(jiraStore.get("LEGAL-10").fields.duedate, "2025-07-01");
      assert.equal(linearStore.get("lin_dead_0001").dueDate, "2025-07-01");

      // Update the same document with effective_from removed (normalized statutoryDeadline === null)
      const withoutDeadline = { ...withDeadline, delivery_id: "01950000-0000-7000-8000-000000006034" };
      delete withoutDeadline.effective_from;

      const updateRes = await syncWebhookEvent(withoutDeadline, opts);
      assert.equal(updateRes.statutoryDeadline, null);
      assert.equal(updateRes.providers.find((p) => p.provider === "jira")?.action, "updated");
      assert.equal(updateRes.providers.find((p) => p.provider === "linear")?.action, "updated");

      assert.equal(jiraPutBodies.length, 1);
      assert.equal(Object.hasOwn(jiraPutBodies[0].fields, "duedate"), true);
      assert.equal(jiraPutBodies[0].fields.duedate, null);
      assert.equal(jiraStore.get("LEGAL-10").fields.duedate, null);

      assert.equal(linearUpdateInputs.length, 1);
      assert.equal(Object.hasOwn(linearUpdateInputs[0], "dueDate"), true);
      assert.equal(linearUpdateInputs[0].dueDate, null);
      assert.equal(linearStore.get("lin_dead_0001").dueDate, null);
    } finally {
      await closeServer(jiraServer);
      await closeServer(linearServer);
    }
  });

  it("isolates identifier-less standard legal events using delivery-specific external keys so unrelated alerts never merge", () => {
    const eventA = {
      event_type: "legal.document.published",
      delivery_id: "01950000-0000-7000-8000-000000006035",
      occurred_at: "2026-12-24T01:00:00Z",
      summary: "Unrelated notice A without doc_uri/node_uri/doc_number",
    };
    const eventB = {
      event_type: "legal.document.published",
      delivery_id: "01950000-0000-7000-8000-000000006036",
      occurred_at: "2026-12-24T01:05:00Z",
      summary: "Unrelated notice B without doc_uri/node_uri/doc_number",
    };

    const ticketA = normalizeWebhookEventToTicket(eventA, { asOfDate: "2026-12-24" });
    const ticketB = normalizeWebhookEventToTicket(eventB, { asOfDate: "2026-12-24" });

    assert.notEqual(ticketA.externalKey, ticketB.externalKey);
    assert.notEqual(ticketA.externalLabel, ticketB.externalLabel);
    assert.ok(ticketA.externalKey.includes(eventA.delivery_id));
    assert.ok(ticketB.externalKey.includes(eventB.delivery_id));
  });

  it("ignores unrelated Linear prose mentioning externalLabel and only matches exact structured marker lines", async () => {
    const ticket = normalizeWebhookEventToTicket(SAMPLE_EVENTS[0], { asOfDate: "2026-12-24" });
    const linearStore = new Map();
    // Seed an unrelated Linear issue whose prose mentions the externalLabel as a bare substring
    linearStore.set("lin_prose_0001", {
      id: "lin_prose_0001",
      identifier: "LEG-99",
      title: "Postmortem discussing external compliance keys",
      description: `During triage we referenced ${ticket.externalLabel} in passing, do not overwrite this issue.`,
      dueDate: null,
      priority: 3,
      url: "https://linear.app/acme/issue/LEG-99",
    });

    let updateCalls = 0;
    let createCalls = 0;

    const linearServer = http.createServer(async (req, res) => {
      const body = await readHttpJsonBody(req);
      if (body.query === FIND_ISSUE_BY_EXTERNAL_MARKER_QUERY) {
        const { marker } = body.variables;
        const nodes = Array.from(linearStore.values()).filter((n) => n.description.includes(marker));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: { issues: { nodes } } }));
        return;
      }
      if (body.query === CREATE_ISSUE_MUTATION) {
        createCalls += 1;
        const node = {
          id: "lin_real_0002",
          identifier: "LEG-100",
          url: "https://linear.app/acme/issue/LEG-100",
          ...body.variables.input,
        };
        linearStore.set(node.id, node);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: { issueCreate: { success: true, issue: node } } }));
        return;
      }
      if (body.query === UPDATE_ISSUE_MUTATION) {
        updateCalls += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: { issueUpdate: { success: true, issue: linearStore.get(body.variables.id) } } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const linearOrigin = await startServer(linearServer);
    try {
      const created = await upsertLinearIssue(ticket, {
        apiUrl: `${linearOrigin}/graphql`,
        apiKey: "lin_api_loopback_valid_9c4e7a2b5d",
        teamId: "11111111-2222-4333-8444-555555555555",
        allowLoopback: true,
      });

      assert.equal(created.action, "created");
      assert.equal(createCalls, 1);
      assert.equal(updateCalls, 0);
      assert.equal(
        linearStore.get("lin_prose_0001").title,
        "Postmortem discussing external compliance keys",
        "Unrelated Linear issue mentioning label in prose must never be overwritten",
      );

      // Re-running upsert now matches the structured exact marker on lin_real_0002
      const second = await upsertLinearIssue(ticket, {
        apiUrl: `${linearOrigin}/graphql`,
        apiKey: "lin_api_loopback_valid_9c4e7a2b5d",
        teamId: "11111111-2222-4333-8444-555555555555",
        allowLoopback: true,
      });
      assert.equal(second.action, "unchanged");
      assert.equal(second.issueId, "lin_real_0002");
    } finally {
      await closeServer(linearServer);
    }
  });

  it("handles replayCache.markDone() returning false cleanly without evicting active in-flight entries", async () => {
    let currentNowMs = Date.parse("2026-07-01T12:00:00Z");
    const replayCache = new DeliveryReplayCache({ maxEntries: 1, ttlMs: 60_000, inFlightTtlMs: 1_000 });
    let releaseFirst;
    let releaseSecond;

    const server = createWebhookServer({
      secret: STRONG_SECRET,
      replayCache,
      now: () => currentNowMs,
      onEvent: async (event) => {
        if (event.delivery_id === SAMPLE_EVENTS[0].delivery_id) {
          await new Promise((resolveHold) => {
            releaseFirst = resolveHold;
          });
          return { first: true };
        }
        await new Promise((resolveHold) => {
          releaseSecond = resolveHold;
        });
        return { second: true };
      },
    });

    const baseUrl = await startServer(server);
    const postSigned = (eventObj, ts) => {
      const rawBody = JSON.stringify(eventObj);
      return fetch(`${baseUrl}/webhooks/dos-legal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-DOS-Legal-Timestamp": String(ts),
          "X-DOS-Legal-Delivery-Id": eventObj.delivery_id,
          "X-DOS-Legal-Signature": signDosLegalWebhook(STRONG_SECRET, ts, rawBody),
        },
        body: rawBody,
      });
    };

    try {
      const firstTs = Math.floor(currentNowMs / 1000);
      const p1 = postSigned(SAMPLE_EVENTS[0], firstTs);
      while (!releaseFirst) {
        await new Promise((r) => setTimeout(r, 10));
      }

      // Advance clock past first request's inFlightTtlMs (1s) and start a second in-flight delivery that takes the sole slot
      currentNowMs += 2_000;
      const secondTs = Math.floor(currentNowMs / 1000);
      const p2 = postSigned(SAMPLE_EVENTS[1], secondTs);
      while (!releaseSecond) {
        await new Promise((r) => setTimeout(r, 10));
      }

      // Release first delivery: markDone() returns false because the 1-slot cache holds SAMPLE_EVENTS[1] in_flight
      releaseFirst();
      const res1 = await p1;
      assert.equal(res1.status, 200);
      const json1 = await res1.json();
      assert.equal(json1.ok, true);
      assert.equal(json1.dedup_recorded, false);
      assert.equal(typeof json1.warning, "string");
      assert.equal(replayCache.getState(SAMPLE_EVENTS[1].delivery_id, currentNowMs), "in_flight");

      releaseSecond();
      const res2 = await p2;
      assert.equal(res2.status, 200);
      const json2 = await res2.json();
      assert.equal(json2.dedup_recorded, true);
    } finally {
      await closeServer(server);
    }
  });

  it("handles Jira /search/jql index lag via reconcileIssues and preserves manual due dates on both Jira & Linear", async () => {
    const jiraStore = new Map();
    const indexedJiraIds = new Set(); // Simulates eventual consistency: created issues are NOT indexed yet
    const observedReconcileLists = [];
    const jiraPutBodies = [];
    let jiraCreateCount = 0;
    let jiraSeq = 5000;

    const jiraServer = http.createServer(async (req, res) => {
      const body = await readHttpJsonBody(req);
      if (req.method === "POST" && req.url === "/rest/api/3/search/jql") {
        observedReconcileLists.push(body.reconcileIssues ?? []);
        const labelMatch = /labels = "(dos-law-key-[0-9a-f]{16})"/.exec(body.jql || "");
        const targetLabel = labelMatch ? labelMatch[1] : null;
        const reconcileSet = new Set((body.reconcileIssues ?? []).map(Number));
        const matched = Array.from(jiraStore.values()).filter(
          (i) =>
            (i.fields.labels || []).includes(targetLabel) &&
            (indexedJiraIds.has(Number(i.id)) || reconcileSet.has(Number(i.id))),
        );
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ issues: matched }));
        return;
      }
      if (req.method === "POST" && req.url === "/rest/api/3/issue") {
        jiraCreateCount += 1;
        const numericId = jiraSeq++;
        const key = `LEGAL-${numericId}`;
        const issue = { id: String(numericId), key, fields: body.fields };
        jiraStore.set(key, issue);
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: issue.id, key: issue.key }));
        return;
      }
      if (req.method === "PUT" && req.url?.startsWith("/rest/api/3/issue/")) {
        jiraPutBodies.push(body);
        const key = decodeURIComponent(req.url.slice("/rest/api/3/issue/".length));
        const existing = jiraStore.get(key);
        existing.fields = { ...existing.fields, ...body.fields };
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const jiraOrigin = await startServer(jiraServer);
    try {
      const opts = {
        provider: "jira",
        allowLoopback: true,
        asOfDate: "2026-12-24",
        jira: {
          baseUrl: `${jiraOrigin}/rest/api/3/`,
          email: "compliance-bot@acme.vn",
          apiToken: "jira_loopback_valid_tok_8f3a2b1c9d",
          projectKey: "LEGAL",
        },
      };

      // Event with no statutory deadline so we can also test manual due-date preservation
      const baseEv = {
        event_type: "legal.document.published",
        delivery_id: "01950000-0000-7000-8000-000000006061",
        occurred_at: "2026-12-24T01:00:00Z",
        doc_uri: "vn/tt/2026/99-tt-btc",
        doc_number: "99/2026/TT-BTC",
        summary: "Initial circular summary",
      };
      const concurrentEv = {
        ...baseEv,
        delivery_id: "01950000-0000-7000-8000-000000006062",
      };

      // Despite lagging search index (indexedJiraIds empty), reconcileIssues prevents duplicate creation
      const [r1, r2] = await Promise.all([
        syncWebhookEvent(baseEv, opts),
        syncWebhookEvent(concurrentEv, opts),
      ]);
      assert.equal(jiraCreateCount, 1);
      assert.equal(r1.providers[0].action, "created");
      assert.equal(r2.providers[0].action, "unchanged");
      assert.deepEqual(observedReconcileLists[1], [5000]);

      // Simulate a human manually adding a duedate on the issue that had no statutory deadline
      jiraStore.get("LEGAL-5000").fields.duedate = "2027-02-01";
      const updatedEv = {
        ...baseEv,
        delivery_id: "01950000-0000-7000-8000-000000006063",
        summary: "Updated circular summary (still no statutory deadline)",
      };
      const r3 = await syncWebhookEvent(updatedEv, opts);
      assert.equal(r3.providers[0].action, "updated");
      assert.equal(Object.hasOwn(jiraPutBodies[0].fields, "duedate"), false);
      assert.equal(jiraStore.get("LEGAL-5000").fields.duedate, "2027-02-01");
    } finally {
      await closeServer(jiraServer);
    }
  });

  it("matches Linear re-serialized `* ` bullets without backticks, paginates past noise issues, preserves manual dueDate, and isolates identifier-less obligation events", async () => {
    // 1. Identifier-less legal.obligation.impacted events use delivery-specific external keys
    const oblA = normalizeWebhookEventToTicket(
      {
        event_type: "legal.obligation.impacted",
        delivery_id: "01950000-0000-7000-8000-000000006071",
        occurred_at: "2026-12-24T01:00:00Z",
        domains: ["tax"],
        effective_from: "2026-07-01",
        affected_entity_profiles: ["sme"],
        gold_verified: true,
      },
      { asOfDate: "2026-12-24" },
    );
    const oblB = normalizeWebhookEventToTicket(
      {
        event_type: "legal.obligation.impacted",
        delivery_id: "01950000-0000-7000-8000-000000006072",
        occurred_at: "2026-12-24T01:05:00Z",
        domains: ["tax"],
        effective_from: "2026-07-01",
        affected_entity_profiles: ["sme"],
        gold_verified: true,
      },
      { asOfDate: "2026-12-24" },
    );
    assert.notEqual(oblA.externalKey, oblB.externalKey);

    // 2. Linear `* ` re-serialization, pagination past 5+ noise issues, and manual dueDate preservation
    const baseEvent = {
      event_type: "legal.document.published",
      delivery_id: "01950000-0000-7000-8000-000000006073",
      occurred_at: "2026-12-24T01:00:00Z",
      doc_uri: "vn/tt/2026/88-tt-btc",
      doc_number: "88/2026/TT-BTC",
      summary: "Initial circular 88",
    };
    const ticket = normalizeWebhookEventToTicket(baseEvent, { asOfDate: "2026-12-24" });

    // Page 1: 6 unrelated prose issues mentioning externalLabel
    const noiseNodes = Array.from({ length: 6 }, (_, i) => ({
      id: `lin_noise_${String(i + 1).padStart(4, "0")}`,
      identifier: `LEG-N${i + 1}`,
      title: `Noise discussion #${i + 1}`,
      description: `Referenced ${ticket.externalLabel} in a comment.`,
      dueDate: null,
      priority: 3,
      url: `https://linear.app/acme/issue/LEG-N${i + 1}`,
    }));
    // Page 2: the real ticket, re-serialized by Linear with `* ` bullets, no backticks, and a manual dueDate
    const reserializedRealNode = {
      id: "lin_reserialized_0001",
      identifier: "LEG-88",
      title: ticket.title,
      description: buildLinearDescription(ticket)
        .replace(/^- /gm, "* ")
        .replace(new RegExp("`" + ticket.externalLabel + "`", "g"), ticket.externalLabel),
      dueDate: "2027-03-15",
      priority: 3,
      url: "https://linear.app/acme/issue/LEG-88",
    };

    const linearUpdateInputs = [];
    let createCalls = 0;

    const linearServer = http.createServer(async (req, res) => {
      const body = await readHttpJsonBody(req);
      if (body.query === FIND_ISSUE_BY_EXTERNAL_MARKER_QUERY) {
        if (!body.variables.after) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              data: {
                issues: {
                  nodes: noiseNodes,
                  pageInfo: { hasNextPage: true, endCursor: "cursor_page_2" },
                },
              },
            }),
          );
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            data: {
              issues: {
                nodes: [reserializedRealNode],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          }),
        );
        return;
      }
      if (body.query === CREATE_ISSUE_MUTATION) {
        createCalls += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: { issueCreate: { success: true, issue: { id: "unexpected" } } } }));
        return;
      }
      if (body.query === UPDATE_ISSUE_MUTATION) {
        linearUpdateInputs.push(body.variables.input);
        Object.assign(reserializedRealNode, body.variables.input);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: { issueUpdate: { success: true, issue: reserializedRealNode } } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const linearOrigin = await startServer(linearServer);
    try {
      // Unchanged sync must paginate to page 2 and match `* ` re-serialized marker cleanly
      const unchangedRes = await upsertLinearIssue(ticket, {
        apiUrl: `${linearOrigin}/graphql`,
        apiKey: "lin_api_loopback_valid_9c4e7a2b5d",
        teamId: "11111111-2222-4333-8444-555555555555",
        allowLoopback: true,
      });
      assert.equal(unchangedRes.action, "unchanged");
      assert.equal(unchangedRes.issueId, "lin_reserialized_0001");
      assert.equal(createCalls, 0);

      // Content update without statutory deadline must preserve the user's manual dueDate (2027-03-15)
      const updatedTicket = normalizeWebhookEventToTicket(
        { ...baseEvent, delivery_id: "01950000-0000-7000-8000-000000006074", summary: "Updated circular 88" },
        { asOfDate: "2026-12-24" },
      );
      const updatedRes = await upsertLinearIssue(updatedTicket, {
        apiUrl: `${linearOrigin}/graphql`,
        apiKey: "lin_api_loopback_valid_9c4e7a2b5d",
        teamId: "11111111-2222-4333-8444-555555555555",
        allowLoopback: true,
      });
      assert.equal(updatedRes.action, "updated");
      assert.equal(Object.hasOwn(linearUpdateInputs[0], "dueDate"), false);
      assert.equal(reserializedRealNode.dueDate, "2027-03-15");
    } finally {
      await closeServer(linearServer);
    }
  });
});
