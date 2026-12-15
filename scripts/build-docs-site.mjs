#!/usr/bin/env node
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

export const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const DEFAULT_SITE_SRC_DIR = join(REPO_ROOT, "site");
export const DEFAULT_DIST_DIR = join(REPO_ROOT, "site", "dist");

export const CANONICAL_VIETNAM_PROVINCE_CODES = [
  "ha-noi",
  "ho-chi-minh",
  "hai-phong",
  "da-nang",
  "can-tho",
  "thua-thien-hue",
  "an-giang",
  "ba-ria-vung-tau",
  "bac-giang",
  "bac-kan",
  "bac-lieu",
  "bac-ninh",
  "ben-tre",
  "binh-dinh",
  "binh-duong",
  "binh-phuoc",
  "binh-thuan",
  "ca-mau",
  "cao-bang",
  "dak-lak",
  "dak-nong",
  "dien-bien",
  "dong-nai",
  "dong-thap",
  "gia-lai",
  "ha-giang",
  "ha-nam",
  "ha-tinh",
  "hai-duong",
  "hau-giang",
  "hoa-binh",
  "hung-yen",
  "khanh-hoa",
  "kien-giang",
  "kon-tum",
  "lai-chau",
  "lam-dong",
  "lang-son",
  "lao-cai",
  "long-an",
  "nam-dinh",
  "nghe-an",
  "ninh-binh",
  "ninh-thuan",
  "phu-tho",
  "phu-yen",
  "quang-binh",
  "quang-nam",
  "quang-ngai",
  "quang-ninh",
  "quang-tri",
  "soc-trang",
  "son-la",
  "tay-ninh",
  "thai-binh",
  "thai-nguyen",
  "thanh-hoa",
  "tien-giang",
  "tra-vinh",
  "tuyen-quang",
  "vinh-long",
  "vinh-phuc",
  "yen-bai",
  "ha-tay",
];

const SECRET_KEY_RE = /dos_sk_[A-Za-z0-9]{20,}/;

const FREE_MCP_TOOLS = new Set([
  "search_laws",
  "get_article",
  "get_law_as_of",
  "check_effectiveness",
  "compare_versions",
  "get_related_laws",
  "get_recent_changes",
  "get_wiki_topic",
  "verify_citation",
]);

const CONFIG_ORDER = [
  "claude-desktop",
  "claude-code",
  "gemini-cli",
  "codex-cli",
  "vscode",
  "cursor",
  "antigravity",
  "dosclaw",
];

const CLIENT_METADATA = {
  "claude-desktop": {
    label: "Claude Desktop",
    targetPath: "claude_desktop_config.json",
    authNoteEn: "Reads DOS_API_KEY from environment (${DOS_API_KEY}).",
    authNoteVi: "Đọc DOS_API_KEY từ biến môi trường (${DOS_API_KEY}).",
  },
  "claude-code": {
    label: "Claude Code",
    targetPath: ".mcp.json",
    authNoteEn: "Or run: claude mcp add --transport http dos-law https://api.dos.ai/mcp/law",
    authNoteVi: "Hoặc chạy: claude mcp add --transport http dos-law https://api.dos.ai/mcp/law",
  },
  "gemini-cli": {
    label: "Gemini CLI",
    targetPath: "~/.gemini/settings.json",
    authNoteEn: "Uses httpUrl for Streamable HTTP MCP 2025-03-26.",
    authNoteVi: "Dùng trường httpUrl cho Streamable HTTP MCP 2025-03-26.",
  },
  "codex-cli": {
    label: "OpenAI Codex CLI",
    targetPath: "~/.codex/config.toml",
    authNoteEn: "TOML config using bearer_token_env_var = \"DOS_API_KEY\".",
    authNoteVi: "Cấu hình TOML dùng bearer_token_env_var = \"DOS_API_KEY\".",
  },
  vscode: {
    label: "VS Code Copilot",
    targetPath: ".vscode/mcp.json",
    authNoteEn: "Interactive password prompt (${input:dos_api_key}) — never stored in Git.",
    authNoteVi: "Hộp thoại nhập bí mật (${input:dos_api_key}) — không lưu khóa vào Git.",
  },
  cursor: {
    label: "Cursor",
    targetPath: ".cursor/mcp.json",
    authNoteEn: "Workspace or global (~/.cursor/mcp.json) using ${env:DOS_API_KEY}.",
    authNoteVi: "Cấu hình dự án hoặc toàn cục (~/.cursor/mcp.json) dùng ${env:DOS_API_KEY}.",
  },
  antigravity: {
    label: "Antigravity",
    targetPath: "mcp_config.json",
    authNoteEn: "Uses serverUrl + streamable-http transport.",
    authNoteVi: "Dùng serverUrl cùng giao thức streamable-http.",
  },
  dosclaw: {
    label: "OpenClaw / DOSClaw",
    targetPath: "openclaw.json",
    authNoteEn: "Nested mcp.servers block with MCP protocolVersion 2025-03-26.",
    authNoteVi: "Cấu trúc mcp.servers với protocolVersion 2025-03-26.",
  },
};

