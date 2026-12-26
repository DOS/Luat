# Mẫu Bitbucket Pipelines (`workflows/bitbucket-pipelines`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · [Danh mục Workflows](../README.vi.md) · [Tài liệu chính](../../README.vi.md)

Bộ mẫu **Bitbucket Pipelines** không phụ thuộc thư viện bên thứ ba kèm bộ chạy Node.js 20+ ESM (`scripts/bitbucket-legal-gate.mjs`) xuất báo cáo **Bitbucket Code Insights** JSON (`report` + `annotations`), kết nối trực tiếp tới DOS Legal Core REST API ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp), phiên bản CLI tham chiếu `@dos.ai/law@0.52.0`, ảnh Docker cố định `node:22-alpine`).

---

## Các tệp mẫu đi kèm

| Tệp | Pipeline / Mục đích | Báo cáo đầu ra |
| --- | --- | --- |
| [`bitbucket-pipelines.yml`](./bitbucket-pipelines.yml) | Cổng kiểm soát song song trên Pull Request (`legal-citation-audit` + `vendor-risk-gate`), kiểm tra nhánh `main` và các pipeline `custom` bao gồm `legal-watch-digest` cho lịch định kỳ Bitbucket Pipeline Schedules. | `bb-code-insights-*.json` + tóm tắt Markdown |
| [`scripts/bitbucket-legal-gate.mjs`](./scripts/bitbucket-legal-gate.mjs) | Bộ chạy Node.js 20+ ESM độc lập không phụ thuộc ngoài hỗ trợ `--mode citation\|vendor-risk\|digest`, `--offline`, `--as-of`, `--fail-on-issues`, `--output-insights`, `--output-summary`. | Bitbucket Code Insights JSON (`report` + `annotations`) + tóm tắt Markdown |
| [`samples/compliance-policy.md`](./samples/compliance-policy.md) | Dữ liệu mẫu offline gồm Canonical ELI/AKN URI (`vn/...`), nghị định `#545` `01/2021/NĐ-CP` → `168/2025/NĐ-CP`, mã TTHC DVCQG (`1.001193`, `1.004602`, `2.002043`) và mã HS/FTA. | Dùng cho kiểm thử `--offline` |
| [`samples/vendors.csv`](./samples/vendors.csv) | Danh sách mẫu nhà cung cấp/hóa đơn MST minh họa quyết định `PASS`, `WARN` và chặn fail-closed `HOLD`. | Dùng cho kiểm thử `--offline` |

---

## Hướng dẫn thiết lập nhanh

1. Sao chép thư mục `workflows/bitbucket-pipelines/` vào kho Bitbucket của bạn và sao chép `workflows/bitbucket-pipelines/bitbucket-pipelines.yml` ra thư mục gốc kho mã nguồn.
2. Thêm khóa API thống nhất của DOS.AI (`dos_sk_...` lấy tại [app.dos.ai](https://app.dos.ai)) trong **Repository settings → Pipelines → Repository variables**:
   - **Name:** `DOS_API_KEY`
   - **Secured:** **BẬT (ON)** (tuyệt đối không lưu khóa trong `bitbucket-pipelines.yml` hoặc in `$DOS_API_KEY` ra log).
3. Kiểm thử nhanh ở chế độ offline tất định (dữ liệu mẫu `#545`, không gọi mạng):
   ```bash
   node workflows/bitbucket-pipelines/scripts/bitbucket-legal-gate.mjs \
     --mode citation --offline \
     --paths workflows/bitbucket-pipelines/samples/compliance-policy.md \
     --output-insights bb-code-insights-citation.json \
     --output-summary legal-citation-summary.md
   ```
4. Với kho nội bộ/sản xuất, đặt biến `DOS_REQUIRE_LIVE=true` để pipeline tự động chặn (fail closed) nếu thiếu `DOS_API_KEY`.
5. Để theo dõi văn bản định kỳ hàng tuần, gắn **Bitbucket Pipeline Schedule** (ví dụ Thứ Hai `01:00 UTC` = `08:00 Asia/Ho_Chi_Minh`) vào pipeline `custom: legal-watch-digest`.
6. Có thể đẩy tệp `report` và `annotations` lên Bitbucket Cloud Code Insights REST API chính thức (`https://api.bitbucket.org/2.0/repositories/{workspace}/{repo_slug}/commit/{commit}/reports/{reportId}`).

---

## Kiểm soát bảo mật & vệ sinh hợp đồng

- **Cố định phiên bản:** `node:22-alpine`, `@dos.ai/law@0.52.0`, không cài gói bên thứ ba (`dependencies: {}`).
- **Danh sách URL cho phép & chống SSRF fail-closed:** Chỉ cho phép `https://api.dos.ai/v1/law` (và `https://beta-api.dos.ai/v1/law`) cổng HTTPS 443 mặc định; liên kết DVCQG cố định tại `https://dichvucong.gov.vn/`; liên kết cổng tra cứu cố định tại `https://luat.app/`; `redirect: "manual"` chặn mọi phản hồi 3xx; giới hạn kích thước phản hồi tối đa 2 MiB.
- **Chống vượt thư mục & symlink:** Toàn bộ tệp đầu vào, glob và tệp báo cáo đầu ra được xác thực từng phân đoạn bên trong thư mục workspace.
- **Ẩn bí mật đệ quy:** Tự động che `DOS_API_KEY`, token `Bearer`, `whsec_`, token Bitbucket/Atlassian (`ATBB...`, `x-token-auth:...`) trong toàn bộ báo cáo, chú thích, tóm tắt và lỗi.
- **Múi giờ Việt Nam mặc định:** `--as-of` mặc định theo ngày hiện tại múi giờ `Asia/Ho_Chi_Minh` (UTC+7).

---

## Lưu ý miễn trừ trách nhiệm / Disclaimer

> **Tiếng Việt:** Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Kết quả rà soát hiệu lực trích dẫn pháp luật Việt Nam, cảnh báo nghị định hết hiệu lực (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), Thủ tục hành chính (TTHC), thuế suất HS/FTA và cảnh báo rủi ro MST nhà cung cấp/hóa đơn điện tử chỉ mang tính tham khảo; vui lòng đối chiếu trực tiếp tại [`https://luat.app/`](https://luat.app/) và [`https://dichvucong.gov.vn/`](https://dichvucong.gov.vn/) cũng như tham vấn luật sư hoặc chuyên gia thuế trước khi quyết định.
>
> **English:** Not legal advice, not tax advice, and not professional advice. Citation effectiveness, superseded-decree alerts, DVCQG Administrative Procedures (TTHC), HS/FTA tariff rates, and vendor/e-invoice MST risk results are informational only; verify against official sources on [`https://luat.app/`](https://luat.app/) and [`https://dichvucong.gov.vn/`](https://dichvucong.gov.vn/) and consult qualified counsel.
