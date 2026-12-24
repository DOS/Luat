/**
 * DOS Law Google Sheets Add-on Formulas (api.dos.ai/v1/law)
 *
 * Setup:
 *   1. Extensions -> Apps Script -> paste this file as Code.gs
 *   2. Project Settings -> Script Properties -> add key: DOS_API_KEY = dos_sk_...
 *   3. Use in cells:
 *      =LUAT_TRA_CUU("hóa đơn điện tử từ máy tính tiền", "tax,einvoice", 3)
 *      =LUAT_HIEU_LUC("vn/nd/2020/123-nd-cp/art-10", "2026-07-01")
 *      =LUAT_XAC_MINH("Điều 10 Nghị định 123/2020/NĐ-CP")
 *      =DOS_LAW_TEMPLATES("hợp đồng lao động", "curated_contract", "labor", "2026-07-01")
 *      =DOS_LAW_CONTRACT_DOCX("curated:hdld-xac-dinh-thoi-han", "2026-07-01")
 *      =DOS_LAW_HS_TARIFF("0901.21.10", "EVFTA", "2026-01-01")
 *      =DOS_LAW_HS_SEARCH("cà phê", 10)
 *      =DOS_LAW_HS_SEARCH("cà phê", "09", "EVFTA", "2026-01-01", 10)
 *      =DOS_LAW_HS_DETAIL("0901.21.10", "", "2026-01-01")
 *      =DOS_LAW_HS_CALCULATE("09012110", 10000, "USD", 25500, "EVFTA", "2026-01-01")
 *      =DOS_LAW_TTHC("2.002043", "2026-01-01")
 *      =DOS_LAW_TTHC_SEARCH("đăng ký khai sinh", 10)
 *      =DOS_LAW_PROCEDURES("đăng ký doanh nghiệp", "province", "", "", TRUE, 10)
 *      =DOS_LAW_PROCEDURE_DETAIL("2.002043", "2026-01-01")
 *
 * Disclaimer: Not legal advice, not tax advice, and not professional advice.
 * Miễn trừ trách nhiệm: Không phải tư vấn pháp lý, không phải tư vấn thuế và không phải tư vấn chuyên môn.
 *
 * Security: API key is read exclusively from Script Properties (DOS_API_KEY),
 * never hardcoded, cached only per healthy derived response (10-minute TTL;
 * degraded / Cache-Control: no-store and error responses are NEVER cached), and
 * masked in any error output. External URLs are strictly restricted to
 * https://api.dos.ai/v1/law, https://dichvucong.gov.vn/ (for DVCQG TTHC), or
 * verified Vietnamese government portals (*.gov.vn, vbpl.vn, quochoi.vn) / pinned
 * api.dos.ai curated .docx paths, and all cell outputs are neutralized against
 * spreadsheet formula injection.
 *
 * @license Apache-2.0
 */

const DOS_LAW_ORIGIN = 'https://api.dos.ai';
const DOS_LAW_BASE_URL = DOS_LAW_ORIGIN + '/v1/law';
const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';
const CACHE_TTL_SECONDS = 600; // 10 minutes
const MAX_CACHE_VALUE_CHARS = 90000;
const MAX_URL_LENGTH = 2048;

const EFFECTIVENESS_STATUS_VI = {
  effective: 'Còn hiệu lực',
  valid: 'Còn hiệu lực',
  amended: 'Sửa đổi một phần',
  expired: 'Hết hiệu lực',
  not_yet_effective: 'Chưa có hiệu lực',
};

