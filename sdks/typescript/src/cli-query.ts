import type { CliIo } from "./cli.js";
import { DEFAULT_BASE_URL, DosLawApiError, DosLawClient } from "./client.js";
import { DEFAULT_API_KEY_ENV, isAllowedEndpointUrl } from "./mcp-proxy.js";
import {
  CATALOG_DOC_TYPE_INPUT_VALUES,
  CATALOG_QUERY_MAX_LENGTH,
  EFFECTIVENESS_STATUSES,
  SEARCH_IN_SCOPES,
  type BrowseCatalogInput,
  type BrowseCatalogOutput,
  type BrowseCatalogSort,
  type CatalogDocTypeInput,
  type CatalogFacetBucket,
  type DocumentJurisdictionScope,
  type EffectivenessStatus,
  type EvidencePack,
  type ExcerptHighlight,
  type JurisdictionScope,
  type QualityTier,
  type SearchInScope,
  type SearchLawsParams,
  type VietnamProvinceCode,
} from "./types.js";

export const DEFAULT_LAW_BASE_URL = DEFAULT_BASE_URL;

const VALID_EFFECTIVENESS_STATUSES = new Set<EffectivenessStatus>(
  EFFECTIVENESS_STATUSES
);

const VALID_CATALOG_SORTS = new Set<BrowseCatalogSort>([
  "issued_desc",
  "effective_desc",
  "doc_number_asc",
]);

const VALID_QUALITY_TIERS = new Set<QualityTier>(["bronze", "silver", "gold"]);

const VALID_JURISDICTION_SCOPES = new Set<JurisdictionScope>([
  "central",
  "provincial",
  "all",
]);

const VALID_SEARCH_IN_SCOPES = new Set<SearchInScope>(SEARCH_IN_SCOPES);

const VALID_CATALOG_DOC_TYPES = new Set<CatalogDocTypeInput>(
  CATALOG_DOC_TYPE_INPUT_VALUES
);

const CATALOG_ALLOWED_FLAGS = new Set([
  "q",
  "query",
  "domain",
  "doc-type",
  "scope",
  "province",
  "as-of",
  "status",
  "issuer",
  "year",
  "sort",
  "page",
  "limit",
  "base-url",
  "api-key",
  "api-key-env",
  "json",
]);

const SEARCH_ALLOWED_FLAGS = new Set([
  "query",
  "as-of",
  "domain",
  "doc-type",
  "status",
  "issuer",
  "year",
  "search-in",
  "scope",
  "province",
  "min-tier",
  "limit",
  "base-url",
  "api-key",
  "api-key-env",
  "json",
]);

export interface ParsedCliArgs {
  positional: string[];
  flags: Record<string, string>;
  flagValues: Record<string, string[]>;
  missingValueFlags: Set<string>;
}

interface QueryIoContext {
  json: boolean;
  baseUrl: string;
  asOfDate?: string;
  limit?: number;
  apiKeyEnv: string;
  explicitApiKey?: string;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
}

