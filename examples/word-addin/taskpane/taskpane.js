/**
 * Zero-inline-script, zero-HTML-injection bilingual VI/EN Task Pane controller for
 * the DOS Legal Microsoft Word Add-in Starter (`examples/word-addin/`).
 *
 * All DOM updates strictly use `document.createElement`, `textContent`, and
 * `setAttribute` (no raw HTML injection sinks or dynamic code execution).
 *
 * @license Apache-2.0
 */

import {
  BETA_API_BASE_URL,
  DEFAULT_API_BASE_URL,
  LEGAL_DISCLAIMERS,
  VBHN_WARNINGS,
  classifyCitationResult,
  classifyEffectivenessStatus,
  classifyRiskGate,
  evaluatePlaybook,
  isAllowedApiBaseUrl,
  isConsolidatedVbhn,
  redactSecrets,
  sanitizeExternalHttpsUrl,
  sanitizeOfficialGovUrl,
} from "../src/core.mjs";
import {
  createWordAddinApiClient,
  formatVietnamTodayIsoDate,
} from "../src/api-client.mjs";
import { VN_CORPORATE_TECH_GAME_PLAYBOOK } from "../playbooks/vn-corporate-tech-game.mjs";

export const TABS = Object.freeze(["scan", "citation", "risk", "procedure", "playbook"]);

export const DEFAULT_PLAYBOOKS = Object.freeze({
  [VN_CORPORATE_TECH_GAME_PLAYBOOK.id]: VN_CORPORATE_TECH_GAME_PLAYBOOK,
});

export const BASE_URL_PRESETS = Object.freeze({
  production: DEFAULT_API_BASE_URL,
  beta: BETA_API_BASE_URL,
});

