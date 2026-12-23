# Bộ kết nối Gemini & Vertex AI (`api.dos.ai`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

Kết nối **Google Gemini** (`@google/genai`, `google-genai`), **Gemini CLI** và **Vertex AI Agent Builder** tới cổng thống nhất **`api.dos.ai`** cho tra cứu pháp luật Việt Nam có căn cứ, **tra cứu mã HS & biểu thuế FTA Việt Nam** (`GET /v1/law/hs-codes*`) và **Thủ tục hành chính (TTHC — DVCQG)** (`GET /v1/law/procedures*`).

---

## Các schema đi kèm

| Tệp | Nền tảng | Thao tác |
|---|---|---|
| [`./function-declarations.json`](./function-declarations.json) | Gemini Function Calling (`@google/genai`, `google-genai`) | 14 khai báo chỉ đọc (`searchLaws`, `getArticle`, `getLawAsOf`, `checkEffectiveness`, `compareVersions`, `getRelatedLaws`, `getRecentChanges`, `browseCatalog`, `getWikiTopic`, `verifyCitation`, `searchHsCodes`, `getHsTariff`, `searchProcedures`, `getProcedure`), tương thích Gemini và cô lập tenant phía máy chủ |
| [`./vertex-ai-tools.json`](./vertex-ai-tools.json) | Vertex AI Agent Builder (OpenAPI & Function Calling) | 14 thao tác REST chỉ đọc + quy tắc kiểm soát, tham chiếu [`../chatgpt/openapi-custom-gpt.json`](../chatgpt/openapi-custom-gpt.json) |
| [`../gemini-extensions/vertex-ai-tool.json`](../gemini-extensions/vertex-ai-tool.json) | Bộ mở rộng MCP / Vertex AI đầy đủ 22 công cụ | Toàn bộ 22 công cụ MCP chuẩn (`search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`, ...) |

---

## 1. Gemini CLI (`~/.gemini/settings.json`)

Gộp [`../../mcp/configs/gemini-cli.json`](../../mcp/configs/gemini-cli.json) vào `~/.gemini/settings.json` (hoặc `.gemini/settings.json` theo workspace) và xuất biến `DOS_API_KEY` (dùng `https://beta-api.dos.ai/mcp/law` cho môi trường Beta):

```json
{
  "mcpServers": {
    "dos-law": {
      "httpUrl": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
```

---

## 2. Google GenAI SDK — TypeScript (`@google/genai` + `@dos.ai/law`)

Nạp trực tiếp [`./function-declarations.json`](./function-declarations.json) hoặc dùng `toGeminiTools()` từ `@dos.ai/law` (tự động loại bỏ các từ khóa không được Gemini hỗ trợ như `additionalProperties`):

```ts
import { readFileSync } from "node:fs";
import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
const toolSpec = JSON.parse(readFileSync("./function-declarations.json", "utf8"));

const response = await ai.models.generateContent({
  model: "gemini-2.5-pro",
  contents:
    "Tra cứu mã HS 09012110 theo biểu thuế EVFTA tại ngày 2025-12-31 và kiểm tra cảnh báo lệch căn cứ pháp lý của TTHC 2.002043.H26.",
  config: {
    systemInstruction: toolSpec.systemInstruction,
    tools: toolSpec.tools,
  },
});

// Điều phối functionCall trả về (searchHsCodes, getHsTariff, searchProcedures, getProcedure, ...)
// tới https://api.dos.ai/v1/law với Authorization: Bearer ${process.env.DOS_API_KEY}
```

---

## 3. Google GenAI SDK — Python (`google-genai` + `dos-law`)

Dùng bộ chuyển đổi tích hợp sẵn (`to_gemini_tools` + `execute_law_tool`, tên công cụ MCP dạng snake_case):

```python
import os
from dos_law import DosLawClient, execute_law_tool, to_gemini_tools

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
tools = to_gemini_tools(include_paid=False)  # Bao gồm search_hs_codes, get_hs_tariff, search_procedures, get_procedure

# Khi Gemini trả về function_call(name, args) từ to_gemini_tools():
result = execute_law_tool(client, call.name, dict(call.args), include_paid=False)
```

