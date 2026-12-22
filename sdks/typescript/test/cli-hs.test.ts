import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { runCli, type CliIo } from "../src/cli.js";
import type {
  HsCodeDetail,
  HsCodeSearchResponse,
  HsTariffCalculateResponse,
} from "../src/types.js";

function createCaptureIo(
  env: Record<string, string | undefined> = {},
  extra?: Partial<CliIo>
) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    env,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    ...extra,
  };
  return { io, out, err };
}

const NEVER_FETCH: typeof globalThis.fetch = async () => {
  throw new Error("Offline mode must not invoke fetch()");
};

async function withLoopbackServer(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch((err) => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            code: "INTERNAL_ERROR",
            message: err instanceof Error ? err.message : String(err),
          },
        })
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

describe("dos-law-check hs CLI subcommand", () => {
  it("prints hs usage text on --help and top-level --help", async () => {
    const hsHelp = createCaptureIo({}, { fetch: NEVER_FETCH });
    const code1 = await runCli(["hs", "--help"], hsHelp.io);
    assert.equal(code1, 0);
    assert.match(hsHelp.out.join("\n"), /dos-law-check hs --normalize/);
    assert.match(hsHelp.out.join("\n"), /dos-law-check hs search/);
    assert.match(hsHelp.out.join("\n"), /dos-law-check hs detail/);
    assert.match(hsHelp.out.join("\n"), /dos-law-check hs calc/);

    const topHelp = createCaptureIo({}, { fetch: NEVER_FETCH });
    const code2 = await runCli(["--help"], topHelp.io);
    assert.equal(code2, 0);
    assert.match(topHelp.out.join("\n"), /dos-law-check hs --normalize/);
  });

  it("normalizes valid HS codes offline via --normalize (plain and --json)", async () => {
    const plain = createCaptureIo({}, { fetch: NEVER_FETCH });
    const code1 = await runCli(["hs", "--normalize", "8471.30.20"], plain.io);
    assert.equal(code1, 0);
    assert.equal(plain.out.join("\n"), "84713020");
    assert.equal(plain.err.length, 0);

    const jsonCap = createCaptureIo({}, { fetch: NEVER_FETCH });
    const code2 = await runCli(
      ["hs", "--normalize", " 8471 30 ", "--json"],
      jsonCap.io
    );
    assert.equal(code2, 0);
    const parsed = JSON.parse(jsonCap.out.join("\n")) as Record<string, unknown>;
    assert.equal(parsed["valid"], true);
    assert.equal(parsed["code"], "847130");
    assert.equal(parsed["code_formatted"], "8471.30");
    assert.equal(parsed["level"], 6);
    assert.equal(parsed["chapter"], "84");
  });

  it("rejects invalid HS codes via --normalize (Unicode digits, letters, traversal, odd length)", async () => {
    const invalidInputs = [
      "٨٤٧١٣٠٢٠", // Arabic-Indic Unicode digits
      "8471AB20", // letters
      "84..71", // path traversal
      "8471/30", // slash
      "847", // odd length
      "", // empty
    ];
    for (const bad of invalidInputs) {
      const cap = createCaptureIo({}, { fetch: NEVER_FETCH });
      const code = await runCli(["hs", "--normalize", bad], cap.io);
      assert.equal(code, 1, `expected exit 1 for invalid HS code: ${JSON.stringify(bad)}`);
      assert.match(cap.err.join("\n"), /invalid HS code/i);

      const capJson = createCaptureIo({}, { fetch: NEVER_FETCH });
      const codeJson = await runCli(["hs", "--normalize", bad, "--json"], capJson.io);
      assert.equal(codeJson, 1);
      const parsed = JSON.parse(capJson.out.join("\n")) as Record<string, unknown>;
      assert.equal(parsed["valid"], false);
      assert.equal(parsed["code"], null);
    }
  });

  it("runs hs search --mock --json offline with filters", async () => {
    const cap = createCaptureIo({}, { fetch: NEVER_FETCH });
    const code = await runCli(
      [
        "hs",
        "search",
        "laptop",
        "--chapter",
        "84",
        "--level",
        "8",
        "--regime",
        "EVFTA",
        "--as-of",
        "2026-12-21",
        "--page",
        "1",
        "--limit",
        "10",
        "--mock",
        "--json",
      ],
      cap.io
    );
    assert.equal(code, 0, cap.err.join("\n"));
    const data = JSON.parse(cap.out.join("\n")) as HsCodeSearchResponse;
    assert.equal(data.total, 1);
    assert.equal(data.page, 1);
    assert.equal(data.limit, 10);
    assert.equal(data.as_of, "2026-12-21");
    assert.equal(data.items[0]?.code, "84713020");
    assert.deepEqual(data.items[0]?.valid_range, ["2023-07-15", null]);

    const textCap = createCaptureIo({}, { fetch: NEVER_FETCH });
    const textCode = await runCli(["hs", "search", "coffee", "--mock"], textCap.io);
    assert.equal(textCode, 0);
    assert.match(textCap.out.join("\n"), /0901\.21\.10/);
  });

  it("runs hs detail --mock --json offline and rejects invalid HS codes", async () => {
    const cap = createCaptureIo({}, { fetch: NEVER_FETCH });
    const code = await runCli(
      ["hs", "detail", "8471.30.20", "--regime", "EVFTA", "--as-of", "2026-12-21", "--mock", "--json"],
      cap.io
    );
    assert.equal(code, 0, cap.err.join("\n"));
    const detail = JSON.parse(cap.out.join("\n")) as HsCodeDetail;
    assert.equal(detail.code, "84713020");
    assert.equal(detail.code_formatted, "8471.30.20");
    assert.deepEqual(detail.valid_range, ["2023-07-15", null]);
    assert.equal(detail.rates.length, 1);
    assert.equal(detail.rates[0]?.regime, "EVFTA");
    assert.deepEqual(detail.rates[0]?.valid_range, ["2026-01-01", "2026-12-31"]);

    // Non-FTA regime returns null best_preferential_rate and consistent NORMAL rate
    const normCap = createCaptureIo({}, { fetch: NEVER_FETCH });
    const normCode = await runCli(
      ["hs", "detail", "87032351", "--regime", "NORMAL", "--mock", "--json"],
      normCap.io
    );
    assert.equal(normCode, 0);
    const normDetail = JSON.parse(normCap.out.join("\n")) as HsCodeDetail;
    assert.equal(normDetail.rates[0]?.rate_pct, 68);
    assert.equal(normDetail.best_preferential_rate, null);

    // Text-mode detail output
    const detailTextCap = createCaptureIo({}, { fetch: NEVER_FETCH });
    const detailTextCode = await runCli(["hs", "detail", "8471.30.20", "--mock"], detailTextCap.io);
    assert.equal(detailTextCode, 0);
    assert.match(detailTextCap.out.join("\n"), /Tariff Rates:/);
    assert.match(detailTextCap.out.join("\n"), /EVFTA: 0%/);

    const badCap = createCaptureIo({}, { fetch: NEVER_FETCH });
    const badCode = await runCli(["hs", "detail", "84..71", "--mock", "--json"], badCap.io);
    assert.equal(badCode, 1);
    assert.match(badCap.err.join("\n"), /invalid HS code/i);
  });

  it("runs hs calc --mock --json offline and enforces USD --exchange-rate validation", async () => {
    const okCap = createCaptureIo({}, { fetch: NEVER_FETCH });
    const okCode = await runCli(
      [
        "hs",
        "calc",
        "8471.30.20",
        "--cif",
        "1000",
        "--currency",
        "USD",
        "--exchange-rate",
        "25400",
        "--regime",
        "EVFTA",
        "--vat",
        "10",
        "--sct",
        "0",
        "--as-of",
        "2026-12-21",
        "--mock",
        "--json",
      ],
      okCap.io
    );
    assert.equal(okCode, 0, okCap.err.join("\n"));
    const calc = JSON.parse(okCap.out.join("\n")) as HsTariffCalculateResponse;
    assert.equal(calc.hs_code, "84713020");
    assert.equal(calc.currency, "USD");
    assert.equal(calc.exchange_rate_vnd, 25400);
    assert.equal(calc.cif_value_vnd, 25400000);
    assert.equal(calc.import_duty_vnd, 0);
    assert.equal(calc.vat_rate_text, "10%");
    assert.equal(calc.vat_vnd, 2540000);
    assert.equal(calc.total_tax_vnd, 2540000);
    assert.equal(calc.landed_cost_vnd, 27940000);

    // Text-mode calc output includes Landed Cost and Notes
    const calcTextCap = createCaptureIo({}, { fetch: NEVER_FETCH });
    const calcTextCode = await runCli(
      ["hs", "calc", "8471.30.20", "--cif", "10000000", "--mock"],
      calcTextCap.io
    );
    assert.equal(calcTextCode, 0);
    assert.match(calcTextCap.out.join("\n"), /Landed Cost: 11000000 VND/);
    assert.match(calcTextCap.out.join("\n"), /Notes: Offline mock calculation/);

    // USD without --exchange-rate must fail with clear error
    const missingRateCap = createCaptureIo({}, { fetch: NEVER_FETCH });
    const missingRateCode = await runCli(
      ["hs", "calc", "8471.30.20", "--cif", "1000", "--currency", "USD", "--mock", "--json"],
      missingRateCap.io
    );
    assert.equal(missingRateCode, 1);
    assert.match(missingRateCap.err.join("\n"), /--exchange-rate is required/i);

    // Invalid HS code must fail
    const badHsCap = createCaptureIo({}, { fetch: NEVER_FETCH });
    const badHsCode = await runCli(
      ["hs", "calc", "BADCODE", "--cif", "1000000", "--mock"],
      badHsCap.io
    );
    assert.equal(badHsCode, 1);
    assert.match(badHsCap.err.join("\n"), /invalid HS code/i);

    // Negative CIF must fail
    const badCifCap = createCaptureIo({}, { fetch: NEVER_FETCH });
    const badCifCode = await runCli(
      ["hs", "calc", "84713020", "--cif", "-50", "--mock"],
      badCifCap.io
    );
    assert.equal(badCifCode, 1);
    assert.match(badCifCap.err.join("\n"), /--cif must be a finite positive number/i);
  });

  it("executes live loopback HTTP calls for hs search, hs detail, and hs calc with secret redaction", async () => {
    const apiKey = "dos_sk_live_hs_cli_secret_987654321";
    const seenRequests: Array<{ method: string; url: string; auth?: string; body?: Record<string, unknown> }> = [];

    await withLoopbackServer(
      async (req, res) => {
        const urlObj = new URL(req.url ?? "/", "http://127.0.0.1");
        const body = req.method === "POST" ? await readJsonBody(req) : undefined;
        seenRequests.push({
          method: req.method ?? "GET",
          url: `${urlObj.pathname}${urlObj.search}`,
          auth: req.headers.authorization,
          ...(body ? { body } : {}),
        });

        if (req.method === "GET" && urlObj.pathname === "/hs-codes") {
          const payload: HsCodeSearchResponse = {
            items: [
              {
                code: "84713020",
                code_formatted: "8471.30.20",
                parent_code: "847130",
                level: 8,
                chapter: "84",
                description_vi: "Máy tính xách tay",
                description_en: "Laptops",
                unit_vi: "Chiếc",
                unit_en: "Unit",
                source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
                source_url: "https://customs.gov.vn/index.jsp?pageId=5281",
                valid_range: ["2023-07-15", null],
                mfn_rate_pct: 0,
                mfn_rate_text: "0%",
                best_fta_regime: "EVFTA",
                best_fta_rate_pct: 0,
                best_fta_rate_text: "0%",
                best_fta_co_form: "EUR.1 / REX",
                updated_at: "2026-12-20T00:00:00.000Z",
              },
            ],
            total: 1,
            page: 1,
            limit: 5,
            as_of: "2026-12-21",
          };
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(payload));
          return;
        }

        if (req.method === "GET" && urlObj.pathname === "/hs-codes/84713020") {
          const payload: HsCodeDetail = {
            code: "84713020",
            code_formatted: "8471.30.20",
            parent_code: "847130",
            level: 8,
            chapter: "84",
            description_vi: "Máy tính xách tay",
            description_en: "Laptops",
            unit_vi: "Chiếc",
            unit_en: "Unit",
            source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
            source_url: "https://customs.gov.vn/index.jsp?pageId=5281",
            valid_range: ["2023-07-15", null],
            updated_at: "2026-12-20T00:00:00.000Z",
            as_of: "2026-12-21",
            breadcrumb: [],
            children: [],
            rates: [],
          };
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(payload));
          return;
        }

        if (req.method === "POST" && urlObj.pathname === "/hs-codes/calculate") {
          const payload: HsTariffCalculateResponse = {
            hs_code: "84713020",
            code_formatted: "8471.30.20",
            description_vi: "Máy tính xách tay",
            regime: "EVFTA",
            co_form: "EUR.1 / REX",
            as_of: "2026-12-21",
            cif_value: 1000,
            currency: "USD",
            exchange_rate_vnd: 25400,
            cif_value_vnd: 25400000,
            import_duty_rate_pct: 0,
            import_duty_rate_text: "0%",
            import_duty_vnd: 0,
            sct_rate_pct: 0,
            sct_vnd: 0,
            vat_rate_pct: 10,
            vat_rate_text: "10%",
            vat_vnd: 2540000,
            total_tax_vnd: 2540000,
            landed_cost_vnd: 27940000,
            source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
            notes: null,
          };
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(payload));
          return;
        }

        res.writeHead(404, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            error: {
              code: "NOT_FOUND",
              message: `Not found for key ${apiKey}`,
            },
          })
        );
      },
      async (baseUrl) => {
        // 1. Live search
        const sCap = createCaptureIo({ DOS_API_KEY: apiKey });
        const sCode = await runCli(
          ["hs", "search", "laptop", "--chapter", "84", "--limit", "5", "--base-url", baseUrl, "--json"],
          sCap.io
        );
        assert.equal(sCode, 0, sCap.err.join("\n"));
        const sData = JSON.parse(sCap.out.join("\n")) as HsCodeSearchResponse;
        assert.equal(sData.items[0]?.code, "84713020");

        // 2. Live detail (normalizes 8471.30.20 -> /hs-codes/84713020)
        const dCap = createCaptureIo({ DOS_API_KEY: apiKey });
        const dCode = await runCli(
          ["hs", "detail", "8471.30.20", "--regime", "EVFTA", "--base-url", baseUrl, "--json"],
          dCap.io
        );
        assert.equal(dCode, 0, dCap.err.join("\n"));
        const dData = JSON.parse(dCap.out.join("\n")) as HsCodeDetail;
        assert.equal(dData.code, "84713020");

        // 3. Live calc
        const cCap = createCaptureIo({ DOS_API_KEY: apiKey });
        const cCode = await runCli(
          [
            "hs",
            "calc",
            "8471.30.20",
            "--cif",
            "1000",
            "--currency",
            "USD",
            "--exchange-rate",
            "25400",
            "--regime",
            "EVFTA",
            "--base-url",
            baseUrl,
            "--json",
          ],
          cCap.io
        );
        assert.equal(cCode, 0, cCap.err.join("\n"));
        const cData = JSON.parse(cCap.out.join("\n")) as HsTariffCalculateResponse;
        assert.equal(cData.landed_cost_vnd, 27940000);

        // 4. Secret redaction on 404 error
        const errCap = createCaptureIo({ DOS_API_KEY: apiKey });
        const errCode = await runCli(
          ["hs", "detail", "99999999", "--base-url", baseUrl],
          errCap.io
        );
        assert.equal(errCode, 1);
        assert.ok(!(errCap.out.join("\n") + errCap.err.join("\n")).includes(apiKey));

        assert.equal(seenRequests[0]?.method, "GET");
        assert.match(seenRequests[0]?.url ?? "", /^\/hs-codes\?.*q=laptop/);
        assert.equal(seenRequests[0]?.auth, `Bearer ${apiKey}`);
        assert.equal(seenRequests[1]?.url, "/hs-codes/84713020?regime=EVFTA");
        assert.equal(seenRequests[2]?.method, "POST");
        assert.equal(seenRequests[2]?.url, "/hs-codes/calculate");
        assert.equal(seenRequests[2]?.body?.["hs_code"], "84713020");
        assert.equal(seenRequests[2]?.body?.["currency"], "USD");
        assert.equal(seenRequests[2]?.body?.["exchange_rate_vnd"], 25400);
      }
    );
  });
});
