# `dos-ai/law` (PHP 8.2+ SDK)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

SDK PHP 8.2+ chính thức không phụ thuộc thư viện ngoài (*zero-dependency*, giấy phép `Apache-2.0`) cho **DOS Legal Core API (`https://api.dos.ai/v1/law`, `https://api.dos.ai/mcp/law`, [Luat.app](https://luat.app))**:

- `DosLawClient` — Client REST v1 bao phủ đầy đủ **27 thao tác v1** (20 pháp luật cốt lõi + 7 Rủi ro Doanh nghiệp & Quyền lợi) + `getOpenApiSpec()` (`https://api.dos.ai/v1/law`), bắt buộc `https://` cho máy chủ ngoài *loopback*, tự động thử lại có giới hạn cho `429`/`503` tuân theo `Retry-After`, ghi nhận `X-Request-Id`, dùng `ext-curl` thuần PHP kèm phương án dự phòng `stream_context_create`, và hỗ trợ chèn transport tùy biến.
- `DosLawMcpClient` — Client Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) kết nối tới `https://api.dos.ai/mcp/law`, hỗ trợ bắt tay `initialize` + `notifications/initialized`, duy trì phiên `Mcp-Session-Id`, header `MCP-Protocol-Version`, giải mã cả JSON lẫn `text/event-stream` (SSE), `listTools()`, `callTool()` và 14 hàm gọi công cụ có định kiểu (12 pháp luật cốt lõi + 2 Rủi ro Doanh nghiệp).
- `TaxCode` — Bộ kiểm tra và phân loại MST / CCCD HKD Việt Nam chuẩn ASCII nghiêm ngặt (`isValid`, `classifyKind` -> `enterprise`, `branch`, `household`).
- `Webhooks` — Ký và xác thực chữ ký HMAC-SHA256 theo thời gian hằng (`hash_equals`) cho các header `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id` (UUID chuẩn), `X-DOS-Legal-Signature: v1=...` với cửa sổ chống phát lại ±300 giây.
- `Uri` — Phân tích, kiểm tra hợp lệ, chuẩn hóa số hiệu văn bản và tạo Canonical Legal URI (`parseCanonicalUri`, `isValidCanonicalUri`, `isValidDocumentUri`, `buildDocumentUri`, `buildNodeUri`).
- `LawApiException` — Ngoại lệ chuẩn hóa (`httpStatus`, `errorCode`, `requestId`, `retryAfterSeconds`, `details`), tự động che giấu mọi khóa `dos_sk_...` và Bearer token.

## Cài đặt

### Composer (Packagist)

```bash
composer require dos-ai/law
```

Yêu cầu PHP `>= 8.2`, `ext-json` và `ext-hash` (không có thư viện bên thứ ba; tự động dùng `ext-curl` nếu có hoặc rơi về PHP streams).

> **Ghi chú Packagist & Bản phát hành:** `sdks/php/composer.json` được cấu hình sẵn sàng cho phân phối trên [Packagist](https://packagist.org/packages/dos-ai/law) thông qua mirror `git subtree split` của thư mục `sdks/php/` gắn tag `v*` (cấu hình `archive.exclude` loại bỏ `/tests` và `/bin/conformance.php` khỏi bản dist). Xem chi tiết thiết lập và trạng thái workflow tại [`docs/vi/PUBLISHING.md`](../../docs/vi/PUBLISHING.md).

### Gói nén GitHub Release & Dùng trực tiếp không cần Composer

Nếu bạn muốn cài đặt từ bản lưu trữ phát hành cố định hoặc chạy không cần Composer, hãy tải tarball phát hành tại **[GitHub Releases](https://github.com/DOS/Luat/releases)**, kiểm tra checksum, giải nén và nạp trực tiếp bộ autoloader PSR-4 tích hợp sẵn:

```php
<?php
// Từ tarball mã nguồn monorepo:
require_once __DIR__ . '/sdks/php/src/Autoload.php';
// Hoặc từ bản nén PHP SDK độc lập (thư mục gốc = sdks/php):
// require_once __DIR__ . '/src/Autoload.php';
```

Quản lý API key tại **[https://luat.app/api-mcp](https://luat.app/api-mcp)**. Không bao giờ commit khóa `dos_sk_...` thật vào mã nguồn.

## Hướng dẫn nhanh (PHP thuần)

### 1. Tìm kiếm pháp luật lưỡng thời & Lọc danh mục (REST v1)

```php
<?php
declare(strict_types=1);

require_once __DIR__ . '/vendor/autoload.php'; // hoặc src/Autoload.php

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

    echo sprintf("Độ tin cậy=%s, Số trích dẫn=%d\n", $pack['confidence'], count($pack['evidence']));
    foreach ($pack['evidence'] as $item) {
        echo sprintf("- %s (%s): %s\n", $item['doc_number'], $item['node_uri'], $item['excerpt']);
    }
} catch (LawApiException $e) {
    fwrite(STDERR, sprintf(
        "Lỗi API %d (%s, request_id=%s): %s\n",
        $e->httpStatus,
        $e->errorCode ?? 'UNKNOWN',
        $e->requestId ?? 'none',
        $e->getMessage()
    ));
}
```

### 2. Gọi công cụ Streamable HTTP MCP `2025-03-26`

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

### 3. Xác thực Webhook Legal Watch & Phân tích Canonical URI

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

## Tích hợp với Laravel

Đăng ký `DosLawClient` dạng singleton trong `app/Providers/AppServiceProvider.php`:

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

Xác thực webhook Legal Watch trong controller Laravel (`app/Http/Controllers/LawWebhookController.php`):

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

        // Xử lý $event['event_type'] đảm bảo idempotent theo $verified['deliveryId']
        return response()->json(['status' => 'processed', 'delivery_id' => $verified['deliveryId']]);
    }
}
```

## Phạm vi Endpoint & Công cụ

- **27 thao tác REST v1 (+ `getOpenApiSpec`):** `browseCatalog`, `searchLaws`, `getArticle`, `getLawAsOf`, `checkEffectiveness`, `compareVersions` (hỗ trợ `word_diff_ops` và metadata văn bản sửa đổi Wave 2), `getRelatedLaws`, `getRecentChanges`, `getWikiTopic`, `getWikiTopicBySlug`, `verifyCitation`, `checkObligations`, `assessRegulatoryImpact` (đánh giá tác động quy phạm xác định trước/sau giữa `date_a` và `date_b`, liên kết diff điều khoản với biến động nghĩa vụ tuân thủ `human_approved`, luôn trả `human_review_required: true`), `subscribeChanges` (hỗ trợ chỉ `doc_uris`, `subscription_scope`, `delivery_mode`, `webhook_url` HTTPS tùy chọn/null), `listWatchSubscriptions`, `deleteWatchSubscription`, `submitFeedback`, `listAnnotations`, `createAnnotation`, `deleteAnnotation`, `getEntitlements`, `checkBusinessRisk`, `checkInvoiceVendorRisk`, `listMstWatchlist`, `addMstWatchlist`, `deleteMstWatchlistItem`, `createBusinessRiskCorrection`, `getOpenApiSpec`.
- **14 công cụ MCP `2025-03-26`:** `searchLaws`, `getArticle`, `getLawAsOf`, `checkEffectiveness`, `compareVersions`, `getRelatedLaws`, `getRecentChanges`, `getWikiTopic`, `verifyCitation`, `checkObligations`, `assessRegulatoryImpact`, `subscribeChanges`, `checkBusinessRisk`, `checkInvoiceVendorRisk`.
- **An toàn ghi dữ liệu:** Các thao tác ghi (`subscribeChanges`, `submitFeedback`, `createAnnotation`, `addMstWatchlist`, `createBusinessRiskCorrection`) không bao giờ tự động thử lại; SDK từ chối nghiêm ngặt `tenant_org_id` và `webhook_url` không dùng `https://`; `checkBusinessRisk` luôn gửi `tax_code` qua thân JSON POST (không bao giờ qua query string).

## Công cụ dòng lệnh (`dos-law-check`)

Gói SDK đi kèm CLI `dos-law-check` không phụ thuộc thư viện ngoài (`bin/dos-law-check`, đã khai báo trong `"bin"` của `composer.json`) để kiểm tra nhanh môi trường, xác thực Streamable HTTP MCP `2025-03-26`, kiểm tra mã/URL biểu mẫu, tải `.docx` và tra cứu danh mục văn bản:

```bash
# Khi cài qua Composer:
vendor/bin/dos-law-check --version
vendor/bin/dos-law-check doctor --mock --json
vendor/bin/dos-law-check mcp-test --mock --all --json

# Hoặc chạy trực tiếp không cần Composer (tự nạp PSR-4 autoload):
php sdks/php/bin/dos-law-check doctor --offline --json
php sdks/php/bin/dos-law-check templates --validate-id curated:hop-dong-lao-dong --json
php sdks/php/bin/dos-law-check templates --check-url https://dichvucong.gov.vn/files/mau-01.docx --json
DOS_API_KEY="dos_sk_..." php sdks/php/bin/dos-law-check catalog --q "hóa đơn điện tử" --limit 5
```

- **Bảo mật:** Tự động che giấu `dos_sk_...`, `Authorization: Bearer ...`, `X-API-Key: ...` và giá trị `DOS_API_KEY` trên cả stdout lẫn stderr; bắt buộc `https://` cho mọi máy chủ ngoài *loopback*; từ chối `catalog --q` dài hơn 160 ký tự trước khi gọi HTTP (mã thoát `2`) và cảnh báo ra stderr khi phản hồi có `degraded === true`.

## Phát triển & Kiểm thử

```bash
php sdks/php/tests/run.php
php sdks/php/tests/cli_test.php
php sdks/php/bin/conformance.php --mode=constants,uri < input.json
```
