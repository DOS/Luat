/**
 * Code by Zapier (Node.js) — Vietnam Administrative Procedures (TTHC) Lookup & Legal-Basis Drift Audit
 *
 * Trigger: Webhooks by Zapier / Compliance Webhook / Google Sheets New Row.
 *
 * Expected inputData fields:
 *   - api_key                 (string, required)  Unified DOS API key (dos_sk_...)
 *   - code_or_slug            (string, optional)  DVCQG procedure code (e.g. "1.000123", "2.002043.H26") or slug -> GET /procedures/{codeOrSlug}
 *   - as_of_date              (string, optional)  YYYY-MM-DD point-in-time date for legal-basis drift audit
 *   - q                       (string, optional)  Search keyword (1..200 chars) when code_or_slug is omitted -> GET /procedures
 *   - level                   (string, optional)  "ministry" | "province" | "ward"
 *   - agency_code             (string, optional)  Promulgating agency code (1..64 chars, e.g. "G12")
 *   - category                (string, optional)  Procedure category filter (1..200 chars)
 *   - full_process            (string|bool, opt)  "true" | "false" (full-process online public service filter)
 *   - page_size               (string|num, opt)   1..50 (default 10)
 *   - api_base_url            (string, optional)  Defaults to https://api.dos.ai/v1/law
 *   - allow_loopback_base_url (string|bool, opt)  Set "true" ONLY for offline local loopback tests
 *
 * Security & Disclaimer Policy:
 *   - Strict SSRF guard (https://api.dos.ai/v1/law only; loopback opt-in for local tests) & redirect: 'error'.
 *   - Strict https://dichvucong.gov.vn/ URL allowlist for DVCQG source_url.
 *   - Pre-HTTP validation of code_or_slug, level, full_process, as_of_date, and secret redaction.
 *   - Always includes bilingual EN/VI non-legal/non-tax/non-professional-advice disclaimers.
 */

'use strict';

const CANONICAL_API_BASE = 'https://api.dos.ai/v1/law';
const REQUEST_TIMEOUT_MS = 10000;

const PROCEDURE_LEVELS = new Set(['ministry', 'province', 'ward']);
const CODE_OR_SLUG_RE = /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CONTROL_RE = /[\x00-\x1f\x7f]/;

const DISCLAIMER_EN =
  'Not legal advice, not tax advice, and not professional advice. Verify Administrative Procedure (TTHC) dossier requirements, fees, and linked legal-basis updates directly on Vietnam National Public Service Portal (https://dichvucong.gov.vn/) or with the competent authority before submission.';
const DISCLAIMER_VI =
  'Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu thành phần hồ sơ TTHC, phí/lệ phí và hiệu lực văn bản căn cứ trực tiếp trên Cổng Dịch vụ công Quốc gia (https://dichvucong.gov.vn/) hoặc cơ quan có thẩm quyền trước khi nộp hồ sơ.';

const PLACEHOLDER_KEY_PATTERNS = [
  /^<.*>$/,
  /^dos_sk_<.*>$/i,
  /^dos_sk_your/i,
  /^dos_sk_placeholder/i,
  /^dos_sk_example/i,
  /^replace[_-]?me/i,
];

function redactSecrets(text) {
  return String(text || '')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}\b/gi, 'Bearer [REDACTED]')
    .replace(/\bdos_(?:sk|pk|whsec)_[A-Za-z0-9_-]{4,}\b/g, '[REDACTED_DOS_KEY]');
}

function isPlaceholderKey(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return true;
  return PLACEHOLDER_KEY_PATTERNS.some((re) => re.test(trimmed));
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

  const loopbackAllowed =
    allowLoopback === true || String(allowLoopback || '').toLowerCase() === 'true';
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

function sanitizeDvcqgUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  try {
    const parsed = new URL(rawUrl.trim());
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname.toLowerCase() !== 'dichvucong.gov.vn' ||
      (parsed.port !== '' && parsed.port !== '443') ||
      parsed.username ||
      parsed.password
    ) {
      return '';
    }
    return parsed.toString();
  } catch (_err) {
    return '';
  }
}

