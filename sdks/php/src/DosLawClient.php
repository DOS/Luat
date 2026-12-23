<?php

declare(strict_types=1);

namespace Dos\Law;

/**
 * Zero-dependency REST v1 client for the DOS Legal Core API (https://api.dos.ai/v1/law).
 *
 * Covers all 27 REST v1 operations (20 core legal + 7 Business Risk & Entitlements)
 * plus GET /openapi.json, bounded 429/503 retries honoring Retry-After,
 * X-Request-Id capture, injectable HTTP transport, and pure PHP cURL with
 * automatic stream_context_create fallback.
 */
final class DosLawClient
{
    public const DEFAULT_MAX_RETRIES = 2;
    public const MAX_ALLOWED_RETRIES = 5;
    public const DEFAULT_TIMEOUT_SECONDS = 30.0;
    public const DEFAULT_RETRY_BASE_DELAY_SECONDS = 0.25;
    public const DEFAULT_RETRY_MAX_DELAY_SECONDS = 10.0;

    private const MAX_ISSUER_CHARS = 120;
    private const MIN_LEGAL_YEAR = 1945;
    private const MAX_LEGAL_YEAR = 2100;
    private const MAX_WATCHLIST_LABEL_CHARS = 120;
    private const MAX_WATCHLIST_BATCH_ITEMS = 500;
    private const MAX_WATCHLIST_LIMIT = 500;
    private const MAX_WATCHLIST_OFFSET = 10_000;
    private const MAX_REINSTATEMENT_NOTICE_CHARS = 128;
    private const MAX_EVIDENCE_NOTE_CHARS = 4000;
    private const MAX_IMPACT_DOMAINS = 20;
    private const UUID_PATTERN = '/\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/i';
    private const ISO_DATE_PATTERN = '/\A([0-9]{4})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])\z/';
    private const DOCX_ACCEPT_HEADER = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/json';

    private string $apiKey;
    private string $baseUrl;
    private float $timeoutSeconds;
    private int $maxRetries;
    private float $retryBaseDelaySeconds;
    private float $retryMaxDelaySeconds;
    private string $userAgent;

    /** @var callable */
    private $transport;

    /** @var callable */
    private $sleep;

    /**
     * @param ?callable(string, string, array<string, string>, ?string, float): array{status: int, headers: array<string, string>, body: string} $transport
     * @param ?callable(float): void $sleep
     */
    public function __construct(
        #[\SensitiveParameter] string $apiKey,
        string $baseUrl = Version::DEFAULT_BASE_URL,
        float $timeoutSeconds = self::DEFAULT_TIMEOUT_SECONDS,
        int $maxRetries = self::DEFAULT_MAX_RETRIES,
        float $retryBaseDelaySeconds = self::DEFAULT_RETRY_BASE_DELAY_SECONDS,
        float $retryMaxDelaySeconds = self::DEFAULT_RETRY_MAX_DELAY_SECONDS,
        ?callable $transport = null,
        ?callable $sleep = null,
        string $userAgent = 'dos-law-php/' . Version::SDK_VERSION,
    ) {
        if (trim($apiKey) === '') {
            throw new \InvalidArgumentException('DosLawClient requires a non-empty apiKey (dos_sk_...)');
        }
        self::assertNoHeaderControlChars($apiKey, 'apiKey');
        self::assertNoHeaderControlChars($userAgent, 'userAgent');
        if (!is_finite($timeoutSeconds) || $timeoutSeconds <= 0.0) {
            throw new \InvalidArgumentException(sprintf('DosLawClient timeoutSeconds must be positive, got %s', (string) $timeoutSeconds));
        }

        self::validateRetryConfig($maxRetries, $retryBaseDelaySeconds, $retryMaxDelaySeconds);

        $this->apiKey = $apiKey;
        $this->baseUrl = self::validateEndpointUrl($baseUrl, 'baseUrl');
        $this->timeoutSeconds = $timeoutSeconds;
        $this->maxRetries = $maxRetries;
        $this->retryBaseDelaySeconds = $retryBaseDelaySeconds;
        $this->retryMaxDelaySeconds = $retryMaxDelaySeconds;
        $trimmedUA = trim($userAgent);
        $this->userAgent = $trimmedUA !== '' ? $trimmedUA : ('dos-law-php/' . Version::SDK_VERSION);
        $this->transport = $transport ?? fn (
            string $method,
            string $url,
            #[\SensitiveParameter] array $headers,
            ?string $body,
            float $timeout,
        ): array => self::sendHttpRequest($method, $url, $headers, $body, $timeout, [$this->apiKey]);
        $this->sleep = $sleep ?? static function (float $seconds): void {
            if ($seconds > 0.0) {
                usleep((int) round($seconds * 1_000_000));
            }
        };
    }

    /**
     * Prevent accidental API key disclosure in var_dump() or debug traces.
     *
     * @return array<string, mixed>
     */
    public function __debugInfo(): array
    {
        return [
            'apiKey' => '[REDACTED]',
            'baseUrl' => $this->baseUrl,
            'timeoutSeconds' => $this->timeoutSeconds,
            'maxRetries' => $this->maxRetries,
            'retryBaseDelaySeconds' => $this->retryBaseDelaySeconds,
            'retryMaxDelaySeconds' => $this->retryMaxDelaySeconds,
            'userAgent' => $this->userAgent,
        ];
    }

    // =========================================================================
    // 27 REST v1 Operations (20 Core Legal + 7 Business Risk) + OpenAPI Discovery
    // =========================================================================

    /**
     * GET /catalog — Browse and filter Vietnamese legal documents with facets.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function browseCatalog(array $params = []): array
    {
        $query = self::buildBrowseCatalogQuery($params);

        return $this->request('GET', '/catalog', $query, null, true);
    }

    /**
     * POST /search — Hybrid bitemporal Vietnamese legal search.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function searchLaws(array $params): array
    {
        $payload = self::buildSearchLawsPayload($params);

        return $this->request('POST', '/search', [], $payload, true);
    }

    /**
     * GET /article — Fetch exact clause/article by Canonical URI.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function getArticle(array $params): array
    {
        $nodeUri = self::requireNonEmptyString($params, 'node_uri', 'getArticle');
        $query = ['node_uri' => $nodeUri];
        $asOfDate = self::optionalTrimmedString($params['as_of_date'] ?? null);
        if ($asOfDate !== null) {
            $query['as_of_date'] = $asOfDate;
        }

        return $this->request('GET', '/article', $query, null, true);
    }

    /**
     * GET /as-of — Reconstruct point-in-time consolidated document view.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function getLawAsOf(array $params): array
    {
        $docUri = self::requireNonEmptyString($params, 'doc_uri', 'getLawAsOf');
        $asOfDate = self::requireNonEmptyString($params, 'as_of_date', 'getLawAsOf');
        $query = [
            'doc_uri' => $docUri,
            'as_of_date' => $asOfDate,
        ];
        $locale = self::validateLocale($params['locale'] ?? null);
        if ($locale !== null) {
            $query['locale'] = $locale;
        }

        return $this->request('GET', '/as-of', $query, null, true);
    }

    /**
     * POST /effectiveness — Deterministic point-in-time legal effectiveness check.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function checkEffectiveness(array $params): array
    {
        $uri = self::requireNonEmptyString($params, 'doc_uri_or_node_uri', 'checkEffectiveness');
        $asOfDate = self::requireNonEmptyString($params, 'as_of_date', 'checkEffectiveness');

        return $this->request('POST', '/effectiveness', [], [
            'doc_uri_or_node_uri' => $uri,
            'as_of_date' => $asOfDate,
        ], true);
    }

    /**
     * POST /compare — Structured clause-level diff between two legal dates.
     *
     * Response includes `diff_hunks` and optional Wave 2 word-level diff fields:
     * `word_diff_ops`, `amending_doc_number`, `amending_doc_uri`,
     * `amendment_effective_date`, and `prior_version_date`.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function compareVersions(array $params): array
    {
        $nodeUri = self::requireNonEmptyString($params, 'node_uri', 'compareVersions');
        $dateA = self::requireNonEmptyString($params, 'date_a', 'compareVersions');
        $dateB = self::requireNonEmptyString($params, 'date_b', 'compareVersions');

        return $this->request('POST', '/compare', [], [
            'node_uri' => $nodeUri,
            'date_a' => $dateA,
            'date_b' => $dateB,
        ], true);
    }

    /**
     * POST /related — Recursive temporal knowledge graph traversal.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function getRelatedLaws(array $params): array
    {
        $docUri = self::requireNonEmptyString($params, 'doc_uri', 'getRelatedLaws');
        $payload = ['doc_uri' => $docUri];

        if (isset($params['relation_types']) && is_array($params['relation_types'])) {
            $payload['relation_types'] = array_values($params['relation_types']);
        }
        if (array_key_exists('depth', $params) && $params['depth'] !== null) {
            if (!is_int($params['depth']) || $params['depth'] < 1) {
                throw new \InvalidArgumentException('doslaw: depth must be a positive integer');
            }
            $payload['depth'] = $params['depth'];
        }

        return $this->request('POST', '/related', [], $payload, true);
    }

    /**
     * POST /recent-changes — List newly published, amended, repealed, or upcoming changes.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function getRecentChanges(array $params): array
    {
        $sinceDate = self::requireNonEmptyString($params, 'since_date', 'getRecentChanges');
        $payload = ['since_date' => $sinceDate];

        if (isset($params['domains']) && is_array($params['domains'])) {
            $payload['domains'] = array_values($params['domains']);
        }
        $impactLevel = self::optionalTrimmedString($params['impact_level'] ?? null);
        if ($impactLevel !== null) {
            $payload['impact_level'] = $impactLevel;
        }

        return $this->request('POST', '/recent-changes', [], $payload, true);
    }

    /**
     * POST /wiki/topics — Fetch derived Legal Wiki synthesis by slug or query.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function getWikiTopic(array $params): array
    {
        $slugOrQuery = self::requireNonEmptyString($params, 'slug_or_query', 'getWikiTopic');
        $payload = ['slug_or_query' => $slugOrQuery];
        if (array_key_exists('include_stale', $params) && is_bool($params['include_stale'])) {
            $payload['include_stale'] = $params['include_stale'];
        }

        return $this->request('POST', '/wiki/topics', [], $payload, true);
    }

    /**
     * GET /wiki/topics/{slug} — Fetch derived Legal Wiki synthesis by exact slug.
     *
     * @param bool|array{include_stale?: bool}|null $options
     * @return array<string, mixed>
     */
    public function getWikiTopicBySlug(string $slug, bool|array|null $options = null): array
    {
        $cleanSlug = trim($slug);
        if ($cleanSlug === '') {
            throw new \InvalidArgumentException('DosLawClient::getWikiTopicBySlug requires a non-empty slug');
        }

        $includeStale = null;
        if (is_bool($options)) {
            $includeStale = $options;
        } elseif (is_array($options) && array_key_exists('include_stale', $options) && is_bool($options['include_stale'])) {
            $includeStale = $options['include_stale'];
        }

        $query = [];
        if ($includeStale !== null) {
            $query['include_stale'] = $includeStale ? 'true' : 'false';
        }

        return $this->request('GET', '/wiki/topics/' . rawurlencode($cleanSlug), $query, null, true);
    }

