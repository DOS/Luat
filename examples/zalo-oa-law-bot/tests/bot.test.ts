import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import type {
  CheckEffectivenessResponse,
  DosLawApiError as DosLawApiErrorType,
  EvidencePack,
  VerifyCitationResponse,
  WebhookEvent,
} from "@dos.ai/law";
import {
  ensureZaloMaxLength,
  formatLegalWatchAlert,
  redactSecrets,
  sanitizeHttpUrl,
  ZALO_MAX_MESSAGE_LENGTH,
} from "../src/format.ts";
import {
  createZaloBotServerHandler,
  loadBotConfig,
} from "../src/index.ts";
import {
  createDosLawClient,
  DEFAULT_LAW_BASE_URL,
  loadDosLawSdk,
  type LawApiClient,
} from "../src/sdk.ts";
import {
  computeZaloWebhookSignature,
  createZaloOaClient,
  handleZaloWebhookEvent,
  parseBotCommand,
  parseCitationInput,
  verifyZaloWebhookSignature,
  type ZaloOaSender,
  type ZaloWebhookEvent,
} from "../src/zalo.ts";

const sdk = await loadDosLawSdk();
const DosLawApiError: typeof DosLawApiErrorType = sdk.DosLawApiError;
const { signWebhookPayload, verifyWebhookSignature } = sdk;

const FAKE_ZALO_APP_ID = "1234567890123456789";
const FAKE_ZALO_OA_SECRET = "zalo_oa_test_secret_example_999";
const FAKE_ZALO_ACCESS_TOKEN = "zalo_access_token_test_example_123";
const FAKE_DOS_API_KEY = "dos_sk_fake_test_key";
const FAKE_LEGAL_WATCH_SECRET = "whsec_zalo_test_secret_1234567890";

function makeEvidencePack(overrides?: Partial<EvidencePack>): EvidencePack {
  return {
    query_as_of_date: "2025-12-31",
    answer_mode: "knowledge",
    confidence: "high",
    evidence: [
      {
        node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
        version_id: "01950000-0000-7000-8000-000000000001",
        doc_number: "123/2020/NĐ-CP",
        title: "Nghị định quy định về hóa đơn, chứng từ",
        quality_tier: "gold",
        effectiveness_at_date: "effective",
        valid_range: ["2022-07-01", "2026-07-01"],
        excerpt:
          "Ký hiệu mẫu số hóa đơn, ký hiệu hóa đơn, số hóa đơn theo quy định tại Điều 10.",
        official_url:
          "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
        breadcrumb: "Chương II > Điều 10 > Khoản 2",
        related_modifications: [],
      },
    ],
    wiki_context: [],
    warnings: [],
    ...overrides,
  };
}

function makeEffectivenessResponse(
  overrides?: Partial<CheckEffectivenessResponse>
): CheckEffectivenessResponse {
  return {
    uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
    as_of_date: "2026-01-15",
    effectiveness_status: "effective",
    valid_range: ["2022-07-01", "2026-07-01"],
    modifying_edges: [
      {
        edge_id: "edge-1",
        relation_type: "replaces",
        source_node_uri: "vn/nd/2026/254-nd-cp",
        effective_from: "2026-07-01",
      },
    ],
    warnings: [],
    ...overrides,
  };
}

function makeVerifyCitationResponse(
  overrides?: Partial<VerifyCitationResponse>
): VerifyCitationResponse {
  return {
    verdict: "supported",
    citation_exists: true,
    effective_on_date: true,
    evidence_pack: makeEvidencePack(),
    ...overrides,
  };
}

function makeZaloTextEvent(
  text: string,
  userId = "zalo_user_101",
  timestamp = "1765800000000"
): ZaloWebhookEvent {
  return {
    app_id: FAKE_ZALO_APP_ID,
    sender: { id: userId },
    recipient: { id: "zalo_oa_999" },
    event_name: "user_send_text",
    message: { msg_id: "msg-001", text },
    timestamp,
  };
}

