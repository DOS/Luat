# Mẫu Tự động hóa Pháp lý & Không cần Code (`n8n`, `Make.com`, `Zapier`, `GitHub Actions`, `GitLab CI`, `Bitbucket Pipelines`, `Dify` & `Flowise`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Bộ mẫu quy trình **n8n** (JSON), kịch bản **Make.com** (`blueprint.json`), mẫu **Zapier** + Code by Zapier, workflow CI/CD tái sử dụng cho **GitHub Actions**, **GitLab CI** & **Bitbucket Pipelines**, trợ lý AI **Dify** (OpenAPI Custom Tool + Chatflow DSL) và **Flowise** (Agentflow V2 + Custom Tools) sẵn sàng import để kết nối trực tiếp tới nền tảng API pháp lý Việt Nam **[`https://api.dos.ai/v1/law`](https://luat.app/api-mcp)** và Streamable HTTP MCP (`https://api.dos.ai/mcp/law`) chỉ với 1 API key `dos_sk_...` lấy từ [`app.dos.ai`](https://app.dos.ai).

---

## Danh sách mẫu có sẵn

| Nền tảng | Tệp mẫu | Công dụng |
|---|---|---|
| **n8n** | [`n8n/law-search-and-verify.workflow.json`](./n8n/law-search-and-verify.workflow.json) | Nhận câu hỏi pháp lý (chạy tay hoặc qua Webhook), gọi `POST https://api.dos.ai/v1/law/search`, xác minh trích dẫn hàng đầu qua `POST https://api.dos.ai/v1/law/citations/verify`, và xuất bản tóm tắt có căn cứ kèm Canonical URI + link nguồn nhà nước. |
| **n8n** | [`n8n/legal-watch-webhook-alert.workflow.json`](./n8n/legal-watch-webhook-alert.workflow.json) | Nhận thông báo đẩy Legal Watch (`rawBody: true`), xác thực `X-DOS-Legal-Timestamp` (cửa sổ ±300 giây), `X-DOS-Legal-Delivery-Id` (UUID + chống trùng lặp) và chữ ký `X-DOS-Legal-Signature` (`HMAC-SHA256` so sánh constant-time), sau đó định dạng cảnh báo tiếng Việt gửi Telegram, Slack hoặc Email. |
| **n8n** | [`n8n/regulatory-impact-and-precedents-watch.workflow.json`](./n8n/regulatory-impact-and-precedents-watch.workflow.json) | Xác thực webhook Legal Watch HMAC-SHA256, bổ sung đánh giá tác động qua `POST /v1/law/compliance/impact` (tách riêng VBHN khỏi văn bản sửa đổi trực tiếp + cảnh báo fail-closed `unmapped_text_change`) và tra cứu Án lệ TANDTC qua `GET /v1/law/case-law` (lọc nguồn chính thức `https://anle.toaan.gov.vn/`), gửi cảnh báo Slack/Telegram/Zalo OA/Email ([Hướng dẫn](./n8n/README.vi.md)). |
| **n8n** | [`n8n/invoice-vendor-risk-webhook.workflow.json`](./n8n/invoice-vendor-risk-webhook.workflow.json) | Cổng webhook kiểm soát thanh toán ERP/hóa đơn điện tử: kiểm tra cú pháp MST/CCCD, định tuyến `POST /v1/law/risk/invoice-check` hoặc `POST /v1/law/risk/lookup`, và dừng thanh toán an toàn (`HOLD`, `block_payment: true`) khi MST sai, rủi ro HIGH/CRITICAL hoặc lỗi upstream ([Hướng dẫn](./n8n/README.vi.md)). |
| **n8n (22 Công cụ MCP)** | [`n8n/mcp-22tools/`](./n8n/mcp-22tools/) (`dos-law-mcp-22tools-connector.json` + 4 workflow: `hs-fta-customs-co-comparison`, `tthc-dvcqg-drift-monitor`, `einvoice-mst-preposting-risk-gate`, `regulatory-impact-precedents-templates`) | Bộ mẫu đồng bộ đủ 22 công cụ `MCP 2025-03-26` + REST v1 cho so sánh thuế hải quan HS/FTA & C/O, giám sát độ trễ TTHC DVCQG & `#545`, cổng tiền ghi sổ Hóa đơn điện tử/MST (Luật `48/2024/QH15` `5.000.000 VND`) và Đánh giá tác động/Án lệ/Biểu mẫu kèm hướng dẫn Header Auth n8n 2.x ([Hướng dẫn](./n8n/README.vi.md)). |
| **Make.com** | [`make/law-search-and-verify.blueprint.json`](./make/law-search-and-verify.blueprint.json) | Blueprint Make.com gọi `POST /v1/law/search`, lọc `confidence != "insufficient_evidence"`, xác minh trích dẫn qua `POST /v1/law/citations/verify` (`supported` / `partially_supported`) và từ chối an toàn (fail-closed) khi thiếu truy vấn hoặc thiếu căn cứ. |
| **Make.com** | [`make/legal-watch-webhook-alert.blueprint.json`](./make/legal-watch-webhook-alert.blueprint.json) | Blueprint Make.com nhận webhook Legal Watch (`getHeaders` + `jsonPassThrough`), xác thực `X-DOS-Legal-Timestamp` (±300 giây) và chữ ký `X-DOS-Legal-Signature` HMAC-SHA256 trước khi gửi cảnh báo tiếng Việt tới Telegram, Slack hoặc Email ([Hướng dẫn](./make/README.vi.md)). |
| **Make.com** | [`make/regulatory-impact-and-precedents-watch.blueprint.json`](./make/regulatory-impact-and-precedents-watch.blueprint.json) | Blueprint Make.com xác thực HMAC-SHA256 + cửa sổ replay, gọi `POST /v1/law/compliance/impact` và `GET /v1/law/case-law` (`handleErrors: false`), và định dạng cảnh báo tác động pháp lý + Án lệ TANDTC ([Hướng dẫn](./make/README.vi.md)). |
| **Make.com** | [`make/invoice-vendor-risk-check.blueprint.json`](./make/invoice-vendor-risk-check.blueprint.json) | Blueprint Make.com kiểm soát thanh toán hóa đơn ERP: kiểm tra MST + ngày hóa đơn, gọi `POST /v1/law/risk/invoice-check` (`handleErrors: false`), và phân luồng PASS hay HOLD fail-closed kèm cảnh báo kế toán ([Hướng dẫn](./make/README.vi.md)). |
| **Make.com (22 Công cụ MCP)** | [`make/dos-law-mcp-22tools-connector.blueprint.json`](./make/dos-law-mcp-22tools-connector.blueprint.json), [`make/legal-templates-and-version-compare.blueprint.json`](./make/legal-templates-and-version-compare.blueprint.json) | Bộ blueprint kết nối Streamable HTTP đủ 22 công cụ `MCP 2025-03-26` và quy trình biểu mẫu/án lệ/so sánh phiên bản kèm cổng fail-closed, tách VBHN và kiểm chứng nguồn `.gov.vn`/`anle.toaan.gov.vn` ([Hướng dẫn](./make/README.vi.md)). |
| **Zapier** | [`zapier/legal-watch-precedents-zap.json`](./zapier/legal-watch-precedents-zap.json) + [`code-steps/verify-webhook-and-enrich.js`](./zapier/code-steps/verify-webhook-and-enrich.js) | Mẫu Zapier Catch Raw Hook + Code by Zapier xác thực HMAC-SHA256 + replay ±300s, bổ sung `POST /v1/law/compliance/impact` (tách VBHN) & `GET /v1/law/case-law` (lọc `anle.toaan.gov.vn`), gửi cảnh báo Slack/Email ([Hướng dẫn](./zapier/README.vi.md)). |
| **Zapier** | [`zapier/invoice-vendor-risk-zap.json`](./zapier/invoice-vendor-risk-zap.json) + [`code-steps/check-invoice-vendor-risk.js`](./zapier/code-steps/check-invoice-vendor-risk.js) | Cổng kiểm tra rủi ro hóa đơn & MST trên Zapier (chỉ dùng POST JSON, xử lý `issued_before_notice`, fail-closed `HOLD` khi MST sai / rủi ro HIGH-CRITICAL / lỗi API) ([CLI Schema](./zapier/dos-law-zapier-cli-schema.json)). |
| **GitHub Actions** | [`github-actions/weekly-legal-watch-digest.yml`](./github-actions/weekly-legal-watch-digest.yml) | Workflow CI định kỳ hằng tuần dùng [`DOS/Luat/actions/legal-watch-digest@v0.50.0`](../actions/legal-watch-digest/README.vi.md) để theo dõi hiệu lực văn bản, tác động pháp lý và Án lệ TANDTC, tự động mở/cập nhật GitHub Issue khi có thay đổi ([Hướng dẫn](./github-actions/README.vi.md)). |
| **GitHub Actions** | [`github-actions/pr-vendor-risk-and-citation-gate.yml`](./github-actions/pr-vendor-risk-and-citation-gate.yml) | Cổng kiểm tra PR kết hợp [`DOS/Luat/actions/audit-citations@v0.50.0`](../actions/audit-citations/README.vi.md) và [`DOS/Luat/actions/vendor-risk-gate@v0.50.0`](../actions/vendor-risk-gate/README.vi.md) với quyền tối thiểu `contents: read` ([Hướng dẫn](./github-actions/README.vi.md)). |
| **GitLab CI** | [`gitlab-ci/legal-citation-audit.yml`](./gitlab-ci/legal-citation-audit.yml), [`vendor-risk-gate.yml`](./gitlab-ci/vendor-risk-gate.yml), [`legal-watch-digest.yml`](./gitlab-ci/legal-watch-digest.yml) | Bộ mẫu GitLab CI tái sử dụng + bộ chạy ESM Node.js 20+ không phụ thuộc ngoài (`node:22-alpine`, `@dos.ai/law@0.50.0`) cho kiểm toán trích dẫn/TTHC/HS, cổng rủi ro hóa đơn/MST fail-closed và tổng hợp Legal Watch định kỳ ([Hướng dẫn](./gitlab-ci/README.vi.md)). |
| **Bitbucket Pipelines** | [`bitbucket-pipelines/bitbucket-pipelines.yml`](./bitbucket-pipelines/bitbucket-pipelines.yml) | Cổng tuân thủ Bitbucket Pipelines + bộ chạy ESM Node.js 20+ không phụ thuộc ngoài (`node:22-alpine`, `@dos.ai/law@0.50.0`) xuất báo cáo **Bitbucket Code Insights** JSON (`report` + `annotations`) cho trích dẫn, TTHC/HS và rủi ro nhà cung cấp ([Hướng dẫn](./bitbucket-pipelines/README.vi.md)). |
| **Dify** | [`dify/dos-law-openapi-tool.yaml`](./dify/dos-law-openapi-tool.yaml) | Tệp đặc tả **OpenAPI 3.0.3** rút gọn (10 thao tác chỉ đọc cốt lõi) tương thích chuẩn khi import làm Custom Tool trên Dify. |
| **Dify** | [`dify/vn-legal-assistant.dsl.yml`](./dify/vn-legal-assistant.dsl.yml) | Mẫu Chatflow Dify (`advanced-chat`) cho Trợ lý Pháp lý Việt Nam chống bịa đặt trích dẫn, tự động từ chối an toàn khi thiếu căn cứ ([Hướng dẫn](./dify/README.md)). |
| **Dify (22 Công cụ MCP)** | [`dify/dos-law-openapi-22tools.yaml`](./dify/dos-law-openapi-22tools.yaml), [`dify/dos-law-mcp-22tools-connector.yaml`](./dify/dos-law-mcp-22tools-connector.yaml) + 4 DSL (`hs-fta-customs-co-workflow`, `tthc-dvcqg-drift-monitor`, `einvoice-mst-risk-gate`, `regulatory-impact-precedents-templates`) | Bộ kết nối OpenAPI/MCP đủ 22 công cụ `MCP 2025-03-26` + REST v1 & 4 mẫu DSL Dify cho Hải quan HS/FTA & C/O, giám sát độ trễ TTHC DVCQG & `#545`, cổng rủi ro Hóa đơn/MST và Đánh giá tác động/Án lệ/Biểu mẫu kèm hướng dẫn rebind `ApiToolProvider.id` ([Hướng dẫn](./dify/README.vi.md)). |
| **Flowise** | [`flowise/vn-legal-agentflow.json`](./flowise/vn-legal-agentflow.json) | Sơ đồ **Flowise Agentflow V2** (`Start` → precheck `/v1/law/search` → cổng `Condition` nhị phân → `Agent` kết nối Streamable HTTP MCP `https://api.dos.ai/mcp/law` hoặc `DirectReply` từ chối an toàn). |
| **Flowise** | [`flowise/dos-law-custom-tools.json`](./flowise/dos-law-custom-tools.json) | Bộ Custom Tools Flowise (`search_laws`, `verify_citation`, `check_effectiveness`, `get_law_as_of`) gọi `https://api.dos.ai/v1/law` bằng `DOS_API_KEY` ([Hướng dẫn](./flowise/README.vi.md)). |
| **Flowise (22 Công cụ MCP)** | [`flowise/dos-law-mcp-22tools-agentflow.json`](./flowise/dos-law-mcp-22tools-agentflow.json), [`flowise/dos-law-custom-tools-22tools.json`](./flowise/dos-law-custom-tools-22tools.json) | Sơ đồ Flowise Agentflow V2 đủ 22 công cụ `MCP 2025-03-26` + bộ 22 Custom Tools REST v1 phủ đủ HS/FTA, độ trễ TTHC DVCQG, rủi ro hóa đơn/MST, biểu mẫu, án lệ và đánh giá tác động kèm cổng từ chối fail-closed & kiểm chứng xuất xứ ([Hướng dẫn](./flowise/README.vi.md)). |

