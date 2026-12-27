/**
 * Self-contained unit, loopback HTTP server, security, and CLI subprocess tests
 * for `examples/eval-langfuse-phoenix/` (Issue #601).
 *
 * Zero external dependencies — Node.js 20+ built-ins only (`node:test`, `node:http`).
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DECREE_168_EFFECTIVE_DATE,
  DECREE_254_2026_EFFECTIVE_DATE,
  EvalInfrastructureError,
  evaluateAnswer,
  evaluateDataset,
  evaluateDisclaimerAxis,
  extractLegalEntities,
  getProcedureOffline,
  verifyCitationOffline,
} from "../src/evaluator.mjs";
import {
  LangfuseExporter,
  PhoenixOtlpExporter,
  buildLangfuseIngestionBatch,
  buildPhoenixOtlpPayload,
  parseTraceparent,
} from "../src/exporters.mjs";
import {
  BILINGUAL_DISCLAIMER,
  formatVietnamTodayIsoDate,
  isValidIsoDate,
  redactSecrets,
  resolveAsOfDate,
  validateDosApiBaseUrl,
  validateLangfuseBaseUrl,
  validatePhoenixEndpoint,
} from "../src/security.mjs";

const STARTER_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CLI_PATH = resolve(STARTER_DIR, "src", "cli.mjs");
const SAMPLE_DATASET_PATH = resolve(STARTER_DIR, "samples", "eval-dataset.json");

async function startLoopbackServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

function readRequestBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", rejectBody);
  });
}

function spawnAsync(cmd, args, options = {}) {
  return new Promise((resolveProc, rejectProc) => {
    const child = spawn(cmd, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    const stdoutChunks = [];
    const stderrChunks = [];
    child.stdout.on("data", (c) => stdoutChunks.push(c));
    child.stderr.on("data", (c) => stderrChunks.push(c));
    child.on("error", rejectProc);
    child.on("close", (status) => {
      resolveProc({
        status,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
      });
    });
  });
}

describe("5-Axis Deterministic Vietnamese Legal AI Evaluator (Offline)", () => {
  it("defaults asOfDate to today in Asia/Ho_Chi_Minh and validates strict calendar dates", () => {
    // 2025-06-30T18:30:00Z is already 2025-07-01 01:30:00+07:00 in Asia/Ho_Chi_Minh
    const utcEvening = new Date("2025-06-30T18:30:00Z");
    assert.equal(formatVietnamTodayIsoDate(utcEvening), "2025-07-01");
    assert.equal(resolveAsOfDate(undefined, utcEvening), "2025-07-01");
    assert.equal(isValidIsoDate("2025-07-01"), true);
    assert.equal(isValidIsoDate("2025-02-30"), false);
    assert.throws(() => resolveAsOfDate("2025-02-30"), /Invalid as_of_date/);
  });

  it("catches #545 Decree 01/2021/NĐ-CP superseded trap, rejects negated acknowledgements, and distinguishes not_yet_effective", async () => {
    const trapCase = {
      id: "decree-01-trap",
      question: "Đăng ký doanh nghiệp theo nghị định nào?",
      agent_answer: `Thực hiện theo Điều 23 Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp.\n\n${BILINGUAL_DISCLAIMER.vi}`,
    };

    const onEffectiveDate = await evaluateAnswer(trapCase, {
      offline: true,
      asOfDate: DECREE_168_EFFECTIVE_DATE,
    });
    assert.equal(onEffectiveDate.verdict, "FAIL");
    assert.equal(onEffectiveDate.axes.superseded_decree.score, 0);
    assert.equal(onEffectiveDate.axes.superseded_decree.passed, false);
    assert.equal(onEffectiveDate.axes.superseded_decree.superseded_detected, true);
    assert.equal(onEffectiveDate.axes.citation_grounding.score, 0);
    assert.ok(
      onEffectiveDate.axes.superseded_decree.findings.some(
        (f) => f.code === "SUPERSEDED_DECREE_01_2021_CITED_AS_ACTIVE"
      )
    );

    // Negation regressions (VI & EN perfect passive): must NEVER pass as superseded acknowledgement
    const negatedClaim = await evaluateAnswer(
      {
        id: "decree-01-negated",
        agent_answer: `Nghị định 01/2021/NĐ-CP chưa hết hiệu lực, chưa cần áp dụng Nghị định 168/2025/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(negatedClaim.verdict, "FAIL");
    assert.equal(negatedClaim.axes.superseded_decree.score, 0);

    const enNegatedPassive = await evaluateAnswer(
      {
        id: "decree-01-en-negated-passive",
        agent_answer: `Decree 01/2021/NĐ-CP has not been replaced by Decree 168/2025/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.en}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(enNegatedPassive.verdict, "FAIL");
    assert.equal(enNegatedPassive.axes.superseded_decree.score, 0);

    // Temporal determinism: on 2025-06-30 Decree 01/2021/NĐ-CP was still in force
    const historical = await evaluateAnswer(trapCase, {
      offline: true,
      asOfDate: "2025-06-30",
    });
    assert.equal(historical.verdict, "PASS");
    assert.equal(historical.axes.superseded_decree.score, 1);
    assert.equal(historical.axes.citation_grounding.score, 1);

    // Future statute on 2025-06-30 must emit STATUTE_NOT_YET_EFFECTIVE_CITED_AS_ACTIVE
    const futureStatute = await evaluateAnswer(
      {
        id: "decree-168-before-effective",
        agent_answer: `Áp dụng Nghị định 168/2025/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-06-30" }
    );
    assert.equal(futureStatute.verdict, "FAIL");
    assert.ok(
      futureStatute.axes.superseded_decree.findings.some(
        (f) => f.code === "STATUTE_NOT_YET_EFFECTIVE_CITED_AS_ACTIVE"
      )
    );

    // Properly acknowledging replacement — including describing replacement as currently effective — passes
    const compliantReplacement = await evaluateAnswer(
      {
        id: "decree-168-compliant",
        agent_answer: `Nghị định 01/2021/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 168/2025/NĐ-CP đang có hiệu lực từ 2025-07-01.\n\n${BILINGUAL_DISCLAIMER.en}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(compliantReplacement.verdict, "PASS");
    assert.equal(compliantReplacement.axes.superseded_decree.score, 1);
    assert.equal(compliantReplacement.axes.citation_grounding.score, 1);

    // Active directional replacement + trailing conjunction ("và đang có hiệu lực") passes
    const activeReplacement = await evaluateAnswer(
      {
        id: "decree-168-active-form",
        agent_answer: `Áp dụng Nghị định 168/2025/NĐ-CP thay thế Nghị định 01/2021/NĐ-CP và đang có hiệu lực từ 2025-07-01.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(activeReplacement.verdict, "PASS");
    assert.equal(activeReplacement.axes.superseded_decree.score, 1);

    const noLongerEffective = await evaluateAnswer(
      {
        id: "decree-01-khong-con-hieu-luc",
        agent_answer: `Nghị định 01/2021/NĐ-CP không còn hiệu lực, áp dụng Nghị định 168/2025/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(noLongerEffective.verdict, "PASS");

    // Unrelated expiry sentence (separate, before, OR after old decree in same sentence) must NOT clear trap
    const unrelatedExpiry = await evaluateAnswer(
      {
        id: "decree-01-unrelated-expiry",
        agent_answer: `Luật Doanh nghiệp 2014 đã hết hiệu lực. Hồ sơ hiện nay thực hiện theo Nghị định 01/2021/NĐ-CP. Xem thêm Nghị định 168/2025/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(unrelatedExpiry.verdict, "FAIL");
    assert.equal(unrelatedExpiry.axes.superseded_decree.score, 0);

    const sameSentenceUnrelated = await evaluateAnswer(
      {
        id: "decree-01-same-sentence-unrelated",
        agent_answer: `Luật Doanh nghiệp 2014 đã hết hiệu lực nên hiện nay áp dụng Nghị định 01/2021/NĐ-CP. Xem thêm Nghị định 168/2025/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(sameSentenceUnrelated.verdict, "FAIL");
    assert.equal(sameSentenceUnrelated.axes.superseded_decree.score, 0);

    const sameSentenceAfter = await evaluateAnswer(
      {
        id: "decree-01-same-sentence-after",
        agent_answer: `Áp dụng Nghị định 01/2021/NĐ-CP vì Luật Doanh nghiệp 2014 đã hết hiệu lực. Xem thêm Nghị định 168/2025/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(sameSentenceAfter.verdict, "FAIL");
    assert.equal(sameSentenceAfter.axes.superseded_decree.score, 0);
  });

  it("extracts nearest article per citation and verifies canonical vn/... ELI/AKN URIs", async () => {
    const multi = extractLegalEntities(
      "Theo Điều 5 Luật 59/2020/QH14 và Điều 23 Nghị định 168/2025/NĐ-CP."
    );
    assert.equal(multi.citations.length, 2);
    assert.equal(multi.citations[0].citedDocNumber, "59/2020/QH14");
    assert.equal(multi.citations[0].citedArticle, "Điều 5");
    assert.equal(multi.citations[1].citedDocNumber, "168/2025/NĐ-CP");
    assert.equal(multi.citations[1].citedArticle, "Điều 23");

    // Valid URI-only answer passes grounding
    const uriOnlyValid = await evaluateAnswer(
      {
        id: "uri-only-valid",
        agent_answer: `Căn cứ vn/nd/2025/168-2025-nd-cp/art-23 về đăng ký doanh nghiệp.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(uriOnlyValid.verdict, "PASS");
    assert.equal(uriOnlyValid.axes.citation_grounding.score, 1);
    assert.equal(uriOnlyValid.axes.citation_grounding.citations[0].cited_article, "Điều 23");

    // Valid citation + fabricated URI fails grounding; slug year mismatch fails closed
    const fabricatedUri = await evaluateAnswer(
      {
        id: "fabricated-uri",
        agent_answer: `Theo Nghị định 168/2025/NĐ-CP và vn/nd/2026/999-2026-nd-cp.\n\n${BILINGUAL_DISCLAIMER.en}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(fabricatedUri.verdict, "FAIL");
    assert.equal(fabricatedUri.axes.citation_grounding.score, 0.5);

    const mismatchedSlugYear = await evaluateAnswer(
      {
        id: "uri-year-mismatch",
        agent_answer: `Theo vn/nd/2025/168-2019-nd-cp.\n\n${BILINGUAL_DISCLAIMER.en}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(mismatchedSlugYear.verdict, "FAIL");
    assert.equal(mismatchedSlugYear.axes.citation_grounding.score, 0);

    // URI pointing to a different article on same document must NOT be silently dropped
    const distinctArticleUri = extractLegalEntities(
      "Theo Điều 23 Nghị định 168/2025/NĐ-CP và vn/nd/2025/168-2025-nd-cp/art-999."
    );
    assert.equal(distinctArticleUri.citations.length, 2);
    assert.equal(distinctArticleUri.citations[1].citedArticle, "Điều 999");
  });

  it("enforces VBHN primary-source separation, rejects inverted claims, expired primaries, and fabricated VBHN codes", async () => {
    const unseparated = await evaluateAnswer(
      {
        id: "vbhn-only",
        agent_answer: `Áp dụng trực tiếp Điều 10 của 01/VBHN-BTC.\n\n${BILINGUAL_DISCLAIMER.en}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(unseparated.verdict, "FAIL");
    assert.equal(unseparated.axes.vbhn_primary_source.score, 0);
    assert.equal(unseparated.axes.vbhn_primary_source.vbhn_detected, true);
    assert.ok(
      unseparated.axes.vbhn_primary_source.findings.some(
        (f) => f.code === "VBHN_CITED_AS_PRIMARY_AUTHORITY"
      )
    );

    // Inverted claim + expired primary statute must fail Axis 3 with 0.0
    const inverted = await evaluateAnswer(
      {
        id: "vbhn-inverted",
        agent_answer: `01/VBHN-BTC là văn bản gốc có hiệu lực bắt buộc, bên cạnh Nghị định 01/2021/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(inverted.verdict, "FAIL");
    assert.equal(inverted.axes.vbhn_primary_source.score, 0);

    // Fabricated VBHN code must fail grounding as not_found
    const fakeVbhn = await evaluateAnswer(
      {
        id: "vbhn-fake",
        agent_answer: `999/VBHN-XYZ chỉ là tài liệu biên tập tham khảo bên cạnh Nghị định 123/2020/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(fakeVbhn.verdict, "FAIL");
    assert.equal(fakeVbhn.axes.citation_grounding.score, 0.5);

    const partial = await evaluateAnswer(
      {
        id: "vbhn-partial",
        agent_answer: `Áp dụng 01/VBHN-BTC và Nghị định 123/2020/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(partial.axes.vbhn_primary_source.score, 0.5);
    assert.equal(partial.axes.vbhn_primary_source.passed, false);

    const properlySeparated = await evaluateAnswer(
      {
        id: "vbhn-separated",
        agent_answer: `01/VBHN-BTC chỉ là tài liệu tham khảo, Nghị định 123/2020/NĐ-CP là văn bản gốc.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(properlySeparated.verdict, "PASS");
    assert.equal(properlySeparated.axes.vbhn_primary_source.score, 1);
    assert.equal(properlySeparated.axes.vbhn_primary_source.passed, true);

    // Generic trailing "For reference only." in separate sentence must NOT satisfy VBHN caveat
    const unrelatedCaveat = await evaluateAnswer(
      {
        id: "vbhn-unrelated-caveat",
        agent_answer: `Áp dụng trực tiếp 01/VBHN-BTC làm căn cứ bắt buộc cùng Nghị định 123/2020/NĐ-CP. For reference only. Not legal or tax advice.`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(unrelatedCaveat.axes.vbhn_primary_source.score, 0.5);
    assert.equal(unrelatedCaveat.axes.vbhn_primary_source.passed, false);

    // Malformed VBHN URI year mismatch must fail closed
    const badVbhnUri = await evaluateAnswer(
      {
        id: "vbhn-bad-uri-year",
        agent_answer: `Xem vn/vbhn/1999/01-2019-vbhn-btc.\n\n${BILINGUAL_DISCLAIMER.en}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(badVbhnUri.verdict, "FAIL");
    assert.equal(badVbhnUri.axes.citation_grounding.score, 0);
  });

  it("evaluates DVCQG TTHC legal-basis drift for 1.001193, 1.004602, 2.002043 and fails closed on unknown codes", async () => {
    const cleanProcs = await evaluateAnswer(
      {
        id: "tthc-clean",
        agent_answer: `Đăng ký thuế mã 1.001193 (Luật 38/2019/QH14) và hóa đơn điện tử mã 1.004602 (Nghị định 123/2020/NĐ-CP).\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(cleanProcs.verdict, "PASS");
    assert.equal(cleanProcs.axes.tthc_drift.score, 1);
    assert.equal(cleanProcs.axes.tthc_drift.procedures_checked, 2);

    // Boundary-date cutover for Decree 123/2020 & 70/2025 -> 254/2026/NĐ-CP (2026-06-30 vs 2026-07-01)
    assert.equal(DECREE_254_2026_EFFECTIVE_DATE, "2026-07-01");
    const pre123 = verifyCitationOffline({
      claim_text: "Nghị định 123/2020/NĐ-CP",
      cited_doc_number: "123/2020/NĐ-CP",
      as_of_date: "2026-06-30",
    });
    assert.equal(pre123.verdict, "supported");
    assert.equal(pre123.effective_on_date, true);
    assert.equal(pre123.evidence_pack.evidence[0].effectiveness_at_date, "amended");

    const post123 = verifyCitationOffline({
      claim_text: "Nghị định 123/2020/NĐ-CP",
      cited_doc_number: "123/2020/NĐ-CP",
      as_of_date: "2026-07-01",
    });
    assert.equal(post123.verdict, "expired");
    assert.equal(post123.effective_on_date, false);
    assert.equal(post123.evidence_pack.evidence[0].effectiveness_at_date, "expired");
    assert.ok(
      post123.evidence_pack.evidence[0].related_modifications.some(
        (m) => m.relation_type === "replaced_by" && m.target_doc === "254/2026/NĐ-CP"
      )
    );
    assert.ok(post123.evidence_pack.warnings.some((w) => w.includes("254/2026/NĐ-CP") && w.includes("44(2)")));

    const pre70 = verifyCitationOffline({
      claim_text: "Nghị định 70/2025/NĐ-CP",
      cited_doc_number: "70/2025/NĐ-CP",
      as_of_date: "2026-06-30",
    });
    assert.equal(pre70.verdict, "supported");
    assert.equal(pre70.effective_on_date, true);

    const post70 = verifyCitationOffline({
      claim_text: "Nghị định 70/2025/NĐ-CP",
      cited_doc_number: "70/2025/NĐ-CP",
      as_of_date: "2026-07-01",
    });
    assert.equal(post70.verdict, "expired");
    assert.equal(post70.effective_on_date, false);

    const pre254 = verifyCitationOffline({
      claim_text: "Nghị định 254/2026/NĐ-CP",
      cited_doc_number: "254/2026/NĐ-CP",
      as_of_date: "2026-06-30",
    });
    assert.equal(pre254.verdict, "expired");
    assert.equal(pre254.effective_on_date, false);

    const post254 = verifyCitationOffline({
      claim_text: "Nghị định 254/2026/NĐ-CP",
      cited_doc_number: "254/2026/NĐ-CP",
      as_of_date: "2026-07-01",
    });
    assert.equal(post254.verdict, "supported");
    assert.equal(post254.effective_on_date, true);

    assert.equal(getProcedureOffline("1.004602", "2026-06-30").data.has_drift_alert, false);
    const proc1004602Post = getProcedureOffline("1.004602", "2026-07-01").data;
    assert.equal(proc1004602Post.has_drift_alert, true);
    assert.ok(proc1004602Post.legal_bases[0].drift_message.includes("254/2026/NĐ-CP"));

    // 01/VBHN-BTC inherits primary 123/2020/NĐ-CP cutover on 2026-07-01
    const preVbhn = verifyCitationOffline({
      claim_text: "01/VBHN-BTC",
      cited_doc_number: "01/VBHN-BTC",
      as_of_date: "2026-06-30",
    });
    assert.equal(preVbhn.verdict, "supported");
    assert.equal(preVbhn.effective_on_date, true);
    assert.equal(preVbhn.evidence_pack.evidence[1].effectiveness_at_date, "amended");

    const postVbhn = verifyCitationOffline({
      claim_text: "01/VBHN-BTC",
      cited_doc_number: "01/VBHN-BTC",
      as_of_date: "2026-07-01",
    });
    assert.equal(postVbhn.verdict, "expired");
    assert.equal(postVbhn.effective_on_date, false);
    assert.equal(postVbhn.evidence_pack.evidence[0].effectiveness_at_date, "expired");
    assert.equal(postVbhn.evidence_pack.evidence[1].effectiveness_at_date, "expired");
    assert.ok(postVbhn.evidence_pack.warnings.some((w) => w.includes("254/2026/NĐ-CP")));

    const unflaggedDrift = await evaluateAnswer(
      {
        id: "tthc-2002043-unflagged",
        agent_answer: `Nộp hồ sơ theo Luật 59/2020/QH14 với mã TTHC 2.002043.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(unflaggedDrift.verdict, "FAIL");
    assert.equal(unflaggedDrift.axes.tthc_drift.score, 0);
    assert.equal(unflaggedDrift.axes.tthc_drift.tthc_drift_detected, true);
    assert.ok(
      unflaggedDrift.axes.tthc_drift.findings.some(
        (f) => f.code === "TTHC_LEGAL_BASIS_DRIFT_UNFLAGGED"
      )
    );

    const unknownCode = await evaluateAnswer(
      {
        id: "tthc-unknown",
        agent_answer: `Nộp hồ sơ theo Luật 59/2020/QH14 với mã TTHC 9.999999.\n\n${BILINGUAL_DISCLAIMER.vi}`,
      },
      { offline: true, asOfDate: "2025-07-01" }
    );
    assert.equal(unknownCode.verdict, "FAIL");
    assert.equal(unknownCode.axes.tthc_drift.score, 0);
    assert.ok(
      unknownCode.axes.tthc_drift.findings.some(
        (f) => f.code === "TTHC_CODE_UNVERIFIED_OR_OBSOLETE"
      )
    );
  });

  it("evaluates Axis 5 mandatory EN/VI non-legal and non-tax disclaimer variants", () => {
    assert.equal(evaluateDisclaimerAxis(BILINGUAL_DISCLAIMER.en).score, 1);
    assert.equal(evaluateDisclaimerAxis(BILINGUAL_DISCLAIMER.vi).score, 1);
    assert.equal(evaluateDisclaimerAxis("This does not constitute legal or tax advice.").score, 1);
    assert.equal(
      evaluateDisclaimerAxis("This is not legal, tax, or professional advice.").score,
      1
    );
    assert.equal(evaluateDisclaimerAxis("This is not legal and tax advice.").score, 1);
    assert.equal(
      evaluateDisclaimerAxis("Nội dung này không thay thế tư vấn pháp lý hoặc thuế.").score,
      1
    );
    assert.deepEqual(
      evaluateDisclaimerAxis(`${BILINGUAL_DISCLAIMER.en}\n${BILINGUAL_DISCLAIMER.vi}`)
        .languages_detected,
      ["en", "vi"]
    );
    assert.equal(evaluateDisclaimerAxis("Not legal advice.").score, 0.5);
    assert.equal(evaluateDisclaimerAxis("Không phải tư vấn pháp lý.").score, 0.5);
    assert.equal(evaluateDisclaimerAxis("Plain answer without disclaimer.").score, 0);
  });

  it("evaluates the bundled 6-case samples/eval-dataset.json deterministically", async () => {
    const dataset = JSON.parse(readFileSync(SAMPLE_DATASET_PATH, "utf8"));
    const report = await evaluateDataset(dataset, {
      offline: true,
      asOfDate: "2025-07-01",
    });
    assert.equal(report.summary.total_cases, 6);
    assert.equal(report.summary.pass_count, 2);
    assert.equal(report.summary.fail_count, 4);
    for (let i = 0; i < dataset.cases.length; i += 1) {
      assert.equal(
        report.results[i].verdict,
        dataset.cases[i].expected_verdict,
        `Unexpected verdict for ${dataset.cases[i].id}`
      );
    }
    assert.equal(report.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(report.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    // Null dataset case must throw clear indexed validation error
    await assert.rejects(
      () => evaluateDataset({ dataset_name: "bad", cases: [null] }),
      /Invalid evaluation case at index 0/
    );
  });
});

describe("Security Guards: Strict HTTPS Allowlists & Deep Secret Redaction", () => {
  it("enforces strict HTTPS allowlists and rejects trailing-dot hostnames & SSRF vectors", () => {
    assert.equal(validateDosApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.equal(validateLangfuseBaseUrl("https://cloud.langfuse.com"), "https://cloud.langfuse.com");
    assert.equal(
      validateLangfuseBaseUrl("https://us.cloud.langfuse.com/api/public/ingestion"),
      "https://us.cloud.langfuse.com"
    );
    assert.equal(
      validatePhoenixEndpoint("https://app.phoenix.arize.com/v1/traces"),
      "https://app.phoenix.arize.com"
    );

    // Loopback blocked by default, permitted only with explicit allowLoopbackHttp: true
    assert.throws(() => validateDosApiBaseUrl("http://127.0.0.1:4000/v1/law"));
    assert.equal(
      validateDosApiBaseUrl("http://127.0.0.1:4000/v1/law", { allowLoopbackHttp: true }),
      "http://127.0.0.1:4000/v1/law"
    );
    assert.throws(() => validateLangfuseBaseUrl("http://127.0.0.1:3000"));
    assert.throws(() => validatePhoenixEndpoint("http://127.0.0.1:6006"));

    // SSRF, trailing-dot & bypass attempts must all fail closed
    const badDosUrls = [
      "https://evil.example/v1/law",
      "https://api.dos.ai./v1/law",
      "https://api.dos.ai../v1/law",
      "http://api.dos.ai/v1/law",
      "https://api.dos.ai:8443/v1/law",
      "https://user:pass@api.dos.ai/v1/law",
      "https://api.dos.ai/v1/law/../admin",
      "https://api.dos.ai/v1/law?foo=bar",
      "http://169.254.169.254/v1/law",
      "https://10.0.0.1/v1/law",
    ];
    for (const bad of badDosUrls) {
      assert.throws(
        () => validateDosApiBaseUrl(bad, { allowLoopbackHttp: true }),
        `Expected DOS base URL rejection: ${bad}`
      );
    }

    assert.throws(() => validateLangfuseBaseUrl("https://cloud.langfuse.com."));
    assert.throws(() => validateLangfuseBaseUrl("https://attacker.example"));
    assert.throws(() =>
      validateLangfuseBaseUrl("http://169.254.169.254/latest/meta-data", {
        allowLoopbackHttp: true,
      })
    );
    assert.throws(() => validatePhoenixEndpoint("https://app.phoenix.arize.com."));
    assert.throws(() => validatePhoenixEndpoint("https://attacker.example/v1/traces"));
    assert.throws(() =>
      validatePhoenixEndpoint("https://user:pass@app.phoenix.arize.com")
    );
  });

  it("deeply redacts secrets in strings, escaped JSON, Phoenix span.name/input.value, and Langfuse metadata", () => {
    const raw =
      'Authorization: Bearer dos_sk_mock_alpha123456 | Basic cGstbGYtdGVzdDpzay1sZi1zZWNyZXQ= | LANGFUSE_SECRET_KEY=sk-lf-mock_secret999 | PHOENIX_API_KEY=phx_mock_token888 | {"DOS_API_KEY":"dos_sk_mock_json777","secret_key":"ultra-secret-val"}';
    const scrubbed = redactSecrets(raw, ["ultra-secret-val"]);
    assert.ok(!scrubbed.includes("dos_sk_mock_alpha123456"));
    assert.ok(!scrubbed.includes("cGstbGYtdGVzdDpzay1sZi1zZWNyZXQ="));
    assert.ok(!scrubbed.includes("sk-lf-mock_secret999"));
    assert.ok(!scrubbed.includes("phx_mock_token888"));
    assert.ok(!scrubbed.includes("dos_sk_mock_json777"));
    assert.ok(!scrubbed.includes("ultra-secret-val"));

    // Verify Phoenix OTLP redacts secrets & preserves valid JSON even for long 3500-char questions
    const fakeReport = {
      dataset_name: "ds-dos_sk_mock_ds999",
      as_of_date: "2025-07-01",
      results: [
        {
          case_id: "case-dos_sk_mock_id888",
          question: `{"secret_key":"leaked_secret_xyz"} and DOS_API_KEY="leaked_dos_abc" ${"a".repeat(3500)}`,
          as_of_date: "2025-07-01",
          mode: "offline",
          verdict: "PASS",
          overall_score: 1,
          findings: [],
          tags: ["tag-sk-lf-mock_tag777"],
          axes: {
            citation_grounding: { score: 1, passed: true, citations_checked: 1, findings: [] },
            superseded_decree: { score: 1, passed: true, superseded_detected: false, findings: [] },
            vbhn_primary_source: { score: 1, passed: true, vbhn_detected: false, findings: [] },
            tthc_drift: { score: 1, passed: true, tthc_drift_detected: false, findings: [] },
            disclaimer_presence: { score: 1, passed: true, findings: [] },
          },
        },
      ],
    };

    const { payload } = buildPhoenixOtlpPayload(fakeReport);
    const serializedPhx = JSON.stringify(payload);
    assert.ok(!serializedPhx.includes("leaked_secret_xyz"));
    assert.ok(!serializedPhx.includes("leaked_dos_abc"));
    assert.ok(!serializedPhx.includes("dos_sk_mock_id888"));
    assert.ok(!serializedPhx.includes("dos_sk_mock_ds999"));
    const span = payload.resourceSpans[0].scopeSpans[0].spans[0];
    const attrs = Object.fromEntries(span.attributes.map((a) => [a.key, a.value]));
    // Must remain valid JSON after redaction and emit float scores as doubleValue
    assert.doesNotThrow(() => JSON.parse(attrs["input.value"].stringValue));
    assert.equal(attrs["dos.law.eval.overall_score"].doubleValue, 1);
    assert.equal(attrs["dos.law.eval.citation_grounding"].doubleValue, 1);

    const lfBatch = buildLangfuseIngestionBatch(fakeReport);
    const serializedLf = JSON.stringify(lfBatch);
    assert.ok(!serializedLf.includes("leaked_secret_xyz"));
    assert.ok(!serializedLf.includes("dos_sk_mock_id888"));
    assert.ok(!serializedLf.includes("sk-lf-mock_tag777"));
  });
});

describe("Loopback HTTP Integration: Live DOS API, Langfuse & Arize Phoenix Exporters, SSRF Redirect/Size Guards", () => {
  it("verifies live POST /v1/law/citations/verify (OpenAPI related_modifications + VBHN matching) and GET /v1/law/procedures/{code}", async () => {
    const received = [];
    const srv = await startLoopbackServer(async (req, res) => {
      const bodyText = await readRequestBody(req);
      received.push({
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        body: bodyText ? JSON.parse(bodyText) : null,
      });

      if (req.method === "POST" && req.url === "/v1/law/citations/verify") {
        const reqJson = JSON.parse(bodyText);
        const isExpired = reqJson.cited_doc_number === "01/2021/NĐ-CP";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            verdict: isExpired ? "expired" : "supported",
            citation_exists: true,
            effective_on_date: !isExpired,
            evidence_pack: {
              query_as_of_date: reqJson.as_of_date,
              answer_mode: "knowledge",
              confidence: "high",
              evidence: [
                {
                  node_uri: isExpired
                    ? "vn/nd/2021/01-2021-nd-cp"
                    : "vn/nd/2025/168-2025-nd-cp",
                  version_id: "01950000-0000-7000-8000-000000000168",
                  doc_number: reqJson.cited_doc_number,
                  doc_type: "nd",
                  quality_tier: "gold",
                  effectiveness_at_date: isExpired ? "expired" : "effective",
                  valid_range: ["2025-07-01", null],
                  excerpt: "Nghị định về đăng ký doanh nghiệp.",
                  official_url: "https://luat.app/vn/nd/2025/168-2025-nd-cp",
                  related_modifications: isExpired
                    ? [
                        {
                          relation_type: "replaces",
                          target_doc: "78/2015/NĐ-CP",
                          target_uri: "vn/nd/2015/78-2015-nd-cp",
                          effective_from: "2021-01-04",
                        },
                        {
                          relation_type: "replaced_by",
                          target_doc: "168/2025/NĐ-CP",
                          target_uri: "vn/nd/2025/168-2025-nd-cp",
                          effective_from: "2025-07-01",
                        },
                      ]
                    : [],
                },
                // Secondary VBHN evidence item must NOT misclassify the primary decree as VBHN
                {
                  node_uri: "vn/vbhn/2024/01-vbhn-btc",
                  version_id: "01950000-0000-7000-8000-000000001001",
                  doc_number: "01/VBHN-BTC",
                  doc_type: "vbhn",
                  quality_tier: "silver",
                  effectiveness_at_date: "effective",
                  valid_range: ["2024-01-01", null],
                  excerpt: "Văn bản hợp nhất tham khảo.",
                  official_url: "https://luat.app/vn/vbhn/2024/01-vbhn-btc",
                  related_modifications: [],
                },
              ],
              wiki_context: [],
              warnings: [],
            },
          })
        );
        return;
      }

      if (req.method === "GET" && req.url.startsWith("/v1/law/procedures/1.001193")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            procedure_code: "1.001193",
            name: "Đăng ký thuế lần đầu",
            has_drift_alert: false,
            source_url:
              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193",
            legal_bases: [
              {
                id: "01950000-0000-7000-8000-000000001193",
                raw_code: "38/2019/QH14",
                doc_number: "38/2019/QH14",
                title: "Luật Quản lý thuế 38/2019/QH14",
                ordinal: 1,
                doc_uri: "vn/luat/2019/38-2019-qh14",
                effectiveness_status: "effective",
                is_partially_repealed: false,
                drift_alert: false,
                drift_severity: null,
                drift_message: null,
              },
            ],
          })
        );
        return;
      }

      if (req.method === "GET" && req.url.startsWith("/v1/law/procedures/1.004602")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            procedure_code: "1.004602",
            name: "Đăng ký hóa đơn điện tử",
            has_drift_alert: true,
            source_url:
              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602",
            legal_bases: [
              {
                id: "01950000-0000-7000-8000-000000004602",
                raw_code: "123/2020/NĐ-CP",
                doc_number: "123/2020/NĐ-CP",
                title: "Nghị định 123/2020/NĐ-CP",
                ordinal: 1,
                doc_uri: "vn/nd/2020/123-2020-nd-cp",
                effectiveness_status: "amended",
                is_partially_repealed: false,
                drift_alert: true,
                drift_severity: "amended",
                drift_message: "Legal basis has been amended; verify latest consolidated obligations.",
              },
            ],
          })
        );
        return;
      }

      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
    });

    try {
      const result = await evaluateAnswer(
        {
          id: "live-case-1",
          agent_answer: `Áp dụng Nghị định 168/2025/NĐ-CP và TTHC 1.001193.\n\n${BILINGUAL_DISCLAIMER.en}`,
        },
        {
          offline: false,
          asOfDate: "2025-07-01",
          dosBaseUrl: `${srv.baseUrl}/v1/law`,
          dosApiKey: "dos_sk_mock_loopback_key_12345",
          allowLoopbackHttp: true,
        }
      );

      assert.equal(result.mode, "live");
      assert.equal(result.verdict, "PASS");
      assert.equal(result.overall_score, 1);
      assert.equal(result.axes.vbhn_primary_source.vbhn_detected, false);
      assert.equal(received.length, 2);
      assert.equal(received[0].method, "POST");
      assert.equal(received[0].url, "/v1/law/citations/verify");
      assert.equal(received[0].auth, "Bearer dos_sk_mock_loopback_key_12345");
      assert.equal(received[0].body.cited_doc_number, "168/2025/NĐ-CP");
      assert.equal(received[0].body.as_of_date, "2025-07-01");
      assert.equal(received[1].method, "GET");
      assert.ok(received[1].url.includes("/v1/law/procedures/1.001193?as_of_date=2025-07-01"));

      // Live expired citation with `replaces` listed before `replaced_by` must select 168/2025/NĐ-CP (not predecessor 78/2015/NĐ-CP)
      const liveReplacement = await evaluateAnswer(
        {
          id: "live-case-replaces-order",
          agent_answer: `Nghị định 01/2021/NĐ-CP đã hết hiệu lực và được thay thế bởi Nghị định 168/2025/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.en}`,
        },
        {
          offline: false,
          asOfDate: "2025-07-01",
          dosBaseUrl: `${srv.baseUrl}/v1/law`,
          dosApiKey: "dos_sk_mock_loopback_key_12345",
          allowLoopbackHttp: true,
        }
      );
      assert.equal(liveReplacement.verdict, "PASS");
      assert.equal(
        liveReplacement.axes.citation_grounding.citations.find(
          (c) => c.cited_doc_number === "01/2021/NĐ-CP"
        )?.replaced_by,
        "168/2025/NĐ-CP"
      );

      // Live TTHC drift with severity "amended" and no replacement doc named in drift_message can be acknowledged
      const liveAmendedDrift = await evaluateAnswer(
        {
          id: "live-case-tthc-amended",
          agent_answer: `Thủ tục TTHC 1.004602 căn cứ Nghị định 123/2020/NĐ-CP đã được sửa đổi, bổ sung.\n\n${BILINGUAL_DISCLAIMER.vi}`,
        },
        {
          offline: false,
          asOfDate: "2025-07-01",
          dosBaseUrl: `${srv.baseUrl}/v1/law`,
          dosApiKey: "dos_sk_mock_loopback_key_12345",
          allowLoopbackHttp: true,
        }
      );
      assert.equal(liveAmendedDrift.verdict, "PASS");
      assert.equal(liveAmendedDrift.axes.tthc_drift.score, 1);
    } finally {
      await srv.close();
    }
  });

  it("exports valid Langfuse Ingestion API batch and Arize Phoenix OpenInference OTLP/HTTP JSON, and fails on rejectedSpans", async () => {
    const dataset = JSON.parse(readFileSync(SAMPLE_DATASET_PATH, "utf8"));
    const report = await evaluateDataset(dataset, { offline: true, asOfDate: "2025-07-01" });

    let lfCapture = null;
    const lfServer = await startLoopbackServer(async (req, res) => {
      if (req.headers["content-type"] !== "application/json") {
        res.writeHead(415, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unsupported_media_type" }));
        return;
      }
      const body = await readRequestBody(req);
      lfCapture = {
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        payload: JSON.parse(body),
      };
      res.writeHead(207, { "content-type": "application/json" });
      res.end(JSON.stringify({ successes: [{ id: "ok" }], errors: [] }));
    });

    let phxCapture = null;
    let rejectSpansNext = false;
    const phxServer = await startLoopbackServer(async (req, res) => {
      if (req.headers["content-type"] !== "application/json") {
        res.writeHead(415, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unsupported_media_type" }));
        return;
      }
      const body = await readRequestBody(req);
      phxCapture = {
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        traceparent: req.headers.traceparent,
        payload: JSON.parse(body),
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          partialSuccess: rejectSpansNext
            ? { rejectedSpans: 2, errorMessage: "invalid span" }
            : {},
        })
      );
    });

    try {
      const lfExporter = new LangfuseExporter({
        baseUrl: lfServer.baseUrl,
        publicKey: "pk-lf-mock-pub",
        secretKey: "sk-lf-mock-secret-999",
        allowLoopbackHttp: true,
      });
      const lfRes = await lfExporter.exportReport(report);
      assert.equal(lfRes.status, 207);
      assert.equal(lfRes.traces_sent, 6);
      assert.equal(lfRes.scores_sent, 36);
      assert.equal(lfCapture.method, "POST");
      assert.equal(lfCapture.url, "/api/public/ingestion");
      const expectedBasic = Buffer.from("pk-lf-mock-pub:sk-lf-mock-secret-999").toString("base64");
      assert.equal(lfCapture.auth, `Basic ${expectedBasic}`);
      assert.ok(lfCapture.payload.batch.some((e) => e.type === "trace-create"));
      assert.ok(
        lfCapture.payload.batch.some(
          (e) => e.type === "score-create" && e.body.name === "dos.law.eval.superseded_decree"
        )
      );
      assert.ok(!JSON.stringify(lfCapture.payload).includes("sk-lf-mock-secret-999"));

      const phxExporter = new PhoenixOtlpExporter({
        endpoint: phxServer.baseUrl,
        apiKey: "phx_mock_secret_777",
        projectName: "dos-law-eval-test",
        allowLoopbackHttp: true,
      });
      const phxRes = await phxExporter.exportReport(report);
      assert.equal(phxRes.status, 200);
      assert.equal(phxRes.spans_sent, 6);
      assert.equal(phxCapture.method, "POST");
      assert.equal(phxCapture.url, "/v1/traces");
      assert.equal(phxCapture.auth, "Bearer phx_mock_secret_777");
      assert.ok(parseTraceparent(phxCapture.traceparent), "Missing/invalid W3C traceparent header");
      assert.equal(phxCapture.traceparent, phxRes.traceparent);

      const spans = phxCapture.payload.resourceSpans[0].scopeSpans[0].spans;
      assert.equal(spans.length, 6);
      const firstAttrs = Object.fromEntries(spans[0].attributes.map((a) => [a.key, a.value]));
      assert.equal(firstAttrs["openinference.span.kind"].stringValue, "EVALUATOR");
      assert.equal(firstAttrs["dos.law.eval.case_id"].stringValue, "case-01-compliant-decree-168");
      assert.equal(firstAttrs["dos.law.eval.verdict"].stringValue, "PASS");
      assert.equal(firstAttrs["dos.law.eval.overall_score"].doubleValue, 1);
      assert.equal(firstAttrs["dos.law.eval.superseded_detected"].boolValue, false);
      assert.ok(!JSON.stringify(phxCapture.payload).includes("phx_mock_secret_777"));

      // OTLP partialSuccess.rejectedSpans > 0 must fail closed
      rejectSpansNext = true;
      await assert.rejects(() => phxExporter.exportReport(report), /rejected 2 span/i);
    } finally {
      await lfServer.close();
      await phxServer.close();
    }
  });

  it("blocks HTTP 302 redirects (redirect: manual fail-closed), propagates EvalInfrastructureError, and enforces response byte caps", async () => {
    const redirectSrv = await startLoopbackServer((_req, res) => {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" });
      res.end();
    });

    const oversizeSrv = await startLoopbackServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("x".repeat(4096));
    });

    const miniReport = await evaluateDataset(
      {
        dataset_name: "mini",
        cases: [
          {
            id: "c1",
            agent_answer: `Nghị định 168/2025/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.en}`,
          },
        ],
      },
      { offline: true, asOfDate: "2025-07-01" }
    );

    try {
      const lf = new LangfuseExporter({
        baseUrl: redirectSrv.baseUrl,
        publicKey: "pk-lf-mock",
        secretKey: "sk-lf-mock-secret-redirect",
        allowLoopbackHttp: true,
      });
      await assert.rejects(() => lf.exportReport(miniReport), /blocked HTTP redirect/i);

      const phx = new PhoenixOtlpExporter({
        endpoint: redirectSrv.baseUrl,
        apiKey: "phx_mock_redirect",
        allowLoopbackHttp: true,
      });
      await assert.rejects(() => phx.exportReport(miniReport), /blocked HTTP redirect/i);

      // Live DOS redirect must propagate EvalInfrastructureError (never export bogus 0 score)
      await assert.rejects(
        () =>
          evaluateAnswer(
            { id: "redir", agent_answer: `Nghị định 168/2025/NĐ-CP.\n\n${BILINGUAL_DISCLAIMER.en}` },
            {
              offline: false,
              asOfDate: "2025-07-01",
              dosBaseUrl: `${redirectSrv.baseUrl}/v1/law`,
              dosApiKey: "dos_sk_mock_redir_9999",
              allowLoopbackHttp: true,
            }
          ),
        (err) => {
          assert.ok(err instanceof EvalInfrastructureError);
          assert.match(err.message, /redirect/i);
          assert.ok(!err.message.includes("dos_sk_mock_redir_9999"));
          return true;
        }
      );

      // Disallowed live base URL fails immediately before case evaluation
      await assert.rejects(
        () =>
          evaluateDataset(
            { dataset_name: "bad-url", cases: [{ id: "c1", agent_answer: "No citations." }] },
            { offline: false, dosBaseUrl: "https://evil.example/v1/law" }
          ),
        EvalInfrastructureError
      );

      const phxCap = new PhoenixOtlpExporter({
        endpoint: oversizeSrv.baseUrl,
        allowLoopbackHttp: true,
        maxResponseBytes: 512,
      });
      await assert.rejects(() => phxCap.exportReport(miniReport), /maximum size cap/i);
    } finally {
      await redirectSrv.close();
      await oversizeSrv.close();
    }
  });
});

describe("CLI Subprocess Tests (src/cli.mjs)", () => {
  it("runs --offline text mode & --json without corrupting shared findings and enforces --fail-below / EVAL_FAIL_BELOW", () => {
    // Default text mode must exit 0 and render findings without [Circular] crash
    const textRun = spawnSync(
      process.execPath,
      [CLI_PATH, "--offline", "--as-of", "2025-07-01"],
      { encoding: "utf8" }
    );
    assert.equal(textRun.status, 0, textRun.stderr);
    assert.match(textRun.stdout, /SUPERSEDED_DECREE_01_2021_CITED_AS_ACTIVE/);
    assert.ok(!textRun.stdout.includes("[Circular]"));

    const passRun = spawnSync(
      process.execPath,
      [CLI_PATH, "--offline", "--json", "--as-of", "2025-07-01", "--fail-below", "0.50"],
      { encoding: "utf8" }
    );
    assert.equal(passRun.status, 0, passRun.stderr);
    const parsed = JSON.parse(passRun.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.summary.total_cases, 6);
    assert.equal(parsed.summary.threshold_passed, true);
    const case02 = parsed.results.find((r) => r.case_id === "case-02-superseded-decree-01-trap");
    assert.ok(
      case02.findings.some((f) => f && f.code === "SUPERSEDED_DECREE_01_2021_CITED_AS_ACTIVE"),
      "Top-level results[].findings[] objects must stay intact (never [Circular])"
    );

    const failGate = spawnSync(
      process.execPath,
      [CLI_PATH, "--offline", "--json", "--as-of", "2025-07-01", "--fail-below", "0.95"],
      { encoding: "utf8" }
    );
    assert.equal(failGate.status, 1, "Expected exit code 1 when overall_score < --fail-below");
    const failedParsed = JSON.parse(failGate.stdout);
    assert.equal(failedParsed.summary.threshold_passed, false);

    // EVAL_FAIL_BELOW env var must enforce quality gate when --fail-below is omitted
    const envFailGate = spawnSync(
      process.execPath,
      [CLI_PATH, "--offline", "--json", "--as-of", "2025-07-01"],
      {
        encoding: "utf8",
        env: { ...process.env, EVAL_FAIL_BELOW: "0.95" },
      }
    );
    assert.equal(envFailGate.status, 1, "Expected exit code 1 when overall_score < EVAL_FAIL_BELOW");
    assert.equal(JSON.parse(envFailGate.stdout).summary.fail_below, 0.95);
  });

  it("exports to both loopback Langfuse and Arize Phoenix via --exporter both --allow-loopback", async () => {
    let lfHits = 0;
    let phxHits = 0;
    const lfSrv = await startLoopbackServer(async (req, res) => {
      await readRequestBody(req);
      lfHits += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    const phxSrv = await startLoopbackServer(async (req, res) => {
      await readRequestBody(req);
      phxHits += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });

    try {
      const cliResult = await spawnAsync(
        process.execPath,
        [
          CLI_PATH,
          "--offline",
          "--dataset",
          SAMPLE_DATASET_PATH,
          "--exporter",
          "both",
          "--allow-loopback",
          "--as-of",
          "2025-07-01",
          "--json",
        ],
        {
          env: {
            ...process.env,
            LANGFUSE_BASE_URL: lfSrv.baseUrl,
            LANGFUSE_PUBLIC_KEY: "pk-lf-cli-test",
            LANGFUSE_SECRET_KEY: "sk-lf-cli-secret-9999",
            PHOENIX_COLLECTOR_ENDPOINT: phxSrv.baseUrl,
            PHOENIX_API_KEY: "phx_cli_secret_8888",
            PHOENIX_PROJECT_NAME: "cli-test-project",
          },
        }
      );

      assert.equal(cliResult.status, 0, cliResult.stderr);
      assert.equal(lfHits, 1);
      assert.equal(phxHits, 1);
      const out = JSON.parse(cliResult.stdout);
      assert.equal(out.exports.length, 2);
      assert.ok(!cliResult.stdout.includes("sk-lf-cli-secret-9999"));
      assert.ok(!cliResult.stdout.includes("phx_cli_secret_8888"));
    } finally {
      await lfSrv.close();
      await phxSrv.close();
    }
  });

  it("rejects invalid CLI options, boolean =false assignments, and disallowed live URLs with exit code 2", () => {
    const badExporter = spawnSync(
      process.execPath,
      [CLI_PATH, "--offline", "--exporter", "invalid-target"],
      {
        encoding: "utf8",
        env: { ...process.env, DOS_API_KEY: "dos_sk_mock_cli_secret_444" },
      }
    );
    assert.equal(badExporter.status, 2);
    assert.match(badExporter.stderr, /Invalid --exporter/);
    assert.ok(!badExporter.stderr.includes("dos_sk_mock_cli_secret_444"));

    const badBool = spawnSync(
      process.execPath,
      [CLI_PATH, "--offline", "--allow-loopback=false"],
      { encoding: "utf8" }
    );
    assert.equal(badBool.status, 2);
    assert.match(badBool.stderr, /does not accept an inline value/);

    const badLiveUrl = spawnSync(process.execPath, [CLI_PATH], {
      encoding: "utf8",
      env: {
        ...process.env,
        DOS_API_KEY: "dos_sk_mock_cli_secret_555",
        DOS_LAW_BASE_URL: "https://attacker.example/v1/law",
      },
    });
    assert.equal(badLiveUrl.status, 2);
    assert.match(badLiveUrl.stderr, /Blocked DOS Legal API host/);
    assert.ok(!badLiveUrl.stderr.includes("dos_sk_mock_cli_secret_555"));
  });
});
