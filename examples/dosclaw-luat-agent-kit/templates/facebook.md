# Facebook Channel Template (`facebook`)

- **Max message length:** `5000` characters (social-post readability cap; Facebook Graph API supports longer posts, but concise formatting improves engagement)
- **Format:** **Plain text ONLY** — clean paragraphs, Unicode bullets, full `https://...` links, and concise Vietnamese/developer hashtags (no raw Markdown `[label](url)` or triple-backtick code fences).
- **Release Broadcast Mode:** Supports `auto` (Facebook Page / Group post) and `draft` (1-tap owner approval draft)

## Release Broadcast Template

```text
🚀 DOS/Luat chính thức phát hành phiên bản {{tag}} ({{releaseDate}})!

{{headline}}

✨ Những cập nhật nổi bật trong bản {{version}}:
{{highlights}}

📌 Trải nghiệm và tích hợp ngay qua 5 kênh chính thức:
1. GitHub Release ({{tag}}): {{githubReleaseUrl}}
2. npm (@dos.ai/law): {{npmUrl}}
3. PyPI (dos-law): {{pypiUrl}}
4. Docs Portal: {{docsPortalUrl}}
5. GitBook: {{gitBookUrl}}

{{modeFooter}}

#DOSLuat #LegalTechVN #PhapLyVietNam #MCP #OpenSource #DOSClaw
```

## Legal Assistant Brief Template

```text
⚖️ Tổng hợp tra cứu pháp lý Việt Nam (Ngày hiệu lực đối chiếu: {{asOfDate}})

{{summary}}

📚 Căn cứ pháp lý đã kiểm chứng:
{{citations}}

🏛️ Tra cứu nguồn chính thức: {{officialSourceUrl}}

⚠️ Lưu ý (VI): {{disclaimerVi}}
⚠️ Disclaimer (EN): {{disclaimerEn}}
```
