/**
 * Native Deno 2 test suite for the Deno Deploy Edge BFF & Legal Watch starter.
 * Uses an ephemeral loopback `Deno.serve({ hostname: "127.0.0.1", port: 0 })`
 * mock DOS Legal API server with zero external network calls and zero 3P deps.
 */

import {
  handleLawRequest,
  isConsolidatedLegalDocRef,
  isValidCanonicalUri,
  redactSecrets,
  validateLawBaseUrl,
  type LawAppConfig,
  type StructuredLogEntry,
} from "../src/handler.ts";
import {
  createDenoKvReplayStore,
  InMemoryReplayStore,
  MAX_WEBHOOK_BODY_BYTES,
  signWebhookPayload,
  type DenoKvLike,
} from "../src/webhook.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function assertEquals<T>(actual: T, expected: T, label?: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error(
      `Assertion failed${label ? ` (${label})` : ""}: expected ${e}, got ${a}`
    );
  }
}

interface MockServerContext {
  baseUrl: string;
  requests: Array<{
    method: string;
    path: string;
    query: string;
    authorization: string | null;
    bodyText: string;
  }>;
  setRiskStatus(status: number, body?: Record<string, unknown>): void;
  setCatalogDegraded(degraded: boolean): void;
  shutdown(): Promise<void>;
}

