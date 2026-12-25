/**
 * Zero-dependency Microsoft Outlook & M365 Email Legal Compliance Taskpane UI.
 *
 * Strict Security & Compatibility Invariants:
 * - Zero HTML-string DOM sinks and zero dynamic code evaluation.
 *   100% pure `document.createElement` + `textContent` + `replaceChildren` DOM APIs.
 * - Safari <16.4-safe: zero regex lookbehind assertions.
 * - NEVER embeds, stores, prompts for, or sends `dos_sk_` API keys from browser code
 *   (enforced via pre-HTTP `assertNoClientDosApiKey` guard).
 * - Reads active Outlook email strictly via `Office.context.mailbox.item` (`ReadItem`)
 *   and falls back to deterministic offline sample emails outside Outlook.
 *
 * @license Apache-2.0
 */

export const DISCLAIMERS = Object.freeze({
  en: "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.",
  vi: "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.",
});

export const SAMPLE_EMAILS = Object.freeze({
  hold_superseded_vendor: {
    subject: "Đề nghị thanh toán HĐ nhập khẩu 12.000.000 VNĐ — MST 0309998888-001",
    sender: "billing@vendor-sample.example",
    body: [
      "Kính gửi Phòng Kế toán & Pháp chế,",
      "Căn cứ Nghị định 01/2021/NĐ-CP (vn/nd/2021/01-2021-nd-cp) và Văn bản hợp nhất 01/VBHN-BTC,",
      "Công ty chúng tôi (MST: 0309998888-001) đề nghị thanh toán hóa đơn lô hàng HS 8517.13.00 (EVFTA) trị giá 12.000.000 VNĐ.",
      "Hồ sơ đăng ký thay đổi doanh nghiệp đang theo mã thủ tục DVCQG 2.002043.",
    ].join("\n"),
    invoiceAmountVnd: "12000000",
  },
  warn_cashless_5m: {
    subject: "Hóa đơn GTGT dịch vụ CNTT 6.500.000 VNĐ — MST 0101234567",
    sender: "accounting@minhanh-tech.example",
    body: [
      "Chào Anh/Chị,",
      "Căn cứ Điều 10 Luật Doanh nghiệp 59/2020/QH14 và Luật Thuế GTGT 48/2024/QH15,",
      "Công ty TNHH Công nghệ Minh Anh (MST: 0101234567) gửi hóa đơn dịch vụ tháng này trị giá 6.500.000 VNĐ.",
      "Mã TTHC đăng ký hóa đơn điện tử tham chiếu: 1.004602.",
    ].join("\n"),
    invoiceAmountVnd: "6500000",
  },
  allow_compliant_contract: {
    subject: "Xác nhận hợp đồng cung cấp cà phê rang — MST 0101234567",
    sender: "contracts@minhanh-tech.example",
    body: [
      "Kính gửi Quý đối tác,",
      "Hợp đồng tuân thủ Luật 59/2020/QH14 (vn/luat/2020/59-2020-qh14) và Nghị định 168/2025/NĐ-CP (hiệu lực từ 01/07/2025).",
      "Nhà cung cấp MST: 0101234567, mã TTHC đăng ký thuế lần đầu 1.001193, mã HS 0901.21.10 (EVFTA), giá trị đơn hàng mẫu 3.200.000 VNĐ.",
    ].join("\n"),
    invoiceAmountVnd: "3200000",
  },
});

