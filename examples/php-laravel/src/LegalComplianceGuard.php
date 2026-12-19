<?php

declare(strict_types=1);

namespace Dos\Law\Examples\Laravel;

use Dos\Law\Constants;
use Dos\Law\DosLawClient;
use Dos\Law\LawApiException;
use Dos\Law\TaxCode;
use Dos\Law\Uri;

/**
 * Fail-closed enterprise legal compliance & vendor risk guard powered by `Dos\Law\DosLawClient`.
 *
 * Provides three audited guardrails suitable for Laravel / Symfony ERP, accounting,
 * and legal-tech services:
 * 1. `auditCitation(...)`: verifies citations and separates operative primary legislation
 *    from consolidated reference documents (Văn bản hợp nhất / VBHN) via
 *    `Dos\Law\Uri::isConsolidatedLegalDocRef(...)`.
 * 2. `guardInvoiceVendorPayment(...)`: checks point-in-time e-invoice vendor risk and
 *    enforces a fail-closed `HOLD_PAYMENT` gate on `EXECUTION_GATE_BLOCKED`, adverse or
 *    unverified temporal verdicts, invalid tax codes, or API failures.
 * 3. `auditRegulatoryImpact(...)`: evaluates `assessRegulatoryImpact(...)`, inspects
 *    `impact_basis` (`mapped_obligations` | `unmapped_text_change` | `no_change`),
 *    separates operative amending acts from VBHN references, and enforces mandatory
 *    human review on unmapped changes or unknown bases.
 */
final class LegalComplianceGuard
{
    /**
     * Point-in-time e-invoice verdicts that permit conditional AP workflow continuation
     * (still requiring direct GDT / e-invoice portal verification per Vietnamese tax rules).
     * Every other verdict (or unknown verdict) fails closed to `HOLD_PAYMENT`.
     *
     * @var list<string>
     */
    private const CONDITIONAL_ALLOW_VERDICTS = [
        'no_notice_recorded_verify_directly',
        'issued_before_notice',
    ];

    /**
     * Regulatory impact levels that always require legal/compliance sign-off.
     *
     * @var list<string>
     */
    private const ELEVATED_IMPACT_LEVELS = [
        'medium',
        'high',
        'critical',
    ];

    private DosLawClient $client;

    public function __construct(DosLawClient $client)
    {
        $this->client = $client;
    }

