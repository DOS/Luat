/**
 * DOS.AI Vietnamese Law — Gmail Workspace Add-on Starter
 * (`examples/gmail-addon/Code.gs`).
 *
 * Pure Google Apps Script V8 + CardService implementation (zero external runtime
 * dependencies, zero `HtmlService`, zero `innerHTML`).
 *
 * Setup:
 *   1. Open Google Apps Script (https://script.google.com) -> New Project
 *   2. Enable "Show appsscript.json manifest file in editor" and paste `appsscript.json`
 *   3. Paste this file into `Code.gs` and deploy as a Google Workspace Add-on (Test Deployment)
 *   4. Open Gmail -> DOS.AI Pháp luật VN sidebar -> save your `DOS_API_KEY` (`dos_sk_...`)
 *      in User Properties (or Project Settings -> Script Properties for a shared team key)
 *   5. Open any supplier invoice or contract email to automatically screen MST vendor risk,
 *      Vietnamese legal citations & VBHN refs, DVCQG TTHC drift, and HS/FTA tariffs.
 *
 * Security:
 *   - Least-privilege Gmail scopes ONLY (`gmail.addons.execute`,
 *     `gmail.addons.current.message.readonly`, `script.external_request`)
 *   - Strict API allowlist pinned to `https://api.dos.ai/v1/law/` with `followRedirects: false`
 *     and fail-closed HTTP 3xx rejection
 *   - Strict HTTPS portal allowlists (`https://luat.app/`, `https://dichvucong.gov.vn/`,
 *     `https://anle.toaan.gov.vn/`, and official `*.gov.vn` deep links)
 *   - Zero `innerHTML` / zero HTML injection (every CardService text field HTML-escaped)
 *   - Deep secret redaction (`DOS_API_KEY`, `dos_sk_...`, `Bearer ...`, JSON secret fields)
 *
 * Disclaimer: Not legal advice, not tax advice, and not professional advice.
 *
 * @license Apache-2.0
 */

const DOS_LAW_ORIGIN = 'https://api.dos.ai';
const DOS_LAW_BASE_URL = DOS_LAW_ORIGIN + '/v1/law';
const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';
const MAX_URL_LENGTH = 2048;
const MAX_EMAIL_INPUT_CHARS = 30000;
const MAX_SUBJECT_CHARS = 1000;
const MAX_SENDER_CHARS = 500;
const MAX_EXTRACTED_ITEMS = 20;

const GMAIL_LEGAL_DISCLAIMERS = {
  en: 'Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.',
  vi: 'Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.',
};

const VBHN_WARNING_TEXT = {
  vi: 'Cảnh báo VBHN (Văn bản hợp nhất): Văn bản hợp nhất chỉ là tài liệu biên tập tham khảo, KHÔNG thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Hãy trích dẫn trực tiếp Luật/Nghị định/Thông tư gốc.',
  en: 'VBHN (Consolidated Text) Warning: A consolidated document (Văn bản hợp nhất) is an editorial reference only and does NOT replace operative primary statutes. Cite the underlying operative Law/Decree/Circular directly.',
};

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MST_RE = /^(?:\d{10}|\d{10}-\d{3})$/;
const CANONICAL_URI_RE =
  /^vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/;
const PROCEDURE_CODE_OR_SLUG_RE =
  /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const HS_CODE_GROUPED_RE = /^(?:[0-9]{2}|[0-9]{4}(?:[.\s]?[0-9]{2}){0,2})$/;
const HS_CODE_DIGITS_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const RFC1123_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const ALLOWED_PORTAL_HOSTS = {
  'luat.app': true,
  'dichvucong.gov.vn': true,
  'anle.toaan.gov.vn': true,
};

const VERDICT_RANK = {
  NONE: 0,
  ALLOW: 1,
  WARN: 2,
  HOLD: 3,
};

// ============================================================================
// Gmail Add-on Triggers (declared in appsscript.json)
// ============================================================================

/**
 * Homepage trigger: renders API key status/settings (masked), manual check input,
 * and bilingual non-professional-advice disclaimers using CardService.
 *
 * @param {Object=} _e
 * @return {Object} CardService.Card
 */
function onGmailHomepage(_e) {
  const keyStatus = getApiKeyStatus();
  const builder = CardService.newCardBuilder().setHeader(
    CardService.newCardHeader()
      .setTitle('DOS.AI Pháp luật VN')
      .setSubtitle('Gmail MST Risk & Legal Citation Add-on')
  );

  // API Key status & settings section
  const settingsSec = CardService.newCardSection().setHeader('Cấu hình DOS_API_KEY');
  settingsSec.addWidget(
    CardService.newDecoratedText()
      .setTopLabel('Trạng thái khóa API')
      .setText(
        keyStatus.configured
          ? 'Đã cấu hình (' + escapeCardText_(keyStatus.source) + '): ' + escapeCardText_(keyStatus.masked)
          : 'Chưa thiết lập DOS_API_KEY (nhập dos_sk_... bên dưới)'
      )
      .setWrapText(true)
  );
  settingsSec.addWidget(
    CardService.newTextInput()
      .setFieldName('dos_api_key')
      .setTitle('DOS_API_KEY (dos_sk_...)')
      .setHint('Lưu vào User Properties (không bao giờ hiển thị lại khóa gốc)')
  );
  settingsSec.addWidget(
    CardService.newTextButton()
      .setText('Lưu khóa API')
      .setOnClickAction(CardService.newAction().setFunctionName('onSaveApiKeyAction'))
  );
  if (keyStatus.configured && keyStatus.source === 'user') {
    settingsSec.addWidget(
      CardService.newTextButton()
        .setText('Xóa khóa cá nhân')
        .setOnClickAction(CardService.newAction().setFunctionName('onClearApiKeyAction'))
    );
  }
  builder.addSection(settingsSec);

  // Quick Manual Check section
  const manualSec = CardService.newCardSection().setHeader('Kiểm tra nhanh (MST / Luật / TTHC / HS)');
  manualSec.addWidget(
    CardService.newTextInput()
      .setFieldName('manual_text')
      .setTitle('Dán nội dung cần rà soát')
      .setHint('Vd: MST: 0101234567, Nghị định 01/2021/NĐ-CP, TTHC 2.002043, HS 8517.13.00')
      .setMultiline(true)
  );
  manualSec.addWidget(
    CardService.newTextButton()
      .setText('Chạy kiểm tra ngay')
      .setOnClickAction(CardService.newAction().setFunctionName('onManualCheckAction'))
  );
  builder.addSection(manualSec);

  // Disclaimer section
  builder.addSection(buildDisclaimerSection_('vi'));
  return builder.build();
}

