namespace Dos.Law.AspNetCore;

/// <summary>
/// Input payload for <see cref="LegalComplianceGuard.AuditCitationAsync"/>.
/// </summary>
public sealed record CitationAuditInput(
    string ClaimText,
    string CitedDocNumber,
    string? CitedArticle = null,
    string? CitedDocUri = null,
    string? AsOfDate = null);

/// <summary>
/// Fail-closed legal citation audit decision separating operative amending acts from
/// consolidated reference texts (Văn bản hợp nhất — VBHN).
/// </summary>
public sealed record CitationAuditDecision(
    bool ApprovedForExecution,
    string Verdict,
    bool CitationExists,
    bool? EffectiveOnDate,
    bool CitedRefIsConsolidatedVbhn,
    IReadOnlyList<string> OperativeEvidenceUris,
    IReadOnlyList<string> ConsolidatedVbhnUris,
    IReadOnlyList<string> Warnings,
    string Reason);

/// <summary>
/// Fail-closed ERP payment hold decision returned by <see cref="LegalComplianceGuard.EvaluateInvoiceVendorRiskAsync"/>.
/// </summary>
public sealed record InvoicePaymentGateDecision(
    bool PaymentAllowed,
    bool HoldPayment,
    bool ExecutionGateBlocked,
    string TaxCode,
    string InvoiceDate,
    string TemporalVerdict,
    bool Gate4Approved,
    string? CashlessProofRequired,
    int TriggeringNoticeCount,
    IReadOnlyList<string> Warnings,
    OfficialDeepLinks? OfficialDeepLinks,
    string Reason);

/// <summary>
/// Audit summary returned by <see cref="LegalComplianceGuard.AuditRegulatoryImpactAsync"/>
/// separating <c>impact_basis</c>, operative amending acts, and consolidated VBHN sources.
/// </summary>
public sealed record RegulatoryImpactAuditDecision(
    string TargetUri,
    string DateA,
    string DateB,
    string ImpactLevel,
    string ImpactBasis,
    bool HasMappedObligationDeltas,
    bool HasUnmappedTextChange,
    bool RequiresManualLegalReview,
    IReadOnlyList<string> OperativeAmendingActRefs,
    IReadOnlyList<string> ConsolidatedVbhnSourceRefs,
    IReadOnlyList<string> AffectedRuleCodes,
    IReadOnlyList<string> Warnings);

/// <summary>
/// Input payload for <see cref="LegalComplianceGuard.AuditHsTariffAsync"/>.
/// </summary>
public sealed record HsTariffLookupInput(
    string HsCode,
    string? Regime = null,
    string? AsOf = null);

/// <summary>
/// Fail-closed HS code &amp; FTA tariff lookup decision returned by
/// <see cref="LegalComplianceGuard.AuditHsTariffAsync"/>.
/// </summary>
public sealed record HsTariffLookupDecision(
    bool Allowed,
    string? NormalizedHsCode,
    string? Regime,
    bool IsFtaRegime,
    bool FtaCoVerificationRequired,
    string? CoForm,
    string? SourceUrl,
    bool SourceUrlVerified,
    IReadOnlyList<string> Warnings,
    string? ErrorCode,
    string Reason);

/// <summary>
/// Sanitized HS code search item returned by <see cref="LegalComplianceGuard.SearchHsCodesAsync"/>.
/// </summary>
public sealed record SanitizedHsSearchItem(
    string Code,
    string CodeFormatted,
    string DescriptionVi,
    string? BestFtaRegime,
    string? SourceUrl,
    bool SourceUrlVerified);

/// <summary>
/// Fail-closed HS code search result returned by <see cref="LegalComplianceGuard.SearchHsCodesAsync"/>.
/// </summary>
public sealed record HsCodeSearchDecision(
    bool Allowed,
    IReadOnlyList<SanitizedHsSearchItem> Items,
    int Total,
    int UnverifiedSourceUrlCount,
    IReadOnlyList<string> Warnings,
    string? ErrorCode);

/// <summary>
/// Input payload for <see cref="LegalComplianceGuard.AuditProcedureLegalBasisDriftAsync"/>.
/// </summary>
public sealed record ProcedureDriftAuditInput(
    string CodeOrSlug,
    string? AsOfDate = null);

/// <summary>
/// Structured legal-basis drift alert extracted from a TTHC procedure detail payload.
/// </summary>
public sealed record ProcedureDriftAlertItem(
    string DocNumber,
    string? DocUri,
    string Title,
    string? EffectivenessStatus,
    string DriftSeverity,
    string? DriftMessage,
    bool IsPartiallyRepealed);

/// <summary>
/// Sanitized TTHC search item enforcing the <c>https://dichvucong.gov.vn/</c> allowlist.
/// </summary>
public sealed record SanitizedProcedureSearchItem(
    string ProcedureCode,
    string Slug,
    string Name,
    string? SourceUrl,
    bool SourceUrlVerified,
    bool HasDriftAlert);

/// <summary>
/// Fail-closed TTHC procedure search result returned by
/// <see cref="LegalComplianceGuard.SearchProceduresAsync"/>.
/// </summary>
public sealed record ProcedureSearchDecision(
    bool Allowed,
    IReadOnlyList<SanitizedProcedureSearchItem> Items,
    bool HasAnyDriftAlert,
    int UnverifiedSourceUrlCount,
    IReadOnlyList<string> Warnings,
    string? ErrorCode);

/// <summary>
/// Fail-closed TTHC legal-basis drift audit decision returned by
/// <see cref="LegalComplianceGuard.AuditProcedureLegalBasisDriftAsync"/>.
/// </summary>
public sealed record ProcedureDriftAuditDecision(
    bool Allowed,
    string Decision,
    string? ProcedureCode,
    string? SourceUrl,
    bool SourceUrlVerified,
    bool HasDriftAlert,
    bool HumanReviewRequired,
    int UnlinkedLegalBasisCount,
    IReadOnlyList<ProcedureDriftAlertItem> DriftAlerts,
    IReadOnlyList<string> Warnings,
    string? ErrorCode);

