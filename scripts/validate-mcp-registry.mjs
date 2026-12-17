#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

export const EXPECTED_SCHEMA_URL =
  "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json";
export const EXPECTED_SERVER_NAME = "ai.dos/law";
export const GITHUB_OIDC_SERVER_NAME = "io.github.DOS/luat";
export const EXPECTED_REPOSITORY_URL = "https://github.com/DOS/Luat";
export const EXPECTED_REPOSITORY_SOURCE = "github";
export const EXPECTED_REPOSITORY_ID = "1490171432";
export const EXPECTED_REMOTE_URL = "https://api.dos.ai/mcp/law";
export const EXPECTED_PACKAGE_IDENTIFIER = "@dos.ai/law";
export const EXPECTED_NPM_REGISTRY_BASE_URL = "https://registry.npmjs.org";
export const EXPECTED_PROTOCOL_VERSION = "2025-03-26";

export const MAX_SERVER_JSON_BYTES = 128 * 1024;
export const MAX_NESTED_STRING_BYTES = 4 * 1024;
export const MAX_PUBLISHER_META_BYTES = 4 * 1024;

export const EXIT_CODES = Object.freeze({
  OK: 0,
  VALIDATION_FAILED: 1,
  USAGE_OR_IO_ERROR: 2,
});

const SERVER_NAME_RE =
  /^[a-zA-Z0-9][a-zA-Z0-9.-]*[a-zA-Z0-9]\/[a-zA-Z0-9][a-zA-Z0-9._-]*[a-zA-Z0-9]$/;
const SEMVER_RE =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;
const INVALID_WEBSITE_CHARS_RE = /["'<>\t\n\r ]/;

const COMPARATOR_RANGE_RE =
  /^\s*(?:\^|~|>=|<=|>|<|=)\s*v?\d+(?:\.\d+){0,3}(?:-[0-9A-Za-z.-]+)?\s*$/;
const HYPHEN_RANGE_RE =
  /^\s*v?\d+(?:\.\d+){0,3}(?:-[0-9A-Za-z.-]+)?\s-\s*v?\d+(?:\.\d+){0,3}(?:-[0-9A-Za-z.-]+)?\s*$/;
const OR_RANGE_RE =
  /^\s*(?:v?\d+(?:\.\d+){0,3}(?:-[0-9A-Za-z.-]+)?\s*)(?:\|\|\s*v?\d+(?:\.\d+){0,3}(?:-[0-9A-Za-z.-]+)?\s*)+$/;
const DOTTED_WILDCARD_RE =
  /^\s*(?:v?\d+|x|X|\*)(?:\.(?:\d+|x|X|\*)){1,2}(?:-[0-9A-Za-z.-]+)?\s*$/;

const SECRET_PATTERNS = [
  {
    regex: /dos_sk_(?!\.\.\.)[A-Za-z0-9_-]{8,}/,
    label: "real dos_sk_ API key",
  },
  {
    regex: /Bearer\s+(?!\{)(?!dos_sk_\.\.\.)(?!<)(?=[^\s"']*[0-9_=+/])[A-Za-z0-9_.+/=-]{16,}/i,
    label: "hardcoded Bearer token",
  },
  {
    regex: /gh[pousr]_[A-Za-z0-9_]{20,}/,
    label: "GitHub token",
  },
  {
    regex: /github_pat_[A-Za-z0-9_]{20,}/,
    label: "GitHub fine-grained PAT",
  },
  {
    regex: /-----BEGIN\s+[A-Z0-9 ]*PRIVATE KEY-----/,
    label: "PEM private key material",
  },
];

/**
 * Redacts potential secrets from diagnostic strings so validation output and
 * CI logs never echo leaked credentials.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function redactSecrets(value) {
  return String(value ?? "")
    .replace(/dos_sk_(?!\.\.\.)[A-Za-z0-9_-]{8,}/g, "dos_sk_[REDACTED]")
    .replace(
      /Bearer\s+(?!\{)(?!dos_sk_\.\.\.)(?!<)(?=[^\s"']*[0-9_=+/])[A-Za-z0-9_.+/=-]{16,}/gi,
      "Bearer [REDACTED]"
    )
    .replace(/gh[pousr]_[A-Za-z0-9_]{20,}/g, "[REDACTED_GH_TOKEN]")
    .replace(/github_pat_[A-Za-z0-9_]{20,}/g, "[REDACTED_GH_PAT]")
    .replace(
      /-----BEGIN\s+[A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END\s+[A-Z0-9 ]*PRIVATE KEY-----|$)/g,
      "[REDACTED_PRIVATE_KEY]"
    );
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function utf8Bytes(value) {
  return Buffer.byteLength(value, "utf8");
}

function stripTomlComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && line[i - 1] !== "\\") {
      inDouble = !inDouble;
    } else if (ch === "#" && !inSingle && !inDouble) {
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * Extracts `[project].version` from a `pyproject.toml` string without external dependencies.
 *
 * @param {string} tomlText
 * @returns {string}
 */
export function parsePyprojectProjectVersion(tomlText) {
  const lines = String(tomlText).split(/\r?\n/);
  let currentSection = "";

  for (let i = 0; i < lines.length; i++) {
    const line = stripTomlComment(lines[i]).trim();
    if (!line) continue;

    const arrayTableMatch = line.match(/^\[\[([^\]]+)\]\]$/);
    if (arrayTableMatch) {
      currentSection = arrayTableMatch[1].trim();
      continue;
    }

    const tableMatch = line.match(/^\[([^\]]+)\]$/);
    if (tableMatch) {
      currentSection = tableMatch[1].trim();
      continue;
    }

    if (currentSection !== "project") continue;

    const kvMatch = line.match(/^version\s*=\s*(.+)$/);
    if (!kvMatch) continue;

    const rawVal = kvMatch[1].trim();
    if (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) {
      return JSON.parse(rawVal);
    }
    if (rawVal.startsWith("'") && rawVal.endsWith("'") && rawVal.length >= 2) {
      return rawVal.slice(1, -1);
    }
    throw new Error(
      `Invalid [project].version syntax in sdks/python/pyproject.toml at line ${i + 1}`
    );
  }

  throw new Error(
    "Missing [project].version in sdks/python/pyproject.toml"
  );
}

/**
 * Detects reserved `"latest"` and semver range/wildcard patterns disallowed by the Official MCP Registry.
 *
 * @param {unknown} version
 * @returns {boolean}
 */
export function looksLikeVersionRange(version) {
  if (typeof version !== "string") return false;
  const trimmed = version.trim();
  if (!trimmed) return false;
  if (trimmed === "latest") return true;
  if (COMPARATOR_RANGE_RE.test(trimmed)) return true;
  if (HYPHEN_RANGE_RE.test(trimmed)) return true;
  if (OR_RANGE_RE.test(trimmed)) return true;
  if (DOTTED_WILDCARD_RE.test(trimmed)) {
    return (
      trimmed.includes("x") ||
      trimmed.includes("X") ||
      trimmed.includes("*")
    );
  }
  return false;
}

function validateSpecificVersion(value, pathLabel, errors) {
  if (typeof value !== "string" || value.trim().length === 0) {
    errors.push(`${pathLabel}: must be a non-empty version string`);
    return;
  }
  if (utf8Bytes(value) > 255) {
    errors.push(`${pathLabel}: exceeds 255 character limit`);
  }
  if (value === "." || value === "..") {
    errors.push(`${pathLabel}: cannot be '.' or '..'`);
  }
  if (value === "latest") {
    errors.push(`${pathLabel}: reserved version 'latest' is disallowed`);
    return;
  }
  if (looksLikeVersionRange(value)) {
    errors.push(`${pathLabel}: version range '${redactSecrets(value)}' is disallowed`);
    return;
  }
  if (!SEMVER_RE.test(value)) {
    errors.push(
      `${pathLabel}: expected specific SemVer version (got '${redactSecrets(value)}')`
    );
  }
}

function validateHttpsUrl(rawUrl, pathLabel, errors, { allowTemplates = false } = {}) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    errors.push(`${pathLabel}: must be a non-empty HTTPS URL`);
    return null;
  }
  if (utf8Bytes(rawUrl) > MAX_NESTED_STRING_BYTES) {
    errors.push(
      `${pathLabel}: exceeds ${MAX_NESTED_STRING_BYTES}-byte UTF-8 limit`
    );
  }
  if (INVALID_WEBSITE_CHARS_RE.test(rawUrl)) {
    errors.push(`${pathLabel}: contains invalid whitespace or delimiter characters`);
    return null;
  }

  const normalizedForParse = allowTemplates
    ? rawUrl
        .replace(/:\{[A-Za-z0-9_.-]+\}/g, ":8080")
        .replace(/\{[A-Za-z0-9_.-]+\}/g, "placeholder")
    : rawUrl;

  let parsed;
  try {
    parsed = new URL(normalizedForParse);
  } catch {
    errors.push(`${pathLabel}: invalid URL '${redactSecrets(rawUrl)}'`);
    return null;
  }

  if (parsed.protocol !== "https:") {
    errors.push(`${pathLabel}: must use https scheme (got '${parsed.protocol}')`);
  }
  if (!parsed.hostname) {
    errors.push(`${pathLabel}: URL must include a hostname`);
  }
  if (parsed.username || parsed.password) {
    errors.push(`${pathLabel}: URL must not embed credentials`);
  }
  return parsed;
}

