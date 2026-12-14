import type { DosLawClient } from "./client.js";
import {
  CATALOG_DOC_TYPE_INPUT_VALUES,
  EFFECTIVENESS_STATUSES,
  SEARCH_IN_SCOPES,
  type CatalogDocTypeInput,
  type CheckEffectivenessParams,
  type CheckObligationsParams,
  type CompareVersionsParams,
  type EffectivenessStatus,
  type GetArticleParams,
  type GetRecentChangesParams,
  type GetRelatedLawsParams,
  type GetWikiTopicParams,
  type JurisdictionScope,
  type LegalLocale,
  type QualityTier,
  type SearchInScope,
  type SearchLawsParams,
  type SubscribeChangesParams,
  type VerifyCitationParams,
} from "./types.js";

export type LawToolName =
  | "search_laws"
  | "get_article"
  | "get_law_as_of"
  | "check_effectiveness"
  | "compare_versions"
  | "get_related_laws"
  | "get_recent_changes"
  | "get_wiki_topic"
  | "verify_citation"
  | "check_obligations"
  | "subscribe_changes";

export interface LawToolDefinition {
  readonly name: LawToolName;
  readonly description: string;
  readonly tier: "free" | "paid";
  readonly readOnly: boolean;
  readonly inputSchema: Record<string, unknown>;
}

export interface LawToolFilterOptions {
  /** Include paid/tenant tools (`check_obligations`, `subscribe_changes`). Default: `true`. */
  includePaid?: boolean;
  /** Exclude mutating tools (`subscribe_changes`). Default: `false`. */
  readOnlyOnly?: boolean;
  /** Optional explicit subset of canonical tool names. */
  names?: readonly LawToolName[];
}

