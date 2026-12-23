import 'dart:async';
import 'dart:convert';
import 'dart:io';

import '../lib/dos_law_mobile_client.dart';

typedef _TestBody = FutureOr<void> Function();

final class _TestFailure implements Exception {
  _TestFailure(this.message);
  final String message;
  @override
  String toString() => message;
}

void _expect(bool condition, String message) {
  if (!condition) {
    throw _TestFailure(message);
  }
}

void _expectEquals<T>(T actual, T expected, String label) {
  if (actual != expected) {
    throw _TestFailure('$label: expected <$expected>, got <$actual>');
  }
}

Future<T> _expectThrowsAsync<T extends Object>(
  Future<Object?> Function() action,
  String label,
) async {
  try {
    await action();
  } on T catch (error) {
    return error;
  } on Object catch (other) {
    throw _TestFailure(
      '$label: expected exception of type $T, got ${other.runtimeType}: $other',
    );
  }
  throw _TestFailure('$label: expected exception of type $T, but succeeded');
}

T _expectThrowsSync<T extends Object>(
  Object? Function() action,
  String label,
) {
  try {
    action();
  } on T catch (error) {
    return error;
  } on Object catch (other) {
    throw _TestFailure(
      '$label: expected exception of type $T, got ${other.runtimeType}: $other',
    );
  }
  throw _TestFailure('$label: expected exception of type $T, but succeeded');
}

final class _MockServerHarness {
  _MockServerHarness._(this.server);

  final HttpServer server;
  int requestCount = 0;
  final List<String> recordedAuthHeaders = <String>[];
  final List<String> recordedPaths = <String>[];

  String get bffBaseUrl => 'http://127.0.0.1:${server.port}/api/law';
  String get directBaseUrl => 'http://127.0.0.1:${server.port}/v1/law';

  static Future<_MockServerHarness> start(
    Future<void> Function(HttpRequest request) handler,
  ) async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final harness = _MockServerHarness._(server);
    unawaited(
      server.forEach((HttpRequest request) async {
        harness.requestCount += 1;
        harness.recordedAuthHeaders.add(
          request.headers.value(HttpHeaders.authorizationHeader) ?? '',
        );
        harness.recordedPaths.add(request.uri.toString());
        await handler(request);
      }),
    );
    return harness;
  }

  Future<void> close() async {
    await server.close(force: true);
  }
}

Future<void> _writeJson(
  HttpResponse response,
  Map<String, Object?> payload, {
  int statusCode = 200,
  String? cacheControl,
  List<String>? multiCacheControl,
}) async {
  response.statusCode = statusCode;
  response.headers.contentType = ContentType.json;
  if (cacheControl != null) {
    response.headers.set(HttpHeaders.cacheControlHeader, cacheControl);
  }
  if (multiCacheControl != null) {
    for (final value in multiCacheControl) {
      response.headers.add(HttpHeaders.cacheControlHeader, value);
    }
  }
  response.write(jsonEncode(payload));
  await response.close();
}

