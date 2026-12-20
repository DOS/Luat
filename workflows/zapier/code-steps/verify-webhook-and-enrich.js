/**
 * Code by Zapier (Node.js) — DOS Legal Watch HMAC-SHA256 Verifier & Precedent Enricher
 *
 * Trigger: Webhooks by Zapier -> Catch Raw Hook (preserves exact raw request body & headers).
 *
 * Expected inputData fields (mapped from Catch Raw Hook + Zapier Storage / static config):
 *   - raw_body                (string, required)  Exact unparsed raw HTTP request body
 *   - headers_json            (string|object, optional) JSON object of request headers
 *   - x_dos_legal_timestamp   (string, optional)  X-DOS-Legal-Timestamp header (Unix seconds)
 *   - x_dos_legal_delivery_id (string, optional)  X-DOS-Legal-Delivery-Id header (UUID)
 *   - x_dos_legal_signature   (string, optional)  X-DOS-Legal-Signature header ("v1=<64-hex>")
 *   - webhook_secret          (string, required)  signing_secret_once from /watch/subscriptions (>= 16 chars)
 *   - api_key                 (string, required)  Unified DOS API key (dos_sk_...) for enrichment calls
 *   - entity_type             (string, optional)  EntityProfile.entity_type (default: "sme")
 *   - entity_profile_id       (string, optional)  Saved entity_profile_id UUID (overrides inline entity_profile)
 *   - project_id              (string, optional)  Saved project_id UUID
 *   - date_a                  (string, optional)  Baseline YYYY-MM-DD (defaults to day before date_b)
 *   - date_b                  (string, optional)  Target YYYY-MM-DD (defaults to event.effective_from or today UTC)
 *   - api_base_url            (string, optional)  Defaults to https://api.dos.ai/v1/law
 *   - allow_loopback_base_url (string|bool, opt)  Set "true" ONLY for offline local loopback tests
 *   - now_epoch_seconds       (string|num, opt)   Optional clock override for deterministic offline tests
 *
 * Output: Flat Zapier-friendly object with valid, code, reason, should_notify,
 *         alert_title_vi, alert_markdown_vi, impact_level, precedent_count, anle_urls, etc.
 */

'use strict';

const crypto = require('crypto');

const CANONICAL_API_BASE = 'https://api.dos.ai/v1/law';
const DEFAULT_TOLERANCE_SECONDS = 300;
const MIN_SECRET_LENGTH = 16;
const SIGNATURE_PREFIX = 'v1=';
const REQUEST_TIMEOUT_MS = 10000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INTEGER_RE = /^[0-9]+$/;
const HEX_64_RE = /^[0-9a-f]{64}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ANLE_URL_PREFIX = 'https://anle.toaan.gov.vn/';
const VALID_CASE_LAW_STATUSES = new Set(['active', 'superseded', 'revoked']);
const VALID_ENTITY_TYPES = new Set(['sme', 'hkd', 'llc', 'jsc', 'fdi', 'individual', 'other']);
const VALID_IMPACT_LEVELS = new Set(['none', 'low', 'medium', 'high', 'critical']);

const PLACEHOLDER_SECRET_PATTERNS = [
  /^<.*>$/,
  /^replace[_-]?me/i,
  /^your[_-]?webhook[_-]?secret/i,
  /^dos[_-]?webhook[_-]?secret$/i,
  /^changeme/i,
  /^placeholder/i,
  /^example/i,
  /^test[_-]?secret$/i,
];

const PLACEHOLDER_KEY_PATTERNS = [
  /^<.*>$/,
  /^dos_sk_<.*>$/i,
  /^dos_sk_your/i,
  /^dos_sk_placeholder/i,
  /^dos_sk_example/i,
  /^replace[_-]?me/i,
];

const EVENT_TITLES_VI = {
  'legal.obligation.impacted': '🚨 Cảnh báo Nghĩa vụ Tuân thủ bị ảnh hưởng',
  'legal.document.published': '📜 Văn bản pháp luật mới ban hành',
  'legal.document.amended': '📝 Văn bản pháp luật được sửa đổi, bổ sung',
  'legal.document.repealed': '⛔ Văn bản pháp luật hết hiệu lực / bãi bỏ',
  'legal.wiki.stale': '⚠️ Trang Legal Wiki cần rà soát cập nhật',
  'business_risk.mst.changed': '🏢 Cảnh báo thay đổi rủi ro MST doanh nghiệp',
};

