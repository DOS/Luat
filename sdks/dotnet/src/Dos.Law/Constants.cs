namespace Dos.Law;

/// <summary>
/// Canonical constants, enumerations, and schema-aligned lists for the DOS Legal Core SDK.
/// </summary>
public static class LawConstants
{
    /// <summary>Semantic version of the Dos.Law .NET SDK.</summary>
    public const string SdkVersion = "0.8.0";

    /// <summary>Production unified DOS Legal REST v1 gateway URL.</summary>
    public const string DefaultBaseUrl = "https://api.dos.ai/v1/law";

    /// <summary>Production unified Streamable HTTP MCP 2025-03-26 endpoint.</summary>
    public const string DefaultMcpUrl = "https://api.dos.ai/mcp/law";

    /// <summary>Alias for <see cref="DefaultMcpUrl"/>.</summary>
    public const string DefaultMcpEndpoint = DefaultMcpUrl;

    /// <summary>Streamable HTTP MCP protocol version supported by api.dos.ai/mcp/law.</summary>
    public const string McpProtocolVersion = "2025-03-26";

    /// <summary>Default webhook timestamp replay tolerance in seconds (±5 minutes).</summary>
    public const int DefaultWebhookToleranceSeconds = 300;

    /// <summary>Minimum accepted length for a Legal Watch webhook signing secret.</summary>
    public const int MinWebhookSecretLength = 16;

    /// <summary>All 13 canonical DOS Legal API error codes in schema order.</summary>
    public static IReadOnlyList<string> LawErrorCodes { get; } = Array.AsReadOnly(
    [
        LawErrorCode.InvalidUri,
        LawErrorCode.InvalidDateRange,
        LawErrorCode.NotFound,
        LawErrorCode.InsufficientEvidence,
        LawErrorCode.ExecutionGateBlocked,
        LawErrorCode.Unauthorized,
        LawErrorCode.ForbiddenReviewerRole,
        LawErrorCode.SsrfBlocked,
        LawErrorCode.WebhookReplayExpired,
        LawErrorCode.WebhookSignatureInvalid,
        LawErrorCode.RateLimited,
        LawErrorCode.AiDisabled,
        LawErrorCode.InternalError,
    ]);

    /// <summary>All 15 canonical Vietnamese legal document type codes.</summary>
    public static IReadOnlyList<string> DocTypes { get; } = Array.AsReadOnly(
    [
        DocType.Hp,
        DocType.Bl,
        DocType.Luat,
        DocType.Nq,
        DocType.Pl,
        DocType.L,
        DocType.Nd,
        DocType.Qd,
        DocType.Tt,
        DocType.Ttlt,
        DocType.Ct,
        DocType.Vbhn,
        DocType.Cv,
        DocType.Tb,
        DocType.Khac,
    ]);

    /// <summary>Alias for <see cref="DocTypes"/>.</summary>
    public static IReadOnlyList<string> LegalDocTypes => DocTypes;

    /// <summary>All 28 accepted document type filter values (15 canonical codes + 13 snake_case aliases).</summary>
    public static IReadOnlyList<string> CatalogDocTypeInputs { get; } = Array.AsReadOnly(
    [
        CatalogDocTypeInput.Hp,
        CatalogDocTypeInput.Bl,
        CatalogDocTypeInput.Luat,
        CatalogDocTypeInput.Nq,
        CatalogDocTypeInput.Pl,
        CatalogDocTypeInput.L,
        CatalogDocTypeInput.Nd,
        CatalogDocTypeInput.Qd,
        CatalogDocTypeInput.Tt,
        CatalogDocTypeInput.Ttlt,
        CatalogDocTypeInput.Ct,
        CatalogDocTypeInput.Vbhn,
        CatalogDocTypeInput.Cv,
        CatalogDocTypeInput.Tb,
        CatalogDocTypeInput.Khac,
        CatalogDocTypeInput.HienPhap,
        CatalogDocTypeInput.BoLuat,
        CatalogDocTypeInput.NghiQuyet,
        CatalogDocTypeInput.PhapLenh,
        CatalogDocTypeInput.Lenh,
        CatalogDocTypeInput.NghiDinh,
        CatalogDocTypeInput.QuyetDinh,
        CatalogDocTypeInput.ThongTu,
        CatalogDocTypeInput.ThongTuLienTich,
        CatalogDocTypeInput.ChiThi,
        CatalogDocTypeInput.VanBanHopNhat,
        CatalogDocTypeInput.CongVan,
        CatalogDocTypeInput.ThongBao,
    ]);

