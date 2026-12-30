from __future__ import annotations

import copy
from typing import Any, Literal, Mapping, Sequence, TypedDict, get_args

from .client import DosLawClient
from .types import (
    CASE_LAW_DOMAINS,
    CASE_LAW_STATUSES,
    HS_CODE_LEVELS,
    HS_TARIFF_REGIMES,
    PIT_BHXH_REGIONS,
    PIT_BHXH_WORKER_TYPES,
    PIT_TAX_RESIDENCIES,
    PROCEDURE_LEVELS,
    TEMPLATE_SOURCE_FILTERS,
    TEMPLATE_STATUS_FILTERS,
    VAT_CUTOVER_CATEGORIES,
    VAT_TAX_METHODS,
    VAT_TRANSACTION_TYPES,
    CatalogDocTypeInput,
    EffectivenessStatus,
    SearchInScope,
)

LawToolName = Literal[
    "search_laws",
    "get_article",
    "get_law_as_of",
    "check_effectiveness",
    "compare_versions",
    "get_related_laws",
    "get_recent_changes",
    "get_wiki_topic",
    "verify_citation",
    "check_obligations",
    "subscribe_changes",
    "assess_regulatory_impact",
    "search_precedents",
    "get_precedent",
    "search_templates",
    "get_template",
    "check_business_risk",
    "check_invoice_vendor_risk",
    "search_hs_codes",
    "get_hs_tariff",
    "search_procedures",
    "get_procedure",
    "screen_decree_141",
    "screen_decree_441",
    "check_vat_2027",
    "check_pit_bhxh_2026",
]


class LawToolDefinition(TypedDict):
    name: LawToolName
    description: str
    tier: Literal["free", "paid"]
    read_only: bool
    input_schema: dict[str, Any]


