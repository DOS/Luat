#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
  assertValidWebhookSignature,
  DosLawMcpClient,
  getLawToolDefinitions,
  isValidCanonicalUri,
  isValidDocumentUri,
  MCP_PROTOCOL_VERSION,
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

// 4. Cross-SDK TS <-> Python HMAC-SHA256 interoperability + Python webhook receiver test
const vectors = readJson("tests/conformance/fixtures/hmac-vectors.json");
const pythonBin = process.env.PYTHON_BIN || "python3";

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

// 6. Full 11-tool Streamable HTTP MCP 2025-03-26 Mock Server E2E (TS + Python SDKs)
{
  const mcpManifest = readJson("mcp/tools.json");
  const expectedApiKey = "dos_sk_conformance_mock_key";
  const calledToolsByClient = { ts: new Set(), py: new Set() };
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
    // 6a. TypeScript DosLawMcpClient across all 11 tools
    const tsMcp = new DosLawMcpClient({ apiKey: expectedApiKey, endpoint: mcpUrl });
    const tsInit = await tsMcp.initialize();
    assert(tsInit.protocolVersion === MCP_PROTOCOL_VERSION, "TS MCP initialize failed");
    await tsMcp.ping();
    const tsTools = await tsMcp.listTools();
    assert(tsTools.tools.length === 11, `TS MCP tools/list expected 11, got ${tsTools.tools.length}`);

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
    ];
    for (const [name, fn] of tsToolCalls) {
      const res = await fn();
      assert(res?.structuredContent?.tool === name && res?.structuredContent?.session === "seen", `TS MCP tool ${name} failed`);
      calledToolsByClient.ts.add(name);
    }
    assert(calledToolsByClient.ts.size === 11, "TS MCP did not cover all 11 tools");

    // 6b. Python DosLawMcpClient across all 11 tools against the same live loopback mock server
    const pyMcpScript = `
import json, sys
from dos_law import DosLawMcpClient, MCP_PROTOCOL_VERSION

cfg = json.loads(sys.stdin.read())
mcp = DosLawMcpClient(cfg["apiKey"], endpoint=cfg["endpoint"])
init_res = mcp.initialize()
assert init_res["protocolVersion"] == MCP_PROTOCOL_VERSION
mcp.ping()
tools_res = mcp.list_tools()
assert len(tools_res["tools"]) == 11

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
      assert(false, `Python 11-tool MCP E2E failed: ${pyMcpProc.stderr || pyMcpProc.stdout}`);
    } else {
      const pyMcpOut = JSON.parse(pyMcpProc.stdout.trim());
      for (const n of pyMcpOut.called) calledToolsByClient.py.add(n);
      assert(calledToolsByClient.py.size === 11, "Python MCP did not cover all 11 tools");
    }

    assert(
      notificationsInitializedCount === 2,
      `Expected 2 notifications/initialized handshakes (TS + Python), got ${notificationsInitializedCount}`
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
  const gptSearchProps = customGpt.components?.schemas?.SearchLawsRequest?.properties ?? {};
  const gptSearchReq = customGpt.components?.schemas?.SearchLawsRequest?.required ?? [];
  const gptCatalogScope = (customGpt.paths?.["/catalog"]?.get?.parameters ?? []).find(
    (p) => p.name === "scope"
  );
  const gptCatalogProvince = (customGpt.paths?.["/catalog"]?.get?.parameters ?? []).find(
    (p) => p.name === "province"
  );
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
      gptCatalogScope?.required === false &&
      JSON.stringify(gptCatalogScope?.schema?.enum) ===
        JSON.stringify(["central", "provincial", "all"]) &&
      gptCatalogProvince?.required === false &&
      gptCatalogProvince?.schema?.type === "string" &&
      gptCatalogProvince?.schema?.minLength === 1 &&
      gptCatalogProvince?.schema?.maxLength === 120,
    "connectors/chatgpt/openapi-custom-gpt.json searchLaws and browseCatalog must expose optional scope, province, doc_type, status, issuer, year, and search_in"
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

if (errors.length > 0) {
  console.error("Conformance suite FAILED:");
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  "All JSON Schema fixtures, byte-identical TS <-> Python HMAC interop, TS & Python webhook receivers E2E, 11-tool MCP 2025-03-26 E2E, and offline OpenAI/Claude/Gemini agent-loop checks PASSED."
);
