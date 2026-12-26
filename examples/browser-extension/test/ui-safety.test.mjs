/**
 * Standalone Node 22 test suite for Luat.app MV3 Browser Extension UI safety,
 * CSP hygiene, XSS prevention, bilingual VI/EN parity, and pure DOM builders.
 *
 * Run: `node --test examples/browser-extension/test/ui-safety.test.mjs`
 *
 * @license Apache-2.0
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  I18N as SIDEPANEL_I18N,
  TABS,
  sanitizeExternalHttpsUrl,
  sanitizeOfficialGovDownloadUrl,
  isOfficialPrecedentUrl,
  detectVbhnConsolidation,
  classifyRiskBanner,
  mapPendingLookupToTab,
  parsePlainPositiveNumber,
  redactDisplayText,
  createSafeExternalLink,
  renderResultsToContainer,
} from "../sidepanel/sidepanel.js";

import {
  I18N as OPTIONS_I18N,
  BASE_URL_PRESETS,
  isAllowedApiBaseUrl,
  normalizeBaseUrl,
  resolveBaseUrlFromForm,
  validateOptionsForm,
  redactSecrets,
} from "../options/options.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_ROOT = resolve(__dirname, "..");

const HTML_FILES = [
  resolve(EXT_ROOT, "sidepanel/sidepanel.html"),
  resolve(EXT_ROOT, "options/options.html"),
];

const JS_FILES = [
  resolve(EXT_ROOT, "sidepanel/sidepanel.js"),
  resolve(EXT_ROOT, "options/options.js"),
  resolve(EXT_ROOT, "src/vertical-scanner.mjs"),
];

/**
 * Lightweight mock DOM Document for verifying safe createElement + textContent rendering
 * in Node 22 without any external DOM library.
 */
function createMockDocument() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.attributes = new Map();
      this.childNodes = [];
      this._textContent = "";
    }
    get firstChild() {
      return this.childNodes[0] ?? null;
    }
    get textContent() {
      if (this.childNodes.length === 0) {
        return this._textContent;
      }
      return this._textContent + this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(value) {
      this._textContent = String(value ?? "");
      this.childNodes = [];
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }
    appendChild(node) {
      this.childNodes.push(node);
      return node;
    }
    removeChild(node) {
      const idx = this.childNodes.indexOf(node);
      if (idx >= 0) this.childNodes.splice(idx, 1);
      return node;
    }
    findAll(predicate, acc = []) {
      if (predicate(this)) acc.push(this);
      for (const child of this.childNodes) {
        child.findAll(predicate, acc);
      }
      return acc;
    }
  }

  return {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
}

