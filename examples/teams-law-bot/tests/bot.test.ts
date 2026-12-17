import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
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
  executeLawCommand,
  isValidIsoDate,
  parseCitationInput,
  parseLawCommand,
  redactSecrets,
} from "../src/commands.ts";
import {
  ADAPTIVE_CARD_CONTENT_TYPE,
  ADAPTIVE_CARD_SCHEMA_URL,
  buildLuatAppUrl,
  escapeTeamsMarkdown,
  formatTeamsLegalWatchCard,
  renderTeamsCommandCard,
  sanitizeHttpUrl,
  type TeamsMessagePayload,
} from "../src/format.ts";
import {
  createTeamsBotServerHandler,
  loadBotConfig,
} from "../src/index.ts";
import {
  createDosLawClient,
  DEFAULT_LAW_BASE_URL,
  loadDosLawSdk,
  type LawApiClient,
} from "../src/sdk.ts";
import {
  computeTeamsHmacSignature,
  createTeamsOutgoingWebhookHandler,
  createTeamsWebhookSender,
  extractTeamsCommandText,
  isValidTeamsHmacSecret,
  validateTeamsWebhookUrl,
  verifyTeamsHmacSignature,
  type TeamsWebhookSender,
} from "../src/teams.ts";

const sdk = await loadDosLawSdk();
const DosLawApiError: typeof DosLawApiErrorType = sdk.DosLawApiError;
const { signWebhookPayload, verifyWebhookSignature } = sdk;

const FAKE_DOS_API_KEY = "dos_sk_fake_test_key";
const FAKE_LEGAL_WATCH_SECRET = "whsec_teams_test_secret_1234567";
const FAKE_TEAMS_HMAC_SECRET = randomBytes(32).toString("base64");
const FAKE_TEAMS_INCOMING_WEBHOOK =
  "https://contoso.webhook.office.com/webhookb2/11111111-1111-1111-1111-111111111111@22222222-2222-2222-2222-222222222222/IncomingWebhook/abcdef1234567890/33333333-3333-3333-3333-333333333333";
const FAKE_TEAMS_WORKFLOWS_WEBHOOK =
  "https://prod-01.southeastasia.logic.azure.com:443/workflows/0123456789abcdef/triggers/manual/paths/invoke?api-version=2016-06-01&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=fake_sig_value";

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
        excerpt: "Ký hiệu mẫu số hóa đơn [bảng mẫu] & *phụ lục* theo Điều 10.",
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

function createMockLawClient(partial?: Partial<LawApiClient>): LawApiClient {
  return {
    searchLaws: partial?.searchLaws ?? (async () => makeEvidencePack()),
    checkEffectiveness:
      partial?.checkEffectiveness ?? (async () => makeEffectivenessResponse()),
    verifyCitation:
      partial?.verifyCitation ?? (async () => makeVerifyCitationResponse()),
  };
}

test("Teams Authorization: HMAC <base64> constant-time verification fails closed on tampering and invalid inputs", () => {
  const rawBody = JSON.stringify({
    type: "message",
    id: "msg-1",
    text: "<at>LuatBot</at> /tra hóa đơn điện tử",
  });
  const authHeader = computeTeamsHmacSignature({
    hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
    rawBody,
  });

  assert.match(authHeader, /^HMAC [A-Za-z0-9+/]+=*$/);
  assert.equal(
    verifyTeamsHmacSignature({
      hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
      rawBody,
      headers: { authorization: authHeader },
    }).valid,
    true
  );

  // Case-insensitive scheme and header key
  assert.equal(
    verifyTeamsHmacSignature({
      hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
      rawBody,
      headers: { Authorization: authHeader.replace(/^HMAC/, "hmac") },
    }).valid,
    true
  );

  // Tampered body rejected
  assert.equal(
    verifyTeamsHmacSignature({
      hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
      rawBody: `${rawBody} `,
      headers: { authorization: authHeader },
    }).valid,
    false
  );

  // Wrong secret rejected
  assert.equal(
    verifyTeamsHmacSignature({
      hmacSecretBase64: randomBytes(32).toString("base64"),
      rawBody,
      headers: { authorization: authHeader },
    }).valid,
    false
  );

  // Invalid / too short / all-zero secret fails closed
  assert.equal(isValidTeamsHmacSecret("not-valid-base64!"), false);
  assert.equal(
    isValidTeamsHmacSecret(Buffer.alloc(32, 0).toString("base64")),
    false
  );
  assert.equal(
    isValidTeamsHmacSecret(randomBytes(8).toString("base64")),
    false
  );
  assert.equal(
    verifyTeamsHmacSignature({
      hmacSecretBase64: "",
      rawBody,
      headers: { authorization: authHeader },
    }).valid,
    false
  );

  // Missing, Bearer scheme, malformed base64, or duplicate Authorization header rejected
  for (const headers of [
    {},
    { authorization: "Bearer token123" },
    { authorization: "HMAC not_base64!" },
    { authorization: [authHeader, authHeader] },
  ] as Array<Record<string, string | string[] | undefined>>) {
    assert.equal(
      verifyTeamsHmacSignature({
        hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
        rawBody,
        headers,
      }).valid,
      false
    );
  }
});