function validateNestedStringLimit(value, pathLabel, errors) {
  if (typeof value === "string" && utf8Bytes(value) > MAX_NESTED_STRING_BYTES) {
    errors.push(
      `${pathLabel}: string is ${utf8Bytes(value)} bytes (limit ${MAX_NESTED_STRING_BYTES})`
    );
  }
}

function validateInputFields(input, pathLabel, errors) {
  if (!isPlainObject(input)) {
    errors.push(`${pathLabel}: expected an object`);
    return;
  }
  for (const field of ["description", "format", "value", "default", "placeholder"]) {
    if (input[field] !== undefined) {
      if (typeof input[field] !== "string") {
        errors.push(`${pathLabel}.${field}: expected string`);
      } else {
        validateNestedStringLimit(input[field], `${pathLabel}.${field}`, errors);
      }
    }
  }
  for (const boolField of ["isRequired", "isSecret"]) {
    if (input[boolField] !== undefined && typeof input[boolField] !== "boolean") {
      errors.push(
        `${pathLabel}.${boolField}: expected boolean (got ${typeof input[boolField]})`
      );
    }
  }
  if (
    input.format !== undefined &&
    !["string", "number", "boolean", "filepath"].includes(input.format)
  ) {
    errors.push(
      `${pathLabel}.format: unsupported format '${redactSecrets(String(input.format))}'`
    );
  }
  if (input.choices !== undefined) {
    if (!Array.isArray(input.choices)) {
      errors.push(`${pathLabel}.choices: expected array of strings`);
    } else {
      input.choices.forEach((choice, idx) => {
        if (typeof choice !== "string") {
          errors.push(`${pathLabel}.choices[${idx}]: expected string`);
        } else {
          validateNestedStringLimit(
            choice,
            `${pathLabel}.choices[${idx}]`,
            errors
          );
        }
      });
    }
  }
  if (input.variables !== undefined) {
    if (!isPlainObject(input.variables)) {
      errors.push(`${pathLabel}.variables: expected object`);
    } else {
      for (const [varName, varDef] of Object.entries(input.variables)) {
        validateNestedStringLimit(
          varName,
          `${pathLabel}.variables key`,
          errors
        );
        validateInputFields(
          varDef,
          `${pathLabel}.variables.${varName}`,
          errors
        );
      }
    }
  }
}

