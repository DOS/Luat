import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  COMPLIANCE_SCREENER_MCP_TOOL_NAMES,
  DosLawClient,
  DosLawMcpClient,
  auditCitationsText,
  type CheckEffectivenessResponse,
  type CheckVat2027Result,
} from "../src/index.js";

describe("v0.55.0 check_vat_2027, Decree 141/441 screeners & modifying_edges[].notes", () => {
  it("exports COMPLIANCE_SCREENER_MCP_TOOL_NAMES and calls check_vat_2027 via MCP", async () => {
    assert.deepEqual(COMPLIANCE_SCREENER_MCP_TOOL_NAMES, [
      "screen_decree_141",
      "screen_decree_441",
      "check_vat_2027",
      "check_pit_bhxh_2026",
    ]);

    const calls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
    const mockResult: CheckVat2027Result = {
      status: "determined",
      regime: "reverted_10_post_cutover",
      applicable_rate_percent: 10,
      rate_badge: "10%",
      headline: "Thuế suất GTGT 10% áp dụng từ 01/01/2027",
      summary: "Chính sách giảm 2% theo NQ 204/2025/QH15 hết hiệu lực sau 31/12/2026.",
      matched_rule_codes: ["VAT2027-REVERT-10"],
      reasons: ["Thời điểm cung cấp và lập hóa đơn từ 01/01/2027 trở đi."],
      warnings: [],
      invoice_action_steps: ["Xuất hóa đơn GTGT thuế suất 10%."],
      citations: [
        {
          node_uri: "vn/luat/2024/48-qh15",
          doc_number: "48/2024/QH15",
          article_label: "Luật Thuế GTGT 48/2024/QH15",
          summary: "Thuế suất 10%.",
          reader_path: "/van-ban/vn/luat/2024/48-qh15",
        },
      ],
      requires_accountant_verification: true,
      disclaimer: "Not tax advice.",
    };

    const mcp = new DosLawMcpClient({
      apiKey: "dos_sk_test_vat_2027",
      fetch: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as {
          id: number;
          params: { name: string; arguments: Record<string, unknown> };
        };
        calls.push(body.params);
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              content: [{ type: "text", text: "10%" }],
              structuredContent: mockResult,
              isError: false,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
    });

    const out = await mcp.checkVat2027({
      category: "standard_general",
      supply_date: "2027-01-05",
      invoice_date: "2027-01-05",
      net_amount_vnd: 100_000_000,
      locale: "vi",
    });

    assert.equal(out.structuredContent?.applicable_rate_percent, 10);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.name, "check_vat_2027");
    assert.equal(calls[0]!.arguments["supply_date"], "2027-01-05");

    await assert.rejects(
      () =>
        mcp.checkVat2027({
          category: "standard_general",
          supply_date: "not-a-date",
          invoice_date: "2027-01-05",
        }),
      /supply_date/
    );
  });

  it("preserves optional modifying_edges[].notes on CheckEffectivenessResponse and citation audit", async () => {
    const effResponse: CheckEffectivenessResponse = {
      uri: "vn/luat/2025/108-qh15",
      as_of_date: "2026-07-01",
      effectiveness_status: "effective",
      valid_range: ["2026-07-01", null],
      modifying_edges: [
        {
          edge_id: "01950000-0000-7000-8000-000000000099",
          relation_type: "exception_to",
          source_node_uri: "vn/nd/2026/254-nd-cp",
          effective_from: "2026-07-01",
          notes: "Khoản 2 Điều 53: quy định chuyển tiếp hóa đơn điện tử.",
        },
      ],
      warnings: [],
    };
    assert.equal(
      effResponse.modifying_edges[0]!.notes,
      "Khoản 2 Điều 53: quy định chuyển tiếp hóa đơn điện tử."
    );

    const client = new DosLawClient({
      apiKey: "dos_sk_test_notes",
      fetch: async () =>
        new Response(JSON.stringify(effResponse), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });

    const report = await auditCitationsText(
      "Theo vn/luat/2025/108-qh15 áp dụng từ 2026-07-01.",
      { client, asOfDate: "2026-07-01" }
    );
    assert.equal(
      report.citations[0]?.modifyingEdges[0]?.notes,
      "Khoản 2 Điều 53: quy định chuyển tiếp hóa đơn điện tử."
    );
  });
});