function createSecretRedactor(
  secrets: Array<string | undefined>
): (text: string) => string {
  const literals = Array.from(
    new Set(
      secrets
        .flatMap((value) => (value ? [value, value.trim()] : []))
        .filter((value) => value.length >= 4)
    )
  ).sort((a, b) => b.length - a.length);

  return (text: string): string => {
    let out = text
      .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
      .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]");
    for (const secret of literals) {
      out = out.replaceAll(secret, "[REDACTED]");
    }
    return out;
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

interface SharedFilterFlags {
  doc_type?: CatalogDocTypeInput;
  status?: EffectivenessStatus;
  issuer?: string;
  year?: number;
}

function parseSharedFilterFlags(
  parsed: ParsedCliArgs,
  stderr: (line: string) => void
): SharedFilterFlags | null {
  const out: SharedFilterFlags = {};

  const rawDocType = parsed.flags["doc-type"];
  if (rawDocType !== undefined) {
    const docType = parseEnumValue(rawDocType, VALID_CATALOG_DOC_TYPES);
    if (!docType) {
      stderr(
        `Error: invalid --doc-type "${rawDocType}". Expected a canonical code (e.g. luat, nd, tt, qd, cv) or snake_case alias (e.g. nghi_dinh, thong_tu).`
      );
      return null;
    }
    out.doc_type = docType;
  }

  const rawStatus = parsed.flags["status"];
  if (rawStatus !== undefined) {
    const status = parseEnumValue(rawStatus, VALID_EFFECTIVENESS_STATUSES);
    if (!status) {
      stderr(
        "Error: --status must be one of: effective, amended, expired, not_yet_effective."
      );
      return null;
    }
    out.status = status;
  }

  const rawIssuer = parsed.flags["issuer"];
  if (rawIssuer !== undefined) {
    const trimmed = rawIssuer.trim();
    if (trimmed.length === 0) {
      stderr("Error: --issuer requires a non-empty value.");
      return null;
    }
    if (trimmed.length > 120) {
      stderr("Error: --issuer must be at most 120 characters.");
      return null;
    }
    out.issuer = trimmed;
  }

  const rawYear = parsed.flags["year"];
  if (rawYear !== undefined) {
    const year = parseIntInRange(rawYear, 1945, 2100);
    if (year === null) {
      stderr("Error: --year must be an integer between 1945 and 2100.");
      return null;
    }
    out.year = year;
  }

  return out;
}

function parseJurisdictionFlags(
  parsed: ParsedCliArgs,
  stderr: (line: string) => void
): { scope?: JurisdictionScope; province?: string } | null {
  let scope: JurisdictionScope | undefined;
  const rawScope = parsed.flags["scope"];
  if (rawScope !== undefined) {
    const parsedScope = parseEnumValue(rawScope, VALID_JURISDICTION_SCOPES);
    if (!parsedScope) {
      stderr("Error: --scope must be one of: central, provincial, all.");
      return null;
    }
    scope = parsedScope;
  }

  let province: string | undefined;
  const rawProvince = parsed.flags["province"];
  if (rawProvince !== undefined) {
    const trimmed = rawProvince.trim();
    if (trimmed.length === 0) {
      stderr("Error: --province requires a non-empty value.");
      return null;
    }
    if (trimmed.length > 120) {
      stderr("Error: --province must be at most 120 characters.");
      return null;
    }
    province = trimmed;
  }

  if (scope === "central" && province !== undefined) {
    stderr("Error: --scope central cannot be combined with --province.");
    return null;
  }

  return {
    ...(scope !== undefined ? { scope } : {}),
    ...(province !== undefined ? { province } : {}),
  };
}

function prepareQueryIo(
  command: "catalog" | "search",
  parsed: ParsedCliArgs,
  allowedFlags: ReadonlySet<string>,
  io: CliIo
): QueryIoContext | null {
  const rawApiKeyEnv = parsed.flags["api-key-env"];
  const flagApiKey = !parsed.missingValueFlags.has("api-key")
    ? parsed.flags["api-key"]
    : undefined;
  const envApiKey =
    rawApiKeyEnv && !parsed.missingValueFlags.has("api-key-env")
      ? io.env[rawApiKeyEnv.trim()]
      : undefined;
  const redact = createSecretRedactor([
    flagApiKey,
    envApiKey,
    io.env[DEFAULT_API_KEY_ENV],
  ]);

  const stdout = (line: string): void => {
    io.stdout(redact(line));
  };
  const stderr = (line: string): void => {
    io.stderr(redact(line));
  };

  for (const key of Object.keys(parsed.flags)) {
    if (!allowedFlags.has(key)) {
      stderr(`Error: unknown option --${key} for ${command}.`);
      return null;
    }
  }

  for (const missing of parsed.missingValueFlags) {
    stderr(`Error: --${missing} requires a value.`);
    return null;
  }

  const rawJson = parsed.flags["json"];
  if (rawJson !== undefined && rawJson !== "true" && rawJson !== "false") {
    stderr(`Error: --json does not accept a value ("${rawJson}").`);
    return null;
  }
  const json = rawJson === "true";

  const rawBaseUrl = parsed.flags["base-url"] ?? DEFAULT_LAW_BASE_URL;
  if (rawBaseUrl.trim().length === 0 || !isAllowedEndpointUrl(rawBaseUrl)) {
    stderr(
      "Error: --base-url must use https:// or local loopback http://127.0.0.1 / http://localhost."
    );
    return null;
  }
  const baseUrl = rawBaseUrl.replace(/\/+$/, "");

  if (rawApiKeyEnv !== undefined && rawApiKeyEnv.trim().length === 0) {
    stderr("Error: --api-key-env requires a non-empty environment variable name.");
    return null;
  }
  const apiKeyEnv = rawApiKeyEnv?.trim() || DEFAULT_API_KEY_ENV;

  if (flagApiKey !== undefined && flagApiKey.trim().length === 0) {
    stderr("Error: --api-key requires a non-empty API key.");
    return null;
  }

  let asOfDate: string | undefined;
  if (parsed.flags["as-of"] !== undefined) {
    const parsedDate = parseIsoDate(parsed.flags["as-of"]);
    if (!parsedDate) {
      stderr(
        `Error: --as-of must be a valid YYYY-MM-DD date (got "${parsed.flags["as-of"]}").`
      );
      return null;
    }
    asOfDate = parsedDate;
  }

  let limit: number | undefined;
  if (parsed.flags["limit"] !== undefined) {
    const parsedLimit = parseIntInRange(parsed.flags["limit"], 1, 50);
    if (parsedLimit === null) {
      stderr("Error: --limit must be an integer between 1 and 50.");
      return null;
    }
    limit = parsedLimit;
  }

  return {
    json,
    baseUrl,
    ...(asOfDate !== undefined ? { asOfDate } : {}),
    ...(limit !== undefined ? { limit } : {}),
    apiKeyEnv,
    ...(flagApiKey !== undefined ? { explicitApiKey: flagApiKey.trim() } : {}),
    stdout,
    stderr,
  };
}

function resolveClient(
  ctx: QueryIoContext,
  io: CliIo
): DosLawClient | null {
  const rawKey = ctx.explicitApiKey ?? io.env[ctx.apiKeyEnv];
  if (!rawKey || rawKey.trim().length === 0) {
    ctx.stderr(
      `Error: API key is required. Set ${ctx.apiKeyEnv} or pass --api-key <key>.`
    );
    return null;
  }
  return new DosLawClient({
    apiKey: rawKey.trim(),
    baseUrl: ctx.baseUrl,
    ...(io.fetch ? { fetch: io.fetch } : {}),
  });
}

function formatApiError(command: "catalog" | "search", err: unknown): string {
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

function truncateSingleLine(text: string, maxLen = 240): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLen) {
    return normalized;
  }
  return `${normalized.slice(0, maxLen - 3)}...`;
}

