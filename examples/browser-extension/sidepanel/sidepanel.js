/**
 * Luat.app Chrome/Edge MV3 Side Panel UI (bilingual VI/EN).
 *
 * Security invariants:
 * - Zero inline scripts or event handlers.
 * - Zero dynamic code execution or raw HTML injection sinks.
 * - All dynamic DOM nodes are built via document.createElement() + textContent.
 * - All external links are validated for https:// + domain allowlists and open with
 *   target="_blank" and rel="noopener noreferrer".
 *
 * @license Apache-2.0
 */

export const STORAGE_LOCALE_KEY = "dosLawLocale";
export const PENDING_LOOKUP_KEY = "dosLawPendingLookup";

export const TABS = Object.freeze([
  "citation",
  "precedent",
  "template",
  "risk",
  "hs",
  "procedure",
  "compliance",
]);

const OFFICIAL_PRECEDENT_HOST = "anle.toaan.gov.vn";
const OFFICIAL_DVCQG_HOST = "dichvucong.gov.vn";
const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";
const OFFICIAL_GOV_EXACT_HOSTS = new Set(["vbpl.vn", "quochoi.vn"]);
const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DOCX_DOWNLOAD_PATH_RE =
  /^\/v1\/law\/templates\/curated:[a-z0-9]+(?:-[a-z0-9]+)*\/docx$/;
const ADVERSE_TAX_STATUS_CODES = new Set(["01", "03", "04", "05", "06"]);
const CRITICAL_INVOICE_VERDICTS = new Set([
  "issued_during_adverse_notice_window",
  "seller_not_found",
]);

