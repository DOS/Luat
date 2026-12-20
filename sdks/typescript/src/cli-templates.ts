import { lstatSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { CliIo } from "./cli.js";
import type { ParsedCliArgs } from "./cli-query.js";
import { DEFAULT_BASE_URL, DosLawApiError, DosLawClient } from "./client.js";
import {
  DEFAULT_API_KEY_ENV,
  isAllowedEndpointUrl,
  redactSecrets,
} from "./mcp-proxy.js";
import {
  CASE_LAW_DOMAINS,
  CASE_LAW_STATUSES,
  TEMPLATE_SOURCE_FILTERS,
  TEMPLATE_STATUS_FILTERS,
  type CaseLawDomain,
  type CaseLawPrecedentDetail,
  type CaseLawSearchInput,
  type CaseLawSearchOutput,
  type CaseLawStatus,
  type ListTemplatesParams,
  type TemplateDetail,
  type TemplateSourceFilter,
  type TemplateStatusFilter,
  type TemplatesListResponse,
} from "./types.js";
import {
  isValidCaseLawSlug,
  isValidCuratedTemplateId,
  isValidDocumentUri,
  isValidTemplateId,
  sanitizeOfficialGovDownloadUrl,
} from "./uri.js";

const VALID_TEMPLATE_SOURCE_FILTERS = new Set<TemplateSourceFilter>(
  TEMPLATE_SOURCE_FILTERS
);
const VALID_TEMPLATE_STATUS_FILTERS = new Set<TemplateStatusFilter>(
  TEMPLATE_STATUS_FILTERS
);
const VALID_CASE_LAW_DOMAINS = new Set<CaseLawDomain>(CASE_LAW_DOMAINS);
const VALID_CASE_LAW_STATUSES = new Set<CaseLawStatus>(CASE_LAW_STATUSES);

const TEMPLATES_ALLOWED_FLAGS = new Set([
  "query",
  "id",
  "docx",
  "out",
  "force",
  "source-type",
  "status",
  "domain",
  "as-of",
  "page",
  "limit",
  "validate-id",
  "check-url",
  "base-url",
  "api-key",
  "api-key-env",
  "json",
]);

const PRECEDENTS_ALLOWED_FLAGS = new Set([
  "query",
  "slug",
  "domain",
  "status",
  "year",
  "doc-uri",
  "as-of",
  "page",
  "limit",
  "validate-slug",
  "base-url",
  "api-key",
  "api-key-env",
  "json",
]);

export const TEMPLATES_HELP_TEXT = `dos-law-check templates — Search, inspect, export .docx, and offline-validate Vietnamese Official Legal Templates & Curated Contract Templates (/v1/law/templates)

Usage:
  dos-law-check templates [query] [--query <text>] [--source-type <all|curated_contract|procedure|appendix>] [--status <all|valid|amended|expired>] [--domain <text>] [--as-of <YYYY-MM-DD>] [--page <n>] [--limit <n>] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check templates --id <proc:...|app:...|curated:...> [--as-of <YYYY-MM-DD>] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check templates --docx <curated:slug> [--out <path>] [--force] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check templates --validate-id <id> [--json]
  dos-law-check templates --check-url <url> [--json]

Offline Validators (zero network, no API key required):
  --validate-id <id>   Validate template ID against ^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$ (exit 0 valid, 1 invalid)
  --check-url <url>    Verify HTTPS official Vietnamese gov download URL (*.gov.vn, vbpl.vn, quochoi.vn) (exit 0 safe, 1 rejected)

Security:
  --base-url enforces https:// or loopback http://127.0.0.1 / http://localhost.
  --out refuses to overwrite existing files unless --force is passed and refuses symlinks/directories.
  API keys are never printed (prefer DOS_API_KEY / --api-key-env over --api-key).`;

export const PRECEDENTS_HELP_TEXT = `dos-law-check precedents — Search, inspect, and offline-validate Supreme People's Court Precedents (Án lệ TANDTC, /v1/law/case-law)

Usage:
  dos-law-check precedents [query] [--query <text>] [--domain <domain>] [--status <active|superseded|revoked>] [--year <YYYY>] [--doc-uri <uri>] [--as-of <YYYY-MM-DD>] [--page <n>] [--limit <n>] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check precedents --slug <slug> [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check precedents --validate-slug <slug> [--json]

Offline Validator (zero network, no API key required):
  --validate-slug <slug>   Validate precedent slug against ^[a-z0-9]+(?:-[a-z0-9]+)*$ (length 1..160; exit 0 valid, 1 invalid)

Domains:
  ${CASE_LAW_DOMAINS.join(", ")}

Notes:
  --as-of <YYYY-MM-DD> is validated for CLI parity with templates/catalog/search; /v1/law/case-law filters by --year and --status.

Security:
  --base-url enforces https:// or loopback http://127.0.0.1 / http://localhost.
  API keys are never printed (prefer DOS_API_KEY / --api-key-env over --api-key).`;

function createRedactingIo(
  parsed: ParsedCliArgs,
  io: CliIo
): {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
} {
  const rawApiKeyEnv = parsed.flags["api-key-env"];
  const flagApiKeys = !parsed.missingValueFlags.has("api-key")
    ? (parsed.flagValues["api-key"] ?? [])
    : [];
  const envApiKey =
    rawApiKeyEnv && !parsed.missingValueFlags.has("api-key-env")
      ? io.env[rawApiKeyEnv.trim()]
      : undefined;

  const secrets = Array.from(
    new Set(
      [...flagApiKeys, envApiKey, io.env[DEFAULT_API_KEY_ENV]]
        .flatMap((value) => (value ? [value, value.trim()] : []))
        .filter((value) => value.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  const redact = (text: string): string => {
    let out = redactSecrets(text);
    out = out.replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]");
    for (const secret of secrets) {
      out = redactSecrets(out, secret);
    }
    return out;
  };

  return {
    stdout: (line: string) => io.stdout(redact(line)),
    stderr: (line: string) => io.stderr(redact(line)),
  };
}

function parseIntInRange(
  raw: string,
  min: number,
  max: number
): number | null {
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return null;
  }
  return parsed;
}

function parseIsoDate(raw: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return null;
  }
  const [yRaw, mRaw, dRaw] = raw.split("-");
  const year = Number(yRaw);
  const month = Number(mRaw);
  const day = Number(dRaw);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return raw;
}

function parseEnumValue<T extends string>(
  raw: string,
  allowed: ReadonlySet<T>
): T | null {
  return allowed.has(raw as T) ? (raw as T) : null;
}

function parseBooleanFlag(
  parsed: ParsedCliArgs,
  name: string,
  stderr: (line: string) => void
): boolean | null {
  const raw = parsed.flags[name];
  if (raw !== undefined && raw !== "true" && raw !== "false") {
    stderr(`Error: --${name} does not accept a value ("${raw}").`);
    return null;
  }
  return raw === "true";
}

function parseJsonFlag(
  parsed: ParsedCliArgs,
  stderr: (line: string) => void
): boolean | null {
  return parseBooleanFlag(parsed, "json", stderr);
}

const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;

function validateDocxOutPath(
  rawOut: string,
  force: boolean,
  stderr: (line: string) => void
): { displayPath: string; resolvedPath: string } | null {
  if (ASCII_CONTROL_RE.test(rawOut)) {
    stderr("Error: --out path must not contain control characters.");
    return null;
  }
  const trimmed = rawOut.trim();
  if (trimmed.length === 0) {
    stderr("Error: --out requires a non-empty file path.");
    return null;
  }
  const resolvedPath = resolve(trimmed);
  try {
    const lstat = lstatSync(resolvedPath);
    if (lstat.isSymbolicLink()) {
      stderr(`Error: refusing to write through symbolic link: ${trimmed}.`);
      return null;
    }
    if (lstat.isDirectory()) {
      stderr(`Error: output path is a directory: ${trimmed}.`);
      return null;
    }
    if (!force) {
      stderr(
        `Error: output file already exists: ${trimmed}. Re-run with --force to overwrite.`
      );
      return null;
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code !== "ENOENT") {
      stderr(
        `Error: cannot inspect output path "${trimmed}": ${err instanceof Error ? err.message : String(err)}`
      );
      return null;
    }
  }
  return { displayPath: trimmed, resolvedPath };
}

function resolveNetworkContext(
  parsed: ParsedCliArgs,
  io: CliIo,
  stderr: (line: string) => void
): { client: DosLawClient; baseUrl: string } | null {
  const rawBaseUrl = parsed.flags["base-url"] ?? DEFAULT_BASE_URL;
  if (rawBaseUrl.trim().length === 0 || !isAllowedEndpointUrl(rawBaseUrl)) {
    stderr(
      "Error: --base-url must use https:// or local loopback http://127.0.0.1 / http://localhost."
    );
    return null;
  }
  const baseUrl = rawBaseUrl.trim().replace(/\/+$/, "");

  const rawApiKeyEnv = parsed.flags["api-key-env"];
  if (rawApiKeyEnv !== undefined && rawApiKeyEnv.trim().length === 0) {
    stderr("Error: --api-key-env requires a non-empty environment variable name.");
    return null;
  }
  const apiKeyEnv = rawApiKeyEnv?.trim() || DEFAULT_API_KEY_ENV;

  const rawApiKey = parsed.flags["api-key"];
  if (rawApiKey !== undefined && rawApiKey.trim().length === 0) {
    stderr("Error: --api-key requires a non-empty API key.");
    return null;
  }

  const resolvedKey = rawApiKey !== undefined ? rawApiKey.trim() : io.env[apiKeyEnv]?.trim();
  if (!resolvedKey) {
    stderr(
      `Error: API key is required. Set ${apiKeyEnv} or pass --api-key <key>.`
    );
    return null;
  }

  const client = new DosLawClient({
    apiKey: resolvedKey,
    baseUrl,
    ...(io.fetch ? { fetch: io.fetch } : {}),
  });
  return { client, baseUrl };
}

function formatApiError(
  command: "templates" | "precedents",
  err: unknown
): string {
  if (err instanceof DosLawApiError) {
    const meta: string[] = [`HTTP ${err.status}`];
    if (err.code) {
      meta.push(String(err.code));
    }
    if (err.errorType) {
      meta.push(err.errorType);
    }
    const suffix: string[] = [];
    if (err.requestId) {
      suffix.push(`request_id=${err.requestId}`);
    }
    if (err.retryAfterSeconds !== undefined) {
      suffix.push(`retry_after=${err.retryAfterSeconds}s`);
    }
    const suffixText = suffix.length > 0 ? ` [${suffix.join(", ")}]` : "";
    return `Error: ${command} failed (${meta.join(", ")}): ${err.message}${suffixText}`;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return `Error: ${command} failed: ${msg}`;
}

function truncateSingleLine(text: string, maxLen = 220): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLen) {
    return normalized;
  }
  return `${normalized.slice(0, maxLen - 3)}...`;
}

