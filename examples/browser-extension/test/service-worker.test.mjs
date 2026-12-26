import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BADGE_CLEAR_ALARM,
  BADGE_COLOR,
  BADGE_TEXT,
  CONTEXT_MENU_ITEMS,
  DEFAULT_API_BASE_URL,
  MESSAGE_TYPES,
  STORAGE_KEYS,
  isAllowedApiBaseUrl,
  maskApiKey,
  redactSecrets,
  registerServiceWorker,
  sanitizeForSession,
} from "../src/service-worker.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_ROOT = path.resolve(__dirname, "..");

function createStorageArea() {
  const store = new Map();
  return {
    store,
    async get(keys) {
      if (typeof keys === "string") {
        return store.has(keys) ? { [keys]: store.get(keys) } : {};
      }
      if (Array.isArray(keys)) {
        const result = {};
        for (const k of keys) {
          if (store.has(k)) result[k] = store.get(k);
        }
        return result;
      }
      return Object.fromEntries(store.entries());
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) {
        store.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        store.delete(k);
      }
    },
  };
}

function createMockChrome() {
  const listeners = {
    onInstalled: [],
    onContextMenuClicked: [],
    onAlarm: [],
    onMessage: [],
  };

  const calls = {
    setPanelBehavior: [],
    sidePanelOpen: [],
    contextMenusRemoveAll: 0,
    contextMenusCreate: [],
    badgeColor: [],
    badgeText: [],
    alarmsCreate: [],
  };

  const local = createStorageArea();
  const session = createStorageArea();

  const chromeApi = {
    runtime: {
      id: "luat-ext-test-id",
      getURL(p = "") {
        return `chrome-extension://luat-ext-test-id/${String(p).replace(/^\/+/, "")}`;
      },
      onInstalled: {
        addListener(fn) {
          listeners.onInstalled.push(fn);
        },
      },
      onMessage: {
        addListener(fn) {
          listeners.onMessage.push(fn);
        },
      },
    },
    sidePanel: {
      async setPanelBehavior(opts) {
        calls.setPanelBehavior.push(opts);
      },
      async open(opts) {
        calls.sidePanelOpen.push(opts);
      },
    },
    contextMenus: {
      async removeAll() {
        calls.contextMenusRemoveAll += 1;
      },
      async create(opts) {
        calls.contextMenusCreate.push(opts);
        return opts.id;
      },
      onClicked: {
        addListener(fn) {
          listeners.onContextMenuClicked.push(fn);
        },
      },
    },
    action: {
      async setBadgeBackgroundColor(opts) {
        calls.badgeColor.push(opts);
      },
      async setBadgeText(opts) {
        calls.badgeText.push(opts);
      },
    },
    alarms: {
      async create(name, info) {
        calls.alarmsCreate.push({ name, info });
      },
      onAlarm: {
        addListener(fn) {
          listeners.onAlarm.push(fn);
        },
      },
    },
    storage: {
      local,
      session,
    },
  };

  return { chromeApi, listeners, calls, local, session };
}

const DEFAULT_SENDER = Object.freeze({
  id: "luat-ext-test-id",
  url: "chrome-extension://luat-ext-test-id/sidepanel/sidepanel.html",
});

function sendMockMessage(listener, message, sender = DEFAULT_SENDER) {
  return new Promise((resolve) => {
    const keepAlive = listener(message, sender, (response) => {
      resolve({ keepAlive, response });
    });
    assert.equal(keepAlive, true, "onMessage listener must synchronously return true");
  });
}

describe("manifest.json — strict Manifest V3 compliance", () => {
  const manifestPath = path.join(EXT_ROOT, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  it("declares manifest_version 3 and valid metadata", () => {
    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.name, "Luat.app — DOS Vietnamese Legal Assistant");
    assert.equal(manifest.version, "0.55.0");
    assert.equal(typeof manifest.description, "string");
    assert.ok(manifest.description.length > 20 && manifest.description.length <= 132);
  });

  it("defines action without default_popup and configures side_panel + options_page", () => {
    assert.ok(manifest.action && typeof manifest.action === "object");
    assert.equal("default_popup" in manifest.action, false);
    assert.equal(manifest.side_panel?.default_path, "sidepanel/sidepanel.html");
    assert.equal(manifest.options_page, "options/options.html");
  });

  it("uses module service_worker and zero Manifest V2 keys", () => {
    assert.deepEqual(manifest.background, {
      service_worker: "src/service-worker.mjs",
      type: "module",
    });
    for (const v2Key of ["browser_action", "page_action", "web_accessible_resources_v2"]) {
      assert.equal(v2Key in manifest, false, `Must not contain V2 key: ${v2Key}`);
    }
    assert.equal("scripts" in manifest.background, false);
  });

  it("enforces least-privilege permissions and scoped host_permissions without <all_urls>", () => {
    assert.deepEqual(manifest.permissions, [
      "contextMenus",
      "sidePanel",
      "storage",
      "alarms",
    ]);
    assert.deepEqual(manifest.host_permissions, [
      "https://api.dos.ai/*",
      "https://beta-api.dos.ai/*",
    ]);
    assert.equal(manifest.host_permissions.includes("<all_urls>"), false);
    assert.equal(manifest.permissions.includes("<all_urls>"), false);
  });

  it("references existing PNG icon files for 16, 48, and 128", () => {
    for (const size of ["16", "48", "128"]) {
      const iconRel = manifest.icons[size];
      assert.equal(iconRel, `icons/icon-${size}.png`);
      assert.equal(manifest.action.default_icon[size], iconRel);
      assert.equal(fs.existsSync(path.join(EXT_ROOT, iconRel)), true);
    }
  });
});