    /**
     * Verify a legal citation and audit whether it relies on operative primary legislation
     * or a consolidated reference document (Văn bản hợp nhất / VBHN).
     *
     * @return array<string, mixed>
     */
    public function auditCitation(
        string $claimText,
        string $citedDocNumber,
        ?string $citedArticle = null,
        ?string $asOfDate = null,
        ?string $docUri = null,
    ): array {
        $isCitedVbhn = Uri::isConsolidatedLegalDocRef($docUri, $citedDocNumber);
        $warnings = [];

        if ($isCitedVbhn) {
            $warnings[] = 'Cited document is a consolidated reference text (VBHN); cite the operative primary act for binding legal decisions.';
        }

        $params = [
            'claim_text' => $claimText,
            'cited_doc_number' => $citedDocNumber,
        ];
        if ($citedArticle !== null && trim($citedArticle) !== '') {
            $params['cited_article'] = $citedArticle;
        }
        if ($asOfDate !== null && trim($asOfDate) !== '') {
            $params['as_of_date'] = $asOfDate;
        }

        try {
            $response = $this->client->verifyCitation($params);
        } catch (LawApiException $e) {
            return [
                'allowed_for_binding_decision' => false,
                'fail_closed' => true,
                'verdict' => 'error',
                'is_consolidated_vbhn' => $isCitedVbhn,
                'binding_authority' => $isCitedVbhn ? 'reference_only_vbhn' : 'unverified_error',
                'primary_citations' => [],
                'consolidated_vbhn_citations' => [],
                'warnings' => $warnings,
                'error' => [
                    'code' => $e->errorCode ?? Constants::ERR_CODE_INTERNAL_ERROR,
                    'http_status' => $e->httpStatus,
                    'request_id' => $e->requestId,
                    'message' => $e->getMessage(),
                ],
            ];
        } catch (\InvalidArgumentException $e) {
            return [
                'allowed_for_binding_decision' => false,
                'fail_closed' => true,
                'verdict' => 'invalid_parameters',
                'is_consolidated_vbhn' => $isCitedVbhn,
                'binding_authority' => $isCitedVbhn ? 'reference_only_vbhn' : 'invalid_parameters',
                'primary_citations' => [],
                'consolidated_vbhn_citations' => [],
                'warnings' => $warnings,
                'error' => [
                    'code' => 'INVALID_CITATION_PARAMETERS',
                    'message' => $e->getMessage(),
                ],
            ];
        }

        $verdict = is_string($response['verdict'] ?? null) ? $response['verdict'] : 'unknown';
        $citationExists = ($response['citation_exists'] ?? false) === true;
        $effectiveOnDate = ($response['effective_on_date'] ?? false) === true;

        $evidenceItems = is_array($response['evidence_pack']['evidence'] ?? null)
            ? $response['evidence_pack']['evidence']
            : [];

        $primaryCitations = [];
        $consolidatedVbhnCitations = [];
        foreach ($evidenceItems as $item) {
            if (!is_array($item)) {
                continue;
            }
            $itemUri = is_string($item['doc_uri'] ?? null)
                ? $item['doc_uri']
                : (is_string($item['node_uri'] ?? null) ? $item['node_uri'] : null);
            $itemNumber = is_string($item['doc_number'] ?? null) ? $item['doc_number'] : null;

            if (Uri::isConsolidatedLegalDocRef($itemUri, $itemNumber)) {
                $consolidatedVbhnCitations[] = $item;
            } else {
                $primaryCitations[] = $item;
            }
        }

        if ($consolidatedVbhnCitations !== [] && $primaryCitations === [] && !$isCitedVbhn) {
            $warnings[] = 'Evidence pack contains only consolidated VBHN references; verify operative primary legal text before execution.';
        }

        $hasBindingSupport = !$isCitedVbhn
            && $verdict === 'supported'
            && $citationExists
            && $effectiveOnDate
            && $primaryCitations !== [];

        $bindingAuthority = $isCitedVbhn
            ? 'reference_only_vbhn'
            : ($hasBindingSupport ? 'primary_operative_law' : 'unverified_or_not_binding');

        return [
            'allowed_for_binding_decision' => $hasBindingSupport,
            'fail_closed' => !$hasBindingSupport,
            'verdict' => $verdict,
            'citation_exists' => $citationExists,
            'effective_on_date' => $effectiveOnDate,
            'is_consolidated_vbhn' => $isCitedVbhn,
            'binding_authority' => $bindingAuthority,
            'primary_citations' => $primaryCitations,
            'consolidated_vbhn_citations' => $consolidatedVbhnCitations,
            'warnings' => $warnings,
            'raw' => $response,
        ];
    }

