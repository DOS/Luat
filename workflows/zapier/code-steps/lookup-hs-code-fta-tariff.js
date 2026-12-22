/**
 * Code by Zapier (Node.js) — Vietnam HS Code Lookup & FTA Customs Duty Calculator
 *
 * Trigger: Webhooks by Zapier / ERP Webhook / Google Sheets New Row.
 *
 * Expected inputData fields:
 *   - api_key                 (string, required)  Unified DOS API key (dos_sk_...)
 *   - hs_code                 (string, optional)  2/4/6/8-digit HS code (e.g. "0901.21.10" or "09012110")
 *   - cif_value               (string|num, opt)   Positive CIF value (<= 1e15); when present with hs_code calls POST /hs-codes/calculate
 *   - currency                (string, optional)  "VND" (default) or "USD"
 *   - exchange_rate_vnd       (string|num, opt)   Required when currency is "USD" (> 0 and <= 1e9)
 *   - regime                  (string, optional)  MFN | NORMAL | EXPORT | VAT | SCT | ATIGA | ACFTA | AJCEP | VJEPA | AKFTA | AANZFTA | AIFTA | VKFTA | VCFTA | VN_EAEU | CPTPP | EVFTA | UKVFTA | RCEP | AHKFTA | VIFTA
 *   - vat_rate_pct            (string|num, opt)   Optional VAT override (0..100)
 *   - sct_rate_pct            (string|num, opt)   Optional SCT override (0..500)
 *   - as_of                   (string, optional)  YYYY-MM-DD effective date
 *   - q                       (string, optional)  Search keyword (1..200 chars) when hs_code is omitted
 *   - chapter                 (string, optional)  2-digit HS chapter (00..99)
 *   - level                   (string|num, opt)   HS level (2, 4, 6, or 8)
 *   - api_base_url            (string, optional)  Defaults to https://api.dos.ai/v1/law
 *   - allow_loopback_base_url (string|bool, opt)  Set "true" ONLY for offline local loopback tests
 *
 * Security & Disclaimer Policy:
 *   - Strict SSRF guard (https://api.dos.ai/v1/law only; loopback opt-in for local tests) & redirect: 'error'.
 *   - Pre-HTTP validation of HS code, regime, CIF, currency/exchange rate, and secret redaction.
 *   - Always includes bilingual EN/VI non-legal/non-tax/non-professional-advice disclaimers.
 */

'use strict';

const CANONICAL_API_BASE = 'https://api.dos.ai/v1/law';
const REQUEST_TIMEOUT_MS = 10000;

const HS_TARIFF_REGIMES = new Set([
  'MFN', 'NORMAL', 'EXPORT', 'VAT', 'SCT',
  'ATIGA', 'ACFTA', 'AJCEP', 'VJEPA', 'AKFTA', 'AANZFTA', 'AIFTA',
  'VKFTA', 'VCFTA', 'VN_EAEU', 'CPTPP', 'EVFTA', 'UKVFTA', 'RCEP', 'AHKFTA', 'VIFTA',
]);
const HS_FTA_REGIMES = new Set([
  'ATIGA', 'ACFTA', 'AJCEP', 'VJEPA', 'AKFTA', 'AANZFTA', 'AIFTA',
  'VKFTA', 'VCFTA', 'VN_EAEU', 'CPTPP', 'EVFTA', 'UKVFTA', 'RCEP', 'AHKFTA', 'VIFTA',
]);
const HS_CODE_LEVELS = new Set([2, 4, 6, 8]);
const HS_CURRENCIES = new Set(['VND', 'USD']);
const HS_RAW_ALLOWED_RE = /^[0-9. ]+$/;
const HS_DIGITS_RE = /^(?:\d{2}|\d{4}|\d{6}|\d{8})$/;
const HS_CHAPTER_RE = /^\d{2}$/;
const STRICT_DECIMAL_RE = /^\d+(?:\.\d+)?$/;
const VN_DOT_THOUSANDS_RE = /^[1-9]\d{0,2}(?:\.\d{3})+$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CONTROL_RE = /[\x00-\x1f\x7f]/;

const DISCLAIMER_EN =
  'Not legal advice, not tax advice, and not professional advice. Verify HS classification, FTA Rules of Origin (C/O), and customs valuation with Vietnam Customs or a licensed customs broker before filing.';
