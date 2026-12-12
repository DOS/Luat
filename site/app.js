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
      navArchitecture: "Kiến trúc & Giấy phép",
      langGroupLabel: "Ngôn ngữ hiển thị",
      themeLightAction: "Chế độ sáng",
      themeDarkAction: "Chế độ tối",
      themeToggleAria: "Chuyển giao diện sáng hoặc tối",
      heroTitle: "Hạ tầng Trí tuệ Pháp lý Việt Nam cho Con người & AI Agents",
      heroLead:
        "Tài liệu tương tác song ngữ cho hệ sinh thái mở DOS/Luat: kết nối trực tiếp máy chủ Remote MCP tại law.dos.ai/mcp, tra cứu 11 công cụ MCP 2025-03-26, 19 thao tác REST v1 và cấu hình sẵn cho Claude, ChatGPT, Gemini, Codex, VS Code, Cursor.",
      ctaLuatApp: "Tra cứu miễn phí trên Luat.app ↗",
      ctaBetaLuat: "Thử nghiệm beta.luat.app ↗",
      ctaLawDosAi: "Cổng API & MCP law.dos.ai ↗",
      ctaOpenApi: "Tải OpenAPI v1 (.yaml)",
      ctaCustomGpt: "Tải Custom GPT OpenAPI (.json)",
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
        "Đăng nhập 1 chạm DOS.Me OAuth 2.1: Luồng OAuth 2.1 được quản lý hoàn toàn phía server trên https://law.dos.ai (hỗ trợ cả Bearer token dos_sk_... khi cấu hình thủ công).",
      copyUrlBtn: "Sao chép URL",
      copyRemoteUrlAria: "Sao chép URL Remote MCP https://law.dos.ai/mcp",
      claudeWebCardTitle: "Claude.ai (Web & Mobile)",
      claudeWebCardDesc:
        "Mở Settings → Connectors → Add custom connector → dán https://law.dos.ai/mcp và xác thực bằng 1 chạm DOS.Me OAuth 2.1 hoặc API key dos_sk_....",
      chatgptConnCardTitle: "ChatGPT Connectors / Developer Mode",
      chatgptConnCardDesc:
        "Thêm Remote MCP Server với URL https://law.dos.ai/mcp (giao thức Streamable HTTP MCP 2025-03-26) và đăng nhập qua DOS.Me OAuth 2.1 phía server.",
      trackLocalTitle: "Hướng B — Cấu hình CLI & IDE cục bộ (8 mẫu trực tiếp từ mcp/configs/*)",
      badgeLocalConfig: "8 cấu hình chuẩn",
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
        "Đọc trực tiếp từ docs/openapi-v1.yaml với máy chủ gốc https://law.dos.ai/v1. Bao gồm 11 tuyến tra cứu miễn phí và 8 tuyến tuân thủ, webhook & ghi chú theo tenant.",
      viewOpenApiBtn: "Xem đặc tả openapi-v1.yaml ↗",
      restSearchLabel: "Tìm tuyến REST v1 (đường dẫn, operationId, mô tả)",
      restSearchPlaceholder: "Ví dụ: /laws/effectiveness, /watch/subscriptions, annotations...",
      restTierFilterAria: "Lọc theo gói REST",
      filterAllRest: "Tất cả (19)",
      filterFreeRest: "● Miễn phí (11)",
      filterPaidRest: "◆ Trả phí / Tenant (8)",
      restMethodFilterAria: "Lọc theo phương thức HTTP",
      filterMethodAll: "Mọi Method",
      quickstartTitle: "4. Bắt đầu nhanh, SDK, CLI (dos-law-check) & Mã lỗi chuẩn",
      quickstartLead:
        "Cả TypeScript SDK (@dos/law-sdk) và Python SDK (dos-law-sdk) đều không có phụ thuộc runtime bên thứ ba, hỗ trợ REST v1, MCP 2025-03-26, retry 429/503 và xác thực webhook HMAC-SHA256.",
      errorsTitle: "12 mã lỗi chuẩn (LawErrorCode) & xử lý HTTP Gateway",
      errorsLead:
        "Khi gặp 402 Payment Required, 429 Too Many Requests hoặc 503 Service Unavailable, luôn kiểm tra header Retry-After và lưu lại X-Request-Id để đối chiếu.",
      archTitle: "5. Ranh giới Kiến trúc: Lõi Đóng (DOS/DOS.AI) + Hệ sinh thái Mở (DOS/Luat)",
      archLead:
        "DOS/Luat (giấy phép Apache-2.0) là lớp giao diện công khai mỏng hướng tới lập trình viên và AI Agent; toàn bộ dữ liệu pháp lý Gold và hạ tầng tính toán vận hành bảo mật trong DOS/DOS.AI.",
      archTableCaption: "Phân tách trách nhiệm giữa hệ sinh thái mở công khai và lõi độc quyền",
      colLayer: "Thành phần",
      colRepo: "Nơi lưu trữ / Vận hành",
      colLicense: "Giấy phép & Quyền truy cập",
      rowSdkTitle: "SDK TypeScript (@dos/law-sdk), Python (dos-law-sdk) & CLI dos-law-check",
      rowSdkLicense: "Apache-2.0 · Công khai trên GitHub",
      rowMcpTitle: "Manifest 11 công cụ MCP, 8 cấu hình CLI/IDE & Custom GPT OpenAPI",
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
      navArchitecture: "Architecture & License",
      langGroupLabel: "Display language",
      themeLightAction: "Light mode",
      themeDarkAction: "Dark mode",
      themeToggleAria: "Toggle light or dark color scheme",
      heroTitle: "Vietnamese Legal Intelligence Infrastructure for Humans & AI Agents",
      heroLead:
        "Bilingual interactive developer portal for the DOS/Luat Open Ecosystem: connect directly to the hosted Remote MCP server at law.dos.ai/mcp, explore all 11 MCP 2025-03-26 tools, 19 REST v1 operations, and one-click configs for Claude, ChatGPT, Gemini, Codex, VS Code, and Cursor.",
      ctaLuatApp: "Search Free on Luat.app ↗",
      ctaBetaLuat: "Try beta.luat.app ↗",
      ctaLawDosAi: "API & MCP Portal law.dos.ai ↗",
      ctaOpenApi: "Download OpenAPI v1 (.yaml)",
      ctaCustomGpt: "Download Custom GPT OpenAPI (.json)",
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
        "1-click DOS.Me OAuth 2.1: OAuth 2.1 flow is managed server-side on https://law.dos.ai (also supports manual Bearer dos_sk_... API keys).",
      copyUrlBtn: "Copy URL",
      copyRemoteUrlAria: "Copy Remote MCP URL https://law.dos.ai/mcp",
      claudeWebCardTitle: "Claude.ai (Web & Mobile)",
      claudeWebCardDesc:
        "Go to Settings → Connectors → Add custom connector → paste https://law.dos.ai/mcp and sign in with 1-click DOS.Me OAuth 2.1 or a dos_sk_... key.",
      chatgptConnCardTitle: "ChatGPT Connectors / Developer Mode",
      chatgptConnCardDesc:
        "Add a Remote MCP Server pointing to https://law.dos.ai/mcp (Streamable HTTP MCP 2025-03-26) with server-side DOS.Me OAuth 2.1.",
      trackLocalTitle: "Track B — Local CLI & IDE Configs (8 Templates Live from mcp/configs/*)",
      badgeLocalConfig: "8 canonical configs",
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
        "Parsed live from docs/openapi-v1.yaml targeting https://law.dos.ai/v1: 11 Free read-only operations plus 8 Paid/Tenant compliance, webhook, feedback, and annotation operations.",
      viewOpenApiBtn: "View openapi-v1.yaml ↗",
      restSearchLabel: "Filter REST v1 routes (path, operationId, summary)",
      restSearchPlaceholder: "e.g., /laws/effectiveness, /watch/subscriptions, annotations...",
      restTierFilterAria: "Filter REST operations by tier",
      filterAllRest: "All (19)",
      filterFreeRest: "● Free (11)",
      filterPaidRest: "◆ Paid / Tenant (8)",
      restMethodFilterAria: "Filter REST operations by HTTP method",
      filterMethodAll: "All Methods",
      quickstartTitle: "4. Quickstart, SDKs, CLI (dos-law-check) & Error Codes",
      quickstartLead:
        "Both @dos/law-sdk (TypeScript) and dos-law-sdk (Python) ship with zero runtime dependencies, automatic 429/503 retries, MCP 2025-03-26, and HMAC-SHA256 webhook verification.",
      errorsTitle: "12 Canonical LawErrorCode Values & Gateway Handling",
      errorsLead:
        "On 402 Payment Required, 429 Too Many Requests, or 503 Service Unavailable, inspect Retry-After and record X-Request-Id for support diagnostics.",
      archTitle: "5. Architecture Boundary: Closed Core (DOS/DOS.AI) + Open Ecosystem (DOS/Luat)",
      archLead:
        "DOS/Luat (Apache-2.0) is strictly the thin public Open Ecosystem layer for developers and AI agents; all Gold legal corpora, graph engines, and gateways stay private in DOS/DOS.AI.",
      archTableCaption: "Responsibility boundary between public Open Ecosystem and private Closed Core",
      colLayer: "Layer",
      colRepo: "Repository / Runtime",
      colLicense: "License & Access",
      rowSdkTitle: "TypeScript (@dos/law-sdk), Python (dos-law-sdk) SDKs & dos-law-check CLI",
      rowSdkLicense: "Apache-2.0 · Public on GitHub",
      rowMcpTitle: "11-Tool MCP Manifest, 8 CLI/IDE Configs & Custom GPT OpenAPI",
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
      onSelect(targetTab.dataset.tabKey);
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

  // --- Render 4-Language Snippet Switcher for Tools & Routes ---
  function renderSnippetSwitcher(prefix, id, snippets, tabStateMap, rerenderFn) {
    const tabsMeta = [
      { key: "curl", label: "curl" },
      { key: "typescript", label: "TypeScript" },
      { key: "python", label: "Python" },
      { key: "cli", label: "dos-law-check" },
    ];
    const activeTab = tabStateMap[id] || "curl";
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
          'curl -sS -X POST "https://law.dos.ai/v1/laws/search" \\',
          '  -H "Authorization: Bearer ${DOS_API_KEY}" \\',
          '  -H "Content-Type: application/json" \\',
          '  -d \'{"query":"hóa đơn điện tử khởi tạo từ máy tính tiền","as_of_date":"2026-01-01","limit":5}\'',
          "",
          "# 2. Streamable HTTP MCP (2025-03-26)",
          'curl -sS -X POST "https://law.dos.ai/mcp" \\',
          '  -H "Authorization: Bearer ${DOS_API_KEY}" \\',
          '  -H "Content-Type: application/json" \\',
          '  -H "Accept: application/json, text/event-stream" \\',
          '  -H "MCP-Protocol-Version: 2025-03-26" \\',
          '  -d \'{"jsonrpc":"2.0","id":1,"method":"tools/list"}\'',
        ].join("\n"),
      },
      {
        key: "ts",
        label: `TypeScript (${DATA.meta?.tsSdk?.name ?? "@dos/law-sdk"})`,
        code: [
          "npm install @dos/law-sdk",
          "",
          'import { DosLawClient, DosLawMcpClient } from "@dos/law-sdk";',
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
        label: `Python (${DATA.meta?.pySdk?.name ?? "dos-law-sdk"})`,
        code: [
          "pip install dos-law-sdk",
          "",
          "import os",
          "from dos_law_sdk import DosLawClient, DosLawMcpClient",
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
        key: "cli",
        label: "CLI (dos-law-check)",
        code: [
          "# Kiểm tra REST v1 & OpenAPI / Verify REST v1 & OpenAPI",
          'DOS_API_KEY="dos_sk_..." npx --package @dos/law-sdk dos-law-check rest-check',
          "",
          "# Kiểm tra bắt tay MCP 2025-03-26 & 11 công cụ / Verify MCP handshake",
          'DOS_API_KEY="dos_sk_..." npx --package @dos/law-sdk dos-law-check mcp-check',
          "",
          "# Sinh hoặc gộp cấu hình cục bộ / Init or merge local config",
          "npx --package @dos/law-sdk dos-law-check init cursor --write .cursor/mcp.json",
          "",
          "# Kiểm tra cú pháp Canonical URI / Validate Canonical URI",
          'npx --package @dos/law-sdk dos-law-check uri-check "vn/nd/2020/123-nd-cp/art-10/cl-2"',
        ].join("\n"),
      },
      {
        key: "webhook",
        label: "HMAC-SHA256 Webhooks",
        code: [
          'import { assertValidWebhookSignature } from "@dos/law-sdk";',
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
  setLanguage(state.lang, false);
})();
