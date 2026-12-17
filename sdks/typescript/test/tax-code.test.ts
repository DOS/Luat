import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  TAX_CODE_KINDS,
  VIETNAM_TAX_CODE_REGEX,
  classifyTaxCodeKind,
  isValidTaxCode,
  normalizeTaxCode,
} from "../src/index.js";

describe("TaxCode helpers (strict ASCII)", () => {
  it("validates and classifies 10-digit enterprise, 10-3 branch, and 12-digit CCCD HKD tax codes", () => {
    assert.deepEqual(TAX_CODE_KINDS, ["enterprise", "branch", "household"]);
    assert.equal(VIETNAM_TAX_CODE_REGEX.test("0101234567"), true);

    assert.equal(isValidTaxCode("0101234567"), true);
    assert.equal(isValidTaxCode("  0101234567  "), true);
    assert.equal(classifyTaxCodeKind("0101234567"), "enterprise");
    assert.equal(normalizeTaxCode("  0101234567  "), "0101234567");

    assert.equal(isValidTaxCode("0101234567-001"), true);
    assert.equal(classifyTaxCodeKind("0101234567-001"), "branch");

    assert.equal(isValidTaxCode("001090012345"), true);
    assert.equal(classifyTaxCodeKind("001090012345"), "household");
  });

  it("rejects malformed lengths, punctuation, letters, and non-ASCII Unicode digits", () => {
    const invalidCodes = [
      "",
      "   ",
      "010123456", // 9 digits
      "01012345678", // 11 digits
      "0101234567890", // 13 digits
      "0101234567-01", // 2-digit branch suffix
      "0101234567-0001", // 4-digit branch suffix
      "010123456-001", // 9-digit base with branch
      "010123456A", // ASCII letter
      "0101234567_001", // underscore
      "٠١٢٣٤٥٦٧٨٩", // Arabic-Indic digits (10)
      "０１２３４５６７８９", // Fullwidth digits (10)
      "०१२३४५६७८९", // Devanagari digits (10)
      "٠١٢٣٤٥٦٧٨٩٠١", // Arabic-Indic digits (12)
      "０１２３４５６７８９-００１", // Fullwidth branch
    ];

    for (const code of invalidCodes) {
      assert.equal(isValidTaxCode(code), false, `Expected invalid tax code: ${code}`);
      assert.throws(() => classifyTaxCodeKind(code), RangeError);
      assert.throws(() => normalizeTaxCode(code), RangeError);
    }
  });
});
