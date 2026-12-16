import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import type {
  CheckEffectivenessResponse,
  DosLawApiError as DosLawApiErrorType,
  EvidencePack,
  VerifyCitationResponse,
} from "@dos.ai/law";
import {
  handleTelegramUpdate,
  parseBotCommand,
  parseCitationInput,
  type LawApiClient,
  type TelegramSendMessageParams,
  type TelegramUpdate,
} from "../src/bot.ts";
import {
  ensureTelegramMaxLength,
  escapeHtml,
  escapeMarkdownV2,
  redactSecrets,
  sanitizeHttpUrl,
  TELEGRAM_MAX_MESSAGE_LENGTH,
} from "../src/format.ts";
import {
  createDosLawClient,
  createTelegramClient,
  createTelegramWebhookHandler,
  DEFAULT_LAW_BASE_URL,
  loadBotConfig,
  startPolling,
  verifyTelegramWebhookSecret,
} from "../src/index.ts";

const FAKE_BOT_TOKEN = "987654321:fake_telegram_token_example";
const FAKE_DOS_API_KEY = "dos_sk_fake_test_key";
const FAKE_WEBHOOK_SECRET = "whsec_telegram_test_secret_123";

async function loadSdkErrorClass(): Promise<typeof DosLawApiErrorType> {
  try {
    const sdk = await import("@dos.ai/law");
    return sdk.DosLawApiError;
  } catch {
    for (const rel of [
      "../../../sdks/typescript/dist/index.js",
      "../../../../sdks/typescript/dist/index.js",
    ]) {
      try {
        const sdk = (await import(
          new URL(rel, import.meta.url).href
        )) as typeof import("@dos.ai/law");
        return sdk.DosLawApiError;
      } catch {
        // Try next candidate
      }
    }
    throw new Error("Unable to locate @dos.ai/law or local sdks/typescript/dist build.");
  }
}

const DosLawApiError = await loadSdkErrorClass();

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
          "Ký hiệu mẫu số hóa đơn, ký hiệu hóa đơn, số hóa đơn theo quy định tại Điều 10 <bảng mẫu> & phụ lục.",
        official_url: "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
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

function makeTelegramUpdate(text: string, chatType = "private"): TelegramUpdate {
  return {
    update_id: 1001,
    message: {
      message_id: 42,
      chat: { id: 555001, type: chatType },
      from: { id: 777, first_name: "Minh" },
      text,
    },
  };
}