describe("MV3 HTML CSP & Asset Integrity", () => {
  for (const htmlPath of HTML_FILES) {
    const relName = htmlPath.replace(`${EXT_ROOT}/`, "");
    const html = readFileSync(htmlPath, "utf8");

    it(`${relName} has ZERO inline <script> tags`, () => {
      const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
      const matches = Array.from(html.matchAll(scriptRe));
      assert.ok(matches.length >= 1, `${relName} should load at least one external module script`);
      for (const [, attrs, body] of matches) {
        assert.match(attrs, /\bsrc=["'][^"']+["']/i, `${relName} has <script> without src attribute`);
        assert.equal(body.trim(), "", `${relName} has non-empty inline <script> body`);
      }
    });

    it(`${relName} has ZERO inline on*= event handler attributes or javascript: URIs`, () => {
      assert.doesNotMatch(
        html,
        /\son[a-z]+\s*=/i,
        `${relName} must not contain inline event handlers (on*=)`
      );
      assert.doesNotMatch(html, /javascript:/i, `${relName} must not contain javascript: URIs`);
    });

    it(`${relName} declares light/dark color-scheme meta tag`, () => {
      assert.match(
        html,
        /<meta\s+name=["']color-scheme["']\s+content=["']light dark["']\s*\/?>/i
      );
    });

    it(`${relName} references only existing local <link> and <script> assets`, () => {
      const htmlDir = dirname(htmlPath);
      const assetRe = /<(?:link|script)\b[^>]*\b(?:href|src)=["']([^"']+)["'][^>]*>/gi;
      const matches = Array.from(html.matchAll(assetRe));
      assert.ok(matches.length >= 2, `${relName} should reference both stylesheet and script`);
      for (const [, ref] of matches) {
        assert.ok(!ref.startsWith("http://") && !ref.startsWith("https://"), `Remote asset not allowed in MV3: ${ref}`);
        const resolved = resolve(htmlDir, ref);
        assert.ok(existsSync(resolved), `Referenced asset does not exist: ${ref} (${resolved})`);
      }
    });
  }
});

describe("MV3 JS XSS & Boundary Hygiene", () => {
  const FORBIDDEN_PATTERNS = [
    { name: "eval(", re: /\beval\s*\(/ },
    { name: "new Function", re: /\bnew\s+Function\b/ },
    { name: ".innerHTML", re: /\.innerHTML\b/ },
    { name: ".outerHTML", re: /\.outerHTML\b/ },
    { name: "insertAdjacentHTML", re: /\binsertAdjacentHTML\b/ },
    { name: "document.write", re: /\bdocument\.write\b/ },
    { name: "retired host", re: new RegExp(["law", "dos", "ai"].join("\\."), "i") },
    { name: "internal tenant field", re: new RegExp("tenant_" + "org_id") },
    { name: "real dos_sk_ key", re: new RegExp("dos_" + "sk_(?!\\[REDACTED\\])[A-Za-z0-9_-]{8,}") },
  ];

  for (const jsPath of JS_FILES) {
    const relName = jsPath.replace(`${EXT_ROOT}/`, "");
    const source = readFileSync(jsPath, "utf8");

    it(`${relName} contains ZERO forbidden XSS sinks, boundary leaks, or real API keys`, () => {
      for (const { name, re } of FORBIDDEN_PATTERNS) {
        assert.doesNotMatch(source, re, `${relName} must not contain ${name}`);
      }
    });
  }
});

describe("Bilingual VI/EN I18N Key Parity", () => {
  it("sidepanel.js I18N.vi and I18N.en have 100% matching non-empty keys", () => {
    const viKeys = Object.keys(SIDEPANEL_I18N.vi).sort();
    const enKeys = Object.keys(SIDEPANEL_I18N.en).sort();
    assert.deepEqual(viKeys, enKeys);
    assert.ok(viKeys.length >= 25);
    for (const key of viKeys) {
      assert.equal(typeof SIDEPANEL_I18N.vi[key], "string");
      assert.ok(SIDEPANEL_I18N.vi[key].trim().length > 0, `Empty vi key: ${key}`);
      assert.equal(typeof SIDEPANEL_I18N.en[key], "string");
      assert.ok(SIDEPANEL_I18N.en[key].trim().length > 0, `Empty en key: ${key}`);
    }
  });

  it("options.js I18N.vi and I18N.en have 100% matching non-empty keys", () => {
    const viKeys = Object.keys(OPTIONS_I18N.vi).sort();
    const enKeys = Object.keys(OPTIONS_I18N.en).sort();
    assert.deepEqual(viKeys, enKeys);
    assert.ok(viKeys.length >= 15);
    for (const key of viKeys) {
      assert.equal(typeof OPTIONS_I18N.vi[key], "string");
      assert.ok(OPTIONS_I18N.vi[key].trim().length > 0, `Empty vi key: ${key}`);
      assert.equal(typeof OPTIONS_I18N.en[key], "string");
      assert.ok(OPTIONS_I18N.en[key].trim().length > 0, `Empty en key: ${key}`);
    }
  });
});

describe("URL Sanitizers & Validators", () => {
  it("sanitizeExternalHttpsUrl allows strict HTTPS and blocks unsafe protocols/credentials", () => {
    assert.equal(sanitizeExternalHttpsUrl("https://luat.app/docs"), "https://luat.app/docs");
    assert.equal(sanitizeExternalHttpsUrl("http://luat.app/docs"), null);
    assert.equal(sanitizeExternalHttpsUrl("javascript:alert(1)"), null);
    assert.equal(sanitizeExternalHttpsUrl("data:text/html,<script>alert(1)</script>"), null);
    assert.equal(sanitizeExternalHttpsUrl("https://user:pass@luat.app/docs"), null);
    assert.equal(sanitizeExternalHttpsUrl("https://luat.app:8443/docs"), null);
  });

  it("sanitizeOfficialGovDownloadUrl enforces strict *.gov.vn / vbpl.vn / quochoi.vn HTTPS", () => {
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/files/mau-01.docx"),
      "https://dichvucong.gov.vn/files/mau-01.docx"
    );
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"),
      "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx"
    );
    assert.equal(
      sanitizeOfficialGovDownloadUrl("https://quochoi.vn/vanban/mau.pdf"),
      "https://quochoi.vn/vanban/mau.pdf"
    );
    assert.equal(sanitizeOfficialGovDownloadUrl("http://dichvucong.gov.vn/files/mau.docx"), null);
    assert.equal(sanitizeOfficialGovDownloadUrl("https://gov.vn.evil.com/mau.docx"), null);
    assert.equal(sanitizeOfficialGovDownloadUrl("https://evil-gov.vn/mau.docx"), null);
    assert.equal(sanitizeOfficialGovDownloadUrl("https://vbpl.vn.attacker.io/mau.docx"), null);
    assert.equal(sanitizeOfficialGovDownloadUrl("https://user:pass@vbpl.vn/mau.docx"), null);
  });

  it("isOfficialPrecedentUrl enforces strict https://anle.toaan.gov.vn/", () => {
    assert.equal(isOfficialPrecedentUrl("https://anle.toaan.gov.vn/webcenter/portal/anle/home"), true);
    assert.equal(isOfficialPrecedentUrl("http://anle.toaan.gov.vn/webcenter/portal/anle/home"), false);
    assert.equal(isOfficialPrecedentUrl("https://fake.anle.toaan.gov.vn/al"), false);
    assert.equal(isOfficialPrecedentUrl("https://anle.toaan.gov.vn.evil.com/al"), false);
    assert.equal(isOfficialPrecedentUrl("https://u:p@anle.toaan.gov.vn/al"), false);
  });

  it("isAllowedApiBaseUrl restricts to api.dos.ai, beta-api.dos.ai, and local loopback HTTP", () => {
    assert.equal(isAllowedApiBaseUrl(BASE_URL_PRESETS.production), true);
    assert.equal(isAllowedApiBaseUrl(BASE_URL_PRESETS.beta), true);
    assert.equal(isAllowedApiBaseUrl("http://127.0.0.1:8787/v1/law"), true);
    assert.equal(isAllowedApiBaseUrl("http://localhost:3000/v1/law"), true);
    assert.equal(isAllowedApiBaseUrl("http://api.dos.ai/v1/law"), false);
    assert.equal(isAllowedApiBaseUrl("https://evil.example.com/v1/law"), false);
    assert.equal(isAllowedApiBaseUrl("https://api.dos.ai/v1/law?token=1"), false);
    assert.equal(isAllowedApiBaseUrl("https://api.dos.ai:8443/v1/law"), false);
    assert.equal(isAllowedApiBaseUrl("https://user:pass@api.dos.ai/v1/law"), false);
    assert.equal(normalizeBaseUrl("https://api.dos.ai/v1/law///"), "https://api.dos.ai/v1/law");
  });
});

