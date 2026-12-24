import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_WEBHOOK_SECRET,
  MAX_CATALOG_Q_LENGTH,
  MAX_PROCEDURE_PAGE_SIZE,
  NON_PROFESSIONAL_ADVICE_DISCLAIMER,
  signLegalWatchWebhook,
  startDemoServer,
} from "./demo-server.mjs";

/**
 * Redact sensitive tokens, HMAC signatures, bearer tokens, and known secrets
 * before emitting walkthrough reports to stdout or CI logs.
 */
export function redactSecrets(input, extraSecrets = []) {
  let output = String(input);
  for (const secret of extraSecrets) {
    if (typeof secret === "string" && secret.length > 0) {
      output = output.split(secret).join("[REDACTED_SECRET]");
    }
  }
  output = output.replace(/\bdos_sk_[A-Za-z0-9_-]{8,}\b/g, "dos_sk_[REDACTED]");
  output = output.replace(/\bv1=[0-9a-f]{64}\b/gi, "v1=[REDACTED_HMAC]");
  output = output.replace(
    /(Authorization\s*:\s*Bearer\s+)[^\s"']+/gi,
    "$1[REDACTED_TOKEN]"
  );
  return output;
}

async function runStep(name, fn) {
  const startedAt = performance.now();
  try {
    const details = await fn();
    return {
      name,
      status: "passed",
      duration_ms: Number((performance.now() - startedAt).toFixed(2)),
      details: details ?? {},
    };
  } catch (err) {
    return {
      name,
      status: "failed",
      duration_ms: Number((performance.now() - startedAt).toFixed(2)),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function executeScenario(id, title, scriptFile, stepRunners) {
  const startedAt = performance.now();
  const steps = [];
  for (const [stepName, fn] of stepRunners) {
    const result = await runStep(stepName, fn);
    steps.push(result);
  }
  const passed = steps.every((step) => step.status === "passed");
  return {
    id,
    title,
    script: scriptFile,
    status: passed ? "passed" : "failed",
    duration_ms: Number((performance.now() - startedAt).toFixed(2)),
    steps,
  };
}

/**
 * Starts demo-server.mjs on an ephemeral loopback port (127.0.0.1:0), executes
 * all 5 walkthrough scenarios end-to-end, and cleanly shuts down in `finally`.
 */
export async function runWalkthroughScenarios(options = {}) {
  const webhookSecret = options.webhookSecret ?? DEFAULT_WEBHOOK_SECRET;
  const server = await startDemoServer({
    host: "127.0.0.1",
    port: 0,
    siteDir: options.siteDir,
    webhookSecret,
  });

  const startedAt = performance.now();
  try {
    const baseUrl = server.baseUrl;

    // Scenario 01: Docs Portal Explorer & Static Security Headers
    const scenario01 = await executeScenario(
      "01-docs-portal-explorer",
      "Docs Portal Explorer & Static Preview Security",
      "scenarios/01-docs-portal-explorer.spec.mjs.example",
      [
        [
          "GET /healthz reports offline-demo readiness",
          async () => {
            const res = await fetch(`${baseUrl}/healthz`);
            assert.equal(res.status, 200);
            assert.equal(res.headers.get("x-content-type-options"), "nosniff");
            assert.ok(res.headers.get("content-security-policy")?.includes("default-src 'self'"));
            const body = await res.json();
            assert.equal(body.status, "ok");
            assert.equal(body.mode, "offline-demo");
            return { http_status: res.status, mode: body.mode };
          },
        ],
        [
          "GET / serves bilingual site/index.html with interactive playground controls",
          async () => {
            const res = await fetch(`${baseUrl}/`);
            assert.equal(res.status, 200);
            assert.equal(res.headers.get("x-content-type-options"), "nosniff");
            assert.equal(res.headers.get("x-frame-options"), "DENY");
            assert.ok(res.headers.get("content-security-policy"));
            const html = await res.text();
            for (const marker of [
              'data-lang="vi"',
              'data-lang="en"',
              'id="interactive-tools"',
              'id="snippet-generator"',
              'id="uri-inspector-output"',
              'id="wh-tester-output"',
            ]) {
              assert.ok(html.includes(marker), `Expected marker ${marker} in site/index.html`);
            }
            return { http_status: res.status, bytes: Buffer.byteLength(html, "utf8") };
          },
        ],
        [
          "GET /%2e%2e/package.json rejects path traversal",
          async () => {
            // Use raw node:http so WHATWG URL normalization in fetch() does not
            // collapse /%2e%2e/ before the request reaches the server.
            const status = await new Promise((resolvePromise, rejectPromise) => {
              const req = http.request(
                {
                  host: "127.0.0.1",
                  port: server.port,
                  method: "GET",
                  path: "/%2e%2e/package.json",
                },
                (res) => {
                  res.resume();
                  res.on("end", () => resolvePromise(res.statusCode));
                }
              );
              req.on("error", rejectPromise);
              req.end();
            });
            assert.ok(
              status === 400 || status === 403,
              `Expected 400 or 403 for traversal, got ${status}`
            );
            return { http_status: status };
          },
        ],
      ]
    );

    // Scenario 02: Legal Search & Catalog Degraded Mode
    const scenario02 = await executeScenario(
      "02-legal-search-and-catalog-degraded",
      "Legal Search EvidencePack & Catalog Degraded Mode",
      "scenarios/02-legal-search-and-catalog-degraded.spec.mjs.example",
      [
        [
          "GET /api/law/search returns EvidencePack with canonical node_uri",
          async () => {
            const res = await fetch(
              `${baseUrl}/api/law/search?q=${encodeURIComponent("thoi gio lam viec")}`
            );
            assert.equal(res.status, 200);
            const data = await res.json();
            assert.equal(data.answer_mode, "evidence_pack");
            assert.ok(Array.isArray(data.evidence) && data.evidence.length >= 1);
            assert.match(data.evidence[0].node_uri, /^vn\/luat\/2019\//);
            return { http_status: res.status, evidence_count: data.evidence.length };
          },
        ],
        [
          "GET /api/law/catalog rejects q > 160 chars with 400 and Cache-Control: no-store",
          async () => {
            const longQ = "a".repeat(MAX_CATALOG_Q_LENGTH + 1);
            const res = await fetch(`${baseUrl}/api/law/catalog?q=${longQ}`);
            assert.equal(res.status, 400);
            assert.equal(res.headers.get("cache-control"), "no-store");
            const data = await res.json();
            assert.equal(data.error?.code, "INVALID_QUERY_PARAM");
            return { http_status: res.status, error_code: data.error.code };
          },
        ],
        [
          "GET /api/law/catalog degraded mode sets degraded: true and Cache-Control: no-store",
          async () => {
            const res = await fetch(
              `${baseUrl}/api/law/catalog?q=lao+dong&simulate_degraded=1`
            );
            assert.equal(res.status, 200);
            assert.equal(res.headers.get("cache-control"), "no-store");
            const data = await res.json();
            assert.equal(data.degraded, true);
            assert.ok(data.warnings.includes("CATALOG_SEARCH_DEGRADED"));
            return {
              http_status: res.status,
              degraded: data.degraded,
              cache_control: res.headers.get("cache-control"),
            };
          },
        ],
      ]
    );

    // Scenario 03: Templates (.docx) & VBHN Consolidation Badge
    const scenario03 = await executeScenario(
      "03-templates-and-vbhn-badge",
      "Legal Templates (.docx) & VBHN Consolidation Badge",
      "scenarios/03-templates-and-vbhn-badge.spec.mjs.example",
      [
        [
          "GET /api/law/effectiveness exposes VBHN badge for vn/vbhn/* documents",
          async () => {
            const res = await fetch(
              `${baseUrl}/api/law/effectiveness?doc_uri=${encodeURIComponent("vn/vbhn/2023/15-vbhn-vpqh")}`
            );
            assert.equal(res.status, 200);
            const data = await res.json();
            assert.equal(data.doc_type, "vbhn");
            assert.equal(data.consolidation_type, "vbhn");
            assert.equal(data.vbhn_badge?.badge_code, "VBHN");
            assert.equal(data.vbhn_badge?.non_normative_notice, true);
            return {
              http_status: res.status,
              badge_code: data.vbhn_badge.badge_code,
            };
          },
        ],
        [
          "GET /api/law/templates lists downloadable .docx legal templates",
          async () => {
            const res = await fetch(`${baseUrl}/api/law/templates`);
            assert.equal(res.status, 200);
            const data = await res.json();
            assert.ok(Array.isArray(data.items) && data.items.length >= 2);
            assert.equal(data.items[0].format, "docx");
            return { http_status: res.status, templates_count: data.items.length };
          },
        ],
        [
          "GET /api/law/templates/tpl-hdld-2026/download returns PKZIP-framed .docx",
          async () => {
            const res = await fetch(
              `${baseUrl}/api/law/templates/tpl-hdld-2026/download`
            );
            assert.equal(res.status, 200);
            assert.equal(
              res.headers.get("content-type"),
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            );
            assert.match(
              res.headers.get("content-disposition") ?? "",
              /tpl-hdld-2026\.docx/
            );
            const bytes = new Uint8Array(await res.arrayBuffer());
            assert.ok(bytes.length > 64);
            // PK\x03\x04 ZIP local file header signature
            assert.deepEqual(Array.from(bytes.slice(0, 4)), [0x50, 0x4b, 0x03, 0x04]);
            return { http_status: res.status, bytes: bytes.length };
          },
        ],
      ]
    );

    // Scenario 04: Legal Watch Webhook HMAC-SHA256 & Replay Cache
    const deliveryId = randomUUID();
    const validTimestamp = String(Math.floor(Date.now() / 1000));
    const webhookBody = JSON.stringify({
      event_type: "legal.obligation.impacted",
      delivery_id: deliveryId,
      occurred_at: new Date().toISOString(),
      doc_uri: "vn/luat/2019/45-2019-qh14",
      node_uri: "vn/luat/2019/45-2019-qh14/art-105",
      doc_number: "45/2019/QH14",
      domains: ["labor"],
      effective_from: "2026-01-01",
      affected_entity_profiles: ["vn-enterprise-standard"],
      gold_verified: true,
    });
    const validSignature = signLegalWatchWebhook({
      secret: webhookSecret,
      timestamp: validTimestamp,
      rawBody: webhookBody,
    });

    const scenario04 = await executeScenario(
      "04-legal-watch-webhook-replay",
      "Legal Watch Webhook HMAC-SHA256 Verification & Replay Cache",
      "scenarios/04-legal-watch-webhook-replay.spec.mjs.example",
      [
        [
          "POST /api/law/webhooks/legal-watch rejects tampered signature (401)",
          async () => {
            const res = await fetch(`${baseUrl}/api/law/webhooks/legal-watch`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-DOS-Legal-Timestamp": validTimestamp,
                "X-DOS-Legal-Delivery-Id": deliveryId,
                "X-DOS-Legal-Signature": `v1=${"0".repeat(64)}`,
              },
              body: webhookBody,
            });
            assert.equal(res.status, 401);
            const data = await res.json();
            assert.equal(data.error?.code, "WEBHOOK_SIGNATURE_INVALID");
            return { http_status: res.status, error_code: data.error.code };
          },
        ],
        [
          "POST /api/law/webhooks/legal-watch rejects expired timestamp (401)",
          async () => {
            const expiredTs = String(Math.floor(Date.now() / 1000) - 600);
            const expiredSig = signLegalWatchWebhook({
              secret: webhookSecret,
              timestamp: expiredTs,
              rawBody: webhookBody,
            });
            const res = await fetch(`${baseUrl}/api/law/webhooks/legal-watch`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-DOS-Legal-Timestamp": expiredTs,
                "X-DOS-Legal-Delivery-Id": deliveryId,
                "X-DOS-Legal-Signature": expiredSig,
              },
              body: webhookBody,
            });
            assert.equal(res.status, 401);
            const data = await res.json();
            assert.equal(data.error?.code, "WEBHOOK_REPLAY_EXPIRED");
            return { http_status: res.status, error_code: data.error.code };
          },
        ],
        [
          "POST /api/law/webhooks/legal-watch accepts valid HMAC-SHA256 delivery (duplicate: false)",
          async () => {
            const res = await fetch(`${baseUrl}/api/law/webhooks/legal-watch`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-DOS-Legal-Timestamp": validTimestamp,
                "X-DOS-Legal-Delivery-Id": deliveryId,
                "X-DOS-Legal-Signature": validSignature,
              },
              body: webhookBody,
            });
            assert.equal(res.status, 200);
            const data = await res.json();
            assert.equal(data.received, true);
            assert.equal(data.duplicate, false);
            assert.equal(res.headers.get("x-dos-demo-replay-hit"), "false");
            return {
              http_status: res.status,
              duplicate: data.duplicate,
              delivery_id: data.delivery_id,
            };
          },
        ],
        [
          "POST /api/law/webhooks/legal-watch detects replay of same Delivery-Id (duplicate: true)",
          async () => {
            const res = await fetch(`${baseUrl}/api/law/webhooks/legal-watch`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-DOS-Legal-Timestamp": validTimestamp,
                "X-DOS-Legal-Delivery-Id": deliveryId,
                "X-DOS-Legal-Signature": validSignature,
              },
              body: webhookBody,
            });
            assert.equal(res.status, 200);
            const data = await res.json();
            assert.equal(data.received, true);
            assert.equal(data.duplicate, true);
            assert.equal(res.headers.get("x-dos-demo-replay-hit"), "true");
            return {
              http_status: res.status,
              duplicate: data.duplicate,
              replay_hit: res.headers.get("x-dos-demo-replay-hit"),
            };
          },
        ],
      ]
    );

    // Scenario 05: HS Tariff & TTHC Drift Walkthrough
    const scenario05 = await executeScenario(
      "05-hs-and-tthc",
      "HS Tariff & TTHC Drift Walkthrough",
      "scenarios/05-hs-and-tthc.spec.mjs.example",
      [
        [
          "GET /api/law/hs-codes returns Vietnam HS nomenclature with MFN & EVFTA tariff highlights",
          async () => {
            const res = await fetch(
              `${baseUrl}/api/law/hs-codes?q=${encodeURIComponent("cà phê")}&chapter=09&as_of=2026-01-15`
            );
            assert.equal(res.status, 200);
            assert.equal(res.headers.get("cache-control"), "no-store");
            const data = await res.json();
            assert.ok(Array.isArray(data.items) && data.items.length >= 1);
            assert.equal(data.items[0].code, "09012110");
            assert.equal(data.items[0].best_fta_regime, "EVFTA");
            assert.equal(data.items[0].best_fta_rate_pct, 0);
            return { http_status: res.status, hs_code: data.items[0].code };
          },
        ],
        [
          "GET /api/law/hs-codes/09012110 returns full tariff schedule with C/O form and EN/VI disclaimer",
          async () => {
            const res = await fetch(
              `${baseUrl}/api/law/hs-codes/09012110?regime=EVFTA&as_of=2026-01-15`
            );
            assert.equal(res.status, 200);
            const data = await res.json();
            assert.equal(data.code, "09012110");
            const evfta = data.rates.find((r) => r.regime === "EVFTA");
            assert.equal(evfta?.rate_pct, 0);
            assert.equal(evfta?.co_form, "EUR.1");
            assert.ok(typeof data.disclaimer?.en === "string" && /not legal/i.test(data.disclaimer.en));
            assert.ok(
              typeof data.disclaimer?.vi === "string" && data.disclaimer.vi.includes("tư vấn pháp lý")
            );
            return { http_status: res.status, co_form: evfta.co_form };
          },
        ],
        [
          "POST /api/law/hs-codes/calculate compares MFN (default) vs EVFTA landed cost in VND",
          async () => {
            const mfnRes = await fetch(`${baseUrl}/api/law/hs-codes/calculate`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                hs_code: "09012110",
                cif_value: 10_000,
                currency: "USD",
                exchange_rate_vnd: 25_000,
                as_of: "2026-01-15",
              }),
            });
            assert.equal(mfnRes.status, 200);
            const mfn = await mfnRes.json();
            assert.equal(mfn.regime, "MFN");
            assert.equal(mfn.cif_value_vnd, 250_000_000);
            assert.equal(mfn.import_duty_vnd, 37_500_000);
            assert.equal(mfn.vat_vnd, 28_750_000);
            assert.equal(mfn.total_tax_vnd, 66_250_000);
            assert.equal(mfn.landed_cost_vnd, 316_250_000);
            assert.equal(mfn.source_doc_uri, "vn/nd/2023/26-2023-nd-cp");

            const evftaRes = await fetch(`${baseUrl}/api/law/hs-codes/calculate`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                hs_code: "09012110",
                cif_value: 10_000,
                currency: "USD",
                exchange_rate_vnd: 25_000,
                regime: "EVFTA",
                as_of: "2026-01-15",
              }),
            });
            assert.equal(evftaRes.status, 200);
            const evfta = await evftaRes.json();
            assert.equal(evfta.regime, "EVFTA");
            assert.equal(evfta.co_form, "EUR.1");
            assert.equal(evfta.import_duty_vnd, 0);
            assert.equal(evfta.vat_vnd, 25_000_000);
            assert.equal(evfta.total_tax_vnd, 25_000_000);
            assert.equal(evfta.landed_cost_vnd, 275_000_000);
            assert.ok(evfta.landed_cost_vnd < mfn.landed_cost_vnd);
            return {
              http_status: evftaRes.status,
              mfn_total_tax_vnd: mfn.total_tax_vnd,
              evfta_total_tax_vnd: evfta.total_tax_vnd,
            };
          },
        ],
        [
          "GET /api/law/procedures enforces page_size <= 50 guardrail and lists DVCQG TTHC records",
          async () => {
            const overflowRes = await fetch(
              `${baseUrl}/api/law/procedures?page_size=${MAX_PROCEDURE_PAGE_SIZE + 1}`
            );
            assert.equal(overflowRes.status, 400);
            assert.equal(overflowRes.headers.get("cache-control"), "no-store");

            const listRes = await fetch(
              `${baseUrl}/api/law/procedures?q=${encodeURIComponent("doanh nghiệp")}&page_size=5`
            );
            assert.equal(listRes.status, 200);
            const data = await listRes.json();
            assert.ok(Array.isArray(data.items) && data.items.length >= 1);
            assert.equal(data.items[0].procedure_code, "1.000123");
            assert.equal(data.items[0].has_drift_alert, true);
            return { http_status: listRes.status, total_items: data.pagination.total_items };
          },
        ],
        [
          "GET /api/law/procedures/1.000123 exposes deterministic legal-basis drift alert and EN/VI disclaimer",
          async () => {
            const res = await fetch(
              `${baseUrl}/api/law/procedures/1.000123?as_of_date=2026-01-15`
            );
            assert.equal(res.status, 200);
            const data = await res.json();
            assert.equal(data.procedure_code, "1.000123");
            assert.equal(data.has_drift_alert, true);
            assert.ok(Array.isArray(data.legal_bases) && data.legal_bases.length >= 1);
            const drifted = data.legal_bases.filter((b) => b.drift_alert === true);
            assert.ok(drifted.length >= 1);
            assert.equal(drifted[0].effectiveness_status, "expired");
            assert.equal(drifted[0].drift_severity, "expired");
            assert.ok(typeof drifted[0].drift_message === "string" && drifted[0].drift_message.length > 0);
            assert.ok(typeof data.disclaimer?.en === "string" && /not legal/i.test(data.disclaimer.en));
            assert.ok(
              typeof data.disclaimer?.vi === "string" && data.disclaimer.vi.includes("tư vấn pháp lý")
            );
            return {
              http_status: res.status,
              drifted_legal_bases: drifted.length,
            };
          },
        ],
      ]
    );

    const scenarios = [scenario01, scenario02, scenario03, scenario04, scenario05];
    const passedCount = scenarios.filter((s) => s.status === "passed").length;

    const rawReport = {
      schema_version: "1.0.0",
      runner: "dos-law-playwright-demos",
      mode: "offline-deterministic",
      generated_at: new Date().toISOString(),
      total_scenarios: scenarios.length,
      passed_scenarios: passedCount,
      failed_scenarios: scenarios.length - passedCount,
      all_passed: passedCount === scenarios.length,
      duration_ms: Number((performance.now() - startedAt).toFixed(2)),
      disclaimer: NON_PROFESSIONAL_ADVICE_DISCLAIMER,
      scenarios,
    };

    // Guarantee secret redaction on serialized report
    return JSON.parse(redactSecrets(JSON.stringify(rawReport), [webhookSecret]));
  } finally {
    await server.close();
  }
}