export const I18N = Object.freeze({
  vi: {
    appTitle: "Luat.app",
    appSubtitle: "Kiểm tra Hợp đồng trên Word",
    langToggleAria: "Chuyển ngôn ngữ VI/EN",
    settingsAria: "Mở cài đặt API",
    tabBarAria: "Quy trình kiểm tra hợp đồng",
    resultsAria: "Kết quả kiểm tra",
    apiHostLabel: "Máy chủ DOS Legal API",
    apiKeyLabel: "DOS API Key (lưu tạm trong phiên)",
    apiKeyPlaceholder: "dos_sk_...",
    apiKeyHint:
      "Khóa API chỉ lưu cục bộ trong sessionStorage của phiên Word hiện tại, không bao giờ gửi ra URL hay bên thứ ba.",
    saveSettings: "Lưu cài đặt",
    clearKey: "Xóa khóa",
    tabScan: "Quét đoạn chọn",
    tabCitation: "Trích dẫn & Hiệu lực",
    tabRisk: "Rủi ro MST",
    tabProcedure: "Thủ tục DVCQG",
    tabPlaybook: "Playbook Redline",
    playbookPresetLabel: "Bộ quy tắc Playbook (Offline)",
    playbookPresetVnTechGame: "VN Corporate Legal — Tech, Game & Fintech",
    playbookCategoryLabel: "Nhóm điều khoản kiểm tra",
    playbookCategoryAll: "Tất cả 7 nhóm (NDA, SaaS, Game, FCT, PDPA, IP, Trọng tài)",
    playbookCatNda: "NDA / Bảo mật thông tin",
    playbookCatSaas: "SaaS / Dịch vụ đám mây",
    playbookCatLicensing: "Cấp phép xuyên biên giới & Game",
    playbookCatFct: "Thuế nhà thầu nước ngoài (FCT)",
    playbookCatPdpa: "Dữ liệu cá nhân (PDPA — Luật 91/2025 & NĐ 356/2025)",
    playbookCatIp: "Sở hữu trí tuệ (IP Ownership)",
    playbookCatGovLaw: "Luật áp dụng, Phạt 8% & Trọng tài",
    playbookTextLabel: "Điều khoản hợp đồng cần rà soát",
    playbookTextPlaceholder:
      "Bấm 'Đọc vùng chọn Word' hoặc dán điều khoản NDA, SaaS, FCT net-of-tax, chuyển dữ liệu cá nhân, IP, phạt vi phạm...",
    submitPlaybook: "Chạy Playbook & Redline",
    playbookEmptyInput: "Hãy dán hoặc chọn một điều khoản hợp đồng để chạy Playbook.",
    playbookClearBanner:
      "KHÔNG PHÁT HIỆN RỦI RO PLAYBOOK (CLEAR): Không có quy tắc rủi ro nào bị kích hoạt trên đoạn văn bản này.",
    playbookIncompleteBanner:
      "CHƯA QUÉT ĐẦY ĐỦ (INCOMPLETE): Không phát hiện quy tắc rủi ro trong 20.000 ký tự đầu tiên, nhưng văn bản đã bị cắt ngắn — hãy chia nhỏ hợp đồng để rà soát phần còn lại.",
    playbookMatchedPrefix: "KẾT QUẢ PLAYBOOK",
    playbookExcerptLabel: "Đoạn khớp",
    playbookRedlineLabel: "Đề xuất sửa đổi (Redline)",
    playbookChecklistLabel: "Danh mục kiểm tra pháp chế",
    playbookStatutoryLabel: "Căn cứ pháp luật tham khảo (cần xác minh qua API)",
    playbookPassedSection: "Biện pháp bảo vệ đã đạt",
    playbookTruncatedWarning:
      "Cảnh báo: Đoạn văn bản vượt quá 20.000 ký tự nên đã bị cắt ngắn khi rà soát Playbook. Hãy chia nhỏ từng điều khoản để kiểm tra đầy đủ.",
    scanTextLabel: "Đoạn hợp đồng đang chọn trong Word",
    scanTextPlaceholder:
      "Bấm 'Đọc vùng chọn Word' hoặc dán điều khoản có trích dẫn (VD: Điều 10 Luật 59/2020/QH14, MST 0101234567, 1.000123)...",
    asOfDateLabel: "Ngày hiệu lực đối chiếu",
    readSelection: "Đọc vùng chọn Word",
    submitScan: "Quét & Xác minh",
    citationModeLabel: "Chế độ kiểm tra",
    modeVerifyCitation: "Xác minh trích dẫn (POST /citations/verify)",
    modeEffectiveness: "Kiểm tra hiệu lực URI (POST /effectiveness)",
    citedDocLabel: "Số hiệu văn bản hoặc Canonical URI",
    citedDocPlaceholder: "VD: 59/2020/QH14 hoặc vn/luat/2020/59-2020-qh14",
    citedArticleLabel: "Điều/Khoản trích dẫn (tùy chọn)",
    citedArticlePlaceholder: "VD: Điều 10",
    claimTextLabel: "Nội dung điều khoản hợp đồng",
    claimTextPlaceholder: "Mô tả nội dung đang viện dẫn trong hợp đồng...",
    submitCitation: "Xác minh ngay",
    riskTaxCodeLabel: "Mã số thuế đối tác (MST 10/13 số hoặc CCCD 12 số)",
    riskTaxCodePlaceholder: "VD: 0101234567 hoặc 0101234567-001",
    submitRisk: "Sàng lọc rủi ro MST",
    procedureQueryLabel: "Mã thủ tục DVCQG hoặc từ khóa",
    procedureQueryPlaceholder:
      "VD: 1.000123, 2.002043.H26 hoặc đăng ký doanh nghiệp",
    procedureLevelLabel: "Cấp thực hiện",
    procedureLevelAll: "Tất cả các cấp",
    procedureLevelMinistry: "Cấp Bộ",
    procedureLevelProvince: "Cấp Tỉnh",
    procedureLevelWard: "Cấp Xã/Phường",
    submitProcedure: "Tra cứu thủ tục DVCQG",
    emptyStateHint:
      "Chọn một điều khoản hợp đồng trong Word và bấm \"Đọc vùng chọn Word\" hoặc nhập trực tiếp ở trên để kiểm tra qua DOS Legal Public API v1.",
    legalDisclaimer: LEGAL_DISCLAIMERS.vi,
    vbhnWarning: VBHN_WARNINGS.vi,
    statusLoading: "Đang kiểm tra qua DOS Legal Public API v1...",
    statusSettingsSaved: "Đã lưu cài đặt kết nối cục bộ cho phiên hiện tại.",
    statusKeyCleared: "Đã xóa khóa API khỏi phiên hiện tại.",
    statusSelectionLoaded: "Đã đọc vùng văn bản đang chọn từ Word.",
    statusSelectionEmpty: "Không có văn bản nào đang được chọn trong Word.",
    statusWordUnavailable:
      "Không phát hiện máy chủ Word (chế độ xem trước độc lập — hãy dán văn bản thủ công).",
    noEntitiesDetected:
      "Không phát hiện trích dẫn pháp luật, Canonical URI, MST hoặc mã thủ tục DVCQG trong đoạn văn bản.",
    riskHoldBanner:
      "CẢNH BÁO TẠM DỪNG (HOLD): Phát hiện tín hiệu rủi ro hoặc trạng thái thuế bất thường. Không ký kết/thanh toán trước khi xác minh trực tiếp trên cổng cơ quan thuế.",
    riskRefuseBanner:
      "TỪ CHỐI (REFUSE): Không thể xác minh hoặc đối tác đã bị thu hồi/không tồn tại. Bắt buộc dừng giao dịch theo nguyên tắc fail-closed.",
    riskWarnBanner:
      "CẦN RÀ SOÁT (WARN): Có cảnh báo hoặc tín hiệu cần kiểm tra bổ sung.",
    riskAllowBanner:
      "TRẠNG THÁI HOẠT ĐỘNG (ALLOW): Đã xác minh trạng thái hoạt động bình thường, không có bản tin cảnh báo bất lợi.",
    officialSourceLink: "Mở nguồn chính thức (.gov.vn)",
    sectionCitations: "Trích dẫn văn bản pháp luật",
    sectionEffectiveness: "Hiệu lực Canonical URI",
    sectionRisk: "Sàng lọc rủi ro MST đối tác",
    sectionProcedures: "Thủ tục hành chính DVCQG",
    noProceduresFound: "Không tìm thấy thủ tục hành chính phù hợp.",
    scanIncompleteWarning:
      "Cảnh báo quét chưa đầy đủ: Một phần văn bản bị cắt ngắn hoặc một số mục vượt giới hạn quét mỗi lượt chưa được kiểm tra. Hãy chia nhỏ đoạn chọn và kiểm tra riêng các mục còn lại.",
    ambiguousMstWarning:
      "Phát hiện dãy số chưa rõ nhãn MST/CCCD hoặc sai độ dài — hãy kiểm tra trực tiếp tại thẻ Rủi ro MST:",
  },
  en: {
    appTitle: "Luat.app",
    appSubtitle: "Word Contract Verification",
    langToggleAria: "Switch language VI/EN",
    settingsAria: "Open API settings",
    tabBarAria: "Contract review workflows",
    resultsAria: "Verification results",
    apiHostLabel: "DOS Legal API Host",
    apiKeyLabel: "DOS API Key (session-only)",
    apiKeyPlaceholder: "dos_sk_...",
    apiKeyHint:
      "API key is stored locally in sessionStorage for this Word session only — never placed in URLs or sent to third parties.",
    saveSettings: "Save Settings",
    clearKey: "Clear Key",
    tabScan: "Scan Selection",
    tabCitation: "Citations & Status",
    tabRisk: "MST Risk",
    tabProcedure: "DVCQG Procedures",
    tabPlaybook: "Playbook Redline",
    playbookPresetLabel: "Playbook Ruleset (Offline)",
    playbookPresetVnTechGame: "VN Corporate Legal — Tech, Game & Fintech",
    playbookCategoryLabel: "Clause category filter",
    playbookCategoryAll: "All 7 categories (NDA, SaaS, Game, FCT, PDPA, IP, Arbitration)",
    playbookCatNda: "NDA / Confidentiality",
    playbookCatSaas: "SaaS / Cloud Subscription",
    playbookCatLicensing: "Cross-border Licensing & Game",
    playbookCatFct: "Foreign Contractor Tax (FCT)",
    playbookCatPdpa: "Personal Data (PDPA — Law 91/2025 & Decree 356/2025)",
    playbookCatIp: "IP Ownership",
    playbookCatGovLaw: "Governing Law, 8% Cap & Arbitration",
    playbookTextLabel: "Contract clause to review",
    playbookTextPlaceholder:
      "Click 'Read Word Selection' or paste NDA, SaaS, FCT net-of-tax, personal data transfer, IP, or penalty clauses...",
    submitPlaybook: "Run Playbook & Redline",
    playbookEmptyInput: "Paste or select a contract clause to run the Playbook check.",
    playbookClearBanner:
      "CLEAR — NO PLAYBOOK TRIGGERS: No risk rules were triggered on this contract text.",
    playbookIncompleteBanner:
      "INCOMPLETE — TRUNCATED SCAN: No risk rules were triggered in the first 20,000 characters, but remaining text was not scanned. Split long contracts to review remaining clauses.",
    playbookMatchedPrefix: "PLAYBOOK SUMMARY",
    playbookExcerptLabel: "Matched Excerpt",
    playbookRedlineLabel: "Suggested Redline",
    playbookChecklistLabel: "Corporate Legal Checklist",
    playbookStatutoryLabel: "Statutory Starting Points (verify via API)",
    playbookPassedSection: "Safeguards Already Present",
    playbookTruncatedWarning:
      "Warning: Input exceeded 20,000 characters and was truncated for Playbook screening. Split long contracts into smaller clauses for complete review.",
    scanTextLabel: "Selected Word contract text",
    scanTextPlaceholder:
      "Click 'Read Word Selection' or paste a clause with citations (e.g., Điều 10 Luật 59/2020/QH14, MST 0101234567, 1.000123)...",
    asOfDateLabel: "As-of effective date",
    readSelection: "Read Word Selection",
    submitScan: "Scan & Verify",
    citationModeLabel: "Verification mode",
    modeVerifyCitation: "Verify citation (POST /citations/verify)",
    modeEffectiveness: "Check URI effectiveness (POST /effectiveness)",
    citedDocLabel: "Statute number or Canonical URI",
    citedDocPlaceholder: "e.g., 59/2020/QH14 or vn/luat/2020/59-2020-qh14",
    citedArticleLabel: "Cited article/clause (optional)",
    citedArticlePlaceholder: "e.g., Điều 10",
    claimTextLabel: "Contract clause claim text",
    claimTextPlaceholder: "Describe the legal claim cited in the contract...",
    submitCitation: "Verify Now",
    riskTaxCodeLabel: "Counterparty Tax Code (10/13-digit MST or 12-digit CCCD)",
    riskTaxCodePlaceholder: "e.g., 0101234567 or 0101234567-001",
    submitRisk: "Screen MST Risk",
    procedureQueryLabel: "DVCQG procedure code or keyword",
    procedureQueryPlaceholder:
      "e.g., 1.000123, 2.002043.H26, or business registration",
    procedureLevelLabel: "Implementation level",
    procedureLevelAll: "All levels",
    procedureLevelMinistry: "Ministry level",
    procedureLevelProvince: "Province level",
    procedureLevelWard: "Ward / Commune level",
    submitProcedure: "Search DVCQG Procedures",
    emptyStateHint:
      "Highlight a contract clause in Microsoft Word and click \"Read Word Selection\", or enter a query above to verify via DOS Legal Public API v1.",
    legalDisclaimer: LEGAL_DISCLAIMERS.en,
    vbhnWarning: VBHN_WARNINGS.en,
    statusLoading: "Verifying via DOS Legal Public API v1...",
    statusSettingsSaved: "Saved local connection settings for this session.",
    statusKeyCleared: "Cleared API key from this session.",
    statusSelectionLoaded: "Loaded selected text from Microsoft Word.",
    statusSelectionEmpty: "No text is currently selected in Microsoft Word.",
    statusWordUnavailable:
      "Microsoft Word host not detected (standalone preview mode — paste text manually).",
    noEntitiesDetected:
      "No Vietnamese legal citations, canonical URIs, MST tax codes, or DVCQG procedure codes were detected in the text.",
    riskHoldBanner:
      "HOLD — COMPLIANCE STOP: Adverse tax/risk signal or abnormal status detected. Do NOT sign or disburse before direct verification on official tax portals.",
    riskRefuseBanner:
      "REFUSE — FAIL-CLOSED: Counterparty could not be verified, was not found, or is revoked. Block transaction until resolved.",
    riskWarnBanner:
      "WARN — REVIEW REQUIRED: Non-critical warnings or signals require legal/tax review.",
    riskAllowBanner:
      "ALLOW — VERIFIED ACTIVE: Active taxpayer status confirmed with no adverse public bulletins.",
    officialSourceLink: "Open official source (.gov.vn)",
    sectionCitations: "Vietnamese Legal Citations",
    sectionEffectiveness: "Canonical URI Effectiveness",
    sectionRisk: "Counterparty MST Risk Screening",
    sectionProcedures: "DVCQG Administrative Procedures",
    noProceduresFound: "No matching administrative procedures found.",
    scanIncompleteWarning:
      "Incomplete scan warning: Input text was truncated or additional extracted items exceeded the per-scan cap and were NOT verified. Split your selection and verify remaining items separately.",
    ambiguousMstWarning:
      "Detected unlabelled or malformed potential MST/CCCD number(s) — verify manually in the MST Risk tab:",
  },
});