const TEMPLATE_SOURCE_FILTERS = ['all', 'curated_contract', 'procedure', 'appendix'];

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
const HS_PREFERENTIAL_FTA_REGIMES = [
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

const PROCEDURE_LEVELS = ['ministry', 'province', 'ward'];
const PROCEDURE_CODE_OR_SLUG_RE = /^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;
const PROCEDURE_DRIFT_SEVERITY_VI = {
  expired: 'Hết hiệu lực',
  partially_repealed: 'Bãi bỏ một phần',
  amended: 'Đã sửa đổi',
  not_yet_effective: 'Chưa có hiệu lực',
};

const NON_ADVICE_DISCLAIMER =
  'Not legal advice, not tax advice, and not professional advice.';
const NON_ADVICE_DISCLAIMER_VI =
  'Không phải tư vấn pháp lý, không phải tư vấn thuế và không phải tư vấn chuyên môn.';
const NON_ADVICE_DISCLAIMER_BILINGUAL =
  NON_ADVICE_DISCLAIMER + ' ' + NON_ADVICE_DISCLAIMER_VI;
const DEGRADED_RESPONSE_WARNING =
  'Cảnh báo: Phản hồi API đang ở trạng thái suy giảm (degraded / Cache-Control: no-store); kết quả tạm thời không được lưu cache.';

const HS_CODE_DIGITS_RE = /^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/;
const HS_CODE_GROUPED_RE = /^(?:[0-9]{2}|[0-9]{4}(?:[.\s]?[0-9]{2}){0,2})$/;
const HS_CHAPTER_RE = /^[0-9]{2}$/;

const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TEMPLATE_ID_RE = /^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$/;
const DOCX_DOWNLOAD_PATH_RE =
  /^\/v1\/law\/templates\/curated:[a-z0-9]+(?:-[a-z0-9]+)*\/docx$/;

const VERDICT_LABELS_VI = {
  supported: 'Hợp lệ (Có căn cứ)',
  partially_supported: 'Hỗ trợ một phần (Cần kiểm tra thêm)',
  contradicted: 'Mâu thuẫn với văn bản gốc',
  not_found: 'Không tìm thấy căn cứ',
  expired: 'Hết hiệu lực tại mốc ngày tra cứu',
};

/**
 * Tra cứu văn bản quy phạm pháp luật Việt Nam qua https://api.dos.ai/v1/law/search.
 *
 * @param {string} query Câu hỏi pháp lý hoặc từ khóa cần tra cứu.
 * @param {string=} domains Danh sách lĩnh vực cách nhau bởi dấu phẩy (vd: "tax,einvoice").
 * @param {number=} limit Số lượng trích dẫn tối đa trả về (1..50, mặc định 3).
 * @return {string} Danh sách trích dẫn có căn cứ kèm Canonical URI và nguồn chính thức.
 * @customfunction
 */
function LUAT_TRA_CUU(query, domains, limit) {
  const cleanQuery = normalizeCellString_(query);
  if (!cleanQuery) {
    return '';
  }

  const parsedDomains = parseDomainsArg_(domains);
  const parsedLimit = parseLimitArg_(limit, 3);

  const payload = {
    query: cleanQuery.slice(0, 1000),
    limit: parsedLimit,
  };
  if (parsedDomains.length > 0) {
    payload.domains = parsedDomains;
  }

  const cacheKey = buildCacheKey_('search', payload);
  const cached = getCachedString_(cacheKey);
  if (cached !== null) {
    return cached;
  }

  const apiResult = callDosLawApi_('POST', '/search', payload);
  if (!apiResult.ok) {
    return apiResult.message;
  }

  const pack = apiResult.data || {};
  const evidence = Array.isArray(pack.evidence) ? pack.evidence : [];
  const warnings = Array.isArray(pack.warnings) ? pack.warnings : [];

  if (pack.confidence === 'insufficient_evidence' || evidence.length === 0) {
    const warnSuffix = warnings.length > 0 ? '\nLưu ý: ' + warnings.join(' | ') : '';
    const degradedSuffix = apiResult.degraded ? '\n' + DEGRADED_RESPONSE_WARNING : '';
    const emptyMsg =
      'Không đủ căn cứ pháp lý xác thực cho truy vấn này.' + warnSuffix + degradedSuffix;
    putCachedIfEligible_(cacheKey, emptyMsg, apiResult);
    return emptyMsg;
  }

  const lines = [];
  for (let i = 0; i < evidence.length; i += 1) {
    const item = evidence[i] || {};
    const statusVi =
      EFFECTIVENESS_STATUS_VI[item.effectiveness_at_date] ||
      item.effectiveness_at_date ||
      'Chưa rõ';
    const range = Array.isArray(item.valid_range) ? item.valid_range : [null, null];
    const rangeText = (range[0] || '...') + ' → ' + (range[1] || 'hiện tại');
    const heading = item.breadcrumb || item.title || '';
    const snippet = normalizeCellString_(item.excerpt || '').slice(0, 220);

    let entry =
      '[' + (i + 1) + '] ' + (item.doc_number || 'N/A') +
      (heading ? ' — ' + heading : '') +
      ' | ' + statusVi + ' (' + rangeText + ')' +
      ' | URI: ' + (item.node_uri || '') +
      ' | Nguồn: ' + (item.official_url || '');
    if (snippet) {
      entry += '\n    Trích: ' + snippet + (item.excerpt && item.excerpt.length > 220 ? '...' : '');
    }
    lines.push(entry);
  }

  if (evidence.some(function (item) { return item && item.quality_tier === 'silver'; })) {
    warnings.push('Có nguồn mức silver: khuyến nghị đối chiếu văn bản gốc.');
  }
  if (apiResult.degraded) {
    warnings.push(DEGRADED_RESPONSE_WARNING);
  }
  if (warnings.length > 0) {
    lines.push('Lưu ý: ' + warnings.join(' | '));
  }

  const formatted = lines.join('\n');
  putCachedIfEligible_(cacheKey, formatted, apiResult);
  return formatted;
}

/**
 * Kiểm tra trạng thái hiệu lực theo thời điểm qua https://api.dos.ai/v1/law/effectiveness.
 * Chấp nhận Canonical URI (vd: vn/nd/2020/123-nd-cp/art-10) hoặc số hiệu/trích dẫn văn bản.
 *
 * @param {string} uriOrCitation Canonical URI hoặc số hiệu/trích dẫn văn bản (vd: "123/2020/NĐ-CP").
 * @param {(string|Date)=} asOfDate Mốc ngày kiểm tra hiệu lực (YYYY-MM-DD, mặc định hôm nay).
 * @return {string} Trạng thái hiệu lực tiếng Việt và chi tiết sửa đổi/khoảng hiệu lực.
 * @customfunction
 */
function LUAT_HIEU_LUC(uriOrCitation, asOfDate) {
  const target = normalizeCellString_(uriOrCitation);
  if (!target) {
    return '';
  }

  const dateInfo = normalizeDateArg_(asOfDate);
  if (!dateInfo.ok) {
    return dateInfo.message;
  }
  const dateStr = dateInfo.value;

  const cacheKey = buildCacheKey_('effectiveness', {
    target: target,
    as_of_date: dateStr,
  });
  const cached = getCachedString_(cacheKey);
  if (cached !== null) {
    return cached;
  }

  let resolvedUri = target;
  let preVerifyNote = '';
  let anyDegraded = false;

  if (!isCanonicalUri_(target)) {
    const parsed = parseCitationString_(target);
    const verifyRes = callDosLawApi_('POST', '/citations/verify', {
      claim_text: parsed.claimText,
      cited_doc_number: parsed.citedDocNumber,
      ...(parsed.citedArticle ? { cited_article: parsed.citedArticle } : {}),
      as_of_date: dateStr,
    });
    if (!verifyRes.ok) {
      return verifyRes.message;
    }
    if (verifyRes.degraded) {
      anyDegraded = true;
    }

    const vData = verifyRes.data || {};
    const vEvidence =
      vData.evidence_pack && Array.isArray(vData.evidence_pack.evidence)
        ? vData.evidence_pack.evidence
        : [];
    if (vEvidence.length === 0 || !vEvidence[0].node_uri) {
      const notFoundMsg =
        'Không tìm thấy căn cứ/URI cho "' +
        target +
        '" tại ngày ' +
        dateStr +
        '.' +
        (anyDegraded ? ' | ' + DEGRADED_RESPONSE_WARNING : '');
      putCachedIfEligible_(cacheKey, notFoundMsg, verifyRes);
      return notFoundMsg;
    }
    resolvedUri = vEvidence[0].node_uri;
    preVerifyNote = vEvidence[0].doc_number ? ' (' + vEvidence[0].doc_number + ')' : '';
  }

  const effRes = callDosLawApi_('POST', '/effectiveness', {
    doc_uri_or_node_uri: resolvedUri,
    as_of_date: dateStr,
  });
  if (!effRes.ok) {
    return effRes.message;
  }

  const eff = effRes.data || {};
  const statusVi =
    EFFECTIVENESS_STATUS_VI[eff.effectiveness_status] ||
    eff.effectiveness_status ||
    'Không xác định';

  const parts = [statusVi + ' (mốc ' + (eff.as_of_date || dateStr) + ')' + preVerifyNote];
  if (Array.isArray(eff.valid_range) && eff.valid_range.length === 2) {
    parts.push('Khoảng hiệu lực: ' + (eff.valid_range[0] || '...') + ' → ' + (eff.valid_range[1] || 'hiện tại'));
  }
  parts.push('URI: ' + (eff.uri || resolvedUri));

  if (Array.isArray(eff.modifying_edges) && eff.modifying_edges.length > 0) {
    const edgesSummary = eff.modifying_edges
      .slice(0, 3)
      .map(function (edge) {
        return (edge.relation_type || 'modified_by') + ': ' + (edge.source_node_uri || '') +
          (edge.effective_from ? ' (' + edge.effective_from + ')' : '');
      })
      .join('; ');
    parts.push('Văn bản tác động: ' + edgesSummary);
  }

  if (Array.isArray(eff.warnings) && eff.warnings.length > 0) {
    parts.push('Lưu ý: ' + eff.warnings.join(' | '));
  }
  const combinedDegraded = anyDegraded || Boolean(effRes.degraded);
  if (combinedDegraded) {
    parts.push(DEGRADED_RESPONSE_WARNING);
  }

  const formatted = parts.join(' | ');
  putCachedIfEligible_(cacheKey, formatted, { ok: effRes.ok, degraded: combinedDegraded });
  return formatted;
}

/**
 * Xác minh trích dẫn pháp lý chống bịa đặt qua https://api.dos.ai/v1/law/citations/verify.
 *
 * @param {string} citation Trích dẫn cần xác minh (vd: "Điều 10 Nghị định 123/2020/NĐ-CP").
 * @param {(string|Date)=} asOfDate Mốc ngày xác minh tùy chọn (YYYY-MM-DD).
 * @return {string} Kết luận xác minh tiếng Việt kèm Canonical URI và nguồn chính thức.
 * @customfunction
 */
function LUAT_XAC_MINH(citation, asOfDate) {
  const cleanCitation = normalizeCellString_(citation);
  if (!cleanCitation) {
    return '';
  }

  let dateStr = '';
  if (asOfDate !== undefined && asOfDate !== null && String(asOfDate).trim() !== '') {
    const dateInfo = normalizeDateArg_(asOfDate);
    if (!dateInfo.ok) {
      return dateInfo.message;
    }
    dateStr = dateInfo.value;
  }

  const cacheKey = buildCacheKey_('verify', {
    citation: cleanCitation,
    as_of_date: dateStr,
  });
  const cached = getCachedString_(cacheKey);
  if (cached !== null) {
    return cached;
  }

  let citedDocNumber = '';
  let citedArticle = '';
  let claimText = cleanCitation;
  let anyDegraded = false;

  if (isCanonicalUri_(cleanCitation)) {
    const articleRes = callDosLawApi_('GET', '/article', null, {
      node_uri: cleanCitation,
      ...(dateStr ? { as_of_date: dateStr } : {}),
    });
    if (!articleRes.ok) {
      return articleRes.message;
    }
    if (articleRes.degraded) {
      anyDegraded = true;
    }
    const artEv =
      articleRes.data &&
      articleRes.data.evidence_pack &&
      Array.isArray(articleRes.data.evidence_pack.evidence)
        ? articleRes.data.evidence_pack.evidence
        : [];
    if (artEv.length === 0 || !artEv[0].doc_number) {
      const notFoundUri =
        'Không tìm thấy căn cứ cho Canonical URI: ' +
        cleanCitation +
        (anyDegraded ? ' | ' + DEGRADED_RESPONSE_WARNING : '');
      putCachedIfEligible_(cacheKey, notFoundUri, articleRes);
      return notFoundUri;
    }
    citedDocNumber = artEv[0].doc_number;
    claimText = artEv[0].excerpt || cleanCitation;
  } else {
    const parsed = parseCitationString_(cleanCitation);
    citedDocNumber = parsed.citedDocNumber;
    citedArticle = parsed.citedArticle;
    claimText = parsed.claimText;
  }

  const verifyPayload = {
    claim_text: claimText.slice(0, 4000),
    cited_doc_number: citedDocNumber.slice(0, 128),
  };
  if (citedArticle) {
    verifyPayload.cited_article = citedArticle.slice(0, 128);
  }
  if (dateStr) {
    verifyPayload.as_of_date = dateStr;
  }

  const verifyRes = callDosLawApi_('POST', '/citations/verify', verifyPayload);
  if (!verifyRes.ok) {
    return verifyRes.message;
  }

  const res = verifyRes.data || {};
  const verdictVi = VERDICT_LABELS_VI[res.verdict] || res.verdict || 'Chưa rõ';
  const evidence =
    res.evidence_pack && Array.isArray(res.evidence_pack.evidence)
      ? res.evidence_pack.evidence
      : [];
  const top = evidence[0] || {};
  const warnings =
    res.evidence_pack && Array.isArray(res.evidence_pack.warnings)
      ? res.evidence_pack.warnings
      : [];

  const effText =
    res.effective_on_date === true
      ? 'Còn hiệu lực'
      : res.effective_on_date === false
      ? 'Không còn hiệu lực'
      : 'Chưa xác định hiệu lực';

  const parts = [
    verdictVi,
    'Tồn tại: ' + (res.citation_exists ? 'Có' : 'Không'),
    'Hiệu lực: ' + effText,
  ];
  if (top.node_uri) {
    parts.push('URI: ' + top.node_uri);
  }
  if (top.official_url) {
    parts.push('Nguồn: ' + top.official_url);
  }
  if (warnings.length > 0) {
    parts.push('Lưu ý: ' + warnings.join(' | '));
  }
  const combinedDegraded = anyDegraded || Boolean(verifyRes.degraded);
  if (combinedDegraded) {
    parts.push(DEGRADED_RESPONSE_WARNING);
  }

  const formatted = parts.join(' | ');
  putCachedIfEligible_(cacheKey, formatted, { ok: verifyRes.ok, degraded: combinedDegraded });
  return formatted;
}

/**
 * Tra cứu danh mục biểu mẫu pháp lý nhà nước (.gov.vn) và hợp đồng mẫu biên soạn (.docx)
 * qua GET https://api.dos.ai/v1/law/templates.
 *
 * @param {string=} query Từ khóa hoặc mã biểu mẫu cần tìm (vd: "hợp đồng lao động", "01/GTGT").
 * @param {string=} sourceType Lọc nguồn biểu mẫu: "all", "curated_contract", "procedure", hoặc "appendix".
 * @param {string=} domain Lọc lĩnh vực pháp lý (vd: "labor", "tax", "enterprise").
 * @param {(string|Date)=} asOfDate Mốc ngày kiểm tra hiệu lực tùy chọn (YYYY-MM-DD).
 * @return {Array<Array<string>>|string} Bảng kết quả gồm: ID, Tiêu đề, Mã mẫu, Nguồn, Hiệu lực, Liên kết tải xác thực.
 * @customfunction
 */
function DOS_LAW_TEMPLATES(query, sourceType, domain, asOfDate) {
  const cleanQuery = normalizeCellString_(query).slice(0, 200);
  const cleanSourceType = normalizeCellString_(sourceType).toLowerCase() || 'all';
  if (TEMPLATE_SOURCE_FILTERS.indexOf(cleanSourceType) === -1) {
    return escapeSpreadsheetFormula_(
      'Lỗi tham số sourceType: Chỉ chấp nhận "all", "curated_contract", "procedure", hoặc "appendix".'
    );
  }

  const cleanDomain = normalizeCellString_(domain).slice(0, 160);
  let dateStr = '';
  if (asOfDate !== undefined && asOfDate !== null && String(asOfDate).trim() !== '') {
    const dateInfo = normalizeDateArg_(asOfDate);
    if (!dateInfo.ok) {
      return escapeSpreadsheetFormula_(dateInfo.message);
    }
    dateStr = dateInfo.value;
  }

  const queryParams = {
    source_type: cleanSourceType,
    limit: 20,
  };
  if (cleanQuery) {
    queryParams.q = cleanQuery;
  }
  if (cleanDomain) {
    queryParams.domain = cleanDomain;
  }
  if (dateStr) {
    queryParams.as_of_date = dateStr;
  }

  const cacheKey = buildCacheKey_('templates', queryParams);
  const cached = getCachedString_(cacheKey);
  if (cached !== null) {
    try {
      const parsedCache = JSON.parse(cached);
      if (Array.isArray(parsedCache)) {
        return parsedCache;
      }
    } catch (_cacheErr) {
      // Fall through to live fetch on corrupted cache entry
    }
  }

  const apiResult = callDosLawApi_('GET', '/templates', null, queryParams);
  if (!apiResult.ok) {
    return escapeSpreadsheetFormula_(apiResult.message);
  }

  const data = apiResult.data || {};
  const items = Array.isArray(data.items) ? data.items : [];
  const header = [
    'ID',
    'Tiêu đề biểu mẫu',
    'Mã mẫu',
    'Loại nguồn',
    'Trạng thái hiệu lực',
    'Liên kết tải xác thực (.gov.vn / .docx)',
  ];

  if (items.length === 0) {
    const emptyRows = [header, ['', 'Không tìm thấy biểu mẫu pháp lý phù hợp.', '', '', '', '']];
    putCachedIfEligible_(cacheKey, JSON.stringify(emptyRows), apiResult);
    return emptyRows;
  }

  const rows = [header];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i] || {};
    const id = item.id ? String(item.id) : '';
    const title = item.title ? String(item.title) : '';
    const formCode = item.form_code ? String(item.form_code) : '';
    const sourceTypeRaw = item.source_type ? String(item.source_type) : '';
    const statusRaw = item.effectiveness_status ? String(item.effectiveness_status) : '';
    const statusVi = EFFECTIVENESS_STATUS_VI[statusRaw] || statusRaw || 'Chưa rõ';

    let verifiedUrl = '';
    if (sourceTypeRaw === 'curated_contract') {
      verifiedUrl = resolvePinnedDocxUrl_(item.docx_download_path);
    }
    if (!verifiedUrl) {
      verifiedUrl =
        sanitizeOfficialGovDownloadUrl_(item.download_url) ||
        sanitizeOfficialGovDownloadUrl_(item.source_url) ||
        '';
    }

    rows.push([
      escapeSpreadsheetFormula_(id),
      escapeSpreadsheetFormula_(title),
      escapeSpreadsheetFormula_(formCode),
      escapeSpreadsheetFormula_(sourceTypeRaw),
      escapeSpreadsheetFormula_(statusVi),
      escapeSpreadsheetFormula_(verifiedUrl),
    ]);
  }

  putCachedIfEligible_(cacheKey, JSON.stringify(rows), apiResult);
  return rows;
}

/**
 * Tra cứu chi tiết hợp đồng mẫu biên soạn (.docx) theo ID `curated:<slug>`
 * qua GET https://api.dos.ai/v1/law/templates/{id}.
 *
 * @param {string} curatedId Mã hợp đồng mẫu dạng `curated:<slug>` (vd: "curated:hdld-xac-dinh-thoi-han").
 * @param {(string|Date)=} asOfDate Mốc ngày kiểm tra hiệu lực tùy chọn (YYYY-MM-DD).
 * @return {Array<Array<string>>|string} Bảng thông tin gồm tiêu đề, ngôn ngữ, biến cần điền, lưu ý tuân thủ và URL tải .docx xác thực.
 * @customfunction
 */
