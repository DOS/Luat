from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal, NotRequired, TypedDict

LegalDocType = Literal[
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
]

QualityTier = Literal["bronze", "silver", "gold"]
AnswerMode = Literal["knowledge", "execution"]
ConfidenceLevel = Literal["high", "medium", "insufficient_evidence"]
EffectivenessStatus = Literal[
    "effective", "amended", "expired", "not_yet_effective"
]
NodeType = Literal[
    "document", "chapter", "section", "article", "clause", "point", "appendix"
]
CoreRelationType = Literal[
    "amends",
    "replaces",
    "repeals",
    "partially_repeals",
    "guides",
    "implements",
    "cites",
    "exception_to",
    "suspends",
]
RelationType = Literal[
    "amends",
    "amended_by",
    "replaces",
    "replaced_by",
    "repeals",
    "repealed_by",
    "partially_repeals",
    "partially_repealed_by",
    "guides",
    "guided_by",
    "implements",
    "implemented_by",
    "cites",
    "exception_to",
    "suspends",
    "suspended_by",
]
ImpactLevel = Literal["low", "medium", "high", "critical"]
RegulatoryImpactLevel = Literal["none", "low", "medium", "high", "critical"]
RegulatoryImpactBasis = Literal[
    "mapped_obligations",
    "unmapped_text_change",
    "no_change",
]
REGULATORY_IMPACT_BASES: tuple[RegulatoryImpactBasis, ...] = (
    "mapped_obligations",
    "unmapped_text_change",
    "no_change",
)
WikiVerificationStatus = Literal["auto_generated", "stale", "verified"]
CitationVerdict = Literal[
    "supported",
    "partially_supported",
    "contradicted",
    "not_found",
    "expired",
]
LawErrorCode = Literal[
    "INVALID_URI",
    "INVALID_DATE_RANGE",
    "NOT_FOUND",
    "INSUFFICIENT_EVIDENCE",
    "EXECUTION_GATE_BLOCKED",
    "AI_DISABLED",
    "UNAUTHORIZED",
    "FORBIDDEN_REVIEWER_ROLE",
    "SSRF_BLOCKED",
    "WEBHOOK_REPLAY_EXPIRED",
    "WEBHOOK_SIGNATURE_INVALID",
    "RATE_LIMITED",
    "INTERNAL_ERROR",
]
LegalLocale = Literal["vi", "en"]
SearchInScope = Literal["all", "number", "title", "content"]
JurisdictionScope = Literal["central", "provincial", "all"]
DocumentJurisdictionScope = Literal["central", "provincial"]
VietnamProvinceCode = Literal[
    "ha-noi",
    "ho-chi-minh",
    "hai-phong",
    "da-nang",
    "can-tho",
    "thua-thien-hue",
    "an-giang",
    "ba-ria-vung-tau",
    "bac-giang",
    "bac-kan",
    "bac-lieu",
    "bac-ninh",
    "ben-tre",
    "binh-dinh",
    "binh-duong",
    "binh-phuoc",
    "binh-thuan",
    "ca-mau",
    "cao-bang",
    "dak-lak",
    "dak-nong",
    "dien-bien",
    "dong-nai",
    "dong-thap",
    "gia-lai",
    "ha-giang",
    "ha-nam",
    "ha-tinh",
    "hai-duong",
    "hau-giang",
    "hoa-binh",
    "hung-yen",
    "khanh-hoa",
    "kien-giang",
    "kon-tum",
    "lai-chau",
    "lam-dong",
    "lang-son",
    "lao-cai",
    "long-an",
    "nam-dinh",
    "nghe-an",
    "ninh-binh",
    "ninh-thuan",
    "phu-tho",
    "phu-yen",
    "quang-binh",
    "quang-nam",
    "quang-ngai",
    "quang-ninh",
    "quang-tri",
    "soc-trang",
    "son-la",
    "tay-ninh",
    "thai-binh",
    "thai-nguyen",
    "thanh-hoa",
    "tien-giang",
    "tra-vinh",
    "tuyen-quang",
    "vinh-long",
    "vinh-phuc",
    "yen-bai",
    "ha-tay",
]
VIETNAM_PROVINCE_CODES: tuple[VietnamProvinceCode, ...] = (
    "ha-noi",
    "ho-chi-minh",
    "hai-phong",
    "da-nang",
    "can-tho",
    "thua-thien-hue",
    "an-giang",
    "ba-ria-vung-tau",
    "bac-giang",
    "bac-kan",
    "bac-lieu",
    "bac-ninh",
    "ben-tre",
    "binh-dinh",
    "binh-duong",
    "binh-phuoc",
    "binh-thuan",
    "ca-mau",
    "cao-bang",
    "dak-lak",
    "dak-nong",
    "dien-bien",
    "dong-nai",
    "dong-thap",
    "gia-lai",
    "ha-giang",
    "ha-nam",
    "ha-tinh",
    "hai-duong",
    "hau-giang",
    "hoa-binh",
    "hung-yen",
    "khanh-hoa",
    "kien-giang",
    "kon-tum",
    "lai-chau",
    "lam-dong",
    "lang-son",
    "lao-cai",
    "long-an",
    "nam-dinh",
    "nghe-an",
    "ninh-binh",
    "ninh-thuan",
    "phu-tho",
    "phu-yen",
    "quang-binh",
    "quang-nam",
    "quang-ngai",
    "quang-ninh",
    "quang-tri",
    "soc-trang",
    "son-la",
    "tay-ninh",
    "thai-binh",
    "thai-nguyen",
    "thanh-hoa",
    "tien-giang",
    "tra-vinh",
    "tuyen-quang",
    "vinh-long",
    "vinh-phuc",
    "yen-bai",
    "ha-tay",
)
WebhookErrorCode = Literal[
    "WEBHOOK_REPLAY_EXPIRED",
    "WEBHOOK_SIGNATURE_INVALID",
]
LegalWebhookEventType = Literal[
    "legal.document.published",
    "legal.document.amended",
    "legal.document.repealed",
    "legal.wiki.stale",
    "legal.obligation.impacted",
]
BusinessRiskWebhookEventType = Literal[
    "business.risk.detected",
    "business.status.changed",
]
WebhookEventType = Literal[
    "legal.document.published",
    "legal.document.amended",
    "legal.document.repealed",
    "legal.wiki.stale",
    "legal.obligation.impacted",
    "business.risk.detected",
    "business.status.changed",
]
EntityType = Literal["sme", "hkd", "llc", "jsc", "fdi", "individual", "other"]
TaxMethod = Literal["deduction", "direct", "presumptive"]
GatewayErrorType = Literal[
    "invalid_request_error",
    "permission_error",
    "insufficient_quota",
    "rate_limit_error",
    "server_error",
]
FeedbackCategory = Literal[
    "text_error",
    "effectiveness_status",
    "missing_document",
    "legal_qa_case",
]
PractitionerRole = Literal[
    "accountant",
    "lawyer",
    "hr_specialist",
    "business_owner",
    "researcher",
    "other",
]
AnnotationKind = Literal["bookmark", "note", "watchlist"]


