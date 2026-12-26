import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  DeliveryReplayCache,
  VBHN_SEPARATION_NOTICE,
  assertNonPlaceholderCredential,
  assertStrongSecret,
  formatVietnamIsoDate,
  redactSecrets,
  sanitizeAllowedReferenceUrl,
  validateJiraBaseUrl,
  validateLinearApiUrl,
} from "../examples/jira-linear-legal-sync/src/security.mjs";
import {
  signDosLegalWebhook,
  validateWebhookEvent,
  verifyDosLegalWebhook,
} from "../examples/jira-linear-legal-sync/src/webhook.mjs";
import {
  buildJiraAdfDescription,
  extractSyncHashFromAdf,
} from "../examples/jira-linear-legal-sync/src/jira-client.mjs";
import {
  buildLinearDescription,
  extractSyncHashFromMarkdown,
} from "../examples/jira-linear-legal-sync/src/linear-client.mjs";
import {
  computeSyncHash,
  normalizeWebhookEventToTicket,
  syncEventsBatch,
} from "../examples/jira-linear-legal-sync/src/sync.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const STARTER_DIR = join(REPO_ROOT, "examples", "jira-linear-legal-sync");

const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const TENANT_ORG_ID_RE = /\btenant_org_id\b/;
const OBSOLETE_TTHC_CODE_RE = /\b1\.007410\b|\b1\.004567\b|\b1\.004912\b/;
const REAL_SECRET_RE =
  /\bdos_sk_(?!replace_me\b|test_|mock_|loopback_|example|placeholder)[A-Za-z0-9_-]{12,}|\bATATT3x[A-Za-z0-9_-]{40,}\b/;
const FORBIDDEN_COMMITTED_PATH_RE =
  /(?:^|\/)(?:node_modules|__pycache__|vendor|dist|build|target|bin|obj)\//i;

const REQUIRED_FILES = [
  "package.json",
  ".env.example",
  "events.example.json",
  "README.md",
  "README.vi.md",
  "src/security.mjs",
  "src/webhook.mjs",
  "src/jira-client.mjs",
  "src/linear-client.mjs",
  "src/sync.mjs",
  "src/server.mjs",
  "src/cli.mjs",
  "test/jira-linear-legal-sync.test.mjs",
];

function collectFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

/**
 * Minimal Draft 2020-12 JSON Schema validator tailored to `specs/webhook-events.schema.json`
 * so repo-contract tests verify every fixture in `events.example.json` against the canonical schema.
 */