function DOS_LAW_CONTRACT_DOCX(curatedId, asOfDate) {
  const cleanId = normalizeCellString_(curatedId);
  if (!isValidCuratedTemplateId_(cleanId)) {
    return escapeSpreadsheetFormula_(
      'Lỗi tham số curatedId: Phải có dạng "curated:<slug>" chữ thường gạch nối (độ dài 9..128, vd: curated:hdld-xac-dinh-thoi-han).'
    );
  }

  let dateStr = '';
  if (asOfDate !== undefined && asOfDate !== null && String(asOfDate).trim() !== '') {
    const dateInfo = normalizeDateArg_(asOfDate);
    if (!dateInfo.ok) {
      return escapeSpreadsheetFormula_(dateInfo.message);
    }
    dateStr = dateInfo.value;
  }

  const queryParams = dateStr ? { as_of_date: dateStr } : null;
  const cacheKey = buildCacheKey_('contract_docx', { id: cleanId, as_of_date: dateStr });
  const cached = getCachedString_(cacheKey);
  if (cached !== null) {
    try {
      const parsedCache = JSON.parse(cached);
      if (Array.isArray(parsedCache)) {
        return parsedCache;
      }
    } catch (_cacheErr) {
      // Fall through to live fetch
    }
  }

  const apiResult = callDosLawApi_(
    'GET',
    '/templates/' + encodeURIComponent(cleanId),
    null,
    queryParams
  );
  if (!apiResult.ok) {
    return escapeSpreadsheetFormula_(apiResult.message);
  }

  const detail = apiResult.data || {};
  const title = detail.title ? String(detail.title) : '';
  const language = detail.language ? String(detail.language) : 'vi';
  const statusRaw = detail.effectiveness_status ? String(detail.effectiveness_status) : '';
  const statusVi = EFFECTIVENESS_STATUS_VI[statusRaw] || statusRaw || 'Chưa rõ';

  const placeholders = Array.isArray(detail.placeholders)
    ? detail.placeholders.map(function (p) { return String(p || '').trim(); }).filter(Boolean)
    : [];
  const placeholdersSummary =
    placeholders.length > 0
      ? placeholders.length + ' biến: ' + placeholders.slice(0, 15).join(', ') +
        (placeholders.length > 15 ? ', ...' : '')
      : 'Không có biến cần điền';

  const complianceNotes = Array.isArray(detail.compliance_notes)
    ? detail.compliance_notes.map(function (n) { return String(n || '').trim(); }).filter(Boolean)
    : [];
  const complianceText =
    complianceNotes.length > 0 ? complianceNotes.join(' | ') : 'Không có lưu ý bổ sung';

  const docxUrl = resolvePinnedDocxUrl_(detail.docx_download_path);
  const rows = [
    ['Trường thông tin', 'Giá trị'],
    ['ID hợp đồng mẫu', escapeSpreadsheetFormula_(detail.id ? String(detail.id) : cleanId)],
    ['Tiêu đề', escapeSpreadsheetFormula_(title)],
    ['Ngôn ngữ', escapeSpreadsheetFormula_(language)],
    ['Trạng thái hiệu lực', escapeSpreadsheetFormula_(statusVi)],
    ['Biến cần điền (placeholders)', escapeSpreadsheetFormula_(placeholdersSummary)],
    ['Lưu ý tuân thủ (compliance_notes)', escapeSpreadsheetFormula_(complianceText)],
    ['Liên kết tải .docx xác thực', escapeSpreadsheetFormula_(docxUrl)],
  ];

  putCachedIfEligible_(cacheKey, JSON.stringify(rows), apiResult);
  return rows;
}

/**
 * Chuẩn hóa và kiểm tra chặt mã HS Việt Nam (2, 4, 6 hoặc 8 chữ số; cho phép dấu chấm/khoảng trắng).
 * Từ chối ký tự lạ, đường dẫn hoặc mã thiếu số 0 ở đầu để tránh sai mã hàng hóa.
 *
 * @param {string|number} rawCode Mã HS đầu vào (vd: "09012110" hoặc "0901.21.10").
 * @return {{ok: boolean, value?: string, message?: string}} Kết quả chuẩn hóa.
 */
function normalizeHsCodeInput(rawCode) {
  const cleaned = normalizeCellString_(rawCode);
  if (!cleaned) {
    return {
      ok: false,
      message: 'Lỗi mã HS: Vui lòng nhập mã HS gồm 2, 4, 6 hoặc 8 chữ số (vd: "09012110" hoặc "0901.21.10").',
    };
  }
  if (!/^[0-9.\s]+$/.test(cleaned)) {
    return {
      ok: false,
      message: 'Lỗi mã HS: Chỉ chấp nhận chữ số, dấu chấm hoặc khoảng trắng (vd: "0901.21.10").',
    };
  }
  if (!HS_CODE_GROUPED_RE.test(cleaned)) {
    return {
      ok: false,
      message:
        'Lỗi mã HS: Định dạng nhóm chữ số không hợp lệ (vd: "09", "0901", "0901.21", "0901.21.10"). Lưu ý định dạng ô là Văn bản (Text) để tránh mất số 0 ở đầu hoặc chuyển thành số thập phân.',
    };
  }
  const digits = cleaned.replace(/[.\s]+/g, '');
  if (!HS_CODE_DIGITS_RE.test(digits)) {
    return {
      ok: false,
      message:
        'Lỗi mã HS: Phải gồm đúng 2, 4, 6 hoặc 8 chữ số (vd: "09012110"). Lưu ý định dạng ô là Văn bản (Text) để giữ số 0 ở đầu.',
    };
  }
  return { ok: true, value: digits };
}

/**
 * Tra cứu danh mục mã HS Việt Nam và tóm tắt thuế suất MFN / FTA ưu đãi nhất
 * qua GET https://api.dos.ai/v1/law/hs-codes.
 * Hỗ trợ cả dạng gọn `=DOS_LAW_HS_SEARCH(query, limit)` và dạng đầy đủ
 * `=DOS_LAW_HS_SEARCH(query, chapter, regime, asOfDate, limit)`.
 * Not legal advice, not tax advice, and not professional advice.
 *
 * @param {string=} query Từ khóa mô tả hàng hóa hoặc tiền tố mã HS (vd: "cà phê", "0901").
 * @param {(string|number)=} chapter Chương HS 2 chữ số (vd: "09") hoặc số lượng limit (1..50) khi gọi 2 tham số `=DOS_LAW_HS_SEARCH(query, limit)`.
 * @param {string=} regime Biểu thuế lọc tùy chọn (21 biểu thuế chuẩn: MFN, EVFTA, ATIGA, CPTPP, ...).
 * @param {(string|Date)=} asOfDate Mốc ngày kiểm tra thuế suất tùy chọn (YYYY-MM-DD, múi giờ Asia/Ho_Chi_Minh).
 * @param {number=} limit Số lượng kết quả tối đa (1..50, mặc định 10).
 * @return {Array<Array<string>>|string} Bảng kết quả mã HS, thuế MFN và FTA tốt nhất.
 * @customfunction
 */
function DOS_LAW_HS_SEARCH(query, chapter, regime, asOfDate, limit) {
  const cleanQuery = normalizeCellString_(query).slice(0, 200);
  let effectiveChapterArg = chapter;
  let effectiveLimitArg = limit;
  if (
    typeof chapter === 'number' &&
    regime === undefined &&
    asOfDate === undefined &&
    limit === undefined
  ) {
    if (Number.isInteger(chapter) && chapter >= 1 && chapter <= 50) {
      effectiveChapterArg = '';
      effectiveLimitArg = chapter;
    } else {
      return escapeSpreadsheetFormula_(
        'Lỗi tham số thứ 2 ("' +
          String(chapter) +
          '"): Dạng rút gọn DOS_LAW_HS_SEARCH(query, limit) chỉ chấp nhận số nguyên limit từ 1..50. Nếu muốn lọc theo chương HS 2 chữ số, vui lòng truyền chuỗi văn bản (vd: DOS_LAW_HS_SEARCH("máy", "84")).'
      );
    }
  }
  const cleanChapter = normalizeCellString_(effectiveChapterArg);
  const cleanRegime = normalizeCellString_(regime).toUpperCase();

  if (!cleanQuery && !cleanChapter && !cleanRegime) {
    return '';
  }

  if (cleanChapter && !HS_CHAPTER_RE.test(cleanChapter)) {
    return escapeSpreadsheetFormula_(
      'Lỗi tham số chapter: Chương HS phải gồm đúng 2 chữ số (00..99, vd: "09").'
    );
  }
  if (cleanRegime && HS_TARIFF_REGIMES.indexOf(cleanRegime) === -1) {
    return escapeSpreadsheetFormula_(
      'Lỗi tham số regime: Biểu thuế không hợp lệ ("' + cleanRegime + '"). Chỉ chấp nhận 21 biểu thuế chuẩn (MFN, EVFTA, ATIGA, CPTPP, ...).'
    );
  }

  let dateStr = '';
  if (asOfDate !== undefined && asOfDate !== null && String(asOfDate).trim() !== '') {
    const dateInfo = normalizeDateArg_(asOfDate);
    if (!dateInfo.ok) {
      return escapeSpreadsheetFormula_(dateInfo.message);
    }
    dateStr = dateInfo.value;
  }

  const parsedLimit = parseLimitArg_(effectiveLimitArg, 10);
  const queryParams = { limit: parsedLimit };
  if (cleanQuery) queryParams.q = cleanQuery;
  if (cleanChapter) queryParams.chapter = cleanChapter;
  if (cleanRegime) queryParams.regime = cleanRegime;
  if (dateStr) queryParams.as_of = dateStr;

  const cacheKey = buildCacheKey_('hs_search', queryParams);
  const cached = getCachedString_(cacheKey);
  if (cached !== null) {
    try {
      const parsedCache = JSON.parse(cached);
      if (Array.isArray(parsedCache)) {
        return parsedCache;
      }
    } catch (_cacheErr) {
      // Fall through to live fetch
    }
  }

  const apiResult = callDosLawApi_('GET', '/hs-codes', null, queryParams);
  if (!apiResult.ok) {
    return escapeSpreadsheetFormula_(apiResult.message);
  }

  const data = apiResult.data || {};
  if (!Array.isArray(data.items)) {
    return escapeSpreadsheetFormula_(
      'Lỗi phản hồi API: Phản hồi /hs-codes không hợp lệ (thiếu mảng items).'
    );
  }
  const items = data.items;
  const header = [
    'Mã HS',
    'Mã định dạng',
    'Mô tả hàng hóa (VI)',
    'ĐVT',
    'Thuế MFN',
    'FTA ưu đãi nhất',
    'Thuế FTA',
    'C/O Form',
    'Nguồn pháp lý',
  ];

  if (items.length === 0) {
    const emptyRows = [
      header,
      [
        '',
        '',
        'Không tìm thấy mã HS phù hợp.' +
          (apiResult.degraded ? ' ' + DEGRADED_RESPONSE_WARNING : ''),
        '',
        '',
        '',
        '',
        '',
        '',
      ],
    ];
    putCachedIfEligible_(cacheKey, JSON.stringify(emptyRows), apiResult);
    return emptyRows;
  }

  const rows = [header];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i] || {};
    const mfnText =
      item.mfn_rate_text ||
      (item.mfn_rate_pct !== null && item.mfn_rate_pct !== undefined ? String(item.mfn_rate_pct) + '%' : '');
    const bestFtaText =
      item.best_fta_rate_text ||
      (item.best_fta_rate_pct !== null && item.best_fta_rate_pct !== undefined
        ? String(item.best_fta_rate_pct) + '%'
        : '');
    rows.push([
      escapeSpreadsheetFormula_(item.code ? String(item.code) : ''),
      escapeSpreadsheetFormula_(item.code_formatted ? String(item.code_formatted) : ''),
      escapeSpreadsheetFormula_(item.description_vi ? String(item.description_vi) : ''),
      escapeSpreadsheetFormula_(item.unit_vi ? String(item.unit_vi) : ''),
      escapeSpreadsheetFormula_(mfnText),
      escapeSpreadsheetFormula_(item.best_fta_regime ? String(item.best_fta_regime) : ''),
      escapeSpreadsheetFormula_(bestFtaText),
      escapeSpreadsheetFormula_(item.best_fta_co_form ? String(item.best_fta_co_form) : ''),
      escapeSpreadsheetFormula_(item.source_doc_uri ? String(item.source_doc_uri) : ''),
    ]);
  }
  if (apiResult.degraded) {
    rows.push(['Cảnh báo', '', DEGRADED_RESPONSE_WARNING, '', '', '', '', '', '']);
  }

  putCachedIfEligible_(cacheKey, JSON.stringify(rows), apiResult);
  return rows;
}

