# FastAPI Full-Stack Web Starter (`dos-law` SDK)

A production-oriented, zero-third-party-runtime-dependency FastAPI full-stack web starter integrating the official Python `dos-law` SDK (`DosLawClient` / `AsyncDosLawClient`) against the canonical DOS Legal Core REST v1 API (`https://api.dos.ai/v1/law`).

## Key Capabilities

- **Strictly server-side credentials**: `DOS_API_KEY` and `DOS_LAW_WEBHOOK_SECRET` stay exclusively on the server and are never rendered into HTML or returned in API error payloads (with automatic secret redaction for `dos_sk_...`, `Bearer ...`, `Authorization`, and `X-API-Key`).
- **6 canonical server-side routes**:
  1. `GET /api/law/search?q=&domain=&as_of=` — Semantic & statutory search (`search_laws`) returning `EvidencePack` citations with VBHN editorial annotations.
  2. `GET /api/law/catalog?q=&domain=&limit=&offset=` — Legal catalog browsing (`browse_catalog`) enforcing trimmed `q` ≤ 160 chars (`400` before any upstream HTTP call) and propagating `degraded: true` with `Cache-Control: no-store` and a warning banner.
  3. `GET /api/law/effectiveness?uri=&as_of=` — Point-in-time effectiveness check (`check_effectiveness`) with canonical ELI/AKN URI validation and VBHN (`is_consolidated_legal_doc_ref`) editorial badge.
  4. `GET /api/law/templates?q=&category=&docx=` & `GET /api/law/templates/<id>` (plus `GET /api/law/templates/<id>/docx`) — Official & curated legal templates (`list_templates` / `get_template`) with `.docx` export links and sanitized official government download URLs.
  5. `POST /api/law/risk` — Vietnamese MST business risk (`check_business_risk`) and point-in-time invoice vendor risk (`check_invoice_vendor_risk`) with clean `401`/`402`/`503` handling and `Cache-Control: no-store`.
  6. `POST /api/law/webhooks/legal-watch` — Raw-body HMAC-SHA256 verification via `verify_webhook_signature` (`401` on invalid/stale signature, `413` on body > 1 MiB) + bounded TTL replay cache (`X-DOS-Legal-Delivery-Id`) returning idempotent `200 {"ok": true, "duplicate": true, "processed": false}` on replay.
- **XSS-safe server-rendered HTML UI (`GET /`)**: Escapes all dynamic text with `html.escape`, displays VBHN editorial badges and degraded-mode warnings, and sets `X-Content-Type-Options: nosniff`, `Content-Security-Policy`, and `Cache-Control: no-store`.
- **SSRF guard**: `validate_base_url` allows only `https://` for remote hosts or exact loopback `http://` (`127.0.0.1`, `localhost`, `::1`), blocking redirects, embedded credentials, non-canonical IPv4 literals, private IPs, and cloud metadata hosts.

## Files

| File | Purpose |
| --- | --- |
| `app_core.py` | Pure Python 3.11+ stdlib + `dos_law` request dispatcher (`handle_request`), SSRF guard, secret redactor, TTL replay cache, and XSS-safe HTML renderer. |
| `preview_server.py` | Zero-dependency local HTTP server (`ThreadingHTTPServer`) runnable with `python3 -B examples/fastapi-app/preview_server.py`. |
| `adapters/main.py.example` | Drop-in FastAPI adapter using `lifespan` + `AsyncDosLawClient`, `APIRouter`, and `await request.body()` raw-bytes HMAC verification. |
| `test_fastapi_app.py` | Loopback mock DOS Legal API integration & security test suite + `ast.parse()` validation of `adapters/main.py.example`. |
| `.env.example` | Environment variable template. |
| `requirements.txt` | `dos-law>=0.42.0` plus optional commented `fastapi` / `uvicorn` dependencies. |

## Quickstart

### 1. Run the zero-dependency preview server

```bash
cp examples/fastapi-app/.env.example examples/fastapi-app/.env
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export DOS_LAW_WEBHOOK_SECRET="replace_me_with_16_plus_chars"
export PORT=8000

python3 -B examples/fastapi-app/preview_server.py
```

### 2. Run the drop-in FastAPI adapter with Uvicorn

```bash
cp examples/fastapi-app/adapters/main.py.example examples/fastapi-app/main.py
pip install "dos-law>=0.42.0" "fastapi>=0.115.0" "uvicorn[standard]>=0.34.0"
uvicorn main:app --app-dir examples/fastapi-app --host 127.0.0.1 --port 8000 --reload
```

### 3. Run the test suite (zero third-party deps)

```bash
PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/fastapi-app -v
```