class RelatedModification(TypedDict):
    relation_type: RelationType
    target_doc: str
    effective_from: str
    target_uri: NotRequired[str]


class ExcerptHighlight(TypedDict):
    start: int
    end: int


class EvidenceItem(TypedDict):
    node_uri: str
    version_id: str
    doc_number: str
    quality_tier: QualityTier
    effectiveness_at_date: EffectivenessStatus
    valid_range: list[str | None]
    excerpt: str
    official_url: str
    related_modifications: list[RelatedModification]
    title: NotRequired[str]
    doc_type: NotRequired[str]
    doc_type_label: NotRequired[str]
    issuer: NotRequired[str]
    issued_date: NotRequired[str | None]
    effective_date: NotRequired[str | None]
    domains: NotRequired[list[str]]
    breadcrumb: NotRequired[str]
    highlights: NotRequired[list[ExcerptHighlight]]
    jurisdiction_scope: NotRequired[DocumentJurisdictionScope]
    province_code: NotRequired[VietnamProvinceCode | None]
    province_name: NotRequired[str | None]


BrowseCatalogSort = Literal["issued_desc", "effective_desc", "doc_number_asc"]

CatalogDocTypeInput = Literal[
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
    "hien_phap",
    "bo_luat",
    "nghi_quyet",
    "phap_lenh",
    "lenh",
    "nghi_dinh",
    "quyet_dinh",
    "thong_tu",
    "thong_tu_lien_tich",
    "chi_thi",
    "van_ban_hop_nhat",
    "cong_van",
    "thong_bao",
]


CATALOG_QUERY_MAX_LENGTH = 160


class BrowseCatalogInput(TypedDict):
    q: NotRequired[str]
    domain: NotRequired[str]
    doc_type: NotRequired[CatalogDocTypeInput]
    as_of_date: NotRequired[str]
    status: NotRequired[EffectivenessStatus]
    issuer: NotRequired[str]
    year: NotRequired[int]
    sort: NotRequired[BrowseCatalogSort]
    page: NotRequired[int]
    limit: NotRequired[int]
    scope: NotRequired[JurisdictionScope]
    province: NotRequired[str]


class CatalogFacetBucket(TypedDict):
    key: str
    label: str
    count: int


class CatalogFacets(TypedDict):
    total_documents: int
    counts_by_domain: list[CatalogFacetBucket]
    counts_by_doc_type: list[CatalogFacetBucket]
    counts_by_scope: NotRequired[list[CatalogFacetBucket]]
    counts_by_province: NotRequired[list[CatalogFacetBucket]]


class CatalogPagination(TypedDict):
    page: int
    limit: int
    total_items: int
    total_pages: int


class BrowseCatalogItem(TypedDict):
    doc_uri: str
    doc_number: str
    title: str
    doc_type: LegalDocType
    doc_type_label: str
    issuer: str
    issued_date: str | None
    effective_date: str | None
    domains: list[str]
    effectiveness_status: EffectivenessStatus
    official_url: str | None
    quality_tier: QualityTier
    jurisdiction_scope: NotRequired[DocumentJurisdictionScope]
    province_code: NotRequired[VietnamProvinceCode | None]
    province_name: NotRequired[str | None]


class BrowseCatalogOutput(TypedDict):
    items: list[BrowseCatalogItem]
    pagination: CatalogPagination
    facets: CatalogFacets
    as_of_date: str
    degraded: NotRequired[bool]


CaseLawStatus = Literal["active", "superseded", "revoked"]
CASE_LAW_STATUSES: tuple[CaseLawStatus, ...] = (
    "active",
    "superseded",
    "revoked",
)

CaseLawDomain = Literal[
    "dan-su",
    "hinh-su",
    "hanh-chinh",
    "kinh-doanh-thuong-mai",
    "lao-dong",
    "hon-nhan-gia-dinh",
    "dat-dai",
    "thue-tai-chinh",
    "khac",
]
CASE_LAW_DOMAINS: tuple[CaseLawDomain, ...] = (
    "dan-su",
    "hinh-su",
    "hanh-chinh",
    "kinh-doanh-thuong-mai",
    "lao-dong",
    "hon-nhan-gia-dinh",
    "dat-dai",
    "thue-tai-chinh",
    "khac",
)


class CaseLawLegalBasis(TypedDict):
    id: str
    citation_text: str
    doc_uri: str | None
    node_uri: str | None
    linked_doc_title: NotRequired[str | None]
    ordinal: int


class CaseLawPrecedentSummary(TypedDict):
    id: str
    slug: str
    precedent_number: str
    title: str
    decision_number: str | None
    promulgated_date: str | None
    effective_date: str | None
    status: CaseLawStatus
    domain_slug: CaseLawDomain
    legal_issue: str
    situation_summary: str
    legal_solution: str
    source_url: str
    updated_at: str
    legal_basis_count: int
    linked_legal_basis_count: int


class CaseLawPrecedentDetail(CaseLawPrecedentSummary):
    full_text: str
    legal_bases: list[CaseLawLegalBasis]


class CaseLawSearchInput(TypedDict):
    q: NotRequired[str]
    domain: NotRequired[CaseLawDomain]
    status: NotRequired[CaseLawStatus]
    year: NotRequired[int]
    doc_uri: NotRequired[str]
    page: NotRequired[int]
    limit: NotRequired[int]


class CaseLawDomainFacet(TypedDict):
    domain_slug: CaseLawDomain
    count: int


class CaseLawStatusFacet(TypedDict):
    status: CaseLawStatus
    count: int


class CaseLawYearFacet(TypedDict):
    year: int
    count: int


class CaseLawFacets(TypedDict):
    domains: list[CaseLawDomainFacet]
    statuses: list[CaseLawStatusFacet]
    years: list[CaseLawYearFacet]


class CaseLawSearchOutput(TypedDict):
    items: list[CaseLawPrecedentSummary]
    total: int
    page: int
    limit: int
    facets: CaseLawFacets


class GetCaseLawPrecedentInput(TypedDict):
    slug: str


TemplateSourceType = Literal[
    "procedure_attachment", "statutory_appendix", "curated_contract"
]
TEMPLATE_SOURCE_TYPES: tuple[TemplateSourceType, ...] = (
    "procedure_attachment",
    "statutory_appendix",
    "curated_contract",
)

TemplateSourceFilter = Literal["all", "curated_contract", "procedure", "appendix"]
TEMPLATE_SOURCE_FILTERS: tuple[TemplateSourceFilter, ...] = (
    "all",
    "curated_contract",
    "procedure",
    "appendix",
)

