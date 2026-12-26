import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { performance } from "node:perf_hooks";
import {
  getLawToolDefinitions,
  type LawToolName,
} from "./agent-tools.js";
import type { CliIo } from "./cli.js";
import type { ParsedCliArgs } from "./cli-query.js";
import {
  DEFAULT_MCP_URL,
  DosLawMcpClient,
  DosLawMcpError,
  MCP_PROTOCOL_VERSION,
} from "./mcp.js";
import {
  DEFAULT_API_KEY_ENV,
  isAllowedEndpointUrl,
} from "./mcp-proxy.js";
import type { McpToolCallResult } from "./types.js";

export const DEFAULT_MCP_TEST_ENDPOINT = DEFAULT_MCP_URL;
export const DEFAULT_MCP_TEST_API_KEY_ENV = DEFAULT_API_KEY_ENV;
export const DEFAULT_MCP_TEST_TIMEOUT_MS = 15_000;

const ALL_CANONICAL_TOOL_DEFINITIONS = getLawToolDefinitions();

export const CANONICAL_MCP_TOOL_NAMES: readonly LawToolName[] =
  ALL_CANONICAL_TOOL_DEFINITIONS.map((def) => def.name);

export const EXPECTED_MCP_TOOL_COUNT = CANONICAL_MCP_TOOL_NAMES.length;

export const DEFAULT_MCP_TEST_TOOL: LawToolName = "search_laws";

export const DEFAULT_MCP_TEST_TOOL_ARGS: Readonly<Record<string, unknown>> = {
  query: "hóa đơn điện tử",
  limit: 1,
};

/**
 * Safe read-only smoke subset executed by `--all`.
 * Mutating `subscribe_changes` is intentionally excluded unless explicitly
 * requested via `--tool subscribe_changes`.
 */
export const SAFE_SMOKE_MCP_TOOLS: ReadonlyArray<{
  readonly name: LawToolName;
  readonly args: Readonly<Record<string, unknown>>;
}> = [
  {
    name: "search_laws",
    args: { query: "hóa đơn điện tử", limit: 1 },
  },
  {
    name: "verify_citation",
    args: {
      claim_text:
        "Hóa đơn điện tử phải được lập khi bán hàng hóa, cung cấp dịch vụ.",
      cited_doc_number: "123/2020/ND-CP",
      cited_article: "10",
      as_of_date: "2026-01-01",
    },
  },
  {
    name: "check_effectiveness",
    args: {
      doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2026-01-01",
    },
  },
  {
    name: "assess_regulatory_impact",
    args: {
      node_uri: "vn/nd/2020/123-nd-cp/art-10",
      date_a: "2024-01-01",
      date_b: "2025-07-01",
      entity_profile: { entity_type: "sme" },
      domains: ["tax", "e-invoices"],
    },
  },
  {
    name: "search_precedents",
    args: {
      domain: "dan-su",
      status: "active",
      limit: 5,
    },
  },
  {
    name: "search_templates",
    args: {
      q: "hợp đồng",
      status: "valid",
      limit: 5,
    },
  },
];

export const MCP_TEST_HELP_TEXT = `dos-law-check mcp-test — End-to-end MCP Streamable HTTP tool tester

Usage:
  dos-law-check mcp-test [--endpoint https://api.dos.ai/mcp/law] [--api-key-env DOS_API_KEY] [--tool <name>] [--args <json>] [--all] [--mock] [--json] [--timeout-ms 15000]

Options:
  --endpoint <url>       MCP Streamable HTTP endpoint (default: https://api.dos.ai/mcp/law)
  --api-key-env <name>   Env var holding API key (default: DOS_API_KEY)
  --tool <name>          Execute a single MCP tool by name (default: search_laws)
  --args <json>          JSON object arguments for --tool (default: {})
  --all                  Run the 6 safe read-only smoke tools (never calls subscribe_changes)
  --mock                 Start an ephemeral offline loopback MCP server (no network/key required)
  --json                 Output deterministic machine-readable JSON report
  --timeout-ms <ms>      Per-request timeout in milliseconds (default: 15000)
  --help, -h             Show this help message`;

const MCP_TEST_ALLOWED_FLAGS = new Set([
  "endpoint",
  "api-key-env",
  "tool",
  "args",
  "all",
  "mock",
  "json",
  "timeout-ms",
]);

const MCP_TEST_BOOLEAN_FLAGS = new Set(["all", "mock", "json"]);

export function getMcpTestBooleanFlags(): ReadonlySet<string> {
  return MCP_TEST_BOOLEAN_FLAGS;
}

export type McpTestMode = "live" | "mock";

export interface McpTestStepResult {
  name: string;
  ok: boolean;
  duration_ms: number;
  detail: string;
  error?: string;
}

export interface McpTestReport {
  ok: boolean;
  mode: McpTestMode;
  endpoint: string;
  protocol_version: string | null;
  tool_count: number;
  expected_tool_count: number;
  missing_tools: string[];
  steps: McpTestStepResult[];
  total_duration_ms: number;
}

export interface McpTestOptions {
  endpoint?: string;
  apiKey?: string;
  apiKeyEnv?: string;
  tool?: string;
  args?: Record<string, unknown>;
  all?: boolean;
  mock?: boolean;
  timeoutMs?: number;
  maxRetries?: number;
  fetch?: typeof globalThis.fetch;
}

