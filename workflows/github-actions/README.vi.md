# Mẫu Workflow GitHub Actions (`workflows/github-actions`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · [Danh mục Workflows](../README.vi.md) · [Tài liệu chính](../../README.vi.md)

Các mẫu workflow GitHub Actions sẵn sàng sao chép kết hợp các composite action tái sử dụng của DOS Legal Core với khối `permissions` theo nguyên tắc quyền tối thiểu.

---

## Các mẫu đi kèm

| Tệp mẫu | Kích hoạt (Trigger) | Quyền hạn (`permissions`) | Action tái sử dụng |
| --- | --- | --- | --- |
| [`weekly-legal-watch-digest.yml`](./weekly-legal-watch-digest.yml) | Lịch định kỳ thứ Hai hằng tuần (`0 1 * * 1`, 08:00 ICT) + `workflow_dispatch` | `contents: read`, `issues: write` | `DOS/Luat/actions/legal-watch-digest@v0.18.0` |
| [`pr-vendor-risk-and-citation-gate.yml`](./pr-vendor-risk-and-citation-gate.yml) | `pull_request` trên hợp đồng, chính sách, tài liệu và danh sách nhà cung cấp/hóa đơn + `workflow_dispatch` | `contents: read` | `DOS/Luat/actions/audit-citations@v0.18.0`, `DOS/Luat/actions/vendor-risk-gate@v0.18.0` |

---

## Hướng dẫn thiết lập nhanh

1. Sao chép tệp mẫu vào thư mục `.github/workflows/` trong kho mã nguồn của bạn:
   ```bash
   mkdir -p .github/workflows
   cp workflows/github-actions/weekly-legal-watch-digest.yml .github/workflows/
   cp workflows/github-actions/pr-vendor-risk-and-citation-gate.yml .github/workflows/
   ```
2. Thêm API key thống nhất của DOS.AI (`dos_sk_...` lấy tại [app.dos.ai](https://app.dos.ai); xem [luat.app/api-mcp](https://luat.app/api-mcp)) vào Repository Secrets hoặc Environment Secrets với tên **`DOS_API_KEY`**.
3. Tùy chỉnh theo dự án:
   - Cập nhật danh sách `doc-uris` trong `weekly-legal-watch-digest.yml` theo các Canonical ELI/AKN URI pháp luật Việt Nam mà đội ngũ pháp chế theo dõi.
   - Cập nhật `paths` và `manifest-path` trong `pr-vendor-risk-and-citation-gate.yml` khớp với cấu trúc thư mục thực tế.
   - Chuyển `require-live: "true"` trong `pr-vendor-risk-and-citation-gate.yml` cho kho nội bộ/riêng tư nơi `DOS_API_KEY` luôn có sẵn.

---

## Lưu ý bảo mật

- Cả hai mẫu đều khai báo rõ `permissions` ở cấp cao nhất theo nguyên tắc quyền tối thiểu (`contents: read` cho cổng kiểm soát PR; chỉ bổ sung `issues: write` cho workflow mở/cập nhật issue định kỳ).
- Mọi giá trị đầu ra truyền vào lệnh shell hoặc `actions/github-script@v7` đều đi qua biến môi trường `env:` (tuyệt đối không nội suy trực tiếp `${{ }}`) nhằm chống lỗi tiêm mã (workflow script injection).
- URL API mặc định là `https://api.dos.ai/v1/law`.
