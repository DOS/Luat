import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ASSESS_REGULATORY_IMPACT_TOOL_DEFINITION,
  BUSINESS_RISK_LAW_TOOL_DEFINITIONS,
  DosLawClient,
  createLawToolExecutor,
  createLawToolMap,
  getLawToolDefinitions,
  toAnthropicTools,
  toGeminiTools,
  toOpenAiTools,
} from "../src/index.js";

describe("AI Agent tool adapters", () => {
  it("exposes all 26 canonical tools by default and supports Free-tier and read-only filters", () => {
    const all = getLawToolDefinitions();
    assert.equal(all.length, 26);
    assert.equal(all[11]!.name, "assess_regulatory_impact");
    assert.equal(all[12]!.name, "search_precedents");
    assert.equal(all[13]!.name, "get_precedent");
    assert.equal(all[14]!.name, "search_templates");
    assert.equal(all[15]!.name, "get_template");
    assert.equal(all[18]!.name, "search_hs_codes");
    assert.equal(all[19]!.name, "get_hs_tariff");
    assert.equal(all[20]!.name, "search_procedures");
    assert.equal(all[21]!.name, "get_procedure");
    const getProcProps = all[21]!.inputSchema["properties"] as Record<
      string,
      Record<string, unknown>
    >;
    assert.equal(
      getProcProps["code_or_slug"]!["pattern"],
      "^(?!.*\\.\\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$"
    );
    assert.equal(all[22]!.name, "screen_decree_141");
    assert.equal(all[23]!.name, "screen_decree_441");
    assert.equal(all[24]!.name, "check_vat_2027");
    assert.equal(all[25]!.name, "check_pit_bhxh_2026");

    const freeOnly = getLawToolDefinitions({ includePaid: false });
    assert.equal(freeOnly.length, 21);
    assert.equal(
      freeOnly.some(
        (t) =>
          t.name === "check_obligations" ||
          t.name === "subscribe_changes" ||
          t.name === "assess_regulatory_impact" ||
          t.name === "check_business_risk" ||
          t.name === "check_invoice_vendor_risk"
      ),
      false
    );

    const readOnly = getLawToolDefinitions({ readOnlyOnly: true });
    assert.equal(readOnly.length, 25);
    assert.equal(readOnly.some((t) => t.name === "subscribe_changes"), false);

    const subscribe = all.find((t) => t.name === "subscribe_changes")!;
    const props = subscribe.inputSchema["properties"] as Record<string, unknown>;
    assert.equal("tenant_org_id" in props, false);
    assert.equal("subscription_scope" in props, true);
    assert.equal("delivery_mode" in props, true);
  });

  it("formats zero-dependency OpenAI, Anthropic, and Gemini tool declarations", () => {
    const openAi = toOpenAiTools({ includePaid: false });
    assert.equal(openAi.length, 21);
    assert.equal(openAi[0]!.type, "function");
    assert.equal(openAi[0]!.function.name, "search_laws");

    const anthropic = toAnthropicTools({ names: ["search_laws", "verify_citation"] });
    assert.equal(anthropic.length, 2);
    assert.ok(anthropic[0]!.input_schema["properties"]);

    const gemini = toGeminiTools();
    assert.equal(gemini.length, 1);
    assert.equal(gemini[0]!.functionDeclarations.length, 26);
    const serializedGeminiParams = JSON.stringify(
      gemini[0]!.functionDeclarations.map((d) => d.parameters)
    );
    assert.equal(serializedGeminiParams.includes("additionalProperties"), false);
    assert.equal(serializedGeminiParams.includes("tenant_org_id"), false);
  });

  it("dispatches all 11 tools cleanly, enforces filters, and strips tenant_org_id", async () => {
    const calls: Array<{ method?: string; path: string; body?: Record<string, unknown> }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      calls.push({
        method: init?.method,
        path: new URL(String(input)).pathname,
        body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined,
      });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new DosLawClient({ apiKey: "dos_sk_agent_test", fetch: mockFetch });
    const exec = createLawToolExecutor(client);

    await exec("search_laws", { query: "hóa đơn" });
    await exec("get_article", { node_uri: "vn/nd/2020/123-nd-cp/art-10" });
    await exec("get_law_as_of", { doc_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2025-12-31" });
    await exec("check_effectiveness", { doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2025-12-31" });
    await exec("compare_versions", { node_uri: "vn/nd/2020/123-nd-cp/art-10", date_a: "2025-01-01", date_b: "2026-07-01" });
    await exec("get_related_laws", { doc_uri: "vn/nd/2020/123-nd-cp" });
    await exec("get_recent_changes", { since_date: "2026-01-01" });
    await exec("get_wiki_topic", { slug_or_query: "hoa-don-dien-tu" });
    await exec("verify_citation", { claim_text: "claim", cited_doc_number: "123/2020/ND-CP" });
    await exec("check_obligations", { entity_profile: { entity_type: "sme" }, period_ym: "2026-07" });
    await exec("subscribe_changes", {
      domains: ["tax"],
      webhook_url: "https://example.com/hook",
      tenant_org_id: "must-be-stripped",
    });

    assert.equal(calls.length, 11);
    assert.equal("tenant_org_id" in (calls[10]!.body ?? {}), false);

    // Filter enforcement rejects disallowed tools
    const freeExec = createLawToolExecutor(client, { includePaid: false });
    await assert.rejects(() => freeExec("subscribe_changes", {}), /Disallowed or unknown/);
    await assert.rejects(() => freeExec("unknown_tool", {}), /Disallowed or unknown/);

    // createLawToolMap wraps tools cleanly for Vercel AI SDK / custom loops
    const map = createLawToolMap(client, { names: ["search_laws", "verify_citation"] });
    assert.deepEqual(Object.keys(map), ["search_laws", "verify_citation"]);
    const res = await map["search_laws"]!.execute({ query: "thuế GTGT" });
    assert.deepEqual(res, { ok: true });
  });

  it("declares and forwards optional locale on get_law_as_of cleanly", async () => {
    const def = getLawToolDefinitions({ names: ["get_law_as_of"] })[0]!;
    assert.deepEqual(def.inputSchema["required"], ["doc_uri", "as_of_date"]);
    const props = def.inputSchema["properties"] as Record<string, Record<string, unknown>>;
    assert.deepEqual(props["locale"]?.["enum"], ["vi", "en"]);

    const capturedUrls: string[] = [];
    const client = new DosLawClient({
      apiKey: "dos_sk_agent_test",
      fetch: async (input) => {
        capturedUrls.push(String(input));
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    const exec = createLawToolExecutor(client);

    await exec("get_law_as_of", {
      doc_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2025-12-31",
      locale: "en",
    });
    await exec("get_law_as_of", {
      doc_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2025-12-31",
    });

    assert.equal(new URL(capturedUrls[0]!).searchParams.get("locale"), "en");
    assert.equal(new URL(capturedUrls[1]!).searchParams.has("locale"), false);
  });

  it("declares, validates, and forwards optional scope and province on search_laws", async () => {
    const def = getLawToolDefinitions({ names: ["search_laws"] })[0]!;
    assert.deepEqual(def.inputSchema["required"], ["query"]);
    const props = def.inputSchema["properties"] as Record<string, Record<string, unknown>>;
    assert.deepEqual(props["scope"]?.["enum"], ["central", "provincial", "all"]);
    assert.equal(props["province"]?.["type"], "string");

    const openAi = toOpenAiTools({ names: ["search_laws"] })[0]!;
    const openAiProps = openAi.function.parameters["properties"] as Record<
      string,
      Record<string, unknown>
    >;
    assert.deepEqual(openAiProps["scope"]?.["enum"], ["central", "provincial", "all"]);
    assert.equal(openAiProps["province"]?.["type"], "string");

    const capturedBodies: Array<Record<string, unknown>> = [];
    let fetchCalls = 0;
    const client = new DosLawClient({
      apiKey: "dos_sk_agent_test",
      fetch: async (_input, init) => {
        fetchCalls++;
        capturedBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    const exec = createLawToolExecutor(client);

    await assert.rejects(
      () =>
        exec("search_laws", {
          query: "thuế",
          scope: "central",
          province: "da-nang",
        }),
      (err: unknown) => err instanceof RangeError && /central/i.test(err.message)
    );
    assert.equal(fetchCalls, 0);

    await exec("search_laws", {
      query: "hỗ trợ doanh nghiệp",
      scope: "provincial",
      province: "Đà Nẵng",
    });
    await exec("search_laws", {
      query: "luật doanh nghiệp",
      scope: null,
      province: null,
    });

    assert.deepEqual(capturedBodies[0], {
      query: "hỗ trợ doanh nghiệp",
      scope: "provincial",
      province: "Đà Nẵng",
    });
    assert.deepEqual(capturedBodies[1], {
      query: "luật doanh nghiệp",
    });
  });

  it("declares and forwards optional doc_type, status, issuer, year, and search_in on search_laws", async () => {
    const def = getLawToolDefinitions({ names: ["search_laws"] })[0]!;
    assert.deepEqual(def.inputSchema["required"], ["query"]);
    const props = def.inputSchema["properties"] as Record<string, Record<string, unknown>>;
    assert.equal((props["doc_type"]?.["enum"] as string[]).length, 28);
    assert.ok((props["doc_type"]?.["enum"] as string[]).includes("nghi_dinh"));
    assert.deepEqual(props["status"]?.["enum"], [
      "effective",
      "amended",
      "expired",
      "not_yet_effective",
    ]);
    assert.equal(props["issuer"]?.["type"], "string");
    assert.equal(props["issuer"]?.["minLength"], 1);
    assert.equal(props["issuer"]?.["maxLength"], 120);
    assert.equal(props["year"]?.["type"], "integer");
    assert.equal(props["year"]?.["minimum"], 1945);
    assert.equal(props["year"]?.["maximum"], 2100);
    assert.deepEqual(props["search_in"]?.["enum"], ["all", "number", "title", "content"]);

    const openAi = toOpenAiTools({ names: ["search_laws"] })[0]!;
    const openAiProps = openAi.function.parameters["properties"] as Record<
      string,
      Record<string, unknown>
    >;
    assert.deepEqual(openAiProps["search_in"]?.["enum"], ["all", "number", "title", "content"]);

    const gemini = toGeminiTools({ names: ["search_laws"] })[0]!;
    const geminiProps = gemini.functionDeclarations[0]!.parameters["properties"] as Record<
      string,
      Record<string, unknown>
    >;
    assert.equal(geminiProps["year"]?.["minimum"], 1945);
    assert.equal(geminiProps["year"]?.["maximum"], 2100);

    const capturedBodies: Array<Record<string, unknown>> = [];
    let fetchCalls = 0;
    const client = new DosLawClient({
      apiKey: "dos_sk_agent_test",
      fetch: async (_input, init) => {
        fetchCalls++;
        capturedBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    const exec = createLawToolExecutor(client);

    await assert.rejects(
      () =>
        exec("search_laws", {
          query: "thuế",
          scope: "central",
          province: "ha-noi",
          doc_type: "nd",
        }),
      (err: unknown) => err instanceof RangeError && /central/i.test(err.message)
    );
    assert.equal(fetchCalls, 0);

    await exec("search_laws", {
      query: "hóa đơn điện tử",
      doc_type: "thong_tu",
      status: "effective",
      issuer: "  Bộ Tài chính  ",
      year: 2021,
      search_in: "title",
    });
    await exec("search_laws", {
      query: "thuế GTGT",
      doc_type: null,
      status: null,
      issuer: "   ",
      year: null,
      search_in: null,
    });

    assert.deepEqual(capturedBodies[0], {
      query: "hóa đơn điện tử",
      doc_type: "thong_tu",
      status: "effective",
      issuer: "Bộ Tài chính",
      year: 2021,
      search_in: "title",
    });
    assert.deepEqual(capturedBodies[1], {
      query: "thuế GTGT",
    });
  });

  it("includes Business Risk tools by default (22 tools) and allows opting out via includeBusinessRisk: false", async () => {
    assert.equal(BUSINESS_RISK_LAW_TOOL_DEFINITIONS.length, 2);
    for (const def of BUSINESS_RISK_LAW_TOOL_DEFINITIONS) {
      assert.equal(def.tier, "paid");
      assert.equal(def.readOnly, true);
    }

    // Default: all 26 tools, subscribe_changes supports subscription_scope & delivery_mode
    const defaultDefs = getLawToolDefinitions();
    assert.equal(defaultDefs.length, 26);
    assert.equal(defaultDefs[11]!.name, "assess_regulatory_impact");
    assert.equal(
      defaultDefs.some((t) => t.name === "check_business_risk"),
      true
    );
    assert.equal(
      defaultDefs.some((t) => t.name === "check_invoice_vendor_risk"),
      true
    );
    const subscribeDef = defaultDefs.find((t) => t.name === "subscribe_changes")!;
    assert.equal(subscribeDef.inputSchema["required"], undefined);
    assert.ok(Array.isArray(subscribeDef.inputSchema["anyOf"]));
    assert.ok(Array.isArray(subscribeDef.inputSchema["allOf"]));

    // Opt-out: 24 legal tools (11 core + assess_regulatory_impact + 2 case-law + 2 templates + 2 HS tariff + 2 procedures + 4 compliance screeners)
    const withoutRisk = getLawToolDefinitions({ includeBusinessRisk: false });
    assert.equal(withoutRisk.length, 24);
    assert.equal(
      withoutRisk.some(
        (t) =>
          t.name === "check_business_risk" ||
          t.name === "check_invoice_vendor_risk"
      ),
      false
    );

    assert.equal(
      getLawToolDefinitions({ includeBusinessRisk: true, includePaid: false }).length,
      21
    );
    assert.equal(
      getLawToolDefinitions({ includeBusinessRisk: true, readOnlyOnly: true }).length,
      25
    );

    assert.equal(toOpenAiTools().length, 26);
    assert.equal(toAnthropicTools().length, 26);
    assert.equal(
      toGeminiTools()[0]!.functionDeclarations.length,
      26
    );

    const calls: Array<{ method?: string; path: string; body?: Record<string, unknown> }> = [];
    const client = new DosLawClient({
      apiKey: "dos_sk_agent_test",
      fetch: async (input, init) => {
        calls.push({
          method: init?.method,
          path: new URL(String(input)).pathname,
          body: init?.body
            ? (JSON.parse(String(init.body)) as Record<string, unknown>)
            : undefined,
        });
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    // Disallowed when includeBusinessRisk: false
    const coreOnlyExec = createLawToolExecutor(client, { includeBusinessRisk: false });
    await assert.rejects(
      () => coreOnlyExec("check_business_risk", { tax_code: "0101234567" }),
      /Disallowed or unknown/
    );

    // Allowed by default
    const riskMap = createLawToolMap(client, {
      names: ["check_business_risk", "check_invoice_vendor_risk"],
    });
    assert.deepEqual(Object.keys(riskMap), [
      "check_business_risk",
      "check_invoice_vendor_risk",
    ]);

    await riskMap["check_business_risk"]!.execute({
      tax_code: "001090012345",
      include_industries: true,
      force_refresh: null,
    });
    await riskMap["check_invoice_vendor_risk"]!.execute({
      tax_code: "0101234567",
      invoice_date: "2025-07-15",
      invoice_amount_vnd: 5_000_000,
      invoice_type: "vat_einvoice",
    });

    assert.deepEqual(calls, [
      {
        method: "POST",
        path: "/v1/law/risk/lookup",
        body: { tax_code: "001090012345", include_industries: true },
      },
      {
        method: "POST",
        path: "/v1/law/risk/invoice-check",
        body: {
          tax_code: "0101234567",
          invoice_date: "2025-07-15",
          invoice_amount_vnd: 5_000_000,
          invoice_type: "vat_einvoice",
        },
      },
    ]);
  });

  it("includes assess_regulatory_impact by default (position #12) and allows opting out via includeRegulatoryImpact: false", async () => {
    assert.equal(ASSESS_REGULATORY_IMPACT_TOOL_DEFINITION.name, "assess_regulatory_impact");
    assert.equal(ASSESS_REGULATORY_IMPACT_TOOL_DEFINITION.tier, "paid");
    assert.equal(ASSESS_REGULATORY_IMPACT_TOOL_DEFINITION.readOnly, true);

    // Default: included at canonical position #12 (26 tools total)
    const defaultDefs = getLawToolDefinitions();
    assert.equal(defaultDefs.length, 26);
    assert.equal(defaultDefs[11]!.name, "assess_regulatory_impact");
    assert.equal(
      defaultDefs.some((t) => t.name === "assess_regulatory_impact"),
      true
    );

    // Opt-out: 25 tools total
    const withoutImpact = getLawToolDefinitions({ includeRegulatoryImpact: false });
    assert.equal(withoutImpact.length, 25);
    assert.equal(
      withoutImpact.some((t) => t.name === "assess_regulatory_impact"),
      false
    );
    assert.equal(
      getLawToolDefinitions({ includeRegulatoryImpact: true, includePaid: false }).length,
      21
    );
    assert.equal(
      getLawToolDefinitions({ includeRegulatoryImpact: true, readOnlyOnly: true }).length,
      25
    );

    assert.equal(toOpenAiTools().length, 26);
    assert.equal(toAnthropicTools().length, 26);
    const geminiWithImpact = toGeminiTools();
    assert.equal(geminiWithImpact[0]!.functionDeclarations.length, 26);
    assert.equal(
      JSON.stringify(geminiWithImpact).includes("additionalProperties"),
      false
    );

    const calls: Array<{ method?: string; path: string; body?: Record<string, unknown> }> = [];
    const client = new DosLawClient({
      apiKey: "dos_sk_agent_test",
      fetch: async (input, init) => {
        calls.push({
          method: init?.method,
          path: new URL(String(input)).pathname,
          body: init?.body
            ? (JSON.parse(String(init.body)) as Record<string, unknown>)
            : undefined,
        });
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    // Disallowed when includeRegulatoryImpact: false
    const optOutExec = createLawToolExecutor(client, { includeRegulatoryImpact: false });
    await assert.rejects(
      () =>
        optOutExec("assess_regulatory_impact", {
          doc_uri: "vn/nd/2020/123-nd-cp",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
        }),
      /Disallowed or unknown/
    );

    // Allowed by default, and strips tenant_org_id
    const impactMap = createLawToolMap(client, {
      names: ["assess_regulatory_impact"],
    });
    assert.deepEqual(Object.keys(impactMap), ["assess_regulatory_impact"]);

    await impactMap["assess_regulatory_impact"]!.execute({
      node_uri: "vn/nd/2020/123-nd-cp/art-10",
      date_a: "2024-01-01",
      date_b: "2025-07-01",
      entity_profile: { entity_type: "sme" },
      domains: ["tax"],
      tenant_org_id: "must-be-stripped",
    });

    assert.deepEqual(calls, [
      {
        method: "POST",
        path: "/v1/law/compliance/impact",
        body: {
          node_uri: "vn/nd/2020/123-nd-cp/art-10",
          date_a: "2024-01-01",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "sme" },
          domains: ["tax"],
        },
      },
    ]);
  });
});
