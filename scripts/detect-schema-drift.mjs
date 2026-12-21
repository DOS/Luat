#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  CANONICAL_VIETNAM_PROVINCE_CODES,
  parseSimpleYaml,
} from "./build-docs-site.mjs";
import {
  DEFAULT_TIMEOUT_MS,
  MCP_PROTOCOL_VERSION,
  extractOpenApiOperations,
  normalizeApiKey,
  normalizeOpenApiPath,
  parseSseJsonRpc,
} from "./smoke-live-contract.mjs";

export const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

export const CANONICAL_API_BASE_URL = "https://api.dos.ai/v1/law";
export const CANONICAL_MCP_URL = "https://api.dos.ai/mcp/law";
export const EXPECTED_REST_PATH_COUNT = 29;
export const EXPECTED_REST_OP_COUNT = 32;
export const EXPECTED_MCP_TOOL_COUNT = 18;
export const EXPECTED_CATALOG_Q_MAX_LENGTH = 160;
export const EXPECTED_LAW_ERROR_CODE_COUNT = 13;
export const EXPECTED_PROVINCE_CODE_COUNT = 64;
export const EXPECTED_EVIDENCE_PACK_REQUIRED = [
  "query_as_of_date",
  "answer_mode",
  "confidence",
  "evidence",
  "wiki_context",
  "warnings",
];

const HTTP_METHODS = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "options",
  "head",
  "trace",
]);

const ALLOWED_HTTPS_HOSTS = new Set(["api.dos.ai", "beta-api.dos.ai"]);
const ALLOWED_LOOPBACK_RAW_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const ALLOWED_LOOPBACK_PARSED_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const MAX_ERROR_SNIPPET_CHARS = 240;
const MAX_MCP_TOOL_PAGES = 20;

const IGNORED_UPSTREAM_PATHS = new Set([
  "/openapi.json",
  "/openapi.yaml",
  "/health",
  "/healthz",
  "/ready",
  "/readyz",
  "/metrics",
]);

export class CliUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "CliUsageError";
    this.exitCode = 2;
  }
}

function collectRedactionSecrets(extraSecrets = []) {
  const candidates = Array.isArray(extraSecrets)
    ? extraSecrets
    : extraSecrets
      ? [extraSecrets]
      : [];
  const envKey =
    typeof process.env.DOS_API_KEY === "string" ? process.env.DOS_API_KEY : "";

  const variants = new Set();
  for (const raw of [...candidates, envKey]) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed.length < 4) continue;
    variants.add(trimmed);
    try {
      const encoded = encodeURIComponent(trimmed);
      if (encoded && encoded !== trimmed) {
        variants.add(encoded);
      }
    } catch {
      // Ignore malformed URI encoding edge cases.
    }
  }
  return Array.from(variants).sort((a, b) => b.length - a.length);
}

