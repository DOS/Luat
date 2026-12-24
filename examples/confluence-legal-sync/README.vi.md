# Đồng bộ Kho tri thức Pháp luật vào Confluence (`examples/confluence-legal-sync/`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Mẫu tích hợp **Node.js ESM không phụ thuộc thư viện bên thứ ba** (`Node.js >= 20`) giúp đồng bộ **văn bản pháp luật Việt Nam (`vn/...`)**, **Thủ tục hành chính DVCQG / TTHC (`1.001193`, `1.004602`, `2.002043`)** và **mã HS / biểu thuế FTA** từ **DOS Legal Core (`https://api.dos.ai/v1/law`)** vào trang wiki tuân thủ **Atlassian Confluence Cloud** (`https://<site>.atlassian.net/wiki/api/v2/pages`), sử dụng Confluence Storage Format XHTML đã escape XML chống XSS, kiểm tra bất biến nhiều ngày liên tiếp bằng `Sync Hash`, cảnh báo lệch căn cứ pháp lý, tách bạch VBHN và tuyên bố miễn trừ trách nhiệm song ngữ.

Xây dựng hoàn toàn bằng API có sẵn của Node.js (`fetch`, `node:crypto`, `node:fs`, `node:test`) — **0 dependency bên ngoài**.

---

## Tính năng & Endpoint chuẩn

| Nhóm theo dõi | Endpoint DOS Legal Core REST v1 | Dữ liệu hiển thị trên trang Confluence (Storage Format XHTML) |
| --- | --- | --- |
| Văn bản pháp luật (`vn/...`) | `POST /v1/law/effectiveness` | Nhãn trạng thái hiệu lực (`Active`, `Amended`, `Expired`, `Not Yet Effective`), `valid_range`, quan hệ sửa đổi/thay thế (ví dụ Nghị định `01/2021/NĐ-CP` hết hiệu lực và được thay thế bởi Nghị định `168/2025/NĐ-CP` từ `2025-07-01`), nhãn tách bạch VBHN và liên kết allowlist tới `https://luat.app/`. |
| Thủ tục hành chính DVCQG (`1.001193`, `1.004602`, `2.002043`) | `GET /v1/law/procedures/{codeOrSlug}` | Tên TTHC, khung cảnh báo `<ac:structured-macro ac:name="warning">` khi lệch căn cứ pháp lý (`expired`, `partially_repealed`, `amended`, `not_yet_effective`, bao gồm Nghị định `01/2021/NĐ-CP` hết hiệu lực được thay thế bởi `168/2025/NĐ-CP`), cờ `Action Required` khi chưa xác minh đủ căn cứ, và liên kết gốc đã kiểm tra chặt thuộc `https://dichvucong.gov.vn/`. |
| Mã HS & Biểu thuế FTA | `GET /v1/law/hs-codes/{code}` | Mã HS chuẩn hóa 2/4/6/8 chữ số, thuế suất MFN, chế độ FTA yêu cầu / tốt nhất (21 chế độ chuẩn như `EVFTA`, `CPTPP`, `ATIGA`), mẫu C/O, căn cứ Nghị định theo từng chế độ và cảnh báo thiếu biểu thuế. |

---

## Confluence Storage Format XHTML & Upsert bất biến

Bộ kết xuất (`src/xhtml.mjs`) tạo Confluence Storage Format XHTML đã escape XML nghiêm ngặt:

- **Khung thông tin `<ac:structured-macro ac:name="info">`:** Tuyên bố miễn trừ trách nhiệm song ngữ EN/VI và phân tách rõ văn bản quy phạm pháp luật có hiệu lực thi hành (`vn/luat/...`, `vn/nd/...`, `vn/tt/...`) với **Văn bản hợp nhất (VBHN, `vn/vbhn/...`)** vốn chỉ mang tính tham khảo biên tập, không làm phát sinh hiệu lực pháp lý.
- **Khung cảnh báo `<ac:structured-macro ac:name="warning">`:** Tự động hiển thị ngay đầu trang khi có văn bản hết hiệu lực/sửa đổi, TTHC lệch căn cứ pháp lý hoặc thiếu biểu thuế FTA yêu cầu.
- **Nhãn trạng thái `<ac:structured-macro ac:name="status">`:** `Active` (Xanh lá), `Amended` / `Action Required` (Vàng), `Not Yet Effective` (Xanh dương), `Expired` / `Drift Alert` (Đỏ).
- **Confluence Cloud REST API v2 (`https://<site>.atlassian.net/wiki/api/v2/pages`):**
  - Tìm trang hiện có theo `CONFLUENCE_PAGE_ID` (`GET /pages/{id}?body-format=storage`) hoặc theo `CONFLUENCE_SPACE_ID` + `CONFLUENCE_PAGE_TITLE` (`GET /pages?space-id=...&title=...&body-format=storage`).
  - Nhúng dấu vân tay `dos-law-sync-hash:<sha256>` ở cuối trang. `Sync Hash` không tính `asOfDate` (mặc định là hôm nay theo múi giờ **`Asia/Ho_Chi_Minh`, UTC+7**), nên chạy nhiều ngày liên tiếp khi trạng thái pháp lý không đổi sẽ bỏ qua lệnh `PUT /pages/{id}` (`action: "unchanged"`).
  - Khi trạng thái pháp lý thay đổi, tự động tăng `version.number` (`current + 1`) qua `PUT /pages/{id}`, hoặc tạo trang mới qua `POST /pages` nếu chưa tồn tại.
  - Cơ chế **fail-closed**: nếu có bất kỳ lỗi nào khi gọi DOS Legal Core trong chế độ ghi trực tiếp, tiến trình không ghi đè trang Confluence hiện có để tránh làm mất dữ liệu hoặc ẩn cảnh báo lệch căn cứ.

