import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  classifyHsCodeDetail,
  classifyProcedureDetail,
  formatHsCodeDigits,
  isAllowedEndpointUrl,
  isSafeHttpsSourceUrl,
  isSsrfBlockedHost,
  isValidDvcqgSourceUrl,
  isValidHsCode,
  isValidMst,
  isValidProcedureCodeOrSlug,
  NON_PROFESSIONAL_ADVICE_DISCLAIMER,
  normalizeHsCodeInput,
  OFFLINE_HS_CODE_FIXTURES,
  OFFLINE_PROCEDURE_FIXTURES,
  parseActionInputs,
  parseHsCodesInput,
  parseProcedureCodesInput,
  redactSecrets,
  renderStepSummary,
  runAction,
} from "./run-action.mjs";

describe("actions/vendor-risk-gate HS/FTA & TTHC validators and security guards", () => {
  it("normalizes and validates 2/4/6/8-digit Vietnam HS codes and rejects malformed inputs", () => {
    assert.equal(normalizeHsCodeInput("8471.30.20"), "84713020");
    assert.equal(normalizeHsCodeInput("8471 30 20"), "84713020");
    assert.equal(normalizeHsCodeInput("090121"), "090121");
    assert.equal(normalizeHsCodeInput("0901"), "0901");
    assert.equal(normalizeHsCodeInput("09"), "09");
    assert.equal(formatHsCodeDigits("84713020"), "8471.30.20");
    assert.equal(formatHsCodeDigits("090121"), "0901.21");
    assert.equal(formatHsCodeDigits("0901"), "0901");
    assert.equal(isValidHsCode("8471.30.20"), true);

    assert.equal(normalizeHsCodeInput("123"), null);
    assert.equal(normalizeHsCodeInput("8471302099"), null);
    assert.equal(normalizeHsCodeInput("8471.30.2A"), null);
    assert.equal(normalizeHsCodeInput("../84713020"), null);
    assert.equal(normalizeHsCodeInput("8471..30"), null);
    assert.equal(normalizeHsCodeInput("84713020\n"), null);
    assert.equal(isValidHsCode("bad-hs"), false);
  });

  it("validates DVCQG TTHC procedure codes/slugs and rejects path traversal or injection", () => {
    assert.equal(isValidProcedureCodeOrSlug("1.004912"), true);
    assert.equal(isValidProcedureCodeOrSlug("2.002043.H26"), true);
    assert.equal(isValidProcedureCodeOrSlug("1-002044-dang-ky-thanh-lap-doanh-nghiep"), true);

    assert.equal(isValidProcedureCodeOrSlug("../etc/passwd"), false);
    assert.equal(isValidProcedureCodeOrSlug("1.004912..evil"), false);
    assert.equal(isValidProcedureCodeOrSlug("1.004912/extra"), false);
    assert.equal(isValidProcedureCodeOrSlug("1.004912?foo=bar"), false);
    assert.equal(isValidProcedureCodeOrSlug("1.004912 with space"), false);
    assert.equal(isValidProcedureCodeOrSlug("-starts-with-dash"), false);
    assert.equal(isValidProcedureCodeOrSlug(""), false);
  });

  it("enforces strict https://dichvucong.gov.vn/ URL allowlist and SSRF guards", () => {
    assert.equal(
      isValidDvcqgSourceUrl(
        "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004912"
      ),
      true
    );
    assert.equal(isValidDvcqgSourceUrl("http://dichvucong.gov.vn/p/home"), false);
    assert.equal(isValidDvcqgSourceUrl("https://evil.dichvucong.gov.vn/p/home"), false);
    assert.equal(isValidDvcqgSourceUrl("https://dichvucong.gov.vn.evil.com/p/home"), false);
    assert.equal(isValidDvcqgSourceUrl("https://user:pass@dichvucong.gov.vn/p/home"), false);
    assert.equal(isValidDvcqgSourceUrl("https://dichvucong.gov.vn:8443/p/home"), false);

    assert.equal(isAllowedEndpointUrl("https://api.dos.ai/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://127.0.0.1:8787/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://localhost:8787/v1/law"), true);
    assert.equal(isAllowedEndpointUrl("http://169.254.169.254/latest/meta-data"), false);
    assert.equal(isAllowedEndpointUrl("https://169.254.169.254/latest/meta-data"), false);
    assert.equal(isAllowedEndpointUrl("https://metadata.google.internal/computeMetadata"), false);
    assert.equal(isAllowedEndpointUrl("https://10.0.0.1/v1/law"), false);
    assert.equal(isAllowedEndpointUrl("https://[::ffff:169.254.169.254]/v1/law"), false);
    assert.equal(isAllowedEndpointUrl("https://2852039166/v1/law"), false);
    assert.equal(isSsrfBlockedHost("192.168.1.10"), true);
    assert.equal(isSafeHttpsSourceUrl("https://vbpl.vn/tw/Pages/home.aspx"), true);
    assert.equal(isSafeHttpsSourceUrl("http://vbpl.vn/tw/Pages/home.aspx"), false);
    assert.equal(isSafeHttpsSourceUrl("https://169.254.169.254/meta"), false);
  });

  it("deduplicates parsed HS and procedure inputs and validates action input combinations", () => {
    const hsItems = parseHsCodesInput("8471.30.20, 84713020\n0901.21.10");
    assert.equal(hsItems.length, 2);
    assert.equal(hsItems[0].normalized, "84713020");
    assert.equal(hsItems[1].normalized, "09012110");

    const procItems = parseProcedureCodesInput("1.004912\n2.002043.H26; 1.004912");
    assert.equal(procItems.length, 2);
    assert.deepEqual(
      procItems.map((p) => p.codeOrSlug),
      ["1.004912", "2.002043.H26"]
    );

    // Backward-compatible: MST-only still works
    const mstOnly = parseActionInputs({ INPUT_TAX_IDS: "0101234567" });
    assert.equal(mstOnly.taxIdsRaw, "0101234567");
    assert.equal(mstOnly.hsCodesRaw, undefined);
    assert.equal(mstOnly.procedureCodesRaw, undefined);

    // Opt-in HS-only or procedure-only works
    const hsOnly = parseActionInputs({
      INPUT_HS_CODES: "8471.30.20",
      INPUT_AS_OF_DATE: "2026-07-15",
    });
    assert.equal(hsOnly.hsCodesRaw, "8471.30.20");
    assert.equal(hsOnly.asOfDate, "2026-07-15");

    // Rejects invalid as-of-date
    assert.throws(
      () => parseActionInputs({ INPUT_HS_CODES: "84713020", INPUT_AS_OF_DATE: "2026-02-30" }),
      /Invalid 'as-of-date'/
    );

    // Rejects empty inputs
    assert.throws(
      () => parseActionInputs({}),
      /At least one of 'manifest-path', 'tax-ids', 'hs-codes', or 'procedure-codes'/
    );

    assert.equal(isValidMst("0101234567"), true);
    assert.ok(OFFLINE_HS_CODE_FIXTURES["84713020"]);
    assert.ok(OFFLINE_PROCEDURE_FIXTURES["1.004602"]);
    assert.ok(OFFLINE_PROCEDURE_FIXTURES["1.001193"]);
  });

  it("classifies HS code detail and TTHC procedure detail payloads strictly", () => {
    const validHs = classifyHsCodeDetail(
      {
        code: "84713020",
        code_formatted: "8471.30.20",
        description_vi: "Máy tính xách tay",
        valid_range: ["2023-07-15", null],
        rates: [{ regime: "MFN", rate_pct: 0 }],
        best_preferential_rate: { regime: "EVFTA", rate_pct: 0 },
        source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
      },
      "84713020",
      "2026-07-15"
    );
    assert.equal(validHs.status, "VALID");
    assert.equal(validHs.riskLevel, "low");
    assert.ok(validHs.detail.includes("MFN 0%"));
    assert.ok(validHs.detail.includes("EVFTA 0%"));

    const expiredHs = classifyHsCodeDetail(
      {
        code: "84713020",
        valid_range: ["2020-01-01", "2025-01-01"],
      },
      "84713020",
      "2026-07-15"
    );
    assert.equal(expiredHs.status, "EXPIRED");
    assert.equal(expiredHs.riskLevel, "high");

    assert.throws(
      () => classifyHsCodeDetail({ code: "09012110", valid_range: null }, "84713020"),
      /Malformed or mismatched HsCodeDetail/
    );
    assert.throws(
      () => classifyHsCodeDetail({ code: "84713020" }, "84713020"),
      /Malformed or missing valid_range/
    );
    const nullRangeHs = classifyHsCodeDetail(
      { code: "84713020", valid_range: null },
      "84713020"
    );
    assert.equal(nullRangeHs.status, "VALID");
    assert.ok(nullRangeHs.detail.includes("valid_range unspecified"));

    assert.throws(
      () =>
        classifyProcedureDetail(
          {
            source_url: "https://dichvucong.gov.vn/p/home",
            state: "active",
            has_drift_alert: false,
            legal_bases: [],
          },
          "1.004912"
        ),
      /Missing or empty procedure_code/
    );
    assert.throws(
      () =>
        classifyProcedureDetail(
          {
            procedure_code: "1.004912",
            source_url: "https://dichvucong.gov.vn/p/home",
            has_drift_alert: false,
            legal_bases: [],
          },
          "1.004912"
        ),
      /Missing or empty procedure state/
    );

    const driftedProc = classifyProcedureDetail(
      {
        procedure_code: "2.002043",
        name: "Đăng ký thành lập công ty cổ phần",
        state: "active",
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
        has_drift_alert: true,
        legal_bases: [
          {
            doc_number: "01/2021/NĐ-CP",
            drift_alert: true,
            drift_severity: "amended",
            drift_message: "Amended by newer decree",
          },
        ],
      },
      "2.002043"
    );
    assert.equal(driftedProc.status, "DRIFT_ALERT");
    assert.equal(driftedProc.riskLevel, "medium");
    assert.equal(driftedProc.hasDriftAlert, true);

    const severeDriftProc = classifyProcedureDetail(
      {
        procedure_code: "1.002044",
        name: "Đăng ký doanh nghiệp",
        state: "active",
        source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
        has_drift_alert: true,
        legal_bases: [
          {
            doc_number: "01/2021/NĐ-CP",
            drift_alert: true,
            drift_severity: "expired",
          },
        ],
      },
      "1.002044"
    );
    assert.equal(severeDriftProc.status, "DRIFT_ALERT");
    assert.equal(severeDriftProc.riskLevel, "high");

    assert.throws(
      () =>
        classifyProcedureDetail(
          {
            procedure_code: "9.999999",
            source_url: "https://spoofed.example.com/tthc",
            has_drift_alert: false,
            legal_bases: [],
          },
          "9.999999"
        ),
      /Invalid procedure source_url/
    );
  });

  it("renders bilingual disclaimers in step summary and redacts secrets", () => {
    const md = renderStepSummary({
      mode: "offline",
      failOnLevel: "high",
      results: [],
      hsResults: [
        {
          code: "84713020",
          codeFormatted: "8471.30.20",
          description: "Laptop",
          riskLevel: "low",
          status: "OFFLINE_FIXTURE",
          detail: "Offline fixture: MFN 0%",
        },
      ],
      procedureResults: [
        {
          procedureCode: "1.004912",
          name: "Lữ hành quốc tế",
          sourceUrl:
            "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004912",
          riskLevel: "low",
          status: "OFFLINE_FIXTURE",
          detail: "Offline fixture: state=PUBLISHED",
        },
      ],
      checked: 0,
      flagged: 0,
      highRisk: 0,
      hsChecked: 1,
      hsFlagged: 0,
      proceduresChecked: 1,
      procedureDrifts: 0,
      passed: true,
      fatalError: null,
    });
    assert.ok(md.includes(NON_PROFESSIONAL_ADVICE_DISCLAIMER.en));
    assert.ok(md.includes(NON_PROFESSIONAL_ADVICE_DISCLAIMER.vi));
    assert.ok(md.includes("HS/FTA Tariff Compliance Checks"));
    assert.ok(md.includes("DVCQG TTHC Sub-License Compliance Checks"));
    assert.ok(md.includes("https://dichvucong.gov.vn/"));

    // Markdown link escaping prevents link/table injection from DVCQG URLs with ) or |
    const injectedMd = renderStepSummary({
      mode: "live",
      failOnLevel: "high",
      results: [],
      hsResults: [],
      procedureResults: [
        {
          procedureCode: "1.004912",
          name: "Test",
          sourceUrl: "https://dichvucong.gov.vn/x)[y](https://evil.example/|z",
          riskLevel: "low",
          status: "VALID",
          detail: "ok",
        },
      ],
      proceduresChecked: 1,
      passed: true,
    });
    assert.equal(injectedMd.includes(")[y]("), false);
    assert.ok(injectedMd.includes("%29%5By%5D%28"));
    assert.ok(injectedMd.includes("%7Cz"));

    const redacted = redactSecrets("Bearer dos_sk_secret_999 leaked whsec_abc123", ["custom_tok_42"]);
    assert.equal(redacted.includes("dos_sk_secret_999"), false);
    assert.equal(redacted.includes("whsec_abc123"), false);
  });

  it("runs offline dry-run cleanly via runAction and rejects malformed HS/TTHC pre-HTTP", async () => {
    const logs = [];
    const okRes = await runAction({
      env: {
        INPUT_TAX_IDS: "0101234567",
        INPUT_HS_CODES: "8471.30.20, 0901",
        INPUT_PROCEDURE_CODES: "1.004912, 2.002043.H26",
        INPUT_REQUIRE_LIVE: "false",
      },
      stdout: (line) => logs.push(line),
      stderr: (line) => logs.push(line),
    });
    assert.equal(okRes.exitCode, 0);
    assert.equal(okRes.passed, true);
    assert.equal(okRes.checked, 1);
    assert.equal(okRes.hsChecked, 2);
    assert.equal(okRes.hsFlagged, 0);
    assert.equal(okRes.proceduresChecked, 2);
    assert.equal(okRes.procedureDrifts, 0);

    let fetchCalled = false;
    const badRes = await runAction({
      env: {
        INPUT_HS_CODES: "8471.30.20, ../evil",
        INPUT_API_KEY: "dos_sk_test_prehttp_001",
      },
      fetchImpl: async () => {
        fetchCalled = true;
        throw new Error("should not call fetch");
      },
      stdout: () => {},
      stderr: () => {},
    });
    assert.equal(badRes.exitCode, 1);
    assert.equal(badRes.passed, false);
    assert.equal(badRes.hsFlagged, 1);
    assert.equal(fetchCalled, false);
  });
});