test("Teams mention extraction, command parsing, SSRF webhook validation, and secret redaction work cleanly", () => {
  assert.equal(
    extractTeamsCommandText({
      text: "<at>LuatBot</at> /tra hóa đơn điện tử",
      entities: [{ type: "mention", text: "<at>LuatBot</at>" }],
    }),
    "/tra hóa đơn điện tử"
  );

  assert.equal(
    extractTeamsCommandText({
      textFormat: "html",
      entities: [null as unknown as { type: string }],
      text: "<p><at>LuatBot</at>&nbsp;/xacminh Điều 10 123/2020/NĐ-CP | Thuế &lt; 10% &amp;lt;literal&amp;gt;</p>",
    }),
    "/xacminh Điều 10 123/2020/NĐ-CP | Thuế < 10% &lt;literal&gt;"
  );

  assert.deepEqual(
    parseCitationInput("Điều 2 Quyết định 123/QĐ-TTg", "2026-01-15"),
    {
      claim_text: "Điều 2 Quyết định 123/QĐ-TTg",
      cited_doc_number: "123/QĐ-TTg",
      cited_article: "Điều 2",
      as_of_date: "2026-01-15",
    }
  );
  assert.doesNotThrow(() => buildLuatAppUrl(`${"a".repeat(199)}🚨`));

  assert.deepEqual(parseLawCommand("/tra hóa đơn điện tử", { requireSlash: true }), {
    command: "tra",
    args: "hóa đơn điện tử",
    recognized: true,
  });
  assert.deepEqual(
    parseLawCommand("hóa đơn điện tử", { requireSlash: true }),
    {
      command: "",
      args: "hóa đơn điện tử",
      recognized: false,
    }
  );
  assert.deepEqual(
    parseCitationInput("Điều 10 123/2020/NĐ-CP | Hóa đơn phải có chữ ký số", "2026-01-15"),
    {
      claim_text: "Hóa đơn phải có chữ ký số",
      cited_doc_number: "123/2020/NĐ-CP",
      cited_article: "Điều 10",
      as_of_date: "2026-01-15",
    }
  );
  assert.equal(isValidIsoDate("2026-07-01"), true);
  assert.equal(isValidIsoDate("2026-02-30"), false);

  // SSRF validation on Teams Incoming Webhook & Workflows URLs
  assert.equal(
    validateTeamsWebhookUrl(FAKE_TEAMS_INCOMING_WEBHOOK),
    FAKE_TEAMS_INCOMING_WEBHOOK
  );
  assert.ok(validateTeamsWebhookUrl(FAKE_TEAMS_WORKFLOWS_WEBHOOK));
  assert.ok(
    validateTeamsWebhookUrl(
      "https://default123.01.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/abc/triggers/manual/paths/invoke?api-version=1"
    )
  );
  assert.equal(
    validateTeamsWebhookUrl(
      "http://contoso.webhook.office.com/webhookb2/abc"
    ),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl("https://169.254.169.254/latest/meta-data"),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl("https://127.0.0.1/webhookb2/abc"),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl("https://evil.example/webhookb2/abc"),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl(
      "https://user:pass@contoso.webhook.office.com/webhookb2/abc"
    ),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl(
      "https://contoso.webhook.office.com:8443/webhookb2/abc"
    ),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl(
      "https://contoso.webhook.office.com/other/path"
    ),
    null
  );
  assert.equal(
    validateTeamsWebhookUrl(
      "https://contoso.webhook.office.com/webhookb2/../other"
    ),
    null
  );

  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);
  assert.equal(escapeTeamsMarkdown("*a* [b](c)"), "\\*a\\* \\[b\\]\\(c\\)");

  const hmacDigest = randomBytes(32).toString("base64");
  const authSig = `HMAC ${hmacDigest}`;
  const redacted = redactSecrets(
    `key=${FAKE_DOS_API_KEY} url=${FAKE_TEAMS_WORKFLOWS_WEBHOOK} auth=${authSig}`,
    [FAKE_DOS_API_KEY, FAKE_TEAMS_WORKFLOWS_WEBHOOK, FAKE_TEAMS_HMAC_SECRET]
  );
  assert.ok(!redacted.includes(FAKE_DOS_API_KEY));
  assert.ok(!redacted.includes("fake_sig_value"));
  assert.ok(!redacted.includes(hmacDigest));
  assert.ok(redacted.includes("HMAC [REDACTED]"));
});

