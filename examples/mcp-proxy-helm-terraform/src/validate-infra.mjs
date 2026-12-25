#!/usr/bin/env node
/**
 * Zero-dependency static infrastructure validator for the DOS Legal Core
 * Enterprise MCP Gateway Kubernetes Helm Chart & Terraform Module blueprint.
 *
 * Uses Node.js built-ins only (`node:fs`, `node:path`, `node:url`).
 * Validates:
 * - `Chart.yaml` metadata & version alignment (`0.50.0`)
 * - `values.yaml` against `values.schema.json` + semantic Pod/Container security invariants
 * - All 11 Helm templates (balanced Go templates, mandatory PSS restricted hardening,
 *   `/healthz` & `/readyz` probes, `/tmp` emptyDir, `secretKeyRef`, zero ConfigMap secrets,
 *   strict egress NetworkPolicy, TLS Ingress, ExternalSecrets)
 * - All Terraform `.tf` files & `production.tfvars.example` (pinned provider versions,
 *   restricted PSS namespace labels, validation blocks, readable plan diffs without
 *   tainting non-secret resource-name vars, customizable Ingress controller labels,
 *   zero raw keys, Closed-Core boundary hygiene)
 * - Global hygiene across all blueprint files (zero hardcoded `dos_sk_*` keys, zero retired
 *   legacy hosts, zero `tenant_org_id` leaks, zero Closed-Core backend infra refs)
 *
 * @license Apache-2.0
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const BLUEPRINT_VERSION = "0.50.0";
export const CANONICAL_UPSTREAM_MCP_URL = "https://api.dos.ai/mcp/law";
export const CANONICAL_MCP_PROTOCOL_VERSION = "2025-03-26";
export const EXPECTED_MCP_TOOL_COUNT = 22;

export const BILINGUAL_DISCLAIMER = Object.freeze({
  en:
    "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — " +
    "always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser " +
    "before making legal, tax, or filing decisions.",
  vi:
    "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế " +
    "tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế " +
    "trước khi quyết định.",
});

export const REQUIRED_HELM_TEMPLATES = Object.freeze([
  "_helpers.tpl",
  "deployment.yaml",
  "service.yaml",
  "serviceaccount.yaml",
  "configmap.yaml",
  "hpa.yaml",
  "pdb.yaml",
  "ingress.yaml",
  "networkpolicy.yaml",
  "externalsecret.yaml",
  "NOTES.txt",
]);

export const REQUIRED_TERRAFORM_FILES = Object.freeze([
  "versions.tf",
  "variables.tf",
  "main.tf",
  "outputs.tf",
  "examples/production.tfvars.example",
]);

export const REQUIRED_BLOCKED_EGRESS_CIDRS = Object.freeze([
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "169.254.0.0/16",
]);

const RETIRED_HOST_RE = new RegExp(`\\b${["law", "dos", "ai"].join("\\.")}\\b`, "i");
const TENANT_ORG_ID_RE = new RegExp(`\\b${["tenant", "org", "id"].join("_")}\\b`);
const HARDCODED_SECRET_RE = /\bdos_sk_[A-Za-z0-9_.-]{12,}\b/;
const PEM_KEY_RE = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/;
const CLOSED_CORE_INFRA_RE = new RegExp(
  `\\b(?:${[
    "supabase_",
    "supabase\\b",
    "cloud\\s*run",
    "google_cloud_run",
    "google_sql_",
    "google_storage_bucket",
    "dos--ai\\b",
    "dos-legal-raw\\b",
    ["drizzle", "orm"].join("-"),
    ["CREATE", "TABLE"].join("\\s+"),
    "gcloud\\s+run",
    "postgresql://",
    "PGPASSWORD",
  ].join("|")})`,
  "i"
);

// ---------------------------------------------------------------------------
// 1. Zero-Dependency YAML Parser (for Chart.yaml & values.yaml)
// ---------------------------------------------------------------------------

function stripInlineYamlComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && line[i - 1] !== "\\") {
      inDouble = !inDouble;
    } else if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function findUnquotedColon(text) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && text[i - 1] !== "\\") {
      inDouble = !inDouble;
    } else if (ch === ":" && !inSingle && !inDouble) {
      if (i + 1 === text.length || /\s/.test(text[i + 1])) {
        return i;
      }
    }
  }
  return -1;
}

function parseYamlScalar(raw) {
  const s = raw.trim();
  if (s === "{}") return {};
  if (s === "[]") return [];
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null" || s === "~") return null;

  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    const items = [];
    let current = "";
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i];
      if (ch === "'" && !inDouble) {
        inSingle = !inSingle;
        current += ch;
      } else if (ch === '"' && !inSingle && inner[i - 1] !== "\\") {
        inDouble = !inDouble;
        current += ch;
      } else if (ch === "," && !inSingle && !inDouble) {
        items.push(parseYamlScalar(current));
        current = "";
      } else {
        current += ch;
      }
    }
    if (current.trim()) items.push(parseYamlScalar(current));
    return items;
  }

  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return JSON.parse(s);
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (/^-?\d+$/.test(s)) {
    return Number.parseInt(s, 10);
  }
  if (/^-?\d+\.\d+$/.test(s)) {
    return Number.parseFloat(s);
  }
  return s;
}

function unquoteYamlKey(rawKey) {
  const k = rawKey.trim();
  if (k.startsWith('"') && k.endsWith('"') && k.length >= 2) {
    return JSON.parse(k);
  }
  if (k.startsWith("'") && k.endsWith("'") && k.length >= 2) {
    return k.slice(1, -1).replace(/''/g, "'");
  }
  return k;
}

/**
 * Parses standard block-style YAML documents (`Chart.yaml`, `values.yaml`) into JS values.
 * @param {string} yamlText
 * @returns {unknown}
 */
