# Starter Microsoft Power Automate Custom Connector & M365 Copilot Declarative Agent

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Starter không phụ thuộc thư viện ngoài gồm **Microsoft Power Automate Custom Connector** (OpenAPI 2.0) và **Microsoft 365 Copilot Declarative Agent** (Declarative Agent `v1.2` + API Plugin `v2.2` + OpenAPI `3.0.3`), kết nối trực tiếp tới DOS Legal Public API v1 chuẩn tại **`https://api.dos.ai/v1/law`**.

Thiết kế dành riêng cho bộ phận **Pháp chế, Nhân sự (HR), Tài chính – Kế toán và Xuất nhập khẩu** của doanh nghiệp Việt Nam đang vận hành trên Microsoft 365 (SharePoint, Microsoft Teams, Power Automate và M365 Copilot).

> **Tuyên bố miễn trừ trách nhiệm:** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

---

## Danh sách tệp trong starter

| Tệp | Mục đích |
|---|---|
| [`apiDefinition.swagger.json`](./apiDefinition.swagger.json) | Đặc tả **OpenAPI 2.0 (Swagger 2.0)** cho Power Automate Custom Connector, ghim cứng host `https://api.dos.ai/v1/law` (10 thao tác chỉ đọc) |
| [`apiProperties.json`](./apiProperties.json) | Cấu hình kết nối Power Automate (`securestring`, ẩn ký tự `clearText: false` cho header `Authorization: Bearer dos_sk_...`) |
| [`declarativeAgent.json`](./declarativeAgent.json) | Manifest **Microsoft 365 Copilot Declarative Agent `v1.2`** tích hợp chỉ dẫn chống bịa trích dẫn, kiểm tra văn bản gốc của VBHN, nguồn DVCQG và khóa fail-closed khi lệch căn cứ pháp lý |
| [`ai-plugin.json`](./ai-plugin.json) | Manifest **Microsoft 365 Copilot API Plugin `v2.2`** dùng `ApiKeyPluginVault` (`${{DOS_LAW_API_KEY_REGISTRATION_ID}}`) |
| [`openapi-copilot.json`](./openapi-copilot.json) | Đặc tả **OpenAPI 3.0.3** cho M365 Copilot khớp 100% 10 thao tác chỉ đọc với `apiDefinition.swagger.json` và `docs/openapi-v1.yaml` |
| [`flows/sharepoint-contract-approval.flow.example.json`](./flows/sharepoint-contract-approval.flow.example.json) | Mẫu Power Automate approval flow kết hợp SharePoint & Microsoft Teams theo cơ chế fail-closed |
| [`src/validator.mjs`](./src/validator.mjs) | Bộ kiểm tra manifest & các hàm guardrail fail-closed thuần Node.js ESM (0 dependency) |
| [`test/`](./test/) | Bộ unit test chạy offline hoàn toàn bằng `node --test` |

---

## 10 thao tác chỉ đọc (`https://api.dos.ai/v1/law`)

Toàn bộ connector và plugin đều **chỉ đọc (read-only)**, không chứa endpoint ghi/xóa và giữ cách ly tenant hoàn toàn phía máy chủ, khớp chặt chẽ với `docs/openapi-v1.yaml`:

| Nhóm nghiệp vụ | `operationId` | Đường dẫn HTTP | Chức năng |
|---|---|---|---|
| **Xác minh trích dẫn** | `verifyCitation` | `POST /citations/verify` | Kiểm tra văn bản/điều khoản được viện dẫn có tồn tại, còn hiệu lực tại `as_of_date` và có hỗ trợ phát biểu hay không |
| **Kiểm tra hiệu lực theo ngày** | `checkEffectiveness` | `POST /effectiveness` | Trả về trạng thái hiệu lực tất định (`effective`, `amended`, `expired`, `not_yet_effective`) cho Canonical URI |
| **Tra cứu pháp luật & VBHN** | `searchLaws` | `POST /search` | Tìm kiếm bitemporal hỗ trợ `doc_type` (28 mã/bí danh gồm `vbhn`), `scope`, `province`, `status`, `as_of_date` |
| **Lấy điều khoản chính xác** | `getArticle` | `GET /article` | Lấy toàn văn điều/khoản theo `node_uri` chuẩn ELI/AKN kèm cây phân cấp và sửa đổi hiện hành |
| **Văn bản hợp nhất theo thời điểm** | `getLawAsOf` | `GET /as-of` | Tái dựng văn bản tại `as_of_date` kèm nhãn `consolidation_type` (`synthesized` / `official_consolidated`) và `official_source_disclaimer` |
| **Đồ thị văn bản liên quan** | `getRelatedLaws` | `POST /related` | Duyệt các văn bản sửa đổi, thay thế, bãi bỏ, hướng dẫn thi hành — bắt buộc dùng để truy ngược văn bản gốc của VBHN |
| **Tra cứu mã HS & FTA** | `searchHsCodes` | `GET /hs-codes` | Tìm mã HS 2/4/6/8 chữ số (Thông tư 31/2022/TT-BTC, Nghị định 26/2023/NĐ-CP) với 21 biểu thuế (`MFN`, `VAT`, `SCT`, `EVFTA`, `CPTPP`, `ATIGA`, `RCEP`...) |
| **Chi tiết biểu thuế HS** | `getHsCodeDetail` | `GET /hs-codes/{code}` | Lấy phân cấp HS, thuế suất MFN/FTA/VAT/TTĐB theo ngày `as_of`, mẫu C/O (`EUR.1`, `Form D`) và Nghị định nguồn |
| **Tra cứu TTHC DVCQG** | `searchProcedures` | `GET /procedures` | Tìm kiếm 7.145 Thủ tục hành chính chính thức từ `https://dichvucong.gov.vn/` kèm cờ cảnh báo lệch căn cứ |
| **Chi tiết TTHC & Drift Alert** | `getProcedure` | `GET /procedures/{codeOrSlug}` | Lấy thành phần hồ sơ, phí/lệ phí, liên kết `https://dichvucong.gov.vn/` và cảnh báo lệch căn cứ pháp lý (`has_drift_alert`) |

