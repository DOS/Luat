<?php

declare(strict_types=1);

namespace Dos\Law;

/**
 * Zero-dependency Streamable HTTP MCP 2025-03-26 JSON-RPC 2.0 client
 * targeting https://api.dos.ai/mcp/law.
 *
 * Supports initialize + notifications/initialized handshake, Mcp-Session-Id
 * sticky session tracking, MCP-Protocol-Version header, JSON & SSE parsing,
 * bounded 429/503 retries on safe calls, listTools, callTool, and all 14
 * canonical typed tool helpers (12 core legal + 2 Business Risk).
 */
final class DosLawMcpClient
{
    private string $apiKey;
    private string $endpoint;
    private string $protocolVersion;
    private string $clientName;
    private string $clientVersion;
    private float $timeoutSeconds;
    private int $maxRetries;
    private float $retryBaseDelaySeconds;
    private float $retryMaxDelaySeconds;
    private string $userAgent;

    /** @var callable */
    private $transport;

    /** @var callable */
    private $sleep;

    private int $nextId = 1;
    private ?string $sessionId = null;

    /**
     * @param ?callable(string, string, array<string, string>, ?string, float): array{status: int, headers: array<string, string>, body: string} $transport
     * @param ?callable(float): void $sleep
     */
    public function __construct(
        #[\SensitiveParameter] string $apiKey,
        string $endpoint = Version::DEFAULT_MCP_URL,
        string $protocolVersion = Version::MCP_PROTOCOL_VERSION,
        string $clientName = 'dos-law-php',
        string $clientVersion = Version::SDK_VERSION,
        float $timeoutSeconds = DosLawClient::DEFAULT_TIMEOUT_SECONDS,
        int $maxRetries = DosLawClient::DEFAULT_MAX_RETRIES,
        float $retryBaseDelaySeconds = DosLawClient::DEFAULT_RETRY_BASE_DELAY_SECONDS,
        float $retryMaxDelaySeconds = DosLawClient::DEFAULT_RETRY_MAX_DELAY_SECONDS,
        ?callable $transport = null,
        ?callable $sleep = null,
        string $userAgent = 'dos-law-php/' . Version::SDK_VERSION,
    ) {
        if (trim($apiKey) === '') {
            throw new \InvalidArgumentException('DosLawMcpClient requires a non-empty apiKey (dos_sk_...)');
        }
        DosLawClient::assertNoHeaderControlChars($apiKey, 'apiKey');
        DosLawClient::assertNoHeaderControlChars($protocolVersion, 'protocolVersion');
        DosLawClient::assertNoHeaderControlChars($userAgent, 'userAgent');
        if (!is_finite($timeoutSeconds) || $timeoutSeconds <= 0.0) {
            throw new \InvalidArgumentException(sprintf('DosLawMcpClient timeoutSeconds must be positive, got %s', (string) $timeoutSeconds));
        }

        DosLawClient::validateRetryConfig($maxRetries, $retryBaseDelaySeconds, $retryMaxDelaySeconds);

        $this->apiKey = $apiKey;
        $this->endpoint = DosLawClient::validateEndpointUrl($endpoint, 'endpoint');
        $cleanProto = trim($protocolVersion);
        $this->protocolVersion = $cleanProto !== '' ? $cleanProto : Version::MCP_PROTOCOL_VERSION;
        $cleanName = trim($clientName);
        $this->clientName = $cleanName !== '' ? $cleanName : 'dos-law-php';
        $cleanVer = trim($clientVersion);
        $this->clientVersion = $cleanVer !== '' ? $cleanVer : Version::SDK_VERSION;
        $this->timeoutSeconds = $timeoutSeconds;
        $this->maxRetries = $maxRetries;
        $this->retryBaseDelaySeconds = $retryBaseDelaySeconds;
        $this->retryMaxDelaySeconds = $retryMaxDelaySeconds;
        $cleanUA = trim($userAgent);
        $this->userAgent = $cleanUA !== '' ? $cleanUA : ('dos-law-php/' . Version::SDK_VERSION);
        $this->transport = $transport ?? fn (
            string $method,
            string $url,
            #[\SensitiveParameter] array $headers,
            ?string $body,
            float $timeout,
        ): array => DosLawClient::sendHttpRequest($method, $url, $headers, $body, $timeout, [$this->apiKey]);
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
            'endpoint' => $this->endpoint,
            'protocolVersion' => $this->protocolVersion,
            'clientName' => $this->clientName,
            'clientVersion' => $this->clientVersion,
            'sessionId' => $this->sessionId,
            'timeoutSeconds' => $this->timeoutSeconds,
            'maxRetries' => $this->maxRetries,
            'userAgent' => $this->userAgent,
        ];
    }

    public function getSessionId(): ?string
    {
        return $this->sessionId;
    }

    /**
     * Perform the full MCP 2025-03-26 initialization handshake:
     * sends `initialize` followed by `notifications/initialized`.
     *
     * @return array<string, mixed>
     */
    public function initialize(): array
    {
        $result = $this->rpc('initialize', [
            'protocolVersion' => $this->protocolVersion,
            'capabilities' => (object) [],
            'clientInfo' => [
                'name' => $this->clientName,
                'version' => $this->clientVersion,
            ],
        ], true);

        $negotiatedVersion = $result['protocolVersion'] ?? null;
        if (is_string($negotiatedVersion) && trim($negotiatedVersion) !== '') {
            $cleanNegotiated = trim($negotiatedVersion);
            DosLawClient::assertNoHeaderControlChars($cleanNegotiated, 'protocolVersion');
            $this->protocolVersion = $cleanNegotiated;
        }

        $this->notify('notifications/initialized');

        return $result;
    }

    /**
     * Send an MCP JSON-RPC `ping` health check.
     *
     * @return array<string, mixed>
     */
    public function ping(): array
    {
        return $this->rpc('ping', null, true);
    }

    /**
     * Call `tools/list` to discover available MCP tools.
     *
     * @return array<string, mixed>
     */
    public function listTools(): array
    {
        return $this->rpc('tools/list', null, true);
    }

    /**
     * Invoke a named MCP tool via `tools/call`.
     * Mutating `subscribe_changes` calls are never automatically retried.
     *
     * @param array<string, mixed> $arguments
     * @return array<string, mixed>
     */
    public function callTool(string $name, array $arguments = []): array
    {
        $cleanName = trim($name);
        if ($cleanName === '') {
            throw new \InvalidArgumentException('DosLawMcpClient::callTool requires a non-empty tool name');
        }

        $retryable = $cleanName !== 'subscribe_changes';

        return $this->rpc('tools/call', [
            'name' => $cleanName,
            'arguments' => $arguments === [] ? (object) [] : $arguments,
        ], $retryable);
    }

    // =========================================================================
    // 14 Typed Canonical MCP Tool Helpers (12 Core Legal + 2 Business Risk)
    // =========================================================================

    /**
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function searchLaws(array $params): array
    {
        $payload = DosLawClient::buildSearchLawsPayload($params);

        return $this->callTool('search_laws', $payload);
    }

    /**
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function getArticle(array $params): array
    {
        $nodeUri = self::requireNonEmptyString($params, 'node_uri', 'getArticle');
        $args = ['node_uri' => $nodeUri];
        if (isset($params['as_of_date']) && is_string($params['as_of_date']) && trim($params['as_of_date']) !== '') {
            $args['as_of_date'] = trim($params['as_of_date']);
        }

        return $this->callTool('get_article', $args);
    }

    /**
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function getLawAsOf(array $params): array
    {
        $docUri = self::requireNonEmptyString($params, 'doc_uri', 'getLawAsOf');
        $asOfDate = self::requireNonEmptyString($params, 'as_of_date', 'getLawAsOf');
        $args = [
            'doc_uri' => $docUri,
            'as_of_date' => $asOfDate,
        ];
        $locale = DosLawClient::validateLocale($params['locale'] ?? null);
        if ($locale !== null) {
            $args['locale'] = $locale;
        }

        return $this->callTool('get_law_as_of', $args);
    }

    /**
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function checkEffectiveness(array $params): array
    {
        $uri = self::requireNonEmptyString($params, 'doc_uri_or_node_uri', 'checkEffectiveness');
        $asOfDate = self::requireNonEmptyString($params, 'as_of_date', 'checkEffectiveness');

        return $this->callTool('check_effectiveness', [
            'doc_uri_or_node_uri' => $uri,
            'as_of_date' => $asOfDate,
        ]);
    }

    /**
     * Call `compare_versions` MCP tool (returns `diff_hunks` and optional Wave 2
     * word-level diff fields: `word_diff_ops`, `amending_doc_number`,
     * `amending_doc_uri`, `amendment_effective_date`, `prior_version_date`).
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function compareVersions(array $params): array
    {
        $nodeUri = self::requireNonEmptyString($params, 'node_uri', 'compareVersions');
        $dateA = self::requireNonEmptyString($params, 'date_a', 'compareVersions');
        $dateB = self::requireNonEmptyString($params, 'date_b', 'compareVersions');

        return $this->callTool('compare_versions', [
            'node_uri' => $nodeUri,
            'date_a' => $dateA,
            'date_b' => $dateB,
        ]);
    }

    /**
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function getRelatedLaws(array $params): array
    {
        $docUri = self::requireNonEmptyString($params, 'doc_uri', 'getRelatedLaws');
        $args = ['doc_uri' => $docUri];
        if (isset($params['relation_types']) && is_array($params['relation_types'])) {
            $args['relation_types'] = array_values($params['relation_types']);
        }
        if (array_key_exists('depth', $params) && $params['depth'] !== null) {
            if (!is_int($params['depth']) || $params['depth'] < 1) {
                throw new \InvalidArgumentException('doslaw: MCP depth must be a positive integer');
            }
            $args['depth'] = $params['depth'];
        }

        return $this->callTool('get_related_laws', $args);
    }

    /**
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function getRecentChanges(array $params): array
    {
        $sinceDate = self::requireNonEmptyString($params, 'since_date', 'getRecentChanges');
        $args = ['since_date' => $sinceDate];
        if (isset($params['domains']) && is_array($params['domains'])) {
            $args['domains'] = array_values($params['domains']);
        }
        if (isset($params['impact_level']) && is_string($params['impact_level']) && trim($params['impact_level']) !== '') {
            $args['impact_level'] = trim($params['impact_level']);
        }

        return $this->callTool('get_recent_changes', $args);
    }

    /**
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function getWikiTopic(array $params): array
    {
        $slugOrQuery = self::requireNonEmptyString($params, 'slug_or_query', 'getWikiTopic');
        $args = ['slug_or_query' => $slugOrQuery];
        if (array_key_exists('include_stale', $params) && is_bool($params['include_stale'])) {
            $args['include_stale'] = $params['include_stale'];
        }

        return $this->callTool('get_wiki_topic', $args);
    }

    /**
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function verifyCitation(array $params): array
    {
        $claimText = self::requireNonEmptyString($params, 'claim_text', 'verifyCitation');
        $citedDocNumber = self::requireNonEmptyString($params, 'cited_doc_number', 'verifyCitation');
        $args = [
            'claim_text' => $claimText,
            'cited_doc_number' => $citedDocNumber,
        ];
        if (isset($params['cited_article']) && is_string($params['cited_article']) && trim($params['cited_article']) !== '') {
            $args['cited_article'] = trim($params['cited_article']);
        }
        if (isset($params['as_of_date']) && is_string($params['as_of_date']) && trim($params['as_of_date']) !== '') {
            $args['as_of_date'] = trim($params['as_of_date']);
        }

        return $this->callTool('verify_citation', $args);
    }

    /**
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function checkObligations(array $params): array
    {
        $hasProfile = isset($params['entity_profile']) && is_array($params['entity_profile']) && $params['entity_profile'] !== [];
        $profileId = (isset($params['entity_profile_id']) && is_string($params['entity_profile_id']) && trim($params['entity_profile_id']) !== '')
            ? trim($params['entity_profile_id'])
            : null;
        if (!$hasProfile && $profileId === null) {
            throw new \InvalidArgumentException(
                'DosLawMcpClient::checkObligations requires either entity_profile or entity_profile_id'
            );
        }
        $periodYm = self::requireNonEmptyString($params, 'period_ym', 'checkObligations');

        $args = ['period_ym' => $periodYm];
        if ($hasProfile) {
            $args['entity_profile'] = $params['entity_profile'];
        }
        if ($profileId !== null) {
            $args['entity_profile_id'] = $profileId;
        }

        return $this->callTool('check_obligations', $args);
    }

    /**
     * Call `assess_regulatory_impact` MCP tool for deterministic before-vs-after
     * regulatory impact assessment correlating clause-level legal diffs between
     * `date_a` and `date_b` with `human_approved` compliance obligation deltas
     * (always `human_review_required: true`).
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function assessRegulatoryImpact(array $params): array
    {
        $payload = DosLawClient::buildAssessRegulatoryImpactPayload($params);

        return $this->callTool('assess_regulatory_impact', $payload);
    }

    /**
     * Call `subscribe_changes` MCP tool (rejects `tenant_org_id` and non-HTTPS `webhook_url`, never auto-retried).
     *
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    public function subscribeChanges(array $params): array
    {
        $args = DosLawClient::buildSubscribeChangesPayload($params);

        return $this->callTool('subscribe_changes', $args);
    }

    /**
     * Call `check_business_risk` MCP tool to inspect taxpayer status (MST/HKD) and public risk bulletins.
     *
     * @param array<string, mixed> $args
     * @return array<string, mixed>
     */
    public function checkBusinessRisk(array $args): array
    {
        $payload = DosLawClient::buildCheckBusinessRiskPayload($args);

        return $this->callTool('check_business_risk', $payload);
    }

    /**
     * Call `check_invoice_vendor_risk` MCP tool to evaluate point-in-time e-invoice vendor legal risk.
     *
     * @param array<string, mixed> $args
     * @return array<string, mixed>
     */
    public function checkInvoiceVendorRisk(array $args): array
    {
        $payload = DosLawClient::buildCheckInvoiceVendorRiskPayload($args);

        return $this->callTool('check_invoice_vendor_risk', $payload);
    }

    /**
     * Call `search_precedents` MCP tool to search official Vietnam Supreme People's Court
     * precedents (Án lệ TANDTC) by keyword, domain, status, year, or cited doc_uri with facets.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function searchPrecedents(array $input = []): array
    {
        $payload = DosLawClient::buildCaseLawSearchPayload($input);

        return $this->callTool('search_precedents', $payload);
    }

    /**
     * Call `get_precedent` MCP tool to fetch full details of an official Supreme People's Court
     * precedent (Án lệ) by slug.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function getPrecedent(array $input): array
    {
        $rawSlug = $input['slug'] ?? null;
        if (!is_string($rawSlug)) {
            throw new \InvalidArgumentException('doslaw: MCP getPrecedent requires a string slug');
        }
        $cleanSlug = DosLawClient::validateCaseLawSlug($rawSlug, 'MCP getPrecedent');

        return $this->callTool('get_precedent', ['slug' => $cleanSlug]);
    }

    /**
     * Call `search_templates` MCP tool to search official Vietnamese legal templates and
     * administrative procedure forms by keyword, domain, source_type, status, or as_of_date.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function searchTemplates(array $input = []): array
    {
        $payload = DosLawClient::buildTemplatesSearchPayload($input);

        return $this->callTool('search_templates', $payload);
    }

    /**
     * Call `get_template` MCP tool to fetch full details of an official legal template
     * by template ID (`proc:...` or `app:...`) and optional `as_of_date`.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function getTemplate(array $input): array
    {
        $payload = DosLawClient::buildGetTemplatePayload($input);

        return $this->callTool('get_template', $payload);
    }

    /**
     * Call `search_hs_codes` MCP tool to search Vietnam HS nomenclature codes (2/4/6/8-digit)
     * with MFN and best preferential FTA tariff summaries.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function searchHsCodes(array $input = []): array
    {
        $payload = DosLawClient::buildHsCodeSearchPayload($input);

        return $this->callTool('search_hs_codes', $payload);
    }

    /**
     * Call `get_hs_tariff` MCP tool to fetch point-in-time MFN/FTA/VAT/SCT tariff rates
     * (and optional import duty calculation) for a Vietnam HS code.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function getHsTariff(array $input): array
    {
        $payload = DosLawClient::buildGetHsTariffPayload($input);

        return $this->callTool('get_hs_tariff', $payload);
    }

    /**
     * Call `search_procedures` MCP tool to search official Vietnam National Public Service Portal
     * (DVCQG) administrative procedures (TTHC) with live legal-basis drift alerts.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function searchProcedures(array $input = []): array
    {
        $payload = DosLawClient::buildProcedureSearchPayload($input);

        return $this->callTool('search_procedures', $payload);
    }

    /**
     * Call `get_procedure` MCP tool to fetch full details of an official DVCQG administrative
     * procedure (TTHC) by procedure_code or slug and optional `as_of_date`.
     *
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function getProcedure(array $input): array
    {
        $payload = DosLawClient::buildGetProcedurePayload($input);

        return $this->callTool('get_procedure', $payload);
    }

    /**
     * Call `screen_decree_141` MCP tool for Decree 141/2026/NĐ-CP compliance screening.
     *
     * @param array<string, mixed> $arguments
     * @return array<string, mixed>
     */
    public function screenDecree141(array $arguments): array
    {
        return $this->callTool('screen_decree_141', $arguments);
    }

    /**
     * Call `screen_decree_441` MCP tool for Decree 441/2026/NĐ-CP compliance screening.
     *
     * @param array<string, mixed> $arguments
     * @return array<string, mixed>
     */
    public function screenDecree441(array $arguments): array
    {
        return $this->callTool('screen_decree_441', $arguments);
    }

    /**
     * Call `check_vat_2027` MCP tool for Vietnam VAT 2027 cutover (8% -> 10%) screening.
     *
     * @param array<string, mixed> $arguments
     * @return array<string, mixed>
     */
    public function checkVat2027(array $arguments): array
    {
        return $this->callTool('check_vat_2027', $arguments);
    }

    /**
     * Call `check_pit_bhxh_2026` MCP tool for Vietnam PIT (Law 109/2025/QH15 & Decree 253/2026/NĐ-CP) and compulsory BHXH/BHYT/BHTN screening.
     *
     * @param array<string, mixed> $arguments
     * @return array<string, mixed>
     */
    public function checkPitBhxh2026(array $arguments): array
    {
        return $this->callTool('check_pit_bhxh_2026', $arguments);
    }

    /**
     * Extract structuredContent from a `tools/call` response.
     *
     * @param array<string, mixed> $toolCallResult
     * @return array<string, mixed>
     */
    public static function extractStructuredContent(array $toolCallResult): array
    {
        $sc = $toolCallResult['structuredContent'] ?? null;
        if (!is_array($sc)) {
            throw new \InvalidArgumentException('doslaw: MCP tool result has no structuredContent');
        }

        return $sc;
    }

    /**
     * Parse a Streamable HTTP `text/event-stream` (SSE) body containing JSON-RPC 2.0 events.
     *
     * @return array<string, mixed>
     */
    public static function parseSseJsonRpc(string $rawSse, ?int $expectedId = null): array
    {
        $lines = preg_split('/\r\n|\n|\r/', $rawSse) ?: [];
        $dataLines = [];
        $lastParsed = null;
        $matchedParsed = null;

        $flush = static function () use (&$dataLines, &$lastParsed, &$matchedParsed, $expectedId): void {
            if ($dataLines === []) {
                return;
            }
            $payload = trim(implode("\n", $dataLines));
            $dataLines = [];
            if ($payload === '' || $payload === '[DONE]') {
                return;
            }
            try {
                $decoded = json_decode($payload, true, 512, JSON_THROW_ON_ERROR);
            } catch (\JsonException $e) {
                throw new LawApiException(
                    'doslaw: decode MCP SSE payload failed: ' . $e->getMessage(),
                    200,
                    Constants::ERR_CODE_INTERNAL_ERROR,
                    null,
                    null,
                    [],
                    $e,
                );
            }
            if (!is_array($decoded)) {
                throw new LawApiException(
                    'doslaw: MCP SSE event payload must be a JSON object',
                    200,
                    Constants::ERR_CODE_INTERNAL_ERROR,
                );
            }
            $lastParsed = $decoded;
            if ($expectedId !== null && ($decoded['id'] ?? null) === $expectedId) {
                $matchedParsed = $decoded;
            }
        };

        foreach ($lines as $line) {
            if (str_starts_with($line, 'data:')) {
                $dataLines[] = ltrim(substr($line, 5), " \t");
            } elseif (trim($line) === '') {
                $flush();
            }
        }
        $flush();

        if ($expectedId !== null) {
            if ($matchedParsed !== null) {
                return $matchedParsed;
            }
            if ($lastParsed !== null && isset($lastParsed['error']) && is_array($lastParsed['error']) && ($lastParsed['id'] ?? null) === null) {
                return $lastParsed;
            }
            throw new LawApiException(
                sprintf('doslaw: MCP SSE stream ended without a matching JSON-RPC response for id %d', $expectedId),
                200,
                Constants::ERR_CODE_INTERNAL_ERROR,
            );
        }

        if ($lastParsed === null) {
            throw new LawApiException(
                'doslaw: MCP SSE stream ended without a JSON-RPC payload',
                200,
                Constants::ERR_CODE_INTERNAL_ERROR,
            );
        }

        return $lastParsed;
    }

    // =========================================================================
    // Internal JSON-RPC Transport Helpers
    // =========================================================================

    /**
     * @return array<string, string>
     */
    private function buildHeaders(): array
    {
        $headers = [
            'Authorization' => 'Bearer ' . $this->apiKey,
            'Content-Type' => 'application/json',
            'Accept' => 'application/json, text/event-stream',
            'MCP-Protocol-Version' => $this->protocolVersion,
            'User-Agent' => $this->userAgent,
        ];
        if ($this->sessionId !== null && $this->sessionId !== '') {
            $headers['Mcp-Session-Id'] = $this->sessionId;
        }

        return $headers;
    }

    /**
     * @param array<string, mixed>|null $params
     */
    private function notify(string $method, ?array $params = null): void
    {
        $envelope = [
            'jsonrpc' => '2.0',
            'method' => $method,
        ];
        if ($params !== null) {
            $envelope['params'] = $params;
        }

        try {
            $payload = json_encode($envelope, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        } catch (\JsonException $e) {
            throw new \InvalidArgumentException('doslaw: marshal MCP notification failed: ' . $e->getMessage(), 0, $e);
        }

        $resp = ($this->transport)('POST', $this->endpoint, $this->buildHeaders(), $payload, $this->timeoutSeconds);
        $status = (int) ($resp['status'] ?? 0);
        $respHeaders = DosLawClient::normalizeHeaders($resp['headers'] ?? []);
        $rawBody = (string) ($resp['body'] ?? '');

        if (isset($respHeaders['mcp-session-id']) && $respHeaders['mcp-session-id'] !== '') {
            $this->sessionId = $respHeaders['mcp-session-id'];
        }

        if ($status < 200 || $status >= 300) {
            throw new LawApiException(
                sprintf('doslaw: MCP notification HTTP %d: %s', $status, $rawBody),
                $status,
                Constants::ERR_CODE_INTERNAL_ERROR,
                $respHeaders['x-request-id'] ?? null,
                null,
                ['rawBody' => $rawBody],
                null,
                [$this->apiKey],
            );
        }
    }

    /**
     * @param array<string, mixed>|null $params
     * @return array<string, mixed>
     */
    private function rpc(string $method, ?array $params, bool $retryable): array
    {
        $id = $this->nextId++;
        $envelope = [
            'jsonrpc' => '2.0',
            'id' => $id,
            'method' => $method,
        ];
        if ($params !== null) {
            $envelope['params'] = $params;
        }

        try {
            $payload = json_encode($envelope, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        } catch (\JsonException $e) {
            throw new \InvalidArgumentException('doslaw: marshal MCP request failed: ' . $e->getMessage(), 0, $e);
        }

        for ($attempt = 0; ; $attempt++) {
            $resp = ($this->transport)('POST', $this->endpoint, $this->buildHeaders(), $payload, $this->timeoutSeconds);
            $status = (int) ($resp['status'] ?? 0);
            $respHeaders = DosLawClient::normalizeHeaders($resp['headers'] ?? []);
            $rawBody = (string) ($resp['body'] ?? '');

            if (isset($respHeaders['mcp-session-id']) && $respHeaders['mcp-session-id'] !== '') {
                $this->sessionId = $respHeaders['mcp-session-id'];
            }

            $contentType = strtolower($respHeaders['content-type'] ?? '');
            $requestId = $respHeaders['x-request-id'] ?? null;

            if ($status < 200 || $status >= 300) {
                $retryAfterSeconds = DosLawClient::parseRetryAfterHeader($respHeaders);
                if ($retryable && ($status === 429 || $status === 503) && $attempt < $this->maxRetries) {
                    $delay = DosLawClient::computeRetryDelaySeconds(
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

                if (trim($rawBody) !== '' && str_contains($contentType, 'application/json')) {
                    $decodedErr = json_decode($rawBody, true);
                    if (is_array($decodedErr) && isset($decodedErr['error']) && is_array($decodedErr['error'])) {
                        throw $this->buildJsonRpcException($decodedErr['error'], $status, $requestId, $retryAfterSeconds, $decodedErr);
                    }
                }

                throw new LawApiException(
                    sprintf('MCP HTTP %d: %s', $status, $rawBody),
                    $status,
                    Constants::ERR_CODE_INTERNAL_ERROR,
                    $requestId,
                    $retryAfterSeconds,
                    ['rawBody' => $rawBody],
                    null,
                    [$this->apiKey],
                );
            }

            if (str_contains($contentType, 'text/event-stream')) {
                $parsed = self::parseSseJsonRpc($rawBody, $id);
            } else {
                $parsed = json_decode($rawBody, true);
                if (!is_array($parsed)) {
                    throw new LawApiException(
                        'doslaw: decode MCP JSON-RPC response failed',
                        $status,
                        Constants::ERR_CODE_INTERNAL_ERROR,
                        $requestId,
                        null,
                        ['rawBody' => $rawBody],
                        null,
                        [$this->apiKey],
                    );
                }
            }

            if (isset($parsed['error']) && is_array($parsed['error'])) {
                throw $this->buildJsonRpcException($parsed['error'], $status, $requestId, null, $parsed);
            }

            if (($parsed['id'] ?? null) !== $id) {
                throw new LawApiException(
                    sprintf('doslaw: MCP JSON-RPC response id mismatch (expected %d)', $id),
                    $status,
                    Constants::ERR_CODE_INTERNAL_ERROR,
                    $requestId,
                    null,
                    ['body' => $parsed],
                    null,
                    [$this->apiKey],
                );
            }

            $result = $parsed['result'] ?? [];

            return is_array($result) ? $result : [];
        }
    }

    /**
     * @param array<string, mixed> $err
     * @param array<string, mixed> $envelope
     */
    private function buildJsonRpcException(
        #[\SensitiveParameter] array $err,
        int $httpStatus,
        ?string $requestId,
        ?int $retryAfterSeconds,
        #[\SensitiveParameter] array $envelope,
    ): LawApiException {
        $rawCode = $err['code'] ?? null;
        $errMessage = isset($err['message']) && is_string($err['message']) && $err['message'] !== ''
            ? $err['message']
            : 'Unknown MCP error';
        $bodyRequestId = isset($err['request_id']) && is_string($err['request_id']) && trim($err['request_id']) !== ''
            ? trim($err['request_id'])
            : $requestId;

        if (is_int($rawCode)) {
            return new LawApiException(
                sprintf('MCP JSON-RPC error %d: %s', $rawCode, $errMessage),
                $httpStatus,
                (string) $rawCode,
                $bodyRequestId,
                $retryAfterSeconds,
                [
                    'jsonRpcCode' => $rawCode,
                    'data' => $err['data'] ?? null,
                    'body' => $envelope,
                ],
                null,
                [$this->apiKey],
            );
        }

        $gatewayCode = is_string($rawCode) && trim($rawCode) !== ''
            ? trim($rawCode)
            : Constants::ERR_CODE_INTERNAL_ERROR;
        $details = ['body' => $envelope];
        if (isset($err['type']) && is_string($err['type']) && $err['type'] !== '') {
            $details['type'] = $err['type'];
        }
        if (array_key_exists('data', $err)) {
            $details['data'] = $err['data'];
        }

        return new LawApiException(
            $errMessage,
            $httpStatus,
            $gatewayCode,
            $bodyRequestId,
            $retryAfterSeconds,
            $details,
            null,
            [$this->apiKey],
        );
    }

    /**
     * @param array<string, mixed> $params
     */
    private static function requireNonEmptyString(array $params, string $key, string $method): string
    {
        $val = $params[$key] ?? null;
        if (!is_string($val) || trim($val) === '') {
            throw new \InvalidArgumentException(sprintf('doslaw: MCP %s requires a non-empty %s', $method, $key));
        }

        return trim($val);
    }
}
