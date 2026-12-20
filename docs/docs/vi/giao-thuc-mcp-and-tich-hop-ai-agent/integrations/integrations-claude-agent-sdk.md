# Claude Agent SDK

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../../../../integrations/claude-agent-sdk.md)

Tích hợp [**Luat.app API & MCP**](https://luat.app/api-mcp) (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`, chuẩn `MCP 2025-03-26`) vào **Anthropic Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`)** bằng TypeScript với `@dos.ai/law` (`toAnthropicTools`, `createLawToolExecutor`, helper cấu hình Streamable HTTP MCP) và lớp hậu kiểm `PostToolUse` fail-closed cho `verify_citation`.

## 1. Template không phụ thuộc ngoài (`examples/typescript/integration-claude-agent.ts`)

[`examples/typescript/integration-claude-agent.ts`](../../../../../examples/typescript/integration-claude-agent.ts) không dùng bất kỳ thư viện runtime bên ngoài nào ngoài `@dos.ai/law` và Node 22+ thuần, cung cấp sẵn:

* `createClaudeAgentMcpConfig(...)` & `createClaudeSdkQueryOptions(...)` tạo cấu hình Streamable HTTP MCP trỏ tới `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`).
* `buildClaudeAgentLawToolbox(...)` kết nối `toAnthropicTools` và `createLawToolExecutor` có tách biệt nghiêm ngặt giữa chế độ `knowledge` và `execution`.
* `createModePreToolUseHook(...)` (`PreToolUse`) và `createVerifyCitationPostHook(...)` (`PostToolUse`) bảo vệ fail-closed cho `verify_citation` và `check_obligations`.
* Máy chủ mock loopback `--offline` (`DOS_OFFLINE=1`) chạy độc lập không cần API key và chế độ live qua `DOS_API_KEY` tới `https://api.dos.ai/v1/law`.

Chạy thử ngay:

```bash
# 1. Build @dos.ai/law cục bộ một lần và kiểm tra TypeScript
cd sdks/typescript && pnpm install && pnpm run build && npx tsc -p ../../examples/typescript/tsconfig.json && cd ../..

# 2. Chạy chế độ --offline (tự bật mock server loopback, không cần API key hay gói ngoài)
node --experimental-strip-types examples/typescript/integration-claude-agent.ts --offline

# 3. Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." node --experimental-strip-types examples/typescript/integration-claude-agent.ts
```

## 2. Kết nối Streamable HTTP MCP (`https://api.dos.ai/mcp/law`)

Khi kết nối `@anthropic-ai/claude-agent-sdk` trực tiếp tới máy chủ Streamable HTTP MCP tại `https://api.dos.ai/mcp/law`, dùng `createClaudeSdkQueryOptions` (hoặc `createClaudeAgentMcpConfig`) để gắn sẵn `mcpServers`, danh sách `allowedTools` / `disallowedTools` và các hook `PreToolUse` / `PostToolUse`:

```ts
import { query } from "@anthropic-ai/claude-agent-sdk";
import {
  assertTurnHasVerifiedCitations,
  createClaudeSdkQueryOptions,
  type VerifiedCitationRecord,
} from "../../examples/typescript/integration-claude-agent.ts";

// Luôn tạo mới verifiedLedger và sdkOptions cho từng query/phiên (không dùng chung giữa các phiên song song).
const verifiedLedger: VerifiedCitationRecord[] = [];
const sdkOptions = createClaudeSdkQueryOptions({
  mode: "knowledge",
  apiKey: process.env.DOS_API_KEY!,
  endpoint: "https://api.dos.ai/mcp/law",
  failMode: "block",
  ledger: verifiedLedger,
});

verifiedLedger.length = 0;
for await (const message of query({
  prompt:
    "Ngày 31/12/2025, hóa đơn điện tử khởi tạo từ máy tính tiền theo Nghị định 123/2020/NĐ-CP áp dụng thế nào?",
  options: sdkOptions as Record<string, unknown>,
})) {
  if ("result" in message) {
    assertTurnHasVerifiedCitations(verifiedLedger, {
      consume: true,
      answerText: String(message.result ?? ""),
    });
    console.log(message.result);
  }
}
```

Hoặc tạo nhanh tệp `.mcp.json` cho Claude Code bằng CLI:

```bash
npx --package @dos.ai/law dos-law-check init claude-code --write .mcp.json --force
```

## 3. Vòng lặp Anthropic Tools + Hook hậu kiểm `verify_citation` Fail-Closed

Khi tự chạy vòng lặp Anthropic Messages API (không cần cài `@anthropic-ai/claude-agent-sdk`), dùng `toAnthropicTools`, `createLawToolExecutor` và `runAnthropicMessagesLoopWithHooks`:

