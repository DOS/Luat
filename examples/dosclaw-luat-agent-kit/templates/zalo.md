# Zalo Channel Template (`zalo`)

- **Max message length:** `2000` characters (Zalo OA text message & group chat safe ceiling)
- **Format:** **Plain text ONLY** — never use Markdown link syntax `[label](url)`, `#` headers, or backticks because Zalo renders them literally. Use full `https://...` URLs on dedicated lines.
- **Release Broadcast Mode:** Supports `auto` (Zalo OA / group broadcast) and `draft` (1-tap owner review)

## Release Broadcast Template

```text
[THÔNG BÁO PHÁT HÀNH] DOS/Luat {{tag}} ({{releaseDate}})

{{headline}}

Điểm mới đáng chú ý trong bản {{version}}:
{{highlights}}

Liên kết chính thức:
1. GitHub Release ({{tag}}): {{githubReleaseUrl}}
2. npm (@dos.ai/law): {{npmUrl}}
3. PyPI (dos-law): {{pypiUrl}}
4. Docs Portal: {{docsPortalUrl}}
5. GitBook: {{gitBookUrl}}

{{modeFooter}}
```

## Legal Assistant Brief Template

```text
[TRA CỨU PHÁP LÝ VIỆT NAM | Ngày đối chiếu: {{asOfDate}}]

Tóm tắt: {{summary}}

Căn cứ đã kiểm chứng:
{{citations}}

Nguồn chính thức: {{officialSourceUrl}}

Lưu ý (VI): {{disclaimerVi}}
Note (EN): {{disclaimerEn}}
```