export const TRANSLATIONS = Object.freeze({
  vi: {
    skipToMain: "Chuyển tới nội dung chính",
    appTitle: "Luat.app · Outlook Compliance",
    appSubtitle: "ReadItem Taskpane · Enterprise BFF (Zero Client Keys)",
    connectingBff: "Đang kết nối BFF…",
    scanHeading: "Quét tuân thủ email Outlook",
    previewModeLabel: "Xem trước ngoài Outlook",
    outlookLiveLabel: "Outlook ReadItem đang hoạt động",
    scanDesc:
      "Đọc tiêu đề, người gửi và nội dung email hiện tại (quyền ReadItem) để rà soát trích dẫn văn bản (59/2020/QH14, 01/2021/NĐ-CP -> 168/2025/NĐ-CP, VBHN), mã TTHC DVCQG, thuế HS/FTA và rủi ro MST + hóa đơn 5.000.000 VNĐ theo Luật 48/2024/QH15.",
    sampleSelectLabel: "Email mẫu (chế độ xem trước ngoài Outlook)",
    loadSampleBtn: "Nạp mẫu",
    subjectLabel: "Tiêu đề email *",
    senderLabel: "Người gửi (chỉ đọc)",
    bodyLabel: "Nội dung email (văn bản thuần) *",
    bodyHint:
      "Chỉ gửi văn bản thuần đã làm sạch tới BFF nội bộ. Không bao giờ nhập hoặc gửi khóa dos_sk_.",
    asOfDateLabel: "Ngày hiệu lực (VN)",
    invoiceAmountLabel: "Giá trị hóa đơn (VNĐ, tùy chọn)",
    invoiceAmountHint: "Để trống để tự tách từ email",
    readOutlookBtn: "Đọc email Outlook",
    auditSubmitBtn: "Quét & Kiểm tra Tuân thủ",
    footerNote:
      "Kiến trúc BFF không khóa API phía trình duyệt (Pre-HTTP dos_sk_ guard) · Quyền ReadItem · Nguồn: https://api.dos.ai/v1/law · https://dichvucong.gov.vn/ · https://luat.app/",
  },
  en: {
    skipToMain: "Skip to main content",
    appTitle: "Luat.app · Outlook Compliance",
    appSubtitle: "ReadItem Taskpane · Enterprise BFF (Zero Client Keys)",
    connectingBff: "Connecting to BFF…",
    scanHeading: "Outlook Email Compliance Audit",
    previewModeLabel: "Offline Preview Mode",
    outlookLiveLabel: "Outlook ReadItem Active",
    scanDesc:
      "Reads active email subject, sender, and plain-text body (ReadItem only) to audit Vietnamese citations (59/2020/QH14, 01/2021/NĐ-CP -> 168/2025/NĐ-CP, VBHN), DVCQG TTHC codes, HS/FTA tariffs, and Supplier MST + Law 48/2024/QH15 5,000,000 VND cashless invoice risk.",
    sampleSelectLabel: "Sample Email (standalone browser preview)",
    loadSampleBtn: "Load Sample",
    subjectLabel: "Email Subject *",
    senderLabel: "Sender (read-only)",
    bodyLabel: "Email Body (plain text) *",
    bodyHint:
      "Posts only sanitized plain text to your enterprise BFF. Never paste or send dos_sk_ API keys.",
    asOfDateLabel: "Effective Date (VN)",
    invoiceAmountLabel: "Invoice Amount (VND, optional)",
    invoiceAmountHint: "Leave empty to auto-extract from email",
    readOutlookBtn: "Read Outlook Email",
    auditSubmitBtn: "Audit Email Compliance",
    footerNote:
      "Zero browser API keys (Pre-HTTP dos_sk_ guard) · ReadItem permission · Sources: https://api.dos.ai/v1/law · https://dichvucong.gov.vn/ · https://luat.app/",
  },
});

const DOS_KEY_RE = /dos_sk_/i;
const ASCII_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function containsDosKeyString(raw) {
  if (typeof raw !== "string" || !raw) return false;
  if (DOS_KEY_RE.test(raw)) return true;
  let current = raw;
  for (let i = 0; i < 3; i += 1) {
    if (current.indexOf("%") === -1) break;
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      if (DOS_KEY_RE.test(decoded)) return true;
      current = decoded;
    } catch {
      break;
    }
  }
  return false;
}

/**
 * Pre-HTTP browser guard: throws immediately if any payload field contains a `dos_sk_` key.
 */
export function assertNoClientDosApiKey(value, seen = new WeakSet()) {
  if (typeof value === "string") {
    if (containsDosKeyString(value)) {
      throw new Error(
        "Security block: dos_sk_ API keys are forbidden in browser code and email payloads. Configure DOS_API_KEY strictly on the BFF server."
      );
    }
    return;
  }
  if (!value || typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      assertNoClientDosApiKey(item, seen);
    }
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if (containsDosKeyString(k)) {
      throw new Error("Security block: dos_sk_ API keys are forbidden in browser requests.");
    }
    assertNoClientDosApiKey(v, seen);
  }
}

/**
 * Sanitizes email metadata and plain-text body before posting to the BFF.
 */