LAW_TOOL_DEFINITIONS: tuple[LawToolDefinition, ...] = (
    {
        "name": "search_laws",
        "description": "Hybrid Vietnamese legal search (exact + FTS + vector + graph rerank) filtered by temporal validity.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["query"],
            "properties": {
                "query": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 1000,
                    "description": "Natural language legal query or document/article citation.",
                },
                "domains": {
                    "type": "array",
                    "maxItems": 20,
                    "items": {"type": "string", "minLength": 1},
                    "description": "Optional legal domain slugs (e.g., ['tax', 'e-invoices', 'labor']).",
                },
                "as_of_date": {
                    "type": "string",
                    "format": "date",
                    "description": "Point-in-time legal date (YYYY-MM-DD).",
                },
                "min_tier": {
                    "type": "string",
                    "enum": ["bronze", "silver", "gold"],
                    "description": "Minimum data quality medallion tier.",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 50,
                    "default": 10,
                },
                "scope": {
                    "type": "string",
                    "enum": ["central", "provincial", "all"],
                    "description": "Optional jurisdiction scope filter ('central' | 'provincial' | 'all'). Cannot combine 'central' with province.",
                },
                "province": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 120,
                    "description": "Optional Vietnam province canonical slug (e.g., 'ha-noi', 'ho-chi-minh') or province name/alias. Cannot be combined with scope='central'.",
                },
                "doc_type": {
                    "type": "string",
                    "enum": list(get_args(CatalogDocTypeInput)),
                    "description": "Optional legal document type code (15 canonical codes like 'luat', 'nd', 'tt', 'qd', 'cv') or Vietnamese snake_case alias (e.g., 'nghi_dinh', 'thong_tu').",
                },
                "status": {
                    "type": "string",
                    "enum": list(get_args(EffectivenessStatus)),
                    "description": "Optional effectiveness status filter ('effective' | 'amended' | 'expired' | 'not_yet_effective').",
                },
                "issuer": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 120,
                    "description": "Optional issuing authority filter (e.g., 'Quốc hội', 'Chính phủ', 'Bộ Tài chính').",
                },
                "year": {
                    "type": "integer",
                    "minimum": 1945,
                    "maximum": 2100,
                    "description": "Optional promulgation year filter (1945..2100).",
                },
                "search_in": {
                    "type": "string",
                    "enum": list(get_args(SearchInScope)),
                    "description": "Optional target field scope to match ('all' | 'number' | 'title' | 'content').",
                },
            },
        },
    },
    {
        "name": "get_article",
        "description": "Fetch an exact legal clause/article by canonical ELI/AKN URI with hierarchy breadcrumbs and active amendments.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["node_uri"],
            "properties": {
                "node_uri": {
                    "type": "string",
                    "minLength": 8,
                    "maxLength": 256,
                    "description": "Canonical ELI/AKN URI (e.g., 'vn/nd/2020/123-nd-cp/art-10/cl-2').",
                },
                "as_of_date": {"type": "string", "format": "date"},
            },
        },
    },
    {
        "name": "get_law_as_of",
        "description": "Reconstruct a point-in-time consolidated view of a legal document, explicitly marked synthesized vs official_consolidated.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["doc_uri", "as_of_date"],
            "properties": {
                "doc_uri": {"type": "string", "minLength": 8, "maxLength": 256},
                "as_of_date": {"type": "string", "format": "date"},
                "locale": {
                    "type": "string",
                    "enum": ["vi", "en"],
                    "description": "Optional response language ('vi' | 'en').",
                },
            },
        },
    },
    {
        "name": "check_effectiveness",
        "description": "Deterministic point-in-time effectiveness and amendment/repeal validity check for a document or node URI.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["doc_uri_or_node_uri", "as_of_date"],
            "properties": {
                "doc_uri_or_node_uri": {
                    "type": "string",
                    "minLength": 8,
                    "maxLength": 256,
                },
                "as_of_date": {"type": "string", "format": "date"},
            },
        },
    },
    {
        "name": "compare_versions",
        "description": "Structured clause-level diff between two legal dates for a canonical node URI.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["node_uri", "date_a", "date_b"],
            "properties": {
                "node_uri": {"type": "string", "minLength": 8, "maxLength": 256},
                "date_a": {"type": "string", "format": "date"},
                "date_b": {"type": "string", "format": "date"},
            },
        },
    },
    {
        "name": "get_related_laws",
        "description": "Recursive PostgreSQL temporal knowledge graph traversal (amends, guides, repeals, exceptions).",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["doc_uri"],
            "properties": {
                "doc_uri": {"type": "string", "minLength": 8, "maxLength": 256},
                "relation_types": {
                    "type": "array",
                    "maxItems": 9,
                    "items": {
                        "type": "string",
                        "enum": [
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
                "depth": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 3,
                    "default": 1,
                },
            },
        },
    },
    {
        "name": "get_recent_changes",
        "description": "List newly published, amended, repealed, or soon-to-take-effect legal provisions.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["since_date"],
            "properties": {
                "since_date": {"type": "string", "format": "date"},
                "domains": {
                    "type": "array",
                    "maxItems": 20,
                    "items": {"type": "string", "minLength": 1},
                },
                "impact_level": {
                    "type": "string",
                    "enum": ["low", "medium", "high", "critical"],
                },
            },
        },
    },
    {
        "name": "get_wiki_topic",
        "description": "Fetch a derived Legal Wiki synthesis with grounded immutable version_id citations.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["slug_or_query"],
            "properties": {
                "slug_or_query": {"type": "string", "minLength": 1, "maxLength": 500},
                "include_stale": {"type": "boolean", "default": False},
            },
        },
    },
    {
        "name": "verify_citation",
        "description": "Anti-hallucination citation verifier checking existence, point-in-time effectiveness, and claim support.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["claim_text", "cited_doc_number"],
            "properties": {
                "claim_text": {"type": "string", "minLength": 1, "maxLength": 4000},
                "cited_doc_number": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 128,
                },
                "cited_article": {"type": "string", "minLength": 1, "maxLength": 128},
                "as_of_date": {"type": "string", "format": "date"},
            },
        },
    },
    {
        "name": "check_obligations",
        "description": "Query human_approved deterministic Compliance Rules for filing deadlines, tax thresholds, and statutory obligations.",
        "tier": "paid",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["entity_profile", "period_ym"],
            "properties": {
                "entity_profile": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["entity_type"],
                    "properties": {
                        "entity_type": {
                            "type": "string",
                            "enum": [
                                "sme",
                                "hkd",
                                "llc",
                                "jsc",
                                "fdi",
                                "individual",
                                "other",
                            ],
                        },
                        "industry_code": {"type": "string", "minLength": 1},
                        "annual_revenue_vnd": {"type": "number", "minimum": 0},
                        "employee_count": {"type": "integer", "minimum": 0},
                        "region_code": {"type": "string", "minLength": 1},
                        "tax_method": {
                            "type": "string",
                            "enum": ["deduction", "direct", "presumptive"],
                        },
                    },
                },
                "period_ym": {
                    "type": "string",
                    "pattern": "^[0-9]{4}-(0[1-9]|1[0-2])$",
                },
            },
        },
    },
    {
        "name": "subscribe_changes",
        "description": "Register Legal Watch in-app and optional HTTPS webhook notifications for the server-verified authenticated tenant (tenant_org_id is strictly server-bound; webhook_url enforces HTTPS-only + SSRF blocking).",
        "tier": "paid",
        "read_only": False,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "domains": {
                    "type": "array",
                    "maxItems": 20,
                    "default": [],
                    "items": {"type": "string", "minLength": 1},
                },
                "doc_uris": {
                    "type": "array",
                    "maxItems": 100,
                    "items": {"type": "string", "minLength": 8, "maxLength": 256},
                },
                "entity_profile_id": {"type": "string", "format": "uuid"},
                "webhook_url": {
                    "type": ["string", "null"],
                    "format": "uri",
                    "pattern": "^https://",
                },
                "subscription_scope": {
                    "type": "string",
                    "enum": ["legal", "business_risk_mst", "both"],
                },
                "delivery_mode": {
                    "type": "string",
                    "enum": ["in_app_only", "webhook"],
                },
            },
            "anyOf": [
                {
                    "required": ["domains"],
                    "properties": {"domains": {"minItems": 1}},
                },
                {
                    "required": ["doc_uris"],
                    "properties": {"doc_uris": {"minItems": 1}},
                },
                {
                    "required": ["subscription_scope"],
                    "properties": {"subscription_scope": {"const": "business_risk_mst"}},
                },
            ],
            "allOf": [
                {
                    "if": {
                        "required": ["delivery_mode"],
                        "properties": {"delivery_mode": {"const": "webhook"}},
                    },
                    "then": {
                        "required": ["webhook_url"],
                        "properties": {"webhook_url": {"type": "string"}},
                    },
                },
                {
                    "if": {
                        "required": ["delivery_mode"],
                        "properties": {"delivery_mode": {"const": "in_app_only"}},
                    },
                    "then": {
                        "properties": {"webhook_url": {"type": "null"}},
                    },
                },
            ],
        },
    },
)


