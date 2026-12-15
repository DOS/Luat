import { DosLawClient } from "../../sdks/typescript/dist/index.js";

async function main(): Promise<void> {
  const apiKey = process.env.DOS_API_KEY;
  if (!apiKey) {
    throw new Error("Set DOS_API_KEY (dos_sk_...) before running this example.");
  }

  const client = new DosLawClient({
    apiKey,
    baseUrl: process.env.DOS_LAW_BASE_URL ?? "https://api.dos.ai/v1/law",
  });

  // 1. Hybrid Vietnamese legal search filtered by point-in-time validity
  const pack = await client.searchLaws({
    query: "hóa đơn điện tử khởi tạo từ máy tính tiền",
    domains: ["tax", "e-invoices"],
    as_of_date: "2025-12-31",
    min_tier: "silver",
    limit: 5,
  });

  console.log("Search confidence:", pack.confidence);
  for (const item of pack.evidence) {
    console.log(
      `- [${item.quality_tier}] ${item.doc_number} (${item.node_uri}) -> ${item.effectiveness_at_date}`
    );
  }

  // 2. Deterministic point-in-time effectiveness check across 2025 vs 2026 transition
  for (const date of ["2025-12-31", "2026-07-01"]) {
    const eff = await client.checkEffectiveness({
      doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
      as_of_date: date,
    });
    console.log(`Effectiveness on ${date}:`, eff.effectiveness_status, eff.valid_range);
  }

  // 3. Anti-hallucination citation verification
  const citation = await client.verifyCitation({
    claim_text: "Hóa đơn điện tử phải có chữ ký số của người bán trừ trường hợp được miễn.",
    cited_doc_number: "123/2020/ND-CP",
    cited_article: "Điều 10",
    as_of_date: "2025-12-31",
  });
  console.log(
    "Citation verdict:",
    citation.verdict,
    "exists:",
    citation.citation_exists,
    "effective:",
    citation.effective_on_date
  );

  // 4. Deterministic human-approved compliance obligations
  const obligations = await client.checkObligations({
    entity_profile: {
      entity_type: "sme",
      tax_method: "deduction",
      employee_count: 15,
    },
    period_ym: "2026-01",
  });
  console.log("Applicable obligations:", obligations.obligations.length);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
