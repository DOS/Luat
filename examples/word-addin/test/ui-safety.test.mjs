/**
 * Offline CSP/XSS safety, bilingual VI/EN I18N parity, disclaimer presence,
 * and pure DOM rendering tests for `examples/word-addin/taskpane/`.
 *
 * Run: `node --test examples/word-addin/test/ui-safety.test.mjs`
 *
 * @license Apache-2.0
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_PLAYBOOKS,
  I18N,
  TABS,
  buildCitationCard,
  buildEffectivenessCard,
  buildPlaybookFindingCard,
  buildProceduresCards,
  buildRiskCard,
  createSafeExternalLink,
  renderPlaybookResults,
  renderScanResults,
} from "../taskpane/taskpane.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ADDIN_ROOT = resolve(__dirname, "..");

const HTML_PATH = resolve(ADDIN_ROOT, "taskpane/taskpane.html");
const SOURCE_JS_FILES = [
  resolve(ADDIN_ROOT, "src/core.mjs"),
  resolve(ADDIN_ROOT, "src/api-client.mjs"),
  resolve(ADDIN_ROOT, "src/word-adapter.js.example"),
  resolve(ADDIN_ROOT, "taskpane/taskpane.js"),
  resolve(ADDIN_ROOT, "playbooks/vn-corporate-tech-game.mjs"),
];

const ALLOWED_REMOTE_SCRIPT =
  "https://appsforoffice.microsoft.com/lib/1/hosted/office.js";

/**
 * Minimal mock DOM Document for verifying zero-innerHTML createElement + textContent
 * rendering in Node 22 with zero external dependencies.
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

describe("Task Pane HTML CSP & Asset Hygiene", () => {
  const html = readFileSync(HTML_PATH, "utf8");

  it("has ZERO inline <script> bodies and allows only local scripts + official Office.js", () => {
    const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    const matches = Array.from(html.matchAll(scriptRe));
    assert.ok(matches.length >= 2, "Expected office.js and taskpane.js script tags");

    for (const [, attrs, body] of matches) {
      const srcMatch = attrs.match(/\bsrc=["']([^"']+)["']/i);
      assert.ok(srcMatch, "Every <script> tag must have a src attribute");
      assert.equal(body.trim(), "", "Inline <script> body is forbidden");
      const src = srcMatch[1];
      if (src.startsWith("https://")) {
        assert.equal(
          src,
          ALLOWED_REMOTE_SCRIPT,
          `Unexpected remote script: ${src}`
        );
      } else {
        assert.ok(!src.startsWith("http://"), `Insecure HTTP script forbidden: ${src}`);
        assert.ok(existsSync(resolve(dirname(HTML_PATH), src)), `Missing local script: ${src}`);
      }
    }
  });

  it("has ZERO inline on*= event handlers and ZERO javascript: URIs", () => {
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
    assert.doesNotMatch(html, /javascript:/i);
  });

  it("declares Content-Security-Policy, color-scheme light dark, and local stylesheet", () => {
    assert.match(html, /http-equiv=["']Content-Security-Policy["']/i);
    assert.match(html, /connect-src\s+https:\/\/api\.dos\.ai\s+https:\/\/beta-api\.dos\.ai/i);
    assert.match(html, /<meta\s+name=["']color-scheme["']\s+content=["']light dark["']\s*\/?>/i);
    assert.ok(existsSync(resolve(dirname(HTML_PATH), "taskpane.css")));
  });
});

describe("JS/ESM XSS Sink & Boundary Hygiene", () => {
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

  for (const filePath of SOURCE_JS_FILES) {
    const relName = filePath.replace(`${ADDIN_ROOT}/`, "");
    const source = readFileSync(filePath, "utf8");

    it(`${relName} has ZERO forbidden XSS sinks, boundary leaks, or real API keys`, () => {
      for (const { name, re } of FORBIDDEN_PATTERNS) {
        assert.doesNotMatch(source, re, `${relName} must not contain ${name}`);
      }
    });
  }
});

describe("Bilingual VI/EN Parity & Mandatory Disclaimers", () => {
  it("I18N.vi and I18N.en have 100% matching non-empty keys and explicit disclaimers", () => {
    const viKeys = Object.keys(I18N.vi).sort();
    const enKeys = Object.keys(I18N.en).sort();
    assert.deepEqual(viKeys, enKeys);
    assert.equal(TABS.length, 5);
    assert.ok(TABS.includes("playbook"));
    assert.ok(DEFAULT_PLAYBOOKS["vn-corporate-tech-game"]);
    for (const key of viKeys) {
      assert.ok(I18N.vi[key].trim().length > 0, `Empty vi key: ${key}`);
      assert.ok(I18N.en[key].trim().length > 0, `Empty en key: ${key}`);
    }

    assert.match(I18N.vi.legalDisclaimer, /KHÔNG phải tư vấn pháp lý/i);
    assert.match(I18N.vi.legalDisclaimer, /tư vấn thuế/i);
    assert.match(I18N.vi.legalDisclaimer, /chuyên môn/i);

    assert.match(I18N.en.legalDisclaimer, /NOT constitute legal, tax, or professional advice/i);
    assert.match(I18N.vi.vbhnWarning, /Văn bản hợp nhất/i);
    assert.match(I18N.en.vbhnWarning, /consolidated/i);
  });
});

describe("Safe DOM Rendering (XSS Prevention, VBHN Banner, HOLD/REFUSE Banners)", () => {
  it("renders untrusted XSS payloads strictly as textContent and drops unsafe URLs", () => {
    const doc = createMockDocument();
    const xssPayload = `<script>alert("xss")</script><img src=x onerror=alert(1)>`;

    const card = buildRiskCard(
      doc,
      {
        tax_code: "0312345678",
        overall_status: "high",
        entity_profile: {
          official_name: xssPayload,
          taxpayer_status: "ceased",
          tax_status_code: "03",
        },
        coverage_disclaimers: ["Public bulletins cover GDT & MPI sources only."],
        official_deep_links: {
          evil_js: "javascript:alert(1)",
          non_gov: "https://attacker.example/phish",
          gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
        },
      },
      { lang: "en" }
    );

    // No <script> or <img> elements may be created in DOM
    assert.equal(card.findAll((n) => n.tagName === "SCRIPT").length, 0);
    assert.equal(card.findAll((n) => n.tagName === "IMG").length, 0);

    // Raw text appears escaped/verbatim inside textContent
    assert.ok(card.textContent.includes(xssPayload));

    // Only the official .gov.vn link survives
    const links = card.findAll((n) => n.tagName === "A");
    assert.equal(links.length, 1);
    assert.equal(links[0].getAttribute("href"), "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp");
    assert.equal(links[0].getAttribute("rel"), "noopener noreferrer");

    // HOLD banner and coverage_disclaimers are rendered
    const banners = card.findAll((n) => n.getAttribute("role") === "alert");
    assert.ok(banners.some((b) => b.textContent.includes("HOLD")));
    assert.ok(card.textContent.includes("Public bulletins cover GDT & MPI sources only."));
  });

  it("renders VBHN warning banners, API warnings, skipped-item banner, and REFUSE banners in scan results", () => {
    const doc = createMockDocument();
    const container = doc.createElement("section");

    renderScanResults(
      doc,
      container,
      {
        truncated: true,
        skipped: { citations: 0, canonicalUris: 0, taxCodes: 2, procedureCodes: 0 },
        ambiguousTaxCodes: ["0355555555"],
        citationResults: [
          {
            ok: true,
            input: {
              raw: "Điều 10 và Điều 12 Luật 59/2020/QH14",
              citedArticle: "Điều 10",
              citedDocNumber: "59/2020/QH14",
            },
            data: {
              verdict: "supported",
              citation_exists: true,
              effective_on_date: true,
              is_vbhn: false,
              operative_evidence: [{ doc_type: "luat" }],
              vbhn_evidence: [],
            },
          },
          {
            ok: true,
            input: {
              raw: "Điều 10 và Điều 12 Luật 59/2020/QH14",
              citedArticle: "Điều 12",
              citedDocNumber: "03/VBHN-BTC",
            },
            data: {
              verdict: "partially_supported",
              citation_exists: true,
              effective_on_date: true,
              is_vbhn: true,
              operative_evidence: [],
              vbhn_evidence: [{ doc_type: "vbhn" }],
              evidence_pack: {
                warnings: ["Citation evidence warning from API"],
              },
            },
          },
        ],
        effectivenessResults: [
          {
            ok: true,
            input: "vn/luat/2020/59-2020-qh14",
            data: {
              uri: "vn/luat/2020/59-2020-qh14",
              as_of_date: "2026-12-23",
              effectiveness_status: "effective",
              modifying_edges: [],
              warnings: ["Effectiveness caveat from API"],
              is_vbhn: false,
            },
          },
        ],
        riskResults: [
          {
            ok: true,
            input: "0109999999",
            data: {
              tax_code: "0109999999",
              overall_status: "seller_not_found",
            },
          },
        ],
        procedureResults: [
          {
            ok: true,
            input: "1.000123",
            data: {
              items: [
                {
                  procedure_code: "1.000123",
                  name: "Đăng ký doanh nghiệp",
                  is_ministry: false,
                  is_province: true,
                  is_ward: false,
                  promulgating_agency_name: "Sở KH&ĐT",
                  source_url: "https://dichvucong.gov.vn/p/home/dvc.html",
                },
              ],
            },
          },
        ],
      },
      { lang: "vi" }
    );

    assert.ok(container.textContent.includes("Điều 10 — 59/2020/QH14"));
    assert.ok(container.textContent.includes("Điều 12 — 03/VBHN-BTC"));
    assert.ok(container.textContent.includes("skipped_mst=2"));
    assert.ok(container.textContent.includes("0355555555"));
    assert.ok(container.textContent.includes("text_truncated=true"));
    assert.ok(container.textContent.includes("Văn bản hợp nhất"));
    assert.ok(container.textContent.includes("Citation evidence warning from API"));
    assert.ok(container.textContent.includes("Effectiveness caveat from API"));
    assert.ok(container.textContent.includes("REFUSE"));
    assert.ok(container.textContent.includes("1.000123"));
    assert.ok(container.textContent.includes("Sở KH&ĐT"));
    assert.ok(container.textContent.includes("PROVINCE"));

    assert.equal(createSafeExternalLink(doc, "javascript:alert(1)", "x"), null);
    const dangerCiteCard = buildCitationCard(doc, {
      verdict: "supported",
      citation_exists: true,
      effective_on_date: true,
      evidence_pack: { confidence: "insufficient_evidence" },
    });
    assert.ok(dangerCiteCard.textContent.includes("INSUFFICIENT EVIDENCE"));
    const warnCiteCard = buildCitationCard(doc, {
      verdict: "supported",
      citation_exists: true,
      effective_on_date: null,
    });
    assert.ok(warnCiteCard.textContent.includes("UNVERIFIED DATE"));
    assert.ok(buildEffectivenessCard(doc, { uri: "vn/luat/2020/59-2020-qh14", effectiveness_status: "effective" }) !== null);
    assert.equal(buildProceduresCards(doc, { items: [] }).length, 1);
    const strAgencyCards = buildProceduresCards(doc, {
      items: [
        {
          procedure_code: "2.002043.H26",
          name: "Thủ tục cấp phép",
          promulgating_agency_name: null,
          executing_agencies: "Sở Công Thương TP.HCM",
        },
      ],
    });
    assert.ok(strAgencyCards[0].textContent.includes("Sở Công Thương TP.HCM"));
  });

  it("renders Playbook redline cards safely without XSS and preserves bilingual disclaimer", () => {
    const doc = createMockDocument();
    const container = doc.createElement("section");
    const xssPayload = `<script>alert("playbook")</script><img src=x onerror=alert(2)>`;

    renderPlaybookResults(
      doc,
      container,
      {
        playbookId: "vn-corporate-tech-game",
        playbookVersion: "1.0.0",
        playbookName: "Vietnam Corporate Legal Playbook",
        lang: "en",
        truncated: true,
        summary: {
          totalRulesEvaluated: 15,
          matchedCount: 1,
          passedCount: 1,
          highCount: 1,
          mediumCount: 0,
          lowCount: 0,
          overallRisk: "HIGH",
        },
        findings: [
          {
            ruleId: "fct-gross-up-net-of-tax",
            category: "fct_tax",
            severity: "high",
            mode: "risk_pattern",
            title: `FCT Gross-Up ${xssPayload}`,
            matchedPhrases: ["net of all taxes"],
            matchedExcerpt: `All fees are net of all taxes ${xssPayload}`,
            riskSummary: "Shifts Vietnam FCT onto local payer.",
            redlineSuggestion: "Make fees inclusive of Vietnam FCT.",
            checklist: ["Verify Circular 103/2014/TT-BTC rates."],
            statutoryRefs: [
              {
                doc_number: "103/2014/TT-BTC",
                canonical_uri: "vn/tt/2014/103-2014-tt-btc",
                note: "Verify via API.",
              },
            ],
          },
        ],
        passedRules: [
          {
            ruleId: "nda-perpetual-or-missing-return",
            category: "nda",
            title: "NDA return/destruction",
            matchedSafeguards: ["return or destroy"],
          },
        ],
        disclaimer: I18N.en.legalDisclaimer,
      },
      { lang: "en" }
    );

    assert.equal(container.findAll((n) => n.tagName === "SCRIPT").length, 0);
    assert.equal(container.findAll((n) => n.tagName === "IMG").length, 0);
    assert.ok(container.textContent.includes(xssPayload));
    assert.ok(container.textContent.includes("PLAYBOOK SUMMARY: HIGH"));
    assert.ok(container.textContent.includes("Make fees inclusive of Vietnam FCT."));
    assert.ok(container.textContent.includes("103/2014/TT-BTC"));
    assert.ok(container.textContent.includes("return or destroy"));
    assert.ok(container.textContent.includes("NOT constitute legal, tax, or professional advice"));

    const standaloneCard = buildPlaybookFindingCard(
      doc,
      {
        ruleId: "test-rule",
        severity: "medium",
        title: "Kiểm tra điều khoản",
        riskSummary: "Tóm tắt rủi ro",
        redlineSuggestion: "Đề xuất sửa đổi",
        checklist: ["Mục 1"],
        statutoryRefs: [],
      },
      { lang: "vi" }
    );
    assert.ok(standaloneCard.textContent.includes("Đề xuất sửa đổi"));
  });
});
