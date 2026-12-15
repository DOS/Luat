import { DosLawMcpClient } from "../../sdks/typescript/dist/index.js";

async function main(): Promise<void> {
  const apiKey = process.env.DOS_API_KEY;
  if (!apiKey) {
    throw new Error("Set DOS_API_KEY (dos_sk_...) before running this example.");
  }

  const mcp = new DosLawMcpClient({
    apiKey,
    endpoint: process.env.DOS_LAW_MCP_URL ?? "https://api.dos.ai/mcp/law",
  });

  // 1. Initialize MCP 2025-03-26 Streamable HTTP session
  const serverInfo = await mcp.initialize();
  console.log("MCP initialized:", JSON.stringify(serverInfo));

  // 2. Discover all 11 canonical legal tools
  const { tools } = await mcp.listTools();
  console.log(
    `Discovered ${tools.length} tools:`,
    tools.map((t) => String(t.name)).join(", ")
  );

  // 3. Invoke point-in-time effectiveness & citation verification tools
  const effectiveness = await mcp.checkEffectiveness({
    doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
    as_of_date: "2025-12-31",
  });
  console.log("check_effectiveness result:", JSON.stringify(effectiveness, null, 2));

  const verification = await mcp.verifyCitation({
    claim_text: "Nội dung hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP.",
    cited_doc_number: "123/2020/ND-CP",
    cited_article: "Điều 10",
    as_of_date: "2025-12-31",
  });
  console.log("verify_citation result:", JSON.stringify(verification, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
