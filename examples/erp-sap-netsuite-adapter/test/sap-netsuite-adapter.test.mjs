import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  CATALOG_QUERY_MAX_LENGTH,
  DeliveryReplayCache,
  HS_NON_ADVICE_DISCLAIMER,
  HS_TARIFF_REGIMES,
  MAX_HTTP_BODY_BYTES,
  PROCEDURE_NON_ADVICE_DISCLAIMER,
  SapNetSuiteComplianceAdapter,
  assertStrongSecret,
  createSapNetSuiteAdapter,
  createSapNetSuiteHttpServer,
  evaluateAccountingGate,
  extractProcedureDriftAlerts,
  extractVbhnSeparation,
  fetchJsonStrict,
  formatProcedureDetailHtml,
  formatVietnamIsoDate,
  normalizeHsCalculateRequest,
  normalizeIsoDate,
  normalizeNetSuitePayload,
  normalizeSapBusinessOnePayload,
  redactSecrets,
  runCompliancePipeline,
  sanitizeCaseLawItems,
  sanitizeDvcqgSourceUrl,
  signDosLegalWatchPayload,
  signErpWebhookPayload,
  validateApiBaseUrl,
  verifyDosLegalWatchWebhook,
  verifyErpWebhookSignature,
} from "../src/adapter.mjs";
import { parseCliArgs } from "../src/cli.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const STARTER_DIR = resolve(__dirname, "..");

const TEST_DOS_SECRET = "dos_whsec_sap_netsuite_v043_9f3c7a2e1b8d4065";
const TEST_SAP_SECRET = "sap_b1_hmac_signing_key_v043_4a8e2c91f0b73d52";
const TEST_NS_SECRET = "netsuite_restlet_hmac_key_v043_7c1e9b4a2f608d35";

function listenOnLoopback(server) {
  return new Promise((resolvePromise, rejectPromise) => {
    server.once("error", rejectPromise);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolvePromise({
        port: addr.port,
        origin: `http://127.0.0.1:${addr.port}`,
      });
    });
  });
}

function closeServer(server) {
  return new Promise((resolvePromise) => {
    if (!server) return resolvePromise();
    server.close(() => resolvePromise());
  });
}

describe("Security controls: allowlists, SSRF/redirect guards, redaction & strong secrets", () => {
  it("enforces strict https://api.dos.ai/v1/law allowlist and blocks SSRF targets", () => {
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law/"), "https://api.dos.ai/v1/law");
    assert.equal(validateApiBaseUrl("https://beta-api.dos.ai/v1/law"), "https://beta-api.dos.ai/v1/law");

    const blocked = [
      "http://api.dos.ai/v1/law",
      "https://legacy.dos.ai/v1/law",
      "https://evil.example.com/v1/law",
      "https://api.dos.ai:8443/v1/law",
      "https://api.dos.ai/v2/law",
      "https://user:pass@api.dos.ai/v1/law",
      "https://api.dos.ai/v1/law?foo=bar",
      "https://api.dos.ai/v1/law#frag",
      "https://api.dos.ai/v1/../v1/law",
      "http://127.0.0.1:8787/v1/law",
      "https://127.0.0.1:8787/v1/law",
      "https://169.254.169.254/v1/law",
      "https://metadata.google.internal/v1/law",
      "https://10.0.0.5/v1/law",
      "https://192.168.1.10/v1/law",
      "https://172.16.0.10/v1/law",
      "https://[::ffff:127.0.0.1]/v1/law",
      "https://service.internal/v1/law",
      "ftp://api.dos.ai/v1/law",
    ];
    for (const bad of blocked) {
      assert.throws(() => validateApiBaseUrl(bad), `Expected SSRF guard to reject: ${bad}`);
    }

    assert.equal(
      validateApiBaseUrl("http://127.0.0.1:9999/v1/law", { allowLoopbackHttp: true }),
      "http://127.0.0.1:9999/v1/law",
    );
    assert.throws(() =>
      validateApiBaseUrl("http://127.0.0.1:9999/wrong", { allowLoopbackHttp: true }),
    );
    assert.throws(() =>
      validateApiBaseUrl("http://169.254.169.254/v1/law", { allowLoopbackHttp: true }),
    );
    assert.throws(() =>
      validateApiBaseUrl("https://evil.example.com/v1/law", { allowLoopbackHttp: true }),
    );
  });

  it("enforces strict https://dichvucong.gov.vn/ and https://anle.toaan.gov.vn/ allowlists", () => {
    assert.equal(
      sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
    );
    assert.equal(sanitizeDvcqgSourceUrl("http://dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn.evil.com/p/home"), null);
    assert.equal(sanitizeDvcqgSourceUrl("https://user@dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn:8443/p/home"), null);
    assert.equal(sanitizeDvcqgSourceUrl("javascript:alert(1)"), null);

    const caseLaw = sanitizeCaseLawItems({
      items: [
        {
          slug: "an-le-09",
          precedent_number: "09/2016/AL",
          title: "Valid active precedent",
          status: "active",
          source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/detail?id=9",
        },
        {
          slug: "spoofed-host",
          precedent_number: "99/2026/AL",
          title: "Spoofed host",
          status: "active",
          source_url: "https://anle.toaan.gov.vn.attacker.test/phish",
        },
        {
          slug: "bad-status",
          precedent_number: "98/2026/AL",
          title: "Unknown status",
          status: "draft",
          source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/detail?id=98",
        },
      ],
    });
    assert.equal(caseLaw.length, 1);
    assert.equal(caseLaw[0].slug, "an-le-09");
  });

  it("rejects weak/placeholder secrets including every .env.example secret and redacts sensitive material", () => {
    assert.throws(() => assertStrongSecret("short"));
    assert.throws(() => assertStrongSecret("changeme_super_long_secret_value"));
    assert.throws(() => assertStrongSecret("aaaaaaaaaaaaaaaaaaaaaaaa"));
    assert.throws(() => assertStrongSecret("<your-webhook-secret-here>"));
    assert.equal(assertStrongSecret(TEST_DOS_SECRET), TEST_DOS_SECRET);

    // Every webhook secret shipped in .env.example MUST be rejected as a placeholder
    const envExample = readFileSync(join(STARTER_DIR, ".env.example"), "utf8");
    const secretLines = envExample
      .split(/\r?\n/)
      .filter((line) => /^[A-Z0-9_]*SECRET=/.test(line));
    assert.equal(secretLines.length, 3);
    for (const line of secretLines) {
      const value = line.slice(line.indexOf("=") + 1).trim();
      assert.throws(() => assertStrongSecret(value), `Expected .env.example placeholder to be rejected: ${line}`);
    }

    const leakedText = redactSecrets(
      "Authorization: Bearer dos_sk_mock_alpha12345 B1SESSION=sap_cookie_999 oauth_signature=ns_sig_777 oauth_token_secret=ns_tok_sec_888 v1=" +
        "a".repeat(64),
      ["sap_custom_literal_secret"],
    );
    assert.ok(!leakedText.includes("dos_sk_mock_alpha12345"));
    assert.ok(!leakedText.includes("sap_cookie_999"));
    assert.ok(!leakedText.includes("ns_sig_777"));
    assert.ok(!leakedText.includes("ns_tok_sec_888"));
    assert.ok(!leakedText.includes("a".repeat(64)));

    const nested = {
      api_key: "dos_sk_mock_hidden",
      sapWebhookSecret: "sap_hidden_camel",
      headers: {
        authorization: "Bearer secret_token",
        "x-api-key": "key_123",
        "set-cookie": "B1SESSION=xyz",
        "x-dos-legal-signature": `v1=${"b".repeat(64)}`,
      },
      safe: "ok",
    };
    nested.self = nested;
    const redactedObj = redactSecrets(nested);
    assert.equal(redactedObj.api_key, "[REDACTED]");
    assert.equal(redactedObj.sapWebhookSecret, "[REDACTED]");
    assert.equal(redactedObj.headers.authorization, "[REDACTED]");
    assert.equal(redactedObj.headers["x-api-key"], "[REDACTED]");
    assert.equal(redactedObj.headers["set-cookie"], "[REDACTED]");
    assert.equal(redactedObj.headers["x-dos-legal-signature"], "[REDACTED]");
    assert.equal(redactedObj.safe, "ok");
    assert.equal(redactedObj.self, "[Circular]");
  });
});