function startMockDosLawServer(): MockServerContext {
  const requests: MockServerContext["requests"] = [];
  let riskStatus = 200;
  let riskErrorBody: Record<string, unknown> | undefined;
  let catalogDegraded = false;

  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    async (req: Request): Promise<Response> => {
      const url = new URL(req.url);
      const bodyText =
        req.method === "POST" || req.method === "PUT" ? await req.text() : "";
      requests.push({
        method: req.method,
        path: url.pathname,
        query: url.search,
        authorization: req.headers.get("authorization"),
        bodyText,
      });

      if (req.method === "POST" && url.pathname === "/v1/law/search") {
        return Response.json({
          query: JSON.parse(bodyText).query,
          evidence: [
            {
              doc_number: "123/2020/NĐ-CP",
              node_uri: "vn/nd/2020/123-nd-cp/art-10",
              title: "Nghị định 123/2020/NĐ-CP về hóa đơn điện tử",
              excerpt: "Nội dung hóa đơn điện tử <script>alert(1)</script>.",
              effectiveness_at_date: "in_force",
            },
            {
              doc_number: "15/VBHN-BTC",
              node_uri: "vn/vbhn/2024/15-vbhn-btc/art-1",
              title: "Văn bản hợp nhất về thuế GTGT",
              excerpt: "Tổng hợp quy định thuế giá trị gia tăng.",
              effectiveness_at_date: "in_force",
            },
          ],
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/catalog") {
        return Response.json({
          items: [
            {
              doc_uri: "vn/nd/2020/123-nd-cp",
              doc_number: "123/2020/NĐ-CP",
              title: "Nghị định 123/2020/NĐ-CP",
            },
            {
              doc_uri: "vn/vbhn/2024/15-vbhn-btc",
              doc_number: "15/VBHN-BTC",
              title: "Văn bản hợp nhất 15/VBHN-BTC",
            },
          ],
          total: 2,
          degraded: catalogDegraded,
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/effectiveness") {
        const parsed = JSON.parse(bodyText) as {
          doc_uri_or_node_uri: string;
          as_of_date: string;
        };
        return Response.json({
          uri: parsed.doc_uri_or_node_uri,
          as_of_date: parsed.as_of_date,
          status: "in_force",
          effective_from: "2022-07-01",
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/templates") {
        return Response.json({
          items: [
            {
              id: "curated:hdld-khong-xac-dinh-thoi-han",
              title: "Hợp đồng lao động không xác định thời hạn",
              file_type: "docx",
              docx_download_path:
                "/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx",
            },
            {
              id: "proc:dang-ky-kinh-doanh-01",
              title: "Đề nghị đăng ký doanh nghiệp",
              file_type: "pdf",
              docx_download_path: null,
            },
          ],
          total: 2,
        });
      }

      if (
        req.method === "GET" &&
        url.pathname ===
          "/v1/law/templates/curated%3Ahdld-khong-xac-dinh-thoi-han"
      ) {
        return Response.json({
          id: "curated:hdld-khong-xac-dinh-thoi-han",
          title: "Hợp đồng lao động không xác định thời hạn",
          file_type: "docx",
          docx_download_path:
            "/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx",
        });
      }

      if (
        req.method === "GET" &&
        url.pathname ===
          "/v1/law/templates/curated%3Ahdld-khong-xac-dinh-thoi-han/docx"
      ) {
        // Minimal PK zip signature bytes for .docx mock
        const docxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
        return new Response(docxBytes, {
          status: 200,
          headers: {
            "Content-Type":
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "Content-Disposition":
              'attachment; filename="hdld-khong-xac-dinh-thoi-han.docx"',
          },
        });
      }

      if (
        req.method === "POST" &&
        (url.pathname === "/v1/law/risk/lookup" ||
          url.pathname === "/v1/law/risk/invoice-check")
      ) {
        if (riskStatus !== 200) {
          return Response.json(
            riskErrorBody ?? {
              error: {
                code: "UPSTREAM_FAIL",
                message: `Failed for key dos_sk_secret_mock_token_9999`,
              },
            },
            { status: riskStatus }
          );
        }
        const parsed = JSON.parse(bodyText) as Record<string, unknown>;
        return Response.json({
          tax_code: parsed.tax_code,
          risk_level: "low",
          endpoint: url.pathname,
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/hs-codes") {
        const isDegraded = url.searchParams.get("q") === "degraded-hs";
        return Response.json({
          items: [
            {
              code: "84713020",
              code_formatted: "8471.30.20",
              chapter: "84",
              level: 8,
              description_vi: "Máy tính xách tay",
              best_fta_regime: "EVFTA",
            },
          ],
          total: 1,
          page: 1,
          limit: 20,
          as_of: "2026-01-01",
          ...(isDegraded ? { degraded: true } : {}),
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/hs-codes/84713020") {
        return Response.json({
          code: "84713020",
          code_formatted: "8471.30.20",
          chapter: "84",
          level: 8,
          description_vi: "Máy tính xách tay",
          rates: [{ id: "r1", hs_code: "84713020", regime: "EVFTA", rate_pct: 0 }],
          children: [],
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/hs-codes/calculate") {
        const parsed = JSON.parse(bodyText) as {
          hs_code: string;
          cif_value: number;
          currency?: string;
          exchange_rate_vnd?: number;
        };
        const cifVnd =
          parsed.currency === "USD"
            ? parsed.cif_value * (parsed.exchange_rate_vnd ?? 1)
            : parsed.cif_value;
        return Response.json({
          hs_code: parsed.hs_code,
          code_formatted: "8471.30.20",
          description_vi: "Máy tính xách tay",
          regime: "EVFTA",
          cif_value: parsed.cif_value,
          currency: parsed.currency ?? "VND",
          cif_value_vnd: cifVnd,
          import_duty_vnd: 0,
          sct_vnd: 0,
          vat_vnd: Math.round(cifVnd * 0.1),
          total_tax_vnd: Math.round(cifVnd * 0.1),
          landed_cost_vnd: Math.round(cifVnd * 1.1),
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/procedures") {
        const isDegraded = url.searchParams.get("q") === "degraded-proc";
        return Response.json({
          items: [
            {
              id: "proc-1",
              procedure_code: "2.002043",
              slug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
              name: "Đăng ký thành lập công ty cổ phần",
              source_url:
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
            },
            {
              id: "proc-2",
              procedure_code: "2.999999",
              slug: "2-999999-spoofed",
              name: "Spoofed URL",
              source_url: "https://dichvucong.gov.vn.evil.test/phish",
            },
          ],
          pagination: { page: 1, page_size: 20, total_items: 2, total_pages: 1 },
          ...(isDegraded ? { degraded: true } : {}),
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/procedures/2.002043") {
        return Response.json({
          id: "proc-1",
          procedure_code: "2.002043",
          slug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
          name: "Đăng ký thành lập công ty cổ phần",
          source_url:
            "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
          as_of_date: "2026-01-01",
        });
      }

      return Response.json(
        { error: { code: "NOT_FOUND", message: "Unknown mock path" } },
        { status: 404 }
      );
    }
  );

  const addr = server.addr as Deno.NetAddr;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1/law`,
    requests,
    setRiskStatus(status: number, body?: Record<string, unknown>) {
      riskStatus = status;
      riskErrorBody = body;
    },
    setCatalogDegraded(degraded: boolean) {
      catalogDegraded = degraded;
    },
    async shutdown() {
      await server.shutdown();
    },
  };
}

function createTestConfig(
  baseUrl: string,
  overrides: Partial<LawAppConfig> = {}
): { config: LawAppConfig; logs: StructuredLogEntry[] } {
  const logs: StructuredLogEntry[] = [];
  const config: LawAppConfig = {
    apiKey: "dos_sk_test_mock_key_123456",
    baseUrl,
    webhookSecret: "whsec_test_secret_at_least_16_chars",
    replayStore: new InMemoryReplayStore(),
    logger: (entry) => logs.push(entry),
    ...overrides,
  };
  return { config, logs };
}

Deno.test("GET /health and GET / render security headers, XSS escaping, VBHN badge, and degraded banner", async () => {
  const mock = startMockDosLawServer();
  try {
    const { config, logs } = createTestConfig(mock.baseUrl);

    const healthRes = await handleLawRequest(
      new Request("http://127.0.0.1:8000/health"),
      config
    );
    assertEquals(healthRes.status, 200);
    assert(healthRes.headers.get("x-request-id"), "X-Request-Id must be set");
    const healthJson = await healthRes.json();
    assertEquals(healthJson.ok, true);
    assertEquals(healthJson.version, "0.54.0");
    assertEquals(healthJson.runtime, "deno");

    // GET / with SSR search + XSS payload + degraded banner
    const xssQuery = encodeURIComponent(`<img src=x onerror="alert(1)">`);
    const homeRes = await handleLawRequest(
      new Request(
        `http://127.0.0.1:8000/?q=${xssQuery}&ssr=1&degraded=1`
      ),
      config
    );
    assertEquals(homeRes.status, 200);
    assert(
      homeRes.headers.get("content-security-policy")?.includes("default-src 'self'"),
      "CSP header must be set"
    );
    assertEquals(
      homeRes.headers.get("x-content-type-options"),
      "nosniff",
      "X-Content-Type-Options must be nosniff"
    );
    const html = await homeRes.text();
    assert(
      !html.includes("<script>alert(1)</script>"),
      "Raw script tag from upstream excerpt must be escaped"
    );
    assert(
      !html.includes('<img src=x onerror="alert(1)">'),
      "Raw XSS query payload must be escaped"
    );
    assert(
      html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"),
      "Escaped query must appear in HTML"
    );
    assert(
      html.includes("VBHN · Editorial Consolidated Text"),
      "VBHN editorial badge must render for VBHN citations"
    );
    assert(
      html.includes("banner-degraded"),
      "Degraded warning banner must render when degraded=1"
    );
    assert(logs.length >= 2, "Structured JSON logger must record requests");
    assert(Boolean(logs[0]?.request_id), "Log entry must include request_id");
  } finally {
    await mock.shutdown();
  }
});

Deno.test("GET /api/law/search enriches citations with VBHN detection", async () => {
  const mock = startMockDosLawServer();
  try {
    const { config } = createTestConfig(mock.baseUrl);
    const res = await handleLawRequest(
      new Request(
        "http://127.0.0.1:8000/api/law/search?q=h%C3%B3a%20%C4%91%C6%A1n&domain=tax&as_of=2026-01-01"
      ),
      config
    );
    assertEquals(res.status, 200);
    const data = await res.json();
    assertEquals(data.citations.length, 2);
    assertEquals(data.citations[0].is_vbhn, false);
    assertEquals(data.citations[1].is_vbhn, true);
    assertEquals(
      mock.requests[0]?.authorization,
      "Bearer dos_sk_test_mock_key_123456"
    );
  } finally {
    await mock.shutdown();
  }
});

Deno.test("GET /api/law/catalog rejects q > 160 pre-HTTP 400 and enforces Cache-Control: no-store on degraded=true", async () => {
  const mock = startMockDosLawServer();
  try {
    const { config } = createTestConfig(mock.baseUrl);

    // Pre-HTTP 400 when trimmed q > 160
    const tooLong = "a".repeat(161);
    const badRes = await handleLawRequest(
      new Request(`http://127.0.0.1:8000/api/law/catalog?q=${tooLong}`),
      config
    );
    assertEquals(badRes.status, 400);
    const badJson = await badRes.json();
    assertEquals(badJson.error.code, "INVALID_CATALOG_QUERY");
    assertEquals(
      mock.requests.length,
      0,
      "No upstream HTTP request may be made when q > 160"
    );

    // Degraded === true -> Cache-Control: no-store + warning
    mock.setCatalogDegraded(true);
    const degradedRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:8000/api/law/catalog?q=thu%E1%BA%BF&domain=tax&limit=10&offset=20"
      ),
      config
    );
    assertEquals(degradedRes.status, 200);
    assertEquals(degradedRes.headers.get("cache-control"), "no-store");
    const degradedJson = await degradedRes.json();
    assertEquals(degradedJson.degraded, true);
    assert(
      typeof degradedJson.warning === "string" &&
        degradedJson.warning.includes("degraded"),
      "Warning must be present when degraded === true"
    );
    assertEquals(degradedJson.items[1].is_vbhn, true);

    // Normal mode -> private, max-age=60
    mock.setCatalogDegraded(false);
    const okRes = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/catalog?q=thu%E1%BA%BF"),
      config
    );
    assertEquals(okRes.status, 200);
    assertEquals(okRes.headers.get("cache-control"), "private, max-age=60");
    const okJson = await okRes.json();
    assertEquals(okJson.warning, undefined);
  } finally {
    await mock.shutdown();
  }
});

Deno.test("GET /api/law/effectiveness validates canonical ELI/AKN URI and attaches VBHN editorial badge", async () => {
  const mock = startMockDosLawServer();
  try {
    const { config } = createTestConfig(mock.baseUrl);

    // Invalid URI -> 400 pre-HTTP
    const invalidRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:8000/api/law/effectiveness?uri=invalid/../../etc/passwd"
      ),
      config
    );
    assertEquals(invalidRes.status, 400);
    assertEquals(mock.requests.length, 0);

    // Regular ND URI -> is_vbhn: false, editorial_badge: null
    const ndRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:8000/api/law/effectiveness?uri=vn/nd/2020/123-nd-cp&as_of=2026-01-01"
      ),
      config
    );
    assertEquals(ndRes.status, 200);
    const ndJson = await ndRes.json();
    assertEquals(ndJson.is_vbhn, false);
    assertEquals(ndJson.editorial_badge, null);

    // VBHN URI -> is_vbhn: true + editorial_badge
    const vbhnRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:8000/api/law/effectiveness?uri=vn/vbhn/2024/15-vbhn-btc&as_of=2026-01-01"
      ),
      config
    );
    assertEquals(vbhnRes.status, 200);
    const vbhnJson = await vbhnRes.json();
    assertEquals(vbhnJson.is_vbhn, true);
    assertEquals(vbhnJson.editorial_badge.kind, "vbhn");
  } finally {
    await mock.shutdown();
  }
});

Deno.test("GET /api/law/templates and /api/law/templates/:id support listing, docx filter, detail, and .docx binary export", async () => {
  const mock = startMockDosLawServer();
  try {
    const { config } = createTestConfig(mock.baseUrl);

    // List with docx=1 filter
    const listRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:8000/api/law/templates?q=lao%20%C4%91%E1%BB%99ng&category=lao-dong&docx=1"
      ),
      config
    );
    assertEquals(listRes.status, 200);
    const listJson = await listRes.json();
    assertEquals(listJson.items.length, 1);
    assertEquals(
      listJson.items[0].docx_export_url,
      "/api/law/templates/curated%3Ahdld-khong-xac-dinh-thoi-han?docx=1"
    );

    // Detail JSON
    const detailRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:8000/api/law/templates/curated:hdld-khong-xac-dinh-thoi-han"
      ),
      config
    );
    assertEquals(detailRes.status, 200);
    const detailJson = await detailRes.json();
    assertEquals(detailJson.id, "curated:hdld-khong-xac-dinh-thoi-han");

    // Binary .docx export via ?docx=1
    const docxRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:8000/api/law/templates/curated:hdld-khong-xac-dinh-thoi-han?docx=1"
      ),
      config
    );
    assertEquals(docxRes.status, 200);
    assertEquals(
      docxRes.headers.get("content-type"),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    assert(
      docxRes.headers
        .get("content-disposition")
        ?.includes('filename="hdld-khong-xac-dinh-thoi-han.docx"'),
      "Content-Disposition must carry sanitized .docx filename"
    );
    const bytes = new Uint8Array(await docxRes.arrayBuffer());
    assertEquals(bytes[0], 0x50);
    assertEquals(bytes[1], 0x4b);
  } finally {
    await mock.shutdown();
  }
});

