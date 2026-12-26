/**
 * Repo-level End-to-End Integration Test Suite for the Luat.app Chrome/Edge
 * Manifest V3 Browser Extension Starter (`examples/browser-extension/`).
 *
 * Verifies:
 * 1. Strict Manifest V3 compliance, version parity with SDK manifests, real PNG icons,
 *    zero `<all_urls>`, and zero Manifest V2 keys.
 * 2. Full E2E flow: `options.js` config save & connection test -> `service-worker.mjs`
 *    -> `core.mjs` + `api-client.mjs` -> local loopback `node:http` mock REST v1 server
 *    across effectiveness, citation verification, TANDTC precedents, `.gov.vn` templates,
 *    and fail-closed MST/invoice risk (`HOLD` / `REFUSE`).
 * 3. Context-menu `dosLawPendingLookup` -> `sidepanel.js` tab routing & risk banner parity.
 * 4. UI CSP/XSS & public boundary hygiene across `sidepanel/`, `options/`, and `src/`.
 * 5. `CHROMEWEBSTORE.md` completeness and `package-extension.mjs --dry-run --strict`.
 *
 * @license Apache-2.0
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  MESSAGE_TYPES,
  STORAGE_KEYS,
  registerServiceWorker,
} from "../examples/browser-extension/src/service-worker.mjs";
import {
  classifyRiskBanner,
  mapPendingLookupToTab,
} from "../examples/browser-extension/sidepanel/sidepanel.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
const EXT_DIR = join(REPO_ROOT, "examples", "browser-extension");

const RETIRED_HOST_RE = new RegExp(["\\blaw", "dos", "ai\\b"].join("\\."), "i");
const TENANT_FIELD_RE = new RegExp(["\\btenant", "org", "id\\b"].join("_"), "i");

function createStorageArea() {
  const store = new Map();
  return {
    store,
    async get(keys) {
      if (typeof keys === "string") {
        return store.has(keys) ? { [keys]: store.get(keys) } : {};
      }
      if (Array.isArray(keys)) {
        const out = {};
        for (const k of keys) {
          if (store.has(k)) out[k] = store.get(k);
        }
        return out;
      }
      return Object.fromEntries(store.entries());
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) {
        store.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) {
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
  const local = createStorageArea();
  const session = createStorageArea();

  const chromeApi = {
    runtime: {
      id: "luat-e2e-ext-id",
      getURL(p = "") {
        return `chrome-extension://luat-e2e-ext-id/${String(p).replace(/^\/+/, "")}`;
      },
      onInstalled: { addListener: (fn) => listeners.onInstalled.push(fn) },
      onMessage: { addListener: (fn) => listeners.onMessage.push(fn) },
    },
    sidePanel: {
      async setPanelBehavior() {},
      async open() {},
    },
    contextMenus: {
      async removeAll() {},
      async create() {},
      onClicked: { addListener: (fn) => listeners.onContextMenuClicked.push(fn) },
    },
    action: {
      async setBadgeBackgroundColor() {},
      async setBadgeText() {},
    },
    alarms: {
      async create() {},
      onAlarm: { addListener: (fn) => listeners.onAlarm.push(fn) },
    },
    storage: { local, session },
  };

  return { chromeApi, listeners, local, session };
}

const SIDEPANEL_SENDER = Object.freeze({
  id: "luat-e2e-ext-id",
  url: "chrome-extension://luat-e2e-ext-id/sidepanel/sidepanel.html",
});

const OPTIONS_SENDER = Object.freeze({
  id: "luat-e2e-ext-id",
  tab: { id: 5 },
  url: "chrome-extension://luat-e2e-ext-id/options/options.html",
});

function sendMessage(onMessage, message, sender = SIDEPANEL_SENDER) {
  return new Promise((resolvePromise) => {
    const keepAlive = onMessage(message, sender, (response) => {
      resolvePromise(response);
    });
    assert.equal(keepAlive, true);
  });
}

async function startMockLawServer() {
  const requests = [];

  const server = http.createServer((req, res) => {
    let rawBody = "";
    req.on("data", (chunk) => {
      rawBody += chunk;
    });
    req.on("end", () => {
      const url = new URL(req.url, "http://127.0.0.1");
      const parsedBody = rawBody ? JSON.parse(rawBody) : null;
      requests.push({
        method: req.method,
        pathname: url.pathname,
        searchParams: Object.fromEntries(url.searchParams.entries()),
        authorization: req.headers.authorization ?? "",
        requestId: req.headers["x-request-id"] ?? "",
        body: parsedBody,
      });

      const sendJson = (status, payload) => {
        res.writeHead(status, {
          "Content-Type": "application/json; charset=utf-8",
          "X-Request-Id": req.headers["x-request-id"] || "srv-req-1",
        });
        res.end(JSON.stringify(payload));
      };

      if (req.method === "POST" && url.pathname === "/v1/law/search") {
        return sendJson(200, {
          items: [
            {
              doc_uri: "vn/luat/2020/59-2020-qh14",
              doc_title: "Luật Doanh nghiệp 2020",
              effectiveness_status: "effective",
            },
          ],
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/effectiveness") {
        return sendJson(200, {
          doc_uri: parsedBody.doc_uri_or_node_uri,
          as_of_date: parsedBody.as_of_date,
          effectiveness_status: "effective",
          is_consolidated: parsedBody.doc_uri_or_node_uri.startsWith("vn/vbhn/"),
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/citations/verify") {
        return sendJson(200, {
          verdict: "supported",
          doc_uri: "vn/nd/2020/123-2020-nd-cp",
          cited_doc_number: parsedBody.cited_doc_number,
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/case-law") {
        return sendJson(200, {
          items: [
            {
              slug: "an-le-so-08-2016-al",
              precedent_number: "08/2016/AL",
              title: "Án lệ số 08/2016/AL về xác định lãi suất",
              source_url:
                "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND08",
            },
          ],
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/case-law/an-le-so-08-2016-al") {
        return sendJson(200, {
          slug: "an-le-so-08-2016-al",
          precedent_number: "08/2016/AL",
          source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND08",
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/templates/proc%3Adkdn-01") {
        return sendJson(200, {
          id: "proc:dkdn-01",
          form_code: "Phụ lục I-1",
          download_url: "https://dichvucong.gov.vn/files/dkdn-01.docx",
          source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/templates") {
        return sendJson(200, {
          items: [
            {
              id: "proc:gtgt-01",
              form_code: "01/GTGT",
              download_url: "https://dichvucong.gov.vn/files/01-gtgt.docx",
            },
          ],
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/risk/lookup") {
        if (parsedBody.tax_code === "0312345678") {
          return sendJson(200, {
            tax_code: "0312345678",
            overall_status: "adverse_bulletin_recorded",
            entity_profile: {
              taxpayer_status: "ceased",
              tax_status_code: "03",
            },
            confirmed_signals: [
              {
                notice_type: "tax_abandoned_address",
                severity: "high",
                is_active: true,
              },
            ],
          });
        }
        return sendJson(200, {
          tax_code: parsedBody.tax_code,
          overall_status: "seller_not_found",
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/risk/invoice-check") {
        return sendJson(200, {
          tax_code: parsedBody.tax_code,
          invoice_date: parsedBody.invoice_date,
          temporal_verdict: "issued_during_adverse_notice_window",
          triggering_notices: [
            {
              notice_type: "tax_high_risk_invoice",
              effective_date: "2026-01-10",
            },
          ],
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/procedures/2.002043") {
        return sendJson(200, {
          procedure_code: "2.002043",
          name: "Đăng ký thành lập công ty cổ phần",
          has_drift_alert: true,
          source_url:
            "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
          legal_bases: [
            {
              doc_number: "01/2021/NĐ-CP",
              effectiveness_status: "expired",
              drift_alert: true,
              drift_severity: "expired",
              drift_message: "Replaced by Decree 168/2025/NĐ-CP",
            },
          ],
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/hs-codes/84713020") {
        return sendJson(200, {
          code: "84713020",
          code_formatted: "8471.30.20",
          description_vi: "Máy tính xách tay",
          rates: [{ regime: "EVFTA", rate_pct: 0, co_form: "EUR.1" }],
        });
      }

      return sendJson(404, { error: { code: "NOT_FOUND", message: "Route not found" } });
    });
  });

  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}/v1/law`;
  return {
    baseUrl,
    requests,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

describe("Browser Extension MV3 Manifest, Version Parity & Brand PNG Icons", () => {
  const tsPkg = JSON.parse(readFileSync(join(REPO_ROOT, "sdks/typescript/package.json"), "utf8"));
  const extPkg = JSON.parse(readFileSync(join(EXT_DIR, "package.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(EXT_DIR, "manifest.json"), "utf8"));

  it("enforces Manifest V3, exact version parity with repo SDKs, zero <all_urls>, and zero V2 keys", () => {
    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.version, tsPkg.version);
    assert.equal(extPkg.version, tsPkg.version);
    assert.equal(extPkg.license, "Apache-2.0");
    assert.equal(extPkg.dependencies, undefined);
    assert.equal(extPkg.devDependencies, undefined);
    assert.equal(manifest.background?.type, "module");
    assert.equal(manifest.background?.service_worker, "src/service-worker.mjs");
    assert.equal(manifest.host_permissions.includes("<all_urls>"), false);
    assert.equal(manifest.permissions.includes("<all_urls>"), false);
    for (const v2Key of ["browser_action", "page_action", "background.scripts"]) {
      assert.equal(v2Key in manifest, false);
    }
  });

  it("ships real 16x16, 48x48, and 128x128 PNG icons with valid IHDR headers", () => {
    const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const size of [16, 48, 128]) {
      const iconPath = join(EXT_DIR, `icons/icon-${size}.png`);
      assert.equal(existsSync(iconPath), true, `Missing ${iconPath}`);
      const buf = readFileSync(iconPath);
      assert.deepEqual(buf.subarray(0, 8), PNG_SIG);
      assert.equal(buf.readUInt32BE(16), size);
      assert.equal(buf.readUInt32BE(20), size);
    }
  });
});

describe("Browser Extension E2E Flow via Local Loopback REST v1 Server", () => {
  it("routes options config, connection test, context-menu pending lookup, and all 4 workflows E2E", async () => {
    const mock = await startMockLawServer();
    try {
      const { chromeApi, listeners } = createMockChrome();
      registerServiceWorker(chromeApi);
      const onMessage = listeners.onMessage[0];

      // 1. Options page saves config using nested `{ config: { baseUrl, apiKey } }` payload
      const saveResp = await sendMessage(
        onMessage,
        {
          type: MESSAGE_TYPES.SAVE_CONFIG,
          config: {
            baseUrl: mock.baseUrl,
            apiKey: "dos_sk_test_e2e_browser_ext_001",
          },
        },
        OPTIONS_SENDER,
      );
      assert.equal(saveResp.ok, true);
      assert.equal(saveResp.config.baseUrl, mock.baseUrl);
      assert.equal(saveResp.config.hasApiKey, true);
      assert.equal(JSON.stringify(saveResp).includes("e2e_browser_ext_001"), false);

      // 2. Options page Test Connection succeeds against loopback /v1/law/search
      const testConn = await sendMessage(
        onMessage,
        {
          type: MESSAGE_TYPES.TEST_CONNECTION,
          config: { baseUrl: mock.baseUrl },
        },
        OPTIONS_SENDER,
      );
      assert.equal(testConn.ok, true);

      // 3. Context-menu click stores dosLawPendingLookup & sidepanel maps it to the right tab
      await listeners.onContextMenuClicked[0](
        { menuItemId: "dos-law-risk", selectionText: "0312345678" },
        { windowId: 10 },
      );
      const pendingResp = await sendMessage(onMessage, {
        type: MESSAGE_TYPES.GET_PENDING_LOOKUP,
      });
      assert.equal(pendingResp.ok, true);
      assert.equal(pendingResp.pendingLookup.selectionText, "0312345678");
      const mapped = mapPendingLookupToTab(pendingResp.pendingLookup);
      assert.equal(mapped.tab, "risk");
      assert.equal(mapped.query, "0312345678");

      // 4. Canonical URI effectiveness -> POST /v1/law/effectiveness with { doc_uri_or_node_uri, as_of_date }
      const effResp = await sendMessage(onMessage, {
        type: MESSAGE_TYPES.LOOKUP,
        tab: "citation",
        action: "effectiveness",
        query: "vn/luat/2020/59-2020-qh14",
        asOfDate: "2026-12-20",
      });
      assert.equal(effResp.ok, true);
      assert.equal(effResp.data.effectiveness_status, "effective");
      const effReq = mock.requests.find((r) => r.pathname === "/v1/law/effectiveness");
      assert.ok(effReq, "Expected POST /v1/law/effectiveness call");
      assert.equal(effReq.authorization, "Bearer dos_sk_test_e2e_browser_ext_001");
      assert.deepEqual(effReq.body, {
        doc_uri_or_node_uri: "vn/luat/2020/59-2020-qh14",
        as_of_date: "2026-12-20",
      });

      // 5. Citation verification -> POST /v1/law/citations/verify
      const citResp = await sendMessage(onMessage, {
        type: MESSAGE_TYPES.LOOKUP,
        tab: "citation",
        action: "citation",
        query: "Hóa đơn điện tử phải có mã của cơ quan thuế",
        citedDocNumber: "123/2020/NĐ-CP",
      });
      assert.equal(citResp.ok, true);
      assert.equal(citResp.data.verdict, "supported");

      // 6. Precedent lookup -> GET /v1/law/case-law & official anle.toaan.gov.vn verification
      const precResp = await sendMessage(onMessage, {
        type: MESSAGE_TYPES.LOOKUP,
        tab: "precedent",
        action: "precedent",
        query: "Án lệ số 08/2016/AL",
      });
      assert.equal(precResp.ok, true);
      assert.equal(precResp.data.items[0].source_url_valid, true);

      // 7. Template by canonical ID -> GET /v1/law/templates/proc%3Adkdn-01
      const tplResp = await sendMessage(onMessage, {
        type: MESSAGE_TYPES.LOOKUP,
        tab: "template",
        action: "template",
        query: "proc:dkdn-01",
      });
      assert.equal(tplResp.ok, true);
      assert.equal(
        tplResp.data.sanitized_download_url,
        "https://dichvucong.gov.vn/files/dkdn-01.docx",
      );

      // 8. MST Business Risk -> fail-closed HOLD
      const holdResp = await sendMessage(onMessage, {
        type: MESSAGE_TYPES.LOOKUP,
        tab: "risk",
        action: "risk_lookup",
        taxCode: "0312345678",
        query: "0312345678",
      });
      assert.equal(holdResp.ok, true);
      assert.equal(holdResp.data.decision, "HOLD");
      assert.equal(classifyRiskBanner(holdResp.data).decision, "HOLD");

      // 9. Unknown seller MST -> fail-closed REFUSE
      const refuseResp = await sendMessage(onMessage, {
        type: MESSAGE_TYPES.LOOKUP,
        tab: "risk",
        action: "risk_lookup",
        taxCode: "0109999999",
        query: "0109999999",
      });
      assert.equal(refuseResp.ok, true);
      assert.equal(refuseResp.data.decision, "REFUSE");
      assert.equal(classifyRiskBanner(refuseResp.data).decision, "REFUSE");

      // 10. Invoice temporal risk -> fail-closed HOLD
      const invResp = await sendMessage(onMessage, {
        type: MESSAGE_TYPES.LOOKUP,
        tab: "risk",
        action: "invoice_check",
        taxCode: "0312345678",
        query: "0312345678",
        invoiceDate: "2026-01-15",
      });
      assert.equal(invResp.ok, true);
      assert.equal(invResp.data.decision, "HOLD");
      assert.equal(classifyRiskBanner(invResp.data).decision, "HOLD");

      // 11. Context menu dos-law-compliance -> sidepanel compliance tab & E2E 4-vertical + #545 live scan
      await listeners.onContextMenuClicked[0](
        {
          menuItemId: "dos-law-compliance",
          selectionText:
            "Đặt cọc 10% theo Luật 66/2014/QH13, thủ tục 2.002043 căn cứ Nghị định 01/2021/NĐ-CP, mã HS 8471.30.20 (EVFTA), chuyển khoản 450 triệu VND không cần sinh trắc học theo 101/2012/NĐ-CP, TPBVSK chữa khỏi ung thư, sàn không khấu trừ thuế theo 117/2025/NĐ-CP.",
        },
        { windowId: 10 },
      );
      const compPending = await sendMessage(onMessage, {
        type: MESSAGE_TYPES.GET_PENDING_LOOKUP,
      });
      const compMapped = mapPendingLookupToTab(compPending.pendingLookup);
      assert.equal(compMapped.tab, "compliance");

      const compResp = await sendMessage(onMessage, {
        type: MESSAGE_TYPES.SCAN_COMPLIANCE,
        text: compMapped.query,
        vertical: "all",
        asOfDate: "2026-07-01",
        liveVerify: true,
      });
      assert.equal(compResp.ok, true);
      assert.equal(compResp.data.decision, "HOLD");
      assert.equal(compResp.data.live_verified, true);
      assert.equal(compResp.data.live_procedures[0].procedure_code, "2.002043");
      assert.equal(compResp.data.live_hs_codes[0].code, "84713020");
      assert.ok(compResp.data.summary.by_vertical.real_estate >= 2);
      assert.ok(compResp.data.summary.by_vertical.fintech_aml >= 3);
      assert.ok(compResp.data.summary.by_vertical.healthcare_cosmetics >= 2);
      assert.ok(compResp.data.summary.by_vertical.ecommerce_tax >= 2);
      assert.ok(compResp.data.summary.by_vertical.tthc_hs_545 >= 2);
      assert.ok(
        compResp.data.findings.some((f) => f.code === "ECOM_DECREE_117_2025_SUPERSEDED"),
        "On 2026-07-01, operative citation to 117/2025/NĐ-CP must be flagged as superseded by 252/2026/NĐ-CP"
      );

      // 12. 2026-07-01 cutover check: pre-cutover 2026-06-30 preserves 117/2025 & 52/2013, post-cutover recognizes 122/2025 + 248/2026 + 252/2026
      const preCutoverResp = await sendMessage(onMessage, {
        type: MESSAGE_TYPES.SCAN_COMPLIANCE,
        text: "Sàn TMĐT tuân thủ Nghị định 52/2013/NĐ-CP, 85/2021/NĐ-CP, 117/2025/NĐ-CP, 126/2020/NĐ-CP và 91/2022/NĐ-CP.",
        vertical: "ecommerce_tax",
        asOfDate: "2026-06-30",
      });
      assert.equal(preCutoverResp.ok, true);
      assert.equal(preCutoverResp.data.decision, "ALLOW");

      const postCutoverResp = await sendMessage(onMessage, {
        type: MESSAGE_TYPES.SCAN_COMPLIANCE,
        text: "Sàn TMĐT tuân thủ Luật 122/2025/QH15, Nghị định 248/2026/NĐ-CP và Nghị định 252/2026/NĐ-CP.",
        vertical: "ecommerce_tax",
        asOfDate: "2026-07-01",
      });
      assert.equal(postCutoverResp.ok, true);
      assert.equal(postCutoverResp.data.decision, "ALLOW");
      assert.equal(postCutoverResp.data.ecommerce_legal_basis.tax_withholding_decree, "252/2026/NĐ-CP");
    } finally {
      await mock.close();
    }
  });
});

describe("Browser Extension UI CSP/XSS Hygiene, CHROMEWEBSTORE.md & Strict Dry-Run Packaging", () => {
  it("enforces zero inline scripts, zero XSS sinks, and zero boundary leaks across runtime files", () => {
    for (const rel of ["sidepanel/sidepanel.html", "options/options.html"]) {
      const html = readFileSync(join(EXT_DIR, rel), "utf8");
      assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `${rel} must not have inline on*= handlers`);
      assert.doesNotMatch(html, /javascript:/i, `${rel} must not have javascript: URIs`);
    }
    for (const rel of [
      "src/core.mjs",
      "src/vertical-scanner.mjs",
      "src/api-client.mjs",
      "src/service-worker.mjs",
      "sidepanel/sidepanel.js",
      "options/options.js",
    ]) {
      const src = readFileSync(join(EXT_DIR, rel), "utf8");
      assert.doesNotMatch(src, /\beval\s*\(|\bnew\s+Function\b|\.innerHTML\b|\.outerHTML\b|\bdocument\.write\b/);
      assert.doesNotMatch(src, RETIRED_HOST_RE, `${rel} must not reference retired host`);
      assert.doesNotMatch(src, TENANT_FIELD_RE, `${rel} must not expose tenant_org_id`);
    }
  });

  it("verifies CHROMEWEBSTORE.md completeness and package-extension.mjs --dry-run --strict", () => {
    const cws = readFileSync(join(EXT_DIR, "CHROMEWEBSTORE.md"), "utf8");
    const tsPkg = JSON.parse(readFileSync(join(REPO_ROOT, "sdks/typescript/package.json"), "utf8"));
    assert.match(cws, /^## Permissions Justification/m);
    assert.match(cws, /^## Privacy & Data Use/m);
    assert.match(cws, /^## Pre-Publish Review Checklist/m);
    assert.ok(cws.includes(tsPkg.version), `CHROMEWEBSTORE.md must reference current version ${tsPkg.version}`);

    const stdout = execFileSync(
      process.execPath,
      [join(EXT_DIR, "scripts/package-extension.mjs"), "--dry-run", "--strict"],
      { encoding: "utf8" },
    );
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.mode, "dry-run");
    assert.equal(parsed.valid, true);
    assert.deepEqual(parsed.missing ?? [], []);
    for (const required of [
      "manifest.json",
      "icons/icon-16.png",
      "icons/icon-48.png",
      "icons/icon-128.png",
      "src/core.mjs",
      "src/vertical-scanner.mjs",
      "src/api-client.mjs",
      "src/service-worker.mjs",
      "sidepanel/sidepanel.html",
      "sidepanel/sidepanel.js",
      "options/options.html",
      "options/options.js",
    ]) {
      assert.ok(parsed.included.includes(required), `Strict bundle must include ${required}`);
    }
    for (const forbidden of [
      "CHROMEWEBSTORE.md",
      "README.md",
      "README.vi.md",
      "package.json",
      "scripts/",
      "test/",
    ]) {
      assert.ok(parsed.excluded.includes(forbidden), `Strict bundle must exclude ${forbidden}`);
      assert.equal(parsed.included.includes(forbidden), false);
    }
  });
});
