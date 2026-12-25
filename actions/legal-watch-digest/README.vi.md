# GitHub Action Bản tin Giám sát Pháp lý (`actions/legal-watch-digest`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · [Tài liệu chính](../../README.vi.md)

Composite GitHub Action tái sử dụng, không phụ thuộc gói bên thứ ba, giúp tự động theo dõi danh sách **Canonical ELI/AKN URI** pháp luật Việt Nam (`vn/{doc_type}/{year}/...`) và mã **Thủ tục hành chính (TTHC) DVCQG** theo lịch định kỳ hoặc trên Pull Request để phát hiện **biến động hiệu lực**, **tác động quy định** (tách biệt chặt chẽ Văn bản hợp nhất VBHN), **Án lệ TANDTC** liên quan và **cảnh báo lệch căn cứ pháp lý TTHC**.

---

## Chế độ hoạt động

- **Chế độ Giám sát Trực tiếp (khi cung cấp `api-key`):** Gọi DOS Legal Core REST API v1 (`https://api.dos.ai/v1/law`):
  1. `POST /effectiveness` — Kiểm tra trạng thái hiệu lực xác định tại thời điểm `as-of-date` (`effective`, `amended`, `expired`, `not_yet_effective`) và các quan hệ sửa đổi (`modifying_edges`).
  2. `POST /compliance/impact` (khi `include-impact: "true"`) — Đánh giá tác động quy định trong khung trượt 30 ngày, giữ nguyên `impact_basis` (`mapped_obligations`, `unmapped_text_change`, `no_change`), `human_review_required: true`, và tách biệt tuyệt đối văn bản sửa đổi trực tiếp (`operative_amending_acts`) khỏi Văn bản hợp nhất tham chiếu (`VBHN`, `consolidated_source_doc_*`).
  3. `GET /case-law?doc_uri=...` (khi `include-precedents: "true"`) — Truy vấn Án lệ Tòa án nhân dân tối cao (*Án lệ TANDTC*) liên quan, xác thực nguồn chính thức `https://anle.toaan.gov.vn/` và trạng thái hiệu lực (`active`, `superseded`, `revoked`).
  4. `GET /procedures/{codeOrSlug}?as_of_date=...` (khi cung cấp `procedure-codes`) — Kiểm tra lệch căn cứ pháp lý cho các Thủ tục hành chính (*TTHC*) trên Cổng DVCQG, xác thực chặt chẽ mã/slug trước khi gọi HTTP, bắt buộc nguồn chính thức `https://dichvucong.gov.vn/` và hiển thị cảnh báo lệch căn cứ (`expired`, `partially_repealed`, `amended`, `not_yet_effective`) trong `$GITHUB_STEP_SUMMARY` và `report-json`.
- **Chế độ Kiểm tra Ngoại tuyến (khi bỏ trống `api-key`, `require-live: "false"`):** Kiểm tra cú pháp Canonical ELI/AKN URI, mã/slug TTHC DVCQG và ngày ISO-8601 `as-of-date` hoàn toàn cục bộ, không gọi mạng (`changed=0`, `precedents=0`, `procedure-drifts=0`) — an toàn cho PR từ fork công khai mà không lộ secret.
- **Chế độ Bắt buộc Trực tuyến (`require-live: "true"`):** Dừng ngay với mã lỗi `1` (fail closed) nếu thiếu `api-key`, không tự hạ xuống chế độ ngoại tuyến.

---

## Mẫu Workflow Sao chép & Dùng ngay

### 1. Bản tin Giám sát Pháp lý Định kỳ Hàng tuần (Chế độ Live)