export interface OpenAiFunctionTool {
  type: "function";
  function: {
    name: LawToolName;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface AnthropicTool {
  name: LawToolName;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface GeminiTool {
  functionDeclarations: Array<{
    name: LawToolName;
    description: string;
    parameters: Record<string, unknown>;
  }>;
}

export interface LawToolEntry {
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
}

export const LAW_TOOL_DEFINITIONS: readonly LawToolDefinition[] = [
  {
    name: "search_laws",
    description:
      "Hybrid Vietnamese legal search (exact + FTS + vector + graph rerank) filtered by temporal validity.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["query"],
      properties: {
        query: {
          type: "string",
          minLength: 1,
          maxLength: 1000,
          description: "Natural language legal query or document/article citation.",
        },
        domains: {
          type: "array",
          maxItems: 20,
          items: { type: "string", minLength: 1 },
          description: "Optional legal domain slugs (e.g., ['tax', 'e-invoices', 'labor']).",
        },
        as_of_date: {
          type: "string",
          format: "date",
          description: "Point-in-time legal date (YYYY-MM-DD).",
        },
        min_tier: {
          type: "string",
          enum: ["bronze", "silver", "gold"],
          description: "Minimum data quality medallion tier.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 10,
        },
        scope: {
          type: "string",
          enum: ["central", "provincial", "all"],
          description:
            "Optional jurisdiction scope filter ('central' | 'provincial' | 'all'). Cannot be combined with province when scope is 'central'.",
        },
        province: {
          type: "string",
          minLength: 1,
          maxLength: 120,
          description:
            "Optional Vietnamese province slug (e.g., 'ho-chi-minh', 'ha-noi') or province name. Cannot be combined with scope='central'.",
        },
        doc_type: {
          type: "string",
          enum: [...CATALOG_DOC_TYPE_INPUT_VALUES],
          description:
            "Optional Vietnamese legal document type filter (15 canonical codes such as 'luat', 'nd', 'tt', 'qd' or 13 snake_case aliases such as 'nghi_dinh', 'thong_tu').",
        },
        status: {
          type: "string",
          enum: [...EFFECTIVENESS_STATUSES],
          description:
            "Optional point-in-time effectiveness status filter ('effective' | 'amended' | 'expired' | 'not_yet_effective').",
        },
        issuer: {
          type: "string",
          minLength: 1,
          maxLength: 120,
          description:
            "Optional issuing authority filter (e.g., 'Quốc hội', 'Chính phủ', 'Bộ Tài chính').",
        },
        year: {
          type: "integer",
          minimum: 1945,
          maximum: 2100,
          description: "Optional promulgation year filter (1945..2100).",
        },
        search_in: {
          type: "string",
          enum: [...SEARCH_IN_SCOPES],
          description:
            "Optional field scope restricting keyword matching ('all' | 'number' | 'title' | 'content').",
        },
      },
    },
  },
  {
    name: "get_article",
    description:
      "Fetch an exact legal clause/article by canonical ELI/AKN URI with hierarchy breadcrumbs and active amendments.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["node_uri"],
      properties: {
        node_uri: {
          type: "string",
          minLength: 8,
          maxLength: 256,
          description: "Canonical ELI/AKN URI (e.g., 'vn/nd/2020/123-nd-cp/art-10/cl-2').",
        },
        as_of_date: {
          type: "string",
          format: "date",
        },
      },
    },
  },
  {
    name: "get_law_as_of",
    description:
      "Reconstruct a point-in-time consolidated view of a legal document, explicitly marked synthesized vs official_consolidated.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["doc_uri", "as_of_date"],
      properties: {
        doc_uri: { type: "string", minLength: 8, maxLength: 256 },
        as_of_date: { type: "string", format: "date" },
        locale: {
          type: "string",
          enum: ["vi", "en"],
          description: "Optional response language ('vi' | 'en').",
        },
      },
    },
  },
  {
    name: "check_effectiveness",
    description:
      "Deterministic point-in-time effectiveness and amendment/repeal validity check for a document or node URI.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["doc_uri_or_node_uri", "as_of_date"],
      properties: {
        doc_uri_or_node_uri: { type: "string", minLength: 8, maxLength: 256 },
        as_of_date: { type: "string", format: "date" },
      },
    },
  },
  {
    name: "compare_versions",
    description:
      "Structured clause-level diff between two legal dates for a canonical node URI.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["node_uri", "date_a", "date_b"],
      properties: {
        node_uri: { type: "string", minLength: 8, maxLength: 256 },
        date_a: { type: "string", format: "date" },
        date_b: { type: "string", format: "date" },
      },
    },
  },
  {
    name: "get_related_laws",
    description:
      "Recursive PostgreSQL temporal knowledge graph traversal (amends, guides, repeals, exceptions).",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["doc_uri"],
      properties: {
        doc_uri: { type: "string", minLength: 8, maxLength: 256 },
        relation_types: {
          type: "array",
          maxItems: 9,
          items: {
            type: "string",
            enum: [
              "amends",
              "replaces",
              "repeals",
              "partially_repeals",
              "guides",
              "implements",
              "cites",
              "exception_to",
              "suspends",
            ],
          },
        },
        depth: {
          type: "integer",
          minimum: 1,
          maximum: 3,
          default: 1,
        },
      },
    },
  },
  {
    name: "get_recent_changes",
    description:
      "List newly published, amended, repealed, or soon-to-take-effect legal provisions.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["since_date"],
      properties: {
        since_date: { type: "string", format: "date" },
        domains: {
          type: "array",
          maxItems: 20,
          items: { type: "string", minLength: 1 },
        },
        impact_level: {
          type: "string",
          enum: ["low", "medium", "high", "critical"],
        },
      },
    },
  },
  {
    name: "get_wiki_topic",
    description:
      "Fetch a derived Legal Wiki synthesis with grounded immutable version_id citations.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["slug_or_query"],
      properties: {
        slug_or_query: { type: "string", minLength: 1, maxLength: 500 },
        include_stale: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "verify_citation",
    description:
      "Anti-hallucination citation verifier checking existence, point-in-time effectiveness, and claim support.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["claim_text", "cited_doc_number"],
      properties: {
        claim_text: { type: "string", minLength: 1, maxLength: 4000 },
        cited_doc_number: { type: "string", minLength: 1, maxLength: 128 },
        cited_article: { type: "string", minLength: 1, maxLength: 128 },
        as_of_date: { type: "string", format: "date" },
      },
    },
  },
  {
    name: "check_obligations",
    description:
      "Query human_approved deterministic Compliance Rules for filing deadlines, tax thresholds, and statutory obligations.",
    tier: "paid",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["entity_profile", "period_ym"],
      properties: {
        entity_profile: {
          type: "object",
          additionalProperties: false,
          required: ["entity_type"],
          properties: {
            entity_type: {
              type: "string",
              enum: ["sme", "hkd", "llc", "jsc", "fdi", "individual", "other"],
            },
            industry_code: { type: "string", minLength: 1 },
            annual_revenue_vnd: { type: "number", minimum: 0 },
            employee_count: { type: "integer", minimum: 0 },
            region_code: { type: "string", minLength: 1 },
            tax_method: {
              type: "string",
              enum: ["deduction", "direct", "presumptive"],
            },
          },
        },
        period_ym: {
          type: "string",
          pattern: "^[0-9]{4}-(0[1-9]|1[0-2])$",
        },
      },
    },
  },
  {
    name: "subscribe_changes",
    description:
      "Register Legal Watch webhook notifications for the server-verified authenticated tenant (tenant_org_id is strictly server-bound; webhook_url enforces HTTPS-only + SSRF blocking).",
    tier: "paid",
    readOnly: false,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domains", "webhook_url"],
      properties: {
        domains: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: { type: "string", minLength: 1 },
        },
        doc_uris: {
          type: "array",
          maxItems: 100,
          items: { type: "string", minLength: 8, maxLength: 256 },
        },
        entity_profile_id: {
          type: "string",
          format: "uuid",
        },
        webhook_url: {
          type: "string",
          format: "uri",
          pattern: "^https://",
        },
      },
    },
  },
];