BUSINESS_RISK_LAW_TOOL_DEFINITIONS: tuple[LawToolDefinition, ...] = (
    {
        "name": "check_business_risk",
        "description": "Look up official Vietnamese taxpayer registration status (MST/HKD) and CAPTCHA-free public risk bulletins (Tax, BHXH, Procurement) with full evidence provenance and 1-click official deep links.",
        "tier": "paid",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["tax_code"],
            "properties": {
                "tax_code": {
                    "type": "string",
                    "pattern": "^([0-9]{10}(-[0-9]{3})?|[0-9]{12})$",
                    "description": "Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD).",
                },
                "include_industries": {"type": "boolean", "default": False},
                "include_fuzzy_matches": {"type": "boolean", "default": False},
                "force_refresh": {"type": "boolean", "default": False},
            },
        },
    },
    {
        "name": "check_invoice_vendor_risk",
        "description": "Evaluate point-in-time Vietnamese e-invoice vendor legal risk against historical tax notice windows and Gate 4 human-approved statutory thresholds (Decree 125/2020, Law 48/2024, Law 108/2025).",
        "tier": "paid",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["tax_code", "invoice_date"],
            "properties": {
                "tax_code": {
                    "type": "string",
                    "pattern": "^([0-9]{10}(-[0-9]{3})?|[0-9]{12})$",
                    "description": "Seller Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD).",
                },
                "invoice_date": {
                    "type": "string",
                    "format": "date",
                    "description": "Invoice issuance date (YYYY-MM-DD).",
                },
                "invoice_amount_vnd": {"type": "number", "minimum": 0},
                "same_day_total_vnd": {"type": "number", "minimum": 0},
                "invoice_type": {
                    "type": "string",
                    "enum": ["vat_einvoice", "sales_einvoice", "pos_cash_register"],
                },
            },
        },
    },
)


REGULATORY_IMPACT_LAW_TOOL_DEFINITIONS: tuple[LawToolDefinition, ...] = (
    {
        "name": "assess_regulatory_impact",
        "description": "Deterministic before-vs-after regulatory impact assessment correlating clause-level legal diffs between date_a and date_b with human_approved compliance obligation deltas (always human_review_required: true).",
        "tier": "paid",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["date_a", "date_b"],
            "properties": {
                "node_uri": {
                    "type": "string",
                    "minLength": 8,
                    "maxLength": 256,
                    "description": "Canonical ELI/AKN legal node URI (e.g., 'vn/nd/2020/123-nd-cp/art-10'). Provide node_uri or doc_uri.",
                },
                "doc_uri": {
                    "type": "string",
                    "minLength": 8,
                    "maxLength": 256,
                    "description": "Canonical ELI/AKN legal document URI (e.g., 'vn/nd/2020/123-nd-cp'). Provide node_uri or doc_uri.",
                },
                "date_a": {
                    "type": "string",
                    "format": "date",
                    "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
                    "description": "Baseline ISO date (YYYY-MM-DD); must satisfy date_a <= date_b.",
                },
                "date_b": {
                    "type": "string",
                    "format": "date",
                    "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
                    "description": "Comparison ISO date (YYYY-MM-DD); must satisfy date_a <= date_b.",
                },
                "entity_profile": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["entity_type"],
                    "properties": {
                        "entity_type": {
                            "type": "string",
                            "enum": [
                                "sme",
                                "hkd",
                                "llc",
                                "jsc",
                                "fdi",
                                "individual",
                                "other",
                            ],
                        },
                        "industry_code": {"type": "string", "minLength": 1},
                        "annual_revenue_vnd": {"type": "number", "minimum": 0},
                        "employee_count": {"type": "integer", "minimum": 0},
                        "region_code": {"type": "string", "minLength": 1},
                        "tax_method": {
                            "type": "string",
                            "enum": ["deduction", "direct", "presumptive"],
                        },
                    },
                },
                "entity_profile_id": {
                    "type": "string",
                    "format": "uuid",
                    "description": "UUID of a saved tenant entity profile.",
                },
                "project_id": {
                    "type": "string",
                    "format": "uuid",
                    "description": "UUID of a saved tenant compliance project.",
                },
                "domains": {
                    "type": "array",
                    "maxItems": 20,
                    "items": {"type": "string", "minLength": 1},
                    "description": "Optional legal domain slugs to scope compliance obligation deltas.",
                },
            },
            "allOf": [
                {
                    "anyOf": [
                        {"required": ["node_uri"]},
                        {"required": ["doc_uri"]},
                    ]
                },
                {
                    "anyOf": [
                        {"required": ["entity_profile"]},
                        {"required": ["entity_profile_id"]},
                        {"required": ["project_id"]},
                    ]
                },
            ],
        },
    },
)

