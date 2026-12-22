# `dos-ai/law` (PHP 8.2+ SDK)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Official, zero-dependency PHP 8.2+ SDK (`Apache-2.0`) for **DOS Legal Core API (`https://api.dos.ai/v1/law`, `https://api.dos.ai/mcp/law`, [Luat.app](https://luat.app))**:

- `DosLawClient` — REST v1 client covering all 27 verified endpoints (20 core legal + 7 Business Risk & Entitlements) + `getOpenApiSpec()` (`https://api.dos.ai/v1/law`), with HTTPS enforcement on non-loopback URLs, bounded automatic retries on HTTP `429`/`503` honoring `Retry-After`, `X-Request-Id` capture, pure PHP `ext-curl` transport with automatic `stream_context_create` fallback, and injectable HTTP transport.
- `DosLawMcpClient` — Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) client targeting `https://api.dos.ai/mcp/law`, handling `initialize` + `notifications/initialized`, `Mcp-Session-Id` sticky sessions, `MCP-Protocol-Version`, JSON and `text/event-stream` (SSE) responses, `listTools()`, `callTool()`, and typed helpers for all 14 canonical MCP tools (12 core legal + 2 Business Risk).
- `TaxCode` — Strict ASCII Vietnamese MST / CCCD HKD validator and classifier (`isValid`, `classifyKind` -> `enterprise`, `branch`, `household`).
- `Webhooks` — Constant-time (`hash_equals`) HMAC-SHA256 webhook signing and verification (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id` strict UUID, `X-DOS-Legal-Signature: v1=...`) with ±300s replay protection.
- `Uri` — Canonical ELI/AKN URI parser, validator, normalizer, and builders (`parseCanonicalUri`, `isValidCanonicalUri`, `isValidDocumentUri`, `buildDocumentUri`, `buildNodeUri`).
- `LawApiException` — Structured error mapping (`httpStatus`, `errorCode`, `requestId`, `retryAfterSeconds`, `details`) with automatic API key and Bearer token redaction.

## Installation

### Composer (Packagist)

```bash
composer require dos-ai/law
```

Requires PHP `>= 8.2`, `ext-json`, and `ext-hash` (zero third-party runtime dependencies; uses `ext-curl` when available and falls back to PHP streams automatically).

> **Packagist & Release Notes:** `sdks/php/composer.json` is configured for [Packagist](https://packagist.org/packages/dos-ai/law) distribution via a subtree-split mirror of `sdks/php/` tagged on `v*` releases (`archive.exclude` strips `/tests` and `/bin/conformance.php` from dist archives). See [`docs/PUBLISHING.md`](../../docs/PUBLISHING.md) for maintainer setup and workflow status.

### GitHub Release Tarball & Zero-Composer Autoloader

If you prefer installing from a pinned release archive or running without Composer, download the release tarball from **[GitHub Releases](https://github.com/DOS/Luat/releases)**, verify its checksum, extract it, and include the built-in PSR-4 autoloader:

```php
<?php
// From the monorepo source tarball:
require_once __DIR__ . '/sdks/php/src/Autoload.php';
// Or from a standalone PHP SDK archive (root = sdks/php):
// require_once __DIR__ . '/src/Autoload.php';
```

Manage your API keys at **[https://luat.app/api-mcp](https://luat.app/api-mcp)**. Never commit real `dos_sk_...` keys to source control.

## Quickstart (Plain PHP)

### 1. Bitemporal Legal Search & Catalog Filtering (REST v1)

```php
<?php
declare(strict_types=1);

require_once __DIR__ . '/vendor/autoload.php'; // or src/Autoload.php

use Dos\Law\DosLawClient;
use Dos\Law\LawApiException;

$client = new DosLawClient(
    apiKey: getenv('DOS_API_KEY') ?: '',
    maxRetries: 2,
);

try {
    $pack = $client->searchLaws([
        'query' => 'hóa đơn điện tử khởi tạo từ máy tính tiền',
        'domains' => ['tax', 'einvoice'],
        'as_of_date' => '2026-01-01',
        'doc_type' => 'nd',
        'status' => 'effective',
        'year' => 2020,
        'search_in' => 'content',
    ]);

    echo sprintf("Confidence=%s, Matches=%d\n", $pack['confidence'], count($pack['evidence']));
    foreach ($pack['evidence'] as $item) {
        echo sprintf("- %s (%s): %s\n", $item['doc_number'], $item['node_uri'], $item['excerpt']);
    }
} catch (LawApiException $e) {
    fwrite(STDERR, sprintf(
        "API error %d (%s, request_id=%s): %s\n",
        $e->httpStatus,
        $e->errorCode ?? 'UNKNOWN',
        $e->requestId ?? 'none',
        $e->getMessage()
    ));
}
```

### 2. Streamable HTTP MCP `2025-03-26` Tool Call

```php
<?php
use Dos\Law\DosLawMcpClient;

$mcp = new DosLawMcpClient(apiKey: getenv('DOS_API_KEY') ?: '');
$mcp->initialize();

$res = $mcp->checkEffectiveness([
    'doc_uri_or_node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
    'as_of_date' => '2025-12-31',
]);

$eff = DosLawMcpClient::extractStructuredContent($res);
echo $eff['effectiveness_status'] . "\n";
```

### 3. Legal Watch Webhook Verification & Canonical URI Parsing

```php
<?php
use Dos\Law\LawApiException;
use Dos\Law\Uri;
use Dos\Law\Webhooks;

$rawBody = file_get_contents('php://input') ?: '';
$headers = function_exists('getallheaders') ? getallheaders() : [];

try {
    $verified = Webhooks::assertValidWebhookSignature(
        secret: getenv('DOS_LEGAL_WEBHOOK_SECRET') ?: '',
        rawBody: $rawBody,
        headers: $headers,
    );
    $event = Webhooks::parseWebhookEvent($rawBody);
    http_response_code(200);
    echo json_encode(['status' => 'processed', 'delivery_id' => $verified['deliveryId']]);
} catch (LawApiException $e) {
    http_response_code(401);
    echo json_encode(['error' => $e->errorCode, 'message' => $e->getMessage()]);
}

$parsed = Uri::parseCanonicalUri('vn/nd/2020/123-nd-cp/art-10/cl-2');
// ['docUri' => 'vn/nd/2020/123-nd-cp', 'nodeType' => 'clause', ...]
```

## Laravel Integration Example

Bind `DosLawClient` as a singleton in `app/Providers/AppServiceProvider.php`:

```php
<?php
namespace App\Providers;

use Dos\Law\DosLawClient;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(DosLawClient::class, function (): DosLawClient {
            return new DosLawClient(
                apiKey: (string) config('services.dos_law.api_key'),
                timeoutSeconds: 15.0,
                maxRetries: 2,
            );
        });
    }
}
```

Verify incoming Legal Watch webhooks in a Laravel controller (`app/Http/Controllers/LawWebhookController.php`):

```php
<?php
namespace App\Http\Controllers;