/**
 * Contextual trigger invoked when the user opens an email in Gmail.
 * Uses least-privilege `GmailApp.setCurrentMessageAccessToken` to read ONLY the
 * currently opened message's subject, sender, and plain-text body.
 *
 * @param {Object} e
 * @return {Object} CardService.Card
 */
function onGmailMessageOpen(e) {
  const gmailEvent = e && e.gmail ? e.gmail : {};
  const accessToken = typeof gmailEvent.accessToken === 'string' ? gmailEvent.accessToken : '';
  const messageId = typeof gmailEvent.messageId === 'string' ? gmailEvent.messageId : '';

  if (!accessToken || !messageId) {
    return buildErrorCard_(
      'Thiếu thông tin phiên đọc email hiện tại (accessToken / messageId). Vui lòng mở lại email trong Gmail.'
    );
  }

  let email;
  try {
    GmailApp.setCurrentMessageAccessToken(accessToken);
    const message = GmailApp.getMessageById(messageId);
    if (!message) {
      return buildErrorCard_('Không tìm thấy email hiện tại để rà soát.');
    }
    email = {
      subject: typeof message.getSubject === 'function' ? String(message.getSubject() || '') : '',
      sender: typeof message.getFrom === 'function' ? String(message.getFrom() || '') : '',
      body: typeof message.getPlainBody === 'function' ? String(message.getPlainBody() || '') : '',
    };
  } catch (err) {
    const keyInfo = getConfiguredApiKey_();
    const extraSecrets = [accessToken];
    if (keyInfo.key) extraSecrets.push(keyInfo.key);
    return buildErrorCard_(
      'Không thể đọc nội dung email: ' +
        redactSecrets_(String(err && err.message ? err.message : err), extraSecrets)
    );
  }

  const inspection = inspectEmailMessage_(email, { lang: 'vi' });
  const cardModel = buildGmailCardModel_(inspection, {
    lang: 'vi',
    extraSecrets: getConfiguredApiKey_().key ? [getConfiguredApiKey_().key] : [],
  });
  return renderCardFromModel_(cardModel);
}

/**
 * Action handler: saves `DOS_API_KEY` into `PropertiesService.getUserProperties()`.
 * Never echoes the raw key back into the UI or notification.
 *
 * @param {Object} e
 * @return {Object} CardService.ActionResponse
 */
function onSaveApiKeyAction(e) {
  const form = e && e.formInput ? e.formInput : {};
  const raw = typeof form.dos_api_key === 'string' ? form.dos_api_key.trim() : '';
  if (!raw || /[\u0000-\u001F\u007F\s]/.test(raw) || raw.length > 256) {
    return CardService.newActionResponseBuilder()
      .setNotification(
        CardService.newNotification().setText('Khóa DOS_API_KEY không hợp lệ (rỗng, quá dài hoặc chứa khoảng trắng).')
      )
      .build();
  }
  PropertiesService.getUserProperties().setProperty('DOS_API_KEY', raw);
  return CardService.newActionResponseBuilder()
    .setNotification(CardService.newNotification().setText('Đã lưu DOS_API_KEY vào User Properties.'))
    .setNavigation(CardService.newNavigation().updateCard(onGmailHomepage(e)))
    .build();
}

/**
 * Action handler: clears the per-user `DOS_API_KEY` from User Properties.
 *
 * @param {Object} e
 * @return {Object} CardService.ActionResponse
 */
function onClearApiKeyAction(e) {
  PropertiesService.getUserProperties().deleteProperty('DOS_API_KEY');
  return CardService.newActionResponseBuilder()
    .setNotification(CardService.newNotification().setText('Đã xóa DOS_API_KEY cá nhân khỏi User Properties.'))
    .setNavigation(CardService.newNavigation().updateCard(onGmailHomepage(e)))
    .build();
}

/**
 * Action handler: runs a manual inspection on pasted text from the homepage card.
 *
 * @param {Object} e
 * @return {Object} CardService.ActionResponse
 */
function onManualCheckAction(e) {
  const form = e && e.formInput ? e.formInput : {};
  const text = typeof form.manual_text === 'string' ? form.manual_text.trim() : '';
  if (!text) {
    return CardService.newActionResponseBuilder()
      .setNotification(CardService.newNotification().setText('Vui lòng nhập nội dung cần kiểm tra.'))
      .build();
  }
  const inspection = inspectEmailMessage_({ subject: '', sender: '', body: text }, { lang: 'vi' });
  const keyInfo = getConfiguredApiKey_();
  const card = renderCardFromModel_(
    buildGmailCardModel_(inspection, {
      lang: 'vi',
      extraSecrets: keyInfo.key ? [keyInfo.key] : [],
    })
  );
  return CardService.newActionResponseBuilder()
    .setNavigation(CardService.newNavigation().pushCard(card))
    .build();
}

