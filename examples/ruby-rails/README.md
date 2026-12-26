# Ruby on Rails & Rack Enterprise Legal Compliance & HMAC Webhook Starter

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency enterprise **Ruby 3.2–4.0+** starter (`VERSION = "0.55.0"`, `Apache-2.0`) for **Ruby on Rails**, **Rack**, **Sinatra**, and **Hanami** integrating with **[DOS Legal Core API (`https://api.dos.ai/v1/law`)](https://luat.app/api-mcp)** and **[Luat.app](https://luat.app)** using pure Ruby standard library only (zero external gems, zero `webrick` dependency).

> **Disclaimer (EN):** Not legal or tax advice. For general Vietnamese legal and compliance reference only — always verify supplier tax status and e-invoices on `https://hoadondientu.gdt.gov.vn/` and Administrative Procedures (TTHC) on `https://dichvucong.gov.vn/`, and consult a licensed lawyer or certified tax adviser before making binding decisions.
>
> **Miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý hoặc thuế. Thông tin chỉ mang tính tham khảo tuân thủ pháp luật Việt Nam — luôn đối chiếu trực tiếp tình trạng MST và hóa đơn điện tử trên `https://hoadondientu.gdt.gov.vn/` cùng Thủ tục hành chính (TTHC) trên `https://dichvucong.gov.vn/`, đồng thời tham khảo luật sư hoặc chuyên gia thuế trước khi ra quyết định có giá trị ràng buộc.

> **Security:** Never commit real `DOS_API_KEY` (`dos_sk_...`) or `DOS_LEGAL_WEBHOOK_SECRET` values, and never commit `vendor/` or `.env`. Every webhook, SSRF, and compliance guard in this starter is strictly **fail-closed**: constant-time `HMAC-SHA256` verification (`OpenSSL.fixed_length_secure_compare`), **±300s replay protection**, header-to-body `delivery_id` binding, thread-safe `Mutex` bounded TTL replay cache with **in-flight processing lock**, **1 MiB** body cap (`413 PAYLOAD_TOO_LARGE`), hardened security headers (`Cache-Control: no-store`, `X-Content-Type-Options: nosniff`), and automatic `HOLD` gating on `EXECUTION_GATE_BLOCKED`.

---

## Architecture & Files

| File | Purpose |
|---|---|
| `lib/dos_law_rails.rb` | Zero-dependency library loader (`require_relative`) |
| `lib/dos_law_rails/version.rb` | Package version anchor (`0.55.0`), `Apache-2.0`, and bilingual EN/VI disclaimers |
| `lib/dos_law_rails/security.rb` | Pre-HTTP & outbound `dos_sk_` leak detection (raw + percent-encoded), deep secret redaction, strict HTTPS allowlist (`https://api.dos.ai/v1/law`) & private-IP/SSRF blocker, bounded `read_bounded_io` (`413`), DVCQG/HS/MST validators, hardened `Net::HTTP` client, and security headers |
| `lib/dos_law_rails/webhook_replay_cache.rb` | Thread-safe (`Mutex`) bounded-capacity TTL cache with `delivery_id` deduplication, atomic `:in_flight` lock against concurrent duplicate races, FIFO eviction of `:done` entries only, and failure rollback (`release`/`forget`) |
| `lib/dos_law_rails/webhook_verifier.rb` | `DosLawWebhookVerifier`: constant-time `HMAC-SHA256` over `"<timestamp>.<raw_body>"` for `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature: v1=<hex>`, ±300s window, duplicate-header rejection, header/body `delivery_id` binding, and all 4 canonical `WebhookEvent` union branches |
| `lib/dos_law_rails/compliance_guard.rb` | `LegalComplianceGuard`: fail-closed `HOLD`/`WARN`/`ALLOW` engine for `EXECUTION_GATE_BLOCKED`, Law `48/2024/QH15` `5,000,000 VND` cashless threshold, `#11148` `impact_basis` & `operative_amending_acts`, `VBHN` non-operative reference separation, `#545` Decree `01/2021/NĐ-CP` → `168/2025/NĐ-CP`, canonical DVCQG TTHC codes, and HS/FTA tariff C/O guard |
| `lib/dos_law_rails/rack_webhook_middleware.rb` | Drop-in Rack middleware `call(env)` enforcing `405`/`413`/`401`/`400`/`409`/`500` and forwarding verified event in `env["dos_law.webhook_event"]` |
| `lib/dos_law_rails/demo_server.rb` | Hardened pure-`TCPServer` loopback `127.0.0.1` HTTP/1.1 demo server (`GET /healthz`, `POST /webhooks/dos-legal`, `POST /compliance/evaluate`) with strict `Content-Length` & streaming byte cap (`413`) |
| `bin/demo_server` | Loopback demo server CLI launcher reading `DOS_LEGAL_WEBHOOK_SECRET`, `DOS_DEMO_HOST`, and `DOS_DEMO_PORT` from ENV |
| `templates/config/initializers/dos_law.rb` | Drop-in Ruby on Rails initializer wiring `RackWebhookMiddleware` and ENV-backed credentials |
| `templates/app/controllers/dos_legal_webhooks_controller.rb` | Drop-in Rails `ActionController::API` controller handling all 4 `WebhookEvent` union branches + `/compliance/evaluate` |
| `test/run_tests.rb` | 100% offline pure-Ruby Minitest suite (zero external gems, live loopback HTTP tests) |

---

## Quickstart (Zero External Gems)

### 1. Prerequisites

- **Ruby 3.2+** (tested up to **Ruby 4.0** using pure stdlib: `socket`, `json`, `openssl`, `uri`, `time`, `net/http`, `ipaddr`, `securerandom`, `stringio`, `set`).
- A **DOS API key (`dos_sk_...`)** from **[https://app.dos.ai](https://app.dos.ai)** and a **Legal Watch webhook signing secret** (`DOS_LEGAL_WEBHOOK_SECRET`, ≥ 16 non-placeholder characters).

### 2. Configure Environment

```bash
cp examples/ruby-rails/.env.example examples/ruby-rails/.env
```

Set credentials in your Rails `.env` or encrypted credentials (never commit real secrets):

```bash
DOS_API_KEY="dos_sk_replace_me"
DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
DOS_LEGAL_WEBHOOK_SECRET="whsec_replace_with_at_least_16_chars"
```

### 3. Rails Drop-in Integration (Zeitwerk-Safe)

1. Copy `examples/ruby-rails/lib/dos_law_rails.rb` and `examples/ruby-rails/lib/dos_law_rails/` into your Rails app's `lib/` directory.
2. **Exclude from Zeitwerk autoloading** in `config/application.rb` (Rails 7.1+):

```ruby
config.autoload_lib(ignore: %w[assets tasks dos_law_rails dos_law_rails.rb])
```

3. Copy `examples/ruby-rails/templates/config/initializers/dos_law.rb` to `config/initializers/dos_law.rb` (loads the library explicitly via `require`).
4. Copy `examples/ruby-rails/templates/app/controllers/dos_legal_webhooks_controller.rb` to `app/controllers/dos_legal_webhooks_controller.rb`.
5. Add routes in `config/routes.rb`:

```ruby
post "/webhooks/dos-legal", to: "dos_legal_webhooks#create"
post "/compliance/evaluate", to: "dos_legal_webhooks#evaluate"
```

### 4. Run Loopback Demo Server (Optional)

```bash
DOS_LEGAL_WEBHOOK_SECRET="whsec_your_random_32_char_secret_9a8b7c" \
DOS_DEMO_PORT=4567 \
  ruby examples/ruby-rails/bin/demo_server
```

> **Production Note (Multi-Process Puma / Kubernetes / Sidekiq):** `WebhookReplayCache` protects a single Ruby process (including multi-threaded Puma workers via `Mutex`). In multi-process or multi-node deployments, back `delivery_id` deduplication with an atomic Redis `SET NX EX` lock (`dos_law:delivery:<lowercase_uuid>`) or a PostgreSQL table with `UNIQUE(delivery_id)`.

---

## Security & Compliance Guardrails

1. **HMAC-SHA256 Webhook Verification & Replay Lock (`DosLawWebhookVerifier`, `WebhookReplayCache`, `RackWebhookMiddleware`)**
   - Verifies exact raw wire bytes (`"<timestamp>.<raw_body>"`) before JSON parsing using `OpenSSL.fixed_length_secure_compare`.
   - Enforces `413 PAYLOAD_TOO_LARGE` (1 MiB default), `401 WEBHOOK_SIGNATURE_INVALID` / `WEBHOOK_REPLAY_EXPIRED` (±300s window), header-to-body `delivery_id` binding, and `409 DUPLICATE_DELIVERY` on replays or concurrent in-flight races.
   - Automatically rolls back (`release`) the `delivery_id` if a downstream handler raises or returns `5xx`, enabling safe upstream retries.

2. **E-Invoice Vendor Risk & Law `48/2024/QH15` Cashless Threshold (`LegalComplianceGuard#evaluate_invoice_vendor_risk`)**
   - Validates Vietnamese MST/CCCD (`10`, `10-3`, or `12` ASCII digits) pre-HTTP.
   - Fails closed to `HOLD` (`HOLD_PAYMENT`) on `EXECUTION_GATE_BLOCKED`, adverse/unverified `temporal_verdict`, or API errors.
   - Enforces **Law `48/2024/QH15`** (`5,000,000 VND` cashless threshold from `2025-07-01`, and `20,000,000 VND` prior to `2025-07-01`): blocks cash settlement (`HOLD`) and flags unverified payment vouchers (`WARN`).

3. **`#11148` Regulatory Impact & `VBHN` Non-Operative Reference Separation (`evaluate_regulatory_impact`, `evaluate_citation`)**
   - Inspects `impact_basis` (`mapped_obligations` | `unmapped_text_change` | `no_change`), separates `operative_amending_acts` from consolidated editorial texts (*Văn bản hợp nhất / VBHN*), and fails closed (`HOLD`, `human_review_required: true`) on `unmapped_text_change`, unknown bases, or VBHN-only legal citations.

4. **`#545` Decree `01/2021/NĐ-CP` → `168/2025/NĐ-CP` & Canonical DVCQG TTHC Drift Guard (`evaluate_procedure_drift`)**
   - Strictly allowlists `https://dichvucong.gov.vn/` source URLs and detects legal-basis drift (`HOLD_DRIFT_DETECTED` / `TTHC_LEGAL_BASIS_DRIFT`) whenever a DVCQG procedure cites expired Decree `01/2021/NĐ-CP` on or after `2025-07-01` (replaced by Decree `168/2025/NĐ-CP`).
   - Canonical DVCQG TTHC codes and exact official titles:
     - `2.002043` — **Đăng ký thành lập doanh nghiệp** (*Enterprise Registration*)
     - `1.001193` — **Đăng ký khai sinh** (*Birth Registration*)
     - `1.004602` — **Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế** (*International Travel Business Licensing*)

5. **Pre-HTTP Secret Leak Detection, Deep Redaction & SSRF Guard (`Security`)**
   - Blocks raw or percent-encoded `dos_sk_` keys from ever appearing in URLs or JSON payloads (`PRE_HTTP_SECRET_LEAK_BLOCKED`), redacts secrets recursively across strings/hashes/exceptions, enforces strict HTTPS allowlist (`api.dos.ai` / `beta-api.dos.ai`), blocks private/reserved IPv4/IPv6 & cloud metadata (`169.254.169.254`, `::ffff:127.0.0.1`), and rejects HTTP redirects.

---

## Offline Verification & Tests

Run syntax checks and the full offline Ruby Minitest suite (zero gems required):

```bash
find examples/ruby-rails -name '*.rb' -print0 | xargs -0 -n1 ruby -c
ruby examples/ruby-rails/test/run_tests.rb
node --test tests/ruby-rails.test.mjs
```