export interface MockMcpServerHandle {
  endpoint: string;
  close: () => Promise<void>;
}

function createRedactor(
  secrets: Array<string | undefined>
): (text: string) => string {
  const literals = Array.from(
    new Set(
      secrets
        .flatMap((value) => (value ? [value, value.trim()] : []))
        .filter((value) => value.length >= 6)
    )
  ).sort((a, b) => b.length - a.length);

  return (text: string): string => {
    let out = text
      .replace(/Bearer\s+[^\s"',;}\]]+/gi, "Bearer [REDACTED]")
      .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]");
    for (const secret of literals) {
      out = out.replaceAll(secret, "[REDACTED]");
    }
    return out;
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeEndpointForDisplay(
  rawUrl: string,
  redact: (text: string) => string
): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    return redact(parsed.toString());
  } catch {
    return redact(rawUrl);
  }
}

function elapsedMs(startMs: number): number {
  return Math.max(0, Math.round(performance.now() - startMs));
}

function buildMockToolFixture(
  toolName: LawToolName,
  args: Record<string, unknown>
): Record<string, unknown> {
  switch (toolName) {
    case "search_laws":
      return {
        query_as_of_date: "2026-01-01",
        answer_mode: "grounded",
        confidence: "high",
        evidence: [
          {
            node_uri: "vn/nd/2020/123-nd-cp/art-10",
            version_id: "ver_mock_123_2020_art10",
            doc_number: "123/2020/ND-CP",
            quality_tier: "gold",
            effectiveness_at_date: "effective",
            valid_range: ["2022-07-01", null],
            excerpt:
              "Nội dung của hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP.",
            official_url: "https://luat.app/vn/nd/2020/123-nd-cp/art-10",
            related_modifications: [],
          },
        ],
        wiki_context: [],
        warnings: [],
        echo_query: typeof args["query"] === "string" ? args["query"] : "",
      };
    case "verify_citation":
      return {
        verdict: "supported",
        confidence: "high",
        cited_doc_number:
          typeof args["cited_doc_number"] === "string"
            ? args["cited_doc_number"]
            : "123/2020/ND-CP",
        matched_node_uri: "vn/nd/2020/123-nd-cp/art-10",
        as_of_date:
          typeof args["as_of_date"] === "string"
            ? args["as_of_date"]
            : "2026-01-01",
        rationale: "Mock fixture: citation matches effective decree text.",
      };
    case "check_effectiveness":
      return {
        uri:
          typeof args["doc_uri_or_node_uri"] === "string"
            ? args["doc_uri_or_node_uri"]
            : "vn/nd/2020/123-nd-cp",
        as_of_date:
          typeof args["as_of_date"] === "string"
            ? args["as_of_date"]
            : "2026-01-01",
        effectiveness_status: "effective",
        valid_range: ["2022-07-01", null],
        modifying_edges: [],
        warnings: [],
      };
    case "assess_regulatory_impact":
      return {
        target_uri:
          typeof args["node_uri"] === "string"
            ? args["node_uri"]
            : typeof args["doc_uri"] === "string"
              ? args["doc_uri"]
              : "vn/nd/2020/123-nd-cp/art-10",
        date_a: typeof args["date_a"] === "string" ? args["date_a"] : "2024-01-01",
        date_b: typeof args["date_b"] === "string" ? args["date_b"] : "2025-07-01",
        impact_level: "medium",
        human_review_required: true,
        affected_obligations: [],
        summary: "Mock fixture: regulatory impact assessment completed.",
      };
    case "search_precedents":
      return {
        items: [
          {
            id: "01960000-0000-7000-8000-000000000001",
            slug: "an-le-so-01-2016-al",
            precedent_number: "Án lệ số 01/2016/AL",
            title: "Về vụ án Giết người",
            decision_number: "220/QĐ-CA",
            promulgated_date: "2016-04-06",
            effective_date: "2016-06-01",
            status: typeof args["status"] === "string" ? args["status"] : "active",
            domain_slug: typeof args["domain"] === "string" ? args["domain"] : "dan-su",
            legal_issue: "Mock fixture: Supreme Court precedent legal issue.",
            situation_summary: "Mock fixture: situation summary.",
            legal_solution: "Mock fixture: legal solution.",
            source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001",
            updated_at: "2026-01-01T00:00:00Z",
            legal_basis_count: 1,
            linked_legal_basis_count: 1,
          },
        ],
        total: 1,
        page: typeof args["page"] === "number" ? args["page"] : 1,
        limit: typeof args["limit"] === "number" ? args["limit"] : 20,
        facets: {
          domains: [{ domain_slug: typeof args["domain"] === "string" ? args["domain"] : "dan-su", count: 1 }],
          statuses: [{ status: typeof args["status"] === "string" ? args["status"] : "active", count: 1 }],
          years: [{ year: 2016, count: 1 }],
        },
      };
    case "get_precedent":
      return {
        id: "01960000-0000-7000-8000-000000000001",
        slug: typeof args["slug"] === "string" ? args["slug"] : "an-le-so-01-2016-al",
        precedent_number: "Án lệ số 01/2016/AL",
        title: "Về vụ án Giết người",
        decision_number: "220/QĐ-CA",
        promulgated_date: "2016-04-06",
        effective_date: "2016-06-01",
        status: "active",
        domain_slug: "hinh-su",
        legal_issue: "Mock fixture: Supreme Court precedent legal issue.",
        situation_summary: "Mock fixture: situation summary.",
        legal_solution: "Mock fixture: legal solution.",
        source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001",
        updated_at: "2026-01-01T00:00:00Z",
        legal_basis_count: 1,
        linked_legal_basis_count: 1,
        full_text: "Mock fixture: full text of Supreme Court precedent.",
        legal_bases: [
          {
            id: "01960000-0000-7000-8000-000000000010",
            citation_text: "Điều 93 Bộ luật Hình sự năm 1999",
            doc_uri: "vn/bl/2015/100-2015-qh13",
            node_uri: "vn/bl/2015/100-2015-qh13/art-123",
            linked_doc_title: "Bộ luật Hình sự",
            ordinal: 0,
          },
        ],
      };
    case "search_templates":
      return {
        items: [
          {
            id: "proc:1.000123-mau-01",
            title: "Đơn đề nghị cấp giấy chứng nhận đăng ký doanh nghiệp",
            form_code: "Mẫu số 01",
            source_type: "procedure_attachment",
            domain: "Doanh nghiệp",
            issuing_body: "Bộ Kế hoạch và Đầu tư",
            legal_basis_doc_uri: "vn/nd/2021/01-2021-nd-cp",
            legal_basis_doc_number: "01/2021/NĐ-CP",
            effectiveness_status: "valid",
            download_url: "https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx",
            file_type: "docx",
            reader_node_uri: "vn/nd/2021/01-2021-nd-cp/app-1",
            procedure_code: "1.000123",
            procedure_slug: "dang-ky-doanh-nghiep",
            procedure_name: "Đăng ký thành lập doanh nghiệp",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        pagination: {
          page: typeof args["page"] === "number" ? args["page"] : 1,
          limit: typeof args["limit"] === "number" ? args["limit"] : 20,
          total_items: 1,
          total_pages: 1,
        },
        as_of_date: typeof args["as_of_date"] === "string" ? args["as_of_date"] : "2026-01-01",
        filters: {
          q: typeof args["q"] === "string" ? args["q"] : null,
          domain: typeof args["domain"] === "string" ? args["domain"] : null,
          source_type: typeof args["source_type"] === "string" ? args["source_type"] : "all",
          status: typeof args["status"] === "string" ? args["status"] : "all",
        },
        counts_by_source: { all: 1, procedure: 1, appendix: 0 },
        available_domains: ["Doanh nghiệp"],
      };
    case "get_template":
      return {
        id: typeof args["id"] === "string" ? args["id"] : "proc:1.000123-mau-01",
        title: "Đơn đề nghị cấp giấy chứng nhận đăng ký doanh nghiệp",
        form_code: "Mẫu số 01",
        source_type: "procedure_attachment",
        domain: "Doanh nghiệp",
        issuing_body: "Bộ Kế hoạch và Đầu tư",
        legal_basis_doc_uri: "vn/nd/2021/01-2021-nd-cp",
        legal_basis_doc_number: "01/2021/NĐ-CP",
        effectiveness_status: "valid",
        download_url: "https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx",
        file_type: "docx",
        reader_node_uri: "vn/nd/2021/01-2021-nd-cp/app-1",
        procedure_code: "1.000123",
        procedure_slug: "dang-ky-doanh-nghiep",
        procedure_name: "Đăng ký thành lập doanh nghiệp",
        updated_at: "2026-01-01T00:00:00Z",
        as_of_date: typeof args["as_of_date"] === "string" ? args["as_of_date"] : "2026-01-01",
        file_name: "mau-01.docx",
        component_name: "Hồ sơ đăng ký doanh nghiệp",
        preview_text: "Mock fixture: preview text of official legal template.",
        legal_bases: [
          {
            doc_uri: "vn/nd/2021/01-2021-nd-cp",
            doc_number: "01/2021/NĐ-CP",
            doc_title: "Nghị định về đăng ký doanh nghiệp",
            effectiveness_status: "valid",
          },
        ],
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
      };
    case "get_article":
      return {
        breadcrumbs: [
          {
            node_uri:
              typeof args["node_uri"] === "string"
                ? args["node_uri"]
                : "vn/nd/2020/123-nd-cp/art-10",
            heading: "Điều 10. Nội dung của hóa đơn",
          },
        ],
        evidence_pack: {
          query_as_of_date: "2026-01-01",
          answer_mode: "grounded",
          confidence: "high",
          evidence: [],
          wiki_context: [],
          warnings: [],
        },
      };
    case "get_law_as_of":
      return {
        doc_uri:
          typeof args["doc_uri"] === "string"
            ? args["doc_uri"]
            : "vn/nd/2020/123-nd-cp",
        as_of_date:
          typeof args["as_of_date"] === "string"
            ? args["as_of_date"]
            : "2026-01-01",
        consolidation_type: "synthesized",
        official_source_disclaimer: "Mock offline fixture.",
        evidence_pack: {
          query_as_of_date: "2026-01-01",
          answer_mode: "grounded",
          confidence: "high",
          evidence: [],
          wiki_context: [],
          warnings: [],
        },
      };
    case "compare_versions":
      return {
        node_uri:
          typeof args["node_uri"] === "string"
            ? args["node_uri"]
            : "vn/nd/2020/123-nd-cp/art-10",
        date_a: typeof args["date_a"] === "string" ? args["date_a"] : "2024-01-01",
        date_b: typeof args["date_b"] === "string" ? args["date_b"] : "2025-07-01",
        version_a_id: "ver_a_mock",
        version_b_id: "ver_b_mock",
        changed: false,
        diff_hunks: [],
      };
    case "get_related_laws":
      return {
        root_doc_uri:
          typeof args["doc_uri"] === "string"
            ? args["doc_uri"]
            : "vn/nd/2020/123-nd-cp",
        depth: typeof args["depth"] === "number" ? args["depth"] : 1,
        edges: [],
      };
    case "get_recent_changes":
      return {
        since_date:
          typeof args["since_date"] === "string"
            ? args["since_date"]
            : "2026-01-01",
        changes: [],
      };
    case "get_wiki_topic":
      return {
        slug: typeof args["slug"] === "string" ? args["slug"] : "e-invoices",
        title: "Hóa đơn điện tử",
        verification_status: "verified",
        summary: "Mock fixture: wiki topic summary.",
      };
    case "check_obligations":
      return {
        obligations: [],
        summary: "Mock fixture: compliance obligations checked.",
      };
    case "subscribe_changes":
      return {
        subscription_id: "sub_mock_001",
        status: "active",
        delivery_mode:
          typeof args["delivery_mode"] === "string"
            ? args["delivery_mode"]
            : "webhook",
      };
    case "check_business_risk":
      return {
        tax_code:
          typeof args["tax_code"] === "string" ? args["tax_code"] : "0101234567",
        risk_level: "low",
        tax_status_code: "00",
      };
    case "check_invoice_vendor_risk":
      return {
        tax_code:
          typeof args["tax_code"] === "string" ? args["tax_code"] : "0101234567",
        invoice_risk_level: "low",
        signals: [],
      };
    case "search_hs_codes":
      return {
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
        total: 1,
        as_of: typeof args["as_of"] === "string" ? args["as_of"] : "2026-12-21",
      };
    case "get_hs_tariff":
      return {
        code: typeof args["hs_code"] === "string" ? args["hs_code"] : "09012110",
        code_formatted: "0901.21.10",
        level: 8,
        chapter: "09",
        description_vi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
        rates: [],
        as_of: typeof args["as_of"] === "string" ? args["as_of"] : "2026-12-21",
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
            source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
            has_drift_alert: false,
          },
        ],
        pagination: { page: 1, page_size: 20, total_items: 1, total_pages: 1 },
        filters: {
          q: typeof args["q"] === "string" ? args["q"] : null,
          level: typeof args["level"] === "string" ? args["level"] : null,
          agency_code: typeof args["agency_code"] === "string" ? args["agency_code"] : null,
          category: typeof args["category"] === "string" ? args["category"] : null,
          full_process: typeof args["full_process"] === "boolean" ? args["full_process"] : null,
        },
      };
    case "get_procedure":
      return {
        id: "11111111-1111-4111-8111-111111111111",
        dvcqg_id: "1000123",
        procedure_code:
          typeof args["code_or_slug"] === "string" ? args["code_or_slug"] : "1.000123",
        slug: "dang-ky-thanh-lap-doanh-nghiep",
        name: "Đăng ký thành lập doanh nghiệp",
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
        as_of_date:
          typeof args["as_of_date"] === "string" ? args["as_of_date"] : "2026-12-23",
        has_drift_alert: false,
        legal_bases: [],
        attachments: [],
      };
    case "screen_decree_141":
      return {
        mode: typeof args["mode"] === "string" ? args["mode"] : "hkd_einvoice",
        verdict: "mandatory",
        headline: "Mock Decree 141 screening result",
        summary: "Deterministic offline mock screening result for Decree 141/2026/NĐ-CP.",
        matched_rule_codes: ["D141-HKD-OVER-1B"],
        reasons: ["Mock screening reason."],
        warnings: [],
        required_documents: [],
        citations: [
          {
            node_uri: "vn/nd/2026/141-nd-cp",
            doc_number: "141/2026/NĐ-CP",
            article_label: "Nghị định 141/2026/NĐ-CP",
            summary: "Decree 141/2026/NĐ-CP",
            reader_path: "/van-ban/vn/nd/2026/141-nd-cp",
          },
        ],
        requires_accountant_verification: true,
        disclaimer: "Not tax advice.",
        consultation_ctas: [
          {
            partner_name: "An Nhàn",
            label: "Consult",
            description: "Mock CTA",
            url: "https://luat.app/api-mcp",
          },
        ],
      };
    case "screen_decree_441":
      return {
        mode: typeof args["mode"] === "string" ? args["mode"] : "cit_incentive",
        verdict: "conditional",
        headline: "Mock Decree 441 screening result",
        summary: "Deterministic offline mock screening result for Decree 441/2026/NĐ-CP.",
        matched_rule_codes: ["D441-CIT-CONDITIONAL"],
        reasons: ["Mock screening reason."],
        warnings: [],
        required_documents: [],
        citations: [
          {
            node_uri: "vn/nd/2026/441-nd-cp",
            doc_number: "441/2026/NĐ-CP",
            article_label: "Nghị định 441/2026/NĐ-CP",
            summary: "Decree 441/2026/NĐ-CP",
            reader_path: "/van-ban/vn/nd/2026/441-nd-cp",
          },
        ],
        requires_accountant_verification: true,
        disclaimer: "Not tax advice.",
        consultation_cta: {
          partner_name: "An Nhàn",
          label: "Consult",
          description: "Mock CTA",
          url: "https://luat.app/api-mcp",
        },
      };
    case "check_vat_2027":
      return {
        status: "determined",
        regime: "reverted_10_post_cutover",
        applicable_rate_percent: 10,
        rate_badge: "10%",
        headline: "Mock VAT 2027 cutover result",
        summary: "Deterministic offline mock screening result for Vietnam VAT 2027 cutover (8% -> 10%).",
        matched_rule_codes: ["VAT2027-REVERT-10"],
        reasons: ["Mock VAT 2027 reason."],
        warnings: [],
        invoice_action_steps: ["Issue e-invoice at 10% VAT."],
        citations: [
          {
            node_uri: "vn/luat/2024/48-qh15",
            doc_number: "48/2024/QH15",
            article_label: "Luật Thuế GTGT 48/2024/QH15",
            summary: "Law on Value Added Tax 48/2024/QH15",
            reader_path: "/van-ban/vn/luat/2024/48-qh15",
          },
        ],
        requires_accountant_verification: true,
        disclaimer: "Not tax advice.",
      };
    case "check_pit_bhxh_2026":
      return {
        status: "calculated",
        as_of_date:
          typeof args["as_of_date"] === "string" ? args["as_of_date"] : "2026-07-15",
        regime_badge: "2026 H2 · Base 2.53M & PIT 109/2025",
        headline: "Mock PIT & BHXH 2026 payroll result",
        summary:
          "Deterministic offline mock result for Vietnam PIT (Law 109/2025/QH15 & Decree 253/2026/NĐ-CP) and compulsory BHXH/BHYT/BHTN.",
        matched_rule_codes: ["PIT2026-5BRACKET", "BHXH2026-H2-BASE-2530K"],
        reasons: ["Mock PIT & BHXH 2026 reason."],
        warnings: [],
        compliance_checklist: [
          "Verify monthly BHXH/BHYT/BHTN filing deadline under Law 41/2024/QH15.",
        ],
        citations: [
          {
            node_uri: "vn/luat/2025/109-qh15",
            doc_number: "109/2025/QH15",
            article_label: "Luật Thuế TNCN 109/2025/QH15",
            summary: "Law on Personal Income Tax 109/2025/QH15",
            reader_path: "/van-ban/vn/luat/2025/109-qh15",
          },
          {
            node_uri: "vn/nd/2026/253-nd-cp",
            doc_number: "253/2026/NĐ-CP",
            article_label: "Điều 50(2) Nghị định 253/2026/NĐ-CP",
            summary: "Decree 253/2026/NĐ-CP Art. 50(2) short-term 5M VND threshold",
            reader_path: "/van-ban/vn/nd/2026/253-nd-cp",
          },
        ],
        requires_accountant_verification: true,
        disclaimer: "Not tax advice.",
      };
  }
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
    });
    req.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", reject);
  });
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  sessionId: string
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Mcp-Session-Id": sessionId,
    "Content-Length": Buffer.byteLength(payload, "utf8"),
  });
  res.end(payload);
}

