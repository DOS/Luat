# Trình tạo Lịch Nghĩa vụ Pháp lý, Thuế & BHXH Việt Nam (`.ics` RFC 5545)

> **Ngôn ngữ:** [English](./README.md) | Tiếng Việt

Starter **không phụ thuộc thư viện npm ngoài** (Node.js 20+ ESM thuần) giúp tạo tệp lịch chuẩn **RFC 5545 iCalendar (`.ics`)**, bảng lịch JSON/Markdown, máy chủ HTTP đăng ký lịch `.ics` cục bộ và trình gửi nhắc hạn qua Slack/Microsoft Teams/Webhook cho doanh nghiệp Việt Nam — có thể làm giàu dữ liệu trực tiếp qua **DOS Legal Core** (`https://api.dos.ai/v1/law`).

> **Miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý hoặc thuế. Lịch nghĩa vụ chỉ mang tính tham khảo chung theo quy định pháp luật Việt Nam — thời hạn kê khai, lịch nghỉ lễ/bù và nghĩa vụ cụ thể của doanh nghiệp có thể thay đổi theo thông báo chính thức của cơ quan nhà nước. Luôn đối chiếu văn bản quy phạm pháp luật chính thức trên `https://luat.app/`, `https://thuedientu.gdt.gov.vn/`, `https://dichvucong.baohiemxahoi.gov.vn/` và `https://dichvucong.gov.vn/`, đồng thời tham khảo luật sư hoặc chuyên gia thuế trước khi kê khai, nộp thuế hoặc đóng BHXH.
>
> **Disclaimer (EN):** Not legal or tax advice. For general Vietnamese statutory compliance calendar reference only — deadlines, holiday extensions, and enterprise-specific obligations may change by official Government/Ministry notices. Always verify against official statutory texts on `https://luat.app/`, `https://thuedientu.gdt.gov.vn/`, `https://dichvucong.baohiemxahoi.gov.vn/`, and `https://dichvucong.gov.vn/`, and consult a licensed lawyer or certified tax adviser before filing.

## Các nghĩa vụ luật định & mốc hiệu lực bao phủ (`2025`–`2027`)