function formatFacetBuckets(
  buckets: readonly CatalogFacetBucket[] | undefined,
  maxBuckets = 8
): string {
  if (!Array.isArray(buckets) || buckets.length === 0) {
    return "";
  }
  const shown = buckets
    .slice(0, maxBuckets)
    .map((bucket) =>
      bucket.label && bucket.label !== bucket.key
        ? `${bucket.key} (${bucket.label}: ${bucket.count})`
        : `${bucket.key} (${bucket.count})`
    );
  const remaining = buckets.length - shown.length;
  return remaining > 0 ? `${shown.join(", ")}, +${remaining} more` : shown.join(", ");
}

function formatJurisdictionMeta(item: {
  jurisdiction_scope?: DocumentJurisdictionScope;
  province_code?: VietnamProvinceCode | null;
  province_name?: string | null;
}): string[] {
  const parts: string[] = [];
  if (item.jurisdiction_scope) {
    parts.push(`Scope: ${item.jurisdiction_scope}`);
  }
  if (item.province_name && item.province_code && item.province_name !== item.province_code) {
    parts.push(`Province: ${item.province_name} (${item.province_code})`);
  } else if (item.province_name) {
    parts.push(`Province: ${item.province_name}`);
  } else if (item.province_code) {
    parts.push(`Province: ${item.province_code}`);
  }
  return parts;
}

