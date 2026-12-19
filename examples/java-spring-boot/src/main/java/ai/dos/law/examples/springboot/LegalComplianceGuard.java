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
    // Internal helpers
    // -------------------------------------------------------------------------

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