const STORAGE_KEY_BASE_URL = "dos_law_word_base_url";
const STORAGE_KEY_API_KEY = "dos_law_word_api_key";
const STORAGE_KEY_LANG = "dos_law_word_lang";

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function createTextElement(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) {
    el.setAttribute("class", className);
  }
  el.textContent = redactSecrets(String(text ?? ""));
  return el;
}

/**
 * Creates a safe external `<a>` element using strict HTTPS validation and
 * `rel="noopener noreferrer"`. Returns `null` if the URL fails validation.
 *
 * @param {Document} doc
 * @param {unknown} rawUrl
 * @param {string} label
 * @param {{ officialGovOnly?: boolean }} [options]
 * @returns {HTMLAnchorElement | null}
 */
export function createSafeExternalLink(
  doc,
  rawUrl,
  label,
  { officialGovOnly = false } = {}
) {
  const safeUrl = officialGovOnly
    ? sanitizeOfficialGovUrl(rawUrl)
    : sanitizeExternalHttpsUrl(rawUrl);
  if (!safeUrl) {
    return null;
  }
  const anchor = doc.createElement("a");
  anchor.setAttribute("class", "external-link");
  anchor.setAttribute("href", safeUrl);
  anchor.setAttribute("target", "_blank");
  anchor.setAttribute("rel", "noopener noreferrer");
  anchor.textContent = redactSecrets(label);
  return anchor;
}

function createBanner(doc, severity, text) {
  const cls =
    severity === "danger"
      ? "banner banner-danger"
      : severity === "warn"
        ? "banner banner-warn"
        : "banner banner-ok";
  const banner = createTextElement(doc, "div", cls, text);
  banner.setAttribute("role", "alert");
  return banner;
}

function createBadge(doc, severity, text) {
  const cls =
    severity === "danger"
      ? "badge badge-danger"
      : severity === "warn"
        ? "badge badge-warn"
        : "badge badge-ok";
  return createTextElement(doc, "span", cls, text);
}

/**
 * Renders a citation verification result card using pure DOM APIs (zero innerHTML).
 */
