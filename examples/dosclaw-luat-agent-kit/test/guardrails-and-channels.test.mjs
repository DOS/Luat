import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BILINGUAL_DISCLAIMER,
  CANONICAL_MCP_ENDPOINT,
  DEFAULT_AGENT_API_ORIGIN,
  DVCQG_ORIGIN_PREFIX,
  redactSecrets,
  redactValueDeep,
  sanitizeDvcqgUrl,
  sanitizePrecedentUrl,
  summarizeErrorSnippet,
  validateAgentApiKey,
  validateAgentId,
  validateBaseUrl,
  validateIdempotencyKey,
  validateIsoDate,
  validateMcpEndpointUrl,
  validateMode,
  validateReleaseTag,
  validateSessionId,
  validateTimeoutMs,
  validateWebhookUrl,
} from "../src/security.mjs";
import {
  CANONICAL_21_HS_REGIMES,
  CANONICAL_22_MCP_TOOLS,
  CANONICAL_PROCEDURE_LEVELS,
  OFFLINE_LEGAL_FIXTURES,
  evaluateCitationGate,
  evaluateConsolidatedViewGate,
  evaluatePrecedentGate,
  evaluateProcedureDriftGate,
  evaluateRegulatoryImpactGate,
  validateMcpToolCall,
} from "../src/mcp-guardrails.mjs";
import {
  CHANNEL_SPECS,
  SUPPORTED_CHANNELS,
  formatLegalBriefForChannel,
  formatMultiChannelBroadcast,
  formatReleaseForChannel,
  loadChannelTemplate,
} from "../src/channels.mjs";

const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";
const SAMPLE_AGENT_KEY = "dos_ag_test_sample_99887766";
const SAMPLE_DOS_KEY = "dos_sk_test_sample_11223344";
const SAMPLE_SESSION = "ses_test_session_001";