const TOOL_I18N = {
  search_laws: {
    viTitle: "Tìm kiếm pháp luật Việt Nam đa tầng (Hybrid Search)",
    enTitle: "Hybrid Vietnamese Legal Search",
    viDescription:
      "Tìm kiếm kết hợp (chính xác + FTS + vector + đồ thị tri thức) có lọc theo thời điểm hiệu lực (as_of_date), loại văn bản (doc_type), trạng thái (status), cơ quan (issuer), năm (year), trường tìm kiếm (search_in), phạm vi ban hành (scope/province) và chất lượng dữ liệu.",
    tsMethod: "searchLaws",
    pyMethod: "search_laws",
    sampleArgs: {
      query: "hóa đơn điện tử khởi tạo từ máy tính tiền",
      domains: ["tax", "e-invoices"],
      as_of_date: "2026-01-01",
      min_tier: "silver",
      limit: 5,
    },
    cliSnippet:
      'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check --query "hóa đơn điện tử"',
  },
  get_article: {
    viTitle: "Tra cứu chính xác Điều / Khoản theo Canonical URI",
    enTitle: "Fetch Exact Article / Clause by Canonical URI",
    viDescription:
      "Lấy nguyên văn điều khoản theo Canonical ELI/AKN URI kèm cây phân cấp (breadcrumbs) và các sửa đổi đang có hiệu lực.",
    tsMethod: "getArticle",
    pyMethod: "get_article",
    sampleArgs: {
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      as_of_date: "2025-12-31",
    },
    cliSnippet:
      'npx --package @dos.ai/law dos-law-check uri-check "vn/nd/2020/123-nd-cp/art-10/cl-2"',
  },
  get_law_as_of: {
    viTitle: "Tái dựng văn bản hợp nhất tại một thời điểm (Point-in-Time)",
    enTitle: "Reconstruct Point-in-Time Consolidated Document",
    viDescription:
      "Tái dựng góc nhìn văn bản hợp nhất tại ngày as_of_date, gắn nhãn rõ ràng là bản tổng hợp (synthesized) hay văn bản hợp nhất chính thức (official_consolidated).",
    tsMethod: "getLawAsOf",
    pyMethod: "get_law_as_of",
    sampleArgs: {
      doc_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2025-12-31",
    },
    cliSnippet:
      'npx --package @dos.ai/law dos-law-check uri-check "vn/nd/2020/123-nd-cp"',
  },
  check_effectiveness: {
    viTitle: "Kiểm tra hiệu lực tất định theo thời điểm",
    enTitle: "Deterministic Point-in-Time Effectiveness Check",
    viDescription:
      "Xác định trạng thái hiệu lực (effective, amended, expired, not_yet_effective), khoảng hiệu lực valid_range và các cạnh sửa đổi/bãi bỏ.",
    tsMethod: "checkEffectiveness",
    pyMethod: "check_effectiveness",
    sampleArgs: {
      doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      as_of_date: "2025-12-31",
    },
    cliSnippet:
      'npx --package @dos.ai/law dos-law-check uri-check "vn/nd/2020/123-nd-cp/art-10/cl-2"',
  },
  compare_versions: {
    viTitle: "So sánh diff từng điều khoản giữa hai mốc ngày",
    enTitle: "Clause-Level Version Diff Between Two Dates",
    viDescription:
      "Trả về diff có cấu trúc (equal, insert, delete, replace) cùng version_a_id / version_b_id bất biến giữa date_a và date_b.",
    tsMethod: "compareVersions",
    pyMethod: "compare_versions",
    sampleArgs: {
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      date_a: "2022-07-01",
      date_b: "2026-01-01",
    },
    cliSnippet:
      'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-check',
  },
  get_related_laws: {
    viTitle: "Duyệt đồ thị văn bản liên quan theo thời gian",
    enTitle: "Traverse Temporal Legal Knowledge Graph",
    viDescription:
      "Truy vấn đệ quy các quan hệ pháp lý (amends, guides, implements, repeals, exception_to, suspends...) tối đa độ sâu 3 bước.",
    tsMethod: "getRelatedLaws",
    pyMethod: "get_related_laws",
    sampleArgs: {
      doc_uri: "vn/nd/2020/123-nd-cp",
      relation_types: ["amends", "guides", "implements"],
      depth: 2,
    },
    cliSnippet:
      'npx --package @dos.ai/law dos-law-check uri-check "vn/nd/2020/123-nd-cp"',
  },
  get_recent_changes: {
    viTitle: "Danh sách văn bản mới ban hành, sửa đổi hoặc sắp có hiệu lực",
    enTitle: "Recent & Upcoming Legal Changes Feed",
    viDescription:
      "Liệt kê các quy định mới công bố, sửa đổi, bãi bỏ hoặc sắp có hiệu lực kể từ since_date; gắn cờ preliminary nếu chưa qua duyệt thủ công.",
    tsMethod: "getRecentChanges",
    pyMethod: "get_recent_changes",
    sampleArgs: {
      since_date: "2026-01-01",
      domains: ["tax", "e-invoices"],
      impact_level: "high",
    },
    cliSnippet:
      'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-check',
  },
  get_wiki_topic: {
    viTitle: "Tra cứu Legal Wiki tổng hợp có trích dẫn version_id",
    enTitle: "Fetch Grounded Legal Wiki Synthesis",
    viDescription:
      "Lấy bài tổng hợp chuyên đề pháp lý dẫn chiếu tới source_version_ids bất biến, kèm trạng thái kiểm chứng (verified, auto_generated, stale).",
    tsMethod: "getWikiTopic",
    pyMethod: "get_wiki_topic",
    sampleArgs: {
      slug_or_query: "hoa-don-dien-tu-may-tinh-tien",
      include_stale: false,
    },
    cliSnippet:
      'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  verify_citation: {
    viTitle: "Kiểm chứng trích dẫn chống bịa đặt (Anti-Hallucination)",
    enTitle: "Anti-Hallucination Citation Verifier",
    viDescription:
      "Xác minh số hiệu văn bản/điều khoản có tồn tại thật, có hiệu lực tại ngày kiểm tra và có hậu thuẫn cho nhận định pháp lý hay không.",
    tsMethod: "verifyCitation",
    pyMethod: "verify_citation",
    sampleArgs: {
      claim_text: "Hộ kinh doanh nộp thuế theo phương pháp kê khai sử dụng hóa đơn điện tử có mã của cơ quan thuế.",
      cited_doc_number: "123/2020/NĐ-CP",
      cited_article: "Điều 10",
      as_of_date: "2026-01-01",
    },
    cliSnippet:
      'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-check',
  },
  check_obligations: {
    viTitle: "Kiểm tra nghĩa vụ tuân thủ theo hồ sơ doanh nghiệp",
    enTitle: "Check Human-Approved Statutory Compliance Obligations",
    viDescription:
      "Truy vấn bộ Quy tắc Tuân thủ đã được chuyên gia phê duyệt (human_approved) theo loại hình đơn vị, doanh thu, lao động và kỳ báo cáo YYYY-MM.",
    tsMethod: "checkObligations",
    pyMethod: "check_obligations",
    sampleArgs: {
      entity_profile: {
        entity_type: "sme",
        annual_revenue_vnd: 15000000000,
        tax_method: "deduction",
      },
      period_ym: "2026-07",
    },
    cliSnippet:
      'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-check',
  },
  subscribe_changes: {
    viTitle: "Đăng ký Webhook Legal Watch theo dõi biến động pháp lý",
    enTitle: "Subscribe to Legal Watch HMAC-SHA256 Webhooks",
    viDescription:
      "Đăng ký nhận webhook HTTPS ký HMAC-SHA256 khi có sửa đổi theo lĩnh vực/văn bản. tenant_org_id luôn được gắn phía server và chặn SSRF.",
    tsMethod: "subscribeChanges",
    pyMethod: "subscribe_changes",
    sampleArgs: {
      domains: ["tax", "e-invoices"],
      doc_uris: ["vn/nd/2020/123-nd-cp"],
      webhook_url: "https://api.example.vn/webhooks/dos-law",
    },
    cliSnippet:
      'DOS_LEGAL_WEBHOOK_SECRET="whsec_example_secret_at_least_16" npx --package @dos.ai/law dos-law-check webhook-send --url http://127.0.0.1:8787',
  },
};