function createSpyZaloSender() {
  const sent: Array<{ userId: string; text: string }> = [];
  return {
    sent,
    sender: {
      async sendTextMessage(userId: string, text: string) {
        sent.push({ userId, text });
        return { error: 0, message: "Success", data: { message_id: `m-${sent.length}` } };
      },
    } satisfies ZaloOaSender,
  };
}

function createMockLawClient(partial?: Partial<LawApiClient>): LawApiClient {
  return {
    searchLaws: partial?.searchLaws ?? (async () => makeEvidencePack()),
    checkEffectiveness:
      partial?.checkEffectiveness ?? (async () => makeEffectivenessResponse()),
    verifyCitation:
      partial?.verifyCitation ?? (async () => makeVerifyCitationResponse()),
  };
}

test("Zalo OA X-ZEvent-Signature verification accepts valid mac, checks ±5m timestamp, and fails closed", () => {
  const nowMs = 1_765_800_000_000;
  const payload = makeZaloTextEvent("/help", "zalo_user_101", String(nowMs));
  const rawBody = JSON.stringify(payload);
  const validMac = computeZaloWebhookSignature({
    appId: FAKE_ZALO_APP_ID,
    oaSecret: FAKE_ZALO_OA_SECRET,
    rawBody,
    timestamp: payload.timestamp!,
  });

  assert.match(validMac, /^mac=[0-9a-f]{64}$/);
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody,
      headers: { "x-zevent-signature": validMac },
      timestamp: payload.timestamp,
      payloadAppId: payload.app_id,
      nowMs,
    }).valid,
    true
  );

  // Uppercase hex variant should also verify cleanly
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody,
      headers: {
        "X-ZEvent-Signature": `mac=${validMac.slice(4).toUpperCase()}`,
      },
      timestamp: payload.timestamp,
      payloadAppId: payload.app_id,
      nowMs,
    }).valid,
    true
  );

  // Stale timestamp (> 5 minutes) rejected
  const stale = verifyZaloWebhookSignature({
    appId: FAKE_ZALO_APP_ID,
    oaSecret: FAKE_ZALO_OA_SECRET,
    rawBody,
    headers: { "x-zevent-signature": validMac },
    timestamp: payload.timestamp,
    payloadAppId: payload.app_id,
    nowMs: nowMs + 300_001,
  });
  assert.equal(stale.valid, false);
  assert.equal(stale.reason, "timestamp_outside_tolerance");

  // Tampered body rejected
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody: `${rawBody} `,
      headers: { "x-zevent-signature": validMac },
      timestamp: payload.timestamp,
      payloadAppId: payload.app_id,
      nowMs,
    }).valid,
    false
  );

  // Wrong app_id rejected
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody,
      headers: { "x-zevent-signature": validMac },
      timestamp: payload.timestamp,
      payloadAppId: "999999999999",
      nowMs,
    }).valid,
    false
  );

  // Missing secret fails closed
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: "",
      rawBody,
      headers: { "x-zevent-signature": validMac },
      timestamp: payload.timestamp,
      nowMs,
    }).valid,
    false
  );

  // Duplicate signature headers rejected
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody,
      headers: { "x-zevent-signature": [validMac, validMac] },
      timestamp: payload.timestamp,
      nowMs,
    }).valid,
    false
  );
});

test("format helpers enforce Zalo 2000-char limit, URL safety, and secret redaction", () => {
  assert.equal(sanitizeHttpUrl("https://luat.app/api-mcp"), "https://luat.app/api-mcp");
  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);

  const longText = "Điều 10 Nghị định 123/2020/NĐ-CP về hóa đơn điện tử.\n".repeat(120);
  const capped = ensureZaloMaxLength(longText, ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(capped.length <= ZALO_MAX_MESSAGE_LENGTH);
  assert.ok(capped.includes("2000 ký tự"));

  const raw = `Error calling Zalo access_token=${FAKE_ZALO_ACCESS_TOKEN} Bearer ${FAKE_DOS_API_KEY} secret=${FAKE_ZALO_OA_SECRET}`;
  const clean = redactSecrets(raw, [
    FAKE_ZALO_ACCESS_TOKEN,
    FAKE_DOS_API_KEY,
    FAKE_ZALO_OA_SECRET,
    FAKE_LEGAL_WATCH_SECRET,
  ]);
  assert.ok(!clean.includes(FAKE_ZALO_ACCESS_TOKEN));
  assert.ok(!clean.includes(FAKE_DOS_API_KEY));
  assert.ok(!clean.includes(FAKE_ZALO_OA_SECRET));
  assert.ok(clean.includes("[REDACTED]"));
});