Deno.test("POST /api/law/risk handles business risk, invoice risk, and clean 401/402/503 without leaking secrets", async () => {
  const mock = startMockDosLawServer();
  try {
    const { config } = createTestConfig(mock.baseUrl);

    // Invalid MST -> 400 pre-HTTP
    const invalidMst = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/risk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tax_code: "123" }),
      }),
      config
    );
    assertEquals(invalidMst.status, 400);
    assertEquals(mock.requests.length, 0);

    // Business risk lookup
    const bizRes = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/risk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tax_code: "0101234567" }),
      }),
      config
    );
    assertEquals(bizRes.status, 200);
    const bizJson = await bizRes.json();
    assertEquals(bizJson.mode, "business_risk");
    assertEquals(bizJson.result.endpoint, "/v1/law/risk/lookup");

    // Invoice vendor risk lookup
    const invRes = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/risk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tax_code: "0101234567-001",
          invoice_date: "2026-01-15",
          invoice_type: "vat_einvoice",
        }),
      }),
      config
    );
    assertEquals(invRes.status, 200);
    const invJson = await invRes.json();
    assertEquals(invJson.mode, "invoice_vendor_risk");
    assertEquals(invJson.result.endpoint, "/v1/law/risk/invoice-check");

    // Clean 401, 402, 503 without leaking DOS_API_KEY
    for (const status of [401, 402, 503]) {
      mock.setRiskStatus(status);
      const errRes = await handleLawRequest(
        new Request("http://127.0.0.1:8000/api/law/risk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tax_code: "0101234567" }),
        }),
        config
      );
      assertEquals(errRes.status, status);
      const errText = await errRes.text();
      assert(
        !errText.includes("dos_sk_"),
        `Status ${status} response must never leak dos_sk_ keys`
      );
    }
  } finally {
    await mock.shutdown();
  }
});