export function formatMarkdownReport(report) {
  const lines = [
    "# DOS/Luat Playwright Demo Walkthrough Report",
    "",
    `- **Mode:** \`${report.mode}\``,
    `- **Result:** ${report.passed_scenarios}/${report.total_scenarios} scenarios passed (${report.all_passed ? "PASS" : "FAIL"})`,
    `- **Duration:** ${report.duration_ms} ms`,
    "",
    "| # | Scenario | Status | Steps | Duration (ms) | Playwright Script |",
    "| --- | --- | --- | --- | --- | --- |",
  ];

  report.scenarios.forEach((scenario, idx) => {
    const passedSteps = scenario.steps.filter((s) => s.status === "passed").length;
    const statusBadge = scenario.status === "passed" ? "PASS" : "FAIL";
    lines.push(
      `| ${idx + 1} | ${scenario.title} | **${statusBadge}** | ${passedSteps}/${scenario.steps.length} | ${scenario.duration_ms} | \`${scenario.script}\` |`
    );
  });

  lines.push("");
  for (const scenario of report.scenarios) {
    lines.push(`## ${scenario.id} — ${scenario.title}`);
    lines.push("");
    for (const step of scenario.steps) {
      const mark = step.status === "passed" ? "[x]" : "[ ]";
      const suffix = step.error ? ` — Error: ${step.error}` : ` (${step.duration_ms} ms)`;
      lines.push(`- ${mark} ${step.name}${suffix}`);
    }
    lines.push("");
  }

  lines.push("");
  if (report.disclaimer?.en) {
    lines.push(`> **Disclaimer (EN):** ${report.disclaimer.en}`);
  }
  if (report.disclaimer?.vi) {
    lines.push(`> **Miễn trừ (VI):** ${report.disclaimer.vi}`);
  }
  lines.push("");

  return redactSecrets(lines.join("\n"));
}

// CLI entry point
const isDirectRun =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const args = new Set(process.argv.slice(2));
  const useJson = args.has("--json");
  const report = await runWalkthroughScenarios();
  if (useJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatMarkdownReport(report));
  }
  process.exit(report.all_passed ? 0 : 1);
}
