# Trình Rà Soát Trích Dẫn Pháp Lý Cho Obsidian Vault (`examples/obsidian-legal-vault/`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Công cụ CLI Node.js ESM **không phụ thuộc thư viện bên thứ ba** (`Node.js >= 20`) kết hợp mẫu **Obsidian Community Plugin** (`manifest.json` v`0.51.0`) giúp quét toàn bộ kho ghi chú Markdown nghiên cứu pháp lý (Obsidian Vault) để phát hiện **Canonical URI pháp luật Việt Nam (`vn/...`)**, **nghị định đã hết hiệu lực / bị thay thế (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`)**, **mã Thủ tục hành chính DVCQG / TTHC (`1.001193`, `1.004602`, `2.002043`)** và **mã HS / biểu thuế FTA**, xác thực qua **DOS Legal Core (`https://api.dos.ai/v1/law`)** và sinh tự động Obsidian Callout (`> [!danger]`, `> [!warning]`, `> [!success]`) cùng YAML frontmatter an toàn.

Xây dựng hoàn toàn bằng API có sẵn của Node.js (`fetch`, `node:crypto`, `node:fs`, `node:path`, `node:test`) — **0 dependency bên ngoài**.

---

## Tính năng & Endpoint chuẩn

| Loại trích dẫn phát hiện trong Obsidian | Endpoint DOS Legal Core REST v1 | Kết quả rà soát & hiển thị |
| --- | --- | --- |
| Canonical URI (`vn/...`) & liên kết `https://luat.app/` | `POST /v1/law/effectiveness` | Kiểm tra hiệu lực tại mốc ngày (`Còn hiệu lực`, `Sửa đổi một phần`, `Hết hiệu lực`, `Chưa có hiệu lực`), cảnh báo nghị định bị thay thế (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), kiểm tra cú pháp phân cấp và liên kết `https://luat.app/` thuộc allowlist. |
| Mã TTHC DVCQG (`1.001193`, `1.004602`, `2.002043`) | `GET /v1/law/procedures/{code}` | Xác thực định dạng trước khi gọi HTTP, cảnh báo lệch căn cứ pháp lý (`expired`, `amended`...) và kiểm tra chặt URL gốc `https://dichvucong.gov.vn/`. |
| Mã HS Việt Nam (văn bản có nhãn & bảng cột `Mã HS` / `HS Code`) | `GET /v1/law/hs-codes/{code}` | Chuẩn hóa mã HS 2/4/6/8 chữ số, tránh nhận nhầm văn xuôi (`HS 2022`, `mã HS 8 số`), tóm tắt thuế suất MFN / FTA tốt nhất và Nghị định căn cứ. |

---

## Hướng dẫn chạy nhanh (CLI)

### 1. Chạy thử Offline Dry-Run (Không cần API key hay Internet)

Quét thử kho ghi chú mẫu (`sample-vault/`):

```bash
cd examples/obsidian-legal-vault
node src/cli.mjs --offline --vault sample-vault
# Hoặc xem toàn bộ báo cáo JSON:
node src/cli.mjs --offline --vault sample-vault --json
# Thoát mã lỗi 2 nếu có nghị định hết hiệu lực / cảnh báo lệch căn cứ / mã sai:
node src/cli.mjs --offline --vault sample-vault --fail-on-issues
```

### 2. Chạy thử Live Dry-Run (Xác thực thật qua DOS Legal Core, chưa sửa file Vault)

```bash
export DOS_API_KEY="dos_sk_..."
node src/cli.mjs --dry-run --vault /path/to/your-obsidian-vault --as-of 2026-07-01
```

### 3. Rà soát trực tiếp, cập nhật Obsidian Callout, Frontmatter & Báo cáo tổng hợp

```bash
export DOS_API_KEY="dos_sk_..."
node src/cli.mjs \
  --vault /path/to/your-obsidian-vault \
  --write \
  --report Legal-Audit-Report.md
```

Chạy lại nhiều lần sẽ cập nhật tại chỗ các khóa frontmatter `dos_law_*` và khối `<!-- dos-law-audit:start --> ... <!-- dos-law-audit:end -->` theo cơ chế **idempotent**, không bị lặp hoặc tự quét lại khối báo cáo đã chèn.

---

## Mẫu Obsidian Community Plugin

