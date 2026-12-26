import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  COMPLIANCE_SCREENER_MCP_TOOL_NAMES,
  DosLawClient,
  DosLawMcpClient,
  PIT_BHXH_REGIONS,
  PIT_BHXH_WORKER_TYPES,
  PIT_TAX_RESIDENCIES,
  createLawToolExecutor,
  getLawToolDefinitions,
  type CheckPitBhxh2026Input,
  type CheckPitBhxh2026Result,
} from "../src/index.js";

function createMockMcp(
  responder: (
    name: string,
    args: Record<string, unknown>
  ) => Partial<CheckPitBhxh2026Result>
) {
  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
  const mcp = new DosLawMcpClient({
    apiKey: "dos_sk_test_pit_bhxh_2026",
    fetch: async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        id: number;
        params: { name: string; arguments: Record<string, unknown> };
      };
      calls.push(body.params);
      const result: CheckPitBhxh2026Result = {
        status: "calculated",
        as_of_date: String(body.params.arguments["as_of_date"] ?? "2026-07-15"),
        regime_badge: "2026 H2 · Base 2.53M & PIT 109/2025",
        headline: "Mock PIT & BHXH result",
        summary: "Mock summary",
        matched_rule_codes: ["PIT2026-5BRACKET"],
        reasons: ["Mock reason"],
        warnings: [],
        compliance_checklist: ["Verify monthly BHXH deadline."],
        citations: [
          {
            node_uri: "vn/luat/2025/109-qh15",
            doc_number: "109/2025/QH15",
            article_label: "Luật Thuế TNCN 109/2025/QH15",
            summary: "Law 109/2025/QH15",
            reader_path: "/van-ban/vn/luat/2025/109-qh15",
          },
        ],
        requires_accountant_verification: true,
        disclaimer: "Not tax advice.",
        ...responder(body.params.name, body.params.arguments),
      };
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            content: [{ type: "text", text: result.headline }],
            structuredContent: result,
            isError: false,
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    },
  });
  return { mcp, calls };
}