/**
 * Reports whether a `DOS_API_KEY` is configured without ever returning the raw secret.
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
// Inspection Orchestrator (Fail-Closed)
// ============================================================================

function inspectEmailMessage_(email, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const locale = opts.lang === 'en' ? 'en' : 'vi';
  const asOfDate =
    opts.asOfDate && isValidIsoDate_(opts.asOfDate) ? opts.asOfDate : formatVietnamTodayIsoDate_();

  const entities = extractEmailEntities_(email);
  let overallVerdict = 'NONE';
  const vendorResults = [];
  const citationResults = [];
  const effectivenessResults = [];
  const procedureResults = [];
  const hsResults = [];

  for (let i = 0; i < entities.taxCodes.length; i += 1) {
    const mst = entities.taxCodes[i];
    const res = callDosLawApi_('POST', '/risk/lookup', { tax_code: mst }, null);
    if (!res.ok) {
      overallVerdict = escalateVerdict_(overallVerdict, 'HOLD');
      vendorResults.push({
        tax_code: mst,
        ok: false,
        decision: 'HOLD',
        badge: 'HOLD',
        block_payment: true,
        error: res.message,
      });
      continue;
    }
    const classified = classifyVendorRisk_(res.data);
    overallVerdict = escalateVerdict_(overallVerdict, classified.decision);
    classified.ok = true;
    classified.tax_code = classified.tax_code || mst;
    vendorResults.push(classified);
  }

  for (let i = 0; i < entities.citations.length; i += 1) {
    const cit = entities.citations[i];
    const payload = {
      claim_text: cit.claimText.slice(0, 4000),
      cited_doc_number: cit.citedDocNumber.slice(0, 128),
      as_of_date: asOfDate,
    };
    if (cit.citedArticle) {
      payload.cited_article = cit.citedArticle.slice(0, 128);
    }
    const res = callDosLawApi_('POST', '/citations/verify', payload, null);
    if (!res.ok) {
      overallVerdict = escalateVerdict_(overallVerdict, 'HOLD');
      citationResults.push({
        citedDocNumber: cit.citedDocNumber,
        citedArticle: cit.citedArticle,
        ok: false,
        decision: 'HOLD',
        badge: 'HOLD',
        label: 'API ERROR',
        error: res.message,
      });
      continue;
    }
    const classified = classifyCitationVerification_(res.data, cit.isVbhn, cit.citedDocNumber, locale);
    overallVerdict = escalateVerdict_(overallVerdict, classified.decision);
    classified.ok = true;
    classified.citedDocNumber = cit.citedDocNumber;
    classified.citedArticle = cit.citedArticle;
    citationResults.push(classified);
  }

  for (let i = 0; i < entities.canonicalUris.length; i += 1) {
    const uri = entities.canonicalUris[i];
    const res = callDosLawApi_(
      'POST',
      '/effectiveness',
      { doc_uri_or_node_uri: uri, as_of_date: asOfDate },
      null
    );
    if (!res.ok) {
      overallVerdict = escalateVerdict_(overallVerdict, 'HOLD');
      effectivenessResults.push({
        uri: uri,
        ok: false,
        decision: 'HOLD',
        badge: 'HOLD',
        error: res.message,
      });
      continue;
    }
    const eff = classifyEffectivenessStatus_(res.data, uri, locale);
    overallVerdict = escalateVerdict_(overallVerdict, eff.decision);
    eff.ok = true;
    eff.uri = uri;
    effectivenessResults.push(eff);
  }

  for (let i = 0; i < entities.procedureCodes.length; i += 1) {
    const code = entities.procedureCodes[i];
    const res = callDosLawApi_(
      'GET',
      '/procedures/' + encodeURIComponent(code),
      null,
      { as_of_date: asOfDate }
    );
    if (!res.ok) {
      overallVerdict = escalateVerdict_(overallVerdict, 'WARN');
      procedureResults.push({
        procedure_code: code,
        ok: false,
        decision: 'WARN',
        badge: 'WARN',
        error: res.message,
      });
      continue;
    }
    const proc = classifyProcedureDrift_(res.data);
    overallVerdict = escalateVerdict_(overallVerdict, proc.decision);
    procedureResults.push(proc);
  }

  for (let i = 0; i < entities.hsCodes.length; i += 1) {
    const hs = entities.hsCodes[i];
    const res = callDosLawApi_(
      'GET',
      '/hs-codes/' + encodeURIComponent(hs.code),
      null,
      { as_of: asOfDate }
    );
    if (!res.ok) {
      overallVerdict = escalateVerdict_(overallVerdict, 'WARN');
      hsResults.push({
        code: hs.code,
        code_formatted: hs.formatted,
        ok: false,
        decision: 'WARN',
        badge: 'WARN',
        error: res.message,
      });
      continue;
    }
    const hsDetail = normalizeHsTariffDetail_(res.data);
    overallVerdict = escalateVerdict_(overallVerdict, hsDetail.decision);
    hsResults.push(hsDetail);
  }

  return {
    as_of_date: asOfDate,
    timezone: VIETNAM_TIMEZONE,
    lang: locale,
    overall_verdict: overallVerdict,
    truncated: entities.truncated,
    entities_truncated: entities.entitiesTruncated,
    entities: entities,
    vendor_results: vendorResults,
    citation_results: citationResults,
    effectiveness_results: effectivenessResults,
    procedure_results: procedureResults,
    hs_results: hsResults,
    disclaimer: GMAIL_LEGAL_DISCLAIMERS,
  };
}

// ============================================================================
// Entity Extraction (ReDoS-Safe + Input Length Cap)
// ============================================================================

function extractEmailEntities_(email) {
  const input = email && typeof email === 'object' ? email : {};
  const rawSubject = typeof input.subject === 'string' ? input.subject.normalize('NFC') : '';
  const rawSender = typeof input.sender === 'string' ? input.sender.normalize('NFC') : '';
  const rawBody = typeof input.body === 'string' ? input.body.normalize('NFC') : '';

  const truncated =
    rawSubject.length > MAX_SUBJECT_CHARS ||
    rawSender.length > MAX_SENDER_CHARS ||
    rawBody.length > MAX_EMAIL_INPUT_CHARS;

  const subject = rawSubject.slice(0, MAX_SUBJECT_CHARS);
  const sender = rawSender.slice(0, MAX_SENDER_CHARS);
  const body = rawBody.slice(0, MAX_EMAIL_INPUT_CHARS);
  const combined = [subject, sender, body].filter(Boolean).join('\n');

  let entitiesTruncated = false;

  // 1. MST tax codes (10-digit labeled + 13-digit branch)
  const taxCodes = [];
  const seenTax = {};
  function addTax(candidate) {
    const clean = String(candidate || '').replace(/\s+/g, '').replace(/[–—]/g, '-');
    if (!MST_RE.test(clean) || seenTax[clean]) return;
    if (taxCodes.length >= MAX_EXTRACTED_ITEMS) {
      entitiesTruncated = true;
      return;
    }
    seenTax[clean] = true;
    taxCodes.push(clean);
  }

  const labeledMstRe =
    /(?:^|[\s([,;:|])(?:MST|M[ãa][ \t]{1,4}s[ốo][ \t]{1,4}thu[ếe]|Tax(?:[ \t]{1,4}(?:ID|Code|No\.?))|VAT(?:[ \t]{1,4}(?:ID|No\.?))|TIN)(?:[ \t]{1,4}(?:bên[ \t]{1,4}(?:bán|mua)|NCC|nhà[ \t]{1,4}cung[ \t]{1,4}cấp|DN|doanh[ \t]{1,4}nghiệp))?[ \t]{0,8}(?:[:#-][ \t]{0,8})?(\d{10}(?:-\d{3})?)(?!\d)/gi;
  let m;
  while ((m = labeledMstRe.exec(combined)) !== null) {
    addTax(m[1]);
  }
  const branchMstRe = /(?<!\d)(\d{10}-\d{3})(?![\d-])/g;
  while ((m = branchMstRe.exec(combined)) !== null) {
    addTax(m[1]);
  }

  // 2. Canonical ELI/AKN URIs
  const canonicalUris = [];
  const seenUris = {};
  const uriRe = /\b(vn\/[a-z0-9-]+\/\d{4}\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*)\b/gi;
  while ((m = uriRe.exec(combined)) !== null) {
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

  // 3. Vietnamese statutory citations & VBHN refs
  const citations = [];
  const seenCits = {};
  const docNumRe =
    /(?<!\d)(\d{1,5}\/\d{4}\/(?:QH\d{1,2}|N[ĐD]-CP|TT-[A-ZĐ0-9-]{2,24}|TTLT-[A-ZĐ0-9-]{2,36}|Q[ĐD]-[A-ZĐ0-9-]{2,24}|NQ-[A-ZĐ0-9-]{2,24}|PL-[A-ZĐ0-9-]{2,24}|CT-[A-ZĐ0-9-]{2,24}|VBHN-[A-ZĐ0-9-]{2,24}|UBTVQH\d{1,2}|L-CTN)|\d{1,5}\/(?:VBHN|Q[ĐD]|CT|NQ)-[A-ZĐ0-9-]{2,24})(?![A-Za-z0-9ĐđÀ-ỹ-])/gi;
  const leadingArtRe =
    /(?:Điểm\s+[a-zđ]\s+)?(?:Khoản\s+\d{1,3}[a-z]?\s+)?Điều\s+\d{1,4}[a-z]?/i;
  while ((m = docNumRe.exec(combined)) !== null) {
    const citedDocNumber = m[1];
    const docStart = m.index;
    const docEnd = m.index + m[0].length;
    const before = combined.slice(Math.max(0, docStart - 90), docStart);
    const lastBreak = Math.max(before.lastIndexOf('\n'), before.lastIndexOf(';'), before.lastIndexOf('.'));
    const localBefore = lastBreak >= 0 ? before.slice(lastBreak + 1) : before;
    const leadMatch = localBefore.match(leadingArtRe);
    const citedArticle = leadMatch ? leadMatch[0].trim() : '';
    const claimText = combined
      .slice(Math.max(0, docStart - 160), Math.min(combined.length, docEnd + 160))
      .replace(/\s+/g, ' ')
      .trim();
    const key = (citedDocNumber + '|' + citedArticle).toLowerCase();
    if (!seenCits[key]) {
      if (citations.length >= MAX_EXTRACTED_ITEMS) {
        entitiesTruncated = true;
        continue;
      }
      seenCits[key] = true;
      citations.push({
        citedDocNumber: citedDocNumber,
        citedArticle: citedArticle,
        claimText: claimText,
        isVbhn: isConsolidatedVbhn_(citedDocNumber),
      });
    }
  }

  // 4. DVCQG TTHC codes
  const procedureCodes = [];
  const seenProcs = {};
  const procRe = /\b([1-9]\.\d{6}(?:\.[A-Z0-9]{1,8})*)\b/g;
  while ((m = procRe.exec(combined)) !== null) {
    if (!seenProcs[m[1]] && PROCEDURE_CODE_OR_SLUG_RE.test(m[1])) {
      if (procedureCodes.length >= MAX_EXTRACTED_ITEMS) {
        entitiesTruncated = true;
        continue;
      }
      seenProcs[m[1]] = true;
      procedureCodes.push(m[1]);
    }
  }

  // 5. Vietnam HS codes
  const hsCodes = [];
  const seenHs = {};
  function addHs(raw) {
    const norm = normalizeHsCode_(raw);
    if (!norm.ok || seenHs[norm.value]) return;
    if (hsCodes.length >= MAX_EXTRACTED_ITEMS) {
      entitiesTruncated = true;
      return;
    }
    seenHs[norm.value] = true;
    hsCodes.push({ code: norm.value, formatted: norm.formatted });
  }
  const groupedHsRe = /(?<![\d.])(\d{4}\.\d{2}(?:\.\d{2})?)(?![\d.])/g;
  while ((m = groupedHsRe.exec(combined)) !== null) {
    addHs(m[1]);
  }
  const labeledHsRe =
    /(?:^|[\s([,;:|])(?:M[ãa][ \t]{1,4}HS|HS(?:[ \t]{1,4}(?:code|tariff))?)[ \t]{0,8}(?:[:#-][ \t]{0,8})?(\d{4}(?:\.?\d{2}){0,2})(?!\d)/gi;
  while ((m = labeledHsRe.exec(combined)) !== null) {
    addHs(m[1]);
  }

  return {
    taxCodes: taxCodes,
    canonicalUris: canonicalUris,
    citations: citations,
    procedureCodes: procedureCodes,
    hsCodes: hsCodes,
    truncated: truncated,
    entitiesTruncated: entitiesTruncated,
  };
}

// ============================================================================
// Fail-Closed Classifiers
// ============================================================================

function escalateVerdict_(current, next) {
  return (VERDICT_RANK[next] || 0) > (VERDICT_RANK[current] || 0) ? next : current;
}

function classifyVendorRisk_(payload) {
  if (!payload || typeof payload !== 'object') {
    return {
      decision: 'HOLD',
      badge: 'HOLD',
      block_payment: true,
      overall_status: 'invalid_response',
      tax_code: '',
      official_name: '',
      tax_status_verbatim: '',
      confirmed_signals: [],
      official_deep_links: {},
      reason: 'invalid_payload',
    };
  }
  const overallStatus = typeof payload.overall_status === 'string' ? payload.overall_status.trim() : '';
  const profile = payload.entity_profile && typeof payload.entity_profile === 'object' ? payload.entity_profile : {};
  const signals = Array.isArray(payload.confirmed_signals) ? payload.confirmed_signals : [];
  const upcoming = Array.isArray(payload.upcoming_notices) ? payload.upcoming_notices : [];

  const safeDeepLinks = {};
  if (payload.official_deep_links && typeof payload.official_deep_links === 'object') {
    const keys = Object.keys(payload.official_deep_links);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      const safe = sanitizeAllowedExternalUrl_(payload.official_deep_links[k], true);
      if (safe) safeDeepLinks[k] = safe;
    }
  }

  let decision = 'HOLD';
  let badge = 'HOLD';
  let blockPayment = true;
  let reason = overallStatus || 'unrecognized_overall_status';

  if (overallStatus === 'adverse_bulletin_recorded' || overallStatus === 'not_found' || overallStatus === 'tax_status_abnormal') {
    decision = 'HOLD';
    badge = 'HOLD';
    blockPayment = true;
  } else if (overallStatus === 'status_unverified') {
    decision = 'WARN';
    badge = 'WARN';
    blockPayment = true;
  } else if (overallStatus === 'no_adverse_record') {
    if (signals.length > 0) {
      decision = 'HOLD';
      badge = 'HOLD';
      blockPayment = true;
      reason = 'confirmed_signals_present';
    } else if (profile.degraded === true || upcoming.length > 0) {
      decision = 'WARN';
      badge = 'WARN';
      blockPayment = false;
    } else {
      decision = 'ALLOW';
      badge = 'ALLOW';
      blockPayment = false;
    }
  }

  return {
    decision: decision,
    badge: badge,
    block_payment: blockPayment,
    overall_status: overallStatus || 'unknown',
    tax_code: typeof payload.tax_code === 'string' ? payload.tax_code : '',
    official_name: typeof profile.official_name === 'string' ? profile.official_name : '',
    tax_status_verbatim: typeof profile.tax_status_verbatim === 'string' ? profile.tax_status_verbatim : '',
    confirmed_signals: signals,
    official_deep_links: safeDeepLinks,
    reason: reason,
  };
}

function classifyCitationVerification_(payload, isVbhnHint, citedDocNumber, locale) {
  if (!payload || typeof payload !== 'object') {
    return {
      decision: 'HOLD',
      badge: 'HOLD',
      label: 'INVALID',
      is_vbhn: Boolean(isVbhnHint),
      vbhn_warning: isVbhnHint ? VBHN_WARNING_TEXT[locale] : '',
      operative_evidence: [],
      vbhn_evidence: [],
      warnings: ['Invalid verification payload'],
    };
  }
  const verdict = typeof payload.verdict === 'string' ? payload.verdict.trim().toLowerCase() : '';
  const pack = payload.evidence_pack && typeof payload.evidence_pack === 'object' ? payload.evidence_pack : {};
  const confidence = typeof pack.confidence === 'string' ? pack.confidence.trim().toLowerCase() : '';
  const part = partitionOperativeAndVbhn_(pack.evidence);
  const isVbhn =
    isVbhnHint === true ||
    isConsolidatedVbhn_(citedDocNumber) ||
    (part.consolidatedVbhn.length > 0 && part.operative.length === 0);

  const warnings = (Array.isArray(pack.warnings) ? pack.warnings : []).concat(
    Array.isArray(payload.warnings) ? payload.warnings : []
  );

  let decision = 'HOLD';
  let badge = 'HOLD';
  let label = (verdict || 'UNVERIFIED').toUpperCase();

  if (payload.citation_exists !== true) {
    label = 'NOT FOUND';
  } else if (payload.effective_on_date === false || verdict === 'expired' || verdict === 'contradicted') {
    label = verdict === 'expired' ? 'EXPIRED' : verdict === 'contradicted' ? 'CONTRADICTED' : 'NOT EFFECTIVE';
  } else if (confidence === 'insufficient_evidence') {
    label = 'INSUFFICIENT EVIDENCE';
  } else if (verdict === 'supported' && payload.effective_on_date === true) {
    if (isVbhn) {
      decision = 'WARN';
      badge = 'WARN';
      label = 'VBHN REFERENCE ONLY';
    } else {
      decision = 'ALLOW';
      badge = 'VERIFIED';
      label = 'VERIFIED';
    }
  } else if (verdict === 'supported' && payload.effective_on_date === null) {
    decision = 'WARN';
    badge = 'WARN';
    label = 'UNVERIFIED DATE';
  } else if (verdict === 'partially_supported') {
    decision = 'WARN';
    badge = 'WARN';
    label = 'PARTIALLY SUPPORTED';
  }

  return {
    decision: decision,
    badge: badge,
    label: label,
    is_vbhn: isVbhn,
    vbhn_warning: isVbhn ? VBHN_WARNING_TEXT[locale] : '',
    operative_evidence: part.operative,
    vbhn_evidence: part.consolidatedVbhn,
    warnings: warnings,
  };
}

function classifyEffectivenessStatus_(payload, uri, locale) {
  if (!payload || typeof payload !== 'object') {
    return {
      decision: 'HOLD',
      badge: 'HOLD',
      effectiveness_status: 'unknown',
      replaced_by: '',
      summary: 'Invalid effectiveness response — fail-closed HOLD.',
    };
  }
  const status = payload.effectiveness_status ? String(payload.effectiveness_status).toLowerCase() : 'unknown';
  const resolvedUri = String(payload.uri || uri || '');
  const isVbhn =
    isConsolidatedVbhn_(resolvedUri) ||
    isConsolidatedVbhn_(uri) ||
    isConsolidatedVbhn_(payload.doc_number ? payload.doc_number : '');

  const edges = Array.isArray(payload.modifying_edges)
    ? payload.modifying_edges
    : Array.isArray(payload.modifying_documents)
      ? payload.modifying_documents
      : [];
  const replacedBy = edges
    .map(function (e) {
      const ref = String((e && (e.source_node_uri || e.doc_number || e.target_uri || e.source_uri)) || '');
      const rel = e && e.relation_type ? e.relation_type + ': ' : '';
      const effFrom = e && e.effective_from ? ' (' + e.effective_from + ')' : '';
      return ref ? rel + ref + effFrom : '';
    })
    .filter(Boolean)
    .join(', ');

  const warnings = Array.isArray(payload.warnings) ? payload.warnings.map(String).filter(Boolean) : [];
  const summary =
    typeof payload.summary === 'string' && payload.summary.trim()
      ? payload.summary.trim()
      : warnings.join(' | ');

  if (status === 'expired' || status === 'repealed') {
    return { decision: 'HOLD', badge: 'HOLD', effectiveness_status: status, replaced_by: replacedBy, summary: summary };
  }
  if (status === 'amended' || status === 'not_yet_effective') {
    return {
      decision: 'WARN',
      badge: 'WARN',
      effectiveness_status: status,
      replaced_by: replacedBy,
      summary: summary,
    };
  }
  if (status === 'effective') {
    if (isVbhn) {
      return {
        decision: 'WARN',
        badge: 'WARN',
        effectiveness_status: status,
        replaced_by: replacedBy,
        summary: summary || VBHN_WARNING_TEXT[locale],
      };
    }
    return { decision: 'ALLOW', badge: 'EFFECTIVE', effectiveness_status: status, replaced_by: replacedBy, summary: summary };
  }
  // Unrecognized / malformed status MUST remain fail-closed HOLD even for VBHN URIs
  return {
    decision: 'HOLD',
    badge: 'HOLD',
    effectiveness_status: status,
    replaced_by: replacedBy,
    summary: summary || 'Unrecognized effectiveness_status — fail-closed HOLD.',
  };
}

function classifyProcedureDrift_(payload) {
  if (!payload || typeof payload !== 'object' || typeof payload.procedure_code !== 'string' || !payload.procedure_code.trim()) {
    return {
      ok: false,
      decision: 'HOLD',
      badge: 'HOLD',
      procedure_code: '',
      name: '',
      drifted_bases: [],
      source_url: '',
      error: 'Phản hồi /procedures/{code} thiếu procedure_code.',
    };
  }
  const bases = Array.isArray(payload.legal_bases) ? payload.legal_bases : [];
  const drifted = bases
    .filter(function (lb) {
      return lb && lb.drift_alert === true;
    })
    .map(function (lb) {
      return {
        doc_number: String(lb.doc_number || lb.raw_code || ''),
        drift_severity: String(lb.drift_severity || 'unknown').toLowerCase(),
        drift_message: String(lb.drift_message || ''),
      };
    });
  const hasDrift = Boolean(payload.has_drift_alert) || drifted.length > 0;
  const totalBases = Number(payload.legal_basis_count) || bases.length;
  const linkedBases =
    Number(payload.linked_legal_basis_count) ||
    bases.filter(function (lb) {
      return lb && lb.doc_uri;
    }).length;
  const unlinkedBasisCount = Math.max(0, totalBases - linkedBases);
  const severe = drifted.some(function (b) {
    return b.drift_severity === 'expired' || b.drift_severity === 'partially_repealed';
  });
  let decision = 'ALLOW';
  let badge = 'ACTIVE';
  if (severe || (hasDrift && drifted.length === 0)) {
    decision = 'HOLD';
    badge = 'HOLD';
  } else if (hasDrift || unlinkedBasisCount > 0) {
    decision = 'WARN';
    badge = 'WARN';
  }
  return {
    ok: true,
    decision: decision,
    badge: badge,
    procedure_code: payload.procedure_code,
    name: String(payload.name || ''),
    has_drift_alert: hasDrift,
    drifted_bases: drifted,
    source_url: sanitizeDvcqgUrl_(payload.source_url),
  };
}

function normalizeHsTariffDetail_(payload) {
  if (!payload || typeof payload !== 'object' || typeof payload.code !== 'string' || !Array.isArray(payload.rates)) {
    return {
      ok: false,
      decision: 'WARN',
      badge: 'WARN',
      code: '',
      code_formatted: '',
      description_vi: '',
      error: 'Phản hồi /hs-codes/{code} thiếu code hoặc mảng rates.',
    };
  }
  return {
    ok: true,
    decision: 'ALLOW',
    badge: 'HS',
    code: payload.code,
    code_formatted: payload.code_formatted || formatHsCode_(payload.code),
    description_vi: String(payload.description_vi || ''),
    mfn_rate_pct: payload.mfn_rate_pct !== undefined ? payload.mfn_rate_pct : null,
    best_fta_regime: payload.best_fta_regime || null,
    best_fta_rate_pct: payload.best_fta_rate_pct !== undefined ? payload.best_fta_rate_pct : null,
    source_url: sanitizeAllowedExternalUrl_(payload.source_url, true),
  };
}

// ============================================================================
// CardService Card Model Builder & Renderer (Zero innerHTML)
// ============================================================================

function buildGmailCardModel_(inspection, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const locale = opts.lang === 'en' ? 'en' : 'vi';
  const secrets = Array.isArray(opts.extraSecrets) ? opts.extraSecrets : [];
  const verdict = String(inspection.overall_verdict || 'NONE');
  const sections = [];

  function sText(v) {
    return escapeCardText_(redactSecrets_(String(v === undefined || v === null ? '' : v), secrets));
  }

  const banner =
    verdict === 'HOLD'
      ? '[HOLD] Phát hiện rủi ro cao, văn bản hết hiệu lực hoặc lỗi xác minh'
      : verdict === 'WARN'
        ? '[WARN] Cần kiểm tra thủ công hoặc rà soát cảnh báo VBHN/TTHC'
        : verdict === 'ALLOW'
          ? '[ALLOW] Chưa ghi nhận cảnh báo bất lợi trong lần quét tự động'
          : '[INFO] Không phát hiện MST, trích dẫn luật, mã TTHC hay mã HS trong email';

  const summaryWidgets = [
    {
      type: 'decoratedText',
      topLabel: sText('Kết luận tổng hợp'),
      text: sText(banner),
      bottomLabel: sText('Ngày hiệu lực: ' + inspection.as_of_date + ' (' + VIETNAM_TIMEZONE + ')'),
    },
  ];
  if (inspection.truncated || inspection.entities_truncated) {
    summaryWidgets.push({
      type: 'textParagraph',
      text: sText('Lưu ý: Nội dung email hoặc số mục trích xuất đã được giới hạn an toàn.'),
    });
  }
  sections.push({ header: sText('Tổng quan rà soát'), widgets: summaryWidgets });

  if (inspection.vendor_results.length > 0) {
    const w = [];
    for (let i = 0; i < inspection.vendor_results.length; i += 1) {
      const v = inspection.vendor_results[i];
      w.push({
        type: 'decoratedText',
        topLabel: sText('[' + v.badge + '] MST ' + v.tax_code),
        text: sText(v.ok ? (v.official_name || v.overall_status) + ' — ' + (v.tax_status_verbatim || v.reason) : v.error),
        bottomLabel: sText(v.block_payment ? 'Khuyến nghị: TẠM DỪNG thanh toán (HOLD)' : 'Trạng thái: Chưa có cảnh báo'),
      });
      const deepLink = sanitizeAllowedExternalUrl_(
        (v.official_deep_links && (v.official_deep_links.gdt_invoice_risk_lookup || v.official_deep_links.gdt_taxpayer_lookup)) || '',
        true
      );
      if (deepLink) {
        w.push({ type: 'button', text: sText('Đối chiếu Cổng Thuế (GDT)'), openLink: deepLink });
      }
    }
    sections.push({ header: sText('Rủi ro Nhà cung cấp (MST)'), widgets: w });
  }

  if (inspection.citation_results.length > 0 || inspection.effectiveness_results.length > 0) {
    const w = [];
    for (let i = 0; i < inspection.citation_results.length; i += 1) {
      const c = inspection.citation_results[i];
      const note = c.is_vbhn ? c.vbhn_warning : c.warnings && c.warnings[0] ? c.warnings[0] : '';
      w.push({
        type: 'decoratedText',
        topLabel: sText('[' + c.badge + '] ' + c.citedDocNumber + (c.citedArticle ? ' (' + c.citedArticle + ')' : '')),
        text: sText(c.ok ? c.label + (note ? ' — ' + note : '') : c.error),
      });
      const primaryEv = c.operative_evidence && c.operative_evidence[0];
      const primaryUrl = sanitizeAllowedExternalUrl_(
        (primaryEv && (primaryEv.official_url || primaryEv.source_url)) || '',
        true
      );
      if (primaryUrl) {
        w.push({ type: 'button', text: sText('Xem văn bản gốc'), openLink: primaryUrl });
      }
    }
    for (let i = 0; i < inspection.effectiveness_results.length; i += 1) {
      const e = inspection.effectiveness_results[i];
      w.push({
        type: 'decoratedText',
        topLabel: sText('[' + e.badge + '] ' + e.uri),
        text: sText(
          e.ok
            ? e.effectiveness_status +
                (e.replaced_by ? ' -> ' + e.replaced_by : '') +
                (e.summary ? ' — ' + e.summary : '')
            : e.error
        ),
      });
    }
    sections.push({ header: sText('Xác minh Trích dẫn Luật & VBHN'), widgets: w });
  }

  if (inspection.procedure_results.length > 0) {
    const w = [];
    for (let i = 0; i < inspection.procedure_results.length; i += 1) {
      const p = inspection.procedure_results[i];
      const drift =
        p.drifted_bases && p.drifted_bases.length > 0
          ? p.drifted_bases
              .map(function (d) {
                return '[' + d.drift_severity + '] ' + d.doc_number + ': ' + d.drift_message;
              })
              .join(' | ')
          : p.ok
            ? 'Chưa phát hiện lệch căn cứ pháp lý'
            : p.error;
      w.push({
        type: 'decoratedText',
        topLabel: sText('[' + p.badge + '] TTHC ' + p.procedure_code),
        text: sText((p.name ? p.name + ' — ' : '') + drift),
      });
      if (p.source_url) {
        w.push({ type: 'button', text: sText('Mở trên DVCQG'), openLink: p.source_url });
      }
    }
    sections.push({ header: sText('Thủ tục hành chính (TTHC)'), widgets: w });
  }

  if (inspection.hs_results.length > 0) {
    const w = [];
    for (let i = 0; i < inspection.hs_results.length; i += 1) {
      const h = inspection.hs_results[i];
      const rate = h.ok
        ? (h.description_vi || h.code_formatted) + ' | MFN: ' + (h.mfn_rate_pct !== null ? h.mfn_rate_pct : 'N/A') + '%'
        : h.error;
      w.push({
        type: 'decoratedText',
        topLabel: sText('[' + h.badge + '] HS ' + (h.code_formatted || h.code)),
        text: sText(rate),
      });
    }
    sections.push({ header: sText('Tra cứu Biểu thuế HS / FTA'), widgets: w });
  }

  sections.push({
    header: sText(locale === 'en' ? 'Disclaimer' : 'Lưu ý miễn trừ'),
    widgets: [
      { type: 'textParagraph', text: sText(GMAIL_LEGAL_DISCLAIMERS.vi) },
      { type: 'textParagraph', text: sText(GMAIL_LEGAL_DISCLAIMERS.en) },
    ],
  });

  return {
    header: {
      title: sText('DOS.AI Pháp luật VN'),
      subtitle: sText('Kiểm tra Rủi ro MST & Luật (' + verdict + ')'),
    },
    overallVerdict: verdict,
    sections: sections,
  };
}

function renderCardFromModel_(model) {
  const builder = CardService.newCardBuilder().setHeader(
    CardService.newCardHeader().setTitle(model.header.title).setSubtitle(model.header.subtitle)
  );
  for (let i = 0; i < model.sections.length; i += 1) {
    const sec = model.sections[i];
    const cardSec = CardService.newCardSection().setHeader(sec.header);
    for (let j = 0; j < sec.widgets.length; j += 1) {
      const w = sec.widgets[j];
      if (w.type === 'decoratedText') {
        const dt = CardService.newDecoratedText().setText(w.text).setWrapText(true);
        if (w.topLabel) dt.setTopLabel(w.topLabel);
        if (w.bottomLabel) dt.setBottomLabel(w.bottomLabel);
        cardSec.addWidget(dt);
      } else if (w.type === 'textParagraph') {
        cardSec.addWidget(CardService.newTextParagraph().setText(w.text));
      } else if (w.type === 'button' && w.openLink) {
        const safe = sanitizeAllowedExternalUrl_(w.openLink, true);
        if (safe) {
          cardSec.addWidget(
            CardService.newTextButton()
              .setText(w.text)
              .setOpenLink(CardService.newOpenLink().setUrl(safe))
          );
        }
      }
    }
    builder.addSection(cardSec);
  }
  return builder.build();
}

function buildDisclaimerSection_(locale) {
  return CardService.newCardSection()
    .setHeader(locale === 'en' ? 'Disclaimer' : 'Lưu ý miễn trừ')
    .addWidget(CardService.newTextParagraph().setText(escapeCardText_(GMAIL_LEGAL_DISCLAIMERS.vi)))
    .addWidget(CardService.newTextParagraph().setText(escapeCardText_(GMAIL_LEGAL_DISCLAIMERS.en)));
}

function buildErrorCard_(message) {
  return CardService.newCardBuilder()
    .setHeader(CardService.newCardHeader().setTitle('DOS.AI Pháp luật VN').setSubtitle('[HOLD] Lỗi rà soát'))
    .addSection(
      CardService.newCardSection()
        .setHeader('Cảnh báo Fail-Closed')
        .addWidget(CardService.newTextParagraph().setText(escapeCardText_(message)))
    )
    .addSection(buildDisclaimerSection_('vi'))
    .build();
}

// ============================================================================
// Security, URL Allowlists, Secret Redaction & HTTP Helpers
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

function formatVietnamTodayIsoDate_() {
  if (typeof Utilities !== 'undefined' && typeof Utilities.formatDate === 'function') {
    return Utilities.formatDate(new Date(), VIETNAM_TIMEZONE, 'yyyy-MM-dd');
  }
  return new Intl.DateTimeFormat('en-CA', { timeZone: VIETNAM_TIMEZONE }).format(new Date());
}

function isValidIsoDate_(value) {
  if (typeof value !== 'string') return false;
  const match = ISO_DATE_RE.exec(value);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isValidCanonicalUri_(value) {
  if (typeof value !== 'string') return false;
  const t = value.trim().toLowerCase();
  if (!t || t.length > 240 || t.indexOf('..') !== -1 || /[\u0000-\u001F\u007F\s]/.test(t)) return false;
  return CANONICAL_URI_RE.test(t);
}

function isConsolidatedVbhn_(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  return /(?:^|\/|\s|-)(?:vbhn|văn\s+bản\s+hợp\s+nhất)(?:[-/\s]|$)/i.test(value);
}

function partitionOperativeAndVbhn_(list) {
  const operative = [];
  const consolidatedVbhn = [];
  const items = Array.isArray(list) ? list : [];
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i] || {};
    const docNum = String(it.doc_number || it.node_uri || it.canonical_uri || it.uri || '');
    const docType = String(it.doc_type || '').toLowerCase();
    if (docType === 'vbhn' || isConsolidatedVbhn_(docNum)) {
      consolidatedVbhn.push(it);
    } else {
      operative.push(it);
    }
  }
  return { operative: operative, consolidatedVbhn: consolidatedVbhn };
}

function formatHsCode_(digits) {
  if (digits.length === 8) return digits.slice(0, 4) + '.' + digits.slice(4, 6) + '.' + digits.slice(6, 8);
  if (digits.length === 6) return digits.slice(0, 4) + '.' + digits.slice(4, 6);
  return digits;
}

function normalizeHsCode_(raw) {
  const text = raw === null || raw === undefined ? '' : String(raw).trim();
  if (!text || !HS_CODE_GROUPED_RE.test(text)) return { ok: false };
  const digits = text.replace(/[.\s]/g, '');
  if (!HS_CODE_DIGITS_RE.test(digits)) return { ok: false };
  return { ok: true, value: digits, formatted: formatHsCode_(digits) };
}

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
  if (path.indexOf('/v1/law/') !== 0 || path.indexOf('..') !== -1 || /%2e|%2f|%5c/i.test(path)) {
    throw new Error('API path must stay strictly under /v1/law/ with no traversal.');
  }
  return url;
}

function sanitizeAllowedExternalUrl_(url, allowGovVn) {
  if (
    typeof url !== 'string' ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    /[\u0000-\u001F\u007F\s]/.test(url)
  ) {
    return '';
  }
  const match = url.match(/^https:\/\/([^/?#\\]+)((?:\/[^?#\\]*)?(?:\?[^#\\]*)?(?:#[^\\]*)?)$/i);
  if (!match) return '';
  const authority = match[1];
  const rest = match[2] || '/';
  if (authority.indexOf('@') !== -1) return '';
  let hostPart = authority;
  const colonIdx = authority.indexOf(':');
  if (colonIdx !== -1) {
    if (authority.slice(colonIdx + 1) !== '443') return '';
    hostPart = authority.slice(0, colonIdx);
  }
  const host = hostPart.toLowerCase();
  if (!host || host.length > 253 || !RFC1123_HOST_RE.test(host)) return '';
  const isPortal = Boolean(ALLOWED_PORTAL_HOSTS[host]);
  const isGov = allowGovVn === true && host.length > 7 && host.slice(-7) === '.gov.vn';
  if (!isPortal && !isGov) return '';
  const normalizedRest = rest.charAt(0) === '/' ? rest : '/' + rest;
  return 'https://' + host + normalizedRest;
}

function sanitizeDvcqgUrl_(url) {
  const safe = sanitizeAllowedExternalUrl_(url, false);
  if (!safe || safe.indexOf('https://dichvucong.gov.vn/') !== 0) return '';
  return safe;
}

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
    .replace(/\bBearer\s+[^\s"',;}\]]+/gi, 'Bearer [REDACTED]')
    .replace(/\bdos_(?:sk|pk|whsec)_[A-Za-z0-9_.-]{4,}/g, 'dos_sk_[REDACTED]')
    .replace(/\bwhsec_[A-Za-z0-9_.-]{4,}/g, 'whsec_[REDACTED]')
    .replace(
      /\b(DOS_API_KEY|x-api-key|api_key|apiKey|authorization|access_token|refresh_token|client_secret)\s*([:=])\s*("[^"]*"|'[^']*'|[^\s"',;}\]]+)/gi,
      function (_m, k, sep) {
        return k + sep + ' [REDACTED]';
      }
    )
    .replace(
      /"(DOS_API_KEY|dos_api_key|api_key|apiKey|authorization|x-api-key|secret|client_secret|webhook_secret|access_token|refresh_token|token|password)"\s*:\s*"[^"]*"/gi,
      function (_m, k) {
        return '"' + k + '":"[REDACTED]"';
      }
    );
}

function escapeCardText_(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .slice(0, 4000)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function callDosLawApi_(method, path, bodyPayload, queryParams) {
  const keyInfo = getConfiguredApiKey_();
  if (!keyInfo.key) {
    return {
      ok: false,
      message: 'Lỗi cấu hình: Chưa thiết lập DOS_API_KEY (nhập trên thẻ Homepage hoặc Script Properties).',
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
    if (qs) url += '?' + qs;
  }

  try {
    assertAllowedApiUrl_(url);
  } catch (urlErr) {
    return {
      ok: false,
      message: 'SSRF guard: ' + redactSecrets_(String(urlErr && urlErr.message ? urlErr.message : urlErr), [keyInfo.key]),
    };
  }

  const secretList = [keyInfo.key];
  const reqId = 'gmail-addon-' + Utilities.getUuid();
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
      message: 'Lỗi kết nối api.dos.ai: ' + redactSecrets_(String(err && err.message ? err.message : err), secretList),
    };
  }

  const status = response.getResponseCode();
  if (status >= 300 && status < 400) {
    return {
      ok: false,
      message: 'SSRF guard: Blocked unexpected HTTP ' + status + ' redirect from API endpoint.',
    };
  }

  const rawText = response.getContentText() || '';
  let parsed = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch (_e) {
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
  const errCode = redactSecrets_(errObj.code ? String(errObj.code) : 'HTTP_' + status, secretList);
  const errMsg = redactSecrets_(errObj.message ? String(errObj.message) : '', secretList);
  return {
    ok: false,
    message: 'Lỗi API HTTP ' + status + ' (' + errCode + ')' + (errMsg ? ': ' + errMsg : '') + ' [Request-Id: ' + reqId + ']',
  };
}