    /**
     * POST /citations/verify — Anti-hallucination citation verification.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function verifyCitation(array $params): array
    {
        $claimText = self::requireNonEmptyString($params, 'claim_text', 'verifyCitation');
        $citedDocNumber = self::requireNonEmptyString($params, 'cited_doc_number', 'verifyCitation');
        $payload = [
            'claim_text' => $claimText,
            'cited_doc_number' => $citedDocNumber,
        ];

        $citedArticle = self::optionalTrimmedString($params['cited_article'] ?? null);
        if ($citedArticle !== null) {
            $payload['cited_article'] = $citedArticle;
        }
        $asOfDate = self::optionalTrimmedString($params['as_of_date'] ?? null);
        if ($asOfDate !== null) {
            $payload['as_of_date'] = $asOfDate;
        }

        return $this->request('POST', '/citations/verify', [], $payload, true);
    }

    /**
     * POST /compliance/obligations — Query human-approved statutory compliance rules.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function checkObligations(array $params): array
    {
        $hasProfile = isset($params['entity_profile']) && is_array($params['entity_profile']) && $params['entity_profile'] !== [];
        $profileId = self::optionalTrimmedString($params['entity_profile_id'] ?? null);
        if (!$hasProfile && $profileId === null) {
            throw new \InvalidArgumentException(
                'DosLawClient::checkObligations requires either entity_profile or entity_profile_id'
            );
        }
        $periodYm = self::requireNonEmptyString($params, 'period_ym', 'checkObligations');

        $payload = ['period_ym' => $periodYm];
        if ($hasProfile) {
            $payload['entity_profile'] = $params['entity_profile'];
        }
        if ($profileId !== null) {
            $payload['entity_profile_id'] = $profileId;
        }

        return $this->request('POST', '/compliance/obligations', [], $payload, true);
    }

    /**
     * POST /compliance/impact — Deterministic before-vs-after regulatory impact assessment
     * correlating clause-level legal diffs between `date_a` and `date_b` with `human_approved`
     * compliance obligation deltas (always `human_review_required: true`).
     * Note: `tenant_org_id` is strictly server-bound and rejected if supplied.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function assessRegulatoryImpact(array $params): array
    {
        $payload = self::buildAssessRegulatoryImpactPayload($params);

        return $this->request('POST', '/compliance/impact', [], $payload, true);
    }

    /**
     * GET /case-law — Search official Vietnam Supreme People's Court precedents (Án lệ TANDTC)
     * by keyword, domain, status, year, or cited statutory doc_uri with facet counts.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function searchCaseLawPrecedents(array $input = []): array
    {
        $query = self::buildCaseLawSearchQuery($input);

        return $this->request('GET', '/case-law', $query, null, true);
    }

    /**
     * GET /case-law/{slug} — Fetch full details of an official Supreme People's Court precedent (Án lệ)
     * including situation summary, legal solution, full text, and linked statutory legal bases.
     *
     * @return array<string, mixed>
     */
    public function getCaseLawPrecedent(string $slug): array
    {
        $cleanSlug = self::validateCaseLawSlug($slug, 'getCaseLawPrecedent');

        return $this->request('GET', '/case-law/' . rawurlencode($cleanSlug), [], null, true);
    }

    /**
     * GET /templates — Search official Vietnamese legal templates and administrative forms
     * by keyword, domain, source_type, status, or as_of_date with pagination.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function listTemplates(array $input = []): array
    {
        $query = self::buildTemplatesSearchQuery($input);

        return $this->request('GET', '/templates', $query, null, true);
    }

    /**
     * GET /templates/{id} — Fetch full details of an official legal template by template ID
     * (`proc:...` or `app:...`), including preview text, legal bases, and official gov download URLs.
     *
     * @param array<string, mixed> $options
     * @return array<string, mixed>
     */
    public function getTemplateById(string $id, array $options = []): array
    {
        $cleanId = self::validateTemplateId($id, 'getTemplateById');
        $query = [];
        if (array_key_exists('as_of_date', $options) && $options['as_of_date'] !== null) {
            $query['as_of_date'] = self::requireIsoDate($options, 'as_of_date', 'getTemplateById');
        }

        return $this->request('GET', '/templates/' . rawurlencode($cleanId), $query, null, true);
    }

    /**
     * Alias for `getTemplateById` calling GET /templates/{id}.
     *
     * @param array<string, mixed> $options
     * @return array<string, mixed>
     */
    public function getTemplate(string $id, array $options = []): array
    {
        return $this->getTemplateById($id, $options);
    }

    /**
     * GET /templates/{id}/docx — Download a curated contract template as a raw OOXML `.docx` binary archive.
     *
     * Strictly validates `$id` as `curated:<slug>`, percent-encodes `$id` on the wire (`curated%3A...`),
     * preserves raw binary bytes without UTF-8 corruption, and parses JSON `LawApiException` on 4xx/5xx.
     *
     * @return array{
     *     data: string,
     *     content_type: string,
     *     content_disposition: string,
     *     filename: ?string,
     *     request_id: ?string
     * }
     */
    public function downloadTemplateDocx(string $id): array
    {
        $cleanId = self::validateCuratedTemplateId($id, 'downloadTemplateDocx');
        $resp = $this->requestBinary(
            'GET',
            '/templates/' . rawurlencode($cleanId) . '/docx',
            [],
            self::DOCX_ACCEPT_HEADER,
            true,
        );
        $respHeaders = $resp['headers'];
        $contentDisposition = $respHeaders['content-disposition'] ?? '';
        $requestId = isset($respHeaders['x-request-id']) && $respHeaders['x-request-id'] !== ''
            ? $respHeaders['x-request-id']
            : null;

        return [
            'data' => $resp['body'],
            'content_type' => $respHeaders['content-type'] ?? '',
            'content_disposition' => $contentDisposition,
            'filename' => self::parseContentDispositionFilename($contentDisposition),
            'request_id' => $requestId,
        ];
    }

    /**
     * GET /hs-codes — Search Vietnam HS nomenclature codes (2/4/6/8-digit) with MFN and best
     * preferential FTA tariff summaries.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function searchHsCodes(array $params = []): array
    {
        $query = self::buildHsCodeSearchQuery($params);

        return $this->request('GET', '/hs-codes', $query, null, true);
    }

    /**
     * GET /hs-codes/{code} — Fetch full HS code hierarchy breadcrumb, child subheadings,
     * and point-in-time MFN/FTA/VAT/SCT tariff rates.
     *
     * @param array<string, mixed> $options
     * @return array<string, mixed>
     */
    public function getHsCodeDetail(string $code, array $options = []): array
    {
        $cleanCode = self::requireNormalizedHsCode($code, 'getHsCodeDetail');
        $query = [];
        if (array_key_exists('regime', $options) && $options['regime'] !== null) {
            $query['regime'] = self::validateHsTariffRegime($options['regime'], 'getHsCodeDetail');
        }
        if (array_key_exists('as_of', $options) && $options['as_of'] !== null) {
            $query['as_of'] = self::requireIsoDate($options, 'as_of', 'getHsCodeDetail');
        }

        return $this->request('GET', '/hs-codes/' . $cleanCode, $query, null, true);
    }

    /**
     * POST /hs-codes/calculate — Deterministic Vietnam import duty, SCT, VAT, and landed cost
     * estimator with statutory Decree provenance.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function calculateHsTariff(array $params): array
    {
        $payload = self::buildHsTariffCalculatePayload($params);

        return $this->request('POST', '/hs-codes/calculate', [], $payload, true);
    }

    /**
     * GET /procedures — Search official Vietnam National Public Service Portal (DVCQG)
     * administrative procedures (TTHC) with optional level, agency, category, and full-process filters.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function searchProcedures(array $params = []): array
    {
        $query = self::buildProcedureSearchQuery($params);

        return $this->request('GET', '/procedures', $query, null, true);
    }

    /**
     * GET /procedures/{codeOrSlug} — Fetch full details of an official DVCQG administrative
     * procedure (TTHC) including execution steps, dossier components, attachments, and
     * point-in-time legal-basis drift alerts.
     *
     * @param array<string, mixed> $options
     * @return array<string, mixed>
     */
    public function getProcedure(string $codeOrSlug, array $options = []): array
    {
        $cleanCode = self::validateProcedureCodeOrSlug($codeOrSlug, 'getProcedure');
        $query = [];
        if (array_key_exists('as_of_date', $options) && $options['as_of_date'] !== null) {
            $query['as_of_date'] = self::requireIsoDate($options, 'as_of_date', 'getProcedure');
        }

        return $this->request('GET', '/procedures/' . $cleanCode, $query, null, true);
    }

    /**
     * POST /watch/subscriptions — Create a Legal Watch subscription (non-retryable).
     * Supports `domains`, `doc_uris`-only, `subscription_scope` (`legal | business_risk_mst | both`),
     * `delivery_mode` (`in_app_only | webhook`), and optional/nullable HTTPS `webhook_url`.
     * Note: `tenant_org_id` is strictly server-bound and rejected if supplied.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function subscribeChanges(array $params): array
    {
        $payload = self::buildSubscribeChangesPayload($params);

        return $this->request('POST', '/watch/subscriptions', [], $payload, false);
    }

    /**
     * GET /watch/subscriptions — List active Legal Watch webhook subscriptions.
     *
     * @return array<string, mixed>
     */
    public function listWatchSubscriptions(): array
    {
        return $this->request('GET', '/watch/subscriptions', [], null, true);
    }

    /**
     * DELETE /watch/subscriptions/{id} — Delete a Legal Watch subscription by UUID.
     *
     * @return array<string, mixed>
     */
    public function deleteWatchSubscription(string $subscriptionId): array
    {
        $cleanId = trim($subscriptionId);
        if ($cleanId === '') {
            throw new \InvalidArgumentException('DosLawClient::deleteWatchSubscription requires a non-empty subscriptionId');
        }

        return $this->request('DELETE', '/watch/subscriptions/' . rawurlencode($cleanId), [], null, true);
    }

    /**
     * POST /feedback — Submit practitioner legal feedback (non-retryable).
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function submitFeedback(array $params): array
    {
        $category = self::requireNonEmptyString($params, 'category', 'submitFeedback');
        $summary = self::requireNonEmptyString($params, 'summary', 'submitFeedback');

        $payload = [
            'category' => $category,
            'summary' => $summary,
        ];
        foreach (['node_uri', 'doc_number', 'as_of_date', 'official_reference_url', 'practitioner_role'] as $optKey) {
            $val = self::optionalTrimmedString($params[$optKey] ?? null);
            if ($val !== null) {
                $payload[$optKey] = $val;
            }
        }

        return $this->request('POST', '/feedback', [], $payload, false);
    }

    /**
     * GET /annotations — List tenant-isolated legal bookmarks, notes, and watchlists.
     *
     * @return list<array<string, mixed>>
     */
    public function listAnnotations(): array
    {
        return $this->request('GET', '/annotations', [], null, true);
    }

    /**
     * POST /annotations — Create a tenant-isolated annotation (non-retryable).
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function createAnnotation(array $params): array
    {
        $kind = self::requireNonEmptyString($params, 'kind', 'createAnnotation');
        $nodeUri = self::requireNonEmptyString($params, 'node_uri', 'createAnnotation');
        $title = self::requireNonEmptyString($params, 'title', 'createAnnotation');

        $payload = [
            'kind' => $kind,
            'node_uri' => $nodeUri,
            'title' => $title,
        ];
        $noteBody = self::optionalTrimmedString($params['note_body'] ?? null);
        if ($noteBody !== null) {
            $payload['note_body'] = $noteBody;
        }

        return $this->request('POST', '/annotations', [], $payload, false);
    }

    /**
     * DELETE /annotations/{id} — Delete a tenant-isolated annotation by UUID.
     *
     * @return array<string, mixed>
     */
    public function deleteAnnotation(string $annotationId): array
    {
        $cleanId = trim($annotationId);
        if ($cleanId === '') {
            throw new \InvalidArgumentException('DosLawClient::deleteAnnotation requires a non-empty annotationId');
        }

        return $this->request('DELETE', '/annotations/' . rawurlencode($cleanId), [], null, true);
    }

    /**
     * GET /entitlements — Fetch authenticated caller's commercial tier, MST watchlist plan, cap, and write capability.
     *
     * @return array<string, mixed>
     */
    public function getEntitlements(): array
    {
        return $this->request('GET', '/entitlements', [], null, true);
    }

    /**
     * POST /risk/lookup — Look up Vietnamese taxpayer registration status (MST/HKD) and public risk bulletins.
     * Strictly transmits `tax_code` in the JSON POST body (never in a GET query string).
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function checkBusinessRisk(array $params): array
    {
        $payload = self::buildCheckBusinessRiskPayload($params);

        return $this->request('POST', '/risk/lookup', [], $payload, true);
    }

    /**
     * POST /risk/invoice-check — Evaluate point-in-time Vietnamese e-invoice vendor legal risk.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function checkInvoiceVendorRisk(array $params): array
    {
        $payload = self::buildCheckInvoiceVendorRiskPayload($params);

        return $this->request('POST', '/risk/invoice-check', [], $payload, true);
    }

    /**
     * GET /risk/watchlist — List watched Vietnamese taxpayer codes (MSTs) with pagination.
     *
     * @param array{limit?: int, offset?: int} $query
     * @return array<string, mixed>
     */
    public function listMstWatchlist(array $query = []): array
    {
        $q = [];
        if (array_key_exists('limit', $query) && $query['limit'] !== null) {
            if (!is_int($query['limit']) || $query['limit'] < 1 || $query['limit'] > self::MAX_WATCHLIST_LIMIT) {
                throw new \InvalidArgumentException(
                    sprintf('doslaw: listMstWatchlist limit must be an integer between 1 and %d', self::MAX_WATCHLIST_LIMIT)
                );
            }
            $q['limit'] = (string) $query['limit'];
        }
        if (array_key_exists('offset', $query) && $query['offset'] !== null) {
            if (!is_int($query['offset']) || $query['offset'] < 0 || $query['offset'] > self::MAX_WATCHLIST_OFFSET) {
                throw new \InvalidArgumentException(
                    sprintf('doslaw: listMstWatchlist offset must be an integer between 0 and %d', self::MAX_WATCHLIST_OFFSET)
                );
            }
            $q['offset'] = (string) $query['offset'];
        }

        return $this->request('GET', '/risk/watchlist', $q, null, true);
    }