test("command parser & router handle /help, /tra, /hieuluc, /xacminh, empty args, and echo events", async () => {
  assert.deepEqual(parseBotCommand("/tra hóa đơn điện tử"), {
    command: "tra",
    args: "hóa đơn điện tử",
    isSlashCommand: true,
  });
  assert.deepEqual(
    parseCitationInput(
      "Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số",
      "2026-01-15"
    ),
    {
      claim_text: "Hóa đơn điện tử phải có chữ ký số",
      cited_doc_number: "123/2020/NĐ-CP",
      cited_article: "Điều 10",
      as_of_date: "2026-01-15",
    }
  );

  // /help and follow
  const helpSpy = createSpyZaloSender();
  await handleZaloWebhookEvent(makeZaloTextEvent("/help"), {
    lawClient: createMockLawClient(),
    zalo: helpSpy.sender,
  });
  assert.equal(helpSpy.sent.length, 1);
  assert.ok(helpSpy.sent[0]!.text.includes("/tra"));
  assert.ok(helpSpy.sent[0]!.text.includes("/hieuluc"));
  assert.ok(helpSpy.sent[0]!.text.includes("/xacminh"));
  assert.ok(helpSpy.sent[0]!.text.includes("https://luat.app"));

  // /tra <query>
  const searchSpy = createSpyZaloSender();
  const searchCalls: Array<{ query: string; limit?: number }> = [];
  await handleZaloWebhookEvent(makeZaloTextEvent("/tra hóa đơn điện tử"), {
    lawClient: createMockLawClient({
      async searchLaws(params) {
        searchCalls.push({ query: params.query, limit: params.limit });
        return makeEvidencePack();
      },
    }),
    zalo: searchSpy.sender,
  });
  assert.deepEqual(searchCalls, [{ query: "hóa đơn điện tử", limit: 5 }]);
  assert.ok(searchSpy.sent[0]!.text.includes("123/2020/NĐ-CP"));
  assert.ok(searchSpy.sent[0]!.text.includes("vn/nd/2020/123-nd-cp/art-10/cl-2"));

  // /hieuluc <doc_uri> [date]
  const effSpy = createSpyZaloSender();
  const effCalls: Array<{ doc_uri_or_node_uri: string; as_of_date: string }> = [];
  await handleZaloWebhookEvent(
    makeZaloTextEvent("/hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01"),
    {
      lawClient: createMockLawClient({
        async checkEffectiveness(params) {
          effCalls.push(params);
          return makeEffectivenessResponse({ as_of_date: params.as_of_date });
        },
      }),
      zalo: effSpy.sender,
      getTodayIsoDate: () => "2026-01-15",
    }
  );
  assert.deepEqual(effCalls, [
    {
      doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      as_of_date: "2026-07-01",
    },
  ]);
  assert.ok(effSpy.sent[0]!.text.includes("Còn hiệu lực"));

  // /hieuluc with raw document citation resolves to document URI (not clause URI)
  const citationEffSpy = createSpyZaloSender();
  const seq: string[] = [];
  await handleZaloWebhookEvent(makeZaloTextEvent("/hieuluc 123/2020/NĐ-CP"), {
    lawClient: createMockLawClient({
      async verifyCitation(params) {
        seq.push(`verify:${params.cited_doc_number}`);
        return makeVerifyCitationResponse();
      },
      async checkEffectiveness(params) {
        seq.push(`eff:${params.doc_uri_or_node_uri}@${params.as_of_date}`);
        return makeEffectivenessResponse({
          uri: params.doc_uri_or_node_uri,
          effectiveness_status: "not_yet_effective",
          valid_range: ["2027-01-01", null],
          as_of_date: params.as_of_date,
        });
      },
    }),
    zalo: citationEffSpy.sender,
    getTodayIsoDate: () => "2026-07-05",
  });
  assert.deepEqual(seq, [
    "verify:123/2020/NĐ-CP",
    "eff:vn/nd/2020/123-nd-cp@2026-07-05",
  ]);
  assert.ok(citationEffSpy.sent[0]!.text.includes("Chưa có hiệu lực"));
  assert.ok(!citationEffSpy.sent[0]!.text.includes("đang áp dụng"));
  assert.ok(citationEffSpy.sent[0]!.text.includes("vn/nd/2020/123-nd-cp"));

  // /xacminh <citation>
  const verifySpy = createSpyZaloSender();
  await handleZaloWebhookEvent(
    makeZaloTextEvent("/xacminh Điều 10 123/2020/NĐ-CP | Không cần chữ ký số"),
    {
      lawClient: createMockLawClient({
        async verifyCitation() {
          return makeVerifyCitationResponse({
            verdict: "contradicted",
            effective_on_date: false,
          });
        },
      }),
      zalo: verifySpy.sender,
    }
  );
  assert.ok(verifySpy.sent[0]!.text.includes("KHÔNG PHÙ HỢP"));

  // Empty args should not call API
  const emptySpy = createSpyZaloSender();
  let apiCalled = false;
  for (const cmd of ["/tra", "/hieuluc", "/xacminh"]) {
    await handleZaloWebhookEvent(makeZaloTextEvent(cmd), {
      lawClient: createMockLawClient({
        searchLaws: async () => {
          apiCalled = true;
          return makeEvidencePack();
        },
      }),
      zalo: emptySpy.sender,
    });
  }
  assert.equal(apiCalled, false);
  assert.equal(emptySpy.sent.length, 3);

  // OA echo event must be ignored to prevent loops
  const echoSpy = createSpyZaloSender();
  const echoRes = await handleZaloWebhookEvent(
    { event_name: "oa_send_text", sender: { id: "zalo_oa" }, message: { text: "/help" } },
    { lawClient: createMockLawClient(), zalo: echoSpy.sender }
  );
  assert.equal(echoRes.handled, false);
  assert.equal(echoSpy.sent.length, 0);
});

