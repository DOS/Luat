# DOS.AI Pháp luật Việt Nam & Án lệ — Extension cho VS Code & Cursor

> Extension **không phụ thuộc thư viện bên thứ ba (zero-dependency)** (`v0.55.0`, Apache-2.0) cho VS Code / Cursor / Windsurf với đầy đủ **22 công cụ MCP 2025-03-26** (`https://api.dos.ai/mcp/law`) và **37 API REST v1** (`https://api.dos.ai/v1/law`), **Án lệ TANDTC**, Thủ tục hành chính DVCQG (**TTHC `#545`**), tra cứu **mã HS & 21 biểu thuế FTA**, Hover xem trước Canonical ELI/AKN URI và chẩn đoán + sửa nhanh (Quick Fix) tuân thủ **4 lĩnh vực doanh nghiệp Việt Nam**.

English guide: [README.md](./README.md)

> **Lưu ý miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý, không phải tư vấn y tế, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Các chẩn đoán tự động của DOS.AI về pháp luật Việt Nam, mã HS/thuế suất FTA, cảnh báo căn cứ thủ tục hành chính DVCQG (TTHC) và kiểm tra tuân thủ 4 lĩnh vực (Bất động sản, FinTech/AML, Y tế/Mỹ phẩm/TPBVSK, Thuế TMĐT) chỉ mang tính tham khảo. **Văn bản hợp nhất (VBHN)** chỉ là tài liệu biên tập tham khảo, không có hiệu lực thi hành độc lập thay thế văn bản gốc. Luôn đối chiếu văn bản quy phạm pháp luật chính thức tại [https://luat.app/](https://luat.app/) và [https://dichvucong.gov.vn/](https://dichvucong.gov.vn/), đồng thời tham vấn luật sư, bác sĩ/dược sĩ hoặc chuyên gia thuế có thẩm quyền trước khi quyết định.
>
> **Disclaimer (EN):** Not legal advice, not medical advice, not tax advice, and not professional advice. Informational reference only; consolidated texts (VBHN) are non-operative editorial references.

## Tính năng chính

### 1. Đầy đủ 22 công cụ MCP 2025-03-26 & 37 thao tác REST v1

- **Cổng MCP Streamable HTTP:** `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`)
- **Cổng REST API v1:** `https://api.dos.ai/v1/law` (đầy đủ 37 thao tác khớp `docs/openapi-v1.yaml` trên `createDosLawClient()`)
- **Mẫu cấu hình MCP có sẵn cho VS Code & Cursor:**
  - VS Code: [`mcp/vscode.mcp.json`](./mcp/vscode.mcp.json) (sao chép vào `.vscode/mcp.json`)
  - Cursor: [`mcp/cursor.mcp.json`](./mcp/cursor.mcp.json) (sao chép vào `.cursor/mcp.json`)
  - Lệnh hỗ trợ sinh & kiểm tra cấu hình MCP: `dosLaw.configureMcp` & `dosLaw.invokeMcpTool`
- **Toàn bộ 22 công cụ MCP chuẩn:**
  - Tra cứu văn bản & theo thời điểm: `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`
  - Xác minh trích dẫn, nghĩa vụ & tác động pháp lý: `verify_citation`, `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`
  - Án lệ TANDTC & Biểu mẫu pháp lý: `search_precedents`, `get_precedent`, `search_templates`, `get_template`
  - Rủi ro doanh nghiệp & hóa đơn nhà cung cấp: `check_business_risk`, `check_invoice_vendor_risk`
  - Mã HS & 21 biểu thuế FTA Việt Nam: `search_hs_codes`, `get_hs_tariff`
  - Thủ tục hành chính DVCQG (TTHC): `search_procedures`, `get_procedure`
  - Sàng lọc thuế 2026–2027 (NĐ 141, NĐ 441 & VAT 2027): `screen_decree_141`, `screen_decree_441`, `check_vat_2027`, `check_pit_bhxh_2026`

### 2. Lệnh trong Command Palette & Lệnh Runtime

**6 lệnh khai báo trong Command Palette (`package.json` `contributes.commands`):**