export const I18N = Object.freeze({
  vi: Object.freeze({
    appTitle: "Luat.app",
    appSubtitle: "DOS.AI Legal Intelligence",
    langToggleAria: "Chuyển sang tiếng Anh",
    langToggleLabel: "EN",
    settingsAria: "Mở trang cài đặt API",
    tabBarAria: "Các quy trình tra cứu pháp lý",
    resultsAria: "Kết quả tra cứu",
    tabCitation: "Hiệu lực & Trích dẫn",
    tabPrecedent: "Án lệ TANDTC",
    tabTemplate: "Biểu mẫu .gov.vn",
    tabRisk: "Rủi ro MST & Hóa đơn",
    tabHs: "Mã HS & Thuế FTA",
    tabProcedure: "Thủ tục TTHC",
    tabCompliance: "Quét 4 ngành VN",
    citationQueryLabel: "Trích dẫn, Canonical URI hoặc từ khóa",
    citationQueryPlaceholder: "Ví dụ: Điều 10 Luật Doanh nghiệp 2020 hoặc vn/luat/2020/59-2020-qh14",
    citationModeLabel: "Chế độ",
    modeEffectiveness: "Kiểm tra hiệu lực",
    modeCitation: "Xác minh trích dẫn",
    modeSearch: "Tra cứu văn bản",
    asOfDateLabel: "Ngày hiệu lực",
    submitCitation: "Tra cứu hiệu lực",
    precedentQueryLabel: "Số án lệ hoặc từ khóa pháp lý",
    precedentQueryPlaceholder: "Ví dụ: Án lệ số 08/2016/AL hoặc lãi suất nợ quá hạn",
    submitPrecedent: "Tìm Án lệ TANDTC",
    templateQueryLabel: "Tên biểu mẫu, mã mẫu hoặc thủ tục",
    templateQueryPlaceholder: "Ví dụ: 01/GTGT, giấy đề nghị đăng ký doanh nghiệp",
    submitTemplate: "Tìm biểu mẫu .gov.vn",
    riskTaxCodeLabel: "Mã số thuế (MST) hoặc CCCD",
    riskTaxCodePlaceholder: "10 chữ số, 10-3 chi nhánh hoặc 12 số CCCD",
    riskInvoiceDateLabel: "Ngày lập hóa đơn (tùy chọn)",
    submitRisk: "Kiểm tra rủi ro MST",
    emptyStateHint: "Chọn văn bản trên bất kỳ trang web nào và nhấp chuột phải, hoặc nhập truy vấn ở trên để tra cứu qua DOS.AI Law API.",
    loadingText: "Đang tra cứu qua DOS.AI Law API...",
    noResults: "Không tìm thấy kết quả phù hợp.",
    queryRequired: "Vui lòng nhập nội dung cần tra cứu.",
    runtimeUnavailable: "Không thể kết nối tới Service Worker của tiện ích.",
    lookupFailed: "Tra cứu thất bại",
    vbhnNoticeTitle: "Lưu ý tách biệt Văn bản hợp nhất (VBHN)",
    vbhnNoticeBody: "VBHN chỉ có giá trị tham khảo kỹ thuật hợp nhất và không thay thế văn bản quy phạm pháp luật gốc hoặc văn bản sửa đổi, bổ sung có hiệu lực pháp lý.",
    canonicalUriPrefix: "URI: ",
    statusEffective: "Còn hiệu lực",
    statusAmended: "Sửa đổi một phần",
    statusExpired: "Hết hiệu lực",
    statusNotYetEffective: "Chưa có hiệu lực",
    statusUnknown: "Chưa xác định",
    verdictSupported: "Trích dẫn hợp lệ",
    verdictPartiallySupported: "Hỗ trợ một phần",
    verdictContradicted: "Mâu thuẫn",
    verdictNotFound: "Không tìm thấy",
    verdictExpired: "Hết hiệu lực",
    precedentVerifiedLink: "Mở trên anle.toaan.gov.vn (chính thức)",
    precedentUnverifiedNote: "Liên kết không thuộc cổng chính thức anle.toaan.gov.vn — đã ẩn vì an toàn.",
    templateDownloadLink: "Tải biểu mẫu chính thức (.gov.vn)",
    templateBlockedLink: "Liên kết tải xuống không thuộc tên miền *.gov.vn / vbpl.vn / quochoi.vn hợp lệ — đã chặn.",
    templateFormCodePrefix: "Mã mẫu: ",
    templateSourcePrefix: "Nguồn: ",
    templateLanguagePrefix: "Ngôn ngữ: ",
    templateCategoryPrefix: "Danh mục: ",
    templatePlaceholdersHeading: "Trường cần điền:",
    templateSectionsHeading: "Cấu trúc điều khoản:",
    templateComplianceNotesHeading: "Lưu ý tuân thủ:",
    templateDocxDownloadBadge: "Tải mẫu hợp đồng (.docx)",
    templateDocxBlockedNote: "Đường dẫn tải .docx không hợp lệ — đã chặn.",
    templateDocxDownloading: "Đang tải tệp .docx...",
    templateDocxDownloadFailed: "Không thể tải tệp .docx",
    riskDecisionHold: "HOLD — TẠM DỪNG GIAO DỊCH",
    riskDecisionRefuse: "REFUSE — TỪ CHỐI / THIẾU CHỨNG CỨ",
    riskDecisionWarn: "WARN — CẢNH BÁO RỦI RO",
    riskDecisionAllow: "ALLOW — CHƯA GHI NHẬN CẢNH BÁO",
    riskFailClosedError: "Không thể xác minh rủi ro MST (cơ chế fail-closed buộc tạm dừng HOLD).",
    riskReasonRefuse: "Hệ thống không đủ bằng chứng hoặc yêu cầu từ chối giao dịch.",
    riskReasonHold: "Phát hiện rủi ro CAO/NGHIÊM TRỌNG hoặc tình trạng thuế/hóa đơn bất lợi.",
    riskReasonWarn: "Ghi nhận lưu ý hoặc cảnh báo rủi ro cần kiểm tra thủ công.",
    riskReasonAllow: "MST đang hoạt động và chưa ghi nhận thông báo rủi ro bất lợi.",
    riskTaxCodePrefix: "MST/CCCD: ",
    riskTaxStatusPrefix: "Tình trạng thuế: ",
    riskInvoiceVerdictPrefix: "Kiểm tra hóa đơn: ",
    riskNoticesHeading: "Cảnh báo ghi nhận:",
    hsQueryLabel: "Mã HS 8 số hoặc tên hàng hóa",
    hsQueryPlaceholder: "Ví dụ: 8471.30.20, 01012100 hoặc máy tính xách tay",
    hsRegimeLabel: "Biểu thuế / FTA",
    hsRegimeAll: "Tất cả 21 biểu thuế (tính thuế mặc định MFN)",
    hsCifLabel: "Trị giá CIF (tùy chọn)",
    hsCifPlaceholder: "VD: 100000000",
    hsCurrencyLabel: "Tiền tệ",
    hsExchangeRateLabel: "Tỷ giá USD/VND (khi chọn USD)",
    hsExchangeRatePlaceholder: "VD: 25400",
    submitHs: "Tra cứu Mã HS & Thuế FTA",
    hsDisclaimerTitle: "Tuyên bố miễn trừ trách nhiệm (Không phải tư vấn thuế/hải quan)",
    hsDisclaimerBody: "Thông tin mã HS và ước tính thuế xuất nhập khẩu/FTA chỉ mang tính tham khảo, KHÔNG phải tư vấn pháp lý, tư vấn thuế, tư vấn hải quan hay dịch vụ chuyên môn. Luôn đối chiếu biểu thuế hiện hành của Bộ Tài chính, quy tắc xuất xứ C/O và quyết định phân loại của Cơ quan Hải quan.",
    hsMfnPrefix: "MFN: ",
    hsBestFtaPrefix: "FTA tốt nhất: ",
    hsCoFormPrefix: "Mẫu C/O: ",
    hsRatesHeading: "Biểu thuế suất áp dụng:",
    hsBreadcrumbHeading: "Cấu trúc phân nhóm HS:",
    hsChildrenHeading: "Mã HS con trực thuộc:",
    hsCalcHeading: "Ước tính thuế nhập khẩu & tổng chi phí:",
    hsCifVndPrefix: "Trị giá CIF (VND): ",
    hsImportDutyPrefix: "Thuế nhập khẩu: ",
    hsSctPrefix: "Thuế TTĐB (SCT): ",
    hsVatPrefix: "Thuế GTGT (VAT): ",
    hsTotalTaxPrefix: "Tổng thuế ước tính: ",
    hsLandedCostPrefix: "Tổng chi phí sau thuế: ",
    hsOfficialSourceLink: "Nguồn Nghị định chính thức (.gov.vn)",
    hsUsdFxRequired: "Vui lòng nhập tỷ giá USD/VND hợp lệ khi chọn tiền tệ USD.",
    hsInvalidNumber: "Trị giá CIF hoặc tỷ giá USD/VND không hợp lệ (chỉ nhập số dương, không dùng dấu phẩy/chấm phân cách hàng nghìn).",
    procedureQueryLabel: "Mã thủ tục DVCQG hoặc từ khóa TTHC",
    procedureQueryPlaceholder: "Ví dụ: 2.002043, 1.001193, 1.004602 hoặc đăng ký doanh nghiệp",
    procedurePresetsAria: "Tra nhanh mã TTHC #545",
    procedurePresetEnterprise: "2.002043 · Thành lập CTCP (#545)",
    procedurePresetBirth: "1.001193 · Khai sinh",
    procedurePresetTravel: "1.004602 · Lữ hành QT",
    procedureLevelLabel: "Cấp thực hiện",
    procedureLevelAll: "Tất cả cấp",
    procedureLevelMinistry: "Cấp Bộ",
    procedureLevelProvince: "Cấp Tỉnh",
    procedureLevelWard: "Cấp Xã/Phường",
    procedureAsOfDateLabel: "Ngày hiệu lực (tra theo mã/slug)",
    submitProcedure: "Tra cứu Thủ tục hành chính (TTHC)",
    procedureDisclaimerTitle: "Tuyên bố miễn trừ trách nhiệm (Không phải tư vấn pháp lý)",
    procedureDisclaimerBody: "Thông tin thủ tục hành chính (TTHC), thành phần hồ sơ, lệ phí và cảnh báo hiệu lực căn cứ pháp lý chỉ mang tính tham khảo, KHÔNG phải tư vấn pháp lý hay dịch vụ hành chính công thay mặt cơ quan nhà nước. Luôn đối chiếu quyết định công bố TTHC hiện hành và nộp hồ sơ trực tiếp tại https://dichvucong.gov.vn/.",
    procedureDriftAlertTitle: "CẢNH BÁO SAI LỆCH CĂN CỨ PHÁP LÝ (LEGAL-BASIS DRIFT)",
    procedureDriftAlertBody: "Một hoặc nhiều văn bản căn cứ pháp lý của TTHC này đã hết hiệu lực, bị bãi bỏ một phần hoặc sửa đổi. Cần kiểm tra trước khi nộp hồ sơ.",
    procedureDriftBadge: "Cảnh báo hiệu lực căn cứ",
    procedureFullProcessBadge: "Trực tuyến toàn trình",
    procedureOfflineOnlyBadge: "Chỉ nộp trực tiếp",
    procedureAgencyPrefix: "Cơ quan: ",
    procedureLegalBasesHeading: "Căn cứ pháp lý:",
    procedureDossierHeading: "Thành phần hồ sơ:",
    procedureMethodsHeading: "Cách thức thực hiện & Lệ phí:",
    procedureStepsHeading: "Trình tự thực hiện:",
    procedureOfficialLink: "Mở trên dichvucong.gov.vn (chính thức)",
    procedureBlockedLink: "Liên kết không thuộc cổng chính thức https://dichvucong.gov.vn/ — đã chặn vì an toàn.",
    complianceTextLabel: "Văn bản trang web, điều khoản hợp đồng hoặc quảng cáo",
    complianceTextPlaceholder: "Dán đoạn văn bản để quét BĐS (29/2023), FinTech/AML (14/2022, 52/2024), Y tế/Mỹ phẩm (15/2018), Thuế & TMĐT (252/2026, 248/2026, 122/2025; trước 01/07/2026: 117/2025) & TTHC #545 / HS...",
    complianceVerticalLabel: "Lĩnh vực quét",
    complianceVerticalAll: "Tất cả 4 ngành + #545",
    complianceVerticalRealEstate: "Bất động sản (31/2024 & 29/2023)",
    complianceVerticalFintech: "FinTech & AML (14/2022 & 52/2024)",
    complianceVerticalHealthcare: "Y tế, Mỹ phẩm & TPBVSK (15/2018)",
    complianceVerticalEcommerce: "Thuế & TMĐT (252/2026 · 248/2026 · 122/2025)",
    complianceLiveVerifyLabel: "Xác minh trực tuyến mã TTHC & HS qua DOS.AI API (khi đã có API Key)",
    submitCompliance: "Quét tuân thủ 4 ngành VN",
    complianceDisclaimerTitle: "Miễn trừ trách nhiệm (Không phải tư vấn pháp lý / y tế / thuế)",
    complianceDisclaimerBody: "Không phải tư vấn pháp lý, không phải tư vấn y tế và không phải tư vấn thuế. Kết quả quét tuân thủ tự động 4 ngành Việt Nam (BĐS, FinTech/AML, Y tế/Mỹ phẩm/TPBVSK, Thuế & Sàn TMĐT 252/2026 · 248/2026 · 122/2025 từ 01/07/2026; 117/2025 trước 01/07/2026) cùng tra cứu TTHC #545 & Mã HS/FTA chỉ mang tính tham khảo. Luôn đối chiếu văn bản gốc tại https://luat.app/, https://dichvucong.gov.vn/ và tham vấn chuyên gia có thẩm quyền.",
    complianceDecisionHold: "HOLD — PHÁT HIỆN RỦI RO TUÂN THỦ NGHIÊM TRỌNG",
    complianceDecisionWarn: "WARN — CẦN RÀ SOÁT CẢNH BÁO TUÂN THỦ",
    complianceDecisionAllow: "ALLOW — CHƯA PHÁT HIỆN VI PHẠM TRONG VĂN BẢN",
    complianceSummaryPrefix: "Phát hiện: ",
    complianceNoFindings: "Chưa phát hiện dấu hiệu vi phạm tuân thủ trong đoạn văn bản đã quét.",
    complianceDetectedTthcHeading: "Mã TTHC DVCQG phát hiện (#545):",
    complianceDetectedHsHeading: "Mã HS 8 số & Biểu thuế FTA (21 biểu thuế):",
    complianceEcommerceRatesHeading: "Biểu thuế khấu trừ sàn TMĐT — Nghị định 117/2025/NĐ-CP (01/07/2025 – 30/06/2026):",
    complianceEcommerceRatesHeading2026: "Khấu trừ sàn TMĐT & Quản lý thuế — Nghị định 252/2026/NĐ-CP & Luật 122/2025/QH15 + NĐ 248/2026/NĐ-CP (từ 01/07/2026):",
    complianceRateGoods: "Hàng hóa: GTGT 1% · TNCN 0,5% (cư trú) / 1% (không cư trú)",
    complianceRateServices: "Dịch vụ: GTGT 5% · TNCN 2% (cư trú) / 5% (không cư trú)",
    complianceRateTransport: "Vận tải / DV gắn với hàng hóa: GTGT 3% · TNCN 1,5% (cư trú) / 2% (không cư trú)",
    complianceRateUnclassifiedFallback: "Giao dịch chưa phân loại (Điều 44(2)(b) NĐ 252/2026/NĐ-CP): áp dụng mức tỷ lệ cao nhất.",
    complianceCitProvisionalNote: "Tạm nộp thuế TNDN quý (Điều 24(2) NĐ 252/2026/NĐ-CP): hạn ngày cuối tháng đầu quý sau (31/07, 31/10, 31/01).",
    complianceEcommerceTransitionNote: "Chuyển tiếp TMĐT (Điều 53 NĐ 248/2026/NĐ-CP): nền tảng đã xác nhận/đăng ký trước 01/07/2026 chuyển tiếp đến 30/06/2027.",
    complianceMatchedPrefix: "Đoạn khớp: ",
    complianceEndpointPrefix: "API khuyến nghị: ",
    complianceVerticalBadgeRealEstate: "Bất động sản",
    complianceVerticalBadgeFintech: "FinTech & AML",
    complianceVerticalBadgeHealthcare: "Y tế & Mỹ phẩm",
    complianceVerticalBadgeEcommerce: "Thuế & TMĐT 252/2026",
    complianceVerticalBadgeTthcHs: "#545 TTHC / HS",
    complianceTruncatedTitle: "Văn bản dài đã được cắt ngắn (giới hạn 200.000 ký tự)",
    complianceTruncatedBody: "Phần nội dung vượt quá 200.000 ký tự chưa được quét. Hãy chia nhỏ đoạn văn bản để rà soát đầy đủ.",
    complianceLiveHeading: "Kết quả xác minh trực tuyến DOS.AI API:",
    complianceLiveVerifiedBadge: "Đã xác minh trực tuyến",
    complianceLiveErrorsHeading: "Lỗi xác minh trực tuyến (chế độ fail-safe):",
    complianceLiveSkippedHeading: "Mã chưa xác minh trực tuyến (vượt giới hạn 3 mã/loại):",
  }),
  en: Object.freeze({
    appTitle: "Luat.app",
    appSubtitle: "DOS.AI Legal Intelligence",
    langToggleAria: "Switch to Vietnamese",
    langToggleLabel: "VI",
    settingsAria: "Open API settings",
    tabBarAria: "Legal intelligence workflows",
    resultsAria: "Lookup results",
    tabCitation: "Effectiveness & Citations",
    tabPrecedent: "Supreme Court Precedents",
    tabTemplate: ".gov.vn Forms",
    tabRisk: "Tax ID & Invoice Risk",
    tabHs: "HS Code & FTA Tariff",
    tabProcedure: "Procedures (TTHC)",
    tabCompliance: "VN Vertical Scan",
    citationQueryLabel: "Citation, Canonical URI, or keyword",
    citationQueryPlaceholder: "e.g. Article 10 Law on Enterprises 2020 or vn/luat/2020/59-2020-qh14",
    citationModeLabel: "Mode",
    modeEffectiveness: "Check effectiveness",
    modeCitation: "Verify citation",
    modeSearch: "Search legislation",
    asOfDateLabel: "As-of date",
    submitCitation: "Check effectiveness",
    precedentQueryLabel: "Precedent number or legal keyword",
    precedentQueryPlaceholder: "e.g. Precedent 08/2016/AL or overdue interest rate",
    submitPrecedent: "Search TANDTC Precedents",
    templateQueryLabel: "Form name, form code, or procedure",
    templateQueryPlaceholder: "e.g. 01/GTGT, enterprise registration form",
    submitTemplate: "Search .gov.vn Forms",
    riskTaxCodeLabel: "Tax ID (MST) or Citizen ID (CCCD)",
    riskTaxCodePlaceholder: "10 digits, 10-3 branch, or 12-digit CCCD",
    riskInvoiceDateLabel: "Invoice issue date (optional)",
    submitRisk: "Check Tax ID Risk",
    emptyStateHint: "Select text on any webpage and right-click, or enter a query above to run a DOS.AI Law API lookup.",
    loadingText: "Querying DOS.AI Law API...",
    noResults: "No matching results found.",
    queryRequired: "Please enter a query before submitting.",
    runtimeUnavailable: "Cannot reach the extension Service Worker.",
    lookupFailed: "Lookup failed",
    vbhnNoticeTitle: "Consolidated Text (VBHN) Separation Notice",
    vbhnNoticeBody: "Official consolidated texts (VBHN) are technical reference consolidations and do not replace the operative original or amending normative acts.",
    canonicalUriPrefix: "URI: ",
    statusEffective: "Effective",
    statusAmended: "Partially amended",
    statusExpired: "Expired",
    statusNotYetEffective: "Not yet effective",
    statusUnknown: "Unknown",
    verdictSupported: "Supported",
    verdictPartiallySupported: "Partially supported",
    verdictContradicted: "Contradicted",
    verdictNotFound: "Not found",
    verdictExpired: "Expired",
    precedentVerifiedLink: "Open on anle.toaan.gov.vn (official)",
    precedentUnverifiedNote: "URL is not on the official anle.toaan.gov.vn portal — hidden for safety.",
    templateDownloadLink: "Download official form (.gov.vn)",
    templateBlockedLink: "Download URL does not match *.gov.vn / vbpl.vn / quochoi.vn HTTPS policy — blocked.",
    templateFormCodePrefix: "Form code: ",
    templateSourcePrefix: "Source: ",
    templateLanguagePrefix: "Language: ",
    templateCategoryPrefix: "Category: ",
    templatePlaceholdersHeading: "Placeholders:",
    templateSectionsHeading: "Contract sections:",
    templateComplianceNotesHeading: "Compliance notes:",
    templateDocxDownloadBadge: "Download contract (.docx)",
    templateDocxBlockedNote: "Invalid .docx download path — blocked.",
    templateDocxDownloading: "Downloading .docx...",
    templateDocxDownloadFailed: "Failed to download .docx",
    riskDecisionHold: "HOLD — PAUSE TRANSACTION",
    riskDecisionRefuse: "REFUSE — INSUFFICIENT EVIDENCE",
    riskDecisionWarn: "WARN — RISK WARNING",
    riskDecisionAllow: "ALLOW — NO ADVERSE NOTICES",
    riskFailClosedError: "Unable to verify Tax ID risk (fail-closed policy enforces HOLD).",
    riskReasonRefuse: "Insufficient evidence or explicit refusal returned.",
    riskReasonHold: "HIGH/CRITICAL risk or adverse tax/invoice status detected.",
    riskReasonWarn: "Medium risk or warning notices require manual review.",
    riskReasonAllow: "Tax ID is active with no adverse risk notices found.",
    riskTaxCodePrefix: "Tax ID / CCCD: ",
    riskTaxStatusPrefix: "Tax status: ",
    riskInvoiceVerdictPrefix: "Invoice check: ",
    riskNoticesHeading: "Recorded notices:",
    hsQueryLabel: "8-digit HS Code or product description",
    hsQueryPlaceholder: "e.g. 8471.30.20, 01012100, or laptop",
    hsRegimeLabel: "Tariff / FTA Regime",
    hsRegimeAll: "All 21 regimes (default MFN for calculation)",
    hsCifLabel: "CIF value (optional)",
    hsCifPlaceholder: "e.g. 100000000",
    hsCurrencyLabel: "Currency",
    hsExchangeRateLabel: "USD/VND exchange rate (when USD selected)",
    hsExchangeRatePlaceholder: "e.g. 25400",
    submitHs: "Lookup HS Code & FTA Tariff",
    hsDisclaimerTitle: "Non-Legal / Non-Tax Advice Disclaimer",
    hsDisclaimerBody: "HS code and FTA tariff/duty estimates are for informational reference only and do NOT constitute legal, tax, customs, or professional advice. Always verify against current Ministry of Finance tariff decrees, C/O rules of origin, and official Vietnam Customs rulings.",
    hsMfnPrefix: "MFN: ",
    hsBestFtaPrefix: "Best FTA: ",
    hsCoFormPrefix: "C/O Form: ",
    hsRatesHeading: "Applicable tariff rates:",
    hsBreadcrumbHeading: "HS hierarchy:",
    hsChildrenHeading: "Child HS subheadings:",
    hsCalcHeading: "Estimated import duty & landed cost:",
    hsCifVndPrefix: "CIF Value (VND): ",
    hsImportDutyPrefix: "Import Duty: ",
    hsSctPrefix: "Special Consumption Tax (SCT): ",
    hsVatPrefix: "VAT: ",
    hsTotalTaxPrefix: "Estimated Total Tax: ",
    hsLandedCostPrefix: "Estimated Landed Cost: ",
    hsOfficialSourceLink: "Official Decree Source (.gov.vn)",
    hsUsdFxRequired: "Please enter a valid positive USD/VND exchange rate when currency is USD.",
    hsInvalidNumber: "Invalid CIF value or USD/VND exchange rate (enter a plain positive number without thousand separators).",
    procedureQueryLabel: "DVCQG Procedure Code or TTHC keyword",
    procedureQueryPlaceholder: "e.g. 2.002043, 1.001193, 1.004602, or enterprise registration",
    procedurePresetsAria: "Canonical #545 TTHC quick checks",
    procedurePresetEnterprise: "2.002043 · Enterprise Reg (#545)",
    procedurePresetBirth: "1.001193 · Birth Reg",
    procedurePresetTravel: "1.004602 · Intl. Travel",
    procedureLevelLabel: "Implementation Level",
    procedureLevelAll: "All levels",
    procedureLevelMinistry: "Ministry",
    procedureLevelProvince: "Province",
    procedureLevelWard: "Ward / Commune",
    procedureAsOfDateLabel: "As-of date (code/slug detail)",
    submitProcedure: "Lookup Procedure (TTHC)",
    procedureDisclaimerTitle: "Non-Legal / Non-Professional Advice Disclaimer",
    procedureDisclaimerBody: "Administrative procedure (TTHC) checklists, fees, and legal-basis drift alerts are for informational reference only and do NOT constitute legal or professional advice. Always verify current promulgated procedure decisions and file directly on https://dichvucong.gov.vn/.",
    procedureDriftAlertTitle: "LEGAL-BASIS DRIFT ALERT",
    procedureDriftAlertBody: "One or more legal bases cited by this procedure are expired, partially repealed, or amended. Verify statutory currency before filing.",
    procedureDriftBadge: "Legal-Basis Drift",
    procedureFullProcessBadge: "Full-Process Online",
    procedureOfflineOnlyBadge: "Offline Only",
    procedureAgencyPrefix: "Agency: ",
    procedureLegalBasesHeading: "Legal bases:",
    procedureDossierHeading: "Dossier components:",
    procedureMethodsHeading: "Submission methods & fees:",
    procedureStepsHeading: "Execution steps:",
    procedureOfficialLink: "Open on dichvucong.gov.vn (official)",
    procedureBlockedLink: "Source URL is not on the official https://dichvucong.gov.vn/ portal — blocked for safety.",
    complianceTextLabel: "Webpage text, contract clause, policy, or ad copy",
    complianceTextPlaceholder: "Paste text to scan Real Estate (29/2023), FinTech/AML (14/2022, 52/2024), Healthcare/Cosmetics (15/2018), E-Commerce & Tax (252/2026, 248/2026, 122/2025; pre-2026-07-01: 117/2025) & #545 TTHC/HS...",
    complianceVerticalLabel: "Compliance Vertical",
    complianceVerticalAll: "All 4 Verticals + #545",
    complianceVerticalRealEstate: "Real Estate (31/2024 & 29/2023)",
    complianceVerticalFintech: "FinTech & AML (14/2022 & 52/2024)",
    complianceVerticalHealthcare: "Healthcare, Cosmetics & Supplements (15/2018)",
    complianceVerticalEcommerce: "E-Commerce & Tax (252/2026 · 248/2026 · 122/2025)",
    complianceLiveVerifyLabel: "Live-verify detected TTHC & HS codes via DOS.AI API (when API key is set)",
    submitCompliance: "Scan VN Vertical Compliance",
    complianceDisclaimerTitle: "Disclaimer (Not Legal, Medical, or Tax Advice)",
    complianceDisclaimerBody: "Not legal advice, not medical advice, and not tax advice. Automated Vietnam Real Estate, FinTech/AML, Healthcare/Cosmetics/Supplements, E-Commerce & Tax Administration (Decrees 252/2026/NĐ-CP & 248/2026/NĐ-CP / Law 122/2025/QH15 from 2026-07-01; Decree 117/2025/NĐ-CP pre-2026-07-01), #545 DVCQG TTHC, and 21-regime HS/FTA scans are informational references only. Always verify primary legal texts on https://luat.app/ and https://dichvucong.gov.vn/ and consult licensed professionals.",
    complianceDecisionHold: "HOLD — HIGH/CRITICAL COMPLIANCE RISK DETECTED",
    complianceDecisionWarn: "WARN — COMPLIANCE REVIEW RECOMMENDED",
    complianceDecisionAllow: "ALLOW — NO VERTICAL COMPLIANCE VIOLATIONS DETECTED",
    complianceSummaryPrefix: "Findings: ",
    complianceNoFindings: "No compliance risk patterns detected in the scanned text.",
    complianceDetectedTthcHeading: "Detected DVCQG TTHC Codes (#545):",
    complianceDetectedHsHeading: "Detected 8-Digit HS Codes & 21-Regime FTA Tokens:",
    complianceEcommerceRatesHeading: "E-Commerce Platform Withholding Schedule — Decree 117/2025/NĐ-CP (2025-07-01 – 2026-06-30):",
    complianceEcommerceRatesHeading2026: "E-Commerce & Tax Administration — Decree 252/2026/NĐ-CP & Law 122/2025/QH15 + Decree 248/2026/NĐ-CP (eff. 2026-07-01):",
    complianceRateGoods: "Goods: VAT 1% · PIT 0.5% (resident) / 1% (non-resident)",
    complianceRateServices: "Services: VAT 5% · PIT 2% (resident) / 5% (non-resident)",
    complianceRateTransport: "Transport / attached services: VAT 3% · PIT 1.5% (resident) / 2% (non-resident)",
    complianceRateUnclassifiedFallback: "Unclassified transactions (Decree 252/2026/NĐ-CP Art. 44(2)(b)): apply the highest applicable withholding rate.",
    complianceCitProvisionalNote: "Quarterly provisional CIT (Decree 252/2026/NĐ-CP Art. 24(2)): due last day of first month of next quarter (07-31 / 10-31 / 01-31).",
    complianceEcommerceTransitionNote: "E-Commerce transition (Decree 248/2026/NĐ-CP Art. 53): platforms confirmed/registered before 2026-07-01 transition through 2027-06-30.",
    complianceMatchedPrefix: "Matched: ",
    complianceEndpointPrefix: "Recommended API: ",
    complianceVerticalBadgeRealEstate: "Real Estate",
    complianceVerticalBadgeFintech: "FinTech & AML",
    complianceVerticalBadgeHealthcare: "Healthcare & Cosmetics",
    complianceVerticalBadgeEcommerce: "E-Commerce & Tax 252/2026",
    complianceVerticalBadgeTthcHs: "#545 TTHC / HS",
    complianceTruncatedTitle: "Input truncated (200,000-character scan limit)",
    complianceTruncatedBody: "Text beyond 200,000 characters was not scanned. Split long documents into smaller excerpts for complete review.",
    complianceLiveHeading: "Live DOS.AI API Verification Results:",
    complianceLiveVerifiedBadge: "Live Verified",
    complianceLiveErrorsHeading: "Live Verification Errors (fail-safe):",
    complianceLiveSkippedHeading: "Unverified codes skipped (exceeded 3-code live batch cap):",
  }),
});

