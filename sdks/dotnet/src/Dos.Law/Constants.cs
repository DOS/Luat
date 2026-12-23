namespace Dos.Law;

/// <summary>
/// Canonical constants, enumerations, and schema-aligned lists for the DOS Legal Core SDK.
/// </summary>
public static class LawConstants
{
    /// <summary>Semantic version of the Dos.Law .NET SDK.</summary>
    public const string SdkVersion = "0.39.0";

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

    /// <summary>Canonical official Supreme People's Court Án lệ portal URL prefix.</summary>
    public const string AnleSourceUrlPrefix = "https://anle.toaan.gov.vn/";

    /// <summary>Canonical official National Public Service Portal (DVCQG) URL prefix.</summary>
    public const string DvcqgSourceUrlPrefix = "https://dichvucong.gov.vn/";

    /// <summary>Maximum allowed trimmed length for the optional <c>q</c> search parameter on <c>GET /catalog</c>.</summary>
    public const int CatalogQueryMaxLength = 160;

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

    /// <summary>All 7 Legal Watch and Business Risk webhook event type discriminators.</summary>
    public static IReadOnlyList<string> WebhookEventTypes { get; } = Array.AsReadOnly(
    [
        WebhookEventType.DocumentPublished,
        WebhookEventType.DocumentAmended,
        WebhookEventType.DocumentRepealed,
        WebhookEventType.WikiStale,
        WebhookEventType.ObligationImpacted,
        WebhookEventType.BusinessRiskDetected,
        WebhookEventType.BusinessStatusChanged,
    ]);

    /// <summary>All canonical Business Entity classification values.</summary>
    public static IReadOnlyList<string> BusinessEntityKinds { get; } = Array.AsReadOnly(
    [
        BusinessEntityKind.Enterprise,
        BusinessEntityKind.Branch,
        BusinessEntityKind.Household,
        BusinessEntityKind.NotFound,
    ]);

    /// <summary>All canonical Vietnamese taxpayer registration status codes.</summary>
    public static IReadOnlyList<string> TaxStatusCodes { get; } = Array.AsReadOnly(
    [
        TaxStatusCode.Active,
        TaxStatusCode.CeasedClosed,
        TaxStatusCode.CeasedUnclosed,
        TaxStatusCode.OperatingNoCert,
        TaxStatusCode.TemporarilySuspended,
        TaxStatusCode.NotOperatingAtAddress,
        TaxStatusCode.Unknown,
    ]);

    /// <summary>Abnormal Vietnamese taxpayer status codes (<c>01</c>, <c>03</c>, <c>04</c>, <c>05</c>, <c>06</c>).</summary>
    public static IReadOnlyList<string> AbnormalTaxStatusCodes { get; } = Array.AsReadOnly(
    [
        TaxStatusCode.CeasedClosed,
        TaxStatusCode.CeasedUnclosed,
        TaxStatusCode.OperatingNoCert,
        TaxStatusCode.TemporarilySuspended,
        TaxStatusCode.NotOperatingAtAddress,
    ]);

    /// <summary>All 12 canonical public Business Risk notice types.</summary>
    public static IReadOnlyList<string> BusinessRiskNoticeTypes { get; } = Array.AsReadOnly(
    [
        BusinessRiskNoticeType.TaxHighRiskInvoice,
        BusinessRiskNoticeType.TaxAbandonedAddress,
        BusinessRiskNoticeType.TaxStatus03Ceased,
        BusinessRiskNoticeType.TaxInvoiceSuspension,
        BusinessRiskNoticeType.TaxInvoiceSuspensionLifted,
        BusinessRiskNoticeType.TaxDebtPublic,
        BusinessRiskNoticeType.TaxExitBan,
        BusinessRiskNoticeType.BhxhDelinquent,
        BusinessRiskNoticeType.ProcurementBan,
        BusinessRiskNoticeType.FoodSafetyViolation,
        BusinessRiskNoticeType.SecuritiesSanction,
        BusinessRiskNoticeType.EcommerceViolation,
    ]);

    /// <summary>All canonical Vietnamese e-invoice types for vendor risk checks.</summary>
    public static IReadOnlyList<string> InvoiceTypes { get; } = Array.AsReadOnly(
    [
        InvoiceType.VatEinvoice,
        InvoiceType.SalesEinvoice,
        InvoiceType.PosCashRegister,
    ]);

    /// <summary>All canonical Legal Watch subscription scopes.</summary>
    public static IReadOnlyList<string> WatchSubscriptionScopes { get; } = Array.AsReadOnly(
    [
        WatchSubscriptionScope.Legal,
        WatchSubscriptionScope.BusinessRiskMst,
        WatchSubscriptionScope.Both,
    ]);

