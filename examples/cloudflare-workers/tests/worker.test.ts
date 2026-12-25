import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import workerDefault, {
  InMemoryReplayStore,
  createWorkerHandler,
  signWebhookPayload,
  type ReplayStore,
  type WorkerEnv,
  type WorkerExecutionContext,
} from "../src/worker.ts";
import {
  redactSecrets,
  validateLawBaseUrl,
} from "../src/handlers.ts";

const TEST_API_KEY = "dos_sk_test_edge_worker_secret_123456";
const TEST_WEBHOOK_SECRET = "whsec_cloudflare_workers_test_secret_987654";

interface RecordedUpstreamRequest {
  method: string;
  url: string;
  authorization?: string;
  body: string;
}

describe("Cloudflare Workers Edge BFF & Legal Watch Webhook Starter", () => {
  let server: http.Server;
  let baseUrl: string;
  const upstreamRequests: RecordedUpstreamRequest[] = [];
  let forcedRiskStatus: number | null = null;
  let forcedRiskBody: string | null = null;
  let forceCatalogDegraded = false;

  before(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        const method = req.method ?? "GET";
        const url = req.url ?? "/";
        upstreamRequests.push({
          method,
          url,
          authorization: req.headers.authorization,
          body,
        });

        const parsed = new URL(url, "http://127.0.0.1");

        if (method === "POST" && parsed.pathname === "/v1/law/search") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              query: "thuế giá trị gia tăng",
              evidence: [
                {
                  node_uri: "vn/vbhn/2023/12-vbhn-vpqh/art-5",
                  doc_number: "12/VBHN-VPQH",
                  title: "Luật Thuế GTGT hợp nhất",
                },
                {
                  node_uri: "vn/nd/2020/123-nd-cp/art-10",
                  doc_number: "123/2020/NĐ-CP",
                  title: "Nghị định về hóa đơn, chứng từ",
                },
              ],
            })
          );
          return;
        }

        if (method === "GET" && parsed.pathname === "/v1/law/catalog") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              total: 1,
              page: Number(parsed.searchParams.get("page") ?? "1"),
              limit: Number(parsed.searchParams.get("limit") ?? "20"),
              degraded: forceCatalogDegraded,
              items: [
                {
                  doc_uri: "vn/vbhn/2023/12-vbhn-vpqh",
                  doc_number: "12/VBHN-VPQH",
                  title: "Văn bản hợp nhất Luật Thuế GTGT",
                },
              ],
            })
          );
          return;
        }

        if (method === "POST" && parsed.pathname === "/v1/law/effectiveness") {
          const payload = JSON.parse(body) as {
            doc_uri_or_node_uri: string;
            as_of_date: string;
          };
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              uri: payload.doc_uri_or_node_uri,
              as_of_date: payload.as_of_date,
              status: "in_force",
            })
          );
          return;
        }

        if (method === "GET" && parsed.pathname === "/v1/law/templates") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              total: 2,
              items: [
                {
                  id: "curated:labor-contract-vn",
                  title: "Hợp đồng lao động chuẩn",
                  file_type: "docx",
                  docx_download_path:
                    "/v1/law/templates/curated:labor-contract-vn/docx",
                },
                {
                  id: "proc:tax-registration-01",
                  title: "Mẫu đăng ký thuế",
                  file_type: "pdf",
                  docx_download_path: null,
                },
              ],
            })
          );
          return;
        }

        if (
          method === "GET" &&
          parsed.pathname === "/v1/law/templates/curated%3Alabor-contract-vn"
        ) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              id: "curated:labor-contract-vn",
              title: "Hợp đồng lao động chuẩn",
              docx_download_path:
                "/v1/law/templates/curated:labor-contract-vn/docx",
            })
          );
          return;
        }

        if (
          method === "GET" &&
          parsed.pathname ===
            "/v1/law/templates/curated%3Alabor-contract-vn/docx"
        ) {
          const fakeDocxBytes = Buffer.from("PK\x03\x04FAKE-DOCX-CONTENT");
          res.writeHead(200, {
            "content-type":
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "content-disposition":
              'attachment; filename="curated-labor-contract-vn.docx"',
          });
          res.end(fakeDocxBytes);
          return;
        }

        if (
          method === "POST" &&
          (parsed.pathname === "/v1/law/risk/lookup" ||
            parsed.pathname === "/v1/law/risk/invoice-check")
        ) {
          if (forcedRiskStatus !== null) {
            res.writeHead(forcedRiskStatus, {
              "content-type": "application/json",
            });
            res.end(
              forcedRiskBody ??
                JSON.stringify({
                  error: {
                    code: `HTTP_${forcedRiskStatus}`,
                    message: `Upstream failed with key ${TEST_API_KEY} Authorization: Bearer leaked_tok X-API-Key: leaked_x`,
                  },
                })
            );
            return;
          }
          const payload = JSON.parse(body) as {
            tax_code: string;
            invoice_date?: string;
          };
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              tax_code: payload.tax_code,
              risk_level: "low",
              ...(payload.invoice_date
                ? { invoice_date: payload.invoice_date }
                : {}),
            })
          );
          return;
        }

        if (req.method === "GET" && parsed.pathname === "/v1/law/hs-codes") {
          const isDegraded = parsed.searchParams.get("q") === "degraded-hs";
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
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
            })
          );
          return;
        }

        if (
          req.method === "GET" &&
          parsed.pathname === "/v1/law/hs-codes/84713020"
        ) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              code: "84713020",
              code_formatted: "8471.30.20",
              chapter: "84",
              level: 8,
              description_vi: "Máy tính xách tay",
              rates: [{ id: "r1", hs_code: "84713020", regime: "EVFTA", rate_pct: 0 }],
              children: [],
            })
          );
          return;
        }

        if (
          req.method === "POST" &&
          parsed.pathname === "/v1/law/hs-codes/calculate"
        ) {
          const payload = JSON.parse(body) as {
            hs_code: string;
            cif_value: number;
            currency?: string;
            exchange_rate_vnd?: number;
          };
          const cifVnd =
            payload.currency === "USD"
              ? payload.cif_value * (payload.exchange_rate_vnd ?? 1)
              : payload.cif_value;
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              hs_code: payload.hs_code,
              code_formatted: "8471.30.20",
              description_vi: "Máy tính xách tay",
              regime: "EVFTA",
              cif_value: payload.cif_value,
              currency: payload.currency ?? "VND",
              cif_value_vnd: cifVnd,
              import_duty_vnd: 0,
              sct_vnd: 0,
              vat_vnd: Math.round(cifVnd * 0.1),
              total_tax_vnd: Math.round(cifVnd * 0.1),
              landed_cost_vnd: Math.round(cifVnd * 1.1),
            })
          );
          return;
        }

        if (req.method === "GET" && parsed.pathname === "/v1/law/procedures") {
          const isDegraded = parsed.searchParams.get("q") === "degraded-proc";
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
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
            })
          );
          return;
        }

        if (
          req.method === "GET" &&
          parsed.pathname === "/v1/law/procedures/2.002043"
        ) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              id: "proc-1",
              procedure_code: "2.002043",
              slug: "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
              name: "Đăng ký thành lập công ty cổ phần",
              source_url:
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
              as_of_date: "2026-01-01",
            })
          );
          return;
        }

        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "NOT_FOUND" } }));
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}/v1/law`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  function makeEnv(overrides?: Partial<WorkerEnv>): WorkerEnv {
    return {
      DOS_LAW_BASE_URL: baseUrl,
      DOS_API_KEY: TEST_API_KEY,
      DOS_LAW_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      ...overrides,
    };
  }

  it("has zero node:* imports in src/ modules", async () => {
    for (const file of ["worker.ts", "handlers.ts", "webhook.ts"]) {
      const source = await readFile(
        new URL(`../src/${file}`, import.meta.url),
        "utf8"
      );
      assert.equal(
        /from\s+["']node:/.test(source),
        false,
        `${file} must not import node:* modules`
      );
      assert.equal(
        /\bMath\.random\s*\(/.test(source),
        false,
        `${file} must not use Math.random()`
      );
    }
  });

  it("serves GET /health with security headers and replay store status", async () => {
    const res = await workerDefault.fetch(
      new Request("https://edge.example.com/health"),
      makeEnv()
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.match(res.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.ok(res.headers.get("x-request-id"));

    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body["ok"], true);
    assert.equal(body["service"], "dos-law-edge-worker");
    assert.equal(body["version"], "0.48.0");
    assert.equal(body["upstream_configured"], true);
    assert.equal(body["webhook_configured"], true);
    assert.equal(body["replay_store"], "memory");
  });

  it("proxies GET /api/law/search and annotates VBHN editorial badges", async () => {
    upstreamRequests.length = 0;
    const handler = createWorkerHandler({ logger: () => {} });
    const res = await handler.fetch(
      new Request(
        "https://edge.example.com/api/law/search?q=thu%E1%BA%BF+GTGT&domain=tax&as_of=2026-01-01"
      ),
      makeEnv()
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(upstreamRequests.length, 1);
    assert.equal(
      upstreamRequests[0]?.authorization,
      `Bearer ${TEST_API_KEY}`
    );

    const data = (await res.json()) as {
      evidence: Array<{
        node_uri: string;
        is_consolidated_vbhn: boolean;
        editorial_badge: string | null;
      }>;
    };
    assert.equal(data.evidence.length, 2);
    assert.equal(data.evidence[0]?.is_consolidated_vbhn, true);
    assert.match(data.evidence[0]?.editorial_badge ?? "", /VBHN/);
    assert.equal(data.evidence[1]?.is_consolidated_vbhn, false);
    assert.equal(data.evidence[1]?.editorial_badge, null);
  });

  it("rejects GET /api/law/catalog q > 160 pre-HTTP with 400 and marks degraded responses no-store", async () => {
    upstreamRequests.length = 0;
    const handler = createWorkerHandler({ logger: () => {} });

    const tooLongQ = "a".repeat(161);
    const badRes = await handler.fetch(
      new Request(`https://edge.example.com/api/law/catalog?q=${tooLongQ}`),
      makeEnv()
    );
    assert.equal(badRes.status, 400);
    assert.equal(upstreamRequests.length, 0);
    const badBody = (await badRes.json()) as { error: { code: string } };
    assert.equal(badBody.error.code, "CATALOG_QUERY_TOO_LONG");

    forceCatalogDegraded = true;
    try {
      const degradedRes = await handler.fetch(
        new Request(
          "https://edge.example.com/api/law/catalog?q=thu%E1%BA%BF&limit=20&offset=20"
        ),
        makeEnv()
      );
      assert.equal(degradedRes.status, 200);
      assert.equal(degradedRes.headers.get("cache-control"), "no-store");
      const degradedBody = (await degradedRes.json()) as {
        degraded: boolean;
        warning?: string;
        page: number;
        items: Array<{ is_consolidated_vbhn: boolean }>;
      };
      assert.equal(degradedBody.degraded, true);
      assert.ok(degradedBody.warning);
      assert.equal(degradedBody.page, 2);
      assert.equal(degradedBody.items[0]?.is_consolidated_vbhn, true);
    } finally {
      forceCatalogDegraded = false;
    }
  });

  it("validates canonical ELI/AKN URIs and annotates VBHN badge on GET /api/law/effectiveness", async () => {
    upstreamRequests.length = 0;
    const handler = createWorkerHandler({ logger: () => {} });

    const invalidRes = await handler.fetch(
      new Request(
        "https://edge.example.com/api/law/effectiveness?uri=invalid-uri"
      ),
      makeEnv()
    );
    assert.equal(invalidRes.status, 400);
    assert.equal(upstreamRequests.length, 0);

    const vbhnRes = await handler.fetch(
      new Request(
        "https://edge.example.com/api/law/effectiveness?uri=vn/vbhn/2023/12-vbhn-vpqh&as_of=2026-01-01"
      ),
      makeEnv()
    );
    assert.equal(vbhnRes.status, 200);
    const vbhnBody = (await vbhnRes.json()) as {
      is_consolidated_vbhn: boolean;
      editorial_badge: string | null;
    };
    assert.equal(vbhnBody.is_consolidated_vbhn, true);
    assert.match(vbhnBody.editorial_badge ?? "", /VBHN/);

    const normalRes = await handler.fetch(
      new Request(
        "https://edge.example.com/api/law/effectiveness?uri=vn/nd/2020/123-nd-cp&as_of=2026-01-01"
      ),
      makeEnv()
    );
    assert.equal(normalRes.status, 200);
    const normalBody = (await normalRes.json()) as {
      is_consolidated_vbhn: boolean;
      editorial_badge: string | null;
    };
    assert.equal(normalBody.is_consolidated_vbhn, false);
    assert.equal(normalBody.editorial_badge, null);
  });

  it("handles GET /api/law/templates, /:id, and streaming /:id/docx export", async () => {
    const handler = createWorkerHandler({ logger: () => {} });

    const listRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/templates?docx=true&category=labor"),
      makeEnv()
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      items: Array<{ id: string; docx_export_url: string | null }>;
    };
    assert.equal(listBody.items.length, 1);
    assert.equal(
      listBody.items[0]?.docx_export_url,
      "/api/law/templates/curated%3Alabor-contract-vn/docx"
    );

    const detailRes = await handler.fetch(
      new Request(
        "https://edge.example.com/api/law/templates/curated%3Alabor-contract-vn"
      ),
      makeEnv()
    );
    assert.equal(detailRes.status, 200);
    const detailBody = (await detailRes.json()) as {
      id: string;
      docx_export_url: string;
    };
    assert.equal(detailBody.id, "curated:labor-contract-vn");
    assert.equal(
      detailBody.docx_export_url,
      "/api/law/templates/curated%3Alabor-contract-vn/docx"
    );

    const docxRes = await handler.fetch(
      new Request(
        "https://edge.example.com/api/law/templates/curated%3Alabor-contract-vn/docx"
      ),
      makeEnv()
    );
    assert.equal(docxRes.status, 200);
    assert.equal(docxRes.headers.get("cache-control"), "no-store");
    assert.equal(docxRes.headers.get("x-content-type-options"), "nosniff");
    const docxBytes = new Uint8Array(await docxRes.arrayBuffer());
    assert.equal(
      new TextDecoder().decode(docxBytes),
      "PK\x03\x04FAKE-DOCX-CONTENT"
    );

    const nonCuratedDocx = await handler.fetch(
      new Request(
        "https://edge.example.com/api/law/templates/proc%3Atax-registration-01/docx"
      ),
      makeEnv()
    );
    assert.equal(nonCuratedDocx.status, 400);
  });

  it("handles POST /api/law/risk and maps 401/402/503 cleanly without leaking secrets", async () => {
    const loggedLines: Array<Record<string, unknown>> = [];
    const handler = createWorkerHandler({
      logger: (entry) => loggedLines.push(entry),
    });

    const businessRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/risk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tax_code: "0101234567" }),
      }),
      makeEnv()
    );
    assert.equal(businessRes.status, 200);
    assert.equal(businessRes.headers.get("cache-control"), "no-store");
    const businessBody = (await businessRes.json()) as { mode: string };
    assert.equal(businessBody.mode, "business_risk");

    const invoiceRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/risk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tax_code: "0101234567-001",
          invoice_date: "2026-03-15",
          invoice_amount_vnd: 50_000_000,
        }),
      }),
      makeEnv()
    );
    assert.equal(invoiceRes.status, 200);
    const invoiceBody = (await invoiceRes.json()) as { mode: string };
    assert.equal(invoiceBody.mode, "invoice_vendor_risk");

    for (const status of [401, 402, 503]) {
      forcedRiskStatus = status;
      try {
        const errRes = await handler.fetch(
          new Request("https://edge.example.com/api/law/risk", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ tax_code: "0101234567" }),
          }),
          makeEnv()
        );
        assert.equal(errRes.status, status);
        assert.equal(errRes.headers.get("cache-control"), "no-store");
        const errText = await errRes.text();
        assert.equal(errText.includes(TEST_API_KEY), false);
        assert.equal(errText.includes("leaked_tok"), false);
        assert.equal(errText.includes("leaked_x"), false);
      } finally {
        forcedRiskStatus = null;
        forcedRiskBody = null;
      }
    }

    const serializedLogs = JSON.stringify(loggedLines);
    assert.equal(serializedLogs.includes(TEST_API_KEY), false);
    assert.equal(serializedLogs.includes("leaked_tok"), false);
    assert.equal(serializedLogs.includes("leaked_x"), false);
  });

  it("verifies Web Crypto HMAC webhooks, deduplicates replays, rejects invalid/stale/oversized streams, and rolls back on handler failure", async () => {
    let nowSec = 1_766_000_000;
    let shouldFailHandler = false;
    const processedDeliveries: string[] = [];

    const replayStore = new InMemoryReplayStore({
      defaultTtlSeconds: 600,
      nowSeconds: () => nowSec,
    });

    const handler = createWorkerHandler({
      replayStore,
      nowSeconds: () => nowSec,
      logger: () => {},
      onWebhookEvent: async (_event, meta) => {
        if (shouldFailHandler) {
          throw new Error(`Downstream failure leaking ${TEST_WEBHOOK_SECRET}`);
        }
        processedDeliveries.push(meta.deliveryId);
      },
    });

    // 1. Valid webhook delivery
    const payload = JSON.stringify({
      event_type: "law.amended",
      doc_uri: "vn/nd/2020/123-nd-cp",
    });
    const signed = await signWebhookPayload({
      secret: TEST_WEBHOOK_SECRET,
      rawBody: payload,
      timestampSec: nowSec,
    });

    const okRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...signed.headers,
        },
        body: payload,
      }),
      makeEnv()
    );
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get("cache-control"), "no-store");
    const okBody = (await okRes.json()) as Record<string, unknown>;
    assert.equal(okBody["ok"], true);
    assert.equal(okBody["duplicate"], false);
    assert.equal(okBody["processed"], true);
    assert.equal(okBody["delivery_id"], signed.deliveryId);
    assert.equal(processedDeliveries.length, 1);

    // 2. Replayed delivery ID -> idempotent 200 duplicate: true, processed: false
    const dupRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...signed.headers,
        },
        body: payload,
      }),
      makeEnv()
    );
    assert.equal(dupRes.status, 200);
    const dupBody = (await dupRes.json()) as Record<string, unknown>;
    assert.equal(dupBody["ok"], true);
    assert.equal(dupBody["duplicate"], true);
    assert.equal(dupBody["processed"], false);
    assert.equal(processedDeliveries.length, 1);

    // 3. Invalid signature -> 401
    const badSigRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...signed.headers,
          "X-DOS-Legal-Signature": `v1=${"0".repeat(64)}`,
        },
        body: payload,
      }),
      makeEnv()
    );
    assert.equal(badSigRes.status, 401);

    // 4. Stale timestamp (> 300s skew) -> 401 WEBHOOK_REPLAY_EXPIRED
    const staleSigned = await signWebhookPayload({
      secret: TEST_WEBHOOK_SECRET,
      rawBody: payload,
      timestampSec: nowSec - 301,
    });
    const staleRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...staleSigned.headers,
        },
        body: payload,
      }),
      makeEnv()
    );
    assert.equal(staleRes.status, 401);
    const staleBody = (await staleRes.json()) as { error: { code: string } };
    assert.equal(staleBody.error.code, "WEBHOOK_REPLAY_EXPIRED");

    // 5. Oversized streaming payload (> 1 MiB without Content-Length) -> 413 aborted early
    let chunksEmitted = 0;
    const chunk64KiB = new Uint8Array(64 * 1024).fill(65);
    const oversizedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksEmitted += 1;
        if (chunksEmitted <= 32) {
          controller.enqueue(chunk64KiB);
        } else {
          controller.close();
        }
      },
    });
    const oversizedReq = new Request(
      "https://edge.example.com/api/law/webhooks/legal-watch",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: oversizedStream,
        duplex: "half",
      } as RequestInit
    );
    const oversizedRes = await handler.fetch(oversizedReq, makeEnv());
    assert.equal(oversizedRes.status, 413);
    // 1 MiB = 16 chunks of 64 KiB; reader cancels immediately on chunk 17 (well before 32 chunks)
    assert.ok(
      chunksEmitted <= 19,
      `Expected early stream abort, but emitted ${chunksEmitted} chunks`
    );

    // 6. Replay rollback on handler failure + secret redaction
    const retrySigned = await signWebhookPayload({
      secret: TEST_WEBHOOK_SECRET,
      rawBody: payload,
      timestampSec: nowSec,
    });
    shouldFailHandler = true;
    const failedRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...retrySigned.headers,
        },
        body: payload,
      }),
      makeEnv()
    );
    assert.equal(failedRes.status, 500);
    const failedText = await failedRes.text();
    assert.equal(failedText.includes(TEST_WEBHOOK_SECRET), false);

    // Retry with the exact same deliveryId succeeds because replay key was rolled back
    shouldFailHandler = false;
    const retryRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...retrySigned.headers,
        },
        body: payload,
      }),
      makeEnv()
    );
    assert.equal(retryRes.status, 200);
    const retryBody = (await retryRes.json()) as Record<string, unknown>;
    assert.equal(retryBody["duplicate"], false);
    assert.equal(retryBody["processed"], true);

    // 7. KV-compatible ReplayStore binding on env takes precedence
    const kvMap = new Map<string, string>();
    let kvPutTtl: number | undefined;
    const kvStore: ReplayStore = {
      async get(key) {
        return kvMap.get(key) ?? null;
      },
      async put(key, value, opts) {
        kvPutTtl = opts?.expirationTtl;
        kvMap.set(key, value);
      },
      async delete(key) {
        kvMap.delete(key);
      },
    };
    const kvSigned = await signWebhookPayload({
      secret: TEST_WEBHOOK_SECRET,
      rawBody: payload,
      timestampSec: nowSec,
    });
    const kvRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/webhooks/legal-watch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...kvSigned.headers,
        },
        body: payload,
      }),
      makeEnv({ LEGAL_WATCH_REPLAY_KV: kvStore })
    );
    assert.equal(kvRes.status, 200);
    assert.equal(kvPutTtl, 600);
    assert.equal(kvMap.size, 1);
  });

  it("rejects non-loopback http:// base URLs and redacts secrets", async () => {
    upstreamRequests.length = 0;
    const handler = createWorkerHandler({ logger: () => {} });

    for (const badUrl of [
      "http://api.dos.ai/v1/law",
      "http://127.0.0.1.evil.test/v1/law",
      "https://user:pass@api.dos.ai/v1/law",
      "ftp://api.dos.ai/v1/law",
    ]) {
      assert.throws(() => validateLawBaseUrl(badUrl));
    }

    const res = await handler.fetch(
      new Request("https://edge.example.com/api/law/search?q=luat"),
      makeEnv({ DOS_LAW_BASE_URL: "http://api.dos.ai/v1/law" })
    );
    assert.equal(res.status, 503);
    assert.equal(upstreamRequests.length, 0);
    const body = (await res.json()) as { error: { code: string } };
    assert.equal(body.error.code, "BASE_URL_INVALID");

    const redacted = redactSecrets(
      "Error with dos_sk_live_abc12345 Authorization: Bearer tok123 X-API-Key: key456",
      ["custom_secret_value"]
    );
    assert.equal(redacted.includes("dos_sk_live_abc12345"), false);
    assert.equal(redacted.includes("tok123"), false);
    assert.equal(redacted.includes("key456"), false);
  });

  it("calls ctx.waitUntil without destructuring ctx", async () => {
    let waited = false;
    let receiverBound = false;
    const ctx: WorkerExecutionContext = {
      waitUntil(promise: Promise<unknown>) {
        receiverBound = this === ctx;
        void promise.then(() => {
          waited = true;
        });
      },
    };

    const handler = createWorkerHandler({
      logger: () => {},
      onRequestComplete: async () => {
        await Promise.resolve();
      },
    });

    const res = await handler.fetch(
      new Request("https://edge.example.com/health"),
      makeEnv(),
      ctx
    );
    assert.equal(res.status, 200);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(receiverBound, true);
    assert.equal(waited, true);
  });

  it("enforces optional BFF_CLIENT_TOKEN on /api/law/* BFF routes while keeping /health and webhooks accessible", async () => {
    const handler = createWorkerHandler({ logger: () => {} });
    const envWithGate = makeEnv({ BFF_CLIENT_TOKEN: "bff_secret_token_abc123" });

    const healthRes = await handler.fetch(
      new Request("https://edge.example.com/health"),
      envWithGate
    );
    assert.equal(healthRes.status, 200);
    const healthBody = (await healthRes.json()) as { bff_auth_enabled: boolean };
    assert.equal(healthBody.bff_auth_enabled, true);

    const unauthRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/search?q=luat"),
      envWithGate
    );
    assert.equal(unauthRes.status, 401);

    const wrongRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/search?q=luat", {
        headers: { "x-bff-token": "wrong_token" },
      }),
      envWithGate
    );
    assert.equal(wrongRes.status, 401);

    const okHeaderRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/search?q=luat", {
        headers: { "x-bff-token": "bff_secret_token_abc123" },
      }),
      envWithGate
    );
    assert.equal(okHeaderRes.status, 200);

    const okBearerRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/search?q=luat", {
        headers: { authorization: "Bearer bff_secret_token_abc123" },
      }),
      envWithGate
    );
    assert.equal(okBearerRes.status, 200);
  });

  it("deduplicates concurrent webhook deliveries atomically and hides raw network errors behind fixed 503 message", async () => {
    const nowSec = 1_766_000_000;
    let invocations = 0;
    const handler = createWorkerHandler({
      nowSeconds: () => nowSec,
      logger: () => {},
      fetchImpl: async () => {
        throw new TypeError("ECONNREFUSED 10.0.0.42:8443 internal-host.local");
      },
      onWebhookEvent: async () => {
        invocations += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
      },
    });

    const payload = JSON.stringify({ event_type: "law.amended" });
    const signed = await signWebhookPayload({
      secret: TEST_WEBHOOK_SECRET,
      rawBody: payload,
      timestampSec: nowSec,
    });

    const [r1, r2] = await Promise.all([
      handler.fetch(
        new Request("https://edge.example.com/api/law/webhooks/legal-watch", {
          method: "POST",
          headers: { "content-type": "application/json", ...signed.headers },
          body: payload,
        }),
        makeEnv()
      ),
      handler.fetch(
        new Request("https://edge.example.com/api/law/webhooks/legal-watch", {
          method: "POST",
          headers: { "content-type": "application/json", ...signed.headers },
          body: payload,
        }),
        makeEnv()
      ),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(invocations, 1);

    const netErrRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/search?q=luat"),
      makeEnv()
    );
    assert.equal(netErrRes.status, 503);
    const netErrBody = (await netErrRes.json()) as {
      error: { message: string };
    };
    assert.equal(
      netErrBody.error.message,
      "DOS Legal API is temporarily unavailable."
    );
    assert.equal(netErrBody.error.message.includes("10.0.0.42"), false);
  });

  it("handles GET /api/law/hs-codes, /:code, and POST /api/law/hs-codes/calculate with pre-HTTP guards, degraded no-store & EN/VI disclaimers", async () => {
    upstreamRequests.length = 0;
    const handler = createWorkerHandler({ logger: () => {} });

    // Pre-HTTP validation rejects bad chapter and bad HS code
    const badChapter = await handler.fetch(
      new Request("https://edge.example.com/api/law/hs-codes?chapter=8A"),
      makeEnv()
    );
    assert.equal(badChapter.status, 400);
    const badCode = await handler.fetch(
      new Request("https://edge.example.com/api/law/hs-codes/123"),
      makeEnv()
    );
    assert.equal(badCode.status, 400);
    const badCalc = await handler.fetch(
      new Request("https://edge.example.com/api/law/hs-codes/calculate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hs_code: "84713020",
          cif_value: 1000,
          currency: "USD",
        }),
      }),
      makeEnv()
    );
    assert.equal(badCalc.status, 400);
    const badCalcType = await handler.fetch(
      new Request("https://edge.example.com/api/law/hs-codes/calculate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hs_code: "84713020",
          cif_value: 1000,
          currency: ["USD"],
        }),
      }),
      makeEnv()
    );
    assert.equal(badCalcType.status, 400);
    assert.equal(upstreamRequests.length, 0);

    // GET /api/law/hs-codes (normal + as_of_date alias + degraded)
    const listRes = await handler.fetch(
      new Request(
        "https://edge.example.com/api/law/hs-codes?q=laptop&chapter=84&level=8&regime=EVFTA&as_of_date=2026-01-01"
      ),
      makeEnv()
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      items: Array<{ code: string }>;
      disclaimer: { en: string; vi: string };
    };
    assert.equal(listBody.items[0]?.code, "84713020");
    assert.ok(listBody.disclaimer.en.includes("not a binding customs ruling"));
    assert.ok(listBody.disclaimer.vi.includes("tham khảo"));

    const degRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/hs-codes?q=degraded-hs"),
      makeEnv()
    );
    assert.equal(degRes.status, 200);
    assert.equal(degRes.headers.get("cache-control"), "no-store");

    // GET /api/law/hs-codes/:code normalizes dotted HS code
    const detailRes = await handler.fetch(
      new Request(
        "https://edge.example.com/api/law/hs-codes/8471.30.20?regime=EVFTA"
      ),
      makeEnv()
    );
    assert.equal(detailRes.status, 200);
    const detailBody = (await detailRes.json()) as { code: string };
    assert.equal(detailBody.code, "84713020");

    // POST /api/law/hs-codes/calculate
    const calcRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/hs-codes/calculate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hs_code: "8471.30.20",
          cif_value: 1000,
          currency: "USD",
          exchange_rate_vnd: 25_000,
          regime: "EVFTA",
        }),
      }),
      makeEnv()
    );
    assert.equal(calcRes.status, 200);
    assert.equal(calcRes.headers.get("cache-control"), "no-store");
    const calcBody = (await calcRes.json()) as { landed_cost_vnd: number };
    assert.equal(calcBody.landed_cost_vnd, 27_500_000);

    // Wrong method on /calculate returns 405
    const methodRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/hs-codes/calculate", {
        method: "GET",
      }),
      makeEnv()
    );
    assert.equal(methodRes.status, 405);
  });

  it("handles GET /api/law/procedures and /:codeOrSlug with https://dichvucong.gov.vn/ allowlist, degraded no-store & EN/VI disclaimers", async () => {
    upstreamRequests.length = 0;
    const handler = createWorkerHandler({ logger: () => {} });

    // Pre-HTTP rejection of path traversal and invalid page_size
    const badId = await handler.fetch(
      new Request("https://edge.example.com/api/law/procedures/bad..id"),
      makeEnv()
    );
    assert.equal(badId.status, 400);
    const badPageSize = await handler.fetch(
      new Request("https://edge.example.com/api/law/procedures?page_size=51"),
      makeEnv()
    );
    assert.equal(badPageSize.status, 400);
    const badPage = await handler.fetch(
      new Request("https://edge.example.com/api/law/procedures?page=1001"),
      makeEnv()
    );
    assert.equal(badPage.status, 400);
    assert.equal(upstreamRequests.length, 0);

    // Boundary pages 201 and 1000 are accepted
    const p201 = await handler.fetch(
      new Request("https://edge.example.com/api/law/procedures?page=201"),
      makeEnv()
    );
    assert.equal(p201.status, 200);
    const p1000 = await handler.fetch(
      new Request("https://edge.example.com/api/law/procedures?page=1000"),
      makeEnv()
    );
    assert.equal(p1000.status, 200);

    // GET /api/law/procedures
    const listRes = await handler.fetch(
      new Request(
        "https://edge.example.com/api/law/procedures?q=doanh+nghiep&level=province&full_process=true"
      ),
      makeEnv()
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      items: Array<{
        procedure_code: string;
        safe_source_url: string | null;
        source_url_verified: boolean;
      }>;
      disclaimer: { en: string; vi: string };
    };
    assert.equal(listBody.items[0]?.source_url_verified, true);
    assert.ok(
      listBody.items[0]?.safe_source_url?.startsWith("https://dichvucong.gov.vn/")
    );
    assert.equal(listBody.items[1]?.source_url_verified, false);
    assert.equal(listBody.items[1]?.safe_source_url, null);
    assert.ok(listBody.disclaimer.en.includes("https://dichvucong.gov.vn/"));
    assert.ok(listBody.disclaimer.vi.includes("https://dichvucong.gov.vn/"));

    // Degraded TTHC list returns Cache-Control: no-store
    const degRes = await handler.fetch(
      new Request("https://edge.example.com/api/law/procedures?q=degraded-proc"),
      makeEnv()
    );
    assert.equal(degRes.status, 200);
    assert.equal(degRes.headers.get("cache-control"), "no-store");

    // GET /api/law/procedures/:codeOrSlug
    const detailRes = await handler.fetch(
      new Request(
        "https://edge.example.com/api/law/procedures/2.002043?as_of_date=2026-01-01"
      ),
      makeEnv()
    );
    assert.equal(detailRes.status, 200);
    const detailBody = (await detailRes.json()) as {
      procedure_code: string;
      source_url_verified: boolean;
    };
    assert.equal(detailBody.procedure_code, "2.002043");
    assert.equal(detailBody.source_url_verified, true);
  });
});