/**
 * Starts an ephemeral loopback Streamable HTTP MCP 2025-03-26 server on
 * `127.0.0.1:0` for offline `mcp-test --mock` execution and unit tests.
 */
export async function startMockMcpServer(): Promise<MockMcpServerHandle> {
  const sessionId = "dos-law-mock-session";
  const canonicalSet = new Set<string>(CANONICAL_MCP_TOOL_NAMES);

  const server: Server = createServer(async (req, res) => {
    if (req.method !== "POST") {
      sendJson(
        res,
        405,
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Method Not Allowed; use POST." },
        },
        sessionId
      );
      return;
    }

    let rawBody: string;
    try {
      rawBody = await readRequestBody(req);
    } catch {
      sendJson(
        res,
        400,
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Failed to read request body." },
        },
        sessionId
      );
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      sendJson(
        res,
        400,
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error: invalid JSON." },
        },
        sessionId
      );
      return;
    }

    if (!isPlainObject(parsed) || typeof parsed["method"] !== "string") {
      sendJson(
        res,
        400,
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Invalid JSON-RPC 2.0 request." },
        },
        sessionId
      );
      return;
    }

    const method = parsed["method"];
    const hasId = Object.prototype.hasOwnProperty.call(parsed, "id");
    const id = hasId ? (parsed["id"] as string | number | null) : undefined;

    // Notifications (no JSON-RPC id) return HTTP 202 Accepted with empty body.
    if (!hasId || id === undefined) {
      res.writeHead(202, { "Mcp-Session-Id": sessionId });
      res.end();
      return;
    }

    if (method === "initialize") {
      sendJson(
        res,
        200,
        {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: {
              name: "dos-law-mcp-mock",
              version: "0.56.0",
            },
          },
        },
        sessionId
      );
      return;
    }

    if (method === "ping") {
      sendJson(res, 200, { jsonrpc: "2.0", id, result: {} }, sessionId);
      return;
    }

    if (method === "tools/list") {
      const tools = ALL_CANONICAL_TOOL_DEFINITIONS.map((def) => ({
        name: def.name,
        description: def.description,
        inputSchema: def.inputSchema,
      }));
      sendJson(res, 200, { jsonrpc: "2.0", id, result: { tools } }, sessionId);
      return;
    }

    if (method === "tools/call") {
      const params = isPlainObject(parsed["params"]) ? parsed["params"] : {};
      const toolName = typeof params["name"] === "string" ? params["name"] : "";
      const toolArgs = isPlainObject(params["arguments"])
        ? params["arguments"]
        : {};

      if (!canonicalSet.has(toolName)) {
        sendJson(
          res,
          200,
          {
            jsonrpc: "2.0",
            id,
            error: {
              code: -32602,
              message: `Unknown MCP tool: ${toolName || "(empty)"}`,
            },
          },
          sessionId
        );
        return;
      }

      const fixture = buildMockToolFixture(toolName as LawToolName, toolArgs);
      sendJson(
        res,
        200,
        {
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify(fixture),
              },
            ],
            isError: false,
          },
        },
        sessionId
      );
      return;
    }

    sendJson(
      res,
      200,
      {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      },
      sessionId
    );
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo | null;
  if (!addr || typeof addr === "string") {
    server.close();
    throw new Error("Mock MCP server failed to bind an ephemeral loopback port.");
  }

  return {
    endpoint: `http://127.0.0.1:${addr.port}/mcp/law`,
    close: () =>
      new Promise<void>((resolve) => {
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections();
        }
        server.close(() => resolve());
      }),
  };
}

