/**
 * Offline unit & loopback HTTP tests for the DOS.AI Vietnamese Law
 * Gmail Workspace Add-on starter (`examples/gmail-addon/`).
 *
 * Covers:
 *   1. `appsscript.json` least-privilege Gmail scopes, `urlFetchWhitelist`, & `package.json` validation
 *   2. Email entity extraction (10/13-digit MST, ELI `vn/...`, citations/VBHN, TTHC, HS) + ReDoS cap
 *   3. Fail-closed `HOLD`/`WARN`/`ALLOW` classifiers & `#545` Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` offline parity
 *   4. Loopback `node:http` server + `redirect: "manual"` SSRF guard + deep secret redaction
 *   5. Pure CardService card-model rendering (zero HTML injection) + `Code.gs` Apps Script V8 `vm` sandbox
 *
 * Run: `node --test examples/gmail-addon/test/gmail-addon.test.mjs`
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import {
  BILINGUAL_DISCLAIMER,
  assertAllowedApiRequestUrl,
  escapeCardText,
  formatVietnamTodayIsoDate,
  isConsolidatedVbhn,
  redactSecrets,
  sanitizeAllowedExternalUrl,
  sanitizeCaseLawUrl,
  sanitizeDvcqgUrl,
  sanitizeLuatAppUrl,
  validateApiBaseUrl,
} from "../src/security.mjs";

import {
  DECREE_168_EFFECTIVE_DATE,
  buildGmailCardModel,
  classifyCitationVerification,
  classifyEffectivenessStatus,
  classifyProcedureDrift,
  classifyVendorRisk,
  createDosLawClient,
  extractEmailEntities,
  inspectEmailCompliance,
  renderCardFromModel,
} from "../src/gmail-core.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ADDON_ROOT = resolve(__dirname, "..");
const MANIFEST_PATH = resolve(ADDON_ROOT, "appsscript.json");
const PKG_PATH = resolve(ADDON_ROOT, "package.json");
const CODE_GS_PATH = resolve(ADDON_ROOT, "Code.gs");

function createMockCardService() {
  return {
    newCardBuilder() {
      const card = { header: null, sections: [] };
      const api = {
        setHeader(h) {
          card.header = h;
          return api;
        },
        addSection(s) {
          card.sections.push(s);
          return api;
        },
        build() {
          return card;
        },
      };
      return api;
    },
    newCardHeader() {
      const h = { title: "", subtitle: "" };
      const api = {
        setTitle(t) {
          h.title = t;
          return api;
        },
        setSubtitle(s) {
          h.subtitle = s;
          return api;
        },
        get data() {
          return h;
        },
      };
      Object.defineProperty(api, "title", { enumerable: true, get: () => h.title });
      Object.defineProperty(api, "subtitle", { enumerable: true, get: () => h.subtitle });
      return api;
    },
    newCardSection() {
      const sec = { header: "", widgets: [] };
      const api = {
        setHeader(h) {
          sec.header = h;
          return api;
        },
        addWidget(w) {
          sec.widgets.push(w);
          return api;
        },
      };
      Object.defineProperty(api, "header", { enumerable: true, get: () => sec.header });
      Object.defineProperty(api, "widgets", { enumerable: true, get: () => sec.widgets });
      return api;
    },
    newDecoratedText() {
      const w = { type: "decoratedText", topLabel: "", text: "", bottomLabel: "", wrapText: false };
      const api = {
        setTopLabel(v) {
          w.topLabel = v;
          return api;
        },
        setText(v) {
          w.text = v;
          return api;
        },
        setBottomLabel(v) {
          w.bottomLabel = v;
          return api;
        },
        setWrapText(v) {
          w.wrapText = Boolean(v);
          return api;
        },
      };
      Object.assign(api, { _raw: w });
      Object.defineProperty(api, "text", { enumerable: true, get: () => w.text });
      Object.defineProperty(api, "topLabel", { enumerable: true, get: () => w.topLabel });
      Object.defineProperty(api, "bottomLabel", { enumerable: true, get: () => w.bottomLabel });
      return api;
    },
    newTextParagraph() {
      const w = { type: "textParagraph", text: "" };
      const api = {
        setText(v) {
          w.text = v;
          return api;
        },
      };
      Object.assign(api, { _raw: w });
      Object.defineProperty(api, "text", { enumerable: true, get: () => w.text });
      return api;
    },
    newTextInput() {
      const w = { type: "textInput", fieldName: "", title: "", hint: "", multiline: false };
      const api = {
        setFieldName(v) {
          w.fieldName = v;
          return api;
        },
        setTitle(v) {
          w.title = v;
          return api;
        },
        setHint(v) {
          w.hint = v;
          return api;
        },
        setMultiline(v) {
          w.multiline = Boolean(v);
          return api;
        },
      };
      Object.assign(api, { _raw: w });
      return api;
    },
    newTextButton() {
      const w = { type: "button", text: "", openLink: null, action: null };
      const api = {
        setText(v) {
          w.text = v;
          return api;
        },
        setOpenLink(link) {
          w.openLink = link;
          return api;
        },
        setOnClickAction(act) {
          w.action = act;
          return api;
        },
      };
      Object.assign(api, { _raw: w });
      Object.defineProperty(api, "text", { get: () => w.text });
      Object.defineProperty(api, "openLink", { get: () => w.openLink });
      return api;
    },
    newOpenLink() {
      const l = { url: "" };
      const api = {
        setUrl(u) {
          l.url = u;
          return api;
        },
      };
      Object.defineProperty(api, "url", { get: () => l.url });
      return api;
    },
    newAction() {
      const a = { functionName: "" };
      const api = {
        setFunctionName(fn) {
          a.functionName = fn;
          return api;
        },
      };
      Object.defineProperty(api, "functionName", { get: () => a.functionName });
      return api;
    },
    newNotification() {
      const n = { text: "" };
      const api = {
        setText(t) {
          n.text = t;
          return api;
        },
      };
      Object.defineProperty(api, "text", { get: () => n.text });
      return api;
    },
    newNavigation() {
      const nav = { updatedCard: null, pushedCard: null };
      const api = {
        updateCard(c) {
          nav.updatedCard = c;
          return api;
        },
        pushCard(c) {
          nav.pushedCard = c;
          return api;
        },
      };
      Object.defineProperty(api, "updatedCard", { get: () => nav.updatedCard });
      Object.defineProperty(api, "pushedCard", { get: () => nav.pushedCard });
      return api;
    },
    newActionResponseBuilder() {
      const res = { notification: null, navigation: null };
      const api = {
        setNotification(n) {
          res.notification = n;
          return api;
        },
        setNavigation(nav) {
          res.navigation = nav;
          return api;
        },
        build() {
          return res;
        },
      };
      return api;
    },
  };
}

// ============================================================================
// 1. Manifest & package.json Validation
// ============================================================================

describe("Gmail Add-on appsscript.json & package.json Validation", () => {
  const rawManifest = readFileSync(MANIFEST_PATH, "utf8");
  const manifest = JSON.parse(rawManifest);

  it("declares V8 runtime, Asia/Ho_Chi_Minh timezone, Stackdriver logging, and zero dependencies", () => {
    assert.equal(manifest.runtimeVersion, "V8");
    assert.equal(manifest.timeZone, "Asia/Ho_Chi_Minh");
    assert.equal(manifest.exceptionLogging, "STACKDRIVER");
    assert.deepEqual(manifest.dependencies, {});
  });

  it("requests strictly the 3 least-privilege Gmail Add-on OAuth scopes ONLY", () => {
    assert.deepEqual(manifest.oauthScopes, [
      "https://www.googleapis.com/auth/gmail.addons.execute",
      "https://www.googleapis.com/auth/gmail.addons.current.message.readonly",
      "https://www.googleapis.com/auth/script.external_request",
    ]);
    assert.doesNotMatch(rawManifest, /mail\.google\.com/);
    assert.doesNotMatch(rawManifest, /\/auth\/gmail\.(?:readonly|modify|send|compose)\b/);
    assert.doesNotMatch(rawManifest, /\/auth\/drive\b/);
  });

  it("pins urlFetchWhitelist strictly to https://api.dos.ai/v1/law/ and configures contextualTriggers", () => {
    assert.deepEqual(manifest.urlFetchWhitelist, ["https://api.dos.ai/v1/law/"]);
    assert.doesNotMatch(rawManifest, /http:\/\//i);
    assert.doesNotMatch(rawManifest, /\*/);
    assert.doesNotMatch(rawManifest, /\blaw\.dos\.ai\b/i);

    assert.equal(manifest.addOns?.common?.homepageTrigger?.runFunction, "onGmailHomepage");
    assert.equal(
      manifest.addOns?.gmail?.contextualTriggers?.[0]?.onTriggerFunction,
      "onGmailMessageOpen"
    );
  });

  it("declares package.json @ 0.56.0 with empty dependencies and Apache-2.0 license", () => {
    const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
    assert.equal(pkg.name, "dos-law-gmail-addon");
    assert.equal(pkg.version, "0.56.0");
    assert.equal(pkg.private, true);
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.type, "module");
    assert.deepEqual(pkg.dependencies, {});
    assert.deepEqual(pkg.devDependencies, {});
  });
});

