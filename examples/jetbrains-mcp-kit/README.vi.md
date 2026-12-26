# Bộ Khởi Tạo MCP & Rà Soát Trích Dẫn Pháp Lý Cho JetBrains IDEs (`examples/jetbrains-mcp-kit/`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Bộ khởi tạo **không phụ thuộc thư viện bên thứ ba** (`Node.js >= 20`, v`0.55.0`) dành cho **JetBrains IDEs (IntelliJ IDEA, WebStorm, PyCharm, GoLand, Rider, PhpStorm, CLion, RustRover)**, bao gồm:

1. **Cấu hình JSON MCP cho JetBrains AI Assistant / Junie** ([`jetbrains/mcp.json`](./jetbrains/mcp.json)) cố định về `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`), hỗ trợ đầy đủ **22 công cụ MCP pháp luật Việt Nam**.
2. **External Tools XML** ([`jetbrains/external-tools/DOS_Law_Tools.xml`](./jetbrains/external-tools/DOS_Law_Tools.xml)) kết hợp **CLI Node.js rà soát trích dẫn / mã HS / mã TTHC theo tệp** ([`src/audit-file.mjs`](./src/audit-file.mjs)) có liên kết nhấp trực tiếp `$FILE_PATH$:$LINE$:$COLUMN$` trong cửa sổ Run của JetBrains.
3. **Live Templates XML** ([`jetbrains/live-templates/DOS_Law_Vietnamese_ELI.xml`](./jetbrains/live-templates/DOS_Law_Vietnamese_ELI.xml)) giúp gõ nhanh Canonical ELI/AKN URI (`vn/...`), liên kết `https://luat.app/`, mã TTHC DVCQG, mã HS và tuyên bố miễn trừ song ngữ.

Xây dựng hoàn toàn bằng API có sẵn của Node.js (`fetch`, `node:fs`, `node:path`, `node:http`, `node:test`) — **0 dependency bên ngoài**.

---

## 1. Cài Đặt MCP Cho JetBrains AI Assistant / Junie (Đủ 22 Công Cụ)

Dán hoặc hợp nhất tệp [`jetbrains/mcp.json`](./jetbrains/mcp.json) tại **Settings → Tools → AI Assistant → Model Context Protocol (MCP)** (hoặc `~/.jetbrains/mcp/mcp.json`), sau đó thiết lập biến môi trường `DOS_API_KEY` (tuyệt đối không ghi cứng khóa `dos_sk_...` vào tệp cấu hình):

```json
{
  "mcpServers": {
    "dos-law": {
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
```

### Danh Mục Đủ 22 Công Cụ MCP (`https://api.dos.ai/mcp/law`)

| Nhóm công cụ | Tên công cụ MCP |
| --- | --- |
| Tra cứu văn bản & Hiệu lực theo thời điểm (8) | `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic` |
| Xác minh trích dẫn, Nghĩa vụ tuân thủ & Tác động (4) | `verify_citation`, `check_obligations`, `subscribe_changes`, `assess_regulatory_impact` |
| Án lệ TANDTC & Biểu mẫu pháp lý (4) | `search_precedents`, `get_precedent`, `search_templates`, `get_template` |
| Rủi ro doanh nghiệp & Hóa đơn điện tử (2) | `check_business_risk`, `check_invoice_vendor_risk` |
| Mã HS & Biểu thuế FTA Việt Nam (2) | `search_hs_codes`, `get_hs_tariff` |
| Thủ tục hành chính DVCQG / TTHC (2) | `search_procedures`, `get_procedure` |
| Sàng lọc thuế 2026–2027 & VAT 2027 (3) | `screen_decree_141`, `screen_decree_441`, `check_vat_2027`, `check_pit_bhxh_2026` |

---

## 2. JetBrains External Tools & CLI Rà Soát Tệp Trích Dẫn / HS / TTHC

### Nhập External Tools XML

1. Khai báo một **Path Variable** trong JetBrains để External Tools hoạt động trên **mọi** dự án (không phụ thuộc thư mục gốc `DOS/Luat`):
   - Mở **Settings → Appearance & Behavior → Path Variables** → **+ Add**
   - Name: `DOS_LAW_KIT_DIR`
   - Value: đường dẫn tuyệt đối tới thư mục `examples/jetbrains-mcp-kit` trên máy của bạn (ví dụ `/Users/you/Projects/Luat/examples/jetbrains-mcp-kit`).
2. Sao chép [`jetbrains/external-tools/DOS_Law_Tools.xml`](./jetbrains/external-tools/DOS_Law_Tools.xml) vào thư mục cấu hình của JetBrains IDE rồi khởi động lại (hoặc tải lại trong **Settings → Tools → External Tools**):