Future<void> main() async {
  var passed = 0;
  var failed = 0;

  Future<void> runTest(String name, _TestBody body) async {
    try {
      await body();
      passed += 1;
      stdout.writeln('PASS: $name');
    } on Object catch (error, stackTrace) {
      failed += 1;
      stderr.writeln('FAIL: $name\n  $error\n$stackTrace');
    }
  }

  await runTest(
    '1. Security guard rejects hardcoded dos_sk_ keys in config & sessionTokenProvider pre-HTTP',
    () async {
      _expectThrowsSync<MobileSecurityException>(
        () => DosLawMobileClientConfig(
          mode: LawClientMode.bff,
          baseUrl: 'https://app.example.com/api/law',
          apiKey: 'dos_sk_test_embedded_key_1234',
        ),
        'config apiKey guard',
      );

      _expectThrowsSync<MobileSecurityException>(
        () => DosLawMobileClientConfig.bff(
          baseUrl: 'https://app.example.com/api/law',
          defaultHeaders: const <String, String>{
            'Authorization': 'Bearer dos_sk_test_header_leak_5678',
          },
        ),
        'defaultHeaders dos_sk_ guard',
      );

      _expectThrowsSync<MobileSecurityException>(
        () => DosLawMobileClientConfig.bff(
          baseUrl: 'https://app.example.com/api/law',
          defaultHeaders: const <String, String>{
            'X-API-Key': 'some-key',
          },
        ),
        'x-api-key header guard',
      );

      final harness = await _MockServerHarness.start((HttpRequest req) async {
        await _writeJson(req.response, const <String, Object?>{'ok': true});
      });
      final client = DosLawMobileClient(
        DosLawMobileClientConfig.bff(
          baseUrl: harness.bffBaseUrl,
          sessionTokenProvider: () async => 'dos_sk_test_provider_leak_9999',
        ),
      );
      try {
        final err = await _expectThrowsAsync<MobileSecurityException>(
          () => client.browseCatalog(q: 'thuế'),
          'sessionTokenProvider dos_sk_ guard',
        );
        _expect(
          !err.message.contains('dos_sk_test_provider_leak_9999'),
          'exception message must never echo raw key',
        );
        _expectEquals(
          harness.requestCount,
          0,
          'no HTTP request sent when sessionTokenProvider returns dos_sk_',
        );
      } finally {
        client.close(force: true);
        await harness.close();
      }
    },
  );

  await runTest(
    '2. Strict HTTPS or literal loopback-only base URL validation (no DNS bypass)',
    () {
      _expectEquals(
        validateMobileBaseUrl('https://api.dos.ai/v1/law/').toString(),
        'https://api.dos.ai/v1/law',
        'https accepted and trailing slash stripped',
      );
      _expectEquals(
        validateMobileBaseUrl('http://127.0.0.1:8080/api/law').host,
        '127.0.0.1',
        'loopback IPv4 accepted',
      );
      _expectEquals(
        validateMobileBaseUrl('http://localhost:3000/api/law').host,
        'localhost',
        'localhost accepted',
      );
      _expectEquals(
        validateMobileBaseUrl('http://[::1]:3000/api/law').host,
        '::1',
        'loopback IPv6 accepted',
      );

      for (final badUrl in const <String>[
        'http://api.dos.ai/v1/law',
        'http://192.168.1.10:8080/api/law',
        'http://10.0.0.5/api/law',
        'http://0.0.0.0:8080/api/law',
        'http://localhost.evil.com/api/law',
        'http://127.0.0.1.evil.com/api/law',
        'ftp://api.dos.ai/v1/law',
        'https://user:pass@api.dos.ai/v1/law',
        'https://api.dos.ai/v1/law?token=1',
      ]) {
        _expectThrowsSync<MobileSecurityException>(
          () => validateMobileBaseUrl(badUrl),
          'reject unsafe URL $badUrl',
        );
      }
    },
  );

  await runTest(
    '3. searchLaws returns EvidencePack with VBHN badge & caches in BFF mode',
    () async {
      final harness = await _MockServerHarness.start((HttpRequest req) async {
        _expectEquals(req.method, 'POST', 'searchLaws HTTP method');
        _expectEquals(req.uri.path, '/api/law/search', 'searchLaws BFF path');
        await _writeJson(req.response, <String, Object?>{
          'query': 'hóa đơn điện tử',
          'query_as_of_date': '2026-01-01',
          'total': 2,
          'evidence': <Map<String, Object?>>[
            <String, Object?>{
              'node_uri': 'vn/nd/2020/123-nd-cp/art-4',
              'doc_number': '123/2020/NĐ-CP',
              'title': 'Nghị định 123/2020/NĐ-CP',
              'excerpt': 'Nguyên tắc lập, quản lý, sử dụng hóa đơn, chứng từ.',
              'effectiveness_at_date': 'in_force',
              'score': 0.96,
            },
            <String, Object?>{
              'node_uri': 'vn/vbhn/2023/12-vbhn-btc/art-4',
              'doc_number': '12/VBHN-BTC',
              'title': 'Văn bản hợp nhất về hóa đơn',
              'excerpt': 'Tổng hợp quy định biên tập.',
              'effectiveness_at_date': 'in_force',
              'score': 0.88,
            },
          ],
        });
      });

      var activeToken = 'user_session_jwt_demo_001';
      final client = DosLawMobileClient(
        DosLawMobileClientConfig.bff(
          baseUrl: harness.bffBaseUrl,
          sessionTokenProvider: () async => activeToken,
        ),
      );
      try {
        final first = await client.searchLaws(
          query: 'hóa đơn điện tử',
          asOfDate: '2026-01-01',
          limit: 5,
        );
        _expectEquals(first.fromCache, false, 'first call not from cache');
        _expectEquals(first.asOfDate, '2026-01-01', 'query_as_of_date parsed');
        _expectEquals(first.evidence.length, 2, 'citation count');
        _expectEquals(
          first.evidence[0].effectiveStatus,
          'in_force',
          'effectiveness_at_date parsed',
        );
        _expectEquals(
          first.evidence[0].isConsolidatedVbhn,
          false,
          'primary decree is not VBHN',
        );
        _expectEquals(
          first.evidence[1].isConsolidatedVbhn,
          true,
          'VBHN citation detected',
        );
        _expect(
          first.evidence[1].editorialBadge != null &&
              first.evidence[1].editorialBadge!.contains('VBHN'),
          'VBHN editorial badge attached',
        );
        _expectEquals(
          harness.recordedAuthHeaders.first,
          'Bearer user_session_jwt_demo_001',
          'BFF mode attaches session Bearer token',
        );

        final second = await client.searchLaws(
          query: 'hóa đơn điện tử',
          asOfDate: '2026-01-01',
          limit: 5,
        );
        _expectEquals(second.fromCache, true, 'second call served from cache');
        _expectEquals(harness.requestCount, 1, 'server hit only once');

        // Rotating BFF session token (logout/login) must clear cache so User B
        // never receives User A's cached response.
        activeToken = 'user_session_jwt_demo_002';
        final third = await client.searchLaws(
          query: 'hóa đơn điện tử',
          asOfDate: '2026-01-01',
          limit: 5,
        );
        _expectEquals(
          third.fromCache,
          false,
          'session token change invalidates cache',
        );
        _expectEquals(harness.requestCount, 2, 'server hit again for new user');
      } finally {
        client.close(force: true);
        await harness.close();
      }
    },
  );

  await runTest(
    '4. browseCatalog validates trimmed q (1..160) pre-HTTP and never caches degraded or no-store responses',
    () async {
      var mode = 'degraded';
      final harness = await _MockServerHarness.start((HttpRequest req) async {
        if (mode == 'degraded') {
          await _writeJson(req.response, <String, Object?>{
            'items': <Map<String, Object?>>[
              <String, Object?>{
                'doc_uri': 'vn/nd/2020/123-nd-cp',
                'doc_number': '123/2020/NĐ-CP',
                'title': 'Nghị định 123/2020/NĐ-CP',
                'doc_type': 'nd',
                'effectiveness_status': 'in_force',
              },
            ],
            'pagination': <String, Object?>{
              'page': 1,
              'limit': 20,
              'total_items': 1,
            },
            'degraded': true,
          });
        } else {
          await _writeJson(
            req.response,
            <String, Object?>{
              'items': const <Map<String, Object?>>[],
              'pagination': <String, Object?>{
                'page': 1,
                'limit': 20,
                'total_items': 0,
              },
              'degraded': false,
            },
            multiCacheControl: const <String>['private', 'no-store, max-age=0'],
          );
        }
      });

      final client = DosLawMobileClient(
        DosLawMobileClientConfig.directFree(baseUrl: harness.directBaseUrl),
      );
      try {
        await _expectThrowsAsync<ArgumentError>(
          () => client.browseCatalog(q: '   '),
          'empty whitespace q rejected pre-HTTP',
        );
        await _expectThrowsAsync<ArgumentError>(
          () => client.browseCatalog(q: 'a' * 161),
          'q > 160 chars rejected pre-HTTP',
        );
        _expectEquals(
          harness.requestCount,
          0,
          'pre-HTTP validation prevents outbound requests',
        );

        // 160 chars trimmed is valid; degraded == true must propagate warning
        // and MUST NOT be cached.
        final valid160 = '  ${'a' * 160}  ';
        final degraded1 = await client.browseCatalog(q: valid160);
        _expectEquals(degraded1.degraded, true, 'degraded flag propagated');
        _expect(
          degraded1.warning != null && degraded1.warning!.isNotEmpty,
          'degraded warning populated',
        );
        _expectEquals(degraded1.fromCache, false, 'degraded response not cached');
        _expectEquals(
          harness.recordedAuthHeaders.first,
          '',
          'directFree mode sends no Authorization header',
        );

        final degraded2 = await client.browseCatalog(q: valid160);
        _expectEquals(degraded2.fromCache, false, 'second degraded call bypasses cache');
        _expectEquals(harness.requestCount, 2, 'degraded response hit server twice');

        // Cache-Control: no-store must ALSO bypass cache when degraded == false.
        mode = 'no-store';
        final noStore1 = await client.browseCatalog(q: 'thuế');
        final noStore2 = await client.browseCatalog(q: 'thuế');
        _expectEquals(noStore1.fromCache, false, 'no-store 1st call not cached');
        _expectEquals(noStore2.fromCache, false, 'no-store 2nd call bypassed cache');
        _expectEquals(harness.requestCount, 4, 'no-store response hit server twice');
      } finally {
        client.close(force: true);
        await harness.close();
      }
    },
  );

  await runTest(
    '5. checkEffectiveness validates canonical ELI/AKN URI pre-HTTP and surfaces VBHN badge',
    () async {
      String? observedAsOfDate;
      final harness = await _MockServerHarness.start((HttpRequest req) async {
        final rawBody = await utf8.decoder.bind(req).join();
        final decoded = jsonDecode(rawBody) as Map<String, Object?>;
        observedAsOfDate = decoded['as_of_date'] as String?;
        await _writeJson(req.response, <String, Object?>{
          'uri': 'vn/vbhn/2023/12-vbhn-vpqh',
          'doc_number': '12/VBHN-VPQH',
          'as_of_date': observedAsOfDate,
          'effectiveness_status': 'in_force',
          'valid_range': <String>['2023-07-01', '2099-12-31'],
          'summary': 'Văn bản hợp nhất Luật Lao động.',
        });
      });

      final client = DosLawMobileClient(
        DosLawMobileClientConfig.bff(
          baseUrl: harness.bffBaseUrl,
          clock: () => DateTime.utc(2026, 12, 21),
        ),
      );
      try {
        await _expectThrowsAsync<ArgumentError>(
          () => client.checkEffectiveness(uri: 'not-a-valid-eli-uri'),
          'invalid ELI/AKN URI rejected pre-HTTP',
        );
        await _expectThrowsAsync<ArgumentError>(
          () => client.checkEffectiveness(uri: 'vn/nd/2020/../etc/passwd'),
          'path traversal URI rejected pre-HTTP',
        );
        _expectEquals(harness.requestCount, 0, 'no HTTP call for invalid URI');

        final eff = await client.checkEffectiveness(
          uri: 'vn/vbhn/2023/12-vbhn-vpqh',
        );
        _expectEquals(
          observedAsOfDate,
          '2026-12-21',
          'omitted as_of_date defaults to UTC today',
        );
        _expectEquals(eff.status, 'in_force', 'effectiveness_status parsed');
        _expectEquals(eff.effectiveFrom, '2023-07-01', 'valid_range[0] parsed');
        _expectEquals(eff.isConsolidatedVbhn, true, 'VBHN badge enabled');
        _expect(
          eff.editorialBadge != null && eff.editorialBadge!.contains('VBHN'),
          'VBHN editorial badge text present',
        );
        _expectEquals(
          isConsolidatedLegalDocRef(docNumber: '12/VBHN-VPQH'),
          true,
          'docNumber VBHN detection works',
        );
        _expectEquals(
          isConsolidatedLegalDocRef(docUri: 'vn/nd/2020/123-nd-cp'),
          false,
          'non-VBHN decree returns false',
        );
      } finally {
        client.close(force: true);
        await harness.close();
      }
    },
  );

  await runTest(
    '6. searchPrecedents enforces https://anle.toaan.gov.vn/ allowlist guard',
    () async {
      final harness = await _MockServerHarness.start((HttpRequest req) async {
        await _writeJson(req.response, <String, Object?>{
          'pagination': <String, Object?>{
            'total_items': 2,
            'page': 1,
            'limit': 10,
          },
          'items': <Map<String, Object?>>[
            <String, Object?>{
              'slug': 'an-le-so-01-2016-al',
              'precedent_number': '01/2016/AL',
              'title': 'Án lệ số 01/2016/AL',
              'situation_summary': 'Về vụ án giết người.',
              'status': 'active',
              'source_url':
                  'https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001',
              'legal_bases': <String>['vn/bl/2015/100-2015-qh13'],
            },
            <String, Object?>{
              'slug': 'an-le-spoofed',
              'precedent_number': '99/2026/AL',
              'title': 'Spoofed portal link',
              'situation_summary': 'Must be stripped fail-closed.',
              'status': 'active',
              'source_url':
                  'https://anle.toaan.gov.vn.evil.example/phishing',
              'legal_bases': const <String>[],
            },
          ],
        });
      });

      final client = DosLawMobileClient(
        DosLawMobileClientConfig.directFree(baseUrl: harness.directBaseUrl),
      );
      try {
        final result = await client.searchPrecedents(q: 'án lệ');
        _expectEquals(result.items.length, 2, 'precedent count');
        _expectEquals(
          result.items[0].number,
          '01/2016/AL',
          'precedent_number parsed',
        );
        _expectEquals(
          result.items[0].summary,
          'Về vụ án giết người.',
          'situation_summary parsed',
        );
        _expectEquals(
          result.items[0].isOfficialAnleSource,
          true,
          'official anle.toaan.gov.vn allowed',
        );
        _expect(
          result.items[0].sourceUrl!.startsWith(anleSourceUrlPrefix),
          'official sourceUrl preserved',
        );
        _expectEquals(
          result.items[1].isOfficialAnleSource,
          false,
          'spoofed subdomain rejected',
        );
        _expectEquals(
          result.items[1].sourceUrl,
          null,
          'spoofed sourceUrl stripped fail-closed',
        );

        _expectThrowsSync<MobileSecurityException>(
          () => validateAnlePortalUrl('http://anle.toaan.gov.vn/insecure'),
          'http anle portal rejected',
        );
      } finally {
        client.close(force: true);
        await harness.close();
      }
    },
  );

  await runTest(
    '7. listTemplates & getTemplate validate .docx export URLs and template IDs',
    () async {
      final harness = await _MockServerHarness.start((HttpRequest req) async {
        if (req.uri.path == '/api/law/templates') {
          await _writeJson(req.response, <String, Object?>{
            'total': 2,
            'page': 1,
            'limit': 10,
            'items': <Map<String, Object?>>[
              <String, Object?>{
                'id': 'curated:hop-dong-lao-dong',
                'title': 'Hợp đồng lao động mẫu',
                'domain': 'labor',
                'source_type': 'curated_contract',
                'status': 'active',
                'docx_download_path':
                    '/v1/law/templates/curated:hop-dong-lao-dong/docx',
              },
              <String, Object?>{
                'id': 'curated:bad-export',
                'title': 'Tampered export URL',
                'domain': 'labor',
                'source_type': 'curated_contract',
                'status': 'active',
                'docx_download_path': 'https://evil.example/malicious.docx',
              },
            ],
          });
        } else {
          _expectEquals(
            req.uri.path,
            '/api/law/templates/curated:hop-dong-lao-dong',
            'getTemplate wire path has literal colon (no double-encoding)',
          );
          await _writeJson(req.response, <String, Object?>{
            'id': 'curated:hop-dong-lao-dong',
            'title': 'Hợp đồng lao động mẫu',
            'domain': 'labor',
            'source_type': 'curated_contract',
            'effectiveness_status': 'active',
            'summary': 'Mẫu hợp đồng lao động chuẩn Bộ luật Lao động 2019.',
            'placeholders': <String>['employer_name', 'employee_name'],
            'legal_bases': <Map<String, Object?>>[
              <String, Object?>{
                'doc_uri': 'vn/bl/2019/45-2019-qh14',
                'doc_number': '45/2019/QH14',
                'doc_title': 'Bộ luật Lao động 2019',
              },
            ],
            'docx_download_path':
                '/api/law/templates/curated:hop-dong-lao-dong/docx',
          });
        }
      });

      final client = DosLawMobileClient(
        DosLawMobileClientConfig.bff(baseUrl: harness.bffBaseUrl),
      );
      try {
        final list = await client.listTemplates(docxOnly: true);
        _expectEquals(list.items.length, 2, 'template count');
        _expectEquals(
          list.items[0].supportsDocxExport,
          true,
          'valid curated .docx path accepted',
        );
        _expect(
          list.items[0].docxExportUrl!.endsWith(
            '/v1/law/templates/curated:hop-dong-lao-dong/docx',
          ),
          'resolved .docx URL matches canonical path',
        );
        _expectEquals(
          list.items[1].supportsDocxExport,
          false,
          'untrusted external .docx URL rejected',
        );
        _expectEquals(list.items[1].docxExportUrl, null, 'bad export URL nullified');

        await _expectThrowsAsync<ArgumentError>(
          () => client.getTemplate('../invalid-id'),
          'invalid template ID rejected pre-HTTP',
        );

        final detail = await client.getTemplate('curated:hop-dong-lao-dong');
        _expectEquals(detail.supportsDocxExport, true, 'detail .docx export valid');
        _expectEquals(detail.fields.length, 2, 'detail placeholders parsed');
        _expectEquals(
          detail.legalBases.first,
          'vn/bl/2019/45-2019-qh14',
          'TemplateLegalBasis object doc_uri parsed',
        );

        // Verify resolveValidatedDocxExportUrl default branch on BFF, directFree,
        // and root loopback bases without double-encoding `:`.
        final resolvedBff =
            client.resolveValidatedDocxExportUrl('curated:hop-dong-lao-dong');
        _expectEquals(
          resolvedBff.path,
          '/api/law/templates/curated:hop-dong-lao-dong/docx',
          'BFF default .docx URL resolved cleanly',
        );

        final directClient = DosLawMobileClient(
          DosLawMobileClientConfig.directFree(),
        );
        try {
          final resolvedDirect = directClient
              .resolveValidatedDocxExportUrl('curated:hop-dong-lao-dong');
          _expectEquals(
            resolvedDirect.toString(),
            'https://api.dos.ai/v1/law/templates/curated:hop-dong-lao-dong/docx',
            'directFree default .docx URL resolved cleanly',
          );
        } finally {
          directClient.close(force: true);
        }

        final rootLoopbackClient = DosLawMobileClient(
          DosLawMobileClientConfig.bff(
            baseUrl: 'http://127.0.0.1:${harness.server.port}',
          ),
        );
        try {
          final resolvedLoopback = rootLoopbackClient
              .resolveValidatedDocxExportUrl('curated:hop-dong-lao-dong');
          _expectEquals(
            resolvedLoopback.path,
            '/api/law/templates/curated:hop-dong-lao-dong/docx',
            'empty-path loopback BFF resolves canonical /api/law/.../docx path',
          );
        } finally {
          rootLoopbackClient.close(force: true);
        }
      } finally {
        client.close(force: true);
        await harness.close();
      }
    },
  );

  await runTest(
    '8. Secret redaction in DosLawApiException and bounded TTL cache eviction/expiry',
    () async {
      var now = DateTime.utc(2026, 6, 1, 12, 0, 0);
      final cache = BoundedTtlCache<String>(
        maxEntries: 2,
        ttl: const Duration(seconds: 30),
        clock: () => now,
      );
      cache.put('k1', 'v1', isDegraded: false);
      cache.put('k2', 'v2', isDegraded: false);
      cache.put('k3', 'v3', isDegraded: false);
      _expectEquals(cache.length, 2, 'cache bounded to maxEntries');
      _expectEquals(cache.get('k1'), null, 'oldest entry evicted');
      _expectEquals(cache.get('k3'), 'v3', 'newest entry retained');

      now = now.add(const Duration(seconds: 31));
      _expectEquals(cache.get('k3'), null, 'entry expired after TTL');

      final harness = await _MockServerHarness.start((HttpRequest req) async {
        await _writeJson(
          req.response,
          <String, Object?>{
            'code': 'UPSTREAM_ERROR',
            'message':
                'Upstream failed with dos_sk_test_leak_1234 and Bearer my_secret_session_tok',
          },
          statusCode: 502,
        );
      });

      final client = DosLawMobileClient(
        DosLawMobileClientConfig.bff(
          baseUrl: harness.bffBaseUrl,
          sessionTokenProvider: () async => 'my_secret_session_tok',
        ),
      );
      try {
        final apiErr = await _expectThrowsAsync<DosLawApiException>(
          () => client.browseCatalog(q: 'thuế'),
          '502 error throws DosLawApiException',
        );
        _expectEquals(apiErr.statusCode, 502, 'status code preserved');
        _expect(
          !apiErr.message.contains('dos_sk_test_leak_1234'),
          'dos_sk_ token redacted from exception',
        );
        _expect(
          !apiErr.message.contains('my_secret_session_tok'),
          'session token redacted from exception',
        );
      } finally {
        client.close(force: true);
        await harness.close();
      }

      // Calling after close() throws StateError.
      await _expectThrowsAsync<StateError>(
        () => client.browseCatalog(q: 'thuế'),
        'closed client rejects new requests',
      );
    },
  );

  await runTest(
    '9. HS Code/FTA search, detail & tariff calculation enforce pre-HTTP guards, cache bypass & EN/VI disclaimers',
    () async {
      var degradedMode = false;
      final harness = await _MockServerHarness.start((HttpRequest req) async {
        if (req.uri.path == '/api/law/hs-codes') {
          await _writeJson(req.response, <String, Object?>{
            'items': <Map<String, Object?>>[
              <String, Object?>{
                'code': '84713020',
                'code_formatted': '8471.30.20',
                'chapter': '84',
                'level': 8,
                'description_vi': 'Máy tính xách tay',
                'description_en': 'Laptops including notebooks',
                'mfn_rate_pct': 0,
                'mfn_rate_text': '0%',
                'best_fta_regime': 'EVFTA',
                'best_fta_rate_pct': 0,
                'best_fta_rate_text': '0%',
                'best_fta_co_form': 'EUR.1',
                'source_url': 'https://customs.gov.vn/bieu-thue/84713020',
              },
            ],
            'total': 1,
            'page': 1,
            'limit': 20,
            'as_of': '2026-01-01',
            if (degradedMode) 'degraded': true,
          });
        } else if (req.uri.path == '/api/law/hs-codes/84713020') {
          await _writeJson(req.response, <String, Object?>{
            'code': '84713020',
            'code_formatted': '8471.30.20',
            'chapter': '84',
            'level': 8,
            'description_vi': 'Máy tính xách tay',
            'as_of': '2026-01-01',
            'rates': <Map<String, Object?>>[
              <String, Object?>{
                'id': 'rate-1',
                'hs_code': '84713020',
                'regime': 'EVFTA',
                'rate_pct': 0,
                'rate_text': '0%',
                'co_form': 'EUR.1',
              },
            ],
            'children': const <Map<String, Object?>>[],
          });
        } else if (req.uri.path == '/api/law/hs-codes/calculate' &&
            req.method == 'POST') {
          req.response.headers.set(HttpHeaders.cacheControlHeader, 'no-store');
          await _writeJson(req.response, <String, Object?>{
            'hs_code': '84713020',
            'code_formatted': '8471.30.20',
            'description_vi': 'Máy tính xách tay',
            'regime': 'EVFTA',
            'co_form': 'EUR.1',
            'as_of': '2026-01-01',
            'cif_value': 1000,
            'currency': 'USD',
            'exchange_rate_vnd': 25000,
            'cif_value_vnd': 25000000,
            'import_duty_vnd': 0,
            'sct_vnd': 0,
            'vat_vnd': 2500000,
            'total_tax_vnd': 2500000,
            'landed_cost_vnd': 27500000,
            'source_doc_uri': 'vn/nd/2023/26-2023-nd-cp',
          });
        }
      });

      final client = DosLawMobileClient(
        DosLawMobileClientConfig.bff(
          baseUrl: harness.bffBaseUrl,
          sessionTokenProvider: () async => 'hs_session_tok',
        ),
      );
      try {
        // Pre-HTTP invalid inputs rejected before any HTTP call
        await _expectThrowsAsync<ArgumentError>(
          () => client.getHsCodeDetail('123'),
          'invalid 3-digit HS code rejected pre-HTTP',
        );
        await _expectThrowsAsync<ArgumentError>(
          () => client.searchHsCodes(chapter: '8A'),
          'invalid HS chapter rejected pre-HTTP',
        );
        await _expectThrowsAsync<ArgumentError>(
          () => client.calculateHsTariff(
            hsCode: '84713020',
            cifValue: 1000,
            currency: 'USD',
          ),
          'USD calculation without exchangeRateVnd rejected pre-HTTP',
        );
        _expectEquals(harness.requestCount, 0, 'zero HTTP calls on invalid HS input');

        final list = await client.searchHsCodes(
          q: 'máy tính xách tay',
          chapter: '84',
          level: 8,
          regime: 'EVFTA',
        );
        _expectEquals(list.items.length, 1, 'hs search item count');
        _expectEquals(list.items[0].bestFtaRegime, 'EVFTA', 'best FTA regime');
        _expectEquals(
          list.items[0].sourceUrl,
          'https://customs.gov.vn/bieu-thue/84713020',
          'official customs.gov.vn sourceUrl preserved',
        );
        _expectEquals(
          isSafeHttpsSourceUrl('https://customs.gov.vn.evil.test/phish'),
          false,
          'spoofed HS sourceUrl host rejected',
        );
        _expect(
          list.disclaimerEn.contains('not a binding customs ruling'),
          'EN customs disclaimer present',
        );
        _expect(
          list.disclaimerVi.contains('tham khảo'),
          'VI customs disclaimer present',
        );

        final detail = await client.getHsCodeDetail(
          '8471.30.20',
          regime: 'EVFTA',
          asOf: '2026-01-01',
        );
        _expectEquals(detail.summary.code, '84713020', 'dotted HS code normalized');
        _expectEquals(detail.rates.length, 1, 'tariff rate parsed');

        final calc1 = await client.calculateHsTariff(
          hsCode: '8471.30.20',
          cifValue: 1000,
          currency: 'USD',
          exchangeRateVnd: 25000,
          regime: 'EVFTA',
        );
        _expectEquals(calc1.landedCostVnd, 27500000.0, 'landed cost parsed');
        // Cache-Control: no-store must bypass cache
        final beforeSecondCalc = harness.requestCount;
        await client.calculateHsTariff(
          hsCode: '8471.30.20',
          cifValue: 1000,
          currency: 'USD',
          exchangeRateVnd: 25000,
          regime: 'EVFTA',
        );
        _expectEquals(
          harness.requestCount,
          beforeSecondCalc + 1,
          'no-store calculation not cached',
        );

        // Degraded HS search must bypass cache
        degradedMode = true;
        final beforeDeg = harness.requestCount;
        await client.searchHsCodes(q: 'degraded-hs');
        await client.searchHsCodes(q: 'degraded-hs');
        _expectEquals(
          harness.requestCount,
          beforeDeg + 2,
          'degraded HS search not cached',
        );
      } finally {
        client.close(force: true);
        await harness.close();
      }
    },
  );

  await runTest(
    '10. TTHC searchProcedures & getProcedure enforce https://dichvucong.gov.vn/ allowlist, pre-HTTP guards & EN/VI disclaimers',
    () async {
      final harness = await _MockServerHarness.start((HttpRequest req) async {
        if (req.uri.path == '/api/law/procedures') {
          await _writeJson(req.response, <String, Object?>{
            'pagination': <String, Object?>{
              'page': 1,
              'page_size': 20,
              'total_items': 2,
            },
            'items': <Map<String, Object?>>[
              <String, Object?>{
                'id': 'proc-1',
                'procedure_code': '2.002043',
                'slug': '2-002043-dang-ky-thanh-lap-cong-ty-co-phan',
                'name': 'Đăng ký thành lập công ty cổ phần',
                'promulgating_agency_name': 'Bộ Kế hoạch và Đầu tư',
                'is_full_process': true,
                'has_drift_alert': false,
                'legal_basis_count': 2,
                'source_url':
                    'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043',
              },
              <String, Object?>{
                'id': 'proc-2',
                'procedure_code': '2.999999',
                'slug': '2-999999-spoofed',
                'name': 'Thủ tục URL giả mạo',
                'is_full_process': false,
                'has_drift_alert': true,
                'legal_basis_count': 0,
                'source_url': 'https://dichvucong.gov.vn.evil.example/phish',
              },
            ],
          });
        } else if (req.uri.path == '/api/law/procedures/2.002043') {
          await _writeJson(req.response, <String, Object?>{
            'id': 'proc-1',
            'procedure_code': '2.002043',
            'slug': '2-002043-dang-ky-thanh-lap-cong-ty-co-phan',
            'name': 'Đăng ký thành lập công ty cổ phần',
            'is_full_process': true,
            'has_drift_alert': false,
            'legal_basis_count': 1,
            'as_of_date': '2026-01-01',
            'requirements_and_conditions': 'Theo Luật Doanh nghiệp 2020.',
            'source_url':
                'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043',
            'legal_bases': <Map<String, Object?>>[
              <String, Object?>{
                'doc_uri': 'vn/luat/2020/59-2020-qh14',
                'doc_number': '59/2020/QH14',
              },
            ],
          });
        }
      });

      final client = DosLawMobileClient(
        DosLawMobileClientConfig.bff(
          baseUrl: harness.bffBaseUrl,
          sessionTokenProvider: () async => 'tthc_session_tok',
        ),
      );
      try {
        await _expectThrowsAsync<ArgumentError>(
          () => client.getProcedure('../etc/passwd'),
          'path traversal procedure code rejected pre-HTTP',
        );
        await _expectThrowsAsync<ArgumentError>(
          () => client.searchProcedures(pageSize: 51),
          'pageSize > 50 rejected pre-HTTP',
        );
        await _expectThrowsAsync<ArgumentError>(
          () => client.searchProcedures(page: 1001),
          'page > 1000 rejected pre-HTTP',
        );
        _expectEquals(harness.requestCount, 0, 'zero HTTP calls on invalid TTHC input');

        final page201 = await client.searchProcedures(page: 201);
        _expectEquals(page201.items.length, 2, 'page=201 accepted');
        final page1000 = await client.searchProcedures(page: 1000);
        _expectEquals(page1000.items.length, 2, 'page=1000 accepted');

        final list = await client.searchProcedures(
          q: 'đăng ký doanh nghiệp',
          level: 'province',
          fullProcess: true,
        );
        _expectEquals(list.items.length, 2, 'procedure list count');
        _expectEquals(
          list.items[0].isOfficialDvcqgSource,
          true,
          'official dichvucong.gov.vn URL allowed',
        );
        _expect(
          list.items[0].sourceUrl!.startsWith(dvcqgSourceUrlPrefix),
          'official DVCQG URL preserved',
        );
        _expectEquals(
          list.items[1].isOfficialDvcqgSource,
          false,
          'spoofed DVCQG suffix rejected',
        );
        _expectEquals(
          list.items[1].sourceUrl,
          null,
          'spoofed DVCQG URL stripped fail-closed',
        );
        _expect(
          list.disclaimerEn.contains('https://dichvucong.gov.vn/'),
          'EN TTHC disclaimer references dichvucong.gov.vn',
        );
        _expect(
          list.disclaimerVi.contains('https://dichvucong.gov.vn/'),
          'VI TTHC disclaimer references dichvucong.gov.vn',
        );

        _expectThrowsSync<MobileSecurityException>(
          () => validateDvcqgPortalUrl('http://dichvucong.gov.vn/insecure'),
          'http DVCQG URL rejected',
        );

        final detail = await client.getProcedure(
          '2.002043',
          asOfDate: '2026-01-01',
        );
        _expectEquals(detail.summary.procedureCode, '2.002043', 'detail code');
        _expectEquals(detail.legalBases.length, 1, 'legal basis parsed');
      } finally {
        client.close(force: true);
        await harness.close();
      }
    },
  );

  stdout.writeln('\nSummary: $passed passed, $failed failed.');
  if (failed > 0) {
    exitCode = 1;
  }
}
