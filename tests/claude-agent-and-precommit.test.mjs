import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve, win32 } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseSimpleYaml } from "../scripts/build-docs-site.mjs";
import {
  NON_PROFESSIONAL_ADVICE_DISCLAIMER,
  findMalformedCanonicalUris,
  isAllowedEndpointUrl,
  isCitationFailure,
  parsePrecommitArgs,
  resolvePrecommitCliInvocation,
  resolveRepoFilePaths,
  runPrecommitAudit,
} from "../scripts/precommit-audit-citations.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CLAUDE_AGENT_EXAMPLE = join(REPO_ROOT, "examples", "typescript", "integration-claude-agent.ts");
const PRECOMMIT_SCRIPT = join(REPO_ROOT, "scripts", "precommit-audit-citations.mjs");
const PRECOMMIT_YAML = join(REPO_ROOT, ".pre-commit-hooks.yaml");
const LOCAL_CLI_DIST = join(REPO_ROOT, "sdks", "typescript", "dist", "cli.js");

function runNode(args, { cwd = REPO_ROOT, envOverrides = {} } = {}) {
  return new Promise((resolvePromise, reject) => {
    const cleanEnv = { ...process.env };
    delete cleanEnv.DOS_API_KEY;
    delete cleanEnv.DOS_OFFLINE;
    delete cleanEnv.DOS_LAW_BASE_URL;
    delete cleanEnv.DOS_LAW_MCP_URL;
    delete cleanEnv.DOS_AGENT_MODE;
    delete cleanEnv.ANTHROPIC_API_KEY;

    const child = spawn(process.execPath, args, {
      cwd,
      env: { ...cleanEnv, ...envOverrides },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (status) => resolvePromise({ status, stdout, stderr }));
  });
}

async function runTsModuleProbe(scriptBody, envOverrides = {}) {
  const moduleUrl = pathToFileURL(CLAUDE_AGENT_EXAMPLE).href;
  const sdkUrl = pathToFileURL(join(REPO_ROOT, "sdks", "typescript", "dist", "index.js")).href;
  const code = `
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { DosLawClient } from ${JSON.stringify(sdkUrl)};
import * as claudeMod from ${JSON.stringify(moduleUrl)};
${scriptBody}
`;
  const res = await runNode(["--experimental-strip-types", "--input-type=module", "-e", code], {
    envOverrides,
  });
  assert.equal(res.status, 0, `TS probe failed:\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
  return res;
}

function readRequestBody(req) {
  return new Promise((resolvePromise, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolvePromise(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function withLoopbackServer(handler, fn) {
  const sockets = new Set();
  const server = createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch((err) => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            code: "INTERNAL_ERROR",
            message: err instanceof Error ? err.message : String(err),
          },
        })
      );
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    return await fn(baseUrl);
  } finally {
    for (const socket of sockets) {
      socket.destroy();
    }
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
}

describe("Claude Agent SDK TypeScript template (examples/typescript/integration-claude-agent.ts)", () => {
  it("runs --offline and DOS_OFFLINE=1 loopback workflow cleanly and fails closed without DOS_API_KEY", async () => {
    assert.equal(existsSync(LOCAL_CLI_DIST), true, "Build sdks/typescript before running tests.");

    const offlineProc = await runNode(["--experimental-strip-types", CLAUDE_AGENT_EXAMPLE, "--offline"]);
    assert.equal(offlineProc.status, 0, offlineProc.stderr);
    assert.ok(offlineProc.stdout.includes("Mode: offline"));
    assert.ok(offlineProc.stdout.includes("Anthropic tools (17):"));
    assert.ok(offlineProc.stdout.includes("Streamable HTTP MCP endpoint: https://api.dos.ai/mcp/law"));
    assert.ok(offlineProc.stdout.includes("Citation verdict: supported"));
    assert.ok(offlineProc.stdout.includes("PostToolUse verified citations: 1"));
    assert.ok(offlineProc.stdout.includes("Paid tools blocked in Knowledge mode: true"));
    assert.ok(offlineProc.stdout.includes("Execution obligations approved: 1"));

    const envOfflineProc = await runNode(["--experimental-strip-types", CLAUDE_AGENT_EXAMPLE], {
      envOverrides: { DOS_OFFLINE: "1" },
    });
    assert.equal(envOfflineProc.status, 0, envOfflineProc.stderr);
    assert.ok(envOfflineProc.stdout.includes("Mode: offline"));

    const missingKeyProc = await runNode(["--experimental-strip-types", CLAUDE_AGENT_EXAMPLE]);
    assert.equal(missingKeyProc.status, 1);
    assert.match(missingKeyProc.stderr, /DOS_API_KEY/);
  });

  it("generates Streamable HTTP MCP config targeting https://api.dos.ai/mcp/law with knowledge vs execution split", async () => {
    await runTsModuleProbe(`
      const knowledgeMcp = claudeMod.createClaudeAgentMcpConfig({ mode: "knowledge" });
      assert.equal(knowledgeMcp.mcpServers["dos-law"].type, "http");
      assert.equal(knowledgeMcp.mcpServers["dos-law"].url, "https://api.dos.ai/mcp/law");
      assert.equal(knowledgeMcp.mcpServers["dos-law"].headers["MCP-Protocol-Version"], "2025-03-26");
      assert.equal(knowledgeMcp.mcpServers["dos-law"].headers.Authorization, "Bearer \${DOS_API_KEY}");
      assert.equal(knowledgeMcp.allowedTools.length, 17);
      for (const toolName of [
        "search_precedents",
        "get_precedent",
        "search_templates",
        "get_template",
        "search_hs_codes",
        "get_hs_tariff",
        "search_procedures",
        "get_procedure",
      ]) {
        assert.ok(
          knowledgeMcp.allowedTools.includes("mcp__dos-law__" + toolName),
          "Expected knowledge MCP allowedTools to include " + toolName
        );
      }
      assert.deepEqual(knowledgeMcp.disallowedTools, [
        "mcp__dos-law__check_obligations",
        "mcp__dos-law__subscribe_changes",
        "mcp__dos-law__assess_regulatory_impact",
        "mcp__dos-law__check_business_risk",
        "mcp__dos-law__check_invoice_vendor_risk",
      ]);

      const fullExecMcp = claudeMod.createClaudeAgentMcpConfig({
        mode: "execution",
        allowSubscribeChanges: true,
      });
      assert.equal(fullExecMcp.allowedTools.length, 22);
      assert.equal(fullExecMcp.disallowedTools.length, 0);

      // Knowledge PreToolUse hook blocks all 5 paid tools and allows new HS/TTHC tools
      const preHookKnowledge = claudeMod.createModePreToolUseHook("knowledge", {
        serverName: "dos-law",
      });
      for (const paidTool of claudeMod.PAID_EXECUTION_TOOL_NAMES) {
        const denied = await preHookKnowledge({
          hook_event_name: "PreToolUse",
          tool_name: "mcp__dos-law__" + paidTool,
          tool_input: {},
        });
        assert.equal(
          denied.hookSpecificOutput?.permissionDecision,
          "deny",
          "Expected knowledge PreToolUse hook to deny " + paidTool
        );
      }
      for (const freeTool of [
        "search_hs_codes",
        "get_hs_tariff",
        "search_procedures",
        "get_procedure",
      ]) {
        const allowed = await preHookKnowledge({
          hook_event_name: "PreToolUse",
          tool_name: "mcp__dos-law__" + freeTool,
          tool_input: {},
        });
        assert.equal(allowed.decision, undefined);
      }

      // Bilingual non-professional-advice disclaimer guard fails closed
      assert.ok(claudeMod.CLAUDE_AGENT_KNOWLEDGE_PROMPT.toLowerCase().includes("không phải tư vấn pháp lý"));
      assert.ok(claudeMod.CLAUDE_AGENT_EXECUTION_PROMPT.toLowerCase().includes("not legal advice"));
      assert.throws(
        () => claudeMod.assertNonProfessionalAdviceDisclaimer({ en: "info", vi: "tham khảo" }),
        /MISSING_DISCLAIMER|Fail-closed disclaimer guard/
      );

      // Offline loopback mock executes all 4 new HS/TTHC tools cleanly
      const mockSrv = await claudeMod.startClaudeAgentOfflineMockServer();
      try {
        const offlineClient = new DosLawClient({
          apiKey: claudeMod.OFFLINE_DEMO_API_KEY,
          baseUrl: mockSrv.baseUrl,
          maxRetries: 0,
        });
        const knowledgeTb = claudeMod.buildClaudeAgentLawToolbox(offlineClient, { mode: "knowledge" });
        assert.equal(knowledgeTb.toolNames.length, 17);
        const hsSearch = await knowledgeTb.executeTool("search_hs_codes", {
          query: "máy tính xách tay",
          chapter: "84",
        });
        assert.equal(hsSearch.items[0].code, "84713020");
        const hsDetail = await knowledgeTb.executeTool("get_hs_tariff", {
          hs_code: "84713020",
          regime: "EVFTA",
        });
        assert.equal(hsDetail.best_fta_regime, "EVFTA");
        const procSearch = await knowledgeTb.executeTool("search_procedures", {
          q: "đăng ký doanh nghiệp",
          level: "province",
        });
        assert.equal(procSearch.items[0].procedure_code, "2.002043.H26");
        const procDetail = await knowledgeTb.executeTool("get_procedure", {
          code_or_slug: "2.002043.H26",
          as_of_date: "2025-12-31",
        });
        assert.equal(procDetail.legal_bases[0].doc_number, "01/2021/NĐ-CP");
      } finally {
        await mockSrv.close();
      }

      const execOpts = claudeMod.createClaudeSdkQueryOptions({
        mode: "execution",
        apiKey: "dos_sk_test_mock_token",
      });
      assert.ok(execOpts.allowedTools.includes("mcp__dos-law__check_obligations"));
      assert.ok(execOpts.disallowedTools.includes("mcp__dos-law__subscribe_changes"));
      assert.equal(
        execOpts.mcpServers["dos-law"].headers.Authorization,
        "Bearer dos_sk_test_mock_token"
      );

      assert.throws(
        () => claudeMod.createClaudeAgentMcpConfig({ endpoint: "http://api.dos.ai/mcp/law" }),
        /Invalid MCP endpoint/
      );
      assert.throws(
        () => claudeMod.createClaudeAgentMcpConfig({ endpoint: "https://user:pass@api.dos.ai/mcp/law" }),
        /Invalid MCP endpoint/
      );

      assert.throws(
        () => claudeMod.createClaudeSdkQueryOptions({ apiKey: "   " }),
        /requires a non-empty apiKey/
      );
      assert.throws(
        () => claudeMod.createClaudeAgentMcpConfig({ serverName: "bad__name" }),
        /Invalid MCP serverName/
      );

      const client = new DosLawClient({ apiKey: "dos_sk_test_mock", baseUrl: "http://127.0.0.1:1" });
      assert.throws(
        () => claudeMod.buildClaudeAgentLawToolbox(client, { mode: "knowledge", includePaid: true }),
        /Knowledge mode cannot enable paid execution tools/
      );
      assert.throws(
        () =>
          claudeMod.buildClaudeAgentLawToolbox(client, {
            mode: "knowledge",
            allowSubscribeChanges: true,
          }),
        /Knowledge mode cannot enable subscribe_changes/
      );

      // Execution mode disables subscribe_changes by default unless allowSubscribeChanges: true
      const defaultExecToolbox = claudeMod.buildClaudeAgentLawToolbox(client, { mode: "execution" });
      assert.ok(defaultExecToolbox.toolNames.includes("check_obligations"));
      assert.equal(defaultExecToolbox.toolNames.includes("subscribe_changes"), false);

      const optInExecToolbox = claudeMod.buildClaudeAgentLawToolbox(client, {
        mode: "execution",
        allowSubscribeChanges: true,
      });
      assert.equal(optInExecToolbox.toolNames.includes("subscribe_changes"), true);
    `);
  });

  it("enforces strict fail-closed verify_citation PostToolUse guard, PreToolUse isolation, and Execution obligations gate", async () => {
    await runTsModuleProbe(`
      const ledger = [];
      const postHookThrow = claudeMod.createVerifyCitationPostHook({
        mode: "knowledge",
        failMode: "throw",
        ledger,
      });
      const postHookBlock = claudeMod.createVerifyCitationPostHook({
        mode: "knowledge",
        failMode: "block",
        ledger: [],
      });

      // Valid supported citation (MCP content wrapper shape) passes and records to ledger
      const okOut = await postHookThrow({
        hook_event_name: "PostToolUse",
        tool_name: "mcp__dos-law__verify_citation",
        tool_input: {
          cited_doc_number: "123/2020/NĐ-CP",
          cited_article: "Điều 11",
          as_of_date: "2025-12-31",
        },
        tool_response: {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: true,
                evidence_pack: {
                  query_as_of_date: "2025-12-31",
                  answer_mode: "knowledge",
                  confidence: "high",
                  evidence: [{ node_uri: "vn/nd/2020/123-nd-cp/art-11", effectiveness_at_date: "effective" }],
                  wiki_context: [],
                  warnings: [],
                },
              }),
            },
          ],
        },
      });
      assert.match(okOut.hookSpecificOutput?.additionalContext ?? "", /Citation verified/);
      assert.equal(ledger.length, 1);
      assert.throws(
        () =>
          claudeMod.assertTurnHasVerifiedCitations(ledger, {
            answerText: "Theo 123/2020/NĐ-CP và 999/2024/NĐ-CP.",
          }),
        /unverified document/
      );
      assert.throws(
        () =>
          claudeMod.assertTurnHasVerifiedCitations(ledger, {
            answerText: "Theo Điều 99 Nghị định 123/2020/NĐ-CP.",
          }),
        /unverified article/
      );
      assert.throws(
        () =>
          claudeMod.assertTurnHasVerifiedCitations(ledger, {
            answerText: "Xem vn/nd/2020/123-nd-cp/art-11 và vn/nd/2024/999-nd-cp.",
          }),
        /unverified Canonical URI/
      );
      claudeMod.assertTurnHasVerifiedCitations(ledger, {
        consume: false,
        answerText: "Theo 123/2020/NĐ-CP (vn/nd/2020/123-nd-cp/art-11).",
      });
      // Cross-document article pairing check: Điều 5 verified only for 59/2020/QH14 must not pass under 123/2020/NĐ-CP
      const pairedLedger = [
        ...ledger,
        {
          citedDocNumber: "59/2020/QH14",
          citedArticle: "Điều 5",
          verdict: "supported",
          citationExists: true,
          effectiveOnDate: true,
          resolvedNodeUri: "vn/luat/2020/59-qh14/art-5",
        },
      ];
      assert.throws(
        () =>
          claudeMod.assertTurnHasVerifiedCitations(pairedLedger, {
            answerText: "Theo Điều 5 Nghị định 123/2020/NĐ-CP.",
          }),
        /unverified article/
      );
      assert.throws(
        () =>
          claudeMod.assertTurnHasVerifiedCitations(pairedLedger, {
            answerText: "Theo 59/2020/QH14 (Điều 11) và 123/2020/NĐ-CP (Điều 5).",
          }),
        /unverified article/
      );
      claudeMod.assertTurnHasVerifiedCitations(pairedLedger, {
        answerText: "Theo Điều 11 Nghị định 123/2020/NĐ-CP và 59/2020/QH14 (Điều 5).",
      });
      // Plain array-shaped MCP content block tool_response is also unwrapped cleanly
      const arrayLedger = [];
      const postHookArray = claudeMod.createVerifyCitationPostHook({
        mode: "knowledge",
        failMode: "throw",
        ledger: arrayLedger,
      });
      await postHookArray({
        hook_event_name: "PostToolUse",
        tool_name: "mcp__dos-law__verify_citation",
        tool_input: { cited_doc_number: "123/2020/NĐ-CP", cited_article: "Điều 11", as_of_date: "2025-12-31" },
        tool_response: [
          {
            type: "text",
            text: JSON.stringify({
              verdict: "supported",
              citation_exists: true,
              effective_on_date: true,
              evidence_pack: {
                confidence: "high",
                evidence: [{ node_uri: "vn/nd/2020/123-nd-cp/art-11", effectiveness_at_date: "effective" }],
              },
            }),
          },
        ],
      });
      assert.equal(arrayLedger.length, 1);

      // Short document form check ("Nghị định 99/2021" rejected, verified short form & month/year dates pass)
      assert.throws(
        () =>
          claudeMod.assertTurnHasVerifiedCitations(ledger, {
            answerText: "Theo Nghị định 99/2021.",
          }),
        /unverified document/
      );
      claudeMod.assertTurnHasVerifiedCitations(ledger, {
        answerText: "Theo Nghị định 123/2020 (Điều 11), hiệu lực từ tháng 07/2022.",
      });

      claudeMod.assertTurnHasVerifiedCitations(ledger, {
        consume: true,
        answerText: "Theo 123/2020/NĐ-CP (vn/nd/2020/123-nd-cp/art-11).",
      });
      assert.equal(ledger.length, 0);
      assert.throws(() => claudeMod.assertTurnHasVerifiedCitations(ledger), /NO_VERIFIED_CITATIONS|cannot be released/);

      // Fail-closed rejections: missing fields, isError, not_found, expired, contradicted, null effective_on_date with as_of_date
      for (const badPayload of [
        { verdict: "not_found", citation_exists: false, effective_on_date: null, evidence_pack: { confidence: "insufficient_evidence", evidence: [] } },
        { verdict: "expired", citation_exists: true, effective_on_date: false, evidence_pack: { confidence: "high", evidence: [{ effectiveness_at_date: "expired" }] } },
        { verdict: "contradicted", citation_exists: true, effective_on_date: true, evidence_pack: { confidence: "high", evidence: [{ effectiveness_at_date: "effective" }] } },
        { verdict: "supported", citation_exists: false, effective_on_date: true, evidence_pack: { confidence: "high", evidence: [{ effectiveness_at_date: "effective" }] } },
        { verdict: "supported", citation_exists: true, effective_on_date: false, evidence_pack: { confidence: "high", evidence: [{ effectiveness_at_date: "effective" }] } },
        { verdict: "supported", citation_exists: true, evidence_pack: { confidence: "high", evidence: [{ effectiveness_at_date: "effective" }] } },
        { verdict: "supported", citation_exists: true, effective_on_date: null, evidence_pack: { confidence: "high", evidence: [{ effectiveness_at_date: "effective" }] } },
        { verdict: "supported", citation_exists: true, effective_on_date: true },
        { verdict: "supported", citation_exists: true, effective_on_date: true, evidence_pack: { confidence: "high", evidence: [] } },
        { isError: true, content: [{ type: "text", text: "Upstream failure" }] },
        { verdict: "partially_supported", citation_exists: true, effective_on_date: true, evidence_pack: { confidence: "high", evidence: [{ effectiveness_at_date: "effective" }] } },
      ]) {
        await assert.rejects(
          () =>
            postHookThrow({
              hook_event_name: "PostToolUse",
              tool_name: "verify_citation",
              tool_input: { cited_doc_number: "999/2020/NĐ-CP", as_of_date: "2025-12-31" },
              tool_response: badPayload,
            }),
          (err) => err instanceof claudeMod.CitationGuardError
        );

        const blocked = await postHookBlock({
          hook_event_name: "PostToolUse",
          tool_name: "mcp__dos__law__verify_citation",
          tool_input: { cited_doc_number: "999/2020/NĐ-CP", as_of_date: "2025-12-31" },
          tool_response: badPayload,
        });
        assert.equal(blocked.decision, "block");
      }

      // search_laws non-JSON error payload handled cleanly by failMode
      const searchErrBlocked = await postHookBlock({
        hook_event_name: "PostToolUse",
        tool_name: "search_laws",
        tool_response: { isError: true, content: [{ type: "text", text: "Upstream 503" }] },
      });
      assert.equal(searchErrBlocked.decision, "block");

      // search_laws insufficient_evidence injects abstention context
      const abstainHint = await postHookThrow({
        hook_event_name: "PostToolUse",
        tool_name: "search_laws",
        tool_response: { confidence: "insufficient_evidence", evidence: [], warnings: [] },
      });
      assert.match(abstainHint.hookSpecificOutput?.additionalContext ?? "", /Abstain/);

      // PreToolUse must NEVER auto-allow unrelated tools (Bash, Edit, mcp__other__x) and respects greedy server__tool normalization
      const knowledgePre = claudeMod.createModePreToolUseHook("knowledge", { serverName: "dos-law" });
      for (const unrelated of ["Bash", "Edit", "Write", "WebFetch", "mcp__other__read_file"]) {
        const res = await knowledgePre({
          hook_event_name: "PreToolUse",
          tool_name: unrelated,
          tool_input: { command: "rm -rf /" },
        });
        assert.deepEqual(res, {});
      }
      const allowedLawPre = await knowledgePre({
        hook_event_name: "PreToolUse",
        tool_name: "mcp__dos-law__search_laws",
        tool_input: { query: "test" },
      });
      assert.deepEqual(allowedLawPre, {});

      const denyOb = await knowledgePre({
        hook_event_name: "PreToolUse",
        tool_name: "mcp__dos-law__check_obligations",
        tool_input: {},
      });
      assert.equal(denyOb.hookSpecificOutput?.permissionDecision, "deny");

      const knowledgeAnyServerPre = claudeMod.createModePreToolUseHook("knowledge");
      const denyDoubleUnderscoreServer = await knowledgeAnyServerPre({
        hook_event_name: "PreToolUse",
        tool_name: "mcp__dos__law__check_obligations",
        tool_input: {},
      });
      assert.equal(denyDoubleUnderscoreServer.hookSpecificOutput?.permissionDecision, "deny");

      const execPre = claudeMod.createModePreToolUseHook("execution", { allowSubscribeChanges: true });
      const sanitizedSub = await execPre({
        hook_event_name: "PreToolUse",
        tool_name: "subscribe_changes",
        tool_input: {
          domains: ["tax"],
          webhook_url: "https://example.com/hook",
          tenant_org_id: "spoofed_tenant",
        },
      });
      assert.equal(sanitizedSub.hookSpecificOutput?.permissionDecision, undefined);
      assert.equal("tenant_org_id" in (sanitizedSub.hookSpecificOutput?.updatedInput ?? {}), false);

      // Execution gate validates human_approved + valid Gold UUID source_version_ids + no stale warnings
      const validUuid = "01950000-0000-7000-8000-000000000123";
      assert.throws(
        () => claudeMod.validateExecutionObligations({ period_ym: "2026-01", obligations: [] }),
        /Execution gate blocked/
      );
      assert.throws(
        () =>
          claudeMod.validateExecutionObligations({
            period_ym: "2026-01",
            obligations: [{ rule_code: "R1", status: "draft", source_version_ids: [validUuid] }],
          }),
        /not human_approved/
      );
      for (const badIds of [[], [null], [""], ["not-a-uuid"]]) {
        assert.throws(
          () =>
            claudeMod.validateExecutionObligations({
              period_ym: "2026-01",
              obligations: [{ rule_code: "R1", status: "human_approved", source_version_ids: badIds }],
            }),
          /Gold UUID source_version_ids/
        );
      }
      assert.throws(
        () =>
          claudeMod.validateExecutionObligations({
            period_ym: "2026-01",
            obligations: [{ rule_code: "R1", status: "human_approved", source_version_ids: [validUuid] }],
            warnings: ["stale dependency detected for VAT rule"],
          }),
        /stale.*dependency/
      );
    `);
  });

  it("executes multi-round Anthropic Messages tool loop with PostToolUse verify_citation guard", async () => {
    await runTsModuleProbe(`
      let anthropicRound = 0;
      const mockFetch = async (url, init) => {
        const target = String(url);
        if (target.endsWith("/v1/messages")) {
          anthropicRound += 1;
          const body = JSON.parse(String(init?.body ?? "{}"));
          assert.equal(body.tools.length, 17);
          if (anthropicRound === 1) {
            return new Response(
              JSON.stringify({
                content: [
                  {
                    type: "tool_use",
                    id: "tu_1",
                    name: "search_laws",
                    input: { query: "hóa đơn điện tử", as_of_date: "2025-12-31" },
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } }
            );
          }
          if (anthropicRound === 2) {
            return new Response(
              JSON.stringify({
                content: [
                  {
                    type: "tool_use",
                    id: "tu_2",
                    name: "verify_citation",
                    input: {
                      claim_text: "Hóa đơn điện tử từ máy tính tiền",
                      cited_doc_number: "123/2020/NĐ-CP",
                      cited_article: "Điều 11",
                      as_of_date: "2025-12-31",
                    },
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } }
            );
          }
          return new Response(
            JSON.stringify({
              content: [{ type: "text", text: "Verified answer citing 123/2020/NĐ-CP." }],
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }

        if (target.endsWith("/search")) {
          return new Response(
            JSON.stringify({
              query_as_of_date: "2025-12-31",
              answer_mode: "knowledge",
              confidence: "high",
              evidence: [
                {
                  node_uri: "vn/nd/2020/123-nd-cp/art-11",
                  doc_number: "123/2020/NĐ-CP",
                  version_id: "01950000-0000-7000-8000-000000000123",
                  quality_tier: "gold",
                  effectiveness_at_date: "effective",
                  valid_range: ["2022-07-01", null],
                  excerpt: "Hóa đơn điện tử từ máy tính tiền",
                  official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                  related_modifications: [],
                },
              ],
              wiki_context: [],
              warnings: [],
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }

        if (target.endsWith("/citations/verify")) {
          return new Response(
            JSON.stringify({
              verdict: "supported",
              citation_exists: true,
              effective_on_date: true,
              evidence_pack: {
                query_as_of_date: "2025-12-31",
                answer_mode: "knowledge",
                confidence: "high",
                evidence: [
                  {
                    node_uri: "vn/nd/2020/123-nd-cp/art-11",
                    doc_number: "123/2020/NĐ-CP",
                    version_id: "01950000-0000-7000-8000-000000000123",
                    quality_tier: "gold",
                    effectiveness_at_date: "effective",
                    valid_range: ["2022-07-01", null],
                    excerpt: "Hóa đơn điện tử từ máy tính tiền",
                    official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                    related_modifications: [],
                  },
                ],
                wiki_context: [],
                warnings: [],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }

        throw new Error("Unexpected URL " + target);
      };

      const dosClient = new DosLawClient({
        apiKey: "dos_sk_mock_loop",
        baseUrl: "https://api.dos.ai/v1/law",
        fetch: mockFetch,
        maxRetries: 0,
      });
      const res = await claudeMod.runAnthropicMessagesLoopWithHooks({
        dosClient,
        anthropicApiKey: "sk-ant-mock-loop",
        prompt: "Tra cứu Nghị định 123/2020/NĐ-CP",
        fetchImpl: mockFetch,
      });
      assert.equal(res.rounds, 3);
      assert.deepEqual(res.toolCalls, ["search_laws", "verify_citation"]);
      assert.equal(res.verifiedCitations.length, 1);
      assert.equal(res.abstained, false);
      assert.ok(res.answer.includes("123/2020/NĐ-CP"));

      // Rejects insecure plain http:// anthropicBaseUrl
      await assert.rejects(
        () =>
          claudeMod.runAnthropicMessagesLoopWithHooks({
            dosClient,
            anthropicApiKey: "sk-ant-mock-loop",
            anthropicBaseUrl: "http://api.anthropic.com",
            prompt: "test",
            fetchImpl: mockFetch,
          }),
        /Invalid anthropicBaseUrl/
      );

      // Execution mode fails closed if model emits advice without calling check_obligations
      await assert.rejects(
        () =>
          claudeMod.runAnthropicMessagesLoopWithHooks({
            dosClient,
            anthropicApiKey: "sk-ant-mock-loop",
            mode: "execution",
            prompt: "File VAT.",
            fetchImpl: async () =>
              Response.json({ content: [{ type: "text", text: "File VAT by Jan 20." }] }),
          }),
        /Execution gate blocked/
      );

      // insufficient_evidence abstention in Knowledge loop: blocks fabricated citations, allows clean abstention
      let abstainRound = 0;
      const insufficientFetch = async (url, init) => {
        if (String(url).endsWith("/v1/messages")) {
          abstainRound += 1;
          if (abstainRound === 1) {
            return Response.json({
              content: [
                {
                  type: "tool_use",
                  id: "tu_abs",
                  name: "search_laws",
                  input: { query: "unknown topic", as_of_date: "2025-12-31" },
                },
              ],
            });
          }
          const parsedBody = JSON.parse(String(init?.body ?? "{}"));
          const lastUserBlocks = parsedBody.messages[parsedBody.messages.length - 1].content;
          assert.match(JSON.stringify(lastUserBlocks), /Abstain clearly/);
          return Response.json({
            content: [{ type: "text", text: "Insufficient evidence to answer safely." }],
          });
        }
        return Response.json({
          query_as_of_date: "2025-12-31",
          answer_mode: "knowledge",
          confidence: "insufficient_evidence",
          evidence: [],
          wiki_context: [],
          warnings: [],
        });
      };
      const abstainClient = new DosLawClient({
        apiKey: "dos_sk_mock_abs",
        baseUrl: "https://api.dos.ai/v1/law",
        fetch: insufficientFetch,
        maxRetries: 0,
      });
      const abstainRes = await claudeMod.runAnthropicMessagesLoopWithHooks({
        dosClient: abstainClient,
        anthropicApiKey: "sk-ant-mock-abs",
        prompt: "Unknown query",
        fetchImpl: insufficientFetch,
      });
      assert.equal(abstainRes.abstained, true);

      // Bare "Điều N" citation also violates insufficient_evidence abstention
      abstainRound = 0;
      const abstainArticleLeakFetch = async (url) => {
        if (String(url).endsWith("/v1/messages")) {
          abstainRound += 1;
          if (abstainRound === 1) {
            return Response.json({
              content: [
                {
                  type: "tool_use",
                  id: "tu_abs_art",
                  name: "search_laws",
                  input: { query: "unknown topic", as_of_date: "2025-12-31" },
                },
              ],
            });
          }
          return Response.json({
            content: [{ type: "text", text: "Theo Điều 11, mức phạt áp dụng như sau." }],
          });
        }
        return insufficientFetch(url);
      };
      await assert.rejects(
        () =>
          claudeMod.runAnthropicMessagesLoopWithHooks({
            dosClient: abstainClient,
            anthropicApiKey: "sk-ant-mock-abs",
            prompt: "Unknown query",
            fetchImpl: abstainArticleLeakFetch,
          }),
        (err) => err instanceof claudeMod.CitationGuardError && err.code === "ABSTAIN_VIOLATED"
      );

      // Default failMode:"block" in Messages loop returns is_error tool_result when verify_citation contradicts, and still fails closed at turn end
      let blockRound = 0;
      let sawBlockedToolResult = false;
      const contradictFetch = async (url, init) => {
        if (String(url).endsWith("/v1/messages")) {
          blockRound += 1;
          if (blockRound === 1) {
            return Response.json({
              content: [
                {
                  type: "tool_use",
                  id: "tu_c",
                  name: "verify_citation",
                  input: { claim_text: "bad", cited_doc_number: "999/2020/NĐ-CP" },
                },
              ],
            });
          }
          const parsedBody = JSON.parse(String(init?.body ?? "{}"));
          const lastUser = parsedBody.messages[parsedBody.messages.length - 1].content;
          if (lastUser?.[0]?.is_error === true) {
            sawBlockedToolResult = true;
          }
          return Response.json({
            content: [{ type: "text", text: "Unable to verify." }],
          });
        }
        return Response.json({
          verdict: "contradicted",
          citation_exists: true,
          effective_on_date: true,
          evidence_pack: {
            query_as_of_date: "2025-12-31",
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [{ node_uri: "vn/nd/2020/999-nd-cp", effectiveness_at_date: "effective" }],
            wiki_context: [],
            warnings: [],
          },
        });
      };
      const contradictClient = new DosLawClient({
        apiKey: "dos_sk_mock_contra",
        baseUrl: "https://api.dos.ai/v1/law",
        fetch: contradictFetch,
        maxRetries: 0,
      });
      await assert.rejects(
        () =>
          claudeMod.runAnthropicMessagesLoopWithHooks({
            dosClient: contradictClient,
            anthropicApiKey: "sk-ant-mock-contra",
            prompt: "Verify bad citation",
            fetchImpl: contradictFetch,
          }),
        (err) => err instanceof claudeMod.CitationGuardError && err.code === "NO_VERIFIED_CITATIONS"
      );
      assert.equal(sawBlockedToolResult, true);
    `);
  });
});

describe(".pre-commit-hooks.yaml schema and scripts/precommit-audit-citations.mjs security", () => {
  it("defines valid standard & strict hooks in .pre-commit-hooks.yaml with executable script", () => {
    const rawYaml = readFileSync(PRECOMMIT_YAML, "utf8");
    assert.equal(/\blaw\.dos\.ai\b/i.test(rawYaml), false);

    const parsed = parseSimpleYaml(rawYaml);
    assert.equal(Array.isArray(parsed), true);
    assert.equal(parsed.length, 2);

    const stdHook = parsed.find((h) => h.id === "dos-law-audit-citations");
    const strictHook = parsed.find((h) => h.id === "dos-law-audit-citations-strict");
    assert.ok(stdHook, "Missing dos-law-audit-citations hook");
    assert.ok(strictHook, "Missing dos-law-audit-citations-strict hook");

    assert.equal(stdHook.entry, "scripts/precommit-audit-citations.mjs");
    assert.equal(stdHook.language, "script");
    assert.equal(strictHook.entry, "scripts/precommit-audit-citations.mjs --strict");
    assert.equal(strictHook.language, "script");

    for (const hook of [stdHook, strictHook]) {
      assert.ok(typeof hook.name === "string" && hook.name.length > 0);
      assert.ok(typeof hook.description === "string" && hook.description.length > 0);
      assert.deepEqual(hook.types, ["text"]);
      const filesRe = new RegExp(hook.files);
      assert.equal(filesRe.test("docs/legal.md"), true);
      assert.equal(filesRe.test("contracts/memo.txt"), true);
      assert.equal(filesRe.test("src/index.ts"), false);
    }

    const mode = statSync(PRECOMMIT_SCRIPT).mode;
    assert.ok((mode & 0o111) !== 0, "scripts/precommit-audit-citations.mjs must be executable");
    const firstLine = readFileSync(PRECOMMIT_SCRIPT, "utf8").split(/\r?\n/)[0];
    assert.equal(firstLine, "#!/usr/bin/env node");
  });

  it("blocks .. traversal, out-of-repo paths, and symlinks escaping repo root", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "dos-luat-precommit-paths-"));
    try {
      const repo = join(tempRoot, "repo");
      const repoLink = join(tempRoot, "repo-link");
      const outside = join(tempRoot, "outside");
      mkdirSync(join(repo, "docs"), { recursive: true });
      mkdirSync(outside, { recursive: true });

      writeFileSync(join(repo, "README.md"), "# Root\n", "utf8");
      writeFileSync(join(repo, "..notes.md"), "# Leading double-dot filename\n", "utf8");
      writeFileSync(join(repo, "docs", "policy.md"), "Policy\n", "utf8");
      writeFileSync(join(outside, "secret.md"), "Secret\n", "utf8");

      symlinkSync(join(outside, "secret.md"), join(repo, "docs", "evil-link.md"));
      symlinkSync(outside, join(repo, "docs", "evil-dir"));
      symlinkSync(repo, repoLink);

      const okResolved = resolveRepoFilePaths(["README.md", "..notes.md", "docs/./policy.md"], repo);
      assert.deepEqual(
        okResolved.files.map((f) => f.relPath),
        ["..notes.md", "docs/policy.md", "README.md"]
      );

      // Symlinked repo root + absolute path inside symlinked root (macOS /var vs /private/var)
      const macResolved = resolveRepoFilePaths([`${repoLink}/docs/policy.md`], repoLink);
      assert.deepEqual(
        macResolved.files.map((f) => f.relPath),
        ["docs/policy.md"]
      );

      for (const bad of [
        "../outside/secret.md",
        "docs/../../outside/secret.md",
        "docs/../README.md",
        "docs/evil-link.md",
        "docs/evil-dir/secret.md",
        "/etc/passwd",
        join(outside, "secret.md"),
        "-",
        "",
        "docs",
        "missing.md",
        "docs/bad\0file.md",
      ]) {
        assert.throws(
          () => resolveRepoFilePaths([bad], repo),
          /.+/,
          `Expected path rejection for "${bad}"`
        );
      }
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("never executes untrusted consumer workspace cli.js and falls back to pinned npx @dos.ai/law@0.51.0", () => {
    const consumerPlantedCli = resolve("/consumer-repo", "sdks/typescript/dist/cli.js");
    const trustedCli = resolve("/hook-repo", "sdks/typescript/dist/cli.js");

    const untrustedIgnored = resolvePrecommitCliInvocation({
      scriptDir: "/other-hook-repo/scripts",
      exists: (p) => p === consumerPlantedCli,
      execPath: "/usr/local/bin/node",
      platform: "linux",
    });
    assert.equal(untrustedIgnored.source, "npx");
    assert.equal(untrustedIgnored.cliPath, null);
    assert.equal(untrustedIgnored.packageSpec, "@dos.ai/law@0.51.0");

    const trustedInv = resolvePrecommitCliInvocation({
      scriptDir: "/hook-repo/scripts",
      exists: (p) => p === trustedCli,
      execPath: "/usr/local/bin/node",
    });
    assert.equal(trustedInv.source, "trusted-repo");
    assert.deepEqual(trustedInv.baseArgs, [trustedCli]);

    const winNpxCli = win32.join("C:\\Program Files\\nodejs", "node_modules", "npm", "bin", "npx-cli.js");
    const winInv = resolvePrecommitCliInvocation({
      scriptDir: "/tmp/hook/scripts",
      exists: (p) => p === winNpxCli,
      execPath: "C:\\Program Files\\nodejs\\node.exe",
      platform: "win32",
    });
    assert.equal(winInv.source, "npx");
    assert.equal(winInv.command, "C:\\Program Files\\nodejs\\node.exe");
    assert.deepEqual(winInv.baseArgs, [
      winNpxCli,
      "--yes",
      "--package",
      "@dos.ai/law@0.51.0",
      "dos-law-check",
    ]);
    assert.throws(
      () =>
        resolvePrecommitCliInvocation({
          scriptDir: "/tmp/hook/scripts",
          exists: () => false,
          execPath: "C:\\Program Files\\nodejs\\node.exe",
          platform: "win32",
        }),
      /npx-cli\.js/
    );
  });

  it("validates flags, URLs, strict-mode invariants, and invokes execFileSync safely without shell", async () => {
    assert.equal(isAllowedEndpointUrl("https://api.dos.ai/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://127.0.0.1:8787/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://api.dos.ai/v1/law"), false);
    assert.equal(isAllowedEndpointUrl("https://user:pass@api.dos.ai/v1/law"), false);

    assert.throws(() => parsePrecommitArgs(["--live", "--offline"], {}), /Cannot combine/);
    assert.throws(() => parsePrecommitArgs(["--strict", "--offline"], {}), /Cannot combine/);
    assert.throws(() => parsePrecommitArgs(["--strict"], {}), /Strict mode/);
    assert.throws(() => parsePrecommitArgs(["--live"], {}), /Live mode/);
    assert.throws(() => parsePrecommitArgs(["--as-of", "2026-02-29"], {}), /Invalid --as-of/);
    assert.throws(() => parsePrecommitArgs(["--base-url", "http://example.com"], {}), /Invalid --base-url/);
    assert.throws(() => parsePrecommitArgs(["--api-key-env", "1BAD"], {}), /Invalid --api-key-env/);
    assert.throws(() => parsePrecommitArgs(["--api-key-env", "BAD=ENV"], {}), /Invalid --api-key-env/);
    assert.equal(parsePrecommitArgs(["--api-key-env", "toString", "docs/a.md"], {}).mode, "offline");

    const defaultOffline = parsePrecommitArgs(["docs/a.md"], {});
    assert.equal(defaultOffline.mode, "offline");

    const autoLive = parsePrecommitArgs(["docs/a.md"], { DOS_API_KEY: "dos_sk_env_key" });
    assert.equal(autoLive.mode, "live");

    const forcedOffline = parsePrecommitArgs(["--offline", "docs/a.md"], {
      DOS_API_KEY: "dos_sk_env_key",
    });
    assert.equal(forcedOffline.mode, "offline");

    assert.equal(isCitationFailure({ status: "EXTRACTED", invalid: false }, false), false);
    assert.equal(isCitationFailure({ status: "EXTRACTED", invalid: false }, true), true);
    assert.equal(isCitationFailure({ status: "VALID", verdict: "contradicted", invalid: false }, true), true);
    // Strict mode requires positive verification evidence (rejects incomplete VALID without effectivenessStatus or verdict)
    assert.equal(
      isCitationFailure({ kind: "canonical_uri", status: "VALID", invalid: false }, true),
      true
    );
    assert.equal(
      isCitationFailure({ kind: "doc_citation", status: "VALID", invalid: false }, true),
      true
    );
    assert.equal(
      isCitationFailure(
        { kind: "canonical_uri", status: "VALID", effectivenessStatus: "effective", invalid: false },
        true
      ),
      false
    );

    // Malformed URI scanner catches //, 3-digit years, uppercase/underscores, trailing slash while allowing valid trailing period, luat.app URLs, and .vn URLs
    const malformed = findMalformedCanonicalUris(
      [
        "Valid: vn/nd/2020/123-nd-cp/art-10.",
        "URL ignored: https://luat.app/vn/nd/2020/123-nd-cp/cl-2/art-10",
        "Official VBPL URL ignored: https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=1",
        "TVPL URL ignored: https://thuvienphapluat.vn/van-ban/a/b",
        "Double slash: vn/nd/2020/123-nd-cp//art-10",
        "Short year: vn/nd/202/123-nd-cp",
        "Bad slug: vn/nd/2020/123_ND",
        "Trailing slash: vn/nd/2020/123-nd-cp/",
      ].join("\n")
    );
    assert.deepEqual(
      malformed.map((m) => m.matchedText),
      [
        "vn/nd/2020/123-nd-cp//art-10",
        "vn/nd/202/123-nd-cp",
        "vn/nd/2020/123_ND",
        "vn/nd/2020/123-nd-cp/",
      ]
    );

    // Fallback npx execution is isolated from consumer workspace cwd and disables lifecycle scripts
    const wsNpx = mkdtempSync(join(tmpdir(), "dos-luat-precommit-npx-"));
    try {
      writeFileSync(join(wsNpx, "doc.md"), "Nghị định 123/2020/NĐ-CP\n", "utf8");
      const npxCalls = [];
      const npxRes = await runPrecommitAudit({
        argv: ["doc.md"],
        cwd: wsNpx,
        env: {},
        scriptDir: join(wsNpx, "no-dist-scripts"),
        stdout: () => {},
        stderr: () => {},
        execFileSyncImpl: (cmd, args, opts) => {
          npxCalls.push({ cmd, args, opts });
          return JSON.stringify({ ok: true, mode: "offline", citations: [] });
        },
      });
      assert.equal(npxRes.exitCode, 0);
      assert.equal(npxCalls.length, 1);
      assert.notEqual(npxCalls[0].opts.cwd, realpathSync(wsNpx));
      assert.equal(npxCalls[0].opts.env.NPM_CONFIG_IGNORE_SCRIPTS, "true");
    } finally {
      rmSync(wsNpx, { recursive: true, force: true });
    }

    // Mock execFileSync verification: shell:false, special chars filename, no --api-key arg, secret redacted
    const ws = mkdtempSync(join(tmpdir(), "dos-luat-precommit-exec-"));
    try {
      const specialFile = join(ws, "memo & (test).md");
      writeFileSync(specialFile, "Nghị định số 123/2020/NĐ-CP\n", "utf8");
      const calls = [];
      const outLines = [];
      const errLines = [];
      const secret = "dos_sk_mock_hook_12";

      const res = await runPrecommitAudit({
        argv: ["--strict", "--as-of", "2026-12-16", "memo & (test).md"],
        cwd: ws,
        env: { DOS_API_KEY: secret },
        stdout: (l) => outLines.push(l),
        stderr: (l) => errLines.push(l),
        execFileSyncImpl: (cmd, args, opts) => {
          calls.push({ cmd, args, opts });
          return JSON.stringify({
            ok: true,
            mode: "live",
            citations: [
              {
                key: "doc:123/2020/ND-CP",
                kind: "doc_citation",
                matchedText: "Nghị định số 123/2020/NĐ-CP",
                status: "VALID",
                verdict: "supported",
                invalid: false,
                lines: [1],
                warnings: [`Note secret ${secret}`],
              },
            ],
          });
        },
      });

      assert.equal(res.exitCode, 0);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].opts.shell, false);
      assert.equal(calls[0].opts.env.DOS_API_KEY, secret);
      assert.equal(calls[0].args.includes("--api-key"), false);
      assert.ok(calls[0].args.includes(realpathSync(specialFile)));
      assert.equal(outLines.join("\n").includes(secret), false);
      assert.equal(errLines.join("\n").includes(secret), false);

      // Deduplicates malformed URI entries already reported by CLI
      const badUriFile = join(ws, "dup-bad.md");
      writeFileSync(badUriFile, "vn/nd/2020/123-nd-cp//art-10\n", "utf8");
      const dupRes = await runPrecommitAudit({
        argv: ["dup-bad.md"],
        cwd: ws,
        env: {},
        stdout: () => {},
        stderr: () => {},
        execFileSyncImpl: () =>
          JSON.stringify({
            ok: true,
            mode: "offline",
            citations: [
              {
                key: "bad-uri:vn/nd/2020/123-nd-cp//art-10",
                kind: "canonical_uri",
                matchedText: "vn/nd/2020/123-nd-cp//art-10",
                canonicalUri: "vn/nd/2020/123-nd-cp//art-10",
                status: "INVALID_URI",
                invalid: true,
                lines: [1],
              },
            ],
          }),
      });
      assert.equal(dupRes.exitCode, 1);
      assert.equal(dupRes.total, 1);
      assert.equal(dupRes.issues, 1);

      // Files > 2 MiB skip with WARN in non-strict mode, fail closed in strict mode
      const hugeFile = join(ws, "huge.md");
      writeFileSync(hugeFile, "a".repeat(2 * 1024 * 1024 + 16), "utf8");
      const nonStrictHugeOut = [];
      const nonStrictHuge = await runPrecommitAudit({
        argv: ["huge.md"],
        cwd: ws,
        env: {},
        stdout: (l) => nonStrictHugeOut.push(l),
        stderr: () => {},
        execFileSyncImpl: () => {
          throw new Error("Should not invoke CLI on skipped >2MiB file");
        },
      });
      assert.equal(nonStrictHuge.exitCode, 0);
      assert.match(nonStrictHugeOut.join("\n"), /WARN: huge\.md:1 \[SKIPPED\]/);

      const strictHuge = await runPrecommitAudit({
        argv: ["--strict", "huge.md"],
        cwd: ws,
        env: { DOS_API_KEY: secret },
        stdout: () => {},
        stderr: () => {},
      });
      assert.equal(strictHuge.exitCode, 1);
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });
});

describe("Pre-commit subprocess offline & live loopback integration", () => {
  it("passes on valid citations/URIs in offline mode, fails on INVALID_URI, and blocks traversal", async () => {
    assert.equal(existsSync(LOCAL_CLI_DIST), true);
    const ws = mkdtempSync(join(tmpdir(), "dos-luat-precommit-offline-"));
    try {
      mkdirSync(join(ws, "docs"), { recursive: true });
      writeFileSync(
        join(ws, "docs", "valid & (legal).md"),
        [
          "# Quy định hóa đơn điện tử",
          "Áp dụng Nghị định số 123/2020/NĐ-CP và vn/nd/2020/123-nd-cp/art-10/cl-2.",
        ].join("\n"),
        "utf8"
      );

      // Large file >64 KiB JSON output
      writeFileSync(
        join(ws, "docs", "large.md"),
        Array.from({ length: 280 }, (_, i) => `Mục ${i + 1}: Nghị định số ${100 + i}/2020/NĐ-CP`).join(
          "\n"
        ),
        "utf8"
      );

      const passProc = await runNode(
        [PRECOMMIT_SCRIPT, "--json", "docs/valid & (legal).md", "docs/large.md"],
        { cwd: ws }
      );
      assert.equal(passProc.status, 0, passProc.stderr);
      const report = JSON.parse(passProc.stdout);
      assert.equal(report.ok, true);
      assert.equal(report.mode, "offline");
      assert.equal(report.filesAudited, 2);
      assert.equal(report.issues, 0);
      assert.ok(report.total >= 282);

      // Malformed Canonical URIs (including //, short year, uppercase slug, trailing /) must fail offline
      writeFileSync(
        join(ws, "docs", "bad-uri.md"),
        [
          "1. Bad order: vn/nd/2020/123-nd-cp/cl-2/art-10",
          "2. Bad type: vn/unknown/2020/123-nd-cp",
          "3. Double slash: vn/nd/2020/123-nd-cp//art-10",
          "4. Short year: vn/nd/202/123-nd-cp",
          "5. Bad slug: vn/nd/2020/123_ND",
        ].join("\n"),
        "utf8"
      );
      const badUriProc = await runNode([PRECOMMIT_SCRIPT, "docs/bad-uri.md"], { cwd: ws });
      assert.equal(badUriProc.status, 1);
      assert.match(badUriProc.stderr, /INVALID_URI/);

      // Path traversal must fail closed
      const travProc = await runNode([PRECOMMIT_SCRIPT, "../outside.md"], { cwd: ws });
      assert.equal(travProc.status, 1);
      assert.match(travProc.stderr, /Path traversal blocked/i);

      // Strict mode without DOS_API_KEY must fail closed
      const strictNoKey = await runNode(
        [PRECOMMIT_SCRIPT, "--strict", "docs/valid & (legal).md"],
        { cwd: ws }
      );
      assert.equal(strictNoKey.status, 1);
      assert.match(strictNoKey.stderr, /Strict mode/i);
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("supports optional live mode (DOS_API_KEY / --live) and --strict fail-closed verification via loopback", async () => {
    assert.equal(existsSync(LOCAL_CLI_DIST), true);
    const apiKey = "dos_sk_loopback_88";

    await withLoopbackServer(
      async (req, res) => {
        if (req.headers.authorization !== `Bearer ${apiKey}`) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Bad key" } }));
          return;
        }
        const body = JSON.parse(await readRequestBody(req));

        if (req.url === "/effectiveness") {
          const uri = String(body.doc_uri_or_node_uri ?? "");
          if (uri === "vn/nd/2020/123-nd-cp/art-10") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                uri,
                as_of_date: body.as_of_date,
                effectiveness_status: "effective",
                valid_range: ["2022-07-01", null],
                modifying_edges: [],
                warnings: [],
              })
            );
            return;
          }
          if (uri === "vn/tt/2014/39-2014-tt-btc") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                uri,
                as_of_date: body.as_of_date,
                effectiveness_status: "expired",
                valid_range: ["2014-06-01", "2022-07-01"],
                modifying_edges: [
                  {
                    edge_id: "01950000-0000-7000-8000-000000000001",
                    relation_type: "repeals",
                    source_node_uri: "vn/tt/2021/78-2021-tt-btc",
                    effective_from: "2022-07-01",
                  },
                ],
                warnings: [],
              })
            );
            return;
          }
        }

        if (req.url === "/citations/verify") {
          const cited = String(body.cited_doc_number ?? "");
          if (cited === "38/2019/QH14") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                verdict: "supported",
                citation_exists: true,
                effective_on_date: true,
                evidence_pack: {
                  query_as_of_date: body.as_of_date,
                  answer_mode: "knowledge",
                  confidence: "high",
                  evidence: [
                    {
                      node_uri: "vn/luat/2019/38-2019-qh14",
                      version_id: "01950000-0000-7000-8000-000000000038",
                      doc_number: "38/2019/QH14",
                      quality_tier: "gold",
                      effectiveness_at_date: "effective",
                      valid_range: ["2020-07-01", null],
                      excerpt: "Luật Quản lý thuế",
                      official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=136723",
                      related_modifications: [],
                    },
                  ],
                  wiki_context: [],
                  warnings: [],
                },
              })
            );
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              verdict: "not_found",
              citation_exists: false,
              effective_on_date: null,
              evidence_pack: {
                query_as_of_date: body.as_of_date,
                answer_mode: "knowledge",
                confidence: "insufficient_evidence",
                evidence: [],
                wiki_context: [],
                warnings: [],
              },
            })
          );
          return;
        }

        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
      },
      async (baseUrl) => {
        const ws = mkdtempSync(join(tmpdir(), "dos-luat-precommit-live-"));
        try {
          writeFileSync(
            join(ws, "valid.md"),
            "Áp dụng vn/nd/2020/123-nd-cp/art-10 và Luật Quản lý thuế số 38/2019/QH14.\n",
            "utf8"
          );
          writeFileSync(
            join(ws, "expired.md"),
            "Tham khảo vn/tt/2014/39-2014-tt-btc và Quyết định số 999/2099/QĐ-BTC.\n",
            "utf8"
          );

          const livePass = await runNode(
            [
              PRECOMMIT_SCRIPT,
              "--strict",
              "--live",
              "--base-url",
              baseUrl,
              "--as-of",
              "2026-12-16",
              "--json",
              "valid.md",
            ],
            { cwd: ws, envOverrides: { DOS_API_KEY: apiKey } }
          );
          assert.equal(livePass.status, 0, livePass.stderr);
          const parsedPass = JSON.parse(livePass.stdout);
          assert.equal(parsedPass.ok, true);
          assert.equal(parsedPass.mode, "live");
          assert.equal(parsedPass.strict, true);
          assert.equal(parsedPass.total, 2);
          assert.equal(parsedPass.issues, 0);

          const liveFail = await runNode(
            [PRECOMMIT_SCRIPT, "--base-url", baseUrl, "--as-of", "2026-12-16", "expired.md"],
            { cwd: ws, envOverrides: { DOS_API_KEY: apiKey } }
          );
          assert.equal(liveFail.status, 1);
          assert.match(liveFail.stderr, /EXPIRED \(REPEALED\)/);
          assert.match(liveFail.stderr, /UNRESOLVED/);
          assert.equal(liveFail.stdout.includes(apiKey), false);
          assert.equal(liveFail.stderr.includes(apiKey), false);
        } finally {
          rmSync(ws, { recursive: true, force: true });
        }
      }
    );
  });
});

describe("Bilingual guides & boundary hygiene for issue #133", () => {
  it("verifies EN/VI switcher links and zero retired law.dos.ai or secrets across all deliverables", () => {
    const filesToCheck = [
      "docs/integrations/claude-agent-sdk.md",
      "docs/vi/integrations-claude-agent-sdk.md",
      "examples/typescript/integration-claude-agent.ts",
      "tests/claude-agent-and-precommit.test.mjs",
      ".pre-commit-hooks.yaml",
      "scripts/precommit-audit-citations.mjs",
      "docs/pre-commit.md",
      "docs/vi/pre-commit.md",
    ];

    for (const rel of filesToCheck) {
      const content = readFileSync(join(REPO_ROOT, rel), "utf8");
      if (rel !== "tests/claude-agent-and-precommit.test.mjs") {
        assert.equal(
          /\blaw\.dos\.ai\b/i.test(content),
          false,
          `${rel} must never reference retired law.dos.ai`
        );
      }
      assert.equal(
        /dos_sk_[A-Za-z0-9]{20,}/.test(content),
        false,
        `${rel} contains a real-looking dos_sk_ API key`
      );
    }

    const claudeEn = readFileSync(join(REPO_ROOT, "docs/integrations/claude-agent-sdk.md"), "utf8");
    const claudeVi = readFileSync(join(REPO_ROOT, "docs/vi/integrations-claude-agent-sdk.md"), "utf8");
    assert.ok(claudeEn.includes("[Tiếng Việt](../vi/integrations-claude-agent-sdk.md)"));
    assert.ok(claudeVi.includes("[English](../integrations/claude-agent-sdk.md)"));
    for (const doc of [claudeEn, claudeVi]) {
      for (const marker of [
        "https://api.dos.ai/mcp/law",
        "https://api.dos.ai/v1/law",
        "toAnthropicTools",
        "createLawToolExecutor",
        "verify_citation",
        "knowledge",
        "execution",
        "--offline",
      ]) {
        assert.ok(doc.includes(marker), `Claude guide missing ${marker}`);
      }
    }

    const precommitEn = readFileSync(join(REPO_ROOT, "docs/pre-commit.md"), "utf8");
    const precommitVi = readFileSync(join(REPO_ROOT, "docs/vi/pre-commit.md"), "utf8");
    assert.ok(precommitEn.includes("[Tiếng Việt](./vi/pre-commit.md)"));
    assert.ok(precommitVi.includes("[English](../pre-commit.md)"));
    for (const doc of [precommitEn, precommitVi]) {
      for (const marker of [
        "dos-law-audit-citations",
        "dos-law-audit-citations-strict",
        "scripts/precommit-audit-citations.mjs",
        ".pre-commit-hooks.yaml",
        "https://api.dos.ai/v1/law",
        "DOS_API_KEY",
      ]) {
        assert.ok(doc.includes(marker), `Pre-commit guide missing ${marker}`);
      }
    }
  });
});

describe("Pre-commit opt-in TTHC procedure-code & HS-code audit mode (#526)", () => {
  it("parses --audit-procedures and --audit-hs-codes flags, blocks SSRF base-url, and enforces strict failure rules", () => {
    const def = parsePrecommitArgs(["docs/a.md"], {});
    assert.equal(def.auditProcedures, false);
    assert.equal(def.auditHsCodes, false);

    const opt = parsePrecommitArgs(["--audit-procedures", "--audit-hs-codes", "docs/a.md"], {});
    assert.equal(opt.auditProcedures, true);
    assert.equal(opt.auditHsCodes, true);

    assert.throws(
      () => parsePrecommitArgs(["--base-url", "https://169.254.169.254/v1/law", "docs/a.md"], {}),
      /Invalid --base-url/
    );
    assert.throws(
      () => parsePrecommitArgs(["--base-url", "https://10.0.0.1/v1/law", "docs/a.md"], {}),
      /Invalid --base-url/
    );

    assert.equal(isCitationFailure({ kind: "procedure_code", status: "INVALID_PROCEDURE_CODE", invalid: true }, false), true);
    assert.equal(isCitationFailure({ kind: "dvcqg_url", status: "INVALID_DVCQG_URL", invalid: true }, false), true);
    assert.equal(isCitationFailure({ kind: "hs_code", status: "INVALID_HS_CODE", invalid: true }, false), true);
    assert.equal(isCitationFailure({ kind: "procedure_code", status: "EXTRACTED", invalid: false }, false), false);
    assert.equal(isCitationFailure({ kind: "procedure_code", status: "EXTRACTED", invalid: false }, true), true);
    assert.equal(isCitationFailure({ kind: "procedure_code", status: "VALID", verified: true, invalid: false }, true), false);
    assert.equal(isCitationFailure({ kind: "procedure_code", status: "DRIFT_ALERT", verified: true, invalid: false }, true), false);
    assert.equal(isCitationFailure({ kind: "hs_code", status: "VALID", verified: true, invalid: false }, true), false);
    assert.equal(isCitationFailure({ kind: "hs_code", status: "VALID", verified: false, invalid: false }, true), true);
  });

  it("preserves default behavior and audits TTHC/HS codes offline with fixtures & disclaimer via subprocess", async () => {
    assert.equal(existsSync(LOCAL_CLI_DIST), true);
    const ws = mkdtempSync(join(tmpdir(), "dos-luat-precommit-tthc-hs-off-"));
    try {
      writeFileSync(
        join(ws, "guide.md"),
        [
          "Áp dụng vn/nd/2020/123-nd-cp.",
          "Thủ tục TTHC 1.004912 và 2.002043.H26.",
          "Biểu thuế HS 8471.30.20 và mã HS 0901 21 10.",
        ].join("\n"),
        "utf8"
      );

      // Default (flags omitted): only ELI/AKN URI counted, no disclaimer
      const defProc = await runNode([PRECOMMIT_SCRIPT, "--json", "guide.md"], { cwd: ws });
      assert.equal(defProc.status, 0, defProc.stderr);
      const defJson = JSON.parse(defProc.stdout);
      assert.equal(defJson.total, 1);
      assert.equal(defJson.disclaimer, undefined);

      // Opt-in offline mode with fixtures & bilingual disclaimer
      const optProc = await runNode(
        [PRECOMMIT_SCRIPT, "--audit-procedures", "--audit-hs-codes", "--json", "guide.md"],
        { cwd: ws }
      );
      assert.equal(optProc.status, 0, optProc.stderr);
      const optJson = JSON.parse(optProc.stdout);
      assert.equal(optJson.ok, true);
      assert.equal(optJson.auditProcedures, true);
      assert.equal(optJson.auditHsCodes, true);
      assert.equal(optJson.total, 5);
      assert.equal(optJson.issues, 0);
      assert.deepEqual(optJson.disclaimer, NON_PROFESSIONAL_ADVICE_DISCLAIMER);
      assert.ok(optJson.warnings.some((w) => w.includes("Offline fixture drift alert")));

      // Text mode also emits bilingual disclaimer
      const textProc = await runNode(
        [PRECOMMIT_SCRIPT, "--audit-procedures", "--audit-hs-codes", "guide.md"],
        { cwd: ws }
      );
      assert.equal(textProc.status, 0, textProc.stderr);
      assert.ok(textProc.stdout.includes(NON_PROFESSIONAL_ADVICE_DISCLAIMER.en));
      assert.ok(textProc.stdout.includes(NON_PROFESSIONAL_ADVICE_DISCLAIMER.vi));

      // Malformed TTHC, spoofed DVCQG URL, and malformed HS fail closed offline
      writeFileSync(
        join(ws, "bad.md"),
        [
          "Mã TTHC: 1.0049",
          "Link: https://dichvucong.gov.vn.evil.com/p/home",
          "HS 847130201",
        ].join("\n"),
        "utf8"
      );
      const badProc = await runNode(
        [PRECOMMIT_SCRIPT, "--audit-procedures", "--audit-hs-codes", "bad.md"],
        { cwd: ws }
      );
      assert.equal(badProc.status, 1);
      assert.match(badProc.stderr, /INVALID_PROCEDURE_CODE/);
      assert.match(badProc.stderr, /INVALID_DVCQG_URL/);
      assert.match(badProc.stderr, /INVALID_HS_CODE/);
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("verifies TTHC procedure codes and HS codes in live --strict loopback mode with redirect guard & secret redaction", async () => {
    assert.equal(existsSync(LOCAL_CLI_DIST), true);
    const apiKey = "dos_sk_precommit_tthc_hs_526";

    await withLoopbackServer(
      async (req, res) => {
        if (req.headers.authorization !== `Bearer ${apiKey}`) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: `Bad ${apiKey}` } }));
          return;
        }
        const reqUrl = new URL(req.url, "http://127.0.0.1");

        if (reqUrl.pathname === "/procedures/1.004912") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              procedure_code: "1.004912",
              name: "Đăng ký thay đổi nội dung đăng ký doanh nghiệp",
              state: "ACTIVE",
              source_url:
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004912",
              has_drift_alert: false,
              legal_bases: [],
            })
          );
          return;
        }
        if (reqUrl.pathname === "/procedures/1.777777") {
          res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" });
          res.end();
          return;
        }
        if (reqUrl.pathname === "/hs-codes/84713020") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              code: "84713020",
              code_formatted: "8471.30.20",
              description_vi: "Máy tính xách tay",
              source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
              valid_range: ["2023-07-15", null],
            })
          );
          return;
        }

        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
      },
      async (baseUrl) => {
        const ws = mkdtempSync(join(tmpdir(), "dos-luat-precommit-tthc-hs-live-"));
        try {
          writeFileSync(join(ws, "valid.md"), "TTHC 1.004912 và HS 8471.30.20.\n", "utf8");
          const passProc = await runNode(
            [
              PRECOMMIT_SCRIPT,
              "--strict",
              "--live",
              "--audit-procedures",
              "--audit-hs-codes",
              "--base-url",
              baseUrl,
              "--as-of",
              "2026-12-23",
              "--json",
              "valid.md",
            ],
            { cwd: ws, envOverrides: { DOS_API_KEY: apiKey } }
          );
          assert.equal(passProc.status, 0, passProc.stderr);
          const passJson = JSON.parse(passProc.stdout);
          assert.equal(passJson.ok, true);
          assert.equal(passJson.total, 2);
          assert.equal(passJson.issues, 0);
          assert.deepEqual(passJson.disclaimer, NON_PROFESSIONAL_ADVICE_DISCLAIMER);
          assert.equal(passProc.stdout.includes(apiKey), false);

          // 302 redirect fails closed and redacts secret
          writeFileSync(join(ws, "redir.md"), "TTHC 1.777777.\n", "utf8");
          const redirProc = await runNode(
            [
              PRECOMMIT_SCRIPT,
              "--live",
              "--audit-procedures",
              "--base-url",
              baseUrl,
              "redir.md",
            ],
            { cwd: ws, envOverrides: { DOS_API_KEY: apiKey } }
          );
          assert.equal(redirProc.status, 1);
          assert.match(redirProc.stderr, /redirect.*blocked/i);
          assert.equal(redirProc.stderr.includes(apiKey), false);
        } finally {
          rmSync(ws, { recursive: true, force: true });
        }
      }
    );
  });
});
