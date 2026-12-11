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
    "UNAUTHORIZED",
    "FORBIDDEN_REVIEWER_ROLE",
    "SSRF_BLOCKED",
    "WEBHOOK_REPLAY_EXPIRED",
    "WEBHOOK_SIGNATURE_INVALID",
    "RATE_LIMITED",
    "INTERNAL_ERROR",
]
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
