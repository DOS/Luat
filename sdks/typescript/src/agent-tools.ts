import type { DosLawClient } from "./client.js";
import {
  CASE_LAW_DOMAINS,
  CASE_LAW_STATUSES,
  CATALOG_DOC_TYPE_INPUT_VALUES,
  EFFECTIVENESS_STATUSES,
  HS_CODE_LEVELS,
  HS_TARIFF_REGIMES,
  INVOICE_TYPES,
  PROCEDURE_LEVELS,
  SEARCH_IN_SCOPES,
  TEMPLATE_SOURCE_FILTERS,
  TEMPLATE_STATUS_FILTERS,
  PIT_BHXH_REGIONS,
  PIT_BHXH_WORKER_TYPES,
  PIT_TAX_RESIDENCIES,
  VAT_CUTOVER_CATEGORIES,
  VAT_TAX_METHODS,
  VAT_TRANSACTION_TYPES,
  type CaseLawDomain,
  type CaseLawStatus,
  type CatalogDocTypeInput,
  type CheckEffectivenessParams,
  type CheckObligationsParams,
  type CompareVersionsParams,
  type EffectivenessStatus,
  type EntityProfile,
  type GetArticleParams,
  type GetRecentChangesParams,
  type GetRelatedLawsParams,
  type GetWikiTopicParams,
  type HsCodeLevel,
  type HsTariffRegime,
  type InvoiceType,
  type JurisdictionScope,
  type LegalLocale,
  type ProcedureLevel,
  type QualityTier,
  type SearchInScope,
  type SearchLawsParams,
  type SubscribeChangesParams,
  type TemplateSourceFilter,
  type TemplateStatusFilter,
  type VerifyCitationParams,
  type WatchDeliveryMode,
  type WatchSubscriptionScope,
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
  | "subscribe_changes"
  | "assess_regulatory_impact"
  | "search_precedents"
  | "get_precedent"
  | "search_templates"
  | "get_template"
  | "check_business_risk"
  | "check_invoice_vendor_risk"
  | "search_hs_codes"
  | "get_hs_tariff"
  | "search_procedures"
  | "get_procedure"
  | "screen_decree_141"
  | "screen_decree_441"
  | "check_vat_2027"
  | "check_pit_bhxh_2026";

export interface LawToolDefinition {
  readonly name: LawToolName;
  readonly description: string;
  readonly tier: "free" | "paid";
  readonly readOnly: boolean;
  readonly inputSchema: Record<string, unknown>;
}

export interface LawToolFilterOptions {
  /** Include paid/tenant tools (`check_obligations`, `subscribe_changes`, Business Risk tools). Default: `true`. */
  includePaid?: boolean;
  /** Exclude mutating tools (`subscribe_changes`). Default: `false`. */
  readOnlyOnly?: boolean;
  /** Include Business Risk MCP tools (`check_business_risk`, `check_invoice_vendor_risk`). Default: `true`. */
  includeBusinessRisk?: boolean;
  /** Include Regulatory Impact Assessment MCP tool (`assess_regulatory_impact`). Default: `true`. */
  includeRegulatoryImpact?: boolean;
  /** Include Supreme Court Precedents (Án lệ) MCP tools (`search_precedents`, `get_precedent`). Default: `true`. */
  includeCaseLaw?: boolean;
  /** Include Official Legal Templates & Forms (Biểu mẫu pháp lý) MCP tools (`search_templates`, `get_template`). Default: `true`. */
  includeTemplates?: boolean;
  /** Include Vietnam HS Code & FTA Tariff Lookup MCP tools (`search_hs_codes`, `get_hs_tariff`). Default: `true`. */
  includeHsTariff?: boolean;
  /** Include Vietnamese Administrative Procedures (TTHC) MCP tools (`search_procedures`, `get_procedure`). Default: `true`. */
  includeProcedures?: boolean;
  /** Include deterministic compliance screener MCP tools (`screen_decree_141`, `screen_decree_441`, `check_vat_2027`, `check_pit_bhxh_2026`). Default: `true`. */
  includeComplianceScreeners?: boolean;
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
      "Register Legal Watch in-app and optional HTTPS webhook notifications for the server-verified authenticated tenant (tenant_org_id is strictly server-bound; webhook_url enforces HTTPS-only + SSRF blocking).",
    tier: "paid",
    readOnly: false,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        domains: {
          type: "array",
          maxItems: 20,
          default: [],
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
          type: ["string", "null"],
          format: "uri",
          pattern: "^https://",
        },
        subscription_scope: {
          type: "string",
          enum: ["legal", "business_risk_mst", "both"],
        },
        delivery_mode: {
          type: "string",
          enum: ["in_app_only", "webhook"],
        },
      },
      anyOf: [
        {
          required: ["domains"],
          properties: {
            domains: { minItems: 1 },
          },
        },
        {
          required: ["doc_uris"],
          properties: {
            doc_uris: { minItems: 1 },
          },
        },
        {
          required: ["subscription_scope"],
          properties: {
            subscription_scope: { const: "business_risk_mst" },
          },
        },
      ],
      allOf: [
        {
          if: {
            required: ["delivery_mode"],
            properties: {
              delivery_mode: { const: "webhook" },
            },
          },
          then: {
            required: ["webhook_url"],
            properties: {
              webhook_url: { type: "string" },
            },
          },
        },
        {
          if: {
            required: ["delivery_mode"],
            properties: {
              delivery_mode: { const: "in_app_only" },
            },
          },
          then: {
            properties: {
              webhook_url: { type: "null" },
            },
          },
        },
      ],
    },
  },
];