---

## Các nguyên tắc an toàn bắt buộc

1. **Ghim cứng host `https://api.dos.ai/v1/law`**: Cả `apiDefinition.swagger.json` (`host: "api.dos.ai"`, `basePath: "/v1/law"`, `schemes: ["https"]`) và `openapi-copilot.json` chỉ cho phép kết nối HTTPS tới gateway chính thức.
2. **Xác thực nguồn gốc DVCQG (`https://dichvucong.gov.vn/`)**: Chỉ chấp nhận `source_url` bắt đầu bằng `https://dichvucong.gov.vn/` là nguồn chính thức của Cổng Dịch vụ công Quốc gia.
3. **Cơ chế khóa an toàn Fail-Closed khi lệch căn cứ pháp lý**: Bất cứ khi nào `has_drift_alert = true` hoặc có bất kỳ mục `legal_bases` nào bị đánh dấu `drift_alert = true` / trạng thái `expired`, `partially_repealed`, `amended`, `not_yet_effective`, Power Automate flow và Copilot sẽ **khóa luồng duyệt (`HOLD_FOR_LEGAL_REVIEW`)** và chuyển sang kênh Teams Pháp chế rà soát.
   - Ví dụ chuẩn thực tế: Nghị định **`01/2021/NĐ-CP`** (Đăng ký doanh nghiệp) đã **`expired`** (hết hiệu lực) và được thay thế bởi Nghị định **`168/2025/NĐ-CP`** từ ngày **`2025-07-01`**.
   - Các mã TTHC DVCQG chính thức dùng trong mẫu: **`1.001193`** (*Đăng ký khai sinh*) và **`1.004602`** (*Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế*).
4. **Kiểm tra văn bản gốc đối với VBHN (Văn bản hợp nhất)**: VBHN (`doc_type: "vbhn"` / `van_ban_hop_nhat`, URI chứa `/vbhn/`, hoặc `consolidation_type: "synthesized" | "official_consolidated"`) chỉ mang tính tham khảo hợp nhất, không thay thế văn bản quy phạm pháp luật gốc. Flow và Copilot tự động cảnh báo và yêu cầu đối chiếu văn bản gốc + văn bản sửa đổi qua `getRelatedLaws` và `checkEffectiveness`.
5. **Không nhúng cứng khóa bí mật**: Power Automate lưu khóa dạng `securestring` ẩn ký tự; M365 Copilot sử dụng `ApiKeyPluginVault` qua biến `${{DOS_LAW_API_KEY_REGISTRATION_ID}}`.

---

## Hướng dẫn triển khai

### 1. Cài đặt Power Automate Custom Connector

#### Cách A — Dùng Power Platform CLI (`paconn`)

```bash
cd examples/power-automate-copilot
paconn login
paconn create --api-prop apiProperties.json --api-def apiDefinition.swagger.json
```

#### Cách B — Import trực tiếp trên Power Automate Maker Portal

1. Truy cập [https://make.powerautomate.com](https://make.powerautomate.com) → **Custom connectors** → **+ New custom connector** → **Import an OpenAPI file**.
2. Tải tệp [`apiDefinition.swagger.json`](./apiDefinition.swagger.json).
3. Tại mục **Security**, xác nhận cấu hình **API Key** (`Header`, tên tham số `Authorization`).
4. Lưu connector, tạo Connection với khóa DOS.AI có tiền tố `Bearer dos_sk_...` (tạo tại [https://luat.app/api-mcp](https://luat.app/api-mcp)), sau đó gắn vào luồng duyệt SharePoint/Teams theo mẫu [`flows/sharepoint-contract-approval.flow.example.json`](./flows/sharepoint-contract-approval.flow.example.json).

### 2. Cài đặt Microsoft 365 Copilot Declarative Agent

1. Chép `declarativeAgent.json`, `ai-plugin.json` và `openapi-copilot.json` vào thư mục `appPackage/` trong dự án Microsoft 365 Agents Toolkit (Teams Toolkit) và khai báo `declarativeAgent.json` trong `manifest.json` (`copilotAgents.declarativeAgents`).
2. Đăng ký khóa API gốc `dos_sk_...` (KHÔNG thêm tiền tố `Bearer ` — vì `openapi-copilot.json` khai báo `type: http, scheme: bearer`, Microsoft 365 Copilot sẽ tự động gắn tiền tố `Bearer `; chỉ giữ tiền tố `Bearer ` cho Power Automate Custom Connector ở mục 1) trong **Microsoft 365 Developer Portal → Tools → API key registration** (Target URL: `https://api.dos.ai/v1/law`, Auth Type: `Bearer Token`).
3. Gán biến môi trường `DOS_LAW_API_KEY_REGISTRATION_ID` trong Teams Toolkit để thay thế `${{DOS_LAW_API_KEY_REGISTRATION_ID}}` khi đóng gói.
4. Sideload hoặc phát hành gói ứng dụng lên tenant Microsoft 365 và thử ngay các câu hỏi mẫu tích hợp sẵn trong M365 Copilot.

### 3. Kiểm tra và chạy test offline

```bash
cd examples/power-automate-copilot
npm run validate
npm test
```

---

## Giấy phép

Apache-2.0 — xem [`LICENSE`](../../LICENSE).