function createSpyTelegram() {
  const sent: TelegramSendMessageParams[] = [];
  return {
    sent,
    sender: {
      async sendMessage(params: TelegramSendMessageParams) {
        sent.push(params);
        return { message_id: sent.length };
      },
    },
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

test("format helpers: HTML & MarkdownV2 escaping, URL sanitization, and redaction", () => {
  assert.equal(escapeHtml(`A & B <tag> "quoted"`), "A &amp; B &lt;tag&gt; &quot;quoted&quot;");
  assert.equal(
    escapeMarkdownV2("123/2020/NĐ-CP (Điều 10.2)!"),
    "123/2020/NĐ\\-CP \\(Điều 10\\.2\\)\\!"
  );
  assert.equal(sanitizeHttpUrl("https://luat.app/api-mcp"), "https://luat.app/api-mcp");
  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);

  const rawLog = `Request https://api.telegram.org/bot${FAKE_BOT_TOKEN}/sendMessage failed with Bearer ${FAKE_DOS_API_KEY} and ${encodeURIComponent(FAKE_BOT_TOKEN)}`;
  const sanitized = redactSecrets(rawLog, [FAKE_BOT_TOKEN, FAKE_DOS_API_KEY]);
  assert.ok(!sanitized.includes(FAKE_BOT_TOKEN));
  assert.ok(!sanitized.includes(FAKE_DOS_API_KEY));
  assert.ok(!sanitized.includes(encodeURIComponent(FAKE_BOT_TOKEN)));
  assert.ok(sanitized.includes("[REDACTED]"));
});

test("ensureTelegramMaxLength keeps length <= 4096 and balances HTML tags", () => {
  const longHtml =
    "<b>Kết quả</b>\n" +
    `<a href="https://luat.app">` +
    "Điều khoản pháp luật Việt Nam &amp; nội dung dài ".repeat(150) +
    "</a>";
  const truncated = ensureTelegramMaxLength(longHtml, TELEGRAM_MAX_MESSAGE_LENGTH);
  assert.ok(truncated.length <= TELEGRAM_MAX_MESSAGE_LENGTH);
  assert.ok(!truncated.endsWith("&amp"));
  assert.ok(truncated.includes("</a>"));
  assert.ok(truncated.includes("4096 ký tự"));
});

test("parseBotCommand & parseCitationInput normalize @botname and Vietnamese citations", () => {
  const cmd = parseBotCommand("/tra@luat_vn_bot hóa đơn điện tử");
  assert.deepEqual(cmd, {
    command: "tra",
    args: "hóa đơn điện tử",
    isSlashCommand: true,
  });

  const citation = parseCitationInput(
    "Điều 10 Nghị định 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số",
    "2025-12-31"
  );
  assert.deepEqual(citation, {
    claim_text: "Hóa đơn điện tử phải có chữ ký số",
    cited_doc_number: "123/2020/NĐ-CP",
    cited_article: "Điều 10",
    as_of_date: "2025-12-31",
  });
});

test("/start and /help respond with bilingual commands, examples, and luat.app disclaimer", async () => {
  for (const commandText of ["/start", "/help", "/help@luat_bot"]) {
    const spy = createSpyTelegram();
    const res = await handleTelegramUpdate(makeTelegramUpdate(commandText), {
      lawClient: createMockLawClient(),
      telegram: spy.sender,
    });
    assert.equal(res.handled, true);
    assert.equal(spy.sent.length, 1);
    const body = spy.sent[0]!.text;
    assert.equal(spy.sent[0]!.parse_mode, "HTML");
    assert.ok(body.includes("/tra"));
    assert.ok(body.includes("/hieuluc"));
    assert.ok(body.includes("/xacminh"));
    assert.ok(body.includes("https://luat.app"));
    assert.ok(body.includes("không phải tư vấn pháp lý"));
  }
});

test("/tra <query> calls searchLaws(limit: 5) and renders grounded Canonical URI + luat.app link", async () => {
  const calls: Array<{ query: string; limit?: number }> = [];
  const spy = createSpyTelegram();
  const client = createMockLawClient({
    async searchLaws(params) {
      calls.push({ query: params.query, limit: params.limit });
      return makeEvidencePack();
    },
  });

  const res = await handleTelegramUpdate(
    makeTelegramUpdate("/tra hóa đơn điện tử"),
    { lawClient: client, telegram: spy.sender }
  );

  assert.equal(res.handled, true);
  assert.equal(res.command, "tra");
  assert.deepEqual(calls, [{ query: "hóa đơn điện tử", limit: 5 }]);
  assert.equal(spy.sent.length, 1);
  const text = spy.sent[0]!.text;
  assert.ok(text.includes("123/2020/NĐ-CP"));
  assert.ok(text.includes("vn/nd/2020/123-nd-cp/art-10/cl-2"));
  assert.ok(text.includes("&lt;bảng mẫu&gt; &amp; phụ lục"));
  assert.ok(text.includes("https://luat.app"));
  assert.ok(text.includes("vanban.chinhphu.vn"));
});

test("/tra truncates oversized multi-item payloads cleanly within 4096 chars", async () => {
  const spy = createSpyTelegram();
  const baseItem = makeEvidencePack().evidence[0]!;
  const hugePack = makeEvidencePack({
    evidence: Array.from({ length: 15 }, (_, idx) => ({
      ...baseItem,
      node_uri: `vn/nd/2020/123-nd-cp/art-${idx + 1}`,
      doc_number: `${idx + 1}/2020/NĐ-CP`,
      excerpt: "Quy định chi tiết về hóa đơn điện tử và chứng từ điện tử. ".repeat(12),
    })),
  });

  await handleTelegramUpdate(makeTelegramUpdate("/tra hóa đơn"), {
    lawClient: createMockLawClient({ searchLaws: async () => hugePack }),
    telegram: spy.sender,
  });

  assert.equal(spy.sent.length, 1);
  assert.ok(spy.sent[0]!.text.length <= TELEGRAM_MAX_MESSAGE_LENGTH);
  assert.ok(spy.sent[0]!.text.includes("luat.app"));
});

test("/hieuluc with vn/ URI calls checkEffectiveness directly", async () => {
  let verifyCalled = false;
  const effCalls: Array<{ doc_uri_or_node_uri: string; as_of_date: string }> = [];
  const spy = createSpyTelegram();

  const client = createMockLawClient({
    async verifyCitation() {
      verifyCalled = true;
      return makeVerifyCitationResponse();
    },
    async checkEffectiveness(params) {
      effCalls.push(params);
      return makeEffectivenessResponse({ as_of_date: params.as_of_date });
    },
  });

  await handleTelegramUpdate(
    makeTelegramUpdate("/hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01"),
    {
      lawClient: client,
      telegram: spy.sender,
      getTodayIsoDate: () => "2026-01-15",
    }
  );

  assert.equal(verifyCalled, false);
  assert.deepEqual(effCalls, [
    {
      doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      as_of_date: "2026-07-01",
    },
  ]);
  const text = spy.sent[0]!.text;
  assert.ok(text.includes("vn/nd/2020/123-nd-cp/art-10/cl-2"));
  assert.ok(text.includes("Còn hiệu lực"));
  assert.ok(text.includes("vn/nd/2026/254-nd-cp"));
});

test("/hieuluc with raw citation calls verifyCitation first then checkEffectiveness", async () => {
  const sequence: string[] = [];
  const spy = createSpyTelegram();

  const client = createMockLawClient({
    async verifyCitation(params) {
      sequence.push(`verify:${params.cited_doc_number}`);
      return makeVerifyCitationResponse();
    },
    async checkEffectiveness(params) {
      sequence.push(`eff:${params.doc_uri_or_node_uri}@${params.as_of_date}`);
      return makeEffectivenessResponse({
        effectiveness_status: "expired",
        as_of_date: params.as_of_date,
      });
    },
  });

  await handleTelegramUpdate(makeTelegramUpdate("/hieuluc 123/2020/NĐ-CP"), {
    lawClient: client,
    telegram: spy.sender,
    getTodayIsoDate: () => "2026-07-05",
  });

  assert.deepEqual(sequence, [
    "verify:123/2020/NĐ-CP",
    "eff:vn/nd/2020/123-nd-cp/art-10/cl-2@2026-07-05",
  ]);
  assert.ok(spy.sent[0]!.text.includes("Hết hiệu lực"));
  assert.ok(spy.sent[0]!.text.includes("123/2020/NĐ-CP"));
});

test("/xacminh verifies citation and displays clear verdict badge", async () => {
  const spy = createSpyTelegram();
  const client = createMockLawClient({
    async verifyCitation(params) {
      assert.equal(params.cited_doc_number, "123/2020/NĐ-CP");
      assert.equal(params.cited_article, "Điều 10");
      return makeVerifyCitationResponse({
        verdict: "contradicted",
        citation_exists: true,
        effective_on_date: false,
      });
    },
  });

  await handleTelegramUpdate(
    makeTelegramUpdate("/xacminh Điều 10 123/2020/NĐ-CP | Không cần chữ ký số"),
    {
      lawClient: client,
      telegram: spy.sender,
      getTodayIsoDate: () => "2026-07-05",
    }
  );

  assert.equal(spy.sent.length, 1);
  const text = spy.sent[0]!.text;
  assert.ok(text.includes("KHÔNG PHÙ HỢP"));
  assert.ok(text.includes("Không còn hiệu lực"));
  assert.ok(text.includes("vn/nd/2020/123-nd-cp/art-10/cl-2"));
});

test("empty argument hints, unknown command, and non-command messages behave cleanly", async () => {
  for (const emptyCmd of ["/tra", "/hieuluc", "/xacminh"]) {
    let apiCalled = false;
    const spy = createSpyTelegram();
    await handleTelegramUpdate(makeTelegramUpdate(emptyCmd), {
      lawClient: createMockLawClient({
        searchLaws: async () => {
          apiCalled = true;
          return makeEvidencePack();
        },
        checkEffectiveness: async () => {
          apiCalled = true;
          return makeEffectivenessResponse();
        },
        verifyCitation: async () => {
          apiCalled = true;
          return makeVerifyCitationResponse();
        },
      }),
      telegram: spy.sender,
    });
    assert.equal(apiCalled, false);
    assert.ok(spy.sent[0]!.text.includes("Cách dùng"));
  }

  const unknownSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/khongtontai test"), {
    lawClient: createMockLawClient(),
    telegram: unknownSpy.sender,
  });
  assert.ok(unknownSpy.sent[0]!.text.includes("Lệnh không được hỗ trợ"));
  assert.ok(unknownSpy.sent[0]!.text.includes("/help"));

  const groupSpy = createSpyTelegram();
  const groupRes = await handleTelegramUpdate(
    makeTelegramUpdate("nói chuyện bình thường trong nhóm", "group"),
    { lawClient: createMockLawClient(), telegram: groupSpy.sender }
  );
  assert.equal(groupRes.handled, false);
  assert.equal(groupSpy.sent.length, 0);
});