> **Dành cho Google Sheets & Microsoft Excel:** Xem công thức `=LUAT_TRA_CUU`, `=LUAT_HIEU_LUC`, `=LUAT_XAC_MINH` cho Google Sheets tại [`examples/google-sheets/README.vi.md`](../examples/google-sheets/README.vi.md) và mẫu Office Scripts (`.osts`) + Power Automate cho Excel tại [`examples/excel-office-scripts/README.vi.md`](../examples/excel-office-scripts/README.vi.md).

---

## Hướng dẫn nhanh cho n8n

### 1. Quy trình Tra cứu & Xác minh Trích dẫn (`law-search-and-verify.workflow.json`)
1. Trong n8n, chọn **Workflows → Add workflow → Import from File** và tải lên tệp [`n8n/law-search-and-verify.workflow.json`](./n8n/law-search-and-verify.workflow.json).
2. Tạo 1 Credential loại **Header Auth** trong n8n:
   - **Name:** `DOS Law API Key (Bearer)`
   - **Name (Header):** `Authorization`
   - **Value:** `Bearer dos_sk_<your_key>`
3. Gắn Credential này cho cả 2 node **DOS Law Search (`POST /search`)** và **Verify Top Citation (`POST /citations/verify`)**.
4. Nhấn **Test workflow** (chạy thử bằng tay) hoặc gửi `POST` JSON tới đường dẫn Webhook:
   ```json
   {
     "query": "hóa đơn điện tử khởi tạo từ máy tính tiền",
     "domains": ["tax", "einvoice"],
     "as_of_date": "2026-01-01",
     "limit": 5
   }
   ```