/// <summary>
/// Enterprise legal compliance guard wrapping <see cref="DosLawClient"/> with fail-closed
/// citation/VBHN auditing, e-invoice vendor risk payment holds (<c>EXECUTION_GATE_BLOCKED</c>),
/// <c>impact_basis</c> regulatory impact auditing, HS/FTA tariff lookup guards, and
/// TTHC legal-basis drift auditing with <c>https://dichvucong.gov.vn/</c> URL allowlisting.
/// </summary>
public sealed class LegalComplianceGuard
{
    private static bool IsAdverseEffectivenessStatus(string? status) =>
        !string.IsNullOrWhiteSpace(status) &&
        !string.Equals(status.Trim(), "effective", StringComparison.OrdinalIgnoreCase);

    private static readonly HashSet<string> ValidHsTariffRegimes = new(
        LawConstants.HsTariffRegimes,
        StringComparer.Ordinal);

    private static readonly HashSet<string> ValidProcedureLevels = new(
        LawConstants.ProcedureLevels,
        StringComparer.Ordinal);

    private readonly DosLawClient _client;

    /// <summary>Initializes a new <see cref="LegalComplianceGuard"/>.</summary>
    public LegalComplianceGuard(DosLawClient client)
    {
        _client = client ?? throw new ArgumentNullException(nameof(client));
    }

    /// <summary>
    /// Verifies a legal citation against DOS Legal Core and enforces strict separation between
    /// operative legal instruments and consolidated texts (VBHN).
    /// </summary>
    public async Task<CitationAuditDecision> AuditCitationAsync(
        CitationAuditInput input,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(input);

        var response = await _client.VerifyCitationAsync(new VerifyCitationRequest
        {
            ClaimText = input.ClaimText,
            CitedDocNumber = input.CitedDocNumber,
            CitedArticle = input.CitedArticle,
            AsOfDate = input.AsOfDate,
        }, cancellationToken).ConfigureAwait(false);

        var citedRefIsVbhn = CanonicalUri.IsConsolidatedLegalDocRef(
            docUri: input.CitedDocUri,
            docNumber: input.CitedDocNumber);

        var operativeUris = new List<string>();
        var vbhnUris = new List<string>();
        foreach (var item in response.EvidencePack.Evidence)
        {
            var identifier = !string.IsNullOrWhiteSpace(item.NodeUri) ? item.NodeUri : item.DocNumber;
            if (CanonicalUri.IsConsolidatedLegalDocRef(docUri: item.NodeUri, docNumber: item.DocNumber))
            {
                vbhnUris.Add(identifier);
            }
            else
            {
                operativeUris.Add(identifier);
            }
        }

        var warnings = new List<string>(response.EvidencePack.Warnings);
        if (citedRefIsVbhn)
        {
            warnings.Add("VBHN_CONSOLIDATED_TEXT_NOT_OPERATIVE_AUTHORITY");
        }
        else if (vbhnUris.Count > 0 && operativeUris.Count == 0)
        {
            warnings.Add("ONLY_CONSOLIDATED_VBHN_EVIDENCE_RETURNED");
        }

        var approved =
            string.Equals(response.Verdict, CitationVerdict.Supported, StringComparison.Ordinal) &&
            response.CitationExists &&
            response.EffectiveOnDate == true &&
            !citedRefIsVbhn &&
            operativeUris.Count > 0;

        string reason;
        if (citedRefIsVbhn)
        {
            reason = "cited_document_is_consolidated_vbhn_cite_operative_act";
        }
        else if (!response.CitationExists)
        {
            reason = "citation_not_found";
        }
        else if (response.EffectiveOnDate != true)
        {
            reason = "citation_not_effective_on_date";
        }
        else if (!string.Equals(response.Verdict, CitationVerdict.Supported, StringComparison.Ordinal))
        {
            reason = $"citation_verdict_{response.Verdict}";
        }
        else if (operativeUris.Count == 0)
        {
            reason = "missing_operative_legal_evidence";
        }
        else
        {
            reason = "approved_supported_operative_citation";
        }

        return new CitationAuditDecision(
            ApprovedForExecution: approved,
            Verdict: response.Verdict,
            CitationExists: response.CitationExists,
            EffectiveOnDate: response.EffectiveOnDate,
            CitedRefIsConsolidatedVbhn: citedRefIsVbhn,
            OperativeEvidenceUris: operativeUris.AsReadOnly(),
            ConsolidatedVbhnUris: vbhnUris.AsReadOnly(),
            Warnings: warnings.AsReadOnly(),
            Reason: reason);
    }