function isValidCalendarDate(iso) {
  if (!ISO_DATE_RE.test(iso)) return false;
  const parts = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return (
    dt.getUTCFullYear() === parts[0] &&
    dt.getUTCMonth() === parts[1] - 1 &&
    dt.getUTCDate() === parts[2]
  );
}

function makeErrorResult(code, reason, extra) {
  return Object.assign(
    {
      ok: false,
      code,
      reason: redactSecrets(reason),
      mode: '',
      endpoint_used: '',
      procedure_code: '',
      name: '',
      has_drift_alert: false,
      drift_count: 0,
      drift_severities: '',
      drifted_legal_bases_summary: '',
      source_url: '',
      rejected_non_dvcqg_urls: 0,
      human_review_required: true,
      total_items: 0,
      summary_vi: `⚠️ Lỗi tra cứu TTHC / kiểm toán drift (${code}): ${redactSecrets(reason)}`,
      disclaimer_en: DISCLAIMER_EN,
      disclaimer_vi: DISCLAIMER_VI,
    },
    extra || {}
  );
}

async function requestJsonWithTimeout(url, apiKey) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (_err) {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, text };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      json: null,
      text: '',
      error: redactSecrets(err && err.message ? err.message : 'network_error'),
    };
  } finally {
    clearTimeout(timer);
  }
}