    /// <summary>All canonical Legal Watch delivery modes.</summary>
    public static IReadOnlyList<string> WatchDeliveryModes { get; } = Array.AsReadOnly(
    [
        WatchDeliveryMode.InAppOnly,
        WatchDeliveryMode.Webhook,
    ]);

    /// <summary>All canonical regulatory impact severity levels for <c>POST /compliance/impact</c>.</summary>
    public static IReadOnlyList<string> RegulatoryImpactLevels { get; } = Array.AsReadOnly(
    [
        RegulatoryImpactLevel.None,
        RegulatoryImpactLevel.Low,
        RegulatoryImpactLevel.Medium,
        RegulatoryImpactLevel.High,
        RegulatoryImpactLevel.Critical,
    ]);

    /// <summary>All canonical regulatory impact basis classifications for <c>POST /compliance/impact</c>.</summary>
    public static IReadOnlyList<string> RegulatoryImpactBases { get; } = Array.AsReadOnly(
    [
        RegulatoryImpactBasis.MappedObligations,
        RegulatoryImpactBasis.UnmappedTextChange,
        RegulatoryImpactBasis.NoChange,
    ]);

    /// <summary>All canonical entity type values for <see cref="EntityProfile"/>.</summary>
    public static IReadOnlyList<string> EntityTypes { get; } = Array.AsReadOnly(
    [
        EntityType.Sme,
        EntityType.Hkd,
        EntityType.Llc,
        EntityType.Jsc,
        EntityType.Fdi,
        EntityType.Individual,
        EntityType.Other,
    ]);

    /// <summary>All canonical tax calculation method values for <see cref="EntityProfile"/>.</summary>
    public static IReadOnlyList<string> TaxMethods { get; } = Array.AsReadOnly(
    [
        TaxMethod.Deduction,
        TaxMethod.Direct,
        TaxMethod.Presumptive,
    ]);

    /// <summary>All 3 canonical Supreme People's Court precedent (Án lệ) lifecycle statuses.</summary>
    public static IReadOnlyList<string> CaseLawStatuses { get; } = Array.AsReadOnly(
    [
        CaseLawStatus.Active,
        CaseLawStatus.Superseded,
        CaseLawStatus.Revoked,
    ]);

    /// <summary>All 9 canonical Supreme People's Court precedent (Án lệ) legal domain slugs.</summary>
    public static IReadOnlyList<string> CaseLawDomains { get; } = Array.AsReadOnly(
    [
        CaseLawDomain.DanSu,
        CaseLawDomain.HinhSu,
        CaseLawDomain.HanhChinh,
        CaseLawDomain.KinhDoanhThuongMai,
        CaseLawDomain.LaoDong,
        CaseLawDomain.HonNhanGiaDinh,
        CaseLawDomain.DatDai,
        CaseLawDomain.ThueTaiChinh,
        CaseLawDomain.Khac,
    ]);

    /// <summary>All 3 canonical Official Legal Template source type values.</summary>
    public static IReadOnlyList<string> TemplateSourceTypes { get; } = Array.AsReadOnly(
    [
        TemplateSourceType.ProcedureAttachment,
        TemplateSourceType.StatutoryAppendix,
        TemplateSourceType.CuratedContract,
    ]);

    /// <summary>All 4 canonical Official Legal Template <c>source_type</c> filter values.</summary>
    public static IReadOnlyList<string> TemplateSourceFilters { get; } = Array.AsReadOnly(
    [
        TemplateSourceFilter.All,
        TemplateSourceFilter.CuratedContract,
        TemplateSourceFilter.Procedure,
        TemplateSourceFilter.Appendix,
    ]);

    /// <summary>All 2 canonical Legal Template language codes.</summary>
    public static IReadOnlyList<string> TemplateLanguages { get; } = Array.AsReadOnly(
    [
        TemplateLanguage.Vi,
        TemplateLanguage.ViEn,
    ]);

    /// <summary>All 5 canonical Curated Contract Template category slugs.</summary>
    public static IReadOnlyList<string> CuratedContractCategories { get; } = Array.AsReadOnly(
    [
        CuratedContractCategory.LaoDongNhanSu,
        CuratedContractCategory.ThuongMaiDichVu,
        CuratedContractCategory.BatDongSanThue,
        CuratedContractCategory.DoanhNghiepDauTu,
        CuratedContractCategory.DanSu,
    ]);

