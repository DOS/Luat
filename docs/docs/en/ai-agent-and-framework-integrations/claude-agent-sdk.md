# Claude Agent SDK

> **Language / Ngôn ngữ:** English | [Tiếng Việt](/broken/pages/OQAtrGusUxn83yOY6GRf)

Integrate [**Luat.app API & MCP**](https://luat.app/api-mcp) (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`, `MCP 2025-03-26`) with the **Anthropic Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`)** in TypeScript using `@dos.ai/law`'s `toAnthropicTools`, `createLawToolExecutor`, Streamable HTTP MCP config helpers, and a strict fail-closed `verify_citation` `PostToolUse` hook guard.

## 1. Zero-Dependency Template (`examples/typescript/integration-claude-agent.ts`)

[`examples/typescript/integration-claude-agent.ts`](../../../../examples/typescript/integration-claude-agent.ts) has zero external runtime dependencies beyond `@dos.ai/law` and Node 22+ built-ins. It ships:

* `createClaudeAgentMcpConfig(...)` & `createClaudeSdkQueryOptions(...)` for Streamable HTTP MCP (`https://api.dos.ai/mcp/law`, `MCP-Protocol-Version: 2025-03-26`).
* `buildClaudeAgentLawToolbox(...)` wrapping `toAnthropicTools` and `createLawToolExecutor` with `knowledge` vs `execution` mode isolation.
* `createModePreToolUseHook(...)` (`PreToolUse`) and `createVerifyCitationPostHook(...)` (`PostToolUse`) enforcing strict fail-closed `verify_citation` and `check_obligations` invariants.
* A self-contained `--offline` (`DOS_OFFLINE=1`) loopback mock server and live `DOS_API_KEY` execution against `https://api.dos.ai/v1/law`.

Run immediately:

```bash
# 1. Build local @dos.ai/law once and verify TypeScript compilation
cd sdks/typescript && pnpm install && pnpm run build && npx tsc -p ../../examples/typescript/tsconfig.json && cd ../..

# 2. Run self-contained offline loopback demo (no API key or extra packages required)
node --experimental-strip-types examples/typescript/integration-claude-agent.ts --offline

# 3. Run live against https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." node --experimental-strip-types examples/typescript/integration-claude-agent.ts
```

## 2. Streamable HTTP MCP Setup (`https://api.dos.ai/mcp/law`)

When connecting `@anthropic-ai/claude-agent-sdk` directly to the hosted Streamable HTTP MCP endpoint (`https://api.dos.ai/mcp/law`), use `createClaudeSdkQueryOptions` (or `createClaudeAgentMcpConfig`) to supply the `mcpServers` block, tool allowlist/denylist, and `PreToolUse` / `PostToolUse` hooks:

```ts
import { query } from "@anthropic-ai/claude-agent-sdk";
import {
  assertTurnHasVerifiedCitations,
  createClaudeSdkQueryOptions,
  type VerifiedCitationRecord,
} from "../../examples/typescript/integration-claude-agent.ts";

// Create a fresh verifiedLedger & sdkOptions per query/session (never share across concurrent sessions).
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

For local Claude Code `.mcp.json` generation, run:

```bash
npx --package @dos.ai/law dos-law-check init claude-code --write .mcp.json --force
```

## 3. Custom Anthropic Tool Loop + Strict `verify_citation` Post-Hook Guard

If you run a direct Anthropic Messages API loop (or custom tool runtime) without installing `@anthropic-ai/claude-agent-sdk`, use `toAnthropicTools`, `createLawToolExecutor`, and `runAnthropicMessagesLoopWithHooks`:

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

### How the Fail-Closed Post-Hook Guard Works

`createVerifyCitationPostHook` inspects `PostToolUse` results for both direct tool names (`verify_citation`) and MCP-prefixed tool names (`mcp__dos-law__verify_citation`):

1. **`validateCitationVerdict` rejects unverified citations:** Fails closed (`CitationGuardError` in `"throw"` mode or `{ decision: "block" }` in `"block"` mode) unless:
   * `verdict === "supported"` (or `"partially_supported"` only when `allowPartial: true` is explicitly configured),
   * `citation_exists === true`,
   * `effective_on_date !== false`, and
   * `evidence_pack.confidence !== "insufficient_evidence"` with no `"expired"` or `"not_yet_effective"` status on the top evidence item.
2. **Abstention prompt injection on `search_laws`:** Whenever `search_laws` returns `confidence === "insufficient_evidence"`, the post-hook injects `additionalContext` instructing Claude to abstain immediately rather than guess.
3. **Turn-end gate (`assertTurnHasVerifiedCitations`):** Guarantees at least one `verify_citation` call passed the post-hook guard before releasing a Knowledge Mode answer.

## 4. Agent Safety Split (`knowledge` vs `execution`)

Always separate Claude Agent SDK sessions across the two safety modes:

* **`knowledge` mode (Legal Q\&A & Research):**
  * Exposes only the 9 Free read-only tools (`includePaid: false`, `readOnlyOnly: true`).
  * `PreToolUse` denies `check_obligations` and `subscribe_changes` (`permissionDecision: "deny"`), and `buildClaudeAgentLawToolbox` throws if `includePaid: true` is requested under `mode: "knowledge"`.
  * Requires `search_laws` → `check_effectiveness` → `verify_citation`, citing `doc_number`, `node_uri`, `version_id`, `effectiveness_at_date`, and `official_url`.
  * **Abstain immediately** on `confidence === "insufficient_evidence"` and **fail closed** on unverified citations.
* **`execution` mode (Tax Calculation, Filing & Compliance Workflows):**
  * Uses `check_obligations` (`includePaid: true`) and `validateExecutionObligations` in `PostToolUse` to reject any result lacking `status === "human_approved"` or immutable Gold `source_version_ids`.
  * **Fail closed** and escalate to human review whenever approved rules are missing, stale, or Silver-only.
  * `tenant_org_id` is strictly server-bound from `DOS_API_KEY`; `PreToolUse` and `createLawToolExecutor` strip `tenant_org_id` on `subscribe_changes` (disabled by default unless `allowSubscribeChanges: true`).

## Related Resources

* [AI Agent & Framework Integration Guides](integrations.md)
* [Anti-Hallucination Citation Prompt Patterns](citation-prompt-patterns.md)
* [Claude Agent SDK TypeScript Template (`examples/typescript/integration-claude-agent.ts`)](../../../../examples/typescript/integration-claude-agent.ts)
* [Pre-commit Citation Audit Hook (`docs/pre-commit.md`)](../ci-cd-observability-and-governance/pre-commit.md)
* [TypeScript SDK Reference (`sdks/typescript/README.md`)](../../../../sdks/typescript/)
* [Hướng dẫn Claude Agent SDK (Tiếng Việt)](/broken/pages/OQAtrGusUxn83yOY6GRf)