export const BUSINESS_RISK_LAW_TOOL_DEFINITIONS: readonly LawToolDefinition[] = [
  {
    name: "check_business_risk",
    description:
      "Look up official Vietnamese taxpayer registration status (MST/HKD) and CAPTCHA-free public risk bulletins (Tax, BHXH, Procurement) with full evidence provenance and 1-click official deep links.",
    tier: "paid",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["tax_code"],
      properties: {
        tax_code: {
          type: "string",
          pattern: "^(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})$",
          description:
            "Vietnamese tax code: 10-digit enterprise MST, 10-3 branch MST, or 12-digit CCCD household business (HKD) tax code.",
        },
        include_industries: {
          type: "boolean",
          default: false,
          description: "Include VSIC industry classifications when available.",
        },
        include_fuzzy_matches: {
          type: "boolean",
          default: false,
          description:
            "Include normalized name/address fuzzy candidates alongside exact MST matches.",
        },
        force_refresh: {
          type: "boolean",
          default: false,
          description:
            "Bypass short-lived lookup cache and re-query upstream registry.",
        },
      },
    },
  },
  {
    name: "check_invoice_vendor_risk",
    description:
      "Evaluate point-in-time Vietnamese e-invoice vendor legal risk against historical tax notice windows and Gate 4 human-approved statutory thresholds (Decree 125/2020, Law 48/2024, Law 108/2025).",
    tier: "paid",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["tax_code", "invoice_date"],
      properties: {
        tax_code: {
          type: "string",
          pattern: "^(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})$",
          description:
            "Seller Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD).",
        },
        invoice_date: {
          type: "string",
          format: "date",
          description: "Invoice issuance date in YYYY-MM-DD format.",
        },
        invoice_amount_vnd: {
          type: "number",
          minimum: 0,
          description: "Optional single-invoice gross amount in VND.",
        },
        same_day_total_vnd: {
          type: "number",
          minimum: 0,
          description:
            "Optional cumulative same-day purchase total from the same seller in VND.",
        },
        invoice_type: {
          type: "string",
          enum: [...INVOICE_TYPES],
          description: "Optional Vietnamese e-invoice category.",
        },
      },
    },
  },
];

export const ASSESS_REGULATORY_IMPACT_TOOL_DEFINITION: LawToolDefinition = {
  name: "assess_regulatory_impact",
  description:
    "Deterministic before-vs-after regulatory impact assessment correlating clause-level legal diffs between date_a and date_b with human_approved compliance obligation deltas (always human_review_required: true).",
  tier: "paid",
  readOnly: true,
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["date_a", "date_b"],
    properties: {
      node_uri: {
        type: "string",
        minLength: 8,
        maxLength: 256,
        description:
          "Canonical ELI/AKN legal node URI (e.g., 'vn/nd/2020/123-nd-cp/art-10'). Provide node_uri or doc_uri.",
      },
      doc_uri: {
        type: "string",
        minLength: 8,
        maxLength: 256,
        description:
          "Canonical ELI/AKN legal document URI (e.g., 'vn/nd/2020/123-nd-cp'). Provide node_uri or doc_uri.",
      },
      date_a: {
        type: "string",
        format: "date",
        description: "Baseline comparison date (YYYY-MM-DD, must be <= date_b).",
      },
      date_b: {
        type: "string",
        format: "date",
        description: "Target comparison date (YYYY-MM-DD, must be >= date_a).",
      },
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
      entity_profile_id: {
        type: "string",
        format: "uuid",
        description: "Saved tenant entity profile UUID.",
      },
      project_id: {
        type: "string",
        format: "uuid",
        description: "Saved tenant project UUID.",
      },
      domains: {
        type: "array",
        maxItems: 20,
        items: { type: "string", minLength: 1 },
        description: "Optional legal domain slugs to scope obligation correlation.",
      },
    },
    allOf: [
      {
        anyOf: [{ required: ["node_uri"] }, { required: ["doc_uri"] }],
      },
      {
        anyOf: [
          { required: ["entity_profile"] },
          { required: ["entity_profile_id"] },
          { required: ["project_id"] },
        ],
      },
    ],
  },
};

