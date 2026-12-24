# DOS Legal — Django 5 Full-Stack Web Starter (`dos-law` SDK v0.42.0)

> Vietnamese version: [README.vi.md](./README.vi.md)

A production-grade, zero-third-party-runtime-dependency Django 5 full-stack web starter integrating the official Python [`dos-law`](../../sdks/python) SDK (`DosLawClient`, `verify_webhook_signature`, `is_consolidated_legal_doc_ref`) against the canonical DOS Legal Core REST v1 API (`https://api.dos.ai/v1/law`).

## Highlights

- **Server-side secrets only**: `DOS_API_KEY` and `DOS_LAW_WEBHOOK_SECRET` stay strictly on the server (Django `settings` / environment variables) and are never exposed to browser HTML, JS, or error payloads.
- **Zero third-party runtime dependencies in core**: `law_portal_core.py` and `preview_server.py` run on Python 3.11+ stdlib + `dos-law` (with automatic monorepo fallback to `../../sdks/python/src`).
- **Strict SSRF & secret hygiene**: Enforces `https://` for remote hosts and literal loopback-only `http://` (`127.0.0.1`, `localhost`, `::1`), disables HTTP redirects, and redacts `dos_sk_...`, `Authorization`, `X-API-Key`, and webhook secrets from error responses.
- **All 6 canonical server-side routes + XSS-safe HTML UI**:
  - `GET /` — Server-rendered HTML UI (`html.escape`, VBHN editorial badge, `degraded` warning banner, `X-Content-Type-Options: nosniff`, `Content-Security-Policy`, `Cache-Control: no-store`).
  - `GET /api/law/search?q=&domain=&as_of=` — `search_laws` returning `EvidencePack` citations.
  - `GET /api/law/catalog?q=&domain=&limit=&offset=` — `browse_catalog`; rejects trimmed `q > 160` characters with HTTP `400` **before** any upstream HTTP request; returns `Cache-Control: no-store` and a visible warning when `degraded` is `true`.
  - `GET /api/law/effectiveness?uri=&as_of=` — `check_effectiveness` with canonical ELI/AKN URI validation and explicit VBHN (*Văn bản hợp nhất*) editorial reference badge.
  - `GET /api/law/templates?q=&category=&docx=` & `GET /api/law/templates/<id>` — `list_templates`, `get_template`, and `.docx` export (`?docx=1` or `/docx`).
  - `POST /api/law/risk` — `check_business_risk` / `check_invoice_vendor_risk` with clean `401` / `402` / `503` handling and zero secret leakage.
  - `POST /api/law/webhooks/legal-watch` — Raw-body HMAC-SHA256 verification via `verify_webhook_signature`, 1 MiB body limit (`413`), invalid/stale signature rejection (`401`), and bounded TTL replay cache keyed by `X-DOS-Legal-Delivery-Id` (`200 {"ok": true, "duplicate": true, "processed": false}` on replay).

## Quickstart (Zero-Dependency Preview Server)

```bash
cp examples/django-app/.env.example examples/django-app/.env
# Edit DOS_API_KEY and DOS_LAW_WEBHOOK_SECRET in your environment, then run:
DOS_API_KEY=dos_sk_replace_me \
DOS_LAW_BASE_URL=https://api.dos.ai/v1/law \
DOS_LAW_WEBHOOK_SECRET=replace_me_min_16_chars \
python3 -B examples/django-app/preview_server.py
```

Open `http://127.0.0.1:8000/` in your browser.

## Running the Test Suite

```bash
PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/django-app -v
```

The loopback mock test suite verifies all 6 API routes, `q > 160` pre-HTTP `400`, `degraded: true` + `Cache-Control: no-store`, VBHN editorial badge, valid/invalid/stale/replayed/oversized webhooks, XSS escaping, secret redaction, SSRF URL rejection, and `ast.parse()` validation of every file in `adapters/*.py.example`.

## Wiring Into a Django 5 Project

1. Install dependencies:
   ```bash
   pip install -r examples/django-app/requirements.txt
   pip install "Django>=5.1,<6.0"
   ```
2. Copy `law_portal_core.py` into your Django app (for example `law_portal/`).
3. Copy the drop-in Django 5 adapters from `examples/django-app/adapters/`:
   - `adapters/settings_snippet.py.example` -> merge into your project's `settings.py`
   - `adapters/views.py.example` -> `law_portal/views.py`
   - `adapters/urls.py.example` -> `law_portal/urls.py`
   - `adapters/templates/law/index.html.example` -> `law_portal/templates/law/index.html`
4. Include `law_portal.urls` in your root `urls.py`. Before exposing `/api/law/*` publicly, add authentication (for example Django's `@login_required`) and rate limiting so anonymous callers cannot consume your server-side `DOS_API_KEY` quota. Note that `POST /api/law/risk` preserves Django CSRF protection, while `POST /api/law/webhooks/legal-watch` uses `@csrf_exempt` and authenticates requests via raw-body HMAC-SHA256. For multi-worker production deployments, back the webhook replay cache with Django's shared Redis cache.