test("DOS API errors (401, 402, 429, AI_DISABLED, network) format safely without leaking secrets", async () => {
  const cases = [
    new DosLawApiError(`Bad key ${FAKE_DOS_API_KEY}`, 401, undefined, "UNAUTHORIZED"),
    new DosLawApiError("Quota", 402, undefined, undefined, undefined, "insufficient_quota"),
    new DosLawApiError("Rate", 429, undefined, "RATE_LIMITED", undefined, "rate_limit_error", 12),
    new DosLawApiError("AI off", 403, undefined, "AI_DISABLED"),
    new TypeError(`fetch failed access_token=${FAKE_ZALO_ACCESS_TOKEN}`),
  ];

  for (const err of cases) {
    const spy = createSpyZaloSender();
    const logs: string[] = [];
    const res = await handleZaloWebhookEvent(makeZaloTextEvent("/tra thuế GTGT"), {
      lawClient: createMockLawClient({
        searchLaws: async () => {
          throw err;
        },
      }),
      zalo: spy.sender,
      secrets: [FAKE_DOS_API_KEY, FAKE_ZALO_ACCESS_TOKEN, FAKE_ZALO_OA_SECRET],
      onError: (msg) => logs.push(msg),
    });

    assert.equal(res.error, true);
    assert.equal(spy.sent.length, 1);
    assert.ok(!spy.sent[0]!.text.includes(FAKE_DOS_API_KEY));
    assert.ok(!spy.sent[0]!.text.includes(FAKE_ZALO_ACCESS_TOKEN));
    assert.ok(!logs[0]!.includes(FAKE_DOS_API_KEY));
    assert.ok(!logs[0]!.includes(FAKE_ZALO_ACCESS_TOKEN));
  }
});

