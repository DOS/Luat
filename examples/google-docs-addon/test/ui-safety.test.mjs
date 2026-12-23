/**
 * Offline XSS safety, bilingual VI/EN I18N parity, disclaimer presence,
 * and safe DOM rendering tests for `examples/google-docs-addon/Sidebar.html`.
 *
 * Run: `node --test examples/google-docs-addon/test/ui-safety.test.mjs`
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

const SIDEBAR_PATH = resolve(ADDON_ROOT, "Sidebar.html");
const ALL_SOURCE_FILES = [
  resolve(ADDON_ROOT, "Code.gs"),
  resolve(ADDON_ROOT, "PlaybookEngine.gs"),
  SIDEBAR_PATH,
];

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
      if (this.childNodes.length === 0) return this._textContent;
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
      for (const child of this.childNodes) child.findAll(predicate, acc);
      return acc;
    }
  }
  return {
    createElement: (tag) => new MockElement(tag),
  };
}

function loadSidebarExports() {
  const html = readFileSync(SIDEBAR_PATH, "utf8");
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/i);
  assert.ok(scriptMatch, "Expected client script block in Sidebar.html");
  const sandbox = { window: {}, document: {} };
  vm.createContext(sandbox);
  vm.runInContext(scriptMatch[1], sandbox, { filename: "Sidebar.html" });
  return sandbox.window.__DOS_DOCS_SIDEBAR__;
}

describe("Sidebar.html & Apps Script XSS Sink / Security Hygiene", () => {
  const html = readFileSync(SIDEBAR_PATH, "utf8");

  it("has ZERO remote <script src=...>, ZERO inline on*= event handlers, and ZERO javascript: URIs", () => {
    assert.doesNotMatch(html, /<script\b[^>]*\bsrc=/i);
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
    assert.doesNotMatch(html, /javascript:/i);
    assert.match(html, /<meta\s+name=["']color-scheme["']\s+content=["']light dark["']\s*\/?>/i);
  });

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

  for (const filePath of ALL_SOURCE_FILES) {
    const relName = filePath.replace(`${ADDON_ROOT}/`, "");
    const source = readFileSync(filePath, "utf8");

    it(`${relName} has ZERO forbidden XSS sinks, boundary leaks, or hardcoded API keys`, () => {
      for (const { name, re } of FORBIDDEN_PATTERNS) {
        assert.doesNotMatch(source, re, `${relName} must not contain ${name}`);
      }
    });
  }
});

describe("Bilingual VI/EN Parity, Disclaimers & Safe DOM Rendering", () => {
  const sidebar = loadSidebarExports();

  it("I18N.vi and I18N.en have 100% matching non-empty keys and mandatory disclaimers", () => {
    const viKeys = Object.keys(sidebar.I18N.vi).sort();
    const enKeys = Object.keys(sidebar.I18N.en).sort();
    assert.deepEqual(viKeys, enKeys);
    for (const key of viKeys) {
      assert.ok(sidebar.I18N.vi[key].trim().length > 0, `Empty vi key: ${key}`);
      assert.ok(sidebar.I18N.en[key].trim().length > 0, `Empty en key: ${key}`);
    }
    assert.match(sidebar.I18N.vi.legalDisclaimer, /không phải tư vấn pháp lý/i);
    assert.match(sidebar.I18N.vi.legalDisclaimer, /không phải tư vấn thuế/i);
    assert.match(sidebar.I18N.en.legalDisclaimer, /Not legal advice, not tax advice, and not professional advice/i);
  });

  it("renders untrusted XSS payloads strictly via textContent and drops non-DVCQG URLs", () => {
    const doc = createMockDocument();
    const container = doc.createElement("div");
    const xssPayload = `<script>alert("xss")</script><img src=x onerror=alert(1)>`;

    sidebar.renderTthcCards(
      doc,
      container,
      {
        ok: true,
        mode: "search",
        items: [
          {
            procedure_code: "1.000123",
            name: xssPayload,
            promulgating_agency_name: "Bộ Kế hoạch và Đầu tư",
            has_drift_alert: true,
            drifted_bases: [
              {
                doc_number: "01/2021/NĐ-CP",
                drift_severity: "amended",
                drift_message: "Superseded in part",
              },
            ],
            source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
          },
          {
            procedure_code: "1.000999",
            name: "Spoofed link",
            has_drift_alert: false,
            source_url: "https://attacker.example/phish",
          },
        ],
      },
      "en"
    );

    assert.equal(container.findAll((n) => n.tagName === "SCRIPT").length, 0);
    assert.equal(container.findAll((n) => n.tagName === "IMG").length, 0);
    assert.ok(container.textContent.includes(xssPayload));

    const links = container.findAll((n) => n.tagName === "A");
    assert.equal(links.length, 1);
    assert.equal(
      links[0].getAttribute("href"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123"
    );
    assert.equal(links[0].getAttribute("rel"), "noopener noreferrer");

    const alerts = container.findAll((n) => n.getAttribute("role") === "alert");
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].textContent, /DRIFT ALERT/i);
  });

  it("renders canonical URIs, truncation warnings, and HS/FTA tariff rates & landed-cost breakdown", () => {
    const doc = createMockDocument();

    // Canonical URIs + truncation warning
    const citBox = doc.createElement("div");
    sidebar.renderCitationResults(
      doc,
      citBox,
      {
        ok: true,
        truncated: true,
        entities: { citations: [], canonicalUris: ["vn/nd/2020/123-nd-cp"] },
      },
      "en"
    );
    assert.ok(citBox.textContent.includes("vn/nd/2020/123-nd-cp"));
    assert.match(citBox.textContent, /INCOMPLETE/i);

    // Truncated Playbook INCOMPLETE must show truncation warning, never "No playbook redline triggers"
    const pbBox = doc.createElement("div");
    sidebar.renderPlaybookCards(
      doc,
      pbBox,
      {
        playbookName: "Test Playbook",
        truncated: true,
        summary: { overallRisk: "INCOMPLETE", matchedCount: 0, totalRulesEvaluated: 7 },
        findings: [],
      },
      "en"
    );
    assert.match(pbBox.textContent, /INCOMPLETE/i);
    assert.ok(!pbBox.textContent.includes("No playbook redline triggers"));

    // HS detail & calculate rendering
    const hsBox = doc.createElement("div");
    sidebar.renderHsResults(doc, hsBox, {
      ok: true,
      mode: "detail",
      detail: {
        code: "09012110",
        code_formatted: "0901.21.10",
        description_vi: "Cà phê rang",
        mfn_rate_pct: 15,
        best_fta_regime: "EVFTA",
        best_fta_rate_pct: 0,
        rates: [{ regime: "EVFTA", rate_pct: 0, co_form: "EUR.1", valid_range: ["2026-01-01", "2026-12-31"] }],
      },
    });
    assert.match(hsBox.textContent, /EVFTA: 0% \(C\/O: EUR\.1\)/);

    sidebar.renderHsResults(doc, hsBox, {
      ok: true,
      mode: "calculate",
      calculation: {
        code_formatted: "0901.21.10",
        regime: "EVFTA",
        cif_value_vnd: 255000000,
        import_duty_vnd: 0,
        sct_vnd: 0,
        vat_vnd: 25500000,
        total_tax_vnd: 25500000,
        landed_cost_vnd: 280500000,
      },
    });
    assert.match(hsBox.textContent, /Landed Cost \(VND\): 280500000/);
  });

  it("initUi clears stale Playbook state on selection read, ignores out-of-order responses, and keeps truncation sticky across edits", () => {
    const html = readFileSync(SIDEBAR_PATH, "utf8");
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/i);
    assert.ok(scriptMatch);

    const elements = new Map();
    function makeEl(id, tag = "div") {
      const listeners = new Map();
      const el = {
        id,
        tagName: tag.toUpperCase(),
        value: "",
        disabled: false,
        attributes: new Map(),
        childNodes: [],
        _textContent: "",
        classList: { toggle: () => true },
        get firstChild() {
          return this.childNodes[0] ?? null;
        },
        get textContent() {
          return this.childNodes.length === 0
            ? this._textContent
            : this._textContent + this.childNodes.map((c) => c.textContent).join("");
        },
        set textContent(v) {
          this._textContent = String(v ?? "");
          this.childNodes = [];
        },
        setAttribute(k, v) {
          this.attributes.set(k, String(v));
        },
        getAttribute(k) {
          return this.attributes.get(k) ?? null;
        },
        appendChild(n) {
          this.childNodes.push(n);
          return n;
        },
        removeChild(n) {
          const i = this.childNodes.indexOf(n);
          if (i >= 0) this.childNodes.splice(i, 1);
          return n;
        },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        dispatch(type) {
          for (const fn of listeners.get(type) || []) {
            fn({ currentTarget: this });
          }
        },
      };
      if (id) elements.set(id, el);
      return el;
    }

    const ids = [
      "app-title", "btn-lang", "btn-settings", "settings-box", "lbl-api-key", "input-api-key",
      "btn-save-key", "btn-clear-key", "key-status", "tab-citations", "tab-playbook", "tab-hs",
      "tab-tthc", "btn-read-doc", "btn-pb-read-doc", "btn-scan-citations", "btn-run-playbook",
      "btn-insert-note", "btn-hs-lookup", "btn-hs-calc", "btn-tthc-lookup", "lbl-clause",
      "lbl-pb-text", "lbl-hs-query", "lbl-hs-regime", "lbl-hs-cif", "lbl-tthc-query",
      "lbl-tthc-level", "footer-disclaimer", "input-clause", "input-pb-text", "input-hs-query",
      "select-hs-regime", "input-hs-cif", "select-hs-currency", "input-hs-fx", "input-tthc-query",
      "select-tthc-level", "results-citations", "results-playbook", "results-hs", "results-tthc",
    ];
    for (const id of ids) makeEl(id);

    const pendingAudits = [];
    let nextSelectionResp = { ok: true, text: "Truncated clause...", truncated: true };
    const auditOptsReceived = [];

    function makeRunner() {
      let okCb = () => {};
      let errCb = () => {};
      const runner = {
        withSuccessHandler(fn) { okCb = fn; return runner; },
        withFailureHandler(fn) { errCb = fn; return runner; },
        getSelectedDocumentText() { okCb(nextSelectionResp); },
        runPlaybookAudit(_text, opts) {
          auditOptsReceived.push(opts);
          pendingAudits.push({ okCb, errCb });
        },
      };
      return runner;
    }

    const mockDoc = {
      getElementById: (id) => elements.get(id),
      querySelectorAll: () => [],
      createElement: (tag) => makeEl("", tag),
      addEventListener: () => {},
    };
    const sandbox = {
      window: {},
      document: mockDoc,
      google: { script: { get run() { return makeRunner(); } } },
    };
    vm.createContext(sandbox);
    vm.runInContext(scriptMatch[1], sandbox, { filename: "Sidebar.html" });
    const ui = sandbox.window.__DOS_DOCS_SIDEBAR__;
    ui.initUi();

    // 1. Truncated selection read -> edit text slightly -> truncation flag must stay true
    elements.get("btn-pb-read-doc").dispatch("click");
    assert.equal(ui.state.selectionTruncatedPlaybook, true);
    elements.get("input-pb-text").value = "Truncated clause edited";
    elements.get("input-pb-text").dispatch("input");
    assert.equal(ui.state.selectionTruncatedPlaybook, true);

    // 2. Start audit #1, then edit text before #1 resolves -> late response #1 must be ignored
    elements.get("btn-run-playbook").dispatch("click");
    assert.equal(auditOptsReceived[0].inputTruncated, true);
    elements.get("input-pb-text").value = "Different contract text";
    elements.get("input-pb-text").dispatch("input");
    pendingAudits[0].okCb({
      ok: true,
      playbookName: "Old",
      summary: { overallRisk: "CLEAR", matchedCount: 0, totalRulesEvaluated: 7 },
      findings: [],
    });
    assert.equal(ui.state.lastPlaybookEval, null);
    assert.equal(elements.get("btn-insert-note").disabled, true);

    // 3. Complete audit #2, then read a new selection -> must clear lastPlaybookEval & disable insert button
    elements.get("btn-run-playbook").dispatch("click");
    pendingAudits[1].okCb({
      ok: true,
      playbookName: "Current",
      summary: { overallRisk: "HIGH", matchedCount: 1, totalRulesEvaluated: 7 },
      findings: [],
    });
    assert.ok(ui.state.lastPlaybookEval !== null);
    assert.equal(elements.get("btn-insert-note").disabled, false);

    nextSelectionResp = { ok: true, text: "Fresh untruncated selection", truncated: false };
    elements.get("btn-pb-read-doc").dispatch("click");
    assert.equal(ui.state.lastPlaybookEval, null);
    assert.equal(ui.state.selectionTruncatedPlaybook, false);
    assert.equal(elements.get("btn-insert-note").disabled, true);
  });
});