export function parseSimpleYaml(yamlText) {
  const rawLines = String(yamlText ?? "").split(/\r?\n/);
  const lines = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const cleaned = stripInlineYamlComment(rawLines[i]).replace(/\s+$/, "");
    if (!cleaned.trim() || cleaned.trim() === "---" || cleaned.trim() === "...") {
      continue;
    }
    const indent = cleaned.length - cleaned.trimStart().length;
    lines.push({ indent, text: cleaned.trim(), lineNo: i + 1 });
  }
  if (lines.length === 0) return {};

  function parseMapping(startIdx, baseIndent, seedObj = {}) {
    const obj = seedObj;
    let i = startIdx;
    while (i < lines.length && lines[i].indent === baseIndent) {
      const { text, lineNo } = lines[i];
      if (text.startsWith("- ") || text === "-") {
        break;
      }
      const colonIdx = findUnquotedColon(text);
      if (colonIdx === -1) {
        throw new Error(`Invalid YAML mapping at line ${lineNo}: ${text}`);
      }
      const key = unquoteYamlKey(text.slice(0, colonIdx));
      const valStr = text.slice(colonIdx + 1).trim();
      i += 1;
      if (valStr !== "") {
        obj[key] = parseYamlScalar(valStr);
      } else if (i < lines.length && lines[i].indent > baseIndent) {
        const nested = parseBlock(i, lines[i].indent);
        obj[key] = nested.value;
        i = nested.nextIndex;
      } else {
        obj[key] = null;
      }
    }
    return { value: obj, nextIndex: i };
  }

  function parseSequence(startIdx, baseIndent) {
    const arr = [];
    let i = startIdx;
    while (i < lines.length && lines[i].indent === baseIndent) {
      const { text } = lines[i];
      if (text !== "-" && !text.startsWith("- ")) {
        break;
      }
      const rest = text === "-" ? "" : text.slice(2).trim();
      i += 1;

      if (rest === "") {
        if (i < lines.length && lines[i].indent > baseIndent) {
          const nested = parseBlock(i, lines[i].indent);
          arr.push(nested.value);
          i = nested.nextIndex;
        } else {
          arr.push(null);
        }
        continue;
      }

      const colonIdx = findUnquotedColon(rest);
      if (colonIdx !== -1) {
        const itemIndent = baseIndent + 2;
        const firstKey = unquoteYamlKey(rest.slice(0, colonIdx));
        const firstValStr = rest.slice(colonIdx + 1).trim();
        const itemObj = {};
        if (firstValStr !== "") {
          itemObj[firstKey] = parseYamlScalar(firstValStr);
        } else if (i < lines.length && lines[i].indent > itemIndent) {
          const nested = parseBlock(i, lines[i].indent);
          itemObj[firstKey] = nested.value;
          i = nested.nextIndex;
        } else {
          itemObj[firstKey] = null;
        }
        if (i < lines.length && lines[i].indent === itemIndent) {
          const restMap = parseMapping(i, itemIndent, itemObj);
          i = restMap.nextIndex;
        }
        arr.push(itemObj);
      } else {
        arr.push(parseYamlScalar(rest));
      }
    }
    return { value: arr, nextIndex: i };
  }

  function parseBlock(startIdx, baseIndent) {
    const first = lines[startIdx];
    if (!first) return { value: {}, nextIndex: startIdx };
    if (first.text === "-" || first.text.startsWith("- ")) {
      return parseSequence(startIdx, baseIndent);
    }
    return parseMapping(startIdx, baseIndent);
  }

  const root = parseBlock(0, lines[0].indent);
  if (root.nextIndex !== lines.length) {
    const bad = lines[root.nextIndex];
    throw new Error(`Unexpected YAML indentation at line ${bad.lineNo}: ${bad.text}`);
  }
  return root.value;
}

// ---------------------------------------------------------------------------
// 2. Zero-Dependency JSON Schema Validator (Draft 2020-12 / Draft-07 subset)
// ---------------------------------------------------------------------------

/**
 * Validates a parsed value against a JSON Schema document.
 * @param {unknown} value
 * @param {Record<string, any>} schema
 * @param {string} [path]
 * @returns {string[]}
 */
export function validateAgainstJsonSchema(value, schema, path = "$") {
  const errors = [];
  if (!schema || typeof schema !== "object") return errors;

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual =
      value === null
        ? "null"
        : Array.isArray(value)
          ? "array"
          : typeof value === "number" && Number.isInteger(value)
            ? "integer"
            : typeof value;
    const ok =
      allowed.includes(actual) || (actual === "integer" && allowed.includes("number"));
    if (!ok) {
      errors.push(`${path}: expected type ${allowed.join("|")}, got ${actual}`);
      return errors;
    }
  }

  if ("const" in schema && value !== schema.const) {
    errors.push(
      `${path}: expected constant ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`
    );
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    errors.push(
      `${path}: value ${JSON.stringify(value)} is not in enum ${JSON.stringify(schema.enum)}`
    );
  }

  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: string length ${value.length} < minLength ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${path}: string length ${value.length} > maxLength ${schema.maxLength}`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path}: value ${JSON.stringify(value)} does not match pattern ${schema.pattern}`);
    }
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path}: ${value} < minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${path}: ${value} > maximum ${schema.maximum}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${path}: array length ${value.length} < minItems ${schema.minItems}`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push(`${path}: array length ${value.length} > maxItems ${schema.maxItems}`);
    }
    if (schema.items) {
      value.forEach((item, idx) => {
        errors.push(...validateAgainstJsonSchema(item, schema.items, `${path}[${idx}]`));
      });
    }
    if (schema.contains) {
      const matched = value.some(
        (item) => validateAgainstJsonSchema(item, schema.contains, `${path}[*]`).length === 0
      );
      if (!matched) {
        errors.push(`${path}: array must contain at least one item matching contains schema`);
      }
    }
  } else if (value && typeof value === "object") {
    for (const reqKey of schema.required ?? []) {
      if (!(reqKey in value)) {
        errors.push(`${path}: missing required property "${reqKey}"`);
      }
    }
    const props = schema.properties ?? {};
    for (const [k, v] of Object.entries(value)) {
      if (k in props) {
        errors.push(...validateAgainstJsonSchema(v, props[k], `${path}.${k}`));
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}: unexpected additional property "${k}"`);
      } else if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
        errors.push(...validateAgainstJsonSchema(v, schema.additionalProperties, `${path}.${k}`));
      }
    }
  }

  return errors;
}