test("formatLegalWatchAlert formats all 5 canonical Legal Watch webhook event types", () => {
  const events: WebhookEvent[] = [
    {
      event_type: "legal.document.published",
      delivery_id: "01950000-0000-7000-8000-000000000101",
      occurred_at: "2026-12-10T02:00:00Z",
      doc_uri: "vn/nd/2026/254-nd-cp",
      doc_number: "254/2026/NĐ-CP",
      domains: ["tax", "e-invoices"],
      effective_from: "2026-07-01",
      preliminary: true,
      summary: "Nghị định mới về hóa đơn điện tử.",
    },
    {
      event_type: "legal.document.amended",
      delivery_id: "01950000-0000-7000-8000-000000000102",
      occurred_at: "2026-12-10T02:05:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      doc_number: "123/2020/NĐ-CP",
      domains: ["tax"],
      effective_from: "2026-06-01",
      preliminary: false,
      summary: "Sửa đổi Điều 10 Khoản 2.",
    },
    {
      event_type: "legal.document.repealed",
      delivery_id: "01950000-0000-7000-8000-000000000103",
      occurred_at: "2026-12-10T02:10:00Z",
      doc_uri: "vn/tt/2021/78-2021-tt-btc",
      doc_number: "78/2021/TT-BTC",
      domains: ["tax"],
      effective_from: "2026-07-01",
      preliminary: false,
    },
    {
      event_type: "legal.wiki.stale",
      delivery_id: "01950000-0000-7000-8000-000000000104",
      occurred_at: "2026-12-10T02:15:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      domains: ["tax"],
      preliminary: true,
      summary: "Trang Wiki cần rà soát lại.",
    },
    {
      event_type: "legal.obligation.impacted",
      delivery_id: "01950000-0000-7000-8000-000000000105",
      occurred_at: "2026-12-10T02:20:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      doc_number: "123/2020/NĐ-CP",
      domains: ["tax", "e-invoices"],
      effective_from: "2026-07-01",
      affected_entity_profiles: ["sme", "hkd"],
      gold_verified: true,
    },
  ];

  for (const ev of events) {
    const alert = formatLegalWatchAlert(ev, ev.delivery_id);
    assert.ok(alert.length <= ZALO_MAX_MESSAGE_LENGTH);
    assert.ok(alert.includes(ev.delivery_id));
    assert.ok(alert.includes("https://luat.app"));
  }
  const impactAlert = formatLegalWatchAlert(events[4]!, events[4]!.delivery_id);
  assert.ok(impactAlert.includes("sme, hkd"));
  assert.ok(impactAlert.includes("Đã kiểm chứng Gold"));
});

