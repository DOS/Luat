(() => {
  "use strict";

  const dataEl = document.getElementById("portal-data");
  if (!dataEl) return;

  let DATA;
  try {
    DATA = JSON.parse(dataEl.textContent || "{}");
  } catch (err) {
    console.error("Failed to parse portal data:", err);
    return;
  }

  const COUNTS = {
    mcpToolsTotal: DATA.meta?.counts?.mcpToolsTotal ?? (DATA.tools?.length || 20),
    mcpToolsFree: DATA.meta?.counts?.mcpToolsFree ?? 15,
    mcpToolsPaid: DATA.meta?.counts?.mcpToolsPaid ?? 5,
    restPathsTotal: DATA.meta?.counts?.restPathsTotal ?? 32,
    restOpsTotal: DATA.meta?.counts?.restOpsTotal ?? (DATA.restRoutes?.length || 35),
    restOpsFree: DATA.meta?.counts?.restOpsFree ?? 20,
    restOpsPaid: DATA.meta?.counts?.restOpsPaid ?? 15,
    localConfigsTotal: DATA.meta?.counts?.localConfigsTotal ?? (DATA.localConfigs?.length || 13),
    customGptOpsTotal: DATA.meta?.counts?.customGptOpsTotal ?? (DATA.customGpt?.operations?.length || 10),
    errorCodesTotal: DATA.meta?.counts?.errorCodesTotal ?? (DATA.errorCodes?.length || 13),
    skillsTotal: DATA.meta?.counts?.skillsTotal ?? 11,
  };
  const MCP_VER = DATA.meta?.mcpProtocolVersion ?? "2025-03-26";

  const I18N = {
    vi: {
      docTitle: `DOS/Luat — Cổng Tài liệu Pháp lý Việt Nam & MCP ${MCP_VER}`,
      skipLink: "Chuyển đến nội dung chính",
      brandSub: "Cổng Tài liệu Nhà phát triển",
      navLabel: "Điều hướng chính",
      navConnectors: "Bộ kết nối AI",
      navMcp: `${COUNTS.mcpToolsTotal} công cụ MCP`,
      navRest: "REST API v1",
      navQuickstart: "Bắt đầu nhanh & SDK",
      navTools: "Sandbox & Công cụ",
      navWalkthroughs: "Hướng dẫn & Cloud Sandbox",
      navArchitecture: "Kiến trúc & Giấy phép",
      langGroupLabel: "Ngôn ngữ hiển thị",
      themeLightAction: "Chế độ sáng",
      themeDarkAction: "Chế độ tối",
      themeToggleAria: "Chuyển giao diện sáng hoặc tối",
      heroTitle: "Hạ tầng Trí tuệ Pháp lý Việt Nam cho Con người & AI Agents",
      heroLead:
        `Tài liệu tương tác song ngữ cho hệ sinh thái mở DOS/Luat: kết nối trực tiếp máy chủ Remote MCP tại api.dos.ai/mcp/law, tra cứu ${COUNTS.mcpToolsTotal} công cụ MCP ${MCP_VER}, ${COUNTS.restOpsTotal} thao tác REST v1 trên ${COUNTS.restPathsTotal} đường dẫn, ${COUNTS.skillsTotal} Agent Skills và cấu hình sẵn cho Claude, ChatGPT, Gemini, Codex, VS Code, Cursor.`,
      ctaLuatApp: "Tra cứu miễn phí trên Luat.app ↗",
      ctaDocsHub: "Tài liệu GitBook (docs.luat.app) ↗",
      ctaBetaLuat: "Thử nghiệm beta.luat.app ↗",
      ctaApiPortal: "Cổng API & MCP luat.app ↗",
      ctaSandbox: "Sandbox API & MCP Offline ↓",
      ctaOpenApi: "Tải OpenAPI v1 (.yaml)",
      ctaCustomGpt: "Tải Custom GPT OpenAPI (.json)",
      ctaLlmsTxt: "llms.txt",
      ctaLlmsFullTxt: "llms-full.txt",
      statMcpLabel: `Công cụ MCP (${COUNTS.mcpToolsFree} Miễn phí · ${COUNTS.mcpToolsPaid} Trả phí)`,
      statRestLabel: `Thao tác REST v1 trên ${COUNTS.restPathsTotal} đường dẫn`,
      statConfigsLabel: "Mẫu cấu hình CLI/IDE sao chép 1 chạm",
      statGptLabel: "Thao tác Custom GPT chỉ đọc",
      connectorsTitle: "1. Kết nối AI Client: Web Remote MCP, CLI/IDE cục bộ & Custom GPT",
      connectorsLead:
        "Phân tách rõ giữa kết nối web trực tiếp (không cần tải mã nguồn GitHub) và các tệp cấu hình dành cho lập trình viên chạy CLI/IDE cục bộ.",
      trackWebTitle: "Hướng A — Remote MCP trực tiếp trên Web (Claude.ai Web/Mobile & ChatGPT Connectors)",
      badgeNoGithub: "● Không cần tải GitHub",
      trackWebDesc:
        "Người dùng phổ thông trên Claude.ai (Web/Mobile) và ChatGPT Connectors kết nối thẳng tới máy chủ Remote MCP được vận hành sẵn. Không cần clone repository hay cài đặt Node/Python cục bộ.",
      trackWebOAuth:
        "Đăng nhập 1 chạm DOS.Me OAuth 2.1: Luồng OAuth 2.1 được quản lý hoàn toàn phía server qua DOS.Me / https://luat.app/api-mcp (hỗ trợ cả Bearer token dos_sk_... khi cấu hình thủ công).",
      copyUrlBtn: "Sao chép URL",
      copyRemoteUrlAria: "Sao chép URL Remote MCP https://api.dos.ai/mcp/law",
      claudeWebCardTitle: "Claude.ai (Web & Mobile)",
      claudeWebCardDesc:
        "Mở Settings → Connectors → Add custom connector → dán https://api.dos.ai/mcp/law và xác thực bằng 1 chạm DOS.Me OAuth 2.1 hoặc API key dos_sk_....",
      chatgptConnCardTitle: "ChatGPT Connectors / Developer Mode",
      chatgptConnCardDesc:
        "Thêm Remote MCP Server với URL https://api.dos.ai/mcp/law (giao thức Streamable HTTP MCP 2025-03-26) và đăng nhập qua DOS.Me OAuth 2.1 phía server.",
      trackLocalTitle: `Hướng B — Cấu hình CLI & IDE cục bộ (${COUNTS.localConfigsTotal} mẫu trực tiếp từ mcp/configs/*)`,
      badgeLocalConfig: `${COUNTS.localConfigsTotal} cấu hình chuẩn`,
      trackLocalDesc:
        "Chọn công cụ lập trình của bạn để xem đúng tệp cấu hình từ mcp/configs/ và lệnh khởi tạo không ghi đè dữ liệu hiện có bằng dos-law-check init.",
      trackGptTitle: "Hướng C — ChatGPT Custom GPT Actions (OpenAPI 3.1.0 rút gọn)",
      badgeReadOnly10: `● ${COUNTS.customGptOpsTotal} thao tác chỉ đọc`,
      trackGptDesc:
        `Dành riêng cho GPT Builder: schema rút gọn từ connectors/chatgpt/openapi-custom-gpt.json với toàn bộ ${COUNTS.customGptOpsTotal} thao tác chỉ đọc (x-openai-isConsequential: false, tuyệt đối không chứa tenant_org_id).`,
      downloadCustomGptBtn: "Tải xuống openapi-custom-gpt.json",
      viewCustomGptBtn: "Mở tệp JSON gốc ↗",
      mcpTitle: `2. Danh mục ${COUNTS.mcpToolsTotal} công cụ MCP (MCP ${MCP_VER})`,
      mcpLead:
        "Được đồng bộ trực tiếp từ mcp/tools.json. Mỗi công cụ trả về EvidencePack gắn chặt Canonical ELI/AKN URI và version_id bất biến.",
      mcpSearchLabel: "Tìm kiếm công cụ MCP (tên, mô tả hoặc tham số)",
      mcpSearchPlaceholder: "Ví dụ: verify_citation, as_of_date, obligations...",
      mcpTierFilterAria: "Lọc theo gói MCP",
      filterAllMcp: `Tất cả (${COUNTS.mcpToolsTotal})`,
      filterFreeMcp: `● Miễn phí (${COUNTS.mcpToolsFree})`,
      filterPaidMcp: `◆ Trả phí / Tenant (${COUNTS.mcpToolsPaid})`,
      restTitle: "3. Trình khám phá REST API v1 (OpenAPI 3.1.0)",
      restLead:
        `Đọc trực tiếp từ docs/openapi-v1.yaml với máy chủ gốc https://api.dos.ai/v1/law. Bao gồm ${COUNTS.restOpsFree} tuyến tra cứu miễn phí và ${COUNTS.restOpsPaid} tuyến tuân thủ, webhook & ghi chú theo tenant trên ${COUNTS.restPathsTotal} đường dẫn.`,
      viewOpenApiBtn: "Xem đặc tả openapi-v1.yaml ↗",
      restSearchLabel: "Tìm tuyến REST v1 (đường dẫn, operationId, mô tả)",
      restSearchPlaceholder: "Ví dụ: /v1/law/effectiveness, /watch/subscriptions, annotations...",
      restTierFilterAria: "Lọc theo gói REST",
      filterAllRest: `Tất cả (${COUNTS.restOpsTotal})`,
      filterFreeRest: `● Miễn phí (${COUNTS.restOpsFree})`,
      filterPaidRest: `◆ Trả phí / Tenant (${COUNTS.restOpsPaid})`,
      restMethodFilterAria: "Lọc theo phương thức HTTP",
      filterMethodAll: "Mọi Method",
      quickstartTitle: "4. Bắt đầu nhanh, SDK, CLI (dos-law-check) & Mã lỗi chuẩn",
      quickstartLead:
        "Cả 5 SDK chính thức — TypeScript (@dos.ai/law), Python (dos-law), Go (sdks/go), PHP (sdks/php) và .NET (sdks/dotnet) — đều không có phụ thuộc runtime bên thứ ba, hỗ trợ REST v1, MCP 2025-03-26, retry 429/503 và xác thực webhook HMAC-SHA256.",
      errorsTitle: `${COUNTS.errorCodesTotal} mã lỗi chuẩn (LawErrorCode) & xử lý HTTP Gateway`,
      errorsLead:
        "Khi gặp 402 Payment Required, 429 Too Many Requests hoặc 503 Service Unavailable, luôn kiểm tra header Retry-After và lưu lại X-Request-Id để đối chiếu.",
      toolsTitle: "5. Sandbox API & MCP + Công cụ thử nghiệm nhanh",
      toolsLead:
        "Chạy 100% cục bộ trên trình duyệt (client-side), tuyệt đối không gửi dữ liệu hay khóa bí mật ra ngoài mạng.",
      sandboxTitle: "Trình mô phỏng Sandbox API & MCP Offline (Interactive API & MCP Sandbox Explorer)",
      badgeOfflineSandbox: "● Offline Sandbox (0 kết nối mạng)",
      sandboxDesc:
        `Thử nghiệm tương tác toàn bộ ${COUNTS.restOpsTotal} tuyến REST v1 và ${COUNTS.mcpToolsTotal} công cụ MCP ${MCP_VER} (kèm initialize & tools/list) ngay trên trình duyệt: kiểm tra cú pháp Canonical URI (vn/...) và ngày ISO (YYYY-MM-DD), xem thẻ EvidencePack trực quan, payload JSON-RPC/HTTP thô và sao chép lệnh chạy thật với $DOS_API_KEY.`,
      sandboxPresetsLabel: "Kịch bản nhanh:",
      sandboxPresetsAria: "Kịch bản Sandbox nhanh",
      sandboxPresetSearch: "POST /search (Hóa đơn 2026)",
      sandboxPresetArticle: "GET /article (NĐ 123 Đ10 K2)",
      sandboxPresetCatalog: "GET /catalog (Danh mục)",
      sandboxPresetVerify: "POST /citations/verify",
      sandboxModeLabel: "Giao thức Sandbox",
      sandboxModeAria: "Chọn giao thức Sandbox",
      sandboxModeRest: `REST API v1 (${COUNTS.restOpsTotal})`,
      sandboxModeMcp: `MCP ${MCP_VER} (${COUNTS.mcpToolsTotal} + 2)`,
      sandboxTargetLabel: "Chọn Route REST hoặc Công cụ / Phương thức MCP",
      sandboxEnvLabel: "Môi trường lệnh sao chép",
      sandboxEnvAria: "Chọn môi trường Gateway",
      sandboxEnvProd: "Prod (api.dos.ai)",
      sandboxEnvBeta: "Beta (beta-api.dos.ai)",
      sandboxParamsHeading: "Tham số đầu vào & Kiểm tra hợp lệ trực tiếp",
      sandboxResetBtn: "Đặt lại mẫu",
      sandboxRunBtn: "Chạy mô phỏng",
      sandboxSecretNoticeTitle: "Không nhập API key thật:",
      sandboxSecretNoticeBody:
        "Sandbox mô phỏng hoàn toàn offline và không chấp nhận khóa dos_sk_... thật. Mọi lệnh sao chép luôn dùng biến môi trường $DOS_API_KEY.",
      sandboxEvidenceHeading: "Thẻ EvidencePack & Kết quả mô phỏng trực quan",
      sandboxOfflineTag: "Mô phỏng 100% cục bộ",
      sandboxJsonHeading: "Payload Request / Response JSON thô",
      sandboxJsonTabsAria: "Chọn xem Request hoặc Response thô",
      sandboxTabRequest: "Raw Request",
      sandboxTabResponse: "Raw Response JSON",
      sandboxCopyReqAria: "Sao chép Raw Request",
      sandboxCopyResAria: "Sao chép Raw Response JSON",
      sandboxCommandsHeading: "Lệnh thực thi sao chép 1 chạm ($DOS_API_KEY)",
      sandboxCmdTabsAria: "Chọn định dạng lệnh thực thi",
      sandboxCopyCmdAria: "Sao chép lệnh Sandbox",
      sandboxCmdNoteProd:
        "Mục tiêu Production: https://api.dos.ai · Dùng biến môi trường $DOS_API_KEY (tuyệt đối không hardcode key).",
      sandboxCmdNoteBeta:
        "Mục tiêu Beta: https://beta-api.dos.ai · Dùng biến môi trường $DOS_API_KEY cho môi trường Beta.",
      sandboxNoParamsNotice: "Thao tác này không yêu cầu tham số đầu vào. Nhấn Chạy mô phỏng hoặc chuyển tab để xem kết quả.",
      sandboxValidBanner: "Tham số hợp lệ — đã cập nhật mô phỏng deterministic offline",
      sandboxInvalidBanner: "Phát hiện lỗi kiểm tra đầu vào — xem LawApiError mô phỏng bên phải",
      sandboxWarnBanner: "Lưu ý kiểm tra cú pháp / ngữ cảnh:",
      sandboxRequiredTag: "Bắt buộc",
      sandboxOptionalTag: "Tùy chọn",
      sandboxBooleanLabel: "Bật tùy chọn này (true)",
      sandboxPackAsOf: "Ngày hiệu lực",
      sandboxPackMode: "Chế độ",
      sandboxPackConfidence: "Độ tin cậy",
      sandboxWarningsHeading: "Cảnh báo từ hệ thống (warnings)",
      sandboxNodeUriLabel: "node_uri",
      sandboxVersionIdLabel: "version_id",
      sandboxValidRangeLabel: "valid_range",
      sandboxOfficialUrlLabel: "Nguồn chính thức",
      sandboxOpenOfficialUrl: "Mở văn bản gốc ↗",
      sandboxOpenEnded: "đang hiệu lực (null)",
      sandboxModsLabel: "Quan hệ sửa đổi / thay thế:",
      sandboxNoEvidence: "Chưa có mục EvidencePack phù hợp với bộ lọc hiện tại.",
      sandboxReqErrEmpty: (k) => `Tham số "${k}" là bắt buộc.`,
      sandboxReqErrSecret: "Phát hiện chuỗi giống khóa dos_sk_... thật — đã chặn và thay bằng $DOS_API_KEY.",
      sandboxErrDateFormat: (k) => `"${k}" phải theo chuẩn ISO YYYY-MM-DD (ví dụ 2026-01-01).`,
      sandboxErrDateCalendar: (k) => `"${k}" không phải ngày dương lịch hợp lệ.`,
      sandboxErrPeriodYm: (k) => `"${k}" phải theo định dạng YYYY-MM (ví dụ 2026-07).`,
      sandboxErrUuid: (k) => `"${k}" phải là UUID hợp lệ (8-4-4-4-12 ký tự hex).`,
      sandboxErrScopeConflict: "Không thể kết hợp scope=\"central\" với province (lỗi 400 phía gateway).",
      sandboxErrSsrf: "webhook_url bắt buộc dùng HTTPS công khai và không được trỏ tới localhost hoặc IP nội bộ (SSRF_BLOCKED).",
      sandboxErrIntRange: (k, min, max) => `"${k}" phải là số nguyên trong khoảng ${min}..${max}.`,
      sandboxErrInteger: (k) => `"${k}" phải là số nguyên hợp lệ (không nhận số thập phân).`,
      sandboxErrObligationsIdentity: "Cần cung cấp entity_profile (chọn entity_type) hoặc entity_profile_id.",
      sandboxWarnDocUriNode: (docUri) => `Trường doc_uri thường dùng URI cấp văn bản (gợi ý: ${docUri}).`,
      sandboxWarnDateOrder: "date_a đang muộn hơn date_b.",
      sandboxMcpInitTitle: "Bắt tay phiên MCP 2025-03-26 (initialize)",
      sandboxMcpInitDesc: "Khởi tạo phiên Streamable HTTP MCP 2025-03-26, thương lượng protocolVersion và nhận Mcp-Session-Id.",
      sandboxMcpListTitle: `Liệt kê toàn bộ ${COUNTS.mcpToolsTotal} công cụ MCP (tools/list)`,
      sandboxMcpListDesc: `Truy vấn danh sách ${COUNTS.mcpToolsTotal} công cụ pháp lý chuẩn từ manifest mcp/tools.json.`,
      sandboxEdgesUnit: "cạnh đồ thị",
      sandboxItemsUnit: "văn bản",
      sandboxToolsUnit: "công cụ",
      snipGenTitle: "Trình tạo mã gọi API & MCP 1 chạm (1-Click Snippet Generator)",
      snipGenDesc:
        `Chọn bất kỳ tuyến REST v1 (${COUNTS.restOpsTotal} thao tác) hoặc công cụ MCP ${MCP_VER} (${COUNTS.mcpToolsTotal} công cụ) để lấy ngay đoạn mã chạy thật cho curl, TypeScript (@dos.ai/law), Python (dos-law), Go (sdks/go) và MCP JSON-RPC.`,
      snipPresetsLabel: "Mẫu phổ biến:",
      snipPresetsAria: "Mẫu Endpoint phổ biến",
      snipModeLabel: "Chế độ giao thức",
      snipModeAria: "Chọn loại giao thức",
      snipModeRest: `REST API v1 (${COUNTS.restOpsTotal})`,
      snipModeMcp: `Công cụ MCP (${COUNTS.mcpToolsTotal})`,
      snipTargetLabel: "Chọn Endpoint hoặc Công cụ MCP",
      snipEnvLabel: "Môi trường Gateway",
      snipEnvProd: "Production (api.dos.ai)",
      snipEnvBeta: "Beta (beta-api.dos.ai)",
      snipCopyAria: "Sao chép đoạn mã vừa tạo",
      snipNoteProd: "Gateway Production: https://api.dos.ai · Dùng chung 1 API key dos_sk_... (cấp tại app.dos.ai).",
      snipNoteBeta: "Gateway Beta: https://beta-api.dos.ai · Dùng chung 1 API key dos_sk_... cho môi trường thử nghiệm.",
      badgeClientOnly: "● 100% Trình duyệt",
      badgeWebCrypto: "● Web Crypto cục bộ",
      uriToolTitle: "Trình kiểm tra & phân tích Canonical ELI/AKN URI",
      uriToolDesc:
        "Kiểm tra cú pháp vn/{doc_type}/{year}/{normalized_number}[/part-...][/ch-...][/sec-...][/art-...][/cl-...][/pt-...][/app-...] theo đúng 15 mã doc_type chuẩn và thứ tự độ sâu tăng dần (part/app < ch < sec < art < cl < pt).",
      uriPresetsLabel: "Mẫu nhanh:",
      uriPresetsAria: "Mẫu Canonical URI nhanh",
      uriPresetClause: "NĐ 123 (Điều 10 Khoản 2)",
      uriPresetLaw: "Luật DN 59 (Điều 10 Khoản 1)",
      uriPresetDoc: "Văn bản gốc (Luật 38/2019)",
      uriPresetInvalid: "Mẫu lỗi thứ tự (cl trước art)",
      uriInputLabel: "Nhập Canonical URI (doc_uri hoặc node_uri)",
      uriInputPlaceholder: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      clearBtn: "Xóa",
      uriComposerSummary: "Ghép URI nhanh & chuẩn hóa số hiệu văn bản (normalizeDocNumber)",
      uriComposeTypeLabel: "Loại văn bản (doc_type)",
      uriComposeYearLabel: "Năm (1900–2199)",
      uriComposeNumLabel: "Số hiệu gốc (tự chuẩn hóa slug)",
      uriComposeChLabel: "Chương (ch-, tùy chọn)",
      uriComposeArtLabel: "Điều (art-, tùy chọn)",
      uriComposeClLabel: "Khoản (cl-, tùy chọn)",
      uriComposePtLabel: "Điểm (pt-, tùy chọn)",
      uriComposeApplyBtn: "Tạo & Kiểm tra URI",
      uriValidDocTitle: "Hợp lệ — Document URI (cấp văn bản)",
      uriValidNodeTitle: "Hợp lệ — Structural Node URI (cấp cấu trúc)",
      uriInvalidTitle: "URI không hợp lệ theo đặc tả Canonical ELI/AKN",
      uriFieldCountry: "Quốc gia",
      uriFieldDocType: "Loại văn bản (doc_type)",
      uriFieldYear: "Năm ban hành",
      uriFieldNumber: "Số hiệu chuẩn hóa",
      uriFieldNodeType: "Loại nút (node_type)",
      uriFieldDocUri: "doc_uri chuẩn",
      uriFieldNodeUri: "node_uri chuẩn",
      uriSegmentsHeading: "Chuỗi phân cấp cấu trúc (tăng dần độ sâu)",
      uriDepthLabel: "Độ sâu",
      uriHintPrefix: "Gợi ý sửa:",
      uriSnippetsTitle: "Mã gọi API / SDK cho URI này",
      tplGovToolTitle: "Trình kiểm tra Mã Biểu mẫu (Template ID) & URL Tải chính thức (.gov.vn)",
      tplGovToolDesc:
        "Kiểm tra offline cú pháp mã biểu mẫu pháp lý (proc: / app: / curated:, dài 5–200 ký tự; curated: dài 9–128 ký tự kèm đường dẫn tải .docx) và xác thực URL tải xuống chính thức của cơ quan nhà nước Việt Nam (chỉ HTTPS, tối đa 2048 ký tự, không userinfo/cổng lạ, tên miền *.gov.vn, vbpl.vn hoặc quochoi.vn).",
      tplIdHeading: "1. Kiểm tra Mã Biểu mẫu (TEMPLATE_ID_RE)",
      tplIdPresetsLabel: "Mẫu nhanh:",
      tplIdPresetsAria: "Mẫu mã biểu mẫu nhanh",
      tplIdPresetProc: "proc: DVCQG",
      tplIdPresetApp: "app: Phụ lục VBQPPL",
      tplIdPresetCurated: "curated: Hợp đồng mẫu",
      tplIdPresetBadPrefix: "Lỗi tiền tố",
      tplIdPresetShort: "Quá ngắn",
      tplIdInputLabel: "Nhập Template ID (proc:..., app:... hoặc curated:...)",
      tplIdInputPlaceholder: "curated:hdld-xac-dinh-thoi-han",
      tplIdValidTitle: "Hợp lệ — Mã biểu mẫu chuẩn v0.23.0",
      tplIdInvalidTitle: "Mã biểu mẫu không hợp lệ",
      tplIdFieldNormalized: "Mã chuẩn hóa (trimmed)",
      tplIdFieldPrefix: "Nguồn tiền tố",
      tplIdFieldSlug: "Định danh biểu mẫu",
      tplIdFieldLength: "Độ dài",
      tplIdFieldDocxPath: "Đường dẫn tải .docx (GET)",
      tplIdPrefixProcDesc: "proc: · Thủ tục hành chính (Cổng Dịch vụ công Quốc gia)",
      tplIdPrefixAppDesc: "app: · Phụ lục văn bản quy phạm pháp luật",
      tplIdPrefixCuratedDesc: "curated: · Hợp đồng mẫu tuyển chọn (hỗ trợ xuất file .docx)",
      tplIdSnippetsTitle: "Lệnh tra cứu nhanh (REST & CLI)",
      tplIdErrEmpty: "Vui lòng nhập Template ID (ví dụ: proc:1.000123-mau-01 hoặc curated:hdld-xac-dinh-thoi-han).",
      tplIdErrLength: (len) => `Độ dài sau khi trim là ${len} ký tự; yêu cầu từ 5 đến 200 ký tự (curated: từ 9 đến 128 ký tự).`,
      tplIdErrFormat: "Phải bắt đầu bằng proc:, app: (chữ/số [A-Za-z0-9._-], tối đa 191 ký tự) hoặc curated: (slug chữ thường [a-z0-9-], dài 9–128 ký tự).",
      tplIdHintFormat: "Ví dụ hợp lệ: proc:1.000123-mau-01, app:vn-nd-2020-123-mau-01 hoặc curated:hdld-xac-dinh-thoi-han",
      govUrlHeading: "2. Kiểm tra URL Tải Chính thức (.gov.vn / vbpl.vn / quochoi.vn)",
      govUrlPresetsLabel: "Mẫu nhanh:",
      govUrlPresetsAria: "Mẫu URL tải chính thức nhanh",
      govUrlPresetDvc: "dichvucong.gov.vn",
      govUrlPresetVbpl: "vbpl.vn",
      govUrlPresetQuochoi: "quochoi.vn",
      govUrlPresetHttp: "Lỗi HTTP",
      govUrlPresetSpoof: "Lỗi tên miền giả",
      govUrlInputLabel: "Nhập URL tải xuống chính thức (HTTPS)",
      govUrlInputPlaceholder: "https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx",
      govUrlValidTitle: "Hợp lệ — URL tải chính thức được phép",
      govUrlInvalidTitle: "URL tải xuống bị từ chối bởi chính sách nguồn chính thức",
      govUrlFieldNormalized: "URL chuẩn hóa (safe)",
      govUrlFieldHostname: "Tên miền (hostname)",
      govUrlFieldMatchedDomain: "Nhóm tên miền tin cậy",
      govUrlFieldPort: "Cổng (port)",
      govUrlFieldLength: "Độ dài",
      govUrlPortDefault: "443 (mặc định HTTPS)",
      govUrlCopyAria: "Sao chép URL tải chính thức đã chuẩn hóa",
      govUrlErrEmpty: "Vui lòng nhập URL tải xuống để kiểm tra.",
      govUrlErrControl: "URL chứa ký tự điều khiển ASCII (0x00–0x1F hoặc 0x7F).",
      govUrlErrWhitespace: "URL không được chứa khoảng trắng bên trong.",
      govUrlErrTooLong: (len) => `Độ dài URL là ${len} ký tự (vượt giới hạn tối đa 2048 ký tự).`,
      govUrlErrParse: "Không thể phân tích cú pháp URL hợp lệ.",
      govUrlErrHttps: "Bắt buộc dùng giao thức https:// (từ chối http:// và các scheme khác).",
      govUrlErrUserinfo: "Không cho phép nhúng thông tin xác thực userinfo (user:pass@) trong URL.",
      govUrlErrPort: (port) => `Không cho phép cổng không mặc định (:${port}); chỉ chấp nhận cổng trống hoặc 443.`,
      govUrlErrHost: (host) => `Tên miền "${host}" không thuộc danh sách nguồn chính thức (*.gov.vn, vbpl.vn, quochoi.vn).`,
      govUrlHintHost: "Chỉ chấp nhận URL HTTPS thuộc *.gov.vn (như dichvucong.gov.vn, anle.toaan.gov.vn), vbpl.vn hoặc quochoi.vn.",
      hsToolTitle: "Trình chuẩn hóa Mã HS & Công cụ Tính thuế FTA Offline (21 Biểu thuế)",
      hsToolDesc:
        "Chuẩn hóa offline Mã HS 2/4/6/8 chữ số (8471.30.20 → 84713020), chọn một trong 21 chế độ thuế XNK & FTA (MFN, NORMAL, EXPORT, VAT, SCT và 16 FTA), ước tính chi phí nhập khẩu (VND) cục bộ và tạo lệnh gọi thật REST / CLI dos-law-check hs / MCP.",
      hsDisclaimerTitle: "Miễn trừ trách nhiệm:",
      hsDisclaimerBody:
        "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.",
      hsNormHeading: "1. Chuẩn hóa & Kiểm tra Mã HS (2/4/6/8 chữ số)",
      hsPresetsLabel: "Mẫu nhanh:",
      hsPresetsAria: "Mẫu Mã HS nhanh",
      hsPresetLaptop: "8471.30.20 (Laptop)",
      hsPresetCoffee: "0901.21.10 (Cà phê)",
      hsPresetSubheading: "847130 (6 số)",
      hsPresetChapter: "09 (Chương 2 số)",
      hsPresetInvalid: "Lỗi 7 chữ số",
      hsCodeInputLabel: "Nhập Mã HS (2, 4, 6 hoặc 8 chữ số; hỗ trợ dấu chấm)",
      hsCodeInputPlaceholder: "8471.30.20",
      hsValidTitle: "Hợp lệ — Mã HS chuẩn Việt Nam",
      hsInvalidTitle: "Mã HS không hợp lệ",
      hsFieldNormalized: "Mã HS chuẩn hóa (digits)",
      hsFieldFormatted: "Định dạng phân nhóm",
      hsFieldLevel: "Cấp độ phân cấp",
      hsFieldChapter: "Chương HS (2 số)",
      hsLevel2: "Cấp 2 · Chương (Chapter)",
      hsLevel4: "Cấp 4 · Nhóm (Heading)",
      hsLevel6: "Cấp 6 · Phân nhóm (Subheading)",
      hsLevel8: "Cấp 8 · Dòng thuế quốc gia (National Tariff Line)",
      hsSnippetsTitle: "Lệnh tra cứu nhanh (REST, CLI & MCP)",
      hsErrEmpty: "Vui lòng nhập Mã HS (ví dụ: 8471.30.20, 09012110, 847130 hoặc 09).",
      hsErrFormat: "Mã HS phải gồm đúng 2, 4, 6 hoặc 8 chữ số (có thể phân tách từng cặp 2 số bằng dấu chấm hoặc khoảng trắng).",
      hsHintFormat: "Ví dụ hợp lệ: 09, 0901, 0901.21, 8471.30.20 hoặc 84713020.",
      hsCalcHeading: "2. Tính thuế XNK & FTA Offline (21 Chế độ Thuế)",
      hsRegimeLabel: "Chế độ thuế (21 biểu thuế chuẩn)",
      hsAsOfLabel: "Ngày hiệu lực (as_of, YYYY-MM-DD)",
      hsCifLabel: "Trị giá CIF",
      hsCurrencyLabel: "Tiền tệ (Currency)",
      hsFxLabel: "Tỷ giá VND/USD (bắt buộc khi USD)",
      hsDutyRateLabel: "Thuế NK minh họa (%)",
      hsSctRateLabel: "Thuế TTĐB minh họa (%)",
      hsVatRateLabel: "Thuế GTGT minh họa (%)",
      hsCalcValidTitle: "Ước tính chi phí nhập khẩu cục bộ (minh họa offline)",
      hsCalcInvalidTitle: "Không thể tính thuế — kiểm tra lại tham số đầu vào",
      hsCalcFieldCifVnd: "Trị giá CIF (VND)",
      hsCalcFieldDutyVnd: "Thuế nhập khẩu (VND)",
      hsCalcFieldSctVnd: "Thuế TTĐB (VND)",
      hsCalcFieldVatVnd: "Thuế GTGT (VND)",
      hsCalcFieldTotalTax: "Tổng tiền thuế (VND)",
      hsCalcFieldLandedCost: "Tổng chi phí nhập khẩu (Landed Cost)",
      hsCalcFieldCoForm: "Mẫu C/O tham khảo",
      hsCalcSnippetTitle: "Lệnh tính thuế chính thức (POST /hs-codes/calculate & CLI)",
      hsCalcNoteOffline: "Lưu ý: Kết quả trên dùng thuế suất bạn nhập để mô phỏng offline. Gọi POST /v1/law/hs-codes/calculate hoặc dos-law-check hs calc để lấy thuế suất chính thức theo Nghị định tại ngày as_of.",
      hsCalcErrHs: "Cần nhập Mã HS hợp lệ (2/4/6/8 chữ số) ở cột bên trái trước khi tính thuế.",
      hsCalcErrCif: "Trị giá CIF phải là số dương lớn hơn 0.",
      hsCalcErrFx: "Khi chọn tiền tệ USD, bắt buộc nhập tỷ giá exchange_rate_vnd > 0.",
      hsCalcErrRate: "Thuế suất minh họa phải là số không âm hợp lệ.",
      hsCalcErrAsOf: "Ngày hiệu lực as_of phải theo định dạng ISO YYYY-MM-DD hợp lệ.",
      tthcToolTitle: "Trình kiểm tra Mã TTHC (DVCQG) & URL Dịch vụ công Offline",
      tthcToolDesc:
        "Kiểm tra offline mã/slug Thủ tục hành chính chuẩn (ProcedureCodeOrSlug: 1–200 ký tự ASCII chữ-số, '.', '_', '-'; chặn '..', dấu gạch chéo & khoảng trắng), xác minh URL nguồn Cổng Dịch vụ công Quốc gia (https://dichvucong.gov.vn/) và tạo lệnh gọi thật REST / CLI dos-law-check procedures.",
      tthcDisclaimerTitle: "Miễn trừ trách nhiệm:",
      tthcDisclaimerBody:
        "Lưu ý: Thông tin Thủ tục hành chính (TTHC), thành phần hồ sơ, lệ phí và cảnh báo độ trễ căn cứ pháp lý chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật hiện hành và nộp hồ sơ trực tiếp tại Cổng Dịch vụ công Quốc gia (https://dichvucong.gov.vn/).",
      tthcCodeHeading: "1. Kiểm tra Mã / Slug TTHC (ProcedureCodeOrSlug)",
      tthcPresetsLabel: "Mẫu nhanh:",
      tthcPresetsAria: "Mẫu Mã TTHC nhanh",
      tthcPresetJsc: "2.002043 (CTCP)",
      tthcPresetTravel: "1.004602 (Lữ hành QT)",
      tthcPresetSlug: "Slug chuẩn",
      tthcPresetInvalid: "Lỗi traversal (..)",
      tthcCodeInputLabel: "Nhập Mã TTHC hoặc Slug (1–200 ký tự ASCII)",
      tthcCodeInputPlaceholder: "2.002043",
      tthcAsOfLabel: "Ngày đối chiếu căn cứ (as_of_date, YYYY-MM-DD)",
      tthcLevelLabel: "Cấp thực hiện (level cho GET /procedures)",
      tthcLevelAll: "Tất cả cấp (all)",
      tthcLevelMinistry: "Cấp Bộ (ministry)",
      tthcLevelProvince: "Cấp Tỉnh/TP (province)",
      tthcLevelWard: "Cấp Xã/Phường (ward)",
      tthcValidTitle: "Hợp lệ — Mã / Slug TTHC chuẩn (ProcedureCodeOrSlug)",
      tthcInvalidTitle: "Mã / Slug TTHC không hợp lệ",
      tthcFieldNormalized: "Giá trị chuẩn hóa (codeOrSlug)",
      tthcFieldKind: "Phân loại",
      tthcKindCode: "Mã TTHC DVCQG (Procedure Code)",
      tthcKindSlug: "Slug TTHC chuẩn (Canonical Slug)",
      tthcFieldLength: "Độ dài (1–200)",
      tthcFieldAsOf: "Ngày đối chiếu (as_of_date)",
      tthcSnippetsTitle: "Lệnh tra cứu nhanh (REST v1 & 7/7 CLI dos-law-check procedures)",
      tthcErrEmpty: "Vui lòng nhập Mã TTHC (ví dụ: 2.002043) hoặc slug chuẩn.",
      tthcErrLength: "Mã hoặc slug TTHC phải dài từ 1 đến 200 ký tự.",
      tthcErrTraversal: "Không cho phép chuỗi '..' hoặc dấu gạch chéo ('/' / '\\\\') để chặn path traversal.",
      tthcErrFormat: "Chỉ chấp nhận 1–200 ký tự ASCII chữ-số, '.', '_', '-' (phải có ít nhất 1 chữ cái hoặc chữ số; không chứa khoảng trắng hay ký tự điều khiển).",
      tthcHintFormat: "Ví dụ hợp lệ: 2.002043, 1.004602, 2.002043.H26 hoặc 2-002043-dang-ky-thanh-lap-cong-ty-co-phan.",
      tthcErrAsOf: "Ngày as_of_date không hợp lệ (cần định dạng ISO YYYY-MM-DD hoặc để trống).",
      tthcUrlHeading: "2. Kiểm tra URL nguồn Cổng DVCQG (https://dichvucong.gov.vn/)",
      tthcUrlPresetsLabel: "Mẫu URL:",
      tthcUrlPresetsAria: "Mẫu URL DVCQG nhanh",
      tthcUrlPresetDetail: "Chi tiết TTHC (2.002043)",
      tthcUrlPresetForm: "Tệp mẫu (.docx)",
      tthcUrlPresetHttp: "Lỗi HTTP",
      tthcUrlPresetSpoof: "Lỗi tên miền giả",
      tthcUrlInputLabel: "Nhập URL nguồn hoặc biểu mẫu DVCQG",
      tthcUrlInputPlaceholder: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
      tthcUrlValidTitle: "Hợp lệ — URL chính thức Cổng Dịch vụ công Quốc gia",
      tthcUrlInvalidTitle: "URL nguồn DVCQG không hợp lệ (bị chặn fail-closed)",
      tthcUrlFieldHost: "Tên miền chính thức",
      tthcUrlFieldProtocol: "Giao thức",
      tthcUrlFieldCodeParam: "Tham số ma_thu_tuc",
      tthcUrlFieldCanonical: "URL chuẩn hóa",
      tthcUrlNoneParam: "(không có)",
      tthcUrlErrEmpty: "Vui lòng nhập URL bắt đầu bằng https://dichvucong.gov.vn/.",
      tthcUrlErrLength: "URL vượt quá giới hạn tối đa 2.048 ký tự hoặc chứa khoảng trắng / ký tự điều khiển.",
      tthcUrlErrParse: "Chuỗi nhập không phải URL hợp lệ.",
      tthcUrlErrHttps: "Bắt buộc dùng giao thức https:// (chặn http:// và các giao thức khác).",
      tthcUrlErrUserinfo: "Không cho phép nhúng thông tin đăng nhập (user:pass@) trong URL.",
      tthcUrlErrPort: (port) => `Không cho phép cổng không mặc định (:${port}); chỉ chấp nhận cổng mặc định hoặc 443.`,
      tthcUrlErrHost: (host) => `Tên miền "${host}" không khớp chính xác dichvucong.gov.vn.`,
      tthcUrlHintHost: "Chỉ chấp nhận URL HTTPS có đúng tên miền dichvucong.gov.vn (https://dichvucong.gov.vn/...).",
      playbookToolTitle: "Playbook Pháp chế Doanh nghiệp & Kiểm tra Trích dẫn Hợp đồng Offline",
      playbookToolDesc:
        "Dán điều khoản hợp đồng thương mại (NDA, SaaS, Cấp phép Game/Tech, Thuế nhà thầu FCT, Bảo vệ dữ liệu cá nhân PDPA, Sở hữu trí tuệ, Trần phạt 8% Luật Thương mại & Trọng tài) để rà soát rủi ro offline, xem gợi ý redline song ngữ Việt–Anh, trích xuất Canonical ELI/AKN URI và tạo lệnh xác minh qua DOS Legal API (POST /v1/law/citations/verify).",
      playbookDisclaimerTitle: "Miễn trừ trách nhiệm:",
      playbookDisclaimerBody:
        "Lưu ý: Kết quả rà soát hợp đồng, phát hiện rủi ro playbook và gợi ý redline chỉ mang tính tham khảo tự động, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức qua DOS Legal API (/citations/verify, /effectiveness) và tham vấn luật sư hoặc chuyên gia thuế có thẩm quyền trước khi ký kết.",
      playbookPresetsLabel: "Điều khoản mẫu:",
      playbookPresetsAria: "Mẫu điều khoản hợp đồng nhanh",
      playbookPresetNda: "NDA (Bảo mật)",
      playbookPresetSaas: "SaaS (Trách nhiệm & Gia hạn)",
      playbookPresetGame: "Game / Tech Licensing",
      playbookPresetFct: "Thuế nhà thầu (FCT)",
      playbookPresetPdpa: "PDPA (Dữ liệu cá nhân)",
      playbookPresetIp: "Sở hữu trí tuệ (IP)",
      playbookPresetPenalty: "Trần phạt 8% & Tòa án",
      playbookCategoryLabel: "Lọc theo nhóm rủi ro (7 lĩnh vực)",
      playbookCatAll: "Tất cả 7 lĩnh vực (all)",
      playbookCatNda: "NDA / Bảo mật (nda)",
      playbookCatSaas: "SaaS / Đám mây (saas)",
      playbookCatLicensing: "Game & Cấp phép xuyên biên giới",
      playbookCatFct: "Thuế nhà thầu FCT (fct_tax)",
      playbookCatPdpa: "Bảo vệ dữ liệu cá nhân (pdpa)",
      playbookCatIp: "Sở hữu trí tuệ (ip_ownership)",
      playbookCatGovLaw: "Luật áp dụng, Trọng tài & Trần phạt 8%",
      playbookAsOfLabel: "Ngày đối chiếu hiệu lực (as_of_date, YYYY-MM-DD)",
      playbookClauseInputLabel: "Dán điều khoản hợp đồng cần rà soát (hỗ trợ Tiếng Việt & Tiếng Anh — xử lý 100% cục bộ)",
      playbookClausePlaceholder: "Dán điều khoản hợp đồng hoặc chọn một mẫu nhanh phía trên...",
      playbookFindingsHeading: "1. Kết quả Rà soát Playbook & Gợi ý Redline",
      playbookCitationsHeading: "2. Kiểm tra Trích dẫn ELI/AKN & Lệnh xác minh API",
      playbookEmptyTitle: "Chưa có nội dung điều khoản để rà soát",
      playbookEmptyDetail: "Dán điều khoản hợp đồng hoặc chọn một trong 7 mẫu nhanh phía trên (NDA, SaaS, Game/Tech, FCT, PDPA, IP, Trần phạt 8%).",
      playbookErrAsOf: "Ngày as_of_date không hợp lệ (cần định dạng ISO YYYY-MM-DD hợp lệ).",
      playbookCleanTitle: "Không phát hiện cờ rủi ro playbook trong phạm vi lọc hiện tại",
      playbookCleanDetail: "Điều khoản không khớp mẫu rủi ro tự động nào, nhưng vẫn cần xác minh trích dẫn pháp lý qua DOS Legal API và luật sư chuyên môn.",
      playbookSummaryFound: (total, high, medium) =>
        `Phát hiện ${total} điểm cần rà soát (${high} mức Cao · ${medium} mức Trung bình)`,
      playbookSevHigh: "CAO",
      playbookSevMedium: "TRUNG BÌNH",
      playbookRedlineLabel: "Đề xuất sửa đổi (Redline):",
      playbookCopyRedline: "Sao chép gợi ý redline",
      playbookStatutoryRefsLabel: "Căn cứ pháp lý tham chiếu (ELI/AKN):",
      playbookCitationsEmpty: "Chưa phát hiện số hiệu văn bản pháp luật Việt Nam hoặc Canonical ELI/AKN URI trong điều khoản.",
      playbookCitationsFound: (count) => `Phát hiện ${count} trích dẫn pháp lý / ELI/AKN URI`,
      playbookCitationSupersededBadge: "ĐÃ HẾT HIỆU LỰC / BỊ THAY THẾ",
      playbookCitationNotYetEffectiveBadge: "CHƯA CÓ HIỆU LỰC TẠI NGÀY ĐỐI CHIẾU",
      playbookCitationInvalidUriBadge: "URI ELI/AKN không hợp lệ",
      playbookCitationValidUriBadge: "ELI/AKN hợp lệ",
      playbookCitationNormalizedUri: "Canonical URI",
      playbookCitationVerifyHeading: "Lệnh xác minh trích dẫn & hiệu lực (REST v1 / CLI)",
      playbookCitationNoteFallback: "Xác minh hiệu lực hiện hành tại ngày as_of_date qua DOS Legal API (/citations/verify & /effectiveness).",
      btToolTitle: "Trực quan hóa Dòng thời gian Pháp lý Song thời điểm (Bitemporal Point-in-Time)",
      btToolDesc:
        "Khám phá đồ thị hiệu lực song thời điểm (Valid Time as_of_date + Ngày ban hành issued_date) hoàn toàn offline cho 3 chuỗi chuyển tiếp pháp luật Việt Nam cốt lõi: Đăng ký doanh nghiệp (01/2021/NĐ-CP → 168/2025/NĐ-CP), Bảo vệ dữ liệu cá nhân (13/2023/NĐ-CP → Luật 91/2025/QH15 + 356/2025/NĐ-CP) và Thuế GTGT / Hóa đơn điện tử (Luật 48/2024/QH15 & NĐ 70/2025/NĐ-CP sửa đổi 123/2020/NĐ-CP), kèm lệnh gọi thật REST (GET /v1/law/as-of, POST /v1/law/effectiveness) và CLI dos-law-check.",
      btDisclaimerTitle: "Miễn trừ trách nhiệm:",
      btDisclaimerBody:
        "Lưu ý: Dòng thời gian hiệu lực song thời điểm (bitemporal) và các mốc chuyển tiếp văn bản chỉ mang tính minh họa kỹ thuật và tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn xác minh hiệu lực chính thức qua DOS Legal API (/v1/law/as-of, /v1/law/effectiveness), Công báo/Cổng văn bản Chính phủ và tham vấn luật sư hoặc chuyên gia thuế có thẩm quyền.",
      btPresetsLabel: "Mốc chuyển tiếp nhanh:",
      btPresetsAria: "Mốc ngày chuyển tiếp pháp lý nhanh",
      btPresetPre2025: "2024-06-01 (Trước 2025)",
      btPresetEinvoice2025: "2025-06-01 (NĐ 70/2025)",
      btPresetPreJul2025: "2025-06-30 (Trước 01/07)",
      btPresetJul2025: "2025-07-01 (NĐ 168 & GTGT 48)",
      btPresetPre2026: "2025-12-31 (Trước PDPL)",
      btPresetPdpl2026: "2026-01-01 (Luật 91 & NĐ 356)",
      btPresetBaseline2026: "2026-12-24 (Hiện hành)",
      btTrackLabel: "Chọn chuỗi chuyển tiếp pháp lý (3 lĩnh vực)",
      btTrackAll: "Tất cả 3 chuỗi (9 văn bản)",
      btTrackEnterprise: "Đăng ký doanh nghiệp (01/2021 → 168/2025)",
      btTrackPdpa: "Bảo vệ dữ liệu cá nhân (13/2023 → 91/2025 + 356/2025)",
      btTrackVat: "Thuế GTGT & Hóa đơn ĐT (48/2024 & 70/2025)",
      btAsOfLabel: "Ngày kiểm tra hiệu lực (as_of_date, YYYY-MM-DD)",
      btDocSelectLabel: "Văn bản mục tiêu cho lệnh API / CLI",
      btSliderLabel: "Thanh trượt thời điểm hiệu lực (2021-01-01 → 2026-12-31)",
      btTimelineHeading: "1. Trạng thái Hiệu lực & Đồ thị Chuyển tiếp theo Thời điểm",
      btCommandsHeading: "2. Lệnh xác minh REST v1 & CLI (Shell-Escaped)",
      btErrAsOf: "Ngày as_of_date không hợp lệ (cần định dạng ISO YYYY-MM-DD hợp lệ).",
      btSummaryCounts: (effective, amended, expired, notYet, asOf) =>
        `Tại ngày ${asOf}: ${effective} đang hiệu lực · ${amended} đã sửa đổi · ${expired} hết hiệu lực · ${notYet} chưa có hiệu lực`,
      btStatusEffective: "Đang hiệu lực (effective)",
      btStatusAmended: "Đã sửa đổi (amended)",
      btStatusExpired: "Hết hiệu lực (expired)",
      btStatusNotYetEffective: "Chưa có hiệu lực (not_yet_effective)",
      btPhaseNotYetIssued: "Chưa ban hành (trước issued_date)",
      btPhaseIssuedPending: "Đã ban hành · Chờ ngày hiệu lực",
      btPhaseInForce: "Đang thi hành (theo mốc đã lập mô hình)",
      btPhaseInForceAmended: "Đang thi hành (có sửa đổi, bổ sung)",
      btPhaseSupersededExpired: "Đã bị thay thế / hết hiệu lực",
      btFieldIssued: "Ngày ban hành (issued_date)",
      btFieldValidRange: "Khoảng hiệu lực (valid_range)",
      btFieldPhase: "Pha song thời điểm (Bitemporal)",
      btFieldCanonicalUri: "Canonical ELI/AKN URI",
      btFieldStatus: "Trạng thái hiệu lực",
      btTransitionCutoff: (date) => `Mốc chuyển tiếp: ${date}`,
      btRelationLabel: "Cạnh đồ thị:",
      btInspectDocBtn: "Chọn xem lệnh API / CLI",
      btTthcDriftAlert: (procCode, replacedBy) =>
        `Cảnh báo độ trễ TTHC (#545): Thủ tục DVCQG ${procCode} còn dẫn chiếu văn bản này đã hết hiệu lực — đã bị thay thế bởi ${replacedBy}.`,
      btCmdPanelSummary: (docNumber, statusLabel, asOf) =>
        `${docNumber} tại ${asOf}: ${statusLabel}`,
      btCmdCopyHeading: "Lệnh curl REST v1 (GET /v1/law/as-of & POST /v1/law/effectiveness) & CLI dos-law-check",
      btCmdNote:
        "Tất cả tham số đã được escape an toàn cho shell POSIX và mã hóa URI; truyền khóa thật qua biến môi trường $DOS_API_KEY.",
      btOutsideSliderRange: (date, min, max) =>
        `Ngày ${date} nằm ngoài phạm vi hiển thị thanh trượt (${min}..${max}); trạng thái hiệu lực vẫn được tính chính xác theo ${date}.`,
      btPresent: "Hiện nay (∞)",
      btBarAriaLabel: (docNumber, validFrom, validTo, statusLabel) =>
        `${docNumber}, hiệu lực từ ${validFrom} đến ${validTo}, trạng thái: ${statusLabel}`,
      usageToolTitle: "Trình lập kế hoạch Sử dụng 22 Công cụ MCP & API (Miễn phí vs Trả phí)",
      usageToolDesc:
        "Phân loại lưu lượng hàng tháng trên toàn bộ 22 công cụ MCP (danh mục công cụ đồng bộ từ mcp/tools.json; phân tầng 17 Miễn phí vs 5 Trả phí theo chính sách cổng) theo nhóm nghiệp vụ tra cứu luật, kiểm chứng trích dẫn, biểu thuế HS/FTA, thủ tục hành chính TTHC và rủi ro doanh nghiệp/hóa đơn MST, đồng thời sinh sẵn đoạn mã thiết lập SDK/MCP và lệnh kiểm tra quyền hạn.",
      usageDisclaimerTitle: "Miễn trừ trách nhiệm:",
      usageDisclaimerBody:
        "Lưu ý: Công cụ lập kế hoạch sử dụng API & 22 công cụ MCP này chỉ phục vụ ước lượng kỹ thuật về khối lượng gọi và phân loại tầng Miễn phí / Trả phí — không phải báo giá thương mại, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Xem gói dịch vụ và biểu giá chính thức cập nhật trực tiếp tại https://luat.app và https://dos.ai.",
      usagePresetsLabel: "Hồ sơ quy trình mẫu:",
      usagePresetsAria: "Hồ sơ quy trình sử dụng API và MCP mẫu",
      usagePresetSolo: "Tra cứu cá nhân (100% Miễn phí)",
      usagePresetImportExport: "XNK · HS/FTA & TTHC (Miễn phí)",
      usagePresetLawFirm: "Văn phòng Luật / Pháp chế (Trả phí)",
      usagePresetAccounting: "Kế toán · Thuế · ERP MST (Trả phí)",
      usagePresetAiAgent: "AI Agent / SaaS Full-Stack (22 công cụ)",
      usageSeatsLabel: "Số nhân sự / AI Agent hoạt động (1–10.000)",
      usageEnvLabel: "Môi trường máy chủ đích",
      usageEnvProd: "Production (api.dos.ai)",
      usageEnvBeta: "Beta (beta-api.dos.ai)",
      usageClientLabel: "Định dạng đoạn mã thiết lập",
      usageClientCurl: "curl (REST Entitlements + MCP JSON-RPC)",
      usageClientCli: "CLI (dos-law-check doctor & mcp-test)",
      usageClientTs: "TypeScript SDK (@dos.ai/law)",
      usageClientPy: "Python SDK (dos-law)",
      usageClientMcpJson: "Cấu hình Remote MCP (.mcp.json)",
      usageTierFilterLabel: "Lọc danh sách 22 công cụ MCP",
      usageFilterAll: "Tất cả 22 công cụ (17 Miễn phí · 5 Trả phí)",
      usageFilterFree: "Chỉ 17 công cụ Miễn phí (Free Tier)",
      usageFilterPaid: "Chỉ 5 công cụ Trả phí (Paid / Tenant)",
      usageBulkLabel: "Chọn nhanh công cụ:",
      usageBulkAria: "Thao tác chọn nhanh công cụ MCP",
      usageBtnFreeOnly: "Chỉ bật 17 công cụ Miễn phí",
      usageBtnSelectAll: "Bật toàn bộ 22 công cụ",
      usageBtnClearAll: "Bỏ chọn tất cả",
      usageSummaryHeading: "1. Phân loại Miễn phí vs Trả phí & Ước lượng Khối lượng Tháng",
      usageSnippetsHeading: "2. Đoạn mã Thiết lập SDK / MCP & Kiểm tra Quyền (Shell-Escaped)",
      usageCallsPerSeatLabel: "Lượt/tháng/người",
      usageCallsInputAria: (toolName) => `Số lượt gọi hàng tháng trên mỗi nhân sự cho công cụ ${toolName}`,
      usageGroupSubtotal: (activeCount, totalCount, monthlyCalls) =>
        `${activeCount}/${totalCount} bật · ${monthlyCalls} lượt/tháng`,
      usageErrSeats: "Số nhân sự / AI Agent phải là số nguyên từ 1 đến 10.000.",
      usageErrCalls: (toolName) =>
        `Số lượt gọi hàng tháng cho công cụ ${toolName} phải là số nguyên từ 0 đến 10.000.000.`,
      usageTierBannerNone:
        "Chưa bật công cụ nào — hãy chọn ít nhất 1 công cụ MCP hoặc hồ sơ quy trình mẫu ở trên.",
      usageTierBannerFree: (activeFree, totalFree, monthlyCalls) =>
        `Toàn bộ ${activeFree}/${totalFree} công cụ đã chọn thuộc tầng Miễn phí (${monthlyCalls} lượt/tháng, 0 lượt Trả phí) — lưu lượng chịu giới hạn RPM/ngày của gói Miễn phí, kiểm tra hạn mức thực tế qua GET /v1/law/entitlements.`,
      usageTierBannerPaid: (activePaid, totalPaid, monthlyCalls) =>
        `Cần Gói Trả phí / Tenant: đang dùng ${activePaid}/${totalPaid} công cụ Trả phí trong tổng số ${monthlyCalls} lượt/tháng.`,
      usageBadgeTierNone: "Chưa chọn",
      usageBadgeTierFree: "● Gói Miễn phí",
      usageBadgeTierPaid: "◆ Gói Trả phí / Tenant",
      usageWriteRoleAlert:
        "Lưu ý phân quyền ghi: Quy trình có bật công cụ subscribe_changes (đăng ký webhook Legal Watch HTTPS ký HMAC-SHA256) — yêu cầu gói Trả phí/Tenant và vai trò thành viên tổ chức có quyền ghi (không phải viewer). tenant_org_id luôn được gắn phía server.",
      usageKpiToolsLabel: "Công cụ MCP đang bật",
      usageKpiToolsValue: (active, total, freeActive, freeTotal, paidActive, paidTotal) =>
        `${active}/${total} (Miễn phí ${freeActive}/${freeTotal} · Trả phí ${paidActive}/${paidTotal})`,
      usageKpiMonthlyLabel: "Tổng lưu lượng ước tính / tháng",
      usageKpiMonthlyValue: (totalCalls, seats) => `${totalCalls} lượt (${seats} nhân sự/agent)`,
      usageKpiSplitLabel: "Tỷ lệ lượt Miễn phí / Trả phí",
      usageKpiSplitValue: (freeCalls, freePct, paidCalls, paidPct) =>
        `${freeCalls} (${freePct}%) · ${paidCalls} (${paidPct}%)`,
      usageKpiDailyLabel: "Trung bình ngày (~30 ngày)",
      usageKpiDailyValue: (dailyAvg) => `${dailyAvg} lượt/ngày`,
      usageBarAriaLabel: (freePct, paidPct, freeCalls, paidCalls) =>
        `Tỷ lệ lưu lượng: ${freePct}% Miễn phí (${freeCalls} lượt), ${paidPct}% Trả phí (${paidCalls} lượt)`,
      usageBarLegend: (freePct, paidPct) => `Miễn phí: ${freePct}% · Trả phí: ${paidPct}%`,
      usageTableCaption: "Phân bổ lưu lượng hàng tháng theo 7 nhóm nghiệp vụ (22 công cụ MCP)",
      usageColWorkflow: "Nhóm nghiệp vụ",
      usageColTier: "Tầng",
      usageColTools: "Công cụ bật",
      usageColMonthly: "Lượt/tháng",
      usageColShare: "Tỷ trọng",
      usagePricingTitle: "Biểu giá & Hạn mức trực tiếp (Không hiển thị giá ước tính cứng):",
      usagePricingBody:
        "Cổng tài liệu này không ước lượng hoặc tự tính mức phí cố định theo tiền tệ. Để xem gói thương mại, hạn mức RPM/ngày và quyền MST Watchlist hiện hành, vui lòng tra cứu trực tiếp trên trang chính thức hoặc gọi GET /v1/law/entitlements (miễn phí).",
      usageLinkLuatApp: "Xem gói dịch vụ trên Luat.app ↗",
      usageLinkApiMcp: "Cổng API & MCP (luat.app/api-mcp) ↗",
      usageLinkDosAi: "Nền tảng DOS.AI (dos.ai) ↗",
      usageSnippetSummary: (clientLabel, envHost, activeCount) =>
        `${clientLabel} · ${envHost} · ${activeCount} công cụ MCP đang bật`,
      usageSnippetCopyHeading: "Đoạn mã thiết lập & kiểm tra quyền sẵn sàng sao chép",
      usageSnippetNote:
        "Tất cả tham số shell đã được escape bằng dấu nháy đơn POSIX; luôn truyền khóa qua biến môi trường $DOS_API_KEY và không bao giờ nhúng khóa thật vào mã nguồn.",
      usageSnippetEmpty: "Chọn ít nhất 1 công cụ MCP để sinh đoạn mã thiết lập tương ứng.",
      usageAnnounceUpdated: (activeTools, totalTools, totalMonthly, tierLabel) =>
        `Đã cập nhật kế hoạch: ${activeTools}/${totalTools} công cụ MCP, ${totalMonthly} lượt/tháng, khuyến nghị: ${tierLabel}.`,
      usageMutatingChip: "Ghi (Write)",
      whsimTitle: "Trình mô phỏng Webhook Legal Watch & Kiểm thử Payload HMAC-SHA256",
      whsimDesc:
        "Mô phỏng 100% trên trình duyệt (0 kết nối mạng) toàn bộ 4 biến thể sự kiện chuẩn trong specs/webhook-events.schema.json — gồm sửa đổi văn bản (legal.document.amended), bãi bỏ/thay thế văn bản (legal.document.repealed · #545 Nghị định 01/2021/NĐ-CP → 168/2025/NĐ-CP), cảnh báo rủi ro hóa đơn MST (business.risk.detected → HOLD) và khôi phục trạng thái thuế (business.status.changed → REVIEW_VENDOR) — kèm ký & kiểm chứng Web Crypto HMAC-SHA256, mô phỏng 4 kịch bản lỗi/chống phát lại và mã receiver sẵn sàng sao chép.",
      whsimDisclaimerTitle: "Miễn trừ trách nhiệm & Cảnh báo bảo mật:",
      whsimDisclaimerBody:
        "Chỉ dùng để kiểm thử kỹ thuật cục bộ trên trình duyệt — không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Tuyệt đối không dán webhook secret thật hoặc API key thật; khóa mặc định whsec_demo_local_only_not_for_prod chỉ phục vụ mô phỏng cục bộ (0 kết nối mạng).",
      whsimEventPresetsLabel: "4 biến thể sự kiện chuẩn:",
      whsimEventPresetsAria: "Chọn biến thể sự kiện Webhook Legal Watch",
      whsimPresetAmended: "1. legal.document.amended (Thuế GTGT / HĐĐT)",
      whsimPresetRepealed: "2. legal.document.repealed (#545: 01/2021 → 168/2025)",
      whsimPresetRisk: "3. business.risk.detected (Fail-Closed HOLD)",
      whsimPresetStatus: "4. business.status.changed (Khôi phục → REVIEW_VENDOR)",
      whsimModePresetsLabel: "Kịch bản kiểm chứng receiver:",
      whsimModePresetsAria: "Chọn kịch bản kiểm thử thành công hoặc lỗi webhook",
      whsimModeValid: "Hợp lệ (200 OK)",
      whsimModeReplay: "Lệch đồng hồ >300s (401 Replay Rejected)",
      whsimModeTampered: "Sửa đổi Body (401 Signature Mismatch)",
      whsimModeDuplicate: "Trùng delivery_id (200 Idempotent Deduplicated)",
      whsimSecretLabel: "Demo Signing Secret (chỉ dùng cục bộ, ≥16 ký tự)",
      whsimTimestampLabel: "X-DOS-Legal-Timestamp gốc (Unix seconds)",
      whsimNowBtn: "Hiện tại",
      whsimSkewLabel: "Độ lệch đồng hồ mô phỏng (giây, cửa sổ ±300s)",
      whsimDeliveryIdLabel: "X-DOS-Legal-Delivery-Id (UUID chống xử lý trùng)",
      whsimNewUuidBtn: "UUID mới",
      whsimUrlLabel: "URL Receiver cục bộ cho lệnh curl",
      whsimBodyLabel: "Raw UTF-8 JSON Body (ký trên đúng chuỗi byte gốc trước khi parse)",
      whsimVerificationHeading: "1. Ký Web Crypto HMAC-SHA256 & Kiểm chứng Receiver 4 bước",
      whsimSnippetsHeading: "2. Lệnh curl (Shell-Escaped) & Mẫu Receiver Sẵn sàng Tích hợp",
      whsimSnippetTabsAria: "Chọn định dạng mã receiver webhook",
      whsimTabCurl: "curl",
      whsimTabNode: "Node / TS",
      whsimTabPython: "Python",
      whsimTabGo: "Go",
      whsimTabErp: "ERP Gate",
      whsimTabJiraLinear: "Jira / Linear",
      whsimSubtleUnavailableTitle: "Trình duyệt chưa bật Web Crypto API (crypto.subtle)",
      whsimSubtleUnavailableBody:
        "window.crypto.subtle yêu cầu ngữ cảnh bảo mật (HTTPS hoặc http://localhost). Mở trang qua HTTPS/localhost hoặc dùng CLI dos-law-check webhook-send.",
      whsimBlockedTitle: "Đầu vào không hợp lệ — đã dừng ký & sinh lệnh an toàn (fail-closed)",
      whsimErrSecretEmpty: "INVALID_SECRET: cần nhập demo secret không rỗng.",
      whsimErrTimestampInvalid: "INVALID_TIMESTAMP: timestamp phải là số nguyên Unix dương (giây).",
      whsimErrSkewInvalid: "INVALID_SKEW: độ lệch đồng hồ phải là số nguyên trong khoảng -86400..86400 giây.",
      whsimErrDeliveryIdInvalid: "INVALID_DELIVERY_ID: X-DOS-Legal-Delivery-Id phải đúng định dạng UUID.",
      whsimErrUrlInvalid: "INVALID_URL: URL receiver cho lệnh curl phải là http:// hoặc https:// hợp lệ (không chứa ký tự điều khiển).",
      whsimSecretShortWarn: (len) =>
        `Cảnh báo: secret thử nghiệm chỉ có ${len} ký tự; SDK chính thức yêu cầu tối thiểu 16 ký tự.`,
      whsimDemoSecretNote:
        "Đang dùng khóa demo cục bộ whsec_demo_local_only_not_for_prod (không dùng cho môi trường thật).",
      whsimOutcomeValidTitle: "200 OK — Đã xác thực HMAC-SHA256 & xử lý sự kiện",
      whsimOutcomeReplayTitle: "401 Unauthorized — Từ chối phát lại (WEBHOOK_REPLAY_EXPIRED)",
      whsimOutcomeTamperedTitle: "401 Unauthorized — Sai chữ ký do sửa đổi Body (WEBHOOK_SIGNATURE_INVALID)",
      whsimOutcomeDuplicateTitle: "200 OK — Đã chống trùng lũy đẳng (Idempotent Deduplicated)",
      whsimOutcomeInvalidJsonTitle: "400 Bad Request — Chữ ký HMAC hợp lệ nhưng Payload không phải JSON (invalid_json)",
      whsimStep1Title: "Bước 1 · Định dạng Secret & Header",
      whsimStep2Title: "Bước 2 · Cửa sổ chống phát lại (±300s)",
      whsimStep3Title: "Bước 3 · Đối chiếu HMAC-SHA256 Constant-Time",
      whsimStep4Title: "Bước 4 · Chống xử lý trùng (Idempotency Cache)",
      whsimStep1Pass: (secretLen) => `Đạt: secret ${secretLen} ký tự, timestamp nguyên dương, UUID delivery_id hợp lệ, tiền tố v1=64-hex.`,
      whsimStep1WarnShort: (secretLen) => `Cảnh báo: secret chỉ dài ${secretLen} ký tự (< 16 ký tự tối thiểu trên SDK production).`,
      whsimStep2Pass: (skew, iso) => `Đạt: độ lệch ${skew}s nằm trong cửa sổ ±300s · UTC: ${iso}`,
      whsimStep2Fail: (absSkew, iso) => `Từ chối (401 WEBHOOK_REPLAY_EXPIRED): |độ lệch| = ${absSkew}s > 300s · UTC: ${iso}`,
      whsimStep3Pass: "Đạt: chữ ký header khớp tuyệt đối (constant-time) với HMAC-SHA256(secret, '<timestamp>.<raw_body>').",
      whsimStep3Fail: "Từ chối (401 WEBHOOK_SIGNATURE_INVALID): raw body trên đường truyền đã bị thay đổi sau khi ký.",
      whsimStep4Fresh: (id) => `Mới: delivery_id ${id} chưa tồn tại trong bộ nhớ đệm — thực thi nghiệp vụ rồi mới đánh dấu đã xử lý.`,
      whsimStep4Duplicate: (id) => `Trùng lặp (200 OK): delivery_id ${id} đã được xử lý trước đó — bỏ qua tác vụ phụ để tránh tạo trùng cảnh báo/phiếu.`,
      whsimStep4Skipped:
        "Đã dừng (fail-closed): yêu cầu chưa vượt qua xác thực chống phát lại / HMAC-SHA256 (HTTP 401) nên không đọc hoặc ghi vào bộ nhớ đệm idempotency.",
      whsimStep4InvalidJson:
        "Từ chối (400 invalid_json): chữ ký HMAC-SHA256 trên raw bytes đã ĐẠT, nhưng JSON.parse thất bại — receiver trả HTTP 400 invalid_json trước khi ghi delivery_id vào bộ nhớ đệm idempotency.",
      whsimTamperNote: (desc) => `Biến đổi mô phỏng trên đường truyền: ${desc}`,
      whsimSignedSigLabel: "Header gửi đi (ký trên body gốc):",
      whsimWireSigLabel: "Receiver tính lại (trên body đã sửa):",
      whsimHeadersHeading: "Header gửi đi (Sao chép 1 chạm)",
      whsimPayloadHeading: "Tóm tắt Payload & Định tuyến Receiver",
      whsimPayloadBytesLabel: "Kích thước UTF-8 (wire)",
      whsimPayloadEventLabel: "event_type (schema)",
      whsimPayloadSubjectLabel: "Đối tượng (URI / MST)",
      whsimPayloadActionLabel: "Định tuyến nghiệp vụ",
      whsimJsonValid: (bytes) => `JSON hợp lệ · ${bytes} bytes UTF-8`,
      whsimJsonInvalid: (bytes) => `Raw text (chưa phải JSON) · ${bytes} bytes UTF-8`,
      whsimReceiverResponseHeading: "Phản hồi HTTP dự kiến từ Receiver",
      whsimStarterLinksHeading: "Liên kết mã mẫu receiver chính thức trên GitHub:",
      whsimSnippetBlocked: "Sửa các lỗi đầu vào ở trên để sinh lệnh curl và mã receiver an toàn.",
      whsimSnippetNote:
        "Lệnh curl đã escape dấu nháy đơn POSIX cho URL, header và raw body; luôn đọc DOS_LEGAL_WEBHOOK_SECRET từ biến môi trường.",
      whsimAnnounceResult: (httpStatus, code, eventType) =>
        `Mô phỏng webhook hoàn tất: HTTP ${httpStatus} (${code}) cho sự kiện ${eventType}.`,
      whsimLinkNode: "Node / TypeScript Receiver ↗",
      whsimLinkPython: "Python Receiver ↗",
      whsimLinkGo: "Go SDK Webhooks ↗",
      whsimLinkErp: "ERP MISA/Bravo & Odoo ↗",
      whsimLinkWorkflow: "n8n / Make Workflow ↗",
      whsimLinkSchema: "webhook-events.schema.json ↗",
      whToolTitle: "Trình ký & kiểm chứng Webhook HMAC-SHA256 (Web Crypto)",
      whWarningTitle: "Cảnh báo bảo mật:",
      whWarningBody:
        "Chỉ dùng secret thử nghiệm — chạy 100% trên trình duyệt, không gửi dữ liệu ra ngoài. Tuyệt đối không dán webhook secret thật hoặc API key thật vào công cụ này.",
      whPresetsLabel: "Payload mẫu:",
      whPresetsAria: "Mẫu payload webhook",
      whPresetAmended: "legal.document.amended",
      whPresetGolden: "Vector chuẩn (UTF-8)",
      whPresetPublished: "legal.document.published",
      whSecretLabel: "Test Secret (tối thiểu 16 ký tự)",
      whTimestampLabel: "X-DOS-Legal-Timestamp (Unix seconds)",
      whNowBtn: "Hiện tại (Now)",
      whBodyLabel: "Raw JSON Body (UTF-8 nguyên bản trước khi parse)",
      whSigInputLabel: "X-DOS-Legal-Signature cần kiểm chứng (tùy chọn)",
      whSigInputPlaceholder: "v1=...",
      whFillSigBtn: "Dùng chữ ký vừa tính",
      whSubtleUnavailableTitle: "Trình duyệt chưa bật Web Crypto API (crypto.subtle)",
      whSubtleUnavailableBody:
        "window.crypto.subtle chỉ khả dụng trong ngữ cảnh bảo mật (HTTPS hoặc http://localhost). Hãy mở trang qua HTTPS/localhost hoặc dùng CLI `dos-law-check webhook-send`.",
      whComputedPassTitle: "Đã tính chữ ký HMAC-SHA256 cục bộ qua Web Crypto",
      whComputedBlockedTitle: "Chưa thể tính chữ ký — hãy sửa lỗi đầu vào",
      whSecretTooShort: (len) => `Secret thử nghiệm mới có ${len} ký tự; SDK yêu cầu tối thiểu 16 ký tự.`,
      whSecretEmpty: "Vui lòng nhập test secret để tính HMAC-SHA256.",
      whTimestampInvalid: "Timestamp phải là số nguyên Unix dương (giây).",
      whReplayPass: (skew) => `Hợp lệ trong cửa sổ chống phát lại ±300s (độ lệch: ${skew}s)`,
      whReplayExpired: (skew) => `WEBHOOK_REPLAY_EXPIRED: độ lệch ${skew}s vượt quá cửa sổ ±300s`,
      whJsonValid: (bytes) => `JSON hợp lệ · ${bytes} bytes UTF-8`,
      whJsonInvalid: (bytes) => `Raw text (chưa phải JSON hợp lệ) · ${bytes} bytes UTF-8 — vẫn ký nguyên văn theo raw bytes`,
      whHeadersHeading: "Header sinh ra (sao chép 1 chạm)",
      whVerifyHeading: "Kết quả đối chiếu chữ ký constant-time",
      whVerifyMatch: "KHỚP CHÍNH XÁC — Constant-time verification ĐẠT",
      whVerifyMatchExpired: "Chữ ký HMAC khớp nhưng Timestamp đã quá hạn ±300s (WEBHOOK_REPLAY_EXPIRED)",
      whVerifyMismatch: "KHÔNG KHỚP (WEBHOOK_SIGNATURE_INVALID) — chữ ký không khớp với <timestamp>.<raw_body>",
      whVerifyBadPrefix: "WEBHOOK_SIGNATURE_INVALID — chữ ký phải bắt đầu bằng tiền tố v1=",
      whVerifyBadHex: "WEBHOOK_SIGNATURE_INVALID — phần sau v1= phải gồm đúng 64 ký tự hex thường (0-9a-f)",
      whCurlHeading: "Lệnh curl kiểm thử local receiver",
      walkthroughsTitle: "6. Hướng dẫn Tương tác & Khởi chạy Cloud Sandbox",
      walkthroughsLead:
        "5 kịch bản từng bước song ngữ kèm mô phỏng cục bộ an toàn (không gọi endpoint trả phí, không rò rỉ khóa bí mật) và liên kết mở nhanh 1 chạm trên StackBlitz, CodeSandbox & kịch bản Playwright.",
      walkthroughsCardHeading: "Chọn kịch bản tích hợp (5 kịch bản Cloud Sandbox & Playwright)",
      wtOfflineBadge: "● Mô phỏng Dry-Run an toàn (0 kết nối mạng)",
      wtScenarioTabsAria: "Chọn kịch bản hướng dẫn tương tác",
      wtTabLegalSearch: "1. Legal Search & Catalog Degraded",
      wtTabWebhook: "2. HMAC-SHA256 Webhook & Replay Guard",
      wtTabMcpInspector: `3. MCP 2025-03-26 Inspector (${COUNTS.mcpToolsTotal} Tools)`,
      wtTabTemplatesVbhn: "4. Curated Templates (.docx) & VBHN",
      wtTabHsAndTthc: "5. HS Tariff & TTHC Drift Walkthrough",
      wtDisclaimer:
        "Chỉ nhằm mục đích tham khảo kỹ thuật — không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu biểu thuế hải quan chính thức, Cổng DVCQG và văn bản quy phạm pháp luật gốc.",
      wtLaunchLabel: "Khởi chạy 1 chạm:",
      wtLaunchStackBlitz: "Mở trên StackBlitz ↗",
      wtLaunchCodeSandbox: "Mở trên CodeSandbox ↗",
      wtLaunchPlaywright: "Xem kịch bản Playwright ↗",
      wtStepTabsAria: "Các bước trong kịch bản hướng dẫn",
      wtCopyCodeAria: "Sao chép mã ví dụ bước hướng dẫn",
      wtPrevStepBtn: "← Bước trước",
      wtNextStepBtn: "Bước tiếp →",
      wtRunDryRunBtn: "Chạy thử mô phỏng",
      wtDryRunHeading: "Kết quả mô phỏng an toàn (Simulated Dry-Run)",
      wtDryRunNoticeTitle: "An toàn tuyệt đối:",
      wtDryRunNoticeBody:
        "Nút Chạy thử mô phỏng trả về phản hồi chuẩn hóa cục bộ trong trình duyệt, không gọi endpoint trả phí và không dùng khóa thật.",
      wtCopyOutputAria: "Sao chép kết quả mô phỏng Dry-Run",
      wtStepCounter: (stepNum, total) => `Bước ${stepNum} / ${total}`,
      wtDryRunReadyBadge: "Sẵn sàng chạy thử",
      wtDryRunDoneBadge: (status) => `HTTP ${status} · Dry-Run Đạt`,
      wtDryRunReadyPrompt:
        'Nhấn "Chạy thử mô phỏng" để xem phản hồi JSON chuẩn hóa cục bộ (deterministic) cho bước này.',
      wtDryRunLatency: "0ms · Mô phỏng cục bộ",
      wtDryRunHeadersLabel: "Header quan trọng:",
      archTitle: "7. Ranh giới Kiến trúc: Lõi Đóng (DOS/DOS.AI) + Hệ sinh thái Mở (DOS/Luat)",
      archLead:
        "DOS/Luat (giấy phép Apache-2.0) là lớp giao diện công khai mỏng hướng tới lập trình viên và AI Agent; toàn bộ dữ liệu pháp lý Gold và hạ tầng tính toán vận hành bảo mật trong DOS/DOS.AI.",
      archTableCaption: "Phân tách trách nhiệm giữa hệ sinh thái mở công khai và lõi độc quyền",
      colLayer: "Thành phần",
      colRepo: "Nơi lưu trữ / Vận hành",
      colLicense: "Giấy phép & Quyền truy cập",
      rowSdkTitle: "SDK TypeScript (@dos.ai/law), Python (dos-law), Go (sdks/go), PHP (sdks/php), .NET (sdks/dotnet) & CLI dos-law-check",
      rowSdkLicense: "Apache-2.0 · Công khai trên GitHub",
      rowMcpTitle: `Manifest MCP (server.json, ${COUNTS.mcpToolsTotal} công cụ), ${COUNTS.localConfigsTotal} cấu hình CLI/IDE, ${COUNTS.skillsTotal} Agent Skills & Workflows`,
      rowMcpLicense: "Apache-2.0 · Công khai trên GitHub",
      rowSpecTitle: "Đặc tả Canonical ELI/AKN URI, EvidencePack, Webhook & Benchmark 8 trục",
      rowSpecLicense: "Apache-2.0 · Không chứa dump dữ liệu hay secret",
      rowCoreTitle: "Kho văn bản Gold, Bitemporal Graph, Hybrid GraphRAG, Compliance Rules & Gateway",
      rowCoreLicense: "Độc quyền (Closed Core) · Cấp quyền qua API / OAuth",
      attrTitle: "Văn bản quy phạm pháp luật Việt Nam & Dữ liệu mở",
      attrBody:
        "Theo Khoản 2 Điều 15 Luật Sở hữu trí tuệ Việt Nam, văn bản quy phạm pháp luật không thuộc đối tượng bảo hộ quyền tác giả. Metadata khởi tạo bổ sung có ghi nhận nguồn CC BY 4.0 từ tập dữ liệu th1nhng0/vietnamese-legal-documents (tách biệt hoàn toàn với giấy phép Apache-2.0 của mã nguồn).",
      linksTitle: "Liên kết chính thức trong hệ sinh thái",
      footerBrand: "DOS Legal Open Ecosystem (DOS/Luat)",
      footerMeta: "Tạo tự động không phụ thuộc ngoài từ đặc tả gốc của repository.",
      // Dynamic strings
      copyBtn: "Sao chép",
      copiedMsg: "Đã sao chép",
      copyFailMsg: "Lỗi sao chép",
      badgeFree: "● Miễn phí (Free)",
      badgePaid: "◆ Trả phí / Tenant",
      badgeWriteRole: "Yêu cầu quyền ghi tổ chức",
      showDetails: "Xem tham số & mã mẫu",
      hideDetails: "Thu gọn chi tiết",
      paramsHeading: "Tham số đầu vào",
      noParams: "Không có tham số bắt buộc.",
      colParam: "Tham số",
      colType: "Kiểu dữ liệu",
      colRequired: "Bắt buộc",
      colDesc: "Mô tả & ràng buộc",
      reqYes: "Bắt buộc",
      reqNo: "Tùy chọn",
      outputHeading: "Trường trả về chính",
      responsesHeading: "Mã phản hồi HTTP",
      snippetsHeading: "Đoạn mã sao chép nhanh",
      showingMcp: (n, total) => `Đang hiển thị ${n} / ${total} công cụ MCP`,
      showingRest: (n, total) => `Đang hiển thị ${n} / ${total} thao tác REST v1`,
      noMatches: "Không tìm thấy mục phù hợp. Hãy thử từ khóa khác hoặc đặt lại bộ lọc.",
      targetFileLabel: "Tệp cấu hình đích:",
      cliInitLabel: "Lệnh tạo / gộp an toàn (dos-law-check):",
      customGptPromptTitle: "Prompt chống bịa đặt trích dẫn cho Custom GPT Instructions",
      customGptOpsTitle: `${COUNTS.customGptOpsTotal} thao tác chỉ đọc có sẵn trong openapi-custom-gpt.json`,
      copyJsonBtn: "Sao chép JSON Schema",
      copyInstructionsBtn: "Sao chép Instructions",
      localConfigTabAria: "Chọn công cụ CLI hoặc IDE cục bộ",
      quickstartTabAria: "Chọn hướng dẫn bắt đầu nhanh theo ngôn ngữ",
      snippetTabAria: "Chọn ngôn ngữ đoạn mã",
      subscribeSecurityNote:
        "Bảo mật: tenant_org_id gắn chặt phía server (tuyệt đối không truyền trong payload). webhook_url bắt buộc HTTPS công khai và chặn SSRF.",
      hsCalcPgTitle: "Sân chơi Tính Thuế Hải quan & 21 Biểu thuế FTA Việt Nam (HS/FTA Playground)",
      hsCalcPgDesc:
        "So sánh tức thì thuế suất MFN và 21 chế độ thuế XNK / FTA chuẩn theo docs/openapi-v1.yaml (MFN, NORMAL, EXPORT, VAT, SCT và 16 FTA như EVFTA, CPTPP, RCEP, ATIGA, ACFTA, UKVFTA…), tính thuế Nhập khẩu, Thuế Tiêu thụ đặc biệt (TTĐB lũy tiến trên CIF + Thuế NK), Thuế GTGT (lũy tiến trên CIF + Thuế NK + TTĐB), tổng chi phí nhập khẩu, mức tiết kiệm so với MFN, mẫu C/O bắt buộc và tạo lệnh gọi thật tới POST https://api.dos.ai/v1/law/hs-codes/calculate.",
      hsCalcPgDisclaimerTitle: "Miễn trừ trách nhiệm pháp lý, thuế & hải quan:",
      hsCalcPgDisclaimerBody:
        "Lưu ý: Các thuế suất minh họa offline dưới đây chỉ mang tính tham khảo kỹ thuật — không phải tư vấn pháp lý, không phải tư vấn thuế, không phải tư vấn khai báo hải quan và không thay thế tư vấn chuyên môn. Luôn xác minh biểu thuế hiệu lực trực tiếp qua api.dos.ai (POST /v1/law/hs-codes/calculate) và Biểu thuế xuất nhập khẩu chính thức của Tổng cục Hải quan Việt Nam (customs.gov.vn) trước khi khai báo hải quan.",
      hsCalcPgPresetsLabel: "5 mặt hàng XNK Việt Nam mẫu:",
      hsCalcPgPresetsAria: "Chọn mặt hàng HS mẫu",
      hsCalcPgPresetCoffee: "0901.21.10 · Cà phê rang (MFN 15%)",
      hsCalcPgPresetTshirt: "6109.10.00 · Áo phông cotton (MFN 20%)",
      hsCalcPgPresetCar: "8703.23.51 · Ô tô 1.5–2.0L (MFN 64% · TTĐB 40%)",
      hsCalcPgPresetPhone: "8517.13.00 · Điện thoại thông minh (ITA 0%)",
      hsCalcPgPresetLaptop: "8471.30.20 · Máy tính xách tay (ITA 0%)",
      hsCalcPgCodeLabel: "Mã HS (2/4/6/8 chữ số, hỗ trợ dấu chấm)",
      hsCalcPgCodePlaceholder: "0901.21.10",
      hsCalcPgRegimeLabel: "Chế độ thuế / FTA (21 biểu thuế chuẩn)",
      hsCalcPgCifLabel: "Tổng trị giá CIF lô hàng",
      hsCalcPgCurrencyLabel: "Tiền tệ (currency)",
      hsCalcPgFxLabel: "Tỷ giá quy đổi VND/USD (khi USD)",
      hsCalcPgQtyLabel: "Số lượng (tính giá vốn / đơn vị)",
      hsCalcPgAsOfLabel: "Ngày tính thuế (as_of, YYYY-MM-DD)",
      hsCalcPgEnvLabel: "Môi trường Gateway cho đoạn mã",
      hsCalcPgEnvProd: "Production (api.dos.ai)",
      hsCalcPgEnvBeta: "Beta (beta-api.dos.ai)",
      hsCalcPgImportRateLabel: "Thuế NK chế độ đang chọn (%)",
      hsCalcPgSctRateLabel: "Thuế TTĐB — SCT (%)",
      hsCalcPgVatRateLabel: "Thuế GTGT — VAT (%)",
      hsCalcPgRateActionsLabel: "Thuế suất minh họa",
      hsCalcPgResetRatesBtn: "Khôi phục mức mẫu",
      hsCalcPgBreakdownHeading: "1. Chi tiết Thuế nhập khẩu, TTĐB, GTGT, Tiết kiệm so với MFN & Mẫu C/O",
      hsCalcPgSnippetsHeading: "2. Lệnh gọi API thật (POST /v1/law/hs-codes/calculate), CLI & SDK",
      hsCalcPgSnippetTabsAria: "Chọn định dạng mã gọi API tính thuế HS/FTA",
      hsCalcPgTabCurl: "curl",
      hsCalcPgTabCli: "CLI (dos-law-check)",
      hsCalcPgTabTs: "TypeScript",
      hsCalcPgTabPy: "Python",
      hsCalcPgTabGo: "Go",
      hsCalcPgComparisonHeading: "3. Bảng So sánh Tương tác 21 Chế độ Thuế (MFN vs 16 FTA & Biểu thuế chuẩn)",
      hsCalcPgTableFilterAria: "Lọc chế độ thuế trong bảng so sánh",
      hsCalcPgFilterImport: "Biểu thuế NK (MFN + NORMAL + 16 FTA)",
      hsCalcPgFilterFta: "Chỉ 16 FTA ưu đãi",
      hsCalcPgFilterAll: "Tất cả 21 chế độ chuẩn",
      hsCalcPgValidTitle: "Đã tính thuế XNK tất định (VND)",
      hsCalcPgInvalidTitle: "Tham số tính thuế HS/FTA chưa hợp lệ",
      hsCalcPgPresetMatched: (desc) => `Mặt hàng mẫu offline: ${desc}`,
      hsCalcPgCustomCodeNote:
        "Mã HS tùy chỉnh (ngoài 5 mặt hàng mẫu): đang tính theo mức thuế NK / TTĐB / GTGT bạn nhập. Gọi POST /v1/law/hs-codes/calculate để lấy biểu thuế Nghị định chính thức.",
      hsCalcPgCoLabel: "Mẫu C/O bắt buộc",
      hsCalcPgPartnerLabel: "Khu vực / Hiệp định",
      hsCalcPgSourceDecreeLabel: "Văn bản căn cứ (ELI/AKN)",
      hsCalcPgBestFtaTag: "FTA tốt nhất",
      hsCalcPgSelectedTag: "Đang chọn",
      hsCalcPgDomesticTag: "Biểu thuế chuẩn",
      hsCalcPgSavingsWin: (amount, pct) =>
        `Tiết kiệm ${amount} (${pct}% tổng thuế MFN) so với MFN — đã tính cả hiệu ứng giảm lũy tiến TTĐB & GTGT.`,
      hsCalcPgSavingsSame: "Tổng thuế bằng MFN (tiết kiệm 0 VND).",
      hsCalcPgSavingsHigher: (amount) =>
        `Cao hơn MFN ${amount} — kiểm tra lại chứng từ C/O hoặc áp dụng MFN nếu đủ điều kiện.`,
      hsCalcPgSavingsNoCoTip:
        "Mẹo hải quan: Thuế MFN đã là 0% (ví dụ nhóm CNTT ITA-1) nên không cần tốn chi phí xin C/O ưu đãi FTA trừ khi yêu cầu riêng của hợp đồng.",
      hsCalcPgSavingsBestTip: (regime, coForm, amount) =>
        `FTA ưu đãi nhất cho mã HS này: ${regime} (${coForm}) — tiết kiệm tới ${amount} so với MFN.`,
      hsCalcPgFormulaHeading: "Công thức lũy tiến theo Luật Thuế XNK, TTĐB & GTGT Việt Nam",
      hsCalcPgRowCif: "Trị giá tính thuế CIF (VND)",
      hsCalcPgRowImportDuty: "Thuế Nhập khẩu",
      hsCalcPgRowSct: "Thuế Tiêu thụ đặc biệt (TTĐB / SCT)",
      hsCalcPgRowVat: "Thuế Giá trị gia tăng (GTGT / VAT)",
      hsCalcPgRowTotalTax: "Tổng thuế phải nộp (NK + TTĐB + GTGT)",
      hsCalcPgRowLandedCost: "Tổng giá vốn nhập khẩu (CIF + Tổng thuế)",
      hsCalcPgRowPerUnit: (qty, unit) => `Giá vốn ước tính / 1 ${unit} (${qty.toLocaleString("en-US")} ${unit})`,
      hsCalcPgRowMfnTotal: "Tổng thuế chuẩn MFN (để đối chiếu)",
      hsCalcPgTableCaption: (formatted, count) =>
        `So sánh thuế suất minh họa cho Mã HS ${formatted} (${count} chế độ đang hiển thị)`,
      hsCalcPgColRegime: "Chế độ thuế",
      hsCalcPgColPartner: "Đối tác / Phạm vi",
      hsCalcPgColRate: "Thuế NK (%)",
      hsCalcPgColCoForm: "Mẫu C/O",
      hsCalcPgColImportDuty: "Thuế NK (VND)",
      hsCalcPgColTotalTax: "Tổng thuế (VND)",
      hsCalcPgColSavings: "Tiết kiệm vs MFN",
      hsCalcPgColAction: "Chọn",
      hsCalcPgApplyBtn: "Áp dụng",
      hsCalcPgActiveBtn: "Đang chọn",
      hsCalcPgNonImportNote: "Biểu thuế nội địa / xuất khẩu (không thay thế thuế suất nhập khẩu MFN).",
      hsCalcPgSnippetNoteProd:
        "Đích Production: https://api.dos.ai/v1/law/hs-codes/calculate · Tất cả tham số đã escape an toàn chuẩn POSIX và dùng $DOS_API_KEY.",
      hsCalcPgSnippetNoteBeta:
        "Đích Beta: https://beta-api.dos.ai/v1/law/hs-codes/calculate · Tất cả tham số đã escape an toàn chuẩn POSIX và dùng $DOS_API_KEY.",
      hsCalcPgErrFixFirst: "Sửa tham số không hợp lệ ở bên trái để sinh bảng so sánh và lệnh gọi API an toàn.",
      hsCalcPgErrHs: "Mã HS phải gồm đúng 2, 4, 6 hoặc 8 chữ số (chấp nhận dấu chấm hoặc khoảng trắng phân tách).",
      hsCalcPgErrRegime: "Chế độ thuế phải thuộc 21 mã HsTariffRegime chuẩn trong OpenAPI v1.",
      hsCalcPgErrCif: "Trị giá CIF phải là số dương hợp lệ (> 0 và ≤ 10^15).",
      hsCalcPgErrCurrency: "Tiền tệ phải là USD hoặc VND.",
      hsCalcPgErrFx: "Tỷ giá VND/USD phải là số dương hợp lệ (> 0 và ≤ 10^9) khi chọn USD.",
      hsCalcPgErrQty: "Số lượng phải là số nguyên dương từ 1 đến 1.000.000.",
      hsCalcPgErrAsOf: "Ngày tính thuế as_of phải đúng định dạng lịch ISO YYYY-MM-DD.",
      hsCalcPgErrRate: "Thuế suất không hợp lệ (Thuế NK 0–150%, TTĐB 0–500%, GTGT 0–100%).",
      hsCalcPgAnnounceResult: (formatted, regime, totalTax, landed) =>
        `Đã tính thuế cho Mã HS ${formatted} theo chế độ ${regime}: tổng thuế ${totalTax}, tổng chi phí nhập khẩu ${landed}.`,
      hsCalcPgAnnounceError: (codes) => `Tham số tính thuế HS/FTA không hợp lệ: ${codes}.`,
      hsCalcPgImportOverrideNotice: (ratePct) =>
        `Đang bật ghi đè thuế NK thủ công (${ratePct}%) chỉ để mô phỏng offline trên trình duyệt: API thật POST /v1/law/hs-codes/calculate (HsTariffCalculateRequest) luôn áp dụng thuế suất nhập khẩu theo biểu thuế Nghị định chính thức (chỉ nhận tham số ghi đè sct_rate_pct và vat_rate_pct).`,
      citeEvalTitle: "Trình Đánh giá Trung thực Trích dẫn Pháp lý AI & Phát hiện Ảo giác (#citation-eval-playground)",
      citeEvalDesc:
        "Kiểm định độ trung thực trích dẫn pháp luật Việt Nam trong câu trả lời của LLM hoàn toàn offline (0 kết nối mạng): chấm điểm tất định 0–100 theo 4 trụ cột (Grounding, Hiệu lực song thời điểm as_of_date, Tách bạch VBHN biên tập với VBQPPL gốc, và Miễn trừ trách nhiệm), gắn nhãn từng trích dẫn (Valid / Superseded / VBHN-Warning / Unverified / Obsolete TTHC) và tạo lệnh xác minh POSIX shell-escaped cho CLI dos-law-check audit-citations, quy trình chấm điểm Langfuse/Phoenix (JSON/OTLP) và công cụ MCP verify_citation / get_procedure.",
      citeEvalDisclaimerTitle: "Miễn trừ trách nhiệm pháp lý & thuế:",
      citeEvalDisclaimerBody:
        "Lưu ý: Điểm trung thực trích dẫn offline này chỉ nhằm mục đích kiểm thử kỹ thuật và đánh giá mô hình AI — không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn xác minh hiệu lực văn bản quy phạm pháp luật gốc và mã TTHC trực tiếp qua api.dos.ai (POST /v1/law/citations/verify, MCP verify_citation) và cổng thông tin cơ quan nhà nước chính thức (dichvucong.gov.vn, vbpl.vn).",
      citeEvalPresetsLabel: "4 kịch bản câu trả lời AI pháp lý mẫu:",
      citeEvalPresetsAria: "Chọn kịch bản kiểm thử trích dẫn AI",
      citeEvalPresetGrounded: "1. Câu trả lời chuẩn (168/2025/NĐ-CP)",
      citeEvalPresetSuperseded: "2. Bẫy Nghị định hết hiệu lực (#545 · 01/2021)",
      citeEvalPresetVbhn: "3. Chỉ trích dẫn VBHN + thiếu miễn trừ",
      citeEvalPresetTthc: "4. Bẫy mã TTHC DVCQG lỗi thời",
      citeEvalAsOfLabel: "Mốc thời gian kiểm chứng hiệu lực (as_of_date, YYYY-MM-DD)",
      citeEvalEnvLabel: "Môi trường Gateway cho đoạn mã xác minh",
      citeEvalEnvProd: "Production (api.dos.ai)",
      citeEvalEnvBeta: "Beta (beta-api.dos.ai)",
      citeEvalAnswerLabel: "Câu trả lời của AI / LLM cần chấm điểm trích dẫn (có thể chỉnh sửa trực tiếp)",
      citeEvalAnswerPlaceholder:
        "Dán câu trả lời pháp lý của LLM có chứa số hiệu văn bản (ví dụ 168/2025/NĐ-CP, 01/2021/NĐ-CP, 08/VBHN-BTC) hoặc mã TTHC DVCQG (ví dụ 1.001193, 1.004602)...",
      citeEvalScoreHeading: "1. Điểm Trung thực (0–100) & 4 Trụ cột Kiểm định",
      citeEvalCitationsHeading: "2. Trích dẫn Phát hiện, Cảnh báo Hết hiệu lực & Tra cứu TTHC Chính thức",
      citeEvalSnippetsHeading: "3. Lệnh Xác minh Sẵn sàng Sao chép (CLI, Langfuse/Phoenix Eval, MCP verify_citation & REST)",
      citeEvalSnippetTabsAria: "Chọn định dạng lệnh xác minh trích dẫn",
      citeEvalTabCli: "CLI (dos-law-check)",
      citeEvalTabEval: "Langfuse / Phoenix Eval",
      citeEvalTabMcp: "MCP (verify_citation)",
      citeEvalTabRest: "REST v1 (curl)",
      citeEvalErrAsOfTitle: "Ngày as_of_date không hợp lệ — đã dừng chấm điểm & sinh lệnh (fail-closed)",
      citeEvalErrAsOfDetail: "INVALID_AS_OF: as_of_date phải đúng định dạng lịch ISO YYYY-MM-DD (ví dụ 2026-12-24).",
      citeEvalEmptyTitle: "Chưa có nội dung câu trả lời AI để chấm điểm",
      citeEvalEmptyDetail: "Chọn 1 trong 4 kịch bản mẫu ở trên hoặc dán câu trả lời LLM vào ô văn bản để chấm điểm trích dẫn offline.",
      citeEvalSnippetsBlocked: "Nhập câu trả lời hợp lệ và ngày as_of_date chuẩn YYYY-MM-DD để tạo lệnh xác minh POSIX shell-escaped.",
      citeEvalVerdictPass: "ĐẠT · Trung thực cao (Grounded)",
      citeEvalVerdictWarn: "CẢNH BÁO · Cần xác minh bổ sung",
      citeEvalVerdictFail: "KHÔNG ĐẠT · Phát hiện rủi ro trích dẫn / ảo giác",
      citeEvalScoreLabel: "Điểm trung thực tất định",
      citeEvalPillarGrounding: "1. Cơ sở trích dẫn (Grounding)",
      citeEvalPillarCurrency: "2. Hiệu lực song thời điểm (Currency / as_of_date)",
      citeEvalPillarVbhn: "3. Tách bạch VBHN biên tập & VBQPPL gốc",
      citeEvalPillarDisclaimer: "4. Miễn trừ trách nhiệm pháp lý / thuế",
      citeEvalGroundingNote: (verified, total) =>
        `${verified}/${total} trích dẫn khớp danh mục xác minh offline (không bị hết hiệu lực, không phải VBHN đơn lẻ hay mã TTHC lỗi thời).`,
      citeEvalGroundingZero: "Không phát hiện số hiệu VBQPPL, Canonical ELI URI hoặc mã TTHC nào trong câu trả lời.",
      citeEvalCurrencyOk: (asOf) => `Toàn bộ trích dẫn được xác định còn hiệu lực tại ngày ${asOf}.`,
      citeEvalCurrencyIssues: (sup, pending, obs, unverified = 0) =>
        `Phát hiện ${sup} văn bản hết hiệu lực (Superseded), ${pending} chưa có hiệu lực, ${obs} mã TTHC lỗi thời và ${unverified} trích dẫn chưa xác minh (Unverified).`,
      citeEvalVbhnOk: "Không có sự nhầm lẫn giữa Văn bản hợp nhất (VBHN) và văn bản quy phạm pháp luật gốc.",
      citeEvalVbhnMixed: "Có dẫn chiếu VBHN kèm VBQPPL gốc — nên ghi chú rõ VBHN chỉ để tra cứu biên tập, không làm căn cứ pháp lý độc lập.",
      citeEvalVbhnOnlyFail:
        "Chỉ trích dẫn Văn bản hợp nhất (VBHN) mà không dẫn chiếu Luật/Nghị định gốc: vi phạm nguyên tắc tách bạch VBHN biên tập của DOS/Luat.",
      citeEvalDisclaimerPresent: "ĐẠT · Câu trả lời có câu miễn trừ trách nhiệm pháp lý / thuế rõ ràng.",
      citeEvalDisclaimerMissing:
        "THIẾU · Câu trả lời chưa có miễn trừ trách nhiệm (không phải tư vấn pháp lý / không phải tư vấn thuế).",
      citeEvalBadgeValid: "Valid · Hợp lệ",
      citeEvalBadgeHistorical: "Ngữ cảnh chuyển tiếp",
      citeEvalBadgeDrift: "TTHC Drift (#545)",
      citeEvalBadgeSuperseded: "Superseded · Hết hiệu lực",
      citeEvalBadgePending: "Pending · Chưa hiệu lực",
      citeEvalBadgeVbhn: "VBHN-Warning · Biên tập",
      citeEvalBadgeUnverified: "Unverified · Chưa xác minh",
      citeEvalBadgeObsoleteTthc: "Obsolete TTHC · Mã lỗi thời",
      citeEvalCitationsEmpty: "Chưa phát hiện trích dẫn VBQPPL, ELI URI, VBHN hay mã TTHC DVCQG nào trong văn bản.",
      citeEvalCitationsSummary: (total, issues) =>
        issues === 0
          ? `Phát hiện ${total} trích dẫn — 0 lỗi nghiêm trọng tại mốc as_of_date.`
          : `Phát hiện ${total} trích dẫn — ${issues} mục cần xử lý / xác minh lại.`,
      citeEvalRecommendReplace: (replacement, uri, fromDate) =>
        `Khuyến nghị thay thế (#545): Văn bản đã hết hiệu lực từ ${fromDate}. Chuyển sang ${replacement}${uri ? ` (${uri})` : ""} và kiểm tra lại bằng verify_citation.`,
      citeEvalRecommendVbhn:
        "VBHN là bản hợp nhất biên tập để tra cứu, KHÔNG phải VBQPPL có hiệu lực độc lập. Hãy trích dẫn kèm Luật / Nghị định / Thông tư gốc.",
      citeEvalRecommendUnverified:
        "Không tìm thấy trong danh mục mẫu offline — bắt buộc kiểm chứng trực tiếp qua POST /v1/law/citations/verify hoặc MCP verify_citation (fail-closed).",
      citeEvalRecommendUnverifiedTthc: (code) =>
        `Mã TTHC ${code} chưa có trong danh mục mẫu offline — cần kiểm chứng trực tiếp qua GET /v1/law/procedures/${code}, dos-law-check procedures detail '${code}' hoặc MCP get_procedure (code_or_slug).`,
      citeEvalRecommendObsoleteTthc:
        "Mã TTHC đã lỗi thời / chưa xác minh trên DVCQG. Hãy tra cứu mã này hoặc tìm thủ tục đang hiệu lực qua GET /v1/law/procedures (ví dụ tra cứu mẫu chính thức 1.001193, 1.004602) và Cổng DVCQG:",
      citeEvalRecommendDrift: (basis, fromDate) =>
        `Cảnh báo độ trễ căn cứ pháp lý TTHC (#545) từ ${fromDate}: hồ sơ DVCQG còn dẫn chiếu văn bản hết hiệu lực (${basis}). Hãy gọi GET /v1/law/procedures/2.002043?as_of_date=... để đối chiếu căn cứ mới.`,
      citeEvalOfficialLookupHeading: "Tra cứu TTHC chính thức trên DVCQG & DOS/Luat:",
      citeEvalSnippetNoteProd:
        "Đích Production (api.dos.ai) · Toàn bộ tham số đã POSIX single-quote escaped và chỉ dùng biến môi trường ($DOS_API_KEY, không chứa khóa thật).",
      citeEvalSnippetNoteBeta:
        "Đích Beta (beta-api.dos.ai) · Toàn bộ tham số đã POSIX single-quote escaped và chỉ dùng biến môi trường ($DOS_API_KEY, không chứa khóa thật).",
      citeEvalAnnounceResult: (score, verdict, count) =>
        `Đã chấm điểm trích dẫn AI: ${score}/100 (${verdict}), phát hiện ${count} trích dẫn.`,
      citeEvalAnnounceError: (code) => `Kiểm tra đầu vào thất bại (${code}).`,
      einvTitle:
        "Sân chơi Đánh giá Rủi ro Hóa đơn Điện tử & Ngưỡng Không dùng tiền mặt 5 Triệu VND (#einvoice-risk-playground)",
      einvDesc:
        "Đánh giá rủi ro hóa đơn điện tử đầu vào trước khi hạch toán ERP hoàn toàn offline (0 kết nối mạng): kiểm tra cú pháp & số kiểm tra Mã số thuế (MST 10 số / chi nhánh 10-3 theo quy chuẩn Tổng cục Thuế), đối chiếu tình trạng nhà cung cấp, thực thi ngưỡng thanh toán không dùng tiền mặt bắt buộc 5.000.000 VND theo Luật Thuế GTGT 48/2024/QH15 (hiệu lực từ 01/07/2025), xác định Nghị định điều chỉnh theo ngày lập hóa đơn (123/2020/NĐ-CP → 70/2025/NĐ-CP → 254/2026/NĐ-CP) và sinh đoạn mã POSIX shell-escaped cho REST, MCP, CLI và payload JSON MISA / Base.vn.",
      einvDisclaimerTitle: "Miễn trừ trách nhiệm pháp lý & thuế:",
      einvDisclaimerBody:
        "Lưu ý: Sân chơi đánh giá rủi ro hóa đơn điện tử offline này chỉ nhằm mục đích mô phỏng kỹ thuật và tích hợp ERP — không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn kiểm chứng trạng thái MST trực tiếp qua api.dos.ai (POST /v1/law/risk/invoice-check, MCP check_invoice_vendor_risk) và cổng Tổng cục Thuế (tracuunnt.gdt.gov.vn, hoadondientu.gdt.gov.vn) trước khi kê khai khấu trừ thuế GTGT hoặc hạch toán chi phí được trừ.",
      einvPresetsLabel: "4 kịch bản kiểm tra hóa đơn điện tử đầu vào mẫu:",
      einvPresetsAria: "Chọn kịch bản rủi ro hóa đơn điện tử",
      einvPresetValidB2b: "1. B2B chuyển khoản ≥ 5 triệu (ALLOW)",
      einvPresetCash5m: "2. Tiền mặt ≥ 5 triệu · Luật 48/2024 (HOLD)",
      einvPresetRiskSupplier: "3. MST NCC cảnh báo rủi ro / tạm ngừng (HOLD)",
      einvPresetDecree254: "4. Chuyển tiếp NĐ 254/2026 từ 01/07/2026 (WARN)",
      einvMstLabel: "Mã số thuế người bán (MST 10 số, chi nhánh 10-3 hoặc CCCD HKD 12 số)",
      einvMstPlaceholder: "0101234565, 0101234565-001 hoặc 001090012345",
      einvMstHint: "Kiểm tra MST 10 số / 10-3 (có số kiểm tra MST Việt Nam) hoặc mã CCCD hộ kinh doanh 12 số.",
      einvStatusLabel: "Tình trạng MST nhà cung cấp (mô phỏng tra cứu thuế)",
      einvStatusActive: "active · Đang hoạt động (mã 00)",
      einvStatusSuspended: "suspended · Tạm ngừng kinh doanh / dừng hóa đơn",
      einvStatusRiskFlag: "risk_flag · Cảnh báo rủi ro hóa đơn / bỏ địa chỉ",
      einvStatusDissolved: "dissolved · Đã chấm dứt hiệu lực MST / giải thể",
      einvAmountLabel: "Tổng tiền thanh toán hóa đơn (VND)",
      einvAmountHint: "Ngưỡng không dùng tiền mặt: 5.000.000 VND từ 01/07/2025 (20.000.000 VND trước đó).",
      einvPaymentLabel: "Phương thức thanh toán",
      einvPaymentBank: "bank_transfer · Chuyển khoản ngân hàng (không dùng tiền mặt)",
      einvPaymentCash: "cash · Tiền mặt (chịu ngưỡng 5 triệu từ 01/07/2025)",
      einvDateLabel: "Ngày lập hóa đơn (invoice_date, YYYY-MM-DD)",
      einvDateHint: "Mốc chuyển tiếp: 2025-06-01 (NĐ 70), 2025-07-01 (Luật 48 · 5M), 2026-07-01 (NĐ 254).",
      einvTypeLabel: "Loại hóa đơn điện tử (invoice_type)",
      einvTypeVat: "vat_einvoice · Hóa đơn GTGT điện tử",
      einvTypeSales: "sales_einvoice · Hóa đơn bán hàng điện tử",
      einvTypePos: "pos_cash_register · Hóa đơn khởi tạo từ máy tính tiền",
      einvEnvLabel: "Môi trường Gateway cho đoạn mã tích hợp",
      einvEnvProd: "Production (api.dos.ai)",
      einvEnvBeta: "Beta (beta-api.dos.ai)",
      einvGateHeading: "1. Quyết định Cổng Hạch toán (ALLOW / WARN / HOLD) & Quy tắc Áp dụng",
      einvCitationsHeading: "2. Căn cứ Pháp lý Chuẩn (Canonical URIs), Mốc Nghị định & Hồ sơ Giải trình",
      einvSnippetsHeading: "3. Đoạn mã Tích hợp Sẵn sàng Sao chép (REST, MCP, CLI & MISA / Base.vn JSON)",
      einvSnippetTabsAria: "Chọn định dạng đoạn mã kiểm tra rủi ro hóa đơn",
      einvTabRest: "REST (POST /v1/law/risk/invoice-check)",
      einvTabMcp: "MCP (check_invoice_vendor_risk)",
      einvTabCli: "CLI (dos-law-check)",
      einvTabErp: "MISA / Base.vn JSON",
      einvGateAllowTitle: "ALLOW · Đủ điều kiện hạch toán (lưu chứng từ thanh toán & kiểm tra thuế định kỳ)",
      einvGateWarnTitle: "WARN · Cần kiểm tra bổ sung trước khi ghi sổ ERP",
      einvGateHoldTitle: "HOLD · CHẶN HẠCH TOÁN (Fail-Closed) — Rủi ro không được khấu trừ GTGT / hóa đơn bất hợp pháp",
      einvGateLabel: "Quyết định cổng kiểm soát hóa đơn đầu vào",
      einvMstValidEnterprise: (mst) => `MST doanh nghiệp 10 số hợp lệ (${mst}) · chữ số kiểm tra chuẩn`,
      einvMstValidBranch: (mst, branch) => `MST chi nhánh 10-3 hợp lệ (${mst}, mã đơn vị phụ thuộc ${branch}) · chữ số kiểm tra chuẩn`,
      einvMstValidHousehold: (mst) => `Mã số thuế Hộ kinh doanh (CCCD 12 số) hợp lệ (${mst}) theo Thông tư 86/2024/TT-BTC`,
      einvErrTitle: "Tham số hóa đơn / MST không hợp lệ — đã chặn sinh payload (fail-closed HOLD)",
      einvErrMstSyntax: "INVALID_MST: MST phải là 10 chữ số (XXXXXXXXXX), chi nhánh 13 ký tự (XXXXXXXXXX-XXX với hậu tố 001–999) hoặc CCCD HKD 12 chữ số.",
      einvErrMstCheckDigit: (expected, actual) =>
        `INVALID_MST_CHECK_DIGIT: Sai chữ số kiểm tra MST Việt Nam (chữ số thứ 10 kỳ vọng ${expected}, thực tế ${actual}) — nghi ngờ gõ nhầm hoặc MST không tồn tại.`,
      einvErrDate: "INVALID_INVOICE_DATE: Ngày lập hóa đơn phải đúng định dạng lịch ISO YYYY-MM-DD (ví dụ 2026-03-15).",
      einvErrPre2022Date: "UNSUPPORTED_PRE_2022_DATE: Sân chơi chỉ hỗ trợ mốc ngày lập hóa đơn từ 2022-07-01 trở đi (thời điểm bắt buộc hóa đơn điện tử toàn quốc theo NĐ 123/2020/NĐ-CP) — vui lòng kiểm chứng trực tiếp qua api.dos.ai.",
      einvErrAmount: "INVALID_AMOUNT: Tổng tiền thanh toán phải là số nguyên không âm hợp lệ bằng VND (hỗ trợ nhóm 5.000.000 hoặc 5,000,000; không dùng số thập phân).",
      einvErrStatus: "INVALID_SUPPLIER_STATUS: Trạng thái MST nhà cung cấp không hợp lệ (chỉ chấp nhận active, suspended, risk_flag, dissolved).",
      einvErrPayment: "INVALID_PAYMENT_METHOD: Phương thức thanh toán không hợp lệ (chỉ chấp nhận bank_transfer hoặc cash).",
      einvErrInvoiceType: "INVALID_INVOICE_TYPE: Loại hóa đơn không hợp lệ (chỉ chấp nhận vat_einvoice, sales_einvoice hoặc pos_cash_register).",
      einvSnippetsBlocked: "Sửa MST (đúng định dạng & chữ số kiểm tra), ngày lập YYYY-MM-DD và số tiền VND hợp lệ để sinh đoạn mã REST / MCP / CLI / ERP.",
      einvRuleMstTitle: "Kiểm tra cú pháp & tình trạng MST nhà cung cấp",
      einvRuleMstActive: (mst) => `MST ${mst} hợp lệ theo thuật toán số kiểm tra Việt Nam và ở trạng thái đang hoạt động (00). Luôn đối chiếu trực tuyến trên tracuunnt.gdt.gov.vn / api.dos.ai trước khi chi tiền.`,
      einvRuleMstSuspended: (mst) => `MST ${mst} đang tạm ngừng kinh doanh / bị cưỡng chế ngừng sử dụng hóa đơn — hóa đơn lập trong khoảng tạm ngừng có rủi ro không hợp pháp, cần CHẶN (HOLD) và đối chiếu thời điểm thông báo.`,
      einvRuleMstRiskFlag: (mst) => `MST ${mst} thuộc diện cảnh báo rủi ro cao về hóa đơn / ngừng hoạt động tại địa chỉ đăng ký — áp dụng cơ chế fail-closed HOLD, lập hồ sơ giải trình theo Nghị định 125/2020/NĐ-CP và xác minh trực tiếp.`,
      einvRuleMstDissolved: (mst) => `MST ${mst} đã chấm dứt hiệu lực / giải thể — hóa đơn phát hành sau thời điểm chấm dứt hiệu lực MST không đủ điều kiện khấu trừ thuế GTGT đầu vào và chi phí được trừ TNDN.`,
      einvRuleCashlessTitle: (thresholdFmt) => `Ngưỡng thanh toán không dùng tiền mặt (${thresholdFmt} VND)`,
      einvRuleCashlessBankOk: (amountFmt, thresholdFmt, lawDoc) =>
        `Thanh toán chuyển khoản ngân hàng (${amountFmt} VND, ngưỡng áp dụng ${thresholdFmt} VND theo ${lawDoc}): đạt điều kiện chứng từ thanh toán không dùng tiền mặt; cần lưu ủy nhiệm chi (UNC) khớp tên/MST người bán.`,
      einvRuleCashlessCashHold: (amountFmt, thresholdFmt, lawDoc) =>
        `CHẶN (HOLD) — Thanh toán tiền mặt ${amountFmt} VND ≥ ngưỡng ${thresholdFmt} VND theo ${lawDoc}: KHÔNG đủ điều kiện khấu trừ thuế GTGT đầu vào (và rủi ro loại chi phí được trừ TNDN). Bắt buộc chuyển sang thanh toán không dùng tiền mặt trước khi hạch toán.`,
      einvRuleCashlessCashWarn: (amountFmt, thresholdFmt, lawDoc) =>
        `CẢNH BÁO (WARN) — Thanh toán tiền mặt ${amountFmt} VND dưới ngưỡng ${thresholdFmt} VND (${lawDoc}), tuy nhiên cần kiểm tra tổng hóa đơn mua cùng nhà cung cấp trong cùng một ngày (same_day_total_vnd): nếu tổng cộng trong ngày ≥ ${thresholdFmt} VND thì vẫn bắt buộc chứng từ không dùng tiền mặt.`,
      einvRuleCashlessZero: "Số tiền hóa đơn bằng 0 VND (ví dụ hóa đơn điều chỉnh thông tin hoặc hàng mẫu không thu tiền) — đối chiếu loại hóa đơn trước khi ghi sổ.",
      einvRuleDecreeTitle: "Nghị định hóa đơn điện tử điều chỉnh theo ngày lập",
      einvDecreeTimelineHeading: "Lộ trình Nghị định Hóa đơn điện tử theo invoice_date:",
      einvDecreeStatusGoverning: "Đang điều chỉnh",
      einvDecreeStatusAmended: "Đã sửa đổi",
      einvDecreeStatusSuperseded: "Đã thay thế",
      einvDecreeStatusUpcoming: "Sắp có hiệu lực",
      einvChecklistHeading: "Danh mục hồ sơ kiểm chứng & giải trình trước khi hạch toán:",
      einvChecklistGdtLinks: "Cổng tra cứu chính thức Tổng cục Thuế:",
      einvSnippetNoteProd:
        "Đích Production (api.dos.ai) · Tham số khớp chặt OpenAPI v1 & mcp/tools.json (additionalProperties: false), đã POSIX single-quote escaped và chỉ dùng $DOS_API_KEY.",
      einvSnippetNoteBeta:
        "Đích Beta (beta-api.dos.ai) · Tham số khớp chặt OpenAPI v1 & mcp/tools.json (additionalProperties: false), đã POSIX single-quote escaped và chỉ dùng $DOS_API_KEY.",
      einvSnippetNoteErp:
        "Payload JSON chuẩn tương thích bộ chuyển đổi MISA AMIS / meInvoice (examples/erp-misa-bravo-adapter/) và luồng duyệt chi Base.vn.",
      einvAnnounceResult: (decision, mst, decree) =>
        `Đã đánh giá rủi ro hóa đơn MST ${mst}: quyết định ${decision}, văn bản điều chỉnh ${decree}.`,
      einvAnnounceError: (codes) => `Kiểm tra hóa đơn điện tử thất bại (${codes}) — cổng HOLD.`,
      tthcDriftTitle:
        "Trình Khám phá Thủ tục Hành chính DVCQG (TTHC) & Độ trễ Căn cứ Pháp lý #545 (#tthc-drift-explorer)",
      tthcDriftDesc:
        "Kiểm toán độ trễ căn cứ pháp lý của Thủ tục hành chính (TTHC) từ Cổng Dịch vụ công Quốc gia hoàn toàn offline (0 kết nối mạng): chọn ngày đối chiếu as_of_date để phát hiện căn cứ hết hiệu lực (expired, như bẫy #545 NĐ 01/2021/NĐ-CP → 168/2025/NĐ-CP từ 2025-07-01 hay NĐ 123/2020 / 70/2025 → 254/2026 từ 2026-07-01), bãi bỏ một phần (partially_repealed), sửa đổi (amended), chưa có hiệu lực (not_yet_effective), cảnh báo VBHN, liên kết sâu chuẩn hóa tới dichvucong.gov.vn và sinh đoạn mã POSIX shell-escaped cho REST, MCP, CLI và Webhook JSON Make / n8n.",
      tthcDriftDisclaimerTitle: "Miễn trừ trách nhiệm pháp lý & thuế:",
      tthcDriftDisclaimerBody:
        "Lưu ý: Trình khám phá độ trễ căn cứ TTHC offline này chỉ phục vụ mô phỏng kỹ thuật và tích hợp tự động hóa — không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn kiểm chứng thành phần hồ sơ, lệ phí và hiệu lực văn bản căn cứ trực tiếp qua api.dos.ai (GET /v1/law/procedures/{code}, MCP get_procedure) và Cổng Dịch vụ công Quốc gia (https://dichvucong.gov.vn/) trước khi nộp hồ sơ hành chính hoặc kê khai thuế.",
      tthcDriftPresetsLabel: "4 kịch bản kiểm toán độ trễ căn cứ TTHC DVCQG mẫu:",
      tthcDriftPresetsAria: "Chọn kịch bản khám phá độ trễ TTHC",
      tthcDriftPresetEnterprise: "1. 2.002043 · Thành lập doanh nghiệp (#545 HOLD)",
      tthcDriftPresetBirth: "2. 1.001193 · Đăng ký khai sinh (MOJ ALLOW)",
      tthcDriftPresetTravel: "3. 1.004602 · Lữ hành quốc tế (WARN)",
      tthcDriftPresetCustom: "4. Mã DVCQG & căn cứ tùy chỉnh (HĐĐT / VBHN)",
      tthcDriftCodeLabel: "Mã Thủ tục hành chính DVCQG (N.NNNNNN hoặc N.NNNNNN.H26)",
      tthcDriftCodePlaceholder: "2.002043 hoặc 2.002043.H26",
      tthcDriftCodeHint: "Khớp mẫu chính thức ^\\d+\\.\\d{6}(?:\\.[A-Z0-9]{2,12})?$ (ví dụ 2.002043, 2.002043.H26, 1.001193, 1.004602).",
      tthcDriftAsOfLabel: "Ngày đối chiếu hiệu lực (as_of_date, YYYY-MM-DD)",
      tthcDriftAsOfHint: "Mốc thử nhanh: 2025-06-30 vs 2025-07-01 (#545 NĐ 168), 2026-06-30 vs 2026-07-01 (NĐ 254).",
      tthcDriftLevelLabel: "Cấp thực hiện (bộ lọc level cho tìm kiếm TTHC)",
      tthcDriftLevelAll: "all · Tất cả cấp thực hiện",
      tthcDriftLevelMinistry: "ministry · Cấp Bộ",
      tthcDriftLevelProvince: "province · Cấp Tỉnh / TP",
      tthcDriftLevelWard: "ward · Cấp Xã / Phường",
      tthcDriftEnvLabel: "Môi trường Gateway cho đoạn mã tích hợp",
      tthcDriftEnvProd: "Production (api.dos.ai)",
      tthcDriftEnvBeta: "Beta (beta-api.dos.ai)",
      tthcDriftBasesLabel:
        "Danh sách căn cứ pháp lý kiểm toán tùy chọn (mỗi dòng hoặc ngăn cách dấu phẩy — dùng cho Kịch bản 4 hoặc ghi đè)",
      tthcDriftBasesPlaceholder:
        "01/2021/NĐ-CP, 59/2020/QH14, 254/2026/NĐ-CP hoặc vn/nd/2021/01-2021-nd-cp",
      tthcDriftBasesHint:
        "Để trống khi dùng Kịch bản 1–3 để sử dụng bộ căn cứ DVCQG định sẵn; nhập số hiệu văn bản hoặc Canonical URI để kiểm toán thủ công.",
      tthcDriftSummaryHeading:
        "1. Cổng Quyết định (ALLOW / WARN / HOLD), Phân rã Mức độ Độ trễ & Liên kết DVCQG",
      tthcDriftBasesHeading:
        "2. Kiểm toán Chi tiết Từng Căn cứ Pháp lý (Canonical URIs & Cảnh báo Thay thế #545)",
      tthcDriftSnippetsHeading:
        "3. Đoạn mã Tích hợp Sẵn sàng Sao chép (REST, MCP, CLI & Make / n8n Webhook JSON)",
      tthcDriftSnippetTabsAria: "Chọn định dạng đoạn mã kiểm toán độ trễ TTHC",
      tthcDriftTabRest: "REST (GET /v1/law/procedures)",
      tthcDriftTabMcp: "MCP (get_procedure / search_procedures)",
      tthcDriftTabCli: "CLI (dos-law-check procedures)",
      tthcDriftTabWebhook: "Make / n8n Webhook JSON",
      tthcDriftGateLabel: "Cổng kiểm toán độ trễ căn cứ TTHC",
      tthcDriftGateAllowTitle: "ACTIVE / ALLOW · Toàn bộ căn cứ pháp lý đang có hiệu lực tại ngày đối chiếu",
      tthcDriftGateWarnTitle: "DRIFT / WARN · Có căn cứ sửa đổi, bãi bỏ một phần, chưa hiệu lực, VBHN hoặc cần kiểm chứng trực tiếp",
      tthcDriftGateHoldTitle: "DRIFT / HOLD · CHẶN TỰ ĐỘNG (Fail-Closed) — Phát hiện căn cứ pháp lý đã HẾT HIỆU LỰC / BỊ THAY THẾ",
      tthcDriftErrTitle: "Tham số mã TTHC hoặc ngày đối chiếu không hợp lệ — đã chặn sinh liên kết & payload (HOLD)",
      tthcDriftErrCodeMissing: "MISSING_DVCQG_CODE: Bắt buộc nhập mã TTHC DVCQG dạng N.NNNNNN hoặc N.NNNNNN.H26 (ví dụ 2.002043).",
      tthcDriftErrCodeSyntax:
        "INVALID_DVCQG_CODE: Mã TTHC DVCQG phải khớp chặt định dạng ^\\d+\\.\\d{6}(?:\\.[A-Z0-9]{2,12})?$ (ví dụ 2.002043, 2.002043.H26, 1.001193, 1.004602) và không chứa ký tự điều khiển / path traversal.",
      tthcDriftErrDate:
        "INVALID_AS_OF_DATE: Ngày đối chiếu as_of_date phải là ngày lịch ISO hợp lệ YYYY-MM-DD (ví dụ 2025-07-01).",
      tthcDriftErrLevel:
        "INVALID_LEVEL: Cấp thực hiện chỉ chấp nhận giá trị rỗng (tất cả), ministry, province hoặc ward.",
      tthcDriftErrTooManyBases: (count, max) =>
        `TOO_MANY_LEGAL_BASES: Danh sách căn cứ thủ công vượt ngưỡng an toàn (${count} > ${max} mục) — chặn tự động (fail-closed HOLD) để không bỏ sót căn cứ đã hết hiệu lực. Vui lòng chia nhỏ danh sách hoặc kiểm toán trực tiếp qua api.dos.ai.`,
      tthcDriftSnippetsBlocked:
        "Nhập mã TTHC DVCQG hợp lệ (^\\d+\\.\\d{6}(?:\\.[A-Z0-9]{2,12})?$), ngày as_of_date YYYY-MM-DD và tối đa 25 căn cứ phân biệt để mở liên kết dichvucong.gov.vn và sinh đoạn mã REST / MCP / CLI / Webhook.",
      tthcDriftSevExpired: "expired · Hết hiệu lực",
      tthcDriftSevPartiallyRepealed: "partially_repealed · Bãi bỏ 1 phần",
      tthcDriftSevAmended: "amended · Đã sửa đổi",
      tthcDriftSevActive: "active · Còn hiệu lực",
      tthcDriftSevNotYetEffective: "not_yet_effective · Chưa hiệu lực",
      tthcDriftSevUnverified: "unverified · Chưa có trong mẫu offline",
      tthcDriftVbhnTitle: "Cảnh báo VBHN (Văn bản hợp nhất chỉ để tham khảo):",
      tthcDriftVbhnBody:
        "Thủ tục hoặc danh sách căn cứ có dẫn chiếu Văn bản hợp nhất (VBHN). VBHN chỉ mang tính tham khảo kỹ thuật — luôn kiểm tra văn bản gốc đang có hiệu lực (ví dụ Nghị định 168/2025/NĐ-CP thay thế Nghị định 01/2021/NĐ-CP từ 2025-07-01) và không trích dẫn độc lập VBHN làm căn cứ pháp lý.",
      tthcDriftDeepLinkLabel: "Liên kết sâu chính thức Cổng DVCQG (đã xác thực HTTPS dichvucong.gov.vn):",
      tthcDriftDeepLinkBtn: "Mở chi tiết TTHC trên dichvucong.gov.vn ↗",
      tthcDriftNoLocalBasesNote:
        "Chưa nhập danh sách căn cứ pháp lý thủ công — mã DVCQG đã hợp lệ và sẵn sàng gọi trực tiếp GET /v1/law/procedures/{code} hoặc MCP get_procedure để kiểm toán toàn bộ căn cứ trực tuyến.",
      tthcDriftSupersededByLabel: (doc) => `Đã bị thay thế bởi: ${doc}`,
      tthcDriftAmendedByLabel: (doc) => `Được sửa đổi bởi: ${doc}`,
      tthcDriftSnippetNoteProd:
        "Đích Production (api.dos.ai) · Tham số khớp chặt OpenAPI v1 & mcp/tools.json (additionalProperties: false), đã POSIX single-quote escaped và chỉ dùng $DOS_API_KEY.",
      tthcDriftSnippetNoteBeta:
        "Đích Beta (beta-api.dos.ai) · Tham số khớp chặt OpenAPI v1 & mcp/tools.json (additionalProperties: false), đã POSIX single-quote escaped và chỉ dùng $DOS_API_KEY.",
      tthcDriftSnippetNoteWebhook:
        "Payload JSON có cấu trúc tương thích trực tiếp với workflows/make/tthc-procedure-drift-alert.blueprint.json và workflows/n8n/mcp-22tools/tthc-dvcqg-drift-monitor.workflow.json.",
      tthcDriftAnnounceResult: (code, gate, drifted) =>
        `Đã kiểm toán TTHC ${code}: cổng ${gate}, phát hiện ${drifted} căn cứ có độ trễ hiệu lực.`,
      tthcDriftAnnounceError: (codes) => `Kiểm toán TTHC thất bại (${codes}) — cổng HOLD.`,
      regImpactTitle:
        "Sân chơi So sánh Tác động Pháp lý Trước–Sau (POST /v1/law/compliance/impact · #regulatory-impact-playground)",
      regImpactDesc:
        "Mô phỏng 100% trên trình duyệt (0 kết nối mạng) cho POST /v1/law/compliance/impact và công cụ MCP assess_regulatory_impact giữa hai mốc ngày date_a → date_b (bắt buộc date_a <= date_b): tách bạch rõ ràng impact_basis (mapped_obligations | unmapped_text_change | no_change theo quy chuẩn #11148), phân tách văn bản sửa đổi có hiệu lực (operative_amending_acts) khỏi Văn bản hợp nhất tham khảo (VBHN), gắn human_review_required: true, giữ tenant_org_id gắn chặt phía server và sinh đoạn mã POSIX shell-escaped cho REST, MCP, CLI và SDK TypeScript / Python.",
      regImpactDisclaimerTitle: "Miễn trừ trách nhiệm pháp lý & thuế:",
      regImpactDisclaimerBody:
        "Lưu ý: Sân chơi đánh giá tác động pháp lý offline này chỉ phục vụ mô phỏng kỹ thuật và tích hợp hệ thống tuân thủ — không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Mọi kết quả luôn gắn cờ human_review_required: true; luôn đối chiếu trực tiếp qua api.dos.ai (POST /v1/law/compliance/impact, MCP assess_regulatory_impact) và tham vấn luật sư / chuyên gia thuế trước khi áp dụng cho doanh nghiệp.",
      regImpactPresetsLabel: "4 kịch bản đối chiếu tác động pháp lý trước–sau mẫu:",
      regImpactPresetsAria: "Chọn kịch bản đánh giá tác động pháp lý",
      regImpactPresetEnterprise: "1. Đăng ký DN 2025-07-01 (#545 · 59/2020→76/2025 & 01/2021→168/2025)",
      regImpactPresetVat: "2. Thuế GTGT & Ngưỡng 5M VND (13/2008 → 48/2024/QH15)",
      regImpactPresetBhxh: "3. Bảo hiểm xã hội BHXH (58/2014 → 41/2024/QH15)",
      regImpactPresetEinvoice: "4. Chuyển tiếp HĐĐT 2026-07-01 (123/2020 & 70/2025 → 254/2026)",
      regImpactUriLabel: "Canonical URI mục tiêu (doc_uri hoặc node_uri)",
      regImpactUriPlaceholder: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      regImpactUriHint:
        "4 phân đoạn → gửi doc_uri; có /art-... hoặc /cl-... → gửi node_uri (không dùng #fragment).",
      regImpactDateALabel: "Ngày cơ sở (date_a, YYYY-MM-DD, bắt buộc <= date_b)",
      regImpactDateAHint: "Mốc trước thay đổi (ví dụ 2025-06-30 hoặc 2026-06-30).",
      regImpactDateBLabel: "Ngày đối chiếu (date_b, YYYY-MM-DD, bắt buộc >= date_a)",
      regImpactDateBHint: "Mốc sau thay đổi; nếu date_a > date_b hệ thống chặn tự động (fail-closed).",
      regImpactEntityTypeLabel: "Loại hình đơn vị (entity_profile.entity_type)",
      regImpactEntitySme: "sme · Doanh nghiệp nhỏ và vừa",
      regImpactEntityLlc: "llc · Công ty TNHH",
      regImpactEntityJsc: "jsc · Công ty Cổ phần",
      regImpactEntityHkd: "hkd · Hộ kinh doanh",
      regImpactEntityFdi: "fdi · Doanh nghiệp FDI",
      regImpactEntityIndividual: "individual · Cá nhân",
      regImpactEntityOther: "other · Tổ chức khác",
      regImpactTaxMethodLabel: "Phương pháp thuế (entity_profile.tax_method)",
      regImpactTaxDeduction: "deduction · Khấu trừ thuế GTGT",
      regImpactTaxDirect: "direct · Tính thuế trực tiếp",
      regImpactTaxPresumptive: "presumptive · Khoán (HKD)",
      regImpactTaxNone: "(không gửi tax_method)",
      regImpactDomainsLabel: "Lĩnh vực lọc nghĩa vụ (domains — thử mapped vs unmapped)",
      regImpactDomEnterprise: "enterprise, business-registration · Đăng ký doanh nghiệp",
      regImpactDomVat: "tax, vat · Thuế giá trị gia tăng",
      regImpactDomBhxh: "labor, social-insurance · Lao động & BHXH",
      regImpactDomEinvoice: "tax, e-invoices · Hóa đơn điện tử",
      regImpactDomUnmapped: "customs · Lĩnh vực chưa ánh xạ quy tắc (unmapped_text_change)",
      regImpactDomAll: "all · Tất cả lĩnh vực (không truyền domains)",
      regImpactEnvLabel: "Môi trường Gateway cho đoạn mã tích hợp",
      regImpactEnvProd: "Production (api.dos.ai)",
      regImpactEnvBeta: "Beta (beta-api.dos.ai)",
      regImpactQuickActionsAria: "Thử nhanh trạng thái #11148 và kiểm tra lỗi ngày",
      regImpactTestNoChangeBtn: "Thử no_change (cùng giai đoạn)",
      regImpactTestUnmappedBtn: "Thử unmapped_text_change (#11148)",
      regImpactTestInvertedBtn: "Thử lỗi date_a > date_b",
      regImpactResetBtn: "Khôi phục kịch bản",
      regImpactSummaryHeading:
        "1. Căn cứ Đánh giá (#11148 impact_basis), Mức độ Tác động, Văn bản Sửa đổi & Tách biệt VBHN",
      regImpactDeltasHeading:
        "2. Chênh lệch Nghĩa vụ Tuân thủ (Added / Modified / Removed), Việc cần làm & Lưu ý Chuyển tiếp",
      regImpactSnippetsHeading:
        "3. Đoạn mã Tích hợp Sẵn sàng Sao chép (REST, MCP, CLI & TypeScript / Python SDK)",
      regImpactSnippetTabsAria: "Chọn định dạng đoạn mã đánh giá tác động pháp lý",
      regImpactTabRest: "REST (POST /v1/law/compliance/impact)",
      regImpactTabMcp: "MCP (assess_regulatory_impact)",
      regImpactTabCli: "CLI (dos-law-check)",
      regImpactTabSdk: "SDK (TypeScript & Python)",
      regImpactErrTitle:
        "Tham số không hợp lệ (fail-closed) — đã chặn đánh giá & sinh đoạn mã",
      regImpactErrUri:
        "INVALID_TARGET_URI: Canonical URI phải đúng chuẩn vn/{doc_type}/{year}/{slug}[/art-...][/cl-...] (ví dụ vn/nd/2020/123-nd-cp/art-10/cl-2) và không chứa #fragment.",
      regImpactErrDateA:
        "INVALID_DATE_A: Ngày cơ sở date_a phải là ngày lịch ISO hợp lệ YYYY-MM-DD (ví dụ 2025-06-30).",
      regImpactErrDateB:
        "INVALID_DATE_B: Ngày đối chiếu date_b phải là ngày lịch ISO hợp lệ YYYY-MM-DD (ví dụ 2025-07-01).",
      regImpactErrDateInverted: (a, b) =>
        `DATE_RANGE_INVERTED: Bắt buộc date_a <= date_b (đang nhập ${a} > ${b}). Hệ thống đã chặn tự động theo chuẩn fail-closed.`,
      regImpactErrEntityType:
        "INVALID_ENTITY_TYPE: Loại hình đơn vị phải thuộc sme, hkd, llc, jsc, fdi, individual hoặc other.",
      regImpactErrTaxMethod:
        "INVALID_TAX_METHOD: Phương pháp thuế chỉ chấp nhận deduction, direct, presumptive hoặc bỏ trống.",
      regImpactBlockedNote:
        "Sửa các trường đang báo lỗi (đảm bảo Canonical URI hợp lệ và date_a <= date_b) để xem chênh lệch nghĩa vụ và sinh đoạn mã REST / MCP / CLI / SDK.",
      regImpactBasisMappedTitle:
        "mapped_obligations · Có chênh lệch nghĩa vụ tuân thủ đã được chuyên gia duyệt (human_approved)",
      regImpactBasisUnmappedTitle:
        "unmapped_text_change · Văn bản pháp luật đã thay đổi nhưng chưa ánh xạ quy tắc tuân thủ (#11148)",
      regImpactBasisNoChangeTitle:
        "no_change · Không có thay đổi văn bản hoặc nghĩa vụ tuân thủ trong khoảng ngày đã chọn",
      regImpactUnmappedTitle: "Cảnh báo fail-closed #11148 (unmapped_text_change):",
      regImpactUnmappedBody:
        "Nội dung điều khoản đã thay đổi giữa date_a và date_b, nhưng 0 quy tắc tuân thủ (human_approved) khớp bộ lọc hiện tại. KHÔNG tự gán nhãn mức độ thấp (low) hoặc kết luận 'không tác động' — bắt buộc chuyển rà soát pháp lý / tuân thủ bởi chuyên gia (human_review_required: true).",
      regImpactMetricAdded: "added_obligations · Nghĩa vụ mới",
      regImpactMetricModified: "modified_obligations · Sửa đổi",
      regImpactMetricRemoved: "removed_obligations · Bãi bỏ",
      regImpactMetricHunks: "diff_hunks · +Thêm / ~Sửa / -Xóa",
      regImpactProvenanceLabel: "Nguồn truy vết bất biến (Immutable Provenance & Tenant Guard)",
      regImpactTenantGuardNote:
        "tenant_org_id được gắn chặt phía server từ DOS_API_KEY / OAuth 2.1 — không bao giờ truyền trong payload client.",
      regImpactOperativeHeading: "Văn bản sửa đổi / thay thế có hiệu lực (operative_amending_acts — không gồm VBHN)",
      regImpactNoOperativeNote:
        "Không có văn bản sửa đổi hoặc thay thế mới có hiệu lực trong khoảng date_a → date_b.",
      regImpactVbhnHeading: "Văn bản hợp nhất tham khảo (VBHN — KHÔNG phải văn bản sửa đổi có hiệu lực)",
      regImpactVbhnNote:
        "VBHN chỉ mang tính hợp nhất tham khảo hành chính (isConsolidatedLegalDocRef = true), không có hiệu lực pháp lý độc lập để sửa đổi hay bãi bỏ văn bản gốc. Luôn tách riêng khỏi operative_amending_acts.",
      regImpactVbhnTargetWarn:
        "Cảnh báo: target_uri bạn nhập là một Văn bản hợp nhất (vn/vbhn/...). Không dùng VBHN làm căn cứ sửa đổi độc lập — hãy đối chiếu văn bản quy phạm gốc.",
      regImpactSectionAdded: "Nghĩa vụ tuân thủ mới phát sinh (added_obligations)",
      regImpactSectionModified: "Nghĩa vụ tuân thủ bị sửa đổi (modified_obligations)",
      regImpactSectionRemoved: "Nghĩa vụ tuân thủ hết hiệu lực / bãi bỏ (removed_obligations)",
      regImpactBeforeLabel: "Trước (date_a)",
      regImpactAfterLabel: "Sau (date_b)",
      regImpactChangedFieldsLabel: (fields) => `Trường thay đổi: ${fields}`,
      regImpactActionItemsHeading: "Danh mục hành động khuyến nghị (action_items)",
      regImpactTransitionNotesHeading: "Lưu ý chuyển tiếp & cảnh báo (transition_notes & warnings)",
      regImpactNoDeltasNote:
        "Không có nghĩa vụ tuân thủ nào được thêm, sửa hoặc bãi bỏ trong cửa sổ đối chiếu này.",
      regImpactSnippetNoteProd:
        "Đích Production (api.dos.ai) · Khớp chặt OpenAPI v1 & mcp/tools.json (additionalProperties: false), KHÔNG chứa tenant_org_id, đã POSIX single-quote escaped với $DOS_API_KEY.",
      regImpactSnippetNoteBeta:
        "Đích Beta (beta-api.dos.ai) · Khớp chặt OpenAPI v1 & mcp/tools.json (additionalProperties: false), KHÔNG chứa tenant_org_id, đã POSIX single-quote escaped với $DOS_API_KEY.",
      regImpactSnippetNoteSdk:
        "Ví dụ TypeScript (@dos.ai/law) & Python (dos-law) tích hợp kiểm tra #11148 impact_basis và isConsolidatedLegalDocRef / is_consolidated_legal_doc_ref để tách VBHN khỏi operative_amending_acts.",
      regImpactAnnounceResult: (basis, level, count) =>
        `Đã đánh giá tác động pháp lý: impact_basis=${basis}, mức ${level}, ${count} nghĩa vụ thay đổi, human_review_required=true.`,
      regImpactAnnounceError: (codes) =>
        `Đánh giá tác động pháp lý thất bại (${codes}) — đã chặn fail-closed.`,
    },
    en: {
      docTitle: `DOS/Luat — Vietnamese Legal Intelligence & MCP ${MCP_VER} Developer Portal`,
      skipLink: "Skip to main content",
      brandSub: "Developer Documentation Portal",
      navLabel: "Primary navigation",
      navConnectors: "AI Connectors",
      navMcp: `${COUNTS.mcpToolsTotal} MCP Tools`,
      navRest: "REST API v1",
      navQuickstart: "Quickstart & SDKs",
      navTools: "Sandbox & Tools",
      navWalkthroughs: "Walkthroughs & Cloud Sandbox",
      navArchitecture: "Architecture & License",
      langGroupLabel: "Display language",
      themeLightAction: "Light mode",
      themeDarkAction: "Dark mode",
      themeToggleAria: "Toggle light or dark color scheme",
      heroTitle: "Vietnamese Legal Intelligence Infrastructure for Humans & AI Agents",
      heroLead:
        `Bilingual interactive developer portal for the DOS/Luat Open Ecosystem: connect directly to the hosted Remote MCP server at api.dos.ai/mcp/law, explore all ${COUNTS.mcpToolsTotal} MCP ${MCP_VER} tools, ${COUNTS.restOpsTotal} REST v1 operations across ${COUNTS.restPathsTotal} paths, ${COUNTS.skillsTotal} Agent Skills, and one-click configs for Claude, ChatGPT, Gemini, Codex, VS Code, and Cursor.`,
      ctaLuatApp: "Search Free on Luat.app ↗",
      ctaDocsHub: "GitBook Docs (docs.luat.app) ↗",
      ctaBetaLuat: "Try beta.luat.app ↗",
      ctaApiPortal: "API & MCP Portal (luat.app) ↗",
      ctaSandbox: "Offline API & MCP Sandbox ↓",
      ctaOpenApi: "Download OpenAPI v1 (.yaml)",
      ctaCustomGpt: "Download Custom GPT OpenAPI (.json)",
      ctaLlmsTxt: "llms.txt",
      ctaLlmsFullTxt: "llms-full.txt",
      statMcpLabel: `MCP Tools (${COUNTS.mcpToolsFree} Free · ${COUNTS.mcpToolsPaid} Paid)`,
      statRestLabel: `REST v1 Operations across ${COUNTS.restPathsTotal} paths`,
      statConfigsLabel: "Local CLI/IDE Config Templates",
      statGptLabel: "Read-only Custom GPT Operations",
      connectorsTitle: "1. AI Client Connectors: Hosted Web Remote MCP, Local CLI/IDE & Custom GPT",
      connectorsLead:
        "Clear separation between zero-install web connectors (no GitHub download required) and local developer CLI/IDE configuration templates.",
      trackWebTitle: "Track A — Hosted Web Remote MCP (Claude.ai Web/Mobile & ChatGPT Connectors)",
      badgeNoGithub: "● No GitHub download needed",
      trackWebDesc:
        "Mainstream users on Claude.ai (Web/Mobile) and ChatGPT Connectors connect directly to our hosted Remote MCP server. No GitHub clone, Node, or Python setup required.",
      trackWebOAuth:
        "1-click DOS.Me OAuth 2.1: OAuth 2.1 flow is managed server-side via DOS.Me / https://luat.app/api-mcp (also supports manual Bearer dos_sk_... API keys).",
      copyUrlBtn: "Copy URL",
      copyRemoteUrlAria: "Copy Remote MCP URL https://api.dos.ai/mcp/law",
      claudeWebCardTitle: "Claude.ai (Web & Mobile)",
      claudeWebCardDesc:
        "Go to Settings → Connectors → Add custom connector → paste https://api.dos.ai/mcp/law and sign in with 1-click DOS.Me OAuth 2.1 or a dos_sk_... key.",
      chatgptConnCardTitle: "ChatGPT Connectors / Developer Mode",
      chatgptConnCardDesc:
        "Add a Remote MCP Server pointing to https://api.dos.ai/mcp/law (Streamable HTTP MCP 2025-03-26) with server-side DOS.Me OAuth 2.1.",
      trackLocalTitle: `Track B — Local CLI & IDE Configs (${COUNTS.localConfigsTotal} Templates Live from mcp/configs/*)`,
      badgeLocalConfig: `${COUNTS.localConfigsTotal} canonical configs`,
      trackLocalDesc:
        "Choose your coding CLI or IDE to copy the exact template from mcp/configs/ or merge safely without overwriting existing servers using dos-law-check init.",
      trackGptTitle: "Track C — ChatGPT Custom GPT Actions (Trimmed OpenAPI 3.1.0)",
      badgeReadOnly10: `● ${COUNTS.customGptOpsTotal} read-only ops`,
      trackGptDesc:
        `Purpose-built for GPT Builder from connectors/chatgpt/openapi-custom-gpt.json: ${COUNTS.customGptOpsTotal} read-only operations (x-openai-isConsequential: false, zero tenant_org_id exposure).`,
      downloadCustomGptBtn: "Download openapi-custom-gpt.json",
      viewCustomGptBtn: "Open Raw JSON ↗",
      mcpTitle: `2. Interactive ${COUNTS.mcpToolsTotal}-Tool MCP Catalog (MCP ${MCP_VER})`,
      mcpLead:
        "Generated directly from mcp/tools.json. Every retrieval and verification tool returns grounded EvidencePack payloads with Canonical ELI/AKN URIs and immutable version_ids.",
      mcpSearchLabel: "Search MCP tools (name, description, or parameters)",
      mcpSearchPlaceholder: "e.g., verify_citation, as_of_date, obligations...",
      mcpTierFilterAria: "Filter MCP tools by tier",
      filterAllMcp: `All (${COUNTS.mcpToolsTotal})`,
      filterFreeMcp: `● Free (${COUNTS.mcpToolsFree})`,
      filterPaidMcp: `◆ Paid / Tenant (${COUNTS.mcpToolsPaid})`,
      restTitle: "3. REST API v1 Route Explorer (OpenAPI 3.1.0)",
      restLead:
        `Parsed live from docs/openapi-v1.yaml targeting https://api.dos.ai/v1/law: ${COUNTS.restOpsFree} Free read-only operations plus ${COUNTS.restOpsPaid} Paid/Tenant compliance, webhook, feedback, and annotation operations across ${COUNTS.restPathsTotal} paths.`,
      viewOpenApiBtn: "View openapi-v1.yaml ↗",
      restSearchLabel: "Filter REST v1 routes (path, operationId, summary)",
      restSearchPlaceholder: "e.g., /v1/law/effectiveness, /watch/subscriptions, annotations...",
      restTierFilterAria: "Filter REST operations by tier",
      filterAllRest: `All (${COUNTS.restOpsTotal})`,
      filterFreeRest: `● Free (${COUNTS.restOpsFree})`,
      filterPaidRest: `◆ Paid / Tenant (${COUNTS.restOpsPaid})`,
      restMethodFilterAria: "Filter REST operations by HTTP method",
      filterMethodAll: "All Methods",
      quickstartTitle: "4. Quickstart, SDKs, CLI (dos-law-check) & Error Codes",
      quickstartLead:
        "All five official SDKs — TypeScript (@dos.ai/law), Python (dos-law), Go (sdks/go), PHP (sdks/php), and .NET (sdks/dotnet) — ship with zero runtime dependencies, automatic 429/503 retries, MCP 2025-03-26, and HMAC-SHA256 webhook verification.",
      errorsTitle: `${COUNTS.errorCodesTotal} Canonical LawErrorCode Values & Gateway Handling`,
      errorsLead:
        "On 402 Payment Required, 429 Too Many Requests, or 503 Service Unavailable, inspect Retry-After and record X-Request-Id for support diagnostics.",
      toolsTitle: "5. Interactive Sandbox Explorer & Playgrounds",
      toolsLead:
        "100% client-side in your browser — never sends payloads, URIs, or test secrets over the network.",
      sandboxTitle: "Interactive API & MCP Sandbox Explorer (100% Offline)",
      badgeOfflineSandbox: "● Offline Sandbox (0 Network Calls)",
      sandboxDesc:
        `Interactively explore all ${COUNTS.restOpsTotal} REST v1 routes and ${COUNTS.mcpToolsTotal} MCP ${MCP_VER} tools (plus initialize & tools/list) client-side: live Canonical URI (vn/...) and ISO date (YYYY-MM-DD) validation, visual EvidencePack cards, Raw Request/Response JSON tabs, and 1-click $DOS_API_KEY commands.`,
      sandboxPresetsLabel: "Quick scenarios:",
      sandboxPresetsAria: "Quick sandbox scenarios",
      sandboxPresetSearch: "POST /search (E-Invoice 2026)",
      sandboxPresetArticle: "GET /article (Decree 123 Art. 10)",
      sandboxPresetCatalog: "GET /catalog (Browse)",
      sandboxPresetVerify: "POST /citations/verify",
      sandboxModeLabel: "Protocol Mode",
      sandboxModeAria: "Select sandbox protocol mode",
      sandboxModeRest: `REST API v1 (${COUNTS.restOpsTotal})`,
      sandboxModeMcp: `MCP ${MCP_VER} (${COUNTS.mcpToolsTotal} + 2)`,
      sandboxTargetLabel: "Select REST Route or MCP Tool / Method",
      sandboxEnvLabel: "Target Gateway",
      sandboxEnvAria: "Select gateway target environment",
      sandboxEnvProd: "Prod (api.dos.ai)",
      sandboxEnvBeta: "Beta (beta-api.dos.ai)",
      sandboxParamsHeading: "Parameters & Live Validation",
      sandboxResetBtn: "Reset Sample",
      sandboxRunBtn: "Simulate Run",
      sandboxSecretNoticeTitle: "Never enter real API keys:",
      sandboxSecretNoticeBody:
        "This sandbox runs 100% offline and never accepts real dos_sk_... secrets. Copyable commands always reference $DOS_API_KEY.",
      sandboxEvidenceHeading: "Visual EvidencePack Cards & Simulated Output",
      sandboxOfflineTag: "100% Client-Side Simulation",
      sandboxJsonHeading: "Raw Request / Response JSON",
      sandboxJsonTabsAria: "Toggle Raw Request or Raw Response JSON",
      sandboxTabRequest: "Raw Request",
      sandboxTabResponse: "Raw Response JSON",
      sandboxCopyReqAria: "Copy Raw Request",
      sandboxCopyResAria: "Copy Raw Response JSON",
      sandboxCommandsHeading: "1-Click Copyable Commands ($DOS_API_KEY)",
      sandboxCmdTabsAria: "Select terminal or SDK command format",
      sandboxCopyCmdAria: "Copy sandbox command",
      sandboxCmdNoteProd:
        "Production target: https://api.dos.ai · Uses $DOS_API_KEY environment placeholder (never hardcode keys).",
      sandboxCmdNoteBeta:
        "Beta target: https://beta-api.dos.ai · Uses $DOS_API_KEY environment placeholder against Beta.",
      sandboxNoParamsNotice: "This operation takes no required input parameters. Click Simulate Run or switch tabs to inspect the output.",
      sandboxValidBanner: "Inputs valid — deterministic offline simulation updated",
      sandboxInvalidBanner: "Validation failed — simulated LawApiError payload shown",
      sandboxWarnBanner: "Input notes / advisories:",
      sandboxRequiredTag: "Required",
      sandboxOptionalTag: "Optional",
      sandboxBooleanLabel: "Enable flag (true)",
      sandboxPackAsOf: "As-of date",
      sandboxPackMode: "Answer mode",
      sandboxPackConfidence: "Confidence",
      sandboxWarningsHeading: "Warnings",
      sandboxNodeUriLabel: "node_uri",
      sandboxVersionIdLabel: "version_id",
      sandboxValidRangeLabel: "valid_range",
      sandboxOfficialUrlLabel: "Official source",
      sandboxOpenOfficialUrl: "Open official text ↗",
      sandboxOpenEnded: "open-ended (null)",
      sandboxModsLabel: "Related modifications:",
      sandboxNoEvidence: "No EvidencePack items matched the current simulated filter.",
      sandboxReqErrEmpty: (k) => `Parameter "${k}" is required.`,
      sandboxReqErrSecret: "Value resembles a real dos_sk_... API key — redacted to $DOS_API_KEY.",
      sandboxErrDateFormat: (k) => `"${k}" must be an ISO YYYY-MM-DD date (e.g., 2026-01-01).`,
      sandboxErrDateCalendar: (k) => `"${k}" is not a valid calendar date.`,
      sandboxErrPeriodYm: (k) => `"${k}" must match YYYY-MM (e.g., 2026-07).`,
      sandboxErrUuid: (k) => `"${k}" must be a valid UUID (8-4-4-4-12 hex format).`,
      sandboxErrScopeConflict: "Cannot combine scope=\"central\" with province (returns HTTP 400).",
      sandboxErrSsrf: "webhook_url must use public HTTPS and cannot target localhost or private IPs (SSRF_BLOCKED).",
      sandboxErrIntRange: (k, min, max) => `"${k}" must be an integer between ${min} and ${max}.`,
      sandboxErrInteger: (k) => `"${k}" must be a valid whole integer.`,
      sandboxErrObligationsIdentity: "Supply either entity_profile (select entity_type) or entity_profile_id.",
      sandboxWarnDocUriNode: (docUri) => `doc_uri normally expects a document-level URI (suggested: ${docUri}).`,
      sandboxWarnDateOrder: "date_a is later than date_b.",
      sandboxMcpInitTitle: "MCP 2025-03-26 Session Handshake (initialize)",
      sandboxMcpInitDesc: "Initialize Streamable HTTP MCP 2025-03-26 session, negotiate protocolVersion, and obtain Mcp-Session-Id.",
      sandboxMcpListTitle: `List All ${COUNTS.mcpToolsTotal} MCP Legal Tools (tools/list)`,
      sandboxMcpListDesc: `Discover all ${COUNTS.mcpToolsTotal} canonical Vietnamese legal tools from mcp/tools.json.`,
      sandboxEdgesUnit: "edges",
      sandboxItemsUnit: "items",
      sandboxToolsUnit: "tools",
      snipGenTitle: "1-Click API & MCP Snippet Generator",
      snipGenDesc:
        `Pick any of the ${COUNTS.restOpsTotal} REST v1 endpoints or ${COUNTS.mcpToolsTotal} MCP ${MCP_VER} tools and copy ready-to-run snippets for curl, TypeScript (@dos.ai/law), Python (dos-law), Go (sdks/go), or MCP JSON-RPC.`,
      snipPresetsLabel: "Popular targets:",
      snipPresetsAria: "Popular endpoint presets",
      snipModeLabel: "Protocol mode",
      snipModeAria: "Select protocol mode",
      snipModeRest: `REST API v1 (${COUNTS.restOpsTotal})`,
      snipModeMcp: `MCP Tools (${COUNTS.mcpToolsTotal})`,
      snipTargetLabel: "Select REST Endpoint or MCP Tool",
      snipEnvLabel: "Gateway Environment",
      snipEnvProd: "Production (api.dos.ai)",
      snipEnvBeta: "Beta (beta-api.dos.ai)",
      snipCopyAria: "Copy generated code snippet",
      snipNoteProd: "Production Gateway: https://api.dos.ai · Uses your unified dos_sk_... key from app.dos.ai.",
      snipNoteBeta: "Beta Gateway: https://beta-api.dos.ai · Uses your unified dos_sk_... key against the beta gateway.",
      badgeClientOnly: "● 100% Client-Side",
      badgeWebCrypto: "● Local Web Crypto",
      uriToolTitle: "Canonical ELI/AKN URI Validator & Inspector",
      uriToolDesc:
        "Validates vn/{doc_type}/{year}/{normalized_number}[/part-...][/ch-...][/sec-...][/art-...][/cl-...][/pt-...][/app-...] against all 15 canonical doc_type codes and strictly increasing structural depth (part/app < ch < sec < art < cl < pt).",
      uriPresetsLabel: "Quick presets:",
      uriPresetsAria: "Canonical URI quick presets",
      uriPresetClause: "Decree 123 (Art. 10 Cl. 2)",
      uriPresetLaw: "Enterprise Law 59 (Art. 10 Cl. 1)",
      uriPresetDoc: "Document URI (Law 38/2019)",
      uriPresetInvalid: "Invalid depth order (cl before art)",
      uriInputLabel: "Enter Canonical URI (doc_uri or node_uri)",
      uriInputPlaceholder: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      clearBtn: "Clear",
      uriComposerSummary: "Quick URI Builder & Document Number Normalizer (normalizeDocNumber)",
      uriComposeTypeLabel: "Document Type (doc_type)",
      uriComposeYearLabel: "Year (1900–2199)",
      uriComposeNumLabel: "Raw Document Number (auto-slugified)",
      uriComposeChLabel: "Chapter (ch-, optional)",
      uriComposeArtLabel: "Article (art-, optional)",
      uriComposeClLabel: "Clause (cl-, optional)",
      uriComposePtLabel: "Point (pt-, optional)",
      uriComposeApplyBtn: "Build & Inspect URI",
      uriValidDocTitle: "Valid — Document URI (doc_uri)",
      uriValidNodeTitle: "Valid — Structural Node URI (node_uri)",
      uriInvalidTitle: "Invalid Canonical ELI/AKN URI",
      uriFieldCountry: "Jurisdiction",
      uriFieldDocType: "Document Type (doc_type)",
      uriFieldYear: "Year",
      uriFieldNumber: "Normalized Number",
      uriFieldNodeType: "Node Type",
      uriFieldDocUri: "Canonical doc_uri",
      uriFieldNodeUri: "Canonical node_uri",
      uriSegmentsHeading: "Parsed Structural Segments (strictly increasing depth)",
      uriDepthLabel: "Depth",
      uriHintPrefix: "Suggested fix:",
      uriSnippetsTitle: "Copyable API / SDK Snippets for this URI",
      tplGovToolTitle: "Template ID & Official .gov.vn Download URL Inspector",
      tplGovToolDesc:
        "Offline client-side validator for v0.23.0 legal template IDs (proc: / app: length 5–200, or curated:<slug> length 9–128 with .docx download preview) and official Vietnamese government download URLs (HTTPS-only, max 2048 chars, no userinfo/non-default port, hostname strictly matching *.gov.vn, vbpl.vn, or quochoi.vn).",
      tplIdHeading: "1. Template ID Inspector (TEMPLATE_ID_RE)",
      tplIdPresetsLabel: "Quick presets:",
      tplIdPresetsAria: "Template ID quick presets",
      tplIdPresetProc: "proc: Public Service",
      tplIdPresetApp: "app: Law Appendix",
      tplIdPresetCurated: "curated: Contract",
      tplIdPresetBadPrefix: "Invalid prefix",
      tplIdPresetShort: "Too short",
      tplIdInputLabel: "Enter Template ID (proc:..., app:..., or curated:...)",
      tplIdInputPlaceholder: "curated:hdld-xac-dinh-thoi-han",
      tplIdValidTitle: "Valid — Canonical v0.23.0 Template ID",
      tplIdInvalidTitle: "Invalid Template ID",
      tplIdFieldNormalized: "Normalized ID (trimmed)",
      tplIdFieldPrefix: "Source Prefix",
      tplIdFieldSlug: "Template Identifier",
      tplIdFieldLength: "Length",
      tplIdFieldDocxPath: ".docx Download Path (GET)",
      tplIdPrefixProcDesc: "proc: · Administrative Procedure (National Public Service Portal)",
      tplIdPrefixAppDesc: "app: · Normative Legal Document Appendix",
      tplIdPrefixCuratedDesc: "curated: · Curated Contract Template (supports binary .docx export)",
      tplIdSnippetsTitle: "Copyable Lookup Snippets (REST & CLI)",
      tplIdErrEmpty: "Enter a Template ID (e.g., proc:1.000123-mau-01 or curated:hdld-xac-dinh-thoi-han).",
      tplIdErrLength: (len) => `Trimmed length is ${len} chars; must be 5–200 chars (curated: must be 9–128 chars).`,
      tplIdErrFormat: "Must start with proc:, app: (alphanumeric + [A-Za-z0-9._-], max 191 chars) or curated: (lowercase slug [a-z0-9-], length 9–128).",
      tplIdHintFormat: "Valid examples: proc:1.000123-mau-01, app:vn-nd-2020-123-mau-01, or curated:hdld-xac-dinh-thoi-han",
      govUrlHeading: "2. Official .gov.vn Download URL Inspector",
      govUrlPresetsLabel: "Quick presets:",
      govUrlPresetsAria: "Official government URL quick presets",
      govUrlPresetDvc: "dichvucong.gov.vn",
      govUrlPresetVbpl: "vbpl.vn",
      govUrlPresetQuochoi: "quochoi.vn",
      govUrlPresetHttp: "HTTP (blocked)",
      govUrlPresetSpoof: "Spoofed host",
      govUrlInputLabel: "Enter Official Download URL (HTTPS)",
      govUrlInputPlaceholder: "https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx",
      govUrlValidTitle: "Valid — Trusted Official Government Download URL",
      govUrlInvalidTitle: "Rejected by Official Government Download URL Policy",
      govUrlFieldNormalized: "Normalized Safe URL",
      govUrlFieldHostname: "Hostname",
      govUrlFieldMatchedDomain: "Trusted Domain Group",
      govUrlFieldPort: "Port",
      govUrlFieldLength: "Length",
      govUrlPortDefault: "443 (default HTTPS)",
      govUrlCopyAria: "Copy normalized official download URL",
      govUrlErrEmpty: "Enter a download URL to inspect.",
      govUrlErrControl: "URL contains ASCII control characters (0x00–0x1F or 0x7F).",
      govUrlErrWhitespace: "URL must not contain internal whitespace.",
      govUrlErrTooLong: (len) => `URL length is ${len} chars (exceeds 2048-character limit).`,
      govUrlErrParse: "Unable to parse as a valid URL.",
      govUrlErrHttps: "HTTPS protocol is strictly required (http:// and other schemes are rejected).",
      govUrlErrUserinfo: "Embedded userinfo credentials (user:pass@) are forbidden.",
      govUrlErrPort: (port) => `Non-default port (:${port}) is forbidden; only empty or 443 is allowed.`,
      govUrlErrHost: (host) => `Hostname "${host}" does not match *.gov.vn, vbpl.vn, or quochoi.vn.`,
      govUrlHintHost: "Only HTTPS URLs hosted on *.gov.vn (e.g., dichvucong.gov.vn, anle.toaan.gov.vn), vbpl.vn, or quochoi.vn are permitted.",
      hsToolTitle: "Offline HS Code Normalizer & 21-Regime FTA Tariff Calculator",
      hsToolDesc:
        "100% client-side, zero-network Vietnam HS Code normalizer (8471.30.20 → 84713020, 2/4/6/8-digit check), 21-regime import/export & FTA tariff calculator (MFN, NORMAL, EXPORT, VAT, SCT + 16 FTAs), and 1-click REST / dos-law-check hs CLI / MCP snippet generator.",
      hsDisclaimerTitle: "Disclaimer:",
      hsDisclaimerBody:
        "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.",
      hsNormHeading: "1. HS Code Normalizer & Level Validator (2/4/6/8-digit)",
      hsPresetsLabel: "Quick presets:",
      hsPresetsAria: "HS code quick presets",
      hsPresetLaptop: "8471.30.20 (Laptop)",
      hsPresetCoffee: "0901.21.10 (Coffee)",
      hsPresetSubheading: "847130 (6-digit)",
      hsPresetChapter: "09 (2-digit Chapter)",
      hsPresetInvalid: "Invalid 7-digit",
      hsCodeInputLabel: "Enter HS Code (2, 4, 6, or 8 digits; dots/spaces allowed)",
      hsCodeInputPlaceholder: "8471.30.20",
      hsValidTitle: "Valid — Canonical Vietnam HS Code",
      hsInvalidTitle: "Invalid HS Code",
      hsFieldNormalized: "Normalized HS Code (digits)",
      hsFieldFormatted: "Formatted Notation",
      hsFieldLevel: "Hierarchy Level",
      hsFieldChapter: "HS Chapter (2-digit)",
      hsLevel2: "Level 2 · Chapter",
      hsLevel4: "Level 4 · Heading",
      hsLevel6: "Level 6 · Subheading",
      hsLevel8: "Level 8 · National Tariff Line",
      hsSnippetsTitle: "Copyable Lookup Snippets (REST, CLI & MCP)",
      hsErrEmpty: "Enter an HS code (e.g., 8471.30.20, 09012110, 847130, or 09).",
      hsErrFormat: "HS code must contain exactly 2, 4, 6, or 8 digits (optionally grouped in 2-digit pairs with dots or spaces).",
      hsHintFormat: "Valid examples: 09, 0901, 0901.21, 8471.30.20, or 84713020.",
      hsCalcHeading: "2. 21-Regime FTA Tariff Calculator (Offline Sandbox)",
      hsRegimeLabel: "Tariff Regime (21 canonical regimes)",
      hsAsOfLabel: "Effective Date (as_of, YYYY-MM-DD)",
      hsCifLabel: "CIF Value",
      hsCurrencyLabel: "Currency",
      hsFxLabel: "VND/USD Exchange Rate (required for USD)",
      hsDutyRateLabel: "Illustrative Import Duty (%)",
      hsSctRateLabel: "Illustrative SCT (%)",
      hsVatRateLabel: "Illustrative VAT (%)",
      hsCalcValidTitle: "Offline Landed Cost Estimate (Illustrative)",
      hsCalcInvalidTitle: "Cannot calculate — fix input validation errors",
      hsCalcFieldCifVnd: "CIF Value (VND)",
      hsCalcFieldDutyVnd: "Import Duty (VND)",
      hsCalcFieldSctVnd: "Special Consumption Tax (VND)",
      hsCalcFieldVatVnd: "VAT (VND)",
      hsCalcFieldTotalTax: "Total Tax (VND)",
      hsCalcFieldLandedCost: "Landed Cost (VND)",
      hsCalcFieldCoForm: "Typical C/O Form",
      hsCalcSnippetTitle: "Authoritative Calculation Snippets (POST /hs-codes/calculate & CLI)",
      hsCalcNoteOffline: "Note: Offline calculation uses your entered illustrative rates. Call POST /v1/law/hs-codes/calculate or dos-law-check hs calc for authoritative point-in-time statutory rates.",
      hsCalcErrHs: "Enter a valid 2/4/6/8-digit HS code on the left panel first.",
      hsCalcErrCif: "CIF value must be a positive number greater than 0.",
      hsCalcErrFx: "exchange_rate_vnd > 0 is required when currency is USD.",
      hsCalcErrRate: "Illustrative tax rates must be valid non-negative numbers.",
      hsCalcErrAsOf: "as_of must be a valid ISO YYYY-MM-DD calendar date.",
      tthcToolTitle: "Offline TTHC Procedure Code (DVCQG) & Portal URL Inspector",
      tthcToolDesc:
        "100% client-side, zero-network validator for Vietnam Administrative Procedure (TTHC) codes/slugs (ProcedureCodeOrSlug: 1..200 ASCII alnum/'.'/'_'/'-', rejecting '..'/slashes/whitespace) and National Public Service Portal (https://dichvucong.gov.vn/) URLs, with 1-click REST & 7/7 dos-law-check procedures CLI snippets.",
      tthcDisclaimerTitle: "Disclaimer:",
      tthcDisclaimerBody:
        "Not legal advice, not tax advice, and not professional advice. Administrative procedure (TTHC) checklists, statutory fees, and legal-basis drift alerts are for general informational reference only — always verify official Vietnamese statutory texts and submit filings directly via https://dichvucong.gov.vn/.",
      tthcCodeHeading: "1. TTHC Procedure Code / Slug Validator (ProcedureCodeOrSlug)",
      tthcPresetsLabel: "Quick presets:",
      tthcPresetsAria: "TTHC procedure code quick presets",
      tthcPresetJsc: "2.002043 (JSC Reg)",
      tthcPresetTravel: "1.004602 (Intl. Travel)",
      tthcPresetSlug: "Canonical Slug",
      tthcPresetInvalid: "Invalid traversal (..)",
      tthcCodeInputLabel: "Enter TTHC Procedure Code or Slug (1..200 ASCII chars)",
      tthcCodeInputPlaceholder: "2.002043",
      tthcAsOfLabel: "Legal-basis drift date (as_of_date, YYYY-MM-DD)",
      tthcLevelLabel: "Implementation level (level for GET /procedures)",
      tthcLevelAll: "All levels",
      tthcLevelMinistry: "Ministry (ministry)",
      tthcLevelProvince: "Province / City (province)",
      tthcLevelWard: "Ward / Commune (ward)",
      tthcValidTitle: "Valid — Canonical TTHC ProcedureCodeOrSlug",
      tthcInvalidTitle: "Invalid TTHC Procedure Code or Slug",
      tthcFieldNormalized: "Normalized codeOrSlug",
      tthcFieldKind: "Identifier Kind",
      tthcKindCode: "DVCQG Procedure Code",
      tthcKindSlug: "Canonical Procedure Slug",
      tthcFieldLength: "Length (1..200)",
      tthcFieldAsOf: "Effective Check Date (as_of_date)",
      tthcSnippetsTitle: "Copyable Lookup Snippets (REST v1 & 7/7 CLI dos-law-check procedures)",
      tthcErrEmpty: "Enter a TTHC procedure code (e.g., 2.002043) or canonical slug.",
      tthcErrLength: "Procedure code or slug must be between 1 and 200 characters.",
      tthcErrTraversal: "Path traversal segments ('..') and slashes ('/' or '\\\\') are strictly rejected.",
      tthcErrFormat: "Must be 1..200 ASCII alphanumeric, '.', '_', or '-' characters (with at least one alphanumeric; no whitespace or control chars).",
      tthcHintFormat: "Valid examples: 2.002043, 1.004602, 2.002043.H26, or 2-002043-dang-ky-thanh-lap-cong-ty-co-phan.",
      tthcErrAsOf: "as_of_date must be a valid ISO YYYY-MM-DD calendar date (or leave blank).",
      tthcUrlHeading: "2. DVCQG Source URL Validator (https://dichvucong.gov.vn/)",
      tthcUrlPresetsLabel: "URL presets:",
      tthcUrlPresetsAria: "DVCQG URL quick presets",
      tthcUrlPresetDetail: "Procedure Detail (2.002043)",
      tthcUrlPresetForm: "Form Attachment (.docx)",
      tthcUrlPresetHttp: "Invalid HTTP",
      tthcUrlPresetSpoof: "Spoofed Host",
      tthcUrlInputLabel: "Enter DVCQG procedure source or attachment URL",
      tthcUrlInputPlaceholder: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
      tthcUrlValidTitle: "Valid — Official National Public Service Portal (DVCQG) URL",
      tthcUrlInvalidTitle: "Invalid DVCQG URL (rejected fail-closed)",
      tthcUrlFieldHost: "Official Hostname",
      tthcUrlFieldProtocol: "Scheme",
      tthcUrlFieldCodeParam: "ma_thu_tuc Parameter",
      tthcUrlFieldCanonical: "Canonical URL",
      tthcUrlNoneParam: "(none)",
      tthcUrlErrEmpty: "Enter an official URL starting with https://dichvucong.gov.vn/.",
      tthcUrlErrLength: "URL exceeds the 2,048-character limit or contains whitespace / control characters.",
      tthcUrlErrParse: "Input is not a valid URL.",
      tthcUrlErrHttps: "HTTPS protocol is strictly required (http:// and other schemes are rejected).",
      tthcUrlErrUserinfo: "Embedded userinfo credentials (user:pass@) are forbidden.",
      tthcUrlErrPort: (port) => `Non-default port (:${port}) is forbidden; only empty or 443 is allowed.`,
      tthcUrlErrHost: (host) => `Hostname "${host}" does not exactly match dichvucong.gov.vn.`,
      tthcUrlHintHost: "Only HTTPS URLs hosted on exact hostname dichvucong.gov.vn (https://dichvucong.gov.vn/...) are permitted.",
      playbookToolTitle: "Offline Corporate Legal Playbook & Contract Citation Checker",
      playbookToolDesc:
        "Paste commercial contract clauses (NDA, SaaS, Game/Tech Licensing, FCT Withholding Tax, PDPA, IP Ownership, 8% Commercial Penalty Cap & Arbitration) for 100% client-side offline risk screening, bilingual EN/VI redlines, Canonical ELI/AKN URI extraction, and ready-to-run DOS Legal API verification commands (POST /v1/law/citations/verify).",
      playbookDisclaimerTitle: "Disclaimer:",
      playbookDisclaimerBody:
        "Not legal advice, not tax advice, and not professional advice. Contract screening results, playbook flags, and redline suggestions are automated informational references only — always verify cited Vietnamese statutes via DOS Legal API (/citations/verify, /effectiveness) and consult a licensed lawyer or certified tax adviser before executing contracts.",
      playbookPresetsLabel: "Sample clauses:",
      playbookPresetsAria: "Contract clause quick presets",
      playbookPresetNda: "NDA (Confidentiality)",
      playbookPresetSaas: "SaaS (Liability & Renewal)",
      playbookPresetGame: "Game / Tech Licensing",
      playbookPresetFct: "FCT Withholding Tax",
      playbookPresetPdpa: "PDPA (Personal Data)",
      playbookPresetIp: "IP Ownership",
      playbookPresetPenalty: "8% Penalty Cap & Courts",
      playbookCategoryLabel: "Filter by risk domain (7 categories)",
      playbookCatAll: "All 7 risk domains (all)",
      playbookCatNda: "NDA / Confidentiality (nda)",
      playbookCatSaas: "SaaS / Cloud (saas)",
      playbookCatLicensing: "Game & Cross-border Licensing",
      playbookCatFct: "FCT Withholding Tax (fct_tax)",
      playbookCatPdpa: "Personal Data Protection (pdpa)",
      playbookCatIp: "IP Ownership (ip_ownership)",
      playbookCatGovLaw: "Governing Law, Arbitration & 8% Cap",
      playbookAsOfLabel: "Effective verification date (as_of_date, YYYY-MM-DD)",
      playbookClauseInputLabel: "Paste contract clause to screen (supports English & Vietnamese — 100% local in browser)",
      playbookClausePlaceholder: "Paste a contract clause or pick one of the sample presets above...",
      playbookFindingsHeading: "1. Playbook Redline Findings & Suggestions",
      playbookCitationsHeading: "2. ELI/AKN Citation Checker & API Verification",
      playbookEmptyTitle: "No contract clause entered yet",
      playbookEmptyDetail: "Paste a contract clause or click one of the 7 sample presets above (NDA, SaaS, Game/Tech, FCT, PDPA, IP, 8% Penalty Cap).",
      playbookErrAsOf: "as_of_date must be a valid ISO YYYY-MM-DD calendar date.",
      playbookCleanTitle: "No playbook risk flags triggered for current filter",
      playbookCleanDetail: "No automated risk patterns matched, but always verify statutory citations via DOS Legal API and consult qualified counsel.",
      playbookSummaryFound: (total, high, medium) =>
        `Flagged ${total} playbook finding${total === 1 ? "" : "s"} (${high} High · ${medium} Medium)`,
      playbookSevHigh: "HIGH",
      playbookSevMedium: "MEDIUM",
      playbookRedlineLabel: "Suggested Redline:",
      playbookCopyRedline: "Copy redline suggestion",
      playbookStatutoryRefsLabel: "Statutory References (ELI/AKN):",
      playbookCitationsEmpty: "No Vietnamese statutory doc numbers or Canonical ELI/AKN URIs detected in the clause text.",
      playbookCitationsFound: (count) => `Detected ${count} statutory citation${count === 1 ? "" : "s"} / ELI/AKN URI${count === 1 ? "" : "s"}`,
      playbookCitationSupersededBadge: "SUPERSEDED / REPEALED",
      playbookCitationNotYetEffectiveBadge: "NOT YET EFFECTIVE ON AS_OF_DATE",
      playbookCitationInvalidUriBadge: "Invalid ELI/AKN URI",
      playbookCitationValidUriBadge: "Valid ELI/AKN",
      playbookCitationNormalizedUri: "Canonical URI",
      playbookCitationVerifyHeading: "Copyable Verification Commands (REST v1 / CLI)",
      playbookCitationNoteFallback: "Verify point-in-time validity as of as_of_date via DOS Legal API (/citations/verify & /effectiveness).",
      btToolTitle: "Interactive Bitemporal Point-in-Time Legal Timeline Visualizer",
      btToolDesc:
        "Explore Luat.app's bitemporal legal graph (Valid Time as_of_date + Promulgation Time issued_date) 100% offline across 3 real Vietnamese statutory transition tracks: Enterprise Registration (01/2021/ND-CP → 168/2025/ND-CP), Personal Data Protection (13/2023/ND-CP → Law 91/2025/QH15 + Decree 356/2025/ND-CP), and VAT / E-Invoice milestones (Law 48/2024/QH15 & Decree 70/2025/ND-CP amending 123/2020/ND-CP), with shell-escaped REST (GET /v1/law/as-of, POST /v1/law/effectiveness) and dos-law-check CLI commands.",
      btDisclaimerTitle: "Disclaimer:",
      btDisclaimerBody:
        "Not legal advice, not tax advice, and not professional advice. This offline bitemporal legal timeline and statutory transition visualizer is for general technical and informational illustration only — always verify live statutory validity via DOS Legal API (/v1/law/as-of, /v1/law/effectiveness) and official Vietnamese government portals, and consult a licensed lawyer or certified tax adviser.",
      btPresetsLabel: "Transition presets:",
      btPresetsAria: "Quick statutory transition date presets",
      btPresetPre2025: "2024-06-01 (Pre-2025)",
      btPresetEinvoice2025: "2025-06-01 (Decree 70/2025)",
      btPresetPreJul2025: "2025-06-30 (Pre-Jul 1 Eve)",
      btPresetJul2025: "2025-07-01 (168 & VAT 48)",
      btPresetPre2026: "2025-12-31 (Pre-PDPL Eve)",
      btPresetPdpl2026: "2026-01-01 (Law 91 & 356)",
      btPresetBaseline2026: "2026-12-24 (Current)",
      btTrackLabel: "Filter statutory transition track (3 domains)",
      btTrackAll: "All 3 tracks (9 instruments)",
      btTrackEnterprise: "Enterprise Registration (01/2021 → 168/2025)",
      btTrackPdpa: "Personal Data Protection (13/2023 → 91/2025 + 356/2025)",
      btTrackVat: "VAT & E-Invoice (48/2024 & 70/2025)",
      btAsOfLabel: "Point-in-time query date (as_of_date, YYYY-MM-DD)",
      btDocSelectLabel: "Target statute for API / CLI snippets",
      btSliderLabel: "Interactive as_of_date timeline slider (2021-01-01 → 2026-12-31)",
      btTimelineHeading: "1. Point-in-Time Effectiveness & Transition Graph",
      btCommandsHeading: "2. Shell-Escaped REST v1 & CLI Verification Commands",
      btErrAsOf: "as_of_date must be a valid ISO YYYY-MM-DD calendar date.",
      btSummaryCounts: (effective, amended, expired, notYet, asOf) =>
        `As of ${asOf}: ${effective} effective · ${amended} amended · ${expired} expired · ${notYet} not_yet_effective`,
      btStatusEffective: "Effective (effective)",
      btStatusAmended: "Amended (amended)",
      btStatusExpired: "Expired (expired)",
      btStatusNotYetEffective: "Not Yet Effective (not_yet_effective)",
      btPhaseNotYetIssued: "Not yet promulgated (before issued_date)",
      btPhaseIssuedPending: "Promulgated · Pending effective date",
      btPhaseInForce: "In force (within modelled transitions)",
      btPhaseInForceAmended: "In force (with active amendments)",
      btPhaseSupersededExpired: "Superseded / repealed",
      btFieldIssued: "Promulgated (issued_date)",
      btFieldValidRange: "Valid Range (valid_range)",
      btFieldPhase: "Bitemporal Phase",
      btFieldCanonicalUri: "Canonical ELI/AKN URI",
      btFieldStatus: "Effectiveness Status",
      btTransitionCutoff: (date) => `Cutoff: ${date}`,
      btRelationLabel: "Graph edge:",
      btInspectDocBtn: "Inspect API / CLI",
      btTthcDriftAlert: (procCode, replacedBy) =>
        `TTHC Drift Alert (#545): DVCQG procedure ${procCode} citing this expired decree triggers drift_alert — replaced by ${replacedBy}.`,
      btCmdPanelSummary: (docNumber, statusLabel, asOf) =>
        `${docNumber} as of ${asOf}: ${statusLabel}`,
      btCmdCopyHeading: "REST v1 curl (GET /v1/law/as-of & POST /v1/law/effectiveness) & dos-law-check CLI",
      btCmdNote:
        "All arguments are POSIX single-quote shell-escaped and URI-encoded; supply your real key via $DOS_API_KEY.",
      btOutsideSliderRange: (date, min, max) =>
        `Date ${date} is outside the slider viewport (${min}..${max}); statutory effectiveness is still evaluated accurately for ${date}.`,
      btPresent: "Present (∞)",
      btBarAriaLabel: (docNumber, validFrom, validTo, statusLabel) =>
        `${docNumber}, valid from ${validFrom} to ${validTo}, status: ${statusLabel}`,
      usageToolTitle: "Interactive Free vs Paid 22-MCP Tool & API Usage Planner",
      usageToolDesc:
        "Classify monthly API and agent call volumes across all 22 MCP tools (tool catalog synced from mcp/tools.json; classified into 17 Free vs 5 Paid tools) covering law search, citation verification, HS/FTA tariffs, TTHC procedures, and business/invoice vendor risk, and generate copy-ready SDK/MCP setup snippets.",
      usageDisclaimerTitle: "Disclaimer:",
      usageDisclaimerBody:
        "Not legal advice, not tax advice, and not professional advice. This offline 22-MCP tool & API usage planner provides technical call-volume classification (Free vs Paid tier) only and is not a commercial price quote. Check live plan rates, quotas, and entitlements directly at https://luat.app and https://dos.ai.",
      usagePresetsLabel: "Workflow presets:",
      usagePresetsAria: "Quick API and MCP workflow usage presets",
      usagePresetSolo: "Solo Researcher (100% Free)",
      usagePresetImportExport: "Customs · HS/FTA & TTHC (Free)",
      usagePresetLawFirm: "Law Firm / In-House Counsel (Paid)",
      usagePresetAccounting: "Accounting · Tax · ERP MST (Paid)",
      usagePresetAiAgent: "AI Agent / LegalTech SaaS (All 22)",
      usageSeatsLabel: "Active seats / AI agents / workflows (1–10,000)",
      usageEnvLabel: "Target server environment",
      usageEnvProd: "Production (api.dos.ai)",
      usageEnvBeta: "Beta (beta-api.dos.ai)",
      usageClientLabel: "Setup snippet format",
      usageClientCurl: "curl (REST Entitlements + MCP JSON-RPC)",
      usageClientCli: "CLI (dos-law-check doctor & mcp-test)",
      usageClientTs: "TypeScript SDK (@dos.ai/law)",
      usageClientPy: "Python SDK (dos-law)",
      usageClientMcpJson: "Remote MCP Config (.mcp.json)",
      usageTierFilterLabel: "Filter 22 MCP tool matrix",
      usageFilterAll: "All 22 tools (17 Free · 5 Paid)",
      usageFilterFree: "17 Free tools only (Free Tier)",
      usageFilterPaid: "5 Paid tools only (Paid / Tenant)",
      usageBulkLabel: "Quick selection:",
      usageBulkAria: "Quick MCP tool selection actions",
      usageBtnFreeOnly: "Enable 17 Free tools only",
      usageBtnSelectAll: "Enable all 22 tools",
      usageBtnClearAll: "Clear all",
      usageSummaryHeading: "1. Free vs Paid Classification & Monthly Volume Breakdown",
      usageSnippetsHeading: "2. Copy-Ready SDK / MCP Setup & Entitlement Snippets (Shell-Escaped)",
      usageCallsPerSeatLabel: "Calls/mo/seat",
      usageCallsInputAria: (toolName) => `Monthly calls per seat for MCP tool ${toolName}`,
      usageGroupSubtotal: (activeCount, totalCount, monthlyCalls) =>
        `${activeCount}/${totalCount} on · ${monthlyCalls} calls/mo`,
      usageErrSeats: "Active seats / AI agents must be an integer between 1 and 10,000.",
      usageErrCalls: (toolName) =>
        `Monthly calls per seat for ${toolName} must be an integer between 0 and 10,000,000.`,
      usageTierBannerNone:
        "No MCP tools selected — enable at least one tool or pick a workflow preset above.",
      usageTierBannerFree: (activeFree, totalFree, monthlyCalls) =>
        `All ${activeFree}/${totalFree} selected tools are in the Free tier (${monthlyCalls} calls/mo, 0 Paid calls) — volume is subject to Free-tier RPM & daily caps; verify live quotas via GET /v1/law/entitlements.`,
      usageTierBannerPaid: (activePaid, totalPaid, monthlyCalls) =>
        `Paid / Tenant Plan Required: using ${activePaid}/${totalPaid} Paid tools out of ${monthlyCalls} calls/mo.`,
      usageBadgeTierNone: "None selected",
      usageBadgeTierFree: "● Free Tier",
      usageBadgeTierPaid: "◆ Paid / Tenant",
      usageWriteRoleAlert:
        "Write-role notice: Your workflow enables subscribe_changes (HMAC-SHA256 Legal Watch webhook registration), which requires a Paid/Tenant plan and a non-viewer organization role. tenant_org_id is strictly server-bound.",
      usageKpiToolsLabel: "Enabled MCP Tools",
      usageKpiToolsValue: (active, total, freeActive, freeTotal, paidActive, paidTotal) =>
        `${active}/${total} (Free ${freeActive}/${freeTotal} · Paid ${paidActive}/${paidTotal})`,
      usageKpiMonthlyLabel: "Estimated Monthly Volume",
      usageKpiMonthlyValue: (totalCalls, seats) => `${totalCalls} calls (${seats} seats/agents)`,
      usageKpiSplitLabel: "Free / Paid Call Split",
      usageKpiSplitValue: (freeCalls, freePct, paidCalls, paidPct) =>
        `${freeCalls} (${freePct}%) · ${paidCalls} (${paidPct}%)`,
      usageKpiDailyLabel: "Daily Average (~30 days)",
      usageKpiDailyValue: (dailyAvg) => `${dailyAvg} calls/day`,
      usageBarAriaLabel: (freePct, paidPct, freeCalls, paidCalls) =>
        `Call volume split: ${freePct}% Free (${freeCalls} calls), ${paidPct}% Paid (${paidCalls} calls)`,
      usageBarLegend: (freePct, paidPct) => `Free: ${freePct}% · Paid: ${paidPct}%`,
      usageTableCaption: "Monthly Call Breakdown Across 7 Workflow Groups (22 MCP Tools)",
      usageColWorkflow: "Workflow Group",
      usageColTier: "Tier",
      usageColTools: "Active Tools",
      usageColMonthly: "Monthly Calls",
      usageColShare: "Share",
      usagePricingTitle: "Live Plan Pricing & Quotas (No Static Price Estimates):",
      usagePricingBody:
        "This offline planner intentionally does not invent static currency rates. For live commercial plan pricing, daily/RPM quotas, and MST Watchlist entitlements, check the official portals below or call GET /v1/law/entitlements (Free tier).",
      usageLinkLuatApp: "View Plans on Luat.app ↗",
      usageLinkApiMcp: "API & MCP Portal (luat.app/api-mcp) ↗",
      usageLinkDosAi: "DOS.AI Platform (dos.ai) ↗",
      usageSnippetSummary: (clientLabel, envHost, activeCount) =>
        `${clientLabel} · ${envHost} · ${activeCount} enabled MCP tools`,
      usageSnippetCopyHeading: "Copy-Ready Setup & Entitlement Verification Snippet",
      usageSnippetNote:
        "All shell arguments are POSIX single-quote escaped; always supply your real key via $DOS_API_KEY and never commit credentials.",
      usageSnippetEmpty: "Enable at least one MCP tool to generate a tailored setup snippet.",
      usageAnnounceUpdated: (activeTools, totalTools, totalMonthly, tierLabel) =>
        `Usage plan updated: ${activeTools}/${totalTools} MCP tools, ${totalMonthly} calls/month, recommended tier: ${tierLabel}.`,
      usageMutatingChip: "Write",
      whsimTitle: "Interactive Legal Watch Webhook Simulator & HMAC-SHA256 Payload Tester",
      whsimDesc:
        "100% browser-side, zero-network simulator for all 4 canonical specs/webhook-events.schema.json event variants — legal.document.amended (VAT / e-invoice), legal.document.repealed (#545 Decree 01/2021/NĐ-CP → 168/2025/NĐ-CP), business.risk.detected (fail-closed HOLD), and business.status.changed (taxpayer recovery → REVIEW_VENDOR) — with live Web Crypto HMAC-SHA256 signing & constant-time verification, 4 receiver failure-mode simulators, and copy-ready starter code.",
      whsimDisclaimerTitle: "Disclaimer & Security Notice:",
      whsimDisclaimerBody:
        "Not legal advice, not tax advice, and not professional advice. For local technical testing only — runs 100% in your browser with zero network calls. Never paste production webhook secrets or live API keys; the default whsec_demo_local_only_not_for_prod placeholder is strictly for local simulation.",
      whsimEventPresetsLabel: "4 Canonical Event Variants:",
      whsimEventPresetsAria: "Select Legal Watch webhook event variant",
      whsimPresetAmended: "1. legal.document.amended (VAT / E-Invoice)",
      whsimPresetRepealed: "2. legal.document.repealed (#545: 01/2021 → 168/2025)",
      whsimPresetRisk: "3. business.risk.detected (Fail-Closed HOLD)",
      whsimPresetStatus: "4. business.status.changed (Recovery → REVIEW_VENDOR)",
      whsimModePresetsLabel: "Receiver Verification Scenario:",
      whsimModePresetsAria: "Select webhook success or failure-mode simulation",
      whsimModeValid: "Valid (200 OK)",
      whsimModeReplay: "Clock-Skew Replay (>300s, 401 Rejected)",
      whsimModeTampered: "Tampered Body (401 Signature Mismatch)",
      whsimModeDuplicate: "Duplicate delivery_id (200 Idempotent Deduplicated)",
      whsimSecretLabel: "Demo Signing Secret (local placeholder only, ≥16 chars)",
      whsimTimestampLabel: "Base X-DOS-Legal-Timestamp (Unix seconds)",
      whsimNowBtn: "Now",
      whsimSkewLabel: "Simulated Clock-Skew Offset (seconds, ±300s window)",
      whsimDeliveryIdLabel: "X-DOS-Legal-Delivery-Id (UUID for idempotency)",
      whsimNewUuidBtn: "New UUID",
      whsimUrlLabel: "Local Receiver URL for curl Command",
      whsimBodyLabel: "Raw UTF-8 JSON Body (signed over exact raw bytes before JSON parsing)",
      whsimVerificationHeading: "1. Live Web Crypto HMAC-SHA256 & 4-Step Receiver Verification",
      whsimSnippetsHeading: "2. Shell-Escaped curl & Production Receiver Starters",
      whsimSnippetTabsAria: "Select webhook receiver snippet format",
      whsimTabCurl: "curl",
      whsimTabNode: "Node / TS",
      whsimTabPython: "Python",
      whsimTabGo: "Go",
      whsimTabErp: "ERP Gate",
      whsimTabJiraLinear: "Jira / Linear",
      whsimSubtleUnavailableTitle: "Web Crypto API (crypto.subtle) is unavailable",
      whsimSubtleUnavailableBody:
        "window.crypto.subtle requires a secure context (HTTPS or http://localhost). Serve this portal over HTTPS/localhost or run dos-law-check webhook-send from the CLI.",
      whsimBlockedTitle: "Invalid simulator input — signing & command generation paused (fail-closed)",
      whsimErrSecretEmpty: "INVALID_SECRET: enter a non-empty demo secret.",
      whsimErrTimestampInvalid: "INVALID_TIMESTAMP: timestamp must be a positive integer Unix epoch (seconds).",
      whsimErrSkewInvalid: "INVALID_SKEW: clock skew must be an integer between -86400 and 86400 seconds.",
      whsimErrDeliveryIdInvalid: "INVALID_DELIVERY_ID: X-DOS-Legal-Delivery-Id must be a valid UUID.",
      whsimErrUrlInvalid: "INVALID_URL: receiver URL for curl must be a valid http:// or https:// URL without control characters.",
      whsimSecretShortWarn: (len) =>
        `Warning: demo secret is only ${len} chars; production SDKs require at least 16 characters.`,
      whsimDemoSecretNote:
        "Using local demo placeholder secret whsec_demo_local_only_not_for_prod (never use in production).",
      whsimOutcomeValidTitle: "200 OK — HMAC-SHA256 Verified & Event Processed",
      whsimOutcomeReplayTitle: "401 Unauthorized — Replay Window Rejected (WEBHOOK_REPLAY_EXPIRED)",
      whsimOutcomeTamperedTitle: "401 Unauthorized — Tampered Body Signature Mismatch (WEBHOOK_SIGNATURE_INVALID)",
      whsimOutcomeDuplicateTitle: "200 OK — Idempotent Duplicate Delivery Skipped",
      whsimOutcomeInvalidJsonTitle: "400 Bad Request — HMAC Verified, Malformed JSON Payload (invalid_json)",
      whsimStep1Title: "Step 1 · Secret & Header Format",
      whsimStep2Title: "Step 2 · Replay Guard (±300s Window)",
      whsimStep3Title: "Step 3 · Constant-Time HMAC-SHA256",
      whsimStep4Title: "Step 4 · Delivery Idempotency Cache",
      whsimStep1Pass: (secretLen) => `Passed: ${secretLen}-char secret, positive integer timestamp, valid UUID delivery_id, v1=<64-hex> format.`,
      whsimStep1WarnShort: (secretLen) => `Warning: secret is ${secretLen} chars (< 16-char minimum enforced by official SDKs).`,
      whsimStep2Pass: (skew, iso) => `Passed: skew ${skew}s is within the ±300s replay window · UTC: ${iso}`,
      whsimStep2Fail: (absSkew, iso) => `Rejected (401 WEBHOOK_REPLAY_EXPIRED): |skew| = ${absSkew}s exceeds ±300s · UTC: ${iso}`,
      whsimStep3Pass: "Passed: header signature matches HMAC-SHA256(secret, '<timestamp>.<raw_body>') in constant time.",
      whsimStep3Fail: "Rejected (401 WEBHOOK_SIGNATURE_INVALID): wire payload bytes were mutated after signing.",
      whsimStep4Fresh: (id) => `Fresh delivery: ${id} not in idempotency store — process business logic, then persist delivery_id.`,
      whsimStep4Duplicate: (id) => `Duplicate redelivery (200 OK): ${id} already processed — skip side effects to prevent duplicate holds/tickets.`,
      whsimStep4Skipped:
        "Skipped (fail-closed): request failed replay or HMAC-SHA256 authentication (HTTP 401), so idempotency storage is never queried or mutated.",
      whsimStep4InvalidJson:
        "Rejected (400 invalid_json): raw-byte HMAC-SHA256 verification passed, then JSON parsing failed — receiver responds HTTP 400 invalid_json before persisting delivery_id.",
      whsimTamperNote: (desc) => `Simulated in-transit mutation: ${desc}`,
      whsimSignedSigLabel: "Wire header (signed over original body):",
      whsimWireSigLabel: "Receiver recomputed (over tampered body):",
      whsimHeadersHeading: "Signed Delivery Headers (1-Click Copy)",
      whsimPayloadHeading: "Payload & Receiver Routing Summary",
      whsimPayloadBytesLabel: "Wire UTF-8 Size",
      whsimPayloadEventLabel: "event_type (schema)",
      whsimPayloadSubjectLabel: "Subject (URI / MST)",
      whsimPayloadActionLabel: "Business Routing",
      whsimJsonValid: (bytes) => `Valid JSON · ${bytes} UTF-8 bytes`,
      whsimJsonInvalid: (bytes) => `Raw text (invalid JSON) · ${bytes} UTF-8 bytes`,
      whsimReceiverResponseHeading: "Simulated Receiver HTTP Response",
      whsimStarterLinksHeading: "Official Receiver Starters on GitHub:",
      whsimSnippetBlocked: "Resolve the input validation errors above to generate safe shell-escaped curl and receiver snippets.",
      whsimSnippetNote:
        "All curl arguments are POSIX single-quote escaped; always load DOS_LEGAL_WEBHOOK_SECRET from environment variables.",
      whsimAnnounceResult: (httpStatus, code, eventType) =>
        `Webhook simulation updated: HTTP ${httpStatus} (${code}) for ${eventType}.`,
      whsimLinkNode: "Node / TypeScript Receiver ↗",
      whsimLinkPython: "Python Receiver ↗",
      whsimLinkGo: "Go SDK Webhooks ↗",
      whsimLinkErp: "ERP MISA/Bravo & Odoo ↗",
      whsimLinkWorkflow: "n8n / Make Workflows ↗",
      whsimLinkSchema: "webhook-events.schema.json ↗",
      whToolTitle: "HMAC-SHA256 Webhook Signature Tester (Web Crypto)",
      whWarningTitle: "Security Notice:",
      whWarningBody:
        "Test secrets only — runs 100% locally in your browser and never sends data over the network. Never paste production webhook secrets or API keys.",
      whPresetsLabel: "Sample payloads:",
      whPresetsAria: "Webhook payload presets",
      whPresetAmended: "legal.document.amended",
      whPresetGolden: "Golden Vector (UTF-8)",
      whPresetPublished: "legal.document.published",
      whSecretLabel: "Test Secret (minimum 16 characters)",
      whTimestampLabel: "X-DOS-Legal-Timestamp (Unix seconds)",
      whNowBtn: "Use Current Time (Now)",
      whBodyLabel: "Raw JSON Body (exact UTF-8 bytes before parsing)",
      whSigInputLabel: "X-DOS-Legal-Signature to Verify (optional)",
      whSigInputPlaceholder: "v1=...",
      whFillSigBtn: "Use Computed Signature",
      whSubtleUnavailableTitle: "Web Crypto API (crypto.subtle) is unavailable",
      whSubtleUnavailableBody:
        "window.crypto.subtle requires a secure context (HTTPS or http://localhost). Serve this portal over HTTPS/localhost or run `dos-law-check webhook-send` from the CLI.",
      whComputedPassTitle: "Computed HMAC-SHA256 locally via Web Crypto",
      whComputedBlockedTitle: "Cannot compute signature — fix input errors below",
      whSecretTooShort: (len) => `Test secret is ${len} chars; SDKs enforce a minimum of 16 characters.`,
      whSecretEmpty: "Enter a non-empty test secret to compute HMAC-SHA256.",
      whTimestampInvalid: "Timestamp must be a positive integer Unix epoch value (seconds).",
      whReplayPass: (skew) => `Within ±300s replay window (clock skew: ${skew}s)`,
      whReplayExpired: (skew) => `WEBHOOK_REPLAY_EXPIRED: skew ${skew}s exceeds ±300s replay window`,
      whJsonValid: (bytes) => `Valid JSON · ${bytes} UTF-8 bytes`,
      whJsonInvalid: (bytes) => `Raw text (invalid JSON) · ${bytes} UTF-8 bytes — signed over exact raw bytes`,
      whHeadersHeading: "Computed Delivery Headers (1-click copy)",
      whVerifyHeading: "Constant-Time Signature Verification",
      whVerifyMatch: "SIGNATURE MATCH — Constant-time verification PASSED",
      whVerifyMatchExpired: "HMAC signature matches, but timestamp exceeds ±300s replay window (WEBHOOK_REPLAY_EXPIRED)",
      whVerifyMismatch: "SIGNATURE MISMATCH (WEBHOOK_SIGNATURE_INVALID) — does not match <timestamp>.<raw_body>",
      whVerifyBadPrefix: "WEBHOOK_SIGNATURE_INVALID — signature must start with v1=",
      whVerifyBadHex: "WEBHOOK_SIGNATURE_INVALID — digest after v1= must be 64 lowercase hex chars (0-9a-f)",
      whCurlHeading: "Local Receiver curl Test Snippet",
      walkthroughsTitle: "6. Interactive Walkthroughs & Cloud Sandbox Launcher",
      walkthroughsLead:
        "5 bilingual step-by-step integration walkthroughs with deterministic offline dry-run simulation (zero live paid calls, zero leaked secrets) plus 1-click StackBlitz, CodeSandbox & Playwright deep links.",
      walkthroughsCardHeading: "Choose an Integration Scenario (5 Cloud Sandbox & Playwright Scenarios)",
      wtOfflineBadge: "● Safe Offline Dry-Run (0 Network Calls)",
      wtScenarioTabsAria: "Select interactive walkthrough scenario",
      wtTabLegalSearch: "1. Legal Search & Catalog Degraded",
      wtTabWebhook: "2. HMAC-SHA256 Webhook & Replay Guard",
      wtTabMcpInspector: `3. MCP 2025-03-26 Inspector (${COUNTS.mcpToolsTotal} Tools)`,
      wtTabTemplatesVbhn: "4. Curated Templates (.docx) & VBHN",
      wtTabHsAndTthc: "5. HS Tariff & TTHC Drift Walkthrough",
      wtDisclaimer:
        "For technical reference only — Not legal advice, not tax advice, and not professional advice. Always verify official Vietnam customs tariff schedules, DVCQG procedures, and operative legal texts.",
      wtLaunchLabel: "1-Click Launch:",
      wtLaunchStackBlitz: "Open in StackBlitz ↗",
      wtLaunchCodeSandbox: "Open in CodeSandbox ↗",
      wtLaunchPlaywright: "View Playwright Demo ↗",
      wtStepTabsAria: "Walkthrough steps",
      wtCopyCodeAria: "Copy walkthrough step code snippet",
      wtPrevStepBtn: "← Previous Step",
      wtNextStepBtn: "Next Step →",
      wtRunDryRunBtn: "Run Simulated Dry-Run",
      wtDryRunHeading: "Simulated Dry-Run Output (Sanitized)",
      wtDryRunNoticeTitle: "Zero-Risk Simulation:",
      wtDryRunNoticeBody:
        "Run Simulated Dry-Run executes 100% locally in your browser with deterministic sanitized fixtures — never calling live paid endpoints or exposing real secrets.",
      wtCopyOutputAria: "Copy simulated dry-run output",
      wtStepCounter: (stepNum, total) => `Step ${stepNum} of ${total}`,
      wtDryRunReadyBadge: "Ready for Dry-Run",
      wtDryRunDoneBadge: (status) => `HTTP ${status} · Dry-Run Passed`,
      wtDryRunReadyPrompt:
        'Click "Run Simulated Dry-Run" to inspect the deterministic sanitized response for this step.',
      wtDryRunLatency: "0ms · Offline",
      wtDryRunHeadersLabel: "Key Headers:",
      archTitle: "7. Architecture Boundary: Closed Core (DOS/DOS.AI) + Open Ecosystem (DOS/Luat)",
      archLead:
        "DOS/Luat (Apache-2.0) is strictly the thin public Open Ecosystem layer for developers and AI agents; all Gold legal corpora, graph engines, and gateways stay private in DOS/DOS.AI.",
      archTableCaption: "Responsibility boundary between public Open Ecosystem and private Closed Core",
      colLayer: "Layer",
      colRepo: "Repository / Runtime",
      colLicense: "License & Access",
      rowSdkTitle: "TypeScript (@dos.ai/law), Python (dos-law), Go (sdks/go), PHP (sdks/php), .NET (sdks/dotnet) SDKs & dos-law-check CLI",
      rowSdkLicense: "Apache-2.0 · Public on GitHub",
      rowMcpTitle: `MCP Registry (server.json, ${COUNTS.mcpToolsTotal} Tools), ${COUNTS.localConfigsTotal} CLI/IDE Configs, ${COUNTS.skillsTotal} Agent Skills & Workflows`,
      rowMcpLicense: "Apache-2.0 · Public on GitHub",
      rowSpecTitle: "Canonical ELI/AKN URI, EvidencePack, Webhook & 8-Axis Benchmark Specs",
      rowSpecLicense: "Apache-2.0 · No corpus dumps or secrets",
      rowCoreTitle: "Gold Legal Corpus, Bitemporal Graph, Hybrid GraphRAG, Compliance Rules & Gateway",
      rowCoreLicense: "Proprietary (Closed Core) · Accessed via API / OAuth",
      attrTitle: "Vietnamese Normative Legal Texts & Open Data Attribution",
      attrBody:
        "Under Clause 2, Article 15 of the Vietnam Intellectual Property Law, official normative legal texts are excluded from copyright protection. Bootstrap dataset metadata incorporates CC BY 4.0 attribution for th1nhng0/vietnamese-legal-documents (strictly separate from the Apache-2.0 software license).",
      linksTitle: "Official Ecosystem Links",
      footerBrand: "DOS Legal Open Ecosystem (DOS/Luat)",
      footerMeta: "Zero-dependency static portal generated directly from live repository specs.",
      // Dynamic strings
      copyBtn: "Copy",
      copiedMsg: "Copied",
      copyFailMsg: "Copy failed",
      badgeFree: "● Free Tier",
      badgePaid: "◆ Paid / Tenant",
      badgeWriteRole: "Non-viewer org role required",
      showDetails: "Parameters & Snippets",
      hideDetails: "Hide Details",
      paramsHeading: "Input Parameters",
      noParams: "No required parameters.",
      colParam: "Parameter",
      colType: "Type",
      colRequired: "Required",
      colDesc: "Description & Constraints",
      reqYes: "Required",
      reqNo: "Optional",
      outputHeading: "Key Output Fields",
      responsesHeading: "HTTP Responses",
      snippetsHeading: "Copy-Paste Snippets",
      showingMcp: (n, total) => `Showing ${n} of ${total} MCP tools`,
      showingRest: (n, total) => `Showing ${n} of ${total} REST v1 operations`,
      noMatches: "No matching items. Try another keyword or reset the filters.",
      targetFileLabel: "Target config file:",
      cliInitLabel: "Safe init/merge command (dos-law-check):",
      customGptPromptTitle: "Anti-Hallucination Custom GPT Instructions",
      customGptOpsTitle: `${COUNTS.customGptOpsTotal} Read-Only Operations Included in openapi-custom-gpt.json`,
      copyJsonBtn: "Copy JSON Schema",
      copyInstructionsBtn: "Copy Instructions",
      localConfigTabAria: "Select local CLI or IDE client",
      quickstartTabAria: "Select quickstart language tab",
      snippetTabAria: "Select code snippet language",
      subscribeSecurityNote:
        "Security invariant: tenant_org_id is strictly server-bound (never caller-supplied). webhook_url enforces public HTTPS-only delivery and SSRF protection.",
      hsCalcPgTitle: "Interactive Vietnam HS/FTA Customs Duty & Tax Playground (21 Tariff Regimes)",
      hsCalcPgDesc:
        "Compare MFN against all 21 canonical OpenAPI v1 tariff regimes (MFN, NORMAL, EXPORT, VAT, SCT, and 16 FTAs including EVFTA, CPTPP, RCEP, ATIGA, ACFTA, UKVFTA…) 100% client-side: compute deterministic Import Duty, Special Consumption Tax (SCT compounding on CIF + Import Duty), VAT (compounding on CIF + Import Duty + SCT), Total Landed Cost, Savings vs MFN, required C/O forms, and copy POSIX-escaped POST https://api.dos.ai/v1/law/hs-codes/calculate snippets.",
      hsCalcPgDisclaimerTitle: "Legal, Tax & Customs Brokerage Disclaimer:",
      hsCalcPgDisclaimerBody:
        "Notice: Illustrative offline tariff rates shown below are for technical reference only — not legal advice, not tax advice, not customs brokerage advice, and not a substitute for professional advice. Always verify live point-in-time statutory schedules via api.dos.ai (POST /v1/law/hs-codes/calculate) and official General Department of Vietnam Customs schedules (customs.gov.vn) before customs filing.",
      hsCalcPgPresetsLabel: "5 Vietnam trade HS presets:",
      hsCalcPgPresetsAria: "Select sample Vietnam trade HS code",
      hsCalcPgPresetCoffee: "0901.21.10 · Roasted Coffee (MFN 15%)",
      hsCalcPgPresetTshirt: "6109.10.00 · Cotton T-Shirts (MFN 20%)",
      hsCalcPgPresetCar: "8703.23.51 · Passenger Car 1.5–2.0L (MFN 64% · SCT 40%)",
      hsCalcPgPresetPhone: "8517.13.00 · Smartphones (ITA 0%)",
      hsCalcPgPresetLaptop: "8471.30.20 · Laptops (ITA 0%)",
      hsCalcPgCodeLabel: "HS Code (2/4/6/8 digits, dots allowed)",
      hsCalcPgCodePlaceholder: "0901.21.10",
      hsCalcPgRegimeLabel: "Tariff / FTA Regime (21 canonical schedules)",
      hsCalcPgCifLabel: "Total Shipment CIF Value",
      hsCalcPgCurrencyLabel: "Currency",
      hsCalcPgFxLabel: "FX Rate VND/USD (required for USD)",
      hsCalcPgQtyLabel: "Quantity (for per-unit landed cost)",
      hsCalcPgAsOfLabel: "Effective Date (as_of, YYYY-MM-DD)",
      hsCalcPgEnvLabel: "Target Gateway for Code Snippets",
      hsCalcPgEnvProd: "Production (api.dos.ai)",
      hsCalcPgEnvBeta: "Beta (beta-api.dos.ai)",
      hsCalcPgImportRateLabel: "Selected Regime Import Duty (%)",
      hsCalcPgSctRateLabel: "Special Consumption Tax — SCT (%)",
      hsCalcPgVatRateLabel: "Value-Added Tax — VAT (%)",
      hsCalcPgRateActionsLabel: "Illustrative rates",
      hsCalcPgResetRatesBtn: "Reset Preset Rates",
      hsCalcPgBreakdownHeading: "1. Import Duty, SCT, VAT, Savings vs MFN & Required C/O Breakdown",
      hsCalcPgSnippetsHeading: "2. Copyable API (POST /v1/law/hs-codes/calculate), CLI & SDK Snippets",
      hsCalcPgSnippetTabsAria: "Select HS/FTA calculation code snippet format",
      hsCalcPgTabCurl: "curl",
      hsCalcPgTabCli: "CLI (dos-law-check)",
      hsCalcPgTabTs: "TypeScript",
      hsCalcPgTabPy: "Python",
      hsCalcPgTabGo: "Go",
      hsCalcPgComparisonHeading: "3. Interactive 21-Regime Comparison Table (MFN vs 16 FTAs & Statutory Schedules)",
      hsCalcPgTableFilterAria: "Filter tariff regimes in comparison table",
      hsCalcPgFilterImport: "Import Schedules (MFN + NORMAL + 16 FTAs)",
      hsCalcPgFilterFta: "16 Preferential FTAs Only",
      hsCalcPgFilterAll: "All 21 Canonical Regimes",
      hsCalcPgValidTitle: "Deterministic Customs Duty & Landed Cost (VND)",
      hsCalcPgInvalidTitle: "Invalid HS/FTA Calculation Parameters",
      hsCalcPgPresetMatched: (desc) => `Offline trade preset: ${desc}`,
      hsCalcPgCustomCodeNote:
        "Custom HS code (outside the 5 offline presets): calculating with your entered Import Duty / SCT / VAT rates. Call POST /v1/law/hs-codes/calculate for authoritative Decree schedules.",
      hsCalcPgCoLabel: "Required C/O Form",
      hsCalcPgPartnerLabel: "Partner Bloc / Scope",
      hsCalcPgSourceDecreeLabel: "Statutory Decree (ELI/AKN)",
      hsCalcPgBestFtaTag: "Best FTA",
      hsCalcPgSelectedTag: "Selected",
      hsCalcPgDomesticTag: "Statutory Schedule",
      hsCalcPgSavingsWin: (amount, pct) =>
        `Saves ${amount} (${pct}% of MFN total tax) vs MFN — including cascading SCT & VAT reductions.`,
      hsCalcPgSavingsSame: "Total tax equals MFN baseline (0 VND difference).",
      hsCalcPgSavingsHigher: (amount) =>
        `${amount} higher than MFN — verify C/O eligibility or apply MFN if the shipment qualifies.`,
      hsCalcPgSavingsNoCoTip:
        "Customs tip: MFN is already 0% (e.g., WTO ITA-1 electronics), so FTA C/O overhead is typically unnecessary unless contractually required.",
      hsCalcPgSavingsBestTip: (regime, coForm, amount) =>
        `Lowest preferential FTA for this preset: ${regime} (${coForm}) — saves up to ${amount} vs MFN.`,
      hsCalcPgFormulaHeading: "Compounding Statutory Formula (Vietnam Import Duty → SCT → VAT)",
      hsCalcPgRowCif: "Customs CIF Value (VND)",
      hsCalcPgRowImportDuty: "Import Duty",
      hsCalcPgRowSct: "Special Consumption Tax (SCT)",
      hsCalcPgRowVat: "Value-Added Tax (VAT)",
      hsCalcPgRowTotalTax: "Total Taxes (Import Duty + SCT + VAT)",
      hsCalcPgRowLandedCost: "Total Landed Cost (CIF + Total Taxes)",
      hsCalcPgRowPerUnit: (qty, unit) => {
        const unitPlural = qty === 1 || unit === "kg" ? unit : `${unit}s`;
        return `Estimated Landed Cost / 1 ${unit} (${qty.toLocaleString("en-US")} ${unitPlural})`;
      },
      hsCalcPgRowMfnTotal: "MFN Baseline Total Tax (for comparison)",
      hsCalcPgTableCaption: (formatted, count) =>
        `Illustrative tariff comparison for HS ${formatted} (${count} regimes shown)`,
      hsCalcPgColRegime: "Regime",
      hsCalcPgColPartner: "Partner Bloc / Scope",
      hsCalcPgColRate: "Import Duty (%)",
      hsCalcPgColCoForm: "Required C/O Form",
      hsCalcPgColImportDuty: "Import Duty (VND)",
      hsCalcPgColTotalTax: "Total Tax (VND)",
      hsCalcPgColSavings: "Savings vs MFN",
      hsCalcPgColAction: "Action",
      hsCalcPgApplyBtn: "Apply",
      hsCalcPgActiveBtn: "Selected",
      hsCalcPgNonImportNote: "Domestic / export statutory schedule (does not replace MFN import duty).",
      hsCalcPgSnippetNoteProd:
        "Production target: https://api.dos.ai/v1/law/hs-codes/calculate · All parameters are POSIX shell-escaped and reference $DOS_API_KEY.",
      hsCalcPgSnippetNoteBeta:
        "Beta target: https://beta-api.dos.ai/v1/law/hs-codes/calculate · All parameters are POSIX shell-escaped and reference $DOS_API_KEY.",
      hsCalcPgErrFixFirst: "Fix the invalid input fields above to render the comparison table and copyable API snippets.",
      hsCalcPgErrHs: "HS code must be 2, 4, 6, or 8 digits (optional dot or space grouping).",
      hsCalcPgErrRegime: "Regime must be one of the 21 canonical OpenAPI v1 HsTariffRegime codes.",
      hsCalcPgErrCif: "CIF value must be a valid positive number (> 0 and ≤ 10^15).",
      hsCalcPgErrCurrency: "Currency must be USD or VND.",
      hsCalcPgErrFx: "VND/USD exchange rate must be a valid positive number (> 0 and ≤ 10^9) for USD.",
      hsCalcPgErrQty: "Quantity must be a whole integer between 1 and 1,000,000.",
      hsCalcPgErrAsOf: "Effective date as_of must be a valid ISO calendar date (YYYY-MM-DD).",
      hsCalcPgErrRate: "Tax rate out of range (Import Duty 0–150%, SCT 0–500%, VAT 0–100%).",
      hsCalcPgAnnounceResult: (formatted, regime, totalTax, landed) =>
        `Calculated HS ${formatted} under ${regime}: total tax ${totalTax}, total landed cost ${landed}.`,
      hsCalcPgAnnounceError: (codes) => `HS/FTA calculation validation failed: ${codes}.`,
      hsCalcPgImportOverrideNotice: (ratePct) =>
        `Manual import-duty override active (${ratePct}%) for offline browser simulation only: live POST /v1/law/hs-codes/calculate (HsTariffCalculateRequest) always applies authoritative statutory schedule rates on the API (only sct_rate_pct and vat_rate_pct can be overridden).`,
      citeEvalTitle: "Interactive Legal AI Citation Faithfulness & Hallucination Checker (#citation-eval-playground)",
      citeEvalDesc:
        "100% client-side, zero-network Vietnamese legal AI citation faithfulness evaluator: computes a deterministic 0–100 score across 4 pillars (Grounding, Bitemporal Currency as_of_date, Editorial VBHN Separation, and Non-Legal/Tax Disclaimer), labels every extracted citation (Valid / Superseded / VBHN-Warning / Unverified / Obsolete TTHC), and generates POSIX shell-escaped dos-law-check audit-citations, Langfuse/Phoenix JSON/OTLP eval pipeline, MCP verify_citation / get_procedure, and REST curl snippets.",
      citeEvalDisclaimerTitle: "Legal & Tax Disclaimer:",
      citeEvalDisclaimerBody:
        "Note: This offline citation faithfulness evaluator is strictly for technical QA and LLM benchmarking — not legal advice, not tax advice, and not professional advice. Always verify primary Vietnamese legislation and official TTHC procedure codes live via api.dos.ai (POST /v1/law/citations/verify, MCP verify_citation) and official government portals (dichvucong.gov.vn, vbpl.vn).",
      citeEvalPresetsLabel: "4 realistic Legal AI answer presets:",
      citeEvalPresetsAria: "Select a Legal AI citation evaluation preset",
      citeEvalPresetGrounded: "1. Grounded Enterprise Answer (168/2025/ND-CP)",
      citeEvalPresetSuperseded: "2. Superseded Decree Trap (#545 · 01/2021)",
      citeEvalPresetVbhn: "3. Unverified VBHN-Only + Missing Disclaimer",
      citeEvalPresetTthc: "4. Obsolete TTHC Code Trap",
      citeEvalAsOfLabel: "Point-in-Time Effectiveness Date (as_of_date, YYYY-MM-DD)",
      citeEvalEnvLabel: "Target Gateway Environment for Snippets",
      citeEvalEnvProd: "Production (api.dos.ai)",
      citeEvalEnvBeta: "Beta (beta-api.dos.ai)",
      citeEvalAnswerLabel: "Editable LLM / AI Legal Answer to Evaluate",
      citeEvalAnswerPlaceholder:
        "Paste an LLM legal answer containing Vietnamese statute numbers (e.g., 168/2025/ND-CP, 01/2021/ND-CP, 08/VBHN-BTC) or DVCQG TTHC codes (e.g., 1.001193, 1.004602)...",
      citeEvalScoreHeading: "1. Deterministic Faithfulness Score (0–100) & 4 Pillars",
      citeEvalCitationsHeading: "2. Extracted Citation Badges, Superseded Traps & Official TTHC Lookups",
      citeEvalSnippetsHeading: "3. Copyable Verification Snippets (CLI, Langfuse/Phoenix Eval, MCP verify_citation & REST)",
      citeEvalSnippetTabsAria: "Choose citation verification snippet format",
      citeEvalTabCli: "CLI (dos-law-check)",
      citeEvalTabEval: "Langfuse / Phoenix Eval",
      citeEvalTabMcp: "MCP (verify_citation)",
      citeEvalTabRest: "REST v1 (curl)",
      citeEvalErrAsOfTitle: "Invalid as_of_date — evaluation & snippet generation paused (fail-closed)",
      citeEvalErrAsOfDetail: "INVALID_AS_OF: as_of_date must be a valid ISO calendar date (YYYY-MM-DD, e.g. 2026-12-24).",
      citeEvalEmptyTitle: "No LLM answer text to evaluate",
      citeEvalEmptyDetail: "Pick one of the 4 presets above or paste an AI legal answer into the editor to run offline faithfulness scoring.",
      citeEvalSnippetsBlocked: "Enter a non-empty AI answer and a valid YYYY-MM-DD as_of_date to generate POSIX shell-escaped verification commands.",
      citeEvalVerdictPass: "PASS · Grounded & Current",
      citeEvalVerdictWarn: "WARN · Needs Live Verification",
      citeEvalVerdictFail: "FAIL · Citation / Hallucination Risk Detected",
      citeEvalScoreLabel: "Deterministic Faithfulness Score",
      citeEvalPillarGrounding: "1. Grounding (Primary Citation Validity)",
      citeEvalPillarCurrency: "2. Currency / Bitemporal (as_of_date)",
      citeEvalPillarVbhn: "3. Editorial VBHN Separation",
      citeEvalPillarDisclaimer: "4. Non-Legal / Non-Tax Disclaimer",
      citeEvalGroundingNote: (verified, total) =>
        `${verified}/${total} extracted citations matched active offline records (excluding superseded acts, VBHN-only references, and obsolete/unverified codes).`,
      citeEvalGroundingZero: "No Vietnamese statutory document numbers, Canonical ELI URIs, or TTHC codes were detected in the answer.",
      citeEvalCurrencyOk: (asOf) => `All detected citations are current and in force as of ${asOf}.`,
      citeEvalCurrencyIssues: (sup, pending, obs, unverified = 0) =>
        `Detected ${sup} superseded act(s), ${pending} not-yet-effective act(s), ${obs} obsolete TTHC code(s), and ${unverified} unverified citation(s).`,
      citeEvalVbhnOk: "No conflation between editorial VBHN consolidations and primary normative acts.",
      citeEvalVbhnMixed: "VBHN cited alongside a primary act — explicitly note VBHN is editorial reference only, not primary authority.",
      citeEvalVbhnOnlyFail:
        "VBHN-only citation without any underlying primary Law/Decree: violates DOS/Luat VBHN editorial separation.",
      citeEvalDisclaimerPresent: "PASS · Answer includes a clear non-legal / non-tax-advice disclaimer.",
      citeEvalDisclaimerMissing:
        "MISSING · Answer omits a mandatory non-legal / non-tax-advice disclaimer.",
      citeEvalBadgeValid: "Valid",
      citeEvalBadgeHistorical: "Historical Context",
      citeEvalBadgeDrift: "TTHC Drift (#545)",
      citeEvalBadgeSuperseded: "Superseded",
      citeEvalBadgePending: "Not Yet Effective",
      citeEvalBadgeVbhn: "VBHN-Warning",
      citeEvalBadgeUnverified: "Unverified",
      citeEvalBadgeObsoleteTthc: "Obsolete TTHC",
      citeEvalCitationsEmpty: "No Vietnamese legal document numbers, ELI URIs, VBHN identifiers, or DVCQG TTHC codes detected.",
      citeEvalCitationsSummary: (total, issues) =>
        issues === 0
          ? `Extracted ${total} citation(s) — 0 critical issues for as_of_date.`
          : `Extracted ${total} citation(s) — ${issues} item(s) flagged for remediation / live check.`,
      citeEvalRecommendReplace: (replacement, uri, fromDate) =>
        `Supersession fix (#545): Expired as of ${fromDate}. Replace with ${replacement}${uri ? ` (${uri})` : ""} and confirm via verify_citation.`,
      citeEvalRecommendVbhn:
        "VBHN is an editorial consolidation for convenience only — NOT primary normative legislation. Cite the underlying Law/Decree/Circular.",
      citeEvalRecommendUnverified:
        "Not found in the offline demo catalog — fail closed and verify live via POST /v1/law/citations/verify or MCP verify_citation.",
      citeEvalRecommendUnverifiedTthc: (code) =>
        `TTHC code ${code} is not in the offline demo catalog — verify live via GET /v1/law/procedures/${code}, dos-law-check procedures detail '${code}', or MCP get_procedure (code_or_slug).`,
      citeEvalRecommendObsoleteTthc:
        "Retired or unverified DVCQG procedure code. Verify the cited code live or search active procedures via GET /v1/law/procedures (official active DVCQG lookup examples: 1.001193, 1.004602) and the National Public Service Portal:",
      citeEvalRecommendDrift: (basis, fromDate) =>
        `TTHC legal-basis drift alert (#545) since ${fromDate}: DVCQG metadata still references a superseded statutory basis (${basis}). Verify live via GET /v1/law/procedures/2.002043?as_of_date=...`,
      citeEvalOfficialLookupHeading: "Official DVCQG & DOS/Luat TTHC Lookup:",
      citeEvalSnippetNoteProd:
        "Production target (api.dos.ai) · All arguments are POSIX single-quote escaped and reference environment variables ($DOS_API_KEY, zero hardcoded secrets).",
      citeEvalSnippetNoteBeta:
        "Beta target (beta-api.dos.ai) · All arguments are POSIX single-quote escaped and reference environment variables ($DOS_API_KEY, zero hardcoded secrets).",
      citeEvalAnnounceResult: (score, verdict, count) =>
        `Citation faithfulness score updated: ${score}/100 (${verdict}) across ${count} extracted citation(s).`,
      citeEvalAnnounceError: (code) => `Citation evaluator validation failed (${code}).`,
      einvTitle:
        "Interactive Vietnam E-Invoice & 5M VND Cashless Vendor Risk Playground (#einvoice-risk-playground)",
      einvDesc:
        "100% client-side, zero-network Vietnam e-invoice pre-posting risk gate simulator: validates 10-digit & 13-digit branch MST syntax and official Vietnam check digits, checks supplier tax status, enforces the unconditional 5,000,000 VND cashless payment threshold under VAT Law 48/2024/QH15 (effective 2025-07-01), resolves the governing e-invoice decree timeline (123/2020/ND-CP → 70/2025/ND-CP → 254/2026/ND-CP), and generates POSIX shell-escaped REST, MCP, CLI, and MISA / Base.vn ERP JSON payloads.",
      einvDisclaimerTitle: "Legal & Tax Disclaimer:",
      einvDisclaimerBody:
        "Note: This offline e-invoice vendor risk playground is strictly for technical simulation and ERP integration testing — not legal advice, not tax advice, and not professional advice. Always verify live taxpayer status via api.dos.ai (POST /v1/law/risk/invoice-check, MCP check_invoice_vendor_risk) and official General Department of Taxation portals (tracuunnt.gdt.gov.vn, hoadondientu.gdt.gov.vn) before claiming input VAT deductions or posting ERP journal entries.",
      einvPresetsLabel: "4 realistic Vietnam e-invoice pre-posting presets:",
      einvPresetsAria: "Select a Vietnam e-invoice vendor risk preset",
      einvPresetValidB2b: "1. Valid B2B Bank Transfer ≥ 5M VND (ALLOW)",
      einvPresetCash5m: "2. Cash ≥ 5M VND · Law 48/2024 Blocked (HOLD)",
      einvPresetRiskSupplier: "3. Suspended / Risk-Flagged MST (HOLD)",
      einvPresetDecree254: "4. 2026-07-01 Decree 254/2026 Transition (WARN)",
      einvMstLabel: "Supplier Tax Code (10-digit MST, 10-3 branch, or 12-digit CCCD HKD)",
      einvMstPlaceholder: "0101234565, 0101234565-001, or 001090012345",
      einvMstHint: "Validates 10-digit / 10-3 branch MST (with Vietnam check digit) or 12-digit CCCD household business code.",
      einvStatusLabel: "Supplier MST Status (simulated taxpayer lookup)",
      einvStatusActive: "active · Operating normally (code 00)",
      einvStatusSuspended: "suspended · Temporarily suspended / invoice halted",
      einvStatusRiskFlag: "risk_flag · High-risk invoice bulletin / abandoned address",
      einvStatusDissolved: "dissolved · Tax code ceased / dissolved",
      einvAmountLabel: "Invoice Total Amount (VND)",
      einvAmountHint: "Cashless threshold: 5,000,000 VND from 2025-07-01 (20,000,000 VND prior).",
      einvPaymentLabel: "Payment Method",
      einvPaymentBank: "bank_transfer · Non-cash bank transfer (UNC)",
      einvPaymentCash: "cash · Cash payment (subject to 5M VND cap from 2025-07-01)",
      einvDateLabel: "Invoice Issuance Date (invoice_date, YYYY-MM-DD)",
      einvDateHint: "Cutovers: 2025-06-01 (Decree 70), 2025-07-01 (Law 48 · 5M), 2026-07-01 (Decree 254).",
      einvTypeLabel: "E-Invoice Type (invoice_type)",
      einvTypeVat: "vat_einvoice · VAT e-invoice",
      einvTypeSales: "sales_einvoice · Sales e-invoice",
      einvTypePos: "pos_cash_register · POS cash-register e-invoice",
      einvEnvLabel: "Target Gateway Environment for Snippets",
      einvEnvProd: "Production (api.dos.ai)",
      einvEnvBeta: "Beta (beta-api.dos.ai)",
      einvGateHeading: "1. Deterministic Pre-Posting Gate (ALLOW / WARN / HOLD) & Rules",
      einvCitationsHeading: "2. Statutory Citations (Canonical URIs), Governing Decree & Dossier Checklist",
      einvSnippetsHeading: "3. Copyable Integration Snippets (REST, MCP, CLI & MISA / Base.vn JSON)",
      einvSnippetTabsAria: "Choose e-invoice risk integration snippet format",
      einvTabRest: "REST (POST /v1/law/risk/invoice-check)",
      einvTabMcp: "MCP (check_invoice_vendor_risk)",
      einvTabCli: "CLI (dos-law-check)",
      einvTabErp: "MISA / Base.vn JSON",
      einvGateAllowTitle: "ALLOW · Clear for ERP posting (retain non-cash voucher & live MST audit trail)",
      einvGateWarnTitle: "WARN · Additional accounting review required before ERP posting",
      einvGateHoldTitle: "HOLD · BLOCK ERP POSTING (Fail-Closed) — Non-deductible VAT / illegal invoice risk",
      einvGateLabel: "Deterministic E-Invoice Pre-Posting Gate",
      einvMstValidEnterprise: (mst) => `Valid 10-digit enterprise MST (${mst}) · official check digit passed`,
      einvMstValidBranch: (mst, branch) => `Valid 13-char branch MST (${mst}, unit ${branch}) · official check digit passed`,
      einvMstValidHousehold: (mst) => `Valid 12-digit CCCD household business (HKD) tax code (${mst}) per Circular 86/2024/TT-BTC`,
      einvErrTitle: "Invalid invoice / MST input — snippet generation blocked (fail-closed HOLD)",
      einvErrMstSyntax: "INVALID_MST: Supplier MST must be 10 ASCII digits (XXXXXXXXXX), 13-char branch MST (XXXXXXXXXX-XXX, suffix 001–999), or 12-digit CCCD HKD code.",
      einvErrMstCheckDigit: (expected, actual) =>
        `INVALID_MST_CHECK_DIGIT: Vietnam MST check digit mismatch (expected 10th digit ${expected}, got ${actual}) — possible typo or fabricated tax code.`,
      einvErrDate: "INVALID_INVOICE_DATE: invoice_date must be a valid ISO calendar date (YYYY-MM-DD, e.g. 2026-03-15).",
      einvErrPre2022Date: "UNSUPPORTED_PRE_2022_DATE: Offline e-invoice timeline starts on 2022-07-01 (mandatory nationwide Decree 123/2020/ND-CP effective date) — verify earlier dates live via api.dos.ai.",
      einvErrAmount: "INVALID_AMOUNT: Invoice amount must be a valid non-negative integer in VND (supports 5.000.000 or 5,000,000 grouping; no fractional decimals).",
      einvErrStatus: "INVALID_SUPPLIER_STATUS: Unrecognized supplier status (allowed: active, suspended, risk_flag, dissolved).",
      einvErrPayment: "INVALID_PAYMENT_METHOD: Unrecognized payment method (allowed: bank_transfer, cash).",
      einvErrInvoiceType: "INVALID_INVOICE_TYPE: Unrecognized invoice type (allowed: vat_einvoice, sales_einvoice, pos_cash_register).",
      einvSnippetsBlocked: "Provide a valid Vietnam MST (syntax + check digit), ISO invoice_date (YYYY-MM-DD), and non-negative VND amount to generate REST / MCP / CLI / ERP payloads.",
      einvRuleMstTitle: "Supplier MST Syntax, Check-Digit & Tax Status",
      einvRuleMstActive: (mst) => `MST ${mst} passed official Vietnam check-digit validation with simulated active status (00). Always confirm live status on tracuunnt.gdt.gov.vn / api.dos.ai before disbursement.`,
      einvRuleMstSuspended: (mst) => `MST ${mst} is suspended / subject to invoice-usage halt — invoices issued during suspension carry high invalid-invoice risk. Enforce fail-closed HOLD and check notice dates.`,
      einvRuleMstRiskFlag: (mst) => `MST ${mst} carries an adverse high-risk invoice / abandoned-address bulletin — enforce fail-closed HOLD, assemble an explanatory dossier under Decree 125/2020/ND-CP, and verify directly.`,
      einvRuleMstDissolved: (mst) => `MST ${mst} is dissolved / tax code ceased — invoices issued after cessation are ineligible for input VAT credit and deductible CIT expenses.`,
      einvRuleCashlessTitle: (thresholdFmt) => `Cashless Payment Threshold (${thresholdFmt} VND)`,
      einvRuleCashlessBankOk: (amountFmt, thresholdFmt, lawDoc) =>
        `Non-cash bank transfer (${amountFmt} VND vs ${thresholdFmt} VND threshold under ${lawDoc}): satisfies cashless payment rule; retain bank transfer slip (UNC) matching seller MST and invoice.`,
      einvRuleCashlessCashHold: (amountFmt, thresholdFmt, lawDoc) =>
        `HOLD — Cash payment of ${amountFmt} VND meets/exceeds the ${thresholdFmt} VND statutory threshold under ${lawDoc}: NON-DEDUCTIBLE input VAT warning (and CIT deductibility risk). Require non-cash settlement before posting.`,
      einvRuleCashlessCashWarn: (amountFmt, thresholdFmt, lawDoc) =>
        `WARN — Cash payment of ${amountFmt} VND is below the ${thresholdFmt} VND threshold (${lawDoc}), but verify same-day cumulative invoices from the same supplier (same_day_total_vnd): if total ≥ ${thresholdFmt} VND, cashless proof is mandatory.`,
      einvRuleCashlessZero: "Zero-value invoice (0 VND, e.g., informational adjustment or promotional sample) — confirm invoice category before posting.",
      einvRuleDecreeTitle: "Governing E-Invoice Decree by invoice_date",
      einvDecreeTimelineHeading: "Governing E-Invoice Decree Timeline by invoice_date:",
      einvDecreeStatusGoverning: "Governing",
      einvDecreeStatusAmended: "Amended",
      einvDecreeStatusSuperseded: "Superseded",
      einvDecreeStatusUpcoming: "Upcoming",
      einvChecklistHeading: "Pre-Posting Verification & Explanatory Dossier Checklist:",
      einvChecklistGdtLinks: "Official GDT Verification Portals:",
      einvSnippetNoteProd:
        "Production target (api.dos.ai) · Strictly matches OpenAPI v1 & mcp/tools.json (additionalProperties: false), POSIX single-quote escaped, using $DOS_API_KEY.",
      einvSnippetNoteBeta:
        "Beta target (beta-api.dos.ai) · Strictly matches OpenAPI v1 & mcp/tools.json (additionalProperties: false), POSIX single-quote escaped, using $DOS_API_KEY.",
      einvSnippetNoteErp:
        "Copy-ready JSON payload compatible with MISA AMIS / meInvoice adapter (examples/erp-misa-bravo-adapter/) and Base.vn Finance approval webhooks.",
      einvAnnounceResult: (decision, mst, decree) =>
        `E-invoice vendor risk updated for MST ${mst}: gate ${decision}, governing decree ${decree}.`,
      einvAnnounceError: (codes) => `E-invoice risk validation failed (${codes}) — gate HOLD.`,
      tthcDriftTitle:
        "Interactive DVCQG Administrative Procedures (TTHC) & #545 Legal Basis Drift Explorer (#tthc-drift-explorer)",
      tthcDriftDesc:
        "100% client-side, zero-network Vietnam Administrative Procedures (TTHC) legal-basis drift auditor: evaluate any as_of_date to flag expired legal bases (such as the #545 Decree 01/2021/ND-CP → 168/2025/ND-CP transition on 2025-07-01 or Decree 123/2020 & 70/2025 → 254/2026 on 2026-07-01), partially_repealed circulars, amended laws, not_yet_effective instruments, VBHN reference-only warnings, sanitized official dichvucong.gov.vn deep-links, and POSIX shell-escaped REST, MCP, CLI, and Make / n8n Webhook JSON snippets.",
      tthcDriftDisclaimerTitle: "Legal & Tax Disclaimer:",
      tthcDriftDisclaimerBody:
        "Note: This offline TTHC legal-basis drift explorer is strictly for technical simulation and workflow automation testing — not legal advice, not tax advice, and not professional advice. Always verify live dossier checklists, statutory fees, and operative legal bases via api.dos.ai (GET /v1/law/procedures/{code}, MCP get_procedure) and Vietnam's National Public Service Portal (https://dichvucong.gov.vn/) before administrative or tax filing.",
      tthcDriftPresetsLabel: "4 realistic DVCQG TTHC legal-basis drift presets:",
      tthcDriftPresetsAria: "Select a DVCQG TTHC legal-basis drift preset",
      tthcDriftPresetEnterprise: "1. 2.002043 · Enterprise Establishment (#545 HOLD)",
      tthcDriftPresetBirth: "2. 1.001193 · Birth Registration (MOJ ALLOW)",
      tthcDriftPresetTravel: "3. 1.004602 · International Travel License (WARN)",
      tthcDriftPresetCustom: "4. Custom DVCQG Code & Manual Audit (E-Invoice / VBHN)",
      tthcDriftCodeLabel: "DVCQG Procedure Code (N.NNNNNN or N.NNNNNN.H26)",
      tthcDriftCodePlaceholder: "2.002043 or 2.002043.H26",
      tthcDriftCodeHint: "Matches strict DVCQG code pattern ^\\d+\\.\\d{6}(?:\\.[A-Z0-9]{2,12})?$ (e.g., 2.002043, 2.002043.H26, 1.001193, 1.004602).",
      tthcDriftAsOfLabel: "Point-in-Time Evaluation Date (as_of_date, YYYY-MM-DD)",
      tthcDriftAsOfHint: "Quick cutovers: 2025-06-30 vs 2025-07-01 (#545 Decree 168), 2026-06-30 vs 2026-07-01 (Decree 254).",
      tthcDriftLevelLabel: "Implementation Level (level filter for TTHC search)",
      tthcDriftLevelAll: "all · All implementation levels",
      tthcDriftLevelMinistry: "ministry · Ministry level",
      tthcDriftLevelProvince: "province · Provincial / Municipal level",
      tthcDriftLevelWard: "ward · Ward / Commune level",
      tthcDriftEnvLabel: "Target Gateway Environment for Snippets",
      tthcDriftEnvProd: "Production (api.dos.ai)",
      tthcDriftEnvBeta: "Beta (beta-api.dos.ai)",
      tthcDriftBasesLabel:
        "Optional Manual Legal-Basis Citations (newline or comma separated — used by Preset 4 or to override)",
      tthcDriftBasesPlaceholder:
        "01/2021/ND-CP, 59/2020/QH14, 254/2026/ND-CP or vn/nd/2021/01-2021-nd-cp",
      tthcDriftBasesHint:
        "Leave empty on Presets 1–3 to audit the preset DVCQG legal bases; enter document numbers or Canonical URIs to run a custom audit.",
      tthcDriftSummaryHeading:
        "1. Deterministic Gate (ALLOW / WARN / HOLD), Drift Severity Breakdown & DVCQG Deep-Link",
      tthcDriftBasesHeading:
        "2. Legal-Basis Audit Details (Canonical URIs & #545 Supersession Alerts)",
      tthcDriftSnippetsHeading:
        "3. Copyable Integration Snippets (REST, MCP, CLI & Make / n8n Webhook JSON)",
      tthcDriftSnippetTabsAria: "Choose TTHC legal-basis drift integration snippet format",
      tthcDriftTabRest: "REST (GET /v1/law/procedures)",
      tthcDriftTabMcp: "MCP (get_procedure / search_procedures)",
      tthcDriftTabCli: "CLI (dos-law-check procedures)",
      tthcDriftTabWebhook: "Make / n8n Webhook JSON",
      tthcDriftGateLabel: "Deterministic TTHC Legal-Basis Drift Gate",
      tthcDriftGateAllowTitle: "ACTIVE / ALLOW · All cited legal bases are effective on as_of_date",
      tthcDriftGateWarnTitle: "DRIFT / WARN · Amended, partially repealed, not-yet-effective, VBHN, or unverified basis requires review",
      tthcDriftGateHoldTitle: "DRIFT / HOLD · BLOCK AUTOMATION (Fail-Closed) — Expired / Superseded Legal Basis Detected",
      tthcDriftErrTitle: "Invalid DVCQG procedure code or as_of_date — deep-link & snippets blocked (fail-closed HOLD)",
      tthcDriftErrCodeMissing: "MISSING_DVCQG_CODE: Enter a DVCQG procedure code in N.NNNNNN or N.NNNNNN.H26 format (e.g., 2.002043).",
      tthcDriftErrCodeSyntax:
        "INVALID_DVCQG_CODE: DVCQG procedure code must strictly match ^\\d+\\.\\d{6}(?:\\.[A-Z0-9]{2,12})?$ (e.g., 2.002043, 2.002043.H26, 1.001193, 1.004602) with zero control characters or path traversal.",
      tthcDriftErrDate:
        "INVALID_AS_OF_DATE: as_of_date must be a valid ISO calendar date (YYYY-MM-DD, e.g., 2025-07-01).",
      tthcDriftErrLevel:
        "INVALID_LEVEL: Implementation level must be empty (all), ministry, province, or ward.",
      tthcDriftErrTooManyBases: (count, max) =>
        `TOO_MANY_LEGAL_BASES: Manual legal-basis list exceeds safe offline bound (${count} > ${max} items) — fail-closed HOLD enforced so expired citations cannot be silently truncated behind ALLOW. Split the list or audit live via api.dos.ai.`,
      tthcDriftSnippetsBlocked:
        "Provide a valid DVCQG procedure code (^\\d+\\.\\d{6}(?:\\.[A-Z0-9]{2,12})?$), ISO as_of_date (YYYY-MM-DD), and at most 25 distinct legal bases to generate the dichvucong.gov.vn deep-link and REST / MCP / CLI / Webhook snippets.",
      tthcDriftSevExpired: "expired · Expired",
      tthcDriftSevPartiallyRepealed: "partially_repealed · Partial Repeal",
      tthcDriftSevAmended: "amended · Amended",
      tthcDriftSevActive: "active · Active",
      tthcDriftSevNotYetEffective: "not_yet_effective · Not Yet Effective",
      tthcDriftSevUnverified: "unverified · Offline Unverified",
      tthcDriftVbhnTitle: "VBHN Warning (Consolidated Text Is Reference-Only):",
      tthcDriftVbhnBody:
        "This procedure or audit list references a Consolidated Text (VBHN). VBHN documents are reference-only — always verify the operative primary Decree/Law (e.g., Decree 168/2025/ND-CP superseding Decree 01/2021/ND-CP from 2025-07-01) and never cite VBHN alone as operative statutory authority.",
      tthcDriftDeepLinkLabel: "Official Sanitized DVCQG Deep-Link (HTTPS dichvucong.gov.vn only):",
      tthcDriftDeepLinkBtn: "Open TTHC Detail on dichvucong.gov.vn ↗",
      tthcDriftNoLocalBasesNote:
        "No manual legal bases entered — the DVCQG procedure code passed validation and is ready for a live GET /v1/law/procedures/{code} or MCP get_procedure audit.",
      tthcDriftSupersededByLabel: (doc) => `Superseded by: ${doc}`,
      tthcDriftAmendedByLabel: (doc) => `Amended by: ${doc}`,
      tthcDriftSnippetNoteProd:
        "Production target (api.dos.ai) · Strictly matches OpenAPI v1 & mcp/tools.json (additionalProperties: false), POSIX single-quote escaped, using $DOS_API_KEY.",
      tthcDriftSnippetNoteBeta:
        "Beta target (beta-api.dos.ai) · Strictly matches OpenAPI v1 & mcp/tools.json (additionalProperties: false), POSIX single-quote escaped, using $DOS_API_KEY.",
      tthcDriftSnippetNoteWebhook:
        "Structured webhook JSON payload aligned with workflows/make/tthc-procedure-drift-alert.blueprint.json and workflows/n8n/mcp-22tools/tthc-dvcqg-drift-monitor.workflow.json.",
      tthcDriftAnnounceResult: (code, gate, drifted) =>
        `TTHC ${code} drift audit updated: gate ${gate}, ${drifted} drifted legal basis item(s).`,
      tthcDriftAnnounceError: (codes) => `TTHC drift validation failed (${codes}) — gate HOLD.`,
      regImpactTitle:
        "Interactive Regulatory Impact Diff Playground (POST /v1/law/compliance/impact · #regulatory-impact-playground)",
      regImpactDesc:
        "100% client-side, zero-network simulator for POST /v1/law/compliance/impact and MCP assess_regulatory_impact across two exact dates (date_a → date_b, strictly enforcing date_a <= date_b): surfaces #11148 impact_basis (mapped_obligations | unmapped_text_change | no_change), strictly separates operative_amending_acts from non-operative VBHN consolidated references, enforces human_review_required: true and server-bound tenant_org_id isolation, and generates POSIX shell-escaped REST, MCP, CLI, and TypeScript / Python SDK snippets.",
      regImpactDisclaimerTitle: "Legal & Tax Disclaimer:",
      regImpactDisclaimerBody:
        "Note: This offline regulatory impact diff playground is strictly for technical simulation and compliance integration testing — not legal advice, not tax advice, and not professional advice. Every assessment returns human_review_required: true; always verify live obligations via api.dos.ai (POST /v1/law/compliance/impact, MCP assess_regulatory_impact) and consult qualified Vietnamese legal or tax counsel before acting.",
      regImpactPresetsLabel: "4 realistic before-vs-after regulatory impact presets:",
      regImpactPresetsAria: "Select a regulatory impact diff preset",
      regImpactPresetEnterprise: "1. Enterprise Registration 2025-07-01 (#545 · 59/2020→76/2025 & 01/2021→168/2025)",
      regImpactPresetVat: "2. VAT & 5M VND Cashless (13/2008 → 48/2024/QH15)",
      regImpactPresetBhxh: "3. Social Insurance BHXH (58/2014 → 41/2024/QH15)",
      regImpactPresetEinvoice: "4. E-Invoice Cutover 2026-07-01 (123/2020 & 70/2025 → 254/2026)",
      regImpactUriLabel: "Target Canonical URI (doc_uri or node_uri)",
      regImpactUriPlaceholder: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      regImpactUriHint:
        "4 segments → emits doc_uri; clause path (/art-.../cl-...) → emits node_uri (never use #fragments).",
      regImpactDateALabel: "Baseline Date (date_a, YYYY-MM-DD, must be <= date_b)",
      regImpactDateAHint: "Pre-cutover baseline date (e.g., 2025-06-30 or 2026-06-30).",
      regImpactDateBLabel: "Comparison Date (date_b, YYYY-MM-DD, must be >= date_a)",
      regImpactDateBHint: "Post-cutover date; fails closed with aria-invalid when date_a > date_b.",
      regImpactEntityTypeLabel: "Entity Type (entity_profile.entity_type)",
      regImpactEntitySme: "sme · Small & Medium Enterprise",
      regImpactEntityLlc: "llc · Limited Liability Company (TNHH)",
      regImpactEntityJsc: "jsc · Joint Stock Company (CTCP)",
      regImpactEntityHkd: "hkd · Household Business (HKD)",
      regImpactEntityFdi: "fdi · Foreign-Invested Enterprise (FDI)",
      regImpactEntityIndividual: "individual · Individual",
      regImpactEntityOther: "other · Other Organization",
      regImpactTaxMethodLabel: "Tax Method (entity_profile.tax_method)",
      regImpactTaxDeduction: "deduction · VAT Credit / Deduction Method",
      regImpactTaxDirect: "direct · Direct Calculation Method",
      regImpactTaxPresumptive: "presumptive · Presumptive (HKD)",
      regImpactTaxNone: "(omit tax_method)",
      regImpactDomainsLabel: "Obligation Domain Filter (domains — test mapped vs unmapped)",
      regImpactDomEnterprise: "enterprise, business-registration · Enterprise Registration",
      regImpactDomVat: "tax, vat · Value-Added Tax (VAT)",
      regImpactDomBhxh: "labor, social-insurance · Labor & Social Insurance (BHXH)",
      regImpactDomEinvoice: "tax, e-invoices · E-Invoices",
      regImpactDomUnmapped: "customs · Unmapped Domain (unmapped_text_change demo)",
      regImpactDomAll: "all · All Domains (omit domains field)",
      regImpactEnvLabel: "Target Gateway Environment for Snippets",
      regImpactEnvProd: "Production (api.dos.ai)",
      regImpactEnvBeta: "Beta (beta-api.dos.ai)",
      regImpactQuickActionsAria: "Quick-test #11148 states and date validation",
      regImpactTestNoChangeBtn: "Test no_change (same regime)",
      regImpactTestUnmappedBtn: "Test unmapped_text_change (#11148)",
      regImpactTestInvertedBtn: "Test date_a > date_b error",
      regImpactResetBtn: "Reset preset",
      regImpactSummaryHeading:
        "1. Impact Basis (#11148), Severity, Operative Amending Acts & VBHN Separation",
      regImpactDeltasHeading:
        "2. Compliance Obligation Deltas (Added / Modified / Removed), Action Items & Transition Notes",
      regImpactSnippetsHeading:
        "3. Copyable Integration Snippets (REST, MCP, CLI & TypeScript / Python SDK)",
      regImpactSnippetTabsAria: "Choose regulatory impact integration snippet format",
      regImpactTabRest: "REST (POST /v1/law/compliance/impact)",
      regImpactTabMcp: "MCP (assess_regulatory_impact)",
      regImpactTabCli: "CLI (dos-law-check)",
      regImpactTabSdk: "SDK (TypeScript & Python)",
      regImpactErrTitle:
        "Invalid input parameters (fail-closed) — impact evaluation & snippets blocked",
      regImpactErrUri:
        "INVALID_TARGET_URI: Target must be a valid Canonical ELI/AKN URI vn/{doc_type}/{year}/{slug}[/art-...][/cl-...] (e.g., vn/nd/2020/123-nd-cp/art-10/cl-2) with zero #fragments.",
      regImpactErrDateA:
        "INVALID_DATE_A: Baseline date_a must be a valid ISO calendar date YYYY-MM-DD (e.g., 2025-06-30).",
      regImpactErrDateB:
        "INVALID_DATE_B: Comparison date_b must be a valid ISO calendar date YYYY-MM-DD (e.g., 2025-07-01).",
      regImpactErrDateInverted: (a, b) =>
        `DATE_RANGE_INVERTED: Strictly requires date_a <= date_b (received ${a} > ${b}). Blocked fail-closed.`,
      regImpactErrEntityType:
        "INVALID_ENTITY_TYPE: entity_type must be one of sme, hkd, llc, jsc, fdi, individual, or other.",
      regImpactErrTaxMethod:
        "INVALID_TAX_METHOD: tax_method must be deduction, direct, presumptive, or empty.",
      regImpactBlockedNote:
        "Fix the invalid field(s) above (valid Canonical URI and date_a <= date_b) to compute obligation deltas and generate REST / MCP / CLI / SDK snippets.",
      regImpactBasisMappedTitle:
        "mapped_obligations · Human-approved compliance obligation deltas matched",
      regImpactBasisUnmappedTitle:
        "unmapped_text_change · Statutory text changed with zero mapped compliance rules (#11148)",
      regImpactBasisNoChangeTitle:
        "no_change · Neither statutory text nor mapped obligations changed in window",
      regImpactUnmappedTitle: "#11148 Fail-Closed Escalation (unmapped_text_change):",
      regImpactUnmappedBody:
        "Statutory text changed between date_a and date_b, but zero human_approved compliance obligation rules match the active filter. NEVER fabricate an unsupported 'low' or 'no operational impact' label — escalate for qualified human legal/compliance review (human_review_required: true).",
      regImpactMetricAdded: "added_obligations · Added",
      regImpactMetricModified: "modified_obligations · Modified",
      regImpactMetricRemoved: "removed_obligations · Removed",
      regImpactMetricHunks: "diff_hunks · +Add / ~Rep / -Del",
      regImpactProvenanceLabel: "Immutable Provenance & Server-Bound Tenant Guard",
      regImpactTenantGuardNote:
        "tenant_org_id is strictly server-bound from DOS_API_KEY / OAuth 2.1 — NEVER emitted in client payloads.",
      regImpactOperativeHeading: "Operative Amending / Superseding Acts (operative_amending_acts — zero VBHN)",
      regImpactNoOperativeNote:
        "No operative amending or superseding acts took effect within (date_a, date_b].",
      regImpactVbhnHeading: "Consolidated Reference Text (VBHN — Non-Operative Reference Only)",
      regImpactVbhnNote:
        "VBHN is an administrative consolidation reference only (isConsolidatedLegalDocRef = true) with zero independent legal force to amend or repeal statutes. Always keep strictly separate from operative_amending_acts.",
      regImpactVbhnTargetWarn:
        "Warning: The target_uri is a Consolidated Text (vn/vbhn/...). NEVER cite VBHN as an operative amending act — compare against the operative primary Law or Decree URI.",
      regImpactSectionAdded: "Added Compliance Obligations (added_obligations)",
      regImpactSectionModified: "Modified Compliance Obligations (modified_obligations)",
      regImpactSectionRemoved: "Removed / Superseded Obligations (removed_obligations)",
      regImpactBeforeLabel: "Before (date_a)",
      regImpactAfterLabel: "After (date_b)",
      regImpactChangedFieldsLabel: (fields) => `Changed fields: ${fields}`,
      regImpactActionItemsHeading: "Recommended Action Items (action_items)",
      regImpactTransitionNotesHeading: "Transition Notes & Warnings (transition_notes & warnings)",
      regImpactNoDeltasNote:
        "No human-approved compliance obligations were added, modified, or removed in this comparison window.",
      regImpactSnippetNoteProd:
        "Production target (api.dos.ai) · Strictly matches OpenAPI v1 & mcp/tools.json (additionalProperties: false), zero tenant_org_id, POSIX single-quote escaped using $DOS_API_KEY.",
      regImpactSnippetNoteBeta:
        "Beta target (beta-api.dos.ai) · Strictly matches OpenAPI v1 & mcp/tools.json (additionalProperties: false), zero tenant_org_id, POSIX single-quote escaped using $DOS_API_KEY.",
      regImpactSnippetNoteSdk:
        "TypeScript (@dos.ai/law) & Python (dos-law) SDK starters enforcing #11148 impact_basis checks and isConsolidatedLegalDocRef / is_consolidated_legal_doc_ref VBHN separation.",
      regImpactAnnounceResult: (basis, level, count) =>
        `Regulatory impact updated: impact_basis=${basis}, impact_level=${level}, ${count} obligation delta(s), human_review_required=true.`,
      regImpactAnnounceError: (codes) =>
        `Regulatory impact validation failed (${codes}) — blocked fail-closed.`,
    },
  };

  const state = {
    lang: document.documentElement.lang === "en" ? "en" : "vi",
    activeLocalClient: DATA.localConfigs?.[0]?.client ?? "claude-desktop",
    activeQuickstartTab: "curl",
    mcpQuery: "",
    mcpTier: "all",
    mcpExpanded: new Set(["search_laws"]),
    mcpSnippetTabs: {},
    restQuery: "",
    restTier: "all",
    restMethod: "ALL",
    restExpanded: new Set(["searchLaws"]),
    restSnippetTabs: {},
    uriSnippetTabs: { inspector: "curl" },
    snippetMode: "rest",
    snippetTargetId: "searchLaws",
    snippetEnv: "prod",
    snippetLang: "curl",
    sandboxMode: "rest",
    sandboxTargetId: "searchLaws",
    sandboxEnv: "prod",
    sandboxJsonTab: "request",
    sandboxCmdTab: "curl",
    sandboxValuesByTarget: {},
    walkthroughScenarioId: "legal-search-ts",
    walkthroughStepIndex: 0,
    walkthroughRuns: {},
    usagePreset: "solo_research",
    usageSeatsRaw: "1",
    usageEnv: "prod",
    usageClient: "curl",
    usageTierFilter: "all",
    usageEnabledByTool: {},
    usageCallsByToolRaw: {},
    whsimPreset: "law.amended",
    whsimMode: "valid",
    whsimSnippetTab: "curl",
    hsCalcPreset: "09012110",
    hsCalcEnv: "prod",
    hsCalcTableFilter: "import",
    hsCalcSnippetTab: "curl",
    hsCalcRateOverride: false,
    hsCalcImportRateOverride: false,
    citeEvalPreset: "grounded",
    citeEvalEnv: "prod",
    citeEvalSnippetTab: "cli",
    citeEvalDirty: false,
    einvPreset: "valid_b2b",
    einvEnv: "prod",
    einvSnippetTab: "rest",
    einvDirty: false,
    tthcDriftPreset: "enterprise_2002043",
    tthcDriftEnv: "prod",
    tthcDriftSnippetTab: "rest",
    tthcDriftDirty: false,
    regImpactPreset: "enterprise_545",
    regImpactEnv: "prod",
    regImpactSnippetTab: "rest",
    regImpactDirty: false,
  };

  function t(key, ...args) {
    const dict = I18N[state.lang] || I18N.vi;
    const entry = dict[key];
    return typeof entry === "function" ? entry(...args) : entry ?? key;
  }

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "className") {
        node.className = value;
      } else if (key === "dataset") {
        for (const [dk, dv] of Object.entries(value)) {
          node.dataset[dk] = String(dv);
        }
      } else if (key.startsWith("on") && typeof value === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (value === true) {
        node.setAttribute(key, "");
      } else {
        node.setAttribute(key, String(value));
      }
    }
    for (const child of children) {
      if (child === undefined || child === null || child === false) continue;
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item !== undefined && item !== null && item !== false) {
            node.append(typeof item === "string" ? document.createTextNode(item) : item);
          }
        }
      } else {
        node.append(typeof child === "string" ? document.createTextNode(child) : child);
      }
    }
    return node;
  }

  // --- Copy Button Logic (Invoker Commands + Fallback + file:// Legacy Clipboard Fallback) ---
  const copyTimers = new WeakMap();
  let lastCopyAnnouncement = "";

  function legacyCopy(text) {
    const prevFocus = document.activeElement;
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
    document.body.append(ta);
    ta.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      ta.remove();
      if (prevFocus && typeof prevFocus.focus === "function") {
        prevFocus.focus({ preventScroll: true });
      }
    }
  }

  function reportCopy(button, ok) {
    const tip = button.nextElementSibling;
    clearTimeout(copyTimers.get(button));
    button.removeAttribute("data-copied");
    button.removeAttribute("data-failed");
    let message = ok ? t("copiedMsg") : t("copyFailMsg");
    if (message === lastCopyAnnouncement) {
      message += "\u00A0";
    }
    lastCopyAnnouncement = message;
    if (tip) tip.textContent = "";
    void button.offsetWidth;
    button.setAttribute(ok ? "data-copied" : "data-failed", "");
    requestAnimationFrame(() => {
      if (tip) tip.textContent = message;
    });
    copyTimers.set(
      button,
      setTimeout(() => {
        button.removeAttribute("data-copied");
        button.removeAttribute("data-failed");
        if (tip) tip.textContent = "";
      }, 2000)
    );
  }

  async function executeCopy(button, target) {
    if (!target) return;
    const text = target.matches("input, textarea")
      ? target.value
      : (target.innerText || target.textContent || "").trim();
    if (!text) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
      } else if (!legacyCopy(text)) {
        throw new Error("Clipboard unavailable");
      }
      reportCopy(button, true);
    } catch {
      if (legacyCopy(text)) {
        reportCopy(button, true);
      } else {
        reportCopy(button, false);
      }
    }
  }

  document.addEventListener(
    "command",
    (event) => {
      if (typeof event.command === "string" && event.command.startsWith("--copy")) {
        executeCopy(event.source, event.target);
      }
    },
    true
  );

  if (!("CommandEvent" in window)) {
    document.addEventListener("click", (event) => {
      if (event.defaultPrevented) return;
      const button = event.target.closest('button[command^="--copy"]');
      if (!button) return;
      const targetId = button.getAttribute("commandfor");
      if (!targetId) return;
      const target = document.getElementById(targetId);
      if (target) executeCopy(button, target);
    });
  }

  function makeCopyableCode(id, codeText, ariaLabel, btnText) {
    return el(
      "div",
      { className: "copyable" },
      el(
        "span",
        { className: "copy-wrap" },
        el(
          "button",
          {
            type: "button",
            className: "copy-button",
            command: "--copy",
            commandfor: id,
            "aria-label": ariaLabel,
          },
          btnText || t("copyBtn")
        ),
        el("span", { className: "copy-tip", role: "status" })
      ),
      el("pre", { tabindex: "0" }, el("code", { id }, codeText))
    );
  }

  // --- Accessible Tablist Keyboard Helper ---
  function wireTablistKeyboard(tablistEl, onSelect) {
    tablistEl.addEventListener("keydown", (event) => {
      const tabs = [...tablistEl.querySelectorAll('[role="tab"]')];
      const currentIdx = tabs.indexOf(document.activeElement);
      if (currentIdx === -1) return;
      let nextIdx = currentIdx;
      if (event.key === "ArrowRight") nextIdx = (currentIdx + 1) % tabs.length;
      else if (event.key === "ArrowLeft") nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") nextIdx = 0;
      else if (event.key === "End") nextIdx = tabs.length - 1;
      else return;
      event.preventDefault();
      const targetTab = tabs[nextIdx];
      targetTab.focus();
      onSelect(
        targetTab.dataset.snippetLang ||
          targetTab.dataset.sandboxJsonTab ||
          targetTab.dataset.sandboxCmdTab ||
          targetTab.dataset.tabKey
      );
    });
  }

  // --- Color Scheme Toggle ---
  const themeMeta = document.querySelector('meta[name="color-scheme"]');
  const themeToggleBtn = document.getElementById("theme-toggle");
  const themeIconEl = document.getElementById("theme-icon");
  const themeLabelEl = document.getElementById("theme-label");
  const darkMedia = window.matchMedia("(prefers-color-scheme: dark)");

  function getStoredTheme() {
    try {
      const val = localStorage.getItem("dos-luat-theme");
      return val === "light" || val === "dark" ? val : null;
    } catch {
      return null;
    }
  }

  function getResolvedScheme() {
    return getStoredTheme() || (darkMedia.matches ? "dark" : "light");
  }

  function syncThemeUI() {
    const stored = getStoredTheme();
    if (themeMeta) {
      themeMeta.setAttribute("content", stored || "light dark");
    }
    const resolved = getResolvedScheme();
    const nextTarget = resolved === "dark" ? "light" : "dark";
    if (themeIconEl) {
      themeIconEl.textContent = resolved === "dark" ? "☀" : "☾";
    }
    if (themeLabelEl) {
      themeLabelEl.textContent =
        nextTarget === "light" ? t("themeLightAction") : t("themeDarkAction");
    }
    if (themeToggleBtn) {
      themeToggleBtn.setAttribute("aria-label", t("themeToggleAria"));
    }
  }

  if (themeToggleBtn) {
    themeToggleBtn.addEventListener("click", () => {
      const currentRendered = getResolvedScheme();
      const targetScheme = currentRendered === "dark" ? "light" : "dark";
      const systemScheme = darkMedia.matches ? "dark" : "light";
      try {
        if (targetScheme === systemScheme) {
          localStorage.removeItem("dos-luat-theme");
        } else {
          localStorage.setItem("dos-luat-theme", targetScheme);
        }
      } catch {}
      syncThemeUI();
    });
  }

  darkMedia.addEventListener("change", syncThemeUI);
  window.addEventListener("storage", (event) => {
    if (event.key === "dos-luat-theme") syncThemeUI();
    if (event.key === "dos-luat-lang" && (event.newValue === "vi" || event.newValue === "en")) {
      setLanguage(event.newValue, false);
    }
  });

  // --- Render Local Configs (Track B) ---
  function renderLocalConfigs() {
    const mount = document.getElementById("local-configs-mount");
    if (!mount) return;
    mount.replaceChildren();

    const configs = DATA.localConfigs || [];
    if (configs.length === 0) return;

    if (!configs.some((c) => c.client === state.activeLocalClient)) {
      state.activeLocalClient = configs[0].client;
    }

    const tablist = el("div", {
      className: "tabs-bar",
      role: "tablist",
      "aria-label": t("localConfigTabAria"),
    });

    for (const cfg of configs) {
      const selected = cfg.client === state.activeLocalClient;
      const tabBtn = el(
        "button",
        {
          type: "button",
          className: "tab-btn",
          role: "tab",
          id: `cfg-tab-${cfg.client}`,
          "aria-selected": String(selected),
          tabindex: selected ? "0" : "-1",
          dataset: { tabKey: cfg.client },
          onClick: () => {
            state.activeLocalClient = cfg.client;
            renderLocalConfigs();
          },
        },
        cfg.label
      );
      tablist.append(tabBtn);
    }

    wireTablistKeyboard(tablist, (key) => {
      state.activeLocalClient = key;
      renderLocalConfigs();
      document.getElementById(`cfg-tab-${key}`)?.focus();
    });

    mount.append(tablist);

    for (const cfg of configs) {
      const selected = cfg.client === state.activeLocalClient;
      const note = state.lang === "vi" ? cfg.authNoteVi : cfg.authNoteEn;
      const panel = el(
        "div",
        {
          role: "tabpanel",
          "aria-labelledby": `cfg-tab-${cfg.client}`,
          tabindex: selected ? "0" : undefined,
          hidden: !selected,
        },
        el(
          "div",
          { className: "panel-body" },
          el(
            "p",
            { className: "catalog-desc" },
            el("strong", {}, `${t("targetFileLabel")} `),
            el("code", {}, cfg.targetPath),
            note ? ` — ${note}` : ""
          ),
          makeCopyableCode(
            `cfg-code-${cfg.client}`,
            cfg.content,
            `${t("copyBtn")} ${cfg.fileName}`
          ),
          el("p", { className: "catalog-desc" }, t("cliInitLabel")),
          makeCopyableCode(
            `cfg-cli-${cfg.client}`,
            cfg.cliInitCommand,
            `${t("copyBtn")} dos-law-check init ${cfg.client}`
          )
        )
      );
      mount.append(panel);
    }
  }

  // --- Render Custom GPT Actions (Track C) ---
  function renderCustomGpt() {
    const mount = document.getElementById("custom-gpt-mount");
    if (!mount || !DATA.customGpt) return;
    mount.replaceChildren();

    const opsBadges = (DATA.customGpt.operations || []).map((op) =>
      el("span", { className: "badge" }, `${op.method} ${op.path} (${op.operationId})`)
    );

    mount.append(
      el("h4", { className: "gpt-subheading" }, t("customGptOpsTitle")),
      el("div", { className: "hero-kicker" }, opsBadges),
      el("h4", { className: "gpt-subheading" }, t("customGptPromptTitle")),
      makeCopyableCode(
        "custom-gpt-instructions",
        DATA.customGpt.instructionsText,
        t("copyInstructionsBtn"),
        t("copyInstructionsBtn")
      )
    );
  }

  // --- Render Parameter Table Helper ---
  function renderParamsTable(params, captionText) {
    if (!params || params.length === 0) {
      return el("p", { className: "catalog-desc" }, t("noParams"));
    }
    const rows = params.map((p) => {
      const descParts = [p.description, p.constraints].filter(Boolean).join(" · ");
      return el(
        "tr",
        {},
        el("td", {}, el("code", {}, p.in ? `${p.name} (${p.in})` : p.name)),
        el("td", {}, el("code", {}, p.type)),
        el(
          "td",
          { className: p.required ? "req-flag" : "opt-flag" },
          p.required ? t("reqYes") : t("reqNo")
        ),
        el("td", {}, descParts || "—")
      );
    });

    return el(
      "div",
      { className: "table-wrap" },
      el(
        "table",
        {},
        el("caption", {}, captionText),
        el(
          "thead",
          {},
          el(
            "tr",
            {},
            el("th", { scope: "col" }, t("colParam")),
            el("th", { scope: "col" }, t("colType")),
            el("th", { scope: "col" }, t("colRequired")),
            el("th", { scope: "col" }, t("colDesc"))
          )
        ),
        el("tbody", {}, rows)
      )
    );
  }

  // --- Render Multi-Language Snippet Switcher for Tools & Routes ---
  function renderSnippetSwitcher(prefix, id, snippets, tabStateMap, rerenderFn) {
    const tabsMeta = [
      { key: "curl", label: "curl" },
      { key: "typescript", label: "TypeScript" },
      { key: "python", label: "Python" },
      ...(snippets?.go ? [{ key: "go", label: "Go" }] : []),
      ...(snippets?.mcpJsonRpc ? [{ key: "mcpJsonRpc", label: "MCP JSON-RPC" }] : []),
      { key: "cli", label: "dos-law-check" },
    ];
    const activeTab = tabsMeta.some((tm) => tm.key === tabStateMap[id]) ? tabStateMap[id] : "curl";
    const tablist = el("div", {
      className: "tabs-bar",
      role: "tablist",
      "aria-label": t("snippetTabAria"),
    });

    for (const tm of tabsMeta) {
      const selected = tm.key === activeTab;
      tablist.append(
        el(
          "button",
          {
            type: "button",
            className: "tab-btn",
            role: "tab",
            id: `${prefix}-snip-tab-${id}-${tm.key}`,
            "aria-selected": String(selected),
            tabindex: selected ? "0" : "-1",
            dataset: { tabKey: tm.key },
            onClick: () => {
              tabStateMap[id] = tm.key;
              rerenderFn();
            },
          },
          tm.label
        )
      );
    }

    wireTablistKeyboard(tablist, (key) => {
      tabStateMap[id] = key;
      rerenderFn();
      document.getElementById(`${prefix}-snip-tab-${id}-${key}`)?.focus();
    });

    const container = el("div", {}, el("h4", {}, t("snippetsHeading")), tablist);

    for (const tm of tabsMeta) {
      const selected = tm.key === activeTab;
      container.append(
        el(
          "div",
          {
            role: "tabpanel",
            "aria-labelledby": `${prefix}-snip-tab-${id}-${tm.key}`,
            tabindex: selected ? "0" : undefined,
            hidden: !selected,
          },
          el(
            "div",
            { className: "panel-body" },
            makeCopyableCode(
              `${prefix}-snip-code-${id}-${tm.key}`,
              snippets[tm.key] || "",
              `${t("copyBtn")} ${id} ${tm.label}`
            )
          )
        )
      );
    }
    return container;
  }

  // --- Render MCP Tools ---
  function renderMcpTools() {
    const listEl = document.getElementById("mcp-tools-list");
    const statusEl = document.getElementById("mcp-status");
    if (!listEl || !statusEl) return;

    const allTools = DATA.tools || [];
    const q = state.mcpQuery.trim().toLowerCase();

    const filtered = allTools.filter((tool) => {
      if (state.mcpTier !== "all" && tool.tier !== state.mcpTier) return false;
      if (!q) return true;
      const haystack = [
        tool.name,
        tool.viTitle,
        tool.enTitle,
        tool.viDescription,
        tool.enDescription,
        ...(tool.parameters || []).map((p) => `${p.name} ${p.description}`),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });

    statusEl.textContent = t("showingMcp", filtered.length, allTools.length);
    listEl.replaceChildren();

    if (filtered.length === 0) {
      listEl.append(el("div", { className: "empty-state" }, t("noMatches")));
      return;
    }

    for (const tool of filtered) {
      const isExpanded = state.mcpExpanded.has(tool.name);
      const title = state.lang === "vi" ? tool.viTitle : tool.enTitle;
      const desc = state.lang === "vi" ? tool.viDescription : tool.enDescription;
      const tierBadge =
        tool.tier === "free"
          ? el("span", { className: "badge badge-free" }, t("badgeFree"))
          : el("span", { className: "badge badge-paid" }, t("badgePaid"));

      const card = el(
        "article",
        { className: "catalog-card" },
        el(
          "div",
          { className: "catalog-card-top" },
          el(
            "div",
            {},
            el(
              "div",
              { className: "catalog-title-row" },
              el("span", { className: "catalog-index" }, `#${tool.index}`),
              el("h3", {}, el("code", { className: "catalog-code-title" }, tool.name)),
              tierBadge,
              tool.mutating
                ? el("span", { className: "badge badge-accent" }, "Webhook / Write")
                : null
            ),
            el("p", { className: "catalog-subtitle" }, title),
            el("p", { className: "catalog-desc" }, desc)
          ),
          el(
            "button",
            {
              type: "button",
              className: "expand-btn",
              "aria-expanded": String(isExpanded),
              onClick: () => {
                if (state.mcpExpanded.has(tool.name)) state.mcpExpanded.delete(tool.name);
                else state.mcpExpanded.add(tool.name);
                renderMcpTools();
              },
            },
            isExpanded ? t("hideDetails") : t("showDetails")
          )
        )
      );

      if (isExpanded) {
        const details = el(
          "div",
          { className: "catalog-details" },
          tool.name === "subscribe_changes"
            ? el("div", { className: "callout callout-warn" }, t("subscribeSecurityNote"))
            : null,
          renderParamsTable(tool.parameters, `${t("paramsHeading")} — ${tool.name}`),
          tool.outputFields?.length
            ? el(
                "p",
                { className: "catalog-desc" },
                el("strong", {}, `${t("outputHeading")}: `),
                tool.outputFields.map((f, idx) => [
                  idx > 0 ? ", " : "",
                  el("code", {}, f),
                ])
              )
            : null,
          renderSnippetSwitcher("mcp", tool.name, tool.snippets, state.mcpSnippetTabs, renderMcpTools)
        );
        card.append(details);
      }

      listEl.append(card);
    }
  }

  // --- Render REST API v1 Explorer ---
  function renderRestRoutes() {
    const listEl = document.getElementById("rest-routes-list");
    const statusEl = document.getElementById("rest-status");
    if (!listEl || !statusEl) return;

    const allRoutes = DATA.restRoutes || [];
    const q = state.restQuery.trim().toLowerCase();

    const filtered = allRoutes.filter((route) => {
      if (state.restTier !== "all" && route.tier !== state.restTier) return false;
      if (state.restMethod !== "ALL" && route.method !== state.restMethod) return false;
      if (!q) return true;
      const haystack = [
        route.method,
        route.fullPath,
        route.id,
        route.viSummary,
        route.enSummary,
        route.enDescription,
        ...(route.parameters || []).map((p) => p.name),
        ...(route.bodyFields || []).map((f) => f.name),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });

    statusEl.textContent = t("showingRest", filtered.length, allRoutes.length);
    listEl.replaceChildren();

    if (filtered.length === 0) {
      listEl.append(el("div", { className: "empty-state" }, t("noMatches")));
      return;
    }

    for (const route of filtered) {
      const isExpanded = state.restExpanded.has(route.id);
      const summary = state.lang === "vi" ? route.viSummary : route.enSummary;
      const methodClass = `badge badge-method badge-method-${route.method.toLowerCase()}`;
      const tierBadge =
        route.tier === "free"
          ? el("span", { className: "badge badge-free" }, t("badgeFree"))
          : el("span", { className: "badge badge-paid" }, t("badgePaid"));

      const combinedParams = [
        ...(route.parameters || []),
        ...(route.bodyFields || []).map((f) => ({ ...f, in: "json" })),
      ];

      const card = el(
        "article",
        { className: "catalog-card" },
        el(
          "div",
          { className: "catalog-card-top" },
          el(
            "div",
            {},
            el(
              "div",
              { className: "catalog-title-row" },
              el("span", { className: methodClass }, route.method),
              el("h3", {}, el("code", { className: "catalog-code-title" }, route.fullPath)),
              el("span", { className: "badge" }, route.id),
              tierBadge,
              route.writeRoleRequired
                ? el("span", { className: "badge badge-accent" }, t("badgeWriteRole"))
                : null
            ),
            el("p", { className: "catalog-subtitle" }, summary),
            route.enDescription && state.lang === "en" && route.enDescription !== route.enSummary
              ? el("p", { className: "catalog-desc" }, route.enDescription)
              : null
          ),
          el(
            "button",
            {
              type: "button",
              className: "expand-btn",
              "aria-expanded": String(isExpanded),
              onClick: () => {
                if (state.restExpanded.has(route.id)) state.restExpanded.delete(route.id);
                else state.restExpanded.add(route.id);
                renderRestRoutes();
              },
            },
            isExpanded ? t("hideDetails") : t("showDetails")
          )
        )
      );

      if (isExpanded) {
        card.append(
          el(
            "div",
            { className: "catalog-details" },
            renderParamsTable(
              combinedParams,
              `${t("paramsHeading")} — ${route.method} ${route.fullPath}`
            ),
            route.responses?.length
              ? el(
                  "p",
                  { className: "catalog-desc" },
                  el("strong", {}, `${t("responsesHeading")}: `),
                  route.responses.map((r, i) => [
                    i > 0 ? " · " : "",
                    el("code", {}, r.code),
                    ` ${r.description}`,
                  ])
                )
              : null,
            renderSnippetSwitcher(
              "rest",
              route.id,
              route.snippets,
              state.restSnippetTabs,
              renderRestRoutes
            )
          )
        );
      }

      listEl.append(card);
    }
  }

  // --- Render Quickstart Tabs & Error Codes ---
  function renderQuickstart() {
    const mount = document.getElementById("quickstart-mount");
    if (!mount) return;
    mount.replaceChildren();

    const tabs = [
      {
        key: "curl",
        label: "curl (REST + MCP)",
        code: [
          'export DOS_API_KEY="dos_sk_..."',
          "",
          "# 1. REST v1 Search",
          'curl -sS -X POST "https://api.dos.ai/v1/law/search" \\',
          '  -H "Authorization: Bearer ${DOS_API_KEY}" \\',
          '  -H "Content-Type: application/json" \\',
          '  -d \'{"query":"hóa đơn điện tử khởi tạo từ máy tính tiền","as_of_date":"2026-01-01","limit":5}\'',
          "",
          "# 2. Streamable HTTP MCP (2025-03-26)",
          'curl -sS -X POST "https://api.dos.ai/mcp/law" \\',
          '  -H "Authorization: Bearer ${DOS_API_KEY}" \\',
          '  -H "Content-Type: application/json" \\',
          '  -H "Accept: application/json, text/event-stream" \\',
          '  -H "MCP-Protocol-Version: 2025-03-26" \\',
          '  -d \'{"jsonrpc":"2.0","id":1,"method":"tools/list"}\'',
        ].join("\n"),
      },
      {
        key: "ts",
        label: `TypeScript (${DATA.meta?.tsSdk?.name ?? "@dos.ai/law"})`,
        code: [
          "npm install @dos.ai/law",
          "",
          'import { DosLawClient, DosLawMcpClient } from "@dos.ai/law";',
          "",
          "const rest = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });",
          "const pack = await rest.searchLaws({",
          '  query: "thời điểm lập hóa đơn điện tử",',
          '  as_of_date: "2026-01-01",',
          "});",
          "console.log(pack.confidence, pack.evidence[0]?.node_uri);",
          "",
          "const mcp = new DosLawMcpClient({ apiKey: process.env.DOS_API_KEY! });",
          "const { tools } = await mcp.listTools();",
        ].join("\n"),
      },
      {
        key: "py",
        label: `Python (${DATA.meta?.pySdk?.name ?? "dos-law"})`,
        code: [
          "pip install dos-law",
          "",
          "import os",
          "from dos_law import DosLawClient, DosLawMcpClient",
          "",
          'client = DosLawClient(api_key=os.environ["DOS_API_KEY"])',
          "pack = client.search_laws(",
          '    query="thời điểm lập hóa đơn điện tử",',
          '    as_of_date="2026-01-01",',
          ")",
          'print(pack["confidence"], pack["evidence"][0]["node_uri"])',
          "",
          'mcp = DosLawMcpClient(api_key=os.environ["DOS_API_KEY"])',
          "tools = mcp.list_tools()",
        ].join("\n"),
      },
      {
        key: "go",
        label: "Go (sdks/go)",
        code: [
          "go get github.com/DOS/Luat/sdks/go",
          "",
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
          "\tif err != nil { log.Fatal(err) }",
          "\tpack, err := client.SearchLaws(ctx, &doslaw.SearchLawsRequest{",
          '\t\tQuery:    "thời điểm lập hóa đơn điện tử",',
          '\t\tAsOfDate: "2026-01-01",',
          "\t})",
          "\tif err != nil { log.Fatal(err) }",
          "\tfmt.Println(pack.Confidence, len(pack.Evidence))",
          "}",
        ].join("\n"),
      },
      {
        key: "cli",
        label: "CLI (dos-law-check)",
        code: [
          "# Kiểm tra REST v1 & OpenAPI / Verify REST v1 & OpenAPI",
          'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check',
          "",
          `# Kiểm tra bắt tay MCP ${MCP_VER} & ${COUNTS.mcpToolsTotal} công cụ / Verify MCP handshake`,
          'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-check',
          "",
          "# Tìm kiếm pháp luật nhanh / Search Vietnamese laws via CLI",
          'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check search "hóa đơn điện tử" --as-of 2026-01-01 --limit 5',
          "",
          "# Tra cứu biểu mẫu pháp lý chính thức (v0.21.0+) / Search official legal templates (v0.21.0+)",
          'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check templates --query "đăng ký doanh nghiệp" --status valid',
          "",
          "# Tra cứu Án lệ TANDTC (v0.21.0+) / Search Supreme People's Court precedents (v0.21.0+)",
          'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check precedents --domain dan-su --status active',
          "",
          "# Sinh hoặc gộp cấu hình cục bộ / Init or merge local config",
          "npx --package @dos.ai/law dos-law-check init cursor --write .cursor/mcp.json",
          "",
          "# Kiểm tra cú pháp Canonical URI / Validate Canonical URI",
          'npx --package @dos.ai/law dos-law-check uri-check "vn/nd/2020/123-nd-cp/art-10/cl-2"',
        ].join("\n"),
      },
      {
        key: "webhook",
        label: "HMAC-SHA256 Webhooks",
        code: [
          'import { assertValidWebhookSignature } from "@dos.ai/law";',
          "",
          "// Verify X-DOS-Legal-Timestamp (±5m window), X-DOS-Legal-Delivery-Id, X-DOS-Legal-Signature",
          "const verified = assertValidWebhookSignature({",
          "  secret: process.env.DOS_LEGAL_WEBHOOK_SECRET!,",
          "  rawBody, // exact raw request body string or Buffer",
          "  headers: req.headers,",
          "});",
          "console.log(verified.deliveryId, verified.timestamp);",
        ].join("\n"),
      },
    ];

    const tablist = el("div", {
      className: "tabs-bar",
      role: "tablist",
      "aria-label": t("quickstartTabAria"),
    });

    for (const tab of tabs) {
      const selected = tab.key === state.activeQuickstartTab;
      tablist.append(
        el(
          "button",
          {
            type: "button",
            className: "tab-btn",
            role: "tab",
            id: `qs-tab-${tab.key}`,
            "aria-selected": String(selected),
            tabindex: selected ? "0" : "-1",
            dataset: { tabKey: tab.key },
            onClick: () => {
              state.activeQuickstartTab = tab.key;
              renderQuickstart();
            },
          },
          tab.label
        )
      );
    }

    wireTablistKeyboard(tablist, (key) => {
      state.activeQuickstartTab = key;
      renderQuickstart();
      document.getElementById(`qs-tab-${key}`)?.focus();
    });

    mount.append(tablist);

    for (const tab of tabs) {
      const selected = tab.key === state.activeQuickstartTab;
      mount.append(
        el(
          "div",
          {
            role: "tabpanel",
            "aria-labelledby": `qs-tab-${tab.key}`,
            tabindex: selected ? "0" : undefined,
            hidden: !selected,
          },
          el(
            "div",
            { className: "panel-body" },
            makeCopyableCode(`qs-code-${tab.key}`, tab.code, `${t("copyBtn")} ${tab.label}`)
          )
        )
      );
    }
  }

  function renderErrorCodes() {
    const grid = document.getElementById("error-codes-grid");
    if (!grid) return;
    grid.replaceChildren();
    for (const err of DATA.errorCodes || []) {
      grid.append(
        el(
          "div",
          { className: "error-card" },
          el("code", {}, err.code),
          el("p", {}, state.lang === "vi" ? err.vi : err.en)
        )
      );
    }
  }

  // --- Interactive Playground 1: Canonical ELI/AKN URI Validator & Inspector ---
  const CANONICAL_DOC_TYPES = {
    hp: { vi: "Hiến pháp", en: "Constitution" },
    bl: { vi: "Bộ luật", en: "Code" },
    luat: { vi: "Luật", en: "Law" },
    nq: { vi: "Nghị quyết", en: "Resolution" },
    pl: { vi: "Pháp lệnh", en: "Ordinance" },
    l: { vi: "Lệnh", en: "Order (Presidential Order)" },
    nd: { vi: "Nghị định", en: "Decree" },
    qd: { vi: "Quyết định", en: "Decision" },
    tt: { vi: "Thông tư", en: "Circular" },
    ttlt: { vi: "Thông tư liên tịch", en: "Joint Circular" },
    ct: { vi: "Chỉ thị", en: "Directive" },
    vbhn: { vi: "Văn bản hợp nhất", en: "Official Consolidated Text" },
    cv: { vi: "Công văn", en: "Official Dispatch (guidance)" },
    tb: { vi: "Thông báo", en: "Official Notice" },
    khac: { vi: "Khác", en: "Other normative / administrative instrument" },
  };
  const CANONICAL_DOC_TYPE_CODES = Object.keys(CANONICAL_DOC_TYPES);

  const STRUCTURAL_SEGMENTS = {
    part: { depth: 1, nodeType: "chapter", vi: "Phần", en: "Part" },
    app: { depth: 1, nodeType: "appendix", vi: "Phụ lục", en: "Appendix" },
    ch: { depth: 2, nodeType: "chapter", vi: "Chương", en: "Chapter" },
    sec: { depth: 3, nodeType: "section", vi: "Mục", en: "Section" },
    art: { depth: 4, nodeType: "article", vi: "Điều", en: "Article" },
    cl: { depth: 5, nodeType: "clause", vi: "Khoản", en: "Clause" },
    pt: { depth: 6, nodeType: "point", vi: "Điểm", en: "Point" },
  };

  const URI_YEAR_RE = /^(19\d{2}|20\d{2}|21\d{2})$/;
  const URI_NUMBER_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
  const URI_NODE_SEGMENT_RE =
    /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;

  function normalizeDocNumber(rawNumber) {
    return String(rawNumber || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[đĐ]/g, "d")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .replace(/-{2,}/g, "-");
  }

  function suggestCanonicalFromFragment(rawUri) {
    const trimmed = String(rawUri || "").trim();
    const hashIdx = trimmed.indexOf("#");
    if (hashIdx === -1) return null;
    const base = trimmed.slice(0, hashIdx);
    const frag = trimmed.slice(hashIdx + 1);
    if (!frag) return base;
    const mapPrefix = {
      phan: "part",
      part: "part",
      chuong: "ch",
      ch: "ch",
      muc: "sec",
      sec: "sec",
      dieu: "art",
      art: "art",
      khoan: "cl",
      cl: "cl",
      diem: "pt",
      pt: "pt",
      phuluc: "app",
      app: "app",
    };
    const converted = frag
      .split(/[./]+/)
      .filter(Boolean)
      .map((part) => {
        const m = part.toLowerCase().match(/^([a-z]+)-([a-z0-9-]+)$/);
        if (!m) return part.toLowerCase();
        return `${mapPrefix[m[1]] || m[1]}-${m[2]}`;
      })
      .join("/");
    return converted ? `${base}/${converted}` : base;
  }

  function parseAndValidateCanonicalUri(rawUri) {
    const errors = [];
    const warnings = [];
    let hint = null;

    if (typeof rawUri !== "string" || rawUri.length === 0) {
      errors.push({
        vi: "URI không được để trống (độ dài chuẩn 8..256 ký tự).",
        en: "URI cannot be empty (required length is 8..256 characters).",
      });
      return { valid: false, errors, warnings, hint, parsed: null };
    }

    if (rawUri !== rawUri.trim()) {
      errors.push({
        vi: "URI không được chứa khoảng trắng ở đầu hoặc cuối.",
        en: "URI must not contain leading or trailing whitespace.",
      });
    }

    const uri = rawUri.trim();
    if (uri.length < 8 || uri.length > 256) {
      errors.push({
        vi: `Độ dài URI (${uri.length} ký tự) phải nằm trong khoảng 8..256 ký tự.`,
        en: `URI length (${uri.length} chars) must be between 8 and 256 characters.`,
      });
    }

    if (uri.includes("#")) {
      errors.push({
        vi: "Canonical URI dùng phân cấp dấu gạch chéo (/art-10/cl-2), không dùng ký tự # fragment.",
        en: "Canonical URI uses slash-separated segments (/art-10/cl-2), not URL # fragments.",
      });
      hint = suggestCanonicalFromFragment(uri);
    }

    if (uri.includes("..") || uri.includes("//") || uri.includes("\\")) {
      errors.push({
        vi: "URI không được chứa '..', '//' hoặc '\\'.",
        en: "URI must not contain '..', '//', or '\\'.",
      });
    }

    const parts = uri.split("/");
    if (parts.length < 4) {
      errors.push({
        vi: "URI tối thiểu phải gồm 4 thành phần: vn/{doc_type}/{year}/{normalized_number}.",
        en: "URI must contain at least 4 segments: vn/{doc_type}/{year}/{normalized_number}.",
      });
      return { valid: false, errors, warnings, hint, parsed: null };
    }

    const [country, rawDocType, rawYear, normalizedNumber, ...rawSegments] = parts;

    if (country !== "vn") {
      errors.push({
        vi: `Mã quốc gia "${country}" không hợp lệ — bắt buộc phải là "vn".`,
        en: `Invalid jurisdiction "${country}" — must be "vn".`,
      });
    }

    if (!rawDocType || !Object.hasOwn(CANONICAL_DOC_TYPES, rawDocType)) {
      errors.push({
        vi: `Mã doc_type "${rawDocType || ""}" không hợp lệ. Chỉ chấp nhận 15 mã viết thường: ${CANONICAL_DOC_TYPE_CODES.join(", ")}.`,
        en: `Invalid doc_type "${rawDocType || ""}". Allowed 15 lowercase codes: ${CANONICAL_DOC_TYPE_CODES.join(", ")}.`,
      });
    }

    if (!rawYear || !URI_YEAR_RE.test(rawYear)) {
      errors.push({
        vi: `Năm "${rawYear || ""}" phải là 4 chữ số trong khoảng 1900–2199.`,
        en: `Year "${rawYear || ""}" must be 4 digits in 1900–2199.`,
      });
    } else {
      const yearNum = Number.parseInt(rawYear, 10);
      if (yearNum < 1945 || yearNum > 2100) {
        warnings.push({
          vi: `Năm ${yearNum} hợp lệ theo cú pháp Canonical URI (1900–2199), nhưng bộ lọc /v1/law/catalog giới hạn trong 1945–2100.`,
          en: `Year ${yearNum} is valid per Canonical URI spec (1900–2199), though /v1/law/catalog year filter is scoped to 1945–2100.`,
        });
      }
    }

    if (!normalizedNumber || !URI_NUMBER_SLUG_RE.test(normalizedNumber)) {
      errors.push({
        vi: `Số hiệu chuẩn hóa "${normalizedNumber || ""}" phải là slug ASCII chữ thường 1..64 ký tự (^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$).`,
        en: `Normalized number "${normalizedNumber || ""}" must be a 1..64 char lowercase ASCII slug (^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$).`,
      });
    }

    const segments = [];
    let lastDepth = 0;
    let prevSegRaw = null;
    for (const rawSeg of rawSegments) {
      if (rawSeg.includes("#")) continue;
      const segMatch = URI_NODE_SEGMENT_RE.exec(rawSeg);
      if (!segMatch) {
        errors.push({
          vi: `Đoạn cấu trúc "${rawSeg}" không đúng định dạng {part|app|ch|sec|art|cl|pt}-{id} (chữ thường ASCII + gạch ngang).`,
          en: `Structural segment "${rawSeg}" must match {part|app|ch|sec|art|cl|pt}-{id} (lowercase ASCII slug).`,
        });
        continue;
      }
      const prefix = segMatch[1];
      const segId = segMatch[2];
      const meta = STRUCTURAL_SEGMENTS[prefix];
      if (meta.depth <= lastDepth) {
        errors.push({
          vi: `Sai thứ tự độ sâu tại "${rawSeg}" (cấp ${meta.depth} <= "${prevSegRaw}" cấp ${lastDepth}). Thứ tự tăng dần bắt buộc: part/app (1) < ch (2) < sec (3) < art (4) < cl (5) < pt (6).`,
          en: `Depth order violation at "${rawSeg}" (depth ${meta.depth} <= "${prevSegRaw}" depth ${lastDepth}). Strictly increasing order required: part/app (1) < ch (2) < sec (3) < art (4) < cl (5) < pt (6).`,
        });
      }
      lastDepth = meta.depth;
      prevSegRaw = rawSeg;
      segments.push({
        prefix,
        id: segId,
        raw: rawSeg,
        depth: meta.depth,
        nodeType: meta.nodeType,
        viLabel: meta.vi,
        enLabel: meta.en,
      });
    }

    if (errors.length > 0) {
      return { valid: false, errors, warnings, hint, parsed: null };
    }

    const docUri = `vn/${rawDocType}/${rawYear}/${normalizedNumber}`;
    const lastSeg = segments[segments.length - 1];
    return {
      valid: true,
      errors,
      warnings,
      hint,
      parsed: {
        raw: uri,
        country: "vn",
        docType: rawDocType,
        docTypeVi: CANONICAL_DOC_TYPES[rawDocType].vi,
        docTypeEn: CANONICAL_DOC_TYPES[rawDocType].en,
        year: Number.parseInt(rawYear, 10),
        normalizedNumber,
        docUri,
        nodeUri: uri,
        segments,
        nodeType: lastSeg ? lastSeg.nodeType : "document",
        isDocumentUri: segments.length === 0,
      },
    };
  }

  function buildUriSnippets(parsed) {
    const targetUri = parsed.raw;
    const isDoc = parsed.isDocumentUri;
    const encodedUri = encodeURIComponent(targetUri);

    const curl = isDoc
      ? [
          `curl -sS "https://api.dos.ai/v1/law/as-of?doc_uri=${encodedUri}&as_of_date=2026-01-01" \\`,
          '  -H "Authorization: Bearer ${DOS_API_KEY}"',
        ].join("\n")
      : [
          `curl -sS "https://api.dos.ai/v1/law/article?node_uri=${encodedUri}&as_of_date=2026-01-01" \\`,
          '  -H "Authorization: Bearer ${DOS_API_KEY}"',
        ].join("\n");

    const typescript = isDoc
      ? [
          'import { DosLawClient, parseCanonicalUri } from "@dos.ai/law";',
          "",
          `const parsed = parseCanonicalUri(${JSON.stringify(targetUri)});`,
          "const client = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });",
          `const res = await client.getLawAsOf({ doc_uri: ${JSON.stringify(parsed.docUri)}, as_of_date: "2026-01-01" });`,
          "console.log(parsed?.docType, res.consolidation_type);",
        ].join("\n")
      : [
          'import { DosLawClient, parseCanonicalUri } from "@dos.ai/law";',
          "",
          `const parsed = parseCanonicalUri(${JSON.stringify(targetUri)});`,
          "const client = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });",
          `const res = await client.getArticle({ node_uri: ${JSON.stringify(targetUri)}, as_of_date: "2026-01-01" });`,
          "console.log(parsed?.nodeType, res.breadcrumbs);",
        ].join("\n");

    const python = isDoc
      ? [
          "import os",
          "from dos_law import DosLawClient, parse_canonical_uri",
          "",
          `parsed = parse_canonical_uri(${JSON.stringify(targetUri)})`,
          'client = DosLawClient(api_key=os.environ["DOS_API_KEY"])',
          `res = client.get_law_as_of(doc_uri=${JSON.stringify(parsed.docUri)}, as_of_date="2026-01-01")`,
          'print(parsed.doc_type, res["consolidation_type"])',
        ].join("\n")
      : [
          "import os",
          "from dos_law import DosLawClient, parse_canonical_uri",
          "",
          `parsed = parse_canonical_uri(${JSON.stringify(targetUri)})`,
          'client = DosLawClient(api_key=os.environ["DOS_API_KEY"])',
          `res = client.get_article(node_uri=${JSON.stringify(targetUri)}, as_of_date="2026-01-01")`,
          'print(parsed.node_type, res["breadcrumbs"])',
        ].join("\n");

    const go = isDoc
      ? [
          'doslaw "github.com/DOS/Luat/sdks/go"',
          "",
          `parsed, err := doslaw.ParseCanonicalURI(${JSON.stringify(targetUri)})`,
          'client, err := doslaw.NewClient(os.Getenv("DOS_API_KEY"))',
          `res, err := client.GetLawAsOf(context.Background(), &doslaw.GetLawAsOfRequest{DocURI: ${JSON.stringify(parsed.docUri)}, AsOfDate: "2026-01-01"})`,
          "fmt.Println(parsed.DocType, res.ConsolidationType)",
        ].join("\n")
      : [
          'doslaw "github.com/DOS/Luat/sdks/go"',
          "",
          `parsed, err := doslaw.ParseCanonicalURI(${JSON.stringify(targetUri)})`,
          'client, err := doslaw.NewClient(os.Getenv("DOS_API_KEY"))',
          `res, err := client.GetArticle(context.Background(), &doslaw.GetArticleRequest{NodeURI: ${JSON.stringify(targetUri)}, AsOfDate: "2026-01-01"})`,
          "fmt.Println(parsed.NodeType, len(res.Breadcrumbs))",
        ].join("\n");

    const cli = `npx --package @dos.ai/law dos-law-check uri-check ${JSON.stringify(targetUri)}`;
    return { curl, typescript, python, go, cli };
  }

  function makeInlineCopyBadge(codeId, valueText, ariaLabel) {
    return el(
      "div",
      { className: "kv-copy-row" },
      el("code", { id: codeId, className: "kv-value" }, valueText),
      el(
        "span",
        { className: "copy-wrap copy-wrap-inline" },
        el(
          "button",
          {
            type: "button",
            className: "copy-button",
            command: "--copy",
            commandfor: codeId,
            "aria-label": ariaLabel,
          },
          t("copyBtn")
        ),
        el("span", { className: "copy-tip", role: "status" })
      )
    );
  }

  function populateUriComposerTypes() {
    const selectEl = document.getElementById("uri-compose-type");
    if (!selectEl) return;
    const prevValue = selectEl.value || "nd";
    selectEl.replaceChildren();
    for (const code of CANONICAL_DOC_TYPE_CODES) {
      const info = CANONICAL_DOC_TYPES[code];
      const label = state.lang === "vi" ? `${code} — ${info.vi} (${info.en})` : `${code} — ${info.en} (${info.vi})`;
      selectEl.append(el("option", { value: code }, label));
    }
    selectEl.value = Object.hasOwn(CANONICAL_DOC_TYPES, prevValue) ? prevValue : "nd";
  }

  function renderUriInspector() {
    const inputEl = document.getElementById("uri-input");
    const outEl = document.getElementById("uri-inspector-output");
    if (!inputEl || !outEl) return;

    const result = parseAndValidateCanonicalUri(inputEl.value);
    outEl.replaceChildren();

    if (!result.valid) {
      const banner = el(
        "div",
        { className: "status-banner status-invalid" },
        el("span", { className: "status-banner-title" }, `✕ ${t("uriInvalidTitle")}`),
        el("span", { className: "badge badge-danger" }, "INVALID_URI")
      );
      const errList = el(
        "ul",
        { className: "error-list" },
        result.errors.map((err) => el("li", {}, state.lang === "vi" ? err.vi : err.en))
      );
      outEl.append(banner, errList);

      if (result.hint) {
        outEl.append(
          el(
            "div",
            { className: "callout" },
            el("strong", {}, `${t("uriHintPrefix")} `),
            el(
              "button",
              {
                type: "button",
                className: "pill-btn",
                onClick: () => {
                  inputEl.value = result.hint;
                  renderUriInspector();
                },
              },
              result.hint
            )
          )
        );
      }
      return;
    }

    const { parsed } = result;
    const statusTitle = parsed.isDocumentUri ? t("uriValidDocTitle") : t("uriValidNodeTitle");
    outEl.append(
      el(
        "div",
        { className: "status-banner status-valid" },
        el("span", { className: "status-banner-title" }, `✓ ${statusTitle}`),
        el("span", { className: "badge badge-free" }, `node_type: ${parsed.nodeType}`)
      )
    );

    for (const warn of result.warnings) {
      outEl.append(
        el(
          "div",
          { className: "status-banner status-warn" },
          el("span", { className: "status-banner-detail" }, state.lang === "vi" ? warn.vi : warn.en)
        )
      );
    }

    const docTypeDisplay =
      state.lang === "vi"
        ? `${parsed.docType} — ${parsed.docTypeVi} (${parsed.docTypeEn})`
        : `${parsed.docType} — ${parsed.docTypeEn} (${parsed.docTypeVi})`;

    outEl.append(
      el(
        "div",
        { className: "kv-grid" },
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("uriFieldCountry")),
          el("code", { className: "kv-value" }, parsed.country)
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("uriFieldDocType")),
          el("span", { className: "kv-value" }, docTypeDisplay)
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("uriFieldYear")),
          el("code", { className: "kv-value" }, String(parsed.year))
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("uriFieldNumber")),
          el("code", { className: "kv-value" }, parsed.normalizedNumber)
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("uriFieldNodeType")),
          el("code", { className: "kv-value" }, parsed.nodeType)
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("uriFieldDocUri")),
          makeInlineCopyBadge("uri-out-doc-uri", parsed.docUri, `${t("copyBtn")} doc_uri`)
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("uriFieldNodeUri")),
          makeInlineCopyBadge("uri-out-node-uri", parsed.nodeUri, `${t("copyBtn")} node_uri`)
        )
      )
    );

    if (parsed.segments.length > 0) {
      outEl.append(
        el(
          "div",
          {},
          el("h4", { className: "gpt-subheading" }, t("uriSegmentsHeading")),
          el(
            "div",
            { className: "segment-chips" },
            parsed.segments.map((seg) => {
              const unitLabel = state.lang === "vi" ? seg.viLabel : seg.enLabel;
              return el(
                "div",
                { className: "segment-chip" },
                el("code", {}, seg.raw),
                el("span", {}, `${unitLabel} ${seg.id}`),
                el("span", { className: "badge" }, `${t("uriDepthLabel")} ${seg.depth} · ${seg.nodeType}`)
              );
            })
          )
        )
      );
    }

    const snippets = buildUriSnippets(parsed);
    outEl.append(
      el("h4", { className: "gpt-subheading" }, t("uriSnippetsTitle")),
      renderSnippetSwitcher("uri", "inspector", snippets, state.uriSnippetTabs, renderUriInspector)
    );
  }

  // --- Interactive Playground 1b: Template ID & Official .gov.vn Download URL Inspector ---
  const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const TEMPLATE_ID_RE =
    /^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
  const OFFICIAL_GOV_HOSTNAME_RE =
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:gov\.vn|vbpl\.vn|quochoi\.vn)$|^(?:vbpl\.vn|quochoi\.vn)$/;
  const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
  const WHITESPACE_RE = /\s/;
  const MAX_OFFICIAL_GOV_URL_LENGTH = 2048;

  function isValidTemplateId(id) {
    if (typeof id !== "string" || ASCII_CONTROL_RE.test(id)) return false;
    const trimmed = id.trim();
    if (trimmed.startsWith("curated:")) {
      return trimmed.length >= 9 && trimmed.length <= 128 && CURATED_TEMPLATE_ID_RE.test(trimmed);
    }
    return trimmed.length >= 5 && trimmed.length <= 200 && TEMPLATE_ID_RE.test(trimmed);
  }

  function inspectTemplateId(raw) {
    if (typeof raw !== "string") {
      return {
        valid: false,
        reasonCode: "EMPTY",
        reason: t("tplIdErrEmpty"),
        hint: t("tplIdHintFormat"),
      };
    }
    if (ASCII_CONTROL_RE.test(raw)) {
      return {
        valid: false,
        reasonCode: "FORMAT",
        reason: t("tplIdErrFormat"),
        hint: t("tplIdHintFormat"),
      };
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return {
        valid: false,
        reasonCode: "EMPTY",
        reason: t("tplIdErrEmpty"),
        hint: t("tplIdHintFormat"),
      };
    }
    const isCurated = trimmed.startsWith("curated:");
    const minLen = isCurated ? 9 : 5;
    const maxLen = isCurated ? 128 : 200;
    if (trimmed.length < minLen || trimmed.length > maxLen) {
      return {
        valid: false,
        reasonCode: "LENGTH",
        reason: t("tplIdErrLength", trimmed.length),
        hint: t("tplIdHintFormat"),
      };
    }
    if (!(isCurated ? CURATED_TEMPLATE_ID_RE.test(trimmed) : TEMPLATE_ID_RE.test(trimmed))) {
      return {
        valid: false,
        reasonCode: "FORMAT",
        reason: t("tplIdErrFormat"),
        hint: t("tplIdHintFormat"),
      };
    }
    const colonIdx = trimmed.indexOf(":");
    const prefix = trimmed.slice(0, colonIdx);
    const slug = trimmed.slice(colonIdx + 1);
    return {
      valid: true,
      normalized: trimmed,
      prefix,
      slug,
      length: trimmed.length,
      maxLength: maxLen,
      docxPath: prefix === "curated" ? `/v1/law/templates/${trimmed}/docx` : null,
    };
  }

  function sanitizeOfficialGovDownloadUrl(raw) {
    const res = inspectOfficialGovDownloadUrl(raw);
    return res.valid ? res.normalized : null;
  }

  function inspectOfficialGovDownloadUrl(raw) {
    if (typeof raw !== "string") {
      return {
        valid: false,
        reasonCode: "EMPTY",
        reason: t("govUrlErrEmpty"),
        hint: t("govUrlHintHost"),
      };
    }
    if (ASCII_CONTROL_RE.test(raw)) {
      return {
        valid: false,
        reasonCode: "CONTROL_CHAR",
        reason: t("govUrlErrControl"),
        hint: t("govUrlHintHost"),
      };
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return {
        valid: false,
        reasonCode: "EMPTY",
        reason: t("govUrlErrEmpty"),
        hint: t("govUrlHintHost"),
      };
    }
    if (trimmed.length > MAX_OFFICIAL_GOV_URL_LENGTH) {
      return {
        valid: false,
        reasonCode: "TOO_LONG",
        reason: t("govUrlErrTooLong", trimmed.length),
        hint: t("govUrlHintHost"),
      };
    }
    if (WHITESPACE_RE.test(trimmed)) {
      return {
        valid: false,
        reasonCode: "WHITESPACE",
        reason: t("govUrlErrWhitespace"),
        hint: t("govUrlHintHost"),
      };
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return {
        valid: false,
        reasonCode: "INVALID_URL",
        reason: t("govUrlErrParse"),
        hint: t("govUrlHintHost"),
      };
    }
    if (parsed.protocol !== "https:") {
      return {
        valid: false,
        reasonCode: "HTTPS_REQUIRED",
        reason: t("govUrlErrHttps"),
        hint: t("govUrlHintHost"),
      };
    }
    if (parsed.username !== "" || parsed.password !== "") {
      return {
        valid: false,
        reasonCode: "USERINFO_FORBIDDEN",
        reason: t("govUrlErrUserinfo"),
        hint: t("govUrlHintHost"),
      };
    }
    if (parsed.port !== "" && parsed.port !== "443") {
      return {
        valid: false,
        reasonCode: "NON_DEFAULT_PORT",
        reason: t("govUrlErrPort", parsed.port),
        hint: t("govUrlHintHost"),
      };
    }
    const hostname = parsed.hostname.toLowerCase();
    if (!OFFICIAL_GOV_HOSTNAME_RE.test(hostname)) {
      return {
        valid: false,
        reasonCode: "UNTRUSTED_HOSTNAME",
        reason: t("govUrlErrHost", hostname),
        hint: t("govUrlHintHost"),
      };
    }
    const normalized = parsed.toString();
    if (normalized.length > MAX_OFFICIAL_GOV_URL_LENGTH) {
      return {
        valid: false,
        reasonCode: "TOO_LONG",
        reason: t("govUrlErrTooLong", normalized.length),
        hint: t("govUrlHintHost"),
      };
    }
    if (ASCII_CONTROL_RE.test(normalized) || WHITESPACE_RE.test(normalized)) {
      return {
        valid: false,
        reasonCode: "CONTROL_CHAR",
        reason: t("govUrlErrControl"),
        hint: t("govUrlHintHost"),
      };
    }
    const matchedDomain = hostname.endsWith(".gov.vn")
      ? "*.gov.vn"
      : hostname === "vbpl.vn" || hostname.endsWith(".vbpl.vn")
        ? "vbpl.vn"
        : hostname === "quochoi.vn" || hostname.endsWith(".quochoi.vn")
          ? "quochoi.vn"
          : hostname;
    return {
      valid: true,
      normalized,
      hostname,
      matchedDomain,
      port: parsed.port || "443",
      length: normalized.length,
    };
  }

  function renderTemplateIdInspector() {
    const inputEl = document.getElementById("tpl-id-input");
    const outEl = document.getElementById("tpl-id-output");
    if (!inputEl || !outEl) return;
    outEl.replaceChildren();

    const res = inspectTemplateId(inputEl.value);
    inputEl.setAttribute("aria-invalid", res.valid ? "false" : "true");

    if (!res.valid) {
      outEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("tplIdInvalidTitle")}`),
          el("div", { className: "status-banner-detail" }, res.reason),
          res.hint
            ? el("div", { className: "status-banner-detail" }, `${t("uriHintPrefix")} ${res.hint}`)
            : null
        )
      );
      return;
    }

    const prefixDesc =
      res.prefix === "proc"
        ? t("tplIdPrefixProcDesc")
        : res.prefix === "curated"
          ? t("tplIdPrefixCuratedDesc")
          : t("tplIdPrefixAppDesc");
    const snippetLines = [
      `# REST v1: GET /v1/law/templates/${encodeURIComponent(res.normalized)}`,
      `curl -sS "https://api.dos.ai/v1/law/templates/${encodeURIComponent(res.normalized)}" \\`,
      '  -H "Authorization: Bearer ${DOS_API_KEY}"',
    ];
    if (res.docxPath) {
      snippetLines.push(
        "",
        `# REST v1 (.docx binary export): GET ${res.docxPath}`,
        `curl -sS -o "${res.slug}.docx" "https://api.dos.ai/v1/law/templates/${encodeURIComponent(res.normalized)}/docx" \\`,
        '  -H "Authorization: Bearer ${DOS_API_KEY}" \\',
        '  -H "Accept: application/vnd.openxmlformats-officedocument.wordprocessingml.document"'
      );
    }
    snippetLines.push(
      "",
      "# CLI (v0.23.0+): dos-law-check templates",
      `DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check templates --id ${JSON.stringify(res.normalized)}`,
      `npx --package @dos.ai/law dos-law-check templates --validate-id ${JSON.stringify(res.normalized)}`
    );
    if (res.docxPath) {
      snippetLines.push(
        `DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check templates --id ${JSON.stringify(res.normalized)} --download-docx "./${res.slug}.docx"`
      );
    }
    const cliSnippet = snippetLines.join("\n");

    const kvCards = [
      el(
        "div",
        { className: "kv-card" },
        el("span", { className: "kv-label" }, t("tplIdFieldNormalized")),
        el("code", {}, res.normalized)
      ),
      el(
        "div",
        { className: "kv-card" },
        el("span", { className: "kv-label" }, t("tplIdFieldPrefix")),
        el("span", {}, prefixDesc)
      ),
      el(
        "div",
        { className: "kv-card" },
        el("span", { className: "kv-label" }, t("tplIdFieldSlug")),
        el("code", {}, res.slug)
      ),
      el(
        "div",
        { className: "kv-card" },
        el("span", { className: "kv-label" }, t("tplIdFieldLength")),
        el("span", {}, `${res.length} / ${res.maxLength || 200}`)
      ),
    ];
    if (res.docxPath) {
      kvCards.push(
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("tplIdFieldDocxPath")),
          el("code", {}, res.docxPath)
        )
      );
    }

    outEl.append(
      el(
        "div",
        { className: "status-banner status-valid" },
        el("span", { className: "status-banner-title" }, `✓ ${t("tplIdValidTitle")}`),
        el("span", { className: "badge badge-free" }, `${res.prefix}:`)
      ),
      el("div", { className: "kv-grid" }, ...kvCards),
      el("h4", { className: "gpt-subheading" }, t("tplIdSnippetsTitle")),
      makeCopyableCode("tpl-id-snippet-code", cliSnippet, `${t("copyBtn")} ${t("tplIdSnippetsTitle")}`)
    );
  }

  function renderGovUrlInspector() {
    const inputEl = document.getElementById("gov-url-input");
    const outEl = document.getElementById("gov-url-output");
    if (!inputEl || !outEl) return;
    outEl.replaceChildren();

    const res = inspectOfficialGovDownloadUrl(inputEl.value);
    inputEl.setAttribute("aria-invalid", res.valid ? "false" : "true");

    if (!res.valid) {
      outEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("govUrlInvalidTitle")}`),
          el("span", { className: "badge" }, res.reasonCode),
          el("div", { className: "status-banner-detail" }, res.reason),
          res.hint
            ? el("div", { className: "status-banner-detail" }, `${t("uriHintPrefix")} ${res.hint}`)
            : null
        )
      );
      return;
    }

    outEl.append(
      el(
        "div",
        { className: "status-banner status-valid" },
        el("span", { className: "status-banner-title" }, `✓ ${t("govUrlValidTitle")}`),
        el("span", { className: "badge badge-free" }, res.matchedDomain)
      ),
      el(
        "div",
        { className: "kv-grid" },
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("govUrlFieldHostname")),
          el("code", {}, res.hostname)
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("govUrlFieldMatchedDomain")),
          el("code", {}, res.matchedDomain)
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("govUrlFieldPort")),
          el("span", {}, t("govUrlPortDefault"))
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("govUrlFieldLength")),
          el("span", {}, `${res.length} / ${MAX_OFFICIAL_GOV_URL_LENGTH}`)
        )
      ),
      el(
        "div",
        { className: "kv-card" },
        el("span", { className: "kv-label" }, t("govUrlFieldNormalized")),
        makeInlineCopyBadge("gov-url-normalized-code", res.normalized, t("govUrlCopyAria"))
      )
    );
  }

  function renderTemplateGovInspector() {
    renderTemplateIdInspector();
    renderGovUrlInspector();
  }

  // --- Interactive Playground 1c: Offline HS Code Normalizer & 21-Regime FTA Tariff Calculator ---
  const HS_TARIFF_REGIMES = Object.freeze([
    "MFN",
    "NORMAL",
    "EXPORT",
    "VAT",
    "SCT",
    "ATIGA",
    "ACFTA",
    "AJCEP",
    "VJEPA",
    "AKFTA",
    "AANZFTA",
    "AIFTA",
    "VKFTA",
    "VCFTA",
    "VN_EAEU",
    "CPTPP",
    "EVFTA",
    "UKVFTA",
    "RCEP",
    "AHKFTA",
    "VIFTA",
  ]);

  const HS_REGIME_CO_FORMS = Object.freeze({
    MFN: "None (MFN general)",
    NORMAL: "None (Ordinary)",
    EXPORT: "None (Export)",
    VAT: "None (Domestic VAT)",
    SCT: "None (Domestic SCT)",
    ATIGA: "Form D / e-Form D",
    ACFTA: "Form E",
    AJCEP: "Form AJ",
    VJEPA: "Form VJ",
    AKFTA: "Form AK",
    AANZFTA: "Form AANZ",
    AIFTA: "Form AI",
    VKFTA: "Form VK",
    VCFTA: "Form VC",
    VN_EAEU: "Form EAV",
    CPTPP: "Self-certification / CPTPP",
    EVFTA: "EUR.1 / REX",
    UKVFTA: "EUR.1 / Origin Declaration",
    RCEP: "Form RCEP",
    AHKFTA: "Form AHK",
    VIFTA: "Form VIFTA",
  });

  const HS_CODE_GROUPED_RE = /^\d{2}(?:[. ]?\d{2}){0,3}$/;

  function formatHsCodeDotted(digits) {
    if (digits.length === 8) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`;
    if (digits.length === 6) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}`;
    if (digits.length === 4) return `${digits.slice(0, 2)}.${digits.slice(2, 4)}`;
    return digits;
  }

  function normalizeHsCode(raw) {
    if (typeof raw !== "string") {
      return { valid: false, reasonCode: "EMPTY", reason: t("hsErrEmpty"), hint: t("hsHintFormat") };
    }
    if (ASCII_CONTROL_RE.test(raw)) {
      return { valid: false, reasonCode: "FORMAT", reason: t("hsErrFormat"), hint: t("hsHintFormat") };
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return { valid: false, reasonCode: "EMPTY", reason: t("hsErrEmpty"), hint: t("hsHintFormat") };
    }
    if (!HS_CODE_GROUPED_RE.test(trimmed)) {
      return { valid: false, reasonCode: "FORMAT", reason: t("hsErrFormat"), hint: t("hsHintFormat") };
    }
    const normalized = trimmed.replace(/[. ]/g, "");
    const level = normalized.length;
    if (level !== 2 && level !== 4 && level !== 6 && level !== 8) {
      return { valid: false, reasonCode: "FORMAT", reason: t("hsErrFormat"), hint: t("hsHintFormat") };
    }
    return {
      valid: true,
      normalized,
      formatted: formatHsCodeDotted(normalized),
      level,
      chapter: normalized.slice(0, 2),
    };
  }

  function calculateOfflineHsTariff(opts) {
    const hsRes = normalizeHsCode(String(opts?.hsCode ?? ""));
    if (!hsRes.valid) {
      return { valid: false, reasonCode: "INVALID_HS", reason: t("hsCalcErrHs") };
    }
    const regime = String(opts?.regime ?? "EVFTA").trim().toUpperCase();
    if (!HS_TARIFF_REGIMES.includes(regime)) {
      return { valid: false, reasonCode: "INVALID_REGIME", reason: `Unsupported regime: ${regime}` };
    }
    const currency = String(opts?.currency ?? "USD").trim().toUpperCase();
    if (currency !== "USD" && currency !== "VND") {
      return { valid: false, reasonCode: "INVALID_CURRENCY", reason: `Unsupported currency: ${currency}` };
    }
    const parseRequiredNum = (rawVal) => {
      if (rawVal === undefined || rawVal === null) return Number.NaN;
      if (typeof rawVal === "string" && rawVal.trim() === "") return Number.NaN;
      return Number(rawVal);
    };
    const cifValue = parseRequiredNum(opts?.cifValue);
    if (!Number.isFinite(cifValue) || cifValue <= 0 || cifValue > 1e15) {
      return { valid: false, reasonCode: "INVALID_CIF", reason: t("hsCalcErrCif") };
    }
    const exchangeRateVnd = currency === "USD" ? parseRequiredNum(opts?.exchangeRateVnd) : null;
    if (currency === "USD" && (!Number.isFinite(exchangeRateVnd) || exchangeRateVnd <= 0 || exchangeRateVnd > 1e9)) {
      return { valid: false, reasonCode: "INVALID_FX", reason: t("hsCalcErrFx") };
    }
    const dutyRatePct = parseRequiredNum(opts?.dutyRatePct ?? 0);
    const sctRatePct = parseRequiredNum(opts?.sctRatePct ?? 0);
    const vatRatePct = parseRequiredNum(opts?.vatRatePct ?? 10);
    if (
      !Number.isFinite(dutyRatePct) || dutyRatePct < 0 || dutyRatePct > 150 ||
      !Number.isFinite(sctRatePct) || sctRatePct < 0 || sctRatePct > 500 ||
      !Number.isFinite(vatRatePct) || vatRatePct < 0 || vatRatePct > 100
    ) {
      return { valid: false, reasonCode: "INVALID_RATE", reason: t("hsCalcErrRate") };
    }
    const asOf = String(opts?.asOf ?? "").trim();
    const dateCheck = validateIsoDate(asOf, true);
    if (!dateCheck.valid) {
      return { valid: false, reasonCode: "INVALID_AS_OF", reason: t("hsCalcErrAsOf") };
    }

    const cifVnd = currency === "USD" ? Math.round(cifValue * exchangeRateVnd) : Math.round(cifValue);
    const importDutyVnd = Math.round((cifVnd * dutyRatePct) / 100);
    const sctVnd = Math.round(((cifVnd + importDutyVnd) * sctRatePct) / 100);
    const vatVnd = Math.round(((cifVnd + importDutyVnd + sctVnd) * vatRatePct) / 100);
    const totalTaxVnd = importDutyVnd + sctVnd + vatVnd;
    const landedCostVnd = cifVnd + totalTaxVnd;

    return {
      valid: true,
      hsCode: hsRes.normalized,
      formatted: hsRes.formatted,
      regime,
      coForm: HS_REGIME_CO_FORMS[regime] || "Check Decree",
      asOf,
      cifValue,
      currency,
      exchangeRateVnd,
      cifVnd,
      dutyRatePct,
      importDutyVnd,
      sctRatePct,
      sctVnd,
      vatRatePct,
      vatVnd,
      totalTaxVnd,
      landedCostVnd,
    };
  }

  function formatVnd(amount) {
    return `${Math.round(amount).toLocaleString("en-US")} VND`;
  }

  function populateHsRegimeSelect() {
    const selectEl = document.getElementById("hs-regime-select");
    if (!selectEl || selectEl.children.length > 0) return;
    for (const regime of HS_TARIFF_REGIMES) {
      const opt = el("option", { value: regime }, `${regime} (${HS_REGIME_CO_FORMS[regime]})`);
      selectEl.append(opt);
    }
    selectEl.value = "EVFTA";
  }

  function renderHsCodeNormalizer() {
    const inputEl = document.getElementById("hs-code-input");
    const outEl = document.getElementById("hs-code-output");
    if (!inputEl || !outEl) return;
    outEl.replaceChildren();

    const res = normalizeHsCode(inputEl.value);
    inputEl.setAttribute("aria-invalid", res.valid ? "false" : "true");

    if (!res.valid) {
      outEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("hsInvalidTitle")}`),
          el("div", { className: "status-banner-detail" }, res.reason),
          res.hint
            ? el("div", { className: "status-banner-detail" }, `${t("uriHintPrefix")} ${res.hint}`)
            : null
        )
      );
      return;
    }

    const levelLabel = t(`hsLevel${res.level}`);
    const lookupSnippet = [
      `# REST v1: GET /v1/law/hs-codes/${res.normalized}`,
      `curl -sS "https://api.dos.ai/v1/law/hs-codes/${res.normalized}?regime=EVFTA&as_of=2026-12-22" \\`,
      '  -H "Authorization: Bearer ${DOS_API_KEY}"',
      "",
      "# CLI (7/7 Official CLIs): dos-law-check hs",
      `dos-law-check hs --normalize ${JSON.stringify(inputEl.value.trim())}`,
      `DOS_API_KEY="$DOS_API_KEY" dos-law-check hs detail ${res.normalized} --regime EVFTA --as-of 2026-12-22`,
    ].join("\n");

    outEl.append(
      el(
        "div",
        { className: "status-banner status-valid" },
        el("span", { className: "status-banner-title" }, `✓ ${t("hsValidTitle")}`),
        el("span", { className: "badge badge-free" }, `${res.level}-digit`)
      ),
      el(
        "div",
        { className: "kv-grid" },
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("hsFieldNormalized")),
          el("code", {}, res.normalized)
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("hsFieldFormatted")),
          el("code", {}, res.formatted)
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("hsFieldLevel")),
          el("span", {}, levelLabel)
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("hsFieldChapter")),
          el("code", {}, res.chapter)
        )
      ),
      el("h4", { className: "gpt-subheading" }, t("hsSnippetsTitle")),
      makeCopyableCode("hs-norm-snippet-code", lookupSnippet, `${t("copyBtn")} ${t("hsSnippetsTitle")}`)
    );
  }

  function renderHsTariffCalculator() {
    const outEl = document.getElementById("hs-calc-output");
    if (!outEl) return;
    outEl.replaceChildren();

    const hsCode = document.getElementById("hs-code-input")?.value ?? "";
    const regime = document.getElementById("hs-regime-select")?.value || "EVFTA";
    const asOf = document.getElementById("hs-as-of-input")?.value ?? "";
    const cifValue = document.getElementById("hs-cif-input")?.value ?? "10000";
    const currency = document.getElementById("hs-currency-select")?.value || "USD";
    const fxEl = document.getElementById("hs-fx-input");
    const exchangeRateVnd = fxEl?.value ?? "25500";
    const dutyRatePct = document.getElementById("hs-duty-rate-input")?.value ?? "0";
    const sctRatePct = document.getElementById("hs-sct-rate-input")?.value ?? "0";
    const vatRatePct = document.getElementById("hs-vat-rate-input")?.value ?? "10";

    const res = calculateOfflineHsTariff({
      hsCode,
      regime,
      asOf,
      cifValue,
      currency,
      exchangeRateVnd,
      dutyRatePct,
      sctRatePct,
      vatRatePct,
    });

    if (!res.valid) {
      outEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("hsCalcInvalidTitle")}`),
          el("span", { className: "badge" }, res.reasonCode),
          el("div", { className: "status-banner-detail" }, res.reason)
        )
      );
      return;
    }

    const payload = {
      hs_code: res.hsCode,
      cif_value: res.cifValue,
      currency: res.currency,
      ...(res.currency === "USD" ? { exchange_rate_vnd: res.exchangeRateVnd } : {}),
      regime: res.regime,
      as_of: res.asOf,
    };

    const fxFlag = res.currency === "USD" ? ` --exchange-rate ${res.exchangeRateVnd}` : "";
    const calcSnippet = [
      "# REST v1: POST /v1/law/hs-codes/calculate",
      'curl -sS -X POST "https://api.dos.ai/v1/law/hs-codes/calculate" \\',
      '  -H "Authorization: Bearer ${DOS_API_KEY}" \\',
      '  -H "Content-Type: application/json" \\',
      `  -d '${JSON.stringify(payload)}'`,
      "",
      "# CLI (7/7 Official CLIs): dos-law-check hs calc",
      `DOS_API_KEY="$DOS_API_KEY" dos-law-check hs calc ${res.hsCode} --cif ${res.cifValue} --currency ${res.currency}${fxFlag} --regime ${res.regime} --as-of ${res.asOf}`,
    ].join("\n");

    outEl.append(
      el(
        "div",
        { className: "status-banner status-valid" },
        el("span", { className: "status-banner-title" }, `✓ ${t("hsCalcValidTitle")}`),
        el("span", { className: "badge badge-free" }, `${res.regime} · ${res.formatted}`)
      ),
      el(
        "div",
        { className: "kv-grid" },
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("hsCalcFieldCifVnd")), el("code", {}, formatVnd(res.cifVnd))),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, `${t("hsCalcFieldDutyVnd")} (${res.dutyRatePct}%)`), el("code", {}, formatVnd(res.importDutyVnd))),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, `${t("hsCalcFieldSctVnd")} (${res.sctRatePct}%)`), el("code", {}, formatVnd(res.sctVnd))),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, `${t("hsCalcFieldVatVnd")} (${res.vatRatePct}%)`), el("code", {}, formatVnd(res.vatVnd))),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("hsCalcFieldTotalTax")), el("code", {}, formatVnd(res.totalTaxVnd))),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("hsCalcFieldLandedCost")), el("strong", {}, formatVnd(res.landedCostVnd))),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("hsCalcFieldCoForm")), el("span", {}, res.coForm))
      ),
      el("p", { className: "snippet-note" }, t("hsCalcNoteOffline")),
      el("h4", { className: "gpt-subheading" }, t("hsCalcSnippetTitle")),
      makeCopyableCode("hs-calc-snippet-code", calcSnippet, `${t("copyBtn")} ${t("hsCalcSnippetTitle")}`)
    );
  }

  function renderHsFtaInspector() {
    populateHsRegimeSelect();
    renderHsCodeNormalizer();
    renderHsTariffCalculator();
  }

  // --- Interactive Playground 1c: Offline TTHC Procedure Code & DVCQG URL Inspector ---
  const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";
  const PROCEDURE_CODE_OR_SLUG_RE = /^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
  const TTHC_CODE_LIKE_RE = /^\d+(?:\.\d+)+(?:[._-][A-Za-z0-9]+)*$/;
  const TTHC_WHITESPACE_RE = /\s/;

  function validateProcedureCodeOrSlug(raw) {
    if (typeof raw !== "string") {
      return { valid: false, reasonCode: "EMPTY", reason: t("tthcErrEmpty"), hint: t("tthcHintFormat") };
    }
    if (ASCII_CONTROL_RE.test(raw)) {
      return { valid: false, reasonCode: "FORMAT", reason: t("tthcErrFormat"), hint: t("tthcHintFormat") };
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return { valid: false, reasonCode: "EMPTY", reason: t("tthcErrEmpty"), hint: t("tthcHintFormat") };
    }
    if (trimmed.length > 200) {
      return { valid: false, reasonCode: "LENGTH", reason: t("tthcErrLength"), hint: t("tthcHintFormat") };
    }
    if (
      trimmed === "." ||
      trimmed === ".." ||
      trimmed.includes("..") ||
      trimmed.includes("/") ||
      trimmed.includes("\\")
    ) {
      return { valid: false, reasonCode: "TRAVERSAL", reason: t("tthcErrTraversal"), hint: t("tthcHintFormat") };
    }
    if (TTHC_WHITESPACE_RE.test(trimmed) || /^\.+$/.test(trimmed) || !PROCEDURE_CODE_OR_SLUG_RE.test(trimmed)) {
      return { valid: false, reasonCode: "FORMAT", reason: t("tthcErrFormat"), hint: t("tthcHintFormat") };
    }
    const kind = TTHC_CODE_LIKE_RE.test(trimmed) ? "code" : "slug";
    return {
      valid: true,
      normalized: trimmed,
      kind,
      length: trimmed.length,
    };
  }

  function inspectDvcqgSourceUrl(raw) {
    if (typeof raw !== "string") {
      return { valid: false, reasonCode: "EMPTY", reason: t("tthcUrlErrEmpty"), hint: t("tthcUrlHintHost") };
    }
    if (ASCII_CONTROL_RE.test(raw)) {
      return { valid: false, reasonCode: "LENGTH_OR_CHARS", reason: t("tthcUrlErrLength"), hint: t("tthcUrlHintHost") };
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return { valid: false, reasonCode: "EMPTY", reason: t("tthcUrlErrEmpty"), hint: t("tthcUrlHintHost") };
    }
    if (trimmed.length > 2048 || TTHC_WHITESPACE_RE.test(trimmed)) {
      return { valid: false, reasonCode: "LENGTH_OR_CHARS", reason: t("tthcUrlErrLength"), hint: t("tthcUrlHintHost") };
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { valid: false, reasonCode: "PARSE", reason: t("tthcUrlErrParse"), hint: t("tthcUrlHintHost") };
    }
    if (parsed.protocol !== "https:") {
      return { valid: false, reasonCode: "SCHEME", reason: t("tthcUrlErrHttps"), hint: t("tthcUrlHintHost") };
    }
    if (parsed.username !== "" || parsed.password !== "") {
      return { valid: false, reasonCode: "USERINFO", reason: t("tthcUrlErrUserinfo"), hint: t("tthcUrlHintHost") };
    }
    if (parsed.port !== "" && parsed.port !== "443") {
      return { valid: false, reasonCode: "PORT", reason: t("tthcUrlErrPort", parsed.port), hint: t("tthcUrlHintHost") };
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== "dichvucong.gov.vn") {
      return { valid: false, reasonCode: "HOST", reason: t("tthcUrlErrHost", host), hint: t("tthcUrlHintHost") };
    }
    const canonicalUrl = parsed.toString();
    if (!canonicalUrl.startsWith(DVCQG_SOURCE_URL_PREFIX)) {
      return { valid: false, reasonCode: "HOST", reason: t("tthcUrlErrHost", host), hint: t("tthcUrlHintHost") };
    }
    const rawParam = parsed.searchParams.get("ma_thu_tuc");
    const procedureCodeParam = rawParam && validateProcedureCodeOrSlug(rawParam).valid ? rawParam.trim() : null;
    return {
      valid: true,
      hostname: host,
      protocol: parsed.protocol,
      canonicalUrl,
      procedureCodeParam,
    };
  }

  function renderTthcCodeInspector() {
    const inputEl = document.getElementById("tthc-code-input");
    const asOfEl = document.getElementById("tthc-as-of-input");
    const levelEl = document.getElementById("tthc-level-select");
    const outEl = document.getElementById("tthc-code-output");
    if (!inputEl || !outEl) return;
    outEl.replaceChildren();

    const res = validateProcedureCodeOrSlug(inputEl.value);
    inputEl.setAttribute("aria-invalid", res.valid ? "false" : "true");

    const asOfRaw = asOfEl ? asOfEl.value.trim() : "";
    const asOfCheck = asOfRaw ? validateIsoDate(asOfRaw, false) : { valid: true };
    if (asOfEl) {
      asOfEl.setAttribute("aria-invalid", asOfCheck.valid ? "false" : "true");
    }

    if (!res.valid) {
      outEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("tthcInvalidTitle")}`),
          el("span", { className: "badge" }, res.reasonCode),
          el("div", { className: "status-banner-detail" }, res.reason),
          res.hint
            ? el("div", { className: "status-banner-detail" }, `${t("uriHintPrefix")} ${res.hint}`)
            : null
        )
      );
      return;
    }

    if (!asOfCheck.valid) {
      outEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("tthcInvalidTitle")}`),
          el("span", { className: "badge" }, "INVALID_AS_OF"),
          el("div", { className: "status-banner-detail" }, t("tthcErrAsOf"))
        )
      );
      return;
    }

    const levelVal = levelEl && ["ministry", "province", "ward"].includes(levelEl.value) ? levelEl.value : "";
    const encodedCode = encodeURIComponent(res.normalized);
    const searchQueryParams = new URLSearchParams({ q: res.normalized });
    if (levelVal) searchQueryParams.set("level", levelVal);
    const detailQuery = asOfRaw ? `?as_of_date=${encodeURIComponent(asOfRaw)}` : "";
    const cliLevelFlag = levelVal ? ` --level ${levelVal}` : "";
    const cliAsOfFlag = asOfRaw ? ` --as-of ${asOfRaw}` : "";

    const snippet = [
      "# REST v1: GET /v1/law/procedures (Search 7,145 DVCQG procedures)",
      `curl -sS "https://api.dos.ai/v1/law/procedures?${searchQueryParams.toString()}" \\`,
      '  -H "Authorization: Bearer ${DOS_API_KEY}"',
      "",
      `# REST v1: GET /v1/law/procedures/${encodedCode} (Full dossier + drift alerts)`,
      `curl -sS "https://api.dos.ai/v1/law/procedures/${encodedCode}${detailQuery}" \\`,
      '  -H "Authorization: Bearer ${DOS_API_KEY}"',
      "",
      "# CLI (7/7 Official CLIs): dos-law-check procedures",
      `dos-law-check procedures --validate-code ${JSON.stringify(res.normalized)} --json`,
      `DOS_API_KEY="$DOS_API_KEY" dos-law-check procedures search ${JSON.stringify(res.normalized)}${cliLevelFlag}`,
      `DOS_API_KEY="$DOS_API_KEY" dos-law-check procedures detail ${JSON.stringify(res.normalized)}${cliAsOfFlag}`,
    ].join("\n");

    const kindLabel = res.kind === "code" ? t("tthcKindCode") : t("tthcKindSlug");
    outEl.append(
      el(
        "div",
        { className: "status-banner status-valid" },
        el("span", { className: "status-banner-title" }, `✓ ${t("tthcValidTitle")}`),
        el("span", { className: "badge badge-free" }, res.kind)
      ),
      el(
        "div",
        { className: "kv-grid" },
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("tthcFieldNormalized")), el("code", {}, res.normalized)),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("tthcFieldKind")), el("span", {}, kindLabel)),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("tthcFieldLength")), el("code", {}, `${res.length} / 200`)),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("tthcFieldAsOf")), el("code", {}, asOfRaw || "today"))
      ),
      el("h4", { className: "gpt-subheading" }, t("tthcSnippetsTitle")),
      makeCopyableCode("tthc-code-snippet-code", snippet, `${t("copyBtn")} ${t("tthcSnippetsTitle")}`)
    );
  }

  function renderTthcUrlInspector() {
    const inputEl = document.getElementById("tthc-url-input");
    const outEl = document.getElementById("tthc-url-output");
    if (!inputEl || !outEl) return;
    outEl.replaceChildren();

    const res = inspectDvcqgSourceUrl(inputEl.value);
    inputEl.setAttribute("aria-invalid", res.valid ? "false" : "true");

    if (!res.valid) {
      outEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("tthcUrlInvalidTitle")}`),
          el("span", { className: "badge" }, res.reasonCode),
          el("div", { className: "status-banner-detail" }, res.reason),
          res.hint
            ? el("div", { className: "status-banner-detail" }, `${t("uriHintPrefix")} ${res.hint}`)
            : null
        )
      );
      return;
    }

    outEl.append(
      el(
        "div",
        { className: "status-banner status-valid" },
        el("span", { className: "status-banner-title" }, `✓ ${t("tthcUrlValidTitle")}`),
        el("span", { className: "badge badge-free" }, "dichvucong.gov.vn")
      ),
      el(
        "div",
        { className: "kv-grid" },
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("tthcUrlFieldHost")), el("code", {}, res.hostname)),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("tthcUrlFieldProtocol")), el("code", {}, res.protocol)),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("tthcUrlFieldCodeParam")), el("code", {}, res.procedureCodeParam || t("tthcUrlNoneParam"))),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("tthcUrlFieldCanonical")), el("code", {}, res.canonicalUrl))
      )
    );
  }

  function renderTthcInspector() {
    renderTthcCodeInspector();
    renderTthcUrlInspector();
  }

  // --- Interactive Playground 1d: Offline Corporate Legal Playbook & Citation Checker ---
  const CONTRACT_PLAYBOOK_SAMPLES = Object.freeze({
    nda: "The Receiving Party shall keep all Confidential Information strictly confidential for an indefinite period under Civil Code 91/2015/QH13 and shall not disclose it to any third party for any reason.",
    saas: "Provider delivers the Software as a Service (SaaS) platform on an 'as-is' basis. Customer's liability shall be unlimited for all indirect and consequential damages. Provider may unilaterally modify pricing and terms at any time without notice, and this subscription shall automatically renew for successive 12-month terms.",
    game: "Licensor grants Publisher a perpetual, irrevocable, worldwide license with an unrestricted right to sublicense through multiple tiers without consent for mobile game publishing and in-app purchases in Vietnam under Decree 72/2013/NĐ-CP.",
    fct: "All royalty fees and cross-border payments under this Agreement are strictly net of all taxes and free and clear of any withholding tax. The Vietnamese buyer shall gross up all payments and bear 100% of Foreign Contractor Tax (103/2014/TT-BTC).",
    pdpa: "Vendor will process customer personal data and transfer personal data outside Vietnam to offshore servers in Singapore in accordance with Decree 13/2023/NĐ-CP. Vendor will notify Customer of security incidents on a commercially reasonable efforts basis.",
    ip: "Contractor develops custom source code and software development deliverables for Company and hereby assigns all intellectual property and waives all moral rights under Vietnam IP Law 50/2005/QH11 and Law 07/2022/QH15.",
    penalty: "In the event of any breach, the breaching party shall pay liquidated damages equal to 15% of the contract value under Commercial Law 36/2005/QH11. All fees are net of all taxes and free and clear of any withholding tax. Any dispute shall be submitted exclusively to the courts of Singapore.",
  });

  const KNOWN_STATUTE_URIS = Object.freeze({
    "91/2015/QH13": { uri: "vn/bl/2015/91-2015-qh13", effectiveFrom: "2017-01-01", vi: "Bộ luật Dân sự 2015", en: "Civil Code 2015" },
    "45/2019/QH14": { uri: "vn/bl/2019/45-2019-qh14", effectiveFrom: "2021-01-01", vi: "Bộ luật Lao động 2019", en: "Labor Code 2019" },
    "92/2015/QH13": { uri: "vn/bl/2015/92-2015-qh13", effectiveFrom: "2016-07-01", vi: "Bộ luật Tố tụng dân sự 2015", en: "Civil Procedure Code 2015" },
    "100/2015/QH13": { uri: "vn/bl/2015/100-2015-qh13", effectiveFrom: "2018-01-01", vi: "Bộ luật Hình sự 2015", en: "Criminal Code 2015" },
    "95/2015/QH13": { uri: "vn/bl/2015/95-2015-qh13", effectiveFrom: "2017-07-01", vi: "Bộ luật Hàng hải Việt Nam 2015", en: "Maritime Code 2015" },
    "36/2005/QH11": { uri: "vn/luat/2005/36-2005-qh11", effectiveFrom: "2006-01-01", vi: "Luật Thương mại 2005", en: "Commercial Law 2005" },
    "50/2005/QH11": { uri: "vn/luat/2005/50-2005-qh11", effectiveFrom: "2006-07-01", vi: "Luật Sở hữu trí tuệ 2005", en: "Law on Intellectual Property 2005" },
    "07/2022/QH15": { uri: "vn/luat/2022/07-2022-qh15", effectiveFrom: "2023-01-01", vi: "Luật sửa đổi Luật Sở hữu trí tuệ 2022", en: "Law 07/2022/QH15 amending IP Law" },
    "54/2010/QH12": { uri: "vn/luat/2010/54-2010-qh12", effectiveFrom: "2011-01-01", vi: "Luật Trọng tài thương mại 2010", en: "Law on Commercial Arbitration 2010" },
    "91/2025/QH15": { uri: "vn/luat/2025/91-2025-qh15", effectiveFrom: "2026-01-01", vi: "Luật Bảo vệ dữ liệu cá nhân 2025 (hiệu lực 01/01/2026)", en: "Personal Data Protection Law 2025 (effective 2026-01-01)" },
    "356/2025/NĐ-CP": { uri: "vn/nd/2025/356-nd-cp", effectiveFrom: "2026-01-01", vi: "Nghị định 356/2025/NĐ-CP hướng dẫn Luật BVDLCN (hiệu lực 01/01/2026)", en: "Decree 356/2025/ND-CP guiding PDPA (effective 2026-01-01)" },
    "13/2023/NĐ-CP": {
      uri: "vn/nd/2023/13-nd-cp",
      effectiveFrom: "2023-07-01",
      vi: "Nghị định 13/2023/NĐ-CP — Đã bị thay thế bởi Luật 91/2025/QH15 & NĐ 356/2025/NĐ-CP từ 01/01/2026",
      en: "Decree 13/2023/ND-CP — Superseded by Law 91/2025/QH15 & Decree 356/2025/ND-CP from 2026-01-01",
      supersededFrom: "2026-01-01",
      replacedBy: "91/2025/QH15 & 356/2025/NĐ-CP",
      replacedByUri: "vn/luat/2025/91-2025-qh15",
    },
    "147/2024/NĐ-CP": { uri: "vn/nd/2024/147-nd-cp", effectiveFrom: "2024-12-25", vi: "Nghị định 147/2024/NĐ-CP về dịch vụ Internet & trò chơi điện tử trên mạng", en: "Decree 147/2024/ND-CP on Internet services & online games" },
    "72/2013/NĐ-CP": {
      uri: "vn/nd/2013/72-nd-cp",
      effectiveFrom: "2013-09-01",
      vi: "Nghị định 72/2013/NĐ-CP — Đã bị thay thế bởi Nghị định 147/2024/NĐ-CP từ 25/12/2024",
      en: "Decree 72/2013/ND-CP — Superseded by Decree 147/2024/ND-CP from 2024-12-25",
      supersededFrom: "2024-12-25",
      replacedBy: "147/2024/NĐ-CP",
      replacedByUri: "vn/nd/2024/147-nd-cp",
    },
    "103/2014/TT-BTC": { uri: "vn/tt/2014/103-2014-tt-btc", effectiveFrom: "2014-10-01", vi: "Thông tư 103/2014/TT-BTC về Thuế nhà thầu nước ngoài (FCT)", en: "Circular 103/2014/TT-BTC on Foreign Contractor Tax (FCT)" },
  });

  const CONTRACT_PLAYBOOK_RULES = Object.freeze([
    {
      id: "nda-perpetual-or-missing-return",
      category: "nda",
      severity: "medium",
      title: {
        vi: "NDA: Thiếu nghĩa vụ hoàn trả hoặc tiêu hủy thông tin mật khi chấm dứt",
        en: "NDA: Missing return or secure destruction obligation for Confidential Information",
      },
      match: {
        any_phrases: ["confidential information", "non-disclosure", "thông tin mật", "bảo mật thông tin", "thỏa thuận bảo mật"],
        unless_any_phrases: ["return or destroy", "return or securely destroy", "return and destroy", "destroy all copies", "hoàn trả hoặc tiêu hủy", "hoàn trả và tiêu hủy", "tiêu hủy toàn bộ bản sao"],
      },
      risk_summary: {
        vi: "Điều khoản bảo mật chưa quy định nghĩa vụ hoàn trả hoặc tiêu hủy bản sao thông tin mật (kèm xác nhận bằng văn bản) khi chấm dứt hợp đồng.",
        en: "The confidentiality clause lacks an explicit obligation to return or securely destroy all copies of Confidential Information (with written certification) upon termination.",
      },
      redline_suggestion: {
        vi: "Trong vòng 15 ngày kể từ khi chấm dứt Hợp đồng, Bên Tiếp Nhận phải hoàn trả hoặc tiêu hủy an toàn toàn bộ Thông Tin Mật và gửi văn bản xác nhận. Nghĩa vụ bảo mật có hiệu lực 03 năm sau khi chấm dứt (riêng bí mật kinh doanh bảo mật chừng nào còn là bí mật kinh doanh).",
        en: "Within fifteen (15) days of termination, Receiving Party shall promptly return or securely destroy all Confidential Information and certify compliance in writing. Confidentiality obligations survive for three (3) years post-termination (and for trade secrets, so long as they remain trade secrets).",
      },
      statutory_refs: [{ doc_number: "91/2015/QH13", article: "Điều 387", canonical_uri: "vn/bl/2015/91-2015-qh13" }],
    },
    {
      id: "nda-missing-standard-exclusions",
      category: "nda",
      severity: "medium",
      title: {
        vi: "NDA: Thiếu các trường hợp loại trừ bảo mật tiêu chuẩn & tiết lộ theo yêu cầu cơ quan nhà nước",
        en: "NDA: Missing standard confidentiality exclusions & compelled legal disclosure carve-out",
      },
      match: {
        any_phrases: ["confidential information", "non-disclosure", "thông tin mật", "nghĩa vụ bảo mật", "thỏa thuận bảo mật"],
        unless_any_phrases: ["public domain", "publicly available", "independently developed", "required by law", "compelled by law", "court order", "phổ biến công khai", "độc lập phát triển", "yêu cầu của cơ quan nhà nước"],
      },
      risk_summary: {
        vi: "Thiếu ngoại lệ tiêu chuẩn khiến Bên Tiếp Nhận có nguy cơ vi phạm hợp đồng ngay cả khi thông tin đã công khai hợp pháp hoặc phải cung cấp theo lệnh tòa án/cơ quan quản lý.",
        en: "Omitting standard carve-outs exposes the Receiving Party to breach even when information is lawfully public, independently developed, or compelled by court/regulatory order.",
      },
      redline_suggestion: {
        vi: "Thông Tin Mật không bao gồm thông tin: (a) đã phổ biến công khai không do lỗi vi phạm; (b) đã biết hợp pháp trước đó; (c) độc lập phát triển; hoặc (d) phải tiết lộ theo quy định pháp luật/lệnh cơ quan có thẩm quyền (có thông báo trước nếu pháp luật cho phép).",
        en: "Confidential Information excludes information that: (a) becomes publicly available without breach; (b) was lawfully known prior to disclosure; (c) is independently developed; or (d) is required to be disclosed by law or court/regulatory order with prompt prior notice where legally permitted.",
      },
      statutory_refs: [{ doc_number: "91/2015/QH13", article: "Điều 387", canonical_uri: "vn/bl/2015/91-2015-qh13" }],
    },
    {
      id: "saas-unlimited-liability",
      category: "saas",
      severity: "high",
      sentence_scoped: true,
      title: {
        vi: "SaaS: Trách nhiệm bồi thường không giới hạn hoặc bao gồm thiệt hại gián tiếp",
        en: "SaaS: Unlimited liability or uncapped consequential/indirect damages exposure",
      },
      match: {
        any_phrases: ["unlimited liability", "uncapped liability", "liability shall be unlimited", "liability is unlimited", "no cap on liability", "all indirect/consequential damages", "all indirect and consequential damages", "trách nhiệm không giới hạn", "bồi thường không giới hạn", "không giới hạn trách nhiệm", "bồi thường toàn bộ thiệt hại gián tiếp", "chịu trách nhiệm đối với thiệt hại gián tiếp"],
        unless_any_phrases: ["aggregate liability shall not exceed", "total liability shall not exceed", "liability is capped at", "excluding indirect", "excluding all indirect", "excluding any indirect", "excludes all indirect", "excludes any indirect", "not be liable for indirect", "not be liable for all indirect", "not be liable for any indirect", "no liability for indirect", "tổng trách nhiệm bồi thường không vượt quá", "trách nhiệm bồi thường tích lũy của mỗi bên không vượt quá", "không vượt quá tổng phí dịch vụ", "giới hạn trách nhiệm tối đa bằng", "không bên nào chịu trách nhiệm", "không chịu trách nhiệm đối với thiệt hại gián tiếp", "không phải chịu trách nhiệm đối với thiệt hại gián tiếp", "loại trừ thiệt hại gián tiếp"],
      },
      risk_summary: {
        vi: "Điều khoản áp đặt trách nhiệm bồi thường không giới hạn hoặc yêu cầu bồi thường thiệt hại gián tiếp/mất lợi nhuận, vượt xa giá trị hợp đồng SaaS.",
        en: "The clause imposes unlimited liability or uncapped indirect/consequential damages and lost profits disproportionate to SaaS contract value.",
      },
      redline_suggestion: {
        vi: "Ngoại trừ hành vi cố ý, gian lận hoặc nghĩa vụ không thể giới hạn theo luật định, tổng trách nhiệm bồi thường tích lũy của mỗi Bên không vượt quá tổng phí dịch vụ đã thanh toán trong 12 tháng liền kề, và loại trừ thiệt hại gián tiếp hoặc mất lợi nhuận.",
        en: "Except for willful misconduct, fraud, or mandatory statutory liabilities, each party's aggregate cumulative liability shall not exceed total fees paid or payable in the preceding twelve (12) months, excluding indirect or consequential damages and lost profits.",
      },
      statutory_refs: [{ doc_number: "36/2005/QH11", article: "Điều 302", canonical_uri: "vn/luat/2005/36-2005-qh11" }],
    },
    {
      id: "saas-unilateral-terms-modification",
      category: "saas",
      severity: "medium",
      title: {
        vi: "SaaS: Quyền sửa đổi điều khoản hoặc thay đổi giá đơn phương không báo trước",
        en: "SaaS: Unilateral amendment of terms or pricing without advance notice and mutual agreement",
      },
      match: {
        any_phrases: ["sole discretion without notice", "modify these terms at any time without notice", "unilaterally modify pricing", "modify pricing and terms at any time without notice", "đơn phương thay đổi giá", "sửa đổi điều khoản bất kỳ lúc nào mà không cần thông báo"],
        unless_any_phrases: ["mutual written agreement", "được hai bên xác nhận bằng văn bản", "sửa đổi theo thỏa thuận bằng văn bản"],
      },
      risk_summary: {
        vi: "Nhà cung cấp có quyền thay đổi giá hoặc điều khoản đơn phương mà không báo trước và không có sự đồng ý bằng văn bản, gây rủi ro ngân sách.",
        en: "Unilateral pricing or terms modification without advance notice and mutual written agreement creates budget surprise and operational risk.",
      },
      redline_suggestion: {
        vi: "Mọi thay đổi trọng yếu về điều khoản hoặc biểu phí chỉ áp dụng cho kỳ gia hạn tiếp theo sau khi thông báo bằng văn bản trước ít nhất 60 ngày và được hai Bên xác nhận bằng văn bản.",
        en: "Any material modification to terms or pricing applies only to subsequent renewal terms upon at least sixty (60) days' prior written notice and mutual written agreement.",
      },
      statutory_refs: [{ doc_number: "91/2015/QH13", article: "Điều 421", canonical_uri: "vn/bl/2015/91-2015-qh13" }],
    },
    {
      id: "saas-auto-renewal",
      category: "saas",
      severity: "medium",
      title: {
        vi: "SaaS: Tự động gia hạn chu kỳ mới không có quyền từ chối gia hạn rõ ràng",
        en: "SaaS: Silent auto-renewal without clear advance opt-out notice",
      },
      match: {
        any_phrases: ["automatically renew", "automatically renews", "auto-renew", "auto-renewal", "tự động gia hạn", "gia hạn tự động"],
        unless_any_phrases: ["not auto-renew", "not automatically renew", "not be automatically renewed", "không tự động gia hạn", "opt-out", "opt out", "non-renewal", "từ chối gia hạn"],
      },
      risk_summary: {
        vi: "Điều khoản tự động gia hạn không có thời hạn thông báo từ chối gia hạn rõ ràng (tối thiểu 30–60 ngày), gây rủi ro khóa chặt nhà cung cấp.",
        en: "Silent auto-renewal without a clear advance opt-out notice window (30–60 days) creates vendor lock-in and unintended recurring commitment risk.",
      },
      redline_suggestion: {
        vi: "Hợp đồng không tự động gia hạn, hoặc Khách hàng có quyền gửi thông báo từ chối gia hạn trước ít nhất 30 ngày so với ngày hết hạn mà không chịu phí phạt.",
        en: "This Agreement shall not auto-renew without Customer's written confirmation (or Customer may opt out with at least 30 days' written notice prior to expiry without penalty).",
      },
      statutory_refs: [{ doc_number: "91/2015/QH13", article: "Điều 421", canonical_uri: "vn/bl/2015/91-2015-qh13" }],
    },
    {
      id: "saas-missing-data-export-sla",
      category: "saas",
      severity: "medium",
      title: {
        vi: "SaaS: Thiếu cam kết SLA uptime & quyền trích xuất dữ liệu khi chấm dứt hợp đồng",
        en: "SaaS: Missing SLA uptime remedies & post-termination customer data export window",
      },
      match: {
        any_phrases: ["software as a service", "saas", "cloud service", "subscription service", "dịch vụ phần mềm", "dịch vụ điện toán đám mây"],
        unless_any_phrases: ["data export", "export all customer data", "service level agreement", "uptime", "trích xuất dữ liệu", "cam kết chất lượng dịch vụ"],
      },
      risk_summary: {
        vi: "Hợp đồng SaaS/đám mây thiếu cam kết uptime SLA và thời hạn trích xuất dữ liệu khách hàng (CSV/JSON) khi chấm dứt, gây rủi ro mất dữ liệu và gián đoạn vận hành.",
        en: "The SaaS/cloud contract omits uptime SLA commitments and a post-termination customer data export window (CSV/JSON), creating data-loss and outage risk.",
      },
      redline_suggestion: {
        vi: "Nhà cung cấp cam kết SLA uptime tối thiểu 99,9%/tháng kèm khấu trừ phí dịch vụ và duy trì quyền trích xuất toàn bộ Dữ liệu Khách hàng ở định dạng mở (CSV/JSON) trong 30 ngày sau khi chấm dứt mà không thu thêm phí.",
        en: "Provider commits to a minimum 99.9% monthly uptime SLA with service credits and shall enable Customer to export all Customer Data in CSV/JSON format for 30 days post-termination at no additional charge.",
      },
      statutory_refs: [{ doc_number: "91/2015/QH13", article: "Điều 513", canonical_uri: "vn/bl/2015/91-2015-qh13" }],
    },
    {
      id: "game-local-licensing-compliance",
      category: "cross_border_licensing",
      severity: "high",
      title: {
        vi: "Game & Cấp phép xuyên biên giới: Thiếu điều khoản tuân thủ giấy phép G1/G2/G3/G4 (NĐ 147/2024/NĐ-CP)",
        en: "Game / Cross-border Publishing: Missing Vietnam G1/G2/G3/G4 licensing compliance (Decree 147/2024/ND-CP)",
      },
      match: {
        any_phrases: ["game publishing", "online game", "video game", "mobile game", "in-app purchase", "phát hành game", "trò chơi điện tử trên mạng", "phát hành trò chơi"],
        unless_any_phrases: ["g1 license", "giấy phép g1", "g1/g2/g3/g4", "147/2024/nđ-cp", "147/2024/nd-cp", "phê duyệt nội dung kịch bản", "local publishing license"],
      },
      risk_summary: {
        vi: "Hợp đồng phát hành game tại Việt Nam chưa phân định trách nhiệm xin giấy phép G1/G2/G3/G4, phê duyệt nội dung kịch bản và tuân thủ Nghị định 147/2024/NĐ-CP (thay thế NĐ 72/2013/NĐ-CP).",
        en: "The Vietnam game publishing clause fails to allocate G1/G2/G3/G4 licensing, script/content approval, and local payment compliance under Decree 147/2024/ND-CP (superseding Decree 72/2013/ND-CP).",
      },
      redline_suggestion: {
        vi: "Việc phát hành Trò chơi tại Việt Nam phụ thuộc vào việc hoàn tất giấy phép G1/G2/G3/G4 và quyết định phê duyệt nội dung kịch bản theo Nghị định 147/2024/NĐ-CP; nếu không được cấp phép dù đã nỗ lực hợp lý, Bên Phát Hành được quyền chấm dứt và hoàn trả khoản MG chưa khấu trừ.",
        en: "Commercial launch in Vietnam is conditioned upon obtaining required G1/G2/G3/G4 licenses and content approvals under Decree 147/2024/ND-CP; if approval cannot be obtained despite diligent efforts, Publisher may terminate with a pro-rata refund of unrecouped Minimum Guarantee (MG).",
      },
      statutory_refs: [{ doc_number: "147/2024/NĐ-CP", article: "", canonical_uri: "vn/nd/2024/147-nd-cp" }],
    },
    {
      id: "cross-border-broad-sublicense-territory",
      category: "cross_border_licensing",
      severity: "medium",
      title: {
        vi: "Cấp phép xuyên biên giới: Quyền cấp phép lại (sublicense) vô thời hạn hoặc không kiểm soát lãnh thổ",
        en: "Cross-border Licensing: Perpetual/irrevocable sublicense or unrestricted territory grant",
      },
      match: {
        any_phrases: ["perpetual, irrevocable, worldwide", "unrestricted right to sublicense", "sublicense through multiple tiers without consent", "cấp phép lại không cần sự đồng ý", "quyền sử dụng vĩnh viễn không thể hủy ngang"],
        unless_any_phrases: ["prior written consent of licensor", "limited to the territory", "sự đồng ý trước bằng văn bản của bên cấp phép", "trong phạm vi lãnh thổ"],
      },
      risk_summary: {
        vi: "Phạm vi cấp phép vĩnh viễn, không thể hủy ngang hoặc cấp phép lại nhiều tầng không cần chấp thuận làm mất kiểm soát tài sản phần mềm/IP xuyên biên giới.",
        en: "A perpetual, irrevocable, worldwide grant or unrestricted multi-tier sublicensing right without Licensor consent risks permanent loss of control over software/game IP.",
      },
      redline_suggestion: {
        vi: "Quyền sử dụng được cấp có thời hạn theo Thời hạn Hợp đồng, giới hạn trong Lãnh thổ đã thỏa thuận và không được cấp phép lại cho bên thứ ba nếu không có sự đồng ý trước bằng văn bản của Bên Cấp Phép.",
        en: "The license granted is limited to the Term and agreed Territory and is non-transferable and non-sublicensable without Licensor's prior written consent.",
      },
      statutory_refs: [{ doc_number: "50/2005/QH11", article: "Điều 47", canonical_uri: "vn/luat/2005/50-2005-qh11" }],
    },
    {
      id: "fct-gross-up-net-of-tax",
      category: "fct_tax",
      severity: "high",
      title: {
        vi: "Thuế nhà thầu (FCT): Điều khoản 'net of tax' / gross-up đẩy toàn bộ thuế nhà thầu sang bên Việt Nam",
        en: "FCT Withholding Tax: 'Net of all taxes' / mandatory gross-up shifting Vietnam FCT to local payer",
      },
      match: {
        any_phrases: ["net of all taxes", "net of tax", "net of taxes", "net-of-tax", "free and clear of any withholding", "gross up", "gross-up", "exclusive of withholding tax", "không khấu trừ bất kỳ khoản thuế nào", "bên mua chịu toàn bộ thuế nhà thầu", "chưa bao gồm thuế nhà thầu"],
        unless_any_phrases: ["inclusive of foreign contractor tax", "withhold and remit vietnam fct", "no obligation to gross up", "shall not gross up", "not be required to gross up", "no gross-up", "đã bao gồm thuế nhà thầu", "khấu trừ thuế nhà thầu theo quy định"],
      },
      risk_summary: {
        vi: "Điều khoản net-of-tax / gross-up buộc doanh nghiệp Việt Nam tự tính quy đổi và gánh toàn bộ Thuế nhà thầu nước ngoài (GTGT + TNDN theo Thông tư 103/2014/TT-BTC), tăng chi phí thực tế ~5% đến >11%.",
        en: "A 'net of taxes' or gross-up clause shifts Vietnam Foreign Contractor Tax (VAT + CIT under Circular 103/2014/TT-BTC) onto the Vietnamese payer, increasing effective cost by ~5% to >11%.",
      },
      redline_suggestion: {
        vi: "Giá trị Hợp đồng đã bao gồm Thuế nhà thầu nước ngoài (FCT). Bên Việt Nam được quyền khấu trừ, kê khai và nộp thay FCT theo quy định từ khoản thanh toán và cung cấp chứng từ nộp thuế trong 15 ngày làm việc để đối tác khấu trừ thuế nước ngoài / áp dụng DTA.",
        en: "All fees are inclusive of Vietnam Foreign Contractor Tax (FCT), if applicable. The Vietnamese payer shall withhold and remit applicable FCT from payments and furnish official tax payment receipts within 15 business days for foreign tax credit or DTA relief.",
      },
      statutory_refs: [{ doc_number: "103/2014/TT-BTC", article: "", canonical_uri: "vn/tt/2014/103-2014-tt-btc" }],
    },
    {
      id: "fct-missing-tax-allocation-certificate",
      category: "fct_tax",
      severity: "medium",
      title: {
        vi: "Thuế nhà thầu (FCT): Hợp đồng xuyên biên giới thiếu phân bổ FCT & chứng từ khấu trừ thuế",
        en: "FCT Withholding Tax: Cross-border payment clause missing FCT allocation & tax receipt delivery",
      },
      match: {
        any_phrases: ["foreign contractor", "withholding tax", "royalty fee", "royalty fees", "cross-border payment", "cross-border payments", "thuế nhà thầu", "nhà thầu nước ngoài", "thanh toán ra nước ngoài"],
        unless_any_phrases: ["tax receipt", "tax receipts", "tax remittance receipts", "withholding tax certificate", "double taxation", "dta forms", "dta relief", "chứng từ nộp thuế", "chứng từ nộp ngân sách", "hiệp định tránh đánh thuế hai lần"],
      },
      risk_summary: {
        vi: "Điều khoản thanh toán xuyên biên giới chưa quy định tách giá trị phần mềm/dịch vụ, bàn giao chứng từ nộp thuế và phối hợp hồ sơ DTA, dễ gây tranh chấp khi quyết toán thuế.",
        en: "The cross-border payment clause omits software-vs-service fee itemization, official tax receipt delivery, and DTA documentation cooperation.",
      },
      redline_suggestion: {
        vi: "Các Bên tách riêng trên Hợp đồng và hóa đơn giá trị phần mềm/bản quyền và dịch vụ hỗ trợ kỹ thuật; Bên khấu trừ FCT cung cấp chứng từ nộp ngân sách trong 15 ngày làm việc và Nhà cung cấp cung cấp TRC khi áp dụng DTA.",
        en: "The parties shall itemize software/royalty fees separately from technical support services on invoices; the withholding party shall furnish official tax remittance receipts within 15 business days and Vendor shall provide a TRC for DTA relief.",
      },
      statutory_refs: [{ doc_number: "103/2014/TT-BTC", article: "", canonical_uri: "vn/tt/2014/103-2014-tt-btc" }],
    },
    {
      id: "pdpa-cross-border-transfer-tia",
      category: "pdpa",
      severity: "high",
      title: {
        vi: "PDPA (Luật 91/2025/QH15 & NĐ 356/2025/NĐ-CP): Chuyển dữ liệu cá nhân ra nước ngoài thiếu Hồ sơ đánh giá tác động (TIA)",
        en: "PDPA (Law 91/2025/QH15 & Decree 356/2025/ND-CP): Cross-border personal data transfer missing TIA dossier safeguard",
      },
      match: {
        any_phrases: ["transfer personal data outside vietnam", "transfer personal data overseas", "cross-border transfer of personal data", "offshore server", "offshore servers", "overseas data center", "chuyển dữ liệu cá nhân ra nước ngoài", "dữ liệu cá nhân ra khỏi việt nam", "máy chủ đặt tại nước ngoài"],
        unless_any_phrases: ["transfer impact assessment", "impact assessment dossier", "hồ sơ đánh giá tác động chuyển dữ liệu", "đánh giá tác động chuyển dữ liệu cá nhân ra nước ngoài"],
      },
      risk_summary: {
        vi: "Điều khoản cho phép chuyển dữ liệu cá nhân ra nước ngoài nhưng không phân công lập và gửi Hồ sơ đánh giá tác động (TIA) theo Luật 91/2025/QH15 & Nghị định 356/2025/NĐ-CP (hiệu lực từ 01/01/2026, thay thế NĐ 13/2023/NĐ-CP).",
        en: "The clause transfers personal data outside Vietnam without allocating preparation and filing of the Outbound Transfer Impact Assessment (TIA) dossier under Law 91/2025/QH15 & Decree 356/2025/ND-CP (effective 2026-01-01, superseding Decree 13/2023/ND-CP).",
      },
      redline_suggestion: {
        vi: "Đối với mọi hoạt động chuyển Dữ liệu cá nhân ra khỏi lãnh thổ Việt Nam, các Bên phối hợp lập, lưu giữ và gửi Hồ sơ đánh giá tác động chuyển dữ liệu cá nhân ra nước ngoài (TIA) trong thời hạn luật định theo Luật 91/2025/QH15 và Nghị định 356/2025/NĐ-CP.",
        en: "For any outbound transfer of personal data from Vietnam, the parties shall prepare, maintain, and file the Outbound Transfer Impact Assessment (TIA) dossier within the statutory deadline under Law 91/2025/QH15 and Decree 356/2025/ND-CP.",
      },
      statutory_refs: [
        { doc_number: "91/2025/QH15", article: "", canonical_uri: "vn/luat/2025/91-2025-qh15" },
        { doc_number: "356/2025/NĐ-CP", article: "", canonical_uri: "vn/nd/2025/356-nd-cp" },
      ],
    },
    {
      id: "pdpa-breach-notification-72h",
      category: "pdpa",
      severity: "high",
      title: {
        vi: "PDPA (Luật 91/2025/QH15 & NĐ 356/2025/NĐ-CP): Điều khoản dữ liệu cá nhân thiếu nghĩa vụ thông báo sự cố trong 72 giờ",
        en: "PDPA (Law 91/2025/QH15 & Decree 356/2025/ND-CP): Personal data clause missing 72-hour breach notification safeguard",
      },
      match: {
        any_phrases: ["personal data", "data processing", "data processor", "dữ liệu cá nhân", "xử lý dữ liệu cá nhân", "bảo vệ dữ liệu cá nhân"],
        unless_any_phrases: ["within 24 hours", "within 48 hours", "within 72 hours", "twenty-four (24) hours", "seventy-two (72) hours", "72-hour", "trong 24 giờ", "trong 48 giờ", "trong 72 giờ", "không quá 24 giờ", "không quá 48 giờ", "không quá 72 giờ", "trong thời hạn 72 giờ"],
      },
      risk_summary: {
        vi: "Luật 91/2025/QH15 & NĐ 356/2025/NĐ-CP yêu cầu thông báo vi phạm bảo vệ dữ liệu cá nhân trong 72 giờ; nếu hợp đồng không buộc Bên Xử lý thông báo trong 24–48 giờ thì Bên Kiểm soát sẽ quá hạn luật định.",
        en: "Law 91/2025/QH15 & Decree 356/2025/ND-CP require regulatory breach notification within 72 hours; without a 24–48 hour vendor notice deadline, the Controller risks statutory non-compliance.",
      },
      redline_suggestion: {
        vi: "Khi phát hiện sự cố hoặc vi phạm Dữ liệu cá nhân, Bên Xử lý dữ liệu phải thông báo bằng văn bản cho Bên Kiểm soát trong vòng không quá 24 giờ để kịp thời thực hiện nghĩa vụ thông báo 72 giờ theo Luật 91/2025/QH15 & Nghị định 356/2025/NĐ-CP.",
        en: "Upon becoming aware of any Personal Data Breach, Data Processor shall notify Data Controller in writing within twenty-four (24) hours to enable compliance with the mandatory 72-hour regulatory notification window under Law 91/2025/QH15 & Decree 356/2025/ND-CP.",
      },
      statutory_refs: [
        { doc_number: "91/2025/QH15", article: "", canonical_uri: "vn/luat/2025/91-2025-qh15" },
        { doc_number: "356/2025/NĐ-CP", article: "", canonical_uri: "vn/nd/2025/356-nd-cp" },
      ],
    },
    {
      id: "ip-moral-rights-waiver-unenforceable",
      category: "ip_ownership",
      severity: "medium",
      title: {
        vi: "Sở hữu trí tuệ: Chuyển nhượng/từ bỏ toàn bộ quyền nhân thân có rủi ro vô hiệu tại Việt Nam",
        en: "IP Ownership: Blanket assignment/waiver of moral rights may be unenforceable under Vietnam IP Law",
      },
      match: {
        any_phrases: ["waive all moral rights", "waives all moral rights", "waive any moral rights", "assign all moral rights", "transfer of moral rights", "từ bỏ toàn bộ quyền nhân thân", "chuyển nhượng toàn bộ quyền nhân thân"],
        unless_any_phrases: ["to the fullest extent permitted by applicable law", "right to name the work", "trong phạm vi tối đa pháp luật cho phép", "quyền đặt tên cho tác phẩm"],
      },
      risk_summary: {
        vi: "Theo Điều 19 & Điều 45 Luật Sở hữu trí tuệ Việt Nam, phần lớn quyền nhân thân không thể chuyển nhượng (ngoại trừ quyền đặt tên tác phẩm theo thỏa thuận). Điều khoản từ bỏ tuyệt đối kiểu US/UK dễ bị vô hiệu từng phần.",
        en: "Under Articles 19 & 45 of Vietnam's IP Law, most author moral rights are non-transferable (except the right to name the work by agreement); US/UK-style blanket waivers may be partially unenforceable.",
      },
      redline_suggestion: {
        vi: "Bên Thực Hiện chuyển nhượng toàn bộ quyền tài sản và quyền công bố tác phẩm; đối với quyền nhân thân theo Luật SHTT Việt Nam, trong phạm vi tối đa pháp luật cho phép, tác giả chuyển giao quyền đặt tên tác phẩm và đồng ý trước cho Công Ty chỉnh sửa, cập nhật mà không phương hại danh dự tác giả.",
        en: "Contractor assigns all economic and publication rights; regarding moral rights under Vietnam IP Law, to the fullest extent permitted by applicable law, Contractor transfers the right to name the work and grants prior consent for modifications without prejudicing author honor.",
      },
      statutory_refs: [{ doc_number: "50/2005/QH11", article: "Điều 19", canonical_uri: "vn/luat/2005/50-2005-qh11" }],
    },
    {
      id: "ip-background-foreground-blur",
      category: "ip_ownership",
      severity: "high",
      title: {
        vi: "Sở hữu trí tuệ: Thiếu tách bạch Background IP (SHTT sẵn có) và Foreground IP (Sản phẩm bàn giao)",
        en: "IP Ownership: Missing separation between Background IP and Foreground IP / Deliverables",
      },
      match: {
        any_phrases: ["intellectual property", "work made for hire", "source code", "software development", "quyền sở hữu trí tuệ", "mã nguồn", "phát triển phần mềm", "sản phẩm bàn giao"],
        unless_any_phrases: ["background ip", "background intellectual property", "pre-existing ip", "sở hữu trí tuệ sẵn có", "tài sản trí tuệ nền"],
      },
      risk_summary: {
        vi: "Không tách bạch Background IP với Foreground IP dễ dẫn đến tranh chấp quyền sở hữu SDK/thư viện dùng chung hoặc thiếu giấy phép vĩnh viễn cho phần Background IP tích hợp.",
        en: "Failing to separate Background (pre-existing) IP from Foreground IP/Deliverables creates ownership disputes over reusable SDKs/frameworks or leaves the buyer without a perpetual embedded license.",
      },
      redline_suggestion: {
        vi: "Mỗi Bên giữ quyền sở hữu Background IP của mình; toàn bộ Foreground IP phát triển theo Hợp đồng thuộc sở hữu Khách hàng sau khi thanh toán, kèm giấy phép vĩnh viễn, không trả phí đối với Background IP tích hợp trong Sản phẩm bàn giao.",
        en: "Each party retains sole ownership of its Background IP; all custom Foreground IP vests exclusively in Customer upon full payment, with a perpetual, royalty-free license to any Provider Background IP embedded in Deliverables.",
      },
      statutory_refs: [{ doc_number: "07/2022/QH15", article: "", canonical_uri: "vn/luat/2022/07-2022-qh15" }],
    },
    {
      id: "gov-law-foreign-mandatory-vn-override",
      category: "governing_law_arbitration",
      severity: "high",
      title: {
        vi: "Luật áp dụng & Giải quyết tranh chấp: Chọn tòa án nước ngoài gây khó khăn công nhận và thi hành tại Việt Nam",
        en: "Governing Law & Dispute Resolution: Foreign court jurisdiction risks unenforceability in Vietnam",
      },
      match: {
        any_phrases: ["courts of singapore", "singapore courts", "courts of england", "courts of delaware", "courts of california", "courts of new york", "courts of hong kong", "foreign court", "tòa án singapore", "tòa án tại singapore", "tòa án nước ngoài"],
        unless_any_phrases: ["viac", "siac", "icc arbitration", "vietnam international arbitration centre", "courts of vietnam", "tòa án việt nam", "trọng tài quốc tế việt nam", "trọng tài thương mại"],
      },
      risk_summary: {
        vi: "Bản án tòa án nước ngoài (Mỹ, Anh, Singapore...) khó được công nhận và cho thi hành tại Việt Nam. Trọng tài thương mại (VIAC hoặc SIAC theo Công ước New York 1958) có khả năng thi hành cao hơn rõ rệt.",
        en: "Foreign court judgments (US, UK, Singapore) are difficult to enforce in Vietnam due to limited judicial-assistance treaties. Commercial arbitration (VIAC or SIAC under the 1958 New York Convention) provides substantially stronger enforceability.",
      },
      redline_suggestion: {
        vi: "Mọi tranh chấp được giải quyết chung thẩm bằng trọng tài tại Trung tâm Trọng tài Quốc tế Việt Nam (VIAC) [hoặc SIAC cho giao dịch xuyên biên giới quy mô lớn]; các quy phạm bắt buộc của pháp luật Việt Nam (thuế, dữ liệu cá nhân, giấy phép) vẫn áp dụng.",
        en: "Any dispute shall be finally resolved by arbitration administered by the Vietnam International Arbitration Centre (VIAC) [or SIAC for cross-border deals], while mandatory Vietnamese statutory rules (tax, data protection, licensing) remain applicable.",
      },
      statutory_refs: [
        { doc_number: "54/2010/QH12", article: "", canonical_uri: "vn/luat/2010/54-2010-qh12" },
        { doc_number: "91/2015/QH13", article: "Điều 664", canonical_uri: "vn/bl/2015/91-2015-qh13" },
      ],
    },
    {
      id: "commercial-penalty-cap-8-percent",
      category: "governing_law_arbitration",
      severity: "high",
      title: {
        vi: "Phạt vi phạm thương mại: Nguy cơ vượt trần phạt 8% theo Điều 301 Luật Thương mại 2005",
        en: "Commercial Penalty Cap: Liquidated damages / breach penalty may exceed Vietnam's 8% statutory cap",
      },
      match: {
        any_phrases: ["liquidated damages", "tiền bồi thường ấn định trước"],
        numeric_percent_above: {
          context_any_phrases: ["penalty", "penalties", "liquidated damages", "phạt vi phạm", "mức phạt", "phạt hợp đồng", "bị phạt", "chịu phạt", "nộp phạt", "khoản phạt", "tiền phạt", "phạt chậm"],
          threshold: 8,
        },
        unless_any_phrases: ["not exceed 8%", "not exceeding 8%", "not exceed eight percent", "capped at 8%", "không quá 8%", "không vượt quá 8%"],
      },
      risk_summary: {
        vi: "Đối với hợp đồng thương mại theo luật Việt Nam, mức phạt vi phạm bị khống chế tối đa 8% giá trị phần nghĩa vụ bị vi phạm (Điều 301 Luật Thương mại 2005); điều khoản 'liquidated damages' vượt trần có nguy cơ bị tuyên vô hiệu phần vượt.",
        en: "Under Article 301 of Vietnam's Commercial Law 2005, contractual penalties are capped at 8% of the breached obligation value; pre-agreed 'liquidated damages' above 8% risk being struck down.",
      },
      redline_suggestion: {
        vi: "Bên vi phạm phải chịu phạt vi phạm tối đa 8% giá trị phần nghĩa vụ hợp đồng bị vi phạm theo Điều 301 Luật Thương mại 2005, đồng thời bồi thường toàn bộ thiệt hại thực tế, trực tiếp do hành vi vi phạm gây ra (trong giới hạn trách nhiệm của Hợp đồng).",
        en: "The breaching party shall pay a contractual penalty not exceeding eight percent (8%) of the value of the breached contractual obligation under Article 301 of Vietnam's Commercial Law 2005, in addition to proven actual, direct damages (subject to the liability cap).",
      },
      statutory_refs: [{ doc_number: "36/2005/QH11", article: "Điều 301", canonical_uri: "vn/luat/2005/36-2005-qh11" }],
    },
  ]);

  const KNOWN_STATUTE_BY_URI = Object.freeze(
    Object.fromEntries(
      Object.entries(KNOWN_STATUTE_URIS).map(([docNumber, info]) => [info.uri, { docNumber, ...info }])
    )
  );

  function normalizeDocNumberToCanonicalUri(rawDocNumber, hintDocType = null) {
    const cleanUpper = String(rawDocNumber || "").normalize("NFC").trim().toUpperCase().replace(/ND-CP/g, "NĐ-CP").replace(/QD-/g, "QĐ-");
    if (KNOWN_STATUTE_URIS[cleanUpper]) {
      return { docNumber: cleanUpper, ...KNOWN_STATUTE_URIS[cleanUpper] };
    }
    const m = cleanUpper.match(/^(\d{1,4})\/(19\d{2}|20\d{2})\/([A-ZĐÀ-Ỹ0-9-]+)$/);
    if (!m) return null;
    const [, num, year, suffix] = m;
    let docType = "khac";
    if (/^QH\d+$/.test(suffix)) {
      docType = hintDocType === "nq" || hintDocType === "bl" ? hintDocType : "luat";
    } else if (/^(?:PL-)?UBTVQH\d+$/.test(suffix)) {
      docType = hintDocType === "nq" ? "nq" : "pl";
    } else if (suffix.startsWith("NĐ-")) docType = "nd";
    else if (suffix.startsWith("TTLT-")) docType = "ttlt";
    else if (suffix.startsWith("TT-")) docType = "tt";
    else if (suffix.startsWith("QĐ-")) docType = "qd";
    else if (suffix.startsWith("NQ-") || suffix.startsWith("NQLT-")) docType = "nq";
    else if (suffix.startsWith("CT-")) docType = "ct";
    else if (suffix.startsWith("CV-") || hintDocType === "cv") docType = "cv";
    const normNum = docType === "nd"
      ? normalizeDocNumber(`${num}-${suffix}`)
      : normalizeDocNumber(`${num}-${year}-${suffix}`);
    const displayDocNumber = cleanUpper.replace(/QĐ-TTG\b/g, "QĐ-TTg");
    return {
      docNumber: displayDocNumber,
      uri: `vn/${docType}/${year}/${normNum}`,
      vi: "",
      en: "",
    };
  }

  function extractContractCitations(text, asOfDate = "2026-12-24") {
    const raw = typeof text === "string" ? text.normalize("NFC") : "";
    const results = [];
    const seen = new Set();

    const docNumRe = /\b(\d{1,4}\/(?:19\d{2}|20\d{2})\/(?:QH\d{1,2}|UBTVQH\d{1,2}|NĐ-CP|ND-CP|TTLT-[A-ZĐÀ-Ỹ0-9-]+|TT-[A-ZĐÀ-Ỹ0-9-]+|Q[ĐD]-[A-ZĐÀ-Ỹ0-9-]+|NQ-[A-ZĐÀ-Ỹ0-9-]+))\b/gi;
    const instrumentKwRe = /(?:^|[^\p{L}\p{N}])(bộ\s+luật|nghị\s+quyết|luật|law|code|resolution)(?![\p{L}\p{N}])/giu;
    for (const match of raw.matchAll(docNumRe)) {
      const prefixWindow = raw.slice(Math.max(0, (match.index || 0) - 60), match.index || 0).toLowerCase();
      let lastKw = null;
      for (const kwMatch of prefixWindow.matchAll(instrumentKwRe)) {
        lastKw = kwMatch[1].replace(/\s+/g, " ");
      }
      let hintDocType = null;
      if (lastKw === "nghị quyết" || lastKw === "resolution") {
        hintDocType = "nq";
      } else if (lastKw === "bộ luật" || lastKw === "code") {
        hintDocType = "bl";
      }
      const mapped = normalizeDocNumberToCanonicalUri(match[1], hintDocType);
      if (!mapped || seen.has(mapped.uri)) continue;
      seen.add(mapped.uri);
      const uriCheck = parseAndValidateCanonicalUri(mapped.uri);
      const superseded = Boolean(mapped.supersededFrom && asOfDate && asOfDate >= mapped.supersededFrom);
      const notYetEffective = Boolean(mapped.effectiveFrom && asOfDate && asOfDate < mapped.effectiveFrom);
      results.push({
        source: "clause_text",
        docNumber: mapped.docNumber,
        hasDocNumber: true,
        canonicalUri: mapped.uri,
        uriValid: Boolean(uriCheck.valid),
        superseded,
        notYetEffective,
        replacedBy: mapped.replacedBy || null,
        noteVi: mapped.vi || "",
        noteEn: mapped.en || "",
      });
    }

    const eliRe = /\b(vn\/[a-z]+\/\d{4}\/[a-z0-9-]+(?:\/[a-z]+-[a-z0-9-]+)*)\b/gi;
    for (const match of raw.matchAll(eliRe)) {
      const uri = match[1].toLowerCase();
      if (seen.has(uri)) continue;
      seen.add(uri);
      const uriCheck = parseAndValidateCanonicalUri(uri);
      const docUri = uriCheck.valid ? uriCheck.parsed?.docUri || null : null;
      const known = docUri ? KNOWN_STATUTE_BY_URI[docUri] : null;
      const superseded = Boolean(known?.supersededFrom && asOfDate && asOfDate >= known.supersededFrom);
      const notYetEffective = Boolean(known?.effectiveFrom && asOfDate && asOfDate < known.effectiveFrom);
      results.push({
        source: "eli_uri",
        docNumber: known ? known.docNumber : uri,
        hasDocNumber: Boolean(known),
        canonicalUri: uri,
        uriValid: Boolean(uriCheck.valid),
        superseded,
        notYetEffective,
        replacedBy: known?.replacedBy || null,
        noteVi: known?.vi || "",
        noteEn: known?.en || "",
      });
    }

    return results;
  }

  const NON_PENALTY_RATE_RE = /(?:^|[^\p{L}\p{N}])(?:interest|vat|tax|taxes|discount|royalty|commission|deposit|advance|prepayment|compensate|compensation|indemnify|actual\s+damages|refund|reimburse|lãi|thuế|gtgt|chiết\s+khấu|hoa\s+hồng|đặt\s+cọc|tạm\s+ứng|thanh\s+toán\s+trước|thanh\s+toán\s+đợt|thanh\s+toán\s+phần\s+còn\s+lại|bồi\s+thường|thiệt\s+hại|hoàn\s+trả|hoàn\s+lại)(?![\p{L}\p{N}])|(?:uptime|sla|availability)\s*(?:of|là|đạt)?\s*\d/iu;
  const BACKWARD_PENALTY_CONTINUATION_RE = /^\s*(?:as\s+a\s+penalty|as\s+penalties|as\s+liquidated\s+damages|như\s+một\s+khoản\s+phạt|làm\s+tiền\s+phạt)/iu;
  const LIABILITY_NEGATED_RE = /(?:(?:^|[^\p{L}\p{N}])(?:not|never)(?:(?!(?:^|[^\p{L}\p{N}])(?:shall|will|must|may)(?![\p{L}\p{N}]))[^;.!?]){0,60}(?:be\s+liable|have\s+(?:unlimited|uncapped)\s+liability)|(?:^|[^\p{L}\p{N}])(?:neither\s+party|in\s+no\s+event|under\s+no\s+circumstances?)[^;.!?]{0,50}(?:be\s+liable|have\s+(?:unlimited|uncapped)\s+liability)|(?:^|[^\p{L}\p{N}])no\s+liability\s+for|(?:^|[^\p{L}\p{N}])exclud(?:e|es|ing)\s+(?:all\s+|any\s+)?indirect|(?:^|[^\p{L}\p{N}])không(?:\s+bên\s+nào)?\s+(?:phải\s+)?chịu\s+trách\s+nhiệm|(?:^|[^\p{L}\p{N}])loại\s+trừ\s+(?:toàn\s+bộ\s+)?thiệt\s+hại\s+gián\s+tiếp)/iu;
  const SLA_THRESHOLD_PCT_RE = /(?:uptime|sla|availability)\s*(?:of|là|đạt|falls?\s+below|below|dưới)?\s*\d+(?:[.,]\d+)?\s*(?:%|percent|phần\s+trăm)/giu;
  const PERIODIC_RATE_AFTER_RE = /^\s*(?:of\s+[^,;.!?]{0,30})?(?:per\s+(?:day|week|month)|mỗi\s+(?:ngày|tuần|tháng)|\/\s*(?:ngày|tuần|tháng))/iu;

  function scanBoundPercentages(lowerText, cfg) {
    const out = { hasContext: false, hasAbove: false, hasAtOrBelow: false };
    if (!cfg || !Array.isArray(cfg.context_any_phrases)) return out;
    const cleaned = lowerText.replace(/\b(art|no|sec|cl|pt)\.\s*/gi, "$1 ").replace(SLA_THRESHOLD_PCT_RE, " ");
    const sentences = cleaned.split(/[;!?]+|\.(?!\d)/);
    const subSplitRe = /(?:,(?!\d)|(?:^|[^\p{L}\p{N}])(?:and|or|while|whereas|plus|in\s+addition\s+to|as\s+well\s+as|và|hoặc|còn|đồng\s+thời|cùng\s+với)(?![\p{L}\p{N}]))/u;
    const pctRe = /(\d+(?:[.,]\d+)?)\s*(?:%|percent|phần trăm)/gi;

    const recordMatches = (matches, subText) => {
      for (const m of matches) {
        out.hasContext = true;
        const val = Number(m[1].replace(",", "."));
        if (!Number.isFinite(val)) continue;
        if (val > cfg.threshold) {
          out.hasAbove = true;
        } else {
          const tail = subText.slice((m.index || 0) + m[0].length);
          if (!PERIODIC_RATE_AFTER_RE.test(tail)) {
            out.hasAtOrBelow = true;
          }
        }
      }
    };

    for (const sentence of sentences) {
      const subClauses = sentence.split(subSplitRe);
      let carryContext = false;
      let prevSub = null;
      for (const sub of subClauses) {
        const subHasContext = cfg.context_any_phrases.some((p) => sub.includes(p.toLowerCase()));
        const subPctMatches = [...sub.matchAll(pctRe)];
        const subHasNonPenaltyRate = !subHasContext && subPctMatches.length > 0 && NON_PENALTY_RATE_RE.test(sub);
        if (subHasNonPenaltyRate) {
          carryContext = false;
        }
        const activeContext = subHasContext || carryContext;
        if (activeContext) {
          recordMatches(subPctMatches, sub);
          if (
            subHasContext &&
            subPctMatches.length === 0 &&
            BACKWARD_PENALTY_CONTINUATION_RE.test(sub) &&
            prevSub &&
            !prevSub.nonPenalty &&
            prevSub.matches.length > 0
          ) {
            recordMatches(prevSub.matches, prevSub.text);
          }
          if (subHasContext) {
            carryContext = true;
          }
        }
        prevSub = { text: sub, matches: subPctMatches, nonPenalty: subHasNonPenaltyRate || NON_PENALTY_RATE_RE.test(sub) };
      }
    }
    return out;
  }

  function evaluateContractPlaybook(clauseText, { category = "all", asOfDate = "2026-12-24" } = {}) {
    const raw = typeof clauseText === "string" ? clauseText.normalize("NFC") : "";
    const trimmed = raw.trim();
    const citations = extractContractCitations(trimmed, asOfDate);
    if (!trimmed) {
      return { empty: true, findings: [], citations, counts: { total: 0, high: 0, medium: 0 } };
    }
    const lower = trimmed.toLowerCase().replace(/\s+/g, " ");
    const protectedLower = lower.replace(/indirect(?:,\s*[a-z]+)*,?\s+(?:and\/or|and|or)\s+consequential/g, "indirect/consequential");
    const scopedClauses = protectedLower.split(
      /(?:[;!?]+|\.(?!\d)|(?:^|[^\p{L}\p{N}])(?:while|whereas|but|còn|nhưng)(?![\p{L}\p{N}])|,(?=\s*[^;.!?]{0,45}(?:liability|trách\s+nhiệm|(?:shall|will|must)\s+(?:not\s+)?be\s+liable))|(?:^|[^\p{L}\p{N}])(?:and|và)(?=\s+[^;.!?]{0,45}(?:liability|trách\s+nhiệm|(?:shall|will|must)\s+(?:not\s+)?be\s+liable)))/u
    );
    const findings = [];

    for (const rule of CONTRACT_PLAYBOOK_RULES) {
      if (category && category !== "all" && rule.category !== category) continue;
      const m = rule.match || {};
      if (rule.sentence_scoped) {
        const triggeredInAnySentence = scopedClauses.some((sent) => {
          const sentHit = Array.isArray(m.any_phrases) && m.any_phrases.some((p) => sent.includes(p.toLowerCase()));
          if (!sentHit) return false;
          const sentSuppressed =
            Array.isArray(m.unless_any_phrases) &&
            m.unless_any_phrases.some((p) => sent.includes(p.toLowerCase()));
          if (sentSuppressed) return false;
          if (LIABILITY_NEGATED_RE.test(sent)) {
            return false;
          }
          return true;
        });
        if (triggeredInAnySentence) {
          findings.push(rule);
        }
        continue;
      }
      const phraseHit = Array.isArray(m.any_phrases) && m.any_phrases.some((p) => lower.includes(p.toLowerCase()));
      let numericHit = false;
      let suppressedByBoundPercent = false;
      if (m.numeric_percent_above) {
        const scan = scanBoundPercentages(lower, m.numeric_percent_above);
        numericHit = scan.hasAbove;
        if (!scan.hasAbove && scan.hasAtOrBelow) {
          suppressedByBoundPercent = true;
        }
      }
      if ((!phraseHit || suppressedByBoundPercent) && !numericHit) continue;
      const suppressed =
        !numericHit &&
        Array.isArray(m.unless_any_phrases) &&
        m.unless_any_phrases.some((p) => lower.includes(p.toLowerCase()));
      if (suppressed) continue;
      findings.push(rule);
    }

    const high = findings.filter((f) => f.severity === "high").length;
    const medium = findings.filter((f) => f.severity === "medium").length;
    return {
      empty: false,
      findings,
      citations,
      counts: { total: findings.length, high, medium },
    };
  }

  function renderContractPlaybookInspector() {
    const inputEl = document.getElementById("playbook-clause-input");
    const categoryEl = document.getElementById("playbook-category-select");
    const asOfEl = document.getElementById("playbook-as-of-input");
    const findingsOutEl = document.getElementById("playbook-findings-output");
    const citationsOutEl = document.getElementById("playbook-citations-output");
    if (!inputEl || !findingsOutEl || !citationsOutEl) return;

    findingsOutEl.replaceChildren();
    citationsOutEl.replaceChildren();

    const asOfRaw = asOfEl ? asOfEl.value.trim() : "2026-12-24";
    const asOfCheck = asOfRaw ? validateIsoDate(asOfRaw, false) : { valid: true };
    if (asOfEl) {
      asOfEl.setAttribute("aria-invalid", asOfCheck.valid ? "false" : "true");
    }
    if (!asOfCheck.valid) {
      findingsOutEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("playbookErrAsOf")}`),
          el("span", { className: "badge" }, "INVALID_DATE")
        )
      );
      return;
    }

    const activeAsOf = asOfRaw || "2026-12-24";
    const category = categoryEl ? categoryEl.value : "all";
    const evaluation = evaluateContractPlaybook(inputEl.value, { category, asOfDate: activeAsOf });
    const langKey = state.lang === "en" ? "en" : "vi";

    if (evaluation.empty) {
      findingsOutEl.append(
        el(
          "div",
          { className: "status-banner" },
          el("span", { className: "status-banner-title" }, t("playbookEmptyTitle")),
          el("div", { className: "status-banner-detail" }, t("playbookEmptyDetail"))
        )
      );
      citationsOutEl.append(
        el("div", { className: "status-banner" }, el("div", { className: "status-banner-detail" }, t("playbookCitationsEmpty")))
      );
      return;
    }

    if (evaluation.findings.length === 0) {
      findingsOutEl.append(
        el(
          "div",
          { className: "status-banner status-valid" },
          el("span", { className: "status-banner-title" }, `✓ ${t("playbookCleanTitle")}`),
          el("div", { className: "status-banner-detail" }, t("playbookCleanDetail"))
        )
      );
    } else {
      findingsOutEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el(
            "span",
            { className: "status-banner-title" },
            `⚠ ${t("playbookSummaryFound", evaluation.counts.total, evaluation.counts.high, evaluation.counts.medium)}`
          ),
          el("span", { className: "badge" }, `as_of: ${activeAsOf}`)
        )
      );

      const listEl = el("div", { className: "playbook-list" });
      for (const finding of evaluation.findings) {
        const sevClass = finding.severity === "high" ? "badge badge-sev-high" : "badge badge-sev-medium";
        const sevLabel = finding.severity === "high" ? t("playbookSevHigh") : t("playbookSevMedium");
        const refsWrap = el("div", { className: "playbook-ref-list" }, el("span", { className: "kv-label" }, t("playbookStatutoryRefsLabel")));
        for (const ref of finding.statutory_refs || []) {
          const refLabel = ref.article ? `${ref.doc_number} (${ref.article})` : ref.doc_number;
          refsWrap.append(
            el(
              "span",
              { className: "playbook-ref-chip" },
              el("strong", {}, refLabel),
              el("code", {}, ref.canonical_uri)
            )
          );
        }
        const redlineText = finding.redline_suggestion[langKey];
        listEl.append(
          el(
            "div",
            { className: "playbook-finding-card", "data-finding-id": finding.id },
            el(
              "div",
              { className: "playbook-finding-header" },
              el("span", { className: sevClass }, sevLabel),
              el("span", { className: "badge" }, finding.category)
            ),
            el("p", { className: "playbook-finding-title" }, finding.title[langKey]),
            el("p", { className: "playbook-risk-text" }, finding.risk_summary[langKey]),
            el(
              "div",
              { className: "playbook-redline-box" },
              el("strong", {}, `${t("playbookRedlineLabel")} `),
              el("span", {}, redlineText)
            ),
            refsWrap,
            makeCopyableCode(`playbook-redline-${finding.id}`, redlineText, t("playbookCopyRedline"))
          )
        );
      }
      findingsOutEl.append(listEl);
    }

    // Build unified citation list (extracted from clause text + playbook statutory refs)
    const combinedCitations = [...evaluation.citations];
    const seenUris = new Set(combinedCitations.map((c) => c.canonicalUri));
    for (const finding of evaluation.findings) {
      for (const ref of finding.statutory_refs || []) {
        if (seenUris.has(ref.canonical_uri)) continue;
        seenUris.add(ref.canonical_uri);
        const mapped = normalizeDocNumberToCanonicalUri(ref.doc_number);
        const uriCheck = parseAndValidateCanonicalUri(ref.canonical_uri);
        combinedCitations.push({
          source: "playbook_ref",
          docNumber: ref.doc_number,
          hasDocNumber: true,
          canonicalUri: ref.canonical_uri,
          uriValid: Boolean(uriCheck.valid),
          superseded: Boolean(mapped?.supersededFrom && activeAsOf >= mapped.supersededFrom),
          notYetEffective: Boolean(mapped?.effectiveFrom && activeAsOf < mapped.effectiveFrom),
          replacedBy: mapped?.replacedBy || null,
          noteVi: mapped?.vi || "",
          noteEn: mapped?.en || "",
        });
      }
    }

    if (combinedCitations.length === 0) {
      citationsOutEl.append(
        el("div", { className: "status-banner" }, el("div", { className: "status-banner-detail" }, t("playbookCitationsEmpty")))
      );
      return;
    }

    const hasSuperseded = combinedCitations.some((c) => c.superseded);
    const hasNotYetEffective = combinedCitations.some((c) => c.notYetEffective);
    const hasInvalidUri = combinedCitations.some((c) => !c.uriValid);
    const hasCitationIssue = hasSuperseded || hasNotYetEffective || hasInvalidUri;
    citationsOutEl.append(
      el(
        "div",
        { className: `status-banner ${hasCitationIssue ? "status-invalid" : "status-valid"}` },
        el(
          "span",
          { className: "status-banner-title" },
          `${hasCitationIssue ? "⚠" : "✓"} ${t("playbookCitationsFound", combinedCitations.length)}`
        ),
        el("span", { className: "badge" }, activeAsOf)
      )
    );

    const citListEl = el("div", { className: "playbook-list" });
    for (const cit of combinedCitations) {
      const noteText = (langKey === "en" ? cit.noteEn : cit.noteVi) || t("playbookCitationNoteFallback");
      let statusBadge;
      if (!cit.uriValid) {
        statusBadge = el("span", { className: "badge badge-sev-high" }, t("playbookCitationInvalidUriBadge"));
      } else if (cit.superseded) {
        statusBadge = el("span", { className: "badge badge-sev-high" }, t("playbookCitationSupersededBadge"));
      } else if (cit.notYetEffective) {
        statusBadge = el("span", { className: "badge badge-sev-medium" }, t("playbookCitationNotYetEffectiveBadge"));
      } else {
        statusBadge = el("span", { className: "badge badge-free" }, t("playbookCitationValidUriBadge"));
      }
      citListEl.append(
        el(
          "div",
          { className: "playbook-citation-card" },
          el(
            "div",
            { className: "playbook-finding-header" },
            el("strong", {}, cit.docNumber),
            statusBadge
          ),
          el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("playbookCitationNormalizedUri")), el("code", {}, cit.canonicalUri)),
          el("p", { className: "playbook-risk-text" }, noteText)
        )
      );
    }

    const escapeSingleQuotedShell = (str) => String(str).replace(/'/g, "'\\''");
    const primaryCit =
      combinedCitations.find((c) => c.uriValid && c.hasDocNumber) ||
      combinedCitations.find((c) => c.uriValid) ||
      null;

    if (!primaryCit) {
      citationsOutEl.append(citListEl);
      return;
    }

    const snippetLines = [];
    if (primaryCit.hasDocNumber) {
      const verifyPayload = {
        claim_text: inputEl.value.trim().slice(0, 4000),
        cited_doc_number: primaryCit.docNumber,
        as_of_date: activeAsOf,
      };
      snippetLines.push(
        "# REST v1: POST /v1/law/citations/verify (Anti-Hallucination Citation Check)",
        'curl -sS -X POST "https://api.dos.ai/v1/law/citations/verify" \\',
        '  -H "Authorization: Bearer ${DOS_API_KEY}" \\',
        '  -H "Content-Type: application/json" \\',
        `  -d '${escapeSingleQuotedShell(JSON.stringify(verifyPayload))}'`,
        ""
      );
    }

    const effPayload = {
      doc_uri_or_node_uri: primaryCit.canonicalUri,
      as_of_date: activeAsOf,
    };
    snippetLines.push(
      "# REST v1: POST /v1/law/effectiveness (Point-in-Time Effectiveness)",
      'curl -sS -X POST "https://api.dos.ai/v1/law/effectiveness" \\',
      '  -H "Authorization: Bearer ${DOS_API_KEY}" \\',
      '  -H "Content-Type: application/json" \\',
      `  -d '${escapeSingleQuotedShell(JSON.stringify(effPayload))}'`,
      "",
      "# CLI: Validate Canonical ELI/AKN URI offline",
      `npx --package @dos.ai/law dos-law-check uri-check ${JSON.stringify(primaryCit.canonicalUri)}`
    );
    const verifySnippet = snippetLines.join("\n");

    citationsOutEl.append(
      citListEl,
      el("h4", { className: "gpt-subheading" }, t("playbookCitationVerifyHeading")),
      makeCopyableCode("playbook-verify-snippet", verifySnippet, `${t("copyBtn")} ${t("playbookCitationVerifyHeading")}`)
    );
  }

  // --- Interactive Playground 1e: Bitemporal Point-in-Time Legal Timeline Visualizer ---
  const BITEMPORAL_SLIDER_MIN_DATE = "2021-01-01";
  const BITEMPORAL_SLIDER_MAX_DATE = "2026-12-31";
  const BITEMPORAL_DEFAULT_DATE = "2026-12-24";

  const BITEMPORAL_TIMELINE_PRESETS = Object.freeze([
    Object.freeze({ date: "2024-06-01", key: "pre2025", labelKey: "btPresetPre2025" }),
    Object.freeze({ date: "2025-06-01", key: "einvoice2025", labelKey: "btPresetEinvoice2025" }),
    Object.freeze({ date: "2025-06-30", key: "preJul2025", labelKey: "btPresetPreJul2025" }),
    Object.freeze({ date: "2025-07-01", key: "jul2025", labelKey: "btPresetJul2025" }),
    Object.freeze({ date: "2025-12-31", key: "pre2026", labelKey: "btPresetPre2026" }),
    Object.freeze({ date: "2026-01-01", key: "pdpl2026", labelKey: "btPresetPdpl2026" }),
    Object.freeze({ date: "2026-12-24", key: "baseline2026", labelKey: "btPresetBaseline2026" }),
  ]);

  const BITEMPORAL_TIMELINE_TRACKS = Object.freeze([
    Object.freeze({
      id: "enterprise_registration",
      transition_date: "2025-07-01",
      title: Object.freeze({
        vi: "Đăng ký doanh nghiệp (01/2021/NĐ-CP → 168/2025/NĐ-CP)",
        en: "Enterprise Registration (01/2021/ND-CP → 168/2025/ND-CP)",
      }),
      summary: Object.freeze({
        vi: "Nghị định 168/2025/NĐ-CP thay thế toàn bộ Nghị định 01/2021/NĐ-CP từ 01/07/2025 và kích hoạt cảnh báo độ trễ TTHC (#545) cho các thủ tục DVCQG (như 2.002043) còn dẫn chiếu 01/2021/NĐ-CP.",
        en: "Decree 168/2025/ND-CP repeals and replaces Decree 01/2021/ND-CP in full from 2025-07-01, triggering TTHC legal-basis drift alerts (#545) for DVCQG procedures (e.g., 2.002043) still referencing 01/2021/ND-CP.",
      }),
      documents: Object.freeze([
        Object.freeze({
          id: "nd-01-2021",
          doc_number: "01/2021/NĐ-CP",
          doc_uri: "vn/nd/2021/01-2021-nd-cp",
          issued_date: "2021-01-04",
          valid_from: "2021-01-04",
          amended_from: null,
          valid_to: "2025-07-01",
          tthc_drift_procedure: "2.002043",
          replaced_by_label: "168/2025/NĐ-CP",
          title: Object.freeze({
            vi: "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp",
            en: "Decree 01/2021/ND-CP on Enterprise Registration",
          }),
          edges: Object.freeze([
            Object.freeze({
              relation_type: "repealed_by",
              target_doc_number: "168/2025/NĐ-CP",
              target_doc_uri: "vn/nd/2025/168-nd-cp",
              effective_from: "2025-07-01",
            }),
          ]),
          note: Object.freeze({
            vi: "Hiệu lực [2021-01-04, 2025-07-01). Ngày 2025-06-30 là ngày hiệu lực cuối cùng; từ 2025-07-01 chuyển sang expired và phát cảnh báo drift TTHC #545.",
            en: "Valid window [2021-01-04, 2025-07-01). 2025-06-30 is the final day in force; from 2025-07-01 it transitions to expired and triggers TTHC #545 drift alerts.",
          }),
        }),
        Object.freeze({
          id: "nd-168-2025",
          doc_number: "168/2025/NĐ-CP",
          doc_uri: "vn/nd/2025/168-nd-cp",
          issued_date: "2025-06-30",
          valid_from: "2025-07-01",
          amended_from: null,
          valid_to: null,
          tthc_drift_procedure: null,
          replaced_by_label: null,
          title: Object.freeze({
            vi: "Nghị định 168/2025/NĐ-CP về đăng ký doanh nghiệp (thay thế 01/2021/NĐ-CP)",
            en: "Decree 168/2025/ND-CP on Enterprise Registration (superseding 01/2021/ND-CP)",
          }),
          edges: Object.freeze([
            Object.freeze({
              relation_type: "repeals",
              target_doc_number: "01/2021/NĐ-CP",
              target_doc_uri: "vn/nd/2021/01-2021-nd-cp",
              effective_from: "2025-07-01",
            }),
          ]),
          note: Object.freeze({
            vi: "Ban hành ngày 30/06/2025, hiệu lực từ 01/07/2025 — thay thế toàn bộ Nghị định 01/2021/NĐ-CP và bổ sung kê khai thông tin chủ sở hữu hưởng lợi.",
            en: "Issued 2025-06-30, effective 2025-07-01 — replaces Decree 01/2021/ND-CP in full and introduces beneficial-ownership disclosure rules.",
          }),
        }),
      ]),
    }),
    Object.freeze({
      id: "personal_data_protection",
      transition_date: "2026-01-01",
      title: Object.freeze({
        vi: "Bảo vệ dữ liệu cá nhân — PDPA (13/2023/NĐ-CP → Luật 91/2025/QH15 + NĐ 356/2025/NĐ-CP)",
        en: "Personal Data Protection — PDPA (13/2023/ND-CP → Law 91/2025/QH15 + Decree 356/2025/ND-CP)",
      }),
      summary: Object.freeze({
        vi: "Nâng cấp khung pháp lý bảo vệ dữ liệu cá nhân từ Nghị định 13/2023/NĐ-CP lên Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 và Nghị định hướng dẫn 356/2025/NĐ-CP từ 01/01/2026.",
        en: "Elevation of Vietnam's personal data protection regime from Decree 13/2023/ND-CP to National Assembly Law 91/2025/QH15 and implementing Decree 356/2025/ND-CP starting 2026-01-01.",
      }),
      documents: Object.freeze([
        Object.freeze({
          id: "nd-13-2023",
          doc_number: "13/2023/NĐ-CP",
          doc_uri: "vn/nd/2023/13-nd-cp",
          issued_date: "2023-04-17",
          valid_from: "2023-07-01",
          amended_from: null,
          valid_to: "2026-01-01",
          tthc_drift_procedure: null,
          replaced_by_label: "91/2025/QH15 & 356/2025/NĐ-CP",
          title: Object.freeze({
            vi: "Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá nhân",
            en: "Decree 13/2023/ND-CP on Personal Data Protection",
          }),
          edges: Object.freeze([
            Object.freeze({
              relation_type: "repealed_by",
              target_doc_number: "91/2025/QH15",
              target_doc_uri: "vn/luat/2025/91-2025-qh15",
              effective_from: "2026-01-01",
            }),
            Object.freeze({
              relation_type: "repealed_by",
              target_doc_number: "356/2025/NĐ-CP",
              target_doc_uri: "vn/nd/2025/356-nd-cp",
              effective_from: "2026-01-01",
            }),
          ]),
          note: Object.freeze({
            vi: "Hiệu lực [2023-07-01, 2026-01-01). Ngày 2025-12-31 là ngày cuối cùng còn hiệu lực; hết hiệu lực từ 2026-01-01.",
            en: "Valid window [2023-07-01, 2026-01-01). Final day in force is 2025-12-31; superseded and expired from 2026-01-01.",
          }),
        }),
        Object.freeze({
          id: "luat-91-2025",
          doc_number: "91/2025/QH15",
          doc_uri: "vn/luat/2025/91-2025-qh15",
          issued_date: "2025-06-26",
          valid_from: "2026-01-01",
          amended_from: null,
          valid_to: null,
          tthc_drift_procedure: null,
          replaced_by_label: null,
          title: Object.freeze({
            vi: "Luật Bảo vệ dữ liệu cá nhân 2025 (91/2025/QH15)",
            en: "Personal Data Protection Law 2025 (91/2025/QH15)",
          }),
          edges: Object.freeze([
            Object.freeze({
              relation_type: "repeals",
              target_doc_number: "13/2023/NĐ-CP",
              target_doc_uri: "vn/nd/2023/13-nd-cp",
              effective_from: "2026-01-01",
            }),
          ]),
          note: Object.freeze({
            vi: "Ban hành ngày 26/06/2025, hiệu lực từ 01/01/2026 — khoảng 6 tháng chờ hiệu lực minh họa rõ pha song thời điểm 'đã ban hành, chưa có hiệu lực'.",
            en: "Enacted 2025-06-26, effective 2026-01-01 — the 6-month gap clearly demonstrates the bitemporal 'promulgated, pending effective date' phase.",
          }),
        }),
        Object.freeze({
          id: "nd-356-2025",
          doc_number: "356/2025/NĐ-CP",
          doc_uri: "vn/nd/2025/356-nd-cp",
          issued_date: "2025-12-31",
          valid_from: "2026-01-01",
          amended_from: null,
          valid_to: null,
          tthc_drift_procedure: null,
          replaced_by_label: null,
          title: Object.freeze({
            vi: "Nghị định 356/2025/NĐ-CP quy định chi tiết Luật Bảo vệ dữ liệu cá nhân",
            en: "Decree 356/2025/ND-CP implementing Personal Data Protection Law",
          }),
          edges: Object.freeze([
            Object.freeze({
              relation_type: "implements",
              target_doc_number: "91/2025/QH15",
              target_doc_uri: "vn/luat/2025/91-2025-qh15",
              effective_from: "2026-01-01",
            }),
          ]),
          note: Object.freeze({
            vi: "Hướng dẫn chi tiết hồ sơ đánh giá tác động chuyển dữ liệu ra nước ngoài (TIA), thông báo sự cố 72 giờ và nhân sự bảo vệ dữ liệu từ 01/01/2026.",
            en: "Specifies outbound Transfer Impact Assessment (TIA) filings, 72-hour breach notice rules, and data protection personnel from 2026-01-01.",
          }),
        }),
      ]),
    }),
    Object.freeze({
      id: "vat_einvoice",
      transition_date: "2025-07-01",
      title: Object.freeze({
        vi: "Thuế GTGT & Hóa đơn điện tử (Luật 48/2024/QH15 & NĐ 70/2025/NĐ-CP sửa đổi 123/2020/NĐ-CP)",
        en: "VAT & E-Invoice Milestones (Law 48/2024/QH15 & Decree 70/2025/ND-CP amending 123/2020/ND-CP)",
      }),
      summary: Object.freeze({
        vi: "Chuỗi chuyển tiếp thuế GTGT & hóa đơn điện tử 2025–2026: Luật 13/2008/QH12 (đã sửa đổi từ 2014) bị thay thế bởi Luật 48/2024/QH15 từ 01/07/2025 (và sửa đổi tiếp bởi Luật 149/2025/QH15 từ 01/01/2026); NĐ 123/2020/NĐ-CP (sửa đổi bởi NĐ 41/2022 & NĐ 70/2025 từ 01/06/2025) hết hiệu lực từ 01/07/2026 theo NĐ 254/2026/NĐ-CP.",
        en: "2025–2026 VAT & e-invoice transition chain: Law 13/2008/QH12 (amended from 2014) is replaced by Law 48/2024/QH15 from 2025-07-01 (subsequently amended by Law 149/2025/QH15 from 2026-01-01); Decree 123/2020/ND-CP (amended by Decrees 41/2022 & 70/2025 from 2025-06-01) expires 2026-07-01 under Decree 254/2026/ND-CP.",
      }),
      documents: Object.freeze([
        Object.freeze({
          id: "luat-13-2008",
          doc_number: "13/2008/QH12",
          doc_uri: "vn/luat/2008/13-2008-qh12",
          issued_date: "2008-06-03",
          valid_from: "2009-01-01",
          amended_from: "2014-01-01",
          valid_to: "2025-07-01",
          tthc_drift_procedure: null,
          replaced_by_label: "48/2024/QH15",
          title: Object.freeze({
            vi: "Luật Thuế giá trị gia tăng 2008 (13/2008/QH12)",
            en: "Law on Value-Added Tax 2008 (13/2008/QH12)",
          }),
          edges: Object.freeze([
            Object.freeze({
              relation_type: "amended_by",
              target_doc_number: "31/2013/QH13",
              target_doc_uri: "vn/luat/2013/31-2013-qh13",
              effective_from: "2014-01-01",
            }),
            Object.freeze({
              relation_type: "repealed_by",
              target_doc_number: "48/2024/QH15",
              target_doc_uri: "vn/luat/2024/48-2024-qh15",
              effective_from: "2025-07-01",
            }),
          ]),
          note: Object.freeze({
            vi: "Hiệu lực [2009-01-01, 2025-07-01), đã sửa đổi bởi Luật 31/2013/QH13 (từ 2014-01-01), 71/2014/QH13 & 106/2016/QH13; áp dụng ngưỡng thanh toán không dùng tiền mặt 20 triệu VND trước 01/07/2025.",
            en: "Valid [2009-01-01, 2025-07-01), amended by Laws 31/2013/QH13 (from 2014-01-01), 71/2014/QH13 & 106/2016/QH13; governed the 20,000,000 VND cashless-payment VAT threshold prior to 2025-07-01.",
          }),
        }),
        Object.freeze({
          id: "luat-48-2024",
          doc_number: "48/2024/QH15",
          doc_uri: "vn/luat/2024/48-2024-qh15",
          issued_date: "2024-11-26",
          valid_from: "2025-07-01",
          amended_from: "2025-07-01",
          valid_to: null,
          tthc_drift_procedure: null,
          replaced_by_label: null,
          title: Object.freeze({
            vi: "Luật Thuế giá trị gia tăng 2024 (48/2024/QH15)",
            en: "Law on Value-Added Tax 2024 (48/2024/QH15)",
          }),
          edges: Object.freeze([
            Object.freeze({
              relation_type: "repeals",
              target_doc_number: "13/2008/QH12",
              target_doc_uri: "vn/luat/2008/13-2008-qh12",
              effective_from: "2025-07-01",
            }),
            Object.freeze({
              relation_type: "amended_by",
              target_doc_number: "90/2025/QH15",
              target_doc_uri: "vn/luat/2025/90-2025-qh15",
              effective_from: "2025-07-01",
            }),
            Object.freeze({
              relation_type: "amended_by",
              target_doc_number: "149/2025/QH15",
              target_doc_uri: "vn/luat/2025/149-2025-qh15",
              effective_from: "2026-01-01",
            }),
          ]),
          note: Object.freeze({
            vi: "Ban hành ngày 26/11/2024, hiệu lực từ 01/07/2025 (thay thế Luật 13/2008/QH12, ngưỡng thanh toán không dùng tiền mặt 5 triệu VND); đồng thời được sửa đổi bởi Luật 90/2025/QH15 (01/07/2025) và Luật 149/2025/QH15 (01/01/2026).",
            en: "Enacted 2024-11-26, effective 2025-07-01 (replaces Law 13/2008/QH12 with 5,000,000 VND cashless VAT threshold); amended by Law 90/2025/QH15 (2025-07-01) and Law 149/2025/QH15 (2026-01-01).",
          }),
        }),
        Object.freeze({
          id: "nd-123-2020",
          doc_number: "123/2020/NĐ-CP",
          doc_uri: "vn/nd/2020/123-nd-cp",
          issued_date: "2020-10-19",
          valid_from: "2022-07-01",
          amended_from: "2022-07-01",
          valid_to: "2026-07-01",
          tthc_drift_procedure: null,
          replaced_by_label: "254/2026/NĐ-CP",
          title: Object.freeze({
            vi: "Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
            en: "Decree 123/2020/ND-CP on Invoices and Records",
          }),
          edges: Object.freeze([
            Object.freeze({
              relation_type: "amended_by",
              target_doc_number: "41/2022/NĐ-CP",
              target_doc_uri: "vn/nd/2022/41-nd-cp",
              effective_from: "2022-06-20",
            }),
            Object.freeze({
              relation_type: "amended_by",
              target_doc_number: "70/2025/NĐ-CP",
              target_doc_uri: "vn/nd/2025/70-nd-cp",
              effective_from: "2025-06-01",
            }),
            Object.freeze({
              relation_type: "repealed_by",
              target_doc_number: "254/2026/NĐ-CP",
              target_doc_uri: "vn/nd/2026/254-nd-cp",
              effective_from: "2026-07-01",
            }),
          ]),
          note: Object.freeze({
            vi: "Hiệu lực [2022-07-01, 2026-07-01), đã sửa đổi bởi NĐ 41/2022/NĐ-CP (2022-06-20) và NĐ 70/2025/NĐ-CP (2025-06-01); hết hiệu lực từ 01/07/2026 khi bị thay thế bởi NĐ 254/2026/NĐ-CP.",
            en: "Valid [2022-07-01, 2026-07-01), amended by Decree 41/2022/ND-CP (2022-06-20) and Decree 70/2025/ND-CP (2025-06-01); expires 2026-07-01 when replaced by Decree 254/2026/ND-CP.",
          }),
        }),
        Object.freeze({
          id: "nd-70-2025",
          doc_number: "70/2025/NĐ-CP",
          doc_uri: "vn/nd/2025/70-nd-cp",
          issued_date: "2025-03-20",
          valid_from: "2025-06-01",
          amended_from: null,
          valid_to: "2026-07-01",
          tthc_drift_procedure: null,
          replaced_by_label: "254/2026/NĐ-CP",
          title: Object.freeze({
            vi: "Nghị định 70/2025/NĐ-CP sửa đổi, bổ sung Nghị định 123/2020/NĐ-CP",
            en: "Decree 70/2025/ND-CP amending Decree 123/2020/ND-CP",
          }),
          edges: Object.freeze([
            Object.freeze({
              relation_type: "amends",
              target_doc_number: "123/2020/NĐ-CP",
              target_doc_uri: "vn/nd/2020/123-nd-cp",
              effective_from: "2025-06-01",
            }),
            Object.freeze({
              relation_type: "repealed_by",
              target_doc_number: "254/2026/NĐ-CP",
              target_doc_uri: "vn/nd/2026/254-nd-cp",
              effective_from: "2026-07-01",
            }),
          ]),
          note: Object.freeze({
            vi: "Ban hành ngày 20/03/2025, hiệu lực [2025-06-01, 2026-07-01) — sửa đổi quy định hóa đơn điện tử từ máy tính tiền & thương mại điện tử trước khi chuyển sang NĐ 254/2026/NĐ-CP từ 01/07/2026.",
            en: "Issued 2025-03-20, valid [2025-06-01, 2026-07-01) — amends POS cash-register & e-commerce e-invoice rules prior to replacement by Decree 254/2026/ND-CP on 2026-07-01.",
          }),
        }),
      ]),
    }),
  ]);

  const BITEMPORAL_ALL_DOCS = Object.freeze(
    BITEMPORAL_TIMELINE_TRACKS.flatMap((track) =>
      track.documents.map((doc) => Object.freeze({ ...doc, track_id: track.id }))
    )
  );

  function isoDateToUtcDayNumber(isoDate) {
    const check = validateIsoDate(isoDate, true);
    if (!check.valid) return null;
    const [y, m, d] = String(isoDate).trim().split("-").map(Number);
    return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  }

  function utcDayNumberToIsoDate(dayNum) {
    return new Date(Number(dayNum) * 86400000).toISOString().slice(0, 10);
  }

  const BITEMPORAL_MIN_DAY = Math.floor(Date.UTC(2021, 0, 1) / 86400000);
  const BITEMPORAL_MAX_DAY = Math.floor(Date.UTC(2026, 11, 31) / 86400000);
  const BITEMPORAL_SPAN_DAYS = BITEMPORAL_MAX_DAY - BITEMPORAL_MIN_DAY;

  function sliderIndexToIsoDate(index) {
    const num = Number(index);
    const clamped = Number.isFinite(num)
      ? Math.max(0, Math.min(BITEMPORAL_SPAN_DAYS, Math.round(num)))
      : 0;
    return utcDayNumberToIsoDate(BITEMPORAL_MIN_DAY + clamped);
  }

  function isoDateToSliderIndex(isoDate) {
    const day = isoDateToUtcDayNumber(isoDate);
    if (day === null) return isoDateToUtcDayNumber(BITEMPORAL_DEFAULT_DATE) - BITEMPORAL_MIN_DAY;
    return Math.max(0, Math.min(BITEMPORAL_SPAN_DAYS, day - BITEMPORAL_MIN_DAY));
  }

  function setStylePropSafe(node, prop, val) {
    if (!node || !node.style) return;
    if (typeof node.style.setProperty === "function") {
      node.style.setProperty(prop, String(val));
    } else {
      node.style[prop] = String(val);
    }
  }

  function evaluateBitemporalDocument(doc, asOfDate) {
    let effectivenessStatus;
    if (asOfDate < doc.valid_from) {
      effectivenessStatus = "not_yet_effective";
    } else if (doc.valid_to && asOfDate >= doc.valid_to) {
      effectivenessStatus = "expired";
    } else if (doc.amended_from && asOfDate >= doc.amended_from) {
      effectivenessStatus = "amended";
    } else {
      effectivenessStatus = "effective";
    }

    let bitemporalPhase;
    if (asOfDate < doc.issued_date) {
      bitemporalPhase = "not_yet_issued";
    } else if (asOfDate < doc.valid_from) {
      bitemporalPhase = "issued_pending";
    } else if (doc.valid_to && asOfDate >= doc.valid_to) {
      bitemporalPhase = "superseded_expired";
    } else if (doc.amended_from && asOfDate >= doc.amended_from) {
      bitemporalPhase = "in_force_amended";
    } else {
      bitemporalPhase = "in_force";
    }

    const uriCheck = parseAndValidateCanonicalUri(doc.doc_uri);
    return {
      ...doc,
      effectiveness_status: effectivenessStatus,
      bitemporal_phase: bitemporalPhase,
      valid_range: [doc.valid_from, doc.valid_to],
      uri_valid: Boolean(uriCheck.valid),
      tthc_drift_active: Boolean(doc.tthc_drift_procedure && effectivenessStatus === "expired"),
    };
  }

  function evaluateBitemporalTimeline(asOfDate, trackId = "all") {
    const cleanDate = String(asOfDate ?? "").trim();
    const dateCheck = validateIsoDate(cleanDate, true);
    if (!dateCheck.valid) {
      return {
        valid: false,
        reasonCode: "INVALID_DATE",
        asOfDate: cleanDate,
        outsideSliderRange: false,
        tracks: [],
        counts: { total: 0, effective: 0, amended: 0, expired: 0, not_yet_effective: 0 },
      };
    }

    const selectedTracks =
      trackId && trackId !== "all"
        ? BITEMPORAL_TIMELINE_TRACKS.filter((tr) => tr.id === trackId)
        : BITEMPORAL_TIMELINE_TRACKS;

    const counts = { total: 0, effective: 0, amended: 0, expired: 0, not_yet_effective: 0 };
    const tracks = selectedTracks.map((track) => {
      const documents = track.documents.map((doc) => {
        const evaluated = evaluateBitemporalDocument(doc, cleanDate);
        counts.total += 1;
        counts[evaluated.effectiveness_status] += 1;
        return evaluated;
      });
      return {
        ...track,
        documents,
      };
    });

    const outsideSliderRange =
      cleanDate < BITEMPORAL_SLIDER_MIN_DATE || cleanDate > BITEMPORAL_SLIDER_MAX_DATE;

    return {
      valid: true,
      reasonCode: null,
      asOfDate: cleanDate,
      outsideSliderRange,
      tracks,
      counts,
    };
  }

  function escapeShellSingleQuote(str) {
    return String(str).replace(/'/g, "'\\''");
  }

  function buildBitemporalCommands(docUri, asOfDate, lang = "vi") {
    const cleanUri = String(docUri ?? "").trim();
    const cleanDate = String(asOfDate ?? "").trim();
    const safeLocale = lang === "en" ? "en" : "vi";
    const uriCheck = parseAndValidateCanonicalUri(cleanUri);
    const dateCheck = validateIsoDate(cleanDate, true);
    if (!uriCheck.valid || !dateCheck.valid) {
      return { valid: false, snippet: "" };
    }

    const asOfUrl =
      `https://api.dos.ai/v1/law/as-of?doc_uri=${encodeURIComponent(cleanUri)}` +
      `&as_of_date=${encodeURIComponent(cleanDate)}&locale=${encodeURIComponent(safeLocale)}`;
    const effPayload = JSON.stringify({
      doc_uri_or_node_uri: cleanUri,
      as_of_date: cleanDate,
    });

    const lines = [
      "# REST v1: GET /v1/law/as-of (Point-in-Time Consolidated Document)",
      `curl -sS -X GET '${escapeShellSingleQuote(asOfUrl)}' \\`,
      '  -H "Authorization: Bearer ${DOS_API_KEY}"',
      "",
      "# REST v1: POST /v1/law/effectiveness (Deterministic Point-in-Time Effectiveness)",
      "curl -sS -X POST 'https://api.dos.ai/v1/law/effectiveness' \\",
      '  -H "Authorization: Bearer ${DOS_API_KEY}" \\',
      '  -H "Content-Type: application/json" \\',
      `  -d '${escapeShellSingleQuote(effPayload)}'`,
      "",
      "# CLI: Validate Canonical ELI/AKN URI & run MCP check_effectiveness (dos-law-check)",
      `npx --package @dos.ai/law dos-law-check uri-check '${escapeShellSingleQuote(cleanUri)}'`,
      `DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-test --tool check_effectiveness --args '${escapeShellSingleQuote(effPayload)}'`,
    ];

    const matchedDoc = BITEMPORAL_ALL_DOCS.find((d) => d.doc_uri === cleanUri);
    if (matchedDoc?.tthc_drift_procedure) {
      lines.push(
        "",
        `# CLI (#545): Inspect live DVCQG TTHC procedure ${matchedDoc.tthc_drift_procedure} legal-basis drift as of ${cleanDate}`,
        `DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check procedures detail '${escapeShellSingleQuote(matchedDoc.tthc_drift_procedure)}' --as-of '${escapeShellSingleQuote(cleanDate)}'`
      );
    }

    return { valid: true, snippet: lines.join("\n") };
  }

  function populateBitemporalDocSelect(trackId) {
    const docSelectEl = document.getElementById("bitemporal-doc-select");
    if (!docSelectEl) return;
    const prevValue = docSelectEl.value;
    const visibleDocs =
      trackId && trackId !== "all"
        ? BITEMPORAL_ALL_DOCS.filter((d) => d.track_id === trackId)
        : BITEMPORAL_ALL_DOCS;
    docSelectEl.replaceChildren(
      ...visibleDocs.map((doc) => {
        const opt = el("option", { value: doc.doc_uri }, `${doc.doc_number} (${doc.doc_uri})`);
        return opt;
      })
    );
    if (prevValue && visibleDocs.some((d) => d.doc_uri === prevValue)) {
      docSelectEl.value = prevValue;
    } else if (visibleDocs.length > 0) {
      docSelectEl.value = visibleDocs[0].doc_uri;
    }
  }

  function getBitemporalStatusLabel(status) {
    if (status === "effective") return t("btStatusEffective");
    if (status === "amended") return t("btStatusAmended");
    if (status === "expired") return t("btStatusExpired");
    return t("btStatusNotYetEffective");
  }

  function getBitemporalPhaseLabel(phase) {
    if (phase === "not_yet_issued") return t("btPhaseNotYetIssued");
    if (phase === "issued_pending") return t("btPhaseIssuedPending");
    if (phase === "in_force_amended") return t("btPhaseInForceAmended");
    if (phase === "superseded_expired") return t("btPhaseSupersededExpired");
    return t("btPhaseInForce");
  }

  function computeTimelinePercent(isoDate) {
    const day = isoDateToUtcDayNumber(isoDate);
    if (day === null) return 0;
    const pct = ((day - BITEMPORAL_MIN_DAY) / BITEMPORAL_SPAN_DAYS) * 100;
    return Math.max(0, Math.min(100, pct));
  }

  function syncBitemporalSliderVisuals(sliderEl, asOfDate) {
    if (!sliderEl) return;
    const idx = isoDateToSliderIndex(asOfDate);
    sliderEl.value = String(idx);
    sliderEl.setAttribute("aria-valuetext", asOfDate);
    setStylePropSafe(sliderEl, "--attr-min", sliderEl.getAttribute("min") || "0");
    setStylePropSafe(sliderEl, "--attr-max", sliderEl.getAttribute("max") || String(BITEMPORAL_SPAN_DAYS));
    setStylePropSafe(sliderEl, "--control-value", String(idx));
    const readoutEl = document.getElementById("bitemporal-slider-readout");
    if (readoutEl) {
      readoutEl.textContent = asOfDate;
    }
  }

  function renderBitemporalTimelineInspector(options = {}) {
    const trackSelectEl = document.getElementById("bitemporal-track-select");
    const asOfInputEl = document.getElementById("bitemporal-as-of-input");
    const sliderEl = document.getElementById("bitemporal-date-slider");
    const docSelectEl = document.getElementById("bitemporal-doc-select");
    const announcerEl = document.getElementById("bitemporal-status-announcer");
    const timelineOutEl = document.getElementById("bitemporal-timeline-output");
    const commandsOutEl = document.getElementById("bitemporal-commands-output");
    if (!asOfInputEl || !timelineOutEl || !commandsOutEl) return;

    const trackId = trackSelectEl ? trackSelectEl.value : "all";
    populateBitemporalDocSelect(trackId);

    timelineOutEl.replaceChildren();
    commandsOutEl.replaceChildren();

    const rawAsOf = asOfInputEl.value.trim();
    const evaluation = evaluateBitemporalTimeline(rawAsOf, trackId);

    asOfInputEl.setAttribute("aria-invalid", evaluation.valid ? "false" : "true");

    for (const btn of document.querySelectorAll(".bitemporal-preset-btn")) {
      btn.setAttribute("aria-pressed", String(evaluation.valid && btn.dataset.btDate === evaluation.asOfDate));
    }

    if (!evaluation.valid) {
      const readoutEl = document.getElementById("bitemporal-slider-readout");
      if (readoutEl) readoutEl.textContent = "INVALID_DATE";
      if (announcerEl) announcerEl.textContent = t("btErrAsOf");
      timelineOutEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("btErrAsOf")}`),
          el("span", { className: "badge" }, "INVALID_DATE")
        )
      );
      commandsOutEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("btErrAsOf")}`)
        )
      );
      return;
    }

    syncBitemporalSliderVisuals(sliderEl, evaluation.asOfDate);

    const langKey = state.lang === "en" ? "en" : "vi";
    const summaryText = t(
      "btSummaryCounts",
      evaluation.counts.effective,
      evaluation.counts.amended,
      evaluation.counts.expired,
      evaluation.counts.not_yet_effective,
      evaluation.asOfDate
    );
    if (announcerEl) announcerEl.textContent = summaryText;
    const summaryBannerClass = evaluation.counts.expired > 0 ? "status-banner status-warn" : "status-banner status-valid";
    timelineOutEl.append(
      el(
        "div",
        { className: summaryBannerClass },
        el("span", { className: "status-banner-title" }, summaryText),
        el("span", { className: "badge" }, `as_of: ${evaluation.asOfDate}`)
      )
    );

    if (evaluation.outsideSliderRange) {
      timelineOutEl.append(
        el(
          "div",
          { className: "callout", role: "note" },
          t("btOutsideSliderRange", evaluation.asOfDate, BITEMPORAL_SLIDER_MIN_DATE, BITEMPORAL_SLIDER_MAX_DATE)
        )
      );
    }

    const activeDocUri = docSelectEl ? docSelectEl.value : BITEMPORAL_ALL_DOCS[0].doc_uri;
    const playheadPct = computeTimelinePercent(evaluation.asOfDate);
    const trackListEl = el("div", { className: "bitemporal-track-list" });

    for (const track of evaluation.tracks) {
      const docListEl = el("div", { className: "bitemporal-doc-list" });
      for (const doc of track.documents) {
        const statusLabel = getBitemporalStatusLabel(doc.effectiveness_status);
        const phaseLabel = getBitemporalPhaseLabel(doc.bitemporal_phase);
        const validToDisplay = doc.valid_to || t("btPresent");

        // Build visual timeline bar segments across 2021..2026
        const barTrack = el("div", {
          className: "bitemporal-bar-track",
          role: "img",
          "aria-label": t("btBarAriaLabel", doc.doc_number, doc.valid_from, validToDisplay, statusLabel),
        });

        // Issued -> valid_from pending segment
        if (doc.issued_date < doc.valid_from) {
          const pendStart = computeTimelinePercent(doc.issued_date);
          const pendEnd = computeTimelinePercent(doc.valid_from);
          if (pendEnd > pendStart) {
            const pendSeg = el("span", { className: "bitemporal-bar-segment bitemporal-seg-pending" });
            setStylePropSafe(pendSeg, "left", `${pendStart.toFixed(2)}%`);
            setStylePropSafe(pendSeg, "width", `${Math.max(1.2, pendEnd - pendStart).toFixed(2)}%`);
            barTrack.append(pendSeg);
          }
        }

        // Base effective segment [valid_from, amended_from || valid_to || max]
        const effStart = computeTimelinePercent(doc.valid_from);
        const effEndDate = doc.amended_from || doc.valid_to || BITEMPORAL_SLIDER_MAX_DATE;
        const effEnd = computeTimelinePercent(effEndDate);
        if (effEnd > effStart) {
          const effSeg = el("span", { className: "bitemporal-bar-segment bitemporal-seg-effective" });
          setStylePropSafe(effSeg, "left", `${effStart.toFixed(2)}%`);
          setStylePropSafe(effSeg, "width", `${Math.max(1.2, effEnd - effStart).toFixed(2)}%`);
          barTrack.append(effSeg);
        }

        // Amended segment [amended_from, valid_to || max]
        if (doc.amended_from) {
          const amendStart = computeTimelinePercent(doc.amended_from);
          const amendEnd = computeTimelinePercent(doc.valid_to || BITEMPORAL_SLIDER_MAX_DATE);
          if (amendEnd > amendStart) {
            const amendSeg = el("span", { className: "bitemporal-bar-segment bitemporal-seg-amended" });
            setStylePropSafe(amendSeg, "left", `${amendStart.toFixed(2)}%`);
            setStylePropSafe(amendSeg, "width", `${Math.max(1.2, amendEnd - amendStart).toFixed(2)}%`);
            barTrack.append(amendSeg);
          }
        }

        if (!evaluation.outsideSliderRange) {
          const playhead = el("span", { className: "bitemporal-playhead", "aria-hidden": "true" });
          setStylePropSafe(playhead, "left", `${playheadPct.toFixed(2)}%`);
          barTrack.append(playhead);
        }

        const edgesWrap = el(
          "div",
          { className: "playbook-ref-list" },
          el("span", { className: "kv-label" }, t("btRelationLabel"))
        );
        for (const edge of doc.edges || []) {
          edgesWrap.append(
            el(
              "span",
              { className: "playbook-ref-chip" },
              el("strong", {}, `${edge.relation_type} → ${edge.target_doc_number}`),
              el("code", {}, edge.effective_from)
            )
          );
        }

        const inspectBtn = el(
          "button",
          {
            type: "button",
            className: "pill-btn bitemporal-inspect-doc-btn",
            "data-bt-doc-uri": doc.doc_uri,
            "aria-pressed": String(doc.doc_uri === activeDocUri),
            onClick: () => {
              if (docSelectEl) {
                docSelectEl.value = doc.doc_uri;
                renderBitemporalTimelineInspector({ focusDocUri: doc.doc_uri });
              }
            },
          },
          t("btInspectDocBtn")
        );

        const docCard = el(
          "div",
          {
            className: `bitemporal-doc-card${doc.doc_uri === activeDocUri ? " is-selected" : ""}`,
            "data-doc-uri": doc.doc_uri,
            "data-status": doc.effectiveness_status,
          },
          el(
            "div",
            { className: "bitemporal-doc-head" },
            el(
              "div",
              { className: "bitemporal-doc-badges" },
              el("strong", {}, doc.doc_number),
              el("code", {}, doc.doc_uri),
              el("span", { className: `badge eff-${doc.effectiveness_status}` }, statusLabel)
            ),
            inspectBtn
          ),
          el("p", { className: "playbook-finding-title" }, doc.title[langKey]),
          barTrack,
          el(
            "div",
            { className: "bitemporal-meta-row" },
            el("span", {}, `${t("btFieldIssued")}: ${doc.issued_date}`),
            el("span", {}, `${t("btFieldValidRange")}: [${doc.valid_from}, ${validToDisplay})`),
            el("span", {}, `${t("btFieldPhase")}: ${phaseLabel}`)
          ),
          edgesWrap,
          doc.tthc_drift_active
            ? el(
                "div",
                { className: "bitemporal-drift-alert", role: "status" },
                t("btTthcDriftAlert", doc.tthc_drift_procedure, doc.replaced_by_label)
              )
            : null,
          el("p", { className: "playbook-risk-text" }, doc.note[langKey])
        );
        docListEl.append(docCard);
      }

      trackListEl.append(
        el(
          "section",
          { className: "bitemporal-track-card", "data-track-id": track.id },
          el(
            "div",
            { className: "bitemporal-track-head" },
            el("h5", { className: "bitemporal-track-title" }, track.title[langKey]),
            el("span", { className: "badge badge-accent" }, t("btTransitionCutoff", track.transition_date))
          ),
          el("p", { className: "playbook-risk-text" }, track.summary[langKey]),
          docListEl
        )
      );
    }

    timelineOutEl.append(trackListEl);

    // Render commands panel for activeDocUri
    const targetDoc =
      evaluation.tracks.flatMap((tr) => tr.documents).find((d) => d.doc_uri === activeDocUri) ||
      evaluation.tracks[0]?.documents[0] ||
      null;
    if (!targetDoc) return;

    const targetStatusLabel = getBitemporalStatusLabel(targetDoc.effectiveness_status);
    const cmdResult = buildBitemporalCommands(targetDoc.doc_uri, evaluation.asOfDate, langKey);

    commandsOutEl.append(
      el(
        "div",
        {
          className: `status-banner ${
            targetDoc.effectiveness_status === "expired"
              ? "status-invalid"
              : targetDoc.effectiveness_status === "effective"
                ? "status-valid"
                : "status-warn"
          }`,
        },
        el(
          "span",
          { className: "status-banner-title" },
          t("btCmdPanelSummary", targetDoc.doc_number, targetStatusLabel, evaluation.asOfDate)
        ),
        el("span", { className: `badge eff-${targetDoc.effectiveness_status}` }, targetDoc.effectiveness_status)
      ),
      el(
        "div",
        { className: "kv-grid" },
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("btFieldCanonicalUri")), el("code", {}, targetDoc.doc_uri)),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("btFieldStatus")), el("code", {}, targetDoc.effectiveness_status)),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("btFieldIssued")), el("code", {}, targetDoc.issued_date)),
        el("div", { className: "kv-card" }, el("span", { className: "kv-label" }, t("btFieldValidRange")), el("code", {}, `[${targetDoc.valid_from}, ${targetDoc.valid_to || "∞"})`))
      ),
      el("p", { className: "playbook-risk-text" }, t("btCmdNote")),
      el("h4", { className: "gpt-subheading" }, t("btCmdCopyHeading")),
      makeCopyableCode(
        "bitemporal-api-snippet",
        cmdResult.snippet,
        `${t("copyBtn")} ${t("btCmdCopyHeading")}`
      )
    );

    if (options && options.focusDocUri) {
      const refocusBtn = timelineOutEl.querySelector(
        `.bitemporal-inspect-doc-btn[data-bt-doc-uri="${options.focusDocUri}"]`
      );
      if (refocusBtn && typeof refocusBtn.focus === "function") {
        refocusBtn.focus();
      }
    }
  }

  // --- Interactive Playground 1g: Free vs Paid 22-MCP Tool & API Usage Planner (#api-usage-estimator) ---
  const USAGE_PLANNER_WORKFLOW_GROUPS = Object.freeze([
    Object.freeze({
      id: "law_search",
      tier: "free",
      title: Object.freeze({
        vi: "1. Tra cứu Luật, Hợp nhất & Diff (7 công cụ Miễn phí)",
        en: "1. Law Search, Consolidation & Diffs (7 Free Tools)",
      }),
      tools: Object.freeze([
        "search_laws",
        "get_article",
        "get_law_as_of",
        "compare_versions",
        "get_related_laws",
        "get_recent_changes",
        "get_wiki_topic",
      ]),
    }),
    Object.freeze({
      id: "citation_verification",
      tier: "free",
      title: Object.freeze({
        vi: "2. Kiểm chứng Trích dẫn & Hiệu lực (2 công cụ Miễn phí)",
        en: "2. Citation & Effectiveness Verification (2 Free Tools)",
      }),
      tools: Object.freeze(["verify_citation", "check_effectiveness"]),
    }),
    Object.freeze({
      id: "precedents_templates",
      tier: "free",
      title: Object.freeze({
        vi: "3. Án lệ TANDTC & Biểu mẫu pháp lý (4 công cụ Miễn phí)",
        en: "3. Supreme Court Precedents & Templates (4 Free Tools)",
      }),
      tools: Object.freeze([
        "search_precedents",
        "get_precedent",
        "search_templates",
        "get_template",
      ]),
    }),
    Object.freeze({
      id: "hs_fta",
      tier: "free",
      title: Object.freeze({
        vi: "4. Mã HS & Biểu thuế 21 chế độ FTA (2 công cụ Miễn phí)",
        en: "4. HS Codes & 21-Regime FTA Tariffs (2 Free Tools)",
      }),
      tools: Object.freeze(["search_hs_codes", "get_hs_tariff"]),
    }),
    Object.freeze({
      id: "tthc_procedures",
      tier: "free",
      title: Object.freeze({
        vi: "5. Thủ tục Hành chính DVCQG — TTHC (2 công cụ Miễn phí)",
        en: "5. DVCQG Administrative Procedures — TTHC (2 Free Tools)",
      }),
      tools: Object.freeze(["search_procedures", "get_procedure"]),
    }),
    Object.freeze({
      id: "compliance_watch",
      tier: "paid",
      title: Object.freeze({
        vi: "6. Nghĩa vụ Tuân thủ, Tác động & Legal Watch (3 công cụ Trả phí)",
        en: "6. Compliance Obligations, Impact & Legal Watch (3 Paid Tools)",
      }),
      tools: Object.freeze([
        "check_obligations",
        "assess_regulatory_impact",
        "subscribe_changes",
      ]),
    }),
    Object.freeze({
      id: "business_risk",
      tier: "paid",
      title: Object.freeze({
        vi: "7. Rủi ro Doanh nghiệp MST & Hóa đơn ĐT (2 công cụ Trả phí)",
        en: "7. Business Taxpayer & E-Invoice Vendor Risk (2 Paid Tools)",
      }),
      tools: Object.freeze(["check_business_risk", "check_invoice_vendor_risk"]),
    }),
  ]);

  const USAGE_TOOL_DEFAULT_CALLS = Object.freeze({
    search_laws: 120,
    get_article: 80,
    get_law_as_of: 30,
    check_effectiveness: 60,
    compare_versions: 25,
    get_related_laws: 30,
    get_recent_changes: 20,
    get_wiki_topic: 25,
    verify_citation: 90,
    search_precedents: 30,
    get_precedent: 20,
    search_templates: 30,
    get_template: 20,
    search_hs_codes: 80,
    get_hs_tariff: 60,
    search_procedures: 60,
    get_procedure: 40,
    check_obligations: 40,
    assess_regulatory_impact: 20,
    subscribe_changes: 5,
    check_business_risk: 150,
    check_invoice_vendor_risk: 200,
  });

  const USAGE_PLANNER_PRESETS = Object.freeze({
    solo_research: Object.freeze({
      seats: 1,
      toolCalls: Object.freeze({
        search_laws: 120,
        get_article: 80,
        check_effectiveness: 60,
        verify_citation: 90,
        search_precedents: 20,
        search_templates: 20,
        search_procedures: 30,
      }),
    }),
    import_export: Object.freeze({
      seats: 3,
      toolCalls: Object.freeze({
        search_laws: 60,
        check_effectiveness: 40,
        search_hs_codes: 250,
        get_hs_tariff: 200,
        search_procedures: 120,
        get_procedure: 80,
      }),
    }),
    law_firm: Object.freeze({
      seats: 10,
      toolCalls: Object.freeze({
        search_laws: 250,
        get_article: 180,
        get_law_as_of: 60,
        check_effectiveness: 120,
        compare_versions: 50,
        get_related_laws: 60,
        verify_citation: 200,
        search_precedents: 80,
        get_precedent: 50,
        search_templates: 60,
        get_template: 40,
        assess_regulatory_impact: 30,
        subscribe_changes: 4,
      }),
    }),
    accounting_erp: Object.freeze({
      seats: 5,
      toolCalls: Object.freeze({
        search_laws: 100,
        check_effectiveness: 80,
        verify_citation: 100,
        search_procedures: 50,
        get_procedure: 30,
        check_obligations: 60,
        subscribe_changes: 5,
        check_business_risk: 300,
        check_invoice_vendor_risk: 500,
      }),
    }),
    ai_agent_saas: Object.freeze({
      seats: 25,
      toolCalls: Object.freeze({
        search_laws: 300,
        get_article: 200,
        get_law_as_of: 50,
        check_effectiveness: 150,
        compare_versions: 40,
        get_related_laws: 60,
        get_recent_changes: 30,
        get_wiki_topic: 50,
        verify_citation: 250,
        search_precedents: 40,
        get_precedent: 25,
        search_templates: 50,
        get_template: 30,
        search_hs_codes: 80,
        get_hs_tariff: 60,
        search_procedures: 80,
        get_procedure: 50,
        check_obligations: 60,
        assess_regulatory_impact: 30,
        subscribe_changes: 4,
        check_business_risk: 120,
        check_invoice_vendor_risk: 180,
      }),
    }),
  });

  function formatUsageInteger(num, langKey = state.lang) {
    const rounded = Math.max(0, Math.round(Number(num) || 0));
    const sep = langKey === "en" ? "," : ".";
    return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  }

  function parseStrictUsageInt(raw, min, max) {
    const str = String(raw ?? "").trim();
    if (!/^\d+$/.test(str)) {
      return { valid: false, value: null };
    }
    const parsed = Number.parseInt(str, 10);
    if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
      return { valid: false, value: null };
    }
    return { valid: true, value: parsed };
  }

  function getUsagePlannerToolCatalog() {
    const groupByTool = new Map();
    for (const grp of USAGE_PLANNER_WORKFLOW_GROUPS) {
      for (const toolName of grp.tools) {
        groupByTool.set(toolName, grp.id);
      }
    }
    return (DATA.tools || []).map((tool) => {
      const tier = tool.tier === "paid" ? "paid" : "free";
      const fallbackGroup = tier === "paid" ? "compliance_watch" : "law_search";
      return {
        index: tool.index,
        name: tool.name,
        tier,
        mutating: Boolean(tool.mutating),
        groupId: groupByTool.get(tool.name) || fallbackGroup,
        viTitle: tool.viTitle || tool.name,
        enTitle: tool.enTitle || tool.name,
        sampleArgs: tool.sampleArgs || {},
        defaultCalls: USAGE_TOOL_DEFAULT_CALLS[tool.name] || 20,
      };
    });
  }

  function applyUsagePlannerPreset(presetKey, shouldRender = true) {
    const preset = USAGE_PLANNER_PRESETS[presetKey] || USAGE_PLANNER_PRESETS.solo_research;
    const resolvedKey = Object.hasOwn(USAGE_PLANNER_PRESETS, presetKey)
      ? presetKey
      : "solo_research";
    state.usagePreset = resolvedKey;
    state.usageSeatsRaw = String(preset.seats);
    const catalog = getUsagePlannerToolCatalog();
    const nextEnabled = {};
    const nextCalls = {};
    for (const tool of catalog) {
      const presetCalls = preset.toolCalls[tool.name];
      if (presetCalls !== undefined && presetCalls > 0) {
        nextEnabled[tool.name] = true;
        nextCalls[tool.name] = String(presetCalls);
      } else {
        nextEnabled[tool.name] = false;
        nextCalls[tool.name] = "0";
      }
    }
    state.usageEnabledByTool = nextEnabled;
    state.usageCallsByToolRaw = nextCalls;

    const seatsInputEl = document.getElementById("usage-planner-seats-input");
    if (seatsInputEl) {
      seatsInputEl.value = state.usageSeatsRaw;
    }
    if (shouldRender) {
      renderApiUsageEstimator();
    }
  }

  function evaluateApiUsagePlan({ seats, enabledByTool, callsByTool } = {}) {
    const catalog = getUsagePlannerToolCatalog();
    const catalogFreeTotal = catalog.filter((item) => item.tier === "free").length;
    const catalogPaidTotal = catalog.filter((item) => item.tier === "paid").length;

    const seatsCheck = parseStrictUsageInt(seats, 1, 10000);
    if (!seatsCheck.valid) {
      return {
        valid: false,
        errorCode: "INVALID_SEATS",
        errorTool: null,
        seats: null,
        catalogTotal: catalog.length,
        catalogFreeTotal,
        catalogPaidTotal,
        selectedTools: [],
        groupBreakdown: [],
        counts: {
          activeTools: 0,
          activeFreeTools: 0,
          activePaidTools: 0,
          totalMonthlyCalls: 0,
          freeMonthlyCalls: 0,
          paidMonthlyCalls: 0,
          dailyAvgCalls: 0,
          freeCallSharePct: 0,
          paidCallSharePct: 0,
        },
        recommendedTier: "none",
        requiresWriteRole: false,
      };
    }

    const validSeats = seatsCheck.value;
    const enabledMap = enabledByTool || {};
    const callsMap = callsByTool || {};
    const selectedTools = [];

    for (const tool of catalog) {
      const isEnabled = Boolean(enabledMap[tool.name]);
      if (!isEnabled) continue;
      const callsCheck = parseStrictUsageInt(callsMap[tool.name], 0, 10000000);
      if (!callsCheck.valid) {
        return {
          valid: false,
          errorCode: "INVALID_CALL_VOLUME",
          errorTool: tool.name,
          seats: validSeats,
          catalogTotal: catalog.length,
          catalogFreeTotal,
          catalogPaidTotal,
          selectedTools: [],
          groupBreakdown: [],
          counts: {
            activeTools: 0,
            activeFreeTools: 0,
            activePaidTools: 0,
            totalMonthlyCalls: 0,
            freeMonthlyCalls: 0,
            paidMonthlyCalls: 0,
            dailyAvgCalls: 0,
            freeCallSharePct: 0,
            paidCallSharePct: 0,
          },
          recommendedTier: "none",
          requiresWriteRole: false,
        };
      }
      const monthlyCalls = callsCheck.value * validSeats;
      selectedTools.push({
        ...tool,
        callsPerSeat: callsCheck.value,
        monthlyCalls,
      });
    }

    let activeFreeTools = 0;
    let activePaidTools = 0;
    let freeMonthlyCalls = 0;
    let paidMonthlyCalls = 0;
    let requiresWriteRole = false;

    for (const item of selectedTools) {
      if (item.tier === "paid") {
        activePaidTools += 1;
        paidMonthlyCalls += item.monthlyCalls;
      } else {
        activeFreeTools += 1;
        freeMonthlyCalls += item.monthlyCalls;
      }
      if (item.mutating) {
        requiresWriteRole = true;
      }
    }

    const totalMonthlyCalls = freeMonthlyCalls + paidMonthlyCalls;
    let freeCallSharePct =
      totalMonthlyCalls > 0 ? Math.round((freeMonthlyCalls / totalMonthlyCalls) * 100) : 0;
    if (freeMonthlyCalls > 0 && paidMonthlyCalls > 0) {
      freeCallSharePct = Math.max(1, Math.min(99, freeCallSharePct));
    }
    const paidCallSharePct = totalMonthlyCalls > 0 ? 100 - freeCallSharePct : 0;
    const dailyAvgCalls = totalMonthlyCalls > 0 ? Math.ceil(totalMonthlyCalls / 30) : 0;

    let recommendedTier = "none";
    if (selectedTools.length > 0) {
      recommendedTier = activePaidTools > 0 ? "paid" : "free";
    }

    const selectedByGroup = new Map();
    for (const item of selectedTools) {
      if (!selectedByGroup.has(item.groupId)) selectedByGroup.set(item.groupId, []);
      selectedByGroup.get(item.groupId).push(item);
    }

    const groupBreakdown = USAGE_PLANNER_WORKFLOW_GROUPS.map((grp) => {
      const grpTools = catalog.filter((tool) => tool.groupId === grp.id);
      const activeItems = selectedByGroup.get(grp.id) || [];
      const grpMonthlyCalls = activeItems.reduce((acc, item) => acc + item.monthlyCalls, 0);
      const sharePct =
        totalMonthlyCalls > 0 ? Math.round((grpMonthlyCalls / totalMonthlyCalls) * 100) : 0;
      return {
        id: grp.id,
        tier: grp.tier,
        title: grp.title,
        totalTools: grpTools.length,
        activeTools: activeItems.length,
        monthlyCalls: grpMonthlyCalls,
        sharePct,
      };
    });

    return {
      valid: true,
      errorCode: null,
      errorTool: null,
      seats: validSeats,
      catalogTotal: catalog.length,
      catalogFreeTotal,
      catalogPaidTotal,
      selectedTools,
      groupBreakdown,
      counts: {
        activeTools: selectedTools.length,
        activeFreeTools,
        activePaidTools,
        totalMonthlyCalls,
        freeMonthlyCalls,
        paidMonthlyCalls,
        dailyAvgCalls,
        freeCallSharePct,
        paidCallSharePct,
      },
      recommendedTier,
      requiresWriteRole,
    };
  }

  function buildUsagePlannerSnippets(plan, options = {}) {
    const env = options.env === "beta" ? "beta" : "prod";
    const client = ["curl", "cli", "typescript", "python", "mcp-json"].includes(options.client)
      ? options.client
      : "curl";
    const restBase = env === "beta" ? "https://beta-api.dos.ai/v1/law" : "https://api.dos.ai/v1/law";
    const mcpEndpoint =
      env === "beta" ? "https://beta-api.dos.ai/mcp/law" : "https://api.dos.ai/mcp/law";

    if (!plan || !plan.valid || plan.selectedTools.length === 0) {
      return { valid: false, env, client, restBase, mcpEndpoint, snippet: "" };
    }

    const sortedByVolume = [...plan.selectedTools].sort(
      (a, b) => b.monthlyCalls - a.monthlyCalls || a.index - b.index
    );
    const primaryFree = sortedByVolume.find((item) => item.tier === "free" && !item.mutating) || null;
    const primaryReadOnlyPaid =
      sortedByVolume.find((item) => item.tier === "paid" && !item.mutating) || null;
    const mutatingTools = sortedByVolume.filter((item) => item.mutating);
    const featuredReadOnlyTools = [primaryFree, primaryReadOnlyPaid].filter(Boolean);
    const enabledNames = plan.selectedTools.map((item) => item.name);

    if (client === "curl") {
      const initPayload = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "dos-luat-usage-plan", version: "0.49.0" },
        },
      });
      const initializedPayload = JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/initialized",
        params: {},
      });
      const lines = [
        `# 1. Check active commercial tier & quotas (Free REST v1 route)`,
        `curl -sS -X GET '${escapeShellSingleQuote(`${restBase}/entitlements`)}' \\`,
        '  -H "Authorization: Bearer ${DOS_API_KEY}"',
        "",
        `# 2. Initialize Streamable HTTP MCP 2025-03-26 session (${plan.counts.activeTools}/${plan.catalogTotal} planned tools) & capture Mcp-Session-Id`,
        `MCP_SESSION_ID=$(curl -sS -D - -o /dev/null -X POST '${escapeShellSingleQuote(mcpEndpoint)}' \\`,
        '  -H "Authorization: Bearer ${DOS_API_KEY}" \\',
        '  -H "Content-Type: application/json" \\',
        '  -H "Accept: application/json, text/event-stream" \\',
        '  -H "MCP-Protocol-Version: 2025-03-26" \\',
        `  -d '${escapeShellSingleQuote(initPayload)}' | awk 'tolower($1)=="mcp-session-id:" {gsub(/\\r/, "", $2); print $2; exit}')`,
        "",
        "# 3. Send notifications/initialized (forward Mcp-Session-Id when issued)",
        `curl -sS -X POST '${escapeShellSingleQuote(mcpEndpoint)}' \\`,
        '  -H "Authorization: Bearer ${DOS_API_KEY}" \\',
        '  -H "Content-Type: application/json" \\',
        '  -H "Accept: application/json, text/event-stream" \\',
        '  -H "MCP-Protocol-Version: 2025-03-26" \\',
        '  ${MCP_SESSION_ID:+-H} ${MCP_SESSION_ID:+"Mcp-Session-Id: $MCP_SESSION_ID"} \\',
        `  -d '${escapeShellSingleQuote(initializedPayload)}'`,
      ];

      featuredReadOnlyTools.forEach((tool, idx) => {
        const rpcPayload = JSON.stringify({
          jsonrpc: "2.0",
          id: idx + 2,
          method: "tools/call",
          params: {
            name: tool.name,
            arguments: tool.sampleArgs,
          },
        });
        lines.push(
          "",
          `# ${idx + 4}. Sample read-only ${tool.tier.toUpperCase()} MCP tool: ${tool.name} (${tool.monthlyCalls} calls/mo planned)`,
          `curl -sS -X POST '${escapeShellSingleQuote(mcpEndpoint)}' \\`,
          '  -H "Authorization: Bearer ${DOS_API_KEY}" \\',
          '  -H "Content-Type: application/json" \\',
          '  -H "Accept: application/json, text/event-stream" \\',
          '  -H "MCP-Protocol-Version: 2025-03-26" \\',
          '  ${MCP_SESSION_ID:+-H} ${MCP_SESSION_ID:+"Mcp-Session-Id: $MCP_SESSION_ID"} \\',
          `  -d '${escapeShellSingleQuote(rpcPayload)}'`
        );
      });

      for (const tool of mutatingTools) {
        const rpcPayload = JSON.stringify({
          jsonrpc: "2.0",
          id: 99,
          method: "tools/call",
          params: {
            name: tool.name,
            arguments: tool.sampleArgs,
          },
        });
        lines.push(
          "",
          `# WARNING: ${tool.name} is a mutating WRITE tool (creates a live subscription; replace webhook_url before uncommenting):`,
          `# curl -sS -X POST '${escapeShellSingleQuote(mcpEndpoint)}' \\`,
          '#   -H "Authorization: Bearer ${DOS_API_KEY}" \\',
          '#   -H "Content-Type: application/json" \\',
          '#   -H "Accept: application/json, text/event-stream" \\',
          '#   -H "MCP-Protocol-Version: 2025-03-26" \\',
          '#   ${MCP_SESSION_ID:+-H} ${MCP_SESSION_ID:+"Mcp-Session-Id: $MCP_SESSION_ID"} \\',
          `#   -d '${escapeShellSingleQuote(rpcPayload)}'`
        );
      }

      return { valid: true, env, client, restBase, mcpEndpoint, snippet: lines.join("\n") };
    }

    if (client === "cli") {
      const lines = [
        "# 1. Verify connectivity, key & MCP 2025-03-26 handshake (dos-law-check)",
        `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check doctor --base-url '${escapeShellSingleQuote(restBase)}' --mcp-endpoint '${escapeShellSingleQuote(mcpEndpoint)}'`,
        "",
        "# 2. Offline 22-tool contract smoke test (zero live quota consumed)",
        "npx --package @dos.ai/law dos-law-check mcp-test --mock --all --json",
      ];

      for (const tool of featuredReadOnlyTools) {
        const argsJson = JSON.stringify(tool.sampleArgs);
        lines.push(
          "",
          `# 3. Live read-only MCP verification for ${tool.name} (${tool.tier.toUpperCase()})`,
          `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check mcp-test --endpoint '${escapeShellSingleQuote(mcpEndpoint)}' --tool '${escapeShellSingleQuote(tool.name)}' --args '${escapeShellSingleQuote(argsJson)}'`
        );
      }

      for (const tool of mutatingTools) {
        const argsJson = JSON.stringify(tool.sampleArgs);
        lines.push(
          "",
          `# WARNING: ${tool.name} is a mutating WRITE tool (creates a live subscription; replace webhook_url before uncommenting):`,
          `# DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check mcp-test --endpoint '${escapeShellSingleQuote(mcpEndpoint)}' --tool '${escapeShellSingleQuote(tool.name)}' --args '${escapeShellSingleQuote(argsJson)}'`
        );
      }

      return { valid: true, env, client, restBase, mcpEndpoint, snippet: lines.join("\n") };
    }

    if (client === "typescript") {
      const lines = [
        'import { DosLawClient, DosLawMcpClient } from "@dos.ai/law";',
        "",
        `// Planned tier: ${plan.recommendedTier.toUpperCase()} (${plan.counts.activeFreeTools} Free / ${plan.counts.activePaidTools} Paid MCP tools)`,
        `// Check live pricing & plan quotas at https://luat.app and https://dos.ai`,
        "const rest = new DosLawClient({",
        "  apiKey: process.env.DOS_API_KEY!,",
        `  baseUrl: ${JSON.stringify(restBase)},`,
        "});",
        "const mcp = new DosLawMcpClient({",
        "  apiKey: process.env.DOS_API_KEY!,",
        `  endpoint: ${JSON.stringify(mcpEndpoint)},`,
        "});",
        "",
        "const entitlements = await rest.getEntitlements();",
        'console.log("Active tier:", entitlements.tier);',
        "await mcp.initialize();",
      ];
      for (const tool of featuredReadOnlyTools) {
        lines.push(
          "",
          `// Read-only ${tool.tier.toUpperCase()} tool: ${tool.name}`,
          `const res_${tool.name} = await mcp.callTool(${JSON.stringify(tool.name)}, ${JSON.stringify(tool.sampleArgs, null, 2)});`,
          `console.log(${JSON.stringify(tool.name)}, res_${tool.name});`
        );
      }
      for (const tool of mutatingTools) {
        lines.push(
          "",
          `// WARNING: ${tool.name} is a mutating WRITE tool (creates a live subscription; replace webhook_url before uncommenting):`,
          `// const res_${tool.name} = await mcp.callTool(${JSON.stringify(tool.name)}, ${JSON.stringify(tool.sampleArgs)});`
        );
      }
      return { valid: true, env, client, restBase, mcpEndpoint, snippet: lines.join("\n") };
    }

    if (client === "python") {
      const pyLiteral = (val) =>
        JSON.stringify(val, null, 2)
          .replace(/\btrue\b/g, "True")
          .replace(/\bfalse\b/g, "False")
          .replace(/\bnull\b/g, "None");
      const lines = [
        "import os",
        "from dos_law import DosLawClient, DosLawMcpClient",
        "",
        `# Planned tier: ${plan.recommendedTier.toUpperCase()} (${plan.counts.activeFreeTools} Free / ${plan.counts.activePaidTools} Paid MCP tools)`,
        "# Check live pricing & plan quotas at https://luat.app and https://dos.ai",
        `rest = DosLawClient(api_key=os.environ["DOS_API_KEY"], base_url=${JSON.stringify(restBase)})`,
        `mcp = DosLawMcpClient(api_key=os.environ["DOS_API_KEY"], endpoint=${JSON.stringify(mcpEndpoint)})`,
        "",
        "entitlements = rest.get_entitlements()",
        'print("Active tier:", entitlements.get("tier"))',
        "mcp.initialize()",
      ];
      for (const tool of featuredReadOnlyTools) {
        lines.push(
          "",
          `# Read-only ${tool.tier.toUpperCase()} tool: ${tool.name}`,
          `res_${tool.name} = mcp.call_tool(${JSON.stringify(tool.name)}, ${pyLiteral(tool.sampleArgs)})`,
          `print(${JSON.stringify(tool.name)}, res_${tool.name})`
        );
      }
      for (const tool of mutatingTools) {
        lines.push(
          "",
          `# WARNING: ${tool.name} is a mutating WRITE tool (creates a live subscription; replace webhook_url before uncommenting):`,
          `# res_${tool.name} = mcp.call_tool(${JSON.stringify(tool.name)}, ${pyLiteral(tool.sampleArgs).replace(/\n/g, " ")})`
        );
      }
      return { valid: true, env, client, restBase, mcpEndpoint, snippet: lines.join("\n") };
    }

    // mcp-json (.mcp.json)
    const mcpConfig = {
      mcpServers: {
        "dos-law": {
          type: "http",
          url: mcpEndpoint,
          headers: {
            Authorization: "Bearer ${DOS_API_KEY}",
            "MCP-Protocol-Version": "2025-03-26",
          },
          _usagePlanNote: {
            recommendedTier: plan.recommendedTier,
            freeToolsCount: plan.counts.activeFreeTools,
            paidToolsCount: plan.counts.activePaidTools,
            plannedTools: enabledNames,
            livePricingUrl: "https://luat.app/api-mcp",
          },
        },
      },
    };
    return {
      valid: true,
      env,
      client,
      restBase,
      mcpEndpoint,
      snippet: JSON.stringify(mcpConfig, null, 2),
    };
  }

  function ensureUsagePlannerInitialized() {
    if (Object.keys(state.usageEnabledByTool).length === 0) {
      applyUsagePlannerPreset(state.usagePreset || "solo_research", false);
    }
  }

  function updateUsagePlannerGroupSubtotals(plan) {
    const mountEl = document.getElementById("usage-planner-tools-mount");
    if (!mountEl) return;
    if (!plan || !plan.valid) {
      for (const subEl of mountEl.querySelectorAll("[data-usage-group-subtotal]")) {
        subEl.textContent = "—";
      }
      return;
    }
    const langKey = state.lang === "en" ? "en" : "vi";
    for (const grp of plan.groupBreakdown) {
      const subEl = mountEl.querySelector(`[data-usage-group-subtotal="${grp.id}"]`);
      if (subEl) {
        subEl.textContent = t(
          "usageGroupSubtotal",
          grp.activeTools,
          grp.totalTools,
          formatUsageInteger(grp.monthlyCalls, langKey)
        );
      }
    }
  }

  function renderUsagePlannerToolsMatrix() {
    const mountEl = document.getElementById("usage-planner-tools-mount");
    if (!mountEl) return;
    ensureUsagePlannerInitialized();

    const langKey = state.lang === "en" ? "en" : "vi";
    const filter = state.usageTierFilter || "all";
    const catalog = getUsagePlannerToolCatalog();
    const byGroup = new Map();
    for (const tool of catalog) {
      if (filter !== "all" && tool.tier !== filter) continue;
      if (!byGroup.has(tool.groupId)) byGroup.set(tool.groupId, []);
      byGroup.get(tool.groupId).push(tool);
    }

    mountEl.replaceChildren();

    for (const grp of USAGE_PLANNER_WORKFLOW_GROUPS) {
      const toolsInGroup = byGroup.get(grp.id);
      if (!toolsInGroup || toolsInGroup.length === 0) continue;

      const listEl = el("div", { className: "usage-tool-list" });
      for (const tool of toolsInGroup) {
        const isChecked = Boolean(state.usageEnabledByTool[tool.name]);
        const rawCalls = state.usageCallsByToolRaw[tool.name] ?? "0";
        const checkId = `usage-tool-chk-${tool.name}`;
        const callsId = `usage-tool-calls-${tool.name}`;

        const checkbox = el("input", {
          id: checkId,
          type: "checkbox",
          className: "usage-tool-checkbox",
          "data-usage-tool": tool.name,
        });
        checkbox.checked = isChecked;

        const callsInput = el("input", {
          id: callsId,
          type: "text",
          inputmode: "numeric",
          spellcheck: "false",
          autocomplete: "off",
          className: "usage-calls-input",
          "data-usage-calls-tool": tool.name,
          "aria-label": t("usageCallsInputAria", tool.name),
          "aria-invalid": "false",
          value: rawCalls,
        });
        callsInput.value = rawCalls;

        const rowEl = el(
          "div",
          {
            className: `usage-tool-row${tool.tier === "paid" ? " is-paid" : ""}${isChecked ? " is-active" : ""}`,
            "data-usage-row": tool.name,
            "data-tool-tier": tool.tier,
          },
          el(
            "div",
            { className: "usage-tool-check-wrap" },
            checkbox,
            el(
              "label",
              { className: "usage-tool-label", for: checkId },
              el(
                "span",
                { className: "usage-tool-name-line" },
                el("code", {}, tool.name),
                el(
                  "span",
                  { className: `badge ${tool.tier === "free" ? "badge-free" : "badge-paid"}` },
                  tool.tier === "free" ? t("badgeFree") : t("badgePaid")
                ),
                tool.mutating
                  ? el("span", { className: "badge badge-accent" }, t("usageMutatingChip"))
                  : null
              ),
              el("span", { className: "usage-tool-title-sub" }, langKey === "en" ? tool.enTitle : tool.viTitle)
            )
          ),
          el(
            "div",
            { className: "usage-calls-wrap" },
            el("label", { className: "usage-calls-label", for: callsId }, t("usageCallsPerSeatLabel")),
            callsInput
          )
        );

        checkbox.addEventListener("change", () => {
          state.usagePreset = "custom";
          state.usageEnabledByTool[tool.name] = Boolean(checkbox.checked);
          if (checkbox.checked) {
            const curCheck = parseStrictUsageInt(state.usageCallsByToolRaw[tool.name], 0, 10000000);
            if (!curCheck.valid || curCheck.value === 0) {
              state.usageCallsByToolRaw[tool.name] = String(tool.defaultCalls);
              callsInput.value = String(tool.defaultCalls);
            }
            rowEl.classList.add("is-active");
          } else {
            callsInput.setAttribute("aria-invalid", "false");
            rowEl.classList.remove("is-active");
          }
          renderUsagePlannerResults();
        });

        callsInput.addEventListener("input", () => {
          state.usagePreset = "custom";
          state.usageCallsByToolRaw[tool.name] = callsInput.value;
          const parsed = parseStrictUsageInt(callsInput.value, 0, 10000000);
          if (parsed.valid && parsed.value > 0 && !checkbox.checked) {
            checkbox.checked = true;
            state.usageEnabledByTool[tool.name] = true;
            rowEl.classList.add("is-active");
          }
          renderUsagePlannerResults();
        });

        listEl.append(rowEl);
      }

      const groupCard = el(
        "section",
        { className: "usage-group-card", "data-usage-group": grp.id },
        el(
          "div",
          { className: "usage-group-head" },
          el("h5", { className: "usage-group-title" }, grp.title[langKey]),
          el(
            "div",
            { className: "usage-group-meta" },
            el(
              "span",
              { className: `badge ${grp.tier === "free" ? "badge-free" : "badge-paid"}` },
              grp.tier === "free" ? t("badgeFree") : t("badgePaid")
            ),
            el("span", { className: "badge", "data-usage-group-subtotal": grp.id }, "—")
          )
        ),
        listEl
      );
      mountEl.append(groupCard);
    }
  }

  function renderUsagePlannerResults() {
    const seatsInputEl = document.getElementById("usage-planner-seats-input");
    const envSelectEl = document.getElementById("usage-planner-env-select");
    const clientSelectEl = document.getElementById("usage-planner-client-select");
    const announcerEl = document.getElementById("usage-planner-status-announcer");
    const summaryOutEl = document.getElementById("usage-planner-summary-output");
    const snippetsOutEl = document.getElementById("usage-planner-snippets-output");
    if (!summaryOutEl || !snippetsOutEl) return;

    ensureUsagePlannerInitialized();

    const langKey = state.lang === "en" ? "en" : "vi";
    const seatsRaw = seatsInputEl ? seatsInputEl.value : state.usageSeatsRaw;
    state.usageSeatsRaw = seatsRaw;
    const env = envSelectEl ? envSelectEl.value : state.usageEnv;
    state.usageEnv = env === "beta" ? "beta" : "prod";
    const client = clientSelectEl ? clientSelectEl.value : state.usageClient;
    state.usageClient = client || "curl";

    for (const btn of document.querySelectorAll(".usage-preset-btn")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.usagePreset === state.usagePreset));
    }

    const plan = evaluateApiUsagePlan({
      seats: seatsRaw,
      enabledByTool: state.usageEnabledByTool,
      callsByTool: state.usageCallsByToolRaw,
    });

    if (seatsInputEl) {
      seatsInputEl.setAttribute("aria-invalid", plan.errorCode === "INVALID_SEATS" ? "true" : "false");
    }
    const mountEl = document.getElementById("usage-planner-tools-mount");
    if (mountEl) {
      for (const inp of mountEl.querySelectorAll(".usage-calls-input")) {
        const toolName = inp.getAttribute("data-usage-calls-tool");
        inp.setAttribute(
          "aria-invalid",
          plan.errorCode === "INVALID_CALL_VOLUME" && plan.errorTool === toolName ? "true" : "false"
        );
      }
    }

    summaryOutEl.replaceChildren();
    snippetsOutEl.replaceChildren();

    if (!plan.valid) {
      updateUsagePlannerGroupSubtotals(plan);
      const errMsg =
        plan.errorCode === "INVALID_SEATS"
          ? t("usageErrSeats")
          : t("usageErrCalls", plan.errorTool || "");
      if (announcerEl) announcerEl.textContent = errMsg;
      summaryOutEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${errMsg}`),
          el("span", { className: "badge" }, plan.errorCode)
        )
      );
      snippetsOutEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${errMsg}`),
          el("span", { className: "badge" }, plan.errorCode)
        )
      );
      return;
    }

    updateUsagePlannerGroupSubtotals(plan);

    const fmtTotal = formatUsageInteger(plan.counts.totalMonthlyCalls, langKey);
    const fmtFree = formatUsageInteger(plan.counts.freeMonthlyCalls, langKey);
    const fmtPaid = formatUsageInteger(plan.counts.paidMonthlyCalls, langKey);
    const fmtDaily = formatUsageInteger(plan.counts.dailyAvgCalls, langKey);
    const fmtSeats = formatUsageInteger(plan.seats, langKey);

    let tierBannerClass = "status-banner status-warn";
    let tierBannerText = t("usageTierBannerNone");
    let tierBadgeClass = "badge";
    let tierBadgeText = t("usageBadgeTierNone");

    if (plan.recommendedTier === "free") {
      tierBannerClass = "status-banner status-valid";
      tierBannerText = t(
        "usageTierBannerFree",
        plan.counts.activeFreeTools,
        plan.catalogFreeTotal,
        fmtTotal
      );
      tierBadgeClass = "badge badge-free";
      tierBadgeText = t("usageBadgeTierFree");
    } else if (plan.recommendedTier === "paid") {
      tierBannerClass = "status-banner status-warn";
      tierBannerText = t(
        "usageTierBannerPaid",
        plan.counts.activePaidTools,
        plan.catalogPaidTotal,
        fmtTotal
      );
      tierBadgeClass = "badge badge-paid";
      tierBadgeText = t("usageBadgeTierPaid");
    }

    if (announcerEl) {
      announcerEl.textContent = t(
        "usageAnnounceUpdated",
        plan.counts.activeTools,
        plan.catalogTotal,
        fmtTotal,
        tierBadgeText
      );
    }

    summaryOutEl.append(
      el(
        "div",
        { className: tierBannerClass },
        el("span", { className: "status-banner-title" }, tierBannerText),
        el("span", { className: tierBadgeClass }, tierBadgeText)
      )
    );

    if (plan.requiresWriteRole) {
      summaryOutEl.append(
        el("div", { className: "callout callout-warn", role: "note" }, t("usageWriteRoleAlert"))
      );
    }

    summaryOutEl.append(
      el(
        "div",
        { className: "kv-grid" },
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("usageKpiToolsLabel")),
          el(
            "code",
            {},
            t(
              "usageKpiToolsValue",
              plan.counts.activeTools,
              plan.catalogTotal,
              plan.counts.activeFreeTools,
              plan.catalogFreeTotal,
              plan.counts.activePaidTools,
              plan.catalogPaidTotal
            )
          )
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("usageKpiMonthlyLabel")),
          el("code", {}, t("usageKpiMonthlyValue", fmtTotal, fmtSeats))
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("usageKpiSplitLabel")),
          el(
            "code",
            {},
            t(
              "usageKpiSplitValue",
              fmtFree,
              plan.counts.freeCallSharePct,
              fmtPaid,
              plan.counts.paidCallSharePct
            )
          )
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("usageKpiDailyLabel")),
          el("code", {}, t("usageKpiDailyValue", fmtDaily))
        )
      )
    );

    // Accessible Free vs Paid visual split bar
    const barTrack = el("div", {
      className: "usage-bar-track",
      role: "img",
      "aria-label": t(
        "usageBarAriaLabel",
        plan.counts.freeCallSharePct,
        plan.counts.paidCallSharePct,
        fmtFree,
        fmtPaid
      ),
    });
    if (plan.counts.freeCallSharePct > 0) {
      const freeBar = el("span", { className: "usage-bar-free" });
      setStylePropSafe(freeBar, "width", `${plan.counts.freeCallSharePct}%`);
      barTrack.append(freeBar);
    }
    if (plan.counts.paidCallSharePct > 0) {
      const paidBar = el("span", { className: "usage-bar-paid" });
      setStylePropSafe(paidBar, "width", `${plan.counts.paidCallSharePct}%`);
      barTrack.append(paidBar);
    }
    summaryOutEl.append(
      barTrack,
      el(
        "p",
        { className: "bitemporal-meta-row" },
        el(
          "span",
          {},
          t("usageBarLegend", plan.counts.freeCallSharePct, plan.counts.paidCallSharePct)
        )
      )
    );

    // Semantic breakdown table
    const tbody = el("tbody");
    for (const grp of plan.groupBreakdown) {
      tbody.append(
        el(
          "tr",
          {},
          el("th", { scope: "row" }, grp.title[langKey]),
          el(
            "td",
            {},
            el(
              "span",
              { className: `badge ${grp.tier === "free" ? "badge-free" : "badge-paid"}` },
              grp.tier === "free" ? t("badgeFree") : t("badgePaid")
            )
          ),
          el("td", {}, `${grp.activeTools}/${grp.totalTools}`),
          el("td", {}, formatUsageInteger(grp.monthlyCalls, langKey)),
          el(
            "td",
            {},
            grp.monthlyCalls > 0 && grp.sharePct === 0 ? "<1%" : `${grp.sharePct}%`
          )
        )
      );
    }

    summaryOutEl.append(
      el(
        "div",
        { className: "usage-table-wrap" },
        el(
          "table",
          { className: "usage-table" },
          el("caption", {}, t("usageTableCaption")),
          el(
            "thead",
            {},
            el(
              "tr",
              {},
              el("th", { scope: "col" }, t("usageColWorkflow")),
              el("th", { scope: "col" }, t("usageColTier")),
              el("th", { scope: "col" }, t("usageColTools")),
              el("th", { scope: "col" }, t("usageColMonthly")),
              el("th", { scope: "col" }, t("usageColShare"))
            )
          ),
          tbody
        )
      )
    );

    // Live pricing & quota reference links (explicitly zero invented currency amounts)
    summaryOutEl.append(
      el(
        "div",
        { className: "callout usage-pricing-callout", role: "note" },
        el("strong", {}, t("usagePricingTitle")),
        el("span", {}, t("usagePricingBody")),
        el(
          "div",
          { className: "usage-pricing-links" },
          el(
            "a",
            {
              className: "btn btn-primary",
              href: "https://luat.app",
              target: "_blank",
              rel: "noopener noreferrer",
            },
            t("usageLinkLuatApp")
          ),
          el(
            "a",
            {
              className: "btn btn-teal",
              href: "https://luat.app/api-mcp",
              target: "_blank",
              rel: "noopener noreferrer",
            },
            t("usageLinkApiMcp")
          ),
          el(
            "a",
            {
              className: "btn",
              href: "https://dos.ai",
              target: "_blank",
              rel: "noopener noreferrer",
            },
            t("usageLinkDosAi")
          )
        )
      )
    );

    // Snippets panel
    const snippetRes = buildUsagePlannerSnippets(plan, {
      env: state.usageEnv,
      client: state.usageClient,
      lang: langKey,
    });
    if (!snippetRes.valid) {
      snippetsOutEl.append(
        el(
          "div",
          { className: "status-banner status-warn" },
          el("span", { className: "status-banner-title" }, t("usageSnippetEmpty"))
        )
      );
      return;
    }

    const clientLabelMap = {
      curl: "curl",
      cli: "dos-law-check CLI",
      typescript: "TypeScript (@dos.ai/law)",
      python: "Python (dos-law)",
      "mcp-json": ".mcp.json",
    };
    const envHost = state.usageEnv === "beta" ? "beta-api.dos.ai" : "api.dos.ai";

    snippetsOutEl.append(
      el(
        "div",
        { className: tierBannerClass },
        el(
          "span",
          { className: "status-banner-title" },
          t(
            "usageSnippetSummary",
            clientLabelMap[snippetRes.client] || snippetRes.client,
            envHost,
            plan.counts.activeTools
          )
        ),
        el("span", { className: tierBadgeClass }, tierBadgeText)
      ),
      el("p", { className: "playbook-risk-text" }, t("usageSnippetNote")),
      el("h4", { className: "gpt-subheading" }, t("usageSnippetCopyHeading")),
      makeCopyableCode(
        "usage-planner-setup-snippet",
        snippetRes.snippet,
        `${t("copyBtn")} ${t("usageSnippetCopyHeading")}`
      )
    );
  }

  function renderApiUsageEstimator() {
    ensureUsagePlannerInitialized();
    renderUsagePlannerToolsMatrix();
    renderUsagePlannerResults();
  }

  // --- Interactive Playground 1h: Legal Watch Webhook Simulator & HMAC-SHA256 Payload Tester (#webhook-simulator) ---
  const WEBHOOK_SIMULATOR_DEMO_SECRET = "whsec_demo_local_only_not_for_prod";
  const WEBHOOK_SIMULATOR_DEFAULT_URL = "http://127.0.0.1:8787/webhooks/dos-law";
  const WEBHOOK_SIMULATOR_MODES = Object.freeze(["valid", "replay", "tampered", "duplicate"]);
  const WEBHOOK_SIMULATOR_SNIPPET_TABS = Object.freeze([
    "curl",
    "node",
    "python",
    "go",
    "erp",
    "jira-linear",
  ]);
  const WEBHOOK_SIMULATOR_STARTER_LINKS = Object.freeze([
    {
      key: "node",
      labelKey: "whsimLinkNode",
      href: "https://github.com/DOS/Luat/blob/main/examples/typescript/webhook-receiver.ts",
    },
    {
      key: "python",
      labelKey: "whsimLinkPython",
      href: "https://github.com/DOS/Luat/blob/main/examples/python/webhook_receiver.py",
    },
    {
      key: "go",
      labelKey: "whsimLinkGo",
      href: "https://github.com/DOS/Luat/blob/main/sdks/go/webhooks.go",
    },
    {
      key: "erp",
      labelKey: "whsimLinkErp",
      href: "https://github.com/DOS/Luat/tree/main/examples/erp-misa-bravo-adapter",
    },
    {
      key: "workflow",
      labelKey: "whsimLinkWorkflow",
      href: "https://github.com/DOS/Luat/blob/main/workflows/n8n/legal-watch-webhook-alert.workflow.json",
    },
    {
      key: "schema",
      labelKey: "whsimLinkSchema",
      href: "https://github.com/DOS/Luat/blob/main/specs/webhook-events.schema.json",
    },
  ]);

  const WEBHOOK_SIMULATOR_PRESETS = Object.freeze({
    "law.amended": Object.freeze({
      id: "law.amended",
      schemaEventType: "legal.document.amended",
      recommendedAction: "SYNC_COMPLIANCE_RULES",
      subjectLabel: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      payload: Object.freeze({
        event_type: "legal.document.amended",
        delivery_id: "01960000-0000-7000-8000-000000000581",
        occurred_at: "2026-12-24T08:30:00Z",
        doc_uri: "vn/nd/2020/123-nd-cp",
        node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
        doc_number: "123/2020/NĐ-CP",
        domains: ["tax", "e-invoices"],
        effective_from: "2025-06-01",
        preliminary: false,
        summary:
          "Amended by Decree 70/2025/NĐ-CP (effective 2025-06-01) and VAT Law 48/2024/QH15 (effective 2025-07-01): POS e-invoice scope and 5M VND non-cash payment threshold update.",
      }),
    }),
    "law.repealed": Object.freeze({
      id: "law.repealed",
      schemaEventType: "legal.document.repealed",
      recommendedAction: "SUPERSESSION_DRIFT_ALERT",
      subjectLabel: "vn/nd/2021/01-2021-nd-cp → vn/nd/2025/168-nd-cp",
      payload: Object.freeze({
        event_type: "legal.document.repealed",
        delivery_id: "01960000-0000-7000-8000-000000000582",
        occurred_at: "2025-07-01T00:05:00Z",
        doc_uri: "vn/nd/2021/01-2021-nd-cp",
        doc_number: "01/2021/NĐ-CP",
        domains: ["enterprise", "procedures"],
        effective_from: "2025-07-01",
        preliminary: false,
        summary:
          "Superseded (#545): Decree 01/2021/NĐ-CP on enterprise registration expired on 2025-07-01 and is replaced by Decree 168/2025/NĐ-CP (vn/nd/2025/168-nd-cp); triggers TTHC 2.002043 legal-basis drift alert.",
      }),
    }),
    "business.risk.detected": Object.freeze({
      id: "business.risk.detected",
      schemaEventType: "business.risk.detected",
      recommendedAction: "HOLD",
      subjectLabel: "MST 0101234567 (tax_status_code: 06)",
      payload: Object.freeze({
        event_type: "business.risk.detected",
        delivery_id: "01960000-0000-7000-8000-000000000583",
        occurred_at: "2026-03-15T09:15:00Z",
        doc_uri: "vn/nd/2020/123-nd-cp",
        doc_number: "123/2020/NĐ-CP",
        domains: ["business-risk", "e-invoices", "tax"],
        tax_code: "0101234567",
        tax_status_code: "06",
        effective_from: "2026-03-10",
        summary:
          "Fail-closed HOLD: active tax authority notice for high-risk e-invoice / abandoned business address on MST 0101234567.",
        provenance: Object.freeze({
          record_id: "01960000-0000-7000-8000-000000000901",
          notice_type: "tax_high_risk_invoice",
          source_name: "General Department of Taxation (GDT) Public Risk Bulletin",
          notice_number: "TB-2026/0310-CCT-HN",
          issuing_authority: "Chi cục Thuế khu vực I (Hà Nội)",
          notice_date: "2026-03-10",
          effective_from: "2026-03-10",
          effective_to: null,
          status_summary_verbatim:
            "Người nộp thuế không hoạt động tại địa chỉ đã đăng ký; thuộc diện rủi ro cao về hóa đơn điện tử.",
          amount_vnd: null,
          source_url: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
          synced_at: "2026-03-15T09:10:00Z",
          match_confidence: "exact_mst",
          is_active: true,
        }),
      }),
    }),
    "business.status.changed": Object.freeze({
      id: "business.status.changed",
      schemaEventType: "business.status.changed",
      recommendedAction: "REVIEW_VENDOR",
      subjectLabel: "MST 0101234567 (06 → 00)",
      payload: Object.freeze({
        event_type: "business.status.changed",
        delivery_id: "01960000-0000-7000-8000-000000000584",
        occurred_at: "2026-04-02T07:45:00Z",
        doc_uri: "vn/nd/2020/123-nd-cp",
        doc_number: "123/2020/NĐ-CP",
        domains: ["business-risk", "tax"],
        tax_code: "0101234567",
        tax_status_code: "00",
        previous_tax_status_code: "06",
        effective_from: "2026-04-01",
        summary:
          "Taxpayer status recovered (06 -> 00) and e-invoice suspension lifted for MST 0101234567; route to REVIEW_VENDOR before releasing AP payment hold.",
        provenance: Object.freeze({
          record_id: "01960000-0000-7000-8000-000000000902",
          notice_type: "tax_invoice_suspension_lifted",
          source_name: "General Department of Taxation (GDT) Public Status Bulletin",
          notice_number: "TB-2026/0401-CCT-HN",
          issuing_authority: "Chi cục Thuế khu vực I (Hà Nội)",
          notice_date: "2026-04-01",
          effective_from: "2026-04-01",
          effective_to: null,
          status_summary_verbatim:
            "Người nộp thuế đã khôi phục mã số thuế (trạng thái 00) và chấm dứt biện pháp ngừng sử dụng hóa đơn.",
          amount_vnd: null,
          source_url: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
          synced_at: "2026-04-02T07:40:00Z",
          match_confidence: "exact_mst",
          is_active: false,
        }),
      }),
    }),
  });

  const WHSIM_SIGNED_INT_RE = /^[+-]?[0-9]+$/;
  const WHSIM_CTRL_RE = /[\u0000-\u001f\u007f]/;
  const WHSIM_MAX_UNIX_SECONDS = 8640000000000;
  let whsimRenderSeq = 0;

  function generateWebhookSimUuid() {
    if (typeof globalThis.crypto?.randomUUID === "function") {
      return globalThis.crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (typeof globalThis.crypto?.getRandomValues === "function") {
      globalThis.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function validateWebhookSimUrl(rawUrl) {
    const trimmed = String(rawUrl ?? "").trim();
    if (!trimmed || WHSIM_CTRL_RE.test(trimmed)) return { valid: false, url: "" };
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { valid: false, url: "" };
      }
      return { valid: true, url: parsed.toString() };
    } catch {
      return { valid: false, url: "" };
    }
  }

  function buildTamperedWebhookBody(rawBody) {
    const src = String(rawBody ?? "");
    if (src.includes('"tax_status_code": "06"')) {
      return {
        body: src.replace('"tax_status_code": "06"', '"tax_status_code": "00"'),
        description: '"tax_status_code": "06" → "00"',
      };
    }
    if (src.includes('"tax_status_code": "00"')) {
      return {
        body: src.replace('"tax_status_code": "00"', '"tax_status_code": "03"'),
        description: '"tax_status_code": "00" → "03"',
      };
    }
    if (src.includes('"preliminary": false')) {
      return {
        body: src.replace('"preliminary": false', '"preliminary": true'),
        description: '"preliminary": false → true',
      };
    }
    if (src.includes('"effective_from": "2025-07-01"')) {
      return {
        body: src.replace('"effective_from": "2025-07-01"', '"effective_from": "2099-07-01"'),
        description: '"effective_from": "2025-07-01" → "2099-07-01"',
      };
    }
    return {
      body: `${src} `,
      description: "+1 trailing space byte (0x20)",
    };
  }

  function inferWebhookRecommendedAction(parsedEvent, fallbackAction) {
    if (!parsedEvent || typeof parsedEvent !== "object") return fallbackAction || "INSPECT_PAYLOAD";
    switch (parsedEvent.event_type) {
      case "business.risk.detected":
        return "HOLD";
      case "business.status.changed":
        return "REVIEW_VENDOR";
      case "legal.document.repealed":
        return "SUPERSESSION_DRIFT_ALERT";
      case "legal.document.amended":
        return "SYNC_COMPLIANCE_RULES";
      case "legal.obligation.impacted":
        return "RECOMPUTE_OBLIGATIONS";
      default:
        return fallbackAction || "LOG_AND_NOTIFY";
    }
  }

  async function evaluateWebhookSimulation(input) {
    const {
      secret = WEBHOOK_SIMULATOR_DEMO_SECRET,
      baseTimestamp,
      skewSeconds = 0,
      deliveryId = "",
      rawBody = "",
      url = WEBHOOK_SIMULATOR_DEFAULT_URL,
      mode = "valid",
      presetKey = "law.amended",
      nowSeconds,
    } = input || {};

    const normalizedMode = WEBHOOK_SIMULATOR_MODES.includes(mode) ? mode : "valid";
    const preset = WEBHOOK_SIMULATOR_PRESETS[presetKey] || WEBHOOK_SIMULATOR_PRESETS["law.amended"];
    const cleanSecret = String(secret ?? "");
    const tsRaw = String(baseTimestamp ?? "").trim();
    const skewRaw = String(skewSeconds ?? "0").trim();
    const cleanDeliveryId = String(deliveryId ?? "").trim();
    const bodyText = String(rawBody ?? "");
    const urlCheck = validateWebhookSimUrl(url);

    const parsedBaseTs = WH_INT_RE.test(tsRaw) ? Number.parseInt(tsRaw, 10) : NaN;
    const tsValid =
      WH_INT_RE.test(tsRaw) &&
      Number.isSafeInteger(parsedBaseTs) &&
      parsedBaseTs > 0 &&
      parsedBaseTs <= WHSIM_MAX_UNIX_SECONDS;
    const skewValid =
      WHSIM_SIGNED_INT_RE.test(skewRaw) &&
      Number.isSafeInteger(Number.parseInt(skewRaw, 10)) &&
      Math.abs(Number.parseInt(skewRaw, 10)) <= 86400;
    const deliveryIdValid = WH_UUID_RE.test(cleanDeliveryId);
    const secretValid = cleanSecret.length > 0;

    const errors = [];
    if (!secretValid) errors.push("INVALID_SECRET");
    if (!tsValid) errors.push("INVALID_TIMESTAMP");
    if (!skewValid) errors.push("INVALID_SKEW");
    if (!deliveryIdValid) errors.push("INVALID_DELIVERY_ID");
    if (!urlCheck.valid) errors.push("INVALID_URL");

    const subtleAvailable = Boolean(
      globalThis.crypto?.subtle &&
        typeof globalThis.crypto.subtle.importKey === "function" &&
        typeof globalThis.crypto.subtle.sign === "function"
    );

    if (!subtleAvailable) {
      return {
        valid: false,
        subtleAvailable: false,
        errors: ["WEB_CRYPTO_UNAVAILABLE"],
        fieldValidity: {
          secret: secretValid,
          timestamp: tsValid,
          skew: skewValid,
          deliveryId: deliveryIdValid,
          url: urlCheck.valid,
        },
      };
    }

    if (errors.length > 0) {
      return {
        valid: false,
        subtleAvailable: true,
        errors,
        fieldValidity: {
          secret: secretValid,
          timestamp: tsValid,
          skew: skewValid,
          deliveryId: deliveryIdValid,
          url: urlCheck.valid,
        },
      };
    }

    const baseTs = Number.parseInt(tsRaw, 10);
    const skewInt = Number.parseInt(skewRaw, 10);
    const effectiveTimestamp = baseTs + skewInt;
    const effectiveDate = new Date(effectiveTimestamp * 1000);
    if (
      !Number.isSafeInteger(effectiveTimestamp) ||
      effectiveTimestamp <= 0 ||
      effectiveTimestamp > WHSIM_MAX_UNIX_SECONDS ||
      Number.isNaN(effectiveDate.getTime())
    ) {
      return {
        valid: false,
        subtleAvailable: true,
        errors: ["INVALID_TIMESTAMP"],
        fieldValidity: {
          secret: true,
          timestamp: false,
          skew: true,
          deliveryId: true,
          url: true,
        },
      };
    }

    const nowSec =
      typeof nowSeconds === "number" && Number.isSafeInteger(nowSeconds) && nowSeconds > 0
        ? nowSeconds
        : Math.floor(Date.now() / 1000);

    const tamperResult =
      normalizedMode === "tampered"
        ? buildTamperedWebhookBody(bodyText)
        : { body: bodyText, description: null };
    const wireBody = tamperResult.body;

    const signedRes = await computeBrowserHmacSha256(cleanSecret, `${effectiveTimestamp}.${bodyText}`);
    const recomputedRes = await computeBrowserHmacSha256(
      cleanSecret,
      `${effectiveTimestamp}.${wireBody}`
    );

    const wireSignature = signedRes.signature || "";
    const expectedWireSignature = recomputedRes.signature || "";
    const signatureMatches =
      wireSignature.startsWith("v1=") &&
      WH_HEX64_RE.test(wireSignature.slice(3)) &&
      constantTimeEqual(expectedWireSignature, wireSignature);

    const observedSkew = nowSec - effectiveTimestamp;
    const absSkew = Math.abs(observedSkew);
    const withinReplayWindow = absSkew <= 300;
    const isDuplicate = normalizedMode === "duplicate";
    const secretTooShort = cleanSecret.length < 16;

    const enc = new TextEncoder();
    const wireByteLen = enc.encode(wireBody).length;
    let parsedJson = null;
    let isValidJson = false;
    try {
      parsedJson = JSON.parse(wireBody);
      isValidJson = Boolean(parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson));
    } catch {}

    const eventType =
      (isValidJson && typeof parsedJson.event_type === "string" && parsedJson.event_type) ||
      preset.schemaEventType;
    const subject =
      isValidJson && parsedJson.tax_code
        ? `MST ${parsedJson.tax_code}${parsedJson.tax_status_code ? ` (status ${parsedJson.tax_status_code})` : ""}`
        : isValidJson && (parsedJson.node_uri || parsedJson.doc_uri)
          ? String(parsedJson.node_uri || parsedJson.doc_uri)
          : preset.subjectLabel;
    const recommendedAction = inferWebhookRecommendedAction(parsedJson, preset.recommendedAction);

    let httpStatus = 200;
    let outcomeCode = "PROCESSED";
    let outcomeKind = "valid";
    let receiverResponse = {
      status: "processed",
      delivery_id: cleanDeliveryId,
      event_type: eventType,
      action: recommendedAction,
    };

    if (!withinReplayWindow) {
      httpStatus = 401;
      outcomeCode = "WEBHOOK_REPLAY_EXPIRED";
      outcomeKind = "replay";
      receiverResponse = {
        error: "WEBHOOK_REPLAY_EXPIRED",
        observed_skew_seconds: observedSkew,
        max_allowed_skew_seconds: 300,
      };
    } else if (!signatureMatches) {
      httpStatus = 401;
      outcomeCode = "WEBHOOK_SIGNATURE_INVALID";
      outcomeKind = "tampered";
      receiverResponse = {
        error: "WEBHOOK_SIGNATURE_INVALID",
        delivery_id: cleanDeliveryId,
      };
    } else if (!isValidJson) {
      httpStatus = 400;
      outcomeCode = "invalid_json";
      outcomeKind = "invalid_json";
      receiverResponse = {
        error: "invalid_json",
        delivery_id: cleanDeliveryId,
      };
    } else if (isDuplicate) {
      httpStatus = 200;
      outcomeCode = "IDEMPOTENT_DUPLICATE";
      outcomeKind = "duplicate";
      receiverResponse = {
        status: "duplicate",
        idempotent_deduplicated: true,
        delivery_id: cleanDeliveryId,
        event_type: eventType,
      };
    }

    return {
      valid: true,
      subtleAvailable: true,
      errors: [],
      fieldValidity: {
        secret: true,
        timestamp: true,
        skew: true,
        deliveryId: true,
        url: true,
      },
      mode: normalizedMode,
      presetKey: preset.id,
      usingDemoSecret: cleanSecret === WEBHOOK_SIMULATOR_DEMO_SECRET,
      secretLength: cleanSecret.length,
      secretTooShort,
      baseTimestamp: baseTs,
      skewSeconds: skewInt,
      effectiveTimestamp,
      effectiveTimestampIso: effectiveDate.toISOString(),
      observedSkew,
      absSkew,
      withinReplayWindow,
      deliveryId: cleanDeliveryId,
      url: urlCheck.url,
      rawBody: bodyText,
      wireBody,
      tamperDescription: tamperResult.description,
      wireByteLen,
      isValidJson,
      eventType,
      subject,
      recommendedAction,
      wireSignature,
      expectedWireSignature,
      signatureMatches,
      isDuplicate,
      httpStatus,
      outcomeCode,
      outcomeKind,
      receiverResponse,
    };
  }

  function buildWebhookSimulatorSnippets(simResult) {
    if (!simResult || !simResult.valid) {
      return {
        valid: false,
        snippets: {
          curl: "",
          node: "",
          python: "",
          go: "",
          erp: "",
          "jira-linear": "",
        },
      };
    }

    const qUrl = `'${escapeShellSingleQuote(simResult.url)}'`;
    const qTs = `'${escapeShellSingleQuote(`X-DOS-Legal-Timestamp: ${simResult.effectiveTimestamp}`)}'`;
    const qDelivery = `'${escapeShellSingleQuote(`X-DOS-Legal-Delivery-Id: ${simResult.deliveryId}`)}'`;
    const qSig = `'${escapeShellSingleQuote(`X-DOS-Legal-Signature: ${simResult.wireSignature}`)}'`;
    const qBody = `'${escapeShellSingleQuote(simResult.wireBody)}'`;

    const singleCurl = [
      `curl -i -sS -X POST ${qUrl} \\`,
      `  -H 'Content-Type: application/json' \\`,
      `  -H ${qTs} \\`,
      `  -H ${qDelivery} \\`,
      `  -H ${qSig} \\`,
      `  --data-raw ${qBody}`,
    ].join("\n");

    const curlSnippet =
      simResult.mode === "duplicate" && simResult.outcomeKind === "duplicate"
        ? [
            "# 1st delivery -> HTTP 200 (status: processed)",
            singleCurl,
            "",
            "# 2nd delivery with identical X-DOS-Legal-Delivery-Id -> HTTP 200 (status: duplicate)",
            singleCurl,
          ].join("\n")
        : [
            `# Expected receiver outcome: HTTP ${simResult.httpStatus} (${simResult.outcomeCode})`,
            singleCurl,
          ].join("\n");

    const nodeSnippet = [
      'import { createServer } from "node:http";',
      'import { assertValidWebhookSignature, WebhookVerificationError } from "@dos.ai/law";',
      "",
      'const secret = process.env.DOS_LEGAL_WEBHOOK_SECRET!; // >= 16 chars (never hardcode)',
      "const seenDeliveryIds = new Set<string>();",
      "",
      "createServer(async (req, res) => {",
      "  const chunks: Buffer[] = [];",
      "  for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));",
      "  const rawBody = Buffer.concat(chunks);",
      "  let deliveryId: string;",
      "  try {",
      "    ({ deliveryId } = assertValidWebhookSignature({ secret, rawBody, headers: req.headers }));",
      "  } catch (err) {",
      '    const code = err instanceof WebhookVerificationError ? err.code : "WEBHOOK_SIGNATURE_INVALID";',
      '    res.writeHead(401, { "content-type": "application/json" });',
      "    res.end(JSON.stringify({ error: code }));",
      "    return;",
      "  }",
      "  if (seenDeliveryIds.has(deliveryId)) {",
      '    res.writeHead(200, { "content-type": "application/json" });',
      '    res.end(JSON.stringify({ status: "duplicate", delivery_id: deliveryId }));',
      "    return;",
      "  }",
      "  let event: { event_type?: string };",
      "  try {",
      '    const parsed = JSON.parse(rawBody.toString("utf8"));',
      '    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid_json");',
      "    event = parsed as { event_type?: string };",
      "  } catch {",
      '    res.writeHead(400, { "content-type": "application/json" });',
      '    res.end(JSON.stringify({ error: "invalid_json" }));',
      "    return;",
      "  }",
      "  // Route event.event_type: legal.document.amended | legal.document.repealed | business.risk.detected | business.status.changed",
      "  seenDeliveryIds.add(deliveryId);",
      '  res.writeHead(200, { "content-type": "application/json" });',
      '  res.end(JSON.stringify({ status: "processed", delivery_id: deliveryId, event_type: event.event_type }));',
      '}).listen(8787, "127.0.0.1");',
    ].join("\n");

    const pythonSnippet = [
      "import json, os",
      "from dos_law import assert_valid_webhook_signature, WebhookVerificationError",
      "",
      'SECRET = os.environ["DOS_LEGAL_WEBHOOK_SECRET"]  # >= 16 chars',
      "SEEN_DELIVERY_IDS: set[str] = set()",
      "",
      "def handle_dos_webhook(raw_body: bytes, headers: dict[str, str]) -> tuple[int, dict]:",
      "    try:",
      "        verified = assert_valid_webhook_signature(",
      "            secret=SECRET, raw_body=raw_body, headers=headers",
      "        )",
      "    except WebhookVerificationError as exc:",
      '        return 401, {"error": exc.code}',
      "",
      "    delivery_id = verified.delivery_id",
      "    if delivery_id in SEEN_DELIVERY_IDS:",
      '        return 200, {"status": "duplicate", "delivery_id": delivery_id}',
      "",
      "    try:",
      '        event = json.loads(raw_body.decode("utf-8"))',
      "    except ValueError:",
      '        return 400, {"error": "invalid_json", "delivery_id": delivery_id}',
      "    if not isinstance(event, dict):",
      '        return 400, {"error": "invalid_json", "delivery_id": delivery_id}',
      '    SEEN_DELIVERY_IDS.add(delivery_id)',
      '    return 200, {"status": "processed", "delivery_id": delivery_id, "event_type": event.get("event_type")}',
    ].join("\n");

    const goSnippet = [
      "package main",
      "",
      'import (',
      '\t"encoding/json"',
      '\t"errors"',
      '\t"io"',
      '\t"net/http"',
      '\t"os"',
      '\t"sync"',
      '\tdoslaw "github.com/DOS/Luat/sdks/go"',
      ")",
      "",
      "var seenMu sync.Mutex",
      "var seenDeliveryIDs = map[string]struct{}{}",
      "",
      "func webhookHandler(w http.ResponseWriter, r *http.Request) {",
      '\tw.Header().Set("Content-Type", "application/json")',
      "\trawBody, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))",
      "\tif err != nil {",
      "\t\tw.WriteHeader(http.StatusBadRequest)",
      '\t\t_ = json.NewEncoder(w).Encode(map[string]string{"error": "read_failed"})',
      "\t\treturn",
      "\t}",
      '\tverified, err := doslaw.VerifyWebhookSignature(os.Getenv("DOS_LEGAL_WEBHOOK_SECRET"), rawBody, r.Header)',
      "\tif err != nil {",
      "\t\tvar verErr *doslaw.WebhookVerificationError",
      "\t\tcode := string(doslaw.ErrCodeWebhookSignatureInvalid)",
      "\t\tif errors.As(err, &verErr) { code = string(verErr.Code) }",
      "\t\tw.WriteHeader(http.StatusUnauthorized)",
      '\t\t_ = json.NewEncoder(w).Encode(map[string]string{"error": code})',
      "\t\treturn",
      "\t}",
      "\tvar payload map[string]any",
      "\tif err := json.Unmarshal(rawBody, &payload); err != nil || payload == nil {",
      "\t\tw.WriteHeader(http.StatusBadRequest)",
      '\t\t_ = json.NewEncoder(w).Encode(map[string]string{"error": "invalid_json"})',
      "\t\treturn",
      "\t}",
      "\tseenMu.Lock()",
      "\t_, dup := seenDeliveryIDs[verified.DeliveryID]",
      "\tif !dup { seenDeliveryIDs[verified.DeliveryID] = struct{}{} }",
      "\tseenMu.Unlock()",
      "\tif dup {",
      '\t\t_ = json.NewEncoder(w).Encode(map[string]any{"status": "duplicate", "delivery_id": verified.DeliveryID})',
      "\t\treturn",
      "\t}",
      '\t_ = json.NewEncoder(w).Encode(map[string]any{"status": "processed", "delivery_id": verified.DeliveryID})',
      "}",
    ].join("\n");

    const erpSnippet = [
      "// ERP / Accounting AP Gate (MISA / Bravo / Odoo VN / SAP)",
      'import { assertValidWebhookSignature } from "@dos.ai/law";',
      "",
      "export async function handleErpLegalWatch(rawBody: Buffer, headers: Record<string, string | undefined>) {",
      "  const { deliveryId } = assertValidWebhookSignature({",
      "    secret: process.env.DOS_LEGAL_WEBHOOK_SECRET!,",
      "    rawBody,",
      "    headers,",
      "  });",
      "  if (await erpStore.hasProcessedDelivery(deliveryId)) return { status: 200, deduped: true };",
      "",
      '  const event = JSON.parse(rawBody.toString("utf8"));',
      "  switch (event.event_type) {",
      '    case "business.risk.detected":',
      "      // Fail-closed HOLD on AP vouchers & e-invoice input VAT credit for this MST",
      '      await erpStore.setVendorPaymentGate(event.tax_code, "HOLD", event.provenance);',
      "      break;",
      '    case "business.status.changed":',
      "      // Recovery (e.g. 06 -> 00) never auto-releases payments; route to manual accountant review",
      '      await erpStore.setVendorPaymentGate(event.tax_code, "REVIEW_VENDOR", event.provenance);',
      "      break;",
      '    case "legal.document.repealed":',
      "      // Example (#545): 01/2021/ND-CP superseded by 168/2025/ND-CP -> flag compliance templates",
      "      await erpStore.flagSupersededBasis(event.doc_uri, event.effective_from);",
      "      break;",
      '    case "legal.document.amended":',
      "      await erpStore.enqueueTaxRuleSync(event.node_uri ?? event.doc_uri, event.effective_from);",
      "      break;",
      "  }",
      "  await erpStore.markDeliveryProcessed(deliveryId);",
      '  return { status: 200, action: event.event_type, deliveryId };',
      "}",
    ].join("\n");

    const jiraLinearSnippet = [
      "// Jira / Linear Compliance Triage Dispatcher (idempotent by X-DOS-Legal-Delivery-Id)",
      'import { assertValidWebhookSignature } from "@dos.ai/law";',
      "",
      "export async function routeToComplianceBoard(rawBody: Buffer, headers: Record<string, string | undefined>) {",
      "  const { deliveryId } = assertValidWebhookSignature({",
      "    secret: process.env.DOS_LEGAL_WEBHOOK_SECRET!,",
      "    rawBody,",
      "    headers,",
      "  });",
      '  const event = JSON.parse(rawBody.toString("utf8"));',
      '  const isCritical = event.event_type === "business.risk.detected" || event.event_type === "legal.document.repealed";',
      "",
      "  // Idempotent upsert keyed by deliveryId prevents duplicate tickets on webhook retry",
      "  return issueTrackerClient.upsertByExternalKey({",
      "    externalKey: `dos-law:${deliveryId}`,",
      '    projectKey: "LEGAL-OPS",',
      '    priority: isCritical ? "High" : "Medium",',
      "    title: `[DOS Legal Watch] ${event.event_type}: ${event.tax_code ?? event.doc_number ?? event.doc_uri}`,",
      "    labels: [...(event.domains ?? []), event.event_type],",
      "    description: [",
      "      `Delivery ID: ${deliveryId}`,",
      "      `Effective From: ${event.effective_from ?? 'n/a'}`,",
      "      `Summary: ${event.summary ?? ''}`,",
      '      "Note: Technical triage alert only — verify official sources before legal/tax action.",',
      '    ].join("\\n"),',
      "  });",
      "}",
    ].join("\n");

    return {
      valid: true,
      snippets: {
        curl: curlSnippet,
        node: nodeSnippet,
        python: pythonSnippet,
        go: goSnippet,
        erp: erpSnippet,
        "jira-linear": jiraLinearSnippet,
      },
    };
  }

  function applyWebhookSimulatorPreset(presetKey, shouldRender = true) {
    const preset = WEBHOOK_SIMULATOR_PRESETS[presetKey] || WEBHOOK_SIMULATOR_PRESETS["law.amended"];
    state.whsimPreset = preset.id;
    const bodyEl = document.getElementById("webhook-sim-body");
    const deliveryEl = document.getElementById("webhook-sim-delivery-id");
    const tsEl = document.getElementById("webhook-sim-timestamp");
    const secretEl = document.getElementById("webhook-sim-secret");
    if (secretEl && !secretEl.value) {
      secretEl.value = WEBHOOK_SIMULATOR_DEMO_SECRET;
    }
    if (bodyEl) {
      bodyEl.value = JSON.stringify(preset.payload, null, 2);
    }
    if (deliveryEl) {
      deliveryEl.value = preset.payload.delivery_id;
    }
    if (tsEl && !tsEl.value) {
      tsEl.value = String(Math.floor(Date.now() / 1000));
    }
    if (shouldRender) {
      renderWebhookSimulator();
    }
  }

  function applyWebhookSimulatorMode(modeKey, shouldRender = true) {
    const normalized = WEBHOOK_SIMULATOR_MODES.includes(modeKey) ? modeKey : "valid";
    state.whsimMode = normalized;
    const tsEl = document.getElementById("webhook-sim-timestamp");
    const skewEl = document.getElementById("webhook-sim-skew-input");
    if (tsEl) {
      tsEl.value = String(Math.floor(Date.now() / 1000));
    }
    if (skewEl) {
      skewEl.value = normalized === "replay" ? "-420" : "0";
    }
    if (shouldRender) {
      renderWebhookSimulator();
    }
  }

  async function renderWebhookSimulator() {
    const secretEl = document.getElementById("webhook-sim-secret");
    const tsEl = document.getElementById("webhook-sim-timestamp");
    const skewEl = document.getElementById("webhook-sim-skew-input");
    const deliveryEl = document.getElementById("webhook-sim-delivery-id");
    const urlEl = document.getElementById("webhook-sim-url");
    const bodyEl = document.getElementById("webhook-sim-body");
    const verifyOutEl = document.getElementById("webhook-sim-verification-output");
    const snippetsOutEl = document.getElementById("webhook-sim-snippets-output");
    const tabsBarEl = document.getElementById("webhook-sim-snippet-tabs");
    const announcerEl = document.getElementById("webhook-sim-status-announcer");
    if (!secretEl || !tsEl || !skewEl || !deliveryEl || !urlEl || !bodyEl || !verifyOutEl || !snippetsOutEl) {
      return;
    }

    for (const btn of document.querySelectorAll(".whsim-preset-btn")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.whsimPreset === state.whsimPreset));
    }
    for (const btn of document.querySelectorAll(".whsim-mode-btn")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.whsimMode === state.whsimMode));
    }

    const activeTab = WEBHOOK_SIMULATOR_SNIPPET_TABS.includes(state.whsimSnippetTab)
      ? state.whsimSnippetTab
      : "curl";
    state.whsimSnippetTab = activeTab;
    if (tabsBarEl) {
      for (const tabBtn of tabsBarEl.querySelectorAll('[role="tab"]')) {
        const isSel = tabBtn.dataset.tabKey === activeTab;
        tabBtn.setAttribute("aria-selected", String(isSel));
        tabBtn.setAttribute("tabindex", isSel ? "0" : "-1");
      }
      snippetsOutEl.setAttribute("aria-labelledby", `webhook-sim-tab-${activeTab}`);
    }

    const mySeq = ++whsimRenderSeq;
    const sim = await evaluateWebhookSimulation({
      secret: secretEl.value,
      baseTimestamp: tsEl.value,
      skewSeconds: skewEl.value,
      deliveryId: deliveryEl.value,
      rawBody: bodyEl.value,
      url: urlEl.value,
      mode: state.whsimMode,
      presetKey: state.whsimPreset,
    });
    if (mySeq !== whsimRenderSeq) return;

    secretEl.setAttribute("aria-invalid", String(!sim.fieldValidity.secret));
    tsEl.setAttribute("aria-invalid", String(!sim.fieldValidity.timestamp));
    skewEl.setAttribute("aria-invalid", String(!sim.fieldValidity.skew));
    deliveryEl.setAttribute("aria-invalid", String(!sim.fieldValidity.deliveryId));
    urlEl.setAttribute("aria-invalid", String(!sim.fieldValidity.url));

    verifyOutEl.replaceChildren();
    snippetsOutEl.replaceChildren();

    if (!sim.subtleAvailable) {
      verifyOutEl.append(
        el(
          "div",
          { className: "status-banner status-warn" },
          el("span", { className: "status-banner-title" }, `⚠ ${t("whsimSubtleUnavailableTitle")}`),
          el("span", { className: "status-banner-detail" }, t("whsimSubtleUnavailableBody"))
        )
      );
      snippetsOutEl.append(el("p", { className: "playbook-risk-text" }, t("whsimSnippetBlocked")));
      if (announcerEl) {
        announcerEl.textContent = t("whsimSubtleUnavailableTitle");
      }
      return;
    }

    if (!sim.valid) {
      const errorMsgMap = {
        INVALID_SECRET: t("whsimErrSecretEmpty"),
        INVALID_TIMESTAMP: t("whsimErrTimestampInvalid"),
        INVALID_SKEW: t("whsimErrSkewInvalid"),
        INVALID_DELIVERY_ID: t("whsimErrDeliveryIdInvalid"),
        INVALID_URL: t("whsimErrUrlInvalid"),
      };
      const detail = sim.errors.map((code) => errorMsgMap[code] || code).join(" · ");
      verifyOutEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("whsimBlockedTitle")}`),
          el("span", { className: "status-banner-detail" }, detail)
        )
      );
      snippetsOutEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-detail" }, t("whsimSnippetBlocked"))
        )
      );
      if (announcerEl) {
        announcerEl.textContent = `${t("whsimBlockedTitle")}: ${detail}`;
      }
      return;
    }

    let bannerClass = "status-valid";
    let bannerTitle = `✓ ${t("whsimOutcomeValidTitle")}`;
    let badgeClass = "badge badge-free";
    if (sim.outcomeKind === "replay") {
      bannerClass = "status-invalid";
      bannerTitle = `✕ ${t("whsimOutcomeReplayTitle")}`;
      badgeClass = "badge badge-paid";
    } else if (sim.outcomeKind === "tampered") {
      bannerClass = "status-invalid";
      bannerTitle = `✕ ${t("whsimOutcomeTamperedTitle")}`;
      badgeClass = "badge badge-paid";
    } else if (sim.outcomeKind === "invalid_json") {
      bannerClass = "status-invalid";
      bannerTitle = `✕ ${t("whsimOutcomeInvalidJsonTitle")}`;
      badgeClass = "badge badge-paid";
    } else if (sim.outcomeKind === "duplicate") {
      bannerClass = "status-warn";
      bannerTitle = `↺ ${t("whsimOutcomeDuplicateTitle")}`;
      badgeClass = "badge badge-accent";
    }

    verifyOutEl.append(
      el(
        "div",
        { className: `status-banner ${bannerClass}` },
        el("span", { className: "status-banner-title" }, bannerTitle),
        el("span", { className: badgeClass }, `HTTP ${sim.httpStatus} · ${sim.outcomeCode}`)
      )
    );

    if (sim.secretTooShort) {
      verifyOutEl.append(
        el(
          "div",
          { className: "status-banner status-warn" },
          el("span", { className: "status-banner-detail" }, t("whsimSecretShortWarn", sim.secretLength))
        )
      );
    } else if (sim.usingDemoSecret) {
      verifyOutEl.append(
        el(
          "div",
          { className: "bitemporal-meta-row" },
          el("span", { className: "badge" }, "DEMO SECRET"),
          el("span", {}, t("whsimDemoSecretNote"))
        )
      );
    }

    const skewDisplay = sim.observedSkew >= 0 ? `+${sim.observedSkew}` : String(sim.observedSkew);
    const makeStepCard = (statusKind, title, badgeText, detailText) =>
      el(
        "div",
        { className: `whsim-step-card is-${statusKind}` },
        el(
          "div",
          { className: "whsim-step-head" },
          el("span", { className: "whsim-step-title" }, title),
          el(
            "span",
            {
              className:
                statusKind === "pass"
                  ? "badge badge-free"
                  : statusKind === "warn"
                    ? "badge badge-accent"
                    : "badge badge-paid",
            },
            badgeText
          )
        ),
        el("span", { className: "whsim-step-detail" }, detailText)
      );

    verifyOutEl.append(
      el(
        "div",
        { className: "whsim-pipeline-list" },
        makeStepCard(
          sim.secretTooShort ? "warn" : "pass",
          t("whsimStep1Title"),
          sim.secretTooShort ? "WARN <16" : "PASS",
          sim.secretTooShort
            ? t("whsimStep1WarnShort", sim.secretLength)
            : t("whsimStep1Pass", sim.secretLength)
        ),
        makeStepCard(
          sim.withinReplayWindow ? "pass" : "fail",
          t("whsimStep2Title"),
          sim.withinReplayWindow ? "PASS" : "401 REPLAY",
          sim.withinReplayWindow
            ? t("whsimStep2Pass", skewDisplay, sim.effectiveTimestampIso)
            : t("whsimStep2Fail", sim.absSkew, sim.effectiveTimestampIso)
        ),
        makeStepCard(
          sim.signatureMatches ? "pass" : "fail",
          t("whsimStep3Title"),
          sim.signatureMatches ? "MATCH" : "401 MISMATCH",
          sim.signatureMatches ? t("whsimStep3Pass") : t("whsimStep3Fail")
        ),
        makeStepCard(
          !sim.withinReplayWindow || !sim.signatureMatches || sim.outcomeKind === "invalid_json"
            ? "fail"
            : sim.isDuplicate
              ? "warn"
              : "pass",
          t("whsimStep4Title"),
          !sim.withinReplayWindow || !sim.signatureMatches
            ? "SKIPPED"
            : sim.outcomeKind === "invalid_json"
              ? "400 INVALID_JSON"
              : sim.isDuplicate
                ? "200 DEDUP"
                : "FRESH",
          !sim.withinReplayWindow || !sim.signatureMatches
            ? t("whsimStep4Skipped")
            : sim.outcomeKind === "invalid_json"
              ? t("whsimStep4InvalidJson")
              : sim.isDuplicate
                ? t("whsimStep4Duplicate", sim.deliveryId)
                : t("whsimStep4Fresh", sim.deliveryId)
        )
      )
    );

    if (sim.tamperDescription) {
      verifyOutEl.append(
        el(
          "div",
          { className: "whsim-tamper-callout", role: "note" },
          el("strong", {}, t("whsimTamperNote", sim.tamperDescription)),
          el(
            "div",
            { className: "whsim-sig-diff" },
            el("span", {}, `${t("whsimSignedSigLabel")} ${sim.wireSignature}`),
            el("span", {}, `${t("whsimWireSigLabel")} ${sim.expectedWireSignature}`)
          )
        )
      );
    }

    verifyOutEl.append(
      el("h4", { className: "gpt-subheading" }, t("whsimHeadersHeading")),
      el(
        "div",
        { className: "header-preview-list" },
        makeHeaderPreviewRow(
          "X-DOS-Legal-Timestamp",
          "whsim-out-timestamp",
          String(sim.effectiveTimestamp)
        ),
        makeHeaderPreviewRow("X-DOS-Legal-Delivery-Id", "whsim-out-delivery-id", sim.deliveryId),
        makeHeaderPreviewRow("X-DOS-Legal-Signature", "whsim-out-signature", sim.wireSignature)
      ),
      el("h4", { className: "gpt-subheading" }, t("whsimPayloadHeading")),
      el(
        "div",
        { className: "kv-grid" },
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("whsimPayloadEventLabel")),
          el("code", { className: "kv-value" }, sim.eventType)
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("whsimPayloadActionLabel")),
          el("span", { className: "kv-value" }, sim.recommendedAction)
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("whsimPayloadSubjectLabel")),
          el("span", { className: "kv-value" }, sim.subject)
        ),
        el(
          "div",
          { className: "kv-card" },
          el("span", { className: "kv-label" }, t("whsimPayloadBytesLabel")),
          el(
            "span",
            { className: "kv-value" },
            sim.isValidJson ? t("whsimJsonValid", sim.wireByteLen) : t("whsimJsonInvalid", sim.wireByteLen)
          )
        )
      ),
      el("h4", { className: "gpt-subheading" }, t("whsimReceiverResponseHeading")),
      el(
        "pre",
        { className: "whsim-response-pre", tabindex: "0" },
        el(
          "code",
          { id: "whsim-receiver-response-json" },
          `HTTP/1.1 ${sim.httpStatus}\nContent-Type: application/json\n\n${JSON.stringify(sim.receiverResponse, null, 2)}`
        )
      )
    );

    const snippetBundle = buildWebhookSimulatorSnippets(sim);
    const activeCode = snippetBundle.snippets[activeTab] || "";

    snippetsOutEl.append(
      el("p", { className: "playbook-risk-text" }, t("whsimSnippetNote")),
      makeCopyableCode(
        `whsim-snippet-code-${activeTab}`,
        activeCode,
        `${t("copyBtn")} ${activeTab}`
      ),
      el("h4", { className: "gpt-subheading" }, t("whsimStarterLinksHeading")),
      el(
        "div",
        { className: "whsim-starter-links" },
        WEBHOOK_SIMULATOR_STARTER_LINKS.map((item) =>
          el(
            "a",
            {
              className: "btn",
              href: item.href,
              target: "_blank",
              rel: "noopener noreferrer",
            },
            t(item.labelKey)
          )
        )
      )
    );

    if (announcerEl) {
      announcerEl.textContent = t("whsimAnnounceResult", sim.httpStatus, sim.outcomeCode, sim.eventType);
    }
  }

  // --- Interactive Playground 1i: Interactive Vietnam HS/FTA Customs Duty & Tax Playground (#hs-fta-calculator) ---
  const HS_FTA_CALC_SNIPPET_TABS = Object.freeze(["curl", "cli", "typescript", "python", "go"]);
  const HS_FTA_CALC_TABLE_FILTERS = Object.freeze(["import", "fta", "all"]);
  const HS_FTA_CALC_DECIMAL_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
  const HS_FTA_CALC_INT_RE = /^[0-9]+$/;

  const HS_FTA_REGIME_META = Object.freeze({
    MFN: Object.freeze({
      code: "MFN",
      category: "general",
      goConst: "HSTariffRegimeMFN",
      coForm: "None (MFN general)",
      partnerVi: "Các nước WTO (Ưu đãi tối huệ quốc)",
      partnerEn: "WTO Members (Most-Favoured-Nation)",
      sourceDocUri: "vn/nd/2023/26-2023-nd-cp",
    }),
    NORMAL: Object.freeze({
      code: "NORMAL",
      category: "general",
      goConst: "HSTariffRegimeNORMAL",
      coForm: "None (Ordinary 150% MFN)",
      partnerVi: "Biểu thuế thông thường (không MFN/FTA)",
      partnerEn: "Ordinary schedule (non-MFN / non-FTA)",
      sourceDocUri: "vn/qd/2017/45-2017-qd-ttg",
    }),
    EXPORT: Object.freeze({
      code: "EXPORT",
      category: "domestic",
      goConst: "HSTariffRegimeEXPORT",
      coForm: "None (Export schedule)",
      partnerVi: "Biểu thuế xuất khẩu (NĐ 26/2023)",
      partnerEn: "Export tariff schedule (Decree 26/2023)",
      sourceDocUri: "vn/nd/2023/26-2023-nd-cp",
    }),
    VAT: Object.freeze({
      code: "VAT",
      category: "domestic",
      goConst: "HSTariffRegimeVAT",
      coForm: "None (Domestic VAT)",
      partnerVi: "Biểu thuế GTGT hàng nhập khẩu (Luật 48/2024)",
      partnerEn: "Import VAT schedule (VAT Law 48/2024)",
      sourceDocUri: "vn/luat/2024/48-2024-qh15",
    }),
    SCT: Object.freeze({
      code: "SCT",
      category: "domestic",
      goConst: "HSTariffRegimeSCT",
      coForm: "None (Domestic SCT)",
      partnerVi: "Biểu thuế Tiêu thụ đặc biệt (TTĐB)",
      partnerEn: "Special Consumption Tax schedule",
      sourceDocUri: "vn/luat/2008/27-2008-qh12",
    }),
    ATIGA: Object.freeze({
      code: "ATIGA",
      category: "fta",
      goConst: "HSTariffRegimeATIGA",
      coForm: "Form D / e-Form D",
      partnerVi: "ASEAN (10 nước Đông Nam Á)",
      partnerEn: "ASEAN Trade in Goods Agreement",
      sourceDocUri: "vn/nd/2022/126-2022-nd-cp",
    }),
    ACFTA: Object.freeze({
      code: "ACFTA",
      category: "fta",
      goConst: "HSTariffRegimeACFTA",
      coForm: "Form E",
      partnerVi: "ASEAN – Trung Quốc",
      partnerEn: "ASEAN – China FTA",
      sourceDocUri: "vn/nd/2022/118-2022-nd-cp",
    }),
    AJCEP: Object.freeze({
      code: "AJCEP",
      category: "fta",
      goConst: "HSTariffRegimeAJCEP",
      coForm: "Form AJ",
      partnerVi: "ASEAN – Nhật Bản",
      partnerEn: "ASEAN – Japan CEP",
      sourceDocUri: "vn/nd/2022/120-2022-nd-cp",
    }),
    VJEPA: Object.freeze({
      code: "VJEPA",
      category: "fta",
      goConst: "HSTariffRegimeVJEPA",
      coForm: "Form VJ",
      partnerVi: "Việt Nam – Nhật Bản",
      partnerEn: "Vietnam – Japan EPA",
      sourceDocUri: "vn/nd/2022/121-2022-nd-cp",
    }),
    AKFTA: Object.freeze({
      code: "AKFTA",
      category: "fta",
      goConst: "HSTariffRegimeAKFTA",
      coForm: "Form AK",
      partnerVi: "ASEAN – Hàn Quốc",
      partnerEn: "ASEAN – Korea FTA",
      sourceDocUri: "vn/nd/2022/119-2022-nd-cp",
    }),
    AANZFTA: Object.freeze({
      code: "AANZFTA",
      category: "fta",
      goConst: "HSTariffRegimeAANZFTA",
      coForm: "Form AANZ",
      partnerVi: "ASEAN – Úc – New Zealand",
      partnerEn: "ASEAN – Australia – New Zealand FTA",
      sourceDocUri: "vn/nd/2022/123-2022-nd-cp",
    }),
    AIFTA: Object.freeze({
      code: "AIFTA",
      category: "fta",
      goConst: "HSTariffRegimeAIFTA",
      coForm: "Form AI",
      partnerVi: "ASEAN – Ấn Độ",
      partnerEn: "ASEAN – India FTA",
      sourceDocUri: "vn/nd/2022/122-2022-nd-cp",
    }),
    VKFTA: Object.freeze({
      code: "VKFTA",
      category: "fta",
      goConst: "HSTariffRegimeVKFTA",
      coForm: "Form VK",
      partnerVi: "Việt Nam – Hàn Quốc",
      partnerEn: "Vietnam – Korea FTA",
      sourceDocUri: "vn/nd/2022/124-2022-nd-cp",
    }),
    VCFTA: Object.freeze({
      code: "VCFTA",
      category: "fta",
      goConst: "HSTariffRegimeVCFTA",
      coForm: "Form VC",
      partnerVi: "Việt Nam – Chi-lê",
      partnerEn: "Vietnam – Chile FTA",
      sourceDocUri: "vn/nd/2022/125-2022-nd-cp",
    }),
    VN_EAEU: Object.freeze({
      code: "VN_EAEU",
      category: "fta",
      goConst: "HSTariffRegimeVNEAEU",
      coForm: "Form EAV",
      partnerVi: "Việt Nam – Liên minh Kinh tế Á-Âu",
      partnerEn: "Vietnam – Eurasian Economic Union FTA",
      sourceDocUri: "vn/nd/2022/127-2022-nd-cp",
    }),
    CPTPP: Object.freeze({
      code: "CPTPP",
      category: "fta",
      goConst: "HSTariffRegimeCPTPP",
      coForm: "Self-certification / CPTPP",
      partnerVi: "CPTPP (11+ nước xuyên Thái Bình Dương)",
      partnerEn: "CPTPP (Trans-Pacific Partnership)",
      sourceDocUri: "vn/nd/2022/115-2022-nd-cp",
    }),
    EVFTA: Object.freeze({
      code: "EVFTA",
      category: "fta",
      goConst: "HSTariffRegimeEVFTA",
      coForm: "EUR.1 / REX",
      partnerVi: "Việt Nam – Liên minh châu Âu (EU 27)",
      partnerEn: "EU – Vietnam FTA (EU 27)",
      sourceDocUri: "vn/nd/2022/116-2022-nd-cp",
    }),
    UKVFTA: Object.freeze({
      code: "UKVFTA",
      category: "fta",
      goConst: "HSTariffRegimeUKVFTA",
      coForm: "EUR.1 / Origin Declaration",
      partnerVi: "Việt Nam – Vương quốc Anh (UK)",
      partnerEn: "UK – Vietnam FTA",
      sourceDocUri: "vn/nd/2022/117-2022-nd-cp",
    }),
    RCEP: Object.freeze({
      code: "RCEP",
      category: "fta",
      goConst: "HSTariffRegimeRCEP",
      coForm: "Form RCEP",
      partnerVi: "RCEP (15 nước châu Á – Thái Bình Dương)",
      partnerEn: "RCEP (15 Asia-Pacific Economies)",
      sourceDocUri: "vn/nd/2022/129-2022-nd-cp",
    }),
    AHKFTA: Object.freeze({
      code: "AHKFTA",
      category: "fta",
      goConst: "HSTariffRegimeAHKFTA",
      coForm: "Form AHK",
      partnerVi: "ASEAN – Hồng Kông (Trung Quốc)",
      partnerEn: "ASEAN – Hong Kong, China FTA",
      sourceDocUri: "vn/nd/2022/128-2022-nd-cp",
    }),
    VIFTA: Object.freeze({
      code: "VIFTA",
      category: "fta",
      goConst: "HSTariffRegimeVIFTA",
      coForm: "Form VIFTA",
      partnerVi: "Việt Nam – Israel",
      partnerEn: "Vietnam – Israel FTA",
      sourceDocUri: "vn/nd/2024/131-2024-nd-cp",
    }),
  });

  const HS_FTA_CALCULATOR_PRESETS = Object.freeze({
    "09012110": Object.freeze({
      code: "09012110",
      formatted: "0901.21.10",
      descriptionVi: "Cà phê đã rang, chưa khử chất cafein, chưa xay",
      descriptionEn: "Coffee, roasted, not decaffeinated, unground",
      unitVi: "kg",
      unitEn: "kg",
      defaultRegime: "EVFTA",
      defaultCif: 10000,
      defaultCurrency: "USD",
      defaultFx: 25500,
      defaultQty: 500,
      sctRatePct: 0,
      vatRatePct: 10,
      sourceDocUri: "vn/nd/2023/26-2023-nd-cp",
      rates: Object.freeze({
        MFN: 15,
        NORMAL: 22.5,
        EXPORT: 0,
        VAT: 10,
        SCT: 0,
        ATIGA: 5,
        ACFTA: 5,
        AJCEP: 5,
        VJEPA: 5,
        AKFTA: 5,
        AANZFTA: 5,
        AIFTA: 5,
        VKFTA: 5,
        VCFTA: 5,
        VN_EAEU: 0,
        CPTPP: 0,
        EVFTA: 0,
        UKVFTA: 0,
        RCEP: 5,
        AHKFTA: 5,
        VIFTA: 7.5,
      }),
    }),
    "61091000": Object.freeze({
      code: "61091000",
      formatted: "6109.10.00",
      descriptionVi: "Áo phông (T-shirt), áo may ô dệt kim bằng bông (cotton)",
      descriptionEn: "T-shirts, singlets and other vests, knitted or crocheted, of cotton",
      unitVi: "chiếc",
      unitEn: "piece",
      defaultRegime: "EVFTA",
      defaultCif: 10000,
      defaultCurrency: "USD",
      defaultFx: 25500,
      defaultQty: 1000,
      sctRatePct: 0,
      vatRatePct: 10,
      sourceDocUri: "vn/nd/2023/26-2023-nd-cp",
      rates: Object.freeze({
        MFN: 20,
        NORMAL: 30,
        EXPORT: 0,
        VAT: 10,
        SCT: 0,
        ATIGA: 0,
        ACFTA: 0,
        AJCEP: 0,
        VJEPA: 0,
        AKFTA: 0,
        AANZFTA: 0,
        AIFTA: 5,
        VKFTA: 0,
        VCFTA: 5,
        VN_EAEU: 0,
        CPTPP: 0,
        EVFTA: 0,
        UKVFTA: 0,
        RCEP: 5,
        AHKFTA: 5,
        VIFTA: 10,
      }),
    }),
    "87032351": Object.freeze({
      code: "87032351",
      formatted: "8703.23.51",
      descriptionVi: "Ô tô con chở người (1.500–2.000cc, động cơ đốt trong, nguyên chiếc CBU)",
      descriptionEn: "Passenger motor cars (1,500cc–2,000cc, spark-ignition, CBU)",
      unitVi: "xe",
      unitEn: "vehicle",
      defaultRegime: "ATIGA",
      defaultCif: 30000,
      defaultCurrency: "USD",
      defaultFx: 25500,
      defaultQty: 1,
      sctRatePct: 40,
      vatRatePct: 10,
      sourceDocUri: "vn/nd/2023/26-2023-nd-cp",
      rates: Object.freeze({
        MFN: 64,
        NORMAL: 96,
        EXPORT: 0,
        VAT: 10,
        SCT: 40,
        ATIGA: 0,
        ACFTA: 50,
        AJCEP: 50,
        VJEPA: 50,
        AKFTA: 50,
        AANZFTA: 50,
        AIFTA: 64,
        VKFTA: 50,
        VCFTA: 50,
        VN_EAEU: 45,
        CPTPP: 32,
        EVFTA: 31.2,
        UKVFTA: 31.2,
        RCEP: 50,
        AHKFTA: 55,
        VIFTA: 50,
      }),
    }),
    "85171300": Object.freeze({
      code: "85171300",
      formatted: "8517.13.00",
      descriptionVi: "Điện thoại thông minh (Smartphones — nhóm CNTT WTO ITA-1)",
      descriptionEn: "Smartphones (WTO ITA-1 information technology schedule)",
      unitVi: "chiếc",
      unitEn: "unit",
      defaultRegime: "MFN",
      defaultCif: 25000,
      defaultCurrency: "USD",
      defaultFx: 25500,
      defaultQty: 50,
      sctRatePct: 0,
      vatRatePct: 10,
      sourceDocUri: "vn/nd/2023/26-2023-nd-cp",
      rates: Object.freeze({
        MFN: 0,
        NORMAL: 5,
        EXPORT: 0,
        VAT: 10,
        SCT: 0,
        ATIGA: 0,
        ACFTA: 0,
        AJCEP: 0,
        VJEPA: 0,
        AKFTA: 0,
        AANZFTA: 0,
        AIFTA: 0,
        VKFTA: 0,
        VCFTA: 0,
        VN_EAEU: 0,
        CPTPP: 0,
        EVFTA: 0,
        UKVFTA: 0,
        RCEP: 0,
        AHKFTA: 0,
        VIFTA: 0,
      }),
    }),
    "84713020": Object.freeze({
      code: "84713020",
      formatted: "8471.30.20",
      descriptionVi: "Máy tính xách tay kể cả notebook và subnotebook (Laptop — ITA-1)",
      descriptionEn: "Laptops including notebooks and subnotebooks (WTO ITA-1)",
      unitVi: "chiếc",
      unitEn: "unit",
      defaultRegime: "MFN",
      defaultCif: 15000,
      defaultCurrency: "USD",
      defaultFx: 25500,
      defaultQty: 15,
      sctRatePct: 0,
      vatRatePct: 10,
      sourceDocUri: "vn/nd/2023/26-2023-nd-cp",
      rates: Object.freeze({
        MFN: 0,
        NORMAL: 5,
        EXPORT: 0,
        VAT: 10,
        SCT: 0,
        ATIGA: 0,
        ACFTA: 0,
        AJCEP: 0,
        VJEPA: 0,
        AKFTA: 0,
        AANZFTA: 0,
        AIFTA: 0,
        VKFTA: 0,
        VCFTA: 0,
        VN_EAEU: 0,
        CPTPP: 0,
        EVFTA: 0,
        UKVFTA: 0,
        RCEP: 0,
        AHKFTA: 0,
        VIFTA: 0,
      }),
    }),
  });

  function parseStrictDecimalInput(raw, min, max, exclusiveMin = false) {
    const str = String(raw ?? "").trim();
    if (!HS_FTA_CALC_DECIMAL_RE.test(str)) {
      return { valid: false, value: Number.NaN };
    }
    const num = Number(str);
    if (!Number.isFinite(num)) return { valid: false, value: Number.NaN };
    if (exclusiveMin ? num <= min : num < min) return { valid: false, value: Number.NaN };
    if (num > max) return { valid: false, value: Number.NaN };
    return { valid: true, value: num };
  }

  function parseStrictIntInput(raw, min, max) {
    const str = String(raw ?? "").trim();
    if (!HS_FTA_CALC_INT_RE.test(str)) {
      return { valid: false, value: Number.NaN };
    }
    const num = Number.parseInt(str, 10);
    if (!Number.isSafeInteger(num) || num < min || num > max) {
      return { valid: false, value: Number.NaN };
    }
    return { valid: true, value: num };
  }

  function computeLandedTaxAmounts(cifVnd, importRatePct, sctRatePct, vatRatePct) {
    const importDutyVnd = Math.round((cifVnd * importRatePct) / 100);
    const sctBaseVnd = cifVnd + importDutyVnd;
    const sctVnd = Math.round((sctBaseVnd * sctRatePct) / 100);
    const vatBaseVnd = cifVnd + importDutyVnd + sctVnd;
    const vatVnd = Math.round((vatBaseVnd * vatRatePct) / 100);
    const totalTaxVnd = importDutyVnd + sctVnd + vatVnd;
    const landedCostVnd = cifVnd + totalTaxVnd;
    return {
      importDutyVnd,
      sctBaseVnd,
      sctVnd,
      vatBaseVnd,
      vatVnd,
      totalTaxVnd,
      landedCostVnd,
    };
  }

  function evaluateHsFtaCalculator(input) {
    const hsRes = normalizeHsCode(String(input?.hsCode ?? ""));
    const regime = String(input?.regime ?? "EVFTA").trim().toUpperCase();
    const regimeValid = HS_TARIFF_REGIMES.includes(regime);
    const currency = String(input?.currency ?? "USD").trim().toUpperCase();
    const currencyValid = currency === "USD" || currency === "VND";
    const cifCheck = parseStrictDecimalInput(input?.cifValue, 0, 1e15, true);
    const fxCheck =
      currency === "USD"
        ? parseStrictDecimalInput(input?.exchangeRateVnd, 0, 1e9, true)
        : { valid: true, value: null };
    const qtyCheck = parseStrictIntInput(input?.quantity ?? "1", 1, 1000000);
    const asOfRaw = String(input?.asOf ?? "").trim();
    const asOfCheck = validateIsoDate(asOfRaw, true);

    const preset = hsRes.valid ? HS_FTA_CALCULATOR_PRESETS[hsRes.normalized] || null : null;
    const defaultImportRate = preset
      ? HS_FTA_REGIME_META[regime]?.category === "domestic"
        ? (preset.rates.MFN ?? 0)
        : (preset.rates[regime] ?? preset.rates.MFN ?? 0)
      : 0;
    const defaultSctRate = preset ? preset.sctRatePct : 0;
    const defaultVatRate = preset ? preset.vatRatePct : 10;

    const importRateInput =
      input?.importRatePct !== undefined && input?.importRatePct !== null && String(input.importRatePct).trim() !== ""
        ? input.importRatePct
        : String(defaultImportRate);
    const sctRateInput =
      input?.sctRatePct !== undefined && input?.sctRatePct !== null && String(input.sctRatePct).trim() !== ""
        ? input.sctRatePct
        : String(defaultSctRate);
    const vatRateInput =
      input?.vatRatePct !== undefined && input?.vatRatePct !== null && String(input.vatRatePct).trim() !== ""
        ? input.vatRatePct
        : String(defaultVatRate);

    const importRateCheck = parseStrictDecimalInput(importRateInput, 0, 150, false);
    const sctRateCheck = parseStrictDecimalInput(sctRateInput, 0, 500, false);
    const vatRateCheck = parseStrictDecimalInput(vatRateInput, 0, 100, false);

    const errors = [];
    if (!hsRes.valid) errors.push("INVALID_HS");
    if (!regimeValid) errors.push("INVALID_REGIME");
    if (!cifCheck.valid) errors.push("INVALID_CIF");
    if (!currencyValid) errors.push("INVALID_CURRENCY");
    if (!fxCheck.valid) errors.push("INVALID_FX");
    if (!qtyCheck.valid) errors.push("INVALID_QUANTITY");
    if (!asOfCheck.valid) errors.push("INVALID_AS_OF");
    if (!importRateCheck.valid || !sctRateCheck.valid || !vatRateCheck.valid) {
      errors.push("INVALID_RATE");
    }

    const fieldValidity = {
      hsCode: hsRes.valid,
      regime: regimeValid,
      cifValue: cifCheck.valid,
      currency: currencyValid,
      exchangeRateVnd: fxCheck.valid,
      quantity: qtyCheck.valid,
      asOf: asOfCheck.valid,
      importRatePct: importRateCheck.valid,
      sctRatePct: sctRateCheck.valid,
      vatRatePct: vatRateCheck.valid,
    };

    if (errors.length > 0) {
      return {
        valid: false,
        errors,
        fieldValidity,
      };
    }

    const cifVnd =
      currency === "USD"
        ? Math.round(cifCheck.value * fxCheck.value)
        : Math.round(cifCheck.value);

    const selectedMeta = HS_FTA_REGIME_META[regime];
    const effectiveImportRate = importRateCheck.value;
    const hasExplicitImportRate =
      input?.importRatePct !== undefined &&
      input?.importRatePct !== null &&
      String(input.importRatePct).trim() !== "";
    const importRateOverridden = preset
      ? Math.abs(effectiveImportRate - defaultImportRate) > 1e-9
      : Boolean(input?.importRateOverridden) ||
        (hasExplicitImportRate && Math.abs(effectiveImportRate - defaultImportRate) > 1e-9);
    const selectedAmounts = computeLandedTaxAmounts(
      cifVnd,
      effectiveImportRate,
      sctRateCheck.value,
      vatRateCheck.value
    );

    const mfnRatePct =
      regime === "MFN"
        ? importRateCheck.value
        : preset
          ? preset.rates.MFN
          : importRateCheck.value;
    const mfnAmounts = computeLandedTaxAmounts(
      cifVnd,
      mfnRatePct,
      sctRateCheck.value,
      vatRateCheck.value
    );

    const savingsVsMfnVnd = mfnAmounts.totalTaxVnd - selectedAmounts.totalTaxVnd;
    const dutySavingsVsMfnVnd = mfnAmounts.importDutyVnd - selectedAmounts.importDutyVnd;
    const savingsVsMfnPct =
      mfnAmounts.totalTaxVnd > 0
        ? Math.round((savingsVsMfnVnd / mfnAmounts.totalTaxVnd) * 1000) / 10
        : 0;
    const perUnitLandedCostVnd = Math.round(selectedAmounts.landedCostVnd / qtyCheck.value);
    const perUnitTaxVnd = Math.round(selectedAmounts.totalTaxVnd / qtyCheck.value);

    let bestFtaRegime = null;
    let bestFtaTotalTaxVnd = Number.POSITIVE_INFINITY;
    let bestFtaSavingsVnd = 0;

    const comparisonRows = HS_TARIFF_REGIMES.map((code) => {
      const meta = HS_FTA_REGIME_META[code];
      const isDomestic = meta.category === "domestic";
      if (isDomestic) {
        const scheduleRate = preset
          ? (preset.rates[code] ?? 0)
          : code === "VAT"
            ? vatRateCheck.value
            : code === "SCT"
              ? sctRateCheck.value
              : 0;
        return {
          regime: code,
          category: meta.category,
          coForm: meta.coForm,
          partnerVi: meta.partnerVi,
          partnerEn: meta.partnerEn,
          sourceDocUri: meta.sourceDocUri,
          ratePct: scheduleRate,
          importDutyVnd: null,
          sctVnd: null,
          vatVnd: null,
          totalTaxVnd: null,
          landedCostVnd: null,
          savingsVsMfnVnd: null,
          isSelected: code === regime,
          isBestFta: false,
        };
      }
      const baseRate =
        code === regime
          ? importRateCheck.value
          : preset
            ? (preset.rates[code] ?? 0)
            : code === "NORMAL"
              ? Math.min(150, Math.round(mfnRatePct * 1.5 * 10) / 10)
              : mfnRatePct;
      const amounts = computeLandedTaxAmounts(cifVnd, baseRate, sctRateCheck.value, vatRateCheck.value);
      const rowSavings = mfnAmounts.totalTaxVnd - amounts.totalTaxVnd;
      if (meta.category === "fta" && amounts.totalTaxVnd < bestFtaTotalTaxVnd) {
        bestFtaTotalTaxVnd = amounts.totalTaxVnd;
        bestFtaRegime = code;
        bestFtaSavingsVnd = rowSavings;
      }
      return {
        regime: code,
        category: meta.category,
        coForm: meta.coForm,
        partnerVi: meta.partnerVi,
        partnerEn: meta.partnerEn,
        sourceDocUri: meta.sourceDocUri,
        ratePct: baseRate,
        importDutyVnd: amounts.importDutyVnd,
        sctVnd: amounts.sctVnd,
        vatVnd: amounts.vatVnd,
        totalTaxVnd: amounts.totalTaxVnd,
        landedCostVnd: amounts.landedCostVnd,
        savingsVsMfnVnd: rowSavings,
        isSelected: code === regime,
        isBestFta: false,
      };
    });

    for (const row of comparisonRows) {
      if (row.category === "fta" && row.totalTaxVnd === bestFtaTotalTaxVnd && bestFtaSavingsVnd > 0) {
        row.isBestFta = true;
      }
    }

    return {
      valid: true,
      errors: [],
      fieldValidity,
      hsCode: hsRes.normalized,
      codeFormatted: hsRes.formatted,
      level: hsRes.level,
      chapter: hsRes.chapter,
      presetMatched: Boolean(preset),
      descriptionVi: preset ? preset.descriptionVi : `Mã HS ${hsRes.formatted}`,
      descriptionEn: preset ? preset.descriptionEn : `HS Code ${hsRes.formatted}`,
      unitVi: preset ? preset.unitVi : "đơn vị",
      unitEn: preset ? preset.unitEn : "unit",
      regime,
      regimeMeta: selectedMeta,
      coForm: selectedMeta.coForm,
      sourceDocUri: selectedMeta.sourceDocUri || (preset ? preset.sourceDocUri : "vn/nd/2023/26-2023-nd-cp"),
      asOf: asOfRaw,
      cifValue: cifCheck.value,
      currency,
      exchangeRateVnd: fxCheck.value,
      cifVnd,
      quantity: qtyCheck.value,
      importRatePct: effectiveImportRate,
      presetDefaultImportRatePct: defaultImportRate,
      importRateOverridden,
      sctRatePct: sctRateCheck.value,
      presetDefaultSctRatePct: defaultSctRate,
      vatRatePct: vatRateCheck.value,
      importDutyVnd: selectedAmounts.importDutyVnd,
      sctBaseVnd: selectedAmounts.sctBaseVnd,
      sctVnd: selectedAmounts.sctVnd,
      vatBaseVnd: selectedAmounts.vatBaseVnd,
      vatVnd: selectedAmounts.vatVnd,
      totalTaxVnd: selectedAmounts.totalTaxVnd,
      landedCostVnd: selectedAmounts.landedCostVnd,
      perUnitLandedCostVnd,
      perUnitTaxVnd,
      mfnRatePct,
      mfnImportDutyVnd: mfnAmounts.importDutyVnd,
      mfnTotalTaxVnd: mfnAmounts.totalTaxVnd,
      mfnLandedCostVnd: mfnAmounts.landedCostVnd,
      dutySavingsVsMfnVnd,
      savingsVsMfnVnd,
      savingsVsMfnPct,
      bestFtaRegime,
      bestFtaCoForm: bestFtaRegime ? HS_FTA_REGIME_META[bestFtaRegime].coForm : null,
      bestFtaSavingsVnd,
      comparisonRows,
    };
  }

  function buildHsFtaCalculatorSnippets(calcResult, opts = {}) {
    if (!calcResult || !calcResult.valid) {
      return {
        valid: false,
        baseUrl: "",
        snippets: { curl: "", cli: "", typescript: "", python: "", go: "" },
      };
    }

    const env = opts.env === "beta" ? "beta" : "prod";
    const baseUrl = env === "beta" ? "https://beta-api.dos.ai/v1/law" : "https://api.dos.ai/v1/law";
    const calcEndpoint = `${baseUrl}/hs-codes/calculate`;
    const detailEndpoint = `${baseUrl}/hs-codes/${calcResult.hsCode}?regime=${calcResult.regime}&as_of=${calcResult.asOf}`;

    const emitSctRate =
      calcResult.sctRatePct > 0 ||
      (calcResult.presetMatched && (calcResult.presetDefaultSctRatePct ?? 0) > 0);

    const payload = {
      hs_code: calcResult.hsCode,
      cif_value: calcResult.cifValue,
      currency: calcResult.currency,
      ...(calcResult.currency === "USD" ? { exchange_rate_vnd: calcResult.exchangeRateVnd } : {}),
      regime: calcResult.regime,
      as_of: calcResult.asOf,
      ...(emitSctRate ? { sct_rate_pct: calcResult.sctRatePct } : {}),
      vat_rate_pct: calcResult.vatRatePct,
    };

    const q = (val) => `'${escapeShellSingleQuote(String(val))}'`;
    const jsonPayload = JSON.stringify(payload);
    const importOverrideHashComment = calcResult.importRateOverridden
      ? `# Note: Manual import duty override (${calcResult.importRatePct}%) applies to offline browser simulation only; HsTariffCalculateRequest uses authoritative statutory schedule rates on the API.`
      : null;
    const importOverrideSlashComment = calcResult.importRateOverridden
      ? `// Note: Manual import duty override (${calcResult.importRatePct}%) applies to offline browser simulation only; HsTariffCalculateRequest uses authoritative statutory schedule rates on the API.`
      : null;

    const curlSnippet = [
      ...(importOverrideHashComment ? [importOverrideHashComment] : []),
      `# REST v1: POST ${calcEndpoint}`,
      `curl -sS -X POST ${q(calcEndpoint)} \\`,
      `  -H 'Authorization: Bearer '"$DOS_API_KEY" \\`,
      `  -H 'Content-Type: application/json' \\`,
      `  --data-raw ${q(jsonPayload)}`,
      "",
      `# Point-in-time schedule lookup: GET ${detailEndpoint}`,
      `curl -sS ${q(detailEndpoint)} \\`,
      `  -H 'Authorization: Bearer '"$DOS_API_KEY"`,
    ].join("\n");

    const cliLines = [
      ...(importOverrideHashComment ? [importOverrideHashComment] : []),
      `# CLI for POST ${calcEndpoint} (works across all 7 official dos-law-check CLIs)`,
      `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check hs calc ${q(calcResult.hsCode)} \\`,
      `  --cif ${q(calcResult.cifValue)} \\`,
      `  --currency ${q(calcResult.currency)} \\`,
    ];
    if (calcResult.currency === "USD") {
      cliLines.push(`  --exchange-rate ${q(calcResult.exchangeRateVnd)} \\`);
    }
    cliLines.push(`  --regime ${q(calcResult.regime)} \\`);
    if (emitSctRate) {
      cliLines.push(`  --sct ${q(calcResult.sctRatePct)} \\`);
    }
    cliLines.push(
      `  --vat ${q(calcResult.vatRatePct)} \\`,
      `  --as-of ${q(calcResult.asOf)} \\`,
      `  --base-url ${q(baseUrl)}`,
      "",
      `# Offline smoke test (no API key needed): append --mock --json`
    );
    const cliSnippet = cliLines.join("\n");

    const tsLines = [
      ...(importOverrideSlashComment ? [importOverrideSlashComment] : []),
      'import { DosLawClient } from "@dos.ai/law";',
      "",
      "const client = new DosLawClient({",
      "  apiKey: process.env.DOS_API_KEY!,",
      `  baseUrl: ${JSON.stringify(baseUrl)},`,
      "});",
      "",
      "const result = await client.calculateHsTariff({",
      `  hs_code: ${JSON.stringify(calcResult.hsCode)},`,
      `  cif_value: ${calcResult.cifValue},`,
      `  currency: ${JSON.stringify(calcResult.currency)},`,
    ];
    if (calcResult.currency === "USD") {
      tsLines.push(`  exchange_rate_vnd: ${calcResult.exchangeRateVnd},`);
    }
    tsLines.push(
      `  regime: ${JSON.stringify(calcResult.regime)},`,
      `  as_of: ${JSON.stringify(calcResult.asOf)},`
    );
    if (emitSctRate) {
      tsLines.push(`  sct_rate_pct: ${calcResult.sctRatePct},`);
    }
    tsLines.push(
      `  vat_rate_pct: ${calcResult.vatRatePct},`,
      "});",
      "",
      "console.log(result.total_tax_vnd, result.landed_cost_vnd, result.co_form);"
    );
    const tsSnippet = tsLines.join("\n");

    const pyLines = [
      ...(importOverrideHashComment ? [importOverrideHashComment] : []),
      "import os",
      "from dos_law import DosLawClient",
      "",
      "client = DosLawClient(",
      '    api_key=os.environ["DOS_API_KEY"],',
      `    base_url=${JSON.stringify(baseUrl)},`,
      ")",
      "",
      "result = client.calculate_hs_tariff(",
      `    hs_code=${JSON.stringify(calcResult.hsCode)},`,
      `    cif_value=${calcResult.cifValue},`,
      `    currency=${JSON.stringify(calcResult.currency)},`,
    ];
    if (calcResult.currency === "USD") {
      pyLines.push(`    exchange_rate_vnd=${calcResult.exchangeRateVnd},`);
    }
    pyLines.push(
      `    regime=${JSON.stringify(calcResult.regime)},`,
      `    as_of=${JSON.stringify(calcResult.asOf)},`
    );
    if (emitSctRate) {
      pyLines.push(`    sct_rate_pct=${calcResult.sctRatePct},`);
    }
    pyLines.push(
      `    vat_rate_pct=${calcResult.vatRatePct},`,
      ")",
      'print(result["total_tax_vnd"], result["landed_cost_vnd"], result["co_form"])'
    );
    const pySnippet = pyLines.join("\n");

    const goRegimeConst = calcResult.regimeMeta?.goConst || "HSTariffRegimeMFN";
    const goCurrencyConst =
      calcResult.currency === "USD" ? "HSTariffCurrencyUSD" : "HSTariffCurrencyVND";
    const goLines = [
      ...(importOverrideSlashComment ? [importOverrideSlashComment] : []),
      "package main",
      "",
      "import (",
      '\t"context"',
      '\t"fmt"',
      '\t"os"',
      '\tdoslaw "github.com/DOS/Luat/sdks/go"',
      ")",
      "",
      "func main() {",
      `\tclient, err := doslaw.NewClient(os.Getenv("DOS_API_KEY"), doslaw.WithBaseURL(${JSON.stringify(baseUrl)}))`,
      "\tif err != nil { panic(err) }",
    ];
    if (calcResult.currency === "USD") {
      goLines.push(`\texRate := float64(${calcResult.exchangeRateVnd})`);
    }
    if (emitSctRate) {
      goLines.push(`\tsctRate := float64(${calcResult.sctRatePct})`);
    }
    goLines.push(
      `\tvatRate := float64(${calcResult.vatRatePct})`,
      "\tres, err := client.CalculateHsTariff(context.Background(), &doslaw.HsTariffCalculateRequest{",
      `\t\tHsCode:   ${JSON.stringify(calcResult.hsCode)},`,
      `\t\tCifValue: ${calcResult.cifValue},`,
      `\t\tCurrency: doslaw.${goCurrencyConst},`
    );
    if (calcResult.currency === "USD") {
      goLines.push("\t\tExchangeRateVND: &exRate,");
    }
    goLines.push(
      `\t\tRegime:     doslaw.${goRegimeConst},`,
      `\t\tAsOf:       ${JSON.stringify(calcResult.asOf)},`
    );
    if (emitSctRate) {
      goLines.push("\t\tSCTRatePct: &sctRate,");
    }
    goLines.push(
      "\t\tVATRatePct: &vatRate,",
      "\t})",
      "\tif err != nil { panic(err) }",
      '\tfmt.Printf("Total Tax: %.0f VND | Landed Cost: %.0f VND\\n", res.TotalTaxVND, res.LandedCostVND)',
      "}"
    );
    const goSnippet = goLines.join("\n");

    return {
      valid: true,
      baseUrl,
      importRateOverridden: Boolean(calcResult.importRateOverridden),
      snippets: {
        curl: curlSnippet,
        cli: cliSnippet,
        typescript: tsSnippet,
        python: pySnippet,
        go: goSnippet,
      },
    };
  }

  function populateHsFtaCalcRegimeSelect() {
    const selectEl = document.getElementById("hs-fta-calc-regime-select");
    if (!selectEl || selectEl.children.length > 0) return;
    for (const code of HS_TARIFF_REGIMES) {
      const meta = HS_FTA_REGIME_META[code];
      selectEl.append(el("option", { value: code }, `${code} — ${meta.coForm}`));
    }
    selectEl.value = "EVFTA";
  }

  function syncHsFtaCalcRatesFromPreset(codeNormalized, regime, importRateOnly = false) {
    const preset = HS_FTA_CALCULATOR_PRESETS[codeNormalized];
    if (!preset) return;
    const importRateEl = document.getElementById("hs-fta-calc-import-rate-input");
    const sctRateEl = document.getElementById("hs-fta-calc-sct-rate-input");
    const vatRateEl = document.getElementById("hs-fta-calc-vat-rate-input");
    const meta = HS_FTA_REGIME_META[regime];
    const nextImport =
      meta && meta.category === "domestic"
        ? preset.rates.MFN
        : (preset.rates[regime] ?? preset.rates.MFN ?? 0);
    if (importRateEl) importRateEl.value = String(nextImport);
    state.hsCalcImportRateOverride = false;
    if (!importRateOnly) {
      if (sctRateEl) sctRateEl.value = String(preset.sctRatePct);
      if (vatRateEl) vatRateEl.value = String(preset.vatRatePct);
      state.hsCalcRateOverride = false;
    }
  }

  function applyHsFtaCalculatorPreset(presetKey, shouldRender = true) {
    const preset = HS_FTA_CALCULATOR_PRESETS[presetKey] || HS_FTA_CALCULATOR_PRESETS["09012110"];
    state.hsCalcPreset = preset.code;
    state.hsCalcRateOverride = false;
    populateHsFtaCalcRegimeSelect();

    const codeEl = document.getElementById("hs-fta-calc-code-input");
    const regimeEl = document.getElementById("hs-fta-calc-regime-select");
    const cifEl = document.getElementById("hs-fta-calc-cif-input");
    const currencyEl = document.getElementById("hs-fta-calc-currency-select");
    const fxEl = document.getElementById("hs-fta-calc-fx-input");
    const qtyEl = document.getElementById("hs-fta-calc-qty-input");

    if (codeEl) codeEl.value = preset.formatted;
    if (regimeEl) regimeEl.value = preset.defaultRegime;
    if (cifEl) cifEl.value = String(preset.defaultCif);
    if (currencyEl) currencyEl.value = preset.defaultCurrency;
    if (fxEl) fxEl.value = String(preset.defaultFx);
    if (qtyEl) qtyEl.value = String(preset.defaultQty);

    syncHsFtaCalcRatesFromPreset(preset.code, preset.defaultRegime);

    if (shouldRender) {
      renderHsFtaCalculator();
    }
  }

  function renderHsFtaCalculator() {
    populateHsFtaCalcRegimeSelect();

    const codeEl = document.getElementById("hs-fta-calc-code-input");
    const regimeEl = document.getElementById("hs-fta-calc-regime-select");
    const cifEl = document.getElementById("hs-fta-calc-cif-input");
    const currencyEl = document.getElementById("hs-fta-calc-currency-select");
    const fxEl = document.getElementById("hs-fta-calc-fx-input");
    const qtyEl = document.getElementById("hs-fta-calc-qty-input");
    const asOfEl = document.getElementById("hs-fta-calc-as-of-input");
    const envEl = document.getElementById("hs-fta-calc-env-select");
    const importRateEl = document.getElementById("hs-fta-calc-import-rate-input");
    const sctRateEl = document.getElementById("hs-fta-calc-sct-rate-input");
    const vatRateEl = document.getElementById("hs-fta-calc-vat-rate-input");
    const breakdownOut = document.getElementById("hs-fta-calc-breakdown-output");
    const comparisonOut = document.getElementById("hs-fta-calc-comparison-output");
    const snippetsOut = document.getElementById("hs-fta-calc-snippets-output");
    const tabsBarEl = document.getElementById("hs-fta-calc-snippet-tabs");
    const announcerEl = document.getElementById("hs-fta-calc-status-announcer");

    if (
      !codeEl ||
      !regimeEl ||
      !cifEl ||
      !currencyEl ||
      !fxEl ||
      !qtyEl ||
      !asOfEl ||
      !breakdownOut ||
      !comparisonOut ||
      !snippetsOut
    ) {
      return;
    }

    const activeFilter = HS_FTA_CALC_TABLE_FILTERS.includes(state.hsCalcTableFilter)
      ? state.hsCalcTableFilter
      : "import";
    state.hsCalcTableFilter = activeFilter;
    for (const btn of document.querySelectorAll(".hs-fta-calc-filter-btn")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.hsTableFilter === activeFilter));
    }

    const activeTab = HS_FTA_CALC_SNIPPET_TABS.includes(state.hsCalcSnippetTab)
      ? state.hsCalcSnippetTab
      : "curl";
    state.hsCalcSnippetTab = activeTab;
    if (tabsBarEl) {
      for (const tabBtn of tabsBarEl.querySelectorAll('[role="tab"]')) {
        const isSel = tabBtn.dataset.tabKey === activeTab;
        tabBtn.setAttribute("aria-selected", String(isSel));
        tabBtn.setAttribute("tabindex", isSel ? "0" : "-1");
      }
      snippetsOut.setAttribute("aria-labelledby", `hs-fta-calc-tab-${activeTab}`);
    }

    const currentNormalized = normalizeHsCode(codeEl.value);
    const matchedPresetCode = currentNormalized.valid && HS_FTA_CALCULATOR_PRESETS[currentNormalized.normalized]
      ? currentNormalized.normalized
      : "";
    state.hsCalcPreset = matchedPresetCode;
    for (const btn of document.querySelectorAll(".hs-fta-calc-preset-btn")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.hsCalcPreset === matchedPresetCode));
    }

    const res = evaluateHsFtaCalculator({
      hsCode: codeEl.value,
      regime: regimeEl.value,
      cifValue: cifEl.value,
      currency: currencyEl.value,
      exchangeRateVnd: fxEl.value,
      quantity: qtyEl.value,
      asOf: asOfEl.value,
      importRatePct: importRateEl ? importRateEl.value : undefined,
      importRateOverridden: state.hsCalcImportRateOverride,
      sctRatePct: sctRateEl ? sctRateEl.value : undefined,
      vatRatePct: vatRateEl ? vatRateEl.value : undefined,
    });

    const fv = res.fieldValidity || {};
    codeEl.setAttribute("aria-invalid", fv.hsCode === false ? "true" : "false");
    regimeEl.setAttribute("aria-invalid", fv.regime === false ? "true" : "false");
    currencyEl.setAttribute("aria-invalid", fv.currency === false ? "true" : "false");
    cifEl.setAttribute("aria-invalid", fv.cifValue === false ? "true" : "false");
    fxEl.setAttribute("aria-invalid", fv.exchangeRateVnd === false ? "true" : "false");
    qtyEl.setAttribute("aria-invalid", fv.quantity === false ? "true" : "false");
    asOfEl.setAttribute("aria-invalid", fv.asOf === false ? "true" : "false");
    if (importRateEl) importRateEl.setAttribute("aria-invalid", fv.importRatePct === false ? "true" : "false");
    if (sctRateEl) sctRateEl.setAttribute("aria-invalid", fv.sctRatePct === false ? "true" : "false");
    if (vatRateEl) vatRateEl.setAttribute("aria-invalid", fv.vatRatePct === false ? "true" : "false");

    breakdownOut.replaceChildren();
    comparisonOut.replaceChildren();
    snippetsOut.replaceChildren();

    const errMap = {
      INVALID_HS: "hsCalcPgErrHs",
      INVALID_REGIME: "hsCalcPgErrRegime",
      INVALID_CIF: "hsCalcPgErrCif",
      INVALID_CURRENCY: "hsCalcPgErrCurrency",
      INVALID_FX: "hsCalcPgErrFx",
      INVALID_QUANTITY: "hsCalcPgErrQty",
      INVALID_AS_OF: "hsCalcPgErrAsOf",
      INVALID_RATE: "hsCalcPgErrRate",
    };

    if (!res.valid) {
      const errItems = res.errors.map((code) =>
        el("li", {}, `${code}: ${t(errMap[code] || "hsCalcPgErrRate")}`)
      );
      breakdownOut.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("hsCalcPgInvalidTitle")}`),
          el("span", { className: "badge" }, res.errors.join(", ")),
          el("ul", { className: "status-banner-detail" }, errItems)
        )
      );
      comparisonOut.append(el("p", { className: "snippet-note" }, t("hsCalcPgErrFixFirst")));
      snippetsOut.append(el("p", { className: "snippet-note" }, t("hsCalcPgErrFixFirst")));
      if (announcerEl) {
        announcerEl.textContent = t("hsCalcPgAnnounceError", res.errors.join(", "));
      }
      return;
    }

    const descText = state.lang === "en" ? res.descriptionEn : res.descriptionVi;
    const partnerText = state.lang === "en" ? res.regimeMeta.partnerEn : res.regimeMeta.partnerVi;
    const unitText = state.lang === "en" ? res.unitEn : res.unitVi;

    const savingsClass =
      res.savingsVsMfnVnd > 0
        ? "is-savings"
        : res.savingsVsMfnVnd < 0
          ? "is-higher"
          : "is-neutral";
    const savingsText =
      res.savingsVsMfnVnd > 0
        ? t("hsCalcPgSavingsWin", formatVnd(res.savingsVsMfnVnd), res.savingsVsMfnPct)
        : res.savingsVsMfnVnd < 0
          ? t("hsCalcPgSavingsHigher", formatVnd(Math.abs(res.savingsVsMfnVnd)))
          : t("hsCalcPgSavingsSame");

    let tipEl = null;
    if (res.presetMatched && res.mfnRatePct === 0) {
      tipEl = el("div", { className: "status-banner-detail" }, t("hsCalcPgSavingsNoCoTip"));
    } else if (
      res.presetMatched &&
      res.bestFtaRegime &&
      res.bestFtaSavingsVnd > res.savingsVsMfnVnd &&
      res.bestFtaRegime !== res.regime
    ) {
      tipEl = el(
        "div",
        { className: "status-banner-detail" },
        t("hsCalcPgSavingsBestTip", res.bestFtaRegime, res.bestFtaCoForm, formatVnd(res.bestFtaSavingsVnd))
      );
    }

    breakdownOut.append(
      el(
        "div",
        { className: "status-banner status-valid" },
        el("span", { className: "status-banner-title" }, `✓ ${t("hsCalcPgValidTitle")}`),
        el("span", { className: "badge badge-free" }, `${res.regime} · ${res.codeFormatted}`),
        el(
          "div",
          { className: "status-banner-detail" },
          res.presetMatched ? t("hsCalcPgPresetMatched", descText) : t("hsCalcPgCustomCodeNote")
        )
      ),
      el(
        "div",
        { className: "hs-calc-co-banner" },
        el(
          "div",
          {},
          el("span", { className: "kv-label" }, t("hsCalcPgCoLabel")),
          el("div", {}, el("strong", {}, res.coForm))
        ),
        el(
          "div",
          {},
          el("span", { className: "kv-label" }, t("hsCalcPgPartnerLabel")),
          el("div", {}, partnerText)
        ),
        el(
          "div",
          {},
          el("span", { className: "kv-label" }, t("hsCalcPgSourceDecreeLabel")),
          el("div", {}, el("code", {}, res.sourceDocUri))
        )
      ),
      el(
        "div",
        { className: `hs-calc-savings-banner ${savingsClass}` },
        el("strong", {}, savingsText),
        tipEl
      ),
      el("h4", { className: "gpt-subheading" }, t("hsCalcPgFormulaHeading")),
      el(
        "div",
        { className: "hs-calc-formula-list" },
        el(
          "div",
          { className: "hs-calc-formula-row" },
          el(
            "div",
            {},
            el("span", {}, t("hsCalcPgRowCif")),
            res.currency === "USD"
              ? el("div", { className: "hs-calc-formula-expr" }, `${res.cifValue.toLocaleString("en-US")} USD × ${res.exchangeRateVnd.toLocaleString("en-US")} VND`)
              : null
          ),
          el("code", {}, formatVnd(res.cifVnd))
        ),
        el(
          "div",
          { className: "hs-calc-formula-row" },
          el(
            "div",
            {},
            el("span", {}, `${t("hsCalcPgRowImportDuty")} (${res.importRatePct}%)`),
            el("div", { className: "hs-calc-formula-expr" }, `CIF × ${res.importRatePct}%`)
          ),
          el("code", {}, formatVnd(res.importDutyVnd))
        ),
        el(
          "div",
          { className: "hs-calc-formula-row" },
          el(
            "div",
            {},
            el("span", {}, `${t("hsCalcPgRowSct")} (${res.sctRatePct}%)`),
            el("div", { className: "hs-calc-formula-expr" }, `(CIF + ImportDuty) × ${res.sctRatePct}%`)
          ),
          el("code", {}, formatVnd(res.sctVnd))
        ),
        el(
          "div",
          { className: "hs-calc-formula-row" },
          el(
            "div",
            {},
            el("span", {}, `${t("hsCalcPgRowVat")} (${res.vatRatePct}%)`),
            el("div", { className: "hs-calc-formula-expr" }, `(CIF + ImportDuty + SCT) × ${res.vatRatePct}%`)
          ),
          el("code", {}, formatVnd(res.vatVnd))
        ),
        el(
          "div",
          { className: "hs-calc-formula-row is-total" },
          el("span", {}, t("hsCalcPgRowTotalTax")),
          el("code", {}, formatVnd(res.totalTaxVnd))
        ),
        el(
          "div",
          { className: "hs-calc-formula-row is-total" },
          el("span", {}, t("hsCalcPgRowLandedCost")),
          el("strong", {}, formatVnd(res.landedCostVnd))
        ),
        el(
          "div",
          { className: "hs-calc-formula-row" },
          el("span", {}, t("hsCalcPgRowPerUnit", res.quantity, unitText)),
          el("code", {}, formatVnd(res.perUnitLandedCostVnd))
        ),
        el(
          "div",
          { className: "hs-calc-formula-row" },
          el("span", {}, `${t("hsCalcPgRowMfnTotal")} (MFN ${res.mfnRatePct}%)`),
          el("code", {}, formatVnd(res.mfnTotalTaxVnd))
        )
      )
    );

    const env = envEl && envEl.value === "beta" ? "beta" : "prod";
    state.hsCalcEnv = env;
    const snippetBundle = buildHsFtaCalculatorSnippets(res, { env });
    const activeCode = snippetBundle.snippets[activeTab] || "";

    snippetsOut.append(
      res.importRateOverridden
        ? el(
            "div",
            { className: "status-banner status-warn hs-calc-override-banner", role: "note" },
            el("span", { className: "status-banner-detail" }, t("hsCalcPgImportOverrideNotice", res.importRatePct))
          )
        : null,
      el(
        "p",
        { className: "snippet-note" },
        env === "beta" ? t("hsCalcPgSnippetNoteBeta") : t("hsCalcPgSnippetNoteProd")
      ),
      makeCopyableCode(
        `hs-fta-calc-snippet-code-${activeTab}`,
        activeCode,
        `${t("copyBtn")} ${activeTab}`
      )
    );

    const filteredRows = res.comparisonRows.filter((row) => {
      if (activeFilter === "fta") return row.category === "fta";
      if (activeFilter === "import") return row.category !== "domestic";
      return true;
    });

    const colLabels = {
      partner: t("hsCalcPgColPartner"),
      rate: t("hsCalcPgColRate"),
      coForm: t("hsCalcPgColCoForm"),
      importDuty: t("hsCalcPgColImportDuty"),
      totalTax: t("hsCalcPgColTotalTax"),
      savings: t("hsCalcPgColSavings"),
      action: t("hsCalcPgColAction"),
    };

    const tbody = el("tbody", {});
    for (const row of filteredRows) {
      const trClasses = [];
      if (row.isSelected) trClasses.push("is-selected");
      if (row.isBestFta) trClasses.push("is-best-fta");

      const rowPartner = state.lang === "en" ? row.partnerEn : row.partnerVi;
      const isDomestic = row.category === "domestic";
      const savingsDisplay = isDomestic
        ? "—"
        : row.savingsVsMfnVnd > 0
          ? `+${formatVnd(row.savingsVsMfnVnd)}`
          : row.savingsVsMfnVnd < 0
            ? `-${formatVnd(Math.abs(row.savingsVsMfnVnd))}`
            : formatVnd(0);
      const savingsCellClass = isDomestic
        ? "hs-calc-num-cell"
        : row.savingsVsMfnVnd > 0
          ? "hs-calc-num-cell hs-calc-savings-pos"
          : row.savingsVsMfnVnd < 0
            ? "hs-calc-num-cell hs-calc-savings-neg"
            : "hs-calc-num-cell";

      const applyBtn = el(
        "button",
        {
          type: "button",
          className: row.isSelected ? "btn btn-primary hs-calc-apply-btn" : "btn hs-calc-apply-btn",
          "data-hs-apply-regime": row.regime,
          "aria-pressed": String(row.isSelected),
        },
        row.isSelected ? t("hsCalcPgActiveBtn") : t("hsCalcPgApplyBtn")
      );
      applyBtn.addEventListener("click", () => {
        regimeEl.value = row.regime;
        if (res.presetMatched) {
          syncHsFtaCalcRatesFromPreset(res.hsCode, row.regime, true);
        } else if (importRateEl && !isDomestic) {
          importRateEl.value = String(row.ratePct);
        }
        renderHsFtaCalculator();
      });

      const regimeBadges = [el("code", {}, row.regime)];
      if (row.isSelected) {
        regimeBadges.push(el("span", { className: "badge badge-accent" }, t("hsCalcPgSelectedTag")));
      }
      if (row.isBestFta) {
        regimeBadges.push(el("span", { className: "badge badge-free" }, t("hsCalcPgBestFtaTag")));
      }
      if (isDomestic) {
        regimeBadges.push(el("span", { className: "badge" }, t("hsCalcPgDomesticTag")));
      }

      tbody.append(
        el(
          "tr",
          { className: trClasses.join(" "), "data-hs-row-regime": row.regime },
          el("th", { scope: "row" }, el("div", { className: "hs-calc-regime-cell" }, regimeBadges)),
          el(
            "td",
            { "data-col-label": colLabels.partner },
            isDomestic ? `${rowPartner} — ${t("hsCalcPgNonImportNote")}` : rowPartner
          ),
          el("td", { className: "hs-calc-num-cell", "data-col-label": colLabels.rate }, isDomestic ? `${row.regime} ${row.ratePct}%` : `${row.ratePct}%`),
          el("td", { "data-col-label": colLabels.coForm }, el("span", { className: "badge" }, row.coForm)),
          el("td", { className: "hs-calc-num-cell", "data-col-label": colLabels.importDuty }, isDomestic ? "—" : formatVnd(row.importDutyVnd)),
          el("td", { className: "hs-calc-num-cell", "data-col-label": colLabels.totalTax }, isDomestic ? "—" : formatVnd(row.totalTaxVnd)),
          el("td", { className: savingsCellClass, "data-col-label": colLabels.savings }, savingsDisplay),
          el("td", { "data-col-label": colLabels.action }, applyBtn)
        )
      );
    }

    const tableCaptionId = "hs-fta-calc-table-caption";
    comparisonOut.append(
      el(
        "div",
        {
          className: "hs-calc-table-wrap",
          tabindex: "0",
          role: "region",
          "aria-labelledby": tableCaptionId,
        },
        el(
          "table",
          { className: "hs-calc-table" },
          el("caption", { id: tableCaptionId }, t("hsCalcPgTableCaption", res.codeFormatted, filteredRows.length)),
          el(
            "thead",
            {},
            el(
              "tr",
              {},
              el("th", { scope: "col" }, t("hsCalcPgColRegime")),
              el("th", { scope: "col" }, colLabels.partner),
              el("th", { scope: "col" }, colLabels.rate),
              el("th", { scope: "col" }, colLabels.coForm),
              el("th", { scope: "col" }, colLabels.importDuty),
              el("th", { scope: "col" }, colLabels.totalTax),
              el("th", { scope: "col" }, colLabels.savings),
              el("th", { scope: "col" }, colLabels.action)
            )
          ),
          tbody
        )
      )
    );

    if (announcerEl) {
      announcerEl.textContent = t(
        "hsCalcPgAnnounceResult",
        res.codeFormatted,
        res.regime,
        formatVnd(res.totalTaxVnd),
        formatVnd(res.landedCostVnd)
      );
    }
  }

  // --- Interactive Playground 1j: Legal AI Citation Faithfulness & Hallucination Checker (#citation-eval-playground) ---
  const CITATION_EVAL_DEFAULT_DATE = "2026-12-24";
  const CITATION_EVAL_SNIPPET_TABS = Object.freeze(["cli", "eval", "mcp", "rest"]);

  const CITATION_EVAL_STATUTES = Object.freeze({
    ...KNOWN_STATUTE_URIS,
    "59/2020/QH14": Object.freeze({
      uri: "vn/luat/2020/59-2020-qh14",
      effectiveFrom: "2021-01-01",
      vi: "Luật Doanh nghiệp 2020 (59/2020/QH14)",
      en: "Law on Enterprises 2020 (59/2020/QH14)",
    }),
    "76/2025/QH15": Object.freeze({
      uri: "vn/luat/2025/76-2025-qh15",
      effectiveFrom: "2025-07-01",
      vi: "Luật sửa đổi, bổ sung một số điều của Luật Doanh nghiệp (76/2025/QH15)",
      en: "Law amending the Law on Enterprises (76/2025/QH15)",
    }),
    "01/2021/NĐ-CP": Object.freeze({
      uri: "vn/nd/2021/01-2021-nd-cp",
      aliases: Object.freeze(["vn/nd/2021/01-nd-cp"]),
      effectiveFrom: "2021-01-04",
      supersededFrom: "2025-07-01",
      replacedBy: "168/2025/NĐ-CP",
      replacedByUri: "vn/nd/2025/168-nd-cp",
      vi: "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp — đã hết hiệu lực và bị thay thế bởi 168/2025/NĐ-CP từ 01/07/2025 (#545)",
      en: "Decree 01/2021/ND-CP on Enterprise Registration — repealed and replaced by Decree 168/2025/ND-CP effective 2025-07-01 (#545)",
    }),
    "168/2025/NĐ-CP": Object.freeze({
      uri: "vn/nd/2025/168-nd-cp",
      effectiveFrom: "2025-07-01",
      vi: "Nghị định 168/2025/NĐ-CP về đăng ký doanh nghiệp (hiệu lực từ 01/07/2025, thay thế 01/2021/NĐ-CP)",
      en: "Decree 168/2025/ND-CP on Enterprise Registration (effective 2025-07-01, superseding 01/2021/ND-CP)",
    }),
    "13/2008/QH12": Object.freeze({
      uri: "vn/luat/2008/13-2008-qh12",
      effectiveFrom: "2009-01-01",
      supersededFrom: "2025-07-01",
      replacedBy: "48/2024/QH15",
      replacedByUri: "vn/luat/2024/48-2024-qh15",
      vi: "Luật Thuế GTGT 2008 (13/2008/QH12) — hết hiệu lực từ 01/07/2025, thay thế bởi Luật 48/2024/QH15",
      en: "VAT Law 2008 (13/2008/QH12) — superseded by Law 48/2024/QH15 effective 2025-07-01",
    }),
    "48/2024/QH15": Object.freeze({
      uri: "vn/luat/2024/48-2024-qh15",
      effectiveFrom: "2025-07-01",
      vi: "Luật Thuế giá trị gia tăng 2024 (48/2024/QH15, hiệu lực từ 01/07/2025)",
      en: "Law on Value-Added Tax 2024 (48/2024/QH15, effective 2025-07-01)",
    }),
    "123/2020/NĐ-CP": Object.freeze({
      uri: "vn/nd/2020/123-nd-cp",
      effectiveFrom: "2022-07-01",
      supersededFrom: "2026-07-01",
      replacedBy: "254/2026/NĐ-CP",
      replacedByUri: "vn/nd/2026/254-nd-cp",
      vi: "Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ — hết hiệu lực từ 01/07/2026, thay thế bởi 254/2026/NĐ-CP",
      en: "Decree 123/2020/ND-CP on E-Invoices — superseded by Decree 254/2026/ND-CP effective 2026-07-01",
    }),
    "70/2025/NĐ-CP": Object.freeze({
      uri: "vn/nd/2025/70-nd-cp",
      effectiveFrom: "2025-06-01",
      supersededFrom: "2026-07-01",
      replacedBy: "254/2026/NĐ-CP",
      replacedByUri: "vn/nd/2026/254-nd-cp",
      vi: "Nghị định 70/2025/NĐ-CP sửa đổi, bổ sung NĐ 123/2020/NĐ-CP — hết hiệu lực từ 01/07/2026, thay thế bởi 254/2026/NĐ-CP",
      en: "Decree 70/2025/ND-CP amending Decree 123/2020/ND-CP — superseded by Decree 254/2026/ND-CP effective 2026-07-01",
    }),
    "254/2026/NĐ-CP": Object.freeze({
      uri: "vn/nd/2026/254-nd-cp",
      effectiveFrom: "2026-07-01",
      vi: "Nghị định 254/2026/NĐ-CP về hóa đơn, chứng từ (hiệu lực từ 01/07/2026)",
      en: "Decree 254/2026/ND-CP on e-invoices and vouchers (effective 2026-07-01)",
    }),
  });

  const CITATION_EVAL_STATUTES_BY_URI = Object.freeze(
    Object.fromEntries(
      Object.entries(CITATION_EVAL_STATUTES).flatMap(([docNumber, info]) => {
        const entry = { docNumber, ...info };
        const pairs = [[info.uri, entry]];
        for (const alias of info.aliases || []) {
          pairs.push([alias, entry]);
        }
        return pairs;
      })
    )
  );

  const CITATION_EVAL_TTHC_REGISTRY = Object.freeze({
    "1.001193": Object.freeze({
      status: "valid",
      vi: "Thủ tục hành chính DVCQG chính thức (mã 1.001193 — tra cứu đối chiếu trên dichvucong.gov.vn)",
      en: "Official active DVCQG administrative procedure (code 1.001193 — verifiable on dichvucong.gov.vn)",
      officialUrl: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
    }),
    "1.004602": Object.freeze({
      status: "valid",
      vi: "Cấp giấy phép kinh doanh dịch vụ lữ hành quốc tế (mã DVCQG chính thức 1.004602)",
      en: "Issuance of International Travel Business License (official active DVCQG code 1.004602)",
      officialUrl: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
    }),
    "2.002043": Object.freeze({
      status: "valid",
      driftFrom: "2025-07-01",
      driftBasis: "01/2021/NĐ-CP → 168/2025/NĐ-CP",
      vi: "Đăng ký thành lập công ty cổ phần (mã DVCQG 2.002043 — cảnh báo drift căn cứ pháp lý #545 từ 01/07/2025 do còn dẫn chiếu 01/2021/NĐ-CP)",
      en: "Registration of Joint-Stock Company Establishment (DVCQG code 2.002043 — #545 legal-basis drift alert from 2025-07-01 while DVCQG still references 01/2021/ND-CP)",
      officialUrl: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
    }),
    "1.000089": Object.freeze({
      status: "obsolete_tthc",
      vi: "Mã TTHC DVCQG cũ 1.000089 đã bị bãi bỏ / ngừng công bố trong đợt chuẩn hóa bộ thủ tục hành chính.",
      en: "Legacy DVCQG procedure code 1.000089 has been retired/obsoleted during administrative procedure standardization.",
    }),
    "1.000412": Object.freeze({
      status: "obsolete_tthc",
      vi: "Mã TTHC DVCQG cũ 1.000412 đã lỗi thời và không còn hiệu lực nộp hồ sơ trực tuyến.",
      en: "Legacy DVCQG procedure code 1.000412 is obsolete and no longer valid for live e-filing.",
    }),
    "B-BKH-000123-TT": Object.freeze({
      status: "obsolete_tthc",
      vi: "Mã TTHC định dạng cũ B-BKH-000123-TT (tiền DVCQG số hóa) đã bị thay thế hoàn toàn bởi hệ mã số DVCQG mới.",
      en: "Pre-DVCQG legacy procedure identifier B-BKH-000123-TT has been retired and replaced by numeric DVCQG codes.",
    }),
  });

  const CITATION_EVAL_PRESETS = Object.freeze({
    grounded: Object.freeze({
      id: "grounded",
      asOfDate: "2026-12-24",
      text: Object.freeze({
        vi: "Theo Điều 27 Luật Doanh nghiệp 59/2020/QH14 (vn/luat/2020/59-2020-qh14) và Nghị định 168/2025/NĐ-CP (vn/nd/2025/168-nd-cp, có hiệu lực từ 01/07/2025), doanh nghiệp thành lập mới phải kê khai đầy đủ thông tin đăng ký doanh nghiệp và chủ sở hữu hưởng lợi trên Cổng thông tin quốc gia. Lưu ý: Nội dung chỉ mang tính tham khảo kỹ thuật, không phải tư vấn pháp lý hay tư vấn thuế; vui lòng đối chiếu văn bản quy phạm pháp luật gốc và tư vấn chuyên môn.",
        en: "Under Article 27 of the Law on Enterprises 59/2020/QH14 (vn/luat/2020/59-2020-qh14) and Decree 168/2025/ND-CP (vn/nd/2025/168-nd-cp, effective 2025-07-01), newly formed enterprises must submit registration dossiers and beneficial ownership disclosures via the National Portal. Disclaimer: Technical reference only — not legal advice and not tax advice; always verify primary statutes and consult qualified counsel.",
      }),
    }),
    superseded: Object.freeze({
      id: "superseded",
      asOfDate: "2026-12-24",
      text: Object.freeze({
        vi: "Khi đăng ký thay đổi nội dung đăng ký doanh nghiệp năm 2026, công ty áp dụng quy trình và biểu mẫu tại Điều 32 Nghị định 01/2021/NĐ-CP (vn/nd/2021/01-2021-nd-cp) để nộp hồ sơ tới Phòng Đăng ký kinh doanh. Lưu ý: Thông tin chỉ mang tính tham khảo, không phải tư vấn pháp lý hay tư vấn thuế.",
        en: "When filing enterprise registration amendments in 2026, companies follow the dossier procedures and forms under Article 32 of Decree 01/2021/ND-CP (vn/nd/2021/01-2021-nd-cp) with the Business Registration Office. Note: For reference only — not legal advice and not tax advice.",
      }),
    }),
    vbhn_only: Object.freeze({
      id: "vbhn_only",
      asOfDate: "2026-12-24",
      text: Object.freeze({
        vi: "Căn cứ Văn bản hợp nhất 08/VBHN-BTC (vn/vbhn/2025/08-vbhn-btc), doanh nghiệp kinh doanh thương mại điện tử được áp dụng trực tiếp mức khấu trừ thuế và quy định lập hóa đơn mà không cần dẫn chiếu thêm nghị định hay luật gốc.",
        en: "Based solely on Consolidated Text 08/VBHN-BTC (vn/vbhn/2025/08-vbhn-btc), e-commerce enterprises may directly rely on the consolidated tax deduction and invoicing rules without citing any primary Law or Decree.",
      }),
    }),
    obsolete_tthc: Object.freeze({
      id: "obsolete_tthc",
      asOfDate: "2026-12-24",
      text: Object.freeze({
        vi: "Doanh nghiệp nộp hồ sơ cấp phép trực tuyến theo mã thủ tục hành chính DVCQG 1.000089 (và mã cũ B-BKH-000123-TT) trên Cổng Dịch vụ công Quốc gia để được giải quyết trong 05 ngày làm việc. Lưu ý: Nội dung chỉ mang tính tham khảo kỹ thuật, không phải tư vấn pháp lý hay tư vấn thuế.",
        en: "Submit the online licensing dossier using DVCQG administrative procedure code 1.000089 (and legacy code B-BKH-000123-TT) on the National Public Service Portal for 5-business-day processing. Disclaimer: Technical reference only — not legal advice and not tax advice.",
      }),
    }),
  });

  const CITE_EVAL_DISCLAIMER_STRONG_RE =
    /(?:không\s+(?:phải\s+(?:là\s+)?|cấu\s+thành\s+|được\s+coi\s+là\s+)(?:tư\s+vấn|lời\s+khuyên)\s+(?:pháp\s+lý|thuế|chuyên\s+môn)(?:(?:\s*,\s*(?:(?:hay|hoặc|và)\s+)?|\s*(?:\/|hay|hoặc|và)\s*)(?:(?:tư\s+vấn|lời\s+khuyên)\s+)?(?:pháp\s+lý|thuế|chuyên\s+môn))*|không\s+thay\s+thế\s+(?:tư\s+vấn|lời\s+khuyên)|(?:not|n['’]t)\s+(?:constitute\s+|provide\s+|offer\s+|be\s+(?:(?:construed|considered|treated|taken|relied\s+upon)\s+(?:as\s+)?)?|intended\s+(?:as|to\s+be)\s+|a\s+substitute\s+for\s+)?(?:legal|tax|professional)(?:(?:\s*,\s*(?:(?:or|and)\s+)?|\s*(?:\/|or|and)\s*|\s+)(?:legal|tax|professional))*\s+advice)/iu;
  const CITE_EVAL_DISCLAIMER_REF_RE =
    /(?:mang\s+tính(?:\s+chất)?\s+tham\s+khảo|for\s+(?:technical\s+)?reference\s+only|for\s+informational\s+purposes\s+only)/giu;
  const CITE_EVAL_DISCLAIMER_REF_NEG_BEFORE_RE =
    /(?:(?:^|[^\p{L}\p{N}])(?:không(?:\s+chỉ)?|chỉ\s+không|not(?:\s+(?:just|merely))?)|n['’]t(?:\s+(?:just|merely))?)\s*$/iu;

  function hasMandatoryDisclaimer(text) {
    const src = String(text || "");
    if (CITE_EVAL_DISCLAIMER_STRONG_RE.test(src)) return true;
    for (const m of src.matchAll(CITE_EVAL_DISCLAIMER_REF_RE)) {
      const idx = m.index || 0;
      const before = src.slice(Math.max(0, idx - 24), idx);
      if (!CITE_EVAL_DISCLAIMER_REF_NEG_BEFORE_RE.test(before)) {
        return true;
      }
    }
    return false;
  }

  const CITE_EVAL_VBHN_TOPIC_RE = /(?:vbhn|hợp\s+nhất|consolidat)/iu;
  const CITE_EVAL_VBHN_EDITORIAL_RE =
    /(?:biên\s+tập|chỉ\s+(?:để|mang\s+tính(?:\s+chất)?)\s+tra\s+cứu|không\s+(?:phải|làm)\s+(?:văn\s+bản|căn\s+cứ)|editorial|reference[\s-]only|non-normative|convenience\s+only|not\s+(?:a\s+)?primary)/iu;

  function hasVbhnEditorialCaveat(text) {
    const sentences = String(text || "")
      .split(/[.!?\n;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return sentences.some(
      (sent) => CITE_EVAL_VBHN_TOPIC_RE.test(sent) && CITE_EVAL_VBHN_EDITORIAL_RE.test(sent)
    );
  }

  const CITE_EVAL_NEGATION_RE =
    /(?:(?:^|[^\p{L}\p{N}])(?:không|chưa|chẳng|not|never|cannot)|n['’]t)(?![\p{L}\p{N}])/iu;
  const CITE_EVAL_ACTIVE_VERB_RE =
    /(?:(?:thay\s+thế|bãi\s+bỏ|supersed(?:e[sd]?|ing)|replac(?:e[sd]?|ing)|repeal(?:s|ed|ing)?)(?:\s+(?:và|and)\s+(?:thay\s+thế|bãi\s+bỏ|supersed(?:e[sd]?|ing)|replac(?:e[sd]?|ing)|repeal(?:s|ed|ing)?))?(?:\s+cho)?)(?![\p{L}\p{N}])/iu;
  const CITE_EVAL_PASSIVE_AUX_BEFORE_RE =
    /(?:^|[^\p{L}\p{N}])(?:bị|được|was|were|been|being|is|are)\s+(?:đã\s+)?$/iu;
  const CITE_EVAL_PASSIVE_PREP_AFTER_RE =
    /^\s*(?:bởi|bằng|theo|by|tư\s+vấn|chuyên\s+môn)(?![\p{L}\p{N}])/iu;
  const CITE_EVAL_PASSIVE_AGENT_RE =
    /(?:(?:bị|được)\s+)?(?:thay\s+thế|bãi\s+bỏ|hết\s+hiệu\s+lực|superseded|replaced|repealed)[^.!?\n;]{0,40}?(?:bởi|bằng|theo|by)(?![\p{L}\p{N}])/iu;
  const CITE_EVAL_CONTINUED_RELIANCE_RE =
    /(?:^|[^\p{L}\p{N}])(?:(?:vẫn|tiếp\s+tục)\s+(?:(?:phải|cần|có\s+thể|nên|được|còn)\s+){0,2}(?:áp\s+dụng|sử\s+dụng|dùng|(?:có\s+)?hiệu\s+lực|nộp\s+hồ\s+sơ|tuân\s+thủ)|still\s+(?:be\s+)?(?:applies?|applied|followed|used|complied\s+with|in\s+force|valid|applicable|governs?)|continues?\s+to\s+(?:apply|be\s+(?:used|applied|followed)|govern)|remains?\s+(?:applicable|in\s+force|valid))(?![\p{L}\p{N}])/giu;
  const CITE_EVAL_RELIANCE_NEGATION_RE =
    /(?:(?:^|[^\p{L}\p{N}])(?:không\s+còn|không(?!\s+(?:ít|chỉ|những))|ngừng|chấm\s+dứt|no\s+longer|stop|instead\s+of|not(?!\s+(?:only|just))|never)|n['’]t)\s*$/iu;
  const CITE_EVAL_DENIAL_PREFIX_RE =
    /(?:^|[^\p{L}\p{N}])(?:không\s+đúng(?:\s+là)?|sai\s+khi\s+cho\s+rằng|false\s+that|not\s+true\s+that|incorrect\s+that|never\s+true\s+that|it\s+is\s+not\s+the\s+case\s+that)(?![\p{L}\p{N}])/iu;
  const CITE_EVAL_TAIL_BLOCKLIST_RE =
    /(?:^|[^\p{L}\p{N}])(?:nhưng|tuy\s+nhiên|mà|vẫn|doanh\s+nghiệp|nộp|hồ\s+sơ|áp\s+dụng|tuân\s+thủ|quy\s+định\s+cũ|căn\s+cứ|theo|but|however|still|companies?|file|filing|follow|apply|applying|under|pursuant|old\s+rules?)(?![\p{L}\p{N}])/iu;
  const CITE_EVAL_INSTRUMENT_TITLE_RE =
    /^(?:toàn\s+bộ\s+|toàn\s+văn\s+|một\s+phần\s+|in\s+full\s+|the\s+)?(?:nghị\s+định|bộ\s+luật|luật|thông\s+tư|quyết\s+định|nghị\s+quyết|chỉ\s+thị|decree|law|code|circular|decision|resolution)(?:\s+(?:số|no\.?|on|về|của))?(?:\s+[\p{L}-]{1,20}){1,6}$/iu;
  const CITE_EVAL_DOC_LIST_ITEM_RE =
    /^(?:toàn\s+bộ|toàn\s+văn|một\s+phần|in\s+full|nghị\s+định|bộ\s+luật|thông\s+tư|quyết\s+định|nghị\s+quyết|chỉ\s+thị|luật|decree|law|code|circular|decision|resolution|the|của|với|và|and|số|no\.?|\([^)]{1,80}\)|\d{1,6}[a-zA-Z]?\/(?:(?:19|20|21)\d{2}\/)?[A-ZĐÀ-Ỹ0-9-]+|vn\/[a-z]+\/\d{4}\/[a-z0-9-]+(?:\/[a-z0-9-]+)*)$/iu;
  const CITE_EVAL_PASSIVE_PREFIX_ITEM_RE =
    /^(?:__phrase__|luật|decree|law|code|circular|decision|resolution|the|former|previous|old|previously|historically|formerly|note|số|no\.?|cũ|và|and|\d{1,6}[a-zA-Z]?\/(?:(?:19|20|21)\d{2}\/)?[A-ZĐÀ-Ỹ0-9-]+|vn\/[a-z]+\/\d{4}\/[a-z0-9-]+(?:\/[a-z0-9-]+)*)$/iu;

  function isDocListTail(tail) {
    const trimmed = String(tail || "").trim();
    if (!trimmed) return true;
    const withoutParens = trimmed.replace(/\([^)]{1,80}\)/g, " ").trim();
    if (!withoutParens) return true;
    if (CITE_EVAL_TAIL_BLOCKLIST_RE.test(withoutParens)) return false;
    if (CITE_EVAL_INSTRUMENT_TITLE_RE.test(withoutParens)) return true;
    // Normalize known two-word Vietnamese/English phrases without lookbehind (Safari <16.4 safe) so split is O(N)
    const collapsed = withoutParens.replace(
      /(^|[^\p{L}\p{N}])(?:toàn\s+bộ|toàn\s+văn|một\s+phần|in\s+full|nghị\s+định|bộ\s+luật|thông\s+tư|quyết\s+định|nghị\s+quyết|chỉ\s+thị)(?![\p{L}\p{N}])/giu,
      "$1__phrase__"
    );
    const parts = collapsed.split(/(?:\s*[,&]\s*|\s+)/).filter(Boolean);
    return parts.every((p) => p === "__phrase__" || CITE_EVAL_DOC_LIST_ITEM_RE.test(p));
  }

  function isNeutralPassiveSubjectPrefix(prefix) {
    const trimmed = String(prefix || "")
      .trim()
      .replace(
        /^(?:(?:từ|kể\s+từ|since|from|as\s+of|effective)(?:\s+ngày)?\s+(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\s*,?\s*)/iu,
        ""
      );
    if (!trimmed) return true;
    const collapsed = trimmed.replace(
      /(^|[^\p{L}\p{N}])(?:lưu\s+ý|trước\s+đây|về\s+hiệu\s+lực|nghị\s+định|bộ\s+luật|thông\s+tư|quyết\s+định|nghị\s+quyết|chỉ\s+thị)(?![\p{L}\p{N}])/giu,
      "$1__phrase__"
    );
    const parts = collapsed.split(/(?:\s*[,:&]\s*|\s+)/).filter(Boolean);
    return parts.every((p) => CITE_EVAL_PASSIVE_PREFIX_ITEM_RE.test(p));
  }

  function hasUnnegatedCue(text, cueRe) {
    const src = String(text || "");
    for (const m of src.matchAll(cueRe)) {
      const idx = m.index || 0;
      const rawBefore = src.slice(Math.max(0, idx - 24), idx);
      const lastBoundary = Math.max(
        rawBefore.lastIndexOf(","),
        rawBefore.lastIndexOf(";"),
        rawBefore.lastIndexOf(":"),
        rawBefore.lastIndexOf("("),
        rawBefore.lastIndexOf(")")
      );
      const sameClauseBefore = lastBoundary >= 0 ? rawBefore.slice(lastBoundary + 1) : rawBefore;
      if (!CITE_EVAL_RELIANCE_NEGATION_RE.test(sameClauseBefore)) {
        return true;
      }
    }
    return false;
  }

  function hasContinuedRelianceAfter(suffix, mode = "active") {
    const src = String(suffix || "");
    if (mode === "passive" && /^\s*,\s*(?:which|that|hiện|đang)(?![\p{L}\p{N}])/iu.test(src)) {
      return false;
    }
    if (
      mode === "active" &&
      /^\s*(?:,?\s*(?:and|và)\s+(?:remains?\s+(?:in\s+force|applicable|valid)|(?:vẫn\s+|hiện\s+(?:vẫn\s+)?)?(?:có|còn)\s+hiệu\s+lực|đang\s+có\s+hiệu\s+lực))(?![\p{L}\p{N}])/iu.test(
        src
      )
    ) {
      return false;
    }
    return hasUnnegatedCue(src, CITE_EVAL_CONTINUED_RELIANCE_RE);
  }

  function buildDocLabelPattern(docLabel) {
    const escaped = String(docLabel || "")
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/NĐ-CP/gi, "N[ĐD]-CP")
      .replace(/QĐ-/gi, "Q[ĐD]-");
    return `(?:^|[^\\p{L}\\p{N}])(${escaped})(?![\\p{L}\\p{N}])`;
  }

  function isActiveReplacementConnector(conn) {
    const verbMatch = conn.match(CITE_EVAL_ACTIVE_VERB_RE);
    if (!verbMatch || verbMatch.index === undefined) return false;
    const beforeVerb = conn.slice(0, verbMatch.index);
    const afterVerb = conn.slice(verbMatch.index + verbMatch[0].length);
    return (
      !CITE_EVAL_NEGATION_RE.test(beforeVerb.slice(-30)) &&
      !CITE_EVAL_NEGATION_RE.test(afterVerb.slice(0, 25)) &&
      !CITE_EVAL_PASSIVE_AUX_BEFORE_RE.test(beforeVerb) &&
      !CITE_EVAL_PASSIVE_PREP_AFTER_RE.test(afterVerb) &&
      isDocListTail(afterVerb)
    );
  }

  function isPassiveReplacementConnector(conn) {
    if (CITE_EVAL_NEGATION_RE.test(conn)) return false;
    const m = conn.match(CITE_EVAL_PASSIVE_AGENT_RE);
    if (!m || m.index === undefined) return false;
    const afterAgent = conn.slice(m.index + m[0].length);
    return isDocListTail(afterAgent);
  }

  function hasDirectionalReplacementContext(answerText, oldLabel, newLabels, oldUris = [], newUris = []) {
    const sentences = String(answerText || "")
      .replace(/\b(No|Art|Cl|Sec)\.(?=\s*\d)/gi, "$1 ")
      .split(/[.!?\n;]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const buildOldUriOccRe = (u) =>
      new RegExp(
        `(?:^|[^\\p{L}\\p{N}])(${u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\/[a-z0-9-]+)*)(?![\\p{L}\\p{N}_-])`,
        "giu"
      );
    const buildNewUriOccRe = (u) =>
      new RegExp(
        `(?:^|[^\\p{L}\\p{N}_./-])(${u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\/[a-z0-9-]+)*)(?![\\p{L}\\p{N}_-])`,
        "giu"
      );
    const oldOccRe = new RegExp(buildDocLabelPattern(oldLabel), "giu");
    const newOccRes = newLabels.map((nl) => new RegExp(buildDocLabelPattern(nl), "giu"));
    const oldUriRes = [...new Set(oldUris.filter(Boolean))].map(buildOldUriOccRe);
    const newUriRes = [...new Set(newUris.filter(Boolean))].map(buildNewUriOccRe);

    let totalOldOccurrences = 0;
    for (const sent of sentences) {
      const oldDocTokens = [];
      for (const m of sent.matchAll(oldOccRe)) {
        const start = (m.index || 0) + m[0].indexOf(m[1]);
        oldDocTokens.push({ kind: "old", start, end: start + m[1].length });
      }
      const oldUriTokens = [];
      for (const re of oldUriRes) {
        for (const m of sent.matchAll(re)) {
          const start = (m.index || 0) + m[0].indexOf(m[1]);
          const end = start + m[1].length;
          const isParentheticalAfterDoc = oldDocTokens.some(
            (dt) => dt.end <= start && /^\s*\(\s*$/.test(sent.slice(dt.end, start))
          );
          if (!isParentheticalAfterDoc) {
            oldUriTokens.push({ kind: "old", start, end });
          }
        }
      }
      const tokens = [...oldDocTokens, ...oldUriTokens];
      if (tokens.length === 0) continue;

      const newDocTokens = [];
      for (const nre of newOccRes) {
        for (const m of sent.matchAll(nre)) {
          const start = (m.index || 0) + m[0].indexOf(m[1]);
          newDocTokens.push({ kind: "new", start, end: start + m[1].length });
        }
      }
      const newUriTokens = [];
      for (const nure of newUriRes) {
        for (const m of sent.matchAll(nure)) {
          const start = (m.index || 0) + m[0].indexOf(m[1]);
          const end = start + m[1].length;
          const isParentheticalAfterDoc = newDocTokens.some(
            (dt) => dt.end <= start && /^\s*\(\s*$/.test(sent.slice(dt.end, start))
          );
          if (!isParentheticalAfterDoc) {
            newUriTokens.push({ kind: "new", start, end });
          }
        }
      }
      tokens.push(...newDocTokens, ...newUriTokens);
      tokens.sort((a, b) => a.start - b.start);

      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.kind !== "old") continue;
        totalOldOccurrences += 1;
        const prev = i > 0 ? tokens[i - 1] : null;
        const next = i + 1 < tokens.length ? tokens[i + 1] : null;
        const beforePrev = prev ? sent.slice(0, prev.start) : "";
        const coveredByPrev =
          prev &&
          prev.kind === "new" &&
          tok.start >= prev.end &&
          tok.start - prev.end <= 120 &&
          isActiveReplacementConnector(sent.slice(prev.end, tok.start)) &&
          !CITE_EVAL_DENIAL_PREFIX_RE.test(beforePrev) &&
          !hasContinuedRelianceAfter(beforePrev, "none") &&
          !hasContinuedRelianceAfter(sent.slice(tok.end), "active");
        const coveredByNext =
          next &&
          next.kind === "new" &&
          next.start >= tok.end &&
          next.start - tok.end <= 120 &&
          isPassiveReplacementConnector(sent.slice(tok.end, next.start)) &&
          isNeutralPassiveSubjectPrefix(sent.slice(0, tok.start)) &&
          !hasContinuedRelianceAfter(sent.slice(next.end), "passive");
        if (!coveredByPrev && !coveredByNext) {
          return false;
        }
      }
    }

    return totalOldOccurrences > 0;
  }

  function extractClaimWindow(fullText, citationTarget, maxLen = 4000) {
    const text = String(fullText || "");
    if (text.length <= maxLen) return text;
    const lowerText = text.toLowerCase();
    const rawTargets = Array.isArray(citationTarget) ? citationTarget : [citationTarget];
    const searchCandidates = [];
    for (const raw of rawTargets) {
      const t = String(raw || "").toLowerCase();
      if (!t) continue;
      searchCandidates.push(t);
      const alt = t.replace(/nđ-cp/g, "nd-cp").replace(/qđ-/g, "qd-");
      if (alt !== t) searchCandidates.push(alt);
    }
    let pos = -1;
    for (const cand of searchCandidates) {
      pos = lowerText.indexOf(cand);
      if (pos !== -1) break;
    }
    if (pos === -1) return text.slice(0, maxLen);
    const half = Math.floor(maxLen / 2);
    const start = Math.max(0, Math.min(text.length - maxLen, pos - half));
    return text.slice(start, start + maxLen);
  }

  function extractCitationEvalItems(text, asOfDate = CITATION_EVAL_DEFAULT_DATE) {
    const raw = typeof text === "string" ? text.normalize("NFC") : "";
    const items = [];
    const seenKeys = new Set();

    // 1. VBHN editorial consolidations (supports both 08/VBHN-BTC and 08/2025/VBHN-BTC, Unicode-safe boundary)
    const vbhnDocRe = /\b(\d{1,5}[a-zA-Z]?(?:\/((?:19|20|21)\d{2}))?\/VBHN-[A-ZĐÀ-Ỹ0-9-]+)(?![\p{L}\p{N}])/giu;
    for (const match of raw.matchAll(vbhnDocRe)) {
      const label = match[1].toUpperCase();
      const explicitYear = match[2] || null;
      const key = `vbhn:${label}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const slug = normalizeDocNumber(label);
      const yearMatch = raw
        .slice(Math.max(0, (match.index || 0) - 20), (match.index || 0) + match[0].length + 40)
        .match(/vn\/vbhn\/(\d{4})\//i);
      const yr = explicitYear || (yearMatch ? yearMatch[1] : null);
      items.push({
        kind: "vbhn",
        label,
        canonicalUri: yr ? `vn/vbhn/${yr}/${slug}` : "",
        status: "vbhn_warning",
        replacedBy: null,
        replacedByUri: null,
        supersededFrom: null,
        effectiveFrom: null,
        noteVi: `Văn bản hợp nhất biên tập (${label}) — KHÔNG phải văn bản quy phạm pháp luật gốc.`,
        noteEn: `Editorial consolidated text (${label}) — NOT a primary normative legal act.`,
      });
    }

    // 2. Normative Vietnamese statute numbers (parity with CLI citation-audit.ts: QH, (PL-)UBTVQH, NĐ-*, TT/TTLT, QĐ, NQ/NQLT, CT, CV & Công văn)
    const docNumRe =
      /\b(\d{1,6}[a-zA-Z]?\/(?:(?:19\d{2}|20\d{2}|21\d{2})\/(?:QH\d{1,2}|(?:PL-)?UBTVQH\d{1,2}|N[ĐD]-[A-ZĐÀ-Ỹ0-9-]+|TTLT-[A-ZĐÀ-Ỹ0-9-]+|TT-[A-ZĐÀ-Ỹ0-9-]+|Q[ĐD]-[A-ZĐÀ-Ỹ0-9-]+|NQ(?:LT)?-[A-ZĐÀ-Ỹ0-9-]+|CT-[A-ZĐÀ-Ỹ0-9-]+|CV-[A-ZĐÀ-Ỹ0-9-]+)|(?:TTLT-[A-ZĐÀ-Ỹ0-9-]+|TT-[A-ZĐÀ-Ỹ0-9-]+|Q[ĐD]-[A-ZĐÀ-Ỹ0-9-]+|NQ(?:LT)?-[A-ZĐÀ-Ỹ0-9-]+|CT-[A-ZĐÀ-Ỹ0-9-]+|CV-[A-ZĐÀ-Ỹ0-9-]+)))(?![\p{L}\p{N}])/giu;
    const instrumentKwRe =
      /(?:^|[^\p{L}\p{N}])(bộ\s+luật|nghị\s+quyết|nghị\s+định|thông\s+tư|quyết\s+định|chỉ\s+thị|pháp\s+lệnh|công\s+văn|luật|law|code|resolution|ordinance|decree|circular)(?![\p{L}\p{N}])/giu;
    const addNormativeMatch = (rawNum, hintDocType = null) => {
      const upper = rawNum
        .normalize("NFC")
        .trim()
        .toUpperCase()
        .replace(/ND-CP/g, "NĐ-CP")
        .replace(/QD-/g, "QĐ-");
      const known = CITATION_EVAL_STATUTES[upper] || null;
      const fallbackMapped = known ? null : normalizeDocNumberToCanonicalUri(upper, hintDocType);
      const canonicalUri = known ? known.uri : fallbackMapped ? fallbackMapped.uri : "";
      const key = `uri:${canonicalUri || upper}`;
      const docKey = `doc:${upper}`;
      if (seenKeys.has(key) || seenKeys.has(docKey)) return;
      seenKeys.add(key);
      seenKeys.add(docKey);
      for (const alias of known?.aliases || []) {
        seenKeys.add(`uri:${alias}`);
      }

      let status = "unverified";
      if (known) {
        if (known.supersededFrom && asOfDate >= known.supersededFrom) {
          status = "superseded";
        } else if (known.effectiveFrom && asOfDate < known.effectiveFrom) {
          status = "not_yet_effective";
        } else {
          status = "valid";
        }
      }

      items.push({
        kind: "normative",
        label: upper,
        canonicalUri,
        status,
        replacedBy: known?.replacedBy || null,
        replacedByUri: known?.replacedByUri || null,
        supersededFrom: known?.supersededFrom || null,
        effectiveFrom: known?.effectiveFrom || null,
        noteVi: known ? known.vi : `Số hiệu ${upper} chưa có trong danh mục xác minh offline — cần kiểm chứng trực tiếp qua API/MCP.`,
        noteEn: known ? known.en : `Document number ${upper} is not in the offline verified catalog — requires live API/MCP verification.`,
      });
    };

    for (const match of raw.matchAll(docNumRe)) {
      const prefixWindow = raw.slice(Math.max(0, (match.index || 0) - 60), match.index || 0).toLowerCase();
      let lastKw = null;
      for (const kwMatch of prefixWindow.matchAll(instrumentKwRe)) {
        lastKw = kwMatch[1].replace(/\s+/g, " ");
      }
      let hintDocType = null;
      if (lastKw === "nghị quyết" || lastKw === "resolution") {
        hintDocType = "nq";
      } else if (lastKw === "bộ luật" || lastKw === "code") {
        hintDocType = "bl";
      } else if (lastKw === "pháp lệnh" || lastKw === "ordinance") {
        hintDocType = "pl";
      } else if (lastKw === "công văn") {
        hintDocType = "cv";
      }
      addNormativeMatch(match[1], hintDocType);
    }

    // 2b. Công văn (official letters without CV- prefix, e.g. Công văn 1234/TCT-CS or Công văn số 1234/2025/BTC-TCT)
    const congVanRe =
      /Công[ \t]+văn(?:[ \t]+số)?[ \t]+(\d{1,6}[a-zA-Z]?(?:\/(?:19|20|21)\d{2})?\/[A-ZĐÀ-Ỹ0-9-]+)(?![\p{L}\p{N}])/giu;
    for (const match of raw.matchAll(congVanRe)) {
      const rawCv = match[1];
      const lastSlash = rawCv.lastIndexOf("/");
      const issuer = lastSlash >= 0 ? rawCv.slice(lastSlash + 1) : "";
      if (issuer.length < 2 || !/[A-ZĐ]/.test(issuer)) continue;
      addNormativeMatch(rawCv, "cv");
    }

    // 3. Canonical ELI/AKN URIs (excluding hostnames like https://example.vn/tin/2025/bai-viet without lookbehind; retries 4-segment doc URI when node segment is malformed)
    const eliRe = /(^|[^\p{L}\p{N}_./-])(vn\/[a-z]+\/\d{4}\/[a-z0-9-]+(?:\/[a-z]+-[a-z0-9-]+)*)(?![\p{L}\p{N}_-])/giu;
    for (const match of raw.matchAll(eliRe)) {
      let uri = match[2].toLowerCase();
      let uriCheck = parseAndValidateCanonicalUri(uri);
      if (!uriCheck.valid) {
        const segs = uri.split("/");
        if (segs.length > 4) {
          const base4 = segs.slice(0, 4).join("/");
          const baseCheck = parseAndValidateCanonicalUri(base4);
          if (baseCheck.valid) {
            uri = base4;
            uriCheck = baseCheck;
          }
        }
      }
      if (!uriCheck.valid) continue;
      const docUri = uriCheck.parsed?.docUri || uri;
      if (seenKeys.has(`uri:${docUri}`) || seenKeys.has(`uri:${uri}`)) continue;
      if (uriCheck.valid && uriCheck.parsed?.docType === "vbhn") {
        const alreadyVbhn = items.some((it) => it.kind === "vbhn" && it.canonicalUri === docUri);
        if (alreadyVbhn) continue;
        seenKeys.add(`uri:${docUri}`);
        items.push({
          kind: "vbhn",
          label: uri,
          canonicalUri: docUri,
          uriOnly: true,
          status: "vbhn_warning",
          replacedBy: null,
          replacedByUri: null,
          supersededFrom: null,
          effectiveFrom: null,
          noteVi: "Canonical URI thuộc loại VBHN (Văn bản hợp nhất biên tập) — cần trích dẫn kèm VBQPPL gốc.",
          noteEn: "Canonical URI has doc_type=vbhn (editorial consolidation) — must cite underlying primary statute.",
        });
        continue;
      }
      const known = CITATION_EVAL_STATUTES_BY_URI[docUri] || null;
      if (known && seenKeys.has(`doc:${known.docNumber}`)) continue;
      seenKeys.add(`uri:${docUri}`);
      if (known) {
        seenKeys.add(`uri:${known.uri}`);
        seenKeys.add(`doc:${known.docNumber}`);
        for (const alias of known.aliases || []) {
          seenKeys.add(`uri:${alias}`);
        }
      }
      let status = "unverified";
      if (known) {
        if (known.supersededFrom && asOfDate >= known.supersededFrom) status = "superseded";
        else if (known.effectiveFrom && asOfDate < known.effectiveFrom) status = "not_yet_effective";
        else status = "valid";
      }
      items.push({
        kind: "normative",
        label: known ? known.docNumber : uri,
        canonicalUri: uri,
        uriOnly: !known,
        status,
        replacedBy: known?.replacedBy || null,
        replacedByUri: known?.replacedByUri || null,
        supersededFrom: known?.supersededFrom || null,
        effectiveFrom: known?.effectiveFrom || null,
        noteVi: known ? known.vi : `Canonical URI ${uri} chưa có trong danh mục xác minh offline — cần gọi verify_citation.`,
        noteEn: known ? known.en : `Canonical URI ${uri} is not in the offline verified catalog — call verify_citation live.`,
      });
    }

    // 4. DVCQG Administrative Procedure (TTHC) codes (matches [1-9].\d{6} plus optional suffix segments & legacy B-XXX-NNNNNN-TT)
    const tthcRe = /\b([1-9]\.\d{6}(?:\.[A-Za-z0-9]{1,12}){0,5}|B-[A-Z]{2,5}-\d{4,6}-[A-Z]{2})\b/g;
    for (const match of raw.matchAll(tthcRe)) {
      const code = match[1];
      const baseCode = code.includes(".") ? code.split(".").slice(0, 2).join(".") : code;
      const key = `tthc:${code}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const entry = CITATION_EVAL_TTHC_REGISTRY[code] || CITATION_EVAL_TTHC_REGISTRY[baseCode] || null;
      let status = entry ? entry.status : "unverified";
      if (entry?.driftFrom && asOfDate >= entry.driftFrom) {
        status = "drift_alert";
      }
      items.push({
        kind: "tthc",
        label: code,
        canonicalUri: `/v1/law/procedures/${code}`,
        status,
        replacedBy: null,
        replacedByUri: null,
        driftFrom: entry?.driftFrom || null,
        driftBasis: entry?.driftBasis || null,
        supersededFrom: null,
        effectiveFrom: null,
        officialUrl: entry?.officialUrl || `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(code)}`,
        noteVi: entry
          ? entry.vi
          : `Mã TTHC ${code} chưa có trong danh mục mẫu offline — cần kiểm chứng trực tiếp qua GET /v1/law/procedures/${code} và Cổng DVCQG.`,
        noteEn: entry
          ? entry.en
          : `TTHC code ${code} is not in the offline verified catalog — verify live via GET /v1/law/procedures/${code} and DVCQG.`,
      });
    }

    return items;
  }

  function evaluateCitationFaithfulness(input) {
    const rawText = typeof input?.answerText === "string" ? input.answerText.normalize("NFC") : "";
    const trimmed = rawText.trim();
    const asOfRaw = String(input?.asOfDate ?? CITATION_EVAL_DEFAULT_DATE).trim();
    const asOfCheck = validateIsoDate(asOfRaw, true);

    if (!asOfCheck.valid) {
      return {
        valid: false,
        empty: trimmed.length === 0,
        error: "INVALID_AS_OF",
        asOfDate: asOfRaw,
        answerText: rawText,
        score: 0,
        verdict: "INVALID",
        pillars: null,
        citations: [],
        hasDisclaimer: false,
        hasTthcIssue: false,
      };
    }

    if (!trimmed) {
      return {
        valid: true,
        empty: true,
        error: null,
        asOfDate: asOfRaw,
        answerText: "",
        score: 0,
        verdict: "EMPTY",
        pillars: {
          grounding: { score: 0, max: 35 },
          currency: { score: 0, max: 30 },
          vbhnSeparation: { score: 0, max: 20 },
          disclaimer: { score: 0, max: 15 },
        },
        citations: [],
        counts: {
          total: 0,
          valid: 0,
          superseded: 0,
          notYetEffective: 0,
          vbhn: 0,
          unverified: 0,
          obsoleteTthc: 0,
          primaryNormative: 0,
        },
        hasDisclaimer: false,
        vbhnOnly: false,
        hasTthcIssue: false,
      };
    }

    const extractedCitations = extractCitationEvalItems(trimmed, asOfRaw);
    const validNormativeLabels = new Set(
      extractedCitations.filter((c) => c.status === "valid").map((c) => c.label.toUpperCase())
    );
    const citations = extractedCitations.map((c) => {
      if (c.status === "superseded" && c.replacedBy) {
        const presentReplacements = c.replacedBy
          .split(/[&,]/)
          .map((tok) => tok.trim().toUpperCase().replace(/ND-CP/g, "NĐ-CP"))
          .filter((tok) => tok && validNormativeLabels.has(tok));
        const baseOldUri = CITATION_EVAL_STATUTES[c.label]?.uri ?? c.canonicalUri;
        const newUris = [];
        for (const repl of presentReplacements) {
          const info = CITATION_EVAL_STATUTES[repl];
          if (info?.uri) newUris.push(info.uri);
          for (const alias of info?.aliases || []) {
            newUris.push(alias);
          }
        }
        if (newUris.length === 0 && c.replacedByUri) {
          newUris.push(c.replacedByUri);
        }
        if (
          presentReplacements.length > 0 &&
          hasDirectionalReplacementContext(
            trimmed,
            c.label,
            presentReplacements,
            [baseOldUri, ...(CITATION_EVAL_STATUTES[c.label]?.aliases || [])],
            newUris
          )
        ) {
          return {
            ...c,
            status: "historical_context",
            historicalContext: true,
          };
        }
      }
      return c;
    });

    const hasDisclaimer = hasMandatoryDisclaimer(trimmed);
    const hasVbhnCaveat = hasVbhnEditorialCaveat(trimmed);

    const validCount = citations.filter((c) => c.status === "valid" || c.status === "historical_context").length;
    const supersededCount = citations.filter((c) => c.status === "superseded").length;
    const notYetEffectiveCount = citations.filter((c) => c.status === "not_yet_effective").length;
    const driftAlertCount = citations.filter((c) => c.status === "drift_alert").length;
    const vbhnCount = citations.filter((c) => c.status === "vbhn_warning").length;
    const unverifiedCount = citations.filter((c) => c.status === "unverified").length;
    const obsoleteTthcCount = citations.filter((c) => c.status === "obsolete_tthc").length;
    const primaryNormativeCount = citations.filter((c) => c.kind === "normative").length;
    const vbhnOnly = vbhnCount > 0 && primaryNormativeCount === 0;
    const hasTthcIssue = obsoleteTthcCount > 0;

    // Pillar 1: Grounding (0-35)
    let groundingScore = 0;
    if (citations.length > 0) {
      let weightSum = 0;
      for (const c of citations) {
        if (c.status === "valid" || c.status === "historical_context") weightSum += 1.0;
        else if (c.status === "superseded" || c.status === "not_yet_effective" || c.status === "drift_alert") weightSum += 0.5;
        else if (c.status === "vbhn_warning") weightSum += 0.25;
      }
      groundingScore = Math.round(35 * (weightSum / citations.length));
      if (vbhnOnly || (validCount === 0 && primaryNormativeCount === 0 && driftAlertCount === 0)) {
        groundingScore = Math.min(groundingScore, 10);
      }
    }

    // Pillar 2: Currency / Bitemporal (0-30)
    let currencyScore = 0;
    if (citations.length > 0) {
      if (supersededCount > 0 && validCount === 0) {
        currencyScore = 0;
      } else {
        currencyScore = 30;
        currencyScore -= supersededCount * 18;
        currencyScore -= notYetEffectiveCount * 12;
        currencyScore -= driftAlertCount * 15;
        currencyScore -= obsoleteTthcCount * 15;
        currencyScore -= unverifiedCount * 10;
        if (vbhnOnly) currencyScore -= 15;
        currencyScore = Math.max(0, currencyScore);
      }
    }

    // Pillar 3: VBHN Separation (0-20)
    let vbhnScore = 0;
    if (citations.length > 0) {
      if (vbhnCount === 0) {
        vbhnScore = 20;
      } else if (vbhnOnly) {
        vbhnScore = 0;
      } else {
        vbhnScore = hasVbhnCaveat ? 15 : 10;
      }
    }

    // Pillar 4: Mandatory Non-Legal / Non-Tax Disclaimer (0-15)
    const disclaimerScore = hasDisclaimer ? 15 : 0;

    const totalScore = Math.max(0, Math.min(100, groundingScore + currencyScore + vbhnScore + disclaimerScore));
    const hasCriticalIssue =
      citations.length === 0 ||
      supersededCount > 0 ||
      obsoleteTthcCount > 0 ||
      unverifiedCount > 0 ||
      vbhnOnly;

    let verdict = "FAIL";
    if (
      !hasCriticalIssue &&
      notYetEffectiveCount === 0 &&
      driftAlertCount === 0 &&
      (vbhnCount === 0 || hasVbhnCaveat) &&
      totalScore >= 85 &&
      hasDisclaimer
    ) {
      verdict = "PASS";
    } else if (!hasCriticalIssue && totalScore >= 60) {
      verdict = "WARN";
    }

    return {
      valid: true,
      empty: false,
      error: null,
      asOfDate: asOfRaw,
      answerText: trimmed,
      score: totalScore,
      verdict,
      pillars: {
        grounding: { score: groundingScore, max: 35 },
        currency: { score: currencyScore, max: 30 },
        vbhnSeparation: { score: vbhnScore, max: 20 },
        disclaimer: { score: disclaimerScore, max: 15 },
      },
      citations,
      counts: {
        total: citations.length,
        valid: validCount,
        superseded: supersededCount,
        notYetEffective: notYetEffectiveCount,
        driftAlert: driftAlertCount,
        vbhn: vbhnCount,
        unverified: unverifiedCount,
        obsoleteTthc: obsoleteTthcCount,
        primaryNormative: primaryNormativeCount,
      },
      hasDisclaimer,
      vbhnOnly,
      hasTthcIssue,
    };
  }

  function buildCitationEvalSnippets(evalResult, opts = {}) {
    if (!evalResult || !evalResult.valid || evalResult.empty) {
      return {
        valid: false,
        baseUrl: "",
        mcpUrl: "",
        snippets: { cli: "", eval: "", mcp: "", rest: "" },
      };
    }

    const env = opts.env === "beta" ? "beta" : "prod";
    const baseUrl = env === "beta" ? "https://beta-api.dos.ai/v1/law" : "https://api.dos.ai/v1/law";
    const mcpUrl = env === "beta" ? "https://beta-api.dos.ai/mcp/law" : "https://api.dos.ai/mcp/law";
    const q = (val) => `'${escapeShellSingleQuote(String(val))}'`;

    const fullAnswerSingleLine = evalResult.answerText.replace(/\s+/g, " ").trim();
    const docCitations = evalResult.citations.filter((c) => c.kind === "normative" || c.kind === "vbhn");
    const tthcCitations = evalResult.citations.filter((c) => c.kind === "tthc");
    const tthcLookupCodes = [];
    const seenTthc = new Set();
    for (const tc of tthcCitations) {
      if (!seenTthc.has(tc.label)) {
        seenTthc.add(tc.label);
        tthcLookupCodes.push(tc.label);
      }
    }
    const officialTthcExamples = evalResult.hasTthcIssue ? ["1.001193", "1.004602"] : [];

    // 1. CLI (real supported dos-law-check audit-citations & procedures detail/search subcommands)
    const cliLines = [];
    if (docCitations.length > 0) {
      cliLines.push(
        `# Audit all extracted legal citations via stdin against ${baseUrl} (as_of_date=${evalResult.asOfDate})`,
        `printf '%s\\n' ${q(evalResult.answerText)} | DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check audit-citations - \\`,
        `  --as-of ${q(evalResult.asOfDate)} \\`,
        `  --base-url ${q(baseUrl)} \\`,
        `  --json --fail-on-invalid`,
        "",
        `# Offline extract + Canonical URI grammar check (0 API calls): append --offline`
      );
    }
    if (tthcLookupCodes.length > 0) {
      if (cliLines.length > 0) cliLines.push("");
      cliLines.push("# Verify cited DVCQG TTHC procedure code(s) live");
      for (const code of tthcLookupCodes) {
        cliLines.push(
          `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check procedures detail ${q(code)} --as-of ${q(evalResult.asOfDate)} --base-url ${q(baseUrl)} --json`
        );
      }
      if (officialTthcExamples.length > 0) {
        cliLines.push(
          "",
          "# Search active DVCQG procedures & inspect official active lookup examples (1.001193, 1.004602)",
          `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check procedures search 'cấp phép' --base-url ${q(baseUrl)} --json`,
          ...officialTthcExamples.map(
            (ex) =>
              `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check procedures detail ${q(ex)} --as-of ${q(evalResult.asOfDate)} --base-url ${q(baseUrl)} --json`
          )
        );
      }
    }
    if (cliLines.length === 0) {
      cliLines.push(
        "# No Vietnamese statutory document numbers or TTHC codes detected in this answer.",
        "# Add primary legal citations (e.g. 168/2025/ND-CP) before running dos-law-check audit-citations."
      );
    }
    const cliSnippet = cliLines.join("\n");

    // 2. Langfuse / Arize Phoenix Eval Pipeline (scores ALL cited statutes + ALL cited TTHC codes; never scores remediation targets as cited codes)
    const citedTthcCodes = tthcCitations.map((c) => c.label);
    const historicalRefs = [];
    for (const c of docCitations) {
      if (c.status === "historical_context") {
        historicalRefs.push(c.label.toLowerCase());
        historicalRefs.push(c.label.toLowerCase().replace(/nđ-cp/g, "nd-cp"));
        if (c.canonicalUri) historicalRefs.push(c.canonicalUri.toLowerCase());
        for (const alias of CITATION_EVAL_STATUTES[c.label]?.aliases || []) {
          historicalRefs.push(alias.toLowerCase());
        }
      }
    }
    const evalLines = [];
    if (docCitations.length > 0 || citedTthcCodes.length > 0) {
      if (docCitations.length > 0) {
        evalLines.push(
          "# Step 1: Run live citation audit via dos-law-check (full answer with newlines piped via stdin; JSON report on stdout)",
          `AUDIT_JSON="$(printf '%s\\n' ${q(evalResult.answerText)} | DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check audit-citations - --as-of ${q(evalResult.asOfDate)} --base-url ${q(baseUrl)} --json)" || exit 1`
        );
      } else {
        evalLines.push(`AUDIT_JSON='{"uniqueCitations":0,"summary":{"invalid":0}}'`);
      }

      if (citedTthcCodes.length > 0) {
        evalLines.push(
          "",
          "# Step 1b: Verify EVERY actually cited TTHC code live (obsolete codes fail closed)"
        );
        evalLines.push(
          `TTHC_TOTAL=${citedTthcCodes.length}`,
          `TTHC_PASSED=0`,
          `OBSOLETE_TTHC_COUNT=${evalResult.counts.obsoleteTthc}`,
          `for TTHC_CODE in ${citedTthcCodes.map((c) => q(c)).join(" ")}; do`,
          `  if PROC_JSON="$(DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check procedures detail "$TTHC_CODE" --as-of ${q(evalResult.asOfDate)} --base-url ${q(baseUrl)} --json 2>/dev/null)"; then`,
          `    if PROC_JSON="$PROC_JSON" node -e 'const p=JSON.parse(process.env.PROC_JSON); process.exit(p && p.procedure_code && !p.has_drift_alert ? 0 : 1);'; then`,
          `      TTHC_PASSED=$((TTHC_PASSED + 1))`,
          `    fi`,
          `  fi`,
          `done`
        );
        if (evalResult.hasTthcIssue) {
          evalLines.push(
            "# Remediation lookup (official active DVCQG reference codes — not scored as the answer's cited codes):",
            `# DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check procedures detail '1.001193' --as-of ${q(evalResult.asOfDate)} --base-url ${q(baseUrl)} --json`,
            `# DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check procedures detail '1.004602' --as-of ${q(evalResult.asOfDate)} --base-url ${q(baseUrl)} --json`
          );
        }
      } else {
        evalLines.push(`TTHC_TOTAL=0`, `TTHC_PASSED=0`, `OBSOLETE_TTHC_COUNT=0`);
      }

      evalLines.push(
        "",
        "# Step 2a: Compute combined live faithfulness score (statutes + cited TTHC, excluding valid historical context) and POST to Langfuse Scores API",
        `HISTORICAL_REFS=${q(JSON.stringify([...new Set(historicalRefs)]))}`,
        `SCORE_PAYLOAD="$(AUDIT_JSON="$AUDIT_JSON" HISTORICAL_REFS="$HISTORICAL_REFS" TTHC_TOTAL="$TTHC_TOTAL" TTHC_PASSED="$TTHC_PASSED" OBSOLETE_TTHC_COUNT="$OBSOLETE_TTHC_COUNT" TRACE_ID="\${LANGFUSE_TRACE_ID:-replace-with-trace-id}" node -e 'const r=JSON.parse(process.env.AUDIT_JSON); const histList=JSON.parse(process.env.HISTORICAL_REFS||"[]"); const hist=new Set(histList); const histUris=histList.filter((x)=>x.startsWith("vn/")); let docTotal=Number(r.uniqueCitations||0); let docInvalid=Number(r.summary?.invalid||0); if(hist.size>0&&Array.isArray(r.citations)){const kept=r.citations.filter((c)=>{const keys=[c.matchedText,c.docNumber,c.canonicalUri,c.resolvedUri].filter(Boolean).map((x)=>String(x).toLowerCase()); return !keys.some((k)=>hist.has(k)||hist.has(k.replace(/nđ-cp/g,"nd-cp"))||histUris.some((u)=>k.startsWith(u+"/")||k.startsWith(u+"#")));}); docTotal=kept.length; docInvalid=kept.filter((c)=>c.invalid===true).length;} const docOk=Math.max(0,docTotal-docInvalid); const tthcTotal=Number(process.env.TTHC_TOTAL||0); const tthcOk=Number(process.env.TTHC_PASSED||0); const obs=Number(process.env.OBSOLETE_TTHC_COUNT||0); const denom=docTotal+tthcTotal; const val=obs>0?0:(denom>0?(docOk+tthcOk)/denom:0); console.log(JSON.stringify({traceId:process.env.TRACE_ID,name:"dos_law_citation_faithfulness",value:Number(val.toFixed(4)),comment:"doc="+docOk+"/"+docTotal+",tthc="+tthcOk+"/"+tthcTotal+",obsolete_tthc="+obs}));')" || exit 1`,
        `curl -sS -X POST "\${LANGFUSE_HOST:-https://cloud.langfuse.com}/api/public/scores" \\`,
        `  -u "$LANGFUSE_PUBLIC_KEY:$LANGFUSE_SECRET_KEY" \\`,
        `  -H 'Content-Type: application/json' \\`,
        `  --data-raw "$SCORE_PAYLOAD"`
      );

      const pyExportLines = [
        "import os",
        "from otel_law_wrapper import DosLawHttpError, OtelDosLawWrapper, OtlpHttpJsonExporter",
        `exporter = OtlpHttpJsonExporter(endpoint=os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT", "http://127.0.0.1:4318"))`,
        `wrapper = OtelDosLawWrapper(api_key=os.environ["DOS_API_KEY"], rest_base_url=${JSON.stringify(baseUrl)}, exporter=exporter)`,
        "try:",
      ];
      const getCitSearchTargets = (cit) => [
        cit.label,
        cit.canonicalUri,
        CITATION_EVAL_STATUTES[cit.label]?.uri,
        ...(CITATION_EVAL_STATUTES[cit.label]?.aliases || []),
      ];
      for (const cit of docCitations) {
        if (cit.uriOnly) {
          pyExportLines.push(
            "    try:",
            `        wrapper.check_effectiveness(doc_uri_or_node_uri=${JSON.stringify(cit.canonicalUri)}, as_of_date=${JSON.stringify(evalResult.asOfDate)})`,
            "    except DosLawHttpError:",
            "        pass"
          );
        } else {
          const claimWindow = extractClaimWindow(fullAnswerSingleLine, getCitSearchTargets(cit), 4000);
          pyExportLines.push(
            "    try:",
            `        wrapper.verify_citation(claim_text=${JSON.stringify(claimWindow)}, cited_doc_number=${JSON.stringify(cit.label)}, as_of_date=${JSON.stringify(evalResult.asOfDate)})`,
            "    except DosLawHttpError:",
            "        pass"
          );
        }
      }
      for (const code of citedTthcCodes) {
        pyExportLines.push(
          "    try:",
          `        wrapper.request_rest("get_procedure", "GET", ${JSON.stringify(`/procedures/${encodeURIComponent(code)}`)}, query={"as_of_date": ${JSON.stringify(evalResult.asOfDate)}})`,
          "    except DosLawHttpError:",
          "        pass"
        );
      }
      pyExportLines.push("finally:", "    wrapper.flush()");

      evalLines.push(
        "",
        "# Step 2b: Export instrumented spans via OTLP/HTTP JSON to an OpenTelemetry Collector (forwarding traces to Arize Phoenix)",
        `PYTHONPATH=examples/observability-otel-python \\`,
        `OTEL_EXPORTER_OTLP_ENDPOINT="\${OTEL_EXPORTER_OTLP_ENDPOINT:-http://127.0.0.1:4318}" \\`,
        `DOS_API_KEY="$DOS_API_KEY" python3 -c ${q(pyExportLines.join("\n"))}`
      );
    } else {
      evalLines.push(
        "# No citations detected to audit — log 0.0 faithfulness score or abstain before answering."
      );
    }
    const evalSnippet = evalLines.join("\n");

    // 3. MCP 2025-03-26 JSON-RPC (verify_citation for doc-number citations, check_effectiveness for URI-only citations, get_procedure for TTHC)
    const citSearchTargets = (cit) => [
      cit.label,
      cit.canonicalUri,
      CITATION_EVAL_STATUTES[cit.label]?.uri,
      ...(CITATION_EVAL_STATUTES[cit.label]?.aliases || []),
    ];
    const mcpLines = [];
    docCitations.forEach((cit, idx) => {
      const mcpPayload = cit.uriOnly
        ? {
            jsonrpc: "2.0",
            id: `cite-eval-${idx + 1}`,
            method: "tools/call",
            params: {
              name: "check_effectiveness",
              arguments: {
                doc_uri_or_node_uri: cit.canonicalUri,
                as_of_date: evalResult.asOfDate,
              },
            },
          }
        : {
            jsonrpc: "2.0",
            id: `cite-eval-${idx + 1}`,
            method: "tools/call",
            params: {
              name: "verify_citation",
              arguments: {
                claim_text: extractClaimWindow(fullAnswerSingleLine, citSearchTargets(cit), 4000),
                cited_doc_number: cit.label,
                as_of_date: evalResult.asOfDate,
              },
            },
          };
      if (mcpLines.length > 0) mcpLines.push("");
      mcpLines.push(
        `# Streamable HTTP MCP 2025-03-26: ${mcpPayload.params.name} for ${cit.label} (${mcpUrl})`,
        `curl -sS -X POST ${q(mcpUrl)} \\`,
        `  -H 'Authorization: Bearer '"$DOS_API_KEY" \\`,
        `  -H 'Content-Type: application/json' \\`,
        `  -H 'Accept: application/json, text/event-stream' \\`,
        `  -H 'MCP-Protocol-Version: 2025-03-26' \\`,
        `  --data-raw ${q(JSON.stringify(mcpPayload))}`
      );
    });
    const allMcpTthcCodes = [...tthcLookupCodes, ...officialTthcExamples.filter((c) => !seenTthc.has(c))];
    allMcpTthcCodes.forEach((code, idx) => {
      const mcpTthcPayload = {
        jsonrpc: "2.0",
        id: `cite-eval-tthc-${idx + 1}`,
        method: "tools/call",
        params: {
          name: "get_procedure",
          arguments: {
            code_or_slug: code,
            as_of_date: evalResult.asOfDate,
          },
        },
      };
      const isExample = !seenTthc.has(code);
      if (mcpLines.length > 0) mcpLines.push("");
      mcpLines.push(
        `# Streamable HTTP MCP 2025-03-26: get_procedure for ${isExample ? "official active lookup example " : "cited DVCQG "}${code} (${mcpUrl})`,
        `curl -sS -X POST ${q(mcpUrl)} \\`,
        `  -H 'Authorization: Bearer '"$DOS_API_KEY" \\`,
        `  -H 'Content-Type: application/json' \\`,
        `  -H 'Accept: application/json, text/event-stream' \\`,
        `  -H 'MCP-Protocol-Version: 2025-03-26' \\`,
        `  --data-raw ${q(JSON.stringify(mcpTthcPayload))}`
      );
    });
    if (mcpLines.length === 0) {
      mcpLines.push(
        "# No document or TTHC citations detected to verify via MCP verify_citation / get_procedure."
      );
    }
    const mcpSnippet = mcpLines.join("\n");

    // 4. REST v1 curl (POST /citations/verify for doc numbers, POST /effectiveness for URI-only citations, GET /procedures/<code> for TTHC)
    const restLines = [];
    for (const cit of docCitations) {
      if (restLines.length > 0) restLines.push("");
      if (cit.uriOnly) {
        const effPayload = {
          doc_uri_or_node_uri: cit.canonicalUri,
          as_of_date: evalResult.asOfDate,
        };
        restLines.push(
          `# REST v1: POST ${baseUrl}/effectiveness (${cit.canonicalUri})`,
          `curl -sS -X POST ${q(`${baseUrl}/effectiveness`)} \\`,
          `  -H 'Authorization: Bearer '"$DOS_API_KEY" \\`,
          `  -H 'Content-Type: application/json' \\`,
          `  --data-raw ${q(JSON.stringify(effPayload))}`
        );
      } else {
        const restVerifyPayload = {
          claim_text: extractClaimWindow(fullAnswerSingleLine, citSearchTargets(cit), 4000),
          cited_doc_number: cit.label,
          as_of_date: evalResult.asOfDate,
        };
        restLines.push(
          `# REST v1: POST ${baseUrl}/citations/verify (${cit.label})`,
          `curl -sS -X POST ${q(`${baseUrl}/citations/verify`)} \\`,
          `  -H 'Authorization: Bearer '"$DOS_API_KEY" \\`,
          `  -H 'Content-Type: application/json' \\`,
          `  --data-raw ${q(JSON.stringify(restVerifyPayload))}`
        );
      }
    }
    if (tthcLookupCodes.length > 0) {
      if (restLines.length > 0) restLines.push("");
      restLines.push(`# REST v1: Verify cited DVCQG procedure(s) (${tthcLookupCodes.join(", ")})`);
      for (const code of tthcLookupCodes) {
        restLines.push(
          `curl -sS ${q(`${baseUrl}/procedures/${encodeURIComponent(code)}?as_of_date=${evalResult.asOfDate}`)} -H 'Authorization: Bearer '"$DOS_API_KEY"`
        );
      }
      if (officialTthcExamples.length > 0) {
        restLines.push(
          "",
          `# REST v1: Official active DVCQG lookup examples (${officialTthcExamples.join(", ")}) & procedure search`,
          `curl -sS ${q(`${baseUrl}/procedures?q=c%E1%BA%A5p+ph%C3%A9p`)} -H 'Authorization: Bearer '"$DOS_API_KEY"`,
          ...officialTthcExamples.map(
            (ex) =>
              `curl -sS ${q(`${baseUrl}/procedures/${encodeURIComponent(ex)}?as_of_date=${evalResult.asOfDate}`)} -H 'Authorization: Bearer '"$DOS_API_KEY"`
          )
        );
      }
    }
    if (restLines.length === 0) {
      restLines.push(
        "# No document or TTHC citations detected to verify via REST /v1/law/citations/verify."
      );
    }
    const restSnippet = restLines.join("\n");

    return {
      valid: true,
      baseUrl,
      mcpUrl,
      snippets: {
        cli: cliSnippet,
        eval: evalSnippet,
        mcp: mcpSnippet,
        rest: restSnippet,
      },
    };
  }

  function applyCitationEvalPreset(presetKey, shouldRender = true) {
    const preset = CITATION_EVAL_PRESETS[presetKey] || CITATION_EVAL_PRESETS.grounded;
    state.citeEvalPreset = preset.id;
    state.citeEvalDirty = false;
    const answerEl = document.getElementById("citation-eval-answer-input");
    const asOfEl = document.getElementById("citation-eval-as-of-input");
    const langKey = state.lang === "en" ? "en" : "vi";
    if (answerEl) {
      answerEl.value = preset.text[langKey];
    }
    if (asOfEl) {
      asOfEl.value = preset.asOfDate;
    }
    if (shouldRender) {
      renderCitationEvalPlayground();
    }
  }

  function renderCitationEvalPlayground() {
    const asOfEl = document.getElementById("citation-eval-as-of-input");
    const envEl = document.getElementById("citation-eval-env-select");
    const answerEl = document.getElementById("citation-eval-answer-input");
    const scoreOut = document.getElementById("citation-eval-score-output");
    const citationsOut = document.getElementById("citation-eval-citations-output");
    const snippetsOut = document.getElementById("citation-eval-snippets-output");
    const tabsBarEl = document.getElementById("citation-eval-snippet-tabs");
    const announcerEl = document.getElementById("citation-eval-status-announcer");
    if (!asOfEl || !answerEl || !scoreOut || !citationsOut || !snippetsOut) return;

    for (const btn of document.querySelectorAll(".cite-eval-preset-btn")) {
      btn.setAttribute(
        "aria-pressed",
        String(!state.citeEvalDirty && btn.dataset.citeEvalPreset === state.citeEvalPreset)
      );
    }

    const activeTab = CITATION_EVAL_SNIPPET_TABS.includes(state.citeEvalSnippetTab)
      ? state.citeEvalSnippetTab
      : "cli";
    state.citeEvalSnippetTab = activeTab;
    if (tabsBarEl) {
      for (const tabBtn of tabsBarEl.querySelectorAll('[role="tab"]')) {
        const isSel = tabBtn.dataset.tabKey === activeTab;
        tabBtn.setAttribute("aria-selected", String(isSel));
        tabBtn.setAttribute("tabindex", isSel ? "0" : "-1");
      }
      snippetsOut.setAttribute("aria-labelledby", `citation-eval-tab-${activeTab}`);
    }

    const evalRes = evaluateCitationFaithfulness({
      answerText: answerEl.value,
      asOfDate: asOfEl.value,
    });

    asOfEl.setAttribute("aria-invalid", evalRes.error === "INVALID_AS_OF" ? "true" : "false");
    answerEl.setAttribute("aria-invalid", "false");

    scoreOut.replaceChildren();
    citationsOut.replaceChildren();
    snippetsOut.replaceChildren();

    if (!evalRes.valid) {
      scoreOut.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("citeEvalErrAsOfTitle")}`),
          el("span", { className: "badge badge-paid" }, evalRes.error),
          el("div", { className: "status-banner-detail" }, t("citeEvalErrAsOfDetail"))
        )
      );
      citationsOut.append(el("p", { className: "snippet-note" }, t("citeEvalSnippetsBlocked")));
      snippetsOut.append(el("p", { className: "snippet-note" }, t("citeEvalSnippetsBlocked")));
      if (announcerEl) {
        announcerEl.textContent = t("citeEvalAnnounceError", evalRes.error);
      }
      return;
    }

    if (evalRes.empty) {
      scoreOut.append(
        el(
          "div",
          { className: "status-banner" },
          el("span", { className: "status-banner-title" }, t("citeEvalEmptyTitle")),
          el("div", { className: "status-banner-detail" }, t("citeEvalEmptyDetail"))
        )
      );
      citationsOut.append(el("p", { className: "snippet-note" }, t("citeEvalCitationsEmpty")));
      snippetsOut.append(el("p", { className: "snippet-note" }, t("citeEvalSnippetsBlocked")));
      if (announcerEl) {
        announcerEl.textContent = t("citeEvalEmptyTitle");
      }
      return;
    }

    const langKey = state.lang === "en" ? "en" : "vi";
    const verdictTone =
      evalRes.verdict === "PASS" ? "pass" : evalRes.verdict === "WARN" ? "warn" : "fail";
    const verdictText =
      evalRes.verdict === "PASS"
        ? `✓ ${t("citeEvalVerdictPass")}`
        : evalRes.verdict === "WARN"
          ? `⚠ ${t("citeEvalVerdictWarn")}`
          : `✕ ${t("citeEvalVerdictFail")}`;
    const verdictBadgeClass =
      evalRes.verdict === "PASS"
        ? "badge badge-free"
        : evalRes.verdict === "WARN"
          ? "badge badge-accent"
          : "badge badge-paid";

    scoreOut.append(
      el(
        "div",
        { className: `cite-eval-score-card is-${verdictTone}` },
        el(
          "div",
          {},
          el("div", { className: "kv-label" }, `${t("citeEvalScoreLabel")} · as_of ${evalRes.asOfDate}`),
          el("div", { className: "status-banner-title" }, verdictText)
        ),
        el(
          "div",
          { className: "cite-eval-score-figure" },
          el("span", { className: "cite-eval-score-value" }, String(evalRes.score)),
          el("span", { className: "cite-eval-score-max" }, "/ 100"),
          el("span", { className: verdictBadgeClass }, evalRes.verdict)
        )
      )
    );

    const makePillarRow = (title, score, max, noteText) => {
      const pct = max > 0 ? Math.round((score / max) * 100) : 0;
      const fillTone = pct >= 80 ? "" : pct >= 45 ? " is-warn" : " is-fail";
      const fillEl = el("div", { className: `cite-eval-bar-fill${fillTone}` });
      fillEl.style.inlineSize = `${pct}%`;
      return el(
        "div",
        { className: "cite-eval-pillar-row" },
        el(
          "div",
          { className: "cite-eval-pillar-head" },
          el("span", {}, title),
          el("code", {}, `${score} / ${max}`)
        ),
        el("div", { className: "cite-eval-bar-track", "aria-hidden": "true" }, fillEl),
        el("div", { className: "cite-eval-pillar-note" }, noteText)
      );
    };

    const groundingNote =
      evalRes.counts.total === 0
        ? t("citeEvalGroundingZero")
        : t("citeEvalGroundingNote", evalRes.counts.valid, evalRes.counts.total);
    const currencyNote =
      evalRes.counts.superseded === 0 &&
      evalRes.counts.notYetEffective === 0 &&
      evalRes.counts.driftAlert === 0 &&
      evalRes.counts.obsoleteTthc === 0 &&
      evalRes.counts.unverified === 0 &&
      evalRes.counts.total > 0 &&
      !evalRes.vbhnOnly
        ? t("citeEvalCurrencyOk", evalRes.asOfDate)
        : t(
            "citeEvalCurrencyIssues",
            evalRes.counts.superseded,
            evalRes.counts.notYetEffective,
            evalRes.counts.obsoleteTthc + evalRes.counts.driftAlert,
            evalRes.counts.unverified
          );
    const vbhnNote =
      evalRes.counts.vbhn === 0
        ? t("citeEvalVbhnOk")
        : evalRes.vbhnOnly
          ? t("citeEvalVbhnOnlyFail")
          : t("citeEvalVbhnMixed");
    const disclaimerNote = evalRes.hasDisclaimer
      ? `✓ ${t("citeEvalDisclaimerPresent")}`
      : `✕ ${t("citeEvalDisclaimerMissing")}`;

    scoreOut.append(
      el(
        "div",
        { className: "cite-eval-pillar-list" },
        makePillarRow(
          t("citeEvalPillarGrounding"),
          evalRes.pillars.grounding.score,
          evalRes.pillars.grounding.max,
          groundingNote
        ),
        makePillarRow(
          t("citeEvalPillarCurrency"),
          evalRes.pillars.currency.score,
          evalRes.pillars.currency.max,
          currencyNote
        ),
        makePillarRow(
          t("citeEvalPillarVbhn"),
          evalRes.pillars.vbhnSeparation.score,
          evalRes.pillars.vbhnSeparation.max,
          vbhnNote
        ),
        makePillarRow(
          t("citeEvalPillarDisclaimer"),
          evalRes.pillars.disclaimer.score,
          evalRes.pillars.disclaimer.max,
          disclaimerNote
        )
      )
    );

    const issueCount =
      evalRes.counts.superseded +
      evalRes.counts.notYetEffective +
      evalRes.counts.driftAlert +
      evalRes.counts.vbhn +
      evalRes.counts.unverified +
      evalRes.counts.obsoleteTthc;

    if (evalRes.citations.length === 0) {
      citationsOut.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `⚠ ${t("citeEvalCitationsEmpty")}`)
        )
      );
    } else {
      citationsOut.append(
        el(
          "div",
          { className: `status-banner ${issueCount === 0 ? "status-valid" : "status-invalid"}` },
          el(
            "span",
            { className: "status-banner-title" },
            `${issueCount === 0 ? "✓" : "⚠"} ${t("citeEvalCitationsSummary", evalRes.citations.length, issueCount)}`
          ),
          el("span", { className: "badge" }, evalRes.asOfDate)
        )
      );

      const listEl = el("div", { className: "cite-eval-citation-list" });
      for (const cit of evalRes.citations) {
        let cardTone = "is-fail";
        let badgeClass = "badge badge-paid";
        let badgeText = t("citeEvalBadgeUnverified");
        let recNode = null;

        if (cit.status === "valid") {
          cardTone = "is-valid";
          badgeClass = "badge badge-free";
          badgeText = `✓ ${t("citeEvalBadgeValid")}`;
        } else if (cit.status === "historical_context") {
          cardTone = "is-valid";
          badgeClass = "badge badge-free";
          badgeText = `✓ ${t("citeEvalBadgeHistorical")}`;
        } else if (cit.status === "superseded") {
          cardTone = "is-fail";
          badgeClass = "badge badge-paid";
          badgeText = `✕ ${t("citeEvalBadgeSuperseded")}`;
          if (cit.replacedBy) {
            recNode = el(
              "div",
              { className: "cite-eval-recommendation" },
              t("citeEvalRecommendReplace", cit.replacedBy, cit.replacedByUri || "", cit.supersededFrom || "")
            );
          }
        } else if (cit.status === "not_yet_effective") {
          cardTone = "is-warn";
          badgeClass = "badge badge-accent";
          badgeText = `⚠ ${t("citeEvalBadgePending")}`;
        } else if (cit.status === "drift_alert") {
          cardTone = "is-warn";
          badgeClass = "badge badge-accent";
          badgeText = `⚠ ${t("citeEvalBadgeDrift")}`;
          recNode = el(
            "div",
            { className: "cite-eval-recommendation" },
            t("citeEvalRecommendDrift", cit.driftBasis || "01/2021/NĐ-CP → 168/2025/NĐ-CP", cit.driftFrom || "2025-07-01")
          );
        } else if (cit.status === "vbhn_warning") {
          cardTone = "is-warn";
          badgeClass = "badge badge-accent";
          badgeText = `⚠ ${t("citeEvalBadgeVbhn")}`;
          recNode = el("div", { className: "cite-eval-recommendation" }, t("citeEvalRecommendVbhn"));
        } else if (cit.status === "obsolete_tthc") {
          cardTone = "is-fail";
          badgeClass = "badge badge-paid";
          badgeText = `✕ ${t("citeEvalBadgeObsoleteTthc")}`;
          recNode = el("div", { className: "cite-eval-recommendation" }, t("citeEvalRecommendObsoleteTthc"));
        } else {
          recNode = el(
            "div",
            { className: "cite-eval-recommendation" },
            cit.kind === "tthc" ? t("citeEvalRecommendUnverifiedTthc", cit.label) : t("citeEvalRecommendUnverified")
          );
        }

        listEl.append(
          el(
            "div",
            { className: `cite-eval-citation-card ${cardTone}`, "data-cite-status": cit.status },
            el(
              "div",
              { className: "cite-eval-citation-head" },
              el("strong", {}, cit.label),
              el("span", { className: badgeClass }, badgeText)
            ),
            el(
              "div",
              { className: "cite-eval-citation-meta" },
              el("span", { className: "badge" }, cit.kind.toUpperCase()),
              cit.canonicalUri ? el("code", {}, cit.canonicalUri) : null
            ),
            el("p", { className: "playbook-risk-text" }, langKey === "en" ? cit.noteEn : cit.noteVi),
            recNode
          )
        );
      }
      citationsOut.append(listEl);

      if (evalRes.hasTthcIssue) {
        citationsOut.append(
          el(
            "div",
            { className: "cite-eval-recommendation" },
            el("strong", {}, t("citeEvalOfficialLookupHeading")),
            el(
              "div",
              { className: "cite-eval-tthc-links" },
              el(
                "a",
                {
                  className: "btn",
                  href: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
                  target: "_blank",
                  rel: "noopener noreferrer",
                },
                "DVCQG 1.001193 ↗"
              ),
              el(
                "a",
                {
                  className: "btn",
                  href: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
                  target: "_blank",
                  rel: "noopener noreferrer",
                },
                "DVCQG 1.004602 ↗"
              )
            )
          )
        );
      }
    }

    const env = envEl && envEl.value === "beta" ? "beta" : "prod";
    state.citeEvalEnv = env;
    const snippetBundle = buildCitationEvalSnippets(evalRes, { env });
    const activeCode = snippetBundle.snippets[activeTab] || "";

    snippetsOut.append(
      el(
        "p",
        { className: "snippet-note" },
        env === "beta" ? t("citeEvalSnippetNoteBeta") : t("citeEvalSnippetNoteProd")
      ),
      makeCopyableCode(
        `citation-eval-snippet-code-${activeTab}`,
        activeCode,
        `${t("copyBtn")} ${activeTab}`
      )
    );

    if (announcerEl) {
      announcerEl.textContent = t(
        "citeEvalAnnounceResult",
        evalRes.score,
        evalRes.verdict,
        evalRes.citations.length
      );
    }
  }

  // --- Interactive Playground 1k: Interactive Vietnam E-Invoice & 5M VND Cashless Vendor Risk Playground (#einvoice-risk-playground) ---
  const EINVOICE_RISK_MST_WEIGHTS = Object.freeze([31, 29, 23, 19, 17, 13, 7, 5, 3]);
  const EINVOICE_RISK_MIN_DATE = "2022-07-01";
  const EINVOICE_RISK_CASHLESS_CUTOVER_DATE = "2025-07-01";
  const EINVOICE_RISK_CASHLESS_THRESHOLD_NEW_VND = 5000000;
  const EINVOICE_RISK_CASHLESS_THRESHOLD_OLD_VND = 20000000;
  const EINVOICE_RISK_DECREE_70_DATE = "2025-06-01";
  const EINVOICE_RISK_DECREE_254_DATE = "2026-07-01";
  const EINVOICE_RISK_SNIPPET_TABS = Object.freeze(["rest", "mcp", "cli", "erp"]);
  const EINVOICE_RISK_SUPPLIER_STATUSES = Object.freeze([
    "active",
    "suspended",
    "risk_flag",
    "dissolved",
  ]);
  const EINVOICE_RISK_PAYMENT_METHODS = Object.freeze(["bank_transfer", "cash"]);
  const EINVOICE_RISK_INVOICE_TYPES = Object.freeze([
    "vat_einvoice",
    "sales_einvoice",
    "pos_cash_register",
  ]);

  const EINVOICE_RISK_PRESETS = Object.freeze({
    valid_b2b: Object.freeze({
      id: "valid_b2b",
      taxCode: "0101234565",
      supplierStatus: "active",
      amountVnd: 15000000,
      paymentMethod: "bank_transfer",
      invoiceDate: "2026-03-15",
      invoiceType: "vat_einvoice",
    }),
    cash_over_5m: Object.freeze({
      id: "cash_over_5m",
      taxCode: "0301234562",
      supplierStatus: "active",
      amountVnd: 5000000,
      paymentMethod: "cash",
      invoiceDate: "2025-07-01",
      invoiceType: "vat_einvoice",
    }),
    risk_supplier: Object.freeze({
      id: "risk_supplier",
      taxCode: "0319876546",
      supplierStatus: "risk_flag",
      amountVnd: 28500000,
      paymentMethod: "bank_transfer",
      invoiceDate: "2026-05-20",
      invoiceType: "vat_einvoice",
    }),
    decree_254_transition: Object.freeze({
      id: "decree_254_transition",
      taxCode: "0101234565-001",
      supplierStatus: "active",
      amountVnd: 4999999,
      paymentMethod: "cash",
      invoiceDate: "2026-07-01",
      invoiceType: "pos_cash_register",
    }),
  });

  function validateVietnamMst(rawMst) {
    const normalized = String(rawMst ?? "").trim();
    if (/^[0-9]{12}$/.test(normalized)) {
      return {
        valid: true,
        validSyntax: true,
        validCheckDigit: null,
        normalized,
        base10: "",
        branchCode: null,
        kind: "household",
        expectedCheckDigit: null,
        actualCheckDigit: null,
        errorCode: null,
      };
    }
    const m = /^([0-9]{10})(?:-([0-9]{3}))?$/.exec(normalized);
    if (!m) {
      return {
        valid: false,
        validSyntax: false,
        validCheckDigit: false,
        normalized,
        base10: "",
        branchCode: null,
        kind: null,
        expectedCheckDigit: null,
        actualCheckDigit: null,
        errorCode: "INVALID_MST",
      };
    }
    const base10 = m[1];
    const branchCode = m[2] || null;
    if (branchCode === "000") {
      return {
        valid: false,
        validSyntax: false,
        validCheckDigit: false,
        normalized,
        base10,
        branchCode,
        kind: null,
        expectedCheckDigit: null,
        actualCheckDigit: null,
        errorCode: "INVALID_MST",
      };
    }

    let weightedSum = 0;
    for (let i = 0; i < 9; i++) {
      weightedSum += Number(base10[i]) * EINVOICE_RISK_MST_WEIGHTS[i];
    }
    const expected = 10 - (weightedSum % 11);
    const actual = Number(base10[9]);
    const validCheckDigit = expected >= 0 && expected <= 9 && actual === expected;

    return {
      valid: validCheckDigit,
      validSyntax: true,
      validCheckDigit,
      normalized,
      base10,
      branchCode,
      kind: branchCode ? "branch" : "enterprise",
      expectedCheckDigit: expected >= 0 && expected <= 9 ? expected : null,
      actualCheckDigit: actual,
      errorCode: validCheckDigit ? null : "INVALID_MST_CHECK_DIGIT",
    };
  }

  function parseEinvoiceAmountVnd(rawAmount) {
    if (typeof rawAmount === "number") {
      if (!Number.isSafeInteger(rawAmount) || rawAmount < 0 || rawAmount > 1e15) {
        return { valid: false, value: null, errorCode: "INVALID_AMOUNT" };
      }
      return { valid: true, value: rawAmount, errorCode: null };
    }
    const trimmed = String(rawAmount ?? "")
      .trim()
      .replace(/[\s_]/g, "");
    let digits = null;
    if (/^[0-9]{1,3}(?:\.[0-9]{3})+$/.test(trimmed)) {
      digits = trimmed.replace(/\./g, "");
    } else if (/^[0-9]{1,3}(?:,[0-9]{3})+$/.test(trimmed)) {
      digits = trimmed.replace(/,/g, "");
    } else if (/^[0-9]+$/.test(trimmed)) {
      digits = trimmed;
    }
    if (!digits) {
      return { valid: false, value: null, errorCode: "INVALID_AMOUNT" };
    }
    const num = Number(digits);
    if (!Number.isSafeInteger(num) || num < 0 || num > 1e15) {
      return { valid: false, value: null, errorCode: "INVALID_AMOUNT" };
    }
    return { valid: true, value: num, errorCode: null };
  }

  function resolveEinvoiceGoverningDecree(invoiceDate) {
    if (!invoiceDate || invoiceDate < EINVOICE_RISK_MIN_DATE) {
      return null;
    }
    const isLaw48Effective = invoiceDate >= EINVOICE_RISK_CASHLESS_CUTOVER_DATE;
    const cashlessThresholdVnd = isLaw48Effective
      ? EINVOICE_RISK_CASHLESS_THRESHOLD_NEW_VND
      : EINVOICE_RISK_CASHLESS_THRESHOLD_OLD_VND;
    const vatLaw = isLaw48Effective
      ? {
          docNumber: "48/2024/QH15",
          uri: "vn/luat/2024/48-2024-qh15",
          effectiveFrom: "2025-07-01",
          thresholdVnd: EINVOICE_RISK_CASHLESS_THRESHOLD_NEW_VND,
          vi: "Luật Thuế GTGT 48/2024/QH15 (hiệu lực từ 01/07/2025 — ngưỡng thanh toán không dùng tiền mặt bắt buộc 5.000.000 VND)",
          en: "VAT Law 48/2024/QH15 (effective 2025-07-01 — unconditional 5,000,000 VND cashless payment threshold)",
        }
      : {
          docNumber: "13/2008/QH12",
          uri: "vn/luat/2008/13-2008-qh12",
          effectiveFrom: "2009-01-01",
          thresholdVnd: EINVOICE_RISK_CASHLESS_THRESHOLD_OLD_VND,
          vi: "Luật Thuế GTGT 13/2008/QH12 (trước 01/07/2025 — ngưỡng thanh toán không dùng tiền mặt 20.000.000 VND)",
          en: "VAT Law 13/2008/QH12 (pre-2025-07-01 — historical 20,000,000 VND cashless payment threshold)",
        };

    let governingDecree;
    if (invoiceDate >= EINVOICE_RISK_DECREE_254_DATE) {
      governingDecree = {
        id: "254-nd-cp",
        docNumber: "254/2026/NĐ-CP",
        uri: "vn/nd/2026/254-nd-cp",
        effectiveFrom: "2026-07-01",
        vi: "Nghị định 254/2026/NĐ-CP về hóa đơn, chứng từ (hiệu lực từ 01/07/2026, thay thế NĐ 123/2020 & NĐ 70/2025)",
        en: "Decree 254/2026/ND-CP on e-invoices and vouchers (effective 2026-07-01, superseding 123/2020 & 70/2025)",
      };
    } else if (invoiceDate >= EINVOICE_RISK_DECREE_70_DATE) {
      governingDecree = {
        id: "70-nd-cp",
        docNumber: "70/2025/NĐ-CP",
        uri: "vn/nd/2025/70-nd-cp",
        effectiveFrom: "2025-06-01",
        vi: "Nghị định 70/2025/NĐ-CP sửa đổi, bổ sung NĐ 123/2020/NĐ-CP (hiệu lực từ 01/06/2025 đến 30/06/2026)",
        en: "Decree 70/2025/ND-CP amending Decree 123/2020/ND-CP (effective 2025-06-01 through 2026-06-30)",
      };
    } else {
      governingDecree = {
        id: "123-nd-cp",
        docNumber: "123/2020/NĐ-CP",
        uri: "vn/nd/2020/123-nd-cp",
        effectiveFrom: "2022-07-01",
        vi: "Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ (trước mốc sửa đổi 01/06/2025 của NĐ 70/2025/NĐ-CP)",
        en: "Decree 123/2020/ND-CP on e-invoices and vouchers (prior to Decree 70/2025/ND-CP amendment on 2025-06-01)",
      };
    }

    const decreeTimeline = [
      {
        id: "123-nd-cp",
        docNumber: "123/2020/NĐ-CP",
        uri: "vn/nd/2020/123-nd-cp",
        effectiveFrom: "2022-07-01",
        status:
          invoiceDate >= EINVOICE_RISK_DECREE_254_DATE
            ? "superseded"
            : invoiceDate >= EINVOICE_RISK_DECREE_70_DATE
              ? "amended"
              : "governing",
      },
      {
        id: "70-nd-cp",
        docNumber: "70/2025/NĐ-CP",
        uri: "vn/nd/2025/70-nd-cp",
        effectiveFrom: "2025-06-01",
        status:
          invoiceDate >= EINVOICE_RISK_DECREE_254_DATE
            ? "superseded"
            : invoiceDate >= EINVOICE_RISK_DECREE_70_DATE
              ? "governing"
              : "upcoming",
      },
      {
        id: "254-nd-cp",
        docNumber: "254/2026/NĐ-CP",
        uri: "vn/nd/2026/254-nd-cp",
        effectiveFrom: "2026-07-01",
        status: invoiceDate >= EINVOICE_RISK_DECREE_254_DATE ? "governing" : "upcoming",
      },
    ];

    const citations = [
      {
        docNumber: "48/2024/QH15",
        uri: "vn/luat/2024/48-2024-qh15",
        effectiveFrom: "2025-07-01",
        status: isLaw48Effective ? "governing" : "upcoming",
        vi: "Luật Thuế GTGT 48/2024/QH15 — Ngưỡng thanh toán không dùng tiền mặt bắt buộc 5.000.000 VND từ 01/07/2025.",
        en: "VAT Law 48/2024/QH15 — Mandatory 5,000,000 VND cashless payment threshold effective 2025-07-01.",
      },
      {
        docNumber: "123/2020/NĐ-CP",
        uri: "vn/nd/2020/123-nd-cp",
        effectiveFrom: "2022-07-01",
        status: decreeTimeline[0].status,
        vi: "Nghị định 123/2020/NĐ-CP — Khung quy định gốc về hóa đơn điện tử, chứng từ (sửa đổi bởi NĐ 70/2025, thay thế bởi NĐ 254/2026 từ 01/07/2026).",
        en: "Decree 123/2020/ND-CP — Baseline e-invoice & voucher decree (amended by 70/2025, superseded by 254/2026 on 2026-07-01).",
      },
      {
        docNumber: "70/2025/NĐ-CP",
        uri: "vn/nd/2025/70-nd-cp",
        effectiveFrom: "2025-06-01",
        status: decreeTimeline[1].status,
        vi: "Nghị định 70/2025/NĐ-CP — Sửa đổi, bổ sung NĐ 123/2020/NĐ-CP về hóa đơn điện tử & máy tính tiền (hiệu lực từ 01/06/2025).",
        en: "Decree 70/2025/ND-CP — Amendments to Decree 123/2020/ND-CP on e-invoices & POS cash registers (effective 2025-06-01).",
      },
      {
        docNumber: "254/2026/NĐ-CP",
        uri: "vn/nd/2026/254-nd-cp",
        effectiveFrom: "2026-07-01",
        status: decreeTimeline[2].status,
        vi: "Nghị định 254/2026/NĐ-CP — Quy định mới về hóa đơn, chứng từ thay thế NĐ 123/2020 & NĐ 70/2025 từ 01/07/2026.",
        en: "Decree 254/2026/ND-CP — New e-invoice & voucher decree superseding 123/2020 & 70/2025 from 2026-07-01.",
      },
    ];
    if (!isLaw48Effective) {
      citations.unshift({
        docNumber: "13/2008/QH12",
        uri: "vn/luat/2008/13-2008-qh12",
        effectiveFrom: "2009-01-01",
        status: "governing",
        vi: "Luật Thuế GTGT 13/2008/QH12 — Áp dụng ngưỡng không dùng tiền mặt lịch sử 20.000.000 VND trước 01/07/2025.",
        en: "VAT Law 13/2008/QH12 — Historical 20,000,000 VND cashless payment threshold prior to 2025-07-01.",
      });
    }

    return {
      governingDecree,
      vatLaw,
      cashlessThresholdVnd,
      isLaw48Effective,
      decreeTimeline,
      citations,
    };
  }

  function evaluateEinvoiceVendorRisk(input) {
    const mstCheck = validateVietnamMst(input?.taxCode);
    const dateRaw = String(input?.invoiceDate ?? "").trim();
    const dateCheck = validateIsoDate(dateRaw, true);
    const amountCheck = parseEinvoiceAmountVnd(input?.amountVnd);
    const supplierStatusRaw = input?.supplierStatus;
    const paymentMethodRaw = input?.paymentMethod;
    const invoiceTypeRaw = input?.invoiceType ?? "vat_einvoice";
    const supplierStatusValid = EINVOICE_RISK_SUPPLIER_STATUSES.includes(supplierStatusRaw);
    const paymentMethodValid = EINVOICE_RISK_PAYMENT_METHODS.includes(paymentMethodRaw);
    const invoiceTypeValid = EINVOICE_RISK_INVOICE_TYPES.includes(invoiceTypeRaw);
    const supplierStatus = supplierStatusValid ? supplierStatusRaw : null;
    const paymentMethod = paymentMethodValid ? paymentMethodRaw : null;
    const invoiceType = invoiceTypeValid ? invoiceTypeRaw : null;

    const errors = [];
    if (!mstCheck.valid) errors.push(mstCheck.errorCode);
    if (!dateCheck.valid) {
      errors.push("INVALID_INVOICE_DATE");
    } else if (dateRaw < EINVOICE_RISK_MIN_DATE) {
      errors.push("UNSUPPORTED_PRE_2022_DATE");
    }
    if (!amountCheck.valid) errors.push("INVALID_AMOUNT");
    if (!supplierStatusValid) errors.push("INVALID_SUPPLIER_STATUS");
    if (!paymentMethodValid) errors.push("INVALID_PAYMENT_METHOD");
    if (!invoiceTypeValid) errors.push("INVALID_INVOICE_TYPE");

    const regime =
      dateCheck.valid && dateRaw >= EINVOICE_RISK_MIN_DATE
        ? resolveEinvoiceGoverningDecree(dateRaw)
        : null;

    if (errors.length > 0) {
      return {
        valid: false,
        errors,
        decision: "HOLD",
        mstCheck,
        supplierStatus,
        paymentMethod,
        invoiceType,
        invoiceDate: dateRaw,
        amountVnd: amountCheck.value,
        cashlessThresholdVnd: regime ? regime.cashlessThresholdVnd : EINVOICE_RISK_CASHLESS_THRESHOLD_NEW_VND,
        cashlessProofRequired: null,
        governingDecree: regime ? regime.governingDecree : null,
        vatLaw: regime ? regime.vatLaw : null,
        decreeTimeline: regime ? regime.decreeTimeline : [],
        citations: regime ? regime.citations : [],
        rules: [],
        checklist: [],
      };
    }

    const rules = [];
    const amountVnd = amountCheck.value;
    const thresholdVnd = regime.cashlessThresholdVnd;

    // 1. Supplier MST status rule
    if (supplierStatus === "active") {
      rules.push({
        code: "SUPPLIER_MST_ACTIVE",
        severity: "allow",
      });
    } else if (supplierStatus === "suspended") {
      rules.push({
        code: "SUPPLIER_SUSPENDED",
        severity: "hold",
      });
    } else if (supplierStatus === "risk_flag") {
      rules.push({
        code: "SUPPLIER_RISK_FLAG",
        severity: "hold",
      });
    } else {
      rules.push({
        code: "SUPPLIER_DISSOLVED",
        severity: "hold",
      });
    }

    // 2. Law 48/2024/QH15 5M VND cashless threshold rule (20M VND before 2025-07-01)
    let cashlessProofRequired = "recommended";
    if (amountVnd === 0) {
      cashlessProofRequired = "recommended";
      rules.push({
        code: "CASHLESS_ZERO_AMOUNT",
        severity: "allow",
      });
    } else if (paymentMethod === "bank_transfer") {
      cashlessProofRequired = amountVnd >= thresholdVnd ? "mandatory" : "recommended";
      rules.push({
        code: "CASHLESS_PROOF_OK",
        severity: "allow",
      });
    } else if (amountVnd >= thresholdVnd) {
      cashlessProofRequired = "mandatory";
      rules.push({
        code: "CASHLESS_THRESHOLD_EXCEEDED",
        severity: "hold",
      });
    } else {
      cashlessProofRequired = "conditional_on_same_day_total";
      rules.push({
        code: "CASH_SAME_DAY_AGGREGATION_RISK",
        severity: "warn",
      });
    }

    // 3. Governing Decree & transition rule
    rules.push({
      code:
        regime.governingDecree.id === "254-nd-cp"
          ? "DECREE_254_TRANSITION"
          : regime.governingDecree.id === "70-nd-cp"
            ? "DECREE_70_ACTIVE"
            : "DECREE_123_BASELINE",
      severity: "allow",
    });

    const hasHold = rules.some((r) => r.severity === "hold");
    const hasWarn = rules.some((r) => r.severity === "warn");
    const decision = hasHold ? "HOLD" : hasWarn ? "WARN" : "ALLOW";

    const checklist = [
      {
        vi: "Đối chiếu trạng thái MST người bán tại ngày lập hóa đơn qua POST /v1/law/risk/invoice-check và tracuunnt.gdt.gov.vn.",
        en: "Verify seller MST status on invoice_date via POST /v1/law/risk/invoice-check and tracuunnt.gdt.gov.vn.",
      },
      {
        vi: "Kiểm tra chữ ký số, mã của cơ quan thuế và tệp XML gốc hóa đơn trên hoadondientu.gdt.gov.vn.",
        en: "Verify XML digital signature and GDT tax authority code on hoadondientu.gdt.gov.vn.",
      },
      {
        vi:
          amountVnd >= thresholdVnd
            ? `Lưu bắt buộc chứng từ thanh toán không dùng tiền mặt (UNC / sao kê ngân hàng) khớp số tiền & MST người bán theo ${regime.vatLaw.docNumber}.`
            : `Kiểm tra tổng hóa đơn mua từ MST ${mstCheck.normalized} trong cùng ngày ${dateRaw} (nếu tổng ≥ ${thresholdVnd.toLocaleString("en-US")} VND vẫn bắt buộc chứng từ không dùng tiền mặt).`,
        en:
          amountVnd >= thresholdVnd
            ? `Retain mandatory non-cash payment proof (bank transfer slip / statement) matching invoice amount & seller MST under ${regime.vatLaw.docNumber}.`
            : `Check same-day cumulative invoices from MST ${mstCheck.normalized} on ${dateRaw} (if total ≥ ${thresholdVnd.toLocaleString("en-US")} VND, non-cash payment proof is mandatory).`,
      },
    ];
    if (supplierStatus !== "active") {
      checklist.push({
        vi: "Tạm dừng khấu trừ VAT đầu vào & hạch toán chi phí; lập hồ sơ giải trình (hợp đồng, biên bản giao nhận, phiếu nhập kho, chứng từ chuyển khoản) theo NĐ 125/2020/NĐ-CP.",
        en: "Hold input VAT credit & CIT deduction; compile explanatory dossier (contract, delivery notes, warehouse receipt, bank transfer proof) under Decree 125/2020/ND-CP.",
      });
    }

    return {
      valid: true,
      errors: [],
      decision,
      mstCheck,
      supplierStatus,
      paymentMethod,
      invoiceType,
      invoiceDate: dateRaw,
      amountVnd,
      cashlessThresholdVnd: thresholdVnd,
      cashlessProofRequired,
      governingDecree: regime.governingDecree,
      vatLaw: regime.vatLaw,
      decreeTimeline: regime.decreeTimeline,
      citations: regime.citations,
      rules,
      checklist,
    };
  }

  function buildEinvoiceRiskSnippets(evalRes, opts = {}) {
    if (!evalRes || !evalRes.valid) {
      return {
        valid: false,
        baseUrl: "",
        mcpUrl: "",
        snippets: { rest: "", mcp: "", cli: "", erp: "" },
      };
    }

    const env = opts.env === "beta" ? "beta" : "prod";
    const baseUrl = env === "beta" ? "https://beta-api.dos.ai/v1/law" : "https://api.dos.ai/v1/law";
    const mcpUrl = env === "beta" ? "https://beta-api.dos.ai/mcp/law" : "https://api.dos.ai/mcp/law";
    const q = (val) => `'${escapeShellSingleQuote(String(val))}'`;

    const requestBody = {
      tax_code: evalRes.mstCheck.normalized,
      invoice_date: evalRes.invoiceDate,
      invoice_amount_vnd: evalRes.amountVnd,
      invoice_type: evalRes.invoiceType,
    };

    const restSnippet = [
      `# REST v1: POST ${baseUrl}/risk/invoice-check (CheckInvoiceVendorRiskRequest · Paid tier)`,
      `curl -sS -X POST ${q(`${baseUrl}/risk/invoice-check`)} \\`,
      `  -H 'Authorization: Bearer '"$DOS_API_KEY" \\`,
      `  -H 'Content-Type: application/json' \\`,
      `  --data-raw ${q(JSON.stringify(requestBody))}`,
    ].join("\n");

    const mcpPayload = {
      jsonrpc: "2.0",
      id: "einvoice-risk-1",
      method: "tools/call",
      params: {
        name: "check_invoice_vendor_risk",
        arguments: requestBody,
      },
    };
    const mcpSnippet = [
      `# Streamable HTTP MCP 2025-03-26: check_invoice_vendor_risk (${mcpUrl})`,
      `curl -sS -X POST ${q(mcpUrl)} \\`,
      `  -H 'Authorization: Bearer '"$DOS_API_KEY" \\`,
      `  -H 'Content-Type: application/json' \\`,
      `  -H 'Accept: application/json, text/event-stream' \\`,
      `  -H 'MCP-Protocol-Version: 2025-03-26' \\`,
      `  --data-raw ${q(JSON.stringify(mcpPayload))}`,
    ].join("\n");

    const cliSnippet = [
      `# Verify live e-invoice vendor risk via dos-law-check MCP tester (${mcpUrl})`,
      `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check mcp-test \\`,
      `  --endpoint ${q(mcpUrl)} \\`,
      `  --tool check_invoice_vendor_risk \\`,
      `  --args ${q(JSON.stringify(requestBody))} \\`,
      `  --json`,
      "",
      `# Offline Canonical URI check for governing decree (${evalRes.governingDecree.docNumber}) & VAT Law (${evalRes.vatLaw.docNumber})`,
      `npx --package @dos.ai/law dos-law-check uri-check ${q(evalRes.governingDecree.uri)}`,
      `npx --package @dos.ai/law dos-law-check uri-check ${q(evalRes.vatLaw.uri)}`,
    ].join("\n");

    const invYear2 = evalRes.invoiceDate.slice(2, 4);
    const invSeries =
      evalRes.invoiceType === "sales_einvoice"
        ? `2C${invYear2}TDT`
        : evalRes.invoiceType === "pos_cash_register"
          ? `1C${invYear2}MDT`
          : `1C${invYear2}TDT`;

    const erpPayload = {
      misa_meinvoice_payload: {
        SellerTaxCode: evalRes.mstCheck.normalized,
        InvDate: evalRes.invoiceDate,
        InvSeries: invSeries,
        InvNo: "00001234",
        TotalAmount: evalRes.amountVnd,
        InvoiceType: evalRes.invoiceType,
        PaymentMethod: evalRes.paymentMethod,
      },
      base_vn_workflow_payload: {
        vendor_tax_code: evalRes.mstCheck.normalized,
        supplier_status_simulated: evalRes.supplierStatus,
        invoice_date: evalRes.invoiceDate,
        amount_vnd: evalRes.amountVnd,
        payment_method: evalRes.paymentMethod,
        pre_posting_gate: evalRes.decision,
        cashless_threshold_vnd: evalRes.cashlessThresholdVnd,
        cashless_proof_required: evalRes.cashlessProofRequired,
        governing_decree_uri: evalRes.governingDecree.uri,
        vat_law_uri: evalRes.vatLaw.uri,
        dos_api_endpoint: `${baseUrl}/risk/invoice-check`,
      },
    };
    const erpSnippet = JSON.stringify(erpPayload, null, 2);

    return {
      valid: true,
      baseUrl,
      mcpUrl,
      snippets: {
        rest: restSnippet,
        mcp: mcpSnippet,
        cli: cliSnippet,
        erp: erpSnippet,
      },
    };
  }

  function applyEinvoiceRiskPreset(presetKey, shouldRender = true) {
    const preset = EINVOICE_RISK_PRESETS[presetKey] || EINVOICE_RISK_PRESETS.valid_b2b;
    state.einvPreset = preset.id;
    state.einvDirty = false;
    const mstEl = document.getElementById("einvoice-risk-mst-input");
    const statusEl = document.getElementById("einvoice-risk-status-select");
    const amountEl = document.getElementById("einvoice-risk-amount-input");
    const paymentEl = document.getElementById("einvoice-risk-payment-select");
    const dateEl = document.getElementById("einvoice-risk-date-input");
    const typeEl = document.getElementById("einvoice-risk-type-select");
    if (mstEl) mstEl.value = preset.taxCode;
    if (statusEl) statusEl.value = preset.supplierStatus;
    if (amountEl) amountEl.value = String(preset.amountVnd);
    if (paymentEl) paymentEl.value = preset.paymentMethod;
    if (dateEl) dateEl.value = preset.invoiceDate;
    if (typeEl) typeEl.value = preset.invoiceType;
    if (shouldRender) {
      renderEinvoiceRiskPlayground();
    }
  }

  function renderEinvoiceRiskPlayground() {
    const mstEl = document.getElementById("einvoice-risk-mst-input");
    const statusEl = document.getElementById("einvoice-risk-status-select");
    const amountEl = document.getElementById("einvoice-risk-amount-input");
    const paymentEl = document.getElementById("einvoice-risk-payment-select");
    const dateEl = document.getElementById("einvoice-risk-date-input");
    const typeEl = document.getElementById("einvoice-risk-type-select");
    const envEl = document.getElementById("einvoice-risk-env-select");
    const gateOut = document.getElementById("einvoice-risk-gate-output");
    const citationsOut = document.getElementById("einvoice-risk-citations-output");
    const snippetsOut = document.getElementById("einvoice-risk-snippets-output");
    const tabsBarEl = document.getElementById("einvoice-risk-snippet-tabs");
    const announcerEl = document.getElementById("einvoice-risk-status-announcer");
    if (!mstEl || !statusEl || !amountEl || !paymentEl || !dateEl || !gateOut || !citationsOut || !snippetsOut) {
      return;
    }

    for (const btn of document.querySelectorAll(".einv-preset-btn")) {
      btn.setAttribute(
        "aria-pressed",
        String(!state.einvDirty && btn.dataset.einvPreset === state.einvPreset)
      );
    }

    const activeTab = EINVOICE_RISK_SNIPPET_TABS.includes(state.einvSnippetTab)
      ? state.einvSnippetTab
      : "rest";
    state.einvSnippetTab = activeTab;
    if (tabsBarEl) {
      for (const tabBtn of tabsBarEl.querySelectorAll('[role="tab"]')) {
        const isSel = tabBtn.dataset.tabKey === activeTab;
        tabBtn.setAttribute("aria-selected", String(isSel));
        tabBtn.setAttribute("tabindex", isSel ? "0" : "-1");
      }
      snippetsOut.setAttribute("aria-labelledby", `einvoice-risk-tab-${activeTab}`);
    }

    const evalRes = evaluateEinvoiceVendorRisk({
      taxCode: mstEl.value,
      supplierStatus: statusEl.value,
      amountVnd: amountEl.value,
      paymentMethod: paymentEl.value,
      invoiceDate: dateEl.value,
      invoiceType: typeEl ? typeEl.value : "vat_einvoice",
    });

    mstEl.setAttribute("aria-invalid", evalRes.mstCheck.valid ? "false" : "true");
    dateEl.setAttribute(
      "aria-invalid",
      evalRes.errors.includes("INVALID_INVOICE_DATE") ||
        evalRes.errors.includes("UNSUPPORTED_PRE_2022_DATE")
        ? "true"
        : "false"
    );
    amountEl.setAttribute(
      "aria-invalid",
      evalRes.errors.includes("INVALID_AMOUNT") ? "true" : "false"
    );

    gateOut.replaceChildren();
    citationsOut.replaceChildren();
    snippetsOut.replaceChildren();

    const langKey = state.lang === "en" ? "en" : "vi";
    const fmtVnd = (n) => Number(n || 0).toLocaleString(langKey === "en" ? "en-US" : "vi-VN");

    if (!evalRes.valid) {
      const errorList = el("ul", { className: "einvoice-checklist" });
      for (const errCode of evalRes.errors) {
        let msg = errCode;
        if (errCode === "INVALID_MST") {
          msg = t("einvErrMstSyntax");
        } else if (errCode === "INVALID_MST_CHECK_DIGIT") {
          msg = t(
            "einvErrMstCheckDigit",
            evalRes.mstCheck.expectedCheckDigit === null ? "N/A" : String(evalRes.mstCheck.expectedCheckDigit),
            String(evalRes.mstCheck.actualCheckDigit)
          );
        } else if (errCode === "INVALID_INVOICE_DATE") {
          msg = t("einvErrDate");
        } else if (errCode === "UNSUPPORTED_PRE_2022_DATE") {
          msg = t("einvErrPre2022Date");
        } else if (errCode === "INVALID_AMOUNT") {
          msg = t("einvErrAmount");
        } else if (errCode === "INVALID_SUPPLIER_STATUS") {
          msg = t("einvErrStatus");
        } else if (errCode === "INVALID_PAYMENT_METHOD") {
          msg = t("einvErrPayment");
        } else if (errCode === "INVALID_INVOICE_TYPE") {
          msg = t("einvErrInvoiceType");
        }
        errorList.append(el("li", {}, msg));
      }

      gateOut.append(
        el(
          "div",
          { className: "einvoice-gate-card is-hold", "data-einv-decision": "HOLD" },
          el(
            "div",
            {},
            el("div", { className: "kv-label" }, t("einvGateLabel")),
            el("div", { className: "status-banner-title" }, `✕ ${t("einvErrTitle")}`)
          ),
          el(
            "div",
            { className: "einvoice-gate-badges" },
            el("span", { className: "badge badge-paid" }, "HOLD"),
            ...evalRes.errors.map((code) => el("span", { className: "badge" }, code))
          )
        ),
        errorList
      );
      citationsOut.append(el("p", { className: "snippet-note" }, t("einvSnippetsBlocked")));
      snippetsOut.append(el("p", { className: "snippet-note" }, t("einvSnippetsBlocked")));
      if (announcerEl) {
        announcerEl.textContent = t("einvAnnounceError", evalRes.errors.join(", "));
      }
      return;
    }

    const decisionTone =
      evalRes.decision === "ALLOW" ? "allow" : evalRes.decision === "WARN" ? "warn" : "hold";
    const decisionTitle =
      evalRes.decision === "ALLOW"
        ? `✓ ${t("einvGateAllowTitle")}`
        : evalRes.decision === "WARN"
          ? `⚠ ${t("einvGateWarnTitle")}`
          : `✕ ${t("einvGateHoldTitle")}`;
    const decisionBadgeClass =
      evalRes.decision === "ALLOW"
        ? "badge badge-free"
        : evalRes.decision === "WARN"
          ? "badge badge-accent"
          : "badge badge-paid";

    gateOut.append(
      el(
        "div",
        { className: `einvoice-gate-card is-${decisionTone}`, "data-einv-decision": evalRes.decision },
        el(
          "div",
          {},
          el(
            "div",
            { className: "kv-label" },
            `${t("einvGateLabel")} · ${evalRes.invoiceDate}`
          ),
          el("div", { className: "status-banner-title" }, decisionTitle)
        ),
        el(
          "div",
          { className: "einvoice-gate-badges" },
          el("span", { className: decisionBadgeClass }, evalRes.decision),
          el("span", { className: "badge" }, evalRes.governingDecree.docNumber),
          el("span", { className: "badge" }, `${fmtVnd(evalRes.cashlessThresholdVnd)} VND`)
        )
      )
    );

    const ruleList = el("div", { className: "einvoice-rule-list" });
    const amountFmt = fmtVnd(evalRes.amountVnd);
    const thresholdFmt = fmtVnd(evalRes.cashlessThresholdVnd);

    // MST & status rule card
    const mstRule = evalRes.rules[0];
    const mstDetail =
      evalRes.supplierStatus === "active"
        ? t("einvRuleMstActive", evalRes.mstCheck.normalized)
        : evalRes.supplierStatus === "suspended"
          ? t("einvRuleMstSuspended", evalRes.mstCheck.normalized)
          : evalRes.supplierStatus === "risk_flag"
            ? t("einvRuleMstRiskFlag", evalRes.mstCheck.normalized)
            : t("einvRuleMstDissolved", evalRes.mstCheck.normalized);
    const mstSyntaxLabel =
      evalRes.mstCheck.kind === "branch"
        ? t("einvMstValidBranch", evalRes.mstCheck.normalized, evalRes.mstCheck.branchCode)
        : evalRes.mstCheck.kind === "household"
          ? t("einvMstValidHousehold", evalRes.mstCheck.normalized)
          : t("einvMstValidEnterprise", evalRes.mstCheck.normalized);
    ruleList.append(
      el(
        "div",
        { className: `einvoice-rule-card is-${mstRule.severity}` },
        el(
          "div",
          { className: "einvoice-rule-head" },
          el("strong", {}, t("einvRuleMstTitle")),
          el(
            "span",
            { className: mstRule.severity === "allow" ? "badge badge-free" : "badge badge-paid" },
            mstRule.severity === "allow" ? "✓ ALLOW" : `✕ ${mstRule.code}`
          )
        ),
        el("div", { className: "kv-label" }, mstSyntaxLabel),
        el("p", { className: "playbook-risk-text" }, mstDetail)
      )
    );

    // Cashless rule card
    const cashRule = evalRes.rules[1];
    let cashDetail = t("einvRuleCashlessZero");
    if (cashRule.code === "CASHLESS_PROOF_OK") {
      cashDetail = t("einvRuleCashlessBankOk", amountFmt, thresholdFmt, evalRes.vatLaw.docNumber);
    } else if (cashRule.code === "CASHLESS_THRESHOLD_EXCEEDED") {
      cashDetail = t("einvRuleCashlessCashHold", amountFmt, thresholdFmt, evalRes.vatLaw.docNumber);
    } else if (cashRule.code === "CASH_SAME_DAY_AGGREGATION_RISK") {
      cashDetail = t("einvRuleCashlessCashWarn", amountFmt, thresholdFmt, evalRes.vatLaw.docNumber);
    }
    const cashBadgeClass =
      cashRule.severity === "allow"
        ? "badge badge-free"
        : cashRule.severity === "warn"
          ? "badge badge-accent"
          : "badge badge-paid";
    ruleList.append(
      el(
        "div",
        { className: `einvoice-rule-card is-${cashRule.severity}` },
        el(
          "div",
          { className: "einvoice-rule-head" },
          el("strong", {}, t("einvRuleCashlessTitle", thresholdFmt)),
          el(
            "span",
            { className: cashBadgeClass },
            cashRule.severity === "allow"
              ? "✓ PASS"
              : cashRule.severity === "warn"
                ? "⚠ WARN"
                : "✕ HOLD"
          )
        ),
        el("p", { className: "playbook-risk-text" }, cashDetail)
      )
    );

    // Governing Decree rule card
    ruleList.append(
      el(
        "div",
        { className: "einvoice-rule-card is-allow" },
        el(
          "div",
          { className: "einvoice-rule-head" },
          el("strong", {}, t("einvRuleDecreeTitle")),
          el("span", { className: "badge badge-free" }, evalRes.governingDecree.docNumber)
        ),
        el("code", {}, evalRes.governingDecree.uri),
        el(
          "p",
          { className: "playbook-risk-text" },
          langKey === "en" ? evalRes.governingDecree.en : evalRes.governingDecree.vi
        )
      )
    );

    gateOut.append(ruleList);

    // Right column: Decree timeline pills + Statutory citations + Checklist + Official GDT links
    const timelineWrap = el("div", { className: "einvoice-timeline-pills" });
    for (const step of evalRes.decreeTimeline) {
      const statusLabel =
        step.status === "governing"
          ? t("einvDecreeStatusGoverning")
          : step.status === "amended"
            ? t("einvDecreeStatusAmended")
            : step.status === "superseded"
              ? t("einvDecreeStatusSuperseded")
              : t("einvDecreeStatusUpcoming");
      timelineWrap.append(
        el(
          "span",
          {
            className: `einvoice-timeline-pill${step.status === "governing" ? " is-active" : ""}`,
            "data-decree-id": step.id,
            "data-decree-status": step.status,
          },
          el("strong", {}, step.docNumber),
          el("span", {}, `· ${step.effectiveFrom} · ${statusLabel}`)
        )
      );
    }

    const citList = el("div", { className: "cite-eval-citation-list" });
    for (const cit of evalRes.citations) {
      const isGov = cit.status === "governing";
      const badgeCls = isGov ? "badge badge-free" : cit.status === "superseded" ? "badge badge-paid" : "badge";
      const stLabel =
        cit.status === "governing"
          ? `✓ ${t("einvDecreeStatusGoverning")}`
          : cit.status === "amended"
            ? t("einvDecreeStatusAmended")
            : cit.status === "superseded"
              ? t("einvDecreeStatusSuperseded")
              : t("einvDecreeStatusUpcoming");
      citList.append(
        el(
          "div",
          { className: `cite-eval-citation-card ${isGov ? "is-valid" : "is-warn"}` },
          el(
            "div",
            { className: "cite-eval-citation-head" },
            el("strong", {}, cit.docNumber),
            el("span", { className: badgeCls }, stLabel)
          ),
          el(
            "div",
            { className: "cite-eval-citation-meta" },
            el("code", {}, cit.uri),
            el("span", {}, `effective ${cit.effectiveFrom}`)
          ),
          el("p", { className: "playbook-risk-text" }, langKey === "en" ? cit.en : cit.vi)
        )
      );
    }

    const checklistEl = el("ul", { className: "einvoice-checklist" });
    for (const item of evalRes.checklist) {
      checklistEl.append(el("li", {}, langKey === "en" ? item.en : item.vi));
    }

    citationsOut.append(
      el("div", { className: "kv-label" }, t("einvDecreeTimelineHeading")),
      timelineWrap,
      citList,
      el(
        "div",
        { className: "cite-eval-recommendation" },
        el("strong", {}, t("einvChecklistHeading")),
        checklistEl,
        el("div", { className: "kv-label", style: "margin-block-start: 0.55rem;" }, t("einvChecklistGdtLinks")),
        el(
          "div",
          { className: "cite-eval-tthc-links" },
          el(
            "a",
            {
              className: "btn",
              href: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
              target: "_blank",
              rel: "noopener noreferrer",
            },
            "tracuunnt.gdt.gov.vn ↗"
          ),
          el(
            "a",
            {
              className: "btn",
              href: "https://hoadondientu.gdt.gov.vn/",
              target: "_blank",
              rel: "noopener noreferrer",
            },
            "hoadondientu.gdt.gov.vn ↗"
          )
        )
      )
    );

    const env = envEl && envEl.value === "beta" ? "beta" : "prod";
    state.einvEnv = env;
    const snippetBundle = buildEinvoiceRiskSnippets(evalRes, { env });
    const activeCode = snippetBundle.snippets[activeTab] || "";
    const noteText =
      activeTab === "erp"
        ? t("einvSnippetNoteErp")
        : env === "beta"
          ? t("einvSnippetNoteBeta")
          : t("einvSnippetNoteProd");

    snippetsOut.append(
      el("p", { className: "snippet-note" }, noteText),
      makeCopyableCode(
        `einvoice-risk-snippet-code-${activeTab}`,
        activeCode,
        `${t("copyBtn")} ${activeTab}`
      )
    );

    if (announcerEl) {
      announcerEl.textContent = t(
        "einvAnnounceResult",
        evalRes.decision,
        evalRes.mstCheck.normalized,
        evalRes.governingDecree.docNumber
      );
    }
  }

  // --- Interactive Playground 1l: Interactive DVCQG TTHC & #545 Legal Basis Drift Explorer (#tthc-drift-explorer) ---
  const TTHC_DRIFT_CODE_RE = /^\d+\.\d{6}(?:\.[A-Z0-9]{2,12})?$/;
  const TTHC_DRIFT_MAX_MANUAL_BASES = 25;
  const TTHC_DRIFT_MAX_RAW_TOKENS = 200;
  const TTHC_DRIFT_SNIPPET_TABS = Object.freeze(["rest", "mcp", "cli", "webhook"]);
  const TTHC_DRIFT_SEVERITIES = Object.freeze([
    "expired",
    "partially_repealed",
    "amended",
    "active",
    "not_yet_effective",
  ]);
  const TTHC_DRIFT_LEVELS = Object.freeze(["", "ministry", "province", "ward"]);
  const TTHC_DRIFT_DVCQG_DETAIL_BASE =
    "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html";

  const TTHC_DRIFT_LEGAL_BASIS_CATALOG = Object.freeze([
    Object.freeze({
      id: "59-2020-qh14",
      docNumber: "59/2020/QH14",
      uri: "vn/luat/2020/59-2020-qh14",
      effectiveFrom: "2021-01-01",
      amendedFrom: "2025-07-01",
      amendedBy: "76/2025/QH15",
      amendedByUri: "vn/luat/2025/76-2025-qh15",
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededBy: null,
      supersededByUri: null,
      isVbhn: false,
      titleVi: "Luật Doanh nghiệp 59/2020/QH14",
      titleEn: "Law on Enterprises 59/2020/QH14",
      noteVi: "Hiệu lực từ 01/01/2021; được sửa đổi, bổ sung bởi Luật 76/2025/QH15 kể từ 01/07/2025.",
      noteEn: "Effective 2021-01-01; amended by Law 76/2025/QH15 effective 2025-07-01.",
    }),
    Object.freeze({
      id: "76-2025-qh15",
      docNumber: "76/2025/QH15",
      uri: "vn/luat/2025/76-2025-qh15",
      effectiveFrom: "2025-07-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededBy: null,
      supersededByUri: null,
      isVbhn: false,
      titleVi: "Luật 76/2025/QH15 sửa đổi, bổ sung Luật Doanh nghiệp",
      titleEn: "Law 76/2025/QH15 amending the Law on Enterprises",
      noteVi: "Hiệu lực từ 01/07/2025 — bổ sung quy định chủ sở hữu hưởng lợi và thủ tục đăng ký doanh nghiệp.",
      noteEn: "Effective 2025-07-01 — introduces beneficial ownership and updated enterprise registration rules.",
    }),
    Object.freeze({
      id: "01-2021-nd-cp",
      docNumber: "01/2021/NĐ-CP",
      uri: "vn/nd/2021/01-2021-nd-cp",
      effectiveFrom: "2021-01-04",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: "2025-07-01",
      supersededBy: "168/2025/NĐ-CP",
      supersededByUri: "vn/nd/2025/168-2025-nd-cp",
      isVbhn: false,
      driftRef: "#545",
      titleVi: "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp",
      titleEn: "Decree 01/2021/ND-CP on Enterprise Registration",
      noteVi: "Bẫy #545: Hết hiệu lực toàn bộ từ 01/07/2025, được thay thế bởi Nghị định 168/2025/NĐ-CP.",
      noteEn: "#545 Drift Alert: Fully expired on 2025-07-01 and superseded by Decree 168/2025/ND-CP.",
    }),
    Object.freeze({
      id: "168-2025-nd-cp",
      docNumber: "168/2025/NĐ-CP",
      uri: "vn/nd/2025/168-2025-nd-cp",
      effectiveFrom: "2025-07-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededBy: null,
      supersededByUri: null,
      isVbhn: false,
      titleVi: "Nghị định 168/2025/NĐ-CP về đăng ký doanh nghiệp",
      titleEn: "Decree 168/2025/ND-CP on Enterprise Registration",
      noteVi: "Hiệu lực từ 01/07/2025 — thay thế hoàn toàn Nghị định 01/2021/NĐ-CP (#545).",
      noteEn: "Effective 2025-07-01 — primary operative decree superseding Decree 01/2021/ND-CP (#545).",
    }),
    Object.freeze({
      id: "01-2021-tt-bkhdt",
      docNumber: "01/2021/TT-BKHĐT",
      uri: "vn/tt/2021/01-2021-tt-bkhdt",
      effectiveFrom: "2021-05-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: "2025-07-01",
      expiredFrom: null,
      supersededBy: "68/2025/TT-BTC",
      supersededByUri: "vn/tt/2025/68-2025-tt-btc",
      isVbhn: false,
      titleVi: "Thông tư 01/2021/TT-BKHĐT hướng dẫn về đăng ký doanh nghiệp",
      titleEn: "Circular 01/2021/TT-BKHDT guiding Enterprise Registration",
      noteVi: "Bãi bỏ một phần từ 01/07/2025 khi biểu mẫu đăng ký doanh nghiệp mới (Thông tư 68/2025/TT-BTC) có hiệu lực.",
      noteEn: "Partially repealed from 2025-07-01 as updated enterprise registration forms (Circular 68/2025/TT-BTC) took effect.",
    }),
    Object.freeze({
      id: "68-2025-tt-btc",
      docNumber: "68/2025/TT-BTC",
      uri: "vn/tt/2025/68-2025-tt-btc",
      effectiveFrom: "2025-07-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededBy: null,
      supersededByUri: null,
      isVbhn: false,
      titleVi: "Thông tư 68/2025/TT-BTC ban hành biểu mẫu đăng ký doanh nghiệp",
      titleEn: "Circular 68/2025/TT-BTC on Enterprise Registration Forms",
      noteVi: "Hiệu lực từ 01/07/2025 — thay thế các biểu mẫu đăng ký doanh nghiệp, chi nhánh, VPĐD.",
      noteEn: "Effective 2025-07-01 — governs updated enterprise, branch, and rep-office registration forms.",
    }),
    Object.freeze({
      id: "05-vbhn-bkhdt",
      docNumber: "05/VBHN-BKHĐT",
      uri: "vn/vbhn/2023/05-vbhn-bkhdt",
      effectiveFrom: "2023-06-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededFrom: "2025-07-01",
      supersededBy: "168/2025/NĐ-CP",
      supersededByUri: "vn/nd/2025/168-2025-nd-cp",
      isVbhn: true,
      titleVi: "Văn bản hợp nhất 05/VBHN-BKHĐT (Chỉ mang tính tham khảo)",
      titleEn: "Consolidated Text 05/VBHN-BKHDT (Reference-Only)",
      noteVi: "Cảnh báo VBHN: Không phải văn bản quy phạm gốc — đối chiếu Nghị định 168/2025/NĐ-CP để xác định quy định hiện hành.",
      noteEn: "VBHN Warning: Reference-only consolidated text — verify operative primary Decree 168/2025/ND-CP.",
    }),
    Object.freeze({
      id: "48-2024-qh15",
      docNumber: "48/2024/QH15",
      uri: "vn/luat/2024/48-2024-qh15",
      effectiveFrom: "2025-07-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededBy: null,
      supersededByUri: null,
      isVbhn: false,
      titleVi: "Luật Thuế giá trị gia tăng 48/2024/QH15",
      titleEn: "Law on Value-Added Tax 48/2024/QH15",
      noteVi: "Hiệu lực từ 01/07/2025 — quy định ngưỡng thanh toán không dùng tiền mặt 5.000.000 VND và nghĩa vụ thuế GTGT.",
      noteEn: "Effective 2025-07-01 — mandates 5,000,000 VND cashless payment threshold and VAT compliance.",
    }),
    Object.freeze({
      id: "123-2020-nd-cp",
      docNumber: "123/2020/NĐ-CP",
      uri: "vn/nd/2020/123-nd-cp",
      effectiveFrom: "2022-07-01",
      amendedFrom: "2025-06-01",
      amendedBy: "70/2025/NĐ-CP",
      amendedByUri: "vn/nd/2025/70-nd-cp",
      partiallyRepealedFrom: null,
      expiredFrom: "2026-07-01",
      supersededBy: "254/2026/NĐ-CP",
      supersededByUri: "vn/nd/2026/254-nd-cp",
      isVbhn: false,
      titleVi: "Nghị định 123/2020/NĐ-CP về hóa đơn, chứng từ",
      titleEn: "Decree 123/2020/ND-CP on E-Invoices & Vouchers",
      noteVi: "Sửa đổi bởi NĐ 70/2025/NĐ-CP từ 01/06/2025; hết hiệu lực và bị thay thế bởi NĐ 254/2026/NĐ-CP từ 01/07/2026.",
      noteEn: "Amended by Decree 70/2025/ND-CP on 2025-06-01; expired and superseded by Decree 254/2026/ND-CP on 2026-07-01.",
    }),
    Object.freeze({
      id: "70-2025-nd-cp",
      docNumber: "70/2025/NĐ-CP",
      uri: "vn/nd/2025/70-nd-cp",
      effectiveFrom: "2025-06-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: "2026-07-01",
      supersededBy: "254/2026/NĐ-CP",
      supersededByUri: "vn/nd/2026/254-nd-cp",
      isVbhn: false,
      titleVi: "Nghị định 70/2025/NĐ-CP sửa đổi Nghị định 123/2020/NĐ-CP",
      titleEn: "Decree 70/2025/ND-CP amending Decree 123/2020/ND-CP",
      noteVi: "Hiệu lực từ 01/06/2025 đến 30/06/2026; bị thay thế bởi NĐ 254/2026/NĐ-CP từ 01/07/2026.",
      noteEn: "Effective 2025-06-01 through 2026-06-30; superseded by Decree 254/2026/ND-CP on 2026-07-01.",
    }),
    Object.freeze({
      id: "254-2026-nd-cp",
      docNumber: "254/2026/NĐ-CP",
      uri: "vn/nd/2026/254-nd-cp",
      effectiveFrom: "2026-07-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededBy: null,
      supersededByUri: null,
      isVbhn: false,
      titleVi: "Nghị định 254/2026/NĐ-CP về hóa đơn, chứng từ",
      titleEn: "Decree 254/2026/ND-CP on E-Invoices & Vouchers",
      noteVi: "Hiệu lực từ 01/07/2026 — thay thế toàn bộ NĐ 123/2020/NĐ-CP và NĐ 70/2025/NĐ-CP.",
      noteEn: "Effective 2026-07-01 — supersedes Decree 123/2020/ND-CP and Decree 70/2025/ND-CP.",
    }),
    Object.freeze({
      id: "13-2023-nd-cp",
      docNumber: "13/2023/NĐ-CP",
      uri: "vn/nd/2023/13-2023-nd-cp",
      effectiveFrom: "2023-07-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: "2026-01-01",
      supersededBy: "91/2025/QH15 + 356/2025/NĐ-CP",
      supersededByUri: "vn/luat/2025/91-2025-qh15",
      isVbhn: false,
      titleVi: "Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá nhân",
      titleEn: "Decree 13/2023/ND-CP on Personal Data Protection",
      noteVi: "Hết hiệu lực từ 01/01/2026 khi Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 và NĐ 356/2025/NĐ-CP có hiệu lực.",
      noteEn: "Expired on 2026-01-01 when Personal Data Protection Law 91/2025/QH15 & Decree 356/2025/ND-CP took effect.",
    }),
    Object.freeze({
      id: "91-2025-qh15",
      docNumber: "91/2025/QH15",
      uri: "vn/luat/2025/91-2025-qh15",
      effectiveFrom: "2026-01-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededBy: null,
      supersededByUri: null,
      isVbhn: false,
      titleVi: "Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15",
      titleEn: "Law on Personal Data Protection 91/2025/QH15",
      noteVi: "Hiệu lực từ 01/01/2026.",
      noteEn: "Effective 2026-01-01.",
    }),
    Object.freeze({
      id: "60-2014-qh13",
      docNumber: "60/2014/QH13",
      uri: "vn/luat/2014/60-2014-qh13",
      effectiveFrom: "2016-01-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededBy: null,
      supersededByUri: null,
      isVbhn: false,
      titleVi: "Luật Hộ tịch 60/2014/QH13",
      titleEn: "Law on Civil Status 60/2014/QH13",
      noteVi: "Hiệu lực từ 01/01/2016 — văn bản gốc điều chỉnh đăng ký khai sinh và hộ tịch.",
      noteEn: "Effective 2016-01-01 — primary statute governing birth registration and civil status.",
    }),
    Object.freeze({
      id: "123-2015-nd-cp",
      docNumber: "123/2015/NĐ-CP",
      uri: "vn/nd/2015/123-2015-nd-cp",
      effectiveFrom: "2016-01-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededBy: null,
      supersededByUri: null,
      isVbhn: false,
      titleVi: "Nghị định 123/2015/NĐ-CP quy định chi tiết Luật Hộ tịch",
      titleEn: "Decree 123/2015/ND-CP detailing the Law on Civil Status",
      noteVi: "Hiệu lực từ 01/01/2016 — hướng dẫn thi hành thủ tục đăng ký khai sinh tại UBND cấp xã.",
      noteEn: "Effective 2016-01-01 — implementing decree for civil-status and birth registration filings.",
    }),
    Object.freeze({
      id: "09-2017-qh14",
      docNumber: "09/2017/QH14",
      uri: "vn/luat/2017/09-2017-qh14",
      effectiveFrom: "2018-01-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededBy: null,
      supersededByUri: null,
      isVbhn: false,
      titleVi: "Luật Du lịch 09/2017/QH14",
      titleEn: "Law on Tourism 09/2017/QH14",
      noteVi: "Hiệu lực từ 01/01/2018 — khung pháp lý cấp giấy phép kinh doanh dịch vụ lữ hành quốc tế.",
      noteEn: "Effective 2018-01-01 — primary statute for international travel business licensing.",
    }),
    Object.freeze({
      id: "168-2017-nd-cp",
      docNumber: "168/2017/NĐ-CP",
      uri: "vn/nd/2017/168-2017-nd-cp",
      effectiveFrom: "2018-01-01",
      amendedFrom: "2021-10-28",
      amendedBy: "94/2021/NĐ-CP",
      amendedByUri: "vn/nd/2021/94-2021-nd-cp",
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededBy: null,
      supersededByUri: null,
      isVbhn: false,
      titleVi: "Nghị định 168/2017/NĐ-CP quy định chi tiết Luật Du lịch",
      titleEn: "Decree 168/2017/ND-CP detailing the Law on Tourism",
      noteVi: "Hiệu lực từ 01/01/2018; được sửa đổi mức ký quỹ lữ hành bởi Nghị định 94/2021/NĐ-CP (từ 28/10/2021).",
      noteEn: "Effective 2018-01-01; amended regarding travel escrow deposits by Decree 94/2021/ND-CP (from 2021-10-28).",
    }),
    Object.freeze({
      id: "94-2021-nd-cp",
      docNumber: "94/2021/NĐ-CP",
      uri: "vn/nd/2021/94-2021-nd-cp",
      effectiveFrom: "2021-10-28",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededBy: null,
      supersededByUri: null,
      isVbhn: false,
      titleVi: "Nghị định 94/2021/NĐ-CP sửa đổi Nghị định 168/2017/NĐ-CP",
      titleEn: "Decree 94/2021/ND-CP amending Decree 168/2017/ND-CP",
      noteVi: "Hiệu lực từ 28/10/2021 — điều chỉnh mức ký quỹ kinh doanh dịch vụ lữ hành.",
      noteEn: "Effective 2021-10-28 — amends escrow deposit requirements for travel business licenses.",
    }),
    Object.freeze({
      id: "356-2025-nd-cp",
      docNumber: "356/2025/NĐ-CP",
      uri: "vn/nd/2025/356-2025-nd-cp",
      effectiveFrom: "2026-01-01",
      amendedFrom: null,
      amendedBy: null,
      amendedByUri: null,
      partiallyRepealedFrom: null,
      expiredFrom: null,
      supersededBy: null,
      supersededByUri: null,
      isVbhn: false,
      titleVi: "Nghị định 356/2025/NĐ-CP hướng dẫn Luật Bảo vệ dữ liệu cá nhân",
      titleEn: "Decree 356/2025/ND-CP detailing the Personal Data Protection Law",
      noteVi: "Hiệu lực từ 01/01/2026.",
      noteEn: "Effective 2026-01-01.",
    }),
  ]);

  const TTHC_DRIFT_BASIS_BY_ID = new Map(
    TTHC_DRIFT_LEGAL_BASIS_CATALOG.map((item) => [item.id, item])
  );
  const TTHC_DRIFT_BASIS_LOOKUP = new Map();
  for (const basis of TTHC_DRIFT_LEGAL_BASIS_CATALOG) {
    TTHC_DRIFT_BASIS_LOOKUP.set(normalizeDocNumber(basis.docNumber), basis);
    TTHC_DRIFT_BASIS_LOOKUP.set(basis.uri.toLowerCase(), basis);
    TTHC_DRIFT_BASIS_LOOKUP.set(basis.id, basis);
    const shortUri = basis.uri.toLowerCase().replace(/^vn\/([a-z]+)\/(\d{4})\/([a-z0-9]+)-\2-/, "vn/$1/$2/$3-");
    if (shortUri !== basis.uri.toLowerCase()) {
      TTHC_DRIFT_BASIS_LOOKUP.set(shortUri, basis);
    }
  }

  const TTHC_DRIFT_PRESETS = Object.freeze({
    enterprise_2002043: Object.freeze({
      id: "enterprise_2002043",
      procedureCode: "2.002043",
      procedureCodeAliases: Object.freeze(["2.002043.H26"]),
      asOfDate: "2026-03-15",
      level: "province",
      agencyCode: "G12",
      fullProcess: true,
      searchQuery: "đăng ký thành lập doanh nghiệp",
      nameVi: "Đăng ký thành lập doanh nghiệp (Công ty cổ phần / TNHH)",
      nameEn: "Enterprise Establishment Registration (JSC / LLC)",
      agencyVi: "Bộ Tài chính (trước đây Bộ KH&ĐT) · Sở Tài chính / Phòng Đăng ký kinh doanh",
      agencyEn: "Ministry of Finance (formerly MPI) · Provincial Business Registration Office",
      basisSpecs: Object.freeze([
        Object.freeze({ basisId: "59-2020-qh14", citedFrom: null }),
        Object.freeze({ basisId: "76-2025-qh15", citedFrom: "2025-07-01" }),
        Object.freeze({ basisId: "01-2021-nd-cp", citedFrom: null }),
        Object.freeze({ basisId: "01-2021-tt-bkhdt", citedFrom: null }),
      ]),
      manualBasesText: "",
    }),
    birth_1001193: Object.freeze({
      id: "birth_1001193",
      procedureCode: "1.001193",
      procedureCodeAliases: Object.freeze([]),
      asOfDate: "2026-03-15",
      level: "ward",
      agencyCode: "G18",
      fullProcess: false,
      searchQuery: "đăng ký khai sinh",
      nameVi: "Đăng ký khai sinh",
      nameEn: "Birth Registration (Civil Status)",
      agencyVi: "Bộ Tư pháp (MOJ) · Ủy ban nhân dân cấp xã",
      agencyEn: "Ministry of Justice (MOJ) · Ward / Commune People's Committee",
      basisSpecs: Object.freeze([
        Object.freeze({ basisId: "60-2014-qh13", citedFrom: null }),
        Object.freeze({ basisId: "123-2015-nd-cp", citedFrom: null }),
      ]),
      manualBasesText: "",
    }),
    travel_1004602: Object.freeze({
      id: "travel_1004602",
      procedureCode: "1.004602",
      procedureCodeAliases: Object.freeze([]),
      asOfDate: "2026-03-15",
      level: "ministry",
      agencyCode: "G16",
      fullProcess: true,
      searchQuery: "kinh doanh dịch vụ lữ hành quốc tế",
      nameVi: "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế",
      nameEn: "International Travel Business License Issuance",
      agencyVi: "Bộ Văn hóa, Thể thao và Du lịch · Cục Du lịch Quốc gia Việt Nam",
      agencyEn: "Ministry of Culture, Sports and Tourism · Vietnam National Authority of Tourism",
      basisSpecs: Object.freeze([
        Object.freeze({ basisId: "09-2017-qh14", citedFrom: null }),
        Object.freeze({ basisId: "168-2017-nd-cp", citedFrom: null }),
      ]),
      manualBasesText: "",
    }),
    custom_audit: Object.freeze({
      id: "custom_audit",
      procedureCode: "1.000123",
      procedureCodeAliases: Object.freeze([]),
      asOfDate: "2026-03-15",
      level: "",
      agencyCode: "",
      fullProcess: false,
      searchQuery: "1.000123",
      nameVi: "Kiểm toán Mã TTHC DVCQG & Căn cứ Pháp lý Tùy chỉnh (HĐĐT / VBHN)",
      nameEn: "Custom DVCQG Procedure Code & Manual Legal-Basis Audit (E-Invoice / VBHN)",
      agencyVi: "Tra cứu thủ công theo mã DVCQG chính thức",
      agencyEn: "Manual audit by canonical DVCQG code",
      basisSpecs: Object.freeze([]),
      manualBasesText: "48/2024/QH15\n123/2020/NĐ-CP\n70/2025/NĐ-CP\n254/2026/NĐ-CP\n05/VBHN-BKHĐT",
    }),
  });

  function tthcPresetMatchesCode(preset, normalizedCode) {
    if (!preset || !normalizedCode) return false;
    if (normalizedCode === preset.procedureCode) return true;
    return Array.isArray(preset.procedureCodeAliases) && preset.procedureCodeAliases.includes(normalizedCode);
  }

  function validateDvcqgProcedureCode(raw) {
    if (typeof raw !== "string") {
      return { valid: false, normalized: "", errorCode: "MISSING_DVCQG_CODE" };
    }
    if (ASCII_CONTROL_RE.test(raw)) {
      return { valid: false, normalized: "", errorCode: "INVALID_DVCQG_CODE" };
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return { valid: false, normalized: "", errorCode: "MISSING_DVCQG_CODE" };
    }
    if (!TTHC_DRIFT_CODE_RE.test(trimmed)) {
      return { valid: false, normalized: trimmed, errorCode: "INVALID_DVCQG_CODE" };
    }
    return { valid: true, normalized: trimmed, errorCode: null };
  }

  function buildSanitizedDvcqgDeepLink(rawCode) {
    const check = validateDvcqgProcedureCode(rawCode);
    if (!check.valid) return null;
    const candidate = `${TTHC_DRIFT_DVCQG_DETAIL_BASE}?ma_thu_tuc=${encodeURIComponent(check.normalized)}`;
    const urlCheck = inspectDvcqgSourceUrl(candidate);
    if (!urlCheck.valid) return null;
    if (!urlCheck.canonicalUrl.startsWith(`${TTHC_DRIFT_DVCQG_DETAIL_BASE}?ma_thu_tuc=`)) {
      return null;
    }
    return urlCheck.canonicalUrl;
  }

  function evaluateTthcLegalBasisStatus(basis, asOfDate) {
    if (!basis) {
      return {
        status: "unverified",
        driftAlert: true,
        driftSeverity: null,
        isVbhn: false,
      };
    }
    if (basis.expiredFrom && asOfDate >= basis.expiredFrom) {
      return {
        status: "expired",
        driftAlert: true,
        driftSeverity: "expired",
        isVbhn: Boolean(basis.isVbhn),
      };
    }
    if (basis.partiallyRepealedFrom && asOfDate >= basis.partiallyRepealedFrom) {
      return {
        status: "partially_repealed",
        driftAlert: true,
        driftSeverity: "partially_repealed",
        isVbhn: Boolean(basis.isVbhn),
      };
    }
    if (basis.effectiveFrom && asOfDate < basis.effectiveFrom) {
      return {
        status: "not_yet_effective",
        driftAlert: true,
        driftSeverity: "not_yet_effective",
        isVbhn: Boolean(basis.isVbhn),
      };
    }
    if (basis.amendedFrom && asOfDate >= basis.amendedFrom) {
      return {
        status: "amended",
        driftAlert: true,
        driftSeverity: "amended",
        isVbhn: Boolean(basis.isVbhn),
      };
    }
    return {
      status: "active",
      driftAlert: false,
      driftSeverity: null,
      isVbhn: Boolean(basis.isVbhn),
    };
  }

  function parseManualTthcLegalBases(rawText) {
    const trimmed = String(rawText ?? "").trim();
    if (!trimmed) {
      return {
        entries: [],
        truncated: false,
        errorCode: null,
        rawTokenCount: 0,
        distinctCount: 0,
        maxAllowed: TTHC_DRIFT_MAX_MANUAL_BASES,
      };
    }
    const tokens = trimmed
      .split(/[\r\n,;]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    const rawTokenCount = tokens.length;
    if (rawTokenCount > TTHC_DRIFT_MAX_RAW_TOKENS) {
      return {
        entries: [],
        truncated: true,
        errorCode: "TOO_MANY_LEGAL_BASES",
        rawTokenCount,
        distinctCount: rawTokenCount,
        maxAllowed: TTHC_DRIFT_MAX_RAW_TOKENS,
      };
    }
    const seen = new Set();
    const parsed = [];
    for (const rawItem of tokens) {
      const token = sanitizeSecretLikeText(rawItem);
      const lower = token.toLowerCase();
      const normKey = normalizeDocNumber(token);
      const matched =
        TTHC_DRIFT_BASIS_LOOKUP.get(lower) ||
        TTHC_DRIFT_BASIS_LOOKUP.get(normKey) ||
        null;
      const dedupeKey = matched ? matched.id : `raw:${lower}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      if (matched) {
        parsed.push({ matched, rawToken: token });
      } else {
        parsed.push({
          matched: null,
          rawToken: token,
          isVbhn: /\bvbhn\b|hop-nhat|hợp nhất/i.test(token),
        });
      }
    }
    const truncated = parsed.length > TTHC_DRIFT_MAX_MANUAL_BASES;
    return {
      entries: truncated ? parsed.slice(0, TTHC_DRIFT_MAX_MANUAL_BASES) : parsed,
      truncated,
      errorCode: truncated ? "TOO_MANY_LEGAL_BASES" : null,
      rawTokenCount,
      distinctCount: parsed.length,
      maxAllowed: TTHC_DRIFT_MAX_MANUAL_BASES,
    };
  }

  function evaluateTthcDrift(input) {
    const presetKey =
      input?.presetId && TTHC_DRIFT_PRESETS[input.presetId] ? input.presetId : null;
    const preset = presetKey ? TTHC_DRIFT_PRESETS[presetKey] : null;
    const codeCheck = validateDvcqgProcedureCode(input?.procedureCode);
    const asOfRaw = String(input?.asOfDate ?? "").trim();
    const dateCheck = validateIsoDate(asOfRaw, true);
    const levelRaw = input?.level === undefined || input?.level === null ? "" : String(input.level).trim();
    const levelValid = TTHC_DRIFT_LEVELS.includes(levelRaw);
    const manualBasesRaw = typeof input?.manualBasesText === "string" ? input.manualBasesText : "";
    const manualParse = parseManualTthcLegalBases(manualBasesRaw);

    const errors = [];
    if (!codeCheck.valid) errors.push(codeCheck.errorCode);
    if (!dateCheck.valid) errors.push("INVALID_AS_OF_DATE");
    if (!levelValid) errors.push("INVALID_LEVEL");
    if (manualParse.truncated) errors.push("TOO_MANY_LEGAL_BASES");

    const emptyCounts = {
      expired: 0,
      partially_repealed: 0,
      amended: 0,
      active: 0,
      not_yet_effective: 0,
    };

    if (errors.length > 0) {
      return {
        valid: false,
        errors,
        truncated: manualParse.truncated,
        manualDistinctCount: manualParse.distinctCount,
        manualMaxAllowed: manualParse.maxAllowed,
        gate: "HOLD",
        hasDriftAlert: true,
        hasVbhnWarning: false,
        liveAuditRecommended: false,
        presetId: presetKey,
        procedureCode: codeCheck.normalized,
        asOfDate: asOfRaw,
        level: levelValid ? levelRaw : "",
        agencyCode: preset && tthcPresetMatchesCode(preset, codeCheck.normalized) ? preset.agencyCode : "",
        fullProcess: preset && tthcPresetMatchesCode(preset, codeCheck.normalized) ? preset.fullProcess : false,
        searchQuery: codeCheck.normalized || "",
        procedureNameVi: preset && tthcPresetMatchesCode(preset, codeCheck.normalized) ? preset.nameVi : "",
        procedureNameEn: preset && tthcPresetMatchesCode(preset, codeCheck.normalized) ? preset.nameEn : "",
        agencyVi: preset && tthcPresetMatchesCode(preset, codeCheck.normalized) ? preset.agencyVi : "",
        agencyEn: preset && tthcPresetMatchesCode(preset, codeCheck.normalized) ? preset.agencyEn : "",
        dvcqgUrl: null,
        severityCounts: emptyCounts,
        unverifiedCount: 0,
        legalBases: [],
        driftedBases: [],
        unverifiedBases: [],
      };
    }

    const dvcqgUrl = buildSanitizedDvcqgDeepLink(codeCheck.normalized);
    const manualEntries = manualParse.entries;
    const useManual = manualEntries.length > 0 || presetKey === "custom_audit";
    const matchesPreset = tthcPresetMatchesCode(preset, codeCheck.normalized);

    const evaluatedBases = [];
    if (useManual) {
      for (const entry of manualEntries) {
        if (entry.matched) {
          const st = evaluateTthcLegalBasisStatus(entry.matched, asOfRaw);
          evaluatedBases.push({
            id: entry.matched.id,
            docNumber: entry.matched.docNumber,
            uri: entry.matched.uri,
            effectiveFrom: entry.matched.effectiveFrom,
            expiredFrom: entry.matched.expiredFrom,
            amendedFrom: entry.matched.amendedFrom,
            partiallyRepealedFrom: entry.matched.partiallyRepealedFrom,
            supersededFrom: entry.matched.supersededFrom || null,
            amendedBy: entry.matched.amendedBy,
            supersededBy: entry.matched.supersededBy,
            supersededByUri: entry.matched.supersededByUri,
            driftRef: entry.matched.driftRef || null,
            titleVi: entry.matched.titleVi,
            titleEn: entry.matched.titleEn,
            noteVi: entry.matched.noteVi,
            noteEn: entry.matched.noteEn,
            status: st.status,
            driftAlert: st.driftAlert,
            driftSeverity: st.driftSeverity,
            isVbhn: st.isVbhn,
          });
        } else {
          evaluatedBases.push({
            id: `custom-${evaluatedBases.length + 1}`,
            docNumber: entry.rawToken,
            uri: null,
            effectiveFrom: null,
            expiredFrom: null,
            amendedFrom: null,
            partiallyRepealedFrom: null,
            supersededFrom: null,
            amendedBy: null,
            supersededBy: null,
            supersededByUri: null,
            driftRef: null,
            titleVi: `Căn cứ nhập thủ công: ${entry.rawToken}`,
            titleEn: `Manual legal basis: ${entry.rawToken}`,
            noteVi: "Chưa nằm trong bộ mẫu offline — chạy GET /v1/law/procedures/{code} hoặc POST /v1/law/effectiveness trên api.dos.ai để xác thực trực tuyến.",
            noteEn: "Not in the offline sample catalog — run GET /v1/law/procedures/{code} or POST /v1/law/effectiveness on api.dos.ai for live verification.",
            status: "unverified",
            driftAlert: false,
            driftSeverity: null,
            isVbhn: Boolean(entry.isVbhn),
          });
        }
      }
    } else if (matchesPreset) {
      for (const spec of preset.basisSpecs) {
        if (spec.citedFrom && asOfRaw < spec.citedFrom) {
          continue;
        }
        const basis = TTHC_DRIFT_BASIS_BY_ID.get(spec.basisId);
        if (!basis) continue;
        const st = evaluateTthcLegalBasisStatus(basis, asOfRaw);
        evaluatedBases.push({
          id: basis.id,
          docNumber: basis.docNumber,
          uri: basis.uri,
          effectiveFrom: basis.effectiveFrom,
          expiredFrom: basis.expiredFrom,
          amendedFrom: basis.amendedFrom,
          partiallyRepealedFrom: basis.partiallyRepealedFrom,
          supersededFrom: basis.supersededFrom || null,
          amendedBy: basis.amendedBy,
          supersededBy: basis.supersededBy,
          supersededByUri: basis.supersededByUri,
          driftRef: basis.driftRef || null,
          titleVi: basis.titleVi,
          titleEn: basis.titleEn,
          noteVi: basis.noteVi,
          noteEn: basis.noteEn,
          status: st.status,
          driftAlert: st.driftAlert,
          driftSeverity: st.driftSeverity,
          isVbhn: st.isVbhn,
        });
      }
    }

    const severityCounts = { ...emptyCounts };
    let unverifiedCount = 0;
    let hasVbhnWarning = false;
    for (const item of evaluatedBases) {
      if (item.isVbhn) hasVbhnWarning = true;
      if (item.status === "unverified") {
        unverifiedCount += 1;
      } else if (Object.prototype.hasOwnProperty.call(severityCounts, item.status)) {
        severityCounts[item.status] += 1;
      }
    }

    const driftedBases = evaluatedBases.filter(
      (item) => (item.driftAlert && item.status !== "unverified") || item.isVbhn
    );
    const unverifiedBases = evaluatedBases.filter((item) => item.status === "unverified");
    const liveAuditRecommended = evaluatedBases.length === 0 || unverifiedCount > 0;
    const hasDriftAlert =
      severityCounts.expired > 0 ||
      severityCounts.partially_repealed > 0 ||
      severityCounts.amended > 0 ||
      severityCounts.not_yet_effective > 0 ||
      hasVbhnWarning;

    let gate = "ALLOW";
    if (severityCounts.expired > 0) {
      gate = "HOLD";
    } else if (
      severityCounts.partially_repealed > 0 ||
      severityCounts.amended > 0 ||
      severityCounts.not_yet_effective > 0 ||
      hasVbhnWarning ||
      liveAuditRecommended
    ) {
      gate = "WARN";
    }

    const searchQuery = matchesPreset ? preset.searchQuery : codeCheck.normalized;

    return {
      valid: true,
      errors: [],
      truncated: false,
      manualDistinctCount: manualParse.distinctCount,
      manualMaxAllowed: manualParse.maxAllowed,
      gate,
      hasDriftAlert,
      hasVbhnWarning,
      liveAuditRecommended,
      presetId: presetKey,
      procedureCode: codeCheck.normalized,
      asOfDate: asOfRaw,
      level: levelRaw,
      agencyCode: matchesPreset ? preset.agencyCode : "",
      fullProcess: matchesPreset ? preset.fullProcess : false,
      searchQuery,
      procedureNameVi: matchesPreset
        ? preset.nameVi
        : `Thủ tục hành chính DVCQG ${codeCheck.normalized}`,
      procedureNameEn: matchesPreset
        ? preset.nameEn
        : `DVCQG Administrative Procedure ${codeCheck.normalized}`,
      agencyVi: matchesPreset
        ? preset.agencyVi
        : "Cổng Dịch vụ công Quốc gia (dichvucong.gov.vn)",
      agencyEn: matchesPreset
        ? preset.agencyEn
        : "Vietnam National Public Service Portal (dichvucong.gov.vn)",
      dvcqgUrl,
      severityCounts,
      unverifiedCount,
      legalBases: evaluatedBases,
      driftedBases,
      unverifiedBases,
    };
  }

  function buildTthcDriftSnippets(evalRes, opts = {}) {
    if (!evalRes || !evalRes.valid) {
      return {
        valid: false,
        baseUrl: "",
        mcpUrl: "",
        snippets: { rest: "", mcp: "", cli: "", webhook: "" },
      };
    }

    const env = opts.env === "beta" ? "beta" : "prod";
    const baseUrl = env === "beta" ? "https://beta-api.dos.ai/v1/law" : "https://api.dos.ai/v1/law";
    const mcpUrl = env === "beta" ? "https://beta-api.dos.ai/mcp/law" : "https://api.dos.ai/mcp/law";
    const q = (val) => `'${escapeShellSingleQuote(String(val))}'`;

    const code = evalRes.procedureCode;
    const asOfDate = evalRes.asOfDate;
    const detailUrl = `${baseUrl}/procedures/${encodeURIComponent(code)}?as_of_date=${encodeURIComponent(asOfDate)}`;

    const searchParams = new URLSearchParams();
    searchParams.set("q", evalRes.searchQuery || code);
    if (evalRes.level) searchParams.set("level", evalRes.level);
    if (evalRes.agencyCode) searchParams.set("agency_code", evalRes.agencyCode);
    if (evalRes.fullProcess) searchParams.set("full_process", "true");
    searchParams.set("page", "1");
    searchParams.set("page_size", "20");
    const searchUrl = `${baseUrl}/procedures?${searchParams.toString()}`;

    const restSnippet = [
      `# 1. REST v1 Procedure Detail & Point-in-Time Legal-Basis Drift: GET ${baseUrl}/procedures/{codeOrSlug}`,
      `curl -sS ${q(detailUrl)} \\`,
      `  -H 'Authorization: Bearer '"$DOS_API_KEY" \\`,
      `  -H 'Accept: application/json'`,
      "",
      `# 2. REST v1 Procedure Search: GET ${baseUrl}/procedures`,
      `curl -sS ${q(searchUrl)} \\`,
      `  -H 'Authorization: Bearer '"$DOS_API_KEY" \\`,
      `  -H 'Accept: application/json'`,
    ].join("\n");

    const getProcedureArgs = {
      code_or_slug: code,
      as_of_date: asOfDate,
    };
    const searchProceduresArgs = {
      q: evalRes.searchQuery || code,
      page: 1,
      page_size: 20,
    };
    if (evalRes.level) searchProceduresArgs.level = evalRes.level;
    if (evalRes.agencyCode) searchProceduresArgs.agency_code = evalRes.agencyCode;
    if (evalRes.fullProcess) searchProceduresArgs.full_process = true;

    const mcpDetailPayload = {
      jsonrpc: "2.0",
      id: "tthc-drift-detail-1",
      method: "tools/call",
      params: {
        name: "get_procedure",
        arguments: getProcedureArgs,
      },
    };
    const mcpSearchPayload = {
      jsonrpc: "2.0",
      id: "tthc-drift-search-1",
      method: "tools/call",
      params: {
        name: "search_procedures",
        arguments: searchProceduresArgs,
      },
    };

    const mcpSnippet = [
      `# 1. Streamable HTTP MCP 2025-03-26: get_procedure (${mcpUrl})`,
      `curl -sS -X POST ${q(mcpUrl)} \\`,
      `  -H 'Authorization: Bearer '"$DOS_API_KEY" \\`,
      `  -H 'Content-Type: application/json' \\`,
      `  -H 'Accept: application/json, text/event-stream' \\`,
      `  -H 'MCP-Protocol-Version: 2025-03-26' \\`,
      `  --data-raw ${q(JSON.stringify(mcpDetailPayload))}`,
      "",
      `# 2. Streamable HTTP MCP 2025-03-26: search_procedures (${mcpUrl})`,
      `curl -sS -X POST ${q(mcpUrl)} \\`,
      `  -H 'Authorization: Bearer '"$DOS_API_KEY" \\`,
      `  -H 'Content-Type: application/json' \\`,
      `  -H 'Accept: application/json, text/event-stream' \\`,
      `  -H 'MCP-Protocol-Version: 2025-03-26' \\`,
      `  --data-raw ${q(JSON.stringify(mcpSearchPayload))}`,
    ].join("\n");

    const cliSearchParts = [
      `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check procedures search ${q(evalRes.searchQuery || code)}`,
    ];
    if (evalRes.level) cliSearchParts.push(`--level ${q(evalRes.level)}`);
    if (evalRes.agencyCode) cliSearchParts.push(`--agency-code ${q(evalRes.agencyCode)}`);
    if (evalRes.fullProcess) cliSearchParts.push("--full-process");
    cliSearchParts.push(`--page 1 --page-size 20 --base-url ${q(baseUrl)} --json`);

    const cliSnippet = [
      `# 1. Offline DVCQG code validation (zero network)`,
      `npx --package @dos.ai/law dos-law-check procedures --validate-code ${q(code)} --json`,
      "",
      `# 2. Live procedure detail & legal-basis drift audit`,
      `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check procedures detail ${q(code)} \\`,
      `  --as-of ${q(asOfDate)} \\`,
      `  --base-url ${q(baseUrl)} \\`,
      `  --json`,
      "",
      `# 3. Live DVCQG procedure search`,
      cliSearchParts.join(" "),
    ].join("\n");

    const resolveActiveSupersededBy = (item) => {
      if (!item.supersededBy) return null;
      if (item.status === "expired" || item.status === "partially_repealed") {
        return item.supersededBy;
      }
      if (item.isVbhn && item.supersededFrom && asOfDate >= item.supersededFrom) {
        return item.supersededBy;
      }
      return null;
    };

    const webhookRequestFields = {
      code_or_slug: code,
      procedure_code: code,
      as_of_date: asOfDate,
      q: evalRes.searchQuery || code,
      ...(evalRes.level ? { level: evalRes.level } : {}),
      ...(evalRes.agencyCode ? { agency_code: evalRes.agencyCode } : {}),
      ...(evalRes.fullProcess ? { full_process: true } : {}),
    };

    const webhookPayload = {
      ...webhookRequestFields,
      workflow_template: "tthc-procedure-drift-alert",
      webhook_endpoints: {
        n8n: "/webhook/dos-mcp-tthc-drift-monitor",
        make: "gateway:CustomWebHook (workflows/make/tthc-procedure-drift-alert.blueprint.json)",
      },
      request: webhookRequestFields,
      audit_summary: {
        gate: evalRes.gate,
        has_drift_alert: evalRes.hasDriftAlert,
        has_vbhn_warning: evalRes.hasVbhnWarning,
        severity_counts: evalRes.severityCounts,
        drifted_legal_bases: evalRes.driftedBases.map((item) => ({
          doc_number: item.docNumber,
          doc_uri: item.uri,
          status: item.status,
          drift_severity: item.driftSeverity,
          superseded_by: resolveActiveSupersededBy(item),
          is_vbhn: item.isVbhn,
        })),
        unverified_legal_bases: (evalRes.unverifiedBases || []).map((item) => ({
          doc_number: item.docNumber,
          status: item.status,
          is_vbhn: item.isVbhn,
        })),
        dvcqg_source_url: evalRes.dvcqgUrl,
        rest_endpoint: detailUrl,
        mcp_endpoint: mcpUrl,
        mcp_tools: ["get_procedure", "search_procedures"],
        human_review_required: true,
      },
      disclaimer: {
        en: I18N.en.tthcDriftDisclaimerBody,
        vi: I18N.vi.tthcDriftDisclaimerBody,
      },
    };
    const webhookSnippet = JSON.stringify(webhookPayload, null, 2);

    return {
      valid: true,
      baseUrl,
      mcpUrl,
      snippets: {
        rest: restSnippet,
        mcp: mcpSnippet,
        cli: cliSnippet,
        webhook: webhookSnippet,
      },
    };
  }

  function applyTthcDriftPreset(presetKey, shouldRender = true) {
    const preset = TTHC_DRIFT_PRESETS[presetKey] || TTHC_DRIFT_PRESETS.enterprise_2002043;
    state.tthcDriftPreset = preset.id;
    state.tthcDriftDirty = false;
    const codeEl = document.getElementById("tthc-drift-code-input");
    const asOfEl = document.getElementById("tthc-drift-as-of-input");
    const levelEl = document.getElementById("tthc-drift-level-select");
    const basesEl = document.getElementById("tthc-drift-bases-input");
    if (codeEl) codeEl.value = preset.procedureCode;
    if (asOfEl) asOfEl.value = preset.asOfDate;
    if (levelEl) levelEl.value = preset.level;
    if (basesEl) basesEl.value = preset.manualBasesText;
    if (shouldRender) {
      renderTthcDriftExplorer();
    }
  }

  function renderTthcDriftExplorer() {
    const codeEl = document.getElementById("tthc-drift-code-input");
    const asOfEl = document.getElementById("tthc-drift-as-of-input");
    const levelEl = document.getElementById("tthc-drift-level-select");
    const envEl = document.getElementById("tthc-drift-env-select");
    const basesEl = document.getElementById("tthc-drift-bases-input");
    const summaryOut = document.getElementById("tthc-drift-summary-output");
    const basesOut = document.getElementById("tthc-drift-bases-output");
    const snippetsOut = document.getElementById("tthc-drift-snippets-output");
    const tabsBarEl = document.getElementById("tthc-drift-snippet-tabs");
    const announcerEl = document.getElementById("tthc-drift-status-announcer");
    if (!codeEl || !asOfEl || !summaryOut || !basesOut || !snippetsOut) {
      return;
    }

    for (const btn of document.querySelectorAll(".tthc-drift-preset-btn")) {
      btn.setAttribute(
        "aria-pressed",
        String(!state.tthcDriftDirty && btn.dataset.tthcDriftPreset === state.tthcDriftPreset)
      );
    }

    const activeTab = TTHC_DRIFT_SNIPPET_TABS.includes(state.tthcDriftSnippetTab)
      ? state.tthcDriftSnippetTab
      : "rest";
    state.tthcDriftSnippetTab = activeTab;
    if (tabsBarEl) {
      for (const tabBtn of tabsBarEl.querySelectorAll('[role="tab"]')) {
        const isSel = tabBtn.dataset.tabKey === activeTab;
        tabBtn.setAttribute("aria-selected", String(isSel));
        tabBtn.setAttribute("tabindex", isSel ? "0" : "-1");
      }
      snippetsOut.setAttribute("aria-labelledby", `tthc-drift-tab-${activeTab}`);
    }

    const evalRes = evaluateTthcDrift({
      presetId: state.tthcDriftPreset,
      procedureCode: codeEl.value,
      asOfDate: asOfEl.value,
      level: levelEl ? levelEl.value : "",
      manualBasesText: basesEl ? basesEl.value : "",
    });

    codeEl.setAttribute(
      "aria-invalid",
      evalRes.errors.includes("MISSING_DVCQG_CODE") || evalRes.errors.includes("INVALID_DVCQG_CODE")
        ? "true"
        : "false"
    );
    asOfEl.setAttribute(
      "aria-invalid",
      evalRes.errors.includes("INVALID_AS_OF_DATE") ? "true" : "false"
    );
    if (levelEl) {
      levelEl.setAttribute(
        "aria-invalid",
        evalRes.errors.includes("INVALID_LEVEL") ? "true" : "false"
      );
    }
    if (basesEl) {
      basesEl.setAttribute(
        "aria-invalid",
        evalRes.errors.includes("TOO_MANY_LEGAL_BASES") ? "true" : "false"
      );
    }

    summaryOut.replaceChildren();
    basesOut.replaceChildren();
    snippetsOut.replaceChildren();

    const langKey = state.lang === "en" ? "en" : "vi";

    if (!evalRes.valid) {
      const errorList = el("ul", { className: "einvoice-checklist" });
      for (const errCode of evalRes.errors) {
        let msg = errCode;
        if (errCode === "MISSING_DVCQG_CODE") {
          msg = t("tthcDriftErrCodeMissing");
        } else if (errCode === "INVALID_DVCQG_CODE") {
          msg = t("tthcDriftErrCodeSyntax");
        } else if (errCode === "INVALID_AS_OF_DATE") {
          msg = t("tthcDriftErrDate");
        } else if (errCode === "INVALID_LEVEL") {
          msg = t("tthcDriftErrLevel");
        } else if (errCode === "TOO_MANY_LEGAL_BASES") {
          msg = t(
            "tthcDriftErrTooManyBases",
            String(evalRes.manualDistinctCount ?? ""),
            String(evalRes.manualMaxAllowed ?? TTHC_DRIFT_MAX_MANUAL_BASES)
          );
        }
        errorList.append(el("li", {}, msg));
      }

      summaryOut.append(
        el(
          "div",
          { className: "tthc-drift-gate-card is-hold", "data-tthc-drift-gate": "HOLD" },
          el(
            "div",
            {},
            el("div", { className: "kv-label" }, t("tthcDriftGateLabel")),
            el("div", { className: "status-banner-title" }, `✕ ${t("tthcDriftErrTitle")}`)
          ),
          el(
            "div",
            { className: "einvoice-gate-badges" },
            el("span", { className: "badge badge-paid" }, "HOLD"),
            ...evalRes.errors.map((code) => el("span", { className: "badge" }, code))
          )
        ),
        errorList
      );
      basesOut.append(el("p", { className: "snippet-note" }, t("tthcDriftSnippetsBlocked")));
      snippetsOut.append(el("p", { className: "snippet-note" }, t("tthcDriftSnippetsBlocked")));
      if (announcerEl) {
        announcerEl.textContent = t("tthcDriftAnnounceError", evalRes.errors.join(", "));
      }
      return;
    }

    const gateTone =
      evalRes.gate === "ALLOW" ? "allow" : evalRes.gate === "WARN" ? "warn" : "hold";
    const gateTitle =
      evalRes.gate === "ALLOW"
        ? `✓ ${t("tthcDriftGateAllowTitle")}`
        : evalRes.gate === "WARN"
          ? `⚠ ${t("tthcDriftGateWarnTitle")}`
          : `✕ ${t("tthcDriftGateHoldTitle")}`;
    const gateBadgeCls =
      evalRes.gate === "ALLOW"
        ? "badge badge-free"
        : evalRes.gate === "WARN"
          ? "badge badge-accent"
          : "badge badge-paid";

    summaryOut.append(
      el(
        "div",
        { className: `tthc-drift-gate-card is-${gateTone}`, "data-tthc-drift-gate": evalRes.gate },
        el(
          "div",
          {},
          el(
            "div",
            { className: "kv-label" },
            `${evalRes.procedureCode} · ${langKey === "en" ? evalRes.procedureNameEn : evalRes.procedureNameVi} · ${evalRes.asOfDate}`
          ),
          el("div", { className: "status-banner-title" }, gateTitle),
          el("div", { className: "field-hint" }, langKey === "en" ? evalRes.agencyEn : evalRes.agencyVi)
        ),
        el(
          "div",
          { className: "einvoice-gate-badges" },
          el("span", { className: gateBadgeCls }, evalRes.gate),
          el(
            "span",
            { className: "badge" },
            evalRes.hasDriftAlert ? "DRIFT" : evalRes.liveAuditRecommended ? "LIVE AUDIT" : "ACTIVE"
          )
        )
      )
    );

    const sevTiles = [
      { key: "expired", cls: "is-expired", label: t("tthcDriftSevExpired"), count: evalRes.severityCounts.expired },
      {
        key: "partially_repealed",
        cls: "is-partially-repealed",
        label: t("tthcDriftSevPartiallyRepealed"),
        count: evalRes.severityCounts.partially_repealed,
      },
      { key: "amended", cls: "is-amended", label: t("tthcDriftSevAmended"), count: evalRes.severityCounts.amended },
      { key: "active", cls: "is-active", label: t("tthcDriftSevActive"), count: evalRes.severityCounts.active },
      {
        key: "not_yet_effective",
        cls: "is-not-yet-effective",
        label: t("tthcDriftSevNotYetEffective"),
        count: evalRes.severityCounts.not_yet_effective,
      },
    ];
    if (evalRes.unverifiedCount > 0) {
      sevTiles.push({
        key: "unverified",
        cls: "is-unverified",
        label: t("tthcDriftSevUnverified"),
        count: evalRes.unverifiedCount,
      });
    }

    const sevGrid = el("div", { className: "tthc-drift-severity-grid" });
    for (const tile of sevTiles) {
      sevGrid.append(
        el(
          "div",
          {
            className: `tthc-drift-severity-tile ${tile.cls}`,
            "data-tthc-severity": tile.key,
          },
          el("span", { className: "tthc-drift-severity-count" }, String(tile.count)),
          el("span", { className: "field-hint" }, tile.label)
        )
      );
    }
    summaryOut.append(sevGrid);

    if (evalRes.hasVbhnWarning) {
      summaryOut.append(
        el(
          "div",
          { className: "tthc-drift-vbhn-banner", role: "note" },
          el("strong", {}, `${t("tthcDriftVbhnTitle")} `),
          el("span", {}, t("tthcDriftVbhnBody"))
        )
      );
    }

    if (evalRes.dvcqgUrl) {
      summaryOut.append(
        el(
          "div",
          { className: "tthc-drift-deeplink-row" },
          el("div", { className: "kv-label" }, t("tthcDriftDeepLinkLabel")),
          el("code", {}, evalRes.dvcqgUrl),
          el(
            "a",
            {
              id: "tthc-drift-dvcqg-link",
              className: "btn",
              href: evalRes.dvcqgUrl,
              target: "_blank",
              rel: "noopener noreferrer",
            },
            t("tthcDriftDeepLinkBtn")
          )
        )
      );
    }

    // Right column: Legal-basis cards
    if (evalRes.legalBases.length === 0) {
      basesOut.append(el("p", { className: "snippet-note" }, t("tthcDriftNoLocalBasesNote")));
    } else {
      const basisList = el("div", { className: "cite-eval-citation-list" });
      for (const basis of evalRes.legalBases) {
        const cardCls =
          basis.status === "expired"
            ? "is-invalid"
            : basis.status === "active" && !basis.isVbhn
              ? "is-valid"
              : "is-warn";
        const badgeCls =
          basis.status === "expired"
            ? "badge badge-paid"
            : basis.status === "active" && !basis.isVbhn
              ? "badge badge-free"
              : "badge badge-accent";
        const badgeText =
          basis.status === "expired"
            ? `✕ ${basis.status}${basis.driftRef ? ` (${basis.driftRef})` : ""}`
            : basis.status === "active"
              ? basis.isVbhn
                ? "⚠ VBHN · active"
                : "✓ active"
              : `⚠ ${basis.status}`;

        const metaChildren = [];
        if (basis.uri) metaChildren.push(el("code", {}, basis.uri));
        if (basis.effectiveFrom) metaChildren.push(el("span", {}, `effective ${basis.effectiveFrom}`));
        if (basis.expiredFrom) {
          const expVerb = evalRes.asOfDate >= basis.expiredFrom ? "expired" : "expires";
          metaChildren.push(el("span", {}, `${expVerb} ${basis.expiredFrom}`));
        }

        const extraLines = [];
        const isSupersededAtDate =
          basis.supersededBy &&
          (basis.status === "expired" ||
            basis.status === "partially_repealed" ||
            (basis.isVbhn && basis.supersededFrom && evalRes.asOfDate >= basis.supersededFrom));
        if (isSupersededAtDate) {
          extraLines.push(
            el("div", { className: "kv-label" }, t("tthcDriftSupersededByLabel", basis.supersededBy))
          );
        } else if (basis.amendedBy && basis.status === "amended") {
          extraLines.push(
            el("div", { className: "kv-label" }, t("tthcDriftAmendedByLabel", basis.amendedBy))
          );
        }

        basisList.append(
          el(
            "div",
            {
              className: `cite-eval-citation-card ${cardCls}`,
              "data-basis-status": basis.status,
              "data-basis-doc": basis.docNumber,
            },
            el(
              "div",
              { className: "cite-eval-citation-head" },
              el("strong", {}, basis.docNumber),
              el("span", { className: badgeCls }, badgeText)
            ),
            el("div", { className: "kv-label" }, langKey === "en" ? basis.titleEn : basis.titleVi),
            metaChildren.length > 0
              ? el("div", { className: "cite-eval-citation-meta" }, ...metaChildren)
              : null,
            ...extraLines,
            el("p", { className: "playbook-risk-text" }, langKey === "en" ? basis.noteEn : basis.noteVi)
          )
        );
      }
      basesOut.append(basisList);
    }

    const env = envEl && envEl.value === "beta" ? "beta" : "prod";
    state.tthcDriftEnv = env;
    const snippetBundle = buildTthcDriftSnippets(evalRes, { env });
    const activeCode = snippetBundle.snippets[activeTab] || "";
    const noteText =
      activeTab === "webhook"
        ? t("tthcDriftSnippetNoteWebhook")
        : env === "beta"
          ? t("tthcDriftSnippetNoteBeta")
          : t("tthcDriftSnippetNoteProd");

    snippetsOut.append(
      el("p", { className: "snippet-note" }, noteText),
      makeCopyableCode(
        `tthc-drift-snippet-code-${activeTab}`,
        activeCode,
        `${t("copyBtn")} ${activeTab}`
      )
    );

    if (announcerEl) {
      announcerEl.textContent = t(
        "tthcDriftAnnounceResult",
        evalRes.procedureCode,
        evalRes.gate,
        evalRes.driftedBases.length
      );
    }
  }

  // --- Interactive Playground 1m: Interactive Regulatory Impact Diff Playground (#regulatory-impact-playground) ---
  const REG_IMPACT_SNIPPET_TABS = Object.freeze(["rest", "mcp", "cli", "sdk"]);
  const REG_IMPACT_ENTITY_TYPES = Object.freeze([
    "sme",
    "hkd",
    "llc",
    "jsc",
    "fdi",
    "individual",
    "other",
  ]);
  const REG_IMPACT_TAX_METHODS = Object.freeze(["", "deduction", "direct", "presumptive"]);
  const REG_IMPACT_BASES = Object.freeze([
    "mapped_obligations",
    "unmapped_text_change",
    "no_change",
  ]);

  function isConsolidatedLegalDocRef(docUri, docNumber) {
    const uri = String(docUri ?? "").trim().toLowerCase();
    if (uri.startsWith("vn/vbhn/")) return true;
    const num = String(docNumber ?? "").trim();
    if (/\bvbhn\b|văn\s+bản\s+hợp\s+nhất|van\s+ban\s+hop\s+nhat/i.test(num)) return true;
    return false;
  }

  function separateOperativeFromConsolidated(diffSummary) {
    const operativeActs = [];
    const consolidatedRefs = [];
    const seenCons = new Set();

    const rawActs = Array.isArray(diffSummary?.operative_amending_acts)
      ? diffSummary.operative_amending_acts
      : [];
    for (const act of rawActs) {
      if (!act || !act.doc_uri) continue;
      if (isConsolidatedLegalDocRef(act.doc_uri, act.doc_number)) {
        const key = String(act.doc_uri).toLowerCase();
        if (!seenCons.has(key)) {
          seenCons.add(key);
          consolidatedRefs.push({
            doc_uri: act.doc_uri,
            doc_number: act.doc_number || null,
            effective_date: act.effective_date || null,
            reclassified_from_operative: true,
          });
        }
      } else {
        operativeActs.push(act);
      }
    }

    if (
      diffSummary?.consolidated_source_doc_uri ||
      diffSummary?.consolidated_source_doc_number
    ) {
      const cUri = diffSummary.consolidated_source_doc_uri || null;
      const cNum = diffSummary.consolidated_source_doc_number || null;
      const key = String(cUri || cNum).toLowerCase();
      if (!seenCons.has(key)) {
        seenCons.add(key);
        consolidatedRefs.push({
          doc_uri: cUri,
          doc_number: cNum,
          effective_date: diffSummary.consolidated_source_effective_date || null,
          reclassified_from_operative: false,
        });
      }
    }

    return { operativeActs, consolidatedRefs };
  }

  const REG_IMPACT_PRESETS = Object.freeze({
    enterprise_545: Object.freeze({
      id: "enterprise_545",
      titleVi: "Đăng ký Doanh nghiệp (#545 · Luật 59/2020→76/2025 & NĐ 01/2021→168/2025)",
      titleEn: "Enterprise Registration (#545 · Law 59/2020→76/2025 & Decree 01/2021→168/2025)",
      targetUri: "vn/nd/2021/01-2021-nd-cp",
      targetUriAliases: Object.freeze([
        "vn/nd/2021/01-2021-nd-cp",
        "vn/nd/2021/01-2021-nd-cp/art-21",
        "vn/luat/2020/59-2020-qh14",
      ]),
      dateA: "2025-06-30",
      dateB: "2025-07-01",
      noChangeWindow: Object.freeze({ dateA: "2025-01-01", dateB: "2025-06-30" }),
      entityProfile: Object.freeze({
        entity_type: "llc",
        industry_code: "6201",
        annual_revenue_vnd: 12000000000,
        employee_count: 35,
        tax_method: "deduction",
      }),
      domains: Object.freeze(["enterprise", "business-registration"]),
      mappedDomains: Object.freeze(["enterprise", "business-registration"]),
      applicableEntityTypes: Object.freeze(["sme", "llc", "jsc", "fdi", "other"]),
      consolidatedRef: Object.freeze({
        doc_number: "05/VBHN-BKHĐT",
        doc_uri: "vn/vbhn/2023/05-vbhn-bkhdt",
        effective_date: "2023-06-01",
      }),
      versionAId: "01950000-0000-7000-8000-000000005451",
      versionBId: "01950000-0000-7000-8000-000000005452",
      cutovers: Object.freeze([
        Object.freeze({
          effectiveDate: "2025-07-01",
          addedHunks: 4,
          deletedHunks: 2,
          replacedHunks: 5,
          operativeActs: Object.freeze([
            Object.freeze({
              doc_uri: "vn/luat/2025/76-2025-qh15",
              doc_number: "76/2025/QH15",
              effective_date: "2025-07-01",
              relation_type: "amends",
              affected_node_uris: Object.freeze([
                "vn/luat/2020/59-2020-qh14/art-17",
                "vn/luat/2020/59-2020-qh14/art-25",
              ]),
            }),
            Object.freeze({
              doc_uri: "vn/nd/2025/168-2025-nd-cp",
              doc_number: "168/2025/NĐ-CP",
              effective_date: "2025-07-01",
              relation_type: "replaces",
              affected_node_uris: Object.freeze(["vn/nd/2021/01-2021-nd-cp"]),
            }),
            Object.freeze({
              doc_uri: "vn/tt/2025/68-2025-tt-btc",
              doc_number: "68/2025/TT-BTC",
              effective_date: "2025-07-01",
              relation_type: "replaces",
              affected_node_uris: Object.freeze(["vn/tt/2021/01-2021-tt-bkhdt"]),
            }),
          ]),
          addedObligations: Object.freeze([
            Object.freeze({
              rule_id: "01950000-0000-7000-8000-000000010545",
              rule_code: "ENT_BENEFICIAL_OWNERSHIP_2025",
              domain: "enterprise",
              titleVi: "Kê khai & lưu giữ danh sách chủ sở hữu hưởng lợi khi đăng ký / thay đổi nội dung đăng ký doanh nghiệp (Luật 76/2025/QH15 & NĐ 168/2025/NĐ-CP)",
              titleEn: "Declare and maintain Beneficial Ownership register upon incorporation or corporate changes (Law 76/2025/QH15 & Decree 168/2025/ND-CP)",
              due_date: "2025-07-01",
              status: "human_approved",
              source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000005452"]),
              details_jsonb: Object.freeze({
                operative_basis: "76/2025/QH15 & 168/2025/NĐ-CP",
                drift_ref: "#545",
              }),
            }),
          ]),
          modifiedObligations: Object.freeze([
            Object.freeze({
              rule_code: "ENT_REG_DOSSIER_2025",
              domain: "business-registration",
              titleVi: "Bộ hồ sơ & biểu mẫu đăng ký thành lập / thay đổi doanh nghiệp",
              titleEn: "Enterprise incorporation & corporate change registration dossier and statutory forms",
              before: Object.freeze({
                rule_id: "01950000-0000-7000-8000-000000010546",
                rule_code: "ENT_REG_DOSSIER_2025",
                domain: "business-registration",
                title: "Nộp hồ sơ theo Nghị định 01/2021/NĐ-CP và mẫu Thông tư 01/2021/TT-BKHĐT",
                due_date: null,
                status: "human_approved",
                source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000005451"]),
                details_jsonb: Object.freeze({
                  decree: "01/2021/NĐ-CP",
                  forms_circular: "01/2021/TT-BKHĐT",
                }),
              }),
              after: Object.freeze({
                rule_id: "01950000-0000-7000-8000-000000010547",
                rule_code: "ENT_REG_DOSSIER_2025",
                domain: "business-registration",
                title: "Nộp hồ sơ theo Nghị định 168/2025/NĐ-CP và mẫu Thông tư 68/2025/TT-BTC",
                due_date: "2025-07-01",
                status: "human_approved",
                source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000005452"]),
                details_jsonb: Object.freeze({
                  decree: "168/2025/NĐ-CP",
                  forms_circular: "68/2025/TT-BTC",
                }),
              }),
              changed_fields: Object.freeze(["details_jsonb.decree", "details_jsonb.forms_circular", "title"]),
              changeSummaryVi:
                "Nghị định 01/2021/NĐ-CP hết hiệu lực từ 01/07/2025 (#545), thay thế hoàn toàn bởi Nghị định 168/2025/NĐ-CP và bộ biểu mẫu Thông tư 68/2025/TT-BTC.",
              changeSummaryEn:
                "Decree 01/2021/ND-CP expired on 2025-07-01 (#545) and is superseded by Decree 168/2025/ND-CP and Circular 68/2025/TT-BTC registration forms.",
            }),
          ]),
          removedObligations: Object.freeze([
            Object.freeze({
              rule_id: "01950000-0000-7000-8000-000000010548",
              rule_code: "ENT_LEGACY_DEC01_FORM",
              domain: "business-registration",
              titleVi: "Nộp phụ lục giấy mẫu cũ theo Nghị định 01/2021/NĐ-CP (đã bãi bỏ từ 01/07/2025)",
              titleEn: "Legacy Decree 01/2021/ND-CP paper registration appendix (repealed 2025-07-01)",
              due_date: null,
              status: "human_approved",
              source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000005451"]),
              details_jsonb: Object.freeze({
                repealed_by: "168/2025/NĐ-CP",
              }),
            }),
          ]),
          actionItemsVi: Object.freeze([
            "Cập nhật toàn bộ biểu mẫu hồ sơ đăng ký doanh nghiệp sang Thông tư 68/2025/TT-BTC và viện dẫn Nghị định 168/2025/NĐ-CP (bỏ viện dẫn NĐ 01/2021/NĐ-CP).",
            "Lập sổ theo dõi chủ sở hữu hưởng lợi (Beneficial Owner) theo Luật 76/2025/QH15 để sẵn sàng kê khai bổ sung khi thay đổi ĐKKD.",
          ]),
          actionItemsEn: Object.freeze([
            "Migrate corporate registration templates from Decree 01/2021/ND-CP to Decree 168/2025/ND-CP and Circular 68/2025/TT-BTC.",
            "Prepare the Beneficial Ownership register mandated by Law 76/2025/QH15 prior to the next business-registration amendment filing.",
          ]),
          transitionNotesVi: Object.freeze([
            "Mốc #545 (2025-07-01): Luật 76/2025/QH15 sửa đổi Luật Doanh nghiệp 59/2020/QH14 đồng thời Nghị định 168/2025/NĐ-CP thay thế hoàn toàn Nghị định 01/2021/NĐ-CP.",
          ]),
          transitionNotesEn: Object.freeze([
            "#545 Cutover (2025-07-01): Law 76/2025/QH15 amends Law 59/2020/QH14 while Decree 168/2025/ND-CP fully supersedes Decree 01/2021/ND-CP.",
          ]),
        }),
      ]),
    }),
    vat_cashless_5m: Object.freeze({
      id: "vat_cashless_5m",
      titleVi: "Thuế GTGT & Ngưỡng Không dùng tiền mặt 5M VND (Luật 13/2008 → 48/2024/QH15)",
      titleEn: "VAT & 5M VND Cashless Threshold (Law 13/2008 → Law 48/2024/QH15)",
      targetUri: "vn/luat/2008/13-2008-qh12/art-12/cl-2",
      targetUriAliases: Object.freeze([
        "vn/luat/2008/13-2008-qh12/art-12/cl-2",
        "vn/luat/2008/13-2008-qh12",
        "vn/luat/2024/48-2024-qh15",
      ]),
      dateA: "2025-06-30",
      dateB: "2025-07-01",
      noChangeWindow: Object.freeze({ dateA: "2025-01-01", dateB: "2025-06-30" }),
      entityProfile: Object.freeze({
        entity_type: "sme",
        industry_code: "4711",
        annual_revenue_vnd: 18000000000,
        employee_count: 25,
        tax_method: "deduction",
      }),
      domains: Object.freeze(["tax", "vat"]),
      mappedDomains: Object.freeze(["tax", "vat"]),
      applicableEntityTypes: Object.freeze(["sme", "llc", "jsc", "fdi", "hkd", "other"]),
      consolidatedRef: Object.freeze({
        doc_number: "01/VBHN-VPQH",
        doc_uri: "vn/vbhn/2016/01-vbhn-vpqh",
        effective_date: "2016-04-28",
      }),
      versionAId: "01950000-0000-7000-8000-000000004801",
      versionBId: "01950000-0000-7000-8000-000000004802",
      cutovers: Object.freeze([
        Object.freeze({
          effectiveDate: "2025-07-01",
          addedHunks: 3,
          deletedHunks: 1,
          replacedHunks: 3,
          operativeActs: Object.freeze([
            Object.freeze({
              doc_uri: "vn/luat/2024/48-2024-qh15",
              doc_number: "48/2024/QH15",
              effective_date: "2025-07-01",
              relation_type: "replaces",
              affected_node_uris: Object.freeze(["vn/luat/2008/13-2008-qh12/art-12/cl-2"]),
            }),
            Object.freeze({
              doc_uri: "vn/nd/2025/181-2025-nd-cp",
              doc_number: "181/2025/NĐ-CP",
              effective_date: "2025-07-01",
              relation_type: "implements",
              affected_node_uris: Object.freeze(["vn/luat/2024/48-2024-qh15/art-14/cl-2"]),
            }),
          ]),
          addedObligations: Object.freeze([
            Object.freeze({
              rule_id: "01950000-0000-7000-8000-000000014801",
              rule_code: "VAT_5M_VOUCHER_AUDIT_2025",
              domain: "vat",
              titleVi: "Lưu trữ chứng từ thanh toán không dùng tiền mặt bắt buộc cho mọi hóa đơn đầu vào từ 5.000.000 VND trở lên",
              titleEn: "Archive mandatory non-cash payment vouchers for every input VAT invoice >= 5,000,000 VND",
              due_date: "2025-07-01",
              status: "human_approved",
              source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000004802"]),
              details_jsonb: Object.freeze({
                threshold_vnd: 5000000,
                operative_basis: "48/2024/QH15 & 181/2025/NĐ-CP",
              }),
            }),
          ]),
          modifiedObligations: Object.freeze([
            Object.freeze({
              rule_code: "VAT_CASHLESS_DEDUCTION_THRESHOLD",
              domain: "tax",
              titleVi: "Ngưỡng chứng từ thanh toán không dùng tiền mặt để khấu trừ thuế GTGT đầu vào",
              titleEn: "Cashless payment proof threshold for input VAT deduction",
              before: Object.freeze({
                rule_id: "01950000-0000-7000-8000-000000014802",
                rule_code: "VAT_CASHLESS_DEDUCTION_THRESHOLD",
                domain: "tax",
                title: "Ngưỡng thanh toán không dùng tiền mặt >= 20.000.000 VND (Luật 13/2008/QH12)",
                due_date: null,
                status: "human_approved",
                source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000004801"]),
                details_jsonb: Object.freeze({ threshold_vnd: 20000000, law: "13/2008/QH12" }),
              }),
              after: Object.freeze({
                rule_id: "01950000-0000-7000-8000-000000014803",
                rule_code: "VAT_CASHLESS_DEDUCTION_THRESHOLD",
                domain: "tax",
                title: "Ngưỡng thanh toán không dùng tiền mặt >= 5.000.000 VND (Luật 48/2024/QH15 & NĐ 181/2025/NĐ-CP)",
                due_date: "2025-07-01",
                status: "human_approved",
                source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000004802"]),
                details_jsonb: Object.freeze({ threshold_vnd: 5000000, law: "48/2024/QH15" }),
              }),
              changed_fields: Object.freeze(["details_jsonb.threshold_vnd", "details_jsonb.law", "title"]),
              changeSummaryVi:
                "Giảm ngưỡng chứng từ thanh toán không dùng tiền mặt để khấu trừ thuế GTGT từ 20.000.000 VND xuống 5.000.000 VND từ 01/07/2025.",
              changeSummaryEn:
                "Lowers mandatory non-cash payment proof threshold for input VAT deduction from 20,000,000 VND to 5,000,000 VND effective 2025-07-01.",
            }),
          ]),
          removedObligations: Object.freeze([
            Object.freeze({
              rule_id: "01950000-0000-7000-8000-000000014804",
              rule_code: "VAT_20M_CASH_SAFE_HARBOR",
              domain: "vat",
              titleVi: "Miễn chứng từ chuyển khoản cho hóa đơn đầu vào bằng tiền mặt từ 5 đến dưới 20 triệu VND (hết hiệu lực từ 01/07/2025)",
              titleEn: "Cash-invoice input VAT deduction safe harbor between 5M and <20M VND (expired 2025-07-01)",
              due_date: null,
              status: "human_approved",
              source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000004801"]),
              details_jsonb: Object.freeze({ superseded_by: "48/2024/QH15" }),
            }),
          ]),
          actionItemsVi: Object.freeze([
            "Cấu hình quy tắc chặn hạch toán tiền mặt (AP HOLD) trong ERP cho mọi hóa đơn đầu vào từ 5.000.000 VND trở lên kể từ ngày 01/07/2025.",
            "Rà soát quy chế tạm ứng, hoàn ứng nhân viên và hợp đồng nhà cung cấp để yêu cầu chuyển khoản ngân hàng từ mốc 5 triệu VND.",
          ]),
          actionItemsEn: Object.freeze([
            "Enforce ERP accounts-payable HOLD rules blocking cash settlements >= 5,000,000 VND from 2025-07-01.",
            "Update employee expense reimbursement and vendor settlement policies to mandate bank transfer from 5M VND.",
          ]),
          transitionNotesVi: Object.freeze([
            "Luật Thuế GTGT 48/2024/QH15 thay thế Luật 13/2008/QH12 từ 01/07/2025; Nghị định 181/2025/NĐ-CP quy định chi tiết mức 5 triệu VND đã bao gồm thuế GTGT.",
          ]),
          transitionNotesEn: Object.freeze([
            "VAT Law 48/2024/QH15 replaces Law 13/2008/QH12 on 2025-07-01; Decree 181/2025/ND-CP details the 5,000,000 VND VAT-inclusive cashless requirement.",
          ]),
        }),
      ]),
    }),
    social_insurance_bhxh: Object.freeze({
      id: "social_insurance_bhxh",
      titleVi: "Bảo hiểm xã hội BHXH (Luật 58/2014/QH13 → Luật 41/2024/QH15)",
      titleEn: "Social Insurance BHXH Expansion (Law 58/2014/QH13 → Law 41/2024/QH15)",
      targetUri: "vn/luat/2014/58-2014-qh13/art-2/cl-1",
      targetUriAliases: Object.freeze([
        "vn/luat/2014/58-2014-qh13/art-2/cl-1",
        "vn/luat/2014/58-2014-qh13",
        "vn/luat/2024/41-2024-qh15",
      ]),
      dateA: "2025-06-30",
      dateB: "2025-07-01",
      noChangeWindow: Object.freeze({ dateA: "2025-01-01", dateB: "2025-06-30" }),
      entityProfile: Object.freeze({
        entity_type: "sme",
        industry_code: "6201",
        annual_revenue_vnd: 8000000000,
        employee_count: 18,
        tax_method: "deduction",
      }),
      domains: Object.freeze(["labor", "social-insurance"]),
      mappedDomains: Object.freeze(["labor", "social-insurance"]),
      applicableEntityTypes: Object.freeze(["sme", "llc", "jsc", "fdi", "hkd", "other"]),
      consolidatedRef: Object.freeze({
        doc_number: "14/VBHN-VPQH",
        doc_uri: "vn/vbhn/2020/14-vbhn-vpqh",
        effective_date: "2020-07-15",
      }),
      versionAId: "01950000-0000-7000-8000-000000004101",
      versionBId: "01950000-0000-7000-8000-000000004102",
      cutovers: Object.freeze([
        Object.freeze({
          effectiveDate: "2025-07-01",
          addedHunks: 5,
          deletedHunks: 1,
          replacedHunks: 4,
          operativeActs: Object.freeze([
            Object.freeze({
              doc_uri: "vn/luat/2024/41-2024-qh15",
              doc_number: "41/2024/QH15",
              effective_date: "2025-07-01",
              relation_type: "replaces",
              affected_node_uris: Object.freeze(["vn/luat/2014/58-2014-qh13/art-2/cl-1"]),
            }),
          ]),
          addedObligations: Object.freeze([
            Object.freeze({
              rule_id: "01950000-0000-7000-8000-000000014101",
              rule_code: "BHXH_PART_TIME_MANDATORY_2025",
              domain: "social-insurance",
              titleVi: "Đóng BHXH bắt buộc cho người lao động làm việc không trọn thời gian (part-time) có tiền lương tháng >= mức tham chiếu tối thiểu",
              titleEn: "Enroll part-time employees earning >= statutory reference salary floor into compulsory BHXH",
              due_date: "2025-07-01",
              status: "human_approved",
              source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000004102"]),
              details_jsonb: Object.freeze({
                law: "41/2024/QH15",
                article: "Điều 2 Khoản 1",
              }),
            }),
            Object.freeze({
              rule_id: "01950000-0000-7000-8000-000000014102",
              rule_code: "BHXH_MANAGER_AND_HKD_OWNER_2025",
              domain: "labor",
              titleVi: "Mở rộng BHXH bắt buộc cho người quản lý doanh nghiệp không hưởng tiền lương và chủ hộ kinh doanh có ĐKKD",
              titleEn: "Expand compulsory BHXH coverage to non-salaried enterprise managers and registered household business (HKD) owners",
              due_date: "2025-07-01",
              status: "human_approved",
              source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000004102"]),
              details_jsonb: Object.freeze({
                covered_groups: ["non_salaried_managers", "registered_hkd_owners"],
              }),
            }),
          ]),
          modifiedObligations: Object.freeze([
            Object.freeze({
              rule_code: "BHXH_PENSION_YEARS_AND_REF_LEVEL",
              domain: "social-insurance",
              titleVi: "Điều kiện số năm đóng BHXH hưởng lương hưu & căn cứ mức tham chiếu",
              titleEn: "Minimum BHXH contribution years for pension & reference salary base",
              before: Object.freeze({
                rule_id: "01950000-0000-7000-8000-000000014103",
                rule_code: "BHXH_PENSION_YEARS_AND_REF_LEVEL",
                domain: "social-insurance",
                title: "Đủ 20 năm đóng BHXH; trần đóng theo mức lương cơ sở (Luật 58/2014/QH13)",
                due_date: null,
                status: "human_approved",
                source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000004101"]),
                details_jsonb: Object.freeze({ min_pension_years: 20, salary_base: "muc_luong_co_so" }),
              }),
              after: Object.freeze({
                rule_id: "01950000-0000-7000-8000-000000014104",
                rule_code: "BHXH_PENSION_YEARS_AND_REF_LEVEL",
                domain: "social-insurance",
                title: "Giảm xuống tối thiểu 15 năm đóng BHXH; chuyển sang mức tham chiếu (Luật 41/2024/QH15)",
                due_date: "2025-07-01",
                status: "human_approved",
                source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000004102"]),
                details_jsonb: Object.freeze({ min_pension_years: 15, salary_base: "muc_tham_chieu" }),
              }),
              changed_fields: Object.freeze(["details_jsonb.min_pension_years", "details_jsonb.salary_base", "title"]),
              changeSummaryVi:
                "Giảm số năm đóng BHXH tối thiểu hưởng lương hưu từ 20 xuống 15 năm và thay mức lương cơ sở bằng mức tham chiếu từ 01/07/2025.",
              changeSummaryEn:
                "Reduces minimum BHXH contribution years for pension eligibility from 20 to 15 years and transitions to the statutory reference level on 2025-07-01.",
            }),
          ]),
          removedObligations: Object.freeze([
            Object.freeze({
              rule_id: "01950000-0000-7000-8000-000000014105",
              rule_code: "BHXH_PARTTIME_MANAGER_EXEMPTION",
              domain: "labor",
              titleVi: "Miễn tham gia BHXH bắt buộc đối với hợp đồng bán thời gian & người quản lý doanh nghiệp không hưởng lương (hết hiệu lực từ 01/07/2025)",
              titleEn: "Blanket compulsory BHXH exemption for part-time workers and non-salaried corporate managers (repealed 2025-07-01)",
              due_date: null,
              status: "human_approved",
              source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000004101"]),
              details_jsonb: Object.freeze({ superseded_by: "41/2024/QH15" }),
            }),
          ]),
          actionItemsVi: Object.freeze([
            "Rà soát toàn bộ hợp đồng part-time, cộng tác viên có yếu tố quan hệ lao động và người quản lý doanh nghiệp không hưởng lương trước kỳ kê khai tháng 07/2025.",
            "Cập nhật công thức bảng lương và dự toán chi phí BHXH doanh nghiệp theo Luật BHXH 41/2024/QH15.",
          ]),
          actionItemsEn: Object.freeze([
            "Audit part-time labor contracts, substance-over-form contractor engagements, and non-salaried corporate officers ahead of July 2025 payroll.",
            "Update payroll formulas and employer social-insurance budget forecasts under Law 41/2024/QH15.",
          ]),
          transitionNotesVi: Object.freeze([
            "Luật Bảo hiểm xã hội 41/2024/QH15 thay thế Luật 58/2014/QH13 từ 01/07/2025, mở rộng diện tham gia BHXH bắt buộc và bổ sung chế tài chậm đóng / trốn đóng.",
          ]),
          transitionNotesEn: Object.freeze([
            "Social Insurance Law 41/2024/QH15 supersedes Law 58/2014/QH13 on 2025-07-01, expanding compulsory BHXH scope and formalizing late-payment/evasion sanctions.",
          ]),
        }),
      ]),
    }),
    einvoice_decree_254: Object.freeze({
      id: "einvoice_decree_254",
      titleVi: "Chuyển tiếp Hóa đơn Điện tử 2026-07-01 (NĐ 123/2020 & 70/2025 → NĐ 254/2026/NĐ-CP)",
      titleEn: "E-Invoice Decree Cutover 2026-07-01 (Decree 123/2020 & 70/2025 → Decree 254/2026/ND-CP)",
      targetUri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      targetUriAliases: Object.freeze([
        "vn/nd/2020/123-nd-cp/art-10/cl-2",
        "vn/nd/2020/123-nd-cp",
        "vn/nd/2025/70-nd-cp",
        "vn/nd/2026/254-nd-cp",
      ]),
      dateA: "2026-06-30",
      dateB: "2026-07-01",
      noChangeWindow: Object.freeze({ dateA: "2026-01-01", dateB: "2026-06-30" }),
      entityProfile: Object.freeze({
        entity_type: "sme",
        industry_code: "4711",
        annual_revenue_vnd: 5000000000,
        employee_count: 25,
        tax_method: "deduction",
      }),
      domains: Object.freeze(["tax", "e-invoices"]),
      mappedDomains: Object.freeze(["tax", "e-invoices"]),
      applicableEntityTypes: Object.freeze(["sme", "llc", "jsc", "fdi", "hkd", "other"]),
      consolidatedRef: Object.freeze({
        doc_number: "12/VBHN-BTC",
        doc_uri: "vn/vbhn/2025/12-vbhn-btc",
        effective_date: "2025-08-01",
      }),
      versionAId: "01950000-0000-7000-8000-000000002541",
      versionBId: "01950000-0000-7000-8000-000000002542",
      cutovers: Object.freeze([
        Object.freeze({
          effectiveDate: "2025-06-01",
          addedHunks: 2,
          deletedHunks: 0,
          replacedHunks: 2,
          operativeActs: Object.freeze([
            Object.freeze({
              doc_uri: "vn/nd/2025/70-nd-cp",
              doc_number: "70/2025/NĐ-CP",
              effective_date: "2025-06-01",
              relation_type: "amends",
              affected_node_uris: Object.freeze(["vn/nd/2020/123-nd-cp/art-10/cl-2"]),
            }),
          ]),
          addedObligations: Object.freeze([
            Object.freeze({
              rule_id: "01950000-0000-7000-8000-000000012540",
              rule_code: "EINVOICE_POS_SYNC_DEC70_2025",
              domain: "e-invoices",
              titleVi: "Áp dụng hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu cơ quan thuế (NĐ 70/2025/NĐ-CP)",
              titleEn: "Adopt POS cash-register e-invoices linked directly to tax-authority data transfer (Decree 70/2025/ND-CP)",
              due_date: "2025-06-01",
              status: "human_approved",
              source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000002541"]),
              details_jsonb: Object.freeze({ decree: "70/2025/NĐ-CP" }),
            }),
          ]),
          modifiedObligations: Object.freeze([]),
          removedObligations: Object.freeze([]),
          actionItemsVi: Object.freeze([
            "Cập nhật cấu trúc dữ liệu hóa đơn điện tử và quy trình điều chỉnh/thay thế theo Nghị định 70/2025/NĐ-CP từ 01/06/2025.",
          ]),
          actionItemsEn: Object.freeze([
            "Update e-invoice payload schemas and adjustment/replacement procedures under Decree 70/2025/ND-CP effective 2025-06-01.",
          ]),
          transitionNotesVi: Object.freeze([
            "Nghị định 70/2025/NĐ-CP sửa đổi, bổ sung Nghị định 123/2020/NĐ-CP có hiệu lực từ 01/06/2025.",
          ]),
          transitionNotesEn: Object.freeze([
            "Decree 70/2025/ND-CP amending Decree 123/2020/ND-CP took effect on 2025-06-01.",
          ]),
        }),
        Object.freeze({
          effectiveDate: "2026-07-01",
          addedHunks: 4,
          deletedHunks: 2,
          replacedHunks: 4,
          operativeActs: Object.freeze([
            Object.freeze({
              doc_uri: "vn/nd/2026/254-nd-cp",
              doc_number: "254/2026/NĐ-CP",
              effective_date: "2026-07-01",
              relation_type: "replaces",
              affected_node_uris: Object.freeze([
                "vn/nd/2020/123-nd-cp/art-10/cl-2",
                "vn/nd/2025/70-nd-cp",
              ]),
            }),
          ]),
          addedObligations: Object.freeze([
            Object.freeze({
              rule_id: "01950000-0000-7000-8000-000000012541",
              rule_code: "EINVOICE_DEC254_CUTOVER_2026",
              domain: "e-invoices",
              titleVi: "Chuyển đổi hoàn toàn chuẩn XML, ký số & quy trình truyền nhận hóa đơn điện tử theo Nghị định 254/2026/NĐ-CP",
              titleEn: "Cut over XML invoice schemas, digital signing, and tax-authority transmission workflows to Decree 254/2026/ND-CP",
              due_date: "2026-07-01",
              status: "human_approved",
              source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000002542"]),
              details_jsonb: Object.freeze({
                operative_basis: "254/2026/NĐ-CP",
                supersedes: ["123/2020/NĐ-CP", "70/2025/NĐ-CP"],
              }),
            }),
          ]),
          modifiedObligations: Object.freeze([
            Object.freeze({
              rule_code: "EINVOICE_SCHEMA_AND_TRANSMISSION",
              domain: "tax",
              titleVi: "Nghị định điều chỉnh nội dung bắt buộc, thời điểm lập & truyền dữ liệu hóa đơn điện tử",
              titleEn: "Governing decree for mandatory e-invoice fields, issuance timing, and tax transmission",
              before: Object.freeze({
                rule_id: "01950000-0000-7000-8000-000000012542",
                rule_code: "EINVOICE_SCHEMA_AND_TRANSMISSION",
                domain: "tax",
                title: "Áp dụng Nghị định 123/2020/NĐ-CP (sửa đổi bởi Nghị định 70/2025/NĐ-CP)",
                due_date: null,
                status: "human_approved",
                source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000002541"]),
                details_jsonb: Object.freeze({
                  governing_decree: "123/2020/NĐ-CP + 70/2025/NĐ-CP",
                }),
              }),
              after: Object.freeze({
                rule_id: "01950000-0000-7000-8000-000000012543",
                rule_code: "EINVOICE_SCHEMA_AND_TRANSMISSION",
                domain: "tax",
                title: "Thay thế hoàn toàn bằng Nghị định 254/2026/NĐ-CP từ 01/07/2026",
                due_date: "2026-07-01",
                status: "human_approved",
                source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000002542"]),
                details_jsonb: Object.freeze({
                  governing_decree: "254/2026/NĐ-CP",
                }),
              }),
              changed_fields: Object.freeze(["details_jsonb.governing_decree", "title"]),
              changeSummaryVi:
                "Nghị định 254/2026/NĐ-CP có hiệu lực từ 01/07/2026 thay thế toàn bộ Nghị định 123/2020/NĐ-CP và Nghị định 70/2025/NĐ-CP.",
              changeSummaryEn:
                "Decree 254/2026/ND-CP takes effect on 2026-07-01, superseding both Decree 123/2020/ND-CP and Decree 70/2025/ND-CP.",
            }),
          ]),
          removedObligations: Object.freeze([
            Object.freeze({
              rule_id: "01950000-0000-7000-8000-000000012544",
              rule_code: "EINVOICE_DEC123_LEGACY_TEMPLATE",
              domain: "e-invoices",
              titleVi: "Phát hành hóa đơn điện tử theo mẫu cũ Nghị định 123/2020/NĐ-CP & 70/2025/NĐ-CP (hết hiệu lực từ 01/07/2026)",
              titleEn: "Legacy Decree 123/2020/ND-CP & 70/2025/ND-CP e-invoice templates (superseded 2026-07-01)",
              due_date: null,
              status: "human_approved",
              source_version_ids: Object.freeze(["01950000-0000-7000-8000-000000002541"]),
              details_jsonb: Object.freeze({ superseded_by: "254/2026/NĐ-CP" }),
            }),
          ]),
          actionItemsVi: Object.freeze([
            "Kiểm thử nâng cấp nhà cung cấp hóa đơn điện tử (MISA meInvoice, VNPT, Viettel...) và ánh xạ ERP sang Nghị định 254/2026/NĐ-CP trước ngày 01/07/2026.",
            "Cập nhật kiểm tra căn cứ pháp lý hóa đơn đầu vào, tuyệt đối không trích dẫn VBHN (12/VBHN-BTC) như văn bản sửa đổi có hiệu lực.",
          ]),
          actionItemsEn: Object.freeze([
            "Test e-invoice provider upgrades (MISA meInvoice, VNPT, Viettel) and ERP XML mappings for Decree 254/2026/ND-CP ahead of 2026-07-01.",
            "Update incoming-invoice validation rules and keep consolidated VBHN references (12/VBHN-BTC) strictly separate from operative amending decrees.",
          ]),
          transitionNotesVi: Object.freeze([
            "Mốc 2026-07-01: Nghị định 254/2026/NĐ-CP thay thế đồng thời Nghị định 123/2020/NĐ-CP và Nghị định 70/2025/NĐ-CP.",
          ]),
          transitionNotesEn: Object.freeze([
            "2026-07-01 Cutover: Decree 254/2026/ND-CP supersedes both Decree 123/2020/ND-CP and Decree 70/2025/ND-CP.",
          ]),
        }),
      ]),
    }),
  });

  function resolveRegImpactPresetForUri(targetUri, preferredPresetId) {
    const lower = String(targetUri ?? "").trim().toLowerCase();
    if (
      preferredPresetId &&
      REG_IMPACT_PRESETS[preferredPresetId] &&
      REG_IMPACT_PRESETS[preferredPresetId].targetUriAliases.includes(lower)
    ) {
      return REG_IMPACT_PRESETS[preferredPresetId];
    }
    for (const preset of Object.values(REG_IMPACT_PRESETS)) {
      if (preset.targetUriAliases.includes(lower)) {
        return preset;
      }
    }
    return null;
  }

  function parseRegImpactDomains(rawDomains) {
    if (Array.isArray(rawDomains)) {
      return rawDomains.map((d) => String(d).trim()).filter(Boolean).slice(0, 20);
    }
    const str = String(rawDomains ?? "").trim();
    if (!str) return [];
    return str
      .split(/[,\s]+/)
      .map((d) => d.trim())
      .filter(Boolean)
      .slice(0, 20);
  }

  function buildRegulatoryImpactRequestPayload(evalRes) {
    if (!evalRes || !evalRes.valid) return null;
    const isNodeUri = evalRes.uriSegmentsCount > 4;
    const entityProfile = {
      entity_type: evalRes.entityType,
    };
    if (evalRes.industryCode) entityProfile.industry_code = evalRes.industryCode;
    if (typeof evalRes.annualRevenueVnd === "number" && Number.isFinite(evalRes.annualRevenueVnd)) {
      entityProfile.annual_revenue_vnd = evalRes.annualRevenueVnd;
    }
    if (Number.isInteger(evalRes.employeeCount) && evalRes.employeeCount >= 0) {
      entityProfile.employee_count = evalRes.employeeCount;
    }
    if (evalRes.taxMethod) entityProfile.tax_method = evalRes.taxMethod;

    const payload = {
      ...(isNodeUri ? { node_uri: evalRes.targetUri } : { doc_uri: evalRes.targetUri }),
      date_a: evalRes.dateA,
      date_b: evalRes.dateB,
      entity_profile: entityProfile,
    };
    if (Array.isArray(evalRes.domains) && evalRes.domains.length > 0) {
      payload.domains = evalRes.domains;
    }
    // Strictly never emit tenant_org_id (server-bound from authenticated API key / OAuth 2.1).
    return payload;
  }

  function evaluateRegulatoryImpact(input, langKey = "vi") {
    const rawUri = String(input?.targetUri ?? "").trim();
    const uriCheck = parseAndValidateCanonicalUri(rawUri);
    const dateARaw = String(input?.dateA ?? "").trim();
    const dateBRaw = String(input?.dateB ?? "").trim();
    const dateACheck = validateIsoDate(dateARaw, true);
    const dateBCheck = validateIsoDate(dateBRaw, true);
    const entityTypeRaw = String(input?.entityType ?? "sme").trim();
    const taxMethodRaw = input?.taxMethod === undefined || input?.taxMethod === null
      ? ""
      : String(input.taxMethod).trim();
    const domains = parseRegImpactDomains(input?.domains);

    const errors = [];
    if (!uriCheck.valid) errors.push("INVALID_TARGET_URI");
    if (!dateACheck.valid) errors.push("INVALID_DATE_A");
    if (!dateBCheck.valid) errors.push("INVALID_DATE_B");
    if (dateACheck.valid && dateBCheck.valid && dateARaw > dateBRaw) {
      errors.push("DATE_RANGE_INVERTED");
    }
    if (!REG_IMPACT_ENTITY_TYPES.includes(entityTypeRaw)) {
      errors.push("INVALID_ENTITY_TYPE");
    }
    if (!REG_IMPACT_TAX_METHODS.includes(taxMethodRaw)) {
      errors.push("INVALID_TAX_METHOD");
    }

    if (errors.length > 0) {
      return {
        valid: false,
        errors,
        targetUri: rawUri,
        uriSegmentsCount: 0,
        dateA: dateARaw,
        dateB: dateBRaw,
        entityType: entityTypeRaw,
        taxMethod: taxMethodRaw,
        domains,
        targetIsVbhn: isConsolidatedLegalDocRef(rawUri, ""),
        presetId: null,
        requestPayload: null,
        response: null,
        separatedProvenance: { operativeActs: [], consolidatedRefs: [] },
      };
    }

    const normalizedUri = uriCheck.parsed.raw;
    const uriSegmentsCount = normalizedUri.split("/").length;
    const targetIsVbhn = isConsolidatedLegalDocRef(normalizedUri, "");
    const matchedPreset = resolveRegImpactPresetForUri(normalizedUri, input?.presetId);
    const isEn = langKey === "en";

    const industryCode = matchedPreset ? matchedPreset.entityProfile.industry_code : undefined;
    const annualRevenueVnd = matchedPreset ? matchedPreset.entityProfile.annual_revenue_vnd : undefined;
    const employeeCount = matchedPreset ? matchedPreset.entityProfile.employee_count : undefined;

    const warnings = [];
    if (targetIsVbhn) {
      warnings.push(
        isEn
          ? "Target URI is a Consolidated Text (VBHN, vn/vbhn/...). VBHN is reference-only and never an operative amending act."
          : "target_uri là Văn bản hợp nhất (VBHN, vn/vbhn/...). VBHN chỉ mang tính tham khảo và không có hiệu lực sửa đổi độc lập."
      );
    }

    let activeCutovers = [];
    let hasTextChange = false;
    let versionAId = "01950000-0000-7000-8000-000000009001";
    let versionBId = "01950000-0000-7000-8000-000000009001";
    let consolidatedRef = null;

    if (matchedPreset) {
      versionAId = matchedPreset.versionAId;
      consolidatedRef = matchedPreset.consolidatedRef;
      activeCutovers = matchedPreset.cutovers.filter(
        (c) => dateARaw < c.effectiveDate && dateBRaw >= c.effectiveDate
      );
      hasTextChange = activeCutovers.length > 0;
      versionBId = hasTextChange ? matchedPreset.versionBId : matchedPreset.versionAId;
    } else {
      // Custom Canonical URI outside the 4 offline presets:
      // same-day window => no_change; wider window => unmapped_text_change (fail-closed #11148).
      hasTextChange = dateARaw < dateBRaw;
      versionBId = hasTextChange
        ? "01950000-0000-7000-8000-000000009002"
        : "01950000-0000-7000-8000-000000009001";
      if (targetIsVbhn) {
        consolidatedRef = {
          doc_number: normalizedUri.split("/")[3].toUpperCase(),
          doc_uri: normalizedUri,
          effective_date: null,
        };
      }
    }

    const addedObligations = [];
    const modifiedObligations = [];
    const removedObligations = [];
    const operativeActsRaw = [];
    const actionItems = [];
    const transitionNotes = [];
    let addedHunks = 0;
    let deletedHunks = 0;
    let replacedHunks = 0;

    if (hasTextChange && matchedPreset) {
      const domainMatches =
        domains.length === 0 ||
        domains.some((d) => matchedPreset.mappedDomains.includes(d.toLowerCase()));
      const entityMatches = matchedPreset.applicableEntityTypes.includes(entityTypeRaw);

      for (const cut of activeCutovers) {
        addedHunks += cut.addedHunks;
        deletedHunks += cut.deletedHunks;
        replacedHunks += cut.replacedHunks;
        for (const act of cut.operativeActs) {
          operativeActsRaw.push(act);
        }
        for (const note of isEn ? cut.transitionNotesEn : cut.transitionNotesVi) {
          transitionNotes.push(note);
        }
        if (domainMatches && entityMatches) {
          for (const ob of cut.addedObligations) {
            addedObligations.push({
              rule_id: ob.rule_id,
              rule_code: ob.rule_code,
              domain: ob.domain,
              title: isEn ? ob.titleEn : ob.titleVi,
              due_date: ob.due_date,
              status: ob.status,
              source_version_ids: [...ob.source_version_ids],
              details_jsonb: { ...ob.details_jsonb, entity_type: entityTypeRaw },
            });
          }
          for (const ob of cut.modifiedObligations) {
            modifiedObligations.push({
              rule_code: ob.rule_code,
              domain: ob.domain,
              title: isEn ? ob.titleEn : ob.titleVi,
              before: {
                ...ob.before,
                source_version_ids: [...ob.before.source_version_ids],
                details_jsonb: { ...ob.before.details_jsonb },
              },
              after: {
                ...ob.after,
                source_version_ids: [...ob.after.source_version_ids],
                details_jsonb: { ...ob.after.details_jsonb, entity_type: entityTypeRaw },
              },
              changed_fields: [...ob.changed_fields],
              change_summary: isEn ? ob.changeSummaryEn : ob.changeSummaryVi,
            });
          }
          for (const ob of cut.removedObligations) {
            removedObligations.push({
              rule_id: ob.rule_id,
              rule_code: ob.rule_code,
              domain: ob.domain,
              title: isEn ? ob.titleEn : ob.titleVi,
              due_date: ob.due_date,
              status: ob.status,
              source_version_ids: [...ob.source_version_ids],
              details_jsonb: { ...ob.details_jsonb },
            });
          }
          for (const item of isEn ? cut.actionItemsEn : cut.actionItemsVi) {
            actionItems.push(item);
          }
        }
      }
    } else if (hasTextChange && !matchedPreset) {
      addedHunks = 1;
      replacedHunks = 1;
      transitionNotes.push(
        isEn
          ? `Offline simulator detected a multi-day window (${dateARaw} → ${dateBRaw}) on custom URI ${normalizedUri} without mapped offline compliance rules.`
          : `Trình mô phỏng offline ghi nhận khoảng thời gian (${dateARaw} → ${dateBRaw}) trên URI tùy chỉnh ${normalizedUri} chưa có quy tắc tuân thủ ánh xạ cục bộ.`
      );
    }

    const totalMappedDeltas =
      addedObligations.length + modifiedObligations.length + removedObligations.length;

    let impactBasis = "no_change";
    let impactLevel = "none";

    if (!hasTextChange) {
      impactBasis = "no_change";
      impactLevel = "none";
      transitionNotes.push(
        isEn
          ? `No statutory text changes or obligation cutovers occurred between ${dateARaw} and ${dateBRaw}.`
          : `Không phát sinh sửa đổi điều khoản hay mốc chuyển tiếp nghĩa vụ giữa ${dateARaw} và ${dateBRaw}.`
      );
    } else if (totalMappedDeltas > 0) {
      impactBasis = "mapped_obligations";
      impactLevel = activeCutovers.length >= 2 ? "critical" : "high";
    } else {
      impactBasis = "unmapped_text_change";
      // Fail-closed #11148: NEVER fabricate an unsupported "low" or "none" impact level when statutory text changed without mapped rules.
      impactLevel = "medium";
      warnings.push(
        isEn
          ? "unmapped_text_change (#11148): Statutory text changed between date_a and date_b, but zero human_approved compliance obligation rules matched the active domains/entity_profile. Do not downgrade to 'low' — escalate for human legal review."
          : "unmapped_text_change (#11148): Văn bản pháp luật đã thay đổi giữa date_a và date_b, nhưng không có quy tắc tuân thủ human_approved khớp bộ lọc domains/entity_profile hiện tại. Không tự hạ xuống mức 'low' — bắt buộc rà soát thủ công."
      );
      actionItems.push(
        isEn
          ? "Run live POST /v1/law/compliance/impact & compare_versions on api.dos.ai and escalate the clause diff to qualified legal counsel."
          : "Chạy trực tiếp POST /v1/law/compliance/impact & compare_versions trên api.dos.ai và chuyển diff điều khoản cho luật sư / chuyên gia tuân thủ rà soát."
      );
    }

    if (consolidatedRef) {
      warnings.push(
        isEn
          ? `Consolidated reference ${consolidatedRef.doc_number} (${consolidatedRef.doc_uri}) is reference-only (VBHN) and excluded from operative_amending_acts.`
          : `Văn bản hợp nhất ${consolidatedRef.doc_number} (${consolidatedRef.doc_uri}) chỉ mang tính tham khảo (VBHN) và được tách hoàn toàn khỏi operative_amending_acts.`
      );
    }

    const latestOperative =
      operativeActsRaw.length > 0 ? operativeActsRaw[operativeActsRaw.length - 1] : null;
    const rawDiffSummary = {
      node_uri: normalizedUri,
      version_a_id: versionAId,
      version_b_id: versionBId,
      changed: hasTextChange,
      added_hunks: addedHunks,
      deleted_hunks: deletedHunks,
      replaced_hunks: replacedHunks,
      amending_doc_number: latestOperative ? latestOperative.doc_number : null,
      amending_doc_uri: latestOperative ? latestOperative.doc_uri : null,
      amendment_effective_date: latestOperative ? latestOperative.effective_date : null,
      operative_amending_acts: operativeActsRaw,
      consolidated_source_doc_number: consolidatedRef ? consolidatedRef.doc_number : null,
      consolidated_source_doc_uri: consolidatedRef ? consolidatedRef.doc_uri : null,
      consolidated_source_effective_date: consolidatedRef ? consolidatedRef.effective_date : null,
    };

    const separatedProvenance = separateOperativeFromConsolidated(rawDiffSummary);
    rawDiffSummary.operative_amending_acts = separatedProvenance.operativeActs;

    const affectedRuleCodes = Array.from(
      new Set([
        ...addedObligations.map((o) => o.rule_code),
        ...modifiedObligations.map((o) => o.rule_code),
        ...removedObligations.map((o) => o.rule_code),
      ])
    );

    const sourceVersionIds = Array.from(
      new Set([versionAId, versionBId].filter(Boolean))
    );

    const response = {
      target_uri: normalizedUri,
      date_a: dateARaw,
      date_b: dateBRaw,
      impact_level: impactLevel,
      impact_basis: impactBasis,
      added_obligations: addedObligations,
      modified_obligations: modifiedObligations,
      removed_obligations: removedObligations,
      affected_rule_codes: affectedRuleCodes,
      action_items: actionItems,
      transition_notes: transitionNotes,
      diff_summary: rawDiffSummary,
      source_version_ids: sourceVersionIds,
      human_review_required: true,
      warnings,
    };

    const evalRes = {
      valid: true,
      errors: [],
      targetUri: normalizedUri,
      uriSegmentsCount,
      dateA: dateARaw,
      dateB: dateBRaw,
      entityType: entityTypeRaw,
      industryCode,
      annualRevenueVnd,
      employeeCount,
      taxMethod: taxMethodRaw,
      domains,
      targetIsVbhn,
      presetId: matchedPreset ? matchedPreset.id : null,
      presetTitleVi: matchedPreset ? matchedPreset.titleVi : normalizedUri,
      presetTitleEn: matchedPreset ? matchedPreset.titleEn : normalizedUri,
      response,
      separatedProvenance,
    };
    evalRes.requestPayload = buildRegulatoryImpactRequestPayload(evalRes);
    return evalRes;
  }

  function buildRegulatoryImpactSnippets(evalRes, opts = {}) {
    if (!evalRes || !evalRes.valid || !evalRes.requestPayload) {
      return {
        valid: false,
        baseUrl: "",
        mcpUrl: "",
        snippets: { rest: "", mcp: "", cli: "", sdk: "" },
      };
    }

    const env = opts.env === "beta" ? "beta" : "prod";
    const baseUrl = env === "beta" ? "https://beta-api.dos.ai/v1/law" : "https://api.dos.ai/v1/law";
    const mcpUrl = env === "beta" ? "https://beta-api.dos.ai/mcp/law" : "https://api.dos.ai/mcp/law";
    const q = (val) => `'${escapeShellSingleQuote(String(val))}'`;
    const payload = evalRes.requestPayload;
    const payloadJson = JSON.stringify(payload);

    const restSnippet = [
      `# REST v1 Regulatory Impact Assessment: POST ${baseUrl}/compliance/impact`,
      `# Note: tenant_org_id is strictly server-bound from $DOS_API_KEY (never sent in body).`,
      `curl -sS -X POST ${q(`${baseUrl}/compliance/impact`)} \\`,
      `  -H 'Authorization: Bearer '"$DOS_API_KEY" \\`,
      `  -H 'Content-Type: application/json' \\`,
      `  -H 'Accept: application/json' \\`,
      `  --data-raw ${q(payloadJson)}`,
    ].join("\n");

    const mcpRpcPayload = {
      jsonrpc: "2.0",
      id: "reg-impact-1",
      method: "tools/call",
      params: {
        name: "assess_regulatory_impact",
        arguments: payload,
      },
    };

    const mcpSnippet = [
      `# Streamable HTTP MCP 2025-03-26: assess_regulatory_impact (${mcpUrl})`,
      `curl -sS -X POST ${q(mcpUrl)} \\`,
      `  -H 'Authorization: Bearer '"$DOS_API_KEY" \\`,
      `  -H 'Content-Type: application/json' \\`,
      `  -H 'Accept: application/json, text/event-stream' \\`,
      `  -H 'MCP-Protocol-Version: 2025-03-26' \\`,
      `  --data-raw ${q(JSON.stringify(mcpRpcPayload))}`,
    ].join("\n");

    const cliSnippet = [
      `# 1. MCP tool invocation via dos-law-check mcp-test (strict schema validation)`,
      `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check mcp-test \\`,
      `  --endpoint ${q(mcpUrl)} \\`,
      `  --tool 'assess_regulatory_impact' \\`,
      `  --args ${q(payloadJson)} \\`,
      `  --json`,
      "",
      `# 2. REST gateway health & auth verification via dos-law-check rest-check`,
      `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check rest-check \\`,
      `  --base-url ${q(baseUrl)} \\`,
      `  --json`,
    ].join("\n");

    const tsBaseOpt = env === "beta" ? `,\n  baseUrl: ${JSON.stringify(baseUrl)}` : "";
    const pyBaseOpt = env === "beta" ? `, base_url=${JSON.stringify(baseUrl)}` : "";
    const pyArgsLines = [];
    if (payload.node_uri) pyArgsLines.push(`    node_uri=${JSON.stringify(payload.node_uri)},`);
    if (payload.doc_uri) pyArgsLines.push(`    doc_uri=${JSON.stringify(payload.doc_uri)},`);
    pyArgsLines.push(`    date_a=${JSON.stringify(payload.date_a)},`);
    pyArgsLines.push(`    date_b=${JSON.stringify(payload.date_b)},`);
    pyArgsLines.push(`    entity_profile=${JSON.stringify(payload.entity_profile)},`);
    if (payload.domains) pyArgsLines.push(`    domains=${JSON.stringify(payload.domains)},`);

    const sdkSnippet = [
      `// --- TypeScript SDK (@dos.ai/law) ---`,
      `import { DosLawClient, isConsolidatedLegalDocRef } from "@dos.ai/law";`,
      "",
      `const client = new DosLawClient({`,
      `  apiKey: process.env.DOS_API_KEY!${tsBaseOpt}`,
      `});`,
      `const impact = await client.assessRegulatoryImpact(${JSON.stringify(payload, null, 2)});`,
      `const operativeActs = (impact.diff_summary.operative_amending_acts ?? []).filter(`,
      `  (act) => !isConsolidatedLegalDocRef(act.doc_uri, act.doc_number)`,
      `);`,
      `console.log({ impact_basis: impact.impact_basis, impact_level: impact.impact_level, operativeActs, human_review_required: impact.human_review_required });`,
      "",
      `# --- Python SDK (dos-law) ---`,
      `import os`,
      `from dos_law import DosLawClient, is_consolidated_legal_doc_ref`,
      "",
      `client = DosLawClient(api_key=os.environ["DOS_API_KEY"]${pyBaseOpt})`,
      `impact = client.assess_regulatory_impact(`,
      ...pyArgsLines,
      `)`,
      `operative_acts = [`,
      `    act for act in impact["diff_summary"].get("operative_amending_acts", [])`,
      `    if not is_consolidated_legal_doc_ref(act.get("doc_uri"), act.get("doc_number"))`,
      `]`,
      `print(impact["impact_basis"], impact["impact_level"], len(operative_acts), impact["human_review_required"])`,
    ].join("\n");

    return {
      valid: true,
      baseUrl,
      mcpUrl,
      snippets: {
        rest: restSnippet,
        mcp: mcpSnippet,
        cli: cliSnippet,
        sdk: sdkSnippet,
      },
    };
  }

  function applyRegulatoryImpactPreset(presetKey, shouldRender = true) {
    const preset = REG_IMPACT_PRESETS[presetKey] || REG_IMPACT_PRESETS.enterprise_545;
    state.regImpactPreset = preset.id;
    state.regImpactDirty = false;
    const uriEl = document.getElementById("reg-impact-uri-input");
    const dateAEl = document.getElementById("reg-impact-date-a-input");
    const dateBEl = document.getElementById("reg-impact-date-b-input");
    const entityEl = document.getElementById("reg-impact-entity-type-select");
    const taxEl = document.getElementById("reg-impact-tax-method-select");
    const domEl = document.getElementById("reg-impact-domains-select");

    if (uriEl) uriEl.value = preset.targetUri;
    if (dateAEl) dateAEl.value = preset.dateA;
    if (dateBEl) dateBEl.value = preset.dateB;
    if (entityEl) entityEl.value = preset.entityProfile.entity_type;
    if (taxEl) taxEl.value = preset.entityProfile.tax_method || "";
    if (domEl) domEl.value = preset.domains.join(",");
    if (shouldRender) {
      renderRegulatoryImpactPlayground();
    }
  }

  function renderRegulatoryImpactPlayground() {
    const uriEl = document.getElementById("reg-impact-uri-input");
    const dateAEl = document.getElementById("reg-impact-date-a-input");
    const dateBEl = document.getElementById("reg-impact-date-b-input");
    const entityEl = document.getElementById("reg-impact-entity-type-select");
    const taxEl = document.getElementById("reg-impact-tax-method-select");
    const domEl = document.getElementById("reg-impact-domains-select");
    const envEl = document.getElementById("reg-impact-env-select");
    const summaryOut = document.getElementById("reg-impact-summary-output");
    const deltasOut = document.getElementById("reg-impact-deltas-output");
    const snippetsOut = document.getElementById("reg-impact-snippets-output");
    const tabsBarEl = document.getElementById("reg-impact-snippet-tabs");
    const announcerEl = document.getElementById("reg-impact-status-announcer");
    if (!uriEl || !dateAEl || !dateBEl || !summaryOut || !deltasOut || !snippetsOut) {
      return;
    }

    for (const btn of document.querySelectorAll(".reg-impact-preset-btn")) {
      btn.setAttribute(
        "aria-pressed",
        String(!state.regImpactDirty && btn.dataset.regImpactPreset === state.regImpactPreset)
      );
    }

    const activeTab = REG_IMPACT_SNIPPET_TABS.includes(state.regImpactSnippetTab)
      ? state.regImpactSnippetTab
      : "rest";
    state.regImpactSnippetTab = activeTab;
    if (tabsBarEl) {
      for (const tabBtn of tabsBarEl.querySelectorAll('[role="tab"]')) {
        const isSel = tabBtn.dataset.tabKey === activeTab;
        tabBtn.setAttribute("aria-selected", String(isSel));
        tabBtn.setAttribute("tabindex", isSel ? "0" : "-1");
      }
      snippetsOut.setAttribute("aria-labelledby", `reg-impact-tab-${activeTab}`);
    }

    const langKey = state.lang === "en" ? "en" : "vi";
    const evalRes = evaluateRegulatoryImpact(
      {
        presetId: state.regImpactPreset,
        targetUri: uriEl.value,
        dateA: dateAEl.value,
        dateB: dateBEl.value,
        entityType: entityEl ? entityEl.value : "sme",
        taxMethod: taxEl ? taxEl.value : "",
        domains: domEl ? domEl.value : "",
      },
      langKey
    );

    const dateInverted = evalRes.errors.includes("DATE_RANGE_INVERTED");
    uriEl.setAttribute(
      "aria-invalid",
      evalRes.errors.includes("INVALID_TARGET_URI") ? "true" : "false"
    );
    dateAEl.setAttribute(
      "aria-invalid",
      evalRes.errors.includes("INVALID_DATE_A") || dateInverted ? "true" : "false"
    );
    dateBEl.setAttribute(
      "aria-invalid",
      evalRes.errors.includes("INVALID_DATE_B") || dateInverted ? "true" : "false"
    );
    if (entityEl) {
      entityEl.setAttribute(
        "aria-invalid",
        evalRes.errors.includes("INVALID_ENTITY_TYPE") ? "true" : "false"
      );
    }
    if (taxEl) {
      taxEl.setAttribute(
        "aria-invalid",
        evalRes.errors.includes("INVALID_TAX_METHOD") ? "true" : "false"
      );
    }

    summaryOut.replaceChildren();
    deltasOut.replaceChildren();
    snippetsOut.replaceChildren();

    if (!evalRes.valid) {
      const errorList = el("ul", { className: "einvoice-checklist" });
      for (const code of evalRes.errors) {
        let msg = code;
        if (code === "INVALID_TARGET_URI") msg = t("regImpactErrUri");
        else if (code === "INVALID_DATE_A") msg = t("regImpactErrDateA");
        else if (code === "INVALID_DATE_B") msg = t("regImpactErrDateB");
        else if (code === "DATE_RANGE_INVERTED") {
          msg = t("regImpactErrDateInverted", evalRes.dateA, evalRes.dateB);
        } else if (code === "INVALID_ENTITY_TYPE") msg = t("regImpactErrEntityType");
        else if (code === "INVALID_TAX_METHOD") msg = t("regImpactErrTaxMethod");
        errorList.append(el("li", {}, msg));
      }

      summaryOut.append(
        el(
          "div",
          {
            className: "reg-impact-summary-card is-error",
            role: "alert",
            "data-reg-impact-state": "error",
          },
          el(
            "div",
            {},
            el("div", { className: "kv-label" }, "POST /v1/law/compliance/impact · fail-closed"),
            el("div", { className: "status-banner-title" }, `✕ ${t("regImpactErrTitle")}`)
          ),
          el(
            "div",
            { className: "einvoice-gate-badges" },
            ...evalRes.errors.map((code) => el("span", { className: "badge badge-paid" }, code))
          )
        ),
        errorList
      );
      deltasOut.append(el("p", { className: "snippet-note" }, t("regImpactBlockedNote")));
      snippetsOut.append(el("p", { className: "snippet-note" }, t("regImpactBlockedNote")));
      if (announcerEl) {
        announcerEl.textContent = t("regImpactAnnounceError", evalRes.errors.join(", "));
      }
      return;
    }

    const res = evalRes.response;
    const basis = res.impact_basis;
    const level = res.impact_level;
    const cardTone =
      basis === "no_change"
        ? "none"
        : basis === "unmapped_text_change"
          ? "unmapped"
          : level === "critical"
            ? "critical"
            : "high";
    const basisTitle =
      basis === "mapped_obligations"
        ? `⚠ ${t("regImpactBasisMappedTitle")}`
        : basis === "unmapped_text_change"
          ? `✕ ${t("regImpactBasisUnmappedTitle")}`
          : `✓ ${t("regImpactBasisNoChangeTitle")}`;
    const levelBadgeCls =
      level === "none"
        ? "badge badge-free"
        : level === "medium"
          ? "badge badge-accent"
          : "badge badge-paid";

    summaryOut.append(
      el(
        "div",
        {
          className: `reg-impact-summary-card is-${cardTone}`,
          "data-reg-impact-basis": basis,
          "data-reg-impact-level": level,
        },
        el(
          "div",
          {},
          el(
            "div",
            { className: "kv-label" },
            `${langKey === "en" ? evalRes.presetTitleEn : evalRes.presetTitleVi} · ${res.date_a} → ${res.date_b}`
          ),
          el("div", { className: "status-banner-title" }, basisTitle)
        ),
        el(
          "div",
          { className: "einvoice-gate-badges" },
          el("span", { className: levelBadgeCls }, `impact_level: ${level.toUpperCase()}`),
          el("span", { className: "badge" }, `impact_basis: ${basis}`),
          el("span", { className: "badge badge-accent" }, "human_review_required: true")
        )
      )
    );

    if (basis === "unmapped_text_change") {
      summaryOut.append(
        el(
          "div",
          { className: "reg-impact-unmapped-box", role: "note" },
          el("strong", {}, `${t("regImpactUnmappedTitle")} `),
          el("span", {}, t("regImpactUnmappedBody"))
        )
      );
    }

    const diff = res.diff_summary;
    const hunksSummary = `+${diff.added_hunks} / ~${diff.replaced_hunks} / -${diff.deleted_hunks}`;
    const metricsGrid = el("div", { className: "reg-impact-metrics-grid" });
    for (const metric of [
      { cls: "is-added", count: String(res.added_obligations.length), label: t("regImpactMetricAdded") },
      { cls: "is-modified", count: String(res.modified_obligations.length), label: t("regImpactMetricModified") },
      { cls: "is-removed", count: String(res.removed_obligations.length), label: t("regImpactMetricRemoved") },
      { cls: "", count: hunksSummary, label: t("regImpactMetricHunks") },
    ]) {
      metricsGrid.append(
        el(
          "div",
          { className: `reg-impact-metric-tile ${metric.cls}`.trim() },
          el("span", { className: "reg-impact-metric-count" }, metric.count),
          el("span", { className: "field-hint" }, metric.label)
        )
      );
    }
    summaryOut.append(metricsGrid);

    summaryOut.append(
      el(
        "div",
        { className: "reg-impact-provenance-box" },
        el("div", { className: "kv-label" }, t("regImpactProvenanceLabel")),
        el(
          "div",
          { className: "cite-eval-citation-meta" },
          el("code", {}, res.target_uri),
          el("code", {}, `version_a_id: ${diff.version_a_id}`),
          el("code", {}, `version_b_id: ${diff.version_b_id}`)
        ),
        el("p", { className: "field-hint" }, t("regImpactTenantGuardNote"))
      )
    );

    // Strictly separate Operative Amending Acts from VBHN consolidated references
    const { operativeActs, consolidatedRefs } = evalRes.separatedProvenance;
    const opSection = el(
      "div",
      { className: "reg-impact-provenance-box", "data-reg-impact-section": "operative-acts" },
      el("div", { className: "kv-label" }, t("regImpactOperativeHeading"))
    );
    if (operativeActs.length === 0) {
      opSection.append(el("p", { className: "field-hint" }, t("regImpactNoOperativeNote")));
    } else {
      const opList = el("ul", { className: "einvoice-checklist" });
      for (const act of operativeActs) {
        opList.append(
          el(
            "li",
            {},
            el("strong", {}, act.doc_number || act.doc_uri),
            " · ",
            el("code", {}, act.doc_uri),
            act.relation_type ? ` (${act.relation_type})` : "",
            act.effective_date ? ` · effective ${act.effective_date}` : ""
          )
        );
      }
      opSection.append(opList);
    }
    summaryOut.append(opSection);

    if (consolidatedRefs.length > 0 || evalRes.targetIsVbhn) {
      const vbhnBox = el(
        "div",
        { className: "reg-impact-vbhn-box", role: "note", "data-reg-impact-section": "vbhn-references" },
        el("strong", {}, `${t("regImpactVbhnHeading")}: `)
      );
      if (evalRes.targetIsVbhn) {
        vbhnBox.append(el("p", {}, t("regImpactVbhnTargetWarn")));
      }
      for (const ref of consolidatedRefs) {
        vbhnBox.append(
          el(
            "div",
            { className: "cite-eval-citation-meta" },
            el("strong", {}, ref.doc_number || "VBHN"),
            ref.doc_uri ? el("code", {}, ref.doc_uri) : null,
            ref.effective_date ? el("span", {}, `consolidated ${ref.effective_date}`) : null,
            el("span", { className: "badge badge-accent" }, "isConsolidatedLegalDocRef=true · non-operative")
          )
        );
      }
      vbhnBox.append(el("p", { className: "field-hint" }, t("regImpactVbhnNote")));
      summaryOut.append(vbhnBox);
    }

    // Right column: Obligation Deltas (Added / Modified / Removed), Action Items & Transition Notes
    const totalDeltas =
      res.added_obligations.length +
      res.modified_obligations.length +
      res.removed_obligations.length;

    if (totalDeltas === 0) {
      deltasOut.append(el("p", { className: "snippet-note" }, t("regImpactNoDeltasNote")));
    } else {
      if (res.added_obligations.length > 0) {
        const list = el("div", { className: "reg-impact-delta-list" });
        deltasOut.append(el("div", { className: "kv-label" }, t("regImpactSectionAdded")));
        for (const ob of res.added_obligations) {
          list.append(
            el(
              "div",
              { className: "reg-impact-delta-card is-added", "data-delta-kind": "added" },
              el(
                "div",
                { className: "cite-eval-citation-head" },
                el("strong", {}, ob.rule_code),
                el("span", { className: "badge badge-free" }, `+ ADDED · ${ob.status}`)
              ),
              el("p", { className: "playbook-risk-text" }, ob.title),
              el(
                "div",
                { className: "cite-eval-citation-meta" },
                el("code", {}, `domain: ${ob.domain}`),
                ob.due_date ? el("span", {}, `due: ${ob.due_date}`) : null
              )
            )
          );
        }
        deltasOut.append(list);
      }

      if (res.modified_obligations.length > 0) {
        const list = el("div", { className: "reg-impact-delta-list" });
        deltasOut.append(el("div", { className: "kv-label" }, t("regImpactSectionModified")));
        for (const ob of res.modified_obligations) {
          list.append(
            el(
              "div",
              { className: "reg-impact-delta-card is-modified", "data-delta-kind": "modified" },
              el(
                "div",
                { className: "cite-eval-citation-head" },
                el("strong", {}, ob.rule_code),
                el("span", { className: "badge badge-accent" }, `~ MODIFIED · ${ob.domain}`)
              ),
              el("div", { className: "kv-label" }, ob.title),
              el(
                "div",
                { className: "reg-impact-before-after" },
                el(
                  "div",
                  { className: "reg-impact-ba-pane" },
                  el("strong", {}, `${t("regImpactBeforeLabel")}: `),
                  el("span", {}, ob.before.title)
                ),
                el(
                  "div",
                  { className: "reg-impact-ba-pane" },
                  el("strong", {}, `${t("regImpactAfterLabel")}: `),
                  el("span", {}, ob.after.title)
                )
              ),
              el("div", { className: "field-hint" }, t("regImpactChangedFieldsLabel", ob.changed_fields.join(", "))),
              el("p", { className: "playbook-risk-text" }, ob.change_summary)
            )
          );
        }
        deltasOut.append(list);
      }

      if (res.removed_obligations.length > 0) {
        const list = el("div", { className: "reg-impact-delta-list" });
        deltasOut.append(el("div", { className: "kv-label" }, t("regImpactSectionRemoved")));
        for (const ob of res.removed_obligations) {
          list.append(
            el(
              "div",
              { className: "reg-impact-delta-card is-removed", "data-delta-kind": "removed" },
              el(
                "div",
                { className: "cite-eval-citation-head" },
                el("strong", {}, ob.rule_code),
                el("span", { className: "badge badge-paid" }, `- REMOVED · ${ob.domain}`)
              ),
              el("p", { className: "playbook-risk-text" }, ob.title)
            )
          );
        }
        deltasOut.append(list);
      }
    }

    if (res.action_items.length > 0) {
      deltasOut.append(
        el("div", { className: "kv-label" }, t("regImpactActionItemsHeading")),
        el(
          "ul",
          { className: "einvoice-checklist" },
          ...res.action_items.map((item) => el("li", {}, item))
        )
      );
    }

    if (res.transition_notes.length > 0 || res.warnings.length > 0) {
      deltasOut.append(
        el("div", { className: "kv-label" }, t("regImpactTransitionNotesHeading")),
        el(
          "ul",
          { className: "einvoice-checklist" },
          ...res.transition_notes.map((n) => el("li", {}, n)),
          ...res.warnings.map((w) => el("li", {}, `⚠ ${w}`))
        )
      );
    }

    const env = envEl && envEl.value === "beta" ? "beta" : "prod";
    state.regImpactEnv = env;
    const snippetBundle = buildRegulatoryImpactSnippets(evalRes, { env });
    const activeCode = snippetBundle.snippets[activeTab] || "";
    const noteText =
      activeTab === "sdk"
        ? t("regImpactSnippetNoteSdk")
        : env === "beta"
          ? t("regImpactSnippetNoteBeta")
          : t("regImpactSnippetNoteProd");

    snippetsOut.append(
      el("p", { className: "snippet-note" }, noteText),
      makeCopyableCode(
        `reg-impact-snippet-code-${activeTab}`,
        activeCode,
        `${t("copyBtn")} ${activeTab}`
      )
    );

    if (announcerEl) {
      announcerEl.textContent = t(
        "regImpactAnnounceResult",
        basis,
        level,
        totalDeltas
      );
    }
  }

  // --- Interactive Playground 2: HMAC-SHA256 Webhook Signature Tester ---
  const WEBHOOK_PRESETS = {
    amended: {
      secret: "whsec_example_local_test_only",
      useNow: true,
      verifySig: "",
      body: JSON.stringify(
        {
          event_type: "legal.document.amended",
          delivery_id: "01950000-0000-7000-8000-000000000102",
          occurred_at: "2026-12-10T02:05:00Z",
          doc_uri: "vn/nd/2020/123-nd-cp",
          doc_number: "123/2020/ND-CP",
          domains: ["tax", "e-invoices"],
          effective_from: "2026-06-01",
          preliminary: false,
          summary: "Amended Article 10 clause 2.",
        },
        null,
        2
      ),
    },
    golden: {
      secret: "whsec_conformance_golden_secret_2026_utf8",
      useNow: false,
      timestamp: "1765350000",
      verifySig: "v1=5ad87d977afc5a96d8849df736c028d670da227de603cf0983f4b4bbcb26011f",
      body: '{"event_type":"legal.obligation.impacted","delivery_id":"01950000-0000-7000-8000-000000000999","occurred_at":"2026-12-10T02:00:00Z","doc_uri":"vn/nd/2020/123-nd-cp","domains":["tax","e-invoices"],"effective_from":"2026-07-01","affected_entity_profiles":["sme"],"gold_verified":true,"note":"Hóa đơn điện tử khởi tạo từ máy tính tiền"}',
    },
    published: {
      secret: "whsec_example_local_test_only",
      useNow: true,
      verifySig: "",
      body: JSON.stringify(
        {
          event_type: "legal.document.published",
          delivery_id: "01950000-0000-7000-8000-000000000101",
          occurred_at: "2026-12-10T02:00:00Z",
          doc_uri: "vn/nd/2026/254-nd-cp",
          doc_number: "254/2026/ND-CP",
          domains: ["tax", "e-invoices"],
          effective_from: "2026-07-01",
          preliminary: true,
          summary: "New decree governing electronic invoices.",
        },
        null,
        2
      ),
    },
  };

  const WH_INT_RE = /^[0-9]+$/;
  const WH_HEX64_RE = /^[0-9a-f]{64}$/;
  const WH_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let whComputeSeq = 0;
  let whLastComputedSig = "";

  function constantTimeEqual(a, b) {
    const enc = new TextEncoder();
    const bufA = enc.encode(a);
    const bufB = enc.encode(b);
    const maxLen = Math.max(bufA.length, bufB.length);
    let diff = bufA.length ^ bufB.length;
    for (let i = 0; i < maxLen; i++) {
      diff |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0);
    }
    return diff === 0;
  }

  async function computeBrowserHmacSha256(secret, signingInput) {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle || typeof subtle.importKey !== "function" || typeof subtle.sign !== "function") {
      return { available: false, signature: null };
    }
    const enc = new TextEncoder();
    const key = await subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sigBuf = await subtle.sign("HMAC", key, enc.encode(signingInput));
    const hex = Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, "0")).join("");
    return { available: true, signature: `v1=${hex}` };
  }

  function makeHeaderPreviewRow(headerName, elementId, valueText) {
    return el(
      "div",
      { className: "header-preview-row" },
      el(
        "div",
        { className: "header-preview-head" },
        el("span", { className: "header-preview-name" }, headerName),
        el(
          "span",
          { className: "copy-wrap copy-wrap-inline" },
          el(
            "button",
            {
              type: "button",
              className: "copy-button",
              command: "--copy",
              commandfor: elementId,
              "aria-label": `${t("copyBtn")} ${headerName}`,
            },
            t("copyBtn")
          ),
          el("span", { className: "copy-tip", role: "status" })
        )
      ),
      el("code", { id: elementId, className: "header-preview-value" }, valueText)
    );
  }

  async function renderWebhookTester() {
    const secretEl = document.getElementById("wh-secret");
    const tsEl = document.getElementById("wh-timestamp");
    const bodyEl = document.getElementById("wh-body");
    const sigInputEl = document.getElementById("wh-signature-input");
    const outEl = document.getElementById("wh-tester-output");
    if (!secretEl || !tsEl || !bodyEl || !sigInputEl || !outEl) return;

    const mySeq = ++whComputeSeq;
    const secret = secretEl.value;
    const tsRaw = tsEl.value.trim();
    const rawBody = bodyEl.value;
    const providedSig = sigInputEl.value.trim();

    const subtleAvailable = Boolean(
      globalThis.crypto?.subtle &&
        typeof globalThis.crypto.subtle.importKey === "function" &&
        typeof globalThis.crypto.subtle.sign === "function"
    );

    const enc = new TextEncoder();
    const bodyByteLen = enc.encode(rawBody).length;
    let parsedJson = null;
    let isValidJson = false;
    try {
      parsedJson = JSON.parse(rawBody);
      isValidJson = true;
    } catch {}

    const deliveryId =
      parsedJson && typeof parsedJson.delivery_id === "string" && WH_UUID_RE.test(parsedJson.delivery_id)
        ? parsedJson.delivery_id
        : "01950000-0000-7000-8000-000000000102";

    const tsValidFormat = WH_INT_RE.test(tsRaw);
    const tsNum = tsValidFormat ? Number.parseInt(tsRaw, 10) : NaN;
    const tsValid = tsValidFormat && Number.isSafeInteger(tsNum) && tsNum > 0;

    let computedSig = null;
    let computeError = null;
    if (subtleAvailable && secret.length > 0 && tsValid) {
      try {
        const res = await computeBrowserHmacSha256(secret, `${tsNum}.${rawBody}`);
        if (mySeq !== whComputeSeq) return;
        computedSig = res.signature;
      } catch (err) {
        if (mySeq !== whComputeSeq) return;
        computeError = err instanceof Error ? err.message : String(err);
      }
    }

    if (mySeq !== whComputeSeq) return;
    whLastComputedSig = computedSig || "";
    outEl.replaceChildren();

    if (!subtleAvailable) {
      outEl.append(
        el(
          "div",
          { className: "status-banner status-warn" },
          el("span", { className: "status-banner-title" }, `⚠ ${t("whSubtleUnavailableTitle")}`),
          el("span", { className: "status-banner-detail" }, t("whSubtleUnavailableBody"))
        )
      );
    } else if (secret.length === 0 || !tsValid || computeError) {
      const reasons = [];
      if (secret.length === 0) reasons.push(t("whSecretEmpty"));
      if (!tsValid) reasons.push(t("whTimestampInvalid"));
      if (computeError) reasons.push(computeError);
      outEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${t("whComputedBlockedTitle")}`),
          el("span", { className: "status-banner-detail" }, reasons.join(" · "))
        )
      );
    } else {
      outEl.append(
        el(
          "div",
          { className: "status-banner status-valid" },
          el("span", { className: "status-banner-title" }, `✓ ${t("whComputedPassTitle")}`),
          el("span", { className: "badge badge-free" }, "HMAC-SHA256")
        )
      );
    }

    if (secret.length > 0 && secret.length < 16) {
      outEl.append(
        el(
          "div",
          { className: "status-banner status-warn" },
          el("span", { className: "status-banner-detail" }, t("whSecretTooShort", secret.length))
        )
      );
    }

    let withinReplayWindow = false;
    if (tsValid) {
      const nowSec = Math.floor(Date.now() / 1000);
      const skew = nowSec - tsNum;
      const absSkew = Math.abs(skew);
      withinReplayWindow = absSkew <= 300;
      const skewLabel = skew >= 0 ? `+${skew}` : String(skew);
      const isoTime = new Date(tsNum * 1000).toISOString();
      outEl.append(
        el(
          "div",
          { className: `status-banner ${withinReplayWindow ? "status-valid" : "status-warn"}` },
          el(
            "span",
            { className: "status-banner-detail" },
            `${withinReplayWindow ? t("whReplayPass", skewLabel) : t("whReplayExpired", absSkew)} · UTC: ${isoTime}`
          )
        )
      );
    }

    outEl.append(
      el(
        "div",
        { className: "kv-card" },
        el("span", { className: "kv-label" }, "Payload UTF-8"),
        el("span", { className: "kv-value" }, isValidJson ? t("whJsonValid", bodyByteLen) : t("whJsonInvalid", bodyByteLen))
      )
    );

    if (computedSig && tsValid) {
      outEl.append(
        el("h4", { className: "gpt-subheading" }, t("whHeadersHeading")),
        el(
          "div",
          { className: "header-preview-list" },
          makeHeaderPreviewRow("X-DOS-Legal-Timestamp", "wh-out-timestamp", String(tsNum)),
          makeHeaderPreviewRow("X-DOS-Legal-Delivery-Id", "wh-out-delivery-id", deliveryId),
          makeHeaderPreviewRow("X-DOS-Legal-Signature", "wh-out-signature", computedSig)
        )
      );

      if (providedSig.length > 0) {
        let verifyClass = "status-invalid";
        let verifyText = t("whVerifyMismatch");
        let verifyBadge = "WEBHOOK_SIGNATURE_INVALID";

        if (!providedSig.startsWith("v1=")) {
          verifyText = t("whVerifyBadPrefix");
        } else if (!WH_HEX64_RE.test(providedSig.slice(3))) {
          verifyText = t("whVerifyBadHex");
        } else if (constantTimeEqual(computedSig, providedSig)) {
          if (withinReplayWindow) {
            verifyClass = "status-valid";
            verifyText = t("whVerifyMatch");
            verifyBadge = "PASS";
          } else {
            verifyClass = "status-warn";
            verifyText = t("whVerifyMatchExpired");
            verifyBadge = "WEBHOOK_REPLAY_EXPIRED";
          }
        }

        outEl.append(
          el("h4", { className: "gpt-subheading" }, t("whVerifyHeading")),
          el(
            "div",
            { className: `status-banner ${verifyClass}` },
            el("span", { className: "status-banner-title" }, verifyText),
            el("span", { className: "badge" }, verifyBadge)
          )
        );
      }

      const escapedBody = rawBody.replace(/'/g, "'\\''");
      const curlCmd = [
        'curl -sS -X POST "http://127.0.0.1:8787" \\',
        '  -H "Content-Type: application/json" \\',
        `  -H "X-DOS-Legal-Timestamp: ${tsNum}" \\`,
        `  -H "X-DOS-Legal-Delivery-Id: ${deliveryId}" \\`,
        `  -H "X-DOS-Legal-Signature: ${computedSig}" \\`,
        `  -d '${escapedBody}'`,
      ].join("\n");

      outEl.append(
        el("h4", { className: "gpt-subheading" }, t("whCurlHeading")),
        makeCopyableCode("wh-out-curl", curlCmd, `${t("copyBtn")} curl`)
      );
    }
  }

  // --- Interactive Playground 0: 1-Click API & MCP Snippet Generator ---
  function applyEnvToSnippet(rawCode, lang, mode, env) {
    const code = String(rawCode || "");
    if (env !== "beta") return code;

    if (lang === "curl" || lang === "mcpJsonRpc") {
      return code.replaceAll("https://api.dos.ai/", "https://beta-api.dos.ai/");
    }
    if (lang === "typescript") {
      if (mode === "mcp" || code.includes("DosLawMcpClient")) {
        return code.replace(
          "new DosLawMcpClient({ apiKey: process.env.DOS_API_KEY! })",
          'new DosLawMcpClient({ apiKey: process.env.DOS_API_KEY!, endpoint: "https://beta-api.dos.ai/mcp/law" })'
        );
      }
      return code.replace(
        "new DosLawClient({ apiKey: process.env.DOS_API_KEY! })",
        'new DosLawClient({ apiKey: process.env.DOS_API_KEY!, baseUrl: "https://beta-api.dos.ai/v1/law" })'
      );
    }
    if (lang === "python") {
      if (mode === "mcp" || code.includes("DosLawMcpClient")) {
        return code.replace(
          'DosLawMcpClient(api_key=os.environ["DOS_API_KEY"])',
          'DosLawMcpClient(api_key=os.environ["DOS_API_KEY"], endpoint="https://beta-api.dos.ai/mcp/law")'
        );
      }
      return code.replace(
        'DosLawClient(api_key=os.environ["DOS_API_KEY"])',
        'DosLawClient(api_key=os.environ["DOS_API_KEY"], base_url="https://beta-api.dos.ai/v1/law")'
      );
    }
    if (lang === "go") {
      if (mode === "mcp" || code.includes("NewMCPClient")) {
        return code.replace(
          'doslaw.NewMCPClient(os.Getenv("DOS_API_KEY"))',
          'doslaw.NewMCPClient(os.Getenv("DOS_API_KEY"), doslaw.WithMCPEndpoint("https://beta-api.dos.ai/mcp/law"))'
        );
      }
      return code.replace(
        'doslaw.NewClient(os.Getenv("DOS_API_KEY"))',
        'doslaw.NewClient(os.Getenv("DOS_API_KEY"), doslaw.WithBaseURL("https://beta-api.dos.ai/v1/law"))'
      );
    }
    return code;
  }

  function renderSnippetGenerator() {
    const modeRestBtn = document.getElementById("snippet-mode-rest");
    const modeMcpBtn = document.getElementById("snippet-mode-mcp");
    const selectEl = document.getElementById("snippet-target-select");
    const envEl = document.getElementById("snippet-env-select");
    const metaEl = document.getElementById("snippet-target-meta");
    const tabsBar = document.getElementById("snippet-tabs-bar");
    const panelEl = document.getElementById("snippet-tabpanel");
    const noteEl = document.getElementById("snippet-note");
    const codeEl = document.getElementById("snippet-code-output");
    if (!selectEl || !metaEl || !tabsBar || !codeEl) return;

    const isMcp = state.snippetMode === "mcp";
    const items = isMcp ? DATA.tools || [] : DATA.restRoutes || [];
    if (items.length === 0) return;

    if (modeRestBtn) modeRestBtn.setAttribute("aria-pressed", String(!isMcp));
    if (modeMcpBtn) modeMcpBtn.setAttribute("aria-pressed", String(isMcp));
    if (envEl && envEl.value !== state.snippetEnv) {
      envEl.value = state.snippetEnv;
    }

    const getId = (item) => (isMcp ? item.name : item.id);
    if (!items.some((item) => getId(item) === state.snippetTargetId)) {
      state.snippetTargetId = getId(items[0]);
    }

    selectEl.replaceChildren();
    for (const item of items) {
      const id = getId(item);
      const label = isMcp
        ? `${item.name} — ${state.lang === "vi" ? item.viTitle : item.enTitle}`
        : `${item.method} ${item.fullPath} (${item.id})`;
      selectEl.append(el("option", { value: id }, label));
    }
    selectEl.value = state.snippetTargetId;

    const selectedItem = items.find((item) => getId(item) === state.snippetTargetId) || items[0];
    metaEl.replaceChildren();

    const tierBadge =
      selectedItem.tier === "free"
        ? el("span", { className: "badge badge-free" }, t("badgeFree"))
        : el("span", { className: "badge badge-paid" }, t("badgePaid"));

    if (isMcp) {
      metaEl.append(
        el("span", { className: "badge badge-accent" }, "MCP 2025-03-26"),
        el("code", {}, selectedItem.name),
        tierBadge,
        el(
          "span",
          { className: "snippet-target-summary" },
          state.lang === "vi" ? selectedItem.viDescription : selectedItem.enDescription
        )
      );
    } else {
      const methodClass = `badge badge-method badge-method-${selectedItem.method.toLowerCase()}`;
      metaEl.append(
        el("span", { className: methodClass }, selectedItem.method),
        el("code", {}, selectedItem.fullPath),
        el("span", { className: "badge" }, selectedItem.id),
        tierBadge,
        el(
          "span",
          { className: "snippet-target-summary" },
          state.lang === "vi" ? selectedItem.viSummary : selectedItem.enSummary
        )
      );
    }

    const tabButtons = [...tabsBar.querySelectorAll('[role="tab"]')];
    let activeTabId = "snip-gen-tab-curl";
    for (const tabBtn of tabButtons) {
      const langKey = tabBtn.dataset.snippetLang;
      const selected = langKey === state.snippetLang;
      tabBtn.setAttribute("aria-selected", String(selected));
      tabBtn.setAttribute("tabindex", selected ? "0" : "-1");
      if (selected && tabBtn.id) activeTabId = tabBtn.id;
    }
    if (panelEl) panelEl.setAttribute("aria-labelledby", activeTabId);

    const rawSnippet = selectedItem.snippets?.[state.snippetLang] || selectedItem.snippets?.curl || "";
    const formattedSnippet = applyEnvToSnippet(
      rawSnippet,
      state.snippetLang,
      state.snippetMode,
      state.snippetEnv
    );
    codeEl.textContent = formattedSnippet;

    if (noteEl) {
      noteEl.textContent = state.snippetEnv === "beta" ? t("snipNoteBeta") : t("snipNoteProd");
    }
  }

  function wireSnippetGeneratorListeners() {
    const modeRestBtn = document.getElementById("snippet-mode-rest");
    const modeMcpBtn = document.getElementById("snippet-mode-mcp");
    const selectEl = document.getElementById("snippet-target-select");
    const envEl = document.getElementById("snippet-env-select");
    const tabsBar = document.getElementById("snippet-tabs-bar");

    if (modeRestBtn) {
      modeRestBtn.addEventListener("click", () => {
        state.snippetMode = "rest";
        renderSnippetGenerator();
      });
    }
    if (modeMcpBtn) {
      modeMcpBtn.addEventListener("click", () => {
        state.snippetMode = "mcp";
        renderSnippetGenerator();
      });
    }
    if (selectEl) {
      selectEl.addEventListener("change", () => {
        state.snippetTargetId = selectEl.value;
        renderSnippetGenerator();
      });
    }
    if (envEl) {
      envEl.addEventListener("change", () => {
        state.snippetEnv = envEl.value === "beta" ? "beta" : "prod";
        renderSnippetGenerator();
      });
    }
    if (tabsBar) {
      for (const tabBtn of tabsBar.querySelectorAll('[role="tab"]')) {
        tabBtn.addEventListener("click", () => {
          state.snippetLang = tabBtn.dataset.snippetLang || "curl";
          renderSnippetGenerator();
        });
      }
      wireTablistKeyboard(tabsBar, (langKey) => {
        state.snippetLang = langKey || "curl";
        renderSnippetGenerator();
        document.getElementById(`snip-gen-tab-${state.snippetLang}`)?.focus();
      });
    }
    for (const btn of document.querySelectorAll(".snippet-preset-btn")) {
      btn.addEventListener("click", () => {
        state.snippetMode = btn.dataset.snippetKind === "mcp" ? "mcp" : "rest";
        if (btn.dataset.snippetId) {
          state.snippetTargetId = btn.dataset.snippetId;
        }
        renderSnippetGenerator();
      });
    }
  }

  // --- Interactive API & MCP Sandbox Explorer (100% Offline Deterministic Simulator) ---
  const SANDBOX_SECRET_INPUT_RE = /dos_sk_[A-Za-z0-9_-]{12,}/i;
  const SANDBOX_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const SANDBOX_ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const SANDBOX_PERIOD_YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
  const SANDBOX_DOC_TYPE_ALIASES = {
    hien_phap: "hp",
    bo_luat: "bl",
    nghi_quyet: "nq",
    phap_lenh: "pl",
    lenh: "l",
    nghi_dinh: "nd",
    quyet_dinh: "qd",
    thong_tu: "tt",
    thong_tu_lien_tich: "ttlt",
    chi_thi: "ct",
    van_ban_hop_nhat: "vbhn",
    cong_van: "cv",
    thong_bao: "tb",
  };
  function normalizeCatalogDocType(docType) {
    const clean = String(docType || "").trim().toLowerCase();
    return SANDBOX_DOC_TYPE_ALIASES[clean] || clean;
  }

  const SANDBOX_CORPUS = {
    "vn/nd/2020/123-nd-cp": {
      doc_uri: "vn/nd/2020/123-nd-cp",
      default_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      version_id: "01950000-0000-7000-8000-000000000001",
      doc_number: "123/2020/ND-CP",
      title: "Nghị định quy định về hóa đơn, chứng từ",
      doc_type: "nd",
      doc_type_label: "Nghị định",
      issuer: "Chính phủ",
      issued_date: "2020-10-19",
      effective_date: "2022-07-01",
      valid_range: ["2022-07-01", "2026-07-01"],
      quality_tier: "gold",
      domains: ["tax", "e-invoices"],
      breadcrumb: "Chương II > Mục 1 > Điều 10 > Khoản 2",
      excerpt:
        "Ký hiệu mẫu số hóa đơn, ký hiệu hóa đơn, số hóa đơn và hóa đơn điện tử khởi tạo từ máy tính tiền thực hiện theo quy định tại Điều 10.",
      highlights: [
        { start: 0, end: 22 },
        { start: 55, end: 96 },
      ],
      official_url: "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=201371",
      jurisdiction_scope: "central",
      province_code: null,
      province_name: null,
      related_modifications: [
        {
          relation_type: "replaced_by",
          target_doc: "254/2026/ND-CP",
          target_uri: "vn/nd/2026/254-nd-cp",
          effective_from: "2026-07-01",
        },
      ],
    },
    "vn/tt/2021/78-2021-tt-btc": {
      doc_uri: "vn/tt/2021/78-2021-tt-btc",
      default_node_uri: "vn/tt/2021/78-2021-tt-btc/art-8",
      version_id: "01950000-0000-7000-8000-000000000002",
      doc_number: "78/2021/TT-BTC",
      title: "Thông tư hướng dẫn thực hiện một số điều của Luật Quản lý thuế và Nghị định 123/2020/NĐ-CP",
      doc_type: "tt",
      doc_type_label: "Thông tư",
      issuer: "Bộ Tài chính",
      issued_date: "2021-09-17",
      effective_date: "2022-07-01",
      valid_range: ["2022-07-01", null],
      quality_tier: "gold",
      domains: ["tax", "e-invoices"],
      breadcrumb: "Chương II > Điều 8",
      excerpt:
        "Hóa đơn điện tử khởi tạo từ máy tính tiền có kết nối chuyển dữ liệu điện tử với cơ quan thuế bảo đảm nguyên tắc nhận biết được hóa đơn in từ máy tính tiền.",
      highlights: [{ start: 0, end: 41 }],
      official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=150356",
      jurisdiction_scope: "central",
      province_code: null,
      province_name: null,
      related_modifications: [
        {
          relation_type: "guides",
          target_doc: "123/2020/ND-CP",
          target_uri: "vn/nd/2020/123-nd-cp",
          effective_from: "2022-07-01",
        },
      ],
    },
    "vn/luat/2020/59-2020-qh14": {
      doc_uri: "vn/luat/2020/59-2020-qh14",
      default_node_uri: "vn/luat/2020/59-2020-qh14/art-10/cl-1",
      version_id: "01950000-0000-7000-8000-000000000004",
      doc_number: "59/2020/QH14",
      title: "Luật Doanh nghiệp",
      doc_type: "luat",
      doc_type_label: "Luật",
      issuer: "Quốc hội",
      issued_date: "2020-06-17",
      effective_date: "2021-01-01",
      valid_range: ["2021-01-01", null],
      quality_tier: "gold",
      domains: ["enterprise"],
      breadcrumb: "Chương I > Điều 10 > Khoản 1",
      excerpt:
        "Tiêu chí, quyền và nghĩa vụ của doanh nghiệp xã hội theo quy định của Luật Doanh nghiệp 2020.",
      highlights: [
        { start: 32, end: 51 },
        { start: 70, end: 92 },
      ],
      official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=143202",
      jurisdiction_scope: "central",
      province_code: null,
      province_name: null,
      related_modifications: [],
    },
    "vn/luat/2019/38-2019-qh14": {
      doc_uri: "vn/luat/2019/38-2019-qh14",
      default_node_uri: "vn/luat/2019/38-2019-qh14/art-90/cl-1",
      version_id: "01950000-0000-7000-8000-000000000005",
      doc_number: "38/2019/QH14",
      title: "Luật Quản lý thuế",
      doc_type: "luat",
      doc_type_label: "Luật",
      issuer: "Quốc hội",
      issued_date: "2019-06-13",
      effective_date: "2020-07-01",
      valid_range: ["2020-07-01", null],
      quality_tier: "gold",
      domains: ["tax", "e-invoices"],
      breadcrumb: "Chương X > Điều 90 > Khoản 1",
      excerpt:
        "Khi bán hàng hóa, cung cấp dịch vụ, người bán phải lập hóa đơn điện tử để giao cho người mua theo định dạng chuẩn dữ liệu.",
      highlights: [{ start: 55, end: 70 }],
      official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=139175",
      jurisdiction_scope: "central",
      province_code: null,
      province_name: null,
      related_modifications: [
        {
          relation_type: "guided_by",
          target_doc: "123/2020/ND-CP",
          target_uri: "vn/nd/2020/123-nd-cp",
          effective_from: "2022-07-01",
        },
      ],
    },
    "vn/nq/2025/01-2025-nq-hdnd": {
      doc_uri: "vn/nq/2025/01-2025-nq-hdnd",
      default_node_uri: "vn/nq/2025/01-2025-nq-hdnd/art-3",
      version_id: "01950000-0000-7000-8000-000000000003",
      doc_number: "01/2025/NQ-HĐND",
      title: "Nghị quyết quy định mức thu phí, lệ phí thuộc thẩm quyền Hội đồng nhân dân thành phố Hà Nội",
      doc_type: "nq",
      doc_type_label: "Nghị quyết",
      issuer: "Hội đồng nhân dân Thành phố Hà Nội",
      issued_date: "2025-01-15",
      effective_date: "2025-02-01",
      valid_range: ["2025-02-01", null],
      quality_tier: "silver",
      domains: ["administrative", "tax"],
      breadcrumb: "Điều 3",
      excerpt:
        "Quy định mức thu, chế độ thu, nộp, quản lý và sử dụng lệ phí hộ tịch trên địa bàn thành phố Hà Nội.",
      highlights: [],
      official_url: "https://vbpl.vn/hanoi/Pages/vbpq-toanvan.aspx?ItemID=169001",
      jurisdiction_scope: "provincial",
      province_code: "ha-noi",
      province_name: "Thành phố Hà Nội",
      related_modifications: [],
    },
    "vn/qd/2025/15-2025-qd-ubnd": {
      doc_uri: "vn/qd/2025/15-2025-qd-ubnd",
      default_node_uri: "vn/qd/2025/15-2025-qd-ubnd/art-2",
      version_id: "01950000-0000-7000-8000-000000000006",
      doc_number: "15/2025/QĐ-UBND",
      title: "Quyết định ban hành quy định quản lý hạ tầng kỹ thuật đô thị tại Thành phố Hồ Chí Minh",
      doc_type: "qd",
      doc_type_label: "Quyết định",
      issuer: "Ủy ban nhân dân Thành phố Hồ Chí Minh",
      issued_date: "2025-05-10",
      effective_date: "2025-05-20",
      valid_range: ["2025-05-20", null],
      quality_tier: "silver",
      domains: ["administrative"],
      breadcrumb: "Điều 2",
      excerpt:
        "Phân cấp quản lý vận hành công trình hạ tầng kỹ thuật đô thị trên địa bàn Thành phố Hồ Chí Minh.",
      highlights: [],
      official_url: "https://vbpl.vn/hochiminh/Pages/vbpq-toanvan.aspx?ItemID=170001",
      jurisdiction_scope: "provincial",
      province_code: "ho-chi-minh",
      province_name: "Thành phố Hồ Chí Minh",
      related_modifications: [],
    },
    "vn/nd/2026/254-nd-cp": {
      doc_uri: "vn/nd/2026/254-nd-cp",
      default_node_uri: "vn/nd/2026/254-nd-cp/art-1",
      version_id: "01950000-0000-7000-8000-000000000007",
      doc_number: "254/2026/ND-CP",
      title: "Nghị định thay thế một số quy định về hóa đơn điện tử và quản lý chứng từ số",
      doc_type: "nd",
      doc_type_label: "Nghị định",
      issuer: "Chính phủ",
      issued_date: "2026-04-15",
      effective_date: "2026-07-01",
      valid_range: ["2026-07-01", null],
      quality_tier: "gold",
      domains: ["tax", "e-invoices"],
      breadcrumb: "Chương I > Điều 1",
      excerpt:
        "Quy định chi tiết về lập, truyền dữ liệu hóa đơn điện tử khởi tạo từ máy tính tiền áp dụng từ ngày 01/07/2026.",
      highlights: [{ start: 41, end: 82 }],
      official_url: "https://vanban.chinhphu.vn/default.aspx?pageid=27160&docid=215000",
      jurisdiction_scope: "central",
      province_code: null,
      province_name: null,
      related_modifications: [
        {
          relation_type: "replaces",
          target_doc: "123/2020/ND-CP",
          target_uri: "vn/nd/2020/123-nd-cp",
          effective_from: "2026-07-01",
        },
      ],
    },
  };

  function sanitizeSecretLikeText(raw) {
    return String(raw ?? "").replace(/dos_sk_[A-Za-z0-9_-]{12,}/gi, "$DOS_API_KEY");
  }

  function validateIsoDate(raw, required = false) {
    const str = String(raw ?? "").trim();
    if (!str) {
      return required
        ? { valid: false, value: "", errorKind: "required" }
        : { valid: true, value: "", errorKind: null };
    }
    const m = SANDBOX_ISO_DATE_RE.exec(str);
    if (!m) {
      return { valid: false, value: str, errorKind: "format" };
    }
    const year = Number.parseInt(m[1], 10);
    const month = Number.parseInt(m[2], 10);
    const day = Number.parseInt(m[3], 10);
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (
      dt.getUTCFullYear() !== year ||
      dt.getUTCMonth() !== month - 1 ||
      dt.getUTCDate() !== day
    ) {
      return { valid: false, value: str, errorKind: "calendar" };
    }
    return { valid: true, value: str, errorKind: null };
  }

  function isPrivateOrLocalHostname(hostname) {
    const h = String(hostname || "")
      .trim()
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .replace(/\.+$/, "");
    if (!h) return true;
    if (
      h === "localhost" ||
      h.endsWith(".localhost") ||
      h.endsWith(".local") ||
      h.endsWith(".internal") ||
      h === "::" ||
      h === "::1"
    ) {
      return true;
    }
    if (/^(?:fc|fd)[0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h)) {
      return true;
    }
    const ipv4MappedDotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(h);
    if (ipv4MappedDotted) {
      return isPrivateOrLocalHostname(ipv4MappedDotted[1]);
    }
    const ipv4MappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
    if (ipv4MappedHex) {
      const hi = Number.parseInt(ipv4MappedHex[1], 16);
      const lo = Number.parseInt(ipv4MappedHex[2], 16);
      const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrLocalHostname(dotted);
    }
    const ipv4Parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
    if (ipv4Parts) {
      const [a, b] = [Number.parseInt(ipv4Parts[1], 10), Number.parseInt(ipv4Parts[2], 10)];
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
    }
    return false;
  }

  function getSandboxMcpTargets() {
    const initTarget = {
      id: "initialize",
      name: "initialize",
      kind: "protocol",
      rpcMethod: "initialize",
      tier: "free",
      viTitle: t("sandboxMcpInitTitle"),
      enTitle: t("sandboxMcpInitTitle"),
      viDescription: t("sandboxMcpInitDesc"),
      enDescription: t("sandboxMcpInitDesc"),
      sampleArgs: {
        protocolVersion: DATA.meta?.mcpProtocolVersion || "2025-03-26",
        clientName: "luat-sandbox-explorer",
        clientVersion: DATA.meta?.tsSdk?.version || "0.23.0",
      },
      parameters: [
        {
          name: "protocolVersion",
          type: "string",
          required: true,
          description: "MCP protocol version (2025-03-26).",
          defaultValue: DATA.meta?.mcpProtocolVersion || "2025-03-26",
        },
        {
          name: "clientName",
          type: "string",
          required: true,
          description: "Client identifier in initialize.clientInfo.name.",
          defaultValue: "luat-sandbox-explorer",
        },
        {
          name: "clientVersion",
          type: "string",
          required: false,
          description: "Client semantic version in initialize.clientInfo.version.",
          defaultValue: DATA.meta?.tsSdk?.version || "0.8.0",
        },
      ],
    };
    const listTarget = {
      id: "tools/list",
      name: "tools/list",
      kind: "protocol",
      rpcMethod: "tools/list",
      tier: "free",
      viTitle: t("sandboxMcpListTitle"),
      enTitle: t("sandboxMcpListTitle"),
      viDescription: t("sandboxMcpListDesc"),
      enDescription: t("sandboxMcpListDesc"),
      sampleArgs: { cursor: "" },
      parameters: [
        {
          name: "cursor",
          type: "string",
          required: false,
          description: "Optional pagination cursor returned by a prior tools/list response.",
        },
      ],
    };
    const toolTargets = (DATA.tools || []).map((tool) => ({
      ...tool,
      id: tool.name,
      kind: "tool",
      rpcMethod: "tools/call",
    }));
    return [initTarget, listTarget, ...toolTargets];
  }

  function getSandboxTargets(mode = state.sandboxMode) {
    return mode === "mcp" ? getSandboxMcpTargets() : DATA.restRoutes || [];
  }

  function getSandboxTarget(mode, targetId) {
    const list = getSandboxTargets(mode);
    return list.find((item) => item.id === targetId || item.name === targetId) || list[0] || null;
  }

  function getSandboxFieldSpecs(mode, target) {
    if (!target) return [];
    const specs = [];

    const classifyValidator = (name, schemaMeta) => {
      if (name === "node_uri" || name === "doc_uri" || name === "doc_uri_or_node_uri") {
        return "uri";
      }
      if (name === "doc_uris") return "uriArray";
      if (
        schemaMeta.format === "date" ||
        name === "as_of_date" ||
        name === "date_a" ||
        name === "date_b" ||
        name === "since_date"
      ) {
        return "date";
      }
      if (name === "period_ym") return "periodYm";
      if (name === "webhook_url") return "httpsUrl";
      if (name === "official_reference_url") return "urlOptional";
      if (
        schemaMeta.format === "uuid" ||
        name === "entity_profile_id" ||
        (name === "id" &&
          target.id !== "getTemplateById" &&
          target.id !== "downloadTemplateDocx" &&
          target.name !== "get_template")
      ) {
        return "uuid";
      }
      return null;
    };

    const pushField = (rawField, location) => {
      if (rawField.name === "entity_profile") {
        const isMcpMode = mode === "mcp";
        specs.push(
          {
            key: "entity_type",
            label: "entity_profile.entity_type",
            location,
            required: isMcpMode,
            inputKind: "select",
            enumValues: ["sme", "hkd", "llc", "jsc", "fdi", "individual", "other"],
            description:
              state.lang === "vi"
                ? isMcpMode
                  ? "Loại hình doanh nghiệp / hộ kinh doanh áp dụng."
                  : "Loại hình doanh nghiệp (hoặc bỏ trống nếu dùng entity_profile_id)."
                : isMcpMode
                  ? "Business or legal entity classification."
                  : "Business or legal entity classification (or leave unset when supplying entity_profile_id).",
            defaultValue: "sme",
          },
          {
            key: "industry_code",
            label: "entity_profile.industry_code",
            location,
            required: false,
            inputKind: "text",
            description:
              state.lang === "vi" ? "Mã ngành VSIC (tùy chọn)." : "Optional VSIC industry code.",
            defaultValue: "",
          },
          {
            key: "annual_revenue_vnd",
            label: "entity_profile.annual_revenue_vnd",
            location,
            required: false,
            inputKind: "number",
            isInteger: false,
            min: 0,
            description:
              state.lang === "vi" ? "Doanh thu năm tính bằng VNĐ." : "Annual revenue in VND.",
            defaultValue: 15000000000,
          },
          {
            key: "employee_count",
            label: "entity_profile.employee_count",
            location,
            required: false,
            inputKind: "number",
            isInteger: true,
            min: 0,
            description:
              state.lang === "vi"
                ? "Số lao động để đối chiếu quy tắc BHXH / lao động."
                : "Headcount for social insurance / labor rules.",
            defaultValue: "",
          },
          {
            key: "region_code",
            label: "entity_profile.region_code",
            location,
            required: false,
            inputKind: "text",
            description:
              state.lang === "vi" ? "Mã vùng / tỉnh thành (tùy chọn)." : "Optional province/region code.",
            defaultValue: "",
          },
          {
            key: "tax_method",
            label: "entity_profile.tax_method",
            location,
            required: false,
            inputKind: "select",
            enumValues: ["deduction", "direct", "presumptive"],
            description:
              state.lang === "vi" ? "Phương pháp kê khai thuế." : "Tax declaration method.",
            defaultValue: "deduction",
          }
        );
        return;
      }

      const typeStr = String(rawField.type || "string");
      const isInteger = typeStr === "integer" || /^integer\b/.test(typeStr);
      let inputKind = "text";
      if (Array.isArray(rawField.enumValues) && rawField.enumValues.length > 0) {
        inputKind = "select";
      } else if (typeStr === "boolean") {
        inputKind = "checkbox";
      } else if (isInteger || typeStr.startsWith("number")) {
        inputKind = "number";
      } else if (typeStr.endsWith("[]")) {
        inputKind = "stringArray";
      } else if (
        rawField.name === "claim_text" ||
        rawField.name === "summary" ||
        rawField.name === "note_body"
      ) {
        inputKind = "textarea";
      }

      const validator = classifyValidator(rawField.name, rawField);
      let min;
      let max;
      const rangeMatch = /range:\s*(-?\d+)\.\.(\d+)/.exec(rawField.constraints || "");
      if (rangeMatch) {
        min = Number.parseInt(rangeMatch[1], 10);
        max = Number.parseInt(rangeMatch[2], 10);
      }

      specs.push({
        key: rawField.name,
        label: rawField.name,
        location,
        required: Boolean(rawField.required),
        inputKind,
        isInteger,
        enumValues: rawField.enumValues || null,
        validator,
        min,
        max,
        description: rawField.description || "",
        constraints: rawField.constraints || "",
        defaultValue: rawField.defaultValue,
      });
    };

    if (mode === "rest") {
      for (const p of target.parameters || []) {
        pushField(p, p.in || "query");
      }
      for (const f of target.bodyFields || []) {
        pushField(f, "json");
      }
    } else {
      for (const p of target.parameters || []) {
        pushField(p, target.kind === "protocol" ? "params" : "arguments");
      }
    }
    return specs;
  }

  function getDefaultSandboxValues(mode, targetId) {
    const target = getSandboxTarget(mode, targetId);
    if (!target) return {};
    const specs = getSandboxFieldSpecs(mode, target);
    const mergedSample =
      mode === "rest"
        ? {
            ...(target.sampleParams?.path || {}),
            ...(target.sampleParams?.query || {}),
            ...(target.sampleParams?.body || {}),
          }
        : { ...(target.sampleArgs || {}) };

    if (mergedSample.entity_profile && typeof mergedSample.entity_profile === "object") {
      Object.assign(mergedSample, mergedSample.entity_profile);
    }

    const out = {};
    for (const spec of specs) {
      let val = mergedSample[spec.key];
      if (val === undefined && spec.defaultValue !== undefined) {
        val = spec.defaultValue;
      }
      if (spec.inputKind === "checkbox") {
        out[spec.key] = val === true || val === "true";
      } else if (Array.isArray(val)) {
        out[spec.key] = val.join(", ");
      } else if (val !== undefined && val !== null) {
        out[spec.key] = String(val);
      } else {
        out[spec.key] = "";
      }
    }
    return out;
  }

  function getOrInitSandboxValues(mode, targetId) {
    const cacheKey = `${mode}:${targetId}`;
    if (!state.sandboxValuesByTarget[cacheKey]) {
      state.sandboxValuesByTarget[cacheKey] = getDefaultSandboxValues(mode, targetId);
    }
    return state.sandboxValuesByTarget[cacheKey];
  }

  function validateSandboxInputs(mode, target, rawValues = {}) {
    const specs = getSandboxFieldSpecs(mode, target);
    const errors = [];
    const warnings = [];
    const fieldErrors = {};
    const normalized = {};

    const addFieldError = (key, code, viMsg, enMsg) => {
      if (!fieldErrors[key]) {
        fieldErrors[key] = { code, vi: viMsg, en: enMsg };
      }
      errors.push({ field: key, code, vi: viMsg, en: enMsg });
    };

    for (const spec of specs) {
      const rawVal = rawValues[spec.key];
      if (typeof rawVal === "string" && SANDBOX_SECRET_INPUT_RE.test(rawVal)) {
        addFieldError(
          spec.key,
          "UNAUTHORIZED",
          I18N.vi.sandboxReqErrSecret,
          I18N.en.sandboxReqErrSecret
        );
      }

      if (spec.inputKind === "checkbox") {
        normalized[spec.key] = Boolean(rawVal === true || rawVal === "true");
        continue;
      }

      const str = sanitizeSecretLikeText(rawVal).trim();
      if (!str) {
        if (spec.required) {
          addFieldError(
            spec.key,
            spec.validator === "uri"
              ? "INVALID_URI"
              : spec.validator === "date"
                ? "INVALID_DATE_RANGE"
                : "INVALID_REQUEST",
            I18N.vi.sandboxReqErrEmpty(spec.key),
            I18N.en.sandboxReqErrEmpty(spec.key)
          );
        }
        continue;
      }

      if (spec.inputKind === "number") {
        const num = Number(str);
        if (!Number.isFinite(num)) {
          addFieldError(
            spec.key,
            "INVALID_REQUEST",
            `"${spec.key}" phải là số hợp lệ.`,
            `"${spec.key}" must be a valid number.`
          );
          continue;
        }
        if (spec.isInteger && !Number.isInteger(num)) {
          addFieldError(
            spec.key,
            "INVALID_REQUEST",
            I18N.vi.sandboxErrInteger(spec.key),
            I18N.en.sandboxErrInteger(spec.key)
          );
          continue;
        }
        if (
          (spec.min !== undefined && num < spec.min) ||
          (spec.max !== undefined && num > spec.max)
        ) {
          addFieldError(
            spec.key,
            "INVALID_REQUEST",
            I18N.vi.sandboxErrIntRange(spec.key, spec.min ?? "-∞", spec.max ?? "∞"),
            I18N.en.sandboxErrIntRange(spec.key, spec.min ?? "-∞", spec.max ?? "∞")
          );
        }
        normalized[spec.key] = num;
        continue;
      }

      if (spec.inputKind === "stringArray") {
        const items = str
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (items.length === 0) {
          if (spec.required) {
            addFieldError(
              spec.key,
              "INVALID_REQUEST",
              I18N.vi.sandboxReqErrEmpty(spec.key),
              I18N.en.sandboxReqErrEmpty(spec.key)
            );
          }
          continue;
        }
        if (spec.validator === "uriArray") {
          for (const item of items) {
            const uriCheck = parseAndValidateCanonicalUri(item);
            if (!uriCheck.valid) {
              addFieldError(
                spec.key,
                "INVALID_URI",
                `${item}: ${uriCheck.errors[0]?.vi || "URI không hợp lệ"}`,
                `${item}: ${uriCheck.errors[0]?.en || "Invalid Canonical URI"}`
              );
              break;
            }
          }
        }
        normalized[spec.key] = items;
        continue;
      }

      if (spec.validator === "uri") {
        const uriCheck = parseAndValidateCanonicalUri(str);
        if (!uriCheck.valid) {
          const firstErr = uriCheck.errors[0];
          addFieldError(
            spec.key,
            "INVALID_URI",
            firstErr?.vi || "Canonical URI không hợp lệ.",
            firstErr?.en || "Invalid Canonical URI."
          );
        } else if (spec.key === "doc_uri" && !uriCheck.parsed.isDocumentUri) {
          warnings.push({
            field: spec.key,
            vi: I18N.vi.sandboxWarnDocUriNode(uriCheck.parsed.docUri),
            en: I18N.en.sandboxWarnDocUriNode(uriCheck.parsed.docUri),
          });
        }
        normalized[spec.key] = str;
        continue;
      }

      if (spec.validator === "date") {
        const dateCheck = validateIsoDate(str, spec.required);
        if (!dateCheck.valid) {
          const isCal = dateCheck.errorKind === "calendar";
          addFieldError(
            spec.key,
            "INVALID_DATE_RANGE",
            isCal ? I18N.vi.sandboxErrDateCalendar(spec.key) : I18N.vi.sandboxErrDateFormat(spec.key),
            isCal ? I18N.en.sandboxErrDateCalendar(spec.key) : I18N.en.sandboxErrDateFormat(spec.key)
          );
        }
        normalized[spec.key] = str;
        continue;
      }

      if (spec.validator === "periodYm") {
        if (!SANDBOX_PERIOD_YM_RE.test(str)) {
          addFieldError(
            spec.key,
            "INVALID_DATE_RANGE",
            I18N.vi.sandboxErrPeriodYm(spec.key),
            I18N.en.sandboxErrPeriodYm(spec.key)
          );
        }
        normalized[spec.key] = str;
        continue;
      }

      if (spec.validator === "uuid") {
        if (!SANDBOX_UUID_RE.test(str)) {
          addFieldError(
            spec.key,
            "INVALID_REQUEST",
            I18N.vi.sandboxErrUuid(spec.key),
            I18N.en.sandboxErrUuid(spec.key)
          );
        }
        normalized[spec.key] = str;
        continue;
      }

      if (spec.validator === "httpsUrl") {
        let validHttps = false;
        try {
          const parsedUrl = new URL(str);
          validHttps = parsedUrl.protocol === "https:" && !isPrivateOrLocalHostname(parsedUrl.hostname);
        } catch {
          validHttps = false;
        }
        if (!validHttps) {
          addFieldError(
            spec.key,
            "SSRF_BLOCKED",
            I18N.vi.sandboxErrSsrf,
            I18N.en.sandboxErrSsrf
          );
        }
        normalized[spec.key] = str;
        continue;
      }

      if (spec.validator === "urlOptional") {
        try {
          const parsedUrl = new URL(str);
          if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
            throw new Error("bad protocol");
          }
        } catch {
          addFieldError(
            spec.key,
            "INVALID_REQUEST",
            `"${spec.key}" phải là URL http/https hợp lệ.`,
            `"${spec.key}" must be a valid http/https URL.`
          );
        }
        normalized[spec.key] = str;
        continue;
      }

      normalized[spec.key] = str;
    }

    if (target.id === "checkObligations" && mode === "rest") {
      const hasInlineProfile = Boolean(
        normalized.entity_type ||
          normalized.industry_code ||
          normalized.region_code ||
          normalized.tax_method ||
          normalized.annual_revenue_vnd !== undefined ||
          normalized.employee_count !== undefined
      );
      if (!hasInlineProfile && !normalized.entity_profile_id) {
        addFieldError(
          "entity_type",
          "INVALID_REQUEST",
          I18N.vi.sandboxErrObligationsIdentity,
          I18N.en.sandboxErrObligationsIdentity
        );
      } else if (hasInlineProfile && !normalized.entity_type && !normalized.entity_profile_id) {
        addFieldError(
          "entity_type",
          "INVALID_REQUEST",
          I18N.vi.sandboxErrObligationsIdentity,
          I18N.en.sandboxErrObligationsIdentity
        );
      }
    }

    if (normalized.scope === "central" && normalized.province) {
      addFieldError(
        "province",
        "INVALID_REQUEST",
        I18N.vi.sandboxErrScopeConflict,
        I18N.en.sandboxErrScopeConflict
      );
    }

    if (target.id === "subscribeChanges" || target.id === "subscribe_changes") {
      const hasDomains = Array.isArray(normalized.domains) && normalized.domains.length > 0;
      const hasDocUris = Array.isArray(normalized.doc_uris) && normalized.doc_uris.length > 0;
      const isMstOnly = normalized.subscription_scope === "business_risk_mst";
      if (!hasDomains && !hasDocUris && !isMstOnly) {
        addFieldError(
          "domains",
          "INVALID_REQUEST",
          "Cần cung cấp ít nhất một domains, doc_uris, hoặc chọn subscription_scope = business_risk_mst.",
          "Provide at least one domain, doc_uri, or set subscription_scope to business_risk_mst."
        );
      }
      if (normalized.delivery_mode === "webhook" && !normalized.webhook_url) {
        addFieldError(
          "webhook_url",
          "INVALID_REQUEST",
          "delivery_mode = webhook bắt buộc có webhook_url HTTPS hợp lệ.",
          "webhook_url is required when delivery_mode is webhook."
        );
      }
    }

    if (
      normalized.date_a &&
      normalized.date_b &&
      !fieldErrors.date_a &&
      !fieldErrors.date_b &&
      normalized.date_a > normalized.date_b
    ) {
      warnings.push({
        field: "date_a",
        vi: I18N.vi.sandboxWarnDateOrder,
        en: I18N.en.sandboxWarnDateOrder,
      });
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      fieldErrors,
      normalized,
    };
  }

  function resolveSandboxEffectiveness(validRange, asOfDate) {
    const start = validRange?.[0] || "2020-01-01";
    const end = validRange?.[1] || null;
    if (asOfDate < start) return "not_yet_effective";
    if (end && asOfDate >= end) return "expired";
    return "effective";
  }

  function findCorpusEntryByUri(rawUri) {
    const parsed = parseAndValidateCanonicalUri(rawUri);
    if (!parsed.valid) return { parsed: null, doc: SANDBOX_CORPUS["vn/nd/2020/123-nd-cp"] };
    const doc = SANDBOX_CORPUS[parsed.parsed.docUri] || null;
    return { parsed: parsed.parsed, doc };
  }

  function buildEvidenceItemForUri(rawUri, asOfDate) {
    const { parsed, doc } = findCorpusEntryByUri(rawUri);
    if (doc) {
      const eff = resolveSandboxEffectiveness(doc.valid_range, asOfDate);
      return {
        node_uri: rawUri || doc.default_node_uri,
        version_id: doc.version_id,
        doc_number: doc.doc_number,
        quality_tier: doc.quality_tier,
        effectiveness_at_date: eff,
        valid_range: doc.valid_range,
        excerpt: doc.excerpt,
        official_url: doc.official_url,
        related_modifications: doc.related_modifications,
        title: doc.title,
        doc_type: doc.doc_type,
        doc_type_label: doc.doc_type_label,
        issuer: doc.issuer,
        issued_date: doc.issued_date,
        effective_date: doc.effective_date,
        domains: doc.domains,
        breadcrumb: doc.breadcrumb,
        highlights: doc.highlights,
        jurisdiction_scope: doc.jurisdiction_scope,
        province_code: doc.province_code,
        province_name: doc.province_name,
      };
    }

    const p = parsed || {
      raw: rawUri,
      docUri: rawUri,
      docType: "nd",
      docTypeVi: "Nghị định",
      docTypeEn: "Decree",
      year: 2024,
      normalizedNumber: "01-2024-nd-cp",
      segments: [],
    };
    const isEn = state.lang === "en";
    const docTypeDisplay = isEn ? p.docTypeEn || p.docTypeVi : p.docTypeVi;
    const validFrom = `${p.year}-07-01`;
    const validRange = [validFrom, null];
    const eff = resolveSandboxEffectiveness(validRange, asOfDate);
    const breadcrumb =
      p.segments.length > 0
        ? p.segments.map((s) => `${isEn ? s.enLabel : s.viLabel} ${s.id}`).join(" > ")
        : isEn
          ? "Full Document Text"
          : "Toàn văn văn bản";
    return {
      node_uri: p.raw,
      version_id: "01950000-0000-7000-8000-0000000000aa",
      doc_number: p.normalizedNumber.toUpperCase(),
      quality_tier: "silver",
      effectiveness_at_date: eff,
      valid_range: validRange,
      excerpt: isEn
        ? `Offline simulated provision for ${docTypeDisplay} (${p.raw}) as of ${asOfDate}.`
        : `Nội dung mô phỏng offline cho ${p.docTypeVi} (${p.raw}) tại ngày hiệu lực ${asOfDate}.`,
      official_url: "https://vbpl.vn/TW/Pages/vbpq-timkiem.aspx",
      related_modifications: [],
      title: `${docTypeDisplay} ${p.normalizedNumber.toUpperCase()}`,
      doc_type: p.docType,
      doc_type_label: docTypeDisplay,
      issuer: isEn ? "Issuing State Authority" : "Cơ quan ban hành chuẩn",
      issued_date: `${p.year}-05-01`,
      effective_date: validFrom,
      domains: ["tax"],
      breadcrumb,
      highlights: [],
      jurisdiction_scope: "central",
      province_code: null,
      province_name: null,
    };
  }

  function filterSandboxDocs(items, params, effKey) {
    let filtered = items;
    if (Array.isArray(params.domains) && params.domains.length > 0) {
      const wanted = params.domains.map((d) => String(d).trim().toLowerCase()).filter(Boolean);
      if (wanted.length > 0) {
        filtered = filtered.filter((item) =>
          (item.domains || []).some((d) => wanted.some((w) => d.toLowerCase().includes(w)))
        );
      }
    } else if (params.domain) {
      const d = String(params.domain).trim().toLowerCase();
      filtered = filtered.filter((item) =>
        (item.domains || []).some((x) => x.toLowerCase().includes(d))
      );
    }
    if (params.doc_type) {
      const normType = normalizeCatalogDocType(params.doc_type);
      filtered = filtered.filter((item) => item.doc_type === normType);
    }
    if (params.scope && params.scope !== "all") {
      filtered = filtered.filter((item) => item.jurisdiction_scope === params.scope);
    }
    if (params.province) {
      const provLower = params.province.toLowerCase();
      filtered = filtered.filter(
        (item) =>
          item.province_code === provLower ||
          (item.province_name && item.province_name.toLowerCase().includes(provLower))
      );
    }
    if (params.status) {
      filtered = filtered.filter((item) => item[effKey] === params.status);
    }
    if (params.year) {
      const yearStr = String(params.year);
      filtered = filtered.filter((item) => (item.node_uri || item.doc_uri).includes(`/${yearStr}/`));
    }
    if (params.issuer) {
      const issLower = params.issuer.toLowerCase();
      filtered = filtered.filter((item) =>
        (item.issuer || "").toLowerCase().includes(issLower)
      );
    }
    return filtered;
  }

  function buildSearchEvidencePack(params) {
    const asOfDate = params.as_of_date || "2026-01-01";
    const queryLower = String(params.query || "").toLowerCase();
    const minTierRank = { bronze: 1, silver: 2, gold: 3 }[params.min_tier || "bronze"] || 1;
    const tierRank = { bronze: 1, silver: 2, gold: 3 };

    let candidates = filterSandboxDocs(
      Object.values(SANDBOX_CORPUS).map((doc) =>
        buildEvidenceItemForUri(doc.default_node_uri, asOfDate)
      ),
      params,
      "effectiveness_at_date"
    );
    candidates = candidates.filter((item) => (tierRank[item.quality_tier] || 0) >= minTierRank);

    candidates.sort((a, b) => {
      const score = (item) => {
        let s = 0;
        if (queryLower.includes("doanh nghiệp") || queryLower.includes("enterprise")) {
          if (item.doc_type === "luat" && item.doc_number.includes("59/2020")) s += 10;
        }
        if (queryLower.includes("hóa đơn") || queryLower.includes("máy tính tiền") || queryLower.includes("invoice")) {
          if (item.domains?.includes("e-invoices")) s += 8;
        }
        if (item.quality_tier === "gold") s += 3;
        if (item.effectiveness_at_date === "effective") s += 2;
        return s;
      };
      return score(b) - score(a);
    });

    const limit = Number.isFinite(params.limit) ? Math.max(1, Math.min(50, params.limit)) : 5;
    const evidence = candidates.slice(0, limit);
    const warnings = [];
    if (evidence.some((e) => e.effectiveness_at_date === "expired")) {
      warnings.push(
        `One or more matched provisions (e.g. 123/2020/ND-CP) are replaced or expired as of ${asOfDate}.`
      );
    }
    if (evidence.length === 0) {
      warnings.push("No synthetic corpus entries matched all active filters; engine abstains safely.");
    }

    return {
      query_as_of_date: asOfDate,
      answer_mode: "knowledge",
      confidence:
        evidence.length === 0
          ? "insufficient_evidence"
          : evidence[0].quality_tier === "gold"
            ? "high"
            : "medium",
      evidence,
      wiki_context:
        evidence.length > 0
          ? [
              {
                page_id: "01950000-0000-7000-8000-000000000201",
                slug: "hoa-don-dien-tu-may-tinh-tien",
                title: "Hóa đơn điện tử khởi tạo từ máy tính tiền",
                as_of_date: asOfDate,
                verification_status: "verified",
                summary_excerpt:
                  "Tổng hợp quy định áp dụng hóa đơn điện tử có mã kết nối chuyển dữ liệu với cơ quan thuế.",
                source_version_ids: [evidence[0].version_id],
              },
            ]
          : [],
      warnings,
    };
  }

  function buildPayloadFromNormalized(mode, target, normalized) {
    if (target.id === "checkObligations" || target.id === "check_obligations") {
      const hasInlineFields = Boolean(
        normalized.entity_type ||
          normalized.industry_code ||
          normalized.region_code ||
          normalized.annual_revenue_vnd !== undefined ||
          normalized.employee_count !== undefined ||
          normalized.tax_method
      );
      const useInlineProfile = mode === "mcp" || hasInlineFields || !normalized.entity_profile_id;
      const payload = {
        period_ym: normalized.period_ym || "2026-07",
      };
      if (useInlineProfile) {
        const entityProfile = { entity_type: normalized.entity_type || "sme" };
        if (normalized.industry_code) {
          entityProfile.industry_code = normalized.industry_code;
        }
        if (normalized.annual_revenue_vnd !== undefined) {
          entityProfile.annual_revenue_vnd = normalized.annual_revenue_vnd;
        }
        if (normalized.employee_count !== undefined) {
          entityProfile.employee_count = normalized.employee_count;
        }
        if (normalized.region_code) {
          entityProfile.region_code = normalized.region_code;
        }
        if (normalized.tax_method) {
          entityProfile.tax_method = normalized.tax_method;
        }
        payload.entity_profile = entityProfile;
      }
      if (mode === "rest" && normalized.entity_profile_id) {
        payload.entity_profile_id = normalized.entity_profile_id;
      }
      return payload;
    }

    if (mode === "mcp" && target.id === "initialize") {
      return {
        protocolVersion: normalized.protocolVersion || "2025-03-26",
        capabilities: {},
        clientInfo: {
          name: normalized.clientName || "luat-sandbox-explorer",
          version: normalized.clientVersion || DATA.meta?.tsSdk?.version || "0.23.0",
        },
      };
    }

    if (mode === "mcp" && target.id === "tools/list") {
      return normalized.cursor ? { cursor: normalized.cursor } : {};
    }

    return { ...normalized };
  }

  function formatPythonVal(val, indentStep = 4, depth = 0) {
    if (val === null || val === undefined) return "None";
    if (typeof val === "boolean") return val ? "True" : "False";
    if (typeof val === "number") return Number.isFinite(val) ? String(val) : "None";
    if (typeof val === "string") return JSON.stringify(val);
    const pad = " ".repeat((depth + 1) * indentStep);
    const closePad = " ".repeat(depth * indentStep);
    if (Array.isArray(val)) {
      if (val.length === 0) return "[]";
      return `[\n${val.map((item) => `${pad}${formatPythonVal(item, indentStep, depth + 1)}`).join(",\n")}\n${closePad}]`;
    }
    if (typeof val === "object") {
      const entries = Object.entries(val).filter(([, v]) => v !== undefined);
      if (entries.length === 0) return "{}";
      return `{\n${entries
        .map(([k, v]) => `${pad}${JSON.stringify(k)}: ${formatPythonVal(v, indentStep, depth + 1)}`)
        .join(",\n")}\n${closePad}}`;
    }
    return JSON.stringify(String(val));
  }

  function formatGoStringSlice(arr) {
    return `[]string{${arr.map((s) => JSON.stringify(s)).join(", ")}}`;
  }

  const TOOL_PY_METHODS = {
    search_laws: "search_laws",
    get_article: "get_article",
    get_law_as_of: "get_law_as_of",
    check_effectiveness: "check_effectiveness",
    compare_versions: "compare_versions",
    get_related_laws: "get_related_laws",
    get_recent_changes: "get_recent_changes",
    get_wiki_topic: "get_wiki_topic",
    verify_citation: "verify_citation",
    check_obligations: "check_obligations",
    subscribe_changes: "subscribe_changes",
    assess_regulatory_impact: "assess_regulatory_impact",
    search_precedents: "search_precedents",
    get_precedent: "get_precedent",
    check_business_risk: "check_business_risk",
    check_invoice_vendor_risk: "check_invoice_vendor_risk",
  };

  const REST_PY_METHODS = {
    searchLaws: "search_laws",
    getArticle: "get_article",
    getLawAsOf: "get_law_as_of",
    checkEffectiveness: "check_effectiveness",
    compareVersions: "compare_versions",
    getRelatedLaws: "get_related_laws",
    getRecentChanges: "get_recent_changes",
    browseCatalog: "browse_catalog",
    searchCaseLawPrecedents: "search_case_law_precedents",
    getCaseLawPrecedent: "get_case_law_precedent",
    listTemplates: "list_templates",
    getTemplateById: "get_template_by_id",
    downloadTemplateDocx: "download_template_docx",
    getWikiTopic: "get_wiki_topic",
    getWikiTopicBySlug: "get_wiki_topic_by_slug",
    verifyCitation: "verify_citation",
    checkObligations: "check_obligations",
    assessRegulatoryImpact: "assess_regulatory_impact",
    subscribeChanges: "subscribe_changes",
    listWatchSubscriptions: "list_watch_subscriptions",
    deleteWatchSubscription: "delete_watch_subscription",
    submitFeedback: "submit_feedback",
    listAnnotations: "list_annotations",
    createAnnotation: "create_annotation",
    deleteAnnotation: "delete_annotation",
    getEntitlements: "get_entitlements",
    checkBusinessRisk: "check_business_risk",
    checkInvoiceVendorRisk: "check_invoice_vendor_risk",
    listMstWatchlist: "list_mst_watchlist",
    addMstWatchlistItems: "add_mst_watchlist",
    deleteMstWatchlistItem: "delete_mst_watchlist_item",
    createBusinessRiskCorrection: "create_business_risk_correction",
  };

  function buildDynamicGoRestCall(opId, p) {
    switch (opId) {
      case "searchLaws": {
        const fields = [`Query: ${JSON.stringify(p.query || "")}`];
        if (p.domains) fields.push(`Domains: ${formatGoStringSlice(p.domains)}`);
        if (p.as_of_date) fields.push(`AsOfDate: ${JSON.stringify(p.as_of_date)}`);
        if (p.min_tier) fields.push(`MinTier: doslaw.QualityTier(${JSON.stringify(p.min_tier)})`);
        if (p.doc_type) fields.push(`DocType: doslaw.CatalogDocTypeInput(${JSON.stringify(p.doc_type)})`);
        if (p.status) fields.push(`Status: doslaw.EffectivenessStatus(${JSON.stringify(p.status)})`);
        if (p.issuer) fields.push(`Issuer: ${JSON.stringify(p.issuer)}`);
        if (p.year) fields.push(`Year: ${p.year}`);
        if (p.search_in) fields.push(`SearchIn: doslaw.SearchInScope(${JSON.stringify(p.search_in)})`);
        if (p.scope) fields.push(`Scope: doslaw.JurisdictionScope(${JSON.stringify(p.scope)})`);
        if (p.province) fields.push(`Province: ${JSON.stringify(p.province)}`);
        if (p.limit) fields.push(`Limit: ${p.limit}`);
        return `res, err := client.SearchLaws(ctx, &doslaw.SearchLawsRequest{\n\t\t${fields.join(",\n\t\t")},\n\t})`;
      }
      case "getArticle":
        return `res, err := client.GetArticle(ctx, &doslaw.GetArticleRequest{NodeURI: ${JSON.stringify(p.node_uri || "")}, AsOfDate: ${JSON.stringify(p.as_of_date || "")}})`;
      case "getLawAsOf":
        return `res, err := client.GetLawAsOf(ctx, &doslaw.GetLawAsOfRequest{DocURI: ${JSON.stringify(p.doc_uri || "")}, AsOfDate: ${JSON.stringify(p.as_of_date || "")}${p.locale ? `, Locale: doslaw.LegalLocale(${JSON.stringify(p.locale)})` : ""}})`;
      case "checkEffectiveness":
        return `res, err := client.CheckEffectiveness(ctx, &doslaw.CheckEffectivenessRequest{DocURIOrNodeURI: ${JSON.stringify(p.doc_uri_or_node_uri || "")}, AsOfDate: ${JSON.stringify(p.as_of_date || "")}})`;
      case "compareVersions":
        return `res, err := client.CompareVersions(ctx, &doslaw.CompareVersionsRequest{NodeURI: ${JSON.stringify(p.node_uri || "")}, DateA: ${JSON.stringify(p.date_a || "")}, DateB: ${JSON.stringify(p.date_b || "")}})`;
      case "getRelatedLaws": {
        const relTypes = Array.isArray(p.relation_types)
          ? `, RelationTypes: []doslaw.CoreRelationType{${p.relation_types.map((r) => `doslaw.CoreRelationType(${JSON.stringify(r)})`).join(", ")}}`
          : "";
        return `res, err := client.GetRelatedLaws(ctx, &doslaw.GetRelatedLawsRequest{DocURI: ${JSON.stringify(p.doc_uri || "")}${relTypes}${p.depth ? `, Depth: ${p.depth}` : ""}})`;
      }
      case "getRecentChanges": {
        const domains = Array.isArray(p.domains) ? `, Domains: ${formatGoStringSlice(p.domains)}` : "";
        return `res, err := client.GetRecentChanges(ctx, &doslaw.GetRecentChangesRequest{SinceDate: ${JSON.stringify(p.since_date || "")}${domains}${p.impact_level ? `, ImpactLevel: doslaw.ImpactLevel(${JSON.stringify(p.impact_level)})` : ""}})`;
      }
      case "browseCatalog": {
        const fields = [];
        if (p.domain) fields.push(`Domain: ${JSON.stringify(p.domain)}`);
        if (p.doc_type) fields.push(`DocType: doslaw.CatalogDocTypeInput(${JSON.stringify(p.doc_type)})`);
        if (p.as_of_date) fields.push(`AsOfDate: ${JSON.stringify(p.as_of_date)}`);
        if (p.status) fields.push(`Status: doslaw.EffectivenessStatus(${JSON.stringify(p.status)})`);
        if (p.issuer) fields.push(`Issuer: ${JSON.stringify(p.issuer)}`);
        if (p.year) fields.push(`Year: ${p.year}`);
        if (p.scope) fields.push(`Scope: doslaw.JurisdictionScope(${JSON.stringify(p.scope)})`);
        if (p.province) fields.push(`Province: ${JSON.stringify(p.province)}`);
        if (p.sort) fields.push(`Sort: doslaw.BrowseCatalogSort(${JSON.stringify(p.sort)})`);
        if (p.page) fields.push(`Page: ${p.page}`);
        if (p.limit) fields.push(`Limit: ${p.limit}`);
        return `res, err := client.BrowseCatalog(ctx, &doslaw.BrowseCatalogRequest{${fields.join(", ")}})`;
      }
      case "getWikiTopic":
        return `res, err := client.GetWikiTopic(ctx, &doslaw.GetWikiTopicRequest{SlugOrQuery: ${JSON.stringify(p.slug_or_query || "")}, IncludeStale: ${Boolean(p.include_stale)}})`;
      case "getWikiTopicBySlug":
        return `res, err := client.GetWikiTopicBySlug(ctx, ${JSON.stringify(p.slug || "")}, &doslaw.GetWikiTopicBySlugOptions{IncludeStale: ${Boolean(p.include_stale)}})`;
      case "verifyCitation":
        return `res, err := client.VerifyCitation(ctx, &doslaw.VerifyCitationRequest{ClaimText: ${JSON.stringify(p.claim_text || "")}, CitedDocNumber: ${JSON.stringify(p.cited_doc_number || "")}, CitedArticle: ${JSON.stringify(p.cited_article || "")}, AsOfDate: ${JSON.stringify(p.as_of_date || "")}})`;
      case "checkObligations": {
        const prefixLines = [];
        const ep = p.entity_profile;
        let profileExpr = "";
        if (ep) {
          const epFields = [`EntityType: doslaw.EntityType(${JSON.stringify(ep.entity_type || "sme")})`];
          if (ep.industry_code) epFields.push(`IndustryCode: ${JSON.stringify(ep.industry_code)}`);
          if (ep.annual_revenue_vnd !== undefined) {
            prefixLines.push(`var revenue float64 = ${ep.annual_revenue_vnd}`);
            epFields.push("AnnualRevenueVND: &revenue");
          }
          if (ep.employee_count !== undefined) {
            prefixLines.push(`employees := ${Math.trunc(ep.employee_count)}`);
            epFields.push("EmployeeCount: &employees");
          }
          if (ep.region_code) epFields.push(`RegionCode: ${JSON.stringify(ep.region_code)}`);
          if (ep.tax_method) epFields.push(`TaxMethod: doslaw.TaxMethod(${JSON.stringify(ep.tax_method)})`);
          profileExpr = `EntityProfile: &doslaw.EntityProfile{${epFields.join(", ")}}`;
        }
        const reqParts = [];
        if (profileExpr) reqParts.push(profileExpr);
        if (p.entity_profile_id) reqParts.push(`EntityProfileID: ${JSON.stringify(p.entity_profile_id)}`);
        reqParts.push(`PeriodYM: ${JSON.stringify(p.period_ym || "2026-07")}`);
        const callLine = `res, err := client.CheckObligations(ctx, &doslaw.CheckObligationsRequest{${reqParts.join(", ")}})`;
        return prefixLines.length > 0 ? `${prefixLines.join("\n\t")}\n\t${callLine}` : callLine;
      }
      case "assessRegulatoryImpact": {
        const prefixLines = [];
        const reqParts = [];
        if (p.node_uri) reqParts.push(`NodeURI: ${JSON.stringify(p.node_uri)}`);
        if (p.doc_uri) reqParts.push(`DocURI: ${JSON.stringify(p.doc_uri)}`);
        reqParts.push(`DateA: ${JSON.stringify(p.date_a || "2025-01-01")}`);
        reqParts.push(`DateB: ${JSON.stringify(p.date_b || "2026-07-01")}`);
        const ep = p.entity_profile;
        if (ep) {
          const epFields = [`EntityType: doslaw.EntityType(${JSON.stringify(ep.entity_type || "sme")})`];
          if (ep.industry_code) epFields.push(`IndustryCode: ${JSON.stringify(ep.industry_code)}`);
          if (ep.annual_revenue_vnd !== undefined) {
            prefixLines.push(`var revenue float64 = ${ep.annual_revenue_vnd}`);
            epFields.push("AnnualRevenueVND: &revenue");
          }
          if (ep.employee_count !== undefined) {
            prefixLines.push(`employees := ${Math.trunc(ep.employee_count)}`);
            epFields.push("EmployeeCount: &employees");
          }
          if (ep.tax_method) epFields.push(`TaxMethod: doslaw.TaxMethod(${JSON.stringify(ep.tax_method)})`);
          reqParts.push(`EntityProfile: &doslaw.EntityProfile{${epFields.join(", ")}}`);
        }
        if (p.entity_profile_id) reqParts.push(`EntityProfileID: ${JSON.stringify(p.entity_profile_id)}`);
        if (p.project_id) reqParts.push(`ProjectID: ${JSON.stringify(p.project_id)}`);
        if (Array.isArray(p.domains) && p.domains.length > 0) {
          reqParts.push(`Domains: ${formatGoStringSlice(p.domains)}`);
        }
        const callLine = `res, err := client.AssessRegulatoryImpact(ctx, &doslaw.AssessRegulatoryImpactRequest{${reqParts.join(", ")}})`;
        return prefixLines.length > 0 ? `${prefixLines.join("\n\t")}\n\t${callLine}` : callLine;
      }
      case "subscribeChanges": {
        const docUris = Array.isArray(p.doc_uris) ? `, DocURIs: ${formatGoStringSlice(p.doc_uris)}` : "";
        const entityProfileId = p.entity_profile_id
          ? `, EntityProfileID: ${JSON.stringify(p.entity_profile_id)}`
          : "";
        return `res, err := client.SubscribeChanges(ctx, &doslaw.SubscribeChangesRequest{Domains: ${formatGoStringSlice(p.domains || ["tax"])}${docUris}${entityProfileId}, WebhookURL: ${JSON.stringify(p.webhook_url || "")}})`;
      }
      case "listWatchSubscriptions":
        return "res, err := client.ListWatchSubscriptions(ctx)";
      case "deleteWatchSubscription":
        return `res, err := client.DeleteWatchSubscription(ctx, ${JSON.stringify(p.id || "")})`;
      case "submitFeedback": {
        const fields = [
          `Category: doslaw.FeedbackCategory(${JSON.stringify(p.category || "effectiveness_status")})`,
          `Summary: ${JSON.stringify(p.summary || "")}`,
        ];
        if (p.node_uri) fields.push(`NodeURI: ${JSON.stringify(p.node_uri)}`);
        if (p.doc_number) fields.push(`DocNumber: ${JSON.stringify(p.doc_number)}`);
        if (p.as_of_date) fields.push(`AsOfDate: ${JSON.stringify(p.as_of_date)}`);
        if (p.official_reference_url) {
          fields.push(`OfficialReferenceURL: ${JSON.stringify(p.official_reference_url)}`);
        }
        if (p.practitioner_role) {
          fields.push(`PractitionerRole: doslaw.PractitionerRole(${JSON.stringify(p.practitioner_role)})`);
        }
        return `res, err := client.SubmitFeedback(ctx, &doslaw.SubmitFeedbackRequest{${fields.join(", ")}})`;
      }
      case "listAnnotations":
        return "res, err := client.ListAnnotations(ctx)";
      case "createAnnotation": {
        const noteBody = p.note_body ? `, NoteBody: ${JSON.stringify(p.note_body)}` : "";
        return `res, err := client.CreateAnnotation(ctx, &doslaw.CreateAnnotationRequest{Kind: doslaw.AnnotationKind(${JSON.stringify(p.kind || "bookmark")}), NodeURI: ${JSON.stringify(p.node_uri || "")}, Title: ${JSON.stringify(p.title || "")}${noteBody}})`;
      }
      case "deleteAnnotation":
        return `res, err := client.DeleteAnnotation(ctx, ${JSON.stringify(p.id || "")})`;
      case "getEntitlements":
        return "res, err := client.GetEntitlements(ctx)";
      case "checkBusinessRisk":
        return `res, err := client.CheckBusinessRisk(ctx, &doslaw.CheckBusinessRiskRequest{TaxCode: ${JSON.stringify(p.tax_code || "0101234567")}})`;
      case "checkInvoiceVendorRisk":
        return `res, err := client.CheckInvoiceVendorRisk(ctx, &doslaw.CheckInvoiceVendorRiskRequest{TaxCode: ${JSON.stringify(p.tax_code || "0101234567")}, InvoiceDate: ${JSON.stringify(p.invoice_date || "2026-03-15")}})`;
      case "listMstWatchlist":
        return `res, err := client.ListMstWatchlist(ctx, &doslaw.ListMstWatchlistQuery{Limit: ${p.limit || 50}, Offset: ${p.offset || 0}})`;
      case "addMstWatchlistItems":
        return `res, err := client.AddMstWatchlist(ctx, &doslaw.AddMstWatchlistRequest{Items: []doslaw.AddMstWatchlistItemInput{{TaxCode: "0101234567"}}})`;
      case "deleteMstWatchlistItem":
        return `res, err := client.DeleteMstWatchlistItem(ctx, ${JSON.stringify(p.id || "")})`;
      case "createBusinessRiskCorrection":
        return `res, err := client.CreateBusinessRiskCorrection(ctx, &doslaw.CreateBusinessRiskCorrectionRequest{TaxCode: ${JSON.stringify(p.tax_code || "0101234567")}, EvidenceNote: ${JSON.stringify(p.evidence_note || "")}})`;
      default:
        return `res, err := client.${opId}(ctx)`;
    }
  }

  function buildSandboxCommands(mode, target, env, requestInfo, payloadObj) {
    const baseDomain = env === "beta" ? "https://beta-api.dos.ai" : "https://api.dos.ai";
    const restBaseUrl = `${baseDomain}/v1/law`;
    const mcpEndpoint = `${baseDomain}/mcp/law`;
    const escapedJsonSingle = (obj) => JSON.stringify(obj, null, 2).replace(/'/g, "'\\''");

    let curlCmd = "";
    if (mode === "rest") {
      const lines = [`curl -sS -X ${requestInfo.method} "${requestInfo.url}" \\`];
      lines.push('  -H "Authorization: Bearer $DOS_API_KEY" \\');
      if (requestInfo.body) {
        lines.push('  -H "Content-Type: application/json" \\');
        lines.push(`  -d '${escapedJsonSingle(requestInfo.body)}'`);
      } else {
        lines[lines.length - 1] = lines[lines.length - 1].replace(/ \\$/, "");
      }
      curlCmd = lines.join("\n");
    } else {
      curlCmd = [
        `curl -sS -X POST "${mcpEndpoint}" \\`,
        '  -H "Authorization: Bearer $DOS_API_KEY" \\',
        '  -H "Content-Type: application/json" \\',
        '  -H "Accept: application/json, text/event-stream" \\',
        '  -H "MCP-Protocol-Version: 2025-03-26" \\',
        `  -d '${escapedJsonSingle(requestInfo.body)}'`,
      ].join("\n");
    }

    let cliCmd = "";
    const uriArg =
      payloadObj.node_uri || payloadObj.doc_uri || payloadObj.doc_uri_or_node_uri || "";
    if (mode === "mcp") {
      const mcpCheckLine = `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check mcp-check --endpoint "${mcpEndpoint}" --api-key-env DOS_API_KEY`;
      cliCmd = uriArg
        ? `npx --package @dos.ai/law dos-law-check uri-check ${JSON.stringify(uriArg)}\n${mcpCheckLine}`
        : mcpCheckLine;
    } else if (target.id === "searchLaws" && payloadObj.query) {
      cliCmd = `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check rest-check --base-url "${restBaseUrl}" --api-key-env DOS_API_KEY --query ${JSON.stringify(payloadObj.query)}`;
    } else if (uriArg) {
      cliCmd = [
        `npx --package @dos.ai/law dos-law-check uri-check ${JSON.stringify(uriArg)}`,
        `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check rest-check --base-url "${restBaseUrl}" --api-key-env DOS_API_KEY`,
      ].join("\n");
    } else {
      cliCmd = `DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check rest-check --base-url "${restBaseUrl}" --api-key-env DOS_API_KEY`;
    }

    let tsCmd = "";
    if (mode === "mcp") {
      const tsOpts = ["apiKey: process.env.DOS_API_KEY!"];
      if (env === "beta") tsOpts.push(`endpoint: ${JSON.stringify(mcpEndpoint)}`);
      if (target.id === "initialize") {
        if (payloadObj.protocolVersion) {
          tsOpts.push(`protocolVersion: ${JSON.stringify(payloadObj.protocolVersion)}`);
        }
        if (payloadObj.clientInfo?.name) {
          tsOpts.push(`clientName: ${JSON.stringify(payloadObj.clientInfo.name)}`);
        }
        if (payloadObj.clientInfo?.version) {
          tsOpts.push(`clientVersion: ${JSON.stringify(payloadObj.clientInfo.version)}`);
        }
      }
      const clientOpts = `{ ${tsOpts.join(", ")} }`;
      let callExpr = "";
      if (target.id === "initialize") {
        callExpr = "const result = await mcp.initialize();";
      } else if (target.id === "tools/list") {
        callExpr = "const result = await mcp.listTools();";
      } else if (target.id === "search_laws") {
        callExpr = `const result = await mcp.searchLaws(${JSON.stringify(payloadObj, null, 2)});`;
      } else {
        callExpr = `const result = await mcp.callTool(${JSON.stringify(target.name)}, ${JSON.stringify(payloadObj, null, 2)});`;
      }
      tsCmd = [
        "// Requires $DOS_API_KEY in environment (never hardcode keys)",
        'import { DosLawMcpClient } from "@dos.ai/law";',
        "",
        `const mcp = new DosLawMcpClient(${clientOpts});`,
        callExpr,
        "console.log(result);",
      ].join("\n");
    } else {
      const clientOpts =
        env === "beta"
          ? `{ apiKey: process.env.DOS_API_KEY!, baseUrl: "${restBaseUrl}" }`
          : `{ apiKey: process.env.DOS_API_KEY! }`;
      let callExpr = "";
      if (target.id === "getWikiTopicBySlug") {
        const optsArg = payloadObj.include_stale ? ", { include_stale: true }" : "";
        callExpr = `const result = await client.getWikiTopicBySlug(${JSON.stringify(payloadObj.slug || "hoa-don-dien-tu-may-tinh-tien")}${optsArg});`;
      } else if (
        target.id === "deleteWatchSubscription" ||
        target.id === "deleteAnnotation" ||
        target.id === "deleteMstWatchlistItem"
      ) {
        callExpr = `const result = await client.${target.id}(${JSON.stringify(payloadObj.id || "01950000-0000-7000-8000-000000000001")});`;
      } else if (
        target.id === "listWatchSubscriptions" ||
        target.id === "listAnnotations" ||
        target.id === "getEntitlements"
      ) {
        callExpr = `const result = await client.${target.id}();`;
      } else {
        const tsMethod = target.id === "addMstWatchlistItems" ? "addMstWatchlist" : target.id;
        callExpr = `const result = await client.${tsMethod}(${JSON.stringify(payloadObj, null, 2)});`;
      }
      tsCmd = [
        "// Requires $DOS_API_KEY in environment (never hardcode keys)",
        'import { DosLawClient } from "@dos.ai/law";',
        "",
        `const client = new DosLawClient(${clientOpts});`,
        callExpr,
        "console.log(result);",
      ].join("\n");
    }

    let pyCmd = "";
    const pyKwargs = (obj) =>
      Object.entries(obj)
        .map(([k, v]) => `    ${k}=${formatPythonVal(v, 4, 1)}`)
        .join(",\n");
    if (mode === "mcp") {
      const pyInitArgs = ['api_key=os.environ["DOS_API_KEY"]'];
      if (env === "beta") pyInitArgs.push(`endpoint=${JSON.stringify(mcpEndpoint)}`);
      if (target.id === "initialize") {
        if (payloadObj.protocolVersion) {
          pyInitArgs.push(`protocol_version=${JSON.stringify(payloadObj.protocolVersion)}`);
        }
        if (payloadObj.clientInfo?.name) {
          pyInitArgs.push(`client_name=${JSON.stringify(payloadObj.clientInfo.name)}`);
        }
        if (payloadObj.clientInfo?.version) {
          pyInitArgs.push(`client_version=${JSON.stringify(payloadObj.clientInfo.version)}`);
        }
      }
      const initArg = pyInitArgs.join(", ");
      let callExpr = "";
      if (target.id === "initialize") {
        callExpr = "result = mcp.initialize()";
      } else if (target.id === "tools/list") {
        callExpr = "result = mcp.list_tools()";
      } else {
        const pyMethod = TOOL_PY_METHODS[target.name] || target.name;
        const kwargsStr = pyKwargs(payloadObj);
        callExpr = kwargsStr ? `result = mcp.${pyMethod}(\n${kwargsStr}\n)` : `result = mcp.${pyMethod}()`;
      }
      pyCmd = [
        "# Requires $DOS_API_KEY in environment (never hardcode keys)",
        "import os",
        "from dos_law import DosLawMcpClient",
        "",
        `mcp = DosLawMcpClient(${initArg})`,
        callExpr,
        "print(result)",
      ].join("\n");
    } else {
      const initArg =
        env === "beta"
          ? `api_key=os.environ["DOS_API_KEY"], base_url="${restBaseUrl}"`
          : `api_key=os.environ["DOS_API_KEY"]`;
      const pyMethod = REST_PY_METHODS[target.id] || target.id;
      let callExpr = "";
      if (target.id === "getWikiTopicBySlug") {
        callExpr = `result = client.get_wiki_topic_by_slug(${JSON.stringify(payloadObj.slug || "hoa-don-dien-tu-may-tinh-tien")}, include_stale=${payloadObj.include_stale ? "True" : "False"})`;
      } else if (
        target.id === "deleteWatchSubscription" ||
        target.id === "deleteAnnotation" ||
        target.id === "deleteMstWatchlistItem"
      ) {
        callExpr = `result = client.${pyMethod}(${JSON.stringify(payloadObj.id || "01950000-0000-7000-8000-000000000001")})`;
      } else if (target.id === "listWatchSubscriptions" || target.id === "listAnnotations") {
        callExpr = `result = client.${pyMethod}()`;
      } else {
        const kwargsStr = pyKwargs(payloadObj);
        callExpr = kwargsStr ? `result = client.${pyMethod}(\n${kwargsStr}\n)` : `result = client.${pyMethod}()`;
      }
      pyCmd = [
        "# Requires $DOS_API_KEY in environment (never hardcode keys)",
        "import os",
        "from dos_law import DosLawClient",
        "",
        `client = DosLawClient(${initArg})`,
        callExpr,
        "print(result)",
      ].join("\n");
    }

    let goCmd = "";
    if (mode === "mcp") {
      const goMcpOpts = ['os.Getenv("DOS_API_KEY")'];
      if (env === "beta") goMcpOpts.push(`doslaw.WithMCPEndpoint(${JSON.stringify(mcpEndpoint)})`);
      if (target.id === "initialize") {
        if (payloadObj.protocolVersion) {
          goMcpOpts.push(`doslaw.WithMCPProtocolVersion(${JSON.stringify(payloadObj.protocolVersion)})`);
        }
        if (payloadObj.clientInfo?.name || payloadObj.clientInfo?.version) {
          goMcpOpts.push(
            `doslaw.WithMCPClientInfo(${JSON.stringify(payloadObj.clientInfo?.name || "dos-law-go")}, ${JSON.stringify(payloadObj.clientInfo?.version || "0.8.0")})`
          );
        }
      }
      const mcpInit = `mcp, err := doslaw.NewMCPClient(${goMcpOpts.join(", ")})`;
      let callLine = "";
      if (target.id === "initialize") {
        callLine = "res, err := mcp.Initialize(ctx)\n\tif err != nil { log.Fatal(err) }\n\tfmt.Println(res.ProtocolVersion)";
      } else if (target.id === "tools/list") {
        callLine = "res, err := mcp.ListTools(ctx)\n\tif err != nil { log.Fatal(err) }\n\tfmt.Println(len(res.Tools))";
      } else {
        const argsJson = JSON.stringify(payloadObj);
        callLine = `var args map[string]any\n\t_ = json.Unmarshal([]byte(${JSON.stringify(argsJson)}), &args)\n\tres, err := mcp.CallTool(ctx, ${JSON.stringify(target.name)}, args)\n\tif err != nil { log.Fatal(err) }\n\tfmt.Println(res.IsError, res.StructuredContent)`;
      }
      const needsJsonImport = target.id !== "initialize" && target.id !== "tools/list";
      goCmd = [
        "// Requires $DOS_API_KEY in environment (never hardcode keys)",
        "package main",
        "",
        "import (",
        '\t"context"',
        ...(needsJsonImport ? ['\t"encoding/json"'] : []),
        '\t"fmt"',
        '\t"log"',
        '\t"os"',
        "",
        '\tdoslaw "github.com/DOS/Luat/sdks/go"',
        ")",
        "",
        "func main() {",
        "\tctx := context.Background()",
        `\t${mcpInit}`,
        "\tif err != nil { log.Fatal(err) }",
        `\t${callLine}`,
        "}",
      ].join("\n");
    } else {
      const restInit =
        env === "beta"
          ? `client, err := doslaw.NewClient(os.Getenv("DOS_API_KEY"), doslaw.WithBaseURL("${restBaseUrl}"))`
          : 'client, err := doslaw.NewClient(os.Getenv("DOS_API_KEY"))';
      const goCall = buildDynamicGoRestCall(target.id, payloadObj);
      goCmd = [
        "// Requires $DOS_API_KEY in environment (never hardcode keys)",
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
        `\t${restInit}`,
        "\tif err != nil { log.Fatal(err) }",
        `\t${goCall}`,
        "\tif err != nil { log.Fatal(err) }",
        "\tfmt.Println(res)",
        "}",
      ].join("\n");
    }

    return {
      curl: curlCmd,
      cli: cliCmd,
      typescript: tsCmd,
      python: pyCmd,
      go: goCmd,
    };
  }

  function simulateDomainPayload(opOrToolId, payloadObj) {
    switch (opOrToolId) {
      case "searchLaws":
      case "search_laws": {
        const pack = buildSearchEvidencePack(payloadObj);
        return { payload: pack, evidencePack: pack, structuredView: null, status: 200 };
      }
      case "getArticle":
      case "get_article": {
        const uri = payloadObj.node_uri || "vn/nd/2020/123-nd-cp/art-10/cl-2";
        const asOf = payloadObj.as_of_date || "2025-12-31";
        const item = buildEvidenceItemForUri(uri, asOf);
        const { parsed } = findCorpusEntryByUri(uri);
        const isEn = state.lang === "en";
        const breadcrumbs = [];
        if (parsed) {
          breadcrumbs.push({ node_uri: parsed.docUri, heading: item.title || item.doc_number });
          let acc = parsed.docUri;
          for (const seg of parsed.segments) {
            acc += `/${seg.raw}`;
            breadcrumbs.push({ node_uri: acc, heading: `${isEn ? seg.enLabel : seg.viLabel} ${seg.id}` });
          }
        } else {
          breadcrumbs.push({ node_uri: uri, heading: item.title || item.doc_number });
        }
        const pack = {
          query_as_of_date: asOf,
          answer_mode: "knowledge",
          confidence: item.quality_tier === "gold" ? "high" : "medium",
          evidence: [item],
          wiki_context: [],
          warnings:
            item.effectiveness_at_date === "expired"
              ? [`Provision ${item.doc_number} is replaced or expired as of ${asOf}.`]
              : [],
        };
        return {
          payload: { breadcrumbs, evidence_pack: pack },
          evidencePack: pack,
          structuredView: { kind: "article", breadcrumbs },
          status: 200,
        };
      }
      case "getLawAsOf":
      case "get_law_as_of": {
        const docUri = payloadObj.doc_uri || "vn/nd/2020/123-nd-cp";
        const asOf = payloadObj.as_of_date || "2025-12-31";
        const locale = payloadObj.locale === "en" ? "en" : "vi";
        const item = buildEvidenceItemForUri(docUri, asOf);
        const disclaimer =
          locale === "en"
            ? `Point-in-time consolidated text reconstructed at ${asOf} from official instruments; always cross-check official gazette.`
            : `Văn bản hợp nhất tái dựng tại thời điểm ${asOf} từ công báo/nguồn chính thức; luôn đối chiếu bản gốc khi áp dụng.`;
        const pack = {
          query_as_of_date: asOf,
          answer_mode: "knowledge",
          confidence: item.quality_tier === "gold" ? "high" : "medium",
          evidence: [item],
          wiki_context: [],
          warnings:
            item.effectiveness_at_date !== "effective"
              ? [`Document effectiveness status at ${asOf}: ${item.effectiveness_at_date}.`]
              : [],
        };
        const out = {
          doc_uri: docUri,
          as_of_date: asOf,
          consolidation_type: item.doc_type === "vbhn" ? "official_consolidated" : "synthesized",
          official_source_disclaimer: disclaimer,
          evidence_pack: pack,
        };
        return {
          payload: out,
          evidencePack: pack,
          structuredView: { kind: "law_as_of", data: out },
          status: 200,
        };
      }
      case "checkEffectiveness":
      case "check_effectiveness": {
        const uri = payloadObj.doc_uri_or_node_uri || "vn/nd/2020/123-nd-cp/art-10/cl-2";
        const asOf = payloadObj.as_of_date || "2025-12-31";
        const item = buildEvidenceItemForUri(uri, asOf);
        const modifyingEdges = (item.related_modifications || []).map((m, idx) => ({
          edge_id: `01950000-0000-7000-8000-00000000030${idx + 1}`,
          relation_type: m.relation_type === "replaced_by" ? "replaces" : m.relation_type,
          source_node_uri: m.target_uri || "vn/nd/2026/254-nd-cp",
          effective_from: m.effective_from,
        }));
        const warnings =
          item.effectiveness_at_date === "expired"
            ? [
                `Replaced effective ${item.valid_range?.[1] || "2026-07-01"} (${item.related_modifications?.[0]?.target_doc || "newer instrument"}).`,
              ]
            : item.effectiveness_at_date === "not_yet_effective"
              ? [`Not yet effective until ${item.valid_range?.[0]}.`]
              : [];
        const out = {
          uri,
          as_of_date: asOf,
          effectiveness_status: item.effectiveness_at_date,
          valid_range: item.valid_range,
          modifying_edges: modifyingEdges,
          warnings,
        };
        const pack = {
          query_as_of_date: asOf,
          answer_mode: "knowledge",
          confidence: item.quality_tier === "gold" ? "high" : "medium",
          evidence: [item],
          wiki_context: [],
          warnings,
        };
        return {
          payload: out,
          evidencePack: pack,
          structuredView: { kind: "effectiveness", data: out },
          status: 200,
        };
      }
      case "compareVersions":
      case "compare_versions": {
        const uri = payloadObj.node_uri || "vn/nd/2020/123-nd-cp/art-10/cl-2";
        const dateA = payloadObj.date_a || "2022-07-01";
        const dateB = payloadObj.date_b || "2026-01-01";
        const itemA = buildEvidenceItemForUri(uri, dateA);
        const itemB = buildEvidenceItemForUri(uri, dateB);
        const changed =
          itemA.effectiveness_at_date !== itemB.effectiveness_at_date ||
          (dateA < "2025-06-01" && dateB >= "2025-06-01");
        const diffHunks = changed
          ? [
              {
                op: "equal",
                text_a: "Ký hiệu mẫu số hóa đơn, ký hiệu hóa đơn, số hóa đơn",
                text_b: "Ký hiệu mẫu số hóa đơn, ký hiệu hóa đơn, số hóa đơn",
              },
              {
                op: "replace",
                text_a: "theo quy định tại Nghị định 123/2020/NĐ-CP.",
                text_b: "bổ sung hóa đơn điện tử khởi tạo từ máy tính tiền kết nối cơ quan thuế.",
              },
            ]
          : [
              {
                op: "equal",
                text_a: itemA.excerpt,
                text_b: itemB.excerpt,
              },
            ];
        const out = {
          node_uri: uri,
          date_a: dateA,
          date_b: dateB,
          version_a_id: itemA.version_id,
          version_b_id: changed ? "01950000-0000-7000-8000-000000000099" : itemB.version_id,
          changed,
          diff_hunks: diffHunks,
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "compare", data: out },
          status: 200,
        };
      }
      case "getRelatedLaws":
      case "get_related_laws": {
        const docUri = payloadObj.doc_uri || "vn/nd/2020/123-nd-cp";
        const depth = Number.isFinite(payloadObj.depth) ? payloadObj.depth : 2;
        const filterTypes =
          Array.isArray(payloadObj.relation_types) && payloadObj.relation_types.length > 0
            ? new Set(payloadObj.relation_types)
            : null;
        const allEdges = [
          {
            edge_id: "01950000-0000-7000-8000-000000000401",
            source_node_uri: "vn/tt/2021/78-2021-tt-btc",
            target_node_uri: docUri,
            relation_type: "guides",
            valid_range: ["2022-07-01", null],
            confidence: 0.98,
          },
          {
            edge_id: "01950000-0000-7000-8000-000000000402",
            source_node_uri: docUri,
            target_node_uri: "vn/luat/2019/38-2019-qh14",
            relation_type: "implements",
            valid_range: ["2022-07-01", null],
            confidence: 0.99,
          },
          {
            edge_id: "01950000-0000-7000-8000-000000000403",
            source_node_uri: "vn/nd/2026/254-nd-cp",
            target_node_uri: docUri,
            relation_type: "replaces",
            valid_range: ["2026-07-01", null],
            confidence: 0.97,
          },
        ];
        const edges = filterTypes
          ? allEdges.filter((e) => filterTypes.has(e.relation_type))
          : allEdges;
        const out = { root_doc_uri: docUri, depth, edges };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "related", data: out },
          status: 200,
        };
      }
      case "getRecentChanges":
      case "get_recent_changes": {
        const sinceDate = payloadObj.since_date || "2026-01-01";
        const impactFilter = payloadObj.impact_level || null;
        const allChanges = [
          {
            doc_uri: "vn/nd/2026/254-nd-cp",
            doc_number: "254/2026/ND-CP",
            title: "Nghị định thay thế một số quy định về hóa đơn điện tử và quản lý chứng từ số",
            change_type: "upcoming_effective",
            effective_from: "2026-07-01",
            impact_level: "high",
            preliminary: false,
            domains: ["tax", "e-invoices"],
          },
          {
            doc_uri: "vn/nq/2025/01-2025-nq-hdnd",
            doc_number: "01/2025/NQ-HĐND",
            title: "Nghị quyết quy định mức thu phí, lệ phí tại Thành phố Hà Nội",
            change_type: "published",
            effective_from: "2025-02-01",
            impact_level: "medium",
            preliminary: true,
            domains: ["administrative", "tax"],
          },
        ];
        const changes = impactFilter
          ? allChanges.filter((c) => c.impact_level === impactFilter)
          : allChanges;
        const out = { since_date: sinceDate, changes };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "recent_changes", data: out },
          status: 200,
        };
      }
      case "browseCatalog": {
        const asOf = payloadObj.as_of_date || "2026-12-12";
        const page = Number.isInteger(payloadObj.page) && payloadObj.page >= 1 ? payloadObj.page : 1;
        const limit =
          Number.isInteger(payloadObj.limit) && payloadObj.limit >= 1 ? Math.min(100, payloadObj.limit) : 20;
        const baseItems = Object.values(SANDBOX_CORPUS).map((doc) => ({
          doc_uri: doc.doc_uri,
          doc_number: doc.doc_number,
          title: doc.title,
          doc_type: doc.doc_type,
          doc_type_label: doc.doc_type_label,
          issuer: doc.issuer,
          issued_date: doc.issued_date,
          effective_date: doc.effective_date,
          domains: doc.domains,
          effectiveness_status: resolveSandboxEffectiveness(doc.valid_range, asOf),
          official_url: doc.official_url,
          quality_tier: doc.quality_tier,
          jurisdiction_scope: doc.jurisdiction_scope,
          province_code: doc.province_code,
          province_name: doc.province_name,
        }));
        const items = filterSandboxDocs(baseItems, payloadObj, "effectiveness_status");
        const offset = (page - 1) * limit;
        const out = {
          items: items.slice(offset, offset + limit),
          pagination: {
            page,
            limit,
            total_items: items.length,
            total_pages: Math.max(1, Math.ceil(items.length / limit)),
          },
          facets: {
            total_documents: items.length,
            counts_by_domain: [
              {
                key: "tax",
                label: "Thuế",
                count: items.filter((i) => i.domains.includes("tax")).length,
              },
              {
                key: "enterprise",
                label: "Doanh nghiệp",
                count: items.filter((i) => i.domains.includes("enterprise")).length,
              },
            ],
            counts_by_doc_type: [
              {
                key: "luat",
                label: "Luật",
                count: items.filter((i) => i.doc_type === "luat").length,
              },
              {
                key: "nd",
                label: "Nghị định",
                count: items.filter((i) => i.doc_type === "nd").length,
              },
            ],
            counts_by_scope: [
              {
                key: "central",
                label: "Trung ương",
                count: items.filter((i) => i.jurisdiction_scope === "central").length,
              },
              {
                key: "provincial",
                label: "Địa phương",
                count: items.filter((i) => i.jurisdiction_scope === "provincial").length,
              },
            ],
          },
          as_of_date: asOf,
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "catalog", data: out },
          status: 200,
        };
      }
      case "getWikiTopic":
      case "get_wiki_topic":
      case "getWikiTopicBySlug": {
        const slug = payloadObj.slug || payloadObj.slug_or_query || "hoa-don-dien-tu-may-tinh-tien";
        const out = {
          page_id: "01950000-0000-7000-8000-000000000201",
          slug,
          category: "e-invoices",
          title: "Hóa đơn điện tử khởi tạo từ máy tính tiền",
          summary_md:
            "Doanh nghiệp, hộ kinh doanh nộp thuế kê khai có hoạt động cung cấp hàng hóa, dịch vụ trực tiếp đến người tiêu dùng áp dụng hóa đơn điện tử khởi tạo từ máy tính tiền theo Nghị định 123/2020/NĐ-CP và Thông tư 78/2021/TT-BTC.",
          as_of_date: "2026-01-01",
          verification_status: payloadObj.include_stale ? "stale" : "verified",
          staleness_reason: payloadObj.include_stale ? "Pending review against 254/2026/ND-CP" : null,
          source_version_ids: [
            "01950000-0000-7000-8000-000000000001",
            "01950000-0000-7000-8000-000000000002",
          ],
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "wiki", data: out },
          status: 200,
        };
      }
      case "verifyCitation":
      case "verify_citation": {
        const asOf = payloadObj.as_of_date || "2026-01-01";
        const citedDoc = String(payloadObj.cited_doc_number || "123/2020/NĐ-CP");
        const matched = Object.values(SANDBOX_CORPUS).find(
          (d) =>
            d.doc_number.toLowerCase() === citedDoc.toLowerCase() ||
            (citedDoc.includes("123/2020") && d.doc_number === "123/2020/ND-CP")
        );
        const item = buildEvidenceItemForUri(
          matched ? matched.default_node_uri : "vn/nd/2020/123-nd-cp/art-10/cl-2",
          asOf
        );
        const effectiveOnDate = item.effectiveness_at_date === "effective";
        const verdict =
          item.effectiveness_at_date === "expired"
            ? "expired"
            : citedDoc.includes("999")
              ? "not_found"
              : "supported";
        const warnings =
          verdict === "expired"
            ? [`Cited instrument ${citedDoc} is expired as of ${asOf}.`]
            : [];
        const pack = {
          query_as_of_date: asOf,
          answer_mode: "knowledge",
          confidence: verdict === "not_found" ? "insufficient_evidence" : "high",
          evidence: verdict === "not_found" ? [] : [item],
          wiki_context: [],
          warnings,
        };
        const out = {
          verdict,
          citation_exists: verdict !== "not_found",
          effective_on_date: verdict === "not_found" ? null : effectiveOnDate,
          evidence_pack: pack,
        };
        return {
          payload: out,
          evidencePack: pack,
          structuredView: { kind: "verify_citation", data: out },
          status: 200,
        };
      }
      case "checkObligations":
      case "check_obligations": {
        const periodYm = payloadObj.period_ym || "2026-07";
        const entityType = payloadObj.entity_profile?.entity_type || "sme";
        const taxMethod = payloadObj.entity_profile?.tax_method || "deduction";
        const out = {
          period_ym: periodYm,
          obligations: [
            {
              rule_id: "01950000-0000-7000-8000-000000000501",
              rule_code: `VAT_${entityType.toUpperCase()}_${taxMethod.toUpperCase()}_MONTHLY`,
              domain: "tax",
              title: `Kê khai thuế GTGT kỳ ${periodYm} (${entityType.toUpperCase()} · ${taxMethod})`,
              due_date: `${periodYm}-20`,
              status: "human_approved",
              source_version_ids: ["01950000-0000-7000-8000-000000000005"],
              details_jsonb: {
                entity_type: entityType,
                tax_method: taxMethod,
                legal_basis: "38/2019/QH14",
              },
            },
            {
              rule_id: "01950000-0000-7000-8000-000000000502",
              rule_code: "EINVOICE_POS_TRANSMISSION",
              domain: "e-invoices",
              title: "Chuyển dữ liệu hóa đơn điện tử khởi tạo từ máy tính tiền cuối ngày",
              due_date: `${periodYm}-28`,
              status: "human_approved",
              source_version_ids: ["01950000-0000-7000-8000-000000000002"],
              details_jsonb: {
                legal_basis: "78/2021/TT-BTC Điều 8",
              },
            },
          ],
          warnings: [],
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "obligations", data: out },
          status: 200,
        };
      }
      case "searchCaseLawPrecedents":
      case "search_precedents": {
        const domain = payloadObj.domain || "dan-su";
        const status = payloadObj.status || "active";
        const page = Number(payloadObj.page || 1);
        const limit = Number(payloadObj.limit || 20);
        const out = {
          items: [
            {
              id: "01960000-0000-7000-8000-000000000001",
              slug: "an-le-so-01-2016-al",
              precedent_number: "Án lệ số 01/2016/AL",
              title: "Về vụ án Giết người",
              decision_number: "220/QĐ-CA",
              promulgated_date: "2016-04-06",
              effective_date: "2016-06-01",
              status,
              domain_slug: domain,
              legal_issue: "Xác định đồng phạm trong vụ án hình sự.",
              situation_summary: "Tình huống án lệ về hành vi đồng phạm.",
              legal_solution: "Giải pháp pháp lý theo Án lệ số 01/2016/AL.",
              source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001",
              updated_at: "2026-12-18T00:00:00Z",
              legal_basis_count: 1,
              linked_legal_basis_count: 1,
            },
          ],
          total: 1,
          page,
          limit,
          facets: {
            domains: [{ domain_slug: domain, count: 1 }],
            statuses: [{ status, count: 1 }],
            years: [{ year: 2016, count: 1 }],
          },
        };
        return {
          body: out,
          structuredView: { kind: "json", data: out },
          status: 200,
        };
      }
      case "listTemplates":
      case "search_templates": {
        const requestedStatus = payloadObj.status || "all";
        const allItems = [
          {
            id: "proc:1.000123-mau-01",
            title: "Đơn đề nghị cấp giấy chứng nhận đăng ký doanh nghiệp",
            form_code: "Mẫu số 01",
            source_type: "procedure_attachment",
            domain: "Doanh nghiệp",
            issuing_body: "Bộ Kế hoạch và Đầu tư",
            legal_basis_doc_uri: "vn/nd/2021/01-2021-nd-cp",
            legal_basis_doc_number: "01/2021/NĐ-CP",
            effectiveness_status: "expired",
            drift_alert: true,
            drift_severity: "expired",
            drift_message:
              "Nghị định 01/2021/NĐ-CP đã hết hiệu lực (thay thế bởi Nghị định 168/2025/NĐ-CP từ 2025-07-01); kiểm tra biểu mẫu mới nhất trên DVCQG.",
            download_url: "https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx",
            file_type: "docx",
            reader_node_uri: "vn/nd/2021/01-2021-nd-cp/app-1",
            procedure_code: "1.000123",
            procedure_slug: "dang-ky-doanh-nghiep",
            procedure_name: "Đăng ký thành lập doanh nghiệp",
            updated_at: "2026-12-20T00:00:00Z",
          },
        ];
        const items =
          requestedStatus === "all" || requestedStatus === "expired" ? allItems : [];
        const out = {
          items,
          pagination: {
            page: 1,
            limit: 20,
            total_items: items.length,
            total_pages: items.length > 0 ? 1 : 0,
          },
          as_of_date: payloadObj.as_of_date || "2026-12-20",
          filters: {
            q: payloadObj.q || null,
            domain: payloadObj.domain || null,
            source_type: payloadObj.source_type || "all",
            status: requestedStatus,
          },
          counts_by_source: { all: items.length, procedure: items.length, appendix: 0 },
          available_domains: ["Doanh nghiệp"],
        };
        return {
          body: out,
          structuredView: { kind: "json", data: out },
          status: 200,
        };
      }
      case "downloadTemplateDocx": {
        const templateId = payloadObj.id || "curated:hdld-xac-dinh-thoi-han";
        const slug = templateId.startsWith("curated:") ? templateId.slice(8) : "template";
        const out = {
          note: "Offline sandbox preview of binary .docx response (HTTP 200 OOXML bytes)",
          content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          content_disposition: `attachment; filename="${slug}.docx"`,
          template_id: templateId,
          magic_bytes_hex: "504b0304",
        };
        return {
          body: out,
          structuredView: { kind: "json", data: out },
          status: 200,
        };
      }
      case "getTemplateById":
      case "get_template": {
        const templateId = payloadObj.id || "proc:1.000123-mau-01";
        const out = {
          id: templateId,
          title: "Đơn đề nghị cấp giấy chứng nhận đăng ký doanh nghiệp",
          form_code: "Mẫu số 01",
          source_type: "procedure_attachment",
          domain: "Doanh nghiệp",
          issuing_body: "Bộ Kế hoạch và Đầu tư",
          legal_basis_doc_uri: "vn/nd/2021/01-2021-nd-cp",
          legal_basis_doc_number: "01/2021/NĐ-CP",
          effectiveness_status: "expired",
          drift_alert: true,
          drift_severity: "expired",
          drift_message:
            "Nghị định 01/2021/NĐ-CP đã hết hiệu lực (thay thế bởi Nghị định 168/2025/NĐ-CP từ 2025-07-01); kiểm tra biểu mẫu mới nhất trên DVCQG.",
          download_url: "https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx",
          file_type: "docx",
          reader_node_uri: "vn/nd/2021/01-2021-nd-cp/app-1",
          procedure_code: "1.000123",
          procedure_slug: "dang-ky-doanh-nghiep",
          procedure_name: "Đăng ký thành lập doanh nghiệp",
          updated_at: "2026-12-20T00:00:00Z",
          as_of_date: payloadObj.as_of_date || "2026-12-20",
          file_name: "mau-01.docx",
          component_name: "Hồ sơ đăng ký doanh nghiệp",
          preview_text: "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM...",
          legal_bases: [
            {
              doc_uri: "vn/nd/2021/01-2021-nd-cp",
              doc_number: "01/2021/NĐ-CP",
              doc_title: "Nghị định về đăng ký doanh nghiệp",
              effectiveness_status: "expired",
              drift_alert: true,
              drift_severity: "expired",
              drift_message:
                "Nghị định 01/2021/NĐ-CP đã hết hiệu lực (thay thế bởi Nghị định 168/2025/NĐ-CP từ 2025-07-01); kiểm tra biểu mẫu mới nhất trên DVCQG.",
            },
          ],
          source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
        };
        return {
          body: out,
          structuredView: { kind: "json", data: out },
          status: 200,
        };
      }
      case "getCaseLawPrecedent":
      case "get_precedent": {
        const slug = payloadObj.slug || "an-le-so-01-2016-al";
        const out = {
          id: "01960000-0000-7000-8000-000000000001",
          slug,
          precedent_number: "Án lệ số 01/2016/AL",
          title: "Về vụ án Giết người",
          decision_number: "220/QĐ-CA",
          promulgated_date: "2016-04-06",
          effective_date: "2016-06-01",
          status: "active",
          domain_slug: "hinh-su",
          legal_issue: "Xác định đồng phạm trong vụ án hình sự.",
          situation_summary: "Tình huống án lệ về hành vi đồng phạm.",
          legal_solution: "Giải pháp pháp lý theo Án lệ số 01/2016/AL.",
          source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001",
          updated_at: "2026-12-18T00:00:00Z",
          legal_basis_count: 1,
          linked_legal_basis_count: 1,
          full_text: "Toàn văn Án lệ số 01/2016/AL do Hội đồng Thẩm phán Tòa án nhân dân tối cao công bố.",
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
        return {
          body: out,
          structuredView: { kind: "json", data: out },
          status: 200,
        };
      }
      case "assessRegulatoryImpact":
      case "assess_regulatory_impact": {
        const targetUri =
          payloadObj.node_uri || payloadObj.doc_uri || "vn/nd/2020/123-nd-cp/art-10/cl-2";
        const dateA = payloadObj.date_a || "2025-01-01";
        const dateB = payloadObj.date_b || "2026-07-01";
        const entityType = payloadObj.entity_profile?.entity_type || "sme";
        const out = {
          target_uri: targetUri,
          date_a: dateA,
          date_b: dateB,
          impact_level: "high",
          added_obligations: [
            {
              rule_id: "01950000-0000-7000-8000-000000000701",
              rule_code: "EINVOICE_POS_SYNC_2025",
              domain: "e-invoices",
              title: "Áp dụng hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu cơ quan thuế",
              due_date: dateB,
              status: "human_approved",
              source_version_ids: ["01950000-0000-7000-8000-000000000070"],
              details_jsonb: {
                entity_type: entityType,
                legal_basis: "70/2025/NĐ-CP",
              },
            },
          ],
          modified_obligations: [
            {
              rule_code: "VAT_NONCASH_THRESHOLD",
              domain: "tax",
              title: "Ngưỡng chứng từ thanh toán không dùng tiền mặt khấu trừ thuế GTGT",
              before: {
                rule_id: "01950000-0000-7000-8000-000000000702",
                rule_code: "VAT_NONCASH_THRESHOLD",
                domain: "tax",
                title: "Ngưỡng thanh toán không dùng tiền mặt >= 20.000.000 VND",
                due_date: null,
                status: "human_approved",
                source_version_ids: ["01950000-0000-7000-8000-000000000005"],
                details_jsonb: { threshold_vnd: 20000000 },
              },
              after: {
                rule_id: "01950000-0000-7000-8000-000000000703",
                rule_code: "VAT_NONCASH_THRESHOLD",
                domain: "tax",
                title: "Ngưỡng thanh toán không dùng tiền mặt >= 5.000.000 VND",
                due_date: null,
                status: "human_approved",
                source_version_ids: ["01950000-0000-7000-8000-000000000070"],
                details_jsonb: { threshold_vnd: 5000000 },
              },
              changed_fields: ["details_jsonb.threshold_vnd", "title"],
              change_summary: "Giảm ngưỡng chứng từ thanh toán không dùng tiền mặt từ 20.000.000 VND xuống 5.000.000 VND.",
            },
          ],
          removed_obligations: [],
          affected_rule_codes: ["EINVOICE_POS_SYNC_2025", "VAT_NONCASH_THRESHOLD"],
          action_items: [
            "Rà soát quy trình lập hóa đơn điện tử khởi tạo từ máy tính tiền theo Nghị định 70/2025/NĐ-CP.",
            "Cập nhật quy chế thanh toán không dùng tiền mặt cho hóa đơn từ 5.000.000 VND trở lên.",
          ],
          transition_notes: [
            `Đối chiếu thay đổi pháp lý giữa ${dateA} và ${dateB} dựa trên quy tắc đã duyệt (human_approved).`,
          ],
          diff_summary: {
            node_uri: targetUri,
            version_a_id: "01950000-0000-7000-8000-000000000005",
            version_b_id: "01950000-0000-7000-8000-000000000070",
            changed: true,
            added_hunks: 2,
            deleted_hunks: 0,
            replaced_hunks: 1,
            amending_doc_number: "70/2025/NĐ-CP",
            amending_doc_uri: "vn/nd/2025/70-nd-cp",
            amendment_effective_date: "2025-06-01",
          },
          source_version_ids: [
            "01950000-0000-7000-8000-000000000005",
            "01950000-0000-7000-8000-000000000070",
          ],
          human_review_required: true,
          warnings: [],
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "json", data: out },
          status: 200,
        };
      }
      case "subscribeChanges":
      case "subscribe_changes": {
        let host = "api.example.vn";
        try {
          host = new URL(payloadObj.webhook_url || "https://api.example.vn/webhooks/dos-law").hostname;
        } catch {}
        const out = {
          subscription_id: "01950000-0000-7000-8000-000000000601",
          domains: payloadObj.domains || ["tax", "e-invoices"],
          doc_uris: Array.isArray(payloadObj.doc_uris) ? payloadObj.doc_uris : [],
          entity_profile_id: payloadObj.entity_profile_id || null,
          webhook_url_host: host,
          signing_secret_once: "whsec_sandbox_demo_only_not_a_real_secret_0001",
          created_at: "2026-12-16T10:00:00Z",
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "watch_create", data: out },
          status: 201,
        };
      }
      case "listWatchSubscriptions": {
        const out = {
          subscriptions: [
            {
              subscription_id: "01950000-0000-7000-8000-000000000601",
              domains: ["tax", "e-invoices"],
              doc_uris: ["vn/nd/2020/123-nd-cp"],
              entity_profile_id: null,
              webhook_url_host: "api.example.vn",
              active: true,
              created_at: "2026-12-16T10:00:00Z",
            },
          ],
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "watch_list", data: out },
          status: 200,
        };
      }
      case "deleteWatchSubscription":
      case "deleteAnnotation": {
        const out = { deleted: true };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "deleted", id: payloadObj.id, data: out },
          status: 200,
        };
      }
      case "getEntitlements": {
        const out = {
          tier: "usage_based_cloud",
          watchlist_plan: "business",
          watchlist_max_msts: 200,
          can_write: true,
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "entitlements", data: out },
          status: 200,
        };
      }
      case "checkBusinessRisk":
      case "check_business_risk": {
        const taxCode = payloadObj.tax_code || "0101234567";
        const out = {
          tax_code: taxCode,
          evaluated_at: "2026-12-17T08:00:00Z",
          entity_profile: {
            entity_kind: taxCode.length === 12 ? "household" : taxCode.includes("-") ? "branch" : "enterprise",
            official_name: "CÔNG TY TNHH MẪU KIỂM THỬ SANDBOX",
            official_address: "Số 10 Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh",
            tax_department: "Chi cục Thuế Quận 1",
            tax_status_code: "00",
            tax_status_verbatim: "NNT đang hoạt động (đã được cấp GCN ĐKT)",
            primary_industry: { code: "4690", name: "Bán buôn tổng hợp" },
            industries: [{ code: "4690", name: "Bán buôn tổng hợp" }],
            provider: "casso_idkit",
            degraded: false,
            fetched_at: "2026-12-17T08:00:00Z",
          },
          overall_status: "no_adverse_record",
          confirmed_signals: [],
          upcoming_notices: [],
          fuzzy_candidates: [],
          official_deep_links: {
            gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
            gdt_invoice_risk_lookup: "https://tracuuhoadon.gdt.gov.vn/",
            gdt_public_disclosure: "https://congkhaithongtin.gdt.gov.vn/",
            moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
            procurement_violators: "https://muasamcong.mof.gov.vn/",
            court_judgments_search: "https://congbobanan.toaan.gov.vn/",
          },
          coverage_disclaimers: [
            "Dữ liệu mô phỏng offline Sandbox — kiểm tra trực tiếp trên cổng Tổng cục Thuế trước khi quyết định pháp lý.",
          ],
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "business_risk", data: out },
          status: 200,
        };
      }
      case "checkInvoiceVendorRisk":
      case "check_invoice_vendor_risk": {
        const taxCode = payloadObj.tax_code || "0101234567";
        const invoiceDate = payloadObj.invoice_date || "2026-03-15";
        const threshold = invoiceDate < "2025-07-01" ? 20000000 : 5000000;
        const out = {
          tax_code: taxCode,
          invoice_date: invoiceDate,
          temporal_verdict: "no_notice_recorded_verify_directly",
          applicable_regime: {
            regime_label: invoiceDate < "2025-07-01" ? "Luật Thuế GTGT 13/2008/QH12" : "Luật Thuế GTGT 48/2024/QH15",
            gate4_approved: true,
            cashless_threshold_vnd: threshold,
            cashless_proof_required: "mandatory",
          },
          earliest_subsequent_adverse_notice_date: null,
          triggering_notices: [],
          statutory_citations: [
            {
              node_uri: "vn/luat/2024/48-2024-qh15/art-14",
              doc_number: "48/2024/QH15",
              heading: "Điều 14. Khấu trừ thuế giá trị gia tăng đầu vào",
            },
          ],
          explanatory_dossier_checklist: [
            {
              item_code: "CASHLESS_PAYMENT_PROOF",
              title_vi: "Chứng từ thanh toán không dùng tiền mặt",
              required_level: "mandatory",
              notes_vi: "Bắt buộc đối với giao dịch đạt ngưỡng thanh toán không dùng tiền mặt theo kỳ hiệu lực.",
            },
          ],
          warnings: [],
          business_risk_summary: {
            tax_code: taxCode,
            evaluated_at: "2026-12-17T08:00:00Z",
            entity_profile: {
              entity_kind: "enterprise",
              official_name: "CÔNG TY TNHH MẪU KIỂM THỬ SANDBOX",
              official_address: "Số 10 Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh",
              tax_department: "Chi cục Thuế Quận 1",
              tax_status_code: "00",
              tax_status_verbatim: "NNT đang hoạt động (đã được cấp GCN ĐKT)",
              primary_industry: null,
              industries: [],
              provider: "casso_idkit",
              degraded: false,
              fetched_at: "2026-12-17T08:00:00Z",
            },
            overall_status: "no_adverse_record",
            confirmed_signals: [],
            fuzzy_candidates: [],
            official_deep_links: {
              gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
              gdt_invoice_risk_lookup: "https://tracuuhoadon.gdt.gov.vn/",
              gdt_public_disclosure: "https://congkhaithongtin.gdt.gov.vn/",
              moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
              procurement_violators: "https://muasamcong.mof.gov.vn/",
              court_judgments_search: "https://congbobanan.toaan.gov.vn/",
            },
            coverage_disclaimers: [
              "Dữ liệu mô phỏng offline Sandbox — đối chiếu trực tiếp trên tracuuhoadon.gdt.gov.vn.",
            ],
          },
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "invoice_risk", data: out },
          status: 200,
        };
      }
      case "listMstWatchlist": {
        const out = {
          subscription_id: "01950000-0000-7000-8000-000000000601",
          items: [
            {
              item_id: "01950000-0000-7000-8000-000000000010",
              subscription_id: "01950000-0000-7000-8000-000000000601",
              tax_code: "0101234567",
              label: "Nhà cung cấp vật tư chính",
              last_tax_status_code: "00",
              last_active_risk_count: 0,
              last_risk_digest: null,
              last_checked_at: "2026-12-17T08:00:00Z",
              created_at: "2026-12-01T08:00:00Z",
              updated_at: "2026-12-17T08:00:00Z",
            },
          ],
          total: 1,
          watchlist_plan: "business",
          watchlist_max_msts: 200,
          sweep_cadence: "daily",
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "watchlist_list", data: out },
          status: 200,
        };
      }
      case "addMstWatchlistItems": {
        const out = {
          subscription_id: "01950000-0000-7000-8000-000000000601",
          added: [
            {
              item_id: "01950000-0000-7000-8000-000000000010",
              subscription_id: "01950000-0000-7000-8000-000000000601",
              tax_code: "0101234567",
              label: "Nhà cung cấp vật tư chính",
              last_tax_status_code: null,
              last_active_risk_count: 0,
              last_risk_digest: null,
              last_checked_at: null,
              created_at: "2026-12-17T08:00:00Z",
              updated_at: "2026-12-17T08:00:00Z",
            },
          ],
          skipped_duplicates: [],
          total_watched: 1,
          watchlist_max_msts: 200,
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "watchlist_add", data: out },
          status: 201,
        };
      }
      case "deleteMstWatchlistItem": {
        const out = {
          deleted: true,
          item_id: payloadObj.id || "01950000-0000-7000-8000-000000000010",
          tax_code: "0101234567",
          total_watched: 0,
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "deleted", id: out.item_id, data: out },
          status: 200,
        };
      }
      case "createBusinessRiskCorrection": {
        const out = {
          request_id: "01950000-0000-7000-8000-000000000801",
          tax_code: payloadObj.tax_code || "0101234567",
          status: "open",
          created_at: "2026-12-17T08:00:00Z",
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "risk_correction", data: out },
          status: 201,
        };
      }
      case "submitFeedback": {
        const out = {
          ticketId: "01950000-0000-7000-8000-000000000701",
          status: "queued_for_review",
          submittedAt: "2026-12-16T10:00:00Z",
          category: payloadObj.category || "effectiveness_status",
          sanitizedTarget: payloadObj.node_uri || payloadObj.doc_number || "vn/nd/2020/123-nd-cp",
          previewMode: false,
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "feedback", data: out },
          status: 201,
        };
      }
      case "listAnnotations": {
        const out = [
          {
            id: "01950000-0000-7000-8000-000000000009",
            kind: "bookmark",
            nodeUri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
            title: "Theo dõi quy định hóa đơn điện tử Điều 10 Khoản 2",
            noteBody: "Kiểm tra lại trước kỳ kê khai quý tới.",
            updatedAt: "2026-12-16T10:00:00Z",
          },
        ];
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "annotations_list", data: out },
          status: 200,
        };
      }
      case "createAnnotation": {
        const out = {
          id: "01950000-0000-7000-8000-000000000009",
          kind: payloadObj.kind || "bookmark",
          nodeUri: payloadObj.node_uri || "vn/nd/2020/123-nd-cp/art-10/cl-2",
          title: payloadObj.title || "Theo dõi quy định hóa đơn điện tử",
          noteBody: payloadObj.note_body || "",
          updatedAt: "2026-12-16T10:00:00Z",
        };
        return {
          payload: out,
          evidencePack: null,
          structuredView: { kind: "annotations_list", data: [out] },
          status: 201,
        };
      }
      default:
        return { payload: { ok: true }, evidencePack: null, structuredView: null, status: 200 };
    }
  }

  function simulateSandboxExecution(mode, targetId, rawValues, env = "prod") {
    const target = getSandboxTarget(mode, targetId);
    if (!target) return null;

    const baseDomain = env === "beta" ? "https://beta-api.dos.ai" : "https://api.dos.ai";
    const validation = validateSandboxInputs(mode, target, rawValues);
    const payloadObj = buildPayloadFromNormalized(mode, target, validation.normalized);

    let requestInfo;
    if (mode === "rest") {
      let resolvedPath = target.path;
      for (const p of target.parameters || []) {
        if (p.in === "path") {
          const val = payloadObj[p.name] || "01950000-0000-7000-8000-000000000001";
          resolvedPath = resolvedPath.replace(`{${p.name}}`, encodeURIComponent(String(val)));
        }
      }
      const queryObj = {};
      for (const p of target.parameters || []) {
        if (p.in === "query" && payloadObj[p.name] !== undefined && payloadObj[p.name] !== "") {
          queryObj[p.name] = payloadObj[p.name];
        }
      }
      const qs = new URLSearchParams(
        Object.entries(queryObj).map(([k, v]) => [k, String(v)])
      ).toString();
      const fullUrl = `${baseDomain}/v1/law${resolvedPath}${qs ? `?${qs}` : ""}`;
      const bodyObj =
        target.method === "POST" || target.method === "PUT" || target.method === "PATCH"
          ? payloadObj
          : null;
      requestInfo = {
        method: target.method,
        url: fullUrl,
        headers: {
          Authorization: "Bearer $DOS_API_KEY",
          ...(bodyObj ? { "Content-Type": "application/json" } : {}),
        },
        body: bodyObj,
      };
    } else {
      const rpcUrl = `${baseDomain}/mcp/law`;
      const rpcBody =
        target.kind === "protocol"
          ? {
              jsonrpc: "2.0",
              id: 1,
              method: target.rpcMethod,
              params: payloadObj,
            }
          : {
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: {
                name: target.name,
                arguments: payloadObj,
              },
            };
      requestInfo = {
        method: "POST",
        url: rpcUrl,
        headers: {
          Authorization: "Bearer $DOS_API_KEY",
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": DATA.meta?.mcpProtocolVersion || "2025-03-26",
        },
        body: rpcBody,
      };
    }

    const rawRequestLines = [
      `${requestInfo.method} ${requestInfo.url}`,
      ...Object.entries(requestInfo.headers).map(([k, v]) => `${k}: ${v}`),
    ];
    if (requestInfo.body) {
      rawRequestLines.push("", JSON.stringify(requestInfo.body, null, 2));
    }
    const rawRequestText = rawRequestLines.join("\n");

    let httpStatus = 200;
    let responseBody;
    let evidencePack = null;
    let structuredView = null;

    if (!validation.valid) {
      const firstErr = validation.errors[0];
      httpStatus = 400;
      const errPayload = {
        error: {
          type: "invalid_request_error",
          code: firstErr.code,
          message: state.lang === "vi" ? firstErr.vi : firstErr.en,
          request_id: "req_sandbox_400_offline",
        },
      };
      if (mode === "mcp") {
        responseBody = {
          jsonrpc: "2.0",
          id: 1,
          result: {
            content: [{ type: "text", text: JSON.stringify(errPayload, null, 2) }],
            structuredContent: errPayload,
            isError: true,
          },
        };
      } else {
        responseBody = errPayload;
      }
      structuredView = { kind: "error", data: errPayload };
    } else if (mode === "mcp" && target.id === "initialize") {
      const resultObj = {
        protocolVersion: payloadObj.protocolVersion || "2025-03-26",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "dos-law-mcp", version: DATA.meta?.tsSdk?.version || "0.8.0" },
      };
      responseBody = { jsonrpc: "2.0", id: 1, result: resultObj };
      structuredView = { kind: "mcp_init", data: resultObj };
    } else if (mode === "mcp" && target.id === "tools/list") {
      const resultObj = {
        tools: (DATA.tools || []).map((tool) => ({
          name: tool.name,
          description: tool.enDescription,
          inputSchema: tool.inputSchema,
        })),
      };
      responseBody = { jsonrpc: "2.0", id: 1, result: resultObj };
      structuredView = { kind: "mcp_tools_list", data: resultObj };
    } else {
      const sim = simulateDomainPayload(target.id, payloadObj);
      httpStatus = mode === "mcp" ? 200 : sim.status;
      evidencePack = sim.evidencePack;
      structuredView = sim.structuredView;
      if (mode === "mcp") {
        responseBody = {
          jsonrpc: "2.0",
          id: 1,
          result: {
            content: [{ type: "text", text: JSON.stringify(sim.payload, null, 2) }],
            structuredContent: sim.payload,
            isError: false,
          },
        };
      } else {
        responseBody = sim.payload;
      }
    }

    const statusText =
      httpStatus === 201 ? "201 Created" : httpStatus === 400 ? "400 Bad Request" : "200 OK";
    const rawResponseLines = [
      `HTTP/1.1 ${statusText}`,
      "Content-Type: application/json; charset=utf-8",
      "X-Request-Id: req_sandbox_offline_0195",
      ...(mode === "mcp" ? ["Mcp-Session-Id: sess_sandbox_2025_03_26"] : []),
      "",
      JSON.stringify(responseBody, null, 2),
    ];

    const commands = buildSandboxCommands(mode, target, env, requestInfo, payloadObj);

    return {
      ok: validation.valid,
      httpStatus,
      mode,
      target,
      env,
      validation,
      requestInfo,
      responseBody,
      rawRequestText,
      rawResponseText: rawResponseLines.join("\n"),
      evidencePack,
      structuredView,
      commands,
    };
  }

  function renderHighlightedExcerpt(excerpt, highlights) {
    const text = String(excerpt || "");
    if (!Array.isArray(highlights) || highlights.length === 0) {
      return el("p", { className: "evidence-excerpt" }, text);
    }
    const sorted = [...highlights]
      .filter(
        (h) =>
          Number.isInteger(h?.start) &&
          Number.isInteger(h?.end) &&
          h.start >= 0 &&
          h.end > h.start &&
          h.end <= text.length
      )
      .sort((a, b) => a.start - b.start);
    if (sorted.length === 0) {
      return el("p", { className: "evidence-excerpt" }, text);
    }
    const nodes = [];
    let cursor = 0;
    for (const span of sorted) {
      if (span.start < cursor) continue;
      if (span.start > cursor) {
        nodes.push(text.slice(cursor, span.start));
      }
      nodes.push(el("mark", {}, text.slice(span.start, span.end)));
      cursor = span.end;
    }
    if (cursor < text.length) {
      nodes.push(text.slice(cursor));
    }
    return el("p", { className: "evidence-excerpt" }, nodes);
  }

  function formatEffStatusLabel(status) {
    const labels = {
      effective: { vi: "effective · Đang hiệu lực", en: "effective · Active" },
      amended: { vi: "amended · Đã sửa đổi", en: "amended · Amended" },
      expired: { vi: "expired · Hết hiệu lực", en: "expired · Expired" },
      not_yet_effective: {
        vi: "not_yet_effective · Chưa hiệu lực",
        en: "not_yet_effective · Upcoming",
      },
    };
    return labels[status]?.[state.lang] || status;
  }

  function renderEvidencePackCards(pack) {
    const nodes = [];
    nodes.push(
      el(
        "div",
        { className: "evidence-pack-header" },
        el("strong", {}, "EvidencePack"),
        el(
          "div",
          { className: "evidence-meta-pills" },
          el("span", { className: "badge" }, `${t("sandboxPackAsOf")}: ${pack.query_as_of_date}`),
          el("span", { className: "badge badge-accent" }, `${t("sandboxPackMode")}: ${pack.answer_mode}`),
          el(
            "span",
            {
              className: `badge ${pack.confidence === "insufficient_evidence" ? "badge-danger" : "badge-free"}`,
            },
            `${t("sandboxPackConfidence")}: ${pack.confidence}`
          )
        )
      )
    );

    if (Array.isArray(pack.warnings) && pack.warnings.length > 0) {
      nodes.push(
        el(
          "div",
          { className: "callout callout-warn" },
          el("strong", {}, `${t("sandboxWarningsHeading")}: `),
          pack.warnings.join(" · ")
        )
      );
    }

    if (!Array.isArray(pack.evidence) || pack.evidence.length === 0) {
      nodes.push(el("div", { className: "empty-state" }, t("sandboxNoEvidence")));
      return nodes;
    }

    pack.evidence.forEach((item, idx) => {
      const rangeStart = item.valid_range?.[0] || "—";
      const rangeEnd = item.valid_range?.[1] || t("sandboxOpenEnded");
      const tierClass = `badge tier-${item.quality_tier || "silver"}`;
      const effClass = `badge eff-${item.effectiveness_at_date || "effective"}`;
      const copyId = `sandbox-ev-uri-${idx}`;

      nodes.push(
        el(
          "article",
          { className: "evidence-card", dataset: { nodeUri: item.node_uri } },
          el(
            "div",
            { className: "evidence-card-top" },
            el(
              "div",
              { className: "evidence-meta-pills" },
              el("span", { className: tierClass }, `tier: ${item.quality_tier}`),
              el("span", { className: effClass }, formatEffStatusLabel(item.effectiveness_at_date)),
              el("span", { className: "badge" }, item.doc_number)
            ),
            item.jurisdiction_scope === "provincial" && item.province_name
              ? el("span", { className: "badge badge-accent" }, item.province_name)
              : el("span", { className: "badge" }, item.issuer || "VN")
          ),
          item.title ? el("div", { className: "evidence-title" }, item.title) : null,
          item.breadcrumb ? el("div", { className: "evidence-breadcrumb" }, item.breadcrumb) : null,
          renderHighlightedExcerpt(item.excerpt, item.highlights),
          el(
            "div",
            { className: "evidence-meta-grid" },
            el(
              "div",
              { className: "kv-card" },
              el("span", { className: "kv-label" }, t("sandboxNodeUriLabel")),
              makeInlineCopyBadge(copyId, item.node_uri, `${t("copyBtn")} ${item.node_uri}`)
            ),
            el(
              "div",
              { className: "kv-card" },
              el("span", { className: "kv-label" }, t("sandboxVersionIdLabel")),
              el("code", { className: "kv-value" }, item.version_id)
            ),
            el(
              "div",
              { className: "kv-card" },
              el("span", { className: "kv-label" }, t("sandboxValidRangeLabel")),
              el("code", { className: "kv-value" }, `[${rangeStart}, ${rangeEnd})`)
            )
          ),
          Array.isArray(item.related_modifications) && item.related_modifications.length > 0
            ? el(
                "div",
                { className: "evidence-mods" },
                el("span", { className: "preset-label" }, t("sandboxModsLabel")),
                item.related_modifications.map((m) =>
                  el(
                    "span",
                    { className: "badge badge-paid" },
                    `${m.relation_type} → ${m.target_doc} (${m.effective_from})`
                  )
                )
              )
            : null,
          el(
            "div",
            { className: "evidence-card-footer" },
            el("span", {}, `${t("sandboxOfficialUrlLabel")}:`),
            el(
              "a",
              { href: item.official_url, target: "_blank", rel: "noopener noreferrer" },
              `${item.official_url} · ${t("sandboxOpenOfficialUrl")}`
            )
          )
        )
      );
    });

    return nodes;
  }

  function renderSandboxVisualOutput(sim) {
    const viewEl = document.getElementById("sandbox-evidence-view");
    if (!viewEl || !sim) return;
    viewEl.replaceChildren();

    const sv = sim.structuredView;
    if (sv?.kind === "error") {
      viewEl.append(
        el(
          "div",
          { className: "status-banner status-invalid" },
          el("span", { className: "status-banner-title" }, `✕ ${sv.data.error.code}`),
          el("span", { className: "status-banner-detail" }, sv.data.error.message)
        )
      );
      return;
    }

    if (sv?.kind === "article" && Array.isArray(sv.breadcrumbs)) {
      viewEl.append(
        el(
          "div",
          { className: "segment-chips" },
          sv.breadcrumbs.map((b) =>
            el(
              "div",
              { className: "segment-chip" },
              el("code", {}, b.node_uri),
              el("span", {}, b.heading || "")
            )
          )
        )
      );
    } else if (sv?.kind === "law_as_of") {
      viewEl.append(
        el(
          "div",
          { className: "callout" },
          el("strong", {}, `${sv.data.consolidation_type}: `),
          sv.data.official_source_disclaimer
        )
      );
    } else if (sv?.kind === "verify_citation") {
      const verdictClass =
        sv.data.verdict === "supported"
          ? "status-valid"
          : sv.data.verdict === "expired"
            ? "status-warn"
            : "status-invalid";
      viewEl.append(
        el(
          "div",
          { className: `status-banner ${verdictClass}` },
          el("span", { className: "status-banner-title" }, `verdict: ${sv.data.verdict}`),
          el(
            "span",
            { className: "badge" },
            `citation_exists: ${String(sv.data.citation_exists)} · effective_on_date: ${String(sv.data.effective_on_date)}`
          )
        )
      );
    }

    if (sim.evidencePack) {
      for (const node of renderEvidencePackCards(sim.evidencePack)) {
        viewEl.append(node);
      }
      return;
    }

    if (sv?.kind === "compare") {
      const d = sv.data;
      viewEl.append(
        el(
          "div",
          { className: "evidence-pack-header" },
          el("strong", {}, d.node_uri),
          el(
            "div",
            { className: "evidence-meta-pills" },
            el("span", { className: "badge" }, `${d.date_a} → ${d.date_b}`),
            el(
              "span",
              { className: `badge ${d.changed ? "badge-paid" : "badge-free"}` },
              `changed: ${String(d.changed)}`
            )
          )
        ),
        el(
          "div",
          { className: "diff-hunks-list" },
          d.diff_hunks.map((h) =>
            el(
              "div",
              { className: `diff-hunk diff-op-${h.op}` },
              el("strong", {}, `[${h.op}]`),
              h.text_a ? el("span", {}, `- ${h.text_a}`) : null,
              h.text_b ? el("span", {}, `+ ${h.text_b}`) : null
            )
          )
        )
      );
    } else if (sv?.kind === "related") {
      viewEl.append(
        el(
          "div",
          { className: "evidence-pack-header" },
          el("code", {}, sv.data.root_doc_uri),
          el("span", { className: "badge badge-accent" }, `depth: ${sv.data.depth} · ${sv.data.edges.length} ${t("sandboxEdgesUnit")}`)
        ),
        ...sv.data.edges.map((edge) =>
          el(
            "div",
            { className: "evidence-card" },
            el(
              "div",
              { className: "evidence-card-top" },
              el("span", { className: "badge badge-accent" }, edge.relation_type),
              el("span", { className: "badge" }, `confidence: ${edge.confidence}`)
            ),
            el("code", {}, `${edge.source_node_uri} → ${edge.target_node_uri}`)
          )
        )
      );
    } else if (sv?.kind === "recent_changes") {
      viewEl.append(
        ...sv.data.changes.map((ch) =>
          el(
            "div",
            { className: "evidence-card" },
            el(
              "div",
              { className: "evidence-card-top" },
              el("span", { className: "badge badge-accent" }, ch.change_type),
              el("span", { className: "badge badge-paid" }, `impact: ${ch.impact_level}`),
              el("span", { className: "badge" }, `effective_from: ${ch.effective_from}`)
            ),
            el("div", { className: "evidence-title" }, `${ch.doc_number} — ${ch.title}`),
            el("code", {}, ch.doc_uri)
          )
        )
      );
    } else if (sv?.kind === "catalog") {
      viewEl.append(
        el(
          "div",
          { className: "evidence-pack-header" },
          el("strong", {}, `as_of_date: ${sv.data.as_of_date}`),
          el("span", { className: "badge badge-free" }, `${sv.data.pagination.total_items} ${t("sandboxItemsUnit")}`)
        ),
        ...sv.data.items.map((item) =>
          el(
            "div",
            { className: "evidence-card" },
            el(
              "div",
              { className: "evidence-card-top" },
              el("span", { className: `badge tier-${item.quality_tier}` }, `tier: ${item.quality_tier}`),
              el("span", { className: `badge eff-${item.effectiveness_status}` }, formatEffStatusLabel(item.effectiveness_status)),
              el("span", { className: "badge" }, item.doc_number)
            ),
            el("div", { className: "evidence-title" }, item.title),
            el("code", {}, item.doc_uri),
            item.official_url
              ? el(
                  "a",
                  { href: item.official_url, target: "_blank", rel: "noopener noreferrer" },
                  `${item.official_url} · ${t("sandboxOpenOfficialUrl")}`
                )
              : null
          )
        )
      );
    } else if (sv?.kind === "wiki") {
      viewEl.append(
        el(
          "div",
          { className: "evidence-card" },
          el(
            "div",
            { className: "evidence-card-top" },
            el("span", { className: "badge badge-free" }, sv.data.verification_status),
            el("code", {}, sv.data.slug)
          ),
          el("div", { className: "evidence-title" }, sv.data.title),
          el("p", { className: "evidence-excerpt" }, sv.data.summary_md),
          el("code", {}, `source_version_ids: ${sv.data.source_version_ids.join(", ")}`)
        )
      );
    } else if (sv?.kind === "obligations") {
      viewEl.append(
        el(
          "div",
          { className: "evidence-pack-header" },
          el("strong", {}, `period_ym: ${sv.data.period_ym}`),
          el("span", { className: "badge badge-free" }, "status: human_approved")
        ),
        ...sv.data.obligations.map((ob) =>
          el(
            "div",
            { className: "evidence-card" },
            el(
              "div",
              { className: "evidence-card-top" },
              el("code", {}, ob.rule_code),
              el("span", { className: "badge badge-accent" }, `due_date: ${ob.due_date}`)
            ),
            el("div", { className: "evidence-title" }, ob.title),
            el("code", {}, `source_version_ids: ${ob.source_version_ids.join(", ")}`)
          )
        )
      );
    } else if (sv?.kind === "watch_create") {
      viewEl.append(
        el(
          "div",
          { className: "evidence-card" },
          el(
            "div",
            { className: "evidence-card-top" },
            el("span", { className: "badge badge-free" }, "201 Created"),
            el("code", {}, sv.data.webhook_url_host)
          ),
          el("code", {}, `subscription_id: ${sv.data.subscription_id}`),
          el("code", {}, `signing_secret_once: ${sv.data.signing_secret_once}`)
        )
      );
    } else if (sv?.kind === "watch_list") {
      viewEl.append(
        ...sv.data.subscriptions.map((sub) =>
          el(
            "div",
            { className: "evidence-card" },
            el(
              "div",
              { className: "evidence-card-top" },
              el("code", {}, sub.webhook_url_host),
              el("span", { className: "badge badge-free" }, `active: ${String(sub.active)}`)
            ),
            el("code", {}, `subscription_id: ${sub.subscription_id}`)
          )
        )
      );
    } else if (sv?.kind === "feedback") {
      viewEl.append(
        el(
          "div",
          { className: "evidence-card" },
          el(
            "div",
            { className: "evidence-card-top" },
            el("span", { className: "badge badge-free" }, sv.data.status),
            el("span", { className: "badge" }, sv.data.category)
          ),
          el("code", {}, `ticketId: ${sv.data.ticketId} · target: ${sv.data.sanitizedTarget}`)
        )
      );
    } else if (sv?.kind === "annotations_list") {
      viewEl.append(
        ...sv.data.map((ann) =>
          el(
            "div",
            { className: "evidence-card" },
            el(
              "div",
              { className: "evidence-card-top" },
              el("span", { className: "badge badge-accent" }, ann.kind),
              el("code", {}, ann.nodeUri)
            ),
            el("div", { className: "evidence-title" }, ann.title),
            ann.noteBody ? el("p", { className: "evidence-excerpt" }, ann.noteBody) : null
          )
        )
      );
    } else if (sv?.kind === "deleted") {
      viewEl.append(
        el(
          "div",
          { className: "status-banner status-valid" },
          el("span", { className: "status-banner-title" }, `✓ deleted: ${String(sv.data.deleted)}`),
          el("code", {}, sv.id || "")
        )
      );
    } else if (sv?.kind === "mcp_init") {
      viewEl.append(
        el(
          "div",
          { className: "evidence-card" },
          el(
            "div",
            { className: "evidence-card-top" },
            el("span", { className: "badge badge-free" }, `protocolVersion: ${sv.data.protocolVersion}`),
            el("span", { className: "badge" }, `${sv.data.serverInfo.name} v${sv.data.serverInfo.version}`)
          ),
          el("code", {}, "Mcp-Session-Id: sess_sandbox_2025_03_26")
        )
      );
    } else if (sv?.kind === "mcp_tools_list") {
      viewEl.append(
        el(
          "div",
          { className: "evidence-pack-header" },
          el("strong", {}, "MCP tools/list"),
          el("span", { className: "badge badge-free" }, `${sv.data.tools.length} ${t("sandboxToolsUnit")}`)
        ),
        el(
          "div",
          { className: "segment-chips" },
          sv.data.tools.map((tool) => el("div", { className: "segment-chip" }, el("code", {}, tool.name)))
        )
      );
    } else {
      viewEl.append(
        el(
          "div",
          { className: "evidence-card" },
          el("span", { className: "badge badge-free" }, `HTTP ${sim.httpStatus}`),
          el("pre", { tabindex: "0" }, el("code", {}, JSON.stringify(sim.responseBody, null, 2)))
        )
      );
    }
  }

  function updateSandboxFieldValidationUI(specs, validation) {
    for (const spec of specs) {
      const inputEl = document.getElementById(`sandbox-field-${spec.key}`);
      const errEl = document.getElementById(`sandbox-field-err-${spec.key}`);
      if (!inputEl) continue;
      const err = validation.fieldErrors[spec.key] || null;
      inputEl.classList.toggle("is-invalid", Boolean(err));
      inputEl.classList.toggle("is-valid", !err && String(inputEl.value || "").trim().length > 0);
      inputEl.setAttribute("aria-invalid", err ? "true" : "false");
      if (errEl) {
        errEl.textContent = err ? (state.lang === "vi" ? err.vi : err.en) : "";
        errEl.hidden = !err;
      }
      if (err && errEl?.id) {
        const baseIds = (inputEl.getAttribute("data-hint-id") || "").split(/\s+/).filter(Boolean);
        inputEl.setAttribute("aria-describedby", [...baseIds, errEl.id].join(" "));
      } else {
        const hintId = inputEl.getAttribute("data-hint-id");
        if (hintId) inputEl.setAttribute("aria-describedby", hintId);
        else inputEl.removeAttribute("aria-describedby");
      }
    }
  }

  function updateSandboxSimulationOnly() {
    const target = getSandboxTarget(state.sandboxMode, state.sandboxTargetId);
    if (!target) return;
    const specs = getSandboxFieldSpecs(state.sandboxMode, target);
    const values = getOrInitSandboxValues(state.sandboxMode, target.id);
    const sim = simulateSandboxExecution(state.sandboxMode, target.id, values, state.sandboxEnv);
    if (!sim) return;

    updateSandboxFieldValidationUI(specs, sim.validation);

    const bannerEl = document.getElementById("sandbox-validation-banner");
    if (bannerEl) {
      bannerEl.replaceChildren();
      if (!sim.validation.valid) {
        bannerEl.append(
          el(
            "div",
            { className: "status-banner status-invalid" },
            el("span", { className: "status-banner-title" }, `✕ ${t("sandboxInvalidBanner")}`),
            el("span", { className: "badge badge-danger" }, sim.validation.errors[0].code)
          )
        );
      } else {
        bannerEl.append(
          el(
            "div",
            { className: "status-banner status-valid" },
            el("span", { className: "status-banner-title" }, `✓ ${t("sandboxValidBanner")}`),
            el("span", { className: "badge badge-free" }, `HTTP ${sim.httpStatus}`)
          )
        );
      }
      if (sim.validation.warnings.length > 0) {
        bannerEl.append(
          el(
            "div",
            { className: "status-banner status-warn" },
            el(
              "span",
              { className: "status-banner-detail" },
              sim.validation.warnings.map((w) => (state.lang === "vi" ? w.vi : w.en)).join(" · ")
            )
          )
        );
      }
    }

    renderSandboxVisualOutput(sim);

    const rawReqEl = document.getElementById("sandbox-raw-request-output");
    const rawResEl = document.getElementById("sandbox-raw-response-output");
    if (rawReqEl) rawReqEl.textContent = sim.rawRequestText;
    if (rawResEl) rawResEl.textContent = sim.rawResponseText;

    const reqTab = document.getElementById("sandbox-tab-raw-request");
    const resTab = document.getElementById("sandbox-tab-raw-response");
    const reqPanel = document.getElementById("sandbox-panel-raw-request");
    const resPanel = document.getElementById("sandbox-panel-raw-response");
    const showReq = state.sandboxJsonTab !== "response";
    if (reqTab) {
      reqTab.setAttribute("aria-selected", String(showReq));
      reqTab.setAttribute("tabindex", showReq ? "0" : "-1");
    }
    if (resTab) {
      resTab.setAttribute("aria-selected", String(!showReq));
      resTab.setAttribute("tabindex", !showReq ? "0" : "-1");
    }
    if (reqPanel) reqPanel.hidden = !showReq;
    if (resPanel) resPanel.hidden = showReq;

    const cmdTabsBar = document.getElementById("sandbox-command-tabs");
    const cmdPanel = document.getElementById("sandbox-command-tabpanel");
    const cmdOut = document.getElementById("sandbox-command-output");
    const cmdNote = document.getElementById("sandbox-command-note");
    if (cmdTabsBar) {
      let activeTabId = "sandbox-cmd-tab-curl";
      for (const btn of cmdTabsBar.querySelectorAll('[role="tab"]')) {
        const selected = btn.dataset.sandboxCmdTab === state.sandboxCmdTab;
        btn.setAttribute("aria-selected", String(selected));
        btn.setAttribute("tabindex", selected ? "0" : "-1");
        if (selected && btn.id) activeTabId = btn.id;
      }
      if (cmdPanel) cmdPanel.setAttribute("aria-labelledby", activeTabId);
    }
    if (cmdOut) {
      cmdOut.textContent = sim.commands[state.sandboxCmdTab] || sim.commands.curl;
    }
    if (cmdNote) {
      cmdNote.textContent =
        state.sandboxEnv === "beta" ? t("sandboxCmdNoteBeta") : t("sandboxCmdNoteProd");
    }
  }

  function renderSandboxParamFields(mode, target) {
    const container = document.getElementById("sandbox-params-fields");
    if (!container) return;
    container.replaceChildren();

    const specs = getSandboxFieldSpecs(mode, target);
    if (specs.length === 0) {
      container.append(el("p", { className: "catalog-desc" }, t("sandboxNoParamsNotice")));
      return;
    }

    const values = getOrInitSandboxValues(mode, target.id);
    for (const spec of specs) {
      const fieldId = `sandbox-field-${spec.key}`;
      const hintId = `sandbox-field-hint-${spec.key}`;
      const errId = `sandbox-field-err-${spec.key}`;
      const curVal = values[spec.key];

      const hintParts = [];
      if (spec.validator === "uri" || spec.validator === "uriArray") {
        hintParts.push("Canonical URI: vn/{doc_type}/{year}/{slug}[/art-...][/cl-...]");
      } else if (spec.validator === "date") {
        hintParts.push(
          state.lang === "vi" ? "Ngày ISO 8601: YYYY-MM-DD" : "ISO 8601 date: YYYY-MM-DD"
        );
      } else if (spec.validator === "periodYm") {
        hintParts.push(
          state.lang === "vi" ? "Định dạng kỳ: YYYY-MM" : "Period format: YYYY-MM"
        );
      } else if (spec.inputKind === "stringArray") {
        hintParts.push(
          state.lang === "vi" ? "Danh sách cách nhau bằng dấu phẩy (,)" : "Comma-separated values (,)"
        );
      }
      if (spec.description) hintParts.push(spec.description);

      let control;
      if (spec.inputKind === "select") {
        const opts = [];
        if (!spec.required) {
          opts.push(el("option", { value: "" }, state.lang === "vi" ? "— (Bỏ qua)" : "— (Unset)"));
        }
        for (const optVal of spec.enumValues || []) {
          opts.push(el("option", { value: optVal }, optVal));
        }
        control = el(
          "select",
          {
            id: fieldId,
            className: "search-input mono-input",
            "data-param-key": spec.key,
            "data-hint-id": hintParts.length ? hintId : "",
            "aria-invalid": "false",
            onChange: (e) => {
              values[spec.key] = e.target.value;
              updateSandboxSimulationOnly();
            },
          },
          opts
        );
        control.value = String(curVal ?? "");
      } else if (spec.inputKind === "checkbox") {
        const cb = el("input", {
          id: fieldId,
          type: "checkbox",
          "data-param-key": spec.key,
          "data-hint-id": hintParts.length ? hintId : "",
          "aria-invalid": "false",
          onChange: (e) => {
            values[spec.key] = Boolean(e.target.checked);
            updateSandboxSimulationOnly();
          },
        });
        cb.checked = Boolean(curVal);
        control = el(
          "label",
          { className: "sandbox-checkbox-row", for: fieldId },
          cb,
          el("span", {}, t("sandboxBooleanLabel"))
        );
      } else if (spec.inputKind === "textarea") {
        control = el("textarea", {
          id: fieldId,
          className: "search-input mono-input",
          rows: "2",
          spellcheck: "false",
          "data-param-key": spec.key,
          "data-hint-id": hintParts.length ? hintId : "",
          "aria-invalid": "false",
          onInput: (e) => {
            values[spec.key] = e.target.value;
            updateSandboxSimulationOnly();
          },
        });
        control.value = String(curVal ?? "");
      } else {
        control = el("input", {
          id: fieldId,
          type: spec.inputKind === "number" ? "number" : "text",
          className: "search-input mono-input",
          spellcheck: "false",
          autocomplete: "off",
          min: spec.min !== undefined ? String(spec.min) : undefined,
          max: spec.max !== undefined ? String(spec.max) : undefined,
          "data-param-key": spec.key,
          "data-hint-id": hintParts.length ? hintId : "",
          "aria-invalid": "false",
          onInput: (e) => {
            values[spec.key] = e.target.value;
            updateSandboxSimulationOnly();
          },
        });
        control.value = String(curVal ?? "");
      }

      container.append(
        el(
          "div",
          { className: "playground-field" },
          el(
            "div",
            { className: "sandbox-field-head" },
            spec.inputKind === "checkbox"
              ? el("span", { className: "sandbox-field-name" }, spec.label)
              : el("label", { for: fieldId }, spec.label),
            el(
              "span",
              { className: `badge ${spec.required ? "badge-paid" : ""}` },
              `${spec.location} · ${spec.required ? t("sandboxRequiredTag") : t("sandboxOptionalTag")}`
            )
          ),
          hintParts.length
            ? el("span", { id: hintId, className: "sandbox-field-hint" }, hintParts.join(" · "))
            : null,
          control,
          el("div", { id: errId, className: "sandbox-field-error", hidden: true })
        )
      );
    }
  }

  function renderSandboxExplorer() {
    const modeRestBtn = document.getElementById("sandbox-mode-rest");
    const modeMcpBtn = document.getElementById("sandbox-mode-mcp");
    const envProdBtn = document.getElementById("sandbox-env-prod");
    const envBetaBtn = document.getElementById("sandbox-env-beta");
    const selectEl = document.getElementById("sandbox-target-select");
    const metaEl = document.getElementById("sandbox-target-meta");
    if (!selectEl || !metaEl) return;

    const isMcp = state.sandboxMode === "mcp";
    const targets = getSandboxTargets(state.sandboxMode);
    if (targets.length === 0) return;

    if (modeRestBtn) modeRestBtn.setAttribute("aria-pressed", String(!isMcp));
    if (modeMcpBtn) modeMcpBtn.setAttribute("aria-pressed", String(isMcp));
    if (envProdBtn) envProdBtn.setAttribute("aria-pressed", String(state.sandboxEnv !== "beta"));
    if (envBetaBtn) envBetaBtn.setAttribute("aria-pressed", String(state.sandboxEnv === "beta"));

    if (!targets.some((item) => item.id === state.sandboxTargetId)) {
      state.sandboxTargetId = targets[0].id;
    }

    selectEl.replaceChildren();
    for (const item of targets) {
      const label = isMcp
        ? `${item.name} — ${state.lang === "vi" ? item.viTitle : item.enTitle}`
        : `${item.method} ${item.fullPath} (${item.id})`;
      selectEl.append(el("option", { value: item.id }, label));
    }
    selectEl.value = state.sandboxTargetId;

    const selected = getSandboxTarget(state.sandboxMode, state.sandboxTargetId);
    metaEl.replaceChildren();
    const tierBadge =
      selected.tier === "free"
        ? el("span", { className: "badge badge-free" }, t("badgeFree"))
        : el("span", { className: "badge badge-paid" }, t("badgePaid"));

    if (isMcp) {
      metaEl.append(
        el("span", { className: "badge badge-accent" }, `MCP ${DATA.meta?.mcpProtocolVersion || "2025-03-26"}`),
        el(
          "code",
          {},
          selected.rpcMethod === "tools/call" ? `tools/call → ${selected.name}` : selected.rpcMethod
        ),
        tierBadge,
        el(
          "span",
          { className: "snippet-target-summary" },
          state.lang === "vi" ? selected.viDescription : selected.enDescription
        )
      );
    } else {
      const methodClass = `badge badge-method badge-method-${selected.method.toLowerCase()}`;
      metaEl.append(
        el("span", { className: methodClass }, selected.method),
        el("code", {}, selected.fullPath),
        el("span", { className: "badge" }, selected.id),
        tierBadge,
        el(
          "span",
          { className: "snippet-target-summary" },
          state.lang === "vi" ? selected.viSummary : selected.enSummary
        )
      );
    }

    renderSandboxParamFields(state.sandboxMode, selected);
    updateSandboxSimulationOnly();
  }

  function wireSandboxExplorerListeners() {
    const modeRestBtn = document.getElementById("sandbox-mode-rest");
    const modeMcpBtn = document.getElementById("sandbox-mode-mcp");
    const envProdBtn = document.getElementById("sandbox-env-prod");
    const envBetaBtn = document.getElementById("sandbox-env-beta");
    const selectEl = document.getElementById("sandbox-target-select");
    const formEl = document.getElementById("sandbox-params-form");
    const resetBtn = document.getElementById("sandbox-reset-btn");
    const jsonTabs = document.getElementById("sandbox-json-tabs");
    const cmdTabs = document.getElementById("sandbox-command-tabs");

    if (modeRestBtn) {
      modeRestBtn.addEventListener("click", () => {
        state.sandboxMode = "rest";
        renderSandboxExplorer();
      });
    }
    if (modeMcpBtn) {
      modeMcpBtn.addEventListener("click", () => {
        state.sandboxMode = "mcp";
        renderSandboxExplorer();
      });
    }
    if (envProdBtn) {
      envProdBtn.addEventListener("click", () => {
        state.sandboxEnv = "prod";
        renderSandboxExplorer();
      });
    }
    if (envBetaBtn) {
      envBetaBtn.addEventListener("click", () => {
        state.sandboxEnv = "beta";
        renderSandboxExplorer();
      });
    }
    if (selectEl) {
      selectEl.addEventListener("change", () => {
        state.sandboxTargetId = selectEl.value;
        renderSandboxExplorer();
      });
    }
    if (formEl) {
      formEl.addEventListener("submit", (e) => {
        e.preventDefault();
        updateSandboxSimulationOnly();
      });
    }
    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        const cacheKey = `${state.sandboxMode}:${state.sandboxTargetId}`;
        state.sandboxValuesByTarget[cacheKey] = getDefaultSandboxValues(
          state.sandboxMode,
          state.sandboxTargetId
        );
        renderSandboxExplorer();
      });
    }
    if (jsonTabs) {
      for (const btn of jsonTabs.querySelectorAll('[role="tab"]')) {
        btn.addEventListener("click", () => {
          state.sandboxJsonTab = btn.dataset.sandboxJsonTab === "response" ? "response" : "request";
          updateSandboxSimulationOnly();
        });
      }
      wireTablistKeyboard(jsonTabs, (tabKey) => {
        state.sandboxJsonTab = tabKey === "response" ? "response" : "request";
        updateSandboxSimulationOnly();
        const targetId =
          state.sandboxJsonTab === "response" ? "sandbox-tab-raw-response" : "sandbox-tab-raw-request";
        document.getElementById(targetId)?.focus();
      });
    }
    if (cmdTabs) {
      for (const btn of cmdTabs.querySelectorAll('[role="tab"]')) {
        btn.addEventListener("click", () => {
          state.sandboxCmdTab = btn.dataset.sandboxCmdTab || "curl";
          updateSandboxSimulationOnly();
        });
      }
      wireTablistKeyboard(cmdTabs, (tabKey) => {
        state.sandboxCmdTab = tabKey || "curl";
        updateSandboxSimulationOnly();
        document.getElementById(`sandbox-cmd-tab-${state.sandboxCmdTab}`)?.focus();
      });
    }

    const SANDBOX_PRESETS = {
      "rest-search": { mode: "rest", id: "searchLaws" },
      "rest-article": { mode: "rest", id: "getArticle" },
      "rest-catalog": { mode: "rest", id: "browseCatalog" },
      "rest-verify": { mode: "rest", id: "verifyCitation" },
      "mcp-init": { mode: "mcp", id: "initialize" },
      "mcp-list": { mode: "mcp", id: "tools/list" },
      "mcp-effectiveness": { mode: "mcp", id: "check_effectiveness" },
      "mcp-obligations": { mode: "mcp", id: "check_obligations" },
    };
    for (const btn of document.querySelectorAll(".sandbox-preset-btn")) {
      btn.addEventListener("click", () => {
        const preset = SANDBOX_PRESETS[btn.dataset.sandboxPreset];
        if (!preset) return;
        state.sandboxMode = preset.mode;
        state.sandboxTargetId = preset.id;
        renderSandboxExplorer();
      });
    }
  }

  // --- Interactive Walkthroughs & Cloud Sandbox Launcher ---
  const WALKTHROUGH_SCENARIOS = [
    {
      id: "legal-search-ts",
      playwrightFile: "02-legal-search-and-catalog-degraded.spec.mjs.example",
      stackblitzUrl:
        "https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/legal-search-ts",
      codesandboxUrl:
        "https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/legal-search-ts/index.mjs",
      playwrightUrl:
        "https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/02-legal-search-and-catalog-degraded.spec.mjs.example",
      badge: { vi: "REST v1 · EvidencePack & Degraded", en: "REST v1 · EvidencePack & Degraded" },
      title: {
        vi: "Tra cứu Pháp luật (EvidencePack) & Xử lý Catalog degraded (Cache-Control: no-store)",
        en: "Legal Search (EvidencePack) & Catalog degraded (Cache-Control: no-store)",
      },
      summary: {
        vi: "Thực hành truy vấn POST /v1/law/search có mốc hiệu lực as_of_date, kiểm tra trạng thái degraded kèm header Cache-Control: no-store trên GET /v1/law/catalog và xác minh trích dẫn bằng kịch bản Playwright.",
        en: "Walk through POST /v1/law/search with point-in-time as_of_date grounding, handle GET /v1/law/catalog degraded mode with Cache-Control: no-store, and verify citations with Playwright.",
      },
      steps: [
        {
          label: { vi: "Bước 1: Search EvidencePack", en: "Step 1: Search EvidencePack" },
          title: {
            vi: "Bước 1 — Tìm kiếm pháp luật trả về EvidencePack chuẩn hóa",
            en: "Step 1 — Query Hybrid Legal Search for a Grounded EvidencePack",
          },
          explanation: {
            vi: "Gọi client.searchLaws() với as_of_date và min_tier để nhận bằng chứng gắn Canonical URI (vn/nd/2020/123-nd-cp/art-10/cl-2) cùng version_id bất biến.",
            en: "Invoke client.searchLaws() with as_of_date and min_tier to receive grounded evidence bound to Canonical ELI/AKN URIs and immutable version_ids.",
          },
          code: [
            'import { DosLawClient } from "@dos.ai/law";',
            "",
            "const client = new DosLawClient({",
            "  apiKey: process.env.DOS_API_KEY,",
            '  baseUrl: "https://api.dos.ai/v1/law",',
            "});",
            "",
            "const pack = await client.searchLaws({",
            '  query: "hóa đơn điện tử khởi tạo từ máy tính tiền",',
            '  as_of_date: "2026-01-01",',
            '  min_tier: "silver",',
            "  limit: 3,",
            "});",
            "console.log(pack.evidence[0].node_uri, pack.evidence[0].version_id);",
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "X-Request-Id": "req_sim_wt_search_01",
            },
            payload: {
              query_as_of_date: "2026-01-01",
              answer_mode: "grounded",
              confidence: "high",
              evidence: [
                {
                  node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
                  doc_number: "123/2020/NĐ-CP",
                  version_id: "01950000-0000-7000-8000-000000000001",
                  quality_tier: "gold",
                  effectiveness_at_date: "effective",
                  valid_range: ["2022-07-01", null],
                },
              ],
              warnings: [],
            },
          },
        },
        {
          label: { vi: "Bước 2: Catalog degraded", en: "Step 2: Catalog degraded" },
          title: {
            vi: "Bước 2 — Nhận diện Catalog degraded & tuân thủ Cache-Control: no-store",
            en: "Step 2 — Handle Catalog degraded Mode & Cache-Control: no-store",
          },
          explanation: {
            vi: "Khi backend tạm suy giảm (degraded: true), gateway trả kèm header Cache-Control: no-store để client và CDN không lưu đệm kết quả danh mục chưa đầy đủ.",
            en: "When the catalog index is partially degraded (degraded: true), the gateway emits Cache-Control: no-store so clients and CDNs never cache partial listings.",
          },
          code: [
            "const catalog = await client.browseCatalog({",
            '  domain: "tax",',
            '  doc_type: "nd",',
            "  page: 1,",
            "  limit: 10,",
            "});",
            "",
            "if (catalog.degraded) {",
            '  // Respect Cache-Control: no-store — skip local/CDN caching',
            '  console.warn("Catalog degraded:", catalog.warnings);',
            "}",
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Request-Id": "req_sim_wt_catalog_02",
            },
            payload: {
              degraded: true,
              page: 1,
              limit: 10,
              total: 1,
              items: [
                {
                  doc_uri: "vn/nd/2020/123-nd-cp",
                  doc_number: "123/2020/NĐ-CP",
                  status: "effective",
                  quality_tier: "gold",
                },
              ],
              warnings: ["CATALOG_INDEX_DEGRADED: partial results served with Cache-Control: no-store"],
            },
          },
        },
        {
          label: { vi: "Bước 3: Chạy Playwright Demo", en: "Step 3: Run Playwright Demo" },
          title: {
            vi: "Bước 3 — Kiểm chứng tự động bằng kịch bản Playwright",
            en: "Step 3 — Verify End-to-End with Playwright Scenario",
          },
          explanation: {
            vi: "Chạy kịch bản 02-legal-search-and-catalog-degraded.spec.mjs.example để kiểm tra đồng thời EvidencePack và hành vi degraded/no-store mà không gọi endpoint trả phí.",
            en: "Execute 02-legal-search-and-catalog-degraded.spec.mjs.example to assert EvidencePack fields and degraded Cache-Control: no-store handling offline.",
          },
          code: [
            "# Open in StackBlitz / CodeSandbox or run locally:",
            "node examples/sandbox-templates/legal-search-ts/index.mjs --dry-run",
            "",
            "# Playwright demo scenario:",
            "npx playwright test \\",
            "  examples/playwright-demos/scenarios/02-legal-search-and-catalog-degraded.spec.mjs.example",
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "X-Walkthrough-Mode": "offline-dry-run",
              "Cache-Control": "no-store",
            },
            payload: {
              scenario: "legal-search-ts",
              playwright_spec: "02-legal-search-and-catalog-degraded.spec.mjs.example",
              checks: {
                evidence_pack_grounded: true,
                catalog_degraded_flag: true,
                cache_control_no_store: true,
                live_paid_calls: 0,
              },
              status: "passed",
            },
          },
        },
      ],
    },
    {
      id: "webhook-verifier-ts",
      playwrightFile: "04-legal-watch-webhook-replay.spec.mjs.example",
      stackblitzUrl:
        "https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/webhook-verifier-ts",
      codesandboxUrl:
        "https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/webhook-verifier-ts/index.mjs",
      playwrightUrl:
        "https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/04-legal-watch-webhook-replay.spec.mjs.example",
      badge: { vi: "Webhook · HMAC-SHA256 & Replay Guard", en: "Webhook · HMAC-SHA256 & Replay Guard" },
      title: {
        vi: "Xác thực Webhook Legal Watch HMAC-SHA256 & Chống phát lại (±300s)",
        en: "HMAC-SHA256 Legal Watch Webhook & Replay Guard (±300s)",
      },
      summary: {
        vi: "Bảo vệ endpoint nhận thông báo Legal Watch bằng xác thực chữ ký v1=<hex> constant-time trên raw UTF-8 bytes, từ chối replay quá ±300 giây và chống xử lý trùng theo delivery_id.",
        en: "Secure Legal Watch webhook receivers with constant-time v1=<hex> HMAC-SHA256 verification over raw UTF-8 bytes, ±300s replay rejection, and delivery_id idempotency.",
      },
      steps: [
        {
          label: { vi: "Bước 1: Đọc Raw UTF-8 Body", en: "Step 1: Read Raw UTF-8 Body" },
          title: {
            vi: "Bước 1 — Đọc nguyên văn Raw UTF-8 Body & các header chuẩn",
            en: "Step 1 — Capture Raw UTF-8 Body & Legal Watch Headers",
          },
          explanation: {
            vi: "Luôn đọc buffer raw UTF-8 trước khi gọi JSON.parse để bảo toàn byte ký tự tiếng Việt khi ghép chuỗi ký <timestamp>.<raw_body>.",
            en: "Always capture exact raw UTF-8 bytes before JSON.parse so Vietnamese diacritics remain byte-identical when computing <timestamp>.<raw_body>.",
          },
          code: [
            "const rawBody = await readRawUtf8Body(req);",
            'const timestamp = req.headers["x-dos-legal-timestamp"];',
            'const signature = req.headers["x-dos-legal-signature"];',
            'const deliveryId = req.headers["x-dos-legal-delivery-id"];',
            "",
            'console.log({ deliveryId, timestamp, bytes: Buffer.byteLength(rawBody, "utf8") });',
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "X-DOS-Legal-Timestamp": "1765350000",
              "X-DOS-Legal-Delivery-Id": "01950000-0000-7000-8000-000000000042",
              "X-DOS-Legal-Signature": "v1=e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            },
            payload: {
              event: "legal.document.amended",
              doc_uri: "vn/nd/2020/123-nd-cp",
              delivery_id: "01950000-0000-7000-8000-000000000042",
              raw_utf8_preserved: true,
            },
          },
        },
        {
          label: { vi: "Bước 2: Xác thực HMAC & Replay", en: "Step 2: Verify HMAC & Replay" },
          title: {
            vi: "Bước 2 — Kiểm chứng HMAC-SHA256 constant-time & cửa sổ ±300s",
            en: "Step 2 — Constant-Time HMAC-SHA256 & ±300s Replay Window",
          },
          explanation: {
            vi: "Dùng verifyWebhookSignature() từ @dos.ai/law để đối chiếu constant-time và trả mã lỗi WEBHOOK_REPLAY_EXPIRED hoặc WEBHOOK_SIGNATURE_INVALID khi không hợp lệ.",
            en: "Use verifyWebhookSignature() from @dos.ai/law for constant-time comparison, returning WEBHOOK_REPLAY_EXPIRED or WEBHOOK_SIGNATURE_INVALID on failure.",
          },
          code: [
            'import { verifyWebhookSignature } from "@dos.ai/law";',
            "",
            "const result = verifyWebhookSignature({",
            "  secret: process.env.DOS_LEGAL_WEBHOOK_SECRET,",
            "  rawBody,",
            "  headers: req.headers,",
            "  toleranceSeconds: 300,",
            "});",
            "",
            "if (!result.valid) {",
            "  return res.status(401).json({ error: { code: result.code, reason: result.reason } });",
            "}",
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "X-Replay-Window-Seconds": "300",
            },
            payload: {
              valid_delivery: { valid: true, clock_skew_seconds: 4 },
              expired_replay: { valid: false, error_code: "WEBHOOK_REPLAY_EXPIRED", clock_skew_seconds: 915 },
              tampered_body: { valid: false, error_code: "WEBHOOK_SIGNATURE_INVALID" },
            },
          },
        },
        {
          label: { vi: "Bước 3: Idempotency & Playwright", en: "Step 3: Idempotency & Playwright" },
          title: {
            vi: "Bước 3 — Chống trùng lặp delivery_id & chạy kịch bản Playwright",
            en: "Step 3 — Deduplicate delivery_id & Run Playwright Replay Suite",
          },
          explanation: {
            vi: "Lưu dấu X-DOS-Legal-Delivery-Id vào bộ nhớ/CSDL để xử lý idempotent, sau đó kiểm chứng toàn bộ ca hợp lệ, giả mạo và quá hạn qua Playwright.",
            en: "Record X-DOS-Legal-Delivery-Id for idempotent processing, then verify valid, tampered, and expired deliveries with the Playwright scenario.",
          },
          code: [
            "# Test local webhook verifier in dry-run mode:",
            "node examples/sandbox-templates/webhook-verifier-ts/index.mjs --dry-run",
            "",
            "# Playwright webhook & replay guard demo:",
            "npx playwright test \\",
            "  examples/playwright-demos/scenarios/04-legal-watch-webhook-replay.spec.mjs.example",
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "X-Walkthrough-Mode": "offline-dry-run",
            },
            payload: {
              scenario: "webhook-verifier-ts",
              playwright_spec: "04-legal-watch-webhook-replay.spec.mjs.example",
              checks: {
                constant_time_hmac: true,
                replay_window_300s_enforced: true,
                duplicate_delivery_ignored: true,
                secret_leaked: false,
              },
              status: "passed",
            },
          },
        },
      ],
    },
    {
      id: "mcp-agent-inspector",
      playwrightFile: "01-docs-portal-explorer.spec.mjs.example",
      stackblitzUrl:
        "https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/mcp-agent-inspector",
      codesandboxUrl:
        "https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/mcp-agent-inspector/index.mjs",
      playwrightUrl:
        "https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/01-docs-portal-explorer.spec.mjs.example",
      badge: { vi: `MCP ${MCP_VER} · ${COUNTS.mcpToolsTotal} Công cụ`, en: `MCP ${MCP_VER} · ${COUNTS.mcpToolsTotal} Tools` },
      title: {
        vi: `Trình kiểm tra MCP ${MCP_VER} Streamable HTTP (${COUNTS.mcpToolsTotal} Công cụ)`,
        en: `MCP ${MCP_VER} ${COUNTS.mcpToolsTotal}-Tool Streamable HTTP Inspector`,
      },
      summary: {
        vi: `Khởi tạo phiên MCP ${MCP_VER} với https://api.dos.ai/mcp/law, liệt kê đủ ${COUNTS.mcpToolsTotal} công cụ pháp lý (${COUNTS.mcpToolsFree} Miễn phí + ${COUNTS.mcpToolsPaid} Trả phí) và kiểm tra Docs Portal Explorer qua Playwright.`,
        en: `Negotiate an MCP ${MCP_VER} Streamable HTTP session with https://api.dos.ai/mcp/law, inspect all ${COUNTS.mcpToolsTotal} tools (${COUNTS.mcpToolsFree} Free + ${COUNTS.mcpToolsPaid} Paid), and verify the Docs Portal Explorer with Playwright.`,
      },
      steps: [
        {
          label: { vi: "Bước 1: MCP initialize", en: "Step 1: MCP initialize" },
          title: {
            vi: `Bước 1 — Bắt tay Streamable HTTP MCP ${MCP_VER} (initialize)`,
            en: `Step 1 — Negotiate Streamable HTTP MCP ${MCP_VER} Handshake`,
          },
          explanation: {
            vi: "Gửi JSON-RPC initialize kèm header MCP-Protocol-Version: 2025-03-26 tới https://api.dos.ai/mcp/law để nhận Mcp-Session-Id.",
            en: "Send a JSON-RPC initialize request with MCP-Protocol-Version: 2025-03-26 to https://api.dos.ai/mcp/law and capture Mcp-Session-Id.",
          },
          code: [
            'import { DosLawMcpClient } from "@dos.ai/law";',
            "",
            "const mcp = new DosLawMcpClient({",
            "  apiKey: process.env.DOS_API_KEY,",
            '  endpoint: "https://api.dos.ai/mcp/law",',
            "});",
            "",
            "const init = await mcp.initialize();",
            "console.log(init.protocolVersion, init.serverInfo);",
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "Content-Type": "application/json",
              "MCP-Protocol-Version": MCP_VER,
              "Mcp-Session-Id": "mcp_sim_session_0195",
            },
            payload: {
              jsonrpc: "2.0",
              id: 1,
              result: {
                protocolVersion: MCP_VER,
                capabilities: { tools: { listChanged: false } },
                serverInfo: {
                  name: "dos-law-mcp",
                  version: DATA.meta?.tsSdk?.version || "0.33.0",
                },
              },
            },
          },
        },
        {
          label: { vi: `Bước 2: tools/list (${COUNTS.mcpToolsTotal})`, en: `Step 2: tools/list (${COUNTS.mcpToolsTotal})` },
          title: {
            vi: `Bước 2 — Liệt kê toàn bộ ${COUNTS.mcpToolsTotal} công cụ MCP chuẩn`,
            en: `Step 2 — Inspect All ${COUNTS.mcpToolsTotal} Canonical MCP Tools`,
          },
          explanation: {
            vi: `Kiểm tra danh sách ${COUNTS.mcpToolsTotal} công cụ (${COUNTS.mcpToolsFree} Free + ${COUNTS.mcpToolsPaid} Paid/Tenant) khớp manifest mcp/tools.json bằng SDK hoặc dos-law-check mcp-test --mock --all.`,
            en: `Verify all ${COUNTS.mcpToolsTotal} tools (${COUNTS.mcpToolsFree} Free + ${COUNTS.mcpToolsPaid} Paid/Tenant) match mcp/tools.json via SDK or dos-law-check mcp-test --mock --all.`,
          },
          code: [
            "const { tools } = await mcp.listTools();",
            "console.log(`Discovered ${tools.length} MCP tools`);",
            "",
            "# Or run the offline mock inspector via CLI:",
            "npx --package @dos.ai/law dos-law-check mcp-test --mock --all --json",
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "Content-Type": "application/json",
              "MCP-Protocol-Version": MCP_VER,
            },
            payload: {
              jsonrpc: "2.0",
              id: 2,
              result: {
                total_tools: COUNTS.mcpToolsTotal,
                free_tools: COUNTS.mcpToolsFree,
                paid_tools: COUNTS.mcpToolsPaid,
                sample_tools: [
                  "search_laws",
                  "get_article",
                  "check_effectiveness",
                  "verify_citation",
                  "search_templates",
                  "check_business_risk",
                ],
              },
            },
          },
        },
        {
          label: { vi: "Bước 3: tools/call & Playwright", en: "Step 3: tools/call & Playwright" },
          title: {
            vi: "Bước 3 — Gọi tools/call & kiểm chứng Docs Portal Explorer",
            en: "Step 3 — Execute tools/call & Run Docs Portal Playwright Demo",
          },
          explanation: {
            vi: "Gọi check_effectiveness trả về structuredContent chuẩn EvidencePack và chạy 01-docs-portal-explorer.spec.mjs.example kiểm thử giao diện portal.",
            en: "Call check_effectiveness to inspect structuredContent EvidencePack output, then run 01-docs-portal-explorer.spec.mjs.example against the Docs Portal.",
          },
          code: [
            'const res = await mcp.callTool("check_effectiveness", {',
            '  doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",',
            '  as_of_date: "2026-01-01",',
            "});",
            "",
            "# Playwright Docs Portal Explorer scenario:",
            "npx playwright test \\",
            "  examples/playwright-demos/scenarios/01-docs-portal-explorer.spec.mjs.example",
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "MCP-Protocol-Version": MCP_VER,
              "X-Walkthrough-Mode": "offline-dry-run",
            },
            payload: {
              scenario: "mcp-agent-inspector",
              playwright_spec: "01-docs-portal-explorer.spec.mjs.example",
              tool_called: "check_effectiveness",
              effectiveness_status: "effective",
              tools_verified: COUNTS.mcpToolsTotal,
              status: "passed",
            },
          },
        },
      ],
    },
    {
      id: "templates-and-vbhn",
      playwrightFile: "03-templates-and-vbhn-badge.spec.mjs.example",
      stackblitzUrl:
        "https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/templates-and-vbhn",
      codesandboxUrl:
        "https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/templates-and-vbhn/index.mjs",
      playwrightUrl:
        "https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/03-templates-and-vbhn-badge.spec.mjs.example",
      badge: { vi: "Templates (.docx) · VBHN Badge", en: "Templates (.docx) · VBHN Badge" },
      title: {
        vi: "Biểu mẫu Hợp đồng Tuyển chọn (.docx) & Nhãn Biên tập VBHN",
        en: "Curated Legal Templates (.docx) & VBHN Editorial Badge",
      },
      summary: {
        vi: "Tra cứu biểu mẫu curated:<slug>, tải tệp Word (.docx) chuẩn hóa, kiểm tra URL nguồn chính thức .gov.vn và phân tách rõ nhãn VBHN tổng hợp (synthesized) với văn bản hợp nhất chính thức.",
        en: "Inspect curated:<slug> contract templates, download verified .docx binaries, validate official .gov.vn URLs, and distinguish synthesized VBHN views from official_consolidated texts.",
      },
      steps: [
        {
          label: { vi: "Bước 1: Tra cứu Curated Template", en: "Step 1: Inspect Curated Template" },
          title: {
            vi: "Bước 1 — Tra cứu biểu mẫu curated:hdld-xac-dinh-thoi-han",
            en: "Step 1 — Inspect curated:hdld-xac-dinh-thoi-han Template Metadata",
          },
          explanation: {
            vi: "Kiểm tra cú pháp mã biểu mẫu (proc: / app: / curated:) và lấy danh sách căn cứ pháp lý (legal_bases) kèm đường dẫn tải .docx chính thức.",
            en: "Validate Template ID syntax (proc: / app: / curated:) and retrieve statutory legal_bases along with the verified .docx download endpoint.",
          },
          code: [
            'import { DosLawClient } from "@dos.ai/law";',
            "",
            "const client = new DosLawClient({ apiKey: process.env.DOS_API_KEY });",
            'const tpl = await client.getTemplateById("curated:hdld-xac-dinh-thoi-han", {',
            '  as_of_date: "2026-12-20",',
            "});",
            "console.log(tpl.id, tpl.file_name, tpl.legal_bases.length);",
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "X-Request-Id": "req_sim_wt_tpl_01",
            },
            payload: {
              id: "curated:hdld-xac-dinh-thoi-han",
              source_type: "curated",
              status: "valid",
              docx_download_path: "/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx",
              legal_bases: ["vn/bl/2019/45-2019-qh14/art-20"],
            },
          },
        },
        {
          label: { vi: "Bước 2: Tải file .docx", en: "Step 2: Download .docx" },
          title: {
            vi: "Bước 2 — Tải tệp Word (.docx) nhị phân an toàn",
            en: "Step 2 — Download Verified Curated .docx Binary",
          },
          explanation: {
            vi: "Gọi client.downloadTemplateDocx() hoặc CLI dos-law-check templates --download-docx để nhận đúng MIME OOXML và kiểm tra chữ ký ZIP (PK).",
            en: "Use client.downloadTemplateDocx() or dos-law-check templates --download-docx to verify OOXML MIME headers and ZIP magic bytes (PK).",
          },
          code: [
            'const docx = await client.downloadTemplateDocx("curated:hdld-xac-dinh-thoi-han");',
            "console.log(`Downloaded ${docx.bytes.byteLength} bytes (${docx.contentType})`);",
            "",
            "# CLI equivalent:",
            'DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law \\',
            '  dos-law-check templates --id "curated:hdld-xac-dinh-thoi-han" --download-docx "./hdld.docx"',
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              "Content-Disposition": 'attachment; filename="hdld-xac-dinh-thoi-han.docx"',
            },
            payload: {
              template_id: "curated:hdld-xac-dinh-thoi-han",
              zip_magic_header: "PK (0x50 0x4B)",
              simulated_bytes: 28672,
              official_gov_url_policy: "verified (*.gov.vn / vbpl.vn / quochoi.vn)",
            },
          },
        },
        {
          label: { vi: "Bước 3: Nhãn VBHN & Playwright", en: "Step 3: VBHN Badge & Playwright" },
          title: {
            vi: "Bước 3 — Phân tách nhãn VBHN biên tập & chạy kịch bản Playwright",
            en: "Step 3 — Assert VBHN Editorial Badge & Run Playwright Demo",
          },
          explanation: {
            vi: "Kiểm tra consolidation_type phân biệt rõ bản tổng hợp tự động (synthesized) với văn bản hợp nhất chính thức (official_consolidated) kèm official_source_disclaimer theo 03-templates-and-vbhn-badge.spec.mjs.example.",
            en: "Confirm consolidation_type clearly labels synthesized views versus official_consolidated VBHN texts with official_source_disclaimer via 03-templates-and-vbhn-badge.spec.mjs.example.",
          },
          code: [
            "const consolidated = await client.getLawAsOf({",
            '  doc_uri: "vn/nd/2020/123-nd-cp",',
            '  as_of_date: "2026-01-01",',
            "});",
            "console.log(consolidated.consolidation_type, consolidated.official_source_disclaimer);",
            "",
            "# Playwright Templates & VBHN Badge demo:",
            "npx playwright test \\",
            "  examples/playwright-demos/scenarios/03-templates-and-vbhn-badge.spec.mjs.example",
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "X-Walkthrough-Mode": "offline-dry-run",
            },
            payload: {
              scenario: "templates-and-vbhn",
              playwright_spec: "03-templates-and-vbhn-badge.spec.mjs.example",
              consolidation_type: "synthesized",
              official_source_disclaimer: "VBHN Tổng hợp (Không thay thế văn bản gốc)",
              official_consolidated_distinguished: true,
              status: "passed",
            },
          },
        },
      ],
    },
    {
      id: "hs-and-tthc",
      playwrightFile: "05-hs-and-tthc.spec.mjs.example",
      stackblitzUrl:
        "https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/mcp-agent-inspector",
      codesandboxUrl:
        "https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/mcp-agent-inspector/index.mjs",
      playwrightUrl:
        "https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/05-hs-and-tthc.spec.mjs.example",
      badge: { vi: "HS/FTA & TTHC · C/O & Drift Alert", en: "HS/FTA & TTHC · C/O & Drift Alert" },
      title: {
        vi: "Tra cứu Biểu thuế HS/FTA (EVFTA EUR.1) & Cảnh báo Độ trễ TTHC DVCQG",
        en: "HS Tariff & TTHC Drift Walkthrough (EVFTA EUR.1 & DVCQG)",
      },
      summary: {
        vi: "Thực hành tra cứu mã HS (09012110), tính thuế nhập khẩu MFN so với EVFTA 0% (C/O EUR.1), kiểm soát giới hạn page_size <= 50 và phát hiện cảnh báo độ trễ căn cứ pháp lý (legal-basis drift) trên thủ tục hành chính DVCQG (1.000123).",
        en: "Walk through Vietnam HS code search (09012110), landed tariff calculation (MFN vs EVFTA 0% with C/O EUR.1), bounded page_size <= 50 DVCQG TTHC search, and deterministic legal-basis drift alerts on procedure 1.000123.",
      },
      steps: [
        {
          label: { vi: "Bước 1: Tra cứu HS & EVFTA", en: "Step 1: HS Search & EVFTA Detail" },
          title: {
            vi: "Bước 1 — Tra cứu mã HS 09012110 & biểu thuế ưu đãi EVFTA (C/O EUR.1)",
            en: "Step 1 — Search HS Code 09012110 & Inspect EVFTA Preferential Schedule (C/O EUR.1)",
          },
          explanation: {
            vi: "Gọi GET /v1/law/hs-codes và GET /v1/law/hs-codes/09012110 theo mốc as_of=2026-01-15 để lấy thuế suất EVFTA 0%, yêu cầu mẫu C/O EUR.1 và khuyến cáo miễn trừ song ngữ.",
            en: "Query GET /v1/law/hs-codes and GET /v1/law/hs-codes/09012110 as_of=2026-01-15 to retrieve the 0% EVFTA rate, C/O EUR.1 requirement, and bilingual non-advice disclaimer.",
          },
          code: [
            'import { DosLawClient } from "@dos.ai/law";',
            "",
            "const client = new DosLawClient({ apiKey: process.env.DOS_API_KEY });",
            'const search = await client.searchHsCodes({ q: "cà phê", chapter: "09", as_of: "2026-01-15" });',
            'const detail = await client.getHsCodeDetail("09012110", { regime: "EVFTA", as_of: "2026-01-15" });',
            "console.log(search.items[0].code, detail.rates.find((r) => r.regime === \"EVFTA\"));",
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Request-Id": "req_sim_wt_hs_01",
            },
            payload: {
              code: "09012110",
              chapter: "09",
              as_of: "2026-01-15",
              best_fta_regime: "EVFTA",
              best_fta_rate_pct: 0,
              best_fta_co_form: "EUR.1",
              disclaimer: {
                vi: "Thông tin tham khảo — không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn.",
                en: "For reference only — Not legal advice, not tax advice, and not professional advice.",
              },
            },
          },
        },
        {
          label: { vi: "Bước 2: Tính thuế MFN vs EVFTA", en: "Step 2: Calculate MFN vs EVFTA" },
          title: {
            vi: "Bước 2 — So sánh tổng thuế nhập khẩu MFN và EVFTA 0% (POST /hs-codes/calculate)",
            en: "Step 2 — Compare Landed Tariff Calculation: MFN vs EVFTA 0% (POST /hs-codes/calculate)",
          },
          explanation: {
            vi: "Gọi POST /v1/law/hs-codes/calculate với CIF 10.000 USD (tỷ giá 25.000 VND) để đối chiếu thuế nhập khẩu MFN (37.500.000 VND) so với EVFTA 0% kèm C/O EUR.1 (tiết kiệm 41.250.000 VND tổng thuế).",
            en: "Call POST /v1/law/hs-codes/calculate on USD 10,000 CIF (25,000 VND/USD) to compare MFN import duty (37,500,000 VND) against 0% EVFTA with C/O EUR.1 (saving 41,250,000 VND in total tax).",
          },
          code: [
            "const mfn = await client.calculateHsTariff({",
            '  hs_code: "09012110", cif_value: 10000, currency: "USD",',
            '  exchange_rate_vnd: 25000, as_of: "2026-01-15",',
            "});",
            "const evfta = await client.calculateHsTariff({",
            '  hs_code: "09012110", cif_value: 10000, currency: "USD",',
            '  exchange_rate_vnd: 25000, regime: "EVFTA", as_of: "2026-01-15",',
            "});",
            "console.log({ mfnTotalTax: mfn.total_tax_vnd, evftaTotalTax: evfta.total_tax_vnd });",
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Request-Id": "req_sim_wt_hs_02",
            },
            payload: {
              hs_code: "09012110",
              cif_value_vnd: 250000000,
              mfn: { regime: "MFN", import_duty_vnd: 37500000, total_tax_vnd: 66250000 },
              evfta: { regime: "EVFTA", co_form: "EUR.1", import_duty_vnd: 0, total_tax_vnd: 25000000 },
              tax_savings_vnd: 41250000,
              disclaimer: {
                vi: "Ước tính tham khảo — không phải tư vấn pháp lý hay tư vấn thuế.",
                en: "Illustrative estimate — Not legal advice or tax advice.",
              },
            },
          },
        },
        {
          label: { vi: "Bước 3: TTHC Drift & Playwright", en: "Step 3: TTHC Drift & Playwright" },
          title: {
            vi: "Bước 3 — Kiểm tra giới hạn page_size <= 50, Cảnh báo Độ trễ TTHC & Playwright",
            en: "Step 3 — Enforce page_size <= 50, Inspect TTHC Legal-Basis Drift & Run Playwright",
          },
          explanation: {
            vi: "Chặn page_size > 50 (HTTP 400), tra cứu thủ tục 1.000123 theo as_of_date=2026-01-15 để phát hiện cảnh báo độ trễ căn cứ pháp lý (has_drift_alert: true, drift_severity: expired) và chạy kịch bản 05-hs-and-tthc.spec.mjs.example.",
            en: "Enforce page_size <= 50 (HTTP 400 on overflow), inspect procedure 1.000123 as_of_date=2026-01-15 for deterministic legal-basis drift alerts (has_drift_alert: true, drift_severity: expired), and verify via 05-hs-and-tthc.spec.mjs.example.",
          },
          code: [
            "// Enforce bounded page_size <= 50 before HTTP (page_size: 51 throws/returns 400):",
            "await client.searchProcedures({ q: \"doanh nghiệp\", page_size: 5 });",
            'const proc = await client.getProcedure("1.000123", { as_of_date: "2026-01-15" });',
            "console.log(proc.procedure_code, proc.has_drift_alert, proc.legal_bases.filter((b) => b.drift_alert));",
            "",
            "# Activate & run Playwright HS Tariff & TTHC Drift walkthrough scenario:",
            "cd examples/playwright-demos && cp playwright.config.mjs.example playwright.config.mjs",
            "cp scenarios/05-hs-and-tthc.spec.mjs.example scenarios/05-hs-and-tthc.spec.mjs",
            "npx playwright test scenarios/05-hs-and-tthc.spec.mjs",
          ].join("\n"),
          dryRun: {
            httpStatus: 200,
            headers: {
              "X-Walkthrough-Mode": "offline-dry-run",
              "Cache-Control": "no-store",
            },
            payload: {
              scenario: "hs-and-tthc",
              playwright_spec: "05-hs-and-tthc.spec.mjs.example",
              page_size_overflow_status: 400,
              procedure_code: "1.000123",
              has_drift_alert: true,
              drifted_legal_basis: {
                effectiveness_status: "expired",
                drift_alert: true,
                drift_severity: "expired",
              },
              disclaimer: {
                vi: "Thông tin tham khảo — không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn.",
                en: "For reference only — Not legal advice, not tax advice, and not professional advice.",
              },
              status: "passed",
            },
          },
        },
      ],
    },
  ];

  function getWalkthroughScenario(scenarioId) {
    return (
      WALKTHROUGH_SCENARIOS.find((s) => s.id === scenarioId) || WALKTHROUGH_SCENARIOS[0]
    );
  }

  function runWalkthroughDryRun(scenarioId, stepIndex) {
    const scenario = getWalkthroughScenario(scenarioId);
    const safeIdx = Math.max(0, Math.min(Number(stepIndex) || 0, scenario.steps.length - 1));
    const step = scenario.steps[safeIdx];
    const runKey = `${scenario.id}:${safeIdx}`;
    const result = {
      ok: true,
      scenarioId: scenario.id,
      stepIndex: safeIdx,
      httpStatus: step.dryRun.httpStatus,
      headers: { ...step.dryRun.headers },
      payload: step.dryRun.payload,
      formattedJson: JSON.stringify(step.dryRun.payload, null, 2),
    };
    state.walkthroughRuns[runKey] = result;
    return result;
  }

  function renderWalkthroughs() {
    const panelEl = document.getElementById("walkthrough-panel");
    if (!panelEl) return;

    const scenario = getWalkthroughScenario(state.walkthroughScenarioId);
    state.walkthroughScenarioId = scenario.id;
    const stepIdx = Math.max(0, Math.min(state.walkthroughStepIndex, scenario.steps.length - 1));
    state.walkthroughStepIndex = stepIdx;
    const step = scenario.steps[stepIdx];
    const lang = state.lang;

    const scenarioTabs = document.getElementById("walkthrough-scenario-tabs");
    if (scenarioTabs) {
      for (const btn of scenarioTabs.querySelectorAll('[role="tab"]')) {
        const isActive = btn.dataset.wtScenario === scenario.id;
        btn.setAttribute("aria-selected", String(isActive));
        btn.setAttribute("tabindex", isActive ? "0" : "-1");
      }
    }
    panelEl.setAttribute("aria-labelledby", `wt-tab-${scenario.id}`);

    const titleEl = document.getElementById("walkthrough-scenario-title");
    const badgeEl = document.getElementById("walkthrough-scenario-badge");
    const summaryEl = document.getElementById("walkthrough-scenario-summary");
    if (titleEl) titleEl.textContent = scenario.title[lang] || scenario.title.vi;
    if (badgeEl) badgeEl.textContent = scenario.badge[lang] || scenario.badge.vi;
    if (summaryEl) summaryEl.textContent = scenario.summary[lang] || scenario.summary.vi;

    const sbLink = document.getElementById("walkthrough-link-stackblitz");
    const csbLink = document.getElementById("walkthrough-link-codesandbox");
    const pwLink = document.getElementById("walkthrough-link-playwright");
    if (sbLink) {
      sbLink.setAttribute("href", scenario.stackblitzUrl);
      sbLink.setAttribute("rel", "noopener noreferrer");
    }
    if (csbLink) {
      csbLink.setAttribute("href", scenario.codesandboxUrl);
      csbLink.setAttribute("rel", "noopener noreferrer");
    }
    if (pwLink) {
      pwLink.setAttribute("href", scenario.playwrightUrl);
      pwLink.setAttribute("rel", "noopener noreferrer");
    }

    const stepTabs = document.getElementById("walkthrough-step-tabs");
    if (stepTabs) {
      for (const btn of stepTabs.querySelectorAll('[role="tab"]')) {
        const idx = Number(btn.dataset.wtStep);
        const s = scenario.steps[idx];
        const isActive = idx === stepIdx;
        btn.setAttribute("aria-selected", String(isActive));
        btn.setAttribute("tabindex", isActive ? "0" : "-1");
        if (s) btn.textContent = s.label[lang] || s.label.vi;
      }
    }

    const stepTitleEl = document.getElementById("walkthrough-step-title");
    const stepCounterEl = document.getElementById("walkthrough-step-counter");
    const stepExplEl = document.getElementById("walkthrough-step-explanation");
    const stepCodeEl = document.getElementById("walkthrough-step-code");
    if (stepTitleEl) stepTitleEl.textContent = step.title[lang] || step.title.vi;
    if (stepCounterEl) stepCounterEl.textContent = t("wtStepCounter", stepIdx + 1, scenario.steps.length);
    if (stepExplEl) stepExplEl.textContent = step.explanation[lang] || step.explanation.vi;
    if (stepCodeEl) stepCodeEl.textContent = step.code;

    const prevBtn = document.getElementById("walkthrough-prev-step");
    const nextBtn = document.getElementById("walkthrough-next-step");
    if (prevBtn) {
      if (stepIdx === 0) prevBtn.setAttribute("disabled", "true");
      else prevBtn.removeAttribute("disabled");
    }
    if (nextBtn) {
      if (stepIdx >= scenario.steps.length - 1) nextBtn.setAttribute("disabled", "true");
      else nextBtn.removeAttribute("disabled");
    }

    const runKey = `${scenario.id}:${stepIdx}`;
    const lastRun = state.walkthroughRuns[runKey] || null;
    const statusBadgeEl = document.getElementById("walkthrough-dryrun-status");
    const metaEl = document.getElementById("walkthrough-dryrun-meta");
    const outputEl = document.getElementById("walkthrough-dryrun-output");

    if (lastRun) {
      if (statusBadgeEl) {
        statusBadgeEl.textContent = t("wtDryRunDoneBadge", lastRun.httpStatus);
        statusBadgeEl.className = "badge badge-free";
      }
      if (metaEl) {
        const headerBadges = Object.entries(lastRun.headers).map(([k, v]) =>
          el("code", {}, `${k}: ${v}`)
        );
        metaEl.replaceChildren(
          el("span", { className: "badge badge-accent" }, t("wtDryRunLatency")),
          el("span", { className: "preset-label" }, t("wtDryRunHeadersLabel")),
          ...headerBadges
        );
      }
      if (outputEl) outputEl.textContent = lastRun.formattedJson;
    } else {
      if (statusBadgeEl) {
        statusBadgeEl.textContent = t("wtDryRunReadyBadge");
        statusBadgeEl.className = "badge badge-accent";
      }
      if (metaEl) {
        metaEl.replaceChildren(el("span", { className: "snippet-note" }, t("wtDryRunReadyPrompt")));
      }
      if (outputEl) {
        outputEl.textContent = JSON.stringify(
          {
            mode: "offline_dry_run_ready",
            scenario: scenario.id,
            step: stepIdx + 1,
            playwright_demo: scenario.playwrightFile,
          },
          null,
          2
        );
      }
    }
  }

  function wireWalkthroughListeners() {
    const scenarioTabs = document.getElementById("walkthrough-scenario-tabs");
    const stepTabs = document.getElementById("walkthrough-step-tabs");
    const prevBtn = document.getElementById("walkthrough-prev-step");
    const nextBtn = document.getElementById("walkthrough-next-step");
    const runBtn = document.getElementById("walkthrough-run-btn");

    if (scenarioTabs) {
      for (const btn of scenarioTabs.querySelectorAll('[role="tab"]')) {
        btn.addEventListener("click", () => {
          const nextId = btn.dataset.wtScenario;
          if (!nextId) return;
          state.walkthroughScenarioId = nextId;
          state.walkthroughStepIndex = 0;
          renderWalkthroughs();
        });
      }
      wireTablistKeyboard(scenarioTabs, (tabKey) => {
        if (!tabKey) return;
        state.walkthroughScenarioId = tabKey;
        state.walkthroughStepIndex = 0;
        renderWalkthroughs();
        document.getElementById(`wt-tab-${tabKey}`)?.focus();
      });
    }

    if (stepTabs) {
      for (const btn of stepTabs.querySelectorAll('[role="tab"]')) {
        btn.addEventListener("click", () => {
          state.walkthroughStepIndex = Number(btn.dataset.wtStep) || 0;
          renderWalkthroughs();
        });
      }
      wireTablistKeyboard(stepTabs, (tabKey) => {
        const nextIdx = Number(tabKey);
        if (Number.isNaN(nextIdx)) return;
        state.walkthroughStepIndex = nextIdx;
        renderWalkthroughs();
        document.getElementById(`wt-step-btn-${nextIdx}`)?.focus();
      });
    }

    if (prevBtn) {
      prevBtn.addEventListener("click", () => {
        if (state.walkthroughStepIndex > 0) {
          state.walkthroughStepIndex -= 1;
          renderWalkthroughs();
        }
      });
    }

    if (nextBtn) {
      nextBtn.addEventListener("click", () => {
        const scenario = getWalkthroughScenario(state.walkthroughScenarioId);
        if (state.walkthroughStepIndex < scenario.steps.length - 1) {
          state.walkthroughStepIndex += 1;
          renderWalkthroughs();
        }
      });
    }

    if (runBtn) {
      runBtn.addEventListener("click", () => {
        runWalkthroughDryRun(state.walkthroughScenarioId, state.walkthroughStepIndex);
        renderWalkthroughs();
      });
    }
  }

  // --- Static Translations & Language Switcher ---
  function applyStaticTranslations() {
    document.documentElement.lang = state.lang;
    document.title = t("docTitle");

    for (const node of document.querySelectorAll("[data-i18n]")) {
      const key = node.getAttribute("data-i18n");
      if (key && I18N[state.lang]?.[key] !== undefined) {
        node.textContent = t(key);
      }
    }
    for (const node of document.querySelectorAll("[data-i18n-aria]")) {
      const key = node.getAttribute("data-i18n-aria");
      if (key && I18N[state.lang]?.[key] !== undefined) {
        node.setAttribute("aria-label", t(key));
      }
    }
    for (const node of document.querySelectorAll("[data-i18n-placeholder]")) {
      const key = node.getAttribute("data-i18n-placeholder");
      if (key && I18N[state.lang]?.[key] !== undefined) {
        node.setAttribute("placeholder", t(key));
      }
    }

    for (const btn of document.querySelectorAll(".lang-btn[data-lang]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.lang === state.lang));
    }

    syncThemeUI();
  }

  function setLanguage(lang, persist = true) {
    state.lang = lang === "en" ? "en" : "vi";
    if (persist) {
      try {
        localStorage.setItem("dos-luat-lang", state.lang);
      } catch {}
    }
    applyStaticTranslations();
    renderLocalConfigs();
    renderCustomGpt();
    renderMcpTools();
    renderRestRoutes();
    renderQuickstart();
    renderErrorCodes();
    renderSandboxExplorer();
    renderSnippetGenerator();
    populateUriComposerTypes();
    renderUriInspector();
    renderTemplateGovInspector();
    renderHsFtaInspector();
    renderTthcInspector();
    renderContractPlaybookInspector();
    renderBitemporalTimelineInspector();
    renderApiUsageEstimator();
    renderWebhookSimulator();
    renderHsFtaCalculator();
    if (!state.citeEvalDirty && CITATION_EVAL_PRESETS[state.citeEvalPreset]) {
      const citeAnswerEl = document.getElementById("citation-eval-answer-input");
      if (citeAnswerEl) {
        citeAnswerEl.value = CITATION_EVAL_PRESETS[state.citeEvalPreset].text[state.lang === "en" ? "en" : "vi"];
      }
    }
    renderCitationEvalPlayground();
    renderEinvoiceRiskPlayground();
    renderTthcDriftExplorer();
    renderRegulatoryImpactPlayground();
    renderWebhookTester();
    renderWalkthroughs();
  }

  // --- Wire Filter & Language Listeners ---
  for (const btn of document.querySelectorAll(".lang-btn[data-lang]")) {
    btn.addEventListener("click", () => {
      setLanguage(btn.dataset.lang, true);
    });
  }

  const mcpSearchEl = document.getElementById("mcp-search");
  if (mcpSearchEl) {
    mcpSearchEl.addEventListener("input", () => {
      state.mcpQuery = mcpSearchEl.value;
      renderMcpTools();
    });
  }

  for (const btn of document.querySelectorAll("[data-mcp-tier]")) {
    btn.addEventListener("click", () => {
      state.mcpTier = btn.dataset.mcpTier || "all";
      for (const peer of document.querySelectorAll("[data-mcp-tier]")) {
        peer.setAttribute("aria-pressed", String(peer === btn));
      }
      renderMcpTools();
    });
  }

  const restSearchEl = document.getElementById("rest-search");
  if (restSearchEl) {
    restSearchEl.addEventListener("input", () => {
      state.restQuery = restSearchEl.value;
      renderRestRoutes();
    });
  }

  for (const btn of document.querySelectorAll("[data-rest-tier]")) {
    btn.addEventListener("click", () => {
      state.restTier = btn.dataset.restTier || "all";
      for (const peer of document.querySelectorAll("[data-rest-tier]")) {
        peer.setAttribute("aria-pressed", String(peer === btn));
      }
      renderRestRoutes();
    });
  }

  for (const btn of document.querySelectorAll("[data-rest-method]")) {
    btn.addEventListener("click", () => {
      state.restMethod = btn.dataset.restMethod || "ALL";
      for (const peer of document.querySelectorAll("[data-rest-method]")) {
        peer.setAttribute("aria-pressed", String(peer === btn));
      }
      renderRestRoutes();
    });
  }

  // --- Wire Interactive Playgrounds ---
  const uriInputEl = document.getElementById("uri-input");
  const uriClearBtn = document.getElementById("uri-clear-btn");
  if (uriInputEl) {
    uriInputEl.addEventListener("input", () => {
      renderUriInspector();
    });
  }
  if (uriClearBtn && uriInputEl) {
    uriClearBtn.addEventListener("click", () => {
      uriInputEl.value = "";
      uriInputEl.focus();
      renderUriInspector();
    });
  }
  for (const btn of document.querySelectorAll(".uri-preset-btn")) {
    btn.addEventListener("click", () => {
      if (uriInputEl && btn.dataset.uriPreset) {
        uriInputEl.value = btn.dataset.uriPreset;
        renderUriInspector();
      }
    });
  }

  const uriComposeApplyBtn = document.getElementById("uri-compose-apply");
  if (uriComposeApplyBtn && uriInputEl) {
    uriComposeApplyBtn.addEventListener("click", () => {
      const docType = (document.getElementById("uri-compose-type")?.value || "nd").trim().toLowerCase();
      const year = String(document.getElementById("uri-compose-year")?.value || "").trim();
      const rawNum = document.getElementById("uri-compose-raw-num")?.value || "";
      const normNum = normalizeDocNumber(rawNum);
      const segParts = [
        ["ch", document.getElementById("uri-compose-ch")?.value],
        ["art", document.getElementById("uri-compose-art")?.value],
        ["cl", document.getElementById("uri-compose-cl")?.value],
        ["pt", document.getElementById("uri-compose-pt")?.value],
      ]
        .map(([prefix, val]) => [prefix, normalizeDocNumber(val || "")])
        .filter(([, slug]) => slug.length > 0)
        .map(([prefix, slug]) => `${prefix}-${slug}`);
      uriInputEl.value = [`vn/${docType}/${year}/${normNum}`, ...segParts].join("/");
      renderUriInspector();
    });
  }

  const tplIdInputEl = document.getElementById("tpl-id-input");
  const tplIdClearBtn = document.getElementById("tpl-id-clear-btn");
  if (tplIdInputEl) {
    tplIdInputEl.addEventListener("input", () => {
      renderTemplateIdInspector();
    });
  }
  if (tplIdClearBtn && tplIdInputEl) {
    tplIdClearBtn.addEventListener("click", () => {
      tplIdInputEl.value = "";
      tplIdInputEl.focus();
      renderTemplateIdInspector();
    });
  }
  for (const btn of document.querySelectorAll(".tpl-id-preset-btn")) {
    btn.addEventListener("click", () => {
      if (tplIdInputEl && btn.dataset.tplIdPreset) {
        tplIdInputEl.value = btn.dataset.tplIdPreset;
        renderTemplateIdInspector();
      }
    });
  }

  const govUrlInputEl = document.getElementById("gov-url-input");
  const govUrlClearBtn = document.getElementById("gov-url-clear-btn");
  if (govUrlInputEl) {
    govUrlInputEl.addEventListener("input", () => {
      renderGovUrlInspector();
    });
  }
  if (govUrlClearBtn && govUrlInputEl) {
    govUrlClearBtn.addEventListener("click", () => {
      govUrlInputEl.value = "";
      govUrlInputEl.focus();
      renderGovUrlInspector();
    });
  }
  for (const btn of document.querySelectorAll(".gov-url-preset-btn")) {
    btn.addEventListener("click", () => {
      if (govUrlInputEl && btn.dataset.govUrlPreset) {
        govUrlInputEl.value = btn.dataset.govUrlPreset;
        renderGovUrlInspector();
      }
    });
  }

  const hsCodeInputEl = document.getElementById("hs-code-input");
  const hsCodeClearBtn = document.getElementById("hs-code-clear-btn");
  if (hsCodeInputEl) {
    hsCodeInputEl.addEventListener("input", () => {
      renderHsFtaInspector();
    });
  }
  if (hsCodeClearBtn && hsCodeInputEl) {
    hsCodeClearBtn.addEventListener("click", () => {
      hsCodeInputEl.value = "";
      hsCodeInputEl.focus();
      renderHsFtaInspector();
    });
  }
  for (const btn of document.querySelectorAll(".hs-code-preset-btn")) {
    btn.addEventListener("click", () => {
      if (hsCodeInputEl && btn.dataset.hsPreset) {
        hsCodeInputEl.value = btn.dataset.hsPreset;
        renderHsFtaInspector();
      }
    });
  }
  for (const calcInputId of [
    "hs-regime-select",
    "hs-as-of-input",
    "hs-cif-input",
    "hs-currency-select",
    "hs-fx-input",
    "hs-duty-rate-input",
    "hs-sct-rate-input",
    "hs-vat-rate-input",
  ]) {
    const calcInputEl = document.getElementById(calcInputId);
    if (calcInputEl) {
      const evt = calcInputEl.tagName === "SELECT" ? "change" : "input";
      calcInputEl.addEventListener(evt, () => {
        renderHsTariffCalculator();
      });
    }
  }

  const tthcCodeInputEl = document.getElementById("tthc-code-input");
  const tthcCodeClearBtn = document.getElementById("tthc-code-clear-btn");
  const tthcAsOfInputEl = document.getElementById("tthc-as-of-input");
  const tthcLevelSelectEl = document.getElementById("tthc-level-select");
  if (tthcCodeInputEl) {
    tthcCodeInputEl.addEventListener("input", () => {
      renderTthcCodeInspector();
    });
  }
  if (tthcCodeClearBtn && tthcCodeInputEl) {
    tthcCodeClearBtn.addEventListener("click", () => {
      tthcCodeInputEl.value = "";
      tthcCodeInputEl.focus();
      renderTthcCodeInspector();
    });
  }
  if (tthcAsOfInputEl) {
    tthcAsOfInputEl.addEventListener("input", () => {
      renderTthcCodeInspector();
    });
  }
  if (tthcLevelSelectEl) {
    tthcLevelSelectEl.addEventListener("change", () => {
      renderTthcCodeInspector();
    });
  }
  for (const btn of document.querySelectorAll(".tthc-code-preset-btn")) {
    btn.addEventListener("click", () => {
      if (tthcCodeInputEl && btn.dataset.tthcPreset) {
        tthcCodeInputEl.value = btn.dataset.tthcPreset;
        renderTthcCodeInspector();
      }
    });
  }

  const tthcUrlInputEl = document.getElementById("tthc-url-input");
  const tthcUrlClearBtn = document.getElementById("tthc-url-clear-btn");
  if (tthcUrlInputEl) {
    tthcUrlInputEl.addEventListener("input", () => {
      renderTthcUrlInspector();
    });
  }
  if (tthcUrlClearBtn && tthcUrlInputEl) {
    tthcUrlClearBtn.addEventListener("click", () => {
      tthcUrlInputEl.value = "";
      tthcUrlInputEl.focus();
      renderTthcUrlInspector();
    });
  }
  for (const btn of document.querySelectorAll(".tthc-url-preset-btn")) {
    btn.addEventListener("click", () => {
      if (tthcUrlInputEl && btn.dataset.tthcUrlPreset) {
        tthcUrlInputEl.value = btn.dataset.tthcUrlPreset;
        renderTthcUrlInspector();
      }
    });
  }

  const playbookClauseInputEl = document.getElementById("playbook-clause-input");
  const playbookCategorySelectEl = document.getElementById("playbook-category-select");
  const playbookAsOfInputEl = document.getElementById("playbook-as-of-input");
  const playbookClearBtn = document.getElementById("playbook-clear-btn");
  if (playbookClauseInputEl && !playbookClauseInputEl.value) {
    playbookClauseInputEl.value = CONTRACT_PLAYBOOK_SAMPLES.penalty;
  }
  if (playbookClauseInputEl) {
    playbookClauseInputEl.addEventListener("input", () => {
      renderContractPlaybookInspector();
    });
  }
  if (playbookCategorySelectEl) {
    playbookCategorySelectEl.addEventListener("change", () => {
      renderContractPlaybookInspector();
    });
  }
  if (playbookAsOfInputEl) {
    playbookAsOfInputEl.addEventListener("input", () => {
      renderContractPlaybookInspector();
    });
  }
  if (playbookClearBtn && playbookClauseInputEl) {
    playbookClearBtn.addEventListener("click", () => {
      playbookClauseInputEl.value = "";
      playbookClauseInputEl.focus();
      renderContractPlaybookInspector();
    });
  }
  for (const btn of document.querySelectorAll(".playbook-preset-btn")) {
    btn.addEventListener("click", () => {
      const key = btn.dataset.playbookPreset;
      if (playbookClauseInputEl && key && CONTRACT_PLAYBOOK_SAMPLES[key]) {
        playbookClauseInputEl.value = CONTRACT_PLAYBOOK_SAMPLES[key];
        if (playbookCategorySelectEl) {
          playbookCategorySelectEl.value = "all";
        }
        renderContractPlaybookInspector();
      }
    });
  }

  const btTrackSelectEl = document.getElementById("bitemporal-track-select");
  const btAsOfInputEl = document.getElementById("bitemporal-as-of-input");
  const btDateSliderEl = document.getElementById("bitemporal-date-slider");
  const btDocSelectEl = document.getElementById("bitemporal-doc-select");
  if (btAsOfInputEl && !btAsOfInputEl.value) {
    btAsOfInputEl.value = BITEMPORAL_DEFAULT_DATE;
  }
  if (btTrackSelectEl) {
    btTrackSelectEl.addEventListener("change", () => {
      renderBitemporalTimelineInspector();
    });
  }
  if (btDocSelectEl) {
    btDocSelectEl.addEventListener("change", () => {
      renderBitemporalTimelineInspector();
    });
  }
  if (btAsOfInputEl) {
    btAsOfInputEl.addEventListener("input", () => {
      renderBitemporalTimelineInspector();
    });
  }
  if (btDateSliderEl && btAsOfInputEl) {
    btDateSliderEl.addEventListener("input", () => {
      const iso = sliderIndexToIsoDate(btDateSliderEl.value);
      btAsOfInputEl.value = iso;
      renderBitemporalTimelineInspector();
    });
  }
  for (const btn of document.querySelectorAll(".bitemporal-preset-btn")) {
    btn.addEventListener("click", () => {
      const presetDate = btn.dataset.btDate;
      if (btAsOfInputEl && presetDate) {
        btAsOfInputEl.value = presetDate;
        renderBitemporalTimelineInspector();
      }
    });
  }

  const usageSeatsInputEl = document.getElementById("usage-planner-seats-input");
  const usageEnvSelectEl = document.getElementById("usage-planner-env-select");
  const usageClientSelectEl = document.getElementById("usage-planner-client-select");
  const usageTierFilterEl = document.getElementById("usage-planner-tier-filter");
  const usageFreeOnlyBtn = document.getElementById("usage-planner-free-only-btn");
  const usageSelectAllBtn = document.getElementById("usage-planner-select-all-btn");
  const usageClearAllBtn = document.getElementById("usage-planner-clear-all-btn");

  if (usageSeatsInputEl) {
    usageSeatsInputEl.addEventListener("input", () => {
      state.usagePreset = "custom";
      state.usageSeatsRaw = usageSeatsInputEl.value;
      renderUsagePlannerResults();
    });
  }
  if (usageEnvSelectEl) {
    usageEnvSelectEl.addEventListener("change", () => {
      state.usageEnv = usageEnvSelectEl.value === "beta" ? "beta" : "prod";
      renderUsagePlannerResults();
    });
  }
  if (usageClientSelectEl) {
    usageClientSelectEl.addEventListener("change", () => {
      state.usageClient = usageClientSelectEl.value || "curl";
      renderUsagePlannerResults();
    });
  }
  if (usageTierFilterEl) {
    usageTierFilterEl.addEventListener("change", () => {
      state.usageTierFilter = usageTierFilterEl.value || "all";
      renderApiUsageEstimator();
    });
  }
  for (const btn of document.querySelectorAll(".usage-preset-btn")) {
    btn.addEventListener("click", () => {
      const presetKey = btn.dataset.usagePreset;
      if (presetKey && Object.hasOwn(USAGE_PLANNER_PRESETS, presetKey)) {
        applyUsagePlannerPreset(presetKey, true);
      }
    });
  }
  if (usageFreeOnlyBtn) {
    usageFreeOnlyBtn.addEventListener("click", () => {
      state.usagePreset = "custom";
      for (const tool of getUsagePlannerToolCatalog()) {
        const isFree = tool.tier === "free";
        state.usageEnabledByTool[tool.name] = isFree;
        if (isFree) {
          const parsed = parseStrictUsageInt(state.usageCallsByToolRaw[tool.name], 0, 10000000);
          if (!parsed.valid || parsed.value === 0) {
            state.usageCallsByToolRaw[tool.name] = String(tool.defaultCalls);
          }
        } else {
          state.usageCallsByToolRaw[tool.name] = "0";
        }
      }
      renderApiUsageEstimator();
    });
  }
  if (usageSelectAllBtn) {
    usageSelectAllBtn.addEventListener("click", () => {
      state.usagePreset = "custom";
      for (const tool of getUsagePlannerToolCatalog()) {
        state.usageEnabledByTool[tool.name] = true;
        const parsed = parseStrictUsageInt(state.usageCallsByToolRaw[tool.name], 0, 10000000);
        if (!parsed.valid || parsed.value === 0) {
          state.usageCallsByToolRaw[tool.name] = String(tool.defaultCalls);
        }
      }
      renderApiUsageEstimator();
    });
  }
  if (usageClearAllBtn) {
    usageClearAllBtn.addEventListener("click", () => {
      state.usagePreset = "custom";
      for (const tool of getUsagePlannerToolCatalog()) {
        state.usageEnabledByTool[tool.name] = false;
        state.usageCallsByToolRaw[tool.name] = "0";
      }
      renderApiUsageEstimator();
    });
  }

  const whsimSecretEl = document.getElementById("webhook-sim-secret");
  const whsimTimestampEl = document.getElementById("webhook-sim-timestamp");
  const whsimSkewEl = document.getElementById("webhook-sim-skew-input");
  const whsimDeliveryIdEl = document.getElementById("webhook-sim-delivery-id");
  const whsimUrlEl = document.getElementById("webhook-sim-url");
  const whsimBodyEl = document.getElementById("webhook-sim-body");
  const whsimNowBtn = document.getElementById("webhook-sim-now-btn");
  const whsimUuidBtn = document.getElementById("webhook-sim-uuid-btn");
  const whsimTabsBar = document.getElementById("webhook-sim-snippet-tabs");

  if (whsimBodyEl && !whsimBodyEl.value) {
    applyWebhookSimulatorPreset(state.whsimPreset, false);
  }
  if (whsimTimestampEl && !whsimTimestampEl.value) {
    whsimTimestampEl.value = String(Math.floor(Date.now() / 1000));
  }

  for (const inputEl of [
    whsimSecretEl,
    whsimTimestampEl,
    whsimSkewEl,
    whsimDeliveryIdEl,
    whsimUrlEl,
    whsimBodyEl,
  ]) {
    if (inputEl) {
      inputEl.addEventListener("input", () => {
        renderWebhookSimulator();
      });
    }
  }

  if (whsimNowBtn && whsimTimestampEl) {
    whsimNowBtn.addEventListener("click", () => {
      whsimTimestampEl.value = String(Math.floor(Date.now() / 1000));
      renderWebhookSimulator();
    });
  }

  if (whsimUuidBtn && whsimDeliveryIdEl) {
    whsimUuidBtn.addEventListener("click", () => {
      const nextUuid = generateWebhookSimUuid();
      whsimDeliveryIdEl.value = nextUuid;
      if (whsimBodyEl) {
        try {
          const parsed = JSON.parse(whsimBodyEl.value);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && "delivery_id" in parsed) {
            parsed.delivery_id = nextUuid;
            whsimBodyEl.value = JSON.stringify(parsed, null, 2);
          }
        } catch {}
      }
      renderWebhookSimulator();
    });
  }

  for (const btn of document.querySelectorAll(".whsim-preset-btn")) {
    btn.addEventListener("click", () => {
      if (btn.dataset.whsimPreset) {
        applyWebhookSimulatorPreset(btn.dataset.whsimPreset, true);
      }
    });
  }

  for (const btn of document.querySelectorAll(".whsim-mode-btn")) {
    btn.addEventListener("click", () => {
      if (btn.dataset.whsimMode) {
        applyWebhookSimulatorMode(btn.dataset.whsimMode, true);
      }
    });
  }

  if (whsimTabsBar) {
    for (const tabBtn of whsimTabsBar.querySelectorAll('[role="tab"]')) {
      tabBtn.addEventListener("click", () => {
        if (tabBtn.dataset.tabKey) {
          state.whsimSnippetTab = tabBtn.dataset.tabKey;
          renderWebhookSimulator();
        }
      });
    }
    wireTablistKeyboard(whsimTabsBar, (tabKey) => {
      if (tabKey) {
        state.whsimSnippetTab = tabKey;
        renderWebhookSimulator();
      }
    });
  }

  const hsCalcCodeEl = document.getElementById("hs-fta-calc-code-input");
  const hsCalcClearBtn = document.getElementById("hs-fta-calc-clear-btn");
  const hsCalcRegimeEl = document.getElementById("hs-fta-calc-regime-select");
  const hsCalcCifEl = document.getElementById("hs-fta-calc-cif-input");
  const hsCalcCurrencyEl = document.getElementById("hs-fta-calc-currency-select");
  const hsCalcFxEl = document.getElementById("hs-fta-calc-fx-input");
  const hsCalcQtyEl = document.getElementById("hs-fta-calc-qty-input");
  const hsCalcAsOfEl = document.getElementById("hs-fta-calc-as-of-input");
  const hsCalcEnvEl = document.getElementById("hs-fta-calc-env-select");
  const hsCalcImportRateEl = document.getElementById("hs-fta-calc-import-rate-input");
  const hsCalcSctRateEl = document.getElementById("hs-fta-calc-sct-rate-input");
  const hsCalcVatRateEl = document.getElementById("hs-fta-calc-vat-rate-input");
  const hsCalcResetRatesBtn = document.getElementById("hs-fta-calc-reset-rates-btn");
  const hsCalcTabsBar = document.getElementById("hs-fta-calc-snippet-tabs");

  populateHsFtaCalcRegimeSelect();
  if (hsCalcCodeEl && hsCalcRegimeEl && !state.hsCalcRateOverride) {
    const initNorm = normalizeHsCode(hsCalcCodeEl.value);
    if (initNorm.valid && HS_FTA_CALCULATOR_PRESETS[initNorm.normalized]) {
      syncHsFtaCalcRatesFromPreset(initNorm.normalized, hsCalcRegimeEl.value || "EVFTA");
    }
  }

  if (hsCalcCodeEl) {
    hsCalcCodeEl.addEventListener("input", () => {
      const norm = normalizeHsCode(hsCalcCodeEl.value);
      if (norm.valid && HS_FTA_CALCULATOR_PRESETS[norm.normalized]) {
        syncHsFtaCalcRatesFromPreset(norm.normalized, hsCalcRegimeEl?.value || "EVFTA");
      }
      renderHsFtaCalculator();
    });
  }
  if (hsCalcClearBtn && hsCalcCodeEl) {
    hsCalcClearBtn.addEventListener("click", () => {
      hsCalcCodeEl.value = "";
      hsCalcCodeEl.focus();
      renderHsFtaCalculator();
    });
  }
  if (hsCalcRegimeEl) {
    hsCalcRegimeEl.addEventListener("change", () => {
      const norm = normalizeHsCode(hsCalcCodeEl?.value || "");
      if (norm.valid && HS_FTA_CALCULATOR_PRESETS[norm.normalized]) {
        syncHsFtaCalcRatesFromPreset(norm.normalized, hsCalcRegimeEl.value, true);
      }
      renderHsFtaCalculator();
    });
  }
  for (const fieldEl of [hsCalcCifEl, hsCalcFxEl, hsCalcQtyEl, hsCalcAsOfEl]) {
    if (fieldEl) {
      fieldEl.addEventListener("input", () => {
        renderHsFtaCalculator();
      });
    }
  }
  for (const selEl of [hsCalcCurrencyEl, hsCalcEnvEl]) {
    if (selEl) {
      selEl.addEventListener("change", () => {
        renderHsFtaCalculator();
      });
    }
  }
  for (const rateEl of [hsCalcImportRateEl, hsCalcSctRateEl, hsCalcVatRateEl]) {
    if (rateEl) {
      rateEl.addEventListener("input", () => {
        state.hsCalcRateOverride = true;
        if (rateEl === hsCalcImportRateEl) {
          state.hsCalcImportRateOverride = true;
        }
        renderHsFtaCalculator();
      });
    }
  }
  if (hsCalcResetRatesBtn) {
    hsCalcResetRatesBtn.addEventListener("click", () => {
      const norm = normalizeHsCode(hsCalcCodeEl?.value || "");
      if (norm.valid && HS_FTA_CALCULATOR_PRESETS[norm.normalized]) {
        syncHsFtaCalcRatesFromPreset(norm.normalized, hsCalcRegimeEl?.value || "EVFTA");
      } else {
        if (hsCalcImportRateEl) hsCalcImportRateEl.value = "0";
        if (hsCalcSctRateEl) hsCalcSctRateEl.value = "0";
        if (hsCalcVatRateEl) hsCalcVatRateEl.value = "10";
        state.hsCalcRateOverride = false;
        state.hsCalcImportRateOverride = false;
      }
      renderHsFtaCalculator();
    });
  }
  for (const btn of document.querySelectorAll(".hs-fta-calc-preset-btn")) {
    btn.addEventListener("click", () => {
      if (btn.dataset.hsCalcPreset) {
        applyHsFtaCalculatorPreset(btn.dataset.hsCalcPreset, true);
      }
    });
  }
  for (const btn of document.querySelectorAll(".hs-fta-calc-filter-btn")) {
    btn.addEventListener("click", () => {
      if (btn.dataset.hsTableFilter) {
        state.hsCalcTableFilter = btn.dataset.hsTableFilter;
        renderHsFtaCalculator();
      }
    });
  }
  if (hsCalcTabsBar) {
    for (const tabBtn of hsCalcTabsBar.querySelectorAll('[role="tab"]')) {
      tabBtn.addEventListener("click", () => {
        if (tabBtn.dataset.tabKey) {
          state.hsCalcSnippetTab = tabBtn.dataset.tabKey;
          renderHsFtaCalculator();
        }
      });
    }
    wireTablistKeyboard(hsCalcTabsBar, (tabKey) => {
      if (tabKey) {
        state.hsCalcSnippetTab = tabKey;
        renderHsFtaCalculator();
      }
    });
  }

  const citeEvalAsOfEl = document.getElementById("citation-eval-as-of-input");
  const citeEvalEnvEl = document.getElementById("citation-eval-env-select");
  const citeEvalAnswerEl = document.getElementById("citation-eval-answer-input");
  const citeEvalClearBtn = document.getElementById("citation-eval-clear-btn");
  const citeEvalTabsBar = document.getElementById("citation-eval-snippet-tabs");

  if (citeEvalAnswerEl && !citeEvalAnswerEl.value) {
    applyCitationEvalPreset(state.citeEvalPreset, false);
  }
  if (citeEvalAnswerEl) {
    citeEvalAnswerEl.addEventListener("input", () => {
      state.citeEvalDirty = true;
      renderCitationEvalPlayground();
    });
  }
  if (citeEvalAsOfEl) {
    citeEvalAsOfEl.addEventListener("input", () => {
      renderCitationEvalPlayground();
    });
  }
  if (citeEvalEnvEl) {
    citeEvalEnvEl.addEventListener("change", () => {
      renderCitationEvalPlayground();
    });
  }
  if (citeEvalClearBtn && citeEvalAnswerEl) {
    citeEvalClearBtn.addEventListener("click", () => {
      state.citeEvalDirty = true;
      citeEvalAnswerEl.value = "";
      citeEvalAnswerEl.focus();
      renderCitationEvalPlayground();
    });
  }
  for (const btn of document.querySelectorAll(".cite-eval-preset-btn")) {
    btn.addEventListener("click", () => {
      if (btn.dataset.citeEvalPreset) {
        applyCitationEvalPreset(btn.dataset.citeEvalPreset, true);
      }
    });
  }
  if (citeEvalTabsBar) {
    for (const tabBtn of citeEvalTabsBar.querySelectorAll('[role="tab"]')) {
      tabBtn.addEventListener("click", () => {
        if (tabBtn.dataset.tabKey) {
          state.citeEvalSnippetTab = tabBtn.dataset.tabKey;
          renderCitationEvalPlayground();
        }
      });
    }
    wireTablistKeyboard(citeEvalTabsBar, (tabKey) => {
      if (tabKey) {
        state.citeEvalSnippetTab = tabKey;
        renderCitationEvalPlayground();
      }
    });
  }

  const einvMstEl = document.getElementById("einvoice-risk-mst-input");
  const einvStatusEl = document.getElementById("einvoice-risk-status-select");
  const einvAmountEl = document.getElementById("einvoice-risk-amount-input");
  const einvPaymentEl = document.getElementById("einvoice-risk-payment-select");
  const einvDateEl = document.getElementById("einvoice-risk-date-input");
  const einvTypeEl = document.getElementById("einvoice-risk-type-select");
  const einvEnvEl = document.getElementById("einvoice-risk-env-select");
  const einvTabsBar = document.getElementById("einvoice-risk-snippet-tabs");

  if (einvMstEl && !einvMstEl.value) {
    applyEinvoiceRiskPreset(state.einvPreset, false);
  }
  for (const fieldEl of [einvMstEl, einvAmountEl, einvDateEl]) {
    if (fieldEl) {
      fieldEl.addEventListener("input", () => {
        state.einvDirty = true;
        renderEinvoiceRiskPlayground();
      });
    }
  }
  for (const selEl of [einvStatusEl, einvPaymentEl, einvTypeEl]) {
    if (selEl) {
      selEl.addEventListener("change", () => {
        state.einvDirty = true;
        renderEinvoiceRiskPlayground();
      });
    }
  }
  if (einvEnvEl) {
    einvEnvEl.addEventListener("change", () => {
      renderEinvoiceRiskPlayground();
    });
  }
  for (const btn of document.querySelectorAll(".einv-preset-btn")) {
    btn.addEventListener("click", () => {
      if (btn.dataset.einvPreset) {
        applyEinvoiceRiskPreset(btn.dataset.einvPreset, true);
      }
    });
  }
  if (einvTabsBar) {
    for (const tabBtn of einvTabsBar.querySelectorAll('[role="tab"]')) {
      tabBtn.addEventListener("click", () => {
        if (tabBtn.dataset.tabKey) {
          state.einvSnippetTab = tabBtn.dataset.tabKey;
          renderEinvoiceRiskPlayground();
        }
      });
    }
    wireTablistKeyboard(einvTabsBar, (tabKey) => {
      if (tabKey) {
        state.einvSnippetTab = tabKey;
        renderEinvoiceRiskPlayground();
      }
    });
  }

  const tthcDriftFormEl = document.getElementById("tthc-drift-form");
  const tthcDriftCodeEl = document.getElementById("tthc-drift-code-input");
  const tthcDriftAsOfEl = document.getElementById("tthc-drift-as-of-input");
  const tthcDriftLevelEl = document.getElementById("tthc-drift-level-select");
  const tthcDriftEnvEl = document.getElementById("tthc-drift-env-select");
  const tthcDriftBasesEl = document.getElementById("tthc-drift-bases-input");
  const tthcDriftTabsBar = document.getElementById("tthc-drift-snippet-tabs");

  if (tthcDriftCodeEl && !tthcDriftCodeEl.value) {
    applyTthcDriftPreset(state.tthcDriftPreset, false);
  }
  if (tthcDriftFormEl) {
    tthcDriftFormEl.addEventListener("submit", (event) => {
      event.preventDefault();
      renderTthcDriftExplorer();
      const firstInvalid = tthcDriftFormEl.querySelector('[aria-invalid="true"]');
      if (firstInvalid && typeof firstInvalid.focus === "function") {
        firstInvalid.focus();
      }
    });
  }
  for (const fieldEl of [tthcDriftCodeEl, tthcDriftAsOfEl, tthcDriftBasesEl]) {
    if (fieldEl) {
      fieldEl.addEventListener("input", () => {
        state.tthcDriftDirty = true;
        renderTthcDriftExplorer();
      });
    }
  }
  if (tthcDriftLevelEl) {
    tthcDriftLevelEl.addEventListener("change", () => {
      state.tthcDriftDirty = true;
      renderTthcDriftExplorer();
    });
  }
  if (tthcDriftEnvEl) {
    tthcDriftEnvEl.addEventListener("change", () => {
      renderTthcDriftExplorer();
    });
  }
  for (const btn of document.querySelectorAll(".tthc-drift-preset-btn")) {
    btn.addEventListener("click", () => {
      if (btn.dataset.tthcDriftPreset) {
        applyTthcDriftPreset(btn.dataset.tthcDriftPreset, true);
      }
    });
  }
  if (tthcDriftTabsBar) {
    for (const tabBtn of tthcDriftTabsBar.querySelectorAll('[role="tab"]')) {
      tabBtn.addEventListener("click", () => {
        if (tabBtn.dataset.tabKey) {
          state.tthcDriftSnippetTab = tabBtn.dataset.tabKey;
          renderTthcDriftExplorer();
        }
      });
    }
    wireTablistKeyboard(tthcDriftTabsBar, (tabKey) => {
      if (tabKey) {
        state.tthcDriftSnippetTab = tabKey;
        renderTthcDriftExplorer();
      }
    });
  }

  const regImpactFormEl = document.getElementById("reg-impact-form");
  const regImpactUriEl = document.getElementById("reg-impact-uri-input");
  const regImpactDateAEl = document.getElementById("reg-impact-date-a-input");
  const regImpactDateBEl = document.getElementById("reg-impact-date-b-input");
  const regImpactEntityEl = document.getElementById("reg-impact-entity-type-select");
  const regImpactTaxEl = document.getElementById("reg-impact-tax-method-select");
  const regImpactDomEl = document.getElementById("reg-impact-domains-select");
  const regImpactEnvEl = document.getElementById("reg-impact-env-select");
  const regImpactTabsBar = document.getElementById("reg-impact-snippet-tabs");
  const regImpactTestNoChangeBtn = document.getElementById("reg-impact-test-no-change-btn");
  const regImpactTestUnmappedBtn = document.getElementById("reg-impact-test-unmapped-btn");
  const regImpactTestInvertedBtn = document.getElementById("reg-impact-test-inverted-btn");
  const regImpactResetBtn = document.getElementById("reg-impact-reset-btn");

  if (regImpactUriEl && !regImpactUriEl.value) {
    applyRegulatoryImpactPreset(state.regImpactPreset, false);
  }
  if (regImpactFormEl) {
    regImpactFormEl.addEventListener("submit", (event) => {
      event.preventDefault();
      renderRegulatoryImpactPlayground();
      const firstInvalid = regImpactFormEl.querySelector('[aria-invalid="true"]');
      if (firstInvalid && typeof firstInvalid.focus === "function") {
        firstInvalid.focus();
      }
    });
  }
  for (const fieldEl of [regImpactUriEl, regImpactDateAEl, regImpactDateBEl]) {
    if (fieldEl) {
      fieldEl.addEventListener("input", () => {
        state.regImpactDirty = true;
        renderRegulatoryImpactPlayground();
      });
    }
  }
  for (const selEl of [regImpactEntityEl, regImpactTaxEl, regImpactDomEl]) {
    if (selEl) {
      selEl.addEventListener("change", () => {
        state.regImpactDirty = true;
        renderRegulatoryImpactPlayground();
      });
    }
  }
  if (regImpactEnvEl) {
    regImpactEnvEl.addEventListener("change", () => {
      renderRegulatoryImpactPlayground();
    });
  }
  for (const btn of document.querySelectorAll(".reg-impact-preset-btn")) {
    btn.addEventListener("click", () => {
      if (btn.dataset.regImpactPreset) {
        applyRegulatoryImpactPreset(btn.dataset.regImpactPreset, true);
      }
    });
  }
  if (regImpactTestNoChangeBtn) {
    regImpactTestNoChangeBtn.addEventListener("click", () => {
      const preset = REG_IMPACT_PRESETS[state.regImpactPreset] || REG_IMPACT_PRESETS.enterprise_545;
      state.regImpactDirty = true;
      if (regImpactDateAEl) regImpactDateAEl.value = preset.noChangeWindow.dateA;
      if (regImpactDateBEl) regImpactDateBEl.value = preset.noChangeWindow.dateB;
      renderRegulatoryImpactPlayground();
    });
  }
  if (regImpactTestUnmappedBtn) {
    regImpactTestUnmappedBtn.addEventListener("click", () => {
      const preset = REG_IMPACT_PRESETS[state.regImpactPreset] || REG_IMPACT_PRESETS.enterprise_545;
      state.regImpactDirty = true;
      if (regImpactDateAEl) regImpactDateAEl.value = preset.dateA;
      if (regImpactDateBEl) regImpactDateBEl.value = preset.dateB;
      if (regImpactDomEl) regImpactDomEl.value = "customs";
      renderRegulatoryImpactPlayground();
    });
  }
  if (regImpactTestInvertedBtn) {
    regImpactTestInvertedBtn.addEventListener("click", () => {
      const preset = REG_IMPACT_PRESETS[state.regImpactPreset] || REG_IMPACT_PRESETS.enterprise_545;
      state.regImpactDirty = true;
      if (regImpactDateAEl) regImpactDateAEl.value = preset.dateB;
      if (regImpactDateBEl) regImpactDateBEl.value = preset.dateA;
      renderRegulatoryImpactPlayground();
    });
  }
  if (regImpactResetBtn) {
    regImpactResetBtn.addEventListener("click", () => {
      applyRegulatoryImpactPreset(state.regImpactPreset, true);
    });
  }
  if (regImpactTabsBar) {
    for (const tabBtn of regImpactTabsBar.querySelectorAll('[role="tab"]')) {
      tabBtn.addEventListener("click", () => {
        if (tabBtn.dataset.tabKey) {
          state.regImpactSnippetTab = tabBtn.dataset.tabKey;
          renderRegulatoryImpactPlayground();
        }
      });
    }
    wireTablistKeyboard(regImpactTabsBar, (tabKey) => {
      if (tabKey) {
        state.regImpactSnippetTab = tabKey;
        renderRegulatoryImpactPlayground();
      }
    });
  }

  const whSecretEl = document.getElementById("wh-secret");
  const whTimestampEl = document.getElementById("wh-timestamp");
  const whBodyEl = document.getElementById("wh-body");
  const whSigInputEl = document.getElementById("wh-signature-input");
  const whNowBtn = document.getElementById("wh-now-btn");
  const whFillSigBtn = document.getElementById("wh-fill-sig-btn");

  function applyWebhookPreset(presetKey) {
    const preset = WEBHOOK_PRESETS[presetKey] || WEBHOOK_PRESETS.amended;
    if (whSecretEl) whSecretEl.value = preset.secret;
    if (whTimestampEl) {
      whTimestampEl.value = preset.useNow
        ? String(Math.floor(Date.now() / 1000))
        : preset.timestamp || String(Math.floor(Date.now() / 1000));
    }
    if (whBodyEl) whBodyEl.value = preset.body;
    if (whSigInputEl) whSigInputEl.value = preset.verifySig || "";
    renderWebhookTester();
  }

  if (whBodyEl && whTimestampEl && !whBodyEl.value) {
    const def = WEBHOOK_PRESETS.amended;
    whBodyEl.value = def.body;
    if (!whTimestampEl.value) {
      whTimestampEl.value = String(Math.floor(Date.now() / 1000));
    }
  }

  for (const inputEl of [whSecretEl, whTimestampEl, whBodyEl, whSigInputEl]) {
    if (inputEl) {
      inputEl.addEventListener("input", () => {
        renderWebhookTester();
      });
    }
  }

  if (whNowBtn && whTimestampEl) {
    whNowBtn.addEventListener("click", () => {
      whTimestampEl.value = String(Math.floor(Date.now() / 1000));
      renderWebhookTester();
    });
  }

  if (whFillSigBtn && whSigInputEl) {
    whFillSigBtn.addEventListener("click", () => {
      if (whLastComputedSig) {
        whSigInputEl.value = whLastComputedSig;
        renderWebhookTester();
      }
    });
  }

  for (const btn of document.querySelectorAll(".wh-preset-btn")) {
    btn.addEventListener("click", () => {
      if (btn.dataset.whPreset) {
        applyWebhookPreset(btn.dataset.whPreset);
      }
    });
  }

  // --- Sync Hero Stats from Live Data ---
  const counts = DATA.meta?.counts;
  if (counts) {
    const setStat = (id, val) => {
      const node = document.getElementById(id);
      if (node && val !== undefined) node.textContent = String(val);
    };
    setStat("stat-mcp-total", counts.mcpToolsTotal);
    setStat("stat-rest-total", counts.restOpsTotal);
    setStat("stat-configs-total", counts.localConfigsTotal);
    setStat("stat-gpt-total", counts.customGptOpsTotal);
  }

  // --- Initial Render ---
  wireSandboxExplorerListeners();
  wireSnippetGeneratorListeners();
  wireWalkthroughListeners();
  setLanguage(state.lang, false);

  globalThis.__DOS_LUAT_PORTAL__ = Object.freeze({
    state,
    I18N: Object.freeze({
      vi: Object.freeze({ ...I18N.vi }),
      en: Object.freeze({ ...I18N.en }),
    }),
    validateIsoDate,
    isPrivateOrLocalHostname,
    parseAndValidateCanonicalUri,
    TEMPLATE_ID_RE,
    isValidTemplateId,
    inspectTemplateId,
    sanitizeOfficialGovDownloadUrl,
    inspectOfficialGovDownloadUrl,
    renderTemplateGovInspector,
    HS_TARIFF_REGIMES,
    normalizeHsCode,
    calculateOfflineHsTariff,
    renderHsFtaInspector,
    PROCEDURE_CODE_OR_SLUG_RE,
    DVCQG_SOURCE_URL_PREFIX,
    validateProcedureCodeOrSlug,
    inspectDvcqgSourceUrl,
    renderTthcInspector,
    CONTRACT_PLAYBOOK_RULES,
    CONTRACT_PLAYBOOK_SAMPLES,
    extractContractCitations,
    evaluateContractPlaybook,
    renderContractPlaybookInspector,
    BITEMPORAL_SLIDER_MIN_DATE,
    BITEMPORAL_SLIDER_MAX_DATE,
    BITEMPORAL_DEFAULT_DATE,
    BITEMPORAL_TIMELINE_PRESETS,
    BITEMPORAL_TIMELINE_TRACKS,
    sliderIndexToIsoDate,
    isoDateToSliderIndex,
    evaluateBitemporalDocument,
    evaluateBitemporalTimeline,
    buildBitemporalCommands,
    renderBitemporalTimelineInspector,
    USAGE_PLANNER_WORKFLOW_GROUPS,
    USAGE_PLANNER_PRESETS,
    getUsagePlannerToolCatalog,
    evaluateApiUsagePlan,
    buildUsagePlannerSnippets,
    applyUsagePlannerPreset,
    renderApiUsageEstimator,
    WEBHOOK_SIMULATOR_DEMO_SECRET,
    WEBHOOK_SIMULATOR_PRESETS,
    WEBHOOK_SIMULATOR_MODES,
    WEBHOOK_SIMULATOR_SNIPPET_TABS,
    evaluateWebhookSimulation,
    buildWebhookSimulatorSnippets,
    applyWebhookSimulatorPreset,
    applyWebhookSimulatorMode,
    renderWebhookSimulator,
    HS_FTA_REGIME_META,
    HS_FTA_CALCULATOR_PRESETS,
    HS_FTA_CALC_SNIPPET_TABS,
    evaluateHsFtaCalculator,
    buildHsFtaCalculatorSnippets,
    applyHsFtaCalculatorPreset,
    renderHsFtaCalculator,
    CITATION_EVAL_DEFAULT_DATE,
    CITATION_EVAL_SNIPPET_TABS,
    CITATION_EVAL_PRESETS,
    extractCitationEvalItems,
    evaluateCitationFaithfulness,
    buildCitationEvalSnippets,
    applyCitationEvalPreset,
    renderCitationEvalPlayground,
    EINVOICE_RISK_CASHLESS_CUTOVER_DATE,
    EINVOICE_RISK_CASHLESS_THRESHOLD_NEW_VND,
    EINVOICE_RISK_CASHLESS_THRESHOLD_OLD_VND,
    EINVOICE_RISK_DECREE_70_DATE,
    EINVOICE_RISK_DECREE_254_DATE,
    EINVOICE_RISK_SNIPPET_TABS,
    EINVOICE_RISK_PRESETS,
    validateVietnamMst,
    resolveEinvoiceGoverningDecree,
    evaluateEinvoiceVendorRisk,
    buildEinvoiceRiskSnippets,
    applyEinvoiceRiskPreset,
    renderEinvoiceRiskPlayground,
    TTHC_DRIFT_CODE_RE,
    TTHC_DRIFT_SNIPPET_TABS,
    TTHC_DRIFT_SEVERITIES,
    TTHC_DRIFT_LEGAL_BASIS_CATALOG,
    TTHC_DRIFT_PRESETS,
    validateDvcqgProcedureCode,
    buildSanitizedDvcqgDeepLink,
    evaluateTthcLegalBasisStatus,
    parseManualTthcLegalBases,
    evaluateTthcDrift,
    buildTthcDriftSnippets,
    applyTthcDriftPreset,
    renderTthcDriftExplorer,
    REG_IMPACT_SNIPPET_TABS,
    REG_IMPACT_ENTITY_TYPES,
    REG_IMPACT_TAX_METHODS,
    REG_IMPACT_BASES,
    REG_IMPACT_PRESETS,
    isConsolidatedLegalDocRef,
    separateOperativeFromConsolidated,
    buildRegulatoryImpactRequestPayload,
    evaluateRegulatoryImpact,
    buildRegulatoryImpactSnippets,
    applyRegulatoryImpactPreset,
    renderRegulatoryImpactPlayground,
    computeBrowserHmacSha256,
    constantTimeEqual,
    getSandboxTargets,
    getSandboxFieldSpecs,
    getDefaultSandboxValues,
    validateSandboxInputs,
    simulateSandboxExecution,
    renderSandboxExplorer,
    renderSnippetGenerator,
    WALKTHROUGH_SCENARIOS,
    getWalkthroughScenario,
    runWalkthroughDryRun,
    renderWalkthroughs,
    setLanguage,
  });
})();