use Dos\Law\LawApiException;
use Dos\Law\Webhooks;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class LawWebhookController extends Controller
{
    public function __invoke(Request $request): JsonResponse
    {
        $rawBody = $request->getContent();
        try {
            $verified = Webhooks::assertValidWebhookSignature(
                secret: (string) config('services.dos_law.webhook_secret'),
                rawBody: $rawBody,
                headers: $request->headers->all(),
            );
            $event = Webhooks::parseWebhookEvent($rawBody);
        } catch (LawApiException $e) {
            return response()->json(['error' => $e->errorCode], 401);
        }

        // Handle $event['event_type'] idempotently using $verified['deliveryId']
        return response()->json(['status' => 'processed', 'delivery_id' => $verified['deliveryId']]);
    }
}
```

## Endpoint & Tool Coverage

- **27 REST v1 operations (+ `getOpenApiSpec`):** `browseCatalog`, `searchLaws`, `getArticle`, `getLawAsOf`, `checkEffectiveness`, `compareVersions` (including Wave 2 `word_diff_ops` and amendment provenance), `getRelatedLaws`, `getRecentChanges`, `getWikiTopic`, `getWikiTopicBySlug`, `verifyCitation`, `checkObligations`, `assessRegulatoryImpact` (deterministic before-vs-after regulatory impact assessment correlating legal diffs with `human_approved` compliance obligation deltas, always `human_review_required: true`), `subscribeChanges` (supports `doc_uris`-only, `subscription_scope`, `delivery_mode`, optional/nullable HTTPS `webhook_url`), `listWatchSubscriptions`, `deleteWatchSubscription`, `submitFeedback`, `listAnnotations`, `createAnnotation`, `deleteAnnotation`, `getEntitlements`, `checkBusinessRisk`, `checkInvoiceVendorRisk`, `listMstWatchlist`, `addMstWatchlist`, `deleteMstWatchlistItem`, `createBusinessRiskCorrection`, `getOpenApiSpec`.
- **14 MCP `2025-03-26` tools:** `searchLaws`, `getArticle`, `getLawAsOf`, `checkEffectiveness`, `compareVersions`, `getRelatedLaws`, `getRecentChanges`, `getWikiTopic`, `verifyCitation`, `checkObligations`, `assessRegulatoryImpact`, `subscribeChanges`, `checkBusinessRisk`, `checkInvoiceVendorRisk`.
- **Write safety:** Mutating calls (`subscribeChanges`, `submitFeedback`, `createAnnotation`, `addMstWatchlist`, `createBusinessRiskCorrection`) are never auto-retried, `tenant_org_id` and non-HTTPS `webhook_url` are strictly rejected, and `checkBusinessRisk` always sends `tax_code` in the JSON POST body (never in a query string).

## CLI (`dos-law-check`)

This package ships a zero-dependency `dos-law-check` CLI (`bin/dos-law-check`, registered in `composer.json` `"bin"`) for offline diagnostics, Streamable HTTP MCP `2025-03-26` verification, template ID/URL validation & `.docx` export, and catalog search:

```bash
# Via Composer:
vendor/bin/dos-law-check --version
vendor/bin/dos-law-check doctor --mock --json
vendor/bin/dos-law-check mcp-test --mock --all --json

