#!/usr/bin/env node
/**
 * DOS Law Sandbox Template 04: templates-and-vbhn
 *
 * Demonstrates:
 *  1. Curated Contract Templates listing, detail lookup, and `.docx` export URL validation & download.
 *  2. Canonical ELI/AKN URI parser & validator (`vn/<doc_type>/<year>/<slug>[/segments...]`).
 *  3. VBHN (`isConsolidatedLegalDocRef`) editorial vs operative statute walkthrough.
 *
 * Run offline (default in StackBlitz/CodeSandbox):
 *   node index.mjs --mock
 *
 * Run against live API:
 *   DOS_API_KEY=<your-api-key> node index.mjs
 */

import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const REQUEST_TIMEOUT_MS = 10_000;

const LEGAL_DOC_TYPES = new Set([
  "hp",
  "bl",
  "luat",
  "nq",
  "pl",
  "l",
  "nd",
  "qd",
  "tt",
  "ttlt",
  "ct",
  "vbhn",
  "cv",
  "tb",
  "khac",
]);
const SEGMENT_DEPTH = { part: 1, ch: 2, sec: 3, art: 4, cl: 5, pt: 6, app: 1 };
const YEAR_RE = /^(19\d{2}|20\d{2}|21\d{2})$/;
const DOC_NUMBER_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const NODE_SEGMENT_RE = /^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const CONSOLIDATED_URI_PREFIX_RE = /^vn\/vbhn\//i;
const CONSOLIDATED_DOC_NUMBER_RE = /(?:^|[\/\s-])vbhn(?:[\/\s-]|$)/i;
const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DOCX_DOWNLOAD_PATH_RE = /^\/v1\/law\/templates\/curated:[a-z0-9]+(?:-[a-z0-9]+)*\/docx$/;

export function redactSecrets(value, extraSecrets = []) {
  let text = String(value ?? "");
  for (const secret of extraSecrets) {
    if (typeof secret === "string" && secret.length >= 4) {
      text = text.split(secret).join("[REDACTED]");
    }
  }
  return text
    .replace(/\bdos_sk_[A-Za-z0-9_-]{4,}\b/g, "dos_sk_[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[REDACTED]");
}

export function validateApiBaseUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new RangeError("DOS_LAW_BASE_URL must be a non-empty URL.");
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new RangeError("Invalid DOS_LAW_BASE_URL: malformed URL.");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new RangeError("DOS_LAW_BASE_URL must not contain embedded credentials.");
  }
  const hostname = parsed.hostname.toLowerCase();
  if (parsed.protocol === "https:") {
    return parsed.toString().replace(/\/+$/, "");
  }
  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(hostname)) {
    return parsed.toString().replace(/\/+$/, "");
  }
  throw new RangeError(
    `Unsafe DOS_LAW_BASE_URL protocol/host (${parsed.protocol}//${hostname}): only https:// or loopback http:// (127.0.0.1, localhost, [::1]) is allowed.`
  );
}

function fallbackParseCanonicalUri(uri) {
  if (
    typeof uri !== "string" ||
    uri.length < 8 ||
    uri.length > 256 ||
    uri !== uri.trim() ||
    uri.includes("..") ||
    uri.includes("//") ||
    uri.includes("\\")
  ) {
    return null;
  }
  const parts = uri.split("/");
  if (parts.length < 4) return null;
  const [country, docType, rawYear, slug, ...rawSegments] = parts;
  if (
    country !== "vn" ||
    !LEGAL_DOC_TYPES.has(docType) ||
    !YEAR_RE.test(rawYear) ||
    !DOC_NUMBER_SLUG_RE.test(slug)
  ) {
    return null;
  }
  let lastDepth = 0;
  const segments = [];
  for (const rawSeg of rawSegments) {
    const match = NODE_SEGMENT_RE.exec(rawSeg);
    if (!match) return null;
    const prefix = match[1];
    const depth = SEGMENT_DEPTH[prefix];
    if (depth <= lastDepth) return null;
    lastDepth = depth;
    segments.push({ prefix, id: match[2] });
  }
  return {
    raw: uri,
    country: "vn",
    docType,
    year: Number.parseInt(rawYear, 10),
    normalizedNumber: slug,
    docUri: `vn/${docType}/${rawYear}/${slug}`,
    segments,
    isDocumentUri: segments.length === 0,
  };
}