function extractHighlightSnippets(
  excerpt: string,
  highlights: readonly ExcerptHighlight[] | undefined
): string[] {
  if (!Array.isArray(highlights) || highlights.length === 0 || !excerpt) {
    return [];
  }
  const snippets: string[] = [];
  const seen = new Set<string>();
  for (const span of highlights) {
    if (
      !span ||
      !Number.isInteger(span.start) ||
      !Number.isInteger(span.end) ||
      span.start < 0 ||
      span.end <= span.start ||
      span.end > excerpt.length
    ) {
      continue;
    }
    const snippet = truncateSingleLine(excerpt.slice(span.start, span.end), 80);
    if (snippet && !seen.has(snippet)) {
      seen.add(snippet);
      snippets.push(snippet);
    }
  }
  return snippets;
}

/**
 * Formats a `BrowseCatalogOutput` response into a concise terminal summary.
 */
export function formatCatalogSummary(output: BrowseCatalogOutput): string {
  const items = Array.isArray(output.items) ? output.items : [];
  const page = output.pagination?.page ?? 1;
  const limit = output.pagination?.limit ?? items.length;
  const totalItems = output.pagination?.total_items ?? items.length;
  const totalPages = output.pagination?.total_pages ?? 0;
  const totalDocs = output.facets?.total_documents ?? totalItems;

  const lines: string[] = [
    `Legal Catalog (as of ${output.as_of_date}) — ${totalDocs} total document(s) (page ${page}/${totalPages}, limit ${limit}, matching ${totalItems})`,
  ];

  if (output.degraded === true) {
    lines.push(
      "Warning: catalog response is degraded (partial/fallback results; Cache-Control: no-store)."
    );
  }

  if (items.length === 0) {
    lines.push("", "No matching documents found.");
  } else {
    lines.push("", "Items:");
    items.forEach((item, index) => {
      const typeLabel = item.doc_type_label || item.doc_type;
      lines.push(
        `  ${index + 1}. [${typeLabel}] ${item.doc_number} | ${item.effectiveness_status} | ${item.title}`
      );
      lines.push(
        `     URI: ${item.doc_uri} | Issuer: ${item.issuer} | Tier: ${item.quality_tier}`
      );
      const details: string[] = [...formatJurisdictionMeta(item)];
      if (item.issued_date) {
        details.push(`Issued: ${item.issued_date}`);
      }
      if (item.effective_date) {
        details.push(`Effective: ${item.effective_date}`);
      }
      if (Array.isArray(item.domains) && item.domains.length > 0) {
        details.push(`Domains: ${item.domains.join(", ")}`);
      }
      if (item.official_url) {
        details.push(`URL: ${item.official_url}`);
      }
      if (details.length > 0) {
        lines.push(`     ${details.join(" | ")}`);
      }
    });
  }

  const domainFacets = formatFacetBuckets(output.facets?.counts_by_domain);
  const docTypeFacets = formatFacetBuckets(output.facets?.counts_by_doc_type);
  const scopeFacets = formatFacetBuckets(output.facets?.counts_by_scope);
  const provinceFacets = formatFacetBuckets(output.facets?.counts_by_province);
  if (domainFacets || docTypeFacets || scopeFacets || provinceFacets) {
    lines.push("");
    if (domainFacets) {
      lines.push(`Top domains: ${domainFacets}`);
    }
    if (docTypeFacets) {
      lines.push(`Top doc types: ${docTypeFacets}`);
    }
    if (scopeFacets) {
      lines.push(`Top scopes: ${scopeFacets}`);
    }
    if (provinceFacets) {
      lines.push(`Top provinces: ${provinceFacets}`);
    }
  }

  return lines.join("\n");
}

