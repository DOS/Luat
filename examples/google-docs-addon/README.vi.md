# DOS.AI Pháp luật Việt Nam — Bộ khởi tạo Google Docs Apps Script Add-on

> **Tiện ích Google Docs Apps Script không phụ thuộc thư viện ngoài (zero-dependency)** (`examples/google-docs-addon/`), kế thừa kiến trúc của `examples/word-addin/` và `examples/google-sheets/` để đội ngũ Pháp chế doanh nghiệp, Nhân sự (HR) và Mua hàng (Procurement) trên Google Workspace có thể xác minh trích dẫn pháp luật, chạy Playbook rà soát hợp đồng offline và tra cứu thuế HS/FTA & thủ tục hành chính TTHC ngay trong Google Docs qua `https://api.dos.ai/v1/law`.

English guide: [README.md](./README.md)

## Tính năng chính

- **Xác minh Trích dẫn & VBHN (thẻ `Trích dẫn`)**: Đọc trực tiếp đoạn hợp đồng đang bôi đen qua `DocumentApp.getActiveDocument().getSelection()`, tự động nhận diện số hiệu văn bản QPPL, **VBHN** (*Văn bản hợp nhất*) và Canonical URI (`vn/{doc_type}/{year}/{slug}`), sau đó đối chiếu qua `POST /v1/law/citations/verify` và `POST /v1/law/effectiveness` với cảnh báo tách biệt rõ văn bản gốc đang có hiệu lực và VBHN tham khảo.
- **Playbook Pháp chế Doanh nghiệp & Gợi ý Redline song ngữ (thẻ `Playbook` + `PlaybookEngine.gs`)**: Chạy 100% offline, an toàn chống ReDoS trên 7 nhóm điều khoản trọng yếu của doanh nghiệp Tech/Game/Fintech tại Việt Nam:
  - **NDA** (nghĩa vụ hoàn trả/tiêu hủy thông tin mật)
  - **SaaS** (trách nhiệm bồi thường không giới hạn / thiệt hại gián tiếp)
  - **Cấp phép Game/Tech** (điều kiện tiên quyết Giấy phép G1/G2/G3/G4 & phê duyệt kịch bản theo Nghị định 147/2024/NĐ-CP)
  - **Thuế nhà thầu FCT** (rủi ro điều khoản gross-up / net-of-tax theo Thông tư 103/2014/TT-BTC)
  - **Bảo vệ dữ liệu cá nhân PDPA** (chuyển tiếp từ NĐ 13/2023/NĐ-CP sang Luật 91/2025/QH15 & NĐ 356/2025/NĐ-CP, hồ sơ DPIA/TIA)
  - **Sở hữu trí tuệ IP** (tách bạch Background IP và Foreground IP)
  - **Luật áp dụng & Trần phạt 8%** (Điều 301 Luật Thương mại 36/2005/QH11)
  - Hỗ trợ chèn ghi chú rà soát (đã che bí mật và kèm tuyên bố miễn trừ) trực tiếp vào tài liệu Google Docs.
- **Tra cứu Biểu thuế HS / FTA (thẻ `HS / FTA`)**: Tìm mã HS (`GET /v1/law/hs-codes`), xem chi tiết thuế suất MFN & 21 hiệp định FTA (`GET /v1/law/hs-codes/{code}` gồm `EVFTA`, `CPTPP`, `ATIGA`, `RCEP`, `UKVFTA`...) và tính toán giá vốn nhập khẩu (`POST /v1/law/hs-codes/calculate`).
- **Tra cứu Thủ tục hành chính TTHC / DVCQG (thẻ `TTHC`)**: Tìm kiếm (`GET /v1/law/procedures`) và xem chi tiết (`GET /v1/law/procedures/{codeOrSlug}`) kèm cảnh báo biến động căn cứ pháp lý (legal-basis drift) và liên kết Cổng DVCQG chính thức `https://dichvucong.gov.vn/`.

## Mô hình Bảo mật & Quyền riêng tư

- **Không phụ thuộc thư viện ngoài**: Thuần Apps Script V8 (`Code.gs`, `PlaybookEngine.gs`, `Sidebar.html`, `appsscript.json`).
- **Quyền OAuth tối thiểu (`appsscript.json`)**: Chỉ yêu cầu `documents.currentonly`, `script.container.ui` và `script.external_request` (không xin quyền đọc toàn bộ Google Drive).
- **Danh sách trắng URL nghiêm ngặt & Chặn chuyển hướng**:
  - `appsscript.json` khóa cứng `urlFetchWhitelist` vào `https://api.dos.ai/v1/law/`.
  - `Code.gs` kiểm tra `assertAllowedApiUrl_` (chỉ HTTPS `api.dos.ai/v1/law/`, cấm userinfo và `..`) và đặt `followRedirects: false`.
  - Mọi liên kết DVCQG đều đi qua `sanitizeDvcqgUrl_` (chỉ chấp nhận `https://dichvucong.gov.vn/`).
- **Giao diện Sidebar chống XSS (`Sidebar.html`)**: Tuyệt đối không dùng `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, thuộc tính `on*=` hay `javascript:` — toàn bộ DOM dựng bằng `document.createElement` + `textContent`.
- **Che giấu khóa bí mật**: `DOS_API_KEY` lưu trong `UserProperties` (hoặc `ScriptProperties` dùng chung), không bao giờ hiển thị ngược khóa gốc và tự động che (`dos_sk_[REDACTED]`, `Bearer [REDACTED]`) trong lỗi và ghi chú Google Docs.

## Cài đặt vào Google Docs

### Cách 1 — Dán trực tiếp qua Apps Script Editor (2 phút)
1. Lấy khóa API DOS.AI (`dos_sk_...`) tại [https://luat.app/api-mcp](https://luat.app/api-mcp).
2. Mở tài liệu Google Docs -> **Tiện ích mở rộng (Extensions) -> Apps Script**.
3. Trong **Cài đặt dự án (Project Settings)**, bật **Hiển thị tệp kê khai "appsscript.json"** và dán nội dung `appsscript.json`.
4. Tạo các tệp `Code.gs`, `PlaybookEngine.gs` và `Sidebar.html` từ thư mục `examples/google-docs-addon/`.
5. Lưu dự án, tải lại Google Docs và mở **Tiện ích mở rộng -> DOS.AI Pháp luật VN -> Mở trợ lý Pháp luật DOS.AI**.
6. Bấm biểu tượng bánh răng (`⚙`) trên thanh bên để lưu khóa `dos_sk_...`.

### Cách 2 — Đẩy nhanh bằng Google Workspace CLI (`clasp`)
```bash
cd examples/google-docs-addon
clasp create --type docs --title "DOS.AI Vietnam Law Add-on"
clasp push
```

## Kiểm thử Offline (Node 22+)

```bash
node --test examples/google-docs-addon/test/*.test.mjs
```

## Tuyên bố miễn trừ trách nhiệm

> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.