test("HTTP server handles Zalo OA webhook, Legal Watch replay/dedup/partial-retry, 401, 413, and /healthz", async () => {
  let nowSec = 1_765_800_000;
  let failUser2Once = true;
  const delivered: Array<{ userId: string; text: string }> = [];

  const sender: ZaloOaSender = {
    async sendTextMessage(userId, text) {
      if (userId === "u_sub_2" && failUser2Once) {
        failUser2Once = false;
        throw new Error("Transient Zalo OA error");
      }
      delivered.push({ userId, text });
      return { error: 0 };
    },
  };

  const handler = createZaloBotServerHandler({
    zaloAppId: FAKE_ZALO_APP_ID,
    zaloOaSecret: FAKE_ZALO_OA_SECRET,
    dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
    verifyWebhookSignature,
    lawClient: createMockLawClient(),
    zalo: sender,
    subscribedUserIds: ["u_sub_1", "u_sub_2"],
    nowSeconds: () => nowSec,
  });

  const server = createServer(handler);
  await new Promise<void>((resolveListen) =>
    server.listen(0, "127.0.0.1", resolveListen)
  );

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    // Health check & method/path validation
    const health = await fetch(`${base}/healthz`);
    assert.equal(health.status, 200);
    assert.equal((await fetch(`${base}/unknown`, { method: "POST" })).status, 404);
    assert.equal((await fetch(`${base}/webhooks/zalo`, { method: "GET" })).status, 405);

    // Unauthenticated Zalo webhook rejected (401)
    const zaloEvent = makeZaloTextEvent("/tra hóa đơn");
    const zaloRaw = JSON.stringify(zaloEvent);
    const badZaloRes = await fetch(`${base}/webhooks/zalo`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-zevent-signature": "mac=" + "0".repeat(64),
      },
      body: zaloRaw,
    });
    assert.equal(badZaloRes.status, 401);

    // Valid Zalo webhook accepted & routed, and duplicate msg_id ignored idempotently
    const validZaloMac = computeZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody: zaloRaw,
      timestamp: zaloEvent.timestamp!,
    });
    const okZaloRes = await fetch(`${base}/webhooks/zalo`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-zevent-signature": validZaloMac,
      },
      body: zaloRaw,
    });
    assert.equal(okZaloRes.status, 200);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0]!.userId, "zalo_user_101");

    const dupZaloRes = await fetch(`${base}/webhooks/zalo`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-zevent-signature": validZaloMac,
      },
      body: zaloRaw,
    });
    assert.equal(dupZaloRes.status, 200);
    assert.equal(((await dupZaloRes.json()) as { status: string }).status, "duplicate");
    assert.equal(delivered.length, 1);

    // 1 MiB body limit enforced (413)
    const oversized = JSON.stringify({
      app_id: FAKE_ZALO_APP_ID,
      timestamp: "1765800000000",
      padding: "x".repeat(1024 * 1024 + 64),
    });
    const tooLargeRes = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: oversized,
    });
    assert.equal(tooLargeRes.status, 413);

    // Legal Watch webhook: transient partial failure on u_sub_2 -> 500, retry only sends u_sub_2 -> 200, next retry -> 200 duplicate
    const watchEvent: WebhookEvent = {
      event_type: "legal.obligation.impacted",
      delivery_id: "01950000-0000-7000-8000-000000000501",
      occurred_at: "2026-12-16T00:00:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      doc_number: "123/2020/NĐ-CP",
      domains: ["tax", "e-invoices"],
      effective_from: "2026-07-01",
      affected_entity_profiles: ["sme"],
      gold_verified: true,
    };
    const watchBody = JSON.stringify(watchEvent);
    const signedWatch = signWebhookPayload({
      secret: FAKE_LEGAL_WATCH_SECRET,
      rawBody: watchBody,
      timestampSec: nowSec,
      deliveryId: watchEvent.delivery_id,
    });

    const firstAttempt = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(firstAttempt.status, 500);
    // u_sub_1 succeeded before u_sub_2 threw
    assert.equal(delivered.filter((d) => d.userId === "u_sub_1").length, 1);
    assert.equal(delivered.filter((d) => d.userId === "u_sub_2").length, 0);

    const retryAttempt = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(retryAttempt.status, 200);
    const retryBody = (await retryAttempt.json()) as { status: string; delivered_count: number };
    assert.equal(retryBody.status, "processed");
    assert.equal(retryBody.delivered_count, 1);
    // u_sub_1 was NOT spammed twice!
    assert.equal(delivered.filter((d) => d.userId === "u_sub_1").length, 1);
    assert.equal(delivered.filter((d) => d.userId === "u_sub_2").length, 1);

    const dupAttempt = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(dupAttempt.status, 200);
    assert.equal(((await dupAttempt.json()) as { status: string }).status, "duplicate");

    // Invalid signature -> 401
    const badSigAttempt = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: `${watchBody} `,
    });
    assert.equal(badSigAttempt.status, 401);
    assert.equal(
      ((await badSigAttempt.json()) as { error: string }).error,
      "WEBHOOK_SIGNATURE_INVALID"
    );

    // Replay > 5 minutes -> 401 WEBHOOK_REPLAY_EXPIRED
    nowSec += 301;
    const replayAttempt = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(replayAttempt.status, 401);
    assert.equal(
      ((await replayAttempt.json()) as { error: string }).error,
      "WEBHOOK_REPLAY_EXPIRED"
    );
  } finally {
    await new Promise<void>((resolveClose) =>
      server.close(() => resolveClose())
    );
  }
});