    /// <summary>
    /// Evaluates point-in-time Vietnamese e-invoice vendor legal risk with fail-closed
    /// payment hold enforcement whenever <c>EXECUTION_GATE_BLOCKED</c>, unapproved Gate 4 rules,
    /// or adverse/unverified seller verdicts are encountered.
    /// </summary>
    public async Task<InvoicePaymentGateDecision> EvaluateInvoiceVendorRiskAsync(
        CheckInvoiceVendorRiskRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        CheckInvoiceVendorRiskResponse response;
        try
        {
            response = await _client.CheckInvoiceVendorRiskAsync(request, cancellationToken).ConfigureAwait(false);
        }
        catch (LawApiException ex) when (string.Equals(ex.Code, LawErrorCode.ExecutionGateBlocked, StringComparison.Ordinal))
        {
            return new InvoicePaymentGateDecision(
                PaymentAllowed: false,
                HoldPayment: true,
                ExecutionGateBlocked: true,
                TaxCode: request.TaxCode,
                InvoiceDate: request.InvoiceDate,
                TemporalVerdict: InvoiceTemporalVerdict.VerificationRequiredUnapprovedRule,
                Gate4Approved: false,
                CashlessProofRequired: null,
                TriggeringNoticeCount: 0,
                Warnings: [LawErrorCode.ExecutionGateBlocked],
                OfficialDeepLinks: null,
                Reason: LawErrorCode.ExecutionGateBlocked);
        }

        var warningGateBlocked = response.Warnings.Any(w =>
            string.Equals(w, LawErrorCode.ExecutionGateBlocked, StringComparison.Ordinal));
        var gate4Approved = response.ApplicableRegime?.Gate4Approved == true;
        var verdictAllowsPayment =
            string.Equals(response.TemporalVerdict, InvoiceTemporalVerdict.NoNoticeRecordedVerifyDirectly, StringComparison.Ordinal) ||
            string.Equals(response.TemporalVerdict, InvoiceTemporalVerdict.IssuedBeforeNotice, StringComparison.Ordinal);

        var executionGateBlocked = warningGateBlocked || !gate4Approved;
        var paymentAllowed = !executionGateBlocked && verdictAllowsPayment && response.TriggeringNotices.Count == 0;

        string reason;
        if (executionGateBlocked)
        {
            reason = LawErrorCode.ExecutionGateBlocked;
        }
        else if (!verdictAllowsPayment || response.TriggeringNotices.Count > 0)
        {
            reason = $"vendor_risk_hold_{response.TemporalVerdict}";
        }
        else
        {
            reason = "payment_cleared_verify_official_portal";
        }

        return new InvoicePaymentGateDecision(
            PaymentAllowed: paymentAllowed,
            HoldPayment: !paymentAllowed,
            ExecutionGateBlocked: executionGateBlocked,
            TaxCode: response.TaxCode,
            InvoiceDate: response.InvoiceDate,
            TemporalVerdict: response.TemporalVerdict,
            Gate4Approved: gate4Approved,
            CashlessProofRequired: response.ApplicableRegime?.CashlessProofRequired,
            TriggeringNoticeCount: response.TriggeringNotices.Count,
            Warnings: response.Warnings,
            OfficialDeepLinks: response.BusinessRiskSummary?.OfficialDeepLinks,
            Reason: reason);
    }

    /// <summary>
    /// Runs deterministic before-vs-after regulatory impact analysis and audits <c>impact_basis</c>
    /// while strictly separating operative amending acts from consolidated VBHN sources.
    /// </summary>
    public async Task<RegulatoryImpactAuditDecision> AuditRegulatoryImpactAsync(
        AssessRegulatoryImpactRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var response = await _client.AssessRegulatoryImpactAsync(request, cancellationToken).ConfigureAwait(false);
        var impactBasis = string.IsNullOrWhiteSpace(response.ImpactBasis)
            ? "unknown"
            : response.ImpactBasis;

        var operativeActs = new List<string>();
        var consolidatedSources = new List<string>();

        void ClassifyAct(string? docUri, string? docNumber)
        {
            var label = !string.IsNullOrWhiteSpace(docUri) ? docUri.Trim() : docNumber?.Trim();
            if (string.IsNullOrWhiteSpace(label))
            {
                return;
            }

            if (CanonicalUri.IsConsolidatedLegalDocRef(docUri: docUri, docNumber: docNumber))
            {
                if (!consolidatedSources.Contains(label, StringComparer.OrdinalIgnoreCase))
                {
                    consolidatedSources.Add(label);
                }
            }
            else
            {
                if (!operativeActs.Contains(label, StringComparer.OrdinalIgnoreCase))
                {
                    operativeActs.Add(label);
                }
            }
        }

        var diff = response.DiffSummary;
        if (diff.OperativeAmendingActs is { Count: > 0 })
        {
            foreach (var act in diff.OperativeAmendingActs)
            {
                ClassifyAct(act.DocUri, act.DocNumber);
            }
        }

        if (!string.IsNullOrWhiteSpace(diff.AmendingDocUri) || !string.IsNullOrWhiteSpace(diff.AmendingDocNumber))
        {
            ClassifyAct(diff.AmendingDocUri, diff.AmendingDocNumber);
        }

        if (!string.IsNullOrWhiteSpace(diff.ConsolidatedSourceDocUri) ||
            !string.IsNullOrWhiteSpace(diff.ConsolidatedSourceDocNumber))
        {
            var vbhnLabel = !string.IsNullOrWhiteSpace(diff.ConsolidatedSourceDocUri)
                ? diff.ConsolidatedSourceDocUri.Trim()
                : diff.ConsolidatedSourceDocNumber!.Trim();
            if (!consolidatedSources.Contains(vbhnLabel, StringComparer.OrdinalIgnoreCase))
            {
                consolidatedSources.Add(vbhnLabel);
            }
        }

        var hasMappedDeltas =
            string.Equals(impactBasis, RegulatoryImpactBasis.MappedObligations, StringComparison.Ordinal) ||
            response.AddedObligations.Count > 0 ||
            response.ModifiedObligations.Count > 0 ||
            response.RemovedObligations.Count > 0;

        var hasUnmappedTextChange =
            string.Equals(impactBasis, RegulatoryImpactBasis.UnmappedTextChange, StringComparison.Ordinal);

        var warnings = new List<string>(response.Warnings);
        if (hasUnmappedTextChange)
        {
            warnings.Add("UNMAPPED_TEXT_CHANGE_MANUAL_REVIEW_REQUIRED");
        }

        var requiresManualReview =
            response.HumanReviewRequired ||
            hasUnmappedTextChange ||
            hasMappedDeltas ||
            !string.Equals(impactBasis, RegulatoryImpactBasis.NoChange, StringComparison.Ordinal);

        return new RegulatoryImpactAuditDecision(
            TargetUri: response.TargetUri,
            DateA: response.DateA,
            DateB: response.DateB,
            ImpactLevel: response.ImpactLevel,
            ImpactBasis: impactBasis,
            HasMappedObligationDeltas: hasMappedDeltas,
            HasUnmappedTextChange: hasUnmappedTextChange,
            RequiresManualLegalReview: requiresManualReview,
            OperativeAmendingActRefs: operativeActs.AsReadOnly(),
            ConsolidatedVbhnSourceRefs: consolidatedSources.AsReadOnly(),
            AffectedRuleCodes: response.AffectedRuleCodes,
            Warnings: warnings.AsReadOnly());
    }