    /// <summary>All canonical <c>search_in</c> target scope values.</summary>
    public static IReadOnlyList<string> SearchInScopes { get; } = Array.AsReadOnly(
    [
        SearchInScope.All,
        SearchInScope.Number,
        SearchInScope.Title,
        SearchInScope.Content,
    ]);

    /// <summary>All query-level territorial jurisdiction scope values.</summary>
    public static IReadOnlyList<string> JurisdictionScopes { get; } = Array.AsReadOnly(
    [
        JurisdictionScope.Central,
        JurisdictionScope.Provincial,
        JurisdictionScope.All,
    ]);

    /// <summary>All document-level territorial jurisdiction scope values.</summary>
    public static IReadOnlyList<string> DocumentJurisdictionScopes { get; } = Array.AsReadOnly(
    [
        DocumentJurisdictionScope.Central,
        DocumentJurisdictionScope.Provincial,
    ]);

    /// <summary>All canonical point-in-time effectiveness status values.</summary>
    public static IReadOnlyList<string> EffectivenessStatuses { get; } = Array.AsReadOnly(
    [
        EffectivenessStatus.Effective,
        EffectivenessStatus.Amended,
        EffectivenessStatus.Expired,
        EffectivenessStatus.NotYetEffective,
    ]);

    /// <summary>All 64 canonical Vietnamese province/municipality slugs in exact schema order.</summary>
    public static IReadOnlyList<string> VietnamProvinceCodes { get; } = Array.AsReadOnly(
    [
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
    ]);

    /// <summary>Data quality medallion tier values.</summary>
    public static IReadOnlyList<string> QualityTiers { get; } = Array.AsReadOnly(
    [
        QualityTier.Bronze,
        QualityTier.Silver,
        QualityTier.Gold,
    ]);

    /// <summary>Catalog sort order values.</summary>
    public static IReadOnlyList<string> BrowseCatalogSorts { get; } = Array.AsReadOnly(
    [
        BrowseCatalogSort.IssuedDesc,
        BrowseCatalogSort.EffectiveDesc,
        BrowseCatalogSort.DocNumberAsc,
    ]);

    /// <summary>Supported localization values for <c>GET /as-of</c>.</summary>
    public static IReadOnlyList<string> LegalLocales { get; } = Array.AsReadOnly(
    [
        LegalLocale.Vi,
        LegalLocale.En,
    ]);

    /// <summary>All 5 Legal Watch webhook event type discriminators.</summary>
    public static IReadOnlyList<string> WebhookEventTypes { get; } = Array.AsReadOnly(
    [
        WebhookEventType.DocumentPublished,
        WebhookEventType.DocumentAmended,
        WebhookEventType.DocumentRepealed,
        WebhookEventType.WikiStale,
        WebhookEventType.ObligationImpacted,
    ]);
}

/// <summary>Canonical DOS Legal API error code constants.</summary>
public static class LawErrorCode
{
    /// <summary>Canonical URI syntax or hierarchy validation failed.</summary>
    public const string InvalidUri = "INVALID_URI";

    /// <summary>Date range parameters are malformed or inverted.</summary>
    public const string InvalidDateRange = "INVALID_DATE_RANGE";

    /// <summary>Requested legal resource or route was not found.</summary>
    public const string NotFound = "NOT_FOUND";

    /// <summary>Insufficient grounded evidence to satisfy the query.</summary>
    public const string InsufficientEvidence = "INSUFFICIENT_EVIDENCE";

    /// <summary>Execution mode gated due to insufficient legal authority.</summary>
    public const string ExecutionGateBlocked = "EXECUTION_GATE_BLOCKED";

    /// <summary>AI synthesis is disabled for the tenant or request.</summary>
    public const string AiDisabled = "AI_DISABLED";

    /// <summary>Missing, invalid, or revoked API key.</summary>
    public const string Unauthorized = "UNAUTHORIZED";

    /// <summary>Caller lacks required reviewer role.</summary>
    public const string ForbiddenReviewerRole = "FORBIDDEN_REVIEWER_ROLE";

    /// <summary>Outbound URL blocked by SSRF guard.</summary>
    public const string SsrfBlocked = "SSRF_BLOCKED";

    /// <summary>Webhook timestamp fell outside the replay tolerance window.</summary>
    public const string WebhookReplayExpired = "WEBHOOK_REPLAY_EXPIRED";