```ts
import { DosLawClient } from "@dos.ai/law";
import { runAnthropicMessagesLoopWithHooks } from "../../examples/typescript/integration-claude-agent.ts";

const dosClient = new DosLawClient({
  apiKey: process.env.DOS_API_KEY!,
  baseUrl: process.env.DOS_LAW_BASE_URL ?? "https://api.dos.ai/v1/law",
});

const result = await runAnthropicMessagesLoopWithHooks({
  dosClient,
  anthropicApiKey: process.env.ANTHROPIC_API_KEY!,
  mode: "knowledge",
  prompt:
    "Ngày 31/12/2025, Điều 11 Nghị định 123/2020/NĐ-CP về hóa đơn điện tử từ máy tính tiền còn hiệu lực không?",
});

console.log(result.verifiedCitations);
console.log(result.answer);
```

### Cơ chế hoạt động của lớp bảo vệ `PostToolUse`

`createVerifyCitationPostHook` kiểm tra đầu ra sau khi thực thi công cụ cho cả tên gốc (`verify_citation`) và tên qua MCP (`mcp__dos-law__verify_citation`):

1. **`validateCitationVerdict` chặn trích dẫn chưa xác thực:** Fail-closed (ném `CitationGuardError` ở chế độ `"throw"` hoặc trả `{ decision: "block" }` ở chế độ `"block"`) trừ khi đáp ứng đủ:
   * `verdict === "supported"` (hoặc `"partially_supported"` chỉ khi bật rõ `allowPartial: true`),
   * `citation_exists === true`,
   * `effective_on_date` không phải `false`, và
   * `evidence_pack.confidence` không phải `"insufficient_evidence"` và bằng chứng đầu tiên không ở trạng thái `"expired"` hoặc `"not_yet_effective"`.
2. **Nhắc từ chối an toàn khi `search_laws` thiếu bằng chứng:** Khi `search_laws` trả về `confidence === "insufficient_evidence"`, hook chèn `additionalContext` yêu cầu Claude từ chối trả lời và không suy đoán.
3. **Cổng cuối lượt (`assertTurnHasVerifiedCitations`):** Bảo đảm có ít nhất một lần gọi `verify_citation` vượt qua hậu kiểm trước khi trả câu trả lời ở chế độ Knowledge.

## 4. Nguyên tắc an toàn 2 chế độ (`knowledge` vs `execution`)

Luôn tách biệt phiên Claude Agent SDK theo hai chế độ:

* **Chế độ `knowledge` (Hỏi đáp, nghiên cứu pháp lý):**
  * Chỉ cấp 9 công cụ Free chỉ đọc (`includePaid: false`, `readOnlyOnly: true`).
  * `PreToolUse` chặn `check_obligations` và `subscribe_changes` (`permissionDecision: "deny"`), đồng thời `buildClaudeAgentLawToolbox` báo lỗi nếu cố bật `includePaid: true` trong chế độ `knowledge`.
  * Bắt buộc đi qua `search_laws` → `check_effectiveness` → `verify_citation`, nêu rõ `doc_number`, `node_uri`, `version_id`, `effectiveness_at_date` và `official_url`.
  * **Từ chối ngay** khi `confidence === "insufficient_evidence"` và **fail-closed** khi trích dẫn không được xác thực.
* **Chế độ `execution` (Tính thuế, hạn kê khai, tác vụ tuân thủ):**
  * Dùng `check_obligations` (`includePaid: true`) kết hợp `validateExecutionObligations` trong `PostToolUse` để từ chối mọi kết quả không có `status === "human_approved"` gắn với `source_version_ids` chuẩn Gold.
  * Phải **fail-closed** và chuyển chuyên gia duyệt lại khi thiếu quy tắc đã duyệt, dữ liệu cũ hoặc chỉ có nguồn Silver.
  * `tenant_org_id` luôn được gắn ở server từ `DOS_API_KEY`; `PreToolUse` và `createLawToolExecutor` tự động loại bỏ `tenant_org_id` trên `subscribe_changes` (mặc định tắt trừ khi bật `allowSubscribeChanges: true`).

## Tài liệu liên quan

* [Trung tâm Hướng dẫn Tích hợp AI (Tiếng Việt)](./)
* [AI Agent & Framework Integration Guides (English)](../../../../integrations/)
* [Mẫu prompt chống bịa đặt trích dẫn](../../../../integrations/citation-prompt-patterns.md)
* [Template Claude Agent SDK (`examples/typescript/integration-claude-agent.ts`)](../../../../../examples/typescript/integration-claude-agent.ts)
* [Pre-commit Hook kiểm toán trích dẫn (`docs/vi/pre-commit.md`)](../../dac-ta-ky-thuat-and-van-hanh-production/pre-commit.md)
* [Tài liệu TypeScript SDK (`sdks/typescript/README.md`)](../../../../../sdks/typescript/)