function fallbackIsConsolidatedLegalDocRef(docUri, docNumber) {
  const trimmedUri = typeof docUri === "string" ? docUri.trim() : "";
  if (trimmedUri.length > 0) {
    if (CONSOLIDATED_URI_PREFIX_RE.test(trimmedUri)) return true;
    if (fallbackParseCanonicalUri(trimmedUri)?.docType === "vbhn") return true;
  }
  const trimmedNum = typeof docNumber === "string" ? docNumber.trim() : "";
  if (trimmedNum.length > 0) {
    return CONSOLIDATED_DOC_NUMBER_RE.test(trimmedNum);
  }
  return false;
}

function fallbackIsValidCuratedTemplateId(id) {
  return typeof id === "string" && id.trim().length <= 128 && CURATED_TEMPLATE_ID_RE.test(id.trim());
}

function fallbackIsValidDocxDownloadPath(path) {
  return typeof path === "string" && path.trim().length <= 160 && DOCX_DOWNLOAD_PATH_RE.test(path.trim());
}

async function loadHelpers() {
  for (const specifier of ["@dos.ai/law", "../../../sdks/typescript/dist/index.js"]) {
    try {
      const mod = await import(specifier);
      if (mod?.parseCanonicalUri && mod?.isConsolidatedLegalDocRef) {
        return {
          source: specifier,
          parseCanonicalUri: mod.parseCanonicalUri,
          isConsolidatedLegalDocRef: mod.isConsolidatedLegalDocRef,
          isValidCuratedTemplateId: mod.isValidCuratedTemplateId ?? fallbackIsValidCuratedTemplateId,
          isValidDocxDownloadPath: mod.isValidDocxDownloadPath ?? fallbackIsValidDocxDownloadPath,
        };
      }
    } catch {
      // Fall through to pure Node 22 stdlib fallback.
    }
  }
  return {
    source: "node-stdlib-fallback",
    parseCanonicalUri: fallbackParseCanonicalUri,
    isConsolidatedLegalDocRef: fallbackIsConsolidatedLegalDocRef,
    isValidCuratedTemplateId: fallbackIsValidCuratedTemplateId,
    isValidDocxDownloadPath: fallbackIsValidDocxDownloadPath,
  };
}

