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
    /** Statutory transitional exception note (present only on `exception_to` edges that carry one). */
    notes?: string;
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

export type WordDiffOpType = "equal" | "delete" | "insert";

export interface WordDiffOp {
  type: WordDiffOpType;
  text: string;
}

export interface CompareVersionsResponse {
  node_uri: string;
  date_a: string;
  date_b: string;
  version_a_id: string | null;
  version_b_id: string | null;
  changed: boolean;
  diff_hunks: DiffHunk[];
  word_diff_ops?: WordDiffOp[];
  amending_doc_number?: string | null;
  amending_doc_uri?: string | null;
  amendment_effective_date?: string | null;
  prior_version_date?: string | null;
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

export const CATALOG_QUERY_MAX_LENGTH = 160;

export interface BrowseCatalogInput {
  q?: string;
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
  degraded?: boolean;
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

export const REGULATORY_IMPACT_LEVELS = [
  "none",
  "low",
  "medium",
  "high",
  "critical",
] as const;
export type RegulatoryImpactLevel = (typeof REGULATORY_IMPACT_LEVELS)[number];

export const REGULATORY_IMPACT_BASES = [
  "mapped_obligations",
  "unmapped_text_change",
  "no_change",
] as const;
export type RegulatoryImpactBasis = (typeof REGULATORY_IMPACT_BASES)[number];

export interface OperativeAmendingAct {
  doc_uri: string;
  doc_number?: string | null;
  effective_date?: string | null;
  relation_type?: string;
  affected_node_uris?: string[];
}

export type ObligationSnapshot = ComplianceObligation;

export interface ModifiedObligationDelta {
  rule_code: string;
  domain: string;
  title: string;
  before: ComplianceObligation;
  after: ComplianceObligation;
  changed_fields: string[];
  change_summary: string;
}

export interface RegulatoryImpactDiffSummary {
  node_uri: string;
  version_a_id: string | null;
  version_b_id: string | null;
  changed: boolean;
  added_hunks: number;
  deleted_hunks: number;
  replaced_hunks: number;
  amending_doc_number?: string | null;
  amending_doc_uri?: string | null;
  amendment_effective_date?: string | null;
  operative_amending_acts?: OperativeAmendingAct[];
  consolidated_source_doc_number?: string | null;
  consolidated_source_doc_uri?: string | null;
  consolidated_source_effective_date?: string | null;
}

/**
 * Parameters for deterministic before-vs-after Regulatory Impact Assessment.
 * Supply `node_uri` or `doc_uri` (at least one), and at least one of
 * `entity_profile`, `entity_profile_id` (UUID), or `project_id` (UUID).
 * `date_a` and `date_b` must be valid YYYY-MM-DD dates with `date_a <= date_b`.
 * Note: `tenant_org_id` is bound exclusively server-side from the verified
 * gateway claim and is strictly rejected if supplied.
 */
export interface AssessRegulatoryImpactRequest {
  node_uri?: string;
  doc_uri?: string;
  date_a: string;
  date_b: string;
  entity_profile?: EntityProfile;
  entity_profile_id?: string;
  project_id?: string;
  domains?: string[];
}

export type AssessRegulatoryImpactParams = AssessRegulatoryImpactRequest;

export interface AssessRegulatoryImpactResponse {
  target_uri: string;
  date_a: string;
  date_b: string;
  impact_level: RegulatoryImpactLevel;
  impact_basis?: RegulatoryImpactBasis;
  added_obligations: ComplianceObligation[];
  modified_obligations: ModifiedObligationDelta[];
  removed_obligations: ComplianceObligation[];
  affected_rule_codes: string[];
  action_items: string[];
  transition_notes: string[];
  diff_summary: RegulatoryImpactDiffSummary;
  source_version_ids: string[];
  human_review_required: true;
  warnings: string[];
}

export const WATCH_SUBSCRIPTION_SCOPES = [
  "legal",
  "business_risk_mst",
  "both",
] as const;
export type WatchSubscriptionScope = (typeof WATCH_SUBSCRIPTION_SCOPES)[number];

export const WATCH_DELIVERY_MODES = ["in_app_only", "webhook"] as const;
export type WatchDeliveryMode = (typeof WATCH_DELIVERY_MODES)[number];

export const WATCH_SWEEP_CADENCES = ["daily", "weekly"] as const;
export type WatchSweepCadence = (typeof WATCH_SWEEP_CADENCES)[number];

/**
 * Parameters for Legal Watch subscription.
 * Supports `domains`, `doc_uris`-only, `subscription_scope` (`legal | business_risk_mst | both`),
 * and `delivery_mode` (`in_app_only | webhook`) with optional/nullable `webhook_url`.
 * Note: tenant_org_id is bound exclusively server-side from the verified
 * gateway claim and is intentionally absent from this type.
 */
export interface SubscribeChangesParams {
  domains?: string[];
  doc_uris?: string[];
  entity_profile_id?: string;
  webhook_url?: string | null;
  subscription_scope?: WatchSubscriptionScope;
  delivery_mode?: WatchDeliveryMode;
}

export type SubscribeChangesRequest = SubscribeChangesParams;

export interface SubscribeChangesResponse {
  subscription_id: string;
  domains: string[];
  doc_uris: string[];
  entity_profile_id: string | null;
  webhook_url_host: string | null;
  signing_secret_once: string | null;
  subscription_scope?: WatchSubscriptionScope;
  delivery_mode?: WatchDeliveryMode;
  created_at: string;
}

export interface WatchSubscriptionSummary {
  subscription_id: string;
  domains: string[];
  doc_uris: string[];
  entity_profile_id: string | null;
  webhook_url_host: string | null;
  subscription_scope?: WatchSubscriptionScope;
  delivery_mode?: WatchDeliveryMode;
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

// Business Risk, Entitlements, Invoice Check, MST Watchlist & Right-of-Correction
// (synced 1:1 with packages/luat-contracts/src/business-risk.ts)

export const BUSINESS_ENTITY_KINDS = [
  "enterprise",
  "branch",
  "household",
  "not_found",
] as const;
export type BusinessEntityKind = (typeof BUSINESS_ENTITY_KINDS)[number];

export const TAX_STATUS_CODES = [
  "00",
  "01",
  "03",
  "04",
  "05",
  "06",
  "unknown",
] as const;
export type TaxStatusCode = (typeof TAX_STATUS_CODES)[number];

export const ABNORMAL_TAX_STATUS_CODES: ReadonlySet<TaxStatusCode> = new Set([
  "01",
  "03",
  "04",
  "05",
  "06",
]);

export const TAXPAYER_LOOKUP_PROVIDERS = [
  "casso_idkit",
  "vietqr_fallback",
  "cache_only",
] as const;
export type TaxpayerLookupProvider = (typeof TAXPAYER_LOOKUP_PROVIDERS)[number];

export const BUSINESS_RISK_NOTICE_TYPES = [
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
] as const;
export type BusinessRiskNoticeType = (typeof BUSINESS_RISK_NOTICE_TYPES)[number];

export const ADVERSE_BUSINESS_RISK_NOTICE_TYPES = [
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
] as const;
export type AdverseBusinessRiskNoticeType =
  (typeof ADVERSE_BUSINESS_RISK_NOTICE_TYPES)[number];

export const ADVERSE_TAX_INVOICE_NOTICE_TYPES = [
  "tax_high_risk_invoice",
  "tax_abandoned_address",
  "tax_status_03_ceased",
  "tax_invoice_suspension",
] as const;
export type AdverseTaxInvoiceNoticeType =
  (typeof ADVERSE_TAX_INVOICE_NOTICE_TYPES)[number];

export const BUSINESS_RISK_MATCH_CONFIDENCES = [
  "exact_mst",
  "exact_org_code",
  "normalized_name_address",
] as const;
export type BusinessRiskMatchConfidence =
  (typeof BUSINESS_RISK_MATCH_CONFIDENCES)[number];
export type ExactEntityMatchConfidence = "exact_mst" | "exact_org_code";

export const LAW_COMMERCIAL_TIERS = [
  "free",
  "usage_based_cloud",
  "enterprise",
  "private_deployment",
] as const;
export type LawCommercialTier = (typeof LAW_COMMERCIAL_TIERS)[number];

export const WATCHLIST_PLANS = [
  "free",
  "starter",
  "business",
  "enterprise",
] as const;
export type WatchlistPlan = (typeof WATCHLIST_PLANS)[number];

export const WATCHLIST_MAX_MSTS_BY_PLAN: Readonly<
  Record<WatchlistPlan, 5 | 50 | 200 | 500>
> = {
  free: 5,
  starter: 50,
  business: 200,
  enterprise: 500,
} as const;

export const WATCHLIST_SWEEP_CADENCE_BY_PLAN: Readonly<
  Record<WatchlistPlan, WatchSweepCadence>
> = {
  free: "weekly",
  starter: "daily",
  business: "daily",
  enterprise: "daily",
} as const;

export interface LawEntitlementsResponse {
  tier: LawCommercialTier;
  watchlist_plan: WatchlistPlan;
  watchlist_max_msts: number;
  can_write: boolean;
}

export interface RiskEvidenceSignal {
  record_id: string;
  notice_type: BusinessRiskNoticeType;
  source_name: string;
  notice_number: string;
  issuing_authority: string;
  notice_date: string;
  effective_from: string | null;
  effective_to: string | null;
  status_summary_verbatim: string;
  amount_vnd: number | null;
  source_url: string;
  synced_at: string;
  match_confidence: BusinessRiskMatchConfidence;
  is_active: boolean;
}

export interface ConfirmedRiskEvidenceSignal extends RiskEvidenceSignal {
  notice_type: AdverseBusinessRiskNoticeType;
  match_confidence: ExactEntityMatchConfidence;
  is_active: true;
}

export interface UpcomingRiskEvidenceSignal extends RiskEvidenceSignal {
  notice_type: AdverseBusinessRiskNoticeType;
  match_confidence: ExactEntityMatchConfidence;
  is_active: false;
}

export interface FuzzyRiskEvidenceSignal extends RiskEvidenceSignal {
  match_confidence: "normalized_name_address";
}

export interface TriggeringTaxNoticeSignal extends RiskEvidenceSignal {
  notice_type: AdverseTaxInvoiceNoticeType;
  match_confidence: ExactEntityMatchConfidence;
}

export interface BusinessIndustryItem {
  code: string;
  name: string;
}

export interface BusinessEntityProfile {
  entity_kind: BusinessEntityKind;
  official_name: string | null;
  official_address: string | null;
  tax_department: string | null;
  tax_status_code: TaxStatusCode;
  tax_status_verbatim: string | null;
  primary_industry: BusinessIndustryItem | null;
  industries: BusinessIndustryItem[];
  provider: TaxpayerLookupProvider;
  degraded: boolean;
  fetched_at: string;
}

export const BUSINESS_RISK_OVERALL_STATUSES = [
  "no_adverse_record",
  "tax_status_abnormal",
  "status_unverified",
  "adverse_bulletin_recorded",
  "not_found",
] as const;
export type BusinessRiskOverallStatus =
  (typeof BUSINESS_RISK_OVERALL_STATUSES)[number];

export interface OfficialDeepLinks {
  gdt_taxpayer_lookup: string;
  gdt_invoice_risk_lookup: string;
  gdt_public_disclosure: string;
  moj_secured_transactions: string;
  procurement_violators: string;
  court_judgments_search: string;
}

export interface CheckBusinessRiskRequest {
  tax_code: string;
  include_industries?: boolean;
  include_fuzzy_matches?: boolean;
  force_refresh?: boolean;
}

export type CheckBusinessRiskParams = CheckBusinessRiskRequest;

export interface CheckBusinessRiskResponse {
  tax_code: string;
  evaluated_at: string;
  entity_profile: BusinessEntityProfile;
  overall_status: BusinessRiskOverallStatus;
  confirmed_signals: ConfirmedRiskEvidenceSignal[];
  upcoming_notices?: UpcomingRiskEvidenceSignal[];
  fuzzy_candidates: FuzzyRiskEvidenceSignal[];
  official_deep_links: OfficialDeepLinks;
  coverage_disclaimers: string[];
}

export const INVOICE_TYPES = [
  "vat_einvoice",
  "sales_einvoice",
  "pos_cash_register",
] as const;
export type InvoiceType = (typeof INVOICE_TYPES)[number];

export interface CheckInvoiceVendorRiskRequest {
  tax_code: string;
  invoice_date: string;
  invoice_amount_vnd?: number;
  same_day_total_vnd?: number;
  invoice_type?: InvoiceType;
}

export type CheckInvoiceVendorRiskParams = CheckInvoiceVendorRiskRequest;

export const INVOICE_TEMPORAL_VERDICTS = [
  "no_notice_recorded_verify_directly",
  "issued_before_notice",
  "issued_during_adverse_notice_window",
  "seller_status_abnormal_date_unknown",
  "seller_status_unverified",
  "seller_not_found",
  "verification_required_unapproved_rule",
] as const;
export type InvoiceTemporalVerdict = (typeof INVOICE_TEMPORAL_VERDICTS)[number];

export const CASHLESS_PROOF_REQUIREMENTS = [
  "mandatory",
  "conditional_on_same_day_total",
  "recommended",
  "unknown_amount",
] as const;
export type CashlessProofRequirement =
  (typeof CASHLESS_PROOF_REQUIREMENTS)[number];

export interface ApprovedApplicableInvoiceRegime {
  regime_label: string;
  gate4_approved: true;
  cashless_threshold_vnd: number;
  cashless_proof_required: CashlessProofRequirement;
}

export interface UnapprovedApplicableInvoiceRegime {
  regime_label: string;
  gate4_approved: false;
  cashless_threshold_vnd: null;
  cashless_proof_required: null;
}

export type ApplicableInvoiceRegime =
  | ApprovedApplicableInvoiceRegime
  | UnapprovedApplicableInvoiceRegime
  | null;

export interface StatutoryCitationItem {
  node_uri: string;
  doc_number: string;
  heading: string;
}

export interface ExplanatoryDossierChecklistItem {
  item_code: string;
  title_vi: string;
  required_level: "mandatory" | "conditional" | "recommended";
  notes_vi: string;
}

export interface CheckInvoiceVendorRiskResponse {
  tax_code: string;
  invoice_date: string;
  temporal_verdict: InvoiceTemporalVerdict;
  applicable_regime: ApplicableInvoiceRegime;
  earliest_subsequent_adverse_notice_date: string | null;
  triggering_notices: TriggeringTaxNoticeSignal[];
  statutory_citations: StatutoryCitationItem[];
  explanatory_dossier_checklist: ExplanatoryDossierChecklistItem[];
  warnings: string[];
  business_risk_summary: CheckBusinessRiskResponse;
}

export interface MstWatchlistItem {
  item_id: string;
  subscription_id: string;
  tax_code: string;
  label: string | null;
  last_tax_status_code: TaxStatusCode | null;
  last_active_risk_count: number;
  last_risk_digest: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ListMstWatchlistQuery {
  limit?: number;
  offset?: number;
}

export interface ListMstWatchlistResponse {
  subscription_id: string | null;
  items: MstWatchlistItem[];
  total: number;
  watchlist_plan: WatchlistPlan;
  watchlist_max_msts: number;
  sweep_cadence: WatchSweepCadence;
}

export interface AddMstWatchlistItemInput {
  tax_code: string;
  label?: string | null;
}

export interface AddMstWatchlistRequest {
  subscription_id?: string;
  items: AddMstWatchlistItemInput[];
}

export interface AddMstWatchlistResponse {
  subscription_id: string;
  added: MstWatchlistItem[];
  skipped_duplicates: string[];
  total_watched: number;
  watchlist_max_msts: number;
}

export interface DeleteMstWatchlistItemResponse {
  deleted: true;
  item_id: string;
  tax_code: string;
  total_watched: number;
}

export const BUSINESS_RISK_CORRECTION_STATUSES = [
  "open",
  "in_review",
  "approved",
  "rejected",
] as const;
export type BusinessRiskCorrectionStatus =
  (typeof BUSINESS_RISK_CORRECTION_STATUSES)[number];

export interface CreateBusinessRiskCorrectionRequest {
  tax_code: string;
  target_record_id?: string | null;
  reinstatement_notice_number?: string | null;
  evidence_note: string;
}

export interface CreateBusinessRiskCorrectionResponse {
  request_id: string;
  tax_code: string;
  status: BusinessRiskCorrectionStatus;
  created_at: string;
}

export interface McpToolCallResult<T = unknown> {
  content: Array<{ type: string; text?: string }>;
  structuredContent?: T;
  isError?: boolean;
}

export const LEGAL_WEBHOOK_EVENT_TYPES = [
  "legal.document.published",
  "legal.document.amended",
  "legal.document.repealed",
  "legal.wiki.stale",
  "legal.obligation.impacted",
] as const;
export type LegalWebhookEventType = (typeof LEGAL_WEBHOOK_EVENT_TYPES)[number];

export const BUSINESS_RISK_WEBHOOK_EVENT_TYPES = [
  "business.risk.detected",
  "business.status.changed",
] as const;
export type BusinessRiskWebhookEventType =
  (typeof BUSINESS_RISK_WEBHOOK_EVENT_TYPES)[number];

export const WEBHOOK_EVENT_TYPES = [
  ...LEGAL_WEBHOOK_EVENT_TYPES,
  ...BUSINESS_RISK_WEBHOOK_EVENT_TYPES,
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

export interface BaseWebhookEvent {
  delivery_id: string;
  occurred_at: string;
  doc_uri?: string;
  node_uri?: string;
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

export interface BusinessRiskDetectedWebhookEvent extends BaseWebhookEvent {
  event_type: "business.risk.detected";
  tax_code: string;
  tax_status_code?: TaxStatusCode;
  effective_from?: string;
  summary?: string;
  provenance: ConfirmedRiskEvidenceSignal;
}

export interface BusinessStatusChangedWebhookEvent extends BaseWebhookEvent {
  event_type: "business.status.changed";
  tax_code: string;
  tax_status_code: TaxStatusCode;
  previous_tax_status_code?: TaxStatusCode | null;
  effective_from?: string;
  summary?: string;
  provenance?: RiskEvidenceSignal | null;
}

export type BusinessRiskWebhookEvent =
  | BusinessRiskDetectedWebhookEvent
  | BusinessStatusChangedWebhookEvent;

export type WebhookEvent =
  | ObligationImpactedWebhookEvent
  | StandardLegalWebhookEvent
  | BusinessRiskDetectedWebhookEvent
  | BusinessStatusChangedWebhookEvent;

// Supreme Court Precedents (Án lệ TANDTC)
// (synced 1:1 with packages/luat-contracts/src/case-law.ts)

export const CASE_LAW_STATUSES = ["active", "superseded", "revoked"] as const;
export type CaseLawStatus = (typeof CASE_LAW_STATUSES)[number];

export const CASE_LAW_DOMAINS = [
  "dan-su",
  "hinh-su",
  "hanh-chinh",
  "kinh-doanh-thuong-mai",
  "lao-dong",
  "hon-nhan-gia-dinh",
  "dat-dai",
  "thue-tai-chinh",
  "khac",
] as const;
export type CaseLawDomain = (typeof CASE_LAW_DOMAINS)[number];

export interface CaseLawLegalBasis {
  id: string;
  citation_text: string;
  doc_uri: string | null;
  node_uri: string | null;
  linked_doc_title?: string | null;
  ordinal: number;
}

export interface CaseLawPrecedentSummary {
  id: string;
  slug: string;
  precedent_number: string;
  title: string;
  decision_number: string | null;
  promulgated_date: string | null;
  effective_date: string | null;
  status: CaseLawStatus;
  domain_slug: CaseLawDomain;
  legal_issue: string;
  situation_summary: string;
  legal_solution: string;
  source_url: string;
  updated_at: string;
  legal_basis_count: number;
  linked_legal_basis_count: number;
}

export interface CaseLawPrecedentDetail extends CaseLawPrecedentSummary {
  full_text: string;
  legal_bases: CaseLawLegalBasis[];
}

export interface CaseLawSearchInput {
  q?: string;
  domain?: CaseLawDomain;
  status?: CaseLawStatus;
  year?: number;
  doc_uri?: string;
  page?: number;
  limit?: number;
}

export interface CaseLawFacets {
  domains: Array<{
    domain_slug: CaseLawDomain;
    count: number;
  }>;
  statuses: Array<{
    status: CaseLawStatus;
    count: number;
  }>;
  years: Array<{
    year: number;
    count: number;
  }>;
}

export interface CaseLawSearchOutput {
  items: CaseLawPrecedentSummary[];
  total: number;
  page: number;
  limit: number;
  facets: CaseLawFacets;
}

export interface GetCaseLawPrecedentInput {
  slug: string;
}

// Official Legal Templates & Forms (/v1/law/templates)
// (synced 1:1 with DOS/DOS.AI#11333 & DOS/DOS.AI#11357)

export const TEMPLATE_SOURCE_TYPES = [
  "procedure_attachment",
  "statutory_appendix",
  "curated_contract",
] as const;
export type TemplateSourceType = (typeof TEMPLATE_SOURCE_TYPES)[number];

export const TEMPLATE_SOURCE_FILTERS = [
  "all",
  "curated_contract",
  "procedure",
  "appendix",
] as const;
export type TemplateSourceFilter = (typeof TEMPLATE_SOURCE_FILTERS)[number];

export const TEMPLATE_LANGUAGES = ["vi", "vi-en"] as const;
export type TemplateLanguage = (typeof TEMPLATE_LANGUAGES)[number];

export const CURATED_CONTRACT_CATEGORIES = [
  "lao-dong-nhan-su",
  "thuong-mai-dich-vu",
  "bat-dong-san-thue",
  "doanh-nghiep-dau-tu",
  "dan-su",
] as const;
export type CuratedContractCategory =
  (typeof CURATED_CONTRACT_CATEGORIES)[number];

export const TEMPLATE_EFFECTIVENESS_STATUSES = [
  "valid",
  "amended",
  "expired",
  "not_yet_effective",
  "unknown",
] as const;
export type TemplateEffectivenessStatus =
  (typeof TEMPLATE_EFFECTIVENESS_STATUSES)[number];

export const TEMPLATE_STATUS_FILTERS = [
  "all",
  "valid",
  "amended",
  "expired",
] as const;
export type TemplateStatusFilter = (typeof TEMPLATE_STATUS_FILTERS)[number];

export const TEMPLATE_FILE_TYPES = ["docx", "doc", "pdf", "html"] as const;
export type TemplateFileType = (typeof TEMPLATE_FILE_TYPES)[number];

export interface CuratedLegalBasis {
  doc_uri: string;
  doc_number: string;
  title: string;
  articles?: string;
  effective_from?: string;
  verified_in_corpus?: boolean;
}

export interface CuratedContractSection {
  heading: string;
  clauses: string[];
}

export interface TemplateItem {
  id: string;
  title: string;
  form_code: string | null;
  source_type: TemplateSourceType;
  domain: string;
  issuing_body: string | null;
  legal_basis_doc_uri: string | null;
  legal_basis_doc_number: string | null;
  effectiveness_status: TemplateEffectivenessStatus;
  download_url: string | null;
  file_type: TemplateFileType | null;
  reader_node_uri: string | null;
  procedure_code: string | null;
  procedure_slug?: string | null;
  procedure_name?: string | null;
  language?: TemplateLanguage;
  category?: string | null;
  summary?: string | null;
  placeholders?: string[];
  sections?: CuratedContractSection[];
  curated_legal_bases?: CuratedLegalBasis[];
  compliance_notes?: string[];
  docx_download_path?: string | null;
  updated_at: string;
}

export interface TemplatePagination {
  page: number;
  limit: number;
  total_items: number;
  total_pages: number;
}

export interface TemplateListFilters {
  q: string | null;
  domain: string | null;
  source_type: TemplateSourceFilter;
  status: TemplateStatusFilter;
}

export interface TemplateCountsBySource {
  all: number;
  procedure: number;
  appendix: number;
  curated_contract?: number;
}

export interface TemplatesListResponse {
  items: TemplateItem[];
  pagination: TemplatePagination;
  as_of_date: string;
  filters: TemplateListFilters;
  counts_by_source?: TemplateCountsBySource;
  available_domains: string[];
}

export interface TemplateLegalBasis {
  doc_uri: string;
  doc_number: string;
  doc_title: string;
  effectiveness_status: TemplateEffectivenessStatus;
}

export interface TemplateDetail extends TemplateItem {
  as_of_date: string;
  file_name: string | null;
  component_name: string | null;
  preview_text: string | null;
  legal_bases: TemplateLegalBasis[];
  source_url: string | null;
}

export interface DownloadTemplateDocxResult {
  bytes: Uint8Array;
  contentType: string;
  contentDisposition: string | null;
  filename: string | null;
  requestId: string | null;
}

export interface ListTemplatesParams {
  q?: string;
  domain?: string;
  source_type?: TemplateSourceFilter;
  status?: TemplateStatusFilter;
  as_of_date?: string;
  page?: number;
  limit?: number;
}

export type SearchTemplatesInput = ListTemplatesParams;

export interface GetTemplateOptions {
  as_of_date?: string;
}

export interface GetTemplateInput {
  id: string;
  as_of_date?: string;
}

// HS Code & Import/Export Tariff Lookup (/v1/law/hs-codes)
// (synced 1:1 with DOS/DOS.AI#11576 packages/luat-contracts/src/hs-tariff.ts)

export const HS_TARIFF_REGIMES = [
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
] as const;
export type HsTariffRegime = (typeof HS_TARIFF_REGIMES)[number];

export const HS_FTA_REGIMES = [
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
] as const;
export type HsFtaRegime = (typeof HS_FTA_REGIMES)[number];

export const HS_CODE_LEVELS = [2, 4, 6, 8] as const;
export type HsCodeLevel = (typeof HS_CODE_LEVELS)[number];

export const HS_TARIFF_CURRENCIES = ["VND", "USD"] as const;
export type HsTariffCurrency = (typeof HS_TARIFF_CURRENCIES)[number];

export interface HsCodeSummary {
  code: string;
  code_formatted: string;
  parent_code: string | null;
  level: HsCodeLevel;
  chapter: string;
  description_vi: string;
  description_en: string | null;
  unit_vi: string | null;
  unit_en: string | null;
  source_doc_uri: string | null;
  source_url: string | null;
  valid_range: [string, string | null] | null;
  mfn_rate_pct?: number | null;
  mfn_rate_text?: string | null;
  best_fta_regime?: HsFtaRegime | null;
  best_fta_rate_pct?: number | null;
  best_fta_rate_text?: string | null;
  best_fta_co_form?: string | null;
  updated_at: string;
}

export interface HsTariffRate {
  id: string;
  hs_code: string;
  regime: HsTariffRegime;
  rate_pct: number | null;
  rate_text: string | null;
  in_quota_rate_pct: number | null;
  out_quota_rate_pct: number | null;
  co_form: string | null;
  source_doc_uri: string | null;
  source_url: string | null;
  notes: string | null;
  effective_year: number | null;
  is_overlay?: boolean;
  valid_range: [string, string | null] | null;
  updated_at: string;
}

export interface HsCodeBreadcrumbItem {
  code: string;
  code_formatted: string;
  level: HsCodeLevel;
  description_vi: string;
  description_en: string | null;
}

export interface HsCodeDetail extends HsCodeSummary {
  as_of?: string;
  breadcrumb: HsCodeBreadcrumbItem[];
  children: HsCodeSummary[];
  rates: HsTariffRate[];
  best_preferential_rate?: HsTariffRate | null;
}

export interface HsCodeSearchQuery {
  q?: string;
  chapter?: string;
  level?: HsCodeLevel;
  regime?: HsTariffRegime;
  as_of?: string;
  page?: number;
  limit?: number;
}

export interface HsCodeSearchResponse {
  items: HsCodeSummary[];
  total: number;
  page: number;
  limit: number;
  as_of: string | null;
}

export interface HsTariffCalculateRequest {
  hs_code: string;
  cif_value: number;
  currency?: HsTariffCurrency;
  exchange_rate_vnd?: number;
  regime?: HsTariffRegime;
  vat_rate_pct?: number;
  sct_rate_pct?: number;
  as_of?: string;
}

export interface HsTariffCalculateResponse {
  hs_code: string;
  code_formatted: string;
  description_vi: string;
  regime: HsTariffRegime;
  co_form: string | null;
  as_of: string;
  cif_value: number;
  currency: HsTariffCurrency;
  exchange_rate_vnd: number | null;
  cif_value_vnd: number;
  import_duty_rate_pct: number | null;
  import_duty_rate_text: string | null;
  import_duty_vnd: number;
  sct_rate_pct: number | null;
  sct_vnd: number;
  vat_rate_pct: number | null;
  vat_rate_text: string | null;
  vat_vnd: number;
  total_tax_vnd: number;
  landed_cost_vnd: number;
  source_doc_uri: string | null;
  notes: string | null;
}

export interface SearchHsCodesMcpInput {
  query: string;
  chapter?: string;
  level?: HsCodeLevel;
  regime?: HsTariffRegime;
  as_of?: string;
  limit?: number;
}

export type SearchHsCodesMcpOutput = McpToolCallResult<
  Pick<HsCodeSearchResponse, "items" | "total" | "as_of">
>;

export interface GetHsTariffMcpInput {
  hs_code: string;
  regime?: HsTariffRegime;
  as_of?: string;
}

export type GetHsTariffMcpOutput = McpToolCallResult<HsCodeDetail>;

// Administrative Procedures (Thủ tục hành chính — TTHC) (/v1/law/procedures)
// (synced 1:1 with DOS/DOS.AI#11643 packages/luat-contracts/src/procedures.ts)

export const PROCEDURE_LEVELS = ["ministry", "province", "ward"] as const;
export type ProcedureLevel = (typeof PROCEDURE_LEVELS)[number];

export const PROCEDURE_DRIFT_SEVERITIES = [
  "expired",
  "partially_repealed",
  "amended",
  "not_yet_effective",
] as const;
export type ProcedureDriftSeverity =
  (typeof PROCEDURE_DRIFT_SEVERITIES)[number];

export interface ProcedureNamedRef {
  id?: string | null;
  code?: string | null;
  name: string;
}

export interface ProcedureFee {
  type?: string | null;
  value?: number | null;
  currency_name?: string | null;
  description?: string | null;
}

export interface ProcedureExecutionMethod {
  submission_method: string;
  processing_time?: number | null;
  processing_time_unit?: string | null;
  description?: string | null;
  fees: ProcedureFee[];
}

export interface ProcedureExecutionStep {
  step_order: number;
  name?: string | null;
  description: string;
}

export interface ProcedureProfileAttachmentRef {
  id: string;
  file_name: string;
}

export interface ProcedureProfileComponent {
  profile_component_id?: string | null;
  code?: string | null;
  name: string;
  original_qty?: number | null;
  copy_qty?: number | null;
  required: boolean;
  attachments: ProcedureProfileAttachmentRef[];
}

export interface ProcedureExecutionCase {
  name: string;
  profile_components: ProcedureProfileComponent[];
}

export interface ProcedureAttachment {
  id: string;
  dvcqg_file_id: string;
  file_name: string;
  component_name: string | null;
  case_name: string | null;
  storage_uri: string | null;
  mime_type: string | null;
  byte_size: number | null;
  ordinal: number;
}

export interface ProcedureLegalBasis {
  id: string;
  raw_code: string;
  doc_number: string;
  title: string;
  ordinal: number;
  doc_uri: string | null;
  linked_doc_title?: string | null;
  effectiveness_status: EffectivenessStatus | null;
  is_partially_repealed: boolean;
  drift_alert: boolean;
  drift_severity?: ProcedureDriftSeverity | null;
  drift_message?: string | null;
}

export interface ProcedureSummary {
  id: string;
  dvcqg_id: string;
  procedure_code: string;
  slug: string;
  name: string;
  formality_type: string;
  state: string;
  decision_number: string | null;
  decision_date: string | null;
  publication_date: string | null;
  promulgating_agency_code: string | null;
  promulgating_agency_name: string | null;
  executing_agencies: string | null;
  is_ministry: boolean;
  is_province: boolean;
  is_ward: boolean;
  is_other_agency: boolean;
  is_full_process: boolean;
  is_non_territorial: boolean;
  is_offline_only: boolean;
  categories: string[];
  source_url: string;
  source_updated_at: string | null;
  legal_basis_count: number;
  linked_legal_basis_count: number;
  has_drift_alert: boolean;
}

export interface ProcedureDetail extends ProcedureSummary {
  executing_agencies_details: ProcedureNamedRef[];
  categories_details: ProcedureNamedRef[];
  subject_types: ProcedureNamedRef[];
  results: ProcedureNamedRef[];
  execution_methods: ProcedureExecutionMethod[];
  execution_steps: ProcedureExecutionStep[];
  execution_cases: ProcedureExecutionCase[];
  requirements_and_conditions: string | null;
  legal_bases: ProcedureLegalBasis[];
  attachments: ProcedureAttachment[];
  as_of_date: string;
  content_sha256: string;
}

export interface ProcedurePagination {
  page: number;
  page_size: number;
  total_items: number;
  total_pages: number;
}

export interface ProcedureSearchFilters {
  q: string | null;
  level: ProcedureLevel | null;
  agency_code: string | null;
  category: string | null;
  full_process: boolean | null;
}

export interface SearchProceduresParams {
  q?: string;
  level?: ProcedureLevel;
  agency_code?: string;
  category?: string;
  full_process?: boolean;
  page?: number;
  page_size?: number;
}

export type ProcedureSearchQuery = SearchProceduresParams;

export interface SearchProceduresResponse {
  items: ProcedureSummary[];
  pagination: ProcedurePagination;
  filters: ProcedureSearchFilters;
}

export type ProcedureSearchResponse = SearchProceduresResponse;

export interface GetProcedureOptions {
  as_of_date?: string;
}

export interface GetProcedureParams {
  code_or_slug: string;
  as_of_date?: string;
}

export type SearchProceduresMcpInput = SearchProceduresParams;
export type SearchProceduresMcpOutput =
  McpToolCallResult<SearchProceduresResponse>;
export type GetProcedureMcpInput = GetProcedureParams;
export type GetProcedureMcpOutput = McpToolCallResult<ProcedureDetail>;

// ============================================================================
// Deterministic Compliance Screeners (MCP tools: screen_decree_141, screen_decree_441, check_vat_2027, check_pit_bhxh_2026)
// ============================================================================

export const VAT_CUTOVER_CATEGORIES = [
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
] as const;
export type VatCutoverCategory = (typeof VAT_CUTOVER_CATEGORIES)[number];

export const VAT_TRANSACTION_TYPES = [
  "goods_sale",
  "service_completion",
  "construction_handover",
  "periodic_reconciliation",
  "advance_payment",
] as const;
export type VatTransactionType = (typeof VAT_TRANSACTION_TYPES)[number];

export const VAT_TAX_METHODS = ["credit", "direct_revenue"] as const;
export type VatTaxMethod = (typeof VAT_TAX_METHODS)[number];

export type VatCutoverStatus =
  | "determined"
  | "transition_caution"
  | "exempt"
  | "verify_with_accountant";

export type VatCutoverRegime =
  | "reduced_8_in_window"
  | "reverted_10_post_cutover"
  | "transition_dec_supply_jan_invoice"
  | "transition_dec_supply_jan_invoice_late_risk"
  | "transition_jan_supply_dec_invoice"
  | "excluded_sector_always_10"
  | "fuel_2026_special_regime"
  | "statutory_5_percent"
  | "statutory_0_percent"
  | "statutory_exempt"
  | "pre_nq204_window"
  | "requires_classification_review";

export interface CheckVat2027Input {
  category: VatCutoverCategory;
  transaction_type?: VatTransactionType;
  supply_date: string;
  invoice_date: string;
  tax_method?: VatTaxMethod;
  net_amount_vnd?: number;
  locale?: LegalLocale;
}

export interface ComplianceScreenerCitation {
  node_uri: string;
  doc_number: string;
  article_label: string;
  summary: string;
  reader_path: string;
}

export interface VatCutoverCalculation {
  net_amount_vnd: number;
  vat_rate_percent: number;
  vat_amount_vnd: number;
  gross_amount_vnd: number;
  standard_10_vat_amount_vnd: number;
  vat_savings_vs_10_vnd: number;
}

export interface CheckVat2027Result {
  status: VatCutoverStatus;
  regime: VatCutoverRegime;
  applicable_rate_percent: number | null;
  rate_badge: string;
  direct_method_note?: string;
  headline: string;
  summary: string;
  matched_rule_codes: string[];
  reasons: string[];
  warnings: string[];
  invoice_action_steps: string[];
  citations: ComplianceScreenerCitation[];
  calculation?: VatCutoverCalculation;
  requires_accountant_verification: true;
  disclaimer: string;
}

export type CheckVat2027McpOutput = McpToolCallResult<CheckVat2027Result>;

export type Decree141CheckerMode = "hkd_einvoice" | "sme_cit_exemption";
export type Decree141Verdict =
  | "mandatory"
  | "voluntary"
  | "eligible"
  | "conditional"
  | "not_eligible";
export type Decree141HkdEntityType = "hkd" | "individual";
export type Decree141SmeEnterpriseType =
  | "micro_sme"
  | "newly_established_sme"
  | "converted_from_hkd";

export interface ScreenDecree141HkdEinvoiceInput {
  mode: "hkd_einvoice";
  locale?: LegalLocale;
  entity_type: Decree141HkdEntityType;
  tax_period_year?: number;
  annual_revenue_vnd: number;
  currently_using_einvoice?: boolean;
  uses_pos_cash_register?: boolean;
  first_crossed_in_tax_period?: boolean;
}

export interface ScreenDecree141SmeCitExemptionInput {
  mode: "sme_cit_exemption";
  locale?: LegalLocale;
  enterprise_type: Decree141SmeEnterpriseType;
  tax_period_year?: number;
  annual_revenue_vnd: number;
  operating_months_in_reference_period?: number;
  has_accounting_books_and_invoices?: boolean;
  is_subsidiary_or_related_to_ineligible_enterprise?: boolean;
  has_excluded_income?: boolean;
  established_in_tax_period?: boolean;
  first_period_revenue_is_actual?: boolean;
}

export type ScreenDecree141Input =
  | ScreenDecree141HkdEinvoiceInput
  | ScreenDecree141SmeCitExemptionInput;

export interface Decree141HkdEinvoiceDetail {
  threshold_vnd: number;
  strictly_exceeds_threshold: boolean;
  einvoice_mandatory: boolean | null;
  voluntary_registration_allowed: boolean | null;
  tax_period_year: number;
  effective_from: string;
  registration_deadline_days_after_period_end: number | null;
}

export interface Decree141SmeCitExemptionDetail {
  threshold_vnd: number;
  revenue_basis:
    | "prior_period_annualized"
    | "first_period_expected"
    | "first_period_actual";
  annualized_revenue_vnd: number | null;
  provisional_cit_payment_required: boolean | null;
  operating_months_in_reference_period: number;
  at_or_below_threshold: boolean;
  cit_exemption_candidate: boolean | null;
  tax_period_year: number;
  effective_from: string;
}

export interface Decree141ConsultationCta {
  partner_name: "An Nhàn" | "Ludy";
  label: string;
  description: string;
  url: string;
}

export interface ScreenDecree141Result {
  mode: Decree141CheckerMode;
  verdict: Decree141Verdict;
  headline: string;
  summary: string;
  matched_rule_codes: string[];
  hkd_einvoice_detail?: Decree141HkdEinvoiceDetail;
  sme_cit_exemption_detail?: Decree141SmeCitExemptionDetail;
  reasons: string[];
  warnings: string[];
  required_documents: string[];
  citations: ComplianceScreenerCitation[];
  requires_accountant_verification: true;
  disclaimer: string;
  consultation_ctas: Decree141ConsultationCta[];
}

export type ScreenDecree141McpOutput = McpToolCallResult<ScreenDecree141Result>;

export type Decree441AdvisorMode = "cit_incentive" | "cash_exception";
export type Decree441Verdict = "eligible" | "conditional" | "not_eligible";
export type Decree441EntityCategory =
  | "strategic_tech"
  | "high_tech_group_1"
  | "rd_center"
  | "high_tech_manufacturing"
  | "ordinary_software_ai";
export type Decree441CashExpenseCategory =
  | "agri_direct_producer"
  | "individual_hkd_bang_ke"
  | "remote_payroll_bonus"
  | "general_business_expense";

export interface ScreenDecree441CitIncentiveInput {
  mode: "cit_incentive";
  entity_category: Decree441EntityCategory;
  has_valid_certificate: boolean;
  certificate_granted_date?: string;
  first_revenue_date?: string;
  first_taxable_income_date?: string;
  assessment_date?: string;
  prior_incentive_applied?: boolean;
  separate_accounting_maintained?: boolean;
}

export interface ScreenDecree441CashExceptionInput {
  mode: "cash_exception";
  expense_category: Decree441CashExpenseCategory;
  tax_period_year?: number;
  same_day_same_seller_amount_vnd: number;
  seller_resides_in_difficult_area?: boolean;
  meets_bang_ke_threshold?: boolean;
  employee_resides_in_difficult_area?: boolean;
  employee_works_in_difficult_area?: boolean;
  has_supporting_vouchers?: boolean;
}

export type ScreenDecree441Input =
  | ScreenDecree441CitIncentiveInput
  | ScreenDecree441CashExceptionInput;

export interface Decree441IncentivePackage {
  preferential_rate_percent: number;
  duration_years: number;
  effective_from: string;
  rate_start_note: string;
  exemption_start_note: string;
}

export interface Decree441CashExceptionDetail {
  threshold_vnd: number;
  exceeds_threshold: boolean;
  non_cash_required_for_cit: boolean;
  tax_period_year: number;
  vat_distinction_notice: string;
}

export interface Decree441ConsultationCta {
  partner_name: "An Nhàn";
  label: string;
  description: string;
  url: string;
}

export interface ScreenDecree441Result {
  mode: Decree441AdvisorMode;
  verdict: Decree441Verdict;
  headline: string;
  summary: string;
  matched_rule_codes: string[];
  incentive_package?: Decree441IncentivePackage;
  cash_exception_detail?: Decree441CashExceptionDetail;
  reasons: string[];
  warnings: string[];
  required_documents: string[];
  citations: ComplianceScreenerCitation[];
  requires_accountant_verification: true;
  disclaimer: string;
  consultation_cta: Decree441ConsultationCta;
}

export type ScreenDecree441McpOutput = McpToolCallResult<ScreenDecree441Result>;

export const PIT_BHXH_WORKER_TYPES = [
  "vn_employee_contract_3m_plus",
  "vn_employee_contract_1m_to_3m",
  "vn_part_time_3m_plus",
  "vn_part_time_1m_to_3m",
  "foreign_employee_contract_12m_plus",
  "short_term_service_under_1m",
] as const;
export type PitBhxhWorkerType = (typeof PIT_BHXH_WORKER_TYPES)[number];

export const PIT_TAX_RESIDENCIES = ["resident", "non_resident"] as const;
export type PitTaxResidency = (typeof PIT_TAX_RESIDENCIES)[number];

export const PIT_BHXH_REGIONS = ["I", "II", "III", "IV"] as const;
export type PitBhxhRegion = (typeof PIT_BHXH_REGIONS)[number];

export type PitBhxhStatus =
  | "calculated"
  | "caution"
  | "verify_with_accountant";

export type PitRegime =
  | "law_109_2025_5_bracket"
  | "legacy_2025_7_bracket"
  | "flat_20_non_resident"
  | "withholding_10_short_term";

export interface CheckPitBhxh2026Input {
  as_of_date: string;
  worker_type?: PitBhxhWorkerType;
  tax_residency?: PitTaxResidency;
  region?: PitBhxhRegion;
  gross_salary_vnd: number;
  insurance_salary_vnd?: number;
  dependents_count?: number;
  payments_per_month?: number;
  has_valid_pit_commitment?: boolean;
  individual_withholding_request?: boolean;
  locale?: LegalLocale;
}

export interface PitBracketLine {
  bracket: number;
  from_vnd: number;
  to_vnd: number | null;
  rate_percent: number;
  taxable_portion_vnd: number;
  tax_amount_vnd: number;
}

export interface InsuranceContributionBreakdown {
  compulsory_bhxh: boolean;
  compulsory_bhyt: boolean;
  compulsory_bhtn: boolean;
  declared_insurance_salary_vnd: number;
  reference_level_vnd: number;
  regional_minimum_wage_vnd: number;
  bhxh_bhyt_cap_vnd: number;
  bhtn_cap_vnd: number;
  bhxh_bhyt_base_vnd: number;
  bhtn_base_vnd: number;
  employee_bhxh_rate_percent: number;
  employee_bhyt_rate_percent: number;
  employee_bhtn_rate_percent: number;
  employee_total_rate_percent: number;
  employee_bhxh_vnd: number;
  employee_bhyt_vnd: number;
  employee_bhtn_vnd: number;
  employee_total_vnd: number;
  employer_bhxh_rate_percent: number;
  employer_bhyt_rate_percent: number;
  employer_bhtn_rate_percent: number;
  employer_total_rate_percent: number;
  employer_bhxh_vnd: number;
  employer_bhyt_vnd: number;
  employer_bhtn_vnd: number;
  employer_total_vnd: number;
}

export interface PitCalculationBreakdown {
  pit_regime: PitRegime;
  gross_salary_vnd: number;
  employee_insurance_deduction_vnd: number;
  personal_deduction_vnd: number;
  dependent_deduction_per_person_vnd: number;
  dependents_count: number;
  dependent_deduction_total_vnd: number;
  total_deductions_vnd: number;
  taxable_income_vnd: number;
  pit_amount_vnd: number;
  effective_pit_rate_percent: number;
  marginal_pit_rate_percent: number;
  brackets: PitBracketLine[];
}

export interface PayrollSummary {
  gross_salary_vnd: number;
  employee_insurance_vnd: number;
  pit_vnd: number;
  net_take_home_vnd: number;
  employer_insurance_vnd: number;
  total_employer_cost_vnd: number;
}

export interface CheckPitBhxh2026Result {
  status: PitBhxhStatus;
  as_of_date: string;
  regime_badge: string;
  headline: string;
  summary: string;
  matched_rule_codes: string[];
  insurance?: InsuranceContributionBreakdown;
  pit?: PitCalculationBreakdown;
  payroll?: PayrollSummary;
  reasons: string[];
  warnings: string[];
  compliance_checklist: string[];
  citations: ComplianceScreenerCitation[];
  requires_accountant_verification: true;
  disclaimer: string;
}

export type CheckPitBhxh2026McpOutput =
  McpToolCallResult<CheckPitBhxh2026Result>;