    /**
     * POST /risk/watchlist — Add one or more Vietnamese tax codes to the MST Watchlist (non-retryable).
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function addMstWatchlist(array $params): array
    {
        $rawItems = $params['items'] ?? null;
        if (!is_array($rawItems) || $rawItems === [] || count($rawItems) > self::MAX_WATCHLIST_BATCH_ITEMS) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: addMstWatchlist requires 1 to %d items', self::MAX_WATCHLIST_BATCH_ITEMS)
            );
        }

        $items = [];
        foreach ($rawItems as $idx => $item) {
            if (!is_array($item)) {
                throw new \InvalidArgumentException(sprintf('doslaw: addMstWatchlist items[%s] must be an array', (string) $idx));
            }
            $taxCode = self::requireTaxCode($item, 'tax_code', 'addMstWatchlist');
            $normalizedItem = ['tax_code' => $taxCode];
            if (array_key_exists('label', $item)) {
                if ($item['label'] === null) {
                    $normalizedItem['label'] = null;
                } elseif (is_string($item['label'])) {
                    $cleanLabel = trim($item['label']);
                    if ($cleanLabel === '' || self::utf8Length($cleanLabel) > self::MAX_WATCHLIST_LABEL_CHARS) {
                        throw new \InvalidArgumentException(
                            sprintf('doslaw: addMstWatchlist label must be 1 to %d characters', self::MAX_WATCHLIST_LABEL_CHARS)
                        );
                    }
                    $normalizedItem['label'] = $cleanLabel;
                } else {
                    throw new \InvalidArgumentException('doslaw: addMstWatchlist label must be a string or null');
                }
            }
            $items[] = $normalizedItem;
        }

        $payload = ['items' => $items];
        if (array_key_exists('subscription_id', $params) && $params['subscription_id'] !== null) {
            $payload['subscription_id'] = self::requireUuid($params['subscription_id'], 'subscription_id', 'addMstWatchlist');
        }

        return $this->request('POST', '/risk/watchlist', [], $payload, false);
    }

    /**
     * DELETE /risk/watchlist/{id} — Remove a single MST Watchlist item by UUID.
     *
     * @return array<string, mixed>
     */
    public function deleteMstWatchlistItem(string $itemId): array
    {
        $cleanId = self::requireUuid($itemId, 'itemId', 'deleteMstWatchlistItem');

        return $this->request('DELETE', '/risk/watchlist/' . rawurlencode($cleanId), [], null, true);
    }

    /**
     * POST /risk/corrections — Submit a right-of-correction request for a Business Risk record (non-retryable).
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function createBusinessRiskCorrection(array $params): array
    {
        $taxCode = self::requireTaxCode($params, 'tax_code', 'createBusinessRiskCorrection');
        $evidenceNote = self::requireNonEmptyString($params, 'evidence_note', 'createBusinessRiskCorrection');
        if (self::utf8Length($evidenceNote) > self::MAX_EVIDENCE_NOTE_CHARS) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: createBusinessRiskCorrection evidence_note must be at most %d characters', self::MAX_EVIDENCE_NOTE_CHARS)
            );
        }

        $payload = [
            'tax_code' => $taxCode,
            'evidence_note' => $evidenceNote,
        ];

        if (array_key_exists('target_record_id', $params)) {
            $payload['target_record_id'] = $params['target_record_id'] === null
                ? null
                : self::requireUuid($params['target_record_id'], 'target_record_id', 'createBusinessRiskCorrection');
        }

        if (array_key_exists('reinstatement_notice_number', $params)) {
            if ($params['reinstatement_notice_number'] === null) {
                $payload['reinstatement_notice_number'] = null;
            } elseif (is_string($params['reinstatement_notice_number'])) {
                $cleanNotice = trim($params['reinstatement_notice_number']);
                if ($cleanNotice === '' || self::utf8Length($cleanNotice) > self::MAX_REINSTATEMENT_NOTICE_CHARS) {
                    throw new \InvalidArgumentException(
                        sprintf('doslaw: createBusinessRiskCorrection reinstatement_notice_number must be 1 to %d characters', self::MAX_REINSTATEMENT_NOTICE_CHARS)
                    );
                }
                $payload['reinstatement_notice_number'] = $cleanNotice;
            } else {
                throw new \InvalidArgumentException('doslaw: createBusinessRiskCorrection reinstatement_notice_number must be a string or null');
            }
        }

        return $this->request('POST', '/risk/corrections', [], $payload, false);
    }

    /**
     * GET /openapi.json — Fetch the live OpenAPI 3.1 specification document.
     *
     * @return array<string, mixed>
     */
    public function getOpenApiSpec(): array
    {
        return $this->request('GET', '/openapi.json', [], null, true);
    }

    // =========================================================================
    // Shared Validation, Retry, and Transport Helpers (also used by MCP client)
    // =========================================================================

    /**
     * Validate an API or MCP endpoint URL: requires https:// for non-loopback hosts,
     * allows http:// only for loopback hosts (localhost, 127.0.0.1, ::1).
     */
    public static function validateEndpointUrl(string $rawUrl, string $fieldName): string
    {
        $trimmed = trim($rawUrl);
        if ($trimmed === '') {
            throw new \InvalidArgumentException(sprintf('doslaw: %s must not be empty', $fieldName));
        }
        if (preg_match('/[\s\r\n\t]/', $trimmed) === 1) {
            throw new \InvalidArgumentException(sprintf('doslaw: %s must not contain whitespace', $fieldName));
        }

        $parsed = parse_url($trimmed);
        if (!is_array($parsed)) {
            throw new \InvalidArgumentException(sprintf('doslaw: invalid %s', $fieldName));
        }
        if (isset($parsed['user']) || isset($parsed['pass'])) {
            throw new \InvalidArgumentException(sprintf('doslaw: %s must not include embedded credentials', $fieldName));
        }
        if (isset($parsed['query']) || isset($parsed['fragment'])) {
            throw new \InvalidArgumentException(sprintf('doslaw: %s must not include query parameters or fragments', $fieldName));
        }

        $host = $parsed['host'] ?? '';
        if ($host === '') {
            throw new \InvalidArgumentException(sprintf('doslaw: %s must include a host', $fieldName));
        }

        if (isset($parsed['port'])) {
            $port = (int) $parsed['port'];
            if ($port < 1 || $port > 65535) {
                throw new \InvalidArgumentException(sprintf('doslaw: invalid port in %s', $fieldName));
            }
        }

        $scheme = strtolower((string) ($parsed['scheme'] ?? ''));
        if ($scheme === 'https') {
            // Always allowed.
        } elseif ($scheme === 'http') {
            if (!self::isLoopbackHost($host)) {
                throw new \InvalidArgumentException(
                    sprintf('doslaw: %s must use https:// for non-loopback hosts (got %s)', $fieldName, $host)
                );
            }
        } else {
            throw new \InvalidArgumentException(
                sprintf('doslaw: %s must use https:// (got scheme %s)', $fieldName, $scheme)
            );
        }

        return rtrim($trimmed, '/');
    }

    public static function isLoopbackHost(string $host): bool
    {
        $unwrapped = trim($host, '[]');
        if (strcasecmp($unwrapped, 'localhost') === 0) {
            return true;
        }
        $packed = @inet_pton($unwrapped);
        if ($packed === false) {
            return false;
        }
        if (strlen($packed) === 4) {
            return ord($packed[0]) === 127;
        }
        if (strlen($packed) === 16) {
            return $packed === str_repeat("\x00", 15) . "\x01";
        }

        return false;
    }