describe("Timing-safe HMAC-SHA256 webhook verification, replay guard & action dispatch", () => {
  it("verifies valid X-DOS-Legal-Signature (including Uint8Array), blocks replay & non-object JSON without cache poisoning", () => {
    const cache = new DeliveryReplayCache();
    const nowMs = Date.parse("2026-07-01T10:00:00Z");
    const ts = Math.floor(nowMs / 1000);
    const deliveryId = "01950000-0000-7000-8000-000000000101";
    const rawBody = JSON.stringify({
      event_type: "legal.obligation.impacted",
      delivery_id: deliveryId,
      occurred_at: "2026-07-01T10:00:00Z",
      doc_uri: "vn/nd/2025/168-nd-cp",
      domains: ["enterprise", "tax"],
      effective_from: "2025-07-01",
      affected_entity_profiles: ["fdi"],
      gold_verified: true,
    });

    // 1. Forged signature MUST NOT poison dedup cache
    const forged = verifyDosLegalWatchWebhook({
      secret: TEST_DOS_SECRET,
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(ts),
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": `v1=${"0".repeat(64)}`,
      },
      replayCache: cache,
      nowMs,
    });
    assert.equal(forged.ok, false);
    assert.equal(forged.code, "WEBHOOK_SIGNATURE_INVALID");

    // 2. Validly signed non-object JSON ("null" / "[]") MUST return 400 and NOT poison dedup cache
    const nullId = "01950000-0000-7000-8000-000000000199";
    for (const nonObj of ["null", "[]", "123"]) {
      const res = verifyDosLegalWatchWebhook({
        secret: TEST_DOS_SECRET,
        rawBody: nonObj,
        headers: {
          "X-DOS-Legal-Timestamp": String(ts),
          "X-DOS-Legal-Delivery-Id": nullId,
          "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, ts, nonObj),
        },
        replayCache: cache,
        nowMs,
      });
      assert.equal(res.ok, false);
      assert.equal(res.status, 400);
      assert.equal(res.code, "WEBHOOK_BODY_INVALID_JSON");
      assert.equal(cache.has(nullId, nowMs), false);
    }

    // 3. Genuine signed delivery via Uint8Array MUST succeed
    const rawUint8 = new TextEncoder().encode(rawBody);
    const validSig = signDosLegalWatchPayload(TEST_DOS_SECRET, ts, rawUint8);
    const okRes = verifyDosLegalWatchWebhook({
      secret: TEST_DOS_SECRET,
      rawBody: rawUint8,
      headers: {
        "X-DOS-Legal-Timestamp": String(ts),
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": validSig,
      },
      replayCache: cache,
      nowMs,
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.deliveryId, deliveryId);

    // 4. Replaying genuine deliveryId MUST return 409
    const dupRes = verifyDosLegalWatchWebhook({
      secret: TEST_DOS_SECRET,
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(ts),
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": validSig,
      },
      replayCache: cache,
      nowMs,
    });
    assert.equal(dupRes.ok, false);
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.code, "WEBHOOK_DUPLICATE_DELIVERY");

    // 5. Stale timestamp (> 300s old) MUST fail replay guard
    const staleTs = ts - 301;
    const staleSig = signDosLegalWatchPayload(TEST_DOS_SECRET, staleTs, rawBody);
    const staleRes = verifyDosLegalWatchWebhook({
      secret: TEST_DOS_SECRET,
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(staleTs),
        "X-DOS-Legal-Delivery-Id": "01950000-0000-7000-8000-000000000102",
        "X-DOS-Legal-Signature": staleSig,
      },
      replayCache: cache,
      nowMs,
    });
    assert.equal(staleRes.ok, false);
    assert.equal(staleRes.code, "WEBHOOK_REPLAY_EXPIRED");

    // 6. Duplicate comma-joined headers MUST fail with 400
    const dupHeaderRes = verifyDosLegalWatchWebhook({
      secret: TEST_DOS_SECRET,
      rawBody,
      headers: {
        "X-DOS-Legal-Timestamp": `${ts}, ${ts}`,
        "X-DOS-Legal-Delivery-Id": "01950000-0000-7000-8000-000000000103",
        "X-DOS-Legal-Signature": validSig,
      },
      replayCache: cache,
      nowMs,
    });
    assert.equal(dupHeaderRes.ok, false);
    assert.equal(dupHeaderRes.status, 400);
    assert.equal(dupHeaderRes.code, "WEBHOOK_DUPLICATE_HEADER");
  });

  it("maps lifted/inactive notices to REVIEW_VENDOR, fails closed on missing tax_status_code, and releases deliveryId on handler failure", async () => {
    const nowMs = Date.parse("2026-07-01T10:00:00Z");
    const ts = Math.floor(nowMs / 1000);
    const dispatched = [];
    let shouldFail = true;

    const adapter = createSapNetSuiteAdapter({
      offline: true,
      dosLegalWebhookSecret: TEST_DOS_SECRET,
      requireLegalWatchActionHandler: true,
      onLegalWatchAction: async (payload) => {
        if (shouldFail) {
          throw new Error("SAP Service Layer timeout Bearer dos_sk_mock_99999");
        }
        dispatched.push(payload);
      },
    });

    const liftedEvent = {
      event_type: "business.risk.detected",
      delivery_id: "01950000-0000-7000-8000-000000000201",
      occurred_at: "2026-07-01T10:00:00Z",
      tax_code: "0100109106",
      tax_status_code: "00",
      provenance: {
        notice_type: "tax_invoice_suspension_lifted",
        is_active: true,
      },
    };
    const rawLifted = JSON.stringify(liftedEvent);
    const liftedHeaders = {
      "X-DOS-Legal-Timestamp": String(ts),
      "X-DOS-Legal-Delivery-Id": liftedEvent.delivery_id,
      "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, ts, rawLifted),
    };

    // First attempt fails in onLegalWatchAction -> returns 502, redacts secret, releases deliveryId
    const failedRes = await adapter.handleLegalWatchWebhook({ rawBody: rawLifted, headers: liftedHeaders, nowMs });
    assert.equal(failedRes.ok, false);
    assert.equal(failedRes.status, 502);
    assert.equal(failedRes.code, "WEBHOOK_ACTION_HANDLER_FAILED");
    assert.ok(!failedRes.message.includes("dos_sk_mock_99999"));

    // Retry with same deliveryId succeeds once ERP recovers, and lifted notice with status "00" maps to REVIEW_VENDOR
    shouldFail = false;
    const retryRes = await adapter.handleLegalWatchWebhook({ rawBody: rawLifted, headers: liftedHeaders, nowMs });
    assert.equal(retryRes.ok, true);
    assert.equal(retryRes.action_dispatched, true);
    assert.equal(retryRes.erp_action.action, "REVIEW_VENDOR");
    assert.equal(retryRes.erp_action.block_posting, false);
    assert.equal(retryRes.erp_action.live_risk_reverified, true);
    // REVIEW_VENDOR omits auto-unblock fields so human controllers confirm before releasing an existing hold
    assert.equal(retryRes.erp_action.sap_b1_udf.U_DOS_BlockPosting, undefined);
    assert.equal(retryRes.erp_action.netsuite_fields.custentity_dos_payment_hold, undefined);
    assert.equal(dispatched.length, 1);

    // Active notice on vendor 0309999999, then status "00" without provenance MUST stay HOLD_VENDOR after live recheck
    const recheckHoldId = "01950000-0000-7000-8000-000000000209";
    const recheckHoldBody = JSON.stringify({
      event_type: "business.status.changed",
      delivery_id: recheckHoldId,
      occurred_at: "2026-07-01T10:00:00Z",
      tax_code: "0309999999",
      tax_status_code: "00",
      provenance: null,
    });
    const recheckHoldRes = await adapter.handleLegalWatchWebhook({
      rawBody: recheckHoldBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(ts),
        "X-DOS-Legal-Delivery-Id": recheckHoldId,
        "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, ts, recheckHoldBody),
      },
      nowMs,
    });
    assert.equal(recheckHoldRes.ok, true);
    assert.equal(recheckHoldRes.erp_action.action, "HOLD_VENDOR");
    assert.equal(recheckHoldRes.erp_action.block_posting, true);
    assert.equal(recheckHoldRes.erp_action.sap_b1_udf.U_DOS_BlockPosting, "Y");
    assert.equal(recheckHoldRes.erp_action.netsuite_fields.custentity_dos_payment_hold, true);

    // Lifted notice with abnormal status "06" or missing status MUST stay HOLD_VENDOR (fail closed)
    for (const [suffix, statusCode] of [
      ["204", "06"],
      ["205", undefined],
    ]) {
      const id = `01950000-0000-7000-8000-000000000${suffix}`;
      const ev = {
        event_type: "business.risk.detected",
        delivery_id: id,
        occurred_at: "2026-07-01T10:00:00Z",
        tax_code: "0100109106",
        ...(statusCode !== undefined ? { tax_status_code: statusCode } : {}),
        provenance: { notice_type: "tax_invoice_suspension_lifted", is_active: true },
      };
      const rawEv = JSON.stringify(ev);
      const res = await adapter.handleLegalWatchWebhook({
        rawBody: rawEv,
        headers: {
          "X-DOS-Legal-Timestamp": String(ts),
          "X-DOS-Legal-Delivery-Id": id,
          "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, ts, rawEv),
        },
        nowMs,
      });
      assert.equal(res.ok, true);
      assert.equal(res.erp_action.action, "HOLD_VENDOR");
      assert.equal(res.erp_action.block_posting, true);
    }

    // business.status.changed with missing tax_status_code MUST fail closed to HOLD_VENDOR
    const missingStatusEvent = {
      event_type: "business.status.changed",
      delivery_id: "01950000-0000-7000-8000-000000000202",
      occurred_at: "2026-07-01T10:00:00Z",
      tax_code: "0309999999",
    };
    const rawMissing = JSON.stringify(missingStatusEvent);
    const missingRes = await adapter.handleLegalWatchWebhook({
      rawBody: rawMissing,
      headers: {
        "X-DOS-Legal-Timestamp": String(ts),
        "X-DOS-Legal-Delivery-Id": missingStatusEvent.delivery_id,
        "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, ts, rawMissing),
      },
      nowMs,
    });
    assert.equal(missingRes.ok, true);
    assert.equal(missingRes.erp_action.action, "HOLD_VENDOR");
    assert.equal(missingRes.erp_action.block_posting, true);

    // business.status.changed with status "00" BUT active adverse provenance MUST HOLD (fail closed)
    const statusZeroAdverseId = "01950000-0000-7000-8000-000000000207";
    const statusZeroAdverseBody = JSON.stringify({
      event_type: "business.status.changed",
      delivery_id: statusZeroAdverseId,
      occurred_at: "2026-07-01T10:00:00Z",
      tax_code: "0100109106",
      tax_status_code: "00",
      provenance: { notice_type: "tax_invoice_suspension", is_active: true },
    });
    const statusZeroAdverseRes = await adapter.handleLegalWatchWebhook({
      rawBody: statusZeroAdverseBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(ts),
        "X-DOS-Legal-Delivery-Id": statusZeroAdverseId,
        "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, ts, statusZeroAdverseBody),
      },
      nowMs,
    });
    assert.equal(statusZeroAdverseRes.ok, true);
    assert.equal(statusZeroAdverseRes.erp_action.action, "HOLD_VENDOR");
    assert.equal(statusZeroAdverseRes.erp_action.block_posting, true);
    assert.equal(statusZeroAdverseRes.erp_action.risk_level, "CRITICAL");

    // legal.document.repealed with doc_uri and omitted domains MUST still enrich and warn DOMAINS_MISSING
    const noDomainsId = "01950000-0000-7000-8000-000000000208";
    const noDomainsBody = JSON.stringify({
      event_type: "legal.document.repealed",
      delivery_id: noDomainsId,
      occurred_at: "2026-07-01T10:00:00Z",
      doc_uri: "vn/nd/2021/01-nd-cp",
      doc_number: "01/2021/NĐ-CP",
    });
    const noDomainsRes = await adapter.handleLegalWatchWebhook({
      rawBody: noDomainsBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(ts),
        "X-DOS-Legal-Delivery-Id": noDomainsId,
        "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, ts, noDomainsBody),
      },
      nowMs,
    });
    assert.equal(noDomainsRes.ok, true);
    assert.equal(noDomainsRes.erp_action.action, "REVIEW_REGULATORY_IMPACT");
    assert.equal(noDomainsRes.enrichment.fdi_compliance_enriched, true);
    assert.ok(noDomainsRes.enrichment.warnings.includes("DOMAINS_MISSING"));

    // Unconfigured handler when requireLegalWatchActionHandler is true -> 503 + deliveryId released
    const unconfigured = createSapNetSuiteAdapter({
      offline: true,
      dosLegalWebhookSecret: TEST_DOS_SECRET,
      requireLegalWatchActionHandler: true,
    });
    const unconfId = "01950000-0000-7000-8000-000000000203";
    const unconfBody = JSON.stringify({ ...missingStatusEvent, delivery_id: unconfId });
    const unconfRes = await unconfigured.handleLegalWatchWebhook({
      rawBody: unconfBody,
      headers: {
        "X-DOS-Legal-Timestamp": String(ts),
        "X-DOS-Legal-Delivery-Id": unconfId,
        "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, ts, unconfBody),
      },
      nowMs,
    });
    assert.equal(unconfRes.ok, false);
    assert.equal(unconfRes.status, 503);
    assert.equal(unconfRes.code, "WEBHOOK_ACTION_HANDLER_UNCONFIGURED");
    assert.equal(unconfigured.replayCache.has(unconfId, nowMs), false);

    // Concurrent retry while first delivery is still in-flight MUST return retryable 503 (not 409)
    let releaseInFlight;
    const gatePromise = new Promise((r) => {
      releaseInFlight = r;
    });
    const slowAdapter = createSapNetSuiteAdapter({
      offline: true,
      dosLegalWebhookSecret: TEST_DOS_SECRET,
      onLegalWatchAction: async () => {
        await gatePromise;
      },
    });
    const slowId = "01950000-0000-7000-8000-000000000206";
    const slowBody = JSON.stringify({ ...missingStatusEvent, delivery_id: slowId });
    const slowHeaders = {
      "X-DOS-Legal-Timestamp": String(ts),
      "X-DOS-Legal-Delivery-Id": slowId,
      "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, ts, slowBody),
    };
    const firstAttempt = slowAdapter.handleLegalWatchWebhook({ rawBody: slowBody, headers: slowHeaders, nowMs });
    const concurrentRetry = await slowAdapter.handleLegalWatchWebhook({ rawBody: slowBody, headers: slowHeaders, nowMs });
    assert.equal(concurrentRetry.ok, false);
    assert.equal(concurrentRetry.status, 503);
    assert.equal(concurrentRetry.code, "WEBHOOK_DELIVERY_IN_FLIGHT");
    releaseInFlight();
    const firstDone = await firstAttempt;
    assert.equal(firstDone.ok, true);
    const afterDoneRetry = await slowAdapter.handleLegalWatchWebhook({ rawBody: slowBody, headers: slowHeaders, nowMs });
    assert.equal(afterDoneRetry.status, 409);
    assert.equal(afterDoneRetry.code, "WEBHOOK_DUPLICATE_DELIVERY");
  });

  it("verifies SAP B1 and NetSuite inbound ERP webhook HMAC signatures in constant time", () => {
    const rawBody = JSON.stringify({ ObjectType: "BusinessPartners", FederalTaxID: "0100109106" });
    const sig = signErpWebhookPayload(TEST_SAP_SECRET, rawBody);

    assert.equal(
      verifyErpWebhookSignature({
        secret: TEST_SAP_SECRET,
        rawBody,
        headers: { "X-SAP-Signature": sig },
      }).ok,
      true,
    );

    assert.equal(
      verifyErpWebhookSignature({
        secret: TEST_SAP_SECRET,
        rawBody,
        headers: { "X-SAP-Signature": `sha256=${"f".repeat(64)}` },
      }).code,
      "ERP_SIGNATURE_INVALID",
    );

    assert.equal(
      verifyErpWebhookSignature({
        secret: TEST_SAP_SECRET,
        rawBody,
        headers: { "X-SAP-Signature": sig, "X-ERP-Signature": sig },
      }).code,
      "ERP_SIGNATURE_DUPLICATE",
    );
  });
});