    /**
     * Evaluate point-in-time Vietnamese e-invoice vendor risk and return a fail-closed
     * payment gate decision (`HOLD_PAYMENT` vs `ALLOW_WITH_VERIFICATION`).
     *
     * Any `EXECUTION_GATE_BLOCKED` API error, adverse/unverified temporal verdict,
     * invalid MST/CCCD tax code, or unexpected API error immediately triggers `HOLD_PAYMENT`.
     *
     * @return array<string, mixed>
     */
    public function guardInvoiceVendorPayment(
        string $taxCode,
        string $invoiceDate,
        ?int $invoiceAmountVnd = null,
        ?string $invoiceType = null,
        ?string $invoiceSeries = null,
    ): array {
        if (!TaxCode::isValid($taxCode)) {
            return [
                'decision' => 'HOLD_PAYMENT',
                'fail_closed' => true,
                'execution_gate_blocked' => false,
                'tax_code' => $taxCode,
                'invoice_date' => $invoiceDate,
                'reason' => 'INVALID_TAX_CODE',
                'message' => 'Seller tax code failed strict ASCII Vietnamese MST/CCCD validation.',
            ];
        }

        $params = [
            'tax_code' => $taxCode,
            'invoice_date' => $invoiceDate,
        ];
        if ($invoiceAmountVnd !== null) {
            $params['invoice_amount_vnd'] = $invoiceAmountVnd;
        }
        if ($invoiceType !== null) {
            $params['invoice_type'] = $invoiceType;
        }
        if ($invoiceSeries !== null) {
            $params['invoice_series'] = $invoiceSeries;
        }

        try {
            $response = $this->client->checkInvoiceVendorRisk($params);
        } catch (LawApiException $e) {
            $isExecutionGateBlocked = $e->errorCode === Constants::ERR_CODE_EXECUTION_GATE_BLOCKED;

            return [
                'decision' => 'HOLD_PAYMENT',
                'fail_closed' => true,
                'execution_gate_blocked' => $isExecutionGateBlocked,
                'tax_code' => $taxCode,
                'invoice_date' => $invoiceDate,
                'reason' => $isExecutionGateBlocked
                    ? Constants::ERR_CODE_EXECUTION_GATE_BLOCKED
                    : ($e->errorCode ?? Constants::ERR_CODE_INTERNAL_ERROR),
                'http_status' => $e->httpStatus,
                'request_id' => $e->requestId,
                'message' => $e->getMessage(),
            ];
        } catch (\InvalidArgumentException $e) {
            return [
                'decision' => 'HOLD_PAYMENT',
                'fail_closed' => true,
                'execution_gate_blocked' => false,
                'tax_code' => $taxCode,
                'invoice_date' => $invoiceDate,
                'reason' => 'INVALID_INVOICE_PARAMETERS',
                'message' => $e->getMessage(),
            ];
        }

        $verdict = is_string($response['temporal_verdict'] ?? null)
            ? $response['temporal_verdict']
            : 'unknown_verdict';
        $triggeringNotices = is_array($response['triggering_notices'] ?? null)
            ? $response['triggering_notices']
            : [];
        $cashlessRequirement = is_string($response['cashless_proof_requirement'] ?? null)
            ? $response['cashless_proof_requirement']
            : null;

        $isRecognizedVerdict = in_array($verdict, Constants::INVOICE_TEMPORAL_VERDICTS, true);
        $canProceed = $isRecognizedVerdict
            && in_array($verdict, self::CONDITIONAL_ALLOW_VERDICTS, true)
            && $triggeringNotices === [];

        if (!$canProceed) {
            return [
                'decision' => 'HOLD_PAYMENT',
                'fail_closed' => true,
                'execution_gate_blocked' => $verdict === 'verification_required_unapproved_rule',
                'tax_code' => $taxCode,
                'invoice_date' => $invoiceDate,
                'temporal_verdict' => $verdict,
                'cashless_proof_requirement' => $cashlessRequirement,
                'triggering_notices' => $triggeringNotices,
                'reason' => $isRecognizedVerdict ? $verdict : 'UNKNOWN_TEMPORAL_VERDICT',
                'raw' => $response,
            ];
        }

        return [
            'decision' => 'ALLOW_WITH_VERIFICATION',
            'fail_closed' => false,
            'execution_gate_blocked' => false,
            'tax_code' => $taxCode,
            'invoice_date' => $invoiceDate,
            'temporal_verdict' => $verdict,
            'cashless_proof_requirement' => $cashlessRequirement,
            'triggering_notices' => $triggeringNotices,
            'raw' => $response,
        ];
    }