const DISCLAIMER_VI =
  'Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu phân loại mã HS, quy tắc xuất xứ FTA (C/O) và trị giá hải quan với cơ quan Hải quan Việt Nam hoặc đại lý hải quan có giấy phép trước khi khai báo.';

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

function normalizeHsCode(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const str = String(raw);
  if (CONTROL_RE.test(str)) return null;
  const trimmed = str.trim();
  if (!trimmed || trimmed.length > 20 || trimmed.includes('..') || !HS_RAW_ALLOWED_RE.test(trimmed)) {
    return null;
  }
  const digits = trimmed.replace(/[. ]+/g, '');
  return HS_DIGITS_RE.test(digits) ? digits : null;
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

function parseNumberStrict(value) {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!STRICT_DECIMAL_RE.test(trimmed) || VN_DOT_THOUSANDS_RE.test(trimmed)) return NaN;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : NaN;
  }
  return NaN;
}

function makeErrorResult(code, reason, extra) {
  return Object.assign(
    {
      ok: false,
      code,
      reason: redactSecrets(reason),
      mode: '',
      endpoint_used: '',
      hs_code: '',
      regime: '',
      co_form: '',
      cif_value_vnd: 0,
      import_duty_vnd: 0,
      sct_vnd: 0,
      vat_vnd: 0,
      total_tax_vnd: 0,
      landed_cost_vnd: 0,
      total_matches: 0,
      summary_vi: `⚠️ Lỗi tra cứu mã HS / thuế FTA (${code}): ${redactSecrets(reason)}`,
      disclaimer_en: DISCLAIMER_EN,
      disclaimer_vi: DISCLAIMER_VI,
    },
    extra || {}
  );
}