    /// <summary>Webhook HMAC signature or delivery headers failed validation.</summary>
    public const string WebhookSignatureInvalid = "WEBHOOK_SIGNATURE_INVALID";

    /// <summary>Gateway or API rate limit exceeded.</summary>
    public const string RateLimited = "RATE_LIMITED";

    /// <summary>Unexpected internal server error.</summary>
    public const string InternalError = "INTERNAL_ERROR";
}

/// <summary>Canonical Vietnamese legal document type codes (15 values).</summary>
public static class DocType
{
    /// <summary>Hiến pháp.</summary>
    public const string Hp = "hp";

    /// <summary>Bộ luật.</summary>
    public const string Bl = "bl";

    /// <summary>Luật.</summary>
    public const string Luat = "luat";

    /// <summary>Nghị quyết.</summary>
    public const string Nq = "nq";

    /// <summary>Pháp lệnh.</summary>
    public const string Pl = "pl";

    /// <summary>Lệnh.</summary>
    public const string L = "l";

    /// <summary>Nghị định.</summary>
    public const string Nd = "nd";

    /// <summary>Quyết định.</summary>
    public const string Qd = "qd";

    /// <summary>Thông tư.</summary>
    public const string Tt = "tt";

    /// <summary>Thông tư liên tịch.</summary>
    public const string Ttlt = "ttlt";

    /// <summary>Chỉ thị.</summary>
    public const string Ct = "ct";

    /// <summary>Văn bản hợp nhất.</summary>
    public const string Vbhn = "vbhn";

    /// <summary>Công văn.</summary>
    public const string Cv = "cv";

    /// <summary>Thông báo.</summary>
    public const string Tb = "tb";

    /// <summary>Khác.</summary>
    public const string Khac = "khac";
}

/// <summary>Accepted document type filter values (15 canonical codes + 13 snake_case aliases).</summary>
public static class CatalogDocTypeInput
{
    /// <summary>Canonical code <c>hp</c>.</summary>
    public const string Hp = DocType.Hp;

    /// <summary>Canonical code <c>bl</c>.</summary>
    public const string Bl = DocType.Bl;

    /// <summary>Canonical code <c>luat</c>.</summary>
    public const string Luat = DocType.Luat;

    /// <summary>Canonical code <c>nq</c>.</summary>
    public const string Nq = DocType.Nq;

    /// <summary>Canonical code <c>pl</c>.</summary>
    public const string Pl = DocType.Pl;

    /// <summary>Canonical code <c>l</c>.</summary>
    public const string L = DocType.L;

    /// <summary>Canonical code <c>nd</c>.</summary>
    public const string Nd = DocType.Nd;

    /// <summary>Canonical code <c>qd</c>.</summary>
    public const string Qd = DocType.Qd;

    /// <summary>Canonical code <c>tt</c>.</summary>
    public const string Tt = DocType.Tt;

    /// <summary>Canonical code <c>ttlt</c>.</summary>
    public const string Ttlt = DocType.Ttlt;

    /// <summary>Canonical code <c>ct</c>.</summary>
    public const string Ct = DocType.Ct;

    /// <summary>Canonical code <c>vbhn</c>.</summary>
    public const string Vbhn = DocType.Vbhn;

    /// <summary>Canonical code <c>cv</c>.</summary>
    public const string Cv = DocType.Cv;

    /// <summary>Canonical code <c>tb</c>.</summary>
    public const string Tb = DocType.Tb;

    /// <summary>Canonical code <c>khac</c>.</summary>
    public const string Khac = DocType.Khac;

    /// <summary>Alias <c>hien_phap</c>.</summary>
    public const string HienPhap = "hien_phap";

    /// <summary>Alias <c>bo_luat</c>.</summary>
    public const string BoLuat = "bo_luat";

    /// <summary>Alias <c>nghi_quyet</c>.</summary>
    public const string NghiQuyet = "nghi_quyet";

    /// <summary>Alias <c>phap_lenh</c>.</summary>
    public const string PhapLenh = "phap_lenh";

    /// <summary>Alias <c>lenh</c>.</summary>
    public const string Lenh = "lenh";

    /// <summary>Alias <c>nghi_dinh</c>.</summary>
    public const string NghiDinh = "nghi_dinh";

    /// <summary>Alias <c>quyet_dinh</c>.</summary>
    public const string QuyetDinh = "quyet_dinh";

    /// <summary>Alias <c>thong_tu</c>.</summary>
    public const string ThongTu = "thong_tu";

