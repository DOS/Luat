package ai.dos.law.examples.springboot;

import ai.dos.law.CanonicalUri;
import ai.dos.law.DosLawClient;
import ai.dos.law.DosLawException;
import ai.dos.law.LawConstants;
import ai.dos.law.TaxCode;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * Fail-closed enterprise legal compliance guard backed by {@link DosLawClient} and
 * {@link CanonicalUri#isConsolidatedLegalDocRef(String, String)}.
 *
 * <p>Implements three production compliance gates:
 * <ol>
 *   <li><strong>Citation &amp; VBHN Audit</strong>: verifies legal citations via
 *       {@code POST /citations/verify}, fails closed on invalid/unverified citations, and separates
 *       consolidated texts ({@code VBHN} — Văn bản hợp nhất) from operative amending acts.</li>
 *   <li><strong>E-Invoice Vendor Risk Gate</strong>: checks taxpayer risk via
 *       {@code POST /risk/invoice-check} and places a fail-closed payment {@code HOLD} on
 *       {@code EXECUTION_GATE_BLOCKED}, high/critical risk, or upstream errors.</li>
 *   <li><strong>Regulatory Impact Basis Check</strong>: evaluates {@code POST /compliance/impact}
 *       and emits a fail-closed manual legal review warning when {@code impact_basis} is
 *       {@code unmapped_text_change} or missing/unrecognized.</li>
 * </ol>
 */
public final class LegalComplianceGuard {

    private final DosLawClient client;

    public LegalComplianceGuard(DosLawClient client) {
        this.client = Objects.requireNonNull(client, "client must not be null");
    }

    // -------------------------------------------------------------------------
    // 1. Citation & VBHN Audit
    // -------------------------------------------------------------------------

    /**
     * Structured result of a fail-closed legal citation and VBHN separation audit.
     */
    public record CitationAuditResult(
        boolean allowed,
        String verdict,
        boolean hasConsolidatedVbhnSource,
        List<String> operativeSources,
        List<String> consolidatedVbhnSources,
        List<String> warnings,
        String errorCode,
        Map<String, Object> rawResponse
    ) {
        public Map<String, Object> toResponseMap() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("allowed", allowed);
            out.put("verdict", verdict);
            out.put("has_consolidated_vbhn_source", hasConsolidatedVbhnSource);
            out.put("operative_sources", operativeSources);
            out.put("consolidated_vbhn_sources", consolidatedVbhnSources);
            out.put("warnings", warnings);
            if (errorCode != null) {
                out.put("error_code", errorCode);
            }
            return out;
        }
    }

    /**
     * Audits a Vietnamese legal citation via {@code POST /citations/verify}, failing closed on
     * unverified/contradicted/expired citations and separating VBHN consolidated texts from
     * operative amending acts.
     */
    public CitationAuditResult auditCitation(String citationText, String claimText, String asOfDate) {
        if (citationText == null || citationText.isBlank()) {
            return new CitationAuditResult(
                false,
                "invalid_request",
                false,
                List.of(),
                List.of(),
                List.of("Citation text must not be blank."),
                "INVALID_CITATION_INPUT",
                Map.of()
            );
        }

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("citation", citationText.trim());
        if (claimText != null && !claimText.isBlank()) {
            body.put("claim", claimText.trim());
        }
        if (asOfDate != null && !asOfDate.isBlank()) {
            body.put("as_of_date", asOfDate.trim());
        }
        return auditCitation(body);
    }

    /**
     * Audits a citation request map via {@code POST /citations/verify}.
     */
    public CitationAuditResult auditCitation(Map<String, Object> request) {
        if (request == null || request.isEmpty()) {
            return new CitationAuditResult(
                false,
                "invalid_request",
                false,
                List.of(),
                List.of(),
                List.of("Citation verification request must not be empty."),
                "INVALID_CITATION_INPUT",
                Map.of()
            );
        }

        Map<String, Object> response;
        try {
            response = client.verifyCitation(request);
        } catch (DosLawException ex) {
            return new CitationAuditResult(
                false,
                "error_fail_closed",
                false,
                List.of(),
                List.of(),
                List.of("Citation verification failed closed: " + ex.getMessage()),
                ex.getCode(),
                Map.of()
            );
        } catch (IllegalArgumentException ex) {
            return new CitationAuditResult(
                false,
                "invalid_request",
                false,
                List.of(),
                List.of(),
                List.of("Invalid citation verification request: " + ex.getMessage()),
                LawConstants.ERR_INVALID_URI,
                Map.of()
            );
        }

        String rawVerdict = firstNonBlankString(
            asString(response.get("verdict")),
            asString(response.get("status"))
        );
        String verdict = rawVerdict != null ? rawVerdict.trim().toLowerCase(Locale.ROOT) : "unverified";
        Boolean verifiedFlag = response.get("verified") instanceof Boolean b ? b : null;

        // Fail-closed: only explicit "supported" / "verified" (and not explicitly verified=false) passes.
        boolean citationValid = ("supported".equals(verdict) || "verified".equals(verdict))
            && !Boolean.FALSE.equals(verifiedFlag);

        Set<String> operativeSources = new LinkedHashSet<>();
        Set<String> consolidatedSources = new LinkedHashSet<>();
        List<String> warnings = new ArrayList<>();

        if (citationValid) {
            collectSourceReference(
                asString(response.get("doc_uri")),
                asString(response.get("node_uri")),
                asString(response.get("doc_number")),
                operativeSources,
                consolidatedSources
            );
            collectSourceList(response.get("sources"), operativeSources, consolidatedSources);
            collectSourceList(response.get("citations"), operativeSources, consolidatedSources);
            collectSourceList(response.get("evidence"), operativeSources, consolidatedSources);

            // Only fall back to caller-supplied canonical URIs when the verified response returned no sources.
            if (operativeSources.isEmpty() && consolidatedSources.isEmpty()) {
                collectSourceReference(
                    asString(request.get("doc_uri")),
                    asString(request.get("node_uri")),
                    null,
                    operativeSources,
                    consolidatedSources
                );
            }
        }

        boolean hasVbhn = !consolidatedSources.isEmpty();
        if (!citationValid) {
            warnings.add(
                "Citation failed verification (verdict='" + verdict + "'); blocked by fail-closed policy."
            );
        }
        if (hasVbhn && operativeSources.isEmpty()) {
            warnings.add(
                "Consolidated text (VBHN) detected without an operative amending act; cite the "
                    + "underlying operative law or decree for binding legal filings."
            );
        } else if (hasVbhn) {
            warnings.add(
                "Consolidated text (VBHN) references were separated from operative amending acts."
            );
        }

        return new CitationAuditResult(
            citationValid,
            verdict,
            hasVbhn,
            List.copyOf(operativeSources),
            List.copyOf(consolidatedSources),
            List.copyOf(warnings),
            citationValid ? null : "CITATION_VERIFICATION_FAILED",
            Collections.unmodifiableMap(new LinkedHashMap<>(response))
        );
    }

    // -------------------------------------------------------------------------
    // 2. E-Invoice Vendor Risk Gate
    // -------------------------------------------------------------------------

    /**
     * Structured payment gate decision for e-invoice vendor risk checks.
     */
    public record InvoiceRiskDecision(
        boolean allowed,
        String decision,
        String riskLevel,
        String errorCode,
        String reason,
        Map<String, Object> rawResponse
    ) {
        public Map<String, Object> toResponseMap() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("allowed", allowed);
            out.put("decision", decision);
            out.put("risk_level", riskLevel);
            if (errorCode != null) {
                out.put("error_code", errorCode);
            }
            if (reason != null) {
                out.put("reason", reason);
            }
            return out;
        }
    }

    /**
     * Evaluates point-in-time e-invoice vendor risk via {@code POST /risk/invoice-check}.
     *
     * <p>Fail-closed policy: returns {@code HOLD} ({@code allowed=false}) on
     * {@link LawConstants#ERR_EXECUTION_GATE_BLOCKED}, {@code high}/{@code critical} risk levels,
     * missing/unrecognized risk classifications, invalid tax codes, or any upstream error.
     */
    public InvoiceRiskDecision evaluateInvoiceVendorRisk(
        String taxCode,
        String invoiceDate,
        Map<String, Object> extraFields
    ) {
        if (!TaxCode.isValid(taxCode)) {
            return new InvoiceRiskDecision(
                false,
                "HOLD",
                "unknown",
                "INVALID_TAX_CODE",
                "Invalid Vietnamese tax code format; payment held fail-closed.",
                Map.of()
            );
        }
        if (invoiceDate == null || invoiceDate.isBlank()) {
            return new InvoiceRiskDecision(
                false,
                "HOLD",
                "unknown",
                LawConstants.ERR_INVALID_DATE_RANGE,
                "invoice_date (YYYY-MM-DD) is required; payment held fail-closed.",
                Map.of()
            );
        }

        Map<String, Object> body = new LinkedHashMap<>();
        if (extraFields != null) {
            body.putAll(extraFields);
        }
        body.put("tax_code", taxCode);
        body.put("invoice_date", invoiceDate.trim());

        Map<String, Object> response;
        try {
            response = client.checkInvoiceVendorRisk(body);
        } catch (DosLawException ex) {
            if (LawConstants.ERR_EXECUTION_GATE_BLOCKED.equals(ex.getCode())) {
                return new InvoiceRiskDecision(
                    false,
                    "HOLD",
                    "critical",
                    LawConstants.ERR_EXECUTION_GATE_BLOCKED,
                    "Payment blocked by DOS execution gate: " + ex.getMessage(),
                    Map.of()
                );
            }
            return new InvoiceRiskDecision(
                false,
                "HOLD",
                "unknown",
                ex.getCode(),
                "Upstream vendor risk check failed; payment held fail-closed: " + ex.getMessage(),
                Map.of()
            );
        } catch (IllegalArgumentException ex) {
            return new InvoiceRiskDecision(
                false,
                "HOLD",
                "unknown",
                "INVALID_REQUEST",
                "Invalid vendor risk request: " + ex.getMessage(),
                Map.of()
            );
        }

        String executionGate = asString(response.get("execution_gate"));
        String responseCode = asString(response.get("code"));
        boolean blockedFlag = Boolean.TRUE.equals(response.get("blocked"))
            || Boolean.TRUE.equals(response.get("payment_hold"))
            || LawConstants.ERR_EXECUTION_GATE_BLOCKED.equalsIgnoreCase(responseCode)
            || "blocked".equalsIgnoreCase(executionGate)
            || "hold".equalsIgnoreCase(executionGate);

        String rawRiskLevel = firstNonBlankString(
            asString(response.get("risk_level")),
            asString(response.get("severity")),
            asString(response.get("overall_risk"))
        );
        String riskLevel = rawRiskLevel != null ? rawRiskLevel.trim().toLowerCase(Locale.ROOT) : "unknown";
        Map<String, Object> immutableResp = Collections.unmodifiableMap(new LinkedHashMap<>(response));

        if (blockedFlag) {
            return new InvoiceRiskDecision(
                false,
                "HOLD",
                "unknown".equals(riskLevel) ? "critical" : riskLevel,
                LawConstants.ERR_EXECUTION_GATE_BLOCKED,
                "Vendor failed execution gate; automatic payment hold enforced.",
                immutableResp
            );
        }

        return switch (riskLevel) {
            case "low", "none", "clean" -> new InvoiceRiskDecision(
                true,
                "ALLOW",
                riskLevel,
                null,
                "Vendor risk is within low/clean threshold for invoice date " + invoiceDate.trim() + ".",
                immutableResp
            );
            case "medium", "moderate" -> new InvoiceRiskDecision(
                false,
                "REVIEW",
                riskLevel,
                "VENDOR_RISK_MEDIUM",
                "Medium vendor risk detected; manual finance approval required before disbursement.",
                immutableResp
            );
            case "high", "critical" -> new InvoiceRiskDecision(
                false,
                "HOLD",
                riskLevel,
                "VENDOR_RISK_" + riskLevel.toUpperCase(Locale.ROOT),
                "High/critical vendor risk detected; automatic payment hold enforced fail-closed.",
                immutableResp
            );
            default -> new InvoiceRiskDecision(
                false,
                "HOLD",
                riskLevel,
                "UNRECOGNIZED_RISK_LEVEL",
                "Missing or unrecognized risk_level '" + riskLevel + "'; payment held fail-closed.",
                immutableResp
            );
        };
    }

    // -------------------------------------------------------------------------
    // 3. Regulatory Impact Basis Check
    // -------------------------------------------------------------------------

    /**
     * Structured result of a fail-closed regulatory impact basis check.
     */
    public record RegulatoryImpactResult(
        boolean requiresManualLegalReview,
        String status,
        String impactBasis,
        List<String> warnings,
        String errorCode,
        Map<String, Object> rawResponse
    ) {
        public Map<String, Object> toResponseMap() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("requires_manual_legal_review", requiresManualLegalReview);
            out.put("status", status);
            if (impactBasis != null) {
                out.put("impact_basis", impactBasis);
            }
            out.put("warnings", warnings);
            if (errorCode != null) {
                out.put("error_code", errorCode);
            }
            return out;
        }
    }

    /**
     * Evaluates regulatory impact via {@code POST /compliance/impact} and enforces fail-closed
     * manual legal review warnings whenever {@code impact_basis} is {@code unmapped_text_change},
     * missing, or unrecognized.
     */
    public RegulatoryImpactResult evaluateRegulatoryImpact(Map<String, Object> request) {
        if (request == null || request.isEmpty()) {
            return new RegulatoryImpactResult(
                true,
                "MANUAL_REVIEW_REQUIRED",
                null,
                List.of("Regulatory impact request must not be empty; defaulting to manual legal review."),
                "INVALID_IMPACT_REQUEST",
                Map.of()
            );
        }

        Map<String, Object> response;
        try {
            response = client.assessRegulatoryImpact(request);
        } catch (DosLawException ex) {
            return new RegulatoryImpactResult(
                true,
                "ERROR_FAIL_CLOSED",
                null,
                List.of("Regulatory impact check failed closed: " + ex.getMessage()),
                ex.getCode(),
                Map.of()
            );
        } catch (IllegalArgumentException ex) {
            return new RegulatoryImpactResult(
                true,
                "MANUAL_REVIEW_REQUIRED",
                null,
                List.of("Invalid regulatory impact request: " + ex.getMessage()),
                LawConstants.ERR_INVALID_URI,
                Map.of()
            );
        }

        String rawBasis = asString(response.get("impact_basis"));
        String basis = rawBasis != null ? rawBasis.trim().toLowerCase(Locale.ROOT) : "";
        Map<String, Object> immutableResp = Collections.unmodifiableMap(new LinkedHashMap<>(response));

        if (basis.isEmpty()) {
            return new RegulatoryImpactResult(
                true,
                "MANUAL_REVIEW_REQUIRED",
                null,
                List.of(
                    "Response omitted required impact_basis field; fail-closed warning raised for "
                        + "manual legal review."
                ),
                "MISSING_IMPACT_BASIS",
                immutableResp
            );
        }

        if ("unmapped_text_change".equals(basis)) {
            return new RegulatoryImpactResult(
                true,
                "MANUAL_REVIEW_REQUIRED",
                basis,
                List.of(
                    "Regulatory text changed without mapped compliance obligations "
                        + "(impact_basis='unmapped_text_change'); manual legal review is required."
                ),
                "UNMAPPED_TEXT_CHANGE",
                immutableResp
            );
        }

        if (!LawConstants.REGULATORY_IMPACT_BASIS_SET.contains(basis)) {
            return new RegulatoryImpactResult(
                true,
                "MANUAL_REVIEW_REQUIRED",
                basis,
                List.of(
                    "Unrecognized impact_basis '" + basis + "'; fail-closed warning raised for "
                        + "manual legal review."
                ),
                "UNRECOGNIZED_IMPACT_BASIS",
                immutableResp
            );
        }

        if ("mapped_obligations".equals(basis)) {
            return new RegulatoryImpactResult(
                false,
                "MAPPED",
                basis,
                List.of(),
                null,
                immutableResp
            );
        }

        // "no_change"
        return new RegulatoryImpactResult(
            false,
            "NO_CHANGE",
            basis,
            List.of(),
            null,
            immutableResp
        );
    }

    // -------------------------------------------------------------------------
    // 4. HS Code / FTA Tariff Lookup Guard
    // -------------------------------------------------------------------------

    private static boolean isAdverseEffectivenessStatus(String status) {
        if (status == null || status.isBlank()) {
            return false;
        }
        return !"effective".equalsIgnoreCase(status.trim());
    }

    /**
     * Structured result of a fail-closed HS code &amp; FTA tariff detail guard check.
     */
    public record HsTariffLookupResult(
        boolean allowed,
        String normalizedHsCode,
        String regime,
        boolean isFtaRegime,
        boolean ftaCoVerificationRequired,
        String coForm,
        String sourceUrl,
        boolean sourceUrlVerified,
        List<String> warnings,
        String errorCode,
        Map<String, Object> rawResponse
    ) {
        public Map<String, Object> toResponseMap() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("allowed", allowed);
            if (normalizedHsCode != null) {
                out.put("normalized_hs_code", normalizedHsCode);
            }
            if (regime != null) {
                out.put("regime", regime);
            }
            out.put("is_fta_regime", isFtaRegime);
            out.put("fta_co_verification_required", ftaCoVerificationRequired);
            if (coForm != null) {
                out.put("co_form", coForm);
            }
            if (sourceUrl != null) {
                out.put("source_url", sourceUrl);
            }
            out.put("source_url_verified", sourceUrlVerified);
            out.put("warnings", warnings);
            if (errorCode != null) {
                out.put("error_code", errorCode);
            }
            return out;
        }
    }

    /**
     * Structured result of a fail-closed HS code search guard check ({@code GET /hs-codes}).
     */
    public record HsCodeSearchResult(
        boolean allowed,
        List<Map<String, Object>> items,
        int total,
        int unverifiedSourceUrlCount,
        List<String> warnings,
        String errorCode,
        Map<String, Object> rawResponse
    ) {
        public Map<String, Object> toResponseMap() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("allowed", allowed);
            out.put("items", items);
            out.put("total", total);
            out.put("unverified_source_url_count", unverifiedSourceUrlCount);
            out.put("warnings", warnings);
            if (errorCode != null) {
                out.put("error_code", errorCode);
            }
            return out;
        }
    }

    /**
     * Searches Vietnam HS nomenclature codes via {@code GET /hs-codes} with pre-HTTP regime,
     * chapter, and level validation and strict {@code https://} source URL sanitization.
     */
    public HsCodeSearchResult searchHsCodes(Map<String, Object> query) {
        Map<String, Object> params = query != null ? new LinkedHashMap<>(query) : Map.of();

        Object rawChapter = params.get("chapter");
        if (rawChapter != null && !(rawChapter instanceof String ch && CanonicalUri.isValidHsChapter(ch))) {
            return new HsCodeSearchResult(
                false,
                List.of(),
                0,
                0,
                List.of("Invalid HS chapter filter; must be 2 ASCII digits (e.g. '85')."),
                "INVALID_HS_CHAPTER",
                Map.of()
            );
        }

        Object rawRegime = params.get("regime");
        if (rawRegime != null) {
            String normalizedRegime = normalizeHsRegime(asString(rawRegime));
            if (normalizedRegime == null) {
                return new HsCodeSearchResult(
                    false,
                    List.of(),
                    0,
                    0,
                    List.of("Invalid HS tariff/FTA regime filter; blocked pre-HTTP."),
                    "INVALID_HS_REGIME",
                    Map.of()
                );
            }
            params.put("regime", normalizedRegime);
        }

        Map<String, Object> response;
        try {
            response = client.searchHsCodes(params);
        } catch (DosLawException ex) {
            return new HsCodeSearchResult(
                false,
                List.of(),
                0,
                0,
                List.of("HS code search failed closed: " + ex.getMessage()),
                ex.getCode(),
                Map.of()
            );
        } catch (IllegalArgumentException ex) {
            return new HsCodeSearchResult(
                false,
                List.of(),
                0,
                0,
                List.of("Invalid HS code search parameters: " + ex.getMessage()),
                "INVALID_HS_SEARCH_PARAMS",
                Map.of()
            );
        }

        List<Map<String, Object>> sanitizedItems = new ArrayList<>();
        List<String> warnings = new ArrayList<>();
        int unverifiedCount = 0;

        if (response.get("items") instanceof List<?> rawItems) {
            for (Object entry : rawItems) {
                if (!(entry instanceof Map<?, ?> rawMap)) {
                    continue;
                }
                Map<String, Object> item = copyStringKeyMap(rawMap);
                String rawUrl = asString(item.get("source_url"));
                boolean safeUrl = rawUrl != null && CanonicalUri.isSafeHsSourceUrl(rawUrl);
                if (rawUrl != null && !rawUrl.isBlank() && !safeUrl) {
                    item.put("source_url", null);
                    unverifiedCount++;
                    warnings.add("Stripped unsafe HS source_url from search item " + asString(item.get("code")) + ".");
                }
                item.put("source_url_verified", safeUrl);
                sanitizedItems.add(Collections.unmodifiableMap(item));
            }
        }

        int total = response.get("total") instanceof Number n ? n.intValue() : sanitizedItems.size();
        return new HsCodeSearchResult(
            true,
            List.copyOf(sanitizedItems),
            total,
            unverifiedCount,
            List.copyOf(warnings),
            null,
            Collections.unmodifiableMap(new LinkedHashMap<>(response))
        );
    }

    /**
     * Looks up a Vietnam HS code &amp; FTA tariff schedule via {@code GET /hs-codes/{code}}
     * with pre-HTTP HS code normalization (2/4/6/8 ASCII digits), canonical FTA regime validation,
     * C/O verification detection, VBHN check, and strict {@code https://} source URL allowlist.
     */
    public HsTariffLookupResult auditHsTariff(String hsCode, String regime, String asOf) {
        String normalizedCode = CanonicalUri.normalizeHsCodeInput(hsCode);
        if (normalizedCode == null) {
            return new HsTariffLookupResult(
                false,
                null,
                null,
                false,
                false,
                null,
                null,
                false,
                List.of("Invalid HS code input; expected 2, 4, 6, or 8 ASCII digits (dots/spaces optional). Blocked pre-HTTP."),
                "INVALID_HS_CODE",
                Map.of()
            );
        }

        String normalizedRegime = null;
        if (regime != null && !regime.isBlank()) {
            normalizedRegime = normalizeHsRegime(regime);
            if (normalizedRegime == null) {
                return new HsTariffLookupResult(
                    false,
                    normalizedCode,
                    null,
                    false,
                    false,
                    null,
                    null,
                    false,
                    List.of("Unrecognized HS tariff/FTA regime '" + regime.trim() + "'; blocked pre-HTTP."),
                    "INVALID_HS_REGIME",
                    Map.of()
                );
            }
        }

        Map<String, Object> response;
        try {
            response = client.getHsCodeDetail(normalizedCode, normalizedRegime, asOf);
        } catch (DosLawException ex) {
            return new HsTariffLookupResult(
                false,
                normalizedCode,
                normalizedRegime,
                normalizedRegime != null && CanonicalUri.isHsFtaRegime(normalizedRegime),
                false,
                null,
                null,
                false,
                List.of("HS tariff lookup failed closed: " + ex.getMessage()),
                ex.getCode(),
                Map.of()
            );
        } catch (IllegalArgumentException ex) {
            return new HsTariffLookupResult(
                false,
                normalizedCode,
                normalizedRegime,
                normalizedRegime != null && CanonicalUri.isHsFtaRegime(normalizedRegime),
                false,
                null,
                null,
                false,
                List.of("Invalid HS tariff lookup parameters: " + ex.getMessage()),
                "INVALID_HS_REQUEST",
                Map.of()
            );
        }

        List<String> warnings = new ArrayList<>();
        String effectiveRegime = firstNonBlankString(
            normalizedRegime,
            asString(response.get("best_fta_regime"))
        );
        boolean isFta = effectiveRegime != null && CanonicalUri.isHsFtaRegime(effectiveRegime);
        boolean requestedRegimeMatched = normalizedRegime == null;
        int rateCount = 0;
        String coForm = null;
        if (response.get("rates") instanceof List<?> rates) {
            for (Object r : rates) {
                if (r instanceof Map<?, ?> rateMap) {
                    rateCount++;
                    String rateRegime = asString(rateMap.get("regime"));
                    if (normalizedRegime != null && rateRegime != null
                        && normalizedRegime.equalsIgnoreCase(rateRegime.trim())) {
                        requestedRegimeMatched = true;
                    }
                    if (isFta && coForm == null) {
                        String rateCo = asString(rateMap.get("co_form"));
                        if (rateCo != null && !rateCo.isBlank()
                            && rateRegime != null && effectiveRegime.equalsIgnoreCase(rateRegime.trim())) {
                            coForm = rateCo.trim();
                        }
                    }
                }
            }
        }
        if (isFta && coForm == null) {
            String bestFtaRegime = asString(response.get("best_fta_regime"));
            String bestFtaCo = asString(response.get("best_fta_co_form"));
            if (bestFtaCo != null && !bestFtaCo.isBlank()
                && bestFtaRegime != null && effectiveRegime.equalsIgnoreCase(bestFtaRegime.trim())) {
                coForm = bestFtaCo.trim();
            }
        }

        if (!requestedRegimeMatched) {
            warnings.add(
                "No statutory tariff rate row found for requested regime '" + normalizedRegime
                    + "'; fail-closed hold requires direct verification with Vietnam Customs."
            );
        } else if (rateCount == 0) {
            warnings.add(
                "HS tariff response returned zero tariff rate rows; fail-closed hold requires direct verification with Vietnam Customs."
            );
        }

        boolean coRequired = isFta;
        if (coRequired) {
            warnings.add(
                "Preferential FTA regime '" + effectiveRegime + "' requires valid Certificate of Origin"
                    + (coForm != null ? " (" + coForm + ")" : "") + " verification before customs declaration."
            );
        }

        String rawSourceUrl = asString(response.get("source_url"));
        boolean sourceUrlVerified = rawSourceUrl != null && CanonicalUri.isSafeHsSourceUrl(rawSourceUrl);
        String safeSourceUrl = sourceUrlVerified ? rawSourceUrl : null;
        if (rawSourceUrl == null || rawSourceUrl.isBlank()) {
            warnings.add("HS tariff response omitted source_url; verify directly with Vietnam Customs.");
        } else if (!sourceUrlVerified) {
            warnings.add("Blocked unsafe or non-HTTPS HS tariff source_url; verify directly with Vietnam Customs.");
        }

        String sourceDocUri = asString(response.get("source_doc_uri"));
        if (sourceDocUri != null && CanonicalUri.isConsolidatedLegalDocRef(sourceDocUri, null)) {
            warnings.add("HS source_doc_uri references a consolidated text (VBHN); verify operative tariff decree.");
        }

        boolean sourceUrlOk = sourceUrlVerified || (rawSourceUrl == null || rawSourceUrl.isBlank());
        boolean allowed = sourceUrlOk && requestedRegimeMatched && rateCount > 0;
        String errorCode = !sourceUrlOk
            ? "UNSAFE_HS_SOURCE_URL"
            : (!requestedRegimeMatched
                ? "HS_REGIME_RATE_NOT_FOUND"
                : (rateCount == 0 ? "HS_RATES_NOT_FOUND" : null));

        return new HsTariffLookupResult(
            allowed,
            normalizedCode,
            effectiveRegime,
            isFta,
            coRequired,
            coForm,
            safeSourceUrl,
            sourceUrlVerified,
            List.copyOf(warnings),
            errorCode,
            Collections.unmodifiableMap(new LinkedHashMap<>(response))
        );
    }

    // -------------------------------------------------------------------------
    // 5. Administrative Procedures (TTHC) Legal-Basis Drift Guard
    // -------------------------------------------------------------------------

    /**
     * Structured legal-basis drift alert extracted from a TTHC procedure detail payload.
     */
    public record ProcedureDriftAlert(
        String docNumber,
        String docUri,
        String title,
        String effectivenessStatus,
        String driftSeverity,
        String driftMessage,
        boolean isPartiallyRepealed
    ) {
        public Map<String, Object> toMap() {
            Map<String, Object> out = new LinkedHashMap<>();
            if (docNumber != null) {
                out.put("doc_number", docNumber);
            }
            if (docUri != null) {
                out.put("doc_uri", docUri);
            }
            if (title != null) {
                out.put("title", title);
            }
            if (effectivenessStatus != null) {
                out.put("effectiveness_status", effectivenessStatus);
            }
            if (driftSeverity != null) {
                out.put("drift_severity", driftSeverity);
            }
            if (driftMessage != null) {
                out.put("drift_message", driftMessage);
            }
            out.put("is_partially_repealed", isPartiallyRepealed);
            return out;
        }
    }

    /**
     * Structured result of a fail-closed TTHC procedure search ({@code GET /procedures}).
     */
    public record ProcedureSearchResult(
        boolean allowed,
        List<Map<String, Object>> items,
        boolean hasAnyDriftAlert,
        int unverifiedSourceUrlCount,
        List<String> warnings,
        String errorCode,
        Map<String, Object> rawResponse
    ) {
        public Map<String, Object> toResponseMap() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("allowed", allowed);
            out.put("items", items);
            out.put("has_any_drift_alert", hasAnyDriftAlert);
            out.put("unverified_source_url_count", unverifiedSourceUrlCount);
            out.put("warnings", warnings);
            if (errorCode != null) {
                out.put("error_code", errorCode);
            }
            return out;
        }
    }

    /**
     * Structured result of a fail-closed TTHC legal-basis drift audit
     * ({@code GET /procedures/{codeOrSlug}}).
     */
    public record ProcedureDriftAuditResult(
        boolean allowed,
        String decision,
        String procedureCode,
        String sourceUrl,
        boolean sourceUrlVerified,
        boolean hasDriftAlert,
        boolean humanReviewRequired,
        int unlinkedLegalBasisCount,
        List<ProcedureDriftAlert> driftAlerts,
        List<String> warnings,
        String errorCode,
        Map<String, Object> rawResponse
    ) {
        public Map<String, Object> toResponseMap() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("allowed", allowed);
            out.put("decision", decision);
            if (procedureCode != null) {
                out.put("procedure_code", procedureCode);
            }
            if (sourceUrl != null) {
                out.put("source_url", sourceUrl);
            }
            out.put("source_url_verified", sourceUrlVerified);
            out.put("has_drift_alert", hasDriftAlert);
            out.put("human_review_required", humanReviewRequired);
            out.put("unlinked_legal_basis_count", unlinkedLegalBasisCount);
            List<Map<String, Object>> alertMaps = new ArrayList<>(driftAlerts.size());
            for (ProcedureDriftAlert alert : driftAlerts) {
                alertMaps.add(alert.toMap());
            }
            out.put("drift_alerts", alertMaps);
            out.put("warnings", warnings);
            if (errorCode != null) {
                out.put("error_code", errorCode);
            }
            return out;
        }
    }

    /**
     * Searches Vietnamese Administrative Procedures (TTHC) via {@code GET /procedures}
     * with pre-HTTP level validation and strict {@code https://dichvucong.gov.vn/} URL allowlist.
     */
    public ProcedureSearchResult searchProcedures(Map<String, Object> query) {
        Map<String, Object> params = query != null ? new LinkedHashMap<>(query) : Map.of();

        Object rawLevel = params.get("level");
        if (rawLevel != null) {
            String lvl = asString(rawLevel);
            if (lvl == null || !LawConstants.PROCEDURE_LEVEL_SET.contains(lvl.strip().toLowerCase(Locale.ROOT))) {
                return new ProcedureSearchResult(
                    false,
                    List.of(),
                    false,
                    0,
                    List.of("Invalid TTHC procedure level; expected ministry, province, or ward. Blocked pre-HTTP."),
                    "INVALID_PROCEDURE_LEVEL",
                    Map.of()
                );
            }
            params.put("level", lvl.strip().toLowerCase(Locale.ROOT));
        }

        Map<String, Object> response;
        try {
            response = client.searchProcedures(params);
        } catch (DosLawException ex) {
            return new ProcedureSearchResult(
                false,
                List.of(),
                false,
                0,
                List.of("TTHC procedure search failed closed: " + ex.getMessage()),
                ex.getCode(),
                Map.of()
            );
        } catch (IllegalArgumentException ex) {
            return new ProcedureSearchResult(
                false,
                List.of(),
                false,
                0,
                List.of("Invalid TTHC procedure search parameters: " + ex.getMessage()),
                "INVALID_PROCEDURE_SEARCH_PARAMS",
                Map.of()
            );
        }

        List<Map<String, Object>> sanitizedItems = new ArrayList<>();
        List<String> warnings = new ArrayList<>();
        boolean hasAnyDrift = false;
        int unverifiedCount = 0;

        if (response.get("items") instanceof List<?> rawItems) {
            for (Object entry : rawItems) {
                if (!(entry instanceof Map<?, ?> rawMap)) {
                    continue;
                }
                Map<String, Object> item = copyStringKeyMap(rawMap);
                String rawUrl = asString(item.get("source_url"));
                boolean safeUrl = rawUrl != null && CanonicalUri.isValidDvcqgSourceUrl(rawUrl);
                if (!safeUrl) {
                    item.put("source_url", null);
                    unverifiedCount++;
                    warnings.add(
                        "Blocked non-DVCQG source_url (must match " + LawConstants.DVCQG_SOURCE_URL_PREFIX
                            + ") for procedure " + asString(item.get("procedure_code")) + "."
                    );
                }
                item.put("source_url_verified", safeUrl);
                if (Boolean.TRUE.equals(item.get("has_drift_alert"))) {
                    hasAnyDrift = true;
                }
                sanitizedItems.add(Collections.unmodifiableMap(item));
            }
        }

        return new ProcedureSearchResult(
            true,
            List.copyOf(sanitizedItems),
            hasAnyDrift,
            unverifiedCount,
            List.copyOf(warnings),
            null,
            Collections.unmodifiableMap(new LinkedHashMap<>(response))
        );
    }

    /**
     * Audits a Vietnamese Administrative Procedure (TTHC) via {@code GET /procedures/{codeOrSlug}}
     * with pre-HTTP {@code ProcedureCodeOrSlug} validation, strict {@code https://dichvucong.gov.vn/}
     * URL allowlist, and fail-closed legal-basis drift &amp; unlinked-basis handling.
     */
    public ProcedureDriftAuditResult auditProcedureLegalBasisDrift(String codeOrSlug, String asOfDate) {
        if (!CanonicalUri.isValidProcedureCodeOrSlug(codeOrSlug)) {
            return new ProcedureDriftAuditResult(
                false,
                "HOLD_INVALID_INPUT",
                null,
                null,
                false,
                false,
                true,
                0,
                List.of(),
                List.of("Invalid ProcedureCodeOrSlug; must be 1..200 ASCII [A-Za-z0-9._-] without '..'. Blocked pre-HTTP."),
                "INVALID_PROCEDURE_CODE_OR_SLUG",
                Map.of()
            );
        }

        String trimmedCode = codeOrSlug.strip();
        Map<String, Object> response;
        try {
            response = client.getProcedure(trimmedCode, asOfDate);
        } catch (DosLawException ex) {
            return new ProcedureDriftAuditResult(
                false,
                "HOLD_ERROR",
                trimmedCode,
                null,
                false,
                false,
                true,
                0,
                List.of(),
                List.of("TTHC procedure lookup failed closed: " + ex.getMessage()),
                ex.getCode(),
                Map.of()
            );
        } catch (IllegalArgumentException ex) {
            return new ProcedureDriftAuditResult(
                false,
                "HOLD_INVALID_INPUT",
                trimmedCode,
                null,
                false,
                false,
                true,
                0,
                List.of(),
                List.of("Invalid TTHC procedure lookup parameters: " + ex.getMessage()),
                "INVALID_PROCEDURE_REQUEST",
                Map.of()
            );
        }

        List<String> warnings = new ArrayList<>();
        String procedureCode = firstNonBlankString(asString(response.get("procedure_code")), trimmedCode);
        String rawSourceUrl = asString(response.get("source_url"));
        boolean sourceUrlVerified = rawSourceUrl != null && CanonicalUri.isValidDvcqgSourceUrl(rawSourceUrl);
        String safeSourceUrl = sourceUrlVerified ? rawSourceUrl : null;
        if (!sourceUrlVerified) {
            warnings.add(
                "Blocked non-DVCQG source_url; official TTHC source must start with "
                    + LawConstants.DVCQG_SOURCE_URL_PREFIX
            );
        }

        List<ProcedureDriftAlert> driftAlerts = new ArrayList<>();
        int evaluatedBasisCount = 0;
        int operativeBasisCount = 0;
        int unlinkedCount = 0;

        if (response.get("legal_bases") instanceof List<?> rawBases) {
            for (Object entry : rawBases) {
                if (!(entry instanceof Map<?, ?> basis)) {
                    continue;
                }
                evaluatedBasisCount++;
                String docNumber = asString(basis.get("doc_number"));
                String docUri = asString(basis.get("doc_uri"));
                String title = asString(basis.get("title"));
                String effectiveness = asString(basis.get("effectiveness_status"));
                String severity = asString(basis.get("drift_severity"));
                String driftMsg = asString(basis.get("drift_message"));
                boolean driftFlag = Boolean.TRUE.equals(basis.get("drift_alert"));
                boolean partiallyRepealed = Boolean.TRUE.equals(basis.get("is_partially_repealed"));

                if (docUri == null || docUri.isBlank() || effectiveness == null || effectiveness.isBlank()) {
                    unlinkedCount++;
                }

                if (CanonicalUri.isConsolidatedLegalDocRef(docUri, docNumber)) {
                    warnings.add(
                        "TTHC legal basis '" + firstNonBlankString(docNumber, docUri)
                            + "' references consolidated text (VBHN); cite operative statutory act."
                    );
                } else {
                    operativeBasisCount++;
                }

                boolean adverseStatus = isAdverseEffectivenessStatus(effectiveness);
                boolean hasSeverity = severity != null && !severity.isBlank();

                if (driftFlag || hasSeverity || partiallyRepealed || adverseStatus) {
                    String resolvedSeverity = hasSeverity
                        ? severity.trim().toLowerCase(Locale.ROOT)
                        : (partiallyRepealed ? "partially_repealed" : (adverseStatus ? effectiveness.trim().toLowerCase(Locale.ROOT) : "amended"));
                    driftAlerts.add(new ProcedureDriftAlert(
                        docNumber,
                        docUri,
                        title,
                        effectiveness,
                        resolvedSeverity,
                        driftMsg,
                        partiallyRepealed
                    ));
                }
            }
        }

        int declaredCount = response.get("legal_basis_count") instanceof Number n ? n.intValue() : 0;
        int linkedCount = response.get("linked_legal_basis_count") instanceof Number n ? n.intValue() : 0;
        if (declaredCount > linkedCount) {
            unlinkedCount = Math.max(unlinkedCount, declaredCount - linkedCount);
        }
        if (declaredCount > evaluatedBasisCount) {
            unlinkedCount = Math.max(unlinkedCount, declaredCount - evaluatedBasisCount);
        }

        boolean noLegalBasesEvaluated = evaluatedBasisCount == 0;
        boolean consolidatedOnly = evaluatedBasisCount > 0 && operativeBasisCount == 0;
        boolean hasDriftAlert = Boolean.TRUE.equals(response.get("has_drift_alert")) || !driftAlerts.isEmpty();
        if (hasDriftAlert) {
            warnings.add(
                "TTHC legal-basis drift detected (" + driftAlerts.size()
                    + " flagged basis item(s)); fail-closed hold requires legal review before filing."
            );
        }
        if (noLegalBasesEvaluated) {
            warnings.add(
                "Procedure returned zero verifiable legal_bases entries; fail-closed hold requires manual legal verification."
            );
        }
        if (consolidatedOnly) {
            warnings.add(
                "Procedure legal_bases contain only consolidated VBHN references without an operative statutory act; fail-closed hold required."
            );
        }
        if (unlinkedCount > 0) {
            warnings.add(
                "Procedure has " + unlinkedCount
                    + " unlinked/unverified legal basis document(s); fail-closed human review required."
            );
        }

        boolean humanReviewRequired = hasDriftAlert || !sourceUrlVerified || noLegalBasesEvaluated || consolidatedOnly || unlinkedCount > 0;
        boolean allowed = !humanReviewRequired;

        String decision;
        String errorCode;
        if (hasDriftAlert) {
            decision = "HOLD_DRIFT_DETECTED";
            errorCode = "TTHC_LEGAL_BASIS_DRIFT";
        } else if (!sourceUrlVerified) {
            decision = "HOLD_UNVERIFIED_SOURCE";
            errorCode = "UNVERIFIED_DVCQG_SOURCE_URL";
        } else if (noLegalBasesEvaluated) {
            decision = "HOLD_NO_LEGAL_BASIS";
            errorCode = "NO_VERIFIED_TTHC_LEGAL_BASIS";
        } else if (consolidatedOnly) {
            decision = "HOLD_CONSOLIDATED_BASIS_ONLY";
            errorCode = "TTHC_CONSOLIDATED_VBHN_ONLY";
        } else if (unlinkedCount > 0) {
            decision = "HOLD_UNLINKED_LEGAL_BASIS";
            errorCode = "UNLINKED_TTHC_LEGAL_BASIS";
        } else {
            decision = "ALLOW_WITH_PORTAL_VERIFICATION";
            errorCode = null;
        }

        return new ProcedureDriftAuditResult(
            allowed,
            decision,
            procedureCode,
            safeSourceUrl,
            sourceUrlVerified,
            hasDriftAlert,
            humanReviewRequired,
            unlinkedCount,
            List.copyOf(driftAlerts),
            List.copyOf(warnings),
            errorCode,
            Collections.unmodifiableMap(new LinkedHashMap<>(response))
        );
    }

    // -------------------------------------------------------------------------
    // Internal helpers
    // -------------------------------------------------------------------------

    private static String normalizeHsRegime(String raw) {
        if (raw == null) {
            return null;
        }
        String upper = raw.strip().toUpperCase(Locale.ROOT);
        return LawConstants.HS_TARIFF_REGIME_SET.contains(upper) ? upper : null;
    }

    private static Map<String, Object> copyStringKeyMap(Map<?, ?> raw) {
        Map<String, Object> copy = new LinkedHashMap<>();
        for (Map.Entry<?, ?> e : raw.entrySet()) {
            if (e.getKey() != null) {
                copy.put(String.valueOf(e.getKey()), e.getValue());
            }
        }
        return copy;
    }

    private static void collectSourceList(
        Object candidate,
        Set<String> operativeSources,
        Set<String> consolidatedSources
    ) {
        if (!(candidate instanceof List<?> list)) {
            return;
        }
        for (Object item : list) {
            if (item instanceof Map<?, ?> map) {
                collectSourceReference(
                    asString(map.get("doc_uri")),
                    asString(map.get("node_uri")),
                    firstNonBlankString(asString(map.get("doc_number")), asString(map.get("citation"))),
                    operativeSources,
                    consolidatedSources
                );
            } else if (item instanceof String str && !str.isBlank()) {
                String trimmed = str.trim();
                if (CanonicalUri.isConsolidatedLegalDocRef(trimmed, trimmed)) {
                    consolidatedSources.add(trimmed);
                } else {
                    operativeSources.add(trimmed);
                }
            }
        }
    }

    private static void collectSourceReference(
        String docUri,
        String nodeUri,
        String docNumber,
        Set<String> operativeSources,
        Set<String> consolidatedSources
    ) {
        String uriCandidate = firstNonBlankString(docUri, nodeUri);
        String label = firstNonBlankString(uriCandidate, docNumber);
        if (label == null) {
            return;
        }
        if (CanonicalUri.isConsolidatedLegalDocRef(uriCandidate, docNumber)) {
            consolidatedSources.add(label.trim());
        } else {
            operativeSources.add(label.trim());
        }
    }

    private static String asString(Object value) {
        return value instanceof String s ? s : null;
    }

    private static String firstNonBlankString(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) {
                return v.trim();
            }
        }
        return null;
    }
}
