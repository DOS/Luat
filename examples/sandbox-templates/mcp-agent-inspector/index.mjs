#!/usr/bin/env node
/**
 * DOS Law Sandbox Template 03: mcp-agent-inspector
 *
 * Demonstrates:
 *  1. MCP 2025-03-26 Streamable HTTP handshake (`initialize`).
 *  2. Full 22-tool `tools/list` discovery against the DOS Law MCP server
 *     (including `search_hs_codes`, `get_hs_tariff`, `search_procedures`, and `get_procedure`).
 *  3. Executing 10 safe read-only `tools/call` smoke checks — explicitly
 *     NEVER calling mutating `subscribe_changes`.
 *
 * Run offline (default in StackBlitz/CodeSandbox):
 *   node index.mjs --mock
 *
 * Run against live MCP server:
 *   DOS_API_KEY=<your-api-key> node index.mjs
 */

import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
const DEFAULT_MCP_URL = "https://api.dos.ai/mcp/law";
const MCP_PROTOCOL_VERSION = "2025-03-26";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const REQUEST_TIMEOUT_MS = 10_000;

export const CANONICAL_MCP_TOOLS = [
  "search_laws",
  "get_article",
  "get_law_as_of",
  "check_effectiveness",
  "compare_versions",
  "get_related_laws",
  "get_recent_changes",
  "get_wiki_topic",
  "verify_citation",
  "check_obligations",
  "subscribe_changes",
  "assess_regulatory_impact",
  "search_precedents",
  "get_precedent",
  "search_templates",
  "get_template",
  "check_business_risk",
  "check_invoice_vendor_risk",
  "search_hs_codes",
  "get_hs_tariff",
  "search_procedures",
  "get_procedure",
];

export const MUTATING_MCP_TOOLS = new Set(["subscribe_changes"]);

export const NON_PROFESSIONAL_ADVICE_DISCLAIMER = Object.freeze({
  en: "Informational reference only — not legal, customs, tax, or professional advice. Verify official tariff schedules, administrative procedures (DVCQG), and legal texts with competent authorities or licensed counsel before acting.",
  vi: "Chỉ mang tính tham khảo thông tin — không phải tư vấn pháp lý, hải quan, thuế hay tư vấn chuyên môn. Vui lòng đối chiếu biểu thuế, thủ tục hành chính (DVCQG) và văn bản gốc với cơ quan có thẩm quyền hoặc luật sư hành nghề trước khi áp dụng.",
});

export const SAFE_READ_ONLY_CALLS = [
  {
    name: "search_laws",
    arguments: { query: "hóa đơn điện tử", limit: 1 },
  },
  {
    name: "verify_citation",
    arguments: {
      claim_text: "Hóa đơn điện tử phải được lập khi bán hàng hóa, cung cấp dịch vụ.",
      cited_doc_number: "123/2020/ND-CP",
      cited_article: "10",
      as_of_date: "2026-01-01",
    },
  },
  {
    name: "check_effectiveness",
    arguments: {
      doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2026-01-01",
    },
  },
  {
    name: "assess_regulatory_impact",
    arguments: {
      node_uri: "vn/nd/2020/123-nd-cp/art-10",
      date_a: "2024-01-01",
      date_b: "2025-07-01",
      entity_profile: { entity_type: "sme" },
      domains: ["tax", "e-invoices"],
    },
  },
  {
    name: "search_precedents",
    arguments: {
      domain: "dan-su",
      status: "active",
      limit: 5,
    },
  },
  {
    name: "search_templates",
    arguments: {
      q: "hợp đồng",
      status: "valid",
      limit: 5,
    },
  },
  {
    name: "search_hs_codes",
    arguments: {
      query: "cà phê",
      chapter: "09",
      level: 8,
      as_of: "2026-01-01",
      limit: 5,
    },
  },
  {
    name: "get_hs_tariff",
    arguments: {
      hs_code: "09012110",
      regime: "EVFTA",
      as_of: "2026-01-01",
    },
  },
  {
    name: "search_procedures",
    arguments: {
      q: "đăng ký doanh nghiệp",
      level: "province",
      page: 1,
      page_size: 5,
    },
  },
  {
    name: "get_procedure",
    arguments: {
      code_or_slug: "1.000123",
      as_of_date: "2026-01-01",
    },
  },
];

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

