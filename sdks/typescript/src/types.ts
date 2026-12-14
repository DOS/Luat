export type LegalDocType =
  | "hp"
  | "bl"
  | "luat"
  | "nq"
  | "pl"
  | "l"
  | "nd"
  | "qd"
  | "tt"
  | "ttlt"
  | "ct"
  | "vbhn"
  | "cv"
  | "tb"
  | "khac";

export type QualityTier = "bronze" | "silver" | "gold";
export type JurisdictionScope = "central" | "provincial" | "all";
export type DocumentJurisdictionScope = "central" | "provincial";

export const VIETNAM_PROVINCE_CODES = [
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
] as const;

export type VietnamProvinceCode = (typeof VIETNAM_PROVINCE_CODES)[number];

export type AnswerMode = "knowledge" | "execution";
export type ConfidenceLevel = "high" | "medium" | "insufficient_evidence";
export const EFFECTIVENESS_STATUSES = [
  "effective",
  "amended",
  "expired",
  "not_yet_effective",
] as const;

export type EffectivenessStatus = (typeof EFFECTIVENESS_STATUSES)[number];

export const SEARCH_IN_SCOPES = ["all", "number", "title", "content"] as const;

export type SearchInScope = (typeof SEARCH_IN_SCOPES)[number];

export type NodeType =
  | "document"
  | "chapter"
  | "section"
  | "article"
  | "clause"
  | "point"
  | "appendix";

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
  | "exception_to"
  | "suspends"
  | "suspended_by";

export type ImpactLevel = "low" | "medium" | "high" | "critical";
export type WikiVerificationStatus = "auto_generated" | "stale" | "verified";

export type LawErrorCode =
  | "INVALID_URI"
  | "INVALID_DATE_RANGE"
  | "NOT_FOUND"
  | "INSUFFICIENT_EVIDENCE"
  | "EXECUTION_GATE_BLOCKED"
  | "AI_DISABLED"
  | "UNAUTHORIZED"
  | "FORBIDDEN_REVIEWER_ROLE"
  | "SSRF_BLOCKED"
  | "WEBHOOK_REPLAY_EXPIRED"
  | "WEBHOOK_SIGNATURE_INVALID"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";

export type GatewayErrorType =
  | "invalid_request_error"
  | "permission_error"
  | "insufficient_quota"
  | "rate_limit_error"
  | "server_error";

export interface LawApiErrorBody {
  error: {
    type?: GatewayErrorType | string;
    code: LawErrorCode | string;
    message: string;
    request_id?: string;
  };
}

export interface RelatedModification {
  relation_type: RelationType;
  target_doc: string;
  target_uri?: string;
  effective_from: string;
}

export interface ExcerptHighlight {
  start: number;
  end: number;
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
  title?: string;
  doc_type?: string;
  doc_type_label?: string;
  issuer?: string;
  issued_date?: string | null;
  effective_date?: string | null;
  domains?: string[];
  breadcrumb?: string;
  highlights?: ExcerptHighlight[];
  jurisdiction_scope?: DocumentJurisdictionScope;
  province_code?: VietnamProvinceCode | null;
  province_name?: string | null;
}

export interface WikiContextItem {
  page_id: string;
  slug: string;
  title: string;
  as_of_date: string;
  verification_status: WikiVerificationStatus;
  summary_excerpt: string;
  source_version_ids: string[];
}

export interface EvidencePack {
  query_as_of_date: string;
  answer_mode: AnswerMode;
  confidence: ConfidenceLevel;
  evidence: EvidenceItem[];
  wiki_context: WikiContextItem[];
  warnings: string[];
}

export type EntityType =
  | "sme"
  | "hkd"
  | "llc"
  | "jsc"
  | "fdi"
  | "individual"
  | "other";

export type TaxMethod = "deduction" | "direct" | "presumptive";

export interface EntityProfile {
  entity_type: EntityType;
  industry_code?: string;
  annual_revenue_vnd?: number;
  employee_count?: number;
  region_code?: string;
  tax_method?: TaxMethod;
}

// 11 Endpoint / MCP Tool Request & Response Types (synced with packages/luat-contracts)

export interface SearchLawsParams {
  query: string;
  domains?: string[];
  as_of_date?: string;
  min_tier?: QualityTier;
  limit?: number;
  scope?: JurisdictionScope;
  province?: string;
  doc_type?: CatalogDocTypeInput;
  status?: EffectivenessStatus;
  issuer?: string;
  year?: number;
  search_in?: SearchInScope;
}

