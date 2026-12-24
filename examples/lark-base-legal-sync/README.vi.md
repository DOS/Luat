# Đồng bộ Danh mục Pháp luật vào Lark Base / Bitable (`examples/lark-base-legal-sync/`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Mẫu tích hợp **Node.js ESM không phụ thuộc thư viện bên thứ ba** (`Node.js >= 20`) giúp đồng bộ **văn bản pháp luật Việt Nam (`vn/...`)**, **Thủ tục hành chính DVCQG / TTHC (`1.001193`, `1.004602`, `2.002043`)** và **mã HS / biểu thuế FTA** từ **DOS Legal Core (`https://api.dos.ai/v1/law`)** vào bảng tuân thủ **Lark Base (Bitable)** (`https://open.larksuite.com/open-apis/bitable/v1/`), hỗ trợ kiểm tra thay đổi bất biến bằng `Sync Hash`, cảnh báo lệch căn cứ pháp lý và tuyên bố miễn trừ trách nhiệm song ngữ.

Xây dựng hoàn toàn bằng API có sẵn của Node.js (`fetch`, `node:crypto`, `node:fs`, `node:test`) — **0 dependency bên ngoài**.

---

## Tính năng & Endpoint chuẩn

| Nhóm theo dõi | Endpoint DOS Legal Core REST v1 | Dữ liệu đồng bộ vào Lark Base (Bitable) |
| --- | --- | --- |
| Văn bản pháp luật (`vn/...`) | `POST /v1/law/effectiveness` | Trạng thái hiệu lực tại ngày tra cứu (`Còn hiệu lực`, `Sửa đổi một phần`, `Hết hiệu lực`, `Chưa có hiệu lực`), `valid_range`, các quan hệ sửa đổi/bãi bỏ và cờ `Drift Alert`. |
| Thủ tục hành chính DVCQG (`1.001193`, `1.004602`, `2.002043`) | `GET /v1/law/procedures/{codeOrSlug}` | Tên TTHC, cảnh báo lệch căn cứ pháp lý (`expired`, `partially_repealed`, `amended`, `not_yet_effective`, bao gồm Nghị định `01/2021/NĐ-CP` hết hiệu lực được thay thế bởi `168/2025/NĐ-CP`), cờ `Action Required` khi chưa xác minh đủ căn cứ, và liên kết gốc đã kiểm tra chặt thuộc `https://dichvucong.gov.vn/`. |
| Mã HS & Biểu thuế FTA | `GET /v1/law/hs-codes/{code}` | Mã HS chuẩn hóa 2/4/6/8 chữ số, thuế suất MFN, chế độ FTA yêu cầu / tốt nhất (21 chế độ chuẩn như `EVFTA`, `CPTPP`, `ATIGA`), mẫu C/O, căn cứ Nghị định theo từng chế độ và cảnh báo thiếu biểu thuế. |

---

## Cấu trúc bảng Lark Base (Bitable)

Tạo một bảng trong Lark Base (lấy `app_token` và `table_id` từ URL `https://<tenant>.larksuite.com/base/<app_token>?table=<table_id>`) gồm các cột sau và cấp quyền `bitable:app` cho ứng dụng nội bộ Lark:

| Tên cột (Field) | Kiểu dữ liệu Lark Bitable | Định dạng payload / Mục đích |
| --- | --- | --- |
| `Name` | Text (Primary) | Tên hiển thị của văn bản, TTHC hoặc dòng thuế HS |
| `External Key` | Text | Khóa định danh chống trùng lặp (`law:<uri>`, `tthc:<code>`, `hs:<code>:<regime>`) |
| `Item Type` | Single Select | `Law`, `TTHC Procedure`, `HS / FTA Tariff` |
| `Reference` | Text | Canonical URI, mã TTHC DVCQG hoặc mã HS |
| `Owner` | Text | Bộ phận / người phụ trách tuân thủ |
| `Compliance Status` | Single Select | `Effective`, `Amended`, `Expired`, `Not Yet Effective`, `Drift Alert`, `Tariff Active`, `Action Required` |
| `Drift Alert` | Checkbox | Tự động đánh dấu (`true`) khi văn bản bị sửa đổi/hết hiệu lực, TTHC lệch căn cứ pháp lý hoặc thiếu biểu thuế FTA |
| `Drift Summary` | Text | Tóm tắt chi tiết cảnh báo lệch căn cứ / quan hệ sửa đổi |
| `As Of Date` | Date | Dấu thời gian Unix tính bằng mili-giây (00:00 UTC của `YYYY-MM-DD`, mặc định hôm nay theo múi giờ `Asia/Ho_Chi_Minh`) |
| `Valid Range` | Text | Khoảng thời gian hiệu lực (`start -> end`) |
| `Tariff Summary` | Text | Tóm tắt thuế suất MFN/FTA, mẫu C/O và văn bản căn cứ |
| `Source URL` | URL | Đối tượng `{ text, link }` thuộc allowlist (`https://dichvucong.gov.vn/`, `*.gov.vn`, `vbpl.vn`, `quochoi.vn` hoặc `https://api.dos.ai`; để trống/`null` với dòng `Law` khi `POST /v1/law/effectiveness` không trả về `source_url`) |
| `Sync Hash` | Text | Mã băm SHA-256 trên trạng thái pháp lý (không tính `asOfDate`) — bỏ qua `batch_update` khi không đổi |
| `Disclaimer` | Text | Tuyên bố miễn trừ trách nhiệm song ngữ EN/VI |

