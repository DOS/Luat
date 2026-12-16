import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { buildDocsSite, verifyBuiltDocsSite } from "../scripts/build-docs-site.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

function createMiniDom(html) {
  const embeddedMatch = html.match(
    /<script id="portal-data" type="application\/json">([\s\S]*?)<\/script>/
  );
  if (!embeddedMatch) {
    throw new Error("Built index.html missing #portal-data script block");
  }
  const portalDataJson = embeddedMatch[1].replace(/<\\\/script/gi, "</script");

  const idRegistry = new Map();

  class MiniClassList {
    constructor(el) {
      this.el = el;
      this._set = new Set();
    }
    _syncFromAttr(val) {
      this._set = new Set(String(val || "").split(/\s+/).filter(Boolean));
    }
    _writeToAttr() {
      const joined = [...this._set].join(" ");
      if (joined) this.el._attrs.set("class", joined);
      else this.el._attrs.delete("class");
    }
    add(...names) {
      for (const n of names) if (n) this._set.add(n);
      this._writeToAttr();
    }
    remove(...names) {
      for (const n of names) this._set.delete(n);
      this._writeToAttr();
    }
    toggle(name, force) {
      const shouldAdd = force !== undefined ? Boolean(force) : !this._set.has(name);
      if (shouldAdd) this._set.add(name);
      else this._set.delete(name);
      this._writeToAttr();
      return shouldAdd;
    }
    contains(name) {
      return this._set.has(name);
    }
  }

  class MiniElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.nodeType = 1;
      this.children = [];
      this.parentNode = null;
      this._attrs = new Map();
      this._listeners = new Map();
      this._text = "";
      this.value = "";
      this.checked = false;
      this.hidden = false;
      this.classList = new MiniClassList(this);
      this.style = {};
      const self = this;
      this.dataset = new Proxy(
        {},
        {
          get(_target, prop) {
            if (typeof prop !== "string") return undefined;
            const attrName = "data-" + prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
            return self._attrs.get(attrName);
          },
          set(_target, prop, val) {
            if (typeof prop !== "string") return false;
            const attrName = "data-" + prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
            self.setAttribute(attrName, String(val));
            return true;
          },
        }
      );
    }
    get id() {
      return this._attrs.get("id") || "";
    }
    set id(val) {
      this.setAttribute("id", val);
    }
    get className() {
      return this._attrs.get("class") || "";
    }
    set className(val) {
      this.setAttribute("class", val);
    }
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this.children
        .map((c) => (typeof c === "string" ? c : c.textContent))
        .join("");
    }
    set textContent(val) {
      this.children = [];
      this._text = String(val ?? "");
    }
    get innerText() {
      return this.textContent;
    }
    setAttribute(name, val) {
      const key = String(name).toLowerCase();
      const str = String(val);
      if (key === "id") {
        const prev = this._attrs.get("id");
        if (prev && idRegistry.get(prev) === this) idRegistry.delete(prev);
        if (str) idRegistry.set(str, this);
      }
      if (key === "class") {
        this.classList._syncFromAttr(str);
      }
      if (key === "hidden") {
        this.hidden = true;
      }
      if (key === "value" && (this.tagName === "INPUT" || this.tagName === "TEXTAREA" || this.tagName === "OPTION")) {
        this.value = str;
      }
      this._attrs.set(key, str);
    }
    getAttribute(name) {
      const key = String(name).toLowerCase();
      if (key === "hidden" && this.hidden) return "";
      return this._attrs.has(key) ? this._attrs.get(key) : null;
    }
    hasAttribute(name) {
      const key = String(name).toLowerCase();
      if (key === "hidden") return Boolean(this.hidden) || this._attrs.has(key);
      return this._attrs.has(key);
    }
    removeAttribute(name) {
      const key = String(name).toLowerCase();
      if (key === "id") {
        const prev = this._attrs.get("id");
        if (prev && idRegistry.get(prev) === this) idRegistry.delete(prev);
      }
      if (key === "hidden") {
        this.hidden = false;
      }
      this._attrs.delete(key);
    }
    append(...nodes) {
      for (const node of nodes) {
        if (node === null || node === undefined || node === false) continue;
        if (typeof node === "string") {
          this.children.push({ nodeType: 3, textContent: node });
        } else {
          node.parentNode = this;
          this.children.push(node);
          this._registerSubtreeIds(node);
        }
      }
      if (this.tagName === "SELECT") {
        const firstOpt = this.children.find((c) => c.tagName === "OPTION");
        if (firstOpt && !this.value) this.value = firstOpt.value;
      }
    }
    _registerSubtreeIds(node) {
      if (!node || node.nodeType !== 1) return;
      if (node.id) idRegistry.set(node.id, node);
      for (const child of node.children || []) {
        this._registerSubtreeIds(child);
      }
    }
    _unregisterSubtreeIds(node) {
      if (!node || node.nodeType !== 1) return;
      if (node.id && idRegistry.get(node.id) === node) idRegistry.delete(node.id);
      for (const child of node.children || []) {
        this._unregisterSubtreeIds(child);
      }
    }
    replaceChildren(...nodes) {
      for (const child of this.children) {
        this._unregisterSubtreeIds(child);
      }
      this.children = [];
      this._text = "";
      this.append(...nodes);
    }
    remove() {
      if (!this.parentNode) return;
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this._unregisterSubtreeIds(this);
      this.parentNode = null;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    dispatchEvent(event) {
      event.target = event.target || this;
      event.preventDefault = event.preventDefault || (() => {
        event.defaultPrevented = true;
      });
      const list = this._listeners.get(event.type) || [];
      for (const fn of list) {
        fn.call(this, event);
      }
      return !event.defaultPrevented;
    }
    click() {
      this.dispatchEvent({ type: "click", target: this });
    }
    focus() {
      document.activeElement = this;
    }
    matches(selector) {
      return matchesSelector(this, selector);
    }
    closest(selector) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchesSelector(cur, selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
    querySelectorAll(selector) {
      const results = [];
      const walk = (node) => {
        for (const child of node.children || []) {
          if (child.nodeType !== 1) continue;
          if (matchesSelector(child, selector)) results.push(child);
          walk(child);
        }
      };
      walk(this);
      return results;
    }
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const sibs = this.parentNode.children.filter((c) => c.nodeType === 1);
      const idx = sibs.indexOf(this);
      return idx >= 0 && idx + 1 < sibs.length ? sibs[idx + 1] : null;
    }
    get offsetWidth() {
      return 100;
    }
  }

  function matchesSingleSelector(el, sel) {
    const s = sel.trim();
    if (!s) return false;
    if (s.startsWith("#")) return el.id === s.slice(1);
    const attrOnly = s.match(/^\[([^=\]]+)(?:=["']?([^"'\]]*)["']?)?\]$/);
    if (attrOnly) {
      const attrVal = el.getAttribute(attrOnly[1]);
      if (attrVal === null) return false;
      return attrOnly[2] !== undefined ? attrVal === attrOnly[2] : true;
    }
    const dotAttr = s.match(/^\.([A-Za-z0-9_-]+)\[([^=\]]+)(?:=["']?([^"'\]]*)["']?)?\]$/);
    if (dotAttr) {
      if (!el.classList.contains(dotAttr[1])) return false;
      const attrVal = el.getAttribute(dotAttr[2]);
      if (attrVal === null) return false;
      return dotAttr[3] !== undefined ? attrVal === dotAttr[3] : true;
    }
    if (s.startsWith(".")) return el.classList.contains(s.slice(1));
    const tagAttr = s.match(/^([a-z0-9]+)\[([^=\]]+)(?:\^=["']?([^"'\]]*)["']?|=["']?([^"'\]]*)["']?)?\]$/i);
    if (tagAttr) {
      if (el.tagName !== tagAttr[1].toUpperCase()) return false;
      const attrVal = el.getAttribute(tagAttr[2]);
      if (attrVal === null) return false;
      if (tagAttr[3] !== undefined) return attrVal.startsWith(tagAttr[3]);
      if (tagAttr[4] !== undefined) return attrVal === tagAttr[4];
      return true;
    }
    return el.tagName === s.toUpperCase();
  }

  function matchesSelector(el, selector) {
    return selector.split(",").some((part) => matchesSingleSelector(el, part));
  }

  const root = new MiniElement("html");
  root.lang = "vi";
  const head = new MiniElement("head");
  const body = new MiniElement("body");
  root.append(head, body);

  // Parse all elements from static HTML reliably for test interaction
  const metaTheme = new MiniElement("meta");
  metaTheme.setAttribute("name", "color-scheme");
  metaTheme.setAttribute("content", "light dark");
  head.append(metaTheme);

  const portalDataScript = new MiniElement("script");
  portalDataScript.setAttribute("id", "portal-data");
  portalDataScript.setAttribute("type", "application/json");
  portalDataScript.textContent = portalDataJson;
  body.append(portalDataScript);

  // Build a genuine nested MiniElement tree from HTML using a lightweight stack parser
  const VOID_TAGS = new Set(["meta", "link", "br", "hr", "img", "input", "source", "track", "wbr", "path"]);
  const attrRe = /([A-Za-z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  const tokenRe =
    /<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<!--[\s\S]*?-->|<\/([a-z0-9]+)\s*>|<([a-z0-9]+)\b([^>]*?)(\/?)>/gi;
  const stack = [body];
  let lastIndex = 0;

  for (const m of html.matchAll(tokenRe)) {
    const rawText = html.slice(lastIndex, m.index);
    lastIndex = m.index + m[0].length;
    const currentParent = stack[stack.length - 1];
    if (rawText && currentParent) {
      const trimmed = rawText.replace(/\s+/g, " ");
      if (trimmed.trim()) {
        currentParent.append(trimmed.trim());
      }
    }

    if (
      m[0].startsWith("<!--") ||
      /^<script\b/i.test(m[0]) ||
      /^<style\b/i.test(m[0])
    ) {
      continue;
    }
    if (m[1]) {
      const closeTag = m[1].toLowerCase();
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tagName.toLowerCase() === closeTag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const openTag = m[2].toLowerCase();
    const rawAttrs = m[3] || "";
    const selfClosing = m[4] === "/" || VOID_TAGS.has(openTag);
    if (openTag === "html" || openTag === "head" || openTag === "body") continue;

    const attrs = [];
    for (const am of rawAttrs.matchAll(attrRe)) {
      if (!am[1]) continue;
      const val = am[2] ?? am[3] ?? am[4] ?? "";
      attrs.push([am[1], val]);
    }

    const node = new MiniElement(openTag);
    for (const [k, v] of attrs) {
      node.setAttribute(k, v);
    }
    if (currentParent) currentParent.append(node);
    if (!selfClosing) {
      stack.push(node);
    }
  }

  const docListeners = new Map();
  const document = {
    documentElement: root,
    head,
    body,
    title: "",
    activeElement: null,
    createElement(tag) {
      return new MiniElement(tag);
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text) };
    },
    getElementById(id) {
      return idRegistry.get(String(id)) || null;
    },
    querySelector(selector) {
      if (selector === 'meta[name="color-scheme"]') return metaTheme;
      return root.querySelector(selector);
    },
    querySelectorAll(selector) {
      return root.querySelectorAll(selector);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };

  return { document, portalData: JSON.parse(portalDataJson) };
}

function bootPortalInVm(html, appJs) {
  const { document, portalData } = createMiniDom(html);
  const storageMap = new Map();
  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };
  const windowObj = {
    location: { search: "" },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
  };
  const context = {
    document,
    window: windowObj,
    localStorage,
    crypto: webcrypto,
    TextEncoder,
    URL,
    URLSearchParams,
    Date,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    WeakMap,
    JSON,
    Math,
    Boolean,
    Error,
    RegExp,
    Promise,
    console,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (cb) => cb(),
    navigator: {},
    CommandEvent: function CommandEvent() {},
    // Explicitly omit fetch, XMLHttpRequest, WebSocket, EventSource to prove 0 network dependency
  };
  context.globalThis = context;
  vm.runInNewContext(appJs, context, { filename: "site/app.js" });
  return {
    document,
    portalData,
    portal: context.__DOS_LUAT_PORTAL__,
  };
}