    /// <summary>Alias <c>thong_tu_lien_tich</c>.</summary>
    public const string ThongTuLienTich = "thong_tu_lien_tich";

    /// <summary>Alias <c>chi_thi</c>.</summary>
    public const string ChiThi = "chi_thi";

    /// <summary>Alias <c>van_ban_hop_nhat</c>.</summary>
    public const string VanBanHopNhat = "van_ban_hop_nhat";

    /// <summary>Alias <c>cong_van</c>.</summary>
    public const string CongVan = "cong_van";

    /// <summary>Alias <c>thong_bao</c>.</summary>
    public const string ThongBao = "thong_bao";
}

/// <summary>Data quality medallion tier constants.</summary>
public static class QualityTier
{
    /// <summary>Bronze tier.</summary>
    public const string Bronze = "bronze";

    /// <summary>Silver tier.</summary>
    public const string Silver = "silver";

    /// <summary>Gold tier.</summary>
    public const string Gold = "gold";
}

/// <summary>Query-level territorial jurisdiction filtering scope constants.</summary>
public static class JurisdictionScope
{
    /// <summary>Central government instruments only.</summary>
    public const string Central = "central";

    /// <summary>Provincial/municipal instruments only.</summary>
    public const string Provincial = "provincial";

    /// <summary>Both central and provincial instruments.</summary>
    public const string All = "all";
}

/// <summary>Document-level territorial jurisdiction scope constants.</summary>
public static class DocumentJurisdictionScope
{
    /// <summary>Central instrument.</summary>
    public const string Central = "central";

    /// <summary>Provincial/municipal instrument.</summary>
    public const string Provincial = "provincial";
}

/// <summary>Agent safety answer mode constants.</summary>
public static class AnswerMode
{
    /// <summary>Informational / knowledge mode.</summary>
    public const string Knowledge = "knowledge";

    /// <summary>Execution mode.</summary>
    public const string Execution = "execution";
}

/// <summary>Grounded evidence confidence level constants.</summary>
public static class ConfidenceLevel
{
    /// <summary>High confidence.</summary>
    public const string High = "high";

    /// <summary>Medium confidence.</summary>
    public const string Medium = "medium";

    /// <summary>Insufficient grounded evidence.</summary>
    public const string InsufficientEvidence = "insufficient_evidence";
}

/// <summary>Point-in-time legal effectiveness status constants.</summary>
public static class EffectivenessStatus
{
    /// <summary>Currently in effect without superseding amendments.</summary>
    public const string Effective = "effective";

    /// <summary>In effect with active amendments.</summary>
    public const string Amended = "amended";

    /// <summary>Expired or repealed as of the query date.</summary>
    public const string Expired = "expired";

    /// <summary>Promulgated but not yet effective as of the query date.</summary>
    public const string NotYetEffective = "not_yet_effective";
}

/// <summary>Target search field scope constants for <c>POST /search</c>.</summary>
public static class SearchInScope
{
    /// <summary>Search across number, title, and content.</summary>
    public const string All = "all";

    /// <summary>Search document numbers only.</summary>
    public const string Number = "number";

    /// <summary>Search document titles only.</summary>
    public const string Title = "title";

    /// <summary>Search provision content only.</summary>
    public const string Content = "content";
}

/// <summary>Structural unit constants for a Canonical Legal URI.</summary>
public static class NodeType
{
    /// <summary>Root document node.</summary>
    public const string Document = "document";

    /// <summary>Part or chapter node.</summary>
    public const string Chapter = "chapter";

    /// <summary>Section node.</summary>
    public const string Section = "section";

    /// <summary>Article (Điều) node.</summary>
    public const string Article = "article";

    /// <summary>Clause (Khoản) node.</summary>
    public const string Clause = "clause";

    /// <summary>Point (Điểm) node.</summary>
    public const string Point = "point";

    /// <summary>Appendix (Phụ lục) node.</summary>
    public const string Appendix = "appendix";
}

/// <summary>Directed temporal legal relationship type constants for graph queries.</summary>
public static class CoreRelationType
{
    /// <summary>Amends target provision.</summary>
    public const string Amends = "amends";

    /// <summary>Replaces target provision.</summary>
    public const string Replaces = "replaces";

    /// <summary>Repeals target provision.</summary>
    public const string Repeals = "repeals";

    /// <summary>Partially repeals target provision.</summary>
    public const string PartiallyRepeals = "partially_repeals";

    /// <summary>Guides implementation of target provision.</summary>
    public const string Guides = "guides";