---

## Hướng dẫn chạy nhanh

### 1. Chạy thử Offline Dry-Run (Không cần API key hay Internet)

```bash
cd examples/confluence-legal-sync
node src/cli.mjs --offline --watchlist watchlist.example.json
# Hoặc xem toàn bộ báo cáo JSON kèm mã XHTML Storage Format:
node src/cli.mjs --offline --watchlist watchlist.example.json --json
```

### 2. Chạy thử Live Dry-Run (Lấy dữ liệu thật từ DOS Legal Core, chưa ghi lên Confluence)

```bash
export DOS_API_KEY="dos_sk_..."
node src/cli.mjs --dry-run --watchlist watchlist.example.json --as-of 2026-07-01
```

### 3. Đồng bộ trực tiếp lên Confluence Cloud

```bash
export DOS_API_KEY="dos_sk_..."
export CONFLUENCE_BASE_URL="https://your-site.atlassian.net/wiki/api/v2"
export CONFLUENCE_EMAIL="compliance-bot@example.com"
export CONFLUENCE_API_TOKEN="your-atlassian-api-token"
export CONFLUENCE_SPACE_ID="123456"
export CONFLUENCE_PAGE_TITLE="Vietnam Legal Knowledge Base — Compliance Watchlist"
node src/cli.mjs --watchlist watchlist.example.json
```

Hoặc cập nhật trực tiếp một trang đã có bằng `--page-id <id-số>` (hoặc biến môi trường `CONFLUENCE_PAGE_ID`).

---

## Kiểm soát bảo mật

- **Allowlist HTTPS nghiêm ngặt:** Chỉ cho phép `https://api.dos.ai/v1/law` (tùy chọn `beta-api.dos.ai`), `https://<site>.atlassian.net/wiki/api/v2`, liên kết tham khảo `https://luat.app/` và liên kết cổng TTHC bắt buộc thuộc `https://dichvucong.gov.vn/`.
- **Chống SSRF & Chặn Redirect:** Từ chối thông tin đăng nhập nhúng trong URL, chặn cổng tùy chỉnh, chặn path traversal (`..`), chặn tên miền không thuộc `<site>.atlassian.net`, chặn mọi phản hồi chuyển hướng `3xx` (`redirect: "manual"`), giới hạn timeout (`15s`) và dung lượng phản hồi tối đa (`2 MiB`).
- **Chống XSS & Chèn Macro giả:** Mọi trường động (tiêu đề, Canonical URI, người phụ trách, nội dung cảnh báo lệch căn cứ, ghi chú biểu thuế và thuộc tính `href`) đều được escape XML nghiêm ngặt (`&`, `<`, `>`, `"`, `'`) và loại bỏ ký tự điều khiển XML 1.0 không hợp lệ; các liên kết `javascript:`, `data:` hoặc ngoài allowlist bị loại bỏ trước khi kết xuất.
- **Ẩn bí mật sâu (`redactSecrets`):** Tự động che `DOS_API_KEY`, `CONFLUENCE_API_TOKEN`, header `Basic ...`, `Bearer ...`, tiền tố token Atlassian (`ATATT3x...`) và các trường bí mật JSON trong toàn bộ log và thông báo lỗi.
- **Kiểm tra đầu vào trước khi gọi HTTP:** Xác thực Canonical URI, mã TTHC DVCQG, mã HS 2/4/6/8 chữ số, 21 chế độ thuế FTA chuẩn, ngày lịch ISO hợp lệ, email Atlassian và `pageId`/`spaceId` dạng số của Confluence v2.

---

## Kiểm thử Offline

```bash
node --test test/*.test.mjs
```

> **Miễn trừ trách nhiệm:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu hiệu lực văn bản, Thủ tục hành chính (TTHC) trực tiếp tại `https://dichvucong.gov.vn/` và biểu thuế HS/FTA với Cơ quan Hải quan Việt Nam hoặc chuyên gia có giấy phép trước khi áp dụng.