/**
 * Formats a `TemplatesListResponse` into a concise terminal summary.
 */
export function formatTemplatesListSummary(
  output: TemplatesListResponse
): string {
  const items = Array.isArray(output.items) ? output.items : [];
  const page = output.pagination?.page ?? 1;
  const limit = output.pagination?.limit ?? items.length;
  const totalItems = output.pagination?.total_items ?? items.length;
  const totalPages = output.pagination?.total_pages ?? 0;

  const lines: string[] = [
    `Official Legal Templates (as of ${output.as_of_date}) — ${totalItems} matching template(s) (page ${page}/${totalPages}, limit ${limit})`,
  ];

  if (output.counts_by_source) {
    const sourceParts = [
      `all (${output.counts_by_source.all})`,
      ...(output.counts_by_source.curated_contract !== undefined
        ? [`curated_contract (${output.counts_by_source.curated_contract})`]
        : []),
      `procedure (${output.counts_by_source.procedure})`,
      `appendix (${output.counts_by_source.appendix})`,
    ];
    lines.push(`Sources: ${sourceParts.join(", ")}`);
  }

  if (items.length === 0) {
    lines.push("", "No matching templates found.");
  } else {
    lines.push("", "Items:");
    items.forEach((item, index) => {
      lines.push(
        `  ${index + 1}. [${item.source_type}] ${item.id} | ${item.effectiveness_status} | ${item.title}`
      );
      const meta: string[] = [`Domain: ${item.domain}`];
      if (item.category) {
        meta.push(`Category: ${item.category}`);
      }
      if (item.language) {
        meta.push(`Lang: ${item.language}`);
      }
      if (item.form_code) {
        meta.push(`Form: ${item.form_code}`);
      }
      if (item.issuing_body) {
        meta.push(`Issuer: ${item.issuing_body}`);
      }
      if (item.file_type) {
        meta.push(`File: ${item.file_type}`);
      }
      lines.push(`     ${meta.join(" | ")}`);
      if (item.legal_basis_doc_number || item.legal_basis_doc_uri) {
        const basis = [
          item.legal_basis_doc_number,
          item.legal_basis_doc_uri ? `(${item.legal_basis_doc_uri})` : null,
        ]
          .filter(Boolean)
          .join(" ");
        lines.push(`     Legal Basis: ${basis}`);
      }
      if (item.download_url) {
        lines.push(`     Download URL: ${item.download_url}`);
      }
      if (item.docx_download_path) {
        lines.push(`     DOCX Path: ${item.docx_download_path}`);
      }
    });
  }

  if (
    Array.isArray(output.available_domains) &&
    output.available_domains.length > 0
  ) {
    lines.push("", `Available domains: ${output.available_domains.join(", ")}`);
  }

  return lines.join("\n");
}

