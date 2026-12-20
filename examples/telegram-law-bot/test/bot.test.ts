import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import type {
  CaseLawPrecedentDetail,
  CaseLawSearchOutput,
  CheckBusinessRiskResponse,
  CheckEffectivenessResponse,
  CheckInvoiceVendorRiskResponse,
  DosLawApiError as DosLawApiErrorType,
  EvidencePack,
  VerifyCitationResponse,
} from "@dos.ai/law";
import {
  handleTelegramUpdate,
  isCaseLawSlugInput,
  isValidIsoCalendarDate,
  isValidVietnameseTaxCode,
  parseBotCommand,
  parseCitationInput,
  parseInvoiceCommandArgs,
  type LawApiClient,
  type TelegramSendMessageParams,
  type TelegramUpdate,
} from "../src/bot.ts";
import {
  ensureTelegramMaxLength,
  escapeHtml,
  escapeMarkdownV2,
  redactSecrets,
  sanitizeAnLeOfficialUrl,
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

function makeCaseLawDetail(
  overrides?: Partial<CaseLawPrecedentDetail>
): CaseLawPrecedentDetail {
  return {
    id: "01950000-0000-7000-8000-000000000010",
    slug: "an-le-so-01-2016-al",
    precedent_number: "Án lệ số 01/2016/AL",
    title: "Về vụ án giết người <tình tiết tăng nặng> & đồng phạm",
    decision_number: "220/QĐ-CA",
    promulgated_date: "2016-04-06",
    effective_date: "2016-06-01",
    status: "active",
    domain_slug: "hinh-su",
    legal_issue:
      "Phân biệt đồng phạm tội giết người với tội cố ý gây thương tích khi người chủ mưu chỉ thuê đánh gây thương tích.",
    situation_summary:
      "Bị cáo A thuê B đánh nạn nhân nhưng không chỉ đạo tước đoạt tính mạng.",
    legal_solution:
      "Tòa án xác định trách nhiệm hình sự theo ý thức chủ quan của từng bị cáo.",
    source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND001",
    updated_at: "2026-01-01T00:00:00Z",
    legal_basis_count: 1,
    linked_legal_basis_count: 1,
    full_text: "Nội dung đầy đủ của án lệ số 01/2016/AL...",
    legal_bases: [
      {
        id: "basis-1",
        citation_text: "Điều 93 Bộ luật Hình sự 1999",
        doc_uri: "vn/bl/1999/15-1999-qh10",
        node_uri: "vn/bl/1999/15-1999-qh10/art-93",
        linked_doc_title: "Bộ luật Hình sự",
        ordinal: 1,
      },
    ],
    ...overrides,
  };
}

function makeCaseLawSearchOutput(
  overrides?: Partial<CaseLawSearchOutput>
): CaseLawSearchOutput {
  const detail = makeCaseLawDetail();
  return {
    items: [
      {
        id: detail.id,
        slug: detail.slug,
        precedent_number: detail.precedent_number,
        title: detail.title,
        decision_number: detail.decision_number,
        promulgated_date: detail.promulgated_date,
        effective_date: detail.effective_date,
        status: detail.status,
        domain_slug: detail.domain_slug,
        legal_issue: detail.legal_issue,
        situation_summary: detail.situation_summary,
        legal_solution: detail.legal_solution,
        source_url: detail.source_url,
        updated_at: detail.updated_at,
        legal_basis_count: detail.legal_basis_count,
        linked_legal_basis_count: detail.linked_legal_basis_count,
      },
    ],
    total: 1,
    page: 1,
    limit: 5,
    facets: {
      domains: [{ domain_slug: "hinh-su", count: 1 }],
      statuses: [{ status: "active", count: 1 }],
      years: [{ year: 2016, count: 1 }],
    },
    ...overrides,
  };
}

function makeBusinessRiskResponse(
  overrides?: Partial<CheckBusinessRiskResponse>
): CheckBusinessRiskResponse {
  return {
    tax_code: "0101234567",
    evaluated_at: "2026-06-15T10:00:00Z",
    entity_profile: {
      entity_kind: "enterprise",
      official_name: "Công ty TNHH Thương mại <Minh & Anh>",
      official_address: "Số 10 Phố Huế, Hà Nội",
      tax_department: "Chi cục Thuế khu vực I",
      tax_status_code: "00",
      tax_status_verbatim: "NNT đang hoạt động (đã được cấp GCN ĐKT)",
      primary_industry: { code: "4690", name: "Bán buôn tổng hợp" },
      industries: [{ code: "4690", name: "Bán buôn tổng hợp" }],
      provider: "casso_idkit",
      degraded: false,
      fetched_at: "2026-06-15T09:59:00Z",
    },
    overall_status: "no_adverse_record",
    confirmed_signals: [],
    upcoming_notices: [],
    fuzzy_candidates: [],
    official_deep_links: {
      gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
      gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
      gdt_public_disclosure: "https://www.gdt.gov.vn/",
      moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
      procurement_violators: "https://muasamcong.mpi.gov.vn/",
      court_judgments_search: "https://congbobanan.toaan.gov.vn/",
    },
    coverage_disclaimers: [
      "Dữ liệu tổng hợp từ nguồn công khai của cơ quan nhà nước.",
    ],
    ...overrides,
  };
}

function makeInvoiceVendorRiskResponse(
  overrides?: Partial<CheckInvoiceVendorRiskResponse>
): CheckInvoiceVendorRiskResponse {
  return {
    tax_code: "0101234567",
    invoice_date: "2025-06-15",
    temporal_verdict: "no_notice_recorded_verify_directly",
    applicable_regime: {
      regime_label: "Nghị định 123/2020/NĐ-CP & Luật Thuế GTGT 48/2024/QH15",
      gate4_approved: true,
      cashless_threshold_vnd: 5_000_000,
      cashless_proof_required: "mandatory",
    },
    earliest_subsequent_adverse_notice_date: null,
    triggering_notices: [],
    statutory_citations: [
      {
        node_uri: "vn/nd/2020/123-nd-cp/art-10",
        doc_number: "123/2020/NĐ-CP",
        heading: "Điều 10. Nội dung của hóa đơn",
      },
    ],
    explanatory_dossier_checklist: [],
    warnings: [],
    business_risk_summary: makeBusinessRiskResponse(),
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
    searchCaseLawPrecedents:
      partial?.searchCaseLawPrecedents ?? (async () => makeCaseLawSearchOutput()),
    getCaseLawPrecedent:
      partial?.getCaseLawPrecedent ?? (async () => makeCaseLawDetail()),
    checkBusinessRisk:
      partial?.checkBusinessRisk ?? (async () => makeBusinessRiskResponse()),
    checkInvoiceVendorRisk:
      partial?.checkInvoiceVendorRisk ??
      (async () => makeInvoiceVendorRiskResponse()),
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
    assert.ok(body.includes("/anle"));
    assert.ok(body.includes("/mst"));
    assert.ok(body.includes("/hoadon"));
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
  for (const emptyCmd of ["/tra", "/hieuluc", "/xacminh", "/anle", "/mst", "/hoadon"]) {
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
        searchCaseLawPrecedents: async () => {
          apiCalled = true;
          return makeCaseLawSearchOutput();
        },
        getCaseLawPrecedent: async () => {
          apiCalled = true;
          return makeCaseLawDetail();
        },
        checkBusinessRisk: async () => {
          apiCalled = true;
          return makeBusinessRiskResponse();
        },
        checkInvoiceVendorRisk: async () => {
          apiCalled = true;
          return makeInvoiceVendorRiskResponse();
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
  assert.equal(typeof realClient.searchCaseLawPrecedents, "function");
  assert.equal(typeof realClient.getCaseLawPrecedent, "function");
  assert.equal(typeof realClient.checkBusinessRisk, "function");
  assert.equal(typeof realClient.checkInvoiceVendorRisk, "function");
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

test("validators: MST (10, 10-3, 12 CCCD), ISO calendar date, case-law slug, and anle.toaan.gov.vn URL", () => {
  assert.equal(isValidVietnameseTaxCode("0101234567"), true);
  assert.equal(isValidVietnameseTaxCode("0101234567-001"), true);
  assert.equal(isValidVietnameseTaxCode("001090123456"), true);
  assert.equal(isValidVietnameseTaxCode("010123456"), false);
  assert.equal(isValidVietnameseTaxCode("01012345678"), false);
  assert.equal(isValidVietnameseTaxCode("0101234567-01"), false);
  assert.equal(isValidVietnameseTaxCode("010123456A"), false);

  assert.equal(isValidIsoCalendarDate("2025-06-15"), true);
  assert.equal(isValidIsoCalendarDate("2024-02-29"), true);
  assert.equal(isValidIsoCalendarDate("2025-02-29"), false);
  assert.equal(isValidIsoCalendarDate("2025-02-30"), false);
  assert.equal(isValidIsoCalendarDate("15-06-2025"), false);

  assert.equal(isCaseLawSlugInput("an-le-so-01-2016-al"), true);
  assert.equal(isCaseLawSlugInput("AN-LE-SO-70-2023-AL"), true);
  assert.equal(isCaseLawSlugInput("thue"), false);
  assert.equal(isCaseLawSlugInput("thue-gtgt"), false);
  assert.equal(isCaseLawSlugInput("hop-dong"), false);
  assert.equal(isCaseLawSlugInput("tranh chấp đất đai"), false);
  assert.equal(isCaseLawSlugInput("-an-le-01"), false);

  assert.equal(
    sanitizeAnLeOfficialUrl("https://anle.toaan.gov.vn/webcenter/portal/anle/home"),
    "https://anle.toaan.gov.vn/webcenter/portal/anle/home"
  );
  assert.equal(sanitizeAnLeOfficialUrl("http://anle.toaan.gov.vn/anle"), null);
  assert.equal(sanitizeAnLeOfficialUrl("https://anle.toaan.gov.vn.evil.example/a"), null);
  assert.equal(sanitizeAnLeOfficialUrl("https://user:pass@anle.toaan.gov.vn/a"), null);
  assert.equal(sanitizeAnLeOfficialUrl("javascript:alert(1)"), null);
});

test("/anle <query> searches precedents, escapes HTML, verifies official URL, and includes statutory hierarchy disclaimer", async () => {
  const searchCalls: Array<{ q?: string; limit?: number }> = [];
  const spy = createSpyTelegram();
  const baseItem = makeCaseLawSearchOutput().items[0]!;
  const client = createMockLawClient({
    async searchCaseLawPrecedents(input) {
      searchCalls.push({ q: input?.q, limit: input?.limit });
      return makeCaseLawSearchOutput({
        total: 2,
        items: [
          baseItem,
          {
            ...baseItem,
            id: "id-2",
            slug: "an-le-so-02-2016-al",
            precedent_number: "Án lệ số 02/2016/AL",
            status: "superseded",
            source_url: "https://spoofed.example.com/fake-anle",
          },
        ],
      });
    },
  });

  const res = await handleTelegramUpdate(
    makeTelegramUpdate("/anle tranh chấp đất đai"),
    { lawClient: client, telegram: spy.sender }
  );

  assert.equal(res.handled, true);
  assert.equal(res.command, "anle");
  assert.deepEqual(searchCalls, [{ q: "tranh chấp đất đai", limit: 5 }]);
  const text = spy.sent[0]!.text;
  assert.ok(text.includes("Án lệ số 01/2016/AL"));
  assert.ok(text.includes("&lt;tình tiết tăng nặng&gt; &amp; đồng phạm"));
  assert.ok(text.includes("Đang áp dụng (active)"));
  assert.ok(text.includes("Đã bị thay thế (superseded)"));
  assert.ok(text.includes("https://anle.toaan.gov.vn/"));
  assert.ok(!text.includes("spoofed.example.com"));
  assert.ok(text.includes("không thay thế văn bản quy phạm pháp luật"));
});

test("/anle <slug> calls getCaseLawPrecedent and renders revoked status + verified URL + disclaimer", async () => {
  const slugs: string[] = [];
  const spy = createSpyTelegram();
  const client = createMockLawClient({
    async getCaseLawPrecedent(slug) {
      slugs.push(slug);
      return makeCaseLawDetail({
        slug,
        precedent_number: "Án lệ số 08/2016/AL",
        status: "revoked",
      });
    },
  });

  const res = await handleTelegramUpdate(
    makeTelegramUpdate("/anle AN-LE-SO-08-2016-AL"),
    { lawClient: client, telegram: spy.sender }
  );

  assert.equal(res.handled, true);
  assert.equal(res.command, "anle");
  assert.deepEqual(slugs, ["an-le-so-08-2016-al"]);
  const text = spy.sent[0]!.text;
  assert.ok(text.includes("Án lệ số 08/2016/AL"));
  assert.ok(text.includes("Đã bãi bỏ (revoked)"));
  assert.ok(text.includes("vn/bl/1999/15-1999-qh10/art-93"));
  assert.ok(text.includes("https://anle.toaan.gov.vn/"));
  assert.ok(text.includes("không thay thế văn bản quy phạm pháp luật"));

  // Slug 404 falls back cleanly to keyword search
  const fallbackSearches: string[] = [];
  const fallbackSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/anle an-le-999-2099-al"), {
    lawClient: createMockLawClient({
      async getCaseLawPrecedent() {
        throw new DosLawApiError("Not found", 404, { error: { code: "NOT_FOUND" } }, "NOT_FOUND");
      },
      async searchCaseLawPrecedents(input) {
        fallbackSearches.push(input?.q ?? "");
        return makeCaseLawSearchOutput();
      },
    }),
    telegram: fallbackSpy.sender,
  });
  assert.deepEqual(fallbackSearches, ["an-le-999-2099-al"]);
  assert.ok(fallbackSpy.sent[0]!.text.includes("Tra cứu Án lệ TANDTC"));
});

test("/mst validates 10, 10-3, 12-digit CCCD MSTs, renders PASS vs HOLD, and fails closed on errors", async () => {
  // 1. Invalid MST rejected locally without calling API
  let called = false;
  const invalidSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/mst 12345"), {
    lawClient: createMockLawClient({
      checkBusinessRisk: async () => {
        called = true;
        return makeBusinessRiskResponse();
      },
    }),
    telegram: invalidSpy.sender,
  });
  assert.equal(called, false);
  assert.ok(invalidSpy.sent[0]!.text.includes("Mã số thuế không hợp lệ"));

  // 2. Valid 10-3 branch MST -> PASS
  const passSpy = createSpyTelegram();
  const seenCodes: string[] = [];
  await handleTelegramUpdate(makeTelegramUpdate("/mst 0101234567-001"), {
    lawClient: createMockLawClient({
      checkBusinessRisk: async (req) => {
        seenCodes.push(req.tax_code);
        return makeBusinessRiskResponse({ tax_code: req.tax_code });
      },
    }),
    telegram: passSpy.sender,
  });
  assert.deepEqual(seenCodes, ["0101234567-001"]);
  assert.ok(passSpy.sent[0]!.text.includes("ĐẠT (PASS)"));
  assert.ok(passSpy.sent[0]!.text.includes("&lt;Minh &amp; Anh&gt;"));

  // 3. Valid 12-digit CCCD MST with adverse bulletin -> HOLD
  const holdSpy = createSpyTelegram();
  await handleTelegramUpdate(makeTelegramUpdate("/mst 001090123456"), {
    lawClient: createMockLawClient({
      checkBusinessRisk: async (req) =>
        makeBusinessRiskResponse({
          tax_code: req.tax_code,
          overall_status: "adverse_bulletin_recorded",
          entity_profile: {
            ...makeBusinessRiskResponse().entity_profile,
            entity_kind: "household",
            tax_status_code: "06",
            tax_status_verbatim: "NNT không hoạt động tại địa chỉ đã đăng ký",
          },
          confirmed_signals: [
            {
              record_id: "rec-1",
              notice_type: "tax_abandoned_address",
              source_name: "Tổng cục Thuế",
              notice_number: "TB-123/CCT",
              issuing_authority: "Chi cục Thuế Ba Đình",
              notice_date: "2026-01-10",
              effective_from: "2026-01-10",
              effective_to: null,
              status_summary_verbatim: "Bỏ địa chỉ kinh doanh <rủi ro cao>",
              amount_vnd: null,
              source_url: "https://tracuunnt.gdt.gov.vn/notice/123",
              synced_at: "2026-06-15T00:00:00Z",
              match_confidence: "exact_mst",
              is_active: true,
            },
          ],
        }),
    }),
    telegram: holdSpy.sender,
  });
  assert.ok(holdSpy.sent[0]!.text.includes("CHẶN THANH TOÁN (HOLD)"));
  assert.ok(holdSpy.sent[0]!.text.includes("&lt;rủi ro cao&gt;"));

  // 4. Fail-closed HOLD on API/network error + secret redaction
  const errSpy = createSpyTelegram();
  const res = await handleTelegramUpdate(makeTelegramUpdate("/mst 0101234567"), {
    lawClient: createMockLawClient({
      checkBusinessRisk: async () => {
        throw new TypeError(`fetch failed using ${FAKE_DOS_API_KEY}`);
      },
    }),
    telegram: errSpy.sender,
    secrets: [FAKE_BOT_TOKEN, FAKE_DOS_API_KEY],
  });
  assert.equal(res.error, true);
  assert.ok(errSpy.sent[0]!.text.includes("CHẶN THANH TOÁN (HOLD)"));
  assert.ok(!errSpy.sent[0]!.text.includes(FAKE_DOS_API_KEY));
});

test("/hoadon parses arguments, preserves point-in-time issued_before_notice, renders HOLD vs PASS, and fails closed", async () => {
  // 1. Argument parsing checks
  const parsedFull = parseInvoiceCommandArgs(
    "0101234567 2025-06-15 vat_einvoice 25000000"
  );
  assert.equal(parsedFull.ok, true);
  if (parsedFull.ok) {
    assert.deepEqual(parsedFull.params, {
      tax_code: "0101234567",
      invoice_date: "2025-06-15",
      invoice_type: "vat_einvoice",
      invoice_amount_vnd: 25_000_000,
    });
  }

  const parsedAmountOnly = parseInvoiceCommandArgs("0101234567 2025-06-15 15,000,000");
  assert.equal(parsedAmountOnly.ok, true);
  if (parsedAmountOnly.ok) {
    assert.deepEqual(parsedAmountOnly.params, {
      tax_code: "0101234567",
      invoice_date: "2025-06-15",
      invoice_amount_vnd: 15_000_000,
    });
  }

  // Vietnamese dot thousands separators must never be misparsed as decimals
  const parsedDotThousands20k = parseInvoiceCommandArgs("0101234567 2025-06-15 20.000");
  assert.equal(parsedDotThousands20k.ok, true);
  if (parsedDotThousands20k.ok) {
    assert.equal(parsedDotThousands20k.params.invoice_amount_vnd, 20_000);
  }
  const parsedDotThousands25m = parseInvoiceCommandArgs(
    "0101234567 2025-06-15 vat_einvoice 25.000.000"
  );
  assert.equal(parsedDotThousands25m.ok, true);
  if (parsedDotThousands25m.ok) {
    assert.equal(parsedDotThousands25m.params.invoice_amount_vnd, 25_000_000);
  }
  assert.equal(parseInvoiceCommandArgs("0101234567 2025-06-15 20.5").ok, false);
  assert.equal(parseInvoiceCommandArgs("0101234567 2025-06-15 20.000.00").ok, false);

  const parsedBadDate = parseInvoiceCommandArgs("0101234567 2025-02-30");
  assert.equal(parsedBadDate.ok, false);

  // 2. Clean invoice -> PASS
  const passSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/hoadon 0101234567 2025-06-15 vat_einvoice 25000000"),
    {
      lawClient: createMockLawClient(),
      telegram: passSpy.sender,
    }
  );
  assert.ok(passSpy.sent[0]!.text.includes("ĐẠT (PASS)"));
  assert.ok(passSpy.sent[0]!.text.includes("5.000.000 đ"));

  // 3. Point-in-time issued_before_notice preserved (even when seller currently has adverse status)
  const beforeNoticeSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/hoadon 0101234567 2025-03-01 vat_einvoice 10000000"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async (req) =>
          makeInvoiceVendorRiskResponse({
            tax_code: req.tax_code,
            invoice_date: req.invoice_date,
            temporal_verdict: "issued_before_notice",
            earliest_subsequent_adverse_notice_date: "2025-08-01",
            explanatory_dossier_checklist: [
              {
                item_code: "bank_slip",
                title_vi: "Chứng từ thanh toán không dùng tiền mặt",
                required_level: "mandatory",
                notes_vi: "Lưu ủy nhiệm chi / sao kê ngân hàng <bản gốc>",
              },
            ],
            business_risk_summary: makeBusinessRiskResponse({
              overall_status: "adverse_bulletin_recorded",
              entity_profile: {
                ...makeBusinessRiskResponse().entity_profile,
                tax_status_code: "06",
              },
            }),
          }),
      }),
      telegram: beforeNoticeSpy.sender,
    }
  );
  const beforeText = beforeNoticeSpy.sent[0]!.text;
  assert.ok(beforeText.includes("issued_before_notice"));
  assert.ok(beforeText.includes("ĐẠT (PASS — issued_before_notice)"));
  assert.ok(!beforeText.includes("CHẶN THANH TOÁN (HOLD)"));
  assert.ok(beforeText.includes("2025-08-01"));
  assert.ok(beforeText.includes("&lt;bản gốc&gt;"));

  // 4. Issued during adverse notice window -> HOLD
  const holdSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/hoadon 0101234567 2025-09-01 pos_cash_register 8000000"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async (req) =>
          makeInvoiceVendorRiskResponse({
            tax_code: req.tax_code,
            invoice_date: req.invoice_date,
            temporal_verdict: "issued_during_adverse_notice_window",
            triggering_notices: [
              {
                record_id: "trig-1",
                notice_type: "tax_high_risk_invoice",
                source_name: "Tổng cục Thuế",
                notice_number: "TB-999/CT",
                issuing_authority: "Cục Thuế TP.HCM",
                notice_date: "2025-08-01",
                effective_from: "2025-08-01",
                effective_to: null,
                status_summary_verbatim: "Người bán thuộc danh sách rủi ro cao về hóa đơn",
                amount_vnd: null,
                source_url: "https://hoadondientu.gdt.gov.vn/notice/999",
                synced_at: "2026-06-15T00:00:00Z",
                match_confidence: "exact_mst",
                is_active: true,
              },
            ],
          }),
      }),
      telegram: holdSpy.sender,
    }
  );
  assert.ok(holdSpy.sent[0]!.text.includes("CHẶN THANH TOÁN (HOLD)"));
  assert.ok(holdSpy.sent[0]!.text.includes("TB-999/CT"));

  // 4b. Degraded business_risk_summary under no_notice_recorded_verify_directly -> fail-closed HOLD
  const degradedSpy = createSpyTelegram();
  await handleTelegramUpdate(
    makeTelegramUpdate("/hoadon 0101234567 2025-06-15 vat_einvoice 25000000"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async () =>
          makeInvoiceVendorRiskResponse({
            temporal_verdict: "no_notice_recorded_verify_directly",
            business_risk_summary: makeBusinessRiskResponse({
              entity_profile: {
                ...makeBusinessRiskResponse().entity_profile,
                degraded: true,
              },
            }),
          }),
      }),
      telegram: degradedSpy.sender,
    }
  );
  assert.ok(degradedSpy.sent[0]!.text.includes("CHẶN THANH TOÁN (HOLD)"));

  // 5. Fail-closed HOLD on API 503 error
  const failSpy = createSpyTelegram();
  const failRes = await handleTelegramUpdate(
    makeTelegramUpdate("/hoadon 0101234567 2025-09-01"),
    {
      lawClient: createMockLawClient({
        checkInvoiceVendorRisk: async () => {
          throw new DosLawApiError("Service unavailable", 503, {
            error: { code: "INTERNAL_ERROR" },
          });
        },
      }),
      telegram: failSpy.sender,
    }
  );
  assert.equal(failRes.error, true);
  assert.ok(failSpy.sent[0]!.text.includes("CHẶN THANH TOÁN (HOLD)"));
});
