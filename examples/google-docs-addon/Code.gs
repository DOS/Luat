/**
 * DOS.AI Vietnamese Law — Google Docs Apps Script Add-on Starter
 * (`examples/google-docs-addon/`).
 *
 * Mirrors `examples/word-addin/` (security, citation/VBHN & Corporate Legal Playbook architecture)
 * and `examples/google-sheets/` (Apps Script V8, HS/FTA & TTHC DVCQG conventions) with zero
 * external runtime dependencies.
 *
 * Setup:
 *   1. Open a Google Doc -> Extensions -> Apps Script
 *   2. Add `appsscript.json`, `Code.gs`, `PlaybookEngine.gs`, and `Sidebar.html`
 *   3. Configure `DOS_API_KEY` (`dos_sk_...`) via the Sidebar Settings panel (User Properties)
 *      or Project Settings -> Script Properties (team-shared key)
 *   4. Reload the Google Doc -> Extensions -> DOS.AI Pháp luật VN -> Mở trợ lý Pháp luật
 *
 * Security:
 *   - Strict API allowlist pinned to `https://api.dos.ai/v1/law` (`followRedirects: false`)
 *   - Strict DVCQG portal allowlist pinned to `https://dichvucong.gov.vn/`
 *   - Strict DOM text rendering (`createElement` + `textContent` only) in `Sidebar.html`
 *   - Secret redaction (`dos_sk_...`, `Bearer ...`, `x-api-key`, `whsec_...`) on all errors & notes
 *   - Fail-closed playbook, citation/VBHN, HS/FTA, and TTHC drift guards
 *
 * Disclaimer: Not legal advice, not tax advice, and not professional advice.
 *
 * @license Apache-2.0
 */

const DOS_LAW_ORIGIN = 'https://api.dos.ai';
const DOS_LAW_BASE_URL = DOS_LAW_ORIGIN + '/v1/law';
const CACHE_TTL_SECONDS = 600; // 10 minutes
const MAX_CACHE_VALUE_CHARS = 90000;
const MAX_URL_LENGTH = 2048;
const MAX_SCAN_TEXT_LENGTH = 20000;
const MAX_EXTRACTED_ITEMS = 20;

const HS_TARIFF_REGIMES = [
  'MFN',
  'NORMAL',
  'EXPORT',
  'VAT',
  'SCT',
  'ATIGA',
  'ACFTA',
  'AJCEP',
  'VJEPA',
  'AKFTA',
  'AANZFTA',
  'AIFTA',
  'VKFTA',
  'VCFTA',
  'VN_EAEU',
  'CPTPP',
  'EVFTA',
  'UKVFTA',
  'RCEP',
  'AHKFTA',
  'VIFTA',
];

const HS_TARIFF_CURRENCIES = ['VND', 'USD'];
const PROCEDURE_LEVELS = ['ministry', 'province', 'ward'];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CANONICAL_URI_RE =
  /^vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/;
const PROCEDURE_CODE_OR_SLUG_RE =
  /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const HS_CODE_DIGITS_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const HS_CODE_GROUPED_RE = /^(?:[0-9]{2}|[0-9]{4}(?:[.\s]?[0-9]{2}){0,2})$/;
const HS_CHAPTER_RE = /^[0-9]{2}$/;

const VBHN_WARNING_TEXT = {
  vi: 'Cảnh báo VBHN (Văn bản hợp nhất): Văn bản hợp nhất chỉ là tài liệu biên tập tham khảo, KHÔNG thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Hãy trích dẫn trực tiếp Luật/Nghị định/Thông tư gốc.',
  en: 'VBHN (Consolidated Text) Warning: A consolidated document (Văn bản hợp nhất) is an editorial reference only and does NOT replace operative primary statutes. Cite the underlying operative Law/Decree/Circular directly.',
};

const PROCEDURE_DRIFT_SEVERITY_VI = {
  expired: 'Hết hiệu lực',
  partially_repealed: 'Bãi bỏ một phần',
  amended: 'Đã sửa đổi',
  not_yet_effective: 'Chưa có hiệu lực',
};

// ============================================================================
// Google Docs Add-on Lifecycle & UI Entrypoints
// ============================================================================

/**
 * Runs when the add-on is installed; delegates to onOpen to build the menu.
 *
 * @param {Object} e
 */
function onInstall(e) {
  onOpen(e);
}

/**
 * Builds the Google Docs Add-on menu when a document is opened.
 *
 * @param {Object=} _e
 */
function onOpen(_e) {
  DocumentApp.getUi()
    .createAddonMenu()
    .addItem('Mở trợ lý Pháp luật DOS.AI', 'showDosLawSidebar')
    .addItem('Kiểm tra kết nối API', 'testDosLawConnectionMenu')
    .addToUi();
}

/**
 * Menu wrapper that displays API connectivity status in a Google Docs UI alert dialog.
 */
function testDosLawConnectionMenu() {
  const res = testDosLawConnection();
  DocumentApp.getUi().alert(res.message);
}

/**
 * Opens the bilingual DOS.AI Legal Assistant sidebar inside Google Docs.
 */
function showDosLawSidebar() {
  const html = HtmlService.createHtmlOutputFromFile('Sidebar')
    .setTitle('DOS.AI Pháp luật VN')
    .setWidth(360);
  DocumentApp.getUi().showSidebar(html);
}

/**
 * Manual connectivity check callable from the Add-on menu or Apps Script editor.
 *
 * @return {{ ok: boolean, message: string }}
 */
function testDosLawConnection() {
  const res = callDosLawApi_('POST', '/search', {
    query: 'hóa đơn điện tử',
    limit: 1,
  });
  if (!res.ok) {
    return { ok: false, message: res.message };
  }
  const count = res.data && Array.isArray(res.data.evidence) ? res.data.evidence.length : 0;
  return {
    ok: true,
    message: 'Kết nối https://api.dos.ai/v1/law thành công (nhận ' + count + ' kết quả mẫu).',
  };
}

// ============================================================================
// Google Docs Document Reading & Review Note Helpers
// ============================================================================

/**
 * Reads currently highlighted text in the active Google Doc.
 * Falls back to the paragraph at the cursor if no range is selected.
 *
 * @return {{ ok: boolean, text: string, source: string, truncated: boolean, message?: string }}
 */
function getSelectedDocumentText() {
  const doc = DocumentApp.getActiveDocument();
  if (!doc) {
    return {
      ok: false,
      text: '',
      source: 'none',
      truncated: false,
      message: 'Không tìm thấy tài liệu Google Docs đang mở.',
    };
  }

  const parts = [];
  const selection = doc.getSelection();
  let source = 'selection';

  if (selection) {
    const rangeElements = selection.getRangeElements();
    for (let i = 0; i < rangeElements.length; i += 1) {
      const re = rangeElements[i];
      const el = re.getElement();
      if (!el || typeof el.editAsText !== 'function') {
        continue;
      }
      const txt = el.editAsText().getText();
      if (!txt) {
        continue;
      }
      if (re.isPartial()) {
        const start = re.getStartOffset();
        const end = re.getEndOffsetInclusive();
        parts.push(txt.slice(start, end + 1));
      } else {
        parts.push(txt);
      }
    }
  } else {
    const cursor = doc.getCursor();
    if (cursor && cursor.getElement()) {
      source = 'cursor_paragraph';
      const el = cursor.getElement();
      if (typeof el.editAsText === 'function') {
        const txt = el.editAsText().getText();
        if (txt) {
          parts.push(txt);
        }
      }
    }
  }

  const rawText = parts.join('\n').trim();
  if (!rawText) {
    return {
      ok: false,
      text: '',
      source: 'empty',
      truncated: false,
      message: 'Chưa bôi đen đoạn văn bản nào trong Google Docs (hoặc dán trực tiếp vào ô bên dưới).',
    };
  }

  const truncated = rawText.length > MAX_SCAN_TEXT_LENGTH;
  return {
    ok: true,
    text: truncated ? rawText.slice(0, MAX_SCAN_TEXT_LENGTH) : rawText,
    source: source,
    truncated: truncated,
  };
}