/**
 * Formats a `TemplateDetail` into a concise terminal summary.
 */
export function formatTemplateDetailSummary(detail: TemplateDetail): string {
  const lines: string[] = [
    `Official Legal Template: ${detail.title} (${detail.id})`,
    `Status: ${detail.effectiveness_status} (as of ${detail.as_of_date}) | Source: ${detail.source_type} | Domain: ${detail.domain}`,
  ];

  const meta: string[] = [];
  if (detail.category) {
    meta.push(`Category: ${detail.category}`);
  }
  if (detail.language) {
    meta.push(`Lang: ${detail.language}`);
  }
  if (detail.form_code) {
    meta.push(`Form: ${detail.form_code}`);
  }
  if (detail.issuing_body) {
    meta.push(`Issuer: ${detail.issuing_body}`);
  }
  if (detail.file_name || detail.file_type) {
    meta.push(
      `File: ${[detail.file_name, detail.file_type ? `(${detail.file_type})` : null].filter(Boolean).join(" ")}`
    );
  }
  if (meta.length > 0) {
    lines.push(meta.join(" | "));
  }
  if (detail.procedure_name || detail.procedure_code) {
    lines.push(
      `Procedure: ${[detail.procedure_name, detail.procedure_code ? `[${detail.procedure_code}]` : null].filter(Boolean).join(" ")}`
    );
  }
  if (detail.component_name) {
    lines.push(`Component: ${detail.component_name}`);
  }
  if (detail.download_url) {
    lines.push(`Download URL: ${detail.download_url}`);
  }
  if (detail.docx_download_path) {
    lines.push(`DOCX Path: ${detail.docx_download_path}`);
  }
  if (detail.source_url) {
    lines.push(`Source URL: ${detail.source_url}`);
  }
  if (detail.reader_node_uri) {
    lines.push(`Reader Node URI: ${detail.reader_node_uri}`);
  }
  if (detail.summary) {
    lines.push("", `Summary: ${truncateSingleLine(detail.summary, 280)}`);
  }
  if (Array.isArray(detail.placeholders) && detail.placeholders.length > 0) {
    lines.push(`Placeholders: ${detail.placeholders.length}`);
  }
  if (Array.isArray(detail.sections) && detail.sections.length > 0) {
    lines.push(`Sections: ${detail.sections.length}`);
  }

  if (Array.isArray(detail.legal_bases) && detail.legal_bases.length > 0) {
    lines.push("", "Legal Bases:");
    detail.legal_bases.forEach((basis, index) => {
      lines.push(
        `  ${index + 1}. ${basis.doc_number} (${basis.doc_uri}) | ${basis.effectiveness_status} — ${basis.doc_title}`
      );
    });
  }

  if (
    Array.isArray(detail.curated_legal_bases) &&
    detail.curated_legal_bases.length > 0
  ) {
    lines.push("", "Curated Legal Bases:");
    detail.curated_legal_bases.forEach((basis, index) => {
      const extra = [
        basis.articles ? `Articles: ${basis.articles}` : null,
        basis.effective_from ? `Effective: ${basis.effective_from}` : null,
      ]
        .filter(Boolean)
        .join(", ");
      const suffix = extra ? ` [${extra}]` : "";
      lines.push(
        `  ${index + 1}. ${basis.doc_number} (${basis.doc_uri}) — ${basis.title}${suffix}`
      );
    });
  }

  if (
    Array.isArray(detail.compliance_notes) &&
    detail.compliance_notes.length > 0
  ) {
    lines.push("", "Compliance Notes:");
    detail.compliance_notes.forEach((note, index) => {
      lines.push(`  ${index + 1}. ${truncateSingleLine(note, 240)}`);
    });
  }

  if (detail.preview_text) {
    lines.push("", `Preview: ${truncateSingleLine(detail.preview_text, 280)}`);
  }

  return lines.join("\n");
}