// ---------------------------------------------------------------------------
// 3. Helm Chart Validators
// ---------------------------------------------------------------------------

/**
 * Validates `Chart.yaml`.
 * @param {string} chartYamlText
 * @returns {string[]}
 */
export function validateChartManifest(chartYamlText) {
  const errors = [];
  let chart;
  try {
    chart = parseSimpleYaml(chartYamlText);
  } catch (err) {
    return [`Chart.yaml YAML parse error: ${err.message}`];
  }

  if (chart.apiVersion !== "v2") {
    errors.push(`Chart.yaml apiVersion must be "v2", got ${JSON.stringify(chart.apiVersion)}`);
  }
  if (chart.name !== "dos-law-mcp-gateway") {
    errors.push(`Chart.yaml name must be "dos-law-mcp-gateway", got ${JSON.stringify(chart.name)}`);
  }
  if (chart.type !== "application") {
    errors.push(`Chart.yaml type must be "application", got ${JSON.stringify(chart.type)}`);
  }
  if (chart.version !== BLUEPRINT_VERSION) {
    errors.push(
      `Chart.yaml version must be "${BLUEPRINT_VERSION}", got ${JSON.stringify(chart.version)}`
    );
  }
  if (String(chart.appVersion) !== BLUEPRINT_VERSION) {
    errors.push(
      `Chart.yaml appVersion must be "${BLUEPRINT_VERSION}", got ${JSON.stringify(chart.appVersion)}`
    );
  }
  if (chart.annotations?.licenses !== "Apache-2.0") {
    errors.push('Chart.yaml annotations.licenses must be "Apache-2.0"');
  }
  if (!String(chart.description ?? "").includes(CANONICAL_UPSTREAM_MCP_URL)) {
    errors.push(`Chart.yaml description must reference ${CANONICAL_UPSTREAM_MCP_URL}`);
  }
  return errors;
}

/**
 * Validates `values.yaml` against `values.schema.json` plus semantic security invariants.
 * @param {string} valuesYamlText
 * @param {Record<string, any>} schemaJson
 * @returns {string[]}
 */