    /**
     * Audit a regulatory impact assessment (`POST /compliance/impact`), verifying
     * `impact_basis`, separating operative amending acts from consolidated VBHN
     * reference documents, and enforcing fail-closed human review gates.
     *
     * @param array<string, mixed> $params Payload accepted by `DosLawClient::assessRegulatoryImpact`.
     * @return array<string, mixed>
     */
    public function auditRegulatoryImpact(array $params): array
    {
        try {
            $response = $this->client->assessRegulatoryImpact($params);
        } catch (LawApiException $e) {
            return [
                'audit_status' => 'FAIL_CLOSED_API_ERROR',
                'human_review_required' => true,
                'fail_closed' => true,
                'impact_level' => null,
                'impact_basis' => null,
                'operative_amending_acts' => [],
                'consolidated_vbhn_reference' => null,
                'error' => [
                    'code' => $e->errorCode ?? Constants::ERR_CODE_INTERNAL_ERROR,
                    'http_status' => $e->httpStatus,
                    'request_id' => $e->requestId,
                    'message' => $e->getMessage(),
                ],
            ];
        } catch (\InvalidArgumentException $e) {
            return [
                'audit_status' => 'FAIL_CLOSED_INVALID_PARAMETERS',
                'human_review_required' => true,
                'fail_closed' => true,
                'impact_level' => null,
                'impact_basis' => null,
                'operative_amending_acts' => [],
                'consolidated_vbhn_reference' => null,
                'error' => [
                    'code' => 'INVALID_IMPACT_PARAMETERS',
                    'message' => $e->getMessage(),
                ],
            ];
        }

        $impactBasis = is_string($response['impact_basis'] ?? null) ? $response['impact_basis'] : null;
        $impactLevel = is_string($response['impact_level'] ?? null) ? $response['impact_level'] : null;
        $apiHumanReview = $response['human_review_required'] ?? true;

        $isValidBasis = $impactBasis !== null && in_array($impactBasis, Constants::REGULATORY_IMPACT_BASES, true);
        $isValidLevel = $impactLevel !== null && in_array($impactLevel, Constants::REGULATORY_IMPACT_LEVELS, true);

        $diffSummary = is_array($response['diff_summary'] ?? null) ? $response['diff_summary'] : [];
        $operativeActs = [];
        $vbhnReferences = [];

        if (is_array($diffSummary['operative_amending_acts'] ?? null)) {
            foreach ($diffSummary['operative_amending_acts'] as $act) {
                if (!is_array($act)) {
                    continue;
                }
                $actUri = is_string($act['doc_uri'] ?? null) ? $act['doc_uri'] : null;
                $actNumber = is_string($act['doc_number'] ?? null) ? $act['doc_number'] : null;
                if (Uri::isConsolidatedLegalDocRef($actUri, $actNumber)) {
                    $vbhnReferences[] = $act;
                } else {
                    $operativeActs[] = $act;
                }
            }
        }

        $consolidatedRef = null;
        $consolidatedUri = is_string($diffSummary['consolidated_source_doc_uri'] ?? null)
            ? $diffSummary['consolidated_source_doc_uri']
            : null;
        $consolidatedNumber = is_string($diffSummary['consolidated_source_doc_number'] ?? null)
            ? $diffSummary['consolidated_source_doc_number']
            : null;
        if (
            ($consolidatedUri !== null || $consolidatedNumber !== null) &&
            Uri::isConsolidatedLegalDocRef($consolidatedUri, $consolidatedNumber)
        ) {
            $consolidatedRef = [
                'doc_uri' => $consolidatedUri,
                'doc_number' => $consolidatedNumber,
                'effective_date' => is_string($diffSummary['consolidated_source_effective_date'] ?? null)
                    ? $diffSummary['consolidated_source_effective_date']
                    : null,
                'binding_authority' => 'reference_only_vbhn',
            ];
        }

        if (!$isValidBasis || !$isValidLevel) {
            return [
                'audit_status' => 'FAIL_CLOSED_UNKNOWN_BASIS',
                'human_review_required' => true,
                'fail_closed' => true,
                'impact_level' => $impactLevel,
                'impact_basis' => $impactBasis,
                'operative_amending_acts' => $operativeActs,
                'consolidated_vbhn_reference' => $consolidatedRef,
                'unexpected_vbhn_in_operative_acts' => $vbhnReferences,
                'raw' => $response,
            ];
        }

        $requiresHumanReview = ($apiHumanReview !== false)
            || $impactBasis === 'unmapped_text_change'
            || in_array($impactLevel, self::ELEVATED_IMPACT_LEVELS, true)
            || $vbhnReferences !== [];

        $auditStatus = match ($impactBasis) {
            'unmapped_text_change' => 'UNMAPPED_TEXT_CHANGE_MANUAL_AUDIT_REQUIRED',
            'mapped_obligations' => 'MAPPED_OBLIGATION_REVIEW_REQUIRED',
            'no_change' => $requiresHumanReview ? 'NO_CHANGE_REVIEW_FLAGGED' : 'NO_CHANGE',
        };

        return [
            'audit_status' => $auditStatus,
            'human_review_required' => $requiresHumanReview,
            'fail_closed' => $requiresHumanReview,
            'target_uri' => is_string($response['target_uri'] ?? null) ? $response['target_uri'] : null,
            'impact_level' => $impactLevel,
            'impact_basis' => $impactBasis,
            'affected_rule_codes' => is_array($response['affected_rule_codes'] ?? null)
                ? $response['affected_rule_codes']
                : [],
            'action_items' => is_array($response['action_items'] ?? null)
                ? $response['action_items']
                : [],
            'operative_amending_acts' => $operativeActs,
            'consolidated_vbhn_reference' => $consolidatedRef,
            'unexpected_vbhn_in_operative_acts' => $vbhnReferences,
            'raw' => $response,
        ];
    }
}