export function validateEndpointUrl(rawUrl, envName) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new RangeError(`${envName} must be a non-empty URL.`);
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new RangeError(`Invalid ${envName}: malformed URL.`);
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new RangeError(`${envName} must not contain embedded credentials.`);
  }
  const hostname = parsed.hostname.toLowerCase();
  if (parsed.protocol === "https:") {
    return parsed.toString().replace(/\/+$/, "");
  }
  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(hostname)) {
    return parsed.toString().replace(/\/+$/, "");
  }
  throw new RangeError(
    `Unsafe ${envName} protocol/host (${parsed.protocol}//${hostname}): only https:// or loopback http:// (127.0.0.1, localhost, [::1]) is allowed.`
  );
}

async function loadSdk() {
  for (const specifier of ["@dos.ai/law", "../../../sdks/typescript/dist/index.js"]) {
    try {
      const mod = await import(specifier);
      if (mod?.DosLawMcpClient) {
        return { source: specifier, DosLawMcpClient: mod.DosLawMcpClient };
      }
    } catch {
      // Fall through to pure Node 22 stdlib fallback.
    }
  }
  return { source: "node-stdlib-fallback", DosLawMcpClient: null };
}

function buildMockToolOutput(toolName) {
  switch (toolName) {
    case "search_laws":
      return {
        query_as_of_date: "2026-01-01",
        answer_mode: "grounded_strict",
        confidence: 0.95,
        evidence: [{ node_uri: "vn/nd/2020/123-nd-cp/art-10", doc_number: "123/2020/ND-CP" }],
      };
    case "verify_citation":
      return {
        status: "verified",
        cited_doc_uri: "vn/nd/2020/123-nd-cp",
        as_of_date: "2026-01-01",
      };
    case "check_effectiveness":
      return {
        doc_uri: "vn/nd/2020/123-nd-cp",
        status: "amended",
        as_of_date: "2026-01-01",
      };
    case "assess_regulatory_impact":
      return {
        node_uri: "vn/nd/2020/123-nd-cp/art-10",
        impact_level: "high",
        date_a: "2024-01-01",
        date_b: "2025-07-01",
      };
    case "search_precedents":
      return {
        total: 1,
        items: [{ slug: "an-le-01-2016-al", domain: "dan-su", status: "active" }],
      };
    case "search_templates":
      return {
        total: 1,
        items: [
          {
            id: "curated:hop-dong-dich-vu",
            source: "curated",
            docx_download_path: "/v1/law/templates/curated:hop-dong-dich-vu/docx",
          },
        ],
      };
    case "search_hs_codes":
      return {
        total: 1,
        as_of: "2026-01-01",
        items: [
          {
            code: "09012110",
            code_formatted: "0901.21.10",
            level: 8,
            chapter: "09",
            description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
            mfn_rate_pct: 15,
            best_fta_regime: "EVFTA",
            best_fta_rate_pct: 0,
          },
        ],
      };
    case "get_hs_tariff":
      return {
        code: "09012110",
        code_formatted: "0901.21.10",
        level: 8,
        chapter: "09",
        description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
        as_of: "2026-01-01",
        rates: [
          {
            regime: "MFN",
            rate_pct: 15,
            source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
          },
          {
            regime: "EVFTA",
            rate_pct: 0,
            co_form: "EUR.1",
            source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
          },
        ],
      };
    case "search_procedures":
      return {
        items: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            dvcqg_id: "1000123",
            procedure_code: "1.000123",
            slug: "dang-ky-thanh-lap-doanh-nghiep",
            name: "Đăng ký thành lập doanh nghiệp",
            formality_type: "TTHC",
            state: "active",
            is_full_process: true,
            source_url:
              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
            has_drift_alert: true,
          },
        ],
        pagination: { page: 1, page_size: 5, total_items: 1, total_pages: 1 },
      };
    case "get_procedure":
      return {
        id: "11111111-1111-4111-8111-111111111111",
        dvcqg_id: "1000123",
        procedure_code: "1.000123",
        slug: "dang-ky-thanh-lap-doanh-nghiep",
        name: "Đăng ký thành lập doanh nghiệp",
        as_of_date: "2026-01-01",
        source_url:
          "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
        has_drift_alert: true,
        legal_basis_count: 2,
        linked_legal_basis_count: 2,
        content_sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        legal_bases: [
          {
            id: "33333333-3333-4333-8333-333333333331",
            raw_code: "59/2020/QH14",
            doc_number: "59/2020/QH14",
            title: "Luật Doanh nghiệp",
            ordinal: 1,
            doc_uri: "vn/luat/2020/59-2020-qh14",
            effectiveness_status: "effective",
            is_partially_repealed: false,
            drift_alert: false,
            drift_severity: null,
            drift_message: null,
          },
          {
            id: "33333333-3333-4333-8333-333333333332",
            raw_code: "01/2021/NĐ-CP",
            doc_number: "01/2021/NĐ-CP",
            title: "Nghị định về đăng ký doanh nghiệp",
            ordinal: 2,
            doc_uri: "vn/nd/2021/01-2021-nd-cp",
            effectiveness_status: "expired",
            is_partially_repealed: false,
            drift_alert: true,
            drift_severity: "expired",
            drift_message:
              "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); verify current DVCQG dossier forms.",
          },
        ],
        attachments: [],
      };
    default:
      return { ok: true, tool: toolName };
  }
}