- **macOS:** `~/Library/Application Support/JetBrains/<IDE><Version>/tools/DOS_Law_Tools.xml`
- **Linux:** `~/.config/JetBrains/<IDE><Version>/tools/DOS_Law_Tools.xml`
- **Windows:** `%APPDATA%\JetBrains\<IDE><Version>\tools\DOS_Law_Tools.xml`

Nhấp chuột phải vào bất kỳ tệp Markdown, TypeScript, Java, Kotlin, Python, Go, YAML hoặc văn bản nào đang mở → **External Tools → DOS.AI Vietnamese Law**:

- **`DOS Law: Audit Current File (Live)`** — xác thực trực tuyến qua `https://api.dos.ai/v1/law` bằng biến môi trường `DOS_API_KEY`.
- **`DOS Law: Audit Current File (Offline Dry-Run)`** — kiểm tra cú pháp và bộ dữ liệu mẫu `#545` hoàn toàn offline (không gọi mạng).
- **`DOS Law: Audit Current File (Point-in-Time)`** — hỏi mốc ngày `YYYY-MM-DD` (`$Prompt$`) để kiểm tra hiệu lực theo thời điểm.
- **`DOS Law: Audit Current File (JSON Report)`** — xuất báo cáo JSON có cấu trúc.

Mỗi phát hiện được in theo định dạng `<filePath>:<line>:<column> [SEVERITY] [STATUS] ...`, khớp với bộ lọc `$FILE_PATH$:$LINE$:$COLUMN$` để nhấp trực tiếp tới đúng dòng và cột trong trình soạn thảo.

### Endpoint REST Chuẩn Trong `src/audit-file.mjs`

| Loại trích dẫn phát hiện | Endpoint DOS Legal Core REST v1 | Hành vi rà soát |
| --- | --- | --- |
| Canonical ELI/AKN URI (`vn/...`) & liên kết `https://luat.app/` | `POST /v1/law/effectiveness` | Kiểm tra hiệu lực tại mốc ngày (`effective`, `amended`, `expired`, `not_yet_effective`), cảnh báo nghị định bị thay thế (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), ghi chú Văn bản hợp nhất (VBHN), kiểm tra cú pháp phân cấp và nguồn `https://luat.app/`. |
| Mã TTHC DVCQG (`1.001193`, `1.004602`, `2.002043`) | `GET /v1/law/procedures/{code}` | Xác thực định dạng mã trước khi gọi HTTP, cảnh báo lệch căn cứ pháp lý (`expired`, `amended`...) và kiểm tra chặt URL `https://dichvucong.gov.vn/`. |
| Mã HS Việt Nam (nhãn văn bản & bảng cột `Mã HS` / `HS Code`) | `GET /v1/law/hs-codes/{code}` | Chuẩn hóa mã HS 2/4/6/8 chữ số, tránh nhận nhầm văn xuôi (`HS 2022`, `mã HS 8 chữ số`), tóm tắt thuế suất MFN và FTA tốt nhất. |

### Hướng Dẫn Chạy Nhanh CLI

```bash
cd examples/jetbrains-mcp-kit

# 1. Chạy thử offline trên tệp mẫu Markdown & TypeScript (không cần API key hay Internet)
node src/audit-file.mjs --offline --file samples/compliance-notes.md
node src/audit-file.mjs --offline --file samples/invoice-validator.ts

# 2. Xuất JSON hoặc thoát mã lỗi 2 nếu có nghị định hết hiệu lực / cảnh báo lệch căn cứ / mã sai
node src/audit-file.mjs --offline --file samples/compliance-notes.md --json
node src/audit-file.mjs --offline --file samples/compliance-notes.md --fail-on-issues

# 3. Kiểm tra hợp lệ các tệp cấu hình JetBrains MCP JSON, External Tools XML & Live Templates XML
node src/audit-file.mjs --check-config

# 4. Xác thực trực tuyến qua https://api.dos.ai/v1/law
export DOS_API_KEY="dos_sk_..."
node src/audit-file.mjs --workspace /path/to/your-project --file /path/to/your-project/docs/compliance.md --as-of 2026-07-01
```

---

## 3. JetBrains Live Templates Cho Canonical ELI/AKN URI Pháp Luật Việt Nam

Sao chép [`jetbrains/live-templates/DOS_Law_Vietnamese_ELI.xml`](./jetbrains/live-templates/DOS_Law_Vietnamese_ELI.xml) vào thư mục `templates/` của JetBrains IDE, sau đó gõ mã viết tắt và nhấn `Tab`:

