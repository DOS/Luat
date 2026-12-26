import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const RUBY_SDK_DIR = join(REPO_ROOT, "sdks/ruby");
const EXPECTED_VERSION = "0.52.0";

const EN_DISCLAIMER =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";
const VI_DISCLAIMER =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const REAL_SECRET_RE = /\bdos_sk_[A-Za-z0-9]{20,}\b/;

function findRuby32Plus() {
  const candidates = [
    process.env.RUBY_BIN,
    "ruby",
    "/opt/homebrew/opt/ruby/bin/ruby",
    "/usr/local/opt/ruby/bin/ruby",
  ].filter(Boolean);

  for (const bin of candidates) {
    const res = spawnSync(
      bin,
      ["-e", 'puts RUBY_VERSION; exit(Gem::Version.new(RUBY_VERSION) >= Gem::Version.new("3.2.0") ? 0 : 1)'],
      { encoding: "utf8" }
    );
    if (res.status === 0) {
      const gemBin = bin.includes("/") ? join(resolve(bin, ".."), "gem") : "gem";
      return { rubyBin: bin, gemBin, version: res.stdout.trim() };
    }
  }
  return null;
}

function collectFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function runRubyConformance(rubyBin, mode, payload) {
  return new Promise((resolveProc) => {
    const child = spawn(rubyBin, [join(RUBY_SDK_DIR, "bin/conformance.rb"), "--mode", mode], {
      cwd: RUBY_SDK_DIR,
      env: process.env,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("close", (status) => {
      try {
        resolveProc({ status, parsed: JSON.parse(stdout.trim()), stdout, stderr });
      } catch {
        resolveProc({ status, parsed: null, stdout, stderr });
      }
    });
    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

describe("Ruby 3.2+ SDK (sdks/ruby, dos-law gem) Contract & Conformance", () => {
  it("validates dos-law.gemspec manifest, Apache-2.0, Ruby >= 3.2.0, version 0.52.0, and zero runtime dependencies", () => {
    const gemspecPath = join(RUBY_SDK_DIR, "dos-law.gemspec");
    const versionPath = join(RUBY_SDK_DIR, "lib/dos_law/version.rb");
    assert.ok(existsSync(gemspecPath), "Missing sdks/ruby/dos-law.gemspec");
    assert.ok(existsSync(versionPath), "Missing sdks/ruby/lib/dos_law/version.rb");

    const gemspec = readFileSync(gemspecPath, "utf8");
    const versionRb = readFileSync(versionPath, "utf8");

    assert.match(gemspec, /spec\.name\s*=\s*"dos-law"/);
    assert.match(gemspec, /spec\.version\s*=\s*DosLaw::VERSION/);
    assert.match(gemspec, /spec\.license\s*=\s*"Apache-2\.0"/);
    assert.match(gemspec, /spec\.required_ruby_version\s*=\s*">= 3\.2\.0"/);
    assert.match(gemspec, /spec\.homepage\s*=\s*"https:\/\/luat\.app"/);
    assert.match(gemspec, /"source_code_uri"\s*=>\s*"https:\/\/github\.com\/DOS\/Luat\/tree\/main\/sdks\/ruby"/);
    assert.match(gemspec, /"changelog_uri"\s*=>\s*"https:\/\/github\.com\/DOS\/Luat\/blob\/main\/CHANGELOG\.md"/);
    assert.equal(
      /add_(?:runtime_)?dependency\b/.test(gemspec),
      false,
      "dos-law.gemspec must have zero runtime dependencies"
    );
    assert.equal(
      /\brequire\s+["'](?:webrick|base64|cgi)["']/.test(
        collectFiles(join(RUBY_SDK_DIR, "lib"))
          .map((f) => readFileSync(f, "utf8"))
          .join("\n")
      ),
      false,
      "Ruby SDK lib/ must not require removed Ruby 4.0 stdlib gems (webrick, base64, cgi)"
    );

    const verMatch = versionRb.match(/\bVERSION\s*=\s*"([^"]+)"/);
    assert.equal(verMatch?.[1], EXPECTED_VERSION, `DosLaw::VERSION must be ${EXPECTED_VERSION}`);
    assert.ok(versionRb.includes('DEFAULT_BASE_URL = "https://api.dos.ai/v1/law"'));
    assert.ok(versionRb.includes('DEFAULT_MCP_URL = "https://api.dos.ai/mcp/law"'));
    assert.ok(versionRb.includes('MCP_PROTOCOL_VERSION = "2025-03-26"'));
  });

  it("covers all 37 OpenAPI REST v1 paths, all 22 MCP tools, VBHN helper, and Webhook headers", () => {
    const libSource = collectFiles(join(RUBY_SDK_DIR, "lib"))
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");

    const canonicalRestPaths = [
      "/catalog",
      "/search",
      "/article",
      "/as-of",
      "/effectiveness",
      "/compare",
      "/related",
      "/recent-changes",
      "/wiki/topics",
      "/citations/verify",
      "/compliance/obligations",
      "/compliance/impact",
      "/watch/subscriptions",
      "/feedback",
      "/annotations",
      "/entitlements",
      "/risk/lookup",
      "/risk/invoice-check",
      "/risk/watchlist",
      "/risk/corrections",
      "/case-law",
      "/templates",
      "/hs-codes",
      "/hs-codes/calculate",
      "/procedures",
    ];
    for (const path of canonicalRestPaths) {
      assert.ok(libSource.includes(path), `sdks/ruby/lib missing REST path: ${path}`);
    }

    const mcpManifest = JSON.parse(readFileSync(join(REPO_ROOT, "mcp/tools.json"), "utf8"));
    assert.equal(mcpManifest.tools.length, 22);
    for (const tool of mcpManifest.tools) {
      assert.ok(libSource.includes(`"${tool.name}"`), `sdks/ruby/lib missing MCP tool: ${tool.name}`);
    }

    assert.ok(libSource.includes("def is_consolidated_legal_doc_ref"), "Missing VBHN helper symbol");
    assert.ok(libSource.includes("CATALOG_QUERY_MAX_LENGTH = 160"), "Missing CATALOG_QUERY_MAX_LENGTH = 160");
    assert.ok(libSource.includes("X-DOS-Legal-Timestamp"));
    assert.ok(libSource.includes("X-DOS-Legal-Delivery-Id"));
    assert.ok(libSource.includes("X-DOS-Legal-Signature"));
  });

  it("enforces bilingual EN & VI non-legal/non-tax disclaimers and Closed-Core/security hygiene", () => {
    const enReadme = readFileSync(join(RUBY_SDK_DIR, "README.md"), "utf8");
    const viReadme = readFileSync(join(RUBY_SDK_DIR, "README.vi.md"), "utf8");

    assert.ok(enReadme.includes(EN_DISCLAIMER), "sdks/ruby/README.md missing canonical EN disclaimer");
    assert.ok(viReadme.includes(VI_DISCLAIMER), "sdks/ruby/README.vi.md missing canonical VI disclaimer");

    for (const file of collectFiles(RUBY_SDK_DIR)) {
      const content = readFileSync(file, "utf8");
      assert.equal(RETIRED_HOST_RE.test(content), false, `Retired law.dos.ai host found in ${file}`);
      assert.equal(REAL_SECRET_RE.test(content), false, `Hardcoded real dos_sk_ secret found in ${file}`);
      // Closed-Core boundary: SDK must never contain DB/scraper/internal-engine code
      assert.equal(/\b(?:SELECT\s+\*\s+FROM|pg_connect|ActiveRecord::Base)\b/.test(content), false, `Closed-Core boundary violation in ${file}`);
    }
  });

  it("executes Ruby test suite, gem build, and conformance runner when Ruby >= 3.2 is installed", async (t) => {
    const rubyInfo = findRuby32Plus();
    if (!rubyInfo) {
      if (process.env.REQUIRE_RUBY_TESTS === "1") {
        assert.fail("Ruby >= 3.2.0 is required when REQUIRE_RUBY_TESTS=1 to execute Ruby SDK tests and conformance");
      }
      t.skip("Ruby >= 3.2.0 not found in PATH or Homebrew");
      return;
    }

    // 1. Run pure-Ruby unit & loopback HTTP test suite
    const testRes = spawnSync(rubyInfo.rubyBin, [join(RUBY_SDK_DIR, "test/run_tests.rb")], {
      cwd: RUBY_SDK_DIR,
      encoding: "utf8",
    });
    assert.equal(
      testRes.status,
      0,
      `Ruby test suite failed (Ruby ${rubyInfo.version}):\nstdout: ${testRes.stdout}\nstderr: ${testRes.stderr}`
    );

    // 2. Verify clean `gem build` with 0 warnings in an isolated output path
    const tmpDir = mkdtempSync(join(tmpdir(), "dos-law-ruby-gem-"));
    try {
      const outGem = join(tmpDir, `dos-law-${EXPECTED_VERSION}.gem`);
      const buildRes = spawnSync(rubyInfo.gemBin, ["build", "dos-law.gemspec", "-o", outGem], {
        cwd: RUBY_SDK_DIR,
        encoding: "utf8",
      });
      assert.equal(
        buildRes.status,
        0,
        `gem build failed:\nstdout: ${buildRes.stdout}\nstderr: ${buildRes.stderr}`
      );
      assert.equal(
        /WARNING:/i.test(`${buildRes.stdout}\n${buildRes.stderr}`),
        false,
        `gem build emitted warnings:\n${buildRes.stdout}\n${buildRes.stderr}`
      );
      assert.ok(existsSync(outGem), "Expected built .gem artifact");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    // 3. Run conformance.rb (constants + uri + hmac against official repo fixtures)
    const hmacVectors = JSON.parse(
      readFileSync(join(REPO_ROOT, "tests/conformance/fixtures/hmac-vectors.json"), "utf8")
    );
    const webhookEvents = JSON.parse(
      readFileSync(join(REPO_ROOT, "tests/conformance/fixtures/webhook-events.valid.json"), "utf8")
    );
    const epSchema = JSON.parse(
      readFileSync(join(REPO_ROOT, "specs/evidence-pack.schema.json"), "utf8")
    );

    const confOffline = await runRubyConformance(rubyInfo.rubyBin, "constants,uri,hmac", {
      enableBusinessRisk: true,
      constants: {
        defaultBaseUrl: "https://api.dos.ai/v1/law",
        defaultMcpUrl: "https://api.dos.ai/mcp/law",
        mcpProtocolVersion: "2025-03-26",
        lawErrorCodes: epSchema.$defs.LawErrorCode.enum,
        vietnamProvinceCodes: epSchema.$defs.VietnamProvinceCode.enum,
        catalogQueryMaxLength: 160,
      },
      uriVectors: [
        {
          uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          validCanonical: true,
          validDocument: false,
          expectedCountry: "vn",
          expectedDocType: "nd",
          expectedYear: 2020,
          expectedNormalizedNumber: "123-nd-cp",
          expectedDocURI: "vn/nd/2020/123-nd-cp",
          expectedNodeType: "clause",
          expectedSegments: [
            { prefix: "art", id: "10" },
            { prefix: "cl", id: "2" },
          ],
        },
        { uri: "vn/nd/2020/123-nd-cp/cl-2/art-10", validCanonical: false, validDocument: false },
      ],
      hmacVectors,
      webhookEvents,
    });
    assert.equal(
      confOffline.status,
      0,
      `conformance.rb (constants,uri,hmac) failed: ${confOffline.stdout}\n${confOffline.stderr}`
    );
    assert.equal(confOffline.parsed?.ok, true);
    assert.equal(confOffline.parsed?.uriChecked, 2);
    assert.equal(confOffline.parsed?.hmacResults?.length, hmacVectors.length);

    // 4. Run conformance.rb --mode mcp against a loopback MCP 2025-03-26 mock server (all 22 tools)
    const mcpManifest = JSON.parse(readFileSync(join(REPO_ROOT, "mcp/tools.json"), "utf8"));
    const mockKey = "dos_sk_ruby_mcp_conf_key";
    const mcpServer = createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const msg = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (msg.id === undefined && msg.method === "notifications/initialized") {
        res.writeHead(202, { "mcp-session-id": "mock-sess-2026" });
        res.end();
        return;
      }
      if (msg.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "mock-sess-2026" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-03-26" } }));
        return;
      }
      if (msg.method === "ping") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }));
        return;
      }
      if (msg.method === "tools/list") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: mcpManifest.tools } }));
        return;
      }
      if (msg.method === "tools/call") {
        const toolSpec = mcpManifest.tools.find((tool) => tool.name === msg.params?.name);
        const toolArgs = msg.params?.arguments ?? {};
        if (!toolSpec) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: `Unknown tool: ${msg.params?.name}` } }));
          return;
        }
        const schema = toolSpec.inputSchema ?? {};
        const requiredKeys = Array.isArray(schema.required) ? schema.required : [];
        const allowedProps = new Set(Object.keys(schema.properties ?? {}));
        const missingReq = requiredKeys.filter((k) => !(k in toolArgs));
        const extraKeys =
          schema.additionalProperties === false
            ? Object.keys(toolArgs).filter((k) => !allowedProps.has(k))
            : [];
        if (missingReq.length > 0 || extraKeys.length > 0) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              error: {
                code: -32602,
                message: `Schema mismatch for ${toolSpec.name}: missing=[${missingReq.join(",")}] extra=[${extraKeys.join(",")}]`,
              },
            })
          );
          return;
        }
        const out = {
          ok: true,
          tool: msg.params.name,
          session: req.headers["mcp-session-id"] === "mock-sess-2026" ? "seen" : "nosess",
        };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out, isError: false },
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((r) => mcpServer.listen(0, "127.0.0.1", r));
    try {
      const { port } = mcpServer.address();
      const confMcp = await runRubyConformance(rubyInfo.rubyBin, "mcp", {
        mcpEndpoint: `http://127.0.0.1:${port}/mcp/law`,
        mcpApiKey: mockKey,
        expectedMcpTools: mcpManifest.tools.map((tool) => tool.name),
        enableBusinessRisk: true,
        enableRegulatoryImpact: true,
        enableCaseLaw: true,
        enableTemplates: true,
        enableHsTariff: true,
        enableProcedures: true,
      });
      assert.equal(
        confMcp.status,
        0,
        `conformance.rb (mcp) failed: ${confMcp.stdout}\n${confMcp.stderr}`
      );
      assert.equal(confMcp.parsed?.ok, true);
      assert.equal(confMcp.parsed?.mcpTools?.length, 22);
    } finally {
      await new Promise((r) => mcpServer.close(r));
    }

    // 5. Run conformance.rb --mode rest against a loopback REST v1 mock server (all 38 routes & feature flags)
    const restKey = "dos_sk_ruby_rest_conf_key";
    const restServer = createServer(async (req, res) => {
      const urlObj = new URL(req.url, "http://127.0.0.1");
      const p = urlObj.pathname;
      const m = req.method;
      const chunks = [];
      for await (const c of req) chunks.push(c);

      if (req.headers["authorization"] !== `Bearer ${restKey}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Bad key" } }));
        return;
      }

      if (m === "GET" && p === "/v1/law/templates/curated%3Ahdld-khong-xac-dinh-thoi-han/docx") {
        res.writeHead(200, {
          "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "content-disposition": 'attachment; filename="hdld.docx"',
        });
        res.end(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]));
        return;
      }

      const json = (obj) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(obj));
      };

      if (m === "GET" && p === "/v1/law/catalog") {
        return json({
          items: [{ doc_uri: "vn/nd/2020/123-nd-cp" }, { doc_uri: "vn/luat/2019/38-2019-qh14" }, { doc_uri: "vn/tt/2021/78-2021-tt-btc" }],
          facets: { total_documents: 3, counts_by_scope: [{ key: "central", count: 2 }, { key: "provincial", count: 1 }] },
          degraded: false,
        });
      }
      if (m === "POST" && p === "/v1/law/search") {
        return json({ confidence: "high", evidence: [{ highlights: [{ start: 0, end: 3 }, { start: 4, end: 8 }] }, {}, {}] });
      }
      if (m === "GET" && p === "/v1/law/article") return json({ breadcrumbs: [{}], evidence_pack: { evidence: [{}] } });
      if (m === "GET" && p === "/v1/law/as-of") return json({ doc_uri: "vn/nd/2020/123-nd-cp", consolidation_type: "synthesized", evidence_pack: { evidence: [{}] } });
      if (m === "POST" && p === "/v1/law/effectiveness") return json({ effectiveness_status: "effective", modifying_edges: [{}] });
      if (m === "POST" && p === "/v1/law/compare") return json({ changed: true, diff_hunks: [{ op: "replace" }] });
      if (m === "POST" && p === "/v1/law/related") return json({ root_doc_uri: "vn/nd/2020/123-nd-cp", depth: 2, edges: [{}] });
      if (m === "POST" && p === "/v1/law/recent-changes") return json({ since_date: "2026-01-01", changes: [{ change_type: "amended" }] });
      if (m === "POST" && p === "/v1/law/wiki/topics") return json({ slug: "hoa-don-dien-tu", verification_status: "verified" });
      if (m === "GET" && p === "/v1/law/wiki/topics/hoa-don-dien-tu") return json({ slug: "hoa-don-dien-tu", page_id: "01950000-0000-7000-8000-000000000001" });
      if (m === "POST" && p === "/v1/law/citations/verify") return json({ verdict: "supported", citation_exists: true, effective_on_date: true });
      if (m === "POST" && p === "/v1/law/compliance/obligations") return json({ period_ym: "2026-07", obligations: [{ status: "human_approved" }] });
      if (m === "POST" && p === "/v1/law/watch/subscriptions") return json({ subscription_id: "01950000-0000-7000-8000-000000000010", webhook_url_host: "example.com", signing_secret_once: "whsec_test_1234567890123456789012345678" });
      if (m === "GET" && p === "/v1/law/watch/subscriptions") return json({ subscriptions: [{ webhook_url_host: "example.com" }] });
      if (m === "DELETE" && p.startsWith("/v1/law/watch/subscriptions/")) return json({ deleted: true });
      if (m === "POST" && p === "/v1/law/feedback") return json({ ticketId: "fb-1", status: "queued_for_review", previewMode: false });
      if (m === "GET" && p === "/v1/law/annotations") return json([{ kind: "bookmark", nodeUri: "vn/nd/2020/123-nd-cp/art-10" }]);
      if (m === "POST" && p === "/v1/law/annotations") return json({ id: "01950000-0000-7000-8000-000000000020", title: "E-invoice", noteBody: "Key provision" });
      if (m === "DELETE" && p.startsWith("/v1/law/annotations/")) return json({ deleted: true });
      if (m === "GET" && p === "/v1/law/entitlements") return json({ tier: "free", watchlist_plan: "free" });
      if (m === "POST" && p === "/v1/law/risk/lookup") return json({ tax_code: "0101234567", overall_status: "no_adverse_record" });
      if (m === "POST" && p === "/v1/law/risk/invoice-check") return json({ tax_code: "0101234567", temporal_verdict: "no_notice_recorded_verify_directly" });
      if (m === "GET" && p === "/v1/law/risk/watchlist") return json({ items: [] });
      if (m === "POST" && p === "/v1/law/risk/watchlist") return json({ subscription_id: "01950000-0000-7000-8000-000000000010", added: 1 });
      if (m === "DELETE" && p.startsWith("/v1/law/risk/watchlist/")) return json({ deleted: true });
      if (m === "POST" && p === "/v1/law/risk/corrections") return json({ request_id: "corr-1", status: "open" });
      if (m === "POST" && p === "/v1/law/compliance/impact") return json({ target_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2", human_review_required: true, impact_level: "medium", impact_basis: "mapped_obligations", diff_summary: { operative_amending_acts: [{ doc_uri: "vn/nd/2025/70-nd-cp", relation_type: "amends", affected_node_uris: ["vn/nd/2020/123-nd-cp/art-10/cl-2"] }] } });
      if (m === "GET" && p === "/v1/law/case-law") return json({ items: [{ slug: "an-le-so-01-2016-al", source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01" }], total: 1, page: 1, limit: 10 });
      if (m === "GET" && p === "/v1/law/case-law/an-le-so-01-2016-al") return json({ slug: "an-le-so-01-2016-al", source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01" });
      if (m === "GET" && p === "/v1/law/templates") return json({ items: [{ id: "proc:1.000123-mau-01", download_url: "https://dichvucong.gov.vn/files/mau-01.docx" }], pagination: { page: 1, limit: 10 } });
      if (m === "GET" && p === "/v1/law/templates/proc%3A1.000123-mau-01") return json({ id: "proc:1.000123-mau-01" });
      if (m === "GET" && p === "/v1/law/hs-codes") return json({ items: [{ code: "84713020" }], page: 1, limit: 10 });
      if (m === "GET" && p === "/v1/law/hs-codes/84713020") return json({ code: "84713020" });
      if (m === "POST" && p === "/v1/law/hs-codes/calculate") return json({ hs_code: "84713020", landed_cost_vnd: 279400000 });
      if (m === "GET" && p === "/v1/law/procedures") return json({ items: [{ procedure_code: "1.002044", source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044" }] });
      if (m === "GET" && p === "/v1/law/procedures/1.002044") return json({ procedure_code: "1.002044", source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044" });

      res.writeHead(404);
      res.end();
    });

    await new Promise((r) => restServer.listen(0, "127.0.0.1", r));
    try {
      const { port } = restServer.address();
      const confRest = await runRubyConformance(rubyInfo.rubyBin, "rest", {
        restBaseUrl: `http://127.0.0.1:${port}/v1/law`,
        restApiKey: restKey,
        enableBusinessRisk: true,
        enableRegulatoryImpact: true,
        enableCaseLaw: true,
        enableTemplates: true,
        enableCuratedDocx: true,
        enableCatalogQuery: true,
        enableHsTariff: true,
        enableProcedures: true,
      });
      assert.equal(
        confRest.status,
        0,
        `conformance.rb (rest) failed: ${confRest.stdout}\n${confRest.stderr}`
      );
      assert.equal(confRest.parsed?.ok, true);
      assert.equal(confRest.parsed?.restRoutes?.length, 38);
    } finally {
      await new Promise((r) => restServer.close(r));
    }
  });
});