describe("Security allowlists, validators & secret redaction", () => {
  it("enforces strict https://api.dos.ai origin allowlist and loopback test guard", () => {
    assert.equal(validateBaseUrl(DEFAULT_AGENT_API_ORIGIN), "https://api.dos.ai");
    assert.equal(validateBaseUrl("https://api.dos.ai/"), "https://api.dos.ai");

    for (const bad of [
      "",
      "http://api.dos.ai",
      "https://beta-api.dos.ai",
      `https://${["law", "dos", "ai"].join(".")}`,
      "https://evil.example",
      "https://api.dos.ai:8443",
      "https://user:pass@api.dos.ai",
      "https://api.dos.ai/v1",
      "https://api.dos.ai?q=1",
      "http://127.0.0.1:8787",
      "http://localhost:8787",
    ]) {
      assert.throws(() => validateBaseUrl(bad), `Expected ${bad} to be rejected`);
    }

    assert.equal(
      validateBaseUrl("http://127.0.0.1:8787", { allowLoopbackForTest: true }),
      "http://127.0.0.1:8787"
    );
    assert.equal(
      validateBaseUrl("http://localhost:9000/", { allowLoopbackForTest: true }),
      "http://localhost:9000"
    );
    assert.throws(() =>
      validateBaseUrl("https://evil.example", { allowLoopbackForTest: true })
    );
  });

  it("pins MCP endpoint, DVCQG portal URL, Precedent URL, and SSRF-safe webhook URL", () => {
    assert.equal(validateMcpEndpointUrl(CANONICAL_MCP_ENDPOINT), "https://api.dos.ai/mcp/law");
    for (const badMcp of [
      "http://api.dos.ai/mcp/law",
      "https://api.dos.ai/v1/law",
      `https://${["law", "dos", "ai"].join(".")}/mcp/law`,
      "https://api.dos.ai:443/mcp/law?x=1",
    ]) {
      assert.throws(() => validateMcpEndpointUrl(badMcp));
    }

    assert.equal(
      sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"
    );
    for (const badDvcqg of [
      "http://dichvucong.gov.vn/p/home",
      "https://evil.dichvucong.gov.vn/p/home",
      "https://dichvucong.gov.vn.evil.example/p/home",
      "https://user:pass@dichvucong.gov.vn/p/home",
      "https://dichvucong.gov.vn:8443/p/home",
      null,
    ]) {
      assert.equal(sanitizeDvcqgUrl(badDvcqg), null);
    }

    assert.equal(
      sanitizePrecedentUrl("https://anle.toaan.gov.vn/webcenter/portal/anle/home"),
      "https://anle.toaan.gov.vn/webcenter/portal/anle/home"
    );
    assert.equal(sanitizePrecedentUrl("https://evil.example/anle"), null);

    assert.equal(
      validateWebhookUrl("https://hooks.company.example/dos-law-watch"),
      "https://hooks.company.example/dos-law-watch"
    );
    // Legitimate DNS hosts starting with fc/fd must NOT be blocked by IPv6 ULA rules
    assert.equal(
      validateWebhookUrl("https://fcm.googleapis.com/fcm/send"),
      "https://fcm.googleapis.com/fcm/send"
    );
    for (const ssrf of [
      "http://hooks.company.example/watch",
      "https://127.0.0.1/hook",
      "https://localhost/hook",
      "https://localhost./hook",
      "https://10.0.0.5/hook",
      "https://172.16.0.1/hook",
      "https://192.168.1.10/hook",
      "https://169.254.169.254/latest/meta-data/",
      "https://[::1]/hook",
      "https://[::127.0.0.1]/hook",
      "https://[64:ff9b::7f00:1]/hook",
      "https://[fd00::1]/hook",
      "https://[fe80::1]/hook",
      "https://198.18.0.1/hook",
      "https://192.0.0.1/hook",
      "https://metadata.internal/hook",
      "https://metadata.google.internal./hook",
      "https://user:pass@hooks.company.example/hook",
    ]) {
      assert.throws(() => validateWebhookUrl(ssrf), `Expected SSRF URL ${ssrf} to be rejected`);
    }
  });

  it("validates UUID agent ID, dos_ag_ API key, ses_ session id, Idempotency-Key, tag, mode, and date", () => {
    assert.equal(validateAgentId(VALID_UUID), VALID_UUID);
    assert.throws(() => validateAgentId("550E8400-E29B-41D4-A716-446655440000"));
    assert.throws(() => validateAgentId("../admin"));

    assert.equal(validateAgentApiKey(SAMPLE_AGENT_KEY), SAMPLE_AGENT_KEY);
    assert.throws(() => validateAgentApiKey(SAMPLE_DOS_KEY));
    assert.throws(() => validateAgentApiKey("dos_ag_bad\r\nX-Inject: 1"));

    assert.equal(validateSessionId(SAMPLE_SESSION), SAMPLE_SESSION);
    assert.throws(() => validateSessionId("session_123"));

    assert.equal(validateIdempotencyKey("dos-luat-release-v0.54.0"), "dos-luat-release-v0.54.0");
    assert.throws(() => validateIdempotencyKey("bad key with space"));

    assert.deepEqual(validateReleaseTag("0.54.0"), {
      tag: "v0.54.0",
      version: "0.54.0",
      idempotencyKey: "dos-luat-release-v0.54.0",
    });
    assert.throws(() => validateReleaseTag("latest"));

    assert.equal(validateMode("auto"), "auto");
    assert.equal(validateMode("draft"), "draft");
    assert.equal(validateMode(""), "draft");
    assert.equal(validateMode(undefined), "draft");
    assert.throws(() => validateMode("publish"));

    assert.equal(validateIsoDate("2025-07-01"), "2025-07-01");
    assert.throws(() => validateIsoDate("2025-02-30"));

    assert.equal(validateTimeoutMs(5000), 5000);
    assert.throws(() => validateTimeoutMs(50));
  });

  it("redacts dos_ag_*, dos_sk_*, ses_*, Bearer/Authorization headers, query params, and extra secrets", () => {
    const raw =
      `Authorization: Bearer ${SAMPLE_AGENT_KEY} key=${SAMPLE_DOS_KEY} ` +
      `session=${SAMPLE_SESSION} url=https://api.dos.ai/x?api_key=raw_secret_123&session_id=ses_abc ` +
      `json={"authorization":"Token custom_tok_999"}`;
    const redacted = redactSecrets(raw, [SAMPLE_AGENT_KEY, "raw_secret_123"]);
    assert.ok(!redacted.includes(SAMPLE_AGENT_KEY));
    assert.ok(!redacted.includes(SAMPLE_DOS_KEY));
    assert.ok(!redacted.includes(SAMPLE_SESSION));
    assert.ok(!redacted.includes("raw_secret_123"));
    assert.ok(!redacted.includes("custom_tok_999"));
    assert.ok(redacted.includes("[REDACTED]"));

    // Object-shaped key-aware redaction covers authorization, api_key, signing_secret_once, signing_secret, webhook_secret, token, session_id
    const objRedacted = redactValueDeep({
      authorization: "Token opaque_abc123",
      api_key: "opaque_api_key_val",
      signing_secret_once: "super_long_webhook_signing_secret_32chars",
      signing_secret: "whsec_live_1234567890",
      webhook_secret: "wh_secret_987654",
      session_id: "opaque_sess_val",
      headers: { Authorization: "Bearer dos_ag_[REDACTED]" },
      content: [
        {
          type: "text",
          text: '{"signing_secret_once":"whsec_embedded_999","signing_secret":"wh_sig_888","webhook_secret":"wh_hook_777","api_key":"opaque_inline_key","null_field":null}',
        },
      ],
      safe_field: "hello",
    });
    assert.equal(objRedacted.authorization, "[REDACTED]");
    assert.equal(objRedacted.api_key, "[REDACTED]");
    assert.equal(objRedacted.signing_secret_once, "[REDACTED]");
    assert.equal(objRedacted.signing_secret, "[REDACTED]");
    assert.equal(objRedacted.webhook_secret, "[REDACTED]");
    assert.equal(objRedacted.session_id, "[REDACTED]");
    assert.equal(objRedacted.headers.Authorization, "Bearer dos_ag_[REDACTED]");
    assert.equal(objRedacted.safe_field, "hello");

    // Serialized JSON inside assistant text blocks must be redacted and remain valid JSON
    const embeddedJson = JSON.parse(objRedacted.content[0].text);
    assert.equal(embeddedJson.signing_secret_once, "[REDACTED]");
    assert.equal(embeddedJson.signing_secret, "[REDACTED]");
    assert.equal(embeddedJson.webhook_secret, "[REDACTED]");
    assert.equal(embeddedJson.api_key, "[REDACTED]");
    assert.equal(embeddedJson.null_field, null);

    // HTTP error snippets containing serialized JSON or key=value secrets are fully redacted
    const errSnippet = summarizeErrorSnippet(
      '{"error":"webhook_failed","signing_secret_once":"whsec_err_123456","webhook_secret":"wh_err_654321"} api_key=err_key_999 signing_secret=sig_err_111'
    );
    assert.ok(!errSnippet.includes("whsec_err_123456"));
    assert.ok(!errSnippet.includes("wh_err_654321"));
    assert.ok(!errSnippet.includes("err_key_999"));
    assert.ok(!errSnippet.includes("sig_err_111"));
    assert.ok(errSnippet.includes("[REDACTED]"));
  });
});