    /// <summary>Implements target provision.</summary>
    public const string Implements = "implements";

    /// <summary>Cites target provision.</summary>
    public const string Cites = "cites";

    /// <summary>Provides an exception to target provision.</summary>
    public const string ExceptionTo = "exception_to";

    /// <summary>Suspends target provision.</summary>
    public const string Suspends = "suspends";
}

/// <summary>Bidirectional temporal legal relationship type constants returned in evidence.</summary>
public static class RelationType
{
    /// <summary>Amends.</summary>
    public const string Amends = "amends";

    /// <summary>Amended by.</summary>
    public const string AmendedBy = "amended_by";

    /// <summary>Replaces.</summary>
    public const string Replaces = "replaces";

    /// <summary>Replaced by.</summary>
    public const string ReplacedBy = "replaced_by";

    /// <summary>Repeals.</summary>
    public const string Repeals = "repeals";

    /// <summary>Repealed by.</summary>
    public const string RepealedBy = "repealed_by";

    /// <summary>Partially repeals.</summary>
    public const string PartiallyRepeals = "partially_repeals";

    /// <summary>Partially repealed by.</summary>
    public const string PartiallyRepealedBy = "partially_repealed_by";

    /// <summary>Guides.</summary>
    public const string Guides = "guides";

    /// <summary>Guided by.</summary>
    public const string GuidedBy = "guided_by";

    /// <summary>Implements.</summary>
    public const string Implements = "implements";

    /// <summary>Implemented by.</summary>
    public const string ImplementedBy = "implemented_by";

    /// <summary>Cites.</summary>
    public const string Cites = "cites";

    /// <summary>Exception to.</summary>
    public const string ExceptionTo = "exception_to";

    /// <summary>Suspends.</summary>
    public const string Suspends = "suspends";

    /// <summary>Suspended by.</summary>
    public const string SuspendedBy = "suspended_by";
}

/// <summary>Impact significance classification constants.</summary>
public static class ImpactLevel
{
    /// <summary>Low impact.</summary>
    public const string Low = "low";

    /// <summary>Medium impact.</summary>
    public const string Medium = "medium";

    /// <summary>High impact.</summary>
    public const string High = "high";

    /// <summary>Critical impact.</summary>
    public const string Critical = "critical";
}

/// <summary>Legal Wiki verification state constants.</summary>
public static class WikiVerificationStatus
{
    /// <summary>Auto-generated synthesis.</summary>
    public const string AutoGenerated = "auto_generated";

    /// <summary>Stale synthesis pending review.</summary>
    public const string Stale = "stale";

    /// <summary>Verified synthesis.</summary>
    public const string Verified = "verified";
}

/// <summary>Commercial gateway error category constants.</summary>
public static class GatewayErrorType
{
    /// <summary>Invalid request error.</summary>
    public const string InvalidRequest = "invalid_request_error";

    /// <summary>Permission error.</summary>
    public const string Permission = "permission_error";

    /// <summary>Insufficient quota.</summary>
    public const string InsufficientQuota = "insufficient_quota";

    /// <summary>Rate limit error.</summary>
    public const string RateLimit = "rate_limit_error";

    /// <summary>Server error.</summary>
    public const string Server = "server_error";
}

/// <summary>Localization preference constants for <c>GET /as-of</c>.</summary>
public static class LegalLocale
{
    /// <summary>Vietnamese.</summary>
    public const string Vi = "vi";

    /// <summary>English.</summary>
    public const string En = "en";
}

/// <summary>Sort order constants for <c>GET /catalog</c>.</summary>
public static class BrowseCatalogSort
{
    /// <summary>Descending by issued date.</summary>
    public const string IssuedDesc = "issued_desc";

    /// <summary>Descending by effective date.</summary>
    public const string EffectiveDesc = "effective_desc";

    /// <summary>Ascending by document number.</summary>
    public const string DocNumberAsc = "doc_number_asc";
}

/// <summary>Citation verification verdict constants for <c>POST /citations/verify</c>.</summary>
public static class CitationVerdict
{
    /// <summary>Supported by verified legal text.</summary>
    public const string Supported = "supported";

    /// <summary>Partially supported.</summary>
    public const string PartiallySupported = "partially_supported";

    /// <summary>Contradicted by legal text.</summary>
    public const string Contradicted = "contradicted";

    /// <summary>Cited provision not found.</summary>
    public const string NotFound = "not_found";

    /// <summary>Cited provision expired as of the target date.</summary>
    public const string Expired = "expired";
}

