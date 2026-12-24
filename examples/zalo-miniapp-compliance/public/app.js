/**
 * Zero-dependency Zalo Mini App Seller Compliance UI controller.
 *
 * Security invariants:
 * - Pure DOM APIs ONLY (`document.createElement`, `textContent`, `replaceChildren`).
 *   Zero HTML-string DOM sinks and zero dynamic code evaluation.
 * - ZERO external CDN calls.
 * - Routes all API traffic through `ZaloComplianceClient` (pre-HTTP `dos_sk_` guard)
 *   to the Node.js BFF server. Never handles or prompts for `DOS_API_KEY`.
 * - Strictly allowlists rendered external link hrefs (`https://dichvucong.gov.vn/`,
 *   `https://luat.app/`, `https://*.gov.vn/`, `https://vbpl.vn/`, `https://quochoi.vn/`).
 *
 * @license Apache-2.0
 */

import { ZaloComplianceClient } from "../src/miniapp-client.mjs";

export const DISCLAIMERS = Object.freeze({
  en: "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.",
  vi: "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.",
});

export const TRANSLATIONS = Object.freeze({
  vi: {
    skipToMain: "Chuyển tới nội dung chính",
    appTitle: "Tuân thủ TMĐT Việt Nam",
    appSubtitle: "Zalo Mini App · Luat.app BFF (Shopee / TikTok Shop / Lazada)",
    checkingMode: "Đang kết nối BFF…",
    tabHs: "1. Thuế HS & 21 FTA",
    tabTthc: "2. TTHC DVCQG",
    tabInvoice: "3. MST & Hóa đơn 5tr",
    hsHeading: "Tính thuế nhập khẩu HS & 21 biểu thuế FTA",
    hsDesc:
      "Tra cứu mã HS 8 chữ số, đối chiếu thuế MFN, VAT, SCT và 16 FTA ưu đãi kèm nhắc nhở C/O. Mọi khóa DOS_API_KEY nằm hoàn toàn trên máy chủ BFF.",
    hsCodeLabel: "Mã HS 8 chữ số *",
    hsCodeHint: "Ví dụ: 09012110 hoặc 3304.99.30",
    hsCifLabel: "Trị giá CIF *",
    hsCurrencyLabel: "Tiền tệ",
    hsFxLabel: "Tỷ giá Hải quan (VND/USD) *",
    hsFxHint: "Bắt buộc nhập rõ khi tính bằng USD — hệ thống không tự bịa tỷ giá.",
    hsRegimeLabel: "Biểu thuế (21 chế độ)",
    asOfDateLabel: "Ngày áp dụng (VN)",
    hsCalcBtn: "Tính thuế & giá vốn",
    hsInspectBtn: "Xem đủ 21 biểu thuế",
    tthcHeading: "Kiểm tra TTHC DVCQG & trôi căn cứ pháp lý",
    tthcDesc:
      "Đối chiếu thủ tục đăng ký kinh doanh / giấy phép con từ Cổng DVCQG (https://dichvucong.gov.vn/) và phát hiện căn cứ hết hiệu lực (ví dụ Nghị định 01/2021/NĐ-CP bị thay thế bởi 168/2025/NĐ-CP từ 01/07/2025).",
    tthcCodeLabel: "Mã TTHC DVCQG *",
    tthcCodeHint: "Ví dụ: 1.001193, 1.004602, 2.002043",
    tthcCheckBtn: "Kiểm tra TTHC & Drift",
    invoiceHeading: "Rà soát MST nhà cung cấp & Hóa đơn 5 triệu VNĐ",
    invoiceDesc:
      "Kiểm tra MST người bán (10 số, 10-3 chi nhánh hoặc CCCD 12 số HKD) bằng POST JSON bảo mật và đánh giá ngưỡng chứng từ không dùng tiền mặt 5.000.000 VNĐ theo Luật 48/2024/QH15 (từ 01/07/2025).",
    invMstLabel: "MST / CCCD nhà cung cấp *",
    invMstHint: "10 số, 10-3 (chi nhánh) hoặc 12 số (HKD).",
    invDateLabel: "Ngày lập hóa đơn *",
    invAmountLabel: "Giá trị hóa đơn (VNĐ)",
    invSamedayLabel: "Tổng hóa đơn cùng ngày (VNĐ)",
    invTypeLabel: "Loại hóa đơn điện tử",
    invCheckBtn: "Kiểm tra rủi ro hóa đơn",
    footerNote:
      "Kiến trúc BFF không khóa API phía client (Pre-HTTP dos_sk_ guard) · Nguồn dữ liệu: https://api.dos.ai/v1/law · DVCQG: https://dichvucong.gov.vn/",
  },
  en: {
    skipToMain: "Skip to main content",
    appTitle: "Vietnam E-Commerce Seller Compliance",
    appSubtitle: "Zalo Mini App · Luat.app BFF (Shopee / TikTok Shop / Lazada)",
    checkingMode: "Connecting to BFF…",
    tabHs: "1. HS & 21-FTA",
    tabTthc: "2. DVCQG TTHC",
    tabInvoice: "3. MST & 5M VND Invoice",
    hsHeading: "HS Code & 21-FTA Import Tariff Calculator",
    hsDesc:
      "Inspect 8-digit Vietnam HS lines, compare MFN, VAT, SCT and 16 preferential FTA regimes with C/O reminders. DOS_API_KEY stays strictly on the BFF server.",
    hsCodeLabel: "8-digit HS Code *",
    hsCodeHint: "Example: 09012110 or 3304.99.30",
    hsCifLabel: "CIF Value *",
    hsCurrencyLabel: "Currency",
    hsFxLabel: "Customs FX Rate (VND/USD) *",
    hsFxHint: "Explicit exchange rate is mandatory for USD — never fabricated.",
    hsRegimeLabel: "Tariff Regime (21 schedules)",
    asOfDateLabel: "Effective Date (VN)",
    hsCalcBtn: "Calculate Landed Cost",
    hsInspectBtn: "Inspect All 21 Regimes",
    tthcHeading: "DVCQG TTHC Sub-License & Legal-Basis Drift Check",
    tthcDesc:
      "Verify enterprise & sub-license procedures from DVCQG (https://dichvucong.gov.vn/) and detect expired legal bases (e.g., Decree 01/2021/NĐ-CP superseded by Decree 168/2025/NĐ-CP on 2025-07-01).",
    tthcCodeLabel: "DVCQG TTHC Code *",
    tthcCodeHint: "Examples: 1.001193, 1.004602, 2.002043",
    tthcCheckBtn: "Check TTHC & Drift",
    invoiceHeading: "Supplier MST & Law 48/2024/QH15 5M VND E-Invoice Gate",
    invoiceDesc:
      "Audit supplier MST (10-digit, 10-3 branch, or 12-digit CCCD HKD) via POST JSON and enforce the Law 48/2024/QH15 5,000,000 VND cashless payment proof gate (effective 2025-07-01).",
    invMstLabel: "Supplier MST / 12-digit CCCD *",
    invMstHint: "10-digit MST, 10-3 branch, or 12-digit CCCD HKD.",
    invDateLabel: "Invoice Date *",
    invAmountLabel: "Invoice Amount (VND)",
    invSamedayLabel: "Same-Day Total (VND)",
    invTypeLabel: "E-Invoice Type",
    invCheckBtn: "Check Invoice Risk",
    footerNote:
      "Zero client API keys (Pre-HTTP dos_sk_ guard) · Data: https://api.dos.ai/v1/law · DVCQG: https://dichvucong.gov.vn/",
  },
});