### 2. Quy trình Nhận Webhook Legal Watch (`legal-watch-webhook-alert.workflow.json`)
1. Import tệp [`n8n/legal-watch-webhook-alert.workflow.json`](./n8n/legal-watch-webhook-alert.workflow.json).
2. Cấu hình biến môi trường **`DOS_WEBHOOK_SECRET`** trên máy chủ n8n (chính là chuỗi `signing_secret_once` nhận được khi đăng ký `POST https://api.dos.ai/v1/law/watch/subscriptions`, tối thiểu 16 ký tự). Đảm bảo n8n cho phép module `crypto` và biến `$env` trong Code node (`NODE_FUNCTION_ALLOW_BUILTIN=crypto`).
3. Giữ tùy chọn **`Raw Body` (`rawBody: true`)** đang bật trên node **Legal Watch Webhook** để tính đúng chữ ký HMAC trên từng byte nguyên văn.
4. Bật (enable) và điền cấu hình cho kênh thông báo bạn cần (**Telegram**, **Slack**, hoặc **Email** — mặc định đang tắt để workflow chạy kiểm tra webhook ngay lập tức không bị lỗi thiếu cấu hình kênh).
5. Bật **Active** và đăng ký URL HTTPS Production của Webhook với `api.dos.ai` theo hướng dẫn tại [`docs/vi/authentication.md`](../docs/vi/authentication.md).

