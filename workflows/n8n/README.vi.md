# Mẫu Workflow n8n (`api.dos.ai/v1/law`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt · **Workflows:** [English](../README.md) | [Tiếng Việt](../README.vi.md)

Bộ mẫu workflow **n8n** sẵn sàng nhập (import) để kết nối trực tiếp tới **DOS Legal Core ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** bằng API key hợp nhất `dos_sk_<your_key>` từ [`app.dos.ai`](https://app.dos.ai), không cần cài thêm thư viện bên thứ ba.

---

## Danh sách 6 mẫu Workflow

| Tệp Workflow JSON | Điểm kích hoạt (Trigger) | Endpoint DOS Legal Core | Mục đích |
|---|---|---|---|
| [`law-search-and-verify.workflow.json`](./law-search-and-verify.workflow.json) | Manual / Webhook (`POST /dos-law-search`) | `POST /v1/law/search`, `POST /v1/law/citations/verify` | Tra cứu văn bản pháp luật Việt Nam theo mốc thời gian `as_of_date`, xác minh trích dẫn hàng đầu và tổng hợp kết quả tiếng Việt kèm `node_uri`, `version_id` và `official_url`. |
| [`legal-watch-webhook-alert.workflow.json`](./legal-watch-webhook-alert.workflow.json) | Webhook (`POST /dos-legal-watch`, `rawBody: true`) | Nhận webhook Legal Watch | Xác thực `X-DOS-Legal-Timestamp` (cửa sổ ±300 giây), UUID `X-DOS-Legal-Delivery-Id` (chống trùng lặp bằng workflow staticData) và chữ ký HMAC-SHA256 thời gian hằng `X-DOS-Legal-Signature`, sau đó gửi cảnh báo tiếng Việt tới Telegram, Slack và Email. |
| [`regulatory-impact-and-precedents-watch.workflow.json`](./regulatory-impact-and-precedents-watch.workflow.json) | Webhook (`POST /dos-regulatory-impact-watch`, `rawBody: true`) | `POST /v1/law/compliance/impact`, `GET /v1/law/case-law` | Xác thực webhook Legal Watch bằng HMAC-SHA256 (chặn cứng HTTP `401` khi thiếu, ngắn `< 16` ký tự hoặc dùng secret mẫu), đánh giá tác động pháp lý trước/sau có tách bạch nghiêm ngặt văn bản sửa đổi trực tiếp với Văn bản hợp nhất (`VBHN` / `consolidated_source_doc_*`), truy vấn Án lệ TANDTC liên quan theo `doc_uri` (kiểm tra URL chính thức `https://anle.toaan.gov.vn/` và `status`), và định tuyến cảnh báo tới các node Slack, Telegram, Zalo OA, Email (tắt mặc định). |
| [`invoice-vendor-risk-webhook.workflow.json`](./invoice-vendor-risk-webhook.workflow.json) | Manual / Webhook có xác thực (`POST /dos-invoice-vendor-risk`) | `POST /v1/law/risk/invoice-check`, `POST /v1/law/risk/lookup` | Nhận webhook từ ERP / hóa đơn điện tử / mua sắm được bảo vệ bằng Header Auth đầu vào, kiểm tra chặt Mã số thuế Việt Nam (`MST` 10 chữ số, chi nhánh 10-3 hoặc CCCD/HKD 12 chữ số `^(?:\d{10}(?:-\d{3})?|\d{12})$`, chặn cứng HTTP `400` nếu sai MST/ngày/invoice_type), tự động gọi `/risk/invoice-check` khi có thông tin hóa đơn hoặc `/risk/lookup` khi chỉ có MST, áp dụng cơ chế chặn cứng (`block_payment: true`, `decision: "HOLD"`) khi rủi ro `HIGH`/`CRITICAL` hoặc API lỗi non-2xx, và gửi cảnh báo tiếng Việt tới Slack, Telegram, Email Kế toán/Mua sắm (tắt mặc định). |
| [`hs-code-fta-tariff-lookup.workflow.json`](./hs-code-fta-tariff-lookup.workflow.json) | Manual / Webhook có xác thực (`POST /dos-hs-code-fta-lookup`) | `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}`, `POST /v1/law/hs-codes/calculate` | Kiểm tra trước khi gọi HTTP đối với mã HS 2/4/6/8 chữ số, 21 biểu thuế/FTA chuẩn, trị giá CIF dương (`<= 1e15`) và tỷ giá `exchange_rate_vnd` khi dùng `USD`, định tuyến 3 chế độ tìm kiếm / chi tiết / tính thuế (tắt redirect), ẩn bí mật và luôn đính kèm lưu ý miễn trừ trách nhiệm song ngữ EN/VI. |
| [`tthc-procedure-drift-alert.workflow.json`](./tthc-procedure-drift-alert.workflow.json) | Manual / Webhook có xác thực (`POST /dos-tthc-procedure-audit`) | `GET /v1/law/procedures`, `GET /v1/law/procedures/{codeOrSlug}` | Kiểm tra trước khi gọi HTTP mã TTHC/slug DVCQG (`^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$`), cấp thực hiện `level` (`ministry`/`province`/`ward`), `full_process` và ngày `as_of_date`, áp dụng allowlist URL chặt `https://dichvucong.gov.vn/`, kiểm toán cảnh báo biến động căn cứ pháp lý (`has_drift_alert`), gửi cảnh báo Slack (tắt mặc định) và đính kèm miễn trừ trách nhiệm song ngữ EN/VI (*Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn*). |

---

## Bộ mẫu Chuẩn 22 Công cụ MCP 2025-03-26 (`mcp-22tools/`)

Bộ mẫu tương đương đầy đủ **22 công cụ MCP (`MCP-Protocol-Version: 2025-03-26`, 17 Miễn phí + 5 Trả phí)** kết nối Streamable HTTP (`https://api.dos.ai/mcp/law`) và REST v1 (`https://api.dos.ai/v1/law`) với biến môi trường `Bearer {{$env.DOS_API_KEY}}`:

| Tệp mẫu | Công cụ MCP / Endpoint REST | Điểm nổi bật |
|---|---|---|
| [`mcp-22tools/dos-law-mcp-22tools-connector.json`](./mcp-22tools/dos-law-mcp-22tools-connector.json) | Đủ **22 công cụ MCP** (`17 Free` + `5 Paid`, `https://api.dos.ai/mcp/law`) | Cấu hình connector Streamable HTTP `MCP-Protocol-Version: 2025-03-26` dùng placeholder `{{$env.DOS_API_KEY}}`, bảng ánh xạ REST v1 chuẩn và cảnh báo nguồn gốc VBHN. |
| [`mcp-22tools/hs-fta-customs-co-comparison.workflow.json`](./mcp-22tools/hs-fta-customs-co-comparison.workflow.json) | `search_hs_codes`, `get_hs_tariff` · `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}` | So sánh thuế nhập khẩu **MFN với EVFTA / ATIGA / CPTPP / RCEP**, mẫu C/O (`EUR.1 / REX`, `Form D`, `CPTPP`, `Form RCEP`) và mức tiết kiệm thuế. |
| [`mcp-22tools/tthc-dvcqg-drift-monitor.workflow.json`](./mcp-22tools/tthc-dvcqg-drift-monitor.workflow.json) | `get_procedure`, `check_effectiveness` · `GET /v1/law/procedures/{codeOrSlug}`, `POST /v1/law/effectiveness` | Mã DVCQG chuẩn **`1.001193`**, **`1.004602`**, **`2.002043`** và quy tắc kiểm toán **`#545`** phát hiện Nghị định **`01/2021/NĐ-CP`** đã hết hiệu lực (`expired`), bị thay thế bởi Nghị định **`168/2025/NĐ-CP`** từ **`2025-07-01`**. |
| [`mcp-22tools/einvoice-mst-preposting-risk-gate.workflow.json`](./mcp-22tools/einvoice-mst-preposting-risk-gate.workflow.json) | `check_business_risk`, `check_invoice_vendor_risk` · `POST /v1/law/risk/invoice-check`, `POST /v1/law/risk/lookup` | Thực thi ngưỡng thanh toán không dùng tiền mặt **`5.000.000 VND`** theo **Luật `48/2024/QH15`** từ **`2025-07-01`** cùng định tuyến kiểm soát trước hạch toán **`HOLD` / `WARN` / `ALLOW`**. |
| [`mcp-22tools/regulatory-impact-precedents-templates.workflow.json`](./mcp-22tools/regulatory-impact-precedents-templates.workflow.json) | `assess_regulatory_impact`, `search_precedents`, `get_precedent`, `search_templates`, `get_template` (allowlist 5 công cụ; node MCP tắt mặc định) | Tách bạch Văn bản hợp nhất (`VBHN`) khỏi văn bản sửa đổi gốc, lọc nguồn Án lệ `https://anle.toaan.gov.vn/`, tra cứu biểu mẫu chuẩn `proc:`/`app:`/`curated:` và cô lập tenant hoàn toàn phía máy chủ. |

> **Miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý hoặc thuế. Văn bản hợp nhất (VBHN) chỉ mang tính tham khảo — luôn đối chiếu văn bản quy phạm pháp luật gốc trên cổng thông tin nhà nước chính thức (`https://vbpl.vn`, `https://dichvucong.gov.vn/`) và tham vấn luật sư hoặc chuyên gia thuế có chứng chỉ.
>
> **Disclaimer (EN):** Not legal or tax advice. VBHN (consolidated text) is reference-only — always verify primary operative Vietnamese Laws, Decrees, and Circulars on official portals (`https://vbpl.vn`, `https://dichvucong.gov.vn/`) and consult a licensed lawyer or certified tax adviser.

---

## Hướng dẫn cấu hình

### 1. Xác thực API Key (`DOS Law API Key (Bearer)` & `DOS_API_KEY`)

- **6 workflow gốc (`workflows/n8n/*.workflow.json`):** Các node HTTP Request gọi tới `https://api.dos.ai/v1/law/*` dùng **Header Auth** (`httpHeaderAuth`) có sẵn của n8n:
  1. Trong n8n, vào **Credentials → Add Credential → Header Auth**.
  2. Đặt tên là **`DOS Law API Key (Bearer)`**.
  3. Điền **Name:** `Authorization` và **Value:** `Bearer dos_sk_<your_key>`.
  4. Gán credential này cho các node HTTP Request trong workflow sau khi nhập.
- **Bộ mẫu 22 công cụ MCP (`workflows/n8n/mcp-22tools/*.workflow.json` & connector):** Các tệp mẫu đi kèm tham số header `Authorization: =Bearer {{$env.DOS_API_KEY}}` làm chuỗi giữ chỗ không chứa bí mật cho môi trường đơn người dùng (single-tenant) cô lập. **Khuyến nghị cho production & n8n 2.x** (giữ nguyên cơ chế bảo vệ mặc định `N8N_BLOCK_ENV_ACCESS_IN_NODE` — không tắt chặn `$env` trên n8n dùng chung nhiều người dùng để tránh lộ `$env.DOS_API_KEY` cho mọi người tạo workflow): trên **từng node HTTP Request gọi DOS Legal** sau khi import:
  1. Đặt **Authentication** thành **Generic Credential Type → Header Auth (`httpHeaderAuth`)** và chọn **`DOS Law API Key (Bearer)`**.
  2. **Xóa dòng `Authorization` (`=Bearer {{$env.DOS_API_KEY}}`) trong Header Parameters** — n8n vẫn đánh giá biểu thức trong Header Parameters ngay cả khi đã gán credential, nên nếu giữ lại `{{$env.DOS_API_KEY}}` sẽ bị báo lỗi khi `N8N_BLOCK_ENV_ACCESS_IN_NODE` đang bật.

### 2. Xác thực Webhook đầu vào từ ERP (`ERP Webhook Inbound Secret (Header Auth)`)

Với [`invoice-vendor-risk-webhook.workflow.json`](./invoice-vendor-risk-webhook.workflow.json) và cả 4 mẫu webhook trong `mcp-22tools/` ([`hs-fta-customs-co-comparison.workflow.json`](./mcp-22tools/hs-fta-customs-co-comparison.workflow.json), [`tthc-dvcqg-drift-monitor.workflow.json`](./mcp-22tools/tthc-dvcqg-drift-monitor.workflow.json), [`einvoice-mst-preposting-risk-gate.workflow.json`](./mcp-22tools/einvoice-mst-preposting-risk-gate.workflow.json), và [`regulatory-impact-precedents-templates.workflow.json`](./mcp-22tools/regulatory-impact-precedents-templates.workflow.json)), node Webhook đầu vào bật sẵn **Header Auth** (`authentication: "headerAuth"`, gắn ID giữ chỗ `ERP_WEBHOOK_HEADER_AUTH`) để ngăn truy cập trái phép làm tiêu hao hạn mức `/risk/*` trả phí hoặc dò MST:

1. Trong n8n, vào **Credentials → Add Credential → Header Auth**.
2. Đặt tên là **`ERP Webhook Inbound Secret (Header Auth)`**.
3. Cấu hình header bí mật (ví dụ **Name:** `X-ERP-Webhook-Secret`, **Value:** chuỗi ngẫu nhiên ≥ 32 ký tự), **chọn lại credential này trên node Webhook đầu vào sau khi import** (thay cho ID giữ chỗ `ERP_WEBHOOK_HEADER_AUTH`), và gửi kèm header tương ứng từ hệ thống ERP/hóa đơn điện tử.

### 3. Khóa ký Webhook (`DOS_WEBHOOK_SECRET`)

Dành cho [`legal-watch-webhook-alert.workflow.json`](./legal-watch-webhook-alert.workflow.json) và [`regulatory-impact-and-precedents-watch.workflow.json`](./regulatory-impact-and-precedents-watch.workflow.json):

- Cấu hình biến môi trường n8n `DOS_WEBHOOK_SECRET` (hoặc `DOS_LEGAL_WEBHOOK_SECRET`) bằng giá trị `signing_secret_once` nhận được khi đăng ký subscription qua `POST https://api.dos.ai/v1/law/watch/subscriptions` (hoặc MCP `subscribe_changes`).
- **Cơ chế chặn cứng secret lỗi:** Secret rỗng, ngắn hơn `16` ký tự, hoặc chứa chuỗi giữ chỗ (ví dụ `<DOS_WEBHOOK_SECRET>`, `changeme`, `replace_me`, `test_secret`) sẽ bị từ chối với HTTP `401` (`WEBHOOK_SIGNATURE_INVALID`).
- Giữ nguyên tùy chọn **Options → Raw Body (`rawBody: true`)** trên node Webhook để tính HMAC-SHA256 trên đúng byte thô (`<timestamp>.<raw_body>`).

### 4. Biến môi trường

| Biến môi trường | Workflow sử dụng | Mục đích |
|---|---|---|
| `DOS_API_KEY` | Bộ mẫu `mcp-22tools/` trên runtime single-tenant cô lập | Chuỗi giữ chỗ (`=Bearer {{$env.DOS_API_KEY}}`) cho môi trường single-tenant cô lập; trên **production / n8n 2.x dùng chung**, giữ bật `N8N_BLOCK_ENV_ACCESS_IN_NODE`, chuyển sang credential **`DOS Law API Key (Bearer)`** (`httpHeaderAuth`), và **xóa dòng `Authorization` khỏi Header Parameters**. |
| `DOS_ENTITY_PROFILE_ID` hoặc `DOS_PROJECT_ID` | `regulatory-impact-and-precedents-watch` | UUID hồ sơ doanh nghiệp hoặc dự án tuân thủ đã lưu; mặc định dùng `{ entity_type: DOS_ENTITY_TYPE || "sme" }`. |
| `SLACK_WEBHOOK_URL` | Các workflow cảnh báo | Incoming Webhook URL của Slack (bật node Slack khi sẵn sàng). |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Các workflow cảnh báo | Bot token và Chat ID của Telegram (bật node Telegram khi sẵn sàng). |
| `ZALO_OA_ACCESS_TOKEN`, `ZALO_OA_RECIPIENT_ID` | `regulatory-impact-and-precedents-watch` | Access token Zalo OA v3 và ID người nhận (bật node Zalo OA khi sẵn sàng). |

---

## Dữ liệu kiểm thử nhanh

### Cổng kiểm soát rủi ro Hóa đơn & Nhà cung cấp (`POST /webhook/dos-invoice-vendor-risk`)

**Chế độ kiểm tra hóa đơn** (gọi `POST https://api.dos.ai/v1/law/risk/invoice-check`):

```json
{
  "tax_code": "0101234567",
  "invoice_date": "2026-07-15",
  "invoice_amount_vnd": 12500000,
  "invoice_type": "vat_einvoice",
  "invoice_number": "00012345"
}
```

**Chế độ chỉ kiểm tra MST doanh nghiệp** (gọi `POST https://api.dos.ai/v1/law/risk/lookup`):

```json
{
  "tax_code": "0101234567-001",
  "include_industries": false
}
```

---

## Nguyên tắc bảo mật & an toàn tuân thủ

- **HMAC-SHA256 thời gian hằng & chống phát lại (Replay):** Receiver xác minh `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>` bằng `crypto.timingSafeEqual`, từ chối header trùng lặp, kiểm tra UUID `X-DOS-Legal-Delivery-Id` kèm chống trùng lặp qua `staticData` (bộ đệm 1.000 mã gần nhất) và từ chối timestamp ngoài cửa sổ **±300 giây** (`WEBHOOK_REPLAY_EXPIRED`). Lưu ý: `Respond 200 OK` phản hồi sớm để tránh timeout từ máy chủ gửi, do đó chống trùng lặp `staticData` hoạt động theo từng instance n8n; có thể gắn thêm error workflow nếu cần retry khi kênh đích gián đoạn.
- **Cơ chế chặn cứng (Fail-Closed):**
  - `invoice-vendor-risk-webhook` trả về HTTP `400` (`block_payment: true`, `decision: "HOLD"`) với MST sai định dạng, đồng thời ép `HOLD` khi gặp mức rủi ro `HIGH`/`CRITICAL`, trạng thái người bán chưa xác minh, quy tắc Gate 4 chưa phê duyệt, hoặc API phản hồi non-2xx.
  - `regulatory-impact-and-precedents-watch` luôn gắn `human_review_required: true`, phát cảnh báo bắt buộc rà soát thủ công khi gặp `unmapped_text_change` hoặc thiếu `impact_basis`, tách biệt tuyệt đối Văn bản hợp nhất (`VBHN` / `consolidated_source_doc_*`) khỏi văn bản sửa đổi có hiệu lực, và chỉ giữ lại Án lệ có `source_url` bắt đầu bằng `https://anle.toaan.gov.vn/`.
- **Node thông báo tắt mặc định (`disabled: true`):** Tất cả node Slack, Telegram, Zalo OA và Email đều tắt mặc định để tránh lỗi thiếu cấu hình ngay khi kích hoạt workflow.
- **Cô lập tenant phía máy chủ & vệ sinh bí mật:** Định danh tenant được giải quyết phía máy chủ trên `api.dos.ai` từ API key đã xác thực — không thêm mã định danh tenant vào payload và không bao giờ commit API key `dos_sk_...` thật hoặc webhook secret vào mã nguồn.