```yaml
name: Weekly Legal Watch Digest

on:
  schedule:
    - cron: "0 1 * * 1" # Thứ Hai hàng tuần lúc 08:00 UTC+7
  workflow_dispatch:

permissions:
  contents: read

jobs:
  legal-watch:
    runs-on: ubuntu-latest
    steps:
      - name: Chạy Bản tin Giám sát Pháp lý DOS
        id: watch
        uses: DOS/Luat/actions/legal-watch-digest@v0.50.0 # Nên ghim theo release tag hoặc commit SHA khi chạy production
        with:
          doc-uris: |
            vn/nd/2020/123-nd-cp
            vn/bl/2015/91-2015-qh13
            vn/luat/2019/45-2019-qh14/art-105
          include-impact: "true"
          include-precedents: "true"
          api-key: ${{ secrets.DOS_API_KEY }}
          base-url: "https://api.dos.ai/v1/law"
          fail-on-changes: "false"
          summary: "true"
          require-live: "true"

      - name: In thống kê bản tin
        if: always()
        run: |
          echo "Watched: ${{ steps.watch.outputs.watched }}"
          echo "Changed: ${{ steps.watch.outputs.changed }}"
          echo "Precedents: ${{ steps.watch.outputs.precedents }}"
```

### 2. Kiểm tra Canonical URI Ngoại tuyến không cần Secret (An toàn cho Fork PR)

```yaml
      - uses: DOS/Luat/actions/legal-watch-digest@v0.50.0 # Nên ghim theo release tag hoặc commit SHA khi chạy production
        with:
          doc-uris: "vn/nd/2020/123-nd-cp, vn/bl/2015/91-2015-qh13"
          as-of-date: "2026-12-20"
```

---

## Tham số đầu vào (Inputs)