/**
 * Formats a `CaseLawSearchOutput` into a concise terminal summary.
 */
export function formatPrecedentsListSummary(
  output: CaseLawSearchOutput
): string {
  const items = Array.isArray(output.items) ? output.items : [];
  const lines: string[] = [
    `Supreme Court Precedents (Án lệ TANDTC) — ${output.total} matching precedent(s) (page ${output.page}, limit ${output.limit})`,
  ];

  if (items.length === 0) {
    lines.push("", "No matching precedents found.");
  } else {
    lines.push("", "Items:");
    items.forEach((item, index) => {
      lines.push(
        `  ${index + 1}. [${item.precedent_number}] ${item.slug} | ${item.status} | ${item.domain_slug} | ${item.title}`
      );
      const meta: string[] = [];
      if (item.decision_number) {
        meta.push(`Decision: ${item.decision_number}`);
      }
      if (item.promulgated_date) {
        meta.push(`Promulgated: ${item.promulgated_date}`);
      }
      if (item.effective_date) {
        meta.push(`Effective: ${item.effective_date}`);
      }
      meta.push(
        `Legal Bases: ${item.linked_legal_basis_count}/${item.legal_basis_count} linked`
      );
      lines.push(`     ${meta.join(" | ")}`);
      if (item.legal_issue) {
        lines.push(`     Issue: ${truncateSingleLine(item.legal_issue)}`);
      }
      if (item.source_url) {
        lines.push(`     Source URL: ${item.source_url}`);
      }
    });
  }

  const domainFacets = output.facets?.domains ?? [];
  const statusFacets = output.facets?.statuses ?? [];
  const yearFacets = output.facets?.years ?? [];
  if (domainFacets.length > 0 || statusFacets.length > 0 || yearFacets.length > 0) {
    lines.push("");
    if (domainFacets.length > 0) {
      lines.push(
        `Domains: ${domainFacets.map((d) => `${d.domain_slug} (${d.count})`).join(", ")}`
      );
    }
    if (statusFacets.length > 0) {
      lines.push(
        `Statuses: ${statusFacets.map((s) => `${s.status} (${s.count})`).join(", ")}`
      );
    }
    if (yearFacets.length > 0) {
      lines.push(
        `Years: ${yearFacets.map((y) => `${y.year} (${y.count})`).join(", ")}`
      );
    }
  }

  return lines.join("\n");
}

/**
 * Formats a `CaseLawPrecedentDetail` into a concise terminal summary.
 */
export function formatPrecedentDetailSummary(
  detail: CaseLawPrecedentDetail
): string {
  const lines: string[] = [
    `Supreme Court Precedent: ${detail.precedent_number} — ${detail.title}`,
    `Slug: ${detail.slug} | Status: ${detail.status} | Domain: ${detail.domain_slug}`,
  ];

  const meta: string[] = [];
  if (detail.decision_number) {
    meta.push(`Decision: ${detail.decision_number}`);
  }
  if (detail.promulgated_date) {
    meta.push(`Promulgated: ${detail.promulgated_date}`);
  }
  if (detail.effective_date) {
    meta.push(`Effective: ${detail.effective_date}`);
  }
  if (meta.length > 0) {
    lines.push(meta.join(" | "));
  }
  if (detail.source_url) {
    lines.push(`Source URL: ${detail.source_url}`);
  }

  if (detail.legal_issue) {
    lines.push("", `Legal Issue: ${truncateSingleLine(detail.legal_issue, 300)}`);
  }
  if (detail.situation_summary) {
    lines.push(
      `Situation: ${truncateSingleLine(detail.situation_summary, 300)}`
    );
  }
  if (detail.legal_solution) {
    lines.push(`Solution: ${truncateSingleLine(detail.legal_solution, 300)}`);
  }

  if (Array.isArray(detail.legal_bases) && detail.legal_bases.length > 0) {
    lines.push("", "Legal Bases:");
    detail.legal_bases.forEach((basis, index) => {
      const ref = basis.node_uri ?? basis.doc_uri;
      const suffix = ref ? ` [${ref}]` : "";
      lines.push(`  ${index + 1}. ${basis.citation_text}${suffix}`);
    });
  }

  if (detail.full_text) {
    lines.push("", `Full Text: ${truncateSingleLine(detail.full_text, 280)}`);
  }

  return lines.join("\n");
}