TemplateLanguage = Literal["vi", "vi-en"]
TEMPLATE_LANGUAGES: tuple[TemplateLanguage, ...] = (
    "vi",
    "vi-en",
)

CuratedContractCategory = Literal[
    "lao-dong-nhan-su",
    "thuong-mai-dich-vu",
    "bat-dong-san-thue",
    "doanh-nghiep-dau-tu",
    "dan-su",
]
CURATED_CONTRACT_CATEGORIES: tuple[CuratedContractCategory, ...] = (
    "lao-dong-nhan-su",
    "thuong-mai-dich-vu",
    "bat-dong-san-thue",
    "doanh-nghiep-dau-tu",
    "dan-su",
)


class CuratedLegalBasis(TypedDict):
    doc_uri: str
    doc_number: str
    title: str
    articles: NotRequired[str]
    effective_from: NotRequired[str]
    verified_in_corpus: NotRequired[bool]


class CuratedContractSection(TypedDict):
    heading: str
    clauses: list[str]

TemplateEffectivenessStatus = Literal[
    "valid", "amended", "expired", "not_yet_effective", "unknown"
]
TEMPLATE_EFFECTIVENESS_STATUSES: tuple[TemplateEffectivenessStatus, ...] = (
    "valid",
    "amended",
    "expired",
    "not_yet_effective",
    "unknown",
)

TemplateStatusFilter = Literal["all", "valid", "amended", "expired"]
TEMPLATE_STATUS_FILTERS: tuple[TemplateStatusFilter, ...] = (
    "all",
    "valid",
    "amended",
    "expired",
)

TemplateFileType = Literal["docx", "doc", "pdf", "html"]
TEMPLATE_FILE_TYPES: tuple[TemplateFileType, ...] = (
    "docx",
    "doc",
    "pdf",
    "html",
)


class TemplateLegalBasis(TypedDict):
    doc_uri: str
    doc_number: str | None
    doc_title: str | None
    effectiveness_status: TemplateEffectivenessStatus


class TemplateItem(TypedDict):
    id: str
    title: str
    form_code: str | None
    source_type: TemplateSourceType
    domain: str | None
    issuing_body: str | None
    legal_basis_doc_uri: str | None
    legal_basis_doc_number: str | None
    effectiveness_status: TemplateEffectivenessStatus
    download_url: str | None
    file_type: TemplateFileType | None
    reader_node_uri: str | None
    procedure_code: str | None
    procedure_slug: str | None
    procedure_name: str | None
    language: NotRequired[TemplateLanguage]
    category: NotRequired[str | None]
    summary: NotRequired[str | None]
    placeholders: NotRequired[list[str]]
    sections: NotRequired[list[CuratedContractSection]]
    curated_legal_bases: NotRequired[list[CuratedLegalBasis]]
    compliance_notes: NotRequired[list[str]]
    docx_download_path: NotRequired[str | None]
    updated_at: str | None


class TemplateDetail(TemplateItem):
    as_of_date: str
    file_name: str | None
    component_name: str | None
    preview_text: str | None
    legal_bases: list[TemplateLegalBasis]
    source_url: str | None


class TemplatesPagination(TypedDict):
    page: int
    limit: int
    total: int
    total_pages: int
    has_more: NotRequired[bool]


class TemplatesFilters(TypedDict):
    q: NotRequired[str | None]
    domain: NotRequired[str | None]
    source_type: NotRequired[TemplateSourceFilter]
    status: NotRequired[TemplateStatusFilter]


class TemplatesCountsBySource(TypedDict):
    all: int
    curated_contract: NotRequired[int]
    procedure: int
    appendix: int


@dataclass(frozen=True)
class DownloadTemplateDocxResult:
    data: bytes
    content_type: str
    content_disposition: str | None = None
    filename: str | None = None
    request_id: str | None = None


class TemplatesListInput(TypedDict):
    q: NotRequired[str]
    domain: NotRequired[str]
    source_type: NotRequired[TemplateSourceFilter]
    status: NotRequired[TemplateStatusFilter]
    as_of_date: NotRequired[str]
    page: NotRequired[int]
    limit: NotRequired[int]


class GetTemplateInput(TypedDict):
    id: str
    as_of_date: NotRequired[str]


class TemplatesListResponse(TypedDict):
    items: list[TemplateItem]
    pagination: TemplatesPagination
    as_of_date: str
    filters: TemplatesFilters
    counts_by_source: TemplatesCountsBySource
    available_domains: list[str]


class WikiContextItem(TypedDict):
    page_id: str
    slug: str
    title: str
    as_of_date: str
    verification_status: WikiVerificationStatus
    summary_excerpt: str
    source_version_ids: list[str]


class EvidencePack(TypedDict):
    query_as_of_date: str
    answer_mode: AnswerMode
    confidence: ConfidenceLevel
    evidence: list[EvidenceItem]
    wiki_context: list[WikiContextItem]
    warnings: list[str]


class EntityProfile(TypedDict):
    entity_type: EntityType
    industry_code: NotRequired[str]
    annual_revenue_vnd: NotRequired[float]
    employee_count: NotRequired[int]
    region_code: NotRequired[str]
    tax_method: NotRequired[TaxMethod]


class ObligationSnapshot(TypedDict):
    rule_id: str
    rule_code: str
    domain: str
    title: str
    due_date: str | None
    status: Literal["human_approved"]
    source_version_ids: list[str]
    details_jsonb: dict[str, Any]


class ModifiedObligationDelta(TypedDict):
    rule_code: str
    domain: str
    title: str
    before: ObligationSnapshot
    after: ObligationSnapshot
    changed_fields: list[str]
    change_summary: str


class OperativeAmendingAct(TypedDict):
    doc_uri: str
    doc_number: NotRequired[str | None]
    effective_date: NotRequired[str | None]
    relation_type: NotRequired[str]
    affected_node_uris: NotRequired[list[str]]


class RegulatoryImpactDiffSummary(TypedDict):
    node_uri: str
    version_a_id: str | None
    version_b_id: str | None
    changed: bool
    added_hunks: int
    deleted_hunks: int
    replaced_hunks: int
    amending_doc_number: NotRequired[str | None]
    amending_doc_uri: NotRequired[str | None]
    amendment_effective_date: NotRequired[str | None]
    operative_amending_acts: NotRequired[list[OperativeAmendingAct]]
    consolidated_source_doc_number: NotRequired[str | None]
    consolidated_source_doc_uri: NotRequired[str | None]
    consolidated_source_effective_date: NotRequired[str | None]