async function startMockMcpServer() {
  const calledTools = [];

  const server = createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/mcp/law") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not Found" }));
      return;
    }

    let rawBody = "";
    req.on("data", (chunk) => {
      rawBody += chunk;
    });
    req.on("end", () => {
      let rpc;
      try {
        rpc = JSON.parse(rawBody);
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: "Parse error" },
          })
        );
        return;
      }

      const id = rpc.id ?? 1;

      if (rpc.method === "initialize") {
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Mcp-Session-Id": "mock-mcp-session-01",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: MCP_PROTOCOL_VERSION,
              capabilities: { tools: { listChanged: false } },
              serverInfo: { name: "dos-law-mcp-mock", version: "0.49.0" },
            },
          })
        );
        return;
      }

      if (rpc.method === "notifications/initialized") {
        res.writeHead(202);
        res.end();
        return;
      }

      if (rpc.method === "tools/list") {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              tools: CANONICAL_MCP_TOOLS.map((name) => ({
                name,
                description: `DOS Law MCP tool: ${name}`,
                inputSchema: { type: "object", properties: {} },
              })),
            },
          })
        );
        return;
      }

      if (rpc.method === "tools/call") {
        const toolName = rpc.params?.name;
        calledTools.push(toolName);
        if (MUTATING_MCP_TOOLS.has(toolName)) {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id,
              error: {
                code: -32001,
                message: `Refused mutating tool ${toolName} in read-only inspector mock.`,
              },
            })
          );
          return;
        }
        const structured = buildMockToolOutput(toolName);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify(structured) }],
              structuredContent: structured,
              isError: false,
            },
          })
        );
        return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${rpc.method}` },
        })
      );
    });
  });

  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  return {
    endpoint: `http://127.0.0.1:${address.port}/mcp/law`,
    getCalledTools: () => [...calledTools],
    close: () => new Promise((resolveClose) => server.close(() => resolveClose())),
  };
}

function parseSseJsonRpc(rawSse) {
  const lines = rawSse.split(/\r?\n/);
  const dataLines = [];
  let lastParsed = null;
  for (const line of lines) {
    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    } else if (line.trim() === "" && dataLines.length > 0) {
      const payload = dataLines.join("\n").trim();
      dataLines.length = 0;
      if (payload && payload !== "[DONE]") {
        lastParsed = JSON.parse(payload);
      }
    }
  }
  if (dataLines.length > 0) {
    const payload = dataLines.join("\n").trim();
    if (payload && payload !== "[DONE]") {
      lastParsed = JSON.parse(payload);
    }
  }
  if (!lastParsed) {
    throw new Error("Empty SSE stream from MCP server.");
  }
  return lastParsed;
}