    /// <summary>
    /// Searches Vietnam HS codes via <c>GET /hs-codes</c> with pre-HTTP chapter and regime validation
    /// and strict <c>https://</c> source URL sanitization.
    /// </summary>
    public async Task<HsCodeSearchDecision> SearchHsCodesAsync(
        HsCodeSearchQuery? query = null,
        CancellationToken cancellationToken = default)
    {
        var effectiveQuery = query ?? new HsCodeSearchQuery();
        if (!string.IsNullOrWhiteSpace(effectiveQuery.Chapter) &&
            !CanonicalUri.IsValidHsChapter(effectiveQuery.Chapter))
        {
            return new HsCodeSearchDecision(
                Allowed: false,
                Items: Array.Empty<SanitizedHsSearchItem>(),
                Total: 0,
                UnverifiedSourceUrlCount: 0,
                Warnings: ["Invalid HS chapter filter; must be 2 ASCII digits. Blocked pre-HTTP."],
                ErrorCode: "INVALID_HS_CHAPTER");
        }

        string? normalizedRegime = null;
        if (!string.IsNullOrWhiteSpace(effectiveQuery.Regime))
        {
            normalizedRegime = effectiveQuery.Regime.Trim().ToUpperInvariant();
            if (!ValidHsTariffRegimes.Contains(normalizedRegime))
            {
                return new HsCodeSearchDecision(
                    Allowed: false,
                    Items: Array.Empty<SanitizedHsSearchItem>(),
                    Total: 0,
                    UnverifiedSourceUrlCount: 0,
                    Warnings: [$"Unrecognized HS tariff/FTA regime '{effectiveQuery.Regime.Trim()}'; blocked pre-HTTP."],
                    ErrorCode: "INVALID_HS_REGIME");
            }
        }

        HsCodeSearchResponse response;
        try
        {
            response = await _client.SearchHsCodesAsync(new HsCodeSearchQuery
            {
                Q = effectiveQuery.Q,
                Chapter = effectiveQuery.Chapter,
                Level = effectiveQuery.Level,
                Regime = normalizedRegime,
                AsOf = effectiveQuery.AsOf,
                Page = effectiveQuery.Page,
                Limit = effectiveQuery.Limit,
            }, cancellationToken).ConfigureAwait(false);
        }
        catch (LawApiException ex)
        {
            return new HsCodeSearchDecision(
                Allowed: false,
                Items: Array.Empty<SanitizedHsSearchItem>(),
                Total: 0,
                UnverifiedSourceUrlCount: 0,
                Warnings: [$"HS code search failed closed: {ex.Message}"],
                ErrorCode: !string.IsNullOrWhiteSpace(ex.Code) ? ex.Code : "UPSTREAM_ERROR");
        }
        catch (ArgumentException ex)
        {
            return new HsCodeSearchDecision(
                Allowed: false,
                Items: Array.Empty<SanitizedHsSearchItem>(),
                Total: 0,
                UnverifiedSourceUrlCount: 0,
                Warnings: [$"Invalid HS code search parameters: {ex.Message}"],
                ErrorCode: "INVALID_HS_SEARCH_PARAMS");
        }
        catch (Exception ex) when (ex is HttpRequestException or TimeoutException or System.Text.Json.JsonException)
        {
            return new HsCodeSearchDecision(
                Allowed: false,
                Items: Array.Empty<SanitizedHsSearchItem>(),
                Total: 0,
                UnverifiedSourceUrlCount: 0,
                Warnings: [$"HS code search failed closed due to upstream error: {ex.Message}"],
                ErrorCode: "UPSTREAM_ERROR");
        }

        var rawItems = response.Items ?? Array.Empty<HsCodeSummary>();
        var items = new List<SanitizedHsSearchItem>(rawItems.Count);
        var warnings = new List<string>();
        var unverifiedCount = 0;

        foreach (var item in rawItems)
        {
            if (item is null)
            {
                continue;
            }
            var safeUrl = CanonicalUri.IsSafeHsSourceUrl(item.SourceUrl);
            if (!string.IsNullOrWhiteSpace(item.SourceUrl) && !safeUrl)
            {
                unverifiedCount++;
                warnings.Add($"Stripped unsafe HS source_url for code '{item.Code}'.");
            }

            items.Add(new SanitizedHsSearchItem(
                Code: item.Code,
                CodeFormatted: item.CodeFormatted,
                DescriptionVi: item.DescriptionVi,
                BestFtaRegime: item.BestFtaRegime,
                SourceUrl: safeUrl ? item.SourceUrl : null,
                SourceUrlVerified: safeUrl));
        }

        return new HsCodeSearchDecision(
            Allowed: true,
            Items: items.AsReadOnly(),
            Total: response.Total,
            UnverifiedSourceUrlCount: unverifiedCount,
            Warnings: warnings.AsReadOnly(),
            ErrorCode: null);
    }

