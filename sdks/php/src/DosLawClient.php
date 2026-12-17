<?php

declare(strict_types=1);

namespace Dos\Law;

/**
 * Zero-dependency REST v1 client for the DOS Legal Core API (https://api.dos.ai/v1/law).
 *
 * Covers all 19 REST v1 operations plus GET /openapi.json, bounded 429/503 retries
 * honoring Retry-After, X-Request-Id capture, injectable HTTP transport, and pure PHP
 * cURL with automatic stream_context_create fallback.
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
    // 19 REST v1 Operations + OpenAPI Discovery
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
     * POST /watch/subscriptions — Create a Legal Watch webhook subscription (non-retryable).
     * Note: tenant_org_id is strictly server-bound and is never forwarded by this SDK.
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function subscribeChanges(array $params): array
    {
        if (!isset($params['domains']) || !is_array($params['domains']) || $params['domains'] === []) {
            throw new \InvalidArgumentException('DosLawClient::subscribeChanges requires a non-empty domains list');
        }
        $webhookUrl = self::requireNonEmptyString($params, 'webhook_url', 'subscribeChanges');

        $payload = [
            'domains' => array_values($params['domains']),
            'webhook_url' => $webhookUrl,
        ];
        if (isset($params['doc_uris']) && is_array($params['doc_uris'])) {
            $payload['doc_uris'] = array_values($params['doc_uris']);
        }
        $entityProfileId = self::optionalTrimmedString($params['entity_profile_id'] ?? null);
        if ($entityProfileId !== null) {
            $payload['entity_profile_id'] = $entityProfileId;
        }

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

        $q = [];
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

            throw new LawApiException(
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
}
