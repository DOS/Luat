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

  const I18N = {
    vi: {
      docTitle: `DOS/Luat — Cổng Tài liệu Pháp lý Việt Nam & MCP ${DATA.meta?.mcpProtocolVersion ?? "2025-03-26"}`,
      skipLink: "Chuyển đến nội dung chính",
      brandSub: "Cổng Tài liệu Nhà phát triển",
      navLabel: "Điều hướng chính",
      navConnectors: "Bộ kết nối AI",
      navMcp: "11 công cụ MCP",
      navRest: "REST API v1",
      navQuickstart: "Bắt đầu nhanh & SDK",
      navTools: "Công cụ thử nghiệm",
      navArchitecture: "Kiến trúc & Giấy phép",
      langGroupLabel: "Ngôn ngữ hiển thị",
      themeLightAction: "Chế độ sáng",
      themeDarkAction: "Chế độ tối",
      themeToggleAria: "Chuyển giao diện sáng hoặc tối",
      heroTitle: "Hạ tầng Trí tuệ Pháp lý Việt Nam cho Con người & AI Agents",
      heroLead:
        "Tài liệu tương tác song ngữ cho hệ sinh thái mở DOS/Luat: kết nối trực tiếp máy chủ Remote MCP tại api.dos.ai/mcp/law, tra cứu 11 công cụ MCP 2025-03-26, 19 thao tác REST v1 và cấu hình sẵn cho Claude, ChatGPT, Gemini, Codex, VS Code, Cursor.",
      ctaLuatApp: "Tra cứu miễn phí trên Luat.app ↗",
      ctaBetaLuat: "Thử nghiệm beta.luat.app ↗",
      ctaApiPortal: "Cổng API & MCP luat.app ↗",
      ctaOpenApi: "Tải OpenAPI v1 (.yaml)",
      ctaCustomGpt: "Tải Custom GPT OpenAPI (.json)",
      ctaLlmsTxt: "llms.txt",
      ctaLlmsFullTxt: "llms-full.txt",
      statMcpLabel: "Công cụ MCP (9 Miễn phí · 2 Trả phí)",
      statRestLabel: "Thao tác REST v1 trên 17 đường dẫn",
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
      trackLocalTitle: "Hướng B — Cấu hình CLI & IDE cục bộ (13 mẫu trực tiếp từ mcp/configs/*)",
      badgeLocalConfig: "13 cấu hình chuẩn",
      trackLocalDesc:
        "Chọn công cụ lập trình của bạn để xem đúng tệp cấu hình từ mcp/configs/ và lệnh khởi tạo không ghi đè dữ liệu hiện có bằng dos-law-check init.",
      trackGptTitle: "Hướng C — ChatGPT Custom GPT Actions (OpenAPI 3.1.0 rút gọn)",
      badgeReadOnly10: "● 10 thao tác chỉ đọc",
      trackGptDesc:
        "Dành riêng cho GPT Builder: schema rút gọn từ connectors/chatgpt/openapi-custom-gpt.json với toàn bộ 10 thao tác chỉ đọc (x-openai-isConsequential: false, tuyệt đối không chứa tenant_org_id).",
      downloadCustomGptBtn: "Tải xuống openapi-custom-gpt.json",
      viewCustomGptBtn: "Mở tệp JSON gốc ↗",
      mcpTitle: "2. Danh mục 11 công cụ MCP (MCP 2025-03-26)",
      mcpLead:
        "Được đồng bộ trực tiếp từ mcp/tools.json. Mỗi công cụ trả về EvidencePack gắn chặt Canonical ELI/AKN URI và version_id bất biến.",
      mcpSearchLabel: "Tìm kiếm công cụ MCP (tên, mô tả hoặc tham số)",
      mcpSearchPlaceholder: "Ví dụ: verify_citation, as_of_date, obligations...",
      mcpTierFilterAria: "Lọc theo gói MCP",
      filterAllMcp: "Tất cả (11)",
      filterFreeMcp: "● Miễn phí (9)",
      filterPaidMcp: "◆ Trả phí / Tenant (2)",
      restTitle: "3. Trình khám phá REST API v1 (OpenAPI 3.1.0)",
      restLead:
        "Đọc trực tiếp từ docs/openapi-v1.yaml với máy chủ gốc https://api.dos.ai/v1/law. Bao gồm 11 tuyến tra cứu miễn phí và 8 tuyến tuân thủ, webhook & ghi chú theo tenant.",
      viewOpenApiBtn: "Xem đặc tả openapi-v1.yaml ↗",
      restSearchLabel: "Tìm tuyến REST v1 (đường dẫn, operationId, mô tả)",
      restSearchPlaceholder: "Ví dụ: /v1/law/effectiveness, /watch/subscriptions, annotations...",
      restTierFilterAria: "Lọc theo gói REST",
      filterAllRest: "Tất cả (19)",
      filterFreeRest: "● Miễn phí (11)",
      filterPaidRest: "◆ Trả phí / Tenant (8)",
      restMethodFilterAria: "Lọc theo phương thức HTTP",
      filterMethodAll: "Mọi Method",
      quickstartTitle: "4. Bắt đầu nhanh, SDK, CLI (dos-law-check) & Mã lỗi chuẩn",
      quickstartLead:
        "Cả TypeScript SDK (@dos.ai/law), Python SDK (dos-law) và Go SDK (sdks/go) đều không có phụ thuộc runtime bên thứ ba, hỗ trợ REST v1, MCP 2025-03-26, retry 429/503 và xác thực webhook HMAC-SHA256.",
      errorsTitle: "13 mã lỗi chuẩn (LawErrorCode) & xử lý HTTP Gateway",
      errorsLead:
        "Khi gặp 402 Payment Required, 429 Too Many Requests hoặc 503 Service Unavailable, luôn kiểm tra header Retry-After và lưu lại X-Request-Id để đối chiếu.",
      toolsTitle: "5. Công cụ thử nghiệm nhanh (Snippet Generator, Canonical URI & Webhook HMAC-SHA256)",
      toolsLead:
        "Chạy 100% cục bộ trên trình duyệt (client-side), tuyệt đối không gửi dữ liệu hay khóa bí mật ra ngoài mạng.",
      snipGenTitle: "Trình tạo mã gọi API & MCP 1 chạm (1-Click Snippet Generator)",
      snipGenDesc:
        "Chọn bất kỳ tuyến REST v1 (19 thao tác) hoặc công cụ MCP 2025-03-26 (11 công cụ) để lấy ngay đoạn mã chạy thật cho curl, TypeScript (@dos.ai/law), Python (dos-law), Go (sdks/go) và MCP JSON-RPC.",
      snipPresetsLabel: "Mẫu phổ biến:",
      snipPresetsAria: "Mẫu Endpoint phổ biến",
      snipModeLabel: "Chế độ giao thức",
      snipModeAria: "Chọn loại giao thức",
      snipModeRest: "REST API v1 (19)",
      snipModeMcp: "Công cụ MCP (11)",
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
      archTitle: "6. Ranh giới Kiến trúc: Lõi Đóng (DOS/DOS.AI) + Hệ sinh thái Mở (DOS/Luat)",
      archLead:
        "DOS/Luat (giấy phép Apache-2.0) là lớp giao diện công khai mỏng hướng tới lập trình viên và AI Agent; toàn bộ dữ liệu pháp lý Gold và hạ tầng tính toán vận hành bảo mật trong DOS/DOS.AI.",
      archTableCaption: "Phân tách trách nhiệm giữa hệ sinh thái mở công khai và lõi độc quyền",
      colLayer: "Thành phần",
      colRepo: "Nơi lưu trữ / Vận hành",
      colLicense: "Giấy phép & Quyền truy cập",
      rowSdkTitle: "SDK TypeScript (@dos.ai/law), Python (dos-law), Go (sdks/go) & CLI dos-law-check",
      rowSdkLicense: "Apache-2.0 · Công khai trên GitHub",
      rowMcpTitle: "Manifest MCP (server.json, 11 công cụ), 13 cấu hình CLI/IDE, Agent Skills & Workflows",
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
      customGptOpsTitle: "10 thao tác chỉ đọc có sẵn trong openapi-custom-gpt.json",
      copyJsonBtn: "Sao chép JSON Schema",
      copyInstructionsBtn: "Sao chép Instructions",
      localConfigTabAria: "Chọn công cụ CLI hoặc IDE cục bộ",
      quickstartTabAria: "Chọn hướng dẫn bắt đầu nhanh theo ngôn ngữ",
      snippetTabAria: "Chọn ngôn ngữ đoạn mã",
      subscribeSecurityNote:
        "Bảo mật: tenant_org_id gắn chặt phía server (tuyệt đối không truyền trong payload). webhook_url bắt buộc HTTPS công khai và chặn SSRF.",
    },
    en: {
      docTitle: `DOS/Luat — Vietnamese Legal Intelligence & MCP ${DATA.meta?.mcpProtocolVersion ?? "2025-03-26"} Developer Portal`,
      skipLink: "Skip to main content",
      brandSub: "Developer Documentation Portal",
      navLabel: "Primary navigation",
      navConnectors: "AI Connectors",
      navMcp: "11 MCP Tools",
      navRest: "REST API v1",
      navQuickstart: "Quickstart & SDKs",
      navTools: "Interactive Tools",
      navArchitecture: "Architecture & License",
      langGroupLabel: "Display language",
      themeLightAction: "Light mode",
      themeDarkAction: "Dark mode",
      themeToggleAria: "Toggle light or dark color scheme",
      heroTitle: "Vietnamese Legal Intelligence Infrastructure for Humans & AI Agents",
      heroLead:
        "Bilingual interactive developer portal for the DOS/Luat Open Ecosystem: connect directly to the hosted Remote MCP server at api.dos.ai/mcp/law, explore all 11 MCP 2025-03-26 tools, 19 REST v1 operations, and one-click configs for Claude, ChatGPT, Gemini, Codex, VS Code, and Cursor.",
      ctaLuatApp: "Search Free on Luat.app ↗",
      ctaBetaLuat: "Try beta.luat.app ↗",
      ctaApiPortal: "API & MCP Portal (luat.app) ↗",
      ctaOpenApi: "Download OpenAPI v1 (.yaml)",
      ctaCustomGpt: "Download Custom GPT OpenAPI (.json)",
      ctaLlmsTxt: "llms.txt",
      ctaLlmsFullTxt: "llms-full.txt",
      statMcpLabel: "MCP Tools (9 Free · 2 Paid)",
      statRestLabel: "REST v1 Operations across 17 paths",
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
      trackLocalTitle: "Track B — Local CLI & IDE Configs (13 Templates Live from mcp/configs/*)",
      badgeLocalConfig: "13 canonical configs",
      trackLocalDesc:
        "Choose your coding CLI or IDE to copy the exact template from mcp/configs/ or merge safely without overwriting existing servers using dos-law-check init.",
      trackGptTitle: "Track C — ChatGPT Custom GPT Actions (Trimmed OpenAPI 3.1.0)",
      badgeReadOnly10: "● 10 read-only ops",
      trackGptDesc:
        "Purpose-built for GPT Builder from connectors/chatgpt/openapi-custom-gpt.json: 10 read-only operations (x-openai-isConsequential: false, zero tenant_org_id exposure).",
      downloadCustomGptBtn: "Download openapi-custom-gpt.json",
      viewCustomGptBtn: "Open Raw JSON ↗",
      mcpTitle: "2. Interactive 11-Tool MCP Catalog (MCP 2025-03-26)",
      mcpLead:
        "Generated directly from mcp/tools.json. Every retrieval and verification tool returns grounded EvidencePack payloads with Canonical ELI/AKN URIs and immutable version_ids.",
      mcpSearchLabel: "Search MCP tools (name, description, or parameters)",
      mcpSearchPlaceholder: "e.g., verify_citation, as_of_date, obligations...",
      mcpTierFilterAria: "Filter MCP tools by tier",
      filterAllMcp: "All (11)",
      filterFreeMcp: "● Free (9)",
      filterPaidMcp: "◆ Paid / Tenant (2)",
      restTitle: "3. REST API v1 Route Explorer (OpenAPI 3.1.0)",
      restLead:
        "Parsed live from docs/openapi-v1.yaml targeting https://api.dos.ai/v1/law: 11 Free read-only operations plus 8 Paid/Tenant compliance, webhook, feedback, and annotation operations.",
      viewOpenApiBtn: "View openapi-v1.yaml ↗",
      restSearchLabel: "Filter REST v1 routes (path, operationId, summary)",
      restSearchPlaceholder: "e.g., /v1/law/effectiveness, /watch/subscriptions, annotations...",
      restTierFilterAria: "Filter REST operations by tier",
      filterAllRest: "All (19)",
      filterFreeRest: "● Free (11)",
      filterPaidRest: "◆ Paid / Tenant (8)",
      restMethodFilterAria: "Filter REST operations by HTTP method",
      filterMethodAll: "All Methods",
      quickstartTitle: "4. Quickstart, SDKs, CLI (dos-law-check) & Error Codes",
      quickstartLead:
        "All three official SDKs — TypeScript (@dos.ai/law), Python (dos-law), and Go (sdks/go) — ship with zero runtime dependencies, automatic 429/503 retries, MCP 2025-03-26, and HMAC-SHA256 webhook verification.",
      errorsTitle: "13 Canonical LawErrorCode Values & Gateway Handling",
      errorsLead:
        "On 402 Payment Required, 429 Too Many Requests, or 503 Service Unavailable, inspect Retry-After and record X-Request-Id for support diagnostics.",
      toolsTitle: "5. Interactive Playgrounds (Snippet Generator, Canonical URI & HMAC-SHA256 Webhook Tester)",
      toolsLead:
        "100% client-side in your browser — never sends payloads, URIs, or test secrets over the network.",
      snipGenTitle: "1-Click API & MCP Snippet Generator",
      snipGenDesc:
        "Pick any of the 19 REST v1 endpoints or 11 MCP 2025-03-26 tools and copy ready-to-run snippets for curl, TypeScript (@dos.ai/law), Python (dos-law), Go (sdks/go), or MCP JSON-RPC.",
      snipPresetsLabel: "Popular targets:",
      snipPresetsAria: "Popular endpoint presets",
      snipModeLabel: "Protocol mode",
      snipModeAria: "Select protocol mode",
      snipModeRest: "REST API v1 (19)",
      snipModeMcp: "MCP Tools (11)",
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
      archTitle: "6. Architecture Boundary: Closed Core (DOS/DOS.AI) + Open Ecosystem (DOS/Luat)",
      archLead:
        "DOS/Luat (Apache-2.0) is strictly the thin public Open Ecosystem layer for developers and AI agents; all Gold legal corpora, graph engines, and gateways stay private in DOS/DOS.AI.",
      archTableCaption: "Responsibility boundary between public Open Ecosystem and private Closed Core",
      colLayer: "Layer",
      colRepo: "Repository / Runtime",
      colLicense: "License & Access",
      rowSdkTitle: "TypeScript (@dos.ai/law), Python (dos-law), Go (sdks/go) SDKs & dos-law-check CLI",
      rowSdkLicense: "Apache-2.0 · Public on GitHub",
      rowMcpTitle: "MCP Registry (server.json, 11 Tools), 13 CLI/IDE Configs, Agent Skills & Workflows",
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
      customGptOpsTitle: "10 Read-Only Operations Included in openapi-custom-gpt.json",
      copyJsonBtn: "Copy JSON Schema",
      copyInstructionsBtn: "Copy Instructions",
      localConfigTabAria: "Select local CLI or IDE client",
      quickstartTabAria: "Select quickstart language tab",
      snippetTabAria: "Select code snippet language",
      subscribeSecurityNote:
        "Security invariant: tenant_org_id is strictly server-bound (never caller-supplied). webhook_url enforces public HTTPS-only delivery and SSRF protection.",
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
      onSelect(targetTab.dataset.snippetLang || targetTab.dataset.tabKey);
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

  // --- Render 11 MCP Tools ---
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
          "# Kiểm tra bắt tay MCP 2025-03-26 & 11 công cụ / Verify MCP handshake",
          'DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-check',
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
    renderSnippetGenerator();
    populateUriComposerTypes();
    renderUriInspector();
    renderWebhookTester();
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
  wireSnippetGeneratorListeners();
  setLanguage(state.lang, false);
})();