    /// <summary>
    /// Looks up a Vietnam HS code &amp; FTA tariff schedule via <c>GET /hs-codes/{code}</c>
    /// with pre-HTTP HS code normalization (2/4/6/8 ASCII digits), canonical FTA regime validation,
    /// Certificate of Origin verification flagging, and strict <c>https://</c> source URL checks.
    /// </summary>
    public async Task<HsTariffLookupDecision> AuditHsTariffAsync(
        HsTariffLookupInput input,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(input);

        var normalizedCode = CanonicalUri.NormalizeHsCodeInput(input.HsCode);
        if (normalizedCode is null)
        {
            return new HsTariffLookupDecision(
                Allowed: false,
                NormalizedHsCode: null,
                Regime: null,
                IsFtaRegime: false,
                FtaCoVerificationRequired: false,
                CoForm: null,
                SourceUrl: null,
                SourceUrlVerified: false,
                Warnings: ["Invalid HS code input; expected 2, 4, 6, or 8 ASCII digits (dots/spaces optional). Blocked pre-HTTP."],
                ErrorCode: "INVALID_HS_CODE",
                Reason: "invalid_hs_code_pre_http");
        }

        string? normalizedRegime = null;
        if (!string.IsNullOrWhiteSpace(input.Regime))
        {
            normalizedRegime = input.Regime.Trim().ToUpperInvariant();
            if (!ValidHsTariffRegimes.Contains(normalizedRegime))
            {
                return new HsTariffLookupDecision(
                    Allowed: false,
                    NormalizedHsCode: normalizedCode,
                    Regime: null,
                    IsFtaRegime: false,
                    FtaCoVerificationRequired: false,
                    CoForm: null,
                    SourceUrl: null,
                    SourceUrlVerified: false,
                    Warnings: [$"Unrecognized HS tariff/FTA regime '{input.Regime.Trim()}'; blocked pre-HTTP."],
                    ErrorCode: "INVALID_HS_REGIME",
                    Reason: "invalid_hs_regime_pre_http");
            }
        }

        HsCodeDetail detail;
        try
        {
            detail = await _client.GetHsCodeDetailAsync(
                normalizedCode,
                regime: normalizedRegime,
                asOf: input.AsOf,
                cancellationToken: cancellationToken).ConfigureAwait(false);
        }
        catch (LawApiException ex)
        {
            var code = !string.IsNullOrWhiteSpace(ex.Code) ? ex.Code : "UPSTREAM_ERROR";
            return new HsTariffLookupDecision(
                Allowed: false,
                NormalizedHsCode: normalizedCode,
                Regime: normalizedRegime,
                IsFtaRegime: CanonicalUri.IsHsFtaRegime(normalizedRegime),
                FtaCoVerificationRequired: false,
                CoForm: null,
                SourceUrl: null,
                SourceUrlVerified: false,
                Warnings: [$"HS tariff lookup failed closed: {ex.Message}"],
                ErrorCode: code,
                Reason: code);
        }
        catch (ArgumentException ex)
        {
            return new HsTariffLookupDecision(
                Allowed: false,
                NormalizedHsCode: normalizedCode,
                Regime: normalizedRegime,
                IsFtaRegime: CanonicalUri.IsHsFtaRegime(normalizedRegime),
                FtaCoVerificationRequired: false,
                CoForm: null,
                SourceUrl: null,
                SourceUrlVerified: false,
                Warnings: [$"Invalid HS tariff lookup parameters: {ex.Message}"],
                ErrorCode: "INVALID_HS_REQUEST",
                Reason: "invalid_hs_request");
        }
        catch (Exception ex) when (ex is HttpRequestException or TimeoutException or System.Text.Json.JsonException)
        {
            return new HsTariffLookupDecision(
                Allowed: false,
                NormalizedHsCode: normalizedCode,
                Regime: normalizedRegime,
                IsFtaRegime: CanonicalUri.IsHsFtaRegime(normalizedRegime),
                FtaCoVerificationRequired: false,
                CoForm: null,
                SourceUrl: null,
                SourceUrlVerified: false,
                Warnings: [$"HS tariff lookup failed closed due to upstream error: {ex.Message}"],
                ErrorCode: "UPSTREAM_ERROR",
                Reason: "upstream_error");
        }

        var warnings = new List<string>();
        var effectiveRegime = !string.IsNullOrWhiteSpace(normalizedRegime)
            ? normalizedRegime
            : detail.BestFtaRegime;
        var isFta = CanonicalUri.IsHsFtaRegime(effectiveRegime);
        var requestedRegimeMatched = string.IsNullOrWhiteSpace(normalizedRegime);
        var rateCount = 0;

        string? coForm = null;
        foreach (var rate in detail.Rates ?? Array.Empty<HsTariffRate>())
        {
            if (rate is null)
            {
                continue;
            }

            rateCount++;
            if (!string.IsNullOrWhiteSpace(normalizedRegime) &&
                string.Equals(rate.Regime?.Trim(), normalizedRegime, StringComparison.OrdinalIgnoreCase))
            {
                requestedRegimeMatched = true;
            }

            if (isFta &&
                string.IsNullOrWhiteSpace(coForm) &&
                !string.IsNullOrWhiteSpace(effectiveRegime) &&
                !string.IsNullOrWhiteSpace(rate.CoForm) &&
                string.Equals(rate.Regime?.Trim(), effectiveRegime, StringComparison.OrdinalIgnoreCase))
            {
                coForm = rate.CoForm.Trim();
            }
        }

        if (isFta &&
            string.IsNullOrWhiteSpace(coForm) &&
            !string.IsNullOrWhiteSpace(effectiveRegime) &&
            !string.IsNullOrWhiteSpace(detail.BestFtaCoForm) &&
            string.Equals(detail.BestFtaRegime?.Trim(), effectiveRegime, StringComparison.OrdinalIgnoreCase))
        {
            coForm = detail.BestFtaCoForm.Trim();
        }

        if (!requestedRegimeMatched)
        {
            warnings.Add(
                $"No statutory tariff rate row found for requested regime '{normalizedRegime}'; fail-closed hold requires direct verification with Vietnam Customs.");
        }
        else if (rateCount == 0)
        {
            warnings.Add(
                "HS tariff response returned zero tariff rate rows; fail-closed hold requires direct verification with Vietnam Customs.");
        }

        if (isFta)
        {
            warnings.Add(
                $"Preferential FTA regime '{effectiveRegime}' requires valid Certificate of Origin" +
                (!string.IsNullOrWhiteSpace(coForm) ? $" ({coForm})" : string.Empty) +
                " verification before customs declaration.");
        }

        var sourceUrlVerified = CanonicalUri.IsSafeHsSourceUrl(detail.SourceUrl);
        var safeSourceUrl = sourceUrlVerified ? detail.SourceUrl : null;
        if (string.IsNullOrWhiteSpace(detail.SourceUrl))
        {
            warnings.Add("HS tariff response omitted source_url; verify directly with Vietnam Customs.");
        }
        else if (!sourceUrlVerified)
        {
            warnings.Add("Blocked unsafe or non-HTTPS HS tariff source_url; verify directly with Vietnam Customs.");
        }

        if (!string.IsNullOrWhiteSpace(detail.SourceDocUri) &&
            CanonicalUri.IsConsolidatedLegalDocRef(docUri: detail.SourceDocUri))
        {
            warnings.Add("HS source_doc_uri references a consolidated text (VBHN); verify operative tariff decree.");
        }

        var sourceUrlOk = sourceUrlVerified || string.IsNullOrWhiteSpace(detail.SourceUrl);
        var allowed = sourceUrlOk && requestedRegimeMatched && rateCount > 0;
        var errorCode = !sourceUrlOk
            ? "UNSAFE_HS_SOURCE_URL"
            : (!requestedRegimeMatched
                ? "HS_REGIME_RATE_NOT_FOUND"
                : (rateCount == 0 ? "HS_RATES_NOT_FOUND" : null));
        var reason = !sourceUrlOk
            ? "unsafe_hs_source_url"
            : (!requestedRegimeMatched
                ? "hs_regime_rate_not_found"
                : (rateCount == 0
                    ? "hs_rates_not_found"
                    : (sourceUrlVerified ? "hs_tariff_verified" : "hs_tariff_source_unverified")));

        return new HsTariffLookupDecision(
            Allowed: allowed,
            NormalizedHsCode: normalizedCode,
            Regime: effectiveRegime,
            IsFtaRegime: isFta,
            FtaCoVerificationRequired: isFta,
            CoForm: coForm,
            SourceUrl: safeSourceUrl,
            SourceUrlVerified: sourceUrlVerified,
            Warnings: warnings.AsReadOnly(),
            ErrorCode: errorCode,
            Reason: reason);
    }

