# DOS Legal Open Ecosystem (`DOS/Luat`)

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)
[![MCP Protocol](https://img.shields.io/badge/MCP-2025--03--26-0a7ea4.svg)](./mcp/README.md)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · [Trung tâm tài liệu Tiếng Việt (`docs/vi/`)](./docs/vi/README.md)

**Hạ tầng Trí tuệ Pháp lý Việt Nam theo mô hình Lõi Đóng — Hệ sinh thái Mở (Closed Core, Open Ecosystem) cho Con người & AI Agents.**

- **Dành cho người dùng — [Luat.app](https://luat.app)** (*Powered by DOS*): Cổng tra cứu văn bản quy phạm pháp luật Việt Nam miễn phí với cấu trúc điều khoản rõ ràng, dòng thời gian sửa đổi/bãi bỏ, so sánh phiên bản, liên kết nguồn chính thức và phản hồi thực tiễn.
- **Dành cho lập trình viên & AI Agents — [api.dos.ai/v1/law](https://luat.app/api-mcp)** (*Gateway thống nhất của DOS*): REST API theo phiên bản (`https://api.dos.ai/v1/law`, OpenAPI v1), máy chủ Streamable HTTP MCP (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, 11 công cụ có cấu trúc) và webhook Legal Watch ký bằng `HMAC-SHA256` — **1 tên miền gốc thống nhất (`api.dos.ai`) + 1 API key `dos_sk_...` xuyên suốt toàn hệ sinh thái DOS** (thay thế tên miền cũ `law.dos.ai`).

> **Trạng thái đồng bộ đặc tả:** Các đặc tả công khai, tuyến REST OpenAPI v1, `inputSchema`/`outputSchema` + quy trình handshake của 11 công cụ `MCP 2025-03-26`, SDK TypeScript/Python gọn nhẹ và schema Báo cáo Benchmark công khai (`1.0.0`) được **đồng bộ 100%** với `packages/luat-contracts`, `packages/luat-eval` và `apps/luat-api`.

> **Gateway thống nhất & Người dùng ChatGPT / Claude trên web & di động:** Toàn bộ REST API (`https://api.dos.ai/v1/law`, Beta: `https://beta-api.dos.ai/v1/law`), Remote MCP (`https://api.dos.ai/mcp/law`, Beta: `https://beta-api.dos.ai/mcp/law`) và OpenAPI (`GET https://api.dos.ai/v1/law/openapi.json`) dùng chung **1 tên miền gốc `api.dos.ai` + 1 API key `dos_sk_...`** (xem **[luat.app/api-mcp](https://luat.app/api-mcp)** và [`app.dos.ai`](https://app.dos.ai)). Người dùng **Claude.ai Web/Mobile** và **ChatGPT Connector** kết nối trực tiếp tới `https://api.dos.ai/mcp/law` mà **không cần** clone GitHub hay chạy mã nguồn cục bộ; đăng nhập 1-click **DOS.Me OAuth** được vận hành phía server bởi `api.dos.ai`. Repository `DOS/Luat` này lưu trữ cấu hình CLI/IDE cục bộ, tệp OpenAPI cho Custom GPT Action và các SDK/tài liệu công khai.

---

## Ranh giới kiến trúc: Closed Core + Open Ecosystem

`DOS/Luat` (`Apache-2.0`) là **repository Open Ecosystem mỏng công khai**. Toàn bộ engine xử lý lõi độc quyền, quy trình dữ liệu Gold đã kiểm chứng, ứng dụng web `luat.app` và gateway thương mại `api.dos.ai` đều vận hành riêng tư trong `DOS/DOS.AI`.

| Thành phần | Vị trí | Giấy phép |
|---|---|---|
| SDK TypeScript (`@dos.ai/law`) & Python (`dos-law`) gọn nhẹ (REST, MCP, retries, AI tool adapters, CLI `dos-law-check`) | `DOS/Luat` (`sdks/`) | `Apache-2.0` |
| Cấu hình MCP cho CLI/IDE cục bộ (Claude, Gemini CLI, Codex, VS Code, Cursor, Antigravity, DOSClaw) & Custom GPT Action OpenAPI | `DOS/Luat` (`connectors/`, `mcp/`) | `Apache-2.0` |
| Tài liệu công khai OpenAPI v1 & 11 công cụ MCP | `DOS/Luat` (`docs/`) | `Apache-2.0` |
| Đặc tả Canonical ELI/AKN URI, `EvidencePack`, Legal Ontology, Webhook & Benchmark Report | `DOS/Luat` (`specs/`) | `Apache-2.0` |
| Phương pháp luận & Bảng xếp hạng Vietnamese Legal AI Benchmark công khai | `DOS/Luat` (`benchmarks/`) | `Apache-2.0` |
| Pipeline kho văn bản pháp luật, Bitemporal Graph, Hybrid GraphRAG, Legal Wiki, Compliance Rules, `luat.app`, Gateway `api.dos.ai` | `DOS/DOS.AI` (Private) | Độc quyền (Proprietary) |

---

## Cấu trúc thư mục

```text
.
├── collections/           # Bộ sưu tập API cho Postman, Insomnia & Bruno đồng bộ với OpenAPI v1
├── connectors/            # Hướng dẫn kết nối & Custom GPT Action OpenAPI rút gọn cho ChatGPT, Claude, Gemini, Codex, VS Code
├── docs/                  # Bắt đầu nhanh, xác thực & gói cước, 11 công cụ MCP, OpenAPI v1, tích hợp AI Agent, bộ tài liệu Tiếng Việt (docs/vi/)
├── examples/              # Ví dụ chạy được bằng TypeScript & Python cho REST, MCP và webhook receiver ký HMAC
├── specs/                 # Ngữ pháp Canonical URI, JSON Schema cho EvidencePack, Webhook & Benchmark, Legal Ontology
├── mcp/                   # Manifest 11 công cụ MCP 2025-03-26 + cấu hình cục bộ cho Claude, Gemini CLI, Codex, VS Code, Cursor, Antigravity, DOSClaw
├── sdks/
│   ├── typescript/        # @dos.ai/law (REST + MCP + kiểm tra webhook HMAC không phụ thuộc ngoài, Node 20+)
│   └── python/            # dos-law (REST + MCP + kiểm tra webhook HMAC không phụ thuộc ngoài, Python 3.11+)
├── tests/conformance/     # Bộ test chuẩn JSON Schema & vector HMAC UTF-8 tiếng Việt dùng chung giữa các SDK
├── benchmarks/            # Phương pháp luận & bảng điểm Vietnamese Legal AI Benchmark 8 trục
├── site/                  # Mã nguồn cổng tài liệu tương tác song ngữ (VI/EN) không phụ thuộc ngoài
└── scripts/               # Trình kiểm tra đặc tả, tương thích chéo SDK, tạo trang tài liệu và ranh giới repo
```

---

## Bắt đầu nhanh (Quickstart)

Xem toàn bộ mục lục tài liệu Tiếng Việt tại [`docs/vi/README.md`](./docs/vi/README.md) (gồm [`docs/vi/quickstart.md`](./docs/vi/quickstart.md), [`docs/vi/authentication.md`](./docs/vi/authentication.md), [`docs/vi/mcp-tools.md`](./docs/vi/mcp-tools.md), [`docs/vi/integrations.md`](./docs/vi/integrations.md), [`docs/vi/canonical-uri.md`](./docs/vi/canonical-uri.md), [`docs/vi/evidence-pack.md`](./docs/vi/evidence-pack.md)), bộ sưu tập API Postman/Insomnia/Bruno tại [`collections/README.vi.md`](./collections/README.vi.md), và các mẫu chạy offline (`--offline`) tại [`examples/README.md`](./examples/README.md).

### 1. Kết nối qua MCP (`MCP 2025-03-26`)

Trỏ bất kỳ client Streamable HTTP MCP nào tới `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`) cùng API key `dos_sk_...` thống nhất từ [`app.dos.ai`](https://app.dos.ai):

```json
{
  "mcpServers": {
    "dos-law": {
      "type": "http",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}"
      }
    }
  }
}
```

Các mẫu cấu hình sẵn cho Claude Desktop, Claude Code, Gemini CLI, OpenAI Codex CLI, VS Code, Cursor, Antigravity và OpenClaw/DOSClaw nằm trong [`mcp/configs/`](./mcp/configs/) và [`connectors/README.vi.md`](./connectors/README.vi.md) (bao gồm cả ChatGPT Custom GPT Actions). Xem chi tiết toàn bộ 11 công cụ tại [`docs/vi/mcp-tools.md`](./docs/vi/mcp-tools.md).

### 2. TypeScript SDK (`@dos.ai/law`)

```ts
import { DosLawClient } from "@dos.ai/law";

const client = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });

const pack = await client.searchLaws({
  query: "hóa đơn điện tử khởi tạo từ máy tính tiền",
  domains: ["tax", "e-invoices"],
  as_of_date: "2026-01-01",
  min_tier: "silver",
  limit: 5,
});

console.log(pack.confidence, pack.evidence[0]?.node_uri);
```

### 3. Python SDK (`dos-law`)

```python
import os
from dos_law import DosLawClient

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])

pack = client.search_laws(
    query="hóa đơn điện tử khởi tạo từ máy tính tiền",
    domains=["tax", "e-invoices"],
    as_of_date="2026-01-01",
    min_tier="silver",
    limit=5,
)
print(pack["confidence"], pack["evidence"][0]["node_uri"])
```

### 4. Xác minh Legal Watch Webhooks (`HMAC-SHA256`)

Mỗi lần gửi webhook đều kèm theo các header `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id` (UUID) và `X-DOS-Legal-Signature: v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>` với cửa sổ chống phát lại ±5 phút:

```ts
import { assertValidWebhookSignature } from "@dos.ai/law";

const verified = assertValidWebhookSignature({
  secret: process.env.DOS_LEGAL_WEBHOOK_SECRET!,
  rawBody, // chuỗi hoặc Buffer đúng nguyên văn body HTTP nhận được
  headers: req.headers,
});
```

Xem chi tiết đầy đủ về API key, gói thương mại, 13 mã lỗi chuẩn và xác minh HMAC-SHA256 tại [`docs/vi/authentication.md`](./docs/vi/authentication.md).

### 5. Cổng tài liệu tương tác song ngữ Việt–Anh (`site/`)

Tạo và xem trước cổng tài liệu tĩnh hoạt động cả khi ngoại tuyến (11 công cụ MCP, 19 thao tác REST v1, 8 cấu hình CLI/IDE cục bộ và Custom GPT OpenAPI) tại `site/dist/`:

```bash
node scripts/build-docs-site.mjs
# Mở trực tiếp site/dist/index.html hoặc phục vụ thư mục site/dist/
```

---

## Giấy phép & Ghi nhận dữ liệu mở

- **Phần mềm, SDK, Đặc tả & Tài liệu trong `DOS/Luat`:** Được cấp phép theo [Apache License, Version 2.0](./LICENSE).
- **Văn bản quy phạm pháp luật Việt Nam chính thức:** Theo Khoản 2 Điều 15 Luật Sở hữu trí tuệ Việt Nam, văn bản quy phạm pháp luật không thuộc đối tượng bảo hộ quyền tác giả.
- **Ghi nhận tập dữ liệu mở khởi tạo (tách biệt với giấy phép phần mềm):** Pipeline dữ liệu pháp lý nền có tích hợp metadata/kho dữ liệu khởi tạo theo giấy phép mở từ [`th1nhng0/vietnamese-legal-documents`](https://huggingface.co/datasets/th1nhng0/vietnamese-legal-documents) theo giấy phép **CC BY 4.0**. Giấy phép dữ liệu hoàn toàn tách biệt với giấy phép `Apache-2.0` của repository này; không có bản sao kho dữ liệu (corpus dump) nào được lưu trữ trong `DOS/Luat`.