function validateKeyValueList(items, pathLabel, errors) {
  if (items === undefined) return;
  if (!Array.isArray(items)) {
    errors.push(`${pathLabel}: expected array`);
    return;
  }
  items.forEach((item, idx) => {
    const itemPath = `${pathLabel}[${idx}]`;
    if (!isPlainObject(item)) {
      errors.push(`${itemPath}: expected object`);
      return;
    }
    if (typeof item.name !== "string" || item.name.length === 0) {
      errors.push(`${itemPath}.name: missing required header/variable name`);
    } else {
      validateNestedStringLimit(item.name, `${itemPath}.name`, errors);
    }
    validateInputFields(item, itemPath, errors);
  });
}

function validateArgumentsList(items, pathLabel, errors) {
  if (items === undefined) return;
  if (!Array.isArray(items)) {
    errors.push(`${pathLabel}: expected array`);
    return;
  }
  items.forEach((arg, idx) => {
    const argPath = `${pathLabel}[${idx}]`;
    if (!isPlainObject(arg)) {
      errors.push(`${argPath}: expected object`);
      return;
    }
    if (arg.isRepeated !== undefined && typeof arg.isRepeated !== "boolean") {
      errors.push(
        `${argPath}.isRepeated: expected boolean (got ${typeof arg.isRepeated})`
      );
    }
    if (arg.type === "positional") {
      const hasValue = typeof arg.value === "string";
      const hasHint =
        typeof arg.valueHint === "string" && arg.valueHint.length > 0;
      if (!hasValue && !hasHint) {
        errors.push(
          `${argPath}: positional argument must define 'value' or 'valueHint'`
        );
      }
      if (arg.valueHint !== undefined) {
        validateNestedStringLimit(arg.valueHint, `${argPath}.valueHint`, errors);
      }
    } else if (arg.type === "named") {
      if (typeof arg.name !== "string" || arg.name.length === 0) {
        errors.push(`${argPath}.name: named argument requires 'name'`);
      } else {
        validateNestedStringLimit(arg.name, `${argPath}.name`, errors);
        if (/[<> $]/.test(arg.name)) {
          errors.push(
            `${argPath}.name: invalid characters in named argument '${redactSecrets(arg.name)}'`
          );
        }
        if (typeof arg.value === "string" && arg.value.startsWith(arg.name)) {
          errors.push(
            `${argPath}.value: value must not start with argument name '${arg.name}'`
          );
        }
        if (typeof arg.default === "string" && arg.default.startsWith(arg.name)) {
          errors.push(
            `${argPath}.default: default must not start with argument name '${arg.name}'`
          );
        }
      }
    } else {
      errors.push(
        `${argPath}.type: expected 'positional' or 'named' (got ${JSON.stringify(arg.type)})`
      );
    }
    validateInputFields(arg, argPath, errors);
  });
}

function validateSecretsAndHygiene(rawServerText, server, errors) {
  const decodedText = JSON.stringify(server);
  for (const { regex, label } of SECRET_PATTERNS) {
    if (regex.test(rawServerText) || regex.test(decodedText)) {
      errors.push(`Secret hygiene violation in server.json: contains ${label}`);
    }
  }

  if (RETIRED_HOST_RE.test(rawServerText) || RETIRED_HOST_RE.test(decodedText)) {
    errors.push(
      "Retired endpoint violation in server.json: found retired host 'law.dos.ai' (must use 'api.dos.ai/mcp/law' and 'luat.app/api-mcp')"
    );
  }

  if (Array.isArray(server.remotes)) {
    server.remotes.forEach((remote, rIdx) => {
      if (!Array.isArray(remote?.headers)) return;
      remote.headers.forEach((header, hIdx) => {
        if (!isPlainObject(header)) return;
        const headerName = String(header.name ?? "").toLowerCase();
        if (headerName !== "authorization") return;

        const val = typeof header.value === "string" ? header.value : "";
        const bearerTemplateMatch = val.match(/^Bearer\s+\{([A-Za-z0-9_.-]+)\}$/);
        if (!bearerTemplateMatch) {
          errors.push(
            `remotes[${rIdx}].headers[${hIdx}]: Authorization header value must use 'Bearer {<var>}' template (no literal credentials)`
          );
        }
        if (header.isRequired !== true) {
          errors.push(
            `remotes[${rIdx}].headers[${hIdx}]: Authorization header must set isRequired: true`
          );
        }
        if (header.isSecret !== true) {
          errors.push(
            `remotes[${rIdx}].headers[${hIdx}]: Authorization header must set isSecret: true`
          );
        }
        if (header.default !== undefined && header.default !== "") {
          errors.push(
            `remotes[${rIdx}].headers[${hIdx}]: Authorization header must not set a default credential`
          );
        }

        if (bearerTemplateMatch) {
          const varName = bearerTemplateMatch[1];
          const varDef = isPlainObject(header.variables)
            ? header.variables[varName]
            : undefined;
          if (!isPlainObject(varDef)) {
            errors.push(
              `remotes[${rIdx}].headers[${hIdx}].variables: missing variable definition '${varName}' referenced by Authorization header`
            );
          } else {
            if (varDef.isRequired !== true) {
              errors.push(
                `remotes[${rIdx}].headers[${hIdx}].variables.${varName}: must set isRequired: true`
              );
            }
            if (varDef.isSecret !== true) {
              errors.push(
                `remotes[${rIdx}].headers[${hIdx}].variables.${varName}: must set isSecret: true`
              );
            }
            if (
              (varDef.value !== undefined && varDef.value !== "") ||
              (varDef.default !== undefined && varDef.default !== "")
            ) {
              errors.push(
                `remotes[${rIdx}].headers[${hIdx}].variables.${varName}: secret variable must not embed literal value or default`
              );
            }
          }
        }
      });
    });
  }
}