describe("DOS/Luat Offline Interactive API & MCP Sandbox Explorer", () => {
  it("builds cleanly, keeps llms.txt / llms-full.txt synced, and satisfies zero-network security invariants", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-test-"));
    try {
      const { data } = buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const errors = verifyBuiltDocsSite({ outDir: tempOut, checkSrcLlms: true });
      assert.deepEqual(errors, [], `Build verification errors: ${errors.join("; ")}`);
      assert.equal(data.meta.counts.restOpsTotal, 19);
      assert.equal(data.meta.counts.mcpToolsTotal, 11);

      const builtHtml = readFileSync(join(tempOut, "index.html"), "utf8");
      const siteCss = readFileSync(join(REPO_ROOT, "site/styles.css"), "utf8");
      const siteJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const llmsTxt = readFileSync(join(REPO_ROOT, "site/llms.txt"), "utf8");
      const llmsFullTxt = readFileSync(join(REPO_ROOT, "site/llms-full.txt"), "utf8");

      assert.ok(siteCss.includes("--brand-green: #0aa06e"));
      assert.ok(siteCss.includes("--brand-obsidian: #0b1412"));
      assert.ok(builtHtml.includes("#0AA06E"));
      assert.ok(llmsTxt.includes("Sandbox Explorer"));
      assert.ok(llmsFullTxt.includes("Sandbox Explorer"));

      // Critical security invariants
      assert.equal(
        /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b|navigator\.sendBeacon\b/.test(siteJs),
        false,
        "site/app.js must contain zero network call identifiers or calls"
      );
      assert.equal(/\blaw\.dos\.ai\b/i.test(builtHtml), false);
      assert.equal(/\blaw\.dos\.ai\b/i.test(siteJs), false);
      assert.equal(/\blaw\.dos\.ai\b/i.test(siteCss), false);
      assert.equal(/dos_sk_[A-Za-z0-9]{20,}/.test(siteJs), false);
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("ensures all static data-i18n keys in site/index.html have both VI and EN translations", () => {
    const html = readFileSync(join(REPO_ROOT, "site/index.html"), "utf8");
    const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
    const keys = new Set();
    for (const match of html.matchAll(/data-i18n(?:-(?:aria|placeholder))?="([^"]+)"/g)) {
      keys.add(match[1]);
    }
    assert.ok(keys.size > 40);
    const i18nEnBlock = appJs.slice(appJs.indexOf("    en: {"), appJs.indexOf("  const state = {"));
    const i18nViBlock = appJs.slice(appJs.indexOf("    vi: {"), appJs.indexOf("    en: {"));
    for (const key of keys) {
      assert.ok(i18nViBlock.includes(`${key}:`), `Missing VI translation for data-i18n="${key}"`);
      assert.ok(i18nEnBlock.includes(`${key}:`), `Missing EN translation for data-i18n="${key}"`);
    }
  });

  it("preserves all existing interactive playgrounds & JS functions while booting offline in VM", async () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-vm-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const { document, portal } = bootPortalInVm(html, appJs);

      // Existing functions preserved
      assert.equal(typeof portal.renderSnippetGenerator, "function");
      assert.equal(typeof portal.parseAndValidateCanonicalUri, "function");
      assert.equal(typeof portal.computeBrowserHmacSha256, "function");
      assert.equal(typeof portal.constantTimeEqual, "function");

      // Existing DOM elements intact
      for (const id of [
        "interactive-tools",
        "snippet-generator",
        "snippet-target-select",
        "snippet-code-output",
        "uri-input",
        "uri-inspector-output",
        "wh-secret",
        "wh-timestamp",
        "wh-body",
        "wh-signature-input",
        "wh-tester-output",
      ]) {
        assert.ok(document.getElementById(id), `Missing existing element #${id}`);
      }

      // Verify existing URI validator and Web Crypto HMAC work
      const validUri = portal.parseAndValidateCanonicalUri("vn/nd/2020/123-nd-cp/art-10/cl-2");
      assert.equal(validUri.valid, true);
      assert.equal(validUri.parsed.nodeType, "clause");
      const invalidUri = portal.parseAndValidateCanonicalUri("vn/nd/2020/123-nd-cp/cl-2/art-10");
      assert.equal(invalidUri.valid, false);
      assert.equal(portal.constantTimeEqual("v1=abc", "v1=abc"), true);
      assert.equal(portal.constantTimeEqual("v1=abc", "v1=abd"), false);
      const hmac = await portal.computeBrowserHmacSha256("whsec_example_local_test_only", "1765350000.{}");
      assert.equal(hmac.available, true);
      assert.match(hmac.signature, /^v1=[0-9a-f]{64}$/);
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("supports all 19 REST routes and 13 MCP targets (11 tools + initialize + tools/list) with Prod/Beta toggle and schema-valid EvidencePacks", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-sim-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const evidenceSchema = JSON.parse(
        readFileSync(join(REPO_ROOT, "specs/evidence-pack.schema.json"), "utf8")
      );
      const { document, portal } = bootPortalInVm(html, appJs);

      const restTargets = portal.getSandboxTargets("rest");
      const mcpTargets = portal.getSandboxTargets("mcp");
      assert.equal(restTargets.length, 19);
      assert.equal(mcpTargets.length, 13);
      assert.deepEqual(
        Array.from(mcpTargets.slice(0, 2).map((t) => t.id)),
        ["initialize", "tools/list"]
      );

      // Verify every single REST route simulates cleanly in both Prod & Beta
      for (const route of restTargets) {
        const defaults = portal.getDefaultSandboxValues("rest", route.id);
        const simProd = portal.simulateSandboxExecution("rest", route.id, defaults, "prod");
        assert.equal(simProd.ok, true, `REST ${route.id} failed default simulation`);
        assert.ok(simProd.rawRequestText.includes("https://api.dos.ai/v1/law"));
        assert.ok(simProd.rawRequestText.includes("Authorization: Bearer $DOS_API_KEY"));
        assert.equal(/\blaw\.dos\.ai\b/i.test(simProd.rawRequestText), false);

        const simBeta = portal.simulateSandboxExecution("rest", route.id, defaults, "beta");
        assert.ok(simBeta.rawRequestText.includes("https://beta-api.dos.ai/v1/law"));

        for (const cmdKey of ["curl", "cli", "typescript", "python", "go"]) {
          assert.ok(
            simProd.commands[cmdKey].includes("$DOS_API_KEY"),
            `REST ${route.id} ${cmdKey} command missing $DOS_API_KEY`
          );
          assert.ok(
            simBeta.commands[cmdKey].includes("beta-api.dos.ai"),
            `REST ${route.id} beta ${cmdKey} command missing beta-api.dos.ai`
          );
        }

        if (simProd.evidencePack) {
          for (const reqKey of evidenceSchema.required) {
            assert.ok(
              reqKey in simProd.evidencePack,
              `REST ${route.id} EvidencePack missing ${reqKey}`
            );
          }
          assert.ok(simProd.evidencePack.evidence.length >= 1);
          const ev = simProd.evidencePack.evidence[0];
          for (const evKey of evidenceSchema.$defs.EvidenceItem.required) {
            assert.ok(evKey in ev, `REST ${route.id} EvidenceItem missing ${evKey}`);
          }
        }
      }

      // Verify every single MCP target (initialize, tools/list, and all 11 tools) simulates cleanly
      for (const tool of mcpTargets) {
        const defaults = portal.getDefaultSandboxValues("mcp", tool.id);
        const simProd = portal.simulateSandboxExecution("mcp", tool.id, defaults, "prod");
        assert.equal(simProd.ok, true, `MCP ${tool.id} failed default simulation`);
        assert.equal(simProd.responseBody.jsonrpc, "2.0");
        assert.ok(simProd.rawRequestText.includes("https://api.dos.ai/mcp/law"));
        assert.ok(simProd.rawRequestText.includes("MCP-Protocol-Version: 2025-03-26"));

        const simBeta = portal.simulateSandboxExecution("mcp", tool.id, defaults, "beta");
        assert.ok(simBeta.rawRequestText.includes("https://beta-api.dos.ai/mcp/law"));
        for (const cmdKey of ["curl", "cli", "typescript", "python", "go"]) {
          assert.ok(
            simBeta.commands[cmdKey].includes("beta-api.dos.ai"),
            `MCP ${tool.id} beta ${cmdKey} command missing beta-api.dos.ai`
          );
          assert.ok(
            simBeta.commands[cmdKey].includes("$DOS_API_KEY"),
            `MCP ${tool.id} beta ${cmdKey} command missing $DOS_API_KEY`
          );
        }
      }

      // DOM mode switch test: REST (19) -> MCP (13)
      const selectEl = document.getElementById("sandbox-target-select");
      assert.equal(selectEl.children.length, 19);
      document.getElementById("sandbox-mode-mcp").click();
      assert.equal(document.getElementById("sandbox-mode-mcp").getAttribute("aria-pressed"), "true");
      assert.equal(document.getElementById("sandbox-mode-rest").getAttribute("aria-pressed"), "false");
      assert.equal(selectEl.children.length, 13);
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders visual EvidencePack cards, Raw Request/Response JSON tabs, command tabs, and EN/VI bilingual toggle in DOM", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-dom-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const { document, portal } = bootPortalInVm(html, appJs);

      // Default REST searchLaws renders EvidencePack cards
      const evidenceView = document.getElementById("sandbox-evidence-view");
      const cards = evidenceView.querySelectorAll(".evidence-card");
      assert.ok(cards.length >= 1, "Expected rendered EvidencePack cards");
      const evidenceText = evidenceView.textContent;
      assert.ok(evidenceText.includes("tier: gold"));
      assert.ok(evidenceText.includes("vn/nd/2020/123-nd-cp/art-10/cl-2"));
      assert.ok(evidenceText.includes("01950000-0000-7000-8000-000000000001"));
      assert.ok(evidenceText.includes("2022-07-01"));
      assert.ok(evidenceText.includes("https://vanban.chinhphu.vn/"));

      // Temporal check: updating as_of_date to 2026-07-15 marks 123/2020/ND-CP expired with warnings
      const asOfInput = document.getElementById("sandbox-field-as_of_date");
      assert.ok(asOfInput);
      asOfInput.value = "2026-07-15";
      asOfInput.dispatchEvent({ type: "input", target: asOfInput });
      assert.ok(evidenceView.textContent.includes("expired"));
      assert.ok(evidenceView.textContent.includes("254/2026/ND-CP"));

      // Raw Request / Response JSON tab switching
      const reqTab = document.getElementById("sandbox-tab-raw-request");
      const resTab = document.getElementById("sandbox-tab-raw-response");
      const reqPanel = document.getElementById("sandbox-panel-raw-request");
      const resPanel = document.getElementById("sandbox-panel-raw-response");
      assert.equal(reqTab.getAttribute("aria-selected"), "true");
      assert.equal(reqPanel.hidden, false);
      assert.equal(resPanel.hidden, true);
      resTab.click();
      assert.equal(resTab.getAttribute("aria-selected"), "true");
      assert.equal(reqPanel.hidden, true);
      assert.equal(resPanel.hidden, false);
      assert.ok(
        document.getElementById("sandbox-raw-response-output").textContent.includes('"query_as_of_date": "2026-07-15"')
      );

      // Prod -> Beta & command tab switching
      document.getElementById("sandbox-env-beta").click();
      document.getElementById("sandbox-cmd-tab-typescript").click();
      const tsOut = document.getElementById("sandbox-command-output").textContent;
      assert.ok(tsOut.includes("https://beta-api.dos.ai/v1/law"));
      assert.ok(tsOut.includes("process.env.DOS_API_KEY!"));

      document.getElementById("sandbox-cmd-tab-cli").click();
      const cliOut = document.getElementById("sandbox-command-output").textContent;
      assert.ok(cliOut.includes("dos-law-check"));
      assert.ok(cliOut.includes("$DOS_API_KEY"));

      // EN / VI bilingual toggle parity & state preservation across language switch
      const viTitle = document.querySelector('[data-i18n="sandboxTitle"]').textContent;
      const viRunBtn = document.getElementById("sandbox-run-btn").textContent;
      assert.ok(viTitle.includes("Trình mô phỏng Sandbox"));
      assert.equal(viRunBtn, "Chạy mô phỏng");

      const enBtn = document.querySelector('.lang-btn[data-lang="en"]');
      enBtn.click();
      assert.equal(document.documentElement.lang, "en");
      const enTitle = document.querySelector('[data-i18n="sandboxTitle"]').textContent;
      const enRunBtn = document.getElementById("sandbox-run-btn").textContent;
      assert.ok(enTitle.includes("Interactive API & MCP Sandbox Explorer"));
      assert.equal(enRunBtn, "Simulate Run");
      assert.equal(portal.state.lang, "en");
      assert.equal(document.getElementById("sandbox-field-as_of_date").value, "2026-07-15");
      assert.ok(document.getElementById("sandbox-field-hint-as_of_date").textContent.includes("ISO 8601 date"));

      // Verify checkObligations flattened entity_profile inputs and Go/TS SDK commands
      const targetSelect = document.getElementById("sandbox-target-select");
      targetSelect.value = "checkObligations";
      targetSelect.dispatchEvent({ type: "change", target: targetSelect });
      assert.ok(document.getElementById("sandbox-field-entity_type"));
      assert.ok(document.getElementById("sandbox-field-period_ym"));
      assert.ok(document.getElementById("sandbox-evidence-view").textContent.includes("VAT_SME_DEDUCTION_MONTHLY"));
      document.getElementById("sandbox-cmd-tab-go").click();
      assert.ok(document.getElementById("sandbox-command-output").textContent.includes("CheckObligationsRequest"));

      // Verify getWikiTopicBySlug TS snippet uses snake_case include_stale
      targetSelect.value = "getWikiTopicBySlug";
      targetSelect.dispatchEvent({ type: "change", target: targetSelect });
      const staleCheckbox = document.getElementById("sandbox-field-include_stale");
      assert.ok(staleCheckbox);
      staleCheckbox.checked = true;
      staleCheckbox.dispatchEvent({ type: "change", target: staleCheckbox });
      document.getElementById("sandbox-cmd-tab-typescript").click();
      assert.ok(document.getElementById("sandbox-command-output").textContent.includes("{ include_stale: true }"));

      const viBtn = document.querySelector('.lang-btn[data-lang="vi"]');
      viBtn.click();
      assert.equal(document.documentElement.lang, "vi");
      assert.equal(document.getElementById("sandbox-run-btn").textContent, "Chạy mô phỏng");
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("enforces live Canonical URI, ISO date, SSRF, scope/province, and secret-redaction validation", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-val-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const { document, portal } = bootPortalInVm(html, appJs);

      // 1. Invalid ISO date (calendar invalid 2026-02-30)
      assert.equal(portal.validateIsoDate("2026-02-30", true).valid, false);
      assert.equal(portal.validateIsoDate("2026-01-01", true).valid, true);
      const asOfInput = document.getElementById("sandbox-field-as_of_date");
      asOfInput.value = "2026-02-30";
      asOfInput.dispatchEvent({ type: "input", target: asOfInput });
      assert.equal(asOfInput.getAttribute("aria-invalid"), "true");
      assert.ok(
        document.getElementById("sandbox-raw-response-output").textContent.includes("INVALID_DATE_RANGE")
      );

      // 2. Invalid Canonical URI on getArticle (cl before art)
      const selectEl = document.getElementById("sandbox-target-select");
      selectEl.value = "getArticle";
      selectEl.dispatchEvent({ type: "change", target: selectEl });
      const uriField = document.getElementById("sandbox-field-node_uri");
      uriField.value = "vn/nd/2020/123-nd-cp/cl-2/art-10";
      uriField.dispatchEvent({ type: "input", target: uriField });
      assert.equal(uriField.getAttribute("aria-invalid"), "true");
      assert.ok(
        document.getElementById("sandbox-raw-response-output").textContent.includes("INVALID_URI")
      );

      // 3. SSRF block on subscribeChanges webhook_url
      const ssrfSim = portal.simulateSandboxExecution(
        "rest",
        "subscribeChanges",
        {
          domains: "tax",
          webhook_url: "http://127.0.0.1:8787/hook",
        },
        "prod"
      );
      assert.equal(ssrfSim.ok, false);
      assert.equal(ssrfSim.httpStatus, 400);
      assert.equal(ssrfSim.responseBody.error.code, "SSRF_BLOCKED");

      // 4. scope=central + province conflict
      const scopeSim = portal.simulateSandboxExecution(
        "rest",
        "searchLaws",
        {
          query: "thuế",
          scope: "central",
          province: "ha-noi",
        },
        "prod"
      );
      assert.equal(scopeSim.ok, false);
      assert.equal(scopeSim.httpStatus, 400);

      // 5. Real-looking dos_sk_ input is rejected and never reflected in commands
      const fakeSecretToken = "dos_" + "sk_" + "AbCdEfGhIjKlMnOpQrSt";
      const secretSim = portal.simulateSandboxExecution(
        "rest",
        "searchLaws",
        { query: fakeSecretToken },
        "prod"
      );
      assert.equal(secretSim.ok, false);
      assert.equal(secretSim.responseBody.error.code, "UNAUTHORIZED");
      assert.equal(secretSim.commands.curl.includes(fakeSecretToken), false);
      assert.ok(secretSim.commands.curl.includes("$DOS_API_KEY"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });
});
