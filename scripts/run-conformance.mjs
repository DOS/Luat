#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const {
  CANONICAL_VIETNAM_PROVINCE_CODES,
  parseSimpleYaml,
} = await import(join(ROOT, "scripts/build-docs-site.mjs"));

const {
  runRenderScoreboard,
  validateBenchmarkReport,
} = await import(join(ROOT, "scripts/render-scoreboard.mjs"));

const tsSdk = await import(join(ROOT, "sdks/typescript/dist/index.js"));
const {
  DosLawClient,
  assertValidWebhookSignature,
  DosLawMcpClient,
  getLawToolDefinitions,
  isValidCanonicalUri,
  isValidDocumentUri,
  MCP_PROTOCOL_VERSION,
  parseCanonicalUri,
  signWebhookPayload,
  verifyWebhookSignature,
} = tsSdk;

const { createWebhookHandler } = await import(
  join(ROOT, "examples/typescript/webhook-receiver.ts")
);
const { runOpenAiLawAgent } = await import(
  join(ROOT, "examples/typescript/agent-openai.ts")
);
const { runClaudeLawAgent } = await import(
  join(ROOT, "examples/typescript/agent-claude.ts")
);
const { runGeminiLawAgent } = await import(
  join(ROOT, "examples/typescript/agent-gemini.ts")
);

const errors = [];
function assert(condition, message) {
  if (!condition) {
    errors.push(message);
  }
}

function readJson(relPath) {
  return JSON.parse(readFileSync(join(ROOT, relPath), "utf8"));
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const SHARED_URI_VECTORS = [
  {
    uri: "vn/luat/2019/38-2019-qh14",
    validCanonical: true,
    validDocument: true,
    expectedCountry: "vn",
    expectedDocType: "luat",
    expectedYear: 2019,
    expectedNormalizedNumber: "38-2019-qh14",
    expectedDocURI: "vn/luat/2019/38-2019-qh14",
    expectedNodeType: "document",
    expectedSegments: [],
  },
  {
    uri: "vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a",
    validCanonical: true,
    validDocument: false,
    expectedCountry: "vn",
    expectedDocType: "nd",
    expectedYear: 2020,
    expectedNormalizedNumber: "123-nd-cp",
    expectedDocURI: "vn/nd/2020/123-nd-cp",
    expectedNodeType: "point",
    expectedSegments: [
      { prefix: "art", id: "10" },
      { prefix: "cl", id: "2" },
      { prefix: "pt", id: "a" },
    ],
  },
  {
    uri: "vn/nd/2020/123-nd-cp/part-1/ch-2/sec-1/art-15",
    validCanonical: true,
    validDocument: false,
    expectedCountry: "vn",
    expectedDocType: "nd",
    expectedYear: 2020,
    expectedNormalizedNumber: "123-nd-cp",
    expectedDocURI: "vn/nd/2020/123-nd-cp",
    expectedNodeType: "article",
    expectedSegments: [
      { prefix: "part", id: "1" },
      { prefix: "ch", id: "2" },
      { prefix: "sec", id: "1" },
      { prefix: "art", id: "15" },
    ],
  },
  {
    uri: "vn/tt/2021/78-2021-tt-btc/app-1",
    validCanonical: true,
    validDocument: false,
    expectedCountry: "vn",
    expectedDocType: "tt",
    expectedYear: 2021,
    expectedNormalizedNumber: "78-2021-tt-btc",
    expectedDocURI: "vn/tt/2021/78-2021-tt-btc",
    expectedNodeType: "appendix",
    expectedSegments: [{ prefix: "app", id: "1" }],
  },
  {
    uri: "vn/luat/2019/38-2019-qh14/art-10a/cl-2",
    validCanonical: true,
    validDocument: false,
    expectedCountry: "vn",
    expectedDocType: "luat",
    expectedYear: 2019,
    expectedNormalizedNumber: "38-2019-qh14",
    expectedDocURI: "vn/luat/2019/38-2019-qh14",
    expectedNodeType: "clause",
    expectedSegments: [
      { prefix: "art", id: "10a" },
      { prefix: "cl", id: "2" },
    ],
  },
  {
    uri: "vn/nq/2025/01-2025-nq-hdnd",
    validCanonical: true,
    validDocument: true,
    expectedCountry: "vn",
    expectedDocType: "nq",
    expectedYear: 2025,
    expectedNormalizedNumber: "01-2025-nq-hdnd",
    expectedDocURI: "vn/nq/2025/01-2025-nq-hdnd",
    expectedNodeType: "document",
    expectedSegments: [],
  },
  {
    uri: "vn/hp/2013/hien-phap-2013",
    validCanonical: true,
    validDocument: true,
    expectedCountry: "vn",
    expectedDocType: "hp",
    expectedYear: 2013,
    expectedNormalizedNumber: "hien-phap-2013",
    expectedDocURI: "vn/hp/2013/hien-phap-2013",
    expectedNodeType: "document",
    expectedSegments: [],
  },
  { uri: "", validCanonical: false, validDocument: false },
  { uri: "vn/nd", validCanonical: false, validDocument: false },
  { uri: "us/nd/2020/123-nd-cp", validCanonical: false, validDocument: false },
  { uri: "vn/unknown/2020/123-nd-cp", validCanonical: false, validDocument: false },
  { uri: "vn/nd/1899/123-nd-cp", validCanonical: false, validDocument: false },
  { uri: "vn/nd/2200/123-nd-cp", validCanonical: false, validDocument: false },
  { uri: "vn/ND/2020/123-nd-cp", validCanonical: false, validDocument: false },
  { uri: "vn/nd/2020/123-nd-cp/cl-2/art-10", validCanonical: false, validDocument: false },
  { uri: "vn/nd/2020/123-nd-cp/part-1/app-1", validCanonical: false, validDocument: false },
  { uri: "vn/nd/2020/123-nd-cp/art-1/art-2", validCanonical: false, validDocument: false },
  { uri: " vn/nd/2020/123-nd-cp", validCanonical: false, validDocument: false },
  { uri: "vn/nd/2020/../123-nd-cp", validCanonical: false, validDocument: false },
  { uri: "vn/nd/2020//123-nd-cp", validCanonical: false, validDocument: false },
  { uri: "vn/nd/2020\\123-nd-cp", validCanonical: false, validDocument: false },
  { uri: `vn/nd/2020/${"a".repeat(65)}`, validCanonical: false, validDocument: false },
  { uri: `vn/nd/2020/123-nd-cp/art-${"a".repeat(250)}`, validCanonical: false, validDocument: false },
];

const goBin = process.env.GO_BIN || "go";
const phpBin = process.env.PHP_BIN || "php";
const dotnetBin = process.env.DOTNET_BIN || "dotnet";
const javacBin = process.env.JAVAC_BIN || "javac";
const javaBin = process.env.JAVA_BIN || "java";
const cargoBin = process.env.CARGO_BIN || "cargo";

function resolveRubyBin() {
  const candidates = [
    process.env.RUBY_BIN,
    "ruby",
    "/opt/homebrew/opt/ruby/bin/ruby",
    "/usr/local/opt/ruby/bin/ruby",
  ].filter(Boolean);
  for (const bin of candidates) {
    const res = spawnSync(bin, ["-e", "puts RUBY_VERSION"], { encoding: "utf8" });
    if (res.status !== 0) continue;
    const parts = res.stdout
      .trim()
      .split(".")
      .map((n) => Number.parseInt(n, 10));
    if (parts.length >= 2 && (parts[0] > 3 || (parts[0] === 3 && parts[1] >= 2))) {
      return bin;
    }
  }
  return null;
}

const rubyBin = resolveRubyBin();

function buildGoConformanceRunner() {
  const tmpDir = mkdtempSync(join(tmpdir(), "luat-go-conformance-"));
  const binPath = join(
    tmpDir,
    process.platform === "win32" ? "conformance.exe" : "conformance"
  );
  const res = spawnSync(
    goBin,
    ["build", "-o", binPath, "./cmd/conformance"],
    {
      cwd: join(ROOT, "sdks/go"),
      encoding: "utf8",
      env: process.env,
    }
  );
  if (res.status !== 0) {
    const detail = res.error?.message || res.stderr || res.stdout;
    assert(
      false,
      `Go conformance runner build failed (exit ${res.status}): ${detail}`
    );
    return { tmpDir, binPath: null };
  }
  return { tmpDir, binPath };
}

function buildDotnetConformanceRunner() {
  const tmpDir = mkdtempSync(join(tmpdir(), "luat-dotnet-conformance-"));
  const res = spawnSync(
    dotnetBin,
    [
      "build",
      "tests/Dos.Law.Conformance/Dos.Law.Conformance.csproj",
      "-o",
      tmpDir,
      "--nologo",
    ],
    {
      cwd: join(ROOT, "sdks/dotnet"),
      encoding: "utf8",
      env: process.env,
    }
  );
  if (res.status !== 0) {
    const detail = res.error?.message || res.stderr || res.stdout;
    assert(
      false,
      `.NET conformance runner build failed (exit ${res.status}): ${detail}`
    );
    return { tmpDir, dllPath: null };
  }
  return { tmpDir, dllPath: join(tmpDir, "Dos.Law.Conformance.dll") };
}

function collectJavaFiles(rootDir) {
  const files = [];
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    const fullPath = join(rootDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectJavaFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".java")) {
      files.push(fullPath);
    }
  }
  return files;
}

function buildJavaConformanceRunner() {
  const tmpDir = mkdtempSync(join(tmpdir(), "luat-java-conformance-"));
  const javaSdkRoot = join(ROOT, "sdks/java");
  const javaSources = [
    ...collectJavaFiles(join(javaSdkRoot, "src/main/java")),
    ...collectJavaFiles(join(javaSdkRoot, "src/conformance/java")),
  ];
  const res = spawnSync(
    javacBin,
    ["--release", "17", "-Xlint:all", "-Werror", "-d", tmpDir, ...javaSources],
    {
      cwd: javaSdkRoot,
      encoding: "utf8",
      env: process.env,
    }
  );
  if (res.status !== 0) {
    const detail = res.error?.message || res.stderr || res.stdout;
    assert(
      false,
      `Java conformance runner build failed (exit ${res.status}): ${detail}`
    );
    return { tmpDir, classesDir: null };
  }
  return { tmpDir, classesDir: tmpDir };
}

function buildRustConformanceRunner() {
  const tmpDir = mkdtempSync(join(tmpdir(), "luat-rust-conformance-"));
  const res = spawnSync(
    cargoBin,
    ["build", "--bin", "conformance", "--target-dir", tmpDir],
    {
      cwd: join(ROOT, "sdks/rust"),
      encoding: "utf8",
      env: process.env,
    }
  );
  if (res.status !== 0) {
    const detail = res.error?.message || res.stderr || res.stdout;
    assert(
      false,
      `Rust conformance runner build failed (exit ${res.status}): ${detail}`
    );
    return { tmpDir, binPath: null };
  }
  return {
    tmpDir,
    binPath: join(
      tmpDir,
      "debug",
      process.platform === "win32" ? "conformance.exe" : "conformance"
    ),
  };
}