function cloneSchema(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => cloneSchema(item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = cloneSchema(v);
    }
    return out;
  }
  return value;
}

function sanitizeGeminiSchema(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeGeminiSchema(item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "additionalProperties") {
        continue;
      }
      out[k] = sanitizeGeminiSchema(v);
    }
    return out;
  }
  return value;
}

export function getLawToolDefinitions(
  options?: LawToolFilterOptions
): LawToolDefinition[] {
  const includePaid = options?.includePaid ?? true;
  const readOnlyOnly = options?.readOnlyOnly ?? false;
  const allowedNames = options?.names ? new Set(options.names) : null;

  return LAW_TOOL_DEFINITIONS.filter((def) => {
    if (!includePaid && def.tier === "paid") return false;
    if (readOnlyOnly && !def.readOnly) return false;
    if (allowedNames && !allowedNames.has(def.name)) return false;
    return true;
  }).map((def) => ({
    ...def,
    inputSchema: cloneSchema(def.inputSchema) as Record<string, unknown>,
  }));
}

export function toOpenAiTools(
  options?: LawToolFilterOptions
): OpenAiFunctionTool[] {
  return getLawToolDefinitions(options).map((def) => ({
    type: "function",
    function: {
      name: def.name,
      description: def.description,
      parameters: def.inputSchema,
    },
  }));
}

export function toAnthropicTools(
  options?: LawToolFilterOptions
): AnthropicTool[] {
  return getLawToolDefinitions(options).map((def) => ({
    name: def.name,
    description: def.description,
    input_schema: def.inputSchema,
  }));
}

export function toGeminiTools(options?: LawToolFilterOptions): GeminiTool[] {
  return [
    {
      functionDeclarations: getLawToolDefinitions(options).map((def) => ({
        name: def.name,
        description: def.description,
        parameters: sanitizeGeminiSchema(def.inputSchema) as Record<
          string,
          unknown
        >,
      })),
    },
  ];
}

