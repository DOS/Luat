"""REST v1 example using dos-law-sdk."""

from __future__ import annotations

import os
from dos_law_sdk import DosLawClient


def main() -> None:
    api_key = os.environ.get("DOS_API_KEY")
    if not api_key:
        raise RuntimeError("Set DOS_API_KEY (dos_sk_...) before running this example.")

    client = DosLawClient(
        api_key=api_key,
        base_url=os.environ.get("DOS_LAW_BASE_URL", "https://law.dos.ai"),
    )

    # 1. Hybrid Vietnamese legal search filtered by point-in-time validity
    pack = client.search_laws(
        query="hóa đơn điện tử khởi tạo từ máy tính tiền",
        domains=["tax", "e-invoices"],
        as_of_date="2025-12-31",
        min_tier="silver",
        limit=5,
    )
    print("Search confidence:", pack["confidence"])
    for item in pack["evidence"]:
        print(
            f"- [{item['quality_tier']}] {item['doc_number']} "
            f"({item['node_uri']}) -> {item['effectiveness_at_date']}"
        )

    # 2. Point-in-time effectiveness across 2025 vs 2026 transition
    for date in ("2025-12-31", "2026-07-01"):
        eff = client.check_effectiveness(
            doc_uri_or_node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2",
            as_of_date=date,
        )
        print(f"Effectiveness on {date}:", eff["effectiveness_status"], eff["valid_range"])

    # 3. Anti-hallucination citation verification
    citation = client.verify_citation(
        claim_text="Hóa đơn điện tử phải có chữ ký số của người bán trừ trường hợp được miễn.",
        cited_doc_number="123/2020/ND-CP",
        cited_article="Điều 10",
        as_of_date="2025-12-31",
    )
    print(
        "Citation verdict:",
        citation["verdict"],
        "exists:",
        citation["citation_exists"],
        "effective:",
        citation["effective_on_date"],
    )

    # 4. Deterministic human-approved compliance obligations
    obligations = client.check_obligations(
        entity_profile={
            "entity_type": "sme",
            "tax_method": "deduction",
            "employee_count": 15,
        },
        period_ym="2026-01",
    )
    print("Applicable obligations:", len(obligations["obligations"]))


if __name__ == "__main__":
    main()
