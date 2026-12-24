# Tự động hóa Danh mục Pháp luật & Tuân thủ trên Airtable (`examples/airtable-legal-register/`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Mẫu tích hợp **Node.js ESM không phụ thuộc thư viện bên thứ ba** (`Node.js >= 20`) và **Airtable Scripting Extension / Automation** giúp đồng bộ **văn bản pháp luật Việt Nam (`vn/...`)**, **Thủ tục hành chính DVCQG / TTHC (`1.001193`, `1.004602`, `2.002043`)** và **mã HS / biểu thuế FTA** từ **DOS Legal Core (`https://api.dos.ai/v1/law`)** vào cơ sở dữ liệu **Airtable Legal Register** (`https://api.airtable.com/v0/`), hỗ trợ ghi theo lô (batch upsert), cảnh báo lệch căn cứ pháp lý và tuyên bố miễn trừ trách nhiệm song ngữ.

Xây dựng hoàn toàn bằng API có sẵn của Node.js (`fetch`, `node:crypto`, `node:fs`, `node:test`) — **0 dependency bên ngoài**.

---

## Tính năng & Endpoint chuẩn

| Nhóm theo dõi | Endpoint DOS Legal Core REST v1 | Dữ liệu đồng bộ vào Airtable |
| --- | --- | --- |
| Văn bản pháp luật (`vn/...`) | `POST /v1/law/effectiveness` | Trạng thái hiệu lực tại ngày tra cứu (`Còn hiệu lực`, `Sửa đổi một phần`, `Hết hiệu lực`, `Chưa có hiệu lực`), `valid_range`, các quan hệ sửa đổi/bãi bỏ và cờ `Drift Alert`. |
| Thủ tục hành chính DVCQG (`1.001193`, `1.004602`, `2.002043`) | `GET /v1/law/procedures/{codeOrSlug}` | Tên TTHC, cảnh báo lệch căn cứ pháp lý (`expired`, `partially_repealed`, `amended`, `not_yet_effective`, bao gồm Nghị định `01/2021/NĐ-CP` hết hiệu lực được thay thế bởi `168/2025/NĐ-CP`), cờ `Action Required` khi chưa xác minh đủ căn cứ, và liên kết gốc đã kiểm tra chặt thuộc `https://dichvucong.gov.vn/`. |
| Mã HS & Biểu thuế FTA | `GET /v1/law/hs-codes/{code}` | Mã HS chuẩn hóa 2/4/6/8 chữ số, thuế suất MFN, chế độ FTA yêu cầu / tốt nhất (21 chế độ chuẩn như `EVFTA`, `CPTPP`, `ATIGA`), mẫu C/O, căn cứ Nghị định theo từng chế độ và cảnh báo thiếu biểu thuế. |

---

## Cấu trúc bảng Airtable Legal Register

Tạo một bảng có tên `Legal Register` (hoặc cấu hình qua `--table` / `AIRTABLE_TABLE_NAME`) gồm các cột sau:

| Tên cột (Field) | Kiểu dữ liệu Airtable | Mục đích |
| --- | --- | --- |
| `Name` | Single line text (Primary) | Tên hiển thị của văn bản, TTHC hoặc dòng thuế HS |
| `External Key` | Single line text | Khóa định danh chống trùng lặp (`law:<uri>`, `tthc:<code>`, `hs:<code>:<regime>`) |
| `Item Type` | Single select | `Law`, `TTHC Procedure`, `HS / FTA Tariff` |
| `Reference` | Single line text | Canonical URI, mã TTHC DVCQG hoặc mã HS |
| `Owner` | Single line text | Bộ phận / người phụ trách tuân thủ |
| `Compliance Status` | Single select | `Effective`, `Amended`, `Expired`, `Not Yet Effective`, `Drift Alert`, `Tariff Active`, `Action Required` |
| `Drift Alert` | Checkbox | Tự động đánh dấu khi văn bản bị sửa đổi/hết hiệu lực, TTHC lệch căn cứ pháp lý hoặc thiếu biểu thuế FTA |
| `Drift Summary` | Long text | Tóm tắt chi tiết cảnh báo lệch căn cứ / quan hệ sửa đổi |
| `As Of Date` | Date | Mốc ngày đánh giá (`YYYY-MM-DD`, mặc định hôm nay theo múi giờ `Asia/Ho_Chi_Minh`) |
| `Valid Range` | Single line text | Khoảng thời gian hiệu lực (`start -> end`) |
| `Tariff Summary` | Long text | Tóm tắt thuế suất MFN/FTA, mẫu C/O và văn bản căn cứ |
| `Source URL` | URL | Liên kết cổng chính thức thuộc allowlist (`https://dichvucong.gov.vn/`, `*.gov.vn`, `vbpl.vn`, `quochoi.vn` hoặc `https://api.dos.ai`) |
| `Sync Hash` | Single line text | Mã băm SHA-256 trên trạng thái pháp lý (không tính `asOfDate`) — bỏ qua `PATCH` khi không đổi |
| `Disclaimer` | Long text | Tuyên bố miễn trừ trách nhiệm song ngữ EN/VI |

