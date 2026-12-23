# Bộ kết nối ChatGPT & OpenAI (`api.dos.ai`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

## 1. ChatGPT Remote MCP Connector (Không cần tải mã nguồn GitHub)

Người dùng **ChatGPT Connectors / Developer Mode** không cần clone repository này. Kết nối trực tiếp tới Remote MCP endpoint trên cổng thống nhất `api.dos.ai`:

- **MCP Server URL:** `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`)
- **Giao thức:** Streamable HTTP (`MCP 2025-03-26`, 22 công cụ chuẩn gồm `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`)
- **Xác thực:** API key thống nhất `DOS.AI` (`Authorization: Bearer dos_sk_...` — dùng chung trên toàn bộ `api.dos.ai`), hoặc đăng nhập 1-click `DOS.Me` OAuth 2.1 quản lý phía máy chủ khi bật.

---

## 2. ChatGPT Custom GPT Actions (GPT Builder)

Sử dụng schema OpenAPI 3.1.0 rút gọn gồm **14 thao tác chỉ đọc** tại [`./openapi-custom-gpt.json`](./openapi-custom-gpt.json) (`x-openai-isConsequential: false`, không dùng `additionalProperties`, cô lập tenant phía máy chủ, nằm gọn trong giới hạn 30 thao tác của ChatGPT Custom GPT Actions):

| Nhóm công cụ | Thao tác (`operationId` → REST path) |
|---|---|
| **Tra cứu pháp luật & kiểm chứng trích dẫn** | `searchLaws` (`POST /search`), `getArticle` (`GET /article`), `getLawAsOf` (`GET /as-of`), `checkEffectiveness` (`POST /effectiveness`), `compareVersions` (`POST /compare`), `getRelatedLaws` (`POST /related`), `getRecentChanges` (`POST /recent-changes`), `browseCatalog` (`GET /catalog`), `getWikiTopic` (`POST /wiki/topics`), `verifyCitation` (`POST /citations/verify`) |
| **Mã HS & Biểu thuế FTA Việt Nam** | `searchHsCodes` (`GET /hs-codes`), `getHsTariff` (`GET /hs-codes/{code}`) — 21 biểu thuế chuẩn (`MFN`, `NORMAL`, `EXPORT`, `VAT`, `SCT`, cùng 16 FTA như `ATIGA`, `EVFTA`, `CPTPP`, `RCEP`, `UKVFTA`, ...) |
| **Thủ tục hành chính (TTHC — DVCQG)** | `searchProcedures` (`GET /procedures`), `getProcedure` (`GET /procedures/{codeOrSlug}`) — 7.145 TTHC từ Cổng Dịch vụ công Quốc gia (`https://dichvucong.gov.vn/`) kèm cảnh báo lệch căn cứ pháp lý (legal-basis drift alert) theo mốc thời gian |

### Các bước cài đặt