---

## Hướng dẫn nhanh cho Dify

Làm theo từng bước trong [`dify/README.md`](./dify/README.md) để import [`dify/dos-law-openapi-tool.yaml`](./dify/dos-law-openapi-tool.yaml) và [`dify/vn-legal-assistant.dsl.yml`](./dify/vn-legal-assistant.dsl.yml).

---

## Hướng dẫn nhanh cho Make.com

Xem [`make/README.vi.md`](./make/README.vi.md) ([English](./make/README.md)) để import bất kỳ mẫu nào trong 6 blueprint (`law-search-and-verify`, `legal-watch-webhook-alert`, `regulatory-impact-and-precedents-watch`, `invoice-vendor-risk-check`, `dos-law-mcp-22tools-connector`, hoặc `legal-templates-and-version-compare`) qua **Make.com → More (`...`) → Import Blueprint**, cấu hình header Bearer `dos_sk_...` / webhook secret và kiểm tra nhánh fail-closed.

---

## Hướng dẫn nhanh cho Zapier

Xem [`zapier/README.vi.md`](./zapier/README.vi.md) ([English](./zapier/README.md)) để thiết lập Catch Raw Hook + [`code-steps/verify-webhook-and-enrich.js`](./zapier/code-steps/verify-webhook-and-enrich.js) hoặc [`code-steps/check-invoice-vendor-risk.js`](./zapier/code-steps/check-invoice-vendor-risk.js), hoặc khởi tạo app Zapier CLI từ [`zapier/dos-law-zapier-cli-schema.json`](./zapier/dos-law-zapier-cli-schema.json).