class AssessRegulatoryImpactRequest(TypedDict):
    """Request payload for deterministic before-vs-after regulatory impact assessment.

    tenant_org_id is bound exclusively server-side from the verified gateway
    claim and is intentionally omitted.
    """

    date_a: str
    date_b: str
    node_uri: NotRequired[str]
    doc_uri: NotRequired[str]
    entity_profile: NotRequired[EntityProfile]
    entity_profile_id: NotRequired[str]
    project_id: NotRequired[str]
    domains: NotRequired[list[str]]


class AssessRegulatoryImpactResponse(TypedDict):
    target_uri: str
    date_a: str
    date_b: str
    impact_level: RegulatoryImpactLevel
    impact_basis: NotRequired[RegulatoryImpactBasis]
    added_obligations: list[ObligationSnapshot]
    modified_obligations: list[ModifiedObligationDelta]
    removed_obligations: list[ObligationSnapshot]
    affected_rule_codes: list[str]
    action_items: list[str]
    transition_notes: list[str]
    diff_summary: RegulatoryImpactDiffSummary
    source_version_ids: list[str]
    human_review_required: Literal[True]
    warnings: list[str]


WatchSubscriptionScope = Literal["legal", "business_risk_mst", "both"]
WatchDeliveryMode = Literal["in_app_only", "webhook"]
WatchSweepCadence = Literal["daily", "weekly"]

WordDiffOpType = Literal["equal", "delete", "insert"]
DiffHunkOp = Literal["equal", "insert", "delete", "replace"]


class WordDiffOp(TypedDict):
    type: WordDiffOpType
    text: str


class CompareVersionsDiffHunk(TypedDict):
    op: DiffHunkOp
    text_a: NotRequired[str]
    text_b: NotRequired[str]


class CompareVersionsResponse(TypedDict):
    node_uri: str
    date_a: str
    date_b: str
    version_a_id: str | None
    version_b_id: str | None
    changed: bool
    diff_hunks: list[CompareVersionsDiffHunk]
    word_diff_ops: NotRequired[list[WordDiffOp]]
    amending_doc_number: NotRequired[str | None]
    amending_doc_uri: NotRequired[str | None]
    amendment_effective_date: NotRequired[str | None]
    prior_version_date: NotRequired[str | None]


class SubscribeChangesRequest(TypedDict, total=False):
    """Parameters for flexible Legal Watch / MST Watch subscription.

    tenant_org_id is bound exclusively server-side from the verified gateway
    claim and is intentionally omitted.
    """

    domains: list[str]
    doc_uris: list[str]
    entity_profile_id: str
    webhook_url: str | None
    subscription_scope: WatchSubscriptionScope
    delivery_mode: WatchDeliveryMode


SubscribeChangesParams = SubscribeChangesRequest


class SubscribeChangesResponse(TypedDict):
    subscription_id: str
    domains: list[str]
    doc_uris: list[str]
    entity_profile_id: str | None
    webhook_url_host: str | None
    signing_secret_once: str | None
    subscription_scope: NotRequired[WatchSubscriptionScope]
    delivery_mode: NotRequired[WatchDeliveryMode]
    created_at: str


TaxCodeKind = Literal["enterprise", "branch", "household"]
BusinessEntityKind = Literal["enterprise", "branch", "household", "not_found"]
TaxStatusCode = Literal["00", "01", "03", "04", "05", "06", "unknown"]
TaxpayerLookupProvider = Literal["casso_idkit", "vietqr_fallback", "cache_only"]
BusinessRiskNoticeType = Literal[
    "tax_high_risk_invoice",
    "tax_abandoned_address",
    "tax_status_03_ceased",
    "tax_invoice_suspension",
    "tax_invoice_suspension_lifted",
    "tax_debt_public",
    "tax_exit_ban",
    "bhxh_delinquent",
    "procurement_ban",
    "food_safety_violation",
    "securities_sanction",
    "ecommerce_violation",
]
AdverseBusinessRiskNoticeType = Literal[
    "tax_high_risk_invoice",
    "tax_abandoned_address",
    "tax_status_03_ceased",
    "tax_invoice_suspension",
    "tax_debt_public",
    "tax_exit_ban",
    "bhxh_delinquent",
    "procurement_ban",
    "food_safety_violation",
    "securities_sanction",
    "ecommerce_violation",
]
AdverseTaxInvoiceNoticeType = Literal[
    "tax_high_risk_invoice",
    "tax_abandoned_address",
    "tax_status_03_ceased",
    "tax_invoice_suspension",
]
BusinessRiskMatchConfidence = Literal[
    "exact_mst",
    "exact_org_code",
    "normalized_name_address",
]
ExactEntityMatchConfidence = Literal["exact_mst", "exact_org_code"]
LawCommercialTier = Literal[
    "free",
    "usage_based_cloud",
    "enterprise",
    "private_deployment",
]
WatchlistPlan = Literal["free", "starter", "business", "enterprise"]
BusinessRiskOverallStatus = Literal[
    "no_adverse_record",
    "tax_status_abnormal",
    "status_unverified",
    "adverse_bulletin_recorded",
    "not_found",
]
InvoiceType = Literal["vat_einvoice", "sales_einvoice", "pos_cash_register"]
InvoiceTemporalVerdict = Literal[
    "no_notice_recorded_verify_directly",
    "issued_before_notice",
    "issued_during_adverse_notice_window",
    "seller_status_abnormal_date_unknown",
    "seller_status_unverified",
    "seller_not_found",
    "verification_required_unapproved_rule",
]
CashlessProofRequirement = Literal[
    "mandatory",
    "conditional_on_same_day_total",
    "recommended",
    "unknown_amount",
]
ChecklistRequiredLevel = Literal["mandatory", "conditional", "recommended"]
BusinessRiskCorrectionStatus = Literal["open", "in_review", "approved", "rejected"]


class LawEntitlementsResponse(TypedDict):
    tier: LawCommercialTier
    watchlist_plan: WatchlistPlan
    watchlist_max_msts: int
    can_write: bool


class RiskEvidenceSignal(TypedDict):
    record_id: str
    notice_type: BusinessRiskNoticeType
    source_name: str
    notice_number: str
    issuing_authority: str
    notice_date: str
    effective_from: str | None
    effective_to: str | None
    status_summary_verbatim: str
    amount_vnd: int | float | None
    source_url: str
    synced_at: str
    match_confidence: BusinessRiskMatchConfidence
    is_active: bool


class ConfirmedRiskEvidenceSignal(TypedDict):
    record_id: str
    notice_type: AdverseBusinessRiskNoticeType
    source_name: str
    notice_number: str
    issuing_authority: str
    notice_date: str
    effective_from: str | None
    effective_to: str | None
    status_summary_verbatim: str
    amount_vnd: int | float | None
    source_url: str
    synced_at: str
    match_confidence: ExactEntityMatchConfidence
    is_active: Literal[True]