---

## Hướng dẫn chạy nhanh

### 1. Chạy thử Offline Dry-Run (Không cần API key hay Internet)

```bash
cd examples/lark-base-legal-sync
node src/cli.mjs --offline --watchlist watchlist.example.json
# Hoặc xem toàn bộ payload JSON gửi tới Lark Base:
node src/cli.mjs --offline --watchlist watchlist.example.json --json
```

### 2. Chạy thử Live Dry-Run (Lấy dữ liệu thật từ DOS Legal Core, chưa ghi vào Lark Base)

```bash
export DOS_API_KEY="dos_sk_..."
node src/cli.mjs --dry-run --watchlist watchlist.example.json --as-of 2026-07-01
```

### 3. Đồng bộ trực tiếp vào Lark Base (Idempotent Batch Upsert)

```bash
export DOS_API_KEY="dos_sk_..."
export LARK_APP_ID="cli_xxxxxxxxxxxx"
export LARK_APP_SECRET="your_app_secret"
export LARK_BITABLE_APP_TOKEN="bascnXXXXXXXXXXXXXX"
export LARK_BITABLE_TABLE_ID="tblXXXXXXXXXXXXXX"
node src/cli.mjs --watchlist watchlist.example.json
```

- Khi không truyền `--as-of` và `watchlist.as_of_date`, ngày đánh giá mặc định theo lịch Việt Nam **`Asia/Ho_Chi_Minh` (UTC+7)**.
- Tự động đổi `LARK_APP_ID` + `LARK_APP_SECRET` lấy `tenant_access_token` qua `POST https://open.larksuite.com/open-apis/auth/v3/tenant_access_token/internal` và lưu đệm trong bộ nhớ suốt phiên đồng bộ (tự làm mới 1 lần nếu gặp mã token hết hạn `99991663`/`99991668`).
- `Sync Hash` không phụ thuộc `asOfDate`: chạy nhiều ngày liên tiếp khi trạng thái pháp lý không đổi sẽ báo `unchanged` và thực hiện **0 lệnh `batch_update`**.
- Các lệnh tạo mới (`POST .../records/batch_create`) và cập nhật (`POST .../records/batch_update`) được tự động chia lô tối đa **500 bản ghi mỗi lần gọi API** theo giới hạn chuẩn của Lark Bitable v1.

---

## Kiểm soát bảo mật

- **Allowlist URL nghiêm ngặt:** Chỉ cho phép `https://api.dos.ai/v1/law` (tùy chọn `beta-api.dos.ai`), `https://open.larksuite.com/open-apis/` và liên kết nguồn TTHC bắt buộc thuộc `https://dichvucong.gov.vn/`.
- **Chống SSRF & Chặn Redirect:** Từ chối thông tin đăng nhập nhúng trong URL, chặn cổng tùy chỉnh, chặn path traversal (`..`), chặn mọi phản hồi chuyển hướng `3xx` (`redirect: "manual"`), giới hạn timeout (`15s`) và dung lượng phản hồi tối đa (`2 MiB`).
- **Không chèn biểu thức lọc (No Filter-Formula Injection):** Đọc danh sách bản ghi hiện có bằng `GET /open-apis/bitable/v1/apps/{app_token}/tables/{table_id}/records` phân trang (`field_names=["External Key","Sync Hash"]`), không nội suy chuỗi vào bộ lọc `filter`.
- **Ẩn bí mật (`redactSecrets`):** Tự động che `DOS_API_KEY`, `LARK_APP_ID`, `LARK_APP_SECRET`, `tenant_access_token` (`t-...`), `Bearer ...`, `dos_sk_...`, `cli_...` và các trường bí mật JSON trong toàn bộ log và thông báo lỗi.
- **Kiểm tra đầu vào trước khi gọi HTTP:** Xác thực Canonical URI, mã TTHC DVCQG, mã HS 2/4/6/8 chữ số, 21 chế độ thuế FTA chuẩn, ngày lịch ISO hợp lệ, Lark App ID (`cli_...`), `app_token`, `table_id` (`tbl...`) và `record_id` (`rec...`).

---

## Kiểm thử Offline

```bash
node --test test/*.test.mjs
```

> **Miễn trừ trách nhiệm:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu hiệu lực văn bản, Thủ tục hành chính (TTHC) trực tiếp tại `https://dichvucong.gov.vn/` và biểu thuế HS/FTA với Cơ quan Hải quan Việt Nam hoặc chuyên gia có giấy phép trước khi áp dụng.
