/**
 * Offline XML validation tests for Microsoft Word Office.js Add-in `manifest.xml`
 * and `package.json` metadata (`examples/word-addin/`).
 *
 * Run: `node --test examples/word-addin/test/manifest.test.mjs`
 *
 * @license Apache-2.0
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ADDIN_ROOT = resolve(__dirname, "..");
const MANIFEST_PATH = resolve(ADDIN_ROOT, "manifest.xml");
const PKG_PATH = resolve(ADDIN_ROOT, "package.json");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OFFICE_VERSION_RE = /^\d+\.\d+\.\d+\.\d+$/;

/**
 * Lightweight zero-dependency XML tag balance checker.
 */
function assertBalancedXmlTags(xml) {
  const cleaned = xml
    .replace(/<\?xml[\s\S]*?\?>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const tagRe = /<\/?([A-Za-z_][A-Za-z0-9_:-]*)(?:\s[^<>]*?)?(\/?)>/g;
  const stack = [];
  let match;
  while ((match = tagRe.exec(cleaned)) !== null) {
    const full = match[0];
    const tagName = match[1];
    const isSelfClosing = match[2] === "/";
    if (isSelfClosing) {
      continue;
    }
    if (full.startsWith("</")) {
      const top = stack.pop();
      assert.equal(
        top,
        tagName,
        `Mismatched closing tag </${tagName}> (expected </${top ?? "EOF"}>)`
      );
    } else {
      stack.push(tagName);
    }
  }
  assert.deepEqual(stack, [], `Unclosed XML tags: ${stack.join(", ")}`);
}

describe("Microsoft Word Office Add-in manifest.xml Validation", () => {
  const xml = readFileSync(MANIFEST_PATH, "utf8");

  it("has valid XML declaration, balanced tags, and TaskPaneApp root for Word Document host", () => {
    assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8" standalone="yes"\?>/);
    assertBalancedXmlTags(xml);
    assert.match(xml, /<OfficeApp\b[^>]*\bxsi:type="TaskPaneApp"/);
    assert.match(xml, /xmlns="http:\/\/schemas\.microsoft\.com\/office\/appforoffice\/1\.1"/);
    assert.match(xml, /<Host\s+Name="Document"\s*\/>/);
    assert.match(xml, /<Host\s+xsi:type="Document"\s*>/);
  });

  it("declares valid UUID <Id>, 4-part <Version>, provider, and bilingual VI/EN metadata", () => {
    const idMatch = xml.match(/<Id>\s*([^<]+?)\s*<\/Id>/);
    assert.ok(idMatch, "Missing <Id>");
    assert.match(idMatch[1], UUID_RE, `<Id> must be a valid UUID, got ${idMatch[1]}`);

    const verMatch = xml.match(/<Version>\s*([^<]+?)\s*<\/Version>/);
    assert.ok(verMatch, "Missing <Version>");
    assert.match(verMatch[1], OFFICE_VERSION_RE, `<Version> must be N.N.N.N, got ${verMatch[1]}`);
    assert.equal(verMatch[1], "0.38.0.0");

    assert.match(xml, /<ProviderName>DOS\.AI \(Luat\.app\)<\/ProviderName>/);
    assert.match(xml, /<DefaultLocale>vi-VN<\/DefaultLocale>/);
    assert.match(xml, /<Override\s+Locale="vi-VN"/);
  });

  it("pins <AppDomains> strictly to api.dos.ai & beta-api.dos.ai and forbids insecure/wildcard URLs", () => {
    const domains = Array.from(
      xml.matchAll(/<AppDomain>\s*([^<]+?)\s*<\/AppDomain>/g)
    ).map((m) => m[1]);
    assert.deepEqual(domains, ["https://api.dos.ai", "https://beta-api.dos.ai"]);

    // Every DefaultValue URL must be strict HTTPS (never http://, never wildcard, never retired host)
    const defaultValueUrls = Array.from(
      xml.matchAll(/\bDefaultValue="(https?:\/\/[^"]+)"/gi)
    ).map((m) => m[1]);
    assert.ok(defaultValueUrls.length >= 6, "Expected HTTPS URLs in DefaultValue attributes");
    for (const u of defaultValueUrls) {
      assert.ok(u.startsWith("https://"), `Non-HTTPS URL forbidden in manifest: ${u}`);
      assert.ok(!u.includes("*"), `Wildcard URL forbidden in manifest: ${u}`);
    }

    assert.doesNotMatch(xml, /<all_urls>/i);
    assert.doesNotMatch(xml, new RegExp(["law", "dos", "ai"].join("\\."), "i"));
    assert.match(
      xml,
      /<SourceLocation\s+DefaultValue="https:\/\/luat\.app\/word-addin\/taskpane\/taskpane\.html"\s*\/>/
    );
    assert.match(xml, /<Permissions>ReadWriteDocument<\/Permissions>/);
  });
});

describe("package.json Alignment & Zero-Dependency Policy", () => {
  it("matches active repo version 0.38.0, Apache-2.0 license, and zero runtime dependencies", () => {
    const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
    assert.equal(pkg.name, "dos-law-word-addin");
    assert.equal(pkg.version, "0.38.0");
    assert.equal(pkg.private, true);
    assert.equal(pkg.license, "Apache-2.0");
    assert.equal(pkg.type, "module");
    assert.equal(pkg.dependencies, undefined);
    assert.equal(pkg.devDependencies, undefined);
  });
});
