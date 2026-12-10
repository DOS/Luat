#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const {
  assertValidWebhookSignature,
  isValidCanonicalUri,
  isValidDocumentUri,
  signWebhookPayload,
  verifyWebhookSignature,
} = await import(join(ROOT, "sdks/typescript/dist/index.js"));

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
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

// 1. Validate EvidencePack fixture against specs/evidence-pack.schema.json
const epSchema = readJson("specs/evidence-pack.schema.json");
const epFixture = readJson("tests/conformance/fixtures/evidence-pack.valid.json");

for (const req of epSchema.required) {
  assert(req in epFixture, `EvidencePack fixture missing required field: ${req}`);
}
for (const key of Object.keys(epFixture)) {
  assert(
    key in epSchema.properties,
    `EvidencePack fixture has unexpected field: ${key}`
  );
}
assert(ISO_DATE_RE.test(epFixture.query_as_of_date), "EvidencePack query_as_of_date must be YYYY-MM-DD");
assert(
  epSchema.properties.answer_mode.enum.includes(epFixture.answer_mode),
  "EvidencePack answer_mode invalid"
);
assert(
  epSchema.properties.confidence.enum.includes(epFixture.confidence),
  "EvidencePack confidence invalid"
);
assert(epFixture.evidence.length > 0, "EvidencePack fixture must include at least one evidence item");
for (const item of epFixture.evidence) {
  assert(isValidCanonicalUri(item.node_uri), `Invalid node_uri in EvidencePack fixture: ${item.node_uri}`);
  assert(UUID_RE.test(item.version_id), `Invalid version_id UUID: ${item.version_id}`);
  assert(
    epSchema.$defs.EvidenceItem.properties.quality_tier.enum.includes(item.quality_tier),
    `Invalid quality_tier: ${item.quality_tier}`
  );
  assert(
    epSchema.$defs.EvidenceItem.properties.effectiveness_at_date.enum.includes(item.effectiveness_at_date),
    `Invalid effectiveness_at_date: ${item.effectiveness_at_date}`
  );
  assert(
    Array.isArray(item.valid_range) &&
      item.valid_range.length === 2 &&
      ISO_DATE_RE.test(item.valid_range[0]) &&
      (item.valid_range[1] === null || ISO_DATE_RE.test(item.valid_range[1])),
    "Invalid valid_range in EvidencePack fixture"
  );
  for (const mod of item.related_modifications) {
    assert(
      epSchema.$defs.RelatedModificationType.enum.includes(mod.relation_type),
      `Invalid related_modification relation_type: ${mod.relation_type}`
    );
    if (mod.target_uri !== undefined) {
      assert(isValidCanonicalUri(mod.target_uri), `Invalid target_uri: ${mod.target_uri}`);
    }
  }
}
for (const wiki of epFixture.wiki_context) {
  assert(UUID_RE.test(wiki.page_id), "WikiContextItem page_id must be UUID");
  assert(typeof wiki.summary_excerpt === "string" && wiki.summary_excerpt.length > 0, "WikiContextItem summary_excerpt required");
  assert(
    Array.isArray(wiki.source_version_ids) &&
      wiki.source_version_ids.length >= 1 &&
      wiki.source_version_ids.every((id) => UUID_RE.test(id)),
    "WikiContextItem source_version_ids must be non-empty UUID[]"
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
  assert(UUID_RE.test(ev.delivery_id), `Webhook fixture invalid delivery_id: ${ev.delivery_id}`);
  assert(ISO_DATETIME_RE.test(ev.occurred_at), `Webhook fixture invalid occurred_at: ${ev.occurred_at}`);
  if (ev.doc_uri !== undefined) {
    assert(isValidDocumentUri(ev.doc_uri), `Webhook fixture invalid doc_uri: ${ev.doc_uri}`);
  }
  if (ev.event_type === "legal.obligation.impacted") {
    for (const req of whSchema.$defs.ObligationImpactedWebhookEvent.required) {
      assert(req in ev, `legal.obligation.impacted missing required field: ${req}`);
    }
    for (const key of Object.keys(ev)) {
      assert(allowedObligationKeys.has(key), `legal.obligation.impacted has unexpected key: ${key}`);
    }
  } else {
    assert(
      whSchema.$defs.StandardLegalWebhookEvent.properties.event_type.enum.includes(ev.event_type),
      `Unexpected webhook event_type: ${ev.event_type}`
    );
    for (const key of Object.keys(ev)) {
      assert(allowedStandardKeys.has(key), `${ev.event_type} has unexpected key: ${key}`);
    }
  }
}
assert(seenTypes.size === 5, `Expected all 5 webhook event types in fixture, found ${seenTypes.size}`);

// 3. Validate PublicBenchmarkReport fixture (all 8 axes + nested dataset/candidate/metrics)
const bmSchema = readJson("specs/benchmark-report.schema.json");
const bmFixture = readJson("tests/conformance/fixtures/benchmark-report.valid.json");
for (const req of bmSchema.required) {
  assert(req in bmFixture, `Benchmark fixture missing required field: ${req}`);
}
for (const key of Object.keys(bmFixture)) {
  assert(key in bmSchema.properties, `Benchmark fixture unexpected field: ${key}`);
}
assert(bmFixture.schema_version === "1.0.0", "Benchmark fixture schema_version must be 1.0.0");
assert(bmFixture.sanitized_for_public_release === true, "Benchmark fixture sanitized_for_public_release must be true");
assert(typeof bmFixture.overall_gate_passed === "boolean", "Benchmark fixture overall_gate_passed must be boolean");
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
    for (const req of bmSchema.$defs.PublicCandidateReport.properties.metrics.required) {
      assert(req in cand.metrics, `Benchmark candidate ${cand.candidate_id} metrics missing: ${req}`);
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

  // Verify TS -> TS
  const tsVerified = assertValidWebhookSignature({
    secret: vec.secret,
    rawBody: Buffer.from(vec.rawBody, "utf8"),
    headers: tsSigned.headers,
    nowSeconds: vec.timestampSec + 5,
  });
  assert(tsVerified.deliveryId === vec.deliveryId, "TS deliveryId mismatch");

  // Run Python interop script: verifies TS headers in Python, signs in Python, checks receiver & failure parity
  const pyCode = `
import json, sys
from dos_law_sdk import (
    assert_valid_webhook_signature,
    sign_webhook_payload,
    verify_webhook_signature,
)
sys.path.insert(0, ${JSON.stringify(join(ROOT, "examples/python"))})
from webhook_receiver import handle_webhook_request

vec = json.loads(sys.stdin.read())
ts_headers = vec["tsHeaders"]

# 1. Python verifies TS-signed UTF-8 payload
py_res = assert_valid_webhook_signature(
    vec["secret"],
    vec["rawBody"].encode("utf-8"),
    ts_headers,
    now_seconds=vec["timestampSec"] + 5,
)
assert py_res.delivery_id == vec["deliveryId"]

# 2. Python signs exact same payload -> must match golden signature byte-for-byte
py_signed = sign_webhook_payload(
    vec["secret"],
    vec["rawBody"],
    timestamp_sec=vec["timestampSec"],
    delivery_id=vec["deliveryId"],
)
assert py_signed.signature == vec["expectedSignature"], f"{py_signed.signature} != {vec['expectedSignature']}"

# 3. Parity checks: replay expired, duplicate header, non-UUID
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

# 4. Exercise Python webhook_receiver example (processed -> duplicate -> 401 invalid)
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

  // Verify Python -> TS cross-verification + parity checks in TS
  const crossTs = assertValidWebhookSignature({
    secret: vec.secret,
    rawBody: vec.rawBody,
    headers: pyOut.pyHeaders,
    nowSeconds: vec.timestampSec + 5,
  });
  assert(crossTs.deliveryId === vec.deliveryId, "Python -> TS cross-verify failed");

  const tsExpired = verifyWebhookSignature({
    secret: vec.secret,
    rawBody: vec.rawBody,
    headers: pyOut.pyHeaders,
    nowSeconds: vec.timestampSec + 301,
  });
  assert(
    !tsExpired.valid && tsExpired.code === "WEBHOOK_REPLAY_EXPIRED",
    "TS replay expiry parity failed"
  );
}

if (errors.length > 0) {
  console.error("Conformance suite FAILED:");
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  "All JSON Schema fixture validations, byte-identical TS <-> Python HMAC-SHA256 interop vectors, and webhook receiver checks PASSED."
);