/**
 * Tra cứu thuế suất HS/FTA theo biểu thuế cụ thể (MFN vs FTA, C/O form, toàn bộ rates[])
 * qua GET https://api.dos.ai/v1/law/hs-codes/{code}.
 * Mặc định mốc ngày hôm nay theo múi giờ Asia/Ho_Chi_Minh nếu bỏ trống asOfDate.
 * Not legal advice, not tax advice, and not professional advice.
 *
 * @param {string} hsCode Mã HS 2/4/6/8 chữ số (vd: "09012110" hoặc "0901.21.10").
 * @param {string=} regime Biểu thuế mục tiêu (21 biểu thuế chuẩn: MFN, EVFTA, ATIGA, CPTPP, RCEP, ...).
 * @param {(string|Date)=} asOfDate Mốc ngày kiểm tra thuế suất (YYYY-MM-DD, mặc định hôm nay Asia/Ho_Chi_Minh).
 * @return {Array<Array<string>>|string} Bảng so sánh thuế MFN vs FTA, C/O form, rates[] và nguồn pháp lý.
 * @customfunction
 */
function DOS_LAW_HS_TARIFF(hsCode, regime, asOfDate) {
  return getHsTariffDetailRows_(hsCode, regime, asOfDate, true);
}

/**
 * Tra cứu chi tiết mã HS và toàn bộ thuế suất MFN, VAT, SCT và các hiệp định FTA
 * qua GET https://api.dos.ai/v1/law/hs-codes/{code}.
 * Not legal advice, not tax advice, and not professional advice.
 *
 * @param {string} hsCode Mã HS 2/4/6/8 chữ số (vd: "09012110" hoặc "0901.21.10").
 * @param {string=} regime Biểu thuế lọc tùy chọn (vd: "EVFTA", "ATIGA").
 * @param {(string|Date)=} asOfDate Mốc ngày kiểm tra thuế suất tùy chọn (YYYY-MM-DD).
 * @return {Array<Array<string>>|string} Bảng thông tin chi tiết mã HS và danh sách biểu thuế đang áp dụng.
 * @customfunction
 */
function DOS_LAW_HS_DETAIL(hsCode, regime, asOfDate) {
  return getHsTariffDetailRows_(hsCode, regime, asOfDate, false);
}

function getHsTariffDetailRows_(hsCode, regime, asOfDate, defaultDateToToday) {
  const hsCheck = normalizeHsCodeInput(hsCode);
  if (!hsCheck.ok) {
    return escapeSpreadsheetFormula_(hsCheck.message);
  }
  const code = hsCheck.value;

  const cleanRegime = normalizeCellString_(regime).toUpperCase();
  if (cleanRegime && HS_TARIFF_REGIMES.indexOf(cleanRegime) === -1) {
    return escapeSpreadsheetFormula_(
      'Lỗi tham số regime: Biểu thuế không hợp lệ ("' +
        cleanRegime +
        '"). Chỉ chấp nhận 21 biểu thuế chuẩn (MFN, EVFTA, ATIGA, CPTPP, ...).'
    );
  }

  let dateStr = '';
  const hasDateArg = asOfDate !== undefined && asOfDate !== null && String(asOfDate).trim() !== '';
  if (hasDateArg || defaultDateToToday) {
    const dateInfo = normalizeDateArg_(hasDateArg ? asOfDate : '');
    if (!dateInfo.ok) {
      return escapeSpreadsheetFormula_(dateInfo.message);
    }
    dateStr = dateInfo.value;
  }

  const queryParams = {};
  if (cleanRegime) queryParams.regime = cleanRegime;
  if (dateStr) queryParams.as_of = dateStr;

  const cacheKey = buildCacheKey_('hs_detail', { code: code, query: queryParams });
  const cached = getCachedString_(cacheKey);
  if (cached !== null) {
    try {
      const parsedCache = JSON.parse(cached);
      if (Array.isArray(parsedCache)) {
        return parsedCache;
      }
    } catch (_cacheErr) {
      // Fall through to live fetch
    }
  }

  const apiResult = callDosLawApi_(
    'GET',
    '/hs-codes/' + encodeURIComponent(code),
    null,
    Object.keys(queryParams).length > 0 ? queryParams : null
  );
  if (!apiResult.ok) {
    return escapeSpreadsheetFormula_(apiResult.message);
  }

  const detail = apiResult.data || {};
  if (typeof detail.code !== 'string' || !detail.code.trim() || !Array.isArray(detail.rates)) {
    return escapeSpreadsheetFormula_(
      'Lỗi phản hồi API: Phản hồi /hs-codes/{code} không hợp lệ (thiếu trường code hoặc mảng rates).'
    );
  }
  const rates = Array.isArray(detail.rates) ? detail.rates : [];
  const mfnRateObj = rates.find(function (r) {
    return r && String(r.regime || '').toUpperCase() === 'MFN';
  });
  const mfnPct =
    typeof detail.mfn_rate_pct === 'number' && Number.isFinite(detail.mfn_rate_pct)
      ? detail.mfn_rate_pct
      : mfnRateObj && typeof mfnRateObj.rate_pct === 'number' && Number.isFinite(mfnRateObj.rate_pct)
      ? mfnRateObj.rate_pct
      : null;
  const mfnText =
    detail.mfn_rate_text ||
    (mfnPct !== null ? String(mfnPct) + '%' : mfnRateObj && mfnRateObj.rate_text ? String(mfnRateObj.rate_text) : '');

  const selectedRateObj = cleanRegime
    ? rates.find(function (r) {
        return r && String(r.regime || '').toUpperCase() === cleanRegime;
      })
    : null;
  const targetFtaRegime = cleanRegime || (detail.best_fta_regime ? String(detail.best_fta_regime) : '');
  const targetFtaPct = cleanRegime
    ? selectedRateObj && typeof selectedRateObj.rate_pct === 'number' && Number.isFinite(selectedRateObj.rate_pct)
      ? selectedRateObj.rate_pct
      : null
    : typeof detail.best_fta_rate_pct === 'number' && Number.isFinite(detail.best_fta_rate_pct)
    ? detail.best_fta_rate_pct
    : null;
  const targetFtaRateText = cleanRegime
    ? selectedRateObj
      ? selectedRateObj.rate_text || (targetFtaPct !== null ? String(targetFtaPct) + '%' : 'N/A')
      : 'N/A'
    : detail.best_fta_rate_text || (targetFtaPct !== null ? String(targetFtaPct) + '%' : 'N/A');
  const targetCoForm = cleanRegime
    ? selectedRateObj && selectedRateObj.co_form
      ? String(selectedRateObj.co_form)
      : ''
    : detail.best_fta_co_form
    ? String(detail.best_fta_co_form)
    : '';
  const isPreferentialFta =
    targetFtaRegime !== '' && HS_PREFERENTIAL_FTA_REGIMES.indexOf(targetFtaRegime) !== -1;
  const savingsNote =
    mfnPct !== null && targetFtaPct !== null && isPreferentialFta
      ? mfnPct > targetFtaPct
        ? ' — Tiết kiệm ' + String(Number((mfnPct - targetFtaPct).toFixed(2))) + '%'
        : ' — Bằng/Cao hơn MFN'
      : '';
  const targetSummary = targetFtaRegime
    ? targetFtaRegime +
      ' (' +
      targetFtaRateText +
      (targetCoForm ? ', C/O ' + targetCoForm : '') +
      ')' +
      savingsNote
    : 'Không có';
  const comparisonCellValue = cleanRegime
    ? 'MFN: ' + (mfnText || 'N/A') + ' | ' + targetSummary
    : 'MFN: ' + (mfnText || 'N/A') + ' | Best FTA: ' + targetSummary;

  const rows = [
    ['Trường / Biểu thuế', 'Giá trị / Thuế suất', 'C/O Form / Hiệu lực', 'Nguồn pháp lý'],
    [
      'Mã HS',
      escapeSpreadsheetFormula_(String(detail.code_formatted || detail.code || code)),
      escapeSpreadsheetFormula_(
        detail.as_of || dateStr ? 'Mốc ngày: ' + String(detail.as_of || dateStr) : ''
      ),
      escapeSpreadsheetFormula_(detail.source_doc_uri ? String(detail.source_doc_uri) : ''),
    ],
    [
      'Mô tả (VI)',
      escapeSpreadsheetFormula_(detail.description_vi ? String(detail.description_vi) : ''),
      escapeSpreadsheetFormula_(detail.unit_vi ? 'ĐVT: ' + String(detail.unit_vi) : ''),
      '',
    ],
    [
      cleanRegime ? 'So sánh MFN vs ' + cleanRegime : 'Thuế MFN / FTA tốt nhất',
      escapeSpreadsheetFormula_(comparisonCellValue),
      escapeSpreadsheetFormula_(targetCoForm ? 'C/O: ' + targetCoForm : ''),
      '',
    ],
  ];

  for (let i = 0; i < rates.length; i += 1) {
    const rate = rates[i] || {};
    const range = Array.isArray(rate.valid_range) && rate.valid_range.length === 2
      ? (rate.valid_range[0] || '...') + ' → ' + (rate.valid_range[1] || 'hiện tại')
      : '';
    const coAndRange = [
      rate.co_form ? 'C/O: ' + String(rate.co_form) : '',
      range,
    ]
      .filter(Boolean)
      .join(' | ');
    rows.push([
      escapeSpreadsheetFormula_(rate.regime ? String(rate.regime) : ''),
      escapeSpreadsheetFormula_(
        rate.rate_text
          ? String(rate.rate_text)
          : rate.rate_pct !== null && rate.rate_pct !== undefined
          ? String(rate.rate_pct) + '%'
          : ''
      ),
      escapeSpreadsheetFormula_(coAndRange),
      escapeSpreadsheetFormula_(rate.source_doc_uri ? String(rate.source_doc_uri) : ''),
    ]);
  }

  if (apiResult.degraded) {
    rows.push(['Cảnh báo suy giảm', DEGRADED_RESPONSE_WARNING, '', '']);
  }
  rows.push(['Miễn trừ trách nhiệm', NON_ADVICE_DISCLAIMER_BILINGUAL, '', '']);
  putCachedIfEligible_(cacheKey, JSON.stringify(rows), apiResult);
  return rows;
}