- `dosLaw.searchLaws` — Tra cứu pháp luật Việt Nam theo thời điểm (`POST /v1/law/search`), tách biệt văn bản quy phạm đang thi hành với **Văn bản hợp nhất (VBHN)** và xử lý đóng an toàn (`fail-closed`) khi `insufficient_evidence`.
- `dosLaw.searchPrecedents` — Tra cứu & xem chi tiết **Án lệ TANDTC** (`GET /v1/law/case-law`, `GET /v1/law/case-law/{slug}`), xác thực nghiêm ngặt nguồn `https://anle.toaan.gov.vn/`.
- `dosLaw.verifySelection` — Xác minh đoạn trích dẫn pháp lý đang chọn (`POST /v1/law/citations/verify`) và hiển thị gạch chân chẩn đoán theo từng vùng chọn.
- `dosLaw.checkEffectiveness` — Kiểm tra hiệu lực văn bản/điều khoản tại một ngày cụ thể (`POST /v1/law/effectiveness`).
- `dosLaw.lookupHsTariff` — Tra cứu & tính thuế nhập khẩu/FTA cho **21 chế độ thuế suất** (`MFN`, `NORMAL`, `EXPORT`, `VAT`, `SCT`, `ATIGA`, `ACFTA`, `AJCEP`, `VJEPA`, `AKFTA`, `AANZFTA`, `AIFTA`, `VKFTA`, `VCFTA`, `VN_EAEU`, `CPTPP`, `EVFTA`, `UKVFTA`, `RCEP`, `AHKFTA`, `VIFTA`).
- `dosLaw.lookupProcedure` — Tra cứu Thủ tục hành chính DVCQG (**TTHC**) và cảnh báo căn cứ pháp lý hết hiệu lực, chỉ chấp nhận liên kết `https://dichvucong.gov.vn/`.

**Lệnh runtime đăng ký khi kích hoạt (cho phím tắt / gọi API lập trình):** `dosLaw.configureMcp`, `dosLaw.invokeMcpTool` và `dosLaw.auditVerticalCompliance`.

### 3. Mã TTHC DVCQG chuẩn `#545` & Hover xem trước

Rê chuột vào Canonical ELI/AKN URI, mã HS 8 số, mã TTHC DVCQG hoặc văn bản hết hiệu lực trong tệp `markdown`, `plaintext`, `typescript`, `javascript`, `json`, `yaml`:

| Mã TTHC DVCQG chuẩn | Tên thủ tục hành chính chính thức | Cảnh báo `#545` |
| --- | --- | --- |
| `2.002043` | Đăng ký thành lập công ty cổ phần | Cảnh báo Nghị định `01/2021/NĐ-CP` hết hiệu lực -> thay bằng `168/2025/NĐ-CP` (`2025-07-01`) |
| `1.001193` | Đăng ký khai sinh | Mã chuẩn Bộ Tư pháp / DVCQG |
| `1.004602` | Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế | Mã chuẩn Bộ VHTTDL / DVCQG |

### 4. Chẩn đoán ngoại tuyến & Sửa nhanh (Quick Fix) cho Văn bản hết hiệu lực, VBHN & 4 lĩnh vực

- **Văn bản hết hiệu lực (kiểm tra theo `as_of_date`):**
  - `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (từ `2025-07-01`, `#545`)
  - `45/2013/QH13` -> `31/2024/QH15` (Luật Đất đai, từ `2024-08-01`)
  - `65/2014/QH13` -> `27/2023/QH15` (Luật Nhà ở, từ `2024-08-01`)
  - `66/2014/QH13` -> `29/2023/QH15` (Luật Kinh doanh BĐS, từ `2024-08-01`)
  - `101/2012/NĐ-CP` -> `52/2024/NĐ-CP` (Thanh toán không dùng tiền mặt, từ `2024-07-01`)
  - `58/2014/QH13` -> `41/2024/QH15` (Luật BHXH, từ `2025-07-01`)
  - `38/2019/QH14` -> `108/2025/QH15` (Luật Quản lý thuế, từ `2026-07-01`)
  - `117/2025/NĐ-CP`, `126/2020/NĐ-CP`, `91/2022/NĐ-CP` -> `252/2026/NĐ-CP` (Nghị định hướng dẫn Luật Quản lý thuế, Điều 74(3), từ `2026-07-01`; lưu ý Điều 44(2)(b) áp dụng mức cao nhất cho giao dịch TMĐT chưa phân loại & Điều 24(2) hạn tạm nộp thuế TNDN quý ngày cuối tháng `07-31`/`10-31`/`01-31`)
  - `52/2013/NĐ-CP`, `85/2021/NĐ-CP` -> `122/2025/QH15` & `248/2026/NĐ-CP` (Luật & Nghị định TMĐT, từ `2026-07-01`, trừ chuyển tiếp Điều 53 đến `2027-06-30` cho sàn đã xác nhận/đăng ký trước `2026-07-01`; trước `2026-07-01` giữ nguyên hiệu lực `117/2025`, `126/2020`, `91/2022`, `52/2013`, `85/2021`)