test("API 401, 402, 429, AI_DISABLED, and network errors format Vietnamese text & redact secrets", async () => {
  const cases: Array<{ name: string; err: unknown; expectedSnippet: string }> = [
    {
      name: "401 Unauthorized",
      err: new DosLawApiError(
        `Invalid Bearer ${FAKE_DOS_API_KEY}`,
        401,
        { error: { code: "UNAUTHORIZED" } },
        "UNAUTHORIZED"
      ),
      expectedSnippet: "401 Unauthorized",
    },
    {
      name: "402 Payment Required",
      err: new DosLawApiError(
        "Quota exhausted",
        402,
        { error: { type: "insufficient_quota" } },
        undefined,
        undefined,
        "insufficient_quota"
      ),
      expectedSnippet: "402 Payment Required",
    },
    {
      name: "429 Rate Limited",
      err: new DosLawApiError(
        "Too many requests",
        429,
        { error: { code: "RATE_LIMITED" } },
        "RATE_LIMITED",
        undefined,
        "rate_limit_error",
        15
      ),
      expectedSnippet: "15 giây",
    },
    {
      name: "AI_DISABLED",
      err: new DosLawApiError(
        "AI feature disabled",
        403,
        { error: { code: "AI_DISABLED" } },
        "AI_DISABLED"
      ),
      expectedSnippet: "AI_DISABLED",
    },
    {
      name: "Network error leaking bot token & API key",
      err: new TypeError(
        `fetch failed for https://api.telegram.org/bot${FAKE_BOT_TOKEN}/sendMessage with key ${FAKE_DOS_API_KEY}`
      ),
      expectedSnippet: "Không thể kết nối tới máy chủ",
    },
  ];

  for (const tc of cases) {
    const spy = createSpyTelegram();
    const errorLogs: string[] = [];
    const res = await handleTelegramUpdate(makeTelegramUpdate("/tra thuế GTGT"), {
      lawClient: createMockLawClient({
        searchLaws: async () => {
          throw tc.err;
        },
      }),
      telegram: spy.sender,
      secrets: [FAKE_BOT_TOKEN, FAKE_DOS_API_KEY, FAKE_WEBHOOK_SECRET],
      onError: (msg) => errorLogs.push(msg),
    });

    assert.equal(res.error, true, tc.name);
    assert.equal(spy.sent.length, 1, tc.name);
    const reply = spy.sent[0]!.text;
    assert.ok(reply.includes(tc.expectedSnippet), `${tc.name}: ${reply}`);
    assert.ok(!reply.includes(FAKE_BOT_TOKEN), `${tc.name}: leaked bot token in reply`);
    assert.ok(!reply.includes(FAKE_DOS_API_KEY), `${tc.name}: leaked API key in reply`);

    assert.equal(errorLogs.length, 1, tc.name);
    assert.ok(!errorLogs[0]!.includes(FAKE_BOT_TOKEN), `${tc.name}: leaked bot token in log`);
    assert.ok(!errorLogs[0]!.includes(FAKE_DOS_API_KEY), `${tc.name}: leaked API key in log`);
  }
});