export function validateValuesAgainstSchema(valuesYamlText, schemaJson) {
  const errors = [];

  if (!schemaJson || typeof schemaJson !== "object") {
    return ["values.schema.json must be a valid JSON object"];
  }
  if (
    typeof schemaJson.$schema !== "string" ||
    (!schemaJson.$schema.includes("2020-12") && !schemaJson.$schema.includes("draft-07"))
  ) {
    errors.push("values.schema.json must declare JSON Schema Draft 2020-12 or Draft-07");
  }

  // Ensure every JSON Schema pattern is compatible with Helm's Go RE2 engine (no lookarounds)
  const checkRe2Patterns = (node, p = "$") => {
    if (!node || typeof node !== "object") return;
    if (typeof node.pattern === "string" && /\(\?[=!<]/.test(node.pattern)) {
      errors.push(`values.schema.json ${p}.pattern uses lookaround unsupported by Helm Go RE2: ${node.pattern}`);
    }
    for (const [k, v] of Object.entries(node)) {
      if (v && typeof v === "object") checkRe2Patterns(v, `${p}.${k}`);
    }
  };
  checkRe2Patterns(schemaJson);

  let values;
  try {
    values = parseSimpleYaml(valuesYamlText);
  } catch (err) {
    return [`values.yaml YAML parse error: ${err.message}`];
  }

  errors.push(...validateAgainstJsonSchema(values, schemaJson, "values"));

  // Semantic security & operational invariants
  if (values?.gateway?.upstreamUrl !== CANONICAL_UPSTREAM_MCP_URL) {
    errors.push(
      `values.gateway.upstreamUrl must be strictly pinned to ${CANONICAL_UPSTREAM_MCP_URL}`
    );
  }
  if (values?.podSecurityContext?.runAsNonRoot !== true) {
    errors.push("values.podSecurityContext.runAsNonRoot must be true");
  }
  if (typeof values?.podSecurityContext?.runAsUser !== "number" || values.podSecurityContext.runAsUser < 1000) {
    errors.push("values.podSecurityContext.runAsUser must be non-root (>= 1000)");
  }
  if (values?.securityContext?.allowPrivilegeEscalation !== false) {
    errors.push("values.securityContext.allowPrivilegeEscalation must be false");
  }
  if (values?.securityContext?.readOnlyRootFilesystem !== true) {
    errors.push("values.securityContext.readOnlyRootFilesystem must be true");
  }
  if (
    !Array.isArray(values?.securityContext?.capabilities?.drop) ||
    !values.securityContext.capabilities.drop.includes("ALL")
  ) {
    errors.push('values.securityContext.capabilities.drop must include "ALL"');
  }
  if (values?.podSecurityContext?.seccompProfile?.type !== "RuntimeDefault") {
    errors.push('values.podSecurityContext.seccompProfile.type must be "RuntimeDefault"');
  }
  if (values?.serviceAccount?.automount !== false) {
    errors.push("values.serviceAccount.automount must be false");
  }
  if (
    typeof values?.autoscaling?.minReplicas === "number" &&
    typeof values?.autoscaling?.maxReplicas === "number" &&
    values.autoscaling.maxReplicas < values.autoscaling.minReplicas
  ) {
    errors.push("values.autoscaling.maxReplicas must be >= values.autoscaling.minReplicas");
  }
  if (values?.service?.type !== "ClusterIP") {
    errors.push('values.service.type must be internal "ClusterIP"');
  }
  if (values?.probes?.liveness?.path !== "/healthz") {
    errors.push('values.probes.liveness.path must be "/healthz"');
  }
  if (values?.probes?.readiness?.path !== "/readyz") {
    errors.push('values.probes.readiness.path must be "/readyz"');
  }

  const exceptCidrs = values?.networkPolicy?.egressExceptCidrs ?? [];
  for (const cidr of REQUIRED_BLOCKED_EGRESS_CIDRS) {
    if (!Array.isArray(exceptCidrs) || !exceptCidrs.includes(cidr)) {
      errors.push(`values.networkPolicy.egressExceptCidrs must exclude private/metadata CIDR ${cidr}`);
    }
  }

  if (HARDCODED_SECRET_RE.test(valuesYamlText)) {
    errors.push("values.yaml must never contain hardcoded dos_sk_ API keys");
  }

  return errors;
}

function hasBalancedGoTemplateBraces(text) {
  let depth = 0;
  for (let i = 0; i < text.length - 1; i += 1) {
    if (text[i] === "{" && text[i + 1] === "{") {
      depth += 1;
      i += 1;
    } else if (text[i] === "}" && text[i + 1] === "}") {
      depth -= 1;
      if (depth < 0) return false;
      i += 1;
    }
  }
  if (depth !== 0) return false;

  // Verify block action balance (if/range/with/define vs end), ignoring comments {{/* ... */}}
  const stripped = text.replace(/\{\{-?\s*\/\*[\s\S]*?\*\/\s*-?\}\}/g, "");
  let blockDepth = 0;
  for (const match of stripped.matchAll(/\{\{-?\s*([a-zA-Z]+)\b/g)) {
    const kw = match[1];
    if (kw === "if" || kw === "range" || kw === "with" || kw === "define") {
      blockDepth += 1;
    } else if (kw === "end") {
      blockDepth -= 1;
      if (blockDepth < 0) return false;
    }
  }
  return blockDepth === 0;
}

/**
 * Validates all Helm templates for mandatory security directives, probe alignment,
 * secret isolation, and balanced Go template expressions.
 * @param {Record<string, string>} templatesMap
 * @returns {string[]}
 */
export function validateHelmTemplates(templatesMap) {
  const errors = [];

  for (const name of REQUIRED_HELM_TEMPLATES) {
    if (!(name in templatesMap) || typeof templatesMap[name] !== "string") {
      errors.push(`Missing required Helm template: templates/${name}`);
      continue;
    }
    if (!hasBalancedGoTemplateBraces(templatesMap[name])) {
      errors.push(`Helm template templates/${name} has unbalanced {{ }} delimiters`);
    }
  }

  const deployment = templatesMap["deployment.yaml"] ?? "";
  if (deployment) {
    const requiredDeploymentChecks = [
      [/kind:\s*Deployment/, "deployment.yaml must define kind: Deployment"],
      [/automountServiceAccountToken:\s*false/, "deployment.yaml must set automountServiceAccountToken: false"],
      [/runAsNonRoot:\s*true/, "deployment.yaml must enforce runAsNonRoot: true"],
      [/runAsUser:.*10001/, "deployment.yaml must default runAsUser to non-root 10001"],
      [/runAsGroup:.*10001/, "deployment.yaml must default runAsGroup to non-root 10001"],
      [/fsGroup:.*10001/, "deployment.yaml must default fsGroup to non-root 10001"],
      [/readOnlyRootFilesystem:\s*true/, "deployment.yaml must enforce readOnlyRootFilesystem: true"],
      [/allowPrivilegeEscalation:\s*false/, "deployment.yaml must enforce allowPrivilegeEscalation: false"],
      [/drop:\s*\r?\n\s*-\s*ALL/, "deployment.yaml must drop ALL Linux capabilities"],
      [/seccompProfile:\s*\r?\n\s*type:\s*RuntimeDefault/, "deployment.yaml must enforce seccompProfile.type: RuntimeDefault"],
      [/livenessProbe:/, "deployment.yaml must configure livenessProbe"],
      [/\/healthz/, "deployment.yaml livenessProbe must target /healthz"],
      [/readinessProbe:/, "deployment.yaml must configure readinessProbe"],
      [/\/readyz/, "deployment.yaml readinessProbe must target /readyz"],
      [/name:\s*DOS_API_KEY/, "deployment.yaml must inject DOS_API_KEY"],
      [/secretKeyRef:/, "deployment.yaml must source DOS_API_KEY via secretKeyRef"],
      [/mountPath:\s*\/tmp/, "deployment.yaml must mount writable /tmp volume for readOnlyRootFilesystem"],
      [/emptyDir:/, "deployment.yaml must back /tmp with bounded emptyDir volume"],
    ];
    for (const [regex, msg] of requiredDeploymentChecks) {
      if (!regex.test(deployment)) errors.push(msg);
    }
    if (/allowPrivilegeEscalation:\s*true/.test(deployment)) {
      errors.push("deployment.yaml must never set allowPrivilegeEscalation: true");
    }
    if (/runAsUser:\s*0\b/.test(deployment)) {
      errors.push("deployment.yaml must never run as root UID 0");
    }
  }

  const configmap = templatesMap["configmap.yaml"] ?? "";
  if (configmap) {
    if (!/kind:\s*ConfigMap/.test(configmap)) {
      errors.push("configmap.yaml must define kind: ConfigMap");
    }
    for (const envKey of [
      "DOS_MCP_UPSTREAM_URL:",
      "MCP_GATEWAY_HOST:",
      "MCP_GATEWAY_PORT:",
      "MCP_PROTOCOL_VERSION:",
      "MCP_UPSTREAM_TIMEOUT_MS:",
      "MCP_MAX_BODY_BYTES:",
      "MCP_MAX_RESPONSE_BYTES:",
      "OTEL_SERVICE_NAME:",
      "OTEL_EXPORTER_OTLP_ENDPOINT:",
      "OTEL_ALLOW_INSECURE_CLUSTER_HTTP:",
    ]) {
      if (!configmap.includes(envKey)) {
        errors.push(`configmap.yaml missing gateway environment key ${envKey}`);
      }
    }
    if (/^\s*DOS_API_KEY\s*:/m.test(configmap)) {
      errors.push("configmap.yaml MUST NEVER contain DOS_API_KEY (must live in Secret/ExternalSecret)");
    }
    if (/^\s*MCP_GATEWAY_AUTH_TOKEN\s*:/m.test(configmap)) {
      errors.push("configmap.yaml MUST NEVER contain MCP_GATEWAY_AUTH_TOKEN");
    }
  }

  const service = templatesMap["service.yaml"] ?? "";
  if (service) {
    if (!/kind:\s*Service/.test(service) || !/type:\s*ClusterIP/.test(service)) {
      errors.push("service.yaml must define an internal ClusterIP Service");
    }
  }

  const serviceAccount = templatesMap["serviceaccount.yaml"] ?? "";
  if (serviceAccount) {
    if (!/kind:\s*ServiceAccount/.test(serviceAccount) || !/automountServiceAccountToken:\s*false/.test(serviceAccount)) {
      errors.push("serviceaccount.yaml must define ServiceAccount with automountServiceAccountToken: false");
    }
  }

  const hpa = templatesMap["hpa.yaml"] ?? "";
  if (hpa && (!/apiVersion:\s*autoscaling\/v2/.test(hpa) || !/kind:\s*HorizontalPodAutoscaler/.test(hpa))) {
    errors.push("hpa.yaml must define autoscaling/v2 HorizontalPodAutoscaler");
  }

  const pdb = templatesMap["pdb.yaml"] ?? "";
  if (pdb && (!/apiVersion:\s*policy\/v1/.test(pdb) || !/kind:\s*PodDisruptionBudget/.test(pdb))) {
    errors.push("pdb.yaml must define policy/v1 PodDisruptionBudget");
  }

  const ingress = templatesMap["ingress.yaml"] ?? "";
  if (ingress && (!/kind:\s*Ingress/.test(ingress) || !/\btls:/.test(ingress))) {
    errors.push("ingress.yaml must define networking.k8s.io/v1 Ingress with TLS configuration");
  }

  const netpol = templatesMap["networkpolicy.yaml"] ?? "";
  if (netpol) {
    for (const [regex, msg] of [
      [/kind:\s*NetworkPolicy/, "networkpolicy.yaml must define kind: NetworkPolicy"],
      [/-\s*Ingress/, "networkpolicy.yaml must enforce Ingress policyType"],
      [/-\s*Egress/, "networkpolicy.yaml must enforce Egress policyType"],
      [/port:\s*53\b/, "networkpolicy.yaml must allow CoreDNS port 53 egress"],
      [/port:\s*443\b/, "networkpolicy.yaml must allow HTTPS port 443 egress"],
      [/egressExceptCidrs/, "networkpolicy.yaml must exclude private/metadata CIDRs on HTTPS egress"],
      [
        /\{\{-?\s*if\s+\.Values\.networkPolicy\.egressExceptCidrs\s*-?\}\}\s*\r?\n\s*except:/,
        "networkpolicy.yaml must guard ipBlock except: with {{- if .Values.networkPolicy.egressExceptCidrs }}",
      ],
      [
        /\{\{-?\s*if\s+or\s+\.Values\.networkPolicy\.allowIngressController\.enabled\s+\.Values\.ingress\.enabled\s*-?\}\}/,
        "networkpolicy.yaml must allow Ingress controller traffic when either networkPolicy.allowIngressController.enabled or ingress.enabled is true",
      ],
      [
        /\.Values\.networkPolicy\.allowIngressController\.namespaceLabels/,
        "networkpolicy.yaml must support custom networkPolicy.allowIngressController.namespaceLabels for non-nginx controllers",
      ],
      [
        /\.Values\.networkPolicy\.allowIngressController\.podLabels/,
        "networkpolicy.yaml must support custom networkPolicy.allowIngressController.podLabels for non-nginx controllers",
      ],
      [/allowOtlpEgress/, "networkpolicy.yaml must support optional OTLP collector egress"],
    ]) {
      if (!regex.test(netpol)) errors.push(msg);
    }
  }

  const externalSecret = templatesMap["externalsecret.yaml"] ?? "";
  if (externalSecret) {
    for (const [regex, msg] of [
      [/kind:\s*ExternalSecret/, "externalsecret.yaml must define kind: ExternalSecret"],
      [/secretStoreRef:/, "externalsecret.yaml must configure secretStoreRef"],
      [/remoteRef:/, "externalsecret.yaml must map secrets via remoteRef"],
    ]) {
      if (!regex.test(externalSecret)) errors.push(msg);
    }
  }

  const helpers = templatesMap["_helpers.tpl"] ?? "";
  if (helpers && !helpers.includes(CANONICAL_UPSTREAM_MCP_URL)) {
    errors.push(`_helpers.tpl must enforce canonical upstream ${CANONICAL_UPSTREAM_MCP_URL}`);
  }

  return errors;
}

// ---------------------------------------------------------------------------
// 4. Terraform Module Validator
// ---------------------------------------------------------------------------

function hasBalancedHclBraces(hclText) {
  let depth = 0;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < hclText.length; i += 1) {
    const ch = hclText[i];
    const next = hclText[i + 1];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inDouble) {
      if (ch === "\\" && next !== undefined) {
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (ch === "#" || (ch === "/" && next === "/")) {
      inLineComment = true;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "{") depth += 1;
    if (ch === "}") {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0 && !inDouble && !inBlockComment;
}

function extractHclVariableBlock(hclText, varName) {
  const re = new RegExp(`^[ \\t]*variable\\s+"${varName}"\\s*\\{`, "m");
  const match = re.exec(hclText);
  if (!match) return null;
  const openBraceIdx = match.index + match[0].length - 1;
  let depth = 0;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = openBraceIdx; i < hclText.length; i += 1) {
    const ch = hclText[i];
    const next = hclText[i + 1];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inDouble) {
      if (ch === "\\" && next !== undefined) {
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (ch === "#" || (ch === "/" && next === "/")) {
      inLineComment = true;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "{") depth += 1;
    if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return hclText.slice(match.index, i + 1);
      }
    }
  }
  return null;
}

/**
 * Validates Terraform `.tf` files and `examples/production.tfvars.example`.
 * @param {Record<string, string>} tfFilesMap
 * @returns {string[]}
 */
export function validateTerraformFiles(tfFilesMap) {
  const errors = [];

  for (const rel of REQUIRED_TERRAFORM_FILES) {
    if (!(rel in tfFilesMap) || typeof tfFilesMap[rel] !== "string") {
      errors.push(`Missing required Terraform file: terraform/${rel}`);
      continue;
    }
    if (rel.endsWith(".tf") && !hasBalancedHclBraces(tfFilesMap[rel])) {
      errors.push(`Terraform file terraform/${rel} has unbalanced braces or unterminated string/comment`);
    }
  }

  const versions = tfFilesMap["versions.tf"] ?? "";
  if (versions) {
    if (!/required_version\s*=\s*">= 1\.6/.test(versions)) {
      errors.push("terraform/versions.tf must pin required_version >= 1.6");
    }
    if (!/source\s*=\s*"hashicorp\/kubernetes"/.test(versions)) {
      errors.push("terraform/versions.tf must pin hashicorp/kubernetes provider");
    }
    if (!/source\s*=\s*"hashicorp\/helm"/.test(versions)) {
      errors.push("terraform/versions.tf must pin hashicorp/helm provider");
    }
  }

  const variables = tfFilesMap["variables.tf"] ?? "";
  if (variables) {
    if (!variables.includes(CANONICAL_UPSTREAM_MCP_URL)) {
      errors.push(`terraform/variables.tf must pin ${CANONICAL_UPSTREAM_MCP_URL}`);
    }
    if (!/variable\s+"upstream_mcp_url"[\s\S]*?validation\s*\{/.test(variables)) {
      errors.push("terraform/variables.tf must define a validation block for upstream_mcp_url");
    }
    if (!/variable\s+"run_as_user"[\s\S]*?validation\s*\{/.test(variables)) {
      errors.push("terraform/variables.tf must define a validation block enforcing non-root run_as_user");
    }
    for (const nonSecretNameVar of [
      "existing_secret_name",
      "external_secret_remote_key",
      "ingress_tls_secret_name",
    ]) {
      const block = extractHclVariableBlock(variables, nonSecretNameVar);
      if (!block) {
        errors.push(`terraform/variables.tf missing variable "${nonSecretNameVar}"`);
        continue;
      }
      if (/^[ \t]*sensitive\s*=\s*true\b/m.test(block)) {
        errors.push(
          `terraform/variables.tf variable "${nonSecretNameVar}" must NOT set sensitive = true (non-secret resource name would mask entire helm_release values diff in terraform plan)`
        );
      }
      if (!/\bvalidation\s*\{/.test(block)) {
        errors.push(`terraform/variables.tf must define a validation block for ${nonSecretNameVar}`);
      }
      if (
        (nonSecretNameVar === "existing_secret_name" ||
          nonSecretNameVar === "external_secret_remote_key") &&
        !/!startswith\(\s*var\.[a-z_]+\s*,\s*"dos_sk_"\s*\)/.test(block)
      ) {
        errors.push(
          `terraform/variables.tf variable "${nonSecretNameVar}" must reject raw dos_sk_ API keys in validation`
        );
      }
    }

    const nsLabelsBlock = extractHclVariableBlock(variables, "ingress_controller_namespace_labels");
    if (!nsLabelsBlock) {
      errors.push('terraform/variables.tf missing variable "ingress_controller_namespace_labels"');
    } else {
      if (!/type\s*=\s*map\(string\)/.test(nsLabelsBlock)) {
        errors.push("terraform/variables.tf ingress_controller_namespace_labels must have type = map(string)");
      }
      if (!/"kubernetes\.io\/metadata\.name"\s*=\s*"ingress-nginx"/.test(nsLabelsBlock)) {
        errors.push(
          'terraform/variables.tf ingress_controller_namespace_labels must default to { "kubernetes.io/metadata.name" = "ingress-nginx" }'
        );
      }
      if (!/\bvalidation\s*\{/.test(nsLabelsBlock)) {
        errors.push("terraform/variables.tf must define a validation block for ingress_controller_namespace_labels");
      }
    }

    const podLabelsBlock = extractHclVariableBlock(variables, "ingress_controller_pod_labels");
    if (!podLabelsBlock) {
      errors.push('terraform/variables.tf missing variable "ingress_controller_pod_labels"');
    } else {
      if (!/type\s*=\s*map\(string\)/.test(podLabelsBlock)) {
        errors.push("terraform/variables.tf ingress_controller_pod_labels must have type = map(string)");
      }
      if (!/"app\.kubernetes\.io\/name"\s*=\s*"ingress-nginx"/.test(podLabelsBlock)) {
        errors.push(
          'terraform/variables.tf ingress_controller_pod_labels must default to { "app.kubernetes.io/name" = "ingress-nginx" }'
        );
      }
      if (!/\bvalidation\s*\{/.test(podLabelsBlock)) {
        errors.push("terraform/variables.tf must define a validation block for ingress_controller_pod_labels");
      }
    }

    if (/variable\s+"dos_api_key"/i.test(variables)) {
      errors.push("terraform/variables.tf must NOT accept raw dos_api_key (avoid storing API keys in Terraform state)");
    }
  }

  const mainTf = tfFilesMap["main.tf"] ?? "";
  if (mainTf) {
    for (const [regex, msg] of [
      [/resource\s+"kubernetes_namespace_v1"\s+"gateway"/, 'terraform/main.tf must define kubernetes_namespace_v1 "gateway"'],
      [/"pod-security\.kubernetes\.io\/enforce"\s*=\s*"restricted"/, 'terraform/main.tf must set pod-security.kubernetes.io/enforce = "restricted"'],
      [/"pod-security\.kubernetes\.io\/audit"\s*=\s*"restricted"/, 'terraform/main.tf must set pod-security.kubernetes.io/audit = "restricted"'],
      [/"pod-security\.kubernetes\.io\/warn"\s*=\s*"restricted"/, 'terraform/main.tf must set pod-security.kubernetes.io/warn = "restricted"'],
      [/resource\s+"helm_release"\s+"gateway"/, 'terraform/main.tf must define helm_release "gateway"'],
      [/runAsNonRoot\s*=\s*true/, "terraform/main.tf helm_values must enforce runAsNonRoot = true"],
      [/allowPrivilegeEscalation\s*=\s*false/, "terraform/main.tf helm_values must enforce allowPrivilegeEscalation = false"],
      [/readOnlyRootFilesystem\s*=\s*true/, "terraform/main.tf helm_values must enforce readOnlyRootFilesystem = true"],
      [/atomic\s*=\s*true/, "terraform/main.tf helm_release must set atomic = true"],
    ]) {
      if (!regex.test(mainTf)) errors.push(msg);
    }

    const allowIngressMatch = mainTf.match(/allowIngressController\s*=\s*\{([^}]*)\}/);
    if (!allowIngressMatch) {
      errors.push("terraform/main.tf helm_values.networkPolicy must configure allowIngressController");
    } else {
      const body = allowIngressMatch[1];
      if (!/enabled\s*=\s*var\.enable_ingress/.test(body)) {
        errors.push("terraform/main.tf allowIngressController must set enabled = var.enable_ingress");
      }
      if (!/namespaceLabels\s*=\s*var\.ingress_controller_namespace_labels/.test(body)) {
        errors.push(
          "terraform/main.tf allowIngressController must forward namespaceLabels = var.ingress_controller_namespace_labels"
        );
      }
      if (!/podLabels\s*=\s*var\.ingress_controller_pod_labels/.test(body)) {
        errors.push(
          "terraform/main.tf allowIngressController must forward podLabels = var.ingress_controller_pod_labels"
        );
      }
    }
  }

  const outputs = tfFilesMap["outputs.tf"] ?? "";
  if (outputs) {
    for (const outputName of ["cluster_mcp_endpoint", "healthz_path", "readyz_path", "pod_security_standard"]) {
      if (!new RegExp(`output\\s+"${outputName}"`).test(outputs)) {
        errors.push(`terraform/outputs.tf missing output "${outputName}"`);
      }
    }
  }

  const tfvars = tfFilesMap["examples/production.tfvars.example"] ?? "";
  if (tfvars) {
    if (!tfvars.includes(CANONICAL_UPSTREAM_MCP_URL)) {
      errors.push(`terraform/examples/production.tfvars.example must set ${CANONICAL_UPSTREAM_MCP_URL}`);
    }
    if (!/run_as_user\s*=\s*10001/.test(tfvars)) {
      errors.push("terraform/examples/production.tfvars.example must set non-root run_as_user = 10001");
    }
  }

  return errors;
}

// ---------------------------------------------------------------------------
// 5. Security & Closed-Core Hygiene Scanner
// ---------------------------------------------------------------------------

/**
 * Scans all blueprint files for leaked secrets, retired hosts, `tenant_org_id`,
 * and Closed-Core backend/infrastructure references.
 * @param {Record<string, string>} filesMap
 * @returns {string[]}
 */
export function scanSecurityHygiene(filesMap) {
  const errors = [];
  for (const [relPath, text] of Object.entries(filesMap)) {
    if (HARDCODED_SECRET_RE.test(text)) {
      errors.push(`Hardcoded dos_sk_ API key detected in ${relPath}`);
    }
    if (PEM_KEY_RE.test(text)) {
      errors.push(`Embedded private key detected in ${relPath}`);
    }
    if (RETIRED_HOST_RE.test(text)) {
      errors.push(`Retired host detected in ${relPath}`);
    }
    if (TENANT_ORG_ID_RE.test(text)) {
      errors.push(`Forbidden server-bound tenant_org_id reference detected in ${relPath}`);
    }
    if (CLOSED_CORE_INFRA_RE.test(text)) {
      errors.push(`Closed-Core infrastructure boundary violation detected in ${relPath}`);
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------
// 6. Full Blueprint Runner
// ---------------------------------------------------------------------------

function collectAllFiles(dir, rootDir, out = {}) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".terraform") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectAllFiles(full, rootDir, out);
    } else {
      const rel = relative(rootDir, full).replace(/\\/g, "/");
      out[rel] = readFileSync(full, "utf8");
    }
  }
  return out;
}

/**
 * Runs complete static validation across the Helm chart, Terraform module, and hygiene rules.
 * @param {string} [blueprintRoot]
 * @returns {{ ok: boolean, errors: string[], summary: Record<string, number> }}
 */
export function validateBlueprint(
  blueprintRoot = resolve(fileURLToPath(new URL("..", import.meta.url)))
) {
  const errors = [];
  const chartDir = join(blueprintRoot, "charts", "dos-law-mcp-gateway");
  const tfDir = join(blueprintRoot, "terraform");

  if (!existsSync(chartDir)) {
    errors.push(`Missing Helm chart directory: ${chartDir}`);
  }
  if (!existsSync(tfDir)) {
    errors.push(`Missing Terraform directory: ${tfDir}`);
  }
  if (errors.length > 0) {
    return { ok: false, errors, summary: { filesScanned: 0, templatesChecked: 0, terraformChecked: 0 } };
  }

  const chartYamlPath = join(chartDir, "Chart.yaml");
  const valuesYamlPath = join(chartDir, "values.yaml");
  const valuesSchemaPath = join(chartDir, "values.schema.json");

  if (!existsSync(chartYamlPath)) {
    errors.push("Missing charts/dos-law-mcp-gateway/Chart.yaml");
  } else {
    errors.push(...validateChartManifest(readFileSync(chartYamlPath, "utf8")));
  }

  if (!existsSync(valuesYamlPath)) {
    errors.push("Missing charts/dos-law-mcp-gateway/values.yaml");
  }
  if (!existsSync(valuesSchemaPath)) {
    errors.push("Missing charts/dos-law-mcp-gateway/values.schema.json");
  }
  if (existsSync(valuesYamlPath) && existsSync(valuesSchemaPath)) {
    let schemaJson = null;
    try {
      schemaJson = JSON.parse(readFileSync(valuesSchemaPath, "utf8"));
    } catch (err) {
      errors.push(`values.schema.json invalid JSON: ${err.message}`);
    }
    if (schemaJson) {
      errors.push(...validateValuesAgainstSchema(readFileSync(valuesYamlPath, "utf8"), schemaJson));
    }
  }

  const templatesDir = join(chartDir, "templates");
  const templatesMap = {};
  if (!existsSync(templatesDir)) {
    errors.push("Missing charts/dos-law-mcp-gateway/templates directory");
  } else {
    for (const entry of readdirSync(templatesDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const full = join(templatesDir, entry.name);
      templatesMap[entry.name] = readFileSync(full, "utf8");
    }
    errors.push(...validateHelmTemplates(templatesMap));
  }

  const tfFilesMap = {};
  for (const rel of REQUIRED_TERRAFORM_FILES) {
    const full = join(tfDir, rel);
    if (existsSync(full)) {
      tfFilesMap[rel] = readFileSync(full, "utf8");
    }
  }
  errors.push(...validateTerraformFiles(tfFilesMap));

  // Scan all blueprint files except test files (which intentionally construct synthetic negative strings in code)
  const allFiles = collectAllFiles(blueprintRoot, blueprintRoot);
  const prodFiles = {};
  for (const [rel, text] of Object.entries(allFiles)) {
    if (rel.startsWith("test/") || rel === "src/validate-infra.mjs") continue;
    prodFiles[rel] = text;
  }
  errors.push(...scanSecurityHygiene(prodFiles));

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      filesScanned: Object.keys(prodFiles).length,
      templatesChecked: Object.keys(templatesMap).length,
      terraformChecked: Object.keys(tfFilesMap).length,
    },
  };
}

function main() {
  const result = validateBlueprint();
  if (!result.ok) {
    process.stderr.write(
      `Enterprise MCP Gateway Helm/Terraform validation FAILED (${result.errors.length} error${result.errors.length === 1 ? "" : "s"}):\n`
    );
    for (const err of result.errors) {
      process.stderr.write(`  - ${err}\n`);
    }
    process.exit(1);
  }
  process.stdout.write(
    `OK: Helm Chart (${result.summary.templatesChecked} templates) & Terraform Module (${result.summary.terraformChecked} files) passed all security, schema, and hygiene checks (${result.summary.filesScanned} files scanned, v${BLUEPRINT_VERSION}).\n`
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main();
}