function validateAgainstSchema(value, node, rootSchema, path = "$") {
  const errs = [];
  if (!node || typeof node !== "object") return errs;

  if (node.$ref) {
    const defName = node.$ref.replace(/^#\/\$defs\//, "");
    const target = rootSchema.$defs?.[defName];
    if (!target) {
      errs.push(`${path}: unresolved $ref ${node.$ref}`);
      return errs;
    }
    return validateAgainstSchema(value, target, rootSchema, path);
  }

  if (Array.isArray(node.oneOf)) {
    const branchErrs = node.oneOf.map((b) => validateAgainstSchema(value, b, rootSchema, path));
    const passing = branchErrs.filter((e) => e.length === 0).length;
    if (passing !== 1) {
      errs.push(`${path}: expected exactly 1 oneOf branch match, got ${passing}`);
    }
    return errs;
  }

  if (node.const !== undefined && value !== node.const) {
    errs.push(`${path}: expected const ${JSON.stringify(node.const)}, got ${JSON.stringify(value)}`);
    return errs;
  }

  if (node.type !== undefined) {
    const allowed = Array.isArray(node.type) ? node.type : [node.type];
    const actual =
      value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
    if (!allowed.includes(actual)) {
      errs.push(`${path}: expected type ${allowed.join("|")}, got ${actual}`);
      return errs;
    }
  }

  if (value === null) return errs;
  if (node.enum && !node.enum.includes(value)) {
    errs.push(`${path}: value ${JSON.stringify(value)} not in enum`);
  }

  if (typeof value === "string") {
    if (node.minLength !== undefined && value.length < node.minLength) {
      errs.push(`${path}: shorter than minLength ${node.minLength}`);
    }
    if (node.maxLength !== undefined && value.length > node.maxLength) {
      errs.push(`${path}: longer than maxLength ${node.maxLength}`);
    }
    if (node.pattern && !new RegExp(node.pattern).test(value)) {
      errs.push(`${path}: does not match pattern ${node.pattern}`);
    }
  }

  if (Array.isArray(value)) {
    if (node.minItems !== undefined && value.length < node.minItems) {
      errs.push(`${path}: array length ${value.length} < minItems ${node.minItems}`);
    }
    if (node.items) {
      value.forEach((item, idx) => {
        errs.push(...validateAgainstSchema(item, node.items, rootSchema, `${path}[${idx}]`));
      });
    }
  } else if (typeof value === "object") {
    for (const reqKey of node.required ?? []) {
      if (!(reqKey in value)) {
        errs.push(`${path}: missing required key ${reqKey}`);
      }
    }
    const props = node.properties ?? {};
    for (const [k, v] of Object.entries(value)) {
      if (k in props) {
        errs.push(...validateAgainstSchema(v, props[k], rootSchema, `${path}.${k}`));
      } else if (node.additionalProperties === false) {
        errs.push(`${path}: unexpected additionalProperty ${k}`);
      }
    }
  }

  return errs;
}

describe("examples/jira-linear-legal-sync repo-level contract & hygiene", () => {
  it("contains all required starter files and valid zero-dependency package.json at 0.55.0", () => {
    for (const rel of REQUIRED_FILES) {
      assert.ok(
        existsSync(join(STARTER_DIR, rel)),
        `Missing required file: examples/jira-linear-legal-sync/${rel}`,
      );
    }

    const pkg = JSON.parse(readFileSync(join(STARTER_DIR, "package.json"), "utf8"));
    assert.equal(pkg.version, "0.55.0");
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, "module");
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.engines?.node, ">=20.0.0");
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0, "Starter must have zero runtime dependencies");
    assert.equal(Object.keys(pkg.devDependencies || {}).length, 0, "Starter must have zero devDependencies");
  });

  it("enforces zero retired hosts, zero tenant_org_id, zero hardcoded secrets, zero obsolete TTHC codes, and bilingual README parity", () => {
    const files = collectFiles(STARTER_DIR);
    for (const fullPath of files) {
      const rel = relative(REPO_ROOT, fullPath).replace(/\\/g, "/");
      assert.ok(!FORBIDDEN_COMMITTED_PATH_RE.test(rel), `Forbidden artifact committed: ${rel}`);
      const text = readFileSync(fullPath, "utf8");
      assert.ok(!RETIRED_HOST_RE.test(text), `Retired host law.dos.ai found in ${rel}`);
      assert.ok(!TENANT_ORG_ID_RE.test(text), `Server-bound tenant_org_id found in ${rel}`);
      assert.equal(text.match(REAL_SECRET_RE), null, `Possible real secret found in ${rel}`);
      assert.ok(!OBSOLETE_TTHC_CODE_RE.test(text), `Obsolete TTHC code found in ${rel}`);
    }

    const readmeEn = readFileSync(join(STARTER_DIR, "README.md"), "utf8");
    const readmeVi = readFileSync(join(STARTER_DIR, "README.vi.md"), "utf8");
    assert.ok(readmeEn.includes("./README.vi.md"), "README.md missing switcher to ./README.vi.md");
    assert.ok(readmeVi.includes("./README.md"), "README.vi.md missing switcher to ./README.md");

    for (const doc of [readmeEn, readmeVi]) {
      assert.ok(doc.includes("X-DOS-Legal-Signature"));
      assert.ok(doc.includes("https://<site>.atlassian.net/rest/api/3/"));
      assert.ok(doc.includes("https://api.linear.app/graphql"));
      assert.ok(doc.includes("https://luat.app/"));
      assert.ok(doc.includes("https://dichvucong.gov.vn/"));
      assert.ok(doc.includes("https://anle.toaan.gov.vn/"));
      assert.ok(doc.includes("168/2025/NĐ-CP"));
      assert.ok(doc.includes("01/2021/NĐ-CP"));
    }
    assert.ok(/Not legal advice/i.test(readmeEn));
    assert.ok(/Không phải tư vấn pháp lý/i.test(readmeVi));
  });

  it("validates every events.example.json fixture directly against specs/webhook-events.schema.json", () => {
    const schema = JSON.parse(readFileSync(join(REPO_ROOT, "specs/webhook-events.schema.json"), "utf8"));
    const fixtures = JSON.parse(readFileSync(join(STARTER_DIR, "events.example.json"), "utf8"));
    assert.ok(Array.isArray(fixtures) && fixtures.length >= 4);

    const coveredBranches = new Set();
    for (let i = 0; i < fixtures.length; i += 1) {
      const schemaErrors = validateAgainstSchema(fixtures[i], schema, schema, `fixtures[${i}]`);
      assert.deepEqual(
        schemaErrors,
        [],
        `Fixture ${i} (${fixtures[i].event_type}) failed specs/webhook-events.schema.json: ${schemaErrors.join("; ")}`,
      );
      const v = validateWebhookEvent(fixtures[i]);
      assert.equal(v.valid, true);
      coveredBranches.add(v.branch);
    }

    assert.deepEqual(
      Array.from(coveredBranches).sort(),
      ["business_risk_detected", "business_status_changed", "obligation_impacted", "standard_legal"],
    );
  });

  it("verifies allowlists, redirect: manual SSRF guard, secret rejection/redaction, non-evicting cache, #545/#546, and CLI dry-run", async () => {
    // Allowlists
    assert.equal(
      validateJiraBaseUrl("https://acme.atlassian.net/rest/api/3/"),
      "https://acme.atlassian.net/rest/api/3",
    );
    assert.throws(() => validateJiraBaseUrl("https://evil.example.com/rest/api/3/"));
    assert.equal(validateLinearApiUrl("https://api.linear.app/graphql"), "https://api.linear.app/graphql");
    assert.throws(() => validateLinearApiUrl("http://169.254.169.254/graphql"));
    assert.equal(sanitizeAllowedReferenceUrl("https://luat.app/"), "https://luat.app/");
    assert.equal(sanitizeAllowedReferenceUrl("https://dichvucong.gov.vn/"), "https://dichvucong.gov.vn/");
    assert.equal(sanitizeAllowedReferenceUrl("https://anle.toaan.gov.vn/"), "https://anle.toaan.gov.vn/");
    assert.equal(sanitizeAllowedReferenceUrl("https://evil.example.com/"), null);

    // .env.example placeholders must be rejected
    const envLines = readFileSync(join(STARTER_DIR, ".env.example"), "utf8")
      .split(/\r?\n/)
      .filter((l) => /^(?:DOS_LEGAL_WEBHOOK_SECRET|JIRA_API_TOKEN|LINEAR_API_KEY)=/.test(l));
    assert.equal(envLines.length, 3);
    for (const line of envLines) {
      const val = line.slice(line.indexOf("=") + 1).trim();
      assert.throws(() => assertNonPlaceholderCredential(val));
    }
    assert.throws(() => assertStrongSecret("whsec_replace_me_with_32_byte_random_secret"));

    // Deep redaction
    const sampleSecret = "whsec_live_repo_contract_8a7b6c5d4e3f2019";
    const redacted = redactSecrets(
      `Authorization: Basic dXNlcjpwYXNz {"JIRA_API_TOKEN":"tok_secret_998877"} DOS_LEGAL_WEBHOOK_SECRET=${sampleSecret}`,
      [sampleSecret],
    );
    assert.ok(!redacted.includes("dXNlcjpwYXNz"));
    assert.ok(!redacted.includes("tok_secret_998877"));
    assert.ok(!redacted.includes(sampleSecret));

    // HMAC + non-evicting in_flight cache
    const cache = new DeliveryReplayCache({ maxEntries: 1, ttlMs: 60_000 });
    const fixtures = JSON.parse(readFileSync(join(STARTER_DIR, "events.example.json"), "utf8"));
    const nowMs = Date.parse("2026-07-01T12:00:00Z");
    const ts = Math.floor(nowMs / 1000);

    const signReq = (ev) => {
      const rawBody = JSON.stringify(ev);
      return verifyDosLegalWebhook({
        secret: sampleSecret,
        rawBody,
        headers: {
          "X-DOS-Legal-Timestamp": String(ts),
          "X-DOS-Legal-Delivery-Id": ev.delivery_id,
          "X-DOS-Legal-Signature": signDosLegalWebhook(sampleSecret, ts, rawBody),
        },
        replayCache: cache,
        nowMs,
        acquireInFlight: true,
      });
    };

    assert.equal(signReq(fixtures[0]).ok, true);
    const saturated = signReq(fixtures[1]);
    assert.equal(saturated.ok, false);
    assert.equal(saturated.status, 503);
    assert.equal(cache.getState(fixtures[0].delivery_id, nowMs), "in_flight");

    // Source markers: redirect: "manual" and timingSafeEqual
    const combinedSrc = [
      "src/security.mjs",
      "src/webhook.mjs",
      "src/jira-client.mjs",
      "src/linear-client.mjs",
      "src/server.mjs",
    ]
      .map((f) => readFileSync(join(STARTER_DIR, f), "utf8"))
      .join("\n");
    assert.match(combinedSrc, /redirect:\s*["']manual["']/);
    assert.match(combinedSrc, /\btimingSafeEqual\b/);

    // #545 & #546 + ADF/Markdown Sync Hash round-trip
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");
    const ticket = normalizeWebhookEventToTicket(fixtures[0], { asOfDate: "2026-12-22" });
    assert.equal(ticket.statutoryDeadline, "2025-07-01");
    assert.equal(computeSyncHash(ticket), computeSyncHash({ ...ticket, asOfDate: "2026-12-24" }));
    assert.equal(extractSyncHashFromAdf(buildJiraAdfDescription(ticket)), ticket.syncHash);
    assert.equal(extractSyncHashFromMarkdown(buildLinearDescription(ticket)), ticket.syncHash);
    assert.ok(JSON.stringify(buildJiraAdfDescription(ticket)).includes(VBHN_SEPARATION_NOTICE.en));

    const batch = await syncEventsBatch(fixtures, { offline: true, dryRun: true, provider: "both" });
    assert.equal(batch.mode, "offline_dry_run");
    assert.equal(batch.counts.total, 5);
    assert.equal(batch.counts.dry_run, 10);
    assert.equal(batch.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(batch.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    // CLI offline dry-run
    const cliRun = spawnSync(
      process.execPath,
      [join(STARTER_DIR, "src/cli.mjs"), "--offline", "--dry-run", "--provider", "both", "--json"],
      { encoding: "utf8" },
    );
    assert.equal(cliRun.status, 0, `CLI failed: ${cliRun.stderr}`);
    const cliJson = JSON.parse(cliRun.stdout);
    assert.equal(cliJson.mode, "offline_dry_run");
    assert.equal(cliJson.counts.dry_run, 10);
  });
});
