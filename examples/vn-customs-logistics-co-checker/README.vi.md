# Công cụ Kiểm tra Lô Tờ khai Hải quan, Mã HS & C/O 21 Biểu thuế FTA Việt Nam

> **Ngôn ngữ:** [English](./README.md) | Tiếng Việt

Starter CLI & HTTP kiểm tra tuân thủ lô tờ khai xuất nhập khẩu Việt Nam (**VNACCS/VCIS CSV** và **Commercial Invoice JSON**) **không phụ thuộc thư viện ngoài** (Node.js 20+ ESM thuần), kết nối **DOS Legal Core** (`https://api.dos.ai/v1/law`).

> **Miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế đại lý thủ tục hải quan có chứng chỉ hành nghề. Thông tin chỉ mang tính tham khảo tuân thủ mã HS, biểu thuế FTA, C/O và Thủ tục hành chính (TTHC) Việt Nam — luôn đối chiếu trực tiếp với Tổng cục Hải quan (`https://www.customs.gov.vn/`), Cổng Dịch vụ công Quốc gia (`https://dichvucong.gov.vn/`) và tham khảo luật sư, chuyên gia thuế hoặc đại lý hải quan trước khi truyền tờ khai VNACCS/VCIS.
>
> **Disclaimer (EN):** Not legal advice, not tax advice, and not licensed customs brokerage advice. For general Vietnamese customs, HS tariff, FTA C/O, and Administrative Procedure (TTHC) compliance reference only — always verify binding tariff rulings, C/O origin criteria, and specialized inspection requirements with Vietnam Customs (`https://www.customs.gov.vn/`), DVCQG (`https://dichvucong.gov.vn/`), and a licensed customs broker, lawyer, or certified tax adviser before filing VNACCS/VCIS declarations.

## Tính năng chính

| Nghiệp vụ | Endpoint chuẩn DOS Legal Core | Cơ chế kiểm soát |
| --- | --- | --- |
| Tra cứu danh mục Mã HS | `GET /v1/law/hs-codes` | Tìm kiếm mã HS 2/4/6/8 chữ số theo từ khóa, chương, cấp độ, biểu thuế và mốc ngày `as_of`. |
| Tra cứu chi tiết 21 biểu thuế FTA | `GET /v1/law/hs-codes/{code}` | Lấy phân cấp mã HS, thuế suất MFN/NORMAL/VAT/SCT và 16 FTA (`EVFTA`, `ATIGA`, `CPTPP`, `RCEP`, `ACFTA`, `AKFTA`, `AJCEP`, `VJEPA`, `VKFTA`, `UKVFTA`, `AANZFTA`, `AIFTA`, `VCFTA`, `VN_EAEU`, `AHKFTA`, `VIFTA`) kèm yêu cầu mẫu C/O. |
| Tính thuế nhập khẩu, TTĐB, GTGT & chênh lệch FTA | Bộ tính tất định nội bộ + `POST /v1/law/hs-codes/calculate` | Tính thuế theo công thức chồng lớp CIF -> Thuế NK -> TTĐB (`CIF + Thuế NK`) -> GTGT (`CIF + Thuế NK + TTĐB`) bằng VNĐ, gắn mốc **Luật Thuế GTGT `48/2024/QH15`** (hiệu lực `2025-07-01`), so sánh tiết kiệm MFN vs FTA và cảnh báo chọn FTA chưa tối ưu (`WARN`). |
| Kiểm tra TTHC DVCQG & cảnh báo lệch căn cứ | `GET /v1/law/procedures/{codeOrSlug}` | Hỗ trợ các mã TTHC DVCQG chuẩn (`1.001193` Đăng ký khai sinh, `1.004602` Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế, `2.002043` Đăng ký thành lập công ty cổ phần `#545` cảnh báo lệch `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`), chỉ cho phép URL `https://dichvucong.gov.vn/`. |
| Xác minh trích dẫn văn bản & cảnh báo VBHN | `POST /v1/law/citations/verify` | Kiểm tra hiệu lực văn bản thuế quan/GTGT (`48/2024/QH15`, `26/2023/NĐ-CP`, `116/2022/NĐ-CP`, `126/2022/NĐ-CP`), chặn văn bản hết hiệu lực (`HOLD`) và cảnh báo **VBHN** chỉ mang tính tham khảo biên tập (`WARN`). |

