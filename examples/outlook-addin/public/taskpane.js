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
    invoiceDate: "2026-02-01",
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
    invoiceDateLabel: "Ngày lập hóa đơn (tùy chọn)",
    invoiceAmountLabel: "Giá trị hóa đơn (VNĐ, tùy chọn)",
    invoiceAmountHint: "Để trống để tự tách từ email",
    readOutlookBtn: "Đọc email Outlook",
    auditSubmitBtn: "Quét & Kiểm tra Tuân thủ",
    sessionHeading: "Xác thực phiên BFF nội bộ",
    sessionDesc:
      "Máy chủ BFF yêu cầu mã phiên ngắn hạn để cấp cookie phiên HttpOnly. Không bao giờ nhập khóa API dos_sk_ tại đây.",
    sessionTokenLabel: "Mã phiên BFF (không phải dos_sk_) *",
    sessionSubmitBtn: "Kích hoạt phiên HttpOnly",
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
    invoiceDateLabel: "Invoice Date (optional)",
    invoiceAmountLabel: "Invoice Amount (VND, optional)",
    invoiceAmountHint: "Leave empty to auto-extract from email",
    readOutlookBtn: "Read Outlook Email",
    auditSubmitBtn: "Audit Email Compliance",
    sessionHeading: "Enterprise BFF Session Sign-In",
    sessionDesc:
      "Your BFF requires a short-lived session token to issue an HttpOnly session cookie. Never enter a dos_sk_ API key here.",
    sessionTokenLabel: "BFF Session Token (not dos_sk_) *",
    sessionSubmitBtn: "Start HttpOnly Session",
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
    const decoded = current.replace(/%[0-9A-Fa-f]{2}/g, (hex) =>
      String.fromCharCode(parseInt(hex.slice(1), 16))
    );
    if (decoded === current) break;
    if (DOS_KEY_RE.test(decoded)) return true;
    current = decoded;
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
 * Records `client_truncated: true` if any input field exceeded its limit before slicing.
 */
export function sanitizeEmailPayload({ subject = "", sender = "", body = "" } = {}) {
  const cleanStr = (v) =>
    String(v || "")
      .replace(ASCII_CONTROL_RE, "")
      .replace(/[\u00A0\u2000-\u200A\u202F]/g, " ");
  const cleanedSubject = cleanStr(subject);
  const cleanedSender = cleanStr(sender);
  const cleanedBody = cleanStr(body);
  const clientTruncated =
    cleanedSubject.length > 1000 || cleanedSender.length > 500 || cleanedBody.length > 30000;

  const clean = {
    subject: cleanedSubject.slice(0, 1000).trim(),
    sender: cleanedSender.slice(0, 500).trim(),
    body: cleanedBody.slice(0, 30000).trim(),
    ...(clientTruncated ? { client_truncated: true } : {}),
  };
  assertNoClientDosApiKey(clean);
  return clean;
}

/**
 * Builds the BFF POST payload from sanitized email fields and preserves `client_truncated`
 * when the original Outlook item exceeded the 30,000-character body limit before loading into the form.
 */