function summarizeToolResult(
  result: McpToolCallResult,
  redact: (text: string) => string
): { ok: boolean; detail: string; error?: string } {
  const content = Array.isArray(result?.content) ? result.content : [];
  const textParts = content
    .map((item) =>
      item && typeof item === "object" && typeof item.text === "string"
        ? item.text
        : ""
    )
    .filter((t) => t.length > 0);
  const firstText = textParts[0] ?? "";

  if (result?.isError === true) {
    const errText = firstText
      ? redact(firstText).slice(0, 200)
      : "MCP tool returned isError=true.";
    return {
      ok: false,
      detail: `Returned isError=true (${content.length} content item(s))`,
      error: errText,
    };
  }

  if (firstText) {
    try {
      const parsed = JSON.parse(firstText) as unknown;
      if (isPlainObject(parsed)) {
        const keys = Object.keys(parsed).slice(0, 5).join(", ");
        return {
          ok: true,
          detail: redact(
            `Returned ${content.length} content item(s); keys=[${keys}]`
          ),
        };
      }
    } catch {
      // Plain text content
    }
    return {
      ok: true,
      detail: redact(
        `Returned ${content.length} content item(s) (${firstText.length} chars)`
      ),
    };
  }

  return {
    ok: true,
    detail: `Returned ${content.length} content item(s)`,
  };
}