export function createLawToolExecutor(
  client: DosLawClient,
  options?: LawToolFilterOptions
): (name: string, args: Record<string, unknown>) => Promise<unknown> {
  const allowed = new Set<string>(
    getLawToolDefinitions(options).map((d) => d.name)
  );

  return async (name: string, args: Record<string, unknown>) => {
    if (!allowed.has(name)) {
      throw new Error(`Disallowed or unknown DOS Law tool: ${name}`);
    }
    switch (name as LawToolName) {
      case "search_laws":
        return client.searchLaws({
          query: args["query"] as string,
          ...(args["domains"] !== undefined && args["domains"] !== null
            ? { domains: args["domains"] as string[] }
            : {}),
          ...(args["as_of_date"] !== undefined && args["as_of_date"] !== null
            ? { as_of_date: args["as_of_date"] as string }
            : {}),
          ...(args["min_tier"] !== undefined && args["min_tier"] !== null
            ? { min_tier: args["min_tier"] as QualityTier }
            : {}),
          ...(args["limit"] !== undefined && args["limit"] !== null
            ? { limit: args["limit"] as number }
            : {}),
          ...(args["scope"] !== undefined && args["scope"] !== null
            ? { scope: args["scope"] as JurisdictionScope }
            : {}),
          ...(args["province"] !== undefined && args["province"] !== null
            ? { province: args["province"] as string }
            : {}),
          ...(args["doc_type"] !== undefined && args["doc_type"] !== null
            ? { doc_type: args["doc_type"] as CatalogDocTypeInput }
            : {}),
          ...(args["status"] !== undefined && args["status"] !== null
            ? { status: args["status"] as EffectivenessStatus }
            : {}),
          ...(args["issuer"] !== undefined && args["issuer"] !== null
            ? { issuer: args["issuer"] as string }
            : {}),
          ...(args["year"] !== undefined && args["year"] !== null
            ? { year: args["year"] as number }
            : {}),
          ...(args["search_in"] !== undefined && args["search_in"] !== null
            ? { search_in: args["search_in"] as SearchInScope }
            : {}),
        });
      case "get_article":
        return client.getArticle(args as unknown as GetArticleParams);
      case "get_law_as_of":
        return client.getLawAsOf({
          doc_uri: args["doc_uri"] as string,
          as_of_date: args["as_of_date"] as string,
          ...(args["locale"] !== undefined && args["locale"] !== null
            ? { locale: args["locale"] as LegalLocale }
            : {}),
        });
      case "check_effectiveness":
        return client.checkEffectiveness(
          args as unknown as CheckEffectivenessParams
        );
      case "compare_versions":
        return client.compareVersions(args as unknown as CompareVersionsParams);
      case "get_related_laws":
        return client.getRelatedLaws(args as unknown as GetRelatedLawsParams);
      case "get_recent_changes":
        return client.getRecentChanges(
          args as unknown as GetRecentChangesParams
        );
      case "get_wiki_topic":
        return client.getWikiTopic(args as unknown as GetWikiTopicParams);
      case "verify_citation":
        return client.verifyCitation(args as unknown as VerifyCitationParams);
      case "check_obligations":
        return client.checkObligations(
          args as unknown as CheckObligationsParams
        );
      case "subscribe_changes":
        // Explicit pick guarantees tenant_org_id is never forwarded.
        return client.subscribeChanges({
          domains: args["domains"] as SubscribeChangesParams["domains"],
          webhook_url: args["webhook_url"] as string,
          ...(args["doc_uris"] !== undefined
            ? { doc_uris: args["doc_uris"] as string[] }
            : {}),
          ...(args["entity_profile_id"] !== undefined
            ? { entity_profile_id: args["entity_profile_id"] as string }
            : {}),
        });
    }
  };
}

/**
 * Returns a framework-agnostic map of `{ description, inputSchema, execute }`
 * entries ready to wrap with Vercel AI SDK `tool({ description, inputSchema: jsonSchema(def.inputSchema), execute })`
 * or custom agent loops.
 */
export function createLawToolMap(
  client: DosLawClient,
  options?: LawToolFilterOptions
): Record<string, LawToolEntry> {
  const executor = createLawToolExecutor(client, options);
  const map: Record<string, LawToolEntry> = {};
  for (const def of getLawToolDefinitions(options)) {
    map[def.name] = {
      description: def.description,
      inputSchema: def.inputSchema,
      execute: (args) => executor(def.name, args),
    };
  }
  return map;
}