async function startMockTemplatesServer() {
  const sampleTemplate = {
    id: "curated:hop-dong-dich-vu",
    title: "Hợp đồng cung cấp dịch vụ (Song ngữ Việt - Anh)",
    source_type: "curated",
    category: "commercial",
    language: "vi",
    status: "valid",
    docx_download_path: "/v1/law/templates/curated:hop-dong-dich-vu/docx",
    legal_basis: [
      {
        doc_uri: "vn/bl/2015/91-2015-qh13",
        doc_number: "91/2015/QH13",
        title: "Bộ luật Dân sự 2015",
      },
    ],
  };

  // Minimal ZIP/OOXML signature header (PK\x03\x04) for offline mock verification
  const mockDocxBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);

  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");

    if (req.method === "GET" && reqUrl.pathname === "/v1/law/templates") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          items: [sampleTemplate],
          pagination: { page: 1, limit: 10, total: 1, total_pages: 1 },
          counts_by_source: { curated: 1, official_procedure: 0, official_appendix: 0 },
        })
      );
      return;
    }

    if (
      req.method === "GET" &&
      decodeURIComponent(reqUrl.pathname) === "/v1/law/templates/curated:hop-dong-dich-vu"
    ) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(sampleTemplate));
      return;
    }

    if (
      req.method === "GET" &&
      decodeURIComponent(reqUrl.pathname) === "/v1/law/templates/curated:hop-dong-dich-vu/docx"
    ) {
      res.writeHead(200, {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": 'attachment; filename="hop-dong-dich-vu.docx"',
      });
      res.end(mockDocxBytes);
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ code: "NOT_FOUND", message: `Unknown route ${reqUrl.pathname}` }));
  });

  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1/law`,
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolveClose) => server.close(() => resolveClose())),
  };
}

async function fetchWithTimeout(url, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function runSandbox({ mock = false, env = process.env } = {}) {
  const apiKey = env.DOS_API_KEY || (mock ? "demo_mock_key_only" : "");
  const secretsToRedact = apiKey ? [apiKey] : [];

  if (!mock && !apiKey) {
    throw new Error("DOS_API_KEY is required in live mode. Pass --mock for offline loopback mode.");
  }

  const configuredBaseUrl = validateApiBaseUrl(env.DOS_LAW_BASE_URL || DEFAULT_BASE_URL);
  const helpers = await loadHelpers();

  let mockServer = null;
  try {
    const baseUrl = mock
      ? (mockServer = await startMockTemplatesServer()).baseUrl
      : configuredBaseUrl;
    const apiOrigin = new URL(baseUrl).origin;

    // Step 1: Curated Contract Templates & .docx export URL
    const listRes = await fetchWithTimeout(`${baseUrl}/templates?source=curated&status=valid`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    });
    if (!listRes.ok) {
      throw new Error(`GET /templates failed with HTTP ${listRes.status}`);
    }
    const listData = await listRes.json();
    const firstTemplate = listData.items?.[0];
    if (!firstTemplate) {
      throw new Error("No curated templates returned.");
    }

    const templateIdValid = helpers.isValidCuratedTemplateId(firstTemplate.id);
    const docxPath =
      firstTemplate.docx_download_path ?? `/v1/law/templates/${firstTemplate.id}/docx`;
    const docxPathValid = helpers.isValidDocxDownloadPath(docxPath);
    const docxExportUrl = `${apiOrigin}${docxPath}`;

    let docxDownloadCheck = { downloaded: false, bytes: 0, zip_magic_valid: false };
    if (mock && docxPathValid) {
      const docxRes = await fetchWithTimeout(docxExportUrl, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        },
      });
      if (!docxRes.ok) {
        throw new Error(`GET ${docxPath} failed with HTTP ${docxRes.status}`);
      }
      const bytes = Buffer.from(await docxRes.arrayBuffer());
      docxDownloadCheck = {
        downloaded: true,
        bytes: bytes.length,
        zip_magic_valid:
          bytes.length >= 4 &&
          bytes[0] === 0x50 &&
          bytes[1] === 0x4b &&
          bytes[2] === 0x03 &&
          bytes[3] === 0x04,
      };
    }

    // Step 2: Canonical ELI/AKN URI validator walkthrough
    const uriSamples = [
      "vn/nd/2020/123-nd-cp/art-10/cl-1",
      "vn/luat/2019/45-2019-qh14",
      "vn/vbhn/2023/17-vbhn-vpqh",
      "vn/invalid/2020/123",
      "vn/nd/2020/123-nd-cp/cl-1/art-10",
    ];
    const uriValidation = uriSamples.map((uri) => {
      const parsed = helpers.parseCanonicalUri(uri);
      return {
        uri,
        valid: parsed !== null,
        doc_uri: parsed?.docUri ?? null,
        doc_type: parsed?.docType ?? null,
      };
    });

    // Step 3: VBHN editorial vs operative statute walkthrough
    const vbhnCandidates = [
      {
        doc_uri: "vn/vbhn/2023/17-vbhn-vpqh",
        doc_number: "17/VBHN-VPQH",
        note: "Văn bản hợp nhất (editorial consolidated text — cite underlying operative statute + amending acts for binding legal authority).",
      },
      {
        doc_uri: "vn/nd/2020/123-nd-cp",
        doc_number: "123/2020/ND-CP",
        note: "Nghị định (operative normative legal document with binding legal force).",
      },
    ];
    const vbhnWalkthrough = vbhnCandidates.map((item) => {
      const isVbhn = helpers.isConsolidatedLegalDocRef(item.doc_uri, item.doc_number);
      return {
        doc_uri: item.doc_uri,
        doc_number: item.doc_number,
        is_consolidated_vbhn: isVbhn,
        classification: isVbhn ? "editorial_consolidated_reference" : "operative_statute",
        guidance: item.note,
      };
    });

    return {
      template: "templates-and-vbhn",
      mode: mock ? "mock" : "live",
      sdk_source: helpers.source,
      endpoint: mock ? "http://127.0.0.1:<ephemeral>/v1/law" : baseUrl,
      secret_redacted: true,
      curated_template_demo: {
        template_id: firstTemplate.id,
        template_id_valid: templateIdValid,
        docx_download_path: docxPath,
        docx_path_valid: docxPathValid,
        docx_export_url: mock ? `https://api.dos.ai${docxPath}` : docxExportUrl,
        docx_download_check: docxDownloadCheck,
      },
      canonical_uri_validator: uriValidation,
      vbhn_walkthrough: vbhnWalkthrough,
    };
  } catch (err) {
    throw new Error(redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact));
  } finally {
    if (mockServer) {
      await mockServer.close();
    }
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const mock = process.argv.includes("--mock");
  runSandbox({ mock })
    .then((report) => {
      const safeJson = redactSecrets(JSON.stringify(report, null, 2), [
        process.env.DOS_API_KEY ?? "",
      ]);
      process.stdout.write(`${safeJson}\n`);
    })
    .catch((err) => {
      const safeMsg = redactSecrets(err instanceof Error ? err.message : String(err), [
        process.env.DOS_API_KEY ?? "",
      ]);
      process.stderr.write(`Error: ${safeMsg}\n`);
      process.exitCode = 1;
    });
}