export const CASE_LAW_TOOL_DEFINITIONS: readonly LawToolDefinition[] = [
  {
    name: "search_precedents",
    description:
      "Search and filter official Vietnamese Supreme People's Court Precedents (Án lệ TANDTC) by keyword, legal domain, status (active/superseded/revoked), promulgation year, or linked statutory Canonical Document URI.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        q: {
          type: "string",
          minLength: 1,
          maxLength: 300,
          description: "Optional search keyword or phrase.",
        },
        domain: {
          type: "string",
          enum: [...CASE_LAW_DOMAINS],
          description: "Optional Case Law domain slug.",
        },
        status: {
          type: "string",
          enum: [...CASE_LAW_STATUSES],
          description: "Optional precedent lifecycle status.",
        },
        year: {
          type: "integer",
          minimum: 2000,
          maximum: 2100,
          description: "Optional 4-digit promulgation year.",
        },
        doc_uri: {
          type: "string",
          minLength: 8,
          maxLength: 256,
          description: "Optional linked statutory Canonical Document URI.",
        },
        page: {
          type: "integer",
          minimum: 1,
          maximum: 200,
          default: 1,
          description: "1-based page number.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 20,
          description: "Items per page (1..50).",
        },
      },
    },
  },
  {
    name: "get_precedent",
    description:
      "Retrieve the complete text, official anle.toaan.gov.vn source URL, lifecycle status, and linked statutory legal_bases for a Vietnamese Supreme People's Court Precedent (Án lệ TANDTC) by slug.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["slug"],
      properties: {
        slug: {
          type: "string",
          minLength: 1,
          maxLength: 160,
          pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          description: "Lowercase kebab-case ASCII precedent slug (e.g., an-le-so-01-2016-al).",
        },
      },
    },
  },
];

export const TEMPLATE_TOOL_DEFINITIONS: readonly LawToolDefinition[] = [
  {
    name: "search_templates",
    description:
      "Search and filter official Vietnamese Legal Templates & Forms (Biểu mẫu pháp lý) from National Public Service Portal procedures and statutory document appendices by keyword, domain, source_type, status, and point-in-time as_of_date.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        q: {
          type: "string",
          minLength: 1,
          maxLength: 200,
          description: "Optional search keyword or form code.",
        },
        domain: {
          type: "string",
          minLength: 1,
          maxLength: 160,
          description: "Optional legal domain filter.",
        },
        source_type: {
          type: "string",
          enum: [...TEMPLATE_SOURCE_FILTERS],
          default: "all",
          description:
            "Optional template source origin filter (all, curated_contract, procedure, or appendix).",
        },
        status: {
          type: "string",
          enum: [...TEMPLATE_STATUS_FILTERS],
          default: "all",
          description: "Optional point-in-time effectiveness status filter (all, valid, amended, or expired).",
        },
        as_of_date: {
          type: "string",
          format: "date",
          description: "Optional ISO date (YYYY-MM-DD) for point-in-time effectiveness evaluation.",
        },
        page: {
          type: "integer",
          minimum: 1,
          maximum: 1000,
          default: 1,
          description: "1-based page number (1..1000).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          default: 20,
          description: "Items per page (1..100).",
        },
      },
    },
  },
  {
    name: "get_template",
    description:
      "Retrieve complete metadata, preview_text, official Vietnamese government download_url/source_url or curated contract sections/docx_download_path, and linked statutory legal_bases for an Official Legal Template or Curated Contract Template by canonical ID (proc:<slug>, app:<slug>, or curated:<slug>).",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: {
          type: "string",
          minLength: 5,
          maxLength: 200,
          pattern:
            "^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$",
          description:
            "Canonical template ID (prefix proc:, app:, or curated:, e.g., proc:1.000123-mau-01 or curated:hdld-khong-thoi-han).",
        },
        as_of_date: {
          type: "string",
          format: "date",
          description: "Optional ISO date (YYYY-MM-DD) for point-in-time effectiveness evaluation.",
        },
      },
    },
  },
];

