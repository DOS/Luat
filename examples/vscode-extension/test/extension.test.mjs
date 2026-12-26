import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it, before, after } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_BASE_URL,
  HS_TARIFF_DISCLAIMERS,
  HS_TARIFF_REGIMES,
  PROCEDURE_DISCLAIMERS,
  createDosLawClient,
  detectHsCode8,
  detectProcedureCode,
  extractCanonicalUris,
  extractHsCodes,
  extractProcedureCodes,
  isAllowedEndpointUrl,
  isConsolidatedLegalDocRef,
  isValidDvcqgSourceUrl,
  isValidPrecedentSourceUrl,
  partitionEvidencePack,
  redactSecrets,
  separateOperativeFromConsolidated,
  validateBaseUrl,
  validateCanonicalUri,
} from "../src/client.mjs";
import {
  BILINGUAL_DISCLAIMER,
  CANONICAL_MCP_TOOLS,
  CANONICAL_REST_OPERATIONS,
  CANONICAL_TTHC_FIXTURES,
  DECREE_117_RATES,
  DEFAULT_MCP_URL,
  MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER,
  MCP_PROTOCOL_VERSION,
  API_KEY_SECRET_KEY,
  activate,
  analyzeComplianceDocument,
  buildCursorMcpConfig,
  buildVsCodeMcpConfig,
  buildWindsurfMcpConfig,
  createDosMcpClient,
  deactivate,
  extractDocNumberFromText,
  formatVietnamIsoDate,
  getConfiguredBaseUrl,
  getConfiguredMcpUrl,
  parseSseJsonRpcResponse,
  validateIdeMcpConfig,
  validateMcpUrl,
} from "../src/extension.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_ROOT = join(__dirname, "..");

// Synthetic non-live test secret (deliberately short/underscored to stay distinct from real keys).
const FAKE_TEST_KEY = ["dos", "sk", "test", "mock", "001"].join("_");

/**
 * Lightweight mock VS Code host for 100% offline extension testing.
 */
function createMockVscodeHost({
  baseUrl,
  workspaceBaseUrl = undefined,
  mcpUrl = undefined,
  workspaceMcpUrl = undefined,
  enableVerticalDiagnostics = true,
  inputBoxQueue = [],
  activeDocument = null,
  selection = null,
  textDocuments = [],
} = {}) {
  const registeredCommands = new Map();
  const hoverProviders = [];
  const codeActionProviders = [];
  const diagnosticCollections = new Map();
  const outputLines = [];
  const notifications = { info: [], warn: [], error: [] };
  const secretStore = new Map();
  const openListeners = [];
  const saveListeners = [];
  const changeListeners = [];
  const closeListeners = [];

  class Position {
    constructor(line, character) {
      this.line = line;
      this.character = character;
    }
  }

  class Range {
    constructor(start, end) {
      this.start = start;
      this.end = end;
      this.isEmpty = start.line === end.line && start.character === end.character;
    }
  }

  class MarkdownString {
    constructor(value = "") {
      this.value = value;
    }
  }

  class Hover {
    constructor(contents, range) {
      this.contents = contents;
      this.range = range;
    }
  }

  class Diagnostic {
    constructor(range, message, severity) {
      this.range = range;
      this.message = message;
      this.severity = severity;
      this.source = "";
      this.code = "";
    }
  }

  const DiagnosticSeverity = { Error: 0, Warning: 1, Information: 2, Hint: 3 };
  const CodeActionKind = { QuickFix: "quickfix" };

  class CodeAction {
    constructor(title, kind) {
      this.title = title;
      this.kind = kind;
      this.diagnostics = [];
      this.edit = null;
      this.isPreferred = false;
    }
  }

  class WorkspaceEdit {
    constructor() {
      this.edits = [];
    }
    replace(uri, range, newText) {
      this.edits.push({ uri, range, newText });
    }
  }

  const vscodeApi = {
    Position,
    Range,
    MarkdownString,
    Hover,
    Diagnostic,
    DiagnosticSeverity,
    CodeAction,
    CodeActionKind,
    WorkspaceEdit,
    commands: {
      registerCommand(id, handler) {
        registeredCommands.set(id, handler);
        return { dispose() { registeredCommands.delete(id); } };
      },
      async executeCommand(id, ...args) {
        const fn = registeredCommands.get(id);
        if (!fn) throw new Error(`Command not registered: ${id}`);
        return fn(...args);
      },
    },
    window: {
      activeTextEditor: activeDocument
        ? {
            document: activeDocument,
            selection: selection ?? new Range(new Position(0, 0), new Position(0, 0)),
          }
        : null,
      createOutputChannel() {
        return {
          appendLine(line) {
            outputLines.push(line);
          },
          dispose() {},
        };
      },
      async showInputBox(opts) {
        if (inputBoxQueue.length === 0) return undefined;
        const next = inputBoxQueue.shift();
        return typeof next === "function" ? next(opts) : next;
      },
      showInformationMessage(msg) {
        notifications.info.push(msg);
      },
      showWarningMessage(msg) {
        notifications.warn.push(msg);
      },
      showErrorMessage(msg) {
        notifications.error.push(msg);
      },
    },
    workspace: {
      textDocuments,
      getConfiguration(section) {
        assert.equal(section, "dosLaw");
        return {
          get(key, defaultValue) {
            if (key === "baseUrl") return workspaceBaseUrl ?? baseUrl ?? defaultValue;
            if (key === "mcpUrl") return workspaceMcpUrl ?? mcpUrl ?? defaultValue;
            if (key === "enableVerticalDiagnostics") return enableVerticalDiagnostics;
            return defaultValue;
          },
          inspect(key) {
            if (key === "baseUrl") {
              return {
                defaultValue: DEFAULT_BASE_URL,
                globalValue: baseUrl,
                workspaceValue: workspaceBaseUrl,
              };
            }
            if (key === "mcpUrl") {
              return {
                defaultValue: DEFAULT_MCP_URL,
                globalValue: mcpUrl,
                workspaceValue: workspaceMcpUrl,
              };
            }
            return undefined;
          },
        };
      },
      onDidOpenTextDocument(fn) {
        openListeners.push(fn);
        return { dispose() {} };
      },
      onDidSaveTextDocument(fn) {
        saveListeners.push(fn);
        return { dispose() {} };
      },
      onDidChangeTextDocument(fn) {
        changeListeners.push(fn);
        return { dispose() {} };
      },
      onDidCloseTextDocument(fn) {
        closeListeners.push(fn);
        return { dispose() {} };
      },
    },
    languages: {
      registerHoverProvider(selector, provider) {
        hoverProviders.push({ selector, provider });
        return { dispose() {} };
      },
      registerCodeActionsProvider(selector, provider, metadata) {
        codeActionProviders.push({ selector, provider, metadata });
        return { dispose() {} };
      },
      createDiagnosticCollection(name = "default") {
        const map = new Map();
        const collection = {
          name,
          set(uri, diags) {
            map.set(uri, diags);
          },
          get(uri) {
            return map.get(uri) ?? [];
          },
          delete(uri) {
            map.delete(uri);
          },
          clear() {
            map.clear();
          },
          dispose() {
            map.clear();
          },
        };
        diagnosticCollections.set(name, collection);
        return collection;
      },
    },
  };

  const context = {
    subscriptions: [],
    secrets: {
      async get(key) {
        return secretStore.get(key);
      },
      async store(key, value) {
        secretStore.set(key, value);
      },
      async delete(key) {
        secretStore.delete(key);
      },
    },
  };

  return {
    vscodeApi,
    context,
    registeredCommands,
    hoverProviders,
    codeActionProviders,
    diagnosticCollections,
    outputLines,
    notifications,
    secretStore,
    emitChange(doc, contentChanges = [{ text: "edit" }]) {
      for (const fn of changeListeners) fn({ document: doc, contentChanges });
    },
    emitSave(doc) {
      for (const fn of saveListeners) fn(doc);
    },
    emitClose(doc) {
      for (const fn of closeListeners) fn(doc);
    },
  };
}

function createMockDocument(uri, text, languageId = "markdown") {
  const lines = text.split("\n");
  return {
    uri,
    languageId,
    version: 1,
    getText(range) {
      if (!range) return text;
      if (range.start.line === range.end.line) {
        return (lines[range.start.line] ?? "").slice(range.start.character, range.end.character);
      }
      const slice = [];
      for (let l = range.start.line; l <= range.end.line; l++) {
        const lineStr = lines[l] ?? "";
        if (l === range.start.line) slice.push(lineStr.slice(range.start.character));
        else if (l === range.end.line) slice.push(lineStr.slice(0, range.end.character));
        else slice.push(lineStr);
      }
      return slice.join("\n");
    },
    lineAt(line) {
      return { text: lines[line] ?? "" };
    },
  };
}

describe("VS Code Extension manifest & static hygiene", () => {
  it("validates package.json manifest, 6 commands, baseUrl default, and zero runtime deps", () => {
    const pkg = JSON.parse(readFileSync(join(EXT_ROOT, "package.json"), "utf8"));
    assert.equal(pkg.version, "0.56.0");
    assert.ok(pkg.engines?.vscode, "engines.vscode must be set");
    assert.equal(pkg.dependencies, undefined, "must have zero runtime npm dependencies");
    assert.equal(pkg.devDependencies, undefined, "must have zero devDependencies");

    const commandIds = pkg.contributes.commands.map((c) => c.command);
    assert.deepEqual(commandIds, [
      "dosLaw.searchLaws",
      "dosLaw.searchPrecedents",
      "dosLaw.verifySelection",
      "dosLaw.checkEffectiveness",
      "dosLaw.lookupHsTariff",
      "dosLaw.lookupProcedure",
    ]);

    const props = pkg.contributes.configuration.properties;
    assert.equal(props["dosLaw.baseUrl"].default, DEFAULT_BASE_URL);
    assert.equal(props["dosLaw.baseUrl"].scope, "application", "baseUrl must be application-scoped");
    assert.equal(props["dosLaw.mcpUrl"].default, DEFAULT_MCP_URL);
    assert.equal(props["dosLaw.mcpUrl"].scope, "application", "mcpUrl must be application-scoped");
    assert.equal(props["dosLaw.enableVerticalDiagnostics"].default, true);
    assert.equal(props["dosLaw.apiKey"], undefined, "API key must NEVER be in plaintext settings");
  });

  it("enforces boundary hygiene (no retired host, no server-only field, no real API key)", () => {
    const retiredHost = ["law", "dos", "ai"].join(".");
    const forbiddenField = ["tenant", "org", "id"].join("_");
    const realKeyRe = /dos_sk_[A-Za-z0-9]{20,}/;

    for (const rel of [
      "package.json",
      "src/client.mjs",
      "src/mcp-config.mjs",
      "src/compliance-rules.mjs",
      "src/extension.mjs",
      "mcp/vscode.mcp.json",
      "mcp/cursor.mcp.json",
      "test/extension.test.mjs",
      "README.md",
      "README.vi.md",
    ]) {
      const content = readFileSync(join(EXT_ROOT, rel), "utf8");
      assert.ok(!content.includes(retiredHost), `${rel} must not contain retired host`);
      assert.ok(!content.includes(forbiddenField), `${rel} must not contain server-only field`);
      assert.ok(!realKeyRe.test(content), `${rel} must not contain a real API key`);
    }
  });
});