// ============================================================================
// 2. Entity Extraction & ReDoS Safety
// ============================================================================

describe("Email Entity Extraction & ReDoS Input Caps", () => {
  it("extracts 10-digit & 13-digit MSTs, ELI URIs, citations/VBHN, TTHC codes, and HS codes without phone false positives", () => {
    const email = {
      subject: "Hóa đơn NCC — MST: 0101234567 (Chi nhánh 0309998888-001)",
      sender: "billing@supplier.example",
      body: [
        "Kính gửi Quý khách, liên hệ hotline: 0901234567 hoặc 0312345678.",
        "Hồ sơ đăng ký theo Điều 10 Nghị định 01/2021/NĐ-CP (vn/nd/2021/01-2021-nd-cp) và tham khảo 01/VBHN-BTC.",
        "Thủ tục liên quan trên DVCQG: 1.001193, 1.004602 và 2.002043.",
        "Danh mục thiết bị nhập khẩu: điện thoại HS 8517.13.00 và cà phê Mã HS: 09012110.",
      ].join("\n"),
    };

    const res = extractEmailEntities(email);
    assert.equal(res.truncated, false);
    assert.deepEqual(res.taxCodes, ["0101234567", "0309998888-001"]);
    assert.ok(!res.taxCodes.includes("0901234567"), "Must not false-positive on hotline phone number");
    assert.ok(!res.taxCodes.includes("0312345678"), "Must not false-positive on unlabeled phone number");

    assert.deepEqual(res.canonicalUris, ["vn/nd/2021/01-2021-nd-cp"]);
    assert.deepEqual(
      res.citations.map((c) => c.citedDocNumber),
      ["01/2021/NĐ-CP", "01/VBHN-BTC"]
    );
    assert.equal(res.citations[0].citedArticle, "Điều 10");
    assert.equal(res.citations[0].isVbhn, false);
    assert.equal(res.citations[1].isVbhn, true);

    assert.deepEqual(res.procedureCodes, ["1.001193", "1.004602", "2.002043"]);
    assert.deepEqual(res.hsCodes, [
      { code: "85171300", formatted: "8517.13.00" },
      { code: "09012110", formatted: "0901.21.10" },
    ]);
  });

  it("enforces ReDoS-safe linear execution and input/entity caps on 120,000-char pathological input and whitespace floods", () => {
    const adversarial =
      "MST: " + "a ".repeat(40000) + "vn/" + "a-".repeat(20000) + "01/2021/NĐ-CP ".repeat(50);
    const start = performance.now();
    const res = extractEmailEntities({ subject: "Stress", sender: "a@b.c", body: adversarial });
    const elapsedMs = performance.now() - start;

    assert.equal(res.truncated, true);
    assert.ok(res.stats.scannedChars <= 31502, "Scanned chars must stay bounded");
    assert.ok(elapsedMs < 250, `Expected linear-time extraction (<250ms), got ${elapsedMs.toFixed(1)}ms`);

    // Regression test for P1 ReDoS: long whitespace runs after HS and MST labels must stay < 100ms
    const hsFlood = "HS" + " ".repeat(20000) + "x";
    const mstFlood = "MST" + " ".repeat(20000) + "x";
    const floodStart = performance.now();
    extractEmailEntities({ body: hsFlood });
    extractEmailEntities({ body: mstFlood });
    const floodMs = performance.now() - floodStart;
    assert.ok(floodMs < 100, `Expected linear-time whitespace flood (<100ms), got ${floodMs.toFixed(1)}ms`);

    const manyMsts = Array.from({ length: 30 }, (_, i) => `MST: 01012345${String(i).padStart(2, "0")}`).join(" ");
    const capped = extractEmailEntities({ body: manyMsts }, { maxItems: 5 });
    assert.equal(capped.taxCodes.length, 5);
    assert.equal(capped.entitiesTruncated, true);
  });
});