class UpcomingRiskEvidenceSignal(TypedDict):
    record_id: str
    notice_type: AdverseBusinessRiskNoticeType
    source_name: str
    notice_number: str
    issuing_authority: str
    notice_date: str
    effective_from: str | None
    effective_to: str | None
    status_summary_verbatim: str
    amount_vnd: int | float | None
    source_url: str
    synced_at: str
    match_confidence: ExactEntityMatchConfidence
    is_active: Literal[False]


class FuzzyRiskEvidenceSignal(TypedDict):
    record_id: str
    notice_type: BusinessRiskNoticeType
    source_name: str
    notice_number: str
    issuing_authority: str
    notice_date: str
    effective_from: str | None
    effective_to: str | None
    status_summary_verbatim: str
    amount_vnd: int | float | None
    source_url: str
    synced_at: str
    match_confidence: Literal["normalized_name_address"]
    is_active: bool


class TriggeringTaxNoticeSignal(TypedDict):
    record_id: str
    notice_type: AdverseTaxInvoiceNoticeType
    source_name: str
    notice_number: str
    issuing_authority: str
    notice_date: str
    effective_from: str | None
    effective_to: str | None
    status_summary_verbatim: str
    amount_vnd: int | float | None
    source_url: str
    synced_at: str
    match_confidence: ExactEntityMatchConfidence
    is_active: bool


class BusinessIndustryItem(TypedDict):
    code: str
    name: str


class BusinessEntityProfile(TypedDict):
    entity_kind: BusinessEntityKind
    official_name: str | None
    official_address: str | None
    tax_department: str | None
    tax_status_code: TaxStatusCode
    tax_status_verbatim: str | None
    primary_industry: BusinessIndustryItem | None
    industries: list[BusinessIndustryItem]
    provider: TaxpayerLookupProvider
    degraded: bool
    fetched_at: str


class OfficialDeepLinks(TypedDict):
    gdt_taxpayer_lookup: str
    gdt_invoice_risk_lookup: str
    gdt_public_disclosure: str
    moj_secured_transactions: str
    procurement_violators: str
    court_judgments_search: str


class CheckBusinessRiskInput(TypedDict):
    tax_code: str
    include_industries: NotRequired[bool]
    include_fuzzy_matches: NotRequired[bool]
    force_refresh: NotRequired[bool]


class CheckBusinessRiskOutput(TypedDict):
    tax_code: str
    evaluated_at: str
    entity_profile: BusinessEntityProfile
    overall_status: BusinessRiskOverallStatus
    confirmed_signals: list[ConfirmedRiskEvidenceSignal]
    upcoming_notices: NotRequired[list[UpcomingRiskEvidenceSignal]]
    fuzzy_candidates: list[FuzzyRiskEvidenceSignal]
    official_deep_links: OfficialDeepLinks
    coverage_disclaimers: list[str]


class CheckInvoiceVendorRiskInput(TypedDict):
    tax_code: str
    invoice_date: str
    invoice_amount_vnd: NotRequired[int | float]
    same_day_total_vnd: NotRequired[int | float]
    invoice_type: NotRequired[InvoiceType]


class ApprovedApplicableInvoiceRegime(TypedDict):
    regime_label: str
    gate4_approved: Literal[True]
    cashless_threshold_vnd: int | float
    cashless_proof_required: CashlessProofRequirement


class UnapprovedApplicableInvoiceRegime(TypedDict):
    regime_label: str
    gate4_approved: Literal[False]
    cashless_threshold_vnd: None
    cashless_proof_required: None


ApplicableInvoiceRegime = (
    ApprovedApplicableInvoiceRegime | UnapprovedApplicableInvoiceRegime | None
)


class StatutoryCitationItem(TypedDict):
    node_uri: str
    doc_number: str
    heading: str


class ExplanatoryDossierChecklistItem(TypedDict):
    item_code: str
    title_vi: str
    required_level: ChecklistRequiredLevel
    notes_vi: str


class CheckInvoiceVendorRiskOutput(TypedDict):
    tax_code: str
    invoice_date: str
    temporal_verdict: InvoiceTemporalVerdict
    applicable_regime: ApplicableInvoiceRegime
    earliest_subsequent_adverse_notice_date: str | None
    triggering_notices: list[TriggeringTaxNoticeSignal]
    statutory_citations: list[StatutoryCitationItem]
    explanatory_dossier_checklist: list[ExplanatoryDossierChecklistItem]
    warnings: list[str]
    business_risk_summary: CheckBusinessRiskOutput


class MstWatchlistItem(TypedDict):
    item_id: str
    subscription_id: str
    tax_code: str
    label: str | None
    last_tax_status_code: TaxStatusCode | None
    last_active_risk_count: int
    last_risk_digest: str | None
    last_checked_at: str | None
    created_at: str
    updated_at: str


class ListMstWatchlistResponse(TypedDict):
    subscription_id: str | None
    items: list[MstWatchlistItem]
    total: int
    watchlist_plan: WatchlistPlan
    watchlist_max_msts: int
    sweep_cadence: WatchSweepCadence


class AddMstWatchlistItemInput(TypedDict):
    tax_code: str
    label: NotRequired[str | None]


class AddMstWatchlistRequest(TypedDict):
    items: list[AddMstWatchlistItemInput]
    subscription_id: NotRequired[str]


class AddMstWatchlistResponse(TypedDict):
    subscription_id: str
    added: list[MstWatchlistItem]
    skipped_duplicates: list[str]
    total_watched: int
    watchlist_max_msts: int


class DeleteMstWatchlistItemResponse(TypedDict):
    deleted: Literal[True]
    item_id: str
    tax_code: str
    total_watched: int


class CreateBusinessRiskCorrectionRequest(TypedDict):
    tax_code: str
    evidence_note: str
    target_record_id: NotRequired[str | None]
    reinstatement_notice_number: NotRequired[str | None]


class CreateBusinessRiskCorrectionResponse(TypedDict):
    request_id: str
    tax_code: str
    status: BusinessRiskCorrectionStatus
    created_at: str


class FeedbackSubmissionReceipt(TypedDict):
    ticketId: str
    status: Literal["queued_for_review"]
    submittedAt: str
    category: FeedbackCategory
    sanitizedTarget: str
    previewMode: Literal[False]


class TenantAnnotation(TypedDict):
    id: str
    kind: AnnotationKind
    nodeUri: str
    title: str
    noteBody: NotRequired[str]
    updatedAt: str


class ObligationImpactedWebhookEvent(TypedDict):
    event_type: Literal["legal.obligation.impacted"]
    delivery_id: str
    occurred_at: str
    domains: list[str]
    effective_from: str
    affected_entity_profiles: list[str]
    gold_verified: bool
    doc_uri: NotRequired[str]
    node_uri: NotRequired[str]
    doc_number: NotRequired[str]