async function rpcNotify(endpoint, apiKey, method, params, sessionId) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${apiKey}`,
      "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
    };
    if (sessionId) {
      headers["Mcp-Session-Id"] = sessionId;
    }
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", method, ...(params !== undefined ? { params } : {}) }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const rawText = await response.text();
      throw new Error(`MCP notification HTTP ${response.status}: ${rawText}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function rpcCall(endpoint, apiKey, method, params, id, sessionId) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${apiKey}`,
      "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
    };
    if (sessionId) {
      headers["Mcp-Session-Id"] = sessionId;
    }
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: controller.signal,
    });
    const nextSessionId = response.headers.get("mcp-session-id") ?? sessionId;
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    const rawText = await response.text();
    if (!response.ok) {
      throw new Error(`MCP HTTP ${response.status}: ${rawText}`);
    }
    const parsed = contentType.includes("text/event-stream")
      ? parseSseJsonRpc(rawText)
      : JSON.parse(rawText);
    if (parsed.error) {
      throw new Error(`MCP JSON-RPC error ${parsed.error.code}: ${parsed.error.message}`);
    }
    return { result: parsed.result, sessionId: nextSessionId };
  } finally {
    clearTimeout(timer);
  }
}

export async function runSandbox({ mock = false, env = process.env, sdkLoader = loadSdk } = {}) {
  const apiKey = env.DOS_API_KEY || (mock ? "demo_mock_key_only" : "");
  const secretsToRedact = apiKey ? [apiKey] : [];

  let mockServer = null;

  try {
    if (!mock && !apiKey) {
      throw new Error("DOS_API_KEY is required in live mode. Pass --mock for offline loopback mode.");
    }

    // Validate configured URLs before any network call
    validateEndpointUrl(env.DOS_LAW_BASE_URL || DEFAULT_BASE_URL, "DOS_LAW_BASE_URL");
    const configuredMcpUrl = validateEndpointUrl(
      env.DOS_LAW_MCP_URL || DEFAULT_MCP_URL,
      "DOS_LAW_MCP_URL"
    );

    const sdk = await sdkLoader();
    const endpoint = mock
      ? (mockServer = await startMockMcpServer()).endpoint
      : configuredMcpUrl;

    let protocolVersion = MCP_PROTOCOL_VERSION;
    let listedToolNames = [];
    const callResults = [];

    if (sdk.DosLawMcpClient) {
      const client = new sdk.DosLawMcpClient({
        apiKey,
        endpoint,
        protocolVersion: MCP_PROTOCOL_VERSION,
        timeoutMs: REQUEST_TIMEOUT_MS,
      });
      const initResult = await client.initialize();
      protocolVersion = initResult.protocolVersion ?? MCP_PROTOCOL_VERSION;
      const listResult = await client.listTools();
      const tools = Array.isArray(listResult) ? listResult : listResult?.tools ?? [];
      listedToolNames = tools.map((t) => String(t.name));

      for (const spec of SAFE_READ_ONLY_CALLS) {
        if (MUTATING_MCP_TOOLS.has(spec.name)) {
          throw new Error(`Safety guard: refusing to call mutating tool ${spec.name}`);
        }
        const res = await client.callTool(spec.name, spec.arguments);
        callResults.push({
          tool: spec.name,
          ok: !res.isError,
          read_only: true,
        });
      }
    } else {
      const init = await rpcCall(
        endpoint,
        apiKey,
        "initialize",
        {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: "dos-law-sandbox-inspector", version: "0.49.0" },
        },
        1,
        null
      );
      protocolVersion = init.result?.protocolVersion ?? MCP_PROTOCOL_VERSION;
      await rpcNotify(endpoint, apiKey, "notifications/initialized", undefined, init.sessionId);

      const list = await rpcCall(endpoint, apiKey, "tools/list", {}, 2, init.sessionId);
      listedToolNames = (list.result?.tools ?? []).map((t) => String(t.name));

      let rpcId = 3;
      for (const spec of SAFE_READ_ONLY_CALLS) {
        if (MUTATING_MCP_TOOLS.has(spec.name)) {
          throw new Error(`Safety guard: refusing to call mutating tool ${spec.name}`);
        }
        const res = await rpcCall(
          endpoint,
          apiKey,
          "tools/call",
          { name: spec.name, arguments: spec.arguments },
          rpcId++,
          list.sessionId
        );
        callResults.push({
          tool: spec.name,
          ok: !res.result?.isError,
          read_only: true,
        });
      }
    }

    const calledTools = mockServer
      ? mockServer.getCalledTools()
      : callResults.map((r) => r.tool);

    return {
      template: "mcp-agent-inspector",
      mode: mock ? "mock" : "live",
      sdk_source: sdk.source,
      endpoint: mock ? "http://127.0.0.1:<ephemeral>/mcp/law" : endpoint,
      protocol_version: protocolVersion,
      tools_discovered_count: listedToolNames.length,
      tools_discovered: listedToolNames,
      safe_read_only_calls_count: callResults.length,
      safe_read_only_calls: callResults,
      mutating_tools_blocked: [...MUTATING_MCP_TOOLS],
      subscribe_changes_called: calledTools.includes("subscribe_changes"),
      secret_redacted: true,
      disclaimer: NON_PROFESSIONAL_ADVICE_DISCLAIMER,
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