test("Adaptive Card v1.4 formatters handle all 5 Legal Watch events and Teams payload bounds", () => {
  const events: WebhookEvent[] = [
    {
      event_type: "legal.document.published",
      delivery_id: "01950000-0000-7000-8000-000000000201",
      occurred_at: "2026-12-10T02:00:00Z",
      doc_uri: "vn/nd/2026/254-nd-cp",
      doc_number: "254/2026/NĐ-CP",
      domains: ["tax", "e-invoices"],
      effective_from: "2026-07-01",
      preliminary: true,
      summary: "Nghị định mới quy định về hóa đơn điện tử [mẫu mới].",
    },
    {
      event_type: "legal.document.amended",
      delivery_id: "01950000-0000-7000-8000-000000000202",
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
      delivery_id: "01950000-0000-7000-8000-000000000203",
      occurred_at: "2026-12-10T02:10:00Z",
      doc_uri: "vn/tt/2021/78-2021-tt-btc",
      doc_number: "78/2021/TT-BTC",
      domains: ["tax"],
      effective_from: "2026-07-01",
      preliminary: false,
    },
    {
      event_type: "legal.wiki.stale",
      delivery_id: "01950000-0000-7000-8000-000000000204",
      occurred_at: "2026-12-10T02:15:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      domains: ["tax"],
      preliminary: true,
      summary: "Wiki page stale.",
    },
    {
      event_type: "legal.obligation.impacted",
      delivery_id: "01950000-0000-7000-8000-000000000205",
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
    const msg = formatTeamsLegalWatchCard(ev, ev.delivery_id);
    assert.equal(msg.type, "message");
    assert.equal(msg.attachments[0].contentType, ADAPTIVE_CARD_CONTENT_TYPE);
    assert.equal(msg.attachments[0].content.$schema, ADAPTIVE_CARD_SCHEMA_URL);
    assert.equal(msg.attachments[0].content.type, "AdaptiveCard");
    assert.equal(msg.attachments[0].content.version, "1.4");
    assert.ok(JSON.stringify(msg).includes(ev.delivery_id));
    assert.ok(JSON.stringify(msg).includes("https://luat.app"));
  }

  const publishedMsg = formatTeamsLegalWatchCard(
    events[0]!,
    events[0]!.delivery_id
  );
  const bodyTexts = publishedMsg.attachments[0].content.body
    .filter((b): b is { type: "TextBlock"; text: string } => b.type === "TextBlock")
    .map((b) => b.text)
    .join("\n");
  assert.ok(bodyTexts.includes("\\[mẫu mới\\]"));

  const impactedMsg = formatTeamsLegalWatchCard(
    events[4]!,
    events[4]!.delivery_id
  );
  assert.ok(JSON.stringify(impactedMsg).includes("sme, hkd"));
  assert.ok(JSON.stringify(impactedMsg).includes("Đã kiểm chứng Gold"));
});

test("unified HTTP server handles Teams Outgoing Webhook, Adaptive Card v1.4, Legal Watch retry/idempotency/replay, 401, and 413", async () => {
  let nowSec = 1_765_800_000;
  let failTeamsWebhookOnce = true;
  const sentCards: TeamsMessagePayload[] = [];

  const teamsSender: TeamsWebhookSender = {
    async sendAdaptiveCard(payload) {
      if (failTeamsWebhookOnce) {
        failTeamsWebhookOnce = false;
        throw new Error("Transient Teams webhook failure");
      }
      sentCards.push(payload);
    },
  };

  const handler = createTeamsBotServerHandler({
    dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
    verifyWebhookSignature,
    teamsOutgoingHmacSecret: FAKE_TEAMS_HMAC_SECRET,
    lawClient: createMockLawClient(),
    teamsSender,
    nowSeconds: () => nowSec,
    getTodayIsoDate: () => "2026-01-15",
  });

  const server = createServer(handler);
  await new Promise<void>((resolveListen) =>
    server.listen(0, "127.0.0.1", resolveListen)
  );

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    // Health check & routing
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    assert.equal((await fetch(`${base}/unknown`, { method: "POST" })).status, 404);
    assert.equal(
      (await fetch(`${base}/teams/messages`, { method: "GET" })).status,
      405
    );

    // 1. Teams Outgoing Webhook rejects bad HMAC with 401
    const badBody = JSON.stringify({
      type: "message",
      text: "<at>LuatBot</at> /tra thuế",
    });
    const badTeams = await fetch(`${base}/teams/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `HMAC ${Buffer.alloc(32, 0).toString("base64")}`,
      },
      body: badBody,
    });
    assert.equal(badTeams.status, 401);

    // 2. Valid HMAC commands: /help, /tra, /hieuluc, /xacminh, unknown, guide
    let msgIdx = 0;
    for (const [text, expectedSnippet] of [
      ["<at>LuatBot</at> /help", "/tra"],
      ["<at>LuatBot</at> /tra hóa đơn điện tử", "123/2020/NĐ-CP"],
      [
        "<at>LuatBot</at> /hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01",
        "Còn hiệu lực",
      ],
      ["<at>LuatBot</at> /hieuluc 123/2020/NĐ-CP", "Còn hiệu lực"],
      ["<at>LuatBot</at> /hieuluc 123/2020/NĐ-CP 2026-02-30", "Ngày tra cứu không hợp lệ"],
      ["<at>LuatBot</at> /xacminh Điều 10 123/2020/NĐ-CP", "ĐÃ XÁC MINH"],
      ["<at>LuatBot</at> /unknown_cmd", "chưa được hỗ trợ"],
      ["<at>LuatBot</at> xin chào", "Hướng dẫn tra cứu nhanh"],
    ] as const) {
      msgIdx++;
      const payload = JSON.stringify({
        type: "message",
        id: `1765800000000-${msgIdx}`,
        timestamp: new Date(nowSec * 1000).toISOString(),
        text,
      });
      const auth = computeTeamsHmacSignature({
        hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
        rawBody: payload,
      });
      const res = await fetch(`${base}/teams/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: auth,
        },
        body: payload,
      });
      assert.equal(res.status, 200);
      const cardMsg = (await res.json()) as TeamsMessagePayload;
      assert.equal(cardMsg.type, "message");
      assert.equal(
        cardMsg.attachments[0].contentType,
        ADAPTIVE_CARD_CONTENT_TYPE
      );
      assert.equal(cardMsg.attachments[0].content.version, "1.4");
      assert.ok(JSON.stringify(cardMsg).includes(expectedSnippet), text);
    }

    // Missing or stale activity.timestamp rejected with 401
    for (const badTsPayload of [
      { type: "message", id: "msg-missing-ts", text: "<at>LuatBot</at> /tra thuế" },
      {
        type: "message",
        id: "msg-stale-1",
        timestamp: new Date((nowSec - 301) * 1000).toISOString(),
        text: "<at>LuatBot</at> /tra thuế",
      },
    ]) {
      const badTsBody = JSON.stringify(badTsPayload);
      const badTsRes = await fetch(`${base}/teams/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: computeTeamsHmacSignature({
            hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
            rawBody: badTsBody,
          }),
        },
        body: badTsBody,
      });
      assert.equal(badTsRes.status, 401);
    }

    // 3. Strict 1 MiB body cap (413)
    const oversized = JSON.stringify({ padding: "x".repeat(1024 * 1024 + 64) });
    assert.equal(
      (
        await fetch(`${base}/teams/messages`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: oversized,
        })
      ).status,
      413
    );
    assert.equal(
      (
        await fetch(`${base}/webhooks/dos-law`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: oversized,
        })
      ).status,
      413
    );

    // 4. Legal Watch webhook: failure retry, idempotency, replay rejection
    const watchEvent: WebhookEvent = {
      event_type: "legal.obligation.impacted",
      delivery_id: "01950000-0000-7000-8000-000000000801",
      occurred_at: "2026-12-16T01:00:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      doc_number: "123/2020/NĐ-CP",
      domains: ["tax", "e-invoices"],
      effective_from: "2026-07-01",
      affected_entity_profiles: ["sme", "hkd"],
      gold_verified: true,
    };
    const watchBody = JSON.stringify(watchEvent);
    const signedWatch = signWebhookPayload({
      secret: FAKE_LEGAL_WATCH_SECRET,
      rawBody: watchBody,
      timestampSec: nowSec,
      deliveryId: watchEvent.delivery_id,
    });

    const w1 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(w1.status, 500);
    assert.equal(sentCards.length, 0);

    const w2 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(w2.status, 200);
    assert.equal(((await w2.json()) as { status: string }).status, "processed");
    assert.equal(sentCards.length, 1);

    const w3 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(w3.status, 200);
    assert.equal(((await w3.json()) as { status: string }).status, "duplicate");
    assert.equal(sentCards.length, 1);

    nowSec += 301;
    const wExpired = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(wExpired.status, 401);
    assert.equal(
      ((await wExpired.json()) as { error: string }).error,
      "WEBHOOK_REPLAY_EXPIRED"
    );
  } finally {
    await new Promise<void>((resolveClose) =>
      server.close(() => resolveClose())
    );
  }
});

test("Teams outbound sender (redirect:error), concurrent in_progress 409, API error redaction, and loadBotConfig work offline", async () => {
  // Outbound webhook sender enforces redirect: "error", handles delivery failure body, and redacts URL
  const calls: Array<{
    url: string;
    redirect: string | undefined;
    body: string;
  }> = [];
  let mode: "ok" | "text_error" | "http_error" = "ok";

  const sender = createTeamsWebhookSender({
    webhookUrl: FAKE_TEAMS_WORKFLOWS_WEBHOOK,
    fetchImpl: async (input, init) => {
      calls.push({
        url: String(input),
        redirect: init?.redirect,
        body: typeof init?.body === "string" ? init.body : "",
      });
      if (mode === "text_error") {
        return new Response(
          `Webhook message delivery failed with error: bad card (${FAKE_TEAMS_WORKFLOWS_WEBHOOK})`,
          { status: 200 }
        );
      }
      if (mode === "http_error") {
        return new Response(`Denied ${FAKE_TEAMS_WORKFLOWS_WEBHOOK}`, {
          status: 403,
        });
      }
      return new Response("", { status: 202 });
    },
  });

  const sampleCard = formatTeamsLegalWatchCard(
    {
      event_type: "legal.wiki.stale",
      delivery_id: "01950000-0000-7000-8000-000000000299",
      occurred_at: "2026-12-10T02:15:00Z",
      domains: ["tax"],
    },
    "01950000-0000-7000-8000-000000000299"
  );

  await sender.sendAdaptiveCard(sampleCard);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0]!.url,
    validateTeamsWebhookUrl(FAKE_TEAMS_WORKFLOWS_WEBHOOK)
  );
  assert.equal(calls[0]!.redirect, "error");

  mode = "text_error";
  await assert.rejects(
    () => sender.sendAdaptiveCard(sampleCard),
    (err: Error) => !err.message.includes("fake_sig_value")
  );

  mode = "http_error";
  await assert.rejects(
    () => sender.sendAdaptiveCard(sampleCard),
    (err: Error) => !err.message.includes("fake_sig_value")
  );

  assert.throws(() =>
    createTeamsWebhookSender({ webhookUrl: "https://127.0.0.1/hook" })
  );

  // Concurrent duplicate delivery_id returns 409 in_progress,
  // and onEvent error retry does not duplicate Teams post
  let releaseWebhook!: () => void;
  const webhookGate = new Promise<void>((r) => {
    releaseWebhook = r;
  });
  let forwardCount = 0;
  let failOnEventOnce = true;
  const nowSec = 1_765_800_000;
  const slowServer = createServer(
    createTeamsBotServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      teamsOutgoingHmacSecret: FAKE_TEAMS_HMAC_SECRET,
      lawClient: createMockLawClient(),
      nowSeconds: () => nowSec,
      teamsSender: {
        async sendAdaptiveCard() {
          forwardCount++;
          await webhookGate;
        },
      },
      async onLegalWatchEvent() {
        if (failOnEventOnce) {
          failOnEventOnce = false;
          throw new Error("Callback transient failure");
        }
      },
    })
  );
  await new Promise<void>((r) => slowServer.listen(0, "127.0.0.1", r));
  try {
    const port = (slowServer.address() as AddressInfo).port;
    const ev: WebhookEvent = {
      event_type: "legal.document.published",
      delivery_id: "01950000-0000-7000-8000-000000000888",
      occurred_at: "2026-12-16T01:00:00Z",
      domains: ["tax"],
    };
    const body = JSON.stringify(ev);
    const signed = signWebhookPayload({
      secret: FAKE_LEGAL_WATCH_SECRET,
      rawBody: body,
      timestampSec: nowSec,
      deliveryId: ev.delivery_id,
    });

    const p1 = fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body,
    });
    await new Promise((r) => setTimeout(r, 20));
    const r2 = await fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body,
    });
    assert.equal(r2.status, 409);
    assert.equal(((await r2.json()) as { status: string }).status, "in_progress");
    releaseWebhook();
    assert.equal((await p1).status, 500);
    assert.equal(forwardCount, 1);

    const r3 = await fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body,
    });
    assert.equal(r3.status, 200);
    assert.equal(forwardCount, 1);
  } finally {
    await new Promise<void>((r) => slowServer.close(() => r()));
  }

  // Search heading escapes user-provided Markdown links and redacts secrets BEFORE Markdown escaping
  const escapedSearchCard = renderTeamsCommandCard({
    kind: "search",
    query: "[phishing](https://evil.example) thuế",
    pack: makeEvidencePack(),
  });
  const searchHeading = escapedSearchCard.attachments[0].content.body[0];
  assert.equal(searchHeading?.type, "TextBlock");
  if (searchHeading?.type === "TextBlock") {
    assert.ok(searchHeading.text.includes("\\[phishing\\]\\(https://evil.example\\)"));
  }

  const verifWithSecret = renderTeamsCommandCard(
    {
      kind: "verification",
      rawInput: `Điều 10 123/2020/NĐ-CP | key=${FAKE_DOS_API_KEY}`,
      result: makeVerifyCitationResponse(),
    },
    [FAKE_DOS_API_KEY]
  );
  const verifSerialized = JSON.stringify(verifWithSecret);
  assert.ok(!verifSerialized.includes("fake_test_key"));
  assert.ok(!verifSerialized.includes("fake\\_test\\_key"));

  // Article-level hieuluc checks /art-10 and rejects malformed date suffixes
  let checkedUri = "";
  await executeLawCommand(parseLawCommand("/hieuluc Điều 10 123/2020/NĐ-CP"), {
    lawClient: createMockLawClient({
      async checkEffectiveness(p) {
        checkedUri = p.doc_uri_or_node_uri;
        return makeEffectivenessResponse({ uri: checkedUri });
      },
    }),
  });
  assert.equal(checkedUri, "vn/nd/2020/123-nd-cp/art-10");

  const malformedDate = await executeLawCommand(
    parseLawCommand("/hieuluc 123/2020/NĐ-CP 2021-2-01"),
    { lawClient: createMockLawClient() }
  );
  assert.equal(malformedDate.kind, "invalid_date");

  // API error redaction
  const logs: string[] = [];
  const errOutcome = await executeLawCommand(parseLawCommand("/tra thuế"), {
    lawClient: createMockLawClient({
      async searchLaws() {
        throw new DosLawApiError(
          `Failed ${FAKE_DOS_API_KEY}`,
          403,
          undefined,
          "AI_DISABLED"
        );
      },
    }),
    secrets: [FAKE_DOS_API_KEY],
    onError: (m) => logs.push(m),
  });
  const errCard = renderTeamsCommandCard(errOutcome, [FAKE_DOS_API_KEY]);
  assert.ok(!JSON.stringify(errCard).includes(FAKE_DOS_API_KEY));
  assert.ok(!logs[0]!.includes(FAKE_DOS_API_KEY));

  // loadBotConfig validation & placeholder rejection
  const cfg = loadBotConfig({
    DOS_API_KEY: FAKE_DOS_API_KEY,
    DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
    TEAMS_OUTGOING_HMAC_SECRET: FAKE_TEAMS_HMAC_SECRET,
    TEAMS_WEBHOOK_URL: FAKE_TEAMS_INCOMING_WEBHOOK,
  });
  assert.equal(cfg.dosLawBaseUrl, DEFAULT_LAW_BASE_URL);
  assert.equal(cfg.teamsWebhookPath, "/teams/messages");
  assert.equal(cfg.dosLegalWebhookPath, "/webhooks/dos-law");

  for (const badEnv of [
    {
      DOS_API_KEY: "dos_sk_replace_me",
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      TEAMS_OUTGOING_HMAC_SECRET: FAKE_TEAMS_HMAC_SECRET,
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: "whsec_replace_with_at_least_16_chars",
      TEAMS_OUTGOING_HMAC_SECRET: FAKE_TEAMS_HMAC_SECRET,
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      TEAMS_OUTGOING_HMAC_SECRET: Buffer.alloc(32, 0).toString("base64"),
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      TEAMS_OUTGOING_HMAC_SECRET: "not-valid-base64",
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      TEAMS_OUTGOING_HMAC_SECRET: FAKE_TEAMS_HMAC_SECRET,
      TEAMS_WEBHOOK_URL: "http://169.254.169.254/latest",
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      TEAMS_OUTGOING_HMAC_SECRET: FAKE_TEAMS_HMAC_SECRET,
      TEAMS_WEBHOOK_URL:
        "https://contoso.webhook.office.com/webhookb2/00000000-0000-0000-0000-000000000001@00000000-0000-0000-0000-000000000002/IncomingWebhook/replace_with_webhook_id/00000000-0000-0000-0000-000000000003",
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      TEAMS_OUTGOING_HMAC_SECRET: FAKE_TEAMS_HMAC_SECRET,
      PORT: "8080abc",
    },
  ]) {
    assert.throws(() => loadBotConfig(badEnv));
  }

  // Real DosLawClient constructor offline check
  const client = await createDosLawClient({
    apiKey: FAKE_DOS_API_KEY,
    baseUrl: DEFAULT_LAW_BASE_URL,
    fetch: async () => new Response("{}", { status: 200 }),
  });
  assert.equal(typeof client.searchLaws, "function");

  // Teams 4s deadline timeout returns timeout card WITHOUT poisoning activity.id cache
  let slowOnce = true;
  const timeoutHandler = createTeamsOutgoingWebhookHandler({
    hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
    commandTimeoutMs: 25,
    nowSeconds: () => nowSec,
    lawClient: createMockLawClient({
      async searchLaws() {
        if (slowOnce) {
          slowOnce = false;
          await new Promise((r) => setTimeout(r, 80));
        }
        return makeEvidencePack();
      },
    }),
  });
  const timeoutServer = createServer(timeoutHandler);
  await new Promise<void>((r) => timeoutServer.listen(0, "127.0.0.1", r));
  try {
    const port = (timeoutServer.address() as AddressInfo).port;
    const body = JSON.stringify({
      type: "message",
      id: "msg-timeout-retry",
      timestamp: new Date(nowSec * 1000).toISOString(),
      text: "<at>LuatBot</at> /tra thuế",
    });
    const auth = computeTeamsHmacSignature({
      hmacSecretBase64: FAKE_TEAMS_HMAC_SECRET,
      rawBody: body,
    });
    const rTimeout = await fetch(`http://127.0.0.1:${port}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: auth },
      body,
    });
    assert.equal(rTimeout.status, 200);
    assert.ok((await rTimeout.text()).includes("vượt quá giới hạn phản hồi 5 giây"));

    // Retry with same activity.id succeeds (timeout response was NOT cached)
    const rRetry = await fetch(`http://127.0.0.1:${port}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: auth },
      body,
    });
    assert.equal(rRetry.status, 200);
    assert.ok((await rRetry.text()).includes("123/2020/NĐ-CP"));
  } finally {
    await new Promise<void>((r) => timeoutServer.close(() => r()));
  }
});
