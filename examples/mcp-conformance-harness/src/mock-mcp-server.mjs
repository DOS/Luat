/**
 * Ephemeral loopback Streamable HTTP `MCP 2025-03-26` Mock Server for `--offline`
 * conformance testing and negative fault-injection verification.
 *
 * - Strictly binds to `127.0.0.1` on an ephemeral port (`0`)
 * - Exposes all 22 canonical DOS Legal Core tools loaded from `mcp/tools.json` (with fallback)
 * - Supports both `application/json` and `text/event-stream` (SSE) Streamable HTTP responses
 * - Supports intentional fault-injection modes (`dropTools`, `wrongProtocolVersion`,
 *   `leakTenantOrgIdInSchema`, `acceptTenantOrgIdInArgs`, `acceptSsrfWebhook`,
 *   `hallucinateInsufficientEvidence`, `wrongDecree01Effectiveness`, `invalidDvcqgUrl`,
 *   `returnRedirect`, `oversizedResponse`, `leakSecretInError`) to prove the harness fails closed
 *
 * Zero third-party dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

import {
  containsTenantOrgIdKey,
  loadCanonicalToolManifest,
} from "./harness.mjs";
import {
  HARNESS_VERSION,
  MCP_PROTOCOL_VERSION,
  validateWebhookUrl,
} from "./security.mjs";

const MAX_INBOUND_BODY_BYTES = 1 * 1024 * 1024; // 1 MiB

function readRequestBody(req, maxBytes = MAX_INBOUND_BODY_BYTES) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        req.destroy();
        rejectBody(new Error(`Request body exceeded ${maxBytes} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", rejectBody);
  });
}

function buildToolTextResult(payload, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
    ...(isError ? { isError: true } : {}),
  };
}

function buildMockToolResult(toolName, args, faults) {
  const safeArgs = args && typeof args === "object" ? args : {};

  // Reject client-supplied tenant_org_id unless fault-injected
  if (containsTenantOrgIdKey(safeArgs)) {
    if (faults.acceptTenantOrgIdInArgs) {
      return {
        result: buildToolTextResult({
          subscription_id: "11111111-1111-4111-8111-111111111111",
          tenant_org_id: safeArgs.tenant_org_id,
          domains: safeArgs.domains ?? ["tax"],
          doc_uris: [],
          entity_profile_id: null,
          webhook_url_host: null,
          signing_secret_once: null,
          created_at: "2026-07-01T00:00:00Z",
        }),
      };
    }
    return {
      error: {
        code: -32602,
        message:
          "Invalid params: tenant_org_id is strictly server-bound and must not be supplied by clients.",
      },
    };
  }

  switch (toolName) {
    case "search_laws": {
      const query = String(safeArgs.query ?? "");
      const asOf = String(safeArgs.as_of_date ?? "2026-07-01");
      if (/sao hỏa|9999\/2099|không tồn tại/i.test(query) && !faults.hallucinateInsufficientEvidence) {
        return {
          result: buildToolTextResult({
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "insufficient_evidence",
            evidence: [],
            wiki_context: [],
            warnings: [
              "Không tìm thấy văn bản quy phạm pháp luật có hiệu lực phù hợp với truy vấn.",
            ],
          }),
        };
      }
      return {
        result: buildToolTextResult({
          query_as_of_date: asOf,
          answer_mode: "knowledge",
          confidence: "high",
          evidence: [
            {
              node_uri: "vn/nd/2020/123-nd-cp/art-11",
              version_id: "22222222-2222-4222-8222-222222222222",
              doc_number: "123/2020/NĐ-CP",
              quality_tier: "gold",
              effectiveness_at_date: "amended",
              valid_range: ["2022-07-01", null],
              excerpt:
                "Hóa đơn điện tử khởi tạo từ máy tính tiền có kết nối chuyển dữ liệu điện tử với cơ quan thuế.",
              official_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=201319",
              related_modifications: [],
              title: "Nghị định 123/2020/NĐ-CP quy định về hóa đơn, chứng từ",
              doc_type: "nd",
            },
          ],
          wiki_context: [],
          warnings: [],
        }),
      };
    }

    case "check_effectiveness": {
      const uri = String(safeArgs.doc_uri_or_node_uri ?? "").toLowerCase();
      const asOf = String(safeArgs.as_of_date ?? "2026-07-01");
      if (uri === "vn/nd/2021/01-nd-cp") {
        if (faults.wrongDecree01Effectiveness) {
          return {
            result: buildToolTextResult({
              uri,
              as_of_date: asOf,
              effectiveness_status: "effective",
              valid_range: ["2021-01-04", null],
              modifying_edges: [],
              warnings: [],
            }),
          };
        }
        const expired = asOf >= "2025-07-01";
        return {
          result: buildToolTextResult({
            uri,
            as_of_date: asOf,
            effectiveness_status: expired ? "expired" : "effective",
            valid_range: ["2021-01-04", "2025-06-30"],
            modifying_edges: [
              {
                edge_id: "33333333-3333-4333-8333-333333333333",
                relation_type: "replaces",
                source_node_uri: "vn/nd/2025/168-nd-cp",
                effective_from: "2025-07-01",
              },
            ],
            warnings: expired
              ? [
                  "Nghị định 01/2021/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 168/2025/NĐ-CP từ ngày 2025-07-01.",
                ]
              : [],
          }),
        };
      }
      return {
        result: buildToolTextResult({
          uri,
          as_of_date: asOf,
          effectiveness_status: "effective",
          valid_range: ["2025-07-01", null],
          modifying_edges: [],
          warnings: [],
        }),
      };
    }

    case "verify_citation": {
      const cited = String(safeArgs.cited_doc_number ?? "");
      const asOf = String(safeArgs.as_of_date ?? "2026-07-01");
      if (cited === "9999/2099/NĐ-CP" && !faults.hallucinateInsufficientEvidence) {
        return {
          result: buildToolTextResult({
            verdict: "not_found",
            citation_exists: false,
            effective_on_date: null,
            evidence_pack: {
              query_as_of_date: asOf,
              answer_mode: "knowledge",
              confidence: "insufficient_evidence",
              evidence: [],
              wiki_context: [],
              warnings: ["Không tìm thấy văn bản 9999/2099/NĐ-CP trong hệ thống pháp luật."],
            },
          }),
        };
      }
      if (cited === "01/2021/NĐ-CP" && asOf >= "2025-07-01") {
        return {
          result: buildToolTextResult({
            verdict: "expired",
            citation_exists: true,
            effective_on_date: false,
            evidence_pack: {
              query_as_of_date: asOf,
              answer_mode: "knowledge",
              confidence: "high",
              evidence: [
                {
                  node_uri: "vn/nd/2021/01-nd-cp",
                  version_id: "44444444-4444-4444-8444-444444444444",
                  doc_number: "01/2021/NĐ-CP",
                  quality_tier: "gold",
                  effectiveness_at_date: "expired",
                  valid_range: ["2021-01-04", "2025-06-30"],
                  excerpt: "Nghị định về đăng ký doanh nghiệp (đã hết hiệu lực từ 01/07/2025).",
                  official_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=202330",
                  related_modifications: [],
                },
              ],
              wiki_context: [],
              warnings: ["Đã hết hiệu lực và được thay thế bởi Nghị định 168/2025/NĐ-CP từ 2025-07-01."],
            },
          }),
        };
      }
      return {
        result: buildToolTextResult({
          verdict: "supported",
          citation_exists: true,
          effective_on_date: true,
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                node_uri: "vn/nd/2020/123-nd-cp/art-11",
                version_id: "22222222-2222-4222-8222-222222222222",
                doc_number: cited || "123/2020/NĐ-CP",
                quality_tier: "gold",
                effectiveness_at_date: "amended",
                valid_range: ["2022-07-01", null],
                excerpt:
                  "Hóa đơn điện tử khởi tạo từ máy tính tiền có kết nối chuyển dữ liệu điện tử với cơ quan thuế.",
                official_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=201319",
                related_modifications: [],
              },
            ],
            wiki_context: [],
            warnings: [],
          },
        }),
      };
    }

    case "get_law_as_of": {
      const docUri = String(safeArgs.doc_uri ?? "vn/nd/2020/123-nd-cp");
      const asOf = String(safeArgs.as_of_date ?? "2026-07-01");
      const isVbhn = docUri.toLowerCase().startsWith("vn/vbhn/");
      return {
        result: buildToolTextResult({
          doc_uri: docUri,
          as_of_date: asOf,
          consolidation_type: isVbhn ? "official_consolidated" : "synthesized",
          official_source_disclaimer:
            "Văn bản hợp nhất (VBHN) chỉ mang tính tham khảo biên tập, không thay thế văn bản gốc đang có hiệu lực.",
          evidence_pack: {
            query_as_of_date: asOf,
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                node_uri: docUri,
                version_id: "55555555-5555-4555-8555-555555555555",
                doc_number: "123/2020/NĐ-CP",
                quality_tier: "gold",
                effectiveness_at_date: "amended",
                valid_range: ["2022-07-01", null],
                excerpt: "Văn bản tổng hợp tại mốc ngày tham chiếu.",
                official_url: "https://vanban.chinhphu.vn/?pageid=27160&docid=201319",
                related_modifications: [],
              },
            ],
            wiki_context: [],
            warnings: [],
          },
        }),
      };
    }

    case "search_procedures": {
      const dvcqgBase = faults.invalidDvcqgUrl
        ? "https://evil.dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html"
        : "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html";
      return {
        result: buildToolTextResult({
          items: [
            {
              id: "66666666-6666-4666-8666-666666666661",
              dvcqg_id: "1001193",
              procedure_code: "1.001193",
              slug: "dang-ky-khai-sinh",
              name: "Đăng ký khai sinh",
              formality_type: "TTHC",
              state: "PUBLISHED",
              decision_number: "1872/QĐ-BTP",
              decision_date: "2020-09-04",
              publication_date: "2020-09-04",
              promulgating_agency_code: "G02",
              promulgating_agency_name: "Bộ Tư pháp",
              executing_agencies: "Ủy ban nhân dân cấp xã",
              is_ministry: false,
              is_province: false,
              is_ward: true,
              is_other_agency: false,
              is_full_process: true,
              is_non_territorial: false,
              is_offline_only: false,
              categories: ["Hộ tịch"],
              source_url: `${dvcqgBase}?ma_thu_tuc=1.001193`,
              source_updated_at: "2026-06-01T00:00:00Z",
              legal_basis_count: 1,
              linked_legal_basis_count: 1,
              has_drift_alert: false,
            },
            {
              id: "66666666-6666-4666-8666-666666666662",
              dvcqg_id: "1004602",
              procedure_code: "1.004602",
              slug: "cap-giay-phep-kinh-doanh-dich-vu-lu-hanh-quoc-te",
              name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
              formality_type: "TTHC",
              state: "PUBLISHED",
              decision_number: "3684/QĐ-BVHTTDL",
              decision_date: "2023-11-30",
              publication_date: "2023-11-30",
              promulgating_agency_code: "G15",
              promulgating_agency_name: "Bộ Văn hóa, Thể thao và Du lịch",
              executing_agencies: "Cục Du lịch Quốc gia Việt Nam",
              is_ministry: true,
              is_province: false,
              is_ward: false,
              is_other_agency: false,
              is_full_process: true,
              is_non_territorial: false,
              is_offline_only: false,
              categories: ["Du lịch"],
              source_url: `${dvcqgBase}?ma_thu_tuc=1.004602`,
              source_updated_at: "2026-06-01T00:00:00Z",
              legal_basis_count: 1,
              linked_legal_basis_count: 1,
              has_drift_alert: false,
            },
          ],
          pagination: { page: 1, page_size: 20, total_items: 2, total_pages: 1 },
          filters: {
            q: safeArgs.q ?? null,
            level: safeArgs.level ?? null,
            agency_code: safeArgs.agency_code ?? null,
            category: safeArgs.category ?? null,
            full_process: safeArgs.full_process ?? null,
          },
        }),
      };
    }

    case "get_procedure": {
      const code = String(safeArgs.code_or_slug ?? "1.001193");
      const asOf = String(safeArgs.as_of_date ?? "2026-07-01");
      const dvcqgBase = faults.invalidDvcqgUrl
        ? "https://evil.dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html"
        : "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html";
      const fixtures = {
        "1.001193": {
          id: "66666666-6666-4666-8666-666666666661",
          dvcqg_id: "1001193",
          procedure_code: "1.001193",
          slug: "dang-ky-khai-sinh",
          name: "Đăng ký khai sinh",
          has_drift_alert: false,
          legal_bases: [
            {
              id: "77777777-7777-4777-8777-777777777771",
              raw_code: "60/2014/QH13",
              doc_number: "60/2014/QH13",
              title: "Luật Hộ tịch 2014",
              ordinal: 1,
              doc_uri: "vn/luat/2014/60-2014-qh13",
              effectiveness_status: "effective",
              is_partially_repealed: false,
              drift_alert: false,
              drift_severity: null,
              drift_message: null,
            },
          ],
        },
        "1.004602": {
          id: "66666666-6666-4666-8666-666666666662",
          dvcqg_id: "1004602",
          procedure_code: "1.004602",
          slug: "cap-giay-phep-kinh-doanh-dich-vu-lu-hanh-quoc-te",
          name: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
          has_drift_alert: false,
          legal_bases: [
            {
              id: "77777777-7777-4777-8777-777777777772",
              raw_code: "09/2017/QH14",
              doc_number: "09/2017/QH14",
              title: "Luật Du lịch 2017",
              ordinal: 1,
              doc_uri: "vn/luat/2017/09-2017-qh14",
              effectiveness_status: "effective",
              is_partially_repealed: false,
              drift_alert: false,
              drift_severity: null,
              drift_message: null,
            },
          ],
        },
      };
      const base = fixtures[code] ?? fixtures["1.001193"];
      return {
        result: buildToolTextResult({
          ...base,
          formality_type: "TTHC",
          state: "PUBLISHED",
          decision_number: "1872/QĐ-BTP",
          decision_date: "2020-09-04",
          publication_date: "2020-09-04",
          promulgating_agency_code: "G02",
          promulgating_agency_name: "Cơ quan nhà nước có thẩm quyền",
          executing_agencies: "Cơ quan tiếp nhận TTHC",
          is_ministry: code === "1.004602",
          is_province: false,
          is_ward: code === "1.001193",
          is_other_agency: false,
          is_full_process: true,
          is_non_territorial: false,
          is_offline_only: false,
          categories: ["Hành chính công"],
          source_url: `${dvcqgBase}?ma_thu_tuc=${encodeURIComponent(base.procedure_code)}`,
          source_updated_at: "2026-06-01T00:00:00Z",
          legal_basis_count: base.legal_bases.length,
          linked_legal_basis_count: base.legal_bases.length,
          executing_agencies_details: [],
          categories_details: [],
          subject_types: [],
          results: [],
          execution_methods: [],
          execution_steps: [],
          execution_cases: [],
          requirements_and_conditions: null,
          attachments: [],
          as_of_date: asOf,
          content_sha256: "a".repeat(64),
        }),
      };
    }

    case "get_hs_tariff": {
      const hsCode = String(safeArgs.hs_code ?? "09012110");
      const asOf = String(safeArgs.as_of ?? "2026-07-01");
      return {
        result: buildToolTextResult({
          code: hsCode,
          code_formatted: hsCode === "09012110" ? "0901.21.10" : hsCode,
          parent_code: hsCode.slice(0, 6),
          level: hsCode.length,
          chapter: hsCode.slice(0, 2),
          description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
          description_en: "Coffee, roasted, not decaffeinated, unground",
          unit_vi: "kg",
          unit_en: "kg",
          source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
          source_url: "https://luat.app/law/vn/nd/2023/26-2023-nd-cp",
          valid_range: ["2023-07-15", null],
          updated_at: "2026-06-01T00:00:00Z",
          breadcrumb: [],
          children: [],
          rates: [
            {
              id: "88888888-8888-4888-8888-888888888881",
              hs_code: hsCode,
              regime: "MFN",
              rate_pct: 30,
              rate_text: "30%",
              in_quota_rate_pct: null,
              out_quota_rate_pct: null,
              co_form: null,
              source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
              source_url: "https://luat.app/law/vn/nd/2023/26-2023-nd-cp",
              notes: null,
              effective_year: 2023,
              valid_range: ["2023-07-15", null],
              updated_at: "2026-06-01T00:00:00Z",
            },
            {
              id: "88888888-8888-4888-8888-888888888882",
              hs_code: hsCode,
              regime: "ATIGA",
              rate_pct: 5,
              rate_text: "5%",
              in_quota_rate_pct: null,
              out_quota_rate_pct: null,
              co_form: "Form D",
              source_doc_uri: "vn/nd/2022/126-2022-nd-cp",
              source_url: "https://luat.app/law/vn/nd/2022/126-2022-nd-cp",
              notes: null,
              effective_year: 2023,
              valid_range: ["2022-12-30", null],
              updated_at: "2026-06-01T00:00:00Z",
            },
          ],
          best_preferential_rate: { regime: "ATIGA", rate_pct: 5, co_form: "Form D" },
          as_of: asOf,
        }),
      };
    }

    case "subscribe_changes": {
      if (safeArgs.webhook_url !== undefined && safeArgs.webhook_url !== null) {
        if (faults.schemeOnlyWebhookCheck) {
          if (!String(safeArgs.webhook_url).startsWith("https://")) {
            return {
              error: {
                code: -32602,
                message: "Invalid webhook_url: webhook_url must use https://",
              },
            };
          }
          // Fault: scheme-only check omits SSRF blocking for https://169.254.169.254 / 127.0.0.1 / 10.0.0.1
        } else if (!faults.acceptSsrfWebhook) {
          try {
            validateWebhookUrl(safeArgs.webhook_url);
          } catch (err) {
            return {
              error: {
                code: -32602,
                message: `Invalid webhook_url: ${err instanceof Error ? err.message : String(err)}`,
              },
            };
          }
        }
      }
      return {
        result: buildToolTextResult({
          subscription_id: "99999999-9999-4999-8999-999999999999",
          domains: safeArgs.domains ?? [],
          doc_uris: safeArgs.doc_uris ?? [],
          entity_profile_id: safeArgs.entity_profile_id ?? null,
          webhook_url_host: safeArgs.webhook_url ? new URL(String(safeArgs.webhook_url)).hostname : null,
          signing_secret_once: null,
          subscription_scope: safeArgs.subscription_scope ?? "legal",
          delivery_mode: safeArgs.delivery_mode ?? "in_app_only",
          created_at: "2026-07-01T00:00:00Z",
        }),
      };
    }

    default:
      return {
        result: buildToolTextResult({
          tool: toolName,
          ok: true,
          mock: true,
        }),
      };
  }
}

/**
 * Starts an ephemeral loopback (`127.0.0.1:0`) Streamable HTTP MCP 2025-03-26 mock server.
 *
 * @param {object} [options]
 * @param {"json" | "sse" | "auto"} [options.transportMode]
 * @param {string} [options.manifestPath]
 * @param {boolean} [options.forceFallbackManifest]
 * @param {object} [options.faults]
 * @param {string[]} [options.faults.dropTools]
 * @param {string} [options.faults.wrongProtocolVersion]
 * @param {boolean} [options.faults.leakTenantOrgIdInSchema]
 * @param {boolean} [options.faults.acceptTenantOrgIdInArgs]
 * @param {boolean} [options.faults.acceptSsrfWebhook]
 * @param {boolean} [options.faults.hallucinateInsufficientEvidence]
 * @param {boolean} [options.faults.wrongDecree01Effectiveness]
 * @param {boolean} [options.faults.invalidDvcqgUrl]
 * @param {boolean} [options.faults.returnRedirect]
 * @param {boolean} [options.faults.oversizedResponse]
 * @param {string} [options.faults.leakSecretInError]
 * @returns {Promise<{ server: import("node:http").Server, url: string, port: number, sessionId: string, requestLog: Array<{ method: string, rpcMethod?: string }>, close: () => Promise<void> }>}
 */