/**
 * Classifies a BFF seller decision into a UI visual tone (`tone-ok`, `tone-warn`, `tone-danger`).
 */
export function classifyUiRiskTone(decision) {
  if (decision === "REFUSE" || decision === "HOLD") {
    return "tone-danger";
  }
  if (decision === "VERIFY_CASHLESS_AND_GDT" || decision === "DRIFT_ALERT") {
    return "tone-warn";
  }
  return "tone-ok";
}

/**
 * Formats an integer VND amount cleanly for display.
 */
export function formatVnd(amount, lang = "vi") {
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    return "N/A";
  }
  const formatted = amount.toLocaleString(lang === "vi" ? "vi-VN" : "en-US");
  return `${formatted} ${lang === "vi" ? "VNĐ" : "VND"}`;
}

/**
 * Strictly parses a numeric text input field so formatted/malformed strings never
 * silently become `NaN` -> `null` or `Number("") === 0`.
 */
export function parseStrictNumericInput(raw, fieldLabel, { required = false, positive = false } = {}) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) {
    if (required) {
      throw new Error(`${fieldLabel} is required.`);
    }
    return undefined;
  }
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new Error(`${fieldLabel} must be a plain number without commas or letters (got "${trimmed}").`);
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || (positive ? num <= 0 : num < 0)) {
    throw new Error(`${fieldLabel} must be a valid ${positive ? "positive" : "non-negative"} number.`);
  }
  return num;
}