describe("SAP Business One & Oracle NetSuite normalizers and fail-closed accounting gate", () => {
  it("normalizes SAP B1 Service Layer currencies accurately (DocTotal local VND, DocTotalFc * DocRate, never DocTotalSys)", () => {
    // 1. Foreign-currency SAP B1 invoice using DocTotalFc * DocRate (DocTotalSys ignored!)
    const sapFc = normalizeSapBusinessOnePayload({
      ObjectType: "PurchaseInvoices",
      DocEntry: 9001,
      DocNum: 20260701,
      CardCode: "V001",
      U_DOS_SellerTaxCode: "", // empty UDF must fall through to FederalTaxID
      FederalTaxID: "0100109106",
      TaxDate: "", // empty UDF must fall through to DocDate
      DocDate: "2026-07-01T20:00:00Z", // converts to 2026-07-02 in Asia/Ho_Chi_Minh (UTC+7)
      NumAtCard: "00001234",
      U_DOS_InvoiceSeries: "1C26TAA",
      U_DOS_InvoiceType: "vat_einvoice",
      LocalCurrency: "VND",
      DocCurrency: "USD",
      DocTotalFc: 10000,
      DocTotalSys: 10000, // MUST NEVER be treated as VND
      DocRate: 25400,
      UnexpectedSapExtraField: "must-not-leak",
    });
    assert.equal(sapFc.valid, true);
    assert.equal(sapFc.kind, "invoice");
    assert.deepEqual(sapFc.invoiceCheckRequest, {
      tax_code: "0100109106",
      invoice_date: "2026-07-02",
      invoice_amount_vnd: 254_000_000,
      invoice_type: "vat_einvoice",
    });

    // 2. Vietnam VND-local SAP B1 company with USD invoice where only DocTotal (local VND) + DocTotalSys (USD) are present
    const sapLocalVnd = normalizeSapBusinessOnePayload({
      ObjectType: "PurchaseInvoices",
      FederalTaxID: "0100109106",
      DocDate: "2026-07-01",
      LocalCurrency: "VND",
      DocCurrency: "USD",
      DocTotal: 381_000_000, // local VND
      DocTotalSys: 15000, // USD system currency (must NOT override DocTotal)
      DocRate: 25400,
    });
    assert.equal(sapLocalVnd.valid, true);
    assert.equal(sapLocalVnd.invoiceCheckRequest.invoice_amount_vnd, 381_000_000);

    // 2b. SAP Service Layer DocTotalFc: 0 with non-zero DocTotal MUST NOT discard DocTotal or trigger HOLD
    const sapVndZeroFc = normalizeSapBusinessOnePayload({
      ObjectType: "PurchaseInvoices",
      FederalTaxID: "0100109106",
      DocDate: "2026-07-01",
      DocCurrency: "VND",
      DocTotal: 485_000_000,
      DocTotalFc: 0,
    });
    assert.equal(sapVndZeroFc.valid, true);
    assert.equal(sapVndZeroFc.invoiceCheckRequest.invoice_amount_vnd, 485_000_000);

    const sapUsdLocalVndZeroFc = normalizeSapBusinessOnePayload({
      ObjectType: "PurchaseInvoices",
      FederalTaxID: "0100109106",
      DocDate: "2026-07-01",
      LocalCurrency: "VND",
      DocCurrency: "USD",
      DocTotal: 381_000_000,
      DocTotalFc: 0,
      DocRate: 25400,
    });
    assert.equal(sapUsdLocalVndZeroFc.valid, true);
    assert.equal(sapUsdLocalVndZeroFc.invoiceCheckRequest.invoice_amount_vnd, 381_000_000);

    // 2c. ERP-native invoice amounts with NEITHER document nor base currency MUST fail closed with MISSING_CURRENCY
    const sapMissingCurrency = normalizeSapBusinessOnePayload({
      ObjectType: "PurchaseInvoices",
      FederalTaxID: "0100109106",
      DocDate: "2026-07-01",
      DocTotal: 15000,
    });
    assert.equal(sapMissingCurrency.valid, false);
    assert.ok(sapMissingCurrency.errors.includes("MISSING_CURRENCY"));

    const nsMissingCurrency = normalizeNetSuitePayload({
      recordType: "vendorBill",
      taxRegNum: "0100109106",
      tranDate: "2026-07-01",
      total: 18500,
    });
    assert.equal(nsMissingCurrency.valid, false);
    assert.ok(nsMissingCurrency.errors.includes("MISSING_CURRENCY"));

    // Amount-bearing payloads without ObjectType/recordType/date MUST NOT downgrade to vendor lookup
    const sapBareAmount = normalizeSapBusinessOnePayload({
      FederalTaxID: "0100109106",
      DocCurrency: "USD",
      DocTotal: 15000,
    });
    assert.equal(sapBareAmount.valid, false);
    assert.equal(sapBareAmount.kind, "invoice");
    assert.ok(sapBareAmount.errors.includes("MISSING_INVOICE_DATE"));
    assert.ok(sapBareAmount.errors.includes("MISSING_VND_AMOUNT"));

    const nsBareAmount = normalizeNetSuitePayload({
      taxRegNum: "0100109106",
      total: 18500,
    });
    assert.equal(nsBareAmount.valid, false);
    assert.equal(nsBareAmount.kind, "invoice");
    assert.ok(nsBareAmount.errors.includes("MISSING_INVOICE_DATE"));
    assert.ok(nsBareAmount.errors.includes("MISSING_CURRENCY"));

    // 2d. USD-base SAP B1 company receiving a VND invoice uses DocTotalFc directly as VND
    const sapUsdLocalVndDoc = normalizeSapBusinessOnePayload({
      ObjectType: "PurchaseInvoices",
      FederalTaxID: "0100109106",
      DocDate: "2026-07-01",
      LocalCurrency: "USD",
      DocCurrency: "VND",
      DocTotal: 19094,
      DocTotalFc: 485_000_000,
    });
    assert.equal(sapUsdLocalVndDoc.valid, true);
    assert.equal(sapUsdLocalVndDoc.invoiceCheckRequest.invoice_amount_vnd, 485_000_000);

    // 3. Non-VND or omitted LocalCurrency / ambiguous DocTotal* MUST fail closed (MISSING_VND_AMOUNT)
    for (const sapNonVndPayload of [
      {
        ObjectType: "PurchaseInvoices",
        FederalTaxID: "0100109106",
        DocDate: "2026-07-01",
        LocalCurrency: "USD",
        DocCurrency: "USD",
        DocTotal: 15000,
        DocTotalSys: 15000,
      },
      {
        ObjectType: "PurchaseInvoices",
        FederalTaxID: "0100109106",
        DocDate: "2026-07-01",
        LocalCurrency: "USD",
        DocCurrency: "EUR",
        DocTotalFc: 10000,
        DocRate: 1.1,
      },
      {
        ObjectType: "PurchaseInvoices",
        FederalTaxID: "0100109106",
        DocDate: "2026-07-01",
        LocalCurrency: "USD",
        DocCurrency: "USD",
        DocTotalFc: 0,
        DocTotal: 15000,
        DocRate: 1,
      },
      {
        // Omitted LocalCurrency on USD document MUST fail closed
        ObjectType: "PurchaseInvoices",
        FederalTaxID: "0100109106",
        DocDate: "2026-07-01",
        DocCurrency: "USD",
        DocTotalFc: 0,
        DocTotal: 15000,
        DocRate: 1,
      },
      {
        // DocTotalFc without DocCurrency under VND local currency MUST NOT drop amount
        ObjectType: "PurchaseInvoices",
        FederalTaxID: "0100109106",
        DocDate: "2026-07-01",
        LocalCurrency: "VND",
        DocTotalFc: 15000,
        DocRate: 25400,
      },
      {
        // DocTotalSys alone MUST NOT drop amount
        ObjectType: "PurchaseInvoices",
        FederalTaxID: "0100109106",
        DocDate: "2026-07-01",
        LocalCurrency: "VND",
        DocTotalSys: 15000,
      },
    ]) {
      const res = normalizeSapBusinessOnePayload(sapNonVndPayload);
      assert.equal(res.valid, false);
      assert.ok(res.errors.includes("MISSING_VND_AMOUNT"));
    }

    // Non-VND local currency company succeeds when explicit U_DOS_TotalAmountVND is supplied
    const sapNonVndExplicit = normalizeSapBusinessOnePayload({
      ObjectType: "PurchaseInvoices",
      FederalTaxID: "0100109106",
      DocDate: "2026-07-01",
      LocalCurrency: "USD",
      DocCurrency: "EUR",
      DocTotalFc: 10000,
      DocRate: 1.1,
      U_DOS_TotalAmountVND: 279_400_000,
    });
    assert.equal(sapNonVndExplicit.valid, true);
    assert.equal(sapNonVndExplicit.invoiceCheckRequest.invoice_amount_vnd, 279_400_000);

    // NetSuite USD-base subsidiary MUST NOT treat exchangeRate: 1 or omitted currency as VND
    const nsUsdBaseFail = normalizeNetSuitePayload({
      recordType: "vendorBill",
      taxRegNum: "0100109106",
      tranDate: "2026-07-01",
      baseCurrency: "USD",
      currency: "USD",
      total: 18500,
      exchangeRate: 1,
    });
    assert.equal(nsUsdBaseFail.valid, false);
    assert.ok(nsUsdBaseFail.errors.includes("MISSING_OR_INVALID_EXCHANGE_RATE"));

    const nsUsdBaseOmittedCurrency = normalizeNetSuitePayload({
      recordType: "vendorBill",
      taxRegNum: "0100109106",
      tranDate: "2026-07-01",
      baseCurrency: "USD",
      total: 18500,
    });
    assert.equal(nsUsdBaseOmittedCurrency.valid, false);
    assert.ok(nsUsdBaseOmittedCurrency.errors.includes("MISSING_OR_INVALID_EXCHANGE_RATE"));

    // SAP B1 multi-currency BusinessPartners ("##") MUST pass vendor lookup cleanly
    const sapMultiCurrencyBp = normalizeSapBusinessOnePayload({
      ObjectType: "BusinessPartners",
      CardCode: "V-MULTI",
      FederalTaxID: "0100109106",
      Currency: "##",
    });
    assert.equal(sapMultiCurrencyBp.valid, true);
    assert.equal(sapMultiCurrencyBp.kind, "vendor");
    assert.deepEqual(sapMultiCurrencyBp.businessRiskRequest, { tax_code: "0100109106" });

    const nsUsdBaseExplicitFx = normalizeNetSuitePayload({
      recordType: "vendorBill",
      taxRegNum: "0100109106",
      tranDate: "2026-07-01",
      subsidiaryCurrency: "USD",
      currency: "USD",
      total: 18500,
      exchangeRate: 1,
      exchange_rate_vnd: 25450,
    });
    assert.equal(nsUsdBaseExplicitFx.valid, true);
    assert.equal(nsUsdBaseExplicitFx.invoiceCheckRequest.invoice_amount_vnd, 470_825_000);

    // 4. Partial PurchaseInvoices / vendorBill without date MUST NOT downgrade to vendor lookup
    const partialSapInv = normalizeSapBusinessOnePayload({
      ObjectType: "PurchaseInvoices",
      FederalTaxID: "0100109106",
    });
    assert.equal(partialSapInv.valid, false);
    assert.equal(partialSapInv.kind, "invoice");
    assert.ok(partialSapInv.errors.includes("MISSING_INVOICE_DATE"));

    const partialNsBill = normalizeNetSuitePayload({
      recordType: "vendorBill",
      taxRegNum: "0100109106",
    });
    assert.equal(partialNsBill.valid, false);
    assert.equal(partialNsBill.kind, "invoice");
    assert.ok(partialNsBill.errors.includes("MISSING_INVOICE_DATE"));

    // 5. NetSuite foreign-currency bill with explicit VND baseCurrency, ISO tranDate & currency object
    const nsNorm = normalizeNetSuitePayload({
      recordType: "vendorBill",
      tranId: "VB-881",
      taxRegNum: "0100109106-001",
      tranDate: "2026-07-15",
      baseCurrency: "VND",
      currency: { refName: "USD" },
      total: 5000,
      exchangeRate: 25500,
      custbody_vn_invoice_type: "01GTKT",
      extraCustomField: "must-not-leak",
    });
    assert.equal(nsNorm.valid, true);
    assert.deepEqual(nsNorm.invoiceCheckRequest, {
      tax_code: "0100109106-001",
      invoice_date: "2026-07-15",
      invoice_amount_vnd: 127_500_000,
      invoice_type: "vat_einvoice",
    });

    // NetSuite ambiguous slash date "7/1/2026" MUST fail closed unless explicit dateFormat ("MDY" or "DMY") is provided
    const nsAmbiguousDate = normalizeNetSuitePayload({
      recordType: "vendorBill",
      taxRegNum: "0100109106",
      tranDate: "7/1/2026",
      currency: "VND",
      total: 50_000_000,
    });
    assert.equal(nsAmbiguousDate.valid, false);
    assert.ok(nsAmbiguousDate.errors.includes("INVALID_INVOICE_DATE"));

    assert.equal(
      normalizeNetSuitePayload(
        {
          recordType: "vendorBill",
          taxRegNum: "0100109106",
          tranDate: "7/1/2026",
          currency: "VND",
          total: 50_000_000,
        },
        { dateFormat: "MDY" },
      ).invoiceCheckRequest.invoice_date,
      "2026-07-01",
    );
    assert.equal(
      normalizeNetSuitePayload(
        {
          recordType: "vendorBill",
          taxRegNum: "0100109106",
          tranDate: "7/1/2026",
          currency: "VND",
          total: 50_000_000,
        },
        { dateFormat: "DMY" },
      ).invoiceCheckRequest.invoice_date,
      "2026-01-07",
    );

    // NetSuite USD bill with omitted baseCurrency MUST NOT trust exchangeRate: 1 as VND rate
    const nsOmittedBase = normalizeNetSuitePayload({
      recordType: "vendorBill",
      taxRegNum: "0100109106",
      tranDate: "2026-07-01",
      currency: "USD",
      total: 18500,
      exchangeRate: 1,
    });
    assert.equal(nsOmittedBase.valid, false);
    assert.ok(nsOmittedBase.errors.includes("MISSING_OR_INVALID_EXCHANGE_RATE"));

    // 6. Ambiguous locale amounts, corrupt strings, and invalid currency objects MUST fail closed (HOLD)
    for (const badAmount of ["485.000", "15.000,50", ",", "0x10", "1e305"]) {
      const badNorm = normalizeSapBusinessOnePayload({
        ObjectType: "PurchaseInvoices",
        FederalTaxID: "0100109106",
        DocDate: "2026-07-01",
        DocCurrency: "VND",
        DocTotal: badAmount,
      });
      assert.equal(badNorm.valid, false, `Expected invalid amount rejection for ${badAmount}`);
      assert.ok(badNorm.errors.includes("INVALID_INVOICE_AMOUNT"));
      const gate = evaluateAccountingGate({ kind: "invoice", normalization: badNorm });
      assert.equal(gate.decision, "HOLD");
      assert.equal(gate.block_posting, true);
    }

    const badCurrencyObj = normalizeNetSuitePayload({
      recordType: "vendorBill",
      taxRegNum: "0100109106",
      tranDate: "2026-07-01",
      currency: {},
      total: 5000,
    });
    assert.equal(badCurrencyObj.valid, false);
    assert.ok(badCurrencyObj.errors.includes("INVALID_CURRENCY"));

    assert.equal(normalizeIsoDate("2026-02-29"), null);
    assert.equal(normalizeIsoDate("2026-07-01T99:99:99"), null);
    assert.equal(formatVietnamIsoDate(new Date("2026-12-22T20:00:00Z")), "2026-12-23");
  });

  it("evaluates fail-closed accounting gate and preserves issued_before_notice dossier exception", () => {
    const norm = normalizeSapBusinessOnePayload({
      FederalTaxID: "0312345678",
      DocDate: "2025-11-15",
      DocCurrency: "VND",
      DocTotal: 15_000_000,
    });

    const dossierGate = evaluateAccountingGate({
      kind: "invoice",
      normalization: norm,
      response: {
        temporal_verdict: "issued_before_notice",
        earliest_subsequent_adverse_notice_date: "2026-02-10",
        triggering_notices: [],
        applicable_regime: {
          regime_label: "Nghị định 181/2025/NĐ-CP",
          gate4_approved: true,
          cashless_proof_required: "mandatory",
          cashless_threshold_vnd: 5_000_000,
        },
        business_risk_summary: { overall_status: "adverse_bulletin_recorded", confirmed_signals: [], entity_profile: { degraded: false } },
        explanatory_dossier_checklist: [
          { item_code: "CONTRACT", title_vi: "Hợp đồng", required_level: "mandatory", notes_vi: "Lưu bản gốc." },
        ],
      },
    });
    assert.equal(dossierGate.decision, "ALLOW_WITH_DOSSIER");
    assert.equal(dossierGate.block_posting, false);
    assert.equal(dossierGate.point_in_time_preserved, true);
    assert.equal(dossierGate.erp_writeback.sap_b1_udf.U_DOS_BlockPosting, "N");
    assert.equal(dossierGate.erp_writeback.netsuite_fields.custbody_dos_payment_hold, false);

    const unapprovedGate = evaluateAccountingGate({
      kind: "invoice",
      normalization: norm,
      response: {
        temporal_verdict: "no_notice_recorded_verify_directly",
        triggering_notices: [],
        applicable_regime: { gate4_approved: false },
        business_risk_summary: { overall_status: "no_adverse_record", confirmed_signals: [], entity_profile: { degraded: false } },
      },
    });
    assert.equal(unapprovedGate.decision, "HOLD");
    assert.equal(unapprovedGate.block_posting, true);

    const errGate = evaluateAccountingGate({
      kind: "invoice",
      normalization: norm,
      upstreamError: { code: "UPSTREAM_HTTP_503", status: 503, message: "Bearer dos_sk_mock_leak123" },
    });
    assert.equal(errGate.decision, "HOLD");
    assert.equal(errGate.block_posting, true);
    assert.ok(!errGate.upstream_message.includes("dos_sk_mock_leak123"));

    // Active non-adverse tax_invoice_suspension_lifted signal MUST allow (vendor & invoice gates)
    const liftedSignal = [{ notice_type: "tax_invoice_suspension_lifted", is_active: true }];
    const vendorLiftedGate = evaluateAccountingGate({
      kind: "vendor",
      response: {
        overall_status: "no_adverse_record",
        confirmed_signals: liftedSignal,
        entity_profile: { degraded: false },
      },
    });
    assert.equal(vendorLiftedGate.decision, "ALLOW");
    assert.equal(vendorLiftedGate.block_posting, false);

    const invoiceLiftedGate = evaluateAccountingGate({
      kind: "invoice",
      normalization: norm,
      response: {
        temporal_verdict: "no_notice_recorded_verify_directly",
        triggering_notices: [],
        applicable_regime: {
          regime_label: "Nghị định 181/2025/NĐ-CP",
          gate4_approved: true,
          cashless_proof_required: "mandatory",
          cashless_threshold_vnd: 5_000_000,
        },
        business_risk_summary: {
          overall_status: "no_adverse_record",
          confirmed_signals: liftedSignal,
          entity_profile: { degraded: false },
        },
      },
    });
    assert.equal(invoiceLiftedGate.decision, "ALLOW");

    // Missing entity_profile / missing degraded MUST fail closed with TAXPAYER_PROVIDER_DEGRADED
    const missingProfileVendorGate = evaluateAccountingGate({
      kind: "vendor",
      response: { overall_status: "no_adverse_record", confirmed_signals: [] },
    });
    assert.equal(missingProfileVendorGate.decision, "HOLD");
    assert.ok(missingProfileVendorGate.reasons.includes("TAXPAYER_PROVIDER_DEGRADED"));
  });

  it("normalizes SAP B1 and NetSuite HS tariff payloads and rejects ambiguous locale decimals & invalid currency objects", () => {
    assert.equal(HS_TARIFF_REGIMES.length, 21);

    const sapHs = normalizeHsCalculateRequest({
      U_DOS_HSCode: "0901.21.10",
      CIFValue: 25000,
      LocalCurrency: "VND",
      DocCurrency: "USD",
      DocRate: 25400,
      U_DOS_FTARegime: "evfta",
      DocDate: "01/07/2026",
    });
    assert.equal(sapHs.valid, true);
    assert.deepEqual(sapHs.body, {
      hs_code: "09012110",
      cif_value: 25000,
      currency: "USD",
      exchange_rate_vnd: 25400,
      regime: "EVFTA",
      as_of: "2026-07-01",
    });

    const nsHs = normalizeHsCalculateRequest({
      custcol_hs_code: "8517.13.00",
      custcol_cif_value: "1200000000",
      currency: { refName: "VND" },
      custbody_fta_regime: "ACFTA",
    });
    assert.equal(nsHs.valid, true);
    assert.equal(nsHs.body.hs_code, "85171300");
    assert.equal(nsHs.body.regime, "ACFTA");

    assert.equal(
      normalizeHsCalculateRequest({ hs_code: "09012110", cif_value: "25.400", currency: "VND" }).valid,
      false,
    );
    assert.equal(
      normalizeHsCalculateRequest({ hs_code: "09012110", cif_value: 25000, currency: {} }).code,
      "INVALID_CURRENCY",
    );
    assert.equal(
      normalizeHsCalculateRequest({ hs_code: "09012110", cif_value: 1000, currency: "USD" }).code,
      "MISSING_EXCHANGE_RATE",
    );
    // USD-base SAP B1 & NetSuite subsidiaries MUST NOT treat DocRate / exchangeRate = 1 as VND FX rate
    assert.equal(
      normalizeHsCalculateRequest({
        custcol_hs_code: "0901.21.10",
        custcol_cif_value: 25000,
        currency: "USD",
        baseCurrency: "USD",
        exchangeRate: 1,
      }).code,
      "MISSING_EXCHANGE_RATE",
    );
    assert.equal(
      normalizeHsCalculateRequest({
        U_DOS_HSCode: "0901.21.10",
        CIFValue: 25000,
        DocCurrency: "USD",
        LocalCurrency: "USD",
        DocRate: 1,
      }).code,
      "MISSING_EXCHANGE_RATE",
    );
    // ERP-native HS CIF without document or base currency MUST return MISSING_CURRENCY; canonical cif_value keeps OpenAPI VND default
    assert.equal(
      normalizeHsCalculateRequest({ U_DOS_HSCode: "0901.21.10", CIFValue: 25000 }).code,
      "MISSING_CURRENCY",
    );
    assert.equal(
      normalizeHsCalculateRequest({ custcol_hs_code: "0901.21.10", custcol_cif_value: 25000 }).code,
      "MISSING_CURRENCY",
    );
    assert.equal(
      normalizeHsCalculateRequest({ hs_code: "0901.21.10", cif_value: 250_000_000 }).valid,
      true,
    );
    // Omitted base currency with USD DocRate/exchangeRate MUST fail closed (MISSING_EXCHANGE_RATE)
    assert.equal(
      normalizeHsCalculateRequest({
        U_DOS_HSCode: "0901.21.10",
        CIFValue: 25000,
        DocCurrency: "USD",
        DocRate: 1,
      }).code,
      "MISSING_EXCHANGE_RATE",
    );
    assert.equal(
      normalizeHsCalculateRequest({
        custcol_hs_code: "0901.21.10",
        custcol_cif_value: 25000,
        currency: "USD",
        exchangeRate: 1,
      }).code,
      "MISSING_EXCHANGE_RATE",
    );
    // Omitted document currency with non-VND baseCurrency / subsidiaryCurrency / LocalCurrency MUST NOT default to VND
    for (const omittedCurrPayload of [
      { custcol_hs_code: "0901.21.10", custcol_cif_value: 25000, baseCurrency: "USD" },
      { custcol_hs_code: "0901.21.10", custcol_cif_value: 25000, subsidiaryCurrency: "USD" },
      { U_DOS_HSCode: "0901.21.10", CIFValue: 25000, LocalCurrency: "USD" },
    ]) {
      assert.equal(normalizeHsCalculateRequest(omittedCurrPayload).code, "MISSING_EXCHANGE_RATE");
    }
    assert.equal(
      normalizeHsCalculateRequest({
        custcol_hs_code: "0901.21.10",
        custcol_cif_value: 25000,
        baseCurrency: "USD",
        exchange_rate_vnd: 25400,
      }).body.currency,
      "USD",
    );
    assert.equal(
      normalizeHsCalculateRequest({
        custcol_hs_code: "0901.21.10",
        custcol_cif_value: 25000,
        currency: "USD",
        baseCurrency: "USD",
        exchangeRate: 1,
        exchange_rate_vnd: 25400,
      }).valid,
      true,
    );
    assert.equal(
      normalizeHsCalculateRequest({
        custcol_hs_code: "0901.21.10",
        custcol_cif_value: 25000,
        currency: "VND",
        tranDate: "7/1/2026",
      }).code,
      "INVALID_AS_OF_DATE",
    );
    assert.equal(
      normalizeHsCalculateRequest(
        {
          custcol_hs_code: "0901.21.10",
          custcol_cif_value: 25000,
          currency: "VND",
          tranDate: "7/1/2026",
        },
        { dateFormat: "MDY" },
      ).body.as_of,
      "2026-07-01",
    );
    assert.equal(
      normalizeHsCalculateRequest({ hs_code: "../etc", cif_value: 1000, currency: "VND" }).code,
      "INVALID_HS_CODE",
    );
  });
});

