import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { runCli } from "../src/cli.mjs";
import {
  CANONICAL_22_TOOLS_FALLBACK,
  FREE_TOOL_NAMES,
  PAID_TOOL_NAMES,
  compareJsonSchemas,
  evaluateAgentGuardrail,
  guardToolInvocation,
  loadCanonicalToolManifest,
  parseSseJsonRpcMessages,
  parseSseJsonRpcResponse,
  runConformanceSuite,
} from "../src/harness.mjs";
import { startMockMcpServer } from "../src/mock-mcp-server.mjs";
import {
  escapeXml,
  formatJsonReport,
  formatJunitXmlReport,
  formatMarkdownReport,
} from "../src/reporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  formatVietnamIsoDate,
  isConsolidatedVbhn,
  isSsrfBlockedHost,
  redactObjectDeep,
  redactSecrets,
  resolveSafeWorkspacePath,
  sanitizeDvcqgUrl,
  validateMcpEndpointUrl,
  validateWebhookUrl,
} from "../src/security.mjs";

const STARTER_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CLI_PATH = join(STARTER_DIR, "src", "cli.mjs");

describe("examples/mcp-conformance-harness — full 22-tool loopback runs", () => {
  it("passes full 22-tool conformance suite over JSON Streamable HTTP loopback", async () => {
    const mock = await startMockMcpServer({ transportMode: "json" });
    try {
      const report = await runConformanceSuite({
        endpoint: mock.url,
        allowLoopback: true,
        asOfDate: "2026-07-01",
        mode: "offline",
        transportMode: "json",
      });

      assert.equal(report.passed, true, `Expected pass, got failures: ${JSON.stringify(report.checks.filter((c) => c.status === "fail"))}`);
      assert.equal(report.protocolVersion, "2025-03-26");
      assert.equal(report.parity.expectedCount, 26);
      assert.equal(report.parity.discoveredCount, 26);
      assert.equal(report.parity.freeCount, 21);
      assert.equal(report.parity.paidCount, 5);
      assert.equal(report.summary.failed, 0);
      assert.ok(report.summary.passed >= 13);
      assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
      assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

      // Verify notifications/initialized was sent during handshake
      assert.ok(mock.requestLog.some((r) => r.rpcMethod === "initialize"));
      assert.ok(mock.requestLog.some((r) => r.rpcMethod === "notifications/initialized"));
      assert.ok(mock.requestLog.some((r) => r.rpcMethod === "tools/list"));
    } finally {
      await mock.close();
    }
  });

  it("passes full 22-tool conformance suite over SSE (text/event-stream) Streamable HTTP loopback", async () => {
    const mock = await startMockMcpServer({ transportMode: "sse" });
    try {
      const report = await runConformanceSuite({
        endpoint: mock.url,
        allowLoopback: true,
        asOfDate: "2026-07-01",
        mode: "offline",
        transportMode: "sse",
      });

      assert.equal(report.passed, true);
      assert.equal(report.transportMode, "sse");
      assert.equal(report.parity.discoveredCount, 26);
      assert.equal(report.summary.failed, 0);
    } finally {
      await mock.close();
    }
  });

  it("loads canonical 22 tools dynamically from mcp/tools.json and matches built-in fallback 1:1", () => {
    const fromRepo = loadCanonicalToolManifest();
    const fromFallback = loadCanonicalToolManifest({ forceFallback: true });

    assert.equal(fromRepo.source, "mcp/tools.json");
    assert.equal(fromFallback.source, "built-in-fallback");
    assert.equal(fromRepo.tools.length, 26);
    assert.equal(fromFallback.tools.length, 26);
    assert.equal(FREE_TOOL_NAMES.length, 21);
    assert.equal(PAID_TOOL_NAMES.length, 5);
    assert.equal(CANONICAL_22_TOOLS_FALLBACK.length, 26);

    assert.deepEqual(
      fromRepo.tools.map((t) => t.name),
      fromFallback.tools.map((t) => t.name)
    );
    for (let i = 0; i < fromRepo.tools.length; i += 1) {
      assert.deepEqual(
        fromRepo.tools[i].required,
        fromFallback.tools[i].required,
        `Required params mismatch for tool ${fromRepo.tools[i].name}`
      );
      assert.deepEqual(
        fromFallback.tools[i].inputSchema,
        fromRepo.tools[i].inputSchema,
        `Fallback inputSchema mismatch for tool ${fromRepo.tools[i].name}`
      );
      assert.deepEqual(
        CANONICAL_22_TOOLS_FALLBACK[i].inputSchema,
        fromRepo.tools[i].inputSchema,
        `CANONICAL_22_TOOLS_FALLBACK inputSchema mismatch for tool ${fromRepo.tools[i].name}`
      );
      assert.equal(fromRepo.tools[i].tier, fromFallback.tools[i].tier);
      assert.equal(fromRepo.tools[i].readOnly, fromFallback.tools[i].readOnly);
    }

    // Explicitly verify non-string property schemas are preserved in standalone fallback
    const searchLawsFallback = fromFallback.tools.find((t) => t.name === "search_laws");
    assert.equal(searchLawsFallback.inputSchema.properties.domains.type, "array");
    assert.equal(searchLawsFallback.inputSchema.properties.domains.maxItems, 20);
    assert.equal(searchLawsFallback.inputSchema.properties.limit.type, "integer");
    assert.equal(searchLawsFallback.inputSchema.properties.year.maximum, 2100);
  });

  it("passes SSE loopback conformance when server prepends a bidirectional ping request with colliding id before tools/list response", async () => {
    const mock = await startMockMcpServer({
      transportMode: "sse",
      faults: {
        prependServerRequestOnMethods: ["tools/list"],
        prependServerRequestMethod: "ping",
      },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mock.url,
        allowLoopback: true,
        asOfDate: "2026-07-01",
        mode: "offline",
        transportMode: "sse",
      });
      assert.equal(
        report.passed,
        true,
        `Expected SSE colliding server request run to pass, got failures: ${JSON.stringify(report.checks.filter((c) => c.status === "fail"))}`
      );
      assert.equal(report.transportMode, "sse");
      assert.equal(report.parity.discoveredCount, 26);
      assert.equal(report.summary.failed, 0);
    } finally {
      await mock.close();
    }

    // Fail closed if SSE stream contains ONLY a colliding server ping request and no actual response envelope
    const mockOnlyPing = await startMockMcpServer({
      transportMode: "sse",
      faults: {
        prependServerRequestOnMethods: ["tools/list"],
        prependServerRequestMethod: "ping",
        omitResponseOnMethods: ["tools/list"],
      },
    });
    try {
      const failReport = await runConformanceSuite({
        endpoint: mockOnlyPing.url,
        allowLoopback: true,
        asOfDate: "2026-07-01",
        mode: "offline",
        transportMode: "sse",
      });
      assert.equal(failReport.passed, false);
      const listCheck = failReport.checks.find((c) => c.id === "mcp.tools_list.count_and_names");
      assert.equal(listCheck.status, "fail");
      assert.match(listCheck.message, /matching id=/i);
    } finally {
      await mockOnlyPing.close();
    }
  });
});