output = (async function main() {
  const data = typeof inputData === 'object' && inputData !== null ? inputData : {};

  const apiKey = String(data.api_key || '').trim();
  if (isPlaceholderKey(apiKey)) {
    return makeErrorResult('API_KEY_MISSING', 'Missing or placeholder DOS API key (dos_sk_...).');
  }

  const baseCheck = resolveSafeApiBaseUrl(data.api_base_url, data.allow_loopback_base_url);
  if (!baseCheck.ok) {
    return makeErrorResult('SSRF_GUARD_BLOCKED', baseCheck.reason);
  }

  let asOfDate;
  if (data.as_of_date !== undefined && data.as_of_date !== null && String(data.as_of_date).trim() !== '') {
    const d = String(data.as_of_date).trim();
    if (!isValidCalendarDate(d)) {
      return makeErrorResult('INVALID_AS_OF_DATE', 'as_of_date must be a valid calendar date (YYYY-MM-DD).');
    }
    asOfDate = d;
  }

  const rawCodeVal =
    data.code_or_slug !== undefined && data.code_or_slug !== null
      ? data.code_or_slug
      : data.procedure_code;
  let rawCode = '';
  if (typeof rawCodeVal === 'number') {
    if (!Number.isFinite(rawCodeVal) || rawCodeVal <= 0 || Number.isInteger(rawCodeVal) || rawCodeVal >= 100) {
      return makeErrorResult(
        'INVALID_PROCEDURE_CODE',
        'Numeric code_or_slug is invalid; pass a string code such as "1.000120".'
      );
    }
    rawCode = rawCodeVal.toFixed(6);
  } else if (rawCodeVal !== undefined && rawCodeVal !== null) {
    rawCode = String(rawCodeVal).trim();
    if (/^\d{1,2}\.\d{1,5}$/.test(rawCode)) {
      const parts = rawCode.split('.');
      rawCode = `${parts[0]}.${parts[1].padEnd(6, '0')}`;
    }
  }

  if (rawCode) {
    if (CONTROL_RE.test(rawCode) || !CODE_OR_SLUG_RE.test(rawCode)) {
      return makeErrorResult(
        'INVALID_PROCEDURE_CODE',
        'code_or_slug must be 1..200 safe ASCII chars [A-Za-z0-9._-] without "..".'
      );
    }

    const endpoint = `/procedures/${encodeURIComponent(rawCode)}`;
    const url = new URL(`${baseCheck.url}${endpoint}`);
    if (asOfDate) url.searchParams.set('as_of_date', asOfDate);

    const resp = await requestJsonWithTimeout(url.toString(), apiKey);
    if (!resp.ok || !resp.json) {
      return makeErrorResult(
        resp.status ? `UPSTREAM_HTTP_${resp.status}` : 'UPSTREAM_NETWORK_ERROR',
        resp.error || `Upstream HTTP ${resp.status}`,
        { mode: 'detail', endpoint_used: endpoint, procedure_code: rawCode }
      );
    }

    const d = resp.json;
    if (typeof d.procedure_code !== 'string' || !d.procedure_code.trim()) {
      return makeErrorResult(
        'UPSTREAM_MALFORMED_RESPONSE',
        'Upstream /procedures/{codeOrSlug} response missing procedure_code.',
        { mode: 'detail', endpoint_used: endpoint, procedure_code: rawCode }
      );
    }
    let rejectedNonDvcqgUrls = 0;
    const rawUrl = typeof d.source_url === 'string' ? d.source_url : '';
    const verifiedUrl = sanitizeDvcqgUrl(rawUrl);
    if (rawUrl && !verifiedUrl) rejectedNonDvcqgUrls += 1;

    const legalBases = Array.isArray(d.legal_bases) ? d.legal_bases : [];
    const drifted = legalBases.filter((lb) => lb && lb.drift_alert === true);
    const hasDrift = Boolean(d.has_drift_alert) || drifted.length > 0;
    const severities = Array.from(
      new Set(drifted.map((lb) => String(lb.drift_severity || '')).filter(Boolean))
    );
    const driftSummary = drifted
      .slice(0, 5)
      .map(
        (lb) =>
          `${lb.doc_number || lb.raw_code || ''} [${lb.drift_severity || 'review'}]` +
          (lb.doc_uri ? ` (${lb.doc_uri})` : '')
      )
      .join('; ');

    return {
      ok: true,
      code: 'OK',
      reason: '',
      mode: 'detail',
      endpoint_used: endpoint,
      procedure_code: d.procedure_code || rawCode,
      name: d.name || '',
      has_drift_alert: hasDrift,
      drift_count: drifted.length,
      drift_severities: severities.join(','),
      drifted_legal_bases_summary: driftSummary,
      source_url: verifiedUrl,
      rejected_non_dvcqg_urls: rejectedNonDvcqgUrls,
      human_review_required: true,
      total_items: 1,
      summary_vi: `${hasDrift ? '🚨 CẢNH BÁO DRIFT TTHC' : '✅ TTHC ỔN ĐỊNH'}: ${d.procedure_code || rawCode} — ${d.name || ''}${driftSummary ? ` | Căn cứ biến động: ${driftSummary}` : ''}`,
      disclaimer_en: DISCLAIMER_EN,
      disclaimer_vi: DISCLAIMER_VI,
    };
  }

  const url = new URL(`${baseCheck.url}/procedures`);
  const qRaw = data.q !== undefined && data.q !== null ? String(data.q) : '';
  if (CONTROL_RE.test(qRaw)) {
    return makeErrorResult('INVALID_TTHC_QUERY', 'q contains control characters.');
  }
  const qTrimmed = qRaw.trim();
  if (qTrimmed.length > 200) {
    return makeErrorResult('TTHC_QUERY_TOO_LONG', 'q must be <= 200 characters.');
  }
  if (qTrimmed) url.searchParams.set('q', qTrimmed);

  if (data.level !== undefined && data.level !== null && String(data.level).trim() !== '') {
    const lv = String(data.level).trim().toLowerCase();
    if (!PROCEDURE_LEVELS.has(lv)) {
      return makeErrorResult('INVALID_TTHC_LEVEL', 'level must be ministry, province, or ward.');
    }
    url.searchParams.set('level', lv);
  }
  if (data.agency_code !== undefined && data.agency_code !== null && String(data.agency_code).trim() !== '') {
    const ac = String(data.agency_code).trim();
    if (CONTROL_RE.test(ac) || ac.length > 64) {
      return makeErrorResult('INVALID_AGENCY_CODE', 'agency_code must be 1..64 safe chars.');
    }
    url.searchParams.set('agency_code', ac);
  }
  if (data.category !== undefined && data.category !== null && String(data.category).trim() !== '') {
    const cat = String(data.category).trim();
    if (CONTROL_RE.test(cat) || cat.length > 200) {
      return makeErrorResult('INVALID_CATEGORY', 'category must be 1..200 safe chars.');
    }
    url.searchParams.set('category', cat);
  }
  if (data.full_process !== undefined && data.full_process !== null && String(data.full_process).trim() !== '') {
    const fp = String(data.full_process).trim().toLowerCase();
    if (fp === 'true' || fp === '1') url.searchParams.set('full_process', 'true');
    else if (fp === 'false' || fp === '0') url.searchParams.set('full_process', 'false');
    else return makeErrorResult('INVALID_FULL_PROCESS', 'full_process must be true or false.');
  }
  if (data.page_size !== undefined && data.page_size !== null && String(data.page_size).trim() !== '') {
    const ps = Number(data.page_size);
    if (!Number.isInteger(ps) || ps < 1 || ps > 50) {
      return makeErrorResult('INVALID_PAGE_SIZE', 'page_size must be an integer between 1 and 50.');
    }
    url.searchParams.set('page_size', String(ps));
  } else {
    url.searchParams.set('page_size', '10');
  }

  if (
    !url.searchParams.has('q') &&
    !url.searchParams.has('level') &&
    !url.searchParams.has('agency_code') &&
    !url.searchParams.has('category') &&
    !url.searchParams.has('full_process')
  ) {
    return makeErrorResult(
      'MISSING_TTHC_INPUT',
      'Provide code_or_slug or at least one search filter (q, level, agency_code, category, full_process).'
    );
  }

  const resp = await requestJsonWithTimeout(url.toString(), apiKey);
  if (!resp.ok || !resp.json) {
    return makeErrorResult(
      resp.status ? `UPSTREAM_HTTP_${resp.status}` : 'UPSTREAM_NETWORK_ERROR',
      resp.error || `Upstream HTTP ${resp.status}`,
      { mode: 'search', endpoint_used: '/procedures' }
    );
  }

  if (!Array.isArray(resp.json.items)) {
    return makeErrorResult(
      'UPSTREAM_MALFORMED_RESPONSE',
      'Upstream /procedures response missing items array.',
      { mode: 'search', endpoint_used: '/procedures' }
    );
  }
  const items = resp.json.items;
  let rejectedNonDvcqgUrls = 0;
  let topVerifiedUrl = '';
  let driftCount = 0;
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i] || {};
    const rawUrl = typeof it.source_url === 'string' ? it.source_url : '';
    const vUrl = sanitizeDvcqgUrl(rawUrl);
    if (rawUrl && !vUrl) rejectedNonDvcqgUrls += 1;
    if (i === 0) topVerifiedUrl = vUrl;
    if (it.has_drift_alert === true) driftCount += 1;
  }
  const top = items[0] || {};
  const totalItems = Number(resp.json.pagination?.total_items ?? items.length);

  return {
    ok: true,
    code: 'OK',
    reason: '',
    mode: 'search',
    endpoint_used: '/procedures',
    procedure_code: top.procedure_code || '',
    name: top.name || '',
    has_drift_alert: driftCount > 0,
    drift_count: driftCount,
    drift_severities: '',
    drifted_legal_bases_summary: '',
    source_url: topVerifiedUrl,
    rejected_non_dvcqg_urls: rejectedNonDvcqgUrls,
    human_review_required: true,
    total_items: totalItems,
    summary_vi: `🔎 Tìm thấy ${totalItems} Thủ tục hành chính (${driftCount} TTHC có cảnh báo drift trong trang này)${top.procedure_code ? ` — đầu tiên: ${top.procedure_code} (${top.name || ''})` : ''}.`,
    disclaimer_en: DISCLAIMER_EN,
    disclaimer_vi: DISCLAIMER_VI,
  };
})();