    /// <summary>
    /// Searches Vietnamese Administrative Procedures (TTHC) via <c>GET /procedures</c> with pre-HTTP
    /// level validation and strict <c>https://dichvucong.gov.vn/</c> URL allowlisting.
    /// </summary>
    public async Task<ProcedureSearchDecision> SearchProceduresAsync(
        ProcedureSearchQuery? query = null,
        CancellationToken cancellationToken = default)
    {
        var effectiveQuery = query ?? new ProcedureSearchQuery();
        string? normalizedLevel = null;
        if (!string.IsNullOrWhiteSpace(effectiveQuery.Level))
        {
            normalizedLevel = effectiveQuery.Level.Trim().ToLowerInvariant();
            if (!ValidProcedureLevels.Contains(normalizedLevel))
            {
                return new ProcedureSearchDecision(
                    Allowed: false,
                    Items: Array.Empty<SanitizedProcedureSearchItem>(),
                    HasAnyDriftAlert: false,
                    UnverifiedSourceUrlCount: 0,
                    Warnings: [$"Invalid TTHC procedure level '{effectiveQuery.Level.Trim()}'; blocked pre-HTTP."],
                    ErrorCode: "INVALID_PROCEDURE_LEVEL");
            }
        }

        ProcedureSearchResponse response;
        try
        {
            response = await _client.SearchProceduresAsync(new ProcedureSearchQuery
            {
                Q = effectiveQuery.Q,
                Level = normalizedLevel,
                AgencyCode = effectiveQuery.AgencyCode,
                Category = effectiveQuery.Category,
                FullProcess = effectiveQuery.FullProcess,
                Page = effectiveQuery.Page,
                PageSize = effectiveQuery.PageSize,
            }, cancellationToken).ConfigureAwait(false);
        }
        catch (LawApiException ex)
        {
            return new ProcedureSearchDecision(
                Allowed: false,
                Items: Array.Empty<SanitizedProcedureSearchItem>(),
                HasAnyDriftAlert: false,
                UnverifiedSourceUrlCount: 0,
                Warnings: [$"TTHC procedure search failed closed: {ex.Message}"],
                ErrorCode: !string.IsNullOrWhiteSpace(ex.Code) ? ex.Code : "UPSTREAM_ERROR");
        }
        catch (ArgumentException ex)
        {
            return new ProcedureSearchDecision(
                Allowed: false,
                Items: Array.Empty<SanitizedProcedureSearchItem>(),
                HasAnyDriftAlert: false,
                UnverifiedSourceUrlCount: 0,
                Warnings: [$"Invalid TTHC procedure search parameters: {ex.Message}"],
                ErrorCode: "INVALID_PROCEDURE_SEARCH_PARAMS");
        }
        catch (Exception ex) when (ex is HttpRequestException or TimeoutException or System.Text.Json.JsonException)
        {
            return new ProcedureSearchDecision(
                Allowed: false,
                Items: Array.Empty<SanitizedProcedureSearchItem>(),
                HasAnyDriftAlert: false,
                UnverifiedSourceUrlCount: 0,
                Warnings: [$"TTHC procedure search failed closed due to upstream error: {ex.Message}"],
                ErrorCode: "UPSTREAM_ERROR");
        }

        var rawItems = response.Items ?? Array.Empty<ProcedureSummary>();
        var items = new List<SanitizedProcedureSearchItem>(rawItems.Count);
        var warnings = new List<string>();
        var hasAnyDrift = false;
        var unverifiedCount = 0;

        foreach (var item in rawItems)
        {
            if (item is null)
            {
                continue;
            }
            var safeUrl = CanonicalUri.IsValidDvcqgSourceUrl(item.SourceUrl);
            if (!safeUrl)
            {
                unverifiedCount++;
                warnings.Add(
                    $"Blocked non-DVCQG source_url (must match {LawConstants.DvcqgSourceUrlPrefix}) for procedure '{item.ProcedureCode}'.");
            }

            if (item.HasDriftAlert)
            {
                hasAnyDrift = true;
            }

            items.Add(new SanitizedProcedureSearchItem(
                ProcedureCode: item.ProcedureCode,
                Slug: item.Slug,
                Name: item.Name,
                SourceUrl: safeUrl ? item.SourceUrl : null,
                SourceUrlVerified: safeUrl,
                HasDriftAlert: item.HasDriftAlert));
        }

        return new ProcedureSearchDecision(
            Allowed: true,
            Items: items.AsReadOnly(),
            HasAnyDriftAlert: hasAnyDrift,
            UnverifiedSourceUrlCount: unverifiedCount,
            Warnings: warnings.AsReadOnly(),
            ErrorCode: null);
    }