async function runConformanceProcess(
  { label, command, baseArgs = [], cwd, unavailableMessage },
  mode,
  payload
) {
  if (!command) {
    return {
      ok: false,
      errors: [unavailableMessage || `${label} conformance runner is unavailable`],
    };
  }
  const proc = await new Promise((resolveProc) => {
    const child = spawn(command, [...baseArgs, "--mode", mode], {
      cwd,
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
    child.on("error", (err) => {
      resolveProc({ status: 1, stdout, stderr: `${stderr}\n${err.message}` });
    });
    child.on("close", (status) => {
      resolveProc({ status, stdout, stderr });
    });
    child.stdin.on("error", () => {});
    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });

  if (proc.stdout.trim()) {
    try {
      const parsed = JSON.parse(proc.stdout.trim());
      if (proc.status !== 0 && parsed.ok !== false) {
        parsed.ok = false;
      }
      if (
        proc.status !== 0 &&
        (!Array.isArray(parsed.errors) || parsed.errors.length === 0)
      ) {
        parsed.errors = [proc.stderr.trim() || `${label} conformance exited ${proc.status}`];
      }
      return parsed;
    } catch {
      // fall through to structured error
    }
  }
  return {
    ok: false,
    errors: [
      `${label} conformance (${mode}) failed (exit ${proc.status}): ${proc.stderr || proc.stdout}`,
    ],
  };
}

// 1. Validate minimal and enriched EvidencePack fixtures + BrowseCatalog fixture + LawErrorCode
const epSchema = readJson("specs/evidence-pack.schema.json");
assert(
  Array.isArray(epSchema.$defs?.LawErrorCode?.enum) &&
    epSchema.$defs.LawErrorCode.enum.length === 13 &&
    epSchema.$defs.LawErrorCode.enum.includes("AI_DISABLED"),
  "specs/evidence-pack.schema.json LawErrorCode must define all 13 codes including AI_DISABLED"
);
assert(
  JSON.stringify(epSchema.$defs?.DocumentJurisdictionScope?.enum) ===
    JSON.stringify(["central", "provincial"]),
  "specs/evidence-pack.schema.json DocumentJurisdictionScope must be ['central', 'provincial']"
);
assert(
  JSON.stringify(epSchema.$defs?.VietnamProvinceCode?.enum) ===
    JSON.stringify(CANONICAL_VIETNAM_PROVINCE_CODES),
  "specs/evidence-pack.schema.json VietnamProvinceCode must define all 64 canonical slugs"
);
const validDocumentScopes = new Set(epSchema.$defs.DocumentJurisdictionScope.enum);
const validProvinceCodes = new Set(epSchema.$defs.VietnamProvinceCode.enum);

function assertOptionalJurisdictionFields(item, context) {
  if (item.jurisdiction_scope !== undefined) {
    assert(
      validDocumentScopes.has(item.jurisdiction_scope),
      `Invalid jurisdiction_scope in ${context}: ${item.jurisdiction_scope}`
    );
  }
  if (item.province_code !== undefined && item.province_code !== null) {
    assert(
      validProvinceCodes.has(item.province_code),
      `Invalid province_code in ${context}: ${item.province_code}`
    );
  }
  if (item.province_name !== undefined && item.province_name !== null) {
    assert(
      typeof item.province_name === "string" && item.province_name.length >= 1,
      `Invalid province_name in ${context}: ${JSON.stringify(item.province_name)}`
    );
  }
}
const epFixtures = [
  {
    name: "evidence-pack.valid.json",
    data: readJson("tests/conformance/fixtures/evidence-pack.valid.json"),
  },
  {
    name: "evidence-pack.enriched.valid.json",
    data: readJson("tests/conformance/fixtures/evidence-pack.enriched.valid.json"),
  },
];

const allowedEvidenceKeys = new Set(Object.keys(epSchema.$defs.EvidenceItem.properties));
const allowedHighlightKeys = new Set(Object.keys(epSchema.$defs.ExcerptHighlight.properties));

for (const { name, data: epFixture } of epFixtures) {
  for (const req of epSchema.required) {
    assert(req in epFixture, `${name} missing required field: ${req}`);
  }
  for (const key of Object.keys(epFixture)) {
    assert(key in epSchema.properties, `${name} has unexpected field: ${key}`);
  }
  assert(
    ISO_DATE_RE.test(epFixture.query_as_of_date),
    `${name} query_as_of_date must be YYYY-MM-DD`
  );
  assert(
    epSchema.properties.answer_mode.enum.includes(epFixture.answer_mode),
    `${name} answer_mode invalid`
  );
  assert(
    epSchema.properties.confidence.enum.includes(epFixture.confidence),
    `${name} confidence invalid`
  );
  assert(
    epFixture.evidence.length > 0,
    `${name} must include at least one evidence item`
  );
  for (const item of epFixture.evidence) {
    for (const req of epSchema.$defs.EvidenceItem.required) {
      assert(req in item, `${name} EvidenceItem missing required field: ${req}`);
    }
    for (const key of Object.keys(item)) {
      assert(allowedEvidenceKeys.has(key), `${name} EvidenceItem unexpected field: ${key}`);
    }
    assert(
      isValidCanonicalUri(item.node_uri),
      `Invalid node_uri in ${name}: ${item.node_uri}`
    );
    assert(UUID_RE.test(item.version_id), `Invalid version_id UUID in ${name}: ${item.version_id}`);
    assert(
      epSchema.$defs.EvidenceItem.properties.quality_tier.enum.includes(item.quality_tier),
      `Invalid quality_tier in ${name}: ${item.quality_tier}`
    );
    assert(
      epSchema.$defs.EvidenceItem.properties.effectiveness_at_date.enum.includes(
        item.effectiveness_at_date
      ),
      `Invalid effectiveness_at_date in ${name}: ${item.effectiveness_at_date}`
    );
    assert(
      Array.isArray(item.valid_range) &&
        item.valid_range.length === 2 &&
        ISO_DATE_RE.test(item.valid_range[0]) &&
        (item.valid_range[1] === null || ISO_DATE_RE.test(item.valid_range[1])),
      `Invalid valid_range in ${name}`
    );
    if (item.issued_date !== undefined && item.issued_date !== null) {
      assert(ISO_DATE_RE.test(item.issued_date), `Invalid issued_date in ${name}`);
    }
    if (item.effective_date !== undefined && item.effective_date !== null) {
      assert(ISO_DATE_RE.test(item.effective_date), `Invalid effective_date in ${name}`);
    }
    if (item.domains !== undefined) {
      assert(
        Array.isArray(item.domains) &&
          item.domains.every((d) => typeof d === "string" && d.length > 0),
        `Invalid domains in ${name}`
      );
    }
    if (item.highlights !== undefined) {
      assert(Array.isArray(item.highlights), `highlights must be array in ${name}`);
      for (const hl of item.highlights) {
        for (const key of Object.keys(hl)) {
          assert(allowedHighlightKeys.has(key), `Unexpected highlight key in ${name}: ${key}`);
        }
        assert(
          Number.isInteger(hl.start) &&
            hl.start >= 0 &&
            Number.isInteger(hl.end) &&
            hl.end >= 1 &&
            hl.end > hl.start,
          `Invalid ExcerptHighlight span in ${name}: ${JSON.stringify(hl)}`
        );
      }
    }
    assertOptionalJurisdictionFields(item, name);
    for (const mod of item.related_modifications) {
      assert(
        epSchema.$defs.RelatedModificationType.enum.includes(mod.relation_type),
        `Invalid related_modification relation_type: ${mod.relation_type}`
      );
      if (mod.target_uri !== undefined) {
        assert(
          isValidCanonicalUri(mod.target_uri),
          `Invalid target_uri: ${mod.target_uri}`
        );
      }
    }
  }
  for (const wiki of epFixture.wiki_context) {
    assert(UUID_RE.test(wiki.page_id), "WikiContextItem page_id must be UUID");
    assert(
      typeof wiki.summary_excerpt === "string" && wiki.summary_excerpt.length > 0,
      "WikiContextItem summary_excerpt required"
    );
    assert(
      Array.isArray(wiki.source_version_ids) &&
        wiki.source_version_ids.length >= 1 &&
        wiki.source_version_ids.every((id) => UUID_RE.test(id)),
      "WikiContextItem source_version_ids must be non-empty UUID[]"
    );
  }
}

assert(
  epFixtures[1].data.evidence.some((i) => i.jurisdiction_scope === "central" && i.province_code === null) &&
    epFixtures[1].data.evidence.some(
      (i) => i.jurisdiction_scope === "provincial" && i.province_code === "ha-noi" && Boolean(i.province_name)
    ),
  "evidence-pack.enriched.valid.json must cover both central and provincial items"
);

{
  const catalogFixture = readJson("tests/conformance/fixtures/browse-catalog.valid.json");
  const canonicalDocTypes = new Set([
    "hp", "bl", "luat", "nq", "pl", "l", "nd", "qd",
    "tt", "ttlt", "ct", "vbhn", "cv", "tb", "khac",
  ]);
  assert(
    Array.isArray(catalogFixture.items) && catalogFixture.items.length >= 2,
    "browse-catalog.valid.json must contain items"
  );
  for (const item of catalogFixture.items) {
    assert(isValidDocumentUri(item.doc_uri), `Invalid catalog doc_uri: ${item.doc_uri}`);
    assert(canonicalDocTypes.has(item.doc_type), `Invalid catalog doc_type: ${item.doc_type}`);
    assert(
      ["bronze", "silver", "gold"].includes(item.quality_tier),
      `Invalid catalog quality_tier: ${item.quality_tier}`
    );
    assert(
      ["effective", "amended", "expired", "not_yet_effective"].includes(
        item.effectiveness_status
      ),
      `Invalid catalog effectiveness_status: ${item.effectiveness_status}`
    );
    assert(
      item.issued_date === null || ISO_DATE_RE.test(item.issued_date),
      `Invalid catalog issued_date: ${item.issued_date}`
    );
    assert(
      item.effective_date === null || ISO_DATE_RE.test(item.effective_date),
      `Invalid catalog effective_date: ${item.effective_date}`
    );
    assert(
      item.official_url === null || /^https:\/\/.+/.test(item.official_url),
      `Invalid catalog official_url: ${item.official_url}`
    );
    assertOptionalJurisdictionFields(item, "browse-catalog.valid.json");
  }
  assert(
    catalogFixture.items.some((i) => i.jurisdiction_scope === "central" && i.province_code === null) &&
      catalogFixture.items.some(
        (i) => i.jurisdiction_scope === "provincial" && validProvinceCodes.has(i.province_code)
      ),
    "browse-catalog.valid.json must cover both central and provincial catalog items"
  );
  assert(
    Number.isInteger(catalogFixture.pagination?.page) &&
      catalogFixture.pagination.page >= 1 &&
      Number.isInteger(catalogFixture.pagination?.limit) &&
      catalogFixture.pagination.limit >= 1 &&
      Number.isInteger(catalogFixture.pagination?.total_items) &&
      Number.isInteger(catalogFixture.pagination?.total_pages),
    "Invalid browse-catalog.valid.json pagination"
  );
  assert(
    Number.isInteger(catalogFixture.facets?.total_documents) &&
      Array.isArray(catalogFixture.facets?.counts_by_domain) &&
      Array.isArray(catalogFixture.facets?.counts_by_doc_type),
    "Invalid browse-catalog.valid.json facets"
  );
  for (const optFacet of ["counts_by_scope", "counts_by_province"]) {
    assert(
      Array.isArray(catalogFixture.facets?.[optFacet]) &&
        catalogFixture.facets[optFacet].length >= 1 &&
        catalogFixture.facets[optFacet].every(
          (b) =>
            typeof b.key === "string" &&
            typeof b.label === "string" &&
            Number.isInteger(b.count) &&
            b.count >= 0
        ),
      `browse-catalog.valid.json facets.${optFacet} must contain valid CatalogFacetBucket entries`
    );
  }
  assert(
    ISO_DATE_RE.test(catalogFixture.as_of_date),
    "Invalid browse-catalog.valid.json as_of_date"
  );
}

// 2. Validate WebhookEvent fixtures (all 5 event types)
const whSchema = readJson("specs/webhook-events.schema.json");
const whFixtures = readJson("tests/conformance/fixtures/webhook-events.valid.json");
const seenTypes = new Set();
const allowedObligationKeys = new Set(
  Object.keys(whSchema.$defs.ObligationImpactedWebhookEvent.properties)
);
const allowedStandardKeys = new Set(
  Object.keys(whSchema.$defs.StandardLegalWebhookEvent.properties)
);

for (const ev of whFixtures) {
  seenTypes.add(ev.event_type);
  assert(
    UUID_RE.test(ev.delivery_id),
    `Webhook fixture invalid delivery_id: ${ev.delivery_id}`
  );
  assert(
    ISO_DATETIME_RE.test(ev.occurred_at),
    `Webhook fixture invalid occurred_at: ${ev.occurred_at}`
  );
  if (ev.doc_uri !== undefined) {
    assert(
      isValidDocumentUri(ev.doc_uri),
      `Webhook fixture invalid doc_uri: ${ev.doc_uri}`
    );
  }
  if (ev.event_type === "legal.obligation.impacted") {
    for (const req of whSchema.$defs.ObligationImpactedWebhookEvent.required) {
      assert(req in ev, `legal.obligation.impacted missing required field: ${req}`);
    }
    for (const key of Object.keys(ev)) {
      assert(
        allowedObligationKeys.has(key),
        `legal.obligation.impacted has unexpected key: ${key}`
      );
    }
  } else {
    assert(
      whSchema.$defs.StandardLegalWebhookEvent.properties.event_type.enum.includes(
        ev.event_type
      ),
      `Unexpected webhook event_type: ${ev.event_type}`
    );
    for (const key of Object.keys(ev)) {
      assert(
        allowedStandardKeys.has(key),
        `${ev.event_type} has unexpected key: ${key}`
      );
    }
  }
}
assert(
  seenTypes.size === 5,
  `Expected all 5 webhook event types in fixture, found ${seenTypes.size}`
);

// 3. Validate PublicBenchmarkReport fixture (all 8 axes + nested dataset/candidate/metrics)
const bmSchema = readJson("specs/benchmark-report.schema.json");
const bmFixture = readJson("tests/conformance/fixtures/benchmark-report.valid.json");
for (const req of bmSchema.required) {
  assert(req in bmFixture, `Benchmark fixture missing required field: ${req}`);
}
for (const key of Object.keys(bmFixture)) {
  assert(key in bmSchema.properties, `Benchmark fixture unexpected field: ${key}`);
}
assert(
  bmFixture.schema_version === "1.0.0",
  "Benchmark fixture schema_version must be 1.0.0"
);
assert(
  bmFixture.sanitized_for_public_release === true,
  "Benchmark fixture sanitized_for_public_release must be true"
);
assert(
  typeof bmFixture.overall_gate_passed === "boolean",
  "Benchmark fixture overall_gate_passed must be boolean"
);
for (const req of bmSchema.properties.dataset.required) {
  assert(req in bmFixture.dataset, `Benchmark fixture dataset missing: ${req}`);
}
const expectedAxes = bmSchema.$defs.BenchmarkAxis.enum;
const fixtureAxes = bmFixture.axes.map((a) => a.axis);
assert(
  JSON.stringify(fixtureAxes) === JSON.stringify(expectedAxes),
  `Benchmark fixture axes mismatch: ${JSON.stringify(fixtureAxes)}`
);
for (const axis of bmFixture.axes) {
  for (const req of bmSchema.$defs.PublicAxisReport.required) {
    assert(req in axis, `Benchmark axis ${axis.axis} missing: ${req}`);
  }
  for (const cand of axis.candidates) {
    for (const req of bmSchema.$defs.PublicCandidateReport.required) {
      assert(req in cand, `Benchmark candidate ${cand.candidate_id} missing: ${req}`);
    }
    for (const req of bmSchema.$defs.PublicCandidateReport.properties.metrics
      .required) {
      assert(
        req in cand.metrics,
        `Benchmark candidate ${cand.candidate_id} metrics missing: ${req}`
      );
    }
  }
}

// 4. Cross-SDK TS <-> Python <-> Go <-> PHP <-> .NET <-> Java <-> Rust <-> Ruby HMAC-SHA256 interoperability + webhook receiver tests
const vectors = readJson("tests/conformance/fixtures/hmac-vectors.json");
const pythonBin = process.env.PYTHON_BIN || "python3";

function verifyExternalHmacResults(label, hmacResults, expectedVectors) {
  assert(
    hmacResults.length === expectedVectors.length,
    `${label} HMAC returned ${hmacResults.length} results, expected ${expectedVectors.length}`
  );
  for (let i = 0; i < expectedVectors.length; i++) {
    const vec = expectedVectors[i];
    const extRes = hmacResults[i];
    if (!extRes) continue;
    assert(
      extRes.signature === vec.expectedSignature,
      `${label} signature mismatch for ${vec.name}: ${extRes.signature} !== ${vec.expectedSignature}`
    );
    const crossToTs = assertValidWebhookSignature({
      secret: vec.secret,
      rawBody: vec.rawBody,
      headers: extRes.headers,
      nowSeconds: vec.timestampSec + 5,
    });
    assert(crossToTs.deliveryId === vec.deliveryId, `${label} -> TS cross-verify failed`);

    const pyVerifyProc = spawnSync(
      pythonBin,
      [
        "-c",
        `import json, sys
from dos_law import assert_valid_webhook_signature
p = json.loads(sys.stdin.read())
res = assert_valid_webhook_signature(p["secret"], p["rawBody"].encode("utf-8"), p["headers"], now_seconds=p["timestampSec"] + 5)
assert res.delivery_id == p["deliveryId"]`,
      ],
      {
        input: JSON.stringify({
          secret: vec.secret,
          rawBody: vec.rawBody,
          headers: extRes.headers,
          timestampSec: vec.timestampSec,
          deliveryId: vec.deliveryId,
        }),
        encoding: "utf8",
        env: { ...process.env, PYTHONPATH: join(ROOT, "sdks/python/src") },
      }
    );
    assert(
      pyVerifyProc.status === 0,
      `${label} -> Python cross-verify failed: ${pyVerifyProc.stderr || pyVerifyProc.stdout}`
    );
  }
}

let goRunner = null;
let dotnetRunner = null;
let javaRunner = null;
let rustRunner = null;

try {
goRunner = buildGoConformanceRunner();
dotnetRunner = buildDotnetConformanceRunner();
javaRunner = buildJavaConformanceRunner();
rustRunner = buildRustConformanceRunner();
const externalRunners = [
  {
    id: "go",
    label: "Go",
    command: goRunner.binPath,
    baseArgs: [],
    cwd: join(ROOT, "sdks/go"),
    userAgentPrefix: "dos-law-go/",
    unavailableMessage: "Go conformance binary is unavailable (build failed)",
  },
  {
    id: "php",
    label: "PHP",
    command: phpBin,
    baseArgs: [join(ROOT, "sdks/php/bin/conformance.php")],
    cwd: join(ROOT, "sdks/php"),
    userAgentPrefix: "dos-law-php/",
  },
  {
    id: "dotnet",
    label: ".NET",
    command: dotnetRunner.dllPath ? dotnetBin : null,
    baseArgs: dotnetRunner.dllPath ? [dotnetRunner.dllPath] : [],
    cwd: join(ROOT, "sdks/dotnet"),
    userAgentPrefix: "dos-law-dotnet/",
    unavailableMessage: ".NET conformance runner is unavailable (build failed)",
  },
  {
    id: "java",
    label: "Java",
    command: javaRunner.classesDir ? javaBin : null,
    baseArgs: javaRunner.classesDir
      ? ["-cp", javaRunner.classesDir, "ai.dos.law.conformance.ConformanceMain"]
      : [],
    cwd: join(ROOT, "sdks/java"),
    userAgentPrefix: "dos-law-java/",
    unavailableMessage: "Java conformance runner is unavailable (build failed)",
  },
  {
    id: "rust",
    label: "Rust",
    command: rustRunner.binPath,
    baseArgs: [],
    cwd: join(ROOT, "sdks/rust"),
    userAgentPrefix: "dos-law-rust/",
    unavailableMessage: "Rust conformance binary is unavailable (build failed)",
  },
  {
    id: "ruby",
    label: "Ruby",
    command: rubyBin,
    baseArgs: [join(ROOT, "sdks/ruby/bin/conformance.rb")],
    cwd: join(ROOT, "sdks/ruby"),
    userAgentPrefix: "dos-law-ruby/",
    unavailableMessage:
      "Ruby >= 3.2 runtime is unavailable (set RUBY_BIN or install Ruby >= 3.2)",
  },
];
const externalRunnerById = Object.fromEntries(externalRunners.map((r) => [r.id, r]));

{
const hmacVectorsForPeers = [];
for (const vec of vectors) {
  const tsSigned = signWebhookPayload({
    secret: vec.secret,
    rawBody: vec.rawBody,
    timestampSec: vec.timestampSec,
    deliveryId: vec.deliveryId,
  });
  assert(
    tsSigned.signature === vec.expectedSignature,
    `TS signature mismatch for ${vec.name}: ${tsSigned.signature} !== ${vec.expectedSignature}`
  );

  const tsVerified = assertValidWebhookSignature({
    secret: vec.secret,
    rawBody: Buffer.from(vec.rawBody, "utf8"),
    headers: tsSigned.headers,
    nowSeconds: vec.timestampSec + 5,
  });
  assert(tsVerified.deliveryId === vec.deliveryId, "TS deliveryId mismatch");

  const pyCode = `
import json, sys
from dos_law import (
    assert_valid_webhook_signature,
    sign_webhook_payload,
    verify_webhook_signature,
)
sys.path.insert(0, ${JSON.stringify(join(ROOT, "examples/python"))})
from webhook_receiver import handle_webhook_request

vec = json.loads(sys.stdin.read())
ts_headers = vec["tsHeaders"]

py_res = assert_valid_webhook_signature(
    vec["secret"],
    vec["rawBody"].encode("utf-8"),
    ts_headers,
    now_seconds=vec["timestampSec"] + 5,
)
assert py_res.delivery_id == vec["deliveryId"]

py_signed = sign_webhook_payload(
    vec["secret"],
    vec["rawBody"],
    timestamp_sec=vec["timestampSec"],
    delivery_id=vec["deliveryId"],
)
assert py_signed.signature == vec["expectedSignature"]

expired = verify_webhook_signature(
    vec["secret"],
    vec["rawBody"],
    py_signed.headers,
    now_seconds=vec["timestampSec"] + 301,
)
assert not expired.valid and expired.code == "WEBHOOK_REPLAY_EXPIRED"

dup = verify_webhook_signature(
    vec["secret"],
    vec["rawBody"],
    {**py_signed.headers, "X-DOS-Legal-Timestamp": [str(vec["timestampSec"]), str(vec["timestampSec"])]},
    now_seconds=vec["timestampSec"],
)
assert not dup.valid and dup.code == "WEBHOOK_SIGNATURE_INVALID"

seen = set()
s1, b1 = handle_webhook_request(
    vec["secret"],
    vec["rawBody"].encode("utf-8"),
    py_signed.headers,
    seen_delivery_ids=seen,
    now_seconds=vec["timestampSec"],
)
assert s1 == 200 and b1["status"] == "processed", (s1, b1)

s2, b2 = handle_webhook_request(
    vec["secret"],
    vec["rawBody"].encode("utf-8"),
    py_signed.headers,
    seen_delivery_ids=seen,
    now_seconds=vec["timestampSec"],
)
assert s2 == 200 and b2["status"] == "duplicate", (s2, b2)

s3, b3 = handle_webhook_request(
    vec["secret"],
    (vec["rawBody"] + " ").encode("utf-8"),
    py_signed.headers,
    seen_delivery_ids=seen,
    now_seconds=vec["timestampSec"],
)
assert s3 == 401 and b3["error"] == "WEBHOOK_SIGNATURE_INVALID", (s3, b3)

print(json.dumps({"pyHeaders": py_signed.headers, "pySignature": py_signed.signature}))
`;

  const pyProc = spawnSync(pythonBin, ["-c", pyCode], {
    input: JSON.stringify({ ...vec, tsHeaders: tsSigned.headers }),
    encoding: "utf8",
    env: {
      ...process.env,
      PYTHONPATH: join(ROOT, "sdks/python/src"),
    },
  });

  if (pyProc.status !== 0) {
    assert(
      false,
      `Python interop check failed (exit ${pyProc.status}): ${pyProc.stderr || pyProc.stdout}`
    );
    hmacVectorsForPeers.push({ ...vec, tsHeaders: tsSigned.headers });
    continue;
  }

  const pyOut = JSON.parse(pyProc.stdout.trim());
  assert(
    pyOut.pySignature === tsSigned.signature,
    `TS and Python signatures diverged: ${tsSigned.signature} vs ${pyOut.pySignature}`
  );

  const crossTs = assertValidWebhookSignature({
    secret: vec.secret,
    rawBody: vec.rawBody,
    headers: pyOut.pyHeaders,
    nowSeconds: vec.timestampSec + 5,
  });
  assert(crossTs.deliveryId === vec.deliveryId, "Python -> TS cross-verify failed");
  hmacVectorsForPeers.push({
    ...vec,
    tsHeaders: tsSigned.headers,
    pyHeaders: pyOut.pyHeaders,
  });
}

const goHmacOut = await runConformanceProcess(externalRunnerById.go, "hmac", {
  hmacVectors: hmacVectorsForPeers,
  webhookEvents: whFixtures,
});
if (!goHmacOut.ok) {
  assert(
    false,
    `Go HMAC conformance failed: ${(goHmacOut.errors ?? []).join("; ")}`
  );
} else {
  const goResults = goHmacOut.hmacResults ?? [];
  verifyExternalHmacResults("Go", goResults, hmacVectorsForPeers);
  for (let i = 0; i < hmacVectorsForPeers.length; i++) {
    if (goResults[i]?.headers) {
      hmacVectorsForPeers[i] = {
        ...hmacVectorsForPeers[i],
        goHeaders: goResults[i].headers,
      };
    }
  }
}

for (const peerRunner of [
  externalRunnerById.php,
  externalRunnerById.dotnet,
  externalRunnerById.java,
  externalRunnerById.rust,
  externalRunnerById.ruby,
]) {
  const peerHmacOut = await runConformanceProcess(peerRunner, "hmac", {
    hmacVectors: hmacVectorsForPeers,
    webhookEvents: whFixtures,
  });
  if (!peerHmacOut.ok) {
    assert(
      false,
      `${peerRunner.label} HMAC conformance failed: ${(peerHmacOut.errors ?? []).join("; ")}`
    );
  } else {
    verifyExternalHmacResults(
      peerRunner.label,
      peerHmacOut.hmacResults ?? [],
      hmacVectorsForPeers
    );
  }
}
}

// 5. E2E test for examples/typescript/webhook-receiver.ts against real loopback HTTP server
{
  const secret = "whsec_ts_receiver_e2e_secret_1234567890";
  let currentNow = 1_765_400_000;
  let shouldThrowOnce = true;
  const processedEvents = [];

  const handler = createWebhookHandler({
    secret,
    nowSeconds: () => currentNow,
    onEvent: async (ev) => {
      if (ev.delivery_id === "01950000-0000-7000-8000-000000000777" && shouldThrowOnce) {
        shouldThrowOnce = false;
        throw new Error("Simulated transient DB failure");
      }
      processedEvents.push(ev.delivery_id);
    },
  });

  const server = createServer(handler);
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 5a. Valid signed event -> 200 processed
    const validEvent = JSON.stringify(whFixtures[4]);
    const signedValid = signWebhookPayload({
      secret,
      rawBody: validEvent,
      timestampSec: currentNow,
      deliveryId: whFixtures[4].delivery_id,
    });
    const r1 = await fetch(baseUrl, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedValid.headers },
      body: validEvent,
    });
    const b1 = await r1.json();
    assert(r1.status === 200 && b1.status === "processed", `TS receiver valid failed: ${r1.status} ${JSON.stringify(b1)}`);

    // 5b. Replay same delivery_id -> 200 duplicate
    const r2 = await fetch(baseUrl, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedValid.headers },
      body: validEvent,
    });
    const b2 = await r2.json();
    assert(r2.status === 200 && b2.status === "duplicate", `TS receiver duplicate failed: ${r2.status}`);

    // 5c. Transient handler failure -> 500, then retry of same delivery_id -> 200 processed
    const retryEvent = JSON.stringify({
      ...whFixtures[0],
      delivery_id: "01950000-0000-7000-8000-000000000777",
    });
    const signedRetry = signWebhookPayload({
      secret,
      rawBody: retryEvent,
      timestampSec: currentNow,
      deliveryId: "01950000-0000-7000-8000-000000000777",
    });
    const r3 = await fetch(baseUrl, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedRetry.headers },
      body: retryEvent,
    });
    assert(r3.status === 500, `TS receiver transient error should return 500, got ${r3.status}`);

    const r4 = await fetch(baseUrl, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedRetry.headers },
      body: retryEvent,
    });
    const b4 = await r4.json();
    assert(r4.status === 200 && b4.status === "processed", `TS receiver retry recovery failed: ${r4.status} ${JSON.stringify(b4)}`);

    // 5d. Invalid signature -> 401
    const r5 = await fetch(baseUrl, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedValid.headers },
      body: `${validEvent} `,
    });
    const b5 = await r5.json();
    assert(r5.status === 401 && b5.error === "WEBHOOK_SIGNATURE_INVALID", `TS receiver invalid sig failed: ${r5.status}`);

    // 5e. Replay expired (> 300s) -> 401 WEBHOOK_REPLAY_EXPIRED
    currentNow += 400;
    const r6 = await fetch(baseUrl, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedValid.headers },
      body: validEvent,
    });
    const b6 = await r6.json();
    assert(r6.status === 401 && b6.error === "WEBHOOK_REPLAY_EXPIRED", `TS receiver replay expired failed: ${r6.status}`);

    // 5f. Invalid event payload (signed valid non-object JSON) -> 400
    const badPayload = JSON.stringify([1, 2, 3]);
    const signedBad = signWebhookPayload({
      secret,
      rawBody: badPayload,
      timestampSec: currentNow,
      deliveryId: "01950000-0000-7000-8000-000000000888",
    });
    const r7 = await fetch(baseUrl, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedBad.headers },
      body: badPayload,
    });
    assert(r7.status === 400, `TS receiver non-object payload should return 400, got ${r7.status}`);

    // 5g. GET -> 405
    const r8 = await fetch(baseUrl, { method: "GET" });
    assert(r8.status === 405, `TS receiver GET should return 405, got ${r8.status}`);
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }
}