| Nhóm nghĩa vụ | Căn cứ pháp lý (URI chuẩn) | Quy tắc thời hạn & chuyển ngày làm việc |
| --- | --- | --- |
| **Kê khai thuế GTGT, TNCN theo tháng** | Trước `2026-07-01`: `vn/luat/2019/38-2019-qh14#dieu_44`, `vn/nd/2020/126-nd-cp` (Luật `38/2019/QH14`, Nghị định `126/2020/NĐ-CP`); Từ `2026-07-01`: `vn/luat/2025/108-2025-qh15`, `vn/nd/2026/252-nd-cp` (Luật `108/2025/QH15`, Nghị định `252/2026/NĐ-CP` Điều 10) | Chậm nhất ngày 20 tháng tiếp theo (`--cadence monthly`). Tự động lùi sang ngày làm việc kế tiếp nếu trùng Thứ Bảy, Chủ Nhật hoặc ngày lễ Việt Nam (Điều 86 Thông tư `80/2021/TT-BTC`). |
| **Kê khai thuế GTGT, TNCN theo quý** | Trước `2026-07-01`: `vn/luat/2019/38-2019-qh14#dieu_44`, `vn/nd/2020/126-nd-cp`; Từ `2026-07-01`: `vn/luat/2025/108-2025-qh15`, `vn/nd/2026/252-nd-cp` (Điều 10) | Ngày cuối cùng tháng đầu quý tiếp theo (`--cadence quarterly`: `01-31`, `04-30`, `07-31`, `10-31`). Tự động chuyển qua dịp lễ & cuối tuần (ví dụ `2026-04-30` & `05-01` + cuối tuần -> `2026-05-04`). |
| **Tạm nộp thuế TNDN theo quý** | Trước `2026-07-01`: `vn/luat/2019/38-2019-qh14#dieu_55`, `vn/nd/2020/126-nd-cp`, `vn/nd/2022/91-nd-cp`; Từ `2026-07-01`: `vn/luat/2025/108-2025-qh15`, `vn/nd/2026/252-nd-cp` (Điều 24(2) & Điều 24(3)(a)) | Dành riêng doanh nghiệp: chậm nhất ngày 30 tháng đầu quý tiếp theo trước `2026-07-01`; từ `2026-07-01` chuyển sang **ngày cuối cùng của tháng đầu quý tiếp theo** (`2026-07-31`, `2026-10-31`, `2027-01-31`, v.v.) theo Điều 24(2) Nghị định `252/2026/NĐ-CP`, giữ nguyên ngưỡng tạm nộp tối thiểu 80% thuế TNDN cả năm (Điều 24(3)(a)) gắn đúng Quý tài chính 4 theo `fiscal_year_end_month`. |
| **Quyết toán thuế TNCN, TNDN & BCTC kiểm toán năm** | `vn/luat/2019/38-2019-qh14#dieu_44`, `vn/nd/2020/126-nd-cp` (trước `2026-07-01`); `vn/luat/2025/108-2025-qh15`, `vn/nd/2026/252-nd-cp` (từ `2026-07-01`); `vn/luat/2015/88-2015-qh13#dieu_29`, `vn/luat/2011/67-2011-qh12` | **Quyết toán thuế TNCN** luôn cố định theo năm dương lịch (`03-31` với tổ chức trả thu nhập, `04-30` với cá nhân `individual` tự quyết toán); **Quyết toán thuế TNDN** hạn ngày cuối tháng thứ 3 sau năm tài chính; **BCTC năm & kiểm toán độc lập** hạn chính xác **90 ngày** sau ngày kết thúc kỳ kế toán năm (Điều 29(3) Luật `88/2015/QH13`, ví dụ `29/06` cho FYE `31/03`, `28/09` cho FYE `30/06`, `29/12` cho FYE `30/09`). |
| **Đóng BHXH / BHYT / BHTN hằng tháng** | `vn/luat/2024/41-2024-qh15#dieu_34` (Luật `41/2024/QH15`, hiệu lực `2025-07-01`, thay thế `58/2014/QH13` / `vn/luat/2014/58-2014-qh13`) | Trước `2025-07`: ngày làm việc cuối tháng hiện hành (`58/2014/QH13`). Từ `2025-07` (Điều 34(4) `41/2024/QH15`): hạn luật định là **ngày làm việc cuối cùng của tháng tiếp theo** (tự động lùi về ngày làm việc liền trước trong tháng nếu trùng cuối tuần/lễ). |
| **Các mốc chuyển đổi pháp lý lớn** | `vn/nd/2025/70-nd-cp`, `vn/luat/2024/48-2024-qh15`, `vn/nd/2025/168-nd-cp`, `vn/luat/2024/41-2024-qh15`, `vn/luat/2025/76-2025-qh15`, `vn/luat/2025/108-2025-qh15`, `vn/nd/2026/252-nd-cp`, `vn/nd/2026/254-nd-cp` | `2025-06-01` Nghị định `70/2025/NĐ-CP`; `2025-07-01` Luật `48/2024/QH15` (ngưỡng `5.000.000 VNĐ` không dùng tiền mặt), Nghị định `168/2025/NĐ-CP` (`#545` thay `01/2021/NĐ-CP`), Luật BHXH `41/2024/QH15`, Luật `76/2025/QH15` Chủ sở hữu hưởng lợi; `2026-07-01` Luật Quản lý thuế `108/2025/QH15` (thay `38/2019/QH14`), Nghị định `252/2026/NĐ-CP` hướng dẫn Luật Quản lý thuế (Điều 74(3)(a)–(b) thay `126/2020/NĐ-CP` & `91/2022/NĐ-CP`, Điều 24(2) tạm nộp TNDN cuối tháng đầu quý sau) & Nghị định `254/2026/NĐ-CP` về hóa đơn điện tử thay thế `123/2020/NĐ-CP` & `70/2025/NĐ-CP`. |

Mỗi sự kiện đều ghi rõ cả **`nominal_date`** (ngày luật định gốc) và **`effective_due_date`** (ngày hạn thực tế sau khi xử lý ngày nghỉ), giúp bộ phận kế toán và kiểm toán đối soát minh bạch quy tắc chuyển ngày theo Thông tư `80/2021/TT-BTC` — bao gồm Tết Nguyên đán (`2026-02-20` -> `2026-02-23`), lễ 30/4–1/5 (`2026-04-30` -> `2026-05-04`), Giỗ Tổ Hùng Vương, Quốc khánh 2/9 và các ngày nghỉ bù tùy chỉnh qua `--holiday YYYY-MM-DD`.

## Chuẩn hóa RFC 5545 iCalendar (`.ics`)

- Sử dụng tuyệt đối ký tự xuống dòng **`CRLF` (`\r\n`)**.
- **Gấp dòng chuẩn 75 octet UTF-8** (RFC 5545 §3.1) duyệt theo từng Unicode code point — bảo đảm tiếng Việt có dấu đa byte (`Nghị định`, `Quyết toán thuế`, `Chủ sở hữu hưởng lợi`) không bao giờ bị cắt giữa chuỗi byte UTF-8.
- Escaping chuẩn `TEXT` (`\\`, `\;`, `\,`, `\n`) và loại bỏ ký tự điều khiển ASCII nguy hiểm.
- Sinh **`UID`** xác định (`<slug>@luat.app`), **`DTSTAMP`**, sự kiện cả ngày **`VALUE=DATE`** (`DTEND` là ngày kế tiếp theo chuẩn RFC 5545), **`VTIMEZONE`** (`Asia/Ho_Chi_Minh`, `+0700` `ICT`), nhắc lịch **`VALARM`** (`-P7D`, `-P1D`) và tuyên bố miễn trừ EN/VI trong `X-WR-CALDESC` lẫn `DESCRIPTION` của từng `VEVENT`.