---

## Hướng dẫn nhanh cho GitHub Actions

Xem [`github-actions/README.vi.md`](./github-actions/README.vi.md) ([English](./github-actions/README.md)) để sao chép [`weekly-legal-watch-digest.yml`](./github-actions/weekly-legal-watch-digest.yml) hoặc [`pr-vendor-risk-and-citation-gate.yml`](./github-actions/pr-vendor-risk-and-citation-gate.yml) vào `.github/workflows/` và cấu hình `secrets.DOS_API_KEY`.

---

## Hướng dẫn nhanh cho GitLab CI & Bitbucket Pipelines

- **GitLab CI:** Xem [`gitlab-ci/README.vi.md`](./gitlab-ci/README.vi.md) ([English](./gitlab-ci/README.md)) để nhúng `legal-citation-audit.yml`, `vendor-risk-gate.yml` hoặc `legal-watch-digest.yml` qua [`.gitlab-ci.example.yml`](./gitlab-ci/.gitlab-ci.example.yml) cùng biến CI/CD `DOS_API_KEY` đã bật ẩn (masked).
- **Bitbucket Pipelines:** Xem [`bitbucket-pipelines/README.vi.md`](./bitbucket-pipelines/README.vi.md) ([English](./bitbucket-pipelines/README.md)) để dùng [`bitbucket-pipelines.yml`](./bitbucket-pipelines/bitbucket-pipelines.yml) cùng biến bí mật `DOS_API_KEY` và báo cáo JSON Bitbucket Code Insights.

---

## Hướng dẫn nhanh cho Flowise

Xem [`flowise/README.vi.md`](./flowise/README.vi.md) ([English](./flowise/README.md)) để cấu hình `DOS_API_KEY` (và `$vars.DOS_API_KEY`) rồi import [`flowise/dos-law-custom-tools-22tools.json`](./flowise/dos-law-custom-tools-22tools.json) / [`flowise/dos-law-mcp-22tools-agentflow.json`](./flowise/dos-law-mcp-22tools-agentflow.json) (hoặc bộ khởi đầu [`flowise/dos-law-custom-tools.json`](./flowise/dos-law-custom-tools.json) và [`flowise/vn-legal-agentflow.json`](./flowise/vn-legal-agentflow.json)).

---

## Quy tắc Bảo mật & Chống Bịa đặt

- **Không bao giờ lưu khóa thật trong file workflow:** Luôn lưu `dos_sk_...` trong mục Credentials của n8n, biến Make, Flowise `$vars.DOS_API_KEY` / biến môi trường hoặc cấu hình Auth của Dify Tool và lưu `DOS_WEBHOOK_SECRET` trong biến bảo mật runtime.
- **Cô lập tổ chức phía máy chủ:** `tenant_org_id` luôn được xác định phía server trên `api.dos.ai`, không bao giờ truyền trong nội dung JSON.
- **Chống bịa đặt trích dẫn:** Các mẫu n8n, Make.com, Flowise và Dify đều kiểm tra `EvidencePack`, giữ nguyên `node_uri` + `version_id` + `official_url` và dừng an toàn khi `confidence === "insufficient_evidence"`.