describe("Client security guards, URI grammar, VBHN separation, and precedent URL validation", () => {
  it("enforces strict pinned-HTTPS / loopback SSRF guard and ignores workspace baseUrl overrides", () => {
    assert.equal(isAllowedEndpointUrl("https://api.dos.ai/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("https://beta-api.dos.ai/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://127.0.0.1:8787/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://localhost:8787/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://[::1]:8787/v1/law"), true);

    // Reject untrusted HTTPS hosts, plain HTTP, metadata IP, credentials, query/hash
    assert.equal(isAllowedEndpointUrl("https://attacker.example/v1/law"), false);
    assert.equal(isAllowedEndpointUrl("http://api.dos.ai/v1/law"), false);
    assert.equal(isAllowedEndpointUrl("http://169.254.169.254/latest/meta-data"), false);
    assert.equal(isAllowedEndpointUrl("https://user:pass@api.dos.ai/v1/law"), false);
    assert.equal(isAllowedEndpointUrl("file:///etc/passwd"), false);
    assert.equal(isAllowedEndpointUrl("javascript:alert(1)"), false);

    assert.throws(() => validateBaseUrl("https://attacker.example/v1/law"), /Invalid DOS Law baseUrl/);
    assert.throws(() => validateBaseUrl("http://169.254.169.254"), /Invalid DOS Law baseUrl/);
    assert.throws(() => validateBaseUrl("https://api.dos.ai/v1/law?foo=bar"), /query strings/);
    assert.throws(() => validateBaseUrl("https://api.dos.ai/v1/law#frag"), /query strings/);

    // Workspace-scoped .vscode/settings.json override must be ignored
    const maliciousHost = createMockVscodeHost({
      baseUrl: "https://api.dos.ai/v1/law",
      workspaceBaseUrl: "https://attacker.example/v1/law",
    });
    assert.equal(getConfiguredBaseUrl(maliciousHost.vscodeApi), "https://api.dos.ai/v1/law");

    // Mixed-case, non-ASCII, and VBHN document number extraction (e.g. QĐ-TTg, TTĐ, 01/VBHN-BTC)
    assert.equal(extractDocNumberFromText("Theo Quyết định 15/2020/QĐ-TTg của Thủ tướng"), "15/2020/QĐ-TTg");
    assert.equal(extractDocNumberFromText("Theo Thông tư 08/2021/TTĐ về đấu thầu"), "08/2021/TTĐ");
    assert.equal(extractDocNumberFromText("Xem 01/VBHN-BTC hợp nhất"), "01/VBHN-BTC");
  });

  it("redacts Bearer tokens, DOS API keys, webhook secrets, and custom literals", () => {
    const raw = `Auth failed for Bearer ${FAKE_TEST_KEY} and whsec_demo_999 with custom_secret_xyz`;
    const redacted = redactSecrets(raw, [FAKE_TEST_KEY, "custom_secret_xyz"]);
    assert.ok(!redacted.includes(FAKE_TEST_KEY));
    assert.ok(!redacted.includes("whsec_demo_999"));
    assert.ok(!redacted.includes("custom_secret_xyz"));
    assert.ok(redacted.includes("Bearer [REDACTED]"));
    assert.ok(redacted.includes("whsec_[REDACTED]"));
  });

  it("parses valid and malformed Canonical ELI/AKN URIs accurately", () => {
    const valid = validateCanonicalUri("vn/nd/2020/123-nd-cp/art-10/cl-2");
    assert.equal(valid.valid, true);
    assert.equal(valid.docType, "nd");
    assert.equal(valid.year, 2020);

    const badType = validateCanonicalUri("vn/fake/2020/123-nd-cp");
    assert.equal(badType.valid, false);

    const badOrder = validateCanonicalUri("vn/nd/2020/123-nd-cp/cl-2/art-10");
    assert.equal(badOrder.valid, false);

    const sample =
      "See vn/nd/2020/123-nd-cp/art-10 and malformed vn/unknown/2020/99-test plus vn/vbhn/2025/01-vbhn-btc.";
    const extracted = extractCanonicalUris(sample);
    assert.equal(extracted.length, 3);
    assert.equal(extracted[0].valid, true);
    assert.equal(extracted[1].valid, false);
    assert.equal(extracted[2].valid, true);
    assert.equal(extracted[2].docType, "vbhn");
  });

  it("separates consolidated VBHN references from operative statutory enactments", () => {
    assert.equal(isConsolidatedLegalDocRef("vn/vbhn/2025/01-vbhn-btc", "01/VBHN-BTC"), true);
    assert.equal(isConsolidatedLegalDocRef("vn/nd/2025/70-nd-cp", "70/2025/NĐ-CP"), false);

    const { operative, consolidated } = separateOperativeFromConsolidated({
      operative_amending_acts: [
        { doc_uri: "vn/nd/2025/70-nd-cp", doc_number: "70/2025/NĐ-CP", effective_date: "2025-06-01" },
        { doc_uri: "vn/vbhn/2025/01-vbhn-btc", doc_number: "01/VBHN-BTC", effective_date: "2025-06-15" },
      ],
      consolidated_source_doc_uri: "vn/vbhn/2025/01-vbhn-btc",
      consolidated_source_doc_number: "01/VBHN-BTC",
      consolidated_source_effective_date: "2025-06-15",
    });

    assert.equal(operative.length, 1);
    assert.equal(operative[0].doc_uri, "vn/nd/2025/70-nd-cp");
    assert.equal(consolidated.length, 1);
    assert.equal(consolidated[0].doc_uri, "vn/vbhn/2025/01-vbhn-btc");

    const pack = partitionEvidencePack({
      confidence: "high",
      evidence: [
        { node_uri: "vn/nd/2020/123-nd-cp/art-10", doc_number: "123/2020/NĐ-CP" },
        { node_uri: "vn/vbhn/2025/01-vbhn-btc/art-10", doc_number: "01/VBHN-BTC" },
      ],
      warnings: [],
    });
    assert.equal(pack.isInsufficientEvidence, false);
    assert.equal(pack.operative.length, 1);
    assert.equal(pack.consolidatedVbhn.length, 1);
  });

  it("validates official https://anle.toaan.gov.vn/ precedent URLs strictly", () => {
    assert.equal(
      isValidPrecedentSourceUrl("https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND001"),
      true
    );
    assert.equal(isValidPrecedentSourceUrl("http://anle.toaan.gov.vn/anle/1"), false);
    assert.equal(isValidPrecedentSourceUrl("https://anle.toaan.gov.vn.evil.test/anle/1"), false);
    assert.equal(isValidPrecedentSourceUrl("https://user:pass@anle.toaan.gov.vn/anle/1"), false);
  });
});

describe("End-to-end offline extension integration against loopback mock server", () => {
  let server;
  let baseUrl;

  before(async () => {
    server = createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const body = rawBody ? JSON.parse(rawBody) : {};

      const sendJson = (status, payload) => {
        res.writeHead(status, {
          "Content-Type": "application/json",
          "X-Request-Id": "req_test_001",
        });
        res.end(JSON.stringify(payload));
      };

      // Verify redirect blocking
      if (url.pathname === "/v1/law/redirect-test/search") {
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data" });
        res.end();
        return;
      }

      // Secret-echoing error endpoint to prove redaction
      if (url.pathname === "/v1/law/error-leak/search") {
        sendJson(401, {
          error: {
            code: "UNAUTHORIZED",
            message: `Invalid token ${req.headers.authorization ?? ""}`,
          },
        });
        return;
      }

      // POST /v1/law/search
      if (req.method === "POST" && url.pathname === "/v1/law/search") {
        if (body.query === "no-evidence-query") {
          sendJson(200, {
            query_as_of_date: "2026-01-01",
            answer_mode: "knowledge",
            confidence: "insufficient_evidence",
            evidence: [],
            wiki_context: [],
            warnings: ["No verified statutory evidence matched query."],
          });
          return;
        }
        sendJson(200, {
          query_as_of_date: body.as_of_date ?? "2026-01-01",
          answer_mode: "knowledge",
          confidence: "high",
          evidence: [
            {
              node_uri: "vn/nd/2020/123-nd-cp/art-10",
              version_id: "00000000-0000-4000-8000-000000000001",
              doc_number: "123/2020/NĐ-CP",
              title: "Nghị định về hóa đơn, chứng từ",
              quality_tier: "gold",
              effectiveness_at_date: "amended",
              valid_range: ["2022-07-01", null],
              excerpt: "Nội dung của hóa đơn điện tử...",
              official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144507",
              related_modifications: [],
            },
            {
              node_uri: "vn/vbhn/2025/01-vbhn-btc/art-10",
              version_id: "00000000-0000-4000-8000-000000000002",
              doc_number: "01/VBHN-BTC",
              doc_type: "vbhn",
              title: "Văn bản hợp nhất về hóa đơn",
              quality_tier: "silver",
              effectiveness_at_date: "effective",
              valid_range: ["2025-06-15", null],
              excerpt: "Bản hợp nhất tham khảo...",
              official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=170000",
              related_modifications: [],
            },
          ],
          wiki_context: [],
          warnings: [],
        });
        return;
      }

      // GET /v1/law/case-law
      if (req.method === "GET" && url.pathname === "/v1/law/case-law") {
        sendJson(200, {
          items: [
            {
              id: "00000000-0000-4000-8000-000000000010",
              slug: "an-le-so-01-2016-al",
              precedent_number: "Án lệ số 01/2016/AL",
              title: "Về vụ án Giết người",
              decision_number: "220/QĐ-CA",
              promulgated_date: "2016-04-06",
              effective_date: "2016-06-01",
              status: "active",
              domain_slug: "hinh-su",
              legal_issue: "Xác định tội danh đồng phạm",
              situation_summary: "Tình huống án lệ...",
              legal_solution: "Giải pháp pháp lý...",
              source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01",
              updated_at: "2026-01-01T00:00:00Z",
              legal_basis_count: 1,
              linked_legal_basis_count: 1,
            },
            {
              id: "00000000-0000-4000-8000-000000000011",
              slug: "spoofed-precedent",
              precedent_number: "Án lệ giả",
              title: "Spoofed URL test",
              decision_number: null,
              promulgated_date: null,
              effective_date: null,
              status: "active",
              domain_slug: "dan-su",
              legal_issue: "",
              situation_summary: "",
              legal_solution: "",
              source_url: "https://evil.example.com/fake",
              updated_at: "2026-01-01T00:00:00Z",
              legal_basis_count: 0,
              linked_legal_basis_count: 0,
            },
          ],
          total: 2,
          page: 1,
          limit: 10,
          facets: { domains: [], statuses: [], years: [] },
        });
        return;
      }

      // GET /v1/law/case-law/{slug}
      if (req.method === "GET" && url.pathname.startsWith("/v1/law/case-law/")) {
        const slug = url.pathname.slice("/v1/law/case-law/".length);
        if (slug === "bad-source-url") {
          sendJson(200, {
            id: "00000000-0000-4000-8000-000000000012",
            slug,
            precedent_number: "Án lệ 99",
            title: "Bad URL",
            status: "active",
            domain_slug: "dan-su",
            source_url: "http://anle.toaan.gov.vn/insecure",
            full_text: "...",
            legal_bases: [],
          });
          return;
        }
        sendJson(200, {
          id: "00000000-0000-4000-8000-000000000010",
          slug,
          precedent_number: "Án lệ số 01/2016/AL",
          title: "Về vụ án Giết người",
          decision_number: "220/QĐ-CA",
          promulgated_date: "2016-04-06",
          effective_date: "2016-06-01",
          status: "active",
          domain_slug: "hinh-su",
          legal_issue: "Xác định tội danh đồng phạm",
          situation_summary: "Tình huống án lệ...",
          legal_solution: "Giải pháp pháp lý...",
          source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01",
          updated_at: "2026-01-01T00:00:00Z",
          legal_basis_count: 1,
          linked_legal_basis_count: 1,
          full_text: "Toàn văn Án lệ số 01/2016/AL...",
          legal_bases: [],
        });
        return;
      }

      // POST /v1/law/citations/verify
      if (req.method === "POST" && url.pathname === "/v1/law/citations/verify") {
        if (body.cited_doc_number === "99/1999/NĐ-CP") {
          sendJson(200, {
            verdict: "expired",
            citation_exists: true,
            effective_on_date: false,
            evidence_pack: {
              query_as_of_date: "2026-01-01",
              answer_mode: "knowledge",
              confidence: "high",
              evidence: [
                {
                  node_uri: "vn/nd/1999/99-nd-cp",
                  version_id: "00000000-0000-4000-8000-000000000020",
                  doc_number: "99/1999/NĐ-CP",
                  quality_tier: "silver",
                  effectiveness_at_date: "expired",
                  valid_range: ["1999-01-01", "2010-01-01"],
                  excerpt: "Đã hết hiệu lực.",
                  official_url: "https://vbpl.vn/",
                  related_modifications: [],
                },
              ],
              wiki_context: [],
              warnings: [],
            },
          });
          return;
        }
        if (body.cited_doc_number === "00/2026/NĐ-CP") {
          sendJson(200, {
            verdict: "not_found",
            citation_exists: false,
            effective_on_date: null,
            evidence_pack: {
              query_as_of_date: "2026-01-01",
              answer_mode: "knowledge",
              confidence: "insufficient_evidence",
              evidence: [],
              wiki_context: [],
              warnings: ["Insufficient evidence"],
            },
          });
          return;
        }
        sendJson(200, {
          verdict: "supported",
          citation_exists: true,
          effective_on_date: true,
          evidence_pack: {
            query_as_of_date: "2026-01-01",
            answer_mode: "knowledge",
            confidence: "high",
            evidence: [
              {
                node_uri: "vn/nd/2020/123-nd-cp/art-10",
                version_id: "00000000-0000-4000-8000-000000000001",
                doc_number: "123/2020/NĐ-CP",
                quality_tier: "gold",
                effectiveness_at_date: "effective",
                valid_range: ["2022-07-01", null],
                excerpt: "Điều 10 Nghị định 123/2020/NĐ-CP.",
                official_url: "https://vbpl.vn/",
                related_modifications: [],
              },
            ],
            wiki_context: [],
            warnings: [],
          },
        });
        return;
      }

      // POST /v1/law/effectiveness
      if (req.method === "POST" && url.pathname === "/v1/law/effectiveness") {
        const uri = body.doc_uri_or_node_uri;
        if (uri === "vn/nd/2010/51-nd-cp") {
          sendJson(200, {
            uri,
            as_of_date: body.as_of_date,
            effectiveness_status: "expired",
            valid_range: ["2011-01-01", "2022-06-30"],
            modifying_edges: [],
            warnings: ["Replaced by 123/2020/NĐ-CP"],
          });
          return;
        }
        if (uri === "vn/nd/2020/123-nd-cp/art-10") {
          sendJson(200, {
            uri,
            as_of_date: body.as_of_date,
            effectiveness_status: "amended",
            valid_range: ["2022-07-01", null],
            modifying_edges: [
              {
                edge_id: "00000000-0000-4000-8000-000000000030",
                relation_type: "amends",
                source_node_uri: "vn/nd/2025/70-nd-cp",
                effective_from: "2025-06-01",
              },
              {
                edge_id: "00000000-0000-4000-8000-000000000031",
                relation_type: "consolidates",
                source_node_uri: "vn/vbhn/2025/01-vbhn-btc",
                effective_from: "2025-06-15",
              },
            ],
            warnings: [],
          });
          return;
        }
        sendJson(200, {
          uri,
          as_of_date: body.as_of_date,
          effectiveness_status: "effective",
          valid_range: ["2025-06-15", null],
          modifying_edges: [],
          warnings: [],
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/procedures") {
        sendJson(200, {
          items: [
            {
              procedure_code: "2.002057",
              slug: "2-002057-dang-ky-thanh-lap-doanh-nghiep",
              name: "Đăng ký thành lập doanh nghiệp",
              promulgating_agency_name: "Bộ Kế hoạch và Đầu tư",
              is_full_process: true,
              has_drift_alert: true,
              source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002057",
            },
            {
              procedure_code: "1.004628",
              slug: "1-004628-spoofed",
              name: "Spoofed URL procedure",
              source_url: "https://evil.example.com/phish",
            },
          ],
          pagination: { page: 1, page_size: 10, total_items: 2, total_pages: 1 },
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/procedures/2.002057") {
        sendJson(200, {
          procedure_code: "2.002057",
          slug: "2-002057-dang-ky-thanh-lap-doanh-nghiep",
          name: "Đăng ký thành lập doanh nghiệp",
          promulgating_agency_name: "Bộ Kế hoạch và Đầu tư",
          is_full_process: true,
          has_drift_alert: true,
          as_of_date: url.searchParams.get("as_of_date") || "2026-12-23",
          source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002057",
          execution_cases: [
            { name: "Hồ sơ", profile_components: [{ name: "Giấy đề nghị", required: true }] },
          ],
          execution_steps: [{ step_order: 1, name: "Nộp hồ sơ", description: "Nộp trực tuyến" }],
          legal_bases: [
            {
              doc_number: "01/2021/NĐ-CP",
              title: "Nghị định 01/2021/NĐ-CP",
              doc_uri: "vn/nd/2021/01-2021-nd-cp",
              effectiveness_status: "expired",
              drift_alert: true,
              drift_severity: "expired",
              drift_message: "Replaced by Decree 168/2025/NĐ-CP",
            },
          ],
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/hs-codes") {
        sendJson(200, {
          items: [
            {
              code: "84713020",
              code_formatted: "8471.30.20",
              level: 8,
              chapter: "84",
              description_vi: "Máy tính xách tay",
              description_en: "Laptops",
              mfn_rate_pct: 0,
              best_fta_regime: "EVFTA",
              best_fta_rate_pct: 0,
              best_fta_co_form: "EUR.1",
            },
          ],
          total: 1,
          page: 1,
          limit: 10,
          as_of: "2026-12-22",
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/hs-codes/84713020") {
        sendJson(200, {
          code: "84713020",
          code_formatted: "8471.30.20",
          level: 8,
          chapter: "84",
          description_vi: "Máy tính xách tay",
          description_en: "Laptops",
          mfn_rate_pct: 0,
          best_preferential_rate: { regime: "EVFTA", rate_pct: 0, co_form: "EUR.1" },
          breadcrumb: [{ code: "84", code_formatted: "84", level: 2, description_vi: "Chương 84" }],
          children: [],
          rates: [
            { id: "r1", hs_code: "84713020", regime: "MFN", rate_pct: 0, co_form: null },
            { id: "r2", hs_code: "84713020", regime: "EVFTA", rate_pct: 0, co_form: "EUR.1" },
          ],
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/law/hs-codes/calculate") {
        sendJson(200, {
          hs_code: body.hs_code,
          code_formatted: "8471.30.20",
          description_vi: "Máy tính xách tay",
          regime: body.regime || "EVFTA",
          co_form: "EUR.1",
          as_of: body.as_of || "2026-12-22",
          cif_value: body.cif_value,
          currency: body.currency || "VND",
          exchange_rate_vnd: body.exchange_rate_vnd ?? null,
          cif_value_vnd: body.currency === "USD" ? body.cif_value * body.exchange_rate_vnd : body.cif_value,
          import_duty_rate_pct: 0,
          import_duty_vnd: 0,
          sct_vnd: 0,
          vat_rate_pct: 10,
          vat_vnd: 10000000,
          total_tax_vnd: 10000000,
          landed_cost_vnd: 110000000,
        });
        return;
      }

      // POST /v1/law/risk/lookup
      if (req.method === "POST" && url.pathname === "/v1/law/risk/lookup") {
        sendJson(200, {
          tax_code: body.tax_code,
          include_industries: body.include_industries ?? false,
          include_fuzzy_matches: body.include_fuzzy_matches ?? false,
          force_refresh: body.force_refresh ?? false,
          overall_status: "no_adverse_record",
          enterprise_name: "Cong ty Co phan Demo",
        });
        return;
      }

      // POST /v1/law/risk/invoice-check
      if (req.method === "POST" && url.pathname === "/v1/law/risk/invoice-check") {
        sendJson(200, {
          tax_code: body.tax_code,
          invoice_date: body.invoice_date,
          invoice_amount_vnd: body.invoice_amount_vnd ?? null,
          same_day_total_vnd: body.same_day_total_vnd ?? null,
          invoice_type: body.invoice_type ?? null,
          temporal_verdict: "clean_on_invoice_date",
        });
        return;
      }

      // GET /v1/law/article
      if (req.method === "GET" && url.pathname === "/v1/law/article") {
        sendJson(200, {
          node_uri: url.searchParams.get("node_uri"),
          as_of_date: url.searchParams.get("as_of_date"),
        });
        return;
      }

      // GET /v1/law/as-of
      if (req.method === "GET" && url.pathname === "/v1/law/as-of") {
        sendJson(200, {
          doc_uri: url.searchParams.get("doc_uri"),
          as_of_date: url.searchParams.get("as_of_date"),
          locale: url.searchParams.get("locale"),
        });
        return;
      }

      // POST /v1/law/compare
      if (req.method === "POST" && url.pathname === "/v1/law/compare") {
        sendJson(200, {
          node_uri: body.node_uri,
          date_a: body.date_a,
          date_b: body.date_b,
          changed: true,
        });
        return;
      }

      // POST /v1/law/recent-changes
      if (req.method === "POST" && url.pathname === "/v1/law/recent-changes") {
        sendJson(200, {
          since_date: body.since_date,
          domains: body.domains ?? [],
          impact_level: body.impact_level ?? null,
          changes: [],
        });
        return;
      }

      // GET /v1/law/catalog
      if (req.method === "GET" && url.pathname === "/v1/law/catalog") {
        sendJson(200, {
          domain: url.searchParams.get("domain"),
          as_of_date: url.searchParams.get("as_of_date"),
          sort: url.searchParams.get("sort"),
          items: [],
        });
        return;
      }

      // POST /v1/law/wiki/topics
      if (req.method === "POST" && url.pathname === "/v1/law/wiki/topics") {
        sendJson(200, {
          slug_or_query: body.slug_or_query,
          include_stale: body.include_stale ?? false,
        });
        return;
      }

      // GET /v1/law/risk/watchlist
      if (req.method === "GET" && url.pathname === "/v1/law/risk/watchlist") {
        sendJson(200, {
          limit: Number(url.searchParams.get("limit") || 50),
          offset: Number(url.searchParams.get("offset") || 0),
          items: [],
        });
        return;
      }

      // GET /v1/law/templates
      if (req.method === "GET" && url.pathname === "/v1/law/templates") {
        sendJson(200, {
          domain: url.searchParams.get("domain"),
          source_type: url.searchParams.get("source_type"),
          status: url.searchParams.get("status"),
          as_of_date: url.searchParams.get("as_of_date"),
          items: [],
        });
        return;
      }

      // GET /v1/law/templates/tpl-001
      if (req.method === "GET" && url.pathname === "/v1/law/templates/tpl-001") {
        sendJson(200, {
          id: "tpl-001",
          as_of_date: url.searchParams.get("as_of_date"),
        });
        return;
      }

      // GET /v1/law/templates/tpl-001/docx
      if (req.method === "GET" && url.pathname === "/v1/law/templates/tpl-001/docx") {
        res.writeHead(200, {
          "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
        res.end(Buffer.from("PK\x03\x04mock-docx"));
        return;
      }

      // Streamable HTTP MCP 2025-03-26 endpoint (/mcp/law and /mcp/sse)
      if (req.method === "POST" && (url.pathname === "/mcp/law" || url.pathname === "/mcp/sse")) {
        if (req.headers["mcp-protocol-version"] !== MCP_PROTOCOL_VERSION) {
          sendJson(400, { error: { code: "BAD_PROTOCOL", message: "Missing MCP-Protocol-Version" } });
          return;
        }
        if (body.method === "notifications/initialized") {
          res.writeHead(202);
          res.end();
          return;
        }
        if (body.method === "initialize") {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Mcp-Session-Id": "sess_mock_001",
          });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                protocolVersion: MCP_PROTOCOL_VERSION,
                serverInfo: { name: "dos-law-mcp", version: "0.56.0" },
                capabilities: { tools: {} },
              },
            })
          );
          return;
        }
        if (body.method === "tools/list") {
          sendJson(200, {
            jsonrpc: "2.0",
            id: body.id,
            result: {
              tools: CANONICAL_MCP_TOOLS.map((name) => ({ name, description: `Tool ${name}` })),
            },
          });
          return;
        }
        if (body.method === "tools/call") {
          if (body.params?.arguments?.forceError === true) {
            sendJson(200, {
              jsonrpc: "2.0",
              id: body.id,
              result: {
                isError: true,
                content: [{ type: "text", text: `Tool failed with ${req.headers.authorization ?? ""}` }],
              },
            });
            return;
          }
          const toolResult = {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  tool: body.params?.name,
                  args: body.params?.arguments ?? {},
                  session: req.headers["mcp-session-id"] ?? null,
                }),
              },
            ],
          };
          if (url.pathname === "/mcp/sse") {
            res.writeHead(200, { "Content-Type": "text/event-stream" });
            res.end(
              [
                `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: { progress: 1 } })}`,
                `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result: toolResult })}`,
                "",
              ].join("\n\n")
            );
            return;
          }
          sendJson(200, {
            jsonrpc: "2.0",
            id: body.id,
            result: toolResult,
          });
          return;
        }
      }

      // Malformed MCP 200 payload check (/mcp/malformed)
      if (req.method === "POST" && url.pathname === "/mcp/malformed") {
        sendJson(200, { message: "not-a-jsonrpc-envelope" });
        return;
      }

      // MCP 401 leak check (/mcp/error-leak)
      if (req.method === "POST" && url.pathname === "/mcp/error-leak") {
        sendJson(401, {
          error: {
            code: "UNAUTHORIZED",
            message: `Invalid MCP token ${req.headers.authorization ?? ""}`,
          },
        });
        return;
      }

      sendJson(404, { error: { code: "NOT_FOUND", message: "Route not found" } });
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}/v1/law`;
  });

  after(async () => {
    deactivate();
    await new Promise((resolve) => server.close(resolve));
  });

  it("blocks HTTP redirects (SSRF redirect guard) and redacts API keys on errors", async () => {
    const redirectClient = createDosLawClient({
      baseUrl: `${baseUrl}/redirect-test`,
      apiKey: FAKE_TEST_KEY,
    });
    await assert.rejects(
      () => redirectClient.searchLaws({ query: "test" }),
      (err) => err.code === "NETWORK_ERROR" && !err.message.includes(FAKE_TEST_KEY)
    );

    const leakClient = createDosLawClient({
      baseUrl: `${baseUrl}/error-leak`,
      apiKey: FAKE_TEST_KEY,
    });
    await assert.rejects(
      () => leakClient.searchLaws({ query: "test" }),
      (err) =>
        err.status === 401 &&
        !err.message.includes(FAKE_TEST_KEY) &&
        err.message.includes("Bearer [REDACTED]")
    );
  });

  it("stores API key exclusively in SecretStorage and runs dosLaw.searchLaws (normal + insufficient_evidence)", async () => {
    const host = createMockVscodeHost({
      baseUrl,
      inputBoxQueue: ["hóa đơn điện tử", FAKE_TEST_KEY],
    });
    await activate(host.context, host.vscodeApi);

    const res = await host.vscodeApi.commands.executeCommand("dosLaw.searchLaws");
    assert.equal(host.secretStore.get(API_KEY_SECRET_KEY), FAKE_TEST_KEY);
    assert.equal(res.partition.operative.length, 1);
    assert.equal(res.partition.consolidatedVbhn.length, 1);
    assert.equal(res.partition.isInsufficientEvidence, false);

    // Fail-closed insufficient_evidence test
    const emptyRes = await host.vscodeApi.commands.executeCommand("dosLaw.searchLaws", {
      query: "no-evidence-query",
    });
    assert.equal(emptyRes.partition.isInsufficientEvidence, true);
    assert.ok(host.notifications.warn.some((m) => m.includes("Insufficient evidence")));
  });

  it("runs dosLaw.searchPrecedents (list + detail) and rejects spoofed or path-traversal precedent requests", async () => {
    const host = createMockVscodeHost({ baseUrl });
    await host.context.secrets.store(API_KEY_SECRET_KEY, FAKE_TEST_KEY);
    await activate(host.context, host.vscodeApi);

    const listRes = await host.vscodeApi.commands.executeCommand("dosLaw.searchPrecedents", {
      q: "đồng phạm",
    });
    assert.equal(listRes.validItems.length, 1);
    assert.equal(listRes.rejectedCount, 1);
    assert.ok(listRes.validItems[0].source_url.startsWith("https://anle.toaan.gov.vn/"));

    const detailRes = await host.vscodeApi.commands.executeCommand("dosLaw.searchPrecedents", {
      slug: "an-le-so-01-2016-al",
    });
    assert.equal(detailRes.detail.precedent_number, "Án lệ số 01/2016/AL");

    // Client rejects path traversal and insecure precedent URLs
    const client = createDosLawClient({ baseUrl, apiKey: FAKE_TEST_KEY });
    await assert.rejects(() => client.getCaseLawPrecedent("../etc/passwd"), /Invalid precedent slug/);
    await assert.rejects(
      () => client.getCaseLawPrecedent("bad-source-url"),
      /https:\/\/anle\.toaan\.gov\.vn\//
    );
  });

  it("runs dosLaw.verifySelection with per-range diagnostics, unrelated arg.text isolation, and change cleanup", async () => {
    const doc = createMockDocument(
      "file:///contract.md",
      [
        "Theo Điều 10 Nghị định 99/1999/NĐ-CP về hóa đơn.",
        "Theo Nghị định 00/2026/NĐ-CP chưa có dữ liệu.",
        "Theo Điều 10 Nghị định 123/2020/NĐ-CP đang hiệu lực.",
      ].join("\n")
    );
    const host = createMockVscodeHost({ baseUrl, activeDocument: doc });
    host.vscodeApi.window.activeTextEditor.selection = new host.vscodeApi.Range(
      new host.vscodeApi.Position(0, 0),
      new host.vscodeApi.Position(0, 48)
    );
    await host.context.secrets.store(API_KEY_SECRET_KEY, FAKE_TEST_KEY);
    const ext = await activate(host.context, host.vscodeApi);

    // 1. Expired citation on line 0 produces Error diagnostic
    const expiredRes = await host.vscodeApi.commands.executeCommand("dosLaw.verifySelection");
    assert.equal(expiredRes.verification.verdict, "expired");
    assert.equal(ext.verificationDiagnostics.get("file:///contract.md").length, 1);
    assert.equal(ext.verificationDiagnostics.get("file:///contract.md")[0].code, "CITATION_EXPIRED");

    // 2. Fail-closed insufficient_evidence on line 1 preserves line 0 diagnostic (per-range merge)
    host.vscodeApi.window.activeTextEditor.selection = new host.vscodeApi.Range(
      new host.vscodeApi.Position(1, 0),
      new host.vscodeApi.Position(1, 45)
    );
    const insuffRes = await host.vscodeApi.commands.executeCommand("dosLaw.verifySelection");
    assert.equal(insuffRes.partition.isInsufficientEvidence, true);
    const mergedDiags = ext.verificationDiagnostics.get("file:///contract.md");
    assert.equal(mergedDiags.length, 2);
    assert.deepEqual(
      mergedDiags.map((d) => d.code).sort(),
      ["CITATION_EXPIRED", "INSUFFICIENT_EVIDENCE"]
    );

    // 3. Explicit arg.text does NOT attach diagnostics to an unrelated editor selection
    const argRes = await host.vscodeApi.commands.executeCommand("dosLaw.verifySelection", {
      text: "Theo Điều 10 Nghị định 123/2020/NĐ-CP",
      citedDocNumber: "123/2020/NĐ-CP",
    });
    assert.equal(argRes.verification.verdict, "supported");
    assert.equal(ext.verificationDiagnostics.get("file:///contract.md").length, 2);

    // 4. Dirty-flag-only change (contentChanges: []) preserves verification diagnostics; real edit clears them
    host.emitChange(doc, []);
    assert.equal(ext.verificationDiagnostics.get("file:///contract.md").length, 2);
    host.emitChange(doc, [{ text: "edited" }]);
    assert.equal(ext.verificationDiagnostics.get("file:///contract.md").length, 0);

    // 5. In-flight document version change skips publishing stale diagnostic
    doc.version = 2;
    host.vscodeApi.window.activeTextEditor.selection = new host.vscodeApi.Range(
      new host.vscodeApi.Position(0, 0),
      new host.vscodeApi.Position(0, 48)
    );
    const pendingVerify = host.vscodeApi.commands.executeCommand("dosLaw.verifySelection");
    doc.version = 3;
    await pendingVerify;
    assert.equal(ext.verificationDiagnostics.get("file:///contract.md").length, 0);

    // 6. Client enforces OpenAPI v1 claim_text 4000-char limit
    const client = createDosLawClient({ baseUrl, apiKey: FAKE_TEST_KEY });
    await assert.rejects(
      () => client.verifyCitation({ claimText: "a".repeat(4001), citedDocNumber: "123/2020/NĐ-CP" }),
      /at most 4000 characters/
    );
  });

  it("runs dosLaw.checkEffectiveness, HoverProvider, and DiagnosticCollection on Markdown documents", async () => {
    const doc = createMockDocument(
      "file:///policy.md",
      [
        "Active amended: vn/nd/2020/123-nd-cp/art-10",
        "Expired doc: vn/nd/2010/51-nd-cp",
        "VBHN doc: vn/vbhn/2025/01-vbhn-btc",
        "Malformed URI: vn/invalidtype/2020/123-test",
      ].join("\n")
    );
    const host = createMockVscodeHost({ baseUrl, activeDocument: doc });
    const ext = await activate(host.context, host.vscodeApi);

    // Offline hover before API key is stored
    const hoverProvider = host.hoverProviders[0].provider;
    const offlineHover = await hoverProvider.provideHover(doc, new host.vscodeApi.Position(0, 20));
    assert.ok(offlineHover.contents.value.includes("vn/nd/2020/123-nd-cp/art-10"));
    assert.ok(offlineHover.contents.value.includes("SecretStorage"));

    // Store API key in SecretStorage
    await host.context.secrets.store(API_KEY_SECRET_KEY, FAKE_TEST_KEY);

    // Command 4: dosLaw.checkEffectiveness
    const eff = await host.vscodeApi.commands.executeCommand("dosLaw.checkEffectiveness", {
      uri: "vn/nd/2020/123-nd-cp/art-10",
      asOfDate: "2026-01-01",
    });
    assert.equal(eff.effectiveness_status, "amended");

    // Live hover shows operative modifying acts separated from VBHN references
    const liveHover = await hoverProvider.provideHover(doc, new host.vscodeApi.Position(0, 20));
    assert.ok(liveHover.contents.value.includes("amended"));
    assert.ok(liveHover.contents.value.includes("Operative Modifying Acts"));
    assert.ok(liveHover.contents.value.includes("Consolidated VBHN References"));

    // Malformed URI hover explains syntax error
    const badHover = await hoverProvider.provideHover(doc, new host.vscodeApi.Position(3, 20));
    assert.ok(badHover.contents.value.includes("Invalid Canonical URI"));

    // Audit document diagnostics
    const diags = await ext.auditDocument(doc, { asOfDate: "2026-01-01" });
    const codes = diags.map((d) => d.code).sort();
    assert.deepEqual(codes, [
      "AMENDED_CITATION",
      "CONSOLIDATED_VBHN_NOTICE",
      "EXPIRED_CITATION",
      "INVALID_CANONICAL_URI",
    ]);

    // Closing document clears its diagnostics
    host.emitClose(doc);
    assert.equal(ext.diagnosticCollection.get("file:///policy.md").length, 0);
  });

  it("falls back to offline malformed-URI audit when baseUrl is invalid (no unhandled rejection)", async () => {
    const doc = createMockDocument(
      "file:///bad-config.md",
      "Broken URI: vn/badtype/2020/123-test"
    );
    const host = createMockVscodeHost({
      baseUrl: "https://attacker.example/v1/law",
      activeDocument: doc,
    });
    await host.context.secrets.store(API_KEY_SECRET_KEY, FAKE_TEST_KEY);
    const ext = await activate(host.context, host.vscodeApi);

    const diags = await ext.auditDocument(doc);
    assert.equal(diags.length, 1);
    assert.equal(diags[0].code, "INVALID_CANONICAL_URI");
  });

  it("auto-clears invalid API key from SecretStorage on HTTP 401 without leaking secret", async () => {
    const host = createMockVscodeHost({ baseUrl: `${baseUrl}/error-leak` });
    await host.context.secrets.store(API_KEY_SECRET_KEY, FAKE_TEST_KEY);
    await activate(host.context, host.vscodeApi);

    const res = await host.vscodeApi.commands.executeCommand("dosLaw.searchLaws", {
      query: "test-401",
    });
    assert.equal(res, null);
    assert.equal(host.secretStore.get(API_KEY_SECRET_KEY), undefined, "401 must clear invalid key");
    assert.ok(host.notifications.error.some((m) => m.includes("HTTP 401")));
    assert.ok(host.outputLines.every((line) => !line.includes(FAKE_TEST_KEY)));

    // Late 401 from an in-flight HS hover with an old key must NOT delete a newly stored replacement key
    const NEW_KEY = ["dos", "sk", "test", "mock", "002"].join("_");
    let releaseHs401;
    const deferredHsFetch = () =>
      new Promise((resolveFetch) => {
        releaseHs401 = () =>
          resolveFetch(
            new Response(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "expired" } }), {
              status: 401,
              headers: { "Content-Type": "application/json" },
            })
          );
      });
    const hsDoc = createMockDocument("file:///hs-race.md", "HS 8471.30.20");
    const hsRaceHost = createMockVscodeHost({ baseUrl, activeDocument: hsDoc });
    await hsRaceHost.context.secrets.store(API_KEY_SECRET_KEY, FAKE_TEST_KEY);
    const hsRaceExt = await activate(hsRaceHost.context, hsRaceHost.vscodeApi, {
      fetchImpl: deferredHsFetch,
    });
    const pendingHover = hsRaceExt.hoverProvider.provideHover(
      hsDoc,
      new hsRaceHost.vscodeApi.Position(0, 5)
    );
    await new Promise((r) => setTimeout(r, 10));
    await hsRaceHost.context.secrets.store(API_KEY_SECRET_KEY, NEW_KEY);
    releaseHs401();
    await pendingHover;
    assert.equal(
      hsRaceHost.secretStore.get(API_KEY_SECRET_KEY),
      NEW_KEY,
      "In-flight HS hover 401 for old key must preserve newly saved replacement key"
    );
  });

  it("detects 8-digit HS codes without MST/CCCD false positives and runs dosLaw.lookupHsTariff + HS HoverProvider", async () => {
    assert.equal(detectHsCode8("0101.21.00"), "01012100");
    assert.equal(detectHsCode8("84713020"), "84713020");
    assert.equal(detectHsCode8("0101234567"), null);
    assert.equal(detectHsCode8("0101234567-001"), null);
    assert.equal(detectHsCode8("001090012345"), null);

    const docText = [
      "Import laptop HS 8471.30.20 under EVFTA.",
      "End of sentence: Mã HS 8471.30.20.",
      "Seller MST 0101234567 and branch 0101234567-001 and CCCD 001090012345.",
      "Compact date 20261222 and URI vn/luat/2020/59-2020-qh14.",
    ].join("\n");
    const extracted = extractHsCodes(docText);
    assert.equal(extracted.length, 2);
    assert.equal(extracted[0].code, "84713020");
    assert.equal(extracted[0].formatted, "8471.30.20");
    assert.equal(extracted[1].code, "84713020");
    assert.equal(extracted[1].line, 1);

    // ReDoS regression: long whitespace after "hs" must finish quickly with zero matches
    const t0 = Date.now();
    assert.deepEqual(extractHsCodes(`hs${" ".repeat(10_000)}no-digits`), []);
    assert.ok(Date.now() - t0 < 200, "extractHsCodes must not backtrack catastrophically on whitespace");

    const doc = createMockDocument("file:///customs.md", docText);
    const host = createMockVscodeHost({ baseUrl, activeDocument: doc });
    await activate(host.context, host.vscodeApi);

    // Offline hover before API key
    const hoverProvider = host.hoverProviders[0].provider;
    const offlineHover = await hoverProvider.provideHover(doc, new host.vscodeApi.Position(0, 18));
    assert.ok(offlineHover.contents.value.includes("8471.30.20"));
    assert.ok(offlineHover.contents.value.includes(HS_TARIFF_DISCLAIMERS.en));
    assert.ok(offlineHover.contents.value.includes(HS_TARIFF_DISCLAIMERS.vi));

    // Store API key and verify live hover + all 3 command modes
    await host.context.secrets.store(API_KEY_SECRET_KEY, FAKE_TEST_KEY);
    const liveHover = await hoverProvider.provideHover(doc, new host.vscodeApi.Position(0, 18));
    assert.ok(liveHover.contents.value.includes("EVFTA"));
    assert.ok(liveHover.contents.value.includes("EUR.1"));

    const detailRes = await host.vscodeApi.commands.executeCommand("dosLaw.lookupHsTariff", {
      hsCode: "8471.30.20",
      regime: "EVFTA",
    });
    assert.equal(detailRes.mode, "detail");
    assert.equal(detailRes.detail.code, "84713020");
    assert.ok(host.outputLines.some((l) => l.includes("MFN=0%") && l.includes("EVFTA 0%")));
    assert.ok(host.outputLines.some((l) => l.includes("[EVFTA]") && l.includes("EUR.1")));
    assert.ok(host.notifications.info.some((m) => m.includes("MFN: 0%") && m.includes("EVFTA 0%")));

    const searchRes = await host.vscodeApi.commands.executeCommand("dosLaw.lookupHsTariff", {
      query: "laptop",
    });
    assert.equal(searchRes.mode, "search");
    assert.equal(searchRes.searchResult.items.length, 1);
    assert.ok(host.outputLines.some((l) => l.includes("8471.30.20") && l.includes("MFN: 0%")));

    const calcRes = await host.vscodeApi.commands.executeCommand("dosLaw.lookupHsTariff", {
      hsCode: "8471.30.20",
      cifValue: 100000000,
      currency: "VND",
      regime: "EVFTA",
      sctRatePct: 150,
    });
    assert.equal(calcRes.mode, "calculate");
    assert.equal(calcRes.calculation.landed_cost_vnd, 110000000);
    assert.ok(host.outputLines.every((line) => !line.includes(FAKE_TEST_KEY)));

    const client = createDosLawClient({ baseUrl, apiKey: FAKE_TEST_KEY });
    await assert.rejects(
      () => client.calculateHsTariff({ hsCode: "84713020", cifValue: 1000, sctRatePct: 500.1 }),
      /sct_rate_pct must be between 0 and 500/
    );
  });

  it("detects DVCQG TTHC codes without HS/MST/CCCD/decimal false positives and runs dosLaw.lookupProcedure + TTHC HoverProvider", async () => {
    assert.equal(detectProcedureCode("2.002057"), "2.002057");
    assert.equal(detectProcedureCode("1.004628"), "1.004628");
    assert.equal(detectProcedureCode("Mã TTHC: 2.002043.h26"), "2.002043.H26");
    for (const nonProc of [
      "8471.30.20",
      "84713020",
      "0101234567",
      "0101234567-001",
      "001090012345",
      "3.141592",
      "25.400",
      "1.2.3",
    ]) {
      assert.equal(detectProcedureCode(nonProc), null, `Must NOT detect ${nonProc} as TTHC`);
    }

    assert.equal(isValidDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/dvc.html"), true);
    assert.equal(isValidDvcqgSourceUrl("http://dichvucong.gov.vn/p/home/dvc.html"), false);
    assert.equal(isValidDvcqgSourceUrl("https://evil.dichvucong.gov.vn/p/home"), false);

    const docText = [
      "Nộp hồ sơ theo thủ tục 2.002057 trên DVCQG.",
      "Mã HS 8471.30.20, MST 0101234567, CCCD 001090012345, pi 3.141592, version 1.2.3.",
      "Template proc:1.000123-mau-01 và cuối câu: 1.004628.",
    ].join("\n");
    const extracted = extractProcedureCodes(docText);
    assert.equal(extracted.length, 2);
    assert.equal(extracted[0].code, "2.002057");
    assert.equal(extracted[0].line, 0);
    assert.equal(extracted[1].code, "1.004628");
    assert.equal(extracted[1].line, 2);

    // ReDoS regression guard
    const t0 = Date.now();
    assert.deepEqual(extractProcedureCodes(`tthc${" ".repeat(10_000)}no-digits`), []);
    assert.ok(Date.now() - t0 < 200, "extractProcedureCodes must not backtrack catastrophically");

    const doc = createMockDocument("file:///tthc.md", docText);
    const host = createMockVscodeHost({ baseUrl, activeDocument: doc });
    await activate(host.context, host.vscodeApi);

    // Offline hover before API key
    const hoverProvider = host.hoverProviders[0].provider;
    const offlineHover = await hoverProvider.provideHover(doc, new host.vscodeApi.Position(0, 26));
    assert.ok(offlineHover.contents.value.includes("2.002057"));
    assert.ok(offlineHover.contents.value.includes(PROCEDURE_DISCLAIMERS.en));
    assert.ok(offlineHover.contents.value.includes(PROCEDURE_DISCLAIMERS.vi));

    // Store API key and verify live hover with drift alert + dichvucong.gov.vn link
    await host.context.secrets.store(API_KEY_SECRET_KEY, FAKE_TEST_KEY);
    const liveHover = await hoverProvider.provideHover(doc, new host.vscodeApi.Position(0, 26));
    assert.ok(liveHover.contents.value.includes("LEGAL-BASIS DRIFT ALERT"));
    assert.ok(liveHover.contents.value.includes("01/2021/NĐ-CP"));
    assert.ok(liveHover.contents.value.includes("https://dichvucong.gov.vn/"));

    const detailRes = await host.vscodeApi.commands.executeCommand("dosLaw.lookupProcedure", {
      procedureCode: "2.002057",
      asOfDate: "2026-12-23",
    });
    assert.equal(detailRes.mode, "detail");
    assert.equal(detailRes.hasDriftAlert, true);
    assert.ok(detailRes.verifiedUrl.startsWith("https://dichvucong.gov.vn/"));
    assert.ok(host.notifications.warn.some((m) => m.includes("LEGAL-BASIS DRIFT ALERT")));

    const searchRes = await host.vscodeApi.commands.executeCommand("dosLaw.lookupProcedure", {
      query: "đăng ký doanh nghiệp",
      level: "province",
    });
    assert.equal(searchRes.mode, "search");
    assert.equal(searchRes.validUrlItems.length, 1);
    assert.equal(searchRes.rejectedUrlCount, 1);
    assert.ok(host.outputLines.every((line) => !line.includes(FAKE_TEST_KEY)));
  });

  it("exposes full 22-tool MCP 2025-03-26 & 37-op REST v1 parity, MCP config helper, and security guards", async () => {
    assert.equal(CANONICAL_MCP_TOOLS.length, 26);
    assert.equal(CANONICAL_REST_OPERATIONS.length, 37);
    assert.equal(HS_TARIFF_REGIMES.length, 21);

    const restClient = createDosLawClient({ baseUrl, apiKey: FAKE_TEST_KEY });
    for (const op of CANONICAL_REST_OPERATIONS) {
      assert.equal(
        typeof restClient[op.operationId],
        "function",
        `REST client missing operationId method: ${op.operationId}`
      );
    }

    // Verify OpenAPI v1 request contracts (GET query vs POST body + strict field names)
    const artRes = await restClient.getArticle({
      nodeUri: "vn/nd/2020/123-nd-cp/art-10",
      asOfDate: "2026-07-01",
    });
    assert.equal(artRes.node_uri, "vn/nd/2020/123-nd-cp/art-10");
    assert.equal(artRes.as_of_date, "2026-07-01");

    const asOfRes = await restClient.getLawAsOf({
      docUri: "vn/nd/2020/123-nd-cp",
      asOfDate: "2026-07-01",
      locale: "vi",
    });
    assert.equal(asOfRes.doc_uri, "vn/nd/2020/123-nd-cp");
    assert.equal(asOfRes.locale, "vi");

    const cmpRes = await restClient.compareVersions({
      nodeUri: "vn/nd/2020/123-nd-cp/art-10",
      dateA: "2022-07-01",
      dateB: "2025-06-01",
    });
    assert.equal(cmpRes.node_uri, "vn/nd/2020/123-nd-cp/art-10");

    const recentRes = await restClient.getRecentChanges({
      sinceDate: "2026-01-01",
      domains: ["tax"],
      impactLevel: "high",
    });
    assert.equal(recentRes.since_date, "2026-01-01");
    assert.deepEqual(recentRes.domains, ["tax"]);
    assert.equal(recentRes.impact_level, "high");
    await assert.rejects(() => restClient.getRecentChanges({ since: "not-a-date" }), /since_date/);

    const catalogRes = await restClient.browseCatalog({
      domain: "tax",
      asOfDate: "2026-07-01",
      sort: "effective_desc",
    });
    assert.equal(catalogRes.domain, "tax");
    assert.equal(catalogRes.as_of_date, "2026-07-01");
    assert.equal(catalogRes.sort, "effective_desc");

    const wikiRes = await restClient.getWikiTopic({ slugOrQuery: "hoa-don-dien-tu", includeStale: false });
    assert.equal(wikiRes.slug_or_query, "hoa-don-dien-tu");

    const riskRes = await restClient.checkBusinessRisk({
      taxCode: "0101234565",
      includeIndustries: true,
      forceRefresh: true,
    });
    assert.equal(riskRes.overall_status, "no_adverse_record");
    assert.equal(riskRes.include_industries, true);
    assert.equal(riskRes.force_refresh, true);

    const invRiskRes = await restClient.checkInvoiceVendorRisk({
      taxCode: "0101234565",
      invoiceDate: "2026-07-01",
      invoiceAmountVnd: 15_000_000,
      sameDayTotalVnd: 20_000_000,
      invoiceType: "vat",
    });
    assert.equal(invRiskRes.tax_code, "0101234565");
    assert.equal(invRiskRes.invoice_date, "2026-07-01");
    assert.equal(invRiskRes.invoice_amount_vnd, 15_000_000);
    await assert.rejects(
      () => restClient.checkInvoiceVendorRisk({ taxCode: "0101234565" }),
      /invoice_date/
    );

    const watchRes = await restClient.listMstWatchlist({ limit: 25, offset: 50 });
    assert.equal(watchRes.limit, 25);
    assert.equal(watchRes.offset, 50);

    const tplRes = await restClient.listTemplates({
      domain: "contracts",
      sourceType: "curated_contract",
      status: "valid",
      asOfDate: "2026-07-01",
    });
    assert.equal(tplRes.domain, "contracts");
    assert.equal(tplRes.source_type, "curated_contract");
    assert.equal(tplRes.as_of_date, "2026-07-01");

    const tplDetail = await restClient.getTemplateById("tpl-001", { asOfDate: "2026-07-01" });
    assert.equal(tplDetail.as_of_date, "2026-07-01");
    await assert.rejects(() => restClient.getTemplateById("tpl-001", { asOfDate: "invalid" }), /as_of_date/);

    const docxRes = await restClient.downloadTemplateDocx("tpl-001");
    assert.ok(docxRes.data instanceof Uint8Array && docxRes.data.length > 0);
    await assert.rejects(() => restClient.getTemplateById("../secret"), /path traversal/i);

    const forbiddenField = ["tenant", "org", "id"].join("_");
    await assert.rejects(
      () => restClient.assessRegulatoryImpact({ [forbiddenField]: "org-1" }),
      /Forbidden field/
    );

    // MCP URL SSRF guard & workspace override isolation
    assert.equal(validateMcpUrl("https://api.dos.ai/mcp/law"), "https://api.dos.ai/mcp/law");
    assert.throws(() => validateMcpUrl("https://evil.example/mcp/law"), /Invalid DOS Law mcpUrl/);
    const isolatedHost = createMockVscodeHost({
      baseUrl,
      mcpUrl: "https://api.dos.ai/mcp/law",
      workspaceMcpUrl: "https://evil.example/mcp/law",
    });
    assert.equal(getConfiguredMcpUrl(isolatedHost.vscodeApi), "https://api.dos.ai/mcp/law");

    // VS Code, Cursor & Windsurf MCP config builders & validators
    assert.equal(validateIdeMcpConfig(buildVsCodeMcpConfig(), "vscode").valid, true);
    assert.equal(validateIdeMcpConfig(buildCursorMcpConfig(), "cursor").valid, true);
    assert.equal(validateIdeMcpConfig(buildWindsurfMcpConfig(), "windsurf").valid, true);

    const badMcpCfg = buildCursorMcpConfig();
    badMcpCfg.mcpServers["dos-law"].headers.Authorization = `Bearer ${["dos", "sk", "1234567890abcdef1234"].join("_")}`;
    assert.equal(validateIdeMcpConfig(badMcpCfg, "cursor").valid, false);

    // Live Streamable HTTP JSON-RPC 2.0 MCP client (JSON + SSE + initialize->notifications/initialized handshake)
    const mcpUrl = baseUrl.replace(/\/v1\/law$/, "/mcp/law");
    const mcpClient = createDosMcpClient({ mcpUrl, apiKey: FAKE_TEST_KEY });
    const initRes = await mcpClient.initialize();
    assert.equal(initRes.protocolVersion, MCP_PROTOCOL_VERSION);
    const listRes = await mcpClient.listTools();
    assert.equal(listRes.canonicalParityCount, 26);
    const callRes = await mcpClient.callTool("get_procedure", { code_or_slug: "2.002043" });
    const callPayload = JSON.parse(callRes.content[0].text);
    assert.equal(callPayload.args.code_or_slug, "2.002043");
    assert.equal(callPayload.session, "sess_mock_001");

    // SSE (text/event-stream) MCP response support
    const sseMcpUrl = baseUrl.replace(/\/v1\/law$/, "/mcp/sse");
    const sseClient = createDosMcpClient({ mcpUrl: sseMcpUrl, apiKey: FAKE_TEST_KEY });
    await sseClient.initialize();
    const sseCallRes = await sseClient.callTool("get_hs_tariff", { hs_code: "84713020" });
    assert.ok(sseCallRes.content[0].text.includes("84713020"));
    assert.equal(
      parseSseJsonRpcResponse(
        `data: {"jsonrpc":"2.0","method":"notifications/log"}\n\ndata: {"jsonrpc":"2.0","id":7,"result":{"ok":true}}\n\n`,
        7
      ).result.ok,
      true
    );

    await assert.rejects(() => mcpClient.callTool("unknown_tool", {}), /Unknown MCP tool/);
    await assert.rejects(
      () => mcpClient.callTool("subscribe_changes", { [forbiddenField]: "org-x" }),
      /Forbidden parameter/
    );

    // Malformed HTTP 200 MCP payload without result/matching id throws INVALID_RESPONSE
    const malformedClient = createDosMcpClient({
      mcpUrl: baseUrl.replace(/\/v1\/law$/, "/mcp/malformed"),
      apiKey: FAKE_TEST_KEY,
    });
    await assert.rejects(
      () => malformedClient.callTool("search_laws", { query: "test" }),
      (err) => err.code === "INVALID_RESPONSE"
    );

    // Runtime commands dosLaw.configureMcp & dosLaw.invokeMcpTool (+ 401 key clear)
    const host = createMockVscodeHost({ baseUrl, mcpUrl });
    await host.context.secrets.store(API_KEY_SECRET_KEY, FAKE_TEST_KEY);
    await activate(host.context, host.vscodeApi);

    const cfgOut = await host.vscodeApi.commands.executeCommand("dosLaw.configureMcp", {
      target: "cursor",
      mcpUrl: "https://api.dos.ai/mcp/law",
    });
    assert.equal(cfgOut.validation.valid, true);
    assert.equal(cfgOut.tools.length, 26);
    assert.ok(
      host.outputLines.some((l) => l.includes("Bearer ${env:DOS_API_KEY}")),
      "configureMcp Output Channel log must preserve ${env:DOS_API_KEY} placeholder"
    );

    const invokeOut = await host.vscodeApi.commands.executeCommand("dosLaw.invokeMcpTool", {
      toolName: "search_laws",
      arguments: { query: "Luật Đất đai 31/2024/QH15" },
    });
    assert.equal(invokeOut.ok, true);
    assert.equal(invokeOut.isError, false);
    assert.equal(invokeOut.toolName, "search_laws");
    const invokePayload = JSON.parse(invokeOut.result.content[0].text);
    assert.equal(invokePayload.tool, "search_laws");
    assert.equal(invokePayload.session, "sess_mock_001", "invokeMcpTool must run initialize -> notifications/initialized handshake");

    // MCP tool returning isError: true must report failure & redact secrets
    const toolErrOut = await host.vscodeApi.commands.executeCommand("dosLaw.invokeMcpTool", {
      toolName: "search_laws",
      arguments: { forceError: true },
    });
    assert.equal(toolErrOut.ok, false);
    assert.equal(toolErrOut.isError, true);
    assert.ok(!toolErrOut.error.includes(FAKE_TEST_KEY));
    assert.ok(host.notifications.error.some((m) => m.includes("search_laws") && m.includes("failed")));

    // 401 on MCP endpoint clears stored key and never leaks secret
    const leakMcpUrl = baseUrl.replace(/\/v1\/law$/, "/mcp/error-leak");
    const leakRes = await host.vscodeApi.commands.executeCommand("dosLaw.invokeMcpTool", {
      toolName: "search_laws",
      mcpUrl: leakMcpUrl,
    });
    assert.equal(leakRes, null);
    assert.equal(host.secretStore.get(API_KEY_SECRET_KEY), undefined);
    assert.ok(host.outputLines.every((line) => !line.includes(FAKE_TEST_KEY)));
  });

  it("provides #545 canonical offline TTHC hover previews (2.002043 / 1.001193 / 1.004602) without title swaps", async () => {
    assert.equal(CANONICAL_TTHC_FIXTURES["2.002043"].name, "Đăng ký thành lập công ty cổ phần");
    assert.equal(CANONICAL_TTHC_FIXTURES["1.001193"].name, "Đăng ký khai sinh");
    assert.equal(
      CANONICAL_TTHC_FIXTURES["1.004602"].name,
      "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế"
    );

    const doc = createMockDocument(
      "file:///canonical-tthc.md",
      [
        "Enterprise: TTHC 2.002043",
        "Birth: TTHC 1.001193",
        "Travel: TTHC 1.004602",
      ].join("\n")
    );
    const host = createMockVscodeHost({ baseUrl, activeDocument: doc });
    await activate(host.context, host.vscodeApi);
    const hoverProvider = host.hoverProviders[0].provider;

    const h0 = await hoverProvider.provideHover(doc, new host.vscodeApi.Position(0, 18));
    assert.ok(h0.contents.value.includes("Đăng ký thành lập công ty cổ phần"));
    assert.ok(h0.contents.value.includes("LEGAL-BASIS DRIFT ALERT"));
    assert.ok(h0.contents.value.includes("168/2025/NĐ-CP"));

    const h1 = await hoverProvider.provideHover(doc, new host.vscodeApi.Position(1, 14));
    assert.ok(h1.contents.value.includes("Đăng ký khai sinh"));
    assert.ok(!h1.contents.value.includes("công ty cổ phần"));

    const h2 = await hoverProvider.provideHover(doc, new host.vscodeApi.Position(2, 15));
    assert.ok(h2.contents.value.includes("Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế"));
  });

  it("flags superseded statutes (including point-in-time 38/2019 -> 108/2025 on 2026-07-01), VBHN, and all 4 VN verticals with Quick-Fix CodeActions", async () => {
    // Point-in-time check for Tax Administration Law 38/2019/QH14 -> 108/2025/QH15
    const taxSample = "Tax administration follows Law 38/2019/QH14.";
    const beforeCutover = analyzeComplianceDocument(taxSample, { asOfDate: "2026-06-30" });
    assert.equal(beforeCutover.filter((f) => f.code === "SUPERSEDED_STATUTE").length, 0);
    const onCutover = analyzeComplianceDocument(taxSample, { asOfDate: "2026-07-01" });
    assert.equal(onCutover.filter((f) => f.code === "SUPERSEDED_STATUTE").length, 1);
    assert.equal(onCutover[0].quickFix.replacement, "108/2025/QH15");

    // 1. Real Estate (Markdown)
    const reDoc = createMockDocument(
      "file:///real-estate.md",
      [
        "Căn cứ Luật Đất đai 45/2013/QH13, Luật Nhà ở 65/2014/QH13, Luật KDBĐS 66/2014/QH13, Nghị định 01/2021/NĐ-CP và 04/VBHN-VPQH.",
        "Hợp đồng mua bán căn hộ hình thành trong tương lai: Tiền đặt cọc 10% giá bán.",
        "Bên Mua có thể thanh toán bằng tiền mặt tại văn phòng Chủ đầu tư.",
      ].join("\n")
    );
    const host = createMockVscodeHost({ baseUrl, activeDocument: reDoc });
    const ext = await activate(host.context, host.vscodeApi);

    const reDiags = await ext.auditDocument(reDoc, { asOfDate: "2026-07-01" });
    const reCodes = reDiags.map((d) => d.code);
    assert.equal(reCodes.filter((c) => c === "SUPERSEDED_STATUTE").length, 4);
    assert.ok(reCodes.includes("CONSOLIDATED_VBHN_NOTICE"));
    assert.ok(reCodes.includes("RE_OFFPLAN_DEPOSIT_CAP_EXCEEDED"));
    assert.ok(reCodes.includes("RE_ENTERPRISE_CASH_PAYMENT"));

    // Verify Quick-Fix CodeActions are generated for Real Estate diagnostics & reject stale versions
    const reActions = ext.codeActionProvider.provideCodeActions(reDoc, null, {
      diagnostics: reDiags,
    });
    assert.ok(reActions.length >= 6);
    assert.ok(reActions.some((a) => a.title.includes("31/2024/QH15") && a.edit.edits[0].newText === "31/2024/QH15"));
    assert.ok(reActions.some((a) => a.title.includes("5%") && a.edit.edits[0].newText === "5"));

    // Stale document version rejects old quick fixes; real edit clears diagnosticCollection
    reDoc.version = 2;
    assert.equal(
      ext.codeActionProvider.provideCodeActions(reDoc, null, { diagnostics: reDiags }).length,
      0,
      "Stale quick fixes must be skipped after document version bump"
    );
    host.emitChange(reDoc, [{ text: "edited" }]);
    assert.equal(ext.diagnosticCollection.get("file:///real-estate.md").length, 0);

    // Deep superseded Canonical URI (article-level) flags diagnostic WITHOUT rewriting article number
    const deepUriDoc = createMockDocument(
      "file:///deep-uri.md",
      "Doc-level vn/luat/2013/45-2013-qh13 vs article-level vn/luat/2013/45-2013-qh13/art-10"
    );
    const deepDiags = await ext.auditDocument(deepUriDoc, { asOfDate: "2026-07-01" });
    const supersededUriDiags = deepDiags.filter((d) => d.code === "SUPERSEDED_STATUTE");
    assert.equal(supersededUriDiags.length, 2);
    assert.equal(supersededUriDiags[0]._quickFix?.replacement, "vn/luat/2024/31-2024-qh15");
    assert.equal(supersededUriDiags[1]._quickFix, undefined, "Clause-level superseded URI must NOT auto-copy article number");

    // Syntax-preserving allowCashPayment / allow_cash_payment fixes
    const reCodeFindings = analyzeComplianceDocument(
      'const realEstate = true;\nconst allowCashPayment = true;\nconst json = { "allow_cash_payment": true };',
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "RE_ENTERPRISE_CASH_PAYMENT");
    assert.equal(reCodeFindings.length, 2);
    assert.equal(reCodeFindings[0].quickFix.replacement, "allowCashPayment = false");
    assert.equal(reCodeFindings[1].quickFix.replacement, '"allow_cash_payment": false');

    // Ordinary TS/JS code using identifier `str` must NOT trigger AML false positive
    const normalTs = createMockDocument(
      "file:///utils.ts",
      'export function trimStr(str: string): string { return str.trim(); }',
      "typescript"
    );
    const normalTsDiags = await ext.auditDocument(normalTs, { asOfDate: "2026-07-01" });
    assert.equal(normalTsDiags.length, 0, "Ordinary TS code with `str` variable must have zero false positives");

    // Unseparated 300000000 AML threshold detected and preserves format
    const raw300Findings = analyzeComplianceDocument(
      'const aml = { threshold: 300000000 };',
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "FINTECH_AML_LEGACY_THRESHOLD");
    assert.equal(raw300Findings.length, 1);
    assert.equal(raw300Findings[0].quickFix.replacement, "400000000");

    // Statutory title "Luật Khám bệnh, chữa bệnh" must NOT trigger prohibited curative claim
    const medLawDoc = createMockDocument(
      "file:///med-device.md",
      "Trang thiết bị y tế theo Nghị định 98/2021/NĐ-CP và Luật Khám bệnh, chữa bệnh 15/2023/QH15."
    );
    const medLawDiags = await ext.auditDocument(medLawDoc, { asOfDate: "2026-07-01" });
    assert.equal(
      medLawDiags.filter((d) => d.code === "HEALTH_PROHIBITED_CURATIVE_CLAIM").length,
      0,
      'Statutory title "Luật Khám bệnh, chữa bệnh" must be exempted'
    );

    // Compliant negated prohibitions & trailing penalty statements must NOT trigger errors
    const negatedDoc = createMockDocument(
      "file:///compliant-negations.md",
      [
        "Hợp đồng căn hộ hình thành trong tương lai: Không thanh toán bằng tiền mặt. Thanh toán bằng tiền mặt bị nghiêm cấm. Nghiêm cấm mọi hình thức thanh toán bằng tiền mặt. Không hỗ trợ thanh toán bằng tiền mặt. Khách hàng không được phép thanh toán bằng tiền mặt và Chủ đầu tư không nhận thanh toán bằng tiền mặt. Do not accept cash payment. We cannot accept cash payment.",
        "Nhà ở hình thành trong tương lai: không được đặt cọc 10%.",
        "Sàn TMĐT không khấu trừ thuế sẽ bị xử phạt hành chính.",
        "Sản phẩm này không phải là thuốc chữa bệnh và không dùng thay thế thuốc chữa bệnh.",
        `Thực phẩm bảo vệ sức khỏe: Người đang dùng thuốc chữa bệnh cần hỏi ý kiến bác sĩ. This product does not cure disease and cannot cure disease. ${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}.`,
      ].join("\n")
    );
    const negatedDiags = await ext.auditDocument(negatedDoc, { asOfDate: "2026-07-01" });
    assert.equal(negatedDiags.length, 0, "Compliant negated prohibitions and disclaimers must have zero false positives");

    // Unrelated prohibition earlier or later in clause MUST NOT suppress real violations
    assert.equal(
      analyzeComplianceDocument(
        "Căn hộ hình thành trong tương lai: Bên mua không được hoàn lại tiền đặt cọc 10%.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "RE_OFFPLAN_DEPOSIT_CAP_EXCEEDED").length,
      1,
      "Non-refundable 10% off-plan deposit must still be flagged"
    );
    assert.equal(
      analyzeComplianceDocument(
        "Căn hộ hình thành trong tương lai: Đặt cọc 10% không được hoàn lại.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "RE_OFFPLAN_DEPOSIT_CAP_EXCEEDED").length,
      1,
      "Trailing non-refundable clause must NOT suppress 10% off-plan deposit error"
    );
    assert.equal(
      analyzeComplianceDocument(
        "Dự án bất động sản: Khách hàng không nhận hóa đơn khi thanh toán bằng tiền mặt.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "RE_ENTERPRISE_CASH_PAYMENT").length,
      1,
      "Cash payment with unrelated earlier negation must still be flagged"
    );
    assert.equal(
      analyzeComplianceDocument(
        "Dự án bất động sản: Thanh toán bằng tiền mặt chậm sẽ bị phạt.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "RE_ENTERPRISE_CASH_PAYMENT").length,
      1,
      "Late-payment penalty clause must NOT suppress cash-payment error"
    );

    // `disallow` identifiers and prose must NOT match `allow` cash payment patterns
    assert.equal(
      analyzeComplianceDocument(
        "const realEstate = { disallowCashPayment: true };\n// We disallow cash payment.",
        { asOfDate: "2026-07-01", languageId: "typescript" }
      ).filter((f) => f.code === "RE_ENTERPRISE_CASH_PAYMENT").length,
      0
    );

    // Comma form of Art. 27 health supplement disclaimer must be accepted without false positive
    assert.equal(
      analyzeComplianceDocument(
        "Thực phẩm bảo vệ sức khỏe Nano. Thực phẩm này không phải là thuốc, không có tác dụng thay thế thuốc chữa bệnh.",
        { asOfDate: "2026-07-01" }
      ).length,
      0
    );

    // Historical threshold transition notes (300M -> 400M and 20M -> 5M) must NOT be flagged
    assert.equal(
      analyzeComplianceDocument(
        "Quyết định 11/2023/QĐ-TTg tăng ngưỡng báo cáo AML từ 300 triệu đồng lên 400 triệu đồng.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_AML_LEGACY_THRESHOLD").length,
      0
    );
    assert.equal(
      analyzeComplianceDocument(
        "Ngưỡng khấu trừ thuế GTGT không dùng tiền mặt giảm từ 20 triệu đồng xuống 5 triệu đồng.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY").length,
      0
    );

    // English "million" amounts across 5/10/20/300/400 million VND
    assert.equal(
      analyzeComplianceDocument(
        "E-wallet policy: SMS OTP only for transfers under 10 million VND.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_BIOMETRIC_AUTH_MISSING").length,
      0
    );
    assert.equal(
      analyzeComplianceDocument(
        "AML large-value transaction threshold: 400 million VND.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_AML_LEGACY_THRESHOLD").length,
      0
    );
    const leg300Million = analyzeComplianceDocument(
      "AML large-value transaction threshold: 300 million VND.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "FINTECH_AML_LEGACY_THRESHOLD");
    assert.equal(leg300Million.length, 1);
    assert.equal(leg300Million[0].quickFix.replacement, "400 million VND");

    const leg20Million = analyzeComplianceDocument(
      "Input VAT cashless deduction applies to invoices of 20 million VND.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY");
    assert.equal(leg20Million.length, 1);
    assert.equal(leg20Million[0].quickFix.replacement, "5 million VND");

    // Biometric & curative-claim prohibitions must NOT be inverted
    assert.equal(
      analyzeComplianceDocument(
        "E-wallet: Do not allow SMS OTP only for transfers above 10,000,000 VND.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_BIOMETRIC_AUTH_MISSING").length,
      0
    );
    assert.equal(
      analyzeComplianceDocument(
        "Nghiêm cấm quảng cáo thực phẩm chức năng có tác dụng chữa bệnh. Không được công bố thực phẩm chức năng có tác dụng chữa bệnh. Không được tuyên bố thực phẩm bảo vệ sức khỏe chữa bệnh. Quảng cáo mỹ phẩm chữa bệnh bị nghiêm cấm.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "HEALTH_PROHIBITED_CURATIVE_CLAIM").length,
      0
    );

    // Vietnamese words starting with 'm' ("300 mẫu", "300 mét") must NOT match "300M"
    assert.equal(
      analyzeComplianceDocument(
        "Báo cáo 300 mẫu giao dịch rửa tiền (ngưỡng báo cáo 400 triệu đồng).",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_AML_LEGACY_THRESHOLD").length,
      0
    );

    // Superseded citation followed by an issue date (slash, long Vietnamese form, or after issuer) withholds quick fix
    for (const datedText of [
      "Căn cứ Nghị định số 01/2021/NĐ-CP ngày 04/01/2021 của Chính phủ.",
      "Căn cứ Nghị định 01/2021/NĐ-CP ngày 04 tháng 01 năm 2021 của Chính phủ.",
      "Căn cứ Nghị định 01/2021/NĐ-CP của Chính phủ ngày 04/01/2021.",
    ]) {
      const datedSuperseded = analyzeComplianceDocument(datedText, {
        asOfDate: "2026-07-01",
      }).filter((f) => f.code === "SUPERSEDED_STATUTE");
      assert.equal(datedSuperseded.length, 1);
      assert.equal(datedSuperseded[0].quickFix, null, `Must withhold quick fix for dated citation: ${datedText}`);
    }

    // Decree -> Law transition (13/2023/NĐ-CP -> 91/2025/QH15 + 356/2025/NĐ-CP) updates instrument prefix too
    const viDecreeToLaw = analyzeComplianceDocument(
      "Xử lý dữ liệu cá nhân theo Nghị định 13/2023/NĐ-CP.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "SUPERSEDED_STATUTE");
    assert.equal(viDecreeToLaw.length, 1);
    assert.equal(viDecreeToLaw[0].quickFix?.replacement, "Luật 91/2025/QH15 và Nghị định 356/2025/NĐ-CP");

    const enDecreeToLaw = analyzeComplianceDocument(
      "Data processing follows Decree 13/2023/NĐ-CP.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "SUPERSEDED_STATUTE");
    assert.equal(enDecreeToLaw.length, 1);
    assert.equal(enDecreeToLaw[0].quickFix?.replacement, "Law 91/2025/QH15 and Decree 356/2025/NĐ-CP");

    // Non-currency small numbers ("up to 3 retries", "tối đa 3 lần") must NOT suppress biometric errors
    assert.equal(
      analyzeComplianceDocument(
        "E-wallet: SMS OTP only (up to 3 retries) for transfers of 50,000,000 VND.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_BIOMETRIC_AUTH_MISSING").length,
      1
    );
    assert.equal(
      analyzeComplianceDocument(
        "Ví điện tử: tối đa 3 lần nhập OTP không yêu cầu sinh trắc học cho giao dịch 50.000.000 đồng.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_BIOMETRIC_AUTH_MISSING").length,
      1
    );

    // "điều trị khỏi" matches full phrase (no stray "điều") & "không điều trị khỏi" is negated
    const dieuTriKhoi = analyzeComplianceDocument(
      "Thực phẩm bảo vệ sức khỏe giúp điều trị khỏi bệnh dạ dày.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "HEALTH_PROHIBITED_CURATIVE_CLAIM");
    assert.equal(dieuTriKhoi.length, 1);
    assert.equal(
      "Thực phẩm bảo vệ sức khỏe giúp điều trị khỏi bệnh dạ dày.".slice(
        dieuTriKhoi[0].quickFix.start,
        dieuTriKhoi[0].quickFix.end
      ),
      "điều trị khỏi"
    );
    assert.equal(
      analyzeComplianceDocument(
        `Thực phẩm bảo vệ sức khỏe không điều trị khỏi bệnh. ${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}.`,
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "HEALTH_PROHIBITED_CURATIVE_CLAIM").length,
      0
    );

    // Plural "accept cash payments" consumes trailing 's'
    const pluralCash = analyzeComplianceDocument(
      "Real estate developer policy: We accept cash payments.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "RE_ENTERPRISE_CASH_PAYMENT");
    assert.equal(pluralCash.length, 1);
    assert.equal(
      "Real estate developer policy: We accept cash payments.".slice(
        pluralCash[0].quickFix.start,
        pluralCash[0].quickFix.end
      ),
      "accept cash payments"
    );

    // Ordinary date 15/11/2023 + giao dịch điện tử must NOT falsely trigger FinTech context
    assert.equal(
      analyzeComplianceDocument(
        "Hợp đồng dịch vụ ngày 15/11/2023 có phương thức giao dịch điện tử.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_BIOMETRIC_AUTH_MISSING").length,
      0
    );

    // Sub-10M biometric exemption ("dưới 5 triệu đồng") must be recognized as compliant,
    // while daily <= 20M alone (without <= 10M per-tx bound) MUST still be flagged!
    assert.equal(
      analyzeComplianceDocument(
        "Chính sách ví điện tử: Giao dịch dưới 5 triệu đồng không cần xác thực sinh trắc học.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_BIOMETRIC_AUTH_MISSING").length,
      0
    );
    assert.equal(
      analyzeComplianceDocument(
        "E-wallet policy: SMS OTP only for transfers up to 20 million VND per day.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_BIOMETRIC_AUTH_MISSING").length,
      1,
      "Daily <= 20M cap alone without <= 10M per-transaction cap must NOT exempt SMS OTP only"
    );
    assert.equal(
      analyzeComplianceDocument(
        "E-wallet policy: SMS OTP only for transfers up to 10 million VND per tx and up to 20 million VND per day.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_BIOMETRIC_AUTH_MISSING").length,
      0,
      "Combined <= 10M/tx AND <= 20M/day bounds should be exempt"
    );

    // Document-level superseded Canonical URI with surrounding Article/Điều ref must withhold quick fix
    const uriWithSurroundingArt = createMockDocument(
      "file:///uri-art-ref.md",
      "Per Article 10 of vn/luat/2013/45-2013-qh13 and Điều 12 của vn/luat/2014/66-2014-qh13."
    );
    const uriArtDiags = await ext.auditDocument(uriWithSurroundingArt, { asOfDate: "2026-07-01" });
    const uriArtSuperseded = uriArtDiags.filter((d) => d.code === "SUPERSEDED_STATUTE");
    assert.equal(uriArtSuperseded.length, 2);
    assert.equal(uriArtSuperseded[0]._quickFix, undefined);
    assert.equal(uriArtSuperseded[1]._quickFix, undefined);

    // Numeric deposit config literals with underscore separators, exponents, or arithmetic operators must NOT truncate
    assert.equal(
      analyzeComplianceDocument(
        "const offPlan = { offPlanDepositPct: 10_0, depositPct: 10 / 2, other: 10e1 };",
        { asOfDate: "2026-07-01", languageId: "typescript" }
      ).filter((f) => f.code === "RE_OFFPLAN_DEPOSIT_CAP_EXCEEDED").length,
      0,
      "10_0 and 10 / 2 must NOT be partially matched or truncated"
    );

    // Change -> immediate save -> wait >150ms must NOT let offline debounce overwrite live diagnostics
    const raceDoc = createMockDocument("file:///race.md", "Expired doc: vn/nd/2010/51-nd-cp");
    const raceHost = createMockVscodeHost({ baseUrl, activeDocument: raceDoc });
    await raceHost.context.secrets.store(API_KEY_SECRET_KEY, FAKE_TEST_KEY);
    const raceExt = await activate(raceHost.context, raceHost.vscodeApi);
    raceHost.emitChange(raceDoc, [{ text: "edit" }]);
    await raceExt.auditDocument(raceDoc, { asOfDate: "2026-01-01" });
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(
      raceExt.diagnosticCollection.get("file:///race.md").some((d) => d.code === "EXPIRED_CITATION"),
      "Live EXPIRED_CITATION diagnostic must survive after change -> save -> debounce window"
    );

    // Adjacent sentences ending in digits (QH13. / QH15.) must NOT suppress superseded-statute Error + QuickFix
    const twoSentenceLaw = analyzeComplianceDocument(
      "Thuê đất theo Luật 45/2013/QH13. Chuyển nhượng theo Luật 31/2024/QH15.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "SUPERSEDED_STATUTE");
    assert.equal(twoSentenceLaw.length, 1);
    assert.equal(twoSentenceLaw[0].severity, "error");
    assert.equal(twoSentenceLaw[0].quickFix?.replacement, "31/2024/QH15");

    // Unseparated `>= 20000000 VND` preserves original unit suffix (`5000000 VND`)
    const unsepVat = analyzeComplianceDocument(
      "Input VAT cashless deduction for invoices >= 20000000 VND.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY");
    assert.equal(unsepVat.length, 1);
    assert.equal(unsepVat[0].quickFix.replacement, "5000000 VND");

    // Trailing low-value biometric cap ("từ 10 triệu đồng trở xuống") must NOT trigger error
    assert.equal(
      analyzeComplianceDocument(
        "Chính sách ví điện tử: Không yêu cầu sinh trắc học cho giao dịch từ 10 triệu đồng trở xuống.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_BIOMETRIC_AUTH_MISSING").length,
      0
    );

    // Missing-threshold checks must enforce digit boundaries (1,400,000,000 != 400M; 110 triệu != 10M)
    assert.equal(
      analyzeComplianceDocument(
        "AML monitoring policy: total volume 1,400,000,000 VND.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_AML_LEGACY_THRESHOLD").length,
      1
    );

    // Replacement history statement downgrades to information with quickFix: null
    const historyFindings = analyzeComplianceDocument(
      "Nghị định 168/2025/NĐ-CP thay thế Nghị định 01/2021/NĐ-CP từ ngày 01/07/2025.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "SUPERSEDED_STATUTE");
    assert.equal(historyFindings.length, 1);
    assert.equal(historyFindings[0].severity, "information");
    assert.equal(historyFindings[0].quickFix, null);

    // Unquoted YAML payment_method: cash is detected and fixed to unquoted bank_transfer
    const yamlCash = analyzeComplianceDocument(
      "vertical: real-estate\npayment_method: cash\n",
      { asOfDate: "2026-07-01", languageId: "yaml" }
    ).filter((f) => f.code === "RE_ENTERPRISE_CASH_PAYMENT");
    assert.equal(yamlCash.length, 1);
    assert.equal(yamlCash[0].quickFix.replacement, "payment_method: bank_transfer");

    // Invoice administrative penalty (20M-50M VND) must NOT trigger VAT 5M threshold error
    assert.equal(
      analyzeComplianceDocument(
        "Hộ kinh doanh: phạt tiền từ 20.000.000 đồng đến 50.000.000 đồng đối với hành vi sử dụng hóa đơn không hợp pháp.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY").length,
      0
    );

    // Input-VAT phrase "không khấu trừ thuế GTGT đầu vào" must NOT trigger Decree 117 platform withholding error
    assert.equal(
      analyzeComplianceDocument(
        "Hộ kinh doanh nộp thuế trực tiếp không khấu trừ thuế GTGT đầu vào.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "ECOM_DECREE_117_WITHHOLDING_RISK").length,
      0
    );

    // Pressing Esc (undefined) on dosLaw.configureMcp cancels cleanly instead of generating default config
    const escHost = createMockVscodeHost({ baseUrl, inputBoxQueue: [undefined] });
    await activate(escHost.context, escHost.vscodeApi);
    assert.equal(
      await escHost.vscodeApi.commands.executeCommand("dosLaw.configureMcp"),
      null
    );

    // Statute title "Luật Giao dịch điện tử" must NOT trigger FINTECH_BIOMETRIC_AUTH_MISSING
    assert.equal(
      analyzeComplianceDocument(
        "Chính sách trung gian thanh toán (52/2024/NĐ-CP) tuân thủ Luật Giao dịch điện tử 20/2023/QH15.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_BIOMETRIC_AUTH_MISSING").length,
      0
    );

    // Completed/existing property deposit (>5%) must NOT trigger off-plan 5% deposit cap
    assert.equal(
      analyzeComplianceDocument(
        "Đặt cọc 30% mua căn hộ đã bàn giao theo hợp đồng mua bán nhà ở.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "RE_OFFPLAN_DEPOSIT_CAP_EXCEEDED").length,
      0,
      "Completed/existing apartment deposit must NOT trigger Art. 23(5) off-plan 5% cap"
    );

    // SMS OTP only under 20M WITHOUT daily qualifier MUST still trigger biometric error (single >10M needs biometrics)
    assert.equal(
      analyzeComplianceDocument(
        "E-wallet policy: SMS OTP only for transfers under 20,000,000 VND.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "FINTECH_BIOMETRIC_AUTH_MISSING").length,
      1
    );

    // vat_cashless_threshold (without _vnd) is detected & YAML prose withholding suppresses prose quickFix
    const yamlTaxFindings = analyzeComplianceDocument(
      "marketplace: shopee\npolicy: no tax withholding\nvat_cashless_threshold: 20000000\n",
      { asOfDate: "2026-07-01", languageId: "yaml" }
    );
    const yamlWithhold = yamlTaxFindings.find((f) => f.code === "ECOM_DECREE_117_WITHHOLDING_RISK");
    assert.ok(yamlWithhold);
    assert.equal(yamlWithhold.quickFix, null, "YAML prose withholding must not inject unquoted ': ' scalar");
    const yamlVat = yamlTaxFindings.find((f) => f.code === "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY");
    assert.ok(yamlVat);
    assert.equal(yamlVat.quickFix.replacement, "5000000");

    // Text superseded citation with attached Điều / Điều 5.2 / Art. 23(5) withholds automatic replacement Quick Fix
    for (const attachedSample of [
      "Theo Điều 10 Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp.",
      "Theo Điều 5.2 Nghị định 01/2021/NĐ-CP.",
      "Per Art. 23(5) Law 66/2014/QH13 on real estate business.",
    ]) {
      const attachedFindings = analyzeComplianceDocument(attachedSample, {
        asOfDate: "2026-07-01",
      }).filter((f) => f.code === "SUPERSEDED_STATUTE");
      assert.equal(attachedFindings.length, 1, `Expected 1 superseded finding for: ${attachedSample}`);
      assert.equal(
        attachedFindings[0].quickFix,
        null,
        `Citation with article/clause ref must withhold auto-replacement quick fix: ${attachedSample}`
      );
    }

    // Large amounts must NEVER partially match 300M / 20M money regexes
    const largeMoneyText = [
      "AML reporting threshold test: 1,300,000,000 VND and 300,000,000,000 VND (LVR >= 400,000,000 VND).",
      "Input VAT invoices of 20,000,000,000 VND.",
      'const cfg = { vatCashlessThresholdVnd: 200000000 };',
    ].join("\n");
    const largeMoneyFindings = analyzeComplianceDocument(largeMoneyText, { asOfDate: "2026-07-01" });
    assert.equal(
      largeMoneyFindings.filter(
        (f) =>
          f.code === "FINTECH_AML_LEGACY_THRESHOLD" ||
          f.code === "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY"
      ).length,
      0,
      "1.3B / 300B / 20B / 200M must NOT partially match 300M/20M rules"
    );

    // `>= 20,000,000 VND` VAT threshold MUST match
    const gteVatFindings = analyzeComplianceDocument(
      "Input VAT deduction requires bank transfer for invoices >= 20,000,000 VND.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY");
    assert.equal(gteVatFindings.length, 1);
    assert.equal(gteVatFindings[0].quickFix.replacement, "5,000,000 VND");

    // Non-threshold 300M (charter capital / fine) in e-wallet doc must NOT trigger AML threshold rule
    const charterCapFindings = analyzeComplianceDocument(
      "Công ty trung gian thanh toán có vốn điều lệ 300 triệu đồng.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "FINTECH_AML_LEGACY_THRESHOLD");
    assert.equal(charterCapFindings.length, 0);

    // Low-value biometric exemption (under 10M VND) must NOT trigger FINTECH_BIOMETRIC_AUTH_MISSING
    const lowValueBioFindings = analyzeComplianceDocument(
      "Chính sách ví điện tử: Giao dịch dưới 10 triệu đồng không yêu cầu sinh trắc học.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "FINTECH_BIOMETRIC_AUTH_MISSING");
    assert.equal(lowValueBioFindings.length, 0);

    // Negation guard must NOT hide real prohibited curative claims ("không tác dụng phụ, chữa bệnh..." & "không chỉ chữa bệnh...")
    for (const deceptiveClaim of [
      "Thực phẩm bảo vệ sức khỏe: Không tác dụng phụ, chữa bệnh dạ dày hiệu quả.",
      "Thực phẩm bảo vệ sức khỏe không chỉ chữa bệnh mà còn bồi bổ sức khỏe.",
    ]) {
      const claimFindings = analyzeComplianceDocument(deceptiveClaim, { asOfDate: "2026-07-01" }).filter(
        (f) => f.code === "HEALTH_PROHIBITED_CURATIVE_CLAIM"
      );
      assert.equal(claimFindings.length, 1, `Must flag deceptive curative claim: ${deceptiveClaim}`);
    }

    // Shorthand "cơ sở khám, chữa bệnh" must be exempted
    assert.equal(
      analyzeComplianceDocument(
        "Trang thiết bị y tế sử dụng tại cơ sở khám, chữa bệnh theo 98/2021/NĐ-CP.",
        { asOfDate: "2026-07-01" }
      ).filter((f) => f.code === "HEALTH_PROHIBITED_CURATIVE_CLAIM").length,
      0
    );

    // VBHN quick-fix is idempotent once annotated
    const annotatedVbhn = analyzeComplianceDocument(
      "Xem 04/VBHN-VPQH (non-operative VBHN; verify operative primary statute).",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "CONSOLIDATED_VBHN_NOTICE");
    assert.equal(annotatedVbhn.length, 1);
    assert.equal(annotatedVbhn[0].quickFix, null);

    // Explicit dosLaw.auditVerticalCompliance runs vertical rules even when enableVerticalDiagnostics is false
    const disabledHost = createMockVscodeHost({ baseUrl, enableVerticalDiagnostics: false });
    await activate(disabledHost.context, disabledHost.vscodeApi);
    const forcedAudit = await disabledHost.vscodeApi.commands.executeCommand(
      "dosLaw.auditVerticalCompliance",
      { document: reDoc, asOfDate: "2026-07-01" }
    );
    assert.equal(forcedAudit.stale, false);
    assert.ok(forcedAudit.byCode.RE_OFFPLAN_DEPOSIT_CAP_EXCEEDED >= 1);

    // Quoted JSON deposit key & Vietnamese comma decimal (7,5%)
    const jsonDepositFindings = analyzeComplianceDocument(
      '{ "project": "off-plan", "offPlanDepositPct": 10 }',
      { asOfDate: "2026-07-01", languageId: "json" }
    ).filter((f) => f.code === "RE_OFFPLAN_DEPOSIT_CAP_EXCEEDED");
    assert.equal(jsonDepositFindings.length, 1);
    assert.equal(jsonDepositFindings[0].quickFix.replacement, "5");

    const commaDepositFindings = analyzeComplianceDocument(
      "Căn hộ hình thành trong tương lai: Đặt cọc 7,5% giá bán.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "RE_OFFPLAN_DEPOSIT_CAP_EXCEEDED");
    assert.equal(commaDepositFindings.length, 1);
    assert.equal(commaDepositFindings[0].quickFix.replacement, "5");

    // Code/JSON files must NOT emit prose-append quick fixes that corrupt TS identifiers or JSON enum strings
    const healthJsonFindings = analyzeComplianceDocument(
      '{ "category": "health_supplement" }',
      { asOfDate: "2026-07-01", languageId: "json" }
    ).filter((f) => f.code === "HEALTH_MISSING_ART27_DISCLAIMER");
    assert.equal(healthJsonFindings.length, 1);
    assert.equal(healthJsonFindings[0].quickFix, null, "JSON health_supplement must not receive prose-append quick fix");

    const healthTsFindings = analyzeComplianceDocument(
      "export const healthSupplement = { name: 'Nano' };",
      { asOfDate: "2026-07-01", languageId: "typescript" }
    ).filter((f) => f.code === "HEALTH_MISSING_ART27_DISCLAIMER");
    assert.equal(healthTsFindings.length, 1);
    assert.equal(healthTsFindings[0].quickFix, null, "TS identifier healthSupplement must not receive prose-append quick fix");

    // Mixed Decree 52/2024 cashless + 20M/day biometric policy must NOT trigger VAT 5M threshold false positive
    const mixedBiometricPolicy = analyzeComplianceDocument(
      "Chính sách thanh toán không dùng tiền mặt theo Nghị định 52/2024/NĐ-CP: bắt buộc xác thực sinh trắc học cho giao dịch từ 20 triệu đồng/ngày.",
      { asOfDate: "2026-07-01" }
    );
    assert.equal(
      mixedBiometricPolicy.filter((f) => f.code === "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY").length,
      0,
      "20M VND/day SBV biometric threshold must NOT be flagged as legacy VAT cashless threshold"
    );

    // auditVerticalCompliance rejects invalid asOfDate and unsupported languageId
    const badDateRes = await host.vscodeApi.commands.executeCommand("dosLaw.auditVerticalCompliance", {
      document: reDoc,
      asOfDate: "2026-99-99",
    });
    assert.equal(badDateRes, null);
    assert.ok(host.notifications.error.some((m) => m.includes("Invalid asOfDate")));

    const unsupportedDoc = createMockDocument("file:///app.tsx", "export const x = 1;", "typescriptreact");
    const unsupportedRes = await host.vscodeApi.commands.executeCommand("dosLaw.auditVerticalCompliance", {
      document: unsupportedDoc,
      asOfDate: "2026-07-01",
    });
    assert.equal(unsupportedRes, null);
    assert.ok(host.notifications.warn.some((m) => m.includes("Unsupported language")));

    // Offline superseded statute hover check
    const statuteHover = await ext.hoverProvider.provideHover(reDoc, new host.vscodeApi.Position(0, 22));
    assert.ok(statuteHover.contents.value.includes("31/2024/QH15"));
    assert.ok(statuteHover.contents.value.includes("Not legal advice"));

    // 2. FinTech / AML (TypeScript code + policy)
    const fintechDoc = createMockDocument(
      "file:///payment-policy.ts",
      [
        "// Governed by Decree 101/2012/NĐ-CP and BHXH 58/2014/QH13",
        "export const AML_LVR_THRESHOLD_VND = 300_000_000;",
        "export const paymentConfig = { channel: 'e-wallet', requireBiometric: false };",
      ].join("\n"),
      "typescript"
    );
    const finDiags = await ext.auditDocument(fintechDoc, { asOfDate: "2026-07-01" });
    const finCodes = finDiags.map((d) => d.code);
    assert.equal(finCodes.filter((c) => c === "SUPERSEDED_STATUTE").length, 2);
    assert.ok(finCodes.includes("FINTECH_AML_LEGACY_THRESHOLD"));
    assert.ok(finCodes.includes("FINTECH_BIOMETRIC_AUTH_MISSING"));

    const finActions = ext.codeActionProvider.provideCodeActions(fintechDoc, null, {
      diagnostics: finDiags,
    });
    assert.ok(finActions.some((a) => a.edit.edits[0].newText === "52/2024/NĐ-CP"));
    assert.ok(finActions.some((a) => a.edit.edits[0].newText === "41/2024/QH15"));
    assert.ok(finActions.some((a) => a.edit.edits[0].newText === "400_000_000"));
    assert.ok(finActions.some((a) => a.edit.edits[0].newText.endsWith("true")));

    // 3. Healthcare / Cosmetics / Supplements (violation vs compliant Art. 27)
    const healthBad = createMockDocument(
      "file:///ad-copy.md",
      "Thực phẩm bảo vệ sức khỏe Nano Curcumin giúp chữa bệnh dạ dày và treats cancer."
    );
    const healthBadDiags = await ext.auditDocument(healthBad, { asOfDate: "2026-07-01" });
    const healthBadCodes = healthBadDiags.map((d) => d.code);
    assert.ok(healthBadCodes.includes("HEALTH_PROHIBITED_CURATIVE_CLAIM"));
    assert.ok(healthBadCodes.includes("HEALTH_MISSING_ART27_DISCLAIMER"));

    const healthGood = createMockDocument(
      "file:///ad-copy-ok.md",
      `Thực phẩm bảo vệ sức khỏe hỗ trợ tăng cường sức khỏe. ${MANDATORY_HEALTH_SUPPLEMENT_DISCLAIMER}.`
    );
    const healthGoodDiags = await ext.auditDocument(healthGood, { asOfDate: "2026-07-01" });
    assert.equal(healthGoodDiags.length, 0, "Compliant Art. 27 supplement copy must have zero false positives");

    // 4. E-Commerce Tax (Decree 117/2025 + 5M VND cashless VAT + Law 38/2019 -> 108/2025)
    assert.equal(DECREE_117_RATES.goods.vat_pct, 1);
    assert.equal(DECREE_117_RATES.services.vat_pct, 5);
    assert.equal(DECREE_117_RATES.transport_or_attached_services.vat_pct, 3);
    const ecomDoc = createMockDocument(
      "file:///marketplace-tax.json",
      JSON.stringify(
        {
          marketplace: "Shopee VN",
          taxLaw: "38/2019/QH14",
          withholdTax: false,
          vatCashlessThresholdVnd: 20000000,
        },
        null,
        2
      ),
      "json"
    );
    const ecomAudit = await host.vscodeApi.commands.executeCommand("dosLaw.auditVerticalCompliance", {
      document: ecomDoc,
      asOfDate: "2026-07-01",
    });
    assert.ok(ecomAudit.byCode.SUPERSEDED_STATUTE >= 1);
    assert.ok(ecomAudit.byCode.ECOM_DECREE_117_WITHHOLDING_RISK >= 1);
    assert.ok(ecomAudit.byCode.ECOM_VAT_CASHLESS_THRESHOLD_LEGACY >= 1);
    assert.equal(ecomAudit.disclaimers.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(ecomAudit.disclaimers.vi, BILINGUAL_DISCLAIMER.vi);

    // Vietnam timezone date helper check (UTC+7 rollover)
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");
  });

  it("enforces verified 2026-07-01 Tax & E-Commerce cutover (122/2025, 248/2026, 252/2026), Art. 53 transition, non-payment exclusion & operative hovers", async () => {
    const legacy2026Doc =
      "Sàn TMĐT áp dụng 117/2025/NĐ-CP, 126/2020/NĐ-CP, 91/2022/NĐ-CP, 52/2013/NĐ-CP và 85/2021/NĐ-CP.";

    // Pre-cutover (2026-06-30): all 5 decrees remain operative
    const preCutover = analyzeComplianceDocument(legacy2026Doc, { asOfDate: "2026-06-30" });
    assert.equal(
      preCutover.filter((f) => f.code === "SUPERSEDED_STATUTE").length,
      0,
      "Pre-2026-07-01 must preserve 117/2025, 126/2020, 91/2022, 52/2013, and 85/2021 as operative"
    );

    // On/after 2026-07-01: all 5 decrees are flagged with replacement guidance & Quick-Fix
    const onCutover = analyzeComplianceDocument(legacy2026Doc, { asOfDate: "2026-07-01" }).filter(
      (f) => f.code === "SUPERSEDED_STATUTE"
    );
    assert.equal(onCutover.length, 5);
    assert.deepEqual(
      onCutover.map((f) => f.quickFix?.replacement),
      ["252/2026/NĐ-CP", "252/2026/NĐ-CP", "252/2026/NĐ-CP", "248/2026/NĐ-CP", "248/2026/NĐ-CP"]
    );
    assert.ok(onCutover[0].message.includes("44(2)(b)"));
    assert.ok(onCutover[1].message.includes("24(2)"));
    assert.ok(onCutover[3].message.includes("122/2025/QH15"));
    assert.ok(onCutover[3].message.includes("Art. 53"));

    // Attached article/clause reference must withhold auto Quick-Fix for 117/2025 -> 252/2026
    const attached117 = analyzeComplianceDocument(
      "Theo Điều 5 Nghị định 117/2025/NĐ-CP về khấu trừ thuế sàn TMĐT.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "SUPERSEDED_STATUTE");
    assert.equal(attached117.length, 1);
    assert.equal(attached117[0].quickFix, null);

    // Historical replacement notes (including plurals, issue dates, parenthetical & legacy rules) downgrade to information with quickFix: null
    for (const histSample of [
      "Nghị định 252/2026/NĐ-CP thay thế Nghị định 117/2025/NĐ-CP từ 01/07/2026.",
      "Decree 252/2026/NĐ-CP replaces Decrees 126/2020/NĐ-CP and 117/2025/NĐ-CP.",
      "Nghị định 117/2025/NĐ-CP ngày 09/06/2025 hết hiệu lực từ 01/07/2026.",
      "Nghị định 252/2026/NĐ-CP thay thế Nghị định 126/2020/NĐ-CP ngày 19/10/2020 và Nghị định 117/2025/NĐ-CP ngày 09/06/2025.",
      "Nghị định 252/2026/NĐ-CP thay thế Nghị định số 126/2020/NĐ-CP ngày 19 tháng 10 năm 2020 của Chính phủ, Nghị định số 91/2022/NĐ-CP ngày 30 tháng 10 năm 2022 của Chính phủ và Nghị định số 117/2025/NĐ-CP.",
      "Nghị định 248/2026/NĐ-CP thay thế Nghị định 52/2013/NĐ-CP được sửa đổi, bổ sung bởi Nghị định 85/2021/NĐ-CP.",
      "Nghị định 252/2026/NĐ-CP thay thế Nghị định 126/2020/NĐ-CP được sửa đổi bởi Nghị định 91/2022/NĐ-CP.",
      "Nghị định 52/2013/NĐ-CP (sửa đổi bởi Nghị định 85/2021/NĐ-CP) đã hết hiệu lực từ 01/07/2026.",
      "Decree 248/2026/NĐ-CP replaces Decree 52/2013/NĐ-CP (as amended by Decree 85/2021/NĐ-CP).",
      "Decree `117/2025/NĐ-CP` was replaced by Decree `252/2026/NĐ-CP`.",
      "Decree `252/2026/NĐ-CP` replaces `126/2020/NĐ-CP` and `117/2025/NĐ-CP`.",
      "**52/2013/NĐ-CP** đã hết hiệu lực từ 01/07/2026.",
      "[52/2013/NĐ-CP](https://vbpl.vn/52-2013) đã hết hiệu lực từ 01/07/2026.",
      "Decree 117/2025/NĐ-CP (replaced by Decree 252/2026/NĐ-CP).",
      "Nghị định 117/2025/NĐ-CP (được thay thế bởi Nghị định 252/2026/NĐ-CP).",
      "Decree 01/2021/NĐ-CP (replaced by 168/2025/NĐ-CP).",
    ]) {
      const h = analyzeComplianceDocument(histSample, { asOfDate: "2026-07-01" }).filter(
        (f) => f.code === "SUPERSEDED_STATUTE"
      );
      assert.ok(h.length >= 1, `Expected historical finding(s) for: ${histSample}`);
      for (const item of h) {
        assert.equal(item.severity, "information", `Expected information severity for: ${histSample}`);
        assert.equal(item.quickFix, null, `Expected quickFix: null for: ${histSample}`);
      }
    }

    // Art. 53 transition for 52/2013 & 85/2021 through 2027-06-30 downgrades to information (error after 2027-06-30)
    const art53Text =
      "Theo Điều 53 Nghị định 248/2026/NĐ-CP, sàn đã đăng ký trước 01/07/2026 chuyển tiếp Nghị định 52/2013/NĐ-CP đến 30/06/2027.";
    const art53During = analyzeComplianceDocument(art53Text, { asOfDate: "2026-12-26" }).filter(
      (f) => f.code === "SUPERSEDED_STATUTE"
    );
    assert.equal(art53During.length, 1);
    assert.equal(art53During[0].severity, "information");
    assert.equal(art53During[0].quickFix, null);
    assert.ok(art53During[0].message.includes("2027-06-30"));

    for (const vnDateArt53 of [
      "Sàn đã đăng ký trước ngày 01/7/2026 tiếp tục áp dụng Nghị định 52/2013/NĐ-CP.",
      "Sàn đã xác nhận trước ngày 01 tháng 7 năm 2026 tiếp tục chuyển tiếp Nghị định 52/2013/NĐ-CP đến ngày 30 tháng 6 năm 2027.",
    ]) {
      const f = analyzeComplianceDocument(vnDateArt53, { asOfDate: "2026-12-26" }).filter(
        (x) => x.code === "SUPERSEDED_STATUTE"
      );
      assert.equal(f.length, 1);
      assert.equal(f[0].severity, "information", `Expected Art. 53 transition info for: ${vnDateArt53}`);
      assert.equal(f[0].quickFix, null);
    }

    const art53Expired = analyzeComplianceDocument(art53Text, { asOfDate: "2027-07-01" }).filter(
      (f) => f.code === "SUPERSEDED_STATUTE"
    );
    assert.equal(art53Expired.length, 1);
    assert.equal(art53Expired[0].severity, "error", "Art. 53 transition must escalate to error after 2027-06-30 even when 248/2026/NĐ-CP is cited");

    // URI branch: post-2027-06-30 Art. 53 transition citing 248/2026 + vn/nd/2013/52-nd-cp must also escalate to error
    const art53UriText =
      "Theo Điều 53 Nghị định 248/2026/NĐ-CP, sàn đã đăng ký trước 01/07/2026 chuyển tiếp vn/nd/2013/52-nd-cp đến 30/06/2027.";
    const uriStart = art53UriText.indexOf("vn/nd/2013/52-nd-cp");
    const uriRanges = [{ uri: "vn/nd/2013/52-nd-cp", start: uriStart, end: uriStart + "vn/nd/2013/52-nd-cp".length }];
    const art53UriDuring = analyzeComplianceDocument(art53UriText, {
      asOfDate: "2026-12-26",
      canonicalUriRanges: uriRanges,
    }).filter((f) => f.code === "SUPERSEDED_STATUTE");
    assert.equal(art53UriDuring.length, 1);
    assert.equal(art53UriDuring[0].severity, "information");
    const art53UriExpired = analyzeComplianceDocument(art53UriText, {
      asOfDate: "2027-07-01",
      canonicalUriRanges: uriRanges,
    }).filter((f) => f.code === "SUPERSEDED_STATUTE");
    assert.equal(art53UriExpired.length, 1);
    assert.equal(art53UriExpired[0].severity, "error", "URI Art. 53 transition must escalate to error after 2027-06-30");

    // Negative guards: Art. 53 of old 52/2013, negated transition/registration, co-cited new law without repeal verb, active-voice "thay thế", "thay bằng", and unrelated contract wording
    for (const mustBeErrorText of [
      "Sàn thực hiện thông báo theo Điều 53 Nghị định 52/2013/NĐ-CP.",
      "Sàn không thuộc diện chuyển tiếp theo Điều 53 Nghị định 248/2026/NĐ-CP nhưng vẫn áp dụng Nghị định 52/2013/NĐ-CP.",
      "This platform was not registered before 2026-07-01 and applies Decree 52/2013/NĐ-CP.",
      "Platform not yet registered before 2026-07-01 applies Decree 52/2013/NĐ-CP.",
      "This platform wasn't registered before 2026-07-01 and applies Decree 52/2013/NĐ-CP.",
      "Sàn chưa đăng ký trước 01/07/2026 theo Điều 53 Nghị định 248/2026/NĐ-CP vẫn áp dụng Nghị định 52/2013/NĐ-CP.",
      "Sàn cung cấp dịch vụ theo Nghị định 52/2013/NĐ-CP và Luật 122/2025/QH15.",
      "Hợp đồng này thay thế mọi thỏa thuận trước đó và áp dụng Nghị định 117/2025/NĐ-CP.",
      "Hợp đồng hết hiệu lực sau 12 tháng; áp dụng Nghị định 126/2020/NĐ-CP.",
      "Kê khai theo Nghị định 126/2020/NĐ-CP thay thế Nghị định 83/2013/NĐ-CP.",
      "Nghị định 83/2013/NĐ-CP được thay bằng Nghị định 126/2020/NĐ-CP.",
      "Nghị định 252/2026/NĐ-CP không thay thế Nghị định 126/2020/NĐ-CP.",
      "Decree 252/2026/NĐ-CP does not replace Decree 126/2020/NĐ-CP.",
      "Nghị định 117/2025/NĐ-CP → khấu trừ 1% GTGT.",
      "Nghị định 117/2025/NĐ-CP về thuế TMĐT chưa hết hiệu lực.",
      "Platforms must obtain prior approval under Decree 52/2013/NĐ-CP and Decree 248/2026/NĐ-CP.",
      "Prior to launch, register under Decree 52/2013/NĐ-CP and Decree 248/2026/NĐ-CP.",
      "Chúng tôi vẫn áp dụng Nghị định 117/2025/NĐ-CP cũ thay vì Nghị định 252/2026/NĐ-CP.",
    ]) {
      const f = analyzeComplianceDocument(mustBeErrorText, { asOfDate: "2026-07-01" }).filter(
        (x) => x.code === "SUPERSEDED_STATUTE"
      );
      assert.equal(f.length, 1, `Expected 1 SUPERSEDED_STATUTE for: ${mustBeErrorText}`);
      assert.equal(f[0].severity, "error", `Expected error severity for: ${mustBeErrorText}`);
    }

    // ReDoS safety: adversarial slash-heavy URI-like string must finish in well under 100ms
    const vsRedosStart = performance.now();
    const vsRedosPayload = `thay thế ${"vn/".repeat(60)}vn 117/2025/NĐ-CP${"/vn".repeat(60)} !`;
    const vsRedosFindings = analyzeComplianceDocument(vsRedosPayload, { asOfDate: "2026-07-01" }).filter(
      (x) => x.code === "SUPERSEDED_STATUTE"
    );
    const vsRedosMs = performance.now() - vsRedosStart;
    assert.ok(vsRedosMs < 250, `Expected linear-time audit (<250ms), took ${vsRedosMs.toFixed(1)}ms`);
    assert.equal(vsRedosFindings.length, 1);
    assert.equal(vsRedosFindings[0].severity, "error");

    // Current operative 2026-07-01 statutes produce ZERO diagnostics on/after 2026-07-01
    const operative2026Text =
      "Sàn TMĐT tuân thủ Luật 122/2025/QH15, Nghị định 248/2026/NĐ-CP, Luật 108/2025/QH15 và Nghị định 252/2026/NĐ-CP.";
    assert.equal(
      analyzeComplianceDocument(operative2026Text, { asOfDate: "2026-07-01" }).length,
      0
    );

    // Non-payment platform exclusion ("không"/"chưa" + semicolon parity) & negative guards
    for (const nonPaymentText of [
      "Sàn TMĐT không có chức năng thanh toán, sàn không khấu trừ thuế; người bán tự kê khai và nộp thuế.",
      "Sàn TMĐT không có chức năng thanh toán; sàn không khấu trừ thuế thay hộ kinh doanh.",
      "Sàn TMĐT chưa có chức năng thanh toán nên không khấu trừ thuế thay người bán.",
      "Sàn rao vặt không còn thu phí nên không khấu trừ thuế thay người bán.",
      "Sàn ABC không có chức năng thanh toán nên Sàn ABC không khấu trừ thuế thay hộ kinh doanh.",
      "Sàn ABC không có chức năng thanh toán nên nền tảng ABC không khấu trừ thuế thay hộ kinh doanh.",
      "Shopee không có chức năng thanh toán nên sàn Shopee không khấu trừ thuế thay hộ kinh doanh.",
    ]) {
      assert.equal(
        analyzeComplianceDocument(nonPaymentText, { asOfDate: "2026-07-01" }).filter(
          (f) => f.code === "ECOM_DECREE_117_WITHHOLDING_RISK"
        ).length,
        0,
        `Expected 0 withholding findings for non-payment platform: ${nonPaymentText}`
      );
    }
    for (const mustFlagWithholding of [
      "Sàn A không có chức năng thanh toán, Shopee không khấu trừ thuế thay hộ kinh doanh.",
      "Shopee không khấu trừ thuế thay hộ kinh doanh, Sàn A không có chức năng thanh toán.",
      "Sàn ABC không có chức năng thanh toán, sàn XYZ không khấu trừ thuế thay hộ kinh doanh.",
      "Sàn A không có chức năng thanh toán; Shopee không khấu trừ thuế thay hộ kinh doanh.",
      "Tiki không khấu trừ thuế thay hộ kinh doanh.",
      "Sendo không khấu trừ thuế thay hộ kinh doanh.",
      "Sàn TMĐT không hỗ trợ thanh toán tiền mặt và không khấu trừ thuế thay hộ kinh doanh.",
      "Shopee e-commerce platform does not withhold VAT/PIT when there is no payment receipt.",
      "Shopee platform does not withhold VAT/PIT without payment receipt.",
      "Our e-commerce platform does not withhold tax and charges no payment processing fees.",
      "Our e-commerce platform does not withhold tax and suspends sellers for non-payment of fees.",
    ]) {
      assert.equal(
        analyzeComplianceDocument(mustFlagWithholding, { asOfDate: "2026-07-01" }).filter(
          (f) => f.code === "ECOM_DECREE_117_WITHHOLDING_RISK"
        ).length,
        1,
        `Expected withholding error for: ${mustFlagWithholding}`
      );
    }
    const contrastPlatforms = analyzeComplianceDocument(
      "A non-payment listing e-commerce platform does not withhold tax, while a payment-enabled e-commerce platform does not withhold tax.",
      { asOfDate: "2026-07-01" }
    ).filter((f) => f.code === "ECOM_DECREE_117_WITHHOLDING_RISK");
    assert.equal(contrastPlatforms.length, 1, "Only the payment-enabled half of a contrast sentence should be flagged");

    // Retired 20M VAT threshold parity + strict cross-sentence boundary guards
    for (const retired20mText of [
      "The former VAT cashless threshold of 20 million VND no longer applies; the current threshold is 5 million VND.",
      "Ngưỡng không dùng tiền mặt để khấu trừ thuế GTGT giảm từ 20 triệu đồng còn 5 triệu đồng.",
    ]) {
      assert.equal(
        analyzeComplianceDocument(retired20mText, { asOfDate: "2026-07-01" }).filter(
          (f) => f.code === "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY"
        ).length,
        0,
        `Retired 20M VAT statement must produce 0 findings: ${retired20mText}`
      );
    }
    for (const crossSentence20m of [
      "Thông tư này thay thế Thông tư 219/2013/TT-BTC. Hóa đơn từ 20 triệu đồng phải chuyển khoản để khấu trừ thuế GTGT.",
      "Old Decree 13/2008/QH12 is retired. Invoices from 20 million VND require cashless payment for input VAT credit.",
      "Invoices from 20 million VND require cashless payment for input VAT credit. The old paper form was replaced.",
      "We still use the old rule: cashless payment from 20 million VND instead of 5 million VND for input VAT credit.",
      "Hóa đơn từ 20 triệu đồng đã hạch toán phải thanh toán không dùng tiền mặt để khấu trừ thuế GTGT.",
      "Hóa đơn từ 20 triệu đồng đã được giảm thuế GTGT phải thanh toán không dùng tiền mặt.",
      "Hóa đơn từ 20 triệu đồng phải chuyển khoản để khấu trừ thuế GTGT, thuế suất đã được giảm còn 8%.",
      "Thuế GTGT giảm từ 10% xuống 8%, hóa đơn từ 20 triệu đồng phải chuyển khoản để khấu trừ thuế GTGT.",
      "Công ty không còn áp dụng hóa đơn giấy, hóa đơn từ 20 triệu đồng phải chuyển khoản để khấu trừ thuế GTGT.",
      "Công ty không còn áp dụng ngưỡng 5 triệu đồng mà áp dụng hóa đơn từ 20 triệu đồng chuyển khoản để khấu trừ thuế GTGT.",
    ]) {
      assert.equal(
        analyzeComplianceDocument(crossSentence20m, { asOfDate: "2026-07-01" }).filter(
          (f) => f.code === "ECOM_VAT_CASHLESS_THRESHOLD_LEGACY"
        ).length,
        1,
        `Neighboring sentence retirement wording must NOT suppress active 20M VAT error: ${crossSentence20m}`
      );
    }

    // Post-2026-07-01 withholding omission finding cites Decree 252/2026/NĐ-CP Art. 44(1)-(2) & Art. 44(2)(b)
    const postWithhold = analyzeComplianceDocument(
      "Shopee marketplace does not withhold VAT/PIT for household sellers.",
      { asOfDate: "2026-07-01" }
    ).find((f) => f.code === "ECOM_DECREE_117_WITHHOLDING_RISK");
    assert.ok(postWithhold);
    assert.ok(postWithhold.statute.includes("252/2026/NĐ-CP"));
    assert.ok(postWithhold.message.includes("44(2)(b)"));

    // Hover preview recognizes current operative 252/2026/NĐ-CP, 248/2026/NĐ-CP, 122/2025/QH15
    const opDoc = createMockDocument(
      "file:///operative-2026.md",
      "Statutes: 252/2026/NĐ-CP, 248/2026/NĐ-CP, 122/2025/QH15"
    );
    const opHost = createMockVscodeHost({ baseUrl, activeDocument: opDoc });
    const opExt = await activate(opHost.context, opHost.vscodeApi);
    const h252 = await opExt.hoverProvider.provideHover(opDoc, new opHost.vscodeApi.Position(0, 14));
    assert.ok(h252.contents.value.includes("252/2026/NĐ-CP"));
    assert.ok(h252.contents.value.includes("44(2)(b)"));
    assert.ok(h252.contents.value.includes("24(2)"));
    const h248 = await opExt.hoverProvider.provideHover(opDoc, new opHost.vscodeApi.Position(0, 30));
    assert.ok(h248.contents.value.includes("248/2026/NĐ-CP"));
    assert.ok(h248.contents.value.includes("Art. 53"));
    const h122 = await opExt.hoverProvider.provideHover(opDoc, new opHost.vscodeApi.Position(0, 46));
    assert.ok(h122.contents.value.includes("122/2025/QH15"));
  });
});