describe("check_pit_bhxh_2026 MCP tool (Law 109/2025/QH15, Law 41/2024/QH15, Decree 253/2026/NĐ-CP)", () => {
  it("exports canonical constants and registers check_pit_bhxh_2026 as 26th free read-only tool", () => {
    assert.ok(COMPLIANCE_SCREENER_MCP_TOOL_NAMES.includes("check_pit_bhxh_2026"));
    assert.equal(PIT_BHXH_WORKER_TYPES.length, 6);
    assert.deepEqual(PIT_TAX_RESIDENCIES, ["resident", "non_resident"]);
    assert.deepEqual(PIT_BHXH_REGIONS, ["I", "II", "III", "IV"]);

    const def = getLawToolDefinitions().find(
      (tool) => tool.name === "check_pit_bhxh_2026"
    );
    assert.ok(def);
    assert.equal(def.tier, "free");
    assert.equal(def.readOnly, true);
    const props = def.inputSchema["properties"] as Record<string, unknown>;
    assert.ok(props["has_valid_pit_commitment"]);
    assert.ok(props["individual_withholding_request"]);
  });

  it("supports 2025 legacy 7-bracket, 2026 H1/H2 Decree 253 5M vs 2M short-term threshold, commitment/request flags, and non-resident 20%", async () => {
    const { mcp, calls } = createMockMcp((_name, args) => {
      const asOf = String(args["as_of_date"]);
      if (args["tax_residency"] === "non_resident") {
        return {
          matched_rule_codes: ["PIT-NON-RESIDENT-20"],
          pit: {
            pit_regime: "flat_20_non_resident",
            gross_salary_vnd: Number(args["gross_salary_vnd"]),
            employee_insurance_deduction_vnd: 0,
            personal_deduction_vnd: 0,
            dependent_deduction_per_person_vnd: 0,
            dependents_count: 0,
            dependent_deduction_total_vnd: 0,
            total_deductions_vnd: 0,
            taxable_income_vnd: Number(args["gross_salary_vnd"]),
            pit_amount_vnd: Number(args["gross_salary_vnd"]) * 0.2,
            effective_pit_rate_percent: 20,
            marginal_pit_rate_percent: 20,
            brackets: [],
          },
        };
      }
      if (args["worker_type"] === "short_term_service_under_1m") {
        const threshold = asOf >= "2026-07-01" ? 5_000_000 : 2_000_000;
        const gross = Number(args["gross_salary_vnd"]);
        const withhold =
          (gross >= threshold && !args["has_valid_pit_commitment"]) ||
          Boolean(args["individual_withholding_request"]);
        return {
          matched_rule_codes: [
            asOf >= "2026-07-01"
              ? "PIT-SHORT-TERM-ND253-5M"
              : "PIT-SHORT-TERM-TT111-2M",
          ],
          pit: {
            pit_regime: "withholding_10_short_term",
            gross_salary_vnd: gross,
            employee_insurance_deduction_vnd: 0,
            personal_deduction_vnd: 0,
            dependent_deduction_per_person_vnd: 0,
            dependents_count: 0,
            dependent_deduction_total_vnd: 0,
            total_deductions_vnd: 0,
            taxable_income_vnd: gross,
            pit_amount_vnd: withhold ? gross * 0.1 : 0,
            effective_pit_rate_percent: withhold ? 10 : 0,
            marginal_pit_rate_percent: withhold ? 10 : 0,
            brackets: [],
          },
        };
      }
      return {
        matched_rule_codes: [
          asOf < "2026-01-01" ? "PIT2025-LEGACY-7BRACKET" : "PIT2026-5BRACKET",
        ],
        pit: {
          pit_regime:
            asOf < "2026-01-01"
              ? "legacy_2025_7_bracket"
              : "law_109_2025_5_bracket",
          gross_salary_vnd: Number(args["gross_salary_vnd"]),
          employee_insurance_deduction_vnd: 3_150_000,
          personal_deduction_vnd: asOf < "2026-01-01" ? 11_000_000 : 15_500_000,
          dependent_deduction_per_person_vnd:
            asOf < "2026-01-01" ? 4_400_000 : 6_200_000,
          dependents_count: Number(args["dependents_count"] ?? 0),
          dependent_deduction_total_vnd: 0,
          total_deductions_vnd: asOf < "2026-01-01" ? 14_150_000 : 18_650_000,
          taxable_income_vnd: 11_350_000,
          pit_amount_vnd: 635_000,
          effective_pit_rate_percent: 2.12,
          marginal_pit_rate_percent: 10,
          brackets: [],
        },
      };
    });

    // 1. Legacy 2025 7-bracket
    const res2025 = await mcp.checkPitBhxh2026({
      as_of_date: "2025-10-15",
      gross_salary_vnd: 30_000_000,
      dependents_count: 1,
    });
    assert.equal(res2025.structuredContent?.pit?.pit_regime, "legacy_2025_7_bracket");

    // 2. 2026 H1 short-term 4,000,000 VND (above 2M historical threshold -> 10% withheld)
    const resH1Short = await mcp.checkPitBhxh2026({
      as_of_date: "2026-06-15",
      worker_type: "short_term_service_under_1m",
      gross_salary_vnd: 4_000_000,
      payments_per_month: 1,
    });
    assert.equal(resH1Short.structuredContent?.pit?.pit_amount_vnd, 400_000);

    // 3. 2026 H2 Decree 253/2026 Art. 50(2) short-term 4,000,000 VND (below 5M -> 0 PIT)
    const resH2ShortBelow5M = await mcp.checkPitBhxh2026({
      as_of_date: "2026-07-01",
      worker_type: "short_term_service_under_1m",
      gross_salary_vnd: 4_000_000,
      has_valid_pit_commitment: false,
      individual_withholding_request: false,
    });
    assert.equal(resH2ShortBelow5M.structuredContent?.pit?.pit_amount_vnd, 0);

    // 4. 2026 H2 Decree 253/2026 Art. 50(2) with individual_withholding_request=true -> 10% withheld
    const resH2Request = await mcp.checkPitBhxh2026({
      as_of_date: "2026-07-15",
      worker_type: "short_term_service_under_1m",
      gross_salary_vnd: 4_000_000,
      individual_withholding_request: true,
    });
    assert.equal(resH2Request.structuredContent?.pit?.pit_amount_vnd, 400_000);
    assert.equal(calls[3]!.arguments["individual_withholding_request"], true);

    // 5. 2026 H2 Decree 253/2026 Art. 50(2) >= 5M with has_valid_pit_commitment=true -> 0 PIT
    const resH2Commitment = await mcp.checkPitBhxh2026({
      as_of_date: "2026-07-15",
      worker_type: "short_term_service_under_1m",
      gross_salary_vnd: 6_000_000,
      has_valid_pit_commitment: true,
    });
    assert.equal(resH2Commitment.structuredContent?.pit?.pit_amount_vnd, 0);
    assert.equal(calls[4]!.arguments["has_valid_pit_commitment"], true);

    // 6. Non-resident flat 20%
    const resNonRes = await mcp.checkPitBhxh2026({
      as_of_date: "2026-08-01",
      tax_residency: "non_resident",
      gross_salary_vnd: 50_000_000,
      locale: "en",
    });
    assert.equal(resNonRes.structuredContent?.pit?.pit_regime, "flat_20_non_resident");
    assert.equal(resNonRes.structuredContent?.pit?.pit_amount_vnd, 10_000_000);
  });

  it("rejects invalid inputs (NaN, Infinity, negative, invalid ISO/calendar dates, out-of-range integers, bad enums, bad booleans)", async () => {
    const { mcp } = createMockMcp(() => ({}));
    const badInputs: Array<[CheckPitBhxh2026Input, RegExp]> = [
      [{ as_of_date: "2026-02-30", gross_salary_vnd: 20_000_000 }, /as_of_date/],
      [{ as_of_date: "not-a-date", gross_salary_vnd: 20_000_000 }, /as_of_date/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: Number.NaN }, /gross_salary_vnd/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: Number.POSITIVE_INFINITY }, /gross_salary_vnd/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: -1 }, /gross_salary_vnd/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: 10_000_000_001 }, /gross_salary_vnd/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: 20_000_000, insurance_salary_vnd: Number.NaN }, /insurance_salary_vnd/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: 20_000_000, dependents_count: 1.5 }, /dependents_count/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: 20_000_000, dependents_count: 21 }, /dependents_count/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: 20_000_000, payments_per_month: 0 }, /payments_per_month/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: 20_000_000, payments_per_month: 32 }, /payments_per_month/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: 20_000_000, worker_type: "invalid" as never }, /worker_type/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: 20_000_000, tax_residency: "invalid" as never }, /tax_residency/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: 20_000_000, region: "V" as never }, /region/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: 20_000_000, has_valid_pit_commitment: "yes" as never }, /has_valid_pit_commitment/],
      [{ as_of_date: "2026-07-01", gross_salary_vnd: 20_000_000, individual_withholding_request: 1 as never }, /individual_withholding_request/],
    ];
    for (const [input, pattern] of badInputs) {
      await assert.rejects(() => mcp.checkPitBhxh2026(input), pattern);
    }

    const executor = createLawToolExecutor(
      new DosLawClient({ apiKey: "dos_sk_test" })
    );
    await assert.rejects(
      () =>
        executor("check_pit_bhxh_2026", {
          as_of_date: "2026-07-01",
          gross_salary_vnd: 20_000_000,
        }),
      /MCP-only compliance screener/
    );
  });
});