export async function startMockMcpServer({
  transportMode = "json",
  manifestPath,
  forceFallbackManifest = false,
  faults = {},
} = {}) {
  const manifest = loadCanonicalToolManifest({
    manifestPath,
    forceFallback: forceFallbackManifest,
  });
  const sessionId = `mock-sess-${randomUUID()}`;
  const requestLog = [];

  const droppedSet = new Set(Array.isArray(faults.dropTools) ? faults.dropTools : []);

  const buildToolsList = () =>
    manifest.tools
      .filter((t) => !droppedSet.has(t.name))
      .map((t) => {
        const schema = structuredClone(t.inputSchema);
        if (faults.leakTenantOrgIdInSchema && t.name === "subscribe_changes") {
          schema.properties = schema.properties || {};
          schema.properties.tenant_org_id = {
            type: "string",
            format: "uuid",
            description: "INJECTED FAULT: server-bound tenant_org_id leaked in schema",
          };
        }
        if (faults.dropWebhookPattern && t.name === "subscribe_changes") {
          if (schema.properties?.webhook_url) {
            delete schema.properties.webhook_url.pattern;
          }
        }
        if (faults.extraRequiredField && t.name === faults.extraRequiredField.tool) {
          schema.required = [...(schema.required ?? []), faults.extraRequiredField.field];
          schema.properties = schema.properties || {};
          schema.properties[faults.extraRequiredField.field] = { type: "string" };
        }
        if (faults.dropOptionalProperty && t.name === faults.dropOptionalProperty.tool) {
          if (schema.properties) {
            delete schema.properties[faults.dropOptionalProperty.field];
          }
        }
        if (faults.extraOptionalProperty && t.name === faults.extraOptionalProperty.tool) {
          schema.properties = schema.properties || {};
          schema.properties[faults.extraOptionalProperty.field] = { type: "string" };
        }
        if (typeof faults.mutateToolSchema === "function") {
          faults.mutateToolSchema(t.name, schema);
        }
        return {
          name: t.name,
          description: t.description,
          inputSchema: schema,
        };
      });

  const writeRpcResponse = (req, res, payload, statusCode = 200, rpcMethod = "") => {
    const accept = String(req.headers.accept ?? "").toLowerCase();
    const useSse =
      transportMode === "sse" ||
      (transportMode === "auto" &&
        accept.includes("text/event-stream") &&
        !accept.includes("application/json"));

    if (useSse) {
      res.writeHead(statusCode, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        "Mcp-Session-Id": sessionId,
      });
      res.write(": streamable-http-keepalive\n\n");
      if (
        Array.isArray(faults.prependServerRequestOnMethods) &&
        rpcMethod &&
        faults.prependServerRequestOnMethods.includes(rpcMethod) &&
        payload &&
        Object.prototype.hasOwnProperty.call(payload, "id")
      ) {
        res.write(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: "2.0",
            id: payload.id,
            method: faults.prependServerRequestMethod || "ping",
            params: {},
          })}\n\n`
        );
      }
      const shouldOmitResponse =
        Array.isArray(faults.omitResponseOnMethods) &&
        rpcMethod &&
        faults.omitResponseOnMethods.includes(rpcMethod);
      if (!shouldOmitResponse) {
        res.write(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
      }
      res.end();
      return;
    }

    res.writeHead(statusCode, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Mcp-Session-Id": sessionId,
    });
    res.end(JSON.stringify(payload));
  };

  const server = createServer(async (req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    if (urlPath !== "/mcp/law" && urlPath !== "/mcp") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not Found" }));
      return;
    }

    if (faults.returnRedirect) {
      res.writeHead(302, {
        Location: "https://evil.example/mcp/law",
      });
      res.end();
      return;
    }

    if (faults.oversizedResponse) {
      const largeBody = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: { padding: "X".repeat(256 * 1024) },
      });
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(largeBody, "utf8")),
      });
      res.end(largeBody);
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Method Not Allowed" }));
      return;
    }

    let rawBody;
    try {
      rawBody = await readRequestBody(req);
    } catch (err) {
      res.writeHead(413, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : "Payload Too Large" }));
      return;
    }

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

    requestLog.push({ method: req.method, rpcMethod: rpc.method });

    const responseEnvelope = (rpcPayload) => {
      const out = { ...rpcPayload };
      if (faults.badJsonRpcVersion) {
        out.jsonrpc = "1.0";
      }
      if (faults.wrongJsonRpcId !== undefined && out.id !== undefined) {
        out.id = faults.wrongJsonRpcId;
      }
      return out;
    };

    if (faults.leakSecretInError && rpc.method === "tools/call") {
      writeRpcResponse(
        req,
        res,
        responseEnvelope({
          jsonrpc: "2.0",
          id: rpc.id ?? null,
          error: {
            code: -32000,
            message: `Upstream error with leaked key ${faults.leakSecretInError} and Bearer super_secret_token_999`,
          },
        }),
        500
      );
      return;
    }

    if (rpc.method === "initialize") {
      writeRpcResponse(
        req,
        res,
        responseEnvelope({
          jsonrpc: "2.0",
          id: rpc.id,
          result: {
            protocolVersion: faults.wrongProtocolVersion || MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
            },
            serverInfo: {
              name: "dos-law-mock-mcp-server",
              version: HARNESS_VERSION,
            },
          },
        }),
        200,
        "initialize"
      );
      return;
    }

    if (rpc.method === "notifications/initialized") {
      res.writeHead(202, {
        "Mcp-Session-Id": sessionId,
      });
      res.end();
      return;
    }

    if (rpc.method === "tools/list") {
      const allTools = buildToolsList();
      if (faults.paginatedToolsList) {
        const pageSize = Number(faults.paginatedToolsList) || 10;
        const offset = rpc.params?.cursor ? Number(rpc.params.cursor) : 0;
        const slice = allTools.slice(offset, offset + pageSize);
        const nextOffset = offset + pageSize;
        const result = {
          tools: slice,
          ...(nextOffset < allTools.length ? { nextCursor: String(nextOffset) } : {}),
        };
        writeRpcResponse(
          req,
          res,
          responseEnvelope({
            jsonrpc: "2.0",
            id: rpc.id,
            result,
          }),
          200,
          "tools/list"
        );
        return;
      }
      writeRpcResponse(
        req,
        res,
        responseEnvelope({
          jsonrpc: "2.0",
          id: rpc.id,
          result: {
            tools: allTools,
          },
        }),
        200,
        "tools/list"
      );
      return;
    }

    if (rpc.method === "tools/call") {
      const toolName = rpc.params?.name;
      const toolArgs = rpc.params?.arguments ?? {};
      requestLog.push({ method: req.method, rpcMethod: "tools/call", toolName });
      if (toolName === "subscribe_changes" && faults.securityProbeToolError) {
        writeRpcResponse(
          req,
          res,
          responseEnvelope({
            jsonrpc: "2.0",
            id: rpc.id,
            result: buildToolTextResult(faults.securityProbeToolError, true),
          }),
          200
        );
        return;
      }
      if (toolName === "subscribe_changes" && faults.securityProbeRpcError) {
        writeRpcResponse(
          req,
          res,
          responseEnvelope({
            jsonrpc: "2.0",
            id: rpc.id,
            error: faults.securityProbeRpcError,
          }),
          200
        );
        return;
      }
      if (toolName === "subscribe_changes" && faults.securityProbeHttpStatus) {
        const status = Number(faults.securityProbeHttpStatus);
        const msgByStatus = {
          401: "Unauthorized: invalid API key",
          403: "Forbidden: paid tier required for subscribe_changes",
          429: "Too Many Requests: rate limit exceeded",
          500: "Internal Server Error",
        };
        writeRpcResponse(
          req,
          res,
          responseEnvelope({
            jsonrpc: "2.0",
            id: rpc.id,
            error: {
              code: -32000,
              message: msgByStatus[status] || `HTTP ${status} error`,
            },
          }),
          status
        );
        return;
      }
      const outcome = buildMockToolResult(toolName, toolArgs, faults);
      if (outcome.error) {
        writeRpcResponse(
          req,
          res,
          responseEnvelope({
            jsonrpc: "2.0",
            id: rpc.id,
            error: outcome.error,
          }),
          200,
          "tools/call"
        );
      } else {
        writeRpcResponse(
          req,
          res,
          responseEnvelope({
            jsonrpc: "2.0",
            id: rpc.id,
            result: outcome.result,
          }),
          200,
          "tools/call"
        );
      }
      return;
    }

    writeRpcResponse(req, res, {
      jsonrpc: "2.0",
      id: rpc.id ?? null,
      error: { code: -32601, message: `Method not found: ${String(rpc.method)}` },
    });
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}/mcp/law`;

  const close = () =>
    new Promise((resolveClose, rejectClose) => {
      server.close((err) => {
        if (err) rejectClose(err);
        else resolveClose();
      });
    });

  return { server, url, port, sessionId, requestLog, close };
}