const CASE_LAW_STATUS_LABELS_VI = {
  active: 'Đang áp dụng',
  superseded: 'Đã bị thay thế',
  revoked: 'Đã bãi bỏ',
};

function makeFailure(code, reason, extra) {
  return Object.assign(
    {
      valid: false,
      code,
      reason,
      should_notify: false,
      delivery_id: '',
      timestamp: 0,
      event_type: '',
      doc_uri: '',
      doc_number: '',
      alert_title_vi: '',
      alert_markdown_vi: '',
      impact_level: 'unknown',
      impact_basis: '',
      human_review_required: true,
      operative_amending_docs: '',
      consolidated_vbhn_source: '',
      precedent_count: 0,
      active_precedent_count: 0,
      anle_urls: '',
      enrichment_warnings: '',
    },
    extra || {}
  );
}

function isPlaceholder(value, patterns) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return true;
  return patterns.some((re) => re.test(trimmed));
}

function parseHeaders(input) {
  const out = {};
  if (input && input.headers_json) {
    let parsed = input.headers_json;
    if (typeof parsed === 'string') {
      try {
        parsed = JSON.parse(parsed);
      } catch (_err) {
        return { ok: false, reason: 'invalid_headers_json' };
      }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, reason: 'invalid_headers_json' };
    }
    for (const [k, v] of Object.entries(parsed)) {
      const lower = k.toLowerCase();
      if (v === undefined || v === null) continue;
      if (Object.prototype.hasOwnProperty.call(out, lower)) {
        return { ok: false, reason: `duplicate_${lower}_header` };
      }
      if (Array.isArray(v)) {
        if (v.length > 1) return { ok: false, reason: `duplicate_${lower}_header` };
        out[lower] = v.length === 1 ? String(v[0]) : '';
      } else {
        out[lower] = String(v);
      }
    }
  }

  const directMap = [
    ['x-dos-legal-timestamp', input && input.x_dos_legal_timestamp],
    ['x-dos-legal-delivery-id', input && input.x_dos_legal_delivery_id],
    ['x-dos-legal-signature', input && input.x_dos_legal_signature],
  ];
  for (const [name, val] of directMap) {
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      if (Object.prototype.hasOwnProperty.call(out, name) && out[name].trim() !== String(val).trim()) {
        return { ok: false, reason: `duplicate_${name}_header` };
      }
      out[name] = String(val);
    }
  }

  for (const critical of ['x-dos-legal-timestamp', 'x-dos-legal-delivery-id', 'x-dos-legal-signature']) {
    if (typeof out[critical] === 'string' && out[critical].includes(',')) {
      return { ok: false, reason: `duplicate_${critical}_header` };
    }
  }

  return { ok: true, headers: out };
}

