# Đồng bộ Danh mục Pháp luật & Theo dõi Tuân thủ Notion (`examples/notion-legal-sync/`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Mẫu tích hợp Node.js ESM **không phụ thuộc thư viện bên thứ ba** (`Node.js >= 20`) giúp đồng bộ danh mục **văn bản pháp luật Việt Nam (`vn/...`)**, **Thủ tục hành chính DVCQG / TTHC (`1.00xxxx`)** và **mã HS / biểu thuế FTA** từ **DOS Legal Core (`https://api.dos.ai/v1/law`)** vào cơ sở dữ liệu **Notion Legal Register** (`https://api.notion.com/v1/`), kèm cảnh báo lệch căn cứ pháp lý tự động và tuyên bố miễn trừ trách nhiệm song ngữ.

Xây dựng hoàn toàn bằng API có sẵn của Node.js (`fetch`, `node:crypto`, `node:fs`, `node:test`) — **0 dependency bên ngoài**.

---

## Tính năng & Endpoint chuẩn

| Nhóm theo dõi | Endpoint DOS Legal Core REST v1 | Dữ liệu đồng bộ vào Notion |
| --- | --- | --- |
| Văn bản pháp luật (`vn/...`) | `POST /v1/law/effectiveness` | Trạng thái hiệu lực tại ngày tra cứu (`Còn hiệu lực`, `Sửa đổi một phần`, `Hết hiệu lực`, `Chưa có hiệu lực`), `valid_range`, các quan hệ sửa đổi/bãi bỏ và cờ cảnh báo lệch hiệu lực. |
| Thủ tục hành chính DVCQG (`1.00xxxx`) | `GET /v1/law/procedures/{codeOrSlug}` | Tên TTHC, cảnh báo lệch căn cứ pháp lý (`expired`, `partially_repealed`, `amended`, `not_yet_effective`), cờ `Action Required` khi chưa xác minh đủ căn cứ, và liên kết gốc đã kiểm tra chặt thuộc `https://dichvucong.gov.vn/`. |
| Mã HS & Biểu thuế FTA | `GET /v1/law/hs-codes/{code}` | Mã HS chuẩn hóa 2/4/6/8 chữ số, thuế suất MFN, chế độ FTA yêu cầu / tốt nhất (21 chế độ chuẩn như `EVFTA`, `CPTPP`, `ATIGA`), mẫu C/O, căn cứ Nghị định và cảnh báo thiếu biểu thuế. |

---

## Cấu trúc Database Notion Legal Register

Tạo một Database trên Notion với các cột sau và cấp quyền cho Notion Internal Integration của bạn:

| Tên cột (Property) | Kiểu Notion | Mục đích |
| --- | --- | --- |
| `Name` | Title | Tên hiển thị của văn bản, TTHC hoặc dòng thuế HS |
| `External Key` | Text (`rich_text`) | Khóa định danh chống trùng lặp (`law:<uri>`, `tthc:<code>`, `hs:<code>:<regime>`) |
| `Item Type` | Select | `Law`, `TTHC Procedure`, `HS / FTA Tariff` |
| `Reference` | Text (`rich_text`) | Canonical URI, mã TTHC DVCQG hoặc mã HS |
| `Owner` | Text (`rich_text`) | Bộ phận / người phụ trách tuân thủ |
| `Compliance Status` | Select | `Effective`, `Amended`, `Expired`, `Not Yet Effective`, `Drift Alert`, `Tariff Active`, `Action Required` |
| `Drift Alert` | Checkbox | Tự động đánh dấu khi văn bản bị sửa đổi/hết hiệu lực, TTHC lệch căn cứ pháp lý hoặc thiếu biểu thuế FTA |
| `Drift Summary` | Text (`rich_text`) | Tóm tắt chi tiết cảnh báo lệch căn cứ / quan hệ sửa đổi |
| `As Of Date` | Date | Mốc ngày đánh giá (`YYYY-MM-DD`) |
| `Valid Range` | Text (`rich_text`) | Khoảng thời gian hiệu lực (`start -> end`) |
| `Tariff Summary` | Text (`rich_text`) | Tóm tắt thuế suất MFN/FTA, mẫu C/O và văn bản căn cứ |
| `Source URL` | URL | Liên kết cổng chính thức thuộc allowlist (`https://dichvucong.gov.vn/`, `*.gov.vn`, `vbpl.vn`, `quochoi.vn` hoặc `https://api.dos.ai`) |
| `Sync Hash` | Text (`rich_text`) | Mã băm SHA-256 — tự động bỏ qua `PATCH` khi dữ liệu không thay đổi |
| `Disclaimer` | Text (`rich_text`) | Tuyên bố miễn trừ trách nhiệm song ngữ EN/VI |

---

## Hướng dẫn chạy nhanh

### 1. Chạy thử Offline Dry-Run (Không cần API key hay Internet)

```bash
cd examples/notion-legal-sync
node src/cli.mjs --offline --watchlist watchlist.example.json
# Hoặc xem toàn bộ payload JSON sẽ gửi tới Notion:
node src/cli.mjs --offline --watchlist watchlist.example.json --json
```

### 2. Chạy thử Live Dry-Run (Lấy dữ liệu thật từ DOS Legal Core, chưa ghi vào Notion)

```bash
export DOS_API_KEY="dos_sk_..."
node src/cli.mjs --dry-run --watchlist watchlist.example.json --as-of 2026-07-01
```

### 3. Đồng bộ trực tiếp vào Notion (Idempotent Upsert)

```bash
export DOS_API_KEY="dos_sk_..."
export NOTION_TOKEN="ntn_..."
export NOTION_DATABASE_ID="00000000-0000-0000-0000-000000000000"
node src/cli.mjs --watchlist watchlist.example.json --as-of 2026-07-01
```

---

## Kiểm soát bảo mật

- **Allowlist URL nghiêm ngặt:** Chỉ cho phép `https://api.dos.ai/v1/law` (tùy chọn `beta-api.dos.ai`), `https://api.notion.com/v1` và liên kết nguồn TTHC bắt buộc thuộc `https://dichvucong.gov.vn/`.
- **Chống SSRF & Chặn Redirect:** Từ chối thông tin đăng nhập nhúng trong URL, chặn path traversal (`..`), chặn mọi phản hồi chuyển hướng `3xx` (`redirect: "manual"`), giới hạn timeout và dung lượng phản hồi tối đa (`2 MiB`).
- **Ẩn bí mật (`redactSecrets`):** Tự động che `DOS_API_KEY`, `NOTION_TOKEN`, `Bearer ...`, `dos_sk_...`, `ntn_...`, `secret_...` trong toàn bộ log và thông báo lỗi.
- **Kiểm tra đầu vào trước khi gọi HTTP:** Xác thực Canonical URI, mã TTHC DVCQG, mã HS 2/4/6/8 chữ số, 21 chế độ thuế FTA chuẩn, ngày lịch ISO hợp lệ và UUID Database Notion.

---

## Kiểm thử Offline

```bash
node --test test/*.test.mjs
```

> **Miễn trừ trách nhiệm:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu hiệu lực văn bản, Thủ tục hành chính (TTHC) trực tiếp tại `https://dichvucong.gov.vn/` và biểu thuế HS/FTA với Cơ quan Hải quan Việt Nam hoặc chuyên gia có giấy phép trước khi áp dụng.