Thư mục bao gồm tệp cấu hình plugin chuẩn Obsidian (`manifest.json`, `versions.json`), tệp khởi chạy CommonJS `main.js` kế thừa trực tiếp lớp `Plugin` của Obsidian và lớp điều khiển không phụ thuộc thư viện ngoài (`src/obsidian-plugin.mjs` — không dùng `node:*`, tương thích cả Desktop & Mobile) với 3 lệnh:

> **Lưu ý cài đặt thủ công:** Để giữ mã nguồn 100% không dependency (không cần công cụ bundle), `main.js` tải trực tiếp `./src/obsidian-plugin.mjs` khi chạy. Hãy sao chép **toàn bộ** thư mục `examples/obsidian-legal-vault/` (gồm `main.js`, `manifest.json`, `versions.json` và thư mục `src/`) vào `<vault>/.obsidian/plugins/dos-law-citation-auditor/`. Nếu phát hành lên kho Community Plugin của Obsidian (chỉ tải `main.js`, `manifest.json`, `styles.css`), hãy gộp `main.js` và `src/` thành một tệp `main.js` duy nhất trước khi phát hành.

1. **`DOS Law: Audit active note citations`** — rà soát ghi chú đang mở và chèn/cập nhật YAML frontmatter + Obsidian callout.
2. **`DOS Law: Audit all vault notes & update report`** — quét toàn bộ ghi chú `.md` trong vault và tạo báo cáo tổng hợp `Legal-Audit-Report.md` kèm Wikilinks (`[[...]]`).
3. **`DOS Law: Insert bilingual EN/VI disclaimer callout`** — chèn hộp tuyên bố miễn trừ trách nhiệm song ngữ EN/VI.

Cấu hình chế độ xác thực trực tuyến qua **Settings → Community Plugins → DOS Legal Citation Auditor** (`PluginSettingTab`) hoặc chỉnh trực tiếp tệp `.obsidian/plugins/dos-law-citation-auditor/data.json`:

```json
{
  "offlineMode": false,
  "dosApiKey": "dos_sk_REPLACE_ME",
  "dosBaseUrl": "https://api.dos.ai/v1/law",
  "reportPath": "Legal-Audit-Report.md",
  "writeNoteCallouts": true
}
```

Toàn bộ plugin chỉ sử dụng API Markdown an toàn, **tuyệt đối không dùng `innerHTML` / `outerHTML` / `insertAdjacentHTML`**.

---

## Kiểm soát bảo mật

- **Allowlist URL nghiêm ngặt:** Chỉ cho phép `https://api.dos.ai/v1/law` (tùy chọn `beta-api.dos.ai`), liên kết tra cứu `https://luat.app/` và liên kết TTHC `https://dichvucong.gov.vn/` trên cổng mặc định 443, không chứa thông tin đăng nhập nhúng.
- **Chống SSRF & Chặn Redirect:** Chặn dải IP nội bộ RFC1918, link-local (`169.254.169.254`), metadata đám mây; dùng `redirect: "manual"` để từ chối mọi chuyển hướng `3xx`; giới hạn timeout (`15s`) và dung lượng phản hồi (`2 MiB`).
- **Chống Path Traversal & Symlink Escape trên Vault:** Từ chối `..`, ký tự NUL/điều khiển, đường dẫn tuyệt đối ngoài vault, vòng lặp symlink và symlink trỏ ra ngoài thư mục gốc của vault (kiểm tra lại ngay trước khi ghi để chống TOCTOU).
- **Ẩn bí mật (`redactSecrets`):** Tự động che `DOS_API_KEY`, `Bearer ...`, `dos_sk_...` và `whsec_...` trong log, thông báo và lỗi.
- **Ngày mặc định theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`):** Mặc định `as_of_date` theo lịch hiện tại tại `Asia/Ho_Chi_Minh` (UTC+7).
- **Làm sạch chuỗi Markdown & YAML:** Thoát các ký tự nguy hiểm từ phản hồi API trước khi ghi vào frontmatter hoặc Obsidian callout.

---

## Kiểm thử Offline

```bash
node --test test/*.test.mjs
```

---

> **Miễn trừ trách nhiệm:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Kết quả rà soát hiệu lực trích dẫn, cảnh báo nghị định hết hiệu lực, Thủ tục hành chính (TTHC) và mã HS/FTA chỉ mang tính tham khảo; luôn đối chiếu văn bản chính thức tại `https://luat.app/`, `https://dichvucong.gov.vn/` hoặc cơ quan Hải quan / luật sư, chuyên gia thuế trước khi quyết định.