| Viết tắt | Mẫu mở rộng | Mục đích |
| --- | --- | --- |
| `vnlaw` | `vn/luat/$YEAR$/$NUMBER$-$YEAR$-qh$TERM$` | Luật Quốc hội (ví dụ `vn/luat/2020/59-2020-qh14`) |
| `vnbl` | `vn/bl/$YEAR$/$NUMBER$-$YEAR$-qh$TERM$/art-$ARTICLE$` | Điều khoản Bộ luật (ví dụ `vn/bl/2019/45-2019-qh14/art-20`) |
| `vnnd` | `vn/nd/$YEAR$/$NUMBER$-nd-cp` | Nghị định Chính phủ (mặc định `vn/nd/2025/168-nd-cp`) |
| `vnndart` | `vn/nd/$YEAR$/$NUMBER$-nd-cp/art-$ARTICLE$` | Điều khoản Nghị định |
| `vnndcl` | `vn/nd/$YEAR$/$NUMBER$-nd-cp/art-$ARTICLE$/cl-$CLAUSE$` | Khoản trong Điều Nghị định |
| `vntt` | `vn/tt/$YEAR$/$NUMBER$-$YEAR$-tt-$ISSUER$` | Thông tư (ví dụ `vn/tt/2021/78-2021-tt-btc`) |
| `vnqd` | `vn/qd/$YEAR$/$NUMBER$-$YEAR$-qd-$ISSUER$` | Quyết định (ví dụ `vn/qd/2025/15-2025-qd-ubnd`) |
| `vnnq` | `vn/nq/$YEAR$/$NUMBER$-$YEAR$-$ISSUER$` | Nghị quyết (ví dụ `vn/nq/2025/198-2025-qh15` hoặc `nq-hdnd`) |
| `vnvbhn` | `vn/vbhn/$YEAR$/$NUMBER$-vbhn-$ISSUER$` | Văn bản hợp nhất (chỉ mang tính tham khảo hợp nhất, ví dụ `vn/vbhn/2026/03-vbhn-btc`) |
| `vnluaturl` | `https://luat.app/law/vn/$DOC_TYPE$/$YEAR$/$SLUG$` | Liên kết tra cứu chính thức trên Luat.app |
| `vntthc` | `Mã TTHC: $CODE$ (https://dichvucong.gov.vn/...?ma_thu_tuc=$CODE$)` | Trích dẫn mã TTHC DVCQG (mặc định `1.001193`) |
| `vnhs` | `HS Code: $HS_CODE$ ($REGIME$)` | Trích dẫn mã HS 8 chữ số Việt Nam (mặc định `8471.30.20`) |
| `vndisclaimer` | Tuyên bố miễn trừ song ngữ EN/VI | Miễn trừ không phải tư vấn pháp lý/thuế/chuyên môn |

---

## 4. Kiểm Soát Bảo Mật

- **Allowlist URL nghiêm ngặt:** Cố định DOS Legal Core tại `https://api.dos.ai` (tùy chọn `beta-api.dos.ai`) cổng 443, liên kết Luat.app tại `https://luat.app/` và liên kết TTHC tại `https://dichvucong.gov.vn/`.
- **Chống SSRF & Chặn Redirect:** Chặn dải IP nội bộ RFC1918, link-local (`169.254.169.254`), metadata đám mây, IPv6 ULA/v4-mapped và IP dạng số nguyên/hex; cấu hình `redirect: "manual"` để từ chối mọi phản hồi `3xx` / opaque redirect; giới hạn timeout `15s` và dung lượng phản hồi `2 MiB`.
- **Chống Path Traversal & Symlink Escape trên CLI:** Khóa chặt `--file` trong phạm vi `--workspace` (mặc định `cwd`), chặn `..`, ký tự NUL/điều khiển, đường dẫn tuyệt đối ngoài workspace, symlink trỏ ra ngoài / symlink hỏng, tệp nhị phân không phải UTF-8 và tệp > `2 MiB`.
- **Ẩn bí mật (`redactSecrets`):** Tự động che `DOS_API_KEY`, `Bearer ...`, `dos_sk_...` và `whsec_...` trên mọi log và thông báo lỗi.
- **Ngày mặc định theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`):** Mặc định `--as-of` theo lịch hiện tại tại `Asia/Ho_Chi_Minh` (UTC+7).

---

## 5. Kiểm Thử Offline

```bash
node --test test/*.test.mjs
```

---

> **Miễn trừ trách nhiệm:** Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Kết quả rà soát hiệu lực trích dẫn, cảnh báo nghị định hết hiệu lực, Thủ tục hành chính (TTHC) và mã HS/FTA chỉ mang tính tham khảo; luôn đối chiếu văn bản quy phạm pháp luật chính thức tại `https://luat.app/`, `https://dichvucong.gov.vn/` hoặc cơ quan Hải quan / luật sư, chuyên gia thuế trước khi quyết định.