## Làm giàu trực tiếp từ DOS Legal Core (Tùy chọn)

Khi chạy chế độ `--live` (có `DOS_API_KEY` phía server), bộ máy kết nối `https://api.dos.ai/v1/law`:
- **`POST /v1/law/compliance/obligations`**: Truy vấn quy tắc nghĩa vụ tuân thủ cho toàn bộ 12 tháng trong năm theo mặc định (hoặc tùy chọn `--enrich-periods`, ghi cảnh báo `partial` cho tháng chưa truy vấn) theo `entity_profile` (hoặc `entity_profile_id`). Tuyệt đối không gửi mã tổ chức phía client (luôn gắn chặt trên server qua `DOS_API_KEY`). Áp dụng **Gate 4 fail-closed**: chỉ nhận quy tắc có `status === "human_approved"` và `source_version_ids` hợp lệ (quy tắc có `due_date: null` được ghi nhận rõ trong `warnings`).
- **`POST /v1/law/recent-changes`**: Bổ sung văn bản mới/sắp có hiệu lực trong năm; mọi bản ghi `preliminary: true` đều được gắn nhãn `[PRELIMINARY]` và `STATUS:TENTATIVE` để nhắc kiểm chứng trước khi áp dụng.

## Bảo mật tích hợp sẵn

- **0 thư viện npm ngoài** — thuần Node.js >= 20 ESM (`node:http`, `node:crypto`, `node:dns`, `node:net`, `node:fs`).
- **Chống SSRF, ghim IP DNS chống rebinding & chặn redirect** — chỉ cho phép `https://api.dos.ai/v1/law` (và `beta-api.dos.ai`); webhook gửi ra bắt buộc dùng `https://` với tên miền công khai, kiểm tra toàn bộ bản ghi DNS A/AAAA để chặn IP nội bộ/loopback/CGNAT/metadata IPv4 & IPv6, đồng thời ghim kết nối TCP tới đúng IP đã xác minh (giữ nguyên TLS SNI); khóa redirect (`redirect: "error"` + chặn 3xx).
- **Bảo vệ máy chủ `.ics` cục bộ** — mặc định lắng nghe `127.0.0.1`, kiểm soát chặt header `Host` (`403 FORBIDDEN_HOST`), giới hạn body `64 KiB` (`413 PAYLOAD_TOO_LARGE` + `Connection: close`), chặn khóa `dos_sk_` gửi từ client (`400 CLIENT_API_KEY_FORBIDDEN`) và che giấu sâu mọi bí mật/đường dẫn webhook trong log lỗi.

## Khởi chạy nhanh

```bash
cd examples/vn-statutory-deadline-calendar

# 1. Tạo tệp lịch .ics năm 2026 theo quý (chế độ offline xác định)
node src/cli.mjs generate --year 2026 --cadence quarterly --format ics --offline --output vn-deadlines-2026.ics

# 2. Xuất lịch JSON (2025 theo tháng, có đủ mốc 2025-07-01) hoặc bảng Markdown
node src/cli.mjs generate --year 2025 --cadence monthly --format json --offline
node src/cli.mjs generate --year 2026 --cadence quarterly --format markdown --offline

# 3. Khởi động máy chủ HTTP đăng ký lịch .ics cục bộ (đăng ký từ Apple Calendar / Outlook trên máy cục bộ;
#    với Google Calendar, nhập trực tiếp tệp .ics hoặc đặt sau cổng HTTPS công khai có xác thực)
node src/cli.mjs serve --offline --host 127.0.0.1 --port 8789
#   GET http://127.0.0.1:8789/calendar.ics?year=2026&cadence=quarterly
#   GET http://127.0.0.1:8789/calendar.json?year=2026&cadence=monthly
#   GET http://127.0.0.1:8789/healthz

# 4. Xem trước bản tin nhắc hạn 14 ngày cho Slack/Teams/Webhook (dry-run)
node src/cli.mjs remind --year 2026 --cadence quarterly --from 2026-04-25 --window-days 14 --webhook-format slack --dry-run --offline

# 5. Chạy toàn bộ bộ kiểm thử đơn vị, gấp dòng UTF-8 RFC 5545, chuyển ngày lễ & HTTP loopback
node --test test/*.test.mjs
```

Để bật làm giàu dữ liệu trực tiếp từ DOS Legal Core hoặc gửi webhook định kỳ, sao chép `.env.example` thành `.env`, cấu hình `DOS_API_KEY` (và `CALENDAR_WEBHOOK_SECRET` ngẫu nhiên `>= 32` byte nếu cần ký HMAC), rồi chạy `node --env-file=.env src/cli.mjs generate --live` hoặc `npm run serve:env`.
