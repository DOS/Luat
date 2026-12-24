# Discord Channel Template (`discord`)

- **Max message length:** `2000` characters per message (`4096` characters inside an embed description)
- **Format:** Standard Discord Markdown (`##` headings, bullet lists, masked links `[label](url)`)
- **Release Broadcast Mode:** Supports `auto` (channel announcement) and `draft` (owner review preview)

## Release Broadcast Template

```markdown
## 🚀 DOS/Luat {{tag}} Released ({{releaseDate}})

{{headline}}

### Highlights (`{{version}}`)
{{highlights}}

### Official Links
- [GitHub Release ({{tag}})]({{githubReleaseUrl}})
- [npm (`@dos.ai/law`)]({{npmUrl}})
- [PyPI (`dos-law`)]({{pypiUrl}})
- [Docs Portal]({{docsPortalUrl}})
- [GitBook]({{gitBookUrl}})

{{modeFooter}}
```

## Legal Assistant Brief Template

```markdown
## ⚖️ Vietnamese Legal Brief (`as_of: {{asOfDate}}`)

**Summary:** {{summary}}

### Verified Citations
{{citations}}

- **Official Source:** {{officialSourceUrl}}

> **Disclaimer (VI):** {{disclaimerVi}}
> **Disclaimer (EN):** {{disclaimerEn}}
```