function validateSchemaAndContract(
  server,
  rawServerText,
  errors,
  warnings,
  { allowGitHubNamespace = false } = {}
) {
  if (!isPlainObject(server)) {
    errors.push("server.json: root value must be a JSON object");
    return;
  }

  const compactBytes = utf8Bytes(JSON.stringify(server));
  if (compactBytes > MAX_SERVER_JSON_BYTES) {
    errors.push(
      `server.json: serialized payload is ${compactBytes} bytes (limit ${MAX_SERVER_JSON_BYTES})`
    );
  }

  // $schema
  if (server.$schema !== EXPECTED_SCHEMA_URL) {
    errors.push(
      `server.json.$schema: expected '${EXPECTED_SCHEMA_URL}', got ${redactSecrets(JSON.stringify(server.$schema))}`
    );
  }

  // name (reverse-DNS + ai.dos/law, or io.github.DOS/luat when explicitly opted in)
  const allowedNames = allowGitHubNamespace
    ? [EXPECTED_SERVER_NAME, GITHUB_OIDC_SERVER_NAME]
    : [EXPECTED_SERVER_NAME];
  if (
    typeof server.name !== "string" ||
    server.name.length < 3 ||
    server.name.length > 200
  ) {
    errors.push(
      "server.json.name: must be a string between 3 and 200 characters"
    );
  } else {
    const slashCount = (server.name.match(/\//g) ?? []).length;
    const [namespace] = server.name.split("/");
    if (
      slashCount !== 1 ||
      !SERVER_NAME_RE.test(server.name) ||
      !namespace.includes(".")
    ) {
      errors.push(
        `server.json.name: '${redactSecrets(server.name)}' must be valid reverse-DNS format '<reverse-dns>/<server-name>'`
      );
    }
    if (!allowedNames.includes(server.name)) {
      errors.push(
        `server.json.name: expected ${allowedNames.map((n) => `'${n}'`).join(" or ")}, got '${redactSecrets(server.name)}'`
      );
    }
  }

  // title
  if (server.title !== undefined) {
    if (
      typeof server.title !== "string" ||
      server.title.trim().length === 0 ||
      server.title.length > 100
    ) {
      errors.push(
        "server.json.title: must be a non-empty string up to 100 characters"
      );
    }
  }

  // description
  if (
    typeof server.description !== "string" ||
    server.description.trim().length === 0 ||
    server.description.length > 100
  ) {
    errors.push(
      `server.json.description: must be a non-empty string up to 100 characters (got ${typeof server.description === "string" ? server.description.length : typeof server.description})`
    );
  }

  // version
  validateSpecificVersion(server.version, "server.json.version", errors);

  // websiteUrl
  if (server.websiteUrl !== undefined) {
    validateHttpsUrl(server.websiteUrl, "server.json.websiteUrl", errors);
  }

  // repository
  if (!isPlainObject(server.repository)) {
    errors.push(
      "server.json.repository: missing required repository metadata object"
    );
  } else {
    if (server.repository.url !== EXPECTED_REPOSITORY_URL) {
      errors.push(
        `server.json.repository.url: expected '${EXPECTED_REPOSITORY_URL}', got ${redactSecrets(JSON.stringify(server.repository.url))}`
      );
    }
    if (server.repository.source !== EXPECTED_REPOSITORY_SOURCE) {
      errors.push(
        `server.json.repository.source: expected '${EXPECTED_REPOSITORY_SOURCE}', got ${redactSecrets(JSON.stringify(server.repository.source))}`
      );
    }
    if (server.repository.id !== EXPECTED_REPOSITORY_ID) {
      errors.push(
        `server.json.repository.id: expected '${EXPECTED_REPOSITORY_ID}', got ${redactSecrets(JSON.stringify(server.repository.id))}`
      );
    }
  }

  // remotes
  if (!Array.isArray(server.remotes) || server.remotes.length === 0) {
    errors.push(
      "server.json.remotes: must define at least one remote transport"
    );
  } else {
    server.remotes.forEach((remote, idx) => {
      const pathLabel = `server.json.remotes[${idx}]`;
      if (!isPlainObject(remote)) {
        errors.push(`${pathLabel}: expected object`);
        return;
      }
      if (!["streamable-http", "sse"].includes(remote.type)) {
        errors.push(
          `${pathLabel}.type: unsupported remote transport type ${JSON.stringify(remote.type)}`
        );
      }
      validateHttpsUrl(remote.url, `${pathLabel}.url`, errors, {
        allowTemplates: true,
      });
      validateKeyValueList(remote.headers, `${pathLabel}.headers`, errors);
      if (remote.variables !== undefined) {
        if (!isPlainObject(remote.variables)) {
          errors.push(`${pathLabel}.variables: expected object`);
        } else {
          for (const [varName, varDef] of Object.entries(remote.variables)) {
            validateNestedStringLimit(
              varName,
              `${pathLabel}.variables key`,
              errors
            );
            validateInputFields(
              varDef,
              `${pathLabel}.variables.${varName}`,
              errors
            );
          }
        }
      }
    });

    const primaryRemote = server.remotes[0];
    if (isPlainObject(primaryRemote)) {
      if (primaryRemote.type !== "streamable-http") {
        errors.push(
          `server.json.remotes[0].type: expected 'streamable-http', got ${JSON.stringify(primaryRemote.type)}`
        );
      }
      if (primaryRemote.url !== EXPECTED_REMOTE_URL) {
        errors.push(
          `server.json.remotes[0].url: expected '${EXPECTED_REMOTE_URL}', got ${redactSecrets(JSON.stringify(primaryRemote.url))}`
        );
      }

      const headers = Array.isArray(primaryRemote.headers)
        ? primaryRemote.headers
        : [];
      const authHeader = headers.find(
        (h) =>
          isPlainObject(h) &&
          String(h.name ?? "").toLowerCase() === "authorization"
      );
      if (!authHeader) {
        errors.push(
          "server.json.remotes[0].headers: missing Authorization header descriptor"
        );
      }

      const protocolHeader = headers.find(
        (h) =>
          isPlainObject(h) &&
          String(h.name ?? "").toLowerCase() === "mcp-protocol-version"
      );
      if (!protocolHeader) {
        errors.push(
          "server.json.remotes[0].headers: missing MCP-Protocol-Version header"
        );
      } else if (protocolHeader.value !== EXPECTED_PROTOCOL_VERSION) {
        errors.push(
          `server.json.remotes[0].headers['MCP-Protocol-Version'].value: expected '${EXPECTED_PROTOCOL_VERSION}', got ${redactSecrets(JSON.stringify(protocolHeader.value))}`
        );
      }
    }
  }

  // packages
  if (!Array.isArray(server.packages) || server.packages.length === 0) {
    errors.push("server.json.packages: must define at least one package");
  } else {
    server.packages.forEach((pkg, idx) => {
      const pathLabel = `server.json.packages[${idx}]`;
      if (!isPlainObject(pkg)) {
        errors.push(`${pathLabel}: expected object`);
        return;
      }
      for (const field of [
        "registryType",
        "registryBaseUrl",
        "identifier",
        "version",
        "fileSha256",
        "runtimeHint",
      ]) {
        validateNestedStringLimit(pkg[field], `${pathLabel}.${field}`, errors);
      }
      if (
        typeof pkg.registryType !== "string" ||
        pkg.registryType.length === 0
      ) {
        errors.push(`${pathLabel}.registryType: required non-empty string`);
      }
      if (typeof pkg.identifier !== "string" || pkg.identifier.length === 0) {
        errors.push(`${pathLabel}.identifier: required non-empty string`);
      } else {
        if (/\s/.test(pkg.identifier)) {
          errors.push(`${pathLabel}.identifier: cannot contain spaces`);
        }
        if (pkg.identifier === "." || pkg.identifier === "..") {
          errors.push(`${pathLabel}.identifier: cannot be '.' or '..'`);
        }
      }
      if (
        pkg.registryType === "npm" &&
        pkg.registryBaseUrl !== undefined &&
        pkg.registryBaseUrl !== EXPECTED_NPM_REGISTRY_BASE_URL
      ) {
        errors.push(
          `${pathLabel}.registryBaseUrl: expected '${EXPECTED_NPM_REGISTRY_BASE_URL}', got ${redactSecrets(JSON.stringify(pkg.registryBaseUrl))}`
        );
      }
      if (pkg.registryType === "npm" && pkg.fileSha256 !== undefined) {
        errors.push(
          `${pathLabel}.fileSha256: not permitted on npm packages by Official MCP Registry`
        );
      } else if (
        pkg.fileSha256 !== undefined &&
        (typeof pkg.fileSha256 !== "string" ||
          !SHA256_HEX_RE.test(pkg.fileSha256))
      ) {
        errors.push(
          `${pathLabel}.fileSha256: expected 64-character lowercase SHA-256 hex digest`
        );
      }
      validateSpecificVersion(pkg.version, `${pathLabel}.version`, errors);
      if (!isPlainObject(pkg.transport)) {
        errors.push(`${pathLabel}.transport: required object`);
      } else if (
        !["stdio", "streamable-http", "sse"].includes(pkg.transport.type)
      ) {
        errors.push(
          `${pathLabel}.transport.type: unsupported transport type ${JSON.stringify(pkg.transport.type)}`
        );
      } else if (pkg.transport.type === "stdio" && pkg.transport.url) {
        errors.push(
          `${pathLabel}.transport.url: must be empty/omitted for stdio transport`
        );
      } else if (pkg.transport.type !== "stdio") {
        validateHttpsUrl(
          pkg.transport.url,
          `${pathLabel}.transport.url`,
          errors,
          {
            allowTemplates: true,
          }
        );
      }
      validateArgumentsList(
        pkg.runtimeArguments,
        `${pathLabel}.runtimeArguments`,
        errors
      );
      validateArgumentsList(
        pkg.packageArguments,
        `${pathLabel}.packageArguments`,
        errors
      );
      validateKeyValueList(
        pkg.environmentVariables,
        `${pathLabel}.environmentVariables`,
        errors
      );
    });

    const primaryPkg = server.packages[0];
    if (isPlainObject(primaryPkg)) {
      if (primaryPkg.registryType !== "npm") {
        errors.push(
          `server.json.packages[0].registryType: expected 'npm', got ${JSON.stringify(primaryPkg.registryType)}`
        );
      }
      if (primaryPkg.registryBaseUrl !== EXPECTED_NPM_REGISTRY_BASE_URL) {
        errors.push(
          `server.json.packages[0].registryBaseUrl: expected '${EXPECTED_NPM_REGISTRY_BASE_URL}', got ${redactSecrets(JSON.stringify(primaryPkg.registryBaseUrl))}`
        );
      }
      if (primaryPkg.identifier !== EXPECTED_PACKAGE_IDENTIFIER) {
        errors.push(
          `server.json.packages[0].identifier: expected '${EXPECTED_PACKAGE_IDENTIFIER}', got ${redactSecrets(JSON.stringify(primaryPkg.identifier))}`
        );
      }
      if (primaryPkg.runtimeHint !== "npx") {
        errors.push(
          `server.json.packages[0].runtimeHint: expected 'npx', got ${JSON.stringify(primaryPkg.runtimeHint)}`
        );
      }
      if (primaryPkg.transport?.type !== "stdio") {
        errors.push(
          `server.json.packages[0].transport.type: expected 'stdio', got ${JSON.stringify(primaryPkg.transport?.type)}`
        );
      }
      const pkgArgs = Array.isArray(primaryPkg.packageArguments)
        ? primaryPkg.packageArguments
        : [];
      const hasMcpProxyArg = pkgArgs.some(
        (arg) =>
          isPlainObject(arg) &&
          arg.type === "positional" &&
          arg.value === "mcp-proxy"
      );
      if (!hasMcpProxyArg) {
        errors.push(
          "server.json.packages[0].packageArguments: must declare positional argument 'mcp-proxy' so @dos.ai/law launches the MCP stdio proxy"
        );
      }
      const envVars = Array.isArray(primaryPkg.environmentVariables)
        ? primaryPkg.environmentVariables
        : [];
      const dosApiKeyEnv = envVars.find(
        (v) => isPlainObject(v) && v.name === "DOS_API_KEY"
      );
      if (
        !dosApiKeyEnv ||
        dosApiKeyEnv.isRequired !== true ||
        dosApiKeyEnv.isSecret !== true
      ) {
        errors.push(
          "server.json.packages[0].environmentVariables: must declare DOS_API_KEY with isRequired: true and isSecret: true"
        );
      }
    }
  }

  // _meta restrictions
  if (server._meta !== undefined) {
    if (!isPlainObject(server._meta)) {
      errors.push("server.json._meta: expected object");
    } else {
      const publisherKey = "io.modelcontextprotocol.registry/publisher-provided";
      for (const key of Object.keys(server._meta)) {
        if (key !== publisherKey) {
          warnings.push(
            `server.json._meta['${redactSecrets(key)}']: Official MCP Registry drops _meta keys other than '${publisherKey}'`
          );
        }
      }
      const publisherMeta = server._meta[publisherKey];
      if (publisherMeta !== undefined) {
        if (!isPlainObject(publisherMeta)) {
          errors.push(`server.json._meta['${publisherKey}']: expected object`);
        } else {
          const metaBytes = utf8Bytes(JSON.stringify(publisherMeta));
          if (metaBytes > MAX_PUBLISHER_META_BYTES) {
            errors.push(
              `server.json._meta['${publisherKey}']: serialized JSON is ${metaBytes} bytes (limit ${MAX_PUBLISHER_META_BYTES})`
            );
          }
          if (
            publisherMeta.protocolVersion !== undefined &&
            publisherMeta.protocolVersion !== EXPECTED_PROTOCOL_VERSION
          ) {
            errors.push(
              `server.json._meta['${publisherKey}'].protocolVersion: expected '${EXPECTED_PROTOCOL_VERSION}', got ${redactSecrets(JSON.stringify(publisherMeta.protocolVersion))}`
            );
          }
        }
      }
    }
  }

  validateSecretsAndHygiene(rawServerText, server, errors);
}

/**
 * Validates `server.json` against Official MCP Registry `2025-12-11` contract,
 * cross-SDK version parity, and repository hygiene completely offline.
 *
 * @param {object} [options]
 * @param {string} [options.repoRoot]
 * @param {string} [options.serverJsonPath]
 * @param {boolean} [options.allowGitHubNamespace]
 * @returns {{
 *   ok: boolean,
 *   exitCode: number,
 *   schemaVersion: string,
 *   protocolVersion: string,
 *   serverName: string | null,
 *   versions: {
 *     serverJson: string | null,
 *     serverJsonPackage: string | null,
 *     typescriptSdk: string | null,
 *     pythonSdk: string | null,
 *   },
 *   checks: Array<{ id: string, ok: boolean, message: string }>,
 *   errors: string[],
 *   warnings: string[],
 * }}
 */
export function validateMcpRegistry(options = {}) {
  const repoRoot = resolve(options.repoRoot ?? REPO_ROOT);
  const serverJsonPath = resolve(
    options.serverJsonPath ?? join(repoRoot, "server.json")
  );
  const allowGitHubNamespace = Boolean(options.allowGitHubNamespace);
  const requireMcpName = Boolean(options.requireMcpName);
  const tsPkgPath = join(repoRoot, "sdks/typescript/package.json");
  const pyProjectPath = join(repoRoot, "sdks/python/pyproject.toml");
  const mcpToolsPath = join(repoRoot, "mcp/tools.json");

  const report = {
    ok: false,
    exitCode: EXIT_CODES.USAGE_OR_IO_ERROR,
    schemaVersion: "2025-12-11",
    protocolVersion: EXPECTED_PROTOCOL_VERSION,
    serverName: null,
    versions: {
      serverJson: null,
      serverJsonPackage: null,
      typescriptSdk: null,
      pythonSdk: null,
    },
    checks: [],
    errors: [],
    warnings: [],
  };

  let rawServerText;
  let server;
  let tsPkg;
  let pyVersion;
  let mcpTools = null;

  try {
    if (!existsSync(serverJsonPath)) {
      report.errors.push(`Missing required file: ${serverJsonPath}`);
      return report;
    }
    rawServerText = readFileSync(serverJsonPath, "utf8");
    server = JSON.parse(rawServerText);
  } catch (err) {
    report.errors.push(
      `Failed to read/parse server.json (${serverJsonPath}): ${redactSecrets(err instanceof Error ? err.message : String(err))}`
    );
    return report;
  }

  try {
    if (!existsSync(tsPkgPath)) {
      report.errors.push(`Missing required file: ${tsPkgPath}`);
      return report;
    }
    tsPkg = JSON.parse(readFileSync(tsPkgPath, "utf8"));
  } catch (err) {
    report.errors.push(
      `Failed to read/parse sdks/typescript/package.json: ${redactSecrets(err instanceof Error ? err.message : String(err))}`
    );
    return report;
  }

  try {
    if (!existsSync(pyProjectPath)) {
      report.errors.push(`Missing required file: ${pyProjectPath}`);
      return report;
    }
    pyVersion = parsePyprojectProjectVersion(readFileSync(pyProjectPath, "utf8"));
  } catch (err) {
    report.errors.push(
      `Failed to read/parse sdks/python/pyproject.toml: ${redactSecrets(err instanceof Error ? err.message : String(err))}`
    );
    return report;
  }

  if (existsSync(mcpToolsPath)) {
    try {
      mcpTools = JSON.parse(readFileSync(mcpToolsPath, "utf8"));
    } catch (err) {
      report.errors.push(
        `Failed to read/parse mcp/tools.json: ${redactSecrets(err instanceof Error ? err.message : String(err))}`
      );
      return report;
    }
  }

  const errors = [];
  const warnings = [];

  report.serverName =
    typeof server?.name === "string" ? redactSecrets(server.name) : null;
  report.versions.serverJson =
    typeof server?.version === "string" ? redactSecrets(server.version) : null;
  report.versions.serverJsonPackage =
    typeof server?.packages?.[0]?.version === "string"
      ? redactSecrets(server.packages[0].version)
      : null;
  report.versions.typescriptSdk =
    typeof tsPkg?.version === "string" ? redactSecrets(tsPkg.version) : null;
  report.versions.pythonSdk =
    typeof pyVersion === "string" ? redactSecrets(pyVersion) : null;

  const schemaErrors = [];
  validateSchemaAndContract(server, rawServerText, schemaErrors, warnings, {
    allowGitHubNamespace,
  });
  errors.push(...schemaErrors);
  report.checks.push({
    id: "server_json_2025_12_11_contract",
    ok: schemaErrors.length === 0,
    message:
      schemaErrors.length === 0
        ? "server.json matches Official MCP Registry 2025-12-11 schema and DOS/Luat contract"
        : schemaErrors.join("; "),
  });

  // Version parity across server.json, packages[0].version, TS SDK, and Python SDK
  const parityErrors = [];
  if (tsPkg?.name !== EXPECTED_PACKAGE_IDENTIFIER) {
    parityErrors.push(
      `sdks/typescript/package.json name expected '${EXPECTED_PACKAGE_IDENTIFIER}', got ${redactSecrets(JSON.stringify(tsPkg?.name))}`
    );
  }
  const { serverJson, serverJsonPackage, typescriptSdk, pythonSdk } =
    report.versions;
  const distinctVersions = new Set([
    serverJson,
    serverJsonPackage,
    typescriptSdk,
    pythonSdk,
  ]);
  if (
    !serverJson ||
    !serverJsonPackage ||
    !typescriptSdk ||
    !pythonSdk ||
    distinctVersions.size !== 1
  ) {
    parityErrors.push(
      `Version parity mismatch: server.json='${serverJson}', server.json.packages[0]='${serverJsonPackage}', sdks/typescript/package.json='${typescriptSdk}', sdks/python/pyproject.toml='${pythonSdk}'`
    );
  }
  errors.push(...parityErrors);
  report.checks.push({
    id: "cross_sdk_version_parity",
    ok: parityErrors.length === 0,
    message:
      parityErrors.length === 0
        ? `Exact version parity verified at v${serverJson}`
        : parityErrors.join("; "),
  });

  // mcp/tools.json protocolVersion consistency check
  const protocolErrors = [];
  if (mcpTools !== null) {
    if (mcpTools?.protocolVersion !== EXPECTED_PROTOCOL_VERSION) {
      protocolErrors.push(
        `mcp/tools.json protocolVersion expected '${EXPECTED_PROTOCOL_VERSION}', got ${redactSecrets(JSON.stringify(mcpTools?.protocolVersion))}`
      );
    }
  }
  errors.push(...protocolErrors);
  report.checks.push({
    id: "mcp_protocol_version_parity",
    ok: protocolErrors.length === 0,
    message:
      protocolErrors.length === 0
        ? mcpTools !== null
          ? `MCP protocolVersion verified as ${EXPECTED_PROTOCOL_VERSION} across server.json and mcp/tools.json`
          : `MCP protocolVersion verified as ${EXPECTED_PROTOCOL_VERSION} in server.json (mcp/tools.json not present)`
        : protocolErrors.join("; "),
  });

  // Check npm mcpName ownership metadata readiness (non-fatal if omitted until pre-publish)
  const expectedMcpName =
    typeof server?.name === "string" ? server.name : EXPECTED_SERVER_NAME;
  if ("mcpName" in (tsPkg ?? {})) {
    if (typeof tsPkg.mcpName !== "string" || tsPkg.mcpName !== expectedMcpName) {
      const msg = `sdks/typescript/package.json mcpName (${redactSecrets(JSON.stringify(tsPkg.mcpName))}) does not match server.json name ('${redactSecrets(expectedMcpName)}')`;
      errors.push(msg);
      report.checks.push({
        id: "npm_package_ownership_metadata",
        ok: false,
        message: msg,
      });
    } else {
      report.checks.push({
        id: "npm_package_ownership_metadata",
        ok: true,
        message: `sdks/typescript/package.json mcpName matches '${expectedMcpName}'`,
      });
    }
  } else if (requireMcpName) {
    const errMsg = `sdks/typescript/package.json must declare "mcpName": "${redactSecrets(expectedMcpName)}" before publishing to the Official MCP Registry.`;
    errors.push(errMsg);
    report.checks.push({
      id: "npm_package_ownership_metadata",
      ok: false,
      message: errMsg,
    });
  } else {
    const warnMsg = `sdks/typescript/package.json does not yet declare "mcpName": "${redactSecrets(expectedMcpName)}"; add it before publishing @dos.ai/law to npm for Official MCP Registry package ownership verification.`;
    warnings.push(warnMsg);
    report.checks.push({
      id: "npm_package_ownership_metadata",
      ok: true,
      message: warnMsg,
    });
  }

  report.errors = errors.map((e) => redactSecrets(e));
  report.warnings = warnings.map((w) => redactSecrets(w));
  report.checks = report.checks.map((c) => ({
    ...c,
    message: redactSecrets(c.message),
  }));
  report.ok = report.errors.length === 0;
  report.exitCode = report.ok
    ? EXIT_CODES.OK
    : EXIT_CODES.VALIDATION_FAILED;

  return report;
}

export const HELP_TEXT = `Usage: node scripts/validate-mcp-registry.mjs [options]

Validate server.json offline against Official MCP Registry 2025-12-11 contract
and cross-SDK version parity (@dos.ai/law & dos-law).

Options:
  --json                    Emit machine-readable JSON validation report to stdout
  --allow-github-namespace  Also allow the zero-DNS GitHub OIDC namespace (${GITHUB_OIDC_SERVER_NAME})
  --require-mcp-name        Fail if sdks/typescript/package.json lacks matching mcpName
  --root <dir>              Repository root directory (default: repo root)
  --server <path>           Path to server.json (default: <root>/server.json)
  --help, -h                Show this help message

Exit codes:
  0  Validation passed
  1  Contract, version parity, retired-host, or secret hygiene validation failed
  2  CLI usage error or missing/invalid JSON/TOML input file`;

export function parseCliArgs(argv) {
  const opts = {
    json: false,
    allowGitHubNamespace: false,
    requireMcpName: false,
    help: false,
    root: undefined,
    server: undefined,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    if (arg === "--json") {
      opts.json = true;
      continue;
    }
    if (arg === "--allow-github-namespace") {
      opts.allowGitHubNamespace = true;
      continue;
    }
    if (arg === "--require-mcp-name") {
      opts.requireMcpName = true;
      continue;
    }

    let key = arg;
    let value;
    const eqIndex = arg.indexOf("=");
    if (arg.startsWith("--") && eqIndex !== -1) {
      key = arg.slice(0, eqIndex);
      value = arg.slice(eqIndex + 1);
    }

    if (key === "--root" || key === "--server") {
      if (value === undefined) {
        const next = argv[++i];
        if (next === undefined || next.startsWith("--")) {
          throw new Error(`${key} requires a value`);
        }
        value = next;
      }
      if (value.trim().length === 0) {
        throw new Error(`${key} requires a non-empty value`);
      }
      if (key === "--root") opts.root = resolve(value);
      else opts.server = resolve(value);
      continue;
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  return opts;
}

export function formatTextReport(report) {
  if (report.ok) {
    const lines = [
      `MCP Registry validation PASSED (${report.serverName} v${report.versions.serverJson}, schema ${report.schemaVersion}, protocol ${report.protocolVersion}).`,
    ];
    for (const warning of report.warnings) {
      lines.push(`  [warn] ${warning}`);
    }
    return lines.join("\n");
  }

  const lines = [
    `MCP Registry validation FAILED (exit code ${report.exitCode}):`,
  ];
  for (const err of report.errors) {
    lines.push(`  - ${err}`);
  }
  for (const warning of report.warnings) {
    lines.push(`  [warn] ${warning}`);
  }
  return lines.join("\n");
}

export function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    const message = redactSecrets(
      err instanceof Error ? err.message : String(err)
    );
    const wantsJson = argv.includes("--json");
    if (wantsJson) {
      console.log(
        JSON.stringify(
          {
            ok: false,
            exitCode: EXIT_CODES.USAGE_OR_IO_ERROR,
            schemaVersion: "2025-12-11",
            protocolVersion: EXPECTED_PROTOCOL_VERSION,
            serverName: null,
            versions: {
              serverJson: null,
              serverJsonPackage: null,
              typescriptSdk: null,
              pythonSdk: null,
            },
            checks: [],
            errors: [message],
            warnings: [],
          },
          null,
          2
        )
      );
    } else {
      console.error(message);
    }
    return EXIT_CODES.USAGE_OR_IO_ERROR;
  }

  if (opts.help) {
    console.log(HELP_TEXT);
    return EXIT_CODES.OK;
  }

  const report = validateMcpRegistry({
    repoRoot: opts.root,
    serverJsonPath: opts.server,
    allowGitHubNamespace: opts.allowGitHubNamespace,
    requireMcpName: opts.requireMcpName,
  });

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (report.ok) {
    console.log(formatTextReport(report));
  } else {
    console.error(formatTextReport(report));
  }

  return report.exitCode;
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
  process.exitCode = main();
}
