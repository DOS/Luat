"""Streamable HTTP MCP 2025-03-26 example using dos-law-sdk."""

from __future__ import annotations

import json
import os
from dos_law_sdk import DosLawMcpClient


def main() -> None:
    api_key = os.environ.get("DOS_API_KEY")
    if not api_key:
        raise RuntimeError("Set DOS_API_KEY (dos_sk_...) before running this example.")

    mcp = DosLawMcpClient(
        api_key=api_key,
        endpoint=os.environ.get("DOS_LAW_MCP_URL", "https://law.dos.ai/mcp"),
    )

    server_info = mcp.initialize()
    print("MCP initialized:", json.dumps(server_info, ensure_ascii=False))

    tool_list = mcp.list_tools()
    names = [t["name"] for t in tool_list.get("tools", [])]
    print(f"Discovered {len(names)} tools:", ", ".join(names))

    eff = mcp.check_effectiveness(
        doc_uri_or_node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2",
        as_of_date="2025-12-31",
    )
    print("check_effectiveness:", json.dumps(eff, ensure_ascii=False, indent=2))

    ver = mcp.verify_citation(
        claim_text="Nội dung hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP.",
        cited_doc_number="123/2020/ND-CP",
        cited_article="Điều 10",
        as_of_date="2025-12-31",
    )
    print("verify_citation:", json.dumps(ver, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