class StandardLegalWebhookEvent(TypedDict):
    event_type: Literal[
        "legal.document.published",
        "legal.document.amended",
        "legal.document.repealed",
        "legal.wiki.stale",
    ]
    delivery_id: str
    occurred_at: str
    doc_uri: NotRequired[str]
    node_uri: NotRequired[str]
    doc_number: NotRequired[str]
    domains: NotRequired[list[str]]
    effective_from: NotRequired[str]
    preliminary: NotRequired[bool]
    summary: NotRequired[str]


class BusinessRiskDetectedWebhookEvent(TypedDict):
    event_type: Literal["business.risk.detected"]
    delivery_id: str
    occurred_at: str
    tax_code: str
    provenance: ConfirmedRiskEvidenceSignal
    tax_status_code: NotRequired[TaxStatusCode]
    effective_from: NotRequired[str]
    summary: NotRequired[str]
    doc_uri: NotRequired[str]
    node_uri: NotRequired[str]
    doc_number: NotRequired[str]
    domains: NotRequired[list[str]]


class BusinessStatusChangedWebhookEvent(TypedDict):
    event_type: Literal["business.status.changed"]
    delivery_id: str
    occurred_at: str
    tax_code: str
    tax_status_code: TaxStatusCode
    previous_tax_status_code: NotRequired[TaxStatusCode | None]
    effective_from: NotRequired[str]
    summary: NotRequired[str]
    provenance: NotRequired[RiskEvidenceSignal | None]
    doc_uri: NotRequired[str]
    node_uri: NotRequired[str]
    doc_number: NotRequired[str]
    domains: NotRequired[list[str]]


BusinessRiskWebhookEvent = (
    BusinessRiskDetectedWebhookEvent | BusinessStatusChangedWebhookEvent
)

WebhookEvent = (
    ObligationImpactedWebhookEvent
    | StandardLegalWebhookEvent
    | BusinessRiskDetectedWebhookEvent
    | BusinessStatusChangedWebhookEvent
)


# ============================================================================
# HS Code & FTA Tariff Contracts (DOS/DOS.AI#11576)
# ============================================================================

HsTariffRegime = Literal[
    "MFN",
    "NORMAL",
    "EXPORT",
    "VAT",
    "SCT",
    "ATIGA",
    "ACFTA",
    "AJCEP",
    "VJEPA",
    "AKFTA",
    "AANZFTA",
    "AIFTA",
    "VKFTA",
    "VCFTA",
    "VN_EAEU",
    "CPTPP",
    "EVFTA",
    "UKVFTA",
    "RCEP",
    "AHKFTA",
    "VIFTA",
]

HS_TARIFF_REGIMES: tuple[HsTariffRegime, ...] = (
    "MFN",
    "NORMAL",
    "EXPORT",
    "VAT",
    "SCT",
    "ATIGA",
    "ACFTA",
    "AJCEP",
    "VJEPA",
    "AKFTA",
    "AANZFTA",
    "AIFTA",
    "VKFTA",
    "VCFTA",
    "VN_EAEU",
    "CPTPP",
    "EVFTA",
    "UKVFTA",
    "RCEP",
    "AHKFTA",
    "VIFTA",
)

HsFtaRegime = Literal[
    "ATIGA",
    "ACFTA",
    "AJCEP",
    "VJEPA",
    "AKFTA",
    "AANZFTA",
    "AIFTA",
    "VKFTA",
    "VCFTA",
    "VN_EAEU",
    "CPTPP",
    "EVFTA",
    "UKVFTA",
    "RCEP",
    "AHKFTA",
    "VIFTA",
]

HS_FTA_REGIMES: tuple[HsFtaRegime, ...] = (
    "ATIGA",
    "ACFTA",
    "AJCEP",
    "VJEPA",
    "AKFTA",
    "AANZFTA",
    "AIFTA",
    "VKFTA",
    "VCFTA",
    "VN_EAEU",
    "CPTPP",
    "EVFTA",
    "UKVFTA",
    "RCEP",
    "AHKFTA",
    "VIFTA",
)

HsCodeLevel = Literal[2, 4, 6, 8]

HS_CODE_LEVELS: tuple[HsCodeLevel, ...] = (2, 4, 6, 8)

HsTariffCurrency = Literal["VND", "USD"]

HS_TARIFF_CURRENCIES: tuple[HsTariffCurrency, ...] = ("VND", "USD")


class HsCodeSummary(TypedDict):
    code: str
    code_formatted: str
    parent_code: str | None
    level: HsCodeLevel
    chapter: str
    description_vi: str
    description_en: str | None
    unit_vi: str | None
    unit_en: str | None
    source_doc_uri: str | None
    source_url: str | None
    valid_range: list[str | None]
    mfn_rate_pct: NotRequired[int | float | None]
    mfn_rate_text: NotRequired[str | None]
    best_fta_regime: NotRequired[HsTariffRegime | None]
    best_fta_rate_pct: NotRequired[int | float | None]
    best_fta_rate_text: NotRequired[str | None]
    best_fta_co_form: NotRequired[str | None]
    updated_at: str


class HsTariffRate(TypedDict):
    id: str
    hs_code: str
    regime: HsTariffRegime
    rate_pct: int | float | None
    rate_text: str
    in_quota_rate_pct: int | float | None
    out_quota_rate_pct: int | float | None
    co_form: str | None
    source_doc_uri: str | None
    source_url: str | None
    notes: str | None
    effective_year: int | None
    is_overlay: NotRequired[bool]
    valid_range: list[str | None]
    updated_at: str


class HsCodeBreadcrumbItem(TypedDict):
    code: str
    code_formatted: str
    level: HsCodeLevel
    description_vi: str
    description_en: str | None


class HsCodeDetail(HsCodeSummary):
    as_of: NotRequired[str]
    breadcrumb: list[HsCodeBreadcrumbItem]
    children: list[HsCodeSummary]
    rates: list[HsTariffRate]
    best_preferential_rate: NotRequired[HsTariffRate | None]


class HsCodeSearchResponse(TypedDict):
    items: list[HsCodeSummary]
    total: int
    page: int
    limit: int
    as_of: str | None


class HsTariffCalculateRequest(TypedDict):
    hs_code: str
    cif_value: int | float
    currency: NotRequired[HsTariffCurrency]
    exchange_rate_vnd: NotRequired[int | float]
    regime: NotRequired[HsTariffRegime]
    vat_rate_pct: NotRequired[int | float]
    sct_rate_pct: NotRequired[int | float]
    as_of: NotRequired[str]