describe("Offline dry-run pipeline & CLI (#545 Decree 168/2025/NĐ-CP + DVCQG 1.001193/1.004602)", () => {
  it("runs complete offline compliance pipeline, validates --as-of strictly, and preserves #545 parity", async () => {
    const manifest = JSON.parse(
      readFileSync(join(STARTER_DIR, "compliance-sample.example.json"), "utf8"),
    );

    // Invalid explicit asOfDate MUST throw instead of silently falling back
    await assert.rejects(
      () => runCompliancePipeline({ manifest, offline: true, asOfDate: "2026-13-99" }),
      /Invalid as_of_date/,
    );

    const report = await runCompliancePipeline({
      manifest,
      offline: true,
      nowMs: Date.parse("2026-07-01T09:00:00Z"),
    });

    assert.equal(report.mode, "offline_dry_run");
    assert.equal(report.as_of_date, "2026-07-01");
    assert.equal(report.counts.sap_b1_checked, 3);
    assert.equal(report.counts.netsuite_checked, 2);
    assert.equal(report.counts.gates_allow, 2);
    assert.equal(report.counts.gates_allow_with_dossier, 1);
    const dossierGate = report.sap_b1_results[1].gate;
    assert.equal(dossierGate.cashless_proof_required, "mandatory");
    assert.equal(typeof dossierGate.explanatory_dossier_checklist[0].item_code, "string");
    assert.equal(typeof dossierGate.statutory_citations[0].node_uri, "string");
    assert.equal(report.counts.gates_hold, 2);
    // Vendor screening emits NetSuite entity-level custentity_dos_* fields (not custbody_dos_*)
    const nsVendorGate = report.netsuite_results[1].gate;
    assert.equal(nsVendorGate.decision, "HOLD");
    assert.equal(nsVendorGate.erp_writeback.netsuite_fields.custentity_dos_payment_hold, true);
    assert.equal(nsVendorGate.erp_writeback.netsuite_fields.custbody_dos_payment_hold, undefined);

    // Pipeline preserves NetSuite tranDate ISO/dateFormat guard on hs_shipments
    const hsDateReport = await runCompliancePipeline({
      manifest: {
        hs_shipments: [
          {
            erp: "netsuite",
            reference: "IR-AMBIGUOUS",
            custcol_hs_code: "0901.21.10",
            custcol_cif_value: 250000000,
            currency: "VND",
            tranDate: "7/1/2026",
          },
          {
            erp: "netsuite",
            reference: "IR-MDY",
            custcol_hs_code: "0901.21.10",
            custcol_cif_value: 250000000,
            currency: "VND",
            tranDate: "7/1/2026",
            dateFormat: "MDY",
          },
        ],
      },
      offline: true,
    });
    assert.equal(hsDateReport.hs_results[0].result.ok, false);
    assert.equal(hsDateReport.hs_results[0].result.error.code, "INVALID_AS_OF_DATE");
    assert.equal(hsDateReport.hs_results[1].result.ok, true);
    assert.equal(hsDateReport.hs_results[1].result.data.as_of, "2026-07-01");

    // Null entry in manifest.hs_shipments MUST NOT crash the pipeline
    const nullShipmentReport = await runCompliancePipeline({
      manifest: { hs_shipments: [null] },
      offline: true,
    });
    assert.equal(nullShipmentReport.counts.hs_shipments_failed, 1);
    assert.equal(nullShipmentReport.hs_results[0].result.error.code, "INVALID_HS_CALCULATE_PAYLOAD");
    assert.equal(report.counts.hs_shipments_calculated, 2);
    assert.equal(report.counts.tthc_checked, 3);
    assert.equal(report.counts.tthc_drift_alerts, 1);
    assert.equal(report.counts.webhooks_verified, 2);
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    const byCode = new Map(report.tthc_results.map((p) => [p.code, p.result.data]));
    assert.equal(byCode.get("1.001193").has_drift_alert, false);
    assert.equal(byCode.get("1.001193").source_url_verified, true);
    assert.equal(byCode.get("1.004602").has_drift_alert, false);
    assert.equal(byCode.get("1.004602").source_url_verified, true);

    const drifted = byCode.get("2.002043");
    assert.equal(drifted.has_drift_alert, true);
    assert.equal(drifted.drift_alerts[0].doc_number, "01/2021/NĐ-CP");
    assert.ok(drifted.drift_alerts[0].drift_message.includes("168/2025/NĐ-CP"));

    assert.equal(report.webhook_results[0].enrichment.fdi_compliance_enriched, true);
    assert.equal(
      report.webhook_results[0].enrichment.vbhn_separation.consolidated_reference_vbhn.is_reference_only,
      true,
    );
    assert.equal(report.webhook_results[1].erp_action.action, "HOLD_VENDOR");
    assert.equal(report.webhook_results[1].erp_action.block_posting, true);

    // Boundary-date e-invoice statutory citation cutover: 2026-06-30 (123/2020 & 70/2025) vs 2026-07-01 (254/2026)
    const cutoverReport = await runCompliancePipeline({
      manifest: {
        sap_b1_records: [
          {
            ObjectType: "PurchaseInvoices",
            DocEntry: 901,
            DocNum: 901,
            CardCode: "V-PRE",
            CardName: "Pre Cutover Vendor",
            FederalTaxID: "0312345678",
            DocDate: "2026-06-30",
            DocCurrency: "VND",
            DocTotal: 10000000,
          },
          {
            ObjectType: "PurchaseInvoices",
            DocEntry: 902,
            DocNum: 902,
            CardCode: "V-POST",
            CardName: "Post Cutover Vendor",
            FederalTaxID: "0312345678",
            DocDate: "2026-07-01",
            DocCurrency: "VND",
            DocTotal: 10000000,
          },
        ],
      },
      offline: true,
      asOfDate: "2026-07-01",
    });
    const preCitations = cutoverReport.sap_b1_results[0].gate.statutory_citations;
    assert.ok(preCitations.some((c) => c.doc_number === "123/2020/NĐ-CP"));
    assert.ok(preCitations.some((c) => c.doc_number === "70/2025/NĐ-CP"));
    assert.ok(!preCitations.some((c) => c.doc_number === "254/2026/NĐ-CP"));

    const postCitations = cutoverReport.sap_b1_results[1].gate.statutory_citations;
    assert.ok(postCitations.some((c) => c.doc_number === "254/2026/NĐ-CP" && c.node_uri === "vn/nd/2026/254-nd-cp"));
    assert.ok(!postCitations.some((c) => c.doc_number === "123/2020/NĐ-CP"));
  });

  it("parses CLI args, rejects invalid --as-of, and runs `node src/cli.mjs --offline --json` cleanly", () => {
    const parsed = parseCliArgs([
      "--offline",
      "--audit-only",
      "--base-currency",
      "VND",
      "--input",
      "compliance-sample.example.json",
      "--as-of",
      "2026-07-01",
      "--json",
    ]);
    assert.equal(parsed.offline, true);
    assert.equal(parsed.auditOnly, true);
    assert.equal(parsed.baseCurrency, "VND");
    assert.equal(parsed.asOfDate, "2026-07-01");
    assert.equal(parsed.json, true);

    const run = spawnSync(
      process.execPath,
      [
        join(STARTER_DIR, "src/cli.mjs"),
        "--offline",
        "--input",
        join(STARTER_DIR, "compliance-sample.example.json"),
        "--json",
      ],
      { encoding: "utf8" },
    );
    assert.equal(run.status, 0, `CLI exited with ${run.status}: ${run.stderr}`);
    const out = JSON.parse(run.stdout);
    assert.equal(out.mode, "offline_dry_run");
    assert.equal(out.counts.tthc_drift_alerts, 1);

    const badDateRun = spawnSync(
      process.execPath,
      [
        join(STARTER_DIR, "src/cli.mjs"),
        "--offline",
        "--input",
        join(STARTER_DIR, "compliance-sample.example.json"),
        "--as-of",
        "2026-13-99",
      ],
      { encoding: "utf8" },
    );
    assert.notEqual(badDateRun.status, 0);
  });
});

