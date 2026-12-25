# Bộ kết nối AI Client (`api.dos.ai` · `/mcp/law` & `/v1/law`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Kết nối **[Luat.app API & MCP](https://luat.app/api-mcp)** qua gateway thống nhất **`api.dos.ai`** (hệ thống trí tuệ pháp lý Việt Nam theo thời điểm hiệu lực, `MCP 2025-03-26` tại `https://api.dos.ai/mcp/law` + OpenAPI v1 tại `https://api.dos.ai/v1/law`) với các ứng dụng chat AI phổ biến, CLI/IDE lập trình cục bộ, Custom GPT và các agent framework — **1 tên miền gốc thống nhất (`api.dos.ai`) + 1 API key `dos_sk_...` xuyên suốt toàn hệ sinh thái DOS**.

> **Người dùng web phổ thông (Claude.ai Web/Mobile & ChatGPT Connectors):** Bạn **không cần** clone GitHub hay cài đặt bất kỳ mã nguồn cục bộ nào. Chỉ cần kết nối trực tiếp tới URL Remote MCP được host sẵn là `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`) — hỗ trợ đầy đủ **20 công cụ MCP có cấu trúc** (**15 công cụ Free chỉ đọc + 5 công cụ Paid**: `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`) với API key Bearer `dos_sk_...` từ [`app.dos.ai`](https://app.dos.ai) hoặc đăng nhập **1-click `DOS.Me` OAuth 2.1**.
>
> Thư mục này (cùng `mcp/configs/` và `sdks/`) tập trung vào **cấu hình công cụ lập trình cục bộ (CLI & IDE)**, **ChatGPT Custom GPT Actions (OpenAPI)** và **SDK adapters** cho những môi trường cần tệp cấu hình khai báo hoặc schema OpenAPI rút gọn.

---

## Remote MCP OAuth 2.1 (Kết nối 1-click bằng `DOS.Me`)

`https://api.dos.ai/mcp/law` hỗ trợ xác thực song song — **API key `dos_sk_...`** (cho script, CI và agent chạy nền) và **OAuth 2.1 Authorization Code + PKCE S256** qua **DOS.Me SSO** (kích hoạt trên Gateway qua cờ `LAW_MCP_OAUTH_ENABLED`):

- **Chuẩn giao thức:** RFC 9728 Protected Resource Metadata (`GET /.well-known/oauth-protected-resource/mcp/law`), RFC 8414 Authorization Server Metadata, RFC 7591 Dynamic Client Registration (`POST /oauth/law/register`), RFC 8707 Resource Indicators, PKCE `S256` (`GET /oauth/law/authorize`, `POST /oauth/law/token`) và RFC 7009 Token Revocation (`POST /oauth/law/revoke`).
- **Quyền truy cập (Scopes):**
  - `law:read` — Tra cứu văn bản pháp luật, Án lệ TANDTC, Biểu mẫu pháp lý, hiệu lực theo ngày và kiểm chứng trích dẫn (15 công cụ đọc miễn phí).
  - `law:risk:read` — Kiểm tra tình trạng thuế doanh nghiệp (MST/HKD), danh sách rủi ro công khai và rủi ro hóa đơn đối tác (`check_business_risk`, `check_invoice_vendor_risk`).
  - `law:watch:write` — Đăng ký theo dõi thay đổi văn bản pháp luật, theo dõi MST và cấu hình webhook HTTPS (`subscribe_changes`).
- **Hướng dẫn kết nối 1-click:**
  - **Claude.ai (Web / Mobile):** Settings → Connectors → Add custom connector → dán `https://api.dos.ai/mcp/law` → đăng nhập `DOS.Me` và chấp thuận quyền.
  - **ChatGPT Connectors:** Settings → Connectors → Add MCP Server → dán `https://api.dos.ai/mcp/law` → hoàn tất cấp quyền OAuth 2.1 `DOS.Me`.
  - **Cursor / VS Code:** Khai báo `https://api.dos.ai/mcp/law` dạng remote Streamable HTTP không gắn sẵn header `Authorization` để kích hoạt đăng nhập OAuth 2.1 tương tác (hoặc tiếp tục dùng `Bearer ${env:DOS_API_KEY}` / `${input:dos_api_key}` cho luồng API key).

---

## Ma trận bộ kết nối

| Nền tảng / Công cụ | Phương thức tích hợp | Tệp / Hướng dẫn |
|---|---|---|
| **Claude.ai (Web / Mobile)** | Remote MCP trực tiếp (`https://api.dos.ai/mcp/law`) — không cần mã nguồn GitHub | [`claude/README.md`](./claude/README.md) |
| **Claude Desktop** | Cấu hình JSON MCP cục bộ | [`../mcp/configs/claude-desktop.json`](../mcp/configs/claude-desktop.json), [`claude/README.md`](./claude/README.md) |
| **Claude Code** | `.mcp.json` hoặc `claude mcp add --transport http` | [`../mcp/configs/claude-code.json`](../mcp/configs/claude-code.json), [`claude/README.md`](./claude/README.md) |
| **Plugin Claude Code (`dos-law`)** | Gói plugin sẵn dùng (`.mcp.json` + `/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`) | [`claude-code-plugin/README.vi.md`](./claude-code-plugin/README.vi.md), [`claude-code-plugin/.claude-plugin/plugin.json`](./claude-code-plugin/.claude-plugin/plugin.json) |
| **Bộ quy tắc AI (Cursor / Windsurf / Copilot / `CLAUDE.md`)** | Bộ quy tắc kiểm chứng trích dẫn & `as_of_date` dán trực tiếp vào repo | [`ai-rules/README.vi.md`](./ai-rules/README.vi.md) |
| **Thư mục MCP & AI (Glama, Smithery, PulseMCP, Awesome MCP)** | Manifest gốc tại repo + tài liệu nộp thư mục (`glama.json`, `smithery.yaml`, danh mục 16 công cụ) | [`../glama.json`](../glama.json), [`../smithery.yaml`](../smithery.yaml), [`directories/README.vi.md`](./directories/README.vi.md) |
| **OpenAI Apps SDK, Responses API & ChatGPT Remote MCP** | Mẫu cấu hình 16 công cụ cho Responses API MCP, ChatGPT Connector & Apps SDK | [`openai-apps/README.vi.md`](./openai-apps/README.vi.md), [`openai-apps/responses-mcp.json`](./openai-apps/responses-mcp.json), [`openai-apps/apps-sdk-manifest.json`](./openai-apps/apps-sdk-manifest.json) |
| **Gemini CLI Extension & Vertex AI Agent Builder** | Gói mở rộng Gemini CLI (`gemini-extension.json` + rào chắn `GEMINI.md`) & mẫu 16 công cụ Vertex AI | [`gemini-extensions/README.vi.md`](./gemini-extensions/README.vi.md), [`gemini-extensions/gemini-extension.json`](./gemini-extensions/gemini-extension.json), [`gemini-extensions/vertex-ai-tool.json`](./gemini-extensions/vertex-ai-tool.json) |
| **ChatGPT Connectors** | Remote MCP trực tiếp (`https://api.dos.ai/mcp/law`) — không cần mã nguồn GitHub | [`chatgpt/README.md`](./chatgpt/README.md) |
| **ChatGPT Custom GPT Actions** | OpenAPI 3.1.0 JSON rút gọn 10 thao tác chỉ đọc | [`chatgpt/openapi-custom-gpt.json`](./chatgpt/openapi-custom-gpt.json), [`chatgpt/README.md`](./chatgpt/README.md) |
| **OpenAI Codex CLI** | `~/.codex/config.toml` (`bearer_token_env_var`) | [`../mcp/configs/codex-cli.toml`](../mcp/configs/codex-cli.toml) |
| **Gemini CLI** | `~/.gemini/settings.json` (`httpUrl`) | [`../mcp/configs/gemini-cli.json`](../mcp/configs/gemini-cli.json), [`gemini/README.md`](./gemini/README.md) |
| **VS Code Copilot** | `.vscode/mcp.json` (`servers` + secret prompt input) | [`../mcp/configs/vscode.json`](../mcp/configs/vscode.json) |
| **Cursor** | `.cursor/mcp.json` (`streamable-http`) | [`../mcp/configs/cursor.json`](../mcp/configs/cursor.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Windsurf** | `~/.codeium/windsurf/mcp_config.json` (`serverUrl`) | [`../mcp/configs/windsurf.json`](../mcp/configs/windsurf.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Zed** | `~/.config/zed/settings.json` (`context_servers`) | [`../mcp/configs/zed.json`](../mcp/configs/zed.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Cline / Roo Code** | `cline_mcp_settings.json` / `.roo/mcp.json` (`streamableHttp`) | [`../mcp/configs/cline.json`](../mcp/configs/cline.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **JetBrains AI** | `~/.jetbrains/mcp/mcp.json` (`mcpServers` HTTP) | [`../mcp/configs/jetbrains.json`](../mcp/configs/jetbrains.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Cherry Studio** | Settings → MCP Servers → Import JSON (`streamableHttp`) | [`../mcp/configs/cherry-studio.json`](../mcp/configs/cherry-studio.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Antigravity / DOSClaw** | Cấu hình Streamable HTTP MCP cục bộ | [`../mcp/configs/antigravity.json`](../mcp/configs/antigravity.json), [`../mcp/configs/dosclaw.json`](../mcp/configs/dosclaw.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **OpenCode** | `opencode.json` (`type: "remote"` Streamable HTTP) | [`../mcp/configs/opencode.json`](../mcp/configs/opencode.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Goose** | `~/.config/goose/config.yaml` (`streamable_http`) | [`../mcp/configs/goose.yaml`](../mcp/configs/goose.yaml), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Continue.dev** | `.continue/mcpServers/dos-law.yaml` (`streamable-http`) | [`../mcp/configs/continue.yaml`](../mcp/configs/continue.yaml), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Amazon Q Developer** | `~/.aws/amazonq/mcp.json` (`type: "http"`) | [`../mcp/configs/amazon-q.json`](../mcp/configs/amazon-q.json), [`../docs/integrations/mcp-clients.md`](../docs/integrations/mcp-clients.md) |
| **Agent Frameworks MCP Configs (LangGraph, AutoGen v0.4+, Haystack 2.x, Vercel AI SDK v6+)** | 4 manifest 20 công cụ Streamable HTTP kèm chính sách phê duyệt `subscribe_changes` fail-closed | [`agent-frameworks/README.vi.md`](./agent-frameworks/README.vi.md), [`agent-frameworks/langgraph-mcp.json`](./agent-frameworks/langgraph-mcp.json), [`agent-frameworks/autogen-mcp-workbench.json`](./agent-frameworks/autogen-mcp-workbench.json), [`agent-frameworks/haystack-mcp-toolset.json`](./agent-frameworks/haystack-mcp-toolset.json), [`agent-frameworks/vercel-ai-sdk-mcp.json`](./agent-frameworks/vercel-ai-sdk-mcp.json) |
| **OpenAI, Claude, Gemini & Vercel AI SDKs** | Bộ chuyển đổi công cụ không phụ thuộc ngoài trong `@dos.ai/law` & `dos-law` | [`../docs/integrations/README.md`](../docs/integrations/README.md) |

Khởi tạo bất kỳ cấu hình nào trong **17 client cục bộ** (tự động gộp an toàn với tệp JSON; tệp TOML/YAML không tự gộp và cần dán thủ công hoặc truyền `--force` để ghi đè) bằng một lệnh `npx --package @dos.ai/law dos-law-check init <client> [--write <path>] [--force] [--format json|toml|yaml] [--dry-run]` (hoặc `dos-law-check init --list`), và kiểm thử đầu-cuối kết nối MCP (kể cả chế độ ngoại tuyến `--mock`) bằng `npx --package @dos.ai/law dos-law-check mcp-test --mock --all` (hoặc `dos-law-check mcp-test --mock --all` với Python `dos-law`).

## Quy tắc bảo mật

- Không bao giờ ghi cứng (hardcode) API key `dos_sk_...` thật trong các tệp đã commit — luôn tham chiếu qua biến môi trường (`DOS_API_KEY`) hoặc secret prompt.
- Mọi ngữ cảnh thuê bao được gắn chặt hoàn toàn ở phía server trên `api.dos.ai` từ thông tin xác thực và không bao giờ lộ ra dưới dạng tham số công cụ.
