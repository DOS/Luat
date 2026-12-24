# Telegram Channel Template (`telegram`)

- **Max message length:** `4096` characters (media caption: `1024` characters)
- **Format:** Telegram-safe concise Markdown / plain-text links (avoid unescaped MarkdownV2 metacharacters; prefer clean inline URLs)
- **Release Broadcast Mode:** Supports `auto` (direct post) and `draft` (1-tap owner approval preview)

## Release Broadcast Template

```text
🚀 DOS/Luat {{tag}} đã phát hành! ({{releaseDate}})

{{headline}}

✨ Điểm nổi bật trong phiên bản {{version}}:
{{highlights}}

🔗 Liên kết chính thức:
• GitHub Release ({{tag}}): {{githubReleaseUrl}}
• npm (@dos.ai/law): {{npmUrl}}
• PyPI (dos-law): {{pypiUrl}}
• Docs Portal: {{docsPortalUrl}}
• GitBook: {{gitBookUrl}}

{{modeFooter}}
```

## Legal Assistant Brief Template

```text
⚖️ Tra cứu pháp lý Việt Nam (as_of: {{asOfDate}})

📌 Kết luận: {{summary}}
📚 Căn cứ đã xác minh:
{{citations}}
🏛️ Nguồn chính thức: {{officialSourceUrl}}

⚠️ {{disclaimerVi}}
⚠️ {{disclaimerEn}}
```