/**
 * Ước tính tất định thuế nhập khẩu, thuế TTĐB (SCT), thuế GTGT (VAT) và tổng giá vốn (Landed Cost)
 * qua POST https://api.dos.ai/v1/law/hs-codes/calculate.
 * Not legal advice, not tax advice, and not professional advice.
 *
 * @param {string} hsCode Mã HS 2/4/6/8 chữ số (vd: "09012110" hoặc "0901.21.10").
 * @param {number} cifValue Trị giá CIF (> 0).
 * @param {string=} currency Tiền tệ CIF: "VND" (mặc định) hoặc "USD".
 * @param {number=} exchangeRateVnd Tỷ giá quy đổi VND/USD (bắt buộc và > 0 khi currency="USD").
 * @param {string=} regime Biểu thuế áp dụng (mặc định "MFN", vd: "EVFTA", "ATIGA", "CPTPP").
 * @param {(string|Date)=} asOfDate Mốc ngày tính thuế tùy chọn (YYYY-MM-DD).
 * @return {Array<Array<string>>|string} Bảng bóc tách thuế nhập khẩu, SCT, VAT, tổng thuế và giá vốn VND.
 * @customfunction
 */
function DOS_LAW_HS_CALCULATE(hsCode, cifValue, currency, exchangeRateVnd, regime, asOfDate) {
  const hsCheck = normalizeHsCodeInput(hsCode);
  if (!hsCheck.ok) {
    return escapeSpreadsheetFormula_(hsCheck.message);
  }
  const code = hsCheck.value;

  const cifParsed = parseStrictSpreadsheetNumber_(cifValue, 'cifValue');
  if (!cifParsed.ok) {
    return escapeSpreadsheetFormula_(cifParsed.message);
  }
  const parsedCif = cifParsed.value;
  if (!Number.isFinite(parsedCif) || parsedCif <= 0 || parsedCif > 1000000000000000) {
    return escapeSpreadsheetFormula_(
      'Lỗi tham số cifValue: Trị giá CIF phải là số dương (> 0 và <= 1e15).'
    );
  }

  const rawCurrency = normalizeCellString_(currency).toUpperCase();
  const hasRateArg =
    typeof exchangeRateVnd === 'number' ||
    (exchangeRateVnd !== undefined && exchangeRateVnd !== null && normalizeCellString_(exchangeRateVnd) !== '');
  if (!rawCurrency && hasRateArg) {
    return escapeSpreadsheetFormula_(
      'Lỗi tham số currency: Thiếu tiền tệ (currency) trong khi có nhập tỷ giá quy đổi. Vui lòng ghi rõ "USD" hoặc "VND".'
    );
  }
  const cleanCurrency = rawCurrency || 'VND';
  if (HS_TARIFF_CURRENCIES.indexOf(cleanCurrency) === -1) {
    return escapeSpreadsheetFormula_(
      'Lỗi tham số currency: Chỉ chấp nhận "VND" hoặc "USD".'
    );
  }
  let parsedRate = null;
  if (cleanCurrency === 'USD') {
    if (!hasRateArg) {
      return escapeSpreadsheetFormula_(
        'Lỗi tham số exchangeRateVnd: Khi currency="USD", bắt buộc truyền tỷ giá exchange_rate_vnd > 0 (vd: 25500).'
      );
    }
    const rateParsed = parseStrictSpreadsheetNumber_(exchangeRateVnd, 'exchangeRateVnd');
    if (!rateParsed.ok) {
      return escapeSpreadsheetFormula_(rateParsed.message);
    }
    parsedRate = rateParsed.value;
    if (!Number.isFinite(parsedRate) || parsedRate <= 0 || parsedRate > 1000000000) {
      return escapeSpreadsheetFormula_(
        'Lỗi tham số exchangeRateVnd: Khi currency="USD", bắt buộc truyền tỷ giá exchange_rate_vnd > 0 (vd: 25500).'
      );
    }
  } else if (hasRateArg) {
    const rateParsed = parseStrictSpreadsheetNumber_(exchangeRateVnd, 'exchangeRateVnd');
    if (!rateParsed.ok) {
      return escapeSpreadsheetFormula_(rateParsed.message);
    }
    parsedRate = rateParsed.value;
    if (!Number.isFinite(parsedRate) || parsedRate <= 0 || parsedRate > 1000000000) {
      return escapeSpreadsheetFormula_(
        'Lỗi tham số exchangeRateVnd: Tỷ giá quy đổi phải là số dương (> 0).'
      );
    }
  }

  const cleanRegime = normalizeCellString_(regime).toUpperCase() || 'MFN';
  if (HS_TARIFF_REGIMES.indexOf(cleanRegime) === -1) {
    return escapeSpreadsheetFormula_(
      'Lỗi tham số regime: Biểu thuế không hợp lệ ("' + cleanRegime + '").'
    );
  }

  let dateStr = '';
  if (asOfDate !== undefined && asOfDate !== null && String(asOfDate).trim() !== '') {
    const dateInfo = normalizeDateArg_(asOfDate);
    if (!dateInfo.ok) {
      return escapeSpreadsheetFormula_(dateInfo.message);
    }
    dateStr = dateInfo.value;
  }

  const payload = {
    hs_code: code,
    cif_value: parsedCif,
    currency: cleanCurrency,
    regime: cleanRegime,
  };
  if (parsedRate !== null) {
    payload.exchange_rate_vnd = parsedRate;
  }
  if (dateStr) {
    payload.as_of = dateStr;
  }

  const cacheKey = buildCacheKey_('hs_calculate', payload);
  const cached = getCachedString_(cacheKey);
  if (cached !== null) {
    try {
      const parsedCache = JSON.parse(cached);
      if (Array.isArray(parsedCache)) {
        return parsedCache;
      }
    } catch (_cacheErr) {
      // Fall through to live fetch
    }
  }

  const apiResult = callDosLawApi_('POST', '/hs-codes/calculate', payload);
  if (!apiResult.ok) {
    return escapeSpreadsheetFormula_(apiResult.message);
  }

  const calc = apiResult.data || {};
  const requiredNumFields = [
    'cif_value_vnd',
    'import_duty_vnd',
    'sct_vnd',
    'vat_vnd',
    'total_tax_vnd',
    'landed_cost_vnd',
  ];
  for (let f = 0; f < requiredNumFields.length; f += 1) {
    const k = requiredNumFields[f];
    if (typeof calc[k] !== 'number' || !Number.isFinite(calc[k])) {
      return escapeSpreadsheetFormula_(
        'Lỗi phản hồi API: Thiếu hoặc sai trường số tiền bắt buộc (' + k + ') từ /hs-codes/calculate.'
      );
    }
  }
  const toNumericCell = function (val, fallback) {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  };
  const rows = [
    ['Khoản mục', 'Giá trị', 'Ghi chú'],
    [
      'Mã HS',
      escapeSpreadsheetFormula_(String(calc.code_formatted || calc.hs_code || code)),
      escapeSpreadsheetFormula_(calc.description_vi ? String(calc.description_vi) : ''),
    ],
    [
      'Biểu thuế áp dụng',
      escapeSpreadsheetFormula_(String(calc.regime || cleanRegime)),
      escapeSpreadsheetFormula_(
        [
          calc.co_form ? 'C/O: ' + String(calc.co_form) : '',
          calc.as_of ? 'Mốc ngày: ' + String(calc.as_of) : '',
        ]
          .filter(Boolean)
          .join(' | ')
      ),
    ],
    [
      'Trị giá CIF (VND)',
      toNumericCell(calc.cif_value_vnd, ''),
      escapeSpreadsheetFormula_(
        String(calc.cif_value !== undefined ? calc.cif_value : parsedCif) +
          ' ' +
          String(calc.currency || cleanCurrency) +
          (calc.exchange_rate_vnd ? ' @ ' + String(calc.exchange_rate_vnd) : '')
      ),
    ],
    [
      'Thuế nhập khẩu (VND)',
      toNumericCell(calc.import_duty_vnd, 0),
      escapeSpreadsheetFormula_(calc.import_duty_rate_text ? String(calc.import_duty_rate_text) : ''),
    ],
    [
      'Thuế TTĐB / SCT (VND)',
      toNumericCell(calc.sct_vnd, 0),
      escapeSpreadsheetFormula_(
        calc.sct_rate_pct !== null && calc.sct_rate_pct !== undefined ? String(calc.sct_rate_pct) + '%' : 'N/A'
      ),
    ],
    [
      'Thuế GTGT / VAT (VND)',
      toNumericCell(calc.vat_vnd, 0),
      escapeSpreadsheetFormula_(calc.vat_rate_text ? String(calc.vat_rate_text) : ''),
    ],
    [
      'Tổng thuế phải nộp (VND)',
      toNumericCell(calc.total_tax_vnd, 0),
      '',
    ],
    [
      'Tổng giá vốn nhập khẩu (Landed Cost VND)',
      toNumericCell(calc.landed_cost_vnd, 0),
      '',
    ],
    [
      'Nguồn pháp lý',
      escapeSpreadsheetFormula_(calc.source_doc_uri ? String(calc.source_doc_uri) : ''),
      escapeSpreadsheetFormula_(calc.notes ? String(calc.notes) : ''),
    ],
    ['Miễn trừ trách nhiệm', NON_ADVICE_DISCLAIMER_BILINGUAL, ''],
  ];
  if (apiResult.degraded) {
    rows.splice(rows.length - 1, 0, ['Cảnh báo suy giảm', DEGRADED_RESPONSE_WARNING, '']);
  }

  putCachedIfEligible_(cacheKey, JSON.stringify(rows), apiResult);
  return rows;
}

/**
 * Chuẩn hóa và kiểm tra chặt mã thủ tục hành chính (TTHC) DVCQG hoặc slug
 * theo đặc tả OpenAPI: ^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$.
 *
 * @param {string} rawCodeOrSlug Mã TTHC (vd: "1.001193", "1.004602", "2.002043", "2.002043.H26") hoặc slug.
 * @return {{ok: boolean, value?: string, message?: string}}
 */
function normalizeProcedureCodeOrSlug(rawCodeOrSlug) {
  let unwrapped = rawCodeOrSlug;
  if (Array.isArray(unwrapped)) {
    unwrapped = unwrapped.length > 0 && Array.isArray(unwrapped[0]) ? unwrapped[0][0] : unwrapped[0];
  }
  let cleaned = '';
  if (typeof unwrapped === 'number') {
    if (!Number.isFinite(unwrapped) || unwrapped <= 0 || Number.isInteger(unwrapped) || unwrapped >= 100) {
      return {
        ok: false,
        message:
          'Mã TTHC dạng số không hợp lệ: Vui lòng định dạng ô là Text (vd: "1.001193", "1.004602", "2.002043") để giữ đủ chữ số 0 ở cuối.',
      };
    }
    cleaned = unwrapped.toFixed(6);
  } else {
    cleaned = normalizeCellString_(unwrapped);
  }
  if (!cleaned) {
    return {
      ok: false,
      message:
        'Thiếu mã TTHC (codeOrSlug): Vui lòng nhập mã thủ tục DVCQG (vd: "1.001193", "1.004602", "2.002043") hoặc slug hợp lệ.',
    };
  }
  if (/[\u0000-\u001F\u007F\s]/.test(cleaned) || !PROCEDURE_CODE_OR_SLUG_RE.test(cleaned)) {
    return {
      ok: false,
      message:
        'Mã TTHC không hợp lệ: Chỉ chấp nhận 1..200 ký tự ASCII [A-Za-z0-9._-], chứa ít nhất 1 chữ/số và không chứa ".." hoặc ký tự điều hướng.',
    };
  }
  return { ok: true, value: cleaned };
}

