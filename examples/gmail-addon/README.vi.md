# DOS.AI Pháp luật Việt Nam — Gmail Workspace Add-on Starter

> **Google Workspace Gmail Add-on không phụ thuộc thư viện bên ngoài (zero-dependency)** (`examples/gmail-addon/`) viết bằng Google Apps Script V8 & `CardService`, giúp bộ phận kế toán, mua hàng và pháp chế tự động rà soát email hóa đơn nhà cung cấp và hợp đồng ngay trong Gmail qua `https://api.dos.ai/v1/law`.

English guide: [README.md](./README.md)

## Tính năng chính

- **Tự động quét email đang mở (`onGmailMessageOpen`)**: Trích xuất thực thể pháp lý & thuế Việt Nam từ tiêu đề, người gửi và nội dung plain-text bằng biểu thức chính quy an toàn chống ReDoS cùng giới hạn độ dài chặt (`30.000` ký tự / `20` mục mỗi nhóm):
  - **Mã số thuế (MST) Việt Nam**: MST doanh nghiệp 10 chữ số (`0101234567`) và MST chi nhánh 13 chữ số (`0309998888-001`)
  - **Canonical ELI/AKN URI**: `vn/{doc_type}/{year}/{slug}` (vd: `vn/nd/2021/01-2021-nd-cp`, `vn/nd/2025/168-2025-nd-cp`)
  - **Trích dẫn văn bản QPPL & VBHN**: Nghị định, Luật, Thông tư, Văn bản hợp nhất (bao gồm `01/2021/NĐ-CP`, `168/2025/NĐ-CP`, `123/2020/NĐ-CP`, `01/VBHN-BTC`)
  - **Mã Thủ tục hành chính (TTHC) DVCQG**: vd `1.001193`, `1.004602`, `2.002043`
  - **Mã HS biểu thuế Việt Nam**: vd `8517.13.00`, `0901.21.10`
- **Kiểm tra rủi ro nhà cung cấp theo MST chế độ Fail-Closed (`POST /v1/law/risk/lookup`)**: Luôn gửi MST trong phần thân POST JSON (tuyệt đối không đưa MST lên URL/query), hiển thị nhãn `HOLD` / `WARN` / `ALLOW` kèm liên kết đối chiếu trực tiếp Cổng Tổng cục Thuế.
- **Xác minh trích dẫn luật & tách bạch VBHN (`POST /v1/law/citations/verify`, `POST /v1/law/effectiveness`)**: Kiểm tra hiệu lực theo múi giờ `Asia/Ho_Chi_Minh`, cảnh báo văn bản hết hiệu lực như Nghị định `01/2021/NĐ-CP` (được thay thế bởi Nghị định `168/2025/NĐ-CP` có hiệu lực từ `2025-07-01`), và tách rõ Văn bản hợp nhất (VBHN — chỉ để tham khảo biên tập) khỏi văn bản gốc đang có hiệu lực.
- **Cảnh báo lệch căn cứ pháp lý TTHC DVCQG (`GET /v1/law/procedures/{code}`)**: Phát hiện TTHC dẫn chiếu văn bản đã hết hiệu lực (vd: TTHC `2.002043` dẫn chiếu `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`) cùng liên kết gốc chỉ cho phép `https://dichvucong.gov.vn/`.
- **Tra cứu Biểu thuế HS / FTA (`GET /v1/law/hs-codes/{code}`)**: Hiển thị thuế suất MFN, thuế ưu đãi FTA tốt nhất và thuế VAT kèm nguồn Nghị định.

## Mô hình Bảo mật & Quyền tối thiểu (Least-Privilege)

- **Zero External Runtime Dependencies**: Thuần Apps Script V8 (`Code.gs`, `appsscript.json`) và lõi ESM Node.js 22+ kiểm thử được (`src/security.mjs`, `src/gmail-core.mjs`, `dependencies: {}` rỗng).
- **Quyền OAuth Gmail tối thiểu (`appsscript.json`)**:
  - `https://www.googleapis.com/auth/gmail.addons.execute`
  - `https://www.googleapis.com/auth/gmail.addons.current.message.readonly` (chỉ đọc duy nhất email đang mở qua `GmailApp.setCurrentMessageAccessToken` — không bao giờ xin quyền đọc toàn hộp thư `gmail.readonly`, `gmail.modify`, `gmail.send` hay `mail.google.com`)
  - `https://www.googleapis.com/auth/script.external_request`
- **Danh sách cho phép HTTPS nghiêm ngặt & Chặn Redirect Fail-Closed**:
  - `appsscript.json` khóa cứng `urlFetchWhitelist` vào `["https://api.dos.ai/v1/law/"]`.
  - Cả `Code.gs` (`followRedirects: false`) và `src/gmail-core.mjs` (`redirect: "manual"`) đều chặn ngay mọi chuyển hướng HTTP `3xx` (chống SSRF), đồng thời từ chối HTTP thường, userinfo (`@`), cổng khác 443 và path traversal (`..`, `%2e`).
  - Liên kết mở ra ngoài trên thẻ CardService chỉ chấp nhận `https://luat.app/`, `https://dichvucong.gov.vn/`, `https://anle.toaan.gov.vn/` và cổng `*.gov.vn` chính thức.
- **Không `innerHTML` / Không chèn HTML**: Dùng 100% widget `CardService` gốc (không dùng `HtmlService` hay `innerHTML`) và thoát ký tự HTML (`escapeCardText`) cho toàn bộ văn bản từ email và API trước khi hiển thị.
- **Che bí mật sâu (Deep Secret Redaction)**: `DOS_API_KEY` lưu trong `PropertiesService.getUserProperties()` (hoặc `ScriptProperties`), không bao giờ hiển thị lại khóa gốc, và tự động che `dos_sk_[REDACTED]`, `Bearer [REDACTED]` cùng các trường khóa bí mật JSON trong mọi thông báo lỗi.

## Cài đặt vào Gmail (Google Workspace)

### Cách A — Apps Script Editor (2 phút)
1. Lấy khóa API DOS.AI (`dos_sk_...`) tại [https://luat.app/api-mcp](https://luat.app/api-mcp).
2. Mở [Google Apps Script](https://script.google.com) -> **New project**.
3. Trong **Project Settings**, bật **Show "appsscript.json" manifest file in editor**, sau đó dán nội dung `examples/gmail-addon/appsscript.json`.
4. Dán nội dung `examples/gmail-addon/Code.gs` vào tệp `Code.gs`.
5. Chọn **Deploy -> Test deployments -> Install**, sau đó mở Gmail và bấm biểu tượng **DOS.AI Pháp luật VN** ở thanh bên phải.
6. Nhập khóa `dos_sk_...` tại thẻ Homepage và mở bất kỳ email hóa đơn hoặc hợp đồng nào.

### Cách B — Google Workspace CLI (`clasp`)
```bash
cd examples/gmail-addon
clasp create --type standalone --title "DOS.AI Vietnam Law Gmail Add-on"
clasp push
```

## Kiểm thử Offline (Node 22+)

```bash
node --test examples/gmail-addon/test/*.test.mjs
```

## Lưu ý miễn trừ trách nhiệm pháp lý & chuyên môn

> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.