    /// <summary>All 5 canonical Official Legal Template effectiveness status values.</summary>
    public static IReadOnlyList<string> TemplateEffectivenessStatuses { get; } = Array.AsReadOnly(
    [
        TemplateEffectivenessStatus.Valid,
        TemplateEffectivenessStatus.Amended,
        TemplateEffectivenessStatus.Expired,
        TemplateEffectivenessStatus.NotYetEffective,
        TemplateEffectivenessStatus.Unknown,
    ]);

    /// <summary>All 4 canonical Official Legal Template <c>status</c> filter values.</summary>
    public static IReadOnlyList<string> TemplateStatusFilters { get; } = Array.AsReadOnly(
    [
        TemplateStatusFilter.All,
        TemplateStatusFilter.Valid,
        TemplateStatusFilter.Amended,
        TemplateStatusFilter.Expired,
    ]);

    /// <summary>All 4 canonical Official Legal Template file type values.</summary>
    public static IReadOnlyList<string> TemplateFileTypes { get; } = Array.AsReadOnly(
    [
        TemplateFileType.Docx,
        TemplateFileType.Doc,
        TemplateFileType.Pdf,
        TemplateFileType.Html,
    ]);

    /// <summary>All 21 canonical Vietnam HS tariff regime codes in exact schema order.</summary>
    public static IReadOnlyList<string> HsTariffRegimes { get; } = Array.AsReadOnly(
    [
        HsTariffRegime.Mfn,
        HsTariffRegime.Normal,
        HsTariffRegime.Export,
        HsTariffRegime.Vat,
        HsTariffRegime.Sct,
        HsTariffRegime.Atiga,
        HsTariffRegime.Acfta,
        HsTariffRegime.Ajcep,
        HsTariffRegime.Vjepa,
        HsTariffRegime.Akfta,
        HsTariffRegime.Aanzfta,
        HsTariffRegime.Aifta,
        HsTariffRegime.Vkfta,
        HsTariffRegime.Vcfta,
        HsTariffRegime.VnEaeu,
        HsTariffRegime.Cptpp,
        HsTariffRegime.Evfta,
        HsTariffRegime.Ukvfta,
        HsTariffRegime.Rcep,
        HsTariffRegime.Ahkfta,
        HsTariffRegime.Vifta,
    ]);

    /// <summary>All 16 preferential FTA tariff regime codes (excludes MFN, NORMAL, EXPORT, VAT, SCT).</summary>
    public static IReadOnlyList<string> HsFtaRegimes { get; } = Array.AsReadOnly(
    [
        HsTariffRegime.Atiga,
        HsTariffRegime.Acfta,
        HsTariffRegime.Ajcep,
        HsTariffRegime.Vjepa,
        HsTariffRegime.Akfta,
        HsTariffRegime.Aanzfta,
        HsTariffRegime.Aifta,
        HsTariffRegime.Vkfta,
        HsTariffRegime.Vcfta,
        HsTariffRegime.VnEaeu,
        HsTariffRegime.Cptpp,
        HsTariffRegime.Evfta,
        HsTariffRegime.Ukvfta,
        HsTariffRegime.Rcep,
        HsTariffRegime.Ahkfta,
        HsTariffRegime.Vifta,
    ]);

    /// <summary>All 4 canonical Vietnam HS nomenclature hierarchy levels (2, 4, 6, 8 digits).</summary>
    public static IReadOnlyList<int> HsCodeLevels { get; } = Array.AsReadOnly([2, 4, 6, 8]);

    /// <summary>All 2 supported CIF valuation currencies for HS tariff calculation.</summary>
    public static IReadOnlyList<string> HsTariffCurrencies { get; } = Array.AsReadOnly(
    [
        HsTariffCurrency.Vnd,
        HsTariffCurrency.Usd,
    ]);

    /// <summary>Canonical MCP tool names for HS code &amp; FTA tariff lookups.</summary>
    public static IReadOnlyList<string> HsMcpToolNames { get; } = Array.AsReadOnly(
    [
        "search_hs_codes",
        "get_hs_tariff",
    ]);

    /// <summary>All 3 canonical Vietnamese Administrative Procedure (TTHC) execution level values.</summary>
    public static IReadOnlyList<string> ProcedureLevels { get; } = Array.AsReadOnly(
    [
        ProcedureLevel.Ministry,
        ProcedureLevel.Province,
        ProcedureLevel.Ward,
    ]);

    /// <summary>All 4 canonical Administrative Procedure legal-basis drift alert severity values.</summary>
    public static IReadOnlyList<string> ProcedureDriftSeverities { get; } = Array.AsReadOnly(
    [
        ProcedureDriftSeverity.Expired,
        ProcedureDriftSeverity.PartiallyRepealed,
        ProcedureDriftSeverity.Amended,
        ProcedureDriftSeverity.NotYetEffective,
    ]);