describe("End-to-end offline loopback HTTP server & mock DOS Legal Core integration", () => {
  let mockDosServer;
  let mockDosOrigin;
  let erpServer;
  let erpOrigin;
  let upstreamHits = 0;
  const receivedActions = [];

  before(async () => {
    mockDosServer = http.createServer(async (req, res) => {
      upstreamHits += 1;
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const jsonBody = rawBody ? JSON.parse(rawBody) : null;

      const reply = (status, data) => {
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(data));
      };

      if (url.pathname === "/v1/law/risk/lookup" && jsonBody?.tax_code === "9999999999") {
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
        res.end();
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/law/risk/invoice-check") {
        assert.equal(req.headers.authorization, "Bearer dos_sk_loopback_test_key");
        reply(200, {
          tax_code: jsonBody.tax_code,
          invoice_date: jsonBody.invoice_date,
          temporal_verdict: "no_notice_recorded_verify_directly",
          triggering_notices: [],
          applicable_regime: {
            regime_label: "Nghị định 181/2025/NĐ-CP",
            gate4_approved: true,
            cashless_proof_required: "mandatory",
            cashless_threshold_vnd: 5_000_000,
          },
          business_risk_summary: {
            overall_status: "no_adverse_record",
            confirmed_signals: [],
            entity_profile: { degraded: false },
          },
          explanatory_dossier_checklist: [],
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/law/risk/lookup") {
        reply(200, {
          tax_code: jsonBody.tax_code,
          overall_status: jsonBody.tax_code === "0309999999" ? "tax_status_abnormal" : "no_adverse_record",
          confirmed_signals:
            jsonBody.tax_code === "0309999999"
              ? [{ notice_type: "tax_abandoned_address", is_active: true }]
              : jsonBody.tax_code === "0100109107"
                ? [{ notice_type: "tax_invoice_suspension_lifted", is_active: true }]
                : [],
          entity_profile: { degraded: false },
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/law/compliance/impact") {
        reply(200, {
          human_review_required: true,
          diff_summary: {
            operative_amending_acts: [
              { doc_uri: "vn/nd/2025/168-nd-cp", doc_number: "168/2025/NĐ-CP", effective_date: "2025-07-01" },
            ],
            consolidated_source_doc_uri: "vn/vbhn/2025/05-vbhn-btc",
            consolidated_source_doc_number: "05/VBHN-BTC",
          },
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/case-law") {
        reply(200, {
          items: [
            {
              slug: "an-le-09",
              precedent_number: "09/2016/AL",
              title: "Án lệ 09/2016/AL",
              status: "active",
              source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/detail?id=9",
            },
            {
              slug: "evil-case",
              precedent_number: "99/2026/AL",
              title: "Untrusted portal",
              status: "active",
              source_url: "https://evil.example.com/anle",
            },
          ],
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/catalog") {
        reply(200, {
          degraded: url.searchParams.get("q") === "degraded-test",
          items: [
            { doc_uri: "vn/vbhn/2025/05-vbhn-btc", doc_number: "05/VBHN-BTC", doc_type: "vbhn", title: "VBHN Thuế" },
          ],
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/law/hs-codes/calculate") {
        reply(200, {
          hs_code: jsonBody.hs_code,
          regime: jsonBody.regime ?? "MFN",
          cif_value_vnd: 635_000_000,
          import_duty_vnd: 0,
          vat_vnd: 63_500_000,
          landed_cost_vnd: 698_500_000,
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/procedures/2.002043") {
        reply(200, {
          procedure_code: "2.002043",
          name: "Đăng ký thành lập công ty cổ phần <script>alert(1)</script>",
          as_of_date: url.searchParams.get("as_of_date") ?? "2026-07-01",
          source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
          legal_basis_count: 2,
          linked_legal_basis_count: 1,
          has_drift_alert: true,
          legal_bases: [
            {
              doc_number: "01/2021/NĐ-CP",
              linked_doc_title: "Nghị định về đăng ký doanh nghiệp",
              doc_uri: "vn/nd/2021/01-nd-cp",
              effectiveness_status: "expired",
              drift_alert: true,
              drift_severity: "expired",
              drift_message: "Replaced by Decree 168/2025/NĐ-CP effective 2025-07-01.",
            },
            {
              doc_number: "99/2025/CV-BTC",
              doc_uri: null,
              drift_alert: false,
            },
          ],
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/law/procedures/1.001193") {
        reply(200, {
          procedure_code: "1.001193",
          name: "Đăng ký khai sinh",
          as_of_date: "2026-07-01",
          source_url: "https://evil-dvcqg.example.com/spoof",
          legal_basis_count: 1,
          linked_legal_basis_count: 1,
          has_drift_alert: false,
          legal_bases: [],
        });
        return;
      }

      reply(404, { error: "not_found" });
    });

    const dosBound = await listenOnLoopback(mockDosServer);
    mockDosOrigin = dosBound.origin;

    const adapter = createSapNetSuiteAdapter({
      apiKey: "dos_sk_loopback_test_key",
      baseUrl: `${mockDosOrigin}/v1/law`,
      allowLoopbackHttp: true,
      sapWebhookSecret: TEST_SAP_SECRET,
      netsuiteWebhookSecret: TEST_NS_SECRET,
      dosLegalWebhookSecret: TEST_DOS_SECRET,
      requireLegalWatchActionHandler: true,
      onLegalWatchAction: async (actionPayload) => {
        receivedActions.push(actionPayload);
      },
    });

    erpServer = createSapNetSuiteHttpServer(adapter);
    const erpBound = await listenOnLoopback(erpServer);
    erpOrigin = erpBound.origin;
  });

  after(async () => {
    await closeServer(erpServer);
    await closeServer(mockDosServer);
  });

  it("handles SAP B1 & NetSuite HMAC webhooks, blocks 302 redirects, and enforces HTTP 405 & 413", async () => {
    const sapBody = JSON.stringify({
      ObjectType: "PurchaseInvoices",
      FederalTaxID: "0100109106",
      DocDate: "2026-07-01",
      DocCurrency: "VND",
      DocTotal: 50_000_000,
    });
    const sapRes = await fetch(`${erpOrigin}/v1/erp/sap-b1/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-SAP-Signature": signErpWebhookPayload(TEST_SAP_SECRET, sapBody),
      },
      body: sapBody,
    });
    assert.equal(sapRes.status, 200);
    const sapJson = await sapRes.json();
    assert.equal(sapJson.ok, true);
    assert.equal(sapJson.gate.decision, "ALLOW");
    assert.equal(sapJson.gate.erp_writeback.sap_b1_udf.U_DOS_BlockPosting, "N");

    // Unsigned SAP webhook MUST return 401 with erp_writeback HOLD
    const unsignedRes = await fetch(`${erpOrigin}/v1/erp/sap-b1/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: sapBody,
    });
    assert.equal(unsignedRes.status, 401);
    const unsignedJson = await unsignedRes.json();
    assert.equal(unsignedJson.gate.decision, "HOLD");
    assert.equal(unsignedJson.gate.erp_writeback.sap_b1_udf.U_DOS_BlockPosting, "Y");

    // NetSuite vendor triggering upstream 302 redirect -> fail-closed HOLD
    const redirectBody = JSON.stringify({ recordType: "vendor", taxRegNum: "9999999999" });
    const redirRes = await fetch(`${erpOrigin}/v1/erp/netsuite/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-NetSuite-Signature": signErpWebhookPayload(TEST_NS_SECRET, redirectBody),
      },
      body: redirectBody,
    });
    assert.equal(redirRes.status, 200);
    const redirJson = await redirRes.json();
    assert.equal(redirJson.gate.decision, "HOLD");
    assert.equal(redirJson.gate.block_posting, true);

    // HTTP 405 Method Not Allowed
    const methodRes = await fetch(`${erpOrigin}/v1/erp/sap-b1/webhook`, { method: "GET" });
    assert.equal(methodRes.status, 405);
    assert.equal(methodRes.headers.get("allow"), "POST");

    // HTTP 413 Payload Too Large (> 64 KiB)
    const oversizedRes = await fetch(`${erpOrigin}/v1/erp/hs-codes/calculate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pad: "x".repeat(MAX_HTTP_BODY_BYTES + 1024) }),
    });
    assert.equal(oversizedRes.status, 413);
  });

  it("verifies incoming X-DOS-Legal-Signature webhooks over HTTP, dispatches onLegalWatchAction, and enriches FDI compliance", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const deliveryId = "01950000-0000-7000-8000-000000000777";
    const body = JSON.stringify({
      event_type: "legal.obligation.impacted",
      delivery_id: deliveryId,
      occurred_at: new Date().toISOString(),
      doc_uri: "vn/nd/2025/168-nd-cp",
      doc_number: "168/2025/NĐ-CP",
      domains: ["enterprise", "tax"],
      effective_from: "2025-07-01",
      affected_entity_profiles: ["fdi"],
      gold_verified: true,
    });
    const sig = signDosLegalWatchPayload(TEST_DOS_SECRET, nowSec, body);

    const res = await fetch(`${erpOrigin}/v1/erp/webhooks/dos-legal`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-DOS-Legal-Timestamp": String(nowSec),
        "X-DOS-Legal-Delivery-Id": deliveryId,
        "X-DOS-Legal-Signature": sig,
      },
      body,
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.action_dispatched, true);
    assert.equal(receivedActions.length, 1);
    assert.equal(json.enrichment.fdi_compliance_enriched, true);
    assert.equal(json.enrichment.vbhn_separation.operative_amending_acts[0].doc_number, "168/2025/NĐ-CP");
    assert.equal(json.enrichment.vbhn_separation.consolidated_reference_vbhn.is_reference_only, true);
    assert.equal(json.enrichment.case_law.length, 1);
    assert.equal(json.enrichment.case_law[0].slug, "an-le-09");

    // Live loopback lifted webhook where /risk/lookup returns active tax_invoice_suspension_lifted -> REVIEW_VENDOR
    const liftedId = "01950000-0000-7000-8000-000000000778";
    const liftedBody = JSON.stringify({
      event_type: "business.risk.detected",
      delivery_id: liftedId,
      occurred_at: new Date().toISOString(),
      tax_code: "0100109107",
      tax_status_code: "00",
      provenance: { notice_type: "tax_invoice_suspension_lifted", is_active: true },
    });
    const liftedHttpRes = await fetch(`${erpOrigin}/v1/erp/webhooks/dos-legal`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-DOS-Legal-Timestamp": String(nowSec),
        "X-DOS-Legal-Delivery-Id": liftedId,
        "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, nowSec, liftedBody),
      },
      body: liftedBody,
    });
    assert.equal(liftedHttpRes.status, 200);
    const liftedHttpJson = await liftedHttpRes.json();
    assert.equal(liftedHttpJson.erp_action.action, "REVIEW_VENDOR");
    assert.equal(liftedHttpJson.erp_action.live_risk_reverified, true);
  });

  it("validates HS/FTA calculation, catalog degraded no-store, and TTHC drift + XSS-safe HTML", async () => {
    const beforeHits = upstreamHits;
    const longQRes = await fetch(`${erpOrigin}/v1/erp/catalog?q=${"a".repeat(CATALOG_QUERY_MAX_LENGTH + 1)}`);
    assert.equal(longQRes.status, 400);
    // Catalog page > 500 or limit > 50 MUST be rejected locally with 400 (matching OpenAPI bounds)
    assert.equal((await fetch(`${erpOrigin}/v1/erp/catalog?page=501`)).status, 400);
    assert.equal((await fetch(`${erpOrigin}/v1/erp/catalog?limit=51`)).status, 400);
    assert.equal(upstreamHits, beforeHits);
    assert.equal((await fetch(`${erpOrigin}/v1/erp/catalog?page=500&limit=50`)).status, 200);

    const degRes = await fetch(`${erpOrigin}/v1/erp/catalog?q=degraded-test`);
    assert.equal(degRes.status, 200);
    assert.equal(degRes.headers.get("cache-control"), "no-store");
    const degJson = await degRes.json();
    assert.equal(degJson.degraded, true);
    assert.equal(degJson.has_vbhn_references, true);

    const hsRes = await fetch(`${erpOrigin}/v1/erp/hs-codes/calculate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        U_DOS_HSCode: "0901.21.10",
        CIFValue: 25000,
        LocalCurrency: "VND",
        DocCurrency: "USD",
        DocRate: 25400,
        U_DOS_FTARegime: "EVFTA",
      }),
    });
    assert.equal(hsRes.status, 200);
    const hsJson = await hsRes.json();
    assert.equal(hsJson.landed_cost_vnd, 698_500_000);
    assert.equal(hsJson.disclaimer.en, HS_NON_ADVICE_DISCLAIMER.en);

    const tthcRes = await fetch(`${erpOrigin}/v1/erp/procedures/2.002043?as_of_date=2026-07-01`);
    assert.equal(tthcRes.status, 200);
    const tthcJson = await tthcRes.json();
    assert.equal(tthcJson.has_drift_alert, true);
    assert.equal(tthcJson.unlinked_legal_basis_count, 1);
    assert.equal(tthcJson.source_url_verified, true);
    assert.ok(!tthcJson.erp_note_html.includes("<script>"));
    assert.ok(tthcJson.erp_note_html.includes("&lt;script&gt;"));
    assert.equal(tthcJson.disclaimer.vi, PROCEDURE_NON_ADVICE_DISCLAIMER.vi);

    const spoofRes = await fetch(`${erpOrigin}/v1/erp/procedures/1.001193`);
    assert.equal(spoofRes.status, 200);
    const spoofJson = await spoofRes.json();
    assert.equal(spoofJson.source_url, null);
    assert.equal(spoofJson.source_url_verified, false);

    const healthRes = await fetch(`${erpOrigin}/healthz`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.version, "0.56.0");

    assert.equal(extractProcedureDriftAlerts(tthcJson).length, 1);
    assert.equal(
      extractVbhnSeparation({ diff_summary: { operative_amending_acts: [null] } }).operative_amending_acts.length,
      0,
    );
    assert.ok(formatProcedureDetailHtml(tthcJson).includes("168/2025/NĐ-CP"));
    assert.ok(new SapNetSuiteComplianceAdapter({ offline: true }).offline);
  });
});

describe("Issue #603 hardening regressions: fail-closed server, non-evicting replay cache, accurate fdi_compliance_enriched, and content-length fast-fail", () => {
  it("enforces fail-closed requireLegalWatchActionHandler: true when passing an adapter instance to createSapNetSuiteHttpServer unless auditOnly / requireLegalWatchActionHandler: false is set", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const makeSignedReq = (deliveryId) => {
      const body = JSON.stringify({
        event_type: "business.risk.detected",
        delivery_id: deliveryId,
        occurred_at: new Date().toISOString(),
        tax_code: "0309999999",
        tax_status_code: "06",
      });
      return {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-DOS-Legal-Timestamp": String(nowSec),
          "X-DOS-Legal-Delivery-Id": deliveryId,
          "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, nowSec, body),
        },
        body,
      };
    };

    // 1. Adapter instance without explicit opt-out MUST fail closed with 503 on HTTP server
    const defaultAdapter = createSapNetSuiteAdapter({
      offline: true,
      dosLegalWebhookSecret: TEST_DOS_SECRET,
    });
    const failClosedServer = createSapNetSuiteHttpServer(defaultAdapter);
    const failClosedBound = await listenOnLoopback(failClosedServer);
    try {
      const id1 = "01950000-0000-7000-8000-000000006031";
      const res = await fetch(`${failClosedBound.origin}/v1/erp/webhooks/dos-legal`, makeSignedReq(id1));
      assert.equal(res.status, 503);
      const json = await res.json();
      assert.equal(json.ok, false);
      assert.equal(json.code, "WEBHOOK_ACTION_HANDLER_UNCONFIGURED");
      assert.equal(defaultAdapter.replayCache.has(id1), false);
    } finally {
      await closeServer(failClosedServer);
    }

    // 2. Explicit auditOnly: true or requireLegalWatchActionHandler: false opts out cleanly
    for (const [opt, deliveryId] of [
      [{ auditOnly: true }, "01950000-0000-7000-8000-000000006032"],
      [{ requireLegalWatchActionHandler: false }, "01950000-0000-7000-8000-000000006033"],
    ]) {
      const optOutAdapter = createSapNetSuiteAdapter({
        offline: true,
        dosLegalWebhookSecret: TEST_DOS_SECRET,
        ...opt,
      });
      const srv = createSapNetSuiteHttpServer(optOutAdapter);
      const bound = await listenOnLoopback(srv);
      try {
        const res = await fetch(`${bound.origin}/v1/erp/webhooks/dos-legal`, makeSignedReq(deliveryId));
        assert.equal(res.status, 200);
        const json = await res.json();
        assert.equal(json.ok, true);
        assert.equal(json.action_dispatched, false);
      } finally {
        await closeServer(srv);
      }
    }
  });

  it("never evicts in_flight entries from DeliveryReplayCache and returns 503 without dispatching when saturated", async () => {
    const nowMs = Date.parse("2026-07-01T12:00:00Z");
    const ts = Math.floor(nowMs / 1000);
    const cache = new DeliveryReplayCache({ maxEntries: 2, ttlMs: 60_000 });

    const id1 = "01950000-0000-7000-8000-000000006041";
    const id2 = "01950000-0000-7000-8000-000000006042";
    const id3 = "01950000-0000-7000-8000-000000006043";

    assert.equal(cache.markInFlight(id1, nowMs), true);
    assert.equal(cache.markInFlight(id2, nowMs), true);
    // Full of in_flight -> must return false and preserve both in_flight entries
    assert.equal(cache.markInFlight(id3, nowMs), false);
    assert.equal(cache.getState(id1, nowMs), "in_flight");
    assert.equal(cache.getState(id2, nowMs), "in_flight");
    assert.equal(cache.getState(id3, nowMs), null);

    // Mark id1 done -> id3 evicts only done id1 and preserves in_flight id2
    assert.equal(cache.markDone(id1, nowMs), true);
    assert.equal(cache.markInFlight(id3, nowMs), true);
    assert.equal(cache.getState(id1, nowMs), null);
    assert.equal(cache.getState(id2, nowMs), "in_flight");
    assert.equal(cache.getState(id3, nowMs), "in_flight");

    // End-to-end webhook handler: 1-slot cache held in_flight -> 2nd delivery returns 503 without dispatching
    let releaseFirst;
    let dispatchedCount = 0;
    const singleSlotCache = new DeliveryReplayCache({ maxEntries: 1, ttlMs: 60_000 });
    const adapter = createSapNetSuiteAdapter({
      offline: true,
      dosLegalWebhookSecret: TEST_DOS_SECRET,
      replayCache: singleSlotCache,
      requireLegalWatchActionHandler: true,
      onLegalWatchAction: async () => {
        dispatchedCount += 1;
        await new Promise((r) => {
          releaseFirst = r;
        });
      },
    });

    const makeCall = (deliveryId) => {
      const rawBody = JSON.stringify({
        event_type: "business.risk.detected",
        delivery_id: deliveryId,
        occurred_at: "2026-07-01T12:00:00Z",
        tax_code: "0309999999",
        tax_status_code: "06",
      });
      return adapter.handleLegalWatchWebhook({
        rawBody,
        headers: {
          "X-DOS-Legal-Timestamp": String(ts),
          "X-DOS-Legal-Delivery-Id": deliveryId,
          "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, ts, rawBody),
        },
        nowMs,
      });
    };

    const p1 = makeCall(id1);
    while (!releaseFirst) {
      await new Promise((r) => setTimeout(r, 10));
    }
    const saturated = await makeCall(id2);
    assert.equal(saturated.ok, false);
    assert.equal(saturated.status, 503);
    assert.equal(saturated.code, "WEBHOOK_CACHE_SATURATED");
    assert.equal(dispatchedCount, 1, "Must NOT dispatch onLegalWatchAction when replay cache is full of in_flight entries");

    releaseFirst();
    const res1 = await p1;
    assert.equal(res1.ok, true);
  });

  it("derives fdi_compliance_enriched from actual enrichment success (impactOk || caseLawOk)", async () => {
    const nowMs = Date.parse("2026-07-01T12:00:00Z");
    const ts = Math.floor(nowMs / 1000);
    let failImpact = true;
    let failCaseLaw = true;

    const mockFetch = async (url) => {
      if (String(url).includes("/compliance/impact")) {
        if (failImpact) {
          return new Response(JSON.stringify({ message: "Impact down" }), {
            status: 503,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ human_review_required: true, diff_summary: {} }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (String(url).includes("/case-law")) {
        if (failCaseLaw) {
          return new Response(JSON.stringify({ message: "Case law down" }), {
            status: 503,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("{}", { status: 404 });
    };

    const adapter = createSapNetSuiteAdapter({
      apiKey: "dos_sk_mock_fdi_enrich_key",
      dosLegalWebhookSecret: TEST_DOS_SECRET,
      fetchImpl: mockFetch,
    });

    const sendLegal = (deliveryId, extra = {}) => {
      const rawBody = JSON.stringify({
        event_type: "legal.document.amended",
        delivery_id: deliveryId,
        occurred_at: "2026-07-01T12:00:00Z",
        doc_uri: "vn/nd/2025/168-nd-cp",
        domains: ["tax", "enterprise"],
        ...extra,
      });
      return adapter.handleLegalWatchWebhook({
        rawBody,
        headers: {
          "X-DOS-Legal-Timestamp": String(ts),
          "X-DOS-Legal-Delivery-Id": deliveryId,
          "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, ts, rawBody),
        },
        nowMs,
      });
    };

    // Both upstream enrichment endpoints fail -> fdi_compliance_enriched MUST be false
    const bothFailed = await sendLegal("01950000-0000-7000-8000-000000006051");
    assert.equal(bothFailed.ok, true);
    assert.equal(bothFailed.enrichment.fdi_compliance_enriched, false);
    assert.ok(bothFailed.enrichment.warnings.some((w) => w.startsWith("COMPLIANCE_IMPACT_UNAVAILABLE:")));
    assert.ok(bothFailed.enrichment.warnings.some((w) => w.startsWith("CASE_LAW_UNAVAILABLE:")));

    // One enrichment endpoint succeeds -> fdi_compliance_enriched MUST be true
    failCaseLaw = false;
    const partialOk = await sendLegal("01950000-0000-7000-8000-000000006052");
    assert.equal(partialOk.ok, true);
    assert.equal(partialOk.enrichment.fdi_compliance_enriched, true);

    // Event omitting doc_uri and node_uri (no enrichment calls made) -> fdi_compliance_enriched MUST be false
    failImpact = false;
    const rawNoUri = JSON.stringify({
      event_type: "legal.document.amended",
      delivery_id: "01950000-0000-7000-8000-000000006053",
      occurred_at: "2026-07-01T12:00:00Z",
      domains: ["tax"],
    });
    const noUriRes = await adapter.handleLegalWatchWebhook({
      rawBody: rawNoUri,
      headers: {
        "X-DOS-Legal-Timestamp": String(ts),
        "X-DOS-Legal-Delivery-Id": "01950000-0000-7000-8000-000000006053",
        "X-DOS-Legal-Signature": signDosLegalWatchPayload(TEST_DOS_SECRET, ts, rawNoUri),
      },
      nowMs,
    });
    assert.equal(noUriRes.ok, true);
    assert.equal(noUriRes.enrichment.fdi_compliance_enriched, false);
  });

  it("fails fast on oversized Content-Length before reading response body text", async () => {
    let bodyReadCalled = false;
    let bodyCancelCalled = false;

    const fakeFetch = async () => ({
      ok: true,
      status: 200,
      redirected: false,
      headers: new Headers({ "content-length": String(100 * 1024 * 1024) }),
      body: {
        cancel: async () => {
          bodyCancelCalled = true;
        },
        getReader: () => {
          bodyReadCalled = true;
          throw new Error("getReader must not be called when Content-Length exceeds maxResponseBytes");
        },
      },
      text: async () => {
        bodyReadCalled = true;
        throw new Error("response.text() must not be called when Content-Length exceeds maxResponseBytes");
      },
    });

    const res = await fetchJsonStrict("https://api.dos.ai/v1/law/catalog", {
      maxResponseBytes: 1024,
      fetchImpl: fakeFetch,
    });

    assert.equal(res.ok, false);
    assert.equal(res.error.code, "UPSTREAM_RESPONSE_TOO_LARGE");
    assert.equal(bodyReadCalled, false, "Must fail fast before buffering huge response body");
    assert.equal(bodyCancelCalled, true);
  });
});
