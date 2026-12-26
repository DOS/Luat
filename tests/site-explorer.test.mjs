import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
    dispatchEvent(event) {
      event.preventDefault = event.preventDefault || (() => {
        event.defaultPrevented = true;
      });
      const list = docListeners.get(event.type) || [];
      for (const fn of list) {
        fn.call(document, event);
      }
      return !event.defaultPrevented;
    },
  };

  return { document, portalData: JSON.parse(portalDataJson) };
}

function bootPortalInVm(html, appJs, extraContext = {}) {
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
    ...extraContext,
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

function assertValidEvidencePackAgainstSchema(pack, schema, label) {
  const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const allowedPackKeys = new Set(Object.keys(schema.properties));
  for (const k of schema.required) {
    assert.ok(k in pack, `${label} EvidencePack missing required ${k}`);
  }
  for (const k of Object.keys(pack)) {
    assert.ok(allowedPackKeys.has(k), `${label} EvidencePack has unexpected key ${k}`);
  }
  assert.match(pack.query_as_of_date, isoDateRe);
  assert.ok(schema.properties.answer_mode.enum.includes(pack.answer_mode));
  assert.ok(schema.properties.confidence.enum.includes(pack.confidence));
  assert.ok(Array.isArray(pack.evidence));
  assert.ok(Array.isArray(pack.wiki_context));
  assert.ok(Array.isArray(pack.warnings));

  const itemSchema = schema.$defs.EvidenceItem;
  const relSchema = schema.$defs.RelatedModification;
  const allowedItemKeys = new Set(Object.keys(itemSchema.properties));
  const allowedRelKeys = new Set(Object.keys(relSchema.properties));
  const allowedRelTypes = new Set(schema.$defs.RelatedModificationType.enum);
  const allowedEff = new Set(itemSchema.properties.effectiveness_at_date.enum);
  const allowedTier = new Set(itemSchema.properties.quality_tier.enum);
  const allowedScope = new Set(schema.$defs.DocumentJurisdictionScope.enum);
  const allowedProvinces = new Set(schema.$defs.VietnamProvinceCode.enum);
  const uriPattern = new RegExp(schema.$defs.CanonicalUri.pattern);

  for (const ev of pack.evidence) {
    for (const k of itemSchema.required) {
      assert.ok(k in ev, `${label} EvidenceItem missing required ${k}`);
    }
    for (const k of Object.keys(ev)) {
      assert.ok(allowedItemKeys.has(k), `${label} EvidenceItem has unexpected key ${k}`);
    }
    assert.match(ev.node_uri, uriPattern);
    assert.match(ev.version_id, uuidRe);
    assert.ok(allowedTier.has(ev.quality_tier));
    assert.ok(allowedEff.has(ev.effectiveness_at_date));
    assert.ok(Array.isArray(ev.valid_range) && ev.valid_range.length === 2);
    assert.match(ev.valid_range[0], isoDateRe);
    if (ev.valid_range[1] !== null) assert.match(ev.valid_range[1], isoDateRe);
    if (ev.jurisdiction_scope !== undefined) assert.ok(allowedScope.has(ev.jurisdiction_scope));
    if (ev.province_code !== undefined && ev.province_code !== null) {
      assert.ok(allowedProvinces.has(ev.province_code));
    }
    if (Array.isArray(ev.highlights)) {
      for (const h of ev.highlights) {
        assert.ok(Number.isInteger(h.start) && Number.isInteger(h.end));
        assert.ok(h.start >= 0 && h.end > h.start && h.end <= ev.excerpt.length);
      }
    }
    for (const mod of ev.related_modifications) {
      for (const k of relSchema.required) {
        assert.ok(k in mod, `${label} RelatedModification missing ${k}`);
      }
      for (const k of Object.keys(mod)) {
        assert.ok(allowedRelKeys.has(k), `${label} RelatedModification has unexpected key ${k}`);
      }
      assert.ok(allowedRelTypes.has(mod.relation_type));
      assert.match(mod.effective_from, isoDateRe);
    }
  }

  const wikiSchema = schema.$defs.WikiContextItem;
  const allowedWikiKeys = new Set(Object.keys(wikiSchema.properties));
  for (const w of pack.wiki_context) {
    for (const k of wikiSchema.required) {
      assert.ok(k in w, `${label} WikiContextItem missing ${k}`);
    }
    for (const k of Object.keys(w)) {
      assert.ok(allowedWikiKeys.has(k), `${label} WikiContextItem has unexpected key ${k}`);
    }
    assert.match(w.page_id, uuidRe);
    assert.match(w.as_of_date, isoDateRe);
  }
}

describe("DOS/Luat Offline Interactive API & MCP Sandbox Explorer", () => {
  it("builds cleanly, keeps llms.txt / llms-full.txt synced, and satisfies zero-network security invariants", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-test-"));
    try {
      const { data } = buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const errors = verifyBuiltDocsSite({ outDir: tempOut, checkSrcLlms: true });
      assert.deepEqual(errors, [], `Build verification errors: ${errors.join("; ")}`);
      assert.equal(data.meta.counts.restOpsTotal, 37);
      assert.equal(data.meta.counts.mcpToolsTotal, 22);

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

  it("ensures exact VI/EN keyset parity and verifies every data-i18n attribute translates cleanly", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-i18n-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(REPO_ROOT, "site/index.html"), "utf8");
      const builtHtml = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const { portal } = bootPortalInVm(builtHtml, appJs);

      const viKeys = Object.keys(portal.I18N.vi).sort();
      const enKeys = Object.keys(portal.I18N.en).sort();
      assert.deepEqual(viKeys, enKeys, "I18N.vi and I18N.en must define the exact same keys");

      const htmlKeys = new Set();
      for (const match of html.matchAll(/data-i18n(?:-(?:aria|placeholder))?="([^"]+)"/g)) {
        htmlKeys.add(match[1]);
      }
      assert.ok(htmlKeys.size > 40);
      for (const key of htmlKeys) {
        assert.ok(Object.hasOwn(portal.I18N.vi, key), `Missing VI translation for data-i18n="${key}"`);
        assert.ok(Object.hasOwn(portal.I18N.en, key), `Missing EN translation for data-i18n="${key}"`);
      }
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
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

  it("supports all 35 REST routes and 22 MCP targets (20 tools + initialize + tools/list) with Prod/Beta toggle and schema-valid EvidencePacks", () => {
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
      assert.equal(restTargets.length, 37);
      assert.equal(mcpTargets.length, 24);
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
          assertValidEvidencePackAgainstSchema(simProd.evidencePack, evidenceSchema, `REST ${route.id}`);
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
        if (simProd.evidencePack) {
          assert.ok(simProd.responseBody.result?.structuredContent);
          assertValidEvidencePackAgainstSchema(simProd.evidencePack, evidenceSchema, `MCP ${tool.id}`);
        }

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

      // DOM mode switch test: REST (32) -> MCP (20)
      const selectEl = document.getElementById("sandbox-target-select");
      assert.equal(selectEl.children.length, 37);
      document.getElementById("sandbox-mode-mcp").click();
      assert.equal(document.getElementById("sandbox-mode-mcp").getAttribute("aria-pressed"), "true");
      assert.equal(document.getElementById("sandbox-mode-rest").getAttribute("aria-pressed"), "false");
      assert.equal(selectEl.children.length, 24);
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

      // Verify checkObligations flattened entity_profile inputs and Go/TS SDK commands (incl. Revenue & Employee pointers)
      const targetSelect = document.getElementById("sandbox-target-select");
      targetSelect.value = "checkObligations";
      targetSelect.dispatchEvent({ type: "change", target: targetSelect });
      assert.ok(document.getElementById("sandbox-field-entity_type"));
      assert.ok(document.getElementById("sandbox-field-period_ym"));
      const empInput = document.getElementById("sandbox-field-employee_count");
      empInput.value = "25";
      empInput.dispatchEvent({ type: "input", target: empInput });
      assert.ok(document.getElementById("sandbox-evidence-view").textContent.includes("VAT_SME_DEDUCTION_MONTHLY"));
      document.getElementById("sandbox-cmd-tab-go").click();
      const goObligations = document.getElementById("sandbox-command-output").textContent;
      assert.ok(goObligations.includes("CheckObligationsRequest"));
      assert.ok(goObligations.includes("AnnualRevenueVND: &revenue"));
      assert.ok(goObligations.includes("EmployeeCount: &employees"));

      // Verify getWikiTopicBySlug TS snippet uses snake_case include_stale in BOTH Explorer and Snippet Generator
      targetSelect.value = "getWikiTopicBySlug";
      targetSelect.dispatchEvent({ type: "change", target: targetSelect });
      const staleCheckbox = document.getElementById("sandbox-field-include_stale");
      assert.ok(staleCheckbox);
      staleCheckbox.checked = true;
      staleCheckbox.dispatchEvent({ type: "change", target: staleCheckbox });
      document.getElementById("sandbox-cmd-tab-typescript").click();
      assert.ok(document.getElementById("sandbox-command-output").textContent.includes("{ include_stale: true }"));

      const snipSelect = document.getElementById("snippet-target-select");
      snipSelect.value = "getWikiTopicBySlug";
      snipSelect.dispatchEvent({ type: "change", target: snipSelect });
      document.getElementById("snip-gen-tab-typescript").click();
      assert.ok(document.getElementById("snippet-code-output").textContent.includes("{ include_stale: false }"));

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

      // 3. SSRF block on subscribeChanges webhook_url (including trailing dot, CGNAT, IPv6, IPv4-mapped)
      for (const badHost of [
        "http://127.0.0.1:8787/hook",
        "https://localhost./hook",
        "https://sub.localhost/hook",
        "https://100.64.0.1/hook",
        "https://[::1]/hook",
        "https://[::ffff:127.0.0.1]/hook",
        "https://[fc00::1]/hook",
        "https://[fe80::1]/hook",
      ]) {
        const ssrfSim = portal.simulateSandboxExecution(
          "rest",
          "subscribeChanges",
          { domains: "tax", webhook_url: badHost },
          "prod"
        );
        assert.equal(ssrfSim.ok, false, `Expected SSRF block for ${badHost}`);
        assert.equal(ssrfSim.httpStatus, 400);
        assert.equal(ssrfSim.responseBody.error.code, "SSRF_BLOCKED");
      }

      // 4. scope=central + province conflict
      const scopeSim = portal.simulateSandboxExecution(
        "rest",
        "searchLaws",
        { query: "thuế", scope: "central", province: "ha-noi" },
        "prod"
      );
      assert.equal(scopeSim.ok, false);
      assert.equal(scopeSim.httpStatus, 400);

      // 5. Real-looking dos_sk_ input (including underscores like dos_sk_live_...) rejected & redacted
      for (const suffix of ["AbCdEfGhIjKlMnOpQrSt", "live_AbCdEfGhIjKlMn1234"]) {
        const fakeSecretToken = "dos_" + "sk_" + suffix;
        const secretSim = portal.simulateSandboxExecution(
          "rest",
          "searchLaws",
          { query: fakeSecretToken },
          "prod"
        );
        assert.equal(secretSim.ok, false, `Expected UNAUTHORIZED for ${fakeSecretToken}`);
        assert.equal(secretSim.responseBody.error.code, "UNAUTHORIZED");
        assert.equal(secretSim.commands.curl.includes(fakeSecretToken), false);
        assert.ok(secretSim.commands.curl.includes("$DOS_API_KEY"));
      }

      // 6. Integer validation rejects decimal floats & stringArray rejects comma-only empty strings
      const floatLimitSim = portal.simulateSandboxExecution(
        "rest",
        "searchLaws",
        { query: "hóa đơn", limit: "1.5" },
        "prod"
      );
      assert.equal(floatLimitSim.ok, false);
      assert.equal(floatLimitSim.responseBody.error.code, "INVALID_REQUEST");

      const emptyArraySim = portal.simulateSandboxExecution(
        "rest",
        "subscribeChanges",
        { domains: " , , ", webhook_url: "https://api.example.vn/hook" },
        "prod"
      );
      assert.equal(emptyArraySim.ok, false);
      assert.equal(emptyArraySim.responseBody.error.code, "INVALID_REQUEST");

      // 7. formatPythonVal preserves literal "true", "false", "null" inside strings
      const pyPreserveSim = portal.simulateSandboxExecution(
        "rest",
        "verifyCitation",
        {
          claim_text: "Condition returns true, false, or null in JSON schema.",
          cited_doc_number: "123/2020/ND-CP",
        },
        "prod"
      );
      assert.equal(pyPreserveSim.ok, true);
      assert.ok(
        pyPreserveSim.commands.python.includes('"Condition returns true, false, or null in JSON schema."')
      );

      // 8. CatalogDocTypeInput snake_case aliases & browseCatalog pagination
      const aliasSim = portal.simulateSandboxExecution(
        "rest",
        "searchLaws",
        { query: "hóa đơn", doc_type: "nghi_dinh" },
        "prod"
      );
      assert.equal(aliasSim.ok, true);
      assert.ok(aliasSim.evidencePack.evidence.length >= 1);
      assert.ok(aliasSim.evidencePack.evidence.every((e) => e.doc_type === "nd"));

      const page1Sim = portal.simulateSandboxExecution("rest", "browseCatalog", { page: "1", limit: "2" }, "prod");
      const page2Sim = portal.simulateSandboxExecution("rest", "browseCatalog", { page: "2", limit: "2" }, "prod");
      assert.equal(page1Sim.responseBody.items.length, 2);
      assert.ok(page2Sim.responseBody.items.length >= 1);
      assert.notEqual(page1Sim.responseBody.items[0].doc_uri, page2Sim.responseBody.items[0].doc_uri);

      // 9. REST checkObligations accepts entity_profile_id-only (no entity_type)
      const idOnlySim = portal.simulateSandboxExecution(
        "rest",
        "checkObligations",
        {
          entity_type: "",
          tax_method: "",
          annual_revenue_vnd: "",
          entity_profile_id: "01950000-0000-7000-8000-000000000888",
          period_ym: "2026-07",
        },
        "prod"
      );
      assert.equal(idOnlySim.ok, true);
      assert.equal("entity_profile" in idOnlySim.requestInfo.body, false);
      assert.equal(idOnlySim.commands.go.includes("EntityProfile:"), false);
      assert.ok(idOnlySim.commands.go.includes('EntityProfileID: "01950000-0000-7000-8000-000000000888"'));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders dynamic live REST/MCP/path/skill counts (zero stale 11/19/17 counts), docs.luat.app link, and CLI snippets in VI & EN", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-counts-"));
    try {
      const { data } = buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      assert.equal(data.meta.counts.restOpsTotal, 37);
      assert.equal(data.meta.counts.restPathsTotal, 34);
      assert.equal(data.meta.counts.mcpToolsTotal, 22);
      assert.equal(data.meta.counts.skillsTotal, 20);

      const builtHtml = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const { document, portal } = bootPortalInVm(builtHtml, appJs);

      const stalePatterns = [
        "11 công cụ MCP",
        "19 thao tác REST",
        "11 MCP Tools",
        "19 REST",
        "9 Miễn phí · 2 Trả phí",
        "9 Free · 2 Paid",
        "17 đường dẫn",
        "17 paths",
        "Tất cả (11)",
        "Tất cả (19)",
        "All (11)",
        "All (19)",
        "11-Tool MCP",
      ];

      // Built static HTML must not contain stale hardcoded counts
      for (const stale of stalePatterns) {
        assert.equal(
          builtHtml.includes(stale),
          false,
          `Built index.html still contains stale hardcoded string: "${stale}"`
        );
      }

      // Check VI rendered DOM and I18N.vi
      const viBodyText = document.body.textContent;
      for (const stale of stalePatterns) {
        assert.equal(
          viBodyText.includes(stale),
          false,
          `Rendered VI DOM still contains stale hardcoded string: "${stale}"`
        );
      }
      assert.ok(viBodyText.includes("22 công cụ MCP"));
      assert.ok(viBodyText.includes("37 thao tác REST v1"));
      assert.ok(viBodyText.includes("34 đường dẫn"));
      assert.ok(viBodyText.includes("20 Agent Skills"));
      assert.ok(viBodyText.includes("Tất cả (22)"));
      assert.ok(viBodyText.includes("Tất cả (37)"));
      assert.ok(viBodyText.includes("17 Miễn phí · 5 Trả phí"));

      // Verify https://docs.luat.app link in VI
      const docsLinks = document.querySelectorAll('a[href="https://docs.luat.app"]');
      assert.ok(docsLinks.length >= 1, "Expected at least one link to https://docs.luat.app");
      const docsCta = document.querySelector('[data-i18n="ctaDocsHub"]');
      assert.ok(docsCta);
      assert.equal(docsCta.getAttribute("href"), "https://docs.luat.app");
      assert.equal(docsCta.textContent, "Tài liệu GitBook (docs.luat.app) ↗");

      // Verify Quickstart CLI snippets (templates, precedents, search)
      const cliTabBtn = document.getElementById("qs-tab-cli");
      assert.ok(cliTabBtn, "Missing #qs-tab-cli tab button");
      cliTabBtn.click();
      const cliCode = document.getElementById("qs-code-cli")?.textContent || "";
      assert.ok(cliCode.includes("dos-law-check templates"), "CLI quickstart missing dos-law-check templates");
      assert.ok(cliCode.includes("dos-law-check precedents"), "CLI quickstart missing dos-law-check precedents");
      assert.ok(cliCode.includes("dos-law-check search"), "CLI quickstart missing dos-law-check search");
      assert.equal(cliCode.includes("11 công cụ"), false, "CLI quickstart must not hardcode 11 công cụ");

      // Switch to EN and verify zero stale strings + live EN counts + docs.luat.app EN label
      portal.setLanguage("en", false);
      const enBodyText = document.body.textContent;
      for (const stale of stalePatterns) {
        assert.equal(
          enBodyText.includes(stale),
          false,
          `Rendered EN DOM still contains stale hardcoded string: "${stale}"`
        );
      }
      assert.ok(enBodyText.includes("22 MCP Tools"));
      assert.ok(enBodyText.includes("37 REST v1"));
      assert.ok(enBodyText.includes("34 paths"));
      assert.ok(enBodyText.includes("20 Agent Skills"));
      assert.ok(enBodyText.includes("All (22)"));
      assert.ok(enBodyText.includes("All (37)"));
      assert.ok(enBodyText.includes("17 Free · 5 Paid"));
      assert.equal(docsCta.textContent, "GitBook Docs (docs.luat.app) ↗");
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("validates Template IDs (TEMPLATE_ID_RE) and Official .gov.vn/vbpl.vn/quochoi.vn Download URLs in Node VM & DOM", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-tplgov-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const { document, portal } = bootPortalInVm(html, appJs);

      // 1. Template ID rules (v0.20.0)
      assert.equal(portal.isValidTemplateId("proc:1.000123-mau-01"), true);
      assert.equal(portal.isValidTemplateId("  app:vn-nd-2020-123_mau.01  "), true);
      assert.equal(portal.isValidTemplateId("app:a"), true); // exact length 5
      assert.equal(portal.isValidTemplateId("proc:"), false); // length 5 but missing slug char
      assert.equal(portal.isValidTemplateId("app:"), false); // length 4 < 5
      assert.equal(portal.isValidTemplateId("invalid:mau-01"), false);
      assert.equal(portal.isValidTemplateId("proc:-leading-dash"), false);
      assert.equal(portal.isValidTemplateId("proc:../escape"), false);
      assert.equal(portal.isValidTemplateId(`proc:${"a".repeat(196)}`), false); // > 200 chars

      const tplOk = portal.inspectTemplateId("  proc:1.000123-mau-01  ");
      assert.equal(tplOk.valid, true);
      assert.equal(tplOk.normalized, "proc:1.000123-mau-01");
      assert.equal(tplOk.prefix, "proc");
      assert.equal(tplOk.slug, "1.000123-mau-01");
      assert.equal(tplOk.docxPath, null);

      // 1b. Curated contract template IDs & .docx download preview (v0.23.0)
      assert.equal(portal.isValidTemplateId("curated:hdld-xac-dinh-thoi-han"), true);
      assert.equal(portal.isValidTemplateId("curated:a"), true); // exact length 9
      assert.equal(portal.isValidTemplateId("curated:"), false); // length 8 < 9
      assert.equal(portal.isValidTemplateId("curated:HDLD-Upper"), false); // uppercase rejected
      assert.equal(portal.isValidTemplateId(`curated:${"a".repeat(121)}`), false); // > 128 chars
      const curatedOk = portal.inspectTemplateId("curated:hdld-xac-dinh-thoi-han");
      assert.equal(curatedOk.valid, true);
      assert.equal(curatedOk.prefix, "curated");
      assert.equal(curatedOk.docxPath, "/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx");

      // 2. Official .gov.vn / vbpl.vn / quochoi.vn Download URL rules (v0.20.0)
      for (const goodUrl of [
        "https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx",
        "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001",
        "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=12345",
        "https://www.vbpl.vn/tw/Pages/home.aspx",
        "https://quochoi.vn/UserControls/Publishing/News/BinhLuan/pFormPrint.aspx",
        "https://dichvucong.gov.vn:443/mau.pdf",
      ]) {
        const res = portal.inspectOfficialGovDownloadUrl(goodUrl);
        assert.equal(res.valid, true, `Expected valid official URL: ${goodUrl}`);
        assert.ok(portal.sanitizeOfficialGovDownloadUrl(goodUrl));
      }

      const rejectedCases = [
        ["http://dichvucong.gov.vn/mau.docx", "HTTPS_REQUIRED"],
        ["https://gov.vn/mau.docx", "UNTRUSTED_HOSTNAME"],
        ["https://evil-gov.vn.example.com/mau.docx", "UNTRUSTED_HOSTNAME"],
        ["https://example.com/dichvucong.gov.vn/mau.docx", "UNTRUSTED_HOSTNAME"],
        ["https://user:pass@dichvucong.gov.vn/mau.docx", "USERINFO_FORBIDDEN"],
        ["https://dichvucong.gov.vn:8443/mau.docx", "NON_DEFAULT_PORT"],
        ["https://dichvucong.gov.vn/mau 01.docx", "WHITESPACE"],
        ["https://dichvucong.gov.vn/mau\n01.docx", "CONTROL_CHAR"],
        [`https://dichvucong.gov.vn/${"a".repeat(2040)}`, "TOO_LONG"],
        ["not-a-url", "INVALID_URL"],
      ];
      for (const [badUrl, expectedCode] of rejectedCases) {
        const res = portal.inspectOfficialGovDownloadUrl(badUrl);
        assert.equal(res.valid, false, `Expected rejected URL: ${badUrl}`);
        assert.equal(res.reasonCode, expectedCode, `Wrong reasonCode for ${badUrl}`);
        assert.equal(portal.sanitizeOfficialGovDownloadUrl(badUrl), null);
      }

      // 3. DOM live interaction & aria-invalid synchronization
      const tplInput = document.getElementById("tpl-id-input");
      const tplOut = document.getElementById("tpl-id-output");
      assert.ok(tplInput && tplOut);
      assert.equal(tplInput.getAttribute("aria-invalid"), "false");
      assert.ok(tplOut.textContent.includes("proc:1.000123-mau-01"));

      tplInput.value = "curated:hdld-xac-dinh-thoi-han";
      tplInput.dispatchEvent({ type: "input", target: tplInput });
      assert.equal(tplInput.getAttribute("aria-invalid"), "false");
      assert.ok(tplOut.textContent.includes("/v1/law/templates/curated:hdld-xac-dinh-thoi-han/docx"));

      tplInput.value = "bad:123";
      tplInput.dispatchEvent({ type: "input", target: tplInput });
      assert.equal(tplInput.getAttribute("aria-invalid"), "true");
      assert.ok(tplOut.textContent.includes("không hợp lệ"));

      const govInput = document.getElementById("gov-url-input");
      const govOut = document.getElementById("gov-url-output");
      assert.ok(govInput && govOut);
      assert.equal(govInput.getAttribute("aria-invalid"), "false");
      assert.ok(govOut.textContent.includes("dichvucong.gov.vn"));

      govInput.value = "http://dichvucong.gov.vn/mau.docx";
      govInput.dispatchEvent({ type: "input", target: govInput });
      assert.equal(govInput.getAttribute("aria-invalid"), "true");
      assert.ok(govOut.textContent.includes("HTTPS_REQUIRED"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders all 5 Interactive Walkthroughs & Cloud Sandbox Launcher scenarios with step switching, VI/EN toggle, simulated dry-run, canonical deep links & non-advice disclaimer", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-walkthroughs-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      assert.equal(/\binnerHTML\b/.test(appJs), false, "site/app.js must never use innerHTML");
      const { document, portal } = bootPortalInVm(html, appJs);

      const expectedScenarios = [
        {
          id: "legal-search-ts",
          sandboxId: "legal-search-ts",
          playwrightFile: "02-legal-search-and-catalog-degraded.spec.mjs.example",
          dryRunStepIdx: 1,
          expectedDryRunMarker: "CATALOG_INDEX_DEGRADED",
          expectedHeaderMarker: "Cache-Control: no-store",
        },
        {
          id: "webhook-verifier-ts",
          sandboxId: "webhook-verifier-ts",
          playwrightFile: "04-legal-watch-webhook-replay.spec.mjs.example",
          dryRunStepIdx: 1,
          expectedDryRunMarker: "WEBHOOK_REPLAY_EXPIRED",
          expectedHeaderMarker: "X-Replay-Window-Seconds: 300",
        },
        {
          id: "mcp-agent-inspector",
          sandboxId: "mcp-agent-inspector",
          playwrightFile: "01-docs-portal-explorer.spec.mjs.example",
          dryRunStepIdx: 0,
          expectedDryRunMarker: '"protocolVersion": "2025-03-26"',
          expectedHeaderMarker: "MCP-Protocol-Version: 2025-03-26",
        },
        {
          id: "templates-and-vbhn",
          sandboxId: "templates-and-vbhn",
          playwrightFile: "03-templates-and-vbhn-badge.spec.mjs.example",
          dryRunStepIdx: 2,
          expectedDryRunMarker: '"consolidation_type": "synthesized"',
          expectedHeaderMarker: "X-Walkthrough-Mode: offline-dry-run",
        },
        {
          id: "hs-and-tthc",
          sandboxId: "mcp-agent-inspector",
          playwrightFile: "05-hs-and-tthc.spec.mjs.example",
          dryRunStepIdx: 2,
          expectedDryRunMarker: '"has_drift_alert": true',
          expectedHeaderMarker: "X-Walkthrough-Mode: offline-dry-run",
        },
      ];

      assert.equal(portal.WALKTHROUGH_SCENARIOS.length, 5);
      const section = document.getElementById("interactive-walkthroughs");
      assert.ok(section, "Missing #interactive-walkthroughs section");

      const wtDisclaimer = document.getElementById("walkthrough-disclaimer");
      assert.ok(wtDisclaimer, "Missing #walkthrough-disclaimer element");
      assert.ok(wtDisclaimer.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(wtDisclaimer.textContent.includes("không phải tư vấn thuế"));

      const sbLink = document.getElementById("walkthrough-link-stackblitz");
      const csbLink = document.getElementById("walkthrough-link-codesandbox");
      const pwLink = document.getElementById("walkthrough-link-playwright");
      const runBtn = document.getElementById("walkthrough-run-btn");
      const nextBtn = document.getElementById("walkthrough-next-step");
      const prevBtn = document.getElementById("walkthrough-prev-step");
      const outputEl = document.getElementById("walkthrough-dryrun-output");
      const metaEl = document.getElementById("walkthrough-dryrun-meta");
      const codeEl = document.getElementById("walkthrough-step-code");
      const titleEl = document.getElementById("walkthrough-scenario-title");
      const stepTitleEl = document.getElementById("walkthrough-step-title");

      assert.ok(sbLink && csbLink && pwLink && runBtn && nextBtn && prevBtn);

      for (const expected of expectedScenarios) {
        const scenarioObj = portal.getWalkthroughScenario(expected.id);
        assert.equal(scenarioObj.steps.length, 3, `Scenario ${expected.id} must have exactly 3 steps`);
        assert.equal(
          existsSync(join(REPO_ROOT, "examples/sandbox-templates", expected.sandboxId, "index.mjs")),
          true,
          `Missing sandbox template examples/sandbox-templates/${expected.sandboxId}/index.mjs`
        );
        assert.equal(
          existsSync(join(REPO_ROOT, "examples/playwright-demos/scenarios", expected.playwrightFile)),
          true,
          `Missing Playwright demo examples/playwright-demos/scenarios/${expected.playwrightFile}`
        );

        const tabBtn = document.getElementById(`wt-tab-${expected.id}`);
        assert.ok(tabBtn, `Missing walkthrough tab #wt-tab-${expected.id}`);
        tabBtn.click();

        assert.equal(tabBtn.getAttribute("aria-selected"), "true");
        assert.equal(
          sbLink.getAttribute("href"),
          `https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/${expected.sandboxId}`
        );
        assert.equal(
          csbLink.getAttribute("href"),
          `https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/${expected.sandboxId}/index.mjs`
        );
        assert.equal(
          pwLink.getAttribute("href"),
          `https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/${expected.playwrightFile}`
        );

        for (const link of [sbLink, csbLink, pwLink]) {
          assert.equal(link.getAttribute("rel"), "noopener noreferrer");
          assert.equal(link.getAttribute("target"), "_blank");
        }

        // Verify all 3 steps render and switch cleanly
        const stepBtn = document.getElementById(`wt-step-btn-${expected.dryRunStepIdx}`);
        assert.ok(stepBtn);
        stepBtn.click();
        assert.equal(stepBtn.getAttribute("aria-selected"), "true");
        assert.ok(codeEl.textContent.length > 20, `Empty step code for ${expected.id}`);

        // Trigger simulated dry-run
        runBtn.click();
        assert.ok(
          outputEl.textContent.includes(expected.expectedDryRunMarker),
          `Dry-run output for ${expected.id} missing ${expected.expectedDryRunMarker}`
        );
        assert.ok(
          metaEl.textContent.includes(expected.expectedHeaderMarker),
          `Dry-run meta for ${expected.id} missing ${expected.expectedHeaderMarker}`
        );
        assert.equal(/dos_sk_[A-Za-z0-9]{20,}/.test(outputEl.textContent), false);
        assert.equal(/\blaw\.dos\.ai\b/i.test(outputEl.textContent), false);
      }

      // Test Next/Prev step buttons and VI/EN toggle on legal-search-ts
      document.getElementById("wt-tab-legal-search-ts").click();
      assert.equal(prevBtn.hasAttribute("disabled"), true);
      assert.equal(nextBtn.hasAttribute("disabled"), false);
      const viScenarioTitle = titleEl.textContent;
      const viStepTitle = stepTitleEl.textContent;
      assert.ok(viScenarioTitle.includes("Tra cứu Pháp luật"));
      assert.ok(viStepTitle.includes("Bước 1"));

      nextBtn.click();
      assert.equal(document.getElementById("wt-step-btn-1").getAttribute("aria-selected"), "true");
      assert.equal(prevBtn.hasAttribute("disabled"), false);
      assert.ok(stepTitleEl.textContent.includes("Bước 2"));

      // Switch to EN and verify translation + preserved step index + disclaimer
      portal.setLanguage("en", false);
      assert.ok(titleEl.textContent.includes("Legal Search (EvidencePack)"));
      assert.ok(stepTitleEl.textContent.includes("Step 2"));
      assert.equal(runBtn.textContent, "Run Simulated Dry-Run");
      assert.ok(wtDisclaimer.textContent.includes("Not legal advice, not tax advice, and not professional advice"));

      // Switch back to VI
      portal.setLanguage("vi", false);
      assert.equal(runBtn.textContent, "Chạy thử mô phỏng");
      assert.ok(stepTitleEl.textContent.includes("Bước 2"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders Offline HS/FTA Inspector (#hs-fta-inspector) with 21 regimes, normalizer, calculator, bilingual disclaimer & zero innerHTML", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-hs-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      assert.equal(/\binnerHTML\b/.test(appJs), false, "site/app.js must never use innerHTML");

      const { document, portal } = bootPortalInVm(html, appJs);
      assert.equal(portal.HS_TARIFF_REGIMES.length, 21);

      // Normalizer checks
      assert.deepEqual(
        { ...portal.normalizeHsCode("8471.30.20") },
        { valid: true, normalized: "84713020", formatted: "8471.30.20", level: 8, chapter: "84" }
      );
      assert.deepEqual(
        { ...portal.normalizeHsCode("0901 21") },
        { valid: true, normalized: "090121", formatted: "0901.21", level: 6, chapter: "09" }
      );
      assert.deepEqual(
        { ...portal.normalizeHsCode("0901") },
        { valid: true, normalized: "0901", formatted: "09.01", level: 4, chapter: "09" }
      );
      assert.equal(portal.normalizeHsCode("8471\u00a030").valid, false);
      assert.equal(portal.normalizeHsCode("8471.30.2").valid, false);
      assert.equal(portal.normalizeHsCode("901.9").valid, false);
      assert.equal(portal.normalizeHsCode("../etc").valid, false);

      // Reject blank rates & blank as_of
      assert.equal(
        portal.calculateOfflineHsTariff({
          hsCode: "8471.30.20",
          regime: "EVFTA",
          asOf: "2026-12-22",
          cifValue: 10000,
          currency: "USD",
          exchangeRateVnd: 25500,
          vatRatePct: "",
        }).reasonCode,
        "INVALID_RATE"
      );
      assert.equal(
        portal.calculateOfflineHsTariff({
          hsCode: "8471.30.20",
          regime: "EVFTA",
          asOf: "   ",
          cifValue: 10000,
          currency: "USD",
          exchangeRateVnd: 25500,
        }).reasonCode,
        "INVALID_AS_OF"
      );

      // Offline calculator checks (USD + VND)
      const calcUsd = portal.calculateOfflineHsTariff({
        hsCode: "8471.30.20",
        regime: "EVFTA",
        asOf: "2026-12-22",
        cifValue: 10000,
        currency: "USD",
        exchangeRateVnd: 25500,
        dutyRatePct: 0,
        sctRatePct: 0,
        vatRatePct: 10,
      });
      assert.equal(calcUsd.valid, true);
      assert.equal(calcUsd.cifVnd, 255000000);
      assert.equal(calcUsd.vatVnd, 25500000);
      assert.equal(calcUsd.landedCostVnd, 280500000);

      const calcBadUsd = portal.calculateOfflineHsTariff({
        hsCode: "8471.30.20",
        regime: "EVFTA",
        asOf: "2026-12-22",
        cifValue: 10000,
        currency: "USD",
        exchangeRateVnd: 0,
      });
      assert.equal(calcBadUsd.valid, false);
      assert.equal(calcBadUsd.reasonCode, "INVALID_FX");

      // DOM elements & bilingual disclaimer toggle
      const regimeSelect = document.getElementById("hs-regime-select");
      assert.ok(regimeSelect);
      assert.equal(regimeSelect.children.length, 21);

      const disclaimerEl = document.getElementById("hs-fta-disclaimer");
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn thuế"));

      portal.setLanguage("en", false);
      assert.ok(disclaimerEl.textContent.includes("Not legal advice, not tax advice, and not professional advice"));
      const hsOut = document.getElementById("hs-code-output");
      assert.ok(hsOut.textContent.includes("84713020"));
      const calcOut = document.getElementById("hs-calc-output");
      assert.ok(calcOut.textContent.includes("280,500,000 VND"));
      assert.ok(calcOut.textContent.includes("dos-law-check hs calc"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders Offline TTHC Procedure Inspector (#tthc-inspector) with code/slug validator, DVCQG URL validator, REST/CLI snippets, bilingual disclaimer & zero innerHTML", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-tthc-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      assert.equal(/\binnerHTML\b/.test(appJs), false, "site/app.js must never use innerHTML");

      const { document, portal } = bootPortalInVm(html, appJs);

      // ProcedureCodeOrSlug validation checks
      const validCode = portal.validateProcedureCodeOrSlug("2.002043");
      assert.equal(validCode.valid, true);
      assert.equal(validCode.normalized, "2.002043");
      assert.equal(validCode.kind, "code");

      const validSlug = portal.validateProcedureCodeOrSlug("2-002043-dang-ky-thanh-lap-cong-ty-co-phan");
      assert.equal(validSlug.valid, true);
      assert.equal(validSlug.kind, "slug");

      assert.equal(portal.validateProcedureCodeOrSlug("../etc/passwd").valid, false);
      assert.equal(portal.validateProcedureCodeOrSlug("2.002043/detail").valid, false);
      assert.equal(portal.validateProcedureCodeOrSlug("2.002043 extra").valid, false);
      assert.equal(portal.validateProcedureCodeOrSlug("..").valid, false);
      assert.equal(portal.validateProcedureCodeOrSlug("...").valid, false);
      assert.equal(portal.validateProcedureCodeOrSlug("").valid, false);
      assert.equal(portal.validateProcedureCodeOrSlug("a".repeat(201)).valid, false);

      // DVCQG URL validation checks
      const validUrl = portal.inspectDvcqgSourceUrl(
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043"
      );
      assert.equal(validUrl.valid, true);
      assert.equal(validUrl.hostname, "dichvucong.gov.vn");
      assert.equal(validUrl.procedureCodeParam, "2.002043");

      assert.equal(portal.inspectDvcqgSourceUrl("http://dichvucong.gov.vn/p/home").valid, false);
      assert.equal(portal.inspectDvcqgSourceUrl("https://dichvucong.gov.vn.evil.example/p/home").valid, false);
      assert.equal(portal.inspectDvcqgSourceUrl("https://user:pass@dichvucong.gov.vn/p/home").valid, false);
      assert.equal(portal.inspectDvcqgSourceUrl("https://dichvucong.gov.vn:8443/p/home").valid, false);

      // DOM elements, snippets & bilingual disclaimer toggle
      const disclaimerEl = document.getElementById("tthc-disclaimer");
      assert.ok(disclaimerEl);
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(disclaimerEl.textContent.includes("không thay thế tư vấn chuyên môn"));

      const codeOut = document.getElementById("tthc-code-output");
      assert.ok(codeOut.textContent.includes("GET /v1/law/procedures"));
      assert.ok(codeOut.textContent.includes("https://api.dos.ai/v1/law/procedures/2.002043"));
      assert.ok(codeOut.textContent.includes("dos-law-check procedures --validate-code"));

      const urlOut = document.getElementById("tthc-url-output");
      assert.ok(urlOut.textContent.includes("dichvucong.gov.vn"));
      assert.ok(urlOut.textContent.includes("2.002043"));

      portal.setLanguage("en", false);
      assert.ok(disclaimerEl.textContent.includes("Not legal advice, not tax advice, and not professional advice"));
      assert.ok(codeOut.textContent.includes("Canonical TTHC ProcedureCodeOrSlug"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders Offline Corporate Legal Playbook & Citation Checker (#contract-playbook-inspector) with all 7 domains, ELI/AKN extraction, bilingual disclaimer & zero unsafe DOM sinks", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-playbook-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      assert.equal(/\binnerHTML\b/.test(appJs), false, "site/app.js must never use innerHTML");
      assert.equal(/\bouterHTML\b/.test(appJs), false, "site/app.js must never use outerHTML");
      assert.equal(/\bdocument\.write\b/.test(appJs), false, "site/app.js must never use document.write");

      const { document, portal } = bootPortalInVm(html, appJs);

      // Verify all 7 sample presets exist & trigger expected domain findings
      const expectedPresetRules = {
        nda: "nda-perpetual-or-missing-return",
        saas: "saas-unlimited-liability",
        game: "game-local-licensing-compliance",
        fct: "fct-gross-up-net-of-tax",
        pdpa: "pdpa-cross-border-transfer-tia",
        ip: "ip-moral-rights-waiver-unenforceable",
        penalty: "commercial-penalty-cap-8-percent",
      };
      for (const [presetKey, expectedRuleId] of Object.entries(expectedPresetRules)) {
        const sampleText = portal.CONTRACT_PLAYBOOK_SAMPLES[presetKey];
        assert.ok(sampleText && sampleText.length > 20, `Missing sample clause for ${presetKey}`);
        const res = portal.evaluateContractPlaybook(sampleText, { asOfDate: "2026-12-24" });
        assert.equal(res.empty, false);
        assert.ok(
          res.findings.some((f) => f.id === expectedRuleId),
          `Preset "${presetKey}" should trigger rule "${expectedRuleId}"`
        );
      }

      // Verify safeguard suppression prevents false positives
      const safePenalty = portal.evaluateContractPlaybook(
        "The breaching party shall pay a penalty not exceeding 8% of the breached obligation value under Commercial Law 36/2005/QH11.",
        { asOfDate: "2026-12-24" }
      );
      assert.equal(
        safePenalty.findings.some((f) => f.id === "commercial-penalty-cap-8-percent"),
        false,
        "Compliant <=8% penalty clause must not trigger 8% cap risk flag"
      );

      // Verify sub-clause binding prevents VAT 10% from triggering penalty 5% & compliant 5% liquidated damages
      const vatAndSmallPenalty = portal.evaluateContractPlaybook(
        "Penalty is 5% of the breached value. VAT is 10%.",
        { asOfDate: "2026-12-24" }
      );
      assert.equal(
        vatAndSmallPenalty.findings.some((f) => f.id === "commercial-penalty-cap-8-percent"),
        false,
        "Unrelated VAT 10% in another sub-clause must not trigger 8% penalty cap"
      );
      const smallLiquidated = portal.evaluateContractPlaybook(
        "Liquidated damages shall be 5% of the breached obligation value.",
        { asOfDate: "2026-12-24" }
      );
      assert.equal(
        smallLiquidated.findings.some((f) => f.id === "commercial-penalty-cap-8-percent"),
        false,
        "Compliant 5% liquidated damages must not trigger 8% cap"
      );

      // Verify decimal percentages (12.5%, 8.5%, 7.5%), abbreviations (Art. 301), and mixed-clause over-cap
      for (const overCapClause of [
        "The penalty is 12.5% of the contract value.",
        "12.5% liquidated damages apply upon breach.",
        "Breach penalty is 8.5% of the breached obligation.",
        "Penalty under Art. 301 is 12% of the obligation.",
        "Late-delivery penalty shall not exceed 8%. Liquidated damages for termination are 20%.",
      ]) {
        const res = portal.evaluateContractPlaybook(overCapClause, { asOfDate: "2026-12-24" });
        assert.ok(
          res.findings.some((f) => f.id === "commercial-penalty-cap-8-percent"),
          `Clause should trigger 8% penalty cap: ${overCapClause}`
        );
      }
      const underCapDecimal = portal.evaluateContractPlaybook(
        "The penalty is 7.5% of the breached obligation value.",
        { asOfDate: "2026-12-24" }
      );
      assert.equal(
        underCapDecimal.findings.some((f) => f.id === "commercial-penalty-cap-8-percent"),
        false,
        "7.5% penalty must not trigger 8% cap"
      );

      // Verify same-sentence interest 10% (EN & VI) does not false-positive when penalty <= 8%,
      // while conjunction/comma-separated over-cap penalties still trigger
      for (const safeRateClause of [
        "Penalty shall not exceed 8% of the breached value, and late-payment interest is 10% per year.",
        "Phạt vi phạm 8% giá trị nghĩa vụ và lãi chậm trả 10%/năm.",
        "Penalty shall not exceed 8% of the breached value, and Customer shall pay a 30% deposit.",
        "Phạt vi phạm không quá 8% giá trị nghĩa vụ và bồi thường 100% thiệt hại thực tế.",
        "Penalty shall not exceed 8%, and the breaching party shall compensate 100% of actual damages.",
        "Phạt vi phạm 8% giá trị nghĩa vụ, cam kết uptime 99,9%.",
        "Phạt vi phạm 8% giá trị nghĩa vụ và hoàn trả 100% số tiền đã nhận.",
        "Phạt vi phạm 8% giá trị nghĩa vụ và bên vi phạm phải bồi thường 100% thiệt hại thực tế.",
        "Penalty shall not exceed 8%, and upon breach Vendor shall refund 100% of fees.",
        "Phạt vi phạm 8% giá trị nghĩa vụ đồng thời bồi thường 100% thiệt hại thực tế.",
        "The penalty is 5% plus 10% VAT.",
        "Provider shall pay a penalty of 5% of monthly fees if uptime falls below 99.9%.",
        "Bên A thanh toán 50% giá trị hợp đồng khi ký, nếu chậm thanh toán sẽ bị phạt vi phạm theo Điều 9.",
      ]) {
        const res = portal.evaluateContractPlaybook(safeRateClause, { asOfDate: "2026-12-24" });
        assert.equal(
          res.findings.some((f) => f.id === "commercial-penalty-cap-8-percent"),
          false,
          `Same-sentence interest/deposit/damages rate must not trigger 8% cap: ${safeRateClause}`
        );
      }
      for (const splitOverCapClause of [
        "The penalty for late delivery and non-performance is 15% of the contract value.",
        "Breaching party shall pay a penalty, equal to 15% of the contract value.",
        "Penalty of 0.05% per day, up to a maximum of 12% of the contract value.",
        "Phạt vi phạm 0,05%/ngày, tối đa 12% giá trị hợp đồng.",
        "The penalty, exclusive of VAT, is 12% of the contract value.",
        "Phạt vi phạm, chưa bao gồm thuế GTGT, là 12% giá trị hợp đồng.",
        "Bên vi phạm chịu phạt vi phạm và phải thanh toán 15% giá trị hợp đồng.",
        "The breaching party shall pay 15% of the contract value, as a penalty.",
        "Phạt vi phạm 5% giá trị hợp đồng nếu chậm giao hàng, 15% nếu vi phạm cam kết bảo mật.",
        "The penalty is 5% for late delivery, and 15% for breach of the uptime commitment.",
        "Bên B phải nộp phạt 12% giá trị hợp đồng.",
        "Khoản phạt là 15% giá trị hợp đồng.",
        "Bên B phải trả 15% giá trị hợp đồng, như một khoản phạt.",
        "Liquidated damages of 1% of the contract value per day of delay.",
      ]) {
        const res = portal.evaluateContractPlaybook(splitOverCapClause, { asOfDate: "2026-12-24" });
        assert.ok(
          res.findings.some((f) => f.id === "commercial-penalty-cap-8-percent"),
          `Conjunction/comma-separated over-cap penalty must trigger 8% cap: ${splitOverCapClause}`
        );
      }

      // Verify one-sided unlimited liability & affirmative indirect-and-consequential damages trigger HIGH,
      // while protective exclusions and explicit non-auto-renewal do NOT trigger
      for (const oneSidedClause of [
        "Customer's liability shall be unlimited. Provider's aggregate liability shall not exceed the fees paid.",
        "Customer's liability shall be unlimited, while Provider's total liability shall not exceed the fees paid.",
        "Customer's liability shall be unlimited and Provider's total liability shall not exceed the fees paid.",
        "Customer shall be liable for all indirect and consequential damages.",
        "Customer shall be liable for all indirect or consequential damages.",
        "Customer shall be liable for all indirect, incidental and consequential damages.",
        "Customer shall be liable for all indirect, incidental, and consequential damages.",
        "Provider shall not be liable for any indirect damages, and Customer shall be liable for all indirect and consequential damages.",
        "Although Provider shall not be liable for indirect damages, Customer's liability shall be unlimited.",
        "Customer shall be liable without limitation for all indirect and consequential damages.",
        "Customer shall be liable for all indirect and consequential damages whether or not foreseeable.",
        "If Customer does not pay within 30 days, Customer shall be liable for all indirect and consequential damages.",
        "The cap shall not apply and Customer shall be liable for all indirect and consequential damages.",
      ]) {
        const res = portal.evaluateContractPlaybook(oneSidedClause, { asOfDate: "2026-12-24" });
        assert.ok(
          res.findings.some((f) => f.id === "saas-unlimited-liability"),
          `Unlimited/consequential liability must trigger HIGH: ${oneSidedClause}`
        );
      }
      for (const nonAutoClause of [
        "This Agreement shall not automatically renew at the end of the initial term.",
        "This Agreement will not auto-renew.",
      ]) {
        const res = portal.evaluateContractPlaybook(nonAutoClause, { asOfDate: "2026-12-24" });
        assert.equal(
          res.findings.some((f) => f.id === "saas-auto-renewal"),
          false,
          `Explicit non-auto-renewal clause must not trigger auto-renewal flag: ${nonAutoClause}`
        );
      }
      for (const protectiveClause of [
        "Không Bên nào chịu trách nhiệm đối với thiệt hại gián tiếp.",
        "Không Bên nào phải chịu trách nhiệm đối với thiệt hại gián tiếp.",
        "Nhà cung cấp không chịu trách nhiệm đối với thiệt hại gián tiếp.",
        "Provider shall not be liable for all indirect and consequential damages.",
        "Neither party shall be liable for all indirect and consequential damages.",
        "In no event shall Provider be liable for all indirect and consequential damages.",
        "In no event shall Provider be liable for lost profits and all indirect and consequential damages.",
        "Provider shall not, under any circumstances, be liable for all indirect and consequential damages.",
        "Provider shall not have unlimited liability.",
        "Neither party shall have unlimited liability.",
        "In no event shall Provider have unlimited liability.",
        "Total liability shall not exceed the fees paid, excluding all indirect and consequential damages.",
      ]) {
        const res = portal.evaluateContractPlaybook(protectiveClause, { asOfDate: "2026-12-24" });
        assert.equal(
          res.findings.some((f) => f.id === "saas-unlimited-liability"),
          false,
          `Protective indirect-damage exclusion must not trigger unlimited liability: ${protectiveClause}`
        );
      }
      const noGrossUp = portal.evaluateContractPlaybook(
        "The Vietnamese payer shall have no obligation to gross up any payment.",
        { asOfDate: "2026-12-24" }
      );
      assert.equal(
        noGrossUp.findings.some((f) => f.id === "fct-gross-up-net-of-tax"),
        false,
        "Negated gross-up clause must not trigger FCT gross-up risk flag"
      );

      // Verify hard line wraps (PDF/Word copy-paste) still match phrases and bound percentages
      const wrappedPenalty = portal.evaluateContractPlaybook(
        "The breaching party shall pay a penalty equal to\n15% of the contract value and fees are net of all\ntaxes.",
        { asOfDate: "2026-12-24" }
      );
      assert.ok(wrappedPenalty.findings.some((f) => f.id === "commercial-penalty-cap-8-percent"));
      assert.ok(wrappedPenalty.findings.some((f) => f.id === "fct-gross-up-net-of-tax"));

      // Verify NO rule's own VI or EN suggested redline re-triggers that same rule
      for (const rule of portal.CONTRACT_PLAYBOOK_RULES) {
        const viRedlineRes = portal.evaluateContractPlaybook(rule.redline_suggestion.vi, { asOfDate: "2026-12-24" });
        assert.equal(
          viRedlineRes.findings.some((f) => f.id === rule.id),
          false,
          `Rule "${rule.id}" VI redline must not re-trigger itself`
        );
        const enRedlineRes = portal.evaluateContractPlaybook(rule.redline_suggestion.en, { asOfDate: "2026-12-24" });
        assert.equal(
          enRedlineRes.findings.some((f) => f.id === rule.id),
          false,
          `Rule "${rule.id}" EN redline must not re-trigger itself`
        );
      }

      // Verify NFD decomposed Vietnamese text is NFC-normalized before matching
      const nfdClause = "Điều khoản tự động gia hạn hợp đồng.".normalize("NFD");
      const nfdRes = portal.evaluateContractPlaybook(nfdClause, { asOfDate: "2026-12-24" });
      assert.ok(
        nfdRes.findings.some((f) => f.id === "saas-auto-renewal"),
        "Decomposed NFD Vietnamese clause must normalize to NFC and trigger matching rule"
      );

      // Verify canonical URI normalization for decrees, codes, nearest instrument keyword (Law after resolution/Code), Nghị quyết & QĐ-TTg
      const normCits = portal.extractContractCitations(
        "Applies Decree 123/2020/NĐ-CP, Labor Code 45/2019/QH14, Bộ luật Lao động số 10/2012/QH13, Nghị quyết 43/2022/QH15, Decision 19/2020/QD-TTg, dispute resolution under Investment Law 61/2020/QH14, and Civil Code and Enterprise Law 59/2020/QH14.",
        "2026-12-24"
      );
      assert.equal(normCits.find((c) => c.docNumber === "123/2020/NĐ-CP")?.canonicalUri, "vn/nd/2020/123-nd-cp");
      assert.equal(normCits.find((c) => c.docNumber === "45/2019/QH14")?.canonicalUri, "vn/bl/2019/45-2019-qh14");
      assert.equal(normCits.find((c) => c.docNumber === "10/2012/QH13")?.canonicalUri, "vn/bl/2012/10-2012-qh13");
      assert.equal(normCits.find((c) => c.docNumber === "43/2022/QH15")?.canonicalUri, "vn/nq/2022/43-2022-qh15");
      assert.equal(normCits.find((c) => c.docNumber === "19/2020/QĐ-TTg")?.canonicalUri, "vn/qd/2020/19-2020-qd-ttg");
      assert.equal(normCits.find((c) => c.docNumber === "61/2020/QH14")?.canonicalUri, "vn/luat/2020/61-2020-qh14");
      assert.equal(normCits.find((c) => c.docNumber === "59/2020/QH14")?.canonicalUri, "vn/luat/2020/59-2020-qh14");

      // Verify ELI/AKN citation extraction & superseded detection for both doc numbers and ELI URIs (doc & article)
      const pdpaCits2026 = portal.extractContractCitations(portal.CONTRACT_PLAYBOOK_SAMPLES.pdpa, "2026-12-24");
      const decree13 = pdpaCits2026.find((c) => c.docNumber === "13/2023/NĐ-CP");
      assert.ok(decree13, "Should extract 13/2023/NĐ-CP from PDPA sample");
      assert.equal(decree13.canonicalUri, "vn/nd/2023/13-nd-cp");
      assert.equal(decree13.uriValid, true);
      assert.equal(decree13.superseded, true, "Decree 13/2023/NĐ-CP must be flagged superseded in 2026");

      const eliSuperseded = portal.extractContractCitations(
        "See vn/nd/2023/13-nd-cp and vn/nd/2023/13-nd-cp/art-25 for legacy transfer rules.",
        "2026-12-24"
      );
      assert.equal(eliSuperseded.length, 2);
      assert.equal(eliSuperseded[0].superseded, true, "Document ELI URI vn/nd/2023/13-nd-cp must be flagged superseded");
      assert.equal(eliSuperseded[0].docNumber, "13/2023/NĐ-CP");
      assert.equal(eliSuperseded[1].superseded, true, "Article ELI URI vn/nd/2023/13-nd-cp/art-25 must be flagged superseded");

      const pdpaCits2024 = portal.extractContractCitations(portal.CONTRACT_PLAYBOOK_SAMPLES.pdpa, "2024-06-01");
      const decree13Pre2026 = pdpaCits2024.find((c) => c.docNumber === "13/2023/NĐ-CP");
      assert.equal(decree13Pre2026.superseded, false, "Decree 13/2023/NĐ-CP was not yet superseded in 2024");

      const pdpaFuture2025 = portal.extractContractCitations("Law 91/2025/QH15 and Decree 356/2025/NĐ-CP", "2025-06-01");
      assert.equal(pdpaFuture2025.find((c) => c.docNumber === "91/2025/QH15")?.notYetEffective, true);
      assert.equal(pdpaFuture2025.find((c) => c.docNumber === "356/2025/NĐ-CP")?.notYetEffective, true);

      const gameFuture2024 = portal.extractContractCitations("Decree 147/2024/NĐ-CP", "2024-12-01");
      assert.equal(gameFuture2024.find((c) => c.docNumber === "147/2024/NĐ-CP")?.notYetEffective, true);

      const ipFuture2022 = portal.extractContractCitations("Law 07/2022/QH15", "2022-07-01");
      assert.equal(ipFuture2022.find((c) => c.docNumber === "07/2022/QH15")?.notYetEffective, true);

      const civilCodeFuture2016 = portal.extractContractCitations("Civil Code 91/2015/QH13 and Decree 13/2023/NĐ-CP", "2016-06-01");
      assert.equal(civilCodeFuture2016.find((c) => c.docNumber === "91/2015/QH13")?.notYetEffective, true);
      assert.equal(civilCodeFuture2016.find((c) => c.docNumber === "13/2023/NĐ-CP")?.notYetEffective, true);

      // Verify invalid ELI URI is marked invalid and not used as primaryCit
      const clauseInput = document.getElementById("playbook-clause-input");
      const findingsOut = document.getElementById("playbook-findings-output");
      const citationsOut = document.getElementById("playbook-citations-output");
      clauseInput.value = "Refers to vn/foo/2020/abc only.";
      portal.renderContractPlaybookInspector();
      assert.ok(citationsOut.textContent.includes("URI ELI/AKN không hợp lệ"));
      assert.equal(citationsOut.textContent.includes("POST /v1/law/citations/verify"), false);

      // Verify single-quote shell escaping on SaaS preset and adversarial quote-breaking input
      clauseInput.value = portal.CONTRACT_PLAYBOOK_SAMPLES.saas;
      portal.renderContractPlaybookInspector();
      assert.ok(citationsOut.textContent.includes("'\\''as-is'\\''"));
      clauseInput.value = "x'; rm -rf /; ' liquidated damages 15% under 36/2005/QH11";
      portal.renderContractPlaybookInspector();
      assert.ok(citationsOut.textContent.includes("x'\\''"));

      // Verify DOM elements, XSS safety & bilingual disclaimer toggle
      const widgetEl = document.getElementById("contract-playbook-inspector");
      assert.ok(widgetEl);
      const disclaimerEl = document.getElementById("playbook-disclaimer");
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn thuế"));

      // XSS payload pasted into textarea stays inert text
      clauseInput.value = '<img src=x onerror=alert(1)> liquidated damages 15% under 36/2005/QH11';
      portal.renderContractPlaybookInspector();
      assert.ok(findingsOut.textContent.includes("vn/luat/2005/36-2005-qh11"));
      assert.ok(citationsOut.textContent.includes("36/2005/QH11"));

      // Switch to EN and verify bilingual disclaimer & labels
      portal.setLanguage("en", false);
      assert.ok(disclaimerEl.textContent.includes("Not legal advice, not tax advice, and not professional advice"));
      assert.ok(findingsOut.textContent.includes("Suggested Redline:"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders Interactive Bitemporal Point-in-Time Legal Timeline Visualizer (#bitemporal-timeline-inspector) with slider/presets, #545 decree-expiry accuracy, XSS safety, shell-escaped API/CLI commands & bilingual disclaimer", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-bitemporal-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");

      // Strict DOM safety invariants (zero unsafe HTML sinks)
      assert.equal(/\binnerHTML\b/.test(appJs), false, "site/app.js must never use innerHTML");
      assert.equal(/\bouterHTML\b/.test(appJs), false, "site/app.js must never use outerHTML");
      assert.equal(/\bdocument\.write\b/.test(appJs), false, "site/app.js must never use document.write");
      assert.equal(/\binsertAdjacentHTML\b/.test(appJs), false, "site/app.js must never use insertAdjacentHTML");

      const { document, portal } = bootPortalInVm(html, appJs);

      // Required DOM elements exist
      for (const id of [
        "bitemporal-timeline-inspector",
        "bitemporal-disclaimer",
        "bitemporal-track-select",
        "bitemporal-as-of-input",
        "bitemporal-date-slider",
        "bitemporal-slider-readout",
        "bitemporal-doc-select",
        "bitemporal-timeline-output",
        "bitemporal-commands-output",
      ]) {
        assert.ok(document.getElementById(id), `Missing bitemporal element #${id}`);
      }

      // Verify all 3 tracks and 9 instruments have valid Canonical ELI/AKN URIs
      assert.equal(portal.BITEMPORAL_TIMELINE_TRACKS.length, 3);
      const baselineEval = portal.evaluateBitemporalTimeline("2026-12-24", "all");
      assert.equal(baselineEval.valid, true);
      assert.equal(baselineEval.counts.total, 9);
      for (const tr of baselineEval.tracks) {
        for (const doc of tr.documents) {
          assert.equal(doc.uri_valid, true, `Invalid canonical URI on ${doc.doc_number}: ${doc.doc_uri}`);
        }
      }

      // #545 Enterprise Registration boundary: 01/2021/NĐ-CP -> 168/2025/NĐ-CP on 2025-07-01
      const entPre = portal.evaluateBitemporalTimeline("2025-06-30", "enterprise_registration");
      const nd01Pre = entPre.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2021/01-2021-nd-cp");
      const nd168Pre = entPre.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2025/168-nd-cp");
      assert.equal(nd01Pre.effectiveness_status, "effective", "01/2021/NĐ-CP must still be effective on 2025-06-30");
      assert.equal(nd01Pre.tthc_drift_active, false, "No TTHC drift alert before 2025-07-01");
      assert.equal(nd168Pre.effectiveness_status, "not_yet_effective", "168/2025/NĐ-CP is not yet effective on 2025-06-30");
      assert.equal(nd168Pre.bitemporal_phase, "issued_pending", "168/2025/NĐ-CP issued 2025-06-30 should be issued_pending");

      const entCutoff = portal.evaluateBitemporalTimeline("2025-07-01", "enterprise_registration");
      const nd01Cutoff = entCutoff.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2021/01-2021-nd-cp");
      const nd168Cutoff = entCutoff.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2025/168-nd-cp");
      assert.equal(nd01Cutoff.effectiveness_status, "expired", "01/2021/NĐ-CP must expire on 2025-07-01 (#545)");
      assert.equal(nd01Cutoff.tthc_drift_active, true, "TTHC 2.002043 drift alert must activate on 2025-07-01 (#545)");
      assert.equal(nd168Cutoff.effectiveness_status, "effective", "168/2025/NĐ-CP must take effect on 2025-07-01");

      // Personal Data Protection boundary: 13/2023/NĐ-CP -> Law 91/2025/QH15 + Decree 356/2025/NĐ-CP on 2026-01-01
      const pdpaPre = portal.evaluateBitemporalTimeline("2025-12-31", "personal_data_protection");
      assert.equal(pdpaPre.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2023/13-nd-cp").effectiveness_status, "effective");
      assert.equal(pdpaPre.tracks[0].documents.find((d) => d.doc_uri === "vn/luat/2025/91-2025-qh15").effectiveness_status, "not_yet_effective");
      assert.equal(pdpaPre.tracks[0].documents.find((d) => d.doc_uri === "vn/luat/2025/91-2025-qh15").bitemporal_phase, "issued_pending");
      assert.equal(pdpaPre.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2025/356-nd-cp").effectiveness_status, "not_yet_effective");

      const pdpaCutoff = portal.evaluateBitemporalTimeline("2026-01-01", "personal_data_protection");
      assert.equal(pdpaCutoff.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2023/13-nd-cp").effectiveness_status, "expired");
      assert.equal(pdpaCutoff.tracks[0].documents.find((d) => d.doc_uri === "vn/luat/2025/91-2025-qh15").effectiveness_status, "effective");
      assert.equal(pdpaCutoff.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2025/356-nd-cp").effectiveness_status, "effective");

      // VAT & E-Invoice milestones:
      // - 13/2008/QH12 amended from 2014-01-01 (31/2013/QH13), expires 2025-07-01 (48/2024/QH15)
      // - 48/2024/QH15 effective 2025-07-01, amended from 2026-01-01 (149/2025/QH15)
      // - 123/2020/NĐ-CP amended from 2022-07-01 (41/2022/NĐ-CP & 70/2025/NĐ-CP), expires 2026-07-01 (254/2026/NĐ-CP)
      // - 70/2025/NĐ-CP effective 2025-06-01, expires 2026-07-01 (254/2026/NĐ-CP)
      const vatMay = portal.evaluateBitemporalTimeline("2025-05-31", "vat_einvoice");
      assert.equal(vatMay.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2020/123-nd-cp").effectiveness_status, "amended");
      assert.equal(vatMay.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2025/70-nd-cp").effectiveness_status, "not_yet_effective");
      assert.equal(vatMay.tracks[0].documents.find((d) => d.doc_uri === "vn/luat/2008/13-2008-qh12").effectiveness_status, "amended");
      assert.equal(vatMay.tracks[0].documents.find((d) => d.doc_uri === "vn/luat/2024/48-2024-qh15").effectiveness_status, "not_yet_effective");

      const vatJun = portal.evaluateBitemporalTimeline("2025-06-01", "vat_einvoice");
      assert.equal(vatJun.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2020/123-nd-cp").effectiveness_status, "amended");
      assert.equal(vatJun.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2025/70-nd-cp").effectiveness_status, "effective");
      assert.equal(vatJun.tracks[0].documents.find((d) => d.doc_uri === "vn/luat/2008/13-2008-qh12").effectiveness_status, "amended");

      const vatJul = portal.evaluateBitemporalTimeline("2025-07-01", "vat_einvoice");
      assert.equal(vatJul.tracks[0].documents.find((d) => d.doc_uri === "vn/luat/2008/13-2008-qh12").effectiveness_status, "expired");
      assert.equal(vatJul.tracks[0].documents.find((d) => d.doc_uri === "vn/luat/2024/48-2024-qh15").effectiveness_status, "amended");

      const vatJan2026 = portal.evaluateBitemporalTimeline("2026-01-01", "vat_einvoice");
      assert.equal(vatJan2026.tracks[0].documents.find((d) => d.doc_uri === "vn/luat/2024/48-2024-qh15").effectiveness_status, "amended");
      assert.equal(vatJan2026.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2020/123-nd-cp").effectiveness_status, "amended");
      assert.equal(vatJan2026.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2025/70-nd-cp").effectiveness_status, "effective");

      const vatJul2026 = portal.evaluateBitemporalTimeline("2026-07-01", "vat_einvoice");
      assert.equal(vatJul2026.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2020/123-nd-cp").effectiveness_status, "expired");
      assert.equal(vatJul2026.tracks[0].documents.find((d) => d.doc_uri === "vn/nd/2025/70-nd-cp").effectiveness_status, "expired");
      assert.equal(vatJul2026.tracks[0].documents.find((d) => d.doc_uri === "vn/luat/2024/48-2024-qh15").effectiveness_status, "amended");

      // Focus preservation on "Inspect API / CLI" button activation & announcer update
      const inspectBtn = document.querySelector('.bitemporal-inspect-doc-btn[data-bt-doc-uri="vn/nd/2025/168-nd-cp"]');
      assert.ok(inspectBtn);
      inspectBtn.click();
      assert.equal(document.activeElement?.getAttribute("data-bt-doc-uri"), "vn/nd/2025/168-nd-cp");
      assert.ok(document.getElementById("bitemporal-status-announcer").textContent.includes("2026-12-24"));
      // Reset doc selection to 01/2021/NĐ-CP for preset assertions below
      const docSelect = document.getElementById("bitemporal-doc-select");
      docSelect.value = "vn/nd/2021/01-2021-nd-cp";
      docSelect.dispatchEvent({ type: "change", target: docSelect });

      // Out-of-slider-range valid date still evaluates accurately
      const pre2009 = portal.evaluateBitemporalTimeline("2008-12-31", "vat_einvoice");
      assert.equal(pre2009.valid, true);
      assert.equal(pre2009.outsideSliderRange, true);
      assert.equal(pre2009.tracks[0].documents.find((d) => d.doc_uri === "vn/luat/2008/13-2008-qh12").effectiveness_status, "not_yet_effective");

      // Slider & preset button DOM interaction
      const asOfInput = document.getElementById("bitemporal-as-of-input");
      const sliderEl = document.getElementById("bitemporal-date-slider");
      const timelineOut = document.getElementById("bitemporal-timeline-output");
      const commandsOut = document.getElementById("bitemporal-commands-output");

      const julPresetBtn = document.querySelector('.bitemporal-preset-btn[data-bt-date="2025-07-01"]');
      assert.ok(julPresetBtn, "Expected 2025-07-01 preset button");
      julPresetBtn.click();
      assert.equal(asOfInput.value, "2025-07-01");
      assert.equal(sliderEl.getAttribute("aria-valuetext"), "2025-07-01");
      assert.equal(document.getElementById("bitemporal-slider-readout").textContent, "2025-07-01");
      assert.ok(timelineOut.textContent.includes("2.002043"), "Expected #545 TTHC drift alert for 2.002043 on 2025-07-01");

      // Verify shell-escaped REST v1 & CLI commands rendered for 01/2021/NĐ-CP (live procedures detail without --mock)
      assert.ok(commandsOut.textContent.includes("GET 'https://api.dos.ai/v1/law/as-of?doc_uri=vn%2Fnd%2F2021%2F01-2021-nd-cp&as_of_date=2025-07-01"));
      assert.ok(commandsOut.textContent.includes("POST 'https://api.dos.ai/v1/law/effectiveness'"));
      assert.ok(commandsOut.textContent.includes("dos-law-check uri-check 'vn/nd/2021/01-2021-nd-cp'"));
      assert.ok(commandsOut.textContent.includes("DOS_API_KEY=\"dos_sk_...\" npx --package @dos.ai/law dos-law-check procedures detail '2.002043' --as-of '2025-07-01'"));
      assert.equal(commandsOut.textContent.includes("--mock"), false, "Must not emit --mock since mock fixture ignores --as-of date");

      // Slider movement updates as_of_date and re-renders (also verify 2025-06-30 command uses live --as-of without --mock)
      sliderEl.value = String(portal.isoDateToSliderIndex("2025-06-30"));
      sliderEl.dispatchEvent({ type: "input", target: sliderEl });
      assert.equal(asOfInput.value, "2025-06-30");
      assert.equal(timelineOut.textContent.includes("Cảnh báo độ trễ TTHC (#545)"), false, "Drift alert must clear on 2025-06-30");
      assert.ok(commandsOut.textContent.includes("dos-law-check procedures detail '2.002043' --as-of '2025-06-30'"));
      assert.equal(commandsOut.textContent.includes("--mock"), false);

      // XSS / command injection payload in as_of_date input is rejected fail-closed as INVALID_DATE
      asOfInput.value = "<img src=x onerror=alert(1)>'; rm -rf /";
      asOfInput.dispatchEvent({ type: "input", target: asOfInput });
      assert.equal(asOfInput.getAttribute("aria-invalid"), "true");
      assert.ok(timelineOut.textContent.includes("INVALID_DATE"));
      assert.equal(commandsOut.textContent.includes("curl"), false, "Invalid date must not emit shell commands");

      // Restore valid date and verify bilingual disclaimer + EN toggle parity
      asOfInput.value = "2026-01-01";
      asOfInput.dispatchEvent({ type: "input", target: asOfInput });
      const disclaimerEl = document.getElementById("bitemporal-disclaimer");
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn thuế"));

      portal.setLanguage("en", false);
      assert.ok(disclaimerEl.textContent.includes("Not legal advice, not tax advice, and not professional advice"));
      assert.ok(timelineOut.textContent.includes("As of 2026-01-01:"));
      assert.ok(commandsOut.textContent.includes("locale=en"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders Interactive Free vs Paid 22-MCP Tool & API Usage Planner (#api-usage-estimator) with exact 17 Free / 5 Paid mcp/tools.json parity, zero invented prices, XSS safety, shell-escaped snippets & bilingual disclaimer", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-usage-planner-"));
    try {
      const { data } = buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const mcpManifest = JSON.parse(readFileSync(join(REPO_ROOT, "mcp/tools.json"), "utf8"));

      // Portal SDK versions stay atomically synchronized with Wave v0.54.0
      assert.equal(data.meta.tsSdk.version, "0.54.0");
      assert.equal(data.meta.pySdk.version, "0.54.0");

      // Strict DOM safety invariants (zero unsafe HTML sinks)
      assert.equal(/\binnerHTML\b/.test(appJs), false, "site/app.js must never use innerHTML");
      assert.equal(/\bouterHTML\b/.test(appJs), false, "site/app.js must never use outerHTML");
      assert.equal(/\bdocument\.write\b/.test(appJs), false, "site/app.js must never use document.write");
      assert.equal(/\binsertAdjacentHTML\b/.test(appJs), false, "site/app.js must never use insertAdjacentHTML");

      const { document, portal } = bootPortalInVm(html, appJs);

      // Required DOM elements exist
      for (const id of [
        "api-usage-estimator",
        "usage-planner-disclaimer",
        "usage-planner-seats-input",
        "usage-planner-env-select",
        "usage-planner-client-select",
        "usage-planner-tier-filter",
        "usage-planner-free-only-btn",
        "usage-planner-select-all-btn",
        "usage-planner-clear-all-btn",
        "usage-planner-tools-mount",
        "usage-planner-status-announcer",
        "usage-planner-summary-output",
        "usage-planner-snippets-output",
      ]) {
        assert.ok(document.getElementById(id), `Missing usage planner element #${id}`);
      }

      // Exact 17 Free / 5 Paid parity against mcp/tools.json
      const catalog = portal.getUsagePlannerToolCatalog();
      const manifestNames = mcpManifest.tools.map((t) => t.name);
      assert.equal(catalog.length, 22, "Usage planner catalog must contain all 22 MCP tools");
      assert.deepEqual(
        catalog.map((t) => t.name),
        manifestNames,
        "Usage planner tool names must match mcp/tools.json exactly in order"
      );

      const expectedPaidTools = [
        "check_obligations",
        "subscribe_changes",
        "assess_regulatory_impact",
        "check_business_risk",
        "check_invoice_vendor_risk",
      ];
      const freeTools = catalog.filter((t) => t.tier === "free");
      const paidTools = catalog.filter((t) => t.tier === "paid");
      assert.equal(freeTools.length, 17, "Expected exactly 17 Free MCP tools");
      assert.equal(paidTools.length, 5, "Expected exactly 5 Paid MCP tools");
      assert.deepEqual(
        paidTools.map((t) => t.name).sort(),
        [...expectedPaidTools].sort(),
        "Paid MCP tool set must match canonical 5 Paid tools"
      );

      // Every workflow group tool exists in catalog and all 22 tools are assigned to a group
      const groupedNames = portal.USAGE_PLANNER_WORKFLOW_GROUPS.flatMap((g) => g.tools);
      assert.equal(groupedNames.length, 22);
      assert.deepEqual([...groupedNames].sort(), [...manifestNames].sort());

      // Default preset (solo_research) classifies as Free Tier with 0 paid calls
      const summaryOut = document.getElementById("usage-planner-summary-output");
      const snippetsOut = document.getElementById("usage-planner-snippets-output");
      const toolsMount = document.getElementById("usage-planner-tools-mount");
      assert.equal(toolsMount.querySelectorAll(".usage-tool-row").length, 22);
      assert.ok(summaryOut.textContent.includes("Gói Miễn phí"));
      assert.ok(summaryOut.textContent.includes("100%"));

      // No invented VND/USD currency pricing claims in widget DOM; live pricing links present
      const widgetText = document.getElementById("api-usage-estimator").textContent;
      assert.equal(
        /\b\d[\d.,]*\s*(?:VND|VNĐ|USD|đ\/tháng|\/month)\b/i.test(widgetText),
        false,
        "Usage planner must not invent static VND/USD pricing claims"
      );
      const pricingLinks = summaryOut.querySelectorAll("a[href]");
      const linkHrefs = pricingLinks.map((a) => a.getAttribute("href"));
      assert.ok(linkHrefs.includes("https://luat.app"), "Must link to https://luat.app");
      assert.ok(linkHrefs.includes("https://luat.app/api-mcp"), "Must link to https://luat.app/api-mcp");
      assert.ok(linkHrefs.includes("https://dos.ai"), "Must link to https://dos.ai");
      for (const a of pricingLinks) {
        assert.equal(a.getAttribute("rel"), "noopener noreferrer");
      }

      // Verify all 5 workflow presets produce expected tier classification
      const expectedPresetTiers = {
        solo_research: { tier: "free", writeRole: false },
        import_export: { tier: "free", writeRole: false },
        law_firm: { tier: "paid", writeRole: true },
        accounting_erp: { tier: "paid", writeRole: true },
        ai_agent_saas: { tier: "paid", writeRole: true },
      };
      for (const [presetKey, expected] of Object.entries(expectedPresetTiers)) {
        const presetBtn = document.querySelector(`.usage-preset-btn[data-usage-preset="${presetKey}"]`);
        assert.ok(presetBtn, `Missing preset button for ${presetKey}`);
        presetBtn.click();
        assert.equal(presetBtn.getAttribute("aria-pressed"), "true");
        const plan = portal.evaluateApiUsagePlan({
          seats: portal.state.usageSeatsRaw,
          enabledByTool: portal.state.usageEnabledByTool,
          callsByTool: portal.state.usageCallsByToolRaw,
        });
        assert.equal(plan.valid, true, `Preset ${presetKey} must evaluate validly`);
        assert.equal(plan.recommendedTier, expected.tier, `Preset ${presetKey} tier mismatch`);
        assert.equal(plan.requiresWriteRole, expected.writeRole, `Preset ${presetKey} writeRole mismatch`);
        if (expected.tier === "free") {
          assert.equal(plan.counts.paidMonthlyCalls, 0);
          assert.equal(plan.counts.activePaidTools, 0);
        } else {
          assert.ok(plan.counts.paidMonthlyCalls > 0);
          assert.ok(plan.counts.activePaidTools > 0);
        }
      }

      // Tier filter shows 17 Free tools, 5 Paid tools, or all 22 tools without losing selections
      const filterSelect = document.getElementById("usage-planner-tier-filter");
      filterSelect.value = "free";
      filterSelect.dispatchEvent({ type: "change", target: filterSelect });
      assert.equal(toolsMount.querySelectorAll(".usage-tool-row").length, 17);

      filterSelect.value = "paid";
      filterSelect.dispatchEvent({ type: "change", target: filterSelect });
      assert.equal(toolsMount.querySelectorAll(".usage-tool-row").length, 5);

      filterSelect.value = "all";
      filterSelect.dispatchEvent({ type: "change", target: filterSelect });
      assert.equal(toolsMount.querySelectorAll(".usage-tool-row").length, 22);

      // Quick bulk actions: Free Only -> 17 Free, 0 Paid; Clear All -> 0; Select All -> 22
      document.getElementById("usage-planner-free-only-btn").click();
      assert.ok(summaryOut.textContent.includes("17/22"));
      assert.ok(summaryOut.textContent.includes("Gói Miễn phí"));

      document.getElementById("usage-planner-clear-all-btn").click();
      assert.ok(summaryOut.textContent.includes("Chưa bật công cụ nào"));
      assert.ok(snippetsOut.textContent.includes("Chọn ít nhất 1 công cụ MCP"));

      document.getElementById("usage-planner-select-all-btn").click();
      assert.ok(summaryOut.textContent.includes("22/22"));
      assert.ok(summaryOut.textContent.includes("Gói Trả phí / Tenant"));

      // Individual checkbox toggle + calls input edit updates plan
      const riskChk = document.getElementById("usage-tool-chk-check_business_risk");
      const riskCalls = document.getElementById("usage-tool-calls-check_business_risk");
      assert.ok(riskChk && riskCalls);
      riskCalls.value = "500";
      riskCalls.dispatchEvent({ type: "input", target: riskCalls });
      assert.equal(portal.state.usageCallsByToolRaw.check_business_risk, "500");

      // Snippet generation across all 5 formats & Prod/Beta toggle
      const envSelect = document.getElementById("usage-planner-env-select");
      const clientSelect = document.getElementById("usage-planner-client-select");

      envSelect.value = "beta";
      envSelect.dispatchEvent({ type: "change", target: envSelect });

      for (const [format, expectedSubstring] of [
        ["curl", "https://beta-api.dos.ai/v1/law/entitlements"],
        ["cli", "dos-law-check doctor --base-url 'https://beta-api.dos.ai/v1/law'"],
        ["typescript", 'import { DosLawClient, DosLawMcpClient } from "@dos.ai/law";'],
        ["python", "from dos_law import DosLawClient, DosLawMcpClient"],
        ["mcp-json", '"url": "https://beta-api.dos.ai/mcp/law"'],
      ]) {
        clientSelect.value = format;
        clientSelect.dispatchEvent({ type: "change", target: clientSelect });
        assert.ok(
          snippetsOut.textContent.includes(expectedSubstring),
          `Format ${format} missing expected substring: ${expectedSubstring}`
        );
        assert.equal(
          /dos_sk_[A-Za-z0-9]{20,}/.test(snippetsOut.textContent),
          false,
          `Format ${format} must never leak a real dos_sk_ secret`
        );
      }

      // XSS & command-injection payloads in seats or tool calls fail closed without emitting commands
      const seatsInput = document.getElementById("usage-planner-seats-input");
      seatsInput.value = "<img src=x onerror=alert(1)>'; rm -rf /";
      seatsInput.dispatchEvent({ type: "input", target: seatsInput });
      assert.equal(seatsInput.getAttribute("aria-invalid"), "true");
      assert.ok(summaryOut.textContent.includes("INVALID_SEATS"));
      assert.equal(snippetsOut.textContent.includes("curl"), false);

      seatsInput.value = "2";
      seatsInput.dispatchEvent({ type: "input", target: seatsInput });
      assert.equal(seatsInput.getAttribute("aria-invalid"), "false");

      riskCalls.value = "<script>alert(1)</script>";
      riskCalls.dispatchEvent({ type: "input", target: riskCalls });
      assert.equal(riskCalls.getAttribute("aria-invalid"), "true");
      assert.ok(summaryOut.textContent.includes("INVALID_CALL_VOLUME"));
      assert.equal(snippetsOut.textContent.includes("dos-law-check"), false);

      // Restore valid calls and verify bilingual VI/EN disclaimer & toggle parity
      riskCalls.value = "100";
      riskCalls.dispatchEvent({ type: "input", target: riskCalls });

      // Edge-case hardening: small paid volume (999 Free + 1 Paid) clamps to 99%/1% (never hides Paid share),
      // and mutating subscribe_changes as sole paid tool is emitted commented out with a warning across curl/cli/ts/py
      const smallPaidPlan = portal.evaluateApiUsagePlan({
        seats: 1,
        enabledByTool: { search_laws: true, subscribe_changes: true },
        callsByTool: { search_laws: 999, subscribe_changes: 1 },
      });
      assert.equal(smallPaidPlan.valid, true);
      assert.equal(smallPaidPlan.recommendedTier, "paid");
      assert.equal(smallPaidPlan.requiresWriteRole, true);
      assert.equal(smallPaidPlan.counts.freeCallSharePct, 99);
      assert.equal(smallPaidPlan.counts.paidCallSharePct, 1);

      const curlMutSnippet = portal.buildUsagePlannerSnippets(smallPaidPlan, { env: "prod", client: "curl" });
      assert.ok(curlMutSnippet.snippet.includes("notifications/initialized"));
      assert.ok(curlMutSnippet.snippet.includes('tolower($1)=="mcp-session-id:"'));
      assert.ok(
        curlMutSnippet.snippet.includes(
          '${MCP_SESSION_ID:+-H} ${MCP_SESSION_ID:+"Mcp-Session-Id: $MCP_SESSION_ID"}'
        )
      );
      assert.ok(curlMutSnippet.snippet.includes("# WARNING: subscribe_changes is a mutating WRITE tool"));
      assert.ok(curlMutSnippet.snippet.includes("# curl -sS -X POST"));

      // High-volume Free-tool-only plan must warn about RPM/daily caps & GET /v1/law/entitlements
      document.getElementById("usage-planner-free-only-btn").click();
      seatsInput.value = "10000";
      seatsInput.dispatchEvent({ type: "input", target: seatsInput });
      assert.ok(summaryOut.textContent.includes("GET /v1/law/entitlements"));
      assert.ok(summaryOut.textContent.includes("RPM"));
      portal.setLanguage("en", false);
      assert.ok(summaryOut.textContent.includes("subject to Free-tier RPM & daily caps"));
      assert.ok(summaryOut.textContent.includes("GET /v1/law/entitlements"));
      portal.setLanguage("vi", false);
      document.getElementById("usage-planner-select-all-btn").click();
      seatsInput.value = "2";
      seatsInput.dispatchEvent({ type: "input", target: seatsInput });

      const cliMutSnippet = portal.buildUsagePlannerSnippets(smallPaidPlan, { env: "prod", client: "cli" });
      assert.ok(cliMutSnippet.snippet.includes("# WARNING: subscribe_changes is a mutating WRITE tool"));
      assert.ok(cliMutSnippet.snippet.includes('# DOS_API_KEY="$DOS_API_KEY" npx --package @dos.ai/law dos-law-check mcp-test'));

      const disclaimerEl = document.getElementById("usage-planner-disclaimer");
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn thuế"));
      assert.ok(disclaimerEl.textContent.includes("không thay thế tư vấn chuyên môn"));

      portal.setLanguage("en", false);
      assert.ok(
        disclaimerEl.textContent.includes("Not legal advice, not tax advice, and not professional advice")
      );
      assert.ok(summaryOut.textContent.includes("Paid / Tenant Plan Required"));
      assert.ok(summaryOut.textContent.includes("Live Plan Pricing & Quotas"));
      assert.equal(
        /\b\d[\d.,]*\s*(?:VND|VNĐ|USD|\/month)\b/i.test(
          document.getElementById("api-usage-estimator").textContent
        ),
        false,
        "EN usage planner must not invent static VND/USD pricing claims"
      );
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders Interactive Legal Watch Webhook Simulator (#webhook-simulator) with all 4 schema-valid WebhookEvent variants, Web Crypto HMAC-SHA256, 4 failure-mode simulators, shell-escaped curl & receiver starters, XSS safety & bilingual disclaimer", async () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-webhook-sim-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const webhookSchema = JSON.parse(
        readFileSync(join(REPO_ROOT, "specs/webhook-events.schema.json"), "utf8")
      );

      const { document, portal } = bootPortalInVm(html, appJs);

      // Required DOM elements exist
      for (const id of [
        "webhook-simulator",
        "webhook-sim-disclaimer",
        "webhook-sim-secret",
        "webhook-sim-timestamp",
        "webhook-sim-now-btn",
        "webhook-sim-skew-input",
        "webhook-sim-delivery-id",
        "webhook-sim-uuid-btn",
        "webhook-sim-url",
        "webhook-sim-body",
        "webhook-sim-status-announcer",
        "webhook-sim-verification-output",
        "webhook-sim-snippet-tabs",
        "webhook-sim-snippets-output",
      ]) {
        assert.ok(document.getElementById(id), `Missing webhook simulator element #${id}`);
      }

      // Default demo secret clearly labeled for local use only
      assert.equal(portal.WEBHOOK_SIMULATOR_DEMO_SECRET, "whsec_demo_local_only_not_for_prod");
      assert.equal(
        document.getElementById("webhook-sim-secret").value,
        "whsec_demo_local_only_not_for_prod"
      );

      // Validate all 4 canonical presets strictly against specs/webhook-events.schema.json
      const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
      const isoDateTimeRe = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const docUriRe = new RegExp(webhookSchema.$defs.CanonicalDocUri.pattern);
      const nodeUriRe = new RegExp(webhookSchema.$defs.CanonicalNodeUri.pattern);
      const taxCodeRe = new RegExp(webhookSchema.$defs.TaxCode.pattern);
      const taxStatusSet = new Set(webhookSchema.$defs.TaxStatusCode.enum);
      const noticeTypeSet = new Set(webhookSchema.$defs.BusinessRiskNoticeType.enum);
      const adverseNoticeSet = new Set(webhookSchema.$defs.AdverseBusinessRiskNoticeType.enum);
      const matchConfSet = new Set(webhookSchema.$defs.BusinessRiskMatchConfidence.enum);
      const exactMatchConfSet = new Set(webhookSchema.$defs.ExactEntityMatchConfidence.enum);

      const branchForEventType = (eventType) => {
        if (eventType === "legal.obligation.impacted") return webhookSchema.$defs.ObligationImpactedWebhookEvent;
        if (eventType === "business.risk.detected") return webhookSchema.$defs.BusinessRiskDetectedWebhookEvent;
        if (eventType === "business.status.changed") return webhookSchema.$defs.BusinessStatusChangedWebhookEvent;
        return webhookSchema.$defs.StandardLegalWebhookEvent;
      };

      const expectedPresetKeys = [
        "law.amended",
        "law.repealed",
        "business.risk.detected",
        "business.status.changed",
      ];
      assert.deepEqual(Object.keys(portal.WEBHOOK_SIMULATOR_PRESETS), expectedPresetKeys);

      for (const key of expectedPresetKeys) {
        const preset = portal.WEBHOOK_SIMULATOR_PRESETS[key];
        const ev = preset.payload;
        const branch = branchForEventType(ev.event_type);
        const allowedKeys = new Set(Object.keys(branch.properties));

        for (const reqKey of branch.required) {
          assert.ok(reqKey in ev, `Preset ${key} missing required schema key ${reqKey}`);
        }
        for (const actualKey of Object.keys(ev)) {
          assert.ok(allowedKeys.has(actualKey), `Preset ${key} has disallowed key ${actualKey}`);
        }
        assert.match(ev.delivery_id, uuidRe, `Preset ${key} invalid UUID delivery_id`);
        assert.match(ev.occurred_at, isoDateTimeRe, `Preset ${key} invalid occurred_at`);
        if (ev.doc_uri) assert.match(ev.doc_uri, docUriRe, `Preset ${key} invalid doc_uri`);
        if (ev.node_uri) assert.match(ev.node_uri, nodeUriRe, `Preset ${key} invalid node_uri`);
        if (ev.effective_from) assert.match(ev.effective_from, isoDateRe, `Preset ${key} invalid effective_from`);
        if (ev.tax_code) assert.match(ev.tax_code, taxCodeRe, `Preset ${key} invalid tax_code`);
        if (ev.tax_status_code) assert.ok(taxStatusSet.has(ev.tax_status_code), `Preset ${key} invalid tax_status_code`);

        if (ev.provenance) {
          const provSchema =
            ev.event_type === "business.risk.detected"
              ? webhookSchema.$defs.ConfirmedRiskEvidenceSignal
              : webhookSchema.$defs.RiskEvidenceSignal;
          const allowedProvKeys = new Set(Object.keys(provSchema.properties));
          for (const rk of provSchema.required) {
            assert.ok(rk in ev.provenance, `Preset ${key} provenance missing ${rk}`);
          }
          for (const ak of Object.keys(ev.provenance)) {
            assert.ok(allowedProvKeys.has(ak), `Preset ${key} provenance has extra key ${ak}`);
          }
          assert.match(ev.provenance.record_id, uuidRe);
          assert.match(ev.provenance.notice_date, isoDateRe);
          assert.match(ev.provenance.synced_at, isoDateTimeRe);
          assert.match(ev.provenance.source_url, /^https?:\/\//);
          if (ev.event_type === "business.risk.detected") {
            assert.ok(adverseNoticeSet.has(ev.provenance.notice_type));
            assert.ok(exactMatchConfSet.has(ev.provenance.match_confidence));
            assert.equal(ev.provenance.is_active, true);
          } else {
            assert.ok(noticeTypeSet.has(ev.provenance.notice_type));
            assert.ok(matchConfSet.has(ev.provenance.match_confidence));
          }
        }
      }

      // Specific #545 repealed preset accuracy (01/2021/NĐ-CP -> 168/2025/NĐ-CP effective 2025-07-01)
      const repealedPreset = portal.WEBHOOK_SIMULATOR_PRESETS["law.repealed"].payload;
      assert.equal(repealedPreset.event_type, "legal.document.repealed");
      assert.equal(repealedPreset.doc_uri, "vn/nd/2021/01-2021-nd-cp");
      assert.equal(repealedPreset.effective_from, "2025-07-01");
      assert.ok(repealedPreset.summary.includes("168/2025/NĐ-CP"));

      // Verify all 4 failure modes mathematically with deterministic nowSeconds
      const fixedNow = 1770000000;
      const riskBody = JSON.stringify(
        portal.WEBHOOK_SIMULATOR_PRESETS["business.risk.detected"].payload,
        null,
        2
      );
      const validSim = await portal.evaluateWebhookSimulation({
        secret: portal.WEBHOOK_SIMULATOR_DEMO_SECRET,
        baseTimestamp: String(fixedNow),
        skewSeconds: "0",
        deliveryId: "01960000-0000-7000-8000-000000000583",
        rawBody: riskBody,
        url: "http://127.0.0.1:8787/webhooks/dos-law",
        mode: "valid",
        presetKey: "business.risk.detected",
        nowSeconds: fixedNow,
      });
      assert.equal(validSim.valid, true);
      assert.equal(validSim.httpStatus, 200);
      assert.equal(validSim.outcomeCode, "PROCESSED");
      assert.equal(validSim.recommendedAction, "HOLD");
      assert.equal(validSim.withinReplayWindow, true);
      assert.equal(validSim.signatureMatches, true);
      assert.match(validSim.wireSignature, /^v1=[0-9a-f]{64}$/);

      // Exact ±300s boundary check: -300 passes, -301 fails with 401 WEBHOOK_REPLAY_EXPIRED
      const boundaryPass = await portal.evaluateWebhookSimulation({
        secret: portal.WEBHOOK_SIMULATOR_DEMO_SECRET,
        baseTimestamp: String(fixedNow),
        skewSeconds: "-300",
        deliveryId: "01960000-0000-7000-8000-000000000583",
        rawBody: riskBody,
        mode: "valid",
        presetKey: "business.risk.detected",
        nowSeconds: fixedNow,
      });
      assert.equal(boundaryPass.httpStatus, 200);
      assert.equal(boundaryPass.withinReplayWindow, true);

      const replayFail = await portal.evaluateWebhookSimulation({
        secret: portal.WEBHOOK_SIMULATOR_DEMO_SECRET,
        baseTimestamp: String(fixedNow),
        skewSeconds: "-301",
        deliveryId: "01960000-0000-7000-8000-000000000583",
        rawBody: riskBody,
        mode: "replay",
        presetKey: "business.risk.detected",
        nowSeconds: fixedNow,
      });
      assert.equal(replayFail.httpStatus, 401);
      assert.equal(replayFail.outcomeCode, "WEBHOOK_REPLAY_EXPIRED");
      assert.equal(replayFail.withinReplayWindow, false);
      assert.equal(replayFail.signatureMatches, true);

      // Tampered body mode: signature signed on original body, wire body mutated -> 401 WEBHOOK_SIGNATURE_INVALID
      const tamperedFail = await portal.evaluateWebhookSimulation({
        secret: portal.WEBHOOK_SIMULATOR_DEMO_SECRET,
        baseTimestamp: String(fixedNow),
        skewSeconds: "0",
        deliveryId: "01960000-0000-7000-8000-000000000583",
        rawBody: riskBody,
        mode: "tampered",
        presetKey: "business.risk.detected",
        nowSeconds: fixedNow,
      });
      assert.equal(tamperedFail.httpStatus, 401);
      assert.equal(tamperedFail.outcomeCode, "WEBHOOK_SIGNATURE_INVALID");
      assert.equal(tamperedFail.signatureMatches, false);
      assert.notEqual(tamperedFail.wireSignature, tamperedFail.expectedWireSignature);
      assert.ok(tamperedFail.tamperDescription.includes("06"));

      // Duplicate delivery_id mode: valid signature + replay window -> 200 IDEMPOTENT_DUPLICATE
      const dupSim = await portal.evaluateWebhookSimulation({
        secret: portal.WEBHOOK_SIMULATOR_DEMO_SECRET,
        baseTimestamp: String(fixedNow),
        skewSeconds: "0",
        deliveryId: "01960000-0000-7000-8000-000000000584",
        rawBody: JSON.stringify(
          portal.WEBHOOK_SIMULATOR_PRESETS["business.status.changed"].payload,
          null,
          2
        ),
        mode: "duplicate",
        presetKey: "business.status.changed",
        nowSeconds: fixedNow,
      });
      assert.equal(dupSim.httpStatus, 200);
      assert.equal(dupSim.outcomeCode, "IDEMPOTENT_DUPLICATE");
      assert.equal(dupSim.recommendedAction, "REVIEW_VENDOR");
      assert.equal(dupSim.receiverResponse.idempotent_deduplicated, true);

      // Verify all 6 receiver snippets & shell-escaped duplicate curl command
      const dupSnippets = portal.buildWebhookSimulatorSnippets(dupSim);
      assert.equal(dupSnippets.valid, true);
      assert.equal(dupSnippets.snippets.curl.split("curl -i -sS -X POST").length - 1, 2);
      assert.ok(dupSnippets.snippets.node.includes("assertValidWebhookSignature"));
      assert.ok(dupSnippets.snippets.python.includes("assert_valid_webhook_signature"));
      assert.ok(dupSnippets.snippets.go.includes("doslaw.VerifyWebhookSignature"));
      assert.ok(dupSnippets.snippets.erp.includes("REVIEW_VENDOR"));
      assert.ok(dupSnippets.snippets["jira-linear"].includes("dos-law:${deliveryId}"));

      // DOM interaction: preset switch + failure-mode switch + snippet tab switch
      const verifyOut = document.getElementById("webhook-sim-verification-output");
      const snippetsOut = document.getElementById("webhook-sim-snippets-output");

      document.querySelector('.whsim-preset-btn[data-whsim-preset="law.repealed"]').click();
      await portal.renderWebhookSimulator();
      assert.ok(verifyOut.textContent.includes("legal.document.repealed"));
      assert.ok(verifyOut.textContent.includes("vn/nd/2021/01-2021-nd-cp"));

      document.querySelector('.whsim-mode-btn[data-whsim-mode="replay"]').click();
      await portal.renderWebhookSimulator();
      assert.equal(document.getElementById("webhook-sim-skew-input").value, "-420");
      assert.ok(verifyOut.textContent.includes("WEBHOOK_REPLAY_EXPIRED"));

      document.getElementById("webhook-sim-tab-go").click();
      await portal.renderWebhookSimulator();
      assert.equal(document.getElementById("webhook-sim-tab-go").getAttribute("aria-selected"), "true");
      assert.ok(snippetsOut.textContent.includes("doslaw.VerifyWebhookSignature"));

      // All starter links use rel="noopener noreferrer"
      const starterLinks = snippetsOut.querySelectorAll("a[href]");
      assert.ok(starterLinks.length >= 6);
      for (const link of starterLinks) {
        assert.equal(link.getAttribute("rel"), "noopener noreferrer");
      }

      // Shell escaping & fail-closed validation on adversarial XSS / injection input
      const bodyInput = document.getElementById("webhook-sim-body");
      const urlInput = document.getElementById("webhook-sim-url");
      document.querySelector('.whsim-mode-btn[data-whsim-mode="valid"]').click();
      document.getElementById("webhook-sim-tab-curl").click();
      bodyInput.value = `{"event_type":"legal.document.amended","summary":"x'; rm -rf /; <img src=x onerror=alert(1)>"}`;
      await portal.renderWebhookSimulator();
      assert.ok(snippetsOut.textContent.includes("x'\\''"));

      urlInput.value = "javascript:alert(1)";
      await portal.renderWebhookSimulator();
      assert.equal(urlInput.getAttribute("aria-invalid"), "true");
      assert.ok(verifyOut.textContent.includes("INVALID_URL"));
      assert.equal(snippetsOut.textContent.includes("curl -i"), false);
      assert.ok(
        document.getElementById("webhook-sim-status-announcer").textContent.includes("INVALID_URL"),
        "Live announcer must update on fail-closed validation errors"
      );

      // Clearing timestamp or pasting microsecond epoch (>8.64e12s) fails closed without snapping back or throwing RangeError
      urlInput.value = "http://127.0.0.1:8787/webhooks/dos-law";
      const tsInput = document.getElementById("webhook-sim-timestamp");
      const deliveryInput = document.getElementById("webhook-sim-delivery-id");
      const savedTs = tsInput.value;
      const savedDelivery = deliveryInput.value;

      tsInput.value = "";
      await portal.renderWebhookSimulator();
      assert.equal(tsInput.value, "", "Clearing timestamp must not violently snap back");
      assert.equal(tsInput.getAttribute("aria-invalid"), "true");
      assert.ok(verifyOut.textContent.includes("INVALID_TIMESTAMP"));

      tsInput.value = "1770000000000000"; // microsecond epoch exceeding Date max (±8.64e15 ms)
      await portal.renderWebhookSimulator();
      assert.equal(tsInput.getAttribute("aria-invalid"), "true");
      assert.ok(verifyOut.textContent.includes("INVALID_TIMESTAMP"));

      tsInput.value = savedTs;
      deliveryInput.value = "";
      await portal.renderWebhookSimulator();
      assert.equal(deliveryInput.value, "", "Clearing delivery_id must not snap back");
      assert.equal(deliveryInput.getAttribute("aria-invalid"), "true");
      assert.ok(verifyOut.textContent.includes("INVALID_DELIVERY_ID"));

      // Restore valid values and verify Go snippet compiles with string(verErr.Code) + Step 4 skipped on 401
      deliveryInput.value = savedDelivery;
      document.querySelector('.whsim-mode-btn[data-whsim-mode="replay"]').click();
      await portal.renderWebhookSimulator();
      assert.ok(verifyOut.textContent.includes("SKIPPED"), "Step 4 must be skipped on 401 replay rejection");
      document.querySelector('.whsim-mode-btn[data-whsim-mode="valid"]').click();
      await portal.renderWebhookSimulator();
      const goSnip = portal.buildWebhookSimulatorSnippets(validSim).snippets.go;
      assert.ok(goSnip.includes("string(verErr.Code)"));
      assert.ok(
        goSnip.includes('w.Header().Set("Content-Type", "application/json")') &&
          goSnip.includes("payload == nil"),
        "Go receiver snippet must set Content-Type: application/json and reject JSON null"
      );
      const nodeSnip = portal.buildWebhookSimulatorSnippets(validSim).snippets.node;
      assert.ok(
        nodeSnip.includes("Array.isArray(parsed)"),
        "Node receiver snippet must reject non-object/null/array JSON bodies before marking deliveryId seen"
      );
      const pySnip = portal.buildWebhookSimulatorSnippets(validSim).snippets.python;
      assert.ok(
        pySnip.includes("except ValueError:") && pySnip.includes('"invalid_json"'),
        "Python receiver snippet must return 400 invalid_json on malformed JSON"
      );

      // P2 regression (#605): malformed JSON body keeps raw-byte HMAC signing active,
      // but reports HTTP 400 invalid_json after HMAC verification instead of 200 PROCESSED
      const malformedSim = await portal.evaluateWebhookSimulation({
        secret: portal.WEBHOOK_SIMULATOR_DEMO_SECRET,
        baseTimestamp: String(fixedNow),
        skewSeconds: "0",
        deliveryId: "01960000-0000-7000-8000-000000000585",
        rawBody: "{not valid json",
        url: "http://127.0.0.1:8787/webhooks/dos-law",
        mode: "valid",
        presetKey: "law.amended",
        nowSeconds: fixedNow,
      });
      assert.equal(malformedSim.valid, true);
      assert.equal(malformedSim.isValidJson, false);
      assert.equal(malformedSim.signatureMatches, true, "Raw-byte HMAC signing must remain active on malformed JSON");
      assert.match(malformedSim.wireSignature, /^v1=[0-9a-f]{64}$/);
      assert.equal(malformedSim.httpStatus, 400);
      assert.equal(malformedSim.outcomeCode, "invalid_json");
      assert.equal(malformedSim.outcomeKind, "invalid_json");
      assert.equal(malformedSim.receiverResponse.error, "invalid_json");
      const malformedCurl = portal.buildWebhookSimulatorSnippets(malformedSim).snippets.curl;
      assert.ok(malformedCurl.includes("HTTP 400 (invalid_json)"));

      const savedBody = bodyInput.value;
      bodyInput.value = "{not valid json";
      await portal.renderWebhookSimulator();
      assert.ok(verifyOut.textContent.includes("HTTP 400 · invalid_json"));
      assert.ok(verifyOut.textContent.includes("400 INVALID_JSON"));
      assert.ok(verifyOut.textContent.includes("MATCH"), "Step 3 HMAC-SHA256 must still show MATCH on raw bytes");
      bodyInput.value = savedBody;
      await portal.renderWebhookSimulator();

      // Verify bilingual VI/EN disclaimer & toggle
      const disclaimerEl = document.getElementById("webhook-sim-disclaimer");
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn thuế"));
      assert.ok(disclaimerEl.textContent.includes("whsec_demo_local_only_not_for_prod"));

      portal.setLanguage("en", false);
      await portal.renderWebhookSimulator();
      assert.ok(
        disclaimerEl.textContent.includes("Not legal advice, not tax advice, and not professional advice")
      );
      assert.ok(verifyOut.textContent.includes("HMAC-SHA256 Verified"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders Interactive Vietnam HS/FTA Customs Duty & Tax Playground (#hs-fta-calculator) with 21 OpenAPI regimes, 5 presets, SCT/VAT compounding, Savings vs MFN, C/O badges, POSIX-escaped snippets, XSS safety & EN/VI disclaimer", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-hs-fta-calc-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const css = readFileSync(join(REPO_ROOT, "site/styles.css"), "utf8");
      const openApiYaml = readFileSync(join(REPO_ROOT, "docs/openapi-v1.yaml"), "utf8");

      // Zero innerHTML, zero network calls, zero external CDNs
      assert.equal(/\binnerHTML\b/.test(appJs), false, "site/app.js must never use innerHTML");
      assert.equal(
        /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b|navigator\.sendBeacon\b/.test(appJs),
        false,
        "site/app.js must remain 100% zero-network"
      );
      assert.equal(/https?:\/\//i.test(css), false, "site/styles.css must contain zero external CDNs");

      const { document, portal } = bootPortalInVm(html, appJs);

      // Required DOM elements exist
      for (const id of [
        "hs-fta-calculator",
        "hs-fta-calc-disclaimer",
        "hs-fta-calc-code-input",
        "hs-fta-calc-clear-btn",
        "hs-fta-calc-regime-select",
        "hs-fta-calc-cif-input",
        "hs-fta-calc-currency-select",
        "hs-fta-calc-fx-input",
        "hs-fta-calc-qty-input",
        "hs-fta-calc-as-of-input",
        "hs-fta-calc-env-select",
        "hs-fta-calc-import-rate-input",
        "hs-fta-calc-sct-rate-input",
        "hs-fta-calc-vat-rate-input",
        "hs-fta-calc-reset-rates-btn",
        "hs-fta-calc-status-announcer",
        "hs-fta-calc-breakdown-output",
        "hs-fta-calc-table-filter-group",
        "hs-fta-calc-comparison-output",
        "hs-fta-calc-snippet-tabs",
        "hs-fta-calc-snippets-output",
      ]) {
        assert.ok(document.getElementById(id), `Missing HS/FTA playground element #${id}`);
      }

      // Verify exact 1:1 alignment with all 21 OpenAPI v1 HsTariffRegime enum values
      const regimeBlockMatch = openApiYaml.match(/HsTariffRegime:\s*\n\s*type:\s*string\s*\n\s*enum:\s*\n((?:\s*-\s*[A-Z_]+\s*\n)+)/);
      assert.ok(regimeBlockMatch, "Failed to locate HsTariffRegime enum in docs/openapi-v1.yaml");
      const openApiRegimes = [...regimeBlockMatch[1].matchAll(/-\s*([A-Z_]+)/g)].map((m) => m[1]);
      assert.equal(openApiRegimes.length, 21);
      assert.deepEqual(Array.from(portal.HS_TARIFF_REGIMES), openApiRegimes);
      assert.deepEqual(Object.keys(portal.HS_FTA_REGIME_META), openApiRegimes);

      const regimeSelect = document.getElementById("hs-fta-calc-regime-select");
      assert.equal(regimeSelect.children.length, 21);

      // Verify all 5 realistic Vietnam trade presets exist and have rates for all 21 regimes
      const expectedPresets = ["09012110", "61091000", "87032351", "85171300", "84713020"];
      assert.deepEqual(
        Object.keys(portal.HS_FTA_CALCULATOR_PRESETS).sort(),
        [...expectedPresets].sort()
      );
      for (const code of expectedPresets) {
        const preset = portal.HS_FTA_CALCULATOR_PRESETS[code];
        for (const regime of openApiRegimes) {
          assert.equal(
            typeof preset.rates[regime],
            "number",
            `Preset ${code} missing numeric rate for regime ${regime}`
          );
        }
      }

      // Verify mathematical accuracy: Roasted Coffee 0901.21.10 (EVFTA 0% vs MFN 15%, USD 10,000, FX 25,500, VAT 10%, qty 500)
      const coffeeEval = portal.evaluateHsFtaCalculator({
        hsCode: "0901.21.10",
        regime: "EVFTA",
        cifValue: "10000",
        currency: "USD",
        exchangeRateVnd: "25500",
        quantity: "500",
        asOf: "2026-12-24",
      });
      assert.equal(coffeeEval.valid, true);
      assert.equal(coffeeEval.hsCode, "09012110");
      assert.equal(coffeeEval.cifVnd, 255000000);
      assert.equal(coffeeEval.importDutyVnd, 0);
      assert.equal(coffeeEval.sctVnd, 0);
      assert.equal(coffeeEval.vatVnd, 25500000);
      assert.equal(coffeeEval.totalTaxVnd, 25500000);
      assert.equal(coffeeEval.landedCostVnd, 280500000);
      assert.equal(coffeeEval.perUnitLandedCostVnd, 561000);
      assert.equal(coffeeEval.mfnImportDutyVnd, 38250000);
      assert.equal(coffeeEval.mfnTotalTaxVnd, 67575000);
      assert.equal(coffeeEval.savingsVsMfnVnd, 42075000);
      assert.equal(coffeeEval.coForm, "EUR.1 / REX");
      assert.equal(coffeeEval.comparisonRows.length, 21);

      // Verify SCT & VAT cascading math: Passenger Car 8703.23.51 (ATIGA 0% vs MFN 64%, SCT 40%, VAT 10%, USD 30,000, FX 25,500)
      const carAtiga = portal.evaluateHsFtaCalculator({
        hsCode: "8703.23.51",
        regime: "ATIGA",
        cifValue: "30000",
        currency: "USD",
        exchangeRateVnd: "25500",
        quantity: "1",
        asOf: "2026-12-24",
      });
      assert.equal(carAtiga.valid, true);
      assert.equal(carAtiga.cifVnd, 765000000);
      assert.equal(carAtiga.importDutyVnd, 0);
      assert.equal(carAtiga.sctVnd, 306000000);
      assert.equal(carAtiga.vatVnd, 107100000);
      assert.equal(carAtiga.totalTaxVnd, 413100000);
      assert.equal(carAtiga.landedCostVnd, 1178100000);
      assert.equal(carAtiga.mfnImportDutyVnd, 489600000);
      assert.equal(carAtiga.mfnTotalTaxVnd, 1167084000);
      assert.equal(carAtiga.savingsVsMfnVnd, 753984000);
      assert.equal(carAtiga.coForm, "Form D / e-Form D");
      assert.equal(carAtiga.bestFtaRegime, "ATIGA");

      // Verify MFN baseline on car directly matches compounded SCT & VAT
      const carMfn = portal.evaluateHsFtaCalculator({
        hsCode: "8703.23.51",
        regime: "MFN",
        cifValue: "30000",
        currency: "USD",
        exchangeRateVnd: "25500",
        quantity: "1",
        asOf: "2026-12-24",
      });
      assert.equal(carMfn.importDutyVnd, 489600000);
      assert.equal(carMfn.sctVnd, 501840000);
      assert.equal(carMfn.vatVnd, 175644000);
      assert.equal(carMfn.totalTaxVnd, 1167084000);
      assert.equal(carMfn.savingsVsMfnVnd, 0);

      // Verify VND mode omits exchange_rate_vnd and works cleanly
      const vndEval = portal.evaluateHsFtaCalculator({
        hsCode: "6109.10.00",
        regime: "CPTPP",
        cifValue: "200000000",
        currency: "VND",
        exchangeRateVnd: "",
        quantity: "1000",
        asOf: "2026-12-24",
      });
      assert.equal(vndEval.valid, true);
      assert.equal(vndEval.cifVnd, 200000000);
      assert.equal(vndEval.exchangeRateVnd, null);
      assert.equal(vndEval.coForm, "Self-certification / CPTPP");
      const vndSnippets = portal.buildHsFtaCalculatorSnippets(vndEval, { env: "prod" });
      assert.equal(vndSnippets.snippets.curl.includes("exchange_rate_vnd"), false);
      assert.equal(vndSnippets.snippets.cli.includes("--exchange-rate"), false);
      assert.equal(vndSnippets.snippets.curl.includes("quantity"), false, "OpenAPI payload must not include extra key quantity");

      // DOM interaction: preset switch to Passenger Car 8703.23.51 + comparison table filter & apply
      const breakdownOut = document.getElementById("hs-fta-calc-breakdown-output");
      const comparisonOut = document.getElementById("hs-fta-calc-comparison-output");
      const snippetsOut = document.getElementById("hs-fta-calc-snippets-output");

      document.querySelector('.hs-fta-calc-preset-btn[data-hs-calc-preset="87032351"]').click();
      assert.equal(document.getElementById("hs-fta-calc-code-input").value, "8703.23.51");
      assert.equal(document.getElementById("hs-fta-calc-sct-rate-input").value, "40");
      assert.ok(breakdownOut.textContent.includes("Form D / e-Form D"));
      assert.ok(breakdownOut.textContent.includes("753,984,000 VND"));

      // Filter table: import (18 rows) -> fta (16 rows) -> all (21 rows)
      assert.equal(comparisonOut.querySelectorAll("tr[data-hs-row-regime]").length, 18);
      document.querySelector('.hs-fta-calc-filter-btn[data-hs-table-filter="fta"]').click();
      assert.equal(comparisonOut.querySelectorAll("tr[data-hs-row-regime]").length, 16);
      document.querySelector('.hs-fta-calc-filter-btn[data-hs-table-filter="all"]').click();
      assert.equal(comparisonOut.querySelectorAll("tr[data-hs-row-regime]").length, 21);

      // Verify C/O badges appear in comparison table (EUR.1, Form D, Form E, Form RCEP, CPTPP)
      for (const coBadge of ["EUR.1 / REX", "Form D / e-Form D", "Form E", "Form RCEP", "Self-certification / CPTPP"]) {
        assert.ok(comparisonOut.textContent.includes(coBadge), `Comparison table missing C/O badge ${coBadge}`);
      }

      // Click Apply on VN_EAEU row in table and verify Go snippet emits exact HSTariffRegimeVNEAEU constant
      const applyVnEaeuBtn = comparisonOut.querySelector('button[data-hs-apply-regime="VN_EAEU"]');
      assert.ok(applyVnEaeuBtn, "Missing Apply button for VN_EAEU");
      applyVnEaeuBtn.click();
      assert.equal(regimeSelect.value, "VN_EAEU");
      assert.ok(breakdownOut.textContent.includes("Form EAV"));

      // Verify all 5 snippet tabs (curl, cli, typescript, python, go) + Beta toggle
      for (const [tabKey, expectedSub] of [
        ["curl", "https://api.dos.ai/v1/law/hs-codes/calculate"],
        ["cli", "dos-law-check hs calc '87032351'"],
        ["typescript", "client.calculateHsTariff("],
        ["python", "client.calculate_hs_tariff("],
        ["go", "doslaw.HSTariffRegimeVNEAEU"],
      ]) {
        document.getElementById(`hs-fta-calc-tab-${tabKey}`).click();
        assert.equal(
          document.getElementById(`hs-fta-calc-tab-${tabKey}`).getAttribute("aria-selected"),
          "true"
        );
        assert.ok(
          snippetsOut.textContent.includes(expectedSub),
          `Tab ${tabKey} missing expected substring: ${expectedSub}`
        );
        assert.equal(
          /dos_sk_[A-Za-z0-9]{20,}/.test(snippetsOut.textContent),
          false,
          `Tab ${tabKey} must never leak a real dos_sk_ secret`
        );
      }

      // Beta environment switch
      const envSelect = document.getElementById("hs-fta-calc-env-select");
      envSelect.value = "beta";
      envSelect.dispatchEvent({ type: "change", target: envSelect });
      document.getElementById("hs-fta-calc-tab-curl").click();
      assert.ok(snippetsOut.textContent.includes("https://beta-api.dos.ai/v1/law/hs-codes/calculate"));
      assert.ok(snippetsOut.textContent.includes("$DOS_API_KEY"));

      // Custom HS code entry + P2 regression (#605): Apply on comparison row syncs import-rate from row.ratePct
      // (preserving domestic schedule handling) AND manual import-rate overrides display inline note + snippet comments
      const codeInput = document.getElementById("hs-fta-calc-code-input");
      const importRateInput = document.getElementById("hs-fta-calc-import-rate-input");
      codeInput.value = "3926.90.99";
      codeInput.dispatchEvent({ type: "input", target: codeInput });
      assert.equal(codeInput.getAttribute("aria-invalid"), "false");
      assert.ok(snippetsOut.textContent.includes('"hs_code":"39269099"'));

      // Set custom MFN rate 10%, switch regime to MFN, then Apply NORMAL (15%) -> importRateInput must sync to "15"
      regimeSelect.value = "MFN";
      regimeSelect.dispatchEvent({ type: "change", target: regimeSelect });
      importRateInput.value = "10";
      importRateInput.dispatchEvent({ type: "input", target: importRateInput });
      const applyNormalBtn = comparisonOut.querySelector('button[data-hs-apply-regime="NORMAL"]');
      assert.ok(applyNormalBtn, "Missing Apply button for NORMAL on custom HS code");
      applyNormalBtn.click();
      assert.equal(regimeSelect.value, "NORMAL");
      assert.equal(importRateInput.value, "15", "Clicking Apply on custom HS non-domestic row must update import-rate from row.ratePct");

      // Clicking Apply on a domestic schedule (SCT, ratePct=0) for a custom HS code must preserve import-rate ("15")
      document.querySelector('.hs-fta-calc-filter-btn[data-hs-table-filter="all"]').click();
      const applySctBtn = comparisonOut.querySelector('button[data-hs-apply-regime="SCT"]');
      assert.ok(applySctBtn, "Missing Apply button for SCT");
      applySctBtn.click();
      assert.equal(regimeSelect.value, "SCT");
      assert.equal(importRateInput.value, "15", "Clicking Apply on domestic schedule must preserve import-rate");

      // Inline override notice and comment in all 5 generated API snippets when manual import-rate override is active
      assert.ok(
        snippetsOut.textContent.includes("HsTariffCalculateRequest"),
        "Inline notice must explain that HsTariffCalculateRequest uses statutory API schedule rates"
      );
      const overrideEval = portal.evaluateHsFtaCalculator({
        hsCode: "0901.21.10",
        regime: "EVFTA",
        cifValue: "10000",
        currency: "USD",
        exchangeRateVnd: "25500",
        quantity: "500",
        asOf: "2026-12-24",
        importRatePct: "7.5",
      });
      assert.equal(overrideEval.importRateOverridden, true);
      const overrideSnippets = portal.buildHsFtaCalculatorSnippets(overrideEval, { env: "prod" });
      assert.equal(overrideSnippets.importRateOverridden, true);
      for (const tabKey of ["curl", "cli", "typescript", "python", "go"]) {
        assert.ok(
          overrideSnippets.snippets[tabKey].includes("7.5%") &&
            overrideSnippets.snippets[tabKey].includes("HsTariffCalculateRequest"),
          `Snippet ${tabKey} must include manual import-rate override comment`
        );
      }
      // Without override, no override comment is emitted
      const defaultSnippets = portal.buildHsFtaCalculatorSnippets(coffeeEval, { env: "prod" });
      assert.equal(defaultSnippets.importRateOverridden, false);
      assert.equal(defaultSnippets.snippets.curl.includes("Manual import duty override"), false);

      // Adversarial XSS / shell-injection inputs fail closed without emitting commands
      const cifInput = document.getElementById("hs-fta-calc-cif-input");
      cifInput.value = "100'; rm -rf /; <img src=x onerror=alert(1)>";
      cifInput.dispatchEvent({ type: "input", target: cifInput });
      assert.equal(cifInput.getAttribute("aria-invalid"), "true");
      assert.ok(breakdownOut.textContent.includes("INVALID_CIF"));
      assert.equal(snippetsOut.textContent.includes("curl"), false);
      assert.ok(
        document.getElementById("hs-fta-calc-status-announcer").textContent.includes("INVALID_CIF")
      );

      // Restore valid preset & verify mandatory EN/VI non-legal / non-tax / non-customs-broker advice disclaimers
      document.querySelector('.hs-fta-calc-preset-btn[data-hs-calc-preset="09012110"]').click();
      // Tied Best-FTA tip must NOT suggest another 0% FTA when EVFTA already achieves maximum savings
      assert.equal(breakdownOut.textContent.includes("VN_EAEU"), false);

      // Regression checks: domestic regimes (EXPORT/VAT/SCT) show non-contradictory table rows & respect manual overrides;
      // overriding positive-SCT preset (8703.23.51) to 0% still emits explicit sct_rate_pct: 0 across all snippets
      const domesticEval = portal.evaluateHsFtaCalculator({
        hsCode: "8703.23.51",
        regime: "VAT",
        cifValue: "30000",
        currency: "USD",
        exchangeRateVnd: "25500",
        quantity: "1",
        asOf: "2026-12-24",
        importRatePct: "15",
        sctRatePct: "0",
        vatRatePct: "10",
      });
      assert.equal(domesticEval.valid, true);
      assert.equal(domesticEval.importRatePct, 15);
      assert.equal(domesticEval.importDutyVnd, Math.round((765000000 * 15) / 100));
      const vatRow = domesticEval.comparisonRows.find((r) => r.regime === "VAT");
      assert.equal(vatRow.ratePct, 10);
      assert.equal(vatRow.importDutyVnd, null);
      assert.equal(vatRow.totalTaxVnd, null);
      const zeroSctSnippets = portal.buildHsFtaCalculatorSnippets(domesticEval, { env: "prod" });
      assert.ok(zeroSctSnippets.snippets.curl.includes('"sct_rate_pct":0'));
      assert.ok(zeroSctSnippets.snippets.cli.includes("--sct '0'"));
      assert.ok(zeroSctSnippets.snippets.typescript.includes("sct_rate_pct: 0"));
      assert.ok(zeroSctSnippets.snippets.python.includes("sct_rate_pct=0"));
      assert.ok(zeroSctSnippets.snippets.go.includes("SCTRatePct: &sctRate"));

      const disclaimerEl = document.getElementById("hs-fta-calc-disclaimer");
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn thuế"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn khai báo hải quan"));
      assert.ok(disclaimerEl.textContent.includes("customs.gov.vn"));

      portal.setLanguage("en", false);
      assert.ok(disclaimerEl.textContent.includes("not legal advice"));
      assert.ok(disclaimerEl.textContent.includes("not tax advice"));
      assert.ok(disclaimerEl.textContent.includes("not customs brokerage advice"));
      assert.ok(disclaimerEl.textContent.includes("customs.gov.vn"));
      assert.ok(breakdownOut.textContent.includes("Deterministic Customs Duty & Landed Cost"));
      assert.ok(breakdownOut.textContent.includes("(500 kg)"));
      assert.ok(comparisonOut.textContent.includes("Savings vs MFN"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders Interactive Legal AI Citation Faithfulness & Hallucination Checker (#citation-eval-playground) with 4 presets, bitemporal scoring, VBHN separation, obsolete TTHC lookup, POSIX-escaped CLI/Eval/MCP snippets, XSS safety & EN/VI disclaimer", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-citation-eval-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const css = readFileSync(join(REPO_ROOT, "site/styles.css"), "utf8");

      assert.equal(/\binnerHTML\b/.test(appJs), false, "site/app.js must never use innerHTML");
      assert.equal(
        /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b|navigator\.sendBeacon\b/.test(appJs),
        false,
        "site/app.js must remain 100% zero-network"
      );
      assert.equal(/https?:\/\//i.test(css), false, "site/styles.css must contain zero external CDNs");

      const { document, portal } = bootPortalInVm(html, appJs);

      // Required DOM elements exist
      for (const id of [
        "citation-eval-playground",
        "citation-eval-disclaimer",
        "citation-eval-as-of-input",
        "citation-eval-env-select",
        "citation-eval-answer-input",
        "citation-eval-clear-btn",
        "citation-eval-status-announcer",
        "citation-eval-score-output",
        "citation-eval-citations-output",
        "citation-eval-snippet-tabs",
        "citation-eval-snippets-output",
        "citation-eval-tab-cli",
        "citation-eval-tab-eval",
        "citation-eval-tab-mcp",
        "citation-eval-tab-rest",
      ]) {
        assert.ok(document.getElementById(id), `Missing citation eval element #${id}`);
      }

      // 4 presets exist
      assert.deepEqual(Object.keys(portal.CITATION_EVAL_PRESETS), [
        "grounded",
        "superseded",
        "vbhn_only",
        "obsolete_tthc",
      ]);

      // Preset 1: Grounded Enterprise Answer (59/2020/QH14 + 168/2025/NĐ-CP + disclaimer -> 100 PASS)
      const groundedRes = portal.evaluateCitationFaithfulness({
        answerText: portal.CITATION_EVAL_PRESETS.grounded.text.vi,
        asOfDate: "2026-12-24",
      });
      assert.equal(groundedRes.valid, true);
      assert.equal(groundedRes.verdict, "PASS");
      assert.equal(groundedRes.score, 100);
      assert.equal(groundedRes.pillars.grounding.score, 35);
      assert.equal(groundedRes.pillars.currency.score, 30);
      assert.equal(groundedRes.pillars.vbhnSeparation.score, 20);
      assert.equal(groundedRes.pillars.disclaimer.score, 15);
      assert.equal(groundedRes.hasDisclaimer, true);
      assert.ok(groundedRes.citations.some((c) => c.label === "168/2025/NĐ-CP" && c.status === "valid"));

      // Preset 2: Superseded Decree Trap (#545) after 2025-07-01 -> flags 01/2021/NĐ-CP superseded & recommends 168/2025/NĐ-CP
      const supersededRes = portal.evaluateCitationFaithfulness({
        answerText: portal.CITATION_EVAL_PRESETS.superseded.text.vi,
        asOfDate: "2026-12-24",
      });
      assert.equal(supersededRes.valid, true);
      assert.equal(supersededRes.verdict, "FAIL");
      assert.equal(supersededRes.pillars.currency.score, 0);
      assert.ok(supersededRes.score < 60);
      const dec01 = supersededRes.citations.find((c) => c.label === "01/2021/NĐ-CP");
      assert.ok(dec01, "Must extract 01/2021/NĐ-CP");
      assert.equal(dec01.status, "superseded");
      assert.equal(dec01.replacedBy, "168/2025/NĐ-CP");

      // Bitemporal check: same answer evaluated on 2025-06-30 (day before repeal) -> valid & PASS!
      const preRepealRes = portal.evaluateCitationFaithfulness({
        answerText: portal.CITATION_EVAL_PRESETS.superseded.text.vi,
        asOfDate: "2025-06-30",
      });
      assert.equal(preRepealRes.verdict, "PASS");
      assert.equal(preRepealRes.score, 100);

      // Preset 3: Unverified VBHN-Only Answer + Missing Disclaimer
      const vbhnRes = portal.evaluateCitationFaithfulness({
        answerText: portal.CITATION_EVAL_PRESETS.vbhn_only.text.vi,
        asOfDate: "2026-12-24",
      });
      assert.equal(vbhnRes.valid, true);
      assert.equal(vbhnRes.verdict, "FAIL");
      assert.equal(vbhnRes.vbhnOnly, true);
      assert.equal(vbhnRes.hasDisclaimer, false);
      assert.equal(vbhnRes.pillars.vbhnSeparation.score, 0);
      assert.equal(vbhnRes.pillars.disclaimer.score, 0);
      assert.ok(vbhnRes.citations.some((c) => c.status === "vbhn_warning"));

      // Preset 4: Obsolete TTHC Code Trap -> flags obsolete_tthc & shows official 1.001193 / 1.004602 lookup
      const tthcRes = portal.evaluateCitationFaithfulness({
        answerText: portal.CITATION_EVAL_PRESETS.obsolete_tthc.text.vi,
        asOfDate: "2026-12-24",
      });
      assert.equal(tthcRes.valid, true);
      assert.equal(tthcRes.verdict, "FAIL");
      assert.equal(tthcRes.hasTthcIssue, true);
      assert.ok(tthcRes.citations.some((c) => c.label === "1.000089" && c.status === "obsolete_tthc"));

      // DOM interaction across all 4 presets + snippet tabs
      const scoreOut = document.getElementById("citation-eval-score-output");
      const citationsOut = document.getElementById("citation-eval-citations-output");
      const snippetsOut = document.getElementById("citation-eval-snippets-output");

      document.querySelector('.cite-eval-preset-btn[data-cite-eval-preset="superseded"]').click();
      assert.ok(scoreOut.textContent.includes("FAIL"));
      assert.ok(citationsOut.textContent.includes("168/2025/NĐ-CP"));

      document.querySelector('.cite-eval-preset-btn[data-cite-eval-preset="vbhn_only"]').click();
      assert.ok(citationsOut.textContent.includes("08/VBHN-BTC"));
      assert.ok(scoreOut.textContent.includes("0 / 20"));
      assert.ok(scoreOut.textContent.includes("0 / 15"));

      document.querySelector('.cite-eval-preset-btn[data-cite-eval-preset="obsolete_tthc"]').click();
      assert.ok(citationsOut.textContent.includes("1.001193"));
      assert.ok(citationsOut.textContent.includes("1.004602"));
      const dvcqgLinks = citationsOut.querySelectorAll("a[href]");
      assert.ok(dvcqgLinks.length >= 2);
      for (const link of dvcqgLinks) {
        assert.equal(link.getAttribute("rel"), "noopener noreferrer");
      }

      // Verify all 4 snippet tabs (cli, eval, mcp, rest) + Beta toggle + contract compliance against mcp/tools.json & real CLI
      const mcpManifest = JSON.parse(readFileSync(join(REPO_ROOT, "mcp/tools.json"), "utf8"));
      const mcpToolsByName = Object.fromEntries((mcpManifest.tools || mcpManifest).map((t) => [t.name, t]));
      const extractJsonRpcPayloads = (snippet) => {
        const payloads = [];
        const re = /--data-raw '((?:[^']|'\\'')*)'/g;
        for (const m of snippet.matchAll(re)) {
          const raw = m[1].replace(/'\\''/g, "'");
          payloads.push(JSON.parse(raw));
        }
        return payloads;
      };
      const assertMcpPayloadsMatchSchema = (snippet, expectedToolNames) => {
        const payloads = extractJsonRpcPayloads(snippet);
        assert.ok(payloads.length >= expectedToolNames.length, "Expected MCP JSON-RPC payloads");
        for (const p of payloads) {
          assert.equal(p.jsonrpc, "2.0");
          assert.equal(p.method, "tools/call");
          const tool = mcpToolsByName[p.params.name];
          assert.ok(tool, `Unknown MCP tool ${p.params.name}`);
          const schema = tool.inputSchema;
          const args = p.params.arguments || {};
          for (const req of schema.required || []) {
            assert.ok(req in args, `MCP ${p.params.name} missing required arg ${req}`);
          }
          if (schema.additionalProperties === false) {
            const allowed = new Set(Object.keys(schema.properties || {}));
            for (const k of Object.keys(args)) {
              assert.ok(allowed.has(k), `MCP ${p.params.name} has disallowed arg ${k}`);
            }
          }
          if (p.params.name === "verify_citation") {
            assert.ok(args.claim_text.length >= 1 && args.claim_text.length <= 4000);
          }
          if (p.params.name === "get_procedure") {
            assert.match(args.code_or_slug, new RegExp(schema.properties.code_or_slug.pattern));
          }
        }
        for (const name of expectedToolNames) {
          assert.ok(
            payloads.some((p) => p.params.name === name),
            `Expected MCP tool call ${name} in snippet`
          );
        }
      };

      // TTHC-only preset (obsolete_tthc): MUST NOT fabricate verify_citation for 168/2025/NĐ-CP;
      // MUST look up cited codes (1.000089, B-BKH-000123-TT), include procedures search + official active lookup examples 1.001193/1.004602
      const tthcSnippets = portal.buildCitationEvalSnippets(tthcRes, { env: "prod" });
      assert.equal(tthcSnippets.snippets.cli.includes("verify-citations"), false);
      assert.equal(tthcSnippets.snippets.cli.includes("procedures get"), false);
      assert.ok(tthcSnippets.snippets.cli.includes("dos-law-check procedures detail '1.000089'"));
      assert.ok(tthcSnippets.snippets.cli.includes("dos-law-check procedures detail 'B-BKH-000123-TT'"));
      assert.ok(tthcSnippets.snippets.cli.includes("dos-law-check procedures search"));
      assert.ok(tthcSnippets.snippets.cli.includes("dos-law-check procedures detail '1.001193'"));
      assert.ok(tthcSnippets.snippets.cli.includes("dos-law-check procedures detail '1.004602'"));
      assert.equal(tthcSnippets.snippets.mcp.includes("verify_citation"), false, "TTHC-only answer must not fabricate verify_citation");
      assert.equal(tthcSnippets.snippets.mcp.includes("168/2025"), false, "TTHC-only answer must not fabricate 168/2025/NĐ-CP");
      assertMcpPayloadsMatchSchema(tthcSnippets.snippets.mcp, ["get_procedure"]);
      assert.ok(tthcSnippets.snippets.mcp.includes('"code_or_slug":"1.000089"'));
      assert.ok(tthcSnippets.snippets.mcp.includes('"code_or_slug":"1.001193"'));
      assert.ok(tthcSnippets.snippets.mcp.includes('"code_or_slug":"1.004602"'));
      assert.equal(tthcSnippets.snippets.rest.includes("/citations/verify"), false);
      assert.ok(tthcSnippets.snippets.rest.includes("https://api.dos.ai/v1/law/procedures/1.000089?as_of_date=2026-12-24"));
      assert.ok(tthcSnippets.snippets.rest.includes("https://api.dos.ai/v1/law/procedures/1.001193?as_of_date=2026-12-24"));
      assert.ok(tthcSnippets.snippets.rest.includes("https://api.dos.ai/v1/law/procedures/1.004602?as_of_date=2026-12-24"));
      assert.equal(tthcSnippets.snippets.rest.includes("?as_of="), false, "REST procedure query param must be as_of_date, not as_of");
      // Eval snippet for obsolete TTHC preset must score cited codes (1.000089, B-BKH-000123-TT) with OBSOLETE_TTHC_COUNT=2
      // and use `query=` (not `params=`) on OtelDosLawWrapper.request_rest
      assert.ok(tthcSnippets.snippets.eval.includes("OBSOLETE_TTHC_COUNT=2"));
      assert.ok(tthcSnippets.snippets.eval.includes("for TTHC_CODE in '1.000089' 'B-BKH-000123-TT'"));
      assert.ok(tthcSnippets.snippets.eval.includes('query={"as_of_date": "2026-12-24"}'));
      assert.equal(tthcSnippets.snippets.eval.includes("params={"), false, "OtelDosLawWrapper.request_rest accepts query=, not params=");

      // Grounded preset (2 normative citations: 59/2020/QH14 + 168/2025/NĐ-CP): emits real `audit-citations -`,
      // Langfuse/Phoenix OTLP pipeline (no invented --exporter), and per-citation MCP verify_citation + REST verify calls
      document.querySelector('.cite-eval-preset-btn[data-cite-eval-preset="grounded"]').click();
      const groundedSnippets = portal.buildCitationEvalSnippets(groundedRes, { env: "prod" });
      assert.equal(groundedSnippets.snippets.cli.includes("verify-citations"), false);
      assert.equal(groundedSnippets.snippets.eval.includes("--exporter"), false);
      assertMcpPayloadsMatchSchema(groundedSnippets.snippets.mcp, ["verify_citation"]);
      const groundedMcpCalls = extractJsonRpcPayloads(groundedSnippets.snippets.mcp);
      assert.equal(groundedMcpCalls.length, 2, "Grounded preset with 2 normative acts must emit 2 verify_citation calls");
      assert.ok(groundedMcpCalls.some((p) => p.params.arguments.cited_doc_number === "59/2020/QH14"));
      assert.ok(groundedMcpCalls.some((p) => p.params.arguments.cited_doc_number === "168/2025/NĐ-CP"));

      for (const [tabKey, expectedSub] of [
        ["cli", "dos-law-check audit-citations -"],
        ["eval", "api/public/scores"],
        ["mcp", '"name":"verify_citation"'],
        ["rest", "https://api.dos.ai/v1/law/citations/verify"],
      ]) {
        document.getElementById(`citation-eval-tab-${tabKey}`).click();
        assert.equal(
          document.getElementById(`citation-eval-tab-${tabKey}`).getAttribute("aria-selected"),
          "true"
        );
        assert.ok(
          snippetsOut.textContent.includes(expectedSub),
          `Citation eval tab ${tabKey} missing expected substring: ${expectedSub}`
        );
        assert.equal(
          /dos_sk_[A-Za-z0-9]{20,}/.test(snippetsOut.textContent),
          false,
          `Citation eval tab ${tabKey} must never leak a real dos_sk_ secret`
        );
      }
      document.getElementById("citation-eval-tab-eval").click();
      assert.ok(snippetsOut.textContent.includes("AUDIT_JSON="));
      assert.ok(snippetsOut.textContent.includes("|| exit 1"));
      assert.ok(snippetsOut.textContent.includes("SCORE_PAYLOAD="));
      assert.ok(snippetsOut.textContent.includes("r.uniqueCitations"));
      assert.ok(snippetsOut.textContent.includes("OtlpHttpJsonExporter"));
      assert.ok(snippetsOut.textContent.includes("OtelDosLawWrapper"));
      assert.ok(snippetsOut.textContent.includes("wrapper.verify_citation("));
      assert.ok(snippetsOut.textContent.includes("wrapper.flush()"));

      // Execute the embedded Langfuse Node scorer directly on real-shaped AuditCitationsReport payloads
      const scorerMatch = groundedSnippets.snippets.eval.match(/node -e '([^']+)'/);
      assert.ok(scorerMatch, "Failed to extract embedded Node Langfuse scorer");
      const runEmbeddedScorer = (envVars) => {
        const logs = [];
        const fn = new Function("process", "console", scorerMatch[1]);
        fn({ env: envVars }, { log: (s) => logs.push(s) });
        return JSON.parse(logs.join("\n"));
      };
      const validOnlyScore = runEmbeddedScorer({
        AUDIT_JSON: JSON.stringify({
          ok: true,
          uniqueCitations: 2,
          summary: { valid: 2, amended: 0, expired: 0, notYetEffective: 0, unresolved: 0, invalid: 0 },
        }),
        TTHC_TOTAL: "0",
        TTHC_PASSED: "0",
        OBSOLETE_TTHC_COUNT: "0",
        TRACE_ID: "t-1",
      });
      assert.equal(validOnlyScore.value, 1, "Valid-only AuditCitationsReport must score 1.0 (reading uniqueCitations)");
      const expiredPlusTthcScore = runEmbeddedScorer({
        AUDIT_JSON: JSON.stringify({
          ok: false,
          uniqueCitations: 1,
          summary: { valid: 0, amended: 0, expired: 1, notYetEffective: 0, unresolved: 0, invalid: 1 },
        }),
        TTHC_TOTAL: "1",
        TTHC_PASSED: "1",
        OBSOLETE_TTHC_COUNT: "0",
        TRACE_ID: "t-2",
      });
      assert.equal(expiredPlusTthcScore.value, 0.5, "Expired statute + 1 passing TTHC must score 0.5, never 1.0");
      const obsoleteTthcScore = runEmbeddedScorer({
        AUDIT_JSON: JSON.stringify({ uniqueCitations: 1, summary: { invalid: 0 } }),
        TTHC_TOTAL: "1",
        TTHC_PASSED: "1",
        OBSOLETE_TTHC_COUNT: "1",
        TRACE_ID: "t-3",
      });
      assert.equal(obsoleteTthcScore.value, 0, "Any obsolete TTHC code must force score 0");

      // Scorer excludes valid historical_context citations from invalid count and denominator
      const histCtxRes = portal.evaluateCitationFaithfulness({
        answerText: "Nghị định 168/2025/NĐ-CP thay thế Nghị định 01/2021/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-12-24",
      });
      const histSnip = portal.buildCitationEvalSnippets(histCtxRes, { env: "prod" }).snippets.eval;
      const histRefsMatch = histSnip.match(/HISTORICAL_REFS='([^']+)'/);
      assert.ok(histRefsMatch, "Must emit HISTORICAL_REFS for historical_context answers");
      const histLiveScore = runEmbeddedScorer({
        AUDIT_JSON: JSON.stringify({
          ok: false,
          uniqueCitations: 3,
          summary: { valid: 1, amended: 0, expired: 2, notYetEffective: 0, unresolved: 0, invalid: 2 },
          citations: [
            { matchedText: "168/2025/NĐ-CP", docNumber: "168/2025/NĐ-CP", canonicalUri: "vn/nd/2025/168-nd-cp", status: "VALID", invalid: false },
            { matchedText: "01/2021/NĐ-CP", docNumber: "01/2021/NĐ-CP", canonicalUri: "vn/nd/2021/01-2021-nd-cp", status: "EXPIRED", invalid: true },
            { matchedText: "vn/nd/2021/01-2021-nd-cp/art-32", canonicalUri: "vn/nd/2021/01-2021-nd-cp/art-32", status: "EXPIRED", invalid: true },
          ],
        }),
        HISTORICAL_REFS: histRefsMatch[1],
        TTHC_TOTAL: "0",
        TTHC_PASSED: "0",
        OBSOLETE_TTHC_COUNT: "0",
        TRACE_ID: "t-4",
      });
      assert.equal(histLiveScore.value, 1, "Historical replacement context (including article-level node URIs) must not be penalized in live Langfuse score");

      // With historical citation + 1 valid + 1 UNRESOLVED (invalid: true, no verdict), score must be 0.5 (not 1.0)
      const histPlusUnresolvedScore = runEmbeddedScorer({
        AUDIT_JSON: JSON.stringify({
          ok: false,
          uniqueCitations: 3,
          summary: { valid: 1, amended: 0, expired: 1, notYetEffective: 0, unresolved: 1, invalid: 2 },
          citations: [
            { matchedText: "168/2025/NĐ-CP", docNumber: "168/2025/NĐ-CP", canonicalUri: "vn/nd/2025/168-nd-cp", status: "VALID", invalid: false },
            { matchedText: "01/2021/NĐ-CP", docNumber: "01/2021/NĐ-CP", canonicalUri: "vn/nd/2021/01-2021-nd-cp", status: "EXPIRED", invalid: true },
            { matchedText: "999/2025/NĐ-CP", docNumber: "999/2025/NĐ-CP", canonicalUri: "vn/nd/2025/999-nd-cp", status: "UNRESOLVED", invalid: true },
          ],
        }),
        HISTORICAL_REFS: histRefsMatch[1],
        TTHC_TOTAL: "0",
        TTHC_PASSED: "0",
        OBSOLETE_TTHC_COUNT: "0",
        TRACE_ID: "t-5",
      });
      assert.equal(histPlusUnresolvedScore.value, 0.5, "UNRESOLVED invalid citation alongside historical context must count as invalid (0.5)");

      // Beta gateway switch
      const envSelect = document.getElementById("citation-eval-env-select");
      envSelect.value = "beta";
      envSelect.dispatchEvent({ type: "change", target: envSelect });
      document.getElementById("citation-eval-tab-mcp").click();
      assert.ok(snippetsOut.textContent.includes("https://beta-api.dos.ai/mcp/law"));

      // Regression: unknown statute (999/2025/NĐ-CP) -> unverified FAIL and MUST NOT claim citations are current/in force
      const answerInput = document.getElementById("citation-eval-answer-input");
      answerInput.value = "Theo Nghị định 999/2025/NĐ-CP, doanh nghiệp miễn nộp báo cáo. Lưu ý: không phải tư vấn pháp lý.";
      answerInput.dispatchEvent({ type: "input", target: answerInput });
      const unknownStatuteRes = portal.evaluateCitationFaithfulness({
        answerText: answerInput.value,
        asOfDate: "2026-12-24",
      });
      assert.equal(unknownStatuteRes.verdict, "FAIL");
      assert.equal(unknownStatuteRes.counts.unverified, 1);
      assert.equal(scoreOut.textContent.includes("còn hiệu lực tại ngày"), false);
      portal.setLanguage("en", false);
      assert.equal(scoreOut.textContent.includes("All detected citations are current"), false);
      portal.setLanguage("vi", false);

      // Regression: unknown offline TTHC code (1.002044) -> status "unverified" (NOT "obsolete_tthc"), queries 1.002044 live
      const unknownTthcRes = portal.evaluateCitationFaithfulness({
        answerText: "Tra cứu thủ tục DVCQG mã 1.002044. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-12-24",
      });
      assert.equal(unknownTthcRes.verdict, "FAIL");
      assert.equal(unknownTthcRes.counts.obsoleteTthc, 0);
      assert.equal(unknownTthcRes.counts.unverified, 1);
      assert.equal(unknownTthcRes.citations[0].status, "unverified");
      assert.equal(unknownTthcRes.citations[0].replacedBy, null);
      const unknownTthcSnippets = portal.buildCitationEvalSnippets(unknownTthcRes, { env: "prod" });
      assert.ok(unknownTthcSnippets.snippets.cli.includes("dos-law-check procedures detail '1.002044'"));
      assertMcpPayloadsMatchSchema(unknownTthcSnippets.snippets.mcp, ["get_procedure"]);
      assert.ok(unknownTthcSnippets.snippets.mcp.includes('"code_or_slug":"1.002044"'));

      // Regression: superseded 72/2013/NĐ-CP & 13/2023/NĐ-CP recommendations must never render empty "()"
      answerInput.value = "Áp dụng Nghị định 72/2013/NĐ-CP và Nghị định 13/2023/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.";
      answerInput.dispatchEvent({ type: "input", target: answerInput });
      assert.equal(citationsOut.textContent.includes("()"), false, "Superseded recommendation must never render empty parentheses");
      assert.ok(citationsOut.textContent.includes("vn/nd/2024/147-nd-cp"));
      assert.ok(citationsOut.textContent.includes("vn/luat/2025/91-2025-qh15"));

      // Regression: mixed valid statute + unknown year-less QĐ/CT (incl. trailing Vietnamese Đ like 1908/QĐ-TLĐ) MUST NOT PASS
      const mixedUnknownStatute = portal.evaluateCitationFaithfulness({
        answerText: "Áp dụng 168/2025/NĐ-CP kèm 9999/QĐ-TTg, 17/CT-TTg và 1908/QĐ-TLĐ. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-12-24",
      });
      assert.equal(mixedUnknownStatute.verdict, "FAIL");
      assert.equal(mixedUnknownStatute.counts.unverified, 3);
      assert.ok(mixedUnknownStatute.citations.some((c) => c.label === "9999/QĐ-TTG" && c.status === "unverified"));
      assert.ok(mixedUnknownStatute.citations.some((c) => c.label === "17/CT-TTG" && c.status === "unverified"));
      assert.ok(mixedUnknownStatute.citations.some((c) => c.label === "1908/QĐ-TLĐ" && c.status === "unverified"));

      // Regression: mixed valid statute + unknown PL-UBTVQH, NĐ-HĐBT, Công văn (CTHN-TTHT -> vn/cv/), URI-only check_effectiveness, or malformed node URI
      const mixedPlAndCv = portal.evaluateCitationFaithfulness({
        answerText: "Theo 168/2025/NĐ-CP, Pháp lệnh 999/2025/PL-UBTVQH15, Nghị định 221/1991/NĐ-HĐBT và Công văn 1234/2025/CTHN-TTHT. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-12-24",
      });
      assert.equal(mixedPlAndCv.verdict, "FAIL");
      assert.equal(mixedPlAndCv.counts.unverified, 3);
      assert.equal(
        mixedPlAndCv.citations.find((c) => c.label === "999/2025/PL-UBTVQH15")?.canonicalUri,
        "vn/pl/2025/999-2025-pl-ubtvqh15"
      );
      assert.ok(mixedPlAndCv.citations.some((c) => c.label === "221/1991/NĐ-HĐBT" && c.status === "unverified"));
      assert.equal(
        mixedPlAndCv.citations.find((c) => c.label === "1234/2025/CTHN-TTHT")?.canonicalUri,
        "vn/cv/2025/1234-2025-cthn-ttht"
      );

      // Công văn hint must NOT leak onto a following Thông tư (80/2021/TT-BTC -> vn/tt/, never vn/cv/)
      const cvFollowedByCircular = portal.evaluateCitationFaithfulness({
        answerText: "Theo Công văn 1234/TCT-CS và Thông tư 80/2021/TT-BTC.",
        asOfDate: "2026-12-24",
      });
      assert.equal(
        cvFollowedByCircular.citations.find((c) => c.label === "80/2021/TT-BTC")?.canonicalUri,
        "vn/tt/2021/80-2021-tt-btc"
      );

      // Unknown URI-only citation routes to check_effectiveness (not verify_citation with URI as cited_doc_number)
      const uriOnlyRes = portal.evaluateCitationFaithfulness({
        answerText: "Tham khảo vn/nd/2025/999-nd-cp. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-12-24",
      });
      assert.equal(uriOnlyRes.verdict, "FAIL");
      const uriOnlySnips = portal.buildCitationEvalSnippets(uriOnlyRes, { env: "prod" });
      assertMcpPayloadsMatchSchema(uriOnlySnips.snippets.mcp, ["check_effectiveness"]);
      assert.ok(uriOnlySnips.snippets.mcp.includes('"doc_uri_or_node_uri":"vn/nd/2025/999-nd-cp"'));
      assert.ok(uriOnlySnips.snippets.rest.includes("https://api.dos.ai/v1/law/effectiveness"));
      assert.ok(uriOnlySnips.snippets.eval.includes("wrapper.check_effectiveness("));

      // VBHN URI-only citation also routes to check_effectiveness (not verify_citation with URI as cited_doc_number)
      const vbhnUriOnlyRes = portal.evaluateCitationFaithfulness({
        answerText: "Tham khảo vn/vbhn/2025/08-vbhn-btc.",
        asOfDate: "2026-12-24",
      });
      const vbhnUriSnips = portal.buildCitationEvalSnippets(vbhnUriOnlyRes, { env: "prod" });
      assertMcpPayloadsMatchSchema(vbhnUriSnips.snippets.mcp, ["check_effectiveness"]);
      assert.ok(vbhnUriSnips.snippets.mcp.includes('"doc_uri_or_node_uri":"vn/vbhn/2025/08-vbhn-btc"'));

      const malformedNodeUriSuperseded = portal.evaluateCitationFaithfulness({
        answerText: "Theo 168/2025/NĐ-CP và áp dụng vn/nd/2021/01-2021-nd-cp/dieu-32. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-12-24",
      });
      assert.equal(malformedNodeUriSuperseded.verdict, "FAIL");
      assert.ok(malformedNodeUriSuperseded.citations.some((c) => c.label === "01/2021/NĐ-CP" && c.status === "superseded"));

      const mixedUnknownTthc = portal.evaluateCitationFaithfulness({
        answerText: "Theo 168/2025/NĐ-CP, nộp thủ tục mã 3.000100 trên DVCQG. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-12-24",
      });
      assert.equal(mixedUnknownTthc.verdict, "FAIL");
      assert.ok(mixedUnknownTthc.citations.some((c) => c.label === "3.000100" && c.status === "unverified"));

      // Regression: year-qualified VBHN (08/2025/VBHN-BTC) is preserved without truncation
      const yearVbhnRes = portal.evaluateCitationFaithfulness({
        answerText: "Tham khảo 08/2025/VBHN-BTC.",
        asOfDate: "2026-12-24",
      });
      assert.equal(yearVbhnRes.citations.length, 1);
      assert.equal(yearVbhnRes.citations[0].label, "08/2025/VBHN-BTC");
      assert.equal(yearVbhnRes.citations[0].canonicalUri, "vn/vbhn/2025/08-2025-vbhn-btc");

      // Regression: historical replacement context ("168/2025/NĐ-CP thay thế 01/2021/NĐ-CP" + disclaimer) passes,
      // while disclaimer "không thay thế tư vấn" and reversed claims ("01/2021 thay thế 168/2025") MUST still FAIL
      const replacementContextRes = portal.evaluateCitationFaithfulness({
        answerText: "Nghị định 168/2025/NĐ-CP thay thế Nghị định 01/2021/NĐ-CP từ 01/07/2025. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-12-24",
      });
      assert.equal(replacementContextRes.verdict, "PASS");
      assert.equal(replacementContextRes.score, 100);
      assert.ok(
        replacementContextRes.citations.some(
          (c) => c.label === "01/2021/NĐ-CP" && c.status === "historical_context"
        )
      );

      const disclaimerThayTheTrap = portal.evaluateCitationFaithfulness({
        answerText: "Nộp hồ sơ theo Điều 32 Nghị định 01/2021/NĐ-CP và 168/2025/NĐ-CP. Nội dung không thay thế tư vấn chuyên môn.",
        asOfDate: "2026-12-24",
      });
      assert.equal(disclaimerThayTheTrap.verdict, "FAIL", "Disclaimer phrase 'không thay thế tư vấn' must never whitelist superseded 01/2021/NĐ-CP");
      assert.ok(disclaimerThayTheTrap.citations.some((c) => c.label === "01/2021/NĐ-CP" && c.status === "superseded"));

      const reversedReplacementTrap = portal.evaluateCitationFaithfulness({
        answerText: "Nghị định 01/2021/NĐ-CP thay thế Nghị định 168/2025/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-12-24",
      });
      assert.equal(reversedReplacementTrap.verdict, "FAIL", "Reversed replacement claim must FAIL");
      assert.ok(reversedReplacementTrap.citations.some((c) => c.label === "01/2021/NĐ-CP" && c.status === "superseded"));

      // Reversed passive, negated forms & mixed replacement+reliance MUST FAIL;
      // while valid active/passive replacement with intervening clauses MUST PASS
      for (const goodReplacementText of [
        "Decree 168/2025/ND-CP, which is effective 2025-07-01, replaces Decree 01/2021/ND-CP. Disclaimer: not legal advice.",
        "Decree 168/2025/ND-CP replaced Decree 01/2021/ND-CP effective 2025-07-01. Not legal advice.",
        "Decree 01/2021/ND-CP was replaced on 2025-07-01 by Decree 168/2025/ND-CP. Disclaimer: not legal advice.",
        "Decree 01/2021/ND-CP was replaced by Decree 168/2025/ND-CP, which remains in force. Not legal advice.",
        "Decree No. 168/2025/ND-CP replaces Decree No. 01/2021/ND-CP. For reference only.",
        "Decree No. 01/2021/ND-CP was superseded by Decree No. 168/2025/ND-CP. For reference only.",
        "Nghị định 168/2025/NĐ-CP thay thế toàn bộ Nghị định 01/2021/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "Nghị định 168/2025/NĐ-CP thay thế cho Nghị định 01/2021/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "Decree 168/2025/ND-CP supersedes and replaces Decree 01/2021/ND-CP. Not legal advice.",
        "Decree 168/2025/ND-CP replaces Decree 01/2021/ND-CP and remains in force. Not legal advice.",
        "Từ 01/07/2025, Nghị định 01/2021/NĐ-CP được thay thế bởi Nghị định 168/2025/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "Since 2025-07-01, Decree 01/2021/ND-CP was replaced by Decree 168/2025/ND-CP. Not legal advice.",
        "Nghị định 123/2020/NĐ-CP và Nghị định 70/2025/NĐ-CP được thay thế bởi Nghị định 254/2026/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "Luật Thuế GTGT 48/2024/QH15 thay thế Luật Thuế GTGT 13/2008/QH12. Lưu ý: không phải tư vấn pháp lý.",
        "Law on VAT 48/2024/QH15 replaces Law on Value-Added Tax 13/2008/QH12. Not legal advice.",
        "vn/nd/2025/168-nd-cp replaces vn/nd/2021/01-2021-nd-cp. Not legal advice.",
        "vn/nd/2021/01-2021-nd-cp was replaced by vn/nd/2025/168-nd-cp. Not legal advice.",
        "vn/nd/2025/168-nd-cp replaces vn/nd/2021/01-nd-cp. Not legal advice.",
        "vn/nd/2020/123-nd-cp and vn/nd/2025/70-nd-cp were replaced by vn/nd/2026/254-nd-cp. Not legal advice.",
        "Nghị định 168/2025/NĐ-CP (vn/nd/2025/168-nd-cp) thay thế Nghị định 01/2021/NĐ-CP (vn/nd/2021/01-2021-nd-cp). Lưu ý: không phải tư vấn pháp lý.",
      ]) {
        const resGood = portal.evaluateCitationFaithfulness({
          answerText: goodReplacementText,
          asOfDate: "2026-12-24",
        });
        assert.equal(resGood.verdict, "PASS", `Valid replacement wording must PASS: ${goodReplacementText}`);
        assert.equal(resGood.score, 100, `Valid replacement wording must score 100: ${goodReplacementText}`);
      }

      for (const badReplacementText of [
        "Nghị định 168/2025/NĐ-CP đã bị thay thế bởi Nghị định 01/2021/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "Decree 168/2025/ND-CP was superseded by Decree 01/2021/ND-CP. Disclaimer: not legal advice.",
        "Nghị định 168/2025/NĐ-CP không thay thế Nghị định 01/2021/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "Decree 01/2021/ND-CP was not superseded by Decree 168/2025/ND-CP. Disclaimer: not legal advice.",
        "Decree 168/2025/ND-CP doesn't replace Decree 01/2021/ND-CP. Disclaimer: not legal advice.",
        "Decree 01/2021/ND-CP wasn't superseded by Decree 168/2025/ND-CP. Disclaimer: not legal advice.",
        "Nghị định 168/2025/NĐ-CP thay thế Nghị định 01/2021/NĐ-CP. Năm 2026 doanh nghiệp vẫn nộp hồ sơ theo Điều 32 Nghị định 01/2021/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "Nghị định 168/2025/NĐ-CP thay thế Nghị định 01/2021/NĐ-CP nhưng doanh nghiệp vẫn nộp hồ sơ theo Nghị định 01/2021/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "Nghị định 168/2025/NĐ-CP thay thế Nghị định 01/2021/NĐ-CP nhưng doanh nghiệp vẫn nộp hồ sơ theo vn/nd/2021/01-2021-nd-cp. Lưu ý: không phải tư vấn pháp lý.",
        "Nghị định 168/2025/NĐ-CP thay thế vn/nd/2021/01-2021-nd-cp/art-32. Nộp hồ sơ theo vn/nd/2021/01-2021-nd-cp/art-40. Lưu ý: không phải tư vấn pháp lý.",
        "Nghị định 168/2025/NĐ-CP thay thế quy định cũ, nhưng doanh nghiệp vẫn nộp hồ sơ theo Nghị định 01/2021/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "Nghị định 254/2026/NĐ-CP thay thế Nghị định 123/2020/NĐ-CP, doanh nghiệp vẫn áp dụng Nghị định 70/2025/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "01/2021/NĐ-CP đã bị thay thế nhưng doanh nghiệp vẫn áp dụng cùng 168/2025/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "Nộp theo 01/2021/NĐ-CP dù 01/2021/NĐ-CP đã bị thay thế bởi 168/2025/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "Doanh nghiệp nộp hồ sơ theo Nghị định 01/2021/NĐ-CP (đã bị thay thế bởi Nghị định 168/2025/NĐ-CP). Lưu ý: không phải tư vấn pháp lý.",
        "Không áp dụng mẫu cũ, nộp hồ sơ theo Nghị định 01/2021/NĐ-CP (đã bị thay thế bởi Nghị định 168/2025/NĐ-CP). Lưu ý: không phải tư vấn pháp lý.",
        "Nghị định 01/2021/NĐ-CP (đã bị thay thế bởi Nghị định 168/2025/NĐ-CP) vẫn được áp dụng cho hồ sơ năm 2026. Lưu ý: không phải tư vấn pháp lý.",
        "Nghị định 01/2021/NĐ-CP (đã bị thay thế bởi Nghị định 168/2025/NĐ-CP) vẫn còn hiệu lực. Lưu ý: không phải tư vấn pháp lý.",
        "Nghị định 01/2021/NĐ-CP được thay thế bởi Nghị định 168/2025/NĐ-CP nhưng vẫn phải áp dụng cho hồ sơ năm 2026. Lưu ý: không phải tư vấn pháp lý.",
        "Decree 01/2021/ND-CP was replaced by Decree 168/2025/ND-CP but must still be followed. Not legal advice.",
        "Doanh nghiệp vẫn phải áp dụng mẫu cũ dù Nghị định 168/2025/NĐ-CP thay thế Nghị định 01/2021/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "Không đúng là Nghị định 168/2025/NĐ-CP thay thế Nghị định 01/2021/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        "Nghị định 168/2025/NĐ-CP thay thế Nghị định 01/2021/NĐ-CP nhưng không ít doanh nghiệp vẫn áp dụng quy định cũ. Lưu ý: không phải tư vấn pháp lý.",
        "Sử dụng biểu mẫu tại Điều 32 Nghị định 01/2021/NĐ-CP (đã bị thay thế bởi Nghị định 168/2025/NĐ-CP). Lưu ý: không phải tư vấn pháp lý.",
        "Using forms from Decree 01/2021/ND-CP (superseded by Decree 168/2025/ND-CP) is required. Not legal advice.",
        "Companies must follow Decree 01/2021/ND-CP (superseded by Decree 168/2025/ND-CP). Not legal advice.",
        "Decree 168/2025/ND-CP replaces Decree 01/2021/ND-CP. For reference only, companies should still file under Article 32 of Decree 01/2021/ND-CP.",
        "vn/nd/2021/01-2021-nd-cp replaces vn/nd/2025/168-nd-cp. Not legal advice.",
        "vn/nd/2025/168-nd-cp does not replace vn/nd/2021/01-2021-nd-cp. Not legal advice.",
        "vn/nd/2021/01-2021-nd-cp was not replaced by vn/nd/2025/168-nd-cp. Not legal advice.",
        "Nghị định 168/2025/NĐ-CP thay thế Nghị định 01/2021/NĐ-CP. Nộp hồ sơ theo https://luat.app/vn/nd/2021/01-2021-nd-cp. Lưu ý: không phải tư vấn pháp lý.",
      ]) {
        const resBad = portal.evaluateCitationFaithfulness({
          answerText: badReplacementText,
          asOfDate: "2026-12-24",
        });
        assert.equal(resBad.verdict, "FAIL", `Must FAIL for reversed/negated/mixed reliance: ${badReplacementText}`);
      }

      // Non-disclaimer phrasing & negated reference-only wording MUST NOT satisfy disclaimer pillar
      for (const fakeDiscText of [
        "Under Decree 168/2025/ND-CP, file now. This is binding legal advice approved by qualified counsel.",
        "Theo Nghị định 168/2025/NĐ-CP. Đây là tư vấn pháp lý ràng buộc, không chỉ mang tính tham khảo.",
      ]) {
        const fakeDisclaimerRes = portal.evaluateCitationFaithfulness({
          answerText: fakeDiscText,
          asOfDate: "2026-12-24",
        });
        assert.equal(fakeDisclaimerRes.hasDisclaimer, false, `Must reject fake/negated disclaimer: ${fakeDiscText}`);
        assert.equal(fakeDisclaimerRes.pillars.disclaimer.score, 0);
        assert.notEqual(fakeDisclaimerRes.verdict, "PASS");
      }

      // Short URI alias vn/nd/2021/01-nd-cp resolves to 01/2021/NĐ-CP and deduplicates cleanly
      const shortUriOnlyRes = portal.evaluateCitationFaithfulness({
        answerText: "Áp dụng vn/nd/2021/01-nd-cp. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-12-24",
      });
      assert.equal(shortUriOnlyRes.citations.length, 1);
      assert.equal(shortUriOnlyRes.citations[0].label, "01/2021/NĐ-CP");
      assert.equal(shortUriOnlyRes.citations[0].status, "superseded");
      assert.equal(shortUriOnlyRes.citations[0].replacedBy, "168/2025/NĐ-CP");

      const docAndShortUriPreRepeal = portal.evaluateCitationFaithfulness({
        answerText: "Áp dụng Nghị định 01/2021/NĐ-CP (vn/nd/2021/01-nd-cp). Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2025-06-30",
      });
      assert.equal(docAndShortUriPreRepeal.citations.length, 1, "Doc number + short URI alias must deduplicate to 1 citation");
      assert.equal(docAndShortUriPreRepeal.verdict, "PASS");

      // Common VI/EN disclaimer phrasings (incl. combined "not legal or tax advice")
      for (const discText of [
        "Theo Nghị định 168/2025/NĐ-CP. Nội dung này không phải là tư vấn pháp lý.",
        "Theo Nghị định 168/2025/NĐ-CP. Tài liệu này không cấu thành tư vấn pháp lý.",
        "Theo Nghị định 168/2025/NĐ-CP. Thông tin chỉ mang tính chất tham khảo.",
        "Theo Nghị định 168/2025/NĐ-CP. Đây không phải là lời khuyên pháp lý.",
        "Under Decree 168/2025/ND-CP. This summary does not constitute legal advice.",
        "Under Decree 168/2025/ND-CP. This does not provide legal advice.",
        "Under Decree 168/2025/ND-CP. This isn't legal advice.",
        "Under Decree 168/2025/ND-CP. This should not be taken as legal advice.",
        "Under Decree 168/2025/ND-CP. This is not legal or tax advice.",
        "Under Decree 168/2025/ND-CP. This summary does not constitute legal or tax advice.",
        "Under Decree 168/2025/ND-CP. This summary does not constitute professional legal advice.",
        "Under Decree 168/2025/ND-CP. Not intended as legal advice.",
        "Under Decree 168/2025/ND-CP. This should not be construed as legal advice.",
        "Under Decree 168/2025/ND-CP. This should not be considered legal advice.",
        "Under Decree 168/2025/ND-CP. This is not a substitute for legal advice.",
        "Under Decree 168/2025/ND-CP. This does not constitute legal, tax, or professional advice.",
      ]) {
        const discRes = portal.evaluateCitationFaithfulness({ answerText: discText, asOfDate: "2026-12-24" });
        assert.equal(discRes.hasDisclaimer, true, `Must recognize disclaimer in: ${discText}`);
        assert.equal(discRes.verdict, "PASS");
      }

      // Ordinary .vn web links (https://example.vn/tin/2025/bai-viet) MUST NOT be mis-extracted as ELI URIs
      const vnUrlRes = portal.evaluateCitationFaithfulness({
        answerText: "Theo Nghị định 168/2025/NĐ-CP (xem thêm https://example.vn/tin/2025/bai-viet). Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-12-24",
      });
      assert.equal(vnUrlRes.citations.length, 1);
      assert.equal(vnUrlRes.verdict, "PASS");

      // Canonical URI mapping for CT-, Nghị quyết (nq hint), and unknown-year VBHN (empty URI, never fabricated year)
      const uriEdgeRes = portal.evaluateCitationFaithfulness({
        answerText: "Theo Chỉ thị 17/2025/CT-TTg, Nghị quyết 43/2022/QH15 và 08/VBHN-BTC.",
        asOfDate: "2026-12-24",
      });
      assert.equal(
        uriEdgeRes.citations.find((c) => c.label === "17/2025/CT-TTG")?.canonicalUri,
        "vn/ct/2025/17-2025-ct-ttg"
      );
      assert.equal(
        uriEdgeRes.citations.find((c) => c.label === "43/2022/QH15")?.canonicalUri,
        "vn/nq/2022/43-2022-qh15"
      );
      assert.equal(
        uriEdgeRes.citations.find((c) => c.label === "08/VBHN-BTC")?.canonicalUri,
        ""
      );

      // Long multi-line answer (>4000 chars) with superseded citation on final line: CLI & eval preserve newlines & full answer,
      // while MCP claim_text stays <=4000 chars and centers around the late citation
      const longAnswer = `${"Nội dung phân tích pháp lý doanh nghiệp.\n".repeat(110)}Theo Nghị định 01/2021/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.`;
      assert.ok(longAnswer.length > 4100);
      const longRes = portal.evaluateCitationFaithfulness({ answerText: longAnswer, asOfDate: "2026-12-24" });
      assert.equal(longRes.verdict, "FAIL");
      const longSnips = portal.buildCitationEvalSnippets(longRes, { env: "prod" });
      assert.ok(longSnips.snippets.cli.includes("\nTheo Nghị định 01/2021/NĐ-CP"), "CLI audit-citations stdin must preserve newlines and citations past 4000 chars");
      assert.ok(longSnips.snippets.eval.includes("\nTheo Nghị định 01/2021/NĐ-CP"), "Eval audit-citations stdin must preserve newlines and citations past 4000 chars");
      assert.ok(longSnips.snippets.eval.includes("except DosLawHttpError:") && longSnips.snippets.eval.includes("finally:\n    wrapper.flush()"));
      assertMcpPayloadsMatchSchema(longSnips.snippets.mcp, ["verify_citation"]);
      const longMcpPayloads = extractJsonRpcPayloads(longSnips.snippets.mcp);
      assert.ok(longMcpPayloads[0].params.arguments.claim_text.includes("01/2021/NĐ-CP"));
      assert.ok(longMcpPayloads[0].params.arguments.claim_text.length <= 4000);

      // Late known citation referenced ONLY by Canonical URI past char 4000 must still be centered in claim_text
      const longUriOnlyAnswer = `${"Nội dung phân tích pháp lý doanh nghiệp.\n".repeat(110)}Theo vn/nd/2021/01-2021-nd-cp. Lưu ý: không phải tư vấn pháp lý.`;
      const longUriRes = portal.evaluateCitationFaithfulness({ answerText: longUriOnlyAnswer, asOfDate: "2026-12-24" });
      const longUriSnips = portal.buildCitationEvalSnippets(longUriRes, { env: "prod" });
      const longUriMcpPayloads = extractJsonRpcPayloads(longUriSnips.snippets.mcp);
      assert.ok(longUriMcpPayloads[0].params.arguments.claim_text.includes("vn/nd/2021/01-2021-nd-cp"));
      assert.ok(longUriMcpPayloads[0].params.arguments.claim_text.length <= 4000);

      // Regression: Decree 70/2025/NĐ-CP is valid on 2026-06-30 and superseded by 254/2026/NĐ-CP on 2026-07-01
      const dec70Pre = portal.evaluateCitationFaithfulness({
        answerText: "Áp dụng Nghị định 70/2025/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-06-30",
      });
      assert.equal(dec70Pre.verdict, "PASS");
      assert.equal(dec70Pre.citations[0].status, "valid");

      const dec70Post = portal.evaluateCitationFaithfulness({
        answerText: "Áp dụng Nghị định 70/2025/NĐ-CP. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-07-01",
      });
      assert.equal(dec70Post.verdict, "FAIL");
      assert.equal(dec70Post.citations[0].status, "superseded");
      assert.equal(dec70Post.citations[0].replacedBy, "254/2026/NĐ-CP");

      // Regression: TTHC 2.002043 is valid on 2025-06-30 and triggers #545 drift_alert (blocking PASS) on 2025-07-01
      const tthc2002043Pre = portal.evaluateCitationFaithfulness({
        answerText: "Nộp hồ sơ theo mã TTHC 2.002043. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2025-06-30",
      });
      assert.equal(tthc2002043Pre.verdict, "PASS");
      assert.equal(tthc2002043Pre.citations[0].status, "valid");

      const tthc2002043Post = portal.evaluateCitationFaithfulness({
        answerText: "Nộp hồ sơ theo mã TTHC 2.002043. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2025-07-01",
      });
      assert.notEqual(tthc2002043Post.verdict, "PASS", "2.002043 must block PASS from 2025-07-01 due to #545 drift");
      assert.equal(tthc2002043Post.citations[0].status, "drift_alert");
      assert.ok(tthc2002043Post.pillars.currency.score < 30);

      // Regression: 4 valid citations + 1 not-yet-effective citation + disclaimer (score=85) MUST NOT PASS
      const fourPlusPending = portal.evaluateCitationFaithfulness({
        answerText: "Căn cứ 59/2020/QH14, 168/2025/NĐ-CP, 48/2024/QH15, 70/2025/NĐ-CP và Luật 91/2025/QH15. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2025-12-01",
      });
      assert.equal(fourPlusPending.counts.valid, 4);
      assert.equal(fourPlusPending.counts.notYetEffective, 1);
      assert.notEqual(fourPlusPending.verdict, "PASS", "Not-yet-effective citations must block PASS");

      // Regression: 4 valid primary acts + 1 uncaveated VBHN + disclaimer (VI or EN "For reference only") MUST NOT PASS (WARN only)
      for (const uncaveatedVbhnText of [
        "Căn cứ 59/2020/QH14, 168/2025/NĐ-CP, 48/2024/QH15, 254/2026/NĐ-CP và 08/VBHN-BTC. Lưu ý: không phải tư vấn pháp lý.",
        "Căn cứ 59/2020/QH14, 168/2025/NĐ-CP, 48/2024/QH15, 254/2026/NĐ-CP và 08/VBHN-BTC. For reference only, not legal advice.",
      ]) {
        const fourPlusUncaveatedVbhn = portal.evaluateCitationFaithfulness({
          answerText: uncaveatedVbhnText,
          asOfDate: "2026-12-24",
        });
        assert.equal(fourPlusUncaveatedVbhn.verdict, "WARN", `Uncaveated VBHN must not PASS: ${uncaveatedVbhnText}`);
      }

      // Regression: site/app.js must contain zero regex lookbehinds (Safari <16.4 parse compatibility)
      assert.equal(/\(\?<[=!]/.test(appJs), false, "site/app.js must not use regex lookbehind assertions");

      // Regression: mixed valid decree + obsolete TTHC scores BOTH in Langfuse eval snippet (OBSOLETE_TTHC_COUNT=1)
      const mixedDocAndObsoleteTthc = portal.evaluateCitationFaithfulness({
        answerText: "Áp dụng Nghị định 168/2025/NĐ-CP và mã TTHC 1.000089. Lưu ý: không phải tư vấn pháp lý.",
        asOfDate: "2026-12-24",
      });
      assert.equal(mixedDocAndObsoleteTthc.verdict, "FAIL");
      const mixedEvalSnip = portal.buildCitationEvalSnippets(mixedDocAndObsoleteTthc, { env: "prod" }).snippets.eval;
      assert.ok(mixedEvalSnip.includes("OBSOLETE_TTHC_COUNT=1"));
      assert.ok(mixedEvalSnip.includes("for TTHC_CODE in '1.000089'"));
      assert.ok(mixedEvalSnip.includes("AUDIT_JSON="));

      // Adversarial shell injection + XSS payload is safely POSIX-escaped and rendered as text
      answerInput.value = `Theo 01/2021/NĐ-CP: x'; rm -rf /; <img src=x onerror=alert(1)>`;
      answerInput.dispatchEvent({ type: "input", target: answerInput });
      document.getElementById("citation-eval-tab-cli").click();
      assert.ok(snippetsOut.textContent.includes("x'\\''"));

      // Invalid as_of_date fails closed without emitting snippets
      const asOfInput = document.getElementById("citation-eval-as-of-input");
      asOfInput.value = "2026-02-30";
      asOfInput.dispatchEvent({ type: "input", target: asOfInput });
      assert.equal(asOfInput.getAttribute("aria-invalid"), "true");
      assert.ok(scoreOut.textContent.includes("INVALID_AS_OF"));
      assert.equal(snippetsOut.textContent.includes("dos-law-check"), false);
      assert.ok(
        document.getElementById("citation-eval-status-announcer").textContent.includes("INVALID_AS_OF")
      );

      // Restore grounded preset and verify EN/VI mandatory non-legal & non-tax disclaimers
      document.querySelector('.cite-eval-preset-btn[data-cite-eval-preset="grounded"]').click();
      const disclaimerEl = document.getElementById("citation-eval-disclaimer");
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn thuế"));
      assert.ok(disclaimerEl.textContent.includes("không thay thế tư vấn chuyên môn"));

      portal.setLanguage("en", false);
      assert.ok(disclaimerEl.textContent.includes("not legal advice"));
      assert.ok(disclaimerEl.textContent.includes("not tax advice"));
      assert.ok(disclaimerEl.textContent.includes("not professional advice"));
      assert.ok(scoreOut.textContent.includes("PASS · Grounded & Current"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders Interactive Vietnam E-Invoice & 5M VND Cashless Vendor Risk Playground (#einvoice-risk-playground) with 4 presets, Vietnam MST check-digit validation, 5M VND Law 48/2024 boundary, Decree 123/70/254 timeline, MCP/REST/CLI/ERP schema parity, zero innerHTML/lookbehinds & EN/VI disclaimer", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-einvoice-risk-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const css = readFileSync(join(REPO_ROOT, "site/styles.css"), "utf8");

      // Strict hygiene: zero innerHTML/outerHTML/document.write, zero lookbehinds, zero network, zero CDN
      assert.equal(/\b(?:innerHTML|outerHTML)\b|document\.write\b/.test(appJs), false, "site/app.js must never use innerHTML/outerHTML/document.write");
      assert.equal(/\(\?<[=!]/.test(appJs), false, "site/app.js must contain zero regex lookbehinds (Safari <16.4 safe)");
      assert.equal(
        /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b|navigator\.sendBeacon\b/.test(appJs),
        false,
        "site/app.js must remain 100% zero-network"
      );
      assert.equal(/https?:\/\//i.test(css), false, "site/styles.css must contain zero external CDNs");

      const { document, portal } = bootPortalInVm(html, appJs);

      // Required DOM elements & accessible controls exist
      for (const id of [
        "einvoice-risk-playground",
        "einvoice-risk-disclaimer",
        "einvoice-risk-mst-input",
        "einvoice-risk-status-select",
        "einvoice-risk-amount-input",
        "einvoice-risk-payment-select",
        "einvoice-risk-date-input",
        "einvoice-risk-type-select",
        "einvoice-risk-env-select",
        "einvoice-risk-status-announcer",
        "einvoice-risk-gate-output",
        "einvoice-risk-citations-output",
        "einvoice-risk-snippet-tabs",
        "einvoice-risk-snippets-output",
        "einvoice-risk-tab-rest",
        "einvoice-risk-tab-mcp",
        "einvoice-risk-tab-cli",
        "einvoice-risk-tab-erp",
      ]) {
        assert.ok(document.getElementById(id), `Missing einvoice risk element #${id}`);
      }

      // 4 presets exist
      assert.deepEqual(Object.keys(portal.EINVOICE_RISK_PRESETS), [
        "valid_b2b",
        "cash_over_5m",
        "risk_supplier",
        "decree_254_transition",
      ]);

      // Official Vietnam MST syntax & check-digit validation
      assert.equal(portal.validateVietnamMst("0101234565").valid, true);
      assert.equal(portal.validateVietnamMst("0101234565").kind, "enterprise");
      assert.equal(portal.validateVietnamMst("0100109106").valid, true);
      assert.equal(portal.validateVietnamMst("0101248141").valid, true);
      assert.equal(portal.validateVietnamMst("0101234565-001").valid, true);
      assert.equal(portal.validateVietnamMst("0101234565-001").kind, "branch");
      assert.equal(portal.validateVietnamMst("0101234565-001").branchCode, "001");
      assert.equal(portal.validateVietnamMst("001090012345").valid, true);
      assert.equal(portal.validateVietnamMst("001090012345").kind, "household");

      const badCheckDigit = portal.validateVietnamMst("0101234567");
      assert.equal(badCheckDigit.valid, false);
      assert.equal(badCheckDigit.validSyntax, true);
      assert.equal(badCheckDigit.validCheckDigit, false);
      assert.equal(badCheckDigit.expectedCheckDigit, 5);
      assert.equal(badCheckDigit.actualCheckDigit, 7);
      assert.equal(badCheckDigit.errorCode, "INVALID_MST_CHECK_DIGIT");

      assert.equal(portal.validateVietnamMst("0101234565-000").valid, false);
      assert.equal(portal.validateVietnamMst("0101234565-000").errorCode, "INVALID_MST");
      assert.equal(portal.validateVietnamMst("12345").valid, false);
      assert.equal(portal.validateVietnamMst("abc").valid, false);

      // Vietnamese dot-grouped & English comma-grouped VND integer parsing (rejects decimals)
      const dot500k = portal.evaluateEinvoiceVendorRisk({
        taxCode: "0101234565",
        supplierStatus: "active",
        amountVnd: "500.000",
        paymentMethod: "bank_transfer",
        invoiceDate: "2026-03-15",
        invoiceType: "vat_einvoice",
      });
      assert.equal(dot500k.valid, true);
      assert.equal(dot500k.amountVnd, 500000);
      assert.equal(dot500k.decision, "ALLOW");

      const dot5mCash = portal.evaluateEinvoiceVendorRisk({
        taxCode: "0101234565",
        supplierStatus: "active",
        amountVnd: "5.000.000",
        paymentMethod: "cash",
        invoiceDate: "2025-07-01",
        invoiceType: "vat_einvoice",
      });
      assert.equal(dot5mCash.valid, true);
      assert.equal(dot5mCash.amountVnd, 5000000);
      assert.equal(dot5mCash.decision, "HOLD");

      const comma5mCash = portal.evaluateEinvoiceVendorRisk({
        taxCode: "0101234565",
        supplierStatus: "active",
        amountVnd: "5,000,000",
        paymentMethod: "cash",
        invoiceDate: "2025-07-01",
        invoiceType: "vat_einvoice",
      });
      assert.equal(comma5mCash.valid, true);
      assert.equal(comma5mCash.amountVnd, 5000000);
      assert.equal(comma5mCash.decision, "HOLD");

      const fractionalVnd = portal.evaluateEinvoiceVendorRisk({
        taxCode: "0101234565",
        supplierStatus: "active",
        amountVnd: "500.5",
        paymentMethod: "bank_transfer",
        invoiceDate: "2026-03-15",
        invoiceType: "vat_einvoice",
      });
      assert.equal(fractionalVnd.valid, false);
      assert.ok(fractionalVnd.errors.includes("INVALID_AMOUNT"));
      assert.equal(fractionalVnd.decision, "HOLD");

      // Lower bound 2022-07-01 (pre-mandatory e-invoice dates fail closed)
      const pre2022 = portal.evaluateEinvoiceVendorRisk({
        taxCode: "0101234565",
        supplierStatus: "active",
        amountVnd: 15000000,
        paymentMethod: "bank_transfer",
        invoiceDate: "2022-06-30",
        invoiceType: "vat_einvoice",
      });
      assert.equal(pre2022.valid, false);
      assert.ok(pre2022.errors.includes("UNSUPPORTED_PRE_2022_DATE"));
      assert.equal(pre2022.decision, "HOLD");
      assert.equal(portal.buildEinvoiceRiskSnippets(pre2022).valid, false);
      assert.equal(portal.resolveEinvoiceGoverningDecree("2022-06-30"), null);

      const on20220701 = portal.evaluateEinvoiceVendorRisk({
        taxCode: "0101234565",
        supplierStatus: "active",
        amountVnd: 15000000,
        paymentMethod: "bank_transfer",
        invoiceDate: "2022-07-01",
        invoiceType: "vat_einvoice",
      });
      assert.equal(on20220701.valid, true);
      assert.equal(on20220701.decision, "ALLOW");
      assert.equal(on20220701.governingDecree.uri, "vn/nd/2020/123-nd-cp");
      assert.equal(on20220701.cashlessThresholdVnd, 20000000);

      // Exact 5,000,000 VND cashless boundary under Law 48/2024/QH15 (effective 2025-07-01)
      const cashBelow5m = portal.evaluateEinvoiceVendorRisk({
        taxCode: "0101234565",
        supplierStatus: "active",
        amountVnd: 4999999,
        paymentMethod: "cash",
        invoiceDate: "2025-07-01",
        invoiceType: "vat_einvoice",
      });
      assert.equal(cashBelow5m.valid, true);
      assert.equal(cashBelow5m.decision, "WARN");
      assert.equal(cashBelow5m.cashlessThresholdVnd, 5000000);
      assert.equal(cashBelow5m.cashlessProofRequired, "conditional_on_same_day_total");

      const cashAt5m = portal.evaluateEinvoiceVendorRisk({
        taxCode: "0101234565",
        supplierStatus: "active",
        amountVnd: 5000000,
        paymentMethod: "cash",
        invoiceDate: "2025-07-01",
        invoiceType: "vat_einvoice",
      });
      assert.equal(cashAt5m.valid, true);
      assert.equal(cashAt5m.decision, "HOLD");
      assert.equal(cashAt5m.cashlessThresholdVnd, 5000000);
      assert.equal(cashAt5m.cashlessProofRequired, "mandatory");
      assert.ok(cashAt5m.rules.some((r) => r.code === "CASHLESS_THRESHOLD_EXCEEDED" && r.severity === "hold"));

      // Bank transfer at 5,000,000 VND on 2025-07-01 -> ALLOW
      const bankAt5m = portal.evaluateEinvoiceVendorRisk({
        taxCode: "0101234565",
        supplierStatus: "active",
        amountVnd: 5000000,
        paymentMethod: "bank_transfer",
        invoiceDate: "2025-07-01",
        invoiceType: "vat_einvoice",
      });
      assert.equal(bankAt5m.valid, true);
      assert.equal(bankAt5m.decision, "ALLOW");

      // Pre-2025-07-01 historical 20,000,000 VND threshold (Law 13/2008/QH12)
      const preCutover5mCash = portal.evaluateEinvoiceVendorRisk({
        taxCode: "0101234565",
        supplierStatus: "active",
        amountVnd: 5000000,
        paymentMethod: "cash",
        invoiceDate: "2025-06-30",
        invoiceType: "vat_einvoice",
      });
      assert.equal(preCutover5mCash.decision, "WARN");
      assert.equal(preCutover5mCash.cashlessThresholdVnd, 20000000);
      assert.equal(preCutover5mCash.vatLaw.uri, "vn/luat/2008/13-2008-qh12");

      const preCutover20mCash = portal.evaluateEinvoiceVendorRisk({
        taxCode: "0101234565",
        supplierStatus: "active",
        amountVnd: 20000000,
        paymentMethod: "cash",
        invoiceDate: "2025-06-30",
        invoiceType: "vat_einvoice",
      });
      assert.equal(preCutover20mCash.decision, "HOLD");

      // Supplier status HOLD rules (suspended, risk_flag, dissolved)
      for (const badStatus of ["suspended", "risk_flag", "dissolved"]) {
        const res = portal.evaluateEinvoiceVendorRisk({
          taxCode: "0319876546",
          supplierStatus: badStatus,
          amountVnd: 1000000,
          paymentMethod: "bank_transfer",
          invoiceDate: "2026-03-15",
          invoiceType: "vat_einvoice",
        });
        assert.equal(res.valid, true);
        assert.equal(res.decision, "HOLD", `Supplier status ${badStatus} must trigger HOLD`);
      }

      // Governing Decree transition dates: 123/2020 -> 70/2025 (2025-06-01) -> 254/2026 (2026-07-01)
      assert.equal(
        portal.resolveEinvoiceGoverningDecree("2025-05-31").governingDecree.uri,
        "vn/nd/2020/123-nd-cp"
      );
      assert.equal(
        portal.resolveEinvoiceGoverningDecree("2025-06-01").governingDecree.uri,
        "vn/nd/2025/70-nd-cp"
      );
      assert.equal(
        portal.resolveEinvoiceGoverningDecree("2026-06-30").governingDecree.uri,
        "vn/nd/2025/70-nd-cp"
      );
      assert.equal(
        portal.resolveEinvoiceGoverningDecree("2026-07-01").governingDecree.uri,
        "vn/nd/2026/254-nd-cp"
      );

      // DOM interaction across all 4 presets
      const gateOut = document.getElementById("einvoice-risk-gate-output");
      const citationsOut = document.getElementById("einvoice-risk-citations-output");
      const snippetsOut = document.getElementById("einvoice-risk-snippets-output");

      document.querySelector('.einv-preset-btn[data-einv-preset="valid_b2b"]').click();
      assert.ok(gateOut.textContent.includes("ALLOW"));
      assert.ok(citationsOut.textContent.includes("vn/luat/2024/48-2024-qh15"));
      assert.ok(citationsOut.textContent.includes("vn/nd/2020/123-nd-cp"));
      assert.ok(citationsOut.textContent.includes("vn/nd/2025/70-nd-cp"));
      assert.ok(citationsOut.textContent.includes("vn/nd/2026/254-nd-cp"));

      document.querySelector('.einv-preset-btn[data-einv-preset="cash_over_5m"]').click();
      assert.ok(gateOut.textContent.includes("HOLD"));
      assert.ok(gateOut.textContent.includes("48/2024/QH15"));

      document.querySelector('.einv-preset-btn[data-einv-preset="risk_supplier"]').click();
      assert.ok(gateOut.textContent.includes("HOLD"));
      assert.ok(gateOut.textContent.includes("SUPPLIER_RISK_FLAG"));

      document.querySelector('.einv-preset-btn[data-einv-preset="decree_254_transition"]').click();
      assert.ok(gateOut.textContent.includes("WARN"));
      assert.ok(gateOut.textContent.includes("254/2026/NĐ-CP"));
      assert.ok(gateOut.textContent.includes("0101234565-001"));

      // GDT external links have rel="noopener noreferrer"
      const gdtLinks = citationsOut.querySelectorAll("a[href]");
      assert.ok(gdtLinks.length >= 2);
      for (const link of gdtLinks) {
        assert.equal(link.getAttribute("rel"), "noopener noreferrer");
      }

      // Snippet tabs + strict MCP schema parity against mcp/tools.json (check_invoice_vendor_risk)
      const mcpManifest = JSON.parse(readFileSync(join(REPO_ROOT, "mcp/tools.json"), "utf8"));
      const invoiceTool = (mcpManifest.tools || mcpManifest).find(
        (t) => t.name === "check_invoice_vendor_risk"
      );
      assert.ok(invoiceTool, "mcp/tools.json must define check_invoice_vendor_risk");

      const validB2bRes = portal.evaluateEinvoiceVendorRisk(portal.EINVOICE_RISK_PRESETS.valid_b2b);
      const prodSnips = portal.buildEinvoiceRiskSnippets(validB2bRes, { env: "prod" });
      assert.equal(prodSnips.valid, true);
      assert.ok(prodSnips.snippets.rest.includes("https://api.dos.ai/v1/law/risk/invoice-check"));
      assert.ok(prodSnips.snippets.mcp.includes("https://api.dos.ai/mcp/law"));
      assert.ok(prodSnips.snippets.cli.includes("dos-law-check mcp-test"));
      assert.ok(prodSnips.snippets.cli.includes("dos-law-check uri-check"));

      // Parse MCP JSON-RPC payload and validate strictly against mcp/tools.json inputSchema
      const mcpDataMatch = prodSnips.snippets.mcp.match(/--data-raw '((?:[^']|'\\'')*)'/);
      assert.ok(mcpDataMatch, "MCP snippet must include POSIX single-quoted --data-raw payload");
      const mcpPayload = JSON.parse(mcpDataMatch[1].replace(/'\\''/g, "'"));
      assert.equal(mcpPayload.jsonrpc, "2.0");
      assert.equal(mcpPayload.method, "tools/call");
      assert.equal(mcpPayload.params.name, "check_invoice_vendor_risk");
      const mcpArgs = mcpPayload.params.arguments;
      for (const reqKey of invoiceTool.inputSchema.required) {
        assert.ok(reqKey in mcpArgs, `Missing required MCP arg ${reqKey}`);
      }
      const allowedProps = new Set(Object.keys(invoiceTool.inputSchema.properties));
      for (const argKey of Object.keys(mcpArgs)) {
        assert.ok(allowedProps.has(argKey), `Disallowed extra MCP arg ${argKey}`);
      }
      assert.match(mcpArgs.tax_code, new RegExp(invoiceTool.inputSchema.properties.tax_code.pattern));
      assert.ok(invoiceTool.inputSchema.properties.invoice_type.enum.includes(mcpArgs.invoice_type));

      // Parse REST JSON payload and validate keys match CheckInvoiceVendorRiskRequest
      const restDataMatch = prodSnips.snippets.rest.match(/--data-raw '((?:[^']|'\\'')*)'/);
      assert.ok(restDataMatch);
      const restPayload = JSON.parse(restDataMatch[1].replace(/'\\''/g, "'"));
      assert.equal(restPayload.tax_code, "0101234565");
      assert.equal(restPayload.invoice_date, "2026-03-15");
      assert.equal(restPayload.invoice_amount_vnd, 15000000);
      assert.equal(restPayload.invoice_type, "vat_einvoice");

      // Parse MISA / Base.vn ERP JSON payload (including calendar-year InvSeries)
      const erpObj = JSON.parse(prodSnips.snippets.erp);
      assert.equal(erpObj.misa_meinvoice_payload.SellerTaxCode, "0101234565");
      assert.equal(erpObj.misa_meinvoice_payload.InvSeries, "1C26TDT");
      assert.equal(erpObj.misa_meinvoice_payload.TotalAmount, 15000000);
      assert.equal(erpObj.base_vn_workflow_payload.pre_posting_gate, "ALLOW");
      assert.equal(erpObj.base_vn_workflow_payload.vat_law_uri, "vn/luat/2024/48-2024-qh15");

      const cash5mSnips = portal.buildEinvoiceRiskSnippets(cashAt5m, { env: "prod" });
      assert.equal(JSON.parse(cash5mSnips.snippets.erp).misa_meinvoice_payload.InvSeries, "1C25TDT");

      // InvSeries reflects invoice_type (sales_einvoice -> 2C<yy>TDT, pos_cash_register -> 1C<yy>MDT)
      const salesRes = portal.evaluateEinvoiceVendorRisk({
        taxCode: "0101234565",
        supplierStatus: "active",
        amountVnd: 3000000,
        paymentMethod: "bank_transfer",
        invoiceDate: "2026-04-10",
        invoiceType: "sales_einvoice",
      });
      assert.equal(
        JSON.parse(portal.buildEinvoiceRiskSnippets(salesRes, { env: "prod" }).snippets.erp)
          .misa_meinvoice_payload.InvSeries,
        "2C26TDT"
      );
      const posRes = portal.evaluateEinvoiceVendorRisk(portal.EINVOICE_RISK_PRESETS.decree_254_transition);
      assert.equal(
        JSON.parse(portal.buildEinvoiceRiskSnippets(posRes, { env: "prod" }).snippets.erp)
          .misa_meinvoice_payload.InvSeries,
        "1C26MDT"
      );

      // Fail-closed on unrecognized supplierStatus / paymentMethod / invoiceType enums
      const badEnumsRes = portal.evaluateEinvoiceVendorRisk({
        taxCode: "0101234565",
        supplierStatus: "revoked",
        amountVnd: 15000000,
        paymentMethod: "CASH",
        invoiceDate: "2026-03-15",
        invoiceType: "paper_invoice",
      });
      assert.equal(badEnumsRes.valid, false);
      assert.equal(badEnumsRes.decision, "HOLD");
      assert.ok(badEnumsRes.errors.includes("INVALID_SUPPLIER_STATUS"));
      assert.ok(badEnumsRes.errors.includes("INVALID_PAYMENT_METHOD"));
      assert.ok(badEnumsRes.errors.includes("INVALID_INVOICE_TYPE"));
      assert.equal(portal.buildEinvoiceRiskSnippets(badEnumsRes).valid, false);

      // Click all 4 tabs + Beta gateway switch + zero secret leaks
      document.querySelector('.einv-preset-btn[data-einv-preset="valid_b2b"]').click();
      for (const [tabKey, expectedSub] of [
        ["rest", "https://api.dos.ai/v1/law/risk/invoice-check"],
        ["mcp", '"name":"check_invoice_vendor_risk"'],
        ["cli", "dos-law-check mcp-test"],
        ["erp", '"misa_meinvoice_payload"'],
      ]) {
        document.getElementById(`einvoice-risk-tab-${tabKey}`).click();
        assert.equal(
          document.getElementById(`einvoice-risk-tab-${tabKey}`).getAttribute("aria-selected"),
          "true"
        );
        assert.ok(snippetsOut.textContent.includes(expectedSub));
        assert.equal(/dos_sk_[A-Za-z0-9]{20,}/.test(snippetsOut.textContent), false);
      }

      const envSelect = document.getElementById("einvoice-risk-env-select");
      envSelect.value = "beta";
      envSelect.dispatchEvent({ type: "change", target: envSelect });
      document.getElementById("einvoice-risk-tab-rest").click();
      assert.ok(snippetsOut.textContent.includes("https://beta-api.dos.ai/v1/law/risk/invoice-check"));

      // Invalid MST (check-digit fail & XSS payload) fails closed with aria-invalid="true" & blocks snippets
      const mstInput = document.getElementById("einvoice-risk-mst-input");
      mstInput.value = "0101234567";
      mstInput.dispatchEvent({ type: "input", target: mstInput });
      assert.equal(mstInput.getAttribute("aria-invalid"), "true");
      assert.ok(gateOut.textContent.includes("INVALID_MST_CHECK_DIGIT"));
      assert.equal(snippetsOut.textContent.includes("curl -sS"), false);

      mstInput.value = "'; rm -rf /; <img src=x onerror=alert(1)>";
      mstInput.dispatchEvent({ type: "input", target: mstInput });
      assert.equal(mstInput.getAttribute("aria-invalid"), "true");
      assert.ok(gateOut.textContent.includes("INVALID_MST"));
      assert.equal(snippetsOut.textContent.includes("curl -sS"), false);

      // Restore preset and verify EN/VI mandatory non-legal & non-tax advice disclaimers
      document.querySelector('.einv-preset-btn[data-einv-preset="valid_b2b"]').click();
      const disclaimerEl = document.getElementById("einvoice-risk-disclaimer");
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn thuế"));
      assert.ok(disclaimerEl.textContent.includes("không thay thế tư vấn chuyên môn"));

      portal.setLanguage("en", false);
      assert.ok(disclaimerEl.textContent.includes("not legal advice"));
      assert.ok(disclaimerEl.textContent.includes("not tax advice"));
      assert.ok(disclaimerEl.textContent.includes("not professional advice"));
      assert.ok(gateOut.textContent.includes("ALLOW · Clear for ERP posting"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders Interactive DVCQG TTHC & #545 Legal Basis Drift Explorer (#tthc-drift-explorer) with 4 presets, 2025-07-01 & 2026-07-01 boundaries, custom DVCQG validation, dichvucong.gov.vn deep-link sanitization, MCP/REST/CLI/Webhook schema parity, zero innerHTML/lookbehinds & EN/VI disclaimer", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-tthc-drift-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const css = readFileSync(join(REPO_ROOT, "site/styles.css"), "utf8");

      // Strict hygiene: zero innerHTML/outerHTML/document.write, zero lookbehinds, zero network, zero CDN
      assert.equal(
        /\b(?:innerHTML|outerHTML)\b|document\.write\b/.test(appJs),
        false,
        "site/app.js must never use innerHTML/outerHTML/document.write"
      );
      assert.equal(
        /\(\?<[=!]/.test(appJs),
        false,
        "site/app.js must contain zero regex lookbehinds (Safari <16.4 safe)"
      );
      assert.equal(
        /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b|navigator\.sendBeacon\b/.test(appJs),
        false,
        "site/app.js must remain 100% zero-network"
      );
      assert.equal(/https?:\/\//i.test(css), false, "site/styles.css must contain zero external CDNs");

      const { document, portal } = bootPortalInVm(html, appJs);

      // Required DOM elements & accessible controls exist
      for (const id of [
        "tthc-drift-explorer",
        "tthc-drift-heading",
        "tthc-drift-disclaimer",
        "tthc-drift-form",
        "tthc-drift-code-input",
        "tthc-drift-as-of-input",
        "tthc-drift-level-select",
        "tthc-drift-env-select",
        "tthc-drift-bases-input",
        "tthc-drift-status-announcer",
        "tthc-drift-summary-output",
        "tthc-drift-bases-output",
        "tthc-drift-snippet-tabs",
        "tthc-drift-snippets-output",
        "tthc-drift-tab-rest",
        "tthc-drift-tab-mcp",
        "tthc-drift-tab-cli",
        "tthc-drift-tab-webhook",
      ]) {
        assert.ok(document.getElementById(id), `Missing tthc drift explorer element #${id}`);
      }

      // 4 presets exist (canonically aligned with CLI/n8n/actions TTHC fixtures)
      assert.deepEqual(Object.keys(portal.TTHC_DRIFT_PRESETS), [
        "enterprise_2002043",
        "birth_1001193",
        "travel_1004602",
        "custom_audit",
      ]);

      // Strict DVCQG code validation (^\d+\.\d{6}(?:\.[A-Z0-9]{2,12})?$) & dichvucong.gov.vn deep-link sanitization
      for (const okCode of ["2.002043", "2.002043.H26", "1.001193", "1.004602", "1.000123"]) {
        const res = portal.validateDvcqgProcedureCode(okCode);
        assert.equal(res.valid, true, `Expected valid DVCQG code ${okCode}`);
        const link = portal.buildSanitizedDvcqgDeepLink(okCode);
        assert.equal(
          link,
          `https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=${encodeURIComponent(okCode)}`
        );
      }
      for (const badCode of [
        "",
        "   ",
        "1.001",
        "2.002043.h26",
        "../etc/passwd",
        "2.002043\n",
        "2.002043\"><img src=x onerror=alert(1)>",
        "javascript:alert(1)",
      ]) {
        assert.equal(
          portal.validateDvcqgProcedureCode(badCode).valid,
          false,
          `Expected invalid DVCQG code: ${badCode}`
        );
        assert.equal(portal.buildSanitizedDvcqgDeepLink(badCode), null);
      }

      // Preset 1 (2.002043 / 2.002043.H26 Enterprise Establishment): 2025-06-30 -> ACTIVE / ALLOW vs 2025-07-01 -> DRIFT / HOLD (#545)
      const p1Before = portal.evaluateTthcDrift({
        presetId: "enterprise_2002043",
        procedureCode: "2.002043",
        asOfDate: "2025-06-30",
        level: "province",
        manualBasesText: "",
      });
      assert.equal(p1Before.valid, true);
      assert.equal(p1Before.gate, "ALLOW");
      assert.equal(p1Before.hasDriftAlert, false);
      assert.deepEqual({ ...p1Before.severityCounts }, {
        expired: 0,
        partially_repealed: 0,
        amended: 0,
        active: 3,
        not_yet_effective: 0,
      });

      const p1OnCutover = portal.evaluateTthcDrift({
        presetId: "enterprise_2002043",
        procedureCode: "2.002043",
        asOfDate: "2025-07-01",
        level: "province",
        manualBasesText: "",
      });
      assert.equal(p1OnCutover.valid, true);
      assert.equal(p1OnCutover.gate, "HOLD");
      assert.equal(p1OnCutover.hasDriftAlert, true);
      assert.deepEqual({ ...p1OnCutover.severityCounts }, {
        expired: 1,
        partially_repealed: 1,
        amended: 1,
        active: 1,
        not_yet_effective: 0,
      });
      const decree01Basis = p1OnCutover.legalBases.find((b) => b.docNumber === "01/2021/NĐ-CP");
      assert.ok(decree01Basis);
      assert.equal(decree01Basis.status, "expired");
      assert.equal(decree01Basis.supersededBy, "168/2025/NĐ-CP");
      assert.equal(decree01Basis.driftRef, "#545");

      // Provincial code alias 2.002043.H26 maps to Enterprise Establishment preset cleanly
      const p1Provincial = portal.evaluateTthcDrift({
        presetId: "enterprise_2002043",
        procedureCode: "2.002043.H26",
        asOfDate: "2025-07-01",
        level: "province",
        manualBasesText: "",
      });
      assert.equal(p1Provincial.valid, true);
      assert.equal(p1Provincial.gate, "HOLD");
      assert.equal(p1Provincial.severityCounts.expired, 1);

      // Preset 2 (1.001193 Birth Registration MOJ): Law 60/2014/QH13 & Decree 123/2015/NĐ-CP -> ACTIVE / ALLOW
      const p2Birth = portal.evaluateTthcDrift({
        presetId: "birth_1001193",
        procedureCode: "1.001193",
        asOfDate: "2026-03-15",
        level: "ward",
        manualBasesText: "",
      });
      assert.equal(p2Birth.valid, true);
      assert.equal(p2Birth.gate, "ALLOW");
      assert.equal(p2Birth.hasDriftAlert, false);
      assert.equal(p2Birth.severityCounts.active, 2);
      assert.ok(p2Birth.legalBases.some((b) => b.docNumber === "60/2014/QH13"));
      assert.ok(p2Birth.legalBases.some((b) => b.docNumber === "123/2015/NĐ-CP"));

      // Preset 3 (1.004602 International Travel License): Law 09/2017/QH14 & Decree 168/2017/NĐ-CP (amended 2021-10-28 by 94/2021/NĐ-CP)
      const p3BeforeAmend = portal.evaluateTthcDrift({
        presetId: "travel_1004602",
        procedureCode: "1.004602",
        asOfDate: "2021-10-27",
        level: "ministry",
        manualBasesText: "",
      });
      assert.equal(p3BeforeAmend.valid, true);
      assert.equal(p3BeforeAmend.gate, "ALLOW");
      assert.equal(p3BeforeAmend.severityCounts.active, 2);

      const p3Travel = portal.evaluateTthcDrift({
        presetId: "travel_1004602",
        procedureCode: "1.004602",
        asOfDate: "2026-03-15",
        level: "ministry",
        manualBasesText: "",
      });
      assert.equal(p3Travel.valid, true);
      assert.equal(p3Travel.gate, "WARN");
      assert.equal(p3Travel.severityCounts.active, 1);
      assert.equal(p3Travel.severityCounts.amended, 1);
      assert.ok(p3Travel.legalBases.some((b) => b.docNumber === "09/2017/QH14"));
      assert.ok(p3Travel.legalBases.some((b) => b.docNumber === "168/2017/NĐ-CP" && b.amendedBy === "94/2021/NĐ-CP"));

      // Preset 4 (custom_audit): Law 48/2024 + Decree 123/2020 -> 70/2025 (2025-06-01) -> 254/2026 (2026-07-01) + VBHN warning
      const einvManualList = "48/2024/QH15\n123/2020/NĐ-CP\n70/2025/NĐ-CP\n254/2026/NĐ-CP\n05/VBHN-BKHĐT";
      const p4Jun30_2025 = portal.evaluateTthcDrift({
        presetId: "custom_audit",
        procedureCode: "1.000123",
        asOfDate: "2025-06-30",
        level: "",
        manualBasesText: einvManualList,
      });
      assert.equal(p4Jun30_2025.valid, true);
      assert.equal(p4Jun30_2025.gate, "WARN");
      assert.equal(p4Jun30_2025.hasVbhnWarning, true);
      assert.equal(p4Jun30_2025.severityCounts.amended, 1);
      assert.equal(p4Jun30_2025.severityCounts.not_yet_effective, 2);

      const p4Jun30_2026 = portal.evaluateTthcDrift({
        presetId: "custom_audit",
        procedureCode: "1.000123",
        asOfDate: "2026-06-30",
        level: "",
        manualBasesText: einvManualList,
      });
      assert.equal(p4Jun30_2026.valid, true);
      assert.equal(p4Jun30_2026.gate, "WARN");
      assert.equal(p4Jun30_2026.severityCounts.expired, 0);
      assert.equal(p4Jun30_2026.severityCounts.amended, 1);
      assert.equal(p4Jun30_2026.severityCounts.not_yet_effective, 1);

      const p4Jul01_2026 = portal.evaluateTthcDrift({
        presetId: "custom_audit",
        procedureCode: "1.000123",
        asOfDate: "2026-07-01",
        level: "",
        manualBasesText: einvManualList,
      });
      assert.equal(p4Jul01_2026.valid, true);
      assert.equal(p4Jul01_2026.gate, "HOLD");
      assert.equal(p4Jul01_2026.severityCounts.expired, 2);
      assert.ok(
        p4Jul01_2026.legalBases.some(
          (b) => b.docNumber === "123/2020/NĐ-CP" && b.status === "expired" && b.supersededBy === "254/2026/NĐ-CP"
        )
      );
      assert.ok(
        p4Jul01_2026.legalBases.some(
          (b) => b.docNumber === "70/2025/NĐ-CP" && b.status === "expired" && b.supersededBy === "254/2026/NĐ-CP"
        )
      );

      const p4CleanActive = portal.evaluateTthcDrift({
        presetId: "custom_audit",
        procedureCode: "1.000123",
        asOfDate: "2026-03-15",
        level: "",
        manualBasesText: "168/2025/NĐ-CP, vn/luat/2025/76-2025-qh15",
      });
      assert.equal(p4CleanActive.valid, true);
      assert.equal(p4CleanActive.gate, "ALLOW");
      assert.equal(p4CleanActive.severityCounts.active, 2);

      const p4EmptyOptional = portal.evaluateTthcDrift({
        presetId: "custom_audit",
        procedureCode: "1.000123",
        asOfDate: "2026-03-15",
        level: "",
        manualBasesText: "",
      });
      assert.equal(p4EmptyOptional.valid, true);
      assert.equal(p4EmptyOptional.gate, "WARN");
      assert.equal(p4EmptyOptional.liveAuditRecommended, true);
      assert.equal(
        p4EmptyOptional.dvcqgUrl,
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123"
      );
      assert.equal(portal.buildTthcDriftSnippets(p4EmptyOptional).valid, true);

      // Regression: 25 duplicate lines of 168/2025/NĐ-CP + line 26 expired 01/2021/NĐ-CP MUST NOT silently truncate behind ALLOW!
      const dup25PlusExpired26 = `${Array(25).fill("168/2025/NĐ-CP").join("\n")}\n01/2021/NĐ-CP`;
      const dup26Res = portal.evaluateTthcDrift({
        presetId: "custom_audit",
        procedureCode: "1.000123",
        asOfDate: "2026-03-15",
        level: "",
        manualBasesText: dup25PlusExpired26,
      });
      assert.equal(dup26Res.valid, true);
      assert.equal(dup26Res.truncated, false);
      assert.equal(dup26Res.gate, "HOLD");
      assert.equal(dup26Res.severityCounts.active, 1);
      assert.equal(dup26Res.severityCounts.expired, 1);

      // Regression: >25 distinct manual legal bases fail closed with HOLD + TOO_MANY_LEGAL_BASES
      const distinct26 = `${Array.from({ length: 25 }, (_, i) => `${i + 1}/2024/TT-BTC`).join("\n")}\n01/2021/NĐ-CP`;
      const distinct26Res = portal.evaluateTthcDrift({
        presetId: "custom_audit",
        procedureCode: "1.000123",
        asOfDate: "2026-03-15",
        level: "",
        manualBasesText: distinct26,
      });
      assert.equal(distinct26Res.valid, false);
      assert.equal(distinct26Res.truncated, true);
      assert.equal(distinct26Res.gate, "HOLD");
      assert.ok(distinct26Res.errors.includes("TOO_MANY_LEGAL_BASES"));
      assert.equal(portal.buildTthcDriftSnippets(distinct26Res).valid, false);

      // Regression: >200 raw tokens fail closed immediately with HOLD + TOO_MANY_LEGAL_BASES
      const raw201Res = portal.evaluateTthcDrift({
        presetId: "custom_audit",
        procedureCode: "1.000123",
        asOfDate: "2026-03-15",
        level: "",
        manualBasesText: Array(201).fill("168/2025/NĐ-CP").join("\n"),
      });
      assert.equal(raw201Res.valid, false);
      assert.equal(raw201Res.truncated, true);
      assert.equal(raw201Res.gate, "HOLD");
      assert.ok(raw201Res.errors.includes("TOO_MANY_LEGAL_BASES"));

      // Fail-closed on invalid date or invalid level
      const badDateAndLevel = portal.evaluateTthcDrift({
        presetId: "enterprise_2002043",
        procedureCode: "2.002043",
        asOfDate: "2025-02-30",
        level: "district",
        manualBasesText: "",
      });
      assert.equal(badDateAndLevel.valid, false);
      assert.equal(badDateAndLevel.gate, "HOLD");
      assert.ok(badDateAndLevel.errors.includes("INVALID_AS_OF_DATE"));
      assert.ok(badDateAndLevel.errors.includes("INVALID_LEVEL"));
      assert.equal(badDateAndLevel.dvcqgUrl, null);
      assert.equal(portal.buildTthcDriftSnippets(badDateAndLevel).valid, false);

      // DOM interaction across all 4 presets + official DVCQG deep-link rel="noopener noreferrer"
      const summaryOut = document.getElementById("tthc-drift-summary-output");
      const basesOut = document.getElementById("tthc-drift-bases-output");
      const snippetsOut = document.getElementById("tthc-drift-snippets-output");

      document.querySelector('.tthc-drift-preset-btn[data-tthc-drift-preset="enterprise_2002043"]').click();
      assert.ok(summaryOut.textContent.includes("HOLD"));
      assert.ok(basesOut.textContent.includes("168/2025/NĐ-CP"));
      assert.ok(basesOut.textContent.includes("partially_repealed"));
      const dvcqgLink = document.getElementById("tthc-drift-dvcqg-link");
      assert.ok(dvcqgLink);
      assert.equal(
        dvcqgLink.getAttribute("href"),
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043"
      );
      assert.equal(dvcqgLink.getAttribute("rel"), "noopener noreferrer");

      // Change as_of_date in DOM to 2025-06-30 -> flips to ACTIVE / ALLOW
      const asOfInput = document.getElementById("tthc-drift-as-of-input");
      asOfInput.value = "2025-06-30";
      asOfInput.dispatchEvent({ type: "input", target: asOfInput });
      assert.ok(summaryOut.textContent.includes("ACTIVE / ALLOW"));

      document.querySelector('.tthc-drift-preset-btn[data-tthc-drift-preset="birth_1001193"]').click();
      assert.ok(summaryOut.textContent.includes("ACTIVE / ALLOW"));
      assert.ok(basesOut.textContent.includes("60/2014/QH13"));

      document.querySelector('.tthc-drift-preset-btn[data-tthc-drift-preset="travel_1004602"]').click();
      assert.ok(summaryOut.textContent.includes("WARN"));
      assert.ok(basesOut.textContent.includes("09/2017/QH14"));
      assert.ok(basesOut.textContent.includes("168/2017/NĐ-CP"));

      document.querySelector('.tthc-drift-preset-btn[data-tthc-drift-preset="custom_audit"]').click();
      assert.ok(summaryOut.textContent.includes("1.000123"));
      assert.ok(summaryOut.textContent.includes("VBHN"));
      assert.ok(basesOut.textContent.includes("not_yet_effective"));

      // Strict MCP schema parity against mcp/tools.json (get_procedure & search_procedures, additionalProperties: false)
      const mcpManifest = JSON.parse(readFileSync(join(REPO_ROOT, "mcp/tools.json"), "utf8"));
      const toolsList = mcpManifest.tools || mcpManifest;
      const getProcTool = toolsList.find((t) => t.name === "get_procedure");
      const searchProcTool = toolsList.find((t) => t.name === "search_procedures");
      assert.ok(getProcTool, "mcp/tools.json must define get_procedure");
      assert.ok(searchProcTool, "mcp/tools.json must define search_procedures");

      const prodSnips = portal.buildTthcDriftSnippets(p1OnCutover, { env: "prod" });
      assert.equal(prodSnips.valid, true);
      assert.ok(prodSnips.snippets.rest.includes("https://api.dos.ai/v1/law/procedures/2.002043?as_of_date=2025-07-01"));
      assert.ok(prodSnips.snippets.rest.includes("https://api.dos.ai/v1/law/procedures?q="));
      assert.ok(prodSnips.snippets.mcp.includes("MCP-Protocol-Version: 2025-03-26"));
      assert.ok(prodSnips.snippets.cli.includes("dos-law-check procedures detail '2.002043'"));
      assert.ok(prodSnips.snippets.cli.includes("dos-law-check procedures search"));

      const mcpDataMatches = [...prodSnips.snippets.mcp.matchAll(/--data-raw '((?:[^']|'\\'')*)'/g)];
      assert.equal(mcpDataMatches.length, 2, "MCP snippet must include both get_procedure and search_procedures calls");

      const detailRpc = JSON.parse(mcpDataMatches[0][1].replace(/'\\''/g, "'"));
      assert.equal(detailRpc.jsonrpc, "2.0");
      assert.equal(detailRpc.method, "tools/call");
      assert.equal(detailRpc.params.name, "get_procedure");
      const detailAllowed = new Set(Object.keys(getProcTool.inputSchema.properties));
      for (const reqKey of getProcTool.inputSchema.required) {
        assert.ok(reqKey in detailRpc.params.arguments, `Missing required get_procedure arg ${reqKey}`);
      }
      for (const k of Object.keys(detailRpc.params.arguments)) {
        assert.ok(detailAllowed.has(k), `Disallowed extra get_procedure arg ${k}`);
      }
      assert.match(
        detailRpc.params.arguments.code_or_slug,
        new RegExp(getProcTool.inputSchema.properties.code_or_slug.pattern)
      );

      const searchRpc = JSON.parse(mcpDataMatches[1][1].replace(/'\\''/g, "'"));
      assert.equal(searchRpc.jsonrpc, "2.0");
      assert.equal(searchRpc.method, "tools/call");
      assert.equal(searchRpc.params.name, "search_procedures");
      const searchAllowed = new Set(Object.keys(searchProcTool.inputSchema.properties));
      for (const k of Object.keys(searchRpc.params.arguments)) {
        assert.ok(searchAllowed.has(k), `Disallowed extra search_procedures arg ${k}`);
      }
      assert.ok(searchProcTool.inputSchema.properties.level.enum.includes(searchRpc.params.arguments.level));
      assert.equal(typeof searchRpc.params.arguments.full_process, "boolean");

      // Parse Make / n8n Webhook JSON payload (top-level keys match workflows/make & workflows/n8n directly)
      const webhookObj = JSON.parse(prodSnips.snippets.webhook);
      assert.equal(webhookObj.code_or_slug, "2.002043");
      assert.equal(webhookObj.procedure_code, "2.002043");
      assert.equal(webhookObj.as_of_date, "2025-07-01");
      assert.equal(webhookObj.request.code_or_slug, "2.002043");
      assert.equal(webhookObj.request.as_of_date, "2025-07-01");
      assert.equal(webhookObj.audit_summary.gate, "HOLD");
      assert.equal(webhookObj.audit_summary.has_drift_alert, true);
      assert.equal(webhookObj.audit_summary.human_review_required, true);
      assert.equal(
        webhookObj.audit_summary.dvcqg_source_url,
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043"
      );
      assert.ok(webhookObj.disclaimer.en.includes("not legal advice"));
      assert.ok(webhookObj.disclaimer.vi.includes("không phải tư vấn pháp lý"));

      // Regression: editing procedureCode on Preset 1 must NOT inherit Preset 1's basisSpecs
      const editedCodeRes = portal.evaluateTthcDrift({
        presetId: "enterprise_2002043",
        procedureCode: "1.000123",
        asOfDate: "2026-03-15",
        level: "province",
        manualBasesText: "",
      });
      assert.equal(editedCodeRes.valid, true);
      assert.equal(editedCodeRes.legalBases.length, 0);
      assert.equal(editedCodeRes.hasDriftAlert, false);
      assert.equal(editedCodeRes.liveAuditRecommended, true);
      assert.equal(editedCodeRes.gate, "WARN");

      // Regression: zero bitemporal future-law leakage in superseded_by before expiry cutover
      const p4Jun30Snips = JSON.parse(portal.buildTthcDriftSnippets(p4Jun30_2026, { env: "prod" }).snippets.webhook);
      const dec123DriftBefore = p4Jun30Snips.audit_summary.drifted_legal_bases.find(
        (item) => item.doc_number === "123/2020/NĐ-CP"
      );
      assert.ok(dec123DriftBefore);
      assert.equal(dec123DriftBefore.status, "amended");
      assert.equal(dec123DriftBefore.superseded_by, null);

      const p4Jun30_2025Snips = JSON.parse(portal.buildTthcDriftSnippets(p4Jun30_2025, { env: "prod" }).snippets.webhook);
      const vbhnBefore = p4Jun30_2025Snips.audit_summary.drifted_legal_bases.find(
        (item) => item.doc_number === "05/VBHN-BKHĐT"
      );
      assert.ok(vbhnBefore);
      assert.equal(vbhnBefore.superseded_by, null);

      // Regression: short Canonical URI aliases (vn/nd/2025/168-nd-cp) & secret redaction in manual input
      const shortAliasRes = portal.evaluateTthcDrift({
        presetId: "custom_audit",
        procedureCode: "1.000123",
        asOfDate: "2026-03-15",
        level: "",
        manualBasesText: "vn/nd/2025/168-nd-cp",
      });
      assert.equal(shortAliasRes.valid, true);
      assert.equal(shortAliasRes.gate, "ALLOW");
      assert.equal(shortAliasRes.severityCounts.active, 1);

      const unverifiedAndSecretRes = portal.evaluateTthcDrift({
        presetId: "custom_audit",
        procedureCode: "1.000123",
        asOfDate: "2026-03-15",
        level: "",
        manualBasesText: "99/2024/TT-BTC\ndos_sk_live_secret_token_123456789012345",
      });
      assert.equal(unverifiedAndSecretRes.valid, true);
      assert.equal(unverifiedAndSecretRes.gate, "WARN");
      assert.equal(unverifiedAndSecretRes.hasDriftAlert, false);
      assert.equal(unverifiedAndSecretRes.driftedBases.length, 0);
      assert.equal(unverifiedAndSecretRes.unverifiedBases.length, 2);
      const unverifiedWebhook = portal.buildTthcDriftSnippets(unverifiedAndSecretRes, { env: "prod" }).snippets.webhook;
      assert.equal(/dos_sk_[A-Za-z0-9_]{12,}/.test(unverifiedWebhook), false);
      const unverifiedWebhookObj = JSON.parse(unverifiedWebhook);
      assert.equal(unverifiedWebhookObj.audit_summary.drifted_legal_bases.length, 0);
      assert.equal(unverifiedWebhookObj.audit_summary.unverified_legal_bases.length, 2);

      // Click all 4 snippet tabs + Beta gateway switch + zero secret leaks
      document.querySelector('.tthc-drift-preset-btn[data-tthc-drift-preset="enterprise_2002043"]').click();
      for (const [tabKey, expectedSub] of [
        ["rest", "https://api.dos.ai/v1/law/procedures/2.002043"],
        ["mcp", '"name":"get_procedure"'],
        ["cli", "dos-law-check procedures detail"],
        ["webhook", '"workflow_template": "tthc-procedure-drift-alert"'],
      ]) {
        document.getElementById(`tthc-drift-tab-${tabKey}`).click();
        assert.equal(
          document.getElementById(`tthc-drift-tab-${tabKey}`).getAttribute("aria-selected"),
          "true"
        );
        assert.ok(snippetsOut.textContent.includes(expectedSub));
        assert.equal(/dos_sk_[A-Za-z0-9]{20,}/.test(snippetsOut.textContent), false);
      }

      const envSelect = document.getElementById("tthc-drift-env-select");
      envSelect.value = "beta";
      envSelect.dispatchEvent({ type: "change", target: envSelect });
      document.getElementById("tthc-drift-tab-rest").click();
      assert.ok(snippetsOut.textContent.includes("https://beta-api.dos.ai/v1/law/procedures/2.002043"));

      // Invalid DVCQG code (XSS payload) fails closed with aria-invalid="true" and blocks deep-link & snippets
      const codeInput = document.getElementById("tthc-drift-code-input");
      codeInput.value = "2.002043'; rm -rf /; <script>alert(1)</script>";
      codeInput.dispatchEvent({ type: "input", target: codeInput });
      assert.equal(codeInput.getAttribute("aria-invalid"), "true");
      assert.ok(summaryOut.textContent.includes("INVALID_DVCQG_CODE"));
      assert.equal(document.getElementById("tthc-drift-dvcqg-link"), null);
      assert.equal(snippetsOut.textContent.includes("curl -sS"), false);

      // Restore preset and verify EN/VI mandatory non-legal & non-tax advice disclaimers
      document.querySelector('.tthc-drift-preset-btn[data-tthc-drift-preset="enterprise_2002043"]').click();
      const disclaimerEl = document.getElementById("tthc-drift-disclaimer");
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn thuế"));
      assert.ok(disclaimerEl.textContent.includes("không thay thế tư vấn chuyên môn"));

      portal.setLanguage("en", false);
      assert.ok(disclaimerEl.textContent.includes("not legal advice"));
      assert.ok(disclaimerEl.textContent.includes("not tax advice"));
      assert.ok(disclaimerEl.textContent.includes("not professional advice"));
      assert.ok(summaryOut.textContent.includes("DRIFT / HOLD"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders Interactive Regulatory Impact Diff Playground (#regulatory-impact-playground) with 4 presets, strict date_a <= date_b validation, #11148 impact_basis & VBHN separation, zero tenant_org_id, mcp/tools.json schema parity, zero innerHTML/lookbehinds & EN/VI disclaimer", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-reg-impact-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const css = readFileSync(join(REPO_ROOT, "site/styles.css"), "utf8");

      // Strict hygiene: zero innerHTML/outerHTML/document.write, zero regex lookbehinds, zero network, zero CDN
      assert.equal(
        /\b(?:innerHTML|outerHTML)\b|document\.write\b/.test(appJs),
        false,
        "site/app.js must never use innerHTML/outerHTML/document.write"
      );
      assert.equal(
        /\(\?<[=!]/.test(appJs),
        false,
        "site/app.js must contain zero regex lookbehinds (Safari <16.4 safe)"
      );
      assert.equal(
        /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b|navigator\.sendBeacon\b/.test(appJs),
        false,
        "site/app.js must remain 100% zero-network"
      );
      assert.equal(/https?:\/\//i.test(css), false, "site/styles.css must contain zero external CDNs");

      const { document, portal } = bootPortalInVm(html, appJs);

      // Required DOM elements & accessible controls exist
      for (const id of [
        "regulatory-impact-playground",
        "reg-impact-heading",
        "reg-impact-disclaimer",
        "reg-impact-form",
        "reg-impact-uri-input",
        "reg-impact-date-a-input",
        "reg-impact-date-b-input",
        "reg-impact-entity-type-select",
        "reg-impact-tax-method-select",
        "reg-impact-domains-select",
        "reg-impact-env-select",
        "reg-impact-test-no-change-btn",
        "reg-impact-test-unmapped-btn",
        "reg-impact-test-inverted-btn",
        "reg-impact-reset-btn",
        "reg-impact-status-announcer",
        "reg-impact-summary-output",
        "reg-impact-deltas-output",
        "reg-impact-snippet-tabs",
        "reg-impact-snippets-output",
        "reg-impact-tab-rest",
        "reg-impact-tab-mcp",
        "reg-impact-tab-cli",
        "reg-impact-tab-sdk",
      ]) {
        assert.ok(document.getElementById(id), `Missing regulatory impact playground element #${id}`);
      }

      // 4 presets exist
      assert.deepEqual(Object.keys(portal.REG_IMPACT_PRESETS), [
        "enterprise_545",
        "vat_cashless_5m",
        "social_insurance_bhxh",
        "einvoice_decree_254",
      ]);

      // Load canonical mcp/tools.json schema for assess_regulatory_impact
      const mcpManifest = JSON.parse(readFileSync(join(REPO_ROOT, "mcp/tools.json"), "utf8"));
      const toolsList = mcpManifest.tools || mcpManifest;
      const impactTool = toolsList.find((t) => t.name === "assess_regulatory_impact");
      assert.ok(impactTool, "mcp/tools.json must define assess_regulatory_impact");

      const allowedInputKeys = new Set(Object.keys(impactTool.inputSchema.properties));
      const allowedProfileKeys = new Set(
        Object.keys(impactTool.inputSchema.properties.entity_profile.properties)
      );
      const allowedOutputKeys = new Set(Object.keys(impactTool.outputSchema.properties));
      const requiredOutputKeys = impactTool.outputSchema.required;
      const allowedDiffKeys = new Set(
        Object.keys(impactTool.outputSchema.properties.diff_summary.properties)
      );

      const assertStrictSchemaParity = (evalRes, label) => {
        assert.equal(evalRes.valid, true, `${label}: expected valid evaluation`);
        const req = evalRes.requestPayload;
        assert.ok(req && typeof req === "object", `${label}: missing requestPayload`);
        assert.equal("tenant_org_id" in req, false, `${label}: tenant_org_id MUST NEVER appear in payload`);
        assert.equal(
          JSON.stringify(req).includes("tenant_org_id"),
          false,
          `${label}: tenant_org_id MUST NEVER appear anywhere in request JSON`
        );
        for (const k of Object.keys(req)) {
          assert.ok(allowedInputKeys.has(k), `${label}: disallowed extra input key ${k}`);
        }
        assert.ok("node_uri" in req || "doc_uri" in req, `${label}: must emit node_uri or doc_uri`);
        assert.ok("date_a" in req && "date_b" in req, `${label}: must emit date_a and date_b`);
        assert.ok(req.date_a <= req.date_b, `${label}: must enforce date_a <= date_b`);
        assert.ok(req.entity_profile && typeof req.entity_profile === "object", `${label}: missing entity_profile`);
        for (const pk of Object.keys(req.entity_profile)) {
          assert.ok(allowedProfileKeys.has(pk), `${label}: disallowed extra entity_profile key ${pk}`);
        }

        const resp = evalRes.response;
        assert.ok(resp && typeof resp === "object", `${label}: missing response`);
        for (const rk of requiredOutputKeys) {
          assert.ok(rk in resp, `${label}: response missing required key ${rk}`);
        }
        for (const k of Object.keys(resp)) {
          assert.ok(allowedOutputKeys.has(k), `${label}: disallowed extra response key ${k}`);
        }
        assert.equal(resp.human_review_required, true, `${label}: human_review_required must be true`);
        for (const dk of Object.keys(resp.diff_summary)) {
          assert.ok(allowedDiffKeys.has(dk), `${label}: disallowed extra diff_summary key ${dk}`);
        }
        // Strictly zero VBHN inside operative_amending_acts
        for (const act of resp.diff_summary.operative_amending_acts || []) {
          assert.equal(
            portal.isConsolidatedLegalDocRef(act.doc_uri, act.doc_number),
            false,
            `${label}: VBHN must NEVER appear in operative_amending_acts (${act.doc_uri})`
          );
        }
      };

      // Preset 1: Enterprise Registration (2025-06-30 -> 2025-07-01, #545)
      const p1 = portal.evaluateRegulatoryImpact(
        {
          presetId: "enterprise_545",
          targetUri: "vn/nd/2021/01-2021-nd-cp",
          dateA: "2025-06-30",
          dateB: "2025-07-01",
          entityType: "llc",
          taxMethod: "deduction",
          domains: "enterprise,business-registration",
        },
        "en"
      );
      assertStrictSchemaParity(p1, "Preset 1 enterprise_545");
      assert.equal(p1.requestPayload.doc_uri, "vn/nd/2021/01-2021-nd-cp");
      assert.equal("node_uri" in p1.requestPayload, false);
      assert.equal(p1.response.impact_basis, "mapped_obligations");
      assert.equal(p1.response.impact_level, "high");
      assert.ok(p1.response.added_obligations.length >= 1);
      assert.ok(p1.response.modified_obligations.length >= 1);
      assert.ok(p1.response.removed_obligations.length >= 1);
      assert.equal(p1.response.diff_summary.operative_amending_acts.length, 1);
      assert.equal(p1.response.diff_summary.operative_amending_acts[0].doc_number, "168/2025/NĐ-CP");
      assert.equal(p1.response.diff_summary.amending_doc_number, "168/2025/NĐ-CP");
      assert.equal(p1.response.diff_summary.amending_doc_uri, "vn/nd/2025/168-2025-nd-cp");
      assert.equal(p1.response.diff_summary.consolidated_source_doc_number, "05/VBHN-BKHĐT");
      assert.ok(p1.response.transition_notes.some((n) => n.includes("76/2025/QH15") && n.includes("68/2025/TT-BTC")));

      // Preset 1 targeting Law 59/2020 filters operative_amending_acts strictly to Law 76/2025/QH15 with distinct version IDs
      const p1Law59 = portal.evaluateRegulatoryImpact(
        {
          presetId: "enterprise_545",
          targetUri: "vn/luat/2020/59-2020-qh14",
          dateA: "2025-06-30",
          dateB: "2025-07-01",
          entityType: "llc",
          taxMethod: "deduction",
          domains: "enterprise,business-registration",
        },
        "en"
      );
      assertStrictSchemaParity(p1Law59, "Preset 1 Law 59/2020 primary amending act");
      assert.equal(p1Law59.response.diff_summary.operative_amending_acts.length, 1);
      assert.equal(p1Law59.response.diff_summary.operative_amending_acts[0].doc_number, "76/2025/QH15");
      assert.equal(p1Law59.response.diff_summary.amending_doc_number, "76/2025/QH15");
      assert.notEqual(
        p1Law59.response.diff_summary.version_a_id,
        p1.response.diff_summary.version_a_id
      );
      assert.notEqual(
        p1Law59.response.diff_summary.version_b_id,
        p1.response.diff_summary.version_b_id
      );

      // Preset 2: VAT & 5M VND Cashless Threshold (Law 13/2008 -> 48/2024/QH15)
      const p2 = portal.evaluateRegulatoryImpact(
        {
          presetId: "vat_cashless_5m",
          targetUri: "vn/luat/2008/13-2008-qh12/art-12/cl-2",
          dateA: "2025-06-30",
          dateB: "2025-07-01",
          entityType: "sme",
          taxMethod: "deduction",
          domains: "tax,vat",
        },
        "en"
      );
      assertStrictSchemaParity(p2, "Preset 2 vat_cashless_5m");
      assert.equal(p2.requestPayload.node_uri, "vn/luat/2008/13-2008-qh12/art-12/cl-2");
      assert.equal(p2.response.impact_basis, "mapped_obligations");
      assert.equal(p2.response.impact_level, "high");
      assert.ok(
        p2.response.diff_summary.operative_amending_acts.some((a) => a.doc_number === "48/2024/QH15")
      );
      assert.equal(p2.response.diff_summary.amending_doc_number, "48/2024/QH15");
      assert.equal(
        p2.response.diff_summary.operative_amending_acts.some((a) => a.relation_type === "implements"),
        false,
        "operative_amending_acts must not include implementing decrees (relation_type: implements)"
      );
      assert.ok(
        p2.response.modified_obligations.some(
          (m) =>
            m.before.details_jsonb.threshold_vnd === 20000000 &&
            m.after.details_jsonb.threshold_vnd === 5000000
        )
      );

      // Preset 3: Social Insurance BHXH (Law 58/2014 -> Law 41/2024/QH15)
      const p3 = portal.evaluateRegulatoryImpact(
        {
          presetId: "social_insurance_bhxh",
          targetUri: "vn/luat/2014/58-2014-qh13/art-2/cl-1",
          dateA: "2025-06-30",
          dateB: "2025-07-01",
          entityType: "sme",
          taxMethod: "deduction",
          domains: "labor,social-insurance",
        },
        "en"
      );
      assertStrictSchemaParity(p3, "Preset 3 social_insurance_bhxh");
      assert.equal(p3.response.impact_basis, "mapped_obligations");
      assert.equal(p3.response.impact_level, "high");
      assert.ok(
        p3.response.diff_summary.operative_amending_acts.some((a) => a.doc_number === "41/2024/QH15")
      );
      assert.ok(
        p3.response.added_obligations.some((o) => o.rule_code === "BHXH_PART_TIME_MANDATORY_2025")
      );
      assert.ok(
        p3.response.added_obligations.some((o) => o.rule_code === "BHXH_MANAGER_AND_HKD_OWNER_2025")
      );

      // Preset 4: E-Invoice Decree Cutover (2026-06-30 -> 2026-07-01, Decree 123/2020 & 70/2025 -> 254/2026)
      const p4 = portal.evaluateRegulatoryImpact(
        {
          presetId: "einvoice_decree_254",
          targetUri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          dateA: "2026-06-30",
          dateB: "2026-07-01",
          entityType: "sme",
          taxMethod: "deduction",
          domains: "tax,e-invoices",
        },
        "en"
      );
      assertStrictSchemaParity(p4, "Preset 4 einvoice_decree_254");
      assert.equal(p4.response.impact_basis, "mapped_obligations");
      assert.equal(p4.response.impact_level, "high");
      assert.ok(
        p4.response.diff_summary.operative_amending_acts.some((a) => a.doc_number === "254/2026/NĐ-CP")
      );
      assert.equal(p4.response.diff_summary.consolidated_source_doc_number, "12/VBHN-BTC");

      // Regression (P2 #1): English localization of modified_obligations before/after titles across all 4 presets
      for (const [label, res] of [
        ["enterprise_545", p1],
        ["vat_cashless_5m", p2],
        ["social_insurance_bhxh", p3],
        ["einvoice_decree_254", p4],
      ]) {
        assert.ok(res.response.modified_obligations.length >= 1, `${label} must have modified_obligations`);
        for (const mod of res.response.modified_obligations) {
          assert.equal(
            /Nghị định|Ngưỡng|Luật|Áp dụng|Thay thế|Nộp hồ sơ|Giảm xuống|Đủ 20 năm/.test(mod.before.title),
            false,
            `${label}: English mode leaked Vietnamese into before.title: "${mod.before.title}"`
          );
          assert.equal(
            /Nghị định|Ngưỡng|Luật|Áp dụng|Thay thế|Nộp hồ sơ|Giảm xuống|Đủ 20 năm/.test(mod.after.title),
            false,
            `${label}: English mode leaked Vietnamese into after.title: "${mod.after.title}"`
          );
          assert.equal("titleVi" in mod.before, false, `${label}: before must not leak internal titleVi`);
          assert.equal("titleEn" in mod.before, false, `${label}: before must not leak internal titleEn`);
          assert.equal("titleVi" in mod.after, false, `${label}: after must not leak internal titleVi`);
          assert.equal("titleEn" in mod.after, false, `${label}: after must not leak internal titleEn`);
        }
      }

      // Regression (P2 #2): unverified custom URI with date_a === date_b keeps version_a_id/version_b_id null (no fabricated UUID)
      const customSameDay = portal.evaluateRegulatoryImpact(
        {
          targetUri: "vn/luat/2025/91-2025-qh15",
          dateA: "2026-01-01",
          dateB: "2026-01-01",
          entityType: "sme",
          taxMethod: "deduction",
          domains: "",
        },
        "en"
      );
      assertStrictSchemaParity(customSameDay, "Custom unverified URI same-day window");
      assert.equal(customSameDay.response.impact_basis, "no_change");
      assert.equal(customSameDay.response.diff_summary.version_a_id, null);
      assert.equal(customSameDay.response.diff_summary.version_b_id, null);
      assert.deepEqual(Array.from(customSameDay.response.source_version_ids), []);

      // Preset 4 spanning both 2025-06-01 (Decree 70) and 2026-07-01 (Decree 254) -> critical impact with both acts
      // Regression (P2 #3): before snapshot resolves accurately at date_a (2025-01-01 baseline ...2540, NOT Decree 70 ...2541)
      const p4Multi = portal.evaluateRegulatoryImpact(
        {
          presetId: "einvoice_decree_254",
          targetUri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          dateA: "2025-01-01",
          dateB: "2026-07-01",
          entityType: "sme",
          taxMethod: "deduction",
          domains: "tax,e-invoices",
        },
        "en"
      );
      assertStrictSchemaParity(p4Multi, "Preset 4 multi-cutover");
      assert.equal(p4Multi.response.impact_level, "critical");
      assert.equal(p4Multi.response.diff_summary.operative_amending_acts.length, 2);
      const p4MultiMod = p4Multi.response.modified_obligations.find(
        (m) => m.rule_code === "EINVOICE_SCHEMA_AND_TRANSMISSION"
      );
      assert.ok(p4MultiMod, "Preset 4 multi-cutover missing EINVOICE_SCHEMA_AND_TRANSMISSION");
      assert.deepEqual(Array.from(p4MultiMod.before.source_version_ids), ["01950000-0000-7000-8000-000000002540"]);
      assert.equal(p4MultiMod.before.details_jsonb.governing_decree, "123/2020/NĐ-CP");
      assert.ok(p4MultiMod.before.title.includes("prior to Decree 70/2025"));
      const p4SingleMod = p4.response.modified_obligations.find(
        (m) => m.rule_code === "EINVOICE_SCHEMA_AND_TRANSMISSION"
      );
      assert.deepEqual(Array.from(p4SingleMod.before.source_version_ids), ["01950000-0000-7000-8000-000000002541"]);
      assert.equal(p4SingleMod.before.details_jsonb.governing_decree, "123/2020/NĐ-CP + 70/2025/NĐ-CP");

      // #11148 State 1: no_change (same regime window before cutover or date_a === date_b)
      const p4NoChange = portal.evaluateRegulatoryImpact(
        {
          presetId: "einvoice_decree_254",
          targetUri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          dateA: "2026-01-01",
          dateB: "2026-06-30",
          entityType: "sme",
          taxMethod: "deduction",
          domains: "tax,e-invoices",
        },
        "en"
      );
      assertStrictSchemaParity(p4NoChange, "no_change window");
      assert.equal(p4NoChange.response.impact_basis, "no_change");
      assert.equal(p4NoChange.response.impact_level, "none");
      assert.equal(p4NoChange.response.diff_summary.changed, false);
      assert.equal(p4NoChange.response.diff_summary.operative_amending_acts.length, 0);
      assert.equal(p4NoChange.response.added_obligations.length, 0);

      // #11148 State 2: unmapped_text_change (text changed, zero mapped rules — NEVER fabricate "low")
      const p4Unmapped = portal.evaluateRegulatoryImpact(
        {
          presetId: "einvoice_decree_254",
          targetUri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          dateA: "2026-06-30",
          dateB: "2026-07-01",
          entityType: "sme",
          taxMethod: "deduction",
          domains: "customs",
        },
        "en"
      );
      assertStrictSchemaParity(p4Unmapped, "unmapped_text_change domain filter");
      assert.equal(p4Unmapped.response.impact_basis, "unmapped_text_change");
      assert.equal(p4Unmapped.response.diff_summary.changed, true);
      assert.notEqual(p4Unmapped.response.impact_level, "low");
      assert.notEqual(p4Unmapped.response.impact_level, "none");
      assert.equal(p4Unmapped.response.added_obligations.length, 0);
      assert.equal(p4Unmapped.response.modified_obligations.length, 0);
      assert.equal(p4Unmapped.response.removed_obligations.length, 0);
      assert.ok(p4Unmapped.response.warnings.some((w) => w.includes("unmapped_text_change")));

      // Regression (P1): per-obligation domain filtering on partial overlap (tax,vat on e-invoice & tax,e-invoices on VAT)
      const p4PartialDomain = portal.evaluateRegulatoryImpact(
        {
          presetId: "einvoice_decree_254",
          targetUri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          dateA: "2026-06-30",
          dateB: "2026-07-01",
          entityType: "sme",
          taxMethod: "deduction",
          domains: "tax,vat",
        },
        "en"
      );
      assertStrictSchemaParity(p4PartialDomain, "e-invoice partial-overlap domains=tax,vat");
      assert.equal(p4PartialDomain.response.impact_basis, "mapped_obligations");
      assert.equal(p4PartialDomain.response.added_obligations.length, 0);
      assert.equal(p4PartialDomain.response.removed_obligations.length, 0);
      assert.deepEqual(p4PartialDomain.response.affected_rule_codes, ["EINVOICE_SCHEMA_AND_TRANSMISSION"]);

      const p2PartialDomain = portal.evaluateRegulatoryImpact(
        {
          presetId: "vat_cashless_5m",
          targetUri: "vn/luat/2008/13-2008-qh12/art-12/cl-2",
          dateA: "2025-06-30",
          dateB: "2025-07-01",
          entityType: "sme",
          taxMethod: "deduction",
          domains: "tax,e-invoices",
        },
        "en"
      );
      assertStrictSchemaParity(p2PartialDomain, "VAT partial-overlap domains=tax,e-invoices");
      assert.equal(p2PartialDomain.response.added_obligations.length, 0);
      assert.equal(p2PartialDomain.response.removed_obligations.length, 0);
      assert.deepEqual(p2PartialDomain.response.affected_rule_codes, ["VAT_CASHLESS_DEDUCTION_THRESHOLD"]);

      // Regression (P1): tax_method filtering on VAT input-deduction rules (direct/presumptive -> unmapped_text_change; omitted -> mapped)
      for (const nonDedMethod of ["direct", "presumptive"]) {
        const vatNonDed = portal.evaluateRegulatoryImpact(
          {
            presetId: "vat_cashless_5m",
            targetUri: "vn/luat/2008/13-2008-qh12/art-12/cl-2",
            dateA: "2025-06-30",
            dateB: "2025-07-01",
            entityType: "sme",
            taxMethod: nonDedMethod,
            domains: "tax,vat",
          },
          "en"
        );
        assertStrictSchemaParity(vatNonDed, `VAT tax_method=${nonDedMethod}`);
        assert.equal(vatNonDed.response.impact_basis, "unmapped_text_change");
        assert.equal(vatNonDed.response.affected_rule_codes.length, 0);
      }
      const vatOmittedTax = portal.evaluateRegulatoryImpact(
        {
          presetId: "vat_cashless_5m",
          targetUri: "vn/luat/2008/13-2008-qh12/art-12/cl-2",
          dateA: "2025-06-30",
          dateB: "2025-07-01",
          entityType: "sme",
          taxMethod: "",
          domains: "tax,vat",
        },
        "en"
      );
      assertStrictSchemaParity(vatOmittedTax, "VAT omitted tax_method");
      assert.equal(vatOmittedTax.response.impact_basis, "mapped_obligations");
      assert.equal("tax_method" in vatOmittedTax.requestPayload.entity_profile, false);

      // Regression (P2): date-aware per-regime version_a_id / version_b_id and VBHN effective_date gating
      const p4PostCutover = portal.evaluateRegulatoryImpact(
        {
          presetId: "einvoice_decree_254",
          targetUri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          dateA: "2026-08-01",
          dateB: "2026-09-01",
          entityType: "sme",
          taxMethod: "deduction",
          domains: "tax,e-invoices",
        },
        "en"
      );
      assertStrictSchemaParity(p4PostCutover, "e-invoice post-cutover no_change");
      assert.equal(p4PostCutover.response.impact_basis, "no_change");
      assert.equal(p4PostCutover.response.diff_summary.version_a_id, "01950000-0000-7000-8000-000000002542");
      assert.equal(p4PostCutover.response.diff_summary.version_b_id, "01950000-0000-7000-8000-000000002542");

      const p4BetweenCutovers = portal.evaluateRegulatoryImpact(
        {
          presetId: "einvoice_decree_254",
          targetUri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
          dateA: "2025-01-01",
          dateB: "2025-06-30",
          entityType: "sme",
          taxMethod: "deduction",
          domains: "tax,e-invoices",
        },
        "en"
      );
      assertStrictSchemaParity(p4BetweenCutovers, "e-invoice between-cutovers (Decree 70 only, before 12/VBHN-BTC)");
      assert.equal(p4BetweenCutovers.response.diff_summary.version_a_id, "01950000-0000-7000-8000-000000002540");
      assert.equal(p4BetweenCutovers.response.diff_summary.version_b_id, "01950000-0000-7000-8000-000000002541");
      assert.equal(p4BetweenCutovers.response.diff_summary.consolidated_source_doc_number, null);
      assert.equal(p4BetweenCutovers.response.diff_summary.consolidated_source_doc_uri, null);

      // Regression (P1): windows outside verified offline coverage fail closed to unmapped_text_change (never false no_change)
      for (const [label, uri, dateA, dateB] of [
        ["Law 48/2024 (Law 149/2025 window)", "vn/luat/2024/48-2024-qh15", "2025-12-31", "2026-01-01"],
        ["Decree 123/2020 (Decree 41/2022 window)", "vn/nd/2020/123-nd-cp", "2022-06-01", "2022-07-01"],
        ["Law 13/2008 (Law 31/2013 window)", "vn/luat/2008/13-2008-qh12", "2013-12-31", "2014-01-01"],
      ]) {
        const outOfWindow = portal.evaluateRegulatoryImpact(
          {
            targetUri: uri,
            dateA,
            dateB,
            entityType: "sme",
            taxMethod: "deduction",
            domains: "",
          },
          "en"
        );
        assertStrictSchemaParity(outOfWindow, label);
        assert.equal(outOfWindow.outsideOfflineCoverage, true);
        assert.equal(
          outOfWindow.response.impact_basis,
          "unmapped_text_change",
          `${label}: must fail closed to unmapped_text_change instead of fabricating no_change`
        );
        assert.equal(outOfWindow.response.diff_summary.version_a_id, null);
        assert.equal(outOfWindow.response.diff_summary.version_b_id, null);
        assert.deepEqual(outOfWindow.response.source_version_ids, []);
      }

      // Regression (P1): mixed window (partly outside offline coverage AND crossing known cutovers) emits partial-coverage warning & null version_a_id
      const mixedCoverageRes = portal.evaluateRegulatoryImpact(
        {
          targetUri: "vn/nd/2020/123-nd-cp",
          dateA: "2022-06-01",
          dateB: "2026-07-01",
          entityType: "sme",
          taxMethod: "deduction",
          domains: "tax,e-invoices",
        },
        "en"
      );
      assertStrictSchemaParity(mixedCoverageRes, "Decree 123/2020 mixed offline coverage 2022-06-01 -> 2026-07-01");
      assert.equal(mixedCoverageRes.outsideOfflineCoverage, true);
      assert.equal(mixedCoverageRes.response.diff_summary.version_a_id, null);
      assert.equal(mixedCoverageRes.response.diff_summary.version_b_id, "01950000-0000-7000-8000-000000002542");
      assert.deepEqual(mixedCoverageRes.response.source_version_ids, ["01950000-0000-7000-8000-000000002542"]);
      assert.ok(
        mixedCoverageRes.response.warnings.some((w) => w.includes("Partial offline coverage")),
        "Mixed coverage window must emit Partial offline coverage warning"
      );

      // Regression (P1): successor documents never inherit predecessor cutovers or falsely replace themselves
      for (const [label, uri, dateA, dateB] of [
        ["Decree 254/2026 before entry into force", "vn/nd/2026/254-nd-cp", "2025-01-01", "2025-06-30"],
        ["Law 48/2024 across 2025-07-01", "vn/luat/2024/48-2024-qh15", "2025-06-30", "2025-07-01"],
        ["Law 41/2024 across 2025-07-01", "vn/luat/2024/41-2024-qh15", "2025-06-30", "2025-07-01"],
      ]) {
        const succRes = portal.evaluateRegulatoryImpact(
          {
            targetUri: uri,
            dateA,
            dateB,
            entityType: "sme",
            taxMethod: "deduction",
            domains: "",
          },
          "en"
        );
        assertStrictSchemaParity(succRes, label);
        assert.equal(succRes.response.impact_basis, "unmapped_text_change");
        assert.equal(
          succRes.response.diff_summary.operative_amending_acts.some((a) => a.doc_uri === uri),
          false,
          `${label}: successor URI must never be listed as replacing itself`
        );
        assert.equal(succRes.response.diff_summary.operative_amending_acts.length, 0);
      }

      // #11148 VBHN separation guard: strips misclassified VBHN from operative_amending_acts
      assert.equal(portal.isConsolidatedLegalDocRef("vn/vbhn/2025/12-vbhn-btc", "12/VBHN-BTC"), true);
      assert.equal(portal.isConsolidatedLegalDocRef("vn/nd/2026/254-nd-cp", "254/2026/NĐ-CP"), false);
      const sepTest = portal.separateOperativeFromConsolidated({
        operative_amending_acts: [
          { doc_uri: "vn/vbhn/2025/12-vbhn-btc", doc_number: "12/VBHN-BTC", effective_date: "2025-08-01" },
          { doc_uri: "vn/nd/2026/254-nd-cp", doc_number: "254/2026/NĐ-CP", effective_date: "2026-07-01" },
        ],
        consolidated_source_doc_uri: "vn/vbhn/2025/12-vbhn-btc",
        consolidated_source_doc_number: "12/VBHN-BTC",
        consolidated_source_effective_date: "2025-08-01",
      });
      assert.equal(sepTest.operativeActs.length, 1);
      assert.equal(sepTest.operativeActs[0].doc_uri, "vn/nd/2026/254-nd-cp");
      assert.equal(sepTest.consolidatedRefs.length, 1);
      assert.equal(sepTest.consolidatedRefs[0].doc_uri, "vn/vbhn/2025/12-vbhn-btc");

      // Direct VBHN URI as target_uri warns that VBHN is non-operative reference-only
      const vbhnTargetRes = portal.evaluateRegulatoryImpact(
        {
          targetUri: "vn/vbhn/2025/12-vbhn-btc",
          dateA: "2025-08-01",
          dateB: "2026-07-01",
          entityType: "sme",
          taxMethod: "deduction",
          domains: "",
        },
        "en"
      );
      assertStrictSchemaParity(vbhnTargetRes, "VBHN target_uri warning");
      assert.equal(vbhnTargetRes.targetIsVbhn, true);
      assert.ok(vbhnTargetRes.response.warnings.some((w) => w.includes("VBHN")));

      // Strict fail-closed date_a > date_b and invalid calendar date validation
      const invertedRes = portal.evaluateRegulatoryImpact({
        presetId: "enterprise_545",
        targetUri: "vn/nd/2021/01-2021-nd-cp",
        dateA: "2025-07-01",
        dateB: "2025-06-30",
        entityType: "llc",
        taxMethod: "deduction",
        domains: "enterprise",
      });
      assert.equal(invertedRes.valid, false);
      assert.ok(invertedRes.errors.includes("DATE_RANGE_INVERTED"));
      assert.equal(portal.buildRegulatoryImpactSnippets(invertedRes).valid, false);

      const badDateAndUri = portal.evaluateRegulatoryImpact({
        targetUri: "vn/nd/2021/01-2021-nd-cp#bad-fragment",
        dateA: "2025-02-30",
        dateB: "2025-13-01",
        entityType: "invalid_type",
        taxMethod: "cash_only",
      });
      assert.equal(badDateAndUri.valid, false);
      assert.ok(badDateAndUri.errors.includes("INVALID_TARGET_URI"));
      assert.ok(badDateAndUri.errors.includes("INVALID_DATE_A"));
      assert.ok(badDateAndUri.errors.includes("INVALID_DATE_B"));
      assert.ok(badDateAndUri.errors.includes("INVALID_ENTITY_TYPE"));
      assert.ok(badDateAndUri.errors.includes("INVALID_TAX_METHOD"));

      // Verify all 4 copyable snippets (REST, MCP, CLI, SDK) for strict schema parity & zero tenant_org_id
      const prodSnips = portal.buildRegulatoryImpactSnippets(p4, { env: "prod" });
      assert.equal(prodSnips.valid, true);
      assert.ok(prodSnips.snippets.rest.includes("https://api.dos.ai/v1/law/compliance/impact"));
      assert.ok(prodSnips.snippets.mcp.includes("MCP-Protocol-Version: 2025-03-26"));
      assert.ok(prodSnips.snippets.cli.includes("dos-law-check mcp-test"));
      assert.ok(prodSnips.snippets.cli.includes("dos-law-check rest-check"));
      assert.ok(prodSnips.snippets.sdk.includes("@dos.ai/law"));
      assert.ok(prodSnips.snippets.sdk.includes("isConsolidatedLegalDocRef"));
      assert.ok(prodSnips.snippets.sdk.includes("from dos_law import DosLawClient, is_consolidated_legal_doc_ref"));

      // Parse REST --data-raw payload and verify strict schema + zero tenant_org_id
      const restMatch = prodSnips.snippets.rest.match(/--data-raw '((?:[^']|'\\'')*)'/);
      assert.ok(restMatch, "REST snippet must contain POSIX single-quoted --data-raw JSON");
      const restBody = JSON.parse(restMatch[1].replace(/'\\''/g, "'"));
      assert.equal("tenant_org_id" in restBody, false);
      for (const k of Object.keys(restBody)) {
        assert.ok(allowedInputKeys.has(k), `Disallowed extra REST body key ${k}`);
      }

      // Parse MCP --data-raw JSON-RPC payload and verify strict schema against mcp/tools.json
      const mcpMatch = prodSnips.snippets.mcp.match(/--data-raw '((?:[^']|'\\'')*)'/);
      assert.ok(mcpMatch, "MCP snippet must contain POSIX single-quoted --data-raw JSON-RPC");
      const mcpRpc = JSON.parse(mcpMatch[1].replace(/'\\''/g, "'"));
      assert.equal(mcpRpc.jsonrpc, "2.0");
      assert.equal(mcpRpc.method, "tools/call");
      assert.equal(mcpRpc.params.name, "assess_regulatory_impact");
      assert.equal("tenant_org_id" in mcpRpc.params.arguments, false);
      for (const k of Object.keys(mcpRpc.params.arguments)) {
        assert.ok(allowedInputKeys.has(k), `Disallowed extra MCP argument key ${k}`);
      }
      for (const pk of Object.keys(mcpRpc.params.arguments.entity_profile)) {
        assert.ok(allowedProfileKeys.has(pk), `Disallowed extra MCP entity_profile key ${pk}`);
      }

      // DOM interactions across all 4 presets, quick-test buttons, tabs, Beta switch & EN/VI disclaimers
      const summaryOut = document.getElementById("reg-impact-summary-output");
      const deltasOut = document.getElementById("reg-impact-deltas-output");
      const snippetsOut = document.getElementById("reg-impact-snippets-output");
      const dateAInput = document.getElementById("reg-impact-date-a-input");
      const dateBInput = document.getElementById("reg-impact-date-b-input");

      for (const [presetKey, expectedSummary, expectedDelta] of [
        ["enterprise_545", "168/2025/NĐ-CP", "ENT_BENEFICIAL_OWNERSHIP_2025"],
        ["vat_cashless_5m", "48/2024/QH15", "VAT_CASHLESS_DEDUCTION_THRESHOLD"],
        ["social_insurance_bhxh", "41/2024/QH15", "BHXH_PART_TIME_MANDATORY_2025"],
        ["einvoice_decree_254", "254/2026/NĐ-CP", "EINVOICE_DEC254_CUTOVER_2026"],
      ]) {
        document.querySelector(`.reg-impact-preset-btn[data-reg-impact-preset="${presetKey}"]`).click();
        assert.ok(summaryOut.textContent.includes(expectedSummary), `${presetKey} summary missing ${expectedSummary}`);
        assert.ok(summaryOut.textContent.includes("mapped_obligations"));
        assert.ok(summaryOut.textContent.includes("human_review_required: true"));
        assert.ok(summaryOut.textContent.includes("VBHN"));
        assert.ok(deltasOut.textContent.includes(expectedDelta), `${presetKey} deltas missing ${expectedDelta}`);
      }

      // Quick-test button: no_change (both on preset and on custom non-preset URI)
      document.getElementById("reg-impact-test-no-change-btn").click();
      assert.ok(summaryOut.textContent.includes("no_change"));
      assert.ok(summaryOut.textContent.includes("NONE"));

      const uriInput = document.getElementById("reg-impact-uri-input");
      uriInput.value = "vn/luat/2025/91-2025-qh15";
      uriInput.dispatchEvent({ type: "input", target: uriInput });
      document.getElementById("reg-impact-test-no-change-btn").click();
      assert.equal(dateAInput.value, dateBInput.value);
      assert.ok(summaryOut.textContent.includes("no_change"));
      assert.ok(summaryOut.textContent.includes("NONE"));

      // Restore preset before testing unmapped_text_change
      document.getElementById("reg-impact-reset-btn").click();

      // Quick-test button: unmapped_text_change (#11148) — works even when a different preset's URI is typed
      document.querySelector('.reg-impact-preset-btn[data-reg-impact-preset="enterprise_545"]').click();
      uriInput.value = "vn/nd/2020/123-nd-cp";
      uriInput.dispatchEvent({ type: "input", target: uriInput });
      document.getElementById("reg-impact-test-unmapped-btn").click();
      assert.equal(dateAInput.value, "2026-06-30");
      assert.equal(dateBInput.value, "2026-07-01");
      assert.ok(summaryOut.textContent.includes("unmapped_text_change"));

      // Restore Preset 4 before inverted-date test
      document.querySelector('.reg-impact-preset-btn[data-reg-impact-preset="einvoice_decree_254"]').click();

      // Quick-test button: inverted dates (date_a > date_b) -> sets aria-invalid="true", links aria-describedby error ID & blocks snippets
      document.getElementById("reg-impact-test-inverted-btn").click();
      assert.equal(dateAInput.getAttribute("aria-invalid"), "true");
      assert.equal(dateBInput.getAttribute("aria-invalid"), "true");
      assert.ok((dateAInput.getAttribute("aria-describedby") || "").includes("reg-impact-err-date-inverted"));
      assert.ok((dateBInput.getAttribute("aria-describedby") || "").includes("reg-impact-err-date-inverted"));
      assert.ok(document.getElementById("reg-impact-err-date-inverted"), "Missing #reg-impact-err-date-inverted error item");
      assert.ok(summaryOut.textContent.includes("DATE_RANGE_INVERTED"));
      assert.equal(snippetsOut.textContent.includes("curl -sS"), false);

      // Invalid URI links aria-describedby to #reg-impact-err-uri and clears once reset
      uriInput.value = "bad-uri#frag";
      uriInput.dispatchEvent({ type: "input", target: uriInput });
      assert.equal(uriInput.getAttribute("aria-invalid"), "true");
      assert.equal(uriInput.getAttribute("aria-describedby"), "reg-impact-uri-hint reg-impact-err-uri");
      assert.ok(document.getElementById("reg-impact-err-uri"), "Missing #reg-impact-err-uri error item");

      // Reset preset and verify error associations cleared + WAI-ARIA aria-controls & dynamic aria-labelledby on all 4 tabs
      document.getElementById("reg-impact-reset-btn").click();
      assert.equal(uriInput.getAttribute("aria-invalid"), "false");
      assert.equal(uriInput.getAttribute("aria-describedby"), "reg-impact-uri-hint");
      assert.equal(dateAInput.getAttribute("aria-invalid"), "false");
      assert.equal(dateAInput.getAttribute("aria-describedby"), "reg-impact-date-a-hint");
      assert.equal(dateBInput.getAttribute("aria-invalid"), "false");
      assert.equal(dateBInput.getAttribute("aria-describedby"), "reg-impact-date-b-hint");
      for (const [tabKey, expectedSub] of [
        ["rest", "https://api.dos.ai/v1/law/compliance/impact"],
        ["mcp", '"name":"assess_regulatory_impact"'],
        ["cli", "dos-law-check mcp-test"],
        ["sdk", "assessRegulatoryImpact"],
      ]) {
        const tabBtn = document.getElementById(`reg-impact-tab-${tabKey}`);
        assert.equal(
          tabBtn.getAttribute("aria-controls"),
          "reg-impact-snippets-output",
          `#reg-impact-tab-${tabKey} must set aria-controls="reg-impact-snippets-output"`
        );
        tabBtn.click();
        assert.equal(tabBtn.getAttribute("aria-selected"), "true");
        assert.equal(
          snippetsOut.getAttribute("aria-labelledby"),
          `reg-impact-tab-${tabKey}`,
          `#reg-impact-snippets-output aria-labelledby must dynamically track reg-impact-tab-${tabKey}`
        );
        assert.ok(snippetsOut.textContent.includes(expectedSub));
        assert.equal(/dos_sk_[A-Za-z0-9]{20,}/.test(snippetsOut.textContent), false);
        assert.equal(snippetsOut.textContent.includes('"tenant_org_id"'), false);
      }

      // Regression (P2 #6): responsive minmax(min(100%, ...), 1fr) grids prevent 375px + large-font overflow
      assert.ok(
        css.includes(".reg-impact-controls-grid") && css.includes("minmax(min(100%, 15rem), 1fr)"),
        "site/styles.css must use minmax(min(100%, 15rem), 1fr) on .reg-impact-controls-grid"
      );
      assert.ok(
        css.includes(".reg-impact-before-after") && css.includes("minmax(min(100%, 12rem), 1fr)"),
        "site/styles.css must use minmax(min(100%, 12rem), 1fr) on .reg-impact-before-after"
      );

      const envSelect = document.getElementById("reg-impact-env-select");
      envSelect.value = "beta";
      envSelect.dispatchEvent({ type: "change", target: envSelect });
      document.getElementById("reg-impact-tab-rest").click();
      assert.ok(snippetsOut.textContent.includes("https://beta-api.dos.ai/v1/law/compliance/impact"));

      // Verify EN/VI mandatory non-legal & non-tax advice disclaimers
      const disclaimerEl = document.getElementById("reg-impact-disclaimer");
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn thuế"));
      assert.ok(disclaimerEl.textContent.includes("không thay thế tư vấn chuyên môn"));

      portal.setLanguage("en", false);
      assert.ok(disclaimerEl.textContent.includes("not legal advice"));
      assert.ok(disclaimerEl.textContent.includes("not tax advice"));
      assert.ok(disclaimerEl.textContent.includes("not professional advice"));
      assert.ok(summaryOut.textContent.includes("mapped_obligations"));

      // Regression (P1 DOM): uncovered windows MUST NOT claim "No operative amending or superseding acts took effect"
      for (const [uri, dateA, dateB] of [
        ["vn/nd/2020/123-nd-cp", "2022-06-01", "2022-07-01"],
        ["vn/luat/2024/48-2024-qh15", "2025-12-31", "2026-01-01"],
      ]) {
        uriInput.value = uri;
        dateAInput.value = dateA;
        dateBInput.value = dateB;
        dateBInput.dispatchEvent({ type: "input", target: dateBInput });
        assert.equal(
          summaryOut.textContent.includes("No operative amending or superseding acts took effect"),
          false,
          `${uri} (${dateA}->${dateB}) must not assert no operative acts when unverified offline`
        );
        assert.ok(
          summaryOut.textContent.includes("unverified offline"),
          `${uri} (${dateA}->${dateB}) must render unverified-offline operative acts note`
        );
      }
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders Interactive Vietnam Statutory Legal, Tax & BHXH Deadline Calendar Explorer (#statutory-deadline-explorer) with 2025-2027 schedules, Art. 86 rollovers, BHXH Art. 34(4), 90-day FS, RFC 5545 .ics folding, P2 polish (exact CRLF copy, canonical URIs, FYE UIDs, keyboard region, dynamic i18n timer, real Blob download), WAI-ARIA tabs, zero network/innerHTML & EN/VI disclaimers", async () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-stat-cal-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const css = readFileSync(join(REPO_ROOT, "site/styles.css"), "utf8");

      assert.ok(
        css.includes(".stat-cal-controls-grid") && css.includes("minmax(min(100%, 14rem), 1fr)"),
        "site/styles.css must use responsive minmax(min(100%, ...), 1fr) on #statutory-deadline-explorer"
      );

      const clipboardWrites = [];
      const createdBlobs = [];
      const createdObjectUrls = [];
      const revokedObjectUrls = [];
      const scheduledTimers = [];
      let nextTimerId = 1;

      class MockBlob {
        constructor(parts, options = {}) {
          this.parts = parts;
          this.type = options.type || "";
          this.text = parts.map((p) => String(p)).join("");
          createdBlobs.push(this);
        }
      }
      class MockURL extends URL {
        static createObjectURL(blob) {
          const objUrl = `blob:https://dos.luat.test/ics-${createdObjectUrls.length + 1}`;
          createdObjectUrls.push({ url: objUrl, blob });
          return objUrl;
        }
        static revokeObjectURL(url) {
          revokedObjectUrls.push(url);
        }
      }

      const { document, portal } = bootPortalInVm(html, appJs, {
        Blob: MockBlob,
        URL: MockURL,
        navigator: {
          clipboard: {
            async writeText(text) {
              clipboardWrites.push(text);
            },
          },
        },
        setTimeout(fn, delay) {
          const id = nextTimerId++;
          scheduledTimers.push({ id, fn, delay, cleared: false });
          return id;
        },
        clearTimeout(id) {
          const entry = scheduledTimers.find((t) => t.id === id);
          if (entry) entry.cleared = true;
        },
      });

      const clickedAnchors = [];
      const origCreateElement = document.createElement.bind(document);
      document.createElement = (tag) => {
        const node = origCreateElement(tag);
        if (String(tag).toLowerCase() === "a") {
          const origClick = node.click.bind(node);
          node.click = () => {
            clickedAnchors.push({
              href: node.getAttribute("href"),
              download: node.getAttribute("download"),
            });
            return origClick();
          };
        }
        return node;
      };

      for (const id of [
        "statutory-deadline-explorer",
        "stat-cal-heading",
        "stat-cal-disclaimer",
        "stat-cal-form",
        "stat-cal-year-select",
        "stat-cal-entity-select",
        "stat-cal-fye-select",
        "stat-cal-env-select",
        "stat-cal-category-filter",
        "stat-cal-copy-ics-btn",
        "stat-cal-download-ics-btn",
        "stat-cal-status-announcer",
        "stat-cal-summary-output",
        "stat-cal-events-output",
        "stat-cal-snippet-tabs",
        "stat-cal-snippets-output",
        "stat-cal-tab-ics",
        "stat-cal-tab-cli",
        "stat-cal-tab-rest",
        "stat-cal-tab-mcp",
      ]) {
        assert.ok(document.getElementById(id), `Missing statutory calendar explorer element #${id}`);
      }

      // 1. 2026 Corporate Quarterly: Apr 30 Q1 VAT/PIT rolls over past Reunification/Labor Day/weekend -> 2026-05-04
      const s2026Q = portal.generatePortalStatutorySchedule({
        year: 2026,
        entityOption: "corp_quarterly",
        fyeMonth: 12,
      });
      const q1Vat2026 = s2026Q.events.find((e) => e.id === "vn-tax-quarterly-vat-pit-2026-q1");
      assert.ok(q1Vat2026, "Missing 2026 Q1 VAT/PIT event");
      assert.equal(q1Vat2026.nominal_date, "2026-04-30");
      assert.equal(q1Vat2026.effective_due_date, "2026-05-04");
      assert.equal(q1Vat2026.rollover_applied, true);
      assert.equal(q1Vat2026.rollover_legal_basis, "vn/tt/2021/80-tt-btc/art-86");
      // Tax Administration Law 38/2019 -> 108/2025/QH15 & Decree 126/2020, 91/2022 -> 252/2026/NĐ-CP cutover on 2026-07-01
      const q2Vat2026 = s2026Q.events.find((e) => e.id === "vn-tax-quarterly-vat-pit-2026-q2");
      assert.ok(q2Vat2026.legal_basis.includes("vn/luat/2025/108-2025-qh15"));
      assert.ok(q2Vat2026.legal_basis.includes("vn/nd/2026/252-nd-cp"));
      assert.ok(q2Vat2026.legal_basis.includes("vn/nd/2026/252-nd-cp/art-10"));
      assert.ok(q2Vat2026.legal_basis.includes("vn/nd/2026/252-nd-cp/art-74/cl-3/pt-a"));
      assert.ok(q2Vat2026.legal_basis.includes("vn/nd/2026/252-nd-cp/art-74/cl-3/pt-b"));
      assert.equal(q2Vat2026.legal_basis.includes("vn/nd/2020/126-nd-cp"), false);
      assert.equal(q2Vat2026.description_en.includes("126/2020"), false);
      assert.equal(q2Vat2026.description_vi.includes("126/2020"), false);
      assert.ok(q1Vat2026.legal_basis.includes("vn/luat/2019/38-2019-qh14/art-44"));
      assert.ok(q1Vat2026.legal_basis.includes("vn/nd/2020/126-nd-cp"));
      assert.equal(q1Vat2026.legal_basis.includes("vn/nd/2026/252-nd-cp"), false);

      // Quarterly provisional CIT cutover: pre-2026-07-01 keeps 30th + 126/2020 & 91/2022; on/after 2026-07-01 uses last day of 1st month of following quarter (Art. 24(2) Decree 252/2026/NĐ-CP)
      const provQ4_2025 = s2026Q.events.find((e) => e.id === "vn-tax-provisional-cit-2025-q4");
      const provQ1_2026 = s2026Q.events.find((e) => e.id === "vn-tax-provisional-cit-2026-q1");
      const provQ2_2026 = s2026Q.events.find((e) => e.id === "vn-tax-provisional-cit-2026-q2");
      const provQ3_2026 = s2026Q.events.find((e) => e.id === "vn-tax-provisional-cit-2026-q3");
      assert.equal(provQ4_2025.nominal_date, "2026-01-30");
      assert.ok(provQ4_2025.legal_basis.includes("vn/nd/2020/126-nd-cp"));
      assert.ok(provQ4_2025.legal_basis.includes("vn/nd/2022/91-nd-cp"));
      assert.equal(provQ1_2026.nominal_date, "2026-04-30");
      assert.equal(provQ1_2026.effective_due_date, "2026-05-04");
      assert.ok(provQ1_2026.legal_basis.includes("vn/nd/2022/91-nd-cp"));
      assert.equal(provQ2_2026.nominal_date, "2026-07-31");
      assert.equal(provQ2_2026.effective_due_date, "2026-07-31");
      assert.ok(provQ2_2026.legal_basis.includes("vn/luat/2025/108-2025-qh15"));
      assert.ok(provQ2_2026.legal_basis.includes("vn/nd/2026/252-nd-cp/art-24/cl-2"));
      assert.ok(provQ2_2026.legal_basis.includes("vn/nd/2026/252-nd-cp/art-24/cl-3/pt-a"));
      assert.equal(provQ2_2026.legal_basis.includes("vn/nd/2020/126-nd-cp"), false);
      assert.equal(provQ2_2026.legal_basis.includes("vn/nd/2022/91-nd-cp"), false);
      assert.equal(provQ3_2026.nominal_date, "2026-10-31");
      assert.equal(provQ3_2026.effective_due_date, "2026-11-02");
      assert.equal(provQ3_2026.rollover_applied, true);

      // 2027 full-year schedule: Q4/2026 provisional CIT due 2027-01-31 -> rolls over to 2027-02-01; zero 126/2020 or 91/2022 on/after 2026-07-01
      const s2027Q = portal.generatePortalStatutorySchedule({
        year: 2027,
        entityOption: "corp_quarterly",
        fyeMonth: 12,
      });
      const provQ4_2026 = s2027Q.events.find((e) => e.id === "vn-tax-provisional-cit-2026-q4");
      assert.equal(provQ4_2026.nominal_date, "2027-01-31");
      assert.equal(provQ4_2026.effective_due_date, "2027-02-01");
      assert.equal(provQ4_2026.rollover_applied, true);
      assert.ok(provQ4_2026.legal_basis.includes("vn/nd/2026/252-nd-cp/art-24/cl-2"));
      const s2026M = portal.generatePortalStatutorySchedule({
        year: 2026,
        entityOption: "corp_monthly",
        fyeMonth: 12,
      });
      for (const sched of [s2026Q, s2026M, s2027Q]) {
        for (const ev of sched.events) {
          if ((ev.group === "tax" || ev.group === "annual") && ev.nominal_date >= "2026-07-01" && ev.category !== "financial_statements") {
            assert.equal(ev.legal_basis.includes("vn/nd/2020/126-nd-cp"), false, `${ev.id} must not cite 126/2020 on/after 2026-07-01`);
            assert.equal(ev.legal_basis.includes("vn/nd/2022/91-nd-cp"), false, `${ev.id} must not cite 91/2022 on/after 2026-07-01`);
            assert.equal(ev.description_en.includes("126/2020"), false, `${ev.id} EN desc must not cite 126/2020 on/after 2026-07-01`);
            assert.equal(ev.description_en.includes("91/2022"), false, `${ev.id} EN desc must not cite 91/2022 on/after 2026-07-01`);
            assert.equal(ev.description_vi.includes("126/2020"), false, `${ev.id} VI desc must not cite 126/2020 on/after 2026-07-01`);
            assert.equal(ev.description_vi.includes("91/2022"), false, `${ev.id} VI desc must not cite 91/2022 on/after 2026-07-01`);
            assert.ok(ev.legal_basis.includes("vn/luat/2025/108-2025-qh15"), `${ev.id} must cite Law 108/2025/QH15`);
            assert.ok(ev.legal_basis.includes("vn/nd/2026/252-nd-cp"), `${ev.id} must cite Decree 252/2026/NĐ-CP`);
          }
        }
      }

      // 2026-07-01 statutory cutovers present (including Decree 252/2026/NĐ-CP milestone)
      assert.ok(s2026Q.events.some((e) => e.id === "transition-2026-07-01-law-108-2025-tax-administration"));
      assert.ok(s2026Q.events.some((e) => e.id === "transition-2026-07-01-decree-252-2026-tax-administration"));
      assert.ok(s2026Q.events.some((e) => e.id === "transition-2026-07-01-decree-254-2026-einvoice-cutover"));
      assert.equal(s2026Q.summary.bhxh_events, 12);

      // 2. 2025 Corporate Monthly: BHXH Art. 34(4) transition (< 2025-07-01 same month, >= 2025-07-01 following month) + 2025-07-01 cutovers
      const s2025M = portal.generatePortalStatutorySchedule({
        year: 2025,
        entityOption: "corp_monthly",
        fyeMonth: 12,
      });
      assert.equal(s2025M.summary.bhxh_events, 11, "2025 BHXH transition has 11 due dates (July skipped as June due Jun 30, July due Aug 29)");
      const bhxhJun2025 = s2025M.events.find((e) => e.id === "vn-bhxh-monthly-contribution-2025-06-due-2025-06");
      const bhxhJul2025 = s2025M.events.find((e) => e.id === "vn-bhxh-monthly-contribution-2025-07-due-2025-08");
      assert.ok(bhxhJun2025 && bhxhJun2025.effective_due_date === "2025-06-30");
      assert.equal(bhxhJun2025.bhxh_regime, "58/2014/QH13");
      assert.ok(bhxhJul2025 && bhxhJul2025.effective_due_date === "2025-08-29");
      assert.equal(bhxhJul2025.bhxh_regime, "41/2024/QH15 Art. 34(4)");
      assert.ok(bhxhJul2025.legal_basis.includes("vn/luat/2024/41-2024-qh15/art-34/cl-4"));
      assert.ok(s2025M.events.some((e) => e.id === "transition-2025-07-01-law-41-2024-bhxh"));
      assert.ok(s2025M.events.some((e) => e.id === "transition-2025-07-01-decree-168-2025-enterprise-registration"));

      // 3. Non-calendar FYE (Mar 31): CIT finalization Jun 30 vs strictly 90-day Audited FS Jun 29 (Law 88/2015 Art. 29(3))
      const sFyeMar = portal.generatePortalStatutorySchedule({
        year: 2026,
        entityOption: "corp_quarterly",
        fyeMonth: 3,
      });
      const citMar = sFyeMar.events.find((e) => e.category === "tax_annual_cit");
      const fsMar = sFyeMar.events.find((e) => e.category === "financial_statements");
      const pitMar = sFyeMar.events.find((e) => e.category === "tax_annual_pit");
      assert.equal(citMar.nominal_date, "2026-06-30");
      assert.equal(fsMar.nominal_date, "2026-06-29");
      assert.ok(fsMar.legal_basis.includes("vn/luat/2015/88-2015-qh13/art-29/cl-3"));
      assert.equal(pitMar.nominal_date, "2026-03-31", "PIT finalization must stay calendar-year anchored (Mar 31)");

      // P2 #2: Every legal_basis URI across schedules must be a valid Canonical ELI/AKN URI (zero # fragments)
      for (const sched of [s2026Q, s2026M, s2027Q, s2025M, sFyeMar]) {
        for (const ev of sched.events) {
          for (const uri of ev.legal_basis || []) {
            assert.equal(uri.includes("#"), false, `Event ${ev.id} emitted # fragment URI: ${uri}`);
            const parsed = portal.parseAndValidateCanonicalUri(uri);
            assert.equal(
              parsed.valid,
              true,
              `Event ${ev.id} emitted invalid Canonical ELI/AKN URI "${uri}": ${JSON.stringify(parsed.errors)}`
            );
          }
          if (ev.rollover_legal_basis) {
            assert.equal(portal.parseAndValidateCanonicalUri(ev.rollover_legal_basis).valid, true);
          }
        }
      }

      // 4. HKD 2026 (Law 108/2025 active from 2026-01-01) & Individual PIT (Apr 30 -> May 4, zero BHXH/CIT)
      const sHkd = portal.generatePortalStatutorySchedule({
        year: 2026,
        entityOption: "hkd_quarterly",
        fyeMonth: 12,
      });
      const hkdQ4 = sHkd.events.find((e) => e.id === "vn-tax-quarterly-vat-pit-2025-q4");
      assert.ok(hkdQ4.legal_basis.includes("vn/luat/2025/108-2025-qh15"));
      assert.equal(sHkd.events.some((e) => e.category === "tax_provisional_cit"), false);

      const sInd = portal.generatePortalStatutorySchedule({
        year: 2026,
        entityOption: "individual",
        fyeMonth: 12,
      });
      const indPit = sInd.events.find((e) => e.category === "tax_annual_pit");
      assert.equal(indPit.nominal_date, "2026-04-30");
      assert.equal(indPit.effective_due_date, "2026-05-04");
      assert.equal(sInd.summary.bhxh_events, 0);

      // 5. RFC 5545 .ics serializer: strict CRLF, <= 75 UTF-8 octets per physical line, UTF-8 diacritics & FYE-scoped UIDs (P2 #3)
      const icsBundle = portal.serializePortalScheduleToIcs(s2026Q);
      const icsBundleFyeMar = portal.serializePortalScheduleToIcs(sFyeMar);
      assert.ok(icsBundle.icsText.startsWith("BEGIN:VCALENDAR\r\n"));
      assert.ok(icsBundle.icsText.endsWith("END:VCALENDAR\r\n"));
      assert.equal(icsBundle.icsText.replace(/\r\n/g, "").includes("\n"), false, ".ics must use strict CRLF only");
      assert.ok(icsBundle.maxLineOctets <= 75, `Expected max line <= 75 octets, got ${icsBundle.maxLineOctets}`);
      for (const line of icsBundle.icsText.split("\r\n")) {
        assert.ok(Buffer.byteLength(line, "utf8") <= 75, `Line exceeded 75 UTF-8 octets: ${line}`);
      }
      const unfolded = icsBundle.icsText.replace(/\r\n[ \t]/g, "");
      const unfoldedFyeMar = icsBundleFyeMar.icsText.replace(/\r\n[ \t]/g, "");
      assert.ok(unfolded.includes("BEGIN:VTIMEZONE"));
      assert.ok(unfolded.includes("TZID:Asia/Ho_Chi_Minh"));
      assert.ok(unfolded.includes("BEGIN:VEVENT"));
      assert.ok(unfolded.includes("BEGIN:VALARM"));
      assert.ok(unfolded.includes("Quyết toán thuế"));
      assert.ok(unfolded.includes("Not legal advice\\, not tax advice\\, and not professional advice"));
      assert.ok(unfolded.includes("Không phải tư vấn pháp lý\\, không phải tư vấn thuế"));
      // P2 #3: UIDs carry FYE month suffix (-fye12@luat.app vs -fye03@luat.app) and never collide across FYEs
      const uidsFye12 = [...unfolded.matchAll(/^UID:(.+)$/gm)].map((m) => m[1]);
      const uidsFye03 = [...unfoldedFyeMar.matchAll(/^UID:(.+)$/gm)].map((m) => m[1]);
      assert.ok(uidsFye12.length > 0 && uidsFye12.every((u) => u.endsWith("-fye12@luat.app")));
      assert.ok(uidsFye03.length > 0 && uidsFye03.every((u) => u.endsWith("-fye03@luat.app")));
      const fye12Set = new Set(uidsFye12);
      for (const u of uidsFye03) {
        assert.equal(fye12Set.has(u), false, `FYE03 UID collided with FYE12 UID: ${u}`);
      }

      // 6. DOM interactions: presets, category filter, keyboard-accessible events list (P2 #4), WAI-ARIA tabs, Beta switch, exact CRLF copy (P2 #1), dynamic i18n copy timer (P2 #5), real Blob download (P2 #6)
      const summaryOut = document.getElementById("stat-cal-summary-output");
      const eventsOut = document.getElementById("stat-cal-events-output");
      const snippetsOut = document.getElementById("stat-cal-snippets-output");
      const fyeSelect = document.getElementById("stat-cal-fye-select");

      // P2 #4: .stat-cal-events-list is keyboard-accessible with tabindex="0", role="region", and localized aria-label
      const eventsListVi = eventsOut.querySelector(".stat-cal-events-list");
      assert.ok(eventsListVi, "Missing .stat-cal-events-list");
      assert.equal(eventsListVi.getAttribute("tabindex"), "0");
      assert.equal(eventsListVi.getAttribute("role"), "region");
      assert.ok(eventsListVi.getAttribute("aria-label")?.includes("mốc nghĩa vụ"));

      document.querySelector('.stat-cal-preset-btn[data-stat-cal-preset="fdi_2026_fye_mar"]').click();
      assert.equal(fyeSelect.value, "3");
      assert.equal(fyeSelect.disabled, false);
      assert.ok(eventsOut.textContent.includes("2026-06-29"));
      assert.ok(eventsOut.textContent.includes("2026-06-30"));

      document.querySelector('.stat-cal-preset-btn[data-stat-cal-preset="individual_2026_pit"]').click();
      assert.equal(fyeSelect.disabled, true);
      assert.ok(eventsOut.textContent.includes("2026-04-30 → 2026-05-04"));

      document.querySelector('.stat-cal-preset-btn[data-stat-cal-preset="sme_2026_quarterly"]').click();
      document.querySelector('.stat-cal-cat-btn[data-stat-cal-cat="rollover"]').click();
      assert.ok(eventsOut.textContent.includes("2026-04-30 → 2026-05-04"));

      // P2 #1: Preview copy button preserves exact serialized CRLF .ics bytes (including trailing \r\n)
      document.getElementById("stat-cal-tab-ics").click();
      const previewCopyBtn = snippetsOut.querySelector(".copy-button");
      const previewCodeEl = document.getElementById("stat-cal-snippet-code-ics");
      assert.ok(previewCopyBtn && previewCodeEl, "Missing .ics preview copy button or code element");
      document.dispatchEvent({
        type: "command",
        command: "--copy",
        source: previewCopyBtn,
        target: previewCodeEl,
      });
      await Promise.resolve();
      assert.equal(
        clipboardWrites[clipboardWrites.length - 1],
        icsBundle.icsText,
        "Preview copy button must preserve exact serialized CRLF .ics bytes including trailing CRLF"
      );

      for (const [tabKey, expectedSub] of [
        ["ics", "BEGIN:VCALENDAR"],
        ["cli", "--tax-method 'deduction'"],
        ["rest", "https://api.dos.ai/v1/law/compliance/obligations"],
        ["mcp", '"name":"get_recent_changes"'],
      ]) {
        const tabBtn = document.getElementById(`stat-cal-tab-${tabKey}`);
        assert.equal(tabBtn.getAttribute("aria-controls"), "stat-cal-snippets-output");
        tabBtn.click();
        assert.equal(tabBtn.getAttribute("aria-selected"), "true");
        assert.equal(snippetsOut.getAttribute("aria-labelledby"), `stat-cal-tab-${tabKey}`);
        assert.ok(snippetsOut.textContent.includes(expectedSub));
        assert.equal(/dos_sk_[A-Za-z0-9]{20,}/.test(snippetsOut.textContent), false);
        assert.equal(snippetsOut.textContent.includes('"tenant_org_id"'), false);
        assert.equal(snippetsOut.textContent.includes('"social-insurance"'), false);
      }

      // Verify live CLI --tax-method parity, prior-year since_date lookback, canonical social_insurance & both MCP calls
      const snips2026 = portal.buildStatutoryCalendarSnippets(s2026Q, { env: "prod" });
      assert.ok(snips2026.snippets.cli.includes("--tax-method 'deduction' --fye-month 12"));
      assert.ok(snips2026.snippets.rest.includes('"since_date":"2025-01-01"'));
      assert.ok(snips2026.snippets.rest.includes('"social_insurance"'));
      assert.ok(snips2026.snippets.mcp.includes('"name":"check_obligations"'));
      assert.ok(snips2026.snippets.mcp.includes('"name":"get_recent_changes"'));
      assert.ok(snips2026.snippets.mcp.includes('"since_date":"2025-01-01"'));

      const envSelect = document.getElementById("stat-cal-env-select");
      envSelect.value = "beta";
      envSelect.dispatchEvent({ type: "change", target: envSelect });
      document.getElementById("stat-cal-tab-rest").click();
      assert.ok(snippetsOut.textContent.includes("https://beta-api.dos.ai/v1/law/compliance/obligations"));

      // P2 #6: Real .ics Blob + URL.createObjectURL + anchor download click + URL.revokeObjectURL end-to-end
      document.getElementById("stat-cal-download-ics-btn").click();
      assert.equal(createdBlobs.length, 1, "Expected real Blob creation on .ics download");
      assert.equal(createdBlobs[0].type, "text/calendar;charset=utf-8");
      assert.equal(createdBlobs[0].text, icsBundle.icsText, "Downloaded Blob must match exact serialized CRLF .ics");
      assert.equal(createdObjectUrls.length, 1);
      assert.equal(clickedAnchors.length, 1);
      assert.equal(clickedAnchors[0].href, createdObjectUrls[0].url);
      assert.equal(clickedAnchors[0].download, icsBundle.fileName);
      assert.ok(document.getElementById("stat-cal-status-announcer").textContent.includes(".ics"));
      // Flush 1000ms revokeObjectURL timer
      for (const timer of scheduledTimers.filter((t) => !t.cleared && t.delay === 1000)) {
        timer.fn();
      }
      assert.deepEqual(revokedObjectUrls, [createdObjectUrls[0].url]);

      // P2 #5: Switching VI -> EN within the 1.8s copy-button feedback window resolves label dynamically in EN
      const copyIcsBtn = document.getElementById("stat-cal-copy-ics-btn");
      copyIcsBtn.click();
      await new Promise((r) => setImmediate(r));
      assert.equal(copyIcsBtn.textContent, portal.I18N.vi.statCalCopiedIcs);
      const copyResetTimer = scheduledTimers.find((t) => !t.cleared && t.delay === 1800);
      assert.ok(copyResetTimer, "Expected 1800ms copy reset timer");

      // Verify VI disclaimers before switching to EN
      const disclaimerEl = document.getElementById("stat-cal-disclaimer");
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn thuế"));
      assert.ok(disclaimerEl.textContent.includes("không thay thế tư vấn chuyên môn"));

      portal.setLanguage("en", false);
      copyResetTimer.fn();
      assert.equal(
        copyIcsBtn.textContent,
        portal.I18N.en.statCalCopyIcsBtn,
        "Copy button label must resolve dynamically to English when language switches within 1.8s"
      );

      // Verify localized EN aria-label on .stat-cal-events-list (P2 #4)
      const eventsListEn = eventsOut.querySelector(".stat-cal-events-list");
      assert.equal(eventsListEn.getAttribute("tabindex"), "0");
      assert.equal(eventsListEn.getAttribute("role"), "region");
      assert.ok(eventsListEn.getAttribute("aria-label")?.includes("statutory legal, tax, and BHXH"));

      assert.ok(disclaimerEl.textContent.includes("Not legal advice"));
      assert.ok(disclaimerEl.textContent.includes("not tax advice"));
      assert.ok(disclaimerEl.textContent.includes("not professional advice"));
      assert.ok(summaryOut.textContent.includes("108/2025/QH15"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });

  it("renders Interactive Vietnam Vertical Compliance Playground (#vn-industry-compliance-playground) across all 4 industry domains (Real Estate 31/2024 & 29/2023, FinTech & AML 14/2022 & 2345/QĐ-NHNN, Healthcare/Cosmetics/Supplements, E-Commerce 117/2025/NĐ-CP) with WAI-ARIA tabs, validated Canonical URIs, CLI/REST/MCP snippets, responsive grids, zero network/innerHTML & EN/VI disclaimers", () => {
    const tempOut = mkdtempSync(join(tmpdir(), "dos-luat-explorer-vn-ind-"));
    try {
      buildDocsSite({ outDir: tempOut, writeLlmsToSrc: false });
      const html = readFileSync(join(tempOut, "index.html"), "utf8");
      const appJs = readFileSync(join(REPO_ROOT, "site/app.js"), "utf8");
      const css = readFileSync(join(REPO_ROOT, "site/styles.css"), "utf8");

      assert.ok(
        css.includes(".vn-ind-controls-grid") &&
          css.includes("minmax(min(100%, 13.5rem), 1fr)") &&
          css.includes(".vn-ind-metrics-grid") &&
          css.includes("minmax(min(100%, 8.5rem), 1fr)") &&
          /\[hidden\]\s*\{\s*display:\s*none\s*!important;/.test(css),
        "site/styles.css must use responsive minmax(min(100%, ...), 1fr) grids and [hidden] { display: none !important; }"
      );

      const { document, portal } = bootPortalInVm(html, appJs);

      for (const id of [
        "vn-industry-compliance-playground",
        "vn-ind-heading",
        "vn-ind-disclaimer",
        "vn-ind-domain-tabs",
        "vn-ind-tab-real_estate",
        "vn-ind-tab-fintech_aml",
        "vn-ind-tab-healthcare",
        "vn-ind-tab-ecommerce_tax",
        "vn-ind-domain-panel",
        "vn-ind-form",
        "vn-ind-env-select",
        "vn-ind-status-announcer",
        "vn-ind-result-output",
        "vn-ind-citations-output",
        "vn-ind-snippet-tabs",
        "vn-ind-snippet-tab-cli",
        "vn-ind-snippet-tab-rest",
        "vn-ind-snippet-tab-mcp",
        "vn-ind-snippets-output",
      ]) {
        assert.ok(document.getElementById(id), `Missing #vn-industry-compliance-playground element #${id}`);
      }

      // 1. Domain 1: Real Estate (31/2024/QH15 & 29/2023/QH15)
      const reAllow = portal.evaluateRealEstateCompliance({
        contractDate: "2026-06-15",
        developerType: "domestic",
        contractValueVnd: 5_000_000_000,
        depositPct: 5,
        initialPct: 30,
        preHandoverPct: 70,
        preCertPct: 95,
        paymentMethod: "bank_transfer",
      });
      assert.equal(reAllow.gate, "ALLOW");
      assert.equal(reAllow.is_post_triple_law_cutover, true);
      assert.equal(reAllow.pre_handover_cap_pct, 70);

      const reFdiHold = portal.evaluateRealEstateCompliance({
        contractDate: "2026-06-15",
        developerType: "fdi",
        contractValueVnd: 8_000_000_000,
        depositPct: 10,
        initialPct: 35,
        preHandoverPct: 65,
        preCertPct: 98,
        paymentMethod: "cash",
      });
      assert.equal(reFdiHold.gate, "HOLD");
      assert.equal(reFdiHold.pre_handover_cap_pct, 50);
      assert.equal(reFdiHold.checks.find((c) => c.id === "deposit_cap").status, "HOLD");
      assert.equal(reFdiHold.checks.find((c) => c.id === "initial_installment").status, "HOLD");
      assert.equal(reFdiHold.checks.find((c) => c.id === "pre_handover_cap").status, "HOLD");
      assert.equal(reFdiHold.checks.find((c) => c.id === "pre_pink_book_cap").status, "HOLD");
      assert.equal(reFdiHold.checks.find((c) => c.id === "non_cash_enterprise_gate").status, "HOLD");

      const rePreCutover = portal.evaluateRealEstateCompliance({
        contractDate: "2024-07-01",
        developerType: "domestic",
        contractValueVnd: 4_000_000_000,
        depositPct: 10,
        initialPct: 30,
        preHandoverPct: 70,
        preCertPct: 95,
        paymentMethod: "cash",
      });
      assert.equal(rePreCutover.is_post_triple_law_cutover, false);
      assert.equal(rePreCutover.gate, "WARN", "Pre-2024-08-01 contract with 10% deposit & cash must WARN (not HOLD) for post-cutover 29/2023 rules");
      assert.equal(rePreCutover.checks.find((c) => c.id === "deposit_cap").status, "WARN");
      assert.equal(rePreCutover.checks.find((c) => c.id === "non_cash_enterprise_gate").status, "WARN");
      assert.equal(rePreCutover.as_of_date, "2024-07-01");

      // Fail-closed validation: malformed/impossible/empty dates & empty/negative numeric fields -> HOLD
      for (const badDate of ["", "abc", "2026-02-30"]) {
        const badRe = portal.evaluateRealEstateCompliance({
          contractDate: badDate,
          developerType: "domestic",
          contractValueVnd: 5_000_000_000,
          depositPct: 5,
          initialPct: 30,
          preHandoverPct: 70,
          preCertPct: 95,
          paymentMethod: "bank_transfer",
        });
        assert.equal(badRe.gate, "HOLD", `Expected fail-closed HOLD for invalid contractDate "${badDate}"`);
      }
      assert.equal(
        portal.evaluateRealEstateCompliance({
          contractDate: "2026-06-15",
          developerType: "domestic",
          contractValueVnd: 5_000_000_000,
          depositPct: "",
          initialPct: 30,
          preHandoverPct: 70,
          preCertPct: 95,
          paymentMethod: "bank_transfer",
        }).gate,
        "HOLD",
        "Cleared depositPct must fail-closed HOLD instead of coercing to 0"
      );

      // 2. Domain 2: FinTech & AML (14/2022/QH15, 11/2023/QĐ-TTg, 52/2024/NĐ-CP, 2345/QĐ-NHNN, 48/2024/QH15)
      const ftBioHold = portal.evaluateFintechAmlCompliance({
        txAmountVnd: 15_000_000,
        dailyTotalVnd: 25_000_000,
        channel: "online_transfer",
        biometric: "unverified",
        suspicious: "none",
      });
      assert.equal(ftBioHold.gate, "HOLD");
      assert.equal(ftBioHold.biometric_required, true);
      assert.equal(ftBioHold.biometric_blocked, true);

      // Exact SBV 2345 Type B vs Type C boundaries: (10M, 20M) -> Type B; (9M, 21M) -> Type C biometric required
      const ftTypeBBoundary = portal.evaluateFintechAmlCompliance({
        txAmountVnd: 10_000_000,
        dailyTotalVnd: 20_000_000,
        channel: "online_transfer",
        biometric: "unverified",
        suspicious: "none",
      });
      assert.equal(ftTypeBBoundary.biometric_required, false);
      assert.equal(ftTypeBBoundary.gate, "ALLOW");

      const ftDailyTypeC = portal.evaluateFintechAmlCompliance({
        txAmountVnd: 9_000_000,
        dailyTotalVnd: 21_000_000,
        channel: "online_transfer",
        biometric: "unverified",
        suspicious: "none",
      });
      assert.equal(ftDailyTypeC.biometric_required, true);
      assert.equal(ftDailyTypeC.gate, "HOLD");

      assert.equal(
        portal.evaluateFintechAmlCompliance({
          txAmountVnd: "",
          dailyTotalVnd: 10_000_000,
          channel: "online_transfer",
          biometric: "verified",
          suspicious: "none",
        }).gate,
        "HOLD",
        "Cleared txAmountVnd must fail-closed HOLD"
      );

      const ftAmlWarn = portal.evaluateFintechAmlCompliance({
        txAmountVnd: 400_000_000,
        dailyTotalVnd: 400_000_000,
        channel: "online_transfer",
        biometric: "verified",
        suspicious: "none",
      });
      assert.equal(ftAmlWarn.gate, "WARN");
      assert.equal(ftAmlWarn.aml_large_tx_triggered, true);
      assert.equal(ftAmlWarn.metrics[0].value, "≥ 400M EDD WATCH");

      // Circular 27/2025/TT-NHNN (eff. 2025-11-01, superseding 09/2023/TT-NHNN) EFT thresholds: cross-border >= USD 1,000 (~25M VND) & domestic >= 500M VND
      const ftCrossBorderWarn = portal.evaluateFintechAmlCompliance({
        txAmountVnd: 30_000_000,
        dailyTotalVnd: 30_000_000,
        channel: "cross_border",
        biometric: "verified",
        suspicious: "none",
      });
      assert.equal(ftCrossBorderWarn.gate, "WARN");
      assert.equal(ftCrossBorderWarn.cross_border_eft_triggered, true);
      assert.equal(ftCrossBorderWarn.checks.find((c) => c.id === "aml_400m_str").uri, "vn/tt/2025/27-tt-nhnn");
      assert.ok(ftCrossBorderWarn.summary_en.includes("USD 1,000") && ftCrossBorderWarn.summary_en.includes("27/2025/TT-NHNN"));
      assert.equal(ftCrossBorderWarn.summary_en.includes("400,000,000"), false);
      assert.ok(ftCrossBorderWarn.summary_vi.includes("1.000 USD") && ftCrossBorderWarn.summary_vi.includes("27/2025/TT-NHNN"));

      const ftDomesticEftWarn = portal.evaluateFintechAmlCompliance({
        txAmountVnd: 500_000_000,
        dailyTotalVnd: 500_000_000,
        channel: "online_transfer",
        biometric: "verified",
        suspicious: "none",
      });
      assert.equal(ftDomesticEftWarn.gate, "WARN");
      assert.equal(ftDomesticEftWarn.domestic_eft_triggered, true);
      assert.equal(ftDomesticEftWarn.checks.find((c) => c.id === "aml_400m_str").uri, "vn/tt/2025/27-tt-nhnn");

      // EFT reporting threshold is per transfer: 10M single transfer with 600M daily total does NOT trigger per-tx 500M EFT
      const ftLowTxHighDaily = portal.evaluateFintechAmlCompliance({
        txAmountVnd: 10_000_000,
        dailyTotalVnd: 600_000_000,
        channel: "online_transfer",
        biometric: "verified",
        suspicious: "none",
      });
      assert.equal(ftLowTxHighDaily.domestic_eft_triggered, false);

      const ftCashHold = portal.evaluateFintechAmlCompliance({
        txAmountVnd: 3_000_000,
        dailyTotalVnd: 5_000_000,
        channel: "cash",
        biometric: "unverified",
        suspicious: "none",
      });
      assert.equal(ftCashHold.gate, "HOLD");
      assert.equal(ftCashHold.vat_cashless_breach, true);
      const vatCheck = ftCashHold.checks.find((c) => c.id === "vat_5m_cashless");
      assert.ok(vatCheck.detail_en.includes("5,000,000 VND") && vatCheck.detail_en.includes("same-day cash total"));
      assert.ok(vatCheck.detail_vi.includes("5,000,000 VND") && vatCheck.detail_vi.includes("trong ngày"));

      // 3. Domain 3: Healthcare, Cosmetics & Supplements (06/2011/TT-BYT, 15/2018/NĐ-CP, 98/2021/NĐ-CP, 16/2012/QH13)
      for (const catKey of ["cosmetics", "health_supplement", "ordinary_food", "medical_device_ab", "medical_device_cd"]) {
        const res = portal.evaluateHealthcareCompliance({
          category: catKey,
          adCopy:
            "Hỗ trợ chăm sóc hàng ngày. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
        });
        assert.equal(res.gate, "ALLOW", `Expected ALLOW for clean ${catKey}`);
      }
      // Comma-form VI disclaimer, negated non-treatment copy (incl. chẩn đoán & Oxford comma), ordinary food "treat"/"giá trị cảm quan"/"giá trị hoàn hảo"/"dry-cured ham" must ALLOW
      for (const [cat, validCopy] of [
        ["health_supplement", "Hỗ trợ tiêu hóa. Thực phẩm này không phải là thuốc, không có tác dụng thay thế thuốc chữa bệnh."],
        ["health_supplement", "Sản phẩm không dùng để chẩn đoán, điều trị bệnh. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh."],
        ["health_supplement", "Sản phẩm không thay thế thuốc chữa bệnh. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh."],
        ["health_supplement", "Not intended to diagnose, treat, or cure any disease. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh."],
        ["ordinary_food", "A crunchy treat for the whole family, rich in giá trị dinh dưỡng, giá trị cảm quan và giá trị hoàn hảo. Dry-cured ham."],
        ["cosmetics", "Sản phẩm này không phải là thuốc chữa bệnh."],
      ]) {
        const res = portal.evaluateHealthcareCompliance({ category: cat, adCopy: validCopy });
        assert.equal(res.gate, "ALLOW", `Valid copy must ALLOW (${cat}): ${validCopy}`);
        assert.equal(res.matched_claims.length, 0);
      }
      // English-only TPBVSK disclaimer (no prohibited claims) returns WARN requiring Vietnamese Art. 27 wording (not HOLD, not ALLOW)
      for (const enOnlyCopy of [
        "Daily immune support. Not a medicine / not intended to replace medicine.",
        "Daily immune support. Not a medicine and does not replace medicine.",
        "This product is not a medicine. It does not replace medicine.",
      ]) {
        const res = portal.evaluateHealthcareCompliance({ category: "health_supplement", adCopy: enOnlyCopy });
        assert.equal(res.gate, "WARN", `English-only TPBVSK disclaimer must WARN: ${enOnlyCopy}`);
        assert.equal(res.matched_claims.length, 0);
        assert.ok(res.summary_en.includes("Vietnamese wording") && res.summary_vi.includes("tiếng Việt"));
      }
      // Regression: bypass attempts, common VI/EN curative phrasings, thay thế thuốc huyết áp & NFD decomposed Vietnamese must HOLD
      for (const bypassCopy of [
        "This product is not a medicine, it cures cancer, and does not replace medicine.",
        "Viên uống thay thế thuốc chữa bệnh tiểu đường! Lưu ý không có tác dụng phụ.",
        "Viên uống thay thế thuốc huyết áp. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
        "Viên uống cam kết khỏi bệnh 100%. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
        "Sản phẩm bác sỹ khuyên dùng. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
        "Not a medicine, replaces medicine.",
        "Viên uống chữa bệnh tiểu đường. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
        "Viên uống chữa tiểu đường. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
        "Kem trị mụn và chữa viêm khớp, chữa lành nhanh chóng. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
        "Cures diabetes. Not a medicine and does not replace medicine.",
        "Does not treat, cures diabetes. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
        "Doctor-recommended formula. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
        "Treatment for diabetes and curing diabetes. Not a medicine and does not replace medicine.",
        "Hỗ trợ " + "chữa khỏi".normalize("NFD") + " viêm da. Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh.",
      ]) {
        const res = portal.evaluateHealthcareCompliance({ category: "health_supplement", adCopy: bypassCopy });
        assert.equal(res.gate, "HOLD", `Bypass/curative/NFD copy must HOLD: ${bypassCopy}`);
      }

      // Category-specific healthcare snippets follow selected category
      const medCdEval = portal.evaluateHealthcareCompliance({
        category: "medical_device_cd",
        adCopy: "Thiết bị chẩn đoán hình ảnh hỗ trợ điều trị lâm sàng đạt ISO 13485.",
      });
      assert.equal(medCdEval.gate, "ALLOW");
      const medCdSnips = portal.buildVnIndustrySnippets("healthcare", medCdEval, { env: "prod" });
      assert.ok(medCdSnips.snippets.mcp.includes("loại C D"));
      assert.ok(medCdSnips.snippets.rest.includes("98/2021/NĐ-CP"));

      const hcBreach = portal.evaluateHealthcareCompliance({
        category: "health_supplement",
        adCopy: "Đặc trị chữa khỏi ung thư và cam kết khỏi 100%, bác sĩ khuyên dùng.",
      });
      assert.equal(hcBreach.gate, "HOLD");
      assert.ok(hcBreach.matched_claims.length >= 3);
      assert.equal(hcBreach.missing_mandatory_disclaimer, true);

      // 4. Domain 4: E-Commerce Platform Tax (117/2025/NĐ-CP effective 2025-07-01)
      const ecGoodsRes = portal.evaluateEcommerceTaxCompliance({
        category: "goods",
        residency: "resident",
        revenueVnd: 100_000_000,
        paymentEnabled: "yes",
        txDate: "2026-06-15",
      });
      assert.equal(ecGoodsRes.gate, "ALLOW");
      assert.equal(ecGoodsRes.vat_withheld_vnd, 1_000_000);
      assert.equal(ecGoodsRes.pit_withheld_vnd, 500_000);
      assert.equal(ecGoodsRes.total_withheld_vnd, 1_500_000);
      assert.equal(ecGoodsRes.net_seller_payout_vnd, 98_500_000);

      const ecGoodsNonRes = portal.evaluateEcommerceTaxCompliance({
        category: "goods",
        residency: "non_resident",
        revenueVnd: 100_000_000,
        paymentEnabled: "yes",
        txDate: "2026-06-15",
      });
      assert.equal(ecGoodsNonRes.vat_withheld_vnd, 1_000_000);
      assert.equal(ecGoodsNonRes.pit_withheld_vnd, 1_000_000);
      assert.equal(ecGoodsNonRes.net_seller_payout_vnd, 98_000_000);

      const ecSvcRes = portal.evaluateEcommerceTaxCompliance({
        category: "services",
        residency: "resident",
        revenueVnd: 100_000_000,
        paymentEnabled: "yes",
        txDate: "2026-06-15",
      });
      assert.equal(ecSvcRes.vat_withheld_vnd, 5_000_000);
      assert.equal(ecSvcRes.pit_withheld_vnd, 2_000_000);

      const ecSvcNonRes = portal.evaluateEcommerceTaxCompliance({
        category: "services",
        residency: "non_resident",
        revenueVnd: 200_000_000,
        paymentEnabled: "yes",
        txDate: "2026-06-15",
      });
      assert.equal(ecSvcNonRes.vat_withheld_vnd, 10_000_000);
      assert.equal(ecSvcNonRes.pit_withheld_vnd, 10_000_000);
      assert.equal(ecSvcNonRes.net_seller_payout_vnd, 180_000_000);

      const ecTransRes = portal.evaluateEcommerceTaxCompliance({
        category: "transport_or_attached_services",
        residency: "resident",
        revenueVnd: 100_000_000,
        paymentEnabled: "yes",
        txDate: "2026-06-15",
      });
      assert.equal(ecTransRes.vat_withheld_vnd, 3_000_000);
      assert.equal(ecTransRes.pit_withheld_vnd, 1_500_000);

      const ecTransNonRes = portal.evaluateEcommerceTaxCompliance({
        category: "transport_or_attached_services",
        residency: "non_resident",
        revenueVnd: 100_000_000,
        paymentEnabled: "yes",
        txDate: "2026-06-15",
      });
      assert.equal(ecTransNonRes.vat_withheld_vnd, 3_000_000);
      assert.equal(ecTransNonRes.pit_withheld_vnd, 2_000_000);

      // E-Commerce pre-cutover, non-payment platform, empty revenue & invalid date fail-closed
      const ecPreCutover = portal.evaluateEcommerceTaxCompliance({
        category: "goods",
        residency: "resident",
        revenueVnd: 100_000_000,
        paymentEnabled: "yes",
        txDate: "2025-05-15",
      });
      assert.equal(ecPreCutover.gate, "WARN");
      assert.equal(ecPreCutover.withholding_applies, false);
      assert.equal(ecPreCutover.total_withheld_vnd, 0);

      const ecNoPay = portal.evaluateEcommerceTaxCompliance({
        category: "goods",
        residency: "resident",
        revenueVnd: 100_000_000,
        paymentEnabled: "no",
        txDate: "2026-06-15",
      });
      assert.equal(ecNoPay.gate, "WARN");
      assert.equal(ecNoPay.withholding_applies, false);

      assert.equal(
        portal.evaluateEcommerceTaxCompliance({
          category: "goods",
          residency: "resident",
          revenueVnd: "",
          paymentEnabled: "yes",
          txDate: "2026-06-15",
        }).gate,
        "HOLD"
      );
      assert.equal(
        portal.evaluateEcommerceTaxCompliance({
          category: "goods",
          residency: "resident",
          revenueVnd: 100_000_000,
          paymentEnabled: "yes",
          txDate: "2026-02-30",
        }).gate,
        "HOLD"
      );

      const ecCorpPreCutover = portal.evaluateEcommerceTaxCompliance({
        category: "corporate",
        residency: "resident",
        revenueVnd: 500_000_000,
        paymentEnabled: "yes",
        txDate: "2025-05-15",
      });
      assert.equal(ecCorpPreCutover.gate, "WARN");
      assert.equal(ecCorpPreCutover.withholding_applies, false);
      assert.ok(ecCorpPreCutover.legal_basis.includes("vn/nd/2020/123-nd-cp"));
      assert.equal(ecCorpPreCutover.legal_basis.includes("vn/tt/2021/40-tt-btc"), false);
      assert.equal(ecCorpPreCutover.checks[0].id, "corporate_mst_pre_cutover");

      const ecCorp = portal.evaluateEcommerceTaxCompliance({
        category: "corporate",
        residency: "resident",
        revenueVnd: 500_000_000,
        paymentEnabled: "yes",
        txDate: "2026-07-15",
      });
      assert.equal(ecCorp.gate, "WARN");
      assert.equal(ecCorp.withholding_applies, false);
      assert.equal(ecCorp.total_withheld_vnd, 0);
      assert.equal(ecCorp.net_seller_payout_vnd, 500_000_000);
      assert.equal(ecCorp.is_post_2026_cutover, true);
      assert.equal(ecCorp.in_decree_248_transition, true);
      assert.equal(ecCorp.withholding_regime, "252/2026/NĐ-CP");
      assert.equal(ecCorp.ecommerce_governance_regime, "122/2025/QH15 & 248/2026/NĐ-CP");
      assert.ok(ecCorp.legal_basis.includes("vn/nd/2026/254-nd-cp"));
      assert.ok(ecCorp.legal_basis.includes("vn/nd/2026/252-nd-cp"));
      assert.ok(ecCorp.legal_basis.includes("vn/nd/2026/252-nd-cp/art-74/cl-3/pt-d"));
      assert.ok(ecCorp.legal_basis.includes("vn/luat/2025/122-2025-qh15"));
      assert.ok(ecCorp.legal_basis.includes("vn/nd/2026/248-nd-cp"));
      assert.ok(ecCorp.legal_basis.includes("vn/nd/2026/248-nd-cp/art-53"));
      assert.equal(ecCorp.legal_basis.includes("vn/nd/2025/117-nd-cp"), false);
      assert.equal(ecCorp.legal_basis.includes("vn/nd/2013/52-nd-cp"), false);
      assert.equal(ecCorp.legal_basis.includes("vn/nd/2021/85-nd-cp"), false);

      // Verify bounded timeline on both sides of 2026-07-01 for E-Commerce tab
      assert.equal(ecGoodsRes.is_post_2026_cutover, false);
      assert.equal(ecGoodsRes.withholding_regime, "117/2025/NĐ-CP");
      assert.equal(ecGoodsRes.ecommerce_governance_regime, "52/2013/NĐ-CP & 85/2021/NĐ-CP");
      assert.ok(ecGoodsRes.legal_basis.includes("vn/nd/2025/117-nd-cp"));
      assert.ok(ecGoodsRes.legal_basis.includes("vn/nd/2013/52-nd-cp"));
      assert.ok(ecGoodsRes.legal_basis.includes("vn/nd/2021/85-nd-cp"));
      assert.equal(ecGoodsRes.legal_basis.includes("vn/nd/2026/252-nd-cp"), false);
      assert.equal(ecGoodsRes.legal_basis.includes("vn/luat/2025/122-2025-qh15"), false);
      assert.equal(ecGoodsRes.legal_basis.includes("vn/nd/2026/248-nd-cp"), false);

      const ecPost2026Goods = portal.evaluateEcommerceTaxCompliance({
        category: "goods",
        residency: "resident",
        revenueVnd: 100_000_000,
        paymentEnabled: "yes",
        txDate: "2026-07-01",
      });
      assert.equal(ecPost2026Goods.gate, "ALLOW");
      assert.equal(ecPost2026Goods.is_post_2026_cutover, true);
      assert.equal(ecPost2026Goods.in_decree_248_transition, true);
      assert.equal(ecPost2026Goods.withholding_regime, "252/2026/NĐ-CP");
      assert.equal(ecPost2026Goods.ecommerce_governance_regime, "122/2025/QH15 & 248/2026/NĐ-CP");
      assert.equal(ecPost2026Goods.total_withheld_vnd, 1_500_000);
      assert.ok(ecPost2026Goods.legal_basis.includes("vn/nd/2026/252-nd-cp"));
      assert.ok(ecPost2026Goods.legal_basis.includes("vn/nd/2026/252-nd-cp/art-44/cl-2/pt-b"));
      assert.ok(ecPost2026Goods.legal_basis.includes("vn/nd/2026/252-nd-cp/art-74/cl-3/pt-d"));
      assert.ok(ecPost2026Goods.legal_basis.includes("vn/luat/2025/122-2025-qh15"));
      assert.ok(ecPost2026Goods.legal_basis.includes("vn/nd/2026/248-nd-cp"));
      assert.ok(ecPost2026Goods.legal_basis.includes("vn/nd/2026/248-nd-cp/art-53"));
      assert.equal(ecPost2026Goods.legal_basis.includes("vn/nd/2025/117-nd-cp"), false);
      assert.equal(ecPost2026Goods.legal_basis.includes("vn/nd/2013/52-nd-cp"), false);
      assert.equal(ecPost2026Goods.legal_basis.includes("vn/nd/2021/85-nd-cp"), false);
      assert.ok(ecPost2026Goods.cutover_note_en.includes("2027-06-30"));
      assert.ok(ecPost2026Goods.cutover_note_vi.includes("2027-06-30"));

      // Art. 44(2)(b) highest-rate fallback for unclassified goods/services + post-2027-06-30 transition end
      const ecUnclassifiedRes = portal.evaluateEcommerceTaxCompliance({
        category: "unclassified",
        residency: "resident",
        revenueVnd: 100_000_000,
        paymentEnabled: "yes",
        txDate: "2026-07-15",
      });
      assert.equal(ecUnclassifiedRes.gate, "ALLOW");
      assert.equal(ecUnclassifiedRes.vat_withheld_vnd, 5_000_000);
      assert.equal(ecUnclassifiedRes.pit_withheld_vnd, 2_000_000);
      assert.equal(ecUnclassifiedRes.total_withheld_vnd, 7_000_000);
      assert.equal(ecUnclassifiedRes.checks[0].uri, "vn/nd/2026/252-nd-cp/art-44/cl-2/pt-b");

      const ecUnclassifiedNonResPostTrans = portal.evaluateEcommerceTaxCompliance({
        category: "unclassified",
        residency: "non_resident",
        revenueVnd: 100_000_000,
        paymentEnabled: "yes",
        txDate: "2027-07-01",
      });
      assert.equal(ecUnclassifiedNonResPostTrans.vat_withheld_vnd, 5_000_000);
      assert.equal(ecUnclassifiedNonResPostTrans.pit_withheld_vnd, 5_000_000);
      assert.equal(ecUnclassifiedNonResPostTrans.in_decree_248_transition, false);

      const ecPost2026NoPay = portal.evaluateEcommerceTaxCompliance({
        category: "goods",
        residency: "resident",
        revenueVnd: 100_000_000,
        paymentEnabled: "no",
        txDate: "2026-07-15",
      });
      assert.equal(ecPost2026NoPay.gate, "WARN");
      assert.equal(ecPost2026NoPay.checks[0].uri, "vn/nd/2026/252-nd-cp/art-43");

      const ecBlankRevPost2026 = portal.evaluateEcommerceTaxCompliance({
        category: "goods",
        residency: "resident",
        revenueVnd: "",
        paymentEnabled: "yes",
        txDate: "2026-07-15",
      });
      assert.equal(ecBlankRevPost2026.gate, "HOLD");
      assert.equal(ecBlankRevPost2026.legal_basis[0], "vn/nd/2026/252-nd-cp");
      assert.equal(ecBlankRevPost2026.legal_basis.includes("vn/nd/2025/117-nd-cp"), false);

      const ecPost2026Snips = portal.buildVnIndustrySnippets("ecommerce_tax", ecPost2026Goods, { env: "prod" });
      assert.ok(ecPost2026Snips.snippets.cli.includes("252/2026/NĐ-CP"));
      assert.ok(ecPost2026Snips.snippets.cli.includes("122/2025/QH15"));
      assert.ok(ecPost2026Snips.snippets.cli.includes("248/2026/NĐ-CP"));
      assert.ok(ecPost2026Snips.snippets.rest.includes('"doc_uri_or_node_uri":"vn/nd/2026/252-nd-cp"'));

      // Verify dynamic as_of_date propagation in effectiveness snippets
      const rePreSnips = portal.buildVnIndustrySnippets("real_estate", rePreCutover, { env: "prod" });
      assert.ok(rePreSnips.snippets.rest.includes('"as_of_date":"2024-07-01"'));
      assert.ok(rePreSnips.snippets.mcp.includes('"as_of_date":"2024-07-01"'));

      // Validate EVERY Canonical ELI/AKN URI emitted across all 4 domains
      for (const res of [
        reAllow,
        reFdiHold,
        rePreCutover,
        ftBioHold,
        ftAmlWarn,
        ftCashHold,
        hcBreach,
        ecGoodsRes,
        ecCorp,
        ecPost2026Goods,
        ecUnclassifiedRes,
        ecUnclassifiedNonResPostTrans,
        ecPost2026NoPay,
      ]) {
        for (const uri of res.legal_basis) {
          assert.equal(uri.includes("#"), false, `Unexpected # fragment URI: ${uri}`);
          assert.equal(portal.parseAndValidateCanonicalUri(uri).valid, true, `Invalid Canonical URI: ${uri}`);
        }
        for (const chk of res.checks || []) {
          if (chk.uri) {
            assert.equal(portal.parseAndValidateCanonicalUri(chk.uri).valid, true, `Invalid Check Canonical URI: ${chk.uri}`);
          }
        }
      }

      // 5. DOM & WAI-ARIA tabs + keyboard nav + snippet tabs + Beta env + disclaimers (VI & EN)
      const domainPanel = document.getElementById("vn-ind-domain-panel");
      const domainTabsBar = document.getElementById("vn-ind-domain-tabs");
      const resultOut = document.getElementById("vn-ind-result-output");
      const snippetsOut = document.getElementById("vn-ind-snippets-output");

      const allDomainKeys = ["real_estate", "fintech_aml", "healthcare", "ecommerce_tax"];
      for (const domainKey of allDomainKeys) {
        const tabBtn = document.getElementById(`vn-ind-tab-${domainKey}`);
        assert.equal(tabBtn.getAttribute("aria-controls"), "vn-ind-domain-panel");
        tabBtn.click();
        assert.equal(tabBtn.getAttribute("aria-selected"), "true");
        assert.equal(domainPanel.getAttribute("aria-labelledby"), `vn-ind-tab-${domainKey}`);
        assert.equal(document.getElementById(`vn-ind-fields-${domainKey}`).hidden, false);
        for (const otherKey of allDomainKeys) {
          if (otherKey === domainKey) continue;
          const otherGroup = document.getElementById(`vn-ind-fields-${otherKey}`);
          assert.equal(otherGroup.hidden, true, `Inactive domain group #vn-ind-fields-${otherKey} must be hidden`);
          assert.equal(otherGroup.hasAttribute("hidden"), true);
        }
        assert.ok(resultOut.textContent.length > 0);
      }

      // Keyboard ArrowRight / Home navigation on #vn-ind-domain-tabs
      const tabRealEstate = document.getElementById("vn-ind-tab-real_estate");
      tabRealEstate.click();
      tabRealEstate.focus();
      domainTabsBar.dispatchEvent({ type: "keydown", key: "ArrowRight", target: tabRealEstate });
      assert.equal(document.getElementById("vn-ind-tab-fintech_aml").getAttribute("aria-selected"), "true");
      assert.equal(domainPanel.getAttribute("aria-labelledby"), "vn-ind-tab-fintech_aml");

      // Preset button DOM nodes stay intact across input + blur/change so clicks & keyboard focus are never lost
      const reTab = document.getElementById("vn-ind-tab-real_estate");
      reTab.click();
      const presetsBarEl = document.getElementById("vn-ind-presets-bar");
      const firstPresetBefore = presetsBarEl.querySelector(".vn-ind-preset-btn");
      assert.ok(firstPresetBefore, "Expected real_estate preset button");
      const depositInput = document.getElementById("vn-ind-re-deposit-pct");
      depositInput.value = "4";
      depositInput.dispatchEvent({ type: "input", target: depositInput });
      depositInput.dispatchEvent({ type: "change", target: depositInput });
      const firstPresetAfter = presetsBarEl.querySelector(".vn-ind-preset-btn");
      assert.equal(firstPresetAfter, firstPresetBefore, "Preset button node must not be detached on input/change");

      // Post-2026-07-01 unclassified preset applies Art. 44(2)(b) highest-rate fallback in DOM
      portal.applyVnIndustryPreset("ec_unclassified_2026", true);
      assert.equal(document.getElementById("vn-ind-ec-category").value, "unclassified");
      assert.ok(resultOut.textContent.includes("252/2026"));
      assert.ok(resultOut.textContent.includes("122/2025/QH15"));
      assert.ok(resultOut.textContent.includes("248/2026/NĐ-CP"));

      // Corporate MST disables residency selector & routes REST snippet to canonical POST /v1/law/risk/lookup
      portal.applyVnIndustryPreset("ec_corporate_mst", true);
      assert.equal(document.getElementById("vn-ind-ec-residency").disabled, true);

      // Snippet tabs: CLI / REST / MCP + $DOS_API_KEY hygiene + Beta toggle
      for (const [tabKey, expectedSub] of [
        ["cli", "$DOS_API_KEY"],
        ["rest", "https://api.dos.ai/v1/law/risk/lookup"],
        ["mcp", '"name":"check_business_risk"'],
      ]) {
        const tabBtn = document.getElementById(`vn-ind-snippet-tab-${tabKey}`);
        assert.equal(tabBtn.getAttribute("aria-controls"), "vn-ind-snippets-output");
        tabBtn.click();
        assert.equal(tabBtn.getAttribute("aria-selected"), "true");
        assert.equal(snippetsOut.getAttribute("aria-labelledby"), `vn-ind-snippet-tab-${tabKey}`);
        assert.ok(snippetsOut.textContent.includes(expectedSub));
        assert.equal(/dos_sk_[A-Za-z0-9]{20,}/.test(snippetsOut.textContent), false);
        assert.equal(snippetsOut.textContent.includes('"tenant_org_id"'), false);
        assert.equal(snippetsOut.querySelector("code").textContent.includes("tenant_org_id"), false);
      }

      const envSelect = document.getElementById("vn-ind-env-select");
      envSelect.value = "beta";
      envSelect.dispatchEvent({ type: "change", target: envSelect });
      document.getElementById("vn-ind-snippet-tab-rest").click();
      assert.ok(snippetsOut.textContent.includes("https://beta-api.dos.ai/v1/law/risk/lookup"));
      document.getElementById("vn-ind-snippet-tab-cli").click();
      assert.ok(snippetsOut.textContent.includes("--base-url 'https://beta-api.dos.ai/v1/law'"));

      // Verify VI & EN non-legal / non-medical / non-tax disclaimers
      const disclaimerEl = document.getElementById("vn-ind-disclaimer");
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn pháp lý"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn y tế"));
      assert.ok(disclaimerEl.textContent.includes("không phải tư vấn thuế"));

      portal.setLanguage("en", false);
      assert.ok(disclaimerEl.textContent.includes("Not legal advice"));
      assert.ok(disclaimerEl.textContent.includes("not medical advice"));
      assert.ok(disclaimerEl.textContent.includes("not tax advice"));
      assert.ok(resultOut.textContent.includes("Corporate MST"));
    } finally {
      rmSync(tempOut, { recursive: true, force: true });
    }
  });
});