    /// <summary>Canonical MCP tool names for Administrative Procedures (TTHC) lookups.</summary>
    public static IReadOnlyList<string> ProcedureMcpToolNames { get; } = Array.AsReadOnly(
    [
        "search_procedures",
        "get_procedure",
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

/// <summary>Regulatory impact severity classification constants for <c>POST /compliance/impact</c>.</summary>
public static class RegulatoryImpactLevel
{
    /// <summary>No obligation impact detected.</summary>
    public const string None = "none";

    /// <summary>Low regulatory impact.</summary>
    public const string Low = "low";

    /// <summary>Medium regulatory impact.</summary>
    public const string Medium = "medium";

    /// <summary>High regulatory impact.</summary>
    public const string High = "high";

    /// <summary>Critical regulatory impact.</summary>
    public const string Critical = "critical";
}

/// <summary>Regulatory impact basis classification constants for <c>POST /compliance/impact</c>.</summary>
public static class RegulatoryImpactBasis
{
    /// <summary>Impact derived from mapped human-approved compliance obligations.</summary>
    public const string MappedObligations = "mapped_obligations";

    /// <summary>Underlying legal text changed without mapped compliance obligation deltas.</summary>
    public const string UnmappedTextChange = "unmapped_text_change";

    /// <summary>No legal text or obligation change detected between the two dates.</summary>
    public const string NoChange = "no_change";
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

    /// <summary>Active adverse Business Risk notice detected for a watched MST.</summary>
    public const string BusinessRiskDetected = "business.risk.detected";

    /// <summary>Taxpayer registration status changed for a watched MST.</summary>
    public const string BusinessStatusChanged = "business.status.changed";
}

/// <summary>Word-level diff operation constants for <see cref="WordDiffOp"/>.</summary>
public static class WordDiffOpType
{
    /// <summary>Unchanged token.</summary>
    public const string Equal = "equal";

    /// <summary>Deleted token.</summary>
    public const string Delete = "delete";

    /// <summary>Inserted token.</summary>
    public const string Insert = "insert";
}

/// <summary>Legal Watch subscription scope constants.</summary>
public static class WatchSubscriptionScope
{
    /// <summary>Legal document / domain watch only.</summary>
    public const string Legal = "legal";

    /// <summary>Business Risk MST watchlist only.</summary>
    public const string BusinessRiskMst = "business_risk_mst";

    /// <summary>Both legal watch and MST watchlist.</summary>
    public const string Both = "both";
}

/// <summary>Legal Watch notification delivery mode constants.</summary>
public static class WatchDeliveryMode
{
    /// <summary>In-app notifications only (no outbound HTTPS webhook).</summary>
    public const string InAppOnly = "in_app_only";

    /// <summary>HTTPS HMAC-signed webhook delivery.</summary>
    public const string Webhook = "webhook";
}

/// <summary>MST watchlist sweep cadence constants.</summary>
public static class WatchSweepCadence
{
    /// <summary>Weekly automated sweep (free plan).</summary>
    public const string Weekly = "weekly";

    /// <summary>Daily automated sweep (starter/business/enterprise plans).</summary>
    public const string Daily = "daily";
}

/// <summary>Business entity classification constants for Business Risk lookups.</summary>
public static class BusinessEntityKind
{
    /// <summary>10-digit enterprise MST.</summary>
    public const string Enterprise = "enterprise";

    /// <summary>10-3 branch MST.</summary>
    public const string Branch = "branch";

    /// <summary>12-digit household business / individual CCCD tax code.</summary>
    public const string Household = "household";

    /// <summary>Taxpayer record not found.</summary>
    public const string NotFound = "not_found";
}

/// <summary>Vietnamese taxpayer registration status code constants.</summary>
public static class TaxStatusCode
{
    /// <summary>00 — Operating normally (Đang hoạt động).</summary>
    public const string Active = "00";

    /// <summary>01 — Ceased operations and closed tax code.</summary>
    public const string CeasedClosed = "01";

    /// <summary>03 — Ceased operations, tax code closure not yet completed.</summary>
    public const string CeasedUnclosed = "03";

    /// <summary>04 — Operating without tax registration certificate.</summary>
    public const string OperatingNoCert = "04";

    /// <summary>05 — Temporarily suspended business operations.</summary>
    public const string TemporarilySuspended = "05";

    /// <summary>06 — Not operating at registered address.</summary>
    public const string NotOperatingAtAddress = "06";

    /// <summary>Status unknown or unverified.</summary>
    public const string Unknown = "unknown";
}

/// <summary>Upstream taxpayer lookup provider constants.</summary>
public static class TaxpayerLookupProvider
{
    /// <summary>Primary Casso IDKit provider.</summary>
    public const string CassoIdkit = "casso_idkit";

    /// <summary>VietQR fallback provider.</summary>
    public const string VietqrFallback = "vietqr_fallback";

    /// <summary>Cached snapshot only.</summary>
    public const string CacheOnly = "cache_only";
}

/// <summary>Public Business Risk notice type constants.</summary>
public static class BusinessRiskNoticeType
{
    /// <summary>High-risk tax invoice notice.</summary>
    public const string TaxHighRiskInvoice = "tax_high_risk_invoice";

    /// <summary>Abandoned registered business address notice.</summary>
    public const string TaxAbandonedAddress = "tax_abandoned_address";

    /// <summary>Tax status 03 ceased operations notice.</summary>
    public const string TaxStatus03Ceased = "tax_status_03_ceased";

    /// <summary>Invoice usage suspension notice.</summary>
    public const string TaxInvoiceSuspension = "tax_invoice_suspension";

    /// <summary>Invoice usage suspension lifted / reinstated notice.</summary>
    public const string TaxInvoiceSuspensionLifted = "tax_invoice_suspension_lifted";

    /// <summary>Public tax debt disclosure notice.</summary>
    public const string TaxDebtPublic = "tax_debt_public";

    /// <summary>Tax exit ban notice.</summary>
    public const string TaxExitBan = "tax_exit_ban";

    /// <summary>Social insurance (BHXH) delinquency notice.</summary>
    public const string BhxhDelinquent = "bhxh_delinquent";

    /// <summary>Public procurement ban notice.</summary>
    public const string ProcurementBan = "procurement_ban";

    /// <summary>Food safety administrative violation notice.</summary>
    public const string FoodSafetyViolation = "food_safety_violation";

    /// <summary>Securities market administrative sanction notice.</summary>
    public const string SecuritiesSanction = "securities_sanction";

    /// <summary>E-commerce regulatory violation notice.</summary>
    public const string EcommerceViolation = "ecommerce_violation";
}

/// <summary>Evidence match confidence constants for Business Risk signals.</summary>
public static class BusinessRiskMatchConfidence
{
    /// <summary>Exact MST match.</summary>
    public const string ExactMst = "exact_mst";

    /// <summary>Exact organization code match.</summary>
    public const string ExactOrgCode = "exact_org_code";

    /// <summary>Normalized name and address fuzzy match.</summary>
    public const string NormalizedNameAddress = "normalized_name_address";
}

/// <summary>Commercial Gateway tier constants.</summary>
public static class LawCommercialTier
{
    /// <summary>Free tier.</summary>
    public const string Free = "free";

    /// <summary>Usage-based cloud tier.</summary>
    public const string UsageBasedCloud = "usage_based_cloud";

    /// <summary>Enterprise tier.</summary>
    public const string Enterprise = "enterprise";

    /// <summary>Private deployment tier.</summary>
    public const string PrivateDeployment = "private_deployment";
}

/// <summary>Orthogonal MST Watchlist subscription plan constants.</summary>
public static class WatchlistPlan
{
    /// <summary>Free plan (up to 5 MSTs, weekly sweep).</summary>
    public const string Free = "free";

    /// <summary>Starter plan (up to 50 MSTs, daily sweep).</summary>
    public const string Starter = "starter";

    /// <summary>Business plan (up to 200 MSTs, daily sweep).</summary>
    public const string Business = "business";

    /// <summary>Enterprise plan (up to 500 MSTs, daily sweep).</summary>
    public const string Enterprise = "enterprise";
}

/// <summary>Overall Business Risk assessment status constants.</summary>
public static class BusinessRiskOverallStatus
{
    /// <summary>No adverse bulletin recorded and taxpayer status is 00.</summary>
    public const string NoAdverseRecord = "no_adverse_record";

    /// <summary>Abnormal taxpayer status code (01, 03, 04, 05, or 06).</summary>
    public const string TaxStatusAbnormal = "tax_status_abnormal";

    /// <summary>Taxpayer status could not be verified (unknown).</summary>
    public const string StatusUnverified = "status_unverified";

    /// <summary>At least one active confirmed adverse bulletin is recorded.</summary>
    public const string AdverseBulletinRecorded = "adverse_bulletin_recorded";

    /// <summary>Taxpayer entity not found.</summary>
    public const string NotFound = "not_found";
}

/// <summary>Vietnamese e-invoice classification constants for vendor risk checks.</summary>
public static class InvoiceType
{
    /// <summary>VAT e-invoice (Hóa đơn GTGT điện tử).</summary>
    public const string VatEinvoice = "vat_einvoice";

    /// <summary>Sales e-invoice (Hóa đơn bán hàng điện tử).</summary>
    public const string SalesEinvoice = "sales_einvoice";

    /// <summary>POS cash register e-invoice (Hóa đơn khởi tạo từ máy tính tiền).</summary>
    public const string PosCashRegister = "pos_cash_register";
}

/// <summary>Point-in-time invoice vendor risk temporal verdict constants.</summary>
public static class InvoiceTemporalVerdict
{
    /// <summary>No adverse notice recorded; verify directly on official portal.</summary>
    public const string NoNoticeRecordedVerifyDirectly = "no_notice_recorded_verify_directly";

    /// <summary>Invoice issued strictly before the earliest subsequent adverse notice.</summary>
    public const string IssuedBeforeNotice = "issued_before_notice";

    /// <summary>Invoice issued during an active adverse tax notice window.</summary>
    public const string IssuedDuringAdverseNoticeWindow = "issued_during_adverse_notice_window";

    /// <summary>Seller has abnormal tax status without a dated adverse notice window.</summary>
    public const string SellerStatusAbnormalDateUnknown = "seller_status_abnormal_date_unknown";

    /// <summary>Seller tax status could not be verified.</summary>
    public const string SellerStatusUnverified = "seller_status_unverified";

    /// <summary>Seller entity not found.</summary>
    public const string SellerNotFound = "seller_not_found";

    /// <summary>Gate 4 human-approved statutory rule is not yet approved; manual verification required.</summary>
    public const string VerificationRequiredUnapprovedRule = "verification_required_unapproved_rule";
}

/// <summary>Cashless payment proof requirement constants for invoice deduction checks.</summary>
public static class CashlessProofRequirement
{
    /// <summary>Cashless payment proof is mandatory.</summary>
    public const string Mandatory = "mandatory";

    /// <summary>Depends on cumulative same-day purchases from the same seller.</summary>
    public const string ConditionalOnSameDayTotal = "conditional_on_same_day_total";

    /// <summary>Cashless payment proof is recommended.</summary>
    public const string Recommended = "recommended";

    /// <summary>Invoice amount was not provided.</summary>
    public const string UnknownAmount = "unknown_amount";
}

/// <summary>Explanatory dossier checklist requirement level constants.</summary>
public static class ChecklistRequiredLevel
{
    /// <summary>Mandatory dossier document.</summary>
    public const string Mandatory = "mandatory";

    /// <summary>Conditional dossier document.</summary>
    public const string Conditional = "conditional";

    /// <summary>Recommended dossier document.</summary>
    public const string Recommended = "recommended";
}

/// <summary>Right-of-correction request workflow status constants.</summary>
public static class BusinessRiskCorrectionStatus
{
    /// <summary>Newly submitted and open for triage.</summary>
    public const string Open = "open";

    /// <summary>Currently under human review.</summary>
    public const string InReview = "in_review";

    /// <summary>Correction approved.</summary>
    public const string Approved = "approved";

    /// <summary>Correction rejected.</summary>
    public const string Rejected = "rejected";
}

/// <summary>Supreme People's Court precedent (Án lệ) lifecycle status constants.</summary>
public static class CaseLawStatus
{
    /// <summary>Active binding precedent.</summary>
    public const string Active = "active";

    /// <summary>Superseded by a newer precedent or statutory amendment.</summary>
    public const string Superseded = "superseded";

    /// <summary>Revoked by the Supreme People's Court.</summary>
    public const string Revoked = "revoked";
}

/// <summary>Supreme People's Court precedent (Án lệ) legal domain slug constants (9 values).</summary>
public static class CaseLawDomain
{
    /// <summary>Civil law (Dân sự).</summary>
    public const string DanSu = "dan-su";

    /// <summary>Criminal law (Hình sự).</summary>
    public const string HinhSu = "hinh-su";

    /// <summary>Administrative law (Hành chính).</summary>
    public const string HanhChinh = "hanh-chinh";

    /// <summary>Business &amp; commercial law (Kinh doanh - Thương mại).</summary>
    public const string KinhDoanhThuongMai = "kinh-doanh-thuong-mai";

    /// <summary>Labor law (Lao động).</summary>
    public const string LaoDong = "lao-dong";

    /// <summary>Marriage &amp; family law (Hôn nhân và gia đình).</summary>
    public const string HonNhanGiaDinh = "hon-nhan-gia-dinh";

    /// <summary>Land law (Đất đai).</summary>
    public const string DatDai = "dat-dai";

    /// <summary>Tax &amp; finance law (Thuế - Tài chính).</summary>
    public const string ThueTaiChinh = "thue-tai-chinh";

    /// <summary>Other legal domains (Khác).</summary>
    public const string Khac = "khac";
}

/// <summary>Canonical Official Legal Template source type constants (3 values).</summary>
public static class TemplateSourceType
{
    /// <summary>Administrative procedure form attachment (<c>procedure_attachment</c>).</summary>
    public const string ProcedureAttachment = "procedure_attachment";

    /// <summary>Statutory appendix form (<c>statutory_appendix</c>).</summary>
    public const string StatutoryAppendix = "statutory_appendix";

    /// <summary>Curated bilingual/Vietnamese contract template (<c>curated_contract</c>).</summary>
    public const string CuratedContract = "curated_contract";
}

/// <summary>Canonical Official Legal Template <c>source_type</c> filter constants (4 values).</summary>
public static class TemplateSourceFilter
{
    /// <summary>All template sources.</summary>
    public const string All = "all";

    /// <summary>Curated contract templates only.</summary>
    public const string CuratedContract = "curated_contract";

    /// <summary>Administrative procedure attachments only.</summary>
    public const string Procedure = "procedure";

    /// <summary>Statutory appendices only.</summary>
    public const string Appendix = "appendix";
}

/// <summary>Canonical Legal Template language constants (2 values).</summary>
public static class TemplateLanguage
{
    /// <summary>Vietnamese only (<c>vi</c>).</summary>
    public const string Vi = "vi";

    /// <summary>Bilingual Vietnamese–English (<c>vi-en</c>).</summary>
    public const string ViEn = "vi-en";
}

/// <summary>Canonical Curated Contract Template category slug constants (5 values).</summary>
public static class CuratedContractCategory
{
    /// <summary>Labor &amp; HR contracts (<c>lao-dong-nhan-su</c>).</summary>
    public const string LaoDongNhanSu = "lao-dong-nhan-su";

    /// <summary>Commercial &amp; service contracts (<c>thuong-mai-dich-vu</c>).</summary>
    public const string ThuongMaiDichVu = "thuong-mai-dich-vu";

    /// <summary>Real estate &amp; lease contracts (<c>bat-dong-san-thue</c>).</summary>
    public const string BatDongSanThue = "bat-dong-san-thue";

    /// <summary>Corporate &amp; investment contracts (<c>doanh-nghiep-dau-tu</c>).</summary>
    public const string DoanhNghiepDauTu = "doanh-nghiep-dau-tu";

    /// <summary>Civil contracts (<c>dan-su</c>).</summary>
    public const string DanSu = "dan-su";
}

/// <summary>Canonical Official Legal Template effectiveness status constants (5 values).</summary>
public static class TemplateEffectivenessStatus
{
    /// <summary>Currently valid and in force.</summary>
    public const string Valid = "valid";

    /// <summary>In force with active amendments.</summary>
    public const string Amended = "amended";

    /// <summary>Expired or superseded.</summary>
    public const string Expired = "expired";

    /// <summary>Promulgated but not yet effective.</summary>
    public const string NotYetEffective = "not_yet_effective";

    /// <summary>Effectiveness status could not be determined.</summary>
    public const string Unknown = "unknown";
}

/// <summary>Canonical Official Legal Template <c>status</c> filter constants (4 values).</summary>
public static class TemplateStatusFilter
{
    /// <summary>All effectiveness statuses.</summary>
    public const string All = "all";

    /// <summary>Valid templates only.</summary>
    public const string Valid = "valid";

    /// <summary>Amended templates only.</summary>
    public const string Amended = "amended";

    /// <summary>Expired templates only.</summary>
    public const string Expired = "expired";
}

/// <summary>Canonical Official Legal Template file type constants (4 values).</summary>
public static class TemplateFileType
{
    /// <summary>Microsoft Word OOXML (<c>docx</c>).</summary>
    public const string Docx = "docx";

    /// <summary>Legacy Microsoft Word (<c>doc</c>).</summary>
    public const string Doc = "doc";

    /// <summary>Portable Document Format (<c>pdf</c>).</summary>
    public const string Pdf = "pdf";

    /// <summary>HTML web form (<c>html</c>).</summary>
    public const string Html = "html";
}

/// <summary>Canonical Vietnam HS tariff regime code constants (21 values).</summary>
public static class HsTariffRegime
{
    /// <summary>Most-Favored-Nation import tariff (<c>MFN</c>).</summary>
    public const string Mfn = "MFN";

    /// <summary>Normal import tariff (<c>NORMAL</c>).</summary>
    public const string Normal = "NORMAL";

    /// <summary>Export tariff (<c>EXPORT</c>).</summary>
    public const string Export = "EXPORT";

    /// <summary>Value-Added Tax (<c>VAT</c>).</summary>
    public const string Vat = "VAT";

    /// <summary>Special Consumption Tax (<c>SCT</c>).</summary>
    public const string Sct = "SCT";

    /// <summary>ASEAN Trade in Goods Agreement (<c>ATIGA</c>).</summary>
    public const string Atiga = "ATIGA";

    /// <summary>ASEAN–China FTA (<c>ACFTA</c>).</summary>
    public const string Acfta = "ACFTA";

    /// <summary>ASEAN–Japan Comprehensive Economic Partnership (<c>AJCEP</c>).</summary>
    public const string Ajcep = "AJCEP";

    /// <summary>Vietnam–Japan Economic Partnership Agreement (<c>VJEPA</c>).</summary>
    public const string Vjepa = "VJEPA";

    /// <summary>ASEAN–Korea FTA (<c>AKFTA</c>).</summary>
    public const string Akfta = "AKFTA";

    /// <summary>ASEAN–Australia–New Zealand FTA (<c>AANZFTA</c>).</summary>
    public const string Aanzfta = "AANZFTA";

    /// <summary>ASEAN–India FTA (<c>AIFTA</c>).</summary>
    public const string Aifta = "AIFTA";

    /// <summary>Vietnam–Korea FTA (<c>VKFTA</c>).</summary>
    public const string Vkfta = "VKFTA";

    /// <summary>Vietnam–Chile FTA (<c>VCFTA</c>).</summary>
    public const string Vcfta = "VCFTA";

    /// <summary>Vietnam–Eurasian Economic Union FTA (<c>VN_EAEU</c>).</summary>
    public const string VnEaeu = "VN_EAEU";

    /// <summary>Comprehensive and Progressive Agreement for Trans-Pacific Partnership (<c>CPTPP</c>).</summary>
    public const string Cptpp = "CPTPP";

    /// <summary>EU–Vietnam FTA (<c>EVFTA</c>).</summary>
    public const string Evfta = "EVFTA";

    /// <summary>UK–Vietnam FTA (<c>UKVFTA</c>).</summary>
    public const string Ukvfta = "UKVFTA";

    /// <summary>Regional Comprehensive Economic Partnership (<c>RCEP</c>).</summary>
    public const string Rcep = "RCEP";

    /// <summary>ASEAN–Hong Kong FTA (<c>AHKFTA</c>).</summary>
    public const string Ahkfta = "AHKFTA";

    /// <summary>Vietnam–Israel FTA (<c>VIFTA</c>).</summary>
    public const string Vifta = "VIFTA";
}

/// <summary>Canonical CIF valuation currency constants for HS tariff calculation (2 values).</summary>
public static class HsTariffCurrency
{
    /// <summary>Vietnamese Dong (<c>VND</c>).</summary>
    public const string Vnd = "VND";

    /// <summary>United States Dollar (<c>USD</c>).</summary>
    public const string Usd = "USD";
}

/// <summary>Canonical Vietnamese Administrative Procedure (TTHC) execution level constants (3 values).</summary>
public static class ProcedureLevel
{
    /// <summary>Ministry / ministerial-level agency (<c>ministry</c>).</summary>
    public const string Ministry = "ministry";

    /// <summary>Provincial / municipal level (<c>province</c>).</summary>
    public const string Province = "province";

    /// <summary>Commune / ward level (<c>ward</c>).</summary>
    public const string Ward = "ward";
}

/// <summary>Canonical Administrative Procedure legal-basis drift alert severity constants (4 values).</summary>
public static class ProcedureDriftSeverity
{
    /// <summary>Cited statutory legal basis has expired or been repealed (<c>expired</c>).</summary>
    public const string Expired = "expired";

    /// <summary>Cited statutory legal basis has been partially repealed (<c>partially_repealed</c>).</summary>
    public const string PartiallyRepealed = "partially_repealed";

    /// <summary>Cited statutory legal basis has been amended (<c>amended</c>).</summary>
    public const string Amended = "amended";

    /// <summary>Cited statutory legal basis is not yet effective (<c>not_yet_effective</c>).</summary>
    public const string NotYetEffective = "not_yet_effective";
}