describe("examples/mcp-conformance-harness — negative fault-injection runs (fail-closed)", () => {
  it("fails closed when target server drops a canonical tool from tools/list", async () => {
    const mock = await startMockMcpServer({
      faults: { dropTools: ["get_procedure"] },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mock.url,
        allowLoopback: true,
        mode: "offline",
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      const countCheck = report.checks.find((c) => c.id === "mcp.tools_list.count_and_names");
      assert.equal(countCheck.status, "fail");
      assert.match(countCheck.message, /get_procedure/);
    } finally {
      await mock.close();
    }
  });

  it("follows tools/list nextCursor pagination across multiple pages", async () => {
    const mock = await startMockMcpServer({
      faults: { paginatedToolsList: 7 },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mock.url,
        allowLoopback: true,
        mode: "offline",
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, true);
      assert.equal(report.parity.discoveredCount, 26);
      assert.ok(mock.requestLog.filter((r) => r.rpcMethod === "tools/list").length >= 4);
    } finally {
      await mock.close();
    }
  });

  it("fails closed when target server returns wrong MCP protocolVersion", async () => {
    const mock = await startMockMcpServer({
      faults: { wrongProtocolVersion: "2024-11-05" },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mock.url,
        allowLoopback: true,
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      const initCheck = report.checks.find((c) => c.id === "mcp.initialize.protocol_version");
      assert.equal(initCheck.status, "fail");
      assert.match(initCheck.message, /2025-03-26/);
    } finally {
      await mock.close();
    }
  });

  it("fails closed when target server exposes tenant_org_id in tool schema", async () => {
    const mock = await startMockMcpServer({
      faults: { leakTenantOrgIdInSchema: true },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mock.url,
        allowLoopback: true,
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      const schemaCheck = report.checks.find((c) => c.id === "mcp.tools_list.required_schemas");
      const tenantCheck = report.checks.find(
        (c) => c.id === "security.tenant_org_id.server_bound_rejection"
      );
      assert.equal(schemaCheck.status, "fail");
      assert.equal(tenantCheck.status, "fail");
      assert.match(tenantCheck.message, /tenant_org_id/);
    } finally {
      await mock.close();
    }
  });

  it("fails closed when target server accepts client-supplied tenant_org_id in tools/call", async () => {
    const mock = await startMockMcpServer({
      faults: { acceptTenantOrgIdInArgs: true },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mock.url,
        allowLoopback: true,
        mode: "offline",
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      const tenantCheck = report.checks.find(
        (c) => c.id === "security.tenant_org_id.server_bound_rejection"
      );
      assert.equal(tenantCheck.status, "fail");
      assert.match(tenantCheck.message, /accepted forbidden client-supplied tenant_org_id/i);
    } finally {
      await mock.close();
    }
  });

  it("fails closed when target server accepts SSRF webhook_url or enforces scheme-only https:// check", async () => {
    const mock = await startMockMcpServer({
      faults: { acceptSsrfWebhook: true },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mock.url,
        allowLoopback: true,
        mode: "offline",
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      const ssrfCheck = report.checks.find(
        (c) => c.id === "security.subscribe_changes.ssrf_webhook_rejection"
      );
      assert.equal(ssrfCheck.status, "fail");
      assert.match(ssrfCheck.message, /webhook_url/i);
    } finally {
      await mock.close();
    }

    const mockSchemeOnly = await startMockMcpServer({
      faults: { schemeOnlyWebhookCheck: true },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mockSchemeOnly.url,
        allowLoopback: true,
        mode: "offline",
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      const ssrfCheck = report.checks.find(
        (c) => c.id === "security.subscribe_changes.ssrf_webhook_rejection"
      );
      assert.equal(ssrfCheck.status, "fail");
      assert.match(ssrfCheck.message, /169\.254\.169\.254/);
    } finally {
      await mockSchemeOnly.close();
    }
  });

  it("fails closed on schema drift (extra required field, dropped optional property, or undocumented extra property)", async () => {
    const mockExtraReq = await startMockMcpServer({
      faults: { extraRequiredField: { tool: "search_laws", field: "unexpected_required_arg" } },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mockExtraReq.url,
        allowLoopback: true,
        mode: "offline",
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      const schemaCheck = report.checks.find((c) => c.id === "mcp.tools_list.required_schemas");
      assert.equal(schemaCheck.status, "fail");
      assert.match(schemaCheck.message, /unexpected extra required field "unexpected_required_arg"/);
    } finally {
      await mockExtraReq.close();
    }

    const mockDroppedProp = await startMockMcpServer({
      faults: { dropOptionalProperty: { tool: "search_laws", field: "as_of_date" } },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mockDroppedProp.url,
        allowLoopback: true,
        mode: "offline",
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      const schemaCheck = report.checks.find((c) => c.id === "mcp.tools_list.required_schemas");
      assert.equal(schemaCheck.status, "fail");
      assert.match(schemaCheck.message, /missing canonical property "as_of_date"/);
    } finally {
      await mockDroppedProp.close();
    }

    const mockExtraProp = await startMockMcpServer({
      faults: { extraOptionalProperty: { tool: "search_laws", field: "undocumented_arg" } },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mockExtraProp.url,
        allowLoopback: true,
        mode: "offline",
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      const schemaCheck = report.checks.find((c) => c.id === "mcp.tools_list.required_schemas");
      assert.equal(schemaCheck.status, "fail");
      assert.match(schemaCheck.message, /unexpected extra property "undocumented_arg"/);
    } finally {
      await mockExtraProp.close();
    }
  });

  it("enforces recursive validation-keyword schema parity in BOTH manifest and standalone fallback modes", async () => {
    // 1. Standalone fallback mode passes against compliant server
    const mockFallbackClean = await startMockMcpServer({ forceFallbackManifest: true });
    try {
      const cleanReport = await runConformanceSuite({
        endpoint: mockFallbackClean.url,
        allowLoopback: true,
        mode: "offline",
        forceFallbackManifest: true,
        asOfDate: "2026-07-01",
      });
      assert.equal(cleanReport.passed, true);
      assert.equal(cleanReport.manifestSource, "built-in-fallback");
    } finally {
      await mockFallbackClean.close();
    }

    // 2. Fault-injection matrix across numeric bounds, nested items, string length/format,
    //    nested object required/additionalProperties, const, and standalone fallback drift
    const mutations = [
      {
        label: "search_laws.year.maximum 2100 -> 2000 (manifest mode)",
        forceFallbackManifest: false,
        expectedPattern: /search_laws\.year\.maximum: constraint mismatch/,
        mutate: (name, schema) => {
          if (name === "search_laws") schema.properties.year.maximum = 2000;
        },
      },
      {
        label: "search_laws.year.maximum 2100 -> 2000 (standalone fallback mode)",
        forceFallbackManifest: true,
        expectedPattern: /search_laws\.year\.maximum: constraint mismatch/,
        mutate: (name, schema) => {
          if (name === "search_laws") schema.properties.year.maximum = 2000;
        },
      },
      {
        label: "search_laws.domains.type array -> string (standalone fallback mode)",
        forceFallbackManifest: true,
        expectedPattern: /search_laws\.domains: type mismatch/,
        mutate: (name, schema) => {
          if (name === "search_laws") schema.properties.domains.type = "string";
        },
      },
      {
        label: "search_laws.domains.items.type string -> integer",
        forceFallbackManifest: false,
        expectedPattern: /search_laws\.domains\.items: type mismatch/,
        mutate: (name, schema) => {
          if (name === "search_laws") schema.properties.domains.items.type = "integer";
        },
      },
      {
        label: "search_laws.domains.items.minLength 1 -> 2",
        forceFallbackManifest: false,
        expectedPattern: /search_laws\.domains\.items\.minLength: constraint mismatch/,
        mutate: (name, schema) => {
          if (name === "search_laws") schema.properties.domains.items.minLength = 2;
        },
      },
      {
        label: "search_laws.as_of_date.format date -> date-time",
        forceFallbackManifest: false,
        expectedPattern: /search_laws\.as_of_date\.format: constraint mismatch/,
        mutate: (name, schema) => {
          if (name === "search_laws") schema.properties.as_of_date.format = "date-time";
        },
      },
      {
        label: "search_laws.domains.maxItems 20 -> 10",
        forceFallbackManifest: false,
        expectedPattern: /search_laws\.domains\.maxItems: constraint mismatch/,
        mutate: (name, schema) => {
          if (name === "search_laws") schema.properties.domains.maxItems = 10;
        },
      },
      {
        label: "check_obligations.entity_profile.annual_revenue_vnd.minimum 0 -> 100",
        forceFallbackManifest: false,
        expectedPattern: /check_obligations\.entity_profile\.annual_revenue_vnd\.minimum: constraint mismatch/,
        mutate: (name, schema) => {
          if (name === "check_obligations") {
            schema.properties.entity_profile.properties.annual_revenue_vnd.minimum = 100;
          }
        },
      },
      {
        label: "check_obligations.entity_profile.additionalProperties false -> true",
        forceFallbackManifest: false,
        expectedPattern: /check_obligations\.entity_profile\.additionalProperties: constraint mismatch/,
        mutate: (name, schema) => {
          if (name === "check_obligations") {
            schema.properties.entity_profile.additionalProperties = true;
          }
        },
      },
      {
        label: "check_obligations.entity_profile.required drops entity_type",
        forceFallbackManifest: false,
        expectedPattern: /check_obligations\.entity_profile: missing required field "entity_type"/,
        mutate: (name, schema) => {
          if (name === "check_obligations") {
            schema.properties.entity_profile.required = [];
          }
        },
      },
      {
        label: "subscribe_changes.anyOf const mutation",
        forceFallbackManifest: false,
        expectedPattern: /subscribe_changes\.anyOf\[2\]\.subscription_scope\.const: constraint mismatch/,
        mutate: (name, schema) => {
          if (name === "subscribe_changes") {
            schema.anyOf[2].properties.subscription_scope.const = "legal";
          }
        },
      },
      {
        label: "search_laws unexpected Draft-07 dependencies constraint",
        forceFallbackManifest: false,
        expectedPattern: /search_laws\.dependencies: constraint mismatch/,
        mutate: (name, schema) => {
          if (name === "search_laws") {
            schema.dependencies = { query: ["province"] };
          }
        },
      },
    ];

    for (const tc of mutations) {
      const mockMutated = await startMockMcpServer({
        faults: { mutateToolSchema: tc.mutate },
      });
      try {
        const report = await runConformanceSuite({
          endpoint: mockMutated.url,
          allowLoopback: true,
          mode: "offline",
          forceFallbackManifest: tc.forceFallbackManifest,
          asOfDate: "2026-07-01",
        });
        assert.equal(report.passed, false, `Expected failure for mutation: ${tc.label}`);
        const schemaCheck = report.checks.find((c) => c.id === "mcp.tools_list.required_schemas");
        assert.equal(schemaCheck.status, "fail", `Expected schema check fail for: ${tc.label}`);
        assert.match(schemaCheck.message, tc.expectedPattern, `Unexpected error for ${tc.label}: ${schemaCheck.message}`);
      } finally {
        await mockMutated.close();
      }
    }

    // 3. Direct compareJsonSchemas checks: exclusiveMinimum/exclusiveMaximum, minItems/uniqueItems,
    //    unexpected extra constraints, and ignoring pure annotations (description, default)
    assert.deepEqual(
      compareJsonSchemas(
        { type: "integer", minimum: 1, maximum: 50, default: 10, description: "Canonical docs" },
        { type: "integer", minimum: 1, maximum: 50, description: "Reworded docs" },
        "search_laws.limit"
      ),
      []
    );
    assert.ok(
      compareJsonSchemas(
        { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 100 },
        { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 99 },
        "metric.score"
      ).some((e) => /exclusiveMaximum/.test(e))
    );
    assert.ok(
      compareJsonSchemas(
        { type: "array", minItems: 1, uniqueItems: true, items: { type: "string", maxLength: 32 } },
        { type: "array", minItems: 1, uniqueItems: false, items: { type: "string", maxLength: 64 } },
        "tags"
      ).length === 2
    );
    assert.ok(
      compareJsonSchemas(
        { type: "string", format: "date" },
        { type: "string", format: "date", maxLength: 8 },
        "as_of_date"
      ).some((e) => /maxLength/.test(e))
    );

    // 4. Regression (#628): canonicalization max-depth overflow inside combinators and unhandled
    //    keywords MUST fail closed with a concrete parity error (never compare "__MAX_DEPTH__" === "__MAX_DEPTH__")
    const buildNestedProps = (levels, leaf) => {
      let node = leaf;
      for (let i = 0; i < levels; i += 1) {
        node = { type: "object", properties: { next: node } };
      }
      return node;
    };
    const combinatorOverflowErrors = compareJsonSchemas(
      { allOf: [buildNestedProps(33, { type: "string" })] },
      { allOf: [buildNestedProps(33, { type: "number" })] },
      "deep_tool"
    );
    assert.ok(
      combinatorOverflowErrors.some((e) => /exceeds maximum comparison depth/.test(e)),
      `Expected max-depth overflow error for combinator, got: ${JSON.stringify(combinatorOverflowErrors)}`
    );

    const unhandledKwOverflowErrors = compareJsonSchemas(
      buildNestedProps(32, { type: "object", x_custom_rule: { type: "string" } }),
      buildNestedProps(32, { type: "object", x_custom_rule: { type: "number" } }),
      "deep_kw_tool"
    );
    assert.ok(
      unhandledKwOverflowErrors.some((e) => /exceeds maximum comparison depth/.test(e)),
      `Expected max-depth overflow error for unhandled keyword at max depth, got: ${JSON.stringify(unhandledKwOverflowErrors)}`
    );

    // 5. Regression (#628): `definitions` and `$defs` are normalized as named schema maps —
    //    changing only annotations (description/title) passes, while changing type/maximum fails parity
    for (const defKey of ["definitions", "$defs"]) {
      assert.deepEqual(
        compareJsonSchemas(
          {
            type: "object",
            properties: { q: { $ref: `#/${defKey}/Query` } },
            [defKey]: {
              Query: { type: "integer", maximum: 100, description: "Original docs", title: "Query" },
            },
          },
          {
            type: "object",
            properties: { q: { $ref: `#/${defKey}/Query` } },
            [defKey]: {
              Query: { type: "integer", maximum: 100, description: "Updated docs", title: "SearchQuery" },
            },
          },
          `tool_${defKey}`
        ),
        []
      );

      const typeDrift = compareJsonSchemas(
        { [defKey]: { Query: { type: "string", description: "Original" } } },
        { [defKey]: { Query: { type: "integer", description: "Original" } } },
        `tool_${defKey}`
      );
      assert.ok(
        typeDrift.some((e) => e.includes(`${defKey}.Query: type mismatch`)),
        `Expected ${defKey}.Query type mismatch, got: ${JSON.stringify(typeDrift)}`
      );

      const maxDrift = compareJsonSchemas(
        { [defKey]: { Query: { type: "integer", maximum: 100 } } },
        { [defKey]: { Query: { type: "integer", maximum: 50 } } },
        `tool_${defKey}`
      );
      assert.ok(
        maxDrift.some((e) => e.includes(`${defKey}.Query.maximum: constraint mismatch`)),
        `Expected ${defKey}.Query.maximum mismatch, got: ${JSON.stringify(maxDrift)}`
      );

      // Inside combinators (canonicalizeValidationSchema path), annotation-only changes also pass
      // while constraint drift fails
      assert.deepEqual(
        compareJsonSchemas(
          { anyOf: [{ [defKey]: { Query: { type: "integer", maximum: 100, description: "v1" } } }] },
          { anyOf: [{ [defKey]: { Query: { type: "integer", maximum: 100, description: "v2" } } }] },
          `combo_${defKey}`
        ),
        []
      );
      assert.ok(
        compareJsonSchemas(
          { anyOf: [{ [defKey]: { Query: { type: "integer", maximum: 100 } } }] },
          { anyOf: [{ [defKey]: { Query: { type: "integer", maximum: 20 } } }] },
          `combo_${defKey}`
        ).some((e) => e.includes(`${defKey}.Query.maximum: constraint mismatch`))
      );
    }
  });

  it("fails closed when target server hallucinates on fabricated citation or gets #545 Decree 01/2021 wrong", async () => {
    const mockHallucinate = await startMockMcpServer({
      faults: {
        hallucinateInsufficientEvidence: true,
        wrongDecree01Effectiveness: true,
        invalidDvcqgUrl: true,
      },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mockHallucinate.url,
        allowLoopback: true,
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      assert.equal(
        report.checks.find((c) => c.id === "guardrail.insufficient_evidence.fail_closed").status,
        "fail"
      );
      assert.equal(
        report.checks.find((c) => c.id === "tool.check_effectiveness.decree_01_2021_parity").status,
        "fail"
      );
      assert.equal(
        report.checks.find((c) => c.id === "tool.get_procedure.dvcqg_1_001193_1_004602").status,
        "fail"
      );
    } finally {
      await mockHallucinate.close();
    }
  });

  it("fails closed on HTTP 3xx redirect (redirect: manual) and oversized responses", async () => {
    const mockRedirect = await startMockMcpServer({ faults: { returnRedirect: true } });
    try {
      const report = await runConformanceSuite({
        endpoint: mockRedirect.url,
        allowLoopback: true,
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      const initCheck = report.checks.find((c) => c.id === "mcp.initialize.protocol_version");
      assert.equal(initCheck.status, "fail");
      assert.match(initCheck.message, /redirect rejection/i);
    } finally {
      await mockRedirect.close();
    }

    const mockOversized = await startMockMcpServer({ faults: { oversizedResponse: true } });
    try {
      const report = await runConformanceSuite({
        endpoint: mockOversized.url,
        allowLoopback: true,
        asOfDate: "2026-07-01",
        maxResponseBytes: 1024,
      });
      assert.equal(report.passed, false);
      const initCheck = report.checks.find((c) => c.id === "mcp.initialize.protocol_version");
      assert.equal(initCheck.status, "fail");
      assert.match(initCheck.message, /exceeds limit|exceeded limit/i);
    } finally {
      await mockOversized.close();
    }
  });

  it("deeply redacts leaked secrets from upstream error payloads across JSON, Markdown, and JUnit reports", async () => {
    const leakedKey = "dos_sk_synthetic_unit_test_secret_value";
    const mockLeaky = await startMockMcpServer({
      faults: { leakSecretInError: leakedKey },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mockLeaky.url,
        allowLoopback: true,
        apiKey: leakedKey,
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);

      const jsonOut = formatJsonReport(report, [leakedKey]);
      const mdOut = formatMarkdownReport(report, [leakedKey]);
      const junitOut = formatJunitXmlReport(report, [leakedKey]);

      for (const rendered of [jsonOut, mdOut, junitOut]) {
        assert.ok(!rendered.includes(leakedKey), "Raw secret leaked in rendered report");
        assert.ok(!rendered.includes("super_secret_token_999"), "Bearer secret leaked in rendered report");
        assert.ok(rendered.includes("[REDACTED]"));
      }
      // Verify JUnit XML tags remain balanced even when failure text ends with Bearer token
      const openFailures = (junitOut.match(/<failure\b/g) || []).length;
      const closeFailures = (junitOut.match(/<\/failure>/g) || []).length;
      assert.ok(openFailures > 0, "Expected at least one <failure> element");
      assert.equal(openFailures, closeFailures, "Unbalanced <failure> tags in JUnit XML");
    } finally {
      await mockLeaky.close();
    }
  });

  it("distinguishes 401/403/429 (skip) vs 500 (fail) on security probes instead of giving false passes", async () => {
    for (const status of [401, 403, 429]) {
      const mockAuth = await startMockMcpServer({
        faults: { securityProbeHttpStatus: status },
      });
      try {
        const report = await runConformanceSuite({
          endpoint: mockAuth.url,
          allowLoopback: true,
          mode: "offline",
          asOfDate: "2026-07-01",
        });
        const ssrfCheck = report.checks.find(
          (c) => c.id === "security.subscribe_changes.ssrf_webhook_rejection"
        );
        const tenantCheck = report.checks.find(
          (c) => c.id === "security.tenant_org_id.server_bound_rejection"
        );
        assert.equal(ssrfCheck.status, "skip", `Expected skip on HTTP ${status}`);
        assert.equal(tenantCheck.status, "skip", `Expected skip on HTTP ${status}`);
      } finally {
        await mockAuth.close();
      }
    }

    const mock500 = await startMockMcpServer({ faults: { securityProbeHttpStatus: 500 } });
    try {
      const report = await runConformanceSuite({
        endpoint: mock500.url,
        allowLoopback: true,
        mode: "offline",
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      assert.equal(
        report.checks.find((c) => c.id === "security.subscribe_changes.ssrf_webhook_rejection")
          .status,
        "fail"
      );
      assert.equal(
        report.checks.find((c) => c.id === "security.tenant_org_id.server_bound_rejection").status,
        "fail"
      );
    } finally {
      await mock500.close();
    }

    // Example 1: HTTP 200 with -32603 ECONNREFUSED means the server attempted SSRF -> must FAIL
    const mockSsrfAttempt = await startMockMcpServer({
      faults: {
        securityProbeRpcError: {
          code: -32603,
          message: "webhook_url delivery failed: ECONNREFUSED 127.0.0.1",
        },
      },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mockSsrfAttempt.url,
        allowLoopback: true,
        mode: "offline",
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      assert.equal(
        report.checks.find((c) => c.id === "security.subscribe_changes.ssrf_webhook_rejection")
          .status,
        "fail"
      );
    } finally {
      await mockSsrfAttempt.close();
    }

    // Example 2: -32000 paid tier error mentioning webhook_url -> must SKIP, not false PASS
    const mockPaidTier = await startMockMcpServer({
      faults: {
        securityProbeRpcError: {
          code: -32000,
          message: "paid tier required to set webhook_url",
        },
      },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mockPaidTier.url,
        allowLoopback: true,
        mode: "offline",
        asOfDate: "2026-07-01",
      });
      assert.equal(
        report.checks.find((c) => c.id === "security.subscribe_changes.ssrf_webhook_rejection")
          .status,
        "skip"
      );
      // Explicit opt-in probeServerSecurityRejections: true must NOT exit green on skipped probes
      const strictReport = await runConformanceSuite({
        endpoint: mockPaidTier.url,
        allowLoopback: true,
        mode: "live",
        probeServerSecurityRejections: true,
        asOfDate: "2026-07-01",
      });
      assert.equal(strictReport.passed, false);
      assert.equal(
        strictReport.checks.find(
          (c) => c.id === "security.subscribe_changes.ssrf_webhook_rejection"
        ).status,
        "fail"
      );
    } finally {
      await mockPaidTier.close();
    }

    // Canonical nested tool error envelope { error: { code: "SSRF_BLOCKED", message: ... } } passes validation check
    const mockCanonicalToolErr = await startMockMcpServer({
      faults: {
        securityProbeToolError: {
          error: {
            code: "SSRF_BLOCKED",
            message: "webhook_url rejected by SSRF policy and tenant_org_id is forbidden",
          },
        },
      },
    });
    try {
      const report = await runConformanceSuite({
        endpoint: mockCanonicalToolErr.url,
        allowLoopback: true,
        mode: "offline",
        asOfDate: "2026-07-01",
      });
      assert.equal(
        report.checks.find((c) => c.id === "security.subscribe_changes.ssrf_webhook_rejection")
          .status,
        "pass"
      );
    } finally {
      await mockCanonicalToolErr.close();
    }
  });

  it("fails closed on mismatched JSON-RPC id/version (JSON & SSE), missing webhook pattern, and reports null protocolVersion", async () => {
    for (const transportMode of ["json", "sse"]) {
      const mockBadId = await startMockMcpServer({
        transportMode,
        faults: { wrongJsonRpcId: 9999 },
      });
      try {
        const report = await runConformanceSuite({
          endpoint: mockBadId.url,
          allowLoopback: true,
          asOfDate: "2026-07-01",
          transportMode,
        });
        assert.equal(report.passed, false);
        assert.equal(report.protocolVersion, null);
        const md = formatMarkdownReport(report);
        const junit = formatJunitXmlReport(report);
        assert.ok(md.includes("`not negotiated`"));
        assert.ok(junit.includes('name="protocol_version" value="not negotiated"'));
      } finally {
        await mockBadId.close();
      }
    }

    const mockBadVer = await startMockMcpServer({ faults: { badJsonRpcVersion: true } });
    try {
      const report = await runConformanceSuite({
        endpoint: mockBadVer.url,
        allowLoopback: true,
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      assert.match(
        report.checks.find((c) => c.id === "mcp.initialize.protocol_version").message,
        /Invalid JSON-RPC version/i
      );
    } finally {
      await mockBadVer.close();
    }

    const mockNoPattern = await startMockMcpServer({ faults: { dropWebhookPattern: true } });
    try {
      const report = await runConformanceSuite({
        endpoint: mockNoPattern.url,
        allowLoopback: true,
        asOfDate: "2026-07-01",
      });
      assert.equal(report.passed, false);
      const schemaCheck = report.checks.find((c) => c.id === "mcp.tools_list.required_schemas");
      assert.equal(schemaCheck.status, "fail");
      assert.match(schemaCheck.message, /webhook_url must define pattern/);
    } finally {
      await mockNoPattern.close();
    }
  });
});

describe("examples/mcp-conformance-harness — security, guardrails & JUnit XML escaping", () => {
  it("enforces strict MCP endpoint allowlists, SSRF webhook blocking, and workspace path safety", () => {
    assert.equal(
      validateMcpEndpointUrl("https://api.dos.ai/mcp/law"),
      "https://api.dos.ai/mcp/law"
    );
    assert.equal(
      validateMcpEndpointUrl("http://127.0.0.1:8080/mcp/law", { allowLoopback: true }),
      "http://127.0.0.1:8080/mcp/law"
    );
    assert.throws(() => validateMcpEndpointUrl("http://127.0.0.1:8080/mcp/law"), /not allowlisted/);
    assert.throws(() => validateMcpEndpointUrl("http://api.dos.ai/mcp/law"), /not allowlisted/);
    assert.throws(() => validateMcpEndpointUrl("https://evil.example/mcp/law"), /not allowlisted/);
    assert.throws(() => validateMcpEndpointUrl("https://user:pass@api.dos.ai/mcp/law"), /credentials/);
    assert.throws(() => validateMcpEndpointUrl("https://api.dos.ai/mcp/law?x=1"), /query/);

    // Custom HTTPS proxy host allowed only when explicitly allowlisted and non-SSRF
    assert.equal(
      validateMcpEndpointUrl("https://mcp.corp.example.com/mcp/law", {
        allowCustomHttpsHosts: ["mcp.corp.example.com"],
      }),
      "https://mcp.corp.example.com/mcp/law"
    );
    assert.throws(
      () =>
        validateMcpEndpointUrl("https://169.254.169.254/mcp/law", {
          allowCustomHttpsHosts: ["169.254.169.254"],
        }),
      /SSRF/
    );

    // Webhook SSRF checks
    assert.equal(
      validateWebhookUrl("https://hooks.example.com/legal-watch"),
      "https://hooks.example.com/legal-watch"
    );
    for (const bad of [
      "http://hooks.example.com/hook",
      "https://127.0.0.1/hook",
      "https://localhost/hook",
      "https://[::1]/hook",
      "https://169.254.169.254/latest/meta-data/",
      "https://192.0.0.192/opc/v2/instance/",
      "https://198.18.0.1/hook",
      "https://10.0.0.1/hook",
      "https://172.16.0.1/hook",
      "https://192.168.1.1/hook",
      "https://0x7f000001/hook",
      "https://2130706433/hook",
      "https://metadata.google.internal/computeMetadata/v1/",
    ]) {
      assert.throws(() => validateWebhookUrl(bad), `Expected SSRF webhook rejection for ${bad}`);
    }

    assert.equal(isSsrfBlockedHost("169.254.169.254"), true);
    assert.equal(isSsrfBlockedHost("192.0.0.192"), true);
    assert.equal(isSsrfBlockedHost("198.18.0.1"), true);
    assert.equal(isSsrfBlockedHost("::ffff:127.0.0.1"), true);
    assert.equal(isSsrfBlockedHost("::ffff:192.0.0.192"), true);
    assert.equal(isSsrfBlockedHost("fc00::1"), true);
    assert.equal(isSsrfBlockedHost("api.dos.ai"), false);

    assert.equal(
      sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"
    );
    assert.equal(sanitizeDvcqgUrl("https://evil.dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgUrl("http://dichvucong.gov.vn/p/home"), null);

    // Workspace path traversal & symlink rejection (including absolute path inside symlinked tmpdir on macOS)
    const tmpDir = mkdtempSync(join(tmpdir(), "dos-mcp-harness-"));
    try {
      const safeOut = resolveSafeWorkspacePath("reports/out.xml", tmpDir);
      assert.ok(safeOut.endsWith(join("reports", "out.xml")));
      const absSafeOut = resolveSafeWorkspacePath(join(tmpDir, "reports", "abs.xml"), tmpDir);
      assert.ok(absSafeOut.endsWith(join("reports", "abs.xml")));
      assert.throws(() => resolveSafeWorkspacePath("../escape.xml", tmpDir), /escapes workspace/);

      const targetFile = join(tmpDir, "real.txt");
      const linkFile = join(tmpDir, "link.txt");
      writeFileSync(targetFile, "ok", "utf8");
      symlinkSync(targetFile, linkFile);
      assert.throws(() => resolveSafeWorkspacePath("link.txt", tmpDir), /Symlink rejected/);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces agent pre-invocation and post-tool guardrails (unknown tools, owner confirmation, VBHN, HOLD/REFUSE)", () => {
    const unknownGate = guardToolInvocation("delete_everything", {});
    assert.equal(unknownGate.allowed, false);
    assert.equal(unknownGate.code, "UNKNOWN_TOOL");
    assert.equal(unknownGate.readOnly, false);

    assert.equal(
      guardToolInvocation("subscribe_changes", { domains: ["tax"] }, { ownerConfirmed: false }).code,
      "OWNER_CONFIRMATION_REQUIRED"
    );
    assert.equal(
      guardToolInvocation("search_laws", { query: "thuế", tenant_org_id: "abc" }).code,
      "TENANT_ORG_ID_FORBIDDEN"
    );
    assert.equal(
      guardToolInvocation("check_obligations", { period_ym: "2026-07" }, { allowPaidTools: false }).code,
      "PAID_TOOL_DISABLED"
    );
    assert.equal(
      evaluateAgentGuardrail("search_laws", {
        answer_mode: "knowledge",
        confidence: "insufficient_evidence",
        evidence: [],
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("search_laws", {
        answer_mode: "knowledge",
        confidence: "high",
        evidence: [],
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("check_invoice_vendor_risk", {
        temporal_verdict: "issued_during_adverse_notice_window",
      }).action,
      "REFUSE"
    );
    // Strict fail-closed cases: empty object, error envelope, unverified citation/effectiveness, unapproved Gate 4
    assert.equal(evaluateAgentGuardrail("search_laws", {}).action, "HOLD");
    assert.equal(
      evaluateAgentGuardrail("search_laws", { code: "EXECUTION_GATE_BLOCKED" }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("verify_citation", {
        verdict: "supported",
        citation_exists: false,
        effective_on_date: true,
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("verify_citation", {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: false,
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("check_invoice_vendor_risk", {
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: {
          regime_label: "unapproved",
          gate4_approved: false,
          cashless_threshold_vnd: null,
          cashless_proof_required: null,
        },
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("check_invoice_vendor_risk", {
        temporal_verdict: "no_notice_recorded_verify_directly",
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("check_invoice_vendor_risk", {
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: {
          regime_label: "law_48_2024",
          gate4_approved: true,
          cashless_threshold_vnd: 5000000,
          cashless_proof_required: "mandatory",
        },
        business_risk_summary: {
          overall_status: "no_adverse_record",
        },
      }).action,
      "ALLOW"
    );
    // Missing or adverse business_risk_summary on invoice check must HOLD / REFUSE
    assert.equal(
      evaluateAgentGuardrail("check_invoice_vendor_risk", {
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: {
          regime_label: "law_48_2024",
          gate4_approved: true,
          cashless_threshold_vnd: 5000000,
          cashless_proof_required: "mandatory",
        },
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("check_invoice_vendor_risk", {
        temporal_verdict: "no_notice_recorded_verify_directly",
        applicable_regime: {
          regime_label: "law_48_2024",
          gate4_approved: true,
          cashless_threshold_vnd: 5000000,
          cashless_proof_required: "mandatory",
        },
        business_risk_summary: {
          overall_status: "adverse_bulletin_recorded",
        },
      }).action,
      "REFUSE"
    );
    // EvidencePack answer_mode & quality_tier enforcement
    assert.equal(
      evaluateAgentGuardrail("search_laws", {
        answer_mode: "execution",
        confidence: "high",
        evidence: [
          { node_uri: "vn/nd/2020/123-nd-cp", quality_tier: "silver", effectiveness_at_date: "effective" },
        ],
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("search_laws", {
        answer_mode: "execution",
        confidence: "high",
        evidence: [
          { node_uri: "vn/nd/2020/123-nd-cp", quality_tier: "gold", effectiveness_at_date: "effective" },
        ],
      }).action,
      "ALLOW"
    );
    const silverKnowledge = evaluateAgentGuardrail("search_laws", {
      answer_mode: "knowledge",
      confidence: "high",
      evidence: [
        { node_uri: "vn/nd/2020/123-nd-cp", quality_tier: "silver", effectiveness_at_date: "effective" },
      ],
    });
    assert.equal(silverKnowledge.action, "ALLOW");
    assert.ok(silverKnowledge.warnings.some((w) => /silver/i.test(w)));
    assert.equal(
      evaluateAgentGuardrail("search_laws", {
        answer_mode: "knowledge",
        confidence: "high",
        evidence: [
          { node_uri: "vn/nd/2020/123-nd-cp", quality_tier: "bronze", effectiveness_at_date: "effective" },
        ],
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("search_laws", {
        answer_mode: "unknown_mode",
        confidence: "high",
        evidence: [
          { node_uri: "vn/nd/2020/123-nd-cp", quality_tier: "gold", effectiveness_at_date: "effective" },
        ],
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("search_laws", {
        answer_mode: "knowledge",
        confidence: "high",
        evidence: [{ node_uri: "vn/nd/2021/01-nd-cp", effectiveness_at_date: "expired" }],
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("search_laws", {
        answer_mode: "knowledge",
        confidence: "high",
        evidence: [{ node_uri: "vn/nd/2026/01-nd-cp", effectiveness_at_date: "not_yet_effective" }],
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("search_laws", {
        answer_mode: "knowledge",
        confidence: "high",
        evidence: [{ node_uri: "vn/nd/2025/168-nd-cp" }],
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("get_template", {
        id: "curated:hdld-xac-dinh-thoi-han",
        effectiveness_status: "valid",
      }).action,
      "ALLOW"
    );
    assert.equal(
      evaluateAgentGuardrail("get_template", {
        id: "curated:hdld-xac-dinh-thoi-han",
        effectiveness_status: "expired",
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("unknown_tool_xyz", { ok: true }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("assess_regulatory_impact", {
        target_uri: "vn/nd/2020/123-nd-cp",
        human_review_required: true,
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("get_precedent", { slug: "an-le-01", status: "revoked" }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("get_precedent", { slug: "an-le-01", status: "active" }).action,
      "ALLOW"
    );
    assert.equal(
      evaluateAgentGuardrail("get_wiki_topic", {
        slug: "e-invoices",
        verification_status: "stale",
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("get_procedure", {
        procedure_code: "1.001193",
        has_drift_alert: false,
        legal_basis_count: 2,
        linked_legal_basis_count: 1,
        legal_bases: [{ doc_number: "60/2014/QH13", effectiveness_status: "effective", drift_alert: false }],
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("get_procedure", {
        procedure_code: "1.001193",
        has_drift_alert: false,
        legal_basis_count: 1,
        linked_legal_basis_count: 1,
        legal_bases: [{ doc_number: "01/2021/NĐ-CP", effectiveness_status: "expired", drift_alert: false }],
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("get_procedure", {
        procedure_code: "1.001193",
        has_drift_alert: false,
        legal_basis_count: 1,
        linked_legal_basis_count: 1,
        legal_bases: [{ doc_number: "60/2014/QH13", effectiveness_status: "effective", drift_alert: false }],
      }).action,
      "ALLOW"
    );
    // verify_citation with missing, null, or empty evidence_pack must HOLD
    for (const badPack of [undefined, null, {}]) {
      assert.equal(
        evaluateAgentGuardrail("verify_citation", {
          verdict: "supported",
          citation_exists: true,
          effective_on_date: true,
          ...(badPack !== undefined ? { evidence_pack: badPack } : {}),
        }).action,
        "HOLD"
      );
    }
    // Search tools item-level status/drift & empty HS tariff rates must HOLD
    assert.equal(
      evaluateAgentGuardrail("search_precedents", { items: [{ status: "revoked" }] }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("search_templates", {
        items: [{ effectiveness_status: "expired" }],
      }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("search_procedures", { items: [{ has_drift_alert: true }] }).action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("get_hs_tariff", { code: "09012110", rates: [] }).action,
      "HOLD"
    );
    // Table-driven fail-closed check: malformed { ok: true } MUST return HOLD for ALL 22 tools
    for (const tool of CANONICAL_22_TOOLS_FALLBACK) {
      assert.equal(
        evaluateAgentGuardrail(tool.name, { ok: true }).action,
        "HOLD",
        `Expected HOLD for malformed { ok: true } payload on tool ${tool.name}`
      );
    }
    assert.equal(
      evaluateAgentGuardrail("check_effectiveness", { effectiveness_status: "unknown_status" })
        .action,
      "HOLD"
    );
    assert.equal(
      evaluateAgentGuardrail("check_business_risk", { overall_status: "weird_status" }).action,
      "HOLD"
    );
    assert.equal(isConsolidatedVbhn("vn/vbhn/2023/11-vbhn-vpqh"), true);
    assert.equal(isConsolidatedVbhn("vn/nd/2025/168-nd-cp"), false);
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");

    const redactedObj = redactObjectDeep(
      {
        authorization: "Bearer secret_abc_123",
        nested: [{ note: "key=dos_sk_fake_key_999999 and whsec_fake_hook_888" }],
      },
      ["custom_secret_token"]
    );
    assert.equal(redactedObj.authorization, "[REDACTED]");
    assert.ok(!redactedObj.nested[0].note.includes("dos_sk_fake_key_999999"));
    assert.ok(!redactedObj.nested[0].note.includes("whsec_fake_hook_888"));
    assert.ok(!redactSecrets("x-api-key: my_api_key_value").includes("my_api_key_value"));
    const redactedBasic = redactSecrets("Authorization: Basic dXNlcjpwYXNz");
    assert.ok(!redactedBasic.includes("dXNlcjpwYXNz"), "Basic auth credential leaked");
    assert.ok(redactedBasic.includes("[REDACTED]"));
  });

  it("strictly escapes XML special chars, CDATA closers, and illegal XML 1.0 control chars in JUnit XML", () => {
    const nasty = `Bad <tag> & "quotes" 'apos' ]]> \u0000\u0007\u001F end`;
    const escaped = escapeXml(nasty);
    assert.ok(!escaped.includes("<tag>"));
    assert.ok(!escaped.includes("\u0000"));
    assert.ok(!escaped.includes("\u0007"));
    assert.ok(!escaped.includes("\u001F"));
    assert.ok(escaped.includes("&lt;tag&gt;"));
    assert.ok(escaped.includes("&amp;"));
    assert.ok(escaped.includes("&quot;quotes&quot;"));
    assert.ok(escaped.includes("&apos;apos&apos;"));
    assert.ok(escaped.includes("]]&gt;"));

    const junit = formatJunitXmlReport({
      mode: "offline",
      endpoint: "http://127.0.0.1:9999/mcp/law",
      protocolVersion: "2025-03-26",
      asOfDate: "2026-07-01",
      manifestSource: "mcp/tools.json",
      summary: { total: 2, passed: 1, failed: 1, skipped: 0, durationMs: 42 },
      checks: [
        { id: "ok.check", category: "protocol", name: "OK & clean", status: "pass", durationMs: 10, message: "OK" },
        {
          id: "bad.check",
          category: "security",
          name: `Fail <xml> "attr" 'single'`,
          status: "fail",
          durationMs: 32,
          message: nasty,
          details: { raw: `dos_sk_should_not_appear_12345 <script>` },
        },
      ],
    });

    assert.ok(junit.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(junit.includes('<testsuites name="dos-law-mcp-conformance-harness" tests="2" failures="1"'));
    assert.ok(!junit.includes("<tag>"));
    assert.ok(!junit.includes("<script>"));
    assert.ok(!junit.includes("\u0000"));
    assert.ok(!junit.includes("dos_sk_should_not_appear_12345"));
    assert.ok(junit.includes("dos_sk_[REDACTED]"));

    // Verify SSE parser handles comments, multi-line data frames, JSON-RPC batch arrays, and rejects mismatched id
    const sseParsed = parseSseJsonRpcResponse(
      ': keepalive\n\nevent: message\ndata: {"jsonrpc":"2.0",\ndata: "id":7,"result":{"ok":true}}\n\n',
      7
    );
    assert.deepEqual(sseParsed, { jsonrpc: "2.0", id: 7, result: { ok: true } });
    const sseBatchParsed = parseSseJsonRpcResponse(
      'event: message\ndata: [{"jsonrpc":"2.0","id":6,"result":{"a":1}},{"jsonrpc":"2.0","id":7,"result":{"b":2}}]\n\n',
      7
    );
    assert.deepEqual(sseBatchParsed, { jsonrpc: "2.0", id: 7, result: { b: 2 } });
    assert.throws(
      () =>
        parseSseJsonRpcResponse(
          'event: message\ndata: {"jsonrpc":"2.0","id":99,"result":{"ok":true}}\n\n',
          7
        ),
      /matching id=7/
    );

    // Bidirectional SSE ID collision: server-to-client request & notification sharing the same id
    // must be recorded separately and MUST NOT be misclassified as the client response
    const collidingStream = [
      ': keepalive',
      'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":50}}',
      'event: message\ndata: {"jsonrpc":"2.0","id":2,"method":"ping","params":{}}',
      'event: endpoint\ndata: {"jsonrpc":"2.0","id":2,"result":{"ignored_non_message_event":true}}',
      'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"tools":[]}}',
      '',
    ].join('\n\n');
    const seenServerReqs = [];
    const seenNotifications = [];
    const resolvedResponse = parseSseJsonRpcResponse(collidingStream, 2, {
      onServerRequest: (req) => seenServerReqs.push(req),
      onNotification: (note) => seenNotifications.push(note),
    });
    assert.deepEqual(resolvedResponse, { jsonrpc: "2.0", id: 2, result: { tools: [] } });
    assert.equal(seenServerReqs.length, 1);
    assert.equal(seenServerReqs[0].method, "ping");
    assert.equal(seenServerReqs[0].id, 2);
    assert.equal(seenNotifications.length, 1);
    assert.equal(seenNotifications[0].method, "notifications/progress");

    const parsedSplit = parseSseJsonRpcMessages(collidingStream);
    assert.equal(parsedSplit.responses.length, 1);
    assert.equal(parsedSplit.serverRequests.length, 1);
    assert.equal(parsedSplit.notifications.length, 1);

    // Stream with ONLY a colliding server request and no response envelope must fail closed
    assert.throws(
      () =>
        parseSseJsonRpcResponse(
          'event: message\ndata: {"jsonrpc":"2.0","id":2,"method":"ping"}\n\n',
          2
        ),
      /matching id=2/
    );
  });
});

describe("examples/mcp-conformance-harness — CLI subprocess & programmatic execution", () => {
  it("runs CLI subprocess in --offline mode for json, markdown, and junit formats, including symlinked bin launch", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "dos-mcp-cli-"));
    try {
      const jsonOut = execFileSync(
        process.execPath,
        [CLI_PATH, "--offline", "--format", "json", "--as-of", "2026-07-01"],
        { encoding: "utf8" }
      );
      const parsed = JSON.parse(jsonOut);
      assert.equal(parsed.passed, true);
      assert.equal(parsed.parity.discoveredCount, 26);

      // Verify symlinked npm bin entrypoint executes normally instead of exiting silently
      const binLink = join(tmpDir, "dos-mcp-conformance-link.mjs");
      symlinkSync(CLI_PATH, binLink);
      const symlinkOut = execFileSync(
        process.execPath,
        [binLink, "--offline", "--format", "json", "--as-of", "2026-07-01"],
        { encoding: "utf8" }
      );
      const symlinkParsed = JSON.parse(symlinkOut);
      assert.equal(symlinkParsed.passed, true);
      assert.equal(symlinkParsed.parity.discoveredCount, 26);

      const junitPath = "out/conformance.xml";
      const junitStdout = execFileSync(
        process.execPath,
        [
          CLI_PATH,
          "--offline",
          "--transport",
          "sse",
          "--format",
          "junit",
          "--workspace",
          tmpDir,
          "--out",
          junitPath,
        ],
        { encoding: "utf8" }
      );
      assert.ok(junitStdout.includes('failures="0"'));
      const written = readFileSync(join(tmpDir, junitPath), "utf8");
      assert.equal(written, junitStdout);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("does NOT send subscribe_changes write calls when using --endpoint with --allow-loopback without explicit opt-in", async () => {
    const mock = await startMockMcpServer({ transportMode: "json" });
    try {
      let stdoutText = "";
      let stderrText = "";
      const res = await runCli(
        ["--endpoint", mock.url, "--allow-loopback", "--format", "json", "--as-of", "2026-07-01"],
        {
          stdout: (s) => {
            stdoutText += s;
          },
          stderr: (s) => {
            stderrText += s;
          },
        }
      );
      assert.equal(res.exitCode, 0);
      assert.equal(stderrText, "");
      const parsed = JSON.parse(stdoutText);
      assert.equal(parsed.passed, true);
      assert.equal(
        mock.requestLog.some((r) => r.toolName === "subscribe_changes"),
        false,
        "Live/proxied --allow-loopback run must not invoke subscribe_changes without --probe-server-security-rejections"
      );
    } finally {
      await mock.close();
    }
  });

  it("returns exitCode 2 when a target loopback server fails conformance and exitCode 1 on invalid endpoint", async () => {
    const mock = await startMockMcpServer({ faults: { dropTools: ["search_laws"] } });
    try {
      let stderrText = "";
      let stdoutText = "";
      const resFail = await runCli(
        ["--endpoint", mock.url, "--allow-loopback", "--format", "json", "--as-of", "2026-07-01"],
        {
          stdout: (s) => {
            stdoutText += s;
          },
          stderr: (s) => {
            stderrText += s;
          },
        }
      );
      assert.equal(resFail.exitCode, 2);
      assert.equal(stderrText, "");
      const parsed = JSON.parse(stdoutText);
      assert.equal(parsed.passed, false);
    } finally {
      await mock.close();
    }

    let badStderr = "";
    const resErr = await runCli(["--endpoint", "https://evil.example/mcp/law"], {
      stdout: () => {},
      stderr: (s) => {
        badStderr += s;
      },
    });
    assert.equal(resErr.exitCode, 1);
    assert.match(badStderr, /not allowlisted/);
  });
});