async function requestJsonWithTimeout(url, apiKey, method, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    };
    const init = {
      method,
      headers,
      redirect: 'error',
      signal: controller.signal,
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await fetch(url, init);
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

  let regime;
  if (data.regime !== undefined && data.regime !== null && String(data.regime).trim() !== '') {
    const r = String(data.regime).trim().toUpperCase();
    if (!HS_TARIFF_REGIMES.has(r)) {
      return makeErrorResult('INVALID_HS_REGIME', `Unsupported tariff/FTA regime: ${r}`);
    }
    regime = r;
  }

  let asOf;
  if (data.as_of !== undefined && data.as_of !== null && String(data.as_of).trim() !== '') {
    const d = String(data.as_of).trim();
    if (!isValidCalendarDate(d)) {
      return makeErrorResult('INVALID_AS_OF_DATE', 'as_of must be a valid calendar date (YYYY-MM-DD).');
    }
    asOf = d;
  }

  const rawHs = data.hs_code !== undefined && data.hs_code !== null ? String(data.hs_code).trim() : '';
  const hasHs = rawHs.length > 0;
  const hasCif = data.cif_value !== undefined && data.cif_value !== null && String(data.cif_value).trim() !== '';

  if (hasHs) {
    const hsCode = normalizeHsCode(rawHs);
    if (!hsCode) {
      return makeErrorResult('INVALID_HS_CODE', 'hs_code must be 2, 4, 6, or 8 ASCII digits.');
    }

    if (hasCif) {
      const cif = parseNumberStrict(data.cif_value);
      if (!Number.isFinite(cif) || cif <= 0 || cif > 1e15) {
        return makeErrorResult('INVALID_CIF_VALUE', 'cif_value must be a positive finite number <= 1e15.');
      }
      const currency =
        data.currency !== undefined && data.currency !== null && String(data.currency).trim() !== ''
          ? String(data.currency).trim().toUpperCase()
          : 'VND';
      if (!HS_CURRENCIES.has(currency)) {
        return makeErrorResult('INVALID_CURRENCY', 'currency must be VND or USD.');
      }
      const fx = parseNumberStrict(data.exchange_rate_vnd);
      if (fx !== null && (!Number.isFinite(fx) || fx <= 0 || fx > 1e9)) {
        return makeErrorResult('INVALID_EXCHANGE_RATE', 'exchange_rate_vnd must be > 0 and <= 1e9.');
      }
      if (currency === 'USD' && fx === null) {
        return makeErrorResult('MISSING_EXCHANGE_RATE', 'exchange_rate_vnd is required when currency is USD.');
      }
      const vat = parseNumberStrict(data.vat_rate_pct);
      if (vat !== null && (!Number.isFinite(vat) || vat < 0 || vat > 100)) {
        return makeErrorResult('INVALID_VAT_RATE', 'vat_rate_pct must be between 0 and 100.');
      }
      const sct = parseNumberStrict(data.sct_rate_pct);
      if (sct !== null && (!Number.isFinite(sct) || sct < 0 || sct > 500)) {
        return makeErrorResult('INVALID_SCT_RATE', 'sct_rate_pct must be between 0 and 500.');
      }

      const payload = { hs_code: hsCode, cif_value: cif, currency };
      if (fx !== null) payload.exchange_rate_vnd = fx;
      if (regime) payload.regime = regime;
      if (vat !== null) payload.vat_rate_pct = vat;
      if (sct !== null) payload.sct_rate_pct = sct;
      if (asOf) payload.as_of = asOf;

      const endpoint = '/hs-codes/calculate';
      const resp = await requestJsonWithTimeout(`${baseCheck.url}${endpoint}`, apiKey, 'POST', payload);
      if (!resp.ok || !resp.json) {
        return makeErrorResult(
          resp.status ? `UPSTREAM_HTTP_${resp.status}` : 'UPSTREAM_NETWORK_ERROR',
          resp.error || `Upstream HTTP ${resp.status}`,
          { mode: 'calculate', endpoint_used: endpoint, hs_code: hsCode }
        );
      }

      const r = resp.json;
      return {
        ok: true,
        code: 'OK',
        reason: '',
        mode: 'calculate',
        endpoint_used: endpoint,
        hs_code: r.hs_code || hsCode,
        code_formatted: r.code_formatted || hsCode,
        description_vi: r.description_vi || '',
        regime: r.regime || regime || 'MFN',
        co_form: r.co_form || '',
        cif_value_vnd: Number(r.cif_value_vnd || 0),
        import_duty_rate_pct: r.import_duty_rate_pct ?? null,
        import_duty_rate_text: r.import_duty_rate_text || '',
        import_duty_vnd: Number(r.import_duty_vnd || 0),
        sct_vnd: Number(r.sct_vnd || 0),
        vat_vnd: Number(r.vat_vnd || 0),
        total_tax_vnd: Number(r.total_tax_vnd || 0),
        landed_cost_vnd: Number(r.landed_cost_vnd || 0),
        notes: r.notes || '',
        total_matches: 1,
        summary_vi: `📦 HS ${r.code_formatted || hsCode} (${r.regime || 'MFN'}) — Thuế NK (${r.import_duty_rate_text || 'N/A'}): ${Number(r.import_duty_vnd || 0).toLocaleString('en-US')} VND | TTĐB: ${Number(r.sct_vnd || 0).toLocaleString('en-US')} VND | GTGT: ${Number(r.vat_vnd || 0).toLocaleString('en-US')} VND | Landed Cost: ${Number(r.landed_cost_vnd || 0).toLocaleString('en-US')} VND`,
        disclaimer_en: DISCLAIMER_EN,
        disclaimer_vi: DISCLAIMER_VI,
      };
    }

    const endpoint = `/hs-codes/${encodeURIComponent(hsCode)}`;
    const url = new URL(`${baseCheck.url}${endpoint}`);
    if (regime) url.searchParams.set('regime', regime);
    if (asOf) url.searchParams.set('as_of', asOf);

    const resp = await requestJsonWithTimeout(url.toString(), apiKey, 'GET');
    if (!resp.ok || !resp.json) {
      return makeErrorResult(
        resp.status ? `UPSTREAM_HTTP_${resp.status}` : 'UPSTREAM_NETWORK_ERROR',
        resp.error || `Upstream HTTP ${resp.status}`,
        { mode: 'detail', endpoint_used: endpoint, hs_code: hsCode }
      );
    }

    const d = resp.json;
    const rates = Array.isArray(d.rates) ? d.rates : [];
    const rateCount = rates.length;
    const matchedRate = regime ? rates.find((r) => r && r.regime === regime) : d.best_preferential_rate;
    const rateFound = Boolean(matchedRate);
    const resolvedRegime = regime || matchedRate?.regime || 'MFN';
    const resolvedCoForm = HS_FTA_REGIMES.has(resolvedRegime) ? (matchedRate?.co_form || '') : '';
    return {
      ok: true,
      code: regime && !rateFound ? 'REGIME_RATE_NOT_FOUND' : 'OK',
      reason: regime && !rateFound ? `No active ${regime} rate found for HS ${hsCode}.` : '',
      mode: 'detail',
      rate_found: rateFound,
      endpoint_used: endpoint,
      hs_code: d.code || hsCode,
      code_formatted: d.code_formatted || hsCode,
      description_vi: d.description_vi || '',
      regime: resolvedRegime,
      co_form: resolvedCoForm,
      cif_value_vnd: 0,
      import_duty_vnd: 0,
      sct_vnd: 0,
      vat_vnd: 0,
      total_tax_vnd: 0,
      landed_cost_vnd: 0,
      total_matches: rateCount,
      summary_vi: `📦 Chi tiết mã HS ${d.code_formatted || hsCode}: ${d.description_vi || ''} (${rateCount} biểu thuế hiệu lực)`,
      disclaimer_en: DISCLAIMER_EN,
      disclaimer_vi: DISCLAIMER_VI,
    };
  }

  const url = new URL(`${baseCheck.url}/hs-codes`);
  const qRaw = data.q !== undefined && data.q !== null ? String(data.q) : '';
  if (CONTROL_RE.test(qRaw)) {
    return makeErrorResult('INVALID_HS_QUERY', 'q contains control characters.');
  }
  const qTrimmed = qRaw.trim();
  if (qTrimmed.length > 200) {
    return makeErrorResult('HS_QUERY_TOO_LONG', 'q must be <= 200 characters.');
  }
  if (qTrimmed) url.searchParams.set('q', qTrimmed);

  if (data.chapter !== undefined && data.chapter !== null && String(data.chapter).trim() !== '') {
    const ch = String(data.chapter).trim();
    if (!HS_CHAPTER_RE.test(ch)) {
      return makeErrorResult('INVALID_HS_CHAPTER', 'chapter must be 2 ASCII digits (00..99).');
    }
    url.searchParams.set('chapter', ch);
  }
  if (data.level !== undefined && data.level !== null && String(data.level).trim() !== '') {
    const lv = Number(data.level);
    if (!Number.isInteger(lv) || !HS_CODE_LEVELS.has(lv)) {
      return makeErrorResult('INVALID_HS_LEVEL', 'level must be 2, 4, 6, or 8.');
    }
    url.searchParams.set('level', String(lv));
  }
  if (regime) url.searchParams.set('regime', regime);
  if (asOf) url.searchParams.set('as_of', asOf);

  if (!url.searchParams.has('q') && !url.searchParams.has('chapter')) {
    return makeErrorResult('MISSING_HS_INPUT', 'Provide hs_code or q/chapter.');
  }

  const resp = await requestJsonWithTimeout(url.toString(), apiKey, 'GET');
  if (!resp.ok || !resp.json) {
    return makeErrorResult(
      resp.status ? `UPSTREAM_HTTP_${resp.status}` : 'UPSTREAM_NETWORK_ERROR',
      resp.error || `Upstream HTTP ${resp.status}`,
      { mode: 'search', endpoint_used: '/hs-codes' }
    );
  }

  const items = Array.isArray(resp.json.items) ? resp.json.items : [];
  const top = items[0] || {};
  const resolvedSearchRegime = regime || top.best_fta_regime || 'MFN';
  const resolvedSearchCoForm =
    HS_FTA_REGIMES.has(resolvedSearchRegime) && (!regime || regime === top.best_fta_regime)
      ? (top.best_fta_co_form || '')
      : '';
  return {
    ok: true,
    code: 'OK',
    reason: '',
    mode: 'search',
    endpoint_used: '/hs-codes',
    hs_code: top.code || '',
    code_formatted: top.code_formatted || '',
    description_vi: top.description_vi || '',
    regime: resolvedSearchRegime,
    co_form: resolvedSearchCoForm,
    cif_value_vnd: 0,
    import_duty_vnd: 0,
    sct_vnd: 0,
    vat_vnd: 0,
    total_tax_vnd: 0,
    landed_cost_vnd: 0,
    total_matches: Number(resp.json.total || items.length),
    summary_vi: `🔎 Tìm thấy ${resp.json.total ?? items.length} mã HS phù hợp${top.code_formatted ? ` (đầu tiên: ${top.code_formatted} — ${top.description_vi || ''})` : ''}.`,
    disclaimer_en: DISCLAIMER_EN,
    disclaimer_vi: DISCLAIMER_VI,
  };
})();