Deno.test("POST /api/law/webhooks/legal-watch verifies Web Crypto HMAC, rejects invalid/stale/oversized, deduplicates replays, and rolls back on handler failure", async () => {
  const secret = "whsec_test_secret_at_least_16_chars";
  const nowSec = 1_760_000_000;
  const replayStore = new InMemoryReplayStore();
  let handledCount = 0;
  let shouldFail = false;

  const { config } = createTestConfig("http://127.0.0.1:8000/v1/law", {
    webhookSecret: secret,
    replayStore,
    webhookNowSeconds: nowSec,
    onWebhookEvent: () => {
      if (shouldFail) {
        throw new Error(
          "Downstream DB failed with Authorization: Bearer dos_sk_leaked_key_999"
        );
      }
      handledCount++;
    },
  });

  const payload = JSON.stringify({
    event_type: "law.amended",
    doc_uri: "vn/nd/2020/123-nd-cp",
  });

  // 1. Valid Web Crypto HMAC signature -> 200 processed: true
  const signed = await signWebhookPayload({
    secret,
    rawBody: payload,
    timestampSec: nowSec,
  });
  const okRes = await handleLawRequest(
    new Request("http://127.0.0.1:8000/api/law/webhooks/legal-watch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...signed.headers,
      },
      body: payload,
    }),
    config
  );
  assertEquals(okRes.status, 200);
  const okJson = await okRes.json();
  assertEquals(okJson.ok, true);
  assertEquals(okJson.duplicate, false);
  assertEquals(okJson.processed, true);
  assertEquals(handledCount, 1);

  // 2. Duplicate delivery ID replay -> idempotent 200 { ok: true, duplicate: true, processed: false }
  const dupRes = await handleLawRequest(
    new Request("http://127.0.0.1:8000/api/law/webhooks/legal-watch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...signed.headers,
      },
      body: payload,
    }),
    config
  );
  assertEquals(dupRes.status, 200);
  const dupJson = await dupRes.json();
  assertEquals(dupJson.ok, true);
  assertEquals(dupJson.duplicate, true);
  assertEquals(dupJson.processed, false);
  assertEquals(handledCount, 1, "Duplicate delivery must not invoke handler");

  // 3. Invalid signature -> 401
  const badSigRes = await handleLawRequest(
    new Request("http://127.0.0.1:8000/api/law/webhooks/legal-watch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...signed.headers,
        "X-DOS-Legal-Signature": `v1=${"0".repeat(64)}`,
      },
      body: payload,
    }),
    config
  );
  assertEquals(badSigRes.status, 401);

  // 4. Stale timestamp (> 300s skew) -> 401 WEBHOOK_REPLAY_EXPIRED
  const staleSigned = await signWebhookPayload({
    secret,
    rawBody: payload,
    timestampSec: nowSec - 600,
  });
  const staleRes = await handleLawRequest(
    new Request("http://127.0.0.1:8000/api/law/webhooks/legal-watch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...staleSigned.headers,
      },
      body: payload,
    }),
    config
  );
  assertEquals(staleRes.status, 401);
  const staleJson = await staleRes.json();
  assertEquals(staleJson.error.code, "WEBHOOK_REPLAY_EXPIRED");

  // 5. Oversized streaming body (> 1 MiB) without Content-Length -> 413
  const oversizedStream = new ReadableStream<Uint8Array>({
    start(controller) {
      const chunk = new Uint8Array(256 * 1024);
      for (let i = 0; i < 5; i++) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  const oversizedRes = await handleLawRequest(
    new Request("http://127.0.0.1:8000/api/law/webhooks/legal-watch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...signed.headers,
      },
      body: oversizedStream,
    }),
    config
  );
  assertEquals(oversizedRes.status, 413);
  assert(MAX_WEBHOOK_BODY_BYTES === 1024 * 1024, "Cap must be 1 MiB");

  // 6. Replay rollback on handler failure so retry succeeds + secret redaction in 500
  shouldFail = true;
  const retrySigned = await signWebhookPayload({
    secret,
    rawBody: payload,
    timestampSec: nowSec,
  });
  const failRes = await handleLawRequest(
    new Request("http://127.0.0.1:8000/api/law/webhooks/legal-watch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...retrySigned.headers,
      },
      body: payload,
    }),
    config
  );
  assertEquals(failRes.status, 500);
  const failText = await failRes.text();
  assert(
    !failText.includes("dos_sk_"),
    "Webhook 500 error must redact secrets"
  );

  // Retry same delivery ID now succeeds because claim was rolled back
  shouldFail = false;
  const retryOkRes = await handleLawRequest(
    new Request("http://127.0.0.1:8000/api/law/webhooks/legal-watch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...retrySigned.headers,
      },
      body: payload,
    }),
    config
  );
  assertEquals(retryOkRes.status, 200);
  const retryOkJson = await retryOkRes.json();
  assertEquals(retryOkJson.duplicate, false);
  assertEquals(retryOkJson.processed, true);
  assertEquals(handledCount, 2);
});