// ============================================================================
// 3. Fail-Closed HOLD/WARN Classifiers & #545 Offline Parity
// ============================================================================

describe("Fail-Closed HOLD/WARN Classification & #545 Offline Parity", () => {
  it("enforces fail-closed HOLD/WARN vendor risk classification for all BusinessRiskOverallStatus states", () => {
    assert.equal(classifyVendorRisk(null).decision, "HOLD");
    assert.equal(classifyVendorRisk({ overall_status: "unexpected_status" }).decision, "HOLD");
    assert.equal(classifyVendorRisk({ overall_status: "adverse_bulletin_recorded" }).decision, "HOLD");
    assert.equal(classifyVendorRisk({ overall_status: "not_found" }).decision, "HOLD");
    assert.equal(classifyVendorRisk({ overall_status: "tax_status_abnormal" }).decision, "HOLD");

    const unverified = classifyVendorRisk({ overall_status: "status_unverified" });
    assert.equal(unverified.decision, "WARN");
    assert.equal(unverified.block_payment, true);

    // Fail-closed even if overall_status claims no_adverse_record when confirmed_signals is non-empty
    const contradictory = classifyVendorRisk({
      overall_status: "no_adverse_record",
      confirmed_signals: [{ notice_type: "tax_abandoned_address", notice_number: "TB-1" }],
    });
    assert.equal(contradictory.decision, "HOLD");
    assert.equal(contradictory.block_payment, true);

    const clean = classifyVendorRisk({
      tax_code: "0101234567",
      overall_status: "no_adverse_record",
      entity_profile: { official_name: "ACME VN", degraded: false },
      confirmed_signals: [],
      official_deep_links: {
        gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
        evil_link: "https://evil.example/phish",
      },
    });
    assert.equal(clean.decision, "ALLOW");
    assert.equal(clean.block_payment, false);
    assert.equal(clean.official_deep_links.gdt_taxpayer_lookup, "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp");
    assert.equal(clean.official_deep_links.evil_link, undefined);
  });

  it("enforces #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP (2025-07-01) parity, VBHN separation, and Asia/Ho_Chi_Minh date", async () => {
    const todayVn = formatVietnamTodayIsoDate();
    assert.match(todayVn, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(DECREE_168_EFFECTIVE_DATE, "2025-07-01");

    const sampleEmail = {
      subject: "Hồ sơ NCC MST: 0309998888-001 & MST: 0101234567",
      sender: "vendor@example.com",
      body: [
        "Căn cứ Nghị định 01/2021/NĐ-CP (vn/nd/2021/01-2021-nd-cp) và tham khảo 01/VBHN-BTC.",
        "Thủ tục DVCQG: 2.002043 và 1.001193. Mã hàng HS 8517.13.00.",
      ].join("\n"),
    };

    // On/after 2025-07-01: Decree 01/2021/NĐ-CP is EXPIRED (HOLD) & TTHC 2.002043 has drift alert (HOLD)
    const afterReport = await inspectEmailCompliance(sampleEmail, {
      offline: true,
      asOfDate: "2025-07-01",
    });
    assert.equal(afterReport.overall_verdict, "HOLD");
    assert.equal(afterReport.timezone, "Asia/Ho_Chi_Minh");
    assert.equal(afterReport.disclaimer.en, BILINGUAL_DISCLAIMER.en);
    assert.equal(afterReport.disclaimer.vi, BILINGUAL_DISCLAIMER.vi);

    const riskyVendor = afterReport.vendor_results.find((v) => v.tax_code === "0309998888-001");
    assert.equal(riskyVendor.decision, "HOLD");
    assert.equal(riskyVendor.block_payment, true);

    const cleanVendor = afterReport.vendor_results.find((v) => v.tax_code === "0101234567");
    assert.equal(cleanVendor.decision, "ALLOW");

    const decree01 = afterReport.citation_results.find((c) => c.citedDocNumber === "01/2021/NĐ-CP");
    assert.equal(decree01.decision, "HOLD");
    assert.equal(decree01.label, "EXPIRED");
    assert.ok(decree01.warnings.some((w) => w.includes("168/2025/NĐ-CP")));

    const vbhn = afterReport.citation_results.find((c) => c.citedDocNumber === "01/VBHN-BTC");
    assert.equal(vbhn.is_vbhn, true);
    assert.equal(vbhn.decision, "WARN");
    assert.equal(vbhn.label, "VBHN REFERENCE ONLY");
    assert.equal(vbhn.vbhn_evidence.length, 1);
    assert.equal(vbhn.operative_evidence.length, 1);
    assert.equal(vbhn.operative_evidence[0].doc_number, "123/2020/NĐ-CP");

    const eff01 = afterReport.effectiveness_results.find((e) => e.uri === "vn/nd/2021/01-2021-nd-cp");
    assert.equal(eff01.decision, "HOLD");
    assert.ok(eff01.replaced_by.includes("vn/nd/2025/168-2025-nd-cp"));
    assert.ok(eff01.summary.includes("168/2025/NĐ-CP"));

    // CardService model must render Open Primary Statute button from canonical `official_url`
    const cardAfter = buildGmailCardModel(afterReport);
    assert.ok(JSON.stringify(cardAfter).includes("https://luat.app/vn/nd/2021/01-2021-nd-cp"));

    const proc2002043 = afterReport.procedure_results.find((p) => p.procedure_code === "2.002043");
    assert.equal(proc2002043.decision, "HOLD");
    assert.equal(proc2002043.has_drift_alert, true);
    assert.ok(proc2002043.drifted_bases[0].drift_message.includes("168/2025/NĐ-CP"));
    assert.ok(proc2002043.source_url.startsWith("https://dichvucong.gov.vn/"));

    const hs8517 = afterReport.hs_results.find((h) => h.code === "85171300");
    assert.equal(hs8517.ok, true);
    assert.equal(hs8517.code_formatted, "8517.13.00");
    assert.equal(hs8517.mfn_rate_pct, 0);

    // Before 2025-07-01 (2025-06-30): Decree 01/2021/NĐ-CP and TTHC 2.002043 are still active
    const beforeReport = await inspectEmailCompliance(
      { body: "Nghị định 01/2021/NĐ-CP (vn/nd/2021/01-2021-nd-cp) và TTHC 2.002043" },
      { offline: true, asOfDate: "2025-06-30" }
    );
    assert.equal(beforeReport.overall_verdict, "ALLOW");
    assert.equal(beforeReport.citation_results[0].decision, "ALLOW");
    assert.equal(beforeReport.citation_results[0].label, "VERIFIED");
    assert.equal(beforeReport.procedure_results[0].has_drift_alert, false);
  });

  it("enforces 2026-06-30 vs 2026-07-01 Decree 123/2020 & 70/2025 -> 254/2026/NĐ-CP cutover boundary", async () => {
    const einvoiceEmail = {
      body: [
        "Căn cứ Nghị định 123/2020/NĐ-CP (vn/nd/2020/123-nd-cp), Nghị định 70/2025/NĐ-CP (vn/nd/2025/70-nd-cp)",
        "và Nghị định 254/2026/NĐ-CP (vn/nd/2026/254-nd-cp). Thủ tục DVCQG: 1.004602.",
      ].join("\n"),
    };

    const preCutover = await inspectEmailCompliance(einvoiceEmail, {
      offline: true,
      asOfDate: "2026-06-30",
    });
    const cite123Pre = preCutover.citation_results.find((c) => c.citedDocNumber === "123/2020/NĐ-CP");
    assert.equal(cite123Pre.verdict, "supported");
    assert.equal(cite123Pre.effective_on_date, true);
    assert.equal(cite123Pre.operative_evidence[0].effectiveness_at_date, "amended");

    const cite70Pre = preCutover.citation_results.find((c) => c.citedDocNumber === "70/2025/NĐ-CP");
    assert.equal(cite70Pre.verdict, "supported");
    assert.equal(cite70Pre.effective_on_date, true);

    const eff123Pre = preCutover.effectiveness_results.find((e) => e.uri === "vn/nd/2020/123-nd-cp");
    assert.equal(eff123Pre.effectiveness_status, "amended");
    assert.equal(eff123Pre.decision, "WARN");

    const eff254Pre = preCutover.effectiveness_results.find((e) => e.uri === "vn/nd/2026/254-nd-cp");
    assert.equal(eff254Pre.effectiveness_status, "not_yet_effective");

    const proc1004602Pre = preCutover.procedure_results.find((p) => p.procedure_code === "1.004602");
    assert.equal(proc1004602Pre.has_drift_alert, false);

    const postCutover = await inspectEmailCompliance(einvoiceEmail, {
      offline: true,
      asOfDate: "2026-07-01",
    });
    const cite123Post = postCutover.citation_results.find((c) => c.citedDocNumber === "123/2020/NĐ-CP");
    assert.equal(cite123Post.verdict, "expired");
    assert.equal(cite123Post.effective_on_date, false);
    assert.equal(cite123Post.decision, "HOLD");
    assert.ok(cite123Post.warnings.some((w) => w.includes("254/2026/NĐ-CP") && w.includes("44(2)")));

    const cite70Post = postCutover.citation_results.find((c) => c.citedDocNumber === "70/2025/NĐ-CP");
    assert.equal(cite70Post.verdict, "expired");
    assert.equal(cite70Post.effective_on_date, false);
    assert.equal(cite70Post.decision, "HOLD");
    assert.ok(cite70Post.warnings.some((w) => w.includes("254/2026/NĐ-CP")));

    const cite254Post = postCutover.citation_results.find((c) => c.citedDocNumber === "254/2026/NĐ-CP");
    assert.equal(cite254Post.verdict, "supported");
    assert.equal(cite254Post.effective_on_date, true);
    assert.equal(cite254Post.decision, "ALLOW");

    const eff123Post = postCutover.effectiveness_results.find((e) => e.uri === "vn/nd/2020/123-nd-cp");
    assert.equal(eff123Post.effectiveness_status, "expired");
    assert.equal(eff123Post.decision, "HOLD");
    assert.ok(eff123Post.replaced_by.includes("vn/nd/2026/254-nd-cp"));

    const eff70Post = postCutover.effectiveness_results.find((e) => e.uri === "vn/nd/2025/70-nd-cp");
    assert.equal(eff70Post.effectiveness_status, "expired");
    assert.equal(eff70Post.decision, "HOLD");
    assert.ok(eff70Post.replaced_by.includes("vn/nd/2026/254-nd-cp"));

    const eff254Post = postCutover.effectiveness_results.find((e) => e.uri === "vn/nd/2026/254-nd-cp");
    assert.equal(eff254Post.effectiveness_status, "effective");
    assert.equal(eff254Post.decision, "ALLOW");

    const proc1004602Post = postCutover.procedure_results.find((p) => p.procedure_code === "1.004602");
    assert.equal(proc1004602Post.has_drift_alert, true);
    assert.equal(proc1004602Post.decision, "HOLD");
    assert.ok(proc1004602Post.drifted_bases[0].drift_message.includes("254/2026/NĐ-CP"));

    // 01/VBHN-BTC also transitions from WARN (VBHN reference only) on 2026-06-30 to HOLD (EXPIRED) on 2026-07-01
    const vbhnPre = await inspectEmailCompliance(
      { body: "Tham khảo 01/VBHN-BTC (vn/vbhn/2024/01-vbhn-btc) về hóa đơn." },
      { offline: true, asOfDate: "2026-06-30" }
    );
    assert.equal(vbhnPre.citation_results[0].decision, "WARN");
    assert.equal(vbhnPre.citation_results[0].effective_on_date, true);
    assert.equal(vbhnPre.effectiveness_results[0].effectiveness_status, "effective");
    assert.equal(vbhnPre.effectiveness_results[0].decision, "WARN");

    const vbhnPost = await inspectEmailCompliance(
      { body: "Tham khảo 01/VBHN-BTC (vn/vbhn/2024/01-vbhn-btc) về hóa đơn." },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(vbhnPost.citation_results[0].decision, "HOLD");
    assert.equal(vbhnPost.citation_results[0].label, "EXPIRED");
    assert.equal(vbhnPost.citation_results[0].effective_on_date, false);
    assert.ok(vbhnPost.citation_results[0].warnings.some((w) => w.includes("254/2026/NĐ-CP")));
    assert.equal(vbhnPost.effectiveness_results[0].effectiveness_status, "expired");
    assert.equal(vbhnPost.effectiveness_results[0].decision, "HOLD");
    assert.ok(vbhnPost.effectiveness_results[0].replaced_by.includes("vn/nd/2026/254-nd-cp"));

    // Unrelated VBHN (e.g., 17/VBHN-VPQH Labor Code) MUST NOT inherit 123/2020 -> 254/2026 expiry
    const otherVbhnPost = await inspectEmailCompliance(
      { body: "Tham khảo 17/VBHN-VPQH về Bộ luật Lao động." },
      { offline: true, asOfDate: "2026-07-01" }
    );
    assert.equal(otherVbhnPost.citation_results[0].decision, "WARN");
    assert.equal(otherVbhnPost.citation_results[0].label, "VBHN REFERENCE ONLY");
    assert.equal(otherVbhnPost.citation_results[0].effective_on_date, true);
    assert.ok(!otherVbhnPost.citation_results[0].warnings.some((w) => w.includes("254/2026")));
  });

  it("classifies fail-closed citation & procedure edge cases", () => {
    assert.equal(classifyCitationVerification(null).decision, "HOLD");
    assert.equal(classifyCitationVerification({ citation_exists: false, verdict: "not_found" }).decision, "HOLD");
    assert.equal(
      classifyCitationVerification({
        citation_exists: true,
        effective_on_date: true,
        verdict: "supported",
        evidence_pack: { confidence: "insufficient_evidence", evidence: [] },
      }).decision,
      "HOLD"
    );
    assert.equal(isConsolidatedVbhn("vn/vbhn/2024/01-vbhn-btc"), true);
    assert.equal(classifyProcedureDrift({ procedure_code: "" }).decision, "HOLD");

    // Fail-closed: unknown/malformed effectiveness_status MUST stay HOLD even for VBHN URIs
    assert.equal(
      classifyEffectivenessStatus(
        { uri: "vn/vbhn/2024/01-vbhn-btc", effectiveness_status: "unknown", modifying_edges: [], warnings: [] },
        { canonicalUri: "vn/vbhn/2024/01-vbhn-btc" }
      ).decision,
      "HOLD"
    );
    assert.equal(
      classifyEffectivenessStatus(
        { uri: "vn/vbhn/2024/01-vbhn-btc", effectiveness_status: "effective", modifying_edges: [], warnings: [] },
        { canonicalUri: "vn/vbhn/2024/01-vbhn-btc" }
      ).decision,
      "WARN"
    );
  });
});

// ============================================================================
// 4. Security Allowlists, Deep Redaction & Loopback HTTP Server Tests
// ============================================================================

describe("SSRF Guards, Strict HTTPS Allowlists, Deep Redaction & Loopback HTTP", () => {
  it("enforces strict HTTPS allowlists for API and external portals", () => {
    assert.equal(validateApiBaseUrl("https://api.dos.ai/v1/law"), "https://api.dos.ai/v1/law");
    assert.throws(() => validateApiBaseUrl("http://api.dos.ai/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://evil.example/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://user@api.dos.ai/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://api.dos.ai:8443/v1/law"));
    assert.throws(() => validateApiBaseUrl("https://api.dos.ai/v2/admin"));
    assert.throws(() =>
      validateApiBaseUrl("http://169.254.169.254/v1/law", { allowLoopbackHttp: true })
    );
    assert.throws(() => assertAllowedApiRequestUrl("https://api.dos.ai/v1/law/../secret"));
    assert.throws(() => assertAllowedApiRequestUrl("https://api.dos.ai/v1/law/%2e%2e/secret"));

    assert.equal(sanitizeLuatAppUrl("https://luat.app/api-mcp"), "https://luat.app/api-mcp");
    assert.equal(sanitizeLuatAppUrl("https://luat.app.evil.com/api-mcp"), null);
    assert.equal(
      sanitizeDvcqgUrl("https://dichvucong.gov.vn/p/home?ma_thu_tuc=1.001193"),
      "https://dichvucong.gov.vn/p/home?ma_thu_tuc=1.001193"
    );
    assert.equal(sanitizeDvcqgUrl("http://dichvucong.gov.vn/p/home"), null);
    assert.equal(sanitizeDvcqgUrl("javascript:alert(1)"), null);
    assert.equal(sanitizeCaseLawUrl("https://anle.toaan.gov.vn/"), "https://anle.toaan.gov.vn/");
    assert.equal(sanitizeCaseLawUrl("https://evil.example/"), null);
    assert.equal(
      sanitizeAllowedExternalUrl("https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp", { allowGovVn: true }),
      "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp"
    );
    assert.equal(
      sanitizeAllowedExternalUrl("https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp", { allowGovVn: false }),
      null
    );
  });

  it("deeply redacts DOS_API_KEY, Bearer tokens, and nested JSON secret fields", () => {
    const secret = "dos_sk_mock_loopback_secret_99887766";
    const obj = {
      authorization: `Bearer ${secret}`,
      nested: {
        DOS_API_KEY: secret,
        api_key: "secret_value_123456",
        msg: `Failed with Bearer ${secret} and {"token":"raw_tok_123","ok":true}`,
      },
    };
    const safe = redactSecrets(obj, [secret]);
    const serialized = JSON.stringify(safe);
    assert.ok(!serialized.includes(secret));
    assert.ok(!serialized.includes("secret_value_123456"));
    assert.ok(!serialized.includes("raw_tok_123"));
    assert.equal(safe.authorization, "[REDACTED]");
    assert.equal(safe.nested.DOS_API_KEY, "[REDACTED]");
    assert.equal(safe.nested.api_key, "[REDACTED]");
  });

  it("executes live calls against loopback HTTP server, blocks 302 redirects fail-closed, and redacts leaked keys", async () => {
    const requests = [];
    const testSecret = "dos_sk_loopback_test_secret_123456";

    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const ch of req) chunks.push(ch);
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const parsedUrl = new URL(req.url, "http://127.0.0.1");
      requests.push({
        method: req.method,
        pathname: parsedUrl.pathname,
        search: parsedUrl.search,
        auth: req.headers.authorization,
        body: rawBody ? JSON.parse(rawBody) : null,
      });

      if (req.method === "POST" && parsedUrl.pathname === "/v1/law/risk/lookup") {
        const body = JSON.parse(rawBody);
        if (body.tax_code === "0309998888") {
          // Simulate malicious redirect attempt -> client must fail closed!
          res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data" });
          res.end();
          return;
        }
        if (body.tax_code === "0108887777") {
          // Simulate upstream 500 echoing secret -> client must redact and fail closed HOLD!
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error: {
                code: "UPSTREAM_FAIL",
                message: `Upstream echoed Bearer ${testSecret} and DOS_API_KEY=${testSecret}`,
              },
            })
          );
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            tax_code: body.tax_code,
            overall_status: "no_adverse_record",
            entity_profile: { official_name: "LOOPBACK CO", degraded: false, tax_status_verbatim: "Active" },
            confirmed_signals: [],
            official_deep_links: { gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/" },
            coverage_disclaimers: [BILINGUAL_DISCLAIMER.vi],
          })
        );
        return;
      }

      if (req.method === "POST" && parsedUrl.pathname === "/v1/law/citations/verify") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            verdict: "expired",
            citation_exists: true,
            effective_on_date: false,
            evidence_pack: {
              confidence: "high",
              evidence: [
                {
                  doc_number: "01/2021/NĐ-CP",
                  doc_type: "nd",
                  official_url: "https://luat.app/vn/nd/2021/01-2021-nd-cp",
                },
              ],
              warnings: ["Replaced by 168/2025/NĐ-CP effective 2025-07-01."],
            },
          })
        );
        return;
      }

      if (req.method === "GET" && parsedUrl.pathname === "/v1/law/procedures/2.002043") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            procedure_code: "2.002043",
            name: "Đăng ký doanh nghiệp",
            has_drift_alert: true,
            source_url: "https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043",
            legal_bases: [
              {
                doc_number: "01/2021/NĐ-CP",
                drift_alert: true,
                drift_severity: "expired",
                drift_message: "Replaced by 168/2025/NĐ-CP",
              },
            ],
          })
        );
        return;
      }

      if (req.method === "GET" && parsedUrl.pathname === "/v1/law/hs-codes/85171300") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: "85171300",
            code_formatted: "8517.13.00",
            description_vi: "Điện thoại thông minh",
            mfn_rate_pct: 0,
            best_fta_regime: "EVFTA",
            best_fta_rate_pct: 0,
            source_url: "https://luat.app/vn/nd/2023/26-2023-nd-cp",
            rates: [{ regime: "MFN", rate_pct: 0 }],
          })
        );
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
    });

    await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const { port } = server.address();

    try {
      const client = createDosLawClient({
        apiKey: testSecret,
        baseUrl: `http://127.0.0.1:${port}/v1/law`,
        allowLoopbackHttp: true,
      });

      // 1. Live end-to-end inspection
      const liveReport = await inspectEmailCompliance(
        {
          subject: "MST: 0101234567",
          body: "Nghị định 01/2021/NĐ-CP, TTHC 2.002043, HS 8517.13.00",
        },
        { client, asOfDate: "2026-07-01" }
      );
      assert.equal(liveReport.mode, "live_api");
      assert.equal(liveReport.overall_verdict, "HOLD");
      assert.equal(liveReport.vendor_results[0].decision, "ALLOW");
      assert.equal(liveReport.citation_results[0].decision, "HOLD");
      assert.equal(liveReport.procedure_results[0].decision, "HOLD");
      assert.equal(liveReport.hs_results[0].code, "85171300");

      // Verify MST was sent strictly in POST JSON body, NEVER in URL!
      const riskReq = requests.find((r) => r.pathname === "/v1/law/risk/lookup");
      assert.equal(riskReq.method, "POST");
      assert.equal(riskReq.search, "");
      assert.deepEqual(riskReq.body, { tax_code: "0101234567" });

      // 2. Fail-closed 302 redirect blocking (SSRF defense)
      const redirectRes = await client.lookupVendorRisk("0309998888");
      assert.equal(redirectRes.ok, false);
      assert.equal(redirectRes.code, "REDIRECT_BLOCKED");

      // 3. Fail-closed 500 + deep secret redaction
      const failReport = await inspectEmailCompliance(
        { body: "MST: 0108887777" },
        { client, asOfDate: "2026-07-01" }
      );
      assert.equal(failReport.overall_verdict, "HOLD");
      assert.equal(failReport.vendor_results[0].decision, "HOLD");
      assert.ok(!failReport.vendor_results[0].error.includes(testSecret));
      assert.ok(failReport.vendor_results[0].error.includes("[REDACTED]"));
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }
  });
});