describe("PNG brand icons — valid PNG signature and exact IHDR dimensions", () => {
  const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  for (const size of [16, 48, 128]) {
    it(`icons/icon-${size}.png has valid PNG signature, IHDR ${size}x${size}, and IEND`, () => {
      const buf = fs.readFileSync(path.join(EXT_ROOT, `icons/icon-${size}.png`));
      assert.ok(buf.length > 33, "PNG buffer must be larger than header");
      assert.deepEqual(buf.subarray(0, 8), PNG_SIGNATURE);

      // First chunk must be IHDR (length 13, type 'IHDR')
      assert.equal(buf.readUInt32BE(8), 13);
      assert.equal(buf.subarray(12, 16).toString("ascii"), "IHDR");

      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      assert.equal(width, size);
      assert.equal(height, size);

      // Must terminate with IEND chunk
      assert.equal(buf.subarray(buf.length - 8, buf.length - 4).toString("ascii"), "IEND");
    });
  }
});

describe("service-worker.mjs — static MV3 hygiene", () => {
  const swSource = fs.readFileSync(
    path.join(EXT_ROOT, "src/service-worker.mjs"),
    "utf8",
  );

  it("contains zero .then() chains, zero setTimeout/setInterval, and zero openPanelOnActionIconClick typo", () => {
    assert.equal(/\.then\s*\(/.test(swSource), false, "Must not use .then() chains");
    assert.equal(/\bsetTimeout\s*\(/.test(swSource), false, "Must not use setTimeout");
    assert.equal(/\bsetInterval\s*\(/.test(swSource), false, "Must not use setInterval");
    assert.equal(
      swSource.includes("openPanelOnActionIconClick"),
      false,
      "Must use openPanelOnActionClick, never openPanelOnActionIconClick",
    );
  });
});

describe("service-worker.mjs — mocked chromeApi lifecycle", () => {
  it("onInstalled sets openPanelOnActionClick: true and registers 8 selection context menus", async () => {
    const { chromeApi, listeners, calls } = createMockChrome();
    registerServiceWorker(chromeApi);

    assert.equal(listeners.onInstalled.length, 1);
    await listeners.onInstalled[0]();

    assert.deepEqual(calls.setPanelBehavior, [{ openPanelOnActionClick: true }]);
    assert.equal(calls.contextMenusRemoveAll, 1);
    assert.equal(calls.contextMenusCreate.length, 8);
    assert.deepEqual(
      calls.contextMenusCreate.map((m) => m.id),
      CONTEXT_MENU_ITEMS.map((m) => m.id),
    );
    assert.ok(calls.contextMenusCreate.some((m) => m.id === "dos-law-compliance"));
    for (const item of calls.contextMenusCreate) {
      assert.deepEqual(item.contexts, ["selection"]);
    }
  });

  it("contextMenus.onClicked persists pending lookup, opens sidePanel, shows badge, and clears on alarm", async () => {
    const { chromeApi, listeners, calls, session } = createMockChrome();
    registerServiceWorker(chromeApi, {
      generateRequestId: () => "req-fixed-123",
      nowIso: () => "2026-12-20T08:30:00.000Z",
    });

    await listeners.onContextMenuClicked[0](
      { menuItemId: "dos-law-citation", selectionText: "  Điều 364 BLDS 2015  " },
      { windowId: 42 },
    );

    assert.deepEqual(calls.sidePanelOpen, [{ windowId: 42 }]);
    assert.deepEqual(session.store.get(STORAGE_KEYS.PENDING_LOOKUP), {
      requestId: "req-fixed-123",
      menuItemId: "dos-law-citation",
      selectionText: "Điều 364 BLDS 2015",
      createdAt: "2026-12-20T08:30:00.000Z",
    });
    assert.deepEqual(calls.badgeColor, [{ color: BADGE_COLOR }]);
    assert.deepEqual(calls.badgeText, [{ text: BADGE_TEXT }]);
    assert.deepEqual(calls.alarmsCreate, [
      { name: BADGE_CLEAR_ALARM, info: { delayInMinutes: 0.1 } },
    ]);

    // Unrelated alarm does not clear badge
    await listeners.onAlarm[0]({ name: "other-alarm" });
    assert.equal(calls.badgeText.length, 1);

    // Matching alarm clears badge text
    await listeners.onAlarm[0]({ name: BADGE_CLEAR_ALARM });
    assert.deepEqual(calls.badgeText.at(-1), { text: "" });
  });

  it("runtime.onMessage saves/reads config with SSRF rejection and masks API keys", async () => {
    const { chromeApi, listeners } = createMockChrome();
    registerServiceWorker(chromeApi);
    const onMessage = listeners.onMessage[0];

    // Default config
    const initial = await sendMockMessage(onMessage, { type: MESSAGE_TYPES.GET_CONFIG });
    assert.deepEqual(initial.response, {
      ok: true,
      config: {
        baseUrl: DEFAULT_API_BASE_URL,
        hasApiKey: false,
        apiKeyPreview: "",
      },
    });

    // Reject SSRF / non-allowlisted baseUrl
    const ssrf = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SAVE_CONFIG,
      baseUrl: "https://evil.example.com",
      apiKey: "dos_sk_live_secret123456",
    });
    assert.equal(ssrf.response.ok, false);
    assert.match(ssrf.response.error, /Invalid API base URL/i);

    // Accept beta-api.dos.ai and mask API key without echoing raw secret
    const saved = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SAVE_CONFIG,
      baseUrl: "https://beta-api.dos.ai/",
      apiKey: "dos_sk_live_secret9876",
    });
    assert.equal(saved.response.ok, true);
    assert.equal(saved.response.config.baseUrl, "https://beta-api.dos.ai");
    assert.equal(saved.response.config.hasApiKey, true);
    assert.equal(saved.response.config.apiKeyPreview, "dos_sk_****9876");
    assert.equal(JSON.stringify(saved.response).includes("secret9876"), false);

    // Reject non-string apiKey values instead of silently wiping stored key
    const nonStringKey = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SAVE_CONFIG,
      apiKey: null,
    });
    assert.equal(nonStringKey.response.ok, false);
    assert.match(nonStringKey.response.error, /apiKey must be a string/i);

    // Accept loopback for local dev/testing (note: dev server must permit extension origin CORS)
    const loopback = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SAVE_CONFIG,
      baseUrl: "http://127.0.0.1:8787/",
    });
    assert.equal(loopback.response.ok, true);
    assert.equal(loopback.response.config.baseUrl, "http://127.0.0.1:8787");
    assert.equal(loopback.response.config.hasApiKey, true);
  });

  it("runtime.onMessage handles pending lookup get/clear and DOS_LAW_LOOKUP with error redaction", async () => {
    const { chromeApi, listeners, session } = createMockChrome();
    const receivedLookups = [];

    registerServiceWorker(chromeApi, {
      nowIso: () => "2026-12-20T08:31:00.000Z",
      generateRequestId: () => "req-lookup-1",
      async performLookup(params) {
        receivedLookups.push(params);
        if (params.query === "TRIGGER_SECRET_ERR") {
          throw new Error(
            "Upstream 401 failed with token dos_sk_live_topsecret999 and Bearer abc.def.ghi",
          );
        }
        return {
          status: "effective",
          citation: params.query,
          apiKey: "dos_sk_should_be_stripped",
        };
      },
    });
    const onMessage = listeners.onMessage[0];

    await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SAVE_CONFIG,
      baseUrl: "https://api.dos.ai",
      apiKey: "dos_sk_live_topsecret999",
    });

    // Pending lookup lifecycle
    await session.set({
      [STORAGE_KEYS.PENDING_LOOKUP]: {
        requestId: "req-p1",
        menuItemId: "dos-law-risk",
        selectionText: "0101234567",
      },
    });
    const pending = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.GET_PENDING_LOOKUP,
    });
    assert.equal(pending.response.ok, true);
    assert.equal(pending.response.pendingLookup.selectionText, "0101234567");

    const cleared = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.CLEAR_PENDING_LOOKUP,
    });
    assert.deepEqual(cleared.response, { ok: true });
    const afterClear = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.GET_PENDING_LOOKUP,
    });
    assert.equal(afterClear.response.pendingLookup, null);

    // Successful lookup persists sanitized result in session storage and ignores baseUrl overrides
    const okLookup = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      query: "Luật Doanh nghiệp 2020",
      mode: "dos-law-citation",
      baseUrl: "http://127.0.0.1:9999",
    });
    assert.equal(okLookup.response.ok, true);
    assert.equal(okLookup.response.data.status, "effective");
    assert.equal("apiKey" in okLookup.response.data, false);
    assert.equal(receivedLookups[0].apiKey, "dos_sk_live_topsecret999");
    assert.equal(receivedLookups[0].baseUrl, "https://api.dos.ai");

    const lastResult = session.store.get(STORAGE_KEYS.LAST_RESULT);
    assert.equal(lastResult.requestId, "req-lookup-1");
    assert.equal(lastResult.result.status, "effective");
    assert.equal(JSON.stringify(lastResult).includes("dos_sk_"), false);

    // Failed lookup redacts dos_sk_ and Bearer secrets
    const errLookup = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      query: "TRIGGER_SECRET_ERR",
    });
    assert.equal(errLookup.response.ok, false);
    assert.equal(errLookup.response.error.includes("dos_sk_"), false);
    assert.equal(errLookup.response.error.includes("abc.def.ghi"), false);
    assert.match(errLookup.response.error, /\[REDACTED_API_KEY\]/);
    assert.match(errLookup.response.error, /\[REDACTED_TOKEN\]/);
  });

  it("skips success badge and reports error when storage.session.set rejects on context menu click", async () => {
    const { chromeApi, listeners, calls } = createMockChrome();
    const errors = [];
    chromeApi.storage.session.set = async () => {
      throw new Error("Quota exceeded for dos_sk_secret12345");
    };

    registerServiceWorker(chromeApi, {
      onError: (msg) => errors.push(msg),
    });

    await listeners.onContextMenuClicked[0](
      { menuItemId: "dos-law-auto", selectionText: "Điều 1" },
      { windowId: 7 },
    );

    assert.equal(calls.badgeText.length, 0, "Must not set OK badge when session write fails");
    assert.equal(calls.alarmsCreate.length, 0, "Must not schedule badge clear alarm on failure");
    assert.equal(errors.length, 1);
    assert.equal(errors[0].includes("dos_sk_"), false);
  });

  it("accepts options_page tab senders from extension origin and rejects content-script/foreign senders", async () => {
    const { chromeApi, listeners } = createMockChrome();
    registerServiceWorker(chromeApi);
    const onMessage = listeners.onMessage[0];

    // Options page opens in a browser tab (sender.tab is set) with extension origin URL
    const optionsRes = await sendMockMessage(
      onMessage,
      { type: MESSAGE_TYPES.GET_CONFIG },
      {
        id: "luat-ext-test-id",
        tab: { id: 12 },
        url: "chrome-extension://luat-ext-test-id/options/options.html",
      },
    );
    assert.equal(optionsRes.response.ok, true);

    for (const badSender of [
      { id: "malicious-other-ext", url: "chrome-extension://malicious-other-ext/p.html" },
      {},
      null,
      { id: "luat-ext-test-id", tab: { id: 99 }, url: "https://example.com/article" },
      { id: "luat-ext-test-id", tab: { id: 99 } },
    ]) {
      const res = await sendMockMessage(
        onMessage,
        { type: MESSAGE_TYPES.GET_CONFIG },
        badSender,
      );
      assert.equal(res.response.ok, false);
      assert.match(res.response.error, /Unauthorized/i);
    }

    const undefinedSenderRes = await new Promise((resolve) => {
      const keepAlive = onMessage(
        { type: MESSAGE_TYPES.GET_CONFIG },
        undefined,
        (response) => resolve({ keepAlive, response }),
      );
      assert.equal(keepAlive, true);
    });
    assert.equal(undefinedSenderRes.response.ok, false);
    assert.match(undefinedSenderRes.response.error, /Unauthorized/i);
  });

  it("exercises default MV3 fetch lookup path without dynamic import() and validates mode allowlist", async () => {
    const { chromeApi, listeners } = createMockChrome();
    const fetchCalls = [];
    registerServiceWorker(chromeApi, {
      async fetchImpl(url, init) {
        fetchCalls.push({ url, init });
        return {
          ok: true,
          status: 200,
          async json() {
            return { items: [{ title: "Luật Doanh nghiệp 2020" }] };
          },
        };
      },
    });
    const onMessage = listeners.onMessage[0];

    await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SAVE_CONFIG,
      baseUrl: "https://api.dos.ai",
      apiKey: "dos_sk_default_path_key",
    });

    const res = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      query: "Luật Doanh nghiệp",
      mode: "arbitrary-untrusted-mode",
    });

    assert.equal(res.response.ok, true);
    assert.equal(res.response.data.items[0].title, "Luật Doanh nghiệp 2020");
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, "https://api.dos.ai/v1/law/search");
    assert.equal(fetchCalls[0].init.method, "POST");
    assert.equal(fetchCalls[0].init.redirect, "error");
    assert.equal(fetchCalls[0].init.headers["Content-Type"], "application/json");
    assert.equal(
      fetchCalls[0].init.headers.Authorization,
      "Bearer dos_sk_default_path_key",
    );
    assert.deepEqual(JSON.parse(fetchCalls[0].init.body), {
      query: "Luật Doanh nghiệp",
    });
  });

  it("exports pure URL validation, redaction, and session sanitization helpers", () => {
    assert.equal(isAllowedApiBaseUrl("https://api.dos.ai"), true);
    assert.equal(isAllowedApiBaseUrl("https://beta-api.dos.ai"), true);
    assert.equal(isAllowedApiBaseUrl("http://localhost:3000"), true);
    assert.equal(isAllowedApiBaseUrl("http://127.0.0.1:8787"), true);
    assert.equal(isAllowedApiBaseUrl("http://api.dos.ai"), false);
    assert.equal(isAllowedApiBaseUrl("https://user:pass@api.dos.ai"), false);
    assert.equal(isAllowedApiBaseUrl("https://api.dos.ai.evil.com"), false);
    assert.equal(maskApiKey("dos_sk_1234567890"), "dos_sk_****7890");
    assert.equal(maskApiKey("short"), "****");
    assert.equal(redactSecrets("key=dos_sk_abc123"), "key=[REDACTED_API_KEY]");
    assert.equal(redactSecrets("x-api-key: secret_val"), "x-api-key: [REDACTED_API_KEY]");
    assert.equal(redactSecrets("Bearer abc+def/ghi=="), "Bearer [REDACTED_TOKEN]");

    const sanitized = sanitizeForSession({
      ok: true,
      "x-api-key": "strip-me",
      access_token: "strip-me-too",
      note: "token dos_sk_xyz987",
    });
    assert.deepEqual(sanitized, { ok: true, note: "token [REDACTED_API_KEY]" });
    assert.equal(sanitizeForSession({ nested: "dos_sk_deep" }, 9), null);
  });

  it("handles curated template lookup and DOS_LAW_DOWNLOAD_TEMPLATE_DOCX over MV3 messaging", async () => {
    const { chromeApi, listeners } = createMockChrome();
    const binaryBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x01, 0x02]);
    const fetchCalls = [];
    registerServiceWorker(chromeApi, {
      async fetchImpl(url, init) {
        fetchCalls.push({ url, init });
        if (url.endsWith("/docx")) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({
              "content-type":
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              "content-disposition": 'attachment; filename="hop-dong-dich-vu.docx"',
              "x-request-id": "req-sw-docx-1",
            }),
            async arrayBuffer() {
              return binaryBytes.buffer.slice(0);
            },
          };
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          async text() {
            return JSON.stringify({
              id: "curated:hop-dong-dich-vu",
              title: "Hợp đồng dịch vụ",
              source_type: "curated_contract",
              docx_download_path: "/v1/law/templates/curated:hop-dong-dich-vu/docx",
            });
          },
        };
      },
    });
    const onMessage = listeners.onMessage[0];

    await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SAVE_CONFIG,
      baseUrl: "https://api.dos.ai",
      apiKey: "dos_sk_sw_curated_key",
    });

    const lookupRes = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      query: "curated:hop-dong-dich-vu",
      mode: "dos-law-auto",
    });
    assert.equal(lookupRes.response.ok, true);
    assert.equal(lookupRes.response.data.id, "curated:hop-dong-dich-vu");
    assert.equal(
      fetchCalls[0].url,
      "https://api.dos.ai/v1/law/templates/curated%3Ahop-dong-dich-vu",
    );

    const dlRes = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.DOWNLOAD_TEMPLATE_DOCX,
      templateId: "curated:hop-dong-dich-vu",
    });
    assert.equal(dlRes.response.ok, true);
    assert.equal(dlRes.response.filename, "hop-dong-dich-vu.docx");
    assert.equal(dlRes.response.byteLength, binaryBytes.byteLength);
    assert.equal(
      Buffer.from(dlRes.response.base64, "base64").compare(Buffer.from(binaryBytes)),
      0,
    );
    assert.equal(
      fetchCalls[1].url,
      "https://api.dos.ai/v1/law/templates/curated%3Ahop-dong-dich-vu/docx",
    );
    assert.equal(fetchCalls[1].init.redirect, "error");

    const badRes = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.DOWNLOAD_TEMPLATE_DOCX,
      templateId: "proc:1.000123-01",
    });
    assert.equal(badRes.response.ok, false);
    assert.match(badRes.response.error, /Invalid curated template id/);
  });

  it("auto-routes 8-digit HS code lookups and tariff calculations over MV3 messaging", async () => {
    const { chromeApi, listeners } = createMockChrome();
    const fetchCalls = [];
    registerServiceWorker(chromeApi, {
      async fetchImpl(url, init) {
        fetchCalls.push({ url, init });
        if (url.endsWith("/hs-codes/calculate")) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ "x-request-id": "req-sw-hs-calc" }),
            async text() {
              return JSON.stringify({
                hs_code: "84713020",
                code_formatted: "8471.30.20",
                regime: "EVFTA",
                cif_value_vnd: 100000000,
                import_duty_vnd: 0,
                vat_vnd: 10000000,
                total_tax_vnd: 10000000,
                landed_cost_vnd: 110000000,
              });
            },
          };
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "x-request-id": "req-sw-hs-detail" }),
          async text() {
            return JSON.stringify({
              code: "84713020",
              code_formatted: "8471.30.20",
              description_vi: "Máy tính xách tay",
              rates: [{ regime: "EVFTA", rate_pct: 0, co_form: "EUR.1" }],
            });
          },
        };
      },
    });
    const onMessage = listeners.onMessage[0];

    await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SAVE_CONFIG,
      baseUrl: "https://api.dos.ai",
      apiKey: "dos_sk_sw_hs_key",
    });

    const autoHs = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      query: "8471.30.20",
      mode: "dos-law-auto",
    });
    assert.equal(autoHs.response.ok, true);
    assert.equal(autoHs.response.data.code, "84713020");
    assert.equal(fetchCalls[0].url, "https://api.dos.ai/v1/law/hs-codes/84713020");
    assert.equal(fetchCalls[0].init.redirect, "error");

    const calcHs = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      tab: "hs",
      action: "hs_calculate",
      query: "8471.30.20",
      regime: "EVFTA",
      cifValue: 100000000,
      currency: "VND",
    });
    assert.equal(calcHs.response.ok, true);
    assert.equal(calcHs.response.data.landed_cost_vnd, 110000000);
    assert.equal(fetchCalls[1].url, "https://api.dos.ai/v1/law/hs-codes/calculate");
    assert.equal(fetchCalls[1].init.method, "POST");
  });

  it("auto-routes DVCQG procedure codes and keyword searches over MV3 messaging", async () => {
    const { chromeApi, listeners } = createMockChrome();
    const fetchCalls = [];
    registerServiceWorker(chromeApi, {
      async fetchImpl(url, init) {
        fetchCalls.push({ url, init });
        if (url.includes("/procedures/2.002057")) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ "x-request-id": "req-sw-proc-detail" }),
            async text() {
              return JSON.stringify({
                procedure_code: "2.002057",
                name: "Đăng ký thành lập doanh nghiệp",
                has_drift_alert: true,
                source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002057",
                legal_bases: [],
              });
            },
          };
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "x-request-id": "req-sw-proc-search" }),
          async text() {
            return JSON.stringify({
              items: [
                {
                  procedure_code: "1.004628",
                  name: "Đăng ký sử dụng hóa đơn điện tử",
                  source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004628",
                },
              ],
            });
          },
        };
      },
    });
    const onMessage = listeners.onMessage[0];

    await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SAVE_CONFIG,
      baseUrl: "https://api.dos.ai",
      apiKey: "dos_sk_sw_tthc_key",
    });

    const autoProc = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      query: "2.002057",
      mode: "dos-law-auto",
    });
    assert.equal(autoProc.response.ok, true);
    assert.equal(autoProc.response.data.procedure_code, "2.002057");
    assert.equal(autoProc.response.data.has_drift_alert, true);
    assert.equal(fetchCalls[0].url, "https://api.dos.ai/v1/law/procedures/2.002057");
    assert.equal(fetchCalls[0].init.redirect, "error");

    const searchProc = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      tab: "procedure",
      action: "procedure",
      query: "hóa đơn điện tử",
      level: "ministry",
    });
    assert.equal(searchProc.response.ok, true);
    assert.equal(searchProc.response.data.items.length, 1);
    assert.ok(fetchCalls[1].url.startsWith("https://api.dos.ai/v1/law/procedures?"));
    assert.ok(fetchCalls[1].url.includes("level=ministry"));
  });

  it("handles DOS_LAW_SCAN_COMPLIANCE offline & live-verified (#545 TTHC + HS + 4 VN verticals) and 22-tool parity actions", async () => {
    const { chromeApi, listeners } = createMockChrome();
    const fetchCalls = [];
    registerServiceWorker(chromeApi, {
      async fetchImpl(url, init) {
        fetchCalls.push({ url, init });
        if (url.includes("/procedures/2.002043")) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ "x-request-id": "req-sw-545-proc" }),
            async text() {
              return JSON.stringify({
                procedure_code: "2.002043",
                name: "Đăng ký thành lập công ty cổ phần",
                has_drift_alert: true,
                source_url:
                  "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
              });
            },
          };
        }
        if (url.includes("/hs-codes/84713020")) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ "x-request-id": "req-sw-545-hs" }),
            async text() {
              return JSON.stringify({
                code: "84713020",
                code_formatted: "8471.30.20",
                rates: [{ regime: "EVFTA", rate_pct: 0 }],
              });
            },
          };
        }
        if (url.includes("/entitlements")) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ "x-request-id": "req-sw-ent" }),
            async text() {
              return JSON.stringify({ tier: "usage_based_cloud", can_write: true });
            },
          };
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "x-request-id": "req-sw-gen" }),
          async text() {
            return JSON.stringify({ ok: true });
          },
        };
      },
    });
    const onMessage = listeners.onMessage[0];

    await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SAVE_CONFIG,
      baseUrl: "https://api.dos.ai",
      apiKey: "dos_sk_sw_compliance_key",
    });

    // 1. Offline scan requires zero network calls
    const offlineScan = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SCAN_COMPLIANCE,
      text: "Đặt cọc 10% căn hộ hình thành trong tương lai theo Luật 66/2014/QH13 và thủ tục 2.002043.",
      vertical: "all",
      asOfDate: "2026-07-01",
      liveVerify: false,
    });
    assert.equal(offlineScan.response.ok, true);
    assert.equal(offlineScan.response.data.decision, "HOLD");
    assert.equal(fetchCalls.length, 0);

    // 2. Live-verified scan calls GET /procedures/2.002043 and GET /hs-codes/84713020
    const liveScan = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SCAN_COMPLIANCE,
      text: "Thủ tục 2.002043 căn cứ Nghị định 01/2021/NĐ-CP và mã HS 8471.30.20 (EVFTA).",
      vertical: "all",
      asOfDate: "2026-07-01",
      liveVerify: true,
    });
    assert.equal(liveScan.response.ok, true);
    assert.equal(liveScan.response.data.live_verified, true);
    assert.equal(liveScan.response.data.live_procedures[0].procedure_code, "2.002043");
    assert.equal(liveScan.response.data.live_hs_codes[0].code, "84713020");
    assert.equal(fetchCalls.length, 2);
    assert.match(fetchCalls[0].url, /\/v1\/law\/procedures\/2\.002043/);
    assert.match(fetchCalls[1].url, /\/v1\/law\/hs-codes\/84713020/);

    // 3. 22-tool parity lookup actions work WITHOUT dummy query (entitlements & obligations)
    const entRes = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      action: "entitlements",
    });
    assert.equal(entRes.response.ok, true);
    assert.equal(entRes.response.data.tier, "usage_based_cloud");

    const obligRes = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      action: "obligations",
      periodYm: "2026-07",
      entityProfile: { entity_type: "sme" },
    });
    assert.equal(obligRes.response.ok, true);

    const catalogRes = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      action: "catalog",
    });
    assert.equal(catalogRes.response.ok, true);

    // 4. Live scan with zero detected TTHC/HS codes must set live_verified: false
    const noCodesLive = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SCAN_COMPLIANCE,
      text: "Văn bản thông thường không có mã TTHC hoặc mã HS.",
      vertical: "all",
      asOfDate: "2026-07-01",
      liveVerify: true,
    });
    assert.equal(noCodesLive.response.ok, true);
    assert.equal(noCodesLive.response.data.live_verified, false);

    // 5. SCAN_COMPLIANCE accepts snake_case as_of_date and rejects malformed dates fail-closed
    const snakeHistorical = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SCAN_COMPLIANCE,
      text: "Theo Nghị định 01/2021/NĐ-CP đăng ký doanh nghiệp.",
      vertical: "all",
      as_of_date: "2024-06-01",
      live_verify: false,
    });
    assert.equal(snakeHistorical.response.ok, true);
    assert.equal(snakeHistorical.response.data.as_of_date, "2024-06-01");
    assert.equal(
      snakeHistorical.response.data.findings.some((f) => f.code === "DECREE_01_2021_SUPERSEDED"),
      false
    );
    const badDate = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SCAN_COMPLIANCE,
      text: "Theo Nghị định 01/2021/NĐ-CP.",
      as_of_date: "2026-02-30",
    });
    assert.equal(badDate.response.ok, false);
    assert.match(badDate.response.error, /YYYY-MM-DD/);

    // 6. DOS_LAW_LOOKUP with action="compliance_scan" also accepts as_of_date and rejects malformed dates
    const lookupSnakeDate = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      action: "compliance_scan",
      tab: "compliance",
      query: "Theo Nghị định 01/2021/NĐ-CP đăng ký doanh nghiệp.",
      as_of_date: "2024-06-01",
    });
    assert.equal(lookupSnakeDate.response.ok, true);
    assert.equal(lookupSnakeDate.response.data.as_of_date, "2024-06-01");
    const lookupBadDate = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      action: "compliance_scan",
      tab: "compliance",
      query: "Theo Nghị định 01/2021/NĐ-CP.",
      asOfDate: "2026-02-30",
    });
    assert.equal(lookupBadDate.response.ok, false);
    assert.match(lookupBadDate.response.error, /YYYY-MM-DD/);

    // 7. DOS_LAW_LOOKUP with action="impact" forwards snake_case project_id
    const impactRes = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.LOOKUP,
      action: "impact",
      doc_uri: "vn://law/qh15/2023/29",
      date_a: "2024-08-01",
      date_b: "2026-07-01",
      project_id: "11111111-1111-4111-8111-111111111111",
    });
    assert.equal(impactRes.response.ok, true);
    const impactCall = fetchCalls.find((c) => c.url.includes("/compliance/impact"));
    assert.ok(impactCall);
    assert.equal(
      JSON.parse(impactCall.init.body).project_id,
      "11111111-1111-4111-8111-111111111111"
    );
  });

  it("escalates compliance decision fail-safe on live drift (HOLD) or live API error (WARN)", async () => {
    const { chromeApi, listeners } = createMockChrome();
    registerServiceWorker(chromeApi, {
      async fetchImpl(url) {
        if (url.includes("/procedures/2.002057")) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ "x-request-id": "req-sw-live-drift" }),
            async text() {
              return JSON.stringify({
                procedure_code: "2.002057",
                name: "Đăng ký doanh nghiệp",
                has_drift_alert: true,
                source_url:
                  "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002057",
              });
            },
          };
        }
        return {
          ok: false,
          status: 401,
          headers: new Headers({ "x-request-id": "req-sw-live-401" }),
          async text() {
            return JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Invalid key" } });
          },
        };
      },
    });
    const onMessage = listeners.onMessage[0];
    await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SAVE_CONFIG,
      baseUrl: "https://api.dos.ai",
      apiKey: "dos_sk_sw_live_fail_key",
    });

    // Non-#545 TTHC code 2.002057 has offline ALLOW, but live API reports drift -> escalated to HOLD
    const liveDrift = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SCAN_COMPLIANCE,
      text: "Kiểm tra mã thủ tục 2.002057.",
      vertical: "all",
      asOfDate: "2026-07-01",
      liveVerify: true,
    });
    assert.equal(liveDrift.response.ok, true);
    assert.equal(liveDrift.response.data.decision, "HOLD");
    assert.equal(liveDrift.response.data.live_verified, true);

    // Live 401 failure on clean text -> live_verified: false, errors captured, escalated to WARN
    const liveErr = await sendMockMessage(onMessage, {
      type: MESSAGE_TYPES.SCAN_COMPLIANCE,
      text: "Kiểm tra mã HS 8471.30.20.",
      vertical: "all",
      asOfDate: "2026-07-01",
      liveVerify: true,
    });
    assert.equal(liveErr.response.ok, true);
    assert.equal(liveErr.response.data.live_verified, false);
    assert.equal(liveErr.response.data.decision, "WARN");
    assert.equal(liveErr.response.data.live_verification_errors.length, 1);

    // >3 TTHC codes: 4th code is reported in live_skipped_codes, live_verified: false, decision escalated to WARN
    const { chromeApi: capChrome, listeners: capListeners } = createMockChrome();
    registerServiceWorker(capChrome, {
      async fetchImpl(url) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "x-request-id": "req-sw-cap" }),
          async text() {
            const code = url.split("/procedures/")[1]?.split("?")[0] ?? "";
            return JSON.stringify({
              procedure_code: code,
              name: "Clean procedure",
              has_drift_alert: false,
              source_url: `https://dichvucong.gov.vn/p/home/dvc.html?ma=${code}`,
            });
          },
        };
      },
    });
    const capOnMessage = capListeners.onMessage[0];
    await sendMockMessage(capOnMessage, {
      type: MESSAGE_TYPES.SAVE_CONFIG,
      baseUrl: "https://api.dos.ai",
      apiKey: "dos_sk_sw_cap_key",
    });
    const fourCodes = await sendMockMessage(capOnMessage, {
      type: MESSAGE_TYPES.SCAN_COMPLIANCE,
      text: "Tra cứu 4 mã: 1.001193, 1.004602, 1.004628 và 1.004699.",
      vertical: "all",
      asOfDate: "2026-07-01",
      liveVerify: true,
    });
    assert.equal(fourCodes.response.ok, true);
    assert.equal(fourCodes.response.data.live_verified, false);
    assert.equal(fourCodes.response.data.decision, "WARN");
    assert.deepEqual(fourCodes.response.data.live_skipped_codes, ["TTHC 1.004699"]);
  });
});