/**
 * Formats an `EvidencePack` search response into a concise terminal summary.
 */
export function formatSearchSummary(pack: EvidencePack): string {
  const evidence = Array.isArray(pack.evidence) ? pack.evidence : [];
  const lines: string[] = [
    `Legal Search (as of ${pack.query_as_of_date}) — mode: ${pack.answer_mode} | confidence: ${pack.confidence} | ${evidence.length} evidence item(s)`,
  ];

  if (evidence.length === 0) {
    lines.push("", "No matching legal evidence found.");
  } else {
    lines.push("", "Citations:");
    evidence.forEach((item, index) => {
      const typeLabel = item.doc_type_label || item.doc_type;
      const typePrefix = typeLabel ? `[${typeLabel}] ` : "";
      const titleSuffix = item.title ? ` — ${item.title}` : "";
      lines.push(
        `  ${index + 1}. ${typePrefix}${item.doc_number} | ${item.effectiveness_at_date} | ${item.quality_tier}${titleSuffix}`
      );
      lines.push(`     Node URI: ${item.node_uri}`);
      if (item.breadcrumb) {
        lines.push(`     Section: ${item.breadcrumb}`);
      }
      const meta: string[] = [];
      if (Array.isArray(item.valid_range) && item.valid_range.length >= 2) {
        meta.push(
          `Valid: ${item.valid_range[0]} .. ${item.valid_range[1] ?? "present"}`
        );
      }
      if (item.issuer) {
        meta.push(`Issuer: ${item.issuer}`);
      }
      if (Array.isArray(item.domains) && item.domains.length > 0) {
        meta.push(`Domains: ${item.domains.join(", ")}`);
      }
      meta.push(...formatJurisdictionMeta(item));
      if (meta.length > 0) {
        lines.push(`     ${meta.join(" | ")}`);
      }
      lines.push(`     Excerpt: ${truncateSingleLine(item.excerpt)}`);
      const highlights = extractHighlightSnippets(item.excerpt, item.highlights);
      if (highlights.length > 0) {
        lines.push(
          `     Highlights: ${highlights.map((h) => `"${h}"`).join(", ")}`
        );
      }
      if (
        Array.isArray(item.related_modifications) &&
        item.related_modifications.length > 0
      ) {
        const mods = item.related_modifications
          .slice(0, 3)
          .map(
            (mod) =>
              `${mod.relation_type} ${mod.target_doc} (${mod.effective_from})`
          );
        const extra =
          item.related_modifications.length > 3
            ? `, +${item.related_modifications.length - 3} more`
            : "";
        lines.push(`     Modifications: ${mods.join("; ")}${extra}`);
      }
      if (item.official_url) {
        lines.push(`     Official URL: ${item.official_url}`);
      }
    });
  }

  if (Array.isArray(pack.wiki_context) && pack.wiki_context.length > 0) {
    lines.push("", "Wiki context:");
    for (const wiki of pack.wiki_context) {
      lines.push(
        `  - ${wiki.title} (${wiki.slug}, ${wiki.verification_status}, as of ${wiki.as_of_date}): ${truncateSingleLine(wiki.summary_excerpt, 160)}`
      );
    }
  }

  if (Array.isArray(pack.warnings) && pack.warnings.length > 0) {
    lines.push("", "Warnings:");
    for (const warning of pack.warnings) {
      lines.push(`  - ${warning}`);
    }
  }

  return lines.join("\n");
}

/**
 * Executes the `dos-law-check catalog` subcommand.
 */