const REST_OPERATION_META = {
  searchLaws: {
    tier: "free",
    viSummary: "Tìm kiếm pháp luật Việt Nam đa tầng theo thời điểm hiệu lực, bộ lọc nâng cao (doc_type, status, issuer, year, search_in) và phạm vi/tỉnh thành",
    tsMethod: "searchLaws",
    pyMethod: "search_laws",
    sampleBody: TOOL_I18N.search_laws.sampleArgs,
    cliSnippet: TOOL_I18N.search_laws.cliSnippet,
  },
  getArticle: {
    tier: "free",
    viSummary: "Lấy chính xác điều/khoản theo Canonical URI kèm breadcrumbs",
    tsMethod: "getArticle",
    pyMethod: "get_article",
    sampleQuery: { node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2", as_of_date: "2025-12-31" },
    cliSnippet: TOOL_I18N.get_article.cliSnippet,
  },
  getLawAsOf: {
    tier: "free",
    viSummary: "Tái dựng văn bản hợp nhất tại một thời điểm as_of_date",
    tsMethod: "getLawAsOf",
    pyMethod: "get_law_as_of",
    sampleQuery: { doc_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2025-12-31" },
    cliSnippet: TOOL_I18N.get_law_as_of.cliSnippet,
  },
  checkEffectiveness: {
    tier: "free",
    viSummary: "Kiểm tra hiệu lực tất định theo thời điểm cho văn bản hoặc điều khoản",
    tsMethod: "checkEffectiveness",
    pyMethod: "check_effectiveness",
    sampleBody: TOOL_I18N.check_effectiveness.sampleArgs,
    cliSnippet: TOOL_I18N.check_effectiveness.cliSnippet,
  },
  compareVersions: {
    tier: "free",
    viSummary: "So sánh diff cấp điều khoản giữa hai ngày hiệu lực",
    tsMethod: "compareVersions",
    pyMethod: "compare_versions",
    sampleBody: TOOL_I18N.compare_versions.sampleArgs,
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  getRelatedLaws: {
    tier: "free",
    viSummary: "Duyệt đồ thị văn bản sửa đổi, hướng dẫn, thi hành, bãi bỏ",
    tsMethod: "getRelatedLaws",
    pyMethod: "get_related_laws",
    sampleBody: TOOL_I18N.get_related_laws.sampleArgs,
    cliSnippet: TOOL_I18N.get_related_laws.cliSnippet,
  },
  getRecentChanges: {
    tier: "free",
    viSummary: "Danh sách quy định mới ban hành, sửa đổi, bãi bỏ hoặc sắp có hiệu lực",
    tsMethod: "getRecentChanges",
    pyMethod: "get_recent_changes",
    sampleBody: TOOL_I18N.get_recent_changes.sampleArgs,
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  browseCatalog: {
    tier: "free",
    viSummary: "Duyệt danh mục văn bản pháp luật theo lĩnh vực, loại văn bản, phạm vi/tỉnh thành, năm và trạng thái hiệu lực",
    tsMethod: "browseCatalog",
    pyMethod: "browse_catalog",
    sampleQuery: { domain: "tax", doc_type: "luat", sort: "issued_desc", page: 1, limit: 20 },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  getWikiTopic: {
    tier: "free",
    viSummary: "Tra cứu Legal Wiki tổng hợp theo slug hoặc từ khóa",
    tsMethod: "getWikiTopic",
    pyMethod: "get_wiki_topic",
    sampleBody: TOOL_I18N.get_wiki_topic.sampleArgs,
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  getWikiTopicBySlug: {
    tier: "free",
    viSummary: "Tra cứu trực tiếp một chuyên đề Legal Wiki theo slug chính xác",
    tsMethod: "getWikiTopicBySlug",
    pyMethod: "get_wiki_topic_by_slug",
    samplePathParams: { slug: "hoa-don-dien-tu-may-tinh-tien" },
    sampleQuery: { include_stale: "false" },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  verifyCitation: {
    tier: "free",
    viSummary: "Kiểm chứng trích dẫn văn bản và hiệu lực chống bịa đặt",
    tsMethod: "verifyCitation",
    pyMethod: "verify_citation",
    sampleBody: TOOL_I18N.verify_citation.sampleArgs,
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  checkObligations: {
    tier: "paid",
    viSummary: "Tra cứu nghĩa vụ tuân thủ theo hồ sơ doanh nghiệp hoặc entity_profile_id",
    tsMethod: "checkObligations",
    pyMethod: "check_obligations",
    sampleBody: TOOL_I18N.check_obligations.sampleArgs,
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  subscribeChanges: {
    tier: "paid",
    writeRoleRequired: true,
    viSummary: "Tạo webhook Legal Watch ký HMAC-SHA256 (cấp signing_secret_once một lần)",
    tsMethod: "subscribeChanges",
    pyMethod: "subscribe_changes",
    sampleBody: TOOL_I18N.subscribe_changes.sampleArgs,
    cliSnippet: TOOL_I18N.subscribe_changes.cliSnippet,
  },
  listWatchSubscriptions: {
    tier: "paid",
    viSummary: "Liệt kê các webhook Legal Watch đang hoạt động của tổ chức",
    tsMethod: "listWatchSubscriptions",
    pyMethod: "list_watch_subscriptions",
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  deleteWatchSubscription: {
    tier: "paid",
    writeRoleRequired: true,
    viSummary: "Xóa một đăng ký webhook Legal Watch theo UUID",
    tsMethod: "deleteWatchSubscription",
    pyMethod: "delete_watch_subscription",
    samplePathParams: { id: "01950000-0000-7000-8000-000000000001" },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  submitFeedback: {
    tier: "paid",
    writeRoleRequired: true,
    viSummary: "Gửi phản hồi thực tiễn pháp lý vào hàng đợi kiểm duyệt (gói trả phí / write)",
    tsMethod: "submitFeedback",
    pyMethod: "submit_feedback",
    sampleBody: {
      category: "effectiveness_status",
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      doc_number: "123/2020/NĐ-CP",
      as_of_date: "2026-01-01",
      summary: "Cần đối chiếu hướng dẫn áp dụng hóa đơn khởi tạo từ máy tính tiền.",
      practitioner_role: "accountant",
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  listAnnotations: {
    tier: "paid",
    viSummary: "Liệt kê bookmark, ghi chú và watchlist tách biệt theo tenant",
    tsMethod: "listAnnotations",
    pyMethod: "list_annotations",
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  createAnnotation: {
    tier: "paid",
    writeRoleRequired: true,
    viSummary: "Tạo bookmark, ghi chú hoặc watchlist pháp lý tách biệt theo tenant",
    tsMethod: "createAnnotation",
    pyMethod: "create_annotation",
    sampleBody: {
      kind: "bookmark",
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      title: "Theo dõi quy định hóa đơn điện tử Điều 10 Khoản 2",
      note_body: "Kiểm tra lại trước kỳ kê khai quý tới.",
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  deleteAnnotation: {
    tier: "paid",
    writeRoleRequired: true,
    viSummary: "Xóa bookmark / ghi chú theo UUID (gói trả phí / write)",
    tsMethod: "deleteAnnotation",
    pyMethod: "delete_annotation",
    samplePathParams: { id: "01950000-0000-7000-8000-000000000009" },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
};

const ERROR_CODE_DESCRIPTIONS = {
  INVALID_URI: {
    vi: "Canonical ELI/AKN URI không đúng cú pháp chuẩn.",
    en: "Canonical ELI/AKN URI syntax is invalid.",
  },
  INVALID_DATE_RANGE: {
    vi: "Ngày hoặc khoảng ngày YYYY-MM-DD không hợp lệ.",
    en: "Provided YYYY-MM-DD date or date range is invalid.",
  },
  NOT_FOUND: {
    vi: "Không tìm thấy văn bản, điều khoản hoặc tài nguyên yêu cầu.",
    en: "Requested document, node URI, or resource was not found.",
  },
  INSUFFICIENT_EVIDENCE: {
    vi: "Chưa đủ bằng chứng pháp lý xác thực — hệ thống chủ động từ chối trả lời suy đoán.",
    en: "Insufficient grounded evidence — the engine intentionally abstains.",
  },
  EXECUTION_GATE_BLOCKED: {
    vi: "Bị chặn bởi cổng an toàn thực thi (cần xác minh dữ liệu Gold).",
    en: "Blocked by execution safety gate requiring verified Gold rules.",
  },
  UNAUTHORIZED: {
    vi: "Thiếu hoặc sai API key dos_sk_... hoặc DOS.Me SSO JWT.",
    en: "Missing or invalid dos_sk_... API key or DOS.Me SSO JWT.",
  },
  FORBIDDEN_REVIEWER_ROLE: {
    vi: "Vai trò chỉ đọc (viewer) không được phép gọi thao tác ghi của tổ chức.",
    en: "Read-only organization viewer role cannot invoke mutating endpoints.",
  },
  SSRF_BLOCKED: {
    vi: "URL webhook vi phạm chính sách bảo vệ SSRF (chỉ cho phép HTTPS công khai).",
    en: "Webhook URL rejected by SSRF egress protection (public HTTPS required).",
  },
  WEBHOOK_REPLAY_EXPIRED: {
    vi: "Dấu thời gian webhook vượt quá cửa sổ cho phép ±5 phút (300 giây).",
    en: "Webhook timestamp is outside the ±5-minute (300s) replay window.",
  },
  WEBHOOK_SIGNATURE_INVALID: {
    vi: "Chữ ký HMAC-SHA256 không khớp với <timestamp>.<raw_body>.",
    en: "HMAC-SHA256 signature does not match <timestamp>.<raw_body>.",
  },
  RATE_LIMITED: {
    vi: "Vượt giới hạn tần suất (RPM hoặc hạn mức ngày gói Free); xem header Retry-After.",
    en: "Rate limit or Free-tier daily quota exceeded; inspect Retry-After.",
  },
  AI_DISABLED: {
    vi: "Tính năng AI assistant hoặc sinh nội dung AI đang bị tắt cho tổ chức hoặc môi trường này (HTTP 503).",
    en: "AI assistant or AI generation is disabled for this tenant or environment (HTTP 503).",
  },
  INTERNAL_ERROR: {
    vi: "Lỗi nội bộ tạm thời; gửi kèm header X-Request-Id khi báo cáo sự cố.",
    en: "Transient internal error; include X-Request-Id when reporting.",
  },
};

// --- Minimal zero-dependency YAML parser tailored for canonical OpenAPI YAML ---

function stripYamlComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && line[i - 1] !== "\\") {
      inDouble = !inDouble;
    } else if (ch === "#" && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1])) {
        return line.slice(0, i);
      }
    }
  }
  return line;
}

function splitTopLevelCommas(inner) {
  const parts = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && inner[i - 1] !== "\\") {
      inDouble = !inDouble;
    } else if (!inSingle && !inDouble) {
      if (ch === "[" || ch === "{") depth++;
      else if (ch === "]" || ch === "}") depth--;
      else if (ch === "," && depth === 0) {
        parts.push(current.trim());
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current.trim().length > 0) {
    parts.push(current.trim());
  }
  return parts;
}

function parseYamlScalar(raw) {
  const value = raw.trim();
  if (value === "" || value === "null" || value === "~") return null;
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);

  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    if (value.startsWith('"')) {
      try {
        return JSON.parse(value);
      } catch {
        return value.slice(1, -1);
      }
    }
    return value.slice(1, -1).replace(/''/g, "'");
  }

  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevelCommas(inner).map((item) => parseYamlScalar(item));
  }

  if (value.startsWith("{") && value.endsWith("}")) {
    const inner = value.slice(1, -1).trim();
    if (!inner) return {};
    const out = {};
    for (const pair of splitTopLevelCommas(inner)) {
      const colonIdx = findKeyValueSeparator(pair);
      if (colonIdx !== -1) {
        const k = unquoteKey(pair.slice(0, colonIdx).trim());
        const v = parseYamlScalar(pair.slice(colonIdx + 1));
        out[k] = v;
      }
    }
    return out;
  }

  return value;
}

function unquoteKey(rawKey) {
  const trimmed = rawKey.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function findKeyValueSeparator(text) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && text[i - 1] !== "\\") {
      inDouble = !inDouble;
    } else if (!inSingle && !inDouble && ch === ":") {
      const next = text[i + 1];
      if (next === undefined || /\s/.test(next)) {
        return i;
      }
    }
  }
  return -1;
}

export function parseSimpleYaml(yamlText) {
  const rawLines = yamlText.split(/\r?\n/);
  const tokens = [];

  for (let i = 0; i < rawLines.length; i++) {
    const cleaned = stripYamlComment(rawLines[i]).replace(/\s+$/, "");
    if (cleaned.trim().length === 0) continue;
    const indent = cleaned.match(/^ */)[0].length;
    tokens.push({ indent, text: cleaned.slice(indent), lineNo: i + 1 });
  }

  let cursor = 0;

  function readBlockScalar(parentIndent, style) {
    const chunks = [];
    while (cursor < tokens.length && tokens[cursor].indent > parentIndent) {
      chunks.push(tokens[cursor].text);
      cursor++;
    }
    if (style.startsWith(">")) {
      return chunks.join(" ").replace(/\s+/g, " ").trim();
    }
    return chunks.join("\n");
  }

  function parseNode(expectedIndent) {
    if (cursor >= tokens.length) return null;
    const token = tokens[cursor];
    if (token.text.startsWith("- ") || token.text === "-") {
      return parseSequence(expectedIndent);
    }
    return parseMapping(expectedIndent);
  }

  function parseSequence(seqIndent) {
    const arr = [];
    while (cursor < tokens.length) {
      const token = tokens[cursor];
      if (token.indent < seqIndent) break;
      if (token.indent > seqIndent) {
        throw new Error(
          `YAML parse error at line ${token.lineNo}: unexpected indent in sequence`
        );
      }
      if (!(token.text === "-" || token.text.startsWith("- "))) {
        break;
      }

      const afterDash = token.text.slice(1).trim();
      cursor++;

      if (afterDash.length === 0) {
        if (cursor < tokens.length && tokens[cursor].indent > seqIndent) {
          arr.push(parseNode(tokens[cursor].indent));
        } else {
          arr.push(null);
        }
        continue;
      }

      const sepIdx = findKeyValueSeparator(afterDash);
      if (sepIdx !== -1 && !afterDash.startsWith("{") && !afterDash.startsWith("[")) {
        const obj = {};
        const itemIndent = seqIndent + 2;
        const key = unquoteKey(afterDash.slice(0, sepIdx));
        const valRaw = afterDash.slice(sepIdx + 1).trim();
        assignMappingEntry(obj, key, valRaw, seqIndent, itemIndent);

        if (cursor < tokens.length && tokens[cursor].indent >= itemIndent) {
          const restMap = parseMapping(tokens[cursor].indent);
          Object.assign(obj, restMap);
        }
        arr.push(obj);
      } else {
        arr.push(parseYamlScalar(afterDash));
      }
    }
    return arr;
  }

  function assignMappingEntry(obj, key, valRaw, keyIndent, childMinIndent) {
    if (valRaw === ">-" || valRaw === ">" || valRaw === "|-" || valRaw === "|") {
      obj[key] = readBlockScalar(keyIndent, valRaw);
    } else if (valRaw === "") {
      if (cursor < tokens.length && tokens[cursor].indent >= childMinIndent) {
        obj[key] = parseNode(tokens[cursor].indent);
      } else {
        obj[key] = null;
      }
    } else {
      obj[key] = parseYamlScalar(valRaw);
    }
  }

  function parseMapping(mapIndent) {
    const obj = {};
    while (cursor < tokens.length) {
      const token = tokens[cursor];
      if (token.indent < mapIndent) break;
      if (token.indent > mapIndent) {
        throw new Error(
          `YAML parse error at line ${token.lineNo}: unexpected indent ${token.indent} > ${mapIndent}`
        );
      }
      if (token.text === "-" || token.text.startsWith("- ")) {
        break;
      }
      const sepIdx = findKeyValueSeparator(token.text);
      if (sepIdx === -1) {
        throw new Error(
          `YAML parse error at line ${token.lineNo}: expected key: value, got "${token.text}"`
        );
      }
      const key = unquoteKey(token.text.slice(0, sepIdx));
      const valRaw = token.text.slice(sepIdx + 1).trim();
      cursor++;
      assignMappingEntry(obj, key, valRaw, mapIndent, mapIndent + 1);
    }
    return obj;
  }

  return parseNode(tokens[0]?.indent ?? 0);
}

// --- Snippet generators ---

function buildPythonDictLiteral(obj, indent = 4) {
  return JSON.stringify(obj, null, indent)
    .replace(/\btrue\b/g, "True")
    .replace(/\bfalse\b/g, "False")
    .replace(/\bnull\b/g, "None");
}

function buildPythonKwargs(args, indentSpaces = 4) {
  const pad = " ".repeat(indentSpaces);
  return Object.entries(args)
    .map(([key, val]) => `${pad}${key}=${buildPythonDictLiteral(val, indentSpaces)}`)
    .join(",\n");
}

function buildToolSnippets(toolName, meta) {
  const args = meta.sampleArgs;
  const curlPayload = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: {
      name: toolName,
      arguments: args,
    },
  };
  const curl = [
    'curl -sS -X POST "https://api.dos.ai/mcp/law" \\',
    '  -H "Authorization: Bearer ${DOS_API_KEY}" \\',
    '  -H "Content-Type: application/json" \\',
    '  -H "Accept: application/json, text/event-stream" \\',
    '  -H "MCP-Protocol-Version: 2025-03-26" \\',
    `  -d '${JSON.stringify(curlPayload, null, 2)}'`,
  ].join("\n");

  const typescript = [
    'import { DosLawMcpClient } from "@dos.ai/law";',
    "",
    "const mcp = new DosLawMcpClient({ apiKey: process.env.DOS_API_KEY! });",
    `const result = await mcp.${meta.tsMethod}(${JSON.stringify(args, null, 2)});`,
    "console.log(result);",
  ].join("\n");

  const python = [
    "import os",
    "from dos_law import DosLawMcpClient",
    "",
    'mcp = DosLawMcpClient(api_key=os.environ["DOS_API_KEY"])',
    `result = mcp.${meta.pyMethod}(`,
    buildPythonKwargs(args, 4),
    ")",
    "print(result)",
  ].join("\n");

  return {
    curl,
    typescript,
    python,
    cli: meta.cliSnippet,
  };
}

function buildRestSnippets(method, path, opId, meta) {
  const baseUrl = "https://api.dos.ai/v1/law";
  let resolvedPath = path;
  if (meta.samplePathParams) {
    for (const [k, v] of Object.entries(meta.samplePathParams)) {
      resolvedPath = resolvedPath.replace(`{${k}}`, encodeURIComponent(String(v)));
    }
  }

  let url = `${baseUrl}${resolvedPath}`;
  if (meta.sampleQuery) {
    const qs = new URLSearchParams(meta.sampleQuery).toString();
    if (qs) url += `?${qs}`;
  }

  const curlLines = [`curl -sS -X ${method} "${url}" \\`];
  curlLines.push('  -H "Authorization: Bearer ${DOS_API_KEY}" \\');
  if (meta.sampleBody) {
    curlLines.push('  -H "Content-Type: application/json" \\');
    curlLines.push(`  -d '${JSON.stringify(meta.sampleBody, null, 2)}'`);
  } else {
    curlLines[curlLines.length - 1] = curlLines[curlLines.length - 1].replace(/ \\$/, "");
  }
  const curl = curlLines.join("\n");

  let tsCall = "";
  let pyCall = "";
  if (opId === "getWikiTopicBySlug") {
    tsCall = `const topic = await client.getWikiTopicBySlug(${JSON.stringify(meta.samplePathParams.slug)}, { includeStale: false });`;
    pyCall = `topic = client.get_wiki_topic_by_slug(${JSON.stringify(meta.samplePathParams.slug)}, include_stale=False)`;
  } else if (opId === "deleteWatchSubscription" || opId === "deleteAnnotation") {
    const idVal = meta.samplePathParams.id;
    tsCall = `const result = await client.${meta.tsMethod}(${JSON.stringify(idVal)});`;
    pyCall = `result = client.${meta.pyMethod}(${JSON.stringify(idVal)})`;
  } else if (meta.sampleBody) {
    tsCall = `const result = await client.${meta.tsMethod}(${JSON.stringify(meta.sampleBody, null, 2)});`;
    pyCall = `result = client.${meta.pyMethod}(\n${buildPythonKwargs(meta.sampleBody, 4)}\n)`;
  } else if (meta.sampleQuery) {
    tsCall = `const result = await client.${meta.tsMethod}(${JSON.stringify(meta.sampleQuery, null, 2)});`;
    pyCall = `result = client.${meta.pyMethod}(\n${buildPythonKwargs(meta.sampleQuery, 4)}\n)`;
  } else {
    tsCall = `const result = await client.${meta.tsMethod}();`;
    pyCall = `result = client.${meta.pyMethod}()`;
  }

  const typescript = [
    'import { DosLawClient } from "@dos.ai/law";',
    "",
    "const client = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });",
    tsCall,
    "console.log(result);",
  ].join("\n");

  const python = [
    "import os",
    "from dos_law import DosLawClient",
    "",
    'client = DosLawClient(api_key=os.environ["DOS_API_KEY"])',
    pyCall,
    "print(result)",
  ].join("\n");

  return {
    curl,
    typescript,
    python,
    cli: meta.cliSnippet,
  };
}

// --- Schema extraction helpers ---

function resolveRef(refStr, schemas) {
  if (typeof refStr !== "string") return null;
  const prefix = "#/components/schemas/";
  if (!refStr.startsWith(prefix)) return null;
  const name = refStr.slice(prefix.length);
  return { name, schema: schemas?.[name] ?? null };
}

function formatSchemaType(prop) {
  if (!prop || typeof prop !== "object") return "any";
  if (prop.$ref) {
    const name = String(prop.$ref).split("/").pop();
    return name || "object";
  }
  if (Array.isArray(prop.type)) {
    return prop.type.join(" | ");
  }
  if (prop.type === "array") {
    const itemType = prop.items ? formatSchemaType(prop.items) : "any";
    return `${itemType}[]`;
  }
  if (prop.enum) {
    return `enum(${prop.enum.join(" | ")})`;
  }
  if (prop.const !== undefined) {
    return `const(${JSON.stringify(prop.const)})`;
  }
  return prop.format ? `${prop.type} (${prop.format})` : String(prop.type ?? "object");
}

function formatConstraints(prop) {
  const parts = [];
  if (prop.minLength !== undefined || prop.maxLength !== undefined) {
    parts.push(`len: ${prop.minLength ?? 0}..${prop.maxLength ?? "∞"}`);
  }
  if (prop.minimum !== undefined || prop.maximum !== undefined) {
    parts.push(`range: ${prop.minimum ?? "-∞"}..${prop.maximum ?? "∞"}`);
  }
  if (prop.minItems !== undefined || prop.maxItems !== undefined) {
    parts.push(`items: ${prop.minItems ?? 0}..${prop.maxItems ?? "∞"}`);
  }
  if (prop.pattern) {
    parts.push(`pattern: ${prop.pattern}`);
  }
  if (prop.default !== undefined) {
    parts.push(`default: ${JSON.stringify(prop.default)}`);
  }
  return parts.join(" · ");
}

function extractInputFields(schema, schemas = null) {
  if (!schema || typeof schema !== "object") return [];
  const resolved = schema.$ref && schemas ? resolveRef(schema.$ref, schemas)?.schema : schema;
  if (!resolved || typeof resolved !== "object") return [];
  const requiredSet = new Set(Array.isArray(resolved.required) ? resolved.required : []);
  const props = resolved.properties ?? {};
  return Object.entries(props).map(([name, prop]) => ({
    name,
    type: formatSchemaType(prop),
    required: requiredSet.has(name),
    description: prop.description ?? "",
    constraints: formatConstraints(prop),
  }));
}

function extractOutputSummary(schema) {
  if (!schema || typeof schema !== "object") return [];
  if (schema.$ref) {
    return [String(schema.$ref).split("/").pop()];
  }
  if (Array.isArray(schema.required) && schema.required.length > 0) {
    return schema.required;
  }
  if (schema.properties) {
    return Object.keys(schema.properties);
  }
  return [];
}

function extractTsSdkMeta(repoRoot) {
  return JSON.parse(readFileSync(join(repoRoot, "sdks/typescript/package.json"), "utf8"));
}

function extractPythonSdkMeta(repoRoot) {
  const raw = readFileSync(join(repoRoot, "sdks/python/pyproject.toml"), "utf8");
  const nameMatch = raw.match(/^\s*name\s*=\s*"([^"]+)"/m);
  const versionMatch = raw.match(/^\s*version\s*=\s*"([^"]+)"/m);
  const requiresMatch = raw.match(/^\s*requires-python\s*=\s*"([^"]+)"/m);
  return {
    name: nameMatch?.[1] ?? "dos-law",
    version: versionMatch?.[1] ?? "0.4.0",
    requiresPython: requiresMatch?.[1] ?? ">=3.11",
  };
}

function collectPortalData(repoRoot) {
  const mcpRaw = readFileSync(join(repoRoot, "mcp/tools.json"), "utf8");
  const mcpManifest = JSON.parse(mcpRaw);

  const openApiRaw = readFileSync(join(repoRoot, "docs/openapi-v1.yaml"), "utf8");
  const openApi = parseSimpleYaml(openApiRaw);

  const customGptRaw = readFileSync(
    join(repoRoot, "connectors/chatgpt/openapi-custom-gpt.json"),
    "utf8"
  );
  const customGpt = JSON.parse(customGptRaw);

  const tsPkg = extractTsSdkMeta(repoRoot);
  const pyPkg = extractPythonSdkMeta(repoRoot);

  // 1. MCP Tools
  const tools = (mcpManifest.tools ?? []).map((tool, index) => {
    const meta = TOOL_I18N[tool.name] ?? {
      viTitle: tool.name,
      enTitle: tool.name,
      viDescription: tool.description ?? "",
      tsMethod: tool.name,
      pyMethod: tool.name,
      sampleArgs: {},
      cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-check',
    };
    const isFree = FREE_MCP_TOOLS.has(tool.name);
    const mutating = tool.name === "subscribe_changes";
    return {
      index: index + 1,
      name: tool.name,
      tier: isFree ? "free" : "paid",
      mutating,
      viTitle: meta.viTitle,
      enTitle: meta.enTitle,
      viDescription: meta.viDescription,
      enDescription: tool.description ?? "",
      parameters: extractInputFields(tool.inputSchema),
      outputFields: extractOutputSummary(tool.outputSchema),
      inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema,
      snippets: buildToolSnippets(tool.name, meta),
    };
  });

  // 2. Local MCP Configs
  const configsDir = join(repoRoot, "mcp/configs");
  const configFiles = readdirSync(configsDir).filter(
    (name) => name.endsWith(".json") || name.endsWith(".toml")
  );
  const configByClient = new Map();
  for (const fileName of configFiles) {
    const client = fileName.replace(/\.(json|toml)$/, "");
    const rawContent = readFileSync(join(configsDir, fileName), "utf8");
    const meta = CLIENT_METADATA[client] ?? {
      label: client,
      targetPath: fileName,
      authNoteEn: "",
      authNoteVi: "",
    };
    configByClient.set(client, {
      client,
      fileName,
      format: fileName.endsWith(".toml") ? "toml" : "json",
      label: meta.label,
      targetPath: meta.targetPath,
      authNoteEn: meta.authNoteEn,
      authNoteVi: meta.authNoteVi,
      cliInitCommand: `npx --package @dos.ai/law dos-law-check init ${client} --write ${meta.targetPath}`,
      content: rawContent,
    });
  }

  const localConfigs = [
    ...CONFIG_ORDER.filter((c) => configByClient.has(c)).map((c) => configByClient.get(c)),
    ...[...configByClient.entries()]
      .filter(([c]) => !CONFIG_ORDER.includes(c))
      .map(([, v]) => v),
  ];

  // 3. REST v1 Operations parsed from docs/openapi-v1.yaml
  const schemas = openApi?.components?.schemas ?? {};
  const restRoutes = [];
  const httpMethods = ["get", "post", "put", "patch", "delete"];
  for (const [routePath, pathItem] of Object.entries(openApi?.paths ?? {})) {
    if (!pathItem || typeof pathItem !== "object") continue;
    for (const methodKey of httpMethods) {
      const op = pathItem[methodKey];
      if (!op || typeof op !== "object") continue;
      const method = methodKey.toUpperCase();
      const opId = op.operationId ?? `${method.toLowerCase()}_${routePath}`;
      const meta = REST_OPERATION_META[opId] ?? {
        tier: "paid",
        viSummary: op.summary ?? opId,
        tsMethod: opId,
        pyMethod: opId,
        cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
      };
      const pathParams = (op.parameters ?? []).map((p) => ({
        name: p.name,
        in: p.in,
        required: Boolean(p.required),
        type: formatSchemaType(p.schema ?? {}),
        description: p.description ?? "",
        constraints: formatConstraints(p.schema ?? {}),
      }));
      const bodySchemaRef =
        op.requestBody?.content?.["application/json"]?.schema ?? null;
      const bodyFields = bodySchemaRef
        ? extractInputFields(bodySchemaRef, schemas)
        : [];
      const bodySchemaName = bodySchemaRef?.$ref
        ? String(bodySchemaRef.$ref).split("/").pop()
        : null;
      const responseCodes = Object.entries(op.responses ?? {}).map(([code, res]) => ({
        code,
        description: res?.description ?? "",
      }));

      restRoutes.push({
        id: opId,
        method,
        path: routePath,
        fullPath: `/v1/law${routePath}`,
        tier: meta.tier,
        writeRoleRequired: Boolean(meta.writeRoleRequired),
        enSummary: op.summary ?? opId,
        viSummary: meta.viSummary,
        enDescription: op.description ?? op.summary ?? "",
        parameters: pathParams,
        bodySchemaName,
        bodyFields,
        responses: responseCodes,
        snippets: buildRestSnippets(method, routePath, opId, meta),
      });
    }
  }

  // 4. Error codes from OpenAPI LawErrorCode enum
  const errorCodes = (schemas?.LawErrorCode?.enum ?? []).map((code) => ({
    code,
    vi: ERROR_CODE_DESCRIPTIONS[code]?.vi ?? code,
    en: ERROR_CODE_DESCRIPTIONS[code]?.en ?? code,
  }));

  // 5. Custom GPT summary
  const customGptOperations = Object.entries(customGpt.paths ?? {}).flatMap(
    ([path, item]) =>
      Object.entries(item).map(([method, op]) => ({
        method: method.toUpperCase(),
        path,
        operationId: op.operationId,
        summary: op.summary,
      }))
  );

  return {
    meta: {
      repo: "DOS/Luat",
      license: tsPkg.license ?? "Apache-2.0",
      mcpProtocolVersion: mcpManifest.protocolVersion,
      mcpTransport: mcpManifest.transport,
      mcpEndpoint: mcpManifest.endpoint,
      openApiVersion: openApi.openapi,
      apiVersion: openApi.info?.version ?? "1.0.0",
      restBaseUrl: openApi.servers?.[0]?.url ?? "https://api.dos.ai/v1/law",
      luatAppUrl: "https://luat.app",
      betaLuatAppUrl: "https://beta.luat.app",
      apiPortalUrl: "https://luat.app/api-mcp",
      githubUrl: "https://github.com/DOS/Luat",
      tsSdk: {
        name: tsPkg.name,
        version: tsPkg.version,
        bin: Object.keys(tsPkg.bin ?? {})[0] ?? "dos-law-check",
      },
      pySdk: {
        name: pyPkg.name,
        version: pyPkg.version,
        requiresPython: pyPkg.requiresPython,
      },
      counts: {
        mcpToolsTotal: tools.length,
        mcpToolsFree: tools.filter((t) => t.tier === "free").length,
        mcpToolsPaid: tools.filter((t) => t.tier === "paid").length,
        restPathsTotal: Object.keys(openApi?.paths ?? {}).length,
        restOpsTotal: restRoutes.length,
        restOpsFree: restRoutes.filter((r) => r.tier === "free").length,
        restOpsPaid: restRoutes.filter((r) => r.tier === "paid").length,
        localConfigsTotal: localConfigs.length,
        customGptOpsTotal: customGptOperations.length,
        errorCodesTotal: errorCodes.length,
      },
    },
    tools,
    restRoutes,
    localConfigs,
    customGpt: {
      title: customGpt.info?.title ?? "ChatGPT Custom GPT Actions",
      description: customGpt.info?.description ?? "",
      operations: customGptOperations,
      rawJson: customGptRaw,
      instructionsText: [
        "You are a grounded Vietnamese legal research assistant powered by api.dos.ai/v1/law (Luat.app).",
        "1. Always call `searchLaws` with the relevant `as_of_date` (YYYY-MM-DD) before answering.",
        "2. Confirm legal validity with `checkEffectiveness` for every key provision cited.",
        "3. Call `verifyCitation` before citing any article or decree number in your final response.",
        "4. Always cite the exact `doc_number`, `node_uri`, `version_id`, and `official_url`.",
        "5. If `confidence` is `insufficient_evidence` or a citation is `not_found`/`expired`, abstain clearly and never fabricate legal clauses.",
      ].join("\n"),
    },
    errorCodes,
    rawSpecs: {
      openApiYaml: openApiRaw,
      customGptJson: customGptRaw,
    },
  };
}

function escapeJsonForHtmlScript(jsonString) {
  return jsonString
    .replace(/<\/script/gi, "<\\/script")
    .replace(/<!--/g, "\\u003c!--");
}

export function buildDocsSite({
  repoRoot = REPO_ROOT,
  srcDir = DEFAULT_SITE_SRC_DIR,
  outDir = DEFAULT_DIST_DIR,
} = {}) {
  const data = collectPortalData(repoRoot);
  const { rawSpecs, ...publicData } = data;
  const serializedData = JSON.stringify(publicData, null, 2);

  const htmlTemplate = readFileSync(join(srcDir, "index.html"), "utf8");
  const stylesCss = readFileSync(join(srcDir, "styles.css"), "utf8");
  const appJs = readFileSync(join(srcDir, "app.js"), "utf8");

  const dataPlaceholder = "<!-- PORTAL_DATA_JSON -->";
  if (!htmlTemplate.includes(dataPlaceholder)) {
    throw new Error(
      `Template ${relative(repoRoot, join(srcDir, "index.html"))} missing ${dataPlaceholder}`
    );
  }

  const finalHtml = htmlTemplate
    .replace(dataPlaceholder, escapeJsonForHtmlScript(serializedData))
    .replace(/\{\{TS_SDK_VERSION\}\}/g, data.meta.tsSdk.version)
    .replace(/\{\{PY_SDK_VERSION\}\}/g, data.meta.pySdk.version)
    .replace(/\{\{MCP_PROTOCOL_VERSION\}\}/g, data.meta.mcpProtocolVersion)
    .replace(/\{\{OPENAPI_VERSION\}\}/g, data.meta.openApiVersion);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "index.html"), finalHtml, "utf8");
  writeFileSync(join(outDir, "styles.css"), stylesCss, "utf8");
  writeFileSync(join(outDir, "app.js"), appJs, "utf8");
  writeFileSync(join(outDir, "data.json"), `${serializedData}\n`, "utf8");
  writeFileSync(join(outDir, "openapi-v1.yaml"), rawSpecs.openApiYaml, "utf8");
  writeFileSync(join(outDir, "openapi-custom-gpt.json"), rawSpecs.customGptJson, "utf8");
  writeFileSync(join(outDir, ".nojekyll"), "", "utf8");

  return { outDir, data: publicData };
}

