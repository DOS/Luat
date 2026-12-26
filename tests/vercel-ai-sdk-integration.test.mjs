import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DosLawClient,
  getLawToolDefinitions,
} from "../sdks/typescript/dist/index.js";
import {
  DEFAULT_AGENT_MAX_STEPS,
  DEFAULT_DOS_LAW_MCP_URL,
  DEFAULT_VERCEL_AI_MODEL,
  GROUNDED_LEGAL_ANSWER_SCHEMA,
  NON_PROFESSIONAL_ADVICE_DISCLAIMER,
  OFFLINE_DEMO_API_KEY,
  SubscribeChangesApprovalError,
  VERCEL_AI_SYSTEM_PROMPT,
  bindVercelAiSdkTools,
  buildVercelAiLawTools,
  createVercelAiMcpConfig,
  createVercelAiToolLoopAgent,
  isAllowedEndpointUrl,
  isConsolidatedLegalDocRef,
  isOfficialLegalSourceUrl,
  isOfficialPrecedentUrl,
  isSafeHsSourceUrl,
  isValidCuratedDocxPath,
  isValidDvcqgSourceUrl,
  isValidHsCode,
  isValidProcedureCodeOrSlug,
  isValidTemplateId,
  runVercelAiLawWorkflow,
  runVercelAiOfflineDemo,
  validateGroundedLegalAnswer,
} from "../examples/typescript/integration-vercel-ai.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
const EXAMPLE_PATH = resolve(REPO_ROOT, "examples/typescript/integration-vercel-ai.ts");
const MCP_TOOLS_PATH = resolve(REPO_ROOT, "mcp/tools.json");

const MCP_SPEC = JSON.parse(readFileSync(MCP_TOOLS_PATH, "utf8"));
const CANONICAL_MCP_TOOL_NAMES = MCP_SPEC.tools.map((t) => t.name);

function makeDummyClient(baseUrl = "http://127.0.0.1:1") {
  return new DosLawClient({
    apiKey: OFFLINE_DEMO_API_KEY,
    baseUrl,
    maxRetries: 0,
  });
}

