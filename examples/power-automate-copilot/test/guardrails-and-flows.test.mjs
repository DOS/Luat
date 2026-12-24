import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CANONICAL_BASE_URL,
  DVCQG_ORIGIN,
  EN_DISCLAIMER,
  OFFLINE_FIXTURES,
  VI_DISCLAIMER,
  assertPinnedDosLawUrl,
  detectVbhnPrimarySourceRequirement,
  evaluateCitationApprovalGate,
  evaluateProcedureDriftGate,
  redactSecrets,
  sanitizeDvcqgSourceUrl,
} from "../src/validator.mjs";

const STARTER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("Host pinning, DVCQG provenance, VBHN primary-source checks, and fail-closed gates", () => {
  it("pins DOS Law URLs strictly to https://api.dos.ai/v1/law", () => {
    assert.equal(assertPinnedDosLawUrl("https://api.dos.ai/v1/law"), CANONICAL_BASE_URL);
    assert.equal(
      assertPinnedDosLawUrl("https://api.dos.ai/v1/law/procedures/1.001193?as_of_date=2026-12-24"),
      "https://api.dos.ai/v1/law/procedures/1.001193?as_of_date=2026-12-24"
    );
    // Valid URLSearchParams-encoded slashes (%2F) in query parameters must be accepted
    assert.equal(
      assertPinnedDosLawUrl("https://api.dos.ai/v1/law/article?node_uri=vn%2Fnd%2F2020%2F123-nd-cp%2Fart-10"),
      "https://api.dos.ai/v1/law/article?node_uri=vn%2Fnd%2F2020%2F123-nd-cp%2Fart-10"
    );
    assert.equal(
      assertPinnedDosLawUrl("https://api.dos.ai/v1/law/as-of?doc_uri=vn%2Fnd%2F2020%2F123-nd-cp&as_of_date=2026-12-24"),
      "https://api.dos.ai/v1/law/as-of?doc_uri=vn%2Fnd%2F2020%2F123-nd-cp&as_of_date=2026-12-24"
    );

    const retiredHost = ["law", "dos", "ai"].join(".");
    assert.throws(() => assertPinnedDosLawUrl(`https://${retiredHost}/v1/law`), /Host pinning violation/);
    assert.throws(() => assertPinnedDosLawUrl("http://api.dos.ai/v1/law"), /protocol must be https/);
    assert.throws(() => assertPinnedDosLawUrl("https://api.dos.ai/v1/other"), /path must start with/);
    assert.throws(() => assertPinnedDosLawUrl("https://user:pass@api.dos.ai/v1/law"), /credentials/);
    assert.throws(() => assertPinnedDosLawUrl("https://api.dos.ai/v1/law/../admin"), /traversal/);
    assert.throws(() => assertPinnedDosLawUrl("https://api.dos.ai/v1/law/%2e%2e%2fadmin"), /traversal/);
    assert.throws(() => assertPinnedDosLawUrl("https://evil.example.com/v1/law"), /Host pinning violation/);
  });

  it("enforces strict https://dichvucong.gov.vn/ DVCQG provenance", () => {
    assert.equal(
      sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193"
    );
    assert.equal(sanitizeDvcqgSourceUrl("http://dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgSourceUrl("https://dichvucong.gov.vn.evil.example/p/home"), null);
    assert.equal(sanitizeDvcqgSourceUrl("https://user:pass@dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgSourceUrl(""), null);
  });

  it("detects VBHN consolidated texts and requires primary-source statutory checks", () => {
    const vbhnBySample = detectVbhnPrimarySourceRequirement(OFFLINE_FIXTURES.vbhnConsolidatedSample);
    assert.equal(vbhnBySample.requiresPrimarySourceCheck, true);
    assert.ok(vbhnBySample.reasons.some((r) => r.includes("doc_type=vbhn")));
    assert.ok(vbhnBySample.reasons.some((r) => r.includes("doc_uri=vn/vbhn/")));
    assert.ok(vbhnBySample.guidanceEn.includes("getRelatedLaws"));
    assert.ok(vbhnBySample.guidanceVi.includes("Văn bản hợp nhất"));

    const synthesized = detectVbhnPrimarySourceRequirement({
      doc_uri: "vn/nd/2020/123-nd-cp",
      consolidation_type: "synthesized",
    });
    assert.equal(synthesized.requiresPrimarySourceCheck, true);

    const primaryStatute = detectVbhnPrimarySourceRequirement({
      doc_uri: "vn/nd/2025/168-nd-cp",
      doc_number: "168/2025/NĐ-CP",
      doc_type: "nd",
    });
    assert.equal(primaryStatute.requiresPrimarySourceCheck, false);
  });

  it("fails closed on DVCQG legal-basis drift (Decree 01/2021/NĐ-CP expired -> 168/2025/NĐ-CP) and passes clean official procedures (1.001193, 1.004602)", () => {
    // Drifted procedure referencing expired Decree 01/2021/NĐ-CP
    const driftedGate = evaluateProcedureDriftGate(OFFLINE_FIXTURES.procedureEnterpriseDrifted);
    assert.equal(driftedGate.approved, false);
    assert.equal(driftedGate.decision, "HOLD_FOR_LEGAL_REVIEW");
    assert.equal(driftedGate.drifted_bases.length, 1);
    assert.equal(driftedGate.drifted_bases[0].doc_number, "01/2021/NĐ-CP");
    assert.equal(driftedGate.drifted_bases[0].effectiveness_status, "expired");
    assert.match(driftedGate.drifted_bases[0].drift_message, /168\/2025\/NĐ-CP/);
    assert.match(driftedGate.drifted_bases[0].drift_message, /2025-07-01/);
    assert.equal(driftedGate.disclaimer.en, EN_DISCLAIMER);
    assert.equal(driftedGate.disclaimer.vi, VI_DISCLAIMER);

    // Non-DVCQG spoofed source_url fails closed even when has_drift_alert is false
    const spoofedGate = evaluateProcedureDriftGate({
      ...OFFLINE_FIXTURES.procedureBirthRegistration,
      source_url: "https://example.org/fake-dvcqg",
    });
    assert.equal(spoofedGate.approved, false);
    assert.equal(spoofedGate.decision, "HOLD_FOR_LEGAL_REVIEW");
    assert.equal(spoofedGate.source_url, null);

    // Clean official DVCQG procedures (#545 codes 1.001193 & 1.004602)
    const birthGate = evaluateProcedureDriftGate(OFFLINE_FIXTURES.procedureBirthRegistration);
    assert.equal(birthGate.approved, true);
    assert.equal(birthGate.decision, "PASS_TO_APPROVAL");
    assert.equal(birthGate.procedure_code, "1.001193");
    assert.ok(birthGate.source_url.startsWith(DVCQG_ORIGIN));

    const travelGate = evaluateProcedureDriftGate(OFFLINE_FIXTURES.procedureIntlTravelLicense);
    assert.equal(travelGate.approved, true);
    assert.equal(travelGate.decision, "PASS_TO_APPROVAL");
    assert.equal(travelGate.procedure_code, "1.004602");
    assert.ok(travelGate.source_url.startsWith(DVCQG_ORIGIN));

    // Partial legal-basis linkage & null doc_uri/effectiveness_status must fail closed
    const partiallyLinkedGate = evaluateProcedureDriftGate({
      procedure_code: "1.001193",
      source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
      has_drift_alert: false,
      legal_basis_count: 2,
      linked_legal_basis_count: 1,
      legal_bases: [
        OFFLINE_FIXTURES.procedureBirthRegistration.legal_bases[0],
        {
          id: "00000000-0000-4000-8000-000000000202",
          raw_code: "99/2020/TT-BTP",
          doc_number: "99/2020/TT-BTP",
          title: "Unlinked circular",
          ordinal: 2,
          doc_uri: null,
          effectiveness_status: null,
          is_partially_repealed: false,
          drift_alert: false,
          drift_severity: null,
          drift_message: null,
        },
      ],
    });
    assert.equal(partiallyLinkedGate.approved, false);
    assert.equal(partiallyLinkedGate.decision, "HOLD_FOR_LEGAL_REVIEW");
    assert.equal(partiallyLinkedGate.drifted_bases.length, 1);
    assert.ok(
      partiallyLinkedGate.blockers.some((b) => b.includes("partially linked (1/2)"))
    );

    // Missing or malformed drift fields must fail closed
    const sparseGate = evaluateProcedureDriftGate({
      source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
    });
    assert.equal(sparseGate.approved, false);
    assert.equal(sparseGate.decision, "HOLD_FOR_LEGAL_REVIEW");
    assert.ok(sparseGate.blockers.some((b) => b.includes("has_drift_alert")));
    assert.ok(sparseGate.blockers.some((b) => b.includes("legal_bases")));
    assert.ok(sparseGate.blockers.some((b) => b.includes("legal_basis_count")));

    const nullGate = evaluateProcedureDriftGate(null);
    assert.equal(nullGate.approved, false);
    assert.equal(nullGate.decision, "HOLD_FOR_LEGAL_REVIEW");

    // Zero legal bases verified must fail closed
    const zeroBasesGate = evaluateProcedureDriftGate({
      procedure_code: "1.001193",
      source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
      has_drift_alert: false,
      legal_basis_count: 0,
      linked_legal_basis_count: 0,
      legal_bases: [],
    });
    assert.equal(zeroBasesGate.approved, false);
    assert.equal(zeroBasesGate.decision, "HOLD_FOR_LEGAL_REVIEW");
    assert.ok(zeroBasesGate.blockers.some((b) => b.includes("zero verified legal bases")));
  });

  it("fails closed on expired, VBHN-only, missing evidence, insufficient_evidence, or missing effectiveness citations in SharePoint approval gate", () => {
    const effectiveRes = {
      uri: "vn/nd/2025/168-nd-cp",
      as_of_date: "2026-12-24",
      effectiveness_status: "effective",
    };

    // Expired Decree 01/2021/NĐ-CP
    const expiredCheck = evaluateCitationApprovalGate(
      {
        verdict: "expired",
        citation_exists: true,
        effective_on_date: false,
        evidence_pack: { confidence: "high", evidence: [] },
      },
      OFFLINE_FIXTURES.effectivenessExpiredDecree01
    );
    assert.equal(expiredCheck.approved, false);
    assert.equal(expiredCheck.decision, "HOLD_FOR_LEGAL_REVIEW");

    // Missing effectivenessResponse must fail closed
    const missingEffectiveness = evaluateCitationApprovalGate({
      verdict: "supported",
      citation_exists: true,
      effective_on_date: true,
      evidence_pack: {
        confidence: "high",
        evidence: [
          {
            node_uri: "vn/nd/2025/168-nd-cp/art-1",
            doc_number: "168/2025/NĐ-CP",
            doc_type: "nd",
            effectiveness_at_date: "effective",
          },
        ],
      },
    });
    assert.equal(missingEffectiveness.approved, false);
    assert.equal(missingEffectiveness.decision, "HOLD_FOR_LEGAL_REVIEW");
    assert.ok(missingEffectiveness.blockers.some((b) => b.includes("checkEffectiveness")));

    // Missing or empty evidence array must fail closed
    const emptyEvidence = evaluateCitationApprovalGate(
      {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: { confidence: "high", evidence: [] },
      },
      effectiveRes
    );
    assert.equal(emptyEvidence.approved, false);
    assert.equal(emptyEvidence.decision, "HOLD_FOR_LEGAL_REVIEW");
    assert.ok(emptyEvidence.blockers.some((b) => b.includes("evidence array is missing or empty")));

    // insufficient_evidence confidence must fail closed
    const insufficientConf = evaluateCitationApprovalGate(
      {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: {
          confidence: "insufficient_evidence",
          evidence: [
            {
              node_uri: "vn/nd/2025/168-nd-cp/art-1",
              doc_number: "168/2025/NĐ-CP",
              doc_type: "nd",
              effectiveness_at_date: "effective",
            },
          ],
        },
      },
      effectiveRes
    );
    assert.equal(insufficientConf.approved, false);
    assert.equal(insufficientConf.decision, "HOLD_FOR_LEGAL_REVIEW");
    assert.ok(insufficientConf.blockers.some((b) => b.includes("insufficient_evidence")));

    // Missing or unknown confidence must fail closed (allowlist: high | medium)
    for (const badConfidence of [undefined, null, "low", "unknown"]) {
      const badConfRes = evaluateCitationApprovalGate(
        {
          verdict: "supported",
          citation_exists: true,
          effective_on_date: true,
          evidence_pack: {
            ...(badConfidence !== undefined ? { confidence: badConfidence } : {}),
            evidence: [
              {
                node_uri: "vn/nd/2025/168-nd-cp/art-1",
                doc_number: "168/2025/NĐ-CP",
                doc_type: "nd",
                effectiveness_at_date: "effective",
              },
            ],
          },
        },
        effectiveRes
      );
      assert.equal(badConfRes.approved, false);
      assert.equal(badConfRes.decision, "HOLD_FOR_LEGAL_REVIEW");
    }

    // Malformed evidence items (null, {}, or missing effectiveness_at_date) must fail closed
    for (const badEvidence of [[null], [{}], [{ node_uri: "vn/nd/2025/168-nd-cp/art-1", doc_number: "168/2025/NĐ-CP" }]]) {
      const badItemRes = evaluateCitationApprovalGate(
        {
          verdict: "supported",
          citation_exists: true,
          effective_on_date: true,
          evidence_pack: {
            confidence: "high",
            evidence: badEvidence,
          },
        },
        effectiveRes
      );
      assert.equal(badItemRes.approved, false);
      assert.equal(badItemRes.decision, "HOLD_FOR_LEGAL_REVIEW");
    }

    // VBHN-only citation requires primary-source verification
    const vbhnCheck = evaluateCitationApprovalGate(
      {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: {
          confidence: "high",
          evidence: [OFFLINE_FIXTURES.vbhnConsolidatedSample],
        },
      },
      effectiveRes
    );
    assert.equal(vbhnCheck.approved, false);
    assert.equal(vbhnCheck.decision, "HOLD_FOR_LEGAL_REVIEW");
    assert.ok(vbhnCheck.warnings.some((w) => w.includes("VBHN")));

    // Verified primary statutory provision passes to human approval with bilingual disclaimers
    const validVerify = {
      verdict: "supported",
      citation_exists: true,
      effective_on_date: true,
      evidence_pack: {
        query_as_of_date: "2026-12-24",
        confidence: "high",
        evidence: [
          {
            node_uri: "vn/nd/2025/168-nd-cp/art-1",
            doc_number: "168/2025/NĐ-CP",
            doc_type: "nd",
            effectiveness_at_date: "effective",
          },
        ],
      },
    };
    const validCheck = evaluateCitationApprovalGate(validVerify, effectiveRes);
    assert.equal(validCheck.approved, true);
    assert.equal(validCheck.decision, "PASS_TO_APPROVAL");
    assert.equal(validCheck.disclaimer.en, EN_DISCLAIMER);
    assert.equal(validCheck.disclaimer.vi, VI_DISCLAIMER);

    // Mismatched effectiveness URI or date must fail closed
    const wrongUriCheck = evaluateCitationApprovalGate(validVerify, {
      uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2026-12-24",
      effectiveness_status: "effective",
    });
    assert.equal(wrongUriCheck.approved, false);
    assert.equal(wrongUriCheck.decision, "HOLD_FOR_LEGAL_REVIEW");
    assert.ok(wrongUriCheck.blockers.some((b) => b.includes("does not match any verified evidence")));

    const wrongDateCheck = evaluateCitationApprovalGate(validVerify, {
      uri: "vn/nd/2025/168-nd-cp",
      as_of_date: "2025-01-01",
      effectiveness_status: "effective",
    });
    assert.equal(wrongDateCheck.approved, false);
    assert.equal(wrongDateCheck.decision, "HOLD_FOR_LEGAL_REVIEW");
    assert.ok(wrongDateCheck.blockers.some((b) => b.includes("date mismatch")));
  });

  it("redacts Bearer tokens and DOS API keys and validates SharePoint approval flow template", () => {
    const fakeKey = ["dos_sk", "mock", "secret", "9999"].join("_");
    const redacted = redactSecrets(`Authorization: Bearer ${fakeKey} failed with ${fakeKey}`, [
      fakeKey,
    ]);
    assert.equal(redacted.includes(fakeKey), false);
    assert.ok(redacted.includes("[REDACTED]"));

    const flowRaw = readFileSync(
      join(STARTER_DIR, "flows/sharepoint-contract-approval.flow.example.json"),
      "utf8"
    );
    assert.equal(
      flowRaw.includes("createObject"),
      false,
      "Power Automate expressions must use setProperty/json('{}'), never ARM createObject()"
    );
    const flow = JSON.parse(flowRaw);
    assert.equal(flow.apiBaseUrl, CANONICAL_BASE_URL);
    assert.equal(flow.dvcqgOrigin, DVCQG_ORIGIN);
    assert.equal(flow.failClosed, true);
    assert.equal(flow.disclaimer.en, EN_DISCLAIMER);
    assert.equal(flow.disclaimer.vi, VI_DISCLAIMER);
    const opIds = flow.actions.map((a) => a.operationId).filter(Boolean);
    assert.deepEqual(opIds, [
      "verifyCitation",
      "checkEffectiveness",
      "getRelatedLaws",
      "getProcedure",
      "getHsCodeDetail",
    ]);

    // Blank CitedArticle & TariffRegime must be omitted via valid setProperty(json('{}'), ...) expressions
    const composePayload = flow.actions.find((a) => a.id === "Compose_Verify_Citation_Payload");
    assert.ok(composePayload);
    assert.match(composePayload.inputs, /setProperty\(/);
    assert.match(composePayload.inputs, /if\(empty\(trim\(coalesce\(/);

    const composeHs = flow.actions.find((a) => a.id === "Compose_HS_Tariff_Query");
    assert.ok(composeHs);
    assert.match(composeHs.inputs, /setProperty\(/);
    assert.match(composeHs.inputs, /TariffRegime/);

    // VBHN detection must inspect Verify_Citation returned evidence in addition to SharePoint columns
    const filterVbhn = flow.actions.find((a) => a.id === "Filter_Returned_VBHN_Evidence");
    assert.ok(filterVbhn);
    assert.match(filterVbhn.inputs.from, /Verify_Citation/);
    assert.match(filterVbhn.inputs.where, /doc_type/);
    assert.match(filterVbhn.inputs.where, /node_uri/);
    assert.match(filterVbhn.inputs.where, /doc_number/);

    const vbhnStep = flow.actions.find((a) => a.id === "Evaluate_VBHN_Primary_Source_Status");
    assert.ok(vbhnStep);
    assert.match(vbhnStep.inputs.vbhnDetected, /Filter_Returned_VBHN_Evidence/);

    const decision = flow.actions.find((a) => a.id === "Fail_Closed_Compliance_Decision");
    assert.deepEqual(decision.passCriteria.always, {
      "verifyCitation.verdict": "supported",
      "verifyCitation.citation_exists": true,
      "verifyCitation.effective_on_date": true,
      "verifyCitation.evidence_pack.confidence_in_high_or_medium": true,
      "Evaluate_VBHN_Primary_Source_Status.allEvidenceEffective": true,
      "Evaluate_VBHN_Primary_Source_Status.effectivenessMatchesEvidenceAndDate": true,
      "checkEffectiveness.effectiveness_status": "effective",
      "Evaluate_VBHN_Primary_Source_Status.vbhnPrimarySourceVerified": true,
    });
    assert.deepEqual(decision.passCriteria.whenProcedureCodeProvided, {
      "getProcedure.has_drift_alert": false,
      "getProcedure.source_url_prefix": "https://dichvucong.gov.vn/",
      "Evaluate_Procedure_Legal_Basis_Gate.allLegalBasesLinkedAndEffective": true,
    });
    assert.deepEqual(decision.passCriteria.whenHsCodeProvided, {
      "Evaluate_HS_Tariff_Gate.hasActiveTariffRate": true,
    });

    // Every DOS Law connector action must declare fail-closed error/timeout handling
    const connectorActions = flow.actions.filter((a) => Boolean(a.connector));
    assert.equal(connectorActions.length, 5);
    for (const action of connectorActions) {
      assert.equal(
        action.onFailureOrTimeout,
        "HOLD_FOR_LEGAL_REVIEW",
        `Connector action ${action.id} must route failures/timeouts to HOLD_FOR_LEGAL_REVIEW`
      );
    }
  });
});