export function buildAuditRequestPayload(
  { subject = "", sender = "", body = "" } = {},
  {
    asOfDate = "",
    invoiceDate = "",
    invoiceAmountVnd = undefined,
    lang = "vi",
    previouslyTruncated = false,
  } = {}
) {
  const sanitized = sanitizeEmailPayload({ subject, sender, body });
  const trimmedInvoiceDate = String(invoiceDate || "").trim();
  const payload = {
    ...sanitized,
    ...(previouslyTruncated || sanitized.client_truncated ? { client_truncated: true } : {}),
    as_of_date: String(asOfDate || "").trim() || undefined,
    ...(trimmedInvoiceDate ? { invoice_date: trimmedInvoiceDate } : {}),
    ...(invoiceAmountVnd !== undefined ? { invoice_amount_vnd: invoiceAmountVnd } : {}),
    lang: lang === "en" ? "en" : "vi",
  };
  assertNoClientDosApiKey(payload);
  return payload;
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

/**
 * Registers an Outlook `ItemChanged` listener for pinned taskpanes (`SupportsPinning`).
 * Returns `true` if registered, `false` outside Outlook.
 */
export function registerItemChangedHandler(onItemChanged, officeGlobal = globalThis.Office) {
  const mailbox = officeGlobal?.context?.mailbox;
  const eventType = officeGlobal?.EventType?.ItemChanged;
  if (!mailbox || typeof mailbox.addHandlerAsync !== "function" || !eventType) {
    return false;
  }
  mailbox.addHandlerAsync(eventType, () => {
    onItemChanged();
  });
  return true;
}

function el(tag, { className = "", text = "", attrs = {} } = {}, children = [], doc = globalThis.document) {
  const node = doc.createElement(tag);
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

function createOfficialLink(href, label, doc = globalThis.document) {
  const safe = sanitizeUiExternalHref(href);
  if (!safe) return null;
  return el(
    "a",
    {
      className: "official-link",
      text: label,
      attrs: {
        href: safe,
        target: "_blank",
        rel: "noopener noreferrer",
      },
    },
    [],
    doc
  );
}

function createBadge(decision, doc = globalThis.document) {
  return el(
    "span",
    {
      className: `badge ${classifyVerdictTone(decision)}`,
      text: decision,
    },
    [],
    doc
  );
}

function formatVnd(amount, lang = "vi") {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return "N/A";
  const formatted = amount.toLocaleString(lang === "vi" ? "vi-VN" : "en-US");
  return `${formatted} ${lang === "vi" ? "VNĐ" : "VND"}`;
}

/**
 * Pure DOM renderer for an audit report — guarantees zero `null` children passed to `replaceChildren`.
 */
export function renderAuditReportInto(container, report, currentLang = "vi", doc = globalThis.document) {
  const tone = classifyVerdictTone(report.overall_verdict);
  const modeTag = report.mode === "offline" ? " [Offline Fixtures]" : report.mode === "live" ? " [Live API]" : "";
  const verdictHeading =
    currentLang === "vi"
      ? `Kết luận tổng thể: ${report.overall_verdict}${modeTag} (Ngày đối chiếu: ${report.as_of_date})`
      : `Overall Verdict: ${report.overall_verdict}${modeTag} (As of: ${report.as_of_date})`;

  function renderSection(title, items) {
    if (!items || items.length === 0) return null;
    return el(
      "section",
      { className: "result-section" },
      [
        el("h3", { className: "result-section-title", text: title }, [], doc),
        el("ul", { className: "finding-list" }, items, doc),
      ],
      doc
    );
  }

  const citationNodes = (report.citation_results || []).map((c) => {
    const detailParts = [`${c.citedDocNumber} — ${c.label}`];
    if (c.replaced_by) detailParts.push(`-> ${c.replaced_by}`);
    if (c.vbhn_warning) detailParts.push(c.vbhn_warning);
    if (Array.isArray(c.warnings) && c.warnings.length > 0 && !c.vbhn_warning) {
      detailParts.push(c.warnings[0]);
    }
    const link = createOfficialLink(c.luat_url, "Luat.app", doc);
    return el(
      "li",
      { className: "finding-item" },
      [
        createBadge(c.decision, doc),
        el("span", { text: detailParts.join(" · ") }, [], doc),
        link ? el("div", { className: "result-links" }, [link], doc) : null,
      ],
      doc
    );
  });

  const uriNodes = (report.uri_results || []).map((u) => {
    const detail = `${u.uri} — ${u.effectiveness_status}${u.replaced_by ? ` (${u.replaced_by})` : ""}${u.vbhn_warning ? ` · ${u.vbhn_warning}` : ""}`;
    const link = createOfficialLink(u.luat_url, "Luat.app", doc);
    return el(
      "li",
      { className: "finding-item" },
      [
        createBadge(u.decision, doc),
        el("span", { text: detail }, [], doc),
        link ? el("div", { className: "result-links" }, [link], doc) : null,
      ],
      doc
    );
  });

  const procNodes = (report.procedure_results || []).map((p) => {
    let driftSummary;
    if (p.ok === false) {
      driftSummary =
        p.message ||
        (currentLang === "vi"
          ? "Không thể tra cứu thủ tục DVCQG — cần kiểm tra thủ công"
          : "Unable to look up DVCQG procedure — verify manually");
    } else if (Array.isArray(p.drift_alerts) && p.drift_alerts.length > 0) {
      driftSummary = p.drift_alerts.map((a) => `${a.doc_number}: ${a.drift_message}`).join("; ");
    } else if (p.has_drift_alert) {
      driftSummary =
        currentLang === "vi"
          ? "Phát hiện cảnh báo trôi căn cứ pháp lý (cần đối chiếu chi tiết trên DVCQG)"
          : "Legal-basis drift flagged (verify details directly on DVCQG)";
    } else if (p.unlinked_basis_count > 0) {
      driftSummary =
        currentLang === "vi"
          ? `Có ${p.unlinked_basis_count} căn cứ pháp lý chưa liên kết — cần rà soát trực tiếp trên DVCQG`
          : `${p.unlinked_basis_count} unlinked legal basis item(s) — verify directly on DVCQG`;
    } else {
      driftSummary =
        currentLang === "vi"
          ? "Không phát hiện trôi căn cứ pháp lý"
          : "No legal-basis drift detected";
    }
    const link = createOfficialLink(
      p.source_url,
      currentLang === "vi" ? "Mở Cổng DVCQG" : "Open DVCQG Portal",
      doc
    );
    const label = p.name ? `TTHC ${p.procedure_code} (${p.name})` : `TTHC ${p.procedure_code}`;
    return el(
      "li",
      { className: "finding-item" },
      [
        createBadge(p.decision, doc),
        el("span", { text: `${label} — ${driftSummary}` }, [], doc),
        link ? el("div", { className: "result-links" }, [link], doc) : null,
      ],
      doc
    );
  });

  const hsNodes = (report.hs_results || []).map((h) => {
    const links = [
      createOfficialLink(h.luat_url, "Luat.app", doc),
      createOfficialLink(h.source_url, currentLang === "vi" ? "Nguồn VBQPPL" : "Statutory Source", doc),
    ].filter(Boolean);
    let summaryText;
    if (h.ok === false) {
      summaryText = `HS ${h.code_formatted || h.code} — ${
        h.message || (currentLang === "vi" ? "Không tra cứu được biểu thuế HS" : "HS tariff lookup failed")
      }`;
    } else {
      const desc = currentLang === "vi" ? h.description_vi : h.description_en || h.description_vi;
      const reminders = Array.isArray(h.co_reminders) && h.co_reminders.length > 0
        ? h.co_reminders.map((r) => r[currentLang]).filter(Boolean).join(" | ")
        : h.co_reminder
          ? h.co_reminder[currentLang]
          : `MFN: ${h.mfn_rate_pct ?? "N/A"}%`;
      summaryText = `HS ${h.code_formatted || h.code}${desc ? ` (${desc})` : ""} — ${reminders}`;
    }
    return el(
      "li",
      { className: "finding-item" },
      [
        createBadge(h.decision, doc),
        el("span", { text: summaryText }, [], doc),
        links.length > 0 ? el("div", { className: "result-links" }, links, doc) : null,
      ],
      doc
    );
  });

  const supplierNodes = (report.supplier_results || []).map((s) => {
    const links = [
      createOfficialLink(s.official_deep_links?.gdt_taxpayer_lookup, "GDT MST", doc),
      createOfficialLink(s.official_deep_links?.gdt_invoice_risk_lookup, "GDT E-Invoice", doc),
    ].filter(Boolean);
    return el(
      "li",
      { className: "finding-item" },
      [
        createBadge(s.decision, doc),
        el(
          "span",
          {
            text: `MST ${s.tax_code}${s.official_name ? ` (${s.official_name})` : ""} — ${currentLang === "vi" ? s.reason_vi : s.reason_en}`,
          },
          [],
          doc
        ),
        links.length > 0 ? el("div", { className: "result-links" }, links, doc) : null,
      ],
      doc
    );
  });

  const invoiceNodes = (report.invoice_results || []).map((inv) => {
    const gate = inv.cashless_gate || {};
    const mstLabel = inv.tax_code ? `MST ${inv.tax_code}` : currentLang === "vi" ? "Thiếu MST" : "Missing MST";
    const invDateText = inv.invoice_date || report.invoice_date || "N/A";
    const detail = [
      mstLabel,
      `${currentLang === "vi" ? "Ngày HĐ" : "Invoice Date"}: ${invDateText}`,
      currentLang === "vi" ? inv.reason_vi : inv.reason_en,
      `${currentLang === "vi" ? "Ngưỡng không tiền mặt" : "Cashless Threshold"}: ${formatVnd(gate.threshold_vnd, currentLang)} (${gate.cashless_proof_required || "N/A"})`,
    ].join(" · ");
    return el(
      "li",
      { className: "finding-item" },
      [createBadge(inv.decision, doc), el("span", { text: detail }, [], doc)],
      doc
    );
  });

  const errorNodes = (report.errors || []).map((e) =>
    el(
      "li",
      { className: "finding-item" },
      [
        createBadge(e.decision || "HOLD", doc),
        el("span", { text: `[${e.scope}] ${e.target}: ${e.message}` }, [], doc),
      ],
      doc
    )
  );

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
      currentLang === "vi"
        ? "6. Hóa đơn điện tử & Ngưỡng 5.000.000 VNĐ (Luật 48/2024/QH15)"
        : "6. E-Invoice & 5,000,000 VND Cashless Gate (Law 48/2024/QH15)",
      invoiceNodes
    ),
    renderSection(
      currentLang === "vi" ? "Lỗi kiểm tra upstream" : "Upstream Audit Errors",
      errorNodes
    ),
  ].filter(Boolean);

  const truncationBanner =
    report.truncation_warning && report.truncation_warning[currentLang]
      ? el("div", { className: "verdict-banner tone-warn", text: report.truncation_warning[currentLang] }, [], doc)
      : null;

  const fxBanner =
    report.foreign_currency_warning && report.foreign_currency_warning[currentLang]
      ? el("div", { className: "verdict-banner tone-warn", text: report.foreign_currency_warning[currentLang] }, [], doc)
      : null;

  const unclassifiedAmountBanner =
    report.unclassified_amount_warning && report.unclassified_amount_warning[currentLang]
      ? el(
          "div",
          { className: "verdict-banner tone-warn", text: report.unclassified_amount_warning[currentLang] },
          [],
          doc
        )
      : null;

  const unparsedTaxCodeBanner =
    report.unparsed_tax_code_warning && report.unparsed_tax_code_warning[currentLang]
      ? el(
          "div",
          { className: "verdict-banner tone-warn", text: report.unparsed_tax_code_warning[currentLang] },
          [],
          doc
        )
      : null;

  const invoiceDateBanner =
    report.invoice_date_warning && report.invoice_date_warning[currentLang]
      ? el(
          "div",
          { className: "verdict-banner tone-warn", text: report.invoice_date_warning[currentLang] },
          [],
          doc
        )
      : null;

  const multiInvoiceBanner =
    report.multi_invoice_warning && report.multi_invoice_warning[currentLang]
      ? el(
          "div",
          { className: "verdict-banner tone-warn", text: report.multi_invoice_warning[currentLang] },
          [],
          doc
        )
      : null;

  const emptyNotice =
    sections.length === 0
      ? el(
          "p",
          {
            className: "field-hint",
            text:
              currentLang === "vi"
                ? "Không phát hiện số hiệu văn bản, Canonical URI, mã TTHC, mã HS hoặc MST nào trong email này."
                : "No Vietnamese statutes, Canonical URIs, DVCQG TTHC codes, HS codes, or supplier MSTs were detected in this email.",
          },
          [],
          doc
        )
      : null;

  const children = [
    el("div", { className: `verdict-banner ${tone}`, text: verdictHeading }, [], doc),
    ...(truncationBanner ? [truncationBanner] : []),
    ...(fxBanner ? [fxBanner] : []),
    ...(unclassifiedAmountBanner ? [unclassifiedAmountBanner] : []),
    ...(unparsedTaxCodeBanner ? [unparsedTaxCodeBanner] : []),
    ...(invoiceDateBanner ? [invoiceDateBanner] : []),
    ...(multiInvoiceBanner ? [multiInvoiceBanner] : []),
    ...sections,
    ...(emptyNotice ? [emptyNotice] : []),
  ];

  container.replaceChildren(...children);
  container.hidden = false;
  return children;
}