/**
 * Inserts a secret-redacted, disclaimer-bearing plain-text review note into
 * the active Google Doc at the end of the body (or after selection).
 *
 * @param {string} noteText
 * @param {'vi' | 'en'=} lang
 * @return {{ ok: boolean, message: string, insertedText?: string }}
 */
function insertReviewNoteIntoDoc(noteText, lang) {
  const locale = lang === 'en' ? 'en' : 'vi';
  const raw = typeof noteText === 'string' ? noteText.trim() : '';
  if (!raw) {
    return {
      ok: false,
      message: locale === 'en' ? 'Review note cannot be empty.' : 'Nội dung ghi chú rà soát không được để trống.',
    };
  }

  const doc = DocumentApp.getActiveDocument();
  if (!doc) {
    return {
      ok: false,
      message: locale === 'en' ? 'No active Google Document found.' : 'Không tìm thấy tài liệu Google Docs đang mở.',
    };
  }

  const userKey = getConfiguredApiKey_().key;
  let safeText = redactSecrets_(raw, userKey ? [userKey] : []).slice(0, 6000);
  const requiredMarker = locale === 'en' ? 'not legal advice' : 'không phải tư vấn pháp lý';
  if (safeText.toLowerCase().indexOf(requiredMarker) === -1) {
    safeText += '\n' + DOCS_LEGAL_DISCLAIMERS[locale];
  }

  const body = doc.getBody();
  body.appendParagraph('--- DOS.AI Legal Review Note ---');
  body.appendParagraph(safeText);

  return {
    ok: true,
    message:
      locale === 'en'
        ? 'Inserted secret-redacted review note into Google Doc.'
        : 'Đã chèn ghi chú rà soát (đã che bí mật) vào tài liệu Google Docs.',
    insertedText: safeText,
  };
}

// ============================================================================
// API Key Storage (User Properties preferred, Script Properties fallback)
// ============================================================================

/**
 * Saves a per-user DOS_API_KEY in User Properties. Never returns the raw key.
 *
 * @param {string} apiKey
 * @return {{ ok: boolean, message: string, configured: boolean }}
 */
function saveUserApiKey(apiKey) {
  const clean = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!clean) {
    return { ok: false, configured: false, message: 'Vui lòng nhập khóa DOS_API_KEY (dos_sk_...).' };
  }
  if (/[\u0000-\u001F\u007F\s]/.test(clean) || clean.length > 256) {
    return { ok: false, configured: false, message: 'Khóa API chứa ký tự không hợp lệ hoặc quá dài.' };
  }
  PropertiesService.getUserProperties().setProperty('DOS_API_KEY', clean);
  return {
    ok: true,
    configured: true,
    message: 'Đã lưu DOS_API_KEY vào User Properties của bạn.',
  };
}

/**
 * Clears the current user's stored DOS_API_KEY from User Properties.
 *
 * @return {{ ok: boolean, configured: boolean, message: string }}
 */
function clearUserApiKey() {
  PropertiesService.getUserProperties().deleteProperty('DOS_API_KEY');
  const status = getApiKeyStatus();
  return {
    ok: true,
    configured: status.configured,
    message: 'Đã xóa khóa API cá nhân khỏi User Properties.',
  };
}

/**
 * Reports whether an API key is configured without ever returning the raw secret.
 *
 * @return {{ configured: boolean, source: string, masked: string }}
 */
function getApiKeyStatus() {
  const resolved = getConfiguredApiKey_();
  if (!resolved.key) {
    return { configured: false, source: 'none', masked: '' };
  }
  const prefix = resolved.key.indexOf('dos_sk_') === 0 ? 'dos_sk_' : '';
  return {
    configured: true,
    source: resolved.source,
    masked: prefix + '[REDACTED]',
  };
}

// ============================================================================
// Core Contract Review, Citation/VBHN, Playbook, HS/FTA & TTHC Entrypoints
// ============================================================================

/**
 * Extracts statutory citations, VBHN consolidated refs, canonical ELI/AKN URIs,
 * DVCQG procedure codes, and HS codes from contract text, and runs offline Playbook screening.
 *
 * @param {string} inputText
 * @param {{ lang?: 'vi' | 'en', categories?: string[] }=} options
 * @return {Object}
 */