/**
 * Executes the `dos-law-check templates` subcommand.
 */
export async function runTemplatesCommand(
  parsed: ParsedCliArgs,
  io: CliIo
): Promise<number> {
  const { stdout, stderr } = createRedactingIo(parsed, io);

  for (const key of Object.keys(parsed.flags)) {
    if (!TEMPLATES_ALLOWED_FLAGS.has(key)) {
      stderr(`Error: unknown option --${key} for templates.`);
      return 1;
    }
  }

  for (const missing of parsed.missingValueFlags) {
    stderr(`Error: --${missing} requires a value.`);
    return 1;
  }

  const json = parseJsonFlag(parsed, stderr);
  if (json === null) {
    return 1;
  }

  const force = parseBooleanFlag(parsed, "force", stderr);
  if (force === null) {
    return 1;
  }

  const hasValidateId = parsed.flags["validate-id"] !== undefined;
  const hasCheckUrl = parsed.flags["check-url"] !== undefined;
  const hasId = parsed.flags["id"] !== undefined;
  const hasDocx = parsed.flags["docx"] !== undefined;

  const activeModes = [
    hasValidateId ? "--validate-id" : null,
    hasCheckUrl ? "--check-url" : null,
    hasId ? "--id" : null,
    hasDocx ? "--docx" : null,
  ].filter((m): m is string => m !== null);

  if (activeModes.length > 1) {
    stderr(
      `Error: ${activeModes.join(" and ")} are mutually exclusive; specify only one mode.`
    );
    return 1;
  }

  // Zero-network offline validator: --validate-id <id>
  if (hasValidateId) {
    if (parsed.positional.length > 0) {
      stderr(
        `Error: unexpected argument "${parsed.positional[0]}" with --validate-id.`
      );
      return 1;
    }
    for (const key of Object.keys(parsed.flags)) {
      if (key !== "validate-id" && key !== "json") {
        stderr(`Error: --${key} cannot be combined with --validate-id.`);
        return 1;
      }
    }
    const rawId = parsed.flags["validate-id"]!;
    const valid = isValidTemplateId(rawId);
    const trimmed = rawId.trim();
    if (valid) {
      const isCurated = isValidCuratedTemplateId(trimmed);
      const prefix = isCurated
        ? "curated"
        : trimmed.startsWith("proc:")
          ? "proc"
          : "app";
      const sourceType = isCurated
        ? "curated_contract"
        : prefix === "proc"
          ? "procedure_attachment"
          : "statutory_appendix";
      stdout(
        json
          ? JSON.stringify(
              {
                valid: true,
                id: trimmed,
                prefix,
                source_type: sourceType,
                isCurated,
              },
              null,
              2
            )
          : `VALID template ID: ${trimmed} (${sourceType})`
      );
      return 0;
    }
    const reason =
      "Template ID must match ^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$ (length 5..200; curated: 9..128).";
    stdout(
      json
        ? JSON.stringify(
            { valid: false, id: rawId, isCurated: false, reason },
            null,
            2
          )
        : `INVALID template ID: "${rawId}" — ${reason}`
    );
    return 1;
  }

  // Zero-network offline validator: --check-url <url>
  if (hasCheckUrl) {
    if (parsed.positional.length > 0) {
      stderr(
        `Error: unexpected argument "${parsed.positional[0]}" with --check-url.`
      );
      return 1;
    }
    for (const key of Object.keys(parsed.flags)) {
      if (key !== "check-url" && key !== "json") {
        stderr(`Error: --${key} cannot be combined with --check-url.`);
        return 1;
      }
    }
    const rawUrl = parsed.flags["check-url"]!;
    const normalizedUrl = sanitizeOfficialGovDownloadUrl(rawUrl);
    if (normalizedUrl !== null) {
      const hostname = new URL(normalizedUrl).hostname.toLowerCase();
      stdout(
        json
          ? JSON.stringify(
              {
                valid: true,
                official: true,
                url: rawUrl,
                normalized_url: normalizedUrl,
                hostname,
              },
              null,
              2
            )
          : `SAFE official government URL: ${normalizedUrl} (host: ${hostname})`
      );
      return 0;
    }
    const reason =
      "URL must use https:// with no embedded credentials, default port 443, no control chars/whitespace (<=2048 chars), and host matching *.gov.vn, vbpl.vn, or quochoi.vn.";
    stdout(
      json
        ? JSON.stringify(
            {
              valid: false,
              official: false,
              url: rawUrl,
              normalized_url: null,
              reason,
            },
            null,
            2
          )
        : `REJECTED URL: "${rawUrl}" — ${reason}`
    );
    return 1;
  }

  // Binary DOCX export mode: --docx <curated:slug> [--out <path>] [--force] [--json]
  if (hasDocx) {
    if (parsed.positional.length > 0) {
      stderr(
        `Error: unexpected argument "${parsed.positional[0]}" with --docx.`
      );
      return 1;
    }
    const disallowedWithDocx = [
      "query",
      "source-type",
      "status",
      "domain",
      "as-of",
      "page",
      "limit",
    ];
    for (const key of disallowedWithDocx) {
      if (parsed.flags[key] !== undefined) {
        stderr(`Error: --${key} cannot be combined with --docx.`);
        return 1;
      }
    }

    const rawDocxId = parsed.flags["docx"]!;
    if (!isValidCuratedTemplateId(rawDocxId)) {
      stderr(
        `Error: invalid --docx "${rawDocxId}". Expected a curated template ID matching ^curated:[a-z0-9]+(?:-[a-z0-9]+)*$ (length 9..128).`
      );
      return 1;
    }
    const trimmedId = rawDocxId.trim();

    let outTarget: { displayPath: string; resolvedPath: string } | null = null;
    if (parsed.flags["out"] !== undefined) {
      outTarget = validateDocxOutPath(parsed.flags["out"], force, stderr);
      if (!outTarget) {
        return 1;
      }
    }

    const net = resolveNetworkContext(parsed, io, stderr);
    if (!net) {
      return 1;
    }

    try {
      const result = await net.client.downloadTemplateDocx(trimmedId);
      if (outTarget) {
        mkdirSync(dirname(outTarget.resolvedPath), { recursive: true });
        try {
          const lstat = lstatSync(outTarget.resolvedPath);
          if (lstat.isSymbolicLink()) {
            stderr(
              `Error: refusing to write through symbolic link: ${outTarget.displayPath}.`
            );
            return 1;
          }
          if (statSync(outTarget.resolvedPath).isDirectory()) {
            stderr(
              `Error: output path is a directory: ${outTarget.displayPath}.`
            );
            return 1;
          }
        } catch (err) {
          const code = (err as NodeJS.ErrnoException | null)?.code;
          if (code !== "ENOENT") {
            throw err;
          }
        }
        writeFileSync(
          outTarget.resolvedPath,
          result.bytes,
          force ? undefined : { flag: "wx" }
        );
        if (json) {
          stdout(
            JSON.stringify(
              {
                ok: true,
                id: trimmedId,
                out: outTarget.displayPath,
                bytes: result.bytes.byteLength,
                content_type: result.contentType,
                content_disposition: result.contentDisposition,
                filename: result.filename,
                request_id: result.requestId,
              },
              null,
              2
            )
          );
        } else {
          const metaParts = [
            `${result.bytes.byteLength} bytes`,
            result.contentType,
            ...(result.filename ? [`filename=${result.filename}`] : []),
          ];
          stdout(
            `Downloaded DOCX template ${trimmedId} -> ${outTarget.displayPath} (${metaParts.join(", ")})`
          );
        }
        return 0;
      }

      if (json) {
        stdout(
          JSON.stringify(
            {
              ok: true,
              id: trimmedId,
              bytes: result.bytes.byteLength,
              content_type: result.contentType,
              content_disposition: result.contentDisposition,
              filename: result.filename,
              request_id: result.requestId,
            },
            null,
            2
          )
        );
      } else {
        const metaParts = [
          `${result.bytes.byteLength} bytes`,
          `Content-Type: ${result.contentType}`,
          ...(result.filename ? [`Filename: ${result.filename}`] : []),
          ...(result.requestId ? [`Request ID: ${result.requestId}`] : []),
        ];
        stdout(
          `Downloaded DOCX template ${trimmedId}: ${metaParts.join(" | ")}`
        );
      }
      return 0;
    } catch (err) {
      stderr(formatApiError("templates", err));
      return 1;
    }
  }

  // Parse shared --as-of flag for detail & list modes
  let asOfDate: string | undefined;
  if (parsed.flags["as-of"] !== undefined) {
    const parsedDate = parseIsoDate(parsed.flags["as-of"]);
    if (!parsedDate) {
      stderr(
        `Error: --as-of must be a valid YYYY-MM-DD date (got "${parsed.flags["as-of"]}").`
      );
      return 1;
    }
    asOfDate = parsedDate;
  }

  // Detail mode: --id <proc:...|app:...|curated:...>
  if (hasId) {
    if (parsed.positional.length > 0) {
      stderr(
        `Error: unexpected argument "${parsed.positional[0]}" with --id.`
      );
      return 1;
    }
    const disallowedWithId = [
      "query",
      "source-type",
      "status",
      "domain",
      "page",
      "limit",
      "out",
      "force",
    ];
    for (const key of disallowedWithId) {
      if (parsed.flags[key] !== undefined) {
        stderr(`Error: --${key} cannot be combined with --id.`);
        return 1;
      }
    }
    const rawId = parsed.flags["id"]!;
    if (!isValidTemplateId(rawId)) {
      stderr(
        `Error: invalid --id "${rawId}". Expected ^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$ (length 5..200; curated: 9..128).`
      );
      return 1;
    }

    const net = resolveNetworkContext(parsed, io, stderr);
    if (!net) {
      return 1;
    }

    try {
      const detail = await net.client.getTemplateById(
        rawId.trim(),
        asOfDate !== undefined ? { as_of_date: asOfDate } : undefined
      );
      stdout(
        json
          ? JSON.stringify(detail, null, 2)
          : formatTemplateDetailSummary(detail)
      );
      return 0;
    } catch (err) {
      stderr(formatApiError("templates", err));
      return 1;
    }
  }

  if (parsed.flags["out"] !== undefined) {
    stderr("Error: --out can only be used with --docx.");
    return 1;
  }
  if (parsed.flags["force"] !== undefined) {
    stderr("Error: --force can only be used with --docx.");
    return 1;
  }

  // Query/list mode
  if (parsed.positional.length > 1) {
    stderr(
      `Error: unexpected argument "${parsed.positional[1]}" for templates (quote multi-word queries, e.g. dos-law-check templates "đăng ký doanh nghiệp").`
    );
    return 1;
  }

  const posQuery = parsed.positional[0];
  const flagQuery = parsed.flags["query"];
  if (posQuery !== undefined && flagQuery !== undefined) {
    stderr(
      "Error: pass the templates query either positionally or via --query, not both."
    );
    return 1;
  }

  const params: ListTemplatesParams = {};
  if (asOfDate !== undefined) {
    params.as_of_date = asOfDate;
  }

  const rawQuery = posQuery ?? flagQuery;
  if (rawQuery !== undefined) {
    const trimmed = rawQuery.trim();
    if (trimmed.length === 0) {
      stderr("Error: --query requires a non-empty value.");
      return 1;
    }
    if (trimmed.length > 200) {
      stderr("Error: templates query must be at most 200 characters.");
      return 1;
    }
    params.q = trimmed;
  }

  const rawSourceType = parsed.flags["source-type"];
  if (rawSourceType !== undefined) {
    const sourceType = parseEnumValue(
      rawSourceType,
      VALID_TEMPLATE_SOURCE_FILTERS
    );
    if (!sourceType) {
      stderr(
        `Error: --source-type must be one of: ${TEMPLATE_SOURCE_FILTERS.join(", ")}.`
      );
      return 1;
    }
    params.source_type = sourceType;
  }

  const rawStatus = parsed.flags["status"];
  if (rawStatus !== undefined) {
    const status = parseEnumValue(rawStatus, VALID_TEMPLATE_STATUS_FILTERS);
    if (!status) {
      stderr(
        `Error: --status must be one of: ${TEMPLATE_STATUS_FILTERS.join(", ")}.`
      );
      return 1;
    }
    params.status = status;
  }

  const rawDomain = parsed.flags["domain"];
  if (rawDomain !== undefined) {
    const trimmed = rawDomain.trim();
    if (trimmed.length === 0) {
      stderr("Error: --domain requires a non-empty value.");
      return 1;
    }
    if (trimmed.length > 160) {
      stderr("Error: --domain must be at most 160 characters.");
      return 1;
    }
    params.domain = trimmed;
  }

  const rawPage = parsed.flags["page"];
  if (rawPage !== undefined) {
    const page = parseIntInRange(rawPage, 1, 1000);
    if (page === null) {
      stderr("Error: --page must be an integer between 1 and 1000.");
      return 1;
    }
    params.page = page;
  }

  const rawLimit = parsed.flags["limit"];
  if (rawLimit !== undefined) {
    const limit = parseIntInRange(rawLimit, 1, 100);
    if (limit === null) {
      stderr("Error: --limit must be an integer between 1 and 100.");
      return 1;
    }
    params.limit = limit;
  }

  const net = resolveNetworkContext(parsed, io, stderr);
  if (!net) {
    return 1;
  }

  try {
    const result = await net.client.listTemplates(params);
    stdout(
      json
        ? JSON.stringify(result, null, 2)
        : formatTemplatesListSummary(result)
    );
    return 0;
  } catch (err) {
    stderr(formatApiError("templates", err));
    return 1;
  }
}

