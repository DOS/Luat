/**
 * Offline unit & loopback HTTP server tests for the DOS Legal Microsoft Word
 * Add-in Starter (`examples/word-addin/src/core.mjs` & `src/api-client.mjs`).
 *
 * Run: `node --test examples/word-addin/test/core-and-api.test.mjs`
 *
 * @license Apache-2.0
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import {
  DEFAULT_API_BASE_URL,
  BETA_API_BASE_URL,
  LEGAL_DISCLAIMERS,
  VBHN_WARNINGS,
  assertAllowedApiBaseUrl,
  classifyCitationResult,
  classifyCitationVerdict,
  classifyEffectivenessStatus,
  classifyRiskGate,
  extractContractEntities,
  formatWordCommentText,
  isAllowedApiBaseUrl,
  isConsolidatedVbhn,
  isValidCanonicalUri,
  isValidDvcqgProcedureCode,
  isValidIsoDate,
  isValidProcedureCodeOrSlug,
  isValidTaxCode,
  partitionOperativeAndVbhn,
  redactSecrets,
  sanitizeExternalHttpsUrl,
  sanitizeOfficialGovUrl,
} from "../src/core.mjs";

import {
  DosLawWordAddinApiError,
  createWordAddinApiClient,
} from "../src/api-client.mjs";

describe("Core Validators & SSRF Guards", () => {
  it("validates ISO dates, MST/CCCD tax codes, canonical URIs, and DVCQG procedure codes", () => {
    assert.equal(isValidIsoDate("2026-12-23"), true);
    assert.equal(isValidIsoDate("2026-02-30"), false);
    assert.equal(isValidIsoDate("23-12-2026"), false);

    assert.equal(isValidTaxCode("0101234567"), true);
    assert.equal(isValidTaxCode("0101234567-001"), true);
    assert.equal(isValidTaxCode("001090012345"), true);
    assert.equal(isValidTaxCode("12345"), false);
    assert.equal(isValidTaxCode("0101234567; DROP TABLE"), false);

    assert.equal(isValidCanonicalUri("vn/luat/2020/59-2020-qh14"), true);
    assert.equal(isValidCanonicalUri("vn/nd/2020/123-2020-nd-cp/dieu-10"), true);
    assert.equal(isValidCanonicalUri("vn/luat/2020/../../etc/passwd"), false);
    assert.equal(isValidCanonicalUri("https://api.dos.ai/v1/law"), false);

    assert.equal(isValidDvcqgProcedureCode("1.000123"), true);
    assert.equal(isValidDvcqgProcedureCode("2.002043.H26"), true);
    assert.equal(isValidDvcqgProcedureCode("0.000123"), false);
    assert.equal(isValidProcedureCodeOrSlug("2.002043.H26"), true);
    assert.equal(isValidProcedureCodeOrSlug("dang-ky-doanh-nghiep"), true);
    assert.equal(isValidProcedureCodeOrSlug("../secret"), false);
  });

  it("enforces strict SSRF allowlist on API base URLs", () => {
    assert.equal(isAllowedApiBaseUrl(DEFAULT_API_BASE_URL), true);
    assert.equal(isAllowedApiBaseUrl(BETA_API_BASE_URL), true);
    assert.equal(isAllowedApiBaseUrl("http://127.0.0.1:8787/v1/law"), true);
    assert.equal(isAllowedApiBaseUrl("http://localhost:3000/v1/law"), true);
    assert.equal(isAllowedApiBaseUrl("http://[::1]:8080/v1/law"), true);

    assert.equal(isAllowedApiBaseUrl("https://evil.example.com/v1/law"), false);
    assert.equal(isAllowedApiBaseUrl("http://169.254.169.254/latest/meta-data"), false);
    assert.equal(isAllowedApiBaseUrl("http://10.0.0.1/v1/law"), false);
    assert.equal(isAllowedApiBaseUrl("https://api.dos.ai:8443/v1/law"), false);
    assert.equal(isAllowedApiBaseUrl("https://user:pass@api.dos.ai/v1/law"), false);
    assert.equal(isAllowedApiBaseUrl("https://api.dos.ai/v1/law?x=1"), false);
    assert.equal(
      isAllowedApiBaseUrl(`https://${["law", "dos", "ai"].join(".")}/v1/law`),
      false
    );

    assert.equal(
      assertAllowedApiBaseUrl("https://api.dos.ai/v1/law///"),
      "https://api.dos.ai/v1/law"
    );
    assert.throws(() => assertAllowedApiBaseUrl("https://attacker.tld/v1/law"));
  });

  it("sanitizes external HTTPS and official Vietnamese .gov.vn URLs", () => {
    assert.equal(
      sanitizeExternalHttpsUrl("https://luat.app/docs"),
      "https://luat.app/docs"
    );
    assert.equal(sanitizeExternalHttpsUrl("http://luat.app/docs"), null);
    assert.equal(sanitizeExternalHttpsUrl("javascript:alert(1)"), null);

    assert.equal(
      sanitizeOfficialGovUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet.html"),
      "https://dichvucong.gov.vn/p/home/dvc-chi-tiet.html"
    );
    assert.equal(
      sanitizeOfficialGovUrl("https://vbpl.vn/TW/Pages/home.aspx"),
      "https://vbpl.vn/TW/Pages/home.aspx"
    );
    assert.equal(sanitizeOfficialGovUrl("https://gov.vn.evil.com/a"), null);
    assert.equal(sanitizeOfficialGovUrl("http://dichvucong.gov.vn/a"), null);
  });

  it("redacts API keys, Bearer tokens, auth headers, webhook secrets, and custom literals", () => {
    const fakeKey = "dos_" + "sk_test_secret_987654321";
    const text = `Authorization: Bearer ${fakeKey}; x-api-key=${fakeKey}; whsec_abc123456; custom=mySuperSecret99`;
    const redacted = redactSecrets(text, ["mySuperSecret99"]);
    assert.doesNotMatch(redacted, /test_secret_987654321/);
    assert.doesNotMatch(redacted, /whsec_abc123456/);
    assert.doesNotMatch(redacted, /mySuperSecret99/);
    assert.match(redacted, /Bearer \[REDACTED\]/);
  });
});

describe("Contract Entity Extraction & VBHN Separation", () => {
  it("extracts Vietnamese citations (with titles/connectors & yearless VBHN), canonical URIs, MST/CCCD, and DVCQG procedure codes", () => {
    const sampleClause = [
      "Bên A cam kết tuân thủ Điều 10 Luật Doanh nghiệp số 59/2020/QH14 và Điều 4, Nghị định 123/2020/NĐ-CP.",
      "Đồng thời đối chiếu Điều 5 của Văn bản hợp nhất 03/VBHN-BTC và 05/2024/VBHN-VPQH (vn/vbhn/2024/05-2024-vbhn-vpqh)",
      "cùng URI chuẩn vn/luat/2020/59-2020-qh14.",
      "Bên B có MST: 0101234567, chi nhánh 0101234567-001, CCCD: 001090012345, điện thoại 0912345678.",
      "Thủ tục thực hiện theo mã DVCQG 1.000123 và 2.002043.H26.",
    ].join(" ");

    const extracted = extractContractEntities(sampleClause);

    assert.equal(extracted.truncated, false);
    assert.equal(extracted.citations.length, 4);
    assert.deepEqual(
      extracted.citations.map((c) => c.citedDocNumber),
      ["59/2020/QH14", "123/2020/NĐ-CP", "03/VBHN-BTC", "05/2024/VBHN-VPQH"]
    );
    assert.equal(extracted.citations[0].citedArticle, "Điều 10");
    assert.equal(extracted.citations[1].citedArticle, "Điều 4");
    assert.equal(extracted.citations[2].citedArticle, "Điều 5");
    assert.ok(
      extracted.citations[0].claimText.includes("Bên A cam kết tuân thủ"),
      "claimText must capture enclosing contract clause, not just the citation token"
    );
    assert.equal(extracted.vbhnCitations.length, 2);
    assert.deepEqual(
      extracted.vbhnCitations.map((c) => c.citedDocNumber),
      ["03/VBHN-BTC", "05/2024/VBHN-VPQH"]
    );

    assert.deepEqual(extracted.canonicalUris, [
      "vn/vbhn/2024/05-2024-vbhn-vpqh",
      "vn/luat/2020/59-2020-qh14",
    ]);

    // Phone number 0912345678 without MST prefix must be excluded; prefixed 12-digit CCCD is included
    assert.deepEqual(extracted.taxCodes, ["0101234567", "001090012345", "0101234567-001"]);
    assert.deepEqual(extracted.ambiguousTaxCodes, []);
    assert.deepEqual(extracted.procedureCodes, ["1.000123", "2.002043.H26"]);
  });

  it("extracts HCMC 03-prefix MSTs with common Vietnamese connectors, lists, CCCD số:, yearless QĐ, and flags ambiguous unprefixed codes", () => {
    const text = [
      "Áp dụng Điều 10 Luật số: 59/2020/QH14 và Quyết định 123/QĐ-TTg.",
      "Mã số thuế (MST): 0312345678; Mã số thuế là 0399999999; MST số: 0388888888.",
      "Danh sách MST: 0101234567, 0377777777 và 0366666666-001.",
      "Đại diện có CCCD số: 001090012345. Số liên hệ không ghi nhãn: 0355555555. Điện thoại: 0912345678.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    assert.deepEqual(
      extracted.citations.map((c) => c.citedDocNumber),
      ["59/2020/QH14", "123/QĐ-TTG"]
    );
    assert.equal(extracted.citations[0].citedArticle, "Điều 10");
    assert.deepEqual(extracted.taxCodes, [
      "0312345678",
      "0399999999",
      "0388888888",
      "0101234567",
      "0377777777",
      "0366666666-001",
      "001090012345",
    ]);
    assert.deepEqual(extracted.ambiguousTaxCodes, ["0355555555"]);
  });

  it("handles 13-digit/spaced branch MST, flags 9/11-digit typos, avoids Unicode cross-statute article attachment, preserves thousands dots, extracts yearless CT/NQ, and skips bank accounts", () => {
    const text = [
      "Áp dụng Điều 10 Luật Doanh nghiệp 2020 và Thông tư 78/2021/TT-BTC.",
      "Đồng thời áp dụng Điều 10 Luật Doanh nghiệp 2020 và Điều 4 Nghị định 123/2020/NĐ-CP.",
      "Tuân thủ Chỉ thị 16/CT-TTg và Nghị quyết 01/NQ-CP.",
      "Phạt tối đa 8% trên giá trị 1.000.000.000 đồng theo Điều 301 Luật Thương mại 36/2005/QH11.",
      "MST: 0101234567001. MST: 0101234567 - 002. MST: 01012345678. MST: 010123456. Tài khoản số: 1012345678.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    // Thông tư 78/2021/TT-BTC after `và` must NOT inherit Điều 10 from Luật Doanh nghiệp 2020
    assert.equal(extracted.citations[0].citedDocNumber, "78/2021/TT-BTC");
    assert.equal(extracted.citations[0].citedArticle, null);
    // Second citation must inherit nearest Điều 4, not Điều 10
    assert.equal(extracted.citations[1].citedDocNumber, "123/2020/NĐ-CP");
    assert.equal(extracted.citations[1].citedArticle, "Điều 4");
    // Yearless CT and NQ extracted
    assert.equal(extracted.citations[2].citedDocNumber, "16/CT-TTG");
    assert.equal(extracted.citations[3].citedDocNumber, "01/NQ-CP");
    // Thousands separator 1.000.000.000 must not truncate claimText
    assert.equal(extracted.citations[4].citedDocNumber, "36/2005/QH11");
    assert.ok(extracted.citations[4].claimText.includes("1.000.000.000 đồng"));

    // 13-digit & spaced branch MST normalized to 10-3; `Tài khoản số:` skipped; 9/11-digit typos flagged
    assert.deepEqual(extracted.taxCodes, ["0101234567-001", "0101234567-002"]);
    assert.deepEqual(extracted.ambiguousTaxCodes, ["01012345678", "010123456"]);
  });

  it("preserves articles on titles containing 'và', expands multi-article lists, avoids MST address capture, and skips bank accounts with qualifiers", () => {
    const text = [
      "Theo Điều 81 Luật Hôn nhân và gia đình số 52/2014/QH13 và Điều 5 Luật Hỗ trợ doanh nghiệp nhỏ và vừa số 04/2017/QH14.",
      "Áp dụng Điều 10 và Điều 12 Luật 59/2020/QH14; đối chiếu Điều 10, 11 Nghị định 123/2020/NĐ-CP.",
      "MST: 0101234567 - 123 Nguyễn Huệ. Tài khoản ngân hàng số: 1012345678. Số tài khoản VND: 2012345678.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    assert.deepEqual(
      extracted.citations.map((c) => [c.citedDocNumber, c.citedArticle]),
      [
        ["52/2014/QH13", "Điều 81"],
        ["04/2017/QH14", "Điều 5"],
        ["59/2020/QH14", "Điều 10"],
        ["59/2020/QH14", "Điều 12"],
        ["123/2020/NĐ-CP", "Điều 10"],
        ["123/2020/NĐ-CP", "Điều 11"],
      ]
    );
    // Address `- 123 Nguyễn Huệ` must NOT become a branch suffix; bank accounts must be skipped
    assert.deepEqual(extracted.taxCodes, ["0101234567"]);
    assert.deepEqual(extracted.ambiguousTaxCodes, []);
  });

  it("handles NFC normalization for NFD text, 'pháp luật'/'Luật sư'/'điều kiện' titles, 5-digit QĐ, en-dash/asymmetric branch MST, and slash-address guard", () => {
    const text = [
      "Điều 14 Luật Ban hành văn bản quy phạm pháp luật số 80/2015/QH13.",
      "Điều 5 Luật Luật sư số 65/2006/QH11.",
      "Điều 7 Nghị định quy định điều kiện kinh doanh số 96/2016/NĐ-CP.",
      "Quyết định 12345/QĐ-CT.",
      "MST: 0101234567–001, 0101234567 -002. MST: 0312345678 - 123/45 Lê Lợi.",
    ]
      .join(" ")
      .normalize("NFD");

    const extracted = extractContractEntities(text);
    assert.deepEqual(
      extracted.citations.map((c) => [c.citedDocNumber, c.citedArticle]),
      [
        ["80/2015/QH13", "Điều 14"],
        ["65/2006/QH11", "Điều 5"],
        ["96/2016/NĐ-CP", "Điều 7"],
        ["12345/QĐ-CT", null],
      ]
    );
    assert.deepEqual(extracted.taxCodes, [
      "0101234567-001",
      "0101234567-002",
      "0312345678",
    ]);
    assert.deepEqual(extracted.ambiguousTaxCodes, []);
  });

  it("handles tight-hyphen and spaced 0xx branch MST followed by Vietnamese words, Viettel company name, unlabelled 13-digit branch MST, and commas in statute titles", () => {
    const text = [
      "Điều 20 Luật Phòng, chống tham nhũng số 36/2018/QH14.",
      "Điều 1 Luật sửa đổi, bổ sung Luật Đầu tư số 03/2022/QH15.",
      "MST: 0101234567-001 do ông A đại diện; MST: 0101234567 - 002 do bà B đại diện và 0101234567 - 003 có địa chỉ tại Hà Nội.",
      "Tập đoàn Viettel (0100109106). Chi nhánh 0101234567009.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    assert.deepEqual(
      extracted.citations.map((c) => [c.citedDocNumber, c.citedArticle]),
      [
        ["36/2018/QH14", "Điều 20"],
        ["03/2022/QH15", "Điều 1"],
      ]
    );
    assert.deepEqual(extracted.taxCodes, [
      "0101234567-001",
      "0101234567-002",
      "0101234567-003",
      "0100109106",
    ]);
    assert.deepEqual(extracted.ambiguousTaxCodes, ["0101234567-009"]);
  });

  it("extracts full Vietnamese CCCD labels, flags unlabelled 12-digit codes, avoids fabricated articles from `Điều 4, 123/2020/NĐ-CP`, and preserves MST after 'tài khoản của Công ty ABC'", () => {
    const text = [
      "Theo Điều 4, 123/2020/NĐ-CP.",
      "Căn cước công dân số: 001090012345; Căn cước công dân (CCCD) số: 001090012346.",
      "Số định danh cá nhân: 001090012347; MST cá nhân: 001090012348.",
      "Chuyển vào tài khoản của Công ty ABC (0100109106). Số chưa ghi nhãn: 001090099999.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    assert.deepEqual(
      extracted.citations.map((c) => [c.citedDocNumber, c.citedArticle]),
      [["123/2020/NĐ-CP", "Điều 4"]]
    );
    assert.deepEqual(extracted.taxCodes, [
      "001090012345",
      "001090012346",
      "001090012347",
      "001090012348",
      "0100109106",
    ]);
    assert.deepEqual(extracted.ambiguousTaxCodes, ["001090099999"]);
  });

  it("expands repeated Khoản+Điều lists and preserves long 4-agency TTLT document numbers", () => {
    const text =
      "Căn cứ Khoản 1 Điều 5 và Khoản 2 Điều 7 Luật 59/2020/QH14 cùng Thông tư liên tịch 15/2021/TTLT-BTNMT-BNNPTNT-BTC-BTP.";
    const extracted = extractContractEntities(text);
    assert.deepEqual(
      extracted.citations.map((c) => [c.citedDocNumber, c.citedArticle]),
      [
        ["59/2020/QH14", "Khoản 1 Điều 5"],
        ["59/2020/QH14", "Khoản 2 Điều 7"],
        ["15/2021/TTLT-BTNMT-BNNPTNT-BTC-BTP", null],
      ]
    );
  });

  it("handles parenthesized law numbers, >75-char titles, Khoản X và Khoản Y Điều Z, Điều ranges, phone area codes, and contract/currency numbers", () => {
    const text = [
      "Điều 999 Luật Doanh nghiệp (Luật số 59/2020/QH14).",
      "Điều 5 Nghị định quy định chi tiết và hướng dẫn thi hành một số điều của Luật Đấu thầu về lựa chọn nhà thầu số 24/2024/NĐ-CP.",
      "Khoản 1 và Khoản 2 Điều 5 Luật 59/2020/QH14.",
      "Điều 10 đến Điều 15 Luật 59/2020/QH14.",
      "MST: 0312345678 - 028.3822.1234. Hợp đồng số 2026122301/HĐKT giá trị 1500000000 đồng.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    assert.deepEqual(
      extracted.citations.map((c) => [c.citedDocNumber, c.citedArticle]),
      [
        ["59/2020/QH14", "Điều 999"],
        ["24/2024/NĐ-CP", "Điều 5"],
        ["59/2020/QH14", "Khoản 1 Điều 5"],
        ["59/2020/QH14", "Khoản 2 Điều 5"],
        ["59/2020/QH14", "Điều 10"],
        ["59/2020/QH14", "Điều 11"],
        ["59/2020/QH14", "Điều 12"],
        ["59/2020/QH14", "Điều 13"],
        ["59/2020/QH14", "Điều 14"],
        ["59/2020/QH14", "Điều 15"],
      ]
    );
    // Phone area code 028 must NOT become branch suffix; contract/currency numbers skipped
    assert.deepEqual(extracted.taxCodes, ["0312345678"]);
  });

  it("handles Điểm lists, trailing articles, unparsed-segment fail-closed flag, and space/dot-grouped MSTs", () => {
    const text = [
      "Điểm a Khoản 1 Điều 5 và Điểm b Khoản 2 Điều 7 Luật 59/2020/QH14.",
      "Luật Doanh nghiệp số 59/2020/QH14, Điều 999. Nghị định 123/2020/NĐ-CP (Điều 4).",
      "Khoản 1 Điều 10 đến Điều 15 Luật 59/2020/QH14.",
      "MST: 0101 234 567; MST: 0101.234.568.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    assert.deepEqual(
      extracted.citations.slice(0, 4).map((c) => [c.citedDocNumber, c.citedArticle]),
      [
        ["59/2020/QH14", "Điểm a Khoản 1 Điều 5"],
        ["59/2020/QH14", "Điểm b Khoản 2 Điều 7"],
        ["59/2020/QH14", "Điều 999"],
        ["123/2020/NĐ-CP", "Điều 4"],
      ]
    );
    // Complex mixed range `Khoản 1 Điều 10 đến Điều 15` must fail-closed with articleUnresolved=true
    const complexRange = extracted.citations[4];
    assert.equal(complexRange.citedDocNumber, "59/2020/QH14");
    assert.equal(complexRange.articleUnresolved, true);

    assert.deepEqual(extracted.taxCodes, ["0101234567", "0101234568"]);
  });

  it("guards trailing articles from stealing next-statute/next-line headings, flags trailing lists & Điểm/Khoản ranges, and handles grouped/malformed branch MSTs", () => {
    const text = [
      "Luật 59/2020/QH14, Điều 4 Nghị định 123/2020/NĐ-CP.",
      "Căn cứ Bộ luật Dân sự số 91/2015/QH13\nĐiều 1. Đối tượng hợp đồng.",
      "Luật 59/2020/QH14, Điều 5 và Điều 7.",
      "Điểm a và Điểm b Khoản 1 Điều 5 Luật 59/2020/QH14.",
      "Khoản 1 đến Khoản 3 Điều 5 Luật 59/2020/QH14.",
      "MST: 0101.234.567-001; MST: 0101 234 568-002; MST: 0101234567-0012.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    // 59/2020/QH14 must NOT steal Điều 4 from Nghị định 123/2020/NĐ-CP
    assert.deepEqual(
      [extracted.citations[0].citedDocNumber, extracted.citations[0].citedArticle],
      ["59/2020/QH14", null]
    );
    assert.deepEqual(
      [extracted.citations[1].citedDocNumber, extracted.citations[1].citedArticle],
      ["123/2020/NĐ-CP", "Điều 4"]
    );
    // 91/2015/QH13 must NOT steal `\nĐiều 1. Đối tượng hợp đồng`
    assert.deepEqual(
      [extracted.citations[2].citedDocNumber, extracted.citations[2].citedArticle],
      ["91/2015/QH13", null]
    );
    // Trailing list `Điều 5 và Điều 7`, `Điểm a và Điểm b`, and `Khoản 1 đến Khoản 3` all fail-closed with articleUnresolved=true
    assert.equal(extracted.citations[3].articleUnresolved, true);
    assert.equal(extracted.citations[4].articleUnresolved, true);
    assert.equal(extracted.citations[5].articleUnresolved, true);

    // Grouped branch MSTs normalized; malformed 4-digit suffix routed to ambiguousTaxCodes
    assert.deepEqual(extracted.taxCodes, ["0101234567-001", "0101234568-002"]);
    assert.deepEqual(extracted.ambiguousTaxCodes, ["0101234567-0012"]);
  });

  it("handles trailing articles after dates/và/leading-articles, semicolon lists, dotted Điều 5.2, and doc-type mismatch", () => {
    const text = [
      "Luật Doanh nghiệp số 59/2020/QH14 ngày 17/06/2020, Điều 999.",
      "Luật 59/2020/QH14 và Điều 7.",
      "Điều 5 Luật 59/2020/QH14, Điều 8.",
      "Khoản 1 Điều 5; Khoản 2 Điều 7 Luật 59/2020/QH14.",
      "Điều 5.2 Luật Thương mại 36/2005/QH11.",
      "Điều 5 Nghị định quy định chi tiết một số điều của Luật Doanh nghiệp số 59/2020/QH14.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    assert.deepEqual(
      [extracted.citations[0].citedDocNumber, extracted.citations[0].citedArticle],
      ["59/2020/QH14", "Điều 999"]
    );
    assert.deepEqual(
      [extracted.citations[1].citedDocNumber, extracted.citations[1].citedArticle],
      ["59/2020/QH14", "Điều 7"]
    );
    assert.deepEqual(
      [extracted.citations[2].citedDocNumber, extracted.citations[2].citedArticle],
      ["59/2020/QH14", "Điều 5"]
    );
    assert.deepEqual(
      [extracted.citations[3].citedDocNumber, extracted.citations[3].citedArticle],
      ["59/2020/QH14", "Điều 8"]
    );
    // Semicolon list, dotted Điều 5.2, and Nghị định-vs-QH mismatch all fail-closed with articleUnresolved=true
    assert.equal(extracted.citations[4].articleUnresolved, true);
    assert.equal(extracted.citations[5].articleUnresolved, true);
    assert.equal(extracted.citations[6].citedArticle, null);
    assert.equal(extracted.citations[6].articleUnresolved, true);
  });

  it("excludes contract own-clause articles, parses long-form Vietnamese dates & issuer qualifiers, and flags dotted trailing articles", () => {
    const text = [
      "Luật Thương mại 36/2005/QH11 và Điều 5 Hợp đồng này.",
      "Điều 301 Luật Thương mại 36/2005/QH11 và Điều 8 của Hợp đồng này.",
      "Luật Doanh nghiệp số 59/2020/QH14 ngày 17 tháng 6 năm 2020, Điều 999.",
      "Luật 59/2020/QH14 của Quốc hội, Điều 10.",
      "Luật Thương mại 36/2005/QH11, Điều 5.2.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    assert.deepEqual(
      extracted.citations.map((c) => [
        c.citedDocNumber,
        c.citedArticle,
        c.articleUnresolved,
      ]),
      [
        ["36/2005/QH11", null, false],
        ["36/2005/QH11", "Điều 301", false],
        ["59/2020/QH14", "Điều 999", false],
        ["59/2020/QH14", "Điều 10", false],
        ["36/2005/QH11", "Điều 5", true],
      ]
    );
  });

  it("handles trailing articles after Bộ/Thủ tướng issuers and 'quy định tại', and guards Luật-vs-NĐ mismatch", () => {
    const text = [
      "Thông tư 78/2021/TT-BTC của Bộ Tài chính (Điều 999).",
      "Thông tư 78/2021/TT-BTC của Bộ Tài chính và Điều 888.",
      "Quyết định 123/QĐ-TTg của Thủ tướng Chính phủ, Điều 3.",
      "Luật 59/2020/QH14 quy định tại Điều 10.",
      "Điều 10 Luật Doanh nghiệp 2020, 01/2021/NĐ-CP.",
      "Luật Thương mại 36/2005/QH11 và Điều 5 Thoả thuận này.",
      "Luật Thương mại 36/2005/QH11 và Điều 8 dưới đây.",
      "Theo Điều 8 của Hợp đồng này và Luật Thương mại 36/2005/QH11.",
      "Hoá đơn số 0101234567; Tài khoản ngân hàng Vietcombank số: 1012345678.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    assert.deepEqual(
      extracted.citations.map((c) => [
        c.citedDocNumber,
        c.citedArticle,
        c.articleUnresolved,
      ]),
      [
        ["78/2021/TT-BTC", "Điều 999", false],
        ["78/2021/TT-BTC", "Điều 888", false],
        ["123/QĐ-TTG", "Điều 3", false],
        ["59/2020/QH14", "Điều 10", false],
        ["01/2021/NĐ-CP", null, true],
        ["36/2005/QH11", null, false],
        ["36/2005/QH11", null, false],
        ["36/2005/QH11", null, false],
      ]
    );
    assert.deepEqual(extracted.taxCodes, []);
  });

  it("avoids false unresolved flags on next-statute Khoản/Điều, ignores dotted contract clauses, and runs linear-time on adversarial whitespace", () => {
    const text = [
      "Điều 10 Luật 59/2020/QH14 và Khoản 2 Điều 5 Nghị định 123/2020/NĐ-CP.",
      "Điều 301 Luật Thương mại 36/2005/QH11 và Khoản 2 Điều 8 Hợp đồng này.",
      "Điều 301 Luật Thương mại 36/2005/QH11 và Điều 8.2 của Hợp đồng này.",
      "Điều 10 Luật 59/2020/QH14 được hướng dẫn tại Điều 5 Nghị định 123/2020/NĐ-CP.",
      "Bộ luật Dân sự số 91/2015/QH13\rĐiều 1. Đối tượng hợp đồng.",
      "Luật Thương mại 36/2005/QH11\vĐiều 2. Phạm vi công việc.",
      "Luật Thương mại 36/2005/QH11 và Điều 5 trong Hợp đồng này.",
      "Điều 1 Luật sửa đổi, bổ sung một số điều của Luật Doanh nghiệp số 59/2020/QH14.",
      "Số tài khoản VNĐ: 1012345678; thanh toán 1500000000 VNĐ.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    assert.deepEqual(
      extracted.citations.map((c) => [
        c.citedDocNumber,
        c.citedArticle,
        c.articleUnresolved,
      ]),
      [
        ["59/2020/QH14", "Điều 10", false],
        ["123/2020/NĐ-CP", "Khoản 2 Điều 5", false],
        ["36/2005/QH11", "Điều 301", false],
        ["36/2005/QH11", "Điều 301", false],
        ["59/2020/QH14", "Điều 10", false],
        ["123/2020/NĐ-CP", "Điều 5", false],
        ["91/2015/QH13", null, false],
        ["36/2005/QH11", null, false],
        ["36/2005/QH11", null, false],
        ["59/2020/QH14", "Điều 1", true],
      ]
    );
    assert.deepEqual(extracted.taxCodes, []);

    // Time-bounded ReDoS guard on adversarial 19,000-space input
    const t0 = performance.now();
    const res = extractContractEntities("Luật" + " ".repeat(19000));
    const elapsedMs = performance.now() - t0;
    assert.equal(res.citations.length, 0);
    assert.ok(elapsedMs < 250, `Expected linear-time extraction (<250ms), took ${elapsedMs}ms`);
  });

  it("flags bare-number Khoản ranges and handles trailing 'Điều X khoản Y' without stealing next statute/contract", () => {
    const text = [
      "Khoản 1 đến 3 Điều 5 Luật 59/2020/QH14.",
      "Khoản 1-3 Điều 5 Luật 59/2020/QH14.",
      "Khoản 1, 2, Điều 5 Luật 59/2020/QH14.",
      "Luật 59/2020/QH14, Điều 5 khoản 2.",
      "Luật 59/2020/QH14 và Điều 7 khoản 2 Nghị định 123/2020/NĐ-CP.",
      "Luật 59/2020/QH14 và Điều 5 khoản 2 Hợp đồng này.",
      "Luật Doanh nghiệp số 59/2020/QH14 và Điều 117 BLDS 2015.",
      "Luật Doanh nghiệp số 59/2020/QH14 và Điều 117 của BLDS.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    assert.deepEqual(
      extracted.citations.map((c) => [
        c.citedDocNumber,
        c.citedArticle,
        c.articleUnresolved,
      ]),
      [
        ["59/2020/QH14", "Điều 5", true],
        ["59/2020/QH14", "Điều 5", true],
        ["59/2020/QH14", "Điều 5", true],
        ["59/2020/QH14", "Điều 5", true],
        ["59/2020/QH14", null, false],
        ["123/2020/NĐ-CP", null, true],
        ["59/2020/QH14", null, false],
        ["59/2020/QH14", null, false],
        ["59/2020/QH14", null, false],
      ]
    );
  });

  it("normalizes Word non-breaking hyphens (U+2011), en-dash/spaced doc suffixes, and Eth (U+00D0)", () => {
    const text = [
      "Nghị định 123/2020/NĐ\u2011CP; Nghị định 124/2020/NĐ–CP; Nghị định 125/2020/NĐ - CP; Nghị định 126/2020/N\u00D0-CP.",
      "MST: 0101234567\u2011001.",
    ].join(" ");

    const extracted = extractContractEntities(text);
    assert.deepEqual(
      extracted.citations.map((c) => c.citedDocNumber),
      ["123/2020/NĐ-CP", "124/2020/NĐ-CP", "125/2020/NĐ-CP", "126/2020/NĐ-CP"]
    );
    assert.deepEqual(extracted.taxCodes, ["0101234567-001"]);
  });

  it("flags doc-first comma ambiguity, strips defined-term parenthetical aliases, and avoids splitting tokens at 20k truncation boundary", () => {
    const text = [
      "Luật 59/2020/QH14, Điều 10, Nghị định 123/2020/NĐ-CP, Điều 4.",
      "Luật Doanh nghiệp số 59/2020/QH14 ngày 17 tháng 6 năm 2020, Điều 10, Nghị định 123/2020/NĐ-CP.",
      "Luật 59/2020/QH14 của Quốc hội, Điều 10, Nghị định 123/2020/NĐ-CP.",
      "Luật Doanh nghiệp số 59/2020/QH14 (Luật Doanh nghiệp), Điều 10, Nghị định 123/2020/NĐ-CP.",
      "Luật 59/2020/QH14 Điều 10, Nghị định 123/2020/NĐ-CP.",
      "Luật Doanh nghiệp số 59/2020/QH14 (Luật Doanh nghiệp), Điều 999.",
      'Luật Doanh nghiệp số 59/2020/QH14 (sau đây gọi là "Luật Doanh nghiệp"), Điều 888.',
    ].join(" ");

    const extracted = extractContractEntities(text);
    // All 5 doc-first comma forms flag both statutes as ambiguous rather than mis-attaching Điều 10 to 123/2020/NĐ-CP
    for (let i = 0; i < 10; i += 1) {
      assert.equal(extracted.citations[i].articleUnresolved, true, `idx ${i} should be unresolved`);
    }
    assert.equal(extracted.citations[1].citedArticle, "Điều 4");
    // Defined-term parenthetical aliases stripped so Điều 999 & Điều 888 are extracted cleanly
    assert.deepEqual(
      [extracted.citations[10].citedDocNumber, extracted.citations[10].citedArticle],
      ["59/2020/QH14", "Điều 999"]
    );
    assert.deepEqual(
      [extracted.citations[11].citedDocNumber, extracted.citations[11].citedArticle],
      ["59/2020/QH14", "Điều 888"]
    );

    // 20,000-char truncation must not split `0101234567-001` into parent `0101234567`
    const padding = "a ".repeat(9995); // 19,990 chars
    const truncRes = extractContractEntities(`${padding}MST: 0101234567-001`);
    assert.equal(truncRes.truncated, true);
    assert.deepEqual(truncRes.taxCodes, []);

    // Dedup must preserve fail-closed articleUnresolved=true when a repeated statute has an unresolved second mention
    const dedupRes = extractContractEntities(
      "Theo Luật 59/2020/QH14 và Điều 5.2 Luật 59/2020/QH14."
    );
    assert.equal(dedupRes.citations.length, 1);
    assert.equal(dedupRes.citations[0].articleUnresolved, true);
  });

  it("partitions operative statutes from consolidated VBHN documents", () => {
    const items = [
      { doc_uri: "vn/luat/2020/59-2020-qh14", doc_type: "luat" },
      { doc_uri: "vn/vbhn/2024/05-2024-vbhn-vpqh", doc_type: "vbhn" },
      { doc_number: "12/2023/VBHN-BTC", title: "Văn bản hợp nhất thuế GTGT" },
    ];
    assert.equal(isConsolidatedVbhn(items[0]), false);
    assert.equal(isConsolidatedVbhn(items[1]), true);
    assert.equal(isConsolidatedVbhn(items[2]), true);

    const { operative, consolidatedVbhn } = partitionOperativeAndVbhn(items);
    assert.equal(operative.length, 1);
    assert.equal(consolidatedVbhn.length, 2);
  });

  it("formats Word review comments with VBHN warning, bilingual disclaimer, and secret redaction", () => {
    const fakeKey = "dos_" + "sk_leak_123456789";
    const comment = formatWordCommentText({
      lang: "en",
      heading: "Citation Check",
      lines: [`Doc 05/2024/VBHN-VPQH token=${fakeKey}`],
      hasVbhn: true,
    });
    assert.doesNotMatch(comment, /leak_123456789/);
    assert.ok(comment.includes(VBHN_WARNINGS.en));
    assert.ok(comment.includes(LEGAL_DISCLAIMERS.en));
  });
});

describe("Fail-Closed Risk Gate & Verdict Classifiers", () => {
  it("classifies REFUSE, HOLD, WARN, and ALLOW fail-closed", () => {
    assert.equal(classifyRiskGate(null).decision, "REFUSE");
    assert.equal(
      classifyRiskGate({ overall_status: "seller_not_found" }).decision,
      "REFUSE"
    );
    assert.equal(
      classifyRiskGate({ overall_status: "revoked" }).decision,
      "REFUSE"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "high",
        entity_profile: { tax_status_code: "03" },
      }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "low",
        entity_profile: { degraded: true },
      }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "brand_new_unknown_status",
      }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "medium",
        warnings: ["Partial coverage"],
      }).decision,
      "WARN"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "no_adverse_record",
        entity_profile: { taxpayer_status: "active", tax_status_code: "00" },
        confirmed_signals: [],
        upcoming_notices: [{ notice_type: "tax_debt_public", effective_date: "2027-01-15" }],
      }).decision,
      "WARN"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "no_adverse_record",
        entity_profile: { taxpayer_status: "active", tax_status_code: "00" },
        confirmed_signals: [],
        fuzzy_candidates: [{ tax_code: "0101234568", official_name: "Similar Co" }],
      }).decision,
      "WARN"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "no_adverse_record",
        entity_profile: { taxpayer_status: "active", tax_status_code: "00" },
        confirmed_signals: [
          { notice_type: "tax_invoice_suspension_lifted", is_active: true },
        ],
      }).decision,
      "ALLOW"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "no_adverse_record",
      }).decision,
      "HOLD"
    );
    // An extra upcoming notice must NEVER downgrade an unknown tax_status_code from HOLD to WARN
    assert.equal(
      classifyRiskGate({
        overall_status: "no_adverse_record",
        entity_profile: { tax_status_code: "unknown" },
        upcoming_notices: [{ notice_type: "tax_debt_public" }],
      }).decision,
      "HOLD"
    );
    assert.equal(
      classifyRiskGate({
        overall_status: "low",
        entity_profile: { taxpayer_status: "active", tax_status_code: "00" },
        confirmed_signals: [],
      }).decision,
      "ALLOW"
    );
  });

  it("classifies citation verdicts, full citation payloads (fail-closed), and effectiveness statuses", () => {
    assert.equal(classifyCitationVerdict("supported"), "ok");
    assert.equal(classifyCitationVerdict("partially_supported"), "warn");
    assert.equal(classifyCitationVerdict("expired"), "danger");
    assert.equal(classifyCitationVerdict("not_found"), "danger");

    // Full-payload fail-closed citation classification
    assert.deepEqual(
      classifyCitationResult({
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: { confidence: "high" },
      }),
      { severity: "ok", label: "VERIFIED" }
    );
    assert.deepEqual(
      classifyCitationResult({
        verdict: "supported",
        citation_exists: false,
        effective_on_date: true,
      }),
      { severity: "danger", label: "NOT FOUND" }
    );
    assert.deepEqual(
      classifyCitationResult({
        verdict: "supported",
        citation_exists: true,
        effective_on_date: false,
      }),
      { severity: "danger", label: "NOT EFFECTIVE ON DATE" }
    );
    assert.deepEqual(
      classifyCitationResult({
        verdict: "expired",
        citation_exists: true,
        effective_on_date: false,
      }),
      { severity: "danger", label: "EXPIRED" }
    );
    assert.deepEqual(
      classifyCitationResult(
        {
          verdict: "supported",
          citation_exists: true,
          effective_on_date: true,
          is_vbhn: true,
        }
      ),
      { severity: "warn", label: "VBHN REFERENCE ONLY" }
    );
    assert.deepEqual(
      classifyCitationResult(
        {
          verdict: "supported",
          citation_exists: true,
          effective_on_date: true,
        },
        { articleUnresolved: true }
      ),
      { severity: "warn", label: "ARTICLE UNRESOLVED" }
    );
    assert.deepEqual(
      classifyCitationResult({
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: { confidence: "insufficient_evidence" },
      }),
      { severity: "danger", label: "INSUFFICIENT EVIDENCE" }
    );
    assert.deepEqual(
      classifyCitationResult({
        verdict: "supported",
        citation_exists: true,
        effective_on_date: null,
      }),
      { severity: "warn", label: "UNVERIFIED DATE" }
    );

    assert.equal(classifyEffectivenessStatus("effective"), "ok");
    assert.equal(classifyEffectivenessStatus("amended"), "warn");
    assert.equal(classifyEffectivenessStatus("expired"), "danger");
  });
});

describe("Loopback HTTP API Client Tests", () => {
  let server;
  let baseUrl;
  const recordedRequests = [];

  before(async () => {
    server = http.createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const body = rawBody ? JSON.parse(rawBody) : null;
      recordedRequests.push({
        method: req.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams.entries()),
        auth: req.headers.authorization ?? null,
        requestId: req.headers["x-request-id"] ?? null,
        body,
      });

      const sendJson = (status, data) => {
        res.writeHead(status, {
          "Content-Type": "application/json",
          "X-Request-Id": "srv-req-487",
        });
        res.end(JSON.stringify(data));
      };

      if (req.method === "POST" && url.pathname === "/v1/law/citations/verify") {
        if (body.cited_doc_number === "05/2024/VBHN-VPQH") {
          return sendJson(200, {
            verdict: "partially_supported",
            citation_exists: true,
            effective_on_date: true,
            evidence_pack: {
              evidence: [
                { doc_uri: "vn/vbhn/2024/05-2024-vbhn-vpqh", doc_type: "vbhn" },
                { doc_uri: "vn/luat/2020/59-2020-qh14", doc_type: "luat" },
              ],
            },
          });
        }
        return sendJson(200, {
          verdict: "supported",
          citation_exists: true,
          effective_on_date: true,
          evidence_pack: {
            evidence: [{ doc_uri: "vn/luat/2020/59-2020-qh14", doc_type: "luat" }],
          },
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/effectiveness") {
        return sendJson(200, {
          uri: body.doc_uri_or_node_uri,
          as_of_date: body.as_of_date,
          effectiveness_status: body.doc_uri_or_node_uri.includes("vbhn")
            ? "effective"
            : "amended",
          valid_range: ["2021-01-01", null],
          modifying_edges: [],
          warnings: [],
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/law/risk/lookup") {
        if (body.tax_code === "0312345678") {
          return sendJson(200, {
            tax_code: body.tax_code,
            overall_status: "high",
            entity_profile: {
              official_name: "Cong ty Rủi ro TNHH",
              taxpayer_status: "ceased",
              tax_status_code: "03",
            },
            confirmed_signals: [{ notice_type: "tax_status_03_ceased", is_active: true }],
            official_deep_links: {
              gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
              gdt_invoice_risk_lookup: "https://hoadondientu.gdt.gov.vn/",
            },
          });
        }
        return sendJson(200, {
          tax_code: body.tax_code,
          overall_status: "low",
          entity_profile: {
            official_name: "Cong ty Minh Bach JSC",
            taxpayer_status: "active",
            tax_status_code: "00",
          },
          confirmed_signals: [],
          official_deep_links: {
            gdt_taxpayer_lookup: "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
          },
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/procedures") {
        if (url.searchParams.get("q") === "trigger-redirect") {
          res.writeHead(302, { Location: "https://evil.example.com/steal" });
          return res.end();
        }
        if (url.searchParams.get("q") === "trigger-secret-error") {
          return sendJson(401, {
            error: {
              code: "UNAUTHORIZED",
              message: `Invalid key ${req.headers.authorization}`,
            },
          });
        }
        return sendJson(200, {
          items: [
            {
              procedure_code: "1.000123",
              name: "Đăng ký thành lập doanh nghiệp",
              is_ministry: false,
              is_province: true,
              is_ward: false,
              promulgating_agency_name: "Sở Kế hoạch và Đầu tư",
              legal_basis_count: 4,
              has_drift_alert: false,
              source_url: "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
            },
          ],
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/procedures/1.000123") {
        return sendJson(200, {
          procedure_code: "1.000123",
          name: "Đăng ký thành lập doanh nghiệp",
          is_ministry: false,
          is_province: true,
          is_ward: false,
          promulgating_agency_name: "Sở Kế hoạch và Đầu tư",
          legal_basis_count: 4,
          has_drift_alert: false,
          source_url: "https://dichvucong.gov.vn/p/home/dvc.html",
        });
      }

      if (req.method === "GET" && url.pathname === "/v1/law/procedures/2.002043.H26") {
        return sendJson(200, {
          procedure_code: "2.002043.H26",
          name: "Thủ tục cấp giấy phép hoạt động",
          is_ministry: false,
          is_province: true,
          is_ward: false,
          promulgating_agency_name: "UBND Tỉnh",
          has_drift_alert: true,
          source_url: "https://dichvucong.gov.vn/p/home/dvc.html",
        });
      }

      return sendJson(404, { error: { code: "NOT_FOUND", message: "Unknown route" } });
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}/v1/law`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("executes all 4 core endpoints and end-to-end scanContractSelection", async () => {
    const fakeKey = "dos_" + "sk_loopback_unit_key_1234";
    const client = createWordAddinApiClient({ baseUrl, apiKey: fakeKey });

    const citeRes = await client.verifyCitation({
      claimText: "Điều 10 Luật 59/2020/QH14",
      citedDocNumber: "59/2020/QH14",
      citedArticle: "Điều 10",
      asOfDate: "2026-12-23",
    });
    assert.equal(citeRes.verdict, "supported");
    assert.equal(citeRes.is_vbhn, false);
    assert.equal(citeRes.operative_evidence.length, 1);

    const effRes = await client.checkEffectiveness({
      docUriOrNodeUri: "vn/luat/2020/59-2020-qh14",
      asOfDate: "2026-12-23",
    });
    assert.equal(effRes.effectiveness_status, "amended");
    assert.equal(effRes.is_vbhn, false);

    const riskRes = await client.lookupBusinessRisk({ taxCode: "0312345678" });
    assert.equal(riskRes.risk_gate.decision, "HOLD");

    // lookupBusinessRisk normalizes 13-digit unhyphenated and spaced branch MSTs
    const branchRiskRes = await client.lookupBusinessRisk({
      taxCode: "0101234567001",
    });
    assert.equal(branchRiskRes.tax_code, "0101234567-001");

    const procRes = await client.getProcedure("2.002043.H26", "2026-12-23");
    assert.equal(procRes.procedure_code, "2.002043.H26");
    assert.equal(
      procRes.sanitized_source_url,
      "https://dichvucong.gov.vn/p/home/dvc.html"
    );

    // Verify searchProcedures sends OpenAPI canonical `page_size` and never `limit`
    const procSearchRes = await client.searchProcedures({
      q: "1.000123",
      pageSize: 10,
    });
    assert.equal(procSearchRes.items[0].procedure_code, "1.000123");
    const procSearchReq = recordedRequests.find(
      (r) => r.path === "/v1/law/procedures" && r.query.q === "1.000123"
    );
    assert.equal(procSearchReq?.query?.page_size, "10");
    assert.equal(procSearchReq?.query?.limit, undefined);

    const scan = await client.scanContractSelection(
      "Theo Văn bản hợp nhất 05/2024/VBHN-VPQH (vn/vbhn/2024/05-2024-vbhn-vpqh), MST 0101234567, mã thủ tục 1.000123.",
      { asOfDate: "2026-12-23" }
    );
    assert.equal(scan.citationResults.length, 1);
    assert.equal(scan.citationResults[0].ok, true);
    assert.equal(scan.citationResults[0].data.is_vbhn, true);
    assert.equal(scan.citationResults[0].data.vbhn_evidence.length, 1);
    assert.equal(scan.effectivenessResults[0].data.is_vbhn, true);
    assert.equal(scan.riskResults[0].data.risk_gate.decision, "ALLOW");
    assert.equal(scan.procedureResults[0].data.procedure_code, "1.000123");
    const procDetailReq = recordedRequests.find(
      (r) => r.path === "/v1/law/procedures/1.000123"
    );
    assert.equal(procDetailReq?.query?.as_of_date, "2026-12-23");

    // Verify skipped counts when >5 MSTs are present
    const manyMstScan = await client.scanContractSelection(
      "MST 0101000001, 0101000002, 0101000003, 0101000004, 0101000005, 0101000006",
      { asOfDate: "2026-12-23", maxPerKind: 5 }
    );
    assert.equal(manyMstScan.riskResults.length, 5);
    assert.equal(manyMstScan.skipped.taxCodes, 1);

    // Verify MST was sent strictly via POST JSON body, never in query params
    const riskReqs = recordedRequests.filter((r) => r.path === "/v1/law/risk/lookup");
    assert.ok(riskReqs.length >= 2);
    for (const r of riskReqs) {
      assert.equal(r.method, "POST");
      assert.deepEqual(r.query, {});
      assert.ok(typeof r.body?.tax_code === "string");
    }
  });

  it("blocks HTTP 302 redirects via redirect: 'error' and redacts secrets from API errors", async () => {
    const fakeKey = "dos_" + "sk_secret_never_leak_9999";
    const client = createWordAddinApiClient({ baseUrl, apiKey: fakeKey });

    await assert.rejects(
      () => client.searchProcedures({ q: "trigger-redirect" }),
      (err) => err instanceof DosLawWordAddinApiError && err.code === "NETWORK_ERROR"
    );

    await assert.rejects(
      () => client.searchProcedures({ q: "trigger-secret-error" }),
      (err) => {
        assert.ok(err instanceof DosLawWordAddinApiError);
        assert.equal(err.status, 401);
        assert.doesNotMatch(err.message, /secret_never_leak_9999/);
        assert.match(err.message, /\[REDACTED\]/);
        return true;
      }
    );
  });
});