// 6. Full 22-tool Streamable HTTP MCP 2025-03-26 Mock Server E2E (TS + Python + Go + PHP + .NET + Java + Rust + Ruby SDKs)
{
  const mcpManifest = readJson("mcp/tools.json");
  const expectedApiKey = "dos_sk_conformance_mock_key";
  const calledToolsByClient = {
    ts: new Set(),
    py: new Set(),
    go: new Set(),
    php: new Set(),
    dotnet: new Set(),
    java: new Set(),
    rust: new Set(),
    ruby: new Set(),
  };
  let notificationsInitializedCount = 0;

  const mcpServer = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/mcp/law") {
      res.writeHead(404);
      res.end();
      return;
    }
    if (req.headers["authorization"] !== `Bearer ${expectedApiKey}`) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32001, message: "Unauthorized" },
        })
      );
      return;
    }
    if (req.headers["mcp-protocol-version"] !== MCP_PROTOCOL_VERSION) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Bad MCP-Protocol-Version" },
        })
      );
      return;
    }

    const chunks = [];
    for await (const c of req) chunks.push(c);
    const msg = JSON.parse(Buffer.concat(chunks).toString("utf8"));

    if (msg.id === undefined && msg.method === "notifications/initialized") {
      notificationsInitializedCount++;
      res.writeHead(202, { "mcp-session-id": "mock-sess-2026" });
      res.end();
      return;
    }

    if (msg.method === "initialize") {
      res.writeHead(200, {
        "content-type": "application/json",
        "mcp-session-id": "mock-sess-2026",
      });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "dos-luat-mock", version: "1.0.0" },
          },
        })
      );
      return;
    }

    if (msg.method === "ping") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }));
      return;
    }

    if (msg.method === "tools/list") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { tools: mcpManifest.tools },
        })
      );
      return;
    }

    if (msg.method === "tools/call") {
      const { name, arguments: args } = msg.params;
      if (name === "subscribe_changes" && "tenant_org_id" in (args ?? {})) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            error: { code: -32602, message: "tenant_org_id must never be caller-supplied" },
          })
        );
        return;
      }
      const clientBucket = req.headers["mcp-session-id"] === "mock-sess-2026" ? "seen" : "nosess";
      const output = { ok: true, tool: name, session: clientBucket };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [{ type: "text", text: JSON.stringify(output) }],
            structuredContent: output,
            isError: false,
          },
        })
      );
      return;
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id ?? null,
        error: { code: -32601, message: "Method not found" },
      })
    );
  });

  await new Promise((resolveListen) => mcpServer.listen(0, "127.0.0.1", resolveListen));
  const { port } = mcpServer.address();
  const mcpUrl = `http://127.0.0.1:${port}/mcp/law`;

  try {
    // 6a. TypeScript DosLawMcpClient across all 22 tools
    const tsMcp = new DosLawMcpClient({ apiKey: expectedApiKey, endpoint: mcpUrl });
    const tsInit = await tsMcp.initialize();
    assert(tsInit.protocolVersion === MCP_PROTOCOL_VERSION, "TS MCP initialize failed");
    await tsMcp.ping();
    const tsTools = await tsMcp.listTools();
    assert(tsTools.tools.length === 26, `TS MCP tools/list expected 26, got ${tsTools.tools.length}`);

    const tsToolCalls = [
      ["search_laws", () => tsMcp.searchLaws({ query: "hóa đơn điện tử" })],
      ["get_article", () => tsMcp.getArticle({ node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2" })],
      ["get_law_as_of", () => tsMcp.getLawAsOf({ doc_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2025-12-31" })],
      ["check_effectiveness", () => tsMcp.checkEffectiveness({ doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2025-12-31" })],
      ["compare_versions", () => tsMcp.compareVersions({ node_uri: "vn/nd/2020/123-nd-cp/art-10", date_a: "2025-01-01", date_b: "2026-07-01" })],
      ["get_related_laws", () => tsMcp.getRelatedLaws({ doc_uri: "vn/nd/2020/123-nd-cp", depth: 2 })],
      ["get_recent_changes", () => tsMcp.getRecentChanges({ since_date: "2026-01-01" })],
      ["get_wiki_topic", () => tsMcp.getWikiTopic({ slug_or_query: "hoa-don-dien-tu" })],
      ["verify_citation", () => tsMcp.verifyCitation({ claim_text: "claim", cited_doc_number: "123/2020/ND-CP" })],
      ["check_obligations", () => tsMcp.checkObligations({ entity_profile: { entity_type: "sme" }, period_ym: "2026-07" })],
      ["subscribe_changes", () => tsMcp.subscribeChanges({ domains: ["tax"], webhook_url: "https://example.com/hook" })],
      ["assess_regulatory_impact", () => tsMcp.assessRegulatoryImpact({ node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2", date_a: "2025-01-01", date_b: "2026-07-01", entity_profile: { entity_type: "sme" } })],
      ["search_precedents", () => tsMcp.searchPrecedents({ domain: "dan-su", status: "active", page: 1, limit: 10 })],
      ["get_precedent", () => tsMcp.getPrecedent({ slug: "an-le-so-01-2016-al" })],
      ["search_templates", () => tsMcp.searchTemplates({ source_type: "procedure", status: "valid", page: 1, limit: 10 })],
      ["get_template", () => tsMcp.getTemplate({ id: "proc:1.000123-mau-01", as_of_date: "2026-12-20" })],
      ["check_business_risk", () => tsMcp.checkBusinessRisk({ tax_code: "0101234567" })],
      ["check_invoice_vendor_risk", () => tsMcp.checkInvoiceVendorRisk({ tax_code: "0101234567", invoice_date: "2026-03-15" })],
      ["search_hs_codes", () => tsMcp.searchHsCodes({ query: "cà phê", chapter: "09", level: 8, regime: "EVFTA", as_of: "2026-12-21", limit: 10 })],
      ["get_hs_tariff", () => tsMcp.getHsTariff({ hs_code: "09012110", regime: "EVFTA", as_of: "2026-12-21" })],
      ["search_procedures", () => tsMcp.searchProcedures({ q: "đăng ký doanh nghiệp", level: "province", agency_code: "G12", full_process: true, page: 1, page_size: 10 })],
      ["get_procedure", () => tsMcp.getProcedure({ code_or_slug: "1.002044", as_of_date: "2025-07-01" })],
      ["screen_decree_141", () => tsMcp.screenDecree141({ mode: "hkd_einvoice", entity_type: "hkd", annual_revenue_vnd: 1_200_000_000 })],
      ["screen_decree_441", () => tsMcp.screenDecree441({ mode: "cash_exception", expense_category: "agri_direct_producer", same_day_same_seller_amount_vnd: 8_000_000 })],
      ["check_vat_2027", () => tsMcp.checkVat2027({ category: "standard_general", supply_date: "2027-01-05", invoice_date: "2027-01-05" })],
      ["check_pit_bhxh_2026", () => tsMcp.checkPitBhxh2026({ as_of_date: "2026-07-15", gross_salary_vnd: 30_000_000 })],
    ];
    for (const [name, fn] of tsToolCalls) {
      const res = await fn();
      assert(res?.structuredContent?.tool === name && res?.structuredContent?.session === "seen", `TS MCP tool ${name} failed`);
      calledToolsByClient.ts.add(name);
    }
    assert(calledToolsByClient.ts.size === 26, "TS MCP did not cover all 26 tools");

    // 6b. Python DosLawMcpClient across all 22 tools against the same live loopback mock server
    const pyMcpScript = `
import json, sys
from dos_law import DosLawMcpClient, MCP_PROTOCOL_VERSION

cfg = json.loads(sys.stdin.read())
mcp = DosLawMcpClient(cfg["apiKey"], endpoint=cfg["endpoint"])
init_res = mcp.initialize()
assert init_res["protocolVersion"] == MCP_PROTOCOL_VERSION
mcp.ping()
tools_res = mcp.list_tools()
assert len(tools_res["tools"]) == 26

calls = [
    ("search_laws", lambda: mcp.search_laws(query="hóa đơn điện tử")),
    ("get_article", lambda: mcp.get_article(node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2")),
    ("get_law_as_of", lambda: mcp.get_law_as_of(doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31")),
    ("check_effectiveness", lambda: mcp.check_effectiveness(doc_uri_or_node_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31")),
    ("compare_versions", lambda: mcp.compare_versions(node_uri="vn/nd/2020/123-nd-cp/art-10", date_a="2025-01-01", date_b="2026-07-01")),
    ("get_related_laws", lambda: mcp.get_related_laws(doc_uri="vn/nd/2020/123-nd-cp", depth=2)),
    ("get_recent_changes", lambda: mcp.get_recent_changes(since_date="2026-01-01")),
    ("get_wiki_topic", lambda: mcp.get_wiki_topic(slug_or_query="hoa-don-dien-tu")),
    ("verify_citation", lambda: mcp.verify_citation(claim_text="claim", cited_doc_number="123/2020/ND-CP")),
    ("check_obligations", lambda: mcp.check_obligations(entity_profile={"entity_type": "sme"}, period_ym="2026-07")),
    ("subscribe_changes", lambda: mcp.subscribe_changes(domains=["tax"], webhook_url="https://example.com/hook")),
    ("assess_regulatory_impact", lambda: mcp.assess_regulatory_impact(node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2", date_a="2025-01-01", date_b="2026-07-01", entity_profile={"entity_type": "sme"})),
    ("search_precedents", lambda: mcp.search_precedents(domain="dan-su", status="active", page=1, limit=10)),
    ("get_precedent", lambda: mcp.get_precedent(slug="an-le-so-01-2016-al")),
    ("search_templates", lambda: mcp.search_templates(source_type="procedure", status="valid", page=1, limit=10)),
    ("get_template", lambda: mcp.get_template(id="proc:1.000123-mau-01", as_of_date="2026-12-20")),
    ("check_business_risk", lambda: mcp.check_business_risk(tax_code="0101234567")),
    ("check_invoice_vendor_risk", lambda: mcp.check_invoice_vendor_risk(tax_code="0101234567", invoice_date="2026-03-15")),
    ("search_hs_codes", lambda: mcp.search_hs_codes(query="cà phê", chapter="09", level=8, regime="EVFTA", as_of="2026-12-21", limit=10)),
    ("get_hs_tariff", lambda: mcp.get_hs_tariff(hs_code="09012110", regime="EVFTA", as_of="2026-12-21")),
    ("search_procedures", lambda: mcp.search_procedures(q="đăng ký doanh nghiệp", level="province", agency_code="G12", full_process=True, page=1, page_size=10)),
    ("get_procedure", lambda: mcp.get_procedure(code_or_slug="1.002044", as_of_date="2025-07-01")),
    ("screen_decree_141", lambda: mcp.screen_decree_141({"mode": "hkd_einvoice", "entity_type": "hkd", "annual_revenue_vnd": 1200000000})),
    ("screen_decree_441", lambda: mcp.screen_decree_441({"mode": "cash_exception", "expense_category": "agri_direct_producer", "same_day_same_seller_amount_vnd": 8000000})),
    ("check_vat_2027", lambda: mcp.check_vat_2027(category="standard_general", supply_date="2027-01-05", invoice_date="2027-01-05")),
    ("check_pit_bhxh_2026", lambda: mcp.check_pit_bhxh_2026(as_of_date="2026-07-15", gross_salary_vnd=30000000)),
]
seen = []
for name, fn in calls:
    res = fn()
    assert res["structuredContent"]["tool"] == name and res["structuredContent"]["session"] == "seen", (name, res)
    seen.append(name)
print(json.dumps({"called": seen}))
`;
    const pyMcpProc = await new Promise((resolveProc) => {
      const child = spawn(pythonBin, ["-c", pyMcpScript], {
        env: { ...process.env, PYTHONPATH: join(ROOT, "sdks/python/src") },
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
      child.on("close", (status) => resolveProc({ status, stdout, stderr }));
      child.stdin.write(JSON.stringify({ apiKey: expectedApiKey, endpoint: mcpUrl }));
      child.stdin.end();
    });
    if (pyMcpProc.status !== 0) {
      assert(false, `Python 22-tool MCP E2E failed: ${pyMcpProc.stderr || pyMcpProc.stdout}`);
    } else {
      const pyMcpOut = JSON.parse(pyMcpProc.stdout.trim());
      for (const n of pyMcpOut.called) calledToolsByClient.py.add(n);
      assert(calledToolsByClient.py.size === 26, "Python MCP did not cover all 26 tools");
    }

    // 6c. Go + PHP + .NET + Java + Rust + Ruby MCP clients across all 22 tools against the same live loopback mock server
    for (const runner of externalRunners) {
      const extMcpOut = await runConformanceProcess(runner, "mcp", {
        mcpEndpoint: mcpUrl,
        mcpApiKey: expectedApiKey,
        expectedMcpTools: mcpManifest.tools.map((t) => t.name),
        enableBusinessRisk: true,
        enableRegulatoryImpact: true,
        enableCaseLaw: true,
        enableTemplates: true,
        enableHsTariff: true,
        enableProcedures: true,
      });
      if (!extMcpOut.ok) {
        assert(
          false,
          `${runner.label} 22-tool MCP E2E failed: ${(extMcpOut.errors ?? []).join("; ")}`
        );
      } else {
        for (const n of extMcpOut.mcpTools ?? []) {
          calledToolsByClient[runner.id].add(n);
        }
        assert(
          calledToolsByClient[runner.id].size === 22,
          `${runner.label} MCP did not cover all 22 tools (got ${calledToolsByClient[runner.id].size})`
        );
      }
    }

    assert(
      notificationsInitializedCount === 8,
      `Expected 8 notifications/initialized handshakes (TS + Python + Go + PHP + .NET + Java + Rust + Ruby), got ${notificationsInitializedCount}`
    );
  } finally {
    await new Promise((resolveClose) => mcpServer.close(resolveClose));
  }
}

// 7. Cross-SDK AI Agent Tool Adapter Parity with mcp/tools.json
{
  const manifest = readJson("mcp/tools.json");
  const customGpt = readJson("connectors/chatgpt/openapi-custom-gpt.json");
  const openApi = parseSimpleYaml(readFileSync(join(ROOT, "docs/openapi-v1.yaml"), "utf8"));
  const oaSchemas = openApi?.components?.schemas ?? {};
  const expectedSearchInScope = ["all", "number", "title", "content"];
  const expectedEffectivenessStatus = ["effective", "amended", "expired", "not_yet_effective"];
  const expectedCatalogDocTypes = oaSchemas.CatalogDocTypeInput?.enum ?? [];
  assert(
    expectedCatalogDocTypes.length === 28 &&
      JSON.stringify(oaSchemas.SearchInScope?.enum) === JSON.stringify(expectedSearchInScope) &&
      JSON.stringify(oaSchemas.EffectivenessStatus?.enum) ===
        JSON.stringify(expectedEffectivenessStatus) &&
      oaSchemas.SearchLawsRequest?.properties?.doc_type?.$ref ===
        "#/components/schemas/CatalogDocTypeInput" &&
      oaSchemas.SearchLawsRequest?.properties?.status?.$ref ===
        "#/components/schemas/EffectivenessStatus" &&
      oaSchemas.SearchLawsRequest?.properties?.issuer?.type === "string" &&
      oaSchemas.SearchLawsRequest?.properties?.issuer?.minLength === 1 &&
      oaSchemas.SearchLawsRequest?.properties?.issuer?.maxLength === 120 &&
      oaSchemas.SearchLawsRequest?.properties?.year?.type === "integer" &&
      oaSchemas.SearchLawsRequest?.properties?.year?.minimum === 1945 &&
      oaSchemas.SearchLawsRequest?.properties?.year?.maximum === 2100 &&
      oaSchemas.SearchLawsRequest?.properties?.search_in?.$ref ===
        "#/components/schemas/SearchInScope",
    "docs/openapi-v1.yaml must expose SearchInScope, EffectivenessStatus, and all 5 optional SearchLawsRequest filters"
  );
  const getLawAsOfMcp = manifest.tools.find((t) => t.name === "get_law_as_of");
  const getLawAsOfGpt = (customGpt.paths?.["/as-of"]?.get?.parameters ?? []).find(
    (p) => p.name === "locale"
  );
  assert(
    JSON.stringify(getLawAsOfMcp?.inputSchema?.properties?.locale?.enum) ===
      JSON.stringify(["vi", "en"]) &&
      !(getLawAsOfMcp?.inputSchema?.required ?? []).includes("locale"),
    "mcp/tools.json get_law_as_of must expose optional locale ['vi', 'en']"
  );
  assert(
    getLawAsOfGpt?.required === false &&
      JSON.stringify(getLawAsOfGpt?.schema?.enum) === JSON.stringify(["vi", "en"]),
    "connectors/chatgpt/openapi-custom-gpt.json getLawAsOf must expose optional locale ['vi', 'en']"
  );
  const searchLawsMcp = manifest.tools.find((t) => t.name === "search_laws");
  const mcpSearchProps = searchLawsMcp?.inputSchema?.properties ?? {};
  const mcpSearchReq = searchLawsMcp?.inputSchema?.required ?? [];
  assert(
    JSON.stringify(mcpSearchReq) === JSON.stringify(["query"]) &&
      JSON.stringify(mcpSearchProps.scope?.enum) ===
        JSON.stringify(["central", "provincial", "all"]) &&
      mcpSearchProps.province?.type === "string" &&
      mcpSearchProps.province?.minLength === 1 &&
      mcpSearchProps.province?.maxLength === 120 &&
      mcpSearchProps.doc_type?.type === "string" &&
      JSON.stringify(mcpSearchProps.doc_type?.enum) ===
        JSON.stringify(expectedCatalogDocTypes) &&
      mcpSearchProps.status?.type === "string" &&
      JSON.stringify(mcpSearchProps.status?.enum) ===
        JSON.stringify(expectedEffectivenessStatus) &&
      mcpSearchProps.issuer?.type === "string" &&
      mcpSearchProps.issuer?.minLength === 1 &&
      mcpSearchProps.issuer?.maxLength === 120 &&
      mcpSearchProps.year?.type === "integer" &&
      mcpSearchProps.year?.minimum === 1945 &&
      mcpSearchProps.year?.maximum === 2100 &&
      mcpSearchProps.search_in?.type === "string" &&
      JSON.stringify(mcpSearchProps.search_in?.enum) ===
        JSON.stringify(expectedSearchInScope),
    "mcp/tools.json search_laws must expose optional scope, province, doc_type, status, issuer, year, and search_in"
  );
  const oaCatalogQ = (openApi?.paths?.["/catalog"]?.get?.parameters ?? []).find(
    (p) => p.name === "q"
  );
  assert(
    oaCatalogQ?.in === "query" &&
      oaCatalogQ?.required === false &&
      oaCatalogQ?.schema?.type === "string" &&
      oaCatalogQ?.schema?.minLength === 1 &&
      oaCatalogQ?.schema?.maxLength === 160 &&
      oaSchemas.BrowseCatalogResponse?.properties?.degraded?.type === "boolean" &&
      !(oaSchemas.BrowseCatalogResponse?.required ?? []).includes("degraded"),
    "docs/openapi-v1.yaml GET /catalog must expose optional q (1..160) and optional BrowseCatalogResponse.degraded boolean"
  );
  const gptSearchProps = customGpt.components?.schemas?.SearchLawsRequest?.properties ?? {};
  const gptSearchReq = customGpt.components?.schemas?.SearchLawsRequest?.required ?? [];
  const gptCatalogQ = (customGpt.paths?.["/catalog"]?.get?.parameters ?? []).find(
    (p) => p.name === "q"
  );
  const gptCatalogScope = (customGpt.paths?.["/catalog"]?.get?.parameters ?? []).find(
    (p) => p.name === "scope"
  );
  const gptCatalogProvince = (customGpt.paths?.["/catalog"]?.get?.parameters ?? []).find(
    (p) => p.name === "province"
  );
  const gptCatalogRespSchema =
    customGpt.paths?.["/catalog"]?.get?.responses?.["200"]?.content?.["application/json"]?.schema;
  assert(
    JSON.stringify(gptSearchReq) === JSON.stringify(["query"]) &&
      JSON.stringify(gptSearchProps.scope?.enum) ===
        JSON.stringify(["central", "provincial", "all"]) &&
      gptSearchProps.province?.type === "string" &&
      gptSearchProps.province?.minLength === 1 &&
      gptSearchProps.province?.maxLength === 120 &&
      gptSearchProps.doc_type?.type === "string" &&
      JSON.stringify(gptSearchProps.doc_type?.enum) ===
        JSON.stringify(expectedCatalogDocTypes) &&
      gptSearchProps.status?.type === "string" &&
      JSON.stringify(gptSearchProps.status?.enum) ===
        JSON.stringify(expectedEffectivenessStatus) &&
      gptSearchProps.issuer?.type === "string" &&
      gptSearchProps.issuer?.minLength === 1 &&
      gptSearchProps.issuer?.maxLength === 120 &&
      gptSearchProps.year?.type === "integer" &&
      gptSearchProps.year?.minimum === 1945 &&
      gptSearchProps.year?.maximum === 2100 &&
      gptSearchProps.search_in?.type === "string" &&
      JSON.stringify(gptSearchProps.search_in?.enum) ===
        JSON.stringify(expectedSearchInScope) &&
      gptCatalogQ?.required === false &&
      gptCatalogQ?.schema?.type === "string" &&
      gptCatalogQ?.schema?.minLength === 1 &&
      gptCatalogQ?.schema?.maxLength === 160 &&
      gptCatalogRespSchema?.$ref === "#/components/schemas/BrowseCatalogResponse" &&
      customGpt.components?.schemas?.BrowseCatalogResponse?.properties?.degraded?.type ===
        "boolean" &&
      gptCatalogScope?.required === false &&
      JSON.stringify(gptCatalogScope?.schema?.enum) ===
        JSON.stringify(["central", "provincial", "all"]) &&
      gptCatalogProvince?.required === false &&
      gptCatalogProvince?.schema?.type === "string" &&
      gptCatalogProvince?.schema?.minLength === 1 &&
      gptCatalogProvince?.schema?.maxLength === 120,
    "connectors/chatgpt/openapi-custom-gpt.json searchLaws and browseCatalog must expose optional q, degraded, scope, province, doc_type, status, issuer, year, and search_in"
  );
  assert(
    tsSdk.DEFAULT_BASE_URL === "https://api.dos.ai/v1/law" &&
      tsSdk.DEFAULT_MCP_URL === "https://api.dos.ai/mcp/law",
    "TS SDK DEFAULT_BASE_URL / DEFAULT_MCP_URL must target api.dos.ai/v1/law and api.dos.ai/mcp/law"
  );
  if (Array.isArray(tsSdk.VIETNAM_PROVINCE_CODES)) {
    assert(
      JSON.stringify(tsSdk.VIETNAM_PROVINCE_CODES) ===
        JSON.stringify(CANONICAL_VIETNAM_PROVINCE_CODES),
      "TS SDK VIETNAM_PROVINCE_CODES diverged from canonical 64 province slugs"
    );
  }
  if (Array.isArray(tsSdk.SEARCH_IN_SCOPES)) {
    assert(
      JSON.stringify(tsSdk.SEARCH_IN_SCOPES) === JSON.stringify(expectedSearchInScope),
      "TS SDK SEARCH_IN_SCOPES diverged from SearchInScope"
    );
  }
  const expected = manifest.tools.map((t) => ({
    name: t.name,
    required: [...(t.inputSchema.required ?? [])].sort(),
    hasTenantOrgId: "tenant_org_id" in (t.inputSchema.properties ?? {}),
  }));

  const tsAllDefs = getLawToolDefinitions();
  const tsDefs = tsAllDefs.map((t) => ({
    name: t.name,
    required: [...(t.inputSchema.required ?? [])].sort(),
    hasTenantOrgId: "tenant_org_id" in (t.inputSchema.properties ?? {}),
  }));
  assert(
    JSON.stringify(tsDefs) === JSON.stringify(expected),
    "TS getLawToolDefinitions() diverged from mcp/tools.json"
  );
  const tsSearchProps =
    tsAllDefs.find((t) => t.name === "search_laws")?.inputSchema?.properties ?? {};
  if ("search_in" in tsSearchProps) {
    assert(
      JSON.stringify(tsSearchProps.doc_type?.enum) ===
        JSON.stringify(mcpSearchProps.doc_type.enum) &&
        JSON.stringify(tsSearchProps.status?.enum) ===
          JSON.stringify(mcpSearchProps.status.enum) &&
        tsSearchProps.issuer?.type === "string" &&
        tsSearchProps.issuer?.minLength === 1 &&
        tsSearchProps.issuer?.maxLength === 120 &&
        tsSearchProps.year?.type === "integer" &&
        tsSearchProps.year?.minimum === 1945 &&
        tsSearchProps.year?.maximum === 2100 &&
        JSON.stringify(tsSearchProps.search_in?.enum) ===
          JSON.stringify(expectedSearchInScope),
      "TS getLawToolDefinitions() search_laws advanced filters diverged from mcp/tools.json"
    );
  }

  const pyToolProc = spawnSync(
    pythonBin,
    [
      "-c",
      `import json
import dos_law
from dos_law import get_law_tool_definitions
py_codes = getattr(dos_law, "VIETNAM_PROVINCE_CODES", None)
py_search_in = getattr(dos_law, "SEARCH_IN_SCOPES", None)
py_base_url = getattr(dos_law, "DEFAULT_BASE_URL", None)
py_mcp_url = getattr(dos_law, "DEFAULT_MCP_URL", None)
py_defs = get_law_tool_definitions()
out = [
    {
        "name": t["name"],
        "required": sorted(t["input_schema"].get("required", [])),
        "hasTenantOrgId": "tenant_org_id" in t["input_schema"].get("properties", {}),
    }
    for t in py_defs
]
py_search_props = next(
    (t["input_schema"].get("properties", {}) for t in py_defs if t["name"] == "search_laws"),
    {},
)
print(json.dumps({
    "tools": out,
    "baseUrl": py_base_url,
    "mcpUrl": py_mcp_url,
    "provinceCodes": list(py_codes) if py_codes is not None else None,
    "searchInScopes": list(py_search_in) if py_search_in is not None else None,
    "searchProps": py_search_props,
}))`,
    ],
    {
      encoding: "utf8",
      env: { ...process.env, PYTHONPATH: join(ROOT, "sdks/python/src") },
    }
  );
  if (pyToolProc.status !== 0) {
    assert(false, `Python tool adapter parity check failed: ${pyToolProc.stderr}`);
  } else {
    const pyOut = JSON.parse(pyToolProc.stdout.trim());
    assert(
      JSON.stringify(pyOut.tools) === JSON.stringify(expected),
      "Python get_law_tool_definitions() diverged from mcp/tools.json"
    );
    assert(
      pyOut.baseUrl === "https://api.dos.ai/v1/law" &&
        pyOut.mcpUrl === "https://api.dos.ai/mcp/law",
      "Python SDK DEFAULT_BASE_URL / DEFAULT_MCP_URL must target api.dos.ai/v1/law and api.dos.ai/mcp/law"
    );
    if (Array.isArray(pyOut.provinceCodes)) {
      assert(
        JSON.stringify(pyOut.provinceCodes) ===
          JSON.stringify(CANONICAL_VIETNAM_PROVINCE_CODES),
        "Python SDK VIETNAM_PROVINCE_CODES diverged from canonical 64 province slugs"
      );
    }
    if (Array.isArray(pyOut.searchInScopes)) {
      assert(
        JSON.stringify(pyOut.searchInScopes) === JSON.stringify(expectedSearchInScope),
        "Python SDK SEARCH_IN_SCOPES diverged from SearchInScope"
      );
    }
    if (pyOut.searchProps && "search_in" in pyOut.searchProps) {
      assert(
        JSON.stringify(pyOut.searchProps.doc_type?.enum) ===
          JSON.stringify(mcpSearchProps.doc_type.enum) &&
          JSON.stringify(pyOut.searchProps.status?.enum) ===
            JSON.stringify(mcpSearchProps.status.enum) &&
          pyOut.searchProps.issuer?.type === "string" &&
          pyOut.searchProps.issuer?.minLength === 1 &&
          pyOut.searchProps.issuer?.maxLength === 120 &&
          pyOut.searchProps.year?.type === "integer" &&
          pyOut.searchProps.year?.minimum === 1945 &&
          pyOut.searchProps.year?.maximum === 2100 &&
          JSON.stringify(pyOut.searchProps.search_in?.enum) ===
            JSON.stringify(expectedSearchInScope),
        "Python get_law_tool_definitions() search_laws advanced filters diverged from mcp/tools.json"
      );
    }
  }

  // 7b. Cross-SDK Canonical URI vector parity (TS + Python + Go + PHP + .NET) & constants parity
  for (const vec of SHARED_URI_VECTORS) {
    assert(
      isValidCanonicalUri(vec.uri) === vec.validCanonical,
      `TS isValidCanonicalUri(${JSON.stringify(vec.uri)}) mismatch`
    );
    assert(
      isValidDocumentUri(vec.uri) === vec.validDocument,
      `TS isValidDocumentUri(${JSON.stringify(vec.uri)}) mismatch`
    );
    const parsed = parseCanonicalUri(vec.uri);
    if (vec.validCanonical) {
      assert(
        parsed !== null &&
          parsed.isDocumentUri === vec.validDocument &&
          (!vec.expectedCountry || parsed.country === vec.expectedCountry) &&
          (!vec.expectedDocType || parsed.docType === vec.expectedDocType) &&
          (!vec.expectedYear || parsed.year === vec.expectedYear) &&
          (!vec.expectedNormalizedNumber ||
            parsed.normalizedNumber === vec.expectedNormalizedNumber) &&
          (!vec.expectedDocURI || parsed.docUri === vec.expectedDocURI) &&
          (!vec.expectedNodeType || parsed.nodeType === vec.expectedNodeType) &&
          (!vec.expectedSegments ||
            JSON.stringify(parsed.segments) === JSON.stringify(vec.expectedSegments)),
        `TS parseCanonicalUri(${JSON.stringify(vec.uri)}) mismatch: ${JSON.stringify(parsed)}`
      );
    } else {
      assert(parsed === null, `TS parseCanonicalUri(${JSON.stringify(vec.uri)}) expected null`);
    }
  }

  const pyUriProc = spawnSync(
    pythonBin,
    [
      "-c",
      `import json, sys
from dos_law import is_valid_canonical_uri, is_valid_document_uri, parse_canonical_uri
def check(cond, msg=""):
    if not cond:
        raise AssertionError(msg)
vectors = json.loads(sys.stdin.read())
for vec in vectors:
    u = vec["uri"]
    check(is_valid_canonical_uri(u) == vec["validCanonical"], u)
    check(is_valid_document_uri(u) == vec["validDocument"], u)
    parsed = parse_canonical_uri(u)
    if vec["validCanonical"]:
        check(parsed is not None, u)
        check(parsed.is_document_uri == vec["validDocument"], u)
        if vec.get("expectedCountry"):
            check(parsed.country == vec["expectedCountry"], parsed.country)
        if vec.get("expectedDocType"):
            check(parsed.doc_type == vec["expectedDocType"], parsed.doc_type)
        if vec.get("expectedYear"):
            check(parsed.year == vec["expectedYear"], str(parsed.year))
        if vec.get("expectedNormalizedNumber"):
            check(parsed.normalized_number == vec["expectedNormalizedNumber"], parsed.normalized_number)
        if vec.get("expectedDocURI"):
            check(parsed.doc_uri == vec["expectedDocURI"], parsed.doc_uri)
        if vec.get("expectedNodeType"):
            check(parsed.node_type == vec["expectedNodeType"], parsed.node_type)
        if vec.get("expectedSegments") is not None:
            got_segs = [{"prefix": s.prefix, "id": s.id} for s in parsed.segments]
            check(got_segs == vec["expectedSegments"], f"{got_segs} != {vec['expectedSegments']}")
    else:
        check(parsed is None, u)`,
    ],
    {
      input: JSON.stringify(SHARED_URI_VECTORS),
      encoding: "utf8",
      env: { ...process.env, PYTHONPATH: join(ROOT, "sdks/python/src") },
    }
  );
  assert(
    pyUriProc.status === 0,
    `Python Canonical URI vector parity failed: ${pyUriProc.stderr || pyUriProc.stdout}`
  );

  for (const runner of externalRunners) {
    const extConstAndUriOut = await runConformanceProcess(
      runner,
      "constants,uri",
      {
        constants: {
          defaultBaseUrl: "https://api.dos.ai/v1/law",
          defaultMcpUrl: "https://api.dos.ai/mcp/law",
          mcpProtocolVersion: MCP_PROTOCOL_VERSION,
          vietnamProvinceCodes: CANONICAL_VIETNAM_PROVINCE_CODES,
          searchInScopes: expectedSearchInScope,
          lawErrorCodes: epSchema.$defs.LawErrorCode.enum,
        },
        uriVectors: SHARED_URI_VECTORS,
      }
    );
    if (!extConstAndUriOut.ok) {
      assert(
        false,
        `${runner.label} constants/URI conformance failed: ${(extConstAndUriOut.errors ?? []).join("; ")}`
      );
    } else {
      assert(
        extConstAndUriOut.uriChecked === SHARED_URI_VECTORS.length,
        `${runner.label} URI conformance checked ${extConstAndUriOut.uriChecked} vectors, expected ${SHARED_URI_VECTORS.length}`
      );
    }
  }
}

// 8. Benchmark Scoreboard Renderer & Synthetic Fixture Conformance
{
  const schema = readJson("specs/benchmark-report.schema.json");
  const validFixtureRaw = readFileSync(
    join(ROOT, "tests/conformance/fixtures/benchmark-report.valid.json"),
    "utf8"
  );
  const synthFixtureRaw = readFileSync(
    join(ROOT, "tests/conformance/fixtures/benchmark-report.synthetic.json"),
    "utf8"
  );
  const validFixture = JSON.parse(validFixtureRaw);
  const synthFixture = JSON.parse(synthFixtureRaw);

  assert(
    validateBenchmarkReport(validFixture, {
      schema,
      rawText: validFixtureRaw,
      sourceName: "benchmark-report.valid.json",
    }).length === 0,
    "benchmark-report.valid.json failed strict scoreboard validation"
  );
  assert(
    validateBenchmarkReport(synthFixture, {
      schema,
      rawText: synthFixtureRaw,
      sourceName: "benchmark-report.synthetic.json",
    }).length === 0,
    "benchmark-report.synthetic.json failed strict scoreboard validation"
  );

  // Negative schema & sanitization checks
  const unsanitized = structuredClone(synthFixture);
  unsanitized.sanitized_for_public_release = false;
  assert(
    validateBenchmarkReport(unsanitized, { schema }).length > 0,
    "Renderer must reject sanitized_for_public_release: false"
  );

  const wrongVersion = structuredClone(synthFixture);
  wrongVersion.schema_version = "2.0.0";
  assert(
    validateBenchmarkReport(wrongVersion, { schema }).length > 0,
    "Renderer must reject wrong schema_version"
  );

  const missingAxis = structuredClone(synthFixture);
  missingAxis.axes = missingAxis.axes.slice(0, 7);
  assert(
    validateBenchmarkReport(missingAxis, { schema }).length > 0,
    "Renderer must reject reports with fewer than 8 axes"
  );

  const duplicateAxis = structuredClone(synthFixture);
  duplicateAxis.axes[1] = structuredClone(duplicateAxis.axes[0]);
  assert(
    validateBenchmarkReport(duplicateAxis, { schema }).length > 0,
    "Renderer must reject reports with duplicate axes"
  );

  const extraProp = structuredClone(synthFixture);
  extraProp.unexpected_field = true;
  assert(
    validateBenchmarkReport(extraProp, { schema }).length > 0,
    "Renderer must reject unexpected root properties"
  );

  assert(
    validateBenchmarkReport(synthFixture, {
      schema,
      rawText: synthFixtureRaw.replace(
        "synthetic-scoreboard-test-fixture",
        "dos_sk_1234567890abcdefghij"
      ),
    }).length > 0,
    "Renderer must reject reports containing real-looking dos_sk_ keys"
  );

  // Repo state: zero reports committed -> Pending row preserved and --check passes
  const repoCheck = spawnSync(
    process.execPath,
    [join(ROOT, "scripts/render-scoreboard.mjs"), "--check"],
    { cwd: ROOT, encoding: "utf8" }
  );
  assert(
    repoCheck.status === 0,
    `Repo scoreboard --check failed: ${repoCheck.stderr || repoCheck.stdout}`
  );

  // Isolated temp dir test: render from synthetic + valid fixtures and verify --check behavior
  const tmpDir = mkdtempSync(join(tmpdir(), "luat-scoreboard-test-"));
  try {
    const tmpBenchDir = join(tmpDir, "benchmarks");
    const tmpReportsDir = join(tmpBenchDir, "scoreboards/reports");
    const tmpReadmePath = join(tmpBenchDir, "README.md");
    mkdirSync(tmpReportsDir, { recursive: true });
    copyFileSync(join(ROOT, "benchmarks/README.md"), tmpReadmePath);

    // 8a. Empty reports dir keeps Pending Wave 1 Stream 4 row and --check passes
    const emptyRes = runRenderScoreboard({
      check: true,
      reportsDir: tmpReportsDir,
      readmePath: tmpReadmePath,
      requireReportsDir: true,
    });
    assert(
      emptyRes.reportCount === 0 &&
        emptyRes.tableMarkdown.includes("*Pending Wave 1 Stream 4*"),
      "Empty reports dir must retain Pending Wave 1 Stream 4 row"
    );

    // 8b. Adding synthetic + valid reports causes --check to fail until regenerated
    copyFileSync(
      join(ROOT, "tests/conformance/fixtures/benchmark-report.synthetic.json"),
      join(tmpReportsDir, "2026-12-20-v0.1.0-synthetic.json")
    );
    copyFileSync(
      join(ROOT, "tests/conformance/fixtures/benchmark-report.valid.json"),
      join(tmpReportsDir, "2026-12-10-v1.0.0.json")
    );

    let threwOutOfDate = false;
    try {
      runRenderScoreboard({
        check: true,
        reportsDir: tmpReportsDir,
        readmePath: tmpReadmePath,
        requireReportsDir: true,
      });
    } catch {
      threwOutOfDate = true;
    }
    assert(
      threwOutOfDate,
      "Scoreboard --check must fail when README is out of date with reports"
    );

    // 8c. Regenerate README and verify rendered rows + post-update --check passes
    const renderRes = runRenderScoreboard({
      check: false,
      reportsDir: tmpReportsDir,
      readmePath: tmpReadmePath,
      requireReportsDir: true,
    });
    assert(
      renderRes.changed === true && renderRes.reportCount === 2,
      `Expected changed=true and reportCount=2, got ${JSON.stringify(renderRes)}`
    );

    const renderedReadme = readFileSync(tmpReadmePath, "utf8");
    const expectedSynthRow =
      "| 2026-12-20 | `v0.1.0-synthetic` | 99.4% | 245ms | 98.5% | 97.5% | 100.0% | [`2026-12-20-v0.1.0-synthetic.json`](./scoreboards/reports/2026-12-20-v0.1.0-synthetic.json) |";
    const expectedValidRow =
      "| 2026-12-10 | `v1.0.0` | N/A | 280.5ms | 98.0% | 97.0% | 100.0% | [`2026-12-10-v1.0.0.json`](./scoreboards/reports/2026-12-10-v1.0.0.json) |";

    assert(
      renderedReadme.includes(expectedSynthRow),
      `Synthetic fixture did not render expected row.\nExpected: ${expectedSynthRow}\nGot:\n${renderedReadme}`
    );
    assert(
      renderedReadme.includes(expectedValidRow),
      `Valid fixture did not render expected row.\nExpected: ${expectedValidRow}\nGot:\n${renderedReadme}`
    );
    assert(
      renderedReadme.indexOf(expectedSynthRow) <
        renderedReadme.indexOf(expectedValidRow),
      "Newer benchmark report (2026-12-20) must be ordered before older report (2026-12-10)"
    );
    assert(
      !renderedReadme.includes("*Pending Wave 1 Stream 4*"),
      "Pending row must be replaced when at least one report exists"
    );
    assert(
      renderedReadme.includes("## 3. Production Rollout Quality Gates"),
      "Content outside scoreboard markers must remain intact"
    );

    const postCheck = runRenderScoreboard({
      check: true,
      reportsDir: tmpReportsDir,
      readmePath: tmpReadmePath,
      requireReportsDir: true,
    });
    assert(
      postCheck.reportCount === 2,
      "Post-render --check must pass with 2 reports"
    );

    // 8d. Invalid report file in reports dir must fail CLI check
    writeFileSync(
      join(tmpReportsDir, "bad-report.json"),
      JSON.stringify({ ...synthFixture, sanitized_for_public_release: false }),
      "utf8"
    );
    const badCli = spawnSync(
      process.execPath,
      [
        join(ROOT, "scripts/render-scoreboard.mjs"),
        "--check",
        "--reports-dir",
        tmpReportsDir,
        "--readme",
        tmpReadmePath,
      ],
      { cwd: ROOT, encoding: "utf8" }
    );
    assert(
      badCli.status !== 0,
      "CLI --check must exit non-zero when an invalid report is present"
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

// 9. Offline Mock-Provider Agent Loop Conformance (OpenAI, Claude, Gemini — TS + Python)
{
  const mockDosKey = "dos_sk_mock_loop";
  const mockOpenAiKey = "sk-openai-mock";
  const mockAnthropicKey = "sk-ant-mock";
  const mockGeminiKey = "AIza-mock";
  const lawCalls = [];

  const mockPack = {
    query_as_of_date: "2025-12-31",
    answer_mode: "knowledge",
    confidence: "high",
    evidence: [
      {
        node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
        doc_number: "123/2020/ND-CP",
        version_id: "01950000-0000-7000-8000-000000000123",
        quality_tier: "gold",
        effectiveness_at_date: "effective",
        valid_range: ["2022-07-01", null],
        official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
      },
    ],
    wiki_context: [],
    warnings: [],
  };

  const mockVerify = {
    citation_exists: true,
    effective_on_date: true,
    verdict: "supported",
  };

  const agentServer = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const body = rawBody ? JSON.parse(rawBody) : {};

    if (req.method === "POST" && req.url === "/search") {
      if (req.headers["authorization"] !== `Bearer ${mockDosKey}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "UNAUTHORIZED" } }));
        return;
      }
      lawCalls.push({ path: req.url, body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(mockPack));
      return;
    }

    if (req.method === "POST" && req.url === "/citations/verify") {
      if (req.headers["authorization"] !== `Bearer ${mockDosKey}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "UNAUTHORIZED" } }));
        return;
      }
      lawCalls.push({ path: req.url, body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(mockVerify));
      return;
    }

    if (req.method === "POST" && req.url === "/openai/v1/chat/completions") {
      if (req.headers["authorization"] !== `Bearer ${mockOpenAiKey}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      const hasSearchTool =
        Array.isArray(body.tools) &&
        body.tools.some(
          (t) => t?.type === "function" && t?.function?.name === "search_laws"
        );
      if (!hasSearchTool) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "missing search_laws OpenAI tool" }));
        return;
      }
      const toolMsg = (body.messages ?? []).find((m) => m?.role === "tool");
      if (!toolMsg) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "call_openai_1",
                      type: "function",
                      function: {
                        name: "search_laws",
                        arguments: JSON.stringify({
                          query: "hóa đơn điện tử",
                          as_of_date: "2025-12-31",
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          })
        );
        return;
      }
      const parsedToolOutput = JSON.parse(toolMsg.content);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content: `OpenAI grounded: ${parsedToolOutput.evidence[0].doc_number} (${parsedToolOutput.evidence[0].node_uri})`,
              },
            },
          ],
        })
      );
      return;
    }

    if (req.method === "POST" && req.url === "/anthropic/v1/messages") {
      if (
        req.headers["x-api-key"] !== mockAnthropicKey ||
        req.headers["anthropic-version"] !== "2023-06-01"
      ) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      const hasVerifyTool =
        Array.isArray(body.tools) &&
        body.tools.some(
          (t) => t?.name === "verify_citation" && t?.input_schema?.properties
        );
      if (!hasVerifyTool || typeof body.system !== "string") {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "missing Anthropic tools or system" }));
        return;
      }
      const lastMsg = body.messages?.[body.messages.length - 1];
      const toolResultBlock = Array.isArray(lastMsg?.content)
        ? lastMsg.content.find((b) => b?.type === "tool_result")
        : null;
      if (!toolResultBlock) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            stop_reason: "tool_use",
            content: [
              {
                type: "tool_use",
                id: "toolu_mock_1",
                name: "verify_citation",
                input: {
                  claim_text: "Hóa đơn điện tử từ máy tính tiền",
                  cited_doc_number: "123/2020/ND-CP",
                  as_of_date: "2025-12-31",
                },
              },
            ],
          })
        );
        return;
      }
      const parsedResult = JSON.parse(toolResultBlock.content);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          stop_reason: "end_turn",
          content: [
            {
              type: "text",
              text: `Claude grounded: verdict=${parsedResult.verdict}`,
            },
          ],
        })
      );
      return;
    }

    if (
      req.method === "POST" &&
      req.url === "/gemini/v1beta/models/gemini-2.5-flash:generateContent"
    ) {
      if (req.headers["x-goog-api-key"] !== mockGeminiKey) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      const decls = body.tools?.[0]?.functionDeclarations;
      if (
        !Array.isArray(decls) ||
        !decls.some((d) => d?.name === "search_laws") ||
        !body.systemInstruction?.parts?.[0]?.text
      ) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(
          JSON.stringify({ error: "missing Gemini functionDeclarations or systemInstruction" })
        );
        return;
      }
      const lastContent = body.contents?.[body.contents.length - 1];
      const fnRespPart = (lastContent?.parts ?? []).find(
        (p) => p?.functionResponse
      );
      if (!fnRespPart) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: "model",
                  parts: [
                    {
                      functionCall: {
                        name: "search_laws",
                        args: {
                          query: "hóa đơn điện tử",
                          as_of_date: "2025-12-31",
                        },
                      },
                    },
                  ],
                },
              },
            ],
          })
        );
        return;
      }
      const docNum =
        fnRespPart.functionResponse.response?.evidence?.[0]?.doc_number ?? "missing";
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          candidates: [
            {
              content: {
                role: "model",
                parts: [{ text: `Gemini grounded: ${docNum}` }],
              },
            },
          ],
        })
      );
      return;
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not_found", url: req.url }));
  });

  await new Promise((resolveListen) =>
    agentServer.listen(0, "127.0.0.1", resolveListen)
  );
  const { port } = agentServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 8a. TypeScript agent loops (OpenAI, Claude, Gemini)
    const tsOpenAi = await runOpenAiLawAgent({
      dosApiKey: mockDosKey,
      openaiApiKey: mockOpenAiKey,
      dosLawBaseUrl: baseUrl,
      openaiBaseUrl: `${baseUrl}/openai/v1`,
    });
    assert(
      tsOpenAi.rounds === 2 &&
        tsOpenAi.toolCalls.length === 1 &&
        tsOpenAi.toolCalls[0] === "search_laws" &&
        tsOpenAi.answer.includes("123/2020/ND-CP"),
      `TS OpenAI agent loop failed: ${JSON.stringify(tsOpenAi)}`
    );

    const tsClaude = await runClaudeLawAgent({
      dosApiKey: mockDosKey,
      anthropicApiKey: mockAnthropicKey,
      dosLawBaseUrl: baseUrl,
      anthropicBaseUrl: `${baseUrl}/anthropic`,
    });
    assert(
      tsClaude.rounds === 2 &&
        tsClaude.toolCalls.length === 1 &&
        tsClaude.toolCalls[0] === "verify_citation" &&
        tsClaude.answer.includes("verdict=supported"),
      `TS Claude agent loop failed: ${JSON.stringify(tsClaude)}`
    );

    const tsGemini = await runGeminiLawAgent({
      dosApiKey: mockDosKey,
      geminiApiKey: mockGeminiKey,
      dosLawBaseUrl: baseUrl,
      geminiBaseUrl: `${baseUrl}/gemini`,
    });
    assert(
      tsGemini.rounds === 2 &&
        tsGemini.toolCalls.length === 1 &&
        tsGemini.toolCalls[0] === "search_laws" &&
        tsGemini.answer.includes("123/2020/ND-CP"),
      `TS Gemini agent loop failed: ${JSON.stringify(tsGemini)}`
    );

    // 8b. Python agent loops (OpenAI, Claude, Gemini) over loopback HTTP
    const pyAgentScript = `
import json, sys
sys.path.insert(0, ${JSON.stringify(join(ROOT, "examples/python"))})
from agent_openai import run_openai_law_agent
from agent_claude import run_claude_law_agent
from agent_gemini import run_gemini_law_agent

cfg = json.loads(sys.stdin.read())
base = cfg["baseUrl"]

oa = run_openai_law_agent(
    dos_api_key=cfg["dosKey"],
    openai_api_key=cfg["openaiKey"],
    dos_law_base_url=base,
    openai_base_url=f"{base}/openai/v1",
)
cl = run_claude_law_agent(
    dos_api_key=cfg["dosKey"],
    anthropic_api_key=cfg["anthropicKey"],
    dos_law_base_url=base,
    anthropic_base_url=f"{base}/anthropic",
)
gm = run_gemini_law_agent(
    dos_api_key=cfg["dosKey"],
    gemini_api_key=cfg["geminiKey"],
    dos_law_base_url=base,
    gemini_base_url=f"{base}/gemini",
)
print(json.dumps({"oa": oa, "cl": cl, "gm": gm}, ensure_ascii=False))
`;
    const pyAgentProc = await new Promise((resolveProc) => {
      const child = spawn(pythonBin, ["-c", pyAgentScript], {
        env: { ...process.env, PYTHONPATH: join(ROOT, "sdks/python/src") },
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
      child.on("close", (status) => resolveProc({ status, stdout, stderr }));
      child.stdin.write(
        JSON.stringify({
          baseUrl,
          dosKey: mockDosKey,
          openaiKey: mockOpenAiKey,
          anthropicKey: mockAnthropicKey,
          geminiKey: mockGeminiKey,
        })
      );
      child.stdin.end();
    });

    if (pyAgentProc.status !== 0) {
      assert(
        false,
        `Python agent loops E2E failed: ${pyAgentProc.stderr || pyAgentProc.stdout}`
      );
    } else {
      const pyRes = JSON.parse(pyAgentProc.stdout.trim());
      assert(
        pyRes.oa.rounds === 2 &&
          pyRes.oa.tool_calls[0] === "search_laws" &&
          pyRes.oa.answer.includes("123/2020/ND-CP"),
        `Python OpenAI agent loop failed: ${JSON.stringify(pyRes.oa)}`
      );
      assert(
        pyRes.cl.rounds === 2 &&
          pyRes.cl.tool_calls[0] === "verify_citation" &&
          pyRes.cl.answer.includes("verdict=supported"),
        `Python Claude agent loop failed: ${JSON.stringify(pyRes.cl)}`
      );
      assert(
        pyRes.gm.rounds === 2 &&
          pyRes.gm.tool_calls[0] === "search_laws" &&
          pyRes.gm.answer.includes("123/2020/ND-CP"),
        `Python Gemini agent loop failed: ${JSON.stringify(pyRes.gm)}`
      );
    }

    assert(
      lawCalls.length === 6,
      `Expected 6 DOS Law tool dispatches across 6 agent loops, got ${lawCalls.length}`
    );

    // 8c. Clean exit on missing env vars (no network call, no traceback)
    const missingEnvCases = [
      {
        cmd: process.execPath,
        args: ["--experimental-strip-types", join(ROOT, "examples/typescript/agent-openai.ts")],
        expectVar: "OPENAI_API_KEY",
      },
      {
        cmd: process.execPath,
        args: ["--experimental-strip-types", join(ROOT, "examples/typescript/agent-claude.ts")],
        expectVar: "ANTHROPIC_API_KEY",
      },
      {
        cmd: process.execPath,
        args: ["--experimental-strip-types", join(ROOT, "examples/typescript/agent-gemini.ts")],
        expectVar: "GEMINI_API_KEY",
      },
      {
        cmd: pythonBin,
        args: [join(ROOT, "examples/python/agent_openai.py")],
        expectVar: "OPENAI_API_KEY",
      },
      {
        cmd: pythonBin,
        args: [join(ROOT, "examples/python/agent_claude.py")],
        expectVar: "ANTHROPIC_API_KEY",
      },
      {
        cmd: pythonBin,
        args: [join(ROOT, "examples/python/agent_gemini.py")],
        expectVar: "GEMINI_API_KEY",
      },
    ];

    for (const tc of missingEnvCases) {
      const proc = spawnSync(tc.cmd, tc.args, {
        encoding: "utf8",
        env: {
          PATH: process.env.PATH ?? "",
          PYTHONPATH: join(ROOT, "sdks/python/src"),
        },
      });
      assert(
        proc.status === 1,
        `Missing-env check expected exit 1 for ${tc.args.join(" ")}, got ${proc.status}`
      );
      assert(
        proc.stderr.includes("DOS_API_KEY") &&
          proc.stderr.includes(tc.expectVar) &&
          !proc.stderr.includes("Traceback") &&
          !proc.stderr.includes("    at "),
        `Missing-env stderr not clean for ${tc.args.join(" ")}: ${proc.stderr}`
      );
    }
  } finally {
    await new Promise((resolveClose) => agentServer.close(resolveClose));
  }
}

// 10. All 32 REST v1 Endpoints Loopback Conformance (TS + Python sync/async + Go + PHP + .NET + Java + Rust)
{
  const restApiKey = "dos_sk_conformance_mock_key";
  const catalogFixture = readJson("tests/conformance/fixtures/browse-catalog.valid.json");
  const MOCK_DOCX_BYTES = Buffer.from([
    0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00,
    0x08, 0x00, 0x00, 0x00, 0x21, 0x00, 0x80, 0xff,
    0xde, 0xad, 0xbe, 0xef, 0x00, 0x44, 0x4f, 0x53,
  ]);
  const expectedRestRoutes = [
    "GET /v1/law/catalog",
    "POST /v1/law/search",
    "GET /v1/law/article",
    "GET /v1/law/as-of",
    "POST /v1/law/effectiveness",
    "POST /v1/law/compare",
    "POST /v1/law/related",
    "POST /v1/law/recent-changes",
    "POST /v1/law/wiki/topics",
    "GET /v1/law/wiki/topics/hoa-don-dien-tu",
    "POST /v1/law/citations/verify",
    "POST /v1/law/compliance/obligations",
    "POST /v1/law/compliance/impact",
    "POST /v1/law/watch/subscriptions",
    "GET /v1/law/watch/subscriptions",
    "DELETE /v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010",
    "POST /v1/law/feedback",
    "GET /v1/law/annotations",
    "POST /v1/law/annotations",
    "DELETE /v1/law/annotations/01950000-0000-7000-8000-000000000020",
    "GET /v1/law/entitlements",
    "POST /v1/law/risk/lookup",
    "POST /v1/law/risk/invoice-check",
    "GET /v1/law/risk/watchlist",
    "POST /v1/law/risk/watchlist",
    "DELETE /v1/law/risk/watchlist/:id",
    "POST /v1/law/risk/corrections",
    "GET /v1/law/case-law",
    "GET /v1/law/case-law/:slug",
    "GET /v1/law/templates",
    "GET /v1/law/templates/:id",
    "GET /v1/law/templates/:id/docx",
    "GET /v1/law/hs-codes",
    "GET /v1/law/hs-codes/:code",
    "POST /v1/law/hs-codes/calculate",
    "GET /v1/law/procedures",
    "GET /v1/law/procedures/:codeOrSlug",
  ];
  const seenCatalogQuerySdks = new Set();
  const seenRestRoutes = {
    ts: new Set(),
    py: new Set(),
    go: new Set(),
    php: new Set(),
    dotnet: new Set(),
    java: new Set(),
    rust: new Set(),
    ruby: new Set(),
  };
  let activeRestSdk = "ts";
  const restServerErrors = [];

  const restServer = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const routeKey = `${req.method} ${parsedUrl.pathname}`;

    if (req.headers["authorization"] !== `Bearer ${restApiKey}`) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Unauthorized" } }));
      return;
    }
    const isDocxRoute = /^GET \/v1\/law\/templates\/[^/]+\/docx$/.test(routeKey);
    const acceptHeader = (req.headers["accept"] ?? "").toLowerCase();
    if (isDocxRoute) {
      if (!acceptHeader.includes("wordprocessingml.document")) {
        restServerErrors.push(
          `${activeRestSdk} ${routeKey}: missing DOCX Accept header (got ${req.headers["accept"]})`
        );
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "INVALID_REQUEST", message: "Missing DOCX Accept" } }));
        return;
      }
    } else if (req.headers["accept"] !== "application/json") {
      restServerErrors.push(`${activeRestSdk} ${routeKey}: missing Accept: application/json`);
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: "INVALID_REQUEST", message: "Missing Accept" } }));
      return;
    }
    const expectedUaPrefix = externalRunnerById[activeRestSdk]?.userAgentPrefix;
    if (
      expectedUaPrefix &&
      !(req.headers["user-agent"] ?? "").startsWith(expectedUaPrefix)
    ) {
      restServerErrors.push(
        `${activeRestSdk} ${routeKey}: expected User-Agent ${expectedUaPrefix}..., got ${req.headers["user-agent"]}`
      );
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: "INVALID_REQUEST", message: "Bad User-Agent" } }));
      return;
    }

    let body = {};
    if (req.method === "POST") {
      if (!(req.headers["content-type"] ?? "").includes("application/json")) {
        restServerErrors.push(`${activeRestSdk} ${routeKey}: missing Content-Type: application/json`);
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "INVALID_REQUEST", message: "Missing Content-Type" } }));
        return;
      }
      try {
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch (err) {
        restServerErrors.push(`${activeRestSdk} ${routeKey}: invalid JSON body (${err.message})`);
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "INVALID_REQUEST", message: "Invalid JSON" } }));
        return;
      }
    }

    const normalizedRouteKey = /^DELETE \/v1\/law\/risk\/watchlist\/[0-9a-f-]+$/i.test(routeKey)
      ? "DELETE /v1/law/risk/watchlist/:id"
      : /^GET \/v1\/law\/case-law\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(routeKey)
        ? "GET /v1/law/case-law/:slug"
        : isDocxRoute
          ? "GET /v1/law/templates/:id/docx"
          : /^GET \/v1\/law\/templates\/[^/]+$/.test(routeKey)
            ? "GET /v1/law/templates/:id"
            : /^GET \/v1\/law\/hs-codes\/(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/.test(routeKey)
              ? "GET /v1/law/hs-codes/:code"
              : /^GET \/v1\/law\/procedures\/[A-Za-z0-9._-]{1,200}$/.test(routeKey)
                ? "GET /v1/law/procedures/:codeOrSlug"
                : routeKey;
    const sendJson = (status, payload, extraHeaders = {}) => {
      seenRestRoutes[activeRestSdk].add(normalizedRouteKey);
      res.writeHead(status, { "content-type": "application/json", ...extraHeaders });
      res.end(JSON.stringify(payload));
    };

    const sp = parsedUrl.searchParams;
    const assertBody = (expected) => {
      if (!isDeepStrictEqual(body, expected)) {
        restServerErrors.push(
          `${activeRestSdk} ${routeKey} body mismatch: got ${rawBody}, want ${JSON.stringify(expected)}`
        );
      }
    };
    switch (routeKey) {
      case "GET /v1/law/catalog": {
        const hasQ = sp.has("q");
        const hasFullFilters = sp.has("doc_type");
        if (hasQ) {
          if (
            sp.get("q") !== "hóa đơn điện tử" ||
            sp.get("domain") !== "tax" ||
            sp.get("page") !== "1" ||
            sp.get("limit") !== "20"
          ) {
            restServerErrors.push(`${activeRestSdk} ${routeKey} q query mismatch: ${parsedUrl.search}`);
          }
          if (
            hasFullFilters &&
            (sp.get("doc_type") !== "nghi_dinh" ||
              sp.get("as_of_date") !== "2026-12-12" ||
              sp.get("status") !== "effective" ||
              sp.get("issuer") !== "Chính phủ" ||
              sp.get("year") !== "2020" ||
              sp.get("sort") !== "effective_desc" ||
              sp.get("scope") !== "all" ||
              sp.get("province") !== "ho-chi-minh")
          ) {
            restServerErrors.push(`${activeRestSdk} ${routeKey} full+q query mismatch: ${parsedUrl.search}`);
          }
          seenCatalogQuerySdks.add(activeRestSdk);
          sendJson(200, { ...catalogFixture, degraded: true }, { "cache-control": "no-store" });
          return;
        }
        if (
          sp.get("domain") !== "tax" ||
          sp.get("doc_type") !== "nghi_dinh" ||
          sp.get("as_of_date") !== "2026-12-12" ||
          sp.get("status") !== "effective" ||
          sp.get("issuer") !== "Chính phủ" ||
          sp.get("year") !== "2020" ||
          sp.get("sort") !== "effective_desc" ||
          sp.get("page") !== "1" ||
          sp.get("limit") !== "20" ||
          sp.get("scope") !== "all" ||
          sp.get("province") !== "ho-chi-minh"
        ) {
          restServerErrors.push(`${activeRestSdk} ${routeKey} query mismatch: ${parsedUrl.search}`);
        }
        sendJson(200, catalogFixture);
        return;
      }
      case "POST /v1/law/search":
        assertBody({
          query: "hóa đơn điện tử",
          domains: ["tax", "einvoice"],
          as_of_date: "2025-12-31",
          min_tier: "gold",
          limit: 10,
          scope: "all",
          province: "ha-noi",
          doc_type: "nd",
          status: "effective",
          issuer: "Chính phủ",
          year: 2020,
          search_in: "content",
        });
        sendJson(200, epFixtures[1].data);
        return;
      case "GET /v1/law/article":
        if (
          sp.get("node_uri") !== "vn/nd/2020/123-nd-cp/art-10/cl-2" ||
          sp.get("as_of_date") !== "2025-12-31"
        ) {
          restServerErrors.push(`${activeRestSdk} ${routeKey} query mismatch: ${parsedUrl.search}`);
        }
        sendJson(200, {
          breadcrumbs: [{ node_uri: "vn/nd/2020/123-nd-cp/art-10", heading: "Điều 10" }],
          evidence_pack: epFixtures[0].data,
        });
        return;
      case "GET /v1/law/as-of":
        if (
          sp.get("doc_uri") !== "vn/nd/2020/123-nd-cp" ||
          sp.get("as_of_date") !== "2025-12-31" ||
          sp.get("locale") !== "en"
        ) {
          restServerErrors.push(`${activeRestSdk} ${routeKey} query mismatch: ${parsedUrl.search}`);
        }
        sendJson(200, {
          doc_uri: "vn/nd/2020/123-nd-cp",
          as_of_date: "2025-12-31",
          consolidation_type: "synthesized",
          official_source_disclaimer: "Synthesized point-in-time view; verify against official Gazette.",
          evidence_pack: epFixtures[0].data,
        });
        return;
      case "POST /v1/law/effectiveness":
        assertBody({
          doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          as_of_date: "2025-12-31",
        });
        sendJson(200, {
          uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          as_of_date: "2025-12-31",
          effectiveness_status: "effective",
          valid_range: ["2022-07-01", "2026-07-01"],
          modifying_edges: [
            {
              edge_id: "01950000-0000-7000-8000-000000000201",
              relation_type: "amends",
              source_node_uri: "vn/nd/2025/70-nd-cp/art-1",
              effective_from: "2025-06-01",
            },
          ],
          warnings: [],
        });
        return;
      case "POST /v1/law/compare":
        assertBody({
          node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          date_a: "2025-01-01",
          date_b: "2026-07-01",
        });
        sendJson(200, {
          node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          date_a: "2025-01-01",
          date_b: "2026-07-01",
          version_a_id: "01950000-0000-7000-8000-000000000001",
          version_b_id: "01950000-0000-7000-8000-000000000002",
          changed: true,
          diff_hunks: [{ op: "replace", text_a: "Old clause text", text_b: "Updated clause text" }],
        });
        return;
      case "POST /v1/law/related":
        assertBody({
          doc_uri: "vn/nd/2020/123-nd-cp",
          relation_types: ["guides", "amends"],
          depth: 2,
        });
        sendJson(200, {
          root_doc_uri: "vn/nd/2020/123-nd-cp",
          depth: 2,
          edges: [
            {
              edge_id: "01950000-0000-7000-8000-000000000301",
              source_node_uri: "vn/tt/2021/78-2021-tt-btc",
              target_node_uri: "vn/nd/2020/123-nd-cp",
              relation_type: "guides",
              valid_range: ["2022-07-01", null],
              confidence: 0.98,
            },
          ],
        });
        return;
      case "POST /v1/law/recent-changes":
        assertBody({
          since_date: "2026-01-01",
          domains: ["tax"],
          impact_level: "high",
        });
        sendJson(200, {
          since_date: "2026-01-01",
          changes: [
            {
              doc_uri: "vn/nd/2020/123-nd-cp",
              doc_number: "123/2020/ND-CP",
              title: "Nghị định quy định về hóa đơn, chứng từ",
              change_type: "amended",
              effective_from: "2026-06-01",
              impact_level: "high",
              preliminary: false,
              domains: ["tax", "einvoice"],
            },
          ],
        });
        return;
      case "POST /v1/law/wiki/topics":
        assertBody({ slug_or_query: "hoa-don-dien-tu" });
        sendJson(200, {
          page_id: "01950000-0000-7000-8000-000000000099",
          slug: "hoa-don-dien-tu",
          category: "tax",
          title: "Hóa đơn điện tử",
          summary_md: "## Tổng quan\nQuy định tại Nghị định 123/2020/NĐ-CP.",
          as_of_date: "2025-12-31",
          verification_status: "verified",
          staleness_reason: null,
          source_version_ids: ["01950000-0000-7000-8000-000000000001"],
        });
        return;
      case "GET /v1/law/wiki/topics/hoa-don-dien-tu":
        if (sp.get("include_stale") !== "true") {
          restServerErrors.push(`${activeRestSdk} ${routeKey} query mismatch: ${parsedUrl.search}`);
        }
        sendJson(200, {
          page_id: "01950000-0000-7000-8000-000000000099",
          slug: "hoa-don-dien-tu",
          category: "tax",
          title: "Hóa đơn điện tử",
          summary_md: "## Tổng quan\nQuy định tại Nghị định 123/2020/NĐ-CP.",
          as_of_date: "2025-12-31",
          verification_status: "verified",
          staleness_reason: null,
          source_version_ids: ["01950000-0000-7000-8000-000000000001"],
        });
        return;
      case "POST /v1/law/citations/verify":
        assertBody({
          claim_text: "Hóa đơn điện tử từ máy tính tiền",
          cited_doc_number: "123/2020/ND-CP",
          cited_article: "Điều 10",
          as_of_date: "2025-12-31",
        });
        sendJson(200, {
          verdict: "supported",
          citation_exists: true,
          effective_on_date: true,
          evidence_pack: epFixtures[0].data,
        });
        return;
      case "POST /v1/law/compliance/obligations":
        assertBody({
          entity_profile: { entity_type: "sme", tax_method: "deduction" },
          period_ym: "2026-07",
        });
        sendJson(200, {
          period_ym: "2026-07",
          obligations: [
            {
              rule_id: "01950000-0000-7000-8000-000000000401",
              rule_code: "VAT_MONTHLY_FILING",
              domain: "tax",
              title: "Nộp tờ khai thuế GTGT",
              due_date: "2026-08-20",
              status: "human_approved",
              source_version_ids: ["01950000-0000-7000-8000-000000000001"],
              details_jsonb: { frequency: "monthly" },
            },
          ],
          warnings: [],
        });
        return;
      case "POST /v1/law/compliance/impact": {
        if ("tenant_org_id" in body) {
          restServerErrors.push(`${activeRestSdk} ${routeKey} leaked tenant_org_id: ${rawBody}`);
        }
        const targetUri =
          typeof body.node_uri === "string"
            ? body.node_uri
            : typeof body.doc_uri === "string"
              ? body.doc_uri
              : "vn/nd/2020/123-nd-cp/art-10/cl-2";
        sendJson(200, {
          target_uri: targetUri,
          date_a: typeof body.date_a === "string" ? body.date_a : "2025-01-01",
          date_b: typeof body.date_b === "string" ? body.date_b : "2026-07-01",
          impact_level: "high",
          impact_basis: "mapped_obligations",
          added_obligations: [
            {
              rule_id: "01950000-0000-7000-8000-000000000411",
              rule_code: "EINVOICE_POS_SYNC_2025",
              domain: "e-invoices",
              title: "Hóa đơn điện tử khởi tạo từ máy tính tiền",
              due_date: "2026-07-20",
              status: "human_approved",
              source_version_ids: ["01950000-0000-7000-8000-000000000001"],
              details_jsonb: { legal_basis: "70/2025/NĐ-CP" },
            },
          ],
          modified_obligations: [],
          removed_obligations: [],
          affected_rule_codes: ["EINVOICE_POS_SYNC_2025"],
          action_items: ["Cập nhật quy trình hóa đơn điện tử từ máy tính tiền."],
          transition_notes: ["Áp dụng cho kỳ tuân thủ 2026."],
          diff_summary: {
            node_uri: targetUri,
            version_a_id: "01950000-0000-7000-8000-000000000001",
            version_b_id: "01950000-0000-7000-8000-000000000002",
            changed: true,
            added_hunks: 1,
            deleted_hunks: 0,
            replaced_hunks: 0,
            amending_doc_number: "70/2025/NĐ-CP",
            amending_doc_uri: "vn/nd/2025/70-nd-cp",
            amendment_effective_date: "2025-06-01",
            operative_amending_acts: [
              {
                doc_uri: "vn/nd/2025/70-nd-cp",
                doc_number: "70/2025/NĐ-CP",
                effective_date: "2025-06-01",
                relation_type: "amends",
                affected_node_uris: [targetUri],
              },
            ],
            consolidated_source_doc_number: "01/VBHN-BTC",
            consolidated_source_doc_uri: "vn/vbhn/2025/01-vbhn-btc",
            consolidated_source_effective_date: "2025-06-15",
          },
          source_version_ids: [
            "01950000-0000-7000-8000-000000000001",
            "01950000-0000-7000-8000-000000000002",
          ],
          human_review_required: true,
          warnings: [],
        });
        return;
      }
      case "POST /v1/law/watch/subscriptions":
        if ("tenant_org_id" in body) {
          restServerErrors.push(`${activeRestSdk} ${routeKey} leaked tenant_org_id: ${rawBody}`);
        }
        assertBody({
          domains: ["tax"],
          doc_uris: ["vn/nd/2020/123-nd-cp"],
          webhook_url: "https://example.com/hook",
        });
        sendJson(201, {
          subscription_id: "01950000-0000-7000-8000-000000000010",
          domains: ["tax"],
          doc_uris: ["vn/nd/2020/123-nd-cp"],
          entity_profile_id: null,
          webhook_url_host: "example.com",
          signing_secret_once: "whsec_generated_123456789012345678901234",
          created_at: "2026-12-10T02:00:00Z",
        });
        return;
      case "GET /v1/law/watch/subscriptions":
        sendJson(200, {
          subscriptions: [
            {
              subscription_id: "01950000-0000-7000-8000-000000000010",
              domains: ["tax"],
              doc_uris: ["vn/nd/2020/123-nd-cp"],
              entity_profile_id: null,
              webhook_url_host: "example.com",
              active: true,
              created_at: "2026-12-10T02:00:00Z",
            },
          ],
        });
        return;
      case "DELETE /v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010":
        sendJson(200, { deleted: true });
        return;
      case "POST /v1/law/feedback":
        assertBody({
          category: "text_error",
          summary: "Clause 2 wording differs from official gazette PDF.",
          node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          practitioner_role: "accountant",
        });
        sendJson(201, {
          ticketId: "01950000-0000-7000-8000-000000000030",
          status: "queued_for_review",
          submittedAt: "2026-12-10T02:00:00Z",
          category: "text_error",
          sanitizedTarget: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          previewMode: false,
        });
        return;
      case "GET /v1/law/annotations":
        sendJson(200, [
          {
            id: "01950000-0000-7000-8000-000000000020",
            kind: "bookmark",
            nodeUri: "vn/nd/2020/123-nd-cp/art-10",
            title: "Bookmark",
            updatedAt: "2026-12-10T02:00:00Z",
          },
        ]);
        return;
      case "POST /v1/law/annotations":
        assertBody({
          kind: "bookmark",
          node_uri: "vn/nd/2020/123-nd-cp/art-10",
          title: "E-invoice",
          note_body: "Key provision",
        });
        sendJson(201, {
          id: "01950000-0000-7000-8000-000000000020",
          kind: "bookmark",
          nodeUri: "vn/nd/2020/123-nd-cp/art-10",
          title: "E-invoice",
          noteBody: "Key provision",
          updatedAt: "2026-12-10T02:00:00Z",
        });
        return;
      case "DELETE /v1/law/annotations/01950000-0000-7000-8000-000000000020":
        sendJson(200, { deleted: true });
        return;
      case "GET /v1/law/entitlements":
        sendJson(200, {
          tier: "usage_based_cloud",
          watchlist_plan: "business",
          watchlist_max_msts: 200,
          can_write: true,
        });
        return;
      case "POST /v1/law/risk/lookup": {
        if (parsedUrl.search !== "") {
          restServerErrors.push(`${activeRestSdk} ${routeKey}: MUST NOT send query params`);
        }
        const tc = typeof body.tax_code === "string" ? body.tax_code : "0101234567";
        sendJson(200, {
          tax_code: tc,
          evaluated_at: "2026-12-17T08:00:00Z",
          entity_profile: {
            entity_kind: tc.length === 12 ? "household" : tc.includes("-") ? "branch" : "enterprise",
            official_name: "CONG TY TNHH CONFORMANCE",
            official_address: "Ha Noi",
            tax_department: "Cuc Thue Ha Noi",
            tax_status_code: "00",
            tax_status_verbatim: "NNT dang hoat dong",
            primary_industry: { code: "4690", name: "Ban buon tong hop" },
            industries: [{ code: "4690", name: "Ban buon tong hop" }],
            provider: "casso_idkit",
            degraded: false,
            fetched_at: "2026-12-17T08:00:00Z",
          },
          overall_status: "no_adverse_record",
          confirmed_signals: [],
          upcoming_notices: [],
          fuzzy_candidates: [],
          official_deep_links: {
            gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
            gdt_invoice_risk_lookup: "https://tracuuhoadon.gdt.gov.vn/",
            gdt_public_disclosure: "https://congkhaithongtin.gdt.gov.vn/",
            moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
            procurement_violators: "https://muasamcong.mof.gov.vn/",
            court_judgments_search: "https://congbobanan.toaan.gov.vn/",
          },
          coverage_disclaimers: ["Conformance mock disclaimer."],
        });
        return;
      }
      case "POST /v1/law/risk/invoice-check": {
        const tc = typeof body.tax_code === "string" ? body.tax_code : "0101234567";
        const invDate = typeof body.invoice_date === "string" ? body.invoice_date : "2026-03-15";
        const threshold = invDate < "2025-07-01" ? 20000000 : 5000000;
        sendJson(200, {
          tax_code: tc,
          invoice_date: invDate,
          temporal_verdict: "no_notice_recorded_verify_directly",
          applicable_regime: {
            regime_label: "Law 48/2024/QH15",
            gate4_approved: true,
            cashless_threshold_vnd: threshold,
            cashless_proof_required: "mandatory",
          },
          earliest_subsequent_adverse_notice_date: null,
          triggering_notices: [],
          statutory_citations: [
            {
              node_uri: "vn/luat/2024/48-2024-qh15/art-14",
              doc_number: "48/2024/QH15",
              heading: "Dieu 14",
            },
          ],
          explanatory_dossier_checklist: [],
          warnings: [],
          business_risk_summary: {
            tax_code: tc,
            evaluated_at: "2026-12-17T08:00:00Z",
            entity_profile: {
              entity_kind: "enterprise",
              official_name: "CONG TY TNHH CONFORMANCE",
              official_address: "Ha Noi",
              tax_department: "Cuc Thue Ha Noi",
              tax_status_code: "00",
              tax_status_verbatim: "NNT dang hoat dong",
              primary_industry: null,
              industries: [],
              provider: "casso_idkit",
              degraded: false,
              fetched_at: "2026-12-17T08:00:00Z",
            },
            overall_status: "no_adverse_record",
            confirmed_signals: [],
            fuzzy_candidates: [],
            official_deep_links: {
              gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
              gdt_invoice_risk_lookup: "https://tracuuhoadon.gdt.gov.vn/",
              gdt_public_disclosure: "https://congkhaithongtin.gdt.gov.vn/",
              moj_secured_transactions: "https://dktructuyen.moj.gov.vn/",
              procurement_violators: "https://muasamcong.mof.gov.vn/",
              court_judgments_search: "https://congbobanan.toaan.gov.vn/",
            },
            coverage_disclaimers: ["Conformance mock disclaimer."],
          },
        });
        return;
      }
      case "GET /v1/law/risk/watchlist":
        sendJson(200, {
          subscription_id: "01950000-0000-7000-8000-000000000010",
          items: [
            {
              item_id: "01950000-0000-7000-8000-000000000030",
              subscription_id: "01950000-0000-7000-8000-000000000010",
              tax_code: "0101234567",
              label: "Vendor A",
              last_tax_status_code: "00",
              last_active_risk_count: 0,
              last_risk_digest: null,
              last_checked_at: "2026-12-17T08:00:00Z",
              created_at: "2026-12-01T08:00:00Z",
              updated_at: "2026-12-17T08:00:00Z",
            },
          ],
          total: 1,
          watchlist_plan: "business",
          watchlist_max_msts: 200,
          sweep_cadence: "daily",
        });
        return;
      case "POST /v1/law/risk/watchlist": {
        const firstTc = body.items?.[0]?.tax_code ?? "0101234567";
        const firstLabel = body.items?.[0]?.label ?? null;
        sendJson(201, {
          subscription_id: "01950000-0000-7000-8000-000000000010",
          added: [
            {
              item_id: "01950000-0000-7000-8000-000000000030",
              subscription_id: "01950000-0000-7000-8000-000000000010",
              tax_code: firstTc,
              label: firstLabel,
              last_tax_status_code: null,
              last_active_risk_count: 0,
              last_risk_digest: null,
              last_checked_at: null,
              created_at: "2026-12-17T08:00:00Z",
              updated_at: "2026-12-17T08:00:00Z",
            },
          ],
          skipped_duplicates: [],
          total_watched: 1,
          watchlist_max_msts: 200,
        });
        return;
      }
      case "POST /v1/law/risk/corrections": {
        const tc = typeof body.tax_code === "string" ? body.tax_code : "0101234567";
        sendJson(201, {
          request_id: "01950000-0000-7000-8000-000000000050",
          tax_code: tc,
          status: "open",
          created_at: "2026-12-17T08:05:00Z",
        });
        return;
      }
      case "GET /v1/law/case-law": {
        const domain = sp.get("domain") || "dan-su";
        const status = sp.get("status") || "active";
        const page = Number(sp.get("page") || "1");
        const limit = Number(sp.get("limit") || "10");
        sendJson(200, {
          items: [
            {
              id: "01960000-0000-7000-8000-000000000001",
              slug: "an-le-so-01-2016-al",
              precedent_number: "Án lệ số 01/2016/AL",
              title: "Về vụ án Giết người",
              decision_number: "220/QĐ-CA",
              promulgated_date: "2016-04-06",
              effective_date: "2016-06-01",
              status,
              domain_slug: domain,
              legal_issue: "Xác định đồng phạm trong vụ án hình sự.",
              situation_summary: "Tình huống án lệ về đồng phạm.",
              legal_solution: "Giải pháp pháp lý theo Án lệ số 01/2016/AL.",
              source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001",
              updated_at: "2026-12-18T00:00:00Z",
              legal_basis_count: 1,
              linked_legal_basis_count: 1,
            },
          ],
          total: 1,
          page,
          limit,
          facets: {
            domains: [{ domain_slug: domain, count: 1 }],
            statuses: [{ status, count: 1 }],
            years: [{ year: 2016, count: 1 }],
          },
        });
        return;
      }
      case "GET /v1/law/hs-codes": {
        const chapterParam = sp.get("chapter");
        const sampleCode =
          chapterParam === "85"
            ? "85171300"
            : chapterParam === "09"
              ? "09012110"
              : "84713020";
        const formatted = `${sampleCode.slice(0, 4)}.${sampleCode.slice(4, 6)}.${sampleCode.slice(6, 8)}`;
        const asOf = sp.get("as_of") || sp.get("as_of_date") || "2026-12-21";
        const page = Number(sp.get("page") || 1);
        const limit = Number(sp.get("limit") || 20);
        sendJson(200, {
          items: [
            {
              code: sampleCode,
              code_formatted: formatted,
              parent_code: sampleCode.slice(0, 6),
              level: 8,
              chapter: sampleCode.slice(0, 2),
              description_vi: "Hàng hóa mẫu biểu thuế XNK",
              description_en: "Sample Vietnam HS tariff line",
              unit_vi: "Chiếc",
              unit_en: "Unit",
              source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
              source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160755",
              valid_range: ["2023-07-15", null],
              updated_at: "2026-12-21T00:00:00Z",
              mfn_rate_pct: 5,
              mfn_rate_text: "5%",
              best_fta_regime: "EVFTA",
              best_fta_rate_pct: 0,
              best_fta_rate_text: "0%",
              best_fta_co_form: "EUR.1 / REX",
            },
          ],
          total: 1,
          page,
          limit,
          as_of: asOf,
        });
        break;
      }
      case "GET /v1/law/procedures": {
        const q = sp.get("q") || null;
        const level = sp.get("level") || null;
        const agencyCode = sp.get("agency_code") || null;
        const category = sp.get("category") || null;
        const fullProcessRaw = sp.get("full_process");
        const fullProcess =
          fullProcessRaw === "true" || fullProcessRaw === "1"
            ? true
            : fullProcessRaw === "false" || fullProcessRaw === "0"
              ? false
              : null;
        const page = Number(sp.get("page") || 1);
        const pageSize = Number(sp.get("page_size") || 20);
        sendJson(200, {
          items: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              dvcqg_id: "1002044",
              procedure_code: "1.002044",
              slug: "dang-ky-thanh-lap-doanh-nghiep",
              name: "Đăng ký thành lập doanh nghiệp",
              formality_type: "TTHC",
              state: "active",
              decision_number: "123/QĐ-BTC",
              decision_date: "2025-01-15",
              publication_date: "2025-01-20",
              promulgating_agency_code: agencyCode || "G12",
              promulgating_agency_name: "Bộ Tài chính",
              executing_agencies: "Sở Tài chính",
              is_ministry: level === "ministry",
              is_province: level !== "ministry" && level !== "ward",
              is_ward: level === "ward",
              is_other_agency: false,
              is_full_process: fullProcess ?? true,
              is_non_territorial: false,
              is_offline_only: false,
              categories: [category || "Đăng ký doanh nghiệp"],
              source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
              source_updated_at: "2026-12-20T00:00:00Z",
              legal_basis_count: 1,
              linked_legal_basis_count: 1,
              has_drift_alert: false,
            },
          ],
          pagination: {
            page,
            page_size: pageSize,
            total_items: 1,
            total_pages: 1,
          },
          filters: {
            q,
            level,
            agency_code: agencyCode,
            category,
            full_process: fullProcess,
          },
        });
        break;
      }
      case "POST /v1/law/hs-codes/calculate": {
        const hsCode = String(body.hs_code || "84713020").replace(/[.\s]/g, "");
        const formatted =
          hsCode.length === 8
            ? `${hsCode.slice(0, 4)}.${hsCode.slice(4, 6)}.${hsCode.slice(6, 8)}`
            : hsCode;
        const cifValue = Number(body.cif_value || 10000);
        const currency = body.currency || "VND";
        const exRate = currency === "USD" ? Number(body.exchange_rate_vnd || 25400) : null;
        const cifVnd = currency === "USD" ? Math.round(cifValue * exRate) : cifValue;
        const regime = body.regime || "MFN";
        const dutyRatePct = regime === "EVFTA" ? 0 : 5;
        const importDutyVnd = Math.round((cifVnd * dutyRatePct) / 100);
        const sctRatePct = body.sct_rate_pct !== undefined ? Number(body.sct_rate_pct) : null;
        const sctVnd = sctRatePct ? Math.round(((cifVnd + importDutyVnd) * sctRatePct) / 100) : 0;
        const vatRatePct = body.vat_rate_pct !== undefined ? Number(body.vat_rate_pct) : 10;
        const vatVnd = Math.round(((cifVnd + importDutyVnd + sctVnd) * vatRatePct) / 100);
        const totalTaxVnd = importDutyVnd + sctVnd + vatVnd;
        sendJson(200, {
          hs_code: hsCode,
          code_formatted: formatted,
          description_vi: "Hàng hóa mẫu biểu thuế XNK",
          regime,
          co_form: regime === "EVFTA" ? "EUR.1 / REX" : null,
          as_of: body.as_of || "2026-12-21",
          cif_value: cifValue,
          currency,
          exchange_rate_vnd: exRate,
          cif_value_vnd: cifVnd,
          import_duty_rate_pct: dutyRatePct,
          import_duty_rate_text: `${dutyRatePct}%`,
          import_duty_vnd: importDutyVnd,
          sct_rate_pct: sctRatePct,
          sct_vnd: sctVnd,
          vat_rate_pct: vatRatePct,
          vat_rate_text: `${vatRatePct}%`,
          vat_vnd: vatVnd,
          total_tax_vnd: totalTaxVnd,
          landed_cost_vnd: cifVnd + totalTaxVnd,
          source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
          notes: "Ước tính theo Nghị định 26/2023/NĐ-CP",
        });
        break;
      }
      case "GET /v1/law/templates": {
        const q = sp.get("q");
        const domain = sp.get("domain");
        const sourceType = sp.get("source_type") || "all";
        const status = sp.get("status") || "all";
        const asOfDate = sp.get("as_of_date") || "2026-12-20";
        const page = Number(sp.get("page") || "1");
        const limit = Number(sp.get("limit") || "10");
        sendJson(200, {
          items: [
            {
              id: "proc:1.000123-mau-01",
              title: "Đơn đề nghị cấp giấy chứng nhận đăng ký doanh nghiệp",
              form_code: "Mẫu số 01",
              source_type: "procedure_attachment",
              domain: "Doanh nghiệp",
              issuing_body: "Bộ Kế hoạch và Đầu tư",
              legal_basis_doc_uri: "vn/nd/2021/01-2021-nd-cp",
              legal_basis_doc_number: "01/2021/NĐ-CP",
              effectiveness_status: "valid",
              download_url: "https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx",
              file_type: "docx",
              reader_node_uri: "vn/nd/2021/01-2021-nd-cp/app-1",
              procedure_code: "1.000123",
              procedure_slug: "dang-ky-doanh-nghiep",
              procedure_name: "Đăng ký thành lập doanh nghiệp",
              updated_at: "2026-12-20T00:00:00Z",
            },
          ],
          pagination: { page, limit, total_items: 1, total_pages: 1 },
          as_of_date: asOfDate,
          filters: { q, domain, source_type: sourceType, status },
          counts_by_source: { all: 1, procedure: 1, appendix: 0 },
          available_domains: ["Doanh nghiệp"],
        });
        return;
      }
      default: {
        const docxMatch = /^GET \/v1\/law\/templates\/([^/]+)\/docx$/.exec(routeKey);
        if (docxMatch) {
          let decodedId = "";
          try {
            decodedId = decodeURIComponent(docxMatch[1]);
          } catch {
            decodedId = "";
          }
          if (/^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/.test(decodedId)) {
            seenRestRoutes[activeRestSdk].add(normalizedRouteKey);
            res.writeHead(200, {
              "content-type":
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              "content-disposition": 'attachment; filename="hdld-xac-dinh-thoi-han.docx"',
              "x-request-id": "req_conformance_docx_01",
            });
            res.end(MOCK_DOCX_BYTES);
            return;
          }
          res.writeHead(400, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              error: { code: "INVALID_REQUEST", message: `Invalid curated template id ${decodedId}` },
            })
          );
          return;
        }
        const templateMatch = /^GET \/v1\/law\/templates\/([^/]+)$/.exec(routeKey);
        if (templateMatch) {
          let decodedId = templateMatch[1];
          try {
            decodedId = decodeURIComponent(decodedId);
          } catch {
            // keep raw
          }
          if (/^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$/.test(decodedId)) {
            const asOfDate = sp.get("as_of_date") || "2026-12-20";
            sendJson(200, {
              id: decodedId,
              title: "Đơn đề nghị cấp giấy chứng nhận đăng ký doanh nghiệp",
              form_code: "Mẫu số 01",
              source_type: "procedure_attachment",
              domain: "Doanh nghiệp",
              issuing_body: "Bộ Kế hoạch và Đầu tư",
              legal_basis_doc_uri: "vn/nd/2021/01-2021-nd-cp",
              legal_basis_doc_number: "01/2021/NĐ-CP",
              effectiveness_status: "valid",
              download_url: "https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx",
              file_type: "docx",
              reader_node_uri: "vn/nd/2021/01-2021-nd-cp/app-1",
              procedure_code: "1.000123",
              procedure_slug: "dang-ky-doanh-nghiep",
              procedure_name: "Đăng ký thành lập doanh nghiệp",
              updated_at: "2026-12-20T00:00:00Z",
              as_of_date: asOfDate,
              file_name: "mau-01.docx",
              component_name: "Hồ sơ đăng ký doanh nghiệp",
              preview_text: "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM...",
              legal_bases: [
                {
                  doc_uri: "vn/nd/2021/01-2021-nd-cp",
                  doc_number: "01/2021/NĐ-CP",
                  doc_title: "Nghị định về đăng ký doanh nghiệp",
                  effectiveness_status: "valid",
                },
              ],
              source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
            });
            return;
          }
        }
        const procDetailMatch = /^GET \/v1\/law\/procedures\/([A-Za-z0-9._-]{1,200})$/.exec(routeKey);
        if (procDetailMatch) {
          const codeOrSlug = procDetailMatch[1];
          const asOfDate = sp.get("as_of_date") || "2025-07-01";
          sendJson(200, {
            id: "11111111-1111-4111-8111-111111111111",
            dvcqg_id: "1002044",
            procedure_code: codeOrSlug,
            slug: "dang-ky-thanh-lap-doanh-nghiep",
            name: "Đăng ký thành lập doanh nghiệp",
            formality_type: "TTHC",
            state: "active",
            decision_number: "123/QĐ-BTC",
            decision_date: "2025-01-15",
            publication_date: "2025-01-20",
            promulgating_agency_code: "G12",
            promulgating_agency_name: "Bộ Tài chính",
            executing_agencies: "Sở Tài chính",
            is_ministry: true,
            is_province: false,
            is_ward: false,
            is_other_agency: false,
            is_full_process: true,
            is_non_territorial: false,
            is_offline_only: false,
            categories: ["Đăng ký doanh nghiệp"],
            source_url: `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${codeOrSlug}`,
            source_updated_at: "2026-12-20T00:00:00Z",
            legal_basis_count: 1,
            linked_legal_basis_count: 1,
            has_drift_alert: false,
            executing_agencies_details: [{ id: "1", code: "G12", name: "Bộ Tài chính" }],
            categories_details: [{ id: "1", code: "DKDN", name: "Đăng ký doanh nghiệp" }],
            subject_types: [{ id: "1", code: "DN", name: "Doanh nghiệp" }],
            results: [{ id: "1", code: "GCN", name: "Giấy chứng nhận đăng ký doanh nghiệp" }],
            execution_methods: [
              {
                submission_method: "Trực tuyến",
                processing_time: 3,
                processing_time_unit: "Ngày làm việc",
                description: "Nộp hồ sơ qua Cổng Dịch vụ công Quốc gia",
                fees: [{ type: "Lệ phí", value: 0, currency_name: "VND", description: "Miễn lệ phí trực tuyến" }],
              },
            ],
            execution_steps: [
              { step_order: 1, name: "Nộp hồ sơ", description: "Nộp hồ sơ trực tuyến trên DVCQG" },
            ],
            execution_cases: [
              {
                name: "Đăng ký mới",
                profile_components: [
                  {
                    profile_component_id: "pc-1",
                    code: "GDN",
                    name: "Giấy đề nghị đăng ký doanh nghiệp",
                    original_qty: 1,
                    copy_qty: 0,
                    required: true,
                    attachments: [{ id: "att-1", file_name: "giay-de-nghi.docx" }],
                  },
                ],
              },
            ],
            requirements_and_conditions: "Doanh nghiệp đáp ứng điều kiện theo Luật Doanh nghiệp.",
            legal_bases: [
              {
                id: "22222222-2222-4222-8222-222222222222",
                raw_code: "01/2021/NĐ-CP",
                doc_number: "01/2021/NĐ-CP",
                title: "Nghị định về đăng ký doanh nghiệp",
                ordinal: 0,
                doc_uri: "vn/nd/2021/01-2021-nd-cp",
                linked_doc_title: "Nghị định về đăng ký doanh nghiệp",
                effectiveness_status: "effective",
                is_partially_repealed: false,
                drift_alert: false,
                drift_severity: null,
                drift_message: null,
              },
            ],
            attachments: [
              {
                id: "33333333-3333-4333-8333-333333333333",
                dvcqg_file_id: "dvcqg-file-1",
                file_name: "giay-de-nghi.docx",
                component_name: "Giấy đề nghị đăng ký doanh nghiệp",
                case_name: "Đăng ký mới",
                storage_uri: null,
                mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                byte_size: 1024,
                ordinal: 0,
              },
            ],
            as_of_date: asOfDate,
            content_sha256: "a".repeat(64),
          });
          return;
        }
        const hsDetailMatch = /^GET \/v1\/law\/hs-codes\/((?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8}))$/.exec(routeKey);
        if (hsDetailMatch) {
          const code = hsDetailMatch[1];
          const formatted =
            code.length === 8
              ? `${code.slice(0, 4)}.${code.slice(4, 6)}.${code.slice(6, 8)}`
              : code.length === 6
                ? `${code.slice(0, 4)}.${code.slice(4, 6)}`
                : code;
          const asOf = sp.get("as_of") || sp.get("as_of_date") || "2026-12-21";
          const evftaRate = {
            id: "01970000-0000-7000-8000-000000000001",
            hs_code: code,
            regime: "EVFTA",
            rate_pct: 0,
            rate_text: "0%",
            in_quota_rate_pct: null,
            out_quota_rate_pct: null,
            co_form: "EUR.1 / REX",
            source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
            source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158301",
            notes: "Ưu đãi EVFTA",
            effective_year: 2026,
            valid_range: ["2023-01-01", null],
            updated_at: "2026-12-21T00:00:00Z",
            is_overlay: false,
          };
          sendJson(200, {
            code,
            code_formatted: formatted,
            parent_code: code.length > 2 ? code.slice(0, code.length - 2) : null,
            level: code.length,
            chapter: code.slice(0, 2),
            description_vi: "Hàng hóa mẫu biểu thuế XNK",
            description_en: "Sample Vietnam HS tariff line",
            unit_vi: "Chiếc",
            unit_en: "Unit",
            source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
            source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160755",
            valid_range: ["2023-07-15", null],
            updated_at: "2026-12-21T00:00:00Z",
            mfn_rate_pct: 5,
            mfn_rate_text: "5%",
            best_fta_regime: "EVFTA",
            best_fta_rate_pct: 0,
            best_fta_rate_text: "0%",
            best_fta_co_form: "EUR.1 / REX",
            breadcrumb: [],
            children: [],
            rates: [evftaRate],
            best_preferential_rate: evftaRate,
            as_of: asOf,
          });
          return;
        }
        const caseLawMatch = /^GET \/v1\/law\/case-law\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(routeKey);
        if (caseLawMatch) {
          sendJson(200, {
            id: "01960000-0000-7000-8000-000000000001",
            slug: caseLawMatch[1],
            precedent_number: "Án lệ số 01/2016/AL",
            title: "Về vụ án Giết người",
            decision_number: "220/QĐ-CA",
            promulgated_date: "2016-04-06",
            effective_date: "2016-06-01",
            status: "active",
            domain_slug: "dan-su",
            legal_issue: "Xác định đồng phạm trong vụ án hình sự.",
            situation_summary: "Tình huống án lệ về đồng phạm.",
            legal_solution: "Giải pháp pháp lý theo Án lệ số 01/2016/AL.",
            source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001",
            updated_at: "2026-12-18T00:00:00Z",
            legal_basis_count: 1,
            linked_legal_basis_count: 1,
            full_text: "Toàn văn Án lệ số 01/2016/AL do Hội đồng Thẩm phán TANDTC công bố.",
            legal_bases: [
              {
                id: "01960000-0000-7000-8000-000000000010",
                citation_text: "Điều 93 Bộ luật Hình sự năm 1999",
                doc_uri: "vn/bl/2015/100-2015-qh13",
                node_uri: "vn/bl/2015/100-2015-qh13/art-123",
                linked_doc_title: "Bộ luật Hình sự",
                ordinal: 0,
              },
            ],
          });
          return;
        }
        const delWlMatch = /^DELETE \/v1\/law\/risk\/watchlist\/([0-9a-f-]+)$/i.exec(routeKey);
        if (delWlMatch) {
          sendJson(200, {
            deleted: true,
            item_id: delWlMatch[1],
            tax_code: "0101234567",
            total_watched: 0,
          });
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: `Unknown route ${routeKey}` } }));
      }
    }
  });

  await new Promise((resolveListen) => restServer.listen(0, "127.0.0.1", resolveListen));
  const { port } = restServer.address();
  const restBaseUrl = `http://127.0.0.1:${port}/v1/law`;

  try {
    // 10a. TypeScript DosLawClient across all 19 REST v1 endpoints
    activeRestSdk = "ts";
    const tsClient = new DosLawClient({ apiKey: restApiKey, baseUrl: restBaseUrl, maxRetries: 0 });
    const tsCat = await tsClient.browseCatalog({
      domain: "tax",
      doc_type: "nghi_dinh",
      as_of_date: "2026-12-12",
      status: "effective",
      issuer: "Chính phủ",
      year: 2020,
      sort: "effective_desc",
      page: 1,
      limit: 20,
      scope: "all",
      province: "ho-chi-minh",
      q: "   ",
    });
    assert(tsCat.items.length === 3 && tsCat.facets.total_documents === 3 && tsCat.degraded === undefined, "TS browseCatalog whitespace-q omission failed");
    const tsCatQ = await tsClient.browseCatalog({
      domain: "tax",
      doc_type: "nghi_dinh",
      as_of_date: "2026-12-12",
      status: "effective",
      issuer: "Chính phủ",
      year: 2020,
      sort: "effective_desc",
      page: 1,
      limit: 20,
      scope: "all",
      province: "ho-chi-minh",
      q: "  hóa đơn điện tử  ",
    });
    assert(tsCatQ.items.length === 3 && tsCatQ.degraded === true, "TS browseCatalog q + degraded round-trip failed");
    let tsCatOverlongRejected = false;
    try {
      await tsClient.browseCatalog({ q: "a".repeat(161) });
    } catch {
      tsCatOverlongRejected = true;
    }
    assert(tsCatOverlongRejected, "TS browseCatalog must reject q > 160 chars client-side");
    const tsSearch = await tsClient.searchLaws({
      query: "hóa đơn điện tử",
      domains: ["tax", "einvoice"],
      as_of_date: "2025-12-31",
      min_tier: "gold",
      limit: 10,
      scope: "all",
      province: "ha-noi",
      doc_type: "nd",
      status: "effective",
      issuer: "Chính phủ",
      year: 2020,
      search_in: "content",
    });
    assert(tsSearch.evidence.length === 3, "TS searchLaws failed");
    const tsArt = await tsClient.getArticle({ node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2", as_of_date: "2025-12-31" });
    assert(tsArt.breadcrumbs.length === 1, "TS getArticle failed");
    const tsAsOf = await tsClient.getLawAsOf({ doc_uri: "vn/nd/2020/123-nd-cp", as_of_date: "2025-12-31", locale: "en" });
    assert(tsAsOf.consolidation_type === "synthesized", "TS getLawAsOf failed");
    const tsEff = await tsClient.checkEffectiveness({ doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2", as_of_date: "2025-12-31" });
    assert(tsEff.effectiveness_status === "effective", "TS checkEffectiveness failed");
    const tsCmp = await tsClient.compareVersions({ node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2", date_a: "2025-01-01", date_b: "2026-07-01" });
    assert(tsCmp.changed === true, "TS compareVersions failed");
    const tsRel = await tsClient.getRelatedLaws({ doc_uri: "vn/nd/2020/123-nd-cp", relation_types: ["guides", "amends"], depth: 2 });
    assert(tsRel.edges.length === 1, "TS getRelatedLaws failed");
    const tsChg = await tsClient.getRecentChanges({ since_date: "2026-01-01", domains: ["tax"], impact_level: "high" });
    assert(tsChg.changes.length === 1, "TS getRecentChanges failed");
    const tsWikiPost = await tsClient.getWikiTopic({ slug_or_query: "hoa-don-dien-tu" });
    assert(tsWikiPost.slug === "hoa-don-dien-tu", "TS getWikiTopic failed");
    const tsWikiGet = await tsClient.getWikiTopicBySlug("hoa-don-dien-tu", { include_stale: true });
    assert(tsWikiGet.slug === "hoa-don-dien-tu", "TS getWikiTopicBySlug failed");
    const tsVer = await tsClient.verifyCitation({ claim_text: "Hóa đơn điện tử từ máy tính tiền", cited_doc_number: "123/2020/ND-CP", cited_article: "Điều 10", as_of_date: "2025-12-31" });
    assert(tsVer.verdict === "supported", "TS verifyCitation failed");
    const tsObl = await tsClient.checkObligations({ entity_profile: { entity_type: "sme", tax_method: "deduction" }, period_ym: "2026-07" });
    assert(tsObl.obligations.length === 1, "TS checkObligations failed");
    const tsImpact = await tsClient.assessRegulatoryImpact({ node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2", date_a: "2025-01-01", date_b: "2026-07-01", entity_profile: { entity_type: "sme", tax_method: "deduction" }, domains: ["tax"] });
    assert(
      tsImpact.impact_level === "high" &&
        tsImpact.human_review_required === true &&
        tsImpact.impact_basis === "mapped_obligations" &&
        tsSdk.REGULATORY_IMPACT_BASES.includes(tsImpact.impact_basis) &&
        tsImpact.diff_summary.operative_amending_acts?.length === 1 &&
        tsImpact.diff_summary.operative_amending_acts[0].doc_uri === "vn/nd/2025/70-nd-cp" &&
        tsImpact.diff_summary.consolidated_source_doc_uri === "vn/vbhn/2025/01-vbhn-btc" &&
        tsImpact.diff_summary.consolidated_source_doc_number === "01/VBHN-BTC",
      "TS assessRegulatoryImpact (#11148) failed"
    );
    const vbhnVectors = [
      ["vn/vbhn/2025/01-vbhn-vpqh", "", true],
      ["VN/VBHN/2025/01-vbhn-vpqh", "", true],
      ["vn/vbhn/2025/01-vbhn-vpqh/art-10/cl-2", "", true],
      ["", "01/VBHN-VPQH", true],
      ["", "12/vbhn-btc", true],
      ["", "VBHN 05/2025", true],
      ["", "01/2025/VBHN", true],
      ["vn/nd/2020/123-nd-cp", "01/VBHN-BTC", true],
      ["", "", false],
      ["vn/nd/2020/123-nd-cp", "123/2020/NĐ-CP", false],
      ["vn/luat/2019/38-2019-qh14", "38/2019/QH14", false],
      ["vn/nd/2020/123-nd-cp", "01/VBHNA-VPQH", false],
      ["vn/nd/2020/123-nd-cp", "01/XVBHN-VPQH", false],
      ["vn/nd/2020/123-nd-cp", "01/VBHN_VPQH", false],
    ];
    for (const [docUri, docNumber, want] of vbhnVectors) {
      assert(
        tsSdk.isConsolidatedLegalDocRef(docUri, docNumber) === want,
        `TS isConsolidatedLegalDocRef(${JSON.stringify(docUri)}, ${JSON.stringify(docNumber)}) mismatch`
      );
    }
    const tsSub = await tsClient.subscribeChanges({ domains: ["tax"], doc_uris: ["vn/nd/2020/123-nd-cp"], webhook_url: "https://example.com/hook" });
    assert(tsSub.webhook_url_host === "example.com", "TS subscribeChanges failed");
    const tsSubs = await tsClient.listWatchSubscriptions();
    assert(tsSubs.subscriptions.length === 1, "TS listWatchSubscriptions failed");
    const tsDelSub = await tsClient.deleteWatchSubscription("01950000-0000-7000-8000-000000000010");
    assert(tsDelSub.deleted === true, "TS deleteWatchSubscription failed");
    const tsFb = await tsClient.submitFeedback({ category: "text_error", summary: "Clause 2 wording differs from official gazette PDF.", node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2", practitioner_role: "accountant" });
    assert(tsFb.status === "queued_for_review", "TS submitFeedback failed");
    const tsAnns = await tsClient.listAnnotations();
    assert(tsAnns.length === 1, "TS listAnnotations failed");
    const tsAnn = await tsClient.createAnnotation({ kind: "bookmark", node_uri: "vn/nd/2020/123-nd-cp/art-10", title: "E-invoice", note_body: "Key provision" });
    assert(tsAnn.title === "E-invoice", "TS createAnnotation failed");
    const tsDelAnn = await tsClient.deleteAnnotation("01950000-0000-7000-8000-000000000020");
    assert(tsDelAnn.deleted === true, "TS deleteAnnotation failed");
    const tsEnt = await tsClient.getEntitlements();
    assert(tsEnt.tier === "usage_based_cloud" && tsEnt.watchlist_max_msts === 200, "TS getEntitlements failed");
    const tsRisk = await tsClient.checkBusinessRisk({ tax_code: "0101234567", include_industries: true });
    assert(tsRisk.tax_code === "0101234567" && tsRisk.overall_status === "no_adverse_record", "TS checkBusinessRisk failed");
    const tsInv = await tsClient.checkInvoiceVendorRisk({ tax_code: "0101234567", invoice_date: "2026-03-15", invoice_amount_vnd: 15000000, invoice_type: "vat_einvoice" });
    assert(tsInv.tax_code === "0101234567" && tsInv.temporal_verdict === "no_notice_recorded_verify_directly", "TS checkInvoiceVendorRisk failed");
    const tsWl = await tsClient.listMstWatchlist({ limit: 50, offset: 0 });
    assert(tsWl.watchlist_plan === "business" && tsWl.items.length === 1, "TS listMstWatchlist failed");
    const tsWlAdd = await tsClient.addMstWatchlist({ items: [{ tax_code: "0101234567", label: "Vendor A" }] });
    assert(tsWlAdd.total_watched === 1, "TS addMstWatchlist failed");
    const tsWlDel = await tsClient.deleteMstWatchlistItem("01950000-0000-7000-8000-000000000030");
    assert(tsWlDel.deleted === true, "TS deleteMstWatchlistItem failed");
    const tsCorr = await tsClient.createBusinessRiskCorrection({ tax_code: "0101234567", evidence_note: "Reinstated per official notice." });
    assert(tsCorr.status === "open" && tsCorr.tax_code === "0101234567", "TS createBusinessRiskCorrection failed");
    const tsCaseLaw = await tsClient.searchCaseLawPrecedents({ domain: "dan-su", status: "active", year: 2016, page: 1, limit: 10 });
    assert(
      tsCaseLaw.total === 1 &&
        tsCaseLaw.items.length === 1 &&
        tsCaseLaw.items[0].slug === "an-le-so-01-2016-al" &&
        tsCaseLaw.items[0].source_url.startsWith(tsSdk.ANLE_SOURCE_URL_PREFIX),
      "TS searchCaseLawPrecedents failed"
    );
    const tsCaseLawDetail = await tsClient.getCaseLawPrecedent("an-le-so-01-2016-al");
    assert(
      tsCaseLawDetail.slug === "an-le-so-01-2016-al" &&
        tsCaseLawDetail.source_url.startsWith(tsSdk.ANLE_SOURCE_URL_PREFIX) &&
        tsCaseLawDetail.legal_bases.length === 1,
      "TS getCaseLawPrecedent failed"
    );
    assert(
      tsSdk.isValidCaseLawSlug("an-le-so-01-2016-al") &&
        !tsSdk.isValidCaseLawSlug("An-Le-01") &&
        !tsSdk.isValidCaseLawSlug("../an-le-01"),
      "TS CaseLaw slug helper failed"
    );
    const tsTemplates = await tsClient.listTemplates({ source_type: "procedure", status: "valid", page: 1, limit: 10 });
    assert(
      tsTemplates.pagination.total_items === 1 &&
        tsTemplates.items.length === 1 &&
        tsTemplates.items[0].id === "proc:1.000123-mau-01" &&
        tsSdk.sanitizeOfficialGovDownloadUrl(tsTemplates.items[0].download_url) !== null,
      "TS listTemplates failed"
    );
    const tsTemplateDetail = await tsClient.getTemplateById("proc:1.000123-mau-01", { as_of_date: "2026-12-20" });
    assert(
      tsTemplateDetail.id === "proc:1.000123-mau-01" &&
        tsSdk.sanitizeOfficialGovDownloadUrl(tsTemplateDetail.download_url) !== null &&
        tsTemplateDetail.legal_bases.length === 1,
      "TS getTemplateById failed"
    );
    assert(
      tsSdk.isValidTemplateId("proc:1.000123-mau-01") &&
        tsSdk.isValidTemplateId("app:vn_tt_2021_80_app-1") &&
        tsSdk.isValidTemplateId("curated:hdld-xac-dinh-thoi-han") &&
        tsSdk.isValidCuratedTemplateId("curated:hdld-xac-dinh-thoi-han") &&
        !tsSdk.isValidCuratedTemplateId("proc:1.000123-mau-01") &&
        tsSdk.isValidDocxDownloadPath("/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx") &&
        !tsSdk.isValidDocxDownloadPath("/v1/law/templates/proc:1.000123-mau-01/docx") &&
        !tsSdk.isValidTemplateId("bad:12345") &&
        !tsSdk.isValidTemplateId("proc:../etc"),
      "TS Template ID / curated .docx helper failed"
    );
    const tsDocx = await tsClient.downloadTemplateDocx("curated:hdld-xac-dinh-thoi-han");
    assert(
      Buffer.from(tsDocx.bytes).equals(MOCK_DOCX_BYTES) &&
        tsDocx.contentType.toLowerCase().includes("wordprocessingml.document") &&
        tsDocx.filename === "hdld-xac-dinh-thoi-han.docx",
      "TS downloadTemplateDocx binary byte-integrity check failed"
    );

    const tsHsSearch = await tsClient.searchHsCodes({
      q: "cà phê",
      chapter: "09",
      level: 8,
      regime: "EVFTA",
      as_of: "2026-12-21",
      page: 1,
      limit: 10,
    });
    assert(
      tsHsSearch.items.length === 1 && tsHsSearch.items[0].code === "09012110",
      "TS searchHsCodes check failed"
    );
    const tsHsDetail = await tsClient.getHsCodeDetail("0901.21.10", {
      regime: "EVFTA",
      as_of: "2026-12-21",
    });
    assert(
      tsHsDetail.code === "09012110" && tsHsDetail.rates.length === 1,
      "TS getHsCodeDetail check failed"
    );
    const tsHsCalc = await tsClient.calculateHsTariff({
      hs_code: "0901.21.10",
      cif_value: 10000,
      currency: "USD",
      exchange_rate_vnd: 25400,
      regime: "EVFTA",
      as_of: "2026-12-21",
    });
    assert(
      tsHsCalc.hs_code === "09012110" && tsHsCalc.landed_cost_vnd >= tsHsCalc.cif_value_vnd,
      "TS calculateHsTariff check failed"
    );

    const tsProcSearch = await tsClient.searchProcedures({
      q: "đăng ký doanh nghiệp",
      level: "province",
      agency_code: "G12",
      full_process: true,
      page: 1,
      page_size: 10,
    });
    assert(
      tsProcSearch.items.length === 1 &&
        tsProcSearch.items[0].procedure_code === "1.002044" &&
        tsSdk.isValidDvcqgSourceUrl(tsProcSearch.items[0].source_url),
      "TS searchProcedures check failed"
    );
    const tsProcDetail = await tsClient.getProcedure("1.002044", {
      as_of_date: "2025-07-01",
    });
    assert(
      tsProcDetail.procedure_code === "1.002044" &&
        tsSdk.isValidDvcqgSourceUrl(tsProcDetail.source_url) &&
        tsProcDetail.legal_bases.length === 1,
      "TS getProcedure check failed"
    );

    // Verify TS TaxCode & Business Risk webhook verification
    assert(
      tsSdk.isValidTaxCode("0101234567") &&
        tsSdk.isValidTaxCode("0101234567-001") &&
        tsSdk.isValidTaxCode("001090012345") &&
        !tsSdk.isValidTaxCode("12345") &&
        tsSdk.classifyTaxCodeKind("001090012345") === "household",
      "TS TaxCode helpers failed"
    );
    const brWebhookBody = JSON.stringify({
      event_type: "business.risk.detected",
      delivery_id: "01950000-0000-7000-8000-000000000099",
      occurred_at: "2026-12-17T08:00:00Z",
      tax_code: "0101234567",
      tax_status_code: "06",
      provenance: {
        record_id: "01950000-0000-7000-8000-000000000098",
        notice_type: "tax_abandoned_address",
        source_name: "GDT",
        notice_number: "TB-01",
        issuing_authority: "CCT",
        notice_date: "2026-12-01",
        effective_from: "2026-12-01",
        effective_to: null,
        status_summary_verbatim: "NNT khong hoat dong tai dia chi da dang ky",
        amount_vnd: null,
        source_url: "https://tracuunnt.gdt.gov.vn/",
        synced_at: "2026-12-17T07:00:00Z",
        match_confidence: "exact_mst",
        is_active: true,
      },
    });
    const brSigned = signWebhookPayload({
      secret: "whsec_conformance_business_risk_secret_01",
      rawBody: brWebhookBody,
      timestampSec: 1797494400,
      deliveryId: "01950000-0000-7000-8000-000000000099",
    });
    assert(
      verifyWebhookSignature({
        secret: "whsec_conformance_business_risk_secret_01",
        rawBody: brWebhookBody,
        headers: brSigned.headers,
        nowSeconds: 1797494410,
      }).valid === true,
      "TS Business Risk webhook HMAC verification failed"
    );

    // 10b. Python DosLawClient across all 26 REST v1 endpoints
    activeRestSdk = "py";
    const pyRestScript = `
import json, sys
from dos_law import DosLawClient
def check(cond, msg=""):
    if not cond:
        raise AssertionError(msg)
cfg = json.loads(sys.stdin.read())
c = DosLawClient(cfg["apiKey"], base_url=cfg["baseUrl"], max_retries=0)
r_cat = c.browse_catalog(domain="tax", doc_type="nghi_dinh", as_of_date="2026-12-12", status="effective", issuer="Chính phủ", year=2020, sort="effective_desc", page=1, limit=20, scope="all", province="ho-chi-minh", q="   ")
check(len(r_cat["items"]) == 3 and "degraded" not in r_cat, "browse_catalog whitespace-q")
r_cat_q = c.browse_catalog(domain="tax", doc_type="nghi_dinh", as_of_date="2026-12-12", status="effective", issuer="Chính phủ", year=2020, sort="effective_desc", page=1, limit=20, scope="all", province="ho-chi-minh", q="  hóa đơn điện tử  ")
check(len(r_cat_q["items"]) == 3 and r_cat_q.get("degraded") is True, "browse_catalog q+degraded")
try:
    c.browse_catalog(q="a" * 161)
    raise AssertionError("browse_catalog expected ValueError for q > 160")
except ValueError:
    pass
r_search = c.search_laws(query="hóa đơn điện tử", domains=["tax", "einvoice"], as_of_date="2025-12-31", min_tier="gold", limit=10, scope="all", province="ha-noi", doc_type="nd", status="effective", issuer="Chính phủ", year=2020, search_in="content")
check(len(r_search["evidence"]) == 3, "search_laws")
r_art = c.get_article(node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2", as_of_date="2025-12-31")
check(len(r_art["breadcrumbs"]) == 1, "get_article")
r_asof = c.get_law_as_of(doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31", locale="en")
check(r_asof["consolidation_type"] == "synthesized", "get_law_as_of")
r_eff = c.check_effectiveness(doc_uri_or_node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2", as_of_date="2025-12-31")
check(r_eff["effectiveness_status"] == "effective", "check_effectiveness")
r_cmp = c.compare_versions(node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2", date_a="2025-01-01", date_b="2026-07-01")
check(r_cmp["changed"] is True, "compare_versions")
r_rel = c.get_related_laws(doc_uri="vn/nd/2020/123-nd-cp", relation_types=["guides", "amends"], depth=2)
check(len(r_rel["edges"]) == 1, "get_related_laws")
r_chg = c.get_recent_changes(since_date="2026-01-01", domains=["tax"], impact_level="high")
check(len(r_chg["changes"]) == 1, "get_recent_changes")
r_wiki_p = c.get_wiki_topic(slug_or_query="hoa-don-dien-tu")
check(r_wiki_p["slug"] == "hoa-don-dien-tu", "get_wiki_topic")
r_wiki_g = c.get_wiki_topic_by_slug("hoa-don-dien-tu", include_stale=True)
check(r_wiki_g["slug"] == "hoa-don-dien-tu", "get_wiki_topic_by_slug")
r_ver = c.verify_citation(claim_text="Hóa đơn điện tử từ máy tính tiền", cited_doc_number="123/2020/ND-CP", cited_article="Điều 10", as_of_date="2025-12-31")
check(r_ver["verdict"] == "supported", "verify_citation")
r_obl = c.check_obligations(entity_profile={"entity_type": "sme", "tax_method": "deduction"}, period_ym="2026-07")
check(len(r_obl["obligations"]) == 1, "check_obligations")
r_imp = c.assess_regulatory_impact(node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2", date_a="2025-01-01", date_b="2026-07-01", entity_profile={"entity_type": "sme", "tax_method": "deduction"}, domains=["tax"])
from dos_law import REGULATORY_IMPACT_BASES, is_consolidated_legal_doc_ref
check(r_imp["impact_level"] == "high" and r_imp["human_review_required"] is True, "assess_regulatory_impact")
check(r_imp.get("impact_basis") == "mapped_obligations" and r_imp.get("impact_basis") in REGULATORY_IMPACT_BASES, "assess_regulatory_impact impact_basis")
op_acts = r_imp["diff_summary"].get("operative_amending_acts") or []
check(len(op_acts) == 1 and op_acts[0]["doc_uri"] == "vn/nd/2025/70-nd-cp", "assess_regulatory_impact operative_amending_acts")
check(r_imp["diff_summary"].get("consolidated_source_doc_uri") == "vn/vbhn/2025/01-vbhn-btc" and r_imp["diff_summary"].get("consolidated_source_doc_number") == "01/VBHN-BTC", "assess_regulatory_impact consolidated_source_doc")
for doc_uri, doc_num, want in [
    ("vn/vbhn/2025/01-vbhn-vpqh", "", True),
    ("VN/VBHN/2025/01-vbhn-vpqh", "", True),
    ("vn/vbhn/2025/01-vbhn-vpqh/art-10/cl-2", "", True),
    ("", "01/VBHN-VPQH", True),
    ("", "12/vbhn-btc", True),
    ("", "VBHN 05/2025", True),
    ("", "01/2025/VBHN", True),
    ("vn/nd/2020/123-nd-cp", "01/VBHN-BTC", True),
    ("", "", False),
    ("vn/nd/2020/123-nd-cp", "123/2020/NĐ-CP", False),
    ("vn/luat/2019/38-2019-qh14", "38/2019/QH14", False),
    ("vn/nd/2020/123-nd-cp", "01/VBHNA-VPQH", False),
    ("vn/nd/2020/123-nd-cp", "01/XVBHN-VPQH", False),
    ("vn/nd/2020/123-nd-cp", "01/VBHN_VPQH", False),
]:
    check(is_consolidated_legal_doc_ref(doc_uri, doc_num) is want, f"vbhn_vector:{doc_uri}|{doc_num}")
r_sub = c.subscribe_changes(domains=["tax"], doc_uris=["vn/nd/2020/123-nd-cp"], webhook_url="https://example.com/hook")
check(r_sub["webhook_url_host"] == "example.com", "subscribe_changes")
r_subs = c.list_watch_subscriptions()
check(len(r_subs["subscriptions"]) == 1, "list_watch_subscriptions")
r_del_sub = c.delete_watch_subscription("01950000-0000-7000-8000-000000000010")
check(r_del_sub["deleted"] is True, "delete_watch_subscription")
r_fb = c.submit_feedback(category="text_error", summary="Clause 2 wording differs from official gazette PDF.", node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2", practitioner_role="accountant")
check(r_fb["status"] == "queued_for_review", "submit_feedback")
r_anns = c.list_annotations()
check(len(r_anns) == 1, "list_annotations")
r_ann = c.create_annotation(kind="bookmark", node_uri="vn/nd/2020/123-nd-cp/art-10", title="E-invoice", note_body="Key provision")
check(r_ann["title"] == "E-invoice", "create_annotation")
r_del_ann = c.delete_annotation("01950000-0000-7000-8000-000000000020")
check(r_del_ann["deleted"] is True, "delete_annotation")
r_ent = c.get_entitlements()
check(r_ent["tier"] == "usage_based_cloud" and r_ent["watchlist_max_msts"] == 200, "get_entitlements")
r_risk = c.check_business_risk(tax_code="0101234567", include_industries=True)
check(r_risk["tax_code"] == "0101234567" and r_risk["overall_status"] == "no_adverse_record", "check_business_risk")
r_inv = c.check_invoice_vendor_risk(tax_code="0101234567", invoice_date="2026-03-15", invoice_amount_vnd=15000000, invoice_type="vat_einvoice")
check(r_inv["tax_code"] == "0101234567" and r_inv["temporal_verdict"] == "no_notice_recorded_verify_directly", "check_invoice_vendor_risk")
r_wl = c.list_mst_watchlist(limit=50, offset=0)
check(r_wl["watchlist_plan"] == "business" and len(r_wl["items"]) == 1, "list_mst_watchlist")
r_wl_add = c.add_mst_watchlist(items=[{"tax_code": "0101234567", "label": "Vendor A"}])
check(r_wl_add["total_watched"] == 1, "add_mst_watchlist")
r_wl_del = c.delete_mst_watchlist_item("01950000-0000-7000-8000-000000000030")
check(r_wl_del["deleted"] is True, "delete_mst_watchlist_item")
r_corr = c.create_business_risk_correction(tax_code="0101234567", evidence_note="Reinstated per official notice.")
check(r_corr["status"] == "open" and r_corr["tax_code"] == "0101234567", "create_business_risk_correction")
r_cl = c.search_case_law_precedents(domain="dan-su", status="active", year=2016, page=1, limit=10)
check(r_cl["total"] == 1 and len(r_cl["items"]) == 1 and r_cl["items"][0]["slug"] == "an-le-so-01-2016-al" and r_cl["items"][0]["source_url"].startswith("https://anle.toaan.gov.vn/"), "search_case_law_precedents")
r_cld = c.get_case_law_precedent("an-le-so-01-2016-al")
check(r_cld["slug"] == "an-le-so-01-2016-al" and r_cld["source_url"].startswith("https://anle.toaan.gov.vn/") and len(r_cld["legal_bases"]) == 1, "get_case_law_precedent")
from dos_law import is_valid_case_law_slug, is_valid_template_id, sanitize_official_gov_download_url
check(is_valid_case_law_slug("an-le-so-01-2016-al") and not is_valid_case_law_slug("An-Le-01") and not is_valid_case_law_slug("../an-le-01"), "case_law_slug")
r_tpl = c.list_templates(source_type="procedure", status="valid", page=1, limit=10)
check(r_tpl["pagination"]["total_items"] == 1 and len(r_tpl["items"]) == 1 and r_tpl["items"][0]["id"] == "proc:1.000123-mau-01" and sanitize_official_gov_download_url(r_tpl["items"][0]["download_url"]) is not None, "list_templates")
r_tpld = c.get_template_by_id("proc:1.000123-mau-01", as_of_date="2026-12-20")
check(r_tpld["id"] == "proc:1.000123-mau-01" and sanitize_official_gov_download_url(r_tpld["download_url"]) is not None and len(r_tpld["legal_bases"]) == 1, "get_template_by_id")
from dos_law import is_valid_curated_template_id, is_valid_docx_download_path, AsyncDosLawClient
import asyncio
check(is_valid_template_id("proc:1.000123-mau-01") and is_valid_template_id("app:vn_tt_2021_80_app-1") and is_valid_template_id("curated:hdld-xac-dinh-thoi-han") and not is_valid_template_id("bad:12345"), "template_id")
check(is_valid_curated_template_id("curated:hdld-xac-dinh-thoi-han") and not is_valid_curated_template_id("proc:1.000123-mau-01"), "curated_template_id")
check(is_valid_docx_download_path("/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx") and not is_valid_docx_download_path("/v1/law/templates/proc:1.000123-mau-01/docx"), "docx_download_path")
expected_docx = bytes.fromhex(cfg["expectedDocxHex"])
r_docx = c.download_template_docx("curated:hdld-xac-dinh-thoi-han")
check(r_docx.data == expected_docx and "wordprocessingml.document" in r_docx.content_type.lower() and r_docx.filename == "hdld-xac-dinh-thoi-han.docx", "sync_download_template_docx")
async def _check_async_docx():
    ac = AsyncDosLawClient(cfg["apiKey"], base_url=cfg["baseUrl"], max_retries=0)
    res = await ac.download_template_docx("curated:hdld-xac-dinh-thoi-han")
    check(res.data == expected_docx and "wordprocessingml.document" in res.content_type.lower() and res.filename == "hdld-xac-dinh-thoi-han.docx", "async_download_template_docx")
    a_cat = await ac.browse_catalog(domain="tax", doc_type="nghi_dinh", as_of_date="2026-12-12", status="effective", issuer="Chính phủ", year=2020, sort="effective_desc", page=1, limit=20, scope="all", province="ho-chi-minh", q="   ")
    check(len(a_cat["items"]) == 3 and "degraded" not in a_cat, "async_browse_catalog whitespace-q")
    a_cat_q = await ac.browse_catalog(domain="tax", doc_type="nghi_dinh", as_of_date="2026-12-12", status="effective", issuer="Chính phủ", year=2020, sort="effective_desc", page=1, limit=20, scope="all", province="ho-chi-minh", q="  hóa đơn điện tử  ")
    check(len(a_cat_q["items"]) == 3 and a_cat_q.get("degraded") is True, "async_browse_catalog q+degraded")
    try:
        await ac.browse_catalog(q="a" * 161)
        raise AssertionError("async_browse_catalog expected ValueError for q > 160")
    except ValueError:
        pass
    a_hs_s = await ac.search_hs_codes(q="cà phê", chapter="09", level=8, regime="EVFTA", as_of="2026-12-21", page=1, limit=10)
    check(len(a_hs_s["items"]) == 1 and a_hs_s["items"][0]["code"] == "09012110", "async_search_hs_codes")
    a_hs_d = await ac.get_hs_code_detail("0901.21.10", regime="EVFTA", as_of="2026-12-21")
    check(a_hs_d["code"] == "09012110" and len(a_hs_d["rates"]) == 1, "async_get_hs_code_detail")
    a_hs_c = await ac.calculate_hs_tariff(hs_code="0901.21.10", cif_value=10000, currency="USD", exchange_rate_vnd=25400, regime="EVFTA", as_of="2026-12-21")
    check(a_hs_c["hs_code"] == "09012110" and a_hs_c["landed_cost_vnd"] >= a_hs_c["cif_value_vnd"], "async_calculate_hs_tariff")
    a_proc_s = await ac.search_procedures(q="đăng ký doanh nghiệp", level="province", agency_code="G12", full_process=True, page=1, page_size=10)
    check(len(a_proc_s["items"]) == 1 and a_proc_s["items"][0]["procedure_code"] == "1.002044", "async_search_procedures")
    a_proc_d = await ac.get_procedure("1.002044", as_of_date="2025-07-01")
    check(a_proc_d["procedure_code"] == "1.002044" and len(a_proc_d["legal_bases"]) == 1, "async_get_procedure")
r_hs_s = c.search_hs_codes(q="cà phê", chapter="09", level=8, regime="EVFTA", as_of="2026-12-21", page=1, limit=10)
check(len(r_hs_s["items"]) == 1 and r_hs_s["items"][0]["code"] == "09012110", "sync_search_hs_codes")
r_hs_d = c.get_hs_code_detail("0901.21.10", regime="EVFTA", as_of="2026-12-21")
check(r_hs_d["code"] == "09012110" and len(r_hs_d["rates"]) == 1, "sync_get_hs_code_detail")
r_hs_c = c.calculate_hs_tariff(hs_code="0901.21.10", cif_value=10000, currency="USD", exchange_rate_vnd=25400, regime="EVFTA", as_of="2026-12-21")
check(r_hs_c["hs_code"] == "09012110" and r_hs_c["landed_cost_vnd"] >= r_hs_c["cif_value_vnd"], "sync_calculate_hs_tariff")
r_proc_s = c.search_procedures(q="đăng ký doanh nghiệp", level="province", agency_code="G12", full_process=True, page=1, page_size=10)
check(len(r_proc_s["items"]) == 1 and r_proc_s["items"][0]["procedure_code"] == "1.002044", "sync_search_procedures")
r_proc_d = c.get_procedure("1.002044", as_of_date="2025-07-01")
check(r_proc_d["procedure_code"] == "1.002044" and len(r_proc_d["legal_bases"]) == 1, "sync_get_procedure")
asyncio.run(_check_async_docx())
from dos_law import is_valid_tax_code, classify_tax_code_kind
check(is_valid_tax_code("0101234567") and is_valid_tax_code("0101234567-001") and is_valid_tax_code("001090012345") and not is_valid_tax_code("12345"), "tax_code_valid")
check(classify_tax_code_kind("001090012345") == "household", "tax_code_kind")
print(json.dumps({"ok": True}))
`;
    const pyRestProc = await new Promise((resolveProc) => {
      const child = spawn(pythonBin, ["-c", pyRestScript], {
        env: { ...process.env, PYTHONPATH: join(ROOT, "sdks/python/src") },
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
      child.on("close", (status) => resolveProc({ status, stdout, stderr }));
      child.stdin.write(
        JSON.stringify({
          apiKey: restApiKey,
          baseUrl: restBaseUrl,
          expectedDocxHex: MOCK_DOCX_BYTES.toString("hex"),
        })
      );
      child.stdin.end();
    });
    assert(
      pyRestProc.status === 0,
      `Python 37-endpoint REST v1 E2E failed: ${pyRestProc.stderr || pyRestProc.stdout}`
    );

    // 10c. Go + PHP + .NET + Java + Rust + Ruby clients across all 37 REST v1 endpoints
    for (const runner of externalRunners) {
      activeRestSdk = runner.id;
      const extRestOut = await runConformanceProcess(runner, "rest", {
        restBaseUrl,
        restApiKey,
        enableBusinessRisk: true,
        enableRegulatoryImpact: true,
        enableCaseLaw: true,
        enableTemplates: true,
        enableCuratedDocx: true,
        enableCatalogQuery: true,
        enableHsTariff: true,
        enableProcedures: true,
      });
      if (!extRestOut.ok) {
        assert(
          false,
          `${runner.label} 37-endpoint REST v1 E2E failed: ${(extRestOut.errors ?? []).join("; ")}`
        );
      } else {
        const distinctExtRoutes = new Set(extRestOut.restRoutes ?? []);
        assert(
          distinctExtRoutes.size === 37 && (extRestOut.restRoutes ?? []).length >= 37,
          `${runner.label} REST v1 expected 37 distinct routes (>=37 requests), got ${distinctExtRoutes.size} distinct / ${(extRestOut.restRoutes ?? []).length} total`
        );
      }
    }

    for (const sdkName of ["ts", "py", "go", "php", "dotnet", "java", "rust", "ruby"]) {
      for (const route of expectedRestRoutes) {
        assert(
          seenRestRoutes[sdkName].has(route),
          `${sdkName.toUpperCase()} REST v1 missed route: ${route}`
        );
      }
      assert(
        seenRestRoutes[sdkName].size === 37,
        `${sdkName.toUpperCase()} REST v1 expected 37 distinct routes, got ${seenRestRoutes[sdkName].size}`
      );
      assert(
        seenCatalogQuerySdks.has(sdkName),
        `${sdkName.toUpperCase()} REST v1 did not exercise GET /v1/law/catalog with q query param`
      );
    }
    for (const srvErr of restServerErrors) {
      assert(false, `Loopback REST v1 server error: ${srvErr}`);
    }
  } finally {
    restServer.closeIdleConnections?.();
    await new Promise((resolveClose) => restServer.close(resolveClose));
  }
}
} finally {
  if (goRunner?.tmpDir) {
    rmSync(goRunner.tmpDir, { recursive: true, force: true });
  }
  if (dotnetRunner?.tmpDir) {
    rmSync(dotnetRunner.tmpDir, { recursive: true, force: true });
  }
  if (javaRunner?.tmpDir) {
    rmSync(javaRunner.tmpDir, { recursive: true, force: true });
  }
  if (rustRunner?.tmpDir) {
    rmSync(rustRunner.tmpDir, { recursive: true, force: true });
  }
}

if (errors.length > 0) {
  console.error("Conformance suite FAILED:");
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  "All JSON Schema fixtures, 8-SDK (TS/Python/Go/PHP/.NET/Java/Rust/Ruby) Canonical URI & TaxCode parity, byte-identical 8-SDK HMAC interop, webhook receivers, 37-endpoint REST v1 E2E (incl. binary .docx, HS tariffs & TTHC procedures), 22-tool MCP 2025-03-26 E2E, and offline OpenAI/Claude/Gemini agent-loop checks PASSED."
);