describe("22-MCP tool guardrails & fail-closed legal gates (#545 parity)", () => {
  it("exposes exact 22 canonical MCP tools and validates pre-call rules", () => {
    assert.equal(CANONICAL_22_MCP_TOOLS.length, 22);
    assert.equal(CANONICAL_21_HS_REGIMES.length, 21);
    assert.deepEqual(CANONICAL_PROCEDURE_LEVELS, ["ministry", "province", "ward"]);

    // Valid read-only calls across key categories
    assert.equal(validateMcpToolCall("search_laws", { query: "Nghị định 168/2025", as_of_date: "2026-12-24" }).allowed, true);
    assert.equal(validateMcpToolCall("get_article", { node_uri: "vn/nd/2025/168-nd-cp/art-1" }).allowed, true);
    assert.equal(validateMcpToolCall("get_law_as_of", { doc_uri: "vn/nd/2025/168-nd-cp", as_of_date: "2026-12-24", locale: "vi" }).allowed, true);
    assert.equal(validateMcpToolCall("check_effectiveness", { doc_uri_or_node_uri: "vn/nd/2021/01-nd-cp", as_of_date: "2026-12-24" }).allowed, true);
    assert.equal(validateMcpToolCall("compare_versions", { node_uri: "vn/nd/2020/123-nd-cp/art-10", date_a: "2022-07-01", date_b: "2026-12-24" }).allowed, true);
    assert.equal(validateMcpToolCall("get_hs_tariff", { hs_code: "09012110", regime: "EVFTA" }).allowed, true);
    assert.equal(validateMcpToolCall("get_procedure", { code_or_slug: "1.001193", as_of_date: "2026-12-24" }).allowed, true);
    assert.equal(validateMcpToolCall("check_business_risk", { tax_code: "0100109106" }).allowed, true);
    assert.equal(validateMcpToolCall("check_invoice_vendor_risk", { tax_code: "0100109106", invoice_date: "2026-12-01" }).allowed, true);

    // Reject unknown tool
    assert.throws(() => validateMcpToolCall("drop_database", {}), /Unsupported MCP tool/);

    // Reject server-bound tenant override anywhere in arguments
    assert.throws(
      () =>
        validateMcpToolCall(
          "subscribe_changes",
          { domains: ["tax"], delivery_mode: "in_app_only", tenant_org_id: "org-evil" },
          { ownerApprovedMutation: true }
        ),
      /server-bound tenant identifiers/
    );

    // Require owner approval for mutating subscribe_changes
    assert.throws(
      () => validateMcpToolCall("subscribe_changes", { domains: ["tax"], delivery_mode: "in_app_only" }),
      /explicit owner confirmation/
    );
    assert.equal(
      validateMcpToolCall(
        "subscribe_changes",
        {
          domains: ["tax"],
          delivery_mode: "webhook",
          webhook_url: "https://hooks.company.example/watch",
        },
        { ownerApprovedMutation: true }
      ).mutating,
      true
    );

    // Reject scope='central' combined with province
    assert.throws(
      () => validateMcpToolCall("search_laws", { query: "thuế", scope: "central", province: "ha-noi" }),
      /cannot combine scope='central' with province/
    );

    // Reject reversed dates on compare_versions / assess_regulatory_impact
    assert.throws(
      () =>
        validateMcpToolCall("assess_regulatory_impact", {
          doc_uri: "vn/nd/2025/168-nd-cp",
          date_a: "2026-12-24",
          date_b: "2025-07-01",
          entity_profile: { entity_type: "llc" },
        }),
      /date_a <= date_b/
    );
  });

  it("enforces fail-closed DVCQG drift gate (#545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP) and passes clean official procedures", () => {
    const cleanBirth = evaluateProcedureDriftGate(OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration);
    assert.equal(cleanBirth.approved, true);
    assert.equal(cleanBirth.decision, "PASS_WITH_DISCLAIMER");
    assert.ok(cleanBirth.sanitizedSourceUrl.startsWith(DVCQG_ORIGIN_PREFIX));

    const cleanTravel = evaluateProcedureDriftGate(OFFLINE_LEGAL_FIXTURES.procedureIntlTravelLicense);
    assert.equal(cleanTravel.approved, true);
    assert.equal(cleanTravel.decision, "PASS_WITH_DISCLAIMER");

    const driftedEnterprise = evaluateProcedureDriftGate(OFFLINE_LEGAL_FIXTURES.procedureEnterpriseDrifted);
    assert.equal(driftedEnterprise.approved, false);
    assert.equal(driftedEnterprise.decision, "HOLD_FOR_LEGAL_REVIEW");
    assert.ok(driftedEnterprise.reasons.some((r) => r.includes("01/2021/NĐ-CP") && r.includes("168/2025/NĐ-CP")));

    // Off-origin source_url fails closed
    const spoofed = evaluateProcedureDriftGate({
      ...OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration,
      source_url: "https://evil.example/dvcqg?ma_thu_tuc=1.001193",
    });
    assert.equal(spoofed.approved, false);
    assert.equal(spoofed.decision, "HOLD_FOR_LEGAL_REVIEW");

    // Malformed numeric counts, missing has_drift_alert, empty/mismatched legal_bases,
    // or non-effective/unlinked basis items fail closed
    for (const malformed of [
      { ...OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration, linked_legal_basis_count: "bad" },
      { ...OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration, has_drift_alert: undefined },
      { ...OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration, legal_bases: [] },
      { ...OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration, legal_bases: null },
      {
        ...OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration,
        legal_bases: [
          {
            ...OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration.legal_bases[0],
            effectiveness_status: "not_yet_effective",
          },
        ],
      },
      {
        ...OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration,
        legal_bases: [
          {
            ...OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration.legal_bases[0],
            effectiveness_status: null,
          },
        ],
      },
      {
        ...OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration,
        legal_bases: [
          {
            ...OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration.legal_bases[0],
            doc_uri: null,
          },
        ],
      },
      {
        ...OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration,
        legal_bases: [
          {
            ...OFFLINE_LEGAL_FIXTURES.procedureBirthRegistration.legal_bases[0],
            drift_alert: undefined,
          },
        ],
      },
    ]) {
      const gated = evaluateProcedureDriftGate(malformed);
      assert.equal(gated.approved, false);
      assert.equal(gated.decision, "HOLD_FOR_LEGAL_REVIEW");
    }
  });

  it("enforces citation, VBHN consolidation, precedent, and regulatory-impact gates", () => {
    for (const failCase of [
      { verdict: "expired", citation_exists: true, effective_on_date: false },
      { verdict: "supported", citation_exists: true, effective_on_date: null },
      { citation_exists: true, effective_on_date: true },
      { verdict: "unknown_status", citation_exists: true, effective_on_date: true },
      { verdict: "supported", citation_exists: false, effective_on_date: true },
    ]) {
      assert.equal(evaluateCitationGate(failCase).approved, false);
      assert.equal(evaluateCitationGate(failCase).decision, "BLOCK_UNVERIFIED_CITATION");
    }
    assert.equal(
      evaluateCitationGate({ verdict: "supported", citation_exists: true, effective_on_date: true }).approved,
      true
    );
    assert.equal(
      evaluateCitationGate({ verdict: "partially_supported", citation_exists: true, effective_on_date: true }).decision,
      "PASS_WITH_CAVEATS"
    );

    const vbhn = evaluateConsolidatedViewGate({
      consolidation_type: "synthesized",
      official_source_disclaimer: "Reference only.",
    });
    assert.equal(vbhn.ok, true);
    assert.ok(vbhn.warnings[0].includes("non-binding"));

    assert.equal(
      evaluatePrecedentGate({
        source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/detail",
        status: "active",
      }).approved,
      true
    );
    assert.equal(
      evaluatePrecedentGate({
        source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/detail",
        status: "revoked",
      }).approved,
      false
    );

    assert.equal(evaluateRegulatoryImpactGate({ human_review_required: true }).ok, true);
    assert.equal(evaluateRegulatoryImpactGate({ human_review_required: false }).ok, false);
  });
});