---

## Hướng dẫn chạy nhanh

### 1. Chạy thử Offline Dry-Run (Không cần API key hay Internet)

```bash
cd examples/airtable-legal-register
node src/cli.mjs --offline --watchlist watchlist.example.json
# Hoặc xem toàn bộ payload JSON theo lô gửi tới Airtable:
node src/cli.mjs --offline --watchlist watchlist.example.json --json
```

### 2. Chạy thử Live Dry-Run (Lấy dữ liệu thật từ DOS Legal Core, chưa ghi vào Airtable)

```bash
export DOS_API_KEY="dos_sk_..."
node src/cli.mjs --dry-run --watchlist watchlist.example.json --as-of 2026-07-01
```

### 3. Đồng bộ trực tiếp vào Airtable (Idempotent Batch Upsert)

```bash
export DOS_API_KEY="dos_sk_..."
export AIRTABLE_PAT="pat..."
export AIRTABLE_BASE_ID="appXXXXXXXXXXXXXX"
export AIRTABLE_TABLE_NAME="Legal Register"
node src/cli.mjs --watchlist watchlist.example.json
```

- Khi không truyền `--as-of` và `watchlist.as_of_date`, ngày đánh giá mặc định theo lịch Việt Nam **`Asia/Ho_Chi_Minh` (UTC+7)**.
- `Sync Hash` không phụ thuộc `asOfDate`: chạy nhiều ngày liên tiếp khi trạng thái pháp lý không đổi sẽ báo `unchanged` và thực hiện **0 lệnh `PATCH`**.
- Các lệnh tạo mới (`POST /v0/{baseId}/{table}`) và cập nhật (`PATCH /v0/{baseId}/{table}`) được tự động chia lô tối đa **10 bản ghi mỗi lần gọi API** theo giới hạn chuẩn của Airtable.

### 4. Airtable Scripting Extension & Automations

Sao chép `scripts/airtable-scripting-extension.js` vào **Airtable Scripting Extension** hoặc hành động **Run a script** trong **Airtable Automations**:

1. Khai báo Secret tên `DOS_API_KEY` trong Airtable Automations (tuyệt đối không gắn cứng API key vào mã nguồn).
2. Dùng bảng `Legal Register` có đủ các cột như trên.
3. Lập lịch chạy hàng ngày (ví dụ `08:00 Asia/Ho_Chi_Minh`) để cập nhật tự động và kích hoạt cảnh báo khi `Drift Alert` được đánh dấu.
4. **Giới hạn của Airtable Automations:** Mỗi lần chạy script trên Airtable Automation bị giới hạn khoảng 30 giây và tối đa 50 lượt gọi `fetch`. Script tự động ghi cập nhật theo từng lô nhỏ (mỗi 10 dòng thay đổi) và ném lỗi (kèm thông báo đã ẩn bí mật) nếu có dòng thất bại để không bỏ sót lỗi âm thầm. Với danh mục >45 dòng theo dõi, hãy chạy Node.js CLI (`src/cli.mjs`) qua cron / GitHub Actions hoặc chia theo view.

---

## Kiểm soát bảo mật

- **Allowlist URL nghiêm ngặt:** Chỉ cho phép `https://api.dos.ai/v1/law` (tùy chọn `beta-api.dos.ai`), `https://api.airtable.com/v0/` và liên kết nguồn TTHC bắt buộc thuộc `https://dichvucong.gov.vn/`.
- **Chống SSRF & Chặn Redirect:** Từ chối thông tin đăng nhập nhúng trong URL, chặn cổng tùy chỉnh, chặn path traversal (`..`), chặn mọi phản hồi chuyển hướng `3xx` (`redirect: "manual"`), giới hạn timeout và dung lượng phản hồi tối đa (`2 MiB`).
- **Không chèn công thức (No Formula Injection):** Đọc danh sách bản ghi hiện có bằng `GET /v0/{baseId}/{table}` phân trang (`fields[]=External Key`, `fields[]=Sync Hash`), không nội suy chuỗi vào `filterByFormula`.
- **Ẩn bí mật (`redactSecrets`):** Tự động che `DOS_API_KEY`, `AIRTABLE_PAT`, `Bearer ...`, `dos_sk_...`, `pat...`, `secret_...` trong toàn bộ log và thông báo lỗi.
- **Kiểm tra đầu vào trước khi gọi HTTP:** Xác thực Canonical URI, mã TTHC DVCQG, mã HS 2/4/6/8 chữ số, 21 chế độ thuế FTA chuẩn, ngày lịch ISO hợp lệ, Airtable Base ID (`app...`), tên/ID bảng và Record ID (`rec...`).

---

## Kiểm thử Offline

```bash
node --test test/*.test.mjs
```

> **Miễn trừ trách nhiệm:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu hiệu lực văn bản, Thủ tục hành chính (TTHC) trực tiếp tại `https://dichvucong.gov.vn/` và biểu thuế HS/FTA với Cơ quan Hải quan Việt Nam hoặc chuyên gia có giấy phép trước khi áp dụng.