Deno.test("Security helpers: validateLawBaseUrl, redactSecrets, VBHN/URI checks, and Deno KV ReplayStore adapter", async () => {
  // Base URL validation
  assertEquals(
    validateLawBaseUrl("https://api.dos.ai/v1/law/"),
    "https://api.dos.ai/v1/law"
  );
  assertEquals(
    validateLawBaseUrl("http://127.0.0.1:8000/v1/law"),
    "http://127.0.0.1:8000/v1/law"
  );
  assertEquals(
    validateLawBaseUrl("http://localhost:8000/v1/law"),
    "http://localhost:8000/v1/law"
  );
  assertEquals(
    validateLawBaseUrl("http://[::1]:8000/v1/law"),
    "http://[::1]:8000/v1/law"
  );

  for (const badUrl of [
    "http://api.dos.ai/v1/law",
    "http://192.168.1.10/v1/law",
    "https://user:pass@api.dos.ai/v1/law",
    "https://api.dos.ai/v1/law?foo=bar",
    "ftp://api.dos.ai/v1/law",
  ]) {
    let threw = false;
    try {
      validateLawBaseUrl(badUrl);
    } catch (err) {
      threw = err instanceof RangeError;
    }
    assert(threw, `validateLawBaseUrl must reject ${badUrl}`);
  }

  // Secret redaction
  const redacted = redactSecrets(
    'Failed with dos_sk_live_abc12345, Authorization: Bearer tok_xyz789, X-API-Key: my_secret_val'
  );
  assert(!redacted.includes("dos_sk_live_abc12345"), "Must redact dos_sk_");
  assert(!redacted.includes("tok_xyz789"), "Must redact Bearer token");
  assert(!redacted.includes("my_secret_val"), "Must redact X-API-Key");

  // URI and VBHN helpers
  assertEquals(isValidCanonicalUri("vn/nd/2020/123-nd-cp"), true);
  assertEquals(isValidCanonicalUri("vn/nd/2020/123-nd-cp/art-10/cl-2"), true);
  assertEquals(isValidCanonicalUri("us/act/2020/123"), false);
  assertEquals(isConsolidatedLegalDocRef("vn/vbhn/2024/15-vbhn-btc"), true);
  assertEquals(isConsolidatedLegalDocRef(null, "15/VBHN-BTC"), true);
  assertEquals(isConsolidatedLegalDocRef("vn/nd/2020/123-nd-cp"), false);

  // Deno KV ReplayStore adapter (structural mock)
  const kvMap = new Map<string, unknown>();
  const fakeKv: DenoKvLike = {
    atomic() {
      let checkKey = "";
      let setKey = "";
      let setVal: unknown;
      return {
        check(entry) {
          checkKey = entry.key.join(":");
          return {
            set(key, value) {
              setKey = key.join(":");
              setVal = value;
              return {
                commit() {
                  if (kvMap.has(checkKey)) {
                    return Promise.resolve({ ok: false });
                  }
                  kvMap.set(setKey, setVal);
                  return Promise.resolve({ ok: true });
                },
              };
            },
          };
        },
      };
    },
    delete(key) {
      kvMap.delete(key.join(":"));
      return Promise.resolve();
    },
  };

  const kvStore = createDenoKvReplayStore(fakeKv);
  const id = crypto.randomUUID();
  assertEquals(await kvStore.claim(id, 60_000), true);
  assertEquals(await kvStore.claim(id, 60_000), false);
  await kvStore.release(id);
  assertEquals(await kvStore.claim(id, 60_000), true);
});