function resolveSafeApiBaseUrl(rawBase, allowLoopback) {
  const candidate = String(rawBase || CANONICAL_API_BASE).trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch (_err) {
    return { ok: false, reason: 'invalid_api_base_url' };
  }

  const isCanonical =
    parsed.protocol === 'https:' &&
    parsed.hostname === 'api.dos.ai' &&
    (parsed.port === '' || parsed.port === '443') &&
    (parsed.pathname === '/v1/law' || parsed.pathname === '/v1/law/');

  if (isCanonical) {
    return { ok: true, url: CANONICAL_API_BASE };
  }

  const loopbackAllowed = allowLoopback === true || String(allowLoopback || '').toLowerCase() === 'true';
  const isLoopbackHost =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '[::1]' ||
    parsed.hostname === '::1';

  if (loopbackAllowed && parsed.protocol === 'http:' && isLoopbackHost) {
    return { ok: true, url: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}` };
  }

  return { ok: false, reason: 'disallowed_api_base_url_ssrf_guard' };
}

function shiftIsoDateDays(isoDate, deltaDays) {
  const dt = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function resolveImpactDates(input, event) {
  const todayUtc = new Date().toISOString().slice(0, 10);
  const rawB =
    (input && typeof input.date_b === 'string' && ISO_DATE_RE.test(input.date_b.trim()) && input.date_b.trim()) ||
    (event && typeof event.effective_from === 'string' && ISO_DATE_RE.test(event.effective_from.trim()) && event.effective_from.trim()) ||
    todayUtc;
  let rawA =
    (input && typeof input.date_a === 'string' && ISO_DATE_RE.test(input.date_a.trim()) && input.date_a.trim()) ||
    shiftIsoDateDays(rawB, -1);

  if (rawA > rawB) {
    rawA = shiftIsoDateDays(rawB, -1);
  }
  return { date_a: rawA, date_b: rawB };
}

async function fetchJsonWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, Object.assign({}, options, { signal: controller.signal }));
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (_err) {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, text };
  } catch (err) {
    return { ok: false, status: 0, json: null, text: '', error: err && err.message ? err.message : 'network_error' };
  } finally {
    clearTimeout(timer);
  }
}

function validateCaseLawItems(items) {
  const validItems = [];
  let rejectedCount = 0;
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') {
      rejectedCount += 1;
      continue;
    }
    const sourceUrl = typeof item.source_url === 'string' ? item.source_url.trim() : '';
    const status = typeof item.status === 'string' ? item.status.trim() : '';
    if (!sourceUrl.startsWith(ANLE_URL_PREFIX) || !VALID_CASE_LAW_STATUSES.has(status)) {
      rejectedCount += 1;
      continue;
    }
    validItems.push({
      precedent_number: String(item.precedent_number || item.slug || 'Án lệ'),
      title: String(item.title || '').trim(),
      status,
      source_url: sourceUrl,
    });
  }
  return { validItems, rejectedCount };
}

function formatVbhnSeparation(diffSummary) {
  if (!diffSummary || typeof diffSummary !== 'object') {
    return { operativeDocs: [], vbhnSource: '' };
  }
  const operativeDocs = [];
  if (Array.isArray(diffSummary.operative_amending_acts)) {
    for (const act of diffSummary.operative_amending_acts) {
      if (!act || typeof act !== 'object') continue;
      const label = [act.doc_number || act.doc_uri, act.effective_date ? `(hiệu lực ${act.effective_date})` : '']
        .filter(Boolean)
        .join(' ');
      if (label) operativeDocs.push(label);
    }
  }
  if (operativeDocs.length === 0 && (diffSummary.amending_doc_number || diffSummary.amending_doc_uri)) {
    const label = [
      diffSummary.amending_doc_number || diffSummary.amending_doc_uri,
      diffSummary.amendment_effective_date ? `(hiệu lực ${diffSummary.amendment_effective_date})` : '',
    ]
      .filter(Boolean)
      .join(' ');
    if (label) operativeDocs.push(label);
  }

  let vbhnSource = '';
  if (diffSummary.consolidated_source_doc_number || diffSummary.consolidated_source_doc_uri) {
    vbhnSource = [
      diffSummary.consolidated_source_doc_number || diffSummary.consolidated_source_doc_uri,
      diffSummary.consolidated_source_effective_date ? `(bản hợp nhất ${diffSummary.consolidated_source_effective_date})` : '',
    ]
      .filter(Boolean)
      .join(' ');
  }
  return { operativeDocs, vbhnSource };
}

async function run(input) {
  const safeInput = input && typeof input === 'object' ? input : {};

  // 1. Validate webhook signing secret (fail-closed on missing, short < 16 chars, or placeholder)
  const secret = String(safeInput.webhook_secret || '').trim();
  if (!secret || secret.length < MIN_SECRET_LENGTH || isPlaceholder(secret, PLACEHOLDER_SECRET_PATTERNS)) {
    return makeFailure('WEBHOOK_SIGNATURE_INVALID', 'missing_short_or_placeholder_webhook_secret');
  }

  // 2. Parse & validate headers (reject duplicates / malformed JSON)
  const parsedHeaders = parseHeaders(safeInput);
  if (!parsedHeaders.ok) {
    return makeFailure('WEBHOOK_SIGNATURE_INVALID', parsedHeaders.reason);
  }
  const headers = parsedHeaders.headers;
  const rawTimestamp = (headers['x-dos-legal-timestamp'] || '').trim();
  const deliveryId = (headers['x-dos-legal-delivery-id'] || '').trim();
  const signature = (headers['x-dos-legal-signature'] || '').trim();

  if (!rawTimestamp) return makeFailure('WEBHOOK_SIGNATURE_INVALID', 'missing_timestamp_header');
  if (!deliveryId) return makeFailure('WEBHOOK_SIGNATURE_INVALID', 'missing_delivery_id_header');
  if (!UUID_RE.test(deliveryId)) return makeFailure('WEBHOOK_SIGNATURE_INVALID', 'invalid_delivery_id_uuid');
  if (!signature) return makeFailure('WEBHOOK_SIGNATURE_INVALID', 'missing_signature_header', { delivery_id: deliveryId });
  if (!INTEGER_RE.test(rawTimestamp)) return makeFailure('WEBHOOK_SIGNATURE_INVALID', 'invalid_timestamp_format', { delivery_id: deliveryId });

  const timestamp = Number.parseInt(rawTimestamp, 10);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    return makeFailure('WEBHOOK_SIGNATURE_INVALID', 'invalid_timestamp_value', { delivery_id: deliveryId });
  }

  // 3. Enforce ±300s replay protection window
  const nowOverride = safeInput.now_epoch_seconds !== undefined && safeInput.now_epoch_seconds !== ''
    ? Number.parseInt(String(safeInput.now_epoch_seconds), 10)
    : NaN;
  const nowSeconds = Number.isSafeInteger(nowOverride) && nowOverride > 0
    ? nowOverride
    : Math.floor(Date.now() / 1000);

  if (Math.abs(nowSeconds - timestamp) > DEFAULT_TOLERANCE_SECONDS) {
    return makeFailure('WEBHOOK_REPLAY_EXPIRED', 'timestamp_outside_300s_window', {
      delivery_id: deliveryId,
      timestamp,
    });
  }

  // 4. Verify v1= prefix and 64-char lowercase hex HMAC-SHA256 in constant time
  if (!signature.startsWith(SIGNATURE_PREFIX)) {
    return makeFailure('WEBHOOK_SIGNATURE_INVALID', 'invalid_signature_version', {
      delivery_id: deliveryId,
      timestamp,
    });
  }
  const providedHex = signature.slice(SIGNATURE_PREFIX.length);
  if (!HEX_64_RE.test(providedHex)) {
    return makeFailure('WEBHOOK_SIGNATURE_INVALID', 'invalid_signature_format', {
      delivery_id: deliveryId,
      timestamp,
    });
  }

  let rawBodyBuffer;
  if (typeof safeInput.raw_body === 'string') {
    rawBodyBuffer = Buffer.from(safeInput.raw_body, 'utf8');
  } else if (Buffer.isBuffer(safeInput.raw_body)) {
    rawBodyBuffer = safeInput.raw_body;
  } else {
    return makeFailure('WEBHOOK_SIGNATURE_INVALID', 'missing_raw_body_use_catch_raw_hook', {
      delivery_id: deliveryId,
      timestamp,
    });
  }

  const signedPayload = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), rawBodyBuffer]);
  const expectedHex = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(providedHex, 'hex');

  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return makeFailure('WEBHOOK_SIGNATURE_INVALID', 'signature_mismatch', {
      delivery_id: deliveryId,
      timestamp,
    });
  }

  // 5. Parse verified webhook event JSON
  let event;
  try {
    event = JSON.parse(rawBodyBuffer.toString('utf8'));
  } catch (_err) {
    return makeFailure('WEBHOOK_SIGNATURE_INVALID', 'invalid_json_body', {
      delivery_id: deliveryId,
      timestamp,
    });
  }
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    return makeFailure('WEBHOOK_SIGNATURE_INVALID', 'event_payload_must_be_object', {
      delivery_id: deliveryId,
      timestamp,
    });
  }

  const eventType = typeof event.event_type === 'string' && event.event_type.trim() ? event.event_type.trim() : 'unknown';
  const docUri = typeof event.doc_uri === 'string' ? event.doc_uri.trim() : '';
  const docNumber = typeof event.doc_number === 'string' ? event.doc_number.trim() : '';

  // 6. Enrich via canonical DOS Legal Core REST API (POST /compliance/impact + GET /case-law)
  const warnings = [];
  let impactLevel = 'unknown';
  let impactBasis = '';
  let humanReviewRequired = true;
  let actionItems = [];
  let operativeDocs = [];
  let vbhnSource = '';
  let validPrecedents = [];

  const apiBaseCheck = resolveSafeApiBaseUrl(safeInput.api_base_url, safeInput.allow_loopback_base_url);
  const apiKey = String(safeInput.api_key || '').trim();
  const hasUsableApiKey = Boolean(apiKey) && !isPlaceholder(apiKey, PLACEHOLDER_KEY_PATTERNS);

  if (!apiBaseCheck.ok) {
    warnings.push(`enrichment_skipped:${apiBaseCheck.reason}`);
  } else if (!hasUsableApiKey) {
    warnings.push('enrichment_skipped:missing_or_placeholder_api_key');
  } else if (docUri) {
    const authHeaders = {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    };

    // 6a. POST /v1/law/compliance/impact (AssessRegulatoryImpactRequest — tenant is server-bound)
    const { date_a, date_b } = resolveImpactDates(safeInput, event);
    const impactBody = {
      doc_uri: docUri,
      date_a,
      date_b,
    };
    const profileId = String(safeInput.entity_profile_id || '').trim();
    const projectId = String(safeInput.project_id || '').trim();
    if (profileId && UUID_RE.test(profileId)) {
      impactBody.entity_profile_id = profileId;
    } else if (projectId && UUID_RE.test(projectId)) {
      impactBody.project_id = projectId;
    } else {
      const requestedEntityType = String(safeInput.entity_type || 'sme').trim().toLowerCase();
      impactBody.entity_profile = {
        entity_type: VALID_ENTITY_TYPES.has(requestedEntityType) ? requestedEntityType : 'sme',
      };
    }
    if (Array.isArray(event.domains) && event.domains.length > 0) {
      impactBody.domains = event.domains.filter((d) => typeof d === 'string' && d.trim()).slice(0, 20);
    }

    const impactRes = await fetchJsonWithTimeout(`${apiBaseCheck.url}/compliance/impact`, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders),
      body: JSON.stringify(impactBody),
    });

    if (impactRes.ok && impactRes.json && typeof impactRes.json === 'object') {
      const rawLevel = String(impactRes.json.impact_level || '').trim().toLowerCase();
      impactLevel = VALID_IMPACT_LEVELS.has(rawLevel) ? rawLevel : 'unknown';
      impactBasis = typeof impactRes.json.impact_basis === 'string' ? impactRes.json.impact_basis : '';
      humanReviewRequired = impactRes.json.human_review_required !== false;
      actionItems = Array.isArray(impactRes.json.action_items)
        ? impactRes.json.action_items.filter((a) => typeof a === 'string' && a.trim()).slice(0, 5)
        : [];
      const vbhnInfo = formatVbhnSeparation(impactRes.json.diff_summary);
      operativeDocs = vbhnInfo.operativeDocs;
      vbhnSource = vbhnInfo.vbhnSource;
      if (Array.isArray(impactRes.json.warnings)) {
        for (const w of impactRes.json.warnings) {
          if (typeof w === 'string' && w.trim()) warnings.push(w.trim());
        }
      }
    } else {
      warnings.push(`compliance_impact_http_${impactRes.status || 'network_error'}`);
    }

    // 6b. GET /v1/law/case-law?doc_uri=... (validating https://anle.toaan.gov.vn/ & status enum)
    const caseLawUrl = `${apiBaseCheck.url}/case-law?doc_uri=${encodeURIComponent(docUri)}&limit=10`;
    const caseLawRes = await fetchJsonWithTimeout(caseLawUrl, {
      method: 'GET',
      headers: authHeaders,
    });

    if (caseLawRes.ok && caseLawRes.json && typeof caseLawRes.json === 'object') {
      const checked = validateCaseLawItems(caseLawRes.json.items);
      validPrecedents = checked.validItems;
      if (checked.rejectedCount > 0) {
        warnings.push(`rejected_unverified_precedents:${checked.rejectedCount}`);
      }
    } else {
      warnings.push(`case_law_http_${caseLawRes.status || 'network_error'}`);
    }
  } else {
    warnings.push('enrichment_skipped:no_doc_uri_in_event');
  }

  // 7. Format grounded Vietnamese alert (strictly preserving VBHN vs operative amending act separation)
  const titleBase = EVENT_TITLES_VI[eventType] || `🔔 Sự kiện pháp lý: ${eventType}`;
  const docLabel = docNumber || docUri || 'Chưa gắn số hiệu cụ thể';
  const alertTitleVi = `${titleBase} — ${docLabel}`;
  const domainsText = Array.isArray(event.domains) && event.domains.length > 0 ? event.domains.join(', ') : 'Không rõ';
  const luatUrl = docUri ? `https://luat.app/${docUri}` : 'https://luat.app';
  const activePrecedents = validPrecedents.filter((p) => p.status === 'active');

  const lines = [
    `**${alertTitleVi}**`,
    `- **Văn bản:** ${docLabel}${docUri && docNumber ? ` (\`${docUri}\`)` : ''}`,
    `- **Lĩnh vực:** ${domainsText}`,
    `- **Mức độ tác động tuân thủ:** \`${impactLevel}\`${impactBasis ? ` (${impactBasis})` : ''}`,
  ];

  if (event.effective_from) {
    lines.push(`- **Hiệu lực áp dụng từ:** ${event.effective_from}`);
  }
  if (operativeDocs.length > 0) {
    lines.push(`- **Văn bản sửa đổi/bãi bỏ có hiệu lực (Operative):** ${operativeDocs.join('; ')}`);
  }
  if (vbhnSource) {
    lines.push(`- **Nguồn hợp nhất tham khảo (VBHN — chỉ tham khảo, không thay thế văn bản sửa đổi):** ${vbhnSource}`);
  }
  if (actionItems.length > 0) {
    lines.push(`- **Hành động cần rà soát:** ${actionItems.join(' | ')}`);
  }
  if (validPrecedents.length > 0) {
    lines.push(`- **Án lệ TANDTC liên quan (${validPrecedents.length}, đang áp dụng: ${activePrecedents.length}):**`);
    for (const p of validPrecedents.slice(0, 5)) {
      const statusVi = CASE_LAW_STATUS_LABELS_VI[p.status] || p.status;
      lines.push(`  - ${p.precedent_number} [${statusVi}]: ${p.title || 'Xem chi tiết'} — ${p.source_url}`);
    }
  } else {
    lines.push('- **Án lệ TANDTC liên quan:** Không ghi nhận án lệ liên kết trực tiếp.');
  }
  lines.push(`- **Yêu cầu rà soát bởi chuyên viên pháp lý:** ${humanReviewRequired ? 'Có (bắt buộc)' : 'Không'}`);
  lines.push(`- **Tham chiếu:** ${luatUrl}`);
  lines.push(`- **Mã giao nhận:** \`${deliveryId}\``);

  return {
    valid: true,
    code: 'OK',
    reason: 'verified',
    should_notify: true,
    delivery_id: deliveryId,
    timestamp,
    event_type: eventType,
    doc_uri: docUri,
    doc_number: docNumber,
    alert_title_vi: alertTitleVi,
    alert_markdown_vi: lines.join('\n'),
    impact_level: impactLevel,
    impact_basis: impactBasis,
    human_review_required: humanReviewRequired,
    operative_amending_docs: operativeDocs.join('; '),
    consolidated_vbhn_source: vbhnSource,
    precedent_count: validPrecedents.length,
    active_precedent_count: activePrecedents.length,
    anle_urls: validPrecedents.map((p) => p.source_url).join(', '),
    enrichment_warnings: warnings.join('; '),
  };
}

if (typeof inputData !== 'undefined') {
  // Code by Zapier & Node.js vm sandbox entry point (Zapier awaits returned Promise on output)
  output = run(inputData);
} else if (typeof module !== 'undefined' && module.exports) {
  module.exports = { run };
}
