#!/usr/bin/env node
/**
 * DOS Law Sandbox Template 01: legal-search-ts
 *
 * Demonstrates:
 *  1. Vietnamese legal search returning EvidencePack citations (POST /search).
 *  2. GET /catalog `q` pre-HTTP validation (1..160 trimmed characters).
 *  3. Detecting `degraded: true` + `Cache-Control: no-store` warnings on /catalog.
 *
 * Run offline (default in StackBlitz/CodeSandbox):
 *   node index.mjs --mock
 *
 * Run against live API:
 *   DOS_API_KEY=<your-api-key> node index.mjs
 */

import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
const CATALOG_Q_MIN_LENGTH = 1;
const CATALOG_Q_MAX_LENGTH = 160;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const REQUEST_TIMEOUT_MS = 10_000;

export function redactSecrets(value, extraSecrets = []) {
  let text = String(value ?? "");
  for (const secret of extraSecrets) {
    if (typeof secret === "string" && secret.length >= 4) {
      text = text.split(secret).join("[REDACTED]");
    }
  }
  return text
    .replace(/\bdos_sk_[A-Za-z0-9_-]{4,}\b/g, "dos_sk_[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[REDACTED]");
}

export function maskKey(key) {
  if (!key || typeof key !== "string") return "[UNSET]";
  if (key.length <= 8) return "[REDACTED]";
  return `${key.slice(0, 4)}***${key.slice(-2)}`;
}

export function validateApiBaseUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new RangeError("DOS_LAW_BASE_URL must be a non-empty URL.");
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new RangeError("Invalid DOS_LAW_BASE_URL: malformed URL.");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new RangeError("DOS_LAW_BASE_URL must not contain embedded credentials.");
  }
  const hostname = parsed.hostname.toLowerCase();
  if (parsed.protocol === "https:") {
    return parsed.toString().replace(/\/+$/, "");
  }
  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(hostname)) {
    return parsed.toString().replace(/\/+$/, "");
  }
  throw new RangeError(
    `Unsafe DOS_LAW_BASE_URL protocol/host (${parsed.protocol}//${hostname}): only https:// or loopback http:// (127.0.0.1, localhost, [::1]) is allowed.`
  );
}

export function validateCatalogQuery(rawQ) {
  if (typeof rawQ !== "string") {
    throw new RangeError(
      `Catalog query q must be a string (${CATALOG_Q_MIN_LENGTH}..${CATALOG_Q_MAX_LENGTH} chars after trimming).`
    );
  }
  const trimmed = rawQ.trim();
  if (trimmed.length < CATALOG_Q_MIN_LENGTH || trimmed.length > CATALOG_Q_MAX_LENGTH) {
    throw new RangeError(
      `Catalog query q must be ${CATALOG_Q_MIN_LENGTH}..${CATALOG_Q_MAX_LENGTH} characters after trimming (got ${trimmed.length}).`
    );
  }
  return trimmed;
}

async function loadSdk() {
  for (const specifier of ["@dos.ai/law", "../../../sdks/typescript/dist/index.js"]) {
    try {
      const mod = await import(specifier);
      if (mod?.DosLawClient) {
        return { source: specifier, DosLawClient: mod.DosLawClient };
      }
    } catch {
      // Fall through to pure Node 22 stdlib fallback.
    }
  }
  return { source: "node-stdlib-fallback", DosLawClient: null };
}