/**
 * Strictly validates external links rendered by the Mini App UI (HTTPS official hosts only).
 */
export function sanitizeUiExternalHref(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const allowed =
    host === "luat.app" ||
    host === "dichvucong.gov.vn" ||
    host === "vbpl.vn" ||
    host.endsWith(".vbpl.vn") ||
    host === "quochoi.vn" ||
    host.endsWith(".quochoi.vn") ||
    (host.endsWith(".gov.vn") && host.length > ".gov.vn".length);
  return allowed ? parsed.href : null;
}

function el(tag, { className = "", text = "", attrs = {} } = {}, children = []) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== "") {
    node.textContent = String(text);
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child) node.appendChild(child);
  }
  return node;
}

function createKvGrid(pairs) {
  const grid = el("dl", { className: "kv-list" });
  for (const [label, value] of pairs) {
    const item = el("div", { className: "kv-item" }, [
      el("dt", { className: "kv-label", text: label }),
      el("dd", { className: "kv-value", text: value }),
    ]);
    grid.appendChild(item);
  }
  return grid;
}

function createOfficialLink(href, label) {
  const safe = sanitizeUiExternalHref(href);
  if (!safe) return null;
  return el("a", {
    className: "official-link",
    text: label,
    attrs: {
      href: safe,
      target: "_blank",
      rel: "noopener noreferrer",
    },
  });
}