/**
 * Executes the end-to-end MCP tool test sequence (`initialize`, `tools/list`,
 * and one or more `tools/call` steps) and returns a deterministic report.
 */
export async function runMcpTest(
  options: McpTestOptions
): Promise<McpTestReport> {
  const totalStart = performance.now();
  const mode: McpTestMode = options.mock ? "mock" : "live";
  const timeoutMs = options.timeoutMs ?? DEFAULT_MCP_TEST_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("timeoutMs must be a positive finite number.");
  }

  const maxRetries = options.maxRetries ?? 0;
  const redact = createRedactor([options.apiKey]);

  let mockHandle: MockMcpServerHandle | undefined;
  let endpoint = options.endpoint ?? DEFAULT_MCP_TEST_ENDPOINT;

  try {
    if (options.mock) {
      mockHandle = await startMockMcpServer();
      endpoint = mockHandle.endpoint;
    } else if (!isAllowedEndpointUrl(endpoint)) {
      throw new Error(
        "Endpoint must use https:// or local loopback http://127.0.0.1 / http://localhost."
      );
    }

    const effectiveApiKey = options.mock
      ? "mock-offline-token"
      : options.apiKey;
    if (!effectiveApiKey) {
      const envName = options.apiKeyEnv ?? DEFAULT_MCP_TEST_API_KEY_ENV;
      throw new Error(`Environment variable ${envName} is not set.`);
    }

    const client = new DosLawMcpClient({
      apiKey: effectiveApiKey,
      endpoint,
      timeoutMs,
      maxRetries,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });

    const steps: McpTestStepResult[] = [];
    let protocolVersion: string | null = null;
    let toolCount = 0;
    let missingTools: string[] = [...CANONICAL_MCP_TOOL_NAMES];

    // Step 1: initialize handshake
    const initStart = performance.now();
    try {
      const initResult = await client.initialize();
      const rawProtocol = initResult["protocolVersion"];
      protocolVersion =
        typeof rawProtocol === "string" ? redact(rawProtocol) : null;
      const serverInfo = isPlainObject(initResult["serverInfo"])
        ? initResult["serverInfo"]
        : undefined;
      const serverName =
        typeof serverInfo?.["name"] === "string" ? serverInfo["name"] : "";
      const serverVersion =
        typeof serverInfo?.["version"] === "string"
          ? serverInfo["version"]
          : "";
      const serverLabel = [serverName, serverVersion].filter(Boolean).join(" ");
      steps.push({
        name: "initialize",
        ok: true,
        duration_ms: elapsedMs(initStart),
        detail: redact(
          `protocolVersion=${protocolVersion ?? "unknown"}${
            serverLabel ? `, serverInfo=${serverLabel}` : ""
          }`
        ),
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      steps.push({
        name: "initialize",
        ok: false,
        duration_ms: elapsedMs(initStart),
        detail: "MCP initialize handshake failed",
        error: redact(rawMsg),
      });
      return {
        ok: false,
        mode,
        endpoint: sanitizeEndpointForDisplay(endpoint, redact),
        protocol_version: protocolVersion,
        tool_count: toolCount,
        expected_tool_count: EXPECTED_MCP_TOOL_COUNT,
        missing_tools: missingTools,
        steps,
        total_duration_ms: elapsedMs(totalStart),
      };
    }

    // Step 2: tools/list & 14-tool manifest parity check
    const listStart = performance.now();
    try {
      const listed = await client.listTools();
      const rawTools = Array.isArray(listed?.tools) ? listed.tools : [];
      const foundNames = rawTools
        .map((t) => (isPlainObject(t) && typeof t["name"] === "string" ? t["name"] : ""))
        .filter((name) => name.length > 0);
      toolCount = foundNames.length;
      const foundSet = new Set(foundNames);
      const canonicalSet = new Set<string>(CANONICAL_MCP_TOOL_NAMES);
      missingTools = CANONICAL_MCP_TOOL_NAMES.filter(
        (name) => !foundSet.has(name)
      );
      const extraTools = foundNames.filter((name) => !canonicalSet.has(name));
      const listOk = missingTools.length === 0;
      const parts = [
        `Found ${toolCount}/${EXPECTED_MCP_TOOL_COUNT} canonical tools`,
      ];
      if (missingTools.length > 0) {
        parts.push(`missing=[${missingTools.join(", ")}]`);
      }
      if (extraTools.length > 0) {
        parts.push(`extra=[${extraTools.join(", ")}]`);
      }
      steps.push({
        name: "tools/list",
        ok: listOk,
        duration_ms: elapsedMs(listStart),
        detail: redact(parts.join("; ")),
        ...(listOk
          ? {}
          : {
              error: redact(
                `Missing canonical tools: ${missingTools.join(", ")}`
              ),
            }),
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      steps.push({
        name: "tools/list",
        ok: false,
        duration_ms: elapsedMs(listStart),
        detail: "MCP tools/list failed",
        error: redact(rawMsg),
      });
      return {
        ok: false,
        mode,
        endpoint: sanitizeEndpointForDisplay(endpoint, redact),
        protocol_version: protocolVersion,
        tool_count: toolCount,
        expected_tool_count: EXPECTED_MCP_TOOL_COUNT,
        missing_tools: missingTools,
        steps,
        total_duration_ms: elapsedMs(totalStart),
      };
    }

    // Step 3: Tool execution
    const toolPlan: Array<{ name: string; args: Record<string, unknown> }> =
      options.tool !== undefined
        ? [{ name: options.tool, args: options.args ?? {} }]
        : options.all
          ? SAFE_SMOKE_MCP_TOOLS.map((entry) => ({
              name: entry.name,
              args: { ...entry.args },
            }))
          : [
              {
                name: DEFAULT_MCP_TEST_TOOL,
                args: { ...DEFAULT_MCP_TEST_TOOL_ARGS },
              },
            ];

    for (const target of toolPlan) {
      const callStart = performance.now();
      const stepName = `tools/call:${target.name}`;
      try {
        const result = await client.callTool(target.name, target.args);
        const summarized = summarizeToolResult(result, redact);
        steps.push({
          name: stepName,
          ok: summarized.ok,
          duration_ms: elapsedMs(callStart),
          detail: summarized.detail,
          ...(summarized.error !== undefined ? { error: summarized.error } : {}),
        });
      } catch (err) {
        const rawMsg =
          err instanceof DosLawMcpError || err instanceof Error
            ? err.message
            : String(err);
        steps.push({
          name: stepName,
          ok: false,
          duration_ms: elapsedMs(callStart),
          detail: `MCP tool call failed for ${target.name}`,
          error: redact(rawMsg),
        });
      }
    }

    const ok =
      missingTools.length === 0 &&
      steps.length > 0 &&
      steps.every((step) => step.ok);

    return {
      ok,
      mode,
      endpoint: sanitizeEndpointForDisplay(endpoint, redact),
      protocol_version: protocolVersion,
      tool_count: toolCount,
      expected_tool_count: EXPECTED_MCP_TOOL_COUNT,
      missing_tools: missingTools,
      steps,
      total_duration_ms: elapsedMs(totalStart),
    };
  } finally {
    if (mockHandle) {
      await mockHandle.close();
    }
  }
}

export function formatMcpTestReport(report: McpTestReport): string {
  const lines: string[] = [
    `MCP Test (${report.mode}) — ${report.endpoint}`,
    `Protocol: ${report.protocol_version ?? "unknown"} | Tools: ${report.tool_count}/${report.expected_tool_count}`,
  ];
  for (const step of report.steps) {
    const tag = step.ok ? "PASS" : "FAIL";
    const suffix = step.error ? ` | error: ${step.error}` : "";
    lines.push(
      `  [${tag}] ${step.name} (${step.duration_ms}ms) — ${step.detail}${suffix}`
    );
  }
  lines.push(
    `Result: ${report.ok ? "PASS" : "FAIL"} (${report.total_duration_ms}ms)`
  );
  return lines.join("\n");
}

function parsePositiveInt(raw: string): number | null {
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function runMcpTestCommand(
  parsedArgs: ParsedCliArgs,
  io: CliIo
): Promise<number> {
  const { positional, flags, missingValueFlags } = parsedArgs;
  const candidateApiKeyEnv =
    flags["api-key-env"] ?? DEFAULT_MCP_TEST_API_KEY_ENV;
  const redact = createRedactor([
    io.env[candidateApiKeyEnv],
    io.env[DEFAULT_MCP_TEST_API_KEY_ENV],
  ]);
  const emitStderr = (message: string): void => {
    io.stderr(redact(message));
  };

  for (const key of Object.keys(flags)) {
    if (!MCP_TEST_ALLOWED_FLAGS.has(key)) {
      emitStderr(`Error: unknown option --${key} for mcp-test.`);
      return 1;
    }
  }

  if (positional.length > 0) {
    emitStderr(`Error: unexpected argument "${positional[0]}" for mcp-test.`);
    return 1;
  }

  for (const missing of missingValueFlags) {
    emitStderr(`Error: --${missing} requires a value.`);
    return 1;
  }

  for (const boolKey of MCP_TEST_BOOLEAN_FLAGS) {
    const raw = flags[boolKey];
    if (raw !== undefined && raw !== "true" && raw !== "false") {
      emitStderr(`Error: --${boolKey} does not accept a value ("${raw}").`);
      return 1;
    }
  }

  const all = flags["all"] === "true";
  const mock = flags["mock"] === "true";
  const json = flags["json"] === "true";

  const apiKeyEnv = flags["api-key-env"] ?? DEFAULT_MCP_TEST_API_KEY_ENV;
  if (apiKeyEnv.trim().length === 0) {
    emitStderr(
      "Error: --api-key-env requires a non-empty environment variable name."
    );
    return 1;
  }

  const endpoint = flags["endpoint"] ?? DEFAULT_MCP_TEST_ENDPOINT;
  if (!mock && !isAllowedEndpointUrl(endpoint)) {
    emitStderr(
      "Error: --endpoint must use https:// or local loopback http://127.0.0.1 / http://localhost."
    );
    return 1;
  }

  let timeoutMs = DEFAULT_MCP_TEST_TIMEOUT_MS;
  if (flags["timeout-ms"] !== undefined) {
    const parsedTimeout = parsePositiveInt(flags["timeout-ms"]);
    if (parsedTimeout === null) {
      emitStderr("Error: --timeout-ms must be a positive integer.");
      return 1;
    }
    timeoutMs = parsedTimeout;
  }

  const tool = flags["tool"];
  if (tool !== undefined && tool.trim().length === 0) {
    emitStderr("Error: --tool requires a non-empty tool name.");
    return 1;
  }

  let parsedToolArgs: Record<string, unknown> | undefined;
  if (flags["args"] !== undefined) {
    const rawArgs = flags["args"];
    let decoded: unknown;
    try {
      decoded = JSON.parse(rawArgs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      emitStderr(`Error: --args must be valid JSON object: ${msg}`);
      return 1;
    }
    if (!isPlainObject(decoded)) {
      emitStderr(
        "Error: --args must be a JSON object (e.g. '{\"query\":\"...\"}')."
      );
      return 1;
    }
    parsedToolArgs = decoded;
  }

  const apiKey = io.env[apiKeyEnv];

  if (!mock && (!apiKey || apiKey.trim().length === 0)) {
    emitStderr(`Error: environment variable ${apiKeyEnv} is not set.`);
    return 1;
  }

  try {
    const report = await runMcpTest({
      ...(mock ? { mock: true } : { endpoint }),
      apiKey,
      apiKeyEnv,
      ...(tool !== undefined ? { tool: tool.trim() } : {}),
      ...(parsedToolArgs !== undefined ? { args: parsedToolArgs } : {}),
      all,
      timeoutMs,
      ...(io.fetch ? { fetch: io.fetch } : {}),
    });

    if (json) {
      io.stdout(redact(JSON.stringify(report, null, 2)));
    } else {
      io.stdout(redact(formatMcpTestReport(report)));
    }
    return report.ok ? 0 : 1;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emitStderr(`MCP test failed: ${msg}`);
    return 1;
  }
}