CASE_LAW_TOOL_DEFINITIONS: tuple[LawToolDefinition, ...] = (
    {
        "name": "search_precedents",
        "description": "Search and filter official Vietnamese Supreme People's Court Precedents (Án lệ TANDTC) by keyword, legal domain, status (active/superseded/revoked), promulgation year, or linked statutory Canonical Document URI.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "q": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 300,
                    "description": "Optional search keyword or phrase.",
                },
                "domain": {
                    "type": "string",
                    "enum": list(CASE_LAW_DOMAINS),
                    "description": "Optional Case Law domain slug.",
                },
                "status": {
                    "type": "string",
                    "enum": list(CASE_LAW_STATUSES),
                    "description": "Optional precedent lifecycle status.",
                },
                "year": {
                    "type": "integer",
                    "minimum": 2000,
                    "maximum": 2100,
                    "description": "Optional 4-digit promulgation year.",
                },
                "doc_uri": {
                    "type": "string",
                    "minLength": 8,
                    "maxLength": 256,
                    "description": "Optional linked statutory Canonical Document URI.",
                },
                "page": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 200,
                    "default": 1,
                    "description": "1-based page number.",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 50,
                    "default": 20,
                    "description": "Items per page (1..50).",
                },
            },
        },
    },
    {
        "name": "get_precedent",
        "description": "Retrieve the complete text, official anle.toaan.gov.vn source URL, lifecycle status, and linked statutory legal_bases for a Vietnamese Supreme People's Court Precedent (Án lệ TANDTC) by slug.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["slug"],
            "properties": {
                "slug": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 160,
                    "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
                    "description": "Lowercase kebab-case ASCII precedent slug (e.g., an-le-so-01-2016-al).",
                },
            },
        },
    },
)

TEMPLATE_TOOL_DEFINITIONS: tuple[LawToolDefinition, ...] = (
    {
        "name": "search_templates",
        "description": "Search and filter official Vietnamese Legal Templates & Forms (Biểu mẫu pháp lý) from National Public Service Portal procedures and statutory document appendices by keyword, domain, source_type, status, and point-in-time as_of_date.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "q": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200,
                    "description": "Optional search keyword or form code.",
                },
                "domain": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 160,
                    "description": "Optional legal domain filter.",
                },
                "source_type": {
                    "type": "string",
                    "enum": list(TEMPLATE_SOURCE_FILTERS),
                    "default": "all",
                    "description": "Optional template source origin filter (all, curated_contract, procedure, or appendix).",
                },
                "status": {
                    "type": "string",
                    "enum": list(TEMPLATE_STATUS_FILTERS),
                    "default": "all",
                    "description": "Optional point-in-time effectiveness status filter (all, valid, amended, or expired).",
                },
                "as_of_date": {
                    "type": "string",
                    "format": "date",
                    "description": "Optional ISO date (YYYY-MM-DD) for point-in-time effectiveness evaluation.",
                },
                "page": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 1000,
                    "default": 1,
                    "description": "1-based page number (1..1000).",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 100,
                    "default": 20,
                    "description": "Items per page (1..100).",
                },
            },
        },
    },
    {
        "name": "get_template",
        "description": "Retrieve complete metadata, preview_text, official Vietnamese government download_url/source_url or curated contract sections & docx_download_path, and linked statutory legal_bases for a Legal Template or Form by canonical ID (proc:<slug>, app:<slug>, or curated:<slug>).",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["id"],
            "properties": {
                "id": {
                    "type": "string",
                    "minLength": 5,
                    "maxLength": 200,
                    "pattern": "^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$",
                    "description": "Canonical template ID (prefix proc:, app:, or curated:, e.g., proc:1.000123-mau-01 or curated:hop-dong-lao-dong).",
                },
                "as_of_date": {
                    "type": "string",
                    "format": "date",
                    "description": "Optional ISO date (YYYY-MM-DD) for point-in-time effectiveness evaluation.",
                },
            },
        },
    },
)

HS_TARIFF_TOOL_DEFINITIONS: tuple[LawToolDefinition, ...] = (
    {
        "name": "search_hs_codes",
        "description": "Search Vietnam HS nomenclature codes (2/4/6/8-digit) by product description or HS code prefix with point-in-time MFN and best preferential FTA tariff highlights across 21 tariff regimes.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["query"],
            "properties": {
                "query": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200,
                    "description": "Product description in Vietnamese or English, or HS code digits/prefix (1..200 chars).",
                },
                "chapter": {
                    "type": "string",
                    "pattern": "^[0-9]{2}$",
                    "description": "Optional 2-digit HS chapter filter (00..99, e.g., '09', '84').",
                },
                "level": {
                    "type": "integer",
                    "enum": list(HS_CODE_LEVELS),
                    "description": "Optional HS nomenclature depth (2, 4, 6, or 8 digits).",
                },
                "regime": {
                    "type": "string",
                    "enum": list(HS_TARIFF_REGIMES),
                    "description": "Optional tariff regime filter (21 canonical regimes).",
                },
                "as_of": {
                    "type": "string",
                    "format": "date",
                    "description": "Optional point-in-time ISO date (YYYY-MM-DD) for evaluating tariff rate validity.",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 50,
                    "default": 10,
                    "description": "Maximum number of HS codes to return (1..50, default 10).",
                },
            },
        },
    },
    {
        "name": "get_hs_tariff",
        "description": "Retrieve full Vietnam HS code detail including parent hierarchy breadcrumb, child subheadings, and point-in-time MFN, NORMAL, EXPORT, VAT, SCT, and preferential FTA tariff rates with C/O forms and Decree provenance.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["hs_code"],
            "properties": {
                "hs_code": {
                    "type": "string",
                    "pattern": "^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$",
                    "description": "2, 4, 6, or 8-digit Vietnam HS code (e.g., '09012110').",
                },
                "regime": {
                    "type": "string",
                    "enum": list(HS_TARIFF_REGIMES),
                    "description": "Optional tariff regime filter (21 canonical regimes).",
                },
                "as_of": {
                    "type": "string",
                    "format": "date",
                    "description": "Optional point-in-time ISO date (YYYY-MM-DD) for evaluating tariff rate validity.",
                },
            },
        },
    },
)


