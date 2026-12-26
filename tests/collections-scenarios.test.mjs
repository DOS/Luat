import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildCollections,
  DOMAIN_GROUPS,
  SCENARIO_PACKS,
  SCENARIOS_GROUP,
  verifyCollections,
} from "../scripts/generate-collections.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const POSTMAN_PATH = join(REPO_ROOT, "collections/postman/law-dos-ai-v1.postman_collection.json");
const INSOMNIA_PATH = join(REPO_ROOT, "collections/insomnia/law-dos-ai-v1.insomnia.json");
const BRUNO_ROOT = join(REPO_ROOT, "collections/bruno");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const HARDCODED_SECRET_RE = /dos_sk_[A-Za-z0-9]{16,}/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function hasNestedKey(obj, targetKey) {
  if (!obj || typeof obj !== "object") return false;
  if (Array.isArray(obj)) {
    return obj.some((item) => hasNestedKey(item, targetKey));
  }
  if (Object.prototype.hasOwnProperty.call(obj, targetKey)) return true;
  return Object.values(obj).some((val) => hasNestedKey(val, targetKey));
}

const evidenceSchema = JSON.parse(
  readFileSync(join(REPO_ROOT, "specs/evidence-pack.schema.json"), "utf8")
);
const CANONICAL_URI_RE = new RegExp(evidenceSchema.$defs.CanonicalUri.pattern);

