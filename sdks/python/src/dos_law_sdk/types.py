from __future__ import annotations

from typing import Any, Literal, NotRequired, TypedDict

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
    "cited_by",
    "exception_to",
    "suspends",
    "suspended_by",
]
ImpactLevel = Literal["low", "medium", "high", "critical"]
WikiVerificationStatus = Literal["auto_generated", "stale", "verified"]
CitationVerdict = Literal[
    "supported",
    "contradicted",
    "not_effective_on_date",
    "citation_not_found",
    "insufficient_evidence",
]
WebhookEventType = Literal[
    "legal.document.published",
    "legal.document.amended",
    "legal.document.repealed",
    "legal.wiki.stale",
    "legal.obligation.impacted",
]


class RelatedModification(TypedDict):
    relation_type: RelationType
    target_doc: str
    effective_from: str
    target_node_uri: NotRequired[str]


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
    summary_md: str
    as_of_date: str
    verification_status: WikiVerificationStatus
    cited_version_ids: list[str]


class EvidencePack(TypedDict):
    query_as_of_date: str
    answer_mode: AnswerMode
    confidence: ConfidenceLevel
    evidence: list[EvidenceItem]
    wiki_context: list[WikiContextItem]
    warnings: list[str]


class SubscribeChangesParams(TypedDict):
    """Parameters for Legal Watch subscription.

    tenant_org_id is bound exclusively server-side from the verified gateway
    claim and is intentionally omitted.
    """

    domains: list[str]
    webhook_url: str
    doc_uris: NotRequired[list[str]]
    entity_profile_id: NotRequired[str]


class WebhookEvent(TypedDict):
    event_id: str
    event_type: WebhookEventType
    occurred_at: str
    delivery_id: str
    preliminary: NotRequired[bool]
    data: dict[str, Any]
