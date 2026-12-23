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

    private static function isAdverseEffectivenessStatus(?string $status): bool
    {
        if ($status === null || trim($status) === '') {
            return false;
        }
        return strtolower(trim($status)) !== 'effective';
    }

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

    /**
     * Search Vietnam HS codes (`GET /hs-codes`) with pre-HTTP chapter & regime validation
     * and strict `https://` source URL sanitization.
     *
     * @param array<string, mixed> $params Optional search filters (`q`, `chapter`, `level`, `regime`, `as_of`, `page`, `limit`).
     * @return array<string, mixed>
     */
    public function searchHsCodes(array $params = []): array
    {
        if (isset($params['chapter'])) {
            if (!is_string($params['chapter']) || !Uri::isValidHsChapter($params['chapter'])) {
                return [
                    'allowed' => false,
                    'fail_closed' => true,
                    'items' => [],
                    'total' => 0,
                    'unverified_source_url_count' => 0,
                    'warnings' => ['Invalid HS chapter filter; must be 2 ASCII digits. Blocked pre-HTTP.'],
                    'error' => ['code' => 'INVALID_HS_CHAPTER', 'message' => 'Invalid HS chapter filter.'],
                ];
            }
        }

        if (isset($params['regime'])) {
            if (!is_string($params['regime'])) {
                return [
                    'allowed' => false,
                    'fail_closed' => true,
                    'items' => [],
                    'total' => 0,
                    'unverified_source_url_count' => 0,
                    'warnings' => ['Invalid HS tariff/FTA regime filter; blocked pre-HTTP.'],
                    'error' => ['code' => 'INVALID_HS_REGIME', 'message' => 'Regime must be a canonical HS tariff/FTA string.'],
                ];
            }
            $normalizedRegime = strtoupper(trim($params['regime']));
            if (!in_array($normalizedRegime, Constants::HS_TARIFF_REGIMES, true)) {
                return [
                    'allowed' => false,
                    'fail_closed' => true,
                    'items' => [],
                    'total' => 0,
                    'unverified_source_url_count' => 0,
                    'warnings' => ["Unrecognized HS tariff/FTA regime '{$normalizedRegime}'; blocked pre-HTTP."],
                    'error' => ['code' => 'INVALID_HS_REGIME', 'message' => 'Unrecognized HS tariff/FTA regime.'],
                ];
            }
            $params['regime'] = $normalizedRegime;
        }

        try {
            $response = $this->client->searchHsCodes($params);
        } catch (LawApiException $e) {
            return [
                'allowed' => false,
                'fail_closed' => true,
                'items' => [],
                'total' => 0,
                'unverified_source_url_count' => 0,
                'warnings' => ['HS code search failed closed: ' . $e->getMessage()],
                'error' => [
                    'code' => $e->errorCode ?? Constants::ERR_CODE_INTERNAL_ERROR,
                    'http_status' => $e->httpStatus,
                    'request_id' => $e->requestId,
                    'message' => $e->getMessage(),
                ],
            ];
        } catch (\InvalidArgumentException $e) {
            return [
                'allowed' => false,
                'fail_closed' => true,
                'items' => [],
                'total' => 0,
                'unverified_source_url_count' => 0,
                'warnings' => ['Invalid HS search parameters: ' . $e->getMessage()],
                'error' => ['code' => 'INVALID_HS_SEARCH_PARAMS', 'message' => $e->getMessage()],
            ];
        }

        $rawItems = is_array($response['items'] ?? null) ? $response['items'] : [];
        $sanitizedItems = [];
        $warnings = [];
        $unverifiedCount = 0;

        foreach ($rawItems as $item) {
            if (!is_array($item)) {
                continue;
            }
            $rawUrl = is_string($item['source_url'] ?? null) ? $item['source_url'] : null;
            $safeUrl = Uri::isSafeHsSourceUrl($rawUrl);
            if ($rawUrl !== null && trim($rawUrl) !== '' && !$safeUrl) {
                $item['source_url'] = null;
                $unverifiedCount++;
                $codeLabel = is_string($item['code'] ?? null) ? $item['code'] : 'unknown';
                $warnings[] = "Stripped unsafe HS source_url from search item {$codeLabel}.";
            }
            $item['source_url_verified'] = $safeUrl;
            $sanitizedItems[] = $item;
        }

        $total = is_int($response['total'] ?? null) ? $response['total'] : count($sanitizedItems);
        $sanitizedRaw = $response;
        $sanitizedRaw['items'] = $sanitizedItems;

        return [
            'allowed' => true,
            'fail_closed' => false,
            'items' => $sanitizedItems,
            'total' => $total,
            'unverified_source_url_count' => $unverifiedCount,
            'warnings' => $warnings,
            'raw' => $sanitizedRaw,
        ];
    }

    /**
     * Audit a Vietnam HS code & FTA tariff schedule (`GET /hs-codes/{code}`) with pre-HTTP
     * HS code normalization (2/4/6/8 ASCII digits), canonical FTA regime validation,
     * C/O verification flagging, VBHN detection, and strict `https://` source URL checks.
     *
     * @return array<string, mixed>
     */
    public function auditHsTariff(
        string $hsCode,
        ?string $regime = null,
        ?string $asOf = null,
    ): array {
        $normalizedCode = Uri::normalizeHsCodeInput($hsCode);
        if ($normalizedCode === null) {
            return [
                'allowed' => false,
                'fail_closed' => true,
                'normalized_hs_code' => null,
                'regime' => null,
                'is_fta_regime' => false,
                'fta_co_verification_required' => false,
                'co_form' => null,
                'source_url' => null,
                'source_url_verified' => false,
                'warnings' => ['Invalid HS code input; expected 2, 4, 6, or 8 ASCII digits (dots/spaces optional). Blocked pre-HTTP.'],
                'error' => ['code' => 'INVALID_HS_CODE', 'message' => 'Invalid HS code format.'],
            ];
        }

        $normalizedRegime = null;
        if ($regime !== null && trim($regime) !== '') {
            $normalizedRegime = strtoupper(trim($regime));
            if (!in_array($normalizedRegime, Constants::HS_TARIFF_REGIMES, true)) {
                return [
                    'allowed' => false,
                    'fail_closed' => true,
                    'normalized_hs_code' => $normalizedCode,
                    'regime' => null,
                    'is_fta_regime' => false,
                    'fta_co_verification_required' => false,
                    'co_form' => null,
                    'source_url' => null,
                    'source_url_verified' => false,
                    'warnings' => ["Unrecognized HS tariff/FTA regime '{$normalizedRegime}'; blocked pre-HTTP."],
                    'error' => ['code' => 'INVALID_HS_REGIME', 'message' => 'Unrecognized HS tariff/FTA regime.'],
                ];
            }
        }

        $options = [];
        if ($normalizedRegime !== null) {
            $options['regime'] = $normalizedRegime;
        }
        if ($asOf !== null && trim($asOf) !== '') {
            $options['as_of'] = trim($asOf);
        }

        try {
            $response = $this->client->getHsCodeDetail($normalizedCode, $options);
        } catch (LawApiException $e) {
            return [
                'allowed' => false,
                'fail_closed' => true,
                'normalized_hs_code' => $normalizedCode,
                'regime' => $normalizedRegime,
                'is_fta_regime' => $normalizedRegime !== null && Uri::isHsFtaRegime($normalizedRegime),
                'fta_co_verification_required' => false,
                'co_form' => null,
                'source_url' => null,
                'source_url_verified' => false,
                'warnings' => ['HS tariff lookup failed closed: ' . $e->getMessage()],
                'error' => [
                    'code' => $e->errorCode ?? Constants::ERR_CODE_INTERNAL_ERROR,
                    'http_status' => $e->httpStatus,
                    'request_id' => $e->requestId,
                    'message' => $e->getMessage(),
                ],
            ];
        } catch (\InvalidArgumentException $e) {
            return [
                'allowed' => false,
                'fail_closed' => true,
                'normalized_hs_code' => $normalizedCode,
                'regime' => $normalizedRegime,
                'is_fta_regime' => $normalizedRegime !== null && Uri::isHsFtaRegime($normalizedRegime),
                'fta_co_verification_required' => false,
                'co_form' => null,
                'source_url' => null,
                'source_url_verified' => false,
                'warnings' => ['Invalid HS tariff parameters: ' . $e->getMessage()],
                'error' => ['code' => 'INVALID_HS_REQUEST', 'message' => $e->getMessage()],
            ];
        }

        $warnings = [];
        $effectiveRegime = $normalizedRegime ?? (is_string($response['best_fta_regime'] ?? null) ? $response['best_fta_regime'] : null);
        $isFta = $effectiveRegime !== null && Uri::isHsFtaRegime($effectiveRegime);
        $effectiveRegimeMatched = $effectiveRegime === null;
        $rateCount = 0;

        $coForm = null;
        if (is_array($response['rates'] ?? null)) {
            foreach ($response['rates'] as $rate) {
                if (!is_array($rate)) {
                    continue;
                }
                $rateCount++;
                $rateRegime = is_string($rate['regime'] ?? null) ? trim($rate['regime']) : '';
                if ($effectiveRegime !== null && $rateRegime !== '' && strcasecmp($effectiveRegime, $rateRegime) === 0) {
                    $effectiveRegimeMatched = true;
                }
                if ($isFta && $coForm === null) {
                    $rateCo = is_string($rate['co_form'] ?? null) ? trim($rate['co_form']) : '';
                    if ($rateCo !== '' && $rateRegime !== '' && strcasecmp($effectiveRegime, $rateRegime) === 0) {
                        $coForm = $rateCo;
                    }
                }
            }
        }
        if ($isFta && $coForm === null) {
            $bestFtaRegime = is_string($response['best_fta_regime'] ?? null) ? trim($response['best_fta_regime']) : '';
            $bestFtaCo = is_string($response['best_fta_co_form'] ?? null) ? trim($response['best_fta_co_form']) : '';
            if ($bestFtaCo !== '' && $bestFtaRegime !== '' && strcasecmp($effectiveRegime, $bestFtaRegime) === 0) {
                $coForm = $bestFtaCo;
            }
        }

        if (!$effectiveRegimeMatched) {
            $warnings[] = "No statutory tariff rate row found for effective regime '{$effectiveRegime}'; fail-closed hold requires direct verification with Vietnam Customs.";
        } elseif ($rateCount === 0) {
            $warnings[] = 'HS tariff response returned zero tariff rate rows; fail-closed hold requires direct verification with Vietnam Customs.';
        }

        if ($isFta) {
            $coLabel = $coForm !== null ? " ({$coForm})" : '';
            $warnings[] = "Preferential FTA regime '{$effectiveRegime}' requires valid Certificate of Origin{$coLabel} verification before customs declaration.";
        }

        $rawSourceUrl = is_string($response['source_url'] ?? null) ? $response['source_url'] : null;
        $sourceUrlVerified = Uri::isSafeHsSourceUrl($rawSourceUrl);
        $safeSourceUrl = $sourceUrlVerified ? $rawSourceUrl : null;
        if ($rawSourceUrl === null || trim($rawSourceUrl) === '') {
            $warnings[] = 'HS tariff response omitted source_url; verify directly with Vietnam Customs.';
        } elseif (!$sourceUrlVerified) {
            $warnings[] = 'Blocked unsafe or non-HTTPS HS tariff source_url; verify directly with Vietnam Customs.';
        }

        $sourceDocUri = is_string($response['source_doc_uri'] ?? null) ? $response['source_doc_uri'] : null;
        if ($sourceDocUri !== null && Uri::isConsolidatedLegalDocRef($sourceDocUri, null)) {
            $warnings[] = 'HS source_doc_uri references a consolidated text (VBHN); verify operative tariff decree.';
        }

        $sourceUrlOk = $sourceUrlVerified || ($rawSourceUrl === null || trim($rawSourceUrl) === '');
        $allowed = $sourceUrlOk && $effectiveRegimeMatched && $rateCount > 0;
        $error = null;
        if (!$sourceUrlOk) {
            $error = ['code' => 'UNSAFE_HS_SOURCE_URL', 'message' => 'Unsafe HS tariff source_url blocked.'];
        } elseif (!$effectiveRegimeMatched) {
            $error = ['code' => 'HS_REGIME_RATE_NOT_FOUND', 'message' => 'No tariff rate row found for effective regime.'];
        } elseif ($rateCount === 0) {
            $error = ['code' => 'HS_RATES_NOT_FOUND', 'message' => 'HS tariff response returned zero tariff rate rows.'];
        }

        $sanitizedRaw = $response;
        $sanitizedRaw['source_url'] = $safeSourceUrl;
        foreach (['rates', 'children'] as $nestedKey) {
            if (is_array($sanitizedRaw[$nestedKey] ?? null)) {
                foreach ($sanitizedRaw[$nestedKey] as $idx => $entry) {
                    if (is_array($entry) && array_key_exists('source_url', $entry)) {
                        $nestedUrl = is_string($entry['source_url']) ? $entry['source_url'] : null;
                        $sanitizedRaw[$nestedKey][$idx]['source_url'] = Uri::isSafeHsSourceUrl($nestedUrl) ? $nestedUrl : null;
                    }
                }
            }
        }
        if (is_array($sanitizedRaw['best_preferential_rate'] ?? null) && array_key_exists('source_url', $sanitizedRaw['best_preferential_rate'])) {
            $bestUrl = is_string($sanitizedRaw['best_preferential_rate']['source_url']) ? $sanitizedRaw['best_preferential_rate']['source_url'] : null;
            $sanitizedRaw['best_preferential_rate']['source_url'] = Uri::isSafeHsSourceUrl($bestUrl) ? $bestUrl : null;
        }

        return [
            'allowed' => $allowed,
            'fail_closed' => !$allowed,
            'normalized_hs_code' => $normalizedCode,
            'regime' => $effectiveRegime,
            'is_fta_regime' => $isFta,
            'fta_co_verification_required' => $isFta,
            'co_form' => $coForm,
            'source_url' => $safeSourceUrl,
            'source_url_verified' => $sourceUrlVerified,
            'warnings' => $warnings,
            'error' => $error,
            'raw' => $sanitizedRaw,
        ];
    }

    /**
     * Search Vietnamese Administrative Procedures (TTHC) via `GET /procedures` with pre-HTTP
     * level validation and strict `https://dichvucong.gov.vn/` URL allowlisting.
     *
     * @param array<string, mixed> $params Optional filters (`q`, `level`, `agency_code`, `category`, `full_process`, `page`, `page_size`).
     * @return array<string, mixed>
     */
    public function searchProcedures(array $params = []): array
    {
        if (isset($params['level'])) {
            if (!is_string($params['level'])) {
                return [
                    'allowed' => false,
                    'fail_closed' => true,
                    'items' => [],
                    'has_any_drift_alert' => false,
                    'unverified_source_url_count' => 0,
                    'warnings' => ['Invalid TTHC procedure level; blocked pre-HTTP.'],
                    'error' => ['code' => 'INVALID_PROCEDURE_LEVEL', 'message' => 'Invalid procedure level.'],
                ];
            }
            $lvl = strtolower(trim($params['level']));
            if (!in_array($lvl, Constants::PROCEDURE_LEVELS, true)) {
                return [
                    'allowed' => false,
                    'fail_closed' => true,
                    'items' => [],
                    'has_any_drift_alert' => false,
                    'unverified_source_url_count' => 0,
                    'warnings' => ["Invalid TTHC procedure level '{$lvl}'; expected ministry, province, or ward. Blocked pre-HTTP."],
                    'error' => ['code' => 'INVALID_PROCEDURE_LEVEL', 'message' => 'Invalid procedure level.'],
                ];
            }
            $params['level'] = $lvl;
        }

        try {
            $response = $this->client->searchProcedures($params);
        } catch (LawApiException $e) {
            return [
                'allowed' => false,
                'fail_closed' => true,
                'items' => [],
                'has_any_drift_alert' => false,
                'unverified_source_url_count' => 0,
                'warnings' => ['TTHC procedure search failed closed: ' . $e->getMessage()],
                'error' => [
                    'code' => $e->errorCode ?? Constants::ERR_CODE_INTERNAL_ERROR,
                    'http_status' => $e->httpStatus,
                    'request_id' => $e->requestId,
                    'message' => $e->getMessage(),
                ],
            ];
        } catch (\InvalidArgumentException $e) {
            return [
                'allowed' => false,
                'fail_closed' => true,
                'items' => [],
                'has_any_drift_alert' => false,
                'unverified_source_url_count' => 0,
                'warnings' => ['Invalid TTHC search parameters: ' . $e->getMessage()],
                'error' => ['code' => 'INVALID_PROCEDURE_SEARCH_PARAMS', 'message' => $e->getMessage()],
            ];
        }

        $rawItems = is_array($response['items'] ?? null) ? $response['items'] : [];
        $sanitizedItems = [];
        $warnings = [];
        $hasAnyDrift = false;
        $unverifiedCount = 0;

        foreach ($rawItems as $item) {
            if (!is_array($item)) {
                continue;
            }
            $rawUrl = is_string($item['source_url'] ?? null) ? $item['source_url'] : null;
            $safeUrl = Uri::isValidDvcqgSourceUrl($rawUrl);
            if (!$safeUrl) {
                $item['source_url'] = null;
                $unverifiedCount++;
                $codeLabel = is_string($item['procedure_code'] ?? null) ? $item['procedure_code'] : 'unknown';
                $warnings[] = 'Blocked non-DVCQG source_url (must match ' . Constants::DVCQG_SOURCE_URL_PREFIX . ") for procedure {$codeLabel}.";
            }
            $item['source_url_verified'] = $safeUrl;
            if (($item['has_drift_alert'] ?? false) === true) {
                $hasAnyDrift = true;
            }
            $sanitizedItems[] = $item;
        }

        $sanitizedRaw = $response;
        $sanitizedRaw['items'] = $sanitizedItems;

        return [
            'allowed' => true,
            'fail_closed' => false,
            'items' => $sanitizedItems,
            'has_any_drift_alert' => $hasAnyDrift,
            'unverified_source_url_count' => $unverifiedCount,
            'warnings' => $warnings,
            'raw' => $sanitizedRaw,
        ];
    }

    /**
     * Audit a Vietnamese Administrative Procedure (TTHC) via `GET /procedures/{codeOrSlug}`
     * with pre-HTTP `ProcedureCodeOrSlug` validation, strict `https://dichvucong.gov.vn/`
     * URL allowlisting, and fail-closed legal-basis drift & unlinked-basis handling.
     *
     * @return array<string, mixed>
     */
    public function auditProcedureLegalBasisDrift(
        string $codeOrSlug,
        ?string $asOfDate = null,
    ): array {
        if (!Uri::isValidProcedureCodeOrSlug($codeOrSlug)) {
            return [
                'allowed' => false,
                'decision' => 'HOLD_INVALID_INPUT',
                'fail_closed' => true,
                'procedure_code' => null,
                'source_url' => null,
                'source_url_verified' => false,
                'has_drift_alert' => false,
                'human_review_required' => true,
                'unlinked_legal_basis_count' => 0,
                'drift_alerts' => [],
                'warnings' => ["Invalid ProcedureCodeOrSlug; must be 1..200 ASCII [A-Za-z0-9._-] without '..'. Blocked pre-HTTP."],
                'error' => ['code' => 'INVALID_PROCEDURE_CODE_OR_SLUG', 'message' => 'Invalid ProcedureCodeOrSlug.'],
            ];
        }

        $trimmedCode = trim($codeOrSlug);
        $options = [];
        if ($asOfDate !== null && trim($asOfDate) !== '') {
            $options['as_of_date'] = trim($asOfDate);
        }

        try {
            $response = $this->client->getProcedure($trimmedCode, $options);
        } catch (LawApiException $e) {
            return [
                'allowed' => false,
                'decision' => 'HOLD_ERROR',
                'fail_closed' => true,
                'procedure_code' => $trimmedCode,
                'source_url' => null,
                'source_url_verified' => false,
                'has_drift_alert' => false,
                'human_review_required' => true,
                'unlinked_legal_basis_count' => 0,
                'drift_alerts' => [],
                'warnings' => ['TTHC procedure lookup failed closed: ' . $e->getMessage()],
                'error' => [
                    'code' => $e->errorCode ?? Constants::ERR_CODE_INTERNAL_ERROR,
                    'http_status' => $e->httpStatus,
                    'request_id' => $e->requestId,
                    'message' => $e->getMessage(),
                ],
            ];
        } catch (\InvalidArgumentException $e) {
            return [
                'allowed' => false,
                'decision' => 'HOLD_INVALID_INPUT',
                'fail_closed' => true,
                'procedure_code' => $trimmedCode,
                'source_url' => null,
                'source_url_verified' => false,
                'has_drift_alert' => false,
                'human_review_required' => true,
                'unlinked_legal_basis_count' => 0,
                'drift_alerts' => [],
                'warnings' => ['Invalid TTHC procedure parameters: ' . $e->getMessage()],
                'error' => ['code' => 'INVALID_PROCEDURE_REQUEST', 'message' => $e->getMessage()],
            ];
        }

        $warnings = [];
        $procedureCode = is_string($response['procedure_code'] ?? null) && trim($response['procedure_code']) !== ''
            ? $response['procedure_code']
            : $trimmedCode;
        $rawSourceUrl = is_string($response['source_url'] ?? null) ? $response['source_url'] : null;
        $sourceUrlVerified = Uri::isValidDvcqgSourceUrl($rawSourceUrl);
        $safeSourceUrl = $sourceUrlVerified ? $rawSourceUrl : null;
        if (!$sourceUrlVerified) {
            $warnings[] = 'Blocked non-DVCQG source_url; official TTHC source must start with ' . Constants::DVCQG_SOURCE_URL_PREFIX;
        }

        $driftAlerts = [];
        $evaluatedBasisCount = 0;
        $operativeBasisCount = 0;
        $unlinkedCount = 0;
        $legalBases = is_array($response['legal_bases'] ?? null) ? $response['legal_bases'] : [];

        foreach ($legalBases as $basis) {
            if (!is_array($basis)) {
                continue;
            }
            $evaluatedBasisCount++;
            $docNumber = is_string($basis['doc_number'] ?? null) ? $basis['doc_number'] : null;
            $docUri = is_string($basis['doc_uri'] ?? null) ? $basis['doc_uri'] : null;
            $title = is_string($basis['title'] ?? null) ? $basis['title'] : null;
            $effectiveness = is_string($basis['effectiveness_status'] ?? null) ? $basis['effectiveness_status'] : null;
            $severity = is_string($basis['drift_severity'] ?? null) ? trim($basis['drift_severity']) : '';
            $driftMessage = is_string($basis['drift_message'] ?? null) ? $basis['drift_message'] : null;
            $driftFlag = ($basis['drift_alert'] ?? false) === true;
            $partiallyRepealed = ($basis['is_partially_repealed'] ?? false) === true;

            if ($docUri === null || trim($docUri) === '' || $effectiveness === null || trim($effectiveness) === '') {
                $unlinkedCount++;
            }

            if (Uri::isConsolidatedLegalDocRef($docUri, $docNumber)) {
                $label = $docNumber ?? $docUri ?? 'unknown';
                $warnings[] = "TTHC legal basis '{$label}' references consolidated text (VBHN); cite operative statutory act.";
            } else {
                $operativeBasisCount++;
            }

            $adverseStatus = self::isAdverseEffectivenessStatus($effectiveness);

            if ($driftFlag || $severity !== '' || $partiallyRepealed || $adverseStatus) {
                $resolvedSeverity = $severity !== ''
                    ? strtolower($severity)
                    : ($partiallyRepealed ? 'partially_repealed' : ($adverseStatus ? strtolower(trim((string) $effectiveness)) : 'amended'));
                $driftAlerts[] = [
                    'doc_number' => $docNumber,
                    'doc_uri' => $docUri,
                    'title' => $title,
                    'effectiveness_status' => $effectiveness,
                    'drift_severity' => $resolvedSeverity,
                    'drift_message' => $driftMessage,
                    'is_partially_repealed' => $partiallyRepealed,
                ];
            }
        }

        $declaredCount = is_int($response['legal_basis_count'] ?? null) ? $response['legal_basis_count'] : 0;
        $linkedCount = is_int($response['linked_legal_basis_count'] ?? null) ? $response['linked_legal_basis_count'] : 0;
        if ($declaredCount > $linkedCount) {
            $unlinkedCount = max($unlinkedCount, $declaredCount - $linkedCount);
        }
        if ($declaredCount > $evaluatedBasisCount) {
            $unlinkedCount = max($unlinkedCount, $declaredCount - $evaluatedBasisCount);
        }

        $noLegalBasesEvaluated = $evaluatedBasisCount === 0;
        $consolidatedOnly = $evaluatedBasisCount > 0 && $operativeBasisCount === 0;
        $hasDriftAlert = (($response['has_drift_alert'] ?? false) === true) || $driftAlerts !== [];
        if ($hasDriftAlert) {
            $warnings[] = 'TTHC legal-basis drift detected (' . count($driftAlerts) . ' flagged basis item(s)); fail-closed hold requires legal review before filing.';
        }
        if ($noLegalBasesEvaluated) {
            $warnings[] = 'Procedure returned zero verifiable legal_bases entries; fail-closed hold requires manual legal verification.';
        }
        if ($consolidatedOnly) {
            $warnings[] = 'Procedure legal_bases contain only consolidated VBHN references without an operative statutory act; fail-closed hold required.';
        }
        if ($unlinkedCount > 0) {
            $warnings[] = "Procedure has {$unlinkedCount} unlinked/unverified legal basis document(s); fail-closed human review required.";
        }

        $humanReviewRequired = $hasDriftAlert || !$sourceUrlVerified || $noLegalBasesEvaluated || $consolidatedOnly || $unlinkedCount > 0;
        $allowed = !$humanReviewRequired;

        if ($hasDriftAlert) {
            $decision = 'HOLD_DRIFT_DETECTED';
            $errorCode = 'TTHC_LEGAL_BASIS_DRIFT';
        } elseif (!$sourceUrlVerified) {
            $decision = 'HOLD_UNVERIFIED_SOURCE';
            $errorCode = 'UNVERIFIED_DVCQG_SOURCE_URL';
        } elseif ($noLegalBasesEvaluated) {
            $decision = 'HOLD_NO_LEGAL_BASIS';
            $errorCode = 'NO_VERIFIED_TTHC_LEGAL_BASIS';
        } elseif ($consolidatedOnly) {
            $decision = 'HOLD_CONSOLIDATED_BASIS_ONLY';
            $errorCode = 'TTHC_CONSOLIDATED_VBHN_ONLY';
        } elseif ($unlinkedCount > 0) {
            $decision = 'HOLD_UNLINKED_LEGAL_BASIS';
            $errorCode = 'UNLINKED_TTHC_LEGAL_BASIS';
        } else {
            $decision = 'ALLOW_WITH_PORTAL_VERIFICATION';
            $errorCode = null;
        }

        $sanitizedRaw = $response;
        $sanitizedRaw['source_url'] = $safeSourceUrl;

        return [
            'allowed' => $allowed,
            'decision' => $decision,
            'fail_closed' => !$allowed,
            'procedure_code' => $procedureCode,
            'source_url' => $safeSourceUrl,
            'source_url_verified' => $sourceUrlVerified,
            'has_drift_alert' => $hasDriftAlert,
            'human_review_required' => $humanReviewRequired,
            'unlinked_legal_basis_count' => $unlinkedCount,
            'drift_alerts' => $driftAlerts,
            'warnings' => $warnings,
            'error' => $errorCode !== null ? ['code' => $errorCode, 'message' => $decision] : null,
            'raw' => $sanitizedRaw,
        ];
    }
}