export interface GetArticleParams {
  node_uri: string;
  as_of_date?: string;
}

export interface GetArticleResponse {
  breadcrumbs: Array<{
    node_uri: string;
    heading: string | null;
  }>;
  evidence_pack: EvidencePack;
}

export type LegalLocale = "vi" | "en";

export interface GetLawAsOfParams {
  doc_uri: string;
  as_of_date: string;
  locale?: LegalLocale;
}

export interface LawAsOfResponse {
  doc_uri: string;
  as_of_date: string;
  consolidation_type: "synthesized" | "official_consolidated";
  official_source_disclaimer: string;
  evidence_pack: EvidencePack;
}

export interface CheckEffectivenessParams {
  doc_uri_or_node_uri: string;
  as_of_date: string;
}

export interface CheckEffectivenessResponse {
  uri: string;
  as_of_date: string;
  effectiveness_status: EffectivenessStatus;
  valid_range: [string, string | null] | null;
  modifying_edges: Array<{
    edge_id: string;
    relation_type: CoreRelationType;
    source_node_uri: string;
    effective_from: string;
  }>;
  warnings: string[];
}

export interface CompareVersionsParams {
  node_uri: string;
  date_a: string;
  date_b: string;
}

export interface DiffHunk {
  op: "equal" | "insert" | "delete" | "replace";
  text_a?: string;
  text_b?: string;
}

export interface CompareVersionsResponse {
  node_uri: string;
  date_a: string;
  date_b: string;
  version_a_id: string | null;
  version_b_id: string | null;
  changed: boolean;
  diff_hunks: DiffHunk[];
}

export interface GetRelatedLawsParams {
  doc_uri: string;
  relation_types?: CoreRelationType[];
  depth?: number;
}

export interface GetRelatedLawsResponse {
  root_doc_uri: string;
  depth: number;
  edges: Array<{
    edge_id: string;
    source_node_uri: string;
    target_node_uri: string;
    relation_type: CoreRelationType;
    valid_range: [string, string | null];
    confidence: number;
  }>;
}

export interface GetRecentChangesParams {
  since_date: string;
  domains?: string[];
  impact_level?: ImpactLevel;
}

export interface GetRecentChangesResponse {
  since_date: string;
  changes: Array<{
    doc_uri: string;
    doc_number: string;
    title: string;
    change_type: "published" | "amended" | "repealed" | "upcoming_effective";
    effective_from: string;
    impact_level: ImpactLevel;
    preliminary: boolean;
    domains: string[];
  }>;
}

export type BrowseCatalogSort =
  | "issued_desc"
  | "effective_desc"
  | "doc_number_asc";

export const CATALOG_DOC_TYPE_INPUT_VALUES = [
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
] as const;

export type CatalogDocTypeInput =
  (typeof CATALOG_DOC_TYPE_INPUT_VALUES)[number];

export interface BrowseCatalogInput {
  domain?: string;
  doc_type?: CatalogDocTypeInput;
  as_of_date?: string;
  status?: EffectivenessStatus;
  issuer?: string;
  year?: number;
  sort?: BrowseCatalogSort;
  page?: number;
  limit?: number;
  scope?: JurisdictionScope;
  province?: string;
}

export interface CatalogFacetBucket {
  key: string;
  label: string;
  count: number;
}

export interface CatalogPagination {
  page: number;
  limit: number;
  total_items: number;
  total_pages: number;
}

export interface BrowseCatalogItem {
  doc_uri: string;
  doc_number: string;
  title: string;
  doc_type: LegalDocType;
  doc_type_label: string;
  issuer: string;
  issued_date: string | null;
  effective_date: string | null;
  domains: string[];
  effectiveness_status: EffectivenessStatus;
  official_url: string | null;
  quality_tier: QualityTier;
  jurisdiction_scope?: DocumentJurisdictionScope;
  province_code?: VietnamProvinceCode | null;
  province_name?: string | null;
}

export interface BrowseCatalogOutput {
  items: BrowseCatalogItem[];
  pagination: CatalogPagination;
  facets: {
    total_documents: number;
    counts_by_domain: CatalogFacetBucket[];
    counts_by_doc_type: CatalogFacetBucket[];
    counts_by_scope?: CatalogFacetBucket[];
    counts_by_province?: CatalogFacetBucket[];
  };
  as_of_date: string;
}