export function buildCitationCard(
  doc,
  payload,
  { label = "", lang = "vi", articleUnresolved = false } = {}
) {
  const strings = I18N[lang === "en" ? "en" : "vi"];
  const card = doc.createElement("article");
  card.setAttribute("class", "result-card");

  const { severity, label: badgeLabel } = classifyCitationResult(payload, {
    articleUnresolved,
  });

  const header = doc.createElement("div");
  header.setAttribute("class", "result-header");
  header.appendChild(
    createTextElement(
      doc,
      "h3",
      "result-title",
      label || payload?.cited_doc_number || "Citation"
    )
  );
  header.appendChild(createBadge(doc, severity, badgeLabel));
  card.appendChild(header);

  if (payload?.is_vbhn || isConsolidatedVbhn(label) || isConsolidatedVbhn(payload)) {
    card.appendChild(createBanner(doc, "warn", strings.vbhnWarning));
  }

  const evidenceWarnings = Array.isArray(payload?.evidence_pack?.warnings)
    ? payload.evidence_pack.warnings
    : [];
  for (const w of evidenceWarnings) {
    if (typeof w === "string" && w.trim()) {
      card.appendChild(createBanner(doc, "warn", w.trim()));
    }
  }

  const list = doc.createElement("ul");
  list.setAttribute("class", "meta-list");
  list.appendChild(
    createTextElement(
      doc,
      "li",
      "",
      `citation_exists: ${String(payload?.citation_exists ?? false)}`
    )
  );
  list.appendChild(
    createTextElement(
      doc,
      "li",
      "",
      `effective_on_date: ${String(payload?.effective_on_date ?? "null")}`
    )
  );
  if (payload?.evidence_pack?.confidence) {
    list.appendChild(
      createTextElement(
        doc,
        "li",
        "",
        `confidence: ${payload.evidence_pack.confidence}`
      )
    );
  }

  const operativeCount = Array.isArray(payload?.operative_evidence)
    ? payload.operative_evidence.length
    : Array.isArray(payload?.evidence_pack?.evidence)
      ? payload.evidence_pack.evidence.length
      : 0;
  list.appendChild(
    createTextElement(doc, "li", "", `primary_evidence: ${operativeCount}`)
  );

  const vbhnCount = Array.isArray(payload?.vbhn_evidence)
    ? payload.vbhn_evidence.length
    : 0;
  if (vbhnCount > 0) {
    list.appendChild(
      createTextElement(doc, "li", "", `vbhn_reference_only: ${vbhnCount}`)
    );
  }
  card.appendChild(list);

  return card;
}

/**
 * Renders a point-in-time effectiveness result card using pure DOM APIs.
 */
export function buildEffectivenessCard(doc, payload, { lang = "vi" } = {}) {
  const strings = I18N[lang === "en" ? "en" : "vi"];
  const card = doc.createElement("article");
  card.setAttribute("class", "result-card");

  const status = String(payload?.effectiveness_status ?? "unknown");
  const isVbhn = Boolean(payload?.is_vbhn || isConsolidatedVbhn(payload));
  const rawSeverity = classifyEffectivenessStatus(status);
  const severity = isVbhn && rawSeverity === "ok" ? "warn" : rawSeverity;
  const badgeLabel =
    isVbhn && rawSeverity === "ok" ? "VBHN REFERENCE ONLY" : status.toUpperCase();

  const header = doc.createElement("div");
  header.setAttribute("class", "result-header");
  header.appendChild(
    createTextElement(doc, "h3", "result-title mono", payload?.uri ?? "URI")
  );
  header.appendChild(createBadge(doc, severity, badgeLabel));
  card.appendChild(header);

  if (isVbhn) {
    card.appendChild(createBanner(doc, "warn", strings.vbhnWarning));
  }

  const effWarnings = Array.isArray(payload?.warnings) ? payload.warnings : [];
  for (const w of effWarnings) {
    if (typeof w === "string" && w.trim()) {
      card.appendChild(createBanner(doc, "warn", w.trim()));
    }
  }

  const list = doc.createElement("ul");
  list.setAttribute("class", "meta-list");
  if (payload?.as_of_date) {
    list.appendChild(
      createTextElement(doc, "li", "", `as_of_date: ${payload.as_of_date}`)
    );
  }
  const edgeCount = Array.isArray(payload?.modifying_edges)
    ? payload.modifying_edges.length
    : 0;
  list.appendChild(
    createTextElement(doc, "li", "", `modifying_edges: ${edgeCount}`)
  );
  card.appendChild(list);

  return card;
}

const DEEP_LINK_LABELS = Object.freeze({
  gdt_taxpayer_lookup: "GDT Taxpayer Lookup (.gov.vn)",
  gdt_invoice_risk_lookup: "GDT E-Invoice Risk Portal (.gov.vn)",
  gdt_public_disclosure: "GDT Public Disclosure (.gov.vn)",
  moj_secured_transactions: "MOJ Secured Transactions (.gov.vn)",
  procurement_violators: "MPI Procurement Violators (.gov.vn)",
  court_judgments_search: "SPC Court Judgments (.gov.vn)",
});

/**
 * Renders a counterparty MST risk card with fail-closed HOLD / REFUSE banners.
 */
export function buildRiskCard(doc, payload, { lang = "vi" } = {}) {
  const strings = I18N[lang === "en" ? "en" : "vi"];
  const card = doc.createElement("article");
  card.setAttribute("class", "result-card");

  const gate = payload?.risk_gate ?? classifyRiskGate(payload);
  const badgeSeverity =
    gate.decision === "ALLOW"
      ? "ok"
      : gate.decision === "WARN"
        ? "warn"
        : "danger";

  const header = doc.createElement("div");
  header.setAttribute("class", "result-header");
  const entityName =
    payload?.entity_profile?.official_name ??
    payload?.entity_profile?.legal_name ??
    "";
  const titleText = entityName
    ? `${payload.tax_code ?? ""} — ${entityName}`
    : String(payload?.tax_code ?? "MST");
  header.appendChild(createTextElement(doc, "h3", "result-title", titleText));
  header.appendChild(createBadge(doc, badgeSeverity, gate.decision));
  card.appendChild(header);

  const bannerText =
    gate.decision === "REFUSE"
      ? strings.riskRefuseBanner
      : gate.decision === "HOLD"
        ? strings.riskHoldBanner
        : gate.decision === "WARN"
          ? strings.riskWarnBanner
          : strings.riskAllowBanner;
  card.appendChild(createBanner(doc, badgeSeverity, bannerText));

  const list = doc.createElement("ul");
  list.setAttribute("class", "meta-list");
  for (const reason of gate.reasons ?? []) {
    list.appendChild(createTextElement(doc, "li", "", reason));
  }
  const coverageDisclaimers = Array.isArray(payload?.coverage_disclaimers)
    ? payload.coverage_disclaimers
    : [];
  for (const disc of coverageDisclaimers) {
    if (typeof disc === "string" && disc.trim()) {
      list.appendChild(createTextElement(doc, "li", "", disc.trim()));
    }
  }
  card.appendChild(list);

  const rawDeepLinks = payload?.official_deep_links;
  const linkEntries = Array.isArray(rawDeepLinks)
    ? rawDeepLinks.map((item) => [
        item?.label || strings.officialSourceLink,
        item?.url,
      ])
    : rawDeepLinks && typeof rawDeepLinks === "object"
      ? Object.entries(rawDeepLinks).map(([key, url]) => [
          DEEP_LINK_LABELS[key] ?? key,
          url,
        ])
      : [];

  for (const [label, url] of linkEntries.slice(0, 6)) {
    const link = createSafeExternalLink(doc, url, label, {
      officialGovOnly: true,
    });
    if (link) {
      card.appendChild(link);
    }
  }

  return card;
}

