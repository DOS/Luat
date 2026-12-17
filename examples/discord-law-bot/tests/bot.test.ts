import assert from "node:assert/strict";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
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
  createDiscordWebhookSender,
  DISCORD_LUAT_COMMAND_DEFINITION,
  extractDiscordCommandInput,
  validateDiscordWebhookUrl,
  verifyDiscordSignature,
  type DiscordInteractionPayload,
  type DiscordWebhookSender,
} from "../src/discord.ts";
import {
  buildLuatAppUrl,
  DISCORD_EPHEMERAL_FLAG,
  escapeDiscordMarkdown,
  formatDiscordLegalWatchPayload,
  renderDiscordCommandResponse,
  sanitizeHttpUrl,
  type DiscordInteractionResponse,
  type DiscordWebhookPayload,
} from "../src/format.ts";
import {
  createDiscordBotServerHandler,
  loadBotConfig,
} from "../src/index.ts";
import {
  createDosLawClient,
  DEFAULT_LAW_BASE_URL,
  loadDosLawSdk,
  type LawApiClient,
} from "../src/sdk.ts";

const sdk = await loadDosLawSdk();
const DosLawApiError: typeof DosLawApiErrorType = sdk.DosLawApiError;
const { signWebhookPayload, verifyWebhookSignature } = sdk;

const FAKE_DOS_API_KEY = "dos_sk_fake_test_key";
const FAKE_LEGAL_WATCH_SECRET = "whsec_discord_test_secret_123456";
const FAKE_DISCORD_WEBHOOK_URL =
  "https://discord.com/api/webhooks/123456789012345678/fake_discord_webhook_token_12345";

function createEd25519TestKeyPair(): {
  publicKeyHex: string;
  privateKey: KeyObject;
} {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" }) as { x?: string };
  assert.ok(jwk.x);
  const publicKeyHex = Buffer.from(jwk.x, "base64url").toString("hex");
  assert.equal(publicKeyHex.length, 64);
  return { publicKeyHex, privateKey };
}

function signDiscordBody(
  privateKey: KeyObject,
  timestampSec: number | string,
  rawBody: string | Uint8Array
): string {
  const bodyBuf =
    typeof rawBody === "string"
      ? Buffer.from(rawBody, "utf8")
      : Buffer.from(rawBody);
  const msg = Buffer.concat([Buffer.from(String(timestampSec), "utf8"), bodyBuf]);
  return sign(null, msg, privateKey).toString("hex");
}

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
        excerpt: "Ký hiệu mẫu số hóa đơn <bảng mẫu> & *phụ lục* theo Điều 10.",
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