/**
 * Formats a Date as an ISO calendar date (`YYYY-MM-DD`) in Vietnam timezone (`Asia/Ho_Chi_Minh`).
 * Pure browser-side Intl helper (never imports server-side `src/security.mjs`).
 */
export function formatVietnamTodayIso(date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback to UTC+7 offset if Intl timezone data is unavailable
  }
  return new Date(date.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function initTaskpaneUi() {
  let currentLang = "vi";
  let inOutlookHost = false;
  let itemChangedRegistered = false;
  let bffHealthMode = "connecting";
  let inMemorySessionToken = "";
  let loadedEmailTruncated = false;
  let activeGeneration = 0;

  const langToggleBtn = document.getElementById("lang-toggle");
  const modeBadge = document.getElementById("host-mode-badge");
  const contextPill = document.getElementById("outlook-context-pill");
  const sessionPanel = document.getElementById("session-panel");
  const sessionForm = document.getElementById("session-form");
  const sessionTokenInput = document.getElementById("session-token-input");
  const sessionSubmitBtn = document.getElementById("session-submit-btn");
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
  const invoiceDateInput = document.getElementById("invoice-date");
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

  function renderModeBadge() {
    if (bffHealthMode === "offline") {
      modeBadge.textContent = "BFF · Offline Fixtures";
    } else if (bffHealthMode === "live") {
      modeBadge.textContent = "BFF · Live DOS API";
    } else if (bffHealthMode === "disconnected") {
      modeBadge.textContent = "BFF · Disconnected";
    } else {
      modeBadge.textContent = TRANSLATIONS[currentLang].connectingBff;
    }
  }

  function resetAuditState({ clearEmailFields = false, keepSubmitDisabled = false } = {}) {
    activeGeneration += 1;
    loadedEmailTruncated = false;
    if (clearEmailFields) {
      subjectInput.value = "";
      senderInput.value = "";
      bodyInput.value = "";
      asOfInput.value = formatVietnamTodayIso();
    }
    invoiceAmountInput.value = "";
    if (invoiceDateInput) invoiceDateInput.value = "";
    auditResult.replaceChildren();
    auditResult.hidden = true;
    auditSubmitBtn.disabled = Boolean(keepSubmitDisabled);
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
    renderModeBadge();
    contextPill.textContent = inOutlookHost ? dict.outlookLiveLabel : dict.previewModeLabel;
    disclaimerPrimary.textContent = DISCLAIMERS[currentLang];
    disclaimerPrimary.lang = currentLang;
    disclaimerSecondary.textContent = DISCLAIMERS[currentLang === "vi" ? "en" : "vi"];
    disclaimerSecondary.lang = currentLang === "vi" ? "en" : "vi";
    langToggleBtn.textContent = currentLang === "vi" ? "EN" : "VI";
    langToggleBtn.setAttribute("aria-pressed", currentLang === "en" ? "true" : "false");
  }

  function activateOutlookHostMode() {
    inOutlookHost = true;
    sampleBox.hidden = true;
    applyLanguage(currentLang);
    if (!itemChangedRegistered) {
      itemChangedRegistered = registerItemChangedHandler(() => {
        populateFromOutlook();
      });
    }
    populateFromOutlook();
  }

  function loadSelectedSample() {
    clearError();
    resetAuditState();
    const key = sampleSelect.value;
    const sample = SAMPLE_EMAILS[key] || SAMPLE_EMAILS.hold_superseded_vendor;
    subjectInput.value = sample.subject;
    senderInput.value = sample.sender;
    bodyInput.value = sample.body;
    invoiceAmountInput.value = sample.invoiceAmountVnd || "";
    if (invoiceDateInput) invoiceDateInput.value = sample.invoiceDate || "";
    announceStatus(
      currentLang === "vi" ? "Đã nạp email mẫu để kiểm tra ngoại tuyến." : "Sample email loaded for preview."
    );
  }

  async function populateFromOutlook() {
    clearError();
    resetAuditState({ clearEmailFields: true, keepSubmitDisabled: true });
    const loadGen = activeGeneration;
    try {
      const active = await readActiveOutlookItem();
      if (loadGen !== activeGeneration) return;
      if (!active) {
        if (!inOutlookHost) {
          auditSubmitBtn.disabled = false;
        }
        showError(
          currentLang === "vi"
            ? "Không phát hiện email Outlook đang mở. Hãy chọn một email hoặc dùng bộ chọn Email mẫu."
            : "No active Outlook message selected. Open a message or use the Sample Email switcher."
        );
        return;
      }
      subjectInput.value = active.subject;
      senderInput.value = active.sender;
      bodyInput.value = active.body;
      loadedEmailTruncated = Boolean(active.client_truncated);
      auditSubmitBtn.disabled = false;
      announceStatus(
        currentLang === "vi" ? "Đã đọc email Outlook (ReadItem)." : "Active Outlook email loaded (ReadItem)."
      );
    } catch (err) {
      if (loadGen === activeGeneration) {
        showError(err instanceof Error ? err.message : String(err));
      }
    }
  }

  langToggleBtn.addEventListener("click", () => {
    applyLanguage(currentLang === "vi" ? "en" : "vi");
  });

  loadSampleBtn.addEventListener("click", loadSelectedSample);
  readOutlookBtn.addEventListener("click", populateFromOutlook);

  if (sessionForm) {
    sessionForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      clearError();
      sessionSubmitBtn.disabled = true;
      try {
        const token = sessionTokenInput.value.trim();
        assertNoClientDosApiKey(token);
        const resp = await fetch("/api/outlook/session", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json; charset=utf-8", Accept: "application/json" },
          body: JSON.stringify({ session_token: token }),
        });
        const data = await resp.json();
        if (!resp.ok || !data?.ok) {
          throw new Error(data?.message || `Session sign-in failed (HTTP ${resp.status})`);
        }
        // Keep in-memory Bearer fallback for iframes without third-party/partitioned cookie support
        inMemorySessionToken = token;
        sessionTokenInput.value = "";
        sessionPanel.hidden = true;
        announceStatus(
          currentLang === "vi" ? "Đã kích hoạt phiên BFF HttpOnly." : "BFF HttpOnly session active."
        );
      } catch (err) {
        showError(err instanceof Error ? err.message : String(err));
      } finally {
        sessionSubmitBtn.disabled = false;
      }
    });
  }

  auditForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError();
    auditResult.replaceChildren();
    auditResult.hidden = true;
    subjectInput.removeAttribute("aria-invalid");
    bodyInput.removeAttribute("aria-invalid");
    invoiceAmountInput.removeAttribute("aria-invalid");

    const submitGen = activeGeneration;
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

      const payload = buildAuditRequestPayload(
        {
          subject: subjectInput.value,
          sender: senderInput.value,
          body: bodyInput.value,
        },
        {
          asOfDate: asOfInput.value,
          invoiceDate: invoiceDateInput ? invoiceDateInput.value : "",
          invoiceAmountVnd,
          lang: currentLang,
          previouslyTruncated: loadedEmailTruncated,
        }
      );

      const headers = {
        "Content-Type": "application/json; charset=utf-8",
        Accept: "application/json",
      };
      if (inMemorySessionToken) {
        headers.Authorization = `Bearer ${inMemorySessionToken}`;
      }

      const response = await fetch("/api/outlook/audit-email", {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: JSON.stringify(payload),
      });

      if (submitGen !== activeGeneration) {
        return;
      }

      const data = await response.json();
      if (submitGen !== activeGeneration) {
        return;
      }
      if (response.status === 401 && sessionPanel) {
        sessionPanel.hidden = false;
      }
      if (!response.ok || !data?.ok) {
        throw new Error(data?.message || `BFF returned HTTP ${response.status}`);
      }

      renderAuditReportInto(auditResult, data, currentLang);
      announceStatus(
        currentLang === "vi"
          ? `Đã hoàn tất kiểm tra email — Kết luận: ${data.overall_verdict}.`
          : `Email compliance audit completed — Verdict: ${data.overall_verdict}.`
      );
    } catch (err) {
      if (submitGen === activeGeneration) {
        showError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (submitGen === activeGeneration) {
        auditSubmitBtn.disabled = false;
      }
    }
  });

  // Boot sequence
  applyLanguage("vi");

  fetch("/api/healthz", { credentials: "same-origin", headers: { Accept: "application/json" } })
    .then((r) => r.json())
    .then((health) => {
      if (health?.default_as_of_date) {
        asOfInput.value = health.default_as_of_date;
      }
      if (sessionPanel) {
        sessionPanel.hidden = !(health?.session_required && !health?.session_authenticated);
      }
      bffHealthMode = health?.mode === "offline" ? "offline" : "live";
      renderModeBadge();
    })
    .catch((err) => {
      bffHealthMode = "disconnected";
      renderModeBadge();
      showError(err instanceof Error ? err.message : String(err));
    });

  // Support both timely and late Office.onReady callbacks (never drop pinned-pane ItemChanged)
  const office = globalThis.Office;
  let bootedPreviewFallback = false;
  if (office && typeof office.onReady === "function") {
    const fallbackTimer = setTimeout(() => {
      if (!inOutlookHost && !bootedPreviewFallback) {
        bootedPreviewFallback = true;
        sampleBox.hidden = false;
        loadSelectedSample();
      }
    }, 1500);
    try {
      office.onReady(() => {
        clearTimeout(fallbackTimer);
        if (office?.context?.mailbox) {
          activateOutlookHostMode();
        } else if (!bootedPreviewFallback) {
          bootedPreviewFallback = true;
          sampleBox.hidden = false;
          loadSelectedSample();
        }
      });
    } catch {
      clearTimeout(fallbackTimer);
      sampleBox.hidden = false;
      loadSelectedSample();
    }
  } else {
    sampleBox.hidden = false;
    loadSelectedSample();
  }
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initTaskpaneUi, { once: true });
  } else {
    initTaskpaneUi();
  }
}