PROCEDURES_TOOL_DEFINITIONS: tuple[LawToolDefinition, ...] = (
    {
        "name": "search_procedures",
        "description": "Search Vietnamese Administrative Procedures (Thủ tục hành chính / TTHC) from the National Public Service Portal (DVCQG) by keyword, implementation level, promulgating agency code, category, or full-process online availability.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "q": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200,
                    "description": "Optional search keyword or procedure code (1..200 chars).",
                },
                "level": {
                    "type": "string",
                    "enum": list(PROCEDURE_LEVELS),
                    "description": "Optional implementation level filter ('ministry', 'province', or 'ward').",
                },
                "agency_code": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "description": "Optional promulgating agency code (e.g., 'G12' for Ministry of Finance).",
                },
                "category": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200,
                    "description": "Optional procedure domain/category filter.",
                },
                "full_process": {
                    "type": "boolean",
                    "description": "Optional filter for full-process online public services (dịch vụ công trực tuyến toàn trình).",
                },
                "page": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 1000,
                    "default": 1,
                    "description": "1-based page number (1..1000).",
                },
                "page_size": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 50,
                    "default": 20,
                    "description": "Items per page (1..50).",
                },
            },
        },
    },
    {
        "name": "get_procedure",
        "description": "Retrieve full Vietnamese Administrative Procedure (TTHC) detail by canonical DVCQG code or slug, including execution methods, fees, steps, profile components, attachments, and point-in-time legal-basis drift alerts.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["code_or_slug"],
            "properties": {
                "code_or_slug": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200,
                    "pattern": "^(?!.*\\.\\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$",
                    "description": "Canonical DVCQG procedure code (e.g., '2.002043.H26') or slug.",
                },
                "as_of_date": {
                    "type": "string",
                    "format": "date",
                    "description": "Optional ISO date (YYYY-MM-DD) for point-in-time legal-basis effectiveness and drift evaluation.",
                },
            },
        },
    },
)