describe("Domain Helpers: VBHN, Fail-Closed Risk Banner, Pending Lookup & Options Validation", () => {
  it("detectVbhnConsolidation flags consolidated texts and leaves ordinary laws unflagged", () => {
    assert.equal(detectVbhnConsolidation({ doc_type: "vbhn" }), true);
    assert.equal(detectVbhnConsolidation({ is_consolidated: true }), true);
    assert.equal(detectVbhnConsolidation({ consolidated_source_doc_uri: "vn/vbhn/2023/01-vbhn-vpqh" }), true);
    assert.equal(detectVbhnConsolidation({ canonical_uri: "vn/vbhn/2023/01-vbhn-vpqh/art-5" }), true);
    assert.equal(detectVbhnConsolidation({ doc_type: "luat", canonical_uri: "vn/luat/2020/59-2020-qh14" }), false);
  });

  it("classifyRiskBanner fails closed to HOLD on errors, null, HIGH/CRITICAL, or unknown states", () => {
    assert.equal(classifyRiskBanner(null, "timeout").decision, "HOLD");
    assert.equal(classifyRiskBanner(null, null).decision, "HOLD");
    assert.equal(classifyRiskBanner({}).decision, "HOLD");
    assert.equal(classifyRiskBanner({ risk_level: "HIGH" }).decision, "HOLD");
    assert.equal(classifyRiskBanner({ tax_status_code: "03" }).decision, "HOLD");
    assert.equal(classifyRiskBanner({ invoice_verdict: "issued_during_adverse_notice_window" }).decision, "HOLD");
    assert.equal(classifyRiskBanner({ decision: "REFUSE" }).decision, "REFUSE");
    assert.equal(classifyRiskBanner({ insufficient_evidence: true }).decision, "REFUSE");
    assert.equal(classifyRiskBanner({ risk_level: "MEDIUM" }).decision, "WARN");
    assert.equal(classifyRiskBanner({ decision: "BLOCK", risk_level: "LOW" }).decision, "HOLD");
    assert.equal(classifyRiskBanner({ decision: "ALLOW", risk_level: "LOW", notices: [] }).decision, "ALLOW");
  });

  it("mapPendingLookupToTab routes all 7 legal intents accurately", () => {
    assert.equal(TABS.length, 7);
    assert.equal(mapPendingLookupToTab({ intent: "mst", text: "0101234567" }).tab, "risk");
    assert.equal(mapPendingLookupToTab({ intent: "hs_code", text: "8471.30.20" }).tab, "hs");
    assert.equal(mapPendingLookupToTab({ intent: "procedure", text: "2.002043" }).tab, "procedure");
    assert.equal(mapPendingLookupToTab({ menuItemId: "dos-law-compliance", selectionText: "đặt cọc 10%" }).tab, "compliance");
    assert.equal(mapPendingLookupToTab({ intent: "template_id", text: "proc:01" }).tab, "template");
    assert.equal(mapPendingLookupToTab({ intent: "precedent", text: "08/2016/AL" }).tab, "precedent");
    assert.equal(mapPendingLookupToTab({ intent: "canonical_uri", text: "vn/luat/2020/59-2020-qh14" }).tab, "citation");
  });

  it("options form validation & secret redaction work as expected", () => {
    assert.equal(
      resolveBaseUrlFromForm("custom", "http://127.0.0.1:8787/v1/law/"),
      "http://127.0.0.1:8787/v1/law"
    );
    assert.equal(validateOptionsForm({ apiKey: "", baseUrl: BASE_URL_PRESETS.production, hasExistingKey: false }).valid, false);
    assert.equal(validateOptionsForm({ apiKey: "", baseUrl: BASE_URL_PRESETS.production, hasExistingKey: true }).valid, true);
    assert.equal(validateOptionsForm({ apiKey: "secret-token-1234", baseUrl: "https://evil.example/v1/law" }).valid, false);

    const redacted = redactSecrets("Authorization: Bearer topsecret123 failed for mykey-9999", ["mykey-9999"]);
    assert.ok(!redacted.includes("topsecret123"));
    assert.ok(!redacted.includes("mykey-9999"));
    assert.ok(!redactDisplayText("Bearer secret-abc").includes("secret-abc"));
  });
});