    /// <summary>
    /// Audits a Vietnamese Administrative Procedure (TTHC) via <c>GET /procedures/{codeOrSlug}</c>
    /// with pre-HTTP <c>ProcedureCodeOrSlug</c> validation, strict <c>https://dichvucong.gov.vn/</c>
    /// URL allowlisting, and fail-closed legal-basis drift &amp; unlinked-basis handling.
    /// </summary>
    public async Task<ProcedureDriftAuditDecision> AuditProcedureLegalBasisDriftAsync(
        ProcedureDriftAuditInput input,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(input);

        if (!CanonicalUri.IsValidProcedureCodeOrSlug(input.CodeOrSlug))
        {
            return new ProcedureDriftAuditDecision(
                Allowed: false,
                Decision: "HOLD_INVALID_INPUT",
                ProcedureCode: null,
                SourceUrl: null,
                SourceUrlVerified: false,
                HasDriftAlert: false,
                HumanReviewRequired: true,
                UnlinkedLegalBasisCount: 0,
                DriftAlerts: Array.Empty<ProcedureDriftAlertItem>(),
                Warnings: ["Invalid ProcedureCodeOrSlug; must be 1..200 ASCII [A-Za-z0-9._-] without '..'. Blocked pre-HTTP."],
                ErrorCode: "INVALID_PROCEDURE_CODE_OR_SLUG");
        }

        var trimmedCode = input.CodeOrSlug.Trim();
        ProcedureDetail detail;
        try
        {
            detail = await _client.GetProcedureAsync(
                trimmedCode,
                asOfDate: input.AsOfDate,
                cancellationToken: cancellationToken).ConfigureAwait(false);
        }
        catch (LawApiException ex)
        {
            return new ProcedureDriftAuditDecision(
                Allowed: false,
                Decision: "HOLD_ERROR",
                ProcedureCode: trimmedCode,
                SourceUrl: null,
                SourceUrlVerified: false,
                HasDriftAlert: false,
                HumanReviewRequired: true,
                UnlinkedLegalBasisCount: 0,
                DriftAlerts: Array.Empty<ProcedureDriftAlertItem>(),
                Warnings: [$"TTHC procedure lookup failed closed: {ex.Message}"],
                ErrorCode: !string.IsNullOrWhiteSpace(ex.Code) ? ex.Code : "UPSTREAM_ERROR");
        }
        catch (ArgumentException ex)
        {
            return new ProcedureDriftAuditDecision(
                Allowed: false,
                Decision: "HOLD_INVALID_INPUT",
                ProcedureCode: trimmedCode,
                SourceUrl: null,
                SourceUrlVerified: false,
                HasDriftAlert: false,
                HumanReviewRequired: true,
                UnlinkedLegalBasisCount: 0,
                DriftAlerts: Array.Empty<ProcedureDriftAlertItem>(),
                Warnings: [$"Invalid TTHC procedure lookup parameters: {ex.Message}"],
                ErrorCode: "INVALID_PROCEDURE_REQUEST");
        }
        catch (Exception ex) when (ex is HttpRequestException or TimeoutException or System.Text.Json.JsonException)
        {
            return new ProcedureDriftAuditDecision(
                Allowed: false,
                Decision: "HOLD_ERROR",
                ProcedureCode: trimmedCode,
                SourceUrl: null,
                SourceUrlVerified: false,
                HasDriftAlert: false,
                HumanReviewRequired: true,
                UnlinkedLegalBasisCount: 0,
                DriftAlerts: Array.Empty<ProcedureDriftAlertItem>(),
                Warnings: [$"TTHC procedure lookup failed closed due to upstream error: {ex.Message}"],
                ErrorCode: "UPSTREAM_ERROR");
        }

        var warnings = new List<string>();
        var procedureCode = !string.IsNullOrWhiteSpace(detail.ProcedureCode) ? detail.ProcedureCode : trimmedCode;
        var sourceUrlVerified = CanonicalUri.IsValidDvcqgSourceUrl(detail.SourceUrl);
        var safeSourceUrl = sourceUrlVerified ? detail.SourceUrl : null;
        if (!sourceUrlVerified)
        {
            warnings.Add(
                $"Blocked non-DVCQG source_url; official TTHC source must start with {LawConstants.DvcqgSourceUrlPrefix}");
        }

        var driftAlerts = new List<ProcedureDriftAlertItem>();
        var evaluatedBasisCount = 0;
        var operativeBasisCount = 0;
        var unlinkedCount = 0;

        foreach (var basis in detail.LegalBases ?? Array.Empty<ProcedureLegalBasis>())
        {
            if (basis is null)
            {
                continue;
            }

            evaluatedBasisCount++;
            if (string.IsNullOrWhiteSpace(basis.DocUri) || string.IsNullOrWhiteSpace(basis.EffectivenessStatus))
            {
                unlinkedCount++;
            }

            if (CanonicalUri.IsConsolidatedLegalDocRef(docUri: basis.DocUri, docNumber: basis.DocNumber))
            {
                warnings.Add(
                    $"TTHC legal basis '{(!string.IsNullOrWhiteSpace(basis.DocNumber) ? basis.DocNumber : basis.DocUri)}' references consolidated text (VBHN); cite operative statutory act.");
            }
            else
            {
                operativeBasisCount++;
            }

            var adverseStatus = IsAdverseEffectivenessStatus(basis.EffectivenessStatus);
            var hasSeverity = !string.IsNullOrWhiteSpace(basis.DriftSeverity);

            if (basis.DriftAlert || hasSeverity || basis.IsPartiallyRepealed || adverseStatus)
            {
                var resolvedSeverity = hasSeverity
                    ? basis.DriftSeverity!.Trim().ToLowerInvariant()
                    : (basis.IsPartiallyRepealed
                        ? ProcedureDriftSeverity.PartiallyRepealed
                        : (adverseStatus ? basis.EffectivenessStatus!.Trim().ToLowerInvariant() : ProcedureDriftSeverity.Amended));
                driftAlerts.Add(new ProcedureDriftAlertItem(
                    DocNumber: basis.DocNumber,
                    DocUri: basis.DocUri,
                    Title: basis.Title,
                    EffectivenessStatus: basis.EffectivenessStatus,
                    DriftSeverity: resolvedSeverity,
                    DriftMessage: basis.DriftMessage,
                    IsPartiallyRepealed: basis.IsPartiallyRepealed));
            }
        }

        if (detail.LegalBasisCount > detail.LinkedLegalBasisCount)
        {
            unlinkedCount = Math.Max(unlinkedCount, detail.LegalBasisCount - detail.LinkedLegalBasisCount);
        }

        if (detail.LegalBasisCount > evaluatedBasisCount)
        {
            unlinkedCount = Math.Max(unlinkedCount, detail.LegalBasisCount - evaluatedBasisCount);
        }

        var noLegalBasesEvaluated = evaluatedBasisCount == 0;
        var consolidatedOnly = evaluatedBasisCount > 0 && operativeBasisCount == 0;
        var hasDriftAlert = detail.HasDriftAlert || driftAlerts.Count > 0;
        if (hasDriftAlert)
        {
            warnings.Add(
                $"TTHC legal-basis drift detected ({driftAlerts.Count} flagged basis item(s)); fail-closed hold requires legal review before filing.");
        }

        if (noLegalBasesEvaluated)
        {
            warnings.Add("Procedure returned zero verifiable legal_bases entries; fail-closed hold requires manual legal verification.");
        }

        if (consolidatedOnly)
        {
            warnings.Add("Procedure legal_bases contain only consolidated VBHN references without an operative statutory act; fail-closed hold required.");
        }

        if (unlinkedCount > 0)
        {
            warnings.Add(
                $"Procedure has {unlinkedCount} unlinked/unverified legal basis document(s); fail-closed human review required.");
        }

        var humanReviewRequired = hasDriftAlert || !sourceUrlVerified || noLegalBasesEvaluated || consolidatedOnly || unlinkedCount > 0;
        var allowed = !humanReviewRequired;

        string decision;
        string? errorCode;
        if (hasDriftAlert)
        {
            decision = "HOLD_DRIFT_DETECTED";
            errorCode = "TTHC_LEGAL_BASIS_DRIFT";
        }
        else if (!sourceUrlVerified)
        {
            decision = "HOLD_UNVERIFIED_SOURCE";
            errorCode = "UNVERIFIED_DVCQG_SOURCE_URL";
        }
        else if (noLegalBasesEvaluated)
        {
            decision = "HOLD_NO_LEGAL_BASIS";
            errorCode = "NO_VERIFIED_TTHC_LEGAL_BASIS";
        }
        else if (consolidatedOnly)
        {
            decision = "HOLD_CONSOLIDATED_BASIS_ONLY";
            errorCode = "TTHC_CONSOLIDATED_VBHN_ONLY";
        }
        else if (unlinkedCount > 0)
        {
            decision = "HOLD_UNLINKED_LEGAL_BASIS";
            errorCode = "UNLINKED_TTHC_LEGAL_BASIS";
        }
        else
        {
            decision = "ALLOW_WITH_PORTAL_VERIFICATION";
            errorCode = null;
        }

        return new ProcedureDriftAuditDecision(
            Allowed: allowed,
            Decision: decision,
            ProcedureCode: procedureCode,
            SourceUrl: safeSourceUrl,
            SourceUrlVerified: sourceUrlVerified,
            HasDriftAlert: hasDriftAlert,
            HumanReviewRequired: humanReviewRequired,
            UnlinkedLegalBasisCount: unlinkedCount,
            DriftAlerts: driftAlerts.AsReadOnly(),
            Warnings: warnings.AsReadOnly(),
            ErrorCode: errorCode);
    }
}