/**
 * Redacts Bearer tokens and DOS API key patterns from any user-facing error or display string.
 */
export function redactDisplayText(text, extraSecrets = []) {
  let out = String(text ?? "")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/((?:authorization|x-api-key)\s*[:=]\s*)(?!Bearer\b)[^\s"',;]+/gi, "$1[REDACTED]")
    .replace(new RegExp("dos_" + "sk_[A-Za-z0-9_.-]+", "g"), "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]");

  for (const secret of extraSecrets) {
    if (typeof secret === "string" && secret.trim().length >= 4) {
      out = out.replaceAll(secret.trim(), "[REDACTED]");
    }
  }
  return out;
}

/**
 * Validates a Curated Contract Template ID (`curated:<slug>`, trimmed length 9..128).
 */
export function isValidCuratedTemplateId(value) {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length < 9 || trimmed.length > 128) {
    return false;
  }
  return CURATED_TEMPLATE_ID_RE.test(trimmed);
}

/**
 * Validates a relative `.docx` download path for a curated contract template
 * (`/v1/law/templates/curated:<slug>/docx`, max 160 chars).
 */
export function isValidDocxDownloadPath(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 160) {
    return false;
  }
  if (!DOCX_DOWNLOAD_PATH_RE.test(value)) {
    return false;
  }
  const innerId = value.slice("/v1/law/templates/".length, -"/docx".length);
  return isValidCuratedTemplateId(innerId);
}

/**
 * Validates that a URL is a strict HTTPS URL without embedded credentials.
 */
export function sanitizeExternalHttpsUrl(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (parsed.port !== "" && parsed.port !== "443") {
    return null;
  }
  return parsed.href;
}

/**
 * Validates official Supreme People's Court Precedent URLs (`https://anle.toaan.gov.vn/...`).
 */
export function isOfficialPrecedentUrl(raw) {
  const safe = sanitizeExternalHttpsUrl(raw);
  if (!safe) {
    return false;
  }
  const parsed = new URL(safe);
  return parsed.hostname.toLowerCase() === OFFICIAL_PRECEDENT_HOST;
}

/**
 * Validates official DVCQG procedure URLs (`https://dichvucong.gov.vn/...`).
 */
export function sanitizeDvcqgSourceUrl(raw) {
  const safe = sanitizeExternalHttpsUrl(raw);
  if (!safe) {
    return null;
  }
  const parsed = new URL(safe);
  if (parsed.hostname.toLowerCase() !== OFFICIAL_DVCQG_HOST) {
    return null;
  }
  return safe.startsWith(DVCQG_SOURCE_URL_PREFIX) ? safe : null;
}

/**
 * Validates official Vietnamese government download URLs:
 * strict HTTPS on `*.gov.vn`, `vbpl.vn` / `*.vbpl.vn`, or `quochoi.vn` / `*.quochoi.vn`.
 */
export function sanitizeOfficialGovDownloadUrl(raw) {
  const safe = sanitizeExternalHttpsUrl(raw);
  if (!safe) {
    return null;
  }
  const parsed = new URL(safe);
  const host = parsed.hostname.toLowerCase();
  if (host.endsWith(".gov.vn") && host.length > ".gov.vn".length) {
    return safe;
  }
  for (const allowed of OFFICIAL_GOV_EXACT_HOSTS) {
    if (host === allowed || host.endsWith(`.${allowed}`)) {
      return safe;
    }
  }
  return null;
}

/**
 * Detects whether a legal document or effectiveness result involves an official
 * Consolidated Text (VBHN — Văn bản hợp nhất) that requires a separation notice.
 */
export function detectVbhnConsolidation(item) {
  if (!item || typeof item !== "object") {
    return false;
  }
  if (
    item.is_consolidated === true ||
    item.vbhn_notice === true ||
    (typeof item.vbhn_notice === "string" && item.vbhn_notice.trim().length > 0)
  ) {
    return true;
  }
  const docType = String(item.doc_type ?? "").toLowerCase();
  if (docType === "vbhn") {
    return true;
  }
  if (
    typeof item.consolidated_source_doc_uri === "string" &&
    item.consolidated_source_doc_uri.trim().length > 0
  ) {
    return true;
  }
  if (
    typeof item.consolidated_source_doc_number === "string" &&
    item.consolidated_source_doc_number.trim().length > 0
  ) {
    return true;
  }
  const uri = String(item.doc_uri ?? item.canonical_uri ?? item.node_uri ?? "").toLowerCase();
  if (uri.startsWith("vn/vbhn/")) {
    return true;
  }
  const docNumber = String(item.doc_number ?? "").toUpperCase();
  if (docNumber.includes("/VBHN-")) {
    return true;
  }
  return false;
}

/**
 * Fail-closed risk banner classification:
 * - Errors, missing payloads, or unknown states ALWAYS fail closed to HOLD.
 * - `REFUSE` / `insufficient_evidence` returns REFUSE.
 * - HIGH/CRITICAL risk, adverse tax status codes, or critical invoice verdicts return HOLD.
 * - MEDIUM risk or non-empty notices return WARN.
 * - Only explicit clean low-risk payloads return ALLOW.
 */
export function classifyRiskBanner(payload, error = null) {
  if (error) {
    return {
      decision: "HOLD",
      cssClass: "risk-hold",
      reasonKey: "riskFailClosedError",
    };
  }
  if (!payload || typeof payload !== "object") {
    return {
      decision: "HOLD",
      cssClass: "risk-hold",
      reasonKey: "riskFailClosedError",
    };
  }

  const rawDecision = String(payload.decision ?? payload.risk_gate?.decision ?? "").toUpperCase();
  const riskLevel = String(
    payload.risk_level ?? payload.riskLevel ?? payload.overall_status ?? ""
  ).toUpperCase();
  const taxStatusCode = String(
    payload.tax_status_code ??
      payload.taxStatusCode ??
      payload.entity_profile?.tax_status_code ??
      ""
  ).trim();
  const invoiceVerdict = String(
    payload.invoice_verdict ??
      payload.invoiceVerdict ??
      payload.temporal_verdict ??
      payload.invoice_check?.verdict ??
      ""
  ).toLowerCase();
  const notices = [
    ...(Array.isArray(payload.notices) ? payload.notices : []),
    ...(Array.isArray(payload.confirmed_signals) ? payload.confirmed_signals : []),
    ...(Array.isArray(payload.triggering_notices) ? payload.triggering_notices : []),
  ];

  if (
    rawDecision === "REFUSE" ||
    payload.refusal === true ||
    payload.insufficient_evidence === true ||
    String(payload.status ?? "").toLowerCase() === "insufficient_evidence"
  ) {
    return {
      decision: "REFUSE",
      cssClass: "risk-refuse",
      reasonKey: "riskReasonRefuse",
    };
  }

  if (
    rawDecision === "HOLD" ||
    riskLevel === "HIGH" ||
    riskLevel === "CRITICAL" ||
    ADVERSE_TAX_STATUS_CODES.has(taxStatusCode) ||
    CRITICAL_INVOICE_VERDICTS.has(invoiceVerdict)
  ) {
    return {
      decision: "HOLD",
      cssClass: "risk-hold",
      reasonKey: "riskReasonHold",
    };
  }

  if (rawDecision === "WARN" || riskLevel === "MEDIUM" || notices.length > 0) {
    return {
      decision: "WARN",
      cssClass: "risk-warn",
      reasonKey: "riskReasonWarn",
    };
  }

  if (rawDecision === "ALLOW" || (!rawDecision && riskLevel === "LOW")) {
    return {
      decision: "ALLOW",
      cssClass: "risk-allow",
      reasonKey: "riskReasonAllow",
    };
  }

  return {
    decision: "HOLD",
    cssClass: "risk-hold",
    reasonKey: "riskFailClosedError",
  };
}

/**
 * Maps a pending context-menu lookup object from `chrome.storage.session` to one of the 4 tabs.
 */