/**
 * Executes the `dos-law-check precedents` subcommand.
 */
export async function runPrecedentsCommand(
  parsed: ParsedCliArgs,
  io: CliIo
): Promise<number> {
  const { stdout, stderr } = createRedactingIo(parsed, io);

  for (const key of Object.keys(parsed.flags)) {
    if (!PRECEDENTS_ALLOWED_FLAGS.has(key)) {
      stderr(`Error: unknown option --${key} for precedents.`);
      return 1;
    }
  }

  for (const missing of parsed.missingValueFlags) {
    stderr(`Error: --${missing} requires a value.`);
    return 1;
  }

  const json = parseJsonFlag(parsed, stderr);
  if (json === null) {
    return 1;
  }

  const hasValidateSlug = parsed.flags["validate-slug"] !== undefined;
  const hasSlug = parsed.flags["slug"] !== undefined;

  if (hasValidateSlug && hasSlug) {
    stderr(
      "Error: --validate-slug and --slug are mutually exclusive; specify only one mode."
    );
    return 1;
  }

  // Zero-network offline validator: --validate-slug <slug>
  if (hasValidateSlug) {
    if (parsed.positional.length > 0) {
      stderr(
        `Error: unexpected argument "${parsed.positional[0]}" with --validate-slug.`
      );
      return 1;
    }
    for (const key of Object.keys(parsed.flags)) {
      if (key !== "validate-slug" && key !== "json") {
        stderr(`Error: --${key} cannot be combined with --validate-slug.`);
        return 1;
      }
    }
    const rawSlug = parsed.flags["validate-slug"]!;
    const valid = isValidCaseLawSlug(rawSlug);
    const trimmed = rawSlug.trim();
    if (valid) {
      stdout(
        json
          ? JSON.stringify({ valid: true, slug: trimmed }, null, 2)
          : `VALID precedent slug: ${trimmed}`
      );
      return 0;
    }
    const reason =
      "Case-law slug must match ^[a-z0-9]+(?:-[a-z0-9]+)*$ (lowercase kebab-case ASCII, length 1..160).";
    stdout(
      json
        ? JSON.stringify({ valid: false, slug: rawSlug, reason }, null, 2)
        : `INVALID precedent slug: "${rawSlug}" — ${reason}`
    );
    return 1;
  }

  // Detail mode: --slug <slug>
  if (hasSlug) {
    if (parsed.positional.length > 0) {
      stderr(
        `Error: unexpected argument "${parsed.positional[0]}" with --slug.`
      );
      return 1;
    }
    const disallowedWithSlug = [
      "query",
      "domain",
      "status",
      "year",
      "doc-uri",
      "as-of",
      "page",
      "limit",
    ];
    for (const key of disallowedWithSlug) {
      if (parsed.flags[key] !== undefined) {
        stderr(`Error: --${key} cannot be combined with --slug.`);
        return 1;
      }
    }
    const rawSlug = parsed.flags["slug"]!;
    if (!isValidCaseLawSlug(rawSlug)) {
      stderr(
        `Error: invalid --slug "${rawSlug}". Expected lowercase kebab-case ASCII string (length 1..160).`
      );
      return 1;
    }

    const net = resolveNetworkContext(parsed, io, stderr);
    if (!net) {
      return 1;
    }

    try {
      const detail = await net.client.getCaseLawPrecedent(rawSlug.trim());
      stdout(
        json
          ? JSON.stringify(detail, null, 2)
          : formatPrecedentDetailSummary(detail)
      );
      return 0;
    } catch (err) {
      stderr(formatApiError("precedents", err));
      return 1;
    }
  }

  // Query/list mode
  if (parsed.positional.length > 1) {
    stderr(
      `Error: unexpected argument "${parsed.positional[1]}" for precedents (quote multi-word queries, e.g. dos-law-check precedents "hợp đồng đặt cọc").`
    );
    return 1;
  }

  const posQuery = parsed.positional[0];
  const flagQuery = parsed.flags["query"];
  if (posQuery !== undefined && flagQuery !== undefined) {
    stderr(
      "Error: pass the precedents query either positionally or via --query, not both."
    );
    return 1;
  }

  const params: CaseLawSearchInput = {};

  const rawQuery = posQuery ?? flagQuery;
  if (rawQuery !== undefined) {
    const trimmed = rawQuery.trim();
    if (trimmed.length === 0) {
      stderr("Error: --query requires a non-empty value.");
      return 1;
    }
    if (trimmed.length > 300) {
      stderr("Error: precedents query must be at most 300 characters.");
      return 1;
    }
    params.q = trimmed;
  }

  const rawDomain = parsed.flags["domain"];
  if (rawDomain !== undefined) {
    const domain = parseEnumValue(rawDomain, VALID_CASE_LAW_DOMAINS);
    if (!domain) {
      stderr(
        `Error: --domain must be one of: ${CASE_LAW_DOMAINS.join(", ")}.`
      );
      return 1;
    }
    params.domain = domain;
  }

  const rawStatus = parsed.flags["status"];
  if (rawStatus !== undefined) {
    const status = parseEnumValue(rawStatus, VALID_CASE_LAW_STATUSES);
    if (!status) {
      stderr(
        `Error: --status must be one of: ${CASE_LAW_STATUSES.join(", ")}.`
      );
      return 1;
    }
    params.status = status;
  }

  const rawYear = parsed.flags["year"];
  if (rawYear !== undefined) {
    const year = parseIntInRange(rawYear, 2000, 2100);
    if (year === null) {
      stderr("Error: --year must be an integer between 2000 and 2100.");
      return 1;
    }
    params.year = year;
  }

  const rawDocUri = parsed.flags["doc-uri"];
  if (rawDocUri !== undefined) {
    const trimmed = rawDocUri.trim();
    if (!isValidDocumentUri(trimmed)) {
      stderr(
        `Error: --doc-uri must be a valid canonical Vietnamese legal document URI (got "${rawDocUri}").`
      );
      return 1;
    }
    params.doc_uri = trimmed;
  }

  if (parsed.flags["as-of"] !== undefined) {
    const parsedDate = parseIsoDate(parsed.flags["as-of"]);
    if (!parsedDate) {
      stderr(
        `Error: --as-of must be a valid YYYY-MM-DD date (got "${parsed.flags["as-of"]}").`
      );
      return 1;
    }
  }

  const rawPage = parsed.flags["page"];
  if (rawPage !== undefined) {
    const page = parseIntInRange(rawPage, 1, 200);
    if (page === null) {
      stderr("Error: --page must be an integer between 1 and 200.");
      return 1;
    }
    params.page = page;
  }

  const rawLimit = parsed.flags["limit"];
  if (rawLimit !== undefined) {
    const limit = parseIntInRange(rawLimit, 1, 50);
    if (limit === null) {
      stderr("Error: --limit must be an integer between 1 and 50.");
      return 1;
    }
    params.limit = limit;
  }

  const net = resolveNetworkContext(parsed, io, stderr);
  if (!net) {
    return 1;
  }

  try {
    const result = await net.client.searchCaseLawPrecedents(params);
    stdout(
      json
        ? JSON.stringify(result, null, 2)
        : formatPrecedentsListSummary(result)
    );
    return 0;
  } catch (err) {
    stderr(formatApiError("precedents", err));
    return 1;
  }
}