test("createZaloOaClient, createDosLawClient, and loadBotConfig work offline", async () => {
  const requests: Array<{ url: string; accessToken: string | null; body: string }> = [];
  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    requests.push({
      url: String(input),
      accessToken: headers.get("access_token"),
      body: typeof init?.body === "string" ? init.body : "",
    });
    return new Response(
      JSON.stringify({ error: 0, message: "Success", data: { message_id: "z-1" } }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };

  const zaloClient = createZaloOaClient({
    accessToken: FAKE_ZALO_ACCESS_TOKEN,
    apiBaseUrl: "https://mock.zalo.local",
    fetchImpl: mockFetch,
  });
  await zaloClient.sendTextMessage("user_abc", "Xin chào");
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.url, "https://mock.zalo.local/v3.0/oa/message/cs");
  assert.equal(requests[0]!.accessToken, FAKE_ZALO_ACCESS_TOKEN);

  const config = loadBotConfig({
    ZALO_APP_ID: FAKE_ZALO_APP_ID,
    ZALO_OA_SECRET: FAKE_ZALO_OA_SECRET,
    ZALO_OA_ACCESS_TOKEN: FAKE_ZALO_ACCESS_TOKEN,
    ZALO_ALERT_USER_IDS: "u1, u2, u1",
    DOS_API_KEY: FAKE_DOS_API_KEY,
    DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
  });
  assert.equal(config.dosLawBaseUrl, DEFAULT_LAW_BASE_URL);
  assert.deepEqual(config.zaloAlertUserIds, ["u1", "u2"]);
  assert.equal(config.dosLegalWebhookPath, "/webhooks/dos-law");

  const realLawClient = await createDosLawClient({
    apiKey: FAKE_DOS_API_KEY,
    baseUrl: DEFAULT_LAW_BASE_URL,
    fetch: mockFetch,
  });
  assert.equal(typeof realLawClient.searchLaws, "function");
  assert.equal(typeof realLawClient.checkEffectiveness, "function");
  assert.equal(typeof realLawClient.verifyCitation, "function");
});