export function mapPendingLookupToTab(pending) {
  if (!pending || typeof pending !== "object") {
    return { tab: "citation", mode: "effectiveness", query: "", invoiceDate: "" };
  }
  const rawTab = String(
    pending.tab ?? pending.intent ?? pending.action ?? pending.menuItemId ?? ""
  ).toLowerCase();
  const query = String(pending.query ?? pending.text ?? pending.selectionText ?? "").trim();
  const invoiceDate = String(pending.invoiceDate ?? pending.invoice_date ?? "").trim();

  if (
    rawTab === "dos-law-risk" ||
    rawTab === "risk" ||
    rawTab === "mst" ||
    rawTab === "tax" ||
    rawTab === "invoice"
  ) {
    return { tab: "risk", mode: "risk", query, invoiceDate };
  }
  if (
    rawTab === "dos-law-template" ||
    rawTab === "template" ||
    rawTab === "template_id" ||
    rawTab === "templates" ||
    rawTab === "form"
  ) {
    return { tab: "template", mode: "template", query, invoiceDate: "" };
  }
  if (
    rawTab === "dos-law-precedent" ||
    rawTab === "precedent" ||
    rawTab === "case_law" ||
    rawTab === "case-law" ||
    rawTab === "anle"
  ) {
    return { tab: "precedent", mode: "precedent", query, invoiceDate: "" };
  }
  if (
    rawTab === "dos-law-hs" ||
    rawTab === "hs" ||
    rawTab === "hs_code" ||
    rawTab === "hs_tariff" ||
    rawTab === "tariff"
  ) {
    return { tab: "hs", mode: "hs", query, invoiceDate: "" };
  }
  if (
    rawTab === "dos-law-procedure" ||
    rawTab === "procedure" ||
    rawTab === "procedures" ||
    rawTab === "tthc" ||
    rawTab === "dvcqg"
  ) {
    return { tab: "procedure", mode: "procedure", query, invoiceDate: "" };
  }
  if (
    rawTab === "dos-law-compliance" ||
    rawTab === "compliance" ||
    rawTab === "compliance_scan" ||
    rawTab === "vertical_scan"
  ) {
    return { tab: "compliance", mode: "compliance", query, invoiceDate: "" };
  }
  if (rawTab === "dos-law-auto" && query) {
    const collapsed = query.replace(/\s+/g, " ");
    if (/^(?:proc|app):[A-Za-z0-9._-]+$/.test(collapsed) || isValidCuratedTemplateId(collapsed)) {
      return { tab: "template", mode: "template", query, invoiceDate: "" };
    }
    if (/^(?:(?:m[aã]\s*s[oố]\s*thu[eế]|mst|cccd)\s*[:#-]?\s*)?(?:\d{10}(?:-\d{3})?|\d{12})$/i.test(collapsed)) {
      return { tab: "risk", mode: "risk", query, invoiceDate };
    }
    const hsAutoMatch =
      /^(?:(?:m[aã]\s(?:s[oố]\s)?hs|hs(?:\scode)?)(?:\s?[:#-])?\s)?(\d{4}\.\d{2}\.\d{2}|\d{4}\.\d{4}|\d{4}\s\d{2}\s\d{2}|\d{8})$/i.exec(
        collapsed
      );
    if (hsAutoMatch) {
      const digits = hsAutoMatch[1].replace(/[. ]+/g, "");
      const isUnprefixed = collapsed === hsAutoMatch[1];
      let isCalendarDate = false;
      if (isUnprefixed && /^(?:19|20|21)\d{6}$/.test(digits)) {
        const y = Number(digits.slice(0, 4));
        const m = Number(digits.slice(4, 6));
        const d = Number(digits.slice(6, 8));
        const dt = new Date(Date.UTC(y, m - 1, d));
        isCalendarDate =
          dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
      }
      if (!isCalendarDate) {
        return { tab: "hs", mode: "hs", query, invoiceDate: "" };
      }
    }
    if (
      /^[1-3]\.0\d{5}(?:\.[A-Z0-9]{2,6}){0,4}$/i.test(collapsed) ||
      /^(?:(?:m[aã]\s{1,3}(?:s[oố]\s{1,3})?)?(?:tthc|th[uủ]\s{1,3}t[uụ]c(?:\s{1,3}h[aà]nh\s{1,3}ch[ií]nh)?|dvcqg)(?:\s{0,2}[:#-])?\s{1,3})[1-3]\.\d{6}(?:\.[A-Z0-9]{2,6}){0,4}$/i.test(
        collapsed
      ) ||
      /^[1-3]-0\d{5}-[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(collapsed)
    ) {
      return { tab: "procedure", mode: "procedure", query, invoiceDate: "" };
    }
    if (/\d{1,3}\/\d{4}\/AL$/i.test(collapsed) || /^an-le-[a-z0-9-]+$/i.test(collapsed)) {
      return { tab: "precedent", mode: "precedent", query, invoiceDate: "" };
    }
  }
  if (rawTab === "search" || rawTab === "keyword") {
    return { tab: "citation", mode: "search", query, invoiceDate: "" };
  }
  if (rawTab === "dos-law-citation" || rawTab === "citation" || rawTab === "verify_citation") {
    return { tab: "citation", mode: "citation", query, invoiceDate: "" };
  }
  return { tab: "citation", mode: "effectiveness", query, invoiceDate: "" };
}

function getDict(locale) {
  return locale === "en" ? I18N.en : I18N.vi;
}

function clearElement(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function createEl(doc, tag, className = "", text = "") {
  const el = doc.createElement(tag);
  if (className) {
    el.setAttribute("class", className);
  }
  if (text !== "") {
    el.textContent = text;
  }
  return el;
}

/**
 * Safely creates an external anchor element only when `validator(url)` returns a valid HTTPS URL.
 */
export function createSafeExternalLink(doc, { url, label, validator = sanitizeExternalHttpsUrl, className = "ext-link" }) {
  const validated = validator(url);
  if (!validated) {
    return null;
  }
  const anchor = createEl(doc, "a", className, label);
  anchor.setAttribute("href", validated);
  anchor.setAttribute("target", "_blank");
  anchor.setAttribute("rel", "noopener noreferrer");
  return anchor;
}

function effectivenessPillMeta(rawStatus, dict) {
  const key = String(rawStatus ?? "").toLowerCase();
  if (key === "effective" || key === "active") {
    return { label: dict.statusEffective, cls: "pill pill-ok" };
  }
  if (key === "amended" || key === "partially_amended") {
    return { label: dict.statusAmended, cls: "pill pill-warn" };
  }
  if (key === "expired" || key === "revoked" || key === "superseded") {
    return { label: dict.statusExpired, cls: "pill pill-danger" };
  }
  if (key === "not_yet_effective") {
    return { label: dict.statusNotYetEffective, cls: "pill pill-warn" };
  }
  return { label: rawStatus ? String(rawStatus) : dict.statusUnknown, cls: "pill" };
}

function verdictPillMeta(rawVerdict, dict) {
  const key = String(rawVerdict ?? "").toLowerCase();
  const map = {
    supported: { label: dict.verdictSupported, cls: "pill pill-ok" },
    partially_supported: { label: dict.verdictPartiallySupported, cls: "pill pill-warn" },
    contradicted: { label: dict.verdictContradicted, cls: "pill pill-danger" },
    not_found: { label: dict.verdictNotFound, cls: "pill pill-warn" },
    expired: { label: dict.verdictExpired, cls: "pill pill-danger" },
  };
  return map[key] ?? (rawVerdict ? { label: String(rawVerdict), cls: "pill" } : null);
}

function extractItems(data) {
  if (Array.isArray(data)) {
    return data;
  }
  if (!data || typeof data !== "object") {
    return [];
  }
  if (Array.isArray(data.items)) {
    return data.items;
  }
  if (Array.isArray(data.results)) {
    return data.results;
  }
  if (Array.isArray(data.templates)) {
    return data.templates;
  }
  if (Array.isArray(data.precedents)) {
    return data.precedents;
  }
  return [data];
}

function renderVbhnNotice(doc, dict) {
  const box = createEl(doc, "div", "notice-box");
  box.setAttribute("role", "note");
  box.appendChild(createEl(doc, "p", "notice-title", dict.vbhnNoticeTitle));
  box.appendChild(createEl(doc, "p", "notice-body", dict.vbhnNoticeBody));
  return box;
}

function renderCitationResults(doc, container, data, dict) {
  const items = extractItems(data);
  if (items.length === 0) {
    container.appendChild(createEl(doc, "div", "empty-state", dict.noResults));
    return;
  }

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const card = createEl(doc, "article", "result-card");
    const title = String(item.doc_title ?? item.title ?? item.doc_number ?? item.canonical_uri ?? item.doc_uri ?? "Document");
    card.appendChild(createEl(doc, "h2", "card-title", redactDisplayText(title)));

    const badges = createEl(doc, "div", "badge-row");
    const uri = item.canonical_uri ?? item.doc_uri ?? item.node_uri;
    if (typeof uri === "string" && uri.trim().length > 0) {
      badges.appendChild(createEl(doc, "span", "pill pill-mono", `${dict.canonicalUriPrefix}${uri.trim()}`));
    }

    const effStatus = item.effectiveness_status ?? item.status;
    if (effStatus) {
      const eff = effectivenessPillMeta(effStatus, dict);
      badges.appendChild(createEl(doc, "span", eff.cls, eff.label));
    }

    const verdict = verdictPillMeta(item.verdict, dict);
    if (verdict) {
      badges.appendChild(createEl(doc, "span", verdict.cls, verdict.label));
    }

    if (badges.childNodes.length > 0) {
      card.appendChild(badges);
    }

    if (detectVbhnConsolidation(item)) {
      card.appendChild(renderVbhnNotice(doc, dict));
    }

    const snippet = item.summary ?? item.snippet ?? item.excerpt ?? item.explanation ?? item.reason;
    if (typeof snippet === "string" && snippet.trim().length > 0) {
      card.appendChild(createEl(doc, "p", "card-summary", redactDisplayText(snippet.trim())));
    }

    container.appendChild(card);
  }
}

function renderPrecedentResults(doc, container, data, dict) {
  const items = extractItems(data);
  if (items.length === 0) {
    container.appendChild(createEl(doc, "div", "empty-state", dict.noResults));
    return;
  }

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const card = createEl(doc, "article", "result-card");
    const number = item.precedent_number ?? item.number ?? item.slug ?? "";
    const title = item.title ?? item.name ?? number;
    card.appendChild(createEl(doc, "h2", "card-title", redactDisplayText(String(title))));

    const badges = createEl(doc, "div", "badge-row");
    if (number) {
      badges.appendChild(createEl(doc, "span", "pill pill-mono", String(number)));
    }
    if (item.status) {
      const statusMeta = effectivenessPillMeta(item.status, dict);
      badges.appendChild(createEl(doc, "span", statusMeta.cls, statusMeta.label));
    }
    if (badges.childNodes.length > 0) {
      card.appendChild(badges);
    }

    const summary = item.summary ?? item.legal_principle ?? item.excerpt;
    if (typeof summary === "string" && summary.trim().length > 0) {
      card.appendChild(createEl(doc, "p", "card-summary", redactDisplayText(summary.trim())));
    }

    const sourceUrl = item.source_url ?? item.official_url ?? item.url;
    const verifiedLink = createSafeExternalLink(doc, {
      url: sourceUrl,
      label: dict.precedentVerifiedLink,
      validator: (raw) => (isOfficialPrecedentUrl(raw) ? sanitizeExternalHttpsUrl(raw) : null),
    });

    if (verifiedLink) {
      card.appendChild(verifiedLink);
    } else if (sourceUrl) {
      card.appendChild(createEl(doc, "p", "muted-note", dict.precedentUnverifiedNote));
    }

    container.appendChild(card);
  }
}

function renderTemplateResults(doc, container, data, dict) {
  const items = extractItems(data);
  if (items.length === 0) {
    container.appendChild(createEl(doc, "div", "empty-state", dict.noResults));
    return;
  }

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const card = createEl(doc, "article", "result-card");
    const title = String(item.title ?? item.name ?? item.form_code ?? item.id ?? "Template");
    card.appendChild(createEl(doc, "h2", "card-title", redactDisplayText(title)));

    const badges = createEl(doc, "div", "badge-row");
    if (item.form_code) {
      badges.appendChild(
        createEl(doc, "span", "pill pill-mono", `${dict.templateFormCodePrefix}${String(item.form_code)}`)
      );
    }
    if (item.source_type) {
      badges.appendChild(
        createEl(doc, "span", "pill", `${dict.templateSourcePrefix}${String(item.source_type)}`)
      );
    }
    if (typeof item.language === "string" && item.language.trim().length > 0) {
      badges.appendChild(
        createEl(doc, "span", "pill pill-mono", `${dict.templateLanguagePrefix}${item.language.trim()}`)
      );
    }
    if (typeof item.category === "string" && item.category.trim().length > 0) {
      badges.appendChild(
        createEl(doc, "span", "pill", `${dict.templateCategoryPrefix}${item.category.trim()}`)
      );
    }
    if (item.effectiveness_status) {
      const statusMeta = effectivenessPillMeta(item.effectiveness_status, dict);
      badges.appendChild(createEl(doc, "span", statusMeta.cls, statusMeta.label));
    }
    if (badges.childNodes.length > 0) {
      card.appendChild(badges);
    }

    if (typeof item.summary === "string" && item.summary.trim().length > 0) {
      card.appendChild(createEl(doc, "p", "card-summary", redactDisplayText(item.summary.trim())));
    }

    if (item.issuing_body || item.legal_basis_doc_number) {
      const metaText = [item.issuing_body, item.legal_basis_doc_number].filter(Boolean).join(" · ");
      card.appendChild(createEl(doc, "p", "card-summary", redactDisplayText(metaText)));
    }

    const placeholders = Array.isArray(item.placeholders)
      ? item.placeholders.filter((p) => typeof p === "string" && p.trim().length > 0)
      : [];
    if (placeholders.length > 0) {
      card.appendChild(createEl(doc, "p", "notice-title", dict.templatePlaceholdersHeading));
      const list = createEl(doc, "ul", "meta-list");
      for (const placeholder of placeholders) {
        list.appendChild(createEl(doc, "li", "", redactDisplayText(placeholder.trim())));
      }
      card.appendChild(list);
    }

    const sections = Array.isArray(item.sections) ? item.sections : [];
    const validSections = sections
      .map((sec) => {
        if (typeof sec === "string") return sec.trim();
        if (sec && typeof sec === "object") {
          const heading = String(sec.heading ?? sec.title ?? "").trim();
          const body = String(sec.body ?? sec.content ?? "").trim();
          return [heading, body].filter(Boolean).join(" — ");
        }
        return "";
      })
      .filter((text) => text.length > 0);
    if (validSections.length > 0) {
      card.appendChild(createEl(doc, "p", "notice-title", dict.templateSectionsHeading));
      const list = createEl(doc, "ul", "meta-list");
      for (const secText of validSections) {
        list.appendChild(createEl(doc, "li", "", redactDisplayText(secText)));
      }
      card.appendChild(list);
    }

    const complianceNotes = Array.isArray(item.compliance_notes)
      ? item.compliance_notes.filter((n) => typeof n === "string" && n.trim().length > 0)
      : [];
    if (complianceNotes.length > 0) {
      card.appendChild(createEl(doc, "p", "notice-title", dict.templateComplianceNotesHeading));
      const list = createEl(doc, "ul", "meta-list");
      for (const note of complianceNotes) {
        list.appendChild(createEl(doc, "li", "", redactDisplayText(note.trim())));
      }
      card.appendChild(list);
    }

    if (typeof item.docx_download_path === "string" && item.docx_download_path.length > 0) {
      if (isValidDocxDownloadPath(item.docx_download_path)) {
        const curatedId = item.docx_download_path.slice(
          "/v1/law/templates/".length,
          -"/docx".length
        );
        const docxBtn = createEl(
          doc,
          "button",
          "external-link docx-download-badge",
          dict.templateDocxDownloadBadge
        );
        docxBtn.setAttribute("type", "button");
        docxBtn.setAttribute("data-curated-docx-id", curatedId);
        docxBtn.setAttribute("data-docx-path", item.docx_download_path);
        card.appendChild(docxBtn);
      } else {
        card.appendChild(createEl(doc, "p", "muted-note", dict.templateDocxBlockedNote));
      }
    }

    const downloadUrl = item.download_url ?? item.url;
    const downloadLink = createSafeExternalLink(doc, {
      url: downloadUrl,
      label: dict.templateDownloadLink,
      validator: sanitizeOfficialGovDownloadUrl,
    });
    if (downloadLink) {
      card.appendChild(downloadLink);
    } else if (downloadUrl) {
      card.appendChild(createEl(doc, "p", "muted-note", dict.templateBlockedLink));
    }

    container.appendChild(card);
  }
}

function renderRiskResults(doc, container, data, error, dict) {
  const bannerMeta = classifyRiskBanner(data, error);
  const banner = createEl(doc, "div", `risk-banner ${bannerMeta.cssClass}`);
  banner.setAttribute("role", "alert");

  const decisionLabels = {
    HOLD: dict.riskDecisionHold,
    REFUSE: dict.riskDecisionRefuse,
    WARN: dict.riskDecisionWarn,
    ALLOW: dict.riskDecisionAllow,
  };
  banner.appendChild(
    createEl(doc, "p", "risk-banner-decision", decisionLabels[bannerMeta.decision] ?? dict.riskDecisionHold)
  );
  const reasonText =
    error
      ? `${dict[bannerMeta.reasonKey]} (${redactDisplayText(error)})`
      : dict[bannerMeta.reasonKey];
  banner.appendChild(createEl(doc, "p", "risk-banner-reason", reasonText));
  container.appendChild(banner);

  if (!data || typeof data !== "object") {
    return;
  }

  const card = createEl(doc, "article", "result-card");
  const entityName = data.entity_name ?? data.company_name ?? data.taxpayer_name ?? data.tax_code ?? "";
  if (entityName) {
    card.appendChild(createEl(doc, "h2", "card-title", redactDisplayText(String(entityName))));
  }

  const badges = createEl(doc, "div", "badge-row");
  if (data.tax_code) {
    badges.appendChild(createEl(doc, "span", "pill pill-mono", `${dict.riskTaxCodePrefix}${String(data.tax_code)}`));
  }
  if (data.tax_status ?? data.tax_status_code) {
    const statusText = [data.tax_status_code, data.tax_status].filter(Boolean).join(" — ");
    badges.appendChild(createEl(doc, "span", "pill", `${dict.riskTaxStatusPrefix}${statusText}`));
  }
  const invoiceVerdict = data.invoice_verdict ?? data.invoice_check?.verdict;
  if (invoiceVerdict) {
    badges.appendChild(
      createEl(doc, "span", "pill pill-warn", `${dict.riskInvoiceVerdictPrefix}${String(invoiceVerdict)}`)
    );
  }
  if (badges.childNodes.length > 0) {
    card.appendChild(badges);
  }

  const notices = Array.isArray(data.notices) ? data.notices : [];
  if (notices.length > 0) {
    card.appendChild(createEl(doc, "p", "notice-title", dict.riskNoticesHeading));
    const list = createEl(doc, "ul", "meta-list");
    for (const notice of notices) {
      const text =
        typeof notice === "string"
          ? notice
          : [notice.notice_type ?? notice.type, notice.summary ?? notice.reason ?? notice.effective_date]
              .filter(Boolean)
              .join(": ");
      list.appendChild(createEl(doc, "li", "", redactDisplayText(text)));
    }
    card.appendChild(list);
  }

  if (card.childNodes.length > 0) {
    container.appendChild(card);
  }
}

function formatVndAmount(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "N/A";
  }
  return `${Math.round(value).toLocaleString("en-US")} VND`;
}

function formatRateValue(ratePct, rateText) {
  if (typeof ratePct === "number" && Number.isFinite(ratePct)) {
    return `${ratePct}%`;
  }
  if (typeof rateText === "string" && rateText.trim()) {
    return rateText.trim();
  }
  return "N/A";
}

const VIETNAMESE_DOT_GROUPED_RE = /^\d{1,3}(?:\.\d{3})+$/;

/**
 * Parses a plain positive number string, rejecting thousand-separator grouping
 * (including Vietnamese dot-grouped numbers like `25.400`, `100.000`, `100.000.000`).
 */
export function parsePlainPositiveNumber(raw) {
  if (typeof raw !== "string") {
    return { ok: false, value: undefined };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: undefined };
  }
  if (
    VIETNAMESE_DOT_GROUPED_RE.test(trimmed) ||
    !/^\d+(?:\.\d+)?$/.test(trimmed)
  ) {
    return { ok: false, value: Number.NaN };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    return { ok: false, value: Number.NaN };
  }
  return { ok: true, value: num };
}

function renderHsDisclaimer(doc, dict) {
  const box = createEl(doc, "div", "notice-box");
  box.setAttribute("role", "note");
  box.appendChild(createEl(doc, "p", "notice-title", dict.hsDisclaimerTitle));
  box.appendChild(createEl(doc, "p", "notice-body", dict.hsDisclaimerBody));
  return box;
}

function renderHsResults(doc, container, data, dict) {
  container.appendChild(renderHsDisclaimer(doc, dict));

  if (!data || typeof data !== "object") {
    container.appendChild(createEl(doc, "div", "empty-state", dict.noResults));
    return;
  }

  // Case 1: Landed duty calculation response (POST /v1/law/hs-codes/calculate)
  if (typeof data.landed_cost_vnd === "number" || typeof data.total_tax_vnd === "number") {
    const card = createEl(doc, "article", "result-card");
    const codeLabel = String(data.code_formatted ?? data.hs_code ?? "HS");
    const desc = String(data.description_vi ?? "").trim();
    card.appendChild(
      createEl(doc, "h2", "card-title", redactDisplayText(desc ? `${codeLabel} — ${desc}` : codeLabel))
    );

    const badges = createEl(doc, "div", "badge-row");
    if (data.regime) {
      badges.appendChild(createEl(doc, "span", "pill pill-ok", String(data.regime)));
    }
    if (data.co_form) {
      badges.appendChild(
        createEl(doc, "span", "pill pill-mono", `${dict.hsCoFormPrefix}${String(data.co_form)}`)
      );
    }
    if (data.as_of) {
      badges.appendChild(createEl(doc, "span", "pill", String(data.as_of)));
    }
    if (badges.childNodes.length > 0) {
      card.appendChild(badges);
    }

    card.appendChild(createEl(doc, "p", "notice-title", dict.hsCalcHeading));
    const list = createEl(doc, "ul", "meta-list");
    list.appendChild(
      createEl(doc, "li", "", `${dict.hsCifVndPrefix}${formatVndAmount(data.cif_value_vnd)}`)
    );
    list.appendChild(
      createEl(
        doc,
        "li",
        "",
        `${dict.hsImportDutyPrefix}${formatVndAmount(data.import_duty_vnd)} (${formatRateValue(data.import_duty_rate_pct, data.import_duty_rate_text)})`
      )
    );
    if (typeof data.sct_vnd === "number" && data.sct_vnd > 0) {
      list.appendChild(
        createEl(
          doc,
          "li",
          "",
          `${dict.hsSctPrefix}${formatVndAmount(data.sct_vnd)} (${formatRateValue(data.sct_rate_pct, null)})`
        )
      );
    }
    list.appendChild(
      createEl(
        doc,
        "li",
        "",
        `${dict.hsVatPrefix}${formatVndAmount(data.vat_vnd)} (${formatRateValue(data.vat_rate_pct, data.vat_rate_text)})`
      )
    );
    list.appendChild(
      createEl(doc, "li", "", `${dict.hsTotalTaxPrefix}${formatVndAmount(data.total_tax_vnd)}`)
    );
    list.appendChild(
      createEl(doc, "li", "", `${dict.hsLandedCostPrefix}${formatVndAmount(data.landed_cost_vnd)}`)
    );
    card.appendChild(list);

    if (typeof data.source_doc_uri === "string" && data.source_doc_uri.trim()) {
      card.appendChild(
        createEl(doc, "p", "card-summary", `${dict.canonicalUriPrefix}${data.source_doc_uri.trim()}`)
      );
    }
    if (typeof data.notes === "string" && data.notes.trim()) {
      card.appendChild(createEl(doc, "p", "card-summary", redactDisplayText(data.notes.trim())));
    }
    container.appendChild(card);
    return;
  }

  // Case 2: Single HS detail response (GET /v1/law/hs-codes/{code})
  if (Array.isArray(data.rates)) {
    const card = createEl(doc, "article", "result-card");
    const codeLabel = String(data.code_formatted ?? data.code ?? "HS");
    const title = data.description_vi ? `${codeLabel} — ${String(data.description_vi)}` : codeLabel;
    card.appendChild(createEl(doc, "h2", "card-title", redactDisplayText(title)));

    if (typeof data.description_en === "string" && data.description_en.trim()) {
      card.appendChild(createEl(doc, "p", "card-summary", redactDisplayText(data.description_en.trim())));
    }

    const badges = createEl(doc, "div", "badge-row");
    const mfnText = formatRateValue(data.mfn_rate_pct, data.mfn_rate_text);
    if (mfnText !== "N/A") {
      badges.appendChild(createEl(doc, "span", "pill pill-mono", `${dict.hsMfnPrefix}${mfnText}`));
    }
    if (data.best_preferential_rate?.regime) {
      const bestRate = formatRateValue(
        data.best_preferential_rate.rate_pct,
        data.best_preferential_rate.rate_text
      );
      badges.appendChild(
        createEl(
          doc,
          "span",
          "pill pill-ok",
          `${dict.hsBestFtaPrefix}${data.best_preferential_rate.regime} ${bestRate}`
        )
      );
      if (data.best_preferential_rate.co_form) {
        badges.appendChild(
          createEl(
            doc,
            "span",
            "pill",
            `${dict.hsCoFormPrefix}${String(data.best_preferential_rate.co_form)}`
          )
        );
      }
    } else if (data.best_fta_regime) {
      const bestRate = formatRateValue(data.best_fta_rate_pct, data.best_fta_rate_text);
      badges.appendChild(
        createEl(doc, "span", "pill pill-ok", `${dict.hsBestFtaPrefix}${data.best_fta_regime} ${bestRate}`)
      );
    }
    if (badges.childNodes.length > 0) {
      card.appendChild(badges);
    }

    if (Array.isArray(data.breadcrumb) && data.breadcrumb.length > 0) {
      card.appendChild(createEl(doc, "p", "notice-title", dict.hsBreadcrumbHeading));
      const crumbList = createEl(doc, "ul", "meta-list");
      for (const crumb of data.breadcrumb) {
        if (!crumb || typeof crumb !== "object") continue;
        const crumbCode = String(crumb.code_formatted ?? crumb.code ?? "");
        const crumbDesc = String(crumb.description_vi ?? crumb.description_en ?? "");
        crumbList.appendChild(
          createEl(doc, "li", "", redactDisplayText(`${crumbCode}: ${crumbDesc}`))
        );
      }
      card.appendChild(crumbList);
    }

    if (data.rates.length > 0) {
      card.appendChild(createEl(doc, "p", "notice-title", dict.hsRatesHeading));
      const rateList = createEl(doc, "ul", "meta-list");
      for (const rate of data.rates) {
        if (!rate || typeof rate !== "object") continue;
        const rateStr = formatRateValue(rate.rate_pct, rate.rate_text);
        const quotaParts = [];
        if (typeof rate.in_quota_rate_pct === "number" && Number.isFinite(rate.in_quota_rate_pct)) {
          quotaParts.push(`in-quota ${rate.in_quota_rate_pct}%`);
        }
        if (typeof rate.out_quota_rate_pct === "number" && Number.isFinite(rate.out_quota_rate_pct)) {
          quotaParts.push(`out-quota ${rate.out_quota_rate_pct}%`);
        }
        const quotaPart = quotaParts.length > 0 ? ` [${quotaParts.join(" / ")}]` : "";
        const coPart = rate.co_form ? ` (${dict.hsCoFormPrefix}${rate.co_form})` : "";
        const uriPart = rate.source_doc_uri ? ` · ${rate.source_doc_uri}` : "";
        const notesPart = typeof rate.notes === "string" && rate.notes.trim() ? ` — ${rate.notes.trim()}` : "";
        rateList.appendChild(
          createEl(
            doc,
            "li",
            "",
            redactDisplayText(`${String(rate.regime ?? "RATE")}: ${rateStr}${quotaPart}${coPart}${uriPart}${notesPart}`)
          )
        );
      }
      card.appendChild(rateList);
    }

    if (Array.isArray(data.children) && data.children.length > 0) {
      card.appendChild(createEl(doc, "p", "notice-title", dict.hsChildrenHeading));
      const childList = createEl(doc, "ul", "meta-list");
      for (const child of data.children) {
        if (!child || typeof child !== "object") continue;
        const childCode = String(child.code_formatted ?? child.code ?? "");
        const childDesc = String(child.description_vi ?? child.description_en ?? "");
        const childMfn = formatRateValue(child.mfn_rate_pct, child.mfn_rate_text);
        const childFta = child.best_fta_regime
          ? ` · ${child.best_fta_regime} ${formatRateValue(child.best_fta_rate_pct, child.best_fta_rate_text)}`
          : "";
        childList.appendChild(
          createEl(
            doc,
            "li",
            "",
            redactDisplayText(`${childCode}: ${childDesc} (MFN ${childMfn}${childFta})`)
          )
        );
      }
      card.appendChild(childList);
    }

    const officialLink = createSafeExternalLink(doc, {
      url: data.source_url,
      label: dict.hsOfficialSourceLink,
      validator: sanitizeOfficialGovDownloadUrl,
    });
    if (officialLink) {
      card.appendChild(officialLink);
    }

    container.appendChild(card);
    return;
  }

  // Case 3: Search results list (GET /v1/law/hs-codes)
  const items = extractItems(data);
  if (items.length === 0) {
    container.appendChild(createEl(doc, "div", "empty-state", dict.noResults));
    return;
  }

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const card = createEl(doc, "article", "result-card");
    const codeLabel = String(item.code_formatted ?? item.code ?? "HS");
    const desc = String(item.description_vi ?? item.description_en ?? "").trim();
    card.appendChild(
      createEl(doc, "h2", "card-title", redactDisplayText(desc ? `${codeLabel} — ${desc}` : codeLabel))
    );

    const badges = createEl(doc, "div", "badge-row");
    const mfnText = formatRateValue(item.mfn_rate_pct, item.mfn_rate_text);
    if (mfnText !== "N/A") {
      badges.appendChild(createEl(doc, "span", "pill pill-mono", `${dict.hsMfnPrefix}${mfnText}`));
    }
    if (item.best_fta_regime) {
      const ftaText = formatRateValue(item.best_fta_rate_pct, item.best_fta_rate_text);
      badges.appendChild(
        createEl(doc, "span", "pill pill-ok", `${dict.hsBestFtaPrefix}${item.best_fta_regime} ${ftaText}`)
      );
      if (item.best_fta_co_form) {
        badges.appendChild(
          createEl(doc, "span", "pill", `${dict.hsCoFormPrefix}${String(item.best_fta_co_form)}`)
        );
      }
    }
    if (badges.childNodes.length > 0) {
      card.appendChild(badges);
    }

    if (typeof item.description_en === "string" && item.description_en.trim() && item.description_vi) {
      card.appendChild(createEl(doc, "p", "card-summary", redactDisplayText(item.description_en.trim())));
    }

    const officialLink = createSafeExternalLink(doc, {
      url: item.source_url,
      label: dict.hsOfficialSourceLink,
      validator: sanitizeOfficialGovDownloadUrl,
    });
    if (officialLink) {
      card.appendChild(officialLink);
    }

    container.appendChild(card);
  }
}

function renderProcedureDisclaimer(doc, dict) {
  const box = createEl(doc, "div", "notice-box");
  box.setAttribute("role", "note");
  box.appendChild(createEl(doc, "p", "notice-title", dict.procedureDisclaimerTitle));
  box.appendChild(createEl(doc, "p", "notice-body", dict.procedureDisclaimerBody));
  return box;
}

function renderProcedureDriftBanner(doc, dict, driftedBases = []) {
  const banner = createEl(doc, "div", "risk-banner risk-hold");
  banner.setAttribute("role", "alert");
  banner.appendChild(createEl(doc, "p", "risk-banner-decision", dict.procedureDriftAlertTitle));
  banner.appendChild(createEl(doc, "p", "risk-banner-reason", dict.procedureDriftAlertBody));
  if (driftedBases.length > 0) {
    const list = createEl(doc, "ul", "meta-list");
    for (const lb of driftedBases) {
      const sev = lb.drift_severity ?? lb.effectiveness_status ?? "drift";
      const parts = [
        `[${String(sev).toUpperCase()}]`,
        lb.doc_number || lb.raw_code || "",
        lb.drift_message || lb.title || "",
      ].filter(Boolean);
      list.appendChild(createEl(doc, "li", "", redactDisplayText(parts.join(" — "))));
    }
    banner.appendChild(list);
  }
  return banner;
}

function appendDvcqgSourceLink(doc, card, rawUrl, dict) {
  const verifiedLink = createSafeExternalLink(doc, {
    url: rawUrl,
    label: dict.procedureOfficialLink,
    validator: sanitizeDvcqgSourceUrl,
  });
  if (verifiedLink) {
    card.appendChild(verifiedLink);
  } else if (rawUrl) {
    card.appendChild(createEl(doc, "p", "muted-note", dict.procedureBlockedLink));
  }
}

function renderProcedureResults(doc, container, data, dict) {
  container.appendChild(renderProcedureDisclaimer(doc, dict));

  if (!data || typeof data !== "object") {
    container.appendChild(createEl(doc, "div", "empty-state", dict.noResults));
    return;
  }

  // Case 1: Single Procedure Detail response (GET /v1/law/procedures/{codeOrSlug})
  if (
    typeof data.procedure_code === "string" &&
    (Array.isArray(data.legal_bases) ||
      Array.isArray(data.execution_cases) ||
      Array.isArray(data.execution_steps))
  ) {
    const legalBases = Array.isArray(data.legal_bases) ? data.legal_bases : [];
    const driftedBases = legalBases.filter(
      (lb) =>
        lb &&
        typeof lb === "object" &&
        (lb.drift_alert === true ||
          Boolean(lb.drift_severity) ||
          lb.is_partially_repealed === true ||
          lb.effectiveness_status === "expired")
    );
    if (data.has_drift_alert === true || driftedBases.length > 0) {
      container.appendChild(renderProcedureDriftBanner(doc, dict, driftedBases));
    }

    const card = createEl(doc, "article", "result-card");
    const code = String(data.procedure_code);
    const name = String(data.name ?? "").trim();
    card.appendChild(
      createEl(doc, "h2", "card-title", redactDisplayText(name ? `${code} — ${name}` : code))
    );

    const badges = createEl(doc, "div", "badge-row");
    badges.appendChild(createEl(doc, "span", "pill pill-mono", code));
    if (data.is_full_process === true) {
      badges.appendChild(createEl(doc, "span", "pill pill-ok", dict.procedureFullProcessBadge));
    } else if (data.is_offline_only === true) {
      badges.appendChild(createEl(doc, "span", "pill pill-warn", dict.procedureOfflineOnlyBadge));
    }
    if (data.has_drift_alert === true || driftedBases.length > 0) {
      badges.appendChild(createEl(doc, "span", "pill pill-danger", dict.procedureDriftBadge));
    }
    if (data.as_of_date) {
      badges.appendChild(createEl(doc, "span", "pill", String(data.as_of_date)));
    }
    card.appendChild(badges);

    const agencyParts = [data.promulgating_agency_name, data.executing_agencies].filter(
      (v) => typeof v === "string" && v.trim().length > 0
    );
    if (agencyParts.length > 0) {
      card.appendChild(
        createEl(
          doc,
          "p",
          "card-summary",
          redactDisplayText(`${dict.procedureAgencyPrefix}${agencyParts.join(" · ")}`)
        )
      );
    }

    const methods = Array.isArray(data.execution_methods) ? data.execution_methods : [];
    if (methods.length > 0) {
      card.appendChild(createEl(doc, "p", "notice-title", dict.procedureMethodsHeading));
      const mList = createEl(doc, "ul", "meta-list");
      for (const method of methods) {
        if (!method || typeof method !== "object") continue;
        const timeText =
          method.processing_time != null
            ? `${method.processing_time} ${method.processing_time_unit ?? ""}`.trim()
            : "";
        const fees = Array.isArray(method.fees)
          ? method.fees
              .map((f) => {
                if (!f || typeof f !== "object") return "";
                const amt =
                  typeof f.value === "number" && Number.isFinite(f.value)
                    ? `${f.value.toLocaleString("en-US", { maximumFractionDigits: 6 })} ${f.currency_name ?? "VND"}`
                    : "";
                return [f.type, amt, f.description].filter(Boolean).join(": ");
              })
              .filter(Boolean)
          : [];
        const line = [method.submission_method, timeText, fees.join("; ")].filter(Boolean).join(" · ");
        if (line) {
          mList.appendChild(createEl(doc, "li", "", redactDisplayText(line)));
        }
      }
      if (mList.childNodes.length > 0) {
        card.appendChild(mList);
      }
    }

    const cases = Array.isArray(data.execution_cases) ? data.execution_cases : [];
    if (cases.length > 0) {
      card.appendChild(createEl(doc, "p", "notice-title", dict.procedureDossierHeading));
      for (const ec of cases) {
        if (!ec || typeof ec !== "object") continue;
        const comps = Array.isArray(ec.profile_components) ? ec.profile_components : [];
        if (comps.length === 0) continue;
        if (typeof ec.name === "string" && ec.name.trim()) {
          card.appendChild(createEl(doc, "p", "card-summary", redactDisplayText(ec.name.trim())));
        }
        const cList = createEl(doc, "ul", "meta-list");
        for (const comp of comps) {
          if (!comp || typeof comp !== "object" || !comp.name) continue;
          const qtyParts = [];
          if (typeof comp.original_qty === "number") qtyParts.push(`bản chính: ${comp.original_qty}`);
          if (typeof comp.copy_qty === "number") qtyParts.push(`bản sao: ${comp.copy_qty}`);
          const qty = qtyParts.length > 0 ? ` (${qtyParts.join(", ")})` : "";
          const reqTag = comp.required ? "[*]" : "[opt]";
          cList.appendChild(createEl(doc, "li", "", redactDisplayText(`${reqTag} ${comp.name}${qty}`)));
        }
        if (cList.childNodes.length > 0) {
          card.appendChild(cList);
        }
      }
    }

    const steps = Array.isArray(data.execution_steps) ? data.execution_steps : [];
    if (steps.length > 0) {
      card.appendChild(createEl(doc, "p", "notice-title", dict.procedureStepsHeading));
      const sList = createEl(doc, "ul", "meta-list");
      for (const step of steps) {
        if (!step || typeof step !== "object") continue;
        const label = [
          step.step_order != null ? `B${step.step_order}` : "",
          step.name || "",
          step.description || "",
        ]
          .filter(Boolean)
          .join(": ");
        if (label) {
          sList.appendChild(createEl(doc, "li", "", redactDisplayText(label)));
        }
      }
      if (sList.childNodes.length > 0) {
        card.appendChild(sList);
      }
    }

    if (legalBases.length > 0) {
      card.appendChild(createEl(doc, "p", "notice-title", dict.procedureLegalBasesHeading));
      const lbList = createEl(doc, "ul", "meta-list");
      for (const lb of legalBases) {
        if (!lb || typeof lb !== "object") continue;
        const driftTag = lb.drift_alert
          ? ` [DRIFT: ${String(lb.drift_severity ?? lb.effectiveness_status ?? "alert").toUpperCase()}]`
          : "";
        const uriPart = lb.doc_uri ? ` (${lb.doc_uri})` : "";
        const text = `${lb.doc_number || lb.raw_code || "Doc"} — ${lb.title || ""}${uriPart}${driftTag}`;
        lbList.appendChild(createEl(doc, "li", "", redactDisplayText(text)));
      }
      card.appendChild(lbList);
    }

    appendDvcqgSourceLink(doc, card, data.source_url, dict);
    container.appendChild(card);
    return;
  }

  // Case 2: Search results list (GET /v1/law/procedures)
  const items = extractItems(data);
  if (items.length === 0) {
    container.appendChild(createEl(doc, "div", "empty-state", dict.noResults));
    return;
  }

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const card = createEl(doc, "article", "result-card");
    const code = String(item.procedure_code ?? item.slug ?? "TTHC");
    const name = String(item.name ?? "").trim();
    card.appendChild(
      createEl(doc, "h2", "card-title", redactDisplayText(name ? `${code} — ${name}` : code))
    );

    const badges = createEl(doc, "div", "badge-row");
    badges.appendChild(createEl(doc, "span", "pill pill-mono", code));
    if (item.is_full_process === true) {
      badges.appendChild(createEl(doc, "span", "pill pill-ok", dict.procedureFullProcessBadge));
    }
    if (item.has_drift_alert === true) {
      badges.appendChild(createEl(doc, "span", "pill pill-danger", dict.procedureDriftBadge));
    }
    card.appendChild(badges);

    const agencyParts = [item.promulgating_agency_name, item.executing_agencies].filter(
      (v) => typeof v === "string" && v.trim().length > 0
    );
    if (agencyParts.length > 0) {
      card.appendChild(
        createEl(
          doc,
          "p",
          "card-summary",
          redactDisplayText(`${dict.procedureAgencyPrefix}${agencyParts.join(" · ")}`)
        )
      );
    }

    appendDvcqgSourceLink(doc, card, item.source_url, dict);
    container.appendChild(card);
  }
}

function renderComplianceDisclaimer(doc, dict) {
  const box = createEl(doc, "div", "notice-box");
  box.setAttribute("role", "note");
  box.appendChild(createEl(doc, "p", "notice-title", dict.complianceDisclaimerTitle));
  box.appendChild(createEl(doc, "p", "notice-body", dict.complianceDisclaimerBody));
  return box;
}

function verticalBadgeLabel(verticalKey, dict) {
  const map = {
    real_estate: dict.complianceVerticalBadgeRealEstate,
    fintech_aml: dict.complianceVerticalBadgeFintech,
    healthcare_cosmetics: dict.complianceVerticalBadgeHealthcare,
    ecommerce_tax: dict.complianceVerticalBadgeEcommerce,
    tthc_hs_545: dict.complianceVerticalBadgeTthcHs,
  };
  return map[verticalKey] ?? String(verticalKey ?? "VN");
}

function renderComplianceResults(doc, container, data, dict, locale) {
  container.appendChild(renderComplianceDisclaimer(doc, dict));

  if (!data || typeof data !== "object") {
    container.appendChild(createEl(doc, "div", "empty-state", dict.noResults));
    return;
  }

  const liveProcedures = Array.isArray(data.live_procedures) ? data.live_procedures : [];
  const liveHsCodes = Array.isArray(data.live_hs_codes) ? data.live_hs_codes : [];
  const liveErrors = Array.isArray(data.live_verification_errors)
    ? data.live_verification_errors
    : [];
  const liveSkipped = Array.isArray(data.live_skipped_codes)
    ? data.live_skipped_codes
    : [];
  const liveDriftDetected = liveProcedures.some(
    (p) =>
      p?.has_drift_alert === true ||
      (Array.isArray(p?.legal_bases) &&
        p.legal_bases.some(
          (lb) =>
            lb?.drift_alert === true ||
            lb?.effectiveness_status === "expired" ||
            lb?.is_partially_repealed === true ||
            Boolean(lb?.drift_severity)
        ))
  );

  let rawDecision = String(data.decision ?? "HOLD").toUpperCase();
  if (liveDriftDetected) {
    rawDecision = "HOLD";
  } else if (
    (liveErrors.length > 0 || liveSkipped.length > 0 || data.truncated === true) &&
    rawDecision === "ALLOW"
  ) {
    rawDecision = "WARN";
  }
  const cssClass =
    rawDecision === "ALLOW"
      ? "risk-allow"
      : rawDecision === "WARN"
        ? "risk-warn"
        : "risk-hold";
  const decisionText =
    rawDecision === "ALLOW"
      ? dict.complianceDecisionAllow
      : rawDecision === "WARN"
        ? dict.complianceDecisionWarn
        : dict.complianceDecisionHold;

  const banner = createEl(doc, "div", `risk-banner ${cssClass}`);
  banner.setAttribute("role", "alert");
  banner.appendChild(createEl(doc, "p", "risk-banner-decision", decisionText));
  const summaryCount = data.summary?.total_findings ?? (Array.isArray(data.findings) ? data.findings.length : 0);
  const asOfSuffix = data.as_of_date ? ` · as_of ${String(data.as_of_date)}` : "";
  banner.appendChild(
    createEl(doc, "p", "risk-banner-reason", `${dict.complianceSummaryPrefix}${summaryCount}${asOfSuffix}`)
  );
  container.appendChild(banner);

  if (data.truncated === true) {
    const truncBox = createEl(doc, "div", "notice-box");
    truncBox.setAttribute("role", "note");
    truncBox.appendChild(createEl(doc, "p", "notice-title", dict.complianceTruncatedTitle));
    truncBox.appendChild(createEl(doc, "p", "notice-body", dict.complianceTruncatedBody));
    container.appendChild(truncBox);
  }

  if (liveErrors.length > 0) {
    const errCard = createEl(doc, "div", "notice-box");
    errCard.setAttribute("role", "alert");
    errCard.appendChild(createEl(doc, "p", "notice-title", dict.complianceLiveErrorsHeading));
    const errList = createEl(doc, "ul", "meta-list");
    for (const errMsg of liveErrors) {
      errList.appendChild(createEl(doc, "li", "", redactDisplayText(String(errMsg))));
    }
    errCard.appendChild(errList);
    container.appendChild(errCard);
  }

  if (liveSkipped.length > 0) {
    const skipBox = createEl(doc, "div", "notice-box");
    skipBox.setAttribute("role", "note");
    skipBox.appendChild(createEl(doc, "p", "notice-title", dict.complianceLiveSkippedHeading));
    const skipList = createEl(doc, "ul", "meta-list");
    for (const skipped of liveSkipped) {
      skipList.appendChild(createEl(doc, "li", "", redactDisplayText(String(skipped))));
    }
    skipBox.appendChild(skipList);
    container.appendChild(skipBox);
  }

  if (liveProcedures.length > 0 || liveHsCodes.length > 0) {
    const liveCard = createEl(doc, "article", "result-card");
    liveCard.appendChild(createEl(doc, "h2", "card-title", dict.complianceLiveHeading));
    const liveBadges = createEl(doc, "div", "badge-row");
    if (data.live_verified === true) {
      liveBadges.appendChild(createEl(doc, "span", "pill pill-ok", dict.complianceLiveVerifiedBadge));
    }
    if (liveDriftDetected) {
      liveBadges.appendChild(createEl(doc, "span", "pill pill-danger", dict.procedureDriftBadge));
    }
    if (liveBadges.childNodes.length > 0) {
      liveCard.appendChild(liveBadges);
    }
    const liveList = createEl(doc, "ul", "meta-list");
    for (const proc of liveProcedures) {
      if (!proc || typeof proc !== "object") continue;
      const driftTag = proc.has_drift_alert ? " [DRIFT]" : "";
      const procLi = createEl(
        doc,
        "li",
        "",
        redactDisplayText(`TTHC ${proc.procedure_code ?? ""}: ${proc.name ?? ""}${driftTag}`)
      );
      appendDvcqgSourceLink(doc, procLi, proc.source_url, dict);
      liveList.appendChild(procLi);
    }
    for (const hs of liveHsCodes) {
      if (!hs || typeof hs !== "object") continue;
      const firstRate = Array.isArray(hs.rates) && hs.rates[0] ? ` (${hs.rates[0].regime} ${hs.rates[0].rate_pct ?? ""}%)` : "";
      liveList.appendChild(
        createEl(
          doc,
          "li",
          "",
          redactDisplayText(`HS ${hs.code_formatted ?? hs.code ?? ""}: ${hs.description_vi ?? ""}${firstRate}`)
        )
      );
    }
    liveCard.appendChild(liveList);
    container.appendChild(liveCard);
  }

  if (data.vbhn_detected === true) {
    container.appendChild(renderVbhnNotice(doc, dict));
  }

  const detectedTthc = Array.isArray(data.detected_tthc_codes) ? data.detected_tthc_codes : [];
  if (detectedTthc.length > 0) {
    const tthcCard = createEl(doc, "article", "result-card");
    tthcCard.appendChild(createEl(doc, "h2", "card-title", dict.complianceDetectedTthcHeading));
    for (const proc of detectedTthc) {
      if (!proc || typeof proc !== "object") continue;
      const code = String(proc.procedure_code ?? "");
      const localizedName =
        locale === "en"
          ? String(proc.name_en ?? proc.name_vi ?? proc.name ?? "").trim()
          : String(proc.name_vi ?? proc.name ?? proc.name_en ?? "").trim();
      const row = createEl(doc, "div", "badge-row");
      row.appendChild(createEl(doc, "span", "pill pill-mono", code));
      if (localizedName) {
        row.appendChild(createEl(doc, "span", "pill", redactDisplayText(localizedName)));
      }
      if (proc.has_drift_alert === true) {
        row.appendChild(createEl(doc, "span", "pill pill-danger", dict.procedureDriftBadge));
      }
      tthcCard.appendChild(row);
      appendDvcqgSourceLink(doc, tthcCard, proc.source_url, dict);
    }
    container.appendChild(tthcCard);
  }

  const detectedHs = Array.isArray(data.detected_hs_codes) ? data.detected_hs_codes : [];
  const detectedRegimes = Array.isArray(data.detected_fta_regimes) ? data.detected_fta_regimes : [];
  if (detectedHs.length > 0 || detectedRegimes.length > 0) {
    const hsCard = createEl(doc, "article", "result-card");
    hsCard.appendChild(createEl(doc, "h2", "card-title", dict.complianceDetectedHsHeading));
    const badges = createEl(doc, "div", "badge-row");
    for (const hs of detectedHs) {
      if (!hs || typeof hs !== "object") continue;
      badges.appendChild(
        createEl(doc, "span", "pill pill-mono", String(hs.code_formatted ?? hs.code ?? ""))
      );
    }
    for (const regime of detectedRegimes) {
      badges.appendChild(createEl(doc, "span", "pill pill-ok", String(regime)));
    }
    hsCard.appendChild(badges);
    container.appendChild(hsCard);
  }

  if (data.ecommerce_rate_schedule && typeof data.ecommerce_rate_schedule === "object") {
    const isPost2026Cutover =
      typeof data.as_of_date === "string" && data.as_of_date >= "2026-07-01";
    const rateCard = createEl(doc, "article", "result-card");
    rateCard.appendChild(
      createEl(
        doc,
        "h2",
        "card-title",
        isPost2026Cutover
          ? dict.complianceEcommerceRatesHeading2026
          : dict.complianceEcommerceRatesHeading
      )
    );
    const list = createEl(doc, "ul", "meta-list");
    list.appendChild(createEl(doc, "li", "", dict.complianceRateGoods));
    list.appendChild(createEl(doc, "li", "", dict.complianceRateServices));
    list.appendChild(createEl(doc, "li", "", dict.complianceRateTransport));
    if (isPost2026Cutover) {
      list.appendChild(createEl(doc, "li", "", dict.complianceRateUnclassifiedFallback));
      list.appendChild(createEl(doc, "li", "", dict.complianceCitProvisionalNote));
      list.appendChild(createEl(doc, "li", "", dict.complianceEcommerceTransitionNote));
    }
    rateCard.appendChild(list);
    container.appendChild(rateCard);
  }

  const findings = Array.isArray(data.findings) ? data.findings : [];
  if (findings.length === 0) {
    container.appendChild(createEl(doc, "div", "empty-state", dict.complianceNoFindings));
    return;
  }

  for (const item of findings) {
    if (!item || typeof item !== "object") continue;
    const card = createEl(doc, "article", "result-card");
    const title =
      locale === "en"
        ? String(item.title_en ?? item.title_vi ?? item.code ?? "Finding")
        : String(item.title_vi ?? item.title_en ?? item.code ?? "Phát hiện");
    card.appendChild(createEl(doc, "h2", "card-title", redactDisplayText(title)));

    const badges = createEl(doc, "div", "badge-row");
    badges.appendChild(createEl(doc, "span", "pill", verticalBadgeLabel(item.vertical, dict)));
    const dec = String(item.decision ?? "WARN").toUpperCase();
    badges.appendChild(
      createEl(doc, "span", dec === "HOLD" ? "pill pill-danger" : "pill pill-warn", dec)
    );
    if (item.statute) {
      badges.appendChild(createEl(doc, "span", "pill pill-mono", redactDisplayText(String(item.statute))));
    }
    card.appendChild(badges);

    const detail =
      locale === "en"
        ? String(item.detail_en ?? item.detail_vi ?? "")
        : String(item.detail_vi ?? item.detail_en ?? "");
    if (detail) {
      card.appendChild(createEl(doc, "p", "card-summary", redactDisplayText(detail)));
    }
    if (typeof item.matched_text === "string" && item.matched_text.trim()) {
      card.appendChild(
        createEl(
          doc,
          "p",
          "muted-note",
          redactDisplayText(`${dict.complianceMatchedPrefix}${item.matched_text.trim()}`)
        )
      );
    }
    if (typeof item.recommended_endpoint === "string" && item.recommended_endpoint.trim()) {
      card.appendChild(
        createEl(
          doc,
          "p",
          "muted-note",
          redactDisplayText(`${dict.complianceEndpointPrefix}${item.recommended_endpoint.trim()}`)
        )
      );
    }
    container.appendChild(card);
  }
}

/**
 * Pure DOM renderer for all 7 tabs (safe against XSS; testable in Node 22 with a mock Document).
 */
export function renderResultsToContainer(doc, container, tab, response, locale = "vi") {
  const dict = getDict(locale);
  clearElement(container);

  const error = response && response.ok === false ? response.error ?? dict.lookupFailed : null;
  const data = response && typeof response === "object" && "data" in response ? response.data : response;

  if (tab === "risk") {
    renderRiskResults(doc, container, data, error, dict);
    return;
  }

  if (error) {
    const errBox = createEl(doc, "div", "risk-banner risk-hold");
    errBox.setAttribute("role", "alert");
    errBox.appendChild(createEl(doc, "p", "risk-banner-decision", dict.lookupFailed));
    errBox.appendChild(createEl(doc, "p", "risk-banner-reason", redactDisplayText(error)));
    container.appendChild(errBox);
    return;
  }

  if (tab === "compliance") {
    renderComplianceResults(doc, container, data, dict, locale);
    return;
  }
  if (tab === "hs") {
    renderHsResults(doc, container, data, dict);
    return;
  }
  if (tab === "procedure") {
    renderProcedureResults(doc, container, data, dict);
    return;
  }
  if (tab === "precedent") {
    renderPrecedentResults(doc, container, data, dict);
    return;
  }
  if (tab === "template") {
    renderTemplateResults(doc, container, data, dict);
    return;
  }
  renderCitationResults(doc, container, data, dict);
}

/**
 * Browser runtime initialization — strictly guarded so Node 22 tests can import pure helpers.
 */
async function initSidePanel() {
  let currentLocale = "vi";
  let latestLookupSeq = 0;
  let lastPendingFingerprint = "";

  const langBtn = document.getElementById("btn-lang-toggle");
  const optionsBtn = document.getElementById("btn-open-options");
  const statusBar = document.getElementById("status-bar");
  const resultsContainer = document.getElementById("results-container");
  const tabButtons = Array.from(document.querySelectorAll("[data-tab]"));
  const tabPanels = Array.from(document.querySelectorAll("[data-panel]"));

  function applyLocale(locale) {
    currentLocale = locale === "en" ? "en" : "vi";
    const dict = getDict(currentLocale);
    document.documentElement.lang = currentLocale;

    for (const el of document.querySelectorAll("[data-i18n]")) {
      const key = el.getAttribute("data-i18n");
      if (key && key in dict) {
        el.textContent = dict[key];
      }
    }
    for (const el of document.querySelectorAll("[data-i18n-placeholder]")) {
      const key = el.getAttribute("data-i18n-placeholder");
      if (key && key in dict) {
        el.setAttribute("placeholder", dict[key]);
      }
    }
    for (const el of document.querySelectorAll("[data-i18n-aria]")) {
      const key = el.getAttribute("data-i18n-aria");
      if (key && key in dict) {
        el.setAttribute("aria-label", dict[key]);
      }
    }
    if (langBtn) {
      langBtn.textContent = dict.langToggleLabel;
    }
  }

  function setStatus(message, state = "idle") {
    if (!statusBar) return;
    if (!message) {
      statusBar.hidden = true;
      statusBar.textContent = "";
      statusBar.setAttribute("class", "status-bar");
      return;
    }
    statusBar.hidden = false;
    statusBar.textContent = redactDisplayText(message);
    const cls = state === "error" ? "status-bar is-error" : state === "loading" ? "status-bar is-loading" : "status-bar";
    statusBar.setAttribute("class", cls);
  }

  function switchTab(tab) {
    if (!TABS.includes(tab)) return;
    for (const btn of tabButtons) {
      const isSelected = btn.getAttribute("data-tab") === tab;
      btn.setAttribute("aria-selected", String(isSelected));
      btn.classList.toggle("is-active", isSelected);
    }
    for (const panel of tabPanels) {
      panel.hidden = panel.getAttribute("data-panel") !== tab;
    }
  }

  async function runLookup(tab, payload) {
    const reqId = ++latestLookupSeq;
    const dict = getDict(currentLocale);
    setStatus(dict.loadingText, "loading");

    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
      setStatus(dict.runtimeUnavailable, "error");
      renderResultsToContainer(document, resultsContainer, tab, { ok: false, error: dict.runtimeUnavailable }, currentLocale);
      return;
    }

    try {
      const response = await chrome.runtime.sendMessage({
        type: "DOS_LAW_LOOKUP",
        tab,
        ...payload,
      });
      if (reqId !== latestLookupSeq) return;
      setStatus("");
      renderResultsToContainer(document, resultsContainer, tab, response ?? { ok: false, error: dict.lookupFailed }, currentLocale);
    } catch (err) {
      if (reqId !== latestLookupSeq) return;
      const msg = redactDisplayText(err instanceof Error ? err.message : String(err));
      setStatus(`${dict.lookupFailed}: ${msg}`, "error");
      renderResultsToContainer(document, resultsContainer, tab, { ok: false, error: msg }, currentLocale);
    }
  }

  async function handlePendingLookup(pending) {
    const mapped = mapPendingLookupToTab(pending);
    if (!mapped.query) return;

    const fingerprint = `${mapped.tab}|${mapped.mode}|${mapped.query}|${pending?.requestId ?? pending?.createdAt ?? pending?.timestamp ?? pending?.ts ?? ""}`;
    if (fingerprint === lastPendingFingerprint) return;
    lastPendingFingerprint = fingerprint;

    switchTab(mapped.tab);
    if (mapped.tab === "citation") {
      const input = document.getElementById("input-citation-query");
      const modeSelect = document.getElementById("select-citation-mode");
      if (input) input.value = mapped.query;
      if (modeSelect) modeSelect.value = mapped.mode;
      await runLookup("citation", { action: mapped.mode, query: mapped.query });
    } else if (mapped.tab === "precedent") {
      const input = document.getElementById("input-precedent-query");
      if (input) input.value = mapped.query;
      await runLookup("precedent", { action: "precedent", query: mapped.query });
    } else if (mapped.tab === "template") {
      const input = document.getElementById("input-template-query");
      if (input) input.value = mapped.query;
      await runLookup("template", { action: "template", query: mapped.query });
    } else if (mapped.tab === "risk") {
      const input = document.getElementById("input-risk-taxcode");
      const dateInput = document.getElementById("input-risk-invoice-date");
      if (input) input.value = mapped.query;
      if (dateInput && mapped.invoiceDate) dateInput.value = mapped.invoiceDate;
      await runLookup("risk", {
        action: mapped.invoiceDate ? "invoice_check" : "risk_lookup",
        taxCode: mapped.query,
        query: mapped.query,
        invoiceDate: mapped.invoiceDate || undefined,
      });
    } else if (mapped.tab === "hs") {
      const input = document.getElementById("input-hs-query");
      if (input) input.value = mapped.query;
      await runLookup("hs", {
        action: "hs",
        query: mapped.query,
      });
    } else if (mapped.tab === "procedure") {
      const input = document.getElementById("input-procedure-query");
      if (input) input.value = mapped.query;
      await runLookup("procedure", {
        action: "procedure",
        query: mapped.query,
      });
    } else if (mapped.tab === "compliance") {
      const input = document.getElementById("input-compliance-text");
      if (input) input.value = mapped.query;
      await runLookup("compliance", {
        action: "compliance_scan",
        query: mapped.query,
        vertical: "all",
      });
    }
  }

  // Load saved locale
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    try {
      const stored = await chrome.storage.local.get(STORAGE_LOCALE_KEY);
      if (stored && (stored[STORAGE_LOCALE_KEY] === "vi" || stored[STORAGE_LOCALE_KEY] === "en")) {
        currentLocale = stored[STORAGE_LOCALE_KEY];
      }
    } catch {
      // Fallback to default "vi"
    }
  }
  applyLocale(currentLocale);

  if (langBtn) {
    langBtn.addEventListener("click", async () => {
      const next = currentLocale === "vi" ? "en" : "vi";
      applyLocale(next);
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        try {
          await chrome.storage.local.set({ [STORAGE_LOCALE_KEY]: next });
        } catch {
          // Non-fatal storage error
        }
      }
    });
  }

  if (optionsBtn) {
    optionsBtn.addEventListener("click", () => {
      if (typeof chrome !== "undefined" && chrome.runtime?.openOptionsPage) {
        chrome.runtime.openOptionsPage();
      }
    });
  }

  for (const btn of tabButtons) {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-tab");
      if (target) switchTab(target);
    });
  }

  const formCitation = document.getElementById("form-citation");
  if (formCitation) {
    formCitation.addEventListener("submit", async (e) => {
      e.preventDefault();
      const query = document.getElementById("input-citation-query")?.value.trim() ?? "";
      const mode = document.getElementById("select-citation-mode")?.value ?? "effectiveness";
      const asOfDate = document.getElementById("input-citation-date")?.value.trim() ?? "";
      if (!query) {
        setStatus(getDict(currentLocale).queryRequired, "error");
        return;
      }
      await runLookup("citation", { action: mode, query, asOfDate: asOfDate || undefined });
    });
  }

  const formPrecedent = document.getElementById("form-precedent");
  if (formPrecedent) {
    formPrecedent.addEventListener("submit", async (e) => {
      e.preventDefault();
      const query = document.getElementById("input-precedent-query")?.value.trim() ?? "";
      if (!query) {
        setStatus(getDict(currentLocale).queryRequired, "error");
        return;
      }
      await runLookup("precedent", { action: "precedent", query });
    });
  }

  const formTemplate = document.getElementById("form-template");
  if (formTemplate) {
    formTemplate.addEventListener("submit", async (e) => {
      e.preventDefault();
      const query = document.getElementById("input-template-query")?.value.trim() ?? "";
      if (!query) {
        setStatus(getDict(currentLocale).queryRequired, "error");
        return;
      }
      await runLookup("template", { action: "template", query });
    });
  }

  const formRisk = document.getElementById("form-risk");
  if (formRisk) {
    formRisk.addEventListener("submit", async (e) => {
      e.preventDefault();
      const taxCode = document.getElementById("input-risk-taxcode")?.value.trim() ?? "";
      const invoiceDate = document.getElementById("input-risk-invoice-date")?.value.trim() ?? "";
      if (!taxCode) {
        setStatus(getDict(currentLocale).queryRequired, "error");
        return;
      }
      await runLookup("risk", {
        action: invoiceDate ? "invoice_check" : "risk_lookup",
        taxCode,
        query: taxCode,
        invoiceDate: invoiceDate || undefined,
      });
    });
  }

  const formHs = document.getElementById("form-hs");
  if (formHs) {
    formHs.addEventListener("submit", async (e) => {
      e.preventDefault();
      const query = document.getElementById("input-hs-query")?.value.trim() ?? "";
      const regime = document.getElementById("select-hs-regime")?.value.trim() ?? "";
      const asOf = document.getElementById("input-hs-date")?.value.trim() ?? "";
      const cifInput = document.getElementById("input-hs-cif");
      const fxInput = document.getElementById("input-hs-fx");
      const currency = document.getElementById("select-hs-currency")?.value.trim() ?? "VND";
      const dict = getDict(currentLocale);
      if (!query) {
        setStatus(dict.queryRequired, "error");
        return;
      }
      if (cifInput?.validity?.badInput || fxInput?.validity?.badInput) {
        setStatus(dict.hsInvalidNumber, "error");
        return;
      }
      const parsedCif = parsePlainPositiveNumber(cifInput?.value ?? "");
      const parsedFx = parsePlainPositiveNumber(fxInput?.value ?? "");
      if (!parsedCif.ok || !parsedFx.ok) {
        setStatus(dict.hsInvalidNumber, "error");
        return;
      }
      const cifValue = parsedCif.value;
      const exchangeRateVnd = parsedFx.value;
      if (cifValue !== undefined && currency === "USD" && exchangeRateVnd === undefined) {
        setStatus(dict.hsUsdFxRequired, "error");
        return;
      }
      await runLookup("hs", {
        action: cifValue !== undefined ? "hs_calculate" : "hs",
        query,
        regime: regime || undefined,
        asOf: asOf || undefined,
        cifValue,
        currency: cifValue !== undefined ? currency : undefined,
        exchangeRateVnd,
      });
    });
  }

  const formProcedure = document.getElementById("form-procedure");
  if (formProcedure) {
    formProcedure.addEventListener("submit", async (e) => {
      e.preventDefault();
      const query = document.getElementById("input-procedure-query")?.value.trim() ?? "";
      const level = document.getElementById("select-procedure-level")?.value.trim() ?? "";
      const asOfDate = document.getElementById("input-procedure-date")?.value.trim() ?? "";
      const dict = getDict(currentLocale);
      if (!query) {
        setStatus(dict.queryRequired, "error");
        return;
      }
      await runLookup("procedure", {
        action: "procedure",
        query,
        level: level || undefined,
        asOfDate: asOfDate || undefined,
      });
    });
  }

  for (const presetBtn of document.querySelectorAll("[data-procedure-preset]")) {
    presetBtn.addEventListener("click", async () => {
      const code = presetBtn.getAttribute("data-procedure-preset")?.trim() ?? "";
      if (!code) return;
      const input = document.getElementById("input-procedure-query");
      const asOfDate = document.getElementById("input-procedure-date")?.value.trim() ?? "";
      if (input) input.value = code;
      await runLookup("procedure", {
        action: "procedure_detail",
        query: code,
        asOfDate: asOfDate || undefined,
      });
    });
  }

  const formCompliance = document.getElementById("form-compliance");
  if (formCompliance) {
    formCompliance.addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = document.getElementById("input-compliance-text")?.value.trim() ?? "";
      const vertical = document.getElementById("select-compliance-vertical")?.value.trim() ?? "all";
      const asOfDate = document.getElementById("input-compliance-date")?.value.trim() ?? "";
      const liveVerify = Boolean(document.getElementById("input-compliance-live")?.checked);
      const dict = getDict(currentLocale);
      if (!text) {
        setStatus(dict.queryRequired, "error");
        return;
      }
      await runLookup("compliance", {
        action: "compliance_scan",
        query: text,
        vertical: vertical || "all",
        asOfDate: asOfDate || undefined,
        liveVerify,
      });
    });
  }

  if (resultsContainer) {
    resultsContainer.addEventListener("click", async (event) => {
      const target = event.target?.closest?.("[data-curated-docx-id]");
      if (!target) return;
      const templateId = target.getAttribute("data-curated-docx-id") ?? "";
      if (!isValidCuratedTemplateId(templateId)) return;
      const dict = getDict(currentLocale);
      if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
        setStatus(dict.runtimeUnavailable, "error");
        return;
      }
      setStatus(dict.templateDocxDownloading, "loading");
      try {
        const resp = await chrome.runtime.sendMessage({
          type: "DOS_LAW_DOWNLOAD_TEMPLATE_DOCX",
          templateId,
        });
        if (!resp?.ok || typeof resp.base64 !== "string") {
          setStatus(
            `${dict.templateDocxDownloadFailed}: ${redactDisplayText(resp?.error ?? "")}`,
            "error"
          );
          return;
        }
        const binary = atob(resp.base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        const blob = new Blob([bytes], {
          type:
            resp.contentType ||
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.setAttribute("href", objectUrl);
        anchor.setAttribute("download", resp.filename || `${templateId.slice("curated:".length)}.docx`);
        anchor.click();
        URL.revokeObjectURL(objectUrl);
        setStatus("");
      } catch (err) {
        const msg = redactDisplayText(err instanceof Error ? err.message : String(err));
        setStatus(`${dict.templateDocxDownloadFailed}: ${msg}`, "error");
      }
    });
  }

  // Listen to session storage changes for context-menu pending lookups
  if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "session" && changes[PENDING_LOOKUP_KEY]?.newValue) {
        void handlePendingLookup(changes[PENDING_LOOKUP_KEY].newValue);
      }
    });
  }

  // Pull any pending lookup queued before the side panel finished loading
  if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
    try {
      const pendingResp = await chrome.runtime.sendMessage({ type: "DOS_LAW_GET_PENDING_LOOKUP" });
      const pending =
        pendingResp?.pendingLookup ??
        pendingResp?.pending ??
        pendingResp?.lookup ??
        (pendingResp?.query || pendingResp?.text || pendingResp?.selectionText ? pendingResp : null);
      if (pending) {
        await handlePendingLookup(pending);
      }
    } catch {
      // Service worker may not have a pending lookup yet
    }
  }
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      void initSidePanel();
    });
  } else {
    void initSidePanel();
  }
}