    public static function validateRetryConfig(int $maxRetries, float $baseDelaySeconds, float $maxDelaySeconds): void
    {
        if ($maxRetries < 0 || $maxRetries > self::MAX_ALLOWED_RETRIES) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: maxRetries must be between 0 and %d', self::MAX_ALLOWED_RETRIES)
            );
        }
        if (!is_finite($baseDelaySeconds) || $baseDelaySeconds < 0.0) {
            throw new \InvalidArgumentException('doslaw: retryBaseDelaySeconds must be non-negative and finite');
        }
        if (!is_finite($maxDelaySeconds) || $maxDelaySeconds < 0.0) {
            throw new \InvalidArgumentException('doslaw: retryMaxDelaySeconds must be non-negative and finite');
        }
    }

    public static function computeRetryDelaySeconds(
        int $attempt,
        ?int $retryAfterSeconds,
        float $baseDelaySeconds,
        float $maxDelaySeconds,
    ): ?float {
        if ($retryAfterSeconds !== null) {
            return $retryAfterSeconds > $maxDelaySeconds ? null : (float) $retryAfterSeconds;
        }

        return min($baseDelaySeconds * (2 ** $attempt), $maxDelaySeconds);
    }

    /**
     * @param array<string, string> $headers Lowercased header map
     */
    public static function parseRetryAfterHeader(array $headers): ?int
    {
        $raw = null;
        foreach ($headers as $k => $v) {
            if (strtolower((string) $k) === 'retry-after') {
                $raw = trim((string) $v);
                break;
            }
        }
        if ($raw === null || preg_match('/^[0-9]+\z/', $raw) !== 1) {
            return null;
        }
        $val = filter_var($raw, FILTER_VALIDATE_INT);

        return ($val !== false && $val >= 0) ? (int) $val : null;
    }

    public static function validateLocale(mixed $locale): ?string
    {
        $cleaned = self::optionalTrimmedString($locale);
        if ($cleaned === null) {
            return null;
        }
        if (!in_array($cleaned, Constants::LEGAL_LOCALES, true)) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: invalid locale %s (must be vi or en)', $cleaned)
            );
        }

        return $cleaned;
    }

    /**
     * Validate and build normalized payload for SearchLaws (shared by REST and MCP).
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public static function buildSearchLawsPayload(array $params): array
    {
        $query = $params['query'] ?? null;
        if (!is_string($query) || trim($query) === '') {
            throw new \InvalidArgumentException('doslaw: searchLaws requires a non-empty query');
        }

        [$scope, $province] = self::validateJurisdictionFilter(
            $params['scope'] ?? null,
            $params['province'] ?? null,
        );
        [$docType, $status, $issuer, $year, $searchIn] = self::validateAdvancedFilters(
            $params['doc_type'] ?? null,
            $params['status'] ?? null,
            $params['issuer'] ?? null,
            $params['year'] ?? null,
            $params['search_in'] ?? null,
        );

        $limit = $params['limit'] ?? null;
        if ($limit !== null) {
            if (!is_int($limit) || $limit < 1) {
                throw new \InvalidArgumentException('doslaw: limit must be a positive integer');
            }
        }

        $payload = ['query' => $query];
        if (isset($params['domains']) && is_array($params['domains'])) {
            $payload['domains'] = array_values($params['domains']);
        }
        $asOfDate = self::optionalTrimmedString($params['as_of_date'] ?? null);
        if ($asOfDate !== null) {
            $payload['as_of_date'] = $asOfDate;
        }
        $minTier = self::optionalTrimmedString($params['min_tier'] ?? null);
        if ($minTier !== null) {
            if (!in_array($minTier, Constants::QUALITY_TIERS, true)) {
                throw new \InvalidArgumentException(sprintf('doslaw: invalid min_tier %s', $minTier));
            }
            $payload['min_tier'] = $minTier;
        }
        if ($limit !== null) {
            $payload['limit'] = $limit;
        }
        if ($scope !== null) {
            $payload['scope'] = $scope;
        }
        if ($province !== null) {
            $payload['province'] = $province;
        }
        if ($docType !== null) {
            $payload['doc_type'] = $docType;
        }
        if ($status !== null) {
            $payload['status'] = $status;
        }
        if ($issuer !== null) {
            $payload['issuer'] = $issuer;
        }
        if ($year !== null) {
            $payload['year'] = $year;
        }
        if ($searchIn !== null) {
            $payload['search_in'] = $searchIn;
        }

        return $payload;
    }

    /**
     * Validate and build query parameters for GET /catalog.
     *
     * @param array<string, mixed> $params
     * @return array<string, string>
     */
    public static function buildBrowseCatalogQuery(array $params): array
    {
        [$scope, $province] = self::validateJurisdictionFilter(
            $params['scope'] ?? null,
            $params['province'] ?? null,
        );
        [$docType, $status, $issuer, $year] = self::validateAdvancedFilters(
            $params['doc_type'] ?? null,
            $params['status'] ?? null,
            $params['issuer'] ?? null,
            $params['year'] ?? null,
            null,
        );

        $sort = self::optionalTrimmedString($params['sort'] ?? null);
        if ($sort !== null && !in_array($sort, Constants::BROWSE_CATALOG_SORTS, true)) {
            throw new \InvalidArgumentException(sprintf('doslaw: invalid sort %s', $sort));
        }

        $page = $params['page'] ?? null;
        if ($page !== null && (!is_int($page) || $page < 1)) {
            throw new \InvalidArgumentException('doslaw: page must be a positive integer');
        }
        $limit = $params['limit'] ?? null;
        if ($limit !== null && (!is_int($limit) || $limit < 1)) {
            throw new \InvalidArgumentException('doslaw: limit must be a positive integer');
        }

        $searchQuery = null;
        if (array_key_exists('q', $params) && $params['q'] !== null) {
            if (!is_string($params['q'])) {
                throw new \InvalidArgumentException('doslaw: catalog query q must be a string or null');
            }
            $trimmedQ = trim($params['q']);
            if ($trimmedQ !== '') {
                if (self::utf8Length($trimmedQ) > Constants::CATALOG_QUERY_MAX_LENGTH) {
                    throw new \InvalidArgumentException(
                        sprintf('doslaw: catalog query q must be at most %d characters', Constants::CATALOG_QUERY_MAX_LENGTH)
                    );
                }
                $searchQuery = $trimmedQ;
            }
        }

        $q = [];
        if ($searchQuery !== null) {
            $q['q'] = $searchQuery;
        }
        $domain = self::optionalTrimmedString($params['domain'] ?? null);
        if ($domain !== null) {
            $q['domain'] = $domain;
        }
        if ($docType !== null) {
            $q['doc_type'] = $docType;
        }
        $asOfDate = self::optionalTrimmedString($params['as_of_date'] ?? null);
        if ($asOfDate !== null) {
            $q['as_of_date'] = $asOfDate;
        }
        if ($status !== null) {
            $q['status'] = $status;
        }
        if ($issuer !== null) {
            $q['issuer'] = $issuer;
        }
        if ($year !== null) {
            $q['year'] = (string) $year;
        }
        if ($sort !== null) {
            $q['sort'] = $sort;
        }
        if ($page !== null) {
            $q['page'] = (string) $page;
        }
        if ($limit !== null) {
            $q['limit'] = (string) $limit;
        }
        if ($scope !== null) {
            $q['scope'] = $scope;
        }
        if ($province !== null) {
            $q['province'] = $province;
        }

        return $q;
    }

    /**
     * Validate and normalize a Supreme Court precedent slug.
     */
    public static function validateCaseLawSlug(string $slug, string $method = 'getCaseLawPrecedent'): string
    {
        $trimmed = trim($slug);
        if (!Uri::isValidCaseLawSlug($trimmed)) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: %s requires a valid lowercase kebab-case slug (1..160 ASCII chars)', $method)
            );
        }

        return $trimmed;
    }

    /**
     * Validate and build normalized payload for case-law search (shared by REST and MCP).
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public static function buildCaseLawSearchPayload(array $input = []): array
    {
        $payload = [];

        if (array_key_exists('q', $input) && $input['q'] !== null) {
            if (!is_string($input['q'])) {
                throw new \InvalidArgumentException('doslaw: case-law search q must be a string');
            }
            $q = trim($input['q']);
            if ($q === '' || self::utf8Length($q) > 300) {
                throw new \InvalidArgumentException('doslaw: case-law search q must be between 1 and 300 characters');
            }
            $payload['q'] = $q;
        }

        if (array_key_exists('domain', $input) && $input['domain'] !== null) {
            if (!is_string($input['domain'])) {
                throw new \InvalidArgumentException('doslaw: case-law search domain must be a string');
            }
            $domain = trim($input['domain']);
            if (!in_array($domain, Constants::CASE_LAW_DOMAINS, true)) {
                throw new \InvalidArgumentException(sprintf('doslaw: invalid case-law domain %s', $domain));
            }
            $payload['domain'] = $domain;
        }

        if (array_key_exists('status', $input) && $input['status'] !== null) {
            if (!is_string($input['status'])) {
                throw new \InvalidArgumentException('doslaw: case-law search status must be a string');
            }
            $status = trim($input['status']);
            if (!in_array($status, Constants::CASE_LAW_STATUSES, true)) {
                throw new \InvalidArgumentException(sprintf('doslaw: invalid case-law status %s', $status));
            }
            $payload['status'] = $status;
        }

        if (array_key_exists('year', $input) && $input['year'] !== null) {
            if (!is_int($input['year']) || $input['year'] < 2000 || $input['year'] > 2100) {
                throw new \InvalidArgumentException('doslaw: case-law search year must be an integer between 2000 and 2100');
            }
            $payload['year'] = $input['year'];
        }

        if (array_key_exists('doc_uri', $input) && $input['doc_uri'] !== null) {
            if (!is_string($input['doc_uri'])) {
                throw new \InvalidArgumentException('doslaw: case-law search doc_uri must be a string');
            }
            $docUri = trim($input['doc_uri']);
            if (!Uri::isValidDocumentUri($docUri)) {
                throw new \InvalidArgumentException('doslaw: case-law search doc_uri must be a valid canonical document URI');
            }
            $payload['doc_uri'] = $docUri;
        }

        if (array_key_exists('page', $input) && $input['page'] !== null) {
            if (!is_int($input['page']) || $input['page'] < 1 || $input['page'] > 200) {
                throw new \InvalidArgumentException('doslaw: case-law search page must be an integer between 1 and 200');
            }
            $payload['page'] = $input['page'];
        }

        if (array_key_exists('limit', $input) && $input['limit'] !== null) {
            if (!is_int($input['limit']) || $input['limit'] < 1 || $input['limit'] > 50) {
                throw new \InvalidArgumentException('doslaw: case-law search limit must be an integer between 1 and 50');
            }
            $payload['limit'] = $input['limit'];
        }

        return $payload;
    }

    /**
     * Validate and build query parameters for GET /case-law.
     *
     * @param array<string, mixed> $input
     * @return array<string, string>
     */
    public static function buildCaseLawSearchQuery(array $input = []): array
    {
        $payload = self::buildCaseLawSearchPayload($input);
        $query = [];
        foreach ($payload as $key => $value) {
            $query[$key] = (string) $value;
        }

        return $query;
    }

    /**
     * Validate and normalize an Official or Curated Legal Template ID (`proc:...`, `app:...`, or `curated:...`).
     */
    public static function validateTemplateId(string $id, string $method = 'getTemplateById'): string
    {
        $trimmed = trim($id);
        if (!Uri::isValidTemplateId($trimmed)) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: %s requires a valid template id (proc:..., app:..., or curated:...)', $method)
            );
        }

        return $trimmed;
    }

    /**
     * Validate and normalize a Curated Contract Template ID (`curated:<slug>`, 9..128 chars).
     */
    public static function validateCuratedTemplateId(string $id, string $method = 'downloadTemplateDocx'): string
    {
        $trimmed = trim($id);
        if (!Uri::isValidCuratedTemplateId($trimmed)) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: %s requires a valid curated template id (curated:<slug>, 9..128 chars)', $method)
            );
        }

        return $trimmed;
    }

    /**
     * Validate and build normalized payload for templates search (shared by REST and MCP).
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public static function buildTemplatesSearchPayload(array $input = []): array
    {
        $payload = [];

        if (array_key_exists('q', $input) && $input['q'] !== null) {
            if (!is_string($input['q'])) {
                throw new \InvalidArgumentException('doslaw: templates search q must be a string');
            }
            $q = trim($input['q']);
            if ($q === '' || self::utf8Length($q) > 200) {
                throw new \InvalidArgumentException('doslaw: templates search q must be between 1 and 200 characters');
            }
            $payload['q'] = $q;
        }

        if (array_key_exists('domain', $input) && $input['domain'] !== null) {
            if (!is_string($input['domain'])) {
                throw new \InvalidArgumentException('doslaw: templates search domain must be a string');
            }
            $domain = trim($input['domain']);
            if ($domain === '' || self::utf8Length($domain) > 160) {
                throw new \InvalidArgumentException('doslaw: templates search domain must be between 1 and 160 characters');
            }
            $payload['domain'] = $domain;
        }

        if (array_key_exists('source_type', $input) && $input['source_type'] !== null) {
            if (!is_string($input['source_type'])) {
                throw new \InvalidArgumentException('doslaw: templates search source_type must be a string');
            }
            $sourceType = trim($input['source_type']);
            if (!in_array($sourceType, Constants::TEMPLATE_SOURCE_FILTERS, true)) {
                throw new \InvalidArgumentException(sprintf('doslaw: invalid template source_type %s', $sourceType));
            }
            $payload['source_type'] = $sourceType;
        }

        if (array_key_exists('status', $input) && $input['status'] !== null) {
            if (!is_string($input['status'])) {
                throw new \InvalidArgumentException('doslaw: templates search status must be a string');
            }
            $status = trim($input['status']);
            if (!in_array($status, Constants::TEMPLATE_STATUS_FILTERS, true)) {
                throw new \InvalidArgumentException(sprintf('doslaw: invalid template status %s', $status));
            }
            $payload['status'] = $status;
        }

        if (array_key_exists('as_of_date', $input) && $input['as_of_date'] !== null) {
            $payload['as_of_date'] = self::requireIsoDate($input, 'as_of_date', 'listTemplates');
        }

        if (array_key_exists('page', $input) && $input['page'] !== null) {
            if (!is_int($input['page']) || $input['page'] < 1 || $input['page'] > 1000) {
                throw new \InvalidArgumentException('doslaw: templates search page must be an integer between 1 and 1000');
            }
            $payload['page'] = $input['page'];
        }

        if (array_key_exists('limit', $input) && $input['limit'] !== null) {
            if (!is_int($input['limit']) || $input['limit'] < 1 || $input['limit'] > 100) {
                throw new \InvalidArgumentException('doslaw: templates search limit must be an integer between 1 and 100');
            }
            $payload['limit'] = $input['limit'];
        }

        return $payload;
    }

    /**
     * Validate and build query parameters for GET /templates.
     *
     * @param array<string, mixed> $input
     * @return array<string, string>
     */
    public static function buildTemplatesSearchQuery(array $input = []): array
    {
        $payload = self::buildTemplatesSearchPayload($input);
        $query = [];
        foreach ($payload as $key => $value) {
            $query[$key] = (string) $value;
        }

        return $query;
    }

    /**
     * Validate and build normalized payload for MCP `get_template`.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public static function buildGetTemplatePayload(array $input): array
    {
        $rawId = $input['id'] ?? null;
        if (!is_string($rawId)) {
            throw new \InvalidArgumentException('doslaw: MCP getTemplate requires a string id');
        }
        $cleanId = self::validateTemplateId($rawId, 'MCP getTemplate');
        $payload = ['id' => $cleanId];
        if (array_key_exists('as_of_date', $input) && $input['as_of_date'] !== null) {
            $payload['as_of_date'] = self::requireIsoDate($input, 'as_of_date', 'MCP getTemplate');
        }

        return $payload;
    }

    /**
     * Validate and normalize an HS code input or throw InvalidArgumentException.
     */
    public static function requireNormalizedHsCode(mixed $raw, string $method): string
    {
        if (!is_string($raw)) {
            throw new \InvalidArgumentException(sprintf('doslaw: %s requires a string HS code', $method));
        }
        $normalized = Uri::normalizeHsCodeInput($raw);
        if ($normalized === null) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: %s invalid HS code (must normalize to 2, 4, 6, or 8 ASCII digits)', $method)
            );
        }

        return $normalized;
    }

    private static function validateHsTariffRegime(mixed $raw, string $method): string
    {
        if (!is_string($raw)) {
            throw new \InvalidArgumentException(sprintf('doslaw: %s regime must be a string', $method));
        }
        $clean = trim($raw);
        if (!in_array($clean, Constants::HS_TARIFF_REGIMES, true)) {
            throw new \InvalidArgumentException(sprintf('doslaw: %s invalid HS tariff regime %s', $method, $clean));
        }

        return $clean;
    }

    private static function validateHsTariffCurrency(mixed $raw, string $method): string
    {
        if (!is_string($raw)) {
            throw new \InvalidArgumentException(sprintf('doslaw: %s currency must be a string', $method));
        }
        $clean = trim($raw);
        if (!in_array($clean, Constants::HS_TARIFF_CURRENCIES, true)) {
            throw new \InvalidArgumentException(sprintf('doslaw: %s invalid HS tariff currency %s (must be VND or USD)', $method, $clean));
        }

        return $clean;
    }

    /**
     * Validate and build normalized payload for GET /hs-codes and MCP `search_hs_codes`.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public static function buildHsCodeSearchPayload(array $input = []): array
    {
        $payload = [];

        if (array_key_exists('q', $input) && $input['q'] !== null) {
            if (!is_string($input['q'])) {
                throw new \InvalidArgumentException('doslaw: HS code search q must be a string');
            }
            $q = trim($input['q']);
            if ($q === '' || self::utf8Length($q) > 200) {
                throw new \InvalidArgumentException('doslaw: HS code search q must be between 1 and 200 characters');
            }
            $payload['q'] = $q;
        }

        if (array_key_exists('chapter', $input) && $input['chapter'] !== null) {
            if (!is_string($input['chapter'])) {
                throw new \InvalidArgumentException('doslaw: HS code search chapter must be a string');
            }
            $chapter = trim($input['chapter']);
            if (!Uri::isValidHsChapter($chapter)) {
                throw new \InvalidArgumentException('doslaw: HS code search chapter must be a 2-digit ASCII string');
            }
            $payload['chapter'] = $chapter;
        }

        if (array_key_exists('level', $input) && $input['level'] !== null) {
            if (!is_int($input['level']) || !in_array($input['level'], Constants::HS_CODE_LEVELS, true)) {
                throw new \InvalidArgumentException('doslaw: HS code search level must be 2, 4, 6, or 8');
            }
            $payload['level'] = $input['level'];
        }

        if (array_key_exists('regime', $input) && $input['regime'] !== null) {
            $payload['regime'] = self::validateHsTariffRegime($input['regime'], 'searchHsCodes');
        }

        if (array_key_exists('as_of', $input) && $input['as_of'] !== null) {
            $payload['as_of'] = self::requireIsoDate($input, 'as_of', 'searchHsCodes');
        }

        if (array_key_exists('page', $input) && $input['page'] !== null) {
            if (!is_int($input['page']) || $input['page'] < 1 || $input['page'] > 200) {
                throw new \InvalidArgumentException('doslaw: HS code search page must be an integer between 1 and 200');
            }
            $payload['page'] = $input['page'];
        }

        if (array_key_exists('limit', $input) && $input['limit'] !== null) {
            if (!is_int($input['limit']) || $input['limit'] < 1 || $input['limit'] > 50) {
                throw new \InvalidArgumentException('doslaw: HS code search limit must be an integer between 1 and 50');
            }
            $payload['limit'] = $input['limit'];
        }

        return $payload;
    }

    /**
     * Validate and build query parameters for GET /hs-codes.
     *
     * @param array<string, mixed> $input
     * @return array<string, string>
     */
    public static function buildHsCodeSearchQuery(array $input = []): array
    {
        $payload = self::buildHsCodeSearchPayload($input);
        $query = [];
        foreach ($payload as $key => $value) {
            $query[$key] = (string) $value;
        }

        return $query;
    }

    /**
     * Validate and build normalized payload for POST /hs-codes/calculate.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public static function buildHsTariffCalculatePayload(array $params): array
    {
        $cleanCode = self::requireNormalizedHsCode($params['hs_code'] ?? null, 'calculateHsTariff');

        $cif = $params['cif_value'] ?? null;
        if ((!is_int($cif) && !is_float($cif)) || !is_finite((float) $cif) || $cif <= 0 || $cif > 1e15) {
            throw new \InvalidArgumentException('doslaw: calculateHsTariff cif_value must be a finite number > 0 and <= 1e15');
        }

        $currency = 'VND';
        if (array_key_exists('currency', $params) && $params['currency'] !== null) {
            $currency = self::validateHsTariffCurrency($params['currency'], 'calculateHsTariff');
        }

        $exchangeRate = null;
        if (array_key_exists('exchange_rate_vnd', $params) && $params['exchange_rate_vnd'] !== null) {
            $ex = $params['exchange_rate_vnd'];
            if ((!is_int($ex) && !is_float($ex)) || !is_finite((float) $ex) || $ex <= 0 || $ex > 1e9) {
                throw new \InvalidArgumentException('doslaw: calculateHsTariff exchange_rate_vnd must be a finite number > 0 and <= 1e9');
            }
            $exchangeRate = $ex;
        }
        if ($currency === 'USD' && $exchangeRate === null) {
            throw new \InvalidArgumentException('doslaw: calculateHsTariff exchange_rate_vnd is required when currency is USD');
        }

        $regime = 'MFN';
        if (array_key_exists('regime', $params) && $params['regime'] !== null) {
            $regime = self::validateHsTariffRegime($params['regime'], 'calculateHsTariff');
        }

        $payload = [
            'hs_code' => $cleanCode,
            'cif_value' => $cif,
            'currency' => $currency,
            'regime' => $regime,
        ];

        if ($exchangeRate !== null) {
            $payload['exchange_rate_vnd'] = $exchangeRate;
        }

        if (array_key_exists('vat_rate_pct', $params) && $params['vat_rate_pct'] !== null) {
            $vat = $params['vat_rate_pct'];
            if ((!is_int($vat) && !is_float($vat)) || !is_finite((float) $vat) || $vat < 0 || $vat > 100) {
                throw new \InvalidArgumentException('doslaw: calculateHsTariff vat_rate_pct must be a finite number between 0 and 100');
            }
            $payload['vat_rate_pct'] = $vat;
        }

        if (array_key_exists('sct_rate_pct', $params) && $params['sct_rate_pct'] !== null) {
            $sct = $params['sct_rate_pct'];
            if ((!is_int($sct) && !is_float($sct)) || !is_finite((float) $sct) || $sct < 0 || $sct > 500) {
                throw new \InvalidArgumentException('doslaw: calculateHsTariff sct_rate_pct must be a finite number between 0 and 500');
            }
            $payload['sct_rate_pct'] = $sct;
        }

        if (array_key_exists('as_of', $params) && $params['as_of'] !== null) {
            $payload['as_of'] = self::requireIsoDate($params, 'as_of', 'calculateHsTariff');
        }

        return $payload;
    }

    /**
     * Validate and build normalized payload for MCP `get_hs_tariff`.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public static function buildGetHsTariffPayload(array $input): array
    {
        $cleanCode = self::requireNormalizedHsCode($input['code'] ?? null, 'MCP getHsTariff');
        $payload = ['code' => $cleanCode];

        if (array_key_exists('regime', $input) && $input['regime'] !== null) {
            $payload['regime'] = self::validateHsTariffRegime($input['regime'], 'MCP getHsTariff');
        }
        if (array_key_exists('as_of', $input) && $input['as_of'] !== null) {
            $payload['as_of'] = self::requireIsoDate($input, 'as_of', 'MCP getHsTariff');
        }
        if (array_key_exists('cif_value', $input) && $input['cif_value'] !== null) {
            $cif = $input['cif_value'];
            if ((!is_int($cif) && !is_float($cif)) || !is_finite((float) $cif) || $cif <= 0 || $cif > 1e15) {
                throw new \InvalidArgumentException('doslaw: MCP getHsTariff cif_value must be a finite number > 0 and <= 1e15');
            }
            $payload['cif_value'] = $cif;
        }
        $currency = null;
        if (array_key_exists('currency', $input) && $input['currency'] !== null) {
            $currency = self::validateHsTariffCurrency($input['currency'], 'MCP getHsTariff');
            $payload['currency'] = $currency;
        }
        $exchangeRate = null;
        if (array_key_exists('exchange_rate_vnd', $input) && $input['exchange_rate_vnd'] !== null) {
            $ex = $input['exchange_rate_vnd'];
            if ((!is_int($ex) && !is_float($ex)) || !is_finite((float) $ex) || $ex <= 0 || $ex > 1e9) {
                throw new \InvalidArgumentException('doslaw: MCP getHsTariff exchange_rate_vnd must be a finite number > 0 and <= 1e9');
            }
            $exchangeRate = $ex;
            $payload['exchange_rate_vnd'] = $ex;
        }
        if ($currency === 'USD' && $exchangeRate === null) {
            throw new \InvalidArgumentException('doslaw: MCP getHsTariff exchange_rate_vnd is required when currency is USD');
        }
        if (array_key_exists('vat_rate_pct', $input) && $input['vat_rate_pct'] !== null) {
            $vat = $input['vat_rate_pct'];
            if ((!is_int($vat) && !is_float($vat)) || !is_finite((float) $vat) || $vat < 0 || $vat > 100) {
                throw new \InvalidArgumentException('doslaw: MCP getHsTariff vat_rate_pct must be a finite number between 0 and 100');
            }
            $payload['vat_rate_pct'] = $vat;
        }
        if (array_key_exists('sct_rate_pct', $input) && $input['sct_rate_pct'] !== null) {
            $sct = $input['sct_rate_pct'];
            if ((!is_int($sct) && !is_float($sct)) || !is_finite((float) $sct) || $sct < 0 || $sct > 500) {
                throw new \InvalidArgumentException('doslaw: MCP getHsTariff sct_rate_pct must be a finite number between 0 and 500');
            }
            $payload['sct_rate_pct'] = $sct;
        }

        return $payload;
    }

    /**
     * Validate and normalize a DVCQG procedure_code or slug.
     */
    public static function validateProcedureCodeOrSlug(mixed $raw, string $method = 'getProcedure'): string
    {
        if (!is_string($raw)) {
            throw new \InvalidArgumentException(sprintf('doslaw: %s requires a string procedure_code or slug', $method));
        }
        $trimmed = trim($raw);
        if (!Uri::isValidProcedureCodeOrSlug($trimmed)) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: %s requires a valid procedure_code or slug (1..200 ASCII alphanumeric/dot/underscore/hyphen chars, no "..")', $method)
            );
        }

        return $trimmed;
    }

    /**
     * Validate and build normalized payload for GET /procedures and MCP `search_procedures`.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public static function buildProcedureSearchPayload(array $input = []): array
    {
        $payload = [];

        if (array_key_exists('q', $input) && $input['q'] !== null) {
            if (!is_string($input['q'])) {
                throw new \InvalidArgumentException('doslaw: procedures search q must be a string');
            }
            $q = trim($input['q']);
            if ($q === '' || self::utf8Length($q) > 200) {
                throw new \InvalidArgumentException('doslaw: procedures search q must be between 1 and 200 characters');
            }
            $payload['q'] = $q;
        }

        if (array_key_exists('level', $input) && $input['level'] !== null) {
            if (!is_string($input['level'])) {
                throw new \InvalidArgumentException('doslaw: procedures search level must be a string');
            }
            $level = trim($input['level']);
            if (!in_array($level, Constants::PROCEDURE_LEVELS, true)) {
                throw new \InvalidArgumentException(sprintf('doslaw: invalid procedure level %s (must be ministry, province, or ward)', $level));
            }
            $payload['level'] = $level;
        }

        if (array_key_exists('agency_code', $input) && $input['agency_code'] !== null) {
            if (!is_string($input['agency_code'])) {
                throw new \InvalidArgumentException('doslaw: procedures search agency_code must be a string');
            }
            $agencyCode = trim($input['agency_code']);
            if ($agencyCode === '' || self::utf8Length($agencyCode) > 64) {
                throw new \InvalidArgumentException('doslaw: procedures search agency_code must be between 1 and 64 characters');
            }
            $payload['agency_code'] = $agencyCode;
        }

        if (array_key_exists('category', $input) && $input['category'] !== null) {
            if (!is_string($input['category'])) {
                throw new \InvalidArgumentException('doslaw: procedures search category must be a string');
            }
            $category = trim($input['category']);
            if ($category === '' || self::utf8Length($category) > 200) {
                throw new \InvalidArgumentException('doslaw: procedures search category must be between 1 and 200 characters');
            }
            $payload['category'] = $category;
        }

        if (array_key_exists('full_process', $input) && $input['full_process'] !== null) {
            if (!is_bool($input['full_process'])) {
                throw new \InvalidArgumentException('doslaw: procedures search full_process must be a boolean');
            }
            $payload['full_process'] = $input['full_process'];
        }

        if (array_key_exists('page', $input) && $input['page'] !== null) {
            if (!is_int($input['page']) || $input['page'] < 1 || $input['page'] > 1000) {
                throw new \InvalidArgumentException('doslaw: procedures search page must be an integer between 1 and 1000');
            }
            $payload['page'] = $input['page'];
        }

        if (array_key_exists('page_size', $input) && $input['page_size'] !== null) {
            if (!is_int($input['page_size']) || $input['page_size'] < 1 || $input['page_size'] > 50) {
                throw new \InvalidArgumentException('doslaw: procedures search page_size must be an integer between 1 and 50');
            }
            $payload['page_size'] = $input['page_size'];
        }

        return $payload;
    }

    /**
     * Validate and build query parameters for GET /procedures.
     *
     * @param array<string, mixed> $input
     * @return array<string, string>
     */
    public static function buildProcedureSearchQuery(array $input = []): array
    {
        $payload = self::buildProcedureSearchPayload($input);
        $query = [];
        foreach ($payload as $key => $value) {
            if (is_bool($value)) {
                $query[$key] = $value ? 'true' : 'false';
            } else {
                $query[$key] = (string) $value;
            }
        }

        return $query;
    }

    /**
     * Validate and build normalized payload for MCP `get_procedure`.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public static function buildGetProcedurePayload(array $input): array
    {
        $cleanCode = self::validateProcedureCodeOrSlug($input['code_or_slug'] ?? null, 'MCP getProcedure');
        $payload = ['code_or_slug' => $cleanCode];

        if (array_key_exists('as_of_date', $input) && $input['as_of_date'] !== null) {
            $payload['as_of_date'] = self::requireIsoDate($input, 'as_of_date', 'MCP getProcedure');
        }

        return $payload;
    }

    /**
     * Validate and build normalized payload for subscribeChanges (shared by REST and MCP).
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public static function buildSubscribeChangesPayload(array $params): array
    {
        if (array_key_exists('tenant_org_id', $params)) {
            throw new \InvalidArgumentException(
                'doslaw: subscribeChanges rejects tenant_org_id (tenant is strictly server-bound)'
            );
        }

        $subscriptionScope = self::optionalTrimmedString($params['subscription_scope'] ?? null);
        if ($subscriptionScope !== null && !in_array($subscriptionScope, Constants::WATCH_SUBSCRIPTION_SCOPES, true)) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: invalid subscription_scope %s (must be legal, business_risk_mst, or both)', $subscriptionScope)
            );
        }

        $deliveryMode = self::optionalTrimmedString($params['delivery_mode'] ?? null);
        if ($deliveryMode !== null && !in_array($deliveryMode, Constants::WATCH_DELIVERY_MODES, true)) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: invalid delivery_mode %s (must be in_app_only or webhook)', $deliveryMode)
            );
        }

        $hasDomainsKey = array_key_exists('domains', $params) && $params['domains'] !== null;
        $domains = [];
        if ($hasDomainsKey) {
            if (!is_array($params['domains'])) {
                throw new \InvalidArgumentException('doslaw: subscribeChanges domains must be an array of non-empty strings');
            }
            foreach ($params['domains'] as $d) {
                if (!is_string($d) || trim($d) === '') {
                    throw new \InvalidArgumentException('doslaw: subscribeChanges domains must contain only non-empty strings');
                }
                $domains[] = trim($d);
            }
        }

        $hasDocUrisKey = array_key_exists('doc_uris', $params) && $params['doc_uris'] !== null;
        $docUris = [];
        if ($hasDocUrisKey) {
            if (!is_array($params['doc_uris'])) {
                throw new \InvalidArgumentException('doslaw: subscribeChanges doc_uris must be an array of non-empty strings');
            }
            foreach ($params['doc_uris'] as $u) {
                if (!is_string($u) || trim($u) === '') {
                    throw new \InvalidArgumentException('doslaw: subscribeChanges doc_uris must contain only non-empty strings');
                }
                $docUris[] = trim($u);
            }
        }

        if ($subscriptionScope !== 'business_risk_mst' && $domains === [] && $docUris === []) {
            throw new \InvalidArgumentException(
                'doslaw: subscribeChanges requires at least one domain or doc_uri (unless subscription_scope is business_risk_mst)'
            );
        }

        $payload = [];
        if ($hasDomainsKey) {
            $payload['domains'] = $domains;
        }
        if ($hasDocUrisKey) {
            $payload['doc_uris'] = $docUris;
        }

        if (array_key_exists('webhook_url', $params)) {
            $rawWebhookUrl = $params['webhook_url'];
            if ($rawWebhookUrl === null) {
                if ($deliveryMode === 'webhook') {
                    throw new \InvalidArgumentException(
                        'doslaw: subscribeChanges requires an https:// webhook_url when delivery_mode is webhook'
                    );
                }
                $payload['webhook_url'] = null;
            } elseif (is_string($rawWebhookUrl)) {
                if ($deliveryMode === 'in_app_only') {
                    throw new \InvalidArgumentException(
                        'doslaw: subscribeChanges webhook_url must be omitted or null when delivery_mode is in_app_only'
                    );
                }
                $payload['webhook_url'] = self::validateWebhookUrl($rawWebhookUrl);
            } else {
                throw new \InvalidArgumentException('doslaw: subscribeChanges webhook_url must be an https:// string or null');
            }
        } elseif ($deliveryMode === 'webhook') {
            throw new \InvalidArgumentException(
                'doslaw: subscribeChanges requires an https:// webhook_url when delivery_mode is webhook'
            );
        }

        if (array_key_exists('entity_profile_id', $params) && $params['entity_profile_id'] !== null) {
            $payload['entity_profile_id'] = self::requireUuid($params['entity_profile_id'], 'entity_profile_id', 'subscribeChanges');
        }
        if ($subscriptionScope !== null) {
            $payload['subscription_scope'] = $subscriptionScope;
        }
        if ($deliveryMode !== null) {
            $payload['delivery_mode'] = $deliveryMode;
        }

        return $payload;
    }

    /**
     * Validate and build normalized payload for checkBusinessRisk (shared by REST and MCP).
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public static function buildCheckBusinessRiskPayload(array $params): array
    {
        $taxCode = self::requireTaxCode($params, 'tax_code', 'checkBusinessRisk');
        $payload = ['tax_code' => $taxCode];

        foreach (['include_industries', 'include_fuzzy_matches', 'force_refresh'] as $boolKey) {
            if (array_key_exists($boolKey, $params) && $params[$boolKey] !== null) {
                if (!is_bool($params[$boolKey])) {
                    throw new \InvalidArgumentException(
                        sprintf('doslaw: checkBusinessRisk %s must be a boolean', $boolKey)
                    );
                }
                $payload[$boolKey] = $params[$boolKey];
            }
        }

        return $payload;
    }

    /**
     * Validate and build normalized payload for checkInvoiceVendorRisk (shared by REST and MCP).
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public static function buildCheckInvoiceVendorRiskPayload(array $params): array
    {
        $taxCode = self::requireTaxCode($params, 'tax_code', 'checkInvoiceVendorRisk');
        $invoiceDate = self::requireIsoDate($params, 'invoice_date', 'checkInvoiceVendorRisk');

        $payload = [
            'tax_code' => $taxCode,
            'invoice_date' => $invoiceDate,
        ];

        foreach (['invoice_amount_vnd', 'same_day_total_vnd'] as $numKey) {
            if (array_key_exists($numKey, $params) && $params[$numKey] !== null) {
                $val = $params[$numKey];
                if ((!is_int($val) && !is_float($val)) || !is_finite((float) $val) || $val < 0) {
                    throw new \InvalidArgumentException(
                        sprintf('doslaw: checkInvoiceVendorRisk %s must be a non-negative finite number', $numKey)
                    );
                }
                $payload[$numKey] = $val;
            }
        }

        $invoiceType = self::optionalTrimmedString($params['invoice_type'] ?? null);
        if ($invoiceType !== null) {
            if (!in_array($invoiceType, Constants::INVOICE_TYPES, true)) {
                throw new \InvalidArgumentException(
                    sprintf('doslaw: invalid invoice_type %s (must be vat_einvoice, sales_einvoice, or pos_cash_register)', $invoiceType)
                );
            }
            $payload['invoice_type'] = $invoiceType;
        }

        return $payload;
    }

    /**
     * Validate and build normalized payload for assessRegulatoryImpact (shared by REST and MCP).
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public static function buildAssessRegulatoryImpactPayload(array $params): array
    {
        if (array_key_exists('tenant_org_id', $params)) {
            throw new \InvalidArgumentException(
                'doslaw: assessRegulatoryImpact rejects tenant_org_id (tenant is strictly server-bound)'
            );
        }

        $nodeUri = self::optionalTrimmedString($params['node_uri'] ?? null);
        $docUri = self::optionalTrimmedString($params['doc_uri'] ?? null);
        if ($nodeUri === null && $docUri === null) {
            throw new \InvalidArgumentException(
                'doslaw: assessRegulatoryImpact requires either node_uri or doc_uri'
            );
        }
        if ($nodeUri !== null && !Uri::isValidCanonicalUri($nodeUri)) {
            throw new \InvalidArgumentException(
                'doslaw: assessRegulatoryImpact requires node_uri to be a valid canonical legal URI'
            );
        }
        if ($docUri !== null && !Uri::isValidDocumentUri($docUri)) {
            throw new \InvalidArgumentException(
                'doslaw: assessRegulatoryImpact requires doc_uri to be a valid canonical document URI'
            );
        }

        $dateA = self::requireIsoDate($params, 'date_a', 'assessRegulatoryImpact');
        $dateB = self::requireIsoDate($params, 'date_b', 'assessRegulatoryImpact');
        if ($dateA > $dateB) {
            throw new \InvalidArgumentException(
                'doslaw: assessRegulatoryImpact requires date_a <= date_b'
            );
        }

        $entityProfile = null;
        if (array_key_exists('entity_profile', $params) && $params['entity_profile'] !== null) {
            $entityProfile = self::validateEntityProfile($params['entity_profile'], 'assessRegulatoryImpact');
        }

        $entityProfileId = null;
        if (array_key_exists('entity_profile_id', $params) && $params['entity_profile_id'] !== null) {
            $entityProfileId = self::requireUuid($params['entity_profile_id'], 'entity_profile_id', 'assessRegulatoryImpact');
        }

        $projectId = null;
        if (array_key_exists('project_id', $params) && $params['project_id'] !== null) {
            $projectId = self::requireUuid($params['project_id'], 'project_id', 'assessRegulatoryImpact');
        }

        if ($entityProfile === null && $entityProfileId === null && $projectId === null) {
            throw new \InvalidArgumentException(
                'doslaw: assessRegulatoryImpact requires entity_profile, entity_profile_id, or project_id'
            );
        }

        $payload = [
            'date_a' => $dateA,
            'date_b' => $dateB,
        ];
        if ($nodeUri !== null) {
            $payload['node_uri'] = $nodeUri;
        }
        if ($docUri !== null) {
            $payload['doc_uri'] = $docUri;
        }
        if ($entityProfile !== null) {
            $payload['entity_profile'] = $entityProfile;
        }
        if ($entityProfileId !== null) {
            $payload['entity_profile_id'] = $entityProfileId;
        }
        if ($projectId !== null) {
            $payload['project_id'] = $projectId;
        }

        if (array_key_exists('domains', $params) && $params['domains'] !== null) {
            if (!is_array($params['domains'])) {
                throw new \InvalidArgumentException(
                    'doslaw: assessRegulatoryImpact domains must be an array of non-empty strings'
                );
            }
            if (count($params['domains']) > self::MAX_IMPACT_DOMAINS) {
                throw new \InvalidArgumentException(
                    sprintf('doslaw: assessRegulatoryImpact domains must contain at most %d items', self::MAX_IMPACT_DOMAINS)
                );
            }
            $domains = [];
            foreach ($params['domains'] as $d) {
                if (!is_string($d) || trim($d) === '') {
                    throw new \InvalidArgumentException(
                        'doslaw: assessRegulatoryImpact domains must contain only non-empty strings'
                    );
                }
                $domains[] = trim($d);
            }
            $payload['domains'] = $domains;
        }

        return $payload;
    }

    /**
     * Validate and normalize an inline compliance entity_profile object.
     *
     * @return array<string, mixed>
     */
    private static function validateEntityProfile(mixed $rawProfile, string $method): array
    {
        if (!is_array($rawProfile) || $rawProfile === []) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: %s entity_profile must be a non-empty associative array', $method)
            );
        }
        if (array_key_exists('tenant_org_id', $rawProfile)) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: %s entity_profile rejects tenant_org_id (tenant is strictly server-bound)', $method)
            );
        }

        $entityType = self::optionalTrimmedString($rawProfile['entity_type'] ?? null);
        if ($entityType === null || !in_array($entityType, Constants::ENTITY_TYPES, true)) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: %s entity_profile requires a valid entity_type', $method)
            );
        }

        $normalized = ['entity_type' => $entityType];

        if (array_key_exists('tax_method', $rawProfile) && $rawProfile['tax_method'] !== null) {
            $taxMethod = self::optionalTrimmedString($rawProfile['tax_method']);
            if ($taxMethod === null || !in_array($taxMethod, Constants::TAX_METHODS, true)) {
                throw new \InvalidArgumentException(
                    sprintf('doslaw: %s entity_profile invalid tax_method', $method)
                );
            }
            $normalized['tax_method'] = $taxMethod;
        }

        if (array_key_exists('annual_revenue_vnd', $rawProfile) && $rawProfile['annual_revenue_vnd'] !== null) {
            $rev = $rawProfile['annual_revenue_vnd'];
            if ((!is_int($rev) && !is_float($rev)) || !is_finite((float) $rev) || $rev < 0) {
                throw new \InvalidArgumentException(
                    sprintf('doslaw: %s entity_profile annual_revenue_vnd must be a non-negative finite number', $method)
                );
            }
            $normalized['annual_revenue_vnd'] = $rev;
        }

        if (array_key_exists('employee_count', $rawProfile) && $rawProfile['employee_count'] !== null) {
            $emp = $rawProfile['employee_count'];
            if (!is_int($emp) || $emp < 0) {
                throw new \InvalidArgumentException(
                    sprintf('doslaw: %s entity_profile employee_count must be a non-negative integer', $method)
                );
            }
            $normalized['employee_count'] = $emp;
        }

        foreach (['industry_code', 'region_code'] as $strKey) {
            if (array_key_exists($strKey, $rawProfile) && $rawProfile[$strKey] !== null) {
                if (!is_string($rawProfile[$strKey]) || trim($rawProfile[$strKey]) === '') {
                    throw new \InvalidArgumentException(
                        sprintf('doslaw: %s entity_profile %s must be a non-empty string', $method, $strKey)
                    );
                }
                $normalized[$strKey] = trim($rawProfile[$strKey]);
            }
        }

        return $normalized;
    }

    /**
     * Validate a Legal Watch webhook callback URL: strictly requires https://,
     * a host, no whitespace/control characters, and no embedded credentials.
     */
    public static function validateWebhookUrl(string $rawUrl): string
    {
        $trimmed = trim($rawUrl);
        if ($trimmed === '') {
            throw new \InvalidArgumentException('doslaw: webhook_url must not be empty');
        }
        if (preg_match('/[\s\r\n\t\0]/', $trimmed) === 1) {
            throw new \InvalidArgumentException('doslaw: webhook_url must not contain whitespace or control characters');
        }

        $parsed = parse_url($trimmed);
        if (!is_array($parsed)) {
            throw new \InvalidArgumentException('doslaw: invalid webhook_url');
        }
        $scheme = strtolower((string) ($parsed['scheme'] ?? ''));
        if ($scheme !== 'https') {
            throw new \InvalidArgumentException(
                sprintf('doslaw: webhook_url must use https:// (got scheme %s)', $scheme !== '' ? $scheme : 'none')
            );
        }
        $host = (string) ($parsed['host'] ?? '');
        if ($host === '') {
            throw new \InvalidArgumentException('doslaw: webhook_url must include a host');
        }
        if (isset($parsed['user']) || isset($parsed['pass'])) {
            throw new \InvalidArgumentException('doslaw: webhook_url must not include embedded credentials');
        }
        if (isset($parsed['port'])) {
            $port = (int) $parsed['port'];
            if ($port < 1 || $port > 65535) {
                throw new \InvalidArgumentException('doslaw: invalid port in webhook_url');
            }
        }

        return $trimmed;
    }

    /**
     * Execute an outbound HTTP request using ext-curl when loaded, or pure PHP streams fallback.
     *
     * @param array<string, string> $headers
     * @param list<string> $redactSecrets
     * @return array{status: int, headers: array<string, string>, body: string}
     */
    public static function sendHttpRequest(
        string $method,
        string $url,
        #[\SensitiveParameter] array $headers,
        ?string $body,
        float $timeoutSeconds,
        #[\SensitiveParameter] array $redactSecrets = [],
    ): array {
        if (function_exists('curl_init')) {
            return self::sendWithCurl($method, $url, $headers, $body, $timeoutSeconds, $redactSecrets);
        }

        return self::sendWithStreams($method, $url, $headers, $body, $timeoutSeconds, $redactSecrets);
    }

    /**
     * Pure PHP cURL HTTP transport.
     *
     * @param array<string, string> $headers
     * @param list<string> $redactSecrets
     * @return array{status: int, headers: array<string, string>, body: string}
     */
    public static function sendWithCurl(
        string $method,
        string $url,
        #[\SensitiveParameter] array $headers,
        ?string $body,
        float $timeoutSeconds,
        #[\SensitiveParameter] array $redactSecrets = [],
    ): array {
        $headerLines = self::formatHeaderLines($headers);
        // Disable libcurl 100-continue expectation on POST payloads.
        $headerLines[] = 'Expect:';

        $ch = curl_init($url);
        if ($ch === false) {
            throw new LawApiException('Failed to initialize cURL transport.', 0, Constants::ERR_CODE_INTERNAL_ERROR, null, null, [], null, $redactSecrets);
        }

        $respHeaders = [];
        $timeoutMs = max(1, (int) round($timeoutSeconds * 1000));
        $connectTimeoutMs = max(1, (int) round(min($timeoutSeconds, 10.0) * 1000));

        $options = [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $headerLines,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_TIMEOUT_MS => $timeoutMs,
            CURLOPT_CONNECTTIMEOUT_MS => $connectTimeoutMs,
            CURLOPT_HEADERFUNCTION => static function ($curl, string $headerLine) use (&$respHeaders): int {
                $len = strlen($headerLine);
                $trimmed = trim($headerLine);
                if (preg_match('/^HTTP\/\d+(?:\.\d+)?\s+\d{3}/i', $trimmed) === 1) {
                    $respHeaders = [];
                    return $len;
                }
                $parts = explode(':', $headerLine, 2);
                if (count($parts) === 2) {
                    $name = strtolower(trim($parts[0]));
                    $val = trim($parts[1]);
                    if ($name !== '') {
                        $respHeaders[$name] = $val;
                    }
                }
                return $len;
            },
        ];

        if ($body !== null) {
            $options[CURLOPT_POSTFIELDS] = $body;
        }

        curl_setopt_array($ch, $options);
        $rawBody = curl_exec($ch);

        if ($rawBody === false) {
            $errno = curl_errno($ch);
            $errMsg = curl_error($ch);
            unset($ch);

            throw new LawApiException(
                sprintf('HTTP transport error (%d): %s', $errno, $errMsg),
                0,
                Constants::ERR_CODE_INTERNAL_ERROR,
                null,
                null,
                ['curlErrno' => $errno],
                null,
                $redactSecrets,
            );
        }

        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        unset($ch);

        return [
            'status' => $status,
            'headers' => $respHeaders,
            'body' => is_string($rawBody) ? $rawBody : '',
        ];
    }

    /**
     * Pure PHP stream_context_create HTTP transport fallback (zero ext-curl dependency).
     *
     * @param array<string, string> $headers
     * @param list<string> $redactSecrets
     * @return array{status: int, headers: array<string, string>, body: string}
     */
    public static function sendWithStreams(
        string $method,
        string $url,
        #[\SensitiveParameter] array $headers,
        ?string $body,
        float $timeoutSeconds,
        #[\SensitiveParameter] array $redactSecrets = [],
    ): array {
        $headerLines = self::formatHeaderLines($headers);
        $hasConnection = false;
        foreach ($headers as $k => $v) {
            if (strtolower((string) $k) === 'connection') {
                $hasConnection = true;
                break;
            }
        }
        if (!$hasConnection) {
            $headerLines[] = 'Connection: close';
        }

        $httpOpts = [
            'method' => $method,
            'header' => implode("\r\n", $headerLines) . "\r\n",
            'timeout' => $timeoutSeconds,
            'ignore_errors' => true,
            'follow_location' => 0,
            'protocol_version' => 1.1,
        ];
        if ($body !== null) {
            $httpOpts['content'] = $body;
        }

        $context = stream_context_create(['http' => $httpOpts]);

        $capturedError = null;
        set_error_handler(static function (int $severity, string $errstr) use (&$capturedError): bool {
            $capturedError = $errstr;
            return true;
        });
        try {
            $stream = fopen($url, 'rb', false, $context);
            if ($stream === false) {
                throw new LawApiException(
                    sprintf('HTTP stream transport error: %s', $capturedError ?? 'connection failed'),
                    0,
                    Constants::ERR_CODE_INTERNAL_ERROR,
                    null,
                    null,
                    [],
                    null,
                    $redactSecrets,
                );
            }

            try {
                $meta = stream_get_meta_data($stream);
                $rawBody = stream_get_contents($stream);
                $postMeta = stream_get_meta_data($stream);
            } finally {
                fclose($stream);
            }
        } finally {
            restore_error_handler();
        }

        if ($rawBody === false) {
            throw new LawApiException(
                sprintf('HTTP stream read error: %s', $capturedError ?? 'stream read failed'),
                0,
                Constants::ERR_CODE_INTERNAL_ERROR,
                null,
                null,
                [],
                null,
                $redactSecrets,
            );
        }

        if (($postMeta['timed_out'] ?? false) === true) {
            throw new LawApiException(
                'HTTP stream transport timed out.',
                0,
                Constants::ERR_CODE_INTERNAL_ERROR,
                null,
                null,
                ['timedOut' => true],
                null,
                $redactSecrets,
            );
        }

        /** @var list<string> $wrapperLines */
        $wrapperLines = is_array($meta['wrapper_data'] ?? null) ? $meta['wrapper_data'] : [];
        [$status, $respHeaders] = self::parseRawHttpHeaders($wrapperLines);

        return [
            'status' => $status,
            'headers' => $respHeaders,
            'body' => is_string($rawBody) ? $rawBody : '',
        ];
    }

    /**
     * @param list<string> $headerLines
     * @return array{0: int, 1: array<string, string>}
     */
    private static function parseRawHttpHeaders(array $headerLines): array
    {
        $status = 0;
        $headers = [];
        foreach ($headerLines as $line) {
            if (preg_match('/^HTTP\/\d+(?:\.\d+)?\s+(\d{3})\b/i', trim($line), $m) === 1) {
                $status = (int) $m[1];
                $headers = [];
                continue;
            }
            $parts = explode(':', $line, 2);
            if (count($parts) === 2) {
                $name = strtolower(trim($parts[0]));
                $val = trim($parts[1]);
                if ($name !== '') {
                    $headers[$name] = $val;
                }
            }
        }

        return [$status, $headers];
    }

    /**
     * @param array<string, mixed> $query
     * @param array<string, mixed>|null $reqBody
     * @return array<string, mixed>
     */
    private function request(
        string $method,
        string $path,
        array $query,
        ?array $reqBody,
        bool $retryable,
    ): array {
        $targetUrl = $this->baseUrl . $path;
        if ($query !== []) {
            $targetUrl .= '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986);
        }

        $headers = [
            'Authorization' => 'Bearer ' . $this->apiKey,
            'Accept' => 'application/json',
            'User-Agent' => $this->userAgent,
        ];

        $payload = null;
        if ($reqBody !== null) {
            $headers['Content-Type'] = 'application/json';
            try {
                $payload = json_encode($reqBody, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            } catch (\JsonException $e) {
                throw new \InvalidArgumentException('doslaw: failed to encode request JSON: ' . $e->getMessage(), 0, $e);
            }
        }

        for ($attempt = 0; ; $attempt++) {
            $resp = ($this->transport)($method, $targetUrl, $headers, $payload, $this->timeoutSeconds);
            $status = (int) ($resp['status'] ?? 0);
            $respHeaders = self::normalizeHeaders($resp['headers'] ?? []);
            $rawBody = (string) ($resp['body'] ?? '');

            $decoded = null;
            if ($rawBody !== '') {
                $tmp = json_decode($rawBody, true);
                if (json_last_error() === JSON_ERROR_NONE) {
                    $decoded = $tmp;
                }
            }

            if ($status >= 200 && $status < 300) {
                if ($rawBody === '') {
                    return [];
                }
                if (!is_array($decoded)) {
                    throw new LawApiException(
                        sprintf('doslaw: invalid JSON response from %s', $path),
                        $status,
                        Constants::ERR_CODE_INTERNAL_ERROR,
                        $respHeaders['x-request-id'] ?? null,
                        null,
                        ['rawBody' => $rawBody],
                        null,
                        [$this->apiKey],
                    );
                }
                return $decoded;
            }

            $retryAfterSeconds = self::parseRetryAfterHeader($respHeaders);
            if ($retryable && ($status === 429 || $status === 503) && $attempt < $this->maxRetries) {
                $delay = self::computeRetryDelaySeconds(
                    $attempt,
                    $retryAfterSeconds,
                    $this->retryBaseDelaySeconds,
                    $this->retryMaxDelaySeconds,
                );
                if ($delay !== null) {
                    ($this->sleep)($delay);
                    continue;
                }
            }

            throw $this->buildApiException($status, $path, $respHeaders, $rawBody, $decoded, $retryAfterSeconds);
        }
    }

    /**
     * Execute a binary-safe HTTP request without decoding 2xx response bytes as JSON/UTF-8.
     *
     * @param array<string, mixed> $query
     * @return array{headers: array<string, string>, body: string}
     */
    private function requestBinary(
        string $method,
        string $path,
        array $query,
        string $accept,
        bool $retryable,
    ): array {
        $targetUrl = $this->baseUrl . $path;
        if ($query !== []) {
            $targetUrl .= '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986);
        }

        $headers = [
            'Authorization' => 'Bearer ' . $this->apiKey,
            'Accept' => $accept,
            'User-Agent' => $this->userAgent,
        ];

        for ($attempt = 0; ; $attempt++) {
            $resp = ($this->transport)($method, $targetUrl, $headers, null, $this->timeoutSeconds);
            $status = (int) ($resp['status'] ?? 0);
            $respHeaders = self::normalizeHeaders($resp['headers'] ?? []);
            $rawBody = (string) ($resp['body'] ?? '');

            if ($status >= 200 && $status < 300) {
                return [
                    'headers' => $respHeaders,
                    'body' => $rawBody,
                ];
            }

            $retryAfterSeconds = self::parseRetryAfterHeader($respHeaders);
            if ($retryable && ($status === 429 || $status === 503) && $attempt < $this->maxRetries) {
                $delay = self::computeRetryDelaySeconds(
                    $attempt,
                    $retryAfterSeconds,
                    $this->retryBaseDelaySeconds,
                    $this->retryMaxDelaySeconds,
                );
                if ($delay !== null) {
                    ($this->sleep)($delay);
                    continue;
                }
            }

            $decoded = null;
            if ($rawBody !== '') {
                $tmp = json_decode($rawBody, true);
                if (json_last_error() === JSON_ERROR_NONE) {
                    $decoded = $tmp;
                }
            }

            throw $this->buildApiException($status, $path, $respHeaders, $rawBody, $decoded, $retryAfterSeconds);
        }
    }

    /**
     * @param array<string, string> $respHeaders
     */
    private function buildApiException(
        int $status,
        string $path,
        array $respHeaders,
        string $rawBody,
        mixed $decoded,
        ?int $retryAfterSeconds,
    ): LawApiException {
        $errObj = (is_array($decoded) && isset($decoded['error']) && is_array($decoded['error']))
            ? $decoded['error']
            : null;

        $message = (is_array($errObj) && isset($errObj['message']) && is_string($errObj['message']) && $errObj['message'] !== '')
            ? $errObj['message']
            : sprintf('HTTP %d from %s', $status, $path);
        $code = (is_array($errObj) && isset($errObj['code']) && is_string($errObj['code']) && $errObj['code'] !== '')
            ? $errObj['code']
            : null;
        $requestId = (is_array($errObj) && isset($errObj['request_id']) && is_string($errObj['request_id']) && trim($errObj['request_id']) !== '')
            ? trim($errObj['request_id'])
            : ($respHeaders['x-request-id'] ?? null);

        $details = [];
        if (is_array($errObj) && isset($errObj['type']) && is_string($errObj['type'])) {
            $details['type'] = $errObj['type'];
        }
        if ($decoded !== null) {
            $details['body'] = $decoded;
        } elseif ($rawBody !== '') {
            $details['rawBody'] = $rawBody;
        }

        return new LawApiException(
            $message,
            $status,
            $code,
            $requestId,
            $retryAfterSeconds,
            $details,
            null,
            [$this->apiKey],
        );
    }

    /**
     * Extract and sanitize filename from a Content-Disposition header
     * (supports RFC 5987 `filename*` with optional language tag and `filename`).
     * Rejects path separators, traversal segments, and ASCII control characters.
     */
    private static function parseContentDispositionFilename(string $header): ?string
    {
        $trimmed = trim($header);
        if ($trimmed === '') {
            return null;
        }
        if (preg_match("/(?:^|[;\\s])filename\\*\\s*=\\s*utf-8'[^']*'([^;\\r\\n]+)/i", $trimmed, $m) === 1) {
            $decoded = rawurldecode(trim($m[1], " \t\"'"));
            $safe = self::sanitizeContentDispositionFilename($decoded);
            if ($safe !== null) {
                return $safe;
            }
            return null;
        }
        if (preg_match('/(?:^|[;\s])filename\s*=\s*"((?:[^"\\\\]|\\\\.)*)"/i', $trimmed, $m) === 1) {
            return self::sanitizeContentDispositionFilename($m[1]);
        }
        if (preg_match('/(?:^|[;\s])filename\s*=\s*([^;\s\r\n]+)/i', $trimmed, $m) === 1) {
            $plain = trim($m[1], " \t\"'");
            return self::sanitizeContentDispositionFilename($plain);
        }

        return null;
    }

    private static function sanitizeContentDispositionFilename(string $name): ?string
    {
        $trimmed = trim($name);
        if ($trimmed === '' || $trimmed === '.' || $trimmed === '..') {
            return null;
        }
        if (preg_match('/[\x00-\x1F\x7F\/\\\\]/', $trimmed) === 1) {
            return null;
        }

        return $trimmed;
    }

    /**
     * @param array<string, mixed> $headers
     * @return array<string, string>
     */
    public static function assertNoHeaderControlChars(#[\SensitiveParameter] string $value, string $fieldName): void
    {
        if (preg_match('/[\r\n\0]/', $value) === 1) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: %s must not contain CR, LF, or NUL bytes', $fieldName)
            );
        }
    }

    /**
     * @param array<string, mixed> $headers
     * @return list<string>
     */
    private static function formatHeaderLines(#[\SensitiveParameter] array $headers): array
    {
        $lines = [];
        foreach ($headers as $k => $v) {
            $name = (string) $k;
            $val = (string) $v;
            if (trim($name) === '' || preg_match('/[\r\n\0:]/', $name) === 1) {
                throw new \InvalidArgumentException('doslaw: invalid HTTP header name');
            }
            self::assertNoHeaderControlChars($val, 'header ' . $name);
            $lines[] = $name . ': ' . $val;
        }

        return $lines;
    }

    /**
     * @param array<string, mixed> $headers
     * @return array<string, string>
     */
    public static function normalizeHeaders(array $headers): array
    {
        $out = [];
        foreach ($headers as $k => $v) {
            if (is_array($v)) {
                $first = reset($v);
                $v = $first === false ? '' : $first;
            }
            $out[strtolower(trim((string) $k))] = trim((string) $v);
        }

        return $out;
    }

    /**
     * @return array{0: ?string, 1: ?string}
     */
    private static function validateJurisdictionFilter(mixed $scope, mixed $province): array
    {
        $cleanScope = self::optionalTrimmedString($scope);
        $cleanProvince = self::optionalTrimmedString($province);

        if ($cleanScope !== null && !in_array($cleanScope, Constants::JURISDICTION_SCOPES, true)) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: invalid jurisdiction scope %s (must be central, provincial, or all)', $cleanScope)
            );
        }
        if ($cleanScope === 'central' && $cleanProvince !== null) {
            throw new \InvalidArgumentException(
                'doslaw: invalid jurisdiction filter: scope "central" cannot be combined with a province filter'
            );
        }

        return [$cleanScope, $cleanProvince];
    }

    /**
     * @return array{0: ?string, 1: ?string, 2: ?string, 3: ?int, 4: ?string}
     */
    private static function validateAdvancedFilters(
        mixed $docType,
        mixed $status,
        mixed $issuer,
        mixed $year,
        mixed $searchIn,
    ): array {
        $cleanDocType = self::optionalTrimmedString($docType);
        if ($cleanDocType !== null && !in_array($cleanDocType, Constants::CATALOG_DOC_TYPE_INPUTS, true)) {
            throw new \InvalidArgumentException(sprintf('doslaw: invalid doc_type %s', $cleanDocType));
        }

        $cleanStatus = self::optionalTrimmedString($status);
        if ($cleanStatus !== null && !in_array($cleanStatus, Constants::EFFECTIVENESS_STATUSES, true)) {
            throw new \InvalidArgumentException(sprintf('doslaw: invalid status %s', $cleanStatus));
        }

        $cleanIssuer = self::optionalTrimmedString($issuer);
        if ($cleanIssuer !== null) {
            $charCount = preg_match_all('/./us', $cleanIssuer);
            if ($charCount !== false && $charCount > self::MAX_ISSUER_CHARS) {
                throw new \InvalidArgumentException(
                    sprintf('doslaw: issuer must be at most %d characters', self::MAX_ISSUER_CHARS)
                );
            }
        }

        $cleanYear = null;
        if ($year !== null) {
            if (!is_int($year)) {
                throw new \InvalidArgumentException('doslaw: year must be an integer');
            }
            if ($year < self::MIN_LEGAL_YEAR || $year > self::MAX_LEGAL_YEAR) {
                throw new \InvalidArgumentException(
                    sprintf('doslaw: year must be between %d and %d', self::MIN_LEGAL_YEAR, self::MAX_LEGAL_YEAR)
                );
            }
            $cleanYear = $year;
        }

        $cleanSearchIn = self::optionalTrimmedString($searchIn);
        if ($cleanSearchIn !== null && !in_array($cleanSearchIn, Constants::SEARCH_IN_SCOPES, true)) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: invalid search_in %s (must be all, number, title, or content)', $cleanSearchIn)
            );
        }

        return [$cleanDocType, $cleanStatus, $cleanIssuer, $cleanYear, $cleanSearchIn];
    }

    /**
     * @param array<string, mixed> $params
     */
    private static function requireNonEmptyString(array $params, string $key, string $method): string
    {
        $val = $params[$key] ?? null;
        if (!is_string($val) || trim($val) === '') {
            throw new \InvalidArgumentException(sprintf('doslaw: %s requires a non-empty %s', $method, $key));
        }

        return trim($val);
    }

    private static function optionalTrimmedString(mixed $val): ?string
    {
        if ($val === null) {
            return null;
        }
        if (!is_string($val)) {
            throw new \InvalidArgumentException('doslaw: optional string parameter must be a string or null');
        }
        $trimmed = trim($val);

        return $trimmed !== '' ? $trimmed : null;
    }

    /**
     * @param array<string, mixed> $params
     */
    private static function requireTaxCode(array $params, string $key, string $method): string
    {
        $val = $params[$key] ?? null;
        if (!is_string($val)) {
            throw new \InvalidArgumentException(sprintf('doslaw: %s requires a valid %s string', $method, $key));
        }
        $trimmed = trim($val, " \t");
        if (!TaxCode::isValid($trimmed)) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: %s invalid Vietnamese tax_code (expected 10-digit, 10-3 branch, or 12-digit CCCD)', $method)
            );
        }

        return $trimmed;
    }

    /**
     * @param array<string, mixed> $params
     */
    private static function requireIsoDate(array $params, string $key, string $method): string
    {
        $val = self::requireNonEmptyString($params, $key, $method);
        if (preg_match(self::ISO_DATE_PATTERN, $val, $m) !== 1 || !checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
            throw new \InvalidArgumentException(
                sprintf('doslaw: %s requires %s in valid YYYY-MM-DD format', $method, $key)
            );
        }

        return $val;
    }

    private static function requireUuid(mixed $val, string $fieldName, string $method): string
    {
        if (!is_string($val)) {
            throw new \InvalidArgumentException(sprintf('doslaw: %s requires %s to be a valid UUID string', $method, $fieldName));
        }
        $trimmed = trim($val);
        if (preg_match(self::UUID_PATTERN, $trimmed) !== 1) {
            throw new \InvalidArgumentException(sprintf('doslaw: %s requires %s to be a valid UUID', $method, $fieldName));
        }

        return $trimmed;
    }

    private static function utf8Length(string $value): int
    {
        $count = preg_match_all('/./us', $value);

        return $count === false ? strlen($value) : $count;
    }
}