Deno.test("GET /api/law/hs-codes, /:code, and POST /api/law/hs-codes/calculate enforce pre-HTTP guards, degraded no-store & EN/VI disclaimers", async () => {
  const mock = startMockDosLawServer();
  const { config } = createTestConfig(mock.baseUrl);
  try {
    const badChapter = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/hs-codes?chapter=8A"),
      config
    );
    assertEquals(badChapter.status, 400);

    const badCode = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/hs-codes/123"),
      config
    );
    assertEquals(badCode.status, 400);

    const badCalc = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/hs-codes/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hs_code: "84713020",
          cif_value: 1000,
          currency: "USD",
        }),
      }),
      config
    );
    assertEquals(badCalc.status, 400);
    const badCalcType = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/hs-codes/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hs_code: "84713020",
          cif_value: 1000,
          currency: ["USD"],
        }),
      }),
      config
    );
    assertEquals(badCalcType.status, 400);
    assertEquals(mock.requests.length, 0, "Invalid HS inputs must fail pre-HTTP");

    const listRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:8000/api/law/hs-codes?q=laptop&chapter=84&level=8&regime=EVFTA&as_of_date=2026-01-01"
      ),
      config
    );
    assertEquals(listRes.status, 200);
    const listBody = await listRes.json();
    assertEquals(listBody.items[0].code, "84713020");
    assert(
      listBody.disclaimer.en.includes("not a binding customs ruling"),
      "EN customs disclaimer present"
    );
    assert(
      listBody.disclaimer.vi.includes("tham khảo"),
      "VI customs disclaimer present"
    );

    const degRes = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/hs-codes?q=degraded-hs"),
      config
    );
    assertEquals(degRes.status, 200);
    assertEquals(degRes.headers.get("cache-control"), "no-store");

    const detailRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:8000/api/law/hs-codes/8471.30.20?regime=EVFTA"
      ),
      config
    );
    assertEquals(detailRes.status, 200);
    const detailBody = await detailRes.json();
    assertEquals(detailBody.code, "84713020");

    const calcRes = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/hs-codes/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hs_code: "8471.30.20",
          cif_value: 1000,
          currency: "USD",
          exchange_rate_vnd: 25_000,
          regime: "EVFTA",
        }),
      }),
      config
    );
    assertEquals(calcRes.status, 200);
    assertEquals(calcRes.headers.get("cache-control"), "no-store");
    const calcBody = await calcRes.json();
    assertEquals(calcBody.landed_cost_vnd, 27_500_000);

    const badMethod = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/hs-codes/calculate", {
        method: "GET",
      }),
      config
    );
    assertEquals(badMethod.status, 405);
  } finally {
    await mock.shutdown();
  }
});