test("webhook secret verification and HTTP handler (401, 200, 400, 413, 405, /healthz)", async () => {
  assert.equal(verifyTelegramWebhookSecret(FAKE_WEBHOOK_SECRET, FAKE_WEBHOOK_SECRET), true);
  assert.equal(verifyTelegramWebhookSecret("wrong-secret", FAKE_WEBHOOK_SECRET), false);
  assert.equal(verifyTelegramWebhookSecret(undefined, FAKE_WEBHOOK_SECRET), false);
  assert.equal(verifyTelegramWebhookSecret(["a", "b"], FAKE_WEBHOOK_SECRET), false);
  assert.equal(verifyTelegramWebhookSecret(undefined, undefined), true);

  const spy = createSpyTelegram();
  const handler = createTelegramWebhookHandler({
    lawClient: createMockLawClient(),
    telegram: spy.sender,
    webhookSecret: FAKE_WEBHOOK_SECRET,
    webhookPath: "/webhook",
    secrets: [FAKE_BOT_TOKEN, FAKE_DOS_API_KEY, FAKE_WEBHOOK_SECRET],
  });

  const server = createServer(handler);
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    const healthRes = await fetch(`${base}/healthz`);
    assert.equal(healthRes.status, 200);

    const getWebhookRes = await fetch(`${base}/webhook`);
    assert.equal(getWebhookRes.status, 405);

    const unauthRes = await fetch(`${base}/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(makeTelegramUpdate("/start")),
    });
    assert.equal(unauthRes.status, 401);
    assert.equal(spy.sent.length, 0);

    const okRes = await fetch(`${base}/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": FAKE_WEBHOOK_SECRET,
      },
      body: JSON.stringify(makeTelegramUpdate("/start")),
    });
    assert.equal(okRes.status, 200);
    assert.equal(spy.sent.length, 1);

    const badJsonRes = await fetch(`${base}/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": FAKE_WEBHOOK_SECRET,
      },
      body: "{not-json",
    });
    assert.equal(badJsonRes.status, 400);

    const oversizedBody = JSON.stringify({
      update_id: 99,
      padding: "x".repeat(1024 * 1024 + 64),
    });
    const tooLargeRes = await fetch(`${base}/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": FAKE_WEBHOOK_SECRET,
      },
      body: oversizedBody,
    });
    assert.equal(tooLargeRes.status, 413);
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
});

