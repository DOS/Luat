# Bộ Quy tắc AI Coding cho DOS Law (`connectors/ai-rules/`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Bộ **quy tắc AI coding sẵn dùng** (`Apache-2.0`) dành cho **Cursor**, **Windsurf**, **GitHub Copilot** và **Claude Code / OpenAI Codex CLI (`CLAUDE.md` / `AGENTS.md`)**. Mọi mẫu quy tắc đều bắt buộc:

- Sử dụng endpoint chính thức của **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law` và `https://api.dos.ai/v1/law`)
- Xác thực qua biến môi trường (`${DOS_API_KEY}` — tuyệt đối không ghi cứng API key `dos_sk_...`)
- Bắt buộc gắn ngày hiệu lực `as_of_date` (`YYYY-MM-DD`) và Canonical ELI/AKN URI (`vn/{doc_type}/{year}/{normalized_number}...`)
- Khớp chính xác toàn bộ **14 công cụ MCP** trong [`../../mcp/tools.json`](../../mcp/tools.json)
- Kiểm chứng trích dẫn theo cơ chế fail-closed (`check_effectiveness` + `verify_citation`) và tách biệt ranh giới Knowledge vs. Execution (`check_obligations` với `human_approved` + Gold `source_version_ids`)

---

## Danh sách bộ quy tắc đi kèm

| Công cụ / IDE | Tệp quy tắc | Đường dẫn đích trong repo của bạn | Cấu hình MCP đi kèm |
|---|---|---|---|
| **Cursor** | [`cursor/dos-law.mdc`](./cursor/dos-law.mdc) | `.cursor/rules/dos-law.mdc` | [`../../mcp/configs/cursor.json`](../../mcp/configs/cursor.json) |
| **Windsurf** | [`windsurf/dos-law.md`](./windsurf/dos-law.md) | `.windsurf/rules/dos-law.md` | [`../../mcp/configs/windsurf.json`](../../mcp/configs/windsurf.json) |
| **GitHub Copilot** | [`copilot/copilot-instructions.md`](./copilot/copilot-instructions.md) | `.github/copilot-instructions.md` | [`../../mcp/configs/vscode.json`](../../mcp/configs/vscode.json) |
| **Claude Code / Codex (`AGENTS.md`)** | [`CLAUDE.md`](./CLAUDE.md) | `CLAUDE.md` hoặc `AGENTS.md` | [`../../mcp/configs/claude-code.json`](../../mcp/configs/claude-code.json) / [`codex-cli.toml`](../../mcp/configs/codex-cli.toml) |

> **Dùng Claude Code?** Bạn cũng có thể cài trọn bộ **Claude Code Plugin** (`.mcp.json` + 3 slash command `/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`) tại [`../claude-code-plugin/README.vi.md`](../claude-code-plugin/README.vi.md).

---

## Lệnh cài đặt Copy-Paste

Thiết lập API key thống nhất từ [`https://app.dos.ai`](https://app.dos.ai) trong shell của bạn:

```bash
export DOS_API_KEY="dos_sk_your_key_here"
```

### 1. Cursor (`.cursor/rules/dos-law.mdc` + MCP)

```bash
mkdir -p .cursor/rules
curl -fsSL https://raw.githubusercontent.com/DOS/Luat/main/connectors/ai-rules/cursor/dos-law.mdc \
  -o .cursor/rules/dos-law.mdc
npx --package @dos.ai/law dos-law-check init cursor --write .cursor/mcp.json
# Nếu .cursor/mcp.json đã tồn tại, thêm --force để gộp dos-law an toàn
```

*(Nếu cài từ bản clone cục bộ `DOS/Luat`: `cp connectors/ai-rules/cursor/dos-law.mdc /duong-dan/repo-cua-ban/.cursor/rules/dos-law.mdc`.)*

### 2. Windsurf (`.windsurf/rules/dos-law.md` + MCP)

```bash
mkdir -p .windsurf/rules
curl -fsSL https://raw.githubusercontent.com/DOS/Luat/main/connectors/ai-rules/windsurf/dos-law.md \
  -o .windsurf/rules/dos-law.md
npx --package @dos.ai/law dos-law-check init windsurf --write ~/.codeium/windsurf/mcp_config.json
# Nếu mcp_config.json đã tồn tại, thêm --force để gộp dos-law an toàn
```

*(Mặc định dùng `trigger: model_decision`; hãy đổi sang `trigger: always_on` nếu toàn bộ workspace của bạn xử lý pháp luật Việt Nam.)*

### 3. GitHub Copilot (`.github/copilot-instructions.md` + VS Code MCP)

```bash
mkdir -p .github
curl -fsSL https://raw.githubusercontent.com/DOS/Luat/main/connectors/ai-rules/copilot/copilot-instructions.md \
  -o .github/copilot-instructions.md
npx --package @dos.ai/law dos-law-check init vscode --write .vscode/mcp.json
# Nếu .vscode/mcp.json đã tồn tại, thêm --force để gộp dos-law an toàn
```

*(Nếu repository đã có sẵn `.github/copilot-instructions.md`, hãy nối thêm nội dung thay vì ghi đè toàn bộ tệp cũ.)*

### 4. Claude Code / Codex CLI (`CLAUDE.md` / `AGENTS.md`)

```bash
# Nối vào CLAUDE.md (hoặc AGENTS.md) một lần duy nhất (tránh lặp quy tắc khi chạy lại)
touch CLAUDE.md
grep -q "https://api.dos.ai/mcp/law" CLAUDE.md || \
  curl -fsSL https://raw.githubusercontent.com/DOS/Luat/main/connectors/ai-rules/CLAUDE.md >> CLAUDE.md

# Khởi tạo cấu hình Streamable HTTP MCP cho Claude Code hoặc Codex CLI
npx --package @dos.ai/law dos-law-check init claude-code --write .mcp.json
# (Thêm --force để gộp dos-law vào tệp .mcp.json đã có)
# Hoặc cho Codex CLI (lưu ý: --force ghi đè tệp TOML chứ không gộp; hãy sao lưu config.toml trước nếu đã có):
npx --package @dos.ai/law dos-law-check init codex-cli --write ~/.codex/config.toml
```

---

## Nhắc nhở bảo mật

- Không bao giờ commit API key `dos_sk_...` thật hoặc webhook secret `whsec_...` vào `.cursor/mcp.json`, `mcp_config.json`, `.vscode/mcp.json`, `.mcp.json` hay tệp quy tắc — luôn tham chiếu `${DOS_API_KEY}`, `${env:DOS_API_KEY}` hoặc `${input:dos_api_key}`.
- Kết hợp cùng bộ [`../../skills/README.vi.md`](../../skills/README.vi.md) (`npx skills add DOS/Luat`) và [hook `pre-commit` kiểm toán trích dẫn](../../docs/vi/pre-commit.md) để bảo vệ nhiều lớp.