Hoặc nạp trực tiếp [`./function-declarations.json`](./function-declarations.json) và gọi REST theo `restOperationMap` cho các thao tác camelCase (`searchHsCodes`, `getHsTariff`, `searchProcedures`, `getProcedure`):

```python
import json
import os
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

spec = json.loads(Path("function-declarations.json").read_text(encoding="utf-8"))
# Điều phối function_call(name, args) qua spec["restOperationMap"][call.name]
# tới spec["endpoints"]["restBaseUrl"] với header Authorization: Bearer ${DOS_API_KEY}
```

---

## 4. System Instruction khuyến nghị (Chống bịa đặt & Fail-Closed Drift Alert)

Sử dụng `systemInstruction` sau trong Gemini API hoặc Vertex AI Agent Builder:

```text
Bạn là trợ lý tra cứu pháp luật Việt Nam, mã HS/biểu thuế FTA và Thủ tục hành chính (TTHC) có căn cứ từ api.dos.ai (DOS Legal Core).

1. Căn cứ VBQPPL & kiểm chứng trích dẫn:
   - Luôn gọi `searchLaws`, `checkEffectiveness` và `verifyCitation` kèm ngày hiệu lực `as_of_date` (YYYY-MM-DD) trước khi trích dẫn văn bản, nêu rõ `doc_number`, `node_uri`, `version_id` và `official_url`.
   - Từ chối kết luận rõ ràng nếu `confidence` là `insufficient_evidence` hoặc trích dẫn trả về `not_found`/`expired`.

2. Tra cứu mã HS & biểu thuế FTA Việt Nam:
   - Dùng `searchHsCodes` và `getHsTariff` (kèm `regime` và ngày `as_of`) trên 21 biểu thuế chuẩn (MFN, NORMAL, EXPORT, VAT, SCT và 16 FTA như ATIGA, EVFTA, CPTPP, RCEP, UKVFTA).
   - Luôn nêu rõ mã HS 8 số, biểu thuế áp dụng, mẫu C/O (nếu có) và văn bản gốc (`source_doc_uri`, `source_url`).

3. Thủ tục hành chính (TTHC — DVCQG) & cảnh báo fail-closed khi lệch căn cứ pháp lý:
   - Dùng `searchProcedures` và `getProcedure` (kèm `as_of_date`) cho thủ tục hành chính Việt Nam.
   - Bắt buộc trích dẫn `procedure_code` và đường dẫn nguồn chính thức từ Cổng Dịch vụ công Quốc gia (`source_url` bắt đầu bằng `https://dichvucong.gov.vn/`). Từ chối hoặc gắn cờ mọi đường dẫn không thuộc `https://dichvucong.gov.vn/`.
   - Fail-closed khi lệch căn cứ pháp lý: khi `has_drift_alert` là `true` hoặc bất kỳ mục nào trong `legal_bases` có `drift_alert: true` (`expired`, `partially_repealed`, `amended`, `not_yet_effective`), PHẢI hiển thị cảnh báo nổi bật ở đầu câu trả lời, liệt kê `doc_number`/`doc_uri` cùng `drift_severity`, và kiểm tra lại văn bản hiện hành qua `checkEffectiveness` trước khi hướng dẫn nộp hồ sơ.

4. Tuyên bố miễn trừ trách nhiệm bắt buộc:
   - Luôn kết thúc mọi câu trả lời pháp lý, thuế quan hoặc TTHC bằng: "Thông tin chỉ mang tính chất tham khảo — không phải tư vấn pháp lý, không phải tư vấn thuế/hải quan và không phải tư vấn chuyên môn hay dịch vụ hành chính công chính thức. Vui lòng đối chiếu trực tiếp với luật sư hành nghề, đại lý hải quan hoặc cơ quan nhà nước có thẩm quyền / https://dichvucong.gov.vn/."
```