export const HS_TARIFF_TOOL_DEFINITIONS: readonly LawToolDefinition[] = [
  {
    name: "search_hs_codes",
    description:
      "Search Vietnam HS nomenclature codes (2/4/6/8-digit) by product description or HS code prefix with point-in-time MFN and best preferential FTA tariff highlights across 21 tariff regimes.",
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
          maxLength: 200,
          description: "Product description in Vietnamese or English, or HS code digits/prefix (1..200 chars).",
        },
        chapter: {
          type: "string",
          pattern: "^[0-9]{2}$",
          description: "Optional 2-digit HS chapter filter (00..99, e.g., '09', '84').",
        },
        level: {
          type: "integer",
          enum: [...HS_CODE_LEVELS],
          description: "Optional HS nomenclature depth (2, 4, 6, or 8 digits).",
        },
        regime: {
          type: "string",
          enum: [...HS_TARIFF_REGIMES],
          description: "Optional tariff regime filter (21 canonical regimes).",
        },
        as_of: {
          type: "string",
          format: "date",
          description: "Optional point-in-time ISO date (YYYY-MM-DD) for evaluating tariff rate validity.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 10,
          description: "Maximum number of HS codes to return (1..50, default 10).",
        },
      },
    },
  },
  {
    name: "get_hs_tariff",
    description:
      "Retrieve full Vietnam HS code detail including parent hierarchy breadcrumb, child subheadings, and point-in-time MFN, NORMAL, EXPORT, VAT, SCT, and preferential FTA tariff rates with C/O forms and Decree provenance.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["hs_code"],
      properties: {
        hs_code: {
          type: "string",
          pattern: "^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$",
          description: "2, 4, 6, or 8-digit Vietnam HS code (e.g., '09012110').",
        },
        regime: {
          type: "string",
          enum: [...HS_TARIFF_REGIMES],
          description: "Optional tariff regime filter (21 canonical regimes).",
        },
        as_of: {
          type: "string",
          format: "date",
          description: "Optional point-in-time ISO date (YYYY-MM-DD) for evaluating tariff rate validity.",
        },
      },
    },
  },
];

export const PROCEDURES_TOOL_DEFINITIONS: readonly LawToolDefinition[] = [
  {
    name: "search_procedures",
    description:
      "Search Vietnamese Administrative Procedures (Thủ tục hành chính / TTHC) from the National Public Service Portal (DVCQG, https://dichvucong.gov.vn/) by keyword, implementation level, promulgating agency code, category, or full-process online availability.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        q: {
          type: "string",
          minLength: 1,
          maxLength: 200,
          description: "Optional search keyword or DVCQG procedure code (1..200 chars).",
        },
        level: {
          type: "string",
          enum: [...PROCEDURE_LEVELS],
          description: "Optional implementation level filter ('ministry', 'province', or 'ward').",
        },
        agency_code: {
          type: "string",
          minLength: 1,
          maxLength: 64,
          description: "Optional promulgating agency code (e.g., 'G12' for Ministry of Finance).",
        },
        category: {
          type: "string",
          minLength: 1,
          maxLength: 200,
          description: "Optional procedure domain/category filter.",
        },
        full_process: {
          type: "boolean",
          description:
            "Optional filter for full-process online public services (dịch vụ công trực tuyến toàn trình).",
        },
        page: {
          type: "integer",
          minimum: 1,
          maximum: 1000,
          default: 1,
          description: "1-based page number (1..1000, default 1).",
        },
        page_size: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 20,
          description: "Maximum items per page (1..50, default 20).",
        },
      },
    },
  },
  {
    name: "get_procedure",
    description:
      "Retrieve full Vietnamese Administrative Procedure (TTHC) detail by canonical DVCQG code or slug, including execution methods, fees, steps, profile components, attachments, and deterministic point-in-time legal-basis drift alerts.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["code_or_slug"],
      properties: {
        code_or_slug: {
          type: "string",
          minLength: 1,
          maxLength: 200,
          pattern: "^(?!.*\\.\\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$",
          description: "Canonical DVCQG procedure code (e.g., '2.002043.H26') or slug.",
        },
        as_of_date: {
          type: "string",
          format: "date",
          description:
            "Optional ISO date (YYYY-MM-DD) for point-in-time legal-basis effectiveness and drift evaluation.",
        },
      },
    },
  },
];