function deriveProcedureLevelLabel(item) {
  const levels = [];
  if (item?.is_ministry) levels.push("MINISTRY");
  if (item?.is_province) levels.push("PROVINCE");
  if (item?.is_ward) levels.push("WARD");
  if (levels.length > 0) {
    return levels.join("/");
  }
  return String(item?.level ?? "DVCQG").toUpperCase();
}

/**
 * Renders a list of DVCQG administrative procedure cards using pure DOM APIs.
 */
export function buildProceduresCards(doc, payload, { lang = "vi" } = {}) {
  const strings = I18N[lang === "en" ? "en" : "vi"];
  const items = Array.isArray(payload?.items)
    ? payload.items
    : payload && typeof payload === "object" && payload.procedure_code
      ? [payload]
      : [];

  if (items.length === 0) {
    return [createTextElement(doc, "div", "empty-state", strings.noProceduresFound)];
  }

  return items.map((item) => {
    const card = doc.createElement("article");
    card.setAttribute("class", "result-card");

    const header = doc.createElement("div");
    header.setAttribute("class", "result-header");
    const code = item.procedure_code ?? item.code ?? "";
    const name = item.name ?? item.title ?? code;
    header.appendChild(
      createTextElement(
        doc,
        "h3",
        "result-title",
        code ? `${code} — ${name}` : name
      )
    );
    const hasDrift =
      Boolean(item.has_drift_alert) ||
      (Array.isArray(item.drift_alerts) && item.drift_alerts.length > 0);
    header.appendChild(
      createBadge(
        doc,
        hasDrift ? "warn" : "ok",
        hasDrift ? "DRIFT ALERT" : deriveProcedureLevelLabel(item)
      )
    );
    card.appendChild(header);

    const list = doc.createElement("ul");
    list.setAttribute("class", "meta-list");
    const agencyLabel =
      item.promulgating_agency_name ??
      item.promulgating_agency_code ??
      (typeof item.executing_agencies === "string" && item.executing_agencies.trim()
        ? item.executing_agencies.trim()
        : Array.isArray(item.executing_agencies) && item.executing_agencies.length > 0
          ? item.executing_agencies.map((a) => a?.name ?? a).filter(Boolean).join(", ")
          : null);
    if (agencyLabel) {
      list.appendChild(createTextElement(doc, "li", "", `agency: ${agencyLabel}`));
    }
    if (typeof item.legal_basis_count === "number") {
      list.appendChild(
        createTextElement(doc, "li", "", `legal_basis_count: ${item.legal_basis_count}`)
      );
    }
    if (list.childNodes.length > 0) {
      card.appendChild(list);
    }

    const link = createSafeExternalLink(
      doc,
      item.sanitized_source_url ?? item.source_url,
      strings.officialSourceLink,
      { officialGovOnly: true }
    );
    if (link) {
      card.appendChild(link);
    }

    return card;
  });
}

/**
 * Renders full contract scan results into `container` using strictly safe DOM APIs.
 */
export function renderScanResults(doc, container, scanResult, { lang = "vi" } = {}) {
  const strings = I18N[lang === "en" ? "en" : "vi"];
  clearChildren(container);

  const skipped = scanResult?.skipped ?? {};
  const ambiguousTaxCodes = Array.isArray(scanResult?.ambiguousTaxCodes)
    ? scanResult.ambiguousTaxCodes
    : [];
  const totalSkipped =
    (skipped.citations ?? 0) +
    (skipped.canonicalUris ?? 0) +
    (skipped.taxCodes ?? 0) +
    (skipped.procedureCodes ?? 0);
  if (scanResult?.truncated || totalSkipped > 0) {
    const details = [];
    if (scanResult?.truncated) details.push("text_truncated=true");
    if (skipped.citations > 0) details.push(`skipped_citations=${skipped.citations}`);
    if (skipped.canonicalUris > 0) details.push(`skipped_uris=${skipped.canonicalUris}`);
    if (skipped.taxCodes > 0) details.push(`skipped_mst=${skipped.taxCodes}`);
    if (skipped.procedureCodes > 0)
      details.push(`skipped_procedures=${skipped.procedureCodes}`);
    container.appendChild(
      createBanner(
        doc,
        "warn",
        `${strings.scanIncompleteWarning} (${details.join(", ")})`
      )
    );
  }

  if (ambiguousTaxCodes.length > 0) {
    container.appendChild(
      createBanner(
        doc,
        "warn",
        `${strings.ambiguousMstWarning} ${ambiguousTaxCodes.join(", ")}`
      )
    );
  }

  const totalCount =
    (scanResult?.citationResults?.length ?? 0) +
    (scanResult?.effectivenessResults?.length ?? 0) +
    (scanResult?.riskResults?.length ?? 0) +
    (scanResult?.procedureResults?.length ?? 0);

  if (totalCount === 0 && ambiguousTaxCodes.length === 0) {
    container.appendChild(
      createTextElement(doc, "div", "empty-state", strings.noEntitiesDetected)
    );
    return;
  }

  if (scanResult.citationResults?.length > 0) {
    container.appendChild(
      createTextElement(doc, "h2", "result-title", strings.sectionCitations)
    );
    for (const entry of scanResult.citationResults) {
      const citationLabel =
        [entry.input?.citedArticle, entry.input?.citedDocNumber]
          .filter(Boolean)
          .join(" — ") ||
        entry.input?.raw ||
        "Citation";
      if (entry.ok) {
        container.appendChild(
          buildCitationCard(doc, entry.data, {
            label: citationLabel,
            lang,
            articleUnresolved: Boolean(entry.input?.articleUnresolved),
          })
        );
      } else {
        container.appendChild(
          createBanner(doc, "danger", `${citationLabel}: ${entry.error}`)
        );
      }
    }
  }

  if (scanResult.effectivenessResults?.length > 0) {
    container.appendChild(
      createTextElement(doc, "h2", "result-title", strings.sectionEffectiveness)
    );
    for (const entry of scanResult.effectivenessResults) {
      if (entry.ok) {
        container.appendChild(buildEffectivenessCard(doc, entry.data, { lang }));
      } else {
        container.appendChild(
          createBanner(doc, "danger", `${entry.input}: ${entry.error}`)
        );
      }
    }
  }

  if (scanResult.riskResults?.length > 0) {
    container.appendChild(
      createTextElement(doc, "h2", "result-title", strings.sectionRisk)
    );
    for (const entry of scanResult.riskResults) {
      if (entry.ok) {
        container.appendChild(buildRiskCard(doc, entry.data, { lang }));
      } else {
        container.appendChild(
          createBanner(doc, "danger", `${entry.input}: ${entry.error}`)
        );
      }
    }
  }

  if (scanResult.procedureResults?.length > 0) {
    container.appendChild(
      createTextElement(doc, "h2", "result-title", strings.sectionProcedures)
    );
    for (const entry of scanResult.procedureResults) {
      if (entry.ok) {
        for (const card of buildProceduresCards(doc, entry.data, { lang })) {
          container.appendChild(card);
        }
      } else {
        container.appendChild(
          createBanner(doc, "danger", `${entry.input}: ${entry.error}`)
        );
      }
    }
  }
}

