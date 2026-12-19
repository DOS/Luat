# Laravel 11 / Symfony 7 Enterprise Starter (`dos-ai/law` PHP 8.2+ SDK)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency enterprise PHP 8.2+ starter for **Laravel 11** and **Symfony 7** powered by the official zero-dependency **[`dos-ai/law`](../../sdks/php)** SDK and **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** / **[Luat.app](https://luat.app)**.

> **Security:** Never commit real `DOS_API_KEY` (`dos_sk_...`) or `DOS_LEGAL_WEBHOOK_SECRET` values, and never commit `vendor/`. Every webhook and compliance guard in this starter is **fail-closed**: constant-time HMAC-SHA256 verification (`hash_equals` via `Dos\Law\Webhooks`), **±300s replay protection**, header-to-body `delivery_id` binding, bounded TTL idempotency, **1 MiB** payload cap (`413`), and automatic `HOLD_PAYMENT` gating on `EXECUTION_GATE_BLOCKED` or adverse vendor verdicts.

---

## Architecture & Files

| File | Purpose |
|---|---|
| `src/DeliveryIdStore.php` | Bounded in-memory `delivery_id` deduplication store with case-insensitive UUID normalization, TTL eviction, and O(1) FIFO capacity capping |
| `src/DosLawWebhookMiddleware.php` | Framework-agnostic webhook verifier & dispatcher: enforces 1 MiB cap (`413`), constant-time HMAC-SHA256 + ±300s replay window (`401`), header/body `delivery_id` binding (`401`), idempotency (`409`), and dispatches all canonical `WebhookEvent` types |
| `src/LegalComplianceGuard.php` | Enterprise compliance guard: citation & consolidated document (VBHN) separation via `Dos\Law\Uri::isConsolidatedLegalDocRef(...)`, fail-closed e-invoice vendor risk `HOLD_PAYMENT` gate on `EXECUTION_GATE_BLOCKED`, and `assessRegulatoryImpact` `impact_basis` audit |
| `adapters/VerifyDosLawWebhook.php.example` | Drop-in **Laravel 11** HTTP middleware (`$request->getContent()` raw body) + `config/services.php`, `AppServiceProvider`, and `routes/api.php` snippets |
| `adapters/DosLawWebhookSubscriber.php.example` | Drop-in **Symfony 7** `EventSubscriberInterface` (`KernelEvents::REQUEST`) + controller and `config/services.yaml` snippets |
| `tests/run.php` | 100% offline PHP 8.2+ unit & loopback HTTP test suite (zero Composer install, zero external network calls) |

---

## Quickstart (Zero Composer Dependencies)

### 1. Prerequisites

- **PHP 8.2+** (`ext-hash`, `ext-json`; `ext-curl` optional — `Dos\Law\DosLawClient` falls back to PHP streams automatically).
- A **DOS API key (`dos_sk_...`)** from **[https://app.dos.ai](https://app.dos.ai)** and a **Legal Watch webhook signing secret** (`DOS_LEGAL_WEBHOOK_SECRET`, ≥ 16 characters).

### 2. Configure Environment

```bash
cp examples/php-laravel/.env.example examples/php-laravel/.env
```

Set the environment variables in your Laravel/Symfony `.env` (never commit `.env`):

```bash
DOS_API_KEY="dos_sk_replace_me"
DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
```

### 3. Framework Integration

- **Autoloading `dos-ai/law` & `src/`:** In this monorepo, `tests/run.php` loads `../../sdks/php/src/Autoload.php` directly with zero Composer install. In an existing Laravel or Symfony project, install `dos-ai/law` via Composer (or require `sdks/php/src/Autoload.php`) and map `Dos\Law\Examples\Laravel\` to `examples/php-laravel/src/` in `composer.json` PSR-4 (or copy the 3 classes into `app/Services/DosLaw/`).
- **Laravel 11:** Copy `adapters/VerifyDosLawWebhook.php.example` into `app/Http/Middleware/VerifyDosLawWebhook.php`, bind `DosLawClient`, `LegalComplianceGuard`, and `DosLawWebhookMiddleware` in `AppServiceProvider`, and register the `POST /webhooks/dos-law` route in `routes/api.php`.
- **Symfony 7:** Copy `adapters/DosLawWebhookSubscriber.php.example` into `src/EventSubscriber/DosLawWebhookSubscriber.php`, wire the services in `config/services.yaml`, and add the `POST /webhooks/dos-law` controller route.

> **Production Note (Multi-Worker PHP-FPM / Octane / FrankenPHP):** `DeliveryIdStore` is an in-process store intended for local testing and single-worker processes. In multi-worker production deployments, back `delivery_id` deduplication with an atomic Redis `SET NX EX` key (`dos_law:delivery:<lowercase_uuid>`) or a database table with a `UNIQUE(delivery_id)` constraint.

---

## Security & Compliance Guardrails

1. **Webhook Middleware (`DosLawWebhookMiddleware`)**
   - Always pass the exact raw HTTP body (`$request->getContent()`), never re-encoded JSON.
   - Returns `413 PAYLOAD_TOO_LARGE` when raw payload exceeds 1 MiB.
   - Returns `401 WEBHOOK_SIGNATURE_INVALID` or `401 WEBHOOK_REPLAY_EXPIRED` on invalid HMAC, missing/duplicate headers, stale/future timestamp (> ±300s), or header/body `delivery_id` mismatch.
   - Returns `409 DUPLICATE_DELIVERY` on replayed `delivery_id` within TTL.
   - Rolls back (`forget()`) the `delivery_id` and sanitizes secrets if a downstream handler throws (`500`), enabling safe upstream retries.

2. **Citation & VBHN Separation (`LegalComplianceGuard::auditCitation`)**
   - Uses `Dos\Law\Uri::isConsolidatedLegalDocRef(...)` to distinguish consolidated reference texts (*Văn bản hợp nhất / VBHN*) from operative primary legislation (*Luật, Nghị định, Thông tư*).
   - Fails closed (`allowed_for_binding_decision: false`) when a binding decision relies solely on a VBHN reference or an expired/unverified citation.

3. **E-Invoice Vendor Risk Gate (`LegalComplianceGuard::guardInvoiceVendorPayment`)**
   - Validates Vietnamese MST/CCCD strictly via `Dos\Law\TaxCode::isValid(...)` before making any HTTP call.
   - Returns fail-closed `HOLD_PAYMENT` whenever the API returns `EXECUTION_GATE_BLOCKED`, an adverse or unverified `temporal_verdict`, or a transport/API error.

4. **Regulatory Impact `impact_basis` Audit (`LegalComplianceGuard::auditRegulatoryImpact`)**
   - Verifies `impact_basis` (`mapped_obligations` | `unmapped_text_change` | `no_change`), separates operative amending acts from VBHN references, and enforces `human_review_required: true` on `unmapped_text_change`, elevated severity, or unknown bases.

---

## Offline Verification & Tests

Run syntax checks and the full offline test suite directly from the repository root (zero Composer install required):

```bash
find examples/php-laravel/src examples/php-laravel/tests -name '*.php' -print0 | xargs -0 -n1 php -l
php examples/php-laravel/tests/run.php
```
