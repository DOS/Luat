export type QualityTier = "bronze" | "silver" | "gold";
export type AnswerMode = "knowledge" | "execution";
export type ConfidenceLevel = "high" | "medium" | "insufficient_evidence";
export type EffectivenessStatus =
  | "effective"
  | "amended"
  | "expired"
  | "not_yet_effective";

export type NodeType =
  | "document"
  | "chapter"
  | "section"
  | "article"
  | "clause"
  | "point"
  | "appendix";

export type RelationType =
  | "amends"
  | "amended_by"
  | "replaces"
  | "replaced_by"
  | "repeals"
  | "repealed_by"
  | "partially_repeals"
  | "partially_repealed_by"
  | "guides"
  | "guided_by"
  | "implements"
  | "implemented_by"
  | "cites"
  | "cited_by"
  | "exception_to"
  | "suspends"
  | "suspended_by";

export type CoreRelationType =
  | "amends"
  | "replaces"
  | "repeals"
  | "partially_repeals"
  | "guides"
  | "implements"
  | "cites"
  | "exception_to"
  | "suspends";

export type ImpactLevel = "low" | "medium" | "high" | "critical";
export type WikiVerificationStatus = "auto_generated" | "stale" | "verified";

export interface RelatedModification {
  relation_type: RelationType;
  target_doc: string;
  target_node_uri?: string;
  effective_from: string;
}

export interface EvidenceItem {
  node_uri: string;
  version_id: string;
  doc_number: string;
  quality_tier: QualityTier;
  effectiveness_at_date: EffectivenessStatus;
  valid_range: [string, string | null];
  excerpt: string;
  official_url: string;
  related_modifications: RelatedModification[];
}

export interface WikiContextItem {
  page_id: string;
  slug: string;
  title: string;
  summary_md: string;
  as_of_date: string;
  verification_status: WikiVerificationStatus;
  cited_version_ids: string[];
}

export interface EvidencePack {
  query_as_of_date: string;
  answer_mode: AnswerMode;
  confidence: ConfidenceLevel;
  evidence: EvidenceItem[];
  wiki_context: WikiContextItem[];
  warnings: string[];
}

// 11 Endpoint / MCP Tool Request & Response Types

export interface SearchLawsParams {
  query: string;
  domains?: string[];
  as_of_date?: string;
  min_tier?: QualityTier;
  limit?: number;
}

export interface GetArticleParams {
  node_uri: string;
  as_of_date?: string;
}

export interface GetLawAsOfParams {
  doc_uri: string;
  as_of_date: string;
}

export interface LawAsOfResponse {
  doc_uri: string;
  as_of_date: string;
  consolidation_type: "synthesized" | "official_consolidated";
  disclaimer?: string;
  content_markdown: string;
  evidence_pack?: EvidencePack;
}

export interface CheckEffectivenessParams {
  doc_uri_or_node_uri: string;
  as_of_date: string;
}

export interface CheckEffectivenessResponse {
  uri: string;
  as_of_date: string;
  effectiveness_at_date: EffectivenessStatus;
  valid_range?: [string, string | null];
  evidence_pack?: EvidencePack;
}

export interface CompareVersionsParams {
  node_uri: string;
  date_a: string;
  date_b: string;
}

export interface CompareVersionsResponse {
  node_uri: string;
  date_a: string;
  date_b: string;
  version_id_a: string | null;
  version_id_b: string | null;
  changed: boolean;
  hunks: Array<Record<string, unknown>>;
}

export interface GetRelatedLawsParams {
  doc_uri: string;
  relation_types?: CoreRelationType[];
  depth?: number;
}

export interface GetRelatedLawsResponse {
  doc_uri: string;
  depth: number;
  edges: Array<Record<string, unknown>>;
}

export interface GetRecentChangesParams {
  since_date: string;
  domains?: string[];
  impact_level?: ImpactLevel;
}

export interface GetRecentChangesResponse {
  since_date: string;
  items: Array<Record<string, unknown>>;
}

export interface GetWikiTopicParams {
  slug_or_query: string;
  include_stale?: boolean;
}

export interface GetWikiTopicResponse {
  items: WikiContextItem[];
}

export interface VerifyCitationParams {
  claim_text: string;
  cited_doc_number: string;
  cited_article?: string;
  as_of_date?: string;
}

export type CitationVerdict =
  | "supported"
  | "contradicted"
  | "not_effective_on_date"
  | "citation_not_found"
  | "insufficient_evidence";

export interface VerifyCitationResponse {
  verdict: CitationVerdict;
  evidence_pack: EvidencePack;
}

export interface CheckObligationsParams {
  entity_profile: Record<string, unknown>;
  period_ym: string;
}

export interface CheckObligationsResponse {
  period_ym: string;
  obligations: Array<Record<string, unknown>>;
  evidence_pack: EvidencePack;
}

/**
 * Parameters for Legal Watch subscription.
 * Note: tenant_org_id is bound exclusively server-side from the verified
 * gateway claim and is intentionally absent from this type.
 */
export interface SubscribeChangesParams {
  domains: string[];
  doc_uris?: string[];
  entity_profile_id?: string;
  webhook_url: string;
}

export interface SubscribeChangesResponse {
  subscription_id: string;
  signing_secret: string;
  domains: string[];
  doc_uris?: string[];
  entity_profile_id?: string | null;
  webhook_url: string;
  status: "active" | "paused";
}

export type WebhookEventType =
  | "legal.document.published"
  | "legal.document.amended"
  | "legal.document.repealed"
  | "legal.wiki.stale"
  | "legal.obligation.impacted";

export interface WebhookEvent {
  event_id: string;
  event_type: WebhookEventType;
  occurred_at: string;
  delivery_id: string;
  preliminary?: boolean;
  data: {
    doc_uri?: string;
    doc_number?: string;
    node_uris?: string[];
    domains?: string[];
    effective_from?: string | null;
    affected_entity_profiles?: string[];
    gold_verified?: boolean;
    wiki_slug?: string;
    staleness_reason?: string;
    official_url?: string;
    summary?: string;
    [key: string]: unknown;
  };
}
