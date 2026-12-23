# Flutter / Dart 3 Mobile Starter — DOS Legal API

> **Vietnamese / Tiếng Việt:** See [README.vi.md](./README.vi.md)

A **zero-external-dependency** Dart 3 (`>=3.3.0 <4.0.0`) and Flutter Material 3 mobile starter integrating the **DOS Legal API** (`https://api.dos.ai/v1/law`) safely on iOS and Android.

## Mobile BFF Security Pattern (Critical)

Mobile APK/IPA binaries can be decompiled, patched, or inspected on user devices. **NEVER embed a commercial `dos_sk_...` API key in Flutter source code, `.env` assets, or `--dart-define` flags.**

`DosLawMobileClient` enforces this fail-closed on the client:

| Mode | Target URL | Auth Header | Use Case |
| --- | --- | --- | --- |
| `LawClientMode.bff` *(Recommended)* | `https://your-app.example.com/api/law/*` | `Authorization: Bearer <user_session_token>` | Production iOS/Android apps calling Paid DOS Legal API features via your own server BFF (where `DOS_API_KEY` stays server-side) |
| `LawClientMode.directFree` | `https://api.dos.ai/v1/law/*` | *(None)* | Unauthenticated Free-tier legal lookups & prototypes |

Built-in mobile security invariants:
1. **Commercial key rejection:** Rejects hardcoded `dos_sk_...` keys in `DosLawMobileClientConfig` (`apiKey`, `defaultHeaders`, `x-api-key`) and rejects any `sessionTokenProvider` returning a `dos_sk_...` value **before any HTTP request is sent**.
2. **Strict HTTPS / loopback-only URL guard:** Allows `https://` or literal loopback `http://` (`127.0.0.1`, `localhost`, `[::1]`) with **zero DNS lookup** — rejects LAN IPs, `0.0.0.0`, and spoofed hosts like `localhost.evil.com`.
3. **Secret redaction:** `redactSecrets()` scrubs `dos_sk_*`, `Bearer` tokens, `Authorization` / `X-API-Key` headers, and active session tokens from all exceptions and logs.
4. **External URL allowlists:**
   - Án lệ TANDTC portal links are fail-closed filtered to `https://anle.toaan.gov.vn/`.
   - Legal template `.docx` export links are validated against canonical `/v1/law/templates/curated:<slug>/docx` or `/api/law/templates/curated:<slug>/docx` paths.

## 7 Mobile-Safe Legal Operations

| Operation | Method | Highlights |
| --- | --- | --- |
| 1. Legal Search (`EvidencePack`) | `searchLaws(...)` | Citations with automatic **VBHN** (`isConsolidatedLegalDocRef`) editorial badge annotation |
| 2. Legal Catalog | `browseCatalog(...)` | Pre-HTTP trimmed `q` validation (`1..160` chars -> `ArgumentError`), propagates `degraded` boolean & warning, **never caches** `degraded == true` or `Cache-Control: no-store` |
| 3. Effectiveness Check | `checkEffectiveness(...)` | Pre-HTTP canonical ELI/AKN URI validation (`vn/<docType>/<year>/<number>`) + **VBHN** editorial badge |
| 4. Court Precedents (Án lệ) | `searchPrecedents(...)` | Supreme People's Court precedents with strict `https://anle.toaan.gov.vn/` allowlist guard |
| 5. Legal Templates (`.docx`) | `listTemplates(...)` & `getTemplate(...)` | Template ID validation (`curated:*`, `proc:*`, `app:*`) & canonical `.docx` export URL validation |
| 6. HS Code / FTA Tariff | `searchHsCodes(...)`, `getHsCodeDetail(...)`, `calculateHsTariff(...)` | Pre-HTTP HS code/chapter/regime validation, MFN & 16 Vietnam FTA duty/VAT/SCT estimates, `degraded` / `no-store` cache bypass |
| 7. Administrative Procedures (TTHC) | `searchProcedures(...)` & `getProcedure(...)` | Pre-HTTP procedure code/slug validation, strict `https://dichvucong.gov.vn/` portal URL allowlist guard, `degraded` / `no-store` cache bypass |

> **Disclaimer (Non-Professional Advice):** HS customs tariff / FTA estimates and TTHC administrative procedure summaries are informational only and do not constitute legal advice, a binding customs ruling, or licensed customs broker advice. Always verify official tariff schedules, C/O rules of origin, and current TTHC requirements on `https://dichvucong.gov.vn/` or with the competent Vietnamese authority.

## Bounded TTL In-Memory Cache

`BoundedTtlCache` caps memory usage (`maxEntries`, default `64`) and freshness (`ttl`, default `5 minutes`), and **refuses to cache**:
- Any payload with `degraded == true`
- Any HTTP response containing `Cache-Control: no-store`

Always call `client.close()` in your Flutter `State.dispose()` to release the underlying `dart:io` `HttpClient`.

## Project Layout

```text
examples/flutter-dart/
├── pubspec.yaml                                  # Zero mandatory external deps (offline CI safe)
├── analysis_options.yaml                         # Strict Dart 3 analyzer rules (zero external lints)
├── lib/
│   └── dos_law_mobile_client.dart                # Pure Dart 3 stdlib client (dart:io, dart:convert, dart:async)
├── adapters/
│   └── lib/
│       ├── main.dart.example                     # Drop-in Flutter Material 3 entrypoint
│       └── screens/
│           └── legal_search_page.dart.example    # Material 3 UI (VBHN chip, degraded banner, Án lệ & .docx cards)
└── test/
    └── law_mobile_client_test.dart               # Standalone loopback HttpServer test suite (zero package:test)
```

## Offline Verification (Zero `dart pub get`)

```bash
dart analyze examples/flutter-dart
dart run examples/flutter-dart/test/law_mobile_client_test.dart
```

Both commands run 100% offline with zero `.dart_tool/` or `pubspec.lock` files required.

## Drop-In Flutter Integration

1. Copy `lib/dos_law_mobile_client.dart` into your Flutter app's `lib/` directory.
2. Copy `adapters/lib/main.dart.example` -> `lib/main.dart` and `adapters/lib/screens/legal_search_page.dart.example` -> `lib/screens/legal_search_page.dart`.
3. Uncomment `flutter` and `url_launcher` in `pubspec.yaml`, wire `_readUserSessionToken()` to your secure session storage, and pass your HTTPS BFF URL at build time:

```bash
flutter run --dart-define=LAW_BFF_BASE_URL=https://your-app.example.com/api/law
```