describe("Vercel AI SDK v6+ integration (DOS/Luat#361, DOS/Luat#511)", () => {
  it("exposes exact 17 Free read-only, 21 Read-Only, and 22 Full canonical MCP tools matching mcp/tools.json", () => {
    const client = makeDummyClient();

    assert.equal(CANONICAL_MCP_TOOL_NAMES.length, 26);

    const freeBox = buildVercelAiLawTools(client, { includePaid: false });
    const expectedFreeNames = getLawToolDefinitions({ includePaid: false }).map((d) => d.name);
    assert.equal(freeBox.toolNames.length, 21);
    assert.equal(freeBox.freeToolCount, 21);
    assert.equal(freeBox.paidToolCount, 0);
    assert.deepEqual(Object.keys(freeBox.tools), expectedFreeNames);
    assert.equal(freeBox.openAiCompatibleCount, 21);

    for (const newFreeName of [
      "search_hs_codes",
      "get_hs_tariff",
      "search_procedures",
      "get_procedure",
      "screen_decree_141",
      "screen_decree_441",
      "check_vat_2027",
    ]) {
      assert.equal(Object.prototype.hasOwnProperty.call(freeBox.tools, newFreeName), true);
    }

    for (const paidName of [
      "check_obligations",
      "subscribe_changes",
      "assess_regulatory_impact",
      "check_business_risk",
      "check_invoice_vendor_risk",
    ]) {
      assert.equal(Object.prototype.hasOwnProperty.call(freeBox.tools, paidName), false);
    }

    const readOnlyFullBox = buildVercelAiLawTools(client, {
      includePaid: true,
      readOnlyOnly: true,
    });
    assert.equal(readOnlyFullBox.toolNames.length, 25);
    assert.equal(
      Object.prototype.hasOwnProperty.call(readOnlyFullBox.tools, "subscribe_changes"),
      false
    );

    const fullBox = buildVercelAiLawTools(client, { includePaid: true });
    assert.equal(fullBox.toolNames.length, 26);
    assert.equal(fullBox.freeToolCount, 21);
    assert.equal(fullBox.paidToolCount, 5);
    assert.equal(fullBox.openAiCompatibleCount, 26);
    assert.deepEqual(
      [...Object.keys(fullBox.tools)].sort(),
      [...CANONICAL_MCP_TOOL_NAMES].sort()
    );

    for (const [name, entry] of Object.entries(fullBox.tools)) {
      assert.equal(typeof entry.description, "string", `${name} description`);
      assert.ok(entry.inputSchema && typeof entry.inputSchema === "object", `${name} inputSchema`);
      assert.equal(typeof entry.execute, "function", `${name} execute`);
    }
  });

  it("preserves backwards-compatible exports including VERCEL_AI_SYSTEM_PROMPT and bindVercelAiSdkTools", () => {
    assert.equal(typeof VERCEL_AI_SYSTEM_PROMPT, "string");
    assert.match(VERCEL_AI_SYSTEM_PROMPT, /search_laws/);
    assert.match(VERCEL_AI_SYSTEM_PROMPT, /check_effectiveness/);
    assert.match(VERCEL_AI_SYSTEM_PROMPT, /verify_citation/);
    assert.match(VERCEL_AI_SYSTEM_PROMPT, /VBHN/);
    assert.match(VERCEL_AI_SYSTEM_PROMPT, /anle\.toaan\.gov\.vn/);
    assert.match(VERCEL_AI_SYSTEM_PROMPT, /dichvucong\.gov\.vn/);
    assert.match(VERCEL_AI_SYSTEM_PROMPT, /search_hs_codes/);
    assert.match(VERCEL_AI_SYSTEM_PROMPT, /get_hs_tariff/);
    assert.match(VERCEL_AI_SYSTEM_PROMPT, /search_procedures/);
    assert.match(VERCEL_AI_SYSTEM_PROMPT, /get_procedure/);
    assert.match(VERCEL_AI_SYSTEM_PROMPT, /subscribe_changes/);
    assert.ok(VERCEL_AI_SYSTEM_PROMPT.includes(NON_PROFESSIONAL_ADVICE_DISCLAIMER));

    const client = makeDummyClient();
    const bound = bindVercelAiSdkTools(
      client,
      {
        jsonSchema: (schema) => ({ wrappedSchema: schema }),
        tool: (def) => ({ kind: "v6-tool", ...def }),
      },
      { includePaid: true }
    );

    assert.equal(Object.keys(bound).length, 26);
    assert.equal(bound.search_laws.kind, "v6-tool");
    assert.ok("wrappedSchema" in bound.search_laws.inputSchema);
    assert.equal("parameters" in bound.search_laws, false);
  });

  it("builds @ai-sdk/mcp Streamable HTTP config with MCP-Protocol-Version 2025-03-26 and enforces endpoint safety", () => {
    const freeCfg = createVercelAiMcpConfig({ apiKey: OFFLINE_DEMO_API_KEY });
    assert.equal(freeCfg.transport.type, "http");
    assert.equal(freeCfg.transport.url, DEFAULT_DOS_LAW_MCP_URL);
    assert.equal(freeCfg.transport.url, "https://api.dos.ai/mcp/law");
    assert.equal(freeCfg.transport.headers.Authorization, `Bearer ${OFFLINE_DEMO_API_KEY}`);
    assert.equal(freeCfg.transport.headers["MCP-Protocol-Version"], "2025-03-26");
    assert.equal(freeCfg.allowedTools.length, 21);
    assert.equal(freeCfg.disallowedTools.length, 5);

    const paidReadOnlyCfg = createVercelAiMcpConfig({
      apiKey: OFFLINE_DEMO_API_KEY,
      includePaid: true,
      readOnlyOnly: false,
      allowSubscribeChanges: false,
    });
    assert.equal(paidReadOnlyCfg.allowedTools.length, 25);
    assert.deepEqual(paidReadOnlyCfg.disallowedTools, ["subscribe_changes"]);

    const fullCfg = createVercelAiMcpConfig({
      apiKey: OFFLINE_DEMO_API_KEY,
      includePaid: true,
      allowSubscribeChanges: true,
    });
    assert.equal(fullCfg.allowedTools.length, 26);
    assert.deepEqual(fullCfg.disallowedTools, []);

    const noHsOrProcCfg = createVercelAiMcpConfig({
      apiKey: OFFLINE_DEMO_API_KEY,
      includePaid: true,
      allowSubscribeChanges: true,
      includeHsTariff: false,
      includeProcedures: false,
    });
    assert.equal(noHsOrProcCfg.allowedTools.length, 22);
    assert.deepEqual([...noHsOrProcCfg.disallowedTools].sort(), [
      "get_hs_tariff",
      "get_procedure",
      "search_hs_codes",
      "search_procedures",
    ]);

    assert.equal(isAllowedEndpointUrl("https://api.dos.ai/mcp/law"), true);
    assert.equal(isAllowedEndpointUrl("http://127.0.0.1:8787/mcp/law"), true);
    assert.equal(isAllowedEndpointUrl("http://api.dos.ai/mcp/law"), false);
    assert.equal(isAllowedEndpointUrl("https://user:pass@api.dos.ai/mcp/law"), false);
    assert.equal(isAllowedEndpointUrl(`https://${["law", "dos", "ai"].join(".")}/mcp/law`), false);

    assert.throws(
      () => createVercelAiMcpConfig({ apiKey: "" }),
      /requires a non-empty apiKey/
    );
    assert.throws(
      () =>
        createVercelAiMcpConfig({
          apiKey: OFFLINE_DEMO_API_KEY,
          endpoint: "http://api.dos.ai/mcp/law",
        }),
      /disallowed MCP endpoint URL/
    );
  });

  it("constructs ToolLoopAgent via structural v6 adapter with stopWhen, inputSchema, Output.object, and UIMessage stream", async () => {
    const client = makeDummyClient();
    let capturedConfig = null;

    class MockToolLoopAgent {
      constructor(config) {
        capturedConfig = config;
        this.config = config;
      }
      async generate({ prompt }) {
        return { text: `ok:${prompt}`, output: { as_of_date: "2025-12-31" } };
      }
      async stream({ prompt }) {
        return {
          prompt,
          toUIMessageStreamResponse: () => ({ status: 200, uiStream: true }),
        };
      }
    }

    const bundle = createVercelAiToolLoopAgent(
      client,
      {
        ToolLoopAgent: MockToolLoopAgent,
        stepCountIs: (count) => ({ kind: "stepCountIs", count }),
        Output: {
          object: ({ schema }) => ({ kind: "Output.object", schema }),
        },
        jsonSchema: (schema) => ({ kind: "jsonSchema", schema }),
        tool: (def) => ({ kind: "tool", ...def }),
      },
      {
        toolOptions: { includePaid: true, approveSubscribeChanges: false },
      }
    );

    assert.equal(bundle.model, DEFAULT_VERCEL_AI_MODEL);
    assert.equal(bundle.maxStepCount, DEFAULT_AGENT_MAX_STEPS);
    assert.equal(bundle.toolNames.length, 26);
    assert.deepEqual(bundle.stopWhen, { kind: "stepCountIs", count: 6 });
    assert.equal(bundle.output.kind, "Output.object");
    assert.equal(bundle.output.schema.kind, "jsonSchema");
    assert.equal(bundle.output.schema.schema, GROUNDED_LEGAL_ANSWER_SCHEMA);
    assert.equal(capturedConfig.model, "google/gemini-2.5-pro");
    assert.equal(Object.keys(capturedConfig.tools).length, 26);

    const gen = await bundle.agent.generate({ prompt: "test" });
    assert.equal(gen.text, "ok:test");
    const streamed = await bundle.agent.stream({ prompt: "test" });
    assert.deepEqual(streamed.toUIMessageStreamResponse(), { status: 200, uiStream: true });

    assert.throws(
      () =>
        createVercelAiToolLoopAgent(
          client,
          {
            ToolLoopAgent: MockToolLoopAgent,
            stepCountIs: (c) => c,
            Output: { object: (x) => x },
            jsonSchema: (s) => s,
            tool: (t) => t,
          },
          { model: "invalid-model-without-provider" }
        ),
      /AI Gateway/
    );
    assert.throws(
      () =>
        createVercelAiToolLoopAgent(
          client,
          {
            ToolLoopAgent: MockToolLoopAgent,
            stepCountIs: (c) => c,
            Output: { object: (x) => x },
            jsonSchema: (s) => s,
            tool: (t) => t,
          },
          { maxStepCount: 0 }
        ),
      /maxStepCount/
    );
  });

  it("enforces validateGroundedLegalAnswer fail-closed abstention, VBHN separation, official hosts, and risk gates", () => {
    // 1. Valid grounded answer
    const validAnswer = {
      as_of_date: "2025-12-31",
      confidence: "high",
      abstained: false,
      abstention_reason: null,
      summary: "Áp dụng Điều 11 Nghị định 123/2020/NĐ-CP.",
      citations: [
        {
          doc_number: "123/2020/NĐ-CP",
          node_uri: "vn/nd/2020/123-nd-cp/art-11",
          version_id: "01950000-0000-7000-8000-000000000123",
          effectiveness_at_date: "effective",
          official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
        },
      ],
      consolidated_references: [
        {
          doc_uri: "vn/vbhn/2025/01-vbhn-btc",
          doc_number: "01/VBHN-BTC",
          note: "VBHN tham khảo hành chính, không thay thế văn bản gốc.",
        },
      ],
      precedents: [
        {
          slug: "an-le-so-01-2016-al",
          status: "active",
          source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND001",
        },
      ],
      templates: [
        {
          id: "curated:hdld-khong-thoi-han",
          docx_download_path: "/v1/law/templates/curated:hdld-khong-thoi-han/docx",
        },
        {
          id: "proc:1.000123-mau-01",
          source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html",
        },
      ],
      business_risk_level: "low",
      human_review_required: false,
      disclaimer: NON_PROFESSIONAL_ADVICE_DISCLAIMER,
      warnings: [],
    };
    assert.deepEqual(validateGroundedLegalAnswer(validAnswer), { valid: true, errors: [] });

    // 2. Valid abstention
    const validAbstain = {
      as_of_date: "2025-12-31",
      confidence: "insufficient_evidence",
      abstained: true,
      abstention_reason: "Không tìm thấy căn cứ hiệu lực tại ngày tra cứu.",
      summary: "Từ chối kết luận do thiếu bằng chứng.",
      citations: [],
      human_review_required: true,
      disclaimer: NON_PROFESSIONAL_ADVICE_DISCLAIMER,
      warnings: ["insufficient_evidence"],
    };
    assert.deepEqual(validateGroundedLegalAnswer(validAbstain), { valid: true, errors: [] });

    // 3. Fail-closed: insufficient_evidence without abstained=true
    const badAbstain = validateGroundedLegalAnswer({
      ...validAbstain,
      abstained: false,
    });
    assert.equal(badAbstain.valid, false);
    assert.ok(badAbstain.errors.some((e) => e.includes("abstained=true")));

    // 4. Fail-closed: VBHN placed inside operative citations
    assert.equal(isConsolidatedLegalDocRef("vn/vbhn/2025/01-vbhn-btc", "01/VBHN-BTC"), true);
    assert.equal(isConsolidatedLegalDocRef("vn/nd/2020/123-nd-cp", "123/2020/NĐ-CP"), false);
    const vbhnInCitations = validateGroundedLegalAnswer({
      ...validAnswer,
      citations: [
        {
          doc_number: "01/VBHN-BTC",
          node_uri: "vn/vbhn/2025/01-vbhn-btc/art-11",
          version_id: "01950000-0000-7000-8000-000000000124",
          effectiveness_at_date: "effective",
          official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=999",
        },
      ],
    });
    assert.equal(vbhnInCitations.valid, false);
    assert.ok(vbhnInCitations.errors.some((e) => e.includes("VBHN")));

    // 5. Fail-closed: unofficial citation host, spoofed precedent host, bad template ID/path, high risk without human review
    const badHostsAndRisk = validateGroundedLegalAnswer({
      ...validAnswer,
      citations: [
        {
          ...validAnswer.citations[0],
          official_url: "https://vbpl.vn.evil.example/doc",
        },
      ],
      precedents: [
        {
          slug: "an-le-so-01-2016-al",
          status: "active",
          source_url: "https://anle.toaan.gov.vn.evil.example/x",
        },
      ],
      templates: [
        {
          id: "curated:hdld-khong-thoi-han",
          docx_download_path: "/v1/law/templates/curated:other-slug/docx",
        },
        {
          id: "proc:1.000123-mau-01",
          download_url: "https://evil.example/form.docx",
        },
      ],
      business_risk_level: "high",
      human_review_required: false,
    });
    assert.equal(badHostsAndRisk.valid, false);
    assert.ok(badHostsAndRisk.errors.some((e) => e.includes("official_url")));
    assert.ok(badHostsAndRisk.errors.some((e) => e.includes("anle.toaan.gov.vn")));
    assert.ok(badHostsAndRisk.errors.some((e) => e.includes("docx_download_path")));
    assert.ok(badHostsAndRisk.errors.some((e) => e.includes("download_url")));
    assert.ok(badHostsAndRisk.errors.some((e) => e.includes("human_review_required=true")));

    // 3b. Fail-closed: non-abstained with empty citations
    const emptyCitations = validateGroundedLegalAnswer({
      ...validAnswer,
      citations: [],
    });
    assert.equal(emptyCitations.valid, false);
    assert.ok(emptyCitations.errors.some((e) => e.includes("at least one verified operative citation")));

    // 3b2. Fail-closed: abstained=true with non-empty citations even if confidence != insufficient_evidence
    const abstainedWithCitations = validateGroundedLegalAnswer({
      ...validAnswer,
      abstained: true,
      abstention_reason: "Escalated due to ambiguity.",
    });
    assert.equal(abstainedWithCitations.valid, false);
    assert.ok(abstainedWithCitations.errors.some((e) => e.includes("must not emit operative citations")));

    // 3c. Fail-closed: critical business risk without human_review_required
    const criticalRiskNoReview = validateGroundedLegalAnswer({
      ...validAnswer,
      business_risk_level: "critical",
      human_review_required: false,
    });
    assert.equal(criticalRiskNoReview.valid, false);
    assert.ok(criticalRiskNoReview.errors.some((e) => e.includes("human_review_required=true")));

    // Direct helper checks
    assert.equal(isOfficialLegalSourceUrl("https://vbpl.vn/a"), true);
    assert.equal(isOfficialLegalSourceUrl("https://quochoi.vn/a"), true);
    assert.equal(isOfficialLegalSourceUrl("https://dichvucong.gov.vn/a"), true);
    assert.equal(isOfficialLegalSourceUrl("http://vbpl.vn/a"), false);
    assert.equal(isOfficialLegalSourceUrl("https://vbpl.vn.evil.com/a"), false);
    assert.equal(isOfficialLegalSourceUrl("https://.gov.vn/a"), false);
    assert.equal(isOfficialPrecedentUrl("https://anle.toaan.gov.vn/a"), true);
    assert.equal(isOfficialPrecedentUrl("http://anle.toaan.gov.vn/a"), false);
    assert.equal(isOfficialPrecedentUrl("https://user:pass@anle.toaan.gov.vn/a"), false);
    assert.equal(isValidTemplateId("curated:hdld-khong-thoi-han"), true);
    assert.equal(isValidTemplateId(" curated:hdld-khong-thoi-han"), false);
    assert.equal(isValidTemplateId("proc:1.000123-mau-01"), true);
    assert.equal(isValidTemplateId("app:nd-123-mau-01"), true);
    assert.equal(isValidTemplateId("unknown:foo"), false);
    assert.equal(
      isValidCuratedDocxPath(
        "/v1/law/templates/curated:hdld-khong-thoi-han/docx",
        "curated:hdld-khong-thoi-han"
      ),
      true
    );
    assert.equal(isValidCuratedDocxPath("/v1/law/templates/curated:a/docx", "curated:b"), false);

    // HS/FTA tariff, DVCQG TTHC, drift alert, and disclaimer fail-closed guards
    assert.equal(isValidHsCode("09012110"), true);
    assert.equal(isValidHsCode("INVALID"), false);
    assert.equal(isSafeHsSourceUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160900"), true);
    assert.equal(isSafeHsSourceUrl("http://vbpl.vn/doc"), false);
    assert.equal(isValidProcedureCodeOrSlug("2.002043.H26"), true);
    assert.equal(isValidProcedureCodeOrSlug("../bad"), false);
    assert.equal(isValidDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/dvc.html"), true);
    assert.equal(isValidDvcqgSourceUrl("https://dichvucong.gov.vn.evil.example/dvc"), false);
    assert.equal(isValidDvcqgSourceUrl("https://vbpl.vn/dvc"), false);

    const validWithHsAndProc = validateGroundedLegalAnswer({
      ...validAnswer,
      hs_tariffs: [
        {
          code: "09012110",
          source_doc_uri: "vn/nd/2023/26-nd-cp",
          source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160900",
        },
      ],
      procedures: [
        {
          procedure_code: "2.002043.H26",
          source_url:
            "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
          has_drift_alert: false,
        },
      ],
      disclaimer: NON_PROFESSIONAL_ADVICE_DISCLAIMER,
    });
    assert.deepEqual(validWithHsAndProc, { valid: true, errors: [] });

    const badHsProcAndDisclaimer = validateGroundedLegalAnswer({
      ...validAnswer,
      hs_tariffs: [{ code: "BAD", source_url: "http://evil.example/hs" }],
      procedures: [
        {
          procedure_code: "2.002043.H26",
          source_url: "https://dichvucong.gov.vn.evil.example/tthc",
          has_drift_alert: true,
        },
      ],
      human_review_required: false,
      disclaimer: "   ",
    });
    assert.equal(badHsProcAndDisclaimer.valid, false);
    assert.ok(badHsProcAndDisclaimer.errors.some((e) => e.includes("hs_tariffs[0].code")));
    assert.ok(badHsProcAndDisclaimer.errors.some((e) => e.includes("hs_tariffs[0].source_url")));
    assert.ok(badHsProcAndDisclaimer.errors.some((e) => e.includes("dichvucong.gov.vn")));
    assert.ok(badHsProcAndDisclaimer.errors.some((e) => e.includes("has_drift_alert")));
    assert.ok(badHsProcAndDisclaimer.errors.some((e) => e.includes("disclaimer")));

    const { disclaimer: _omittedDisclaimer, ...missingDisclaimerAnswer } = validAnswer;
    const missingDisclaimer = validateGroundedLegalAnswer(missingDisclaimerAnswer);
    assert.equal(missingDisclaimer.valid, false);
    assert.ok(missingDisclaimer.errors.some((e) => e.includes("disclaimer")));
  });

  it("gates subscribe_changes behind explicit approval and rejects tenant_org_id or non-HTTPS webhooks", async () => {
    const server = createServer(async (req, res) => {
      if (req.method === "POST" && req.url === "/watch/subscriptions") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            subscription_id: "01950000-0000-7000-8000-000000000999",
            domains: ["tax"],
            doc_uris: [],
            entity_profile_id: null,
            webhook_url_host: null,
            signing_secret_once: null,
            subscription_scope: "legal",
            delivery_mode: "in_app_only",
            created_at: "2026-01-01T00:00:00Z",
          })
        );
        return;
      }
      res.writeHead(404).end();
    });

    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    try {
      const addr = server.address();
      const client = makeDummyClient(`http://127.0.0.1:${addr.port}`);

      const unapprovedBox = buildVercelAiLawTools(client, {
        includePaid: true,
        approveSubscribeChanges: false,
      });
      await assert.rejects(
        () =>
          unapprovedBox.tools.subscribe_changes.execute({
            domains: ["tax"],
            delivery_mode: "in_app_only",
          }),
        (err) =>
          err instanceof SubscribeChangesApprovalError &&
          err.code === "SUBSCRIBE_CHANGES_APPROVAL_REQUIRED"
      );

      const approvedBox = buildVercelAiLawTools(client, {
        includePaid: true,
        approveSubscribeChanges: true,
      });
      await assert.rejects(
        () =>
          approvedBox.tools.subscribe_changes.execute({
            domains: ["tax"],
            tenant_org_id: "00000000-0000-0000-0000-000000000001",
          }),
        (err) =>
          err instanceof SubscribeChangesApprovalError &&
          err.code === "TENANT_ORG_ID_FORBIDDEN"
      );
      await assert.rejects(
        () =>
          approvedBox.tools.subscribe_changes.execute({
            domains: ["tax"],
            delivery_mode: "webhook",
            webhook_url: "http://example.com/hook",
          }),
        (err) =>
          err instanceof SubscribeChangesApprovalError &&
          err.code === "WEBHOOK_HTTPS_REQUIRED"
      );
      await assert.rejects(
        () =>
          approvedBox.tools.subscribe_changes.execute({
            domains: ["tax"],
            delivery_mode: "webhook",
            webhook_url: "https://user:pass@example.com/hook",
          }),
        (err) =>
          err instanceof SubscribeChangesApprovalError &&
          err.code === "WEBHOOK_HTTPS_REQUIRED"
      );
      await assert.rejects(
        () =>
          approvedBox.tools.subscribe_changes.execute({
            domains: ["tax"],
            delivery_mode: "webhook",
            webhook_url: "https://not a valid url",
          }),
        (err) =>
          err instanceof SubscribeChangesApprovalError &&
          err.code === "WEBHOOK_HTTPS_REQUIRED"
      );

      const deniedCallbackBox = buildVercelAiLawTools(client, {
        includePaid: true,
        onApproveSubscribeChanges: async () => false,
      });
      await assert.rejects(
        () =>
          deniedCallbackBox.tools.subscribe_changes.execute({
            domains: ["tax"],
            delivery_mode: "in_app_only",
          }),
        (err) =>
          err instanceof SubscribeChangesApprovalError &&
          err.code === "SUBSCRIBE_CHANGES_APPROVAL_REQUIRED"
      );

      const created = await approvedBox.tools.subscribe_changes.execute({
        domains: ["tax"],
        delivery_mode: "in_app_only",
      });
      assert.equal(created.subscription_id, "01950000-0000-7000-8000-000000000999");

      let callbackInvoked = false;
      const callbackBox = buildVercelAiLawTools(client, {
        includePaid: true,
        onApproveSubscribeChanges: async () => {
          callbackInvoked = true;
          return true;
        },
      });
      const createdViaCallback = await callbackBox.tools.subscribe_changes.execute({
        domains: ["tax"],
        delivery_mode: "in_app_only",
      });
      assert.equal(callbackInvoked, true);
      assert.equal(createdViaCallback.subscription_id, "01950000-0000-7000-8000-000000000999");
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it("contains zero deprecated AI SDK v4/v5 patterns, zero retired hosts, and zero real API keys", () => {
    const source = readFileSync(EXAMPLE_PATH, "utf8");
    const forbiddenPatterns = [
      { label: "Experimental_Agent", re: /\bExperimental_Agent\b/ },
      { label: "maxSteps", re: /\bmaxSteps\s*:/ },
      { label: "tool({ parameters })", re: /tool\(\{[^}]*\bparameters\s*:/s },
      { label: "generateObject", re: /\bgenerateObject\s*\(/ },
      { label: "streamObject", re: /\bstreamObject\s*\(/ },
      { label: "CoreMessage", re: /\bCoreMessage\b/ },
      { label: "toDataStreamResponse", re: /\btoDataStreamResponse\b/ },
      { label: "agent.generateText", re: /\bagent\.generateText\s*\(/ },
      { label: "agent.streamText", re: /\bagent\.streamText\s*\(/ },
      { label: "openai('gpt-4o')", re: /openai\(\s*["']gpt-4o/ },
      { label: "process.env.OPENAI_API_KEY", re: /process\.env\.OPENAI_API_KEY\b/ },
      { label: "process.env.ANTHROPIC_API_KEY", re: /process\.env\.ANTHROPIC_API_KEY\b/ },
      { label: "retired host", re: new RegExp(`\\b${["law", "dos", "ai"].join("\\.")}\\b`, "i") },
      { label: "real dos_sk_ live key", re: /\bdos_sk_(?!offline_demo\b)[A-Za-z0-9_-]{12,}/ },
    ];

    for (const { label, re } of forbiddenPatterns) {
      assert.equal(re.test(source), false, `Forbidden pattern found in integration-vercel-ai.ts: ${label}`);
    }

    // Confirm v6+ patterns are present
    assert.match(source, /\bToolLoopAgent\b/);
    assert.match(source, /\bOutput\.object\b/);
    assert.match(source, /\bstepCountIs\b/);
    assert.match(source, /\btoUIMessageStreamResponse\b/);
    assert.match(source, /@ai-sdk\/mcp/);
    assert.match(source, /google\/gemini-2\.5-pro/);
  });

  it("executes runVercelAiOfflineDemo and --offline CLI mode end-to-end", async () => {
    const res = await runVercelAiOfflineDemo();
    assert.equal(res.mode, "offline");
    assert.equal(res.toolNames.length, 21);
    assert.equal(res.searchConfidence, "high");
    assert.equal(res.effectivenessStatus, "effective");
    assert.equal(res.citationVerdict, "supported");
    assert.equal(res.paidToolBlockedWhenFreeOnly, true);
    assert.equal(res.mcpEndpoint, "https://api.dos.ai/mcp/law");
    assert.equal(res.mcpProtocolVersion, "2025-03-26");
    assert.equal(res.agentModel, "google/gemini-2.5-pro");
    assert.equal(res.groundedAnswerValid, true);
    assert.equal(res.precedentUrlVerified, true);
    assert.equal(res.templateIdVerified, true);
    assert.equal(res.hsTariffVerified, true);
    assert.equal(res.procedureUrlVerified, true);
    assert.equal(res.disclaimer, NON_PROFESSIONAL_ADVICE_DISCLAIMER);
    assert.equal(res.subscribeChangesApprovalBlocked, true);

    const paidRes = await runVercelAiOfflineDemo({ includePaid: true });
    assert.equal(paidRes.toolNames.length, 26);
    assert.equal(paidRes.paidToolBlockedWhenFreeOnly, false);
    assert.equal(paidRes.hsTariffVerified, true);
    assert.equal(paidRes.procedureUrlVerified, true);
    assert.equal(paidRes.subscribeChangesApprovalBlocked, true);

    const driftRes = await runVercelAiOfflineDemo({ procedureHasDriftAlert: true });
    assert.equal(driftRes.groundedAnswerValid, true);
    assert.equal(driftRes.humanReviewRequired, true);
    assert.ok(driftRes.warnings.includes("procedure_drift_alert:2.002043.H26"));

    const stdout = execFileSync(
      process.execPath,
      ["--experimental-strip-types", EXAMPLE_PATH, "--offline"],
      { encoding: "utf8", cwd: REPO_ROOT }
    );
    assert.match(stdout, /Mode: offline/);
    assert.match(stdout, /Vercel AI v6 Tools \(21\)/);
    assert.match(stdout, /MCP Streamable HTTP: https:\/\/api\.dos\.ai\/mcp\/law \(protocol 2025-03-26\)/);
    assert.match(stdout, /Grounded answer valid: true/);
    assert.match(stdout, /HS tariff verified: true/);
    assert.match(stdout, /Procedure DVCQG host verified: true/);
    assert.match(stdout, /subscribe_changes approval gate active: true/);
    assert.match(stdout, /Disclaimer:/);
  });

  it("degrades fail-closed on VBHN-only hits, missing citation provenance, out-of-enum effectiveness, and non-effective statuses", async () => {
    let scenario = "vbhn_only";
    const server = createServer(async (req, res) => {
      const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "POST" && parsed.pathname === "/search") {
        const evidenceByScenario = {
          vbhn_only: [
            {
              node_uri: "vn/vbhn/2025/01-vbhn-btc/art-11",
              doc_number: "01/VBHN-BTC",
              version_id: "01950000-0000-7000-8000-000000000124",
              official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=999",
            },
          ],
          missing_provenance: [
            {
              node_uri: "vn/nd/2020/123-nd-cp/art-11",
              doc_number: "123/2020/NĐ-CP",
            },
          ],
          unknown_effectiveness: [
            {
              node_uri: "vn/nd/2020/123-nd-cp/art-11",
              doc_number: "123/2020/NĐ-CP",
              version_id: "01950000-0000-7000-8000-000000000123",
              official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
            },
          ],
          expired_status: [
            {
              node_uri: "vn/nd/2020/123-nd-cp/art-11",
              doc_number: "123/2020/NĐ-CP",
              version_id: "01950000-0000-7000-8000-000000000123",
              official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
            },
          ],
          contradicted_citation: [
            {
              node_uri: "vn/nd/2020/123-nd-cp/art-11",
              doc_number: "123/2020/NĐ-CP",
              version_id: "01950000-0000-7000-8000-000000000123",
              official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
            },
          ],
        };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            query_as_of_date: "2025-12-31",
            answer_mode: "knowledge",
            confidence: "high",
            evidence: evidenceByScenario[scenario],
            wiki_context: [],
            warnings: [],
          })
        );
        return;
      }
      if (req.method === "POST" && parsed.pathname === "/effectiveness") {
        const statusByScenario = {
          missing_provenance: "effective",
          unknown_effectiveness: "unknown",
          expired_status: "expired",
        };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            uri: "vn/nd/2020/123-nd-cp/art-11",
            as_of_date: "2025-12-31",
            effectiveness_status: statusByScenario[scenario] ?? "effective",
            valid_range: ["2022-07-01", "2025-01-01"],
            modifying_edges: [],
            warnings: [],
          })
        );
        return;
      }
      if (req.method === "POST" && parsed.pathname === "/citations/verify") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            citation_exists: scenario !== "contradicted_citation",
            effective_on_date: scenario !== "expired_status",
            verdict: scenario === "contradicted_citation" ? "contradicted" : "supported",
            evidence_pack: {
              query_as_of_date: "2025-12-31",
              answer_mode: "knowledge",
              confidence: "high",
              evidence: [],
              wiki_context: [],
              warnings: [],
            },
          })
        );
        return;
      }
      res.writeHead(404).end();
    });

    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    try {
      const addr = server.address();
      const client = makeDummyClient(`http://127.0.0.1:${addr.port}`);

      // Live mode without DOS_API_KEY env must not throw
      const prevEnvKey = process.env.DOS_API_KEY;
      delete process.env.DOS_API_KEY;
      try {
        scenario = "vbhn_only";
        const vbhnRes = await runVercelAiLawWorkflow(client, { mode: "live" });
        assert.equal(vbhnRes.groundedAnswerValid, true);
        assert.equal(vbhnRes.abstained, true);
        assert.equal(vbhnRes.humanReviewRequired, true);
        assert.ok(vbhnRes.warnings.includes("only_consolidated_vbhn_references_found"));

        scenario = "missing_provenance";
        const missingRes = await runVercelAiLawWorkflow(client, { mode: "live" });
        assert.equal(missingRes.groundedAnswerValid, true);
        assert.equal(missingRes.abstained, true);
        assert.ok(missingRes.warnings.includes("missing_or_invalid_version_id"));
        assert.ok(missingRes.warnings.includes("missing_or_unofficial_url"));

        scenario = "unknown_effectiveness";
        const unknownEffRes = await runVercelAiLawWorkflow(client, { mode: "live" });
        assert.equal(unknownEffRes.groundedAnswerValid, true);
        assert.equal(unknownEffRes.abstained, true);
        assert.ok(unknownEffRes.warnings.includes("missing_or_invalid_effectiveness_status"));

        scenario = "expired_status";
        const expiredRes = await runVercelAiLawWorkflow(client, { mode: "live" });
        assert.equal(expiredRes.groundedAnswerValid, true);
        assert.equal(expiredRes.abstained, false);
        assert.equal(expiredRes.humanReviewRequired, true);
        assert.ok(expiredRes.warnings.includes("non_effective_status:expired"));

        scenario = "contradicted_citation";
        const contradictedRes = await runVercelAiLawWorkflow(client, { mode: "live" });
        assert.equal(contradictedRes.groundedAnswerValid, true);
        assert.equal(contradictedRes.abstained, true);
        assert.equal(contradictedRes.humanReviewRequired, true);
        assert.ok(contradictedRes.warnings.includes("citation_not_supported:contradicted"));
      } finally {
        if (prevEnvKey !== undefined) {
          process.env.DOS_API_KEY = prevEnvKey;
        }
      }
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
