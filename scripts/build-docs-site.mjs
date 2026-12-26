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
  "search_precedents",
  "get_precedent",
  "search_templates",
  "get_template",
  "search_hs_codes",
  "get_hs_tariff",
  "search_procedures",
  "get_procedure",
  "screen_decree_141",
  "screen_decree_441",
  "check_vat_2027",
  "check_pit_bhxh_2026",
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
  "windsurf",
  "zed",
  "cline",
  "jetbrains",
  "cherry-studio",
  "opencode",
  "goose",
  "continue",
  "amazon-q",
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
  windsurf: {
    label: "Windsurf",
    targetPath: "~/.codeium/windsurf/mcp_config.json",
    authNoteEn: "Cascade MCP config using serverUrl + streamable-http transport (${DOS_API_KEY}).",
    authNoteVi: "Cấu hình Cascade MCP dùng serverUrl cùng giao thức streamable-http (${DOS_API_KEY}).",
  },
  zed: {
    label: "Zed",
    targetPath: "~/.config/zed/settings.json",
    authNoteEn: "Uses context_servers block in Zed settings.json.",
    authNoteVi: "Dùng khối context_servers trong tệp settings.json của Zed.",
  },
  cline: {
    label: "Cline / Roo Code",
    targetPath: "cline_mcp_settings.json",
    authNoteEn: "Cline (cline_mcp_settings.json) or Roo Code (.roo/mcp.json) with type: streamableHttp.",
    authNoteVi: "Dành cho Cline (cline_mcp_settings.json) hoặc Roo Code (.roo/mcp.json) với type: streamableHttp.",
  },
  jetbrains: {
    label: "JetBrains AI",
    targetPath: "~/.jetbrains/mcp/mcp.json",
    authNoteEn: "JetBrains AI Assistant / Junie HTTP MCP config (Settings | Tools | AI Assistant | MCP).",
    authNoteVi: "JetBrains AI Assistant / Junie HTTP MCP (Settings | Tools | AI Assistant | MCP).",
  },
  "cherry-studio": {
    label: "Cherry Studio",
    targetPath: "cherry-studio-mcp.json",
    authNoteEn: "Import via Settings → MCP Servers → + Add → Import from JSON (streamableHttp).",
    authNoteVi: "Nhập qua Settings → MCP Servers → + Add → Import from JSON (streamableHttp).",
  },
  opencode: {
    label: "OpenCode",
    targetPath: "opencode.json",
    authNoteEn: "Remote Streamable HTTP entry in opencode.json using {env:DOS_API_KEY} with oauth: false.",
    authNoteVi: "Cấu hình Streamable HTTP từ xa trong opencode.json dùng {env:DOS_API_KEY} và oauth: false.",
  },
  goose: {
    label: "Goose (Block)",
    targetPath: "~/.config/goose/config.yaml",
    authNoteEn: "YAML extension entry (type: streamable_http) reading ${DOS_API_KEY} from environment.",
    authNoteVi: "Cấu hình YAML extension (type: streamable_http) đọc ${DOS_API_KEY} từ biến môi trường.",
  },
  continue: {
    label: "Continue.dev",
    targetPath: ".continue/mcpServers/dos-law.yaml",
    authNoteEn: "YAML mcpServers block (type: streamable-http) using ${{ secrets.DOS_API_KEY }}.",
    authNoteVi: "Khối YAML mcpServers (type: streamable-http) dùng ${{ secrets.DOS_API_KEY }}.",
  },
  "amazon-q": {
    label: "Amazon Q Developer",
    targetPath: "~/.aws/amazonq/mcp.json",
    authNoteEn: "Amazon Q Developer CLI / IDE mcpServers HTTP config reading ${DOS_API_KEY}.",
    authNoteVi: "Cấu hình HTTP mcpServers cho Amazon Q Developer CLI / IDE đọc ${DOS_API_KEY}.",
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
      "Đăng ký nhận cảnh báo in-app hoặc webhook HTTPS ký HMAC-SHA256 khi có sửa đổi theo lĩnh vực/văn bản hoặc rủi ro MST. tenant_org_id luôn được gắn phía server và chặn SSRF.",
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
  assess_regulatory_impact: {
    viTitle: "Đánh giá tác động pháp lý trước–sau đối chiếu nghĩa vụ tuân thủ",
    enTitle: "Assess Deterministic Before-vs-After Regulatory Impact",
    viDescription:
      "Đối chiếu diff điều khoản giữa date_a và date_b (date_a <= date_b) với bộ Quy tắc Tuân thủ đã duyệt (human_approved) theo hồ sơ doanh nghiệp; luôn trả human_review_required: true.",
    tsMethod: "assessRegulatoryImpact",
    pyMethod: "assess_regulatory_impact",
    sampleArgs: {
      node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      date_a: "2025-01-01",
      date_b: "2026-07-01",
      entity_profile: {
        entity_type: "sme",
        industry_code: "4711",
        annual_revenue_vnd: 5000000000,
        employee_count: 25,
        tax_method: "deduction",
      },
      domains: ["tax", "e-invoices"],
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-check',
  },
  search_precedents: {
    viTitle: "Tìm kiếm Án lệ Tòa án nhân dân tối cao (Án lệ TANDTC)",
    enTitle: "Search Vietnamese Supreme People's Court Precedents (Án lệ)",
    viDescription:
      "Tìm kiếm và lọc Án lệ TANDTC chính thức theo từ khóa, lĩnh vực (9 domain), trạng thái hiệu lực (active/superseded/revoked), năm công bố hoặc Canonical Document URI của văn bản quy phạm liên kết.",
    tsMethod: "searchCaseLawPrecedents",
    pyMethod: "search_case_law_precedents",
    sampleArgs: {
      domain: "dan-su",
      status: "active",
      page: 1,
      limit: 20,
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-test --all',
  },
  get_precedent: {
    viTitle: "Tra cứu toàn văn Án lệ TANDTC và cơ sở pháp lý liên kết",
    enTitle: "Fetch Full Supreme Court Precedent Detail & Linked Legal Bases",
    viDescription:
      "Lấy toàn văn Án lệ TANDTC theo slug chuẩn, kèm trạng thái hiệu lực, nguồn chính thức https://anle.toaan.gov.vn/ và danh sách legal_bases dẫn chiếu tới Canonical URI.",
    tsMethod: "getCaseLawPrecedent",
    pyMethod: "get_case_law_precedent",
    sampleArgs: {
      slug: "an-le-so-01-2016-al",
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-check',
  },
  search_templates: {
    viTitle: "Tìm kiếm Biểu mẫu pháp lý chính thức (Thủ tục & Phụ lục)",
    enTitle: "Search Official Vietnamese Legal Templates & Forms",
    viDescription:
      "Tìm kiếm và lọc Biểu mẫu pháp lý chính thức từ Cổng Dịch vụ công Quốc gia và phụ lục văn bản quy phạm pháp luật theo từ khóa, lĩnh vực, nguồn, trạng thái hiệu lực và ngày as_of_date.",
    tsMethod: "listTemplates",
    pyMethod: "list_templates",
    sampleArgs: {
      q: "đăng ký doanh nghiệp",
      source_type: "all",
      status: "valid",
      page: 1,
      limit: 20,
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-test --all',
  },
  get_template: {
    viTitle: "Tra cứu chi tiết Biểu mẫu pháp lý và căn cứ pháp lý liên kết",
    enTitle: "Fetch Official Legal Template Detail & Statutory Legal Bases",
    viDescription:
      "Lấy chi tiết Biểu mẫu pháp lý theo mã chuẩn (proc: hoặc app:), kèm preview_text, liên kết tải về chính thức (*.gov.vn, vbpl.vn, quochoi.vn) và danh sách legal_bases.",
    tsMethod: "getTemplateById",
    pyMethod: "get_template_by_id",
    sampleArgs: {
      id: "proc:1.000123-mau-01",
      as_of_date: "2026-12-20",
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-check',
  },
  check_business_risk: {
    viTitle: "Tra cứu tình trạng thuế & rủi ro pháp lý doanh nghiệp (MST/HKD)",
    enTitle: "Check Vietnamese Taxpayer Status & Public Business Risk Bulletins",
    viDescription:
      "Tra cứu tình trạng đăng ký thuế chính thức (MST doanh nghiệp 10 số, chi nhánh 10-3, CCCD HKD 12 số) và danh sách rủi ro công khai (Thuế, BHXH, Đấu thầu) kèm bằng chứng gốc & liên kết xác minh.",
    tsMethod: "checkBusinessRisk",
    pyMethod: "check_business_risk",
    sampleArgs: {
      tax_code: "0101234567",
      include_industries: true,
      include_fuzzy_matches: false,
      force_refresh: false,
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  check_invoice_vendor_risk: {
    viTitle: "Đánh giá rủi ro pháp lý hóa đơn điện tử theo ngày lập",
    enTitle: "Evaluate Point-in-Time E-Invoice Vendor Legal Risk",
    viDescription:
      "Đối chiếu ngày lập hóa đơn với khoảng thời gian thông báo thuế bất lợi lịch sử và ngưỡng thanh toán không dùng tiền mặt đã qua Gate 4 (20 triệu trước 01/07/2025; 5 triệu từ 01/07/2025).",
    tsMethod: "checkInvoiceVendorRisk",
    pyMethod: "check_invoice_vendor_risk",
    sampleArgs: {
      tax_code: "0101234567",
      invoice_date: "2026-03-15",
      invoice_amount_vnd: 15000000,
      invoice_type: "vat_einvoice",
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  search_hs_codes: {
    viTitle: "Tra cứu Mã HS & Biểu thuế XNK – FTA Việt Nam",
    enTitle: "Search Vietnam HS Codes & FTA Tariffs",
    viDescription:
      "Tìm kiếm mã HS 2/4/6/8 chữ số theo mô tả hàng hóa hoặc tiền tố mã HS kèm mức thuế MFN và ưu đãi FTA tốt nhất trên 21 chế độ thuế.",
    tsMethod: "searchHsCodes",
    pyMethod: "search_hs_codes",
    sampleArgs: {
      query: "cà phê",
      chapter: "09",
      level: 8,
      regime: "EVFTA",
      as_of: "2026-12-21",
      limit: 10,
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-test --tool search_hs_codes',
  },
  get_hs_tariff: {
    viTitle: "Lấy chi tiết phân cấp Mã HS & Biểu thuế theo thời điểm",
    enTitle: "Get Vietnam HS Code Detail & Tariff Rates",
    viDescription:
      "Lấy đầy đủ cây phân cấp mã HS (breadcrumb), mã con (children) và toàn bộ mức thuế MFN, NORMAL, EXPORT, VAT, SCT, 16 FTA kèm mẫu C/O và nguồn Nghị định.",
    tsMethod: "getHsTariff",
    pyMethod: "get_hs_tariff",
    sampleArgs: {
      hs_code: "09012110",
      regime: "EVFTA",
      as_of: "2026-12-21",
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-test --tool get_hs_tariff',
  },
  search_procedures: {
    viTitle: "Tra cứu Thủ tục hành chính (TTHC — 7.145 thủ tục DVCQG)",
    enTitle: "Search Vietnamese Administrative Procedures (TTHC)",
    viDescription:
      "Tìm kiếm 7.145 Thủ tục hành chính từ Cổng Dịch vụ công Quốc gia (DVCQG) theo từ khóa, cấp thực hiện (Bộ/Tỉnh/Xã), cơ quan ban hành, lĩnh vực hoặc trực tuyến toàn trình.",
    tsMethod: "searchProcedures",
    pyMethod: "search_procedures",
    sampleArgs: {
      q: "đăng ký doanh nghiệp",
      level: "province",
      agency_code: "G12",
      full_process: true,
      page: 1,
      page_size: 20,
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-test --tool search_procedures',
  },
  get_procedure: {
    viTitle: "Lấy chi tiết Thủ tục hành chính (TTHC) & Cảnh báo độ trễ căn cứ pháp lý",
    enTitle: "Get Vietnamese Administrative Procedure Detail (TTHC)",
    viDescription:
      "Lấy đầy đủ thành phần hồ sơ, lệ phí, thời hạn giải quyết, trình tự thực hiện, tệp biểu mẫu và cảnh báo độ trễ căn cứ pháp lý theo ngày as_of_date.",
    tsMethod: "getProcedure",
    pyMethod: "get_procedure",
    sampleArgs: {
      code_or_slug: "2.002043.H26",
      as_of_date: "2026-12-23",
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-test --tool get_procedure',
  },
  screen_decree_141: {
    viTitle: "Sàng lọc tuân thủ Nghị định 141/2026/NĐ-CP (Hóa đơn HKD 1 tỷ & Miễn TNDN DNNVV)",
    enTitle: "Screen Decree 141/2026/NĐ-CP Compliance (HKD E-Invoice & SME CIT Exemption)",
    viDescription:
      "Sàng lọc định danh nghĩa vụ hóa đơn điện tử HKD ngưỡng 1 tỷ đồng (mode: hkd_einvoice) và điều kiện miễn thuế TNDN cho DNNVV (mode: sme_cit_exemption) theo Nghị định 141/2026/NĐ-CP.",
    tsMethod: "screenDecree141",
    pyMethod: "screen_decree_141",
    sampleArgs: {
      mode: "hkd_einvoice",
      entity_type: "hkd",
      tax_period_year: 2026,
      annual_revenue_vnd: 1200000000,
      locale: "vi",
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-test --tool screen_decree_141',
  },
  screen_decree_441: {
    viTitle: "Sàng lọc tuân thủ Nghị định 441/2026/NĐ-CP (Ưu đãi TNDN CNC & Ngoại lệ tiền mặt 5 triệu)",
    enTitle: "Screen Decree 441/2026/NĐ-CP Compliance (High-Tech CIT & 5M VND Cash Exceptions)",
    viDescription:
      "Sàng lọc ưu đãi thuế TNDN công nghệ cao/chiến lược (mode: cit_incentive) và ngoại lệ khấu trừ chi tiền mặt từ 5 triệu đồng (mode: cash_exception) theo Nghị định 441/2026/NĐ-CP.",
    tsMethod: "screenDecree441",
    pyMethod: "screen_decree_441",
    sampleArgs: {
      mode: "cash_exception",
      expense_category: "agri_direct_producer",
      tax_period_year: 2026,
      same_day_same_seller_amount_vnd: 8000000,
      has_supporting_vouchers: true,
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-test --tool screen_decree_441',
  },
  check_vat_2027: {
    viTitle: "Kiểm tra chuyển tiếp Thuế GTGT 2027 (8% -> 10%) & Luật 48/2024/QH15",
    enTitle: "Check Vietnam VAT 2027 Cutover (8% -> 10%) & Law 48/2024/QH15",
    viDescription:
      "Đánh giá thuế suất GTGT 8% vs 10% tại mốc chuyển tiếp 01/01/2027, xử lý giao dịch vắt năm tháng 12/2026 - tháng 01/2027 theo quy tắc hóa đơn điện tử lưỡng thời và trích dẫn điều khoản chính xác.",
    tsMethod: "checkVat2027",
    pyMethod: "check_vat_2027",
    sampleArgs: {
      category: "standard_general",
      transaction_type: "goods_sale",
      supply_date: "2026-12-28",
      invoice_date: "2027-01-03",
      tax_method: "credit",
      net_amount_vnd: 100000000,
      locale: "vi",
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-test --tool check_vat_2027',
  },
  check_pit_bhxh_2026: {
    viTitle: "Kiểm tra Thuế TNCN 2026 (Luật 109/2025 & NĐ 253/2026) & BHXH/BHYT/BHTN bắt buộc",
    enTitle: "Check Vietnam PIT 2026 (Law 109/2025 & Decree 253/2026) & Compulsory BHXH/BHYT/BHTN",
    viDescription:
      "Tính thuế TNCN biểu 5 bậc mới từ 2026 (Luật 109/2025/QH15, giảm trừ 15,5tr/6,2tr) so với 2025 (7 bậc 11tr/4,4tr), ngưỡng khấu trừ 10% hợp đồng ngắn hạn 5 triệu theo Điều 50(2) Nghị định 253/2026/NĐ-CP từ 01/07/2026 (kèm cam kết/đề nghị khấu trừ) và mức đóng BHXH/BHYT/BHTN bắt buộc (Luật 41/2024/QH15, Luật 74/2025/QH15).",
    tsMethod: "checkPitBhxh2026",
    pyMethod: "check_pit_bhxh_2026",
    sampleArgs: {
      as_of_date: "2026-07-15",
      worker_type: "vn_employee_contract_3m_plus",
      tax_residency: "resident",
      region: "I",
      gross_salary_vnd: 30000000,
      dependents_count: 1,
      locale: "vi",
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-test --tool check_pit_bhxh_2026 --args \'{"as_of_date":"2026-07-15","gross_salary_vnd":30000000}\'',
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
  searchCaseLawPrecedents: {
    tier: "free",
    viSummary: "Tìm kiếm và lọc Án lệ TANDTC theo từ khóa, lĩnh vực, trạng thái, năm và Canonical Document URI",
    tsMethod: "searchCaseLawPrecedents",
    pyMethod: "search_case_law_precedents",
    sampleQuery: { domain: "dan-su", status: "active", page: 1, limit: 20 },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  getCaseLawPrecedent: {
    tier: "free",
    viSummary: "Lấy toàn văn Án lệ TANDTC theo slug kèm nguồn anle.toaan.gov.vn và danh sách legal_bases liên kết",
    tsMethod: "getCaseLawPrecedent",
    pyMethod: "get_case_law_precedent",
    samplePathParams: { slug: "an-le-so-01-2016-al" },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  listTemplates: {
    tier: "free",
    viSummary: "Tìm kiếm và lọc Biểu mẫu pháp lý chính thức theo từ khóa, lĩnh vực, nguồn, trạng thái hiệu lực và as_of_date",
    tsMethod: "listTemplates",
    pyMethod: "list_templates",
    sampleQuery: { source_type: "all", status: "all", page: 1, limit: 20 },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  getTemplateById: {
    tier: "free",
    viSummary: "Lấy chi tiết Biểu mẫu pháp lý hoặc Hợp đồng mẫu theo mã chuẩn (proc:/app:/curated:) kèm preview_text, điều khoản, URL chính thức hoặc đường dẫn .docx và legal_bases",
    tsMethod: "getTemplateById",
    pyMethod: "get_template_by_id",
    samplePathParams: { id: "proc:1.000123-mau-01" },
    sampleQuery: { as_of_date: "2026-12-20" },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check templates --id "proc:1.000123-mau-01"',
  },
  downloadTemplateDocx: {
    tier: "free",
    viSummary: "Tải tệp Word (.docx) nhị phân cho Hợp đồng mẫu tuyển chọn theo mã chuẩn curated:<slug>",
    tsMethod: "downloadTemplateDocx",
    pyMethod: "download_template_docx",
    samplePathParams: { id: "curated:hdld-xac-dinh-thoi-han" },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check templates --id "curated:hdld-xac-dinh-thoi-han" --download-docx "./hdld.docx"',
  },
  searchHsCodes: {
    tier: "free",
    viSummary: "Tìm kiếm mã HS 2/4/6/8 chữ số kèm thuế suất MFN và ưu đãi FTA tốt nhất theo thời điểm",
    tsMethod: "searchHsCodes",
    pyMethod: "search_hs_codes",
    sampleQuery: { q: "cà phê", chapter: "09", level: 8, regime: "EVFTA", as_of: "2026-12-21", page: 1, limit: 20 },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  getHsCodeDetail: {
    tier: "free",
    viSummary: "Lấy phân cấp mã HS, mã con và toàn bộ biểu thuế MFN/FTA/VAT/SCT kèm mẫu C/O và nguồn Nghị định",
    tsMethod: "getHsCodeDetail",
    pyMethod: "get_hs_code_detail",
    samplePathParams: { code: "09012110" },
    sampleQuery: { regime: "EVFTA", as_of: "2026-12-21" },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  calculateHsTariff: {
    tier: "free",
    viSummary: "Tính thuế nhập khẩu, TTĐB, GTGT và tổng chi phí nhập khẩu tất định bằng VND theo mã HS & CIF",
    tsMethod: "calculateHsTariff",
    pyMethod: "calculate_hs_tariff",
    sampleBody: {
      hs_code: "09012110",
      cif_value: 10000,
      currency: "USD",
      exchange_rate_vnd: 25500,
      regime: "EVFTA",
      as_of: "2026-12-21",
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  searchProcedures: {
    tier: "free",
    viSummary: "Tìm kiếm 7.145 Thủ tục hành chính (TTHC) từ Cổng DVCQG theo từ khóa, cấp thực hiện, cơ quan, lĩnh vực & trạng thái trực tuyến toàn trình",
    tsMethod: "searchProcedures",
    pyMethod: "search_procedures",
    sampleQuery: { q: "đăng ký doanh nghiệp", level: "province", agency_code: "G12", full_process: "true", page: 1, page_size: 20 },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check procedures search --q "đăng ký doanh nghiệp"',
  },
  getProcedure: {
    tier: "free",
    viSummary: "Lấy đầy đủ thành phần hồ sơ, lệ phí, trình tự thực hiện, tệp mẫu và cảnh báo độ trễ căn cứ pháp lý (Legal-Basis Drift Alerts) cho một TTHC",
    tsMethod: "getProcedure",
    pyMethod: "get_procedure",
    samplePathParams: { codeOrSlug: "2.002043.H26" },
    sampleQuery: { as_of_date: "2026-12-23" },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check procedures detail 2.002043.H26',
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
  assessRegulatoryImpact: {
    tier: "paid",
    viSummary: "Đánh giá tác động pháp lý định lượng trước–sau giữa date_a và date_b đối chiếu nghĩa vụ tuân thủ human_approved (luôn human_review_required: true)",
    tsMethod: "assessRegulatoryImpact",
    pyMethod: "assess_regulatory_impact",
    sampleBody: TOOL_I18N.assess_regulatory_impact.sampleArgs,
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
  getEntitlements: {
    tier: "free",
    viSummary: "Kiểm tra gói thương mại, hạn mức MST Watchlist (5/50/200/500) và quyền ghi",
    tsMethod: "getEntitlements",
    pyMethod: "get_entitlements",
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  checkBusinessRisk: {
    tier: "paid",
    viSummary: "Tra cứu tình trạng thuế (MST/HKD) và danh sách rủi ro công khai (chỉ POST JSON)",
    tsMethod: "checkBusinessRisk",
    pyMethod: "check_business_risk",
    sampleBody: TOOL_I18N.check_business_risk.sampleArgs,
    cliSnippet: TOOL_I18N.check_business_risk.cliSnippet,
  },
  checkInvoiceVendorRisk: {
    tier: "paid",
    viSummary: "Đánh giá rủi ro hóa đơn điện tử theo ngày lập & ngưỡng thanh toán Gate 4",
    tsMethod: "checkInvoiceVendorRisk",
    pyMethod: "check_invoice_vendor_risk",
    sampleBody: TOOL_I18N.check_invoice_vendor_risk.sampleArgs,
    cliSnippet: TOOL_I18N.check_invoice_vendor_risk.cliSnippet,
  },
  listMstWatchlist: {
    tier: "paid",
    viSummary: "Liệt kê danh sách MST/HKD đang theo dõi rủi ro của tenant",
    tsMethod: "listMstWatchlist",
    pyMethod: "list_mst_watchlist",
    sampleQuery: { limit: 50, offset: 0 },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  addMstWatchlistItems: {
    tier: "paid",
    writeRoleRequired: true,
    viSummary: "Thêm một hoặc nhiều MST/HKD vào danh sách theo dõi rủi ro (gói trả phí / write)",
    tsMethod: "addMstWatchlist",
    pyMethod: "add_mst_watchlist",
    sampleBody: {
      items: [{ tax_code: "0101234567", label: "Nhà cung cấp vật tư chính" }],
    },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  deleteMstWatchlistItem: {
    tier: "paid",
    writeRoleRequired: true,
    viSummary: "Xóa một MST/HKD khỏi danh sách theo dõi rủi ro theo UUID (gói trả phí / write)",
    tsMethod: "deleteMstWatchlistItem",
    pyMethod: "delete_mst_watchlist_item",
    samplePathParams: { id: "01950000-0000-7000-8000-000000000010" },
    cliSnippet: 'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
  },
  createBusinessRiskCorrection: {
    tier: "paid",
    writeRoleRequired: true,
    viSummary: "Gửi yêu cầu đính chính / khôi phục trạng thái rủi ro doanh nghiệp kèm bằng chứng",
    tsMethod: "createBusinessRiskCorrection",
    pyMethod: "create_business_risk_correction",
    sampleBody: {
      tax_code: "0101234567",
      reinstatement_notice_number: "TB-2026-0042/CCT",
      evidence_note: "Cơ quan thuế đã ban hành thông báo khôi phục mã số thuế ngày 2026-02-10.",
    },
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

const REST_TO_MCP_TOOL = {
  searchLaws: "search_laws",
  getArticle: "get_article",
  getLawAsOf: "get_law_as_of",
  checkEffectiveness: "check_effectiveness",
  compareVersions: "compare_versions",
  getRelatedLaws: "get_related_laws",
  getRecentChanges: "get_recent_changes",
  getWikiTopic: "get_wiki_topic",
  getWikiTopicBySlug: "get_wiki_topic",
  verifyCitation: "verify_citation",
  checkObligations: "check_obligations",
  subscribeChanges: "subscribe_changes",
  assessRegulatoryImpact: "assess_regulatory_impact",
  checkBusinessRisk: "check_business_risk",
  checkInvoiceVendorRisk: "check_invoice_vendor_risk",
};

const MCP_TO_GO_METHOD = {
  search_laws: "SearchLaws",
  get_article: "GetArticle",
  get_law_as_of: "GetLawAsOf",
  check_effectiveness: "CheckEffectiveness",
  compare_versions: "CompareVersions",
  get_related_laws: "GetRelatedLaws",
  get_recent_changes: "GetRecentChanges",
  get_wiki_topic: "GetWikiTopic",
  verify_citation: "VerifyCitation",
  check_obligations: "CheckObligations",
  subscribe_changes: "SubscribeChanges",
  assess_regulatory_impact: "AssessRegulatoryImpact",
  check_business_risk: "CheckBusinessRisk",
  check_invoice_vendor_risk: "CheckInvoiceVendorRisk",
};

const GO_CALL_EXPRESSIONS = {
  searchLaws: {
    call: `pack, err := client.SearchLaws(ctx, &doslaw.SearchLawsRequest{\n\t\tQuery:    "hóa đơn điện tử khởi tạo từ máy tính tiền",\n\t\tDomains:  []string{"tax", "e-invoices"},\n\t\tAsOfDate: "2026-01-01",\n\t\tMinTier:  doslaw.QualityTierSilver,\n\t\tLimit:    5,\n\t})`,
    mcpCall: `res, err := mcp.SearchLaws(ctx, &doslaw.SearchLawsRequest{\n\t\tQuery:    "hóa đơn điện tử khởi tạo từ máy tính tiền",\n\t\tDomains:  []string{"tax", "e-invoices"},\n\t\tAsOfDate: "2026-01-01",\n\t\tMinTier:  doslaw.QualityTierSilver,\n\t\tLimit:    5,\n\t})`,
    print: `fmt.Println(pack.Confidence, len(pack.Evidence))`,
  },
  getArticle: {
    call: `res, err := client.GetArticle(ctx, &doslaw.GetArticleRequest{\n\t\tNodeURI:  "vn/nd/2020/123-nd-cp/art-10/cl-2",\n\t\tAsOfDate: "2025-12-31",\n\t})`,
    mcpCall: `res, err := mcp.GetArticle(ctx, &doslaw.GetArticleRequest{\n\t\tNodeURI:  "vn/nd/2020/123-nd-cp/art-10/cl-2",\n\t\tAsOfDate: "2025-12-31",\n\t})`,
    print: `fmt.Println(len(res.Breadcrumbs), res.EvidencePack.Confidence)`,
  },
  getLawAsOf: {
    call: `res, err := client.GetLawAsOf(ctx, &doslaw.GetLawAsOfRequest{\n\t\tDocURI:   "vn/nd/2020/123-nd-cp",\n\t\tAsOfDate: "2025-12-31",\n\t})`,
    mcpCall: `res, err := mcp.GetLawAsOf(ctx, &doslaw.GetLawAsOfRequest{\n\t\tDocURI:   "vn/nd/2020/123-nd-cp",\n\t\tAsOfDate: "2025-12-31",\n\t})`,
    print: `fmt.Println(res.ConsolidationType, len(res.EvidencePack.Evidence))`,
  },
  checkEffectiveness: {
    call: `res, err := client.CheckEffectiveness(ctx, &doslaw.CheckEffectivenessRequest{\n\t\tDocURIOrNodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",\n\t\tAsOfDate:        "2025-12-31",\n\t})`,
    mcpCall: `res, err := mcp.CheckEffectiveness(ctx, &doslaw.CheckEffectivenessRequest{\n\t\tDocURIOrNodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",\n\t\tAsOfDate:        "2025-12-31",\n\t})`,
    print: `fmt.Println(res.EffectivenessStatus)`,
  },
  compareVersions: {
    call: `res, err := client.CompareVersions(ctx, &doslaw.CompareVersionsRequest{\n\t\tNodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",\n\t\tDateA:   "2022-07-01",\n\t\tDateB:   "2026-01-01",\n\t})`,
    mcpCall: `res, err := mcp.CompareVersions(ctx, &doslaw.CompareVersionsRequest{\n\t\tNodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",\n\t\tDateA:   "2022-07-01",\n\t\tDateB:   "2026-01-01",\n\t})`,
    print: `fmt.Println(res.Changed, len(res.DiffHunks))`,
  },
  getRelatedLaws: {
    call: `res, err := client.GetRelatedLaws(ctx, &doslaw.GetRelatedLawsRequest{\n\t\tDocURI:        "vn/nd/2020/123-nd-cp",\n\t\tRelationTypes: []doslaw.CoreRelationType{doslaw.CoreRelationAmends, doslaw.CoreRelationGuides, doslaw.CoreRelationImplements},\n\t\tDepth:         2,\n\t})`,
    mcpCall: `res, err := mcp.GetRelatedLaws(ctx, &doslaw.GetRelatedLawsRequest{\n\t\tDocURI:        "vn/nd/2020/123-nd-cp",\n\t\tRelationTypes: []doslaw.CoreRelationType{doslaw.CoreRelationAmends, doslaw.CoreRelationGuides, doslaw.CoreRelationImplements},\n\t\tDepth:         2,\n\t})`,
    print: `fmt.Println(len(res.Edges))`,
  },
  getRecentChanges: {
    call: `res, err := client.GetRecentChanges(ctx, &doslaw.GetRecentChangesRequest{\n\t\tSinceDate:   "2026-01-01",\n\t\tDomains:     []string{"tax", "e-invoices"},\n\t\tImpactLevel: doslaw.ImpactLevelHigh,\n\t})`,
    mcpCall: `res, err := mcp.GetRecentChanges(ctx, &doslaw.GetRecentChangesRequest{\n\t\tSinceDate:   "2026-01-01",\n\t\tDomains:     []string{"tax", "e-invoices"},\n\t\tImpactLevel: doslaw.ImpactLevelHigh,\n\t})`,
    print: `fmt.Println(len(res.Changes))`,
  },
  browseCatalog: {
    call: `res, err := client.BrowseCatalog(ctx, &doslaw.BrowseCatalogRequest{\n\t\tDomain:  "tax",\n\t\tDocType: doslaw.CatalogDocTypeLuat,\n\t\tSort:    doslaw.BrowseCatalogSortIssuedDesc,\n\t\tPage:    1,\n\t\tLimit:   20,\n\t})`,
    print: `fmt.Println(res.Pagination.TotalItems, len(res.Items))`,
  },
  getWikiTopic: {
    call: `res, err := client.GetWikiTopic(ctx, &doslaw.GetWikiTopicRequest{\n\t\tSlugOrQuery:  "hoa-don-dien-tu-may-tinh-tien",\n\t\tIncludeStale: false,\n\t})`,
    mcpCall: `res, err := mcp.GetWikiTopic(ctx, &doslaw.GetWikiTopicRequest{\n\t\tSlugOrQuery:  "hoa-don-dien-tu-may-tinh-tien",\n\t\tIncludeStale: false,\n\t})`,
    print: `fmt.Println(res.Title, res.VerificationStatus)`,
  },
  getWikiTopicBySlug: {
    call: `res, err := client.GetWikiTopicBySlug(ctx, "hoa-don-dien-tu-may-tinh-tien", &doslaw.GetWikiTopicBySlugOptions{\n\t\tIncludeStale: false,\n\t})`,
    print: `fmt.Println(res.Title, res.VerificationStatus)`,
  },
  verifyCitation: {
    call: `res, err := client.VerifyCitation(ctx, &doslaw.VerifyCitationRequest{\n\t\tClaimText:      "Hộ kinh doanh nộp thuế theo phương pháp kê khai sử dụng hóa đơn điện tử có mã của cơ quan thuế.",\n\t\tCitedDocNumber: "123/2020/NĐ-CP",\n\t\tCitedArticle:   "Điều 10",\n\t\tAsOfDate:       "2026-01-01",\n\t})`,
    mcpCall: `res, err := mcp.VerifyCitation(ctx, &doslaw.VerifyCitationRequest{\n\t\tClaimText:      "Hộ kinh doanh nộp thuế theo phương pháp kê khai sử dụng hóa đơn điện tử có mã của cơ quan thuế.",\n\t\tCitedDocNumber: "123/2020/NĐ-CP",\n\t\tCitedArticle:   "Điều 10",\n\t\tAsOfDate:       "2026-01-01",\n\t})`,
    print: `fmt.Println(res.Verdict, res.CitationExists)`,
  },
  checkObligations: {
    setup: `\trevenue := 15000000000.0\n`,
    call: `res, err := client.CheckObligations(ctx, &doslaw.CheckObligationsRequest{\n\t\tEntityProfile: &doslaw.EntityProfile{\n\t\t\tEntityType:       doslaw.EntityTypeSME,\n\t\t\tAnnualRevenueVND: &revenue,\n\t\t\tTaxMethod:        doslaw.TaxMethodDeduction,\n\t\t},\n\t\tPeriodYM: "2026-07",\n\t})`,
    mcpCall: `res, err := mcp.CheckObligations(ctx, &doslaw.CheckObligationsRequest{\n\t\tEntityProfile: &doslaw.EntityProfile{\n\t\t\tEntityType:       doslaw.EntityTypeSME,\n\t\t\tAnnualRevenueVND: &revenue,\n\t\t\tTaxMethod:        doslaw.TaxMethodDeduction,\n\t\t},\n\t\tPeriodYM: "2026-07",\n\t})`,
    print: `fmt.Println(len(res.Obligations))`,
  },
  assessRegulatoryImpact: {
    setup: `\trevenue := 5000000000.0\n`,
    call: `res, err := client.AssessRegulatoryImpact(ctx, &doslaw.AssessRegulatoryImpactRequest{\n\t\tNodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",\n\t\tDateA:   "2025-01-01",\n\t\tDateB:   "2026-07-01",\n\t\tEntityProfile: &doslaw.EntityProfile{\n\t\t\tEntityType:       doslaw.EntityTypeSME,\n\t\t\tAnnualRevenueVND: &revenue,\n\t\t\tTaxMethod:        doslaw.TaxMethodDeduction,\n\t\t},\n\t\tDomains: []string{"tax", "e-invoices"},\n\t})`,
    mcpCall: `res, err := mcp.AssessRegulatoryImpact(ctx, &doslaw.AssessRegulatoryImpactRequest{\n\t\tNodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",\n\t\tDateA:   "2025-01-01",\n\t\tDateB:   "2026-07-01",\n\t\tEntityProfile: &doslaw.EntityProfile{\n\t\t\tEntityType:       doslaw.EntityTypeSME,\n\t\t\tAnnualRevenueVND: &revenue,\n\t\t\tTaxMethod:        doslaw.TaxMethodDeduction,\n\t\t},\n\t\tDomains: []string{"tax", "e-invoices"},\n\t})`,
    print: `fmt.Println(res.ImpactLevel, res.HumanReviewRequired)`,
  },
  subscribeChanges: {
    call: `res, err := client.SubscribeChanges(ctx, &doslaw.SubscribeChangesRequest{\n\t\tDomains:    []string{"tax", "e-invoices"},\n\t\tDocURIs:    []string{"vn/nd/2020/123-nd-cp"},\n\t\tWebhookURL: "https://api.example.vn/webhooks/dos-law",\n\t})`,
    mcpCall: `res, err := mcp.SubscribeChanges(ctx, &doslaw.SubscribeChangesRequest{\n\t\tDomains:    []string{"tax", "e-invoices"},\n\t\tDocURIs:    []string{"vn/nd/2020/123-nd-cp"},\n\t\tWebhookURL: "https://api.example.vn/webhooks/dos-law",\n\t})`,
    print: `fmt.Println(res.SubscriptionID, res.WebhookURLHost)`,
  },
  listWatchSubscriptions: {
    call: `res, err := client.ListWatchSubscriptions(ctx)`,
    print: `fmt.Println(len(res.Subscriptions))`,
  },
  deleteWatchSubscription: {
    call: `res, err := client.DeleteWatchSubscription(ctx, "01950000-0000-7000-8000-000000000001")`,
    print: `fmt.Println(res.Deleted)`,
  },
  submitFeedback: {
    call: `res, err := client.SubmitFeedback(ctx, &doslaw.SubmitFeedbackRequest{\n\t\tCategory:         doslaw.FeedbackCategoryEffectivenessStatus,\n\t\tNodeURI:          "vn/nd/2020/123-nd-cp/art-10/cl-2",\n\t\tDocNumber:        "123/2020/NĐ-CP",\n\t\tAsOfDate:         "2026-01-01",\n\t\tSummary:          "Cần đối chiếu hướng dẫn áp dụng hóa đơn khởi tạo từ máy tính tiền.",\n\t\tPractitionerRole: doslaw.PractitionerAccountant,\n\t})`,
    print: `fmt.Println(res.TicketID, res.Status)`,
  },
  listAnnotations: {
    call: `items, err := client.ListAnnotations(ctx)`,
    print: `fmt.Println(len(items))`,
  },
  createAnnotation: {
    call: `item, err := client.CreateAnnotation(ctx, &doslaw.CreateAnnotationRequest{\n\t\tKind:     doslaw.AnnotationKindBookmark,\n\t\tNodeURI:  "vn/nd/2020/123-nd-cp/art-10/cl-2",\n\t\tTitle:    "Theo dõi quy định hóa đơn điện tử Điều 10 Khoản 2",\n\t\tNoteBody: "Kiểm tra lại trước kỳ kê khai quý tới.",\n\t})`,
    print: `fmt.Println(item.ID, item.Title)`,
  },
  deleteAnnotation: {
    call: `res, err := client.DeleteAnnotation(ctx, "01950000-0000-7000-8000-000000000009")`,
    print: `fmt.Println(res.Deleted)`,
  },
  getEntitlements: {
    call: `res, err := client.GetEntitlements(ctx)`,
    print: `fmt.Println(res.Tier, res.WatchlistPlan, res.WatchlistMaxMSTs)`,
  },
  checkBusinessRisk: {
    call: `res, err := client.CheckBusinessRisk(ctx, &doslaw.CheckBusinessRiskRequest{\n\t\tTaxCode: "0101234567",\n\t})`,
    mcpCall: `res, err := mcp.CheckBusinessRisk(ctx, &doslaw.CheckBusinessRiskRequest{\n\t\tTaxCode: "0101234567",\n\t})`,
    print: `fmt.Println(res.OverallStatus, res.EntityProfile.TaxStatusCode)`,
  },
  checkInvoiceVendorRisk: {
    setup: `\tamount := 15000000.0\n`,
    call: `res, err := client.CheckInvoiceVendorRisk(ctx, &doslaw.CheckInvoiceVendorRiskRequest{\n\t\tTaxCode:          "0101234567",\n\t\tInvoiceDate:      "2026-03-15",\n\t\tInvoiceAmountVND: &amount,\n\t\tInvoiceType:      doslaw.InvoiceTypeVATEInvoice,\n\t})`,
    mcpCall: `res, err := mcp.CheckInvoiceVendorRisk(ctx, &doslaw.CheckInvoiceVendorRiskRequest{\n\t\tTaxCode:          "0101234567",\n\t\tInvoiceDate:      "2026-03-15",\n\t\tInvoiceAmountVND: &amount,\n\t\tInvoiceType:      doslaw.InvoiceTypeVATEInvoice,\n\t})`,
    print: `fmt.Println(res.TemporalVerdict)`,
  },
  listMstWatchlist: {
    call: `res, err := client.ListMstWatchlist(ctx, &doslaw.ListMstWatchlistQuery{Limit: 50, Offset: 0})`,
    print: `fmt.Println(res.Total, res.WatchlistPlan)`,
  },
  addMstWatchlistItems: {
    call: `res, err := client.AddMstWatchlist(ctx, &doslaw.AddMstWatchlistRequest{\n\t\tItems: []doslaw.AddMstWatchlistItemInput{{TaxCode: "0101234567", Label: "Nhà cung cấp vật tư chính"}},\n\t})`,
    print: `fmt.Println(res.TotalWatched, len(res.Added))`,
  },
  deleteMstWatchlistItem: {
    call: `res, err := client.DeleteMstWatchlistItem(ctx, "01950000-0000-7000-8000-000000000010")`,
    print: `fmt.Println(res.Deleted, res.TotalWatched)`,
  },
  createBusinessRiskCorrection: {
    call: `res, err := client.CreateBusinessRiskCorrection(ctx, &doslaw.CreateBusinessRiskCorrectionRequest{\n\t\tTaxCode:                   "0101234567",\n\t\tReinstatementNoticeNumber: "TB-2026-0042/CCT",\n\t\tEvidenceNote:              "Cơ quan thuế đã ban hành thông báo khôi phục mã số thuế ngày 2026-02-10.",\n\t})`,
    print: `fmt.Println(res.RequestID, res.Status)`,
  },
};

function buildGoRestSnippet(opId) {
  const spec = GO_CALL_EXPRESSIONS[opId];
  const setup = spec?.setup ?? "";
  const callLine = spec?.call ?? `res, err := client.${opId}(ctx)`;
  const printLine = spec?.print ?? "fmt.Println(res)";
  return [
    "package main",
    "",
    "import (",
    '\t"context"',
    '\t"fmt"',
    '\t"log"',
    '\t"os"',
    "",
    '\tdoslaw "github.com/DOS/Luat/sdks/go"',
    ")",
    "",
    "func main() {",
    "\tctx := context.Background()",
    '\tclient, err := doslaw.NewClient(os.Getenv("DOS_API_KEY"))',
    "\tif err != nil {",
    "\t\tlog.Fatal(err)",
    "\t}",
    ...(setup ? [setup.trimEnd()] : []),
    `\t${callLine}`,
    "\tif err != nil {",
    "\t\tlog.Fatal(err)",
    "\t}",
    `\t${printLine}`,
    "}",
  ].join("\n");
}

function buildGoMcpSnippet(toolName) {
  const opKey = Object.entries(REST_TO_MCP_TOOL).find(([, v]) => v === toolName)?.[0];
  const spec = opKey ? GO_CALL_EXPRESSIONS[opKey] : null;
  const setup = spec?.setup ?? "";
  const method = MCP_TO_GO_METHOD[toolName] ?? "CallTool";
  const mcpCall = spec?.mcpCall ?? `res, err := mcp.${method}(ctx, nil)`;
  return [
    "package main",
    "",
    "import (",
    '\t"context"',
    '\t"fmt"',
    '\t"log"',
    '\t"os"',
    "",
    '\tdoslaw "github.com/DOS/Luat/sdks/go"',
    ")",
    "",
    "func main() {",
    "\tctx := context.Background()",
    '\tmcp, err := doslaw.NewMCPClient(os.Getenv("DOS_API_KEY"))',
    "\tif err != nil {",
    "\t\tlog.Fatal(err)",
    "\t}",
    "\tif _, err := mcp.Initialize(ctx); err != nil {",
    "\t\tlog.Fatal(err)",
    "\t}",
    ...(setup ? [setup.trimEnd()] : []),
    `\t${mcpCall}`,
    "\tif err != nil {",
    "\t\tlog.Fatal(err)",
    "\t}",
    "\tfmt.Println(res.IsError, res.StructuredContent)",
    "}",
  ].join("\n");
}

function buildMcpJsonRpcBlock(toolName, args) {
  const payload = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: {
      name: toolName,
      arguments: args,
    },
  };
  return [
    "// POST https://api.dos.ai/mcp/law",
    "// Authorization: Bearer ${DOS_API_KEY}",
    "// Content-Type: application/json",
    "// Accept: application/json, text/event-stream",
    "// MCP-Protocol-Version: 2025-03-26",
    JSON.stringify(payload, null, 2),
  ].join("\n");
}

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

  const go = buildGoMcpSnippet(toolName);
  const mcpJsonRpc = buildMcpJsonRpcBlock(toolName, args);

  return {
    curl,
    typescript,
    python,
    go,
    mcpJsonRpc,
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
    tsCall = `const topic = await client.getWikiTopicBySlug(${JSON.stringify(meta.samplePathParams.slug)}, { include_stale: false });`;
    pyCall = `topic = client.get_wiki_topic_by_slug(${JSON.stringify(meta.samplePathParams.slug)}, include_stale=False)`;
  } else if (
    opId === "deleteWatchSubscription" ||
    opId === "deleteAnnotation" ||
    opId === "deleteMstWatchlistItem"
  ) {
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

  const go = buildGoRestSnippet(opId);

  const mappedTool = REST_TO_MCP_TOOL[opId];
  let mcpJsonRpc;
  if (mappedTool && TOOL_I18N[mappedTool]) {
    const args =
      opId === "getWikiTopicBySlug"
        ? {
            slug_or_query: meta.samplePathParams?.slug ?? "hoa-don-dien-tu-may-tinh-tien",
            include_stale: false,
          }
        : TOOL_I18N[mappedTool].sampleArgs;
    mcpJsonRpc = buildMcpJsonRpcBlock(mappedTool, args);
  } else {
    const listPayload = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    };
    mcpJsonRpc = [
      `// Note: ${method} /v1/law${path} (${opId}) is REST-only (no 1:1 MCP tool).`,
      "// Use https://api.dos.ai/v1/law for this route, or inspect all 11 MCP tools:",
      "// POST https://api.dos.ai/mcp/law",
      "// Authorization: Bearer ${DOS_API_KEY}",
      "// MCP-Protocol-Version: 2025-03-26",
      JSON.stringify(listPayload, null, 2),
    ].join("\n");
  }

  return {
    curl,
    typescript,
    python,
    go,
    mcpJsonRpc,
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
  return Object.entries(props).map(([name, prop]) => {
    const resolvedProp =
      prop?.$ref && schemas ? resolveRef(prop.$ref, schemas)?.schema || prop : prop;
    const field = {
      name,
      type: formatSchemaType(prop),
      required: requiredSet.has(name),
      description: prop.description || resolvedProp?.description || "",
      constraints: formatConstraints(resolvedProp || prop),
    };
    if (Array.isArray(resolvedProp?.enum)) {
      field.enumValues = resolvedProp.enum;
    }
    if (resolvedProp?.format || prop?.format) {
      field.format = resolvedProp?.format || prop?.format;
    }
    if (resolvedProp?.pattern || prop?.pattern) {
      field.pattern = resolvedProp?.pattern || prop?.pattern;
    }
    if (resolvedProp?.default !== undefined) {
      field.defaultValue = resolvedProp.default;
    } else if (prop?.default !== undefined) {
      field.defaultValue = prop.default;
    }
    return field;
  });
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
    version: versionMatch?.[1] ?? "0.55.0",
    requiresPython: requiresMatch?.[1] ?? ">=3.11",
  };
}

function extractPhpSdkMeta(repoRoot) {
  const composer = JSON.parse(
    readFileSync(join(repoRoot, "sdks/php/composer.json"), "utf8")
  );
  const versionRaw = readFileSync(join(repoRoot, "sdks/php/src/Version.php"), "utf8");
  const versionMatch = versionRaw.match(/SDK_VERSION\s*=\s*['"]([^'"]+)['"]/);
  return {
    name: composer.name ?? "dos-ai/law",
    version: versionMatch?.[1] ?? "0.55.0",
    requiresPhp: composer.require?.php ?? ">=8.2",
  };
}

function extractDotnetSdkMeta(repoRoot) {
  const csproj = readFileSync(
    join(repoRoot, "sdks/dotnet/src/Dos.Law/Dos.Law.csproj"),
    "utf8"
  );
  const pkgMatch = csproj.match(/<PackageId>([^<]+)<\/PackageId>/);
  const versionMatch = csproj.match(/<Version>([^<]+)<\/Version>/);
  const tfmMatch = csproj.match(/<TargetFramework>([^<]+)<\/TargetFramework>/);
  return {
    name: pkgMatch?.[1] ?? "Dos.Law",
    version: versionMatch?.[1] ?? "0.55.0",
    targetFramework: tfmMatch?.[1] ?? "net8.0",
  };
}

function extractJavaSdkMeta(repoRoot) {
  const pom = readFileSync(join(repoRoot, "sdks/java/pom.xml"), "utf8");
  const groupMatch = pom.match(/<groupId>([^<]+)<\/groupId>/);
  const artifactMatch = pom.match(/<artifactId>([^<]+)<\/artifactId>/);
  const versionMatch = pom.match(/<version>([^<]+)<\/version>/);
  const releaseMatch = pom.match(/<maven\.compiler\.release>([^<]+)<\/maven\.compiler\.release>/);
  return {
    name: `${groupMatch?.[1] ?? "ai.dos"}:${artifactMatch?.[1] ?? "dos-law"}`,
    version: versionMatch?.[1] ?? "0.55.0",
    javaRelease: releaseMatch?.[1] ?? "17",
  };
}

function extractRustSdkMeta(repoRoot) {
  const cargo = readFileSync(join(repoRoot, "sdks/rust/Cargo.toml"), "utf8");
  const nameMatch = cargo.match(/^\s*name\s*=\s*"([^"]+)"/m);
  const versionMatch = cargo.match(/^\s*version\s*=\s*"([^"]+)"/m);
  const msrvMatch = cargo.match(/^\s*rust-version\s*=\s*"([^"]+)"/m);
  return {
    name: nameMatch?.[1] ?? "dos-law",
    version: versionMatch?.[1] ?? "0.55.0",
    rustVersion: msrvMatch?.[1] ?? "1.75",
  };
}

function extractRubySdkMeta(repoRoot) {
  const gemspec = readFileSync(join(repoRoot, "sdks/ruby/dos-law.gemspec"), "utf8");
  const versionRaw = readFileSync(join(repoRoot, "sdks/ruby/lib/dos_law/version.rb"), "utf8");
  const nameMatch = gemspec.match(/spec\.name\s*=\s*["']([^"']+)["']/);
  const versionMatch = versionRaw.match(/\bVERSION\s*=\s*["']([^"']+)["']/);
  const reqMatch = gemspec.match(/spec\.required_ruby_version\s*=\s*["']([^"']+)["']/);
  return {
    name: nameMatch?.[1] ?? "dos-law",
    version: versionMatch?.[1] ?? "0.55.0",
    requiresRuby: reqMatch?.[1] ?? ">= 3.2.0",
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
  const phpPkg = extractPhpSdkMeta(repoRoot);
  const dotnetPkg = extractDotnetSdkMeta(repoRoot);
  const javaPkg = extractJavaSdkMeta(repoRoot);
  const rustPkg = extractRustSdkMeta(repoRoot);
  const rubyPkg = extractRubySdkMeta(repoRoot);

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
      sampleArgs: meta.sampleArgs ?? {},
      inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema,
      snippets: buildToolSnippets(tool.name, meta),
    };
  });

  // 2. Local MCP Configs
  const configsDir = join(repoRoot, "mcp/configs");
  const configFiles = readdirSync(configsDir).filter(
    (name) => name.endsWith(".json") || name.endsWith(".toml") || name.endsWith(".yaml")
  );
  const configByClient = new Map();
  for (const fileName of configFiles) {
    const client = fileName.replace(/\.(json|toml|yaml)$/, "");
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
      format: fileName.endsWith(".toml")
        ? "toml"
        : fileName.endsWith(".yaml")
          ? "yaml"
          : "json",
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
      const pathParams = (op.parameters ?? []).map((p) => {
        const rawSchema = p.schema ?? {};
        const resolvedSchema =
          rawSchema.$ref && schemas ? resolveRef(rawSchema.$ref, schemas)?.schema || rawSchema : rawSchema;
        const param = {
          name: p.name,
          in: p.in,
          required: Boolean(p.required),
          type: formatSchemaType(rawSchema),
          description: p.description ?? "",
          constraints: formatConstraints(resolvedSchema),
        };
        if (Array.isArray(resolvedSchema.enum)) {
          param.enumValues = resolvedSchema.enum;
        }
        if (resolvedSchema.format) {
          param.format = resolvedSchema.format;
        }
        if (resolvedSchema.pattern) {
          param.pattern = resolvedSchema.pattern;
        }
        if (resolvedSchema.default !== undefined) {
          param.defaultValue = resolvedSchema.default;
        }
        return param;
      });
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
        sampleParams: {
          path: meta.samplePathParams ?? null,
          query: meta.sampleQuery ?? null,
          body: meta.sampleBody ?? null,
        },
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
      phpSdk: phpPkg,
      dotnetSdk: dotnetPkg,
      javaSdk: javaPkg,
      rustSdk: rustPkg,
      rubySdk: rubyPkg,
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
        skillsTotal: readSkillSummaries(repoRoot).length,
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

function readSkillSummaries(repoRoot) {
  const skillsDir = join(repoRoot, "skills");
  if (!existsSync(skillsDir)) return [];
  return readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((dirName) => {
      const skillPath = join(skillsDir, dirName, "SKILL.md");
      if (!existsSync(skillPath)) return null;
      const raw = readFileSync(skillPath, "utf8");
      const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      const fm = fmMatch ? fmMatch[1] : "";
      const nameMatch = fm.match(/^name:\s*(.+)$/m);
      const descMatch = fm.match(/^description:\s*(.+)$/m);
      return {
        dir: dirName,
        name: (nameMatch?.[1] ?? dirName).trim(),
        description: (descMatch?.[1] ?? "").trim(),
      };
    })
    .filter(Boolean);
}

export function generateLlmsTxt(data, repoRoot = REPO_ROOT) {
  const serverJson = JSON.parse(readFileSync(join(repoRoot, "server.json"), "utf8"));
  const skills = readSkillSummaries(repoRoot);
  const githubBlobBase = "https://github.com/DOS/Luat/blob/main";
  const githubTreeBase = "https://github.com/DOS/Luat/tree/main";
  const pagesBase = "https://dos.github.io/Luat";

  const lines = [
    "# DOS/Luat — Vietnamese Legal Intelligence Open Ecosystem (Luat.app)",
    "",
    `> Closed-Core, Open-Ecosystem Vietnamese Legal Intelligence Infrastructure (Apache-2.0). Unified REST API v1 (${data.meta.restBaseUrl}, ${data.meta.counts.restOpsTotal} operations across ${data.meta.counts.restPathsTotal} paths), Streamable HTTP MCP (${data.meta.mcpEndpoint}, MCP ${data.meta.mcpProtocolVersion}, ${data.meta.counts.mcpToolsTotal} tools), 8 zero-dependency SDKs (TypeScript/Python/Go/PHP/.NET/Java-Kotlin/Rust/Ruby), ${skills.length} Agent Skills, Claude Code plugin & AI rules, Excel Office Scripts, and no-code templates backing https://luat.app.`,
    "",
    `- Unified API Key & OAuth 2.1: 1 unified \`dos_sk_...\` key (or DOS.Me OAuth 2.1) at https://app.dos.ai and https://luat.app/api-mcp`,
    `- MCP Registry ID: \`${serverJson.name}\` (v${serverJson.version})`,
    `- Zero-Hallucination Grounding: Every retrieval/verification call returns an \`EvidencePack\` with Canonical ELI/AKN URIs (\`vn/{doc_type}/{year}/{normalized_number}\`) and immutable \`version_id\`s`,
    "",
    "## Core Endpoints & Machine-Readable Specs",
    "",
    `- [Luat.app Portal](https://luat.app): Free Vietnamese legal search portal for humans (articles, timelines, diffs, official sources)`,
    `- [GitBook Documentation Hub (docs.luat.app)](https://docs.luat.app): Bilingual (VI/EN) developer documentation hub for REST v1, MCP, SDKs, and Agent Skills`,
    `- [API & MCP Developer Portal](https://luat.app/api-mcp): Unified key provisioning, OAuth 2.1 setup, and tier documentation`,
    `- [REST API v1 Base URL](${data.meta.restBaseUrl}): Production OpenAPI ${data.meta.openApiVersion} base (${data.meta.counts.restOpsFree} free read ops, ${data.meta.counts.restOpsPaid} paid/tenant ops)`,
    `- [Streamable HTTP MCP Endpoint](${data.meta.mcpEndpoint}): Remote MCP ${data.meta.mcpProtocolVersion} server (${data.meta.counts.mcpToolsFree} free tools, ${data.meta.counts.mcpToolsPaid} paid/tenant tools)`,
    `- [Live OpenAPI Discovery](https://api.dos.ai/v1/law/openapi.json): Live OpenAPI 3.1.0 JSON schema served directly by api.dos.ai`,
    `- [Full LLM Reference (llms-full.txt)](${pagesBase}/llms-full.txt): Complete single-file reference covering all ${data.meta.counts.restOpsTotal} REST endpoints, ${data.meta.counts.mcpToolsTotal} MCP tools, ${data.meta.counts.errorCodesTotal} error codes, and TypeScript/Python/Go/curl/JSON-RPC snippets`,
    `- [Static OpenAPI v1 YAML](${pagesBase}/openapi-v1.yaml): Canonical OpenAPI 3.1.0 specification synced with docs/openapi-v1.yaml`,
    `- [Custom GPT Actions OpenAPI](${pagesBase}/openapi-custom-gpt.json): Trimmed 10-operation read-only OpenAPI JSON for ChatGPT Custom GPT Builder`,
    "",
    "## Official SDKs (Zero Runtime Dependencies)",
    "",
    `- [TypeScript SDK (@dos.ai/law v${data.meta.tsSdk.version})](https://www.npmjs.com/package/@dos.ai/law): npm package \`@dos.ai/law\` + \`dos-law-check\` CLI (source: ${githubTreeBase}/sdks/typescript)`,
    `- [Python SDK (dos-law v${data.meta.pySdk.version})](https://pypi.org/project/dos-law/): PyPI package \`dos-law\` (\`import dos_law\`) with sync & async REST/MCP clients (source: ${githubTreeBase}/sdks/python)`,
    `- [Go SDK (github.com/DOS/Luat/sdks/go)](${githubTreeBase}/sdks/go): Zero-dependency Go 1.22+ module (\`doslaw\`) for REST v1, MCP 2025-03-26, Canonical URIs, and HMAC-SHA256 webhooks`,
    `- [PHP SDK (dos-ai/law v${data.meta.phpSdk.version})](${githubTreeBase}/sdks/php): Zero-dependency PHP 8.2+ SDK (\`Dos\\Law\\\`) for REST v1, MCP 2025-03-26, Canonical URIs, and HMAC-SHA256 webhooks`,
    `- [.NET SDK (Dos.Law v${data.meta.dotnetSdk.version})](${githubTreeBase}/sdks/dotnet): Zero-dependency C# / .NET 8+ SDK (\`Dos.Law\`, 100% .NET BCL) for REST v1, MCP 2025-03-26, Canonical URIs, and HMAC-SHA256 webhooks`,
    `- [Java / Kotlin SDK (ai.dos:dos-law v${data.meta.javaSdk.version})](${githubTreeBase}/sdks/java): Zero-dependency Java 17+ / Kotlin SDK (\`ai.dos.law\`, pure JDK stdlib) for REST v1, MCP 2025-03-26, Canonical URIs, TaxCode, and HMAC-SHA256 webhooks`,
    `- [Rust SDK (dos-law v${data.meta.rustSdk.version})](${githubTreeBase}/sdks/rust): Zero-dependency Rust 1.75+ stdlib SDK (\`dos_law\`, \`#![forbid(unsafe_code)]\`) for REST v1, MCP 2025-03-26, Canonical URIs, TaxCode, and HMAC-SHA256 webhooks`,
    `- [Ruby SDK (dos-law v${data.meta.rubySdk.version})](${githubTreeBase}/sdks/ruby): Zero-dependency Ruby 3.2+ stdlib gem (\`dos-law\`, \`require "dos_law"\`) for REST v1 (37 ops), MCP 2025-03-26 (22 tools JSON+SSE), Canonical URIs, VBHN, TaxCode, and HMAC-SHA256 webhooks`,
    "",
    "## MCP Registry, Client Configs, Plugins & Agent Skills",
    "",
    `- [Official MCP Registry Manifest (server.json)](${githubBlobBase}/server.json): Official MCP Registry descriptor for \`${serverJson.name}\` with matching \`sdks/typescript/package.json\` \`mcpName\` and publishing workflow ([Guide](${githubBlobBase}/docs/mcp-registry.md))`,
    `- [MCP & AI Directories (glama.json, smithery.yaml, connectors/directories/)](${githubTreeBase}/connectors/directories): Root Glama & Smithery manifests, 22-tool PulseMCP listing, Awesome MCP entry, and bilingual submission playbook`,
    `- [OpenAI Apps SDK, ChatGPT 14-Op Custom GPT & Gemini Connectors (connectors/)](${githubTreeBase}/connectors): Drop-in 22-tool templates for OpenAI Responses API / ChatGPT Connector / Apps SDK (\`connectors/openai-apps/\`), 14-op Custom GPT OpenAPI (\`connectors/chatgpt/\`), Gemini Function Calling & Vertex AI schemas (\`connectors/gemini/\`), and Gemini CLI Extension (\`connectors/gemini-extensions/\`, \`GEMINI.md\`)`,
    `- [MCP 22-Tool Manifest (mcp/tools.json)](${githubBlobBase}/mcp/tools.json): Canonical JSON inputSchema & outputSchema definitions for all 22 tools (verified via \`dos-law-check mcp-test --mock --all\` in TypeScript & Python)`,
    `- [${data.meta.counts.localConfigsTotal} Local CLI/IDE MCP Configs (mcp/configs/)](${githubTreeBase}/mcp/configs): Ready-to-use templates for ${data.localConfigs.map((c) => c.label).join(", ")}`,
    `- [Claude Code Plugin & 22-Tool AI Coding Rule Packs (connectors/)](${githubTreeBase}/connectors): Self-contained Claude Code plugin bundle (\`connectors/claude-code-plugin/\` \`dos-law\`) and drop-in 22-tool MCP + HS/TTHC/VBHN Cursor/Windsurf/Copilot/CLAUDE rule packs (\`connectors/ai-rules/\`)`,
    `- [Agent Skills (skills/ — npx skills add DOS/Luat)](${githubTreeBase}/skills): ${skills.map((s) => `\`${s.name}\``).join(", ")}`,
    "",
    "## Documentation, Workflows & Examples",
    "",
    `- [Documentation Hub (docs/)](${githubTreeBase}/docs): Quickstart, authentication & error codes, MCP tool guide, AI framework integrations (Vercel AI SDK, LangChain, OpenAI Agents SDK, CrewAI, LlamaIndex, Google ADK, PydanticAI, Claude Agent SDK), pre-commit citation hook (${githubBlobBase}/docs/pre-commit.md), Production Observability, OpenTelemetry & SLO Guide (${githubBlobBase}/docs/observability.md · [Tiếng Việt](${githubBlobBase}/docs/vi/observability.md)), MCP Registry publishing (${githubBlobBase}/docs/mcp-registry.md), multi-registry SDK publishing (${githubBlobBase}/docs/PUBLISHING.md · [Tiếng Việt](${githubBlobBase}/docs/vi/PUBLISHING.md)), and Vietnamese docs (${githubTreeBase}/docs/vi)`,
    `- [Canonical Specifications (specs/)](${githubTreeBase}/specs): Canonical ELI/AKN URI grammar, EvidencePack JSON Schema, Legal Ontology, Webhook events schema, and Benchmark schema`,
    `- [Legal & No-Code Automation Workflows (workflows/)](${githubTreeBase}/workflows): Importable n8n workflow JSON blueprints (\`workflows/n8n/\`), Make.com scenario blueprints (\`workflows/make/\`), Zapier templates + Code by Zapier scripts (\`workflows/zapier/\`), reusable GitHub Actions (\`workflows/github-actions/\`), GitLab CI (\`workflows/gitlab-ci/\`) & Bitbucket Pipelines (\`workflows/bitbucket-pipelines/\`) legal compliance gate templates, Dify OpenAPI tool + Chatflow DSL (\`workflows/dify/\`), and Flowise Agentflow V2 + Custom Tools (\`workflows/flowise/\`)`,
    `- [Runnable Examples (examples/)](${githubTreeBase}/examples): TypeScript (incl. Claude Agent SDK) & Python (incl. CrewAI, LlamaIndex, Google ADK & PydanticAI), 6 Zero-Dependency Enterprise Framework Starters (\`examples/java-spring-boot/\`, \`examples/dotnet-aspnet-core/\`, \`examples/php-laravel/\`, \`examples/go-gin/\`, \`examples/rust-axum/\`, \`examples/ruby-rails/\`), Vietnam & Enterprise ERP Adapters (\`examples/erp-misa-bravo-adapter/\`, \`examples/vn-accounting-einvoice-bridge/\`, \`examples/erp-odoo-vn/\`, \`examples/erp-sap-netsuite-adapter/\`), Workspace, Compliance, Knowledge, Agent, Eval & Enterprise MCP Starters (\`examples/word-addin/\`, \`examples/outlook-addin/\`, \`examples/google-docs-addon/\`, \`examples/gmail-addon/\`, \`examples/contract-redline-cli/\`, \`examples/vn-customs-logistics-co-checker/\`, \`examples/vn-hr-labor-bhxh-compliance/\`, \`examples/cloud-drive-legal-folder-auditor/\`, \`examples/vn-statutory-deadline-calendar/\`, \`examples/vn-real-estate-land-law-compliance/\`, \`examples/vn-fintech-aml-payments-compliance/\`, \`examples/vn-healthcare-cosmetics-dvcqg-compliance/\`, \`examples/vn-ecommerce-platform-tax-compliance/\`, \`examples/zalo-miniapp-compliance/\`, \`examples/eval-langfuse-phoenix/\`, \`examples/mcp-conformance-harness/\`, \`examples/otel-grafana-datadog-dashboards/\`, \`examples/notion-legal-sync/\`, \`examples/airtable-legal-register/\`, \`examples/lark-base-legal-sync/\`, \`examples/confluence-legal-sync/\`, \`examples/jira-linear-legal-sync/\`, \`examples/obsidian-legal-vault/\`, \`examples/power-automate-copilot/\`, \`examples/mcp-proxy-docker/\`, \`examples/mcp-proxy-helm-terraform/\`, \`examples/dosclaw-luat-agent-kit/\`), IDE & Desktop Starters (\`examples/vscode-extension/\`, \`examples/jetbrains-mcp-kit/\`, \`examples/raycast-extension/\`, \`examples/browser-extension/\`), OpenTelemetry Observability Starters (\`examples/observability-otel-ts/\`, \`examples/observability-otel-python/\`, \`examples/observability-otel-go/\`), Google Sheets Apps Script (\`examples/google-sheets/\`), Microsoft Excel Office Scripts (\`examples/excel-office-scripts/\`), Telegram (\`examples/telegram-law-bot/\`, incl. \`/anle\`, \`/mst\`, \`/hoadon\`), Zalo OA (\`examples/zalo-oa-law-bot/\`, incl. \`/anle\`, \`/mst\`, \`/hoadon\`), Slack/Lark (\`examples/slack-lark-law-bot/\`, incl. \`/luat anle|mst|hoadon\`), Discord (\`examples/discord-law-bot/\`), and Microsoft Teams (\`examples/teams-law-bot/\`) Vietnamese Legal Bots`,
    `- [Reusable GitHub Actions & Pre-commit Hook (actions/)](${githubTreeBase}/actions): Composite GitHub Actions for Citation Auditing with opt-in TTHC & HS-code modes (\`actions/audit-citations/\`), Legal Watch Digest & TTHC Drift (\`actions/legal-watch-digest/\`), and Vendor/Invoice MST Risk Gating (\`actions/vendor-risk-gate/\`), plus local \`pre-commit\` hook (\`.pre-commit-hooks.yaml\`)`,
    "",
    "## Optional",
    "",
    `- [API Collections & 9 Scenario Packs (collections/)](${githubTreeBase}/collections): Postman, Insomnia, and Bruno API collections (${data.meta.counts.restOpsTotal} endpoint requests + 9 end-to-end Vietnamese legal workflow scenario packs / 36 requests) synced with OpenAPI v1`,
    `- [Legal AI Benchmarks (benchmarks/)](${githubTreeBase}/benchmarks): 8-axis Vietnamese Legal AI Benchmark methodology and public scoreboards`,
    `- [Public Roadmap (ROADMAP.md)](${githubBlobBase}/ROADMAP.md): Shipped milestones and upstream-gated roadmap ([Tiếng Việt](${githubBlobBase}/ROADMAP.vi.md))`,
    `- [Interactive Developer Portal, Offline Sandbox Explorer & Walkthroughs](${pagesBase}/): Bilingual (VI/EN) portal with 100% client-side Interactive API & MCP Sandbox Explorer (${data.meta.counts.restOpsTotal} REST v1 routes, ${data.meta.counts.mcpToolsTotal} MCP tools + initialize + tools/list, Prod/Beta target toggle, visual EvidencePack cards, Raw Request/Response JSON tabs, $DOS_API_KEY 1-click commands), 5 Interactive Walkthroughs & Cloud Sandbox Launcher (\`#interactive-walkthroughs\`: \`legal-search-ts\`, \`webhook-verifier-ts\`, \`mcp-agent-inspector\`, \`templates-and-vbhn\`, \`hs-and-tthc\` with StackBlitz/CodeSandbox/Playwright deep links), Snippet Generator, Canonical URI Inspector, Template ID & Official .gov.vn URL Inspector, Offline HS Code & 21-Regime FTA Tariff Inspector (\`#hs-fta-inspector\`), Interactive Vietnam HS/FTA Customs Duty & Tax Playground (\`#hs-fta-calculator\`), Interactive Legal AI Citation Faithfulness & Hallucination Checker (\`#citation-eval-playground\`), Interactive Vietnam E-Invoice & 5M VND Cashless Vendor Risk Playground (\`#einvoice-risk-playground\`), Interactive DVCQG Administrative Procedures TTHC & #545 Legal Basis Drift Explorer (\`#tthc-drift-explorer\`), Interactive Regulatory Impact Diff Playground (\`#regulatory-impact-playground\`), Interactive Vietnam Statutory Legal, Tax & BHXH Deadline Calendar Explorer (\`#statutory-deadline-explorer\` with 2025–2027 schedules, Entity/Cadence & FYE selectors, Law 38/2019 -> 108/2025/QH15 & Decree 252/2026/NĐ-CP Art. 24(2) month-end provisional CIT (\`2026-07-01\`) + E-Commerce 122/2025/QH15 & 248/2026/NĐ-CP Art. 53 (\`2027-06-30\`), Circular 80/2021 Art. 86 rollover badges, BHXH Art. 34(4) 41/2024/QH15 transition, 90-day audited FS under Law 88/2015/QH13 Art. 29(3), live RFC 5545 .ics CRLF + 75-octet preview/copy/download, and CLI/REST/MCP snippets), Interactive Vietnam Vertical Compliance Playground (\`#vn-industry-compliance-playground\` with 4 domain tabs: Real Estate \`31/2024/QH15\` & \`29/2023/QH15\` deposit/pre-handover/pink-book caps & non-cash gate, FinTech & AML \`14/2022/QH15\`/\`11/2023/QĐ-TTg\`/\`52/2024/NĐ-CP\`/\`2345/QĐ-NHNN\` 400M STR + 10M/20M biometric + 5M VAT cashless gates, Healthcare/Cosmetics/Supplements \`06/2011/TT-BYT\`/\`15/2018/NĐ-CP\`/\`98/2021/NĐ-CP\`/\`16/2012/QH13\` dossier selector & medical-claim scanner, and E-Commerce Platform Tax (\`117/2025/NĐ-CP\` \`< 2026-07-01\` -> \`252/2026/NĐ-CP\` Ch. III Art. 44(2)(b) highest-rate fallback & \`122/2025/QH15\`/\`248/2026/NĐ-CP\` Art. 53 \`>= 2026-07-01\`) VAT+PIT withholding calculator with CLI/REST/MCP snippets), Offline TTHC Procedure Code & DVCQG URL Inspector (\`#tthc-inspector\`), Offline Corporate Legal Playbook & Citation Checker (\`#contract-playbook-inspector\`), Interactive Bitemporal Point-in-Time Legal Timeline Visualizer (\`#bitemporal-timeline-inspector\`), Interactive Free vs Paid 22-MCP Tool & API Usage Planner (\`#api-usage-estimator\`), Interactive Legal Watch Webhook Simulator & HMAC-SHA256 Payload Tester (\`#webhook-simulator\`), and Web Crypto HMAC tester`,
    `- [Daily Live Contract Smoke Check](${githubBlobBase}/.github/workflows/contract-smoke.yml): Scheduled contract parity verification against https://api.dos.ai/v1/law and https://api.dos.ai/mcp/law`,
    "",
  ];

  return `${lines.join("\n")}`;
}

export function generateLlmsFullTxt(data, repoRoot = REPO_ROOT) {
  const serverJson = JSON.parse(readFileSync(join(repoRoot, "server.json"), "utf8"));
  const skills = readSkillSummaries(repoRoot);
  const n8nWorkflows = existsSync(join(repoRoot, "workflows/n8n"))
    ? readdirSync(join(repoRoot, "workflows/n8n"))
        .filter((f) => f.endsWith(".workflow.json"))
        .sort()
    : [];
  const makeBlueprints = existsSync(join(repoRoot, "workflows/make"))
    ? readdirSync(join(repoRoot, "workflows/make"))
        .filter((f) => f.endsWith(".blueprint.json"))
        .sort()
    : [];
  const zapierTemplates = existsSync(join(repoRoot, "workflows/zapier"))
    ? readdirSync(join(repoRoot, "workflows/zapier"))
        .filter((f) => f.endsWith(".json"))
        .sort()
    : [];
  const ghaWorkflows = existsSync(join(repoRoot, "workflows/github-actions"))
    ? readdirSync(join(repoRoot, "workflows/github-actions"))
        .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
        .sort()
    : [];

  const formatParamsMarkdown = (params) => {
    if (!params || params.length === 0) return "- Parameters: none\n";
    return [
      "| Parameter | Location | Type | Required | Description & Constraints |",
      "|---|---|---|---|---|",
      ...params.map((p) => {
        const desc = [p.description, p.constraints].filter(Boolean).join(" · ").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
        const safeType = String(p.type || "any").replace(/\|/g, "\\|");
        return `| \`${p.name}\` | \`${p.in || "json"}\` | \`${safeType}\` | ${p.required ? "required" : "optional"} | ${desc || "—"} |`;
      }),
      "",
    ].join("\n");
  };

  const lines = [
    "# DOS/Luat — Complete Developer & AI Agent Reference (llms-full.txt)",
    "",
    `> Version: ${serverJson.version} | License: ${data.meta.license} | OpenAPI: ${data.meta.openApiVersion} | MCP: ${data.meta.mcpProtocolVersion} | REST Base: ${data.meta.restBaseUrl} | MCP Endpoint: ${data.meta.mcpEndpoint}`,
    "",
    "## 1. Platform Overview & Architecture Boundary",
    "",
    "- **Human Portal:** https://luat.app (Beta: https://beta.luat.app)",
    "- **GitBook Documentation Hub:** https://docs.luat.app (Bilingual VI/EN developer docs)",
    "- **Developer API & MCP Portal:** https://luat.app/api-mcp (Provision unified `dos_sk_...` keys at https://app.dos.ai)",
    `- **Production REST API v1:** \`${data.meta.restBaseUrl}\` (Beta: \`https://beta-api.dos.ai/v1/law\`, Live OpenAPI: \`https://api.dos.ai/v1/law/openapi.json\`)`,
    `- **Production Streamable HTTP MCP:** \`${data.meta.mcpEndpoint}\` (Beta: \`https://beta-api.dos.ai/mcp/law\`, Protocol: \`${data.meta.mcpProtocolVersion}\`)`,
    "- **Closed Core + Open Ecosystem:** `DOS/Luat` (`Apache-2.0`) contains public SDKs, specs, MCP configs, Agent Skills, workflows, examples, and portal docs. All Gold legal corpora, graph engines, and gateways operate privately in `DOS/DOS.AI`.",
    "- **Tenant Security Invariant:** `tenant_org_id` is bound strictly server-side from the authenticated `dos_sk_...` key or DOS.Me OAuth 2.1 token — never pass `tenant_org_id` in client payloads.",
    "",
    "## 2. Official SDKs & CLI Quickstart",
    "",
    "### TypeScript (`@dos.ai/law` on npm)",
    "",
    "```bash",
    "npm install @dos.ai/law",
    "```",
    "",
    "```ts",
    'import { DosLawClient, DosLawMcpClient } from "@dos.ai/law";',
    "",
    "const client = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });",
    "const pack = await client.searchLaws({",
    '  query: "hóa đơn điện tử khởi tạo từ máy tính tiền",',
    '  as_of_date: "2026-01-01",',
    "  limit: 5,",
    "});",
    "```",
    "",
    "### Python (`dos-law` on PyPI, import `dos_law`)",
    "",
    "```bash",
    "pip install dos-law",
    "```",
    "",
    "```python",
    "import os",
    "from dos_law import DosLawClient",
    "",
    'client = DosLawClient(api_key=os.environ["DOS_API_KEY"])',
    'pack = client.search_laws(query="hóa đơn điện tử khởi tạo từ máy tính tiền", as_of_date="2026-01-01", limit=5)',
    "```",
    "",
    "### Go (`github.com/DOS/Luat/sdks/go`, package `doslaw`)",
    "",
    "```bash",
    "go get github.com/DOS/Luat/sdks/go",
    "```",
    "",
    "```go",
    'client, err := doslaw.NewClient(os.Getenv("DOS_API_KEY"))',
    "pack, err := client.SearchLaws(ctx, &doslaw.SearchLawsRequest{",
    '\tQuery:    "hóa đơn điện tử khởi tạo từ máy tính tiền",',
    '\tAsOfDate: "2026-01-01",',
    "\tLimit:    5,",
    "})",
    "```",
    "",
    "### PHP (`dos-ai/law` in `sdks/php`, PHP 8.2+)",
    "",
    "```bash",
    "composer require dos-ai/law",
    "```",
    "",
    "```php",
    'use Dos\\Law\\DosLawClient;',
    '$client = new DosLawClient(apiKey: getenv("DOS_API_KEY") ?: "");',
    '$pack = $client->searchLaws(["query" => "hóa đơn điện tử", "as_of_date" => "2026-01-01", "limit" => 5]);',
    "```",
    "",
    "### C# / .NET (`Dos.Law` in `sdks/dotnet`, .NET 8+)",
    "",
    "```bash",
    "dotnet add package Dos.Law",
    "```",
    "",
    "```csharp",
    "using Dos.Law;",
    'using var client = new DosLawClient(Environment.GetEnvironmentVariable("DOS_API_KEY")!);',
    'var pack = await client.SearchLawsAsync(new SearchLawsRequest { Query = "hóa đơn điện tử", AsOfDate = "2026-01-01", Limit = 5 });',
    "```",
    "",
    "### Java 17+ / Kotlin (`ai.dos:dos-law` in `sdks/java`, JDK 17+)",
    "",
    "```java",
    "import ai.dos.law.DosLawClient;",
    "import java.util.Map;",
    'var client = DosLawClient.builder(System.getenv("DOS_API_KEY")).build();',
    'var pack = client.searchLaws(Map.of("query", "hóa đơn điện tử", "as_of_date", "2026-01-01", "limit", 5));',
    "```",
    "",
    "### Rust (`dos-law` in `sdks/rust`, Rust 1.75+)",
    "",
    "```rust",
    "use std::collections::BTreeMap;",
    "use dos_law::{DosLawClient, JsonValue};",
    'let client = DosLawClient::new(std::env::var("DOS_API_KEY")?)?;',
    "let mut params = BTreeMap::new();",
    'params.insert("query".into(), JsonValue::from("hóa đơn điện tử"));',
    'params.insert("as_of_date".into(), JsonValue::from("2026-01-01"));',
    'params.insert("limit".into(), JsonValue::from(5));',
    "let pack = client.search_laws(&JsonValue::Object(params))?;",
    "```",
    "",
    "### Ruby (`dos-law` in `sdks/ruby`, Ruby 3.2+)",
    "",
    "```bash",
    "gem install dos-law",
    "```",
    "",
    "```ruby",
    'require "dos_law"',
    'client = DosLaw::Client.new(api_key: ENV.fetch("DOS_API_KEY"))',
    'pack = client.search_laws(query: "hóa đơn điện tử", as_of_date: "2026-01-01", limit: 5)',
    "```",
    "",
    "### CLI Diagnostics (`dos-law-check`)",
    "",
    "```bash",
    "npx --package @dos.ai/law dos-law-check doctor",
    "npx --package @dos.ai/law dos-law-check mcp-test --mock --all --json",
    "npx --package @dos.ai/law dos-law-check init cursor --write .cursor/mcp.json",
    'npx --package @dos.ai/law dos-law-check uri-check "vn/nd/2020/123-nd-cp/art-10/cl-2"',
    "```",
    "",
    "## 3. Canonical ELI/AKN URI Grammar & Webhook Signing",
    "",
    "- **Grammar:** `vn/{doc_type}/{year}/{normalized_number}[/part-...][/ch-...][/sec-...][/art-...][/cl-...][/pt-...][/app-...]`",
    "- **15 Canonical `doc_type` codes:** `hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`",
    "- **Strictly increasing depth order:** `part`/`app` (1) < `ch` (2) < `sec` (3) < `art` (4) < `cl` (5) < `pt` (6). Never use `#` fragments.",
    '- **Webhook HMAC-SHA256 Signing:** `X-DOS-Legal-Signature: v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>` with `X-DOS-Legal-Timestamp` (±300s replay window) and `X-DOS-Legal-Delivery-Id` (UUID).',
    "",
    "## 4. MCP Registry, Local Configs, Agent Skills & Workflows",
    "",
    `- **Official MCP Registry (\`server.json\`):** \`${serverJson.name}\` v${serverJson.version} -> \`${serverJson.remotes?.[0]?.url}\` & npm \`@dos.ai/law\` (\`mcpName: "${serverJson.name}"\`) stdio proxy (\`dos-law-check mcp-proxy\`); validated via \`scripts/validate-mcp-registry.mjs\` & \`.github/workflows/mcp-registry-publish.yml\``,
    `- **MCP & AI Directories (\`glama.json\`, \`smithery.yaml\`, \`connectors/directories/\`):** Glama & Smithery root manifests, 22-tool \`pulsemcp-listing.json\`, \`awesome-mcp-entry.md\`, and bilingual distribution playbook`,
    `- **OpenAI Apps, ChatGPT 14-Op Custom GPT & Gemini Connectors (\`connectors/openai-apps/\`, \`connectors/chatgpt/\`, \`connectors/gemini/\`, \`connectors/gemini-extensions/\`):** 22-tool OpenAI Responses API Remote MCP (\`responses-mcp.json\`), ChatGPT Connector (\`chatgpt-connector.json\`), Apps SDK manifest (\`apps-sdk-manifest.json\`), 14-op Custom GPT OpenAPI (\`openapi-custom-gpt.json\`), Gemini Function Calling (\`function-declarations.json\`) & Vertex AI tools (\`vertex-ai-tools.json\`), and Gemini CLI Extension (\`gemini-extension.json\` + \`GEMINI.md\`)`,
    `- **End-to-End MCP Tester CLI (\`dos-law-check mcp-test\`):** Available in both TypeScript (\`@dos.ai/law\`) and Python (\`dos-law\`) with offline loopback \`--mock\`, \`--all\`, and \`--json\` exercising \`initialize\`, \`tools/list\` (22 tools), and 6 read-only \`tools/call\` checks`,
    `- **Multi-Registry SDK Publishing & Release Auto-Announcer (\`docs/PUBLISHING.md\` / \`docs/vi/PUBLISHING.md\`):** Opt-in release automation in \`.github/workflows/release.yml\` for npm, PyPI, NuGet.org (\`Dos.Law\`), crates.io (\`dos-law\`), Maven Central Portal (\`ai.dos:dos-law\`), Packagist (\`dos-ai/law\`), and RubyGems.org (\`dos-law\`) + Go Module Proxy tag \`sdks/go/v<ver>\` + opt-in DOS Claw Release Auto-Announcer (\`scripts/announce-dosclaw-release.mjs\`, \`ENABLE_DOSCLAW_RELEASE_ANNOUNCE\`), guarded by \`scripts/validate-package-manifests.mjs\``,
    `- **${data.meta.counts.localConfigsTotal} Local CLI/IDE Configs (\`mcp/configs/\`):** ${data.localConfigs.map((c) => `\`${c.fileName}\` (${c.label})`).join(", ")}`,
    "- **Claude Code Plugin & 22-Tool AI Coding Rule Packs (`connectors/`):** `connectors/claude-code-plugin/` (`dos-law` plugin with `/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`) and `connectors/ai-rules/` (22 MCP tools + HS/TTHC/VBHN guardrails for Cursor `.mdc`, Windsurf, Copilot, `CLAUDE.md`)",
    `- **${skills.length} Agent Skills (\`npx skills add DOS/Luat\`):**`,
    ...skills.map((s) => `  - \`${s.name}\` (\`skills/${s.dir}/SKILL.md\`): ${s.description}`),
    "- **Legal & No-Code Automation Workflows & Collections (`workflows/`, `collections/`):**",
    ...n8nWorkflows.map((f) => `  - \`workflows/n8n/${f}\``),
    ...makeBlueprints.map((f) => `  - \`workflows/make/${f}\``),
    ...zapierTemplates.map((f) => `  - \`workflows/zapier/${f}\``),
    "  - `workflows/zapier/code-steps/verify-webhook-and-enrich.js` & `workflows/zapier/code-steps/check-invoice-vendor-risk.js`",
    ...ghaWorkflows.map((f) => `  - \`workflows/github-actions/${f}\``),
    "  - `workflows/gitlab-ci/` (`legal-citation-audit.yml`, `vendor-risk-gate.yml`, `legal-watch-digest.yml`, `.gitlab-ci.example.yml`) & `workflows/bitbucket-pipelines/bitbucket-pipelines.yml`",
    "  - `workflows/dify/dos-law-openapi-tool.yaml` & `workflows/dify/vn-legal-assistant.dsl.yml`",
    "  - `workflows/flowise/vn-legal-agentflow.json` & `workflows/flowise/dos-law-custom-tools.json`",
    `  - \`collections/{postman,insomnia,bruno}/\`: ${data.meta.counts.restOpsTotal} OpenAPI v1 requests + 9 end-to-end Vietnamese legal workflow scenario packs (36 requests: VAT transitions, e-invoice compliance, labor/SI, Legal Watch, business risk & invoice audit, HS/FTA tariffs, DVCQG TTHC drift, Real Estate/FinTech AML, and Healthcare/Cosmetics DVCQG & E-Commerce Tax)`,
    "- **Starter Examples (`examples/`):** `examples/typescript/` (including `integration-claude-agent.ts` & `regulatory-impact-report.ts`), `examples/python/` (including `integration_crewai.py`, `integration_llamaindex.py`, `integration_google_adk.py`, `integration_pydantic_ai.py` & `regulatory_impact_report.py`), 6 Enterprise Framework Starters (`examples/java-spring-boot/`, `examples/dotnet-aspnet-core/`, `examples/php-laravel/`, `examples/go-gin/`, `examples/rust-axum/`, `examples/ruby-rails/`), Vietnam & Enterprise ERP Adapters (`examples/erp-misa-bravo-adapter/`, `examples/vn-accounting-einvoice-bridge/`, `examples/erp-odoo-vn/`, `examples/erp-sap-netsuite-adapter/`), Workspace, Compliance, Knowledge, Agent, Eval & Enterprise MCP Starters (`examples/word-addin/`, `examples/outlook-addin/`, `examples/google-docs-addon/`, `examples/gmail-addon/`, `examples/contract-redline-cli/`, `examples/vn-customs-logistics-co-checker/`, `examples/vn-hr-labor-bhxh-compliance/`, `examples/cloud-drive-legal-folder-auditor/`, `examples/vn-statutory-deadline-calendar/`, `examples/vn-real-estate-land-law-compliance/`, `examples/vn-fintech-aml-payments-compliance/`, `examples/vn-healthcare-cosmetics-dvcqg-compliance/`, `examples/vn-ecommerce-platform-tax-compliance/`, `examples/zalo-miniapp-compliance/`, `examples/eval-langfuse-phoenix/`, `examples/mcp-conformance-harness/`, `examples/otel-grafana-datadog-dashboards/`, `examples/notion-legal-sync/`, `examples/airtable-legal-register/`, `examples/lark-base-legal-sync/`, `examples/confluence-legal-sync/`, `examples/jira-linear-legal-sync/`, `examples/obsidian-legal-vault/`, `examples/power-automate-copilot/`, `examples/mcp-proxy-docker/`, `examples/mcp-proxy-helm-terraform/`, `examples/dosclaw-luat-agent-kit/`), IDE, Browser & Desktop Starters (`examples/browser-extension/`, `examples/vscode-extension/`, `examples/jetbrains-mcp-kit/`, `examples/raycast-extension/`), OpenTelemetry Observability Starters (`examples/observability-otel-ts/`, `examples/observability-otel-python/`, `examples/observability-otel-go/` + `docs/{,vi/}observability.md`), `examples/google-sheets/Code.gs` (full HS/FTA & DVCQG TTHC parity), `examples/excel-office-scripts/dos-law-excel.osts` (Microsoft Excel Office Scripts + Power Automate with full HS/FTA & DVCQG TTHC parity), `examples/telegram-law-bot/` (`/anle`, `/mst`, `/hoadon`), `examples/zalo-oa-law-bot/` (`/anle`, `/mst`, `/hoadon`), `examples/slack-lark-law-bot/` (`/luat anle|mst|hoadon`), `examples/discord-law-bot/`, `examples/teams-law-bot/`",
    "- **Reusable Composite GitHub Actions & Pre-commit Hook (`actions/`, `.pre-commit-hooks.yaml`):** `actions/audit-citations/` (citation audit + opt-in `audit-procedures` / `audit-hs-codes` modes + local `pre-commit` hook `scripts/precommit-audit-citations.mjs`), `actions/legal-watch-digest/` (watched Canonical URIs effectiveness, regulatory impact with VBHN separation, Supreme Court Precedents & TTHC `procedure-codes` drift digest), and `actions/vendor-risk-gate/` (MST list & CSV/JSON vendor/invoice manifest risk gate — `offline` & `live` modes).",
    "- **Offline Sandbox Explorer, HS/FTA Playground, Citation Faithfulness Checker, E-Invoice Risk Playground, TTHC Drift Explorer, Corporate Playbook, Bitemporal Timeline, Usage Planner & Legal Watch Webhook Simulator (`site/` / GitHub Pages):** 100% client-side bilingual (EN/VI) Interactive API & MCP Sandbox Explorer (`#sandbox-explorer`) covering all 37 REST v1 routes and 22 MCP `2025-03-26` tools + `initialize` + `tools/list`, Prod/Beta toggle, live Canonical URI & ISO date validation, visual `EvidencePack` cards, Raw Request/Response JSON tabs, and 1-click `$DOS_API_KEY` terminal commands, Offline HS Code Normalizer & 21-Regime FTA Tariff Inspector (`#hs-fta-inspector`), Interactive Vietnam HS/FTA Customs Duty & Tax Playground (`#hs-fta-calculator` with 5 realistic Vietnam trade presets — `0901.21.10`, `6109.10.00`, `8703.23.51` with 40% SCT compounding, `8517.13.00`, and `8471.30.20` — all 21 canonical OpenAPI v1 `HsTariffRegime` schedules, C/O form badges, deterministic Import Duty / SCT / VAT / Savings vs MFN comparison table, and POSIX shell-escaped `curl` / `dos-law-check hs calc` / TypeScript / Python / Go snippets targeting `POST https://api.dos.ai/v1/law/hs-codes/calculate`), Interactive Legal AI Citation Faithfulness & Hallucination Checker (`#citation-eval-playground` with 4 presets — Grounded Enterprise Answer `168/2025/NĐ-CP`, Superseded Decree Trap `#545` `01/2021/NĐ-CP -> 168/2025/NĐ-CP`, Unverified VBHN-Only Citation + Missing Disclaimer, and Obsolete TTHC Code Trap with official `1.001193`/`1.004602` lookup — deterministic 0–100 faithfulness scoring across Grounding, Currency/Bitemporal `as_of_date`, VBHN Separation, and Disclaimer, plus POSIX shell-escaped `dos-law-check audit-citations`, `dos-law-check procedures detail`, Langfuse/Phoenix JSON/OTLP eval pipeline, MCP `verify_citation` / `get_procedure`, and REST snippets), Interactive Vietnam E-Invoice & 5M VND Cashless Vendor Risk Playground (`#einvoice-risk-playground` with 4 presets — Valid B2B Bank Transfer >= 5M VND, Cash >= 5M VND Blocked by Law `48/2024/QH15`, Suspended/Risk-Flagged Supplier MST `HOLD`, and `2026-07-01` Decree `254/2026/NĐ-CP` Transition — validating 10-digit & 13-digit branch MST syntax + official Vietnam check digits, enforcing Law `48/2024/QH15` `5,000,000 VND` cashless threshold from `2025-07-01` and Decree `123/2020/NĐ-CP -> 70/2025/NĐ-CP -> 254/2026/NĐ-CP` timeline, emitting deterministic `ALLOW`/`WARN`/`HOLD` gates with canonical URIs and copyable REST `POST /v1/law/risk/invoice-check`, MCP `check_invoice_vendor_risk`, CLI `dos-law-check`, and MISA/Base.vn JSON snippets), Interactive DVCQG Administrative Procedures TTHC & `#545` Legal Basis Drift Explorer (`#tthc-drift-explorer` with 4 presets aligned with canonical DVCQG fixtures — `2.002043` / `2.002043.H26` Enterprise Establishment `#545` Decree `01/2021/NĐ-CP -> 168/2025/NĐ-CP` & Circular `01/2021/TT-BKHĐT -> 68/2025/TT-BTC` on `2025-07-01`, `1.001193` Birth Registration MOJ under Law `60/2014/QH13` & Decree `123/2015/NĐ-CP`, `1.004602` International Travel Business Licensing under Law `09/2017/QH14` & Decree `168/2017/NĐ-CP`, and Custom DVCQG `^\\d+\\.\\d{6}(?:\\.[A-Z0-9]{2,12})?$` Code & Manual Legal-Basis Audit covering Law `48/2024/QH15`, Decree `123/2020/NĐ-CP -> 70/2025/NĐ-CP -> 254/2026/NĐ-CP`, VBHN warnings, and fail-closed `>25` distinct-basis protection — showing deterministic 5-bucket drift severity breakdown `expired` / `partially_repealed` / `amended` / `active` / `not_yet_effective`, `ALLOW`/`WARN`/`HOLD` gate, sanitized `https://dichvucong.gov.vn/` deep-link, and copyable POSIX shell-escaped REST `GET /v1/law/procedures/{code}`, MCP `get_procedure` / `search_procedures`, CLI `dos-law-check procedures`, and Make/n8n Webhook JSON snippets), Interactive Regulatory Impact Diff Playground (`#regulatory-impact-playground` simulating `POST /v1/law/compliance/impact` and MCP `assess_regulatory_impact` across `date_a -> date_b` with 4 presets — Enterprise Registration `#545` `2025-06-30 -> 2025-07-01` Law `59/2020/QH14 -> 76/2025/QH15` & Decree `01/2021/NĐ-CP -> 168/2025/NĐ-CP`, VAT & 5M VND Cashless Law `13/2008/QH12 -> 48/2024/QH15`, Social Insurance BHXH Law `58/2014/QH13 -> 41/2024/QH15`, and E-Invoice Decree Cutover `2026-06-30 -> 2026-07-01` Decree `123/2020/NĐ-CP` & `70/2025/NĐ-CP -> 254/2026/NĐ-CP` — enforcing strict `date_a <= date_b` fail-closed validation, server-bound `tenant_org_id` guard, `#11148` `impact_basis` `mapped_obligations`/`unmapped_text_change`/`no_change`, strict `operative_amending_acts` vs non-operative `VBHN` separation, `human_review_required: true`, and copyable POSIX shell-escaped REST, MCP, CLI `dos-law-check`, and TypeScript/Python SDK snippets), Interactive Vietnam Statutory Legal, Tax & BHXH Deadline Calendar Explorer (`#statutory-deadline-explorer` covering `2025`–`2027` schedules for Corporate Monthly/Quarterly, HKD Household Business, and Individual PIT with FYE `1`–`12`, Law `38/2019/QH14 -> 108/2025/QH15` & Decree `252/2026/NĐ-CP` Art. 24(2) month-end provisional CIT cutover (`2026-07-01`) + E-Commerce `122/2025/QH15` & `248/2026/NĐ-CP` Art. 53 (`2027-06-30`), Circular `80/2021/TT-BTC` Art. 86 holiday/weekend rollover badges, BHXH Law `41/2024/QH15` Art. 34(4) transition, 90-day audited FS under Law `88/2015/QH13` Art. 29(3), major `2025-07-01`/`2026-07-01` statutory cutover cards, live RFC 5545 `.ics` CRLF + 75-octet UTF-8 preview/copy/download, and CLI/REST/MCP snippets), Interactive Vietnam Vertical Compliance Playground (`#vn-industry-compliance-playground` with 4 WAI-ARIA domain tabs covering Real Estate `31/2024/QH15` & `29/2023/QH15` deposit/initial/domestic-70%-vs-FDI-50%/95%-pre-pink-book caps, Art. 48 non-cash gate & `2024-08-01` triple-law cutover; FinTech & AML `14/2022/QH15`, `11/2023/QĐ-TTg`, `52/2024/NĐ-CP`, `2345/QĐ-NHNN` `400M VND` STR/large-value trigger, `10M/tx` & `20M/day` SBV biometric gate, and `5M VND` Law `48/2024/QH15` VAT cashless threshold; Healthcare, Cosmetics & Supplements `06/2011/TT-BYT`, `15/2018/NĐ-CP`, `98/2021/NĐ-CP`, `16/2012/QH13` 5-category dossier selector & live prohibited medical-claim / mandatory TPBVSK disclaimer scanner; and E-Commerce Platform Tax (`117/2025/NĐ-CP` `< 2026-07-01` -> `252/2026/NĐ-CP` Ch. III Art. 44(2)(b) highest-rate fallback, Art. 24(2) CIT & Art. 74(3), plus Law `122/2025/QH15` & Decree `248/2026/NĐ-CP` Art. 53 through `2027-06-30` `>= 2026-07-01`) VAT + PIT withholding calculator for `goods`, `services`, `transport_or_attached_services`, indeterminate fallback, and `corporate` MST e-invoice gate across `resident`/`non_resident` sellers with copyable CLI/REST/MCP snippets), Offline TTHC Procedure Code & DVCQG URL Inspector (`#tthc-inspector`), Offline Corporate Legal Playbook & Citation Checker (`#contract-playbook-inspector` covering NDA, SaaS, Game/Tech Licensing, FCT, PDPA, IP, and 8% Commercial Penalty Cap), Interactive Bitemporal Point-in-Time Legal Timeline Visualizer (`#bitemporal-timeline-inspector` across Enterprise Registration `01/2021/NĐ-CP -> 168/2025/NĐ-CP`, PDPA `13/2023/NĐ-CP -> 91/2025/QH15 + 356/2025/NĐ-CP`, and VAT/E-Invoice `48/2024/QH15` & `70/2025/NĐ-CP`), Interactive Free vs Paid 22-MCP Tool & API Usage Planner (`#api-usage-estimator` with tool catalog synced from `mcp/tools.json` and classified into 17 Free vs 5 Paid MCP tools with copy-ready SDK/MCP setup snippets), Interactive Legal Watch Webhook Simulator & HMAC-SHA256 Payload Tester (`#webhook-simulator` covering all 4 canonical `specs/webhook-events.schema.json` variants — `legal.document.amended`, `legal.document.repealed` `#545` Decree `01/2021/NĐ-CP -> 168/2025/NĐ-CP`, `business.risk.detected` fail-closed `HOLD`, and `business.status.changed` `REVIEW_VENDOR` — with live Web Crypto HMAC-SHA256 signing & constant-time verification, `±300s` replay, tampered-body, and duplicate `delivery_id` failure-mode simulators, plus shell-escaped `curl` and Node/Python/Go/ERP/Jira-Linear receiver starters), plus 5 Interactive Walkthroughs & Cloud Sandbox Launcher (`#interactive-walkthroughs`: `legal-search-ts`, `webhook-verifier-ts`, `mcp-agent-inspector`, `templates-and-vbhn`, `hs-and-tthc`) with offline simulated dry-run and 1-click StackBlitz, CodeSandbox & Playwright deep links.",
    "",
    `## 5. Standard Error Codes (${data.errorCodes.length} \`LawErrorCode\` Values)`,
    "",
    ...data.errorCodes.map((e) => `- \`${e.code}\`: ${e.en}`),
    "",
    `## 6. MCP Tools Reference (${data.tools.length} Tools — \`MCP ${data.meta.mcpProtocolVersion}\`)`,
    "",
  ];

  for (const tool of data.tools) {
    lines.push(
      `### ${tool.index}. \`${tool.name}\` (${tool.tier.toUpperCase()}${tool.mutating ? ", MUTATING" : ""})`,
      "",
      tool.enDescription,
      "",
      formatParamsMarkdown(tool.parameters).trimEnd(),
      tool.outputFields?.length
        ? `- Key output fields: ${tool.outputFields.map((f) => `\`${f}\``).join(", ")}`
        : "- Key output fields: structured JSON",
      "",
      "```jsonc",
      tool.snippets.mcpJsonRpc,
      "```",
      "",
      "```go",
      tool.snippets.go,
      "```",
      ""
    );
  }

  lines.push(
    `## 7. REST API v1 Reference (${data.restRoutes.length} Operations across ${data.meta.counts.restPathsTotal} Paths)`,
    ""
  );

  for (const route of data.restRoutes) {
    const combinedParams = [
      ...(route.parameters || []),
      ...(route.bodyFields || []).map((f) => ({ ...f, in: "json" })),
    ];
    lines.push(
      `### \`${route.method} ${route.fullPath}\` (\`${route.id}\`, ${route.tier.toUpperCase()}${route.writeRoleRequired ? ", WRITE ROLE" : ""})`,
      "",
      route.enDescription || route.enSummary,
      "",
      formatParamsMarkdown(combinedParams).trimEnd(),
      route.responses?.length
        ? `- Responses: ${route.responses.map((r) => `\`${r.code}\` (${r.description})`).join(", ")}`
        : "- Responses: `200`",
      "",
      "```bash",
      route.snippets.curl,
      "```",
      "",
      "```go",
      route.snippets.go,
      "```",
      ""
    );
  }

  return `${lines.join("\n")}`;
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
  writeLlmsToSrc = false,
} = {}) {
  const data = collectPortalData(repoRoot);
  const { rawSpecs, ...publicData } = data;
  const serializedData = JSON.stringify(publicData, null, 2);

  const htmlTemplate = readFileSync(join(srcDir, "index.html"), "utf8");
  const stylesCss = readFileSync(join(srcDir, "styles.css"), "utf8");
  const appJs = readFileSync(join(srcDir, "app.js"), "utf8");
  const faviconSvg = readFileSync(join(srcDir, "favicon.svg"), "utf8");
  const llmsTxt = generateLlmsTxt(publicData, repoRoot);
  const llmsFullTxt = generateLlmsFullTxt(publicData, repoRoot);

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
    .replace(/\{\{OPENAPI_VERSION\}\}/g, data.meta.openApiVersion)
    .replace(/\{\{MCP_TOOLS_TOTAL\}\}/g, String(data.meta.counts.mcpToolsTotal))
    .replace(/\{\{MCP_TOOLS_FREE\}\}/g, String(data.meta.counts.mcpToolsFree))
    .replace(/\{\{MCP_TOOLS_PAID\}\}/g, String(data.meta.counts.mcpToolsPaid))
    .replace(/\{\{REST_OPS_TOTAL\}\}/g, String(data.meta.counts.restOpsTotal))
    .replace(/\{\{REST_PATHS_TOTAL\}\}/g, String(data.meta.counts.restPathsTotal))
    .replace(/\{\{REST_OPS_FREE\}\}/g, String(data.meta.counts.restOpsFree))
    .replace(/\{\{REST_OPS_PAID\}\}/g, String(data.meta.counts.restOpsPaid))
    .replace(/\{\{LOCAL_CONFIGS_TOTAL\}\}/g, String(data.meta.counts.localConfigsTotal))
    .replace(/\{\{CUSTOM_GPT_OPS_TOTAL\}\}/g, String(data.meta.counts.customGptOpsTotal))
    .replace(/\{\{ERROR_CODES_TOTAL\}\}/g, String(data.meta.counts.errorCodesTotal))
    .replace(/\{\{SKILLS_TOTAL\}\}/g, String(data.meta.counts.skillsTotal));

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "index.html"), finalHtml, "utf8");
  writeFileSync(join(outDir, "styles.css"), stylesCss, "utf8");
  writeFileSync(join(outDir, "app.js"), appJs, "utf8");
  writeFileSync(join(outDir, "favicon.svg"), faviconSvg, "utf8");
  writeFileSync(join(outDir, "llms.txt"), llmsTxt, "utf8");
  writeFileSync(join(outDir, "llms-full.txt"), llmsFullTxt, "utf8");
  writeFileSync(join(outDir, "data.json"), `${serializedData}\n`, "utf8");
  writeFileSync(join(outDir, "openapi-v1.yaml"), rawSpecs.openApiYaml, "utf8");
  writeFileSync(join(outDir, "openapi-custom-gpt.json"), rawSpecs.customGptJson, "utf8");
  writeFileSync(join(outDir, ".nojekyll"), "", "utf8");

  if (writeLlmsToSrc) {
    writeFileSync(join(srcDir, "llms.txt"), llmsTxt, "utf8");
    writeFileSync(join(srcDir, "llms-full.txt"), llmsFullTxt, "utf8");
  }

  return { outDir, data: publicData, llmsTxt, llmsFullTxt };
}

export function verifyBuiltDocsSite({
  repoRoot = REPO_ROOT,
  srcDir = DEFAULT_SITE_SRC_DIR,
  outDir,
  checkSrcLlms = true,
}) {
  const errors = [];
  const assert = (cond, msg) => {
    if (!cond) errors.push(msg);
  };

  const requiredFiles = [
    "index.html",
    "styles.css",
    "app.js",
    "favicon.svg",
    "llms.txt",
    "llms-full.txt",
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
  const faviconSvg = readFileSync(join(outDir, "favicon.svg"), "utf8");
  const llmsTxt = readFileSync(join(outDir, "llms.txt"), "utf8");
  const llmsFullTxt = readFileSync(join(outDir, "llms-full.txt"), "utf8");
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

  // 2. Validate all 20 MCP tools
  const sourceTools = JSON.parse(
    readFileSync(join(repoRoot, "mcp/tools.json"), "utf8")
  ).tools;
  assert(
    Array.isArray(data.tools) && data.tools.length === 26,
    `Expected 26 MCP tools, got ${data.tools?.length}`
  );
  assert(
    data.meta?.counts?.mcpToolsFree === 21 && data.meta?.counts?.mcpToolsPaid === 5,
    `Expected 21 Free / 5 Paid MCP tools, got ${data.meta?.counts?.mcpToolsFree}/${data.meta?.counts?.mcpToolsPaid}`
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
      tool.sampleArgs &&
        typeof tool.sampleArgs === "object" &&
        Object.keys(tool.sampleArgs).length > 0,
      `Tool ${tool.name} missing non-empty sampleArgs for Sandbox Explorer`
    );
    assert(
      Boolean(
        tool.snippets?.curl &&
          tool.snippets?.typescript &&
          tool.snippets?.python &&
          tool.snippets?.go &&
          tool.snippets?.mcpJsonRpc &&
          tool.snippets?.cli
      ),
      `Tool ${tool.name} missing one or more code snippets`
    );
  }

  // 3. Validate all 17 local configs match mcp/configs/* byte-for-byte
  const configDir = join(repoRoot, "mcp/configs");
  const expectedConfigFiles = readdirSync(configDir)
    .filter((f) => f.endsWith(".json") || f.endsWith(".toml") || f.endsWith(".yaml"))
    .sort();
  assert(
    expectedConfigFiles.length === 17,
    `Expected 17 local config files in mcp/configs, found ${expectedConfigFiles.length}`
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
    data.meta?.counts?.restPathsTotal === 34,
    `Expected 34 REST v1 paths from docs/openapi-v1.yaml, got ${data.meta?.counts?.restPathsTotal}`
  );
  assert(
    Array.isArray(data.restRoutes) && data.restRoutes.length === 37,
    `Expected 37 REST v1 operations from docs/openapi-v1.yaml, got ${data.restRoutes?.length}`
  );
  assert(
    data.meta?.counts?.restOpsFree === 22 && data.meta?.counts?.restOpsPaid === 15,
    `Expected 22 Free / 15 Paid REST routes, got ${data.meta?.counts?.restOpsFree}/${data.meta?.counts?.restOpsPaid}`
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

  for (const route of data.restRoutes ?? []) {
    const needsSample =
      (route.parameters ?? []).length > 0 || (route.bodyFields ?? []).length > 0;
    const hasSampleBucket = Boolean(
      (route.sampleParams?.path && Object.keys(route.sampleParams.path).length > 0) ||
        (route.sampleParams?.query && Object.keys(route.sampleParams.query).length > 0) ||
        (route.sampleParams?.body && Object.keys(route.sampleParams.body).length > 0)
    );
    assert(
      route.sampleParams &&
        typeof route.sampleParams === "object" &&
        (!needsSample || hasSampleBucket),
      `REST route ${route.id} missing non-empty sampleParams for Sandbox Explorer`
    );
    assert(
      Boolean(
        route.snippets?.curl &&
          route.snippets?.typescript &&
          route.snippets?.python &&
          route.snippets?.go &&
          route.snippets?.mcpJsonRpc &&
          route.snippets?.cli
      ),
      `REST route ${route.id} missing one or more code snippets`
    );
  }
  const searchLawsSample = (data.restRoutes ?? []).find((r) => r.id === "searchLaws");
  const getArticleSample = (data.restRoutes ?? []).find((r) => r.id === "getArticle");
  const wikiSlugSample = (data.restRoutes ?? []).find((r) => r.id === "getWikiTopicBySlug");
  assert(
    Boolean(searchLawsSample?.sampleParams?.body?.query),
    "searchLaws REST route missing sampleParams.body.query"
  );
  assert(
    Boolean(getArticleSample?.sampleParams?.query?.node_uri),
    "getArticle REST route missing sampleParams.query.node_uri"
  );
  assert(
    Boolean(wikiSlugSample?.sampleParams?.path?.slug),
    "getWikiTopicBySlug REST route missing sampleParams.path.slug"
  );

  // 5. Validate raw copied specs & llms.txt / llms-full.txt / favicon.svg parity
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
  const customGptPathCount = Object.keys(parsedCustomGpt.paths ?? {}).length;
  assert(
    customGptPathCount === 14 &&
      customGptPathCount <= 30 &&
      !customGptDist.includes("tenant_org_id"),
    "openapi-custom-gpt.json failed 14-op (<=30) or tenant_org_id check"
  );

  // 5b. Validate site/llms.txt, site/llms-full.txt & site/favicon.svg parity & content
  assert(
    faviconSvg.includes("#0AA06E") &&
      !/<script/i.test(faviconSvg) &&
      !/https?:\/\/(?!www\.w3\.org\/2000\/svg)/i.test(faviconSvg),
    "favicon.svg must contain flat #0AA06E brand mark with zero scripts or external URLs"
  );
  for (const requiredMarker of [
    "https://api.dos.ai/v1/law",
    "https://api.dos.ai/mcp/law",
    "https://luat.app",
    "https://docs.luat.app",
    "@dos.ai/law",
    "dos-law",
    "sdks/go",
    "server.json",
    "17 Local CLI/IDE MCP Configs",
    "skills/",
    "workflows/",
    "docs/",
    "Sandbox Explorer",
    "#einvoice-risk-playground",
    "#tthc-drift-explorer",
    "#regulatory-impact-playground",
    "#statutory-deadline-explorer",
    "#vn-industry-compliance-playground",
  ]) {
    assert(
      llmsTxt.includes(requiredMarker),
      `llms.txt missing required reference: ${requiredMarker}`
    );
  }
  assert(
    llmsFullTxt.includes("Sandbox Explorer") &&
      llmsFullTxt.includes("#einvoice-risk-playground") &&
      llmsFullTxt.includes("#tthc-drift-explorer") &&
      llmsFullTxt.includes("#regulatory-impact-playground") &&
      llmsFullTxt.includes("#statutory-deadline-explorer") &&
      llmsFullTxt.includes("#vn-industry-compliance-playground"),
    "llms-full.txt missing Interactive API & MCP Sandbox Explorer, #einvoice-risk-playground, #tthc-drift-explorer, #regulatory-impact-playground, #statutory-deadline-explorer, or #vn-industry-compliance-playground documentation"
  );
  for (const cfg of data.localConfigs ?? []) {
    assert(
      llmsFullTxt.includes(cfg.fileName),
      `llms-full.txt missing local MCP config documentation for ${cfg.fileName}`
    );
  }
  for (const tool of data.tools ?? []) {
    assert(
      llmsFullTxt.includes(tool.name),
      `llms-full.txt missing MCP tool documentation for ${tool.name}`
    );
  }
  for (const route of data.restRoutes ?? []) {
    assert(
      llmsFullTxt.includes(route.id) && llmsFullTxt.includes(route.fullPath),
      `llms-full.txt missing REST route documentation for ${route.id} (${route.fullPath})`
    );
  }
  if (checkSrcLlms) {
    const srcLlmsPath = join(srcDir, "llms.txt");
    const srcLlmsFullPath = join(srcDir, "llms-full.txt");
    assert(
      existsSync(srcLlmsPath),
      "site/llms.txt missing — run: node scripts/build-docs-site.mjs"
    );
    assert(
      existsSync(srcLlmsFullPath),
      "site/llms-full.txt missing — run: node scripts/build-docs-site.mjs"
    );
    if (existsSync(srcLlmsPath)) {
      assert(
        readFileSync(srcLlmsPath, "utf8") === llmsTxt,
        "site/llms.txt is out of date — run: node scripts/build-docs-site.mjs"
      );
    }
    if (existsSync(srcLlmsFullPath)) {
      assert(
        readFileSync(srcLlmsFullPath, "utf8") === llmsFullTxt,
        "site/llms-full.txt is out of date — run: node scripts/build-docs-site.mjs"
      );
    }
  }

  // 6. Validate raw copied specs (cont.) & zero real secrets across all generated files
  for (const [name, content] of [
    ["index.html", html],
    ["styles.css", css],
    ["app.js", js],
    ["favicon.svg", faviconSvg],
    ["llms.txt", llmsTxt],
    ["llms-full.txt", llmsFullTxt],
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

  // 10. Validate Interactive Playgrounds & Sandbox Explorer
  for (const requiredId of [
    "interactive-tools",
    "sandbox-explorer",
    "sandbox-mode-rest",
    "sandbox-mode-mcp",
    "sandbox-target-select",
    "sandbox-env-prod",
    "sandbox-env-beta",
    "sandbox-params-form",
    "sandbox-params-fields",
    "sandbox-validation-banner",
    "sandbox-evidence-view",
    "sandbox-tab-raw-request",
    "sandbox-tab-raw-response",
    "sandbox-raw-request-output",
    "sandbox-raw-response-output",
    "sandbox-command-tabs",
    "sandbox-command-output",
    "snippet-generator",
    "snippet-mode-rest",
    "snippet-mode-mcp",
    "snippet-target-select",
    "snippet-env-select",
    "snippet-tabs-bar",
    "snippet-code-output",
    "uri-playground",
    "uri-input",
    "uri-inspector-output",
    "template-gov-inspector",
    "tpl-id-input",
    "tpl-id-output",
    "gov-url-input",
    "gov-url-output",
    "hs-fta-inspector",
    "hs-fta-disclaimer",
    "hs-code-input",
    "hs-code-output",
    "hs-regime-select",
    "hs-calc-output",
    "tthc-inspector",
    "tthc-disclaimer",
    "tthc-code-input",
    "tthc-code-output",
    "tthc-url-input",
    "tthc-url-output",
    "contract-playbook-inspector",
    "playbook-disclaimer",
    "playbook-category-select",
    "playbook-as-of-input",
    "playbook-clause-input",
    "playbook-findings-output",
    "playbook-citations-output",
    "bitemporal-timeline-inspector",
    "bitemporal-disclaimer",
    "bitemporal-track-select",
    "bitemporal-as-of-input",
    "bitemporal-date-slider",
    "bitemporal-slider-readout",
    "bitemporal-doc-select",
    "bitemporal-status-announcer",
    "bitemporal-timeline-output",
    "bitemporal-commands-output",
    "api-usage-estimator",
    "usage-planner-disclaimer",
    "usage-planner-seats-input",
    "usage-planner-env-select",
    "usage-planner-client-select",
    "usage-planner-tier-filter",
    "usage-planner-free-only-btn",
    "usage-planner-select-all-btn",
    "usage-planner-clear-all-btn",
    "usage-planner-tools-mount",
    "usage-planner-status-announcer",
    "usage-planner-summary-output",
    "usage-planner-snippets-output",
    "webhook-simulator",
    "webhook-sim-disclaimer",
    "webhook-sim-secret",
    "webhook-sim-timestamp",
    "webhook-sim-now-btn",
    "webhook-sim-skew-input",
    "webhook-sim-delivery-id",
    "webhook-sim-uuid-btn",
    "webhook-sim-url",
    "webhook-sim-body",
    "webhook-sim-status-announcer",
    "webhook-sim-verification-output",
    "webhook-sim-snippet-tabs",
    "webhook-sim-snippets-output",
    "hs-fta-calculator",
    "hs-fta-calc-disclaimer",
    "hs-fta-calc-code-input",
    "hs-fta-calc-clear-btn",
    "hs-fta-calc-regime-select",
    "hs-fta-calc-cif-input",
    "hs-fta-calc-currency-select",
    "hs-fta-calc-fx-input",
    "hs-fta-calc-qty-input",
    "hs-fta-calc-as-of-input",
    "hs-fta-calc-env-select",
    "hs-fta-calc-import-rate-input",
    "hs-fta-calc-sct-rate-input",
    "hs-fta-calc-vat-rate-input",
    "hs-fta-calc-reset-rates-btn",
    "hs-fta-calc-status-announcer",
    "hs-fta-calc-breakdown-output",
    "hs-fta-calc-table-filter-group",
    "hs-fta-calc-comparison-output",
    "hs-fta-calc-snippet-tabs",
    "hs-fta-calc-snippets-output",
    "citation-eval-playground",
    "citation-eval-disclaimer",
    "citation-eval-as-of-input",
    "citation-eval-env-select",
    "citation-eval-answer-input",
    "citation-eval-clear-btn",
    "citation-eval-status-announcer",
    "citation-eval-score-output",
    "citation-eval-citations-output",
    "citation-eval-snippet-tabs",
    "citation-eval-snippets-output",
    "einvoice-risk-playground",
    "einvoice-risk-disclaimer",
    "einvoice-risk-mst-input",
    "einvoice-risk-status-select",
    "einvoice-risk-amount-input",
    "einvoice-risk-payment-select",
    "einvoice-risk-date-input",
    "einvoice-risk-type-select",
    "einvoice-risk-env-select",
    "einvoice-risk-status-announcer",
    "einvoice-risk-gate-output",
    "einvoice-risk-citations-output",
    "einvoice-risk-snippet-tabs",
    "einvoice-risk-snippets-output",
    "tthc-drift-explorer",
    "tthc-drift-disclaimer",
    "tthc-drift-form",
    "tthc-drift-code-input",
    "tthc-drift-as-of-input",
    "tthc-drift-level-select",
    "tthc-drift-env-select",
    "tthc-drift-bases-input",
    "tthc-drift-status-announcer",
    "tthc-drift-summary-output",
    "tthc-drift-bases-output",
    "tthc-drift-snippet-tabs",
    "tthc-drift-snippets-output",
    "regulatory-impact-playground",
    "reg-impact-heading",
    "reg-impact-disclaimer",
    "reg-impact-form",
    "reg-impact-uri-input",
    "reg-impact-date-a-input",
    "reg-impact-date-b-input",
    "reg-impact-entity-type-select",
    "reg-impact-tax-method-select",
    "reg-impact-domains-select",
    "reg-impact-env-select",
    "reg-impact-status-announcer",
    "reg-impact-summary-output",
    "reg-impact-deltas-output",
    "reg-impact-snippet-tabs",
    "reg-impact-snippets-output",
    "statutory-deadline-explorer",
    "stat-cal-heading",
    "stat-cal-disclaimer",
    "stat-cal-form",
    "stat-cal-year-select",
    "stat-cal-entity-select",
    "stat-cal-fye-select",
    "stat-cal-env-select",
    "stat-cal-category-filter",
    "stat-cal-copy-ics-btn",
    "stat-cal-download-ics-btn",
    "stat-cal-status-announcer",
    "stat-cal-summary-output",
    "stat-cal-events-output",
    "stat-cal-snippet-tabs",
    "stat-cal-snippets-output",
    "vn-industry-compliance-playground",
    "vn-ind-heading",
    "vn-ind-disclaimer",
    "vn-ind-domain-tabs",
    "vn-ind-tab-real_estate",
    "vn-ind-tab-fintech_aml",
    "vn-ind-tab-healthcare",
    "vn-ind-tab-ecommerce_tax",
    "vn-ind-domain-panel",
    "vn-ind-form",
    "vn-ind-env-select",
    "vn-ind-status-announcer",
    "vn-ind-result-output",
    "vn-ind-citations-output",
    "vn-ind-snippet-tabs",
    "vn-ind-snippets-output",
    "webhook-playground",
    "wh-secret",
    "wh-timestamp",
    "wh-body",
    "wh-signature-input",
    "wh-tester-output",
    "interactive-walkthroughs",
    "walkthrough-scenario-tabs",
    "walkthrough-panel",
    "walkthrough-step-tabs",
    "walkthrough-run-btn",
    "walkthrough-dryrun-output",
    "walkthrough-link-stackblitz",
    "walkthrough-link-codesandbox",
    "walkthrough-link-playwright",
  ]) {
    assert(
      htmlIds.has(requiredId),
      `index.html missing interactive playground element #${requiredId}`
    );
  }
  assert(
    html.includes("https://docs.luat.app"),
    "index.html must include a prominent link to https://docs.luat.app"
  );
  assert(
    js.includes("renderSandboxExplorer") &&
      js.includes("simulateSandboxExecution") &&
      js.includes("renderWalkthroughs") &&
      js.includes("runWalkthroughDryRun") &&
      js.includes("validateProcedureCodeOrSlug") &&
      js.includes("inspectDvcqgSourceUrl") &&
      js.includes("extractContractCitations") &&
      js.includes("evaluateContractPlaybook") &&
      js.includes("renderContractPlaybookInspector") &&
      js.includes("evaluateBitemporalTimeline") &&
      js.includes("buildBitemporalCommands") &&
      js.includes("renderBitemporalTimelineInspector") &&
      js.includes("getUsagePlannerToolCatalog") &&
      js.includes("evaluateApiUsagePlan") &&
      js.includes("buildUsagePlannerSnippets") &&
      js.includes("renderApiUsageEstimator") &&
      js.includes("WEBHOOK_SIMULATOR_PRESETS") &&
      js.includes("evaluateWebhookSimulation") &&
      js.includes("buildWebhookSimulatorSnippets") &&
      js.includes("renderWebhookSimulator") &&
      js.includes("HS_FTA_CALCULATOR_PRESETS") &&
      js.includes("evaluateHsFtaCalculator") &&
      js.includes("buildHsFtaCalculatorSnippets") &&
      js.includes("renderHsFtaCalculator") &&
      js.includes("CITATION_EVAL_PRESETS") &&
      js.includes("evaluateCitationFaithfulness") &&
      js.includes("buildCitationEvalSnippets") &&
      js.includes("renderCitationEvalPlayground") &&
      js.includes("EINVOICE_RISK_PRESETS") &&
      js.includes("validateVietnamMst") &&
      js.includes("evaluateEinvoiceVendorRisk") &&
      js.includes("buildEinvoiceRiskSnippets") &&
      js.includes("renderEinvoiceRiskPlayground") &&
      js.includes("REG_IMPACT_PRESETS") &&
      js.includes("isConsolidatedLegalDocRef") &&
      js.includes("separateOperativeFromConsolidated") &&
      js.includes("evaluateRegulatoryImpact") &&
      js.includes("buildRegulatoryImpactSnippets") &&
      js.includes("renderRegulatoryImpactPlayground") &&
      js.includes("STAT_CAL_PRESETS") &&
      js.includes("generatePortalStatutorySchedule") &&
      js.includes("serializePortalScheduleToIcs") &&
      js.includes("buildStatutoryCalendarSnippets") &&
      js.includes("renderStatutoryDeadlineExplorer") &&
      js.includes("VN_IND_DOMAIN_TABS") &&
      js.includes("evaluateVnIndustryCompliance") &&
      js.includes("buildVnIndustrySnippets") &&
      js.includes("renderVnIndustryCompliancePlayground") &&
      js.includes("validateIsoDate") &&
      js.includes("renderSnippetGenerator") &&
      js.includes("parseAndValidateCanonicalUri") &&
      js.includes("inspectTemplateId") &&
      js.includes("inspectOfficialGovDownloadUrl") &&
      js.includes("normalizeHsCode") &&
      js.includes("calculateOfflineHsTariff") &&
      js.includes("renderHsFtaInspector") &&
      js.includes("computeBrowserHmacSha256") &&
      js.includes("constantTimeEqual") &&
      js.includes("crypto?.subtle") &&
      js.includes("SHA-256"),
    "app.js missing Sandbox Explorer, Snippet Generator, Canonical URI validator, Template/Gov URL Inspector, or Web Crypto HMAC-SHA256 tester implementation"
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
      const { data } = buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const errors = verifyBuiltDocsSite({ outDir: tempOut, checkSrcLlms: true });
      if (errors.length > 0) {
        console.error("Docs portal build check FAILED:");
        for (const err of errors) {
          console.error(`  - ${err}`);
        }
        process.exit(1);
      }
      console.log(
        `Docs portal check PASSED (${data.meta.counts.mcpToolsTotal} MCP tools, ${data.meta.counts.restOpsTotal} REST ops across ${data.meta.counts.restPathsTotal} paths, ${data.meta.counts.localConfigsTotal} local configs, llms.txt & llms-full.txt in sync, zero external CDNs, zero leaked secrets).`
      );
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
    return;
  }

  const writeLlmsToSrc = opts.outDir === DEFAULT_DIST_DIR;
  const { outDir, data } = buildDocsSite({ outDir: opts.outDir, writeLlmsToSrc });
  const errors = verifyBuiltDocsSite({ outDir, checkSrcLlms: writeLlmsToSrc });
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