test("createTelegramClient, startPolling AbortSignal shutdown, and loadBotConfig work offline", async () => {
  const controller = new AbortController();
  const requests: Array<{ url: string; body: string }> = [];
  let pollCount = 0;

  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : "";
    requests.push({ url, body });

    if (url.endsWith("/getUpdates")) {
      pollCount++;
      if (pollCount === 1) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: [makeTelegramUpdate("/help")],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      controller.abort();
      return new Response(JSON.stringify({ ok: true, result: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (url.endsWith("/sendMessage")) {
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    throw new Error(`Unexpected URL: ${url}`);
  };

  const telegram = createTelegramClient({
    botToken: FAKE_BOT_TOKEN,
    apiBaseUrl: "https://mock.telegram.local",
    fetchImpl: mockFetch,
  });

  await startPolling({
    telegram,
    lawClient: createMockLawClient(),
    signal: controller.signal,
    pollTimeoutSeconds: 1,
    secrets: [FAKE_BOT_TOKEN, FAKE_DOS_API_KEY],
  });

  assert.equal(pollCount, 2);
  assert.ok(requests.some((r) => r.url.endsWith("/sendMessage")));

  const config = loadBotConfig({
    TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
    DOS_API_KEY: FAKE_DOS_API_KEY,
  });
  assert.equal(config.botMode, "polling");
  assert.equal(config.dosLawBaseUrl, DEFAULT_LAW_BASE_URL);

  const realClient: LawApiClient = await createDosLawClient({
    apiKey: FAKE_DOS_API_KEY,
    baseUrl: DEFAULT_LAW_BASE_URL,
    fetch: mockFetch,
  });
  assert.equal(typeof realClient.searchLaws, "function");
  assert.equal(typeof realClient.checkEffectiveness, "function");
  assert.equal(typeof realClient.verifyCitation, "function");
});

test("/hieuluc unresolvable citation and empty /tra results render helpful Vietnamese guidance", async () => {
  let checkCalled = false;
  const spy = createSpyTelegram();
  const client = createMockLawClient({
    async verifyCitation() {
      return makeVerifyCitationResponse({
        verdict: "not_found",
        citation_exists: false,
        effective_on_date: null,
        evidence_pack: makeEvidencePack({
          confidence: "insufficient_evidence",
          evidence: [],
        }),
      });
    },
    async checkEffectiveness() {
      checkCalled = true;
      return makeEffectivenessResponse();
    },
    async searchLaws() {
      return makeEvidencePack({
        confidence: "insufficient_evidence",
        evidence: [],
        warnings: ["Không tìm thấy văn bản phù hợp."],
      });
    },
  });

  await handleTelegramUpdate(makeTelegramUpdate("/hieuluc 999/2099/NĐ-CP"), {
    lawClient: client,
    telegram: spy.sender,
  });
  assert.equal(checkCalled, false);
  assert.ok(spy.sent[0]!.text.includes("Không xác định được Canonical URI"));

  await handleTelegramUpdate(makeTelegramUpdate("/tra cụm từ không tồn tại"), {
    lawClient: client,
    telegram: spy.sender,
  });
  assert.ok(spy.sent[1]!.text.includes("Không tìm thấy điều khoản khớp"));
  assert.ok(spy.sent[1]!.text.includes("https://luat.app"));
});