// ============================================================================
// 5. CardService Model Safety & Apps Script Code.gs VM Sandbox Tests
// ============================================================================

describe("CardService Model Rendering & Apps Script Code.gs VM Sandbox", () => {
  it("escapes HTML injection payloads, strips untrusted links, redacts secrets, and renders CardService widgets", () => {
    const secret = "dos_sk_mock_card_secret_11223344";
    const maliciousInspection = {
      as_of_date: "2026-07-01",
      lang: "vi",
      overall_verdict: "HOLD",
      truncated: false,
      entities_truncated: false,
      vendor_results: [
        {
          ok: true,
          tax_code: "0309998888",
          badge: "HOLD",
          block_payment: true,
          official_name: `<img src=x onerror=alert(1)> <a href="https://evil.example">CLICK</a> ${secret}`,
          tax_status_verbatim: "Abandoned address",
          confirmed_signals: [],
          official_deep_links: {
            gdt_taxpayer_lookup: "https://evil.example/steal",
          },
        },
      ],
      citation_results: [],
      effectiveness_results: [],
      procedure_results: [
        {
          ok: true,
          procedure_code: "2.002043",
          badge: "HOLD",
          name: "Đăng ký DN",
          drifted_bases: [
            {
              doc_number: "01/2021/NĐ-CP",
              drift_severity: "expired",
              drift_message: "Replaced by 168/2025/NĐ-CP",
            },
          ],
          source_url: "https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043",
        },
      ],
      hs_results: [],
    };

    const model = buildGmailCardModel(maliciousInspection, { lang: "vi", extraSecrets: [secret] });
    const serialized = JSON.stringify(model);
    assert.ok(!serialized.includes("<img"), "Must escape <img tag");
    assert.ok(!serialized.includes("<a href"), "Must escape <a href tag");
    assert.ok(serialized.includes("&lt;img"), "Must HTML-escape untrusted angle brackets");
    assert.ok(!serialized.includes(secret), "Must redact secrets from CardService model");
    assert.ok(!serialized.includes("https://evil.example/steal"), "Must drop untrusted external openLink");
    assert.ok(serialized.includes("https://dichvucong.gov.vn/p/home?ma_thu_tuc=2.002043"));
    assert.ok(serialized.includes(escapeCardText(BILINGUAL_DISCLAIMER.vi)));
    assert.ok(serialized.includes(escapeCardText(BILINGUAL_DISCLAIMER.en)));

    const mockCardService = createMockCardService();
    const card = renderCardFromModel(mockCardService, model);
    assert.equal(card.header.title, "DOS.AI Pháp luật VN");
    assert.ok(card.sections.length >= 4);
  });

  it("executes Code.gs triggers (onGmailHomepage, onSaveApiKeyAction, onGmailMessageOpen) inside Node vm sandbox", () => {
    const codeSrc = readFileSync(CODE_GS_PATH, "utf8");
    const userStore = new Map();
    const scriptStore = new Map();
    const fetchCalls = [];
    let tokenUsed = "";

    const makeProps = (store) => ({
      getProperty: (k) => (store.has(k) ? store.get(k) : null),
      setProperty: (k, v) => store.set(k, String(v)),
      deleteProperty: (k) => store.delete(k),
    });

    const sandbox = {
      console,
      Utilities: {
        getUuid: () => "00000000-0000-4000-8000-000000000589",
        formatDate: () => "2026-07-01",
      },
      PropertiesService: {
        getUserProperties: () => makeProps(userStore),
        getScriptProperties: () => makeProps(scriptStore),
      },
      CardService: createMockCardService(),
      GmailApp: {
        setCurrentMessageAccessToken: (tok) => {
          tokenUsed = tok;
        },
        getMessageById: () => ({
          getSubject: () => "Hóa đơn NCC MST: 0101234567",
          getFrom: () => "ncc@example.com",
          getPlainBody: () => "Nghị định 01/2021/NĐ-CP và TTHC 2.002043, HS 8517.13.00",
        }),
      },
      UrlFetchApp: {
        fetch: (url, options) => {
          fetchCalls.push({ url, options });
          if (url.endsWith("/risk/lookup")) {
            return {
              getResponseCode: () => 200,
              getContentText: () =>
                JSON.stringify({
                  tax_code: "0101234567",
                  overall_status: "no_adverse_record",
                  entity_profile: { official_name: "ACME <script>alert(1)</script>", degraded: false },
                  confirmed_signals: [],
                  official_deep_links: { gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/" },
                }),
            };
          }
          if (url.endsWith("/citations/verify")) {
            return {
              getResponseCode: () => 200,
              getContentText: () =>
                JSON.stringify({
                  verdict: "expired",
                  citation_exists: true,
                  effective_on_date: false,
                  evidence_pack: {
                    confidence: "high",
                    evidence: [{ doc_number: "01/2021/NĐ-CP", doc_type: "nd" }],
                    warnings: ["Thay thế bởi 168/2025/NĐ-CP từ 2025-07-01."],
                  },
                }),
            };
          }
          if (url.includes("/procedures/2.002043")) {
            // Simulate 302 redirect on procedure call -> must fail closed!
            return {
              getResponseCode: () => 302,
              getContentText: () => "",
            };
          }
          if (url.includes("/hs-codes/85171300")) {
            return {
              getResponseCode: () => 200,
              getContentText: () =>
                JSON.stringify({
                  code: "85171300",
                  code_formatted: "8517.13.00",
                  description_vi: "Điện thoại thông minh",
                  mfn_rate_pct: 0,
                  rates: [{ regime: "MFN", rate_pct: 0 }],
                }),
            };
          }
          return { getResponseCode: () => 404, getContentText: () => "{}" };
        },
      },
    };

    vm.createContext(sandbox);
    vm.runInContext(codeSrc, sandbox, { filename: "Code.gs" });

    // 1. Save API key via CardService action (never echoed in status)
    const testKey = "dos_sk_mock_gas_user_key_556677";
    const saveRes = sandbox.onSaveApiKeyAction({ formInput: { dos_api_key: testKey } });
    assert.ok(!saveRes.notification.text.includes(testKey));
    const status = sandbox.getApiKeyStatus();
    assert.equal(status.configured, true);
    assert.equal(status.source, "user");
    assert.equal(status.masked, "dos_sk_[REDACTED]");

    // 2. Open Gmail message contextual trigger
    const card = sandbox.onGmailMessageOpen({
      gmail: { accessToken: "gmail-msg-token-123", messageId: "msg-589" },
    });
    assert.equal(tokenUsed, "gmail-msg-token-123");
    assert.equal(fetchCalls.length, 4);
    for (const c of fetchCalls) {
      assert.equal(c.options.followRedirects, false, "Every UrlFetchApp call must disable redirects");
      assert.ok(c.url.startsWith("https://api.dos.ai/v1/law/"));
    }

    const cardJson = JSON.stringify(card);
    assert.ok(!cardJson.includes(testKey), "Card must never leak raw API key");
    assert.ok(!cardJson.includes("<script>"), "Card must HTML-escape untrusted script tags");
    assert.ok(cardJson.includes("&lt;script&gt;"));
    assert.ok(cardJson.includes("HOLD"));
    assert.ok(cardJson.includes("168/2025/NĐ-CP"));
    assert.ok(cardJson.includes("Blocked unexpected HTTP 302 redirect"));

    // 3. Clear user API key
    sandbox.onClearApiKeyAction({});
    assert.equal(sandbox.getApiKeyStatus().configured, false);
  });
});