/**
 * Renders a single Corporate Legal Playbook finding card with redline suggestion
 * and checklist using pure DOM APIs (zero innerHTML).
 */
export function buildPlaybookFindingCard(doc, finding, { lang = "vi" } = {}) {
  const strings = I18N[lang === "en" ? "en" : "vi"];
  const card = doc.createElement("article");
  card.setAttribute("class", "result-card");

  const severity =
    finding?.severity === "high"
      ? "danger"
      : finding?.severity === "medium"
        ? "warn"
        : "ok";
  const badgeText = String(finding?.severity ?? "medium").toUpperCase();

  const header = doc.createElement("div");
  header.setAttribute("class", "result-header");
  header.appendChild(
    createTextElement(doc, "h3", "result-title", finding?.title ?? finding?.ruleId ?? "Rule")
  );
  header.appendChild(createBadge(doc, severity, badgeText));
  card.appendChild(header);

  if (finding?.riskSummary) {
    card.appendChild(createTextElement(doc, "p", "redline-text", finding.riskSummary));
  }

  if (finding?.matchedExcerpt) {
    const excerpt = doc.createElement("blockquote");
    excerpt.setAttribute("class", "excerpt-box");
    excerpt.textContent = redactSecrets(
      `${strings.playbookExcerptLabel}: "${finding.matchedExcerpt}"`
    );
    card.appendChild(excerpt);
  }

  if (finding?.redlineSuggestion) {
    const redlineBox = doc.createElement("div");
    redlineBox.setAttribute("class", "redline-box");
    redlineBox.appendChild(
      createTextElement(doc, "p", "redline-label", strings.playbookRedlineLabel)
    );
    redlineBox.appendChild(
      createTextElement(doc, "p", "redline-text", finding.redlineSuggestion)
    );
    card.appendChild(redlineBox);
  }

  if (Array.isArray(finding?.checklist) && finding.checklist.length > 0) {
    card.appendChild(
      createTextElement(doc, "p", "section-label", strings.playbookChecklistLabel)
    );
    const list = doc.createElement("ul");
    list.setAttribute("class", "meta-list");
    for (const item of finding.checklist) {
      list.appendChild(createTextElement(doc, "li", "", item));
    }
    card.appendChild(list);
  }

  if (Array.isArray(finding?.statutoryRefs) && finding.statutoryRefs.length > 0) {
    card.appendChild(
      createTextElement(doc, "p", "section-label", strings.playbookStatutoryLabel)
    );
    const refList = doc.createElement("ul");
    refList.setAttribute("class", "meta-list");
    for (const ref of finding.statutoryRefs) {
      const refHeader = [ref.article, ref.doc_number, ref.canonical_uri]
        .filter(Boolean)
        .join(" · ");
      refList.appendChild(
        createTextElement(doc, "li", "", `${refHeader} — ${ref.note ?? ""}`)
      );
    }
    card.appendChild(refList);
  }

  return card;
}

/**
 * Renders offline Corporate Legal Playbook evaluation results into `container`
 * using strictly safe DOM APIs (zero innerHTML) with explicit EN/VI disclaimer.
 */
export function renderPlaybookResults(doc, container, evaluation, { lang = "vi" } = {}) {
  const strings = I18N[lang === "en" ? "en" : "vi"];
  clearChildren(container);

  if (evaluation?.truncated) {
    container.appendChild(createBanner(doc, "warn", strings.playbookTruncatedWarning));
  }

  const summary = evaluation?.summary ?? {
    totalRulesEvaluated: 0,
    matchedCount: 0,
    passedCount: 0,
    highCount: 0,
    mediumCount: 0,
    lowCount: 0,
    overallRisk: "CLEAR",
  };

  if (summary.matchedCount === 0) {
    if (evaluation?.truncated || summary.overallRisk === "INCOMPLETE") {
      container.appendChild(createBanner(doc, "warn", strings.playbookIncompleteBanner));
    } else {
      container.appendChild(createBanner(doc, "ok", strings.playbookClearBanner));
    }
  } else {
    const summarySeverity =
      summary.overallRisk === "HIGH"
        ? "danger"
        : summary.overallRisk === "MEDIUM"
          ? "warn"
          : "ok";
    const summaryLine = `${strings.playbookMatchedPrefix}: ${summary.overallRisk} (findings=${summary.matchedCount}, high=${summary.highCount}, medium=${summary.mediumCount}, low=${summary.lowCount}, passed=${summary.passedCount}/${summary.totalRulesEvaluated})`;
    container.appendChild(createBanner(doc, summarySeverity, summaryLine));
  }

  for (const finding of evaluation?.findings ?? []) {
    container.appendChild(buildPlaybookFindingCard(doc, finding, { lang }));
  }

  if (Array.isArray(evaluation?.passedRules) && evaluation.passedRules.length > 0) {
    const passedCard = doc.createElement("article");
    passedCard.setAttribute("class", "result-card");
    passedCard.appendChild(
      createTextElement(doc, "h3", "result-title", strings.playbookPassedSection)
    );
    const list = doc.createElement("ul");
    list.setAttribute("class", "meta-list");
    for (const item of evaluation.passedRules) {
      const safeguards = Array.isArray(item.matchedSafeguards)
        ? ` [${item.matchedSafeguards.join(", ")}]`
        : "";
      list.appendChild(createTextElement(doc, "li", "", `${item.title}${safeguards}`));
    }
    passedCard.appendChild(list);
    container.appendChild(passedCard);
  }

  container.appendChild(
    createTextElement(
      doc,
      "p",
      "playbook-note",
      evaluation?.disclaimer || strings.legalDisclaimer
    )
  );
}