function scanSelectedContract(inputText, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const locale = opts.lang === 'en' ? 'en' : 'vi';
  const raw = typeof inputText === 'string' ? inputText.normalize('NFC') : '';
  if (!raw.trim()) {
    return {
      ok: false,
      message:
        locale === 'en'
          ? 'Please select or paste contract text before scanning.'
          : 'Vui lòng bôi đen hoặc dán nội dung hợp đồng trước khi quét.',
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }
  const truncated = raw.length > MAX_SCAN_TEXT_LENGTH || opts.inputTruncated === true;
  const bounded = raw.length > MAX_SCAN_TEXT_LENGTH ? raw.slice(0, MAX_SCAN_TEXT_LENGTH) : raw;

  const entities = extractContractEntities_(bounded);
  const playbook = evaluateDocsPlaybook(bounded, {
    lang: locale,
    categories: opts.categories,
    inputTruncated: truncated,
  });

  return {
    ok: true,
    lang: locale,
    truncated: truncated,
    entitiesTruncated: entities.entitiesTruncated,
    entities: entities,
    playbook: playbook,
    disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
  };
}

/**
 * Runs offline Corporate Legal Playbook evaluation without network calls.
 * Rejects blank/whitespace-only input fail-closed.
 *
 * @param {string} text
 * @param {{ lang?: 'vi' | 'en', categories?: string[], inputTruncated?: boolean }=} options
 * @return {Object}
 */
function runPlaybookAudit(text, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const locale = opts.lang === 'en' ? 'en' : 'vi';
  if (typeof text !== 'string' || !text.trim()) {
    return {
      ok: false,
      message:
        locale === 'en'
          ? 'Contract text cannot be empty for Playbook review.'
          : 'Nội dung hợp đồng không được để trống khi chạy Playbook.',
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }
  const evaluation = evaluateDocsPlaybook(text, opts);
  evaluation.ok = true;
  return evaluation;
}

/**
 * Verifies a Vietnamese legal citation via POST https://api.dos.ai/v1/law/citations/verify.
 * Explicitly separates operative primary statutes from non-operative VBHN editorial refs.
 *
 * @param {{ claimText: string, citedDocNumber: string, citedArticle?: string, asOfDate?: string, lang?: 'vi' | 'en' }} params
 * @return {Object}
 */
function verifyLegalCitation(params) {
  const p = params && typeof params === 'object' ? params : {};
  const locale = p.lang === 'en' ? 'en' : 'vi';
  const claimText = String(p.claimText || p.claim_text || '').trim();
  const citedDocNumber = String(p.citedDocNumber || p.cited_doc_number || '').trim();
  const citedArticle = String(p.citedArticle || p.cited_article || '').trim();
  const asOfDate = p.asOfDate || p.as_of_date || '';

  if (!claimText || !citedDocNumber) {
    return {
      ok: false,
      message:
        locale === 'en'
          ? 'verifyLegalCitation requires non-empty claimText and citedDocNumber.'
          : 'Cần nhập đầy đủ nội dung trích dẫn (claimText) và số hiệu văn bản (citedDocNumber).',
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }

  const payload = {
    claim_text: claimText.slice(0, 4000),
    cited_doc_number: citedDocNumber.slice(0, 128),
  };
  if (citedArticle) {
    payload.cited_article = citedArticle.slice(0, 128);
  }
  if (asOfDate) {
    if (!isValidIsoDate_(asOfDate)) {
      return {
        ok: false,
        message: 'Ngày as_of_date không hợp lệ (cần định dạng YYYY-MM-DD).',
        disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
      };
    }
    payload.as_of_date = asOfDate;
  }

  const apiResult = callDosLawApi_('POST', '/citations/verify', payload);
  if (!apiResult.ok) {
    return {
      ok: false,
      message: apiResult.message,
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }

  const data = apiResult.data || {};
  const evidence =
    data.evidence_pack && Array.isArray(data.evidence_pack.evidence)
      ? data.evidence_pack.evidence
      : [];
  const partitioned = partitionOperativeAndVbhn_(evidence);
  const isVbhn = isConsolidatedVbhn_(citedDocNumber);
  const packWarnings =
    data.evidence_pack && Array.isArray(data.evidence_pack.warnings)
      ? data.evidence_pack.warnings
      : [];
  const topWarnings = Array.isArray(data.warnings) ? data.warnings : [];
  const warnings = packWarnings.concat(topWarnings);
  const articleUnresolved = p.articleUnresolved === true;
  const classification = classifyCitationResult_(data, isVbhn, articleUnresolved);

  return {
    ok: true,
    verdict: String(data.verdict || 'not_found'),
    citation_exists: data.citation_exists === true,
    effective_on_date: data.effective_on_date !== undefined ? data.effective_on_date : null,
    article_unresolved: articleUnresolved,
    classification: classification,
    is_vbhn: isVbhn,
    vbhn_warning: isVbhn ? VBHN_WARNING_TEXT[locale] : '',
    operative_evidence: partitioned.operative,
    vbhn_evidence: partitioned.consolidatedVbhn,
    warnings: warnings,
    raw: data,
    disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
  };
}

/**
 * Fail-closed citation classifier mirroring `examples/word-addin/src/core.mjs`.
 *
 * @param {Object} payload
 * @param {boolean} isVbhn
 * @param {boolean=} articleUnresolved
 * @return {{ severity: 'ok' | 'warn' | 'danger', label: string }}
 */
function classifyCitationResult_(payload, isVbhn, articleUnresolved) {
  if (!payload || typeof payload !== 'object') {
    return { severity: 'danger', label: 'INVALID' };
  }
  const verdict = typeof payload.verdict === 'string' ? payload.verdict.trim().toLowerCase() : '';
  const confidence =
    payload.evidence_pack && typeof payload.evidence_pack.confidence === 'string'
      ? payload.evidence_pack.confidence.trim().toLowerCase()
      : '';

  if (payload.citation_exists !== true) {
    return { severity: 'danger', label: 'NOT FOUND' };
  }
  if (payload.effective_on_date === false) {
    return {
      severity: 'danger',
      label: verdict === 'expired' ? 'EXPIRED' : 'NOT EFFECTIVE ON DATE',
    };
  }
  if (confidence === 'insufficient_evidence') {
    return { severity: 'danger', label: 'INSUFFICIENT EVIDENCE' };
  }
  if (verdict === 'supported' && payload.effective_on_date === true) {
    if (isVbhn === true) {
      return { severity: 'warn', label: 'VBHN REFERENCE ONLY' };
    }
    if (articleUnresolved === true) {
      return { severity: 'warn', label: 'ARTICLE UNRESOLVED' };
    }
    return { severity: 'ok', label: 'VERIFIED' };
  }
  if (verdict === 'supported' && payload.effective_on_date === null) {
    return { severity: 'warn', label: 'UNVERIFIED DATE' };
  }
  if (verdict === 'partially_supported') {
    return { severity: 'warn', label: 'PARTIALLY SUPPORTED' };
  }
  return {
    severity: 'danger',
    label: (verdict || 'UNVERIFIED').toUpperCase(),
  };
}

function formatVietnamTodayIsoDate_() {
  if (typeof Utilities !== 'undefined' && typeof Utilities.formatDate === 'function') {
    return Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  }
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
}

/**
 * Checks point-in-time effectiveness of a canonical ELI/AKN URI via
 * POST https://api.dos.ai/v1/law/effectiveness (`doc_uri_or_node_uri`, `as_of_date`).
 *
 * @param {string} canonicalUri
 * @param {string=} asOfDate
 * @param {'vi' | 'en'=} lang
 * @return {Object}
 */
function checkEffectiveness(canonicalUri, asOfDate, lang) {
  const locale = lang === 'en' ? 'en' : 'vi';
  const cleanUri = String(canonicalUri || '').trim().toLowerCase();
  if (!isValidCanonicalUri_(cleanUri)) {
    return {
      ok: false,
      message:
        locale === 'en'
          ? 'Invalid canonical URI (expected vn/{doc_type}/{year}/{slug}).'
          : 'Canonical URI không hợp lệ (ví dụ hợp lệ: vn/nd/2020/123-nd-cp).',
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }

  const resolvedDate =
    asOfDate !== undefined && asOfDate !== null && String(asOfDate).trim() !== ''
      ? String(asOfDate).trim()
      : formatVietnamTodayIsoDate_();
  if (!isValidIsoDate_(resolvedDate)) {
    return {
      ok: false,
      message: 'Ngày as_of_date không hợp lệ (cần định dạng YYYY-MM-DD).',
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }

  const payload = {
    doc_uri_or_node_uri: cleanUri,
    as_of_date: resolvedDate,
  };

  const apiResult = callDosLawApi_('POST', '/effectiveness', payload);
  if (!apiResult.ok) {
    return {
      ok: false,
      message: apiResult.message,
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }

  const data = apiResult.data || {};
  const effStatus = String(data.effectiveness_status || 'unknown');
  const isVbhn = isConsolidatedVbhn_(cleanUri) || isConsolidatedVbhn_(data.doc_number || '');
  return {
    ok: true,
    uri: cleanUri,
    as_of_date: resolvedDate,
    effectiveness_status: effStatus,
    status: effStatus,
    is_vbhn: isVbhn,
    vbhn_warning: isVbhn ? VBHN_WARNING_TEXT[locale] : '',
    data: data,
    disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
  };
}

/**
 * Looks up HS/FTA tariffs (search, detail, or deterministic landed-cost calculation)
 * via https://api.dos.ai/v1/law/hs-codes*.
 *
 * @param {{
 *   mode?: 'search' | 'detail' | 'calculate',
 *   query?: string,
 *   hsCode?: string,
 *   chapter?: string,
 *   regime?: string,
 *   asOfDate?: string,
 *   cifValue?: number,
 *   currency?: string,
 *   exchangeRateVnd?: number,
 *   limit?: number,
 *   lang?: 'vi' | 'en'
 * }} params
 * @return {Object}
 */
function lookupHsTariff(params) {
  const p = params && typeof params === 'object' ? params : {};
  const locale = p.lang === 'en' ? 'en' : 'vi';
  const mode = p.mode || (p.cifValue !== undefined && p.cifValue !== '' ? 'calculate' : p.hsCode ? 'detail' : 'search');

  const cleanRegime = p.regime ? String(p.regime).trim().toUpperCase() : '';
  if (cleanRegime && HS_TARIFF_REGIMES.indexOf(cleanRegime) === -1) {
    return {
      ok: false,
      message: 'Biểu thuế regime không hợp lệ: "' + cleanRegime + '".',
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }

  const asOfDate = p.asOfDate ? String(p.asOfDate).trim() : '';
  if (asOfDate && !isValidIsoDate_(asOfDate)) {
    return {
      ok: false,
      message: 'Ngày as_of không hợp lệ (cần định dạng YYYY-MM-DD).',
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }

  if (mode === 'search') {
    const query = String(p.query || '').trim();
    const chapter = String(p.chapter || '').trim();
    if (!query && !chapter) {
      return {
        ok: false,
        message: 'Vui lòng nhập từ khóa hàng hóa hoặc mã Chương HS (2 chữ số).',
        disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
      };
    }
    if (chapter && !HS_CHAPTER_RE.test(chapter)) {
      return {
        ok: false,
        message: 'Mã chương HS phải gồm đúng 2 chữ số (vd: "09").',
        disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
      };
    }
    const queryParams = {
      limit: Math.min(Math.max(Number.parseInt(String(p.limit || 10), 10) || 10, 1), 50),
    };
    if (query) queryParams.q = query.slice(0, 200);
    if (chapter) queryParams.chapter = chapter;
    if (cleanRegime) queryParams.regime = cleanRegime;
    if (asOfDate) queryParams.as_of = asOfDate;

    const res = callDosLawApi_('GET', '/hs-codes', null, queryParams);
    if (!res.ok) {
      return { ok: false, message: res.message, disclaimer: DOCS_LEGAL_DISCLAIMERS[locale] };
    }
    const items = res.data && Array.isArray(res.data.items) ? res.data.items : null;
    if (!items) {
      return {
        ok: false,
        message: 'Lỗi phản hồi API: /hs-codes thiếu mảng items.',
        disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
      };
    }
    return {
      ok: true,
      mode: 'search',
      items: items,
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }

  const hsCheck = normalizeHsCodeInput_(p.hsCode);
  if (!hsCheck.ok) {
    return { ok: false, message: hsCheck.message, disclaimer: DOCS_LEGAL_DISCLAIMERS[locale] };
  }

  if (mode === 'detail') {
    const queryParams = {};
    if (cleanRegime) queryParams.regime = cleanRegime;
    if (asOfDate) queryParams.as_of = asOfDate;
    const res = callDosLawApi_(
      'GET',
      '/hs-codes/' + encodeURIComponent(hsCheck.value),
      null,
      Object.keys(queryParams).length > 0 ? queryParams : null
    );
    if (!res.ok) {
      return { ok: false, message: res.message, disclaimer: DOCS_LEGAL_DISCLAIMERS[locale] };
    }
    const detail = res.data || {};
    if (typeof detail.code !== 'string' || !detail.code.trim() || !Array.isArray(detail.rates)) {
      return {
        ok: false,
        message: 'Lỗi phản hồi API: /hs-codes/{code} thiếu trường code hoặc mảng rates.',
        disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
      };
    }
    return {
      ok: true,
      mode: 'detail',
      detail: detail,
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }

  // mode === 'calculate'
  const cifValue = Number(p.cifValue);
  if (!Number.isFinite(cifValue) || cifValue <= 0 || cifValue > 1e15) {
    return {
      ok: false,
      message: 'Trị giá CIF phải là số dương hữu hạn (> 0 và <= 1e15).',
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }
  const currency = String(p.currency || 'VND').trim().toUpperCase();
  if (HS_TARIFF_CURRENCIES.indexOf(currency) === -1) {
    return {
      ok: false,
      message: 'Tiền tệ currency chỉ chấp nhận "VND" hoặc "USD".',
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }
  const payload = {
    hs_code: hsCheck.value,
    cif_value: cifValue,
    currency: currency,
    regime: cleanRegime || 'MFN',
  };
  if (currency === 'USD') {
    const rate = Number(p.exchangeRateVnd);
    if (!Number.isFinite(rate) || rate <= 0 || rate > 1e9) {
      return {
        ok: false,
        message: 'Khi currency="USD", bắt buộc nhập exchangeRateVnd > 0 (vd: 25500).',
        disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
      };
    }
    payload.exchange_rate_vnd = rate;
  }
  if (asOfDate) {
    payload.as_of = asOfDate;
  }

  const res = callDosLawApi_('POST', '/hs-codes/calculate', payload);
  if (!res.ok) {
    return { ok: false, message: res.message, disclaimer: DOCS_LEGAL_DISCLAIMERS[locale] };
  }

  const calc = res.data || {};
  const requiredFields = [
    'cif_value_vnd',
    'import_duty_vnd',
    'sct_vnd',
    'vat_vnd',
    'total_tax_vnd',
    'landed_cost_vnd',
  ];
  for (let i = 0; i < requiredFields.length; i += 1) {
    const field = requiredFields[i];
    if (typeof calc[field] !== 'number' || !Number.isFinite(calc[field])) {
      return {
        ok: false,
        message: 'Lỗi phản hồi API: Thiếu hoặc sai trường số tiền bắt buộc (' + field + ') từ /hs-codes/calculate.',
        disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
      };
    }
  }

  return {
    ok: true,
    mode: 'calculate',
    calculation: calc,
    disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
  };
}

/**
 * Looks up Vietnamese administrative procedures (TTHC) on the National Public Service Portal
 * (DVCQG) via GET /v1/law/procedures and GET /v1/law/procedures/{codeOrSlug}.
 * Enforces fail-closed legal-basis drift reporting and strict `https://dichvucong.gov.vn/` URL allowlist.
 *
 * @param {{
 *   mode?: 'search' | 'detail',
 *   query?: string,
 *   codeOrSlug?: string,
 *   level?: string,
 *   asOfDate?: string,
 *   fullProcess?: boolean,
 *   limit?: number,
 *   lang?: 'vi' | 'en'
 * }} params
 * @return {Object}
 */
function lookupTthcProcedures(params) {
  const p = params && typeof params === 'object' ? params : {};
  const locale = p.lang === 'en' ? 'en' : 'vi';
  const mode = p.mode || (p.codeOrSlug ? 'detail' : 'search');

  if (mode === 'detail') {
    const codeCheck = normalizeProcedureCodeOrSlug_(p.codeOrSlug);
    if (!codeCheck.ok) {
      return { ok: false, message: codeCheck.message, disclaimer: DOCS_LEGAL_DISCLAIMERS[locale] };
    }
    const queryParams = {};
    if (p.asOfDate) {
      const cleanDate = String(p.asOfDate).trim();
      if (!isValidIsoDate_(cleanDate)) {
        return {
          ok: false,
          message: 'Ngày as_of_date không hợp lệ (cần định dạng YYYY-MM-DD).',
          disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
        };
      }
      queryParams.as_of_date = cleanDate;
    }

    const res = callDosLawApi_(
      'GET',
      '/procedures/' + encodeURIComponent(codeCheck.value),
      null,
      Object.keys(queryParams).length > 0 ? queryParams : null
    );
    if (!res.ok) {
      return { ok: false, message: res.message, disclaimer: DOCS_LEGAL_DISCLAIMERS[locale] };
    }

    const d = res.data || {};
    if (typeof d.procedure_code !== 'string' || !d.procedure_code.trim()) {
      return {
        ok: false,
        message: 'Lỗi phản hồi API: /procedures/{codeOrSlug} thiếu procedure_code.',
        disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
      };
    }

    const safeUrl = sanitizeDvcqgUrl_(typeof d.source_url === 'string' ? d.source_url : '');
    const legalBases = Array.isArray(d.legal_bases) ? d.legal_bases : [];
    const driftedBases = legalBases
      .filter(function (lb) {
        return lb && lb.drift_alert === true;
      })
      .map(function (lb) {
        return {
          doc_number: String(lb.doc_number || lb.raw_code || ''),
          doc_uri: String(lb.doc_uri || ''),
          drift_severity: String(lb.drift_severity || 'unknown'),
          drift_severity_vi: PROCEDURE_DRIFT_SEVERITY_VI[lb.drift_severity] || 'Cần rà soát',
          drift_message: String(lb.drift_message || ''),
        };
      });

    return {
      ok: true,
      mode: 'detail',
      procedure: {
        procedure_code: d.procedure_code,
        slug: String(d.slug || ''),
        name: String(d.name || ''),
        promulgating_agency_name: String(d.promulgating_agency_name || d.promulgating_agency_code || ''),
        is_full_process: Boolean(d.is_full_process),
        has_drift_alert: Boolean(d.has_drift_alert) || driftedBases.length > 0,
        drifted_bases: driftedBases,
        legal_bases: legalBases,
        execution_methods: Array.isArray(d.execution_methods) ? d.execution_methods : [],
        execution_cases: Array.isArray(d.execution_cases) ? d.execution_cases : [],
        source_url: safeUrl,
      },
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }

  // mode === 'search'
  const query = String(p.query || '').trim();
  const level = String(p.level || '').trim().toLowerCase();
  if (!query && !level && typeof p.fullProcess !== 'boolean') {
    return {
      ok: false,
      message: 'Vui lòng nhập từ khóa TTHC hoặc chọn cấp thực hiện (ministry/province/ward).',
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }
  if (query.length > 200 || /[\u0000-\u001F\u007F]/.test(query)) {
    return {
      ok: false,
      message: 'Từ khóa TTHC tối đa 200 ký tự và không chứa ký tự điều khiển.',
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }
  if (level && PROCEDURE_LEVELS.indexOf(level) === -1) {
    return {
      ok: false,
      message: 'Cấp thực hiện level chỉ chấp nhận "ministry", "province" hoặc "ward".',
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }

  const queryParams = {
    page: 1,
    page_size: Math.min(Math.max(Number.parseInt(String(p.limit || 10), 10) || 10, 1), 50),
  };
  if (query) queryParams.q = query;
  if (level) queryParams.level = level;
  if (typeof p.fullProcess === 'boolean') {
    queryParams.full_process = p.fullProcess ? 'true' : 'false';
  }

  const res = callDosLawApi_('GET', '/procedures', null, queryParams);
  if (!res.ok) {
    return { ok: false, message: res.message, disclaimer: DOCS_LEGAL_DISCLAIMERS[locale] };
  }
  const items = res.data && Array.isArray(res.data.items) ? res.data.items : null;
  if (!items) {
    return {
      ok: false,
      message: 'Lỗi phản hồi API: /procedures thiếu mảng items.',
      disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
    };
  }

  const sanitizedItems = items.map(function (it) {
    const item = it && typeof it === 'object' ? it : {};
    return {
      procedure_code: String(item.procedure_code || item.slug || ''),
      slug: String(item.slug || ''),
      name: String(item.name || ''),
      promulgating_agency_name: String(item.promulgating_agency_name || item.promulgating_agency_code || ''),
      is_full_process: Boolean(item.is_full_process),
      has_drift_alert: Boolean(item.has_drift_alert),
      source_url: sanitizeDvcqgUrl_(typeof item.source_url === 'string' ? item.source_url : ''),
    };
  });

  return {
    ok: true,
    mode: 'search',
    items: sanitizedItems,
    disclaimer: DOCS_LEGAL_DISCLAIMERS[locale],
  };
}

// ============================================================================
// Internal Security, Validation, Parsing & HTTP Helpers
// ============================================================================

function getConfiguredApiKey_() {
  const userKey = PropertiesService.getUserProperties().getProperty('DOS_API_KEY');
  if (userKey && String(userKey).trim()) {
    return { key: String(userKey).trim(), source: 'user' };
  }
  const scriptKey = PropertiesService.getScriptProperties().getProperty('DOS_API_KEY');
  if (scriptKey && String(scriptKey).trim()) {
    return { key: String(scriptKey).trim(), source: 'script' };
  }
  return { key: '', source: 'none' };
}

/**
 * Enforces strict SSRF allowlist: HTTPS-only, `api.dos.ai` host, `/v1/law/` path prefix,
 * no userinfo, default port 443 only, no path traversal `..`, no control/whitespace chars.
 *
 * @param {string} url
 * @return {string}
 */
function assertAllowedApiUrl_(url) {
  if (
    typeof url !== 'string' ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    /[\u0000-\u001F\u007F\s]/.test(url)
  ) {
    throw new Error('Blocked disallowed API URL.');
  }
  const match = url.match(/^https:\/\/([^/?#\\]+)(\/[^?#\\]*)(\?[^#\\]*)?$/i);
  if (!match) {
    throw new Error('API URL must be strict HTTPS with no fragment or backslash.');
  }
  const authority = match[1];
  const path = match[2] || '';
  if (authority.indexOf('@') !== -1) {
    throw new Error('API URL must not contain userinfo.');
  }
  let host = authority;
  const colonIdx = authority.indexOf(':');
  if (colonIdx !== -1) {
    if (authority.slice(colonIdx + 1) !== '443') {
      throw new Error('API URL must use default HTTPS port 443.');
    }
    host = authority.slice(0, colonIdx);
  }
  if (host.toLowerCase() !== 'api.dos.ai') {
    throw new Error('Blocked API host outside https://api.dos.ai.');
  }
  if (path.indexOf('/v1/law/') !== 0 || path.indexOf('..') !== -1 || /%2e%2e/i.test(path)) {
    throw new Error('API path must stay strictly under /v1/law/ with no traversal.');
  }
  return url;
}

/**
 * Strictly allows official DVCQG portal URLs under `https://dichvucong.gov.vn/`.
 *
 * @param {string} url
 * @return {string}
 */
function sanitizeDvcqgUrl_(url) {
  if (
    typeof url !== 'string' ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    /[\u0000-\u001F\u007F\s]/.test(url)
  ) {
    return '';
  }
  const match = url.match(/^https:\/\/([^/?#\\]+)((?:\/[^?#\\]*)?(?:\?[^#\\]*)?(?:#[^\\]*)?)$/i);
  if (!match) {
    return '';
  }
  const authority = match[1];
  const rest = match[2] || '/';
  if (authority.indexOf('@') !== -1) {
    return '';
  }
  let hostPart = authority;
  const colonIdx = authority.indexOf(':');
  if (colonIdx !== -1) {
    if (authority.slice(colonIdx + 1) !== '443') {
      return '';
    }
    hostPart = authority.slice(0, colonIdx);
  }
  if (hostPart.toLowerCase() !== 'dichvucong.gov.vn') {
    return '';
  }
  const normalizedRest = rest.charAt(0) === '/' ? rest : '/' + rest;
  return 'https://dichvucong.gov.vn' + normalizedRest;
}

/**
 * Strictly allows official Vietnamese government HTTPS URLs (`*.gov.vn`, `vbpl.vn`, `quochoi.vn`).
 *
 * @param {string} url
 * @return {string}
 */
function sanitizeOfficialGovUrl_(url) {
  if (
    typeof url !== 'string' ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    /[\u0000-\u001F\u007F\s]/.test(url)
  ) {
    return '';
  }
  const match = url.match(/^https:\/\/([^/?#\\]+)((?:\/[^?#\\]*)?(?:\?[^#\\]*)?(?:#[^\\]*)?)$/i);
  if (!match) {
    return '';
  }
  const authority = match[1];
  const rest = match[2] || '/';
  if (authority.indexOf('@') !== -1) {
    return '';
  }
  let hostPart = authority;
  const colonIdx = authority.indexOf(':');
  if (colonIdx !== -1) {
    if (authority.slice(colonIdx + 1) !== '443') {
      return '';
    }
    hostPart = authority.slice(0, colonIdx);
  }
  const host = hostPart.toLowerCase();
  if (
    !host ||
    host.length > 253 ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)
  ) {
    return '';
  }
  const isGovVn = host.length > 7 && host.slice(-7) === '.gov.vn';
  const isAllowedApex =
    host === 'vbpl.vn' ||
    host === 'quochoi.vn' ||
    (host.length > 8 && host.slice(-8) === '.vbpl.vn') ||
    (host.length > 11 && host.slice(-11) === '.quochoi.vn');
  if (!isGovVn && !isAllowedApex) {
    return '';
  }
  return 'https://' + host + rest;
}

/**
 * Redacts API keys, Bearer tokens, webhook secrets, and custom secrets from strings.
 *
 * @param {string} text
 * @param {string[]=} extraSecrets
 * @return {string}
 */
function redactSecrets_(text, extraSecrets) {
  let out = String(text || '');
  if (Array.isArray(extraSecrets)) {
    for (let i = 0; i < extraSecrets.length; i += 1) {
      const s = extraSecrets[i];
      if (typeof s === 'string' && s.length >= 6) {
        out = out.split(s).join('[REDACTED]');
      }
    }
  }
  return out
    .replace(/Bearer\s+[^\s"',;]+/gi, 'Bearer [REDACTED]')
    .replace(/x-api-key\s*[:=]\s*[^\s"',;]+/gi, 'x-api-key: [REDACTED]')
    .replace(/dos_sk_[A-Za-z0-9_.-]{6,}/g, 'dos_sk_[REDACTED]')
    .replace(/whsec_[A-Za-z0-9_.-]{6,}/g, 'whsec_[REDACTED]');
}

function isValidIsoDate_(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const parts = value.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isValidCanonicalUri_(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed.length > 240 || trimmed.indexOf('..') !== -1 || /[\u0000-\u001F\u007F\s]/.test(trimmed)) {
    return false;
  }
  return CANONICAL_URI_RE.test(trimmed);
}

function isConsolidatedVbhn_(value) {
  if (typeof value !== 'string' || !value.trim()) {
    return false;
  }
  return /(?:^|\/|\s)(?:vbhn|văn\s+bản\s+hợp\s+nhất)(?:[-/\s]|$)/i.test(value);
}

function partitionOperativeAndVbhn_(evidenceItems) {
  const operative = [];
  const consolidatedVbhn = [];
  const list = Array.isArray(evidenceItems) ? evidenceItems : [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i] || {};
    const docNum = String(item.doc_number || item.canonical_uri || item.uri || '');
    const docType = String(item.doc_type || '').toLowerCase();
    if (docType === 'vbhn' || isConsolidatedVbhn_(docNum)) {
      consolidatedVbhn.push(item);
    } else {
      operative.push(item);
    }
  }
  return { operative: operative, consolidatedVbhn: consolidatedVbhn };
}

function normalizeHsCodeInput_(rawCode) {
  const text = rawCode === null || rawCode === undefined ? '' : String(rawCode).trim();
  if (!text) {
    return { ok: false, message: 'Thiếu mã HS (nhập mã 2, 4, 6 hoặc 8 chữ số, vd: 0901.21.10).' };
  }
  if (!HS_CODE_GROUPED_RE.test(text)) {
    return { ok: false, message: 'Mã HS không hợp lệ: "' + text + '". Chỉ chấp nhận 2, 4, 6 hoặc 8 chữ số.' };
  }
  const digits = text.replace(/[.\s]/g, '');
  if (!HS_CODE_DIGITS_RE.test(digits)) {
    return { ok: false, message: 'Mã HS không hợp lệ sau khi chuẩn hóa: "' + text + '".' };
  }
  return { ok: true, value: digits };
}

function normalizeProcedureCodeOrSlug_(rawCodeOrSlug) {
  const cleaned = rawCodeOrSlug === null || rawCodeOrSlug === undefined ? '' : String(rawCodeOrSlug).trim();
  if (!cleaned) {
    return { ok: false, message: 'Thiếu mã TTHC DVCQG (vd: "1.000123") hoặc slug hợp lệ.' };
  }
  if (/[\u0000-\u001F\u007F\s]/.test(cleaned) || !PROCEDURE_CODE_OR_SLUG_RE.test(cleaned)) {
    return {
      ok: false,
      message: 'Mã TTHC không hợp lệ: Chỉ chấp nhận 1..200 ký tự ASCII [A-Za-z0-9._-] và không chứa "..".',
    };
  }
  return { ok: true, value: cleaned };
}

function isSentenceDelimiter_(text, idx) {
  const ch = text[idx];
  if (ch === '\n' || ch === ';' || ch === '!' || ch === '?') {
    return true;
  }
  if (ch === '.') {
    const prevIsDigit = idx > 0 && /\d/.test(text[idx - 1]);
    const nextIsDigit = idx + 1 < text.length && /\d/.test(text[idx + 1]);
    return !(prevIsDigit && nextIsDigit);
  }
  return false;
}

function extractEnclosingClause_(text, startIdx, endIdx, maxLen) {
  const limit = maxLen || 4000;
  let left = startIdx;
  while (left > 0 && !isSentenceDelimiter_(text, left - 1)) {
    left -= 1;
  }
  let right = endIdx;
  while (right < text.length && !isSentenceDelimiter_(text, right)) {
    right += 1;
  }
  if (right < text.length && /[.;!?]/.test(text[right])) {
    right += 1;
  }
  const clause = text.slice(left, right).trim().replace(/\s+/g, ' ');
  return clause.length <= limit ? clause : clause.slice(0, limit).trim();
}

/**
 * Extracts statutory citations, VBHN refs, canonical URIs, DVCQG procedure codes,
 * and HS codes from Vietnamese contract text with enclosing-clause claimText,
 * trailing-article & article-list resolution, and entitiesTruncated guard.
 *
 * @param {string} text
 * @return {{ citations: Object[], canonicalUris: string[], procedureCodes: string[], hsCodes: string[], entitiesTruncated: boolean }}
 */
function extractContractEntities_(text) {
  const src = String(text || '').normalize('NFC');
  const citations = [];
  const seenCitations = {};
  let entitiesTruncated = false;

  const docNumRe =
    /(?<!\d)(\d{1,5}\/\d{4}\/(?:QH\d{1,2}|N[ĐD]-CP|TT-[A-ZĐ0-9-]{2,24}|TTLT-[A-ZĐ0-9-]{2,40}|Q[ĐD]-[A-ZĐ0-9-]{2,24}|NQ-[A-ZĐ0-9-]{2,24}|PL-[A-ZĐ0-9-]{2,24}|CT-[A-ZĐ0-9-]{2,24}|VBHN-[A-ZĐ0-9-]{2,24}|UBTVQH\d{1,2}|L-CTN)|\d{1,5}\/(?:VBHN|Q[ĐD]|CT|NQ)-[A-ZĐ0-9-]{2,24})(?![A-Za-z0-9ĐđÀ-ỹ-])/gi;
  const instrumentTokenRe =
    /(?:Bộ\s+luật|Luật|Nghị\s+định|Nghị\s+quyết|Thông\s+tư(?:\s+liên\s+tịch)?|Quyết\s+định|Pháp\s+lệnh|Chỉ\s+thị|Văn\s+bản\s+hợp\s+nhất)(?=\s|$)/gi;
  const leadingArticleRe =
    /((?:(?:Điểm\s+[a-zđ]\s+)?(?:Khoản\s+\d+[a-z]?\s+)?Điều\s+\d+[a-z]?)(?:\s*(?:,|và|hoặc|đến|-|–)\s*(?:(?:Điểm\s+[a-zđ]\s+)?(?:Khoản\s+\d+[a-z]?\s+)?(?:Điều\s+)?\d+[a-z]?))*)\s*(?:,|của)?\s*$/i;
  const danglingSubclauseRe =
    /(?:Điểm\s+[a-zđ]|Khoản\s+\d+[a-z]?)(?:\s*(?:,|và|hoặc|đến|-|–)\s*(?:Điểm|Khoản|[a-zđ\d]+))*\s*(?:,|và|hoặc)?\s*$/i;
  const trailingSingleArticleRe =
    /^\s*(?:,|tại|\()?\s*((?:Điểm\s+[a-zđ]\s+)?(?:Khoản\s+\d+[a-z]?\s+)?Điều\s+\d+[a-z]?)(?=\s*(?:[).,;:\n!?]|quy\s+định|nêu|về|và|hoặc|đến|-|–|$))/i;
  const trailingContinuationRe =
    /^\s*(?:,|;|và|hoặc|đến|-|–)\s*(?:Điểm|Khoản|Điều|\d)/i;
  const adjacentUnresolvedHintRe =
    /^\s*(?:,|tại|\()?\s*(?:Điểm\s+[a-zđ]|Khoản\s+\d|Điều\s+\d)/i;
  const multiArticleRe = /(?:,|và|hoặc|đến|-|–)\s*(?:Điểm|Khoản|Điều|\d)/i;

  let m;
  let prevDocEnd = 0;
  while ((m = docNumRe.exec(src)) !== null) {
    const citedDocNumber = m[1];
    const docStart = m.index;
    const docEnd = m.index + m[0].length;
    const windowStart = Math.max(prevDocEnd, docStart - 160);
    const beforeDoc = src.slice(windowStart, docStart);
    const afterDoc = src.slice(docEnd, Math.min(src.length, docEnd + 80));
    prevDocEnd = docEnd;

    let citedArticle = '';
    let articleUnresolved = false;
    let rawStart = docStart;
    let rawEnd = docEnd;

    // Find all instrument keywords in beforeDoc (bounded by previous docEnd)
    const instrMatches = [];
    instrumentTokenRe.lastIndex = 0;
    let im;
    while ((im = instrumentTokenRe.exec(beforeDoc)) !== null) {
      instrMatches.push({ index: im.index, text: im[0] });
    }

    let prefixBeforeInstrument = beforeDoc;
    if (instrMatches.length > 0) {
      const lastInstr = instrMatches[instrMatches.length - 1];
      const betweenInstrAndDoc = beforeDoc.slice(lastInstr.index);
      const segmentBeforeLastInstr = beforeDoc.slice(0, lastInstr.index);
      // Parenthesized same-instrument pattern e.g. "Điều 10 Luật Doanh nghiệp (Luật số 59/2020/QH14)"
      const isParenthesizedSameInstr =
        instrMatches.length === 2 &&
        /\(\s*$/.test(segmentBeforeLastInstr) &&
        !/(?:,|;|(?:\s|^)(?:và|hoặc))\s*$/i.test(beforeDoc.slice(0, instrMatches[0].index));

      if (isParenthesizedSameInstr) {
        rawStart = docStart - (beforeDoc.length - instrMatches[0].index);
        prefixBeforeInstrument = beforeDoc.slice(0, instrMatches[0].index);
      } else if (!/[.;:\n)]/.test(betweenInstrAndDoc)) {
        // Allow a single opening "(" before docNumber e.g. "Điều 10 Luật Doanh nghiệp (59/2020/QH14)"
        rawStart = docStart - betweenInstrAndDoc.length;
        const localSegment =
          instrMatches.length > 1
            ? segmentBeforeLastInstr.slice(
                instrMatches[instrMatches.length - 2].index +
                  instrMatches[instrMatches.length - 2].text.length
              )
            : segmentBeforeLastInstr;
        const crossedListBoundary = /(?:,|;|(?:\s|^)(?:và|hoặc))\s*$/i.test(localSegment);
        prefixBeforeInstrument = crossedListBoundary ? '' : localSegment;
      } else {
        prefixBeforeInstrument = '';
      }
    } else if (/(?:,|;|(?:\s|^)(?:và|hoặc))\s*$/i.test(beforeDoc)) {
      prefixBeforeInstrument = '';
    }

    const leadArtMatch = prefixBeforeInstrument ? prefixBeforeInstrument.match(leadingArticleRe) : null;
    if (leadArtMatch) {
      const artText = leadArtMatch[1].trim();
      const beforeLeadArt = prefixBeforeInstrument.slice(
        0,
        prefixBeforeInstrument.length - leadArtMatch[0].length
      );
      rawStart -= leadArtMatch[0].length;
      if (multiArticleRe.test(artText) || danglingSubclauseRe.test(beforeLeadArt)) {
        articleUnresolved = true;
        citedArticle = '';
      } else {
        citedArticle = artText;
      }
    } else {
      const trailArtMatch = afterDoc.match(trailingSingleArticleRe);
      if (trailArtMatch) {
        const afterMatch = afterDoc.slice(trailArtMatch[0].length);
        rawEnd = docEnd + trailArtMatch[0].length;
        if (trailingContinuationRe.test(afterMatch)) {
          articleUnresolved = true;
          citedArticle = '';
        } else {
          citedArticle = trailArtMatch[1].trim();
        }
      } else if (adjacentUnresolvedHintRe.test(afterDoc)) {
        articleUnresolved = true;
      } else if (
        prefixBeforeInstrument &&
        /(?:Điều\s+\d+|Khoản\s+\d+|Điểm\s+[a-zđ])(?![^.;:\n]*?(?:Hợp\s+đồng|Phụ\s+lục|Điều\s+lệ|Thỏa\s+thuận)\s+này)/i.test(
          prefixBeforeInstrument
        )
      ) {
        articleUnresolved = true;
      }
    }

    const claimText = extractEnclosingClause_(src, rawStart, rawEnd, 4000);
    const rawSpan = src.slice(rawStart, rawEnd).trim();
    const key = (citedArticle + '|' + citedDocNumber + '|' + claimText).toLowerCase();
    if (!seenCitations[key]) {
      if (citations.length >= MAX_EXTRACTED_ITEMS) {
        entitiesTruncated = true;
        continue;
      }
      seenCitations[key] = true;
      citations.push({
        raw: rawSpan,
        claimText: claimText,
        citedDocNumber: citedDocNumber,
        citedArticle: citedArticle,
        articleUnresolved: articleUnresolved,
        isVbhn: isConsolidatedVbhn_(citedDocNumber),
      });
    }
  }

  const canonicalUris = [];
  const seenUris = {};
  const uriRe = /\b(vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*)\b/gi;
  while ((m = uriRe.exec(src)) !== null) {
    const u = m[1].toLowerCase();
    if (!seenUris[u] && isValidCanonicalUri_(u)) {
      if (canonicalUris.length >= MAX_EXTRACTED_ITEMS) {
        entitiesTruncated = true;
        continue;
      }
      seenUris[u] = true;
      canonicalUris.push(u);
    }
  }

  const procedureCodes = [];
  const seenProcs = {};
  const procRe = /\b([1-9]\.\d{6}(?:\.[A-Z0-9]{1,8})*)\b/g;
  while ((m = procRe.exec(src)) !== null) {
    if (!seenProcs[m[1]]) {
      if (procedureCodes.length >= MAX_EXTRACTED_ITEMS) {
        entitiesTruncated = true;
        continue;
      }
      seenProcs[m[1]] = true;
      procedureCodes.push(m[1]);
    }
  }

  const hsCodes = [];
  const seenHs = {};
  const hsRe = /(?:HS\s*(?:code)?\s*[:#-]?\s*|\b)(\d{4}\.\d{2}(?:\.\d{2})?)\b/gi;
  while ((m = hsRe.exec(src)) !== null) {
    const norm = normalizeHsCodeInput_(m[1]);
    if (norm.ok && !seenHs[norm.value]) {
      if (hsCodes.length >= MAX_EXTRACTED_ITEMS) {
        entitiesTruncated = true;
        continue;
      }
      seenHs[norm.value] = true;
      hsCodes.push(norm.value);
    }
  }

  return {
    citations: citations,
    canonicalUris: canonicalUris,
    procedureCodes: procedureCodes,
    hsCodes: hsCodes,
    entitiesTruncated: entitiesTruncated,
  };
}

/**
 * Calls https://api.dos.ai/v1/law with strict URL allowlist, `followRedirects: false`,
 * X-Request-Id, and secret redaction on all error paths.
 *
 * @param {string} method
 * @param {string} path
 * @param {Object|null=} bodyPayload
 * @param {Object|null=} queryParams
 * @return {{ ok: boolean, data?: Object, message?: string }}
 */
function callDosLawApi_(method, path, bodyPayload, queryParams) {
  const keyInfo = getConfiguredApiKey_();
  if (!keyInfo.key) {
    return {
      ok: false,
      message:
        'Lỗi cấu hình: Chưa thiết lập DOS_API_KEY (nhập trong Cài đặt Sidebar hoặc Project Settings -> Script Properties).',
    };
  }

  let url = DOS_LAW_BASE_URL + path;
  if (queryParams && typeof queryParams === 'object') {
    const qs = Object.keys(queryParams)
      .filter(function (k) {
        return queryParams[k] !== undefined && queryParams[k] !== null && queryParams[k] !== '';
      })
      .map(function (k) {
        return encodeURIComponent(k) + '=' + encodeURIComponent(String(queryParams[k]));
      })
      .join('&');
    if (qs) {
      url += '?' + qs;
    }
  }

  try {
    assertAllowedApiUrl_(url);
  } catch (urlErr) {
    return {
      ok: false,
      message: 'SSRF guard: ' + String(urlErr && urlErr.message ? urlErr.message : urlErr),
    };
  }

  const secretList = [keyInfo.key];
  const reqId = 'gdocs-' + Utilities.getUuid();

  const options = {
    method: method.toLowerCase(),
    headers: {
      Authorization: 'Bearer ' + keyInfo.key,
      Accept: 'application/json',
      'X-Request-Id': reqId,
    },
    followRedirects: false,
    muteHttpExceptions: true,
  };
  if (bodyPayload !== undefined && bodyPayload !== null) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(bodyPayload);
  }

  let response;
  try {
    response = UrlFetchApp.fetch(url, options);
  } catch (err) {
    return {
      ok: false,
      message:
        'Lỗi kết nối api.dos.ai: ' +
        redactSecrets_(String(err && err.message ? err.message : err), secretList),
    };
  }

  const status = response.getResponseCode();
  const rawText = response.getContentText() || '';
  const headers = response.getAllHeaders ? response.getAllHeaders() : {};
  let parsed = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch (_parseErr) {
      parsed = null;
    }
  }

  if (status >= 200 && status < 300) {
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, message: 'Phản hồi JSON từ api.dos.ai không hợp lệ.' };
    }
    return { ok: true, data: parsed };
  }

  const errObj = parsed && parsed.error ? parsed.error : {};
  const errCode = errObj.code ? String(errObj.code) : 'HTTP_' + status;
  const errMsg = redactSecrets_(errObj.message ? String(errObj.message) : '', secretList);
  const respReqId = errObj.request_id || headers['X-Request-Id'] || headers['x-request-id'] || reqId;
  const reqSuffix = respReqId ? ' [Request-Id: ' + respReqId + ']' : '';

  if (status === 401) {
    return {
      ok: false,
      message: 'Lỗi 401 (UNAUTHORIZED): DOS_API_KEY không hợp lệ hoặc đã hết hạn.' + reqSuffix,
    };
  }
  if (status === 429) {
    return {
      ok: false,
      message: 'Lỗi 429 (Rate Limit): Vượt giới hạn tần suất gọi API. Vui lòng thử lại sau.' + reqSuffix,
    };
  }

  return {
    ok: false,
    message:
      'Lỗi API HTTP ' +
      status +
      ' (' +
      redactSecrets_(errCode, secretList) +
      ')' +
      (errMsg ? ': ' + errMsg : '') +
      reqSuffix,
  };
}