1. Mở **ChatGPT → Explore GPTs → Create → Configure → Actions → Create new action**.
2. Chọn **Import from URL** hoặc dán toàn bộ nội dung [`openapi-custom-gpt.json`](./openapi-custom-gpt.json).
3. Tại mục **Authentication**, chọn **API Key → Bearer** và dán khóa `dos_sk_...` lấy từ [https://app.dos.ai](https://app.dos.ai).
4. Dán hướng dẫn chống bịa đặt (anti-hallucination) sau vào ô **Instructions** của Custom GPT:

```text
Bạn là trợ lý tra cứu pháp luật Việt Nam, mã HS/biểu thuế FTA và Thủ tục hành chính (TTHC) có căn cứ từ api.dos.ai (DOS Legal Core).

1. Tra cứu VBQPPL & kiểm chứng trích dẫn:
   - Luôn gọi `searchLaws` kèm `as_of_date` (YYYY-MM-DD) trước khi trả lời câu hỏi pháp lý.
   - Kiểm tra hiệu lực tại thời điểm áp dụng bằng `checkEffectiveness` cho mọi điều khoản trọng yếu.
   - Gọi `verifyCitation` trước khi trích dẫn số hiệu văn bản hoặc điều khoản trong câu trả lời cuối cùng.
   - Luôn trích dẫn chính xác `doc_number`, `node_uri`, `version_id` và `official_url`.
   - Nếu `confidence` là `insufficient_evidence` hoặc trích dẫn trả về `not_found`/`expired`, phải từ chối kết luận rõ ràng và tuyệt đối không bịa đặt điều khoản.

2. Tra cứu mã HS & biểu thuế FTA Việt Nam:
   - Gọi `searchHsCodes` để tìm mã HS 2/4/6/8 chữ số và gọi `getHsTariff` kèm `regime` và ngày `as_of` (YYYY-MM-DD) để kiểm tra thuế suất MFN, VAT, TTĐB (SCT) và ưu đãi FTA.
   - Luôn nêu rõ mã HS 8 số, biểu thuế áp dụng, mẫu C/O yêu cầu (nếu có) và văn bản gốc (`source_doc_uri`, `source_url`, ví dụ Thông tư 31/2022/TT-BTC, Nghị định 26/2023/NĐ-CP).

3. Thủ tục hành chính (TTHC — DVCQG) & cơ chế fail-closed cảnh báo lệch căn cứ pháp lý:
   - Dùng `searchProcedures` và `getProcedure` (kèm `as_of_date` khi đánh giá hiệu lực tại thời điểm cụ thể) để tra cứu thành phần hồ sơ, lệ phí, thời hạn giải quyết và trình tự thực hiện.
   - Bắt buộc trích dẫn nguồn chính thức từ Cổng Dịch vụ công Quốc gia: luôn nêu `procedure_code` và đường dẫn gốc `source_url` bắt đầu bằng `https://dichvucong.gov.vn/`. Tuyệt đối không bịa link DVCQG hoặc chấp nhận đường dẫn ngoài `https://dichvucong.gov.vn/` làm nguồn TTHC chính thức.
   - Fail-closed khi phát hiện lệch căn cứ pháp lý: khi `has_drift_alert` là `true` hoặc bất kỳ mục nào trong `legal_bases` có `drift_alert: true` (`expired`, `partially_repealed`, `amended`, `not_yet_effective`), PHẢI hiển thị cảnh báo nổi bật ở đầu câu trả lời, liệt kê rõ `doc_number`/`doc_uri` và mức độ `drift_severity`, đồng thời gọi `checkEffectiveness` để đối chiếu văn bản hiện hành trước khi hướng dẫn nộp hồ sơ. Không khẳng định hồ sơ đang bị lệch căn cứ pháp lý là còn nguyên hiệu lực.

4. Tuyên bố miễn trừ trách nhiệm bắt buộc:
   - Luôn kết thúc mọi câu trả lời pháp lý, thuế quan hoặc TTHC bằng tuyên bố rõ ràng: "Thông tin chỉ mang tính chất tham khảo — không phải tư vấn pháp lý, không phải tư vấn thuế/hải quan và không phải tư vấn chuyên môn hay dịch vụ hành chính công chính thức. Vui lòng đối chiếu trực tiếp với luật sư hành nghề, đại lý hải quan hoặc cơ quan nhà nước có thẩm quyền / https://dichvucong.gov.vn/."
```

---

## 3. OpenAI Codex CLI

Thêm [`../../mcp/configs/codex-cli.toml`](../../mcp/configs/codex-cli.toml) vào `~/.codex/config.toml` và thiết lập biến môi trường `DOS_API_KEY`:

```toml
[mcp_servers.dos_law]
url = "https://api.dos.ai/mcp/law"
bearer_token_env_var = "DOS_API_KEY"
http_headers = { "MCP-Protocol-Version" = "2025-03-26" }
```

## 4. OpenAI API / Agents SDK

Xem [`../../docs/integrations/openai-agents.md`](../../docs/integrations/openai-agents.md) để biết ví dụ không phụ thuộc ngoài với `toOpenAiTools()` / `to_openai_tools()` và `execute_law_tool()`.
