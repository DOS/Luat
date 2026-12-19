import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDocumentUri,
  buildNodeUri,
  extractDocumentUri,
  isConsolidatedLegalDocRef,
  isValidCanonicalUri,
  isValidDocumentUri,
  LEGAL_DOC_TYPES,
  normalizeDocNumber,
  parseCanonicalUri,
} from "../src/index.js";

describe("Canonical URI helpers", () => {
  it("parses valid document and structural node URIs across canonical doc_types", () => {
    assert.equal(LEGAL_DOC_TYPES.length, 15);
    assert.equal(isValidDocumentUri("vn/luat/2019/38-2019-qh14"), true);

    const parsed = parseCanonicalUri("vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a");
    assert.ok(parsed);
    assert.equal(parsed.country, "vn");
    assert.equal(parsed.docType, "nd");
    assert.equal(parsed.year, 2020);
    assert.equal(parsed.normalizedNumber, "123-nd-cp");
    assert.equal(parsed.docUri, "vn/nd/2020/123-nd-cp");
    assert.equal(parsed.nodeType, "point");
    assert.equal(parsed.isDocumentUri, false);
    assert.equal(extractDocumentUri(parsed.raw), "vn/nd/2020/123-nd-cp");
    assert.deepEqual(parsed.segments, [
      { prefix: "art", id: "10" },
      { prefix: "cl", id: "2" },
      { prefix: "pt", id: "a" },
    ]);
  });

  it("normalizes Vietnamese document numbers and builds URIs", () => {
    assert.equal(normalizeDocNumber("123/2020/NĐ-CP"), "123-2020-nd-cp");
    const docUri = buildDocumentUri("LUAT", 2019, "38-2019-QH14");
    assert.equal(docUri, "vn/luat/2019/38-2019-qh14");
    const nodeUri = buildNodeUri(docUri, [
      { prefix: "art", id: "10a" },
      { prefix: "cl", id: "2" },
    ]);
    assert.equal(nodeUri, "vn/luat/2019/38-2019-qh14/art-10a/cl-2");
    assert.equal(isValidCanonicalUri(nodeUri), true);
  });

  it("rejects unknown doc_types, out-of-order hierarchy, and malformed URIs", () => {
    assert.equal(isValidCanonicalUri(""), false);
    assert.equal(isValidCanonicalUri("us/nd/2020/123"), false);
    assert.equal(isValidCanonicalUri("vn/unknown/2020/123"), false);
    assert.equal(isValidCanonicalUri("vn/nd/1899/123-nd-cp"), false);
    assert.equal(isValidCanonicalUri("vn/nd/2020/123-nd-cp/cl-2/art-10"), false);
    assert.equal(isValidCanonicalUri("vn/nd/2020/123-nd-cp/part-1/app-1"), false);
    assert.equal(isValidCanonicalUri("vn/ND/2020/123-nd-cp"), false);
  });

  it("detects consolidated legal document references (VBHN) via URI or doc number", () => {
    assert.equal(isConsolidatedLegalDocRef("vn/vbhn/2025/01-vbhn-btc"), true);
    assert.equal(
      isConsolidatedLegalDocRef("  VN/VBHN/2025/01-VBHN-BTC  "),
      true
    );
    assert.equal(
      isConsolidatedLegalDocRef("vn/vbhn/2025/01-vbhn-btc/art-10"),
      true
    );
    assert.equal(isConsolidatedLegalDocRef(null, "01/VBHN-VPQH"), true);
    assert.equal(isConsolidatedLegalDocRef(undefined, "VBHN 02/2025"), true);
    assert.equal(isConsolidatedLegalDocRef("", "2025-vbhn-btc"), true);
    assert.equal(isConsolidatedLegalDocRef("   ", "  vbhn  "), true);
    // Falls through to docNumber when docUri is non-VBHN or unparseable
    assert.equal(
      isConsolidatedLegalDocRef("vn/nd/2025/70-nd-cp", "01/VBHN-VPQH"),
      true
    );
    assert.equal(
      isConsolidatedLegalDocRef("not-a-canonical-uri", "VBHN 02/2025"),
      true
    );

    // Non-VBHN documents, substring false positives, and empty/nullish inputs
    assert.equal(isConsolidatedLegalDocRef("vn/nd/2025/70-nd-cp"), false);
    assert.equal(
      isConsolidatedLegalDocRef("vn/nd/2025/70-nd-cp", "70/2025/NĐ-CP"),
      false
    );
    assert.equal(isConsolidatedLegalDocRef(null, "70/2025/NĐ-CP"), false);
    assert.equal(isConsolidatedLegalDocRef(null, "abcVBHNdef"), false);
    assert.equal(isConsolidatedLegalDocRef(null, "VBHN123"), false);
    assert.equal(isConsolidatedLegalDocRef(null, "123VBHN"), false);
    assert.equal(isConsolidatedLegalDocRef("", ""), false);
    assert.equal(isConsolidatedLegalDocRef("   ", "   "), false);
    assert.equal(isConsolidatedLegalDocRef(null, null), false);
    assert.equal(isConsolidatedLegalDocRef(), false);
  });
});