export async function runCatalogCommand(
  parsed: ParsedCliArgs,
  io: CliIo
): Promise<number> {
  const ctx = prepareQueryIo("catalog", parsed, CATALOG_ALLOWED_FLAGS, io);
  if (!ctx) {
    return 1;
  }

  if (parsed.positional.length > 1) {
    ctx.stderr(
      `Error: unexpected argument "${parsed.positional[1]}" for catalog (quote multi-word queries, e.g. dos-law-check catalog "hóa đơn điện tử").`
    );
    return 1;
  }

  const suppliedQueries: string[] = [];
  if (parsed.positional[0] !== undefined) {
    suppliedQueries.push(parsed.positional[0]);
  }
  if (parsed.flagValues["q"]) {
    suppliedQueries.push(...parsed.flagValues["q"]);
  }
  if (parsed.flagValues["query"]) {
    suppliedQueries.push(...parsed.flagValues["query"]);
  }

  const params: BrowseCatalogInput = {};
  if (suppliedQueries.length > 0) {
    const trimmedQueries = suppliedQueries.map((value) => value.trim());
    if (new Set(trimmedQueries).size > 1) {
      ctx.stderr(
        "Error: conflicting catalog query values supplied; pass only one of [query], --q, or --query."
      );
      return 1;
    }
    const queryText = trimmedQueries[0]!;
    if (queryText.length > CATALOG_QUERY_MAX_LENGTH) {
      ctx.stderr(
        `Error: catalog query must be at most ${CATALOG_QUERY_MAX_LENGTH} characters.`
      );
      return 1;
    }
    if (queryText.length > 0) {
      params.q = queryText;
    }
  }
  if (ctx.asOfDate !== undefined) {
    params.as_of_date = ctx.asOfDate;
  }
  if (ctx.limit !== undefined) {
    params.limit = ctx.limit;
  }

  const rawDomain = parsed.flags["domain"];
  if (rawDomain !== undefined) {
    const trimmed = rawDomain.trim();
    if (trimmed.length === 0) {
      ctx.stderr("Error: --domain requires a non-empty value.");
      return 1;
    }
    params.domain = trimmed;
  }

  const sharedFilters = parseSharedFilterFlags(parsed, ctx.stderr);
  if (!sharedFilters) {
    return 1;
  }
  if (sharedFilters.doc_type !== undefined) {
    params.doc_type = sharedFilters.doc_type;
  }
  if (sharedFilters.status !== undefined) {
    params.status = sharedFilters.status;
  }
  if (sharedFilters.issuer !== undefined) {
    params.issuer = sharedFilters.issuer;
  }
  if (sharedFilters.year !== undefined) {
    params.year = sharedFilters.year;
  }

  const rawSort = parsed.flags["sort"];
  if (rawSort !== undefined) {
    const sort = parseEnumValue(rawSort, VALID_CATALOG_SORTS);
    if (!sort) {
      ctx.stderr(
        "Error: --sort must be one of: issued_desc, effective_desc, doc_number_asc."
      );
      return 1;
    }
    params.sort = sort;
  }

  const rawPage = parsed.flags["page"];
  if (rawPage !== undefined) {
    const page = parseIntInRange(rawPage, 1, 500);
    if (page === null) {
      ctx.stderr("Error: --page must be an integer between 1 and 500.");
      return 1;
    }
    params.page = page;
  }

  const jurisdiction = parseJurisdictionFlags(parsed, ctx.stderr);
  if (!jurisdiction) {
    return 1;
  }
  if (jurisdiction.scope !== undefined) {
    params.scope = jurisdiction.scope;
  }
  if (jurisdiction.province !== undefined) {
    params.province = jurisdiction.province;
  }

  const client = resolveClient(ctx, io);
  if (!client) {
    return 1;
  }

  try {
    const result = await client.browseCatalog(params);
    ctx.stdout(
      ctx.json ? JSON.stringify(result, null, 2) : formatCatalogSummary(result)
    );
    return 0;
  } catch (err) {
    ctx.stderr(formatApiError("catalog", err));
    return 1;
  }
}

/**
 * Executes the `dos-law-check search` subcommand.
 */