export interface GetWikiTopicParams {
  slug_or_query: string;
  include_stale?: boolean;
}

export interface GetWikiTopicResponse {
  page_id: string;
  slug: string;
  category: string;
  title: string;
  summary_md: string;
  as_of_date: string;
  verification_status: WikiVerificationStatus;
  staleness_reason: string | null;
  source_version_ids: string[];
}

export interface VerifyCitationParams {
  claim_text: string;
  cited_doc_number: string;
  cited_article?: string;
  as_of_date?: string;
}

export type CitationVerdict =
  | "supported"
  | "partially_supported"
  | "contradicted"
  | "not_found"
  | "expired";

export interface VerifyCitationResponse {
  verdict: CitationVerdict;
  citation_exists: boolean;
  effective_on_date: boolean | null;
  evidence_pack: EvidencePack;
}

/**
 * Parameters for compliance obligation lookup.
 * Supply either an inline `entity_profile` or a saved tenant `entity_profile_id` (UUID).
 */
export interface CheckObligationsParams {
  entity_profile?: EntityProfile;
  entity_profile_id?: string;
  period_ym: string;
}

export interface ComplianceObligation {
  rule_id: string;
  rule_code: string;
  domain: string;
  title: string;
  due_date: string | null;
  status: "human_approved";
  source_version_ids: string[];
  details_jsonb: Record<string, unknown>;
}

export interface CheckObligationsResponse {
  period_ym: string;
  obligations: ComplianceObligation[];
  warnings: string[];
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
  domains: string[];
  doc_uris: string[];
  entity_profile_id: string | null;
  webhook_url_host: string;
  signing_secret_once: string;
  created_at: string;
}

export interface WatchSubscriptionSummary {
  subscription_id: string;
  domains: string[];
  doc_uris: string[];
  entity_profile_id: string | null;
  webhook_url_host: string;
  active?: boolean;
  created_at: string;
}

export interface ListWatchSubscriptionsResponse {
  subscriptions: WatchSubscriptionSummary[];
}

export interface DeleteWatchSubscriptionResponse {
  deleted: boolean;
}

export type FeedbackCategory =
  | "text_error"
  | "effectiveness_status"
  | "missing_document"
  | "legal_qa_case";

export type PractitionerRole =
  | "accountant"
  | "lawyer"
  | "hr_specialist"
  | "business_owner"
  | "researcher"
  | "other";

export interface FeedbackSubmissionParams {
  category: FeedbackCategory;
  summary: string;
  node_uri?: string;
  doc_number?: string;
  as_of_date?: string;
  official_reference_url?: string;
  practitioner_role?: PractitionerRole;
}

export interface FeedbackSubmissionReceipt {
  ticketId: string;
  status: "queued_for_review";
  submittedAt: string;
  category: FeedbackCategory;
  sanitizedTarget: string;
  previewMode: false;
}

export type AnnotationKind = "bookmark" | "note" | "watchlist";

export interface CreateAnnotationParams {
  kind: AnnotationKind;
  node_uri: string;
  title: string;
  note_body?: string;
}

export interface TenantAnnotation {
  id: string;
  kind: AnnotationKind;
  nodeUri: string;
  title: string;
  noteBody?: string;
  updatedAt: string;
}

export interface DeleteAnnotationResponse {
  deleted: boolean;
}

export interface McpToolCallResult<T = unknown> {
  content: Array<{ type: string; text?: string }>;
  structuredContent?: T;
  isError?: boolean;
}

export type WebhookEventType =
  | "legal.document.published"
  | "legal.document.amended"
  | "legal.document.repealed"
  | "legal.wiki.stale"
  | "legal.obligation.impacted";

export interface BaseWebhookEvent {
  delivery_id: string;
  occurred_at: string;
  doc_uri?: string;
  doc_number?: string;
  domains?: string[];
}

export interface ObligationImpactedWebhookEvent extends BaseWebhookEvent {
  event_type: "legal.obligation.impacted";
  domains: string[];
  effective_from: string;
  affected_entity_profiles: string[];
  gold_verified: boolean;
}

export interface StandardLegalWebhookEvent extends BaseWebhookEvent {
  event_type:
    | "legal.document.published"
    | "legal.document.amended"
    | "legal.document.repealed"
    | "legal.wiki.stale";
  effective_from?: string;
  preliminary?: boolean;
  summary?: string;
}

export type WebhookEvent =
  | ObligationImpactedWebhookEvent
  | StandardLegalWebhookEvent;