export function sanitizeEmailPayload({ subject = "", sender = "", body = "" } = {}) {
  const clean = {
    subject: String(subject || "").replace(ASCII_CONTROL_RE, "").slice(0, 1000).trim(),
    sender: String(sender || "").replace(ASCII_CONTROL_RE, "").slice(0, 500).trim(),
    body: String(body || "").replace(ASCII_CONTROL_RE, "").slice(0, 30000).trim(),
  };
  assertNoClientDosApiKey(clean);
  return clean;
}

/**
 * Maps compliance verdict (`HOLD` / `WARN` / `ALLOW`) to CSS tone class.
 */
export function classifyVerdictTone(decision) {
  if (decision === "HOLD" || decision === "REFUSE") return "tone-danger";
  if (decision === "WARN" || decision === "VERIFY_CASHLESS_AND_GDT") return "tone-warn";
  return "tone-ok";
}

/**
 * Strictly parses an optional plain numeric VND input string.
 */
export function parseOptionalVndInput(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return undefined;
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invoice amount must be plain digits without commas or letters (got "${trimmed}").`);
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new Error("Invoice amount must be a valid non-negative integer.");
  }
  return num;
}

/**
 * Strictly allowlists external HTTPS links rendered in the taskpane.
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
    host === "anle.toaan.gov.vn" ||
    host === "vbpl.vn" ||
    host.endsWith(".vbpl.vn") ||
    host === "quochoi.vn" ||
    host.endsWith(".quochoi.vn") ||
    (host.endsWith(".gov.vn") && host.length > ".gov.vn".length);
  return allowed ? parsed.href : null;
}

/**
 * Reads active Outlook message metadata + plain-text body via `Office.context.mailbox.item`.
 * Returns `null` when running outside Microsoft Outlook.
 */
export function readActiveOutlookItem(officeGlobal = globalThis.Office) {
  const item = officeGlobal?.context?.mailbox?.item;
  if (!item) {
    return Promise.resolve(null);
  }

  const subject = typeof item.subject === "string" ? item.subject : "";
  const fromEmail =
    item.from && typeof item.from.emailAddress === "string" ? item.from.emailAddress : "";
  const fromName =
    item.from && typeof item.from.displayName === "string" ? item.from.displayName : "";
  const sender = fromName && fromEmail ? `${fromName} <${fromEmail}>` : fromEmail || fromName;

  const coercionText = officeGlobal?.CoercionType?.Text || "text";
  if (!item.body || typeof item.body.getAsync !== "function") {
    return Promise.resolve(sanitizeEmailPayload({ subject, sender, body: "" }));
  }

  return new Promise((resolve, reject) => {
    item.body.getAsync(coercionText, (asyncResult) => {
      const succeeded =
        asyncResult &&
        (asyncResult.status === "succeeded" ||
          asyncResult.status === officeGlobal?.AsyncResultStatus?.Succeeded);
      if (!succeeded) {
        reject(new Error(asyncResult?.error?.message || "Failed to read Outlook message body."));
        return;
      }
      try {
        resolve(sanitizeEmailPayload({ subject, sender, body: asyncResult.value || "" }));
      } catch (err) {
        reject(err);
      }
    });
  });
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

function createBadge(decision) {
  return el("span", {
    className: `badge ${classifyVerdictTone(decision)}`,
    text: decision,
  });
}

function formatVnd(amount, lang = "vi") {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return "N/A";
  const formatted = amount.toLocaleString(lang === "vi" ? "vi-VN" : "en-US");
  return `${formatted} ${lang === "vi" ? "VNĐ" : "VND"}`;
}

function waitForOfficeReady(timeoutMs = 1500) {
  return new Promise((resolve) => {
    const office = globalThis.Office;
    if (!office || typeof office.onReady !== "function") {
      resolve(false);
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(Boolean(office?.context?.mailbox?.item));
      }
    }, timeoutMs);
    try {
      office.onReady(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(Boolean(office?.context?.mailbox?.item));
        }
      });
    } catch {
      clearTimeout(timer);
      resolve(false);
    }
  });
}

function initTaskpaneUi() {
  let currentLang = "vi";
  let inOutlookHost = false;

  const langToggleBtn = document.getElementById("lang-toggle");
  const modeBadge = document.getElementById("host-mode-badge");
  const contextPill = document.getElementById("outlook-context-pill");
  const sampleBox = document.getElementById("sample-switcher-box");
  const sampleSelect = document.getElementById("sample-select");
  const loadSampleBtn = document.getElementById("load-sample-btn");
  const readOutlookBtn = document.getElementById("read-outlook-btn");
  const auditForm = document.getElementById("audit-form");
  const auditSubmitBtn = document.getElementById("audit-submit-btn");
  const subjectInput = document.getElementById("email-subject");
  const senderInput = document.getElementById("email-sender");
  const bodyInput = document.getElementById("email-body");
  const asOfInput = document.getElementById("audit-as-of");
  const invoiceAmountInput = document.getElementById("invoice-amount");
  const auditResult = document.getElementById("audit-result");
  const statusAnnouncer = document.getElementById("status-announcer");
  const errorAnnouncer = document.getElementById("error-announcer");
  const disclaimerPrimary = document.getElementById("disclaimer-primary");
  const disclaimerSecondary = document.getElementById("disclaimer-secondary");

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
    contextPill.textContent = inOutlookHost ? dict.outlookLiveLabel : dict.previewModeLabel;
    disclaimerPrimary.textContent = DISCLAIMERS[currentLang];
    disclaimerPrimary.lang = currentLang;
    disclaimerSecondary.textContent = DISCLAIMERS[currentLang === "vi" ? "en" : "vi"];
    disclaimerSecondary.lang = currentLang === "vi" ? "en" : "vi";
    langToggleBtn.textContent = currentLang === "vi" ? "EN" : "VI";
    langToggleBtn.setAttribute("aria-pressed", currentLang === "en" ? "true" : "false");
  }

  function loadSelectedSample() {
    clearError();
    const key = sampleSelect.value;
    const sample = SAMPLE_EMAILS[key] || SAMPLE_EMAILS.hold_superseded_vendor;
    subjectInput.value = sample.subject;
    senderInput.value = sample.sender;
    bodyInput.value = sample.body;
    invoiceAmountInput.value = sample.invoiceAmountVnd || "";
    announceStatus(
      currentLang === "vi" ? "Đã nạp email mẫu để kiểm tra ngoại tuyến." : "Sample email loaded for preview."
    );
  }

  async function populateFromOutlook() {
    clearError();
    try {
      const active = await readActiveOutlookItem();
      if (!active) {
        showError(
          currentLang === "vi"
            ? "Không phát hiện email Outlook đang mở. Hãy dùng bộ chọn Email mẫu bên trên để kiểm tra."
            : "No active Outlook message detected. Use the Sample Email switcher above to preview."
        );
        return;
      }
      subjectInput.value = active.subject;
      senderInput.value = active.sender;
      bodyInput.value = active.body;
      announceStatus(
        currentLang === "vi" ? "Đã đọc email Outlook (ReadItem)." : "Active Outlook email loaded (ReadItem)."
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  }

  function renderSection(title, items) {
    if (!items || items.length === 0) return null;
    return el("section", { className: "result-section" }, [
      el("h3", { className: "result-section-title", text: title }),
      el("ul", { className: "finding-list" }, items),
    ]);
  }

  function renderAuditReport(report) {
    const tone = classifyVerdictTone(report.overall_verdict);
    const verdictHeading =
      currentLang === "vi"
        ? `Kết luận tổng thể: ${report.overall_verdict} (Ngày đối chiếu: ${report.as_of_date})`
        : `Overall Verdict: ${report.overall_verdict} (As of: ${report.as_of_date})`;

    const citationNodes = (report.citation_results || []).map((c) => {
      const detailParts = [`${c.citedDocNumber} — ${c.label}`];
      if (c.replaced_by) detailParts.push(`-> ${c.replaced_by}`);
      if (c.vbhn_warning) detailParts.push(c.vbhn_warning);
      if (Array.isArray(c.warnings) && c.warnings.length > 0 && !c.vbhn_warning) {
        detailParts.push(c.warnings[0]);
      }
      const link = createOfficialLink(c.luat_url, "Luat.app");
      return el("li", { className: "finding-item" }, [
        createBadge(c.decision),
        el("span", { text: detailParts.join(" · ") }),
        link ? el("div", { className: "result-links" }, [link]) : null,
      ]);
    });

    const uriNodes = (report.uri_results || []).map((u) => {
      const detail = `${u.uri} — ${u.effectiveness_status}${u.replaced_by ? ` (${u.replaced_by})` : ""}${u.vbhn_warning ? ` · ${u.vbhn_warning}` : ""}`;
      const link = createOfficialLink(u.luat_url, "Luat.app");
      return el("li", { className: "finding-item" }, [
        createBadge(u.decision),
        el("span", { text: detail }),
        link ? el("div", { className: "result-links" }, [link]) : null,
      ]);
    });

    const procNodes = (report.procedure_results || []).map((p) => {
      const driftSummary =
        Array.isArray(p.drift_alerts) && p.drift_alerts.length > 0
          ? p.drift_alerts.map((a) => `${a.doc_number}: ${a.drift_message}`).join("; ")
          : currentLang === "vi"
            ? "Không phát hiện trôi căn cứ pháp lý"
            : "No legal-basis drift detected";
      const link = createOfficialLink(
        p.source_url,
        currentLang === "vi" ? "Mở Cổng DVCQG" : "Open DVCQG Portal"
      );
      return el("li", { className: "finding-item" }, [
        createBadge(p.decision),
        el("span", { text: `TTHC ${p.procedure_code} (${p.name || "N/A"}) — ${driftSummary}` }),
        link ? el("div", { className: "result-links" }, [link]) : null,
      ]);
    });

    const hsNodes = (report.hs_results || []).map((h) => {
      const ftaNote = h.co_reminder ? h.co_reminder[currentLang] : `MFN: ${h.mfn_rate_pct ?? "N/A"}%`;
      const links = [
        createOfficialLink(h.luat_url, "Luat.app"),
        createOfficialLink(h.source_url, currentLang === "vi" ? "Nguồn VBQPPL" : "Statutory Source"),
      ].filter(Boolean);
      return el("li", { className: "finding-item" }, [
        createBadge(h.decision),
        el("span", {
          text: `HS ${h.code_formatted || h.code} (${currentLang === "vi" ? h.description_vi : h.description_en || h.description_vi}) — ${ftaNote}`,
        }),
        links.length > 0 ? el("div", { className: "result-links" }, links) : null,
      ]);
    });

    const supplierNodes = (report.supplier_results || []).map((s) => {
      const links = [
        createOfficialLink(s.official_deep_links?.gdt_taxpayer_lookup, "GDT MST"),
        createOfficialLink(s.official_deep_links?.gdt_invoice_risk_lookup, "GDT E-Invoice"),
      ].filter(Boolean);
      return el("li", { className: "finding-item" }, [
        createBadge(s.decision),
        el("span", {
          text: `MST ${s.tax_code}${s.official_name ? ` (${s.official_name})` : ""} — ${currentLang === "vi" ? s.reason_vi : s.reason_en}`,
        }),
        links.length > 0 ? el("div", { className: "result-links" }, links) : null,
      ]);
    });

    const invoiceNodes = (report.invoice_results || []).map((inv) => {
      const gate = inv.cashless_gate || {};
      const detail = [
        `MST ${inv.tax_code}`,
        currentLang === "vi" ? inv.reason_vi : inv.reason_en,
        `${currentLang === "vi" ? "Ngưỡng không tiền mặt" : "Cashless Threshold"}: ${formatVnd(gate.threshold_vnd, currentLang)} (${gate.cashless_proof_required || "N/A"})`,
      ].join(" · ");
      return el("li", { className: "finding-item" }, [
        createBadge(inv.decision),
        el("span", { text: detail }),
      ]);
    });

    const sections = [
      renderSection(
        currentLang === "vi" ? "1. Trích dẫn văn bản & Cảnh báo VBHN" : "1. Statutory Citations & VBHN Warnings",
        citationNodes
      ),
      renderSection(
        currentLang === "vi" ? "2. Canonical ELI/AKN URIs" : "2. Canonical ELI/AKN URIs",
        uriNodes
      ),
      renderSection(
        currentLang === "vi" ? "3. Thủ tục hành chính DVCQG (TTHC)" : "3. DVCQG Administrative Procedures (TTHC)",
        procNodes
      ),
      renderSection(
        currentLang === "vi" ? "4. Mã HS & Biểu thuế FTA" : "4. HS Codes & FTA Tariffs",
        hsNodes
      ),
      renderSection(
        currentLang === "vi" ? "5. Rủi ro MST Nhà cung cấp" : "5. Supplier MST Risk Screening",
        supplierNodes
      ),
      renderSection(
        currentLang === "vi" ? "6. Hóa đơn điện tử & Ngưỡng 5.000.000 VNĐ (Luật 48/2024/QH15)" : "6. E-Invoice & 5,000,000 VND Cashless Gate (Law 48/2024/QH15)",
        invoiceNodes
      ),
    ].filter(Boolean);

    const emptyNotice =
      sections.length === 0
        ? el("p", {
            className: "field-hint",
            text:
              currentLang === "vi"
                ? "Không phát hiện số hiệu văn bản, Canonical URI, mã TTHC, mã HS hoặc MST nào trong email này."
                : "No Vietnamese statutes, Canonical URIs, DVCQG TTHC codes, HS codes, or supplier MSTs were detected in this email.",
          })
        : null;

    auditResult.replaceChildren(
      el("div", { className: `verdict-banner ${tone}`, text: verdictHeading }),
      ...sections,
      emptyNotice
    );
    auditResult.hidden = false;
  }

  langToggleBtn.addEventListener("click", () => {
    applyLanguage(currentLang === "vi" ? "en" : "vi");
  });

  loadSampleBtn.addEventListener("click", loadSelectedSample);
  readOutlookBtn.addEventListener("click", populateFromOutlook);

  auditForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError();
    subjectInput.removeAttribute("aria-invalid");
    bodyInput.removeAttribute("aria-invalid");
    invoiceAmountInput.removeAttribute("aria-invalid");

    auditSubmitBtn.disabled = true;
    try {
      const sanitized = sanitizeEmailPayload({
        subject: subjectInput.value,
        sender: senderInput.value,
        body: bodyInput.value,
      });

      if (!sanitized.subject && !sanitized.body) {
        subjectInput.setAttribute("aria-invalid", "true");
        bodyInput.setAttribute("aria-invalid", "true");
        subjectInput.focus();
        throw new Error(
          currentLang === "vi"
            ? "Vui lòng nhập tiêu đề hoặc nội dung email trước khi quét."
            : "Please provide an email subject or body before auditing."
        );
      }

      let invoiceAmountVnd;
      try {
        invoiceAmountVnd = parseOptionalVndInput(invoiceAmountInput.value);
      } catch (numErr) {
        invoiceAmountInput.setAttribute("aria-invalid", "true");
        invoiceAmountInput.focus();
        throw numErr;
      }

      const payload = {
        ...sanitized,
        as_of_date: asOfInput.value.trim() || undefined,
        ...(invoiceAmountVnd !== undefined ? { invoice_amount_vnd: invoiceAmountVnd } : {}),
        lang: currentLang,
      };
      assertNoClientDosApiKey(payload);

      const response = await fetch("/api/outlook/audit-email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
      });

      const data = await response.json();
      if (!response.ok || !data?.ok) {
        throw new Error(data?.message || `BFF returned HTTP ${response.status}`);
      }

      renderAuditReport(data);
      announceStatus(
        currentLang === "vi"
          ? `Đã hoàn tất kiểm tra email — Kết luận: ${data.overall_verdict}.`
          : `Email compliance audit completed — Verdict: ${data.overall_verdict}.`
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    } finally {
      auditSubmitBtn.disabled = false;
    }
  });

  // Boot sequence
  applyLanguage("vi");

  fetch("/api/healthz", { headers: { Accept: "application/json" } })
    .then((r) => r.json())
    .then((health) => {
      if (health?.default_as_of_date) {
        asOfInput.value = health.default_as_of_date;
      }
      modeBadge.textContent =
        health?.mode === "offline" ? "BFF · Offline Fixtures" : "BFF · Live DOS API";
    })
    .catch((err) => {
      modeBadge.textContent = "BFF · Disconnected";
      showError(err instanceof Error ? err.message : String(err));
    });

  waitForOfficeReady().then((hasOutlookItem) => {
    inOutlookHost = hasOutlookItem;
    applyLanguage(currentLang);
    if (inOutlookHost) {
      sampleBox.hidden = true;
      populateFromOutlook();
    } else {
      sampleBox.hidden = false;
      loadSelectedSample();
    }
  });
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initTaskpaneUi, { once: true });
  } else {
    initTaskpaneUi();
  }
}