function initMiniAppUi() {
  const client = new ZaloComplianceClient({ baseUrl: "" });
  let currentLang = "vi";

  const langToggleBtn = document.getElementById("lang-toggle");
  const modeBadge = document.getElementById("bff-mode-badge");
  const disclaimerPrimary = document.getElementById("disclaimer-primary");
  const disclaimerSecondary = document.getElementById("disclaimer-secondary");
  const statusAnnouncer = document.getElementById("status-announcer");
  const errorAnnouncer = document.getElementById("error-announcer");

  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const panels = Array.from(document.querySelectorAll('[role="tabpanel"]'));

  const hsForm = document.getElementById("hs-form");
  const hsInspectBtn = document.getElementById("hs-inspect-btn");
  const hsCurrencySelect = document.getElementById("hs-currency");
  const hsFxGroup = document.getElementById("hs-fx-group");
  const hsFxInput = document.getElementById("hs-fx");
  const hsResult = document.getElementById("hs-result");

  const tthcForm = document.getElementById("tthc-form");
  const tthcResult = document.getElementById("tthc-result");

  const invoiceForm = document.getElementById("invoice-form");
  const invoiceResult = document.getElementById("invoice-result");

  function announceStatus(message) {
    statusAnnouncer.textContent = "";
    statusAnnouncer.textContent = message;
  }

  function showError(message) {
    errorAnnouncer.textContent = message;
    errorAnnouncer.hidden = false;
  }

  function clearError() {
    errorAnnouncer.textContent = "";
    errorAnnouncer.hidden = true;
  }

  function applyLanguage(lang) {
    currentLang = lang === "en" ? "en" : "vi";
    document.documentElement.lang = currentLang;
    const dict = TRANSLATIONS[currentLang];
    for (const node of document.querySelectorAll("[data-i18n]")) {
      const key = node.getAttribute("data-i18n");
      if (key && dict[key]) {
        node.textContent = dict[key];
      }
    }
    disclaimerPrimary.textContent = DISCLAIMERS[currentLang];
    disclaimerSecondary.textContent = DISCLAIMERS[currentLang === "vi" ? "en" : "vi"];
    langToggleBtn.textContent = currentLang === "vi" ? "EN" : "VI";
    langToggleBtn.setAttribute("aria-pressed", currentLang === "en" ? "true" : "false");
  }

  function activateTab(targetKey) {
    clearError();
    for (const tab of tabs) {
      const isSelected = tab.getAttribute("data-tab") === targetKey;
      tab.setAttribute("aria-selected", isSelected ? "true" : "false");
      tab.setAttribute("tabindex", isSelected ? "0" : "-1");
    }
    for (const panel of panels) {
      panel.hidden = panel.id !== `panel-${targetKey}`;
    }
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      activateTab(tab.getAttribute("data-tab"));
    });
    tab.addEventListener("keydown", (event) => {
      const idx = tabs.indexOf(tab);
      let nextIdx = -1;
      if (event.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
      else if (event.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") nextIdx = 0;
      else if (event.key === "End") nextIdx = tabs.length - 1;
      if (nextIdx >= 0) {
        event.preventDefault();
        const nextTab = tabs[nextIdx];
        activateTab(nextTab.getAttribute("data-tab"));
        nextTab.focus();
      }
    });
  }

  langToggleBtn.addEventListener("click", () => {
    applyLanguage(currentLang === "vi" ? "en" : "vi");
  });

  function syncCurrencyFxVisibility() {
    const isUsd = hsCurrencySelect.value === "USD";
    hsFxGroup.hidden = !isUsd;
    hsFxInput.required = isUsd;
  }
  hsCurrencySelect.addEventListener("change", syncCurrencyFxVisibility);
  syncCurrencyFxVisibility();

  // Preset quick-fill buttons
  for (const btn of document.querySelectorAll("[data-hs-preset]")) {
    btn.addEventListener("click", () => {
      document.getElementById("hs-code").value = btn.getAttribute("data-hs-preset") || "";
      document.getElementById("hs-regime").value = btn.getAttribute("data-hs-regime") || "MFN";
      document.getElementById("hs-cif").value = btn.getAttribute("data-hs-cif") || "";
      hsCurrencySelect.value = btn.getAttribute("data-hs-currency") || "VND";
      hsFxInput.value = btn.getAttribute("data-hs-fx") || "";
      syncCurrencyFxVisibility();
    });
  }

  for (const btn of document.querySelectorAll("[data-tthc-preset]")) {
    btn.addEventListener("click", () => {
      document.getElementById("tthc-code").value = btn.getAttribute("data-tthc-preset") || "";
    });
  }

  for (const btn of document.querySelectorAll("[data-inv-mst]")) {
    btn.addEventListener("click", () => {
      document.getElementById("inv-mst").value = btn.getAttribute("data-inv-mst") || "";
      document.getElementById("inv-amount").value = btn.getAttribute("data-inv-amount") || "";
      document.getElementById("inv-sameday").value = btn.getAttribute("data-inv-sameday") || "";
    });
  }

  function renderHsCalcResult(resp) {
    const d = resp.data || {};
    const coNote = d.co_form
      ? currentLang === "vi"
        ? `Yêu cầu C/O ưu đãi: ${d.co_form} (nếu không có C/O sẽ áp dụng thuế MFN)`
        : `Preferential C/O required: ${d.co_form} (MFN fallback applies without valid C/O)`
      : currentLang === "vi"
        ? "Biểu thuế cơ sở / không yêu cầu C/O ưu đãi"
        : "Base schedule / no preferential C/O required";

    const links = [
      createOfficialLink(d.source_url, currentLang === "vi" ? "Nguồn VBQPPL chính thức" : "Official Statutory Source"),
      createOfficialLink(d.luat_url, "Luat.app"),
    ].filter(Boolean);

    hsResult.replaceChildren(
      el("div", {
        className: "result-banner tone-ok",
        text: `${d.code_formatted || d.hs_code} · ${d.regime} (${d.import_duty_rate_text || `${d.import_duty_rate_pct ?? 0}%`}) — ${coNote}`,
      }),
      el("p", { text: currentLang === "vi" ? d.description_vi || "" : d.description_en || d.description_vi || "" }),
      createKvGrid([
        [currentLang === "vi" ? "Trị giá CIF (VNĐ)" : "CIF Value (VND)", formatVnd(d.cif_value_vnd, currentLang)],
        [currentLang === "vi" ? "Thuế nhập khẩu" : "Import Duty", `${formatVnd(d.import_duty_vnd, currentLang)} (${d.import_duty_rate_pct ?? 0}%)`],
        [currentLang === "vi" ? "Thuế TTĐB (SCT)" : "SCT", `${formatVnd(d.sct_vnd, currentLang)} (${d.sct_rate_pct ?? 0}%)`],
        [currentLang === "vi" ? "Thuế GTGT (VAT)" : "VAT", `${formatVnd(d.vat_vnd, currentLang)} (${d.vat_rate_pct ?? 0}%)`],
        [currentLang === "vi" ? "Tổng thuế phải nộp" : "Total Tax", formatVnd(d.total_tax_vnd, currentLang)],
        [currentLang === "vi" ? "Tổng giá vốn nhập khẩu" : "Estimated Landed Cost", formatVnd(d.landed_cost_vnd, currentLang)],
      ]),
      d.notes ? el("p", { className: "field-hint", text: d.notes }) : null,
      links.length > 0 ? el("div", { className: "result-links" }, links) : null
    );
    hsResult.hidden = false;
  }

  function renderHsDetailResult(resp) {
    const d = resp.data || {};
    const rates = Array.isArray(d.rates) ? d.rates : [];
    const table = el("table", { className: "data-table" }, [
      el("caption", {
        text: currentLang === "vi"
          ? `Biểu thuế cho ${d.code_formatted} (hiệu lực ${d.as_of})`
          : `Tariff schedules for ${d.code_formatted} (as of ${d.as_of})`,
      }),
      el("thead", {}, [
        el("tr", {}, [
          el("th", { text: currentLang === "vi" ? "Chế độ" : "Regime", attrs: { scope: "col" } }),
          el("th", { text: currentLang === "vi" ? "Thuế suất" : "Rate", attrs: { scope: "col" } }),
          el("th", { text: "C/O Form", attrs: { scope: "col" } }),
        ]),
      ]),
      el(
        "tbody",
        {},
        rates.map((r) =>
          el("tr", {}, [
            el("td", { text: r.regime }),
            el("td", { text: r.rate_text || `${r.rate_pct ?? "N/A"}%` }),
            el("td", { text: r.co_form || "—" }),
          ])
        )
      ),
    ]);

    const links = [
      createOfficialLink(d.source_url, currentLang === "vi" ? "Nguồn VBQPPL" : "Official Source"),
      createOfficialLink(d.luat_url, "Luat.app"),
    ].filter(Boolean);

    hsResult.replaceChildren(
      el("div", {
        className: "result-banner tone-ok",
        text: d.co_reminder
          ? d.co_reminder[currentLang]
          : `${d.code_formatted} — ${d.description_vi}`,
      }),
      table,
      links.length > 0 ? el("div", { className: "result-links" }, links) : null
    );
    hsResult.hidden = false;
  }

  function renderTthcResult(resp) {
    const d = resp.data || {};
    const hasDrift = Boolean(d.has_drift_alert);
    const tone = hasDrift ? classifyUiRiskTone("DRIFT_ALERT") : "tone-ok";
    const bannerText = hasDrift
      ? currentLang === "vi"
        ? `⚠️ CẢNH BÁO TRÔI CĂN CỨ PHÁP LÝ (${d.drift_alerts?.length || 1}) — ${d.procedure_code}`
        : `⚠️ LEGAL-BASIS DRIFT ALERT (${d.drift_alerts?.length || 1}) — ${d.procedure_code}`
      : currentLang === "vi"
        ? `✅ Không phát hiện trôi căn cứ pháp lý — ${d.procedure_code}`
        : `✅ No legal-basis drift detected — ${d.procedure_code}`;

    const driftList =
      Array.isArray(d.drift_alerts) && d.drift_alerts.length > 0
        ? el(
            "ul",
            {},
            d.drift_alerts.map((a) =>
              el("li", {
                text: `[${a.drift_severity}] ${a.doc_number}: ${a.drift_message}`,
              })
            )
          )
        : null;

    const links = [
      createOfficialLink(
        d.source_url,
        currentLang === "vi" ? "Mở thủ tục trên Cổng DVCQG" : "Open on Official DVCQG Portal"
      ),
      ...(Array.isArray(d.drift_alerts)
        ? d.drift_alerts
            .map((a) => createOfficialLink(a.luat_url, `Luat.app (${a.doc_number})`))
            .filter(Boolean)
        : []),
    ].filter(Boolean);

    tthcResult.replaceChildren(
      el("div", { className: `result-banner ${tone}`, text: bannerText }),
      el("h3", { text: d.name || d.procedure_code }),
      createKvGrid([
        [currentLang === "vi" ? "Cơ quan ban hành" : "Promulgating Agency", d.promulgating_agency_name || "N/A"],
        [currentLang === "vi" ? "Cơ quan thực hiện" : "Executing Agency", d.executing_agencies || "N/A"],
        [currentLang === "vi" ? "DVC trực tuyến toàn trình" : "Full Online Filing", d.is_full_process ? "Có / Yes" : "Không / No"],
        [currentLang === "vi" ? "Ngày đánh giá" : "Evaluated As Of", d.as_of_date || "N/A"],
      ]),
      driftList,
      links.length > 0 ? el("div", { className: "result-links" }, links) : null
    );
    tthcResult.hidden = false;
  }

  function renderInvoiceResult(resp) {
    const d = resp.data || {};
    const gate = resp.cashless_gate || {};
    const tone = classifyUiRiskTone(resp.decision);
    const bannerText = `${resp.decision} · ${currentLang === "vi" ? resp.reason_vi : resp.reason_en}`;

    const deepLinksObj = d.official_deep_links || {};
    const links = [
      createOfficialLink(deepLinksObj.gdt_taxpayer_lookup, "Tra cứu NNT (GDT)"),
      createOfficialLink(deepLinksObj.gdt_invoice_risk_lookup, "Tra cứu Hóa đơn (GDT)"),
      ...(Array.isArray(d.statutory_citations)
        ? d.statutory_citations
            .map((c) => createOfficialLink(c.luat_url, `Luat.app (${c.doc_number})`))
            .filter(Boolean)
        : []),
    ].filter(Boolean);

    const checklist =
      Array.isArray(d.explanatory_dossier_checklist) && d.explanatory_dossier_checklist.length > 0
        ? el(
            "ul",
            {},
            d.explanatory_dossier_checklist.map((item) =>
              el("li", {
                text: `[${item.required_level}] ${item.title_vi} — ${item.notes_vi}`,
              })
            )
          )
        : null;

    invoiceResult.replaceChildren(
      el("div", { className: `result-banner ${tone}`, text: bannerText }),
      createKvGrid([
        ["MST / CCCD", d.tax_code || "N/A"],
        [currentLang === "vi" ? "Kết luận thời điểm" : "Temporal Verdict", d.temporal_verdict || "N/A"],
        [currentLang === "vi" ? "Ngưỡng không tiền mặt" : "Cashless Threshold", formatVnd(gate.threshold_vnd, currentLang)],
        [currentLang === "vi" ? "Chứng từ chuyển khoản" : "Cashless Proof", gate.cashless_proof_required || "N/A"],
      ]),
      checklist,
      links.length > 0 ? el("div", { className: "result-links" }, links) : null
    );
    invoiceResult.hidden = false;
  }

  hsForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError();
    const submitBtn = document.getElementById("hs-calc-btn");
    submitBtn.disabled = true;
    try {
      const fd = new FormData(hsForm);
      const currency = String(fd.get("currency") || "VND");
      const cifValue = parseStrictNumericInput(fd.get("cif_value"), "CIF value", {
        required: true,
        positive: true,
      });
      const payload = {
        hs_code: String(fd.get("hs_code") || "").trim(),
        cif_value: cifValue,
        currency,
        regime: String(fd.get("regime") || "MFN"),
        as_of: String(fd.get("as_of") || "").trim() || undefined,
      };
      if (currency === "USD") {
        payload.exchange_rate_vnd = parseStrictNumericInput(
          fd.get("exchange_rate_vnd"),
          "Customs FX rate (VND/USD)",
          { required: true, positive: true }
        );
      }
      const resp = await client.calculateHsTariff(payload);
      renderHsCalcResult(resp);
      announceStatus(currentLang === "vi" ? "Đã tính thuế nhập khẩu HS/FTA." : "HS/FTA landed cost calculated.");
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    } finally {
      submitBtn.disabled = false;
    }
  });

  hsInspectBtn.addEventListener("click", async () => {
    clearError();
    hsInspectBtn.disabled = true;
    try {
      const code = document.getElementById("hs-code").value.trim();
      const asOf = document.getElementById("hs-as-of").value.trim();
      const resp = await client.getHsCode(code, { asOf });
      renderHsDetailResult(resp);
      announceStatus(currentLang === "vi" ? "Đã tải 21 biểu thuế HS/FTA." : "Loaded HS/FTA tariff schedules.");
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    } finally {
      hsInspectBtn.disabled = false;
    }
  });

  tthcForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError();
    const submitBtn = document.getElementById("tthc-check-btn");
    submitBtn.disabled = true;
    try {
      const code = document.getElementById("tthc-code").value.trim();
      const asOfDate = document.getElementById("tthc-as-of").value.trim();
      const resp = await client.getProcedure(code, { asOfDate });
      renderTthcResult(resp);
      announceStatus(currentLang === "vi" ? "Đã kiểm tra TTHC DVCQG." : "DVCQG procedure checked.");
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    } finally {
      submitBtn.disabled = false;
    }
  });

  invoiceForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError();
    const submitBtn = document.getElementById("inv-check-btn");
    submitBtn.disabled = true;
    try {
      const fd = new FormData(invoiceForm);
      const invoiceAmountVnd = parseStrictNumericInput(
        fd.get("invoice_amount_vnd"),
        "Invoice amount (VND)"
      );
      const sameDayTotalVnd = parseStrictNumericInput(
        fd.get("same_day_total_vnd"),
        "Same-day total (VND)"
      );
      const payload = {
        tax_code: String(fd.get("tax_code") || "").trim(),
        invoice_date: String(fd.get("invoice_date") || "").trim() || undefined,
        ...(invoiceAmountVnd !== undefined ? { invoice_amount_vnd: invoiceAmountVnd } : {}),
        ...(sameDayTotalVnd !== undefined ? { same_day_total_vnd: sameDayTotalVnd } : {}),
        invoice_type: String(fd.get("invoice_type") || "vat_einvoice"),
      };
      const resp = await client.checkInvoiceRisk(payload);
      renderInvoiceResult(resp);
      announceStatus(currentLang === "vi" ? "Đã kiểm tra rủi ro hóa đơn." : "Invoice risk check completed.");
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    } finally {
      submitBtn.disabled = false;
    }
  });

  // Initial setup
  applyLanguage("vi");
  client
    .health()
    .then((health) => {
      const defaultDate = health?.default_as_of_date || "";
      if (defaultDate) {
        document.getElementById("hs-as-of").value = defaultDate;
        document.getElementById("tthc-as-of").value = defaultDate;
        document.getElementById("inv-date").value = defaultDate;
      }
      modeBadge.textContent =
        health?.mode === "offline" ? "BFF · Offline Fixtures" : "BFF · Live DOS API";
    })
    .catch((err) => {
      modeBadge.textContent = "BFF · Disconnected";
      showError(err instanceof Error ? err.message : String(err));
    });
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initMiniAppUi, { once: true });
  } else {
    initMiniAppUi();
  }
}
