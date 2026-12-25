# Mẫu GitLab CI (`workflows/gitlab-ci`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · [Danh mục Workflows](../README.vi.md) · [Tài liệu chính](../../README.vi.md)

Bộ mẫu **GitLab CI** tái sử dụng (GitLab.com & Self-Hosted) không phụ thuộc thư viện bên thứ ba kèm bộ chạy Node.js 20+ ESM (`scripts/gitlab-legal-gate.mjs`) kết nối trực tiếp tới DOS Legal Core REST API ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp), phiên bản CLI tham chiếu `@dos.ai/law@0.48.0`, ảnh Docker cố định `node:22-alpine`).

---

## Các tệp mẫu đi kèm

| Tệp | Chế độ / Mục đích | Báo cáo đầu ra |
| --- | --- | --- |
| [`legal-citation-audit.yml`](./legal-citation-audit.yml) | Rà soát Canonical ELI/AKN URI pháp luật Việt Nam (`vn/...`), phát hiện nghị định hết hiệu lực (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), mã TTHC DVCQG (`1.001193`, `1.004602`, `2.002043`) và mã HS/FTA trên Merge Request. | `gl-code-quality-report.json` (`artifacts.reports.codequality`) + `legal-citation-summary.md` |
| [`vendor-risk-gate.yml`](./vendor-risk-gate.yml) | Cổng kiểm soát rủi ro MST nhà cung cấp & hóa đơn điện tử fail-closed (`HOLD`/`WARN`/`PASS`) qua `POST /v1/law/risk/lookup` và `POST /v1/law/risk/invoice-check`, kèm kiểm tra HS/TTHC tùy chọn. | `gl-vendor-risk-codequality.json` (`artifacts.reports.codequality`) + `vendor-risk-summary.md` |
| [`legal-watch-digest.yml`](./legal-watch-digest.yml) | Tổng hợp Legal Watch định kỳ theo dõi thay đổi hiệu lực Canonical URI và cảnh báo lệch căn cứ pháp lý TTHC trên DVCQG. | `gl-legal-watch-codequality.json` + `legal-watch-digest.md` + `legal-watch-digest.json` |
| [`.gitlab-ci.example.yml`](./.gitlab-ci.example.yml) | Mẫu `.gitlab-ci.yml` khởi đầu minh họa cách `include:` cả ba mẫu tái sử dụng. | Toàn bộ báo cáo trên |
| [`scripts/gitlab-legal-gate.mjs`](./scripts/gitlab-legal-gate.mjs) | Bộ chạy Node.js 20+ ESM độc lập không phụ thuộc ngoài (`--mode citation\|vendor-risk\|digest`, `--offline`, `--as-of`, `--fail-on-issues`, `--output-codequality`, `--output-summary`). | JSON GitLab CodeQuality + tóm tắt Markdown MR |

---

## Hướng dẫn thiết lập nhanh

1. Sao chép thư mục `workflows/gitlab-ci/` vào kho GitLab của bạn và sao chép `.gitlab-ci.example.yml` thành `.gitlab-ci.yml` ở thư mục gốc (hoặc dùng `include: project:` / `include: local:`).
2. Thêm khóa API thống nhất của DOS.AI (`dos_sk_...` lấy tại [app.dos.ai](https://app.dos.ai)) trong **Settings → CI/CD → Variables**:
   - **Key:** `DOS_API_KEY`
   - **Tùy chọn bảo mật:** Bật **Masked** và **Protected** (tuyệt đối không lưu khóa trong `.gitlab-ci.yml` hoặc in `$DOS_API_KEY` ra log).
3. Kiểm thử nhanh ở chế độ offline tất định (dữ liệu mẫu `#545`, không gọi mạng):
   ```bash
   node workflows/gitlab-ci/scripts/gitlab-legal-gate.mjs \
     --mode citation --offline \
     --paths workflows/gitlab-ci/samples/compliance-policy.md \
     --output-codequality gl-code-quality-report.json \
     --output-summary legal-citation-summary.md
   ```
4. Với kho nội bộ/sản xuất, đặt `DOS_REQUIRE_LIVE: "true"` để pipeline tự động chặn (fail closed) nếu thiếu `DOS_API_KEY`.
5. Để theo dõi văn bản hàng tuần, tạo **GitLab Pipeline Schedule** (ví dụ `0 1 * * 1` UTC = 08:00 sáng Thứ Hai giờ `Asia/Ho_Chi_Minh`) chạy `dos_legal_watch_digest`.

---

## Kiểm soát bảo mật & vệ sinh hợp đồng

- **Cố định phiên bản:** `node:22-alpine`, `@dos.ai/law@0.48.0`, không cài gói bên thứ ba (`dependencies: {}`).
- **Danh sách URL cho phép & chống SSRF fail-closed:** Chỉ cho phép `https://api.dos.ai/v1/law` (và `https://beta-api.dos.ai/v1/law`) cổng HTTPS 443 mặc định; liên kết DVCQG cố định tại `https://dichvucong.gov.vn/`; liên kết cổng tra cứu cố định tại `https://luat.app/`; `redirect: "manual"` chặn mọi phản hồi 3xx; giới hạn kích thước phản hồi tối đa 2 MiB.
- **Chống vượt thư mục & symlink:** Toàn bộ tệp đầu vào, glob và tệp báo cáo đầu ra được xác thực từng phân đoạn bên trong thư mục workspace.
- **Ẩn bí mật đệ quy:** Tự động che `DOS_API_KEY`, token `Bearer`, `whsec_`, GitLab PAT (`glpat-`) trong toàn bộ báo cáo JSON, Markdown và thông báo lỗi.
- **Múi giờ Việt Nam mặc định:** `--as-of` mặc định theo ngày hiện tại múi giờ `Asia/Ho_Chi_Minh` (UTC+7).

---

## Lưu ý miễn trừ trách nhiệm / Disclaimer

> **Tiếng Việt:** Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Kết quả rà soát hiệu lực trích dẫn pháp luật Việt Nam, cảnh báo nghị định hết hiệu lực (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), Thủ tục hành chính (TTHC), thuế suất HS/FTA và cảnh báo rủi ro MST nhà cung cấp/hóa đơn điện tử chỉ mang tính tham khảo; vui lòng đối chiếu trực tiếp tại [`https://luat.app/`](https://luat.app/) và [`https://dichvucong.gov.vn/`](https://dichvucong.gov.vn/) cũng như tham vấn luật sư hoặc chuyên gia thuế trước khi quyết định.
>
> **English:** Not legal advice, not tax advice, and not professional advice. Citation effectiveness, superseded-decree alerts, DVCQG Administrative Procedures (TTHC), HS/FTA tariff rates, and vendor/e-invoice MST risk results are informational only; verify against official sources on [`https://luat.app/`](https://luat.app/) and [`https://dichvucong.gov.vn/`](https://dichvucong.gov.vn/) and consult qualified counsel.
