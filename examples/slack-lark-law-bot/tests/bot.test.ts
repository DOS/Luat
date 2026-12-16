import assert from "node:assert/strict";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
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
  parseCitationInput,
  parseLawCommand,
  redactSecrets,
} from "../src/commands.ts";
import {
  escapeSlackMrkdwn,
  formatLarkLegalWatchCard,
  formatSlackLegalWatchPayload,
  renderLarkCommandCard,
  renderSlackCommandPayload,
  sanitizeHttpUrl,
  type LarkInteractiveCardPayload,
  type SlackBlockKitPayload,
} from "../src/format.ts";
import {
  createSlackLarkServerHandler,
  loadBotConfig,
} from "../src/index.ts";
import {
  computeLarkCustomBotSign,
  computeLarkEventSignature,
  createLarkClient,
  verifyLarkWebhookRequest,
  type LarkInteractiveSender,
  type LarkWebhookAlertSender,
} from "../src/lark.ts";
import {
  createDosLawClient,
  DEFAULT_LAW_BASE_URL,
  loadDosLawSdk,
  type LawApiClient,
} from "../src/sdk.ts";
import {
  computeSlackSignature,
  createSlackAlertSender,
  isAllowedSlackResponseUrl,
  parseSlackSlashCommand,
  verifySlackSignature,
  type SlackAlertSender,
} from "../src/slack.ts";

const sdk = await loadDosLawSdk();
const DosLawApiError: typeof DosLawApiErrorType = sdk.DosLawApiError;
const { signWebhookPayload, verifyWebhookSignature } = sdk;

const FAKE_DOS_API_KEY = "dos_sk_fake_test_key";
const FAKE_LEGAL_WATCH_SECRET = "whsec_slack_lark_test_secret_12345";
const FAKE_SLACK_SIGNING_SECRET = "slack_signing_secret_test_only_123";
const FAKE_SLACK_BOT_TOKEN = "xoxb-000000000000-test-bot-token";
const FAKE_LARK_VERIFICATION_TOKEN = "lark_verify_token_test_123";
const FAKE_LARK_ENCRYPT_KEY = "lark_encrypt_key_test_123456";
const FAKE_LARK_APP_ID = "cli_test_app_123";
const FAKE_LARK_APP_SECRET = "lark_app_secret_test_123";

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
          "Ký hiệu mẫu số hóa đơn <bảng mẫu> & phụ lục theo Điều 10.",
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

function encryptLarkPayload(obj: unknown, encryptKey: string): string {
  const key = createHash("sha256").update(encryptKey, "utf8").digest();
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-cbc", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(obj), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, ciphertext]).toString("base64");
}