describe("Safe DOM Builder & XSS Immunity", () => {
  it("renders untrusted HTML payloads strictly as textContent without creating script nodes", () => {
    const doc = createMockDocument();
    const container = doc.createElement("section");
    const xssPayload = "<img src=x onerror=alert(1)><script>alert('xss')</script>";

    renderResultsToContainer(
      doc,
      container,
      "citation",
      {
        ok: true,
        data: [
          {
            doc_title: xssPayload,
            canonical_uri: "vn/vbhn/2023/01-vbhn-vpqh/art-1",
            effectiveness_status: "effective",
            summary: xssPayload,
          },
        ],
      },
      "vi"
    );

    const scripts = container.findAll((n) => n.tagName === "SCRIPT" || n.tagName === "IMG");
    assert.equal(scripts.length, 0, "Untrusted HTML must never be parsed into DOM elements");
    assert.ok(container.textContent.includes(xssPayload), "Payload must be safely preserved as literal text");

    const notes = container.findAll((n) => n.getAttribute("role") === "note");
    assert.equal(notes.length, 1, "VBHN separation notice must render for consolidated text");
  });

  it("blocks non-.gov.vn template download URLs and non-anle.toaan.gov.vn precedent links", () => {
    const doc = createMockDocument();
    const tplContainer = doc.createElement("section");
    renderResultsToContainer(
      doc,
      tplContainer,
      "template",
      {
        ok: true,
        data: [
          {
            title: "Mẫu 01/GTGT",
            form_code: "01/GTGT",
            source_type: "official_appendix",
            effectiveness_status: "effective",
            download_url: "https://dichvucong.gov.vn/mau-01.docx",
          },
          {
            title: "Phishing form",
            form_code: "99/FAKE",
            source_type: "unknown",
            effectiveness_status: "effective",
            download_url: "https://evil.example.com/malware.exe",
          },
        ],
      },
      "vi"
    );

    const tplLinks = tplContainer.findAll((n) => n.tagName === "A");
    assert.equal(tplLinks.length, 1, "Only valid *.gov.vn HTTPS link may render as <a>");
    assert.equal(tplLinks[0].getAttribute("href"), "https://dichvucong.gov.vn/mau-01.docx");
    assert.equal(tplLinks[0].getAttribute("target"), "_blank");
    assert.equal(tplLinks[0].getAttribute("rel"), "noopener noreferrer");

    const precContainer = doc.createElement("section");
    renderResultsToContainer(
      doc,
      precContainer,
      "precedent",
      {
        ok: true,
        data: [
          {
            precedent_number: "08/2016/AL",
            title: "Án lệ 08",
            source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND01",
          },
          {
            precedent_number: "99/2025/AL",
            title: "Unverified mirror",
            source_url: "https://mirror.example.com/anle-99",
          },
        ],
      },
      "en"
    );
    const precLinks = precContainer.findAll((n) => n.tagName === "A");
    assert.equal(precLinks.length, 1, "Only anle.toaan.gov.vn link may render as <a>");
    assert.equal(precLinks[0].getAttribute("rel"), "noopener noreferrer");
    assert.equal(createSafeExternalLink(doc, { url: "javascript:alert(1)", label: "bad" }), null);
  });

  it("renders fail-closed HOLD risk banner when API returns an error", () => {
    const doc = createMockDocument();
    const container = doc.createElement("section");
    renderResultsToContainer(doc, container, "risk", { ok: false, error: "503 Service Unavailable" }, "vi");
    const alerts = container.findAll((n) => n.getAttribute("role") === "alert");
    assert.equal(alerts.length, 1);
    assert.ok(alerts[0].getAttribute("class").includes("risk-hold"));
    assert.ok(alerts[0].textContent.includes("HOLD"));
  });

  it("renders curated contract placeholders, sections, compliance_notes, and safe .docx badge via createElement/textContent only", () => {
    const doc = createMockDocument();
    const container = doc.createElement("section");
    const xssSnippet = '<img src=x onerror="alert(1)">';
    renderResultsToContainer(
      doc,
      container,
      "template",
      {
        ok: true,
        data: [
          {
            id: "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han",
            title: "Hợp đồng lao động không xác định thời hạn",
            source_type: "curated_contract",
            language: "vi",
            category: "lao-dong-nhan-su",
            effectiveness_status: "valid",
            summary: `Mẫu chuẩn ${xssSnippet}`,
            placeholders: ["{{ten_cong_ty}}", "{{muc_luong_co_ban}}"],
            sections: [
              { heading: "Điều 1. Công việc", body: "Mô tả công việc" },
            ],
            compliance_notes: ["Kiểm tra lương tối thiểu vùng."],
            docx_download_path:
              "/v1/law/templates/curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han/docx",
          },
          {
            id: "curated:evil",
            title: "Tampered path",
            source_type: "curated_contract",
            docx_download_path: "https://evil.example.com/payload.docx",
          },
        ],
      },
      "vi"
    );

    const injected = container.findAll((n) => n.tagName === "IMG" || n.tagName === "SCRIPT");
    assert.equal(injected.length, 0, "Untrusted HTML in curated fields must never become DOM elements");
    assert.ok(container.textContent.includes("{{ten_cong_ty}}"));
    assert.ok(container.textContent.includes("Điều 1. Công việc"));
    assert.ok(container.textContent.includes("Kiểm tra lương tối thiểu vùng."));

    const docxButtons = container.findAll(
      (n) => n.tagName === "BUTTON" && n.getAttribute("data-curated-docx-id") !== null
    );
    assert.equal(docxButtons.length, 1, "Only valid curated .docx path may render a download badge");
    assert.equal(
      docxButtons[0].getAttribute("data-curated-docx-id"),
      "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han"
    );
    assert.ok(
      container.textContent.includes(SIDEPANEL_I18N.vi.templateDocxBlockedNote),
      "Invalid docx_download_path must render blocked notice"
    );

    const autoMapped = mapPendingLookupToTab({
      menuItemId: "dos-law-auto",
      selectionText: "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han",
    });
    assert.equal(autoMapped.tab, "template");
  });

  it("renders HS Code & FTA Tariff results safely with bilingual non-tax disclaimers and routes 8-digit HS without MST/CCCD collisions", () => {
    assert.equal(TABS.includes("hs"), true);
    assert.equal(
      mapPendingLookupToTab({ menuItemId: "dos-law-auto", selectionText: "8471.30.20" }).tab,
      "hs"
    );
    assert.equal(
      mapPendingLookupToTab({ menuItemId: "dos-law-auto", selectionText: "01012100" }).tab,
      "hs"
    );
    assert.equal(
      mapPendingLookupToTab({ menuItemId: "dos-law-auto", selectionText: "0101234567" }).tab,
      "risk"
    );
    assert.equal(
      mapPendingLookupToTab({ menuItemId: "dos-law-auto", selectionText: "001090012345" }).tab,
      "risk"
    );

    const doc = createMockDocument();
    const container = doc.createElement("section");
    const xssPayload = '<img src=x onerror="alert(1)">';

    renderResultsToContainer(
      doc,
      container,
      "hs",
      {
        ok: true,
        data: {
          code: "84713020",
          code_formatted: "8471.30.20",
          description_vi: `Máy tính xách tay ${xssPayload}`,
          mfn_rate_pct: 0,
          best_preferential_rate: { regime: "EVFTA", rate_pct: 0, co_form: "EUR.1" },
          rates: [
            {
              regime: "EVFTA",
              rate_pct: 0,
              co_form: "EUR.1",
              source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
            },
          ],
          children: [
            {
              code: "84713020",
              code_formatted: "8471.30.20",
              description_vi: "Máy tính xách tay",
              mfn_rate_pct: 0,
              best_fta_regime: "EVFTA",
              best_fta_rate_pct: 0,
            },
          ],
          source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
        },
      },
      "en"
    );

    assert.equal(container.findAll((n) => n.tagName === "IMG" || n.tagName === "SCRIPT").length, 0);
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.hsDisclaimerBody));
    assert.ok(container.textContent.includes("8471.30.20"));
    assert.ok(container.textContent.includes("EVFTA"));

    renderResultsToContainer(
      doc,
      container,
      "hs",
      {
        ok: true,
        data: {
          hs_code: "84713020",
          code_formatted: "8471.30.20",
          regime: "EVFTA",
          co_form: "EUR.1",
          cif_value_vnd: 100000000,
          import_duty_rate_pct: 0,
          import_duty_vnd: 0,
          vat_rate_pct: 10,
          vat_vnd: 10000000,
          total_tax_vnd: 10000000,
          landed_cost_vnd: 110000000,
        },
      },
      "vi"
    );
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.vi.hsDisclaimerBody));
    assert.ok(container.textContent.includes("110,000,000 VND"));

    // Rejects Vietnamese dot-grouped thousand-separator numbers (prevents 1000x miscalculation)
    assert.deepEqual(parsePlainPositiveNumber(""), { ok: true, value: undefined });
    assert.deepEqual(parsePlainPositiveNumber("25400"), { ok: true, value: 25400 });
    assert.deepEqual(parsePlainPositiveNumber("25400.5"), { ok: true, value: 25400.5 });
    assert.equal(parsePlainPositiveNumber("25.400").ok, false);
    assert.equal(parsePlainPositiveNumber("100.000").ok, false);
    assert.equal(parsePlainPositiveNumber("100.000.000").ok, false);
    assert.equal(parsePlainPositiveNumber("100,000,000").ok, false);
  });

  it("renders DVCQG TTHC procedures safely with legal-basis drift alerts, dichvucong.gov.vn allowlist & bilingual disclaimers", () => {
    assert.equal(TABS.includes("procedure"), true);
    assert.equal(
      mapPendingLookupToTab({ menuItemId: "dos-law-auto", selectionText: "2.002057" }).tab,
      "procedure"
    );
    assert.equal(
      mapPendingLookupToTab({ menuItemId: "dos-law-auto", selectionText: "1.004628" }).tab,
      "procedure"
    );
    assert.equal(
      mapPendingLookupToTab({ menuItemId: "dos-law-auto", selectionText: "Mã TTHC: 2.002043.H26" }).tab,
      "procedure"
    );
    // Ensure HS, MST, CCCD, and ordinary decimals do not collide with procedure tab
    assert.equal(
      mapPendingLookupToTab({ menuItemId: "dos-law-auto", selectionText: "8471.30.20" }).tab,
      "hs"
    );
    assert.equal(
      mapPendingLookupToTab({ menuItemId: "dos-law-auto", selectionText: "3.141592" }).tab,
      "citation"
    );

    const doc = createMockDocument();
    const container = doc.createElement("section");
    const xssPayload = '<img src=x onerror="alert(1)"><script>evil()</script>';

    renderResultsToContainer(
      doc,
      container,
      "procedure",
      {
        ok: true,
        data: {
          procedure_code: "2.002057",
          name: `Đăng ký doanh nghiệp ${xssPayload}`,
          promulgating_agency_name: "Bộ Kế hoạch và Đầu tư",
          is_full_process: true,
          has_drift_alert: true,
          as_of_date: "2026-12-23",
          source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002057",
          execution_methods: [
            {
              submission_method: "Trực tuyến",
              processing_time: 3,
              processing_time_unit: "ngày làm việc",
              fees: [{ type: "Lệ phí", value: 2.5, currency_name: "USD" }],
            },
          ],
          execution_cases: [
            {
              name: "Trường hợp 1: Đăng ký mới",
              profile_components: [
                { name: "Giấy đề nghị đăng ký doanh nghiệp", original_qty: 1, required: true },
              ],
            },
            {
              name: "Trường hợp 2: Thay đổi nội dung",
              profile_components: [
                { name: "Thông báo thay đổi nội dung đăng ký", original_qty: 1, required: true },
              ],
            },
          ],
          execution_steps: [{ step_order: 1, name: "Nộp hồ sơ", description: "Nộp qua DVCQG" }],
          legal_bases: [
            {
              doc_number: "01/2021/NĐ-CP",
              title: "Nghị định 01/2021/NĐ-CP",
              doc_uri: "vn/nd/2021/01-2021-nd-cp",
              effectiveness_status: "expired",
              drift_alert: true,
              drift_severity: "expired",
              drift_message: `Replaced ${xssPayload}`,
            },
          ],
        },
      },
      "en"
    );

    assert.equal(container.findAll((n) => n.tagName === "IMG" || n.tagName === "SCRIPT").length, 0);
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.procedureDisclaimerBody));
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.procedureDriftAlertTitle));
    assert.ok(container.textContent.includes("01/2021/NĐ-CP"));
    assert.ok(container.textContent.includes("Trường hợp 1: Đăng ký mới"));
    assert.ok(container.textContent.includes("Trường hợp 2: Thay đổi nội dung"));
    assert.ok(container.textContent.includes("2.5 USD"));
    const links = container.findAll((n) => n.tagName === "A");
    assert.equal(links.length, 1);
    assert.ok(links[0].getAttribute("href").startsWith("https://dichvucong.gov.vn/"));

    // Spoofed non-dichvucong.gov.vn URL must be blocked and never rendered as <a>
    renderResultsToContainer(
      doc,
      container,
      "procedure",
      {
        ok: true,
        data: {
          items: [
            {
              procedure_code: "1.004628",
              name: "Thủ tục giả mạo URL",
              source_url: "https://evil.dichvucong.gov.vn/phish",
            },
          ],
        },
      },
      "vi"
    );
    assert.equal(container.findAll((n) => n.tagName === "A").length, 0);
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.vi.procedureBlockedLink));
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.vi.procedureDisclaimerBody));
  });

  it("exposes all 21 HS/FTA regimes and canonical #545 TTHC presets in sidepanel.html and safely renders 4-vertical compliance scans", () => {
    const html = readFileSync(resolve(EXT_ROOT, "sidepanel/sidepanel.html"), "utf8");
    for (const regime of [
      "MFN",
      "NORMAL",
      "EXPORT",
      "VAT",
      "SCT",
      "ATIGA",
      "ACFTA",
      "AJCEP",
      "VJEPA",
      "AKFTA",
      "AANZFTA",
      "AIFTA",
      "VKFTA",
      "VCFTA",
      "VN_EAEU",
      "CPTPP",
      "EVFTA",
      "UKVFTA",
      "RCEP",
      "AHKFTA",
      "VIFTA",
    ]) {
      assert.ok(
        html.includes(`value="${regime}"`),
        `sidepanel.html HS regime dropdown must include ${regime}`
      );
    }
    assert.ok(html.includes('data-procedure-preset="2.002043"'));
    assert.ok(html.includes('data-procedure-preset="1.001193"'));
    assert.ok(html.includes('data-procedure-preset="1.004602"'));

    const doc = createMockDocument();
    const container = doc.createElement("section");
    const xssPayload = '<img src=x onerror="alert(1)"><script>xss()</script>';

    renderResultsToContainer(
      doc,
      container,
      "compliance",
      {
        ok: true,
        data: {
          decision: "HOLD",
          as_of_date: "2026-07-01",
          vbhn_detected: true,
          summary: { total_findings: 1, hold_count: 1, warn_count: 0 },
          detected_tthc_codes: [
            {
              procedure_code: "2.002043",
              name_vi: "Đăng ký thành lập công ty cổ phần",
              name_en: "Enterprise Registration",
              has_drift_alert: true,
              source_url:
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
            },
            {
              procedure_code: "1.001193",
              name_vi: "Đăng ký khai sinh",
              name_en: "Birth Registration",
              has_drift_alert: false,
              source_url: "https://evil.example.com/spoof-dvcqg",
            },
          ],
          detected_hs_codes: [{ code: "84713020", code_formatted: "8471.30.20" }],
          detected_fta_regimes: ["EVFTA", "CPTPP"],
          ecommerce_rate_schedule: {
            goods: { vat_pct: 1, pit_resident_pct: 0.5, pit_non_resident_pct: 1 },
            services: { vat_pct: 5, pit_resident_pct: 2, pit_non_resident_pct: 5 },
            transport_or_attached_services: { vat_pct: 3, pit_resident_pct: 1.5, pit_non_resident_pct: 2 },
          },
          findings: [
            {
              id: "re-deposit",
              vertical: "real_estate",
              decision: "HOLD",
              statute: "29/2023/QH15 Art. 23(5)",
              title_vi: `Đặt cọc vượt 5% ${xssPayload}`,
              title_en: `Deposit exceeds 5% ${xssPayload}`,
              detail_vi: `Chi tiết ${xssPayload}`,
              detail_en: `Details ${xssPayload}`,
              matched_text: `đặt cọc 10% ${xssPayload}`,
              recommended_endpoint: "POST /v1/law/citations/verify",
            },
          ],
        },
      },
      "en"
    );

    assert.equal(container.findAll((n) => n.tagName === "IMG" || n.tagName === "SCRIPT").length, 0);
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.complianceDisclaimerBody));
    assert.ok(container.textContent.includes("Not legal advice, not medical advice, and not tax advice"));
    assert.ok(container.textContent.includes("Enterprise Registration"));
    assert.ok(container.textContent.includes("8471.30.20"));
    assert.ok(container.textContent.includes("EVFTA"));
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.complianceEcommerceRatesHeading2026));
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.complianceRateGoods));
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.complianceRateUnclassifiedFallback));
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.complianceCitProvisionalNote));
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.complianceEcommerceTransitionNote));
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.vbhnNoticeTitle));
    const links = container.findAll((n) => n.tagName === "A");
    assert.equal(links.length, 1, "Only valid https://dichvucong.gov.vn/ link may render");
    assert.ok(links[0].getAttribute("href").startsWith("https://dichvucong.gov.vn/"));

    // Verify Vietnamese disclaimer rendering too
    renderResultsToContainer(
      doc,
      container,
      "compliance",
      {
        ok: true,
        data: { decision: "ALLOW", as_of_date: "2026-07-01", summary: { total_findings: 0 }, findings: [] },
      },
      "vi"
    );
    assert.ok(container.textContent.includes("Không phải tư vấn pháp lý, không phải tư vấn y tế và không phải tư vấn thuế"));

    // Verify live verification errors, live drift escalation, and truncation warning render safely
    renderResultsToContainer(
      doc,
      container,
      "compliance",
      {
        ok: true,
        data: {
          decision: "ALLOW",
          as_of_date: "2026-07-01",
          truncated: true,
          live_verified: false,
          live_skipped_codes: ["TTHC 1.004699"],
          live_verification_errors: ["HS 84713020: 401 Bearer secret_live_tok_999"],
          live_procedures: [
            {
              procedure_code: "2.002057",
              name: `Live Drift ${xssPayload}`,
              has_drift_alert: true,
              source_url:
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002057",
            },
          ],
          summary: { total_findings: 0 },
          findings: [],
        },
      },
      "en"
    );
    assert.equal(container.findAll((n) => n.tagName === "IMG" || n.tagName === "SCRIPT").length, 0);
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.complianceDecisionHold));
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.complianceTruncatedTitle));
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.complianceLiveErrorsHeading));
    assert.ok(container.textContent.includes(SIDEPANEL_I18N.en.complianceLiveSkippedHeading));
    assert.ok(container.textContent.includes("TTHC 1.004699"));
    assert.ok(container.textContent.includes("2.002057"));
    assert.equal(container.textContent.includes("secret_live_tok_999"), false);
  });
});
