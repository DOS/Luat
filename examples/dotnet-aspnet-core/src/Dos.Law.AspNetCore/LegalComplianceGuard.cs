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
/// Enterprise legal compliance guard wrapping <see cref="DosLawClient"/> with fail-closed
/// citation/VBHN auditing, e-invoice vendor risk payment holds (<c>EXECUTION_GATE_BLOCKED</c>),
/// and <c>impact_basis</c> regulatory impact auditing.
/// </summary>
public sealed class LegalComplianceGuard
{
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
}