function walkFiles(dirPath) {
  const out = [];
  for (const entry of readdirSync(dirPath)) {
    const full = join(dirPath, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out.sort();
}

function parseBruBlock(text, blockName) {
  const escaped = blockName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = text.match(new RegExp(`^${escaped}\\s*\\{\\n([\\s\\S]*?)\\n\\}`, "m"));
  return match ? match[1] : null;
}

function parseBruKeyValues(blockText) {
  if (!blockText) return {};
  const result = {};
  for (const rawLine of blockText.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const rawKey = line.slice(0, colonIdx).trim();
    const val = line.slice(colonIdx + 1).trim();
    const disabled = rawKey.startsWith("~");
    const key = disabled ? rawKey.slice(1) : rawKey;
    result[key] = { value: val, disabled };
  }
  return result;
}

function parseBrunoRequest(filePath) {
  const raw = readFileSync(filePath, "utf8");
  const meta = parseBruKeyValues(parseBruBlock(raw, "meta"));
  let method = null;
  let methodBlock = null;
  for (const candidate of ["get", "post", "put", "patch", "delete"]) {
    const block = parseBruBlock(raw, candidate);
    if (block !== null) {
      method = candidate.toUpperCase();
      methodBlock = parseBruKeyValues(block);
      break;
    }
  }
  assert.ok(method && methodBlock, `Unable to parse HTTP block in ${filePath}`);
  const url = methodBlock.url?.value ?? "";
  assert.ok(url.startsWith("{{base_url}}"), `Expected {{base_url}} prefix in ${filePath}`);
  const path = url.slice("{{base_url}}".length);

  const queryBlock = parseBruKeyValues(parseBruBlock(raw, "params:query"));
  const enabledQuery = Object.fromEntries(
    Object.entries(queryBlock)
      .filter(([, entry]) => !entry.disabled)
      .map(([k, entry]) => [k, entry.value])
  );
  const pathBlock = parseBruKeyValues(parseBruBlock(raw, "params:path"));
  const pathParams = Object.fromEntries(
    Object.entries(pathBlock).map(([k, entry]) => [k, entry.value])
  );
  const bearerBlock = parseBruKeyValues(parseBruBlock(raw, "auth:bearer"));
  const postResponseVars = parseBruKeyValues(parseBruBlock(raw, "vars:post-response"));
  const bodyJsonRaw = parseBruBlock(raw, "body:json");
  const body = bodyJsonRaw ? JSON.parse(bodyJsonRaw) : null;

  return {
    name: meta.name?.value ?? "",
    seq: Number(meta.seq?.value ?? "0"),
    method,
    path,
    auth: methodBlock.auth?.value ?? "",
    bearerToken: bearerBlock.token?.value ?? "",
    enabledQuery,
    pathParams,
    postResponseVars,
    body,
    raw,
  };
}

function normalizePostmanRequest(item) {
  const req = item.request;
  const rawUrl = req.url?.raw ?? "";
  const pathOnly = rawUrl.split("?")[0].replace(/^\{\{base_url\}\}/, "");
  const enabledQuery = Object.fromEntries(
    (req.url?.query ?? [])
      .filter((q) => !q.disabled)
      .map((q) => [q.key, String(q.value)])
  );
  const pathParams = Object.fromEntries(
    (req.url?.variable ?? []).map((p) => [p.key, String(p.value)])
  );
  const body = req.body?.raw ? JSON.parse(req.body.raw) : null;
  return {
    name: item.name,
    method: req.method,
    path: pathOnly,
    authType: req.auth?.type ?? "inherit",
    enabledQuery,
    pathParams,
    body,
  };
}

function normalizeInsomniaRequest(req) {
  const pathOnly = (req.url ?? "").replace(/^\{\{\s*_\.base_url\s*\}\}/, "");
  const enabledQuery = Object.fromEntries(
    (req.parameters ?? [])
      .filter((q) => !q.disabled)
      .map((q) => [q.name, String(q.value)])
  );
  const pathParams = Object.fromEntries(
    (req.pathParameters ?? []).map((p) => [p.name, String(p.value)])
  );
  const body = req.body?.text ? JSON.parse(req.body.text) : null;
  return {
    name: req.name,
    method: req.method,
    path: pathOnly,
    auth: req.authentication ?? {},
    enabledQuery,
    pathParams,
    body,
  };
}

describe("collections scenario packs & OpenAPI parity", () => {
  it("passes deterministic generation and verifyCollections parity check", () => {
    const first = buildCollections({ repoRoot: REPO_ROOT });
    const second = buildCollections({ repoRoot: REPO_ROOT });
    assert.deepEqual(
      Object.keys(first.files).sort(),
      Object.keys(second.files).sort(),
      "Generated file list must be deterministic"
    );
    for (const key of Object.keys(first.files)) {
      assert.equal(first.files[key], second.files[key], `Non-deterministic content in ${key}`);
    }

    const result = verifyCollections({ repoRoot: REPO_ROOT });
    assert.equal(result.ok, true, `verifyCollections failed: ${result.errors.join("; ")}`);
    assert.equal(result.operationCount, 38);
    assert.equal(result.scenarioCount, 9);
    assert.equal(result.scenarioRequestCount, 36);
  });

  it("preserves all 6 domain folders and 38 OpenAPI endpoint requests across Postman, Insomnia, and Bruno", () => {
    const postman = JSON.parse(readFileSync(POSTMAN_PATH, "utf8"));
    const postmanDomainFolders = postman.item.filter((f) =>
      DOMAIN_GROUPS.some((g) => g.name === f.name)
    );
    assert.equal(postmanDomainFolders.length, 6);
    const postmanDomainReqs = postmanDomainFolders.flatMap((f) => f.item);
    assert.equal(postmanDomainReqs.length, 38);

    const insomnia = JSON.parse(readFileSync(INSOMNIA_PATH, "utf8"));
    const workspace = insomnia.resources.find((r) => r._type === "workspace");
    const insomniaDomainGroups = insomnia.resources.filter(
      (r) =>
        r._type === "request_group" &&
        r.parentId === workspace._id &&
        DOMAIN_GROUPS.some((g) => g.name === r.name)
    );
    assert.equal(insomniaDomainGroups.length, 6);
    const domainGroupIds = new Set(insomniaDomainGroups.map((g) => g._id));
    const insomniaDomainReqs = insomnia.resources.filter(
      (r) => r._type === "request" && domainGroupIds.has(r.parentId)
    );
    assert.equal(insomniaDomainReqs.length, 38);

    let brunoDomainReqCount = 0;
    for (const group of DOMAIN_GROUPS) {
      const dir = join(BRUNO_ROOT, group.key);
      assert.ok(existsSync(join(dir, "folder.bru")), `Missing ${group.key}/folder.bru`);
      const bruFiles = readdirSync(dir).filter(
        (f) => f.endsWith(".bru") && f !== "folder.bru"
      );
      brunoDomainReqCount += bruFiles.length;
    }
    assert.equal(brunoDomainReqCount, 38);

    // Binary .docx route must send OOXML Accept header across Postman, Insomnia, and Bruno
    const expectedDocxAccept =
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/json";
    const postmanDocx = postmanDomainReqs.find((r) =>
      r.name.includes("Download Curated Contract Template")
    );
    assert.ok(postmanDocx, "Postman missing downloadTemplateDocx request");
    assert.equal(
      postmanDocx.request.header.find((h) => h.key === "Accept")?.value,
      expectedDocxAccept
    );
    const insomniaDocx = insomniaDomainReqs.find((r) =>
      r.name.includes("Download Curated Contract Template")
    );
    assert.ok(insomniaDocx, "Insomnia missing downloadTemplateDocx request");
    assert.equal(
      insomniaDocx.headers.find((h) => h.name === "Accept")?.value,
      expectedDocxAccept
    );
    const brunoDocx = readFileSync(
      join(BRUNO_ROOT, "laws-bitemporal/download-template-docx.bru"),
      "utf8"
    );
    assert.ok(brunoDocx.includes(`Accept: ${expectedDocxAccept}`));
  });

  it("includes all 9 ordered scenario folders and 36 equivalent requests across Postman, Insomnia, and Bruno", () => {
    const postman = JSON.parse(readFileSync(POSTMAN_PATH, "utf8"));
    const postmanScenariosRoot = postman.item.find((f) => f.name === SCENARIOS_GROUP.name);
    assert.ok(postmanScenariosRoot, "Postman collection missing Scenarios folder");
    assert.equal(postmanScenariosRoot.item.length, 9);

    const insomnia = JSON.parse(readFileSync(INSOMNIA_PATH, "utf8"));
    const workspace = insomnia.resources.find((r) => r._type === "workspace");
    const insomniaScenariosRoot = insomnia.resources.find(
      (r) =>
        r._type === "request_group" &&
        r.parentId === workspace._id &&
        r.name === SCENARIOS_GROUP.name
    );
    assert.ok(insomniaScenariosRoot, "Insomnia export missing Scenarios request_group");
    const insomniaScenarioGroups = insomnia.resources
      .filter((r) => r._type === "request_group" && r.parentId === insomniaScenariosRoot._id)
      .sort((a, b) => a.metaSortKey - b.metaSortKey);
    assert.equal(insomniaScenarioGroups.length, 9);

    const brunoScenariosRoot = join(BRUNO_ROOT, SCENARIOS_GROUP.key);
    assert.ok(
      existsSync(join(brunoScenariosRoot, "folder.bru")),
      "Bruno missing scenarios/folder.bru"
    );

    const expectedSequences = [
      {
        label: "Thuế GTGT",
        steps: [
          ["POST", "/search"],
          ["GET", "/as-of"],
          ["POST", "/compare"],
          ["POST", "/citations/verify"],
        ],
      },
      {
        label: "Hóa đơn điện tử",
        steps: [
          ["GET", "/article"],
          ["POST", "/effectiveness"],
          ["POST", "/related"],
          ["POST", "/compliance/obligations"],
        ],
      },
      {
        label: "Lao động & BHXH",
        steps: [
          ["POST", "/search"],
          ["POST", "/wiki/topics"],
          ["POST", "/effectiveness"],
          ["POST", "/citations/verify"],
        ],
      },
      {
        label: "Theo dõi biến động pháp luật",
        steps: [
          ["POST", "/recent-changes"],
          ["POST", "/watch/subscriptions"],
          ["GET", "/watch/subscriptions"],
          ["DELETE", "/watch/subscriptions/:id"],
        ],
      },
      {
        label: "Rủi ro doanh nghiệp & Hóa đơn",
        steps: [
          ["GET", "/entitlements"],
          ["POST", "/risk/lookup"],
          ["POST", "/risk/invoice-check"],
          ["POST", "/risk/watchlist"],
        ],
      },
      {
        label: "Mã HS & Thuế quan FTA",
        steps: [
          ["GET", "/hs-codes"],
          ["GET", "/hs-codes/:code"],
          ["POST", "/hs-codes/calculate"],
          ["POST", "/citations/verify"],
        ],
      },
      {
        label: "Thủ tục hành chính TTHC",
        steps: [
          ["GET", "/procedures"],
          ["GET", "/procedures/:codeOrSlug"],
          ["POST", "/effectiveness"],
          ["POST", "/citations/verify"],
        ],
      },
      {
        label: "Bất động sản & Thanh toán AML",
        steps: [
          ["POST", "/citations/verify"],
          ["POST", "/effectiveness"],
          ["POST", "/compliance/impact"],
          ["POST", "/risk/lookup"],
        ],
      },
      {
        label: "Y tế/Mỹ phẩm & Thuế TMĐT",
        steps: [
          ["GET", "/procedures/:codeOrSlug"],
          ["GET", "/hs-codes/:code"],
          ["POST", "/citations/verify"],
          ["POST", "/risk/invoice-check"],
        ],
      },
    ];

    SCENARIO_PACKS.forEach((pack, sIdx) => {
      const expected = expectedSequences[sIdx];
      assert.ok(
        pack.name.includes(expected.label),
        `Scenario ${sIdx + 1} title should include '${expected.label}'`
      );

      // Postman folder
      const pmFolder = postmanScenariosRoot.item[sIdx];
      assert.equal(pmFolder.name, pack.name);
      assert.equal(pmFolder.item.length, 4);

      // Insomnia folder
      const insGroup = insomniaScenarioGroups[sIdx];
      assert.equal(insGroup.name, pack.name);
      const insReqs = insomnia.resources
        .filter((r) => r._type === "request" && r.parentId === insGroup._id)
        .sort((a, b) => a.metaSortKey - b.metaSortKey);
      assert.equal(insReqs.length, 4);

      // Bruno folder
      const brunoDir = join(brunoScenariosRoot, pack.dirSlug);
      const brunoFolderMeta = parseBruKeyValues(
        parseBruBlock(readFileSync(join(brunoDir, "folder.bru"), "utf8"), "meta")
      );
      assert.equal(brunoFolderMeta.name?.value, pack.name);
      assert.equal(Number(brunoFolderMeta.seq?.value), sIdx + 1);

      pack.steps.forEach((stepDef, stepIdx) => {
        const [expectedMethod, expectedPath] = expected.steps[stepIdx];
        const pmStep = normalizePostmanRequest(pmFolder.item[stepIdx]);
        const insStep = normalizeInsomniaRequest(insReqs[stepIdx]);
        const bruStep = parseBrunoRequest(join(brunoDir, `${stepDef.slug}.bru`));

        // Endpoint sequence & naming match across all 3 clients
        for (const clientStep of [pmStep, insStep, bruStep]) {
          assert.equal(clientStep.name, stepDef.displayName);
          assert.equal(clientStep.method, expectedMethod);
          assert.equal(clientStep.path, expectedPath);
        }

        // Auth checks
        assert.notEqual(pmStep.authType, "noauth");
        assert.deepEqual(insStep.auth, { type: "bearer", token: "{{ _.api_key }}" });
        assert.equal(bruStep.auth, "bearer");
        assert.equal(bruStep.bearerToken, "{{api_key}}");

        // Sequence order in Bruno
        assert.equal(bruStep.seq, stepIdx + 1);

        // Cross-client parity for query, path, and JSON body
        assert.deepEqual(pmStep.enabledQuery, insStep.enabledQuery);
        assert.deepEqual(pmStep.enabledQuery, bruStep.enabledQuery);
        if (stepDef.pathOverrides?.id && typeof stepDef.pathOverrides.id === "object") {
          assert.equal(pmStep.pathParams.id, stepDef.pathOverrides.id.postman);
          assert.equal(insStep.pathParams.id, stepDef.pathOverrides.id.insomnia);
          assert.equal(bruStep.pathParams.id, stepDef.pathOverrides.id.bruno);
        } else {
          assert.deepEqual(pmStep.pathParams, insStep.pathParams);
          assert.deepEqual(pmStep.pathParams, bruStep.pathParams);
        }
        assert.deepEqual(pmStep.body, insStep.body);
        assert.deepEqual(pmStep.body, bruStep.body);
      });
    });

    // Domain-specific workflow assertions (using Postman parsed payloads; cross-client parity already proven)
    const [s1, s2, s3, s4, _s5, s6, s7, s8, s9] = postmanScenariosRoot.item.map((folder) =>
      folder.item.map(normalizePostmanRequest)
    );

    // Scenario 1: VAT & Tax Rate Transitions 2025 -> 2026
    assert.deepEqual(s1[0].body.domains, ["tax"]);
    assert.match(s1[0].body.as_of_date, ISO_DATE_RE);
    assert.equal(CANONICAL_URI_RE.test(s1[1].enabledQuery.doc_uri), true);
    assert.equal(s1[1].enabledQuery.doc_uri, "vn/luat/2024/48-2024-qh15");
    assert.equal(s1[1].enabledQuery.as_of_date, "2026-01-01");
    assert.equal(CANONICAL_URI_RE.test(s1[2].body.node_uri), true);
    assert.equal(s1[2].body.date_a, "2025-01-01");
    assert.equal(s1[2].body.date_b, "2026-01-01");
    assert.equal(s1[3].body.cited_doc_number, "48/2024/QH15");
    assert.equal(s1[3].body.as_of_date, "2026-01-01");

    // Scenario 2: E-Invoice & Accounting Compliance
    assert.equal(s2[0].enabledQuery.node_uri, "vn/nd/2020/123-nd-cp/art-10/cl-2");
    assert.equal(CANONICAL_URI_RE.test(s2[0].enabledQuery.node_uri), true);
    assert.equal(s2[1].body.doc_uri_or_node_uri, "vn/nd/2020/123-nd-cp/art-10/cl-2");
    assert.equal(s2[2].body.doc_uri, "vn/nd/2020/123-nd-cp");
    assert.equal(CANONICAL_URI_RE.test(s2[2].body.doc_uri), true);
    assert.equal(s2[3].body.entity_profile.entity_type, "sme");
    assert.match(s2[3].body.period_ym, /^[0-9]{4}-(0[1-9]|1[0-2])$/);

    // Scenario 3: Labor & Social Insurance HR Check
    assert.deepEqual(s3[0].body.domains, ["labor", "social_insurance"]);
    assert.ok(s3[1].body.slug_or_query.length > 0);
    assert.equal(CANONICAL_URI_RE.test(s3[2].body.doc_uri_or_node_uri), true);
    assert.equal(s3[2].body.doc_uri_or_node_uri, "vn/luat/2024/41-2024-qh15/art-2");
    assert.equal(s3[3].body.cited_doc_number, "41/2024/QH15");

    // Scenario 4: Legal Watch & Change Monitoring
    assert.match(s4[0].body.since_date, ISO_DATE_RE);
    assert.equal(s4[1].body.webhook_url, "https://example.com/webhooks/dos-law");
    assert.equal("tenant_org_id" in s4[1].body, false);
    assert.ok(Array.isArray(s4[1].body.doc_uris) && s4[1].body.doc_uris.length > 0);
    for (const uri of s4[1].body.doc_uris) {
      assert.equal(CANONICAL_URI_RE.test(uri), true);
    }
    assert.equal(s4[2].method, "GET");
    assert.equal(s4[2].path, "/watch/subscriptions");
    assert.equal(s4[3].pathParams.id, "{{watch_subscription_id}}");

    // Scenario 6: Import/Export HS Code & FTA Tariff Comparison
    assert.equal(s6[0].enabledQuery.q, "cà phê");
    assert.equal(s6[0].enabledQuery.chapter, "09");
    assert.equal(s6[0].enabledQuery.level, "8");
    assert.equal(s6[0].enabledQuery.as_of, "2026-01-01");
    assert.equal(s6[1].pathParams.code, "09012110");
    assert.equal(s6[1].enabledQuery.as_of, "2026-01-01");
    assert.equal(s6[2].body.hs_code, "09012110");
    assert.equal(s6[2].body.cif_value, 10000);
    assert.equal(s6[2].body.currency, "USD");
    assert.equal(s6[2].body.exchange_rate_vnd, 25500);
    assert.equal(s6[2].body.regime, "EVFTA");
    assert.equal(s6[2].body.as_of, "2026-01-01");
    assert.equal(s6[3].body.cited_doc_number, "26/2023/NĐ-CP");
    assert.equal(s6[3].body.as_of_date, "2026-01-01");

    // Scenario 7: Administrative Procedures & Legal-Basis Drift Audit (TTHC)
    assert.equal(s7[0].enabledQuery.q, "đăng ký doanh nghiệp");
    assert.equal(s7[0].enabledQuery.level, "province");
    assert.equal(s7[0].enabledQuery.page, "1");
    assert.equal(s7[0].enabledQuery.page_size, "10");
    assert.equal(s7[1].pathParams.codeOrSlug, "1.000123");
    assert.equal(s7[1].enabledQuery.as_of_date, "2026-01-01");
    assert.equal(CANONICAL_URI_RE.test(s7[2].body.doc_uri_or_node_uri), true);
    assert.equal(s7[2].body.doc_uri_or_node_uri, "vn/luat/2020/59-2020-qh14");
    assert.equal(s7[2].body.as_of_date, "2026-01-01");
    assert.equal(s7[3].body.cited_doc_number, "59/2020/QH14");
    assert.equal(s7[3].body.cited_article, "Điều 26");
    assert.equal(s7[3].body.as_of_date, "2026-01-01");

    // Scenario 8: Vietnam Real Estate (31/2024/QH15 & 29/2023/QH15) & FinTech/AML (14/2022/QH15 & 52/2024/NĐ-CP)
    assert.equal(s8[0].body.cited_doc_number, "29/2023/QH15");
    assert.equal(s8[0].body.cited_article, "Điều 23");
    assert.equal(s8[0].body.as_of_date, "2026-07-01");
    assert.equal(CANONICAL_URI_RE.test(s8[1].body.doc_uri_or_node_uri), true);
    assert.equal(s8[1].body.doc_uri_or_node_uri, "vn/luat/2024/31-2024-qh15");
    assert.equal(s8[1].body.as_of_date, "2026-07-01");
    assert.equal(CANONICAL_URI_RE.test(s8[2].body.doc_uri), true);
    assert.equal(s8[2].body.doc_uri, "vn/nd/2024/52-nd-cp");
    assert.match(s8[2].body.date_a, ISO_DATE_RE);
    assert.match(s8[2].body.date_b, ISO_DATE_RE);
    assert.ok(s8[2].body.date_a <= s8[2].body.date_b, "Scenario 8 impact date_a must be <= date_b");
    assert.equal(s8[2].body.entity_profile.entity_type, "jsc");
    assert.equal("tenant_org_id" in s8[2].body, false);
    assert.equal(s8[3].method, "POST");
    assert.equal(s8[3].path, "/risk/lookup");
    assert.match(s8[3].body.tax_code, /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/);

    // Scenario 9: Vietnam Healthcare/Cosmetics DVCQG (06/2011, 15/2018, 98/2021) & E-Commerce Tax (252/2026/NĐ-CP on 2026-07-01, replacing < 2026-07-01 117/2025/NĐ-CP)
    assert.equal(s9[0].pathParams.codeOrSlug, "2.002043");
    assert.equal(s9[0].enabledQuery.as_of_date, "2026-07-01");
    assert.equal(s9[1].pathParams.code, "33049930");
    assert.equal(s9[1].enabledQuery.as_of, "2026-07-01");
    assert.equal(s9[2].body.cited_doc_number, "252/2026/NĐ-CP");
    assert.equal(s9[2].body.cited_article, "Điều 44");
    assert.equal(s9[2].body.as_of_date, "2026-07-01");
    assert.ok(
      s9[2].body.claim_text.includes("252/2026/NĐ-CP") &&
        s9[2].body.claim_text.includes("117/2025/NĐ-CP"),
      "Scenario 9 Step 3 claim_text must cite operative 252/2026/NĐ-CP and note historical 117/2025/NĐ-CP"
    );
    assert.equal(s9[3].method, "POST");
    assert.equal(s9[3].path, "/risk/invoice-check");
    assert.match(s9[3].body.tax_code, /^(?:\d{10}|\d{10}-\d{3}|\d{12})$/);
    assert.equal(s9[3].body.invoice_date, "2026-07-01");
    assert.equal(s9[3].body.invoice_amount_vnd, 12000000);
    assert.equal(s9[3].body.invoice_type, "vat_einvoice");

    // Preserve exact non-swapped #545 DVCQG codes in Scenario 9 descriptions across all 3 formats
    const pmS9Desc = postmanScenariosRoot.item[8].description;
    const insS9Desc = insomniaScenarioGroups[8].description;
    const bruS9Step1 = readFileSync(
      join(brunoScenariosRoot, "09-healthcare-ecommerce-tax/01-get-dvcqg-procedure-detail.bru"),
      "utf8"
    );
    for (const desc of [pmS9Desc, insS9Desc, bruS9Step1]) {
      assert.ok(desc.includes("2.002043"), "Scenario 9 missing canonical DVCQG code 2.002043");
      assert.ok(desc.includes("1.001193"), "Scenario 9 missing canonical DVCQG code 1.001193");
      assert.ok(desc.includes("1.004602"), "Scenario 9 missing canonical DVCQG code 1.004602");
      assert.equal(
        /\b1\.007410\b|\b1\.004912\b/.test(desc),
        false,
        "Scenario 9 must not reference obsolete/mismatched DVCQG codes"
      );
    }

    // Verify Scenario 4 subscription_id variable chaining & default UUID across all 3 clients
    const pmVars = Object.fromEntries(postman.variable.map((v) => [v.key, v.value]));
    assert.match(pmVars.watch_subscription_id, UUID_RE);
    const pmSubscribeItem = postmanScenariosRoot.item[3].item[1];
    assert.equal(pmSubscribeItem.event?.[0]?.listen, "test");
    assert.ok(
      pmSubscribeItem.event[0].script.exec.join("\n").includes("watch_subscription_id")
    );

    const insBaseEnv = insomnia.resources.find((r) => r._type === "environment");
    assert.match(insBaseEnv.data.watch_subscription_id, UUID_RE);

    const bruEnvVars = parseBruKeyValues(
      parseBruBlock(readFileSync(join(BRUNO_ROOT, "environments/production.bru"), "utf8"), "vars")
    );
    assert.match(bruEnvVars.watch_subscription_id?.value ?? "", UUID_RE);
    const bruSubscribeStep = parseBrunoRequest(
      join(brunoScenariosRoot, "04-legal-watch-monitoring/02-subscribe-legal-watch.bru")
    );
    assert.ok(
      bruSubscribeStep.postResponseVars.watch_subscription_id?.value.includes("subscription_id")
    );
  });

  it("enforces zero retired law.dos.ai hostnames, zero hardcoded secrets, and zero tenant_org_id across collections/", () => {
    const allFiles = walkFiles(join(REPO_ROOT, "collections"));
    assert.ok(allFiles.length >= 52, `Expected >= 52 files in collections/, found ${allFiles.length}`);

    for (const absPath of allFiles) {
      const rel = relative(REPO_ROOT, absPath).replace(/\\/g, "/");
      const content = readFileSync(absPath, "utf8");
      assert.equal(
        RETIRED_HOST_RE.test(content),
        false,
        `Retired hostname law.dos.ai found in ${rel}`
      );
      assert.equal(
        HARDCODED_SECRET_RE.test(content),
        false,
        `Potential hardcoded dos_sk_ secret found in ${rel}`
      );
      if (rel.endsWith(".bru") && !rel.endsWith("/folder.bru") && !rel.includes("/environments/")) {
        const bruReq = parseBrunoRequest(absPath);
        if (bruReq.body) {
          assert.equal(hasNestedKey(bruReq.body, "tenant_org_id"), false);
        }
      }
    }

    // Verify zero tenant_org_id (including nested keys) in JSON bodies across Postman and Insomnia
    const postman = JSON.parse(readFileSync(POSTMAN_PATH, "utf8"));
    const collectPostmanRequests = (items) =>
      items.flatMap((entry) =>
        Array.isArray(entry.item) ? collectPostmanRequests(entry.item) : [entry]
      );
    for (const reqItem of collectPostmanRequests(postman.item)) {
      if (reqItem.request?.body?.raw) {
        const parsed = JSON.parse(reqItem.request.body.raw);
        assert.equal(hasNestedKey(parsed, "tenant_org_id"), false);
      }
    }

    const insomnia = JSON.parse(readFileSync(INSOMNIA_PATH, "utf8"));
    for (const res of insomnia.resources.filter((r) => r._type === "request")) {
      if (res.body?.text) {
        const parsed = JSON.parse(res.body.text);
        assert.equal(hasNestedKey(parsed, "tenant_org_id"), false);
      }
    }
  });

  it("documents all 9 scenario packs in bilingual collections/README*.md with preserved language switchers", () => {
    const enDoc = readFileSync(join(REPO_ROOT, "collections/README.md"), "utf8");
    const viDoc = readFileSync(join(REPO_ROOT, "collections/README.vi.md"), "utf8");

    assert.ok(enDoc.includes("./README.vi.md"), "collections/README.md missing VI switcher");
    assert.ok(viDoc.includes("./README.md"), "collections/README.vi.md missing EN switcher");

    for (const doc of [enDoc, viDoc]) {
      assert.ok(doc.includes("node scripts/generate-collections.mjs --check"));
      for (const marker of [
        "Thuế GTGT",
        "Hóa đơn điện tử",
        "Lao động & BHXH",
        "Theo dõi biến động pháp luật",
        "https://example.com/webhooks/dos-law",
        "Thủ tục hành chính TTHC",
        "https://dichvucong.gov.vn/",
        "Bất động sản & Thanh toán AML",
        "31/2024/QH15",
        "29/2023/QH15",
        "14/2022/QH15",
        "52/2024/NĐ-CP",
        "Y tế/Mỹ phẩm & Thuế TMĐT",
        "06/2011/TT-BYT",
        "15/2018/NĐ-CP",
        "98/2021/NĐ-CP",
        "252/2026/NĐ-CP",
        "122/2025/QH15",
        "248/2026/NĐ-CP",
        "2027-06-30",
        "117/2025/NĐ-CP",
        "2.002043",
        "1.001193",
        "1.004602",
        "33049930",
      ]) {
        assert.ok(doc.includes(marker), `README missing scenario marker '${marker}'`);
      }
    }
  });
});