COMPLIANCE_SCREENER_TOOL_DEFINITIONS: tuple[LawToolDefinition, ...] = (
    {
        "name": "screen_decree_141",
        "description": "Deterministic Vietnamese tax compliance screener for Decree 141/2026/NĐ-CP (vn/nd/2026/141-nd-cp): screens HKD/individual business 1B VND e-invoice mandate (mode: hkd_einvoice) and SME CIT exemption eligibility (mode: sme_cit_exemption) with exact statutory citations and mandatory requires_accountant_verification: true.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["mode", "annual_revenue_vnd"],
            "properties": {
                "mode": {"type": "string", "enum": ["hkd_einvoice", "sme_cit_exemption"]},
                "locale": {"type": "string", "enum": ["vi", "en"], "default": "vi"},
                "entity_type": {"type": "string", "enum": ["hkd", "individual"]},
                "enterprise_type": {
                    "type": "string",
                    "enum": ["micro_sme", "newly_established_sme", "converted_from_hkd"],
                },
                "tax_period_year": {"type": "integer", "minimum": 2025, "maximum": 2035, "default": 2026},
                "annual_revenue_vnd": {"type": "integer", "minimum": 0, "maximum": 1_000_000_000_000},
                "currently_using_einvoice": {"type": "boolean", "default": False},
                "uses_pos_cash_register": {"type": "boolean", "default": False},
                "first_crossed_in_tax_period": {"type": "boolean"},
                "operating_months_in_reference_period": {"type": "integer", "minimum": 1, "maximum": 12, "default": 12},
                "has_accounting_books_and_invoices": {"type": "boolean", "default": True},
                "is_subsidiary_or_related_to_ineligible_enterprise": {"type": "boolean", "default": False},
                "has_excluded_income": {"type": "boolean", "default": False},
                "established_in_tax_period": {"type": "boolean"},
                "first_period_revenue_is_actual": {"type": "boolean"},
            },
        },
    },
    {
        "name": "screen_decree_441",
        "description": "Deterministic Vietnamese tax compliance screener for Decree 441/2026/NĐ-CP (vn/nd/2026/441-nd-cp): screens high-tech/strategic-tech CIT incentives (mode: cit_incentive) and CIT cash-payment deductibility exceptions at 5M VND (mode: cash_exception) with exact statutory citations and mandatory requires_accountant_verification: true.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["mode"],
            "properties": {
                "mode": {"type": "string", "enum": ["cit_incentive", "cash_exception"]},
                "entity_category": {
                    "type": "string",
                    "enum": [
                        "strategic_tech",
                        "high_tech_group_1",
                        "rd_center",
                        "high_tech_manufacturing",
                        "ordinary_software_ai",
                    ],
                },
                "has_valid_certificate": {"type": "boolean"},
                "certificate_granted_date": {"type": "string", "format": "date"},
                "first_revenue_date": {"type": "string", "format": "date"},
                "first_taxable_income_date": {"type": "string", "format": "date"},
                "assessment_date": {"type": "string", "format": "date"},
                "prior_incentive_applied": {"type": "boolean", "default": False},
                "separate_accounting_maintained": {"type": "boolean", "default": False},
                "expense_category": {
                    "type": "string",
                    "enum": [
                        "agri_direct_producer",
                        "individual_hkd_bang_ke",
                        "remote_payroll_bonus",
                        "general_business_expense",
                    ],
                },
                "tax_period_year": {"type": "integer", "minimum": 2025, "maximum": 2035, "default": 2026},
                "same_day_same_seller_amount_vnd": {"type": "number", "minimum": 0, "maximum": 1_000_000_000_000},
                "seller_resides_in_difficult_area": {"type": "boolean", "default": False},
                "meets_bang_ke_threshold": {"type": "boolean", "default": False},
                "employee_resides_in_difficult_area": {"type": "boolean", "default": False},
                "employee_works_in_difficult_area": {"type": "boolean", "default": False},
                "has_supporting_vouchers": {"type": "boolean", "default": False},
            },
        },
    },
    {
        "name": "check_vat_2027",
        "description": "Deterministic Vietnam VAT 2027 cutover (8% -> 10% on 2027-01-01) & Law 48/2024/QH15 rate checker (vn/luat/2024/48-qh15, vn/nq/2025/204-qh15, vn/nd/2025/174-nd-cp): evaluates eligible/excluded sectors, 2026 fuel special regime, Dec 2026 / Jan 2027 cross-year supply vs. invoice timing under bitemporal e-invoice rules, and credit vs. direct-revenue method with exact statutory citations and mandatory requires_accountant_verification: true.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["category", "supply_date", "invoice_date"],
            "properties": {
                "category": {"type": "string", "enum": list(VAT_CUTOVER_CATEGORIES)},
                "transaction_type": {
                    "type": "string",
                    "enum": list(VAT_TRANSACTION_TYPES),
                    "default": "goods_sale",
                },
                "supply_date": {"type": "string", "format": "date"},
                "invoice_date": {"type": "string", "format": "date"},
                "tax_method": {
                    "type": "string",
                    "enum": list(VAT_TAX_METHODS),
                    "default": "credit",
                },
                "net_amount_vnd": {"type": "number", "minimum": 0, "maximum": 1_000_000_000_000},
                "locale": {"type": "string", "enum": ["vi", "en"], "default": "vi"},
            },
        },
    },
    {
        "name": "check_pit_bhxh_2026",
        "description": "Deterministic Vietnam PIT (Law 109/2025/QH15: 5-bracket progressive schedule + 15.5M/6.2M deductions from 2026-01-01 vs. legacy 2025 7-bracket 11M/4.4M; vn/luat/2025/109-qh15; Decree 253/2026/NĐ-CP Art. 50(2) vn/nd/2026/253-nd-cp raising short-term 10% withholding threshold from 2M to 5M VND/payment from 2026-07-01 with has_valid_pit_commitment & individual_withholding_request) and compulsory BHXH/BHYT/BHTN checker (Social Insurance Law 41/2024/QH15 vn/luat/2024/41-qh15, Employment Law 74/2025/QH15 vn/luat/2025/74-qh15, Decrees 161/2026, 293/2025 & 399/2026): computes exact monthly employee/employer insurance caps, PIT brackets, net take-home, total employer cost, statutory citations, and mandatory requires_accountant_verification: true.",
        "tier": "free",
        "read_only": True,
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["as_of_date", "gross_salary_vnd"],
            "properties": {
                "as_of_date": {"type": "string", "format": "date"},
                "worker_type": {
                    "type": "string",
                    "enum": list(PIT_BHXH_WORKER_TYPES),
                    "default": "vn_employee_contract_3m_plus",
                },
                "tax_residency": {
                    "type": "string",
                    "enum": list(PIT_TAX_RESIDENCIES),
                    "default": "resident",
                },
                "region": {
                    "type": "string",
                    "enum": list(PIT_BHXH_REGIONS),
                    "default": "I",
                },
                "gross_salary_vnd": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 10_000_000_000,
                },
                "insurance_salary_vnd": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 10_000_000_000,
                },
                "dependents_count": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 20,
                    "default": 0,
                },
                "payments_per_month": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 31,
                    "default": 1,
                },
                "has_valid_pit_commitment": {"type": "boolean", "default": False},
                "individual_withholding_request": {"type": "boolean", "default": False},
                "locale": {"type": "string", "enum": ["vi", "en"], "default": "vi"},
            },
        },
    },
)


def _sanitize_gemini_schema(value: Any) -> Any:
    if isinstance(value, list):
        return [_sanitize_gemini_schema(item) for item in value]
    if isinstance(value, dict):
        return {
            k: _sanitize_gemini_schema(v)
            for k, v in value.items()
            if k != "additionalProperties"
        }
    return value


def get_law_tool_definitions(
    *,
    include_paid: bool = True,
    read_only_only: bool = False,
    include_business_risk: bool = True,
    include_regulatory_impact: bool = True,
    include_case_law: bool = True,
    include_templates: bool = True,
    include_hs_tariff: bool = True,
    include_procedures: bool = True,
    include_compliance_screeners: bool = True,
    names: Sequence[LawToolName] | None = None,
) -> list[LawToolDefinition]:
    allowed_names = set(names) if names is not None else None
    source_defs: list[LawToolDefinition] = list(LAW_TOOL_DEFINITIONS)
    if include_regulatory_impact:
        source_defs.extend(REGULATORY_IMPACT_LAW_TOOL_DEFINITIONS)
    if include_case_law:
        source_defs.extend(CASE_LAW_TOOL_DEFINITIONS)
    if include_templates:
        source_defs.extend(TEMPLATE_TOOL_DEFINITIONS)
    if include_business_risk:
        source_defs.extend(BUSINESS_RISK_LAW_TOOL_DEFINITIONS)
    if include_hs_tariff:
        source_defs.extend(HS_TARIFF_TOOL_DEFINITIONS)
    if include_procedures:
        source_defs.extend(PROCEDURES_TOOL_DEFINITIONS)
    if include_compliance_screeners:
        source_defs.extend(COMPLIANCE_SCREENER_TOOL_DEFINITIONS)
    result: list[LawToolDefinition] = []
    for item in source_defs:
        if not include_paid and item["tier"] == "paid":
            continue
        if read_only_only and not item["read_only"]:
            continue
        if allowed_names is not None and item["name"] not in allowed_names:
            continue
        result.append(copy.deepcopy(item))
    return result