function redactPreservingTrailingPunct(prefix, token) {
  const match = token.match(/^([\s\S]*?)([",;}\])]+)$/);
  if (match && match[1].length > 0) {
    return `${prefix}[REDACTED]${match[2]}`;
  }
  return `${prefix}[REDACTED]`;
}

export function redactSecrets(text, extraSecrets = []) {
  if (typeof text !== "string") return "";
  let out = text;
  for (const secret of collectRedactionSecrets(extraSecrets)) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/Bearer\s+(?!\[REDACTED\])([^\s"']+)/gi, (_full, token) =>
      redactPreservingTrailingPunct("Bearer ", token)
    )
    .replace(
      /(["']?authorization["']?\s*[:=]\s*["']?)(?!Bearer\s+\[REDACTED\])(?!\[REDACTED\])((?:(?:Basic|Digest|Token|ApiKey)\s+)?[^\s"']+)/gi,
      (_full, prefix, token) => redactPreservingTrailingPunct(prefix, token)
    )
    .replace(
      /(["']?x-api-key["']?\s*[:=]\s*["']?)(?!\[REDACTED\])([^\s"']+)/gi,
      (_full, prefix, token) => redactPreservingTrailingPunct(prefix, token)
    )
    .replace(
      /([?&](?:api_?key|token|access_token|secret)=)[^&#\s"']+/gi,
      "$1[REDACTED]"
    );
}

export function sanitizeReportValue(value, extraSecrets = []) {
  if (typeof value === "string") {
    return redactSecrets(value, extraSecrets);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeReportValue(item, extraSecrets));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = sanitizeReportValue(v, extraSecrets);
    }
    return out;
  }
  return value;
}

function summarizeErrorSnippet(rawText, extraSecrets = []) {
  const cleaned = redactSecrets(String(rawText ?? ""), extraSecrets)
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= MAX_ERROR_SNIPPET_CHARS) {
    return cleaned;
  }
  return `${cleaned.slice(0, MAX_ERROR_SNIPPET_CHARS)}...`;
}

export function validateDriftEndpointUrl(rawUrl, label = "Endpoint URL", extraSecrets = []) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new CliUsageError(`${label} must be a non-empty URL`);
  }

  const trimmed = rawUrl.trim();
  // Reject control characters or whitespace inside URL
  if (/[\s\r\n]/.test(trimmed)) {
    throw new CliUsageError(
      `${label} contains invalid whitespace: ${redactSecrets(trimmed, extraSecrets)}`
    );
  }

  // Extract raw host literal BEFORE URL normalization to prevent octal/hex/shortened IP bypasses (e.g. 127.1, 2130706433)
  const rawMatch = trimmed.match(/^(https?):\/\/([^/?#]+)/i);
  if (!rawMatch) {
    throw new CliUsageError(
      `${label} must use https://api.dos.ai, https://beta-api.dos.ai, or loopback http(s)://(127.0.0.1|localhost|[::1]): ${redactSecrets(trimmed, extraSecrets)}`
    );
  }

  const rawAuthority = rawMatch[2];
  if (rawAuthority.includes("@")) {
    throw new CliUsageError(`${label} must not embed credentials`);
  }

  let rawHost;
  if (rawAuthority.startsWith("[")) {
    const closeBracket = rawAuthority.indexOf("]");
    if (closeBracket === -1) {
      throw new CliUsageError(
        `${label} is not a valid URL: ${redactSecrets(trimmed, extraSecrets)}`
      );
    }
    rawHost = rawAuthority.slice(0, closeBracket + 1).toLowerCase();
  } else {
    const colonIdx = rawAuthority.indexOf(":");
    rawHost = (colonIdx === -1 ? rawAuthority : rawAuthority.slice(0, colonIdx)).toLowerCase();
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new CliUsageError(
      `${label} is not a valid URL: ${redactSecrets(trimmed, extraSecrets)}`
    );
  }

  if (parsed.username || parsed.password) {
    throw new CliUsageError(`${label} must not embed credentials`);
  }

  const parsedHost = parsed.hostname.toLowerCase();
  const isAllowedHttpsGateway =
    parsed.protocol === "https:" &&
    parsed.port === "" &&
    ALLOWED_HTTPS_HOSTS.has(rawHost) &&
    ALLOWED_HTTPS_HOSTS.has(parsedHost);

  const isAllowedLoopback =
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    ALLOWED_LOOPBACK_RAW_HOSTS.has(rawHost) &&
    ALLOWED_LOOPBACK_PARSED_HOSTS.has(parsedHost);

  if (!isAllowedHttpsGateway && !isAllowedLoopback) {
    throw new CliUsageError(
      `${label} is not an allowed target (only https://api.dos.ai/..., https://beta-api.dos.ai/..., or literal loopback 127.0.0.1/localhost/[::1] are permitted): ${redactSecrets(parsed.origin, extraSecrets)}`
    );
  }

  return parsed.toString();
}

function addFinding(findings, finding) {
  findings.push({
    severity: finding.severity,
    category: finding.category,
    artifact: finding.artifact,
    target: finding.target,
    message: finding.message,
    ...(finding.expected !== undefined ? { expected: finding.expected } : {}),
    ...(finding.actual !== undefined ? { actual: finding.actual } : {}),
  });
}

function sortedUnique(arr) {
  return Array.from(new Set(arr)).sort((a, b) => a.localeCompare(b));
}

function diffSets(expectedArr, actualArr) {
  const expectedSet = new Set(expectedArr);
  const actualSet = new Set(actualArr);
  const missing = Array.from(expectedSet)
    .filter((item) => !actualSet.has(item))
    .sort((a, b) => a.localeCompare(b));
  const extra = Array.from(actualSet)
    .filter((item) => !expectedSet.has(item))
    .sort((a, b) => a.localeCompare(b));
  return { missing, extra };
}

function resolveRef(doc, refStr) {
  if (typeof refStr !== "string" || !refStr.startsWith("#/")) return null;
  const parts = refStr.slice(2).split("/");
  let cur = doc;
  for (const part of parts) {
    if (!cur || typeof cur !== "object") return null;
    cur = cur[part];
  }
  return cur ?? null;
}

function derefSchema(doc, schema) {
  if (!schema || typeof schema !== "object") return null;
  if (typeof schema.$ref === "string") {
    return resolveRef(doc, schema.$ref);
  }
  return schema;
}

function extractOperationDetailsMap(openApiDoc, candidatePrefixes = []) {
  const serverPrefixes = Array.isArray(openApiDoc?.servers)
    ? openApiDoc.servers.map((s) => s?.url).filter(Boolean)
    : [];
  const allPrefixes = [...serverPrefixes, ...candidatePrefixes];
  const map = new Map();

  for (const [rawPath, pathItem] of Object.entries(openApiDoc?.paths ?? {})) {
    if (!pathItem || typeof pathItem !== "object" || Array.isArray(pathItem)) continue;
    const normPath = normalizeOpenApiPath(rawPath, allPrefixes);
    const pathParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];

    for (const [methodKey, opObj] of Object.entries(pathItem)) {
      const lower = methodKey.toLowerCase();
      if (!HTTP_METHODS.has(lower)) continue;
      if (!opObj || typeof opObj !== "object" || Array.isArray(opObj)) continue;

      const opParams = Array.isArray(opObj.parameters) ? opObj.parameters : [];
      const mergedParams = new Map();
      for (const rawParam of [...pathParams, ...opParams]) {
        const param = rawParam?.$ref ? resolveRef(openApiDoc, rawParam.$ref) : rawParam;
        if (!param || typeof param !== "object" || !param.name || !param.in) continue;
        const resolvedSchema = derefSchema(openApiDoc, param.schema) ?? param.schema ?? null;
        mergedParams.set(`${param.in}:${param.name}`, {
          name: String(param.name),
          in: String(param.in),
          required: Boolean(param.required),
          schema: resolvedSchema,
        });
      }

      map.set(`${lower.toUpperCase()} ${normPath}`, {
        method: lower.toUpperCase(),
        path: normPath,
        operationId: typeof opObj.operationId === "string" ? opObj.operationId : null,
        parameters: mergedParams,
        raw: opObj,
      });
    }
  }
  return map;
}

export function loadLocalContractSpecs(repoRoot = REPO_ROOT) {
  const openApiPath = join(repoRoot, "docs", "openapi-v1.yaml");
  const mcpPath = join(repoRoot, "mcp", "tools.json");
  const evidenceSchemaPath = join(repoRoot, "specs", "evidence-pack.schema.json");
  const customGptPath = join(repoRoot, "connectors", "chatgpt", "openapi-custom-gpt.json");
  const legacyActionsPath = join(repoRoot, "connectors", "chatgpt", "openapi-actions.json");
  const chatgptPath = existsSync(customGptPath)
    ? customGptPath
    : existsSync(legacyActionsPath)
      ? legacyActionsPath
      : customGptPath;
  const appsSdkPath = join(repoRoot, "connectors", "openai-apps", "apps-sdk-manifest.json");

  const openApiRaw = readFileSync(openApiPath, "utf8");
  const openApiDoc = parseSimpleYaml(openApiRaw);
  const mcpDoc = JSON.parse(readFileSync(mcpPath, "utf8"));
  const evidenceSchemaDoc = JSON.parse(readFileSync(evidenceSchemaPath, "utf8"));
  const chatgptRaw = readFileSync(chatgptPath, "utf8");
  const chatgptDoc = JSON.parse(chatgptRaw);
  const appsSdkDoc = existsSync(appsSdkPath)
    ? JSON.parse(readFileSync(appsSdkPath, "utf8"))
    : null;

  return {
    paths: {
      openApiPath,
      mcpPath,
      evidenceSchemaPath,
      chatgptPath,
      appsSdkPath: appsSdkDoc ? appsSdkPath : null,
    },
    openApiRaw,
    openApiDoc,
    mcpDoc,
    evidenceSchemaDoc,
    chatgptRaw,
    chatgptDoc,
    appsSdkDoc,
  };
}

function buildExpectedMcpAnnotationMap(mcpDoc, appsSdkDoc) {
  const map = new Map();
  if (appsSdkDoc && Array.isArray(appsSdkDoc.tools)) {
    for (const tool of appsSdkDoc.tools) {
      if (tool?.name && tool?.annotations && typeof tool.annotations === "object") {
        map.set(tool.name, tool.annotations);
      }
    }
  }
  if (mcpDoc && Array.isArray(mcpDoc.tools)) {
    for (const tool of mcpDoc.tools) {
      if (tool?.name && tool?.annotations && typeof tool.annotations === "object") {
        map.set(tool.name, tool.annotations);
      }
    }
  }
  return map;
}

export function runInternalDriftCheck(repoRoot = REPO_ROOT) {
  const findings = [];
  const specs = loadLocalContractSpecs(repoRoot);
  const { openApiDoc, mcpDoc, evidenceSchemaDoc, chatgptDoc, chatgptRaw, appsSdkDoc } = specs;

  // 1. OpenAPI v1 checks
  const openApiPaths = Object.keys(openApiDoc?.paths ?? {});
  const openApiOps = extractOpenApiOperations(openApiDoc, [CANONICAL_API_BASE_URL]);
  const openApiOpMap = extractOperationDetailsMap(openApiDoc, [CANONICAL_API_BASE_URL]);

  if (openApiPaths.length !== EXPECTED_REST_PATH_COUNT) {
    addFinding(findings, {
      severity: openApiPaths.length < EXPECTED_REST_PATH_COUNT ? "breaking" : "additive",
      category: "rest.operation",
      artifact: "docs/openapi-v1.yaml",
      target: "paths.length",
      message: `Expected ${EXPECTED_REST_PATH_COUNT} REST paths in docs/openapi-v1.yaml, found ${openApiPaths.length}`,
      expected: EXPECTED_REST_PATH_COUNT,
      actual: openApiPaths.length,
    });
  }

  if (openApiOps.length !== EXPECTED_REST_OP_COUNT) {
    addFinding(findings, {
      severity: openApiOps.length < EXPECTED_REST_OP_COUNT ? "breaking" : "additive",
      category: "rest.operation",
      artifact: "docs/openapi-v1.yaml",
      target: "operations.length",
      message: `Expected ${EXPECTED_REST_OP_COUNT} REST operations in docs/openapi-v1.yaml, found ${openApiOps.length}`,
      expected: EXPECTED_REST_OP_COUNT,
      actual: openApiOps.length,
    });
  }

  const openApiServers = Array.isArray(openApiDoc?.servers)
    ? openApiDoc.servers.map((s) => s?.url).filter(Boolean)
    : [];
  if (!openApiServers.includes(CANONICAL_API_BASE_URL)) {
    addFinding(findings, {
      severity: "breaking",
      category: "internal.consistency",
      artifact: "docs/openapi-v1.yaml",
      target: "servers",
      message: `docs/openapi-v1.yaml must declare canonical server ${CANONICAL_API_BASE_URL}`,
      expected: CANONICAL_API_BASE_URL,
      actual: openApiServers,
    });
  }

  // GET /catalog q maxLength 160 & BrowseCatalogResponse.degraded boolean
  const catalogOp = openApiOpMap.get("GET /catalog");
  if (!catalogOp) {
    addFinding(findings, {
      severity: "breaking",
      category: "rest.operation",
      artifact: "docs/openapi-v1.yaml",
      target: "GET /catalog",
      message: "Missing GET /catalog operation in docs/openapi-v1.yaml",
    });
  } else {
    const qParam = catalogOp.parameters.get("query:q");
    if (!qParam) {
      addFinding(findings, {
        severity: "breaking",
        category: "rest.parameter",
        artifact: "docs/openapi-v1.yaml",
        target: "GET /catalog query:q",
        message: "GET /catalog is missing query parameter 'q'",
      });
    } else {
      if (qParam.required !== false) {
        addFinding(findings, {
          severity: "breaking",
          category: "rest.parameter",
          artifact: "docs/openapi-v1.yaml",
          target: "GET /catalog query:q.required",
          message: "GET /catalog query parameter 'q' must be optional (required: false)",
          expected: false,
          actual: qParam.required,
        });
      }
      if (qParam.schema?.maxLength !== EXPECTED_CATALOG_Q_MAX_LENGTH) {
        addFinding(findings, {
          severity:
            typeof qParam.schema?.maxLength === "number" &&
            qParam.schema.maxLength > EXPECTED_CATALOG_Q_MAX_LENGTH
              ? "additive"
              : "breaking",
          category: "rest.parameter",
          artifact: "docs/openapi-v1.yaml",
          target: "GET /catalog query:q.maxLength",
          message: `GET /catalog query parameter 'q' maxLength must be ${EXPECTED_CATALOG_Q_MAX_LENGTH}, got ${qParam.schema?.maxLength}`,
          expected: EXPECTED_CATALOG_Q_MAX_LENGTH,
          actual: qParam.schema?.maxLength ?? null,
        });
      }
    }
  }

  const browseCatalogSchema = openApiDoc?.components?.schemas?.BrowseCatalogResponse;
  const openApiDegradedProp = browseCatalogSchema?.properties?.degraded;
  if (!openApiDegradedProp || openApiDegradedProp.type !== "boolean") {
    addFinding(findings, {
      severity: "breaking",
      category: "rest.schema",
      artifact: "docs/openapi-v1.yaml",
      target: "BrowseCatalogResponse.properties.degraded",
      message: "BrowseCatalogResponse must define boolean property 'degraded'",
      expected: "boolean",
      actual: openApiDegradedProp?.type ?? null,
    });
  }

  // OpenAPI EvidencePack, LawErrorCode, VietnamProvinceCode
  const openApiEvidenceReq = Array.isArray(openApiDoc?.components?.schemas?.EvidencePack?.required)
    ? openApiDoc.components.schemas.EvidencePack.required
    : [];
  const openApiErrorCodes = Array.isArray(openApiDoc?.components?.schemas?.LawErrorCode?.enum)
    ? openApiDoc.components.schemas.LawErrorCode.enum
    : [];
  const openApiProvinces = Array.isArray(openApiDoc?.components?.schemas?.VietnamProvinceCode?.enum)
    ? openApiDoc.components.schemas.VietnamProvinceCode.enum
    : [];

  const epExpectedDiff = diffSets(EXPECTED_EVIDENCE_PACK_REQUIRED, openApiEvidenceReq);
  if (epExpectedDiff.missing.length > 0) {
    addFinding(findings, {
      severity: "breaking",
      category: "rest.schema",
      artifact: "docs/openapi-v1.yaml",
      target: "EvidencePack.required",
      message: `docs/openapi-v1.yaml EvidencePack missing required fields: ${epExpectedDiff.missing.join(", ")}`,
      expected: EXPECTED_EVIDENCE_PACK_REQUIRED,
      actual: openApiEvidenceReq,
    });
  }
  if (epExpectedDiff.extra.length > 0) {
    addFinding(findings, {
      severity: "breaking",
      category: "rest.schema",
      artifact: "docs/openapi-v1.yaml",
      target: "EvidencePack.required",
      message: `docs/openapi-v1.yaml EvidencePack has unexpected required fields: ${epExpectedDiff.extra.join(", ")}`,
      expected: EXPECTED_EVIDENCE_PACK_REQUIRED,
      actual: openApiEvidenceReq,
    });
  }

  if (openApiErrorCodes.length !== EXPECTED_LAW_ERROR_CODE_COUNT) {
    addFinding(findings, {
      severity: openApiErrorCodes.length < EXPECTED_LAW_ERROR_CODE_COUNT ? "breaking" : "additive",
      category: "rest.enum",
      artifact: "docs/openapi-v1.yaml",
      target: "LawErrorCode",
      message: `Expected ${EXPECTED_LAW_ERROR_CODE_COUNT} LawErrorCode values in docs/openapi-v1.yaml, found ${openApiErrorCodes.length}`,
      expected: EXPECTED_LAW_ERROR_CODE_COUNT,
      actual: openApiErrorCodes.length,
    });
  }

  if (openApiProvinces.length !== EXPECTED_PROVINCE_CODE_COUNT) {
    addFinding(findings, {
      severity: openApiProvinces.length < EXPECTED_PROVINCE_CODE_COUNT ? "breaking" : "additive",
      category: "rest.enum",
      artifact: "docs/openapi-v1.yaml",
      target: "VietnamProvinceCode",
      message: `Expected ${EXPECTED_PROVINCE_CODE_COUNT} VietnamProvinceCode values in docs/openapi-v1.yaml, found ${openApiProvinces.length}`,
      expected: EXPECTED_PROVINCE_CODE_COUNT,
      actual: openApiProvinces.length,
    });
  }

  // 2. Cross-check specs/evidence-pack.schema.json against docs/openapi-v1.yaml
  const schemaEvidenceReq = Array.isArray(evidenceSchemaDoc?.required)
    ? evidenceSchemaDoc.required
    : [];
  const schemaErrorCodes = Array.isArray(evidenceSchemaDoc?.$defs?.LawErrorCode?.enum)
    ? evidenceSchemaDoc.$defs.LawErrorCode.enum
    : [];
  const schemaProvinces = Array.isArray(evidenceSchemaDoc?.$defs?.VietnamProvinceCode?.enum)
    ? evidenceSchemaDoc.$defs.VietnamProvinceCode.enum
    : [];

  const epCrossDiff = diffSets(openApiEvidenceReq, schemaEvidenceReq);
  if (epCrossDiff.missing.length > 0 || epCrossDiff.extra.length > 0) {
    addFinding(findings, {
      severity: "breaking",
      category: "internal.consistency",
      artifact: "specs/evidence-pack.schema.json",
      target: "EvidencePack.required",
      message: `EvidencePack required fields diverge between docs/openapi-v1.yaml and specs/evidence-pack.schema.json (missing: [${epCrossDiff.missing.join(", ")}], extra: [${epCrossDiff.extra.join(", ")}])`,
      expected: openApiEvidenceReq,
      actual: schemaEvidenceReq,
    });
  }

  const errCodeCrossDiff = diffSets(openApiErrorCodes, schemaErrorCodes);
  if (errCodeCrossDiff.missing.length > 0) {
    addFinding(findings, {
      severity: "breaking",
      category: "internal.consistency",
      artifact: "specs/evidence-pack.schema.json",
      target: "LawErrorCode",
      message: `specs/evidence-pack.schema.json missing LawErrorCode values present in OpenAPI: ${errCodeCrossDiff.missing.join(", ")}`,
      expected: openApiErrorCodes,
      actual: schemaErrorCodes,
    });
  }
  if (errCodeCrossDiff.extra.length > 0) {
    addFinding(findings, {
      severity: "additive",
      category: "internal.consistency",
      artifact: "specs/evidence-pack.schema.json",
      target: "LawErrorCode",
      message: `specs/evidence-pack.schema.json has extra LawErrorCode values absent from OpenAPI: ${errCodeCrossDiff.extra.join(", ")}`,
      expected: openApiErrorCodes,
      actual: schemaErrorCodes,
    });
  }

  const provinceCrossDiff = diffSets(openApiProvinces, schemaProvinces);
  if (provinceCrossDiff.missing.length > 0) {
    addFinding(findings, {
      severity: "breaking",
      category: "internal.consistency",
      artifact: "specs/evidence-pack.schema.json",
      target: "VietnamProvinceCode",
      message: `specs/evidence-pack.schema.json missing VietnamProvinceCode slugs present in OpenAPI: ${provinceCrossDiff.missing.join(", ")}`,
      expected: openApiProvinces.length,
      actual: schemaProvinces.length,
    });
  }
  if (provinceCrossDiff.extra.length > 0) {
    addFinding(findings, {
      severity: "additive",
      category: "internal.consistency",
      artifact: "specs/evidence-pack.schema.json",
      target: "VietnamProvinceCode",
      message: `specs/evidence-pack.schema.json has extra VietnamProvinceCode slugs absent from OpenAPI: ${provinceCrossDiff.extra.join(", ")}`,
      expected: openApiProvinces.length,
      actual: schemaProvinces.length,
    });
  }

  const canonicalProvinceDiff = diffSets(CANONICAL_VIETNAM_PROVINCE_CODES, schemaProvinces);
  if (canonicalProvinceDiff.missing.length > 0 || canonicalProvinceDiff.extra.length > 0) {
    addFinding(findings, {
      severity: canonicalProvinceDiff.missing.length > 0 ? "breaking" : "additive",
      category: "internal.consistency",
      artifact: "specs/evidence-pack.schema.json",
      target: "VietnamProvinceCode.canonical",
      message: `specs/evidence-pack.schema.json VietnamProvinceCode diverges from canonical 64 slugs (missing: ${canonicalProvinceDiff.missing.length}, extra: ${canonicalProvinceDiff.extra.length})`,
    });
  }

  // 3. mcp/tools.json checks (+ optional apps-sdk-manifest annotation cross-check)
  if (mcpDoc?.protocolVersion !== MCP_PROTOCOL_VERSION) {
    addFinding(findings, {
      severity: "breaking",
      category: "mcp.protocol",
      artifact: "mcp/tools.json",
      target: "protocolVersion",
      message: `mcp/tools.json protocolVersion must be ${MCP_PROTOCOL_VERSION}, got ${mcpDoc?.protocolVersion}`,
      expected: MCP_PROTOCOL_VERSION,
      actual: mcpDoc?.protocolVersion ?? null,
    });
  }

  if (mcpDoc?.endpoint !== CANONICAL_MCP_URL) {
    addFinding(findings, {
      severity: "breaking",
      category: "mcp.protocol",
      artifact: "mcp/tools.json",
      target: "endpoint",
      message: `mcp/tools.json endpoint must be ${CANONICAL_MCP_URL}, got ${mcpDoc?.endpoint}`,
      expected: CANONICAL_MCP_URL,
      actual: mcpDoc?.endpoint ?? null,
    });
  }

  const mcpTools = Array.isArray(mcpDoc?.tools) ? mcpDoc.tools : [];
  if (mcpTools.length !== EXPECTED_MCP_TOOL_COUNT) {
    addFinding(findings, {
      severity: mcpTools.length < EXPECTED_MCP_TOOL_COUNT ? "breaking" : "additive",
      category: "mcp.tool",
      artifact: "mcp/tools.json",
      target: "tools.length",
      message: `Expected ${EXPECTED_MCP_TOOL_COUNT} MCP tools in mcp/tools.json, found ${mcpTools.length}`,
      expected: EXPECTED_MCP_TOOL_COUNT,
      actual: mcpTools.length,
    });
  }

  const mcpToolNames = [];
  for (const tool of mcpTools) {
    if (typeof tool?.name !== "string" || tool.name.trim().length === 0) {
      addFinding(findings, {
        severity: "breaking",
        category: "mcp.tool",
        artifact: "mcp/tools.json",
        target: "tool.name",
        message: "MCP tool entry is missing a valid string 'name'",
      });
      continue;
    }
    mcpToolNames.push(tool.name);

    const inputSchema = tool.inputSchema;
    if (!inputSchema || typeof inputSchema !== "object" || inputSchema.type !== "object") {
      addFinding(findings, {
        severity: "breaking",
        category: "mcp.inputSchema",
        artifact: "mcp/tools.json",
        target: `${tool.name}.inputSchema`,
        message: `MCP tool '${tool.name}' missing object inputSchema`,
      });
    } else {
      const props = inputSchema.properties && typeof inputSchema.properties === "object"
        ? inputSchema.properties
        : {};
      if (inputSchema.required !== undefined && !Array.isArray(inputSchema.required)) {
        addFinding(findings, {
          severity: "breaking",
          category: "mcp.inputSchema",
          artifact: "mcp/tools.json",
          target: `${tool.name}.inputSchema.required`,
          message: `MCP tool '${tool.name}' inputSchema.required must be an array`,
        });
      }
      const requiredFields = Array.isArray(inputSchema.required) ? inputSchema.required : [];
      for (const reqField of requiredFields) {
        if (!(reqField in props)) {
          addFinding(findings, {
            severity: "breaking",
            category: "mcp.inputSchema",
            artifact: "mcp/tools.json",
            target: `${tool.name}.inputSchema.required`,
            message: `MCP tool '${tool.name}' declares required field '${reqField}' not present in inputSchema.properties`,
          });
        }
      }
    }

    // If annotations are embedded directly on mcp/tools.json tool, verify boolean readOnlyHint & destructiveHint
    if (tool.annotations !== undefined) {
      if (typeof tool.annotations?.readOnlyHint !== "boolean") {
        addFinding(findings, {
          severity: "breaking",
          category: "mcp.annotation",
          artifact: "mcp/tools.json",
          target: `${tool.name}.annotations.readOnlyHint`,
          message: `MCP tool '${tool.name}' annotations.readOnlyHint must be boolean`,
        });
      }
      if (typeof tool.annotations?.destructiveHint !== "boolean") {
        addFinding(findings, {
          severity: "breaking",
          category: "mcp.annotation",
          artifact: "mcp/tools.json",
          target: `${tool.name}.annotations.destructiveHint`,
          message: `MCP tool '${tool.name}' annotations.destructiveHint must be boolean`,
        });
      }
    }
  }

  // Cross-check apps-sdk-manifest.json annotations if present
  if (appsSdkDoc && Array.isArray(appsSdkDoc.tools)) {
    const appsToolNames = appsSdkDoc.tools.map((t) => t?.name).filter(Boolean);
    const appsDiff = diffSets(mcpToolNames, appsToolNames);
    if (appsDiff.missing.length > 0) {
      addFinding(findings, {
        severity: "breaking",
        category: "mcp.annotation",
        artifact: "connectors/openai-apps/apps-sdk-manifest.json",
        target: "tools",
        message: `apps-sdk-manifest.json missing MCP tools: ${appsDiff.missing.join(", ")}`,
      });
    }
    if (appsDiff.extra.length > 0) {
      addFinding(findings, {
        severity: "additive",
        category: "mcp.annotation",
        artifact: "connectors/openai-apps/apps-sdk-manifest.json",
        target: "tools",
        message: `apps-sdk-manifest.json has extra MCP tools not in mcp/tools.json: ${appsDiff.extra.join(", ")}`,
      });
    }
    for (const tool of appsSdkDoc.tools) {
      if (typeof tool?.annotations?.readOnlyHint !== "boolean") {
        addFinding(findings, {
          severity: "breaking",
          category: "mcp.annotation",
          artifact: "connectors/openai-apps/apps-sdk-manifest.json",
          target: `${tool?.name}.annotations.readOnlyHint`,
          message: `apps-sdk-manifest.json tool '${tool?.name}' missing boolean readOnlyHint`,
        });
      }
      if (typeof tool?.annotations?.destructiveHint !== "boolean") {
        addFinding(findings, {
          severity: "breaking",
          category: "mcp.annotation",
          artifact: "connectors/openai-apps/apps-sdk-manifest.json",
          target: `${tool?.name}.annotations.destructiveHint`,
          message: `apps-sdk-manifest.json tool '${tool?.name}' missing boolean destructiveHint`,
        });
      }
    }
  }

  // 4. Cross-check ChatGPT connector (connectors/chatgpt/openapi-custom-gpt.json) against docs/openapi-v1.yaml
  const chatgptArtifactName = specs.paths.chatgptPath.endsWith("openapi-actions.json")
    ? "connectors/chatgpt/openapi-actions.json"
    : "connectors/chatgpt/openapi-custom-gpt.json";

  const chatgptServers = Array.isArray(chatgptDoc?.servers)
    ? chatgptDoc.servers.map((s) => s?.url).filter(Boolean)
    : [];
  if (chatgptServers[0] !== CANONICAL_API_BASE_URL) {
    addFinding(findings, {
      severity: "breaking",
      category: "internal.consistency",
      artifact: chatgptArtifactName,
      target: "servers[0].url",
      message: `${chatgptArtifactName} must target canonical ${CANONICAL_API_BASE_URL}, got ${chatgptServers[0] ?? "none"}`,
      expected: CANONICAL_API_BASE_URL,
      actual: chatgptServers[0] ?? null,
    });
  }

  if (/\blaw\.dos\.ai\b/i.test(chatgptRaw)) {
    addFinding(findings, {
      severity: "breaking",
      category: "internal.consistency",
      artifact: chatgptArtifactName,
      target: "servers",
      message: `${chatgptArtifactName} must not reference legacy host law.dos.ai`,
    });
  }

  const chatgptOps = extractOpenApiOperations(chatgptDoc, [CANONICAL_API_BASE_URL]);
  const openApiOpSet = new Set(openApiOps);
  for (const op of chatgptOps) {
    if (!openApiOpSet.has(op)) {
      addFinding(findings, {
        severity: "breaking",
        category: "internal.consistency",
        artifact: chatgptArtifactName,
        target: op,
        message: `${chatgptArtifactName} declares operation '${op}' which does not exist in docs/openapi-v1.yaml`,
      });
    }
  }

  // Cross-check GET /catalog q maxLength & BrowseCatalogResponse.degraded in ChatGPT connector
  const chatgptOpMap = extractOperationDetailsMap(chatgptDoc, [CANONICAL_API_BASE_URL]);
  const chatgptCatalogOp = chatgptOpMap.get("GET /catalog");
  if (chatgptCatalogOp) {
    const gptQ = chatgptCatalogOp.parameters.get("query:q");
    if (!gptQ || gptQ.schema?.maxLength !== EXPECTED_CATALOG_Q_MAX_LENGTH) {
      addFinding(findings, {
        severity: "breaking",
        category: "internal.consistency",
        artifact: chatgptArtifactName,
        target: "GET /catalog query:q.maxLength",
        message: !gptQ
          ? `${chatgptArtifactName} GET /catalog is missing query parameter 'q'`
          : `${chatgptArtifactName} GET /catalog query:q maxLength (${gptQ.schema?.maxLength}) diverges from OpenAPI (${EXPECTED_CATALOG_Q_MAX_LENGTH})`,
        expected: EXPECTED_CATALOG_Q_MAX_LENGTH,
        actual: gptQ?.schema?.maxLength ?? null,
      });
    }
    const gptDegraded = chatgptDoc?.components?.schemas?.BrowseCatalogResponse?.properties?.degraded;
    if (!gptDegraded || gptDegraded.type !== "boolean") {
      addFinding(findings, {
        severity: "breaking",
        category: "internal.consistency",
        artifact: chatgptArtifactName,
        target: "BrowseCatalogResponse.properties.degraded",
        message: `${chatgptArtifactName} BrowseCatalogResponse must define boolean property 'degraded'`,
        expected: "boolean",
        actual: gptDegraded?.type ?? null,
      });
    }
  }

  return {
    ok: findings.length === 0,
    counts: {
      openApiPaths: openApiPaths.length,
      openApiOperations: openApiOps.length,
      mcpTools: mcpTools.length,
      chatgptOperations: chatgptOps.length,
      lawErrorCodes: openApiErrorCodes.length,
      vietnamProvinceCodes: openApiProvinces.length,
    },
    findings,
  };
}

export function diffOpenApiDocuments(localDoc, liveDoc, basePrefixes = [CANONICAL_API_BASE_URL]) {
  const findings = [];
  const localMap = extractOperationDetailsMap(localDoc, basePrefixes);
  const liveMap = extractOperationDetailsMap(liveDoc, basePrefixes);

  const localOps = Array.from(localMap.keys()).sort((a, b) => a.localeCompare(b));
  const liveOps = Array.from(liveMap.keys()).sort((a, b) => a.localeCompare(b));
  const { missing: removedOps, extra: addedOps } = diffSets(localOps, liveOps);

  for (const op of removedOps) {
    addFinding(findings, {
      severity: "breaking",
      category: "rest.operation",
      artifact: "live-openapi",
      target: op,
      message: `REST operation '${op}' present in docs/openapi-v1.yaml is missing from live OpenAPI`,
    });
  }

  for (const op of addedOps) {
    addFinding(findings, {
      severity: "additive",
      category: "rest.operation",
      artifact: "live-openapi",
      target: op,
      message: `Live OpenAPI exposes new REST operation '${op}' not yet in docs/openapi-v1.yaml`,
    });
  }

  // Compare parameters on shared operations
  for (const opKey of localOps) {
    if (!liveMap.has(opKey)) continue;
    const localOp = localMap.get(opKey);
    const liveOp = liveMap.get(opKey);

    for (const [paramKey, localParam] of localOp.parameters.entries()) {
      const liveParam = liveOp.parameters.get(paramKey);
      if (!liveParam) {
        addFinding(findings, {
          severity: "breaking",
          category: "rest.parameter",
          artifact: "live-openapi",
          target: `${opKey} ${paramKey}`,
          message: `Parameter '${localParam.name}' (${localParam.in}) removed from live ${opKey}`,
        });
        continue;
      }

      if (localParam.required !== liveParam.required) {
        addFinding(findings, {
          severity: liveParam.required ? "breaking" : "additive",
          category: "rest.parameter",
          artifact: "live-openapi",
          target: `${opKey} ${paramKey}.required`,
          message: `Parameter '${localParam.name}' on ${opKey} changed required from ${localParam.required} to ${liveParam.required}`,
          expected: localParam.required,
          actual: liveParam.required,
        });
      }

      const lSchema = localParam.schema ?? {};
      const rSchema = liveParam.schema ?? {};

      if (lSchema.type && rSchema.type && lSchema.type !== rSchema.type) {
        addFinding(findings, {
          severity: "breaking",
          category: "rest.parameter",
          artifact: "live-openapi",
          target: `${opKey} ${paramKey}.type`,
          message: `Parameter '${localParam.name}' on ${opKey} changed type from '${lSchema.type}' to '${rSchema.type}'`,
          expected: lSchema.type,
          actual: rSchema.type,
        });
      }

      if (lSchema.maxLength !== undefined || rSchema.maxLength !== undefined) {
        if (lSchema.maxLength !== rSchema.maxLength) {
          const isTighter =
            typeof rSchema.maxLength === "number" &&
            (typeof lSchema.maxLength !== "number" || rSchema.maxLength < lSchema.maxLength);
          addFinding(findings, {
            severity: isTighter ? "breaking" : "additive",
            category: "rest.parameter",
            artifact: "live-openapi",
            target: `${opKey} ${paramKey}.maxLength`,
            message: `Parameter '${localParam.name}' on ${opKey} maxLength drifted (${lSchema.maxLength ?? "none"} -> ${rSchema.maxLength ?? "none"})`,
            expected: lSchema.maxLength ?? null,
            actual: rSchema.maxLength ?? null,
          });
        }
      }

      if (Array.isArray(lSchema.enum) && Array.isArray(rSchema.enum)) {
        const enumDiff = diffSets(lSchema.enum, rSchema.enum);
        if (enumDiff.missing.length > 0) {
          addFinding(findings, {
            severity: "breaking",
            category: "rest.parameter",
            artifact: "live-openapi",
            target: `${opKey} ${paramKey}.enum`,
            message: `Parameter '${localParam.name}' on ${opKey} removed enum values: ${enumDiff.missing.join(", ")}`,
            expected: lSchema.enum,
            actual: rSchema.enum,
          });
        }
        if (enumDiff.extra.length > 0) {
          addFinding(findings, {
            severity: "additive",
            category: "rest.parameter",
            artifact: "live-openapi",
            target: `${opKey} ${paramKey}.enum`,
            message: `Parameter '${localParam.name}' on ${opKey} added enum values: ${enumDiff.extra.join(", ")}`,
            expected: lSchema.enum,
            actual: rSchema.enum,
          });
        }
      } else if (!Array.isArray(lSchema.enum) && Array.isArray(rSchema.enum)) {
        addFinding(findings, {
          severity: "breaking",
          category: "rest.parameter",
          artifact: "live-openapi",
          target: `${opKey} ${paramKey}.enum`,
          message: `Parameter '${localParam.name}' on ${opKey} added restrictive enum constraint in live OpenAPI`,
          expected: null,
          actual: rSchema.enum,
        });
      } else if (Array.isArray(lSchema.enum) && !Array.isArray(rSchema.enum)) {
        addFinding(findings, {
          severity: "additive",
          category: "rest.parameter",
          artifact: "live-openapi",
          target: `${opKey} ${paramKey}.enum`,
          message: `Parameter '${localParam.name}' on ${opKey} removed enum constraint in live OpenAPI`,
          expected: lSchema.enum,
          actual: null,
        });
      }
    }

    for (const [paramKey, liveParam] of liveOp.parameters.entries()) {
      if (localOp.parameters.has(paramKey)) continue;
      addFinding(findings, {
        severity: liveParam.required ? "breaking" : "additive",
        category: "rest.parameter",
        artifact: "live-openapi",
        target: `${opKey} ${paramKey}`,
        message: `Live ${opKey} added ${liveParam.required ? "required" : "optional"} parameter '${liveParam.name}' (${liveParam.in})`,
      });
    }
  }

  // Compare key component schemas when live OpenAPI includes components.schemas
  const localSchemas = localDoc?.components?.schemas ?? {};
  const liveSchemas = liveDoc?.components?.schemas;
  if (liveSchemas && typeof liveSchemas === "object") {
    // BrowseCatalogResponse.degraded
    if ("BrowseCatalogResponse" in liveSchemas) {
      const liveDegraded = liveSchemas.BrowseCatalogResponse?.properties?.degraded;
      if (!liveDegraded || liveDegraded.type !== "boolean") {
        addFinding(findings, {
          severity: "breaking",
          category: "rest.schema",
          artifact: "live-openapi",
          target: "BrowseCatalogResponse.properties.degraded",
          message: `Live BrowseCatalogResponse.properties.degraded missing or non-boolean (got ${liveDegraded?.type ?? "missing"})`,
          expected: "boolean",
          actual: liveDegraded?.type ?? null,
        });
      }
    }

    // EvidencePack required & properties
    if ("EvidencePack" in liveSchemas && localSchemas.EvidencePack) {
      const localReq = localSchemas.EvidencePack.required ?? [];
      const liveReq = liveSchemas.EvidencePack?.required ?? [];
      const reqDiff = diffSets(localReq, liveReq);
      if (reqDiff.missing.length > 0) {
        addFinding(findings, {
          severity: "breaking",
          category: "rest.schema",
          artifact: "live-openapi",
          target: "EvidencePack.required",
          message: `Live EvidencePack removed required fields: ${reqDiff.missing.join(", ")}`,
          expected: localReq,
          actual: liveReq,
        });
      }
      if (reqDiff.extra.length > 0) {
        addFinding(findings, {
          severity: "additive",
          category: "rest.schema",
          artifact: "live-openapi",
          target: "EvidencePack.required",
          message: `Live EvidencePack added required fields: ${reqDiff.extra.join(", ")}`,
          expected: localReq,
          actual: liveReq,
        });
      }

      const localProps = Object.keys(localSchemas.EvidencePack.properties ?? {});
      const liveProps = Object.keys(liveSchemas.EvidencePack?.properties ?? {});
      const propDiff = diffSets(localProps, liveProps);
      if (propDiff.missing.length > 0) {
        addFinding(findings, {
          severity: "breaking",
          category: "rest.schema",
          artifact: "live-openapi",
          target: "EvidencePack.properties",
          message: `Live EvidencePack removed properties: ${propDiff.missing.join(", ")}`,
        });
      }
      if (propDiff.extra.length > 0) {
        addFinding(findings, {
          severity: "additive",
          category: "rest.schema",
          artifact: "live-openapi",
          target: "EvidencePack.properties",
          message: `Live EvidencePack added properties: ${propDiff.extra.join(", ")}`,
        });
      }
    }

    // LawErrorCode enum
    if ("LawErrorCode" in liveSchemas && Array.isArray(localSchemas.LawErrorCode?.enum)) {
      const liveEnum = Array.isArray(liveSchemas.LawErrorCode?.enum)
        ? liveSchemas.LawErrorCode.enum
        : [];
      const enumDiff = diffSets(localSchemas.LawErrorCode.enum, liveEnum);
      if (enumDiff.missing.length > 0) {
        addFinding(findings, {
          severity: "breaking",
          category: "rest.enum",
          artifact: "live-openapi",
          target: "LawErrorCode",
          message: `Live LawErrorCode removed values: ${enumDiff.missing.join(", ")}`,
          expected: localSchemas.LawErrorCode.enum,
          actual: liveEnum,
        });
      }
      if (enumDiff.extra.length > 0) {
        addFinding(findings, {
          severity: "additive",
          category: "rest.enum",
          artifact: "live-openapi",
          target: "LawErrorCode",
          message: `Live LawErrorCode added values: ${enumDiff.extra.join(", ")}`,
          expected: localSchemas.LawErrorCode.enum,
          actual: liveEnum,
        });
      }
    }

    // VietnamProvinceCode enum
    if (
      "VietnamProvinceCode" in liveSchemas &&
      Array.isArray(localSchemas.VietnamProvinceCode?.enum)
    ) {
      const liveEnum = Array.isArray(liveSchemas.VietnamProvinceCode?.enum)
        ? liveSchemas.VietnamProvinceCode.enum
        : [];
      const enumDiff = diffSets(localSchemas.VietnamProvinceCode.enum, liveEnum);
      if (enumDiff.missing.length > 0) {
        addFinding(findings, {
          severity: "breaking",
          category: "rest.enum",
          artifact: "live-openapi",
          target: "VietnamProvinceCode",
          message: `Live VietnamProvinceCode removed slugs: ${enumDiff.missing.join(", ")}`,
        });
      }
      if (enumDiff.extra.length > 0) {
        addFinding(findings, {
          severity: "additive",
          category: "rest.enum",
          artifact: "live-openapi",
          target: "VietnamProvinceCode",
          message: `Live VietnamProvinceCode added slugs: ${enumDiff.extra.join(", ")}`,
        });
      }
    }
  }

  return {
    expectedCount: localOps.length,
    liveCount: liveOps.length,
    removedOperations: removedOps,
    addedOperations: addedOps,
    findings,
  };
}

export function diffMcpTools(localMcpDoc, liveTools, liveProtocolVersion, appsSdkDoc = null) {
  const findings = [];
  const expectedProtocol = localMcpDoc?.protocolVersion ?? MCP_PROTOCOL_VERSION;
  if (!liveProtocolVersion || liveProtocolVersion !== expectedProtocol) {
    addFinding(findings, {
      severity: "breaking",
      category: "mcp.protocol",
      artifact: "live-mcp",
      target: "protocolVersion",
      message: liveProtocolVersion
        ? `Live MCP protocolVersion '${liveProtocolVersion}' does not match expected '${expectedProtocol}'`
        : `Live MCP initialize response omitted protocolVersion (expected '${expectedProtocol}')`,
      expected: expectedProtocol,
      actual: liveProtocolVersion ?? null,
    });
  }

  const localTools = Array.isArray(localMcpDoc?.tools) ? localMcpDoc.tools : [];
  const localMap = new Map(localTools.map((t) => [t.name, t]));
  const liveMap = new Map(liveTools.map((t) => [t.name, t]));
  const annotationMap = buildExpectedMcpAnnotationMap(localMcpDoc, appsSdkDoc);

  const localNames = sortedUnique(Array.from(localMap.keys()));
  const liveNames = sortedUnique(Array.from(liveMap.keys()));
  const { missing: removedTools, extra: addedTools } = diffSets(localNames, liveNames);

  for (const name of removedTools) {
    addFinding(findings, {
      severity: "breaking",
      category: "mcp.tool",
      artifact: "live-mcp",
      target: name,
      message: `MCP tool '${name}' present in mcp/tools.json is missing from live MCP server`,
    });
  }

  for (const name of addedTools) {
    addFinding(findings, {
      severity: "additive",
      category: "mcp.tool",
      artifact: "live-mcp",
      target: name,
      message: `Live MCP server exposes new tool '${name}' not yet in mcp/tools.json`,
    });
  }

  for (const name of localNames) {
    if (!liveMap.has(name)) continue;
    const localTool = localMap.get(name);
    const liveTool = liveMap.get(name);

    // Compare inputSchema required fields
    const localReq = Array.isArray(localTool?.inputSchema?.required)
      ? localTool.inputSchema.required
      : [];
    const liveReq = Array.isArray(liveTool?.inputSchema?.required)
      ? liveTool.inputSchema.required
      : [];
    const reqDiff = diffSets(localReq, liveReq);
    if (reqDiff.extra.length > 0) {
      addFinding(findings, {
        severity: "breaking",
        category: "mcp.inputSchema",
        artifact: "live-mcp",
        target: `${name}.inputSchema.required`,
        message: `Live MCP tool '${name}' added required input fields: ${reqDiff.extra.join(", ")}`,
        expected: localReq,
        actual: liveReq,
      });
    }
    if (reqDiff.missing.length > 0) {
      addFinding(findings, {
        severity: "additive",
        category: "mcp.inputSchema",
        artifact: "live-mcp",
        target: `${name}.inputSchema.required`,
        message: `Live MCP tool '${name}' relaxed required input fields: ${reqDiff.missing.join(", ")}`,
        expected: localReq,
        actual: liveReq,
      });
    }

    // Compare inputSchema properties when live tool defines properties
    const localProps = Object.keys(localTool?.inputSchema?.properties ?? {});
    const livePropsObj = liveTool?.inputSchema?.properties;
    if (livePropsObj && typeof livePropsObj === "object") {
      const liveProps = Object.keys(livePropsObj);
      const propDiff = diffSets(localProps, liveProps);
      if (propDiff.missing.length > 0) {
        addFinding(findings, {
          severity: "breaking",
          category: "mcp.inputSchema",
          artifact: "live-mcp",
          target: `${name}.inputSchema.properties`,
          message: `Live MCP tool '${name}' removed input properties: ${propDiff.missing.join(", ")}`,
        });
      }
      if (propDiff.extra.length > 0) {
        addFinding(findings, {
          severity: "additive",
          category: "mcp.inputSchema",
          artifact: "live-mcp",
          target: `${name}.inputSchema.properties`,
          message: `Live MCP tool '${name}' added input properties: ${propDiff.extra.join(", ")}`,
        });
      }
    }

    // Compare annotations (readOnlyHint / destructiveHint) when live tool provides annotations
    const expectedAnn = annotationMap.get(name);
    const liveAnn = liveTool?.annotations;
    if (expectedAnn && liveAnn && typeof liveAnn === "object") {
      for (const hint of ["readOnlyHint", "destructiveHint"]) {
        if (
          typeof expectedAnn[hint] === "boolean" &&
          typeof liveAnn[hint] === "boolean" &&
          expectedAnn[hint] !== liveAnn[hint]
        ) {
          addFinding(findings, {
            severity: "breaking",
            category: "mcp.annotation",
            artifact: "live-mcp",
            target: `${name}.annotations.${hint}`,
            message: `Live MCP tool '${name}' ${hint} drifted (${expectedAnn[hint]} -> ${liveAnn[hint]})`,
            expected: expectedAnn[hint],
            actual: liveAnn[hint],
          });
        }
      }
    }
  }

  return {
    expectedCount: localNames.length,
    liveCount: liveNames.length,
    protocolVersion: liveProtocolVersion ?? null,
    removedTools,
    addedTools,
    findings,
  };
}

async function fetchTextWithTimeout(fetchImpl, url, init, timeoutMs, extraSecrets = []) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      ...init,
      redirect: "error",
      signal: controller.signal,
    });
    const rawBody = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      headers: response.headers,
      rawBody,
    };
  } catch (err) {
    const safeUrl = redactSecrets(url, extraSecrets);
    if (err && typeof err === "object" && err.name === "AbortError") {
      throw new Error(`Request timed out after ${timeoutMs}ms (${safeUrl})`);
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Network error requesting ${safeUrl}: ${redactSecrets(msg, extraSecrets)}`);
  } finally {
    clearTimeout(timer);
  }
}

export async function runLiveOpenApiDriftCheck({
  liveOpenApiUrl,
  localOpenApiDoc,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  apiKey = process.env.DOS_API_KEY,
}) {
  const normalizedKey = normalizeApiKey(apiKey);
  const secrets = normalizedKey ? [normalizedKey] : [];
  const safeUrl = validateDriftEndpointUrl(liveOpenApiUrl, "--live-openapi", secrets);

  const headers = { Accept: "application/json" };
  if (normalizedKey) {
    headers.Authorization = `Bearer ${normalizedKey}`;
  }

  try {
    const response = await fetchTextWithTimeout(
      fetchImpl,
      safeUrl,
      { method: "GET", headers },
      timeoutMs,
      secrets
    );
    const { rawBody } = response;
    if (response.status !== 200) {
      const snippet = summarizeErrorSnippet(rawBody, secrets);
      return sanitizeReportValue(
        {
          ok: false,
          url: safeUrl,
          httpStatus: response.status,
          error: `HTTP ${response.status} from ${safeUrl}${snippet ? `: ${snippet}` : ""}`,
          expectedCount: 0,
          liveCount: 0,
          removedOperations: [],
          addedOperations: [],
          findings: [],
        },
        secrets
      );
    }

    let liveDoc;
    try {
      liveDoc = JSON.parse(rawBody);
    } catch {
      return sanitizeReportValue(
        {
          ok: false,
          url: safeUrl,
          httpStatus: response.status,
          error: `Invalid JSON returned from ${safeUrl}`,
          expectedCount: 0,
          liveCount: 0,
          removedOperations: [],
          addedOperations: [],
          findings: [],
        },
        secrets
      );
    }

    if (!liveDoc || typeof liveDoc !== "object" || !liveDoc.paths || typeof liveDoc.paths !== "object") {
      return sanitizeReportValue(
        {
          ok: false,
          url: safeUrl,
          httpStatus: response.status,
          error: `OpenAPI payload from ${safeUrl} is missing a valid 'paths' object`,
          expectedCount: 0,
          liveCount: 0,
          removedOperations: [],
          addedOperations: [],
          findings: [],
        },
        secrets
      );
    }

    const diff = diffOpenApiDocuments(localOpenApiDoc, liveDoc, [CANONICAL_API_BASE_URL]);
    return sanitizeReportValue(
      {
        ok: diff.findings.length === 0,
        url: safeUrl,
        httpStatus: response.status,
        error: null,
        ...diff,
      },
      secrets
    );
  } catch (err) {
    return sanitizeReportValue(
      {
        ok: false,
        url: safeUrl,
        httpStatus: null,
        error: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
        expectedCount: 0,
        liveCount: 0,
        removedOperations: [],
        addedOperations: [],
        findings: [],
      },
      secrets
    );
  }
}

async function sendMcpJsonRpc({
  fetchImpl,
  mcpUrl,
  protocolVersion,
  sessionId,
  apiKey,
  secrets,
  payload,
  timeoutMs,
  stepLabel,
  expectJsonRpc,
}) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": protocolVersion,
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (sessionId) {
    headers["Mcp-Session-Id"] = sessionId;
  }

  const response = await fetchTextWithTimeout(
    fetchImpl,
    mcpUrl,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    },
    timeoutMs,
    secrets
  );

  const nextSessionId = response.headers.get("mcp-session-id")?.trim() || sessionId;
  const contentType = response.headers.get("content-type") ?? "";
  const { rawBody } = response;

  if (!response.ok) {
    const snippet = summarizeErrorSnippet(rawBody, secrets);
    throw new Error(
      `MCP ${stepLabel} failed with HTTP ${response.status}${snippet ? `: ${snippet}` : ""}`
    );
  }

  if (!expectJsonRpc) {
    return { httpStatus: response.status, sessionId: nextSessionId, envelope: null };
  }

  let envelope;
  const isSse = contentType.toLowerCase().includes("text/event-stream");
  try {
    envelope = isSse ? parseSseJsonRpc(rawBody, payload.id) : JSON.parse(rawBody);
  } catch {
    throw new Error(
      `MCP ${stepLabel} returned invalid ${isSse ? "SSE" : "JSON-RPC"} response payload`
    );
  }

  if (!envelope || typeof envelope !== "object") {
    throw new Error(`MCP ${stepLabel} returned non-object JSON-RPC envelope`);
  }

  if (envelope.error) {
    const code = redactSecrets(String(envelope.error.code ?? "unknown"), secrets);
    const msg = redactSecrets(String(envelope.error.message ?? "JSON-RPC error"), secrets);
    throw new Error(`MCP ${stepLabel} JSON-RPC error ${code}: ${msg}`);
  }

  return { httpStatus: response.status, sessionId: nextSessionId, envelope };
}

export async function runLiveMcpDriftCheck({
  liveMcpUrl,
  localMcpDoc,
  appsSdkDoc = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  apiKey = process.env.DOS_API_KEY,
}) {
  const normalizedKey = normalizeApiKey(apiKey);
  const secrets = normalizedKey ? [normalizedKey] : [];
  const safeUrl = validateDriftEndpointUrl(liveMcpUrl, "--live-mcp", secrets);
  const expectedProtocol = localMcpDoc?.protocolVersion ?? MCP_PROTOCOL_VERSION;

  let sessionId = null;
  let lastHttpStatus = null;
  let serverProtocolVersion = null;

  try {
    let nextId = 1;
    const initStep = await sendMcpJsonRpc({
      fetchImpl,
      mcpUrl: safeUrl,
      protocolVersion: expectedProtocol,
      sessionId,
      apiKey: normalizedKey,
      secrets,
      payload: {
        jsonrpc: "2.0",
        id: nextId++,
        method: "initialize",
        params: {
          protocolVersion: expectedProtocol,
          capabilities: {},
          clientInfo: { name: "dos-luat-schema-drift", version: "1.0.0" },
        },
      },
      timeoutMs,
      stepLabel: "initialize",
      expectJsonRpc: true,
    });
    sessionId = initStep.sessionId;
    lastHttpStatus = initStep.httpStatus;
    if (typeof initStep.envelope?.result?.protocolVersion === "string") {
      serverProtocolVersion = initStep.envelope.result.protocolVersion;
    }

    const notifStep = await sendMcpJsonRpc({
      fetchImpl,
      mcpUrl: safeUrl,
      protocolVersion: expectedProtocol,
      sessionId,
      apiKey: normalizedKey,
      secrets,
      payload: {
        jsonrpc: "2.0",
        method: "notifications/initialized",
      },
      timeoutMs,
      stepLabel: "notifications/initialized",
      expectJsonRpc: false,
    });
    sessionId = notifStep.sessionId;

    const liveTools = [];
    let cursor = undefined;
    for (let page = 0; page < MAX_MCP_TOOL_PAGES; page++) {
      const listStep = await sendMcpJsonRpc({
        fetchImpl,
        mcpUrl: safeUrl,
        protocolVersion: expectedProtocol,
        sessionId,
        apiKey: normalizedKey,
        secrets,
        payload: {
          jsonrpc: "2.0",
          id: nextId++,
          method: "tools/list",
          ...(cursor !== undefined ? { params: { cursor } } : {}),
        },
        timeoutMs,
        stepLabel: "tools/list",
        expectJsonRpc: true,
      });
      sessionId = listStep.sessionId;
      lastHttpStatus = listStep.httpStatus;

      const result = listStep.envelope?.result;
      if (!result || !Array.isArray(result.tools)) {
        throw new Error("MCP tools/list response missing 'result.tools' array");
      }

      for (const tool of result.tools) {
        if (typeof tool?.name !== "string" || tool.name.trim().length === 0) {
          throw new Error("MCP tools/list returned a tool without a valid string 'name'");
        }
        liveTools.push(tool);
      }

      if (typeof result.nextCursor === "string" && result.nextCursor.length > 0) {
        cursor = result.nextCursor;
      } else {
        break;
      }
    }

    const diff = diffMcpTools(localMcpDoc, liveTools, serverProtocolVersion, appsSdkDoc);
    return sanitizeReportValue(
      {
        ok: diff.findings.length === 0,
        url: safeUrl,
        httpStatus: lastHttpStatus,
        error: null,
        ...diff,
      },
      secrets
    );
  } catch (err) {
    return sanitizeReportValue(
      {
        ok: false,
        url: safeUrl,
        httpStatus: lastHttpStatus,
        error: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
        expectedCount: Array.isArray(localMcpDoc?.tools) ? localMcpDoc.tools.length : 0,
        liveCount: 0,
        protocolVersion: serverProtocolVersion,
        removedTools: [],
        addedTools: [],
        findings: [],
      },
      secrets
    );
  }
}

function stripGoComments(source) {
  let out = "";
  let i = 0;
  let inDouble = false;
  let inRaw = false;
  let inRune = false;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inDouble) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i++;
      continue;
    }

    if (inRune) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") inRune = false;
      i++;
      continue;
    }

    if (inRaw) {
      out += ch;
      if (ch === "`") inRaw = false;
      i++;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === "'") {
      inRune = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === "`") {
      inRaw = true;
      out += ch;
      i++;
      continue;
    }

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i + 1 < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

function normalizeGoRoutePath(rawPath) {
  let normalized = String(rawPath ?? "").trim();
  // Convert :param -> {param} and {param:regex} -> {param}
  normalized = normalized
    .replace(/\{([A-Za-z0-9_]+):[^}]+\}/g, "{$1}")
    .replace(/:([A-Za-z0-9_]+)/g, "{$1}");
  return normalizeOpenApiPath(normalized, [CANONICAL_API_BASE_URL, "/v1/law"]);
}

function parseGoMethodValue(rawMethod) {
  const m = String(rawMethod ?? "").trim();
  const httpConst = m.match(/^http\.Method(Get|Post|Put|Patch|Delete|Options|Head|Trace)$/);
  if (httpConst) return httpConst[1].toUpperCase();
  const quoted = m.match(/^["`](GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|TRACE)["`]$/i);
  if (quoted) return quoted[1].toUpperCase();
  return null;
}

function extractBalancedBraces(text, openIdx) {
  let depth = 0;
  let inDouble = false;
  let inRaw = false;
  let inRune = false;
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    if (inDouble) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inRune) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === "'") inRune = false;
      continue;
    }
    if (inRaw) {
      if (ch === "`") inRaw = false;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "'") {
      inRune = true;
      continue;
    }
    if (ch === "`") {
      inRaw = true;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function extractMetaFromGoBlock(block) {
  const tierMatch =
    block.match(/\b(?:MinTier|Tier|Plan)\s*:\s*["`]([^"`]+)["`]/i) ||
    block.match(/\b(?:MinTier|Tier|Plan)\s*:\s*(?:Tier|Plan)?([A-Za-z0-9_]+)/i);
  const accessMatch =
    block.match(/\b(?:Access|Visibility|Exposure)\s*:\s*["`]([^"`]+)["`]/i) ||
    block.match(/\b(?:Access|Visibility|Exposure)\s*:\s*(?:Access)?([A-Za-z0-9_]+)/i);
  const publicFalse = /\bPublic\s*:\s*false\b/.test(block);
  const internalTrue = /\bInternal\s*:\s*true\b/.test(block);

  const tier = tierMatch ? tierMatch[1].toLowerCase() : null;
  const access = accessMatch ? accessMatch[1].toLowerCase() : null;
  const isPrivate =
    publicFalse ||
    internalTrue ||
    access === "internal" ||
    access === "private" ||
    access === "admin";

  return { tier, access, isPrivate };
}

export function parseUpstreamGoPolicy(goSource) {
  const cleaned = stripGoComments(String(goSource ?? ""));
  const routesMap = new Map();

  const recordRoute = (method, rawPath, meta) => {
    if (!rawPath || (rawPath !== "/v1/law" && !rawPath.startsWith("/v1/law/"))) return;
    if (meta.isPrivate) return;
    const normPath = normalizeGoRoutePath(rawPath);
    if (IGNORED_UPSTREAM_PATHS.has(normPath)) return;
    const key = `${method.toUpperCase()} ${normPath}`;
    if (!routesMap.has(key)) {
      routesMap.set(key, {
        operation: key,
        method: method.toUpperCase(),
        path: normPath,
        tier: meta.tier ?? null,
        access: meta.access ?? "public",
      });
    }
  };

  // Pattern A: Map-keyed Go 1.22+ ServeMux style: "GET /v1/law/catalog": { ... } or identifier/call
  const mapKeyRe = /["`](GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|TRACE)\s+(\/v1\/law(?:\/[^"`\s]*)?)["`]\s*:\s*([^\n,{}]*\{|[^\n,]+)/gi;
  let match;
  while ((match = mapKeyRe.exec(cleaned)) !== null) {
    const method = match[1].toUpperCase();
    const rawPath = match[2];
    const valuePrefix = match[3] ?? "";
    let block = valuePrefix;
    if (valuePrefix.endsWith("{")) {
      const openBraceIdx = cleaned.indexOf("{", match.index + match[0].length - 1);
      const closeBraceIdx = openBraceIdx !== -1 ? extractBalancedBraces(cleaned, openBraceIdx) : -1;
      block = closeBraceIdx !== -1 ? cleaned.slice(openBraceIdx, closeBraceIdx + 1) : valuePrefix;
    }
    recordRoute(method, rawPath, extractMetaFromGoBlock(block));
  }

  // Pattern B: Struct literals containing Path/Pattern: "/v1/law/..." and Method/Methods
  let idx = 0;
  while (idx < cleaned.length) {
    const openIdx = cleaned.indexOf("{", idx);
    if (openIdx === -1) break;
    const closeIdx = extractBalancedBraces(cleaned, openIdx);
    if (closeIdx === -1) break;
    const block = cleaned.slice(openIdx, closeIdx + 1);
    idx = openIdx + 1;

    // Only inspect leaf-like struct literals (avoid outer slice/map blocks that contain multiple routes)
    const pathMatches = Array.from(
      block.matchAll(/\b(?:Path|Pattern|Route)\s*:\s*["`](\/v1\/law[^"`\s]*)["`]/g)
    );
    if (pathMatches.length !== 1) continue;

    const rawPath = pathMatches[0][1];
    const meta = extractMetaFromGoBlock(block);

    const singleMethodMatch = block.match(
      /\bMethod\s*:\s*(http\.Method(?:Get|Post|Put|Patch|Delete|Options|Head|Trace)|["`](?:GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|TRACE)["`])/i
    );
    if (singleMethodMatch) {
      const parsedMethod = parseGoMethodValue(singleMethodMatch[1]);
      if (parsedMethod) {
        recordRoute(parsedMethod, rawPath, meta);
      }
      continue;
    }

    const multiMethodMatch = block.match(/\bMethods\s*:\s*\[\]string\s*\{([^}]*)\}/);
    if (multiMethodMatch) {
      const tokens = multiMethodMatch[1].split(",");
      for (const token of tokens) {
        const parsedMethod = parseGoMethodValue(token);
        if (parsedMethod) {
          recordRoute(parsedMethod, rawPath, meta);
        }
      }
    }
  }

  // Pattern C: Helper call style: ("GET", "/v1/law/...", ...) or (http.MethodGet, "/v1/law/...", ...)
  const callRe =
    /\(\s*(http\.Method(?:Get|Post|Put|Patch|Delete|Options|Head|Trace)|["`](?:GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|TRACE)["`])\s*,\s*["`](\/v1\/law[^"`\s]*)["`]([^)\n]*)\)/gi;
  while ((match = callRe.exec(cleaned)) !== null) {
    const parsedMethod = parseGoMethodValue(match[1]);
    const rawPath = match[2];
    const trailing = match[3] ?? "";
    const tierArg = trailing.match(/["`](free|starter|pro|business|enterprise|public)["`]/i);
    const isPrivate = /\b(internal|private|admin)\b/i.test(trailing);
    if (parsedMethod) {
      recordRoute(parsedMethod, rawPath, {
        tier: tierArg ? tierArg[1].toLowerCase() : null,
        access: isPrivate ? "internal" : "public",
        isPrivate,
      });
    }
  }

  return Array.from(routesMap.values()).sort((a, b) =>
    a.operation.localeCompare(b.operation)
  );
}

function canonicalizePathParams(operationStr) {
  return operationStr.replace(/\{[^}]+\}/g, "{_}");
}

export function runUpstreamPolicyDriftCheck({ policyPath, localOpenApiDoc }) {
  if (typeof policyPath !== "string" || policyPath.trim().length === 0) {
    throw new CliUsageError("--upstream-policy requires a file path");
  }
  const resolvedPath = resolve(policyPath);
  if (!existsSync(resolvedPath)) {
    throw new CliUsageError(`Upstream policy file not found: ${resolvedPath}`);
  }

  const goSource = readFileSync(resolvedPath, "utf8");
  const upstreamRoutes = parseUpstreamGoPolicy(goSource);
  const localOps = extractOpenApiOperations(localOpenApiDoc, [CANONICAL_API_BASE_URL]);

  // Match by canonicalized param placeholders so {id} vs {slug} in Go vs OpenAPI still compares cleanly
  const localByCanon = new Map(localOps.map((op) => [canonicalizePathParams(op), op]));
  const upstreamByCanon = new Map(
    upstreamRoutes.map((r) => [canonicalizePathParams(r.operation), r])
  );

  const findings = [];
  const missingInUpstream = [];
  const extraInUpstream = [];

  for (const [canon, localOp] of localByCanon.entries()) {
    if (!upstreamByCanon.has(canon)) {
      missingInUpstream.push(localOp);
      addFinding(findings, {
        severity: "breaking",
        category: "upstream.route",
        artifact: "upstream-policy",
        target: localOp,
        message: `Documented OpenAPI route '${localOp}' is missing from upstream Go policy`,
      });
    }
  }

  for (const [canon, route] of upstreamByCanon.entries()) {
    if (!localByCanon.has(canon)) {
      extraInUpstream.push(route.operation);
      addFinding(findings, {
        severity: "additive",
        category: "upstream.route",
        artifact: "upstream-policy",
        target: route.operation,
        message: `Upstream Go policy exposes public route '${route.operation}' (tier: ${route.tier ?? "unspecified"}) not documented in docs/openapi-v1.yaml`,
      });
    }
  }

  missingInUpstream.sort((a, b) => a.localeCompare(b));
  extraInUpstream.sort((a, b) => a.localeCompare(b));

  return {
    ok: findings.length === 0,
    policyPath: resolvedPath,
    expectedCount: localOps.length,
    upstreamCount: upstreamRoutes.length,
    missingInUpstream,
    extraInUpstream,
    routes: upstreamRoutes,
    findings,
  };
}

export function computeExitCode(report, opts = {}) {
  if (report.status === "error" || (Array.isArray(report.errors) && report.errors.length > 0)) {
    return 1;
  }
  if (opts.strictBreaking) {
    if (report.summary.breakingCount > 0) return 1;
    if (report.summary.additiveCount > 0) return 3;
    return 0;
  }
  if (opts.failOnDrift) {
    return report.summary.totalDriftCount > 0 ? 1 : 0;
  }
  return 0;
}

export async function runDriftDetection(options = {}) {
  const {
    internal = false,
    liveOpenApiUrl = null,
    liveMcpUrl = null,
    upstreamPolicyPath = null,
    repoRoot = REPO_ROOT,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = globalThis.fetch,
    apiKey = process.env.DOS_API_KEY,
  } = options;

  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new CliUsageError(`--timeout-ms must be a positive integer (got ${timeoutMs})`);
  }

  const normalizedKey = normalizeApiKey(apiKey);
  const secrets = normalizedKey ? [normalizedKey] : [];

  // Validate URLs upfront before any network call or heavy work
  const validatedLiveOpenApiUrl =
    liveOpenApiUrl !== null && liveOpenApiUrl !== undefined
      ? validateDriftEndpointUrl(liveOpenApiUrl, "--live-openapi", secrets)
      : null;
  const validatedLiveMcpUrl =
    liveMcpUrl !== null && liveMcpUrl !== undefined
      ? validateDriftEndpointUrl(liveMcpUrl, "--live-mcp", secrets)
      : null;
  const hasUpstreamPolicy = upstreamPolicyPath !== null && upstreamPolicyPath !== undefined;

  const runInternal =
    internal || (!validatedLiveOpenApiUrl && !validatedLiveMcpUrl && !hasUpstreamPolicy);

  const modes = [];
  if (runInternal) modes.push("internal");
  if (validatedLiveOpenApiUrl) modes.push("live-openapi");
  if (validatedLiveMcpUrl) modes.push("live-mcp");
  if (hasUpstreamPolicy) modes.push("upstream-policy");

  const specs = loadLocalContractSpecs(repoRoot);
  const allFindings = [];
  const errors = [];
  const sections = {};

  if (runInternal) {
    const internalResult = runInternalDriftCheck(repoRoot);
    sections.internal = internalResult;
    allFindings.push(...internalResult.findings);
  }

  if (validatedLiveOpenApiUrl) {
    const liveRestResult = await runLiveOpenApiDriftCheck({
      liveOpenApiUrl: validatedLiveOpenApiUrl,
      localOpenApiDoc: specs.openApiDoc,
      timeoutMs,
      fetchImpl,
      apiKey: normalizedKey ?? "",
    });
    sections.liveOpenApi = liveRestResult;
    allFindings.push(...liveRestResult.findings);
    if (liveRestResult.error) {
      errors.push(liveRestResult.error);
    }
  }

  if (validatedLiveMcpUrl) {
    const liveMcpResult = await runLiveMcpDriftCheck({
      liveMcpUrl: validatedLiveMcpUrl,
      localMcpDoc: specs.mcpDoc,
      appsSdkDoc: specs.appsSdkDoc,
      timeoutMs,
      fetchImpl,
      apiKey: normalizedKey ?? "",
    });
    sections.liveMcp = liveMcpResult;
    allFindings.push(...liveMcpResult.findings);
    if (liveMcpResult.error) {
      errors.push(liveMcpResult.error);
    }
  }

  if (hasUpstreamPolicy) {
    const upstreamResult = runUpstreamPolicyDriftCheck({
      policyPath: upstreamPolicyPath,
      localOpenApiDoc: specs.openApiDoc,
    });
    sections.upstreamPolicy = upstreamResult;
    allFindings.push(...upstreamResult.findings);
  }

  const breakingCount = allFindings.filter((f) => f.severity === "breaking").length;
  const additiveCount = allFindings.filter((f) => f.severity === "additive").length;
  const totalDriftCount = breakingCount + additiveCount;

  let status = "clean";
  if (errors.length > 0) {
    status = "error";
  } else if (breakingCount > 0) {
    status = "breaking_drift";
  } else if (additiveCount > 0) {
    status = "additive_drift";
  }

  return sanitizeReportValue(
    {
      ok: status === "clean",
      status,
      modes,
      checkedAt: new Date().toISOString(),
      summary: {
        breakingCount,
        additiveCount,
        totalDriftCount,
        errorCount: errors.length,
      },
      errors,
      findings: allFindings,
      sections,
    },
    secrets
  );
}

export function formatTextReport(report, extraSecrets = []) {
  const lines = [
    `DOS/Luat Schema & Contract Drift Detector (${report.modes.join(", ")}) — ${report.status.toUpperCase()}`,
    `Checked at: ${report.checkedAt}`,
    `Summary: breaking=${report.summary.breakingCount} | additive=${report.summary.additiveCount} | errors=${report.summary.errorCount}`,
  ];

  if (report.sections.internal) {
    const c = report.sections.internal.counts;
    lines.push(
      "",
      `[Internal 4-Way Check] ${report.sections.internal.ok ? "CLEAN" : "DRIFT"}`,
      `  OpenAPI: ${c.openApiOperations} ops / ${c.openApiPaths} paths | MCP: ${c.mcpTools} tools | ChatGPT: ${c.chatgptOperations} ops | ErrorCodes: ${c.lawErrorCodes} | Provinces: ${c.vietnamProvinceCodes}`
    );
  }

  if (report.sections.liveOpenApi) {
    const r = report.sections.liveOpenApi;
    lines.push(
      "",
      `[Live OpenAPI] ${r.error ? "ERROR" : r.ok ? "CLEAN" : "DRIFT"} (${r.url})`,
      `  HTTP: ${r.httpStatus ?? "n/a"} | Expected: ${r.expectedCount} | Live: ${r.liveCount}`
    );
  }

  if (report.sections.liveMcp) {
    const m = report.sections.liveMcp;
    lines.push(
      "",
      `[Live MCP] ${m.error ? "ERROR" : m.ok ? "CLEAN" : "DRIFT"} (${m.url})`,
      `  HTTP: ${m.httpStatus ?? "n/a"} | Protocol: ${m.protocolVersion ?? "n/a"} | Expected: ${m.expectedCount} | Live: ${m.liveCount}`
    );
  }

  if (report.sections.upstreamPolicy) {
    const u = report.sections.upstreamPolicy;
    lines.push(
      "",
      `[Upstream Go Policy] ${u.ok ? "CLEAN" : "DRIFT"} (${u.policyPath})`,
      `  Expected OpenAPI ops: ${u.expectedCount} | Upstream public routes: ${u.upstreamCount}`
    );
  }

  if (report.errors.length > 0) {
    lines.push("", "Errors:");
    for (const err of report.errors) {
      lines.push(`  - ${err}`);
    }
  }

  if (report.findings.length > 0) {
    lines.push("", `Drift Findings (${report.findings.length}):`);
    for (const f of report.findings) {
      lines.push(`  - [${f.severity.toUpperCase()}] (${f.artifact} :: ${f.target}) ${f.message}`);
    }
  }

  return redactSecrets(lines.join("\n"), extraSecrets);
}

export function formatMarkdownReport(report, extraSecrets = []) {
  const badge =
    report.status === "clean"
      ? "CLEAN"
      : report.status === "additive_drift"
        ? "ADDITIVE DRIFT"
        : report.status === "breaking_drift"
          ? "BREAKING DRIFT"
          : "ERROR";

  const lines = [
    `## Schema & Contract Drift Report: ${badge}`,
    "",
    `- **Modes:** ${report.modes.map((m) => `\`${m}\``).join(", ")}`,
    `- **Checked at:** \`${report.checkedAt}\``,
    `- **Breaking drift:** ${report.summary.breakingCount}`,
    `- **Additive drift:** ${report.summary.additiveCount}`,
    `- **Errors:** ${report.summary.errorCount}`,
    "",
    "| Check | Status | Details |",
    "| --- | --- | --- |",
  ];

  if (report.sections.internal) {
    const c = report.sections.internal.counts;
    lines.push(
      `| Internal 4-way consistency | \`${report.sections.internal.ok ? "clean" : "drift"}\` | ${c.openApiOperations} REST ops / ${c.openApiPaths} paths, ${c.mcpTools} MCP tools, ${c.chatgptOperations} ChatGPT ops, ${c.lawErrorCodes} error codes, ${c.vietnamProvinceCodes} provinces |`
    );
  }

  if (report.sections.liveOpenApi) {
    const r = report.sections.liveOpenApi;
    lines.push(
      `| Live OpenAPI (\`${r.url}\`) | \`${r.error ? "error" : r.ok ? "clean" : "drift"}\` | HTTP ${r.httpStatus ?? "n/a"}, expected ${r.expectedCount}, live ${r.liveCount} |`
    );
  }

  if (report.sections.liveMcp) {
    const m = report.sections.liveMcp;
    lines.push(
      `| Live MCP (\`${m.url}\`) | \`${m.error ? "error" : m.ok ? "clean" : "drift"}\` | HTTP ${m.httpStatus ?? "n/a"}, protocol \`${m.protocolVersion ?? "n/a"}\`, expected ${m.expectedCount}, live ${m.liveCount} |`
    );
  }

  if (report.sections.upstreamPolicy) {
    const u = report.sections.upstreamPolicy;
    lines.push(
      `| Upstream Go Policy | \`${u.ok ? "clean" : "drift"}\` | Expected ${u.expectedCount} OpenAPI ops, upstream ${u.upstreamCount} public routes |`
    );
  }

  if (report.errors.length > 0) {
    lines.push("", "### Errors", "");
    for (const err of report.errors) {
      lines.push(`- \`${err}\``);
    }
  }

  if (report.findings.length > 0) {
    lines.push(
      "",
      "### Drift Findings",
      "",
      "| Severity | Artifact | Target | Message |",
      "| --- | --- | --- | --- |"
    );
    for (const f of report.findings) {
      const safeMsg = String(f.message).replace(/\|/g, "\\|");
      lines.push(`| \`${f.severity}\` | \`${f.artifact}\` | \`${f.target}\` | ${safeMsg} |`);
    }
  }

  return `${redactSecrets(lines.join("\n"), extraSecrets)}\n`;
}

export function appendGithubStepSummary(
  report,
  summaryPath = process.env.GITHUB_STEP_SUMMARY,
  extraSecrets = []
) {
  if (typeof summaryPath !== "string" || summaryPath.trim().length === 0) {
    return false;
  }
  appendFileSync(summaryPath, formatMarkdownReport(report, extraSecrets), "utf8");
  return true;
}

export const HELP_TEXT = `Usage: node scripts/detect-schema-drift.mjs [options]

Detect internal 4-way spec drift, live OpenAPI/MCP gateway drift, and upstream Go
gateway policy drift against DOS/Luat contract specs.

Modes:
  --internal                Run 4-way internal consistency check (default when no live/upstream flags given)
  --live-openapi <url>      Diff live OpenAPI JSON against docs/openapi-v1.yaml
                            (allowed: https://api.dos.ai/..., https://beta-api.dos.ai/..., or loopback)
  --live-mcp <url>          Diff live MCP 2025-03-26 tools/list against mcp/tools.json
                            (allowed: https://api.dos.ai/..., https://beta-api.dos.ai/..., or loopback)
  --upstream-policy <path>  Diff read-only local Go policy.go routes against docs/openapi-v1.yaml

Options:
  --repo-root <path>        Override repository root path
  --timeout-ms <n>          Per-request HTTP timeout in ms (default: ${DEFAULT_TIMEOUT_MS})
  --json                    Emit machine-readable JSON report to stdout
  --markdown                Emit Markdown report to stdout
  --fail-on-drift           Exit 1 on any breaking or additive drift (0 if clean)
  --strict-breaking         Exit 1 on breaking drift, 3 on additive-only drift, 0 if clean
  --help, -h                Show this help message

Exit Codes:
  0  Clean (or report-only mode without --fail-on-drift / --strict-breaking)
  1  Drift detected (with --fail-on-drift), breaking drift (with --strict-breaking), or runtime error
  2  Invalid CLI usage or unsafe endpoint URL
  3  Additive-only drift detected (with --strict-breaking)

Environment:
  DOS_API_KEY               Optional Bearer API key (automatically redacted from all outputs)
  GITHUB_STEP_SUMMARY       Optional file path to append Markdown summary`;

export function parseCliArgs(argv) {
  const opts = {
    internal: false,
    liveOpenApiUrl: null,
    liveMcpUrl: null,
    upstreamPolicyPath: null,
    repoRoot: REPO_ROOT,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    json: false,
    markdown: false,
    failOnDrift: false,
    strictBreaking: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    if (arg === "--internal") {
      opts.internal = true;
      continue;
    }
    if (arg === "--json") {
      opts.json = true;
      continue;
    }
    if (arg === "--markdown") {
      opts.markdown = true;
      continue;
    }
    if (arg === "--fail-on-drift") {
      opts.failOnDrift = true;
      continue;
    }
    if (arg === "--strict-breaking") {
      opts.strictBreaking = true;
      continue;
    }

    let key = arg;
    let value;
    const eqIdx = arg.indexOf("=");
    if (arg.startsWith("--") && eqIdx !== -1) {
      key = arg.slice(0, eqIdx);
      value = arg.slice(eqIdx + 1);
    }

    if (
      key === "--live-openapi" ||
      key === "--live-mcp" ||
      key === "--upstream-policy" ||
      key === "--repo-root" ||
      key === "--timeout-ms"
    ) {
      if (value === undefined) {
        const next = argv[++i];
        if (next === undefined || next.startsWith("--")) {
          throw new CliUsageError(`${key} requires a value`);
        }
        value = next;
      }
      if (typeof value !== "string" || value.trim().length === 0) {
        throw new CliUsageError(`${key} requires a non-empty value`);
      }

      if (key === "--live-openapi") {
        opts.liveOpenApiUrl = value;
      } else if (key === "--live-mcp") {
        opts.liveMcpUrl = value;
      } else if (key === "--upstream-policy") {
        opts.upstreamPolicyPath = value;
      } else if (key === "--repo-root") {
        opts.repoRoot = resolve(value);
      } else if (key === "--timeout-ms") {
        if (!/^\d+$/.test(value.trim()) || Number(value.trim()) <= 0) {
          throw new CliUsageError(`--timeout-ms must be a positive integer (got ${value})`);
        }
        opts.timeoutMs = Number(value.trim());
      }
      continue;
    }

    throw new CliUsageError(`Unknown argument: ${arg}`);
  }

  if (opts.json && opts.markdown) {
    throw new CliUsageError("--json and --markdown are mutually exclusive");
  }

  return opts;
}

export async function main(argv = process.argv.slice(2)) {
  const rawApiKey = process.env.DOS_API_KEY;
  const secrets =
    typeof rawApiKey === "string" && rawApiKey.trim().length > 0 ? [rawApiKey.trim()] : [];

  const opts = parseCliArgs(argv);
  if (opts.help) {
    console.log(HELP_TEXT);
    return 0;
  }

  const report = await runDriftDetection({
    ...opts,
    apiKey: rawApiKey,
  });

  appendGithubStepSummary(report, process.env.GITHUB_STEP_SUMMARY, secrets);

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (opts.markdown) {
    process.stdout.write(formatMarkdownReport(report, secrets));
  } else {
    console.log(formatTextReport(report, secrets));
  }

  return computeExitCode(report, opts);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  const resolved = resolve(process.argv[1]);
  if (import.meta.url === pathToFileURL(resolved).href) {
    return true;
  }
  try {
    return import.meta.url === pathToFileURL(realpathSync(resolved)).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const rawApiKey = process.env.DOS_API_KEY;
  const secrets =
    typeof rawApiKey === "string" && rawApiKey.trim().length > 0 ? [rawApiKey.trim()] : [];

  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err), secrets);
      console.error(msg);
      process.exitCode = err instanceof CliUsageError ? 2 : 1;
    });
}