class HsTariffCalculateResponse(TypedDict):
    hs_code: str
    code_formatted: str
    description_vi: str
    regime: HsTariffRegime
    co_form: str | None
    as_of: str
    cif_value: int | float
    currency: HsTariffCurrency
    exchange_rate_vnd: int | float | None
    cif_value_vnd: int | float
    import_duty_rate_pct: int | float | None
    import_duty_rate_text: str
    import_duty_vnd: int | float
    sct_rate_pct: int | float | None
    sct_vnd: int | float
    vat_rate_pct: int | float | None
    vat_rate_text: str
    vat_vnd: int | float
    total_tax_vnd: int | float
    landed_cost_vnd: int | float
    source_doc_uri: str | None
    notes: str | None


class SearchHsCodesMcpOutput(TypedDict):
    items: list[HsCodeSummary]
    total: int
    as_of: str | None


# ============================================================================
# Administrative Procedures (TTHC) Contracts (DOS/DOS.AI#11643)
# ============================================================================

ProcedureLevel = Literal["ministry", "province", "ward"]

PROCEDURE_LEVELS: tuple[ProcedureLevel, ...] = ("ministry", "province", "ward")

ProcedureDriftSeverity = Literal[
    "expired",
    "partially_repealed",
    "amended",
    "not_yet_effective",
]

PROCEDURE_DRIFT_SEVERITIES: tuple[ProcedureDriftSeverity, ...] = (
    "expired",
    "partially_repealed",
    "amended",
    "not_yet_effective",
)


class ProcedureNamedRef(TypedDict):
    id: NotRequired[str | None]
    code: NotRequired[str | None]
    name: str


class ProcedureFee(TypedDict):
    type: NotRequired[str | None]
    value: NotRequired[int | float | None]
    currency_name: NotRequired[str | None]
    description: NotRequired[str | None]


class ProcedureExecutionMethod(TypedDict):
    submission_method: str
    processing_time: NotRequired[int | float | None]
    processing_time_unit: NotRequired[str | None]
    description: NotRequired[str | None]
    fees: list[ProcedureFee]


class ProcedureExecutionStep(TypedDict):
    step_order: int
    name: NotRequired[str | None]
    description: str


class ProcedureProfileAttachmentRef(TypedDict):
    id: str
    file_name: str


class ProcedureProfileComponent(TypedDict):
    profile_component_id: NotRequired[str | None]
    code: NotRequired[str | None]
    name: str
    original_qty: NotRequired[int | None]
    copy_qty: NotRequired[int | None]
    required: bool
    attachments: list[ProcedureProfileAttachmentRef]


class ProcedureExecutionCase(TypedDict):
    name: str
    profile_components: list[ProcedureProfileComponent]


class ProcedureAttachment(TypedDict):
    id: str
    dvcqg_file_id: str
    file_name: str
    component_name: str | None
    case_name: str | None
    storage_uri: str | None
    mime_type: str | None
    byte_size: int | None
    ordinal: int


class ProcedureLegalBasis(TypedDict):
    id: str
    raw_code: str
    doc_number: str
    title: str
    ordinal: int
    doc_uri: str | None
    linked_doc_title: NotRequired[str | None]
    effectiveness_status: EffectivenessStatus | None
    is_partially_repealed: bool
    drift_alert: bool
    drift_severity: NotRequired[ProcedureDriftSeverity | None]
    drift_message: NotRequired[str | None]


class ProcedureSummary(TypedDict):
    id: str
    dvcqg_id: str
    procedure_code: str
    slug: str
    name: str
    formality_type: str
    state: str
    decision_number: str | None
    decision_date: str | None
    publication_date: str | None
    promulgating_agency_code: str | None
    promulgating_agency_name: str | None
    executing_agencies: str | None
    is_ministry: bool
    is_province: bool
    is_ward: bool
    is_other_agency: bool
    is_full_process: bool
    is_non_territorial: bool
    is_offline_only: bool
    categories: list[str]
    source_url: str
    source_updated_at: str | None
    legal_basis_count: int
    linked_legal_basis_count: int
    has_drift_alert: bool


class ProcedureDetail(ProcedureSummary):
    executing_agencies_details: list[ProcedureNamedRef]
    categories_details: list[ProcedureNamedRef]
    subject_types: list[ProcedureNamedRef]
    results: list[ProcedureNamedRef]
    execution_methods: list[ProcedureExecutionMethod]
    execution_steps: list[ProcedureExecutionStep]
    execution_cases: list[ProcedureExecutionCase]
    requirements_and_conditions: str | None
    legal_bases: list[ProcedureLegalBasis]
    attachments: list[ProcedureAttachment]
    as_of_date: str
    content_sha256: str


class ProcedurePagination(TypedDict):
    page: int
    page_size: int
    total_items: int
    total_pages: int


class ProcedureSearchFilters(TypedDict):
    q: str | None
    level: ProcedureLevel | None
    agency_code: str | None
    category: str | None
    full_process: bool | None


class ProcedureSearchResponse(TypedDict):
    items: list[ProcedureSummary]
    pagination: ProcedurePagination
    filters: ProcedureSearchFilters


class ProcedureSearchInput(TypedDict, total=False):
    q: str
    level: ProcedureLevel
    agency_code: str
    category: str
    full_process: bool
    page: int
    page_size: int


class ModifyingEdge(TypedDict):
    edge_id: str
    relation_type: CoreRelationType
    source_node_uri: str
    effective_from: str
    notes: NotRequired[str | None]


class CheckEffectivenessOutput(TypedDict):
    uri: str
    as_of_date: str
    effectiveness_status: EffectivenessStatus
    valid_range: list[str | None] | None
    modifying_edges: list[ModifyingEdge]
    warnings: list[str]


VatCutoverCategory = Literal[
    "standard_general",
    "coal_eligible_8",
    "gasoline_fuel",
    "excluded_telecom_finance_real_estate",
    "excluded_metals_mining",
    "excluded_sct_goods",
    "rate_5_percent",
    "rate_0_percent",
    "vat_exempt",
    "uncertain_mixed_bundle",
]
VAT_CUTOVER_CATEGORIES: tuple[VatCutoverCategory, ...] = (
    "standard_general",
    "coal_eligible_8",
    "gasoline_fuel",
    "excluded_telecom_finance_real_estate",
    "excluded_metals_mining",
    "excluded_sct_goods",
    "rate_5_percent",
    "rate_0_percent",
    "vat_exempt",
    "uncertain_mixed_bundle",
)

VatTransactionType = Literal[
    "goods_sale",
    "service_completion",
    "construction_handover",
    "periodic_reconciliation",
    "advance_payment",
]
VAT_TRANSACTION_TYPES: tuple[VatTransactionType, ...] = (
    "goods_sale",
    "service_completion",
    "construction_handover",
    "periodic_reconciliation",
    "advance_payment",
)

VatTaxMethod = Literal["credit", "direct_revenue"]
VAT_TAX_METHODS: tuple[VatTaxMethod, ...] = ("credit", "direct_revenue")