| Tham số | Bắt buộc | Mặc định | Mô tả |
| --- | --- | --- | --- |
| `doc-uris` | Không* | `""` | Danh sách Canonical ELI/AKN URI phân tách bằng xuống dòng hoặc dấu phẩy (tối đa 100 URI duy nhất, ví dụ `vn/nd/2020/123-nd-cp`). Fail closed nếu bất kỳ URI nào sai cú pháp. *Bắt buộc cung cấp ít nhất một trong hai tham số `doc-uris` hoặc `procedure-codes`. |
| `procedure-codes` | Không* | `""` | Danh sách mã hoặc slug Thủ tục hành chính (*TTHC*) DVCQG phân tách bằng xuống dòng hoặc dấu phẩy (tối đa 100 mã duy nhất, ví dụ `1.002044`, `2.002043`). Được kiểm tra chặt chẽ trước khi gọi HTTP. *Bắt buộc cung cấp ít nhất một trong hai tham số `doc-uris` hoặc `procedure-codes`. |
| `as-of-date` | Không | `""` | Ngày mốc ISO-8601 (`YYYY-MM-DD`) cho kiểm tra hiệu lực và tác động quy định (mặc định ngày hiện tại UTC+7 ở chế độ live). Fail closed nếu ngày không hợp lệ. |
| `include-precedents` | Không | `"true"` | Truy vấn Án lệ TANDTC liên quan (`GET /case-law?doc_uri=...`) ở chế độ live. |
| `include-impact` | Không | `"true"` | Truy vấn đánh giá tác động quy định (`POST /compliance/impact`) ở chế độ live, tách biệt `operative_amending_acts` khỏi tham chiếu VBHN `consolidated_source_doc_*`. |
| `api-key` | Không | `""` | API key thống nhất của DOS.AI (`dos_sk_...` tại [app.dos.ai](https://app.dos.ai); xem [luat.app/api-mcp](https://luat.app/api-mcp)). Bỏ trống để chạy chế độ ngoại tuyến. |
| `base-url` | Không | `https://api.dos.ai/v1/law` | URL gốc REST API v1 của DOS Legal Core (chỉ chấp nhận `https://` hoặc loopback cục bộ `http://127.0.0.1` / `http://localhost` / `http://[::1]`). |
| `fail-on-changes` | Không | `"false"` | Trả về mã lỗi `1` và gắn annotation `::error` khi phát hiện thay đổi hiệu lực/tác động quy định (`changed > 0`) hoặc cảnh báo lệch căn cứ pháp lý TTHC (`procedure-drifts > 0`). |
| `summary` | Không | `"true"` | Ghi bảng tổng hợp Markdown song ngữ (EN/VI) vào `$GITHUB_STEP_SUMMARY`. |
| `require-live` | Không | `"false"` | Bắt buộc fail closed nếu thiếu `api-key` thay vì chạy chế độ ngoại tuyến. |

---

## Giá trị đầu ra (Outputs)

Các giá trị đầu ra luôn được ghi vào `$GITHUB_OUTPUT` (kể cả khi xảy ra lỗi, đảm bảo các bước `if: always()` luôn nhận được dữ liệu hợp lệ):

| Đầu ra | Mô tả |
| --- | --- |
| `watched` | Tổng số Canonical ELI/AKN URI duy nhất được theo dõi. |
| `changed` | Số URI phát hiện biến động trong khung trượt 30 ngày (`modifying_edges` có hiệu lực trong `[as-of-date - 30 ngày, as-of-date]`, trạng thái `expired`/`not_yet_effective`, hoặc có thay đổi từ `/compliance/impact`; `0` ở chế độ ngoại tuyến). |
| `precedents` | Số Án lệ TANDTC hợp lệ duy nhất liên kết với các URI đang theo dõi (`0` ở chế độ ngoại tuyến). |
| `procedures-watched` | Tổng số mã/slug TTHC DVCQG duy nhất được theo dõi (`0` nếu bỏ trống `procedure-codes`). |
| `procedure-drifts` | Số TTHC DVCQG phát hiện cảnh báo lệch căn cứ pháp lý (`0` ở chế độ ngoại tuyến). |
| `report-json` | Báo cáo JSON có cấu trúc được ghi an toàn qua delimiter đa dòng ngẫu nhiên (gồm `effectiveness`, `impact` tách riêng `operative_amending_acts` / `consolidated_reference_docs`, `precedents`, kết quả kiểm tra `procedures`, `disclaimer`, và `human_review_required: true`). |

---

## Bảo mật & Đảm bảo Chuẩn mực Pháp lý

- **Không phụ thuộc thư viện ngoài:** `actions/legal-watch-digest/run-action.mjs` chỉ dùng các API chuẩn của Node 22+ (`node:crypto`, `node:fs`, `node:path`, `node:url`, `fetch` toàn cục).
- **Chống SSRF và chặn redirect:** Chỉ cho phép `https://` công khai hoặc loopback cục bộ (`http://127.0.0.1`, `http://localhost`, `http://[::1]`) không chứa thông tin đăng nhập, query string hay fragment; chặn địa chỉ IP nội bộ/link-local (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `fc00::/7`, `fe80::/10`, `::ffff:*`), host metadata đám mây (`metadata.google.internal`) và chặn HTTP redirect (`redirect: "error"`).
- **Che bí mật tự động:** Tự động che (`[REDACTED]`) mọi `api-key`, `Bearer` token, `dos_sk_...` và `whsec_...` khỏi log, annotation, `$GITHUB_OUTPUT` và `$GITHUB_STEP_SUMMARY`.
- **Tách biệt tuyệt đối VBHN:** Văn bản hợp nhất (*VBHN*, `vn/vbhn/...`, `consolidated_source_doc_*`) tuyệt đối không bao giờ được gộp vào `operative_amending_acts` mà luôn hiển thị tách riêng là tài liệu tham chiếu không có hiệu lực sửa đổi độc lập.
- **Xác thực nguồn Án lệ TANDTC & DVCQG:** Mọi bản ghi từ `/case-law` phải có `source_url` bắt đầu bằng `https://anle.toaan.gov.vn/` và `status` hợp lệ (`active`, `superseded` hoặc `revoked`). Mọi bản ghi TTHC từ `/procedures/{codeOrSlug}` phải có `source_url` hợp lệ thuộc `https://dichvucong.gov.vn/` và `drift_severity` chuẩn (`expired`, `partially_repealed`, `amended`, `not_yet_effective`).
- **Miễn trừ trách nhiệm tư vấn chuyên môn:** Cả `$GITHUB_STEP_SUMMARY` và `report-json` luôn đính kèm thông báo nêu rõ kết quả tự động chỉ mang tính theo dõi tham khảo (`human_review_required: true`), không thay thế tư vấn pháp lý hay tư vấn chuyên môn chính thức.
