# Hướng dẫn bắt đầu nhanh

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../quickstart.md)

## 1. Cổng tra cứu web miễn phí cho người dùng (`Luat.app`)

Truy cập **[https://luat.app](https://luat.app)** để tra cứu miễn phí văn bản quy phạm pháp luật Việt Nam, duyệt cấu trúc điều khoản, xem dòng thời gian sửa đổi/bãi bỏ, so sánh các phiên bản song song và gửi phản hồi thực tiễn.

Đăng nhập bằng **DOS.Me SSO** để mở khóa tính năng đánh dấu trang tách biệt theo tenant, ghi chú riêng cho từng điều khoản và cảnh báo theo dõi thay đổi pháp luật (Legal Watch).

---

## 2. Nền tảng Developer API & MCP thống nhất (`api.dos.ai`)

> **1 tên miền gốc thống nhất + Xác thực song song (`dos_sk_...` & `DOS.Me` OAuth 2.1):** Toàn bộ 32 thao tác REST v1 trên 32 đường dẫn (`https://api.dos.ai/v1/law`, Beta: `https://beta-api.dos.ai/v1/law`), máy chủ Remote MCP 20 công cụ (`https://api.dos.ai/mcp/law`, Beta: `https://beta-api.dos.ai/mcp/law`) và OpenAPI (`GET https://api.dos.ai/v1/law/openapi.json`) dùng chung gateway `api.dos.ai` với **1 API key `dos_sk_...`** hoặc **đăng nhập 1-click `DOS.Me` OAuth 2.1** (PKCE S256, scopes `law:read`, `law:risk:read`, `law:watch:write`, bật trên Gateway qua `LAW_MCP_OAUTH_ENABLED`). Xem thêm tại **[https://luat.app/api-mcp](https://luat.app/api-mcp)**.
>
> **Người dùng Claude.ai Web/Mobile & ChatGPT Connector:** Bạn có thể kết nối trực tiếp tới `https://api.dos.ai/mcp/law` mà **không cần** cài đặt mã nguồn từ GitHub; đăng nhập 1-click **DOS.Me OAuth** được vận hành phía server bởi `api.dos.ai`. Repository này chỉ lưu trữ cấu hình CLI/IDE cục bộ, tệp OpenAPI cho Custom GPT Action và các SDK (xem [`../../connectors/README.vi.md`](../../connectors/README.vi.md)).
>
> **Lưu ý khả dụng (Production & Beta):** Các endpoint Production `https://api.dos.ai/v1/law` (`200 OK` tại `/openapi.json`) và `https://api.dos.ai/mcp/law` (cổng xác thực `dos_sk_*` trực tiếp) đã **LIVE** song song với Beta (`https://beta-api.dos.ai/v1/law` và `https://beta-api.dos.ai/mcp/law`). Đăng nhập `DOS.Me` Remote MCP OAuth 2.1 được mở riêng qua biến Gateway `LAW_MCP_OAUTH_ENABLED`, và kiểm thử smoke hợp đồng trực tiếp theo lịch trong [`.github/workflows/contract-smoke.yml`](../../.github/workflows/contract-smoke.yml) sẽ kích hoạt qua `ENABLE_LIVE_CONTRACT_SMOKE=true` khi `/v1/law/openapi.json` trên Production xuất đủ cả 27 tuyến và `DOS_SMOKE_API_KEY` được cấu hình.

### Lấy API Key (`dos_sk_...`)

1. Đăng nhập vào **[https://app.dos.ai](https://app.dos.ai)** bằng tài khoản `DOS.Me`.
2. Mở **Developer Settings -> API Keys** và tạo một API key theo phạm vi sử dụng (`dos_sk_...`).
3. Xuất biến môi trường trong shell của bạn (không bao giờ commit khóa thật lên Git):

```bash
export DOS_API_KEY="dos_sk_..."
```

### Gọi REST API lần đầu (`curl`)

```bash
curl -sS -X POST "https://api.dos.ai/v1/law/search" \
  -H "Authorization: Bearer ${DOS_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "hóa đơn điện tử khởi tạo từ máy tính tiền",
    "domains": ["tax", "e-invoices"],
    "as_of_date": "2026-01-01",
    "min_tier": "silver",
    "limit": 5
  }'
```

### Kiểm tra hiệu lực tại một thời điểm (`POST /v1/law/effectiveness`)

```bash
curl -sS -X POST "https://api.dos.ai/v1/law/effectiveness" \
  -H "Authorization: Bearer ${DOS_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{
    "doc_uri_or_node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
    "as_of_date": "2025-12-31"
  }'
```

### TypeScript (`@dos.ai/law`)

```ts
import { DosLawClient, DosLawMcpClient } from "@dos.ai/law";

// REST v1
const rest = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const pack = await rest.searchLaws({
  query: "thời điểm lập hóa đơn điện tử",
  as_of_date: "2025-12-31",
});

// Streamable HTTP MCP (2025-03-26)
const mcp = new DosLawMcpClient({ apiKey: process.env.DOS_API_KEY! });
const tools = await mcp.listTools();
```

### Python (`dos-law`)

```python
import os
from dos_law import DosLawClient, DosLawMcpClient

# REST v1
rest = DosLawClient(api_key=os.environ["DOS_API_KEY"])
pack = rest.search_laws(
    query="thời điểm lập hóa đơn điện tử",
    as_of_date="2025-12-31",
)

# Streamable HTTP MCP (2025-03-26)
mcp = DosLawMcpClient(api_key=os.environ["DOS_API_KEY"])
tools = mcp.list_tools()
```

### Kiểm tra tổng hợp, REST, MCP & Webhook cục bộ bằng một lệnh (`dos-law-check`)

Công cụ dòng lệnh `dos-law-check` (thuộc `@dos.ai/law` và `dos-law` Python) hỗ trợ lệnh chẩn đoán tổng thể `doctor` (kiểm tra Node.js `>= 20`, định dạng `DOS_API_KEY` / độ dài `DOS_LEGAL_WEBHOOK_SECRET` mà không bao giờ in bí mật, `GET /v1/law/openapi.json`, `POST /v1/law/search`, bắt tay `MCP 2025-03-26`, và tùy chọn `--portal-url` / `--check-portal`), cùng `init`, `catalog`, `search`, `templates`, `precedents`, `rest-check`, `mcp-check`, `mcp-test`, `uri-check`, `webhook-sign`, `webhook-verify` và `webhook-send`:

```bash
# Chạy chẩn đoán tổng hợp (tự bỏ qua bước cần key nếu chưa đặt biến môi trường)
npx --package @dos.ai/law dos-law-check doctor
DOS_API_KEY="dos_sk_..." DOS_LEGAL_WEBHOOK_SECRET="whsec_..." npx --package @dos.ai/law dos-law-check doctor --portal-url https://beta.luat.app

# In bất kỳ cấu hình nào trong 17 client MCP cục bộ (gộp an toàn với tệp JSON; TOML/YAML chỉ ghi đè khi truyền --force): claude-desktop, claude-code, gemini-cli, codex-cli, vscode, cursor, antigravity, dosclaw, windsurf, zed, cline, jetbrains, cherry-studio, opencode, goose, continue, amazon-q
npx --package @dos.ai/law dos-law-check init cursor --write .cursor/mcp.json --force

DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check
DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-check
DOS_LEGAL_WEBHOOK_SECRET="whsec_..." npx --package @dos.ai/law dos-law-check webhook-send --url http://127.0.0.1:8787

# Duyệt danh mục văn bản kèm từ khóa tìm kiếm trong danh mục (`q`, 1..160 ký tự; phản hồi có thể kèm cờ `degraded: true` và `Cache-Control: no-store`)
DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check catalog --q "hóa đơn điện tử" --domain tax --limit 5

# Tra cứu & xem chi tiết Biểu mẫu pháp lý chính thức và Án lệ TANDTC (hỗ trợ song song trên CLI TypeScript & Python)
DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check templates "tờ khai thuế" --status valid --limit 5
DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check templates --id proc:1.004914:1 --as-of 2026-01-01 --json
DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check precedents "hợp đồng mua bán" --domain civil --status active --limit 5
DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check precedents --slug an-le-so-01-2016-al --json

# Bộ kiểm tra ngoại tuyến (0 gọi mạng, không cần API key — exit 0 hợp lệ / 1 không hợp lệ)
npx --package @dos.ai/law dos-law-check templates --validate-id proc:1.004914:1
npx --package @dos.ai/law dos-law-check templates --check-url https://dichvucong.gov.vn/files/mau-01.docx

# CLI `dos-law-check` không phụ thuộc ngoài nay đã có mặt trên cả 7/7 SDK chính thức (TS, Python, Go, Rust, .NET, PHP, Java/Kotlin)
(cd sdks/go && go run ./cmd/dos-law-check doctor --mock --json)
(cd sdks/rust && cargo run --bin dos-law-check -- mcp-test --mock --all --json)
(cd sdks/dotnet && dotnet run --project src/Dos.Law.Cli -- templates --validate-id curated:hop-dong-lao-dong)
php sdks/php/bin/dos-law-check doctor --mock --json
java -cp /path/to/dos-law.jar ai.dos.law.DosLawCheckCli mcp-test --mock --all --json
npx --package @dos.ai/law dos-law-check precedents --validate-slug an-le-so-01-2016-al
```

### Bước tiếp theo
- [5 Bộ khởi tạo Web Full-Stack (Next.js, Nuxt, SvelteKit, FastAPI, Django 5)](./ecosystem/web-starters.md)
- [4 Bộ khởi tạo Di động & Edge (React Native/Expo, Flutter/Dart 3, Cloudflare Workers, Deno Deploy)](./ecosystem/mobile-and-edge.md)
- [Hướng dẫn Tương tác, Cloud Sandbox & Kịch bản Demo Playwright](./ecosystem/interactive-walkthroughs.md)
- [Trung tâm Tài liệu Lập trình viên Tiếng Việt (`docs/vi/README.md`)](./README.md)
- [Bộ kết nối AI Client & cấu hình CLI/IDE (`connectors/README.vi.md`)](../../connectors/README.vi.md)
- [Bộ sưu tập Postman, Insomnia & Bruno (`collections/README.vi.md`)](../../collections/README.vi.md)
- [Hướng dẫn tích hợp AI Framework & Agent (Vercel AI SDK, OpenAI Agents, LangChain, MCP Clients)](./integrations.md)
- [Mẫu prompt chống bịa đặt trích dẫn (Anti-Hallucination Citation Prompt Patterns)](../integrations/citation-prompt-patterns.md)
- [Ví dụ TypeScript & Python chạy trực tiếp](../../examples/README.md)
- [Xác thực & Bảo mật Webhook](./authentication.md)
- [Tài liệu tham chiếu 20 công cụ MCP (`MCP 2025-03-26`)](./mcp-tools.md)
- [Đặc tả OpenAPI v1 (32 thao tác REST / 32 đường dẫn)](../openapi-v1.yaml)
- [Đặc tả Canonical URI](./canonical-uri.md)
- [Đặc tả EvidencePack, Lỗi chuẩn & Webhook](./evidence-pack.md)