test("Discord Ed25519 signature verification (crypto.verify) & ±5-min replay defense fail closed", () => {
  const { publicKeyHex, privateKey } = createEd25519TestKeyPair();
  const otherKeys = createEd25519TestKeyPair();
  const nowSec = 1_765_800_000;
  const rawBody = JSON.stringify({ type: 1 });
  const sigHex = signDiscordBody(privateKey, nowSec, rawBody);

  assert.equal(sigHex.length, 128);
  assert.equal(
    verifyDiscordSignature({
      publicKeyHex,
      rawBody,
      headers: {
        "x-signature-ed25519": sigHex,
        "x-signature-timestamp": String(nowSec),
      },
      nowSeconds: nowSec + 120,
    }).valid,
    true
  );

  // Tampered body rejected
  assert.equal(
    verifyDiscordSignature({
      publicKeyHex,
      rawBody: JSON.stringify({ type: 2 }),
      headers: {
        "x-signature-ed25519": sigHex,
        "x-signature-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );

  // Wrong public key rejected
  assert.equal(
    verifyDiscordSignature({
      publicKeyHex: otherKeys.publicKeyHex,
      rawBody,
      headers: {
        "x-signature-ed25519": sigHex,
        "x-signature-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );

  // Replay older than 5 minutes (301s) rejected
  const expired = verifyDiscordSignature({
    publicKeyHex,
    rawBody,
    headers: {
      "x-signature-ed25519": sigHex,
      "x-signature-timestamp": String(nowSec),
    },
    nowSeconds: nowSec + 301,
  });
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, "timestamp_outside_tolerance");

  // Future timestamp > 5 minutes rejected
  const futureExpired = verifyDiscordSignature({
    publicKeyHex,
    rawBody,
    headers: {
      "x-signature-ed25519": sigHex,
      "x-signature-timestamp": String(nowSec),
    },
    nowSeconds: nowSec - 301,
  });
  assert.equal(futureExpired.valid, false);
  assert.equal(futureExpired.reason, "timestamp_outside_tolerance");

  // Missing / malformed / duplicate headers & invalid key fail closed
  assert.equal(
    verifyDiscordSignature({
      publicKeyHex: "not-hex",
      rawBody,
      headers: {
        "x-signature-ed25519": sigHex,
        "x-signature-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );
  assert.equal(
    verifyDiscordSignature({
      publicKeyHex,
      rawBody,
      headers: {
        "x-signature-ed25519": [sigHex, sigHex],
        "x-signature-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );
  assert.equal(
    verifyDiscordSignature({
      publicKeyHex,
      rawBody,
      headers: {
        "x-signature-ed25519": "abcd",
        "x-signature-timestamp": String(nowSec),
      },
      nowSeconds: nowSec,
    }).valid,
    false
  );
});

test("Discord slash option parser, date validation, SSRF webhook validation, and secret redaction work cleanly", () => {
  assert.equal(DISCORD_LUAT_COMMAND_DEFINITION.name, "luat");
  assert.deepEqual(
    DISCORD_LUAT_COMMAND_DEFINITION.options.map((o) => o.name),
    ["tra", "hieuluc", "xacminh", "help"]
  );

  const traInteraction: DiscordInteractionPayload = {
    type: 2,
    data: {
      name: "luat",
      options: [
        {
          name: "tra",
          type: 1,
          options: [{ name: "query", type: 3, value: "thuế GTGT" }],
        },
      ],
    },
  };
  assert.deepEqual(extractDiscordCommandInput(traInteraction), {
    parsed: { command: "tra", args: "thuế GTGT", recognized: true },
  });

  const hieulucInteraction: DiscordInteractionPayload = {
    type: 2,
    data: {
      name: "luat",
      options: [
        {
          name: "hieuluc",
          type: 1,
          options: [
            { name: "target", type: 3, value: "vn/nd/2020/123-nd-cp" },
            { name: "as_of_date", type: 3, value: "2026-07-01" },
          ],
        },
      ],
    },
  };
  assert.deepEqual(extractDiscordCommandInput(hieulucInteraction), {
    parsed: {
      command: "hieuluc",
      args: "vn/nd/2020/123-nd-cp",
      recognized: true,
    },
    explicitAsOfDate: "2026-07-01",
  });

  const xacminhInteraction: DiscordInteractionPayload = {
    type: 2,
    data: {
      name: "luat",
      options: [
        {
          name: "xacminh",
          type: 1,
          options: [
            { name: "citation", type: 3, value: "Điều 10 123/2020/NĐ-CP" },
            { name: "claim", type: 3, value: "Phải có chữ ký số" },
          ],
        },
      ],
    },
  };
  assert.deepEqual(extractDiscordCommandInput(xacminhInteraction), {
    parsed: {
      command: "xacminh",
      args: "Điều 10 123/2020/NĐ-CP | Phải có chữ ký số",
      recognized: true,
    },
  });

  assert.equal(isValidIsoDate("2026-07-01"), true);
  assert.equal(isValidIsoDate("2026-02-30"), false);
  assert.deepEqual(parseLawCommand("/luat tra hóa đơn"), {
    command: "tra",
    args: "hóa đơn",
    recognized: true,
  });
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

  // SSRF validation on Discord webhook URLs
  assert.equal(
    validateDiscordWebhookUrl(FAKE_DISCORD_WEBHOOK_URL),
    FAKE_DISCORD_WEBHOOK_URL
  );
  assert.equal(
    validateDiscordWebhookUrl(
      "https://ptb.discord.com/api/v10/webhooks/123456789/tok_abc?wait=true&thread_id=42"
    ),
    "https://ptb.discord.com/api/v10/webhooks/123456789/tok_abc?wait=true&thread_id=42"
  );
  assert.equal(
    validateDiscordWebhookUrl("http://discord.com/api/webhooks/123/abc"),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl("https://169.254.169.254/latest/meta-data"),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl("https://127.0.0.1/api/webhooks/123/abc"),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl("https://evil.example/api/webhooks/123/abc"),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl(
      "https://user:pass@discord.com/api/webhooks/123/abc"
    ),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl("https://discord.com:8443/api/webhooks/123/abc"),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl("https://discord.com/api/v10/users/@me"),
    null
  );
  assert.equal(
    validateDiscordWebhookUrl(
      "https://discord.com/api/webhooks/123/abc?redirect=https://evil.com"
    ),
    null
  );

  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);
  assert.equal(escapeDiscordMarkdown("*a* [b](c)"), "\\*a\\* \\[b\\]\\(c\\)");

  const redacted = redactSecrets(
    `API ${FAKE_DOS_API_KEY} webhook=${FAKE_DISCORD_WEBHOOK_URL} secret=${FAKE_LEGAL_WATCH_SECRET}`,
    [FAKE_DOS_API_KEY, FAKE_DISCORD_WEBHOOK_URL, FAKE_LEGAL_WATCH_SECRET]
  );
  assert.ok(!redacted.includes(FAKE_DOS_API_KEY));
  assert.ok(!redacted.includes("fake_discord_webhook_token_12345"));
  assert.ok(!redacted.includes(FAKE_LEGAL_WATCH_SECRET));
});

test("Discord Embed formatters handle all 5 Legal Watch events and embed character limits", () => {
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
      summary: "Nghị định mới quy định về hóa đơn điện tử [mẫu mới].",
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
    const payload = formatDiscordLegalWatchPayload(ev, ev.delivery_id);
    assert.equal(payload.embeds.length, 1);
    const serialized = JSON.stringify(payload);
    assert.ok(serialized.includes(ev.delivery_id));
    assert.ok(serialized.includes("https://luat.app"));
  }

  const publishedPayload = formatDiscordLegalWatchPayload(
    events[0]!,
    events[0]!.delivery_id
  );
  const summaryField = publishedPayload.embeds[0]?.fields?.find(
    (f) => f.name === "Tóm tắt"
  );
  assert.ok(summaryField?.value.includes("\\[mẫu mới\\]"));

  const impacted = formatDiscordLegalWatchPayload(
    events[4]!,
    events[4]!.delivery_id
  );
  assert.ok(JSON.stringify(impacted).includes("sme, hkd"));
  assert.ok(JSON.stringify(impacted).includes("Đã kiểm chứng Gold"));

  // Enforce Discord <= 6000 char combined embed budget even on oversized inputs
  const hugeOutcome = renderDiscordCommandResponse({
    kind: "search",
    query: "a".repeat(300),
    pack: makeEvidencePack({
      evidence: Array.from({ length: 5 }, (_, idx) => ({
        node_uri: `vn/nd/2020/123-nd-cp/art-${idx + 1}`,
        version_id: `01950000-0000-7000-8000-00000000000${idx + 1}`,
        doc_number: `12${idx}/2020/NĐ-CP`,
        title: "T".repeat(200),
        quality_tier: "gold",
        effectiveness_at_date: "effective",
        valid_range: ["2022-07-01", null],
        excerpt: "E".repeat(1200),
        official_url: "https://vanban.chinhphu.vn/doc",
        breadcrumb: "B".repeat(200),
        related_modifications: [],
      })),
      warnings: ["W".repeat(500), "W".repeat(500), "W".repeat(500)],
    }),
  });
  const totalEmbedChars = (hugeOutcome.data?.embeds ?? []).reduce(
    (sum, embed) =>
      sum +
      (embed.title?.length ?? 0) +
      (embed.description?.length ?? 0) +
      (embed.footer?.text.length ?? 0) +
      (embed.fields ?? []).reduce((s, f) => s + f.name.length + f.value.length, 0),
    0
  );
  assert.ok(totalEmbedChars <= 6000, `Expected <= 6000, got ${totalEmbedChars}`);
});

test("unified HTTP server handles Discord PING, /luat slash commands, Legal Watch embeds, idempotency, replay, 401, and 413", async () => {
  const { publicKeyHex, privateKey } = createEd25519TestKeyPair();
  let nowSec = 1_765_800_000;
  let failDiscordWebhookOnce = true;
  const sentEmbeds: DiscordWebhookPayload[] = [];

  const discordSender: DiscordWebhookSender = {
    async sendEmbeds(payload) {
      if (failDiscordWebhookOnce) {
        failDiscordWebhookOnce = false;
        throw new Error("Transient Discord 503");
      }
      sentEmbeds.push(payload);
    },
  };

  const handler = createDiscordBotServerHandler({
    dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
    verifyWebhookSignature,
    discordPublicKey: publicKeyHex,
    lawClient: createMockLawClient(),
    discordSender,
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

    // Health check & method checks
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    assert.equal((await fetch(`${base}/unknown`, { method: "POST" })).status, 404);
    assert.equal(
      (await fetch(`${base}/discord/interactions`, { method: "GET" })).status,
      405
    );

    // 1. PING (type: 1) rejects invalid signature with 401 and accepts valid Ed25519 with 200 { type: 1 }
    const pingBody = JSON.stringify({ type: 1 });
    const badPing = await fetch(`${base}/discord/interactions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-timestamp": String(nowSec),
        "x-signature-ed25519": "0".repeat(128),
      },
      body: pingBody,
    });
    assert.equal(badPing.status, 401);

    const pingSig = signDiscordBody(privateKey, nowSec, pingBody);
    const okPing = await fetch(`${base}/discord/interactions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-timestamp": String(nowSec),
        "x-signature-ed25519": pingSig,
      },
      body: pingBody,
    });
    assert.equal(okPing.status, 200);
    assert.deepEqual(await okPing.json(), { type: 1 });

    // 2. /luat slash subcommands (help, tra, hieuluc, xacminh, unknown, invalid date)
    const slashCases: Array<{
      interaction: DiscordInteractionPayload;
      expectedSnippet: string;
      expectEphemeral?: boolean;
    }> = [
      {
        interaction: {
          type: 2,
          data: { name: "luat", options: [{ name: "help", type: 1 }] },
        },
        expectedSnippet: "/luat tra",
        expectEphemeral: true,
      },
      {
        interaction: {
          type: 2,
          data: {
            name: "luat",
            options: [
              {
                name: "tra",
                type: 1,
                options: [{ name: "query", type: 3, value: "hóa đơn điện tử" }],
              },
            ],
          },
        },
        expectedSnippet: "123/2020/NĐ-CP",
      },
      {
        interaction: {
          type: 2,
          data: {
            name: "luat",
            options: [
              {
                name: "hieuluc",
                type: 1,
                options: [
                  {
                    name: "target",
                    type: 3,
                    value: "vn/nd/2020/123-nd-cp/art-10/cl-2",
                  },
                  { name: "as_of_date", type: 3, value: "2026-07-01" },
                ],
              },
            ],
          },
        },
        expectedSnippet: "Còn hiệu lực",
      },
      {
        interaction: {
          type: 2,
          data: {
            name: "luat",
            options: [
              {
                name: "hieuluc",
                type: 1,
                options: [
                  { name: "target", type: 3, value: "123/2020/NĐ-CP" },
                ],
              },
            ],
          },
        },
        expectedSnippet: "Còn hiệu lực",
      },
      {
        interaction: {
          type: 2,
          data: {
            name: "luat",
            options: [
              {
                name: "hieuluc",
                type: 1,
                options: [
                  { name: "target", type: 3, value: "123/2020/NĐ-CP" },
                  { name: "as_of_date", type: 3, value: "2026-02-30" },
                ],
              },
            ],
          },
        },
        expectedSnippet: "Ngày tra cứu không hợp lệ",
        expectEphemeral: true,
      },
      {
        interaction: {
          type: 2,
          data: {
            name: "luat",
            options: [
              {
                name: "xacminh",
                type: 1,
                options: [
                  { name: "citation", type: 3, value: "Điều 10 123/2020/NĐ-CP" },
                  { name: "claim", type: 3, value: "Phải có chữ ký số" },
                ],
              },
            ],
          },
        },
        expectedSnippet: "ĐÃ XÁC MINH",
      },
      {
        interaction: {
          type: 2,
          data: {
            name: "luat",
            options: [{ name: "unknown_sub", type: 1 }],
          },
        },
        expectedSnippet: "chưa được hỗ trợ",
        expectEphemeral: true,
      },
    ];

    for (const tc of slashCases) {
      const body = JSON.stringify(tc.interaction);
      const sig = signDiscordBody(privateKey, nowSec, body);
      const res = await fetch(`${base}/discord/interactions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-signature-timestamp": String(nowSec),
          "x-signature-ed25519": sig,
        },
        body,
      });
      assert.equal(res.status, 200);
      const json = (await res.json()) as DiscordInteractionResponse;
      assert.equal(json.type, 4);
      assert.ok(json.data?.embeds && json.data.embeds.length > 0);
      assert.ok(JSON.stringify(json).includes(tc.expectedSnippet));
      if (tc.expectEphemeral) {
        assert.equal(json.data?.flags, DISCORD_EPHEMERAL_FLAG);
      } else {
        assert.equal(json.data?.flags, undefined);
      }
    }

    // 3. Strict 1 MiB body cap (413)
    const oversized = JSON.stringify({ padding: "x".repeat(1024 * 1024 + 64) });
    assert.equal(
      (
        await fetch(`${base}/discord/interactions`, {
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

    // 4. Legal Watch HMAC-SHA256 webhook: failure retry, idempotency, replay window
    const watchEvent: WebhookEvent = {
      event_type: "legal.document.amended",
      delivery_id: "01950000-0000-7000-8000-000000000701",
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

    // Attempt 1: Discord webhook fails -> 500, NOT marked seen
    const w1 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(w1.status, 500);
    assert.equal(sentEmbeds.length, 0);

    // Attempt 2: Retry succeeds -> 200 processed
    const w2 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(w2.status, 200);
    assert.equal(((await w2.json()) as { status: string }).status, "processed");
    assert.equal(sentEmbeds.length, 1);

    // Attempt 3: Duplicate -> 200 duplicate without resending
    const w3 = await fetch(`${base}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedWatch.headers },
      body: watchBody,
    });
    assert.equal(w3.status, 200);
    assert.equal(((await w3.json()) as { status: string }).status, "duplicate");
    assert.equal(sentEmbeds.length, 1);

    // Attempt 4: Replay outside ±5 minutes -> 401 WEBHOOK_REPLAY_EXPIRED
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

test("Discord deferred response mode, outbound webhook sender (redirect:error), API error redaction, and loadBotConfig work offline", async () => {
  const { publicKeyHex, privateKey } = createEd25519TestKeyPair();
  const nowSec = 1_765_800_000;

  // Outbound webhook sender checks wait=true, redirect: "error", JSON confirmation, and secret redaction
  const fetchCalls: Array<{
    url: string;
    method: string | undefined;
    redirect: string | undefined;
    body: string;
  }> = [];
  let webhookMode: "ok" | "bad_json" | "http_err" = "ok";

  const sender = createDiscordWebhookSender({
    webhookUrl: FAKE_DISCORD_WEBHOOK_URL,
    fetchImpl: async (input, init) => {
      fetchCalls.push({
        url: String(input),
        method: init?.method,
        redirect: init?.redirect,
        body: typeof init?.body === "string" ? init.body : "",
      });
      if (webhookMode === "http_err") {
        return new Response(`Error for ${FAKE_DISCORD_WEBHOOK_URL}`, {
          status: 400,
        });
      }
      if (webhookMode === "bad_json") {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({ id: "msg_confirmed_1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  await sender.sendEmbeds({ embeds: [{ title: "Test" }] });
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0]!.url, `${FAKE_DISCORD_WEBHOOK_URL}?wait=true`);
  assert.equal(fetchCalls[0]!.redirect, "error");

  webhookMode = "bad_json";
  await assert.rejects(
    () => sender.sendEmbeds({ embeds: [{ title: "Test" }] }),
    /confirmation missing valid JSON/
  );

  webhookMode = "http_err";
  await assert.rejects(
    () => sender.sendEmbeds({ embeds: [{ title: "Test" }] }),
    (err: Error) => !err.message.includes("fake_discord_webhook_token_12345")
  );

  // Reject invalid webhook URL in constructor
  assert.throws(() =>
    createDiscordWebhookSender({ webhookUrl: "https://evil.example/hook" })
  );

  // Deferred interaction PATCH mode (strips flags on public PATCH, uses ephemeral follow-up + DELETE on error)
  const patchCalls: Array<{
    url: string;
    method: string | undefined;
    redirect: string | undefined;
    body: string;
  }> = [];
  let failSearchWithApiErr = false;
  const deferHandler = createDiscordBotServerHandler({
    dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
    verifyWebhookSignature,
    discordPublicKey: publicKeyHex,
    deferResponse: true,
    nowSeconds: () => nowSec,
    lawClient: createMockLawClient({
      async searchLaws() {
        if (failSearchWithApiErr) {
          throw new DosLawApiError("Rate limited", 429, undefined, "RATE_LIMITED");
        }
        return makeEvidencePack();
      },
    }),
    fetchImpl: async (input, init) => {
      patchCalls.push({
        url: String(input),
        method: init?.method,
        redirect: init?.redirect,
        body: typeof init?.body === "string" ? init.body : "",
      });
      return new Response("{}", { status: 200 });
    },
  });

  const deferServer = createServer(deferHandler);
  await new Promise<void>((r) => deferServer.listen(0, "127.0.0.1", r));
  try {
    const port = (deferServer.address() as AddressInfo).port;
    const body = JSON.stringify({
      type: 2,
      application_id: "123456789012345678",
      token: "interaction_token_test_1234567890",
      data: {
        name: "luat",
        options: [
          {
            name: "tra",
            type: 1,
            options: [{ name: "query", type: 3, value: "hóa đơn" }],
          },
        ],
      },
    });
    const sig = signDiscordBody(privateKey, nowSec, body);
    const res = await fetch(`http://127.0.0.1:${port}/discord/interactions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-timestamp": String(nowSec),
        "x-signature-ed25519": sig,
      },
      body,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { type: 5 });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(patchCalls.length, 1);
    assert.equal(
      patchCalls[0]!.url,
      "https://discord.com/api/v10/webhooks/123456789012345678/interaction_token_test_1234567890/messages/@original"
    );
    assert.equal(patchCalls[0]!.method, "PATCH");
    assert.equal(patchCalls[0]!.redirect, "error");
    assert.ok(patchCalls[0]!.body.includes("123/2020/NĐ-CP"));
    assert.equal((JSON.parse(patchCalls[0]!.body) as { flags?: number }).flags, undefined);

    // Ephemeral API error uses POST ephemeral follow-up + DELETE @original
    failSearchWithApiErr = true;
    const resErr = await fetch(`http://127.0.0.1:${port}/discord/interactions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-timestamp": String(nowSec),
        "x-signature-ed25519": sig,
      },
      body,
    });
    assert.equal(resErr.status, 200);
    assert.deepEqual(await resErr.json(), { type: 5 });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(patchCalls.length, 3);
    assert.equal(patchCalls[1]!.method, "POST");
    assert.equal(
      patchCalls[1]!.url,
      "https://discord.com/api/v10/webhooks/123456789012345678/interaction_token_test_1234567890"
    );
    assert.equal(
      (JSON.parse(patchCalls[1]!.body) as { flags?: number }).flags,
      DISCORD_EPHEMERAL_FLAG
    );
    assert.equal(patchCalls[2]!.method, "DELETE");
    assert.equal(
      patchCalls[2]!.url,
      "https://discord.com/api/v10/webhooks/123456789012345678/interaction_token_test_1234567890/messages/@original"
    );
  } finally {
    await new Promise<void>((r) => deferServer.close(() => r()));
  }

  // Redact BEFORE Markdown escaping (underscores in dos_sk_fake_test_key must not bypass redaction)
  const verifWithSecret = renderDiscordCommandResponse(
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

  // Article-level hieuluc checks /art-10 (not /art-10/cl-2) and rejects malformed date suffixes
  let checkedUri = "";
  await executeLawCommand(parseLawCommand("/luat hieuluc Điều 10 123/2020/NĐ-CP"), {
    lawClient: createMockLawClient({
      async checkEffectiveness(p) {
        checkedUri = p.doc_uri_or_node_uri;
        return makeEffectivenessResponse({ uri: checkedUri });
      },
    }),
  });
  assert.equal(checkedUri, "vn/nd/2020/123-nd-cp/art-10");

  const malformedDateOutcome = await executeLawCommand(
    parseLawCommand("/luat hieuluc 123/2020/NĐ-CP 2021-2-01"),
    { lawClient: createMockLawClient() }
  );
  assert.equal(malformedDateOutcome.kind, "invalid_date");

  // API error handling & redaction
  const errLogs: string[] = [];
  const errOutcome = await executeLawCommand(parseLawCommand("tra thuế"), {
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
    onError: (m) => errLogs.push(m),
  });
  const errReply = renderDiscordCommandResponse(errOutcome, [FAKE_DOS_API_KEY]);
  assert.equal(errReply.data?.flags, DISCORD_EPHEMERAL_FLAG);
  assert.ok(!JSON.stringify(errReply).includes(FAKE_DOS_API_KEY));
  assert.ok(!errLogs[0]!.includes(FAKE_DOS_API_KEY));

  // loadBotConfig validation & placeholder secret rejection
  const cfg = loadBotConfig({
    DOS_API_KEY: FAKE_DOS_API_KEY,
    DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
    DISCORD_PUBLIC_KEY: publicKeyHex,
    DISCORD_WEBHOOK_URL: FAKE_DISCORD_WEBHOOK_URL,
  });
  assert.equal(cfg.dosLawBaseUrl, DEFAULT_LAW_BASE_URL);
  assert.equal(cfg.discordDeferResponse, true);
  assert.equal(cfg.discordInteractionsPath, "/discord/interactions");
  assert.equal(cfg.dosLegalWebhookPath, "/webhooks/dos-law");

  for (const badEnv of [
    {
      DOS_API_KEY: "dos_sk_replace_me",
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      DISCORD_PUBLIC_KEY: publicKeyHex,
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: "whsec_replace_with_at_least_16_chars",
      DISCORD_PUBLIC_KEY: publicKeyHex,
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      DISCORD_PUBLIC_KEY: "0".repeat(64),
    },
    {
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      DISCORD_PUBLIC_KEY: publicKeyHex,
      PORT: "8080abc",
    },
  ]) {
    assert.throws(() => loadBotConfig(badEnv));
  }

  assert.throws(() =>
    loadBotConfig({
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      DISCORD_PUBLIC_KEY: "bad-key",
    })
  );
  assert.throws(() =>
    loadBotConfig({
      DOS_API_KEY: FAKE_DOS_API_KEY,
      DOS_LEGAL_WEBHOOK_SECRET: FAKE_LEGAL_WATCH_SECRET,
      DISCORD_PUBLIC_KEY: publicKeyHex,
      DISCORD_WEBHOOK_URL: "http://127.0.0.1/hook",
    })
  );

  // Real DosLawClient constructor offline check
  const client = await createDosLawClient({
    apiKey: FAKE_DOS_API_KEY,
    baseUrl: DEFAULT_LAW_BASE_URL,
    fetch: async () => new Response("{}", { status: 200 }),
  });
  assert.equal(typeof client.searchLaws, "function");

  // Concurrent duplicate delivery_id on /webhooks/dos-law returns 409 in_progress,
  // and onEvent error retry does not re-send to Discord
  let releaseWatch!: () => void;
  const watchGate = new Promise<void>((r) => {
    releaseWatch = r;
  });
  let discordSendCount = 0;
  let failOnEventOnce = true;
  const slowServer = createServer(
    createDiscordBotServerHandler({
      dosLegalWebhookSecret: FAKE_LEGAL_WATCH_SECRET,
      verifyWebhookSignature,
      discordPublicKey: publicKeyHex,
      lawClient: createMockLawClient(),
      nowSeconds: () => nowSec,
      discordSender: {
        async sendEmbeds() {
          discordSendCount++;
          await watchGate;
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
      delivery_id: "01950000-0000-7000-8000-000000000999",
      occurred_at: "2026-12-16T01:00:00Z",
      domains: ["tax"],
    };
    const evBody = JSON.stringify(ev);
    const signed = signWebhookPayload({
      secret: FAKE_LEGAL_WATCH_SECRET,
      rawBody: evBody,
      timestampSec: nowSec,
      deliveryId: ev.delivery_id,
    });
    const p1 = fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body: evBody,
    });
    await new Promise((r) => setTimeout(r, 20));
    const r2 = await fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body: evBody,
    });
    assert.equal(r2.status, 409);
    assert.equal(((await r2.json()) as { status: string }).status, "in_progress");
    releaseWatch();
    assert.equal((await p1).status, 500);
    assert.equal(discordSendCount, 1);

    // Retry succeeds without duplicating Discord send
    const r3 = await fetch(`http://127.0.0.1:${port}/webhooks/dos-law`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body: evBody,
    });
    assert.equal(r3.status, 200);
    assert.equal(discordSendCount, 1);
  } finally {
    await new Promise<void>((r) => slowServer.close(() => r()));
  }
});