def to_openai_tools(
    *,
    include_paid: bool = True,
    read_only_only: bool = False,
    include_business_risk: bool = True,
    include_regulatory_impact: bool = True,
    include_case_law: bool = True,
    include_templates: bool = True,
    include_hs_tariff: bool = True,
    include_procedures: bool = True,
    include_compliance_screeners: bool = True,
    names: Sequence[LawToolName] | None = None,
) -> list[dict[str, Any]]:
    return [
        {
            "type": "function",
            "function": {
                "name": item["name"],
                "description": item["description"],
                "parameters": item["input_schema"],
            },
        }
        for item in get_law_tool_definitions(
            include_paid=include_paid,
            read_only_only=read_only_only,
            include_business_risk=include_business_risk,
            include_regulatory_impact=include_regulatory_impact,
            include_case_law=include_case_law,
            include_templates=include_templates,
            include_hs_tariff=include_hs_tariff,
            include_procedures=include_procedures,
            include_compliance_screeners=include_compliance_screeners,
            names=names,
        )
    ]


def to_anthropic_tools(
    *,
    include_paid: bool = True,
    read_only_only: bool = False,
    include_business_risk: bool = True,
    include_regulatory_impact: bool = True,
    include_case_law: bool = True,
    include_templates: bool = True,
    include_hs_tariff: bool = True,
    include_procedures: bool = True,
    include_compliance_screeners: bool = True,
    names: Sequence[LawToolName] | None = None,
) -> list[dict[str, Any]]:
    return [
        {
            "name": item["name"],
            "description": item["description"],
            "input_schema": item["input_schema"],
        }
        for item in get_law_tool_definitions(
            include_paid=include_paid,
            read_only_only=read_only_only,
            include_business_risk=include_business_risk,
            include_regulatory_impact=include_regulatory_impact,
            include_case_law=include_case_law,
            include_templates=include_templates,
            include_hs_tariff=include_hs_tariff,
            include_procedures=include_procedures,
            include_compliance_screeners=include_compliance_screeners,
            names=names,
        )
    ]


def to_gemini_tools(
    *,
    include_paid: bool = True,
    read_only_only: bool = False,
    include_business_risk: bool = True,
    include_regulatory_impact: bool = True,
    include_case_law: bool = True,
    include_templates: bool = True,
    include_hs_tariff: bool = True,
    include_procedures: bool = True,
    include_compliance_screeners: bool = True,
    names: Sequence[LawToolName] | None = None,
) -> list[dict[str, Any]]:
    return [
        {
            "function_declarations": [
                {
                    "name": item["name"],
                    "description": item["description"],
                    "parameters": _sanitize_gemini_schema(item["input_schema"]),
                }
                for item in get_law_tool_definitions(
                    include_paid=include_paid,
                    read_only_only=read_only_only,
                    include_business_risk=include_business_risk,
                    include_regulatory_impact=include_regulatory_impact,
                    include_case_law=include_case_law,
                    include_templates=include_templates,
                    include_hs_tariff=include_hs_tariff,
                    include_procedures=include_procedures,
                    include_compliance_screeners=include_compliance_screeners,
                    names=names,
                )
            ]
        }
    ]