VatCutoverStatus = Literal[
    "determined",
    "transition_caution",
    "exempt",
    "verify_with_accountant",
]

VatCutoverRegime = Literal[
    "reduced_8_in_window",
    "reverted_10_post_cutover",
    "transition_dec_supply_jan_invoice",
    "transition_dec_supply_jan_invoice_late_risk",
    "transition_jan_supply_dec_invoice",
    "excluded_sector_always_10",
    "fuel_2026_special_regime",
    "statutory_5_percent",
    "statutory_0_percent",
    "statutory_exempt",
    "pre_nq204_window",
    "requires_classification_review",
]


class ComplianceScreenerCitation(TypedDict):
    node_uri: str
    doc_number: str
    article_label: str
    summary: str
    reader_path: str


class VatCutoverCalculation(TypedDict):
    net_amount_vnd: float
    vat_rate_percent: float
    vat_amount_vnd: float
    gross_amount_vnd: float
    standard_10_vat_amount_vnd: float
    vat_savings_vs_10_vnd: float


class CheckVat2027Input(TypedDict):
    category: VatCutoverCategory
    supply_date: str
    invoice_date: str
    transaction_type: NotRequired[VatTransactionType]
    tax_method: NotRequired[VatTaxMethod]
    net_amount_vnd: NotRequired[int | float]
    locale: NotRequired[LegalLocale]


class CheckVat2027Result(TypedDict):
    status: VatCutoverStatus
    regime: VatCutoverRegime
    applicable_rate_percent: float | None
    rate_badge: str
    direct_method_note: NotRequired[str]
    headline: str
    summary: str
    matched_rule_codes: list[str]
    reasons: list[str]
    warnings: list[str]
    invoice_action_steps: list[str]
    citations: list[ComplianceScreenerCitation]
    calculation: NotRequired[VatCutoverCalculation]
    requires_accountant_verification: Literal[True]
    disclaimer: str


Decree141CheckerMode = Literal["hkd_einvoice", "sme_cit_exemption"]
Decree141Verdict = Literal[
    "mandatory", "voluntary", "eligible", "conditional", "not_eligible"
]
Decree441AdvisorMode = Literal["cit_incentive", "cash_exception"]
Decree441Verdict = Literal["eligible", "conditional", "not_eligible"]

PitBhxhWorkerType = Literal[
    "vn_employee_contract_3m_plus",
    "vn_employee_contract_1m_to_3m",
    "vn_part_time_3m_plus",
    "vn_part_time_1m_to_3m",
    "foreign_employee_contract_12m_plus",
    "short_term_service_under_1m",
]
PIT_BHXH_WORKER_TYPES: tuple[PitBhxhWorkerType, ...] = (
    "vn_employee_contract_3m_plus",
    "vn_employee_contract_1m_to_3m",
    "vn_part_time_3m_plus",
    "vn_part_time_1m_to_3m",
    "foreign_employee_contract_12m_plus",
    "short_term_service_under_1m",
)

PitTaxResidency = Literal["resident", "non_resident"]
PIT_TAX_RESIDENCIES: tuple[PitTaxResidency, ...] = ("resident", "non_resident")

PitBhxhRegion = Literal["I", "II", "III", "IV"]
PIT_BHXH_REGIONS: tuple[PitBhxhRegion, ...] = ("I", "II", "III", "IV")

PitBhxhStatus = Literal["calculated", "caution", "verify_with_accountant"]

PitRegime = Literal[
    "law_109_2025_5_bracket",
    "legacy_2025_7_bracket",
    "flat_20_non_resident",
    "withholding_10_short_term",
]


class CheckPitBhxh2026Input(TypedDict):
    as_of_date: str
    gross_salary_vnd: int | float
    worker_type: NotRequired[PitBhxhWorkerType]
    tax_residency: NotRequired[PitTaxResidency]
    region: NotRequired[PitBhxhRegion]
    insurance_salary_vnd: NotRequired[int | float]
    dependents_count: NotRequired[int]
    payments_per_month: NotRequired[int]
    has_valid_pit_commitment: NotRequired[bool]
    individual_withholding_request: NotRequired[bool]
    locale: NotRequired[LegalLocale]


class PitBracketLine(TypedDict):
    bracket: int
    from_vnd: float
    to_vnd: float | None
    rate_percent: float
    taxable_portion_vnd: float
    tax_amount_vnd: float


class InsuranceContributionBreakdown(TypedDict):
    compulsory_bhxh: bool
    compulsory_bhyt: bool
    compulsory_bhtn: bool
    declared_insurance_salary_vnd: float
    reference_level_vnd: float
    regional_minimum_wage_vnd: float
    bhxh_bhyt_cap_vnd: float
    bhtn_cap_vnd: float
    bhxh_bhyt_base_vnd: float
    bhtn_base_vnd: float
    employee_bhxh_rate_percent: float
    employee_bhyt_rate_percent: float
    employee_bhtn_rate_percent: float
    employee_total_rate_percent: float
    employee_bhxh_vnd: float
    employee_bhyt_vnd: float
    employee_bhtn_vnd: float
    employee_total_vnd: float
    employer_bhxh_rate_percent: float
    employer_bhyt_rate_percent: float
    employer_bhtn_rate_percent: float
    employer_total_rate_percent: float
    employer_bhxh_vnd: float
    employer_bhyt_vnd: float
    employer_bhtn_vnd: float
    employer_total_vnd: float


class PitCalculationBreakdown(TypedDict):
    pit_regime: PitRegime
    gross_salary_vnd: float
    employee_insurance_deduction_vnd: float
    personal_deduction_vnd: float
    dependent_deduction_per_person_vnd: float
    dependents_count: int
    dependent_deduction_total_vnd: float
    total_deductions_vnd: float
    taxable_income_vnd: float
    pit_amount_vnd: float
    effective_pit_rate_percent: float
    marginal_pit_rate_percent: float
    brackets: list[PitBracketLine]


class PayrollSummary(TypedDict):
    gross_salary_vnd: float
    employee_insurance_vnd: float
    pit_vnd: float
    net_take_home_vnd: float
    employer_insurance_vnd: float
    total_employer_cost_vnd: float


class CheckPitBhxh2026Result(TypedDict):
    status: PitBhxhStatus
    as_of_date: str
    regime_badge: str
    headline: str
    summary: str
    matched_rule_codes: list[str]
    insurance: NotRequired[InsuranceContributionBreakdown]
    pit: NotRequired[PitCalculationBreakdown]
    payroll: NotRequired[PayrollSummary]
    reasons: list[str]
    warnings: list[str]
    compliance_checklist: list[str]
    citations: list[ComplianceScreenerCitation]
    requires_accountant_verification: Literal[True]
    disclaimer: str
