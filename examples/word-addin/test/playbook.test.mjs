/**
 * Offline unit, schema validation, bilingual EN/VI redline matching, and ReDoS
 * linear-time safety tests for Corporate Legal Playbook rulesets
 * (`examples/word-addin/playbooks/` & `examples/word-addin/src/core.mjs`).
 *
 * Run: `node --test examples/word-addin/test/playbook.test.mjs`
 *
 * @license Apache-2.0
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  PLAYBOOK_CATEGORIES,
  evaluatePlaybook,
  formatPlaybookRedlineComment,
  validatePlaybook,
} from "../src/core.mjs";
import { VN_CORPORATE_TECH_GAME_PLAYBOOK } from "../playbooks/vn-corporate-tech-game.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLAYBOOKS_DIR = resolve(__dirname, "../playbooks");

const playbookSchema = JSON.parse(
  readFileSync(resolve(PLAYBOOKS_DIR, "playbook.schema.json"), "utf8")
);
const presetPlaybook = JSON.parse(
  readFileSync(resolve(PLAYBOOKS_DIR, "vn-corporate-tech-game.json"), "utf8")
);

describe("Corporate Legal Playbook Schema & Starter Preset Validation", () => {
  it("validates playbook.schema.json and vn-corporate-tech-game.json covering all 7 domains", () => {
    assert.ok(playbookSchema.$schema.includes("2020-12"));
    assert.deepEqual(
      VN_CORPORATE_TECH_GAME_PLAYBOOK,
      presetPlaybook,
      "CSP-safe ESM module must match vn-corporate-tech-game.json exactly"
    );
    const result = validatePlaybook(presetPlaybook);
    assert.equal(result.valid, true, `Validation errors: ${result.errors.join("; ")}`);

    for (const category of PLAYBOOK_CATEGORIES) {
      assert.ok(
        presetPlaybook.categories.includes(category),
        `Preset missing category: ${category}`
      );
      assert.ok(
        presetPlaybook.rules.some((r) => r.category === category),
        `Preset has no rules for category: ${category}`
      );
    }

    assert.match(presetPlaybook.disclaimers.vi, /KHÔNG phải tư vấn pháp lý/i);
    assert.match(presetPlaybook.disclaimers.en, /NOT constitute legal, tax, or professional advice/i);
  });

  it("rejects malformed playbooks, oversized rulesets, and prototype-pollution keys", () => {
    assert.equal(validatePlaybook(null).valid, false);
    assert.equal(validatePlaybook([]).valid, false);

    const badSchema = structuredClone(presetPlaybook);
    badSchema.schema_version = "2.0.0";
    assert.equal(validatePlaybook(badSchema).valid, false);

    const badCategory = structuredClone(presetPlaybook);
    badCategory.rules[0].category = "unknown_domain";
    assert.equal(validatePlaybook(badCategory).valid, false);

    const badPhrase = structuredClone(presetPlaybook);
    badPhrase.rules[0].match.any_phrases = ["x".repeat(201)];
    assert.equal(validatePlaybook(badPhrase).valid, false);

    const protoPolluted = JSON.parse('{"__proto__":{"polluted":true},"schema_version":"1.0.0"}');
    assert.equal(validatePlaybook(protoPolluted).valid, false);

    const misspelledKey = structuredClone(presetPlaybook);
    misspelledKey.rules[0].match.unless_any_phrase = ["return or destroy"];
    assert.equal(validatePlaybook(misspelledKey).valid, false);

    assert.throws(() => evaluatePlaybook("test", badSchema), /Invalid playbook/);
  });
});

describe("Bilingual EN/VI Playbook Clause Matching & Redline Generation", () => {
  it("flags all 7 risk domains on realistic English corporate contract clauses", () => {
    const sampleEnContract = [
      "1. Confidential Information disclosed under this NDA shall remain secret indefinitely.",
      "2. Provider accepts unlimited liability for all indirect and consequential damages under this SaaS subscription and may automatically renew without notice.",
      "3. Publisher will distribute the mobile game in Vietnam with an unrestricted right to sublicense globally.",
      "4. All fees shall be paid net of all taxes and free and clear of any withholding.",
      "5. Vendor may transfer personal data outside Vietnam to an offshore server for data processing.",
      "6. Contractor assigns all moral rights and delivers source code without exception.",
      "7. Any dispute is subject to the exclusive jurisdiction of the courts of Singapore, with liquidated damages and penalty of 20%.",
    ].join("\n");

    const evaluation = evaluatePlaybook(sampleEnContract, presetPlaybook, { lang: "en" });
    assert.equal(evaluation.truncated, false);
    assert.equal(evaluation.summary.overallRisk, "HIGH");
    assert.equal(evaluation.findings[0].severity, "high");

    const matchedCategories = new Set(evaluation.findings.map((f) => f.category));
    for (const cat of PLAYBOOK_CATEGORIES) {
      assert.ok(matchedCategories.has(cat), `Expected finding for category: ${cat}`);
    }

    for (const finding of evaluation.findings) {
      assert.ok(finding.redlineSuggestion.length > 20);
      assert.ok(finding.checklist.length >= 1);
      assert.ok(finding.statutoryRefs.length >= 1);
      assert.ok(finding.matchedExcerpt.length > 0);
    }

    assert.match(evaluation.disclaimer, /NOT constitute legal, tax, or professional advice/i);
  });

  it("matches Vietnamese clauses both with diacritics and without diacritics (diacritic-folded)", () => {
    const viWithDiacritics =
      "Bên mua chịu toàn bộ thuế nhà thầu khi thanh toán ra nước ngoài. Công ty chuyển dữ liệu cá nhân ra nước ngoài sang máy chủ đặt tại nước ngoài. Phạt vi phạm 20% giá trị hợp đồng.";
    const evalVi = evaluatePlaybook(viWithDiacritics, presetPlaybook, { lang: "vi" });
    const idsVi = new Set(evalVi.findings.map((f) => f.ruleId));
    assert.ok(idsVi.has("fct-gross-up-net-of-tax"));
    assert.ok(idsVi.has("pdpa-cross-border-transfer-tia"));
    assert.ok(idsVi.has("commercial-penalty-cap-8-percent"));
    assert.match(evalVi.disclaimer, /KHÔNG phải tư vấn pháp lý/i);

    const viNoDiacritics =
      "Ben mua chiu toan bo thue nha thau va chuyen du lieu ca nhan ra nuoc ngoai. Phat vi pham 15% gia tri hop dong.";
    const evalFolded = evaluatePlaybook(viNoDiacritics, presetPlaybook, { lang: "vi" });
    const idsFolded = new Set(evalFolded.findings.map((f) => f.ruleId));
    assert.ok(idsFolded.has("fct-gross-up-net-of-tax"));
    assert.ok(idsFolded.has("pdpa-cross-border-transfer-tia"));
    assert.ok(idsFolded.has("commercial-penalty-cap-8-percent"));
  });

  it("suppresses findings into passedRules when mitigating safeguards are present", () => {
    const compliantClause = [
      "Confidential Information excludes information in the public domain or required by law to be disclosed, and Receiving Party shall return or destroy all copies upon termination.",
      "Fees are inclusive of Foreign Contractor Tax and Buyer will furnish official tax receipt within 15 days.",
      "For cross-border transfer of personal data, parties will file the Transfer Impact Assessment dossier and notify breaches within 24 hours.",
    ].join(" ");

    const evaluation = evaluatePlaybook(compliantClause, presetPlaybook, { lang: "en" });
    assert.equal(evaluation.summary.matchedCount, 0);
    assert.equal(evaluation.summary.overallRisk, "CLEAR");
    assert.ok(evaluation.passedRules.length >= 4);
  });

  it("does NOT allow unrelated, generic, distant, or negated text to suppress high-severity findings", () => {
    // 1. Bare '60 days' in an invoice sentence must not pass TIA rule
    const r1 = evaluatePlaybook(
      "Vendor may transfer personal data outside Vietnam to an offshore server. Invoices are payable within 60 days.",
      presetPlaybook,
      { lang: "en", categories: ["pdpa"] }
    );
    assert.ok(r1.findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"));

    // 2. Bare 'within 24 hours' for support replies must not pass breach notification rule
    const r2 = evaluatePlaybook(
      "Vendor processes personal data for Customer. Support replies within 24 hours.",
      presetPlaybook,
      { lang: "en", categories: ["pdpa"] }
    );
    assert.ok(r2.findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"));

    // 3. Negated 'no liability cap' must not pass unlimited-liability rule
    const r3 = evaluatePlaybook(
      "Provider accepts unlimited liability; there is no liability cap and no aggregate liability shall not exceed clause.",
      presetPlaybook,
      { lang: "en", categories: ["saas"] }
    );
    assert.ok(r3.findings.some((f) => f.ruleId === "saas-unlimited-liability"));

    // 4. Generic Vietnamese boilerplate 'theo quy định của pháp luật' must not pass NDA exclusions rule
    const r4 = evaluatePlaybook(
      "Thông tin mật phải được bảo mật nghiêm ngặt theo quy định của pháp luật.",
      presetPlaybook,
      { lang: "vi", categories: ["nda"] }
    );
    assert.ok(r4.findings.some((f) => f.ruleId === "nda-missing-standard-exclusions"));

    // 5. Negated safeguard 'without transfer impact assessment' must not suppress TIA rule
    const r5 = evaluatePlaybook(
      "Vendor may transfer personal data outside Vietnam without transfer impact assessment.",
      presetPlaybook,
      { lang: "en", categories: ["pdpa"] }
    );
    assert.ok(r5.findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"));

    // 6. Spelled-out generic 24h reply times must not pass breach notification rule
    const r6en = evaluatePlaybook(
      "Vendor processes personal data. Support replies within twenty-four (24) hours.",
      presetPlaybook,
      { lang: "en", categories: ["pdpa"] }
    );
    assert.ok(r6en.findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"));

    const r6vi = evaluatePlaybook(
      "Bên cung cấp xử lý dữ liệu cá nhân. Hỗ trợ kỹ thuật phản hồi trong vòng không quá 24 giờ.",
      presetPlaybook,
      { lang: "vi", categories: ["pdpa"] }
    );
    assert.ok(r6vi.findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"));

    // 7. Obligation disclaimers spanning >2 words must negate safeguards
    const r7a = evaluatePlaybook(
      "Vendor may transfer personal data outside Vietnam but shall not be required to prepare a transfer impact assessment.",
      presetPlaybook,
      { lang: "en", categories: ["pdpa"] }
    );
    assert.ok(r7a.findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"));

    const r7b = evaluatePlaybook(
      "Receiving Party shall not be obligated to return or destroy Confidential Information.",
      presetPlaybook,
      { lang: "en", categories: ["nda"] }
    );
    assert.ok(r7b.findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"));

    const r7c = evaluatePlaybook(
      "Bên Tiếp Nhận không phải hoàn trả hoặc tiêu hủy thông tin mật.",
      presetPlaybook,
      { lang: "vi", categories: ["nda"] }
    );
    assert.ok(r7c.findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"));

    // 8. Unrelated `non-` adjective (`non-exclusive`) must NOT negate `perpetual, irrevocable, worldwide`
    const r8 = evaluatePlaybook(
      "Licensor grants a non-exclusive perpetual, irrevocable, worldwide license.",
      presetPlaybook,
      { lang: "en", categories: ["cross_border_licensing"] }
    );
    assert.ok(r8.findings.some((f) => f.ruleId === "cross-border-broad-sublicense-territory"));
  });

  it("canonicalizes Vietnamese oa/oe/uy tone variants, Word curly apostrophes, and rejects unknown categories", () => {
    const newToneCourt = evaluatePlaybook(
      "Tranh chấp do toà án nước ngoài giải quyết.",
      presetPlaybook,
      { lang: "vi", categories: ["governing_law_arbitration"] }
    );
    assert.ok(
      newToneCourt.findings.some((f) => f.ruleId === "gov-law-foreign-mandatory-vn-override")
    );

    const newToneNda = evaluatePlaybook(
      "Thoả thuận bảo mật yêu cầu hoàn trả hoặc tiêu huỷ toàn bộ tài liệu khi chấm dứt.",
      presetPlaybook,
      { lang: "vi", categories: ["nda"] }
    );
    assert.equal(
      newToneNda.findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"),
      false
    );
    assert.ok(
      newToneNda.passedRules.some((r) => r.ruleId === "nda-perpetual-or-missing-return")
    );

    // Word curly apostrophe U+2019 in `sixty (60) days’ prior written notice`
    const curlyQuote = evaluatePlaybook(
      "Subscription may automatically renew unless sixty (60) days\u2019 prior written notice is given.",
      presetPlaybook,
      { lang: "en", categories: ["saas"] }
    );
    assert.equal(
      curlyQuote.findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );

    // Fail-closed on unknown category names
    assert.throws(
      () => evaluatePlaybook("Confidential Information", presetPlaybook, { categories: ["NDA"] }),
      /Unknown playbook category/
    );
  });

  it("detects arbitrary commercial penalty percentages above 8% without false-flagging <= 8%", () => {
    for (const clause of [
      "Breaching party shall pay a penalty of 30% of the contract value.",
      "Bên vi phạm chịu phạt vi phạm 12% giá trị nghĩa vụ bị vi phạm.",
      "Mức phạt vi phạm là 20% tổng giá trị đơn hàng.",
      "A penalty of 8.5% applies upon late delivery.",
      "Phạt vi phạm 20% và bồi thường thiệt hại.",
      "A penalty of 20% plus actual damages.",
      "Bên thuê chịu phạt vi phạm 20% giá trị nghĩa vụ bị vi phạm.",
      "Phạt vi phạm 12,5% giá trị hợp đồng.",
      "Phạt vi phạm 8,5% giá trị phần nghĩa vụ bị vi phạm.",
      "Mức phạt vi phạm bằng 20% doanh thu.",
      "Breaching party owes a penalty equal to 20% of revenue.",
      "A penalty on the breaching party in an amount equal to 20% of the contract value.",
      "The penalty for late delivery and non-performance is 20% of the contract value.",
      "Phạt vi phạm do chậm giao hàng và không nghiệm thu là 20% giá trị hợp đồng.",
      "Breaching party shall pay a penalty, equal to 20% of the contract value.",
      "Bên B bị phạt 20% giá trị hợp đồng nếu chậm giao hàng.",
      "Penalties of 20% apply to material breaches.",
      "Penalty for late delivery is 20%, and penalty for late payment shall not exceed 8%.",
      "Penalty of 1% per week of delay, up to a maximum of 20% of the contract value.",
      "Liquidated damages of 1% per week, up to a maximum of 20% of the contract value.",
      "Phạt chậm giao hàng 1%/tuần, tối đa 20% giá trị hợp đồng.",
      "The penalty for breach of the uptime commitment is 20% of monthly fees.",
      "Mức phạt đối với vi phạm nghĩa vụ thuế là 20%.",
      "Phạt vi phạm 5% nếu chậm dưới 7 ngày, 20% nếu chậm trên 7 ngày.",
      "Liquidated damages of 5% for minor delay, 20% for material delay.",
      "A penalty of 20% or actual damages, whichever is higher.",
      "Phạt vi phạm 20% hoặc bồi thường thiệt hại.",
      "If Vendor breaches this Agreement it shall pay a 20% penalty.",
      "Bên B không thanh toán bị phạt 20% giá trị hợp đồng.",
      "Liquidated damages of 1% per day of delay.",
      "Phạt chậm giao hàng 1%/ngày.",
      "Penalty of 1% per day for late delivery, and a penalty of 5% for late reporting.",
      "Mức phạt vi phạm như sau:\n- Chậm giao hàng: 20%",
      "Mức phạt vi phạm như sau: chậm giao hàng 5%; chậm thanh toán 20%.",
      "Nếu chậm giao hàng thì bị phạt 20% giá trị hợp đồng.",
      "Where delivery is late the penalty is 20%.",
      "Nếu không phải do bất khả kháng thì Bên B chịu phạt 20% giá trị hợp đồng.",
      "Mức phạt vi phạm khi chậm giao hàng là 20% giá trị hợp đồng.",
      "The penalty if delivery is late is 20%.",
      "Bên B giao hàng thiếu bị phạt 20% giá trị hợp đồng.",
      "Thanh toán thiếu chịu phạt vi phạm 12%.",
      "Mức phạt vi phạm:\n1. Chậm giao hàng: 5%\n2. Chậm nghiệm thu: 20%",
      "The penalty for late refund of the deposit is 20% of the contract value.",
      "Phạt vi phạm do chậm hoàn trả tiền đặt cọc là 20%.",
      "Phạt vi phạm 1% giá trị hợp đồng cho mỗi ngày chậm giao hàng.",
      "Liquidated damages of 1% of the contract value per day of delay.",
      "A penalty of 20% of the deposit.",
      "Phạt vi phạm 20% giá trị đặt cọc.",
      "Phạt vi phạm 5% nếu chậm dưới 7 ngày hoặc 20% nếu chậm trên 7 ngày.",
      "A penalty of 5% if under 7 days late or 20% if over 7 days.",
      "A penalty of twenty (20) percent of the contract value.",
      "A penalty of 20 per cent applies to late delivery.",
      "The penalty where delivery is late shall be 20% of the contract value.",
      "The penalty for late refund of the deposit shall be 20%.",
      "Bên B phải giao hàng đúng hạn, nếu không phải chịu phạt vi phạm 20% giá trị hợp đồng.",
      "Bên B phải giao hàng đúng hạn, nếu không bị phạt 20% giá trị hợp đồng.",
      "Mức phạt vi phạm: chậm giao hàng 5%, chậm thanh toán 20%.",
      "Penalties: late delivery 5%, late payment 20%.",
      "In no event shall the total penalty exceed 20% of the contract value.",
      "Mức phạt vi phạm như sau:\nChậm giao hàng: 5%\nChậm thanh toán: 20%",
      "8.1 Mức phạt vi phạm:\n8.1.1 Chậm giao hàng: 5%\n8.1.2 Chậm thanh toán: 20%",
      "Phạt vi phạm khi chậm giao hàng 20% giá trị hợp đồng.",
      "Phạt 20% giá trị hợp đồng nếu chậm giao hàng.",
      "Bên B phải nộp phạt 20% giá trị hợp đồng.",
      "Liquidated damages of 5%, increasing to 20% after 30 days.",
      "Phạt vi phạm 5% giá trị hợp đồng, tăng lên 20% nếu chậm quá 30 ngày.",
      "For each day of delay, Vendor shall pay liquidated damages of 1% of the contract value.",
      "Mỗi ngày chậm giao hàng, Bên B bị phạt 1% giá trị hợp đồng.",
      "A penalty of twenty percent of the contract value.",
      "Phạt vi phạm hai mươi phần trăm giá trị hợp đồng.",
      "A penalty of eighteen percent applies.",
      "A penalty of thirty-five percent applies.",
      "A penalty of sixty percent applies.",
      "Phạt vi phạm mười tám phần trăm giá trị hợp đồng.",
      "A penalty of one percent per day of delay.",
      "Phạt vi phạm một phần trăm mỗi ngày.",
      "Phạt tối đa 20% giá trị hợp đồng.",
      "Phạt đến 20% giá trị hợp đồng.",
      "A penalty of 5% if delivery is late increasing to 20% after 30 days.",
      "Phạt vi phạm 5% nếu chậm dưới 7 ngày tăng lên 20% nếu chậm trên 7 ngày.",
      "Chậm giao hàng không phải do sự kiện bất khả kháng bị phạt 20% giá trị hợp đồng.",
      "Liquidated damages of 5% for the first week, then 20% thereafter.",
      "Phạt vi phạm 5% trong tuần đầu, sau đó 20%.",
      "In no event shall the penalty be less than 20% of the contract value.",
    ]) {
      const res = evaluatePlaybook(clause, presetPlaybook, {
        lang: "vi",
        categories: ["governing_law_arbitration"],
      });
      assert.ok(
        res.findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        `Expected >8% penalty trigger for: ${clause}`
      );
    }

    const ok8 = evaluatePlaybook(
      "Bên vi phạm chịu phạt vi phạm 8% giá trị phần nghĩa vụ bị vi phạm. Mức phạt chậm giao hàng là 7,5%.",
      presetPlaybook,
      { lang: "vi", categories: ["governing_law_arbitration"] }
    );
    assert.equal(ok8.findings.length, 0);

    // Adjacent unrelated clause safeguard must NOT suppress a real risk_pattern trigger
    const adjPenalty = evaluatePlaybook(
      "Penalty for late delivery is 20%. Penalty for late payment shall not exceed 8%.",
      presetPlaybook,
      { lang: "en", categories: ["governing_law_arbitration"] }
    );
    assert.ok(adjPenalty.findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"));

    const adjLiability = evaluatePlaybook(
      "Customer's total liability shall not exceed the fees paid. Vendor assumes unlimited liability.",
      presetPlaybook,
      { lang: "en", categories: ["saas"] }
    );
    assert.ok(adjLiability.findings.some((f) => f.ruleId === "saas-unlimited-liability"));

    // Compliant 'not exceeding 8%' or '<= 5%' liquidated damages passes
    for (const compliantLd of [
      "Liquidated damages not exceeding 8% of the breached obligation value.",
      "Liquidated damages shall not exceed 5% of the breached obligation value.",
      "Phạt vi phạm 8% giá trị phần nghĩa vụ bị vi phạm, và đặt cọc 30% giá trị hợp đồng.",
      "Phạt vi phạm 5%, lãi suất chậm thanh toán 12%, và chiết khấu 10%.",
      "Either party may terminate without penalty, and Provider shall refund 50% of prepaid fees.",
      "Nếu giao thiếu trên 10% số lượng hàng thì bị phạt 5% giá trị phần vi phạm.",
      "A penalty of 8% in addition to 100% of actual damages.",
      "Phạt chậm giao hàng 1%/ngày, nhưng không vượt quá 8% giá trị phần nghĩa vụ bị vi phạm.",
      "A penalty of 1% per day of delay, but not exceeding 8% of the breached obligation value.",
      "A penalty of 1% per day of delay, with a maximum of 8% of the contract value.",
      "A penalty of 5% if the shortfall exceeds 10% of the ordered quantity.",
      "Phạt vi phạm theo quy định pháp luật, và Bên Mua tạm ứng 30% giá trị hợp đồng.",
      "Phạt chậm giao hàng 0,05%/ngày, tổng mức phạt không vượt quá 8% giá trị phần nghĩa vụ bị vi phạm.",
      "A penalty of 1% per day of delay up to a maximum of 8% of the contract value.",
      "Phạt chậm giao hàng 0,05%/ngày. Tổng mức phạt không vượt quá 8% giá trị phần nghĩa vụ bị vi phạm.",
      "Liquidated damages of 0.5% per day. Total liquidated damages shall not exceed 8%.",
      "Bên vi phạm chịu phạt vi phạm theo Điều 5, và Bên Mua thanh toán 50% giá trị hợp đồng.",
      "Phạt vi phạm 1% giá trị hợp đồng cho mỗi ngày chậm giao hàng, tổng mức phạt không vượt quá 8%.",
      "Liquidated damages of 1% of the contract value per day of delay, not exceeding 8%.",
      "Phạt chậm giao hàng 0,05%/ngày, tổng số tiền phạt không vượt quá 8% giá trị phần nghĩa vụ bị vi phạm.",
      "Phạt chậm giao hàng 0,05%/ngày, mức phạt không vượt quá 8% giá trị phần nghĩa vụ bị vi phạm.",
      "Liquidated damages of 0.5% per day. The penalty shall not exceed 8%.",
      "Tổng mức phạt không vượt quá 8% giá trị hợp đồng. Phạt chậm giao hàng 0,05%/ngày.",
      "6. Mức phạt vi phạm:\n- Chậm giao hàng: 5%\n7. Revenue share is 30%.",
      "Liquidated damages of 0.5% per day, provided that in no event shall the total penalty exceed 8%.",
      "Liquidated damages of 0.5% per day but in no event exceeding 8%.",
      "a) Phạt vi phạm 8% giá trị phần nghĩa vụ bị vi phạm;\nb) Thanh toán 30% giá trị hợp đồng khi ký.",
      "Penalty for late delivery is 5%;\nRevenue share is 30%.",
      "Liquidated damages of 0.5% per day for late delivery, 0.5% per day for late acceptance, total liquidated damages not exceeding 8%.",
      "a) Phạt chậm giao hàng 0,05%/ngày;\nb) Phạt chậm nghiệm thu 0,05%/ngày;\nc) Tổng mức phạt không vượt quá 8%.",
      "Customer may terminate penalty-free if Provider fails to maintain 99.9% uptime.",
      "For each day of delay, Vendor shall pay liquidated damages of 1% of the contract value, not exceeding 8%.",
      "Mỗi ngày chậm giao hàng, Bên B bị phạt 1% giá trị hợp đồng, tổng mức phạt không vượt quá 8%.",
      "Phạt vi phạm 8% giá trị đơn hàng (chưa bao gồm 10% VAT).",
      "A penalty of 5% of the monthly fee applies to late payment.",
      "Customer shall pay monthly fees, and a penalty of 5% applies to late payment.",
      "A penalty applies if Provider fails to maintain 99.9% uptime.",
      "A penalty of 5% if the Provider's monthly availability percentage falls below 99.9%.",
      "Penalties are set out in Annex 2, and Licensor receives 30% of net revenue.",
      "Liquidated damages shall not exceed five percent of the breached obligation value.",
      "Phạt vi phạm 5% giá trị hợp đồng nếu chậm thanh toán quá một tháng.",
      "Phạt chậm giao hàng 0,05%/ngày. Bên B phải khắc phục ngay. Tổng mức phạt không vượt quá 8%.",
      "Tổng mức phạt không vượt quá 8%. Phạt chậm giao hàng 0,05%/ngày. Phạt chậm nghiệm thu 0,05%/ngày.",
      "Customer shall pay fees every month, and a penalty of 5% applies to late payment.",
      "Khách hàng thanh toán phí mỗi tháng, chậm thanh toán bị phạt vi phạm 5%.",
    ]) {
      const ldRes = evaluatePlaybook(compliantLd, presetPlaybook, {
        lang: "vi",
        categories: ["governing_law_arbitration"],
      });
      assert.equal(ldRes.findings.length, 0, `Expected 0 findings for: ${compliantLd}`);
    }

    // Diacritic-preserved Vietnamese words (`phát triển`/`phát hành`) must NOT false-match `phạt`
    const revShare = evaluatePlaybook(
      "Bên phát triển được hưởng 30% doanh thu và phí phát hành 70%.",
      presetPlaybook,
      { lang: "vi", categories: ["governing_law_arbitration"] }
    );
    assert.equal(revShare.findings.length, 0);

    // Compliant 8% penalty paired with 100% actual-damages compensation must NOT false-flag
    const penaltyPlusComp = evaluatePlaybook(
      "Phạt vi phạm 8% giá trị phần nghĩa vụ bị vi phạm và bồi thường 100% thiệt hại thực tế.",
      presetPlaybook,
      { lang: "vi", categories: ["governing_law_arbitration"] }
    );
    assert.equal(penaltyPlusComp.findings.length, 0);
  });

  it("evaluates every triggering clause for risk_pattern (two-occurrence test) and document-wide safeguards for missing_safeguard", () => {
    // Two-occurrence risk_pattern: first occurrence has safeguard, later occurrence is uncapped -> MUST trigger
    const twoOcc = [
      "Clause 1. General terms apply.",
      "Clause 2. Unlimited liability does not apply here because total liability shall not exceed 12 months fees.",
      "Clause 3. Payment terms are net 30.",
      "Clause 4. Support hours are 9-5.",
      "Clause 5. For security incidents, Vendor assumes unlimited liability.",
    ].join("\n");
    const twoOccRes = evaluatePlaybook(twoOcc, presetPlaybook, {
      lang: "en",
      categories: ["saas"],
    });
    assert.ok(twoOccRes.findings.some((f) => f.ruleId === "saas-unlimited-liability"));
    assert.ok(twoOccRes.findings[0].matchedExcerpt.includes("Clause 5"));

    // Document-wide missing_safeguard + numbered clauses: title in Section 1, return/destroy in Section 8 -> MUST pass
    const multiSectionNda = [
      "1. Confidential Information means all proprietary technical data.",
      "2. Receiving Party shall use Confidential Information solely for the Project.",
      "3. Term is two years.",
      "4. No license is granted.",
      "5. Governing law is Vietnam.",
      "6. Notices shall be in writing.",
      "7. Severability applies.",
      "8. Upon termination, Receiving Party shall return or destroy all copies of Confidential Information.",
    ].join("\n");
    const ndaRes = evaluatePlaybook(multiSectionNda, presetPlaybook, {
      lang: "en",
      categories: ["nda"],
    });
    assert.equal(
      ndaRes.findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"),
      false
    );
    assert.ok(
      ndaRes.passedRules.some((r) => r.ruleId === "nda-perpetual-or-missing-return")
    );
  });

  it("handles affirmative exclusion phrasing and conjunctions without false negation rejection", () => {
    const viExclusion = evaluatePlaybook(
      "Thông tin mật không bao gồm thông tin đã phổ biến công khai.",
      presetPlaybook,
      { lang: "vi", categories: ["nda"] }
    );
    assert.equal(
      viExclusion.findings.some((f) => f.ruleId === "nda-missing-standard-exclusions"),
      false
    );

    const enExclusion = evaluatePlaybook(
      "Confidential Information does not include publicly available information.",
      presetPlaybook,
      { lang: "en", categories: ["nda"] }
    );
    assert.equal(
      enExclusion.findings.some((f) => f.ruleId === "nda-missing-standard-exclusions"),
      false
    );

    const conjunctionReturn = evaluatePlaybook(
      "Receiving Party shall not disclose Confidential Information and shall return or destroy all copies upon termination.",
      presetPlaybook,
      { lang: "en", categories: ["nda"] }
    );
    assert.equal(
      conjunctionReturn.findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"),
      false
    );

    const notApplyToExclusion = evaluatePlaybook(
      "Confidential Information obligations shall not apply to publicly available information.",
      presetPlaybook,
      { lang: "en", categories: ["nda"] }
    );
    assert.equal(
      notApplyToExclusion.findings.some((f) => f.ruleId === "nda-missing-standard-exclusions"),
      false
    );

    const unrelatedDisclaimerBeforeCap = evaluatePlaybook(
      "Vendor accepts unlimited liability for fraud, is not responsible for Customer errors, and its total liability shall not exceed fees paid.",
      presetPlaybook,
      { lang: "en", categories: ["saas"] }
    );
    assert.equal(
      unrelatedDisclaimerBeforeCap.findings.some((f) => f.ruleId === "saas-unlimited-liability"),
      false
    );

    const naturalBreachNotice = evaluatePlaybook(
      "Processor processes personal data and shall notify Controller of any personal data breach within 72 hours.",
      presetPlaybook,
      { lang: "en", categories: ["pdpa"] }
    );
    assert.equal(
      naturalBreachNotice.findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );

    // Enumerative 'without limitation' / 'not limited to' must NOT negate risk triggers
    for (const clause of [
      "Vendor is liable for all losses, including without limitation all indirect and consequential damages.",
      "Vendor is liable for all losses, including but not limited to all indirect and consequential damages.",
      "Bên bán chịu trách nhiệm không giới hạn ở bồi thường toàn bộ thiệt hại gián tiếp.",
    ]) {
      const res = evaluatePlaybook(clause, presetPlaybook, {
        lang: "en",
        categories: ["saas"],
      });
      assert.ok(
        res.findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        `Expected unlimited-liability trigger for: ${clause}`
      );
    }

    // 'without delay' must NOT negate return/destroy safeguard
    const withoutDelay = evaluatePlaybook(
      "Receiving Party shall without delay return or destroy all Confidential Information.",
      presetPlaybook,
      { lang: "en", categories: ["nda"] }
    );
    assert.equal(
      withoutDelay.findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"),
      false
    );

    // Obligation disclaimer on risk_pattern (`shall not be required to gross up`) must NOT trigger
    const noGrossUp = evaluatePlaybook(
      "Buyer shall not be required to gross up any payment for taxes.",
      presetPlaybook,
      { lang: "en", categories: ["fct_tax"] }
    );
    assert.equal(noGrossUp.findings.length, 0);

    // Negated missing_safeguard topic (`does not involve any personal data`, `không xử lý dữ liệu cá nhân`) must NOT trigger
    const noPersonalData = evaluatePlaybook(
      "This Agreement does not involve any personal data. Hợp đồng này không xử lý dữ liệu cá nhân.",
      presetPlaybook,
      { lang: "vi", categories: ["pdpa"] }
    );
    assert.equal(noPersonalData.findings.length, 0);

    // Domestic Vietnamese courts must NOT trigger foreign-court rule
    const vnCourts = evaluatePlaybook(
      "Disputes are subject to the exclusive jurisdiction of the courts of Vietnam. Thẩm quyền tài phán độc quyền của Tòa án Việt Nam.",
      presetPlaybook,
      { lang: "vi", categories: ["governing_law_arbitration"] }
    );
    assert.equal(
      vnCourts.findings.some((f) => f.ruleId === "gov-law-foreign-mandatory-vn-override"),
      false
    );

    // SaaS contract mentioning only uptime still flags missing data export
    const saasUptimeOnly = evaluatePlaybook(
      "This SaaS subscription commits to 99.9% monthly uptime.",
      presetPlaybook,
      { lang: "en", categories: ["saas"] }
    );
    assert.ok(saasUptimeOnly.findings.some((f) => f.ruleId === "saas-missing-data-export"));
    assert.equal(
      saasUptimeOnly.findings.some((f) => f.ruleId === "saas-missing-sla-remedies"),
      false
    );

    // Explicit exclusions (`does not include data export`, `does not include a TIA`, `không giới hạn trong phạm vi lãnh thổ`) MUST still trigger
    assert.ok(
      evaluatePlaybook("This SaaS subscription does not include data export.", presetPlaybook, {
        lang: "en",
        categories: ["saas"],
      }).findings.some((f) => f.ruleId === "saas-missing-data-export")
    );
    assert.ok(
      evaluatePlaybook(
        "Vendor transfers personal data outside Vietnam. This Agreement does not include a transfer impact assessment.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia")
    );
    assert.ok(
      evaluatePlaybook(
        "Bên B có quyền cấp phép lại không cần sự đồng ý, không giới hạn trong phạm vi lãnh thổ.",
        presetPlaybook,
        { lang: "vi", categories: ["cross_border_licensing"] }
      ).findings.some((f) => f.ruleId === "cross-border-broad-sublicense-territory")
    );

    // Forward negation after safeguard (`is not required`, `không bắt buộc`) MUST negate safeguard
    assert.ok(
      evaluatePlaybook(
        "Vendor may transfer personal data outside Vietnam; a transfer impact assessment is not required.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia")
    );
    assert.ok(
      evaluatePlaybook(
        "Chuyển dữ liệu cá nhân ra nước ngoài; hồ sơ đánh giá tác động chuyển dữ liệu không bắt buộc.",
        presetPlaybook,
        { lang: "vi", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia")
    );

    // Qualified DPA processing restrictions MUST still trigger pdpa-breach-notification-72h
    for (const qualifiedDpa of [
      "Processor shall not process Personal Data except on Controller's documented instructions.",
      "Processor does not transfer Personal Data to third parties without prior consent.",
      "Bên Xử lý không xử lý dữ liệu cá nhân ngoài phạm vi chỉ dẫn của Bên Kiểm soát.",
    ]) {
      assert.ok(
        evaluatePlaybook(qualifiedDpa, presetPlaybook, {
          lang: "vi",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
        `Expected breach-notification finding for qualified DPA clause: ${qualifiedDpa}`
      );
    }
    assert.ok(
      evaluatePlaybook(
        "No Confidential Information may be disclosed to third parties.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return")
    );

    // Same-clause breach notification co-occurrence in reverse word order passes
    assert.equal(
      evaluatePlaybook(
        "Processor processes personal data and shall notify Controller within 24 hours after becoming aware of a personal data breach.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );

    // Foreign-court variants (`courts of the State of New York`, `courts of the State of Delaware`, `Singapore courts`) trigger HIGH
    for (const forumClause of [
      "Disputes shall be submitted to the courts of the State of New York.",
      "Disputes shall be submitted to the courts of the State of Delaware.",
      "Parties submit to the exclusive jurisdiction of Singapore courts.",
    ]) {
      assert.ok(
        evaluatePlaybook(forumClause, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "gov-law-foreign-mandatory-vn-override"),
        `Expected foreign-court trigger for: ${forumClause}`
      );
    }

    // Unrelated disclaimer in another clause/subject must NOT suppress risk_pattern triggers
    assert.ok(
      evaluatePlaybook(
        "Customer is not responsible for data loss and Vendor accepts unlimited liability.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    assert.ok(
      evaluatePlaybook(
        "Where Buyer is not required by law to withhold, all payments shall be made free and clear of any withholding.",
        presetPlaybook,
        { lang: "en", categories: ["fct_tax"] }
      ).findings.some((f) => f.ruleId === "fct-gross-up-net-of-tax")
    );

    // One party's cap before `but` or `and Vendor` must NOT suppress the other party's unlimited liability
    assert.ok(
      evaluatePlaybook(
        "Customer's total liability shall not exceed the fees paid, but Vendor assumes unlimited liability.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    assert.ok(
      evaluatePlaybook(
        "Customer's total liability shall not exceed the fees paid and Vendor assumes unlimited liability.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    assert.ok(
      evaluatePlaybook(
        "Customer's total liability shall not exceed the fees paid, and the Vendor assumes unlimited liability.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    assert.ok(
      evaluatePlaybook(
        "Tổng trách nhiệm bồi thường không vượt quá phí dịch vụ của Khách hàng, và Bên Bán chịu trách nhiệm không giới hạn.",
        presetPlaybook,
        { lang: "vi", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    assert.ok(
      evaluatePlaybook(
        "Tổng trách nhiệm bồi thường không vượt quá phí dịch vụ của Bên Cho Thuê, và Bên Thuê chịu trách nhiệm không giới hạn.",
        presetPlaybook,
        { lang: "vi", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    assert.ok(
      evaluatePlaybook(
        "Company's total liability shall not exceed fees paid, and Contractor assumes unlimited liability.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );

    // Non-party-scoped contrast safeguard (`automatically renew, but Customer may opt out...`) MUST pass
    assert.equal(
      evaluatePlaybook(
        "This Agreement shall automatically renew, but Customer may opt out upon at least 30 days' prior written notice.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );

    // Spelled-out & plural breach notifications (`seventy-two (72) hours`, `personal data breaches`) pass
    assert.equal(
      evaluatePlaybook(
        "Processor processes personal data and shall notify Controller of any personal data breach within seventy-two (72) hours.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Processor processes personal data and shall notify Controller of personal data breaches within 24 hours.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Processor processes personal data and shall notify Controller of any personal data breach without undue delay and in no event later than 72 hours.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Subscription shall automatically renew unless Customer gives ninety (90) days' prior written notice or at least thirty (30) days prior written notice.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Subscription shall automatically renew unless either party gives not less than thirty (30) days' prior written notice.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Receiving Party shall have no obligation with respect to Confidential Information that is publicly available.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-missing-standard-exclusions"),
      false
    );

    // Common unlimited-liability wording variants trigger HIGH
    for (const unlimClause of [
      "Vendor's liability shall be unlimited.",
      "Bên B chịu trách nhiệm bồi thường không giới hạn.",
      "Trách nhiệm bồi thường của Bên B là không giới hạn.",
      "Vendor accepts unlimited liability, provided that Customer's total liability shall not exceed the fees paid.",
      "Vendor accepts unlimited liability, Customer's total liability shall not exceed fees paid.",
      "Customer shall not be liable for indirect damages, but Vendor has unlimited liability.",
      "Customer shall not be liable for indirect damages, and Vendor's liability shall be unlimited.",
    ]) {
      assert.ok(
        evaluatePlaybook(unlimClause, presetPlaybook, {
          lang: "vi",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        `Expected unlimited-liability finding for: ${unlimClause}`
      );
    }

    // Vietnamese foreign-court name triggers HIGH
    assert.ok(
      evaluatePlaybook("Tranh chấp do Tòa án Singapore giải quyết.", presetPlaybook, {
        lang: "vi",
        categories: ["governing_law_arbitration"],
      }).findings.some((f) => f.ruleId === "gov-law-foreign-mandatory-vn-override")
    );

    // `in no event exceeding 72 hours` breach notice, Vietnamese 90-day notice, and G2 game license pass
    assert.equal(
      evaluatePlaybook(
        "Processor processes personal data and shall notify Controller of any personal data breach in no event exceeding 72 hours.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Hợp đồng tự động gia hạn trừ khi một bên thông báo bằng văn bản trước ít nhất 90 ngày.",
        presetPlaybook,
        { lang: "vi", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Publisher holds a valid G2 license for this mobile game.",
        presetPlaybook,
        { lang: "en", categories: ["cross_border_licensing"] }
      ).findings.some((f) => f.ruleId === "game-local-licensing-compliance"),
      false
    );
    assert.ok(
      evaluatePlaybook(
        "Publisher will launch this mobile game in Vietnam per Appendix G1.",
        presetPlaybook,
        { lang: "en", categories: ["cross_border_licensing"] }
      ).findings.some((f) => f.ruleId === "game-local-licensing-compliance")
    );
    assert.equal(
      evaluatePlaybook(
        "Bên Xử lý dữ liệu cá nhân phải thông báo vi phạm quy định về bảo vệ dữ liệu cá nhân trong vòng 72 giờ.",
        presetPlaybook,
        { lang: "vi", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "This Agreement shall automatically renew unless either party gives written notice of non-renewal at least thirty (30) days prior to the end of the term.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "This Agreement shall automatically renew unless either party gives notice not to renew thirty (30) days before expiry.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Vendor shall not transfer personal data outside Vietnam without completing a transfer impact assessment.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
      false
    );
    assert.ok(
      evaluatePlaybook(
        "Processor shall not sell personal data, but may make a cross-border transfer without a transfer impact assessment.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia")
    );
    assert.ok(
      evaluatePlaybook(
        "Processor shall not sell personal data and will transfer personal data outside Vietnam without a transfer impact assessment.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia")
    );
    assert.ok(
      evaluatePlaybook(
        "In no event shall the penalty payable by the Vendor exceed 20% of the contract value.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    assert.ok(
      evaluatePlaybook(
        "Phạt vi phạm 5% nếu chậm dưới 7 ngày; 20% nếu chậm trên 7 ngày.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    assert.ok(
      evaluatePlaybook(
        "Penalty for late delivery is 5% for the first week; 20% thereafter.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    assert.equal(
      evaluatePlaybook(
        "Tổng mức phạt không vượt quá 8%, phạt chậm giao hàng 0,05%/ngày.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "This Agreement shall automatically renew unless either party gives at least 45 days' prior written notice.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    assert.ok(
      evaluatePlaybook(
        "Penalty for late payment shall not exceed 8%, and penalty for late delivery is 1% per day.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    assert.ok(
      evaluatePlaybook(
        "Penalty for late delivery is 1% per day, and penalty for late payment shall not exceed 8%.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    assert.ok(
      evaluatePlaybook(
        "Phạt vi phạm nghĩa vụ đặt cọc 20% giá trị hợp đồng.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    assert.equal(
      evaluatePlaybook(
        "Liquidated damages of 0.5% per day, subject to a cap of 8%.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Liquidated damages of 0.5% per day, which shall not exceed 8%.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Hợp đồng tự động gia hạn trừ khi một bên gửi thông báo bằng văn bản về việc không gia hạn trước ít nhất 30 (ba mươi) ngày.",
        presetPlaybook,
        { lang: "vi", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "This Agreement shall automatically renew unless either party gives one hundred twenty (120) days' prior written notice.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    // Liability-list carry-over must reset on `and`/`và` + new affirmative predicate
    assert.ok(
      evaluatePlaybook(
        "Vendor shall not be liable for Customer errors, and has unlimited liability for data breaches.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    assert.ok(
      evaluatePlaybook(
        "Bên B không chịu trách nhiệm về lỗi của khách hàng, và phải bồi thường không giới hạn đối với vi phạm dữ liệu.",
        presetPlaybook,
        { lang: "vi", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    // Protective damage exclusions with disclaims/excludes/waives must NOT trigger unlimited liability
    for (const protectiveClause of [
      "Vendor disclaims all indirect and consequential damages.",
      "Each party excludes liability for all indirect and consequential damages.",
      "Vendor waives all indirect and consequential damages.",
    ]) {
      assert.equal(
        evaluatePlaybook(protectiveClause, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        false,
        `Expected protective clause to pass: ${protectiveClause}`
      );
    }
    // Condition-first and copula-led penalty tier continuations (comma & semicolon) + spelled-out decimals + parenthesized word numbers
    for (const penaltyClause of [
      "Phạt vi phạm 5% nếu chậm dưới 7 ngày, nếu chậm trên 7 ngày thì 20%.",
      "Phạt vi phạm 5% nếu chậm dưới 7 ngày; nếu chậm trên 7 ngày thì 20%.",
      "The penalty is 5% for delays up to 7 days and shall be 20% for longer delays.",
      "The penalty is 5% for delays up to 7 days; shall be 20% for longer delays.",
      "Phạt vi phạm mười hai phẩy năm phần trăm giá trị hợp đồng.",
      "Breaching party shall pay a penalty of twelve point five percent of the contract value.",
      "Phạt vi phạm 20 (hai mươi) phần trăm giá trị hợp đồng.",
      "Breaching party shall pay a penalty of 20 (twenty) percent of the contract value.",
    ]) {
      assert.ok(
        evaluatePlaybook(penaltyClause, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        `Expected >8% penalty trigger for: ${penaltyClause}`
      );
    }
    // Compliant `not exceeding` / `not to exceed` 72h & stricter 12h/36h breach notification deadlines
    for (const breachClause of [
      "Processor processes personal data and shall notify Controller of any personal data breach within a period not exceeding 72 hours.",
      "Processor processes personal data and shall notify Controller of any personal data breach within a period not to exceed 72 hours.",
      "Processor processes personal data and shall notify Controller of any personal data breach within 12 hours.",
      "Processor processes personal data and shall notify Controller of any personal data breach in no longer than 24 hours.",
      "Processor processes personal data and shall notify Controller of any personal data breach in no greater than 48 hours.",
      "Bên xử lý dữ liệu cá nhân phải thông báo vi phạm dữ liệu cá nhân trong vòng 36 giờ.",
      "Bên xử lý dữ liệu cá nhân phải thông báo vi phạm dữ liệu cá nhân không trễ hơn 24 giờ.",
    ]) {
      assert.equal(
        evaluatePlaybook(breachClause, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
        false,
        `Expected compliant breach notification to pass: ${breachClause}`
      );
    }
    // Over-cap penalty tiers using `đối với ... là` and `and of <N>%`
    for (const tieredOverCap of [
      "Mức phạt là 5% đối với vi phạm lần đầu và đối với vi phạm lần hai là 20%.",
      "A penalty of 5% for the first breach and of 20% for any subsequent breach.",
    ]) {
      assert.ok(
        evaluatePlaybook(tieredOverCap, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        `Expected >8% tiered penalty trigger for: ${tieredOverCap}`
      );
    }
    // Protective trailing exclusions (`are excluded`, `shall not apply`) and `chịu trách nhiệm <service verb>` must NOT fire unlimited liability,
    // whereas `excluded from the liability cap` is a cap carve-out and MUST fire
    for (const safeLiabilityClause of [
      "To the maximum extent permitted by law, all indirect and consequential damages are excluded.",
      "All indirect and consequential damages shall not apply under this Agreement.",
      "Bên B chịu trách nhiệm cung cấp hỗ trợ kỹ thuật không giới hạn.",
    ]) {
      assert.equal(
        evaluatePlaybook(safeLiabilityClause, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        false,
        `Expected protective/service clause NOT to trigger saas-unlimited-liability: ${safeLiabilityClause}`
      );
    }
    assert.ok(
      evaluatePlaybook(
        "All indirect and consequential damages are excluded from the liability cap.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    // Unlimited-liability carve-outs introduced by `other than` or bare `, trừ` must trigger HIGH
    for (const carveOutClause of [
      "Tổng trách nhiệm bồi thường không vượt quá giá trị hợp đồng, trừ trách nhiệm do vi phạm bảo mật là không giới hạn.",
      "Vendor's total liability shall not exceed the fees paid, other than for data breaches, for which liability is unlimited.",
    ]) {
      assert.ok(
        evaluatePlaybook(carveOutClause, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        `Expected unlimited-liability carve-out to trigger: ${carveOutClause}`
      );
    }
    // Clauses prohibiting offshore storage must NOT trigger cross-border transfer TIA
    for (const offshoreBan of [
      "Bên B không được lưu trữ dữ liệu cá nhân trên máy chủ đặt tại nước ngoài.",
      "Vendor shall not store personal data on an offshore server.",
    ]) {
      assert.equal(
        evaluatePlaybook(offshoreBan, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        false,
        `Expected offshore storage prohibition NOT to trigger TIA: ${offshoreBan}`
      );
    }
    // Clauses denying unilateral modification rights must NOT trigger saas-unilateral-terms-modification
    for (const unilateralBan of [
      "Nhà cung cấp không có quyền đơn phương thay đổi giá.",
      "Provider shall not have the right to unilaterally modify pricing.",
    ]) {
      assert.equal(
        evaluatePlaybook(unilateralBan, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unilateral-terms-modification"),
        false,
        `Expected unilateral right denial NOT to trigger: ${unilateralBan}`
      );
    }
    // Valid NDA return-and-delete clauses with an intervening deadline must pass
    for (const ndaReturnDelete of [
      "Recipient shall return all Confidential Information within 30 days and delete all copies.",
      "Bên nhận phải hoàn trả toàn bộ thông tin mật trong vòng 15 ngày và xóa mọi bản sao.",
    ]) {
      assert.equal(
        evaluatePlaybook(ndaReturnDelete, presetPlaybook, {
          lang: "en",
          categories: ["nda"],
        }).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"),
        false,
        `Expected NDA return+delete with deadline to pass: ${ndaReturnDelete}`
      );
    }
    // Unrelated prohibition before an affirmative transfer permission must NOT suppress PDPA TIA
    for (const unrelatedProhibition of [
      "Provider shall not use subcontractors and may transfer personal data overseas.",
      "Bên B không lưu trữ dữ liệu thẻ và được chuyển dữ liệu cá nhân ra nước ngoài.",
    ]) {
      assert.ok(
        evaluatePlaybook(unrelatedProhibition, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        `Expected affirmative cross-border transfer after unrelated prohibition to trigger TIA: ${unrelatedProhibition}`
      );
    }
    assert.equal(
      evaluatePlaybook(
        "Vendor shall not store or transfer personal data overseas.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
      false
    );
    // Breach-size threshold introduced by `exceeding` after a compliant 5% penalty rate must NOT trigger >8%
    assert.equal(
      evaluatePlaybook(
        "A penalty of 5% for quantity shortfalls exceeding 10% of the order.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    // Plural trigger phrases & net-of-tax variants must trigger without relying on singular or co-occurring SaaS
    const pluralCases = [
      ["Personal data will be hosted on offshore servers.", "pdpa", "pdpa-cross-border-transfer-tia"],
      ["Personal data will be stored in overseas data centers.", "pdpa", "pdpa-cross-border-transfer-tia"],
      ["Publisher may distribute mobile games in Vietnam.", "cross_border_licensing", "game-local-licensing-compliance"],
      ["Publisher operates online games and video games with in-app purchases in Vietnam.", "cross_border_licensing", "game-local-licensing-compliance"],
      ["Provider shall supply cloud services to Customer.", "saas", "saas-missing-data-export"],
      ["Provider shall supply subscription services to Customer.", "saas", "saas-missing-sla-remedies"],
      ["Customer pays royalty fees to foreign contractors via cross-border payments.", "fct_tax", "fct-missing-tax-allocation-certificate"],
      ["All payments shall be made net of tax.", "fct_tax", "fct-gross-up-net-of-tax"],
      ["All fees are net of taxes and free and clear of all taxes.", "fct_tax", "fct-gross-up-net-of-tax"],
    ];
    for (const [text, category, expectedRuleId] of pluralCases) {
      assert.ok(
        evaluatePlaybook(text, presetPlaybook, {
          lang: "en",
          categories: [category],
        }).findings.some((f) => f.ruleId === expectedRuleId),
        `Expected ${expectedRuleId} to trigger on: ${text}`
      );
    }
    // Mixed payment/deposit + penalty headings must NOT turn ordinary payment/deposit instalments into >8% penalties,
    // while bare penalty headings over late-delivery rates MUST still trigger
    for (const nonPenaltyUnderMixedHeading of [
      "5. Payment and Penalties\nCustomer shall pay 30% of the contract value upon signing.",
      "Deposit and Penalty\nCustomer shall pay a 30% deposit within 5 days.",
    ]) {
      assert.equal(
        evaluatePlaybook(nonPenaltyUnderMixedHeading, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        false,
        `Expected payment/deposit under mixed heading NOT to trigger >8% penalty: ${nonPenaltyUnderMixedHeading}`
      );
    }
    assert.ok(
      evaluatePlaybook(
        "Penalties\n20% for late delivery.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    // Spelled-out penalty percentage on its own line before a following clause must NOT be treated as a heading,
    // and conditional penalty payments under a heading or colon lead-in must still trigger >8%
    for (const headingAndConditionalPenalty of [
      "Phạt vi phạm 12 phần trăm giá trị hợp đồng\nHợp đồng có hiệu lực từ ngày ký.",
      "Late delivery penalty of 20 percent of contract value\nThe Agreement takes effect upon signing.",
      "Penalties\nIf Seller delivers late, Seller shall pay Buyer 12% of the contract value.",
      "Phạt vi phạm\nNếu Bên B chậm giao hàng, Bên B trả Bên A 12% giá trị hợp đồng.",
      "Penalty: if Seller delivers late, Seller shall pay Buyer 12% of the contract value.",
    ]) {
      assert.ok(
        evaluatePlaybook(headingAndConditionalPenalty, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        `Expected >8% penalty trigger for: ${headingAndConditionalPenalty}`
      );
    }
    // Inflections of `notify` (`notifies`, `notified`) must satisfy auto-renewal and 72h PDPA breach safeguards
    assert.equal(
      evaluatePlaybook(
        "This Agreement automatically renews unless either party notifies the other in writing of its intention not to renew at least 30 days before expiry.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Controller shall be notified of any personal data breach within 24 hours.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
    // Affirmative NDA inclusion clauses must NOT pass nda-missing-standard-exclusions
    for (const ndaInclusion of [
      "Confidential Information includes information independently developed by the Disclosing Party.",
      "Thông tin mật bao gồm thông tin do Bên Tiết Lộ độc lập phát triển.",
    ]) {
      assert.ok(
        evaluatePlaybook(ndaInclusion, presetPlaybook, {
          lang: "en",
          categories: ["nda"],
        }).findings.some((f) => f.ruleId === "nda-missing-standard-exclusions"),
        `Expected affirmative NDA inclusion to still flag missing exclusions: ${ndaInclusion}`
      );
    }
    // Additional PDPA cross-border transfer variants (`outside of Vietnam`, `outside the territory of Vietnam`, `của Bên A`)
    for (const [transferClause, withTia, prohibited] of [
      [
        "Vendor may transfer personal data outside of Vietnam.",
        "Vendor may transfer personal data outside of Vietnam after filing an outbound Transfer Impact Assessment.",
        "Vendor shall not transfer personal data outside of Vietnam.",
      ],
      [
        "Personal data may be transferred outside the territory of Vietnam.",
        "Personal data may be transferred outside the territory of Vietnam subject to a Transfer Impact Assessment.",
        "Personal data shall not be transferred outside the territory of Vietnam.",
      ],
      [
        "Bên B được chuyển dữ liệu cá nhân của Bên A ra nước ngoài.",
        "Bên B được chuyển dữ liệu cá nhân của Bên A ra nước ngoài sau khi lập Hồ sơ đánh giá tác động chuyển dữ liệu.",
        "Bên B không được chuyển dữ liệu cá nhân của Bên A ra nước ngoài.",
      ],
    ]) {
      assert.ok(
        evaluatePlaybook(transferClause, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        `Expected TIA trigger on: ${transferClause}`
      );
      assert.equal(
        evaluatePlaybook(withTia, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        false,
        `Expected TIA safeguard to pass on: ${withTia}`
      );
      assert.equal(
        evaluatePlaybook(prohibited, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        false,
        `Expected prohibited transfer NOT to trigger TIA: ${prohibited}`
      );
    }
    // Auto-renewal opt-out referencing `then current term` / `applicable term` / `such term` must pass
    for (const renewalOptOut of [
      "This Agreement shall automatically renew for successive one-year terms, unless either party gives at least 60 days' written notice prior to the end of the then current term.",
      "This Agreement shall automatically renew for successive one-year terms, unless either party gives at least 30 days' written notice prior to the end of the applicable term.",
    ]) {
      assert.equal(
        evaluatePlaybook(renewalOptOut, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        false,
        `Expected valid renewal opt-out to pass: ${renewalOptOut}`
      );
    }
    // Following-sentence cap (`Tối đa không quá 8%...`) without repeating `phạt` must clear preceding accruing daily penalty
    assert.equal(
      evaluatePlaybook(
        "Phạt 0,1%/ngày chậm giao hàng. Tối đa không quá 8% giá trị hợp đồng.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    // Non-contiguous English PDPA cross-border transfer wording (`transfer Customer's personal data outside Vietnam`, `to servers located outside Vietnam`)
    for (const [posTransfer, negTransfer] of [
      [
        "Provider may transfer Customer's personal data outside Vietnam.",
        "Provider shall not transfer Customer's personal data outside Vietnam.",
      ],
      [
        "Provider may transfer personal data to servers located outside Vietnam.",
        "Provider shall not transfer personal data to servers located outside Vietnam.",
      ],
    ]) {
      assert.ok(
        evaluatePlaybook(posTransfer, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        `Expected TIA trigger on: ${posTransfer}`
      );
      assert.equal(
        evaluatePlaybook(negTransfer, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        false,
        `Expected prohibited transfer NOT to trigger TIA: ${negTransfer}`
      );
    }
    // Unrelated liability disclaimer (`not be liable for taxes as all fees are net of all taxes`) must NOT suppress FCT gross-up
    for (const fctWithLiabilityDisclaimer of [
      "Vendor shall not be liable for taxes as all fees are net of all taxes.",
      "Bên B không chịu trách nhiệm về thuế vì giá chưa bao gồm thuế nhà thầu.",
    ]) {
      assert.ok(
        evaluatePlaybook(fctWithLiabilityDisclaimer, presetPlaybook, {
          lang: "en",
          categories: ["fct_tax"],
        }).findings.some((f) => f.ruleId === "fct-gross-up-net-of-tax"),
        `Expected FCT gross-up to fire despite unrelated liability disclaimer: ${fctWithLiabilityDisclaimer}`
      );
    }
    // Spelled-out `Background Intellectual Property` must satisfy ip-background-foreground-blur safeguard
    assert.equal(
      evaluatePlaybook(
        "Each party retains its Background Intellectual Property; Customer owns all Foreground Intellectual Property.",
        presetPlaybook,
        { lang: "en", categories: ["ip_ownership"] }
      ).findings.some((f) => f.ruleId === "ip-background-foreground-blur"),
      false
    );
    // Multi-item numbered schedules under a penalty heading, same-line second sentences in list items,
    // and section-level aggregate caps before unrelated sentences
    for (const multiItemPenalty of [
      "Điều 8. Phạt vi phạm\n8.1 Chậm giao hàng: 5%\n8.2 Hàng lỗi: 20%",
      "Section 8. Penalties\n8.1 Late delivery: 5%\n8.2 Defective goods: 20%",
      "Mức phạt vi phạm như sau:\n1. Chậm giao hàng: 5%. Áp dụng cho từng đơn hàng.\n2. Hàng lỗi: 20%.",
    ]) {
      assert.ok(
        evaluatePlaybook(multiItemPenalty, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        `Expected >8% penalty trigger for multi-item schedule: ${multiItemPenalty}`
      );
    }
    assert.equal(
      evaluatePlaybook(
        "Điều 8. Phạt vi phạm\n8.1 Chậm giao hàng: 5%\n9. Thanh toán\n9.1 Đợt 1: 30%",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Total penalties shall not exceed 8%. Penalties are payable within 30 days. The penalty for late delivery is 0.5% per day.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    // Unilateral terms/pricing modification trigger groups & modal-prohibition negation
    for (const unilateralRisk of [
      "Provider may modify these terms at any time without prior notice.",
      "Nhà cung cấp có quyền đơn phương điều chỉnh giá.",
    ]) {
      assert.ok(
        evaluatePlaybook(unilateralRisk, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unilateral-terms-modification"),
        `Expected unilateral modification trigger for: ${unilateralRisk}`
      );
    }
    assert.equal(
      evaluatePlaybook(
        "Provider may not change fees at its sole discretion without notice.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unilateral-terms-modification"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Disputes shall not be submitted to any foreign court.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "gov-law-foreign-mandatory-vn-override"),
      false
    );
    assert.ok(
      evaluatePlaybook(
        "Disputes shall not be submitted to Vietnam courts, but to the courts of Singapore.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "gov-law-foreign-mandatory-vn-override")
    );
    // Additional Vietnamese FCT payer-bears / exclusive-of-FCT wording
    for (const vnFctRisk of [
      "Giá hợp đồng chưa bao gồm thuế nhà thầu.",
      "Giá không bao gồm thuế nhà thầu.",
      "Thuế nhà thầu do Bên A chịu.",
    ]) {
      assert.ok(
        evaluatePlaybook(vnFctRisk, presetPlaybook, {
          lang: "vi",
          categories: ["fct_tax"],
        }).findings.some((f) => f.ruleId === "fct-gross-up-net-of-tax"),
        `Expected FCT gross-up trigger for: ${vnFctRisk}`
      );
    }
    // Additional NDA carve-out phrasings (`công bố công khai`, `phát triển độc lập`, `publicly known`, `developed independently`)
    for (const ndaCarveOut of [
      "Thông tin mật không bao gồm thông tin đã được công bố công khai hoặc do Bên Nhận phát triển độc lập.",
      "Confidential Information excludes information that is publicly known or developed independently.",
    ]) {
      assert.equal(
        evaluatePlaybook(ndaCarveOut, presetPlaybook, {
          lang: "en",
          categories: ["nda"],
        }).findings.some((f) => f.ruleId === "nda-missing-standard-exclusions"),
        false,
        `Expected NDA carve-out to satisfy nda-missing-standard-exclusions: ${ndaCarveOut}`
      );
    }
    // Mutual prohibitions (`Neither party may/shall`, `Không bên nào được`) must NOT trigger unilateral-modification or PDPA transfer
    for (const mutualBan of [
      "Neither party may unilaterally modify the terms of this Agreement.",
      "Neither party shall unilaterally amend pricing.",
      "Không bên nào được đơn phương sửa đổi điều khoản của Hợp đồng.",
    ]) {
      assert.equal(
        evaluatePlaybook(mutualBan, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unilateral-terms-modification"),
        false,
        `Expected mutual prohibition NOT to trigger unilateral modification: ${mutualBan}`
      );
    }
    assert.equal(
      evaluatePlaybook(
        "Neither party may transfer personal data outside Vietnam.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
      false
    );
    // Standard FCT withholding duty (`chịu trách nhiệm khấu trừ và nộp thuế nhà thầu`) must NOT trigger gross-up,
    // whereas bearing the tax (`Bên A chịu thuế nhà thầu`) MUST still trigger
    assert.equal(
      evaluatePlaybook(
        "Bên A chịu trách nhiệm khấu trừ và nộp thuế nhà thầu thay cho Bên B theo quy định.",
        presetPlaybook,
        { lang: "vi", categories: ["fct_tax"] }
      ).findings.some((f) => f.ruleId === "fct-gross-up-net-of-tax"),
      false
    );
    assert.ok(
      evaluatePlaybook(
        "Bên A chịu thuế nhà thầu phát sinh theo Hợp đồng.",
        presetPlaybook,
        { lang: "vi", categories: ["fct_tax"] }
      ).findings.some((f) => f.ruleId === "fct-gross-up-net-of-tax")
    );
    // Legal-extent qualifiers on moral rights waivers (with no comma) must satisfy ip-moral-rights-waiver-unenforceable
    for (const qualifiedMoralWaiver of [
      "Contractor waives all moral rights to the fullest extent permitted by applicable law.",
      "Từ bỏ toàn bộ quyền nhân thân trong phạm vi tối đa pháp luật cho phép.",
    ]) {
      assert.equal(
        evaluatePlaybook(qualifiedMoralWaiver, presetPlaybook, {
          lang: "en",
          categories: ["ip_ownership"],
        }).findings.some((f) => f.ruleId === "ip-moral-rights-waiver-unenforceable"),
        false,
        `Expected qualified moral-rights waiver to pass: ${qualifiedMoralWaiver}`
      );
    }
    // Double-negative clauses banning opt-out/objection/contest or disclaiming liability for transfers must STILL fire
    const doubleNegRiskCases = [
      ["Customer may not opt out of auto-renewal.", "saas", "saas-auto-renewal"],
      ["Khách hàng không được từ chối tự động gia hạn.", "saas", "saas-auto-renewal"],
      ["Neither party may opt out of auto-renewal.", "saas", "saas-auto-renewal"],
      ["The parties shall not object to the courts of Singapore.", "governing_law_arbitration", "gov-law-foreign-mandatory-vn-override"],
      ["Neither party may contest the courts of Singapore.", "governing_law_arbitration", "gov-law-foreign-mandatory-vn-override"],
      ["Payments shall not be made other than net of all taxes.", "fct_tax", "fct-gross-up-net-of-tax"],
      ["Neither party shall be liable for transfer of personal data outside Vietnam.", "pdpa", "pdpa-cross-border-transfer-tia"],
      ["No party may object to transfer of personal data overseas.", "pdpa", "pdpa-cross-border-transfer-tia"],
    ];
    for (const [clauseText, category, expectedRuleId] of doubleNegRiskCases) {
      assert.ok(
        evaluatePlaybook(clauseText, presetPlaybook, {
          lang: "en",
          categories: [category],
        }).findings.some((f) => f.ruleId === expectedRuleId),
        `Expected ${expectedRuleId} to fire on double-negative/liability-disclaimer clause: ${clauseText}`
      );
    }
    // Party-contrast split on `except that` / `ngoại trừ` must NOT let one party's cap suppress the other's unlimited liability
    assert.ok(
      evaluatePlaybook(
        "Vendor's total liability shall not exceed 12 months' fees, except that Customer's liability shall be unlimited.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    assert.ok(
      evaluatePlaybook(
        "Tổng trách nhiệm bồi thường của Bên A không vượt quá 12 tháng phí dịch vụ, ngoại trừ trách nhiệm của Bên B là không giới hạn.",
        presetPlaybook,
        { lang: "vi", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    // `phạt <Party> <N>%` and `or/hoặc` with rate introducer before second tier
    assert.ok(
      evaluatePlaybook(
        "Bên A có quyền phạt Bên B 20% giá trị hợp đồng.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    assert.equal(
      evaluatePlaybook(
        "Bên A có quyền phạt Bên B 5% giá trị hợp đồng.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    assert.ok(
      evaluatePlaybook(
        "Mức phạt là 5% nếu chậm dưới 10 ngày hoặc là 20% nếu chậm trên 10 ngày.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    // Standard renewal opt-out via written notice of termination >= 30 days
    assert.equal(
      evaluatePlaybook(
        "This Agreement shall automatically renew unless either party gives written notice of termination at least 30 days before expiry.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    // Excluding Vietnamese courts (`to the exclusion of`) must NOT count as a safeguard
    assert.ok(
      evaluatePlaybook(
        "The Singapore courts have exclusive jurisdiction to the exclusion of the courts of Vietnam.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "gov-law-foreign-mandatory-vn-override")
    );
    // Uncapped periodic penalties (`for each full week`, `a day`, long `/ngày` sub-clause)
    for (const uncappedPeriodic of [
      "Liquidated damages of 1% of the contract value for each full week of delay.",
      "A penalty of 1% a day applies to late delivery.",
      "Phạt vi phạm 0,5% tổng giá trị phần nghĩa vụ hợp đồng bị chậm thực hiện/ngày.",
    ]) {
      assert.ok(
        evaluatePlaybook(uncappedPeriodic, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        `Expected uncapped periodic penalty trigger for: ${uncappedPeriodic}`
      );
    }
    // `chậm nhất` ("at the latest") must NOT trigger false periodic penalty, and aggregate cap clears periodic rate past flat penalty
    assert.equal(
      evaluatePlaybook(
        "Khách hàng thanh toán phí mỗi tháng chậm nhất vào ngày 05, nếu quá hạn bị phạt vi phạm 5%.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Phạt chậm giao hàng 0,05%/ngày. Phạt vi phạm nghĩa vụ bảo hành 5%. Tổng mức phạt không vượt quá 8%.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    // Passive / interposed-owner cross-border transfer wording must trigger TIA, while outright bans must pass
    for (const transferRisk of [
      "Personal data will be transferred outside Vietnam to Singapore.",
      "Bên B được chuyển dữ liệu cá nhân của khách hàng ra nước ngoài để lưu trữ.",
    ]) {
      assert.ok(
        evaluatePlaybook(transferRisk, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        `Expected TIA trigger for: ${transferRisk}`
      );
    }
    for (const transferBan of [
      "No cross-border transfer of personal data is permitted.",
      "Vendor shall not use an offshore server.",
      "Vendor will not transfer personal data outside Vietnam.",
      "Bên B không chuyển dữ liệu cá nhân ra nước ngoài.",
    ]) {
      assert.equal(
        evaluatePlaybook(transferBan, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        false,
        `Expected outright transfer ban to pass: ${transferBan}`
      );
    }
    // Permissive `no restriction/limit on ...` must NOT be treated as transfer absence
    for (const permissiveTransfer of [
      "There is no restriction on cross-border transfer of personal data.",
      "There is no limit on offshore server hosting of personal data.",
    ]) {
      assert.ok(
        evaluatePlaybook(permissiveTransfer, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        `Expected permissive transfer wording to trigger TIA: ${permissiveTransfer}`
      );
    }
    // Non-contiguous unlimited liability wording (standalone + mixed-party in both orders)
    for (const nonContigUnlim of [
      "Vendor's liability under this Agreement shall be unlimited.",
      "Trách nhiệm của Nhà cung cấp là không giới hạn.",
      "Customer's total liability shall not exceed the fees paid, but Vendor's liability under this Agreement shall be unlimited.",
      "Vendor's liability under this Agreement shall be unlimited, while Customer's total liability shall not exceed the fees paid.",
      "Tổng trách nhiệm bồi thường không vượt quá phí dịch vụ của Khách hàng, nhưng trách nhiệm của Nhà cung cấp là không giới hạn.",
      "Trách nhiệm của Nhà cung cấp là không giới hạn, còn tổng trách nhiệm bồi thường không vượt quá phí dịch vụ của Khách hàng.",
    ]) {
      assert.ok(
        evaluatePlaybook(nonContigUnlim, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        `Expected non-contiguous unlimited liability trigger: ${nonContigUnlim}`
      );
    }
    // Ordinary payment percentage after a compliant 5% penalty must NOT be flagged as >8% penalty
    assert.equal(
      evaluatePlaybook(
        "The penalty is 5% of the contract value and 50% of the contract value is payable on signing.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    // Renewal term length (`for successive 30 days periods`, `for successive periods of 30 days`) must NOT count as a 30-day notice period,
    // while valid `non-renewal 60 days prior to expiry` without `at least` must pass
    for (const silentRenewal of [
      "This Agreement automatically renews for successive 30 days periods unless terminated by written notice.",
      "This Agreement automatically renews for successive periods of 30 days unless terminated by written notice.",
    ]) {
      assert.ok(
        evaluatePlaybook(silentRenewal, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        `Expected silent renewal trigger: ${silentRenewal}`
      );
    }
    assert.equal(
      evaluatePlaybook(
        "This Agreement automatically renews unless either party gives written notice of non-renewal 60 days prior to expiry.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    // Vietnamese `nợ` ("debt") must NOT fold to English "no", and `không phải` describing breach must NOT suppress penalty
    for (const vnPenalty of [
      "Bên B chậm trả nợ bị phạt 20% giá trị hợp đồng.",
      "Bên B chậm trả nợ chịu phạt 20% giá trị hợp đồng.",
      "Bên B giao hàng không phải chính hãng bị phạt 20%.",
    ]) {
      assert.ok(
        evaluatePlaybook(vnPenalty, presetPlaybook, {
          lang: "vi",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        `Expected >8% penalty trigger for: ${vnPenalty}`
      );
    }
    // `không cần` and `not obliged` waive safeguards and MUST trigger findings
    assert.ok(
      evaluatePlaybook(
        "Bên Tiếp Nhận không cần hoàn trả hoặc tiêu hủy Thông tin mật sau khi chấm dứt Hợp đồng.",
        presetPlaybook,
        { lang: "vi", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return")
    );
    assert.ok(
      evaluatePlaybook(
        "Bên B được chuyển dữ liệu cá nhân ra nước ngoài mà không cần lập hồ sơ đánh giá tác động chuyển dữ liệu.",
        presetPlaybook,
        { lang: "vi", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia")
    );
    assert.ok(
      evaluatePlaybook(
        "Receiving Party shall not be obliged to return or destroy Confidential Information upon termination.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return")
    );
    assert.ok(
      evaluatePlaybook(
        "Vendor transfers personal data outside Vietnam and is not obliged to prepare a transfer impact assessment.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia")
    );
    // Split SaaS rules: `shall not auto-renew` must NOT suppress unilateral pricing modification
    assert.ok(
      evaluatePlaybook(
        "Provider may unilaterally modify pricing and this Agreement shall not auto-renew.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unilateral-terms-modification")
    );
    assert.ok(
      evaluatePlaybook(
        "Nhà cung cấp được đơn phương thay đổi giá và Hợp đồng không tự động gia hạn.",
        presetPlaybook,
        { lang: "vi", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unilateral-terms-modification")
    );
    // `thi công` must NOT be misread as `thì` in CONDITION_RESULT_RE
    assert.ok(
      evaluatePlaybook(
        "Bên B phải trả 12% giá trị phần thi công bị chậm làm tiền phạt vi phạm.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    // `The maximum penalty is 8%` caps a preceding accruing penalty rate (both next-sentence and same-sentence)
    assert.equal(
      evaluatePlaybook(
        "A penalty of 0.1% per day applies. The maximum penalty is 8% of the breached obligation.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "A penalty of 0.1% per day applies, and the maximum penalty is 8% of the breached obligation.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    // Compliant lettered penalty sub-list must close when outer numbered section resumes (`1. -> a./b. -> 2.`, `(1) -> (a)/(b) -> (2)`)
    for (const nestedSchedule of [
      "1. Penalties for breach:\na. Late delivery: 5%.\nb. Late acceptance: 8%.\n2. Revenue share is 30%.",
      "1. Penalties for breach:\na. Late delivery: 5%.\nb. Late acceptance: 8%.\n2. Payment schedule:\n- Milestone 1: 40%.",
      "(1) Penalties for breach:\n(a) Late delivery: 5%.\n(b) Late acceptance: 8%.\n(2) Revenue share is 30%.",
    ]) {
      assert.equal(
        evaluatePlaybook(nestedSchedule, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        false,
        `Expected outer section to close penalty list: ${nestedSchedule}`
      );
    }
    // Unrelated 30-day fee-increase notice must NOT suppress auto-renewal; next-sentence opt-out DOES pass
    assert.ok(
      evaluatePlaybook(
        "This Agreement automatically renews for successive one-year terms and Provider may increase fees upon at least 30 days' prior written notice.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal")
    );
    assert.equal(
      evaluatePlaybook(
        "This Agreement automatically renews for one-year terms. Either party may opt out by giving written notice of non-renewal at least 30 days before expiry.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    // Passive Vietnamese transfer wording triggers TIA; passive EN/VI bans pass
    assert.ok(
      evaluatePlaybook(
        "Dữ liệu cá nhân của người dùng được chuyển ra nước ngoài để lưu trữ.",
        presetPlaybook,
        { lang: "vi", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia")
    );
    for (const passiveBan of [
      "Dữ liệu cá nhân của người dùng không được chuyển ra nước ngoài.",
      "Personal data shall not be transferred outside Vietnam.",
      "No personal data shall be transferred overseas.",
    ]) {
      assert.equal(
        evaluatePlaybook(passiveBan, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        false,
        `Expected passive transfer ban to pass: ${passiveBan}`
      );
    }
    // Digit-first parenthesized English durations (`72 (seventy-two) hours`, `30 (thirty) days`) pass
    assert.equal(
      evaluatePlaybook(
        "Processor processes personal data and shall notify Controller of any personal data breach within 72 (seventy-two) hours.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "This Agreement shall automatically renew unless either party gives written notice of non-renewal at least 30 (thirty) days before expiry.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    // Trailing modal prohibition (`must not be` / `may not be` / `will not be` sold) AFTER `transferred overseas` must still trigger TIA
    for (const trailingModal of [
      "Personal data transferred overseas must not be sold to third parties.",
      "Personal data transferred overseas may not be sold to third parties.",
      "Personal data transferred overseas will not be sold to third parties.",
    ]) {
      assert.ok(
        evaluatePlaybook(trailingModal, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        `Expected TIA trigger despite trailing modal: ${trailingModal}`
      );
    }
    // Liability carry-over must reset on `and its liability ...` / `and liability ...` / `và trách nhiệm ...`
    for (const unlimAfterExcl of [
      "Vendor shall not be liable for indirect damages, and its liability for IP infringement is unlimited.",
      "Vendor shall not be liable for indirect damages, and liability for data breach is unlimited.",
      "Bên B không chịu trách nhiệm đối với thiệt hại gián tiếp, và trách nhiệm đối với vi phạm dữ liệu là không giới hạn.",
    ]) {
      assert.ok(
        evaluatePlaybook(unlimAfterExcl, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        `Expected unlimited liability trigger: ${unlimAfterExcl}`
      );
    }
    // Breach-specific cap (`for SLA failure`) must NOT clear an unrelated uncapped accruing penalty (`for late payment`)
    assert.ok(
      evaluatePlaybook(
        "Penalty for late payment is 1% per day. The total penalty for SLA failure shall not exceed 5% of monthly fees.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    // Provider-only renewal opt-out (including when Customer is only recipient or in next sentence) must NOT count as a customer safeguard
    for (const providerOnlyRenewal of [
      "This Agreement shall automatically renew unless Provider gives written notice of non-renewal at least 30 days before expiry.",
      "This Agreement automatically renews unless Provider gives Customer 30 days' written notice of non-renewal.",
      "This Agreement automatically renews. Provider may give written notice of non-renewal at least 30 days before expiry.",
    ]) {
      assert.ok(
        evaluatePlaybook(providerOnlyRenewal, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        `Expected provider-only opt-out to still flag: ${providerOnlyRenewal}`
      );
    }
    // Conditional transfer bans (`trừ trường hợp`, `nếu chưa`) and Law 91/2025/QH15 `xuyên biên giới` wording
    for (const conditionalOrXbg of [
      "Bên B không được chuyển dữ liệu cá nhân ra nước ngoài, trừ trường hợp được Bên A đồng ý.",
      "Bên B không được chuyển dữ liệu cá nhân ra nước ngoài nếu chưa có văn bản chấp thuận của Bên A.",
      "Bên B được chuyển dữ liệu cá nhân xuyên biên giới cho công ty mẹ.",
    ]) {
      assert.ok(
        evaluatePlaybook(conditionalOrXbg, presetPlaybook, {
          lang: "vi",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        `Expected TIA trigger for: ${conditionalOrXbg}`
      );
    }
    assert.equal(
      evaluatePlaybook(
        "Bên B được chuyển dữ liệu cá nhân xuyên biên giới sau khi lập đánh giá tác động chuyển dữ liệu cá nhân xuyên biên giới.",
        presetPlaybook,
        { lang: "vi", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
      false
    );
    // Word-first parenthesized durations and calendar/business day qualifiers pass auto-renewal safeguard
    for (const qualifiedNotice of [
      "Hợp đồng tự động gia hạn trừ khi một bên gửi thông báo bằng văn bản về việc không gia hạn trước ít nhất ba mươi (30) ngày.",
      "This Agreement automatically renews unless either party gives written notice of non-renewal at least 30 calendar days before expiry.",
      "This Agreement automatically renews unless either party gives written notice of non-renewal at least 30 business days before expiry.",
    ]) {
      assert.equal(
        evaluatePlaybook(qualifiedNotice, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        false,
        `Expected qualified renewal notice to pass: ${qualifiedNotice}`
      );
    }
    // Unrelated trailing prohibition & permissive/non-ban `not be` gaps must NOT hide TIA
    for (const mustFlagTia of [
      "Personal data may be transferred overseas, but resale is prohibited.",
      "Provider shall not be restricted from transferring personal data outside Vietnam.",
      "Personal data will not be encrypted when transferred overseas.",
    ]) {
      assert.ok(
        evaluatePlaybook(mustFlagTia, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        `Expected TIA trigger for: ${mustFlagTia}`
      );
    }
    // `or if ... then 20%`, `while repeated breaches attract 20%`, and `phạt Bên B số tiền bằng 20%`
    for (const extraPenalty of [
      "A penalty of 5% of the contract value applies, or if the delay exceeds 30 days then 20%.",
      "A penalty of 5% for the first breach, while repeated breaches attract 20%.",
      "Bên A có quyền phạt Bên B số tiền bằng 20% giá trị hợp đồng.",
    ]) {
      assert.ok(
        evaluatePlaybook(extraPenalty, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        `Expected >8% penalty trigger for: ${extraPenalty}`
      );
    }
    // `Neither party will be liable` and `excluding all indirect and consequential damages` pass
    for (const extraProtective of [
      "Neither party will be liable for all indirect and consequential damages.",
      "Provider's liability is limited to direct damages, excluding all indirect and consequential damages.",
    ]) {
      assert.equal(
        evaluatePlaybook(extraProtective, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        false,
        `Expected protective clause to pass: ${extraProtective}`
      );
    }
    // Next-sentence breach termination notice must NOT satisfy auto-renewal opt-out
    assert.ok(
      evaluatePlaybook(
        "This Agreement automatically renews. Either party may give notice of termination for any material breach uncured after 30 days.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal")
    );
    // NDA `return and destroy` / `trả lại hoặc tiêu hủy` + month-based renewal notice (`three (3) months`, `03 tháng`), while `successive 3 months` still flags
    assert.equal(
      evaluatePlaybook(
        "Receiving Party shall return and destroy all Confidential Information upon termination.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Bên Tiếp Nhận phải trả lại hoặc tiêu hủy toàn bộ Thông Tin Mật khi chấm dứt Hợp đồng.",
        presetPlaybook,
        { lang: "vi", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "This Agreement automatically renews unless either party gives three (3) months' prior written notice of non-renewal.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Hợp đồng tự động gia hạn trừ khi một bên gửi thông báo bằng văn bản không gia hạn trước ít nhất 03 tháng.",
        presetPlaybook,
        { lang: "vi", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    assert.ok(
      evaluatePlaybook(
        "This Agreement automatically renews for successive 3 months unless terminated by written notice.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal")
    );
    // Unrelated "no proof of loss" (`not required to prove actual loss`, `không có nghĩa vụ chứng minh thiệt hại`) must NOT suppress >8% penalty
    for (const noProofLoss of [
      "The Buyer is not required to prove actual loss to claim liquidated damages of 20% of the contract value.",
      "Bên A không có nghĩa vụ chứng minh thiệt hại khi áp dụng phạt vi phạm 20% giá trị hợp đồng.",
    ]) {
      assert.ok(
        evaluatePlaybook(noProofLoss, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        `Expected >8% penalty trigger despite no-proof-of-loss phrasing: ${noProofLoss}`
      );
    }
    // Coordinated mutual renewal opt-out (`Customer or Provider` / `Provider or Customer`) passes
    for (const coordOptOut of [
      "This Agreement automatically renews unless Customer or Provider gives written notice of non-renewal at least 30 days prior to expiry.",
      "This Agreement automatically renews unless Provider or Customer gives written notice of non-renewal at least 30 days prior to expiry.",
    ]) {
      assert.equal(
        evaluatePlaybook(coordOptOut, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        false,
        `Expected coordinated renewal opt-out to pass: ${coordOptOut}`
      );
    }
    // Protective `Neither party shall have unlimited liability` / `Neither party's liability shall be unlimited` passes
    for (const neitherUnlim of [
      "Neither party shall have unlimited liability under this Agreement.",
      "Neither party's liability shall be unlimited.",
    ]) {
      assert.equal(
        evaluatePlaybook(neitherUnlim, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        false,
        `Expected protective neither-party clause to pass: ${neitherUnlim}`
      );
    }
    // Coordinated recipients before trailing deadline (`Controller and the competent authority within 72 hours`, `Bên A và cơ quan có thẩm quyền trong vòng 72 giờ`) pass
    for (const coordBreach of [
      "Upon discovering a personal data breach, Processor shall notify Controller and the competent authority within 72 hours.",
      "Khi phát hiện vi phạm dữ liệu cá nhân, Bên B phải thông báo cho Bên A và cơ quan có thẩm quyền trong vòng 72 giờ.",
    ]) {
      assert.equal(
        evaluatePlaybook(coordBreach, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
        false,
        `Expected coordinated recipient breach notice to pass: ${coordBreach}`
      );
    }
    assert.equal(
      evaluatePlaybook(
        "This Agreement automatically renews unless either party gives written notice of non-renewal to the other party and its representative at least 30 days before expiry.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    // Outright personal-data absence (`No personal data is ...`, `No personal data will be ...`) does not trigger PDPA breach rule
    for (const noDataClause of [
      "No personal data is collected or processed under this Agreement.",
      "No personal data will be stored or processed under this Agreement.",
    ]) {
      assert.equal(
        evaluatePlaybook(noDataClause, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
        false,
        `Expected personal-data absence clause to pass: ${noDataClause}`
      );
    }
    // Renewal term length (`gia hạn thêm 6 tháng`, `renews for 6 months`) and unrelated obligations (`restore service within 24 hours`, `change prices on 30 days' notice`) must STILL flag
    for (const renewalNoNotice of [
      "Hợp đồng tự động gia hạn thêm 6 tháng trừ khi một bên có thông báo bằng văn bản chấm dứt.",
      "This Agreement automatically renews for 6 months unless Customer gives written notice.",
      "This Agreement shall automatically renew unless otherwise agreed in writing, and Provider may change prices on 30 days' notice.",
    ]) {
      assert.ok(
        evaluatePlaybook(renewalNoNotice, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        `Expected auto-renewal trigger: ${renewalNoNotice}`
      );
    }
    assert.ok(
      evaluatePlaybook(
        "Processor processes personal data and shall notify Controller of any personal data breach promptly and restore service within 24 hours.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h")
    );
    // `phạt Bên B một khoản tiền bằng 20%` (after VN tone canonicalization) triggers >8% penalty
    assert.ok(
      evaluatePlaybook(
        "Bên A có quyền phạt Bên B một khoản tiền bằng 20% giá trị hợp đồng.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    // Same-sentence breach-only termination right must NOT satisfy auto-renewal opt-out
    assert.ok(
      evaluatePlaybook(
        "This Agreement automatically renews for one-year terms unless terminated for material breach on 30 days' written notice.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal")
    );
    // Coordinated action + notify (`investigate and notify within 48 hours`, `khắc phục và thông báo trong vòng 24 giờ`) passes breach notification
    for (const actionThenNotify of [
      "Upon discovery of a personal data breach, Processor shall investigate and notify Controller within 48 hours.",
      "Khi phát hiện vi phạm dữ liệu cá nhân, Bên B phải khắc phục và thông báo cho Bên Kiểm soát trong vòng 24 giờ.",
    ]) {
      assert.equal(
        evaluatePlaybook(actionThenNotify, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
        false,
        `Expected coordinated action+notify breach clause to pass: ${actionThenNotify}`
      );
    }
    // Conditional auto-renewal opt-out (`If Customer does not provide...`, `Nếu không bên nào thông báo...`) passes
    for (const conditionalOptOut of [
      "If Customer does not provide written notice of non-renewal at least 30 days before expiry, this Agreement shall automatically renew.",
      "Nếu không bên nào thông báo bằng văn bản về việc không gia hạn trước 30 ngày, Hợp đồng tự động gia hạn.",
    ]) {
      assert.equal(
        evaluatePlaybook(conditionalOptOut, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        false,
        `Expected conditional renewal opt-out to pass: ${conditionalOptOut}`
      );
    }
    // Late-payment interest (`lãi chậm trả 10%/năm`) must NOT be flagged as >8% commercial penalty
    assert.equal(
      evaluatePlaybook(
        "Bên mua phải chịu phạt vi phạm, lãi chậm trả 10%/năm.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    // Remediate-only breach clauses (even paired with an unrelated outage notify) must STILL trigger 72h breach notification
    for (const remediateOnly of [
      "Processor shall remediate any personal data breach within 72 hours.",
      "Bên Xử lý phải khắc phục vi phạm dữ liệu cá nhân trong 72 giờ.",
      "Processor shall notify Controller of service outages within 24 hours and shall remediate any personal data breach within no more than 72 hours.",
    ]) {
      assert.ok(
        evaluatePlaybook(remediateOnly, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
        `Expected 72h breach notification trigger for remediate-only clause: ${remediateOnly}`
      );
    }
    // Injunctive-relief `seek a court order` must NOT count as NDA compelled-disclosure exclusion
    assert.ok(
      evaluatePlaybook(
        "Disclosing Party may seek a court order restraining disclosure of Confidential Information.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-missing-standard-exclusions")
    );
    // Valid return/destroy duty with `not required to be retained by law` modifier on the object must pass
    assert.equal(
      evaluatePlaybook(
        "Receiving Party shall return or destroy all Confidential Information not required to be retained by law.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"),
      false
    );
    // Disclosure prohibitions on personal data are NOT topic absence and MUST still trigger PDPA breach rule
    for (const disclosureBan of [
      "No personal data shall be disclosed to any third party.",
      "Không có dữ liệu cá nhân nào được tiết lộ cho bên thứ ba.",
    ]) {
      assert.ok(
        evaluatePlaybook(disclosureBan, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
        `Expected PDPA breach trigger on disclosure ban: ${disclosureBan}`
      );
    }
    // Penalty cap following an `if` condition (`up to a maximum of 20%` triggers; `up to a maximum of 8%` caps `0.5% per day`) + `Co., Ltd.` abbreviation
    assert.ok(
      evaluatePlaybook(
        "A penalty of 5% applies if delivery is late up to a maximum of 20% of the contract value.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    assert.equal(
      evaluatePlaybook(
        "A penalty of 0.5% per day if delivery is late up to a maximum of 8% of the contract value.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    assert.ok(
      evaluatePlaybook(
        "The penalty payable by ABC Co., Ltd. shall be 20% of the contract value.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent")
    );
    // Passive provider-only termination (`terminated by Provider`) still flags, while `terminated by either party` passes
    assert.ok(
      evaluatePlaybook(
        "This Agreement automatically renews for successive one-year terms unless terminated by Provider upon 30 days' prior written notice.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal")
    );
    assert.equal(
      evaluatePlaybook(
        "This Agreement automatically renews for successive one-year terms unless terminated by either party upon 30 days' prior written notice.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    // Sentence ending in `Co., Ltd.` followed by uppercase new sentence MUST split so Party B's cap does NOT hide Party A's unlimited liability
    assert.ok(
      evaluatePlaybook(
        "Vendor accepts unlimited liability to ABC Co., Ltd. Customer's total liability shall not exceed the fees paid.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    // `does not transfer` only exempts transfer rules, NOT PDPA breach-notification rule
    assert.ok(
      evaluatePlaybook(
        "Provider does not transfer personal data to third parties.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h")
    );
    // Word-only durations (`seventy-two hours`, `bảy mươi hai giờ`, `thirty days`, `ba mươi ngày`) pass safeguards
    for (const wordBreach of [
      "Processor processes personal data and shall notify the Controller of any personal data breach within seventy-two hours.",
      "Bên xử lý dữ liệu cá nhân phải thông báo vi phạm dữ liệu cá nhân trong vòng bảy mươi hai giờ.",
    ]) {
      assert.equal(
        evaluatePlaybook(wordBreach, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
        false,
        `Expected word-only breach deadline to pass: ${wordBreach}`
      );
    }
    for (const wordRenewal of [
      "This Agreement automatically renews unless either party gives written notice of non-renewal at least thirty days prior to expiry.",
      "Hợp đồng tự động gia hạn trừ khi một bên gửi thông báo bằng văn bản về việc không gia hạn trước ít nhất ba mươi ngày.",
    ]) {
      assert.equal(
        evaluatePlaybook(wordRenewal, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        false,
        `Expected word-only renewal notice to pass: ${wordRenewal}`
      );
    }
    // Explicit gross-up refusals (`no tax gross-up`, `not be entitled to any gross-up`) must NOT trigger FCT gross-up risk
    for (const grossUpRefusal of [
      "There shall be no tax gross-up.",
      "Vendor shall not be entitled to any gross-up.",
    ]) {
      assert.equal(
        evaluatePlaybook(grossUpRefusal, presetPlaybook, {
          lang: "en",
          categories: ["fct_tax"],
        }).findings.some((f) => f.ruleId === "fct-gross-up-net-of-tax"),
        false,
        `Expected gross-up refusal to pass: ${grossUpRefusal}`
      );
    }
    // Recurring monthly cap (`up to 5% per month`, `tối đa 5%/tháng`, `một tháng`, `mỗi một ngày`, `each one (1) day`) MUST flag
    for (const recurringCap of [
      "A penalty of 1% per day of delay, up to 5% per month.",
      "Phạt chậm giao hàng 1%/ngày, tối đa 5%/tháng.",
      "Phạt vi phạm 5% một tháng.",
      "Phạt chậm giao hàng 0,5% cho mỗi một ngày chậm.",
      "Mỗi một ngày chậm giao hàng, Bên B chịu phạt 0,5%.",
      "A penalty of 0.5% for each one (1) day of delay.",
      "Phạt chậm giao hàng 0,05%/ngày, không quá 8% một tháng.",
    ]) {
      assert.ok(
        evaluatePlaybook(recurringCap, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        `Expected recurring cap/periodic penalty to flag: ${recurringCap}`
      );
    }
    // Qualified Vietnamese processing restrictions (`vượt quá phạm vi`, `trái quy định pháp luật`) are NOT topic absence
    for (const vnRestriction of [
      "Bên B không thu thập dữ liệu cá nhân vượt quá phạm vi đã thỏa thuận.",
      "Bên B không xử lý dữ liệu cá nhân trái quy định pháp luật.",
    ]) {
      assert.ok(
        evaluatePlaybook(vnRestriction, presetPlaybook, {
          lang: "vi",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
        `Expected PDPA breach trigger on qualified restriction: ${vnRestriction}`
      );
    }
    // General liability cap followed by `and its liability for data breach is unlimited` / `và trách nhiệm ... là không giới hạn` MUST flag
    for (const capThenCarveOut of [
      "Provider's total liability shall not exceed the fees paid, and its liability for data breach is unlimited.",
      "Tổng trách nhiệm bồi thường của Nhà cung cấp không vượt quá phí dịch vụ, và trách nhiệm đối với rò rỉ dữ liệu là không giới hạn.",
    ]) {
      assert.ok(
        evaluatePlaybook(capThenCarveOut, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        `Expected cap-then-carve-out unlimited liability trigger: ${capThenCarveOut}`
      );
    }
    // Valid renewal opt-out before expiry paired with `or terminates for material breach` passes
    assert.equal(
      evaluatePlaybook(
        "This Agreement shall automatically renew unless either party gives 60 days' written notice before expiry or terminates for material breach.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    // Unrelated completion percentage (`phải hoàn thành 100% khối lượng công việc`) after penalty reference must NOT flag
    assert.equal(
      evaluatePlaybook(
        "Bên B chịu phạt vi phạm theo Điều 5, và phải hoàn thành 100% khối lượng công việc.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    // Multi-clause table-like input (500 short newline-separated clauses) completes rapidly via phrase cache
    const multiClauseInput = Array.from(
      { length: 500 },
      (_, idx) => `Row ${idx + 1}: Standard service delivery item`
    ).join("\n");
    const tMultiStart = performance.now();
    evaluatePlaybook(multiClauseInput, presetPlaybook, { lang: "en" });
    const tMultiMs = performance.now() - tMultiStart;
    assert.ok(tMultiMs < 500, `Expected <500ms for 500 short clauses, got ${tMultiMs.toFixed(1)}ms`);
    // Waiving or excluding Vietnamese courts (`waive the jurisdiction of the courts of Vietnam`, `shall not be submitted to the courts of Vietnam`) MUST still flag foreign-court risk
    for (const vnCourtRejected of [
      "The parties submit to the courts of Singapore and waive the jurisdiction of the courts of Vietnam.",
      "Disputes shall not be submitted to the courts of Vietnam but to the courts of Singapore.",
    ]) {
      assert.ok(
        evaluatePlaybook(vnCourtRejected, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "gov-law-foreign-mandatory-vn-override"),
        `Expected foreign-court trigger when VN courts are waived/excluded: ${vnCourtRejected}`
      );
    }
    // `unless otherwise agreed, provided that Provider may increase fees on 30 days' notice` MUST still flag auto-renewal
    assert.ok(
      evaluatePlaybook(
        "This Agreement will automatically renew for successive terms unless otherwise agreed, provided that Provider may increase fees on 30 days' notice.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal")
    );
    // Appositive penalty label after comma (`20% ..., as a penalty`, `20% ..., coi như tiền phạt`) MUST flag >8% penalty
    for (const appositivePenalty of [
      "Vendor shall pay Customer 20% of the contract value, as a penalty for late delivery.",
      "Bên B phải trả 20% giá trị hợp đồng, coi như tiền phạt vi phạm.",
    ]) {
      assert.ok(
        evaluatePlaybook(appositivePenalty, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        `Expected appositive penalty trigger: ${appositivePenalty}`
      );
    }
    // Unrelated `users is unlimited, subject to the limitation of liability` must NOT flag unlimited liability
    assert.equal(
      evaluatePlaybook(
        "The number of authorized users is unlimited, subject to the limitation of liability in Section 9.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
      false
    );
    // Hyphenated durations (`60-day`, `24-hour`) pass notice/breach safeguards
    assert.equal(
      evaluatePlaybook(
        "This Agreement automatically renews unless either party gives 60-day written notice of non-renewal.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Processor processes personal data and shall provide 24-hour notice of any personal data breach.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
    // Comma-separated subjects between `liability`/`trách nhiệm` and `shall be unlimited`/`là không giới hạn` MUST still trigger
    for (const commaSubjectUnlim of [
      "Provider's liability for data breach, fraud or IP infringement shall be unlimited.",
      "Vendor's liability, including for indirect damages, shall be unlimited.",
      "Trách nhiệm của Bên B đối với vi phạm bảo mật, sở hữu trí tuệ là không giới hạn.",
    ]) {
      assert.ok(
        evaluatePlaybook(commaSubjectUnlim, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        `Expected unlimited liability trigger with commas in subject: ${commaSubjectUnlim}`
      );
    }
    // Foreign court exclusive jurisdiction with enforcement in Vietnam courts MUST still flag enforceability risk
    for (const vnEnforcementOnly of [
      "The courts of Singapore shall have exclusive jurisdiction and any judgment may be enforced in the courts of Vietnam.",
      "Tòa án Singapore có thẩm quyền độc quyền và bản án có thể được thi hành tại Tòa án Việt Nam.",
    ]) {
      assert.ok(
        evaluatePlaybook(vnEnforcementOnly, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "gov-law-foreign-mandatory-vn-override"),
        `Expected foreign-court trigger when VN courts only mentioned for enforcement: ${vnEnforcementOnly}`
      );
    }
    // Bare `thông báo` mirrors bare English `notice` in Vietnamese auto-renewal opt-out
    assert.equal(
      evaluatePlaybook(
        "Hợp đồng tự động gia hạn trừ khi một bên thông báo không gia hạn trước 30 ngày.",
        presetPlaybook,
        { lang: "vi", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    // Renewal term lengths (`for a further 6 months`, `gia hạn mỗi lần 06 tháng`) must NOT satisfy 30-day notice when real notice is 7 days
    for (const shortNoticeLongTerm of [
      "This Agreement shall automatically renew for a further 6 months unless either party gives written notice 7 days before expiry.",
      "Hợp đồng tự động gia hạn mỗi lần 06 tháng trừ khi một bên thông báo bằng văn bản trước 07 ngày.",
    ]) {
      assert.ok(
        evaluatePlaybook(shortNoticeLongTerm, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        `Expected short notice with long renewal term to flag: ${shortNoticeLongTerm}`
      );
    }
    // Non-contiguous NDA return/destroy safeguard passes when affirmative and flags when negated
    assert.equal(
      evaluatePlaybook(
        "Receiving Party shall return all Confidential Information or destroy it upon termination.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"),
      false
    );
    assert.ok(
      evaluatePlaybook(
        "Receiving Party shall not be required to return Confidential Information or destroy it upon termination.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return")
    );
    // Escalating penalties with finite verb (`which increases to 15%`) and Vietnamese time lead-in (`sau 30 ngày tăng lên 15%`)
    for (const escalatingPenalty of [
      "A penalty of 5% of the contract value, which increases to 15% after 30 days.",
      "Phạt vi phạm 5% giá trị hợp đồng, sau 30 ngày tăng lên 15%.",
    ]) {
      assert.ok(
        evaluatePlaybook(escalatingPenalty, presetPlaybook, {
          lang: "en",
          categories: ["governing_law_arbitration"],
        }).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
        `Expected escalating penalty >8% trigger: ${escalatingPenalty}`
      );
    }
    // `uncapped` liability triggers, while fronted `Subject to the limitation of liability, ... users is unlimited` passes
    assert.ok(
      evaluatePlaybook(
        "Vendor's liability under this Agreement shall be uncapped.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    assert.equal(
      evaluatePlaybook(
        "Subject to the limitation of liability in Section 9, the number of authorized users is unlimited.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
      false
    );
    // Vietnamese minimums (`không dưới 30 ngày`, `không gia hạn 30 ngày`), preceding-sentence opt-out, and intermediate durations (`75 days`, `4 months`, `8 hours`, `2 days`) pass
    for (const compliantRenewal of [
      "Hợp đồng tự động gia hạn trừ khi một bên thông báo bằng văn bản từ chối gia hạn trước không dưới 30 ngày.",
      "Hợp đồng tự động gia hạn trừ khi một bên thông báo bằng văn bản không gia hạn 30 ngày trước ngày hết hạn.",
      "Either party may give written notice of non-renewal at least 30 days before expiry. Otherwise, this Agreement automatically renews.",
      "This Agreement automatically renews unless either party gives written notice of non-renewal at least 75 days before expiry.",
      "This Agreement automatically renews unless either party gives written notice of non-renewal at least 4 months before expiry.",
    ]) {
      assert.equal(
        evaluatePlaybook(compliantRenewal, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        false,
        `Expected compliant renewal opt-out to pass: ${compliantRenewal}`
      );
    }
    for (const compliantBreach of [
      "Processor processes personal data and shall notify Controller of any personal data breach within 8 hours.",
      "Processor processes personal data and shall notify Controller of any personal data breach within 2 days.",
      "Processor shall contain any personal data breach and shall notify Controller within 72 hours.",
    ]) {
      assert.equal(
        evaluatePlaybook(compliantBreach, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
        false,
        `Expected compliant breach notice to pass: ${compliantBreach}`
      );
    }
    // Renewal cycle lengths (`every 3 months`, `theo chu kỳ 1 tháng`, `với thời hạn 6 tháng`) must NOT count as opt-out notice periods
    for (const cycleOnlyRenewal of [
      "This Agreement automatically renews every 3 months unless either party gives notice.",
      "Hợp đồng tự động gia hạn theo chu kỳ 1 tháng, trừ khi một bên thông báo chấm dứt.",
      "Hợp đồng tự động gia hạn với thời hạn 6 tháng trừ khi một bên thông báo chấm dứt.",
    ]) {
      assert.ok(
        evaluatePlaybook(cycleOnlyRenewal, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        `Expected renewal cycle without notice period to flag: ${cycleOnlyRenewal}`
      );
    }
    // Cycle length followed by real notice period + spelled-out hyphenated durations (`sixty-day`, `sixty (60)-day`) pass
    for (const validCycleAndHyphen of [
      "This Agreement automatically renews every 3 months unless either party gives written notice of non-renewal at least 30 days before expiry.",
      "This Agreement automatically renews unless either party gives sixty-day written notice of non-renewal.",
      "This Agreement automatically renews unless either party gives sixty (60)-day written notice of non-renewal.",
    ]) {
      assert.equal(
        evaluatePlaybook(validCycleAndHyphen, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        false,
        `Expected valid renewal opt-out to pass: ${validCycleAndHyphen}`
      );
    }
    // Non-contiguous `return ... and destroy` NDA safeguard passes; SLA `disclaims any uptime commitment` triggers missing SLA
    assert.equal(
      evaluatePlaybook(
        "Receiving Party shall return all Confidential Information and destroy all electronic copies.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"),
      false
    );
    assert.ok(
      evaluatePlaybook(
        "This SaaS is provided as is and Provider disclaims any uptime commitment.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-missing-sla-remedies")
    );
    // Explicit trailing safeguard refusals (`will not be prepared`, `is not supported`, `are not available`, `sẽ không được lập`) MUST still flag
    assert.ok(
      evaluatePlaybook(
        "Provider may transfer personal data outside Vietnam. A transfer impact assessment will not be prepared.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia")
    );
    assert.ok(
      evaluatePlaybook(
        "Bên B chuyển dữ liệu cá nhân ra nước ngoài. Hồ sơ đánh giá tác động chuyển dữ liệu sẽ không được lập.",
        presetPlaybook,
        { lang: "vi", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia")
    );
    assert.ok(
      evaluatePlaybook(
        "SaaS subscription services: Data export is not supported after termination.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-missing-data-export")
    );
    assert.ok(
      evaluatePlaybook(
        "SaaS subscription services: Service credits are not available.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-missing-sla-remedies")
    );
    // Additional unlimited liability variants (`không bị giới hạn`, `không giới hạn`, `shall not be limited`)
    for (const extraUnlim of [
      "Trách nhiệm bồi thường của Bên B không bị giới hạn.",
      "Trách nhiệm của Bên B không giới hạn.",
      "Provider's liability shall not be limited.",
    ]) {
      assert.ok(
        evaluatePlaybook(extraUnlim, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        `Expected unlimited liability trigger: ${extraUnlim}`
      );
    }
    // Passive NDA `returned or destroyed` and stricter 4-hour breach notification pass
    assert.equal(
      evaluatePlaybook(
        "All Confidential Information shall be returned or destroyed upon termination.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Processor processes personal data and shall notify Controller of any personal data breach within 4 hours.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
    // Auto-renewal variants (`automatically extended`, `automatically be renewed`, `tự động được gia hạn`) trigger
    for (const renewVar of [
      "This Agreement shall be automatically extended for successive one-year terms.",
      "This Agreement shall automatically be renewed for successive one-year terms.",
      "Hợp đồng tự động được gia hạn thêm một năm.",
    ]) {
      assert.ok(
        evaluatePlaybook(renewVar, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        `Expected auto-renewal trigger: ${renewVar}`
      );
    }
    // Business-day/business-hour breach deadlines (`three (3) business days`, `3 ngày làm việc`, `72 business hours`) MUST NOT satisfy 72-hour calendar statutory deadline
    for (const businessDayBreach of [
      "Processor processes personal data and shall notify Controller of any personal data breach within three (3) business days.",
      "Bên xử lý dữ liệu cá nhân phải thông báo vi phạm dữ liệu cá nhân trong vòng 3 ngày làm việc.",
      "Processor processes personal data and shall notify Controller of any personal data breach within 72 business hours.",
    ]) {
      assert.ok(
        evaluatePlaybook(businessDayBreach, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
        `Expected business-day breach deadline to still flag: ${businessDayBreach}`
      );
    }
    // Ordinary SaaS usage wording (`số lượng người dùng không giới hạn`, `API usage is unlimited`) must NOT trigger unlimited liability
    for (const saasUsageUnlim of [
      "Nhà cung cấp có trách nhiệm cung cấp dịch vụ với số lượng người dùng không giới hạn.",
      "Provider's liability is limited to 12 months' fees, and API usage is unlimited.",
    ]) {
      assert.equal(
        evaluatePlaybook(saasUsageUnlim, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        false,
        `Expected ordinary SaaS usage wording to pass: ${saasUsageUnlim}`
      );
    }
    // Colon penalty heading followed by payment milestone (`thanh toán 30% còn lại khi nghiệm thu`) must NOT flag 30% as penalty
    assert.equal(
      evaluatePlaybook(
        "Phạt vi phạm: Bên vi phạm chịu phạt 8% giá trị phần nghĩa vụ bị vi phạm, thanh toán 30% còn lại khi nghiệm thu.",
        presetPlaybook,
        { lang: "vi", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    // Unrelated `publicly available status page` in another clause must NOT satisfy NDA exclusions,
    // while multi-item NDA exclusion lists (newline & single-paragraph) DO carry lead-in context
    assert.ok(
      evaluatePlaybook(
        "Receiving Party shall keep Confidential Information strictly confidential. Provider maintains a publicly available status page.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-missing-standard-exclusions")
    );
    for (const multiItemNda of [
      "Confidential Information does not include information that:\n(a) was lawfully known to Receiving Party before disclosure;\n(b) is or becomes publicly available;\n(c) is independently developed.",
      "Confidential Information does not include information that: (a) was lawfully known to Receiving Party before disclosure; (b) is or becomes publicly available; (c) is independently developed.",
    ]) {
      assert.equal(
        evaluatePlaybook(multiItemNda, presetPlaybook, {
          lang: "en",
          categories: ["nda"],
        }).findings.some((f) => f.ruleId === "nda-missing-standard-exclusions"),
        false,
        `Expected multi-item NDA carve-out list to pass: ${multiItemNda}`
      );
    }
    // Vietnamese enumerative `bao gồm và không giới hạn ở` must NOT trigger unlimited liability
    for (const vnEnumClause of [
      "Bên B chịu trách nhiệm bồi thường thiệt hại trực tiếp, bao gồm và không giới hạn ở chi phí sửa chữa.",
      "Bên B có trách nhiệm hoàn thành các công việc bao gồm và không giới hạn ở thiết kế.",
    ]) {
      assert.equal(
        evaluatePlaybook(vnEnumClause, presetPlaybook, {
          lang: "vi",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        false,
        `Expected enumerative bao-gồm-và-không-giới-hạn to pass: ${vnEnumClause}`
      );
    }
    // Next-sentence Vietnamese opt-out `Nếu không muốn gia hạn` passes auto-renewal
    assert.equal(
      evaluatePlaybook(
        "Hợp đồng tự động gia hạn. Nếu không muốn gia hạn, một bên phải thông báo bằng văn bản trước ít nhất 30 ngày.",
        presetPlaybook,
        { lang: "vi", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    // Disclaimed SLA warranty (`does not warrant or guarantee any specific uptime`) MUST trigger missing SLA
    assert.ok(
      evaluatePlaybook(
        "This SaaS is provided as is. Provider does not warrant or guarantee any specific uptime.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-missing-sla-remedies")
    );
    // Unrelated invoice deadline (`pay invoices within 30 days of notice unless disputed`) must NOT satisfy auto-renewal opt-out
    assert.ok(
      evaluatePlaybook(
        "This Agreement automatically renews each year and Customer shall pay invoices within 30 days of notice unless disputed.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal")
    );
    // Compliant breach deadlines with `period of 72 hours`, `72-hour period`, `breach of personal data`, and `72h` shorthand pass
    for (const extraCompliantBreach of [
      "Processor processes personal data and shall notify Controller of any personal data breach within a period of 72 hours.",
      "Processor processes personal data and shall notify Controller of any personal data breach within a 72-hour period.",
      "Processor processes personal data and shall notify Controller of any breach of personal data within 24 hours.",
      "Bên xử lý dữ liệu cá nhân phải thông báo vi phạm dữ liệu cá nhân trong vòng 72h.",
    ]) {
      assert.equal(
        evaluatePlaybook(extraCompliantBreach, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
        false,
        `Expected compliant breach clause to pass: ${extraCompliantBreach}`
      );
    }
    // Unlimited technical support (`hỗ trợ kỹ thuật không giới hạn số lần yêu cầu`) must NOT trigger unlimited liability
    assert.equal(
      evaluatePlaybook(
        "Nhà cung cấp có trách nhiệm hỗ trợ kỹ thuật không giới hạn số lần yêu cầu.",
        presetPlaybook,
        { lang: "vi", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
      false
    );
    // Comma-separated unrelated 24h restore deadline after 30-day breach notice MUST still flag PDPA breach rule
    for (const commaUnrelatedBreach of [
      "Processor processes personal data and shall notify Controller of any personal data breach within 30 days, restore service within 24 hours.",
      "Bên xử lý dữ liệu cá nhân thông báo vi phạm dữ liệu trong 30 ngày, khắc phục sự cố trong 24 giờ.",
    ]) {
      assert.ok(
        evaluatePlaybook(commaUnrelatedBreach, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
        `Expected comma-separated 30-day breach notice to still flag: ${commaUnrelatedBreach}`
      );
    }
    // Inflected auto-renewal triggers with bare `unless` + 60 days' written notice pass
    for (const inflectedBareUnless of [
      "This Agreement automatically renews for successive one-year terms unless either party gives at least 60 days' written notice.",
      "This Agreement shall automatically be renewed unless either party gives at least 60 days' written notice.",
      "This Agreement automatically extends unless either party gives at least 60 days' written notice.",
    ]) {
      assert.equal(
        evaluatePlaybook(inflectedBareUnless, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        false,
        `Expected inflected auto-renewal with bare unless + 60 days' notice to pass: ${inflectedBareUnless}`
      );
    }
    // Unrelated `and invoices are payable within 30 days` must NOT satisfy auto-renewal opt-out
    assert.ok(
      evaluatePlaybook(
        "This Agreement shall automatically renew annually unless Customer gives written notice, and invoices are payable within 30 days.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal")
    );
    // Relative clause `Confidential Information that is not required to be retained by law` must NOT negate NDA return/destroy
    assert.equal(
      evaluatePlaybook(
        "Receiving Party shall return or destroy Confidential Information that is not required to be retained by law.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return"),
      false
    );
    // Liability complements mentioning `user accounts` or `truy cập trái phép` MUST still trigger unlimited liability
    for (const liabilityWithAccessWord of [
      "Customer's liability for unauthorized access to user accounts shall be unlimited.",
      "Trách nhiệm bồi thường của Bên B đối với việc truy cập trái phép là không giới hạn.",
    ]) {
      assert.ok(
        evaluatePlaybook(liabilityWithAccessWord, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        `Expected unlimited liability trigger: ${liabilityWithAccessWord}`
      );
    }
    // `renewed automatically`, `extends automatically`, `gia hạn tự động` trigger auto-renewal
    for (const postVerbRenewal of [
      "This Agreement shall be renewed automatically for successive one-year terms.",
      "This Agreement extends automatically for successive one-year terms.",
      "Hợp đồng được gia hạn tự động thêm một năm.",
    ]) {
      assert.ok(
        evaluatePlaybook(postVerbRenewal, presetPlaybook, {
          lang: "en",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        `Expected auto-renewal trigger: ${postVerbRenewal}`
      );
    }
    // `5% of the monthly service fee` is a flat 5% penalty (NOT recurring)
    assert.equal(
      evaluatePlaybook(
        "A penalty of 5% of the monthly service fee shall apply.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    // `waives any and all moral rights`, reordered `worldwide, perpetual, irrevocable license`, and favorable `data export is not subject to additional fees`
    assert.ok(
      evaluatePlaybook(
        "Contractor irrevocably waives any and all moral rights in the Deliverables.",
        presetPlaybook,
        { lang: "en", categories: ["ip_ownership"] }
      ).findings.some((f) => f.ruleId === "ip-moral-rights-waiver-unenforceable")
    );
    assert.ok(
      evaluatePlaybook(
        "Licensor grants Licensee a worldwide, perpetual, irrevocable license to the software.",
        presetPlaybook,
        { lang: "en", categories: ["cross_border_licensing"] }
      ).findings.some((f) => f.ruleId === "cross-border-broad-sublicense-territory")
    );
    assert.equal(
      evaluatePlaybook(
        "SaaS subscription services: Customer data export is not subject to additional fees.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-missing-data-export"),
      false
    );
    // Fronted transfer exceptions (`Without Customer's prior written consent, ...`, `Trừ khi có sự đồng ý..., Bên B không được chuyển...`) MUST still trigger TIA
    for (const frontedExceptionTransfer of [
      "Without Customer's prior written consent, Provider shall not transfer personal data outside Vietnam.",
      "Trừ khi có sự đồng ý của Khách hàng, Bên B không được chuyển dữ liệu cá nhân ra nước ngoài.",
    ]) {
      assert.ok(
        evaluatePlaybook(frontedExceptionTransfer, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        `Expected TIA trigger on fronted transfer exception: ${frontedExceptionTransfer}`
      );
    }
    // Software-only destruction (`destroy all copies of the Software`) must NOT satisfy NDA confidential-info return/destroy safeguard
    assert.ok(
      evaluatePlaybook(
        "Each party shall protect Confidential Information. Upon termination, Licensee shall destroy all copies of the Software.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return")
    );
    // Enumerative `bao gồm nhưng không giới hạn trách nhiệm` must NOT trigger unlimited liability
    assert.equal(
      evaluatePlaybook(
        "Nghĩa vụ của Bên B bao gồm nhưng không giới hạn trách nhiệm bảo mật thông tin.",
        presetPlaybook,
        { lang: "vi", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
      false
    );
    // `Security Incident affecting Personal Data within 24 hours` passes 72h breach notification
    assert.equal(
      evaluatePlaybook(
        "Processor shall notify Controller of any Security Incident affecting Personal Data within 24 hours.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
    // `Notwithstanding the limitation of liability..., liability for data breaches shall be unlimited` MUST still trigger
    assert.ok(
      evaluatePlaybook(
        "Notwithstanding the limitation of liability in Section 9, liability for data breaches shall be unlimited.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    // Vietnamese conditional renewal opt-outs (`không gửi thông báo`, `không có thông báo`) pass auto-renewal
    for (const vnCondOptOut of [
      "Hợp đồng tự động gia hạn thêm 12 tháng nếu Bên A không gửi thông báo từ chối gia hạn bằng văn bản trước ít nhất 30 ngày so với ngày hết hạn.",
      "Hợp đồng tự động gia hạn thêm 12 tháng nếu không có thông báo bằng văn bản về việc không gia hạn trước ít nhất 30 ngày.",
    ]) {
      assert.equal(
        evaluatePlaybook(vnCondOptOut, presetPlaybook, {
          lang: "vi",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-auto-renewal"),
        false,
        `Expected Vietnamese conditional renewal opt-out to pass: ${vnCondOptOut}`
      );
    }
    // Zero-padded English durations (`03 days`) pass breach notification
    assert.equal(
      evaluatePlaybook(
        "Processor processes personal data and shall notify Controller of any personal data breach within 03 days.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
    // Bare section headings before compliant bodies must NOT false-trigger risk_pattern rules
    assert.equal(
      evaluatePlaybook(
        "7. Liquidated Damages\nTotal liquidated damages shall not exceed 8%.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "commercial-penalty-cap-8-percent"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "3. Auto-Renewal\nThis Agreement automatically renews unless either party gives 30 days' written notice.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal"),
      false
    );
    // Earlier `có trách nhiệm bảo mật` must NOT hide a later `trách nhiệm bồi thường ... là không giới hạn`
    assert.ok(
      evaluatePlaybook(
        "Nhà cung cấp có trách nhiệm bảo mật dữ liệu, trách nhiệm bồi thường của Nhà cung cấp là không giới hạn.",
        presetPlaybook,
        { lang: "vi", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-unlimited-liability")
    );
    // Non-data payment/royalty/goods transfers abroad must NOT trigger PDPA TIA
    for (const nonDataTransfer of [
      "License fees shall be transferred abroad to Licensor's bank account.",
      "Royalties shall be transferred outside Vietnam upon invoice receipt.",
      "Physical goods shall be transferred overseas by air freight.",
    ]) {
      assert.equal(
        evaluatePlaybook(nonDataTransfer, presetPlaybook, {
          lang: "en",
          categories: ["pdpa"],
        }).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
        false,
        `Expected non-data transfer not to trigger TIA: ${nonDataTransfer}`
      );
    }
    // Reserving Background IP via `does not assign its Background IP` / `không chuyển nhượng quyền sở hữu trí tuệ có sẵn` passes IP rule
    for (const bgReserve of [
      "Customer owns all source code in the Deliverables; Provider does not assign its Background IP.",
      "Khách hàng sở hữu toàn bộ mã nguồn; Bên B không chuyển nhượng quyền sở hữu trí tuệ có sẵn.",
    ]) {
      assert.equal(
        evaluatePlaybook(bgReserve, presetPlaybook, {
          lang: "en",
          categories: ["ip_ownership"],
        }).findings.some((f) => f.ruleId === "ip-background-foreground-blur"),
        false,
        `Expected Background IP reservation to pass: ${bgReserve}`
      );
    }
    // Truncated input with 0 findings reports INCOMPLETE (not CLEAR)
    const truncatedEmpty = evaluatePlaybook("Standard neutral clause. ".repeat(1000), presetPlaybook, {
      lang: "en",
    });
    assert.equal(truncatedEmpty.truncated, true);
    assert.equal(truncatedEmpty.summary.overallRisk, "INCOMPLETE");
    assert.ok(formatPlaybookRedlineComment(truncatedEmpty, { lang: "en" }).includes("INCOMPLETE"));
    // Unicode boundary for `và không quá 24 giờ` must NOT split breach term from deadline
    assert.equal(
      evaluatePlaybook(
        "Bên Xử lý phải thông báo vi phạm dữ liệu cá nhân ngay lập tức và không quá 24 giờ.",
        presetPlaybook,
        { lang: "vi", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
    // Unrelated 24h outage deadline must NOT satisfy 72h data-breach safeguard
    assert.ok(
      evaluatePlaybook(
        "Processor processes personal data and shall notify Controller of service outages within 24 hours and of any personal data breach within 30 days.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h")
    );
    // Plural `tax receipts` satisfies FCT certificate safeguard
    assert.equal(
      evaluatePlaybook(
        "Buyer shall withhold withholding tax and provide official tax receipts.",
        presetPlaybook,
        { lang: "en", categories: ["fct_tax"] }
      ).findings.some((f) => f.ruleId === "fct-missing-tax-allocation-certificate"),
      false
    );
    // Centered excerpt preserves Vietnamese decimal comma (`12,5%`) in long clauses (>320 chars)
    const longCommaClause = `${"Các bên cam kết tuân thủ quy trình nghiệm thu và bàn giao sản phẩm đúng tiến độ. ".repeat(5)}Bên vi phạm chịu phạt vi phạm 12,5% giá trị hợp đồng.`;
    const commaRes = evaluatePlaybook(longCommaClause, presetPlaybook, {
      lang: "vi",
      categories: ["governing_law_arbitration"],
    });
    const commaFinding = commaRes.findings.find(
      (f) => f.ruleId === "commercial-penalty-cap-8-percent"
    );
    assert.ok(commaFinding);
    assert.ok(commaFinding.matchedExcerpt.includes("12,5%"));
    assert.equal(
      evaluatePlaybook(
        "Bên B không được chuyển dữ liệu cá nhân ra nước ngoài nếu không có hồ sơ đánh giá tác động chuyển dữ liệu.",
        presetPlaybook,
        { lang: "vi", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Bên B không được chuyển dữ liệu cá nhân ra nước ngoài khi chưa có hồ sơ đánh giá tác động chuyển dữ liệu.",
        presetPlaybook,
        { lang: "vi", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
      false
    );

    // NDA prohibitions must NOT pass exclusions rule
    assert.ok(
      evaluatePlaybook(
        "Receiving Party shall not make Confidential Information publicly available.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-missing-standard-exclusions")
    );
    assert.ok(
      evaluatePlaybook(
        "Receiving Party shall not release Confidential Information into the public domain.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-missing-standard-exclusions")
    );

    // Valid NDA carve-outs following a prohibition (`except where compelled by law`, `ngoại trừ thông tin đã công khai`) pass
    assert.equal(
      evaluatePlaybook(
        "Receiving Party shall not disclose Confidential Information except where compelled by law or court order.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-missing-standard-exclusions"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Bên Tiếp Nhận không được tiết lộ Thông tin mật, ngoại trừ thông tin đã công khai.",
        presetPlaybook,
        { lang: "vi", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-missing-standard-exclusions"),
      false
    );

    // Transfer ban must NOT suppress non-transfer rules (NDA or 72h breach notification)
    assert.ok(
      evaluatePlaybook(
        "Receiving Party shall not transfer Confidential Information to third parties.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-perpetual-or-missing-return")
    );
    assert.ok(
      evaluatePlaybook(
        "Processor shall not transfer personal data to third parties.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h")
    );

    // Absolute ban on overseas transfer passes TIA rule; uptime disclaimer still triggers SLA rule
    assert.equal(
      evaluatePlaybook(
        "Vendor shall not transfer personal data outside Vietnam.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-cross-border-transfer-tia"),
      false
    );
    assert.ok(
      evaluatePlaybook(
        "This SaaS service is provided as is; uptime is not guaranteed.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-missing-sla-remedies")
    );

    // `unless terminated by mutual written agreement` restricts exit and MUST still trigger auto-renewal rule
    assert.ok(
      evaluatePlaybook(
        "This Agreement automatically renews unless terminated by mutual written agreement.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal")
    );
    assert.equal(
      evaluatePlaybook(
        "Bên xử lý dữ liệu cá nhân thông báo vi phạm dữ liệu trong 72 (bảy mươi hai) giờ.",
        presetPlaybook,
        { lang: "vi", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );

    // `without deduction net of all taxes` and `shall not be liable for taxes, and ... net of all taxes` MUST trigger FCT
    assert.ok(
      evaluatePlaybook(
        "All payments shall be made without deduction net of all taxes.",
        presetPlaybook,
        { lang: "en", categories: ["fct_tax"] }
      ).findings.some((f) => f.ruleId === "fct-gross-up-net-of-tax")
    );
    assert.ok(
      evaluatePlaybook(
        "Licensor shall not be liable for any Vietnamese taxes, and all fees shall be paid net of all taxes.",
        presetPlaybook,
        { lang: "en", categories: ["fct_tax"] }
      ).findings.some((f) => f.ruleId === "fct-gross-up-net-of-tax")
    );

    // Inflected auto-renewal wording (`automatically renewed`, `auto-renew`) triggers medium finding
    assert.ok(
      evaluatePlaybook(
        "This Agreement shall be automatically renewed for successive one-year terms.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal")
    );
    assert.ok(
      evaluatePlaybook(
        "This Agreement shall auto-renew for successive one-year terms.",
        presetPlaybook,
        { lang: "en", categories: ["saas"] }
      ).findings.some((f) => f.ruleId === "saas-auto-renewal")
    );

    // Prepositional safeguard negation (`not by arbitration under SIAC`) MUST still trigger foreign-court rule
    assert.ok(
      evaluatePlaybook(
        "Disputes shall be resolved by the courts of Singapore and not by arbitration under SIAC.",
        presetPlaybook,
        { lang: "en", categories: ["governing_law_arbitration"] }
      ).findings.some((f) => f.ruleId === "gov-law-foreign-mandatory-vn-override")
    );

    // Inflected moral-rights waiver (`waives all moral rights`) triggers IP rule
    assert.ok(
      evaluatePlaybook(
        "Contractor hereby irrevocably waives all moral rights.",
        presetPlaybook,
        { lang: "en", categories: ["ip_ownership"] }
      ).findings.some((f) => f.ruleId === "ip-moral-rights-waiver-unenforceable")
    );

    // Protective liability exclusions (`shall not be liable`, `neither party shall be liable`, `không chịu trách nhiệm`) must NOT trigger
    for (const protectiveClause of [
      "Vendor shall not be liable for all indirect and consequential damages.",
      "Neither party shall be liable for all indirect and consequential damages.",
      "Bên bán không chịu trách nhiệm bồi thường toàn bộ thiệt hại gián tiếp.",
      "Vendor does not accept unlimited liability.",
      "Vendor shall not assume unlimited liability.",
      "In no event shall Vendor be liable for all indirect and consequential damages.",
      "Neither party shall be liable for lost profits, loss of data, or all indirect and consequential damages.",
    ]) {
      assert.equal(
        evaluatePlaybook(protectiveClause, presetPlaybook, {
          lang: "vi",
          categories: ["saas"],
        }).findings.some((f) => f.ruleId === "saas-unlimited-liability"),
        false,
        `Protective exclusion must not trigger unlimited-liability: ${protectiveClause}`
      );
    }

    // Negation carried across `or` in NDA definition (`not generally known or publicly available`) must NOT pass exclusions rule
    assert.ok(
      evaluatePlaybook(
        "Confidential Information means information that is not generally known or publicly available.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-missing-standard-exclusions")
    );

    // Valid NDA exclusion with trailing `is excluded` passes exclusions rule
    assert.equal(
      evaluatePlaybook(
        "Confidential Information: Information that is publicly available is excluded from Confidential Information.",
        presetPlaybook,
        { lang: "en", categories: ["nda"] }
      ).findings.some((f) => f.ruleId === "nda-missing-standard-exclusions"),
      false
    );

    // Deadline phrasing (`no later than 72 hours`, `không quá 24 giờ`) is NOT negation
    assert.equal(
      evaluatePlaybook(
        "Processor processes personal data and shall notify Controller of any personal data breach no later than 72 hours after discovery.",
        presetPlaybook,
        { lang: "en", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
    assert.equal(
      evaluatePlaybook(
        "Bên xử lý dữ liệu cá nhân phải thông báo vi phạm dữ liệu cá nhân không quá 24 giờ kể từ khi phát hiện.",
        presetPlaybook,
        { lang: "vi", categories: ["pdpa"] }
      ).findings.some((f) => f.ruleId === "pdpa-breach-notification-72h"),
      false
    );
  });

  it("guarantees every preset rule's own EN and VI redline suggestion does not re-trigger that rule", () => {
    for (const rule of presetPlaybook.rules) {
      const enEval = evaluatePlaybook(rule.redline_suggestion.en, presetPlaybook, {
        lang: "en",
        categories: [rule.category],
      });
      assert.equal(
        enEval.findings.some((f) => f.ruleId === rule.id),
        false,
        `Rule ${rule.id} EN redline re-triggered itself!`
      );

      const viEval = evaluatePlaybook(rule.redline_suggestion.vi, presetPlaybook, {
        lang: "vi",
        categories: [rule.category],
      });
      assert.equal(
        viEval.findings.some((f) => f.ruleId === rule.id),
        false,
        `Rule ${rule.id} VI redline re-triggered itself!`
      );
    }
  });

  it("centers matchedExcerpt on the trigger phrase in long clauses (>320 chars)", () => {
    const padding = "This agreement sets forth general operational terms between the parties. ".repeat(6);
    const longClause = `${padding}All fees shall be paid net of all taxes without deduction.`;
    const res = evaluatePlaybook(longClause, presetPlaybook, {
      lang: "en",
      categories: ["fct_tax"],
    });
    assert.equal(res.findings.length, 1);
    assert.ok(
      res.findings[0].matchedExcerpt.includes("net of all taxes"),
      `Expected centered excerpt to include trigger phrase, got: ${res.findings[0].matchedExcerpt}`
    );
  });

  it("reports omitted findings count and truncation warning in Word review comments", () => {
    const manyTriggers = [
      "Confidential Information is secret forever.",
      "SaaS provider accepts unlimited liability and may automatically renew.",
      "Publisher launches mobile game in Vietnam with unrestricted right to sublicense.",
      "Fees are net of all taxes.",
      "Vendor transfers personal data outside Vietnam.",
      "Contractor assigns all moral rights and source code.",
      "Courts of Singapore have exclusive jurisdiction with penalty of 25%.",
    ].join("\n");
    const evalResult = evaluatePlaybook(manyTriggers, presetPlaybook, { lang: "en" });
    assert.ok(evalResult.findings.length > 5);

    const comment = formatPlaybookRedlineComment(
      { ...evalResult, truncated: true },
      { lang: "en", maxFindings: 3 }
    );
    assert.ok(comment.includes(`more finding(s) not shown`));
    assert.ok(comment.includes("truncated"));
  });

  it("supports category filtering and enforces word boundaries on short tokens like g1/saas", () => {
    const text =
      "All fees are paid net of all taxes. Personal data is processed on an offshore server. Reference fig1 and pg13.";
    const fctOnly = evaluatePlaybook(text, presetPlaybook, {
      lang: "en",
      categories: ["fct_tax"],
    });
    assert.equal(fctOnly.findings.every((f) => f.category === "fct_tax"), true);
    assert.ok(fctOnly.findings.some((f) => f.ruleId === "fct-gross-up-net-of-tax"));

    // Verify `fig1` does NOT false-match safeguard token `g1`
    const gameWithoutG1 =
      "Publisher will launch this mobile game in Vietnam per attachment fig1.";
    const gameEval = evaluatePlaybook(gameWithoutG1, presetPlaybook, {
      lang: "en",
      categories: ["cross_border_licensing"],
    });
    assert.ok(
      gameEval.findings.some((f) => f.ruleId === "game-local-licensing-compliance"),
      "fig1 must not satisfy word-bounded safeguard token g1"
    );
  });

  it("formats secret-redacted bilingual Word review comments with mandatory disclaimer", () => {
    const evalResult = evaluatePlaybook(
      "Fees are net of all taxes with secret dos_sk_live_1234567890abcdef.",
      presetPlaybook,
      { lang: "en" }
    );
    const comment = formatPlaybookRedlineComment(evalResult, { lang: "en" });
    assert.ok(comment.includes("[Luat.app] Playbook Review"));
    assert.ok(comment.includes("HIGH"));
    assert.ok(comment.includes("NOT constitute legal, tax, or professional advice"));
    assert.equal(comment.includes("dos_sk_live_1234567890abcdef"), false);
  });
});

describe("ReDoS Safety & Bounded Linear-Time Performance", () => {
  it("completes in bounded linear time on adversarial 25,000-char input and sets truncated=true", () => {
    const small = `${"confidential information ".repeat(100)}${"a".repeat(2_000)} net of all taxes`;
    const large = `${"confidential information ".repeat(400)}${"a".repeat(16_000)} net of all taxes`;

    // Warm up V8 JIT before measuring
    evaluatePlaybook(small, presetPlaybook, { lang: "en" });

    const start = performance.now();
    const result = evaluatePlaybook(large, presetPlaybook, { lang: "en" });
    const elapsedMs = performance.now() - start;

    assert.equal(result.truncated, true);
    assert.ok(
      elapsedMs < 250,
      `Expected linear-time evaluation (<250ms), took ${elapsedMs.toFixed(2)}ms`
    );

    // Adversarial semicolon-separated clauses must also run in linear time (no quadratic exclusion-context lookback)
    const manySemicolons = `${"a;".repeat(9_900)} confidential information`;
    const semiStart = performance.now();
    evaluatePlaybook(manySemicolons, presetPlaybook, { lang: "en" });
    const semiElapsedMs = performance.now() - semiStart;
    assert.ok(
      semiElapsedMs < 1500,
      `Expected linear-time evaluation on 9,900 semicolon clauses (<1500ms), took ${semiElapsedMs.toFixed(2)}ms`
    );
  });
});