describe("Channel templates & multi-channel release/legal formatting", () => {
  it("loads all 4 channel templates and renders within strict per-channel character ceilings", () => {
    for (const channel of SUPPORTED_CHANNELS) {
      const tpl = loadChannelTemplate(channel);
      assert.ok(tpl.includes("Release Broadcast Template"));
      assert.ok(tpl.includes("Legal Assistant Brief Template"));
    }

    const hugeChangelog = Array.from(
      { length: 25 },
      (_, idx) => `- Feature ${idx + 1}: ${"chi tiết cập nhật pháp lý Việt Nam ".repeat(6)}`
    ).join("\n");

    const bundle = formatMultiChannelBroadcast({
      channels: SUPPORTED_CHANNELS,
      tag: "v0.54.0",
      releaseDate: "2026-12-24",
      changelogBody: hugeChangelog,
      mode: "draft",
    });

    assert.equal(bundle.tag, "v0.54.0");
    assert.equal(bundle.mode, "draft");
    for (const channel of SUPPORTED_CHANNELS) {
      const msg = bundle.messages[channel];
      assert.ok(msg.charCount <= CHANNEL_SPECS[channel].maxChars);
      assert.equal(msg.publishable, false);
      assert.equal(msg.requiredLinks.length, 5);
      for (const link of msg.requiredLinks) {
        assert.ok(msg.text.includes(link), `${channel} missing official link ${link}`);
      }
      assert.ok(msg.text.includes("BẢN NHÁP CHỜ DUYỆT 1 CHẠM"));
      if (!CHANNEL_SPECS[channel].allowMarkdownLinks) {
        assert.doesNotMatch(msg.text, /\[[^\]]+\]\(https?:\/\/[^)]+\)/);
      }
    }

    const autoDiscord = formatReleaseForChannel({
      channel: "discord",
      tag: "v0.54.0",
      releaseDate: "2026-12-24",
      changelogBody: "- Added DOS Claw blueprint kit.",
      mode: "auto",
    });
    assert.equal(autoDiscord.publishable, true);
    assert.ok(autoDiscord.text.includes("[GitHub Release (v0.54.0)]("));

    // Prose-only changelog fallback strips raw Markdown syntax while preserving full URLs on Zalo & Facebook
    const proseChangelog =
      "### Summary\nXem chi tiết **bộ khung DOS Claw** và công cụ `verify_citation` tại [Tài liệu hướng dẫn](https://docs.luat.app/dosclaw).";
    for (const plainChannel of ["zalo", "facebook"]) {
      const rendered = formatReleaseForChannel({
        channel: plainChannel,
        tag: "v0.54.0",
        releaseDate: "2026-12-24",
        changelogBody: proseChangelog,
        mode: "draft",
      });
      assert.doesNotMatch(rendered.text, /\[[^\]]+\]\(https?:\/\/[^)]+\)/);
      assert.ok(!rendered.text.includes("**bộ khung DOS Claw**"));
      assert.ok(!rendered.text.includes("`verify_citation`"));
      assert.ok(rendered.text.includes("Tài liệu hướng dẫn (https://docs.luat.app/dosclaw)"));
    }
  });

  it("renders grounded legal briefs with strict DVCQG provenance and mandatory EN/VI disclaimers", () => {
    for (const channel of SUPPORTED_CHANNELS) {
      const brief = formatLegalBriefForChannel({
        channel,
        asOfDate: "2026-12-24",
        summary: "Nghị định 01/2021/NĐ-CP đã được thay thế bởi Nghị định 168/2025/NĐ-CP từ 2025-07-01.",
        citations: ["vn/nd/2025/168-nd-cp"],
        dvcqgSourceUrl: OFFLINE_LEGAL_FIXTURES.procedureEnterpriseDrifted.source_url,
      });
      assert.ok(brief.text.includes(BILINGUAL_DISCLAIMER.en));
      assert.ok(brief.text.includes(BILINGUAL_DISCLAIMER.vi));
      assert.ok(brief.text.includes("https://dichvucong.gov.vn/"));
    }

    assert.throws(
      () =>
        formatLegalBriefForChannel({
          channel: "zalo",
          asOfDate: "2026-12-24",
          summary: "Test",
          dvcqgSourceUrl: "https://evil.example/fake",
        }),
      /https:\/\/dichvucong\.gov\.vn\//
    );
  });
});