## Cổng kiểm soát Fail-Closed (`HOLD` > `WARN` > `ALLOW`)

- **`HOLD` (Chặn truyền tờ khai VNACCS):**
  - Thiếu mã HS hoặc mã HS không đủ 8 chữ số, mã HS không tồn tại (`404`), hoặc lỗi mạng/5xx/redirect từ DOS Legal Core.
  - Trị giá CIF âm/không hợp lệ, hoặc khai CIF theo USD nhưng thiếu tỷ giá `fx_rate_vnd`.
  - Biểu thuế nhập khẩu không hợp lệ (ví dụ truyền `VAT`, `SCT`, `EXPORT` làm thuế nhập khẩu) hoặc mã HS không có biểu thuế FTA đã khai.
  - Thiếu mẫu C/O (`co_form`), sai mẫu C/O so với FTA (ví dụ khai `EVFTA` nhưng nộp `Form D`), hoặc nước xuất xứ không thuộc hiệp định (ví dụ xuất xứ `CN` nhưng khai `EVFTA`).
  - Văn bản pháp lý viện dẫn đã hết hiệu lực tại `declaration_date`.
- **`WARN` (Cảnh báo kiểm tra trước khi khai):**
  - Mẫu C/O khớp hiệp định nhưng bỏ trống số C/O (`co_number`).
  - Chưa tối ưu biểu thuế (`SUBOPTIMAL_FTA_CHOICE`): có FTA khác hợp lệ cho nước xuất xứ giúp giảm tổng thuế phải nộp.
  - TTHC DVCQG có cảnh báo lệch căn cứ pháp lý (`TTHC_LEGAL_BASIS_DRIFT`, ví dụ `2.002043` vẫn dẫn chiếu `01/2021/NĐ-CP` sau `2025-07-01`).
  - Viện dẫn Văn bản hợp nhất (`VBHN`) không có hiệu lực thay thế văn bản gốc.
- **`ALLOW`:** Đạt tất cả tiêu chí kiểm tra HS, C/O, xuất xứ, CIF/tỷ giá, biểu thuế và TTHC/trích dẫn.

## 21 Biểu thuế Hải quan & Ma trận Mẫu C/O hỗ trợ

- **5 biểu thuế không thuộc FTA:** `MFN`, `NORMAL`, `EXPORT`, `VAT` (Luật `48/2024/QH15` từ `2025-07-01`), `SCT`.
- **16 biểu thuế FTA ưu đãi đặc biệt của Việt Nam:**
  - `ATIGA` (`Form D` / e-Form D / AWSC) — ASEAN
  - `ACFTA` (`Form E`) — ASEAN–Trung Quốc
  - `AKFTA` (`Form AK`) — ASEAN–Hàn Quốc
  - `VKFTA` (`Form VK` / `KV`) — Việt Nam–Hàn Quốc
  - `AJCEP` (`Form AJ`) — ASEAN–Nhật Bản
  - `VJEPA` (`Form VJ` / `JV`) — Việt Nam–Nhật Bản
  - `AANZFTA` (`Form AANZ`) — ASEAN–Úc–New Zealand
  - `AIFTA` (`Form AI`) — ASEAN–Ấn Độ
  - `VCFTA` (`Form VC`) — Việt Nam–Chi-lê
  - `VN_EAEU` (`Form EAV`) — Việt Nam–Liên minh Kinh tế Á-Âu
  - `CPTPP` (`CPTPP C/O` / Tự chứng nhận xuất xứ) — Khối CPTPP
  - `EVFTA` (`EUR.1` / Tự chứng nhận `REX`) — 27 nước EU
  - `UKVFTA` (`EUR.1 UK` / Tự chứng nhận xuất xứ Anh) — Vương quốc Anh (`GB`)
  - `RCEP` (`Form RCEP` / Chứng từ tự chứng nhận RCEP) — Khối RCEP
  - `AHKFTA` (`Form AHK`) — ASEAN–Hồng Kông
  - `VIFTA` (`Form VI` / Tự chứng nhận VIFTA) — Việt Nam–Israel