export const COMPLIANCE_SCREENER_TOOL_DEFINITIONS: readonly LawToolDefinition[] = [
  {
    name: "screen_decree_141",
    description:
      "Deterministic Vietnamese tax compliance screener for Decree 141/2026/NĐ-CP (vn/nd/2026/141-nd-cp): screens HKD/individual business 1B VND e-invoice mandate (mode: hkd_einvoice) and SME CIT exemption eligibility (mode: sme_cit_exemption) with exact statutory citations and mandatory requires_accountant_verification: true.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["mode", "annual_revenue_vnd"],
      properties: {
        mode: {
          type: "string",
          enum: ["hkd_einvoice", "sme_cit_exemption"],
        },
        locale: { type: "string", enum: ["vi", "en"], default: "vi" },
        entity_type: { type: "string", enum: ["hkd", "individual"] },
        enterprise_type: {
          type: "string",
          enum: ["micro_sme", "newly_established_sme", "converted_from_hkd"],
        },
        tax_period_year: { type: "integer", minimum: 2025, maximum: 2035, default: 2026 },
        annual_revenue_vnd: { type: "integer", minimum: 0, maximum: 1_000_000_000_000 },
        currently_using_einvoice: { type: "boolean", default: false },
        uses_pos_cash_register: { type: "boolean", default: false },
        first_crossed_in_tax_period: { type: "boolean" },
        operating_months_in_reference_period: { type: "integer", minimum: 1, maximum: 12, default: 12 },
        has_accounting_books_and_invoices: { type: "boolean", default: true },
        is_subsidiary_or_related_to_ineligible_enterprise: { type: "boolean", default: false },
        has_excluded_income: { type: "boolean", default: false },
        established_in_tax_period: { type: "boolean" },
        first_period_revenue_is_actual: { type: "boolean" },
      },
    },
  },
  {
    name: "screen_decree_441",
    description:
      "Deterministic Vietnamese tax compliance screener for Decree 441/2026/NĐ-CP (vn/nd/2026/441-nd-cp): screens high-tech/strategic-tech CIT incentives (mode: cit_incentive) and CIT cash-payment deductibility exceptions at 5M VND (mode: cash_exception) with exact statutory citations and mandatory requires_accountant_verification: true.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["mode"],
      properties: {
        mode: { type: "string", enum: ["cit_incentive", "cash_exception"] },
        entity_category: {
          type: "string",
          enum: [
            "strategic_tech",
            "high_tech_group_1",
            "rd_center",
            "high_tech_manufacturing",
            "ordinary_software_ai",
          ],
        },
        has_valid_certificate: { type: "boolean" },
        certificate_granted_date: { type: "string", format: "date" },
        first_revenue_date: { type: "string", format: "date" },
        first_taxable_income_date: { type: "string", format: "date" },
        assessment_date: { type: "string", format: "date" },
        prior_incentive_applied: { type: "boolean", default: false },
        separate_accounting_maintained: { type: "boolean", default: false },
        expense_category: {
          type: "string",
          enum: [
            "agri_direct_producer",
            "individual_hkd_bang_ke",
            "remote_payroll_bonus",
            "general_business_expense",
          ],
        },
        tax_period_year: { type: "integer", minimum: 2025, maximum: 2035, default: 2026 },
        same_day_same_seller_amount_vnd: { type: "number", minimum: 0, maximum: 1_000_000_000_000 },
        seller_resides_in_difficult_area: { type: "boolean", default: false },
        meets_bang_ke_threshold: { type: "boolean", default: false },
        employee_resides_in_difficult_area: { type: "boolean", default: false },
        employee_works_in_difficult_area: { type: "boolean", default: false },
        has_supporting_vouchers: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "check_vat_2027",
    description:
      "Deterministic Vietnam VAT 2027 cutover (8% -> 10% on 2027-01-01) & Law 48/2024/QH15 rate checker (vn/luat/2024/48-qh15, vn/nq/2025/204-qh15, vn/nd/2025/174-nd-cp): evaluates eligible/excluded sectors, 2026 fuel special regime, Dec 2026 / Jan 2027 cross-year supply vs. invoice timing under bitemporal e-invoice rules, and credit vs. direct-revenue method with exact statutory citations and mandatory requires_accountant_verification: true.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["category", "supply_date", "invoice_date"],
      properties: {
        category: { type: "string", enum: [...VAT_CUTOVER_CATEGORIES] },
        transaction_type: {
          type: "string",
          enum: [...VAT_TRANSACTION_TYPES],
          default: "goods_sale",
        },
        supply_date: { type: "string", format: "date" },
        invoice_date: { type: "string", format: "date" },
        tax_method: {
          type: "string",
          enum: [...VAT_TAX_METHODS],
          default: "credit",
        },
        net_amount_vnd: { type: "number", minimum: 0, maximum: 1_000_000_000_000 },
        locale: { type: "string", enum: ["vi", "en"], default: "vi" },
      },
    },
  },
  {
    name: "check_pit_bhxh_2026",
    description:
      "Deterministic Vietnam PIT (Law 109/2025/QH15: 5-bracket progressive schedule + 15.5M/6.2M deductions from 2026-01-01 vs. legacy 2025 7-bracket 11M/4.4M; vn/luat/2025/109-qh15; Decree 253/2026/NĐ-CP Art. 50(2) vn/nd/2026/253-nd-cp raising short-term 10% withholding threshold from 2M to 5M VND/payment from 2026-07-01 with has_valid_pit_commitment & individual_withholding_request) and compulsory BHXH/BHYT/BHTN checker (Social Insurance Law 41/2024/QH15 vn/luat/2024/41-qh15, Employment Law 74/2025/QH15 vn/luat/2025/74-qh15, Decrees 161/2026, 293/2025 & 399/2026): computes exact monthly employee/employer insurance caps, PIT brackets, net take-home, total employer cost, statutory citations, and mandatory requires_accountant_verification: true.",
    tier: "free",
    readOnly: true,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["as_of_date", "gross_salary_vnd"],
      properties: {
        as_of_date: { type: "string", format: "date" },
        worker_type: {
          type: "string",
          enum: [...PIT_BHXH_WORKER_TYPES],
          default: "vn_employee_contract_3m_plus",
        },
        tax_residency: {
          type: "string",
          enum: [...PIT_TAX_RESIDENCIES],
          default: "resident",
        },
        region: {
          type: "string",
          enum: [...PIT_BHXH_REGIONS],
          default: "I",
        },
        gross_salary_vnd: { type: "number", minimum: 0, maximum: 10_000_000_000 },
        insurance_salary_vnd: {
          type: "number",
          minimum: 0,
          maximum: 10_000_000_000,
        },
        dependents_count: { type: "integer", minimum: 0, maximum: 20, default: 0 },
        payments_per_month: {
          type: "integer",
          minimum: 1,
          maximum: 31,
          default: 1,
        },
        has_valid_pit_commitment: { type: "boolean", default: false },
        individual_withholding_request: { type: "boolean", default: false },
        locale: { type: "string", enum: ["vi", "en"], default: "vi" },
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
  const includeBusinessRisk = options?.includeBusinessRisk ?? true;
  const includeRegulatoryImpact = options?.includeRegulatoryImpact ?? true;
  const includeCaseLaw = options?.includeCaseLaw ?? true;
  const includeTemplates = options?.includeTemplates ?? true;
  const includeHsTariff = options?.includeHsTariff ?? true;
  const includeProcedures = options?.includeProcedures ?? true;
  const includeComplianceScreeners = options?.includeComplianceScreeners ?? true;
  const allowedNames = options?.names ? new Set(options.names) : null;

  const pool: LawToolDefinition[] = [...LAW_TOOL_DEFINITIONS];
  if (includeRegulatoryImpact) {
    pool.push(ASSESS_REGULATORY_IMPACT_TOOL_DEFINITION);
  }
  if (includeCaseLaw) {
    pool.push(...CASE_LAW_TOOL_DEFINITIONS);
  }
  if (includeTemplates) {
    pool.push(...TEMPLATE_TOOL_DEFINITIONS);
  }
  if (includeBusinessRisk) {
    pool.push(...BUSINESS_RISK_LAW_TOOL_DEFINITIONS);
  }
  if (includeHsTariff) {
    pool.push(...HS_TARIFF_TOOL_DEFINITIONS);
  }
  if (includeProcedures) {
    pool.push(...PROCEDURES_TOOL_DEFINITIONS);
  }
  if (includeComplianceScreeners) {
    pool.push(...COMPLIANCE_SCREENER_TOOL_DEFINITIONS);
  }

  return pool.filter((def) => {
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
          ...(args["domains"] !== undefined && args["domains"] !== null
            ? { domains: args["domains"] as SubscribeChangesParams["domains"] }
            : {}),
          ...(args["doc_uris"] !== undefined && args["doc_uris"] !== null
            ? { doc_uris: args["doc_uris"] as string[] }
            : {}),
          ...(args["entity_profile_id"] !== undefined &&
          args["entity_profile_id"] !== null
            ? { entity_profile_id: args["entity_profile_id"] as string }
            : {}),
          ...(args["webhook_url"] !== undefined
            ? { webhook_url: args["webhook_url"] as string | null }
            : {}),
          ...(args["subscription_scope"] !== undefined &&
          args["subscription_scope"] !== null
            ? {
                subscription_scope:
                  args["subscription_scope"] as WatchSubscriptionScope,
              }
            : {}),
          ...(args["delivery_mode"] !== undefined &&
          args["delivery_mode"] !== null
            ? { delivery_mode: args["delivery_mode"] as WatchDeliveryMode }
            : {}),
        });
      case "search_precedents":
        return client.searchCaseLawPrecedents({
          ...(args["q"] !== undefined && args["q"] !== null
            ? { q: args["q"] as string }
            : {}),
          ...(args["domain"] !== undefined && args["domain"] !== null
            ? { domain: args["domain"] as CaseLawDomain }
            : {}),
          ...(args["status"] !== undefined && args["status"] !== null
            ? { status: args["status"] as CaseLawStatus }
            : {}),
          ...(args["year"] !== undefined && args["year"] !== null
            ? { year: args["year"] as number }
            : {}),
          ...(args["doc_uri"] !== undefined && args["doc_uri"] !== null
            ? { doc_uri: args["doc_uri"] as string }
            : {}),
          ...(args["page"] !== undefined && args["page"] !== null
            ? { page: args["page"] as number }
            : {}),
          ...(args["limit"] !== undefined && args["limit"] !== null
            ? { limit: args["limit"] as number }
            : {}),
        });
      case "get_precedent":
        return client.getCaseLawPrecedent(args["slug"] as string);
      case "search_templates":
        return client.listTemplates({
          ...(args["q"] !== undefined && args["q"] !== null
            ? { q: args["q"] as string }
            : {}),
          ...(args["domain"] !== undefined && args["domain"] !== null
            ? { domain: args["domain"] as string }
            : {}),
          ...(args["source_type"] !== undefined && args["source_type"] !== null
            ? { source_type: args["source_type"] as TemplateSourceFilter }
            : {}),
          ...(args["status"] !== undefined && args["status"] !== null
            ? { status: args["status"] as TemplateStatusFilter }
            : {}),
          ...(args["as_of_date"] !== undefined && args["as_of_date"] !== null
            ? { as_of_date: args["as_of_date"] as string }
            : {}),
          ...(args["page"] !== undefined && args["page"] !== null
            ? { page: args["page"] as number }
            : {}),
          ...(args["limit"] !== undefined && args["limit"] !== null
            ? { limit: args["limit"] as number }
            : {}),
        });
      case "get_template":
        return client.getTemplateById(
          args["id"] as string,
          args["as_of_date"] !== undefined && args["as_of_date"] !== null
            ? { as_of_date: args["as_of_date"] as string }
            : undefined
        );
      case "check_business_risk":
        return client.checkBusinessRisk({
          tax_code: args["tax_code"] as string,
          ...(args["include_industries"] !== undefined &&
          args["include_industries"] !== null
            ? { include_industries: args["include_industries"] as boolean }
            : {}),
          ...(args["include_fuzzy_matches"] !== undefined &&
          args["include_fuzzy_matches"] !== null
            ? {
                include_fuzzy_matches: args["include_fuzzy_matches"] as boolean,
              }
            : {}),
          ...(args["force_refresh"] !== undefined &&
          args["force_refresh"] !== null
            ? { force_refresh: args["force_refresh"] as boolean }
            : {}),
        });
      case "check_invoice_vendor_risk":
        return client.checkInvoiceVendorRisk({
          tax_code: args["tax_code"] as string,
          invoice_date: args["invoice_date"] as string,
          ...(args["invoice_amount_vnd"] !== undefined &&
          args["invoice_amount_vnd"] !== null
            ? { invoice_amount_vnd: args["invoice_amount_vnd"] as number }
            : {}),
          ...(args["same_day_total_vnd"] !== undefined &&
          args["same_day_total_vnd"] !== null
            ? { same_day_total_vnd: args["same_day_total_vnd"] as number }
            : {}),
          ...(args["invoice_type"] !== undefined &&
          args["invoice_type"] !== null
            ? { invoice_type: args["invoice_type"] as InvoiceType }
            : {}),
        });
      case "search_hs_codes":
        return client.searchHsCodes({
          q: args["query"] as string,
          ...(args["chapter"] !== undefined && args["chapter"] !== null
            ? { chapter: args["chapter"] as string }
            : {}),
          ...(args["level"] !== undefined && args["level"] !== null
            ? { level: args["level"] as HsCodeLevel }
            : {}),
          ...(args["regime"] !== undefined && args["regime"] !== null
            ? { regime: args["regime"] as HsTariffRegime }
            : {}),
          ...(args["as_of"] !== undefined && args["as_of"] !== null
            ? { as_of: args["as_of"] as string }
            : {}),
          ...(args["limit"] !== undefined && args["limit"] !== null
            ? { limit: args["limit"] as number }
            : {}),
        });
      case "get_hs_tariff":
        return client.getHsCodeDetail(args["hs_code"] as string, {
          ...(args["regime"] !== undefined && args["regime"] !== null
            ? { regime: args["regime"] as HsTariffRegime }
            : {}),
          ...(args["as_of"] !== undefined && args["as_of"] !== null
            ? { as_of: args["as_of"] as string }
            : {}),
        });
      case "search_procedures":
        return client.searchProcedures({
          ...(args["q"] !== undefined && args["q"] !== null
            ? { q: args["q"] as string }
            : {}),
          ...(args["level"] !== undefined && args["level"] !== null
            ? { level: args["level"] as ProcedureLevel }
            : {}),
          ...(args["agency_code"] !== undefined && args["agency_code"] !== null
            ? { agency_code: args["agency_code"] as string }
            : {}),
          ...(args["category"] !== undefined && args["category"] !== null
            ? { category: args["category"] as string }
            : {}),
          ...(args["full_process"] !== undefined && args["full_process"] !== null
            ? { full_process: args["full_process"] as boolean }
            : {}),
          ...(args["page"] !== undefined && args["page"] !== null
            ? { page: args["page"] as number }
            : {}),
          ...(args["page_size"] !== undefined && args["page_size"] !== null
            ? { page_size: args["page_size"] as number }
            : {}),
        });
      case "get_procedure":
        return client.getProcedure(
          args["code_or_slug"] as string,
          args["as_of_date"] !== undefined && args["as_of_date"] !== null
            ? { as_of_date: args["as_of_date"] as string }
            : undefined
        );
      case "assess_regulatory_impact": {
        // Explicit pick guarantees tenant_org_id (top-level or nested) is never forwarded.
        const rawProfile = args["entity_profile"];
        const entityProfile =
          rawProfile &&
          typeof rawProfile === "object" &&
          !Array.isArray(rawProfile)
            ? ({
                entity_type: (rawProfile as Record<string, unknown>)[
                  "entity_type"
                ],
                ...((rawProfile as Record<string, unknown>)["industry_code"] !==
                  undefined &&
                (rawProfile as Record<string, unknown>)["industry_code"] !== null
                  ? {
                      industry_code: (rawProfile as Record<string, unknown>)[
                        "industry_code"
                      ],
                    }
                  : {}),
                ...((rawProfile as Record<string, unknown>)[
                  "annual_revenue_vnd"
                ] !== undefined &&
                (rawProfile as Record<string, unknown>)[
                  "annual_revenue_vnd"
                ] !== null
                  ? {
                      annual_revenue_vnd: (
                        rawProfile as Record<string, unknown>
                      )["annual_revenue_vnd"],
                    }
                  : {}),
                ...((rawProfile as Record<string, unknown>)[
                  "employee_count"
                ] !== undefined &&
                (rawProfile as Record<string, unknown>)["employee_count"] !==
                  null
                  ? {
                      employee_count: (rawProfile as Record<string, unknown>)[
                        "employee_count"
                      ],
                    }
                  : {}),
                ...((rawProfile as Record<string, unknown>)["region_code"] !==
                  undefined &&
                (rawProfile as Record<string, unknown>)["region_code"] !== null
                  ? {
                      region_code: (rawProfile as Record<string, unknown>)[
                        "region_code"
                      ],
                    }
                  : {}),
                ...((rawProfile as Record<string, unknown>)["tax_method"] !==
                  undefined &&
                (rawProfile as Record<string, unknown>)["tax_method"] !== null
                  ? {
                      tax_method: (rawProfile as Record<string, unknown>)[
                        "tax_method"
                      ],
                    }
                  : {}),
              } as EntityProfile)
            : undefined;
        return client.assessRegulatoryImpact({
          ...(args["node_uri"] !== undefined && args["node_uri"] !== null
            ? { node_uri: args["node_uri"] as string }
            : {}),
          ...(args["doc_uri"] !== undefined && args["doc_uri"] !== null
            ? { doc_uri: args["doc_uri"] as string }
            : {}),
          date_a: args["date_a"] as string,
          date_b: args["date_b"] as string,
          ...(entityProfile !== undefined
            ? { entity_profile: entityProfile }
            : {}),
          ...(args["entity_profile_id"] !== undefined &&
          args["entity_profile_id"] !== null
            ? { entity_profile_id: args["entity_profile_id"] as string }
            : {}),
          ...(args["project_id"] !== undefined && args["project_id"] !== null
            ? { project_id: args["project_id"] as string }
            : {}),
          ...(args["domains"] !== undefined && args["domains"] !== null
            ? { domains: args["domains"] as string[] }
            : {}),
        });
      }
      case "screen_decree_141":
      case "screen_decree_441":
      case "check_vat_2027":
      case "check_pit_bhxh_2026":
        throw new Error(
          `Tool '${name}' is an MCP-only compliance screener; invoke it via DosLawMcpClient (https://api.dos.ai/mcp/law).`
        );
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
