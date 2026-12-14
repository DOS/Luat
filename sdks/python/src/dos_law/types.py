from __future__ import annotations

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
WebhookEventType = Literal[
    "legal.document.published",
    "legal.document.amended",
    "legal.document.repealed",
    "legal.wiki.stale",
    "legal.obligation.impacted",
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


class BrowseCatalogInput(TypedDict):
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


class SubscribeChangesParams(TypedDict):
    """Parameters for Legal Watch subscription.

    tenant_org_id is bound exclusively server-side from the verified gateway
    claim and is intentionally omitted.
    """

    domains: list[str]
    webhook_url: str
    doc_uris: NotRequired[list[str]]
    entity_profile_id: NotRequired[str]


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
    doc_number: NotRequired[str]
    domains: NotRequired[list[str]]
    effective_from: NotRequired[str]
    preliminary: NotRequired[bool]
    summary: NotRequired[str]


WebhookEvent = ObligationImpactedWebhookEvent | StandardLegalWebhookEvent