export async function runSearchCommand(
  parsed: ParsedCliArgs,
  io: CliIo
): Promise<number> {
  const ctx = prepareQueryIo("search", parsed, SEARCH_ALLOWED_FLAGS, io);
  if (!ctx) {
    return 1;
  }

  if (parsed.positional.length > 1) {
    ctx.stderr(
      `Error: unexpected argument "${parsed.positional[1]}" for search (quote multi-word queries, e.g. dos-law-check search "hóa đơn điện tử").`
    );
    return 1;
  }

  const posQuery = parsed.positional[0];
  const flagQuery = parsed.flags["query"];
  if (posQuery !== undefined && flagQuery !== undefined) {
    ctx.stderr(
      "Error: pass the search query either positionally or via --query, not both."
    );
    return 1;
  }

  const rawQuery = posQuery ?? flagQuery;
  if (rawQuery === undefined || rawQuery.trim().length === 0) {
    ctx.stderr(
      "Error: search requires a non-empty <query> argument or --query <text>."
    );
    return 1;
  }
  const query = rawQuery.trim();
  if (query.length > 1000) {
    ctx.stderr("Error: search query must be at most 1000 characters.");
    return 1;
  }

  const params: SearchLawsParams = { query };
  if (ctx.asOfDate !== undefined) {
    params.as_of_date = ctx.asOfDate;
  }
  if (ctx.limit !== undefined) {
    params.limit = ctx.limit;
  }

  const rawDomainFlags = parsed.flagValues["domain"];
  if (rawDomainFlags && rawDomainFlags.length > 0) {
    const domains: string[] = [];
    const seen = new Set<string>();
    for (const rawEntry of rawDomainFlags) {
      const parts = rawEntry.split(",").map((part) => part.trim());
      if (parts.some((part) => part.length === 0)) {
        ctx.stderr("Error: --domain values must be non-empty.");
        return 1;
      }
      for (const part of parts) {
        if (!seen.has(part)) {
          seen.add(part);
          domains.push(part);
        }
      }
    }
    if (domains.length > 20) {
      ctx.stderr("Error: --domain accepts at most 20 unique domain keys.");
      return 1;
    }
    params.domains = domains;
  }

  const sharedFilters = parseSharedFilterFlags(parsed, ctx.stderr);
  if (!sharedFilters) {
    return 1;
  }
  if (sharedFilters.doc_type !== undefined) {
    params.doc_type = sharedFilters.doc_type;
  }
  if (sharedFilters.status !== undefined) {
    params.status = sharedFilters.status;
  }
  if (sharedFilters.issuer !== undefined) {
    params.issuer = sharedFilters.issuer;
  }
  if (sharedFilters.year !== undefined) {
    params.year = sharedFilters.year;
  }

  const rawSearchIn = parsed.flags["search-in"];
  if (rawSearchIn !== undefined) {
    const searchIn = parseEnumValue(rawSearchIn, VALID_SEARCH_IN_SCOPES);
    if (!searchIn) {
      ctx.stderr(
        "Error: --search-in must be one of: all, number, title, content."
      );
      return 1;
    }
    params.search_in = searchIn;
  }

  const rawMinTier = parsed.flags["min-tier"];
  if (rawMinTier !== undefined) {
    const minTier = parseEnumValue(rawMinTier, VALID_QUALITY_TIERS);
    if (!minTier) {
      ctx.stderr("Error: --min-tier must be one of: bronze, silver, gold.");
      return 1;
    }
    params.min_tier = minTier;
  }

  const jurisdiction = parseJurisdictionFlags(parsed, ctx.stderr);
  if (!jurisdiction) {
    return 1;
  }
  if (jurisdiction.scope !== undefined) {
    params.scope = jurisdiction.scope;
  }
  if (jurisdiction.province !== undefined) {
    params.province = jurisdiction.province;
  }

  const client = resolveClient(ctx, io);
  if (!client) {
    return 1;
  }

  try {
    const pack = await client.searchLaws(params);
    ctx.stdout(
      ctx.json ? JSON.stringify(pack, null, 2) : formatSearchSummary(pack)
    );
    return 0;
  } catch (err) {
    ctx.stderr(formatApiError("search", err));
    return 1;
  }
}