test("edge cases: follow event, guide text, unknown slash, malformed app_id, and fail-closed config", async () => {
  const spy = createSpyZaloSender();
  await handleZaloWebhookEvent(
    { event_name: "follow", follower: { id: "follower_1" } },
    { lawClient: createMockLawClient(), zalo: spy.sender }
  );
  await handleZaloWebhookEvent(makeZaloTextEvent("xin chào bot"), {
    lawClient: createMockLawClient(),
    zalo: spy.sender,
  });
  await handleZaloWebhookEvent(makeZaloTextEvent("/khongtontai abc"), {
    lawClient: createMockLawClient(),
    zalo: spy.sender,
  });
  assert.equal(spy.sent.length, 3);
  assert.ok(spy.sent[0]!.text.includes("/tra"));
  assert.ok(spy.sent[1]!.text.includes("/help"));
  assert.ok(spy.sent[2]!.text.includes("Lệnh không được hỗ trợ"));

  // Non-string payload app_id fails closed cleanly without throwing
  assert.equal(
    verifyZaloWebhookSignature({
      appId: FAKE_ZALO_APP_ID,
      oaSecret: FAKE_ZALO_OA_SECRET,
      rawBody: "{}",
      headers: { "x-zevent-signature": "mac=" + "a".repeat(64) },
      timestamp: "1765800000000",
      payloadAppId: 12345,
    }).valid,
    false
  );

  // Fail-closed Legal Watch handler when webhookSecret < 16 chars
  const weakSecretServer = createServer(
    createZaloBotServerHandler({
      zaloAppId: FAKE_ZALO_APP_ID,
      zaloOaSecret: FAKE_ZALO_OA_SECRET,
      dosLegalWebhookSecret: "short",
      verifyWebhookSignature,
      lawClient: createMockLawClient(),
      zalo: spy.sender,
      subscribedUserIds: [],
    })
  );
  await new Promise<void>((r) => weakSecretServer.listen(0, "127.0.0.1", r));
  try {
    const port = (weakSecretServer.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(res.status, 401);
  } finally {
    await new Promise<void>((r) => weakSecretServer.close(() => r()));
  }

  assert.throws(() =>
    loadBotConfig({
      ZALO_APP_ID: FAKE_ZALO_APP_ID,
      ZALO_OA_SECRET: FAKE_ZALO_OA_SECRET,
      ZALO_OA_ACCESS_TOKEN: FAKE_ZALO_ACCESS_TOKEN,
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: "too-short",
    })
  );

  // Malformed req.url returns 400 without throwing ERR_INVALID_URL
  let statusSeen = 0;
  let bodySeen = "";
  const malformedReq = {
    method: "GET",
    url: "//:80",
    headers: {},
  } as unknown as Parameters<ReturnType<typeof createZaloBotServerHandler>>[0];
  const mockRes = {
    headersSent: false,
    writableEnded: false,
    writeHead(code: number) {
      statusSeen = code;
      mockRes.headersSent = true;
      return mockRes;
    },
    end(chunk?: string) {
      bodySeen = String(chunk ?? "");
      mockRes.writableEnded = true;
      return mockRes;
    },
  };
  await createZaloBotServerHandler({
    zaloAppId: FAKE_ZALO_APP_ID,
    zaloOaSecret: FAKE_ZALO_OA_SECRET,
    dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
    verifyWebhookSignature,
    lawClient: createMockLawClient(),
    zalo: spy.sender,
    subscribedUserIds: [],
  })(malformedReq, mockRes as unknown as Parameters<ReturnType<typeof createZaloBotServerHandler>>[1]);
  assert.equal(statusSeen, 400);
  assert.ok(bodySeen.includes("bad_request"));

  // Zalo OA client rejects HTTP 200 invalid non-JSON body and classifies permanent -213 errors
  const badZaloClient = createZaloOaClient({
    accessToken: FAKE_ZALO_ACCESS_TOKEN,
    fetchImpl: async () => new Response("invalid-not-json", { status: 200 }),
  });
  await assert.rejects(() => badZaloClient.sendTextMessage("u1", "hi"), /invalid_zalo_response_body/);

  const permanentZaloClient = createZaloOaClient({
    accessToken: FAKE_ZALO_ACCESS_TOKEN,
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: -213, message: "Out of 48h window" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  });
  const permServer = createServer(
    createZaloBotServerHandler({
      zaloAppId: FAKE_ZALO_APP_ID,
      zaloOaSecret: FAKE_ZALO_OA_SECRET,
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      lawClient: createMockLawClient(),
      zalo: permanentZaloClient,
      subscribedUserIds: ["u_expired_48h"],
      nowSeconds: () => 1_765_800_000,
    })
  );
  await new Promise<void>((r) => permServer.listen(0, "127.0.0.1", r));
  try {
    const port = (permServer.address() as AddressInfo).port;
    const permEv: WebhookEvent = {
      event_type: "legal.wiki.stale",
      delivery_id: "01950000-0000-7000-8000-000000000999",
      occurred_at: "2026-12-16T00:00:00Z",
      domains: ["tax"],
    };
    const permBody = JSON.stringify(permEv);
    const permSigned = signWebhookPayload({
      secret: FAKE_LEGAL_WATCH_SECRET,
      rawBody: permBody,
      timestampSec: 1_765_800_000,
      deliveryId: permEv.delivery_id,
    });
    const permRes = await fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...permSigned.headers },
      body: permBody,
    });
    assert.equal(permRes.status, 200);
    const permJson = (await permRes.json()) as { status: string; delivered_count: number };
    assert.equal(permJson.status, "processed");
    assert.equal(permJson.delivered_count, 0);
  } finally {
    await new Promise<void>((r) => permServer.close(() => r()));
  }
});