Deno.test("GET /api/law/procedures and /:codeOrSlug enforce https://dichvucong.gov.vn/ allowlist, degraded no-store & EN/VI disclaimers", async () => {
  const mock = startMockDosLawServer();
  const { config } = createTestConfig(mock.baseUrl);
  try {
    const badId = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/procedures/bad..id"),
      config
    );
    assertEquals(badId.status, 400);

    const badPageSize = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/procedures?page_size=51"),
      config
    );
    assertEquals(badPageSize.status, 400);

    const badPage = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/procedures?page=1001"),
      config
    );
    assertEquals(badPage.status, 400);
    assertEquals(mock.requests.length, 0, "Invalid TTHC inputs must fail pre-HTTP");

    const p201 = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/procedures?page=201"),
      config
    );
    assertEquals(p201.status, 200);
    const p1000 = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/procedures?page=1000"),
      config
    );
    assertEquals(p1000.status, 200);

    const listRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:8000/api/law/procedures?q=doanh+nghiep&level=province&full_process=true"
      ),
      config
    );
    assertEquals(listRes.status, 200);
    const listBody = await listRes.json();
    assertEquals(listBody.items[0].source_url_verified, true);
    assert(
      listBody.items[0].safe_source_url.startsWith("https://dichvucong.gov.vn/"),
      "Official DVCQG URL preserved"
    );
    assertEquals(listBody.items[1].source_url_verified, false);
    assertEquals(listBody.items[1].safe_source_url, null);
    assert(
      listBody.disclaimer.en.includes("https://dichvucong.gov.vn/"),
      "EN TTHC disclaimer present"
    );
    assert(
      listBody.disclaimer.vi.includes("https://dichvucong.gov.vn/"),
      "VI TTHC disclaimer present"
    );

    const degRes = await handleLawRequest(
      new Request("http://127.0.0.1:8000/api/law/procedures?q=degraded-proc"),
      config
    );
    assertEquals(degRes.status, 200);
    assertEquals(degRes.headers.get("cache-control"), "no-store");

    const detailRes = await handleLawRequest(
      new Request(
        "http://127.0.0.1:8000/api/law/procedures/2.002043?as_of_date=2026-01-01"
      ),
      config
    );
    assertEquals(detailRes.status, 200);
    const detailBody = await detailRes.json();
    assertEquals(detailBody.procedure_code, "2.002043");
    assertEquals(detailBody.source_url_verified, true);
  } finally {
    await mock.shutdown();
  }
});