/**
 * Chỉ cho phép URL nguồn DVCQG chính thức bắt đầu bằng https://dichvucong.gov.vn/.
 *
 * @param {string} url URL nguồn từ API.
 * @return {string} URL đã xác thực hoặc chuỗi rỗng nếu không thuộc dichvucong.gov.vn.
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
  const host = hostPart.toLowerCase();
  if (host !== 'dichvucong.gov.vn') {
    return '';
  }
  const normalizedRest = rest.charAt(0) === '/' ? rest : '/' + rest;
  return 'https://dichvucong.gov.vn' + normalizedRest;
}

function parseOptionalBooleanArg_(rawVal, label) {
  let unwrapped = rawVal;
  if (Array.isArray(unwrapped)) {
    unwrapped = unwrapped.length > 0 && Array.isArray(unwrapped[0]) ? unwrapped[0][0] : unwrapped[0];
  }
  if (unwrapped === null || unwrapped === undefined || unwrapped === '') {
    return { ok: true, value: null };
  }
  if (typeof unwrapped === 'boolean') {
    return { ok: true, value: unwrapped };
  }
  const text = String(unwrapped).trim().toLowerCase();
  if (!text) {
    return { ok: true, value: null };
  }
  if (text === 'true' || text === '1' || text === 'yes') {
    return { ok: true, value: true };
  }
  if (text === 'false' || text === '0' || text === 'no') {
    return { ok: true, value: false };
  }
  return {
    ok: false,
    message: 'Lỗi tham số ' + label + ': Chỉ chấp nhận TRUE hoặc FALSE.',
  };
}

function formatProcedureLevelsVi_(item) {
  const levels = [];
  if (item && item.is_ministry) levels.push('Cấp Bộ');
  if (item && item.is_province) levels.push('Cấp Tỉnh');
  if (item && item.is_ward) levels.push('Cấp Xã');
  if (item && item.is_other_agency) levels.push('Cơ quan khác');
  return levels.length > 0 ? levels.join(', ') : 'Chưa rõ';
}

/**
 * Tìm kiếm nhanh Thủ tục hành chính (TTHC) từ Cổng DVCQG qua GET /v1/law/procedures.
 * Lưu ý: Not legal advice, not tax advice, and not professional advice.
 *
 * @param {string=} query Từ khóa hoặc mã TTHC (1..200 ký tự, vd: "đăng ký khai sinh", "2.002043").
 * @param {number=} limit Số lượng kết quả tối đa (1..50, mặc định 10).
 * @param {string=} level Cấp thực hiện tùy chọn ("ministry", "province", hoặc "ward").
 * @param {string=} agencyCode Mã cơ quan ban hành tùy chọn (1..64 ký tự).
 * @param {string=} category Lĩnh vực TTHC tùy chọn (1..200 ký tự).
 * @param {boolean|string=} fullProcess Lọc dịch vụ công trực tuyến toàn trình tùy chọn (TRUE/FALSE).
 * @return {Array<Array<string>>|string} Bảng kết quả TTHC kèm chỉ báo drift và liên kết https://dichvucong.gov.vn/.
 * @customfunction
 */
function DOS_LAW_TTHC_SEARCH(query, limit, level, agencyCode, category, fullProcess) {
  return searchProceduresRows_(query, level, agencyCode, category, fullProcess, limit);
}

/**
 * Tra cứu Thủ tục hành chính (TTHC) Việt Nam từ Cổng DVCQG qua GET /v1/law/procedures.
 * Lưu ý: Not legal advice, not tax advice, and not professional advice.
 *
 * @param {string=} query Từ khóa hoặc mã TTHC (1..200 ký tự, vd: "đăng ký doanh nghiệp").
 * @param {string=} level Cấp thực hiện ("ministry", "province", hoặc "ward").
 * @param {string=} agencyCode Mã cơ quan ban hành (1..64 ký tự, vd: "G12").
 * @param {string=} category Lĩnh vực TTHC (1..200 ký tự).
 * @param {boolean|string=} fullProcess Lọc dịch vụ công trực tuyến toàn trình (TRUE/FALSE).
 * @param {number=} limit Số lượng kết quả mỗi trang (1..50, mặc định 10).
 * @return {Array<Array<string>>|string} Bảng kết quả TTHC kèm chỉ báo biến động căn cứ pháp lý (drift) và liên kết DVCQG.
 * @customfunction
 */
function DOS_LAW_PROCEDURES(query, level, agencyCode, category, fullProcess, limit) {
  return searchProceduresRows_(query, level, agencyCode, category, fullProcess, limit);
}

function searchProceduresRows_(query, level, agencyCode, category, fullProcess, limit) {
  const cleanQuery = normalizeCellString_(query);
  const cleanLevel = normalizeCellString_(level).toLowerCase();
  const cleanAgency = normalizeCellString_(agencyCode);
  const cleanCategory = normalizeCellString_(category);

  const fpCheck = parseOptionalBooleanArg_(fullProcess, 'fullProcess');
  if (!fpCheck.ok) {
    return escapeSpreadsheetFormula_(fpCheck.message);
  }

  if (!cleanQuery && !cleanLevel && !cleanAgency && !cleanCategory && fpCheck.value === null) {
    return escapeSpreadsheetFormula_(
      'Thiếu tham số tra cứu TTHC: Vui lòng nhập ít nhất một điều kiện (query, level, agencyCode, category hoặc fullProcess).'
    );
  }
  if (cleanQuery.length > 200 || /[\u0000-\u001F\u007F]/.test(cleanQuery)) {
    return escapeSpreadsheetFormula_(
      'Lỗi tham số query: Từ khóa TTHC tối đa 200 ký tự và không chứa ký tự điều khiển.'
    );
  }
  if (cleanLevel && PROCEDURE_LEVELS.indexOf(cleanLevel) === -1) {
    return escapeSpreadsheetFormula_(
      'Lỗi tham số level: Chỉ chấp nhận "ministry", "province" hoặc "ward".'
    );
  }
  if (cleanAgency && (cleanAgency.length > 64 || /[\u0000-\u001F\u007F]/.test(cleanAgency))) {
    return escapeSpreadsheetFormula_(
      'Lỗi tham số agencyCode: Mã cơ quan tối đa 64 ký tự và không chứa ký tự điều khiển.'
    );
  }
  if (cleanCategory && (cleanCategory.length > 200 || /[\u0000-\u001F\u007F]/.test(cleanCategory))) {
    return escapeSpreadsheetFormula_(
      'Lỗi tham số category: Lĩnh vực tối đa 200 ký tự và không chứa ký tự điều khiển.'
    );
  }

  const parsedPageSize = parseLimitArg_(limit, 10);
  const queryParams = {
    page: 1,
    page_size: parsedPageSize,
  };
  if (cleanQuery) queryParams.q = cleanQuery;
  if (cleanLevel) queryParams.level = cleanLevel;
  if (cleanAgency) queryParams.agency_code = cleanAgency;
  if (cleanCategory) queryParams.category = cleanCategory;
  if (fpCheck.value !== null) queryParams.full_process = fpCheck.value ? 'true' : 'false';

  const cacheKey = buildCacheKey_('procedures_search', queryParams);
  const cached = getCachedString_(cacheKey);
  if (cached !== null) {
    try {
      const parsedCache = JSON.parse(cached);
      if (Array.isArray(parsedCache)) {
        return parsedCache;
      }
    } catch (_cacheErr) {
      // Fall through to live fetch
    }
  }

  const apiResult = callDosLawApi_('GET', '/procedures', null, queryParams);
  if (!apiResult.ok) {
    return escapeSpreadsheetFormula_(apiResult.message);
  }

  const items = apiResult.data && Array.isArray(apiResult.data.items) ? apiResult.data.items : null;
  if (!items) {
    return escapeSpreadsheetFormula_(
      'Lỗi phản hồi API: Phản hồi /procedures không hợp lệ (thiếu mảng items).'
    );
  }
  if (items.length === 0) {
    return escapeSpreadsheetFormula_(
      'Không tìm thấy Thủ tục hành chính phù hợp. ' +
        (apiResult.degraded ? DEGRADED_RESPONSE_WARNING + ' ' : '') +
        NON_ADVICE_DISCLAIMER_BILINGUAL
    );
  }

  const rows = [
    [
      'Mã TTHC',
      'Tên thủ tục',
      'Cơ quan ban hành',
      'Cấp thực hiện',
      'Trực tuyến toàn trình',
      'Căn cứ pháp lý',
      'Cảnh báo biến động (Drift)',
      'Nguồn DVCQG',
    ],
  ];

  for (let i = 0; i < items.length; i += 1) {
    const it = items[i] || {};
    const safeUrl = sanitizeDvcqgUrl_(typeof it.source_url === 'string' ? it.source_url : '');
    const legalBasisSummary =
      String(it.linked_legal_basis_count !== undefined ? it.linked_legal_basis_count : 0) +
      '/' +
      String(it.legal_basis_count !== undefined ? it.legal_basis_count : 0) +
      ' liên kết VBQPPL';
    const driftLabel = it.has_drift_alert ? 'CẢNH BÁO BIẾN ĐỘNG (Cần rà soát)' : 'Ổn định';
    rows.push([
      escapeSpreadsheetFormula_(String(it.procedure_code || it.slug || '')),
      escapeSpreadsheetFormula_(String(it.name || '')),
      escapeSpreadsheetFormula_(String(it.promulgating_agency_name || it.promulgating_agency_code || '')),
      escapeSpreadsheetFormula_(formatProcedureLevelsVi_(it)),
      it.is_full_process ? 'Có' : 'Không',
      escapeSpreadsheetFormula_(legalBasisSummary),
      escapeSpreadsheetFormula_(driftLabel),
      escapeSpreadsheetFormula_(safeUrl),
    ]);
  }
  if (apiResult.degraded) {
    rows.push(['Cảnh báo suy giảm', DEGRADED_RESPONSE_WARNING, '', '', '', '', '', '']);
  }
  rows.push(['Miễn trừ trách nhiệm', NON_ADVICE_DISCLAIMER_BILINGUAL, '', '', '', '', '', '']);

  putCachedIfEligible_(cacheKey, JSON.stringify(rows), apiResult);
  return rows;
}

/**
 * Tra cứu chi tiết Thủ tục hành chính (TTHC) DVCQG & kiểm toán biến động căn cứ pháp lý (drift)
 * qua GET /v1/law/procedures/{codeOrSlug}.
 * Mặc định mốc ngày hôm nay theo múi giờ Asia/Ho_Chi_Minh nếu bỏ trống asOfDate.
 * Lưu ý: Not legal advice, not tax advice, and not professional advice.
 *
 * @param {string} codeOrSlug Mã TTHC DVCQG (vd: "1.001193", "1.004602", "2.002043", "2.002043.H26") hoặc slug.
 * @param {string|Date=} asOfDate Ngày tra cứu hiệu lực căn cứ pháp lý (YYYY-MM-DD, mặc định hôm nay Asia/Ho_Chi_Minh).
 * @return {Array<Array<string>>|string} Bảng chi tiết TTHC, hồ sơ, cách thức thực hiện và cảnh báo drift.
 * @customfunction
 */
function DOS_LAW_TTHC(codeOrSlug, asOfDate) {
  return getProcedureDetailRows_(codeOrSlug, asOfDate, true);
}

/**
 * Xem chi tiết Thủ tục hành chính (TTHC), thành phần hồ sơ, phí/lệ phí và cảnh báo biến động
 * căn cứ pháp lý (legal-basis drift) qua GET /v1/law/procedures/{codeOrSlug}.
 * Lưu ý: Not legal advice, not tax advice, and not professional advice.
 *
 * @param {string} codeOrSlug Mã TTHC DVCQG (vd: "1.001193", "1.004602", "2.002043", "2.002043.H26") hoặc slug.
 * @param {string|Date=} asOfDate Ngày tra cứu hiệu lực căn cứ pháp lý (YYYY-MM-DD, mặc định hôm nay Asia/Ho_Chi_Minh).
 * @return {Array<Array<string>>|string} Bảng chi tiết TTHC, hồ sơ, cách thức thực hiện và cảnh báo drift.
 * @customfunction
 */
function DOS_LAW_PROCEDURE_DETAIL(codeOrSlug, asOfDate) {
  return getProcedureDetailRows_(codeOrSlug, asOfDate, true);
}