# Or directly without Composer (built-in PSR-4 autoload fallback):
php sdks/php/bin/dos-law-check doctor --offline --json
php sdks/php/bin/dos-law-check templates --validate-id curated:hop-dong-lao-dong --json
php sdks/php/bin/dos-law-check templates --check-url https://dichvucong.gov.vn/files/mau-01.docx --json
DOS_API_KEY="dos_sk_..." php sdks/php/bin/dos-law-check catalog --q "hóa đơn điện tử" --limit 5

# Vietnam HS Code & FTA Tariff CLI (offline --normalize & --mock + live REST):
php sdks/php/bin/dos-law-check hs --normalize 8471.30.20 --json
php sdks/php/bin/dos-law-check hs search "máy tính xách tay" --mock --json
php sdks/php/bin/dos-law-check hs detail 0901.21.10 --regime EVFTA --mock --json
php sdks/php/bin/dos-law-check hs calc 0901.21.10 --cif 10000 --currency USD --exchange-rate 25400 --regime EVFTA --mock --json
```

- **Security:** Automatically redacts `dos_sk_...`, `Authorization: Bearer ...`, `X-API-Key: ...`, and `DOS_API_KEY` values across both stdout and stderr; enforces `https://` for all non-loopback URLs; rejects `catalog --q` > 160 characters pre-HTTP (exit code `2`) and emits a degraded-mode warning to stderr when `degraded === true`.

## Development & Tests

```bash
php sdks/php/tests/run.php
php sdks/php/tests/cli_test.php
php sdks/php/bin/conformance.php --mode=constants,uri < input.json
```