## Bảo mật tích hợp sẵn

- **0 thư viện npm ngoài** — thuần Node.js >= 20 ESM (`node:http`, `node:crypto`, `node:net`, `node:fs`).
- **Bộ phân tích CSV chuẩn RFC 4180 + chống CSV Formula Injection** — xử lý chuẩn ô có dấu ngoặc kép/xuống dòng và tự động trung hòa công thức độc hại (`=`, `+`, `-`, `@`, `\t`, `\r`, `\n`) khi xuất báo cáo CSV.
- **Chặn rò rỉ `dos_sk_` trước khi gọi HTTP** — từ chối ngay (`400 CLIENT_API_KEY_FORBIDDEN`) nếu client gửi khóa `dos_sk_` (thô hoặc percent-encoded) trong URL, header hoặc body.
- **Giới hạn kích thước body (`128 KiB`)** — chặn cả `Content-Length` khai báo vượt mức lẫn stream vượt mức với `413 PAYLOAD_TOO_LARGE` và `Connection: close`.
- **Chống SSRF, chặn redirect & che giấu bí mật sâu** — chỉ cho phép `https://api.dos.ai/v1/law`, chặn IP nội bộ/metadata IPv4 & IPv6, tắt redirect (`redirect: "error"` + chặn 3xx), giới hạn phản hồi upstream `2 MiB` và che giấu bí mật sâu trong lỗi/báo cáo.

## Khởi chạy nhanh

```bash
cd examples/vn-customs-logistics-co-checker

# 1. Chạy demo offline với dữ liệu mẫu samples/vnaccs-shipment-batch.csv
node src/cli.mjs --offline
node src/cli.mjs --offline --format json
node src/cli.mjs --offline --format markdown
node src/cli.mjs --offline --format csv

# 2. Kiểm tra lô Commercial Invoice JSON (thêm --fail-on-hold để trả mã thoát 2 khi có HOLD)
node src/cli.mjs --offline --input samples/commercial-invoice-batch.json --format markdown

# 3. Khởi động máy chủ HTTP offline cục bộ (chỉ lắng nghe loopback 127.0.0.1:8789)
node src/cli.mjs --serve --offline --host 127.0.0.1 --port 8789

# 4. Chạy bộ kiểm thử đơn vị, CSV/JSON, HTTP loopback & bảo mật
node --test test/*.test.mjs
```

### Các route HTTP cục bộ

- `GET /healthz`
- `POST /v1/customs/check?format=json|markdown|csv` (hỗ trợ `text/csv` và `application/json`)
- `GET /v1/customs/hs-codes?q=...`
- `POST /v1/customs/hs-codes/calculate`
- `GET /v1/customs/hs-codes/:code` và `GET /v1/customs/hs-codes/:code/tariff`
- `GET /v1/customs/procedures/:code?as_of_date=YYYY-MM-DD`
- `POST /v1/customs/citations/verify`

Khi cấu hình `CHECKER_WEBHOOK_SECRET` (`>= 32` byte), toàn bộ các route `/v1/customs/*` đều bắt buộc xác thực chữ ký HMAC-SHA256 thời gian hằng (`/healthz` giữ mở cho liveness probe):
- `X-Customs-Timestamp`: Mốc thời gian Unix tính bằng **giây** (cửa sổ chống phát lại `±300` giây).
- `X-Customs-Signature`: `v1=<hex(HMAC_SHA256(secret, "<timestamp>.<UPPER_METHOD>.<path_with_query>.<raw_body>"))>` (với request `GET`, `<raw_body>` là chuỗi rỗng `""`).

Sao chép `.env.example` thành `.env`, điền `DOS_API_KEY` phía server (và tùy chọn `CHECKER_WEBHOOK_SECRET` `>= 32` byte), sau đó chạy `node --env-file=.env src/cli.mjs --serve` để kết nối trực tiếp `https://api.dos.ai/v1/law`.