function getProcedureDetailRows_(codeOrSlug, asOfDate, defaultDateToToday) {
  const codeCheck = normalizeProcedureCodeOrSlug(codeOrSlug);
  if (!codeCheck.ok) {
    return escapeSpreadsheetFormula_(codeCheck.message);
  }
  const cleanCode = codeCheck.value;

  let dateStr = '';
  const hasDateArg = asOfDate !== undefined && asOfDate !== null && String(asOfDate).trim() !== '';
  if (hasDateArg || defaultDateToToday) {
    const dateInfo = normalizeDateArg_(hasDateArg ? asOfDate : '');
    if (!dateInfo.ok) {
      return escapeSpreadsheetFormula_(dateInfo.message);
    }
    dateStr = dateInfo.value;
  }

  const queryParams = {};
  if (dateStr) queryParams.as_of_date = dateStr;

  const cacheKey = buildCacheKey_('procedure_detail', {
    codeOrSlug: cleanCode,
    as_of_date: dateStr,
  });
  const cached = getCachedString_(cacheKey);
  if (cached !== null) {
    try {
      const parsedCache = JSON.parse(cached);
      if (Array.isArray(parsedCache)) {
        return parsedCache;
      }
    } catch (_cacheErr) {
      // Fall through to live fetch
    }
  }

  const apiResult = callDosLawApi_(
    'GET',
    '/procedures/' + encodeURIComponent(cleanCode),
    null,
    queryParams
  );
  if (!apiResult.ok) {
    return escapeSpreadsheetFormula_(apiResult.message);
  }

  const d = apiResult.data || {};
  if (typeof d.procedure_code !== 'string' || !d.procedure_code.trim()) {
    return escapeSpreadsheetFormula_(
      'Lỗi phản hồi API: Phản hồi /procedures/{codeOrSlug} không hợp lệ (thiếu procedure_code).'
    );
  }

  const safeUrl = sanitizeDvcqgUrl_(typeof d.source_url === 'string' ? d.source_url : '');
  const methods = Array.isArray(d.execution_methods) ? d.execution_methods : [];
  const methodsSummary = methods
    .slice(0, 4)
    .map(function (m) {
      const timeText =
        m && m.processing_time !== null && m.processing_time !== undefined
          ? String(m.processing_time) + ' ' + String(m.processing_time_unit || '')
          : '';
      const fees = m && Array.isArray(m.fees) ? m.fees : [];
      const feeText = fees
        .map(function (f) {
          if (!f) return '';
          if (f.value !== null && f.value !== undefined) {
            return String(f.value) + ' ' + String(f.currency_name || 'VND');
          }
          return String(f.description || '');
        })
        .filter(Boolean)
        .join(', ');
      return [
        m && m.submission_method ? String(m.submission_method) : '',
        timeText ? 'Thời hạn: ' + timeText.trim() : '',
        feeText ? 'Phí/lệ phí: ' + feeText : '',
      ]
        .filter(Boolean)
        .join(' — ');
    })
    .filter(Boolean)
    .join(' | ');

  const cases = Array.isArray(d.execution_cases) ? d.execution_cases : [];
  const componentNames = [];
  for (let c = 0; c < cases.length; c += 1) {
    const comps = cases[c] && Array.isArray(cases[c].profile_components) ? cases[c].profile_components : [];
    for (let k = 0; k < comps.length; k += 1) {
      if (comps[k] && comps[k].name) {
        componentNames.push(String(comps[k].name) + (comps[k].required ? ' (Bắt buộc)' : ''));
      }
    }
  }

  const legalBases = Array.isArray(d.legal_bases) ? d.legal_bases : [];
  const driftedBases = legalBases.filter(function (lb) {
    return (
      lb &&
      (lb.drift_alert === true ||
        lb.effectiveness_status === 'expired' ||
        lb.effectiveness_status === 'partially_repealed' ||
        lb.is_partially_repealed === true)
    );
  });
  const driftSummary =
    driftedBases.length > 0
      ? driftedBases
          .slice(0, 5)
          .map(function (lb) {
            const rawSev = lb.drift_severity || lb.effectiveness_status || 'cần kiểm tra';
            const sev = PROCEDURE_DRIFT_SEVERITY_VI[rawSev] || String(rawSev);
            return (
              String(lb.doc_number || lb.raw_code || '') +
              ' [' +
              sev +
              ']' +
              (lb.doc_uri ? ' (' + String(lb.doc_uri) + ')' : '') +
              (lb.drift_message ? ': ' + String(lb.drift_message) : '')
            );
          })
          .join(' | ')
      : 'Không có cảnh báo biến động căn cứ pháp lý';

  const attachments = Array.isArray(d.attachments) ? d.attachments : [];

  const rows = [
    ['Mục', 'Giá trị', 'Ghi chú'],
    [
      'Mã TTHC',
      escapeSpreadsheetFormula_(String(d.procedure_code)),
      escapeSpreadsheetFormula_(String(d.slug || '')),
    ],
    [
      'Tên thủ tục',
      escapeSpreadsheetFormula_(String(d.name || '')),
      escapeSpreadsheetFormula_(
        [
          d.decision_number ? 'QĐ công bố: ' + String(d.decision_number) : '',
          d.as_of_date || dateStr ? 'Mốc ngày: ' + String(d.as_of_date || dateStr) : '',
        ]
          .filter(Boolean)
          .join(' | ')
      ),
    ],
    [
      'Cơ quan ban hành / thực hiện',
      escapeSpreadsheetFormula_(String(d.promulgating_agency_name || d.promulgating_agency_code || '')),
      escapeSpreadsheetFormula_(String(d.executing_agencies || '')),
    ],
    [
      'Cấp thực hiện & Trực tuyến',
      escapeSpreadsheetFormula_(formatProcedureLevelsVi_(d)),
      escapeSpreadsheetFormula_(d.is_full_process ? 'Dịch vụ công trực tuyến toàn trình' : 'Một phần / Trực tiếp'),
    ],
    [
      'Cách thức, thời hạn & phí',
      escapeSpreadsheetFormula_(methodsSummary || 'Xem chi tiết trên Cổng DVCQG'),
      escapeSpreadsheetFormula_(String(methods.length) + ' cách thức thực hiện'),
    ],
    [
      'Thành phần hồ sơ',
      escapeSpreadsheetFormula_(
        componentNames.length > 0
          ? componentNames.slice(0, 6).join(' | ') + (componentNames.length > 6 ? ' | ...' : '')
          : 'Không có thành phần hồ sơ liệt kê'
      ),
      escapeSpreadsheetFormula_(String(componentNames.length) + ' giấy tờ / ' + String(attachments.length) + ' biểu mẫu đính kèm'),
    ],
    [
      'Cảnh báo biến động pháp lý (Drift)',
      escapeSpreadsheetFormula_(
        d.has_drift_alert || driftedBases.length > 0
          ? 'CẢNH BÁO BIẾN ĐỘNG (' + driftedBases.length + ' căn cứ)'
          : 'Ổn định'
      ),
      escapeSpreadsheetFormula_(driftSummary),
    ],
    [
      'Nguồn DVCQG chính thức',
      escapeSpreadsheetFormula_(safeUrl),
      escapeSpreadsheetFormula_(
        String(d.linked_legal_basis_count !== undefined ? d.linked_legal_basis_count : 0) +
          '/' +
          String(d.legal_basis_count !== undefined ? d.legal_basis_count : legalBases.length) +
          ' căn cứ liên kết VBQPPL'
      ),
    ],
  ];
  if (apiResult.degraded) {
    rows.push(['Cảnh báo suy giảm', DEGRADED_RESPONSE_WARNING, '']);
  }
  rows.push(['Miễn trừ trách nhiệm', NON_ADVICE_DISCLAIMER_BILINGUAL, '']);

  putCachedIfEligible_(cacheKey, JSON.stringify(rows), apiResult);
  return rows;
}

// ============================================================================
// Internal helpers (prefixed with _ so Apps Script hides them from autocomplete)
// ============================================================================