/// <summary>Business/legal entity classification constants for compliance checks.</summary>
public static class EntityType
{
    /// <summary>Small and medium enterprise.</summary>
    public const string Sme = "sme";

    /// <summary>Household business (Hộ kinh doanh).</summary>
    public const string Hkd = "hkd";

    /// <summary>Limited liability company.</summary>
    public const string Llc = "llc";

    /// <summary>Joint-stock company.</summary>
    public const string Jsc = "jsc";

    /// <summary>Foreign direct investment enterprise.</summary>
    public const string Fdi = "fdi";

    /// <summary>Individual.</summary>
    public const string Individual = "individual";

    /// <summary>Other entity type.</summary>
    public const string Other = "other";
}

/// <summary>Tax calculation method constants in <see cref="EntityProfile"/>.</summary>
public static class TaxMethod
{
    /// <summary>Credit/deduction method.</summary>
    public const string Deduction = "deduction";

    /// <summary>Direct method.</summary>
    public const string Direct = "direct";

    /// <summary>Presumptive tax method.</summary>
    public const string Presumptive = "presumptive";
}

/// <summary>Practitioner feedback submission category constants.</summary>
public static class FeedbackCategory
{
    /// <summary>Text error.</summary>
    public const string TextError = "text_error";

    /// <summary>Effectiveness status issue.</summary>
    public const string EffectivenessStatus = "effectiveness_status";

    /// <summary>Missing document.</summary>
    public const string MissingDocument = "missing_document";

    /// <summary>Legal Q&amp;A case.</summary>
    public const string LegalQaCase = "legal_qa_case";
}

/// <summary>Practitioner role constants for feedback submissions.</summary>
public static class PractitionerRole
{
    /// <summary>Accountant.</summary>
    public const string Accountant = "accountant";

    /// <summary>Lawyer.</summary>
    public const string Lawyer = "lawyer";

    /// <summary>HR specialist.</summary>
    public const string HrSpecialist = "hr_specialist";

    /// <summary>Business owner.</summary>
    public const string BusinessOwner = "business_owner";

    /// <summary>Researcher.</summary>
    public const string Researcher = "researcher";

    /// <summary>Other role.</summary>
    public const string Other = "other";
}

/// <summary>Tenant annotation classification constants.</summary>
public static class AnnotationKind
{
    /// <summary>Bookmark annotation.</summary>
    public const string Bookmark = "bookmark";

    /// <summary>Note annotation.</summary>
    public const string Note = "note";

    /// <summary>Watchlist annotation.</summary>
    public const string Watchlist = "watchlist";
}

/// <summary>Point-in-time consolidation type constants.</summary>
public static class ConsolidationType
{
    /// <summary>Synthesized consolidated view.</summary>
    public const string Synthesized = "synthesized";

    /// <summary>Official consolidated document (Văn bản hợp nhất).</summary>
    public const string OfficialConsolidated = "official_consolidated";
}

/// <summary>Diff hunk operation constants for <c>POST /compare</c>.</summary>
public static class DiffOp
{
    /// <summary>Unchanged segment.</summary>
    public const string Equal = "equal";

    /// <summary>Inserted segment.</summary>
    public const string Insert = "insert";

    /// <summary>Deleted segment.</summary>
    public const string Delete = "delete";

    /// <summary>Replaced segment.</summary>
    public const string Replace = "replace";
}

/// <summary>Recent legal change feed entry type constants.</summary>
public static class RecentChangeType
{
    /// <summary>Newly published.</summary>
    public const string Published = "published";

    /// <summary>Amended.</summary>
    public const string Amended = "amended";

    /// <summary>Repealed.</summary>
    public const string Repealed = "repealed";

    /// <summary>Upcoming effective date.</summary>
    public const string UpcomingEffective = "upcoming_effective";
}

/// <summary>Legal Watch webhook event type constants.</summary>
public static class WebhookEventType
{
    /// <summary>Document published event.</summary>
    public const string DocumentPublished = "legal.document.published";

    /// <summary>Document amended event.</summary>
    public const string DocumentAmended = "legal.document.amended";

    /// <summary>Document repealed event.</summary>
    public const string DocumentRepealed = "legal.document.repealed";

    /// <summary>Legal Wiki page marked stale.</summary>
    public const string WikiStale = "legal.wiki.stale";

    /// <summary>Statutory compliance obligation impacted.</summary>
    public const string ObligationImpacted = "legal.obligation.impacted";
}