- **Cảnh báo VBHN:** Gắn cảnh báo cho cả URI `vn/vbhn/...` và trích dẫn dạng `XX/VBHN-...` (tài liệu hợp nhất không có hiệu lực thi hành độc lập).
- **Lĩnh vực 1 — Bất động sản (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15`):** Cảnh báo đặt cọc nhà ở hình thành trong tương lai vượt trần `5%` (Điều 23(5) Luật `29/2023/QH15`) và thanh toán tiền mặt tại doanh nghiệp kinh doanh BĐS (Điều 48 Luật `29/2023/QH15`).
- **Lĩnh vực 2 — FinTech / Phòng chống rửa tiền (`14/2022/QH15`, `11/2023/QĐ-TTg`, `52/2024/NĐ-CP`, `2345/QĐ-NHNN`, `17/2024/TT-NHNN`, `50/2024/TT-NHNN`):** Cảnh báo ngưỡng báo cáo giao dịch giá trị lớn cũ `300 triệu đồng` / thiếu ngưỡng `400 triệu đồng` (LVR/STR) và thiếu xác thực sinh trắc học cho giao dịch `> 10 triệu đồng/lần` hoặc `> 20 triệu đồng/ngày`.
- **Lĩnh vực 3 — Y tế / Mỹ phẩm / Thực phẩm bảo vệ sức khỏe (`06/2011/TT-BYT`, `15/2018/NĐ-CP`, `16/2012/QH13`, `98/2021/NĐ-CP`):** Cảnh báo nội dung quảng cáo gây hiểu nhầm có tác dụng chữa bệnh như thuốc và thiếu câu khuyến cáo bắt buộc theo Điều 27 Nghị định `15/2018/NĐ-CP` (`"Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh"`).
- **Lĩnh vực 4 — Thuế Sàn TMĐT & GTGT (`252/2026/NĐ-CP`, `248/2026/NĐ-CP`, `122/2025/QH15` từ `2026-07-01`; `117/2025/NĐ-CP` trước `2026-07-01`; `48/2024/QH15`, `181/2025/NĐ-CP`):** Cảnh báo sàn TMĐT có chức năng thanh toán không khấu trừ thuế GTGT/TNCN (loại trừ sàn không có chức năng thanh toán; hàng hóa `1%` GTGT + `0,5%/1%` TNCN; dịch vụ `5%` GTGT + `2%/5%` TNCN; vận tải/dịch vụ gắn hàng hóa `3%` GTGT + `1,5%/2%` TNCN; giao dịch chưa phân loại áp dụng mức cao nhất theo Điều 44(2)(b) NĐ `252/2026/NĐ-CP`), hạn tạm nộp TNDN quý ngày cuối tháng (`07-31`/`10-31`/`01-31`) theo Điều 24(2) và ngưỡng thanh toán không dùng tiền mặt cũ `20.000.000 đồng` (hiện là `5.000.000 đồng`).

## Bảo mật & Quản lý khóa API

- **Chỉ dùng SecretStorage:** Khóa API DOS.AI chỉ được lưu trong VS Code `SecretStorage` (`dosLaw.apiKey`) qua hộp nhập mật khẩu; không bao giờ lưu trong `settings.json`.
- **Chống SSRF & cô lập workspace:** Cả `dosLaw.baseUrl` và `dosLaw.mcpUrl` đều có phạm vi ứng dụng (`"scope": "application"`), bỏ qua ghi đè từ `.vscode/settings.json` của workspace, chỉ chấp nhận HTTPS `api.dos.ai` / `beta-api.dos.ai` hoặc loopback cục bộ và đặt `redirect: "error"`.
- **Tự động che bí mật & đóng an toàn (fail-closed):** Toàn bộ nhật ký và chẩn đoán đi qua `redactSecrets()`; tự động xóa khóa bị từ chối HTTP 401; chặn tham số định danh tenant phía máy chủ.
- **Không cần `node_modules`:** Thuần ESM trên Node.js 20+.

## Cấu hình

| Thiết lập | Mặc định | Phạm vi | Mô tả |
| --- | --- | --- | --- |
| `dosLaw.baseUrl` | `https://api.dos.ai/v1/law` | `application` | URL gốc của DOS Legal Public API v1 (HTTPS hoặc loopback). |
| `dosLaw.mcpUrl` | `https://api.dos.ai/mcp/law` | `application` | Cổng Streamable HTTP MCP 2025-03-26 (22 công cụ). |
| `dosLaw.enableVerticalDiagnostics` | `true` | `resource` | Bật chẩn đoán & Quick Fix ngoại tuyến cho văn bản hết hiệu lực, VBHN và 4 lĩnh vực VN. |

## Chạy bộ kiểm thử ngoại tuyến (Offline)

```bash
node --test examples/vscode-extension/test/extension.test.mjs
node --test tests/vscode-extension-parity.test.mjs
```

Bộ kiểm thử chạy 100% ngoại tuyến bằng mock host VS Code và máy chủ HTTP loopback cục bộ (`127.0.0.1`).