function sanitizeDosApiUrl_(url) {
  if (
    typeof url !== 'string' ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    /[\u0000-\u001F\u007F\s]/.test(url)
  ) {
    return '';
  }
  const match = url.match(/^https:\/\/([^/?#\\]+)((?:\/[^?#\\]*)?(?:\?[^#\\]*)?)$/i);
  if (!match) {
    return '';
  }
  const authority = match[1];
  const rest = match[2] || '';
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
  if (hostPart.toLowerCase() !== 'api.dos.ai') {
    return '';
  }
  const pathOnly = rest.split('?')[0];
  if (pathOnly !== '/v1/law' && pathOnly.indexOf('/v1/law/') !== 0) {
    return '';
  }
  if (pathOnly.indexOf('..') !== -1) {
    return '';
  }
  return 'https://api.dos.ai' + rest;
}

function getHeaderCaseInsensitive_(headers, targetName) {
  if (!headers || typeof headers !== 'object') {
    return '';
  }
  const lower = String(targetName || '').toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i += 1) {
    if (keys[i].toLowerCase() === lower) {
      return String(headers[keys[i]] || '');
    }
  }
  return '';
}

function isDegradedOrNoStoreResponse_(data, headers) {
  const cc = getHeaderCaseInsensitive_(headers, 'cache-control').toLowerCase();
  if (cc.indexOf('no-store') !== -1) {
    return true;
  }
  if (data && typeof data === 'object') {
    if (
      data.degraded === true ||
      data.status === 'degraded' ||
      data.confidence === 'degraded' ||
      (data.evidence_pack && data.evidence_pack.degraded === true)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Calls https://api.dos.ai/v1/law using DOS_API_KEY from Script Properties.
 * Never logs or exposes the API key.
 */
function callDosLawApi_(method, path, bodyPayload, queryParams) {
  const rawApiKey = PropertiesService.getScriptProperties().getProperty('DOS_API_KEY');
  const trimmedApiKey = rawApiKey ? String(rawApiKey).trim() : '';
  if (!trimmedApiKey) {
    return {
      ok: false,
      message:
        'Lỗi cấu hình: Chưa thiết lập DOS_API_KEY trong Project Settings -> Script Properties.',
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
  const safeUrl = sanitizeDosApiUrl_(url);
  if (!safeUrl) {
    return {
      ok: false,
      message: 'Lỗi bảo mật URL: Chỉ cho phép gọi trực tiếp https://api.dos.ai/v1/law.',
    };
  }

  const options = {
    method: method.toLowerCase(),
    headers: {
      Authorization: 'Bearer ' + trimmedApiKey,
      Accept: 'application/json',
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
    response = UrlFetchApp.fetch(safeUrl, options);
  } catch (err) {
    return {
      ok: false,
      message:
        'Lỗi kết nối api.dos.ai: ' +
        sanitizeSecrets_(String(err && err.message ? err.message : err), [trimmedApiKey]),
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
    const data = parsed || {};
    return {
      ok: true,
      status: status,
      data: data,
      headers: headers,
      degraded: isDegradedOrNoStoreResponse_(data, headers),
    };
  }

  const errObj = parsed && parsed.error ? parsed.error : {};
  const errCode = errObj.code ? String(errObj.code) : '';
  const errMsg = sanitizeSecrets_(errObj.message ? String(errObj.message) : '', [trimmedApiKey]);
  const reqId = sanitizeSecrets_(
    errObj.request_id || getHeaderCaseInsensitive_(headers, 'x-request-id') || '',
    [trimmedApiKey]
  );
  const reqSuffix = reqId ? ' [Request-Id: ' + reqId + ']' : '';

  if (status === 401) {
    return {
      ok: false,
      status: 401,
      message:
        'Lỗi 401 (UNAUTHORIZED): DOS_API_KEY không hợp lệ hoặc đã hết hạn. Kiểm tra Script Properties.' +
        reqSuffix,
    };
  }
  if (status === 402) {
    return {
      ok: false,
      status: 402,
      message:
        'Lỗi 402 (Payment Required): Tính năng hoặc hạn mức yêu cầu nâng cấp gói / nạp credit tại https://app.dos.ai/billing.' +
        reqSuffix,
    };
  }
  if (status === 429) {
    const retryAfter = getHeaderCaseInsensitive_(headers, 'retry-after');
    const retryNote = retryAfter ? ' Vui lòng thử lại sau ' + retryAfter + ' giây.' : ' Vui lòng thử lại sau ít phút.';
    return {
      ok: false,
      status: 429,
      message: 'Lỗi 429 (Rate Limit): Vượt giới hạn tần suất gọi API.' + retryNote + reqSuffix,
    };
  }
  if (status === 503 && errCode === 'AI_DISABLED') {
    return {
      ok: false,
      status: 503,
      message: 'Lỗi 503 (AI_DISABLED): Tính năng AI đang bị tắt cho tổ chức/môi trường.' + reqSuffix,
    };
  }

  return {
    ok: false,
    status: status,
    message:
      'Lỗi API HTTP ' +
      status +
      (errCode ? ' (' + errCode + ')' : '') +
      (errMsg ? ': ' + errMsg : '') +
      reqSuffix,
  };
}

function normalizeCellString_(value) {
  if (value === null || value === undefined) {
    return '';
  }
  if (Array.isArray(value)) {
    const flat = value.length > 0 && Array.isArray(value[0]) ? value[0][0] : value[0];
    return flat === null || flat === undefined ? '' : String(flat).trim();
  }
  return String(value).trim();
}

function parseDomainsArg_(domains) {
  if (domains === null || domains === undefined || domains === '') {
    return [];
  }
  const items = [];
  if (Array.isArray(domains)) {
    for (let r = 0; r < domains.length; r += 1) {
      const row = Array.isArray(domains[r]) ? domains[r] : [domains[r]];
      for (let c = 0; c < row.length; c += 1) {
        const parts = String(row[c] || '').split(',');
        for (let p = 0; p < parts.length; p += 1) {
          const clean = parts[p].trim();
          if (clean) items.push(clean);
        }
      }
    }
  } else {
    const parts = String(domains).split(',');
    for (let i = 0; i < parts.length; i += 1) {
      const clean = parts[i].trim();
      if (clean) items.push(clean);
    }
  }
  return items.slice(0, 20);
}

function parseLimitArg_(limit, defaultVal) {
  if (limit === null || limit === undefined || limit === '') {
    return defaultVal;
  }
  const n = Number.parseInt(String(limit), 10);
  if (!Number.isFinite(n)) {
    return defaultVal;
  }
  return Math.min(Math.max(n, 1), 50);
}

function normalizeDateArg_(value) {
  if (value === null || value === undefined || value === '') {
    const today = Utilities.formatDate(new Date(), DEFAULT_TIMEZONE, 'yyyy-MM-dd');
    return { ok: true, value: today };
  }
  if (Object.prototype.toString.call(value) === '[object Date]') {
    if (Number.isNaN(value.getTime())) {
      return { ok: false, message: 'Lỗi tham số ngày: Giá trị ngày trong ô không hợp lệ.' };
    }
    return {
      ok: true,
      value: Utilities.formatDate(value, DEFAULT_TIMEZONE, 'yyyy-MM-dd'),
    };
  }
  const text = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return {
      ok: false,
      message: 'Lỗi tham số ngày: Vui lòng nhập theo định dạng YYYY-MM-DD (vd: 2026-07-01).',
    };
  }
  const parts = text.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return {
      ok: false,
      message: 'Lỗi tham số ngày: Ngày lịch không tồn tại ("' + text + '").',
    };
  }
  return { ok: true, value: text };
}

function isCanonicalUri_(value) {
  return /^vn\/(?:hp|bl|luat|nq|pl|l|nd|qd|tt|ttlt|ct|vbhn|cv|tb|khac)\/(?:19|20|21)\d{2}\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\/[a-z0-9-]+)*$/.test(
    value
  );
}

function parseCitationString_(text) {
  const docMatch = text.match(/\d{1,5}\/\d{4}\/[A-Za-z0-9ĐđÀ-ỹ-]+/i);
  const articleMatch = text.match(
    /(?:Điểm\s+[a-zđ0-9]+\s+)?(?:Khoản\s+\d+[a-z]?\s+)?Điều\s+\d+[a-z]?/i
  );
  return {
    claimText: text,
    citedDocNumber: docMatch ? docMatch[0] : text,
    citedArticle: articleMatch ? articleMatch[0].trim() : '',
  };
}

/**
 * Optional manual test helper (run from Apps Script Editor -> Run, NOT a cell formula).
 * Verifies DOS_API_KEY and triggers initial UrlFetchApp authorization if needed.
 */
function kiemTraKetNoiDosLaw() {
  const res = callDosLawApi_('POST', '/search', {
    query: 'hóa đơn điện tử',
    limit: 1,
  });
  if (!res.ok) {
    Logger.log(res.message);
    return res.message;
  }
  const count = res.data && Array.isArray(res.data.evidence) ? res.data.evidence.length : 0;
  const msg = 'Kết nối https://api.dos.ai/v1/law thành công (nhận ' + count + ' kết quả mẫu).';
  Logger.log(msg);
  return msg;
}

function sanitizeSecrets_(text, extraSecrets) {
  let out = String(text || '')
    .replace(/Bearer\s+[^\s"',;]+/gi, 'Bearer [REDACTED]')
    .replace(/dos_sk_[A-Za-z0-9_.-]{6,}/g, 'dos_sk_[REDACTED]')
    .replace(/whsec_[A-Za-z0-9_.-]{6,}/g, 'whsec_[REDACTED]');
  if (Array.isArray(extraSecrets)) {
    const literals = extraSecrets
      .map(function (s) { return typeof s === 'string' ? s.trim() : ''; })
      .filter(function (s) { return s.length >= 4; })
      .sort(function (a, b) { return b.length - a.length; });
    for (let i = 0; i < literals.length; i += 1) {
      out = out.split(literals[i]).join('[REDACTED]');
    }
  }
  return out;
}

/**
 * Neutralizes spreadsheet formula injection for external API strings.
 */
function escapeSpreadsheetFormula_(value) {
  const str = String(value === null || value === undefined ? '' : value);
  return /^[=+\-@\t\r]/.test(str) ? "'" + str : str;
}

function parseStrictSpreadsheetNumber_(rawValue, label) {
  let unwrapped = rawValue;
  if (Array.isArray(unwrapped)) {
    unwrapped = unwrapped.length > 0 && Array.isArray(unwrapped[0]) ? unwrapped[0][0] : unwrapped[0];
  }
  if (typeof unwrapped === 'number') {
    if (!Number.isFinite(unwrapped)) {
      return { ok: false, message: 'Lỗi tham số ' + label + ': phải là số hữu hạn.' };
    }
    return { ok: true, value: unwrapped };
  }
  const text = unwrapped === null || unwrapped === undefined ? '' : String(unwrapped).trim();
  if (!text) {
    return { ok: false, message: 'Thiếu tham số ' + label + '.' };
  }
  if (text.indexOf(',') !== -1 || /^\d{1,3}(?:\.\d{3})+$/.test(text)) {
    return {
      ok: false,
      message:
        'Lỗi tham số ' +
        label +
        ': chứa dấu phân cách hàng nghìn mơ hồ ("' +
        text +
        '"). Vui lòng định dạng ô là Number hoặc nhập số không có dấu phân cách (vd: 10000 hoặc 25500).',
    };
  }
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text)) {
    return { ok: false, message: 'Lỗi tham số ' + label + ': giá trị không hợp lệ ("' + text + '").' };
  }
  const n = Number(text);
  if (!Number.isFinite(n)) {
    return { ok: false, message: 'Lỗi tham số ' + label + ': giá trị không hợp lệ ("' + text + '").' };
  }
  return { ok: true, value: n };
}

/**
 * Validates a Curated Contract Template ID (`curated:<slug>`, trimmed length 9..128).
 */
function isValidCuratedTemplateId_(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length < 9 || trimmed.length > 128) {
    return false;
  }
  return CURATED_TEMPLATE_ID_RE.test(trimmed);
}

/**
 * Validates a canonical DOS Legal template ID (`proc:...`, `app:...`, or `curated:<slug>`).
 */
function isValidTemplateId_(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.indexOf('curated:') === 0) {
    return isValidCuratedTemplateId_(trimmed);
  }
  if (trimmed.length < 5 || trimmed.length > 200) {
    return false;
  }
  return TEMPLATE_ID_RE.test(trimmed);
}

/**
 * Validates a relative `.docx` download path for a curated contract template
 * (`/v1/law/templates/curated:<slug>/docx`, max 160 chars).
 */
function isValidDocxDownloadPath_(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 160) {
    return false;
  }
  if (!DOCX_DOWNLOAD_PATH_RE.test(value)) {
    return false;
  }
  const innerId = value.slice('/v1/law/templates/'.length, -'/docx'.length);
  return isValidCuratedTemplateId_(innerId);
}

/**
 * Resolves a validated curated `.docx` download path against the pinned API origin.
 */
function resolvePinnedDocxUrl_(docxPath) {
  if (!isValidDocxDownloadPath_(docxPath)) {
    return '';
  }
  return DOS_LAW_ORIGIN + docxPath;
}

/**
 * Validates and sanitizes an official Vietnamese government HTTPS download URL.
 * Enforces HTTPS-only, max 2048 chars, no control/whitespace chars, no userinfo,
 * default HTTPS port only, and hostname matching `*.gov.vn`, `vbpl.vn`, or `quochoi.vn`.
 */
function sanitizeOfficialGovDownloadUrl_(url) {
  if (
    typeof url !== 'string' ||
    url.length === 0 ||
    url.length > MAX_URL_LENGTH ||
    /[\u0000-\u001F\u007F\s]/.test(url)
  ) {
    return null;
  }
  const match = url.match(/^https:\/\/([^/?#\\]+)((?:\/[^?#\\]*)?(?:\?[^#\\]*)?(?:#[^\\]*)?)$/i);
  if (!match) {
    return null;
  }
  const authority = match[1];
  const rest = match[2] || '';
  if (authority.indexOf('@') !== -1) {
    return null;
  }
  let hostPart = authority;
  const colonIdx = authority.indexOf(':');
  if (colonIdx !== -1) {
    const portPart = authority.slice(colonIdx + 1);
    if (portPart !== '443') {
      return null;
    }
    hostPart = authority.slice(0, colonIdx);
  }
  const host = hostPart.toLowerCase();
  if (
    !host ||
    host.length > 253 ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)
  ) {
    return null;
  }
  const isGovVn = host.length > 7 && host.slice(-7) === '.gov.vn';
  const isAllowedApex =
    host === 'vbpl.vn' ||
    host === 'quochoi.vn' ||
    (host.length > 8 && host.slice(-8) === '.vbpl.vn') ||
    (host.length > 11 && host.slice(-11) === '.quochoi.vn');
  if (!isGovVn && !isAllowedApex) {
    return null;
  }
  return 'https://' + host + rest;
}

function buildCacheKey_(prefix, payloadObj) {
  const raw = prefix + ':' + JSON.stringify(payloadObj);
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    raw,
    Utilities.Charset.UTF_8
  );
  const hex = digest
    .map(function (b) {
      const v = b < 0 ? b + 256 : b;
      return ('0' + v.toString(16)).slice(-2);
    })
    .join('');
  return 'dos_law_v1_' + prefix + '_' + hex.slice(0, 48);
}

function getCachedString_(key) {
  try {
    return CacheService.getScriptCache().get(key);
  } catch (_err) {
    return null;
  }
}

function putCachedIfEligible_(key, value, apiResult) {
  if (!apiResult || apiResult.ok !== true || apiResult.degraded === true) {
    return false;
  }
  putCachedString_(key, value);
  return true;
}

function putCachedString_(key, value) {
  if (typeof value !== 'string' || value.length > MAX_CACHE_VALUE_CHARS) {
    return;
  }
  try {
    CacheService.getScriptCache().put(key, value, CACHE_TTL_SECONDS);
  } catch (_err) {
    // Non-fatal if cache write fails
  }
}