function getSessionValue(key, fallback = "") {
  try {
    return globalThis.sessionStorage?.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function setSessionValue(key, value) {
  try {
    if (value) {
      globalThis.sessionStorage?.setItem(key, value);
    } else {
      globalThis.sessionStorage?.removeItem(key);
    }
  } catch {
    // Ignore storage restriction errors in sandboxed iframes
  }
}

function readSelectionFromWord() {
  if (
    typeof globalThis.Office === "undefined" ||
    typeof globalThis.Word === "undefined" ||
    typeof globalThis.Word.run !== "function"
  ) {
    return Promise.resolve({ available: false, text: "" });
  }
  return globalThis.Word.run(async (context) => {
    const selection = context.document.getSelection();
    selection.load("text");
    await context.sync();
    return {
      available: true,
      text: typeof selection.text === "string" ? selection.text.trim() : "",
    };
  });
}

function initTaskpane() {
  if (typeof globalThis.document === "undefined") {
    return;
  }
  const doc = globalThis.document;
  let currentLang = getSessionValue(STORAGE_KEY_LANG, "vi") === "en" ? "en" : "vi";

  const statusBar = doc.getElementById("status-bar");
  const resultsContainer = doc.getElementById("results-container");
  const settingsDrawer = doc.getElementById("settings-drawer");
  const btnToggleSettings = doc.getElementById("btn-toggle-settings");
  const btnLangToggle = doc.getElementById("btn-lang-toggle");
  const selectApiHost = doc.getElementById("select-api-host");
  const inputApiKey = doc.getElementById("input-api-key");

  if (!statusBar || !resultsContainer) {
    return;
  }

  function applyI18n(lang) {
    const strings = I18N[lang];
    doc.documentElement.setAttribute("lang", lang);
    for (const el of doc.querySelectorAll("[data-i18n]")) {
      const key = el.getAttribute("data-i18n");
      if (key && strings[key]) {
        el.textContent = strings[key];
      }
    }
    for (const el of doc.querySelectorAll("[data-i18n-placeholder]")) {
      const key = el.getAttribute("data-i18n-placeholder");
      if (key && strings[key]) {
        el.setAttribute("placeholder", strings[key]);
      }
    }
    for (const el of doc.querySelectorAll("[data-i18n-aria]")) {
      const key = el.getAttribute("data-i18n-aria");
      if (key && strings[key]) {
        el.setAttribute("aria-label", strings[key]);
      }
    }
    if (btnLangToggle) {
      btnLangToggle.textContent = lang === "vi" ? "EN" : "VI";
    }
  }

  function setStatus(message, isError = false) {
    if (!message) {
      statusBar.hidden = true;
      statusBar.textContent = "";
      statusBar.classList.remove("is-error");
      return;
    }
    statusBar.hidden = false;
    statusBar.textContent = redactSecrets(message);
    statusBar.classList.toggle("is-error", isError);
  }

  function getClient() {
    const savedBase = getSessionValue(STORAGE_KEY_BASE_URL, DEFAULT_API_BASE_URL);
    const baseUrl = isAllowedApiBaseUrl(savedBase)
      ? savedBase
      : DEFAULT_API_BASE_URL;
    const apiKey = getSessionValue(STORAGE_KEY_API_KEY, "");
    return createWordAddinApiClient({ baseUrl, apiKey });
  }

  // Hydrate settings & default date
  const today = formatVietnamTodayIsoDate();
  const scanDateInput = doc.getElementById("input-scan-date");
  const citationDateInput = doc.getElementById("input-citation-date");
  if (scanDateInput) scanDateInput.value = today;
  if (citationDateInput) citationDateInput.value = today;

  if (selectApiHost) {
    const savedBase = getSessionValue(STORAGE_KEY_BASE_URL, DEFAULT_API_BASE_URL);
    selectApiHost.value = isAllowedApiBaseUrl(savedBase)
      ? savedBase
      : DEFAULT_API_BASE_URL;
  }
  if (inputApiKey) {
    inputApiKey.value = getSessionValue(STORAGE_KEY_API_KEY, "");
  }

  applyI18n(currentLang);

  // Language toggle
  btnLangToggle?.addEventListener("click", () => {
    currentLang = currentLang === "vi" ? "en" : "vi";
    setSessionValue(STORAGE_KEY_LANG, currentLang);
    applyI18n(currentLang);
  });

  // Settings drawer toggle
  btnToggleSettings?.addEventListener("click", () => {
    if (!settingsDrawer) return;
    const willShow = settingsDrawer.hidden;
    settingsDrawer.hidden = !willShow;
    btnToggleSettings.setAttribute("aria-expanded", String(willShow));
  });

  // Settings form
  doc.getElementById("form-settings")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const chosenBase = selectApiHost?.value ?? DEFAULT_API_BASE_URL;
    if (isAllowedApiBaseUrl(chosenBase)) {
      setSessionValue(STORAGE_KEY_BASE_URL, chosenBase);
    }
    setSessionValue(STORAGE_KEY_API_KEY, inputApiKey?.value?.trim() ?? "");
    setStatus(I18N[currentLang].statusSettingsSaved, false);
    if (settingsDrawer) {
      settingsDrawer.hidden = true;
      btnToggleSettings?.setAttribute("aria-expanded", "false");
    }
  });

  doc.getElementById("btn-clear-key")?.addEventListener("click", () => {
    if (inputApiKey) inputApiKey.value = "";
    setSessionValue(STORAGE_KEY_API_KEY, "");
    setStatus(I18N[currentLang].statusKeyCleared, false);
  });

  // Tabs
  for (const tabBtn of doc.querySelectorAll(".tab-btn")) {
    tabBtn.addEventListener("click", () => {
      const activeTab = tabBtn.getAttribute("data-tab");
      for (const btn of doc.querySelectorAll(".tab-btn")) {
        const isSelected = btn.getAttribute("data-tab") === activeTab;
        btn.classList.toggle("is-active", isSelected);
        btn.setAttribute("aria-selected", String(isSelected));
      }
      for (const panel of doc.querySelectorAll(".tab-panel")) {
        panel.hidden = panel.getAttribute("data-panel") !== activeTab;
      }
    });
  }

  let activeRequestSeq = 0;

  // Read Word selection button
  doc.getElementById("btn-read-selection")?.addEventListener("click", async () => {
    try {
      const { available, text } = await readSelectionFromWord();
      if (!available) {
        setStatus(I18N[currentLang].statusWordUnavailable, false);
        return;
      }
      if (!text) {
        setStatus(I18N[currentLang].statusSelectionEmpty, false);
        return;
      }
      activeRequestSeq += 1;
      clearChildren(resultsContainer);
      const textarea = doc.getElementById("input-scan-text");
      if (textarea) textarea.value = text;
      setStatus(I18N[currentLang].statusSelectionLoaded, false);
    } catch (err) {
      setStatus(err?.message ?? String(err), true);
    }
  });

  // Form 1: Scan selection
  doc.getElementById("form-scan")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const seq = ++activeRequestSeq;
    const text = doc.getElementById("input-scan-text")?.value ?? "";
    const asOfDate = scanDateInput?.value || today;
    clearChildren(resultsContainer);
    setStatus(I18N[currentLang].statusLoading, false);
    try {
      const scanResult = await getClient().scanContractSelection(text, { asOfDate });
      if (seq !== activeRequestSeq) return;
      renderScanResults(doc, resultsContainer, scanResult, { lang: currentLang });
      setStatus("");
    } catch (err) {
      if (seq !== activeRequestSeq) return;
      setStatus(err?.message ?? String(err), true);
    }
  });

  // Form 2: Citation / Effectiveness
  doc.getElementById("form-citation")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const seq = ++activeRequestSeq;
    const mode = doc.getElementById("select-citation-mode")?.value ?? "verify";
    const citedDoc = doc.getElementById("input-cited-doc")?.value?.trim() ?? "";
    const citedArticle = doc.getElementById("input-cited-article")?.value?.trim() ?? "";
    const claimText = doc.getElementById("input-claim-text")?.value?.trim() || citedDoc;
    const asOfDate = citationDateInput?.value || today;

    clearChildren(resultsContainer);
    setStatus(I18N[currentLang].statusLoading, false);
    try {
      if (mode === "effectiveness") {
        const data = await getClient().checkEffectiveness({
          docUriOrNodeUri: citedDoc,
          asOfDate,
        });
        if (seq !== activeRequestSeq) return;
        resultsContainer.appendChild(
          buildEffectivenessCard(doc, data, { lang: currentLang })
        );
      } else {
        const data = await getClient().verifyCitation({
          claimText,
          citedDocNumber: citedDoc,
          citedArticle: citedArticle || undefined,
          asOfDate,
        });
        if (seq !== activeRequestSeq) return;
        resultsContainer.appendChild(
          buildCitationCard(doc, data, {
            label: [citedArticle, citedDoc].filter(Boolean).join(" — "),
            lang: currentLang,
          })
        );
      }
      setStatus("");
    } catch (err) {
      if (seq !== activeRequestSeq) return;
      setStatus(err?.message ?? String(err), true);
    }
  });

  // Form 3: MST Risk
  doc.getElementById("form-risk")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const seq = ++activeRequestSeq;
    const taxCode = doc.getElementById("input-risk-taxcode")?.value?.trim() ?? "";
    clearChildren(resultsContainer);
    setStatus(I18N[currentLang].statusLoading, false);
    try {
      const data = await getClient().lookupBusinessRisk({ taxCode });
      if (seq !== activeRequestSeq) return;
      resultsContainer.appendChild(buildRiskCard(doc, data, { lang: currentLang }));
      setStatus("");
    } catch (err) {
      if (seq !== activeRequestSeq) return;
      setStatus(err?.message ?? String(err), true);
    }
  });

  // Form 4: DVCQG Procedures
  doc.getElementById("form-procedure")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const seq = ++activeRequestSeq;
    const query = doc.getElementById("input-procedure-query")?.value?.trim() ?? "";
    const level = doc.getElementById("select-procedure-level")?.value ?? "";
    clearChildren(resultsContainer);
    setStatus(I18N[currentLang].statusLoading, false);
    try {
      const data = await getClient().searchProcedures({
        q: query,
        level: level || undefined,
        pageSize: 10,
      });
      if (seq !== activeRequestSeq) return;
      for (const card of buildProceduresCards(doc, data, { lang: currentLang })) {
        resultsContainer.appendChild(card);
      }
      setStatus("");
    } catch (err) {
      if (seq !== activeRequestSeq) return;
      setStatus(err?.message ?? String(err), true);
    }
  });

  // Read Word selection for Playbook tab
  doc.getElementById("btn-playbook-read-selection")?.addEventListener("click", async () => {
    try {
      const { available, text } = await readSelectionFromWord();
      if (!available) {
        setStatus(I18N[currentLang].statusWordUnavailable, false);
        return;
      }
      if (!text) {
        setStatus(I18N[currentLang].statusSelectionEmpty, false);
        return;
      }
      activeRequestSeq += 1;
      clearChildren(resultsContainer);
      const textarea = doc.getElementById("input-playbook-text");
      if (textarea) textarea.value = text;
      setStatus(I18N[currentLang].statusSelectionLoaded, false);
    } catch (err) {
      setStatus(err?.message ?? String(err), true);
    }
  });

  // Form 5: Offline Corporate Legal Playbook & Redline Checklist
  doc.getElementById("form-playbook")?.addEventListener("submit", (event) => {
    event.preventDefault();
    activeRequestSeq += 1;
    const presetId =
      doc.getElementById("select-playbook-preset")?.value ?? "vn-corporate-tech-game";
    const category = doc.getElementById("select-playbook-category")?.value ?? "";
    const text = doc.getElementById("input-playbook-text")?.value ?? "";
    if (!text.trim()) {
      clearChildren(resultsContainer);
      setStatus(I18N[currentLang].playbookEmptyInput, true);
      return;
    }
    try {
      const playbook =
        DEFAULT_PLAYBOOKS[presetId] ?? VN_CORPORATE_TECH_GAME_PLAYBOOK;
      const evaluation = evaluatePlaybook(text, playbook, {
        lang: currentLang,
        categories: category ? [category] : null,
      });
      renderPlaybookResults(doc, resultsContainer, evaluation, {
        lang: currentLang,
      });
      setStatus("");
    } catch (err) {
      setStatus(err?.message ?? String(err), true);
    }
  });
}

if (typeof globalThis.Office !== "undefined" && typeof globalThis.Office.onReady === "function") {
  globalThis.Office.onReady(() => initTaskpane());
} else if (typeof globalThis.document !== "undefined") {
  if (globalThis.document.readyState === "loading") {
    globalThis.document.addEventListener("DOMContentLoaded", initTaskpane);
  } else {
    initTaskpane();
  }
}