async function startMockLawServer() {
  let catalogRequestCount = 0;

  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");

    if (req.method === "POST" && reqUrl.pathname === "/v1/law/search") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        let parsed = {};
        try {
          parsed = body ? JSON.parse(body) : {};
        } catch {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ code: "INVALID_ARGUMENT", message: "Invalid JSON body" }));
          return;
        }

        const asOfDate = parsed.as_of_date ?? "2026-01-01";
        const evidencePack = {
          query_as_of_date: asOfDate,
          answer_mode: "grounded_strict",
          confidence: 0.94,
          evidence: [
            {
              node_uri: "vn/nd/2020/123-nd-cp/art-10",
              doc_uri: "vn/nd/2020/123-nd-cp",
              doc_number: "123/2020/ND-CP",
              title: "Nghị định quy định về hóa đơn, chứng từ",
              doc_type: "nd",
              issuer: "Chính phủ",
              effective_date: "2022-07-01",
              effectiveness_status: "amended",
              excerpt:
                "Điều 10. Nội dung của hóa đơn: Tên hóa đơn, ký hiệu hóa đơn, ký hiệu mẫu số hóa đơn, mã số thuế người bán và người mua...",
              score: 0.96,
              jurisdiction_scope: "central",
              province_code: null,
              province_name: null,
            },
            {
              node_uri: "vn/luat/2019/38-2019-qh14/art-90",
              doc_uri: "vn/luat/2019/38-2019-qh14",
              doc_number: "38/2019/QH14",
              title: "Luật Quản lý thuế",
              doc_type: "luat",
              issuer: "Quốc hội",
              effective_date: "2020-07-01",
              effectiveness_status: "effective",
              excerpt:
                "Điều 90. Nguyên tắc lập, quản lý, sử dụng hóa đơn điện tử khi bán hàng hóa, cung cấp dịch vụ.",
              score: 0.91,
              jurisdiction_scope: "central",
              province_code: null,
              province_name: null,
            },
          ],
          wiki_context: [
            {
              slug: "hoa-don-dien-tu",
              title: "Hóa đơn điện tử (E-Invoices)",
              summary_excerpt:
                "Doanh nghiệp và hộ kinh doanh kê khai phải sử dụng hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP và các văn bản sửa đổi.",
              source_version_ids: ["00000000-0000-4000-8000-000000000123"],
            },
          ],
          warnings: [],
        };

        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(evidencePack));
      });
      return;
    }

    if (req.method === "GET" && reqUrl.pathname === "/v1/law/catalog") {
      catalogRequestCount += 1;
      const q = reqUrl.searchParams.get("q") ?? "";
      const isDegraded = reqUrl.searchParams.get("simulate_degraded") === "1" || q.includes("hóa đơn");

      const payload = {
        items: [
          {
            doc_uri: "vn/nd/2020/123-nd-cp",
            doc_number: "123/2020/ND-CP",
            title: "Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
            doc_type: "nd",
            status: "amended",
            issued_date: "2020-10-19",
            effective_date: "2022-07-01",
            jurisdiction_scope: "central",
            province_code: null,
            province_name: null,
          },
        ],
        pagination: { page: 1, limit: 5, total: 1, total_pages: 1 },
        facets: {
          total_documents: 1,
          counts_by_domain: [{ value: "tax", count: 1 }],
          counts_by_doc_type: [{ value: "nd", count: 1 }],
        },
        as_of_date: "2026-01-01",
        degraded: isDegraded,
      };

      const headers = {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": isDegraded ? "no-store" : "public, max-age=60",
      };
      res.writeHead(200, headers);
      res.end(JSON.stringify(payload));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ code: "NOT_FOUND", message: `Unknown route ${reqUrl.pathname}` }));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}/v1/law`;

  return {
    baseUrl,
    getCatalogRequestCount: () => catalogRequestCount,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

async function fetchJsonWithHeaders(url, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${JSON.stringify(data)}`);
    }
    return {
      status: response.status,
      cacheControl: response.headers.get("cache-control"),
      data,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runSandbox({ mock = false, env = process.env } = {}) {
  const apiKey = env.DOS_API_KEY || (mock ? "demo_mock_key_only" : "");
  const secretsToRedact = apiKey ? [apiKey] : [];

  if (!mock && !apiKey) {
    throw new Error("DOS_API_KEY is required in live mode. Pass --mock for offline loopback mode.");
  }

  // Validate configured URL up front (rejects unsafe non-loopback http:// before any network call)
  const configuredBaseUrl = validateApiBaseUrl(env.DOS_LAW_BASE_URL || DEFAULT_BASE_URL);
  const sdk = await loadSdk();

  let mockServer = null;
  try {
    const baseUrl = mock
      ? (mockServer = await startMockLawServer()).baseUrl
      : configuredBaseUrl;

    // Step 1: Vietnamese legal search (EvidencePack)
    let searchResult;
    if (sdk.DosLawClient) {
      const client = new sdk.DosLawClient({ apiKey, baseUrl, timeoutMs: REQUEST_TIMEOUT_MS });
      searchResult = await client.searchLaws({
        query: "hóa đơn điện tử",
        as_of_date: "2026-01-01",
        limit: 5,
      });
    } else {
      const res = await fetchJsonWithHeaders(`${baseUrl}/search`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          query: "hóa đơn điện tử",
          as_of_date: "2026-01-01",
          limit: 5,
        }),
      });
      searchResult = res.data;
    }

    // Step 2: Pre-HTTP validation on GET /catalog `q` (1..160 trimmed characters)
    const oversizedQ = "a".repeat(CATALOG_Q_MAX_LENGTH + 1);
    const countBeforeRejectedQ = mockServer ? mockServer.getCatalogRequestCount() : 0;
    let oversizedRejectedReason = null;
    try {
      validateCatalogQuery(oversizedQ);
    } catch (err) {
      oversizedRejectedReason = err.message;
    }
    const countAfterRejectedQ = mockServer ? mockServer.getCatalogRequestCount() : 0;

    const normalizedQ = validateCatalogQuery("  hóa đơn điện tử  ");

    // Step 3: GET /catalog with degraded & Cache-Control: no-store inspection
    const catalogUrl = new URL(`${baseUrl}/catalog`);
    catalogUrl.searchParams.set("q", normalizedQ);
    catalogUrl.searchParams.set("limit", "5");

    const catalogRes = await fetchJsonWithHeaders(catalogUrl.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    });

    const isDegraded = catalogRes.data?.degraded === true;
    const isNoStore = (catalogRes.cacheControl ?? "").toLowerCase().includes("no-store");
    const warnings = [];
    if (isDegraded) {
      warnings.push(
        "CATALOG_DEGRADED: Upstream catalog search returned degraded=true; do not cache response."
      );
    }

    return {
      template: "legal-search-ts",
      mode: mock ? "mock" : "live",
      sdk_source: sdk.source,
      endpoint: mock ? "http://127.0.0.1:<ephemeral>/v1/law" : baseUrl,
      auth: {
        api_key_preview: maskKey(apiKey),
        redacted: true,
      },
      search_demo: {
        query: "hóa đơn điện tử",
        answer_mode: searchResult.answer_mode,
        confidence: searchResult.confidence,
        citation_count: Array.isArray(searchResult.evidence) ? searchResult.evidence.length : 0,
        citations: (searchResult.evidence ?? []).map((item) => ({
          node_uri: item.node_uri,
          doc_number: item.doc_number,
          effectiveness_status: item.effectiveness_status,
        })),
      },
      catalog_q_validation: {
        min_length: CATALOG_Q_MIN_LENGTH,
        max_length: CATALOG_Q_MAX_LENGTH,
        trimmed_query: normalizedQ,
        oversized_rejected_pre_http:
          Boolean(oversizedRejectedReason) && countBeforeRejectedQ === countAfterRejectedQ,
        rejection_reason: oversizedRejectedReason,
      },
      catalog_degraded_demo: {
        degraded: isDegraded,
        cache_control: catalogRes.cacheControl,
        no_store_header_present: isNoStore,
        item_count: Array.isArray(catalogRes.data?.items) ? catalogRes.data.items.length : 0,
        warnings,
      },
    };
  } catch (err) {
    throw new Error(redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact));
  } finally {
    if (mockServer) {
      await mockServer.close();
    }
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const mock = process.argv.includes("--mock");
  runSandbox({ mock })
    .then((report) => {
      const safeJson = redactSecrets(JSON.stringify(report, null, 2), [
        process.env.DOS_API_KEY ?? "",
      ]);
      process.stdout.write(`${safeJson}\n`);
    })
    .catch((err) => {
      const safeMsg = redactSecrets(err instanceof Error ? err.message : String(err), [
        process.env.DOS_API_KEY ?? "",
      ]);
      process.stderr.write(`Error: ${safeMsg}\n`);
      process.exitCode = 1;
    });
}