def execute_law_tool(
    client: DosLawClient,
    name: str,
    arguments: Mapping[str, Any],
    *,
    include_paid: bool = True,
    read_only_only: bool = False,
    include_business_risk: bool = True,
    include_regulatory_impact: bool = True,
    include_case_law: bool = True,
    include_templates: bool = True,
    include_hs_tariff: bool = True,
    include_procedures: bool = True,
    include_compliance_screeners: bool = True,
    names: Sequence[LawToolName] | None = None,
) -> Any:
    allowed = {
        item["name"]
        for item in get_law_tool_definitions(
            include_paid=include_paid,
            read_only_only=read_only_only,
            include_business_risk=include_business_risk,
            include_regulatory_impact=include_regulatory_impact,
            include_case_law=include_case_law,
            include_templates=include_templates,
            include_hs_tariff=include_hs_tariff,
            include_procedures=include_procedures,
            include_compliance_screeners=include_compliance_screeners,
            names=names,
        )
    }
    if name not in allowed:
        raise ValueError(f"Disallowed or unknown DOS Law tool: {name}")

    if name == "search_laws":
        return client.search_laws(
            query=arguments["query"],
            domains=arguments.get("domains"),
            as_of_date=arguments.get("as_of_date"),
            min_tier=arguments.get("min_tier"),
            limit=arguments.get("limit"),
            scope=arguments.get("scope"),
            province=arguments.get("province"),
            doc_type=arguments.get("doc_type"),
            status=arguments.get("status"),
            issuer=arguments.get("issuer"),
            year=arguments.get("year"),
            search_in=arguments.get("search_in"),
        )
    if name == "get_article":
        return client.get_article(
            node_uri=arguments["node_uri"],
            as_of_date=arguments.get("as_of_date"),
        )
    if name == "get_law_as_of":
        return client.get_law_as_of(
            doc_uri=arguments["doc_uri"],
            as_of_date=arguments["as_of_date"],
            locale=arguments.get("locale"),
        )
    if name == "check_effectiveness":
        return client.check_effectiveness(
            doc_uri_or_node_uri=arguments["doc_uri_or_node_uri"],
            as_of_date=arguments["as_of_date"],
        )
    if name == "compare_versions":
        return client.compare_versions(
            node_uri=arguments["node_uri"],
            date_a=arguments["date_a"],
            date_b=arguments["date_b"],
        )
    if name == "get_related_laws":
        return client.get_related_laws(
            doc_uri=arguments["doc_uri"],
            relation_types=arguments.get("relation_types"),
            depth=arguments.get("depth"),
        )
    if name == "get_recent_changes":
        return client.get_recent_changes(
            since_date=arguments["since_date"],
            domains=arguments.get("domains"),
            impact_level=arguments.get("impact_level"),
        )
    if name == "get_wiki_topic":
        return client.get_wiki_topic(
            slug_or_query=arguments["slug_or_query"],
            include_stale=arguments.get("include_stale"),
        )
    if name == "verify_citation":
        return client.verify_citation(
            claim_text=arguments["claim_text"],
            cited_doc_number=arguments["cited_doc_number"],
            cited_article=arguments.get("cited_article"),
            as_of_date=arguments.get("as_of_date"),
        )
    if name == "check_obligations":
        return client.check_obligations(
            entity_profile=arguments.get("entity_profile"),
            entity_profile_id=arguments.get("entity_profile_id"),
            period_ym=arguments["period_ym"],
        )
    if name == "subscribe_changes":
        # Explicit field pick guarantees tenant_org_id is never forwarded.
        return client.subscribe_changes(
            domains=arguments.get("domains"),
            webhook_url=arguments.get("webhook_url"),
            doc_uris=arguments.get("doc_uris"),
            entity_profile_id=arguments.get("entity_profile_id"),
            subscription_scope=arguments.get("subscription_scope"),
            delivery_mode=arguments.get("delivery_mode"),
        )
    if name == "assess_regulatory_impact":
        if "tenant_org_id" in arguments:
            raise ValueError(
                "tenant_org_id is strictly server-bound and must not be provided."
            )
        return client.assess_regulatory_impact(
            date_a=arguments["date_a"],
            date_b=arguments["date_b"],
            node_uri=arguments.get("node_uri"),
            doc_uri=arguments.get("doc_uri"),
            entity_profile=arguments.get("entity_profile"),
            entity_profile_id=arguments.get("entity_profile_id"),
            project_id=arguments.get("project_id"),
            domains=arguments.get("domains"),
        )
    if name == "search_precedents":
        return client.search_case_law_precedents(
            q=arguments.get("q"),
            domain=arguments.get("domain"),
            status=arguments.get("status"),
            year=arguments.get("year"),
            doc_uri=arguments.get("doc_uri"),
            page=arguments.get("page"),
            limit=arguments.get("limit"),
        )
    if name == "get_precedent":
        return client.get_case_law_precedent(
            slug=arguments["slug"],
        )
    if name == "search_templates":
        return client.list_templates(
            q=arguments.get("q"),
            domain=arguments.get("domain"),
            source_type=arguments.get("source_type"),
            status=arguments.get("status"),
            as_of_date=arguments.get("as_of_date"),
            page=arguments.get("page"),
            limit=arguments.get("limit"),
        )
    if name == "get_template":
        return client.get_template_by_id(
            arguments["id"],
            as_of_date=arguments.get("as_of_date"),
        )
    if name == "check_business_risk":
        return client.check_business_risk(
            tax_code=arguments["tax_code"],
            include_industries=arguments.get("include_industries"),
            include_fuzzy_matches=arguments.get("include_fuzzy_matches"),
            force_refresh=arguments.get("force_refresh"),
        )
    if name == "check_invoice_vendor_risk":
        return client.check_invoice_vendor_risk(
            tax_code=arguments["tax_code"],
            invoice_date=arguments["invoice_date"],
            invoice_amount_vnd=arguments.get("invoice_amount_vnd"),
            same_day_total_vnd=arguments.get("same_day_total_vnd"),
            invoice_type=arguments.get("invoice_type"),
        )
    if name == "search_hs_codes":
        return client.search_hs_codes(
            q=arguments["query"],
            chapter=arguments.get("chapter"),
            level=arguments.get("level"),
            regime=arguments.get("regime"),
            as_of=arguments.get("as_of"),
            limit=arguments.get("limit"),
        )
    if name == "get_hs_tariff":
        return client.get_hs_code_detail(
            arguments["hs_code"],
            regime=arguments.get("regime"),
            as_of=arguments.get("as_of"),
        )
    if name == "search_procedures":
        return client.search_procedures(
            q=arguments.get("q"),
            level=arguments.get("level"),
            agency_code=arguments.get("agency_code"),
            category=arguments.get("category"),
            full_process=arguments.get("full_process"),
            page=arguments.get("page"),
            page_size=arguments.get("page_size"),
        )
    if name == "get_procedure":
        return client.get_procedure(
            arguments["code_or_slug"],
            as_of_date=arguments.get("as_of_date"),
        )
    if name in (
        "screen_decree_141",
        "screen_decree_441",
        "check_vat_2027",
        "check_pit_bhxh_2026",
    ):
        raise ValueError(
            f"Tool '{name}' is an MCP-only compliance screener; invoke it via DosLawMcpClient (https://api.dos.ai/mcp/law)."
        )
    raise ValueError(f"Unsupported DOS Law tool: {name}")
