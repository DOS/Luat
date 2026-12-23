/**
 * Offline unit tests for `Code.gs` and `PlaybookEngine.gs` in `examples/google-docs-addon/`.
 * Executes both Apps Script V8 files inside a clean Node `vm` sandbox with mocked
 * Google Workspace services (`DocumentApp`, `UrlFetchApp`, `PropertiesService`, `Utilities`, `HtmlService`).
 *
 * Run: `node --test examples/google-docs-addon/test/core-and-api.test.mjs`
 *
 * @license Apache-2.0
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ADDON_ROOT = resolve(__dirname, "..");

const PLAYBOOK_SRC = readFileSync(resolve(ADDON_ROOT, "PlaybookEngine.gs"), "utf8");
const CODE_SRC = readFileSync(resolve(ADDON_ROOT, "Code.gs"), "utf8");

function createGasSandbox({
  selectedText = "",
  userProps = {},
  scriptProps = {},
  fetchHandler = null,
} = {}) {
  const userStore = new Map(Object.entries(userProps));
  const scriptStore = new Map(Object.entries(scriptProps));
  const appendedParagraphs = [];
  const fetchCalls = [];
  const menuItems = [];
  let sidebarShown = null;

  const makePropsApi = (store) => ({
    getProperty: (k) => (store.has(k) ? store.get(k) : null),
    setProperty: (k, v) => {
      store.set(k, String(v));
    },
    deleteProperty: (k) => {
      store.delete(k);
    },
  });

  const sandbox = {
    console,
    URL,
    Utilities: {
      getUuid: () => "00000000-0000-4000-8000-000000000001",
    },
    PropertiesService: {
      getUserProperties: () => makePropsApi(userStore),
      getScriptProperties: () => makePropsApi(scriptStore),
    },
    HtmlService: {
      createHtmlOutputFromFile: (fileName) => {
        const out = { fileName, title: "", width: 0 };
        out.setTitle = (t) => {
          out.title = t;
          return out;
        };
        out.setWidth = (w) => {
          out.width = w;
          return out;
        };
        return out;
      },
    },
    DocumentApp: {
      getUi: () => ({
        createAddonMenu: () => {
          const menu = {
            addItem: (label, fn) => {
              menuItems.push({ label, fn });
              return menu;
            },
            addToUi: () => menu,
          };
          return menu;
        },
        showSidebar: (htmlOut) => {
          sidebarShown = htmlOut;
        },
      }),
      getActiveDocument: () => ({
        getSelection: () =>
          selectedText
            ? {
                getRangeElements: () => [
                  {
                    isPartial: () => false,
                    getElement: () => ({
                      editAsText: () => ({ getText: () => selectedText }),
                    }),
                  },
                ],
              }
            : null,
        getCursor: () => null,
        getBody: () => ({
          appendParagraph: (text) => {
            appendedParagraphs.push(text);
          },
        }),
      }),
    },
    UrlFetchApp: {
      fetch: (url, options) => {
        fetchCalls.push({ url, options });
        if (!fetchHandler) {
          throw new Error("Unexpected network fetch in offline test: " + url);
        }
        return fetchHandler(url, options);
      },
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(PLAYBOOK_SRC, sandbox, { filename: "PlaybookEngine.gs" });
  vm.runInContext(CODE_SRC, sandbox, { filename: "Code.gs" });

  return {
    sandbox,
    fetchCalls,
    appendedParagraphs,
    menuItems,
    getSidebarShown: () => sidebarShown,
  };
}

function mockHttpResponse(status, bodyObj, headers = {}) {
  return {
    getResponseCode: () => status,
    getContentText: () => (typeof bodyObj === "string" ? bodyObj : JSON.stringify(bodyObj)),
    getAllHeaders: () => headers,
  };
}

describe("URL Allowlists & Secret Redaction", () => {
  const { sandbox } = createGasSandbox();

  it("enforces strict https://api.dos.ai/v1/law/ SSRF allowlist", () => {
    assert.equal(
      sandbox.assertAllowedApiUrl_("https://api.dos.ai/v1/law/citations/verify"),
      "https://api.dos.ai/v1/law/citations/verify"
    );
    assert.throws(() => sandbox.assertAllowedApiUrl_("http://api.dos.ai/v1/law/search"));
    assert.throws(() => sandbox.assertAllowedApiUrl_("https://attacker.example/v1/law/search"));
    assert.throws(() => sandbox.assertAllowedApiUrl_("https://api.dos.ai/v2/admin"));
    assert.throws(() => sandbox.assertAllowedApiUrl_("https://user@api.dos.ai/v1/law/search"));
    assert.throws(() => sandbox.assertAllowedApiUrl_("https://api.dos.ai:8443/v1/law/search"));
    assert.throws(() => sandbox.assertAllowedApiUrl_("https://api.dos.ai/v1/law/../internal"));
    assert.throws(() => sandbox.assertAllowedApiUrl_("https://api.dos.ai/v1/law/%2e%2e/internal"));
  });

  it("restricts DVCQG URLs strictly to https://dichvucong.gov.vn/", () => {
    assert.equal(
      sandbox.sanitizeDvcqgUrl_("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123"
    );
    assert.equal(sandbox.sanitizeDvcqgUrl_("http://dichvucong.gov.vn/test"), "");
    assert.equal(sandbox.sanitizeDvcqgUrl_("https://evil.dichvucong.gov.vn.attacker.com/"), "");
    assert.equal(sandbox.sanitizeDvcqgUrl_("https://user@dichvucong.gov.vn/"), "");
    assert.equal(sandbox.sanitizeDvcqgUrl_("javascript:alert(1)"), "");
  });

  it("redacts API keys, Bearer tokens, x-api-key, and webhook secrets", () => {
    const raw =
      "Error with Bearer dos_sk_test_secret_1234567890 and x-api-key: my_secret_val and whsec_abc1234567";
    const redacted = sandbox.redactSecrets_(raw, ["dos_sk_test_secret_1234567890"]);
    assert.ok(!redacted.includes("dos_sk_test_secret_1234567890"));
    assert.ok(!redacted.includes("whsec_abc1234567"));
    assert.ok(redacted.includes("[REDACTED]"));
  });
});

describe("Google Docs Add-on Lifecycle, Selection & Review Note Insertion", () => {
  it("builds addon menu, opens Sidebar, reads selection, and inserts secret-redacted note with disclaimer", () => {
    const { sandbox, menuItems, appendedParagraphs, getSidebarShown } = createGasSandbox({
      selectedText: "Theo Điều 10 Nghị định 123/2020/NĐ-CP và vn/nd/2020/123-nd-cp.",
      userProps: { DOS_API_KEY: "dos_sk_test_user_secret_987654" },
    });

    sandbox.onInstall({});
    assert.equal(menuItems.length, 2);
    assert.equal(menuItems[0].fn, "showDosLawSidebar");

    sandbox.showDosLawSidebar();
    assert.equal(getSidebarShown().fileName, "Sidebar");

    const sel = sandbox.getSelectedDocumentText();
    assert.equal(sel.ok, true);
    assert.match(sel.text, /123\/2020\/NĐ-CP/);

    const status = sandbox.getApiKeyStatus();
    assert.equal(status.configured, true);
    assert.equal(status.source, "user");
    assert.equal(status.masked, "dos_sk_[REDACTED]");

    const inserted = sandbox.insertReviewNoteIntoDoc(
      "Leaked key dos_sk_test_user_secret_987654 must be scrubbed.",
      "en"
    );
    assert.equal(inserted.ok, true);
    assert.ok(!inserted.insertedText.includes("dos_sk_test_user_secret_987654"));
    assert.match(inserted.insertedText, /not legal advice/i);
    assert.equal(appendedParagraphs.length, 2);
  });
});

describe("Corporate Legal Playbook Engine (Offline, Fail-Closed)", () => {
  const { sandbox } = createGasSandbox();

  it("validates embedded playbook schema and rejects malformed playbooks fail-closed", () => {
    const okCheck = sandbox.validatePlaybookSchema(sandbox.getDefaultDocsPlaybook());
    assert.equal(okCheck.ok, true);

    assert.throws(() => sandbox.evaluateDocsPlaybook("NDA text", { playbook: { schema_version: "0.0.1" } }));
  });

  it("flags risks across all 7 domains (NDA, SaaS, Game/Tech, FCT, PDPA Decree 13, IP, 8% Penalty Cap)", () => {
    const riskyContract = [
      "This Confidential Information agreement has no return clause.",
      "Vendor shall have unlimited liability for all indirect and consequential damages.",
      "This online game publishing agreement requires MG upfront before launch.",
      "All fees are net of all taxes and free and clear of any withholding.",
      "Personal data processing complies only with Decree 13/2023/ND-CP.",
      "All intellectual property rights shall vest exclusively in Customer including pre-existing tools.",
      "Bên vi phạm phải chịu phạt vi phạm 20% giá trị hợp đồng.",
    ].join("\n");

    const res = sandbox.evaluateDocsPlaybook(riskyContract, { lang: "vi" });
    assert.equal(res.summary.overallRisk, "HIGH");
    assert.equal(res.summary.matchedCount, 7);
    assert.match(res.disclaimer, /không phải tư vấn pháp lý/i);

    const ruleIds = res.findings.map((f) => f.ruleId);
    assert.ok(ruleIds.includes("nda-missing-return-destroy"));
    assert.ok(ruleIds.includes("saas-unlimited-liability"));
    assert.ok(ruleIds.includes("game-tech-licensing-g1-approval"));
    assert.ok(ruleIds.includes("fct-gross-up-tax-burden"));
    assert.ok(ruleIds.includes("pdpa-legacy-decree-13-or-missing-transfer-safeguard"));
    assert.ok(ruleIds.includes("ip-background-foreground-assignment-risk"));
    assert.ok(ruleIds.includes("commercial-penalty-exceeds-8-percent-cap"));

    const note = sandbox.formatPlaybookReviewNote(res, "vi");
    assert.match(note, /Mức rủi ro: HIGH/);
    assert.match(note, /không phải tư vấn pháp lý/i);
  });

  it("flags dynamic commercial penalties > 8% (numeric_percent_above) and splits sentences after digits", () => {
    for (const sample of [
      "Bên vi phạm phải chịu phạt vi phạm 9% giá trị phần nghĩa vụ.",
      "Mức phạt vi phạm bằng 20% giá trị hợp đồng.",
      "Mức phạt vi phạm hợp đồng là 12% tổng giá trị.",
      "Bên B chịu phạt vi phạm với mức 15% giá trị hợp đồng.",
      "Bên B chịu phạt vi phạm 50% tổng giá trị.",
      "Bên B bị phạt 20% giá trị hợp đồng nếu chậm giao hàng.",
      "Supplier shall pay a penalty of 12% of the contract value.",
      "Supplier shall pay a 20% penalty on the contract value.",
      "Bên B phải chịu 12% tiền phạt nếu giao hàng chậm.",
      "Bên B phải chịu phạt vi phạm nếu giao hàng chậm quá ba mươi ngày kể từ ngày hết hạn giao hàng theo Hợp đồng này với mức 20%.",
      "Mức phạt vi phạm (không bao gồm bồi thường thiệt hại) là 20% giá trị hợp đồng.",
      "Bên B chịu phạt vi phạm 50% tổng giá trị.".normalize("NFD"),
      "Customer may claim liquidated damages of 12% of the order value.",
    ]) {
      const r = sandbox.evaluateDocsPlaybook(sample, { lang: "vi" });
      assert.equal(r.summary.overallRisk, "HIGH", `Expected HIGH for: ${sample}`);
      assert.ok(r.findings.some((f) => f.ruleId === "commercial-penalty-exceeds-8-percent-cap"));
    }

    // Late-payment interest & coordinated payment percentage must NOT false-positive as a commercial penalty
    for (const compliantSample of [
      "Phạt vi phạm 8% và lãi chậm trả 10%/năm theo quy định.",
      "Phạt vi phạm 8% giá trị nghĩa vụ và Bên A thanh toán 50% giá trị còn lại.",
    ]) {
      const compRes = sandbox.evaluateDocsPlaybook(compliantSample, { lang: "vi" });
      assert.equal(compRes.summary.overallRisk, "CLEAR", `Expected CLEAR for: ${compliantSample}`);
    }

    // Bare "Background IP" inside an overly broad IP assignment must NOT suppress the IP finding
    const ipSweep = sandbox.evaluateDocsPlaybook(
      "All intellectual property rights shall vest exclusively in Customer, including Background IP.",
      { lang: "en" }
    );
    assert.ok(ipSweep.findings.some((f) => f.ruleId === "ip-background-foreground-assignment-risk"));

    // Compliant 8% penalty paired with 100% actual damages must NOT false-positive
    const compliantPenalty = sandbox.evaluateDocsPlaybook(
      "Phạt vi phạm 8% giá trị phần nghĩa vụ bị vi phạm và bồi thường 100% thiệt hại thực tế.",
      { lang: "vi" }
    );
    assert.equal(compliantPenalty.summary.overallRisk, "CLEAR");

    // Negated safeguard phrases must NOT clear missing_safeguard rules (EN & VI, including without / không cần)
    for (const negatedSample of [
      "Receiving Party is not required to return or destroy Confidential Information.",
      "Receiving Party shall not be required to return or destroy Confidential Information.",
      "Bên Tiếp Nhận không cần hoàn trả hoặc tiêu hủy thông tin mật khi chấm dứt.",
      "Bên Tiếp Nhận không có nghĩa vụ phải hoàn trả hoặc tiêu hủy thông tin mật khi chấm dứt.",
      "Bên Tiếp Nhận không bắt buộc phải hoàn trả hoặc tiêu hủy thông tin mật.",
      "Bên Tiếp Nhận không có trách nhiệm hoàn trả hoặc tiêu hủy thông tin mật.",
    ]) {
      const negRes = sandbox.evaluateDocsPlaybook(negatedSample, { lang: "vi" });
      assert.ok(
        negRes.findings.some((f) => f.ruleId === "nda-missing-return-destroy"),
        `Expected NDA finding for negated clause: ${negatedSample}`
      );
    }
    const noApprovalGame = sandbox.evaluateDocsPlaybook(
      "Publisher may launch the online game without content approval.",
      { lang: "en" }
    );
    assert.ok(noApprovalGame.findings.some((f) => f.ruleId === "game-tech-licensing-g1-approval"));

    // Negation with intervening verb/article words (EN & VI) and negated risk_pattern safeguard
    const negatedPdpaEn = sandbox.evaluateDocsPlaybook(
      "Processor is not required to conduct a transfer impact assessment for personal data.",
      { lang: "en" }
    );
    assert.ok(negatedPdpaEn.findings.some((f) => f.ruleId === "pdpa-legacy-decree-13-or-missing-transfer-safeguard"));

    const negatedPdpaVi = sandbox.evaluateDocsPlaybook(
      "Bên B không phải thực hiện những đánh giá tác động chuyển dữ liệu cá nhân.",
      { lang: "vi" }
    );
    assert.ok(negatedPdpaVi.findings.some((f) => f.ruleId === "pdpa-legacy-decree-13-or-missing-transfer-safeguard"));

    // Positive safeguards with "chứa" (contains) and coordinated "shall not ... and shall return or destroy"
    const compliantChua = sandbox.evaluateDocsPlaybook(
      "Mọi tài liệu chứa thông tin mật phải được hoàn trả hoặc tiêu hủy khi chấm dứt.",
      { lang: "vi" }
    );
    assert.equal(compliantChua.summary.overallRisk, "CLEAR");

    const compliantCoord = sandbox.evaluateDocsPlaybook(
      "Receiving Party shall not disclose Confidential Information and shall return or destroy all copies.",
      { lang: "en" }
    );
    assert.equal(compliantCoord.summary.overallRisk, "CLEAR");

    const negatedFct = sandbox.evaluateDocsPlaybook(
      "All fees are net of all taxes and are not inclusive of FCT.",
      { lang: "en" }
    );
    assert.ok(negatedFct.findings.some((f) => f.ruleId === "fct-gross-up-tax-burden"));

    // Blank/whitespace input must be rejected fail-closed
    assert.throws(() => sandbox.evaluateDocsPlaybook("   \n\t  ", { lang: "en" }));
    const blankAudit = sandbox.runPlaybookAudit("   ", { lang: "en" });
    assert.equal(blankAudit.ok, false);

    // Period after digit must end the sentence so sentence 2's cap cannot hide sentence 1's unlimited liability
    const splitTest = sandbox.evaluateDocsPlaybook(
      "Vendor has unlimited liability under Section 5. Total liability shall not exceed 12 months fees.",
      { lang: "en" }
    );
    assert.equal(splitTest.summary.overallRisk, "HIGH");
    assert.ok(splitTest.findings.some((f) => f.ruleId === "saas-unlimited-liability"));
  });

  it("fails closed with overallRisk=INCOMPLETE when oversized input is truncated with 0 findings", () => {
    const hugeCleanText = "Standard administrative header text. ".repeat(700);
    const res = sandbox.evaluateDocsPlaybook(hugeCleanText, { lang: "en" });
    assert.equal(res.truncated, true);
    assert.equal(res.summary.overallRisk, "INCOMPLETE");

    // Pre-truncated selection flag also fails closed
    const preTrunc = sandbox.evaluateDocsPlaybook("Clean text.", { lang: "en", inputTruncated: true });
    assert.equal(preTrunc.truncated, true);
    assert.equal(preTrunc.summary.overallRisk, "INCOMPLETE");
  });
});

describe("Citation Verification, VBHN Separation & Effectiveness", () => {
  it("extracts citations, VBHN, canonical URIs, HS codes & DVCQG codes and separates VBHN evidence", () => {
    const { sandbox, fetchCalls } = createGasSandbox({
      scriptProps: { DOS_API_KEY: "dos_sk_test_citation_key_123456" },
      fetchHandler: (url) => {
        if (url.endsWith("/citations/verify")) {
          return mockHttpResponse(200, {
            verdict: "supported",
            citation_exists: true,
            effective_on_date: true,
            evidence_pack: {
              confidence: "high",
              warnings: ["Verify amending decree 70/2025/NĐ-CP."],
              evidence: [
                { doc_number: "123/2020/NĐ-CP", doc_type: "nd", uri: "vn/nd/2020/123-nd-cp" },
                { doc_number: "05/VBHN-BTC", doc_type: "vbhn", uri: "vn/vbhn/2023/05-vbhn-btc" },
              ],
            },
          });
        }
        if (url.endsWith("/effectiveness")) {
          return mockHttpResponse(200, { effectiveness_status: "effective", doc_number: "123/2020/NĐ-CP" });
        }
        return mockHttpResponse(404, { error: { code: "NOT_FOUND" } });
      },
    });

    const scan = sandbox.scanSelectedContract(
      "Theo Điều 10 Nghị định 123/2020/NĐ-CP, 05/VBHN-BTC, vn/nd/2020/123-nd-cp, HS 0901.21.10 và TTHC 1.000123."
    );
    assert.equal(scan.ok, true);
    assert.equal(scan.entities.citations.length, 2);
    assert.equal(scan.entities.citations[1].isVbhn, true);
    assert.deepEqual(Array.from(scan.entities.canonicalUris), ["vn/nd/2020/123-nd-cp"]);
    assert.deepEqual(Array.from(scan.entities.procedureCodes), ["1.000123"]);
    assert.deepEqual(Array.from(scan.entities.hsCodes), ["09012110"]);

    const verified = sandbox.verifyLegalCitation({
      claimText: "Áp dụng theo 05/VBHN-BTC",
      citedDocNumber: "05/VBHN-BTC",
      lang: "en",
    });
    assert.equal(verified.ok, true);
    assert.equal(verified.is_vbhn, true);
    assert.equal(verified.classification.label, "VBHN REFERENCE ONLY");
    assert.match(verified.vbhn_warning, /editorial reference/i);
    assert.equal(verified.operative_evidence.length, 1);
    assert.equal(verified.vbhn_evidence.length, 1);
    assert.equal(verified.warnings.length, 1);
    assert.equal(fetchCalls[0].options.followRedirects, false);

    // Primary statute citation must NOT be marked is_vbhn just because evidence contains a VBHN item
    const primaryVerified = sandbox.verifyLegalCitation({
      claimText: "Theo Nghị định 123/2020/NĐ-CP",
      citedDocNumber: "123/2020/NĐ-CP",
      lang: "en",
    });
    assert.equal(primaryVerified.is_vbhn, false);
    assert.equal(primaryVerified.classification.label, "VERIFIED");

    // Fail-closed classifier checks
    assert.equal(
      sandbox.classifyCitationResult_({ verdict: "supported", citation_exists: true, effective_on_date: false }, false).label,
      "NOT EFFECTIVE ON DATE"
    );
    assert.equal(
      sandbox.classifyCitationResult_({ verdict: "supported", citation_exists: false, effective_on_date: true }, false).label,
      "NOT FOUND"
    );

    const eff = sandbox.checkEffectiveness("vn/nd/2020/123-nd-cp", "", "en");
    assert.equal(eff.ok, true);
    assert.equal(eff.effectiveness_status, "effective");
    assert.equal(eff.status, "effective");
    const effReqBody = JSON.parse(fetchCalls[fetchCalls.length - 1].options.payload);
    assert.equal(effReqBody.doc_uri_or_node_uri, "vn/nd/2020/123-nd-cp");
    assert.match(effReqBody.as_of_date, /^\d{4}-\d{2}-\d{2}$/);

    // Enclosing clause claimText, trailing articles, article-list unresolved, crossed instruments, and extra suffixes
    const trailing = sandbox.extractContractEntities_(
      "Quyền và nghĩa vụ theo Luật Doanh nghiệp số 59/2020/QH14, Điều 10."
    );
    assert.equal(trailing.citations.length, 1);
    assert.equal(trailing.citations[0].citedDocNumber, "59/2020/QH14");
    assert.equal(trailing.citations[0].citedArticle, "Điều 10");
    assert.match(trailing.citations[0].claimText, /Quyền và nghĩa vụ theo Luật Doanh nghiệp/);

    const multiArt = sandbox.extractContractEntities_(
      "Áp dụng Điều 10 và Điều 11 Nghị định 123/2020/NĐ-CP."
    );
    assert.equal(multiArt.citations.length, 1);
    assert.equal(multiArt.citations[0].articleUnresolved, true);
    assert.equal(
      sandbox.classifyCitationResult_(
        { verdict: "supported", citation_exists: true, effective_on_date: true },
        false,
        true
      ).label,
      "ARTICLE UNRESOLVED"
    );

    const crossed = sandbox.extractContractEntities_(
      "Theo Điều 5 Luật Thương mại và Nghị định 123/2020/NĐ-CP."
    );
    assert.equal(crossed.citations.length, 1);
    assert.equal(crossed.citations[0].citedDocNumber, "123/2020/NĐ-CP");
    assert.equal(crossed.citations[0].citedArticle, "");

    const crossedThongTu = sandbox.extractContractEntities_(
      "Theo Điều 5 Luật Thương mại và Thông tư 80/2021/TT-BTC."
    );
    assert.equal(crossedThongTu.citations.length, 1);
    assert.equal(crossedThongTu.citations[0].citedDocNumber, "80/2021/TT-BTC");
    assert.equal(crossedThongTu.citations[0].citedArticle, "");

    const commaSeparated = sandbox.extractContractEntities_(
      "Theo Điều 10 Nghị định 123/2020/NĐ-CP, Thông tư 78/2021/TT-BTC."
    );
    assert.equal(commaSeparated.citations.length, 2);
    assert.equal(commaSeparated.citations[0].citedArticle, "Điều 10");
    assert.equal(commaSeparated.citations[1].citedDocNumber, "78/2021/TT-BTC");
    assert.equal(commaSeparated.citations[1].citedArticle, "");

    const extraFormats = sandbox.extractContractEntities_(
      "Căn cứ 1234/QĐ-TTg, 15/CT-TTg và 01/2020/UBTVQH14."
    );
    assert.equal(extraFormats.citations.length, 3);

    // Trailing article list, trailing "tại Điều 10 quy định", and parenthesized same-instrument citation
    const trailList = sandbox.extractContractEntities_(
      "Nghị định 123/2020/NĐ-CP, Điều 10, 11 và 12 quy định về hóa đơn."
    );
    assert.equal(trailList.citations[0].articleUnresolved, true);
    assert.equal(trailList.citations[0].citedArticle, "");

    const trailTai = sandbox.extractContractEntities_(
      "Nghị định 123/2020/NĐ-CP tại Điều 10 quy định nội dung hóa đơn."
    );
    assert.equal(trailTai.citations[0].citedArticle, "Điều 10");

    const parenSame = sandbox.extractContractEntities_(
      "Điều 10 Luật Doanh nghiệp (Luật số 59/2020/QH14) quy định nghĩa vụ."
    );
    assert.equal(parenSame.citations[0].citedDocNumber, "59/2020/QH14");
    assert.equal(parenSame.citations[0].citedArticle, "Điều 10");

    const parenSingle = sandbox.extractContractEntities_(
      "Theo Điều 10 Luật Doanh nghiệp (59/2020/QH14) và Nghị định 123/2020/NĐ-CP (Điều 10).".normalize("NFD")
    );
    assert.equal(parenSingle.citations.length, 2);
    assert.equal(parenSingle.citations[0].citedArticle, "Điều 10");
    assert.equal(parenSingle.citations[1].citedArticle, "Điều 10");

    const multiKhoan = sandbox.extractContractEntities_(
      "Theo khoản 1 và khoản 2 Điều 10 Nghị định 123/2020/NĐ-CP và điểm a, b khoản 1 Điều 12 Luật 59/2020/QH14."
    );
    assert.equal(multiKhoan.citations.length, 2);
    assert.equal(multiKhoan.citations[0].articleUnresolved, true);
    assert.equal(multiKhoan.citations[1].articleUnresolved, true);

    const priorUnnumbered = sandbox.extractContractEntities_(
      "Căn cứ Luật Thương mại và Điều 10 Nghị định 123/2020/NĐ-CP."
    );
    assert.equal(priorUnnumbered.citations.length, 1);
    assert.equal(priorUnnumbered.citations[0].citedArticle, "Điều 10");

    for (const unparsedLeading of [
      "Điều 10 NĐ 123/2020/NĐ-CP.",
      "Điều 10 theo Nghị định 123/2020/NĐ-CP.",
      "Điều 10, Khoản 2 Nghị định 123/2020/NĐ-CP.",
      "Điều 10 Chương II Nghị định 123/2020/NĐ-CP.",
    ]) {
      const u = sandbox.extractContractEntities_(unparsedLeading);
      assert.equal(u.citations.length, 1);
      assert.equal(u.citations[0].articleUnresolved, true, `Expected unresolved for: ${unparsedLeading}`);
    }

    const badDate = sandbox.checkEffectiveness("vn/nd/2020/123-nd-cp", "2026-02-31", "en");
    assert.equal(badDate.ok, false);
  });
});

describe("HS/FTA Tariff & TTHC DVCQG Lookups (Fail-Closed Guards)", () => {
  it("validates HS codes, FTA regimes, landed-cost numeric fields, and TTHC drift/DVCQG URLs", () => {
    const { sandbox } = createGasSandbox({
      userProps: { DOS_API_KEY: "dos_sk_test_hs_tthc_key_123456" },
      fetchHandler: (url) => {
        if (url.includes("/hs-codes/09012110")) {
          return mockHttpResponse(200, {
            code: "09012110",
            code_formatted: "0901.21.10",
            description_vi: "Cà phê rang chưa khử caffein",
            rates: [{ regime: "EVFTA", rate_pct: 0, co_form: "EUR.1" }],
          });
        }
        if (url.endsWith("/hs-codes/calculate")) {
          return mockHttpResponse(200, {
            cif_value_vnd: 255000000,
            import_duty_vnd: 0,
            sct_vnd: 0,
            vat_vnd: 25500000,
            total_tax_vnd: 25500000,
            landed_cost_vnd: 280500000,
          });
        }
        if (url.includes("/procedures/1.000123")) {
          return mockHttpResponse(200, {
            procedure_code: "1.000123",
            name: "Đăng ký thành lập doanh nghiệp",
            source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
            has_drift_alert: true,
            legal_bases: [
              {
                doc_number: "01/2021/NĐ-CP",
                drift_alert: true,
                drift_severity: "amended",
                drift_message: "Amended by subsequent decree",
              },
            ],
          });
        }
        if (url.includes("/procedures?")) {
          return mockHttpResponse(200, {
            items: [
              {
                procedure_code: "1.000123",
                name: "Đăng ký doanh nghiệp",
                source_url: "https://attacker.example/spoof-dvcqg",
                has_drift_alert: false,
              },
            ],
          });
        }
        return mockHttpResponse(404, { error: { code: "NOT_FOUND" } });
      },
    });

    // HS detail & calculate
    const hsDetail = sandbox.lookupHsTariff({ mode: "detail", hsCode: "0901.21.10", regime: "EVFTA" });
    assert.equal(hsDetail.ok, true);
    assert.equal(hsDetail.detail.code, "09012110");

    const badRegime = sandbox.lookupHsTariff({ mode: "detail", hsCode: "0901.21.10", regime: "FAKEFTA" });
    assert.equal(badRegime.ok, false);

    const usdNoRate = sandbox.lookupHsTariff({ mode: "calculate", hsCode: "09012110", cifValue: 10000, currency: "USD" });
    assert.equal(usdNoRate.ok, false);

    const calcOk = sandbox.lookupHsTariff({
      mode: "calculate",
      hsCode: "09012110",
      cifValue: 10000,
      currency: "USD",
      exchangeRateVnd: 25500,
      regime: "EVFTA",
    });
    assert.equal(calcOk.ok, true);
    assert.equal(calcOk.calculation.landed_cost_vnd, 280500000);

    // TTHC detail & drift alert
    const procDetail = sandbox.lookupTthcProcedures({ mode: "detail", codeOrSlug: "1.000123" });
    assert.equal(procDetail.ok, true);
    assert.equal(procDetail.procedure.has_drift_alert, true);
    assert.equal(procDetail.procedure.drifted_bases.length, 1);
    assert.match(procDetail.procedure.source_url, /^https:\/\/dichvucong\.gov\.vn\//);

    // TTHC search strips spoofed non-dichvucong URL
    const procSearch = sandbox.lookupTthcProcedures({ mode: "search", query: "doanh nghiệp", level: "province" });
    assert.equal(procSearch.ok, true);
    assert.equal(procSearch.items[0].source_url, "");

    // Invalid traversal code rejected fail-closed
    const badProc = sandbox.lookupTthcProcedures({ mode: "detail", codeOrSlug: "../etc/passwd" });
    assert.equal(badProc.ok, false);
  });
});