export function verifyBuiltDocsSite({ repoRoot = REPO_ROOT, outDir }) {
  const errors = [];
  const assert = (cond, msg) => {
    if (!cond) errors.push(msg);
  };

  const requiredFiles = [
    "index.html",
    "styles.css",
    "app.js",
    "data.json",
    "openapi-v1.yaml",
    "openapi-custom-gpt.json",
    ".nojekyll",
  ];
  for (const file of requiredFiles) {
    const full = join(outDir, file);
    assert(existsSync(full), `Missing output file: ${file}`);
  }
  if (errors.length > 0) return errors;

  const html = readFileSync(join(outDir, "index.html"), "utf8");
  const css = readFileSync(join(outDir, "styles.css"), "utf8");
  const js = readFileSync(join(outDir, "app.js"), "utf8");
  const dataRaw = readFileSync(join(outDir, "data.json"), "utf8");
  const openApiDist = readFileSync(join(outDir, "openapi-v1.yaml"), "utf8");
  const customGptDist = readFileSync(join(outDir, "openapi-custom-gpt.json"), "utf8");

  // 1. Validate data.json & embedded script JSON
  let data;
  try {
    data = JSON.parse(dataRaw);
  } catch (err) {
    errors.push(`data.json is invalid JSON: ${err.message}`);
    return errors;
  }

  const embeddedMatch = html.match(
    /<script id="portal-data" type="application\/json">([\s\S]*?)<\/script>/
  );
  assert(Boolean(embeddedMatch), "index.html missing embedded #portal-data JSON block");
  if (embeddedMatch) {
    try {
      const embeddedParsed = JSON.parse(
        embeddedMatch[1].replace(/<\\\/script/gi, "</script")
      );
      assert(
        embeddedParsed?.tools?.length === data?.tools?.length,
        "Embedded #portal-data tool count differs from data.json"
      );
    } catch (err) {
      errors.push(`Embedded #portal-data JSON parse failed: ${err.message}`);
    }
  }

  // 2. Validate all 11 MCP tools
  const sourceTools = JSON.parse(
    readFileSync(join(repoRoot, "mcp/tools.json"), "utf8")
  ).tools;
  assert(
    Array.isArray(data.tools) && data.tools.length === 11,
    `Expected 11 MCP tools, got ${data.tools?.length}`
  );
  const builtToolNames = (data.tools ?? []).map((t) => t.name);
  const sourceToolNames = sourceTools.map((t) => t.name);
  assert(
    JSON.stringify(builtToolNames) === JSON.stringify(sourceToolNames),
    `MCP tool names mismatch: ${JSON.stringify(builtToolNames)}`
  );
  for (const tool of data.tools ?? []) {
    assert(
      tool.tier === "free" || tool.tier === "paid",
      `Tool ${tool.name} missing valid tier`
    );
    assert(
      Boolean(tool.snippets?.curl && tool.snippets?.typescript && tool.snippets?.python && tool.snippets?.cli),
      `Tool ${tool.name} missing one or more code snippets`
    );
  }

  // 3. Validate all 8 local configs match mcp/configs/* byte-for-byte
  const configDir = join(repoRoot, "mcp/configs");
  const expectedConfigFiles = readdirSync(configDir)
    .filter((f) => f.endsWith(".json") || f.endsWith(".toml"))
    .sort();
  assert(
    expectedConfigFiles.length === 8,
    `Expected 8 local config files in mcp/configs, found ${expectedConfigFiles.length}`
  );
  assert(
    Array.isArray(data.localConfigs) && data.localConfigs.length === expectedConfigFiles.length,
    `Expected ${expectedConfigFiles.length} local configs in data.json, found ${data.localConfigs?.length}`
  );
  for (const fileName of expectedConfigFiles) {
    const rawExpected = readFileSync(join(configDir, fileName), "utf8");
    const found = (data.localConfigs ?? []).find((c) => c.fileName === fileName);
    assert(Boolean(found), `Missing local config entry for ${fileName}`);
    if (found) {
      assert(
        found.content === rawExpected,
        `Local config ${fileName} content does not match mcp/configs/${fileName}`
      );
    }
  }

  // 4. Validate REST v1 routes parsed from docs/openapi-v1.yaml
  assert(
    data.meta?.counts?.restPathsTotal === 17,
    `Expected 17 REST v1 paths from docs/openapi-v1.yaml, got ${data.meta?.counts?.restPathsTotal}`
  );
  assert(
    Array.isArray(data.restRoutes) && data.restRoutes.length === 19,
    `Expected 19 REST v1 operations from docs/openapi-v1.yaml, got ${data.restRoutes?.length}`
  );
  assert(
    data.meta?.counts?.restOpsFree === 11 && data.meta?.counts?.restOpsPaid === 8,
    `Expected 11 Free / 8 Paid REST routes, got ${data.meta?.counts?.restOpsFree}/${data.meta?.counts?.restOpsPaid}`
  );
  assert(
    Array.isArray(data.errorCodes) &&
      data.errorCodes.length === 13 &&
      data.errorCodes.some((e) => e.code === "AI_DISABLED"),
    `Expected 13 LawErrorCode values including AI_DISABLED, got ${data.errorCodes?.length}`
  );
  const getLawAsOfMcp = (data.tools ?? []).find((t) => t.name === "get_law_as_of");
  const getLawAsOfLocaleParam = (getLawAsOfMcp?.parameters ?? []).find(
    (p) => p.name === "locale"
  );
  assert(
    Boolean(getLawAsOfLocaleParam) && getLawAsOfLocaleParam.required === false,
    "get_law_as_of MCP tool in data.json must expose optional locale parameter"
  );
  const getLawAsOfRest = (data.restRoutes ?? []).find((r) => r.id === "getLawAsOf");
  const getLawAsOfRestLocale = (getLawAsOfRest?.parameters ?? []).find(
    (p) => p.name === "locale"
  );
  assert(
    Boolean(getLawAsOfRestLocale) && getLawAsOfRestLocale.required === false,
    "getLawAsOf REST route in data.json must expose optional locale parameter"
  );
  const searchLawsMcp = (data.tools ?? []).find((t) => t.name === "search_laws");
  for (const fieldName of [
    "doc_type",
    "status",
    "issuer",
    "year",
    "search_in",
    "scope",
    "province",
  ]) {
    const mcpParam = (searchLawsMcp?.parameters ?? []).find((p) => p.name === fieldName);
    assert(
      Boolean(mcpParam) && mcpParam.required === false,
      `search_laws MCP tool in data.json must expose optional ${fieldName} parameter`
    );
  }
  assert(
    (searchLawsMcp?.parameters ?? []).find((p) => p.name === "search_in")?.type ===
      "enum(all | number | title | content)" &&
      (searchLawsMcp?.parameters ?? []).find((p) => p.name === "issuer")?.constraints ===
        "len: 1..120" &&
      (searchLawsMcp?.parameters ?? []).find((p) => p.name === "year")?.constraints ===
        "range: 1945..2100",
    "search_laws MCP tool in data.json has mismatched constraints/enum for advanced search filters"
  );
  const searchLawsRest = (data.restRoutes ?? []).find((r) => r.id === "searchLaws");
  for (const fieldName of [
    "doc_type",
    "status",
    "issuer",
    "year",
    "search_in",
    "scope",
    "province",
  ]) {
    const bodyField = (searchLawsRest?.bodyFields ?? []).find((f) => f.name === fieldName);
    assert(
      Boolean(bodyField) && bodyField.required === false,
      `searchLaws REST route in data.json must expose optional ${fieldName} body field`
    );
  }
  assert(
    (searchLawsRest?.bodyFields ?? []).find((f) => f.name === "doc_type")?.type ===
      "CatalogDocTypeInput" &&
      (searchLawsRest?.bodyFields ?? []).find((f) => f.name === "status")?.type ===
        "EffectivenessStatus" &&
      (searchLawsRest?.bodyFields ?? []).find((f) => f.name === "search_in")?.type ===
        "SearchInScope" &&
      (searchLawsRest?.bodyFields ?? []).find((f) => f.name === "issuer")?.constraints ===
        "len: 1..120" &&
      (searchLawsRest?.bodyFields ?? []).find((f) => f.name === "year")?.constraints ===
        "range: 1945..2100",
    "searchLaws REST route in data.json has mismatched schema types/constraints for advanced search filters"
  );
  const browseCatalogRest = (data.restRoutes ?? []).find((r) => r.id === "browseCatalog");
  for (const paramName of ["scope", "province"]) {
    const queryParam = (browseCatalogRest?.parameters ?? []).find((p) => p.name === paramName);
    assert(
      Boolean(queryParam) && queryParam.required === false,
      `browseCatalog REST route in data.json must expose optional ${paramName} query parameter`
    );
  }

  // 5. Validate raw copied specs
  const sourceOpenApi = readFileSync(join(repoRoot, "docs/openapi-v1.yaml"), "utf8");
  const sourceCustomGpt = readFileSync(
    join(repoRoot, "connectors/chatgpt/openapi-custom-gpt.json"),
    "utf8"
  );
  assert(openApiDist === sourceOpenApi, "openapi-v1.yaml differs from docs/openapi-v1.yaml");
  assert(
    customGptDist === sourceCustomGpt,
    "openapi-custom-gpt.json differs from connectors/chatgpt/openapi-custom-gpt.json"
  );
  const parsedCustomGpt = JSON.parse(customGptDist);
  assert(
    Object.keys(parsedCustomGpt.paths ?? {}).length === 10 &&
      !customGptDist.includes("tenant_org_id"),
    "openapi-custom-gpt.json failed 10-op or tenant_org_id check"
  );

  // 6. Validate zero real secrets across all generated files
  for (const [name, content] of [
    ["index.html", html],
    ["styles.css", css],
    ["app.js", js],
    ["data.json", dataRaw],
    ["openapi-v1.yaml", openApiDist],
    ["openapi-custom-gpt.json", customGptDist],
  ]) {
    assert(
      !SECRET_KEY_RE.test(content),
      `Secret hygiene violation in ${name}: found pattern matching real dos_sk_ key`
    );
    assert(
      !/\blaw\.dos\.ai\b/i.test(content),
      `Stale endpoint reference in ${name}: found retired host law.dos.ai`
    );
  }

  // 7. Validate zero external CDN scripts/stylesheets and zero client-side network APIs
  assert(
    !/<script[^>]+src=["']https?:\/\//i.test(html),
    "index.html must not load external HTTP/HTTPS scripts"
  );
  assert(
    !/<link[^>]+href=["']https?:\/\//i.test(html),
    "index.html must not load external HTTP/HTTPS stylesheets"
  );
  assert(
    !/@import\s+(?:url\()?["']?https?:\/\//i.test(css),
    "styles.css must not use external @import URLs"
  );
  const forbiddenCdnRe =
    /(?:fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)/i;
  for (const [name, content] of [
    ["index.html", html],
    ["styles.css", css],
    ["app.js", js],
  ]) {
    assert(
      !forbiddenCdnRe.test(content),
      `External CDN URL leak detected in ${name}`
    );
  }
  assert(
    !/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b|navigator\.sendBeacon\b/.test(js),
    "app.js must stay 100% client-side with zero network calls"
  );

  // 8. Validate zero broken internal asset links and anchor links
  const attrRegex = /\b(?:href|src)=["']([^"']+)["']/gi;
  const htmlIds = new Set(
    [...html.matchAll(/\bid=["']([^"']+)["']/gi)].map((m) => m[1])
  );
  for (const match of html.matchAll(attrRegex)) {
    const target = match[1].trim();
    if (
      target.startsWith("http://") ||
      target.startsWith("https://") ||
      target.startsWith("mailto:") ||
      target.startsWith("data:")
    ) {
      continue;
    }
    if (target.startsWith("#")) {
      const id = target.slice(1);
      if (id) {
        assert(htmlIds.has(id), `Broken internal anchor link in index.html: #${id}`);
      }
      continue;
    }
    const cleanRel = target.replace(/^\.\//, "").split("#")[0].split("?")[0];
    assert(
      existsSync(join(outDir, cleanRel)),
      `Broken internal asset link in index.html: ${target}`
    );
  }

  // 9. Validate app.js syntax cleanly in Node VM
  try {
    new vm.Script(js, { filename: "app.js" });
  } catch (err) {
    errors.push(`app.js syntax error: ${err.message}`);
  }

  // 10. Validate Interactive Playgrounds (Canonical URI Inspector & HMAC-SHA256 Webhook Tester)
  for (const requiredId of [
    "interactive-tools",
    "uri-playground",
    "uri-input",
    "uri-inspector-output",
    "webhook-playground",
    "wh-secret",
    "wh-timestamp",
    "wh-body",
    "wh-signature-input",
    "wh-tester-output",
  ]) {
    assert(
      htmlIds.has(requiredId),
      `index.html missing interactive playground element #${requiredId}`
    );
  }
  assert(
    js.includes("parseAndValidateCanonicalUri") &&
      js.includes("computeBrowserHmacSha256") &&
      js.includes("constantTimeEqual") &&
      js.includes("crypto?.subtle") &&
      js.includes("SHA-256"),
    "app.js missing Canonical URI validator or Web Crypto HMAC-SHA256 tester implementation"
  );
  for (const docType of [
    "hp",
    "bl",
    "luat",
    "nq",
    "pl",
    "l",
    "nd",
    "qd",
    "tt",
    "ttlt",
    "ct",
    "vbhn",
    "cv",
    "tb",
    "khac",
  ]) {
    assert(
      new RegExp(`\\b${docType}\\s*:`).test(js),
      `app.js missing canonical doc_type definition: ${docType}`
    );
  }

  return errors;
}

function parseCliArgs(argv) {
  const opts = {
    check: false,
    help: false,
    outDir: DEFAULT_DIST_DIR,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") {
      opts.check = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--out") {
      const next = argv[++i];
      if (!next) throw new Error("--out requires a directory path");
      opts.outDir = resolve(process.cwd(), next);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      "Usage: node scripts/build-docs-site.mjs [--check] [--out <dir>]"
    );
    return;
  }

  if (opts.check) {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-docs-check-"));
    try {
      const { data } = buildDocsSite({ outDir: tempOut });
      const errors = verifyBuiltDocsSite({ outDir: tempOut });
      if (errors.length > 0) {
        console.error("Docs portal build check FAILED:");
        for (const err of errors) {
          console.error(`  - ${err}`);
        }
        process.exit(1);
      }
      console.log(
        `Docs portal check PASSED (${data.meta.counts.mcpToolsTotal} MCP tools, ${data.meta.counts.restOpsTotal} REST ops across ${data.meta.counts.restPathsTotal} paths, ${data.meta.counts.localConfigsTotal} local configs, zero external CDNs, zero leaked secrets).`
      );
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
    return;
  }

  const { outDir, data } = buildDocsSite({ outDir: opts.outDir });
  const errors = verifyBuiltDocsSite({ outDir });
  if (errors.length > 0) {
    console.error("Docs portal build validation FAILED:");
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(
    `Built DOS/Luat docs portal into ${relative(REPO_ROOT, outDir) || outDir} (${data.meta.counts.mcpToolsTotal} MCP tools, ${data.meta.counts.restOpsTotal} REST ops, ${data.meta.counts.localConfigsTotal} local configs).`
  );
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
