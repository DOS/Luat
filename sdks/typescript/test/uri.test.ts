import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDocumentUri,
  buildNodeUri,
  isValidCanonicalUri,
  parseCanonicalUri,
} from "../src/uri.js";

describe("Canonical URI helpers", () => {
  it("parses valid document and structural node URIs", () => {
    const parsed = parseCanonicalUri("vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a");
    assert.ok(parsed);
    assert.equal(parsed.country, "vn");
    assert.equal(parsed.docType, "nd");
    assert.equal(parsed.year, 2020);
    assert.equal(parsed.normalizedNumber, "123-nd-cp");
    assert.equal(parsed.docUri, "vn/nd/2020/123-nd-cp");
    assert.deepEqual(parsed.segments, [
      { prefix: "art", id: "10" },
      { prefix: "cl", id: "2" },
      { prefix: "pt", id: "a" },
    ]);
  });

  it("builds valid URIs and round-trips", () => {
    const docUri = buildDocumentUri("ND", 2020, "123-ND-CP");
    assert.equal(docUri, "vn/nd/2020/123-nd-cp");
    const nodeUri = buildNodeUri(docUri, [
      { prefix: "art", id: "10a" },
      { prefix: "cl", id: "2" },
    ]);
    assert.equal(nodeUri, "vn/nd/2020/123-nd-cp/art-10a/cl-2");
    assert.equal(isValidCanonicalUri(nodeUri), true);
  });

  it("rejects malformed URIs", () => {
    assert.equal(isValidCanonicalUri(""), false);
    assert.equal(isValidCanonicalUri("us/nd/2020/123"), false);
    assert.equal(isValidCanonicalUri("vn/nd/20/123-nd-cp"), false);
    assert.equal(isValidCanonicalUri("vn/nd/2020/123-nd-cp/bad-1"), false);
    assert.equal(isValidCanonicalUri("vn/ND/2020/123-nd-cp"), false);
  });
});