test("Slack X-Slack-Signature & ±5-min timestamp verification works and fails closed", () => {
  const nowSec = 1_765_800_000;
  const rawBody = new URLSearchParams({
    command: "/luat",
    text: "tra hóa đơn điện tử",
    user_id: "U123",
  }).toString();
  const validSig = computeSlackSignature({
    signingSecret: FAKE_SLACK_SIGNING_SECRET,
    timestamp: nowSec,
    rawBody,
  });

  assert.match(validSig, /^v0=[0-9a-f]{64}$/);
  assert.equal(
    verifySlackSignature({
      signingSecret: FAKE_SLACK_SIGNING_SECRET,
      rawBody,
      headers: {
        "x-slack-signature": validSig,
        "x-slack-request-timestamp": String(nowSec),
      },
      nowSeconds: nowSec + 120,
    }).valid,
    true
  );

  // Tampered body rejected
  assert.equal(
    verifySlackSignature({
      signingSecret: FAKE_SLACK_SIGNING_SECRET,
      rawBody: `${rawBody}&extra=1`,
      headers: {
        "x-slack-signature": validSig,
        "x-slack-request-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );

  // Replay older than 5 minutes (301s) rejected
  const expired = verifySlackSignature({
    signingSecret: FAKE_SLACK_SIGNING_SECRET,
    rawBody,
    headers: {
      "x-slack-signature": validSig,
      "x-slack-request-timestamp": String(nowSec),
    },
    nowSeconds: nowSec + 301,
  });
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, "timestamp_outside_tolerance");

  // Missing signing secret fails closed
  assert.equal(
    verifySlackSignature({
      signingSecret: "",
      rawBody,
      headers: {
        "x-slack-signature": validSig,
        "x-slack-request-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );

  // Duplicate signature header rejected
  assert.equal(
    verifySlackSignature({
      signingSecret: FAKE_SLACK_SIGNING_SECRET,
      rawBody,
      headers: {
        "x-slack-signature": [validSig, validSig],
        "x-slack-request-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );
});

test("Lark verification supports Verification Token, X-Lark-Signature, AES-256-CBC decryption, and fails closed", () => {
  const nowSec = 1_765_800_000;
  const challengePayload = {
    challenge: "challenge_xyz_999",
    token: FAKE_LARK_VERIFICATION_TOKEN,
    type: "url_verification",
  };
  const rawPlain = JSON.stringify(challengePayload);

  // Verification token only mode
  const tokenOk = verifyLarkWebhookRequest({
    verificationToken: FAKE_LARK_VERIFICATION_TOKEN,
    rawBody: rawPlain,
    headers: {},
    nowSeconds: nowSec,
  });
  assert.equal(tokenOk.valid, true);

  const badToken = verifyLarkWebhookRequest({
    verificationToken: FAKE_LARK_VERIFICATION_TOKEN,
    rawBody: JSON.stringify({ ...challengePayload, token: "wrong" }),
    headers: {},
    nowSeconds: nowSec,
  });
  assert.equal(badToken.valid, false);
  assert.equal(badToken.statusCode, 401);

  // Encrypt Key + X-Lark-Signature + AES-256-CBC encrypted body
  const encryptedBody = JSON.stringify({
    encrypt: encryptLarkPayload(challengePayload, FAKE_LARK_ENCRYPT_KEY),
  });
  const nonce = "nonce_abc_123";
  const larkSig = computeLarkEventSignature({
    timestamp: nowSec,
    nonce,
    encryptKey: FAKE_LARK_ENCRYPT_KEY,
    rawBody: encryptedBody,
  });

  const encOk = verifyLarkWebhookRequest({
    verificationToken: FAKE_LARK_VERIFICATION_TOKEN,
    encryptKey: FAKE_LARK_ENCRYPT_KEY,
    rawBody: encryptedBody,
    headers: {
      "x-lark-request-timestamp": String(nowSec),
      "x-lark-request-nonce": nonce,
      "x-lark-signature": larkSig,
    },
    nowSeconds: nowSec + 10,
  });
  assert.equal(encOk.valid, true);
  if (encOk.valid) {
    assert.equal(encOk.payload.challenge, "challenge_xyz_999");
  }

  // Expired Lark timestamp (> 5 min) rejected
  const encExpired = verifyLarkWebhookRequest({
    encryptKey: FAKE_LARK_ENCRYPT_KEY,
    rawBody: encryptedBody,
    headers: {
      "x-lark-request-timestamp": String(nowSec),
      "x-lark-request-nonce": nonce,
      "x-lark-signature": larkSig,
    },
    nowSeconds: nowSec + 305,
  });
  assert.equal(encExpired.valid, false);

  // Fails closed when neither verificationToken nor encryptKey is set
  const noCreds = verifyLarkWebhookRequest({
    rawBody: rawPlain,
    headers: {},
    nowSeconds: nowSec,
  });
  assert.equal(noCreds.valid, false);
  assert.equal(noCreds.statusCode, 401);

  // Encrypted url_verification challenge succeeds WITHOUT X-Lark-Signature headers (Lark setup handshake)
  const encChallengeNoSig = verifyLarkWebhookRequest({
    encryptKey: FAKE_LARK_ENCRYPT_KEY,
    rawBody: encryptedBody,
    headers: {},
    nowSeconds: nowSec,
  });
  assert.equal(encChallengeNoSig.valid, true);
  if (encChallengeNoSig.valid) {
    assert.equal(encChallengeNoSig.payload.challenge, "challenge_xyz_999");
  }

  // Plaintext url_verification without token or signature fails closed when only encryptKey is set
  const plainNoAuth = verifyLarkWebhookRequest({
    encryptKey: FAKE_LARK_ENCRYPT_KEY,
    rawBody: JSON.stringify({ type: "url_verification", challenge: "fake" }),
    headers: {},
    nowSeconds: nowSec,
  });
  assert.equal(plainNoAuth.valid, false);
  assert.equal(plainNoAuth.statusCode, 401);
});

test("command parser, citation parser, escaping, SSRF URL checks, and secret redaction work cleanly", async () => {
  assert.deepEqual(parseLawCommand("tra hóa đơn điện tử"), {
    command: "tra",
    args: "hóa đơn điện tử",
    recognized: true,
  });
  assert.deepEqual(parseLawCommand("@_user_1 /luat hieuluc vn/nd/2020/123-nd-cp 2026-07-01"), {
    command: "hieuluc",
    args: "vn/nd/2020/123-nd-cp 2026-07-01",
    recognized: true,
  });
  assert.deepEqual(
    parseCitationInput("Điều 10 123/2020/NĐ-CP | Hóa đơn phải có chữ ký số", "2026-01-15"),
    {
      claim_text: "Hóa đơn phải có chữ ký số",
      cited_doc_number: "123/2020/NĐ-CP",
      cited_article: "Điều 10",
      as_of_date: "2026-01-15",
    }
  );

  assert.equal(escapeSlackMrkdwn("A < B & C > D"), "A &lt; B &amp; C &gt; D");
  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);
  assert.equal(
    isAllowedSlackResponseUrl("https://hooks.slack.com/commands/T1/B1/abc"),
    "https://hooks.slack.com/commands/T1/B1/abc"
  );
  assert.equal(isAllowedSlackResponseUrl("http://169.254.169.254/latest"), null);

  const parsedSlash = parseSlackSlashCommand(
    "command=%2Fluat&text=tra+thu%E1%BA%BF+GTGT&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2F1"
  );
  assert.equal(parsedSlash.command, "/luat");
  assert.equal(parsedSlash.text, "tra thuế GTGT");

  const leaked = `Bearer ${FAKE_DOS_API_KEY} token=${FAKE_SLACK_BOT_TOKEN} secret=${FAKE_SLACK_SIGNING_SECRET}`;
  const redacted = redactSecrets(leaked, [
    FAKE_DOS_API_KEY,
    FAKE_SLACK_BOT_TOKEN,
    FAKE_SLACK_SIGNING_SECRET,
  ]);
  assert.ok(!redacted.includes(FAKE_DOS_API_KEY));
  assert.ok(!redacted.includes(FAKE_SLACK_BOT_TOKEN));
  assert.ok(!redacted.includes(FAKE_SLACK_SIGNING_SECRET));

  // Verify API error redaction in executeLawCommand
  const logs: string[] = [];
  const errOutcome = await executeLawCommand(parseLawCommand("tra thuế"), {
    lawClient: createMockLawClient({
      searchLaws: async () => {
        throw new DosLawApiError(
          `Failed with ${FAKE_DOS_API_KEY}`,
          403,
          undefined,
          "AI_DISABLED"
        );
      },
    }),
    secrets: [FAKE_DOS_API_KEY],
    onError: (msg) => logs.push(msg),
  });
  assert.equal(errOutcome.kind, "error");
  if (errOutcome.kind === "error") {
    assert.equal(errOutcome.code, "AI_DISABLED");
  }
  assert.ok(!logs[0]!.includes(FAKE_DOS_API_KEY));
});

test("Slack Block Kit and Lark Interactive Card formatters handle all 5 Legal Watch events", () => {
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
      summary: "Nghị định mới quy định về hóa đơn điện tử <mẫu mới>.",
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
      summary: "Wiki page stale.",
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
    const slack = formatSlackLegalWatchPayload(ev, ev.delivery_id);
    assert.ok(slack.blocks.length >= 3 && slack.blocks.length <= 50);
    assert.equal(slack.blocks[0]!.type, "header");
    assert.ok(JSON.stringify(slack).includes(ev.delivery_id));
    assert.ok(JSON.stringify(slack).includes("https://luat.app"));

    const lark = formatLarkLegalWatchCard(ev, ev.delivery_id);
    assert.equal(lark.msg_type, "interactive");
    assert.ok(lark.card.elements.length >= 3);
    assert.ok(JSON.stringify(lark).includes(ev.delivery_id));
    assert.ok(JSON.stringify(lark).includes("https://luat.app"));
  }

  const slackPublished = JSON.stringify(
    formatSlackLegalWatchPayload(events[0]!, events[0]!.delivery_id)
  );
  assert.ok(slackPublished.includes("&lt;mẫu mới&gt;"));

  const larkImpacted = formatLarkLegalWatchCard(events[4]!, events[4]!.delivery_id);
  assert.equal(larkImpacted.card.header.template, "red");
  assert.ok(JSON.stringify(larkImpacted).includes("123/2020/NĐ-CP"));
  assert.ok(JSON.stringify(larkImpacted).includes("sme, hkd"));
});

test("unified HTTP server handles Slack /luat, Lark challenge/events, Legal Watch replay/dedup/partial-retry, 401, and 413", async () => {
  let nowSec = 1_765_800_000;
  let failLarkOnce = true;

  const slackAlerts: SlackBlockKitPayload[] = [];
  const larkAlerts: LarkInteractiveCardPayload[] = [];
  const larkReplies: Array<{ messageId: string; card: LarkInteractiveCardPayload }> = [];

  const slackAlertSender: SlackAlertSender = {
    async sendBlockKitMessage(payload) {
      slackAlerts.push(payload);
    },
  };
  const larkWebhookSender: LarkWebhookAlertSender = {
    async sendCardAlert(card) {
      if (failLarkOnce) {
        failLarkOnce = false;
        throw new Error("Transient Lark webhook failure");
      }
      larkAlerts.push(card);
    },
  };
  const larkReplySender: LarkInteractiveSender = {
    async replyMessage(messageId, card) {
      larkReplies.push({ messageId, card });
    },
  };

  const handler = createSlackLarkServerHandler({
    dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
    verifyWebhookSignature,
    slackSigningSecret: FAKE_SLACK_SIGNING_SECRET,
    larkVerificationToken: FAKE_LARK_VERIFICATION_TOKEN,
    lawClient: createMockLawClient(),
    slackAlertSender,
    larkReplySender,
    larkWebhookSender,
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
    assert.equal((await fetch(`${base}/nope`, { method: "POST" })).status, 404);
    assert.equal((await fetch(`${base}/slack/commands`, { method: "GET" })).status, 405);

    // 1. Slack /luat commands (invalid signature -> 401, valid /luat tra, /luat hieuluc, /luat xacminh -> 200 Block Kit)
    const slackTraBody = new URLSearchParams({
      command: "/luat",
      text: "tra hóa đơn điện tử",
    }).toString();
    const badSlack = await fetch(`${base}/slack/commands`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-slack-request-timestamp": String(nowSec),
        "x-slack-signature": "v0=" + "0".repeat(64),
      },
      body: slackTraBody,
    });
    assert.equal(badSlack.status, 401);

    for (const [text, expectedSnippet] of [
      ["help", "/luat tra"],
      ["tra hóa đơn điện tử", "123/2020/NĐ-CP"],
      ["hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01", "Còn hiệu lực"],
      ["xacminh Điều 10 123/2020/NĐ-CP", "ĐÃ XÁC MINH"],
    ] as const) {
      const formBody = new URLSearchParams({ command: "/luat", text }).toString();
      const sig = computeSlackSignature({
        signingSecret: FAKE_SLACK_SIGNING_SECRET,
        timestamp: nowSec,
        rawBody: formBody,
      });
      const res = await fetch(`${base}/slack/commands`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-slack-request-timestamp": String(nowSec),
          "x-slack-signature": sig,
        },
        body: formBody,
      });
      assert.equal(res.status, 200);
      const json = (await res.json()) as SlackBlockKitPayload;
      assert.ok(Array.isArray(json.blocks) && json.blocks.length > 0);
      assert.ok(JSON.stringify(json).includes(expectedSnippet), text);
    }

    // 2. Lark url_verification challenge & im.message.receive_v1 event + deduplication
    const badChallenge = await fetch(`${base}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "url_verification",
        token: "wrong_token",
        challenge: "abc",
      }),
    });
    assert.equal(badChallenge.status, 401);

    const okChallenge = await fetch(`${base}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "url_verification",
        token: FAKE_LARK_VERIFICATION_TOKEN,
        challenge: "challenge_999",
      }),
    });
    assert.equal(okChallenge.status, 200);
    assert.deepEqual(await okChallenge.json(), { challenge: "challenge_999" });

    const larkMsgBody = JSON.stringify({
      schema: "2.0",
      header: {
        event_id: "evt_lark_001",
        event_type: "im.message.receive_v1",
        token: FAKE_LARK_VERIFICATION_TOKEN,
      },
      event: {
        sender: { sender_type: "user" },
        message: {
          message_id: "om_msg_1",
          chat_id: "oc_chat_1",
          chat_type: "group",
          message_type: "text",
          mentions: [{ key: "@_user_1" }],
          content: JSON.stringify({
            text: "@_user_1 /xacminh Điều 10 123/2020/NĐ-CP",
          }),
        },
      },
    });
    const larkRes1 = await fetch(`${base}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: larkMsgBody,
    });
    assert.equal(larkRes1.status, 200);
    assert.equal(larkReplies.length, 1);
    assert.equal(larkReplies[0]!.messageId, "om_msg_1");
    assert.ok(JSON.stringify(larkReplies[0]!.card).includes("123/2020/NĐ-CP"));

    // Duplicate event_id ignored idempotently
    const larkResDup = await fetch(`${base}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: larkMsgBody,
    });
    assert.equal(larkResDup.status, 200);
    assert.equal(((await larkResDup.json()) as { status: string }).status, "duplicate");
    assert.equal(larkReplies.length, 1);

    // 3. Oversized payload (> 1 MiB) rejected with 413
    const oversized = JSON.stringify({ padding: "x".repeat(1024 * 1024 + 64) });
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

    // 4. Legal Watch webhook: partial failure retry recovery + idempotency + replay rejection
    const watchEvent: WebhookEvent = {
      event_type: "legal.document.amended",
      delivery_id: "01950000-0000-7000-8000-000000000601",
      occurred_at: "2026-12-16T01:00:00Z",
      doc_uri: "vn/nd/2020/123-nd-cp",
      doc_number: "123/2020/NĐ-CP",
      domains: ["tax", "e-invoices"],
      effective_from: "2026-06-01",
      preliminary: false,
      summary: "Sửa đổi Điều 10 về hóa đơn điện tử.",
    };
    const watchBody = JSON.stringify(watchEvent);
    const signedWatch = signWebhookPayload({
      secret: FAKE_LEGAL_WATCH_SECRET,
      rawBody: watchBody,
      timestampSec: nowSec,
      deliveryId: watchEvent.delivery_id,
    });

    // Attempt 1: Slack succeeds, Lark fails -> 500
    const watch1 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(watch1.status, 500);
    assert.equal(slackAlerts.length, 1);
    assert.equal(larkAlerts.length, 0);

    // Retry: only Lark receives, Slack is NOT duplicated -> 200 processed
    const watch2 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(watch2.status, 200);
    assert.equal(slackAlerts.length, 1);
    assert.equal(larkAlerts.length, 1);

    // Subsequent retry -> 200 duplicate
    const watch3 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(watch3.status, 200);
    assert.equal(((await watch3.json()) as { status: string }).status, "duplicate");

    // Replay > 5 minutes -> 401 WEBHOOK_REPLAY_EXPIRED
    nowSec += 301;
    const watchExpired = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(watchExpired.status, 401);
    assert.equal(
      ((await watchExpired.json()) as { error: string }).error,
      "WEBHOOK_REPLAY_EXPIRED"
    );
  } finally {
    await new Promise<void>((resolveClose) =>
      server.close(() => resolveClose())
    );
  }
});

test("outbound Slack/Lark clients, custom bot signing, loadBotConfig, and createDosLawClient work offline", async () => {
  const calls: Array<{ url: string; body: string; auth: string | null }> = [];
  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : "";
    const auth = new Headers(init?.headers).get("authorization");
    calls.push({ url, body, auth });

    if (url.endsWith("/tenant_access_token/internal")) {
      return new Response(
        JSON.stringify({ code: 0, tenant_access_token: "t-token-123", expire: 7200 }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url.includes("/im/v1/messages/")) {
      return new Response(JSON.stringify({ code: 0, msg: "ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("mock.lark.local/bot")) {
      return new Response(JSON.stringify({ StatusCode: 0, msg: "ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const slackSender = createSlackAlertSender({
    botToken: FAKE_SLACK_BOT_TOKEN,
    alertChannel: "C012345",
    apiBaseUrl: "https://mock.slack.local/api",
    fetchImpl: mockFetch,
  });
  await slackSender.sendBlockKitMessage({ text: "Alert", blocks: [] });
  assert.equal(calls[0]!.url, "https://mock.slack.local/api/chat.postMessage");
  assert.equal(calls[0]!.auth, `Bearer ${FAKE_SLACK_BOT_TOKEN}`);

  const larkClient = createLarkClient({
    appId: FAKE_LARK_APP_ID,
    appSecret: FAKE_LARK_APP_SECRET,
    apiBaseUrl: "https://mock.lark.local",
    botWebhookUrl: "https://mock.lark.local/bot/hook/123",
    botWebhookSecret: "bot_sec_123",
    fetchImpl: mockFetch,
    nowSeconds: () => 1_765_800_000,
  });

  const sampleCard = formatLarkLegalWatchCard(
    {
      event_type: "legal.wiki.stale",
      delivery_id: "01950000-0000-7000-8000-000000000104",
      occurred_at: "2026-12-10T02:15:00Z",
      domains: ["tax"],
    },
    "01950000-0000-7000-8000-000000000104"
  );
  await larkClient.replyMessage("om_123", sampleCard);
  await larkClient.sendCardAlert(sampleCard);

  const botHookBody = JSON.parse(calls[3]!.body) as {
    timestamp: string;
    sign: string;
    msg_type: string;
  };
  assert.equal(botHookBody.msg_type, "interactive");
  assert.equal(
    botHookBody.sign,
    computeLarkCustomBotSign("1765800000", "bot_sec_123")
  );

  const config = loadBotConfig({
    DOS_API_KEY: FAKE_DOS_API_KEY,
    DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
    SLACK_SIGNING_SECRET: FAKE_SLACK_SIGNING_SECRET,
    LARK_VERIFICATION_TOKEN: FAKE_LARK_VERIFICATION_TOKEN,
  });
  assert.equal(config.dosLawBaseUrl, DEFAULT_LAW_BASE_URL);
  assert.equal(config.slackCommandsPath, "/slack/commands");
  assert.equal(config.larkEventsPath, "/lark/events");
  assert.equal(config.dosLegalWebhookPath, "/webhooks/dos-law");

  assert.throws(() =>
    loadBotConfig({
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      SLACK_SIGNING_SECRET: FAKE_SLACK_SIGNING_SECRET,
    })
  );

  const realLawClient = await createDosLawClient({
    apiKey: FAKE_DOS_API_KEY,
    baseUrl: DEFAULT_LAW_BASE_URL,
    fetch: mockFetch,
  });
  assert.equal(typeof realLawClient.searchLaws, "function");
  assert.equal(typeof realLawClient.checkEffectiveness, "function");
  assert.equal(typeof realLawClient.verifyCitation, "function");
});

test("edge cases: async response_url errors, document-scope hieuluc, Lark concurrency/mentions, JSON-token secret redaction, and malformed req.url", async () => {
  const asyncDeliveries: Array<{ url: string; body: string }> = [];
  const asyncErrors: string[] = [];
  let failAsyncOnce = false;
  let apiCalls = 0;

  const asyncHandler = createSlackLarkServerHandler({
    dosLegalWebhookSecret: "short",
    verifyWebhookSignature,
    slackSigningSecret: FAKE_SLACK_SIGNING_SECRET,
    larkVerificationToken: FAKE_LARK_VERIFICATION_TOKEN,
    larkBotOpenId: "ou_bot_self",
    allowLarkUnrepliedPreview: true,
    lawClient: createMockLawClient({
      async searchLaws() {
        apiCalls++;
        return makeEvidencePack();
      },
    }),
    allowArbitrarySlackResponseUrl: true,
    fetchImpl: async (input, init) => {
      asyncDeliveries.push({
        url: String(input),
        body: typeof init?.body === "string" ? init.body : "",
      });
      if (failAsyncOnce) {
        return new Response("expired", { status: 404 });
      }
      return new Response("ok", { status: 200 });
    },
    onError: (msg) => asyncErrors.push(msg),
  });

  const server = createServer(asyncHandler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const nowSec = Math.floor(Date.now() / 1000);

    // Legal Watch fails closed when secret < 16 chars
    const watchRes = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(watchRes.status, 401);

    // Async response_url is enabled by default when response_url is supplied
    const form = new URLSearchParams({
      command: "/luat",
      text: "tra hóa đơn điện tử",
      response_url: "https://mock.slack.local/response/1",
    }).toString();
    const sig = computeSlackSignature({
      signingSecret: FAKE_SLACK_SIGNING_SECRET,
      timestamp: nowSec,
      rawBody: form,
    });
    const ackRes = await fetch(`${base}/slack/commands`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-slack-request-timestamp": String(nowSec),
        "x-slack-signature": sig,
      },
      body: form,
    });
    assert.equal(ackRes.status, 200);
    const ackBody = (await ackRes.json()) as { text: string };
    assert.ok(ackBody.text.includes("Đang tra cứu"));

    await new Promise((r) => setTimeout(r, 25));
    assert.equal(asyncDeliveries.length, 1);
    assert.equal(asyncDeliveries[0]!.url, "https://mock.slack.local/response/1");
    assert.ok(asyncDeliveries[0]!.body.includes("123/2020/NĐ-CP"));

    // Non-2xx response_url delivery triggers onError
    failAsyncOnce = true;
    await fetch(`${base}/slack/commands`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-slack-request-timestamp": String(nowSec),
        "x-slack-signature": sig,
      },
      body: form,
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.ok(asyncErrors.some((e) => e.includes("HTTP 404")));

    // Group message mentioning colleague (not bot) is ignored without calling DOS API
    const beforeCalls = apiCalls;
    const otherMentionRes = await fetch(`${base}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        schema: "2.0",
        header: {
          event_id: "evt_other_mention",
          event_type: "im.message.receive_v1",
          token: FAKE_LARK_VERIFICATION_TOKEN,
        },
        event: {
          sender: { sender_type: "user" },
          message: {
            message_id: "om_colleague",
            chat_type: "group",
            message_type: "text",
            mentions: [{ key: "@_user_1", id: { open_id: "ou_colleague" } }],
            content: JSON.stringify({ text: "@_user_1 chào đồng nghiệp" }),
          },
        },
      }),
    });
    assert.equal(otherMentionRes.status, 200);
    assert.equal(((await otherMentionRes.json()) as { handled: boolean }).handled, false);
    assert.equal(apiCalls, beforeCalls);

    // Lark p2p plain message renders guide card
    const p2pRes = await fetch(`${base}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        schema: "2.0",
        header: {
          event_id: "evt_p2p_1",
          event_type: "im.message.receive_v1",
          token: FAKE_LARK_VERIFICATION_TOKEN,
        },
        event: {
          sender: { sender_type: "user" },
          message: {
            message_id: "om_p2p",
            chat_type: "p2p",
            message_type: "text",
            content: JSON.stringify({ text: "chào bot" }),
          },
        },
      }),
    });
    assert.equal(p2pRes.status, 200);
    const p2pJson = (await p2pRes.json()) as { handled: boolean; command: string };
    assert.equal(p2pJson.handled, true);
    assert.equal(p2pJson.command, "guide");
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }

  // Document-only /luat hieuluc resolves to document URI & not_yet_effective avoids "đang áp dụng"
  let checkedUri = "";
  const docEffOutcome = await executeLawCommand(parseLawCommand("hieuluc 123/2020/NĐ-CP"), {
    lawClient: createMockLawClient({
      async checkEffectiveness(params) {
        checkedUri = params.doc_uri_or_node_uri;
        return makeEffectivenessResponse({
          uri: params.doc_uri_or_node_uri,
          effectiveness_status: "not_yet_effective",
          valid_range: ["2027-01-01", null],
          warnings: ["Văn bản chưa tới ngày có hiệu lực."],
        });
      },
    }),
  });
  assert.equal(checkedUri, "vn/nd/2020/123-nd-cp");
  const larkEffCard = renderLarkCommandCard(docEffOutcome, ["true"]);
  const slackEffPayload = renderSlackCommandPayload(docEffOutcome, ["true"]);
  assert.equal(larkEffCard.card.config.wide_screen_mode, true);
  assert.ok(JSON.stringify(larkEffCard).includes("chưa có ngày hết hiệu lực"));
  assert.ok(!JSON.stringify(larkEffCard).includes("đang áp dụng"));
  assert.ok(JSON.stringify(larkEffCard).includes("chưa tới ngày có hiệu lực"));
  assert.ok(JSON.stringify(slackEffPayload).includes("chưa có ngày hết hiệu lực"));

  // Concurrent Lark event retries coalesce via in_progress without double execution
  let releaseLookup!: () => void;
  const lookupGate = new Promise<void>((resolve) => {
    releaseLookup = resolve;
  });
  let slowSearchCount = 0;
  let larkReplyCount = 0;
  const slowServer = createServer(
    createSlackLarkServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      slackSigningSecret: FAKE_SLACK_SIGNING_SECRET,
      larkVerificationToken: FAKE_LARK_VERIFICATION_TOKEN,
      larkReplySender: {
        async replyMessage() {
          larkReplyCount++;
        },
      },
      lawClient: createMockLawClient({
        async searchLaws() {
          slowSearchCount++;
          await lookupGate;
          return makeEvidencePack();
        },
      }),
    })
  );
  await new Promise<void>((r) => slowServer.listen(0, "127.0.0.1", r));
  try {
    const port = (slowServer.address() as AddressInfo).port;
    const eventPayload = JSON.stringify({
      schema: "2.0",
      header: {
        event_id: "evt_concurrent_1",
        event_type: "im.message.receive_v1",
        token: FAKE_LARK_VERIFICATION_TOKEN,
      },
      event: {
        sender: { sender_type: "user" },
        message: {
          message_id: "om_conc",
          chat_type: "p2p",
          message_type: "text",
          content: JSON.stringify({ text: "/tra thuế" }),
        },
      },
    });
    const req1 = fetch(`http://127.0.0.1:${port}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: eventPayload,
    });
    await new Promise((r) => setTimeout(r, 20));
    const req2 = await fetch(`http://127.0.0.1:${port}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: eventPayload,
    });
    assert.equal(req2.status, 409);
    assert.equal(((await req2.json()) as { status: string }).status, "in_progress");
    releaseLookup();
    assert.equal((await req1).status, 200);
    assert.equal(slowSearchCount, 1);
    assert.equal(larkReplyCount, 1);
  } finally {
    await new Promise<void>((r) => slowServer.close(() => r()));
  }

  // Malformed req.url returns 400 without crashing
  let statusSeen = 0;
  let bodySeen = "";
  const mockMalformedRes = {
    headersSent: false,
    writableEnded: false,
    writeHead(code: number) {
      statusSeen = code;
      mockMalformedRes.headersSent = true;
      return mockMalformedRes;
    },
    end(chunk?: string) {
      bodySeen = String(chunk ?? "");
      mockMalformedRes.writableEnded = true;
      return mockMalformedRes;
    },
  };
  await asyncHandler(
    { method: "GET", url: "//:80", headers: {} } as unknown as Parameters<typeof asyncHandler>[0],
    mockMalformedRes as unknown as Parameters<typeof asyncHandler>[1]
  );
  assert.equal(statusSeen, 400);
  assert.ok(bodySeen.includes("bad_request"));

  // Missing larkReplySender skips im.message.receive_v1 without burning DOS API calls
  let skippedApiCalled = false;
  const noReplyServer = createServer(
    createSlackLarkServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      slackSigningSecret: FAKE_SLACK_SIGNING_SECRET,
      larkVerificationToken: FAKE_LARK_VERIFICATION_TOKEN,
      lawClient: createMockLawClient({
        async searchLaws() {
          skippedApiCalled = true;
          return makeEvidencePack();
        },
      }),
    })
  );
  await new Promise<void>((r) => noReplyServer.listen(0, "127.0.0.1", r));
  try {
    const port = (noReplyServer.address() as AddressInfo).port;
    const skipRes = await fetch(`http://127.0.0.1:${port}/lark/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        schema: "2.0",
        header: {
          event_id: "evt_skip_1",
          event_type: "im.message.receive_v1",
          token: FAKE_LARK_VERIFICATION_TOKEN,
        },
        event: {
          sender: { sender_type: "user" },
          message: {
            message_id: "om_skip",
            chat_type: "p2p",
            message_type: "text",
            content: JSON.stringify({ text: "/tra thuế" }),
          },
        },
      }),
    });
    assert.equal(skipRes.status, 200);
    assert.equal(
      ((await skipRes.json()) as { skipped: string }).skipped,
      "lark_reply_sender_not_configured"
    );
    assert.equal(skippedApiCalled, false);
  } finally {
    await new Promise<void>((r) => noReplyServer.close(() => r()));
  }

  // Lark custom bot client rejects non-JSON 200 response & non-JSON 502 token error safely
  const badLarkClient = createLarkClient({
    appId: FAKE_LARK_APP_ID,
    appSecret: FAKE_LARK_APP_SECRET,
    apiBaseUrl: "https://mock.lark.local",
    botWebhookUrl: "https://mock.lark.local/bot/hook/123",
    fetchImpl: async (input) => {
      if (String(input).includes("tenant_access_token")) {
        return new Response("<html>Bad Gateway</html>", { status: 502 });
      }
      return new Response("plain-text-not-json", { status: 200 });
    },
  });
  await assert.rejects(() => badLarkClient.sendCardAlert(larkEffCard), /invalid_lark_response_body/);
  await assert.rejects(() => badLarkClient.replyMessage("om_1", larkEffCard), /HTTP 502/);
});
